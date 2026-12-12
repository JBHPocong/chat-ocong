import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PHP, PHPExecutionFailureError, ProcessIdAllocator, setPhpIniEntries } from '@php-wasm/universal';
import { loadNodeRuntime } from '@php-wasm/node';
import {
  normalizeProjectPath,
  WORKSPACE_MAX_FILES_PER_PROJECT,
  WORKSPACE_MAX_FILE_BYTES
} from './workspace-shared.js';

export interface PhpProjectFileInput {
  path: string;
  content: string;
}

export interface PhpExecuteInput {
  files: PhpProjectFileInput[];
  entryPath: string;
  projectScopeKey?: string;
  method?: string;
  query?: string;
  postBody?: string;
  contentType?: string;
  cookies?: Record<string, string>;
  sessionStore?: Record<string, string>;
}

export interface PhpExecuteTimingMs {
  wasmInitMs: number;
  vfsSyncMs: number;
  phpExecMs: number;
  totalMs: number;
}

export interface PhpExecuteResult {
  ok: boolean;
  entryPath: string;
  originalEntryPath: string;
  redirectedTo: string;
  redirectTrail: string[];
  query: string;
  location: string;
  status: number;
  html: string;
  errors: string[];
  exitCode: number;
  headers: Record<string, string[]>;
  cookies: Record<string, string>;
  sessionStore: Record<string, string>;
  runtime: string;
  timingMs?: PhpExecuteTimingMs;
}

const MAX_PHP_EXEC_MS = 6000;
const MAX_PHP_BODY_BYTES = 128 * 1024;
const MAX_PHP_OUTPUT_BYTES = 1024 * 1024;
const MAX_PHP_REDIRECTS = 5;
const MAX_SESSION_FILES = 10;
const MAX_SESSION_TOTAL_BYTES = 64 * 1024;
const WORKSPACE_ROOT = '/workspace';
const SESSION_DIR = '/workspace/.ocong_sessions';

const pidAllocator = new ProcessIdAllocator(100, 65000);
const textEncoder = new TextEncoder();
const nodeRequire = createRequire(import.meta.url);

function resolvePhp83WasmDir(): string {
  try {
    const pkgDir = path.dirname(nodeRequire.resolve('@php-wasm/node-8-3/package.json'));
    const asyncifyDir = path.join(pkgDir, 'asyncify');
    const jspiDir = path.join(pkgDir, 'jspi');
    return fs.existsSync(asyncifyDir) ? asyncifyDir : jspiDir;
  } catch {
    return '';
  }
}
const php83FallbackDir = resolvePhp83WasmDir();

function hashContentQuick(content: string): string {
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

function ensureVfsDir(php: PHP, dirPath: string): void {
  const parts = dirPath.split('/').filter(Boolean);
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

function clearSessionVfsDir(php: PHP): void {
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
        // Ignore non-file unlink error
      }
    }
  } catch {
    // Ignore session cleanup errors
  }
}

function removeVfsTreeExceptSessions(php: PHP, dirPath: string): void {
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

interface PersistentPhpState {
  php: PHP;
  pid: number;
  mountedScopeKey: string;
  mountedFileHashes: Map<string, string>;
}

let persistentState: PersistentPhpState | null = null;
let persistentBootPromise: Promise<PersistentPhpState> | null = null;
let phpTaskQueue: Promise<unknown> = Promise.resolve();

function enqueuePhpTask<T>(fn: () => Promise<T>): Promise<T> {
  const next = phpTaskQueue.then(fn, fn);
  phpTaskQueue = next.catch(() => {});
  return next;
}

function disposePersistentPhp(): void {
  const current = persistentState;
  persistentState = null;
  persistentBootPromise = null;
  if (current) {
    try {
      current.php.exit();
    } catch {
      // Ignore cleanup errors
    }
    try {
      pidAllocator.release(current.pid);
    } catch {
      // Ignore PID release error
    }
  }
}

async function getPersistentPhp(): Promise<{ state: PersistentPhpState; wasmInitMs: number }> {
  const t0 = performance.now();
  if (persistentState) {
    return { state: persistentState, wasmInitMs: 0 };
  }
  if (!persistentBootPromise) {
    persistentBootPromise = (async () => {
      const pid = pidAllocator.claim();
      let php: PHP | null = null;
      try {
        const runtimeId = await loadNodeRuntime('8.3', {
          emscriptenOptions: {
            processId: pid,
            locateFile: (file: string) => {
              if (path.isAbsolute(file) && fs.existsSync(file)) return file;
              if (php83FallbackDir) {
                const base = path.basename(file);
                for (const dirName of ['asyncify', 'jspi']) {
                  const pkgRoot = path.dirname(php83FallbackDir);
                  const candidate1 = path.join(pkgRoot, dirName, '8_3_36', base);
                  if (fs.existsSync(candidate1)) return candidate1;
                  const candidate2 = path.join(pkgRoot, dirName, base);
                  if (fs.existsSync(candidate2)) return candidate2;
                }
              }
              return file;
            }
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

        const state: PersistentPhpState = {
          php,
          pid,
          mountedScopeKey: '',
          mountedFileHashes: new Map<string, string>()
        };
        persistentState = state;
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
        try {
          pidAllocator.release(pid);
        } catch {
          // Ignore
        }
        throw err;
      }
    })();
  }

  const state = await persistentBootPromise;
  return { state, wasmInitMs: Number((performance.now() - t0).toFixed(2)) };
}

function sanitizeCookieJar(raw: unknown): Record<string, string> {
  const jar: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return jar;
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 30) break;
    const key = String(k || '').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64);
    if (!key) continue;
    const val = String(v ?? '').replace(/[\r\n;]/g, '').slice(0, 2048);
    jar[key] = val;
    count += 1;
  }
  return jar;
}

function sanitizeSessionStore(raw: unknown): Record<string, string> {
  const store: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return store;
  let totalBytes = 0;
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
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

function applySetCookies(jar: Record<string, string>, headers: Record<string, string[]> | undefined): void {
  if (!headers || typeof headers !== 'object') return;
  const setCookies: string[] = [];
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

function formatCookieHeader(jar: Record<string, string>): string {
  return Object.entries(jar)
    .filter(([k]) => Boolean(k))
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function getHeaderFirstValue(headers: Record<string, string[]> | undefined, targetName: string): string {
  if (!headers || typeof headers !== 'object') return '';
  const lower = targetName.toLowerCase();
  for (const [k, vals] of Object.entries(headers)) {
    if (k.toLowerCase() === lower && Array.isArray(vals) && vals.length > 0) {
      return String(vals[0] || '').trim();
    }
  }
  return '';
}

function resolvePhpRedirectTarget(
  rawLocation: string,
  currentEntry: string
): { kind: 'internal-php' | 'internal-other' | 'external'; path: string; query: string; raw: string } {
  const raw = String(rawLocation || '').trim();
  if (!raw) return { kind: 'external', path: '', query: '', raw: '' };

  let working = raw;
  // Treat http(s)://localhost/... as internal project path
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

  let resolvedPath: string = currentEntry;
  if (relPathPart) {
    if (relPathPart.startsWith('/')) {
      const normalized = path.posix.normalize(relPathPart).replace(/^\/+/, '');
      resolvedPath = normalized.startsWith('..') ? '' : (normalizeProjectPath(normalized) || '');
    } else {
      const baseDir = path.posix.dirname(currentEntry);
      const joined = baseDir && baseDir !== '.' ? path.posix.join(baseDir, relPathPart) : path.posix.normalize(relPathPart);
      const cleanJoined = joined.replace(/^\/+/, '');
      resolvedPath = cleanJoined.startsWith('..') ? '' : (normalizeProjectPath(cleanJoined) || '');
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

function extractPhpErrorLines(stderrText: string, stdoutHtml: string): string[] {
  const collected: string[] = [];
  const seen = new Set<string>();
  const addLine = (raw: string) => {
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

  // Also capture inline PHP Warning / Notice / Parse error / Fatal error emitted in stdout
  const inlineErrorRe = /(?:<b>)?(?:PHP\s+)?(Fatal error|Parse error|Warning|Notice|Deprecated|Uncaught [^:<]+)(?:<\/b>)?:\s*([\s\S]*?)(?=<br\s*\/?>|\n|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = inlineErrorRe.exec(String(stdoutHtml || ''))) !== null) {
    addLine(`${m[1]}: ${m[2]}`);
  }

  return collected.slice(0, 40);
}

export async function executePhpProject(input: PhpExecuteInput): Promise<PhpExecuteResult> {
  const cleanEntry = normalizeProjectPath(input.entryPath);
  if (!cleanEntry || !/\.php$/i.test(cleanEntry)) {
    throw new Error('Entry file harus berupa file .php yang valid.');
  }

  const normalizedFiles: Array<{ path: string; content: string; hash: string }> = [];
  const seenPaths = new Set<string>();
  for (const item of Array.isArray(input.files) ? input.files : []) {
    if (normalizedFiles.length >= WORKSPACE_MAX_FILES_PER_PROJECT) break;
    const cleanPath = normalizeProjectPath(item?.path);
    if (!cleanPath || seenPaths.has(cleanPath)) continue;
    const content = typeof item?.content === 'string' ? item.content : '';
    if (Buffer.byteLength(content, 'utf8') > WORKSPACE_MAX_FILE_BYTES) continue;
    seenPaths.add(cleanPath);
    normalizedFiles.push({ path: cleanPath, content, hash: hashContentQuick(content) });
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

      // Isolate per-request sessions strictly inside /workspace/.ocong_sessions
      clearSessionVfsDir(php);
      for (const [sessFile, sessContent] of Object.entries(initialSessionStore)) {
        php.writeFile(`${SESSION_DIR}/${sessFile}`, sessContent);
      }

      // Remove deleted files from VFS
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

      // Diff-write only new or modified workspace files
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
      let currentMethod: 'GET' | 'POST' = String(input.method || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
      let currentQuery = String(input.query || '').replace(/^\?+/, '').slice(0, 4096);
      let currentPostBody = currentMethod === 'POST' ? String(input.postBody || '').slice(0, MAX_PHP_BODY_BYTES) : '';
      const currentContentType =
        input.contentType && input.contentType.includes('json')
          ? 'application/json'
          : 'application/x-www-form-urlencoded';

      const redirectTrail: string[] = [cleanEntry];
      const accumulatedErrors: string[] = [];
      let finalResponse: any = null;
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
        const reqHeaders: Record<string, string> = {
          host: 'localhost'
        };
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

        let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(() => reject(new Error('Eksekusi PHP melebihi batas waktu 6 detik.')), remainingMs);
        });

        let response: any;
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

      const updatedSessionStore: Record<string, string> = {};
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
