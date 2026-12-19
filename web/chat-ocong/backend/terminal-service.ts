import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn, type ChildProcess, type SpawnOptionsWithoutStdio } from 'node:child_process';

export type TerminalRuntimeKind = 'linux' | 'netlify';
export type TerminalRuntimeMode = 'auto' | TerminalRuntimeKind;

export interface TerminalSandboxConfig {
  runtime: TerminalRuntimeKind;
  runtimeRequested: TerminalRuntimeMode;
  baseDir: string;
  maxSessions: number;
  sessionTimeoutMs: number;
  commandTimeoutMs: number;
  maxOutputBytes: number;
  maxMemoryMb: number;
  maxCpuSeconds: number;
  maxDiskMb: number;
  maxProcesses: number;
  serviceUrl: string;
  serviceSecret: string;
  requireServiceSecret: boolean;
}

export interface TerminalCapabilities {
  runtime: TerminalRuntimeKind;
  runtimeRequested: TerminalRuntimeMode;
  platform: string;
  arch: string;
  supported: boolean;
  remoteConfigured: boolean;
  ptyBackend: 'node-pty' | 'python3-pty' | 'remote-linux-proxy' | 'unsupported';
  nodejs: { available: boolean; version: string };
  websocket: { available: boolean; persistentServerWs: boolean; remoteSupported: boolean };
  nodePty: { installed: boolean; available: boolean; reason: string };
  bash: { available: boolean; path: string };
  python3: { available: boolean; path: string };
  childProcess: { available: boolean; persistent: boolean };
  interactiveSession: boolean;
  writableWorkspace: boolean;
  nonRootEnforced: boolean;
  limitations: string[];
  limits: {
    maxSessions: number;
    sessionTimeoutMs: number;
    commandTimeoutMs: number;
    maxOutputBytes: number;
    maxMemoryMb: number;
    maxCpuSeconds: number;
    maxDiskMb: number;
    maxProcesses: number;
  };
}

export interface ProjectFileRecord {
  id?: string;
  path: string;
  content: string;
  language?: string;
  size_bytes?: number;
}

export interface FsSyncDiff {
  upserted: Array<{ path: string; content: string; language: string; size_bytes: number }>;
  deleted: string[];
}

export interface TerminalSessionEvents {
  onOutput?: (data: string) => void;
  onState?: (state: { cwd: string; exitCode: number; busy: boolean; pid: number | null }) => void;
  onFsSync?: (diff: FsSyncDiff) => void;
  onNotice?: (message: string, level?: 'info' | 'warn' | 'error') => void;
  onCommandComplete?: (entry: { command: string; cwd: string; exitCode: number }) => void;
  onExit?: (code: number) => void;
}

const OSC_STATE_RE = /\x1b\]633;OCONG;(-?\d+);([^\x07\x1b]*)\x07/g;
const SENSITIVE_HISTORY_RE = /(?:API_KEY|SECRET|TOKEN|PASSWORD|PRIVATE_KEY|JWT_SECRET|TERMINAL_SERVICE_SECRET|BEARER\s+[A-Za-z0-9._-]{8,}|sk-[A-Za-z0-9]{12,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,})/i;
const SKIP_SYNC_DIRS = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'venv', '.pytest_cache']);
const MAX_DB_SYNC_FILE_BYTES = 512 * 1024;
const MAX_DB_SYNC_FILES = 200;
const MAX_HMAC_SKEW_SECONDS = 180;

const require = createRequire(import.meta.url);

export function isSafeTerminalServiceUrl(rawUrl: string | undefined): string {
  const clean = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    if (parsed.protocol === 'https:') return clean;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]')
    ) {
      return clean;
    }
    return '';
  } catch {
    return '';
  }
}

export function detectTerminalRuntime(env: Record<string, string | undefined> = process.env): {
  runtime: TerminalRuntimeKind;
  requested: TerminalRuntimeMode;
} {
  const raw = String(env.TERMINAL_RUNTIME || 'auto').trim().toLowerCase();
  if (raw === 'netlify') return { runtime: 'netlify', requested: 'netlify' };
  if (raw === 'linux') return { runtime: 'linux', requested: 'linux' };
  const isNetlifyEnv =
    String(env.NETLIFY || '').toLowerCase() === 'true' ||
    Boolean(env.AWS_LAMBDA_FUNCTION_NAME) ||
    Boolean(env.LAMBDA_TASK_ROOT);
  return {
    runtime: isNetlifyEnv ? 'netlify' : 'linux',
    requested: 'auto'
  };
}

export function resolveTerminalConfig(env: Record<string, string | undefined> = process.env): TerminalSandboxConfig {
  const clamp = (raw: string | undefined, def: number, min: number, max: number) => {
    const n = Number.parseInt(String(raw ?? def), 10);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  };
  const { runtime, requested } = detectTerminalRuntime(env);
  const rawRoot = String(env.TERMINAL_WORKSPACE_ROOT || env.TERMINAL_SANDBOX_BASE_DIR || '').trim();
  const defaultRoot =
    runtime === 'netlify'
      ? path.join('/tmp', 'ocong_terminal_workspace')
      : path.join(process.cwd(), 'data', 'terminal_sandboxes');
  return {
    runtime,
    runtimeRequested: requested,
    baseDir: path.resolve(rawRoot || defaultRoot),
    maxSessions: clamp(env.TERMINAL_MAX_SESSIONS, 4, 1, 20),
    sessionTimeoutMs: clamp(env.TERMINAL_SESSION_TIMEOUT, 15 * 60 * 1000, 30_000, 60 * 60 * 1000),
    commandTimeoutMs: clamp(env.TERMINAL_COMMAND_TIMEOUT, 30_000, 2_000, 120_000),
    maxOutputBytes: clamp(env.TERMINAL_MAX_OUTPUT_BYTES, 512 * 1024, 16 * 1024, 2 * 1024 * 1024),
    maxMemoryMb: clamp(env.TERMINAL_MAX_MEMORY_MB, 512, 128, 2048),
    maxCpuSeconds: clamp(env.TERMINAL_MAX_CPU, 15, 2, 120),
    maxDiskMb: clamp(env.TERMINAL_MAX_DISK_MB, 128, 16, 1024),
    maxProcesses: clamp(env.TERMINAL_MAX_PROCESSES, 32, 8, 128),
    serviceUrl: isSafeTerminalServiceUrl(env.TERMINAL_SERVICE_URL),
    serviceSecret: String(env.TERMINAL_SERVICE_SECRET || '').trim(),
    requireServiceSecret: String(env.TERMINAL_REQUIRE_SERVICE_SECRET || '').toLowerCase() === 'true'
  };
}

function isExecutableFile(targetPath: string): boolean {
  try {
    fs.accessSync(targetPath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export interface DetectedShellDescriptor {
  platform: string;
  name: string;
  path: string;
  available: boolean;
}

export function detectAvailableOsShells(
  env: Record<string, string | undefined> = process.env,
  platform: string = process.platform
): DetectedShellDescriptor[] {
  const results: DetectedShellDescriptor[] = [];
  const seen = new Set<string>();
  const pushIfValid = (candidate: string | undefined, fallbackName?: string) => {
    const clean = String(candidate || '').trim();
    if (!clean || seen.has(clean)) return;
    if (isExecutableFile(clean)) {
      seen.add(clean);
      results.push({
        platform,
        name: fallbackName || path.basename(clean).replace(/\.exe$/i, ''),
        path: clean,
        available: true
      });
    }
  };

  if (platform === 'win32') {
    const sysRoot = env.SystemRoot || env.WINDIR || 'C:\\Windows';
    pushIfValid('C:\\Program Files\\PowerShell\\7\\pwsh.exe', 'pwsh');
    pushIfValid(path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), 'powershell');
    pushIfValid(env.COMSPEC || path.join(sysRoot, 'System32', 'cmd.exe'), 'cmd');
  } else if (platform === 'darwin') {
    pushIfValid(env.SHELL);
    pushIfValid('/bin/zsh', 'zsh');
    pushIfValid('/bin/bash', 'bash');
    pushIfValid('/bin/sh', 'sh');
  } else {
    pushIfValid(env.SHELL);
    pushIfValid('/usr/bin/bash', 'bash');
    pushIfValid('/bin/bash', 'bash');
    pushIfValid('/usr/bin/zsh', 'zsh');
    pushIfValid('/bin/zsh', 'zsh');
    pushIfValid('/bin/sh', 'sh');
  }

  return results;
}

function tryLoadOptionalNodePty(): { installed: boolean; module: any; reason: string } {
  try {
    const resolved = require.resolve('node-pty');
    if (!resolved) {
      return { installed: false, module: null, reason: 'node-pty tidak terpasang' };
    }
    const mod = require('node-pty');
    if (mod && typeof mod.spawn === 'function') {
      return { installed: true, module: mod, reason: 'node-pty siap digunakan' };
    }
    return { installed: false, module: null, reason: 'node-pty tidak mengekspor spawn()' };
  } catch (err) {
    return {
      installed: false,
      module: null,
      reason: err instanceof Error ? err.message : 'node-pty belum terpasang; menggunakan POSIX pty.openpty() via python3'
    };
  }
}

export function probeTerminalCapabilities(env: Record<string, string | undefined> = process.env): TerminalCapabilities {
  const cfg = resolveTerminalConfig(env);
  const remoteConfigured = Boolean(cfg.serviceUrl && cfg.serviceSecret);

  const bashPresent = cfg.runtime === 'linux' && isExecutableFile('/usr/bin/bash');
  const pythonPresent = cfg.runtime === 'linux' && isExecutableFile('/usr/bin/python3');
  const nodePtyProbe = cfg.runtime === 'linux'
    ? tryLoadOptionalNodePty()
    : { installed: false, module: null, reason: 'Native C++ addon node-pty tidak didukung pada runtime serverless Netlify' };

  let writableWorkspace = false;
  try {
    fs.mkdirSync(cfg.baseDir, { recursive: true });
    fs.accessSync(cfg.baseDir, fs.constants.W_OK);
    writableWorkspace = true;
  } catch {
    writableWorkspace = false;
  }

  let ptyBackend: TerminalCapabilities['ptyBackend'] = 'unsupported';
  if (cfg.runtime === 'netlify') {
    ptyBackend = remoteConfigured ? 'remote-linux-proxy' : 'unsupported';
  } else if (nodePtyProbe.installed && bashPresent && String(env.TERMINAL_PTY_BACKEND || '') !== 'python3') {
    ptyBackend = 'node-pty';
  } else if (bashPresent && pythonPresent) {
    ptyBackend = 'python3-pty';
  }

  const limitations: string[] = [];
  if (cfg.runtime === 'netlify') {
    limitations.push(
      'Netlify Functions bersifat stateless/ephemeral HTTP (timeout singkat) sehingga tidak mendukung WebSocket upgrade persisten, PTY interaktif lokal, maupun child process /usr/bin/bash jangka panjang.',
      remoteConfigured
        ? 'Mode Bridge Aktif: request terminal diteruskan secara terotentikasi ke Linux Terminal Service eksternal melalui TERMINAL_SERVICE_URL.'
        : 'Sambungkan Linux laptop/VPS dengan TERMINAL_SERVICE_URL dan TERMINAL_SERVICE_SECRET untuk mengaktifkan Real Linux Terminal melalui Netlify.'
    );
  } else {
    if (!nodePtyProbe.installed) {
      limitations.push('Paket opsional node-pty belum terpasang; runtime memakai fallback Real POSIX PTY (/usr/bin/python3 pty.openpty + /usr/bin/bash).');
    }
    if (!bashPresent) limitations.push('/usr/bin/bash tidak ditemukan atau tidak executable.');
    if (!pythonPresent) limitations.push('/usr/bin/python3 tidak ditemukan atau tidak executable.');
  }

  return {
    runtime: cfg.runtime,
    runtimeRequested: cfg.runtimeRequested,
    platform: process.platform,
    arch: process.arch,
    supported: cfg.runtime === 'linux' && ptyBackend !== 'unsupported',
    remoteConfigured,
    ptyBackend,
    nodejs: { available: true, version: process.version },
    websocket: {
      available: cfg.runtime === 'linux',
      persistentServerWs: cfg.runtime === 'linux',
      remoteSupported: remoteConfigured
    },
    nodePty: {
      installed: nodePtyProbe.installed,
      available: cfg.runtime === 'linux' && nodePtyProbe.installed,
      reason: nodePtyProbe.reason
    },
    bash: {
      available: bashPresent,
      path: '/usr/bin/bash'
    },
    python3: {
      available: pythonPresent,
      path: '/usr/bin/python3'
    },
    childProcess: {
      available: cfg.runtime === 'linux',
      persistent: cfg.runtime === 'linux'
    },
    interactiveSession: cfg.runtime === 'linux' && (ptyBackend === 'node-pty' || ptyBackend === 'python3-pty'),
    writableWorkspace,
    nonRootEnforced: true,
    limitations,
    limits: {
      maxSessions: cfg.maxSessions,
      sessionTimeoutMs: cfg.sessionTimeoutMs,
      commandTimeoutMs: cfg.commandTimeoutMs,
      maxOutputBytes: cfg.maxOutputBytes,
      maxMemoryMb: cfg.maxMemoryMb,
      maxCpuSeconds: cfg.maxCpuSeconds,
      maxDiskMb: cfg.maxDiskMb,
      maxProcesses: cfg.maxProcesses
    }
  };
}

export function timingSafeMatch(aStr: string, bStr: string): boolean {
  const a = Buffer.from(String(aStr || ''), 'utf8');
  const b = Buffer.from(String(bStr || ''), 'utf8');
  if (!a.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function readHeaderCaseInsensitive(headers: Record<string, string | string[] | undefined>, name: string): string {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? String(v[0] || '') : String(v || '');
    }
  }
  return '';
}

export function signTerminalProxyHeaders(opts: {
  secret: string;
  userId?: number | string;
  projectId?: string;
  rawBody?: string;
  authorization?: string;
  timestampSec?: number;
}): Record<string, string> {
  const ts = Math.floor(opts.timestampSec ?? Date.now() / 1000);
  const uid = opts.userId !== undefined ? String(opts.userId) : '';
  const pid = String(opts.projectId || '');
  const bodyHash = crypto.createHash('sha256').update(String(opts.rawBody || ''), 'utf8').digest('hex');
  const sig = crypto.createHmac('sha256', opts.secret).update(`${ts}.${uid}.${pid}.${bodyHash}`).digest('hex');
  const out: Record<string, string> = {
    'X-Terminal-Secret': opts.secret,
    'X-Terminal-Ts': String(ts),
    'X-Terminal-Sig': sig
  };
  if (uid) out['X-Terminal-User-Id'] = uid;
  if (pid) out['X-Terminal-Project-Id'] = pid;
  if (opts.authorization) out.Authorization = opts.authorization;
  return out;
}

export function verifyTerminalServiceSecret(
  headers: Record<string, string | string[] | undefined>,
  env: Record<string, string | undefined> = process.env,
  rawBody = '',
  opts: { requireWhenConfigured?: boolean } = {}
): { ok: boolean; status?: number; error?: string; mode: 'direct-jwt' | 'service-secret' | 'hmac' } {
  const providedSecret = readHeaderCaseInsensitive(headers, 'x-terminal-secret').trim();
  const providedTs = readHeaderCaseInsensitive(headers, 'x-terminal-ts').trim();
  const providedSig = readHeaderCaseInsensitive(headers, 'x-terminal-sig').trim();
  const providedUserId = readHeaderCaseInsensitive(headers, 'x-terminal-user-id').trim();
  const providedProjectId = readHeaderCaseInsensitive(headers, 'x-terminal-project-id').trim();

  const hasProxyHeaders = Boolean(providedSecret || providedTs || providedSig || providedUserId);
  const mustVerify =
    Boolean(opts.requireWhenConfigured) ||
    String(env.TERMINAL_REQUIRE_SERVICE_SECRET || '').toLowerCase() === 'true' ||
    hasProxyHeaders;

  if (!mustVerify) {
    return { ok: true, mode: 'direct-jwt' };
  }

  const expectedSecret = String(env.TERMINAL_SERVICE_SECRET || '').trim();
  if (!expectedSecret) {
    return {
      ok: false,
      status: 503,
      error: 'TERMINAL_SERVICE_SECRET belum dikonfigurasi pada server Linux Terminal.',
      mode: 'service-secret'
    };
  }

  if (providedSecret && !timingSafeMatch(expectedSecret, providedSecret)) {
    return {
      ok: false,
      status: 403,
      error: 'TERMINAL_SERVICE_SECRET tidak valid.',
      mode: 'service-secret'
    };
  }

  if (providedTs || providedSig) {
    if (!providedTs || !providedSig) {
      return { ok: false, status: 403, error: 'Header tanda tangan terminal tidak lengkap.', mode: 'hmac' };
    }
    const tsNum = Number(providedTs);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > MAX_HMAC_SKEW_SECONDS) {
      return { ok: false, status: 403, error: 'Timestamp tanda tangan terminal kedaluwarsa.', mode: 'hmac' };
    }
    const bodyHash = crypto.createHash('sha256').update(String(rawBody || ''), 'utf8').digest('hex');
    const expectedSig = crypto
      .createHmac('sha256', expectedSecret)
      .update(`${tsNum}.${providedUserId}.${providedProjectId}.${bodyHash}`)
      .digest('hex');
    if (!timingSafeMatch(expectedSig, providedSig.toLowerCase())) {
      return { ok: false, status: 403, error: 'Tanda tangan HMAC terminal tidak valid.', mode: 'hmac' };
    }
    return { ok: true, mode: 'hmac' };
  }

  if (!providedSecret) {
    return {
      ok: false,
      status: 403,
      error: 'Header X-Terminal-Secret diperlukan untuk mengakses Terminal Service.',
      mode: 'service-secret'
    };
  }

  return { ok: true, mode: 'service-secret' };
}

export function sanitizeProjectIdSegment(projectId: string): string {
  const clean = String(projectId || '').trim().replace(/[^A-Za-z0-9_.-]/g, '_');
  if (!clean || clean === '.' || clean === '..') return 'default';
  return clean.slice(0, 80);
}

export function normalizeSandboxRelativePath(rawPath: string): string {
  const unix = String(rawPath || '').replace(/\\/g, '/').trim().replace(/^\/+/, '');
  if (!unix || unix === '.' || unix === '..') return '';
  const parts = unix.split('/').filter(Boolean);
  if (parts.some((p) => p === '.' || p === '..' || p.includes('\0'))) return '';
  return parts.join('/');
}

export function safeResolveInSandbox(sandboxRoot: string, rawRelativePath: string): string {
  const rel = normalizeSandboxRelativePath(rawRelativePath);
  if (!rel) throw new Error('Invalid relative path inside sandbox');
  const rootReal = fs.realpathSync(sandboxRoot);
  const candidate = path.resolve(rootReal, rel);
  if (candidate !== rootReal && !candidate.startsWith(rootReal + path.sep)) {
    throw new Error('Path traversal outside sandbox is forbidden');
  }
  let probe = candidate;
  while (probe && probe !== rootReal) {
    if (fs.existsSync(probe)) {
      const realProbe = fs.realpathSync(probe);
      if (realProbe !== rootReal && !realProbe.startsWith(rootReal + path.sep)) {
        throw new Error('Symlink escape outside sandbox is forbidden');
      }
      break;
    }
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  return candidate;
}

export function detectLanguageFromPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    '.html': 'html',
    '.htm': 'html',
    '.css': 'css',
    '.js': 'javascript',
    '.mjs': 'javascript',
    '.cjs': 'javascript',
    '.ts': 'typescript',
    '.tsx': 'typescript',
    '.jsx': 'javascript',
    '.py': 'python',
    '.php': 'php',
    '.sh': 'bash',
    '.bash': 'bash',
    '.json': 'json',
    '.md': 'markdown',
    '.sql': 'sql',
    '.txt': 'plaintext',
    '.yml': 'yaml',
    '.yaml': 'yaml',
    '.xml': 'xml'
  };
  return map[ext] || 'plaintext';
}

export function filterSensitiveHistoryCommand(command: string): string {
  const trimmed = String(command || '').replace(/[\r\n]+/g, ' ').trim();
  if (!trimmed || trimmed.length > 500) return '';
  if (SENSITIVE_HISTORY_RE.test(trimmed)) return '[redacted sensitive command]';
  return trimmed;
}

export function getSandboxUidGid(userId: number): { uid: number; gid: number } | null {
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    const safeId = Math.max(1, Math.abs(Math.floor(Number(userId) || 1)) % 50000);
    const uid = 100000 + safeId;
    return { uid, gid: uid };
  }
  return null;
}

function ensureSandboxHierarchy(config: TerminalSandboxConfig, userId: number, projectId: string) {
  const safeProj = sanitizeProjectIdSegment(projectId);
  const uidGid = getSandboxUidGid(userId);
  const userDir = path.join(config.baseDir, `u${Math.max(1, Math.floor(Number(userId) || 1))}`);
  const homeDir = path.join(userDir, '.home');
  const tmpDir = path.join(userDir, '.tmp');
  const projectDir = path.join(userDir, `p_${safeProj}`);
  const bashrcPath = path.join(userDir, '.ocong_bashrc');

  fs.mkdirSync(config.baseDir, { recursive: true });
  if (uidGid) {
    try { fs.chmodSync(config.baseDir, 0o711); } catch {}
  }

  for (const dir of [userDir, homeDir, tmpDir, projectDir]) {
    fs.mkdirSync(dir, { recursive: true });
    if (uidGid) {
      try { fs.chownSync(dir, uidGid.uid, uidGid.gid); } catch {}
      try { fs.chmodSync(dir, 0o700); } catch {}
    }
  }

  const bashrcContent = [
    'export HISTFILE=/dev/null',
    'export HISTSIZE=500',
    'unset HISTCONTROL',
    'cd() {',
    '  builtin cd "$@" || return $?',
    '  local real_pwd real_root',
    '  real_pwd=$(pwd -P 2>/dev/null || pwd)',
    '  real_root="${OCONG_PROJECT_ROOT:-/}"',
    '  case "$real_pwd" in',
    '    "$real_root"|"$real_root"/*) ;;',
    '    *)',
    '      echo "bash: cd: access restricted to project sandbox" >&2',
    '      builtin cd "$real_root" || true',
    '      return 1',
    '      ;;',
    '  esac',
    '}',
    '__ocong_prompt_hook() {',
    '  local __ec=$?',
    '  local __pwd',
    '  __pwd=$(pwd -P 2>/dev/null || pwd)',
    '  local __rel="${__pwd#"$OCONG_PROJECT_ROOT"}"',
    '  __rel="${__rel#/}"',
    '  [ -z "$__rel" ] && __rel="."',
    '  printf "\\033]633;OCONG;%s;%s\\007" "$__ec" "$__rel"',
    '  if [ "$__rel" = "." ]; then',
    '    PS1="\\[\\033[32m\\]ocong\\[\\033[0m\\]:\\[\\033[34m\\]~/project\\[\\033[0m\\]\\$ "',
    '  else',
    '    PS1="\\[\\033[32m\\]ocong\\[\\033[0m\\]:\\[\\033[34m\\]~/project/$__rel\\[\\033[0m\\]\\$ "',
    '  fi',
    '}',
    'PROMPT_COMMAND="__ocong_prompt_hook"',
    ''
  ].join('\n');

  fs.writeFileSync(bashrcPath, bashrcContent, { mode: 0o644 });
  if (uidGid) {
    try { fs.chownSync(bashrcPath, uidGid.uid, uidGid.gid); } catch {}
  }

  return {
    userDir,
    homeDir,
    tmpDir,
    projectDir: fs.realpathSync(projectDir),
    bashrcPath,
    uidGid
  };
}

const PYTHON_PTY_BRIDGE = String.raw`
import base64
import fcntl
import json
import os
import pty
import resource
import select
import signal
import struct
import sys
import termios

max_mem = int(os.environ.get('OCONG_RLIMIT_AS', str(512 * 1024 * 1024)))
max_fsize = int(os.environ.get('OCONG_RLIMIT_FSIZE', str(16 * 1024 * 1024)))
max_nproc = int(os.environ.get('OCONG_RLIMIT_NPROC', '32'))
project_root = os.environ.get('OCONG_PROJECT_ROOT', os.getcwd())
bashrc_path = os.environ.get('OCONG_BASHRC_PATH', '')
init_cols = int(os.environ.get('OCONG_INIT_COLS', '96'))
init_rows = int(os.environ.get('OCONG_INIT_ROWS', '24'))

master_fd, slave_fd = pty.openpty()
try:
    fcntl.ioctl(slave_fd, termios.TIOCSWINSZ, struct.pack('HHHH', init_rows, init_cols, 0, 0))
except Exception:
    pass

pid = os.fork()
if pid == 0:
    os.close(master_fd)
    if os.getuid() == 0 or os.geteuid() == 0:
        sys.stderr.write('Refusing to start interactive shell as root (UID 0)\n')
        os._exit(126)
    os.setsid()
    try:
        fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)
    except Exception:
        pass
    os.dup2(slave_fd, 0)
    os.dup2(slave_fd, 1)
    os.dup2(slave_fd, 2)
    if slave_fd > 2:
        os.close(slave_fd)
    try:
        resource.setrlimit(resource.RLIMIT_AS, (max_mem, max_mem))
    except Exception:
        pass
    try:
        resource.setrlimit(resource.RLIMIT_FSIZE, (max_fsize, max_fsize))
    except Exception:
        pass
    try:
        resource.setrlimit(resource.RLIMIT_NPROC, (max_nproc, max_nproc))
    except Exception:
        pass
    os.chdir(project_root)
    argv = ['/usr/bin/bash', '--rcfile', bashrc_path, '-i'] if bashrc_path else ['/usr/bin/bash', '--norc', '--noprofile', '-i']
    os.execv('/usr/bin/bash', argv)
    os._exit(1)

os.close(slave_fd)

def send_msg(obj):
    sys.stdout.write(json.dumps(obj, separators=(',', ':')) + '\n')
    sys.stdout.flush()

send_msg({'type': 'ready', 'pid': pid})

stdin_fd = sys.stdin.fileno()
flags = fcntl.fcntl(master_fd, fcntl.F_GETFL)
fcntl.fcntl(master_fd, fcntl.F_SETFL, flags | os.O_NONBLOCK)

stdin_buf = b''
eof_stdin = False
running = True

while running:
    watch = [master_fd]
    if not eof_stdin:
        watch.append(stdin_fd)
    try:
        rlist, _, _ = select.select(watch, [], [], 0.2)
    except InterruptedError:
        continue
    except Exception:
        break

    if master_fd in rlist:
        try:
            chunk = os.read(master_fd, 16384)
            if not chunk:
                running = False
            else:
                send_msg({'type': 'output', 'data': base64.b64encode(chunk).decode('ascii')})
        except BlockingIOError:
            pass
        except OSError:
            running = False

    if stdin_fd in rlist:
        try:
            raw = os.read(stdin_fd, 16384)
            if not raw:
                eof_stdin = True
                try:
                    os.killpg(pid, signal.SIGHUP)
                except Exception:
                    pass
            else:
                stdin_buf += raw
                while b'\n' in stdin_buf:
                    line, stdin_buf = stdin_buf.split(b'\n', 1)
                    if not line.strip():
                        continue
                    try:
                        cmd = json.loads(line.decode('utf-8', errors='replace'))
                        ctype = cmd.get('type')
                        if ctype == 'input':
                            payload = str(cmd.get('data', '')).encode('utf-8', errors='replace')
                            os.write(master_fd, payload)
                        elif ctype == 'resize':
                            cols = max(20, min(300, int(cmd.get('cols', 96))))
                            rows = max(5, min(120, int(cmd.get('rows', 24))))
                            fcntl.ioctl(master_fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
                            try:
                                pgid = os.tcgetpgrp(master_fd)
                                os.killpg(pgid, signal.SIGWINCH)
                            except Exception:
                                pass
                        elif ctype == 'signal':
                            sig_name = str(cmd.get('sig', 'SIGINT')).upper()
                            sig = getattr(signal, sig_name, signal.SIGINT)
                            sent = False
                            try:
                                pgid = os.tcgetpgrp(master_fd)
                                if pgid > 0:
                                    os.killpg(pgid, sig)
                                    sent = True
                            except Exception:
                                pass
                            if not sent and sig == signal.SIGINT:
                                os.write(master_fd, b'\x03')
                    except Exception:
                        pass
        except Exception:
            eof_stdin = True

    try:
        wpid, status = os.waitpid(pid, os.WNOHANG)
        if wpid == pid:
            code = os.waitstatus_to_exitcode(status) if hasattr(os, 'waitstatus_to_exitcode') else 0
            send_msg({'type': 'exit', 'code': int(code)})
            running = False
    except ChildProcessError:
        running = False

try:
    os.close(master_fd)
except Exception:
    pass
`;

export class TerminalSession {
  public readonly sessionId: string;
  public readonly userId: number;
  public readonly projectId: string;
  public readonly projectDir: string;
  public readonly config: TerminalSandboxConfig;
  public ptyBackend: 'node-pty' | 'python3-pty' = 'python3-pty';
  public cwd = '.';
  public lastExitCode = 0;
  public busy = false;
  public shellPid: number | null = null;
  public closed = false;
  public createdAt = Date.now();
  public lastActivityAt = Date.now();

  private readonly uidGid: { uid: number; gid: number } | null;
  private readonly homeDir: string;
  private readonly tmpDir: string;
  private readonly bashrcPath: string;
  private readonly listeners = new Set<TerminalSessionEvents>();
  private recentScrollback = '';
  private outputChunks: Array<{ seq: number; data: string }> = [];
  private outputSeq = 0;
  private proc: ChildProcess | null = null;
  private nodePtyTerm: any = null;
  private stdoutLineBuf = '';
  private oscRemainder = '';
  private currentCommandBuffer = '';
  private lastSubmittedCommand = '';
  private commandOutputBytes = 0;
  private commandTimeoutTimer: NodeJS.Timeout | null = null;
  private knownSnapshot = new Map<string, { mtimeMs: number; size: number; hash: string }>();
  private pendingFsSync: FsSyncDiff = { upserted: [], deleted: [] };

  constructor(opts: {
    sessionId?: string;
    userId: number;
    projectId: string;
    config: TerminalSandboxConfig;
    initialFiles?: ProjectFileRecord[];
    events?: TerminalSessionEvents;
    cols?: number;
    rows?: number;
  }) {
    if (opts.config.runtime === 'netlify') {
      throw new Error('Netlify runtime does not support local PTY TerminalSession.');
    }

    this.sessionId = opts.sessionId || crypto.randomUUID();
    this.userId = opts.userId;
    this.projectId = sanitizeProjectIdSegment(opts.projectId);
    this.config = opts.config;
    if (opts.events) this.listeners.add(opts.events);

    const dirs = ensureSandboxHierarchy(this.config, this.userId, this.projectId);
    this.projectDir = dirs.projectDir;
    this.homeDir = dirs.homeDir;
    this.tmpDir = dirs.tmpDir;
    this.bashrcPath = dirs.bashrcPath;
    this.uidGid = dirs.uidGid;

    if (Array.isArray(opts.initialFiles)) {
      this.syncProjectFilesToSandbox(opts.initialFiles, true);
    } else {
      this.knownSnapshot = this.scanSandboxSnapshot();
    }

    this.spawnPty(opts.cols || 96, opts.rows || 24);
  }

  private spawnPty(cols: number, rows: number) {
    const safeCols = Math.max(20, Math.min(300, cols));
    const safeRows = Math.max(5, Math.min(120, rows));
    const childEnv: Record<string, string> = {
      PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      HOME: this.homeDir,
      TMPDIR: this.tmpDir,
      USER: 'ocong',
      LOGNAME: 'ocong',
      TERM: 'xterm-256color',
      LANG: 'C.UTF-8',
      LC_ALL: 'C.UTF-8',
      PYTHONUNBUFFERED: '1',
      PYTHONDONTWRITEBYTECODE: '1',
      OCONG_PROJECT_ROOT: this.projectDir,
      OCONG_BASHRC_PATH: this.bashrcPath,
      OCONG_INIT_COLS: String(safeCols),
      OCONG_INIT_ROWS: String(safeRows),
      OCONG_RLIMIT_AS: String(this.config.maxMemoryMb * 1024 * 1024),
      OCONG_RLIMIT_FSIZE: String(Math.min(64, this.config.maxDiskMb) * 1024 * 1024),
      OCONG_RLIMIT_NPROC: String(this.config.maxProcesses)
    };

    const nodePtyProbe = tryLoadOptionalNodePty();
    if (nodePtyProbe.installed && nodePtyProbe.module && !this.uidGid && process.env.TERMINAL_PTY_BACKEND !== 'python3') {
      try {
        const argv = this.bashrcPath ? ['--rcfile', this.bashrcPath, '-i'] : ['--norc', '--noprofile', '-i'];
        const term = nodePtyProbe.module.spawn('/usr/bin/bash', argv, {
          name: 'xterm-256color',
          cols: safeCols,
          rows: safeRows,
          cwd: this.projectDir,
          env: childEnv
        });
        this.ptyBackend = 'node-pty';
        this.nodePtyTerm = term;
        this.shellPid = Number(term.pid) || null;
        term.onData((chunk: string) => this.processRawPtyOutput(chunk));
        term.onExit(({ exitCode }: { exitCode?: number }) => {
          this.clearCommandWatchdog();
          this.busy = false;
          if (!this.closed) {
            this.closed = true;
            const exitNum = Number.isFinite(Number(exitCode)) ? Number(exitCode) : 0;
            for (const l of this.listeners) l.onExit?.(exitNum);
          }
        });
        this.emitState();
        return;
      } catch {
        this.nodePtyTerm = null;
      }
    }

    this.ptyBackend = 'python3-pty';
    const spawnOpts: SpawnOptionsWithoutStdio = {
      cwd: this.projectDir,
      env: childEnv,
      stdio: 'pipe'
    };
    if (this.uidGid) {
      spawnOpts.uid = this.uidGid.uid;
      spawnOpts.gid = this.uidGid.gid;
    }

    const child = spawn('/usr/bin/python3', ['-u', '-c', PYTHON_PTY_BRIDGE], spawnOpts);
    this.proc = child;

    child.stdout?.on('data', (chunk: Buffer) => {
      this.stdoutLineBuf += chunk.toString('utf8');
      let nlIdx = this.stdoutLineBuf.indexOf('\n');
      while (nlIdx !== -1) {
        const line = this.stdoutLineBuf.slice(0, nlIdx).trim();
        this.stdoutLineBuf = this.stdoutLineBuf.slice(nlIdx + 1);
        if (line) this.handleBridgeMessage(line);
        nlIdx = this.stdoutLineBuf.indexOf('\n');
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      const msg = chunk.toString('utf8');
      if (msg.trim()) {
        this.emitOutput(`\r\n[terminal-bridge] ${msg}`);
      }
    });

    child.on('exit', (code) => {
      this.clearCommandWatchdog();
      this.busy = false;
      if (!this.closed) {
        this.closed = true;
        const exitNum = Number.isFinite(Number(code)) ? Number(code) : 0;
        for (const l of this.listeners) l.onExit?.(exitNum);
      }
    });
  }

  public addListener(listener: TerminalSessionEvents, replayScrollback = false): () => void {
    this.listeners.add(listener);
    if (replayScrollback && this.recentScrollback) {
      try { listener.onOutput?.(this.recentScrollback); } catch {}
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getOutputSince(sinceSeq = 0): {
    nextSeq: number;
    data: string;
    cwd: string;
    exitCode: number;
    busy: boolean;
    pid: number | null;
    closed: boolean;
    fsDiff: FsSyncDiff;
  } {
    const startSeq = Math.max(0, Number(sinceSeq) || 0);
    const data = this.outputChunks
      .filter((c) => c.seq > startSeq)
      .map((c) => c.data)
      .join('');
    const fsDiff: FsSyncDiff = {
      upserted: this.pendingFsSync.upserted.splice(0),
      deleted: this.pendingFsSync.deleted.splice(0)
    };
    return {
      nextSeq: this.outputSeq,
      data,
      cwd: this.cwd,
      exitCode: this.lastExitCode,
      busy: this.busy,
      pid: this.shellPid,
      closed: this.closed,
      fsDiff
    };
  }

  private emitOutput(text: string) {
    if (!text) return;
    this.outputSeq += 1;
    this.outputChunks.push({ seq: this.outputSeq, data: text });
    if (this.outputChunks.length > 400) {
      this.outputChunks.splice(0, this.outputChunks.length - 300);
    }
    this.recentScrollback += text;
    if (this.recentScrollback.length > 32768) {
      this.recentScrollback = this.recentScrollback.slice(-24576);
    }
    for (const l of this.listeners) {
      try { l.onOutput?.(text); } catch {}
    }
  }

  private emitState() {
    const st = { cwd: this.cwd, exitCode: this.lastExitCode, busy: this.busy, pid: this.shellPid };
    for (const l of this.listeners) {
      try { l.onState?.(st); } catch {}
    }
  }

  private handleBridgeMessage(line: string) {
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.type === 'ready') {
      this.shellPid = Number(msg.pid) || null;
      this.emitState();
      return;
    }
    if (msg.type === 'exit') {
      this.clearCommandWatchdog();
      this.busy = false;
      if (!this.closed) {
        this.closed = true;
        const exitNum = Number(msg.code) || 0;
        for (const l of this.listeners) l.onExit?.(exitNum);
      }
      return;
    }
    if (msg.type === 'output' && typeof msg.data === 'string') {
      const decoded = Buffer.from(msg.data, 'base64').toString('utf8');
      this.processRawPtyOutput(decoded);
    }
  }

  private processRawPtyOutput(chunk: string) {
    const combined = this.oscRemainder + chunk;
    this.oscRemainder = '';

    const lastEscIdx = combined.lastIndexOf('\x1b]633;');
    let safeText = combined;
    if (lastEscIdx !== -1) {
      const tail = combined.slice(lastEscIdx);
      if (!tail.includes('\x07')) {
        safeText = combined.slice(0, lastEscIdx);
        this.oscRemainder = tail.slice(0, 512);
      }
    }

    let promptHookFired = false;
    const stripped = safeText.replace(OSC_STATE_RE, (_full, codeStr, relCwd) => {
      promptHookFired = true;
      const parsedCode = Number.parseInt(String(codeStr), 10);
      this.lastExitCode = Number.isFinite(parsedCode) ? parsedCode : 0;
      const cleanRel = String(relCwd || '.').trim() || '.';
      this.cwd = cleanRel === '.' ? '.' : cleanRel.replace(/^\/+/, '');
      return '';
    });

    if (stripped) {
      this.commandOutputBytes += Buffer.byteLength(stripped, 'utf8');
      if (this.busy && this.commandOutputBytes > this.config.maxOutputBytes) {
        this.sendSignal('SIGINT');
        this.clearCommandWatchdog();
        this.busy = false;
        this.emitOutput('\r\n\x1b[33m[Terminal] Output limit reached (' + Math.round(this.config.maxOutputBytes / 1024) + ' KB); foreground process interrupted.\x1b[0m\r\n');
      } else {
        this.emitOutput(stripped);
      }
    }

    if (promptHookFired) {
      const wasBusy = this.busy;
      this.busy = false;
      this.clearCommandWatchdog();
      this.commandOutputBytes = 0;

      if (wasBusy && this.lastSubmittedCommand) {
        const sanitizedCmd = filterSensitiveHistoryCommand(this.lastSubmittedCommand);
        if (sanitizedCmd) {
          for (const l of this.listeners) {
            try {
              l.onCommandComplete?.({
                command: sanitizedCmd,
                cwd: this.cwd,
                exitCode: this.lastExitCode
              });
            } catch {}
          }
        }
        this.lastSubmittedCommand = '';
      }

      const diff = this.collectFsChanges();
      if (diff.upserted.length > 0 || diff.deleted.length > 0) {
        this.pendingFsSync.upserted.push(...diff.upserted);
        this.pendingFsSync.deleted.push(...diff.deleted);
        for (const l of this.listeners) {
          try { l.onFsSync?.(diff); } catch {}
        }
      }

      this.emitState();
    }
  }

  public writeInput(data: string) {
    if (this.closed) return;
    if (this.ptyBackend === 'python3-pty' && !this.proc?.stdin?.writable) return;
    if (this.ptyBackend === 'node-pty' && !this.nodePtyTerm) return;

    this.lastActivityAt = Date.now();
    const str = String(data || '');

    if (!this.busy) {
      for (const ch of str) {
        if (ch === '\r' || ch === '\n') {
          const cmd = this.currentCommandBuffer.trim();
          this.currentCommandBuffer = '';
          if (cmd) {
            this.lastSubmittedCommand = cmd;
            this.busy = true;
            this.commandOutputBytes = 0;
            this.armCommandWatchdog();
            this.emitState();
          }
        } else if (ch === '\x7f' || ch === '\b') {
          this.currentCommandBuffer = this.currentCommandBuffer.slice(0, -1);
        } else if (ch === '\x03') {
          this.currentCommandBuffer = '';
        } else if (ch >= ' ') {
          this.currentCommandBuffer += ch;
        }
      }
    } else {
      if (str.includes('\x03')) {
        this.sendSignal('SIGINT');
      }
      this.armCommandWatchdog();
    }

    if (this.ptyBackend === 'node-pty' && this.nodePtyTerm) {
      this.nodePtyTerm.write(str);
    } else if (this.proc?.stdin?.writable) {
      this.proc.stdin.write(JSON.stringify({ type: 'input', data: str }) + '\n');
    }
  }

  public sendSignal(sig: 'SIGINT' | 'SIGTERM' | 'SIGKILL' = 'SIGINT') {
    if (this.closed) return;
    this.lastActivityAt = Date.now();
    if (this.ptyBackend === 'node-pty' && this.nodePtyTerm) {
      if (sig === 'SIGINT') this.nodePtyTerm.write('\x03');
      else this.nodePtyTerm.kill(sig);
      return;
    }
    if (this.proc?.stdin?.writable) {
      this.proc.stdin.write(JSON.stringify({ type: 'signal', sig }) + '\n');
    }
  }

  public resize(cols: number, rows: number) {
    if (this.closed) return;
    const safeCols = Math.max(20, Math.min(300, Number(cols) || 96));
    const safeRows = Math.max(5, Math.min(120, Number(rows) || 24));
    if (this.ptyBackend === 'node-pty' && this.nodePtyTerm) {
      try { this.nodePtyTerm.resize(safeCols, safeRows); } catch {}
      return;
    }
    if (this.proc?.stdin?.writable) {
      this.proc.stdin.write(JSON.stringify({ type: 'resize', cols: safeCols, rows: safeRows }) + '\n');
    }
  }

  private armCommandWatchdog() {
    this.clearCommandWatchdog();
    this.commandTimeoutTimer = setTimeout(() => {
      if (this.closed || !this.busy) return;
      this.sendSignal('SIGINT');
      this.emitOutput(`\r\n\x1b[33m[Terminal] Command timed out after ${Math.round(this.config.commandTimeoutMs / 1000)}s (SIGINT sent).\x1b[0m\r\n`);
      setTimeout(() => {
        if (!this.closed && this.busy) {
          this.sendSignal('SIGKILL');
          this.busy = false;
          this.lastExitCode = 137;
          this.emitState();
        }
      }, 1500);
    }, this.config.commandTimeoutMs);
  }

  private clearCommandWatchdog() {
    if (this.commandTimeoutTimer) {
      clearTimeout(this.commandTimeoutTimer);
      this.commandTimeoutTimer = null;
    }
  }

  public syncProjectFilesToSandbox(files: ProjectFileRecord[], pruneMissing = false) {
    const keepPaths = new Set<string>();
    let totalBytes = 0;

    for (const file of files) {
      const rel = normalizeSandboxRelativePath(file.path);
      if (!rel) continue;
      const content = String(file.content ?? '');
      const byteLen = Buffer.byteLength(content, 'utf8');
      totalBytes += byteLen;
      if (totalBytes > this.config.maxDiskMb * 1024 * 1024) break;

      keepPaths.add(rel);
      const target = safeResolveInSandbox(this.projectDir, rel);
      const parent = path.dirname(target);
      fs.mkdirSync(parent, { recursive: true });
      if (this.uidGid) {
        let cur = parent;
        while (cur.startsWith(this.projectDir) && cur !== this.projectDir) {
          try { fs.chownSync(cur, this.uidGid.uid, this.uidGid.gid); } catch {}
          cur = path.dirname(cur);
        }
      }
      const existingContent = fs.existsSync(target) && fs.statSync(target).isFile()
        ? fs.readFileSync(target, 'utf8')
        : null;
      if (existingContent !== content) {
        fs.writeFileSync(target, content, 'utf8');
      }
      if (this.uidGid) {
        try { fs.chownSync(target, this.uidGid.uid, this.uidGid.gid); } catch {}
      }
    }

    if (pruneMissing) {
      const current = this.scanSandboxSnapshot();
      for (const rel of current.keys()) {
        if (!keepPaths.has(rel)) {
          try {
            const p = safeResolveInSandbox(this.projectDir, rel);
            fs.rmSync(p, { force: true });
          } catch {}
        }
      }
    }

    this.knownSnapshot = this.scanSandboxSnapshot();
  }

  private scanSandboxSnapshot(): Map<string, { mtimeMs: number; size: number; hash: string }> {
    const result = new Map<string, { mtimeMs: number; size: number; hash: string }>();
    let totalDiskBytes = 0;

    const walk = (dir: string, prefix: string) => {
      if (result.size >= MAX_DB_SYNC_FILES) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (result.size >= MAX_DB_SYNC_FILES) break;
        if (ent.isSymbolicLink()) continue;
        if (SKIP_SYNC_DIRS.has(ent.name)) continue;
        const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          walk(full, rel);
        } else if (ent.isFile()) {
          try {
            const st = fs.statSync(full);
            totalDiskBytes += st.size;
            if (st.size > MAX_DB_SYNC_FILE_BYTES) continue;
            const buf = fs.readFileSync(full);
            if (buf.includes(0)) continue;
            const hash = crypto.createHash('sha1').update(buf).digest('hex');
            result.set(rel, { mtimeMs: st.mtimeMs, size: st.size, hash });
          } catch {}
        }
      }
    };

    walk(this.projectDir, '');
    if (totalDiskBytes > this.config.maxDiskMb * 1024 * 1024) {
      for (const l of this.listeners) {
        try { l.onNotice?.(`Disk sandbox mendekati/melebihi batas ${this.config.maxDiskMb} MB.`, 'warn'); } catch {}
      }
    }
    return result;
  }

  public collectFsChanges(): FsSyncDiff {
    const nextSnapshot = this.scanSandboxSnapshot();
    const upserted: FsSyncDiff['upserted'] = [];
    const deleted: string[] = [];

    for (const [rel, meta] of nextSnapshot.entries()) {
      const prev = this.knownSnapshot.get(rel);
      if (!prev || prev.hash !== meta.hash) {
        try {
          const full = safeResolveInSandbox(this.projectDir, rel);
          const content = fs.readFileSync(full, 'utf8');
          upserted.push({
            path: rel,
            content,
            language: detectLanguageFromPath(rel),
            size_bytes: Buffer.byteLength(content, 'utf8')
          });
        } catch {}
      }
    }

    for (const rel of this.knownSnapshot.keys()) {
      if (!nextSnapshot.has(rel)) {
        deleted.push(rel);
      }
    }

    this.knownSnapshot = nextSnapshot;
    return { upserted, deleted };
  }

  public destroy() {
    if (this.closed) return;
    this.closed = true;
    this.clearCommandWatchdog();
    this.busy = false;
    if (this.nodePtyTerm) {
      try { this.nodePtyTerm.kill('SIGTERM'); } catch {}
    }
    try { this.proc?.stdin?.end(); } catch {}
    try { this.proc?.kill('SIGTERM'); } catch {}
    const killTimer = setTimeout(() => {
      try {
        if (this.proc && !this.proc.killed) this.proc.kill('SIGKILL');
      } catch {}
      try {
        this.nodePtyTerm?.kill('SIGKILL');
      } catch {}
    }, 600);
    if (typeof killTimer.unref === 'function') killTimer.unref();
  }
}

export class TerminalSessionManager {
  public readonly config: TerminalSandboxConfig;
  private readonly sessions = new Map<string, TerminalSession>();
  private readonly reaperTimer: NodeJS.Timeout;

  constructor(env: Record<string, string | undefined> = process.env) {
    this.config = resolveTerminalConfig(env);
    this.reaperTimer = setInterval(() => this.reapIdleSessions(), 60_000);
    if (typeof this.reaperTimer.unref === 'function') {
      this.reaperTimer.unref();
    }
  }

  public getSessionKey(userId: number, projectId: string): string {
    return `${Math.max(1, Math.floor(Number(userId) || 1))}:${sanitizeProjectIdSegment(projectId)}`;
  }

  public getSession(userId: number, projectId: string): TerminalSession | null {
    return this.sessions.get(this.getSessionKey(userId, projectId)) || null;
  }

  public listUserSessions(userId: number): TerminalSession[] {
    const prefix = `${Math.max(1, Math.floor(Number(userId) || 1))}:`;
    return Array.from(this.sessions.entries())
      .filter(([k, sess]) => k.startsWith(prefix) && !sess.closed)
      .map(([, sess]) => sess);
  }

  public getOrCreateSession(opts: {
    userId: number;
    projectId: string;
    initialFiles?: ProjectFileRecord[];
    events?: TerminalSessionEvents;
    cols?: number;
    rows?: number;
    forceRestart?: boolean;
  }): TerminalSession {
    if (this.config.runtime === 'netlify') {
      throw new Error('Netlify runtime cannot spawn local PTY terminal sessions.');
    }

    const key = this.getSessionKey(opts.userId, opts.projectId);
    const existing = this.sessions.get(key);
    if (existing && !existing.closed && !opts.forceRestart) {
      existing.lastActivityAt = Date.now();
      if (Array.isArray(opts.initialFiles)) {
        existing.syncProjectFilesToSandbox(opts.initialFiles, false);
      }
      return existing;
    }
    if (existing) {
      existing.destroy();
      this.sessions.delete(key);
    }

    const userPrefix = `${Math.max(1, Math.floor(Number(opts.userId) || 1))}:`;
    const userSessions = Array.from(this.sessions.entries()).filter(([k]) => k.startsWith(userPrefix));
    while (userSessions.length >= this.config.maxSessions) {
      userSessions.sort((a, b) => a[1].lastActivityAt - b[1].lastActivityAt);
      const oldest = userSessions.shift();
      if (!oldest) break;
      oldest[1].destroy();
      this.sessions.delete(oldest[0]);
    }

    const session = new TerminalSession({
      userId: opts.userId,
      projectId: opts.projectId,
      config: this.config,
      initialFiles: opts.initialFiles,
      events: {
        ...opts.events,
        onExit: (code) => {
          if (this.sessions.get(key) === session) {
            this.sessions.delete(key);
          }
          opts.events?.onExit?.(code);
        }
      },
      cols: opts.cols,
      rows: opts.rows
    });
    this.sessions.set(key, session);
    return session;
  }

  public destroySession(userId: number, projectId: string): boolean {
    const key = this.getSessionKey(userId, projectId);
    const s = this.sessions.get(key);
    if (!s) return false;
    s.destroy();
    this.sessions.delete(key);
    return true;
  }

  public reapIdleSessions() {
    const now = Date.now();
    for (const [key, sess] of this.sessions.entries()) {
      if (sess.closed || now - sess.lastActivityAt > this.config.sessionTimeoutMs) {
        sess.destroy();
        this.sessions.delete(key);
      }
    }
  }

  public shutdown() {
    clearInterval(this.reaperTimer);
    for (const sess of this.sessions.values()) {
      sess.destroy();
    }
    this.sessions.clear();
  }
}

export interface AdapterCallResult {
  status: number;
  body: Record<string, unknown>;
}

export interface UnifiedTerminalAdapter {
  readonly runtime: TerminalRuntimeKind;
  getCapabilities(): TerminalCapabilities;
  createSession(params: {
    userId: number;
    projectId: string;
    initialFiles?: ProjectFileRecord[];
    cols?: number;
    rows?: number;
    restart?: boolean;
    authorization?: string;
  }): Promise<AdapterCallResult>;
  sendInput(params: {
    userId: number;
    projectId: string;
    data: string;
    authorization?: string;
  }): Promise<AdapterCallResult>;
  getOutput(params: {
    userId: number;
    projectId: string;
    since?: number;
    authorization?: string;
  }): Promise<AdapterCallResult>;
  resize(params: {
    userId: number;
    projectId: string;
    cols: number;
    rows: number;
    authorization?: string;
  }): Promise<AdapterCallResult>;
  sendSignal(params: {
    userId: number;
    projectId: string;
    signal?: 'SIGINT' | 'SIGTERM';
    authorization?: string;
  }): Promise<AdapterCallResult>;
  syncFiles(params: {
    userId: number;
    projectId: string;
    files: ProjectFileRecord[];
    prune?: boolean;
    authorization?: string;
  }): Promise<AdapterCallResult>;
  closeSession(params: {
    userId: number;
    projectId: string;
    authorization?: string;
  }): Promise<AdapterCallResult>;
  shutdown(): void;
}

export class LinuxTerminalAdapter implements UnifiedTerminalAdapter {
  public readonly runtime: TerminalRuntimeKind = 'linux';
  public readonly manager: TerminalSessionManager;
  private readonly env: Record<string, string | undefined>;

  constructor(env: Record<string, string | undefined> = process.env, manager?: TerminalSessionManager) {
    this.env = env;
    this.manager = manager || new TerminalSessionManager(env);
  }

  public getCapabilities(): TerminalCapabilities {
    return probeTerminalCapabilities({ ...this.env, TERMINAL_RUNTIME: 'linux' });
  }

  public async createSession(params: {
    userId: number;
    projectId: string;
    initialFiles?: ProjectFileRecord[];
    cols?: number;
    rows?: number;
    restart?: boolean;
  }): Promise<AdapterCallResult> {
    const caps = this.getCapabilities();
    if (!caps.supported) {
      return {
        status: 503,
        body: {
          ok: false,
          errorCode: 'TERMINAL_LINUX_DEPENDENCIES_MISSING',
          error: 'Runtime Linux belum siap: pastikan /usr/bin/bash dan /usr/bin/python3 (atau node-pty) tersedia.',
          capabilities: caps
        }
      };
    }
    const session = this.manager.getOrCreateSession({
      userId: params.userId,
      projectId: params.projectId,
      initialFiles: params.initialFiles,
      cols: params.cols,
      rows: params.rows,
      forceRestart: params.restart
    });
    return {
      status: 200,
      body: {
        ok: true,
        runtime: 'linux',
        ptyBackend: session.ptyBackend,
        sessionId: session.sessionId,
        projectId: params.projectId,
        cwd: session.cwd,
        exitCode: session.lastExitCode,
        busy: session.busy,
        pid: session.shellPid,
        capabilities: caps
      }
    };
  }

  public async sendInput(params: { userId: number; projectId: string; data: string }): Promise<AdapterCallResult> {
    const sess = this.manager.getSession(params.userId, params.projectId);
    if (!sess || sess.closed) {
      return { status: 404, body: { ok: false, errorCode: 'TERMINAL_SESSION_NOT_FOUND', error: 'Sesi terminal tidak aktif.' } };
    }
    sess.writeInput(String(params.data || '').slice(0, 32768));
    return {
      status: 200,
      body: { ok: true, sessionId: sess.sessionId, busy: sess.busy, cwd: sess.cwd }
    };
  }

  public async getOutput(params: { userId: number; projectId: string; since?: number }): Promise<AdapterCallResult> {
    const sess = this.manager.getSession(params.userId, params.projectId);
    if (!sess) {
      return { status: 404, body: { ok: false, errorCode: 'TERMINAL_SESSION_NOT_FOUND', error: 'Sesi terminal tidak ditemukan.' } };
    }
    const snap = sess.getOutputSince(params.since || 0);
    return {
      status: 200,
      body: {
        ok: true,
        sessionId: sess.sessionId,
        ...snap
      }
    };
  }

  public async resize(params: { userId: number; projectId: string; cols: number; rows: number }): Promise<AdapterCallResult> {
    const sess = this.manager.getSession(params.userId, params.projectId);
    if (!sess || sess.closed) {
      return { status: 404, body: { ok: false, errorCode: 'TERMINAL_SESSION_NOT_FOUND', error: 'Sesi terminal tidak aktif.' } };
    }
    sess.resize(params.cols, params.rows);
    return { status: 200, body: { ok: true, sessionId: sess.sessionId } };
  }

  public async sendSignal(params: { userId: number; projectId: string; signal?: 'SIGINT' | 'SIGTERM' }): Promise<AdapterCallResult> {
    const sig = params.signal === 'SIGTERM' ? 'SIGTERM' : 'SIGINT';
    const sess = this.manager.getSession(params.userId, params.projectId);
    if (sess && !sess.closed) {
      sess.sendSignal(sig);
      return { status: 200, body: { ok: true, active: true, signal: sig } };
    }
    return { status: 200, body: { ok: true, active: false, signal: sig } };
  }

  public async syncFiles(params: { userId: number; projectId: string; files: ProjectFileRecord[]; prune?: boolean }): Promise<AdapterCallResult> {
    const sess = this.manager.getSession(params.userId, params.projectId);
    if (sess && !sess.closed) {
      sess.syncProjectFilesToSandbox(params.files, Boolean(params.prune));
    }
    return {
      status: 200,
      body: {
        ok: true,
        syncedCount: params.files.length,
        activeSession: Boolean(sess && !sess.closed)
      }
    };
  }

  public async closeSession(params: { userId: number; projectId: string }): Promise<AdapterCallResult> {
    const destroyed = this.manager.destroySession(params.userId, params.projectId);
    return { status: 200, body: { ok: true, destroyed } };
  }

  public shutdown() {
    this.manager.shutdown();
  }
}

export class NetlifyTerminalAdapter implements UnifiedTerminalAdapter {
  public readonly runtime: TerminalRuntimeKind = 'netlify';
  private readonly env: Record<string, string | undefined>;
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(env: Record<string, string | undefined> = process.env, fetchImpl: typeof globalThis.fetch = globalThis.fetch) {
    this.env = env;
    this.fetchImpl = fetchImpl;
  }

  public getCapabilities(): TerminalCapabilities {
    return probeTerminalCapabilities({ ...this.env, TERMINAL_RUNTIME: 'netlify' });
  }

  private unsupportedResponse(): AdapterCallResult {
    const capabilities = this.getCapabilities();
    return {
      status: 501,
      body: {
        ok: false,
        runtime: 'netlify',
        errorCode: 'TERMINAL_NETLIFY_UNSUPPORTED_PTY',
        error:
          'Real Linux Terminal tidak dapat dijalankan langsung di Netlify Serverless karena tidak mendukung PTY (node-pty), WebSocket persisten, atau proses bash interaktif jangka panjang. Sambungkan TERMINAL_SERVICE_URL & TERMINAL_SERVICE_SECRET ke backend Linux self-hosted untuk mode Remote Bridge.',
        capabilities
      }
    };
  }

  private async forwardRemote(
    method: string,
    endpointPath: string,
    params: { userId: number; projectId: string; authorization?: string },
    bodyObj?: Record<string, unknown>,
    queryStr = ''
  ): Promise<AdapterCallResult> {
    const cfg = resolveTerminalConfig({ ...this.env, TERMINAL_RUNTIME: 'netlify' });
    if (!cfg.serviceUrl || !cfg.serviceSecret) {
      return this.unsupportedResponse();
    }

    const rawBody = bodyObj ? JSON.stringify(bodyObj) : '';
    const headers: Record<string, string> = {
      ...signTerminalProxyHeaders({
        secret: cfg.serviceSecret,
        userId: params.userId,
        projectId: params.projectId,
        rawBody,
        authorization: params.authorization
      }),
      ...(rawBody ? { 'Content-Type': 'application/json' } : {})
    };

    try {
      const res = await this.fetchImpl(`${cfg.serviceUrl}${endpointPath}${queryStr}`, {
        method,
        headers,
        ...(rawBody ? { body: rawBody } : {})
      });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return {
        status: res.status,
        body: { ...json, proxiedVia: 'netlify-remote-bridge' }
      };
    } catch (err) {
      return {
        status: 503,
        body: {
          ok: false,
          runtime: 'netlify',
          errorCode: 'TERMINAL_REMOTE_UNREACHABLE',
          error: `Gagal menghubungi remote Linux Terminal Service (${cfg.serviceUrl}): ${err instanceof Error ? err.message : 'Network error'}`
        }
      };
    }
  }

  public createSession(params: {
    userId: number;
    projectId: string;
    initialFiles?: ProjectFileRecord[];
    cols?: number;
    rows?: number;
    restart?: boolean;
    authorization?: string;
  }) {
    return this.forwardRemote('POST', '/api/terminal/session', params, {
      projectId: params.projectId,
      files: params.initialFiles || [],
      cols: params.cols || 96,
      rows: params.rows || 24,
      restart: Boolean(params.restart)
    });
  }

  public sendInput(params: { userId: number; projectId: string; data: string; authorization?: string }) {
    return this.forwardRemote('POST', '/api/terminal/input', params, {
      projectId: params.projectId,
      data: params.data
    });
  }

  public getOutput(params: { userId: number; projectId: string; since?: number; authorization?: string }) {
    const qs = `?projectId=${encodeURIComponent(params.projectId)}&since=${encodeURIComponent(String(params.since || 0))}`;
    return this.forwardRemote('GET', '/api/terminal/output', params, undefined, qs);
  }

  public resize(params: { userId: number; projectId: string; cols: number; rows: number; authorization?: string }) {
    return this.forwardRemote('POST', '/api/terminal/resize', params, {
      projectId: params.projectId,
      cols: params.cols,
      rows: params.rows
    });
  }

  public sendSignal(params: { userId: number; projectId: string; signal?: 'SIGINT' | 'SIGTERM'; authorization?: string }) {
    return this.forwardRemote('POST', '/api/terminal/signal', params, {
      projectId: params.projectId,
      signal: params.signal || 'SIGINT'
    });
  }

  public syncFiles(params: { userId: number; projectId: string; files: ProjectFileRecord[]; prune?: boolean; authorization?: string }) {
    return this.forwardRemote('POST', '/api/terminal/sync', params, {
      projectId: params.projectId,
      files: params.files,
      prune: Boolean(params.prune)
    });
  }

  public closeSession(params: { userId: number; projectId: string; authorization?: string }) {
    return this.forwardRemote('DELETE', '/api/terminal/session', params, {
      projectId: params.projectId
    });
  }

  public shutdown() {
    // No persistent local processes on Netlify serverless runtime
  }
}

export function createTerminalAdapter(
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch
): UnifiedTerminalAdapter {
  const { runtime } = detectTerminalRuntime(env);
  if (runtime === 'netlify') {
    return new NetlifyTerminalAdapter(env, fetchImpl);
  }
  return new LinuxTerminalAdapter(env);
}
