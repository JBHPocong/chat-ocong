const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { getPHPLoaderModule, jspi } = require('@php-wasm/node-8-3');
const { loadPHPRuntime, PHP, PHPExecutionFailureError, setPhpIniEntries } = require('@php-wasm/universal');

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store'
};

const MAX_PAYLOAD_BYTES = 2.5 * 1024 * 1024;
const MAX_FILES_PER_PROJECT = 60;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_PHP_EXEC_MS = 6000;
const MAX_PHP_BODY_BYTES = 128 * 1024;
const MAX_PHP_OUTPUT_BYTES = 1024 * 1024;
const MAX_PHP_REDIRECTS = 5;
const MAX_SESSION_FILES = 10;
const MAX_SESSION_TOTAL_BYTES = 64 * 1024;
const WORKSPACE_ROOT = '/workspace';
const SESSION_DIR = '/workspace/.ocong_sessions';
const MAX_HMAC_SKEW_SECONDS = 180;
const PROJECT_FILES_CACHE_MAX = 20;

const textEncoder = new TextEncoder();
let cachedLoaderPromise = null;
let persistentPhpState = null;
let persistentBootPromise = null;
let phpTaskQueue = Promise.resolve();
const projectFilesCache = new Map();

function enqueuePhpTask(fn) {
  const next = phpTaskQueue.then(fn, fn);
  phpTaskQueue = next.catch(() => {});
  return next;
}

function hashContentQuick(content) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const s = String(content || '');
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${s.length.toString(36)}:${h1.toString(36)}:${h2.toString(36)}`;
}

function jsonResponse(statusCode, payload) {
  return {
    statusCode,
    headers: JSON_HEADERS,
    body: JSON.stringify(payload)
  };
}

function timingSafeMatch(aStr, bStr) {
  const a = Buffer.from(String(aStr || ''), 'utf8');
  const b = Buffer.from(String(bStr || ''), 'utf8');
  if (!a.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function getHeaderCaseInsensitive(headers, targetName) {
  if (!headers || typeof headers !== 'object') return '';
  const lower = targetName.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? String(v[0] || '') : String(v || '');
    }
  }
  return '';
}

function verifyServerToServerAuth(eventHeaders, rawBody) {
  const runnerSecret = String(process.env.PHP_RUNNER_SECRET || '').trim();
  const jwtSecret = String(process.env.JWT_SECRET || '').trim();
  const configuredSecrets = [runnerSecret, jwtSecret].filter(Boolean);

  if (configuredSecrets.length === 0) {
    return {
      ok: false,
      statusCode: 503,
      error: 'PHP_RUNNER_SECRET (atau JWT_SECRET) belum dikonfigurasi di Environment Variables Netlify.'
    };
  }

  const providedKey = getHeaderCaseInsensitive(eventHeaders, 'x-php-runner-key').trim();
  if (providedKey && runnerSecret && timingSafeMatch(runnerSecret, providedKey)) {
    return { ok: true };
  }

  const sigTs = getHeaderCaseInsensitive(eventHeaders, 'x-php-runner-ts').trim();
  const sigHex = getHeaderCaseInsensitive(eventHeaders, 'x-php-runner-sig').trim();
  if (sigTs && sigHex) {
    const tsNum = Number(sigTs);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > MAX_HMAC_SKEW_SECONDS) {
      return { ok: false, statusCode: 403, error: 'Timestamp tanda tangan PHP Runner kedaluwarsa.' };
    }
    const bodyDigest = crypto.createHash('sha256').update(String(rawBody || ''), 'utf8').digest('hex');
    const signingInput = `${sigTs}.${bodyDigest}`;
    for (const secret of configuredSecrets) {
      const expectedHex = crypto.createHmac('sha256', secret).update(signingInput).digest('hex');
      if (timingSafeMatch(expectedHex, sigHex.toLowerCase())) {
        return { ok: true };
      }
    }
  }

  return { ok: false, statusCode: 403, error: 'Autentikasi antarserver PHP Runner tidak valid.' };
}

function normalizeProjectPath(rawPath) {
  if (typeof rawPath !== 'string') return '';
  let p = rawPath.replace(/\\/g, '/').trim();
  p = p.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!p || p.length > 220) return '';
  const segments = p.split('/').filter(Boolean);
  if (segments.length === 0 || segments.length > 10) return '';
  for (const seg of segments) {
    if (seg === '.' || seg === '..' || seg.includes('\0') || /[\x00-\x1f]/.test(seg)) {
      return '';
    }
  }
  return segments.join('/');
}

async function getLoaderConfig() {
  if (!cachedLoaderPromise) {
    cachedLoaderPromise = (async () => {
      const pkgJsonPath = require.resolve('@php-wasm/node-8-3/package.json');
      const pkgDir = path.dirname(pkgJsonPath);
      const useJspi = await jspi();
      const modeDir = path.join(pkgDir, useJspi ? 'jspi' : 'asyncify');
      const loaderModule = await getPHPLoaderModule();
      return { modeDir, loaderModule };
    })().catch((err) => {
      cachedLoaderPromise = null;
      throw err;
    });
  }
  return cachedLoaderPromise;
}

function ensureVfsDir(php, dirPath) {
  const parts = String(dirPath || '').split('/').filter(Boolean);
  let current = '';
  for (const part of parts) {
    current += `/${part}`;
    try {
      if (!php.fileExists(current)) {
        php.mkdir(current);
      }
    } catch {
      // Directory already exists
    }
  }
}

function clearSessionVfsDir(php) {
  try {
    if (!php.fileExists(SESSION_DIR)) {
      ensureVfsDir(php, SESSION_DIR);
      return;
    }
    const entries = php.listFiles(SESSION_DIR) || [];
    for (const name of entries) {
      if (!name || name === '.' || name === '..') continue;
      try {
        php.unlink(`${SESSION_DIR}/${name}`);
      } catch {
        // Ignore
      }
    }
  } catch {
    // Ignore session cleanup errors
  }
}

function removeVfsTreeExceptSessions(php, dirPath) {
  try {
    if (!php.fileExists(dirPath)) return;
    const entries = php.listFiles(dirPath) || [];
    for (const name of entries) {
      if (!name || name === '.' || name === '..') continue;
      const fullPath = `${dirPath}/${name}`;
      if (fullPath === SESSION_DIR) continue;
      try {
        if (php.isDir(fullPath)) {
          removeVfsTreeExceptSessions(php, fullPath);
          php.rmdir(fullPath);
        } else {
          php.unlink(fullPath);
        }
      } catch {
        // Ignore VFS cleanup error
      }
    }
  } catch {
    // Ignore VFS list error
  }
}

function disposePersistentPhp() {
  const current = persistentPhpState;
  persistentPhpState = null;
  persistentBootPromise = null;
  if (current?.php) {
    try {
      current.php.exit();
    } catch {
      // Ignore cleanup errors
    }
  }
}

async function getPersistentPhp() {
  const t0 = performance.now();
  if (persistentPhpState) {
    return { state: persistentPhpState, wasmInitMs: 0 };
  }
  if (!persistentBootPromise) {
    persistentBootPromise = (async () => {
      let php = null;
      try {
        const { modeDir, loaderModule } = await getLoaderConfig();
        const runtimeId = await loadPHPRuntime(loaderModule, {
          locateFile: (file) => {
            if (path.isAbsolute(file) && fs.existsSync(file)) return file;
            const base = path.basename(file);
            const candidates = [
              path.join(modeDir, '8_3_36', base),
              path.join(modeDir, base)
            ];
            for (const candidate of candidates) {
              if (fs.existsSync(candidate)) return candidate;
            }
            return file;
          }
        });

        php = new PHP(runtimeId);
        await setPhpIniEntries(php, {
          display_errors: '1',
          display_startup_errors: '1',
          html_errors: '1',
          log_errors: '1',
          error_reporting: '32767',
          open_basedir: '/workspace:/internal:/tmp',
          allow_url_fopen: '0',
          allow_url_include: '0',
          max_execution_time: '4',
          memory_limit: '64M',
          'session.save_path': SESSION_DIR,
          disable_functions:
            'exec,shell_exec,system,passthru,proc_open,popen,pcntl_exec,dl,curl_exec,curl_multi_exec,fsockopen,pfsockopen,stream_socket_client,stream_socket_server'
        });

        ensureVfsDir(php, WORKSPACE_ROOT);
        ensureVfsDir(php, SESSION_DIR);

        const state = {
          php,
          mountedScopeKey: '',
          mountedFileHashes: new Map()
        };
        persistentPhpState = state;
        return state;
      } catch (err) {
        persistentBootPromise = null;
        if (php) {
          try {
            php.exit();
          } catch {
            // Ignore
          }
        }
        throw err;
      }
    })();
  }

  const state = await persistentBootPromise;
  return { state, wasmInitMs: Number((performance.now() - t0).toFixed(2)) };
}

function sanitizeCookieJar(raw) {
  const jar = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return jar;
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= 30) break;
    const key = String(k || '').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64);
    if (!key) continue;
    const val = String(v ?? '').replace(/[\r\n;]/g, '').slice(0, 2048);
    jar[key] = val;
    count += 1;
  }
  return jar;
}

function sanitizeSessionStore(raw) {
  const store = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return store;
  let totalBytes = 0;
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= MAX_SESSION_FILES) break;
    const name = String(k || '').trim();
    if (!/^sess_[A-Za-z0-9,-]{1,128}$/.test(name)) continue;
    const content = typeof v === 'string' ? v : '';
    const bytes = Buffer.byteLength(content, 'utf8');
    if (totalBytes + bytes > MAX_SESSION_TOTAL_BYTES) continue;
    store[name] = content;
    totalBytes += bytes;
    count += 1;
  }
  return store;
}

function applySetCookies(jar, headers) {
  if (!headers || typeof headers !== 'object') return;
  const setCookies = [];
  for (const [key, values] of Object.entries(headers)) {
    if (key.toLowerCase() === 'set-cookie' && Array.isArray(values)) {
      setCookies.push(...values);
    }
  }
  for (const rawHeader of setCookies) {
    const parts = String(rawHeader || '').split(';');
    const first = parts[0] || '';
    const eqIdx = first.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = first.slice(0, eqIdx).trim().replace(/[^A-Za-z0-9_.-]/g, '');
    const value = first.slice(eqIdx + 1).trim();
    if (!name) continue;
    const lowerAttrs = parts.slice(1).join(';').toLowerCase();
    if (
      value === 'deleted' ||
      /\bmax-age\s*=\s*0\b/.test(lowerAttrs) ||
      /\bexpires\s*=\s*thu,\s*01[- ]jan[- ]1970/i.test(lowerAttrs)
    ) {
      delete jar[name];
    } else {
      jar[name] = value.slice(0, 2048);
    }
  }
}

function formatCookieHeader(jar) {
  return Object.entries(jar)
    .filter(([k]) => Boolean(k))
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function getHeaderFirstValue(headers, targetName) {
  if (!headers || typeof headers !== 'object') return '';
  const lower = targetName.toLowerCase();
  for (const [k, vals] of Object.entries(headers)) {
    if (k.toLowerCase() === lower && Array.isArray(vals) && vals.length > 0) {
      return String(vals[0] || '').trim();
    }
  }
  return '';
}

function resolvePhpRedirectTarget(rawLocation, currentEntry) {
  const raw = String(rawLocation || '').trim();
  if (!raw) return { kind: 'external', path: '', query: '', raw: '' };

  let working = raw;
  if (/^https?:\/\//i.test(working)) {
    try {
      const parsed = new URL(working);
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        working = `${parsed.pathname}${parsed.search}`;
      } else {
        return { kind: 'external', path: '', query: '', raw };
      }
    } catch {
      return { kind: 'external', path: '', query: '', raw };
    }
  } else if (working.startsWith('//')) {
    return { kind: 'external', path: '', query: '', raw };
  }

  const hashStripped = working.split('#')[0];
  const qIdx = hashStripped.indexOf('?');
  const relPathPart = (qIdx >= 0 ? hashStripped.slice(0, qIdx) : hashStripped).trim();
  const queryPart = qIdx >= 0 ? hashStripped.slice(qIdx + 1) : '';

  let resolvedPath = currentEntry;
  if (relPathPart) {
    if (relPathPart.startsWith('/')) {
      const normalized = path.posix.normalize(relPathPart).replace(/^\/+/, '');
      resolvedPath = normalized.startsWith('..') ? '' : normalizeProjectPath(normalized);
    } else {
      const baseDir = path.posix.dirname(currentEntry);
      const joined = baseDir && baseDir !== '.' ? path.posix.join(baseDir, relPathPart) : path.posix.normalize(relPathPart);
      const cleanJoined = joined.replace(/^\/+/, '');
      resolvedPath = cleanJoined.startsWith('..') ? '' : normalizeProjectPath(cleanJoined);
    }
  }

  if (resolvedPath && /\.php$/i.test(resolvedPath)) {
    return { kind: 'internal-php', path: resolvedPath, query: queryPart, raw };
  }
  if (resolvedPath) {
    return { kind: 'internal-other', path: resolvedPath, query: queryPart, raw };
  }
  return { kind: 'external', path: '', query: '', raw };
}

function extractPhpErrorLines(stderrText, stdoutHtml) {
  const collected = [];
  const seen = new Set();
  const addLine = (raw) => {
    const clean = String(raw || '')
      .replace(/\/workspace\//g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&amp;/gi, '&')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return;
    const dedupKey = clean.replace(/^PHP\s+/i, '');
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    collected.push(clean);
  };

  for (const line of String(stderrText || '').split(/\r?\n/)) {
    if (line.trim()) addLine(line);
  }

  const inlineErrorRe = /(?:<b>)?(?:PHP\s+)?(Fatal error|Parse error|Warning|Notice|Deprecated|Uncaught [^:<]+)(?:<\/b>)?:\s*([\s\S]*?)(?=<br\s*\/?>|\n|$)/gi;
  let m;
  while ((m = inlineErrorRe.exec(String(stdoutHtml || ''))) !== null) {
    addLine(`${m[1]}: ${m[2]}`);
  }

  return collected.slice(0, 40);
}

function normalizeProjectFileList(rawFiles) {
  const normalized = [];
  const seenPaths = new Set();
  for (const item of Array.isArray(rawFiles) ? rawFiles : []) {
    if (normalized.length >= MAX_FILES_PER_PROJECT) break;
    const cleanPath = normalizeProjectPath(item?.path);
    if (!cleanPath || seenPaths.has(cleanPath)) continue;
    const content = typeof item?.content === 'string' ? item.content : '';
    if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) continue;
    seenPaths.add(cleanPath);
    normalized.push({ path: cleanPath, content, hash: hashContentQuick(content) });
  }
  return normalized;
}

function touchCachedProjectFiles(cacheKey, filesList) {
  if (!cacheKey) return;
  if (projectFilesCache.has(cacheKey)) {
    projectFilesCache.delete(cacheKey);
  } else if (projectFilesCache.size >= PROJECT_FILES_CACHE_MAX) {
    const oldest = projectFilesCache.keys().next().value;
    if (oldest !== undefined) projectFilesCache.delete(oldest);
  }
  projectFilesCache.set(cacheKey, filesList);
}

function getCachedProjectFiles(cacheKey) {
  if (!cacheKey || !projectFilesCache.has(cacheKey)) return null;
  const val = projectFilesCache.get(cacheKey);
  projectFilesCache.delete(cacheKey);
  projectFilesCache.set(cacheKey, val);
  return val;
}

async function executePhpProject(input) {
  const cleanEntry = normalizeProjectPath(input.entryPath);
  if (!cleanEntry || !/\.php$/i.test(cleanEntry)) {
    throw new Error('Entry file harus berupa file .php yang valid.');
  }

  const normalizedFiles = [];
  const seenPaths = new Set();
  for (const item of Array.isArray(input.files) ? input.files : []) {
    if (normalizedFiles.length >= MAX_FILES_PER_PROJECT) break;
    const cleanPath = normalizeProjectPath(item?.path);
    if (!cleanPath || seenPaths.has(cleanPath)) continue;
    const content = typeof item?.content === 'string' ? item.content : '';
    if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) continue;
    seenPaths.add(cleanPath);
    normalizedFiles.push({ path: cleanPath, content, hash: item.hash || hashContentQuick(content) });
  }

  if (!seenPaths.has(cleanEntry)) {
    throw new Error(`File PHP "${cleanEntry}" tidak ditemukan dalam proyek.`);
  }

  const scopeKey = String(input.projectScopeKey || '_default_').trim().slice(0, 128) || '_default_';
  const cookieJar = sanitizeCookieJar(input.cookies);
  const initialSessionStore = sanitizeSessionStore(input.sessionStore);

  return enqueuePhpTask(async () => {
    const totalStart = performance.now();
    const { state, wasmInitMs } = await getPersistentPhp();
    const { php } = state;
    let shouldDisposeInstance = false;

    try {
      const vfsStart = performance.now();
      ensureVfsDir(php, WORKSPACE_ROOT);
      ensureVfsDir(php, SESSION_DIR);

      if (state.mountedScopeKey !== scopeKey) {
        if (state.mountedScopeKey !== '') {
          removeVfsTreeExceptSessions(php, WORKSPACE_ROOT);
        }
        state.mountedFileHashes.clear();
        state.mountedScopeKey = scopeKey;
      }

      clearSessionVfsDir(php);
      for (const [sessFile, sessContent] of Object.entries(initialSessionStore)) {
        php.writeFile(`${SESSION_DIR}/${sessFile}`, sessContent);
      }

      for (const existingPath of Array.from(state.mountedFileHashes.keys())) {
        if (!seenPaths.has(existingPath)) {
          const vfsPath = path.posix.resolve(WORKSPACE_ROOT, existingPath);
          if (vfsPath.startsWith(`${WORKSPACE_ROOT}/`)) {
            try {
              if (php.fileExists(vfsPath)) php.unlink(vfsPath);
            } catch {
              // Ignore unlink errors
            }
          }
          state.mountedFileHashes.delete(existingPath);
        }
      }

      for (const f of normalizedFiles) {
        if (state.mountedFileHashes.get(f.path) === f.hash) {
          continue;
        }
        const targetVfsPath = path.posix.resolve(WORKSPACE_ROOT, f.path);
        if (!targetVfsPath.startsWith(`${WORKSPACE_ROOT}/`)) continue;
        ensureVfsDir(php, path.posix.dirname(targetVfsPath));
        php.writeFile(targetVfsPath, f.content);
        state.mountedFileHashes.set(f.path, f.hash);
      }
      const vfsSyncMs = Number((performance.now() - vfsStart).toFixed(2));

      let currentEntry = cleanEntry;
      let currentMethod = String(input.method || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
      let currentQuery = String(input.query || '').replace(/^\?+/, '').slice(0, 4096);
      let currentPostBody = currentMethod === 'POST' ? String(input.postBody || '').slice(0, MAX_PHP_BODY_BYTES) : '';
      const currentContentType =
        input.contentType && input.contentType.includes('json')
          ? 'application/json'
          : 'application/x-www-form-urlencoded';

      const redirectTrail = [cleanEntry];
      const accumulatedErrors = [];
      let finalResponse = null;
      let finalExternalLocation = '';
      const execStart = performance.now();
      const deadlineMs = Date.now() + MAX_PHP_EXEC_MS;

      for (let hop = 0; hop <= MAX_PHP_REDIRECTS; hop += 1) {
        const fullEntryPath = path.posix.resolve(WORKSPACE_ROOT, currentEntry);
        if (!fullEntryPath.startsWith(`${WORKSPACE_ROOT}/`)) {
          throw new Error('Path entry PHP di luar workspace.');
        }

        php.chdir(path.posix.dirname(fullEntryPath));
        const relativeUri = `/${currentEntry}${currentQuery ? `?${currentQuery}` : ''}`;
        const reqHeaders = { host: 'localhost' };
        const cookieHeader = formatCookieHeader(cookieJar);
        if (cookieHeader) {
          reqHeaders.cookie = cookieHeader;
        }
        if (currentMethod === 'POST') {
          reqHeaders['content-type'] = currentContentType;
        }

        const remainingMs = Math.max(500, deadlineMs - Date.now());
        const runPromise = php.run({
          scriptPath: fullEntryPath,
          method: currentMethod,
          relativeUri,
          headers: reqHeaders,
          ...(currentMethod === 'POST' ? { body: textEncoder.encode(currentPostBody) } : {})
        });

        let timeoutHandle;
        const timeoutPromise = new Promise((_, reject) => {
          timeoutHandle = setTimeout(() => reject(new Error('Eksekusi PHP melebihi batas waktu 6 detik.')), remainingMs);
        });

        let response;
        try {
          response = await Promise.race([runPromise, timeoutPromise]);
        } catch (err) {
          if (err instanceof PHPExecutionFailureError && err.response) {
            response = err.response;
          } else {
            shouldDisposeInstance = true;
            throw err;
          }
        } finally {
          if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
        }

        finalResponse = response;
        applySetCookies(cookieJar, response.headers);

        const hopErrors = extractPhpErrorLines(response.errors || '', response.text || '');
        for (const e of hopErrors) {
          if (!accumulatedErrors.includes(e) && accumulatedErrors.length < 40) {
            accumulatedErrors.push(e);
          }
        }

        const statusCode = Number(response.httpStatusCode || 200);
        const locationHeader = getHeaderFirstValue(response.headers, 'location');
        if (!locationHeader || statusCode < 300 || statusCode >= 400) {
          break;
        }

        const resolved = resolvePhpRedirectTarget(locationHeader, currentEntry);
        if (resolved.kind === 'internal-php' && seenPaths.has(resolved.path)) {
          if (hop >= MAX_PHP_REDIRECTS) {
            accumulatedErrors.push(`Redirect loop PHP terdeteksi (melebihi ${MAX_PHP_REDIRECTS} kali redirect ke "${resolved.path}").`);
            finalExternalLocation = locationHeader;
            break;
          }
          currentEntry = resolved.path;
          currentQuery = resolved.query;
          redirectTrail.push(currentEntry);
          if (statusCode === 301 || statusCode === 302 || statusCode === 303) {
            currentMethod = 'GET';
            currentPostBody = '';
          }
          continue;
        }

        finalExternalLocation = resolved.kind === 'internal-other' ? resolved.path : locationHeader;
        break;
      }
      const phpExecMs = Number((performance.now() - execStart).toFixed(2));

      const updatedSessionStore = {};
      try {
        const sessFiles = php.listFiles(SESSION_DIR) || [];
        let totalBytes = 0;
        let count = 0;
        for (const name of sessFiles) {
          if (count >= MAX_SESSION_FILES) break;
          if (!/^sess_[A-Za-z0-9,-]{1,128}$/.test(name)) continue;
          const val = php.readFileAsText(`${SESSION_DIR}/${name}`);
          const bytes = Buffer.byteLength(val, 'utf8');
          if (totalBytes + bytes > MAX_SESSION_TOTAL_BYTES) continue;
          updatedSessionStore[name] = val;
          totalBytes += bytes;
          count += 1;
        }
      } catch {
        // Ignore VFS session read errors
      }

      const rawHtml = String(finalResponse?.text || '');
      const outputHtml =
        rawHtml.length > MAX_PHP_OUTPUT_BYTES
          ? `${rawHtml.slice(0, MAX_PHP_OUTPUT_BYTES)}\n<!-- Output PHP dipotong karena melebihi 1 MB -->`
          : rawHtml;
      const exitCode = Number(finalResponse?.exitCode ?? 0);
      const status = Number(finalResponse?.httpStatusCode || (exitCode === 0 ? 200 : 500));
      const totalMs = Number((performance.now() - totalStart).toFixed(2));

      return {
        ok: exitCode === 0,
        entryPath: currentEntry,
        originalEntryPath: cleanEntry,
        redirectedTo: currentEntry !== cleanEntry ? currentEntry : '',
        redirectTrail,
        query: currentQuery,
        location: finalExternalLocation,
        status,
        html: outputHtml,
        errors: accumulatedErrors,
        exitCode,
        headers: finalResponse?.headers || {},
        cookies: cookieJar,
        sessionStore: updatedSessionStore,
        runtime: 'php-wasm-8.3',
        timingMs: {
          wasmInitMs,
          vfsSyncMs,
          phpExecMs,
          totalMs
        }
      };
    } catch (err) {
      shouldDisposeInstance = true;
      throw err;
    } finally {
      if (shouldDisposeInstance) {
        disposePersistentPhp();
      } else {
        clearSessionVfsDir(php);
        try {
          php.chdir(WORKSPACE_ROOT);
        } catch {
          // Ignore chdir reset error
        }
      }
    }
  });
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { ok: false, error: 'Method Not Allowed', errors: ['Method Not Allowed'] });
  }

  const rawBody = event.isBase64Encoded
    ? Buffer.from(String(event.body || ''), 'base64').toString('utf8')
    : String(event.body || '');

  if (Buffer.byteLength(rawBody, 'utf8') > MAX_PAYLOAD_BYTES) {
    return jsonResponse(413, { ok: false, error: 'Payload proyek PHP terlalu besar.', errors: ['Payload melebihi batas 2.5 MB.'] });
  }

  const authCheck = verifyServerToServerAuth(event.headers || {}, rawBody);
  if (!authCheck.ok) {
    return jsonResponse(authCheck.statusCode || 403, {
      ok: false,
      runtime: authCheck.statusCode === 503 ? 'php-runner-unconfigured' : 'php-runner-unauthorized',
      error: authCheck.error,
      errors: [authCheck.error]
    });
  }

  let parsedBody;
  try {
    parsedBody = JSON.parse(rawBody || '{}');
  } catch {
    return jsonResponse(400, { ok: false, error: 'Body JSON tidak valid.', errors: ['Body JSON tidak valid.'] });
  }

  const projectCacheKey = typeof parsedBody?.projectCacheKey === 'string'
    ? parsedBody.projectCacheKey.trim().slice(0, 160)
    : '';
  const projectScopeKey = typeof parsedBody?.projectScopeKey === 'string'
    ? parsedBody.projectScopeKey.trim().slice(0, 128)
    : (projectCacheKey ? projectCacheKey.split(':').slice(0, 2).join(':') : '_default_');

  const applyDirtyOverlay = (baseList) => {
    if (!Array.isArray(parsedBody?.dirtyFiles) || parsedBody.dirtyFiles.length === 0) {
      return baseList;
    }
    const merged = new Map(baseList.map((f) => [f.path, f]));
    for (const df of parsedBody.dirtyFiles.slice(0, MAX_FILES_PER_PROJECT)) {
      const cleanPath = normalizeProjectPath(df?.path);
      if (!cleanPath || typeof df?.content !== 'string') continue;
      if (Buffer.byteLength(df.content, 'utf8') > MAX_FILE_BYTES) continue;
      merged.set(cleanPath, { path: cleanPath, content: df.content, hash: hashContentQuick(df.content) });
    }
    return Array.from(merged.values());
  };

  let resolvedFiles;
  if (Array.isArray(parsedBody?.files)) {
    const baseFiles = normalizeProjectFileList(parsedBody.files);
    if (projectCacheKey) {
      touchCachedProjectFiles(projectCacheKey, baseFiles);
    }
    resolvedFiles = applyDirtyOverlay(baseFiles);
  } else {
    const cached = getCachedProjectFiles(projectCacheKey);
    if (!cached) {
      return jsonResponse(200, {
        ok: false,
        cacheMiss: true,
        runtime: 'php-wasm-8.3'
      });
    }
    resolvedFiles = applyDirtyOverlay(cached);
  }

  try {
    const result = await executePhpProject({
      files: resolvedFiles,
      entryPath: String(parsedBody?.entryPath || ''),
      projectScopeKey,
      method: typeof parsedBody?.method === 'string' ? parsedBody.method : 'GET',
      query: typeof parsedBody?.query === 'string' ? parsedBody.query : '',
      postBody: typeof parsedBody?.postBody === 'string' ? parsedBody.postBody : '',
      contentType: typeof parsedBody?.contentType === 'string' ? parsedBody.contentType : '',
      cookies: parsedBody?.cookies,
      sessionStore: parsedBody?.sessionStore
    });
    return jsonResponse(200, result);
  } catch (err) {
    const msg = err && err.message ? err.message : 'Gagal menjalankan PHP runtime.';
    return jsonResponse(400, {
      ok: false,
      runtime: 'php-wasm-8.3',
      error: msg,
      errors: [msg]
    });
  }
};
