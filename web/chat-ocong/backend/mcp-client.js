// Universal Model Context Protocol (MCP) Client
// Follows the standard MCP JSON-RPC 2.0 protocol across:
//   - Streamable HTTP (primary remote transport, JSON & SSE responses, Mcp-Session-Id, DELETE)
//   - Legacy SSE compatibility transport (MCP 2024-11-05 GET stream + endpoint + POST)
//   - Direct Node.js stdio subprocess (ONLY on persistent Node/Linux runtimes, dynamic import)
//   - Self-hosted Node.js stdio Gateway (Streamable HTTP + X-MCP-Target routing)
//
// Compatible with both Cloudflare Workers (no top-level node:* imports) and Node.js 18+.

import { readBoundedResponseBytes } from './security-net.js';
import {
  MCP_MAX_RESPONSE_BYTES,
  MCP_MAX_SSE_EVENT_BYTES,
  MCP_MAX_OUTPUT_CHARS,
  MCP_MAX_STDIO_BUFFER_BYTES,
  validateMcpUrl,
  sanitizeMcpHeaders,
  sanitizeMcpEnvVars,
  safeMcpFetch,
  validateMcpToolArguments,
  sanitizeJsonSchemaForModel,
  sanitizeUntrustedMcpText,
  wrapUntrustedMcpToolOutput,
  redactMcpSecrets
} from './mcp-security.js';
import {
  MCP_AUTH_TYPES,
  normalizeAuthType,
  maskAuthForClient,
  parseWwwAuthenticateHeader,
  appendQueryParamsToUrl
} from './mcp-auth.js';

export { redactMcpSecrets, wrapUntrustedMcpToolOutput, sanitizeUntrustedMcpText, validateMcpToolArguments };

export const MCP_TRANSPORTS = Object.freeze([
  'streamable_http',
  'sse',
  'stdio',
  'stdio_gateway'
]);

export const MCP_PROTOCOL_VERSIONS = Object.freeze([
  '2025-06-18',
  '2025-03-26',
  '2024-11-05'
]);

export const MCP_STATUSES = Object.freeze([
  'disconnected',
  'connection_failed',
  'auth_required',
  'unauthorized',
  'forbidden',
  'connected_no_tools',
  'connected_tools_available',
  'discovery_failed',
  'unsupported'
]);

export const MCP_PERMISSION_MODES = Object.freeze(['allow', 'ask', 'deny']);

export const ALLOWED_STDIO_EXECUTABLES = Object.freeze([
  'npx',
  'node',
  'uvx',
  'uv',
  'python',
  'python3',
  'docker'
]);

const ALLOWED_STDIO_SET = new Set(ALLOWED_STDIO_EXECUTABLES);
const SENSITIVE_TOOL_NAME_RE = /\b(write|edit|patch|delete|remove|rm|unlink|exec|run|shell|command|bash|commit|push|merge|deploy|create|update|insert|drop|truncate|post|put|send|transfer|pay|charge|refund|revoke)\b/i;
const PROTOCOL_HEADER_DENY_USER = new Set(['content-type', 'accept', 'mcp-session-id', 'mcp-protocol-version']);
const MAX_PAGINATION_PAGES = 20;
const MAX_DISCOVERED_ITEMS = 200;
const textDecoder = new TextDecoder();

export function isMcpConnectedStatus(status) {
  const s = String(status || '').trim().toLowerCase();
  return s === 'connected' || s === 'connected_no_tools' || s === 'connected_tools_available';
}

export function getMcpRuntimeCapabilities(env = {}) {
  const forcedNonNode = String(env?.__FORCE_NON_NODE || '').toLowerCase() === 'true';
  const isNode = !forcedNonNode && typeof process !== 'undefined' && Boolean(process?.versions?.node);
  const stdioDisabled = String(env?.ALLOW_LOCAL_MCP_STDIO || '').toLowerCase() === 'false';
  const stdioSupported = isNode && !stdioDisabled;
  const allowLocalHttp = String(env?.ALLOW_LOCAL_MCP_HTTP || '').toLowerCase() === 'true';

  return {
    runtime: isNode ? 'node-linux' : 'cloudflare-worker',
    streamableHttpSupported: true,
    sseSupported: true,
    stdioGatewaySupported: true,
    stdioSupported,
    allowLocalHttp,
    supportedTransports: MCP_TRANSPORTS.filter((t) => t !== 'stdio' || stdioSupported),
    supportedAuthTypes: [...MCP_AUTH_TYPES],
    supportedProtocolVersions: [...MCP_PROTOCOL_VERSIONS],
    stdioNotice: stdioSupported
      ? 'Runtime Node.js aktif: mendukung Streamable HTTP, SSE (kompatibilitas), stdio Gateway, dan subprocess stdio lokal.'
      : 'Runtime serverless (Cloudflare Worker / Netlify) tidak dapat menjalankan subprocess stdio secara langsung. Gunakan Streamable HTTP, SSE, atau jalankan Node.js stdio Gateway self-hosted (web/mcp-stdio-gateway).',
    gatewayNotice: 'Untuk server MCP lokal (stdio) dari Worker/browser, jalankan gateway Node.js opsional di web/mcp-stdio-gateway/ lalu pilih transport "stdio Gateway".'
  };
}

export function normalizeTransport(raw) {
  const clean = String(raw || 'streamable_http').trim().toLowerCase();
  if (clean === 'http' || clean === 'streamable-http' || clean === 'streamable_http' || clean === 'streamablehttp') {
    return 'streamable_http';
  }
  if (clean === 'sse' || clean === 'eventsource') return 'sse';
  if (clean === 'stdio-gateway' || clean === 'stdio_gateway' || clean === 'gateway') return 'stdio_gateway';
  if (clean === 'stdio') return 'stdio';
  return 'streamable_http';
}

export function normalizeMcpPermissionMode(rawMode, _toolName = '', defaultMode = 'ask') {
  const m = String(rawMode || '').trim().toLowerCase();
  if (MCP_PERMISSION_MODES.includes(m)) return m;
  const d = String(defaultMode || 'ask').trim().toLowerCase();
  if (MCP_PERMISSION_MODES.includes(d)) return d;
  return 'ask';
}

export function normalizeDefaultPermission(rawMode) {
  const m = String(rawMode || 'ask').trim().toLowerCase();
  return MCP_PERMISSION_MODES.includes(m) ? m : 'ask';
}

export function validateMcpServerConfig(input = {}, env = {}) {
  const name = String(input.name || '').trim().slice(0, 80);
  if (!name) {
    return { ok: false, error: 'Nama MCP server wajib diisi.' };
  }

  const transport = normalizeTransport(input.transport);
  const authType = normalizeAuthType(input.authType || 'none');
  const defaultPermission = normalizeDefaultPermission(input.defaultPermission || 'ask');
  const allowLocalHttp = String(env?.ALLOW_LOCAL_MCP_HTTP || '').toLowerCase() === 'true';

  const headerCheck = sanitizeMcpHeaders(input.headers || {}, { strict: true });
  if (!headerCheck.ok) {
    return { ok: false, error: headerCheck.error };
  }
  const cleanEnv = sanitizeMcpEnvVars(input.env || {});

  if (transport === 'streamable_http' || transport === 'sse' || transport === 'stdio_gateway') {
    const rawUrl = String(input.endpointUrl || input.url || '').trim();
    const urlCheck = validateMcpUrl(rawUrl, { allowLocalHttp, allowHttpsOnly: true });
    if (!urlCheck.ok) {
      return { ok: false, error: `Endpoint MCP tidak valid atau diblokir keamanan: ${urlCheck.reason}` };
    }
    let gatewayTarget = '';
    if (transport === 'stdio_gateway') {
      gatewayTarget = String(input.gatewayTarget || input.target || '').trim();
      if (gatewayTarget && !/^[A-Za-z0-9._-]{1,64}$/.test(gatewayTarget)) {
        return { ok: false, error: 'Nama target stdio gateway hanya boleh berisi huruf, angka, titik, garis bawah, atau tanda hubung (maks 64 karakter).' };
      }
    }
    return {
      ok: true,
      config: {
        name,
        transport,
        endpointUrl: urlCheck.url,
        gatewayTarget,
        command: '',
        args: [],
        authType,
        defaultPermission,
        headers: headerCheck.headers,
        env: cleanEnv
      }
    };
  }

  // transport === 'stdio'
  const rawCommand = String(input.command || '').trim();
  const baseExe = rawCommand.split(/[\\/]/).pop()?.toLowerCase() || '';
  if (!ALLOWED_STDIO_SET.has(baseExe)) {
    return {
      ok: false,
      error: `Command stdio "${rawCommand}" tidak ada di allowlist aman (${ALLOWED_STDIO_EXECUTABLES.join(', ')}). Shell langsung (sh/bash/cmd) ditolak.`
    };
  }
  const rawArgs = Array.isArray(input.args)
    ? input.args
    : typeof input.args === 'string'
      ? input.args.split(/\s+/).filter(Boolean)
      : [];
  const cleanArgs = [];
  for (const a of rawArgs.slice(0, 30)) {
    const argStr = String(a ?? '').trim();
    if (!argStr) continue;
    if (argStr.length > 512 || /[;&|`$<>\0\r\n]/.test(argStr)) {
      return { ok: false, error: `Argumen MCP stdio mengandung karakter berbahaya: "${argStr.slice(0, 80)}"` };
    }
    cleanArgs.push(argStr);
  }

  return {
    ok: true,
    config: {
      name,
      transport: 'stdio',
      endpointUrl: '',
      gatewayTarget: '',
      command: baseExe,
      args: cleanArgs,
      authType: 'none',
      defaultPermission,
      headers: headerCheck.headers,
      env: cleanEnv
    }
  };
}

function safeJsonParseArray(str) {
  try {
    const parsed = JSON.parse(String(str || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function safeJsonParseObj(str) {
  try {
    const parsed = JSON.parse(String(str || '{}'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function maskMcpServerForClient(row, headersObj = {}, envObj = {}, authConfig = {}, authTokens = {}) {
  const maskedHeaders = Object.keys(headersObj || {}).map((key) => ({
    key,
    hasValue: true,
    masked: '••••••••'
  }));
  const maskedEnv = Object.keys(envObj || {}).map((key) => ({
    key,
    hasValue: true,
    masked: '••••••••'
  }));
  const authType = normalizeAuthType(row.auth_type || 'none');
  const oauthMeta = safeJsonParseObj(row.oauth_meta_json);
  const rawSessionId = String(row.session_id || '').trim();
  const status = String(row.status || 'disconnected');

  return {
    id: row.id,
    pluginId: row.plugin_id || '',
    name: row.name,
    transport: normalizeTransport(row.transport),
    endpointUrl: row.endpoint_url || '',
    gatewayTarget: row.gateway_target || '',
    command: row.command || '',
    args: safeJsonParseArray(row.args_json),
    authType,
    auth: maskAuthForClient(authType, authConfig, authTokens, oauthMeta),
    defaultPermission: normalizeDefaultPermission(row.default_permission || 'ask'),
    enabled: Boolean(row.enabled),
    status,
    connected: isMcpConnectedStatus(status),
    statusMessage: row.status_message || '',
    syncStatus: row.sync_status || 'idle',
    protocolVersion: row.protocol_version || '',
    serverInfo: safeJsonParseObj(row.server_info_json),
    capabilities: safeJsonParseObj(row.capabilities_json),
    hasSession: Boolean(rawSessionId),
    sessionHint: rawSessionId ? (rawSessionId.length > 10 ? `${rawSessionId.slice(0, 4)}••••${rawSessionId.slice(-4)}` : '••••') : '',
    lastConnectedAt: row.last_connected_at || null,
    lastCheckedAt: row.last_checked_at || null,
    lastSyncedAt: row.last_synced_at || null,
    discoveredTools: safeJsonParseArray(row.discovered_tools_json),
    discoveredResources: safeJsonParseArray(row.discovered_resources_json),
    discoveredPrompts: safeJsonParseArray(row.discovered_prompts_json),
    toolPermissions: safeJsonParseObj(row.tool_permissions_json),
    errorLog: safeJsonParseArray(row.error_log_json),
    configuredHeaders: maskedHeaders,
    configuredEnvKeys: maskedEnv,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

function buildProtocolHeaders({ userHeaders = {}, sessionId = '', protocolVersion = '', gatewayTarget = '', accept = 'application/json, text/event-stream', contentType = 'application/json' }) {
  const out = {};
  const cleanUser = sanitizeMcpHeaders(userHeaders || {});
  for (const [k, v] of Object.entries(cleanUser)) {
    if (PROTOCOL_HEADER_DENY_USER.has(k.toLowerCase())) continue;
    out[k] = v;
  }
  if (contentType) out['Content-Type'] = contentType;
  if (accept) out.Accept = accept;
  if (sessionId) out['Mcp-Session-Id'] = String(sessionId).replace(/[\r\n\0]/g, '').slice(0, 256);
  if (protocolVersion) out['MCP-Protocol-Version'] = String(protocolVersion).replace(/[\r\n\0]/g, '').slice(0, 32);
  if (gatewayTarget) out['X-MCP-Target'] = String(gatewayTarget).replace(/[\r\n\0]/g, '').slice(0, 64);
  return out;
}

/**
 * Incremental WHATWG Server-Sent Events parser.
 */
function createSseParser(onEvent) {
  let buffer = '';
  let eventType = 'message';
  let dataLines = [];
  let lastEventId = '';

  const dispatch = () => {
    if (dataLines.length === 0) {
      eventType = 'message';
      return;
    }
    const data = dataLines.join('\n');
    const evt = { event: eventType || 'message', data, id: lastEventId };
    eventType = 'message';
    dataLines = [];
    onEvent(evt);
  };

  const processLine = (line) => {
    if (line === '') {
      dispatch();
      return;
    }
    if (line.startsWith(':')) return; // comment / heartbeat
    const colonIdx = line.indexOf(':');
    let field = '';
    let value = '';
    if (colonIdx === -1) {
      field = line;
    } else {
      field = line.slice(0, colonIdx);
      value = line.slice(colonIdx + 1);
      if (value.startsWith(' ')) value = value.slice(1);
    }
    if (field === 'event') eventType = value;
    else if (field === 'data') dataLines.push(value);
    else if (field === 'id' && !value.includes('\0')) lastEventId = value;
  };

  return {
    feed(chunkText) {
      buffer += String(chunkText || '');
      let idx;
      while ((idx = buffer.search(/\r\n|\n|\r/)) !== -1) {
        const line = buffer.slice(0, idx);
        const advance = buffer[idx] === '\r' && buffer[idx + 1] === '\n' ? 2 : 1;
        buffer = buffer.slice(idx + advance);
        processLine(line);
      }
    },
    flush() {
      if (buffer.length > 0) {
        processLine(buffer);
        buffer = '';
      }
      dispatch();
    }
  };
}

function idsEqual(a, b) {
  if (a === undefined || b === undefined || a === null || b === null) return false;
  return String(a) === String(b);
}

/**
 * Send a single JSON-RPC message over Streamable HTTP (supports JSON and SSE-framed responses).
 */
export async function sendStreamableHttpRpc(
  serverConfig,
  rpcBody,
  {
    headers = {},
    queryParams = {},
    sessionId = '',
    protocolVersion = '',
    timeoutMs = 15_000,
    maxBytes = MCP_MAX_RESPONSE_BYTES,
    signal = undefined,
    fetchImpl = globalThis.fetch,
    env = {}
  } = {}
) {
  const allowLocalHttp = String(env?.ALLOW_LOCAL_MCP_HTTP || '').toLowerCase() === 'true';
  const baseEndpoint = String(serverConfig.endpointUrl || '').trim();
  const urlCheck = validateMcpUrl(baseEndpoint, { allowLocalHttp, allowHttpsOnly: true });
  if (!urlCheck.ok) {
    return { ok: false, blocked: true, status: 0, error: urlCheck.reason || 'Endpoint MCP tidak diizinkan.' };
  }

  const endpointWithQuery = appendQueryParamsToUrl(urlCheck.url, queryParams);
  const reqHeaders = buildProtocolHeaders({
    userHeaders: headers,
    sessionId,
    protocolVersion,
    gatewayTarget: serverConfig.transport === 'stdio_gateway' ? (serverConfig.gatewayTarget || '') : ''
  });

  const fetched = await safeMcpFetch(endpointWithQuery, {
    method: 'POST',
    headers: reqHeaders,
    body: JSON.stringify(rpcBody),
    timeoutMs,
    maxBytes,
    allowLocalHttp,
    allowHttpsOnly: true,
    allowCrossOriginRedirect: false,
    stream: true,
    signal,
    fetchImpl
  });

  if (!fetched.ok) {
    return {
      ok: false,
      blocked: Boolean(fetched.blocked),
      timeout: Boolean(fetched.timeout),
      oversized: Boolean(fetched.oversized),
      status: fetched.status || 0,
      error: fetched.error || 'Gagal menghubungi server MCP.'
    };
  }

  const { response, status, cleanup } = fetched;
  const nextSessionId = response.headers?.get?.('mcp-session-id') || sessionId;
  const wwwAuthenticate = response.headers?.get?.('www-authenticate') || '';
  const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
  const isNotification = rpcBody.id === undefined;

  try {
    if (status < 200 || status >= 300) {
      const errRead = await readBoundedResponseBytes(response, 32 * 1024).catch(() => ({ bytes: new Uint8Array(0) }));
      const errBody = textDecoder.decode(errRead.bytes).trim();
      let detail = errBody.slice(0, 260);
      try {
        const parsedErr = JSON.parse(errBody);
        detail = parsedErr?.error?.message || parsedErr?.error_description || parsedErr?.error || parsedErr?.message || detail;
      } catch {}
      return {
        ok: false,
        status,
        sessionId: nextSessionId,
        wwwAuthenticate,
        error: `MCP HTTP ${status}${detail ? `: ${detail}` : ''}`
      };
    }

    if (status === 202 || status === 204) {
      try { await response.body?.cancel?.(); } catch {}
      if (isNotification) {
        return { ok: true, status, sessionId: nextSessionId, result: null, notifications: [] };
      }
      return {
        ok: false,
        status,
        sessionId: nextSessionId,
        error: `Server MCP mengembalikan HTTP ${status} tanpa body JSON-RPC untuk request.`
      };
    }

    if (contentType.includes('text/event-stream')) {
      const notifications = [];
      let matched = null;
      let totalBytes = 0;

      const handleEvent = (evt) => {
        const payload = String(evt.data || '').trim();
        if (!payload || payload === '[DONE]') return;
        let parsed;
        try {
          parsed = JSON.parse(payload);
        } catch {
          return;
        }
        const items = Array.isArray(parsed) ? parsed : [parsed];
        for (const msg of items) {
          if (!msg || typeof msg !== 'object') continue;
          if (!isNotification && idsEqual(msg.id, rpcBody.id)) {
            matched = msg;
          } else if (msg.method && msg.id === undefined) {
            notifications.push(msg);
          }
        }
      };

      const parser = createSseParser(handleEvent);
      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const streamDecoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          totalBytes += value.byteLength;
          if (totalBytes > Math.min(maxBytes, MCP_MAX_SSE_EVENT_BYTES * 2)) {
            try { await reader.cancel(); } catch {}
            return {
              ok: false,
              oversized: true,
              status,
              sessionId: nextSessionId,
              error: 'Stream respons SSE MCP melebihi batas ukuran aman.'
            };
          }
          parser.feed(streamDecoder.decode(value, { stream: true }));
          if (matched) {
            try { await reader.cancel(); } catch {}
            break;
          }
        }
        parser.feed(streamDecoder.decode());
        parser.flush();
      } else {
        const readRes = await readBoundedResponseBytes(response, maxBytes);
        if (readRes.truncated || readRes.exceededHardLimit) {
          return { ok: false, oversized: true, status, sessionId: nextSessionId, error: 'Respons SSE MCP melebihi batas ukuran aman.' };
        }
        parser.feed(textDecoder.decode(readRes.bytes));
        parser.flush();
      }

      if (isNotification) {
        return { ok: true, status, sessionId: nextSessionId, result: null, notifications };
      }
      if (!matched) {
        return { ok: false, status, sessionId: nextSessionId, notifications, error: 'Stream SSE MCP selesai tanpa respons JSON-RPC yang cocok.' };
      }
      if (matched.error) {
        return {
          ok: false,
          status,
          sessionId: nextSessionId,
          notifications,
          rpcErrorCode: matched.error.code,
          error: matched.error.message || JSON.stringify(matched.error)
        };
      }
      return { ok: true, status, sessionId: nextSessionId, notifications, result: matched.result ?? null };
    }

    // Standard JSON response (with hard byte limit)
    const contentLen = Number(response.headers?.get?.('content-length') || '0');
    if (Number.isFinite(contentLen) && contentLen > maxBytes) {
      try { await response.body?.cancel?.(); } catch {}
      return { ok: false, oversized: true, status, sessionId: nextSessionId, error: 'Respons JSON MCP melebihi batas ukuran aman.' };
    }
    const readRes = await readBoundedResponseBytes(response, maxBytes);
    if (readRes.exceededHardLimit || readRes.truncated) {
      return { ok: false, oversized: true, status, sessionId: nextSessionId, error: 'Respons JSON MCP melebihi batas ukuran aman.' };
    }
    const rawText = textDecoder.decode(readRes.bytes).trim();
    if (!rawText) {
      if (isNotification) return { ok: true, status, sessionId: nextSessionId, result: null, notifications: [] };
      return { ok: false, status, sessionId: nextSessionId, error: 'Server MCP mengembalikan respons kosong.' };
    }
    let json = null;
    try {
      json = JSON.parse(rawText);
    } catch {
      return { ok: false, status, sessionId: nextSessionId, error: 'Respons JSON-RPC MCP tidak valid.' };
    }
    if (isNotification) {
      return { ok: true, status, sessionId: nextSessionId, result: null, notifications: [] };
    }
    const msg = Array.isArray(json) ? json.find((item) => idsEqual(item?.id, rpcBody.id)) : json;
    if (!msg || typeof msg !== 'object') {
      return { ok: false, status, sessionId: nextSessionId, error: 'Respons batch JSON-RPC tidak memuat ID request yang cocok.' };
    }
    if (msg.error) {
      return {
        ok: false,
        status,
        sessionId: nextSessionId,
        rpcErrorCode: msg.error.code,
        error: msg.error.message || JSON.stringify(msg.error)
      };
    }
    return { ok: true, status, sessionId: nextSessionId, result: msg.result ?? null, notifications: [] };
  } finally {
    cleanup();
  }
}

async function deleteStreamableHttpSession(
  serverConfig,
  { headers = {}, queryParams = {}, sessionId = '', protocolVersion = '', timeoutMs = 5000, fetchImpl = globalThis.fetch, env = {} } = {}
) {
  if (!sessionId) return { ok: true, skipped: true };
  const allowLocalHttp = String(env?.ALLOW_LOCAL_MCP_HTTP || '').toLowerCase() === 'true';
  const urlCheck = validateMcpUrl(serverConfig.endpointUrl || '', { allowLocalHttp, allowHttpsOnly: true });
  if (!urlCheck.ok) return { ok: false, error: urlCheck.reason };
  const endpointWithQuery = appendQueryParamsToUrl(urlCheck.url, queryParams);
  const reqHeaders = buildProtocolHeaders({
    userHeaders: headers,
    sessionId,
    protocolVersion,
    gatewayTarget: serverConfig.transport === 'stdio_gateway' ? (serverConfig.gatewayTarget || '') : '',
    contentType: '',
    accept: '*/*'
  });
  await safeMcpFetch(endpointWithQuery, {
    method: 'DELETE',
    headers: reqHeaders,
    timeoutMs,
    maxBytes: 16 * 1024,
    allowLocalHttp,
    allowHttpsOnly: true,
    allowCrossOriginRedirect: false,
    fetchImpl
  }).catch(() => {});
  return { ok: true };
}

/**
 * Legacy MCP SSE Transport (2024-11-05 compatibility):
 * Opens GET text/event-stream, waits for same-origin `endpoint` event,
 * then POSTs JSON-RPC messages and correlates responses from `message` events by id.
 */
async function openLegacySseTransport(
  serverConfig,
  { headers = {}, queryParams = {}, timeoutMs = 15_000, signal = undefined, fetchImpl = globalThis.fetch, env = {} } = {}
) {
  const allowLocalHttp = String(env?.ALLOW_LOCAL_MCP_HTTP || '').toLowerCase() === 'true';
  const urlCheck = validateMcpUrl(serverConfig.endpointUrl || '', { allowLocalHttp, allowHttpsOnly: true });
  if (!urlCheck.ok) {
    return { ok: false, blocked: true, status: 0, error: urlCheck.reason };
  }

  const sseUrl = appendQueryParamsToUrl(urlCheck.url, queryParams);
  const getHeaders = buildProtocolHeaders({
    userHeaders: headers,
    accept: 'text/event-stream',
    contentType: ''
  });
  getHeaders['Cache-Control'] = 'no-cache';

  const fetched = await safeMcpFetch(sseUrl, {
    method: 'GET',
    headers: getHeaders,
    timeoutMs: Math.max(timeoutMs * 3, 45_000),
    allowLocalHttp,
    allowHttpsOnly: true,
    allowCrossOriginRedirect: false,
    stream: true,
    signal,
    fetchImpl
  });

  if (!fetched.ok) {
    return {
      ok: false,
      blocked: Boolean(fetched.blocked),
      timeout: Boolean(fetched.timeout),
      status: fetched.status || 0,
      error: fetched.error || 'Gagal membuka stream SSE MCP.'
    };
  }

  const { response, status, finalUrl, abortController, cleanup } = fetched;
  const wwwAuthenticate = response.headers?.get?.('www-authenticate') || '';
  if (status < 200 || status >= 300) {
    const errRead = await readBoundedResponseBytes(response, 16 * 1024).catch(() => ({ bytes: new Uint8Array(0) }));
    cleanup();
    return {
      ok: false,
      status,
      wwwAuthenticate,
      error: `MCP SSE HTTP ${status}: ${textDecoder.decode(errRead.bytes).trim().slice(0, 220) || 'Gagal membuka SSE.'}`
    };
  }

  const finalOrigin = new URL(finalUrl).origin;
  const reader = response.body?.getReader?.();
  if (!reader) {
    cleanup();
    return { ok: false, status, error: 'Runtime tidak mendukung streaming SSE reader untuk endpoint ini.' };
  }

  let closed = false;
  let totalBytes = 0;
  let messageEndpoint = '';
  const notifications = [];
  const pending = new Map();
  let endpointResolve;
  let endpointReject;
  const endpointReady = new Promise((resolve, reject) => {
    endpointResolve = resolve;
    endpointReject = reject;
  });

  const closeAll = async (reason = 'Koneksi SSE MCP ditutup.') => {
    if (closed) return;
    closed = true;
    try { await reader.cancel(); } catch {}
    try { abortController.abort(); } catch {}
    cleanup();
    if (!messageEndpoint && endpointReject) {
      endpointReject(new Error(reason));
      endpointReject = null;
    }
    for (const [, waiter] of pending.entries()) {
      clearTimeout(waiter.timer);
      waiter.resolve({ ok: false, status: 0, error: reason });
    }
    pending.clear();
  };

  const parser = createSseParser((evt) => {
    if (evt.event === 'endpoint' && !messageEndpoint) {
      const rawEndpoint = String(evt.data || '').trim();
      const check = validateMcpUrl(rawEndpoint, { allowLocalHttp, allowHttpsOnly: true, baseUrl: finalUrl });
      if (!check.ok || check.origin !== finalOrigin) {
        closeAll(`Endpoint SSE yang diumumkan server tidak aman atau lintas-origin (${check.reason || 'cross-origin'}).`);
        return;
      }
      messageEndpoint = check.url;
      if (endpointResolve) {
        endpointResolve(messageEndpoint);
        endpointResolve = null;
      }
      return;
    }

    const payload = String(evt.data || '').trim();
    if (!payload || payload === '[DONE]') return;
    let parsed;
    try {
      parsed = JSON.parse(payload);
    } catch {
      return;
    }
    const items = Array.isArray(parsed) ? parsed : [parsed];
    for (const msg of items) {
      if (!msg || typeof msg !== 'object') continue;
      if (msg.id !== undefined && pending.has(String(msg.id))) {
        const waiter = pending.get(String(msg.id));
        pending.delete(String(msg.id));
        clearTimeout(waiter.timer);
        if (msg.error) {
          waiter.resolve({
            ok: false,
            status: 200,
            rpcErrorCode: msg.error.code,
            error: msg.error.message || JSON.stringify(msg.error)
          });
        } else {
          waiter.resolve({ ok: true, status: 200, result: msg.result ?? null });
        }
      } else if (msg.method && msg.id === undefined) {
        notifications.push(msg);
      }
    }
  });

  // Start background read pump
  (async () => {
    const streamDecoder = new TextDecoder();
    try {
      while (!closed) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        totalBytes += value.byteLength;
        if (totalBytes > MCP_MAX_RESPONSE_BYTES * 2) {
          await closeAll('Stream SSE MCP melebihi batas ukuran aman.');
          return;
        }
        parser.feed(streamDecoder.decode(value, { stream: true }));
      }
      parser.feed(streamDecoder.decode());
      parser.flush();
      await closeAll('Stream SSE MCP berakhir.');
    } catch (err) {
      await closeAll(err?.message || 'Koneksi stream SSE terputus.');
    }
  })();

  // Wait for `endpoint` event
  let epTimer;
  try {
    await Promise.race([
      endpointReady,
      new Promise((_, reject) => {
        epTimer = setTimeout(() => reject(new Error(`Timeout menunggu event "endpoint" SSE (${timeoutMs}ms).`)), timeoutMs);
      })
    ]);
  } catch (err) {
    clearTimeout(epTimer);
    await closeAll(err?.message || 'Gagal menerima endpoint SSE.');
    return { ok: false, status: 0, error: err?.message || 'Gagal menerima endpoint SSE.' };
  }
  clearTimeout(epTimer);

  const send = async (rpcBody, reqTimeoutMs = timeoutMs, protocolVersion = '') => {
    if (closed) return { ok: false, status: 0, error: 'Stream SSE MCP sudah tertutup.' };
    const isNotification = rpcBody.id === undefined;
    const key = isNotification ? '' : String(rpcBody.id);

    let responsePromise = null;
    if (!isNotification) {
      responsePromise = new Promise((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(key);
          resolve({ ok: false, timeout: true, status: 0, error: `Timeout menunggu respons SSE untuk ${rpcBody.method} (${reqTimeoutMs}ms).` });
        }, reqTimeoutMs);
        pending.set(key, { resolve, timer });
      });
    }

    const postHeaders = buildProtocolHeaders({
      userHeaders: headers,
      protocolVersion,
      accept: 'application/json, text/event-stream',
      contentType: 'application/json'
    });
    const postUrl = appendQueryParamsToUrl(messageEndpoint, queryParams);
    const postRes = await safeMcpFetch(postUrl, {
      method: 'POST',
      headers: postHeaders,
      body: JSON.stringify(rpcBody),
      timeoutMs: reqTimeoutMs,
      maxBytes: MCP_MAX_RESPONSE_BYTES,
      allowLocalHttp,
      allowHttpsOnly: true,
      allowCrossOriginRedirect: false,
      signal,
      fetchImpl
    });

    if (!postRes.ok) {
      if (!isNotification && pending.has(key)) {
        clearTimeout(pending.get(key).timer);
        pending.delete(key);
      }
      return { ok: false, status: postRes.status || 0, error: postRes.error || 'Gagal mengirim POST SSE MCP.' };
    }

    const postStatus = postRes.status;
    if (postStatus < 200 || postStatus >= 300) {
      if (!isNotification && pending.has(key)) {
        clearTimeout(pending.get(key).timer);
        pending.delete(key);
      }
      const errTxt = textDecoder.decode(postRes.bytes).trim().slice(0, 220);
      return {
        ok: false,
        status: postStatus,
        wwwAuthenticate: postRes.headers?.get?.('www-authenticate') || '',
        error: `MCP SSE POST HTTP ${postStatus}${errTxt ? `: ${errTxt}` : ''}`
      };
    }

    if (isNotification) return { ok: true, status: postStatus, result: null };

    // If server responded synchronously with JSON-RPC on POST 200, honor it directly
    const rawText = textDecoder.decode(postRes.bytes).trim();
    if (rawText && rawText.startsWith('{')) {
      try {
        const directJson = JSON.parse(rawText);
        if (idsEqual(directJson.id, rpcBody.id) && (directJson.result !== undefined || directJson.error)) {
          if (pending.has(key)) {
            clearTimeout(pending.get(key).timer);
            pending.delete(key);
          }
          if (directJson.error) {
            return { ok: false, status: postStatus, rpcErrorCode: directJson.error.code, error: directJson.error.message || JSON.stringify(directJson.error) };
          }
          return { ok: true, status: postStatus, result: directJson.result ?? null };
        }
      } catch {
        // Otherwise wait for SSE message event
      }
    }

    return await responsePromise;
  };

  return {
    ok: true,
    send,
    close: () => closeAll(),
    getNotifications: () => notifications
  };
}

/**
 * Direct Node.js stdio subprocess transport (UTF-8 byte-safe Content-Length & NDJSON framing).
 * Strictly dynamic-imports node:child_process so Cloudflare Workers esbuild never fails.
 */
async function openNodeStdioTransport(serverConfig, { envVars = {}, env = {}, timeoutMs = 15_000 } = {}) {
  const caps = getMcpRuntimeCapabilities(env);
  if (!caps.stdioSupported) {
    return { ok: false, unsupported: true, error: caps.stdioNotice };
  }

  const command = String(serverConfig.command || '').trim();
  const baseExe = command.split(/[\\/]/).pop()?.toLowerCase() || '';
  if (!ALLOWED_STDIO_SET.has(baseExe)) {
    return { ok: false, error: `Command stdio "${command}" tidak diizinkan.` };
  }

  const cpModName = 'node:' + 'child_process';
  const { spawn } = await import(/* @vite-ignore */ cpModName);

  const childEnv = {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: process.env.HOME || '/tmp',
    LANG: process.env.LANG || 'C.UTF-8',
    ...sanitizeMcpEnvVars(envVars)
  };

  const child = spawn(baseExe, Array.isArray(serverConfig.args) ? serverConfig.args : [], {
    shell: false,
    env: childEnv,
    stdio: ['pipe', 'pipe', 'pipe']
  });

  let closed = false;
  let rawBuf = Buffer.alloc(0);
  let stderrText = '';
  const pending = new Map();
  const notifications = [];

  const closeAll = async (reason = 'Proses MCP stdio dihentikan.') => {
    if (closed) return;
    closed = true;
    for (const [, waiter] of pending.entries()) {
      clearTimeout(waiter.timer);
      waiter.resolve({ ok: false, error: reason });
    }
    pending.clear();
    try { child.stdin?.end?.(); } catch {}
    try { child.kill('SIGTERM'); } catch {}
    const killTimer = setTimeout(() => {
      try {
        if (!child.killed && child.exitCode === null) child.kill('SIGKILL');
      } catch {}
    }, 1200);
    killTimer.unref?.();
  };

  const handleMessage = (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.id !== undefined && pending.has(String(msg.id))) {
      const waiter = pending.get(String(msg.id));
      pending.delete(String(msg.id));
      clearTimeout(waiter.timer);
      if (msg.error) {
        waiter.resolve({ ok: false, rpcErrorCode: msg.error.code, error: msg.error.message || JSON.stringify(msg.error) });
      } else {
        waiter.resolve({ ok: true, result: msg.result ?? null });
      }
    } else if (msg.method && msg.id === undefined) {
      notifications.push(msg);
    }
  };

  const headerSepCrlf = Buffer.from('\r\n\r\n');
  const headerSepLf = Buffer.from('\n\n');

  child.stdout.on('data', (chunk) => {
    const chunkBuf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (rawBuf.length + chunkBuf.length > MCP_MAX_STDIO_BUFFER_BYTES) {
      closeAll('Output stdout proses MCP stdio melebihi batas ukuran aman.');
      return;
    }
    rawBuf = rawBuf.length === 0 ? chunkBuf : Buffer.concat([rawBuf, chunkBuf]);

    while (rawBuf.length > 0) {
      // Check for Content-Length LSP-style framing (case-insensitive ASCII prefix)
      const headPreview = rawBuf.subarray(0, Math.min(rawBuf.length, 32)).toString('ascii');
      if (/^content-length:/i.test(headPreview)) {
        let sepIdx = rawBuf.indexOf(headerSepCrlf);
        let sepLen = 4;
        if (sepIdx === -1) {
          sepIdx = rawBuf.indexOf(headerSepLf);
          sepLen = 2;
        }
        if (sepIdx === -1 || sepIdx > 1024) break;
        const headerStr = rawBuf.subarray(0, sepIdx).toString('ascii');
        const m = headerStr.match(/content-length:\s*(\d+)/i);
        if (!m) {
          rawBuf = rawBuf.subarray(sepIdx + sepLen);
          continue;
        }
        const contentLen = Number.parseInt(m[1], 10);
        if (!Number.isFinite(contentLen) || contentLen < 0 || contentLen > MCP_MAX_STDIO_BUFFER_BYTES) {
          closeAll('Header Content-Length MCP stdio tidak valid atau terlalu besar.');
          return;
        }
        const totalFrame = sepIdx + sepLen + contentLen;
        if (rawBuf.length < totalFrame) break;
        const bodyStr = rawBuf.subarray(sepIdx + sepLen, totalFrame).toString('utf8');
        rawBuf = rawBuf.subarray(totalFrame);
        try {
          handleMessage(JSON.parse(bodyStr));
        } catch {}
        continue;
      }

      const nlIdx = rawBuf.indexOf(0x0a);
      if (nlIdx === -1) break;
      const line = rawBuf.subarray(0, nlIdx).toString('utf8').trim();
      rawBuf = rawBuf.subarray(nlIdx + 1);
      if (!line) continue;
      try {
        handleMessage(JSON.parse(line));
      } catch {}
    }
  });

  child.stderr.on('data', (chunk) => {
    if (stderrText.length < 1200) {
      stderrText += chunk.toString('utf8').slice(0, 1200 - stderrText.length);
    }
  });

  let spawnErr = null;
  child.on('error', (err) => {
    spawnErr = err;
    closeAll(`Gagal menjalankan proses stdio "${baseExe}": ${err.message}`);
  });

  child.on('exit', (code) => {
    if (!closed) {
      closeAll(`Proses stdio berhenti (exit ${code ?? -1}) sebelum merespons.${stderrText ? ` ${stderrText.slice(0, 180)}` : ''}`);
    }
  });

  const send = async (rpcBody, reqTimeoutMs = timeoutMs) => {
    if (closed || spawnErr) {
      return { ok: false, error: spawnErr ? spawnErr.message : 'Proses stdio sudah berhenti.' };
    }
    const isNotification = rpcBody.id === undefined;
    const key = isNotification ? '' : String(rpcBody.id);
    let waitPromise = null;
    if (!isNotification) {
      waitPromise = new Promise((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(key);
          resolve({ ok: false, timeout: true, error: `Proses MCP stdio timeout (${reqTimeoutMs}ms).${stderrText ? ` ${stderrText.slice(0, 180)}` : ''}` });
        }, reqTimeoutMs);
        pending.set(key, { resolve, timer });
      });
    }
    try {
      child.stdin.write(`${JSON.stringify(rpcBody)}\n`, 'utf8');
    } catch (err) {
      if (!isNotification && pending.has(key)) {
        clearTimeout(pending.get(key).timer);
        pending.delete(key);
      }
      return { ok: false, error: `Gagal menulis ke stdin MCP stdio: ${err.message}` };
    }
    if (isNotification) return { ok: true, result: null };
    return await waitPromise;
  };

  return {
    ok: true,
    send,
    close: () => closeAll(),
    getNotifications: () => notifications
  };
}

/**
 * Unified MCP Client Session wrapping any supported transport with
 * protocol version negotiation and session tracking.
 */
async function createMcpClientSession(serverConfig, opts = {}) {
  const transport = normalizeTransport(serverConfig.transport);
  const {
    headers = {},
    queryParams = {},
    envVars = {},
    env = {},
    initialSessionId = '',
    initialProtocolVersion = '',
    timeoutMs = 15_000,
    signal = undefined,
    fetchImpl = globalThis.fetch
  } = opts;

  let nextId = 1;
  let sessionId = String(initialSessionId || '');
  let protocolVersion = String(initialProtocolVersion || '');
  let serverInfo = {};
  let capabilities = {};
  const notifications = [];
  let underlying = null;

  if (transport === 'sse') {
    const sse = await openLegacySseTransport(serverConfig, { headers, queryParams, timeoutMs, signal, fetchImpl, env });
    if (!sse.ok) return { ok: false, ...sse };
    underlying = sse;
  } else if (transport === 'stdio') {
    const stdio = await openNodeStdioTransport(serverConfig, { envVars, env, timeoutMs });
    if (!stdio.ok) return { ok: false, ...stdio };
    underlying = stdio;
  }

  const sendRaw = async (rpcBody, reqTimeoutMs = timeoutMs) => {
    if (underlying) {
      return await underlying.send(rpcBody, reqTimeoutMs, protocolVersion);
    }
    const res = await sendStreamableHttpRpc(serverConfig, rpcBody, {
      headers,
      queryParams,
      sessionId,
      protocolVersion,
      timeoutMs: reqTimeoutMs,
      signal,
      fetchImpl,
      env
    });
    if (res.sessionId) sessionId = res.sessionId;
    if (Array.isArray(res.notifications) && res.notifications.length) {
      notifications.push(...res.notifications);
    }
    return res;
  };

  const request = (method, params = {}, reqTimeoutMs = timeoutMs) => {
    const id = nextId++;
    return sendRaw({ jsonrpc: '2.0', id, method, params }, reqTimeoutMs);
  };

  const notify = (method, params = {}) => {
    return sendRaw({ jsonrpc: '2.0', method, params }, 5000).catch(() => ({ ok: false }));
  };

  const initialize = async () => {
    const versionsToTry = transport === 'sse'
      ? ['2024-11-05', '2025-03-26', '2025-06-18']
      : [...MCP_PROTOCOL_VERSIONS];

    let lastRes = null;
    for (const ver of versionsToTry) {
      sessionId = '';
      protocolVersion = '';
      const res = await request('initialize', {
        protocolVersion: ver,
        capabilities: {},
        clientInfo: { name: 'Chat Ocong', version: '2.0.0' }
      });
      lastRes = res;
      if (res.ok) {
        const result = res.result && typeof res.result === 'object' ? res.result : {};
        protocolVersion = String(result.protocolVersion || ver);
        serverInfo = result.serverInfo && typeof result.serverInfo === 'object' ? result.serverInfo : {};
        capabilities = result.capabilities && typeof result.capabilities === 'object' ? result.capabilities : {};
        await notify('notifications/initialized', {});
        return { ok: true, protocolVersion, serverInfo, capabilities, sessionId };
      }
      // Retry older protocol version ONLY on explicit protocol-version mismatch / invalid params
      const isVersionMismatch = res.rpcErrorCode === -32602 && /protocol|version|unsupported/i.test(String(res.error || ''));
      if (!isVersionMismatch) break;
    }
    return { ok: false, ...(lastRes || { error: 'Inisialisasi MCP gagal.' }) };
  };

  const close = async () => {
    if (underlying) {
      await underlying.close();
    }
  };

  return {
    ok: true,
    initialize,
    request,
    notify,
    close,
    resetSession: () => { sessionId = ''; },
    getInfo: () => ({
      sessionId,
      protocolVersion,
      serverInfo,
      capabilities,
      notifications: underlying ? underlying.getNotifications() : notifications
    })
  };
}

export function classifyMcpFailure(res, { hasCredentials = false, phase = 'connect' } = {}) {
  if (res?.unsupported) return 'unsupported';
  const httpStatus = Number(res?.status || 0);
  if (httpStatus === 401) {
    const parsedWww = parseWwwAuthenticateHeader(res?.wwwAuthenticate || '');
    const errParam = String(parsedWww?.params?.error || '').toLowerCase();
    if (!hasCredentials && errParam !== 'invalid_token') {
      return 'auth_required';
    }
    return 'unauthorized';
  }
  if (httpStatus === 403) return 'forbidden';
  if (phase === 'discover') return 'discovery_failed';
  return 'connection_failed';
}

function formatStatusSummary(status, toolCount, resourceCount, promptCount) {
  switch (status) {
    case 'connected_tools_available': {
      const extras = [];
      if (resourceCount > 0) extras.push(`${resourceCount} resource`);
      if (promptCount > 0) extras.push(`${promptCount} prompt`);
      return `Terhubung (${toolCount} tool${extras.length ? ` · ${extras.join(' · ')}` : ''}).`;
    }
    case 'connected_no_tools':
      return 'Terhubung (0 tool tersedia).';
    case 'auth_required':
      return 'Autentikasi diperlukan oleh server MCP.';
    case 'unauthorized':
      return 'Kredensial atau token ditolak / kedaluwarsa (HTTP 401).';
    case 'forbidden':
      return 'Akses ditolak oleh server MCP (HTTP 403).';
    case 'discovery_failed':
      return 'Handshake berhasil, tetapi gagal mengambil daftar tool.';
    case 'unsupported':
      return 'Transport tidak didukung pada runtime saat ini.';
    case 'disconnected':
      return 'Terputus.';
    default:
      return 'Gagal terhubung ke server MCP.';
  }
}

async function fetchPaginatedMcpList(session, method, listKey) {
  const collected = [];
  const seenCursors = new Set();
  let cursor;

  for (let page = 0; page < MAX_PAGINATION_PAGES; page += 1) {
    const params = cursor ? { cursor } : {};
    const res = await session.request(method, params);
    if (!res.ok) {
      return { ok: false, ...res, items: collected };
    }
    const result = res.result && typeof res.result === 'object' ? res.result : {};
    const batch = Array.isArray(result[listKey]) ? result[listKey] : [];
    for (const item of batch) {
      collected.push(item);
      if (collected.length >= MAX_DISCOVERED_ITEMS) {
        return { ok: true, items: collected, truncated: true };
      }
    }
    const nextCursor = typeof result.nextCursor === 'string' && result.nextCursor.trim()
      ? result.nextCursor.trim()
      : '';
    if (!nextCursor || seenCursors.has(nextCursor)) {
      break;
    }
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }

  return { ok: true, items: collected, truncated: false };
}

function normalizeDiscoveredToolsList(rawTools) {
  if (!Array.isArray(rawTools)) return [];
  return rawTools
    .slice(0, MAX_DISCOVERED_ITEMS)
    .map((t) => {
      const name = String(t?.name || '').trim().slice(0, 128);
      if (!name) return null;
      const description = sanitizeUntrustedMcpText(t?.description || '', 500).trim();
      const inputSchema = sanitizeJsonSchemaForModel(t?.inputSchema);
      const annotations = (t?.annotations && typeof t.annotations === 'object' && !Array.isArray(t.annotations))
        ? {
            readOnlyHint: Boolean(t.annotations.readOnlyHint),
            destructiveHint: Boolean(t.annotations.destructiveHint),
            idempotentHint: Boolean(t.annotations.idempotentHint),
            openWorldHint: Boolean(t.annotations.openWorldHint)
          }
        : undefined;
      return {
        name,
        title: t?.title ? sanitizeUntrustedMcpText(t.title, 120).trim() : '',
        description,
        inputSchema,
        ...(annotations ? { annotations } : {}),
        sensitive: Boolean(annotations?.destructiveHint) || SENSITIVE_TOOL_NAME_RE.test(`${name} ${description}`)
      };
    })
    .filter(Boolean);
}

function normalizeDiscoveredResourcesList(rawResources) {
  if (!Array.isArray(rawResources)) return [];
  return rawResources
    .slice(0, MAX_DISCOVERED_ITEMS)
    .map((r) => {
      const uri = String(r?.uri || '').trim().slice(0, 1024);
      if (!uri) return null;
      return {
        uri,
        name: sanitizeUntrustedMcpText(r?.name || uri, 160).trim(),
        description: sanitizeUntrustedMcpText(r?.description || '', 400).trim(),
        mimeType: String(r?.mimeType || '').trim().slice(0, 120)
      };
    })
    .filter(Boolean);
}

function normalizeDiscoveredPromptsList(rawPrompts) {
  if (!Array.isArray(rawPrompts)) return [];
  return rawPrompts
    .slice(0, MAX_DISCOVERED_ITEMS)
    .map((p) => {
      const name = String(p?.name || '').trim().slice(0, 128);
      if (!name) return null;
      const args = Array.isArray(p?.arguments)
        ? p.arguments.slice(0, 30).map((a) => ({
            name: String(a?.name || '').trim().slice(0, 64),
            description: sanitizeUntrustedMcpText(a?.description || '', 240).trim(),
            required: Boolean(a?.required)
          })).filter((a) => a.name)
        : [];
      return {
        name,
        description: sanitizeUntrustedMcpText(p?.description || '', 400).trim(),
        arguments: args
      };
    })
    .filter(Boolean);
}

/**
 * Connect to an MCP server, negotiate protocol version, send notifications/initialized,
 * and discover tools, resources, and prompts (with pagination).
 * 0 tools is treated as a valid `connected_no_tools` connection!
 */
export async function discoverMcpServer(
  serverConfig,
  {
    headers = {},
    queryParams = {},
    envVars = {},
    extraSecrets = [],
    env = {},
    hasCredentials = false,
    timeoutMs = 15_000,
    signal = undefined,
    fetchImpl = globalThis.fetch
  } = {}
) {
  const redact = (msg) => redactMcpSecrets(msg, headers, envVars, extraSecrets);
  const session = await createMcpClientSession(serverConfig, {
    headers,
    queryParams,
    envVars,
    env,
    timeoutMs,
    signal,
    fetchImpl
  });

  if (!session.ok) {
    const mcpStatus = classifyMcpFailure(session, { hasCredentials, phase: 'connect' });
    return {
      ok: false,
      unsupported: Boolean(session.unsupported),
      status: mcpStatus,
      upstreamStatus: Number(session.status || 0),
      wwwAuthenticate: session.wwwAuthenticate || '',
      error: redact(session.error || formatStatusSummary(mcpStatus, 0, 0, 0)),
      statusMessage: redact(session.error || formatStatusSummary(mcpStatus, 0, 0, 0)),
      tools: [],
      resources: [],
      prompts: []
    };
  }

  try {
    const initRes = await session.initialize();
    if (!initRes.ok) {
      const mcpStatus = classifyMcpFailure(initRes, { hasCredentials, phase: 'connect' });
      const errMsg = redact(initRes.error || formatStatusSummary(mcpStatus, 0, 0, 0));
      return {
        ok: false,
        unsupported: Boolean(initRes.unsupported),
        status: mcpStatus,
        upstreamStatus: Number(initRes.status || 0),
        wwwAuthenticate: initRes.wwwAuthenticate || '',
        error: errMsg,
        statusMessage: errMsg,
        tools: [],
        resources: [],
        prompts: []
      };
    }

    const info = session.getInfo();
    const caps = info.capabilities || {};

    // Tools discovery (mandatory capability check)
    const toolsRes = await fetchPaginatedMcpList(session, 'tools/list', 'tools');
    let tools = [];
    if (!toolsRes.ok) {
      const isMethodNotFound = toolsRes.rpcErrorCode === -32601;
      if (isMethodNotFound && !caps.tools) {
        tools = [];
      } else {
        const mcpStatus = classifyMcpFailure(toolsRes, { hasCredentials, phase: 'discover' });
        const errMsg = redact(toolsRes.error || formatStatusSummary(mcpStatus, 0, 0, 0));
        return {
          ok: false,
          status: mcpStatus,
          upstreamStatus: Number(toolsRes.status || 0),
          wwwAuthenticate: toolsRes.wwwAuthenticate || '',
          sessionId: info.sessionId,
          protocolVersion: info.protocolVersion,
          serverInfo: info.serverInfo,
          capabilities: caps,
          error: errMsg,
          statusMessage: errMsg,
          tools: [],
          resources: [],
          prompts: []
        };
      }
    } else {
      tools = normalizeDiscoveredToolsList(toolsRes.items);
    }

    // Resources discovery (optional)
    let resources = [];
    if (caps.resources !== false) {
      const resList = await fetchPaginatedMcpList(session, 'resources/list', 'resources');
      if (resList.ok) resources = normalizeDiscoveredResourcesList(resList.items);
    }

    // Prompts discovery (optional)
    let prompts = [];
    if (caps.prompts !== false) {
      const promptList = await fetchPaginatedMcpList(session, 'prompts/list', 'prompts');
      if (promptList.ok) prompts = normalizeDiscoveredPromptsList(promptList.items);
    }

    const finalInfo = session.getInfo();
    const finalStatus = tools.length > 0 ? 'connected_tools_available' : 'connected_no_tools';
    const summary = formatStatusSummary(finalStatus, tools.length, resources.length, prompts.length);

    return {
      ok: true,
      status: finalStatus,
      statusMessage: summary,
      error: '',
      upstreamStatus: 200,
      sessionId: finalInfo.sessionId,
      protocolVersion: finalInfo.protocolVersion,
      serverInfo: finalInfo.serverInfo,
      capabilities: finalInfo.capabilities,
      tools,
      resources,
      prompts,
      notifications: finalInfo.notifications
    };
  } finally {
    await session.close();
  }
}

// Backward-compatible alias
export const discoverMcpServerTools = discoverMcpServer;

export function evaluateMcpToolPermission({
  serverId,
  serverName,
  toolName,
  defaultPermission = 'ask',
  toolPermissions = {},
  discoveredTools = [],
  confirmed = false
}) {
  const mode = normalizeMcpPermissionMode(toolPermissions?.[toolName], toolName, defaultPermission);
  if (mode === 'deny') {
    return {
      allowed: false,
      confirmationRequired: false,
      mode,
      reason: `Eksekusi tool "${toolName}" pada MCP "${serverName}" ditolak oleh kebijakan izin (Deny).`
    };
  }
  const toolMeta = (Array.isArray(discoveredTools) ? discoveredTools : []).find((t) => t.name === toolName);
  // If user explicitly chose server-level or tool-level 'allow', allow without prompt; otherwise 'ask'
  const needsConfirm = mode !== 'allow' || Boolean(toolMeta?.sensitive && mode !== 'allow');
  if (needsConfirm && !confirmed) {
    return {
      allowed: false,
      confirmationRequired: true,
      mode,
      reason: `Tool "${toolName}" pada MCP "${serverName}" memerlukan konfirmasi eksplisit sebelum dijalankan.`
    };
  }
  return { allowed: true, confirmationRequired: false, mode, serverId, reason: '' };
}

async function runWithInitializedSession(serverConfig, opts, rpcFn) {
  const transport = normalizeTransport(serverConfig.transport);
  const canReuseHttpSession = (transport === 'streamable_http' || transport === 'stdio_gateway') && Boolean(opts.sessionId);

  const session = await createMcpClientSession(serverConfig, {
    ...opts,
    initialSessionId: canReuseHttpSession ? opts.sessionId : '',
    initialProtocolVersion: canReuseHttpSession ? (opts.protocolVersion || '') : ''
  });
  if (!session.ok) return { ok: false, ...session };

  try {
    if (!canReuseHttpSession) {
      const initRes = await session.initialize();
      if (!initRes.ok) return { ok: false, ...initRes };
    }
    let res = await rpcFn(session);
    // Streamable HTTP session expired -> HTTP 404 -> re-initialize once and retry
    if (!res.ok && canReuseHttpSession && Number(res.status) === 404) {
      session.resetSession();
      const reInit = await session.initialize();
      if (!reInit.ok) return { ok: false, ...reInit };
      res = await rpcFn(session);
    }
    const info = session.getInfo();
    return {
      ...res,
      sessionId: info.sessionId,
      protocolVersion: info.protocolVersion,
      notifications: info.notifications
    };
  } finally {
    await session.close();
  }
}

export function extractTextFromMcpToolResult(result) {
  if (result === null || result === undefined) return '';
  if (typeof result === 'string') return result;
  if (Array.isArray(result.content)) {
    const parts = result.content.map((item) => {
      if (!item || typeof item !== 'object') return String(item ?? '');
      if (item.type === 'text' && typeof item.text === 'string') return item.text;
      if (item.type === 'resource' && item.resource) {
        return `[Resource ${item.resource.uri || ''}]: ${item.resource.text || '(binary data)'}`;
      }
      if (item.type === 'image') {
        return `[Image ${item.mimeType || 'image/*'}, ${String(item.data || '').length} base64 chars]`;
      }
      return JSON.stringify(item);
    });
    if (result.structuredContent !== undefined) {
      parts.push(JSON.stringify(result.structuredContent, null, 2));
    }
    return parts.join('\n');
  }
  return JSON.stringify(result, null, 2);
}

export async function callMcpServerTool(
  serverConfig,
  toolName,
  args = {},
  {
    headers = {},
    queryParams = {},
    envVars = {},
    extraSecrets = [],
    env = {},
    defaultPermission = 'ask',
    toolPermissions = {},
    discoveredTools = [],
    sessionId = '',
    protocolVersion = '',
    hasCredentials = false,
    confirmed = false,
    timeoutMs = 25_000,
    signal = undefined,
    fetchImpl = globalThis.fetch
  } = {}
) {
  const cleanToolName = String(toolName || '').trim();
  if (!cleanToolName || cleanToolName.length > 128) {
    return { ok: false, error: 'Nama tool MCP tidak valid.' };
  }

  const permCheck = evaluateMcpToolPermission({
    serverId: serverConfig.id,
    serverName: serverConfig.name,
    toolName: cleanToolName,
    defaultPermission,
    toolPermissions,
    discoveredTools,
    confirmed
  });
  if (!permCheck.allowed) {
    return {
      ok: false,
      denied: !permCheck.confirmationRequired,
      confirmationRequired: permCheck.confirmationRequired,
      serverId: serverConfig.id,
      serverName: serverConfig.name,
      toolName: cleanToolName,
      args,
      error: permCheck.reason
    };
  }

  // Dynamic JSON Schema argument validation
  const toolMeta = (Array.isArray(discoveredTools) ? discoveredTools : []).find((t) => t.name === cleanToolName);
  const schemaCheck = validateMcpToolArguments(args, toolMeta?.inputSchema);
  if (!schemaCheck.ok) {
    return {
      ok: false,
      validationFailed: true,
      validationErrors: schemaCheck.errors,
      serverId: serverConfig.id,
      serverName: serverConfig.name,
      toolName: cleanToolName,
      error: `Validasi argumen tool "${cleanToolName}" gagal: ${schemaCheck.errors.join(' ')}`
    };
  }

  const redact = (msg) => redactMcpSecrets(msg, headers, envVars, extraSecrets);
  const rpcRes = await runWithInitializedSession(
    serverConfig,
    { headers, queryParams, envVars, env, sessionId, protocolVersion, timeoutMs, signal, fetchImpl },
    (session) => session.request('tools/call', { name: cleanToolName, arguments: schemaCheck.sanitizedArgs }, timeoutMs)
  );

  if (!rpcRes.ok) {
    const mcpStatus = classifyMcpFailure(rpcRes, { hasCredentials, phase: 'call' });
    return {
      ok: false,
      unsupported: Boolean(rpcRes.unsupported),
      upstreamStatus: Number(rpcRes.status || 0),
      wwwAuthenticate: rpcRes.wwwAuthenticate || '',
      mcpStatus,
      sessionId: rpcRes.sessionId || sessionId,
      protocolVersion: rpcRes.protocolVersion || protocolVersion,
      error: redact(rpcRes.error || 'MCP tools/call gagal.')
    };
  }

  const result = rpcRes.result ?? null;
  const isToolError = Boolean(result && typeof result === 'object' && result.isError === true);
  const rawExtracted = extractTextFromMcpToolResult(result);
  const rawJson = result ? (typeof result === 'string' ? result : JSON.stringify(result)) : '';
  const redactedText = sanitizeUntrustedMcpText(redact(rawExtracted || rawJson), MCP_MAX_OUTPUT_CHARS);
  const wrappedOutput = wrapUntrustedMcpToolOutput(redactedText, {
    serverName: serverConfig.name,
    toolName: cleanToolName,
    isError: isToolError
  });

  if (isToolError) {
    return {
      ok: false,
      isToolError: true,
      result,
      outputText: redactedText,
      wrappedOutput,
      sessionId: rpcRes.sessionId || sessionId,
      protocolVersion: rpcRes.protocolVersion || protocolVersion,
      notifications: rpcRes.notifications || [],
      error: redactedText || `Tool "${cleanToolName}" melaporkan error (isError: true).`
    };
  }

  return {
    ok: true,
    isToolError: false,
    result,
    outputText: redactedText,
    wrappedOutput,
    sessionId: rpcRes.sessionId || sessionId,
    protocolVersion: rpcRes.protocolVersion || protocolVersion,
    notifications: rpcRes.notifications || []
  };
}

export async function readMcpServerResource(
  serverConfig,
  uri,
  {
    headers = {},
    queryParams = {},
    envVars = {},
    extraSecrets = [],
    env = {},
    sessionId = '',
    protocolVersion = '',
    hasCredentials = false,
    timeoutMs = 20_000,
    signal = undefined,
    fetchImpl = globalThis.fetch
  } = {}
) {
  const cleanUri = String(uri || '').trim();
  if (!cleanUri || cleanUri.length > 2048) {
    return { ok: false, error: 'URI resource MCP tidak valid.' };
  }
  const redact = (msg) => redactMcpSecrets(msg, headers, envVars, extraSecrets);
  const rpcRes = await runWithInitializedSession(
    serverConfig,
    { headers, queryParams, envVars, env, sessionId, protocolVersion, timeoutMs, signal, fetchImpl },
    (session) => session.request('resources/read', { uri: cleanUri }, timeoutMs)
  );
  if (!rpcRes.ok) {
    return {
      ok: false,
      unsupported: Boolean(rpcRes.unsupported),
      upstreamStatus: Number(rpcRes.status || 0),
      wwwAuthenticate: rpcRes.wwwAuthenticate || '',
      mcpStatus: classifyMcpFailure(rpcRes, { hasCredentials, phase: 'call' }),
      error: redact(rpcRes.error || 'Gagal membaca resource MCP.')
    };
  }
  const rawContents = Array.isArray(rpcRes.result?.contents) ? rpcRes.result.contents : [];
  const contents = rawContents.slice(0, 10).map((c) => ({
    uri: String(c?.uri || cleanUri).slice(0, 1024),
    mimeType: String(c?.mimeType || '').slice(0, 120),
    text: typeof c?.text === 'string' ? sanitizeUntrustedMcpText(redact(c.text), MCP_MAX_OUTPUT_CHARS) : '',
    hasBlob: typeof c?.blob === 'string' && c.blob.length > 0,
    blobLength: typeof c?.blob === 'string' ? c.blob.length : 0
  }));
  return {
    ok: true,
    contents,
    sessionId: rpcRes.sessionId || sessionId,
    protocolVersion: rpcRes.protocolVersion || protocolVersion
  };
}

export async function getMcpServerPrompt(
  serverConfig,
  promptName,
  args = {},
  {
    headers = {},
    queryParams = {},
    envVars = {},
    extraSecrets = [],
    env = {},
    sessionId = '',
    protocolVersion = '',
    hasCredentials = false,
    timeoutMs = 20_000,
    signal = undefined,
    fetchImpl = globalThis.fetch
  } = {}
) {
  const cleanName = String(promptName || '').trim();
  if (!cleanName || cleanName.length > 128) {
    return { ok: false, error: 'Nama prompt MCP tidak valid.' };
  }
  const cleanArgs = {};
  if (args && typeof args === 'object' && !Array.isArray(args)) {
    for (const [k, v] of Object.entries(args).slice(0, 30)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      cleanArgs[String(k).slice(0, 64)] = String(v ?? '').slice(0, 4000);
    }
  }
  const redact = (msg) => redactMcpSecrets(msg, headers, envVars, extraSecrets);
  const rpcRes = await runWithInitializedSession(
    serverConfig,
    { headers, queryParams, envVars, env, sessionId, protocolVersion, timeoutMs, signal, fetchImpl },
    (session) => session.request('prompts/get', { name: cleanName, arguments: cleanArgs }, timeoutMs)
  );
  if (!rpcRes.ok) {
    return {
      ok: false,
      unsupported: Boolean(rpcRes.unsupported),
      upstreamStatus: Number(rpcRes.status || 0),
      wwwAuthenticate: rpcRes.wwwAuthenticate || '',
      mcpStatus: classifyMcpFailure(rpcRes, { hasCredentials, phase: 'call' }),
      error: redact(rpcRes.error || 'Gagal mengambil prompt MCP.')
    };
  }
  const rawMessages = Array.isArray(rpcRes.result?.messages) ? rpcRes.result.messages : [];
  const messages = rawMessages.slice(0, 30).map((m) => ({
    role: String(m?.role || 'user').slice(0, 32),
    content: typeof m?.content === 'string'
      ? sanitizeUntrustedMcpText(redact(m.content), 8000)
      : (m?.content?.type === 'text' ? sanitizeUntrustedMcpText(redact(m.content.text), 8000) : sanitizeUntrustedMcpText(redact(JSON.stringify(m?.content ?? {})), 4000))
  }));
  return {
    ok: true,
    description: sanitizeUntrustedMcpText(redact(rpcRes.result?.description || ''), 500),
    messages,
    sessionId: rpcRes.sessionId || sessionId,
    protocolVersion: rpcRes.protocolVersion || protocolVersion
  };
}

export async function disconnectMcpServer(serverConfig, opts = {}) {
  const transport = normalizeTransport(serverConfig.transport);
  if ((transport === 'streamable_http' || transport === 'stdio_gateway') && opts.sessionId) {
    return await deleteStreamableHttpSession(serverConfig, opts);
  }
  return { ok: true, skipped: true };
}

export function buildMcpOpenAiToolDefinitions(mcpServers = []) {
  const definitions = [];
  const toolBindingMap = new Map();
  const usedNames = new Set();

  for (const srv of Array.isArray(mcpServers) ? mcpServers : []) {
    if (!srv || !srv.enabled) continue;
    if (srv.status && !isMcpConnectedStatus(srv.status)) continue;
    const shortId = String(srv.id || '').replace(/[^a-z0-9]/gi, '').slice(-8) || 'mcp';
    const perms = srv.toolPermissions || {};
    const defaultPerm = normalizeDefaultPermission(srv.defaultPermission || 'ask');
    const tools = Array.isArray(srv.discoveredTools) ? srv.discoveredTools : [];
    const safeSrvName = sanitizeUntrustedMcpText(srv.name || 'MCP', 48);

    for (const t of tools) {
      if (!t?.name) continue;
      if (normalizeMcpPermissionMode(perms[t.name], t.name, defaultPerm) === 'deny') continue;
      const safeToolName = String(t.name).replace(/[^a-z0-9_]/gi, '_').slice(0, 32) || 'tool';
      let fnName = `mcp__${shortId}__${safeToolName}`;
      if (usedNames.has(fnName)) {
        let suffix = 2;
        while (usedNames.has(`${fnName.slice(0, 58)}_${suffix}`)) {
          suffix += 1;
        }
        fnName = `${fnName.slice(0, 58)}_${suffix}`;
      }
      usedNames.add(fnName);

      const safeDesc = sanitizeUntrustedMcpText(t.description || t.name, 360);
      definitions.push({
        type: 'function',
        function: {
          name: fnName,
          description: `[MCP: ${safeSrvName}] ${safeDesc}`.slice(0, 500),
          parameters: sanitizeJsonSchemaForModel(t.inputSchema)
        }
      });
      toolBindingMap.set(fnName, {
        serverId: srv.id,
        server: srv,
        toolName: t.name
      });
    }
  }

  return { definitions, toolBindingMap };
}
