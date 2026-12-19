#!/usr/bin/env node
/**
 * Chat Ocong Local Companion — Authenticated, Loopback-Only OS-Native Shell Bridge
 * Supports Linux ($SHELL / bash / zsh / sh), Windows (pwsh / powershell / cmd), and macOS ($SHELL / zsh / bash).
 * Zero external npm dependencies (uses Node.js built-ins only, Node >= 18).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 47910;
const DEFAULT_MAX_SESSIONS = 4;
const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_INPUT_BYTES = 64 * 1024;
const MAX_SCROLLBACK_CHARS = 512 * 1024;
const MAX_BODY_BYTES = 256 * 1024;

const DEFAULT_ALLOWED_ORIGINS = [
  'https://chat-ocongai.netlify.app',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173'
];

const SENSITIVE_ENV_RE = /(API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY|COOKIE|BEARER|CREDENTIAL)/i;

function defaultExistsExecutable(targetPath) {
  try {
    fs.accessSync(targetPath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function defaultFindOnPath(binaryName, env = process.env, existsFn = defaultExistsExecutable, platform = process.platform) {
  const pathVar = env.PATH || env.Path || '';
  const sep = platform === 'win32' ? ';' : ':';
  const dirs = pathVar.split(sep).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, binaryName);
    if (existsFn(candidate)) return candidate;
  }
  return '';
}

/**
 * Detect the best native shell for the current operating system.
 * Accepts optional overrides for deterministic unit testing across OSes.
 */
export function detectOsShell(opts = {}) {
  const platform = opts.platform || process.platform;
  const env = opts.env || process.env;
  const existsFn = opts.existsFn || defaultExistsExecutable;
  const findOnPath = opts.findOnPath || ((bin) => defaultFindOnPath(bin, env, existsFn, platform));

  if (opts.preferredShell) {
    const raw = String(opts.preferredShell).trim();
    if (raw && (existsFn(raw) || findOnPath(raw))) {
      const resolved = existsFn(raw) ? raw : findOnPath(raw);
      return {
        platform,
        name: path.basename(resolved).replace(/\.exe$/i, ''),
        path: resolved,
        args: buildDefaultShellArgs(platform, resolved),
        available: true
      };
    }
  }

  if (platform === 'win32') {
    const sysRoot = env.SystemRoot || env.WINDIR || 'C:\\Windows';
    const candidates = [
      { name: 'pwsh', probes: [findOnPath('pwsh.exe'), 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'] },
      { name: 'powershell', probes: [findOnPath('powershell.exe'), path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')] },
      { name: 'cmd', probes: [env.COMSPEC || '', findOnPath('cmd.exe'), path.join(sysRoot, 'System32', 'cmd.exe')] }
    ];
    for (const group of candidates) {
      for (const candidate of group.probes) {
        if (candidate && existsFn(candidate)) {
          return {
            platform,
            name: group.name,
            path: candidate,
            args: buildDefaultShellArgs(platform, candidate),
            available: true
          };
        }
      }
    }
    return { platform, name: 'cmd', path: 'cmd.exe', args: ['/Q'], available: false };
  }

  const preferredCandidates =
    platform === 'darwin'
      ? [env.SHELL, '/bin/zsh', '/usr/bin/zsh', '/bin/bash', '/usr/bin/bash', '/bin/sh']
      : [env.SHELL, '/usr/bin/bash', '/bin/bash', '/usr/bin/zsh', '/bin/zsh', '/bin/sh'];

  for (const candidate of preferredCandidates) {
    if (candidate && existsFn(candidate)) {
      return {
        platform,
        name: path.basename(candidate),
        path: candidate,
        args: buildDefaultShellArgs(platform, candidate),
        available: true
      };
    }
  }

  return {
    platform,
    name: 'sh',
    path: '/bin/sh',
    args: ['-i'],
    available: false
  };
}

export function buildDefaultShellArgs(platform, shellPath) {
  const base = (platform === 'win32'
    ? path.win32.basename(String(shellPath || ''))
    : path.posix.basename(String(shellPath || ''))
  ).toLowerCase();
  if (platform === 'win32') {
    if (base.startsWith('pwsh') || base.startsWith('powershell')) {
      return ['-NoLogo', '-NoExit'];
    }
    return ['/Q'];
  }
  if (base === 'bash' || base === 'zsh') return ['-i'];
  return [];
}

function detectPython3PtySupport(platform = process.platform) {
  if (platform === 'win32') return '';
  for (const p of ['/usr/bin/python3', '/usr/local/bin/python3', '/opt/homebrew/bin/python3']) {
    if (defaultExistsExecutable(p)) return p;
  }
  return defaultFindOnPath('python3');
}

function buildSanitizedChildEnv(baseEnv = process.env) {
  const clean = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (typeof v !== 'string') continue;
    if (k.startsWith('OCONG_')) continue;
    if (SENSITIVE_ENV_RE.test(k)) continue;
    clean[k] = v;
  }
  if (!clean.TERM) clean.TERM = 'xterm-256color';
  if (!clean.COLORTERM) clean.COLORTERM = 'truecolor';
  return clean;
}

function safeTokenEquals(expected, provided) {
  const a = Buffer.from(String(expected || ''), 'utf8');
  const b = Buffer.from(String(provided || ''), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isOriginAllowed(origin, allowlist) {
  const clean = String(origin || '').trim().replace(/\/+$/, '');
  if (!clean) return false;
  if (allowlist.has(clean)) return true;
  try {
    const parsed = new URL(clean);
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]')
    ) {
      return allowlist.has(`${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}`)
        || allowlist.has(`${parsed.protocol}//${parsed.hostname}:*`);
    }
  } catch {
    return false;
  }
  return false;
}

function resolveSafeCwd(requestedCwd, rootDir) {
  const baseRoot = rootDir ? path.resolve(rootDir) : os.homedir();
  if (!requestedCwd || String(requestedCwd).trim() === '' || requestedCwd === '.') {
    return baseRoot;
  }
  const target = path.isAbsolute(requestedCwd)
    ? path.resolve(requestedCwd)
    : path.resolve(baseRoot, requestedCwd);
  if (rootDir) {
    const normRoot = baseRoot.endsWith(path.sep) ? baseRoot : baseRoot + path.sep;
    if (target !== baseRoot && !target.startsWith(normRoot)) {
      throw new Error('Direktori kerja di luar batas --root yang diizinkan.');
    }
  }
  const stat = fs.statSync(target);
  if (!stat.isDirectory()) throw new Error('Direktori kerja bukan folder.');
  return target;
}

// Inline POSIX PTY bridge for Linux/macOS interactive shells with real resize + signals.
const POSIX_PTY_BRIDGE_PY = `
import fcntl, json, os, pty, select, signal, struct, sys, termios

shell = sys.argv[1]
shell_args = json.loads(sys.argv[2])
cols = int(sys.argv[3])
rows = int(sys.argv[4])

master_fd, slave_fd = pty.openpty()

def set_size(fd, c, r):
    try:
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", max(10, r), max(20, c), 0, 0))
    except Exception:
        pass

set_size(slave_fd, cols, rows)

pid = os.fork()
if pid == 0:
    os.setsid()
    try:
        fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)
    except Exception:
        pass
    os.dup2(slave_fd, 0)
    os.dup2(slave_fd, 1)
    os.dup2(slave_fd, 2)
    os.close(master_fd)
    os.close(slave_fd)
    os.execv(shell, [shell] + shell_args)
    os._exit(127)

os.close(slave_fd)
ctrl_fd = 3
running = True

def handle_term(signum, frame):
    global running
    running = False
    try:
        os.killpg(pid, signal.SIGTERM)
    except Exception:
        pass

signal.signal(signal.SIGTERM, handle_term)
signal.signal(signal.SIGINT, handle_term)

ctrl_buf = b""
while running:
    rfds = [master_fd, 0]
    try:
        os.fstat(ctrl_fd)
        rfds.append(ctrl_fd)
    except Exception:
        pass
    try:
        ready, _, _ = select.select(rfds, [], [], 0.25)
    except Exception:
        break
    if master_fd in ready:
        try:
            chunk = os.read(master_fd, 8192)
            if not chunk:
                break
            sys.stdout.buffer.write(chunk)
            sys.stdout.buffer.flush()
        except OSError:
            break
    if 0 in ready:
        try:
            data = os.read(0, 4096)
            if not data:
                break
            os.write(master_fd, data)
        except OSError:
            break
    if ctrl_fd in ready:
        try:
            cdata = os.read(ctrl_fd, 2048)
            if cdata:
                ctrl_buf += cdata
                while b"\\n" in ctrl_buf:
                    line, ctrl_buf = ctrl_buf.split(b"\\n", 1)
                    try:
                        cmd = json.loads(line.decode("utf-8", "ignore"))
                        if cmd.get("type") == "resize":
                            set_size(master_fd, int(cmd.get("cols", 96)), int(cmd.get("rows", 24)))
                        elif cmd.get("type") == "signal":
                            sig_name = cmd.get("sig", "SIGINT")
                            sig_num = signal.SIGTERM if sig_name == "SIGTERM" else signal.SIGINT
                            os.killpg(pid, sig_num)
                    except Exception:
                        pass
        except OSError:
            pass
    wpid, status = os.waitpid(pid, os.WNOHANG)
    if wpid == pid:
        code = os.waitstatus_to_exitcode(status) if hasattr(os, "waitstatus_to_exitcode") else (status >> 8)
        os.close(master_fd)
        sys.exit(code)

try:
    os.killpg(pid, signal.SIGTERM)
except Exception:
    pass
try:
    _, status = os.waitpid(pid, 0)
    code = os.waitstatus_to_exitcode(status) if hasattr(os, "waitstatus_to_exitcode") else (status >> 8)
except Exception:
    code = 0
os.close(master_fd)
sys.exit(code)
`;

function computeWsAcceptKey(clientKey) {
  return crypto
    .createHash('sha1')
    .update(`${String(clientKey || '').trim()}258EAFA5-E914-47DA-95CA-C5AB0C5B11`)
    .digest('base64');
}

function encodeWsFrame(payloadText, opcode = 0x1) {
  const payload = Buffer.from(String(payloadText ?? ''), 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function createWsFrameDecoder(onMessage, onClose) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const b0 = buf[0];
      const b1 = buf[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;
      if (payloadLen === 126) {
        if (buf.length < 4) return;
        payloadLen = buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buf.length < 10) return;
        const bigLen = buf.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_INPUT_BYTES * 2)) {
          onClose();
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + payloadLen) return;
      const mask = masked ? buf.subarray(offset, offset + 4) : null;
      offset += maskLen;
      const payload = Buffer.from(buf.subarray(offset, offset + payloadLen));
      buf = buf.subarray(offset + payloadLen);
      if (mask) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= mask[i % 4];
        }
      }
      if (opcode === 0x8) {
        onClose();
        return;
      }
      if (opcode === 0x9) {
        onMessage({ __pong: payload });
        continue;
      }
      if (opcode === 0x1 || opcode === 0x2) {
        onMessage(payload.toString('utf8'));
      }
    }
  };
}

class CompanionSession {
  constructor({ id, shellInfo, cwd, cols = 96, rows = 24, python3Path = '' }) {
    this.id = id;
    this.shellInfo = shellInfo;
    this.cwd = cwd;
    this.cols = Math.max(20, Math.min(300, Number(cols) || 96));
    this.rows = Math.max(10, Math.min(120, Number(rows) || 24));
    this.createdAt = Date.now();
    this.lastActivityAt = Date.now();
    this.closed = false;
    this.exitCode = null;
    this.seq = 0;
    this.chunks = [];
    this.totalChars = 0;
    this.subscribers = new Set();

    const env = buildSanitizedChildEnv(process.env);
    if (shellInfo.platform !== 'win32' && python3Path) {
      this.ptyBackend = 'python3-pty';
      this.proc = spawn(
        python3Path,
        ['-u', '-c', POSIX_PTY_BRIDGE_PY, shellInfo.path, JSON.stringify(shellInfo.args), String(this.cols), String(this.rows)],
        { cwd, env, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] }
      );
      this.ctrlStream = this.proc.stdio[3] || null;
    } else {
      this.ptyBackend = 'pipe-interactive';
      this.proc = spawn(shellInfo.path, shellInfo.args, {
        cwd,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      });
      this.ctrlStream = null;
    }

    const handleData = (buf) => {
      const text = buf.toString('utf8');
      this.appendOutput(text);
    };
    this.proc.stdout?.on('data', handleData);
    this.proc.stderr?.on('data', handleData);
    this.proc.on('error', (err) => {
      this.appendOutput(`\r\n[Companion] Gagal menjalankan shell: ${err.message}\r\n`);
    });
    this.proc.on('close', (code) => {
      this.closed = true;
      this.exitCode = typeof code === 'number' ? code : 0;
      this.emit({ type: 'exit', code: this.exitCode });
    });
  }

  appendOutput(text) {
    if (!text) return;
    this.lastActivityAt = Date.now();
    const seq = ++this.seq;
    this.chunks.push({ seq, data: text });
    this.totalChars += text.length;
    while (this.totalChars > MAX_SCROLLBACK_CHARS && this.chunks.length > 1) {
      const dropped = this.chunks.shift();
      this.totalChars -= dropped.data.length;
    }
    this.emit({ type: 'output', data: text, seq });
  }

  getOutputSince(sinceSeq = 0) {
    const cursor = Number(sinceSeq) || 0;
    let out = '';
    for (const item of this.chunks) {
      if (item.seq > cursor) out += item.data;
    }
    return {
      data: out,
      nextSeq: this.seq,
      closed: this.closed,
      exitCode: this.exitCode ?? 0,
      cwd: this.cwd,
      ptyBackend: this.ptyBackend
    };
  }

  write(data) {
    if (this.closed || !this.proc?.stdin?.writable) return false;
    const raw = String(data ?? '');
    if (Buffer.byteLength(raw, 'utf8') > MAX_INPUT_BYTES) {
      throw new Error('Input melebihi batas 64 KB.');
    }
    this.lastActivityAt = Date.now();
    this.proc.stdin.write(raw);
    return true;
  }

  resize(cols, rows) {
    this.cols = Math.max(20, Math.min(300, Number(cols) || this.cols));
    this.rows = Math.max(10, Math.min(120, Number(rows) || this.rows));
    this.lastActivityAt = Date.now();
    if (this.ctrlStream && this.ctrlStream.writable) {
      this.ctrlStream.write(`${JSON.stringify({ type: 'resize', cols: this.cols, rows: this.rows })}\n`);
      return true;
    }
    return false;
  }

  signal(sig = 'SIGINT') {
    if (this.closed) return false;
    const safeSig = sig === 'SIGTERM' ? 'SIGTERM' : 'SIGINT';
    this.lastActivityAt = Date.now();
    if (this.ctrlStream && this.ctrlStream.writable) {
      this.ctrlStream.write(`${JSON.stringify({ type: 'signal', sig: safeSig })}\n`);
      return true;
    }
    try {
      this.proc.kill(safeSig);
      return true;
    } catch {
      return false;
    }
  }

  emit(payload) {
    for (const fn of this.subscribers) {
      try { fn(payload); } catch {}
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      if (this.ctrlStream?.writable) {
        this.ctrlStream.write(`${JSON.stringify({ type: 'signal', sig: 'SIGTERM' })}\n`);
      }
      this.proc.kill('SIGTERM');
    } catch {}
    const killTimer = setTimeout(() => {
      try { this.proc.kill('SIGKILL'); } catch {}
    }, 800);
    killTimer.unref?.();
    this.subscribers.clear();
  }
}

export function parseCompanionArgs(argv = process.argv.slice(2)) {
  const opts = {
    host: DEFAULT_HOST,
    port: DEFAULT_PORT,
    token: '',
    rootDir: '',
    preferredShell: '',
    maxSessions: DEFAULT_MAX_SESSIONS,
    idleTimeoutMs: DEFAULT_IDLE_TIMEOUT_MS,
    allowOrigins: [...DEFAULT_ALLOWED_ORIGINS],
    consent: false
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port' && argv[i + 1]) opts.port = Number(argv[++i]) || DEFAULT_PORT;
    else if (a === '--host' && argv[i + 1]) opts.host = String(argv[++i]).trim();
    else if (a === '--token' && argv[i + 1]) opts.token = String(argv[++i]).trim();
    else if (a === '--root' && argv[i + 1]) opts.rootDir = path.resolve(argv[++i]);
    else if (a === '--shell' && argv[i + 1]) opts.preferredShell = String(argv[++i]).trim();
    else if (a === '--max-sessions' && argv[i + 1]) opts.maxSessions = Math.max(1, Math.min(12, Number(argv[++i]) || DEFAULT_MAX_SESSIONS));
    else if (a === '--allow-origin' && argv[i + 1]) opts.allowOrigins.push(String(argv[++i]).trim().replace(/\/+$/, ''));
    else if (a === '--consent') opts.consent = true;
  }
  return opts;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Body request terlalu besar.'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('JSON tidak valid.')); }
    });
    req.on('error', reject);
  });
}

function setCorsHeaders(res, origin, allowlist) {
  if (origin && isOriginAllowed(origin, allowlist)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Ocong-Companion-Token');
    res.setHeader('Access-Control-Max-Age', '600');
  }
}

function sendJson(res, status, body, origin, allowlist) {
  setCorsHeaders(res, origin, allowlist);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

export function createCompanionServer(options = {}) {
  const host = options.host || DEFAULT_HOST;
  const isLoopbackHost = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  if (!isLoopbackHost && !options.allowNonLoopback) {
    throw new Error('Local Companion wajib bind ke loopback (127.0.0.1) demi keamanan.');
  }

  const token = options.token || crypto.randomBytes(24).toString('base64url');
  const consentGranted = Boolean(options.consent);
  const rootDir = options.rootDir ? path.resolve(options.rootDir) : '';
  const maxSessions = Math.max(1, Math.min(12, Number(options.maxSessions) || DEFAULT_MAX_SESSIONS));
  const idleTimeoutMs = Number(options.idleTimeoutMs) || DEFAULT_IDLE_TIMEOUT_MS;
  const allowlist = new Set((options.allowOrigins || DEFAULT_ALLOWED_ORIGINS).map((o) => String(o).trim().replace(/\/+$/, '')));
  const shellInfo = options.shellInfo || detectOsShell({ preferredShell: options.preferredShell });
  const python3Path = shellInfo.platform === 'win32' ? '' : (options.python3Path ?? detectPython3PtySupport(shellInfo.platform));
  const ptyBackend = shellInfo.platform !== 'win32' && python3Path ? 'python3-pty' : 'pipe-interactive';
  const sessions = new Map();

  const reapTimer = setInterval(() => {
    const now = Date.now();
    for (const [sid, sess] of sessions.entries()) {
      if (sess.closed || now - sess.lastActivityAt > idleTimeoutMs) {
        sess.close();
        sessions.delete(sid);
      }
    }
  }, 60_000);
  reapTimer.unref?.();

  function extractToken(req, urlObj) {
    const hdr = String(req.headers['x-ocong-companion-token'] || '').trim();
    if (hdr) return hdr;
    const auth = String(req.headers.authorization || '').trim();
    if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
    return String(urlObj.searchParams.get('token') || '').trim();
  }

  function authorizeRequest(req, urlObj, res, origin) {
    if (!origin || !isOriginAllowed(origin, allowlist)) {
      sendJson(res, 403, { ok: false, errorCode: 'ORIGIN_NOT_ALLOWED', error: 'Origin tidak diizinkan mengakses Local Companion.' }, origin, allowlist);
      return false;
    }
    const provided = extractToken(req, urlObj);
    if (!safeTokenEquals(token, provided)) {
      sendJson(res, 401, { ok: false, errorCode: 'INVALID_PAIRING_TOKEN', error: 'Token pairing Local Companion tidak valid.' }, origin, allowlist);
      return false;
    }
    if (!consentGranted) {
      sendJson(res, 403, { ok: false, errorCode: 'PERMISSION_REQUIRED', error: 'Izin pengguna belum diberikan. Jalankan ulang companion dengan --consent atau setujui prompt.' }, origin, allowlist);
      return false;
    }
    return true;
  }

  const server = http.createServer(async (req, res) => {
    const origin = String(req.headers.origin || '').trim();
    const urlObj = new URL(req.url || '/', `http://${host}`);

    if (req.method === 'OPTIONS') {
      if (!origin || !isOriginAllowed(origin, allowlist)) {
        sendJson(res, 403, { ok: false, error: 'Origin ditolak.' }, origin, allowlist);
        return;
      }
      setCorsHeaders(res, origin, allowlist);
      res.writeHead(204);
      res.end();
      return;
    }

    if (urlObj.pathname === '/health' && req.method === 'GET') {
      // Health endpoint exposes only non-sensitive runtime metadata (no token or filesystem paths).
      if (origin && !isOriginAllowed(origin, allowlist)) {
        sendJson(res, 403, { ok: false, errorCode: 'ORIGIN_NOT_ALLOWED', error: 'Origin tidak diizinkan.' }, origin, allowlist);
        return;
      }
      sendJson(res, 200, {
        ok: true,
        service: 'ocong-local-companion',
        platform: shellInfo.platform,
        arch: process.arch,
        shell: { name: shellInfo.name, available: shellInfo.available },
        ptyBackend,
        consentGranted,
        requiresPairing: true,
        activeSessions: sessions.size,
        maxSessions
      }, origin, allowlist);
      return;
    }

    if (!authorizeRequest(req, urlObj, res, origin)) return;

    try {
      if (urlObj.pathname === '/status' && req.method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          platform: shellInfo.platform,
          shell: { name: shellInfo.name, path: shellInfo.path, available: shellInfo.available },
          ptyBackend,
          rootScoped: Boolean(rootDir),
          sessions: Array.from(sessions.values()).map((s) => ({
            id: s.id,
            closed: s.closed,
            exitCode: s.exitCode,
            ptyBackend: s.ptyBackend,
            createdAt: s.createdAt
          }))
        }, origin, allowlist);
        return;
      }

      if (urlObj.pathname === '/sessions' && req.method === 'POST') {
        const body = await readJsonBody(req);
        if (sessions.size >= maxSessions) {
          const oldestKey = sessions.keys().next().value;
          if (oldestKey) {
            sessions.get(oldestKey)?.close();
            sessions.delete(oldestKey);
          }
        }
        const cwd = resolveSafeCwd(body.cwd, rootDir);
        const sid = crypto.randomBytes(12).toString('hex');
        const session = new CompanionSession({
          id: sid,
          shellInfo,
          cwd,
          cols: body.cols,
          rows: body.rows,
          python3Path
        });
        sessions.set(sid, session);
        sendJson(res, 201, {
          ok: true,
          sessionId: sid,
          platform: shellInfo.platform,
          shell: { name: shellInfo.name, path: shellInfo.path },
          ptyBackend: session.ptyBackend,
          cwdLabel: rootDir ? path.relative(rootDir, cwd) || '.' : path.basename(cwd) || cwd
        }, origin, allowlist);
        return;
      }

      const m = urlObj.pathname.match(/^\/sessions\/([a-f0-9]+)(?:\/(input|output|resize|signal))?$/);
      if (!m) {
        sendJson(res, 404, { ok: false, error: 'Endpoint tidak ditemukan.' }, origin, allowlist);
        return;
      }
      const [, sid, action] = m;
      const session = sessions.get(sid);
      if (!session) {
        sendJson(res, 404, { ok: false, error: 'Sesi shell tidak ditemukan.' }, origin, allowlist);
        return;
      }

      if (!action && req.method === 'DELETE') {
        session.close();
        sessions.delete(sid);
        sendJson(res, 200, { ok: true, destroyed: true }, origin, allowlist);
        return;
      }

      if (action === 'output' && req.method === 'GET') {
        const since = Number(urlObj.searchParams.get('since') || 0);
        sendJson(res, 200, { ok: true, ...session.getOutputSince(since) }, origin, allowlist);
        return;
      }

      if (action === 'input' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const written = session.write(body.data);
        sendJson(res, 200, { ok: written }, origin, allowlist);
        return;
      }

      if (action === 'resize' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const resized = session.resize(body.cols, body.rows);
        sendJson(res, 200, { ok: true, ptyResized: resized }, origin, allowlist);
        return;
      }

      if (action === 'signal' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const sent = session.signal(body.signal);
        sendJson(res, 200, { ok: sent }, origin, allowlist);
        return;
      }

      sendJson(res, 405, { ok: false, error: 'Metode tidak didukung.' }, origin, allowlist);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || 'Permintaan gagal diproses.' }, origin, allowlist);
    }
  });

  server.on('upgrade', (req, socket) => {
    const origin = String(req.headers.origin || '').trim();
    const urlObj = new URL(req.url || '/', `http://${host}`);
    if (urlObj.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!origin || !isOriginAllowed(origin, allowlist)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!consentGranted) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    const sid = String(urlObj.searchParams.get('sessionId') || '').trim();
    const session = sessions.get(sid);
    if (!session) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    const wsKey = req.headers['sec-websocket-key'];
    if (!wsKey) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = computeWsAcceptKey(wsKey);
    socket.write([
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n'
    ].join('\r\n'));

    // Require authentication via either query token or first WS message {"type":"auth","token":"..."}.
    const queryToken = extractToken(req, urlObj);
    let authed = queryToken ? safeTokenEquals(token, queryToken) : false;

    const sendWs = (obj) => {
      if (!socket.destroyed && socket.writable) {
        socket.write(encodeWsFrame(JSON.stringify(obj)));
      }
    };

    let unsubscribed = false;
    const onEvent = (ev) => sendWs(ev);
    const attach = () => {
      session.subscribers.add(onEvent);
      sendWs({
        type: 'ready',
        sessionId: session.id,
        shell: { name: shellInfo.name, path: shellInfo.path },
        platform: shellInfo.platform,
        ptyBackend: session.ptyBackend
      });
      const backlog = session.getOutputSince(0);
      if (backlog.data) sendWs({ type: 'output', data: backlog.data, seq: backlog.nextSeq });
    };

    if (authed) {
      attach();
    } else if (queryToken) {
      sendWs({ type: 'error', errorCode: 'INVALID_PAIRING_TOKEN', error: 'Token pairing tidak valid.' });
      socket.end(encodeWsFrame('', 0x8));
      return;
    }

    const cleanup = () => {
      if (unsubscribed) return;
      unsubscribed = true;
      session.subscribers.delete(onEvent);
      try { socket.destroy(); } catch {}
    };

    const decoder = createWsFrameDecoder((msg) => {
      if (msg && typeof msg === 'object' && msg.__pong) {
        if (!socket.destroyed && socket.writable) {
          socket.write(encodeWsFrame(msg.__pong.toString('utf8'), 0xA));
        }
        return;
      }
      let parsed;
      try { parsed = JSON.parse(msg); } catch { return; }
      if (!authed) {
        if (parsed.type === 'auth' && safeTokenEquals(token, parsed.token)) {
          authed = true;
          attach();
        } else {
          sendWs({ type: 'error', errorCode: 'INVALID_PAIRING_TOKEN', error: 'Autentikasi pairing gagal.' });
          socket.end(encodeWsFrame('', 0x8));
        }
        return;
      }
      if (parsed.type === 'input') {
        try { session.write(parsed.data); } catch (err) { sendWs({ type: 'error', error: err.message }); }
      } else if (parsed.type === 'resize') {
        session.resize(parsed.cols, parsed.rows);
      } else if (parsed.type === 'signal') {
        session.signal(parsed.sig || 'SIGINT');
      }
    }, cleanup);

    socket.on('data', decoder);
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  function shutdown() {
    clearInterval(reapTimer);
    for (const sess of sessions.values()) {
      sess.close();
    }
    sessions.clear();
    server.close();
  }

  return {
    server,
    token,
    host,
    shellInfo,
    ptyBackend,
    consentGranted,
    allowlist,
    sessions,
    shutdown
  };
}

async function confirmInteractiveConsent(shellInfo, rootDir) {
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    console.log('');
    console.log('PERINGATAN KEAMANAN — Chat Ocong Local Companion');
    console.log(`Shell lokal yang akan dibuka: ${shellInfo.name} (${shellInfo.path})`);
    console.log(`Cakupan direktori awal      : ${rootDir || os.homedir()}`);
    rl.question('Izinkan Chat Ocong terhubung ke shell perangkat ini? (ketik "ya"): ', (ans) => {
      rl.close();
      resolve(String(ans || '').trim().toLowerCase() === 'ya');
    });
  });
}

async function main() {
  const args = parseCompanionArgs();
  const shellInfo = detectOsShell({ preferredShell: args.preferredShell });
  let consent = args.consent;
  if (!consent) {
    consent = await confirmInteractiveConsent(shellInfo, args.rootDir);
  }
  const companion = createCompanionServer({
    ...args,
    consent,
    shellInfo
  });

  companion.server.listen(args.port, companion.host, () => {
    console.log('==============================================================');
    console.log('Chat Ocong Local Companion aktif (loopback-only)');
    console.log(`URL     : http://${companion.host}:${args.port}`);
    console.log(`OS      : ${companion.shellInfo.platform} (${process.arch})`);
    console.log(`Shell   : ${companion.shellInfo.name} (${companion.shellInfo.path})`);
    console.log(`Backend : ${companion.ptyBackend}`);
    console.log(`Consent : ${companion.consentGranted ? 'Diberikan' : 'BELUM DIBERIKAN (jalankan dengan --consent)'}`);
    console.log(`Origins : ${Array.from(companion.allowlist).join(', ')}`);
    console.log('--------------------------------------------------------------');
    console.log(`Pairing Token (rahasia, hanya di sesi ini):`);
    console.log(companion.token);
    console.log('==============================================================');
  });

  const stop = () => {
    companion.shutdown();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err) => {
    console.error('[Local Companion] Gagal mulai:', err?.message || err);
    process.exit(1);
  });
}
