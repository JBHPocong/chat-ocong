#!/usr/bin/env node
// Optional Self-Hosted Node.js MCP stdio -> Streamable HTTP Gateway
// Zero external dependencies. Bridges allowlisted local MCP stdio subprocesses
// to Chat Ocong (including Cloudflare Workers) over authenticated Streamable HTTP.
//
// Security guarantees:
// - NEVER executes arbitrary commands from HTTP requests; only pre-configured named targets.
// - Timing-safe Bearer token authentication required in CLI mode (min 16 chars).
// - Spawns child processes with shell: false and isolated environment variables.
// - Enforces strict executable allowlist, request/stdout size caps, timeouts, and idle cleanup.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ALLOWED_EXECUTABLES = new Set(['npx', 'node', 'uvx', 'uv', 'python', 'python3', 'docker']);
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const MAX_STDOUT_BUFFER_BYTES = 4 * 1024 * 1024;
const DEFAULT_REQUEST_TIMEOUT_MS = 25_000;
const DEFAULT_IDLE_TIMEOUT_MS = 10 * 60 * 1000;
const DEFAULT_MAX_SESSIONS = 32;

const HEADER_SEP_CRLF = Buffer.from('\r\n\r\n');
const HEADER_SEP_LF = Buffer.from('\n\n');

function timingSafeTokenMatch(expected, actual) {
  const a = Buffer.from(String(expected || ''), 'utf8');
  const b = Buffer.from(String(actual || ''), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function sanitizeEnvMap(rawEnv) {
  const out = {};
  if (!rawEnv || typeof rawEnv !== 'object' || Array.isArray(rawEnv)) return out;
  for (const [k, v] of Object.entries(rawEnv)) {
    const key = String(k || '').trim();
    if (!/^[A-Z0-9_]{1,64}$/i.test(key)) continue;
    if (key === 'MCP_GATEWAY_TOKEN') continue;
    out[key] = String(v ?? '').replace(/\0/g, '').slice(0, 4096);
  }
  return out;
}

function normalizeServersConfig(rawServers) {
  const out = new Map();
  if (!rawServers || typeof rawServers !== 'object' || Array.isArray(rawServers)) {
    return out;
  }
  for (const [rawId, def] of Object.entries(rawServers)) {
    const id = String(rawId || '').trim();
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(id)) {
      throw new Error(`Invalid target server ID "${id}". Use alphanumeric, dot, underscore, or hyphen.`);
    }
    if (!def || typeof def !== 'object') continue;
    const rawCmd = String(def.command || '').trim();
    const baseExe = path.basename(rawCmd).toLowerCase();
    if (!ALLOWED_EXECUTABLES.has(baseExe)) {
      throw new Error(`Server "${id}": command "${rawCmd}" is not in the allowed executables list (${Array.from(ALLOWED_EXECUTABLES).join(', ')}).`);
    }
    const args = Array.isArray(def.args) ? def.args.map((a) => String(a ?? '')) : [];
    for (const a of args) {
      if (a.length > 1024 || /[\0\r\n]/.test(a)) {
        throw new Error(`Server "${id}": argument contains invalid control characters.`);
      }
    }
    out.set(id, {
      id,
      command: baseExe,
      args,
      cwd: def.cwd ? path.resolve(String(def.cwd)) : undefined,
      env: sanitizeEnvMap(def.env),
      timeoutMs: Number(def.timeoutMs) > 0 ? Math.min(Number(def.timeoutMs), 120_000) : DEFAULT_REQUEST_TIMEOUT_MS
    });
  }
  return out;
}

function readJsonBody(req, maxBytes = MAX_REQUEST_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      total += chunk.length;
      if (total > maxBytes) {
        done = true;
        reject(Object.assign(new Error('Request body exceeds limit.'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) {
        resolve(null);
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload.'), { statusCode: 400 }));
      }
    });
    req.on('error', (err) => {
      if (done) return;
      done = true;
      reject(err);
    });
  });
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });
  res.end(body);
}

class StdioSession {
  constructor(sessionId, spec, onClose) {
    this.sessionId = sessionId;
    this.spec = spec;
    this.onClose = onClose;
    this.closed = false;
    this.lastActivityAt = Date.now();
    this.pending = new Map();
    this.rawBuf = Buffer.alloc(0);

    const childEnv = {
      PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
      HOME: process.env.HOME || '/tmp',
      LANG: process.env.LANG || 'C.UTF-8',
      ...spec.env
    };

    this.child = spawn(spec.command, spec.args, {
      shell: false,
      cwd: spec.cwd,
      env: childEnv,
      stdio: ['pipe', 'pipe', 'pipe']
    });

    this.child.stdout.on('data', (chunk) => this._onStdout(chunk));
    this.child.stderr.on('data', () => {
      // Discard/avoid logging arbitrary child stderr that may contain user secrets
    });
    this.child.on('error', (err) => {
      this.close(`stdio subprocess error: ${err.message}`);
    });
    this.child.on('exit', (code) => {
      this.close(`stdio subprocess exited (${code ?? -1})`);
    });
  }

  _onStdout(chunk) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (this.rawBuf.length + buf.length > MAX_STDOUT_BUFFER_BYTES) {
      this.close('stdio stdout exceeded max buffer size');
      return;
    }
    this.rawBuf = this.rawBuf.length === 0 ? buf : Buffer.concat([this.rawBuf, buf]);

    while (this.rawBuf.length > 0) {
      const preview = this.rawBuf.subarray(0, Math.min(this.rawBuf.length, 32)).toString('ascii');
      if (/^content-length:/i.test(preview)) {
        let sepIdx = this.rawBuf.indexOf(HEADER_SEP_CRLF);
        let sepLen = 4;
        if (sepIdx === -1) {
          sepIdx = this.rawBuf.indexOf(HEADER_SEP_LF);
          sepLen = 2;
        }
        if (sepIdx === -1 || sepIdx > 1024) break;
        const headerStr = this.rawBuf.subarray(0, sepIdx).toString('ascii');
        const m = headerStr.match(/content-length:\s*(\d+)/i);
        if (!m) {
          this.rawBuf = this.rawBuf.subarray(sepIdx + sepLen);
          continue;
        }
        const len = Number.parseInt(m[1], 10);
        if (!Number.isFinite(len) || len < 0 || len > MAX_STDOUT_BUFFER_BYTES) {
          this.close('invalid Content-Length frame');
          return;
        }
        if (this.rawBuf.length < sepIdx + sepLen + len) break;
        const bodyStr = this.rawBuf.subarray(sepIdx + sepLen, sepIdx + sepLen + len).toString('utf8');
        this.rawBuf = this.rawBuf.subarray(sepIdx + sepLen + len);
        this._dispatch(bodyStr);
        continue;
      }

      const nlIdx = this.rawBuf.indexOf(0x0a);
      if (nlIdx === -1) break;
      const line = this.rawBuf.subarray(0, nlIdx).toString('utf8').trim();
      this.rawBuf = this.rawBuf.subarray(nlIdx + 1);
      if (line) this._dispatch(line);
    }
  }

  _dispatch(text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    if (msg.id !== undefined && this.pending.has(String(msg.id))) {
      const waiter = this.pending.get(String(msg.id));
      this.pending.delete(String(msg.id));
      clearTimeout(waiter.timer);
      waiter.resolve(msg);
    }
  }

  send(rpcBody) {
    this.lastActivityAt = Date.now();
    if (this.closed) {
      return Promise.reject(new Error('Session closed.'));
    }
    const isNotification = rpcBody.id === undefined;
    const key = isNotification ? '' : String(rpcBody.id);
    const waitPromise = isNotification
      ? Promise.resolve(null)
      : new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            this.pending.delete(key);
            reject(new Error(`Request timeout (${this.spec.timeoutMs}ms).`));
          }, this.spec.timeoutMs);
          this.pending.set(key, { resolve, reject, timer });
        });

    try {
      this.child.stdin.write(`${JSON.stringify(rpcBody)}\n`, 'utf8');
    } catch (err) {
      if (!isNotification && this.pending.has(key)) {
        clearTimeout(this.pending.get(key).timer);
        this.pending.delete(key);
      }
      return Promise.reject(err);
    }
    return waitPromise;
  }

  close(reason = 'Session terminated.') {
    if (this.closed) return;
    this.closed = true;
    for (const [, waiter] of this.pending.entries()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error(reason));
    }
    this.pending.clear();
    try { this.child.stdin?.end?.(); } catch {}
    try { this.child.kill('SIGTERM'); } catch {}
    const killTimer = setTimeout(() => {
      try {
        if (!this.child.killed && this.child.exitCode === null) this.child.kill('SIGKILL');
      } catch {}
    }, 1000);
    killTimer.unref?.();
    if (typeof this.onClose === 'function') this.onClose(this.sessionId);
  }
}

export function createMcpStdioGatewayServer({
  token = '',
  servers = {},
  maxSessions = DEFAULT_MAX_SESSIONS,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  allowInsecureNoAuth = false
} = {}) {
  const cleanToken = String(token || '').trim();
  if (!allowInsecureNoAuth && cleanToken.length < 16) {
    throw new Error('MCP_GATEWAY_TOKEN must be configured (at least 16 characters).');
  }
  const serversMap = normalizeServersConfig(servers);
  const sessions = new Map();

  const reapTimer = setInterval(() => {
    const now = Date.now();
    for (const [sid, sess] of sessions.entries()) {
      if (now - sess.lastActivityAt > idleTimeoutMs) {
        sess.close('Idle timeout.');
        sessions.delete(sid);
      }
    }
  }, Math.min(30_000, Math.max(5_000, Math.floor(idleTimeoutMs / 2))));
  reapTimer.unref?.();

  const isAuthorized = (req) => {
    if (allowInsecureNoAuth && !cleanToken) return true;
    const auth = String(req.headers.authorization || '').trim();
    if (!auth.toLowerCase().startsWith('bearer ')) return false;
    const incoming = auth.slice(7).trim();
    return timingSafeTokenMatch(cleanToken, incoming);
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname;
    const method = String(req.method || 'GET').toUpperCase();

    if (pathname === '/health' && method === 'GET') {
      sendJson(res, 200, { ok: true, service: 'chat-ocong-mcp-stdio-gateway' });
      return;
    }

    if (!isAuthorized(req)) {
      sendJson(res, 401, { error: 'Unauthorized. Provide a valid Bearer token.' }, {
        'WWW-Authenticate': 'Bearer realm="mcp-stdio-gateway"'
      });
      return;
    }

    if (pathname === '/servers' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        targets: Array.from(serversMap.keys())
      });
      return;
    }

    if (pathname === '/mcp' && method === 'DELETE') {
      const sid = String(req.headers['mcp-session-id'] || '').trim();
      if (sid && sessions.has(sid)) {
        sessions.get(sid).close('Closed by client DELETE.');
        sessions.delete(sid);
      }
      res.writeHead(204, { 'Cache-Control': 'no-store' });
      res.end();
      return;
    }

    if (pathname === '/mcp' && method === 'POST') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(res, err.statusCode || 400, { error: err.message || 'Invalid JSON body.' });
        return;
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        sendJson(res, 400, { error: 'Expected a single JSON-RPC 2.0 request object.' });
        return;
      }

      const incomingSid = String(req.headers['mcp-session-id'] || '').trim();
      const targetParam = String(req.headers['x-mcp-target'] || url.searchParams.get('target') || '').trim();
      const isInit = body.method === 'initialize';

      let session = incomingSid ? sessions.get(incomingSid) : null;
      if (incomingSid && !session && !isInit) {
        sendJson(res, 404, {
          jsonrpc: '2.0',
          id: body.id ?? null,
          error: { code: -32001, message: 'MCP session not found or expired. Re-initialize.' }
        });
        return;
      }

      if (!session) {
        let targetId = targetParam;
        if (!targetId && serversMap.size === 1) {
          targetId = Array.from(serversMap.keys())[0];
        }
        const spec = targetId ? serversMap.get(targetId) : null;
        if (!spec) {
          sendJson(res, 404, {
            jsonrpc: '2.0',
            id: body.id ?? null,
            error: {
              code: -32602,
              message: targetId
                ? `Unknown stdio gateway target "${targetId}".`
                : 'Missing X-MCP-Target header (multiple gateway targets configured).'
            }
          });
          return;
        }
        if (sessions.size >= maxSessions) {
          sendJson(res, 429, { error: 'Maximum concurrent MCP stdio sessions reached.' });
          return;
        }
        const newSid = `gw_${crypto.randomBytes(18).toString('base64url')}`;
        session = new StdioSession(newSid, spec, (closedSid) => {
          sessions.delete(closedSid);
        });
        sessions.set(newSid, session);
      }

      try {
        const result = await session.send(body);
        if (body.id === undefined) {
          res.writeHead(202, {
            'Mcp-Session-Id': session.sessionId,
            'Cache-Control': 'no-store'
          });
          res.end();
          return;
        }
        sendJson(res, 200, result, { 'Mcp-Session-Id': session.sessionId });
      } catch (err) {
        sendJson(res, 500, {
          jsonrpc: '2.0',
          id: body.id ?? null,
          error: { code: -32000, message: err?.message || 'stdio gateway execution failed.' }
        }, { 'Mcp-Session-Id': session.sessionId });
      }
      return;
    }

    sendJson(res, 404, { error: 'Not found.' });
  });

  const shutdownAll = () => {
    clearInterval(reapTimer);
    for (const sess of sessions.values()) {
      sess.close('Gateway shutting down.');
    }
    sessions.clear();
  };

  server.on('close', shutdownAll);

  return {
    server,
    shutdownAll,
    getActiveSessionCount: () => sessions.size
  };
}

// CLI entrypoint
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const host = String(process.env.HOST || '127.0.0.1').trim();
  const port = Number(process.env.PORT || 8787);
  const token = String(process.env.MCP_GATEWAY_TOKEN || '').trim();
  const configPath = String(process.env.MCP_GATEWAY_SERVERS_FILE || '').trim();

  if (token.length < 16) {
    console.error('Error: MCP_GATEWAY_TOKEN must be set (minimum 16 random characters).');
    process.exit(1);
  }
  if (!configPath || !fs.existsSync(configPath)) {
    console.error('Error: MCP_GATEWAY_SERVERS_FILE must point to a valid JSON file mapping target IDs to stdio commands.');
    process.exit(1);
  }

  const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const rawServers = parsed?.mcpServers || parsed?.servers || parsed;
  const { server, shutdownAll } = createMcpStdioGatewayServer({ token, servers: rawServers });

  server.listen(port, host, () => {
    console.log(`Chat Ocong MCP stdio gateway listening on http://${host}:${port}/mcp (${Object.keys(rawServers || {}).length} target(s))`);
  });

  const onSignal = () => {
    shutdownAll();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
}
