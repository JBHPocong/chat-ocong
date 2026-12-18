// Model Context Protocol (MCP) Client & Permission Gate
// Supports Streamable HTTP everywhere (Express + Cloudflare Worker)
// and real Node.js stdio subprocess execution only on persistent Node/Linux runtimes.

import { validatePublicFetchUrl } from './security-net.js';

const ALLOWED_STDIO_EXECUTABLES = new Set([
  'npx',
  'node',
  'uvx',
  'uv',
  'python',
  'python3',
  'docker'
]);

const SENSITIVE_TOOL_NAME_RE = /\b(write|edit|patch|delete|remove|rm|unlink|exec|run|shell|command|bash|commit|push|merge|deploy|create|update|insert|drop|truncate|post|put|send|transfer|pay)\b/i;

export const MCP_PERMISSION_MODES = Object.freeze(['allow', 'ask', 'deny']);

export function getMcpRuntimeCapabilities(env = {}) {
  const isNode = typeof process !== 'undefined' && Boolean(process?.versions?.node);
  const stdioDisabled = String(env?.ALLOW_LOCAL_MCP_STDIO || '').toLowerCase() === 'false';
  const stdioSupported = isNode && !stdioDisabled;
  const allowLocalHttp = String(env?.ALLOW_LOCAL_MCP_HTTP || '').toLowerCase() === 'true';
  return {
    runtime: isNode ? 'node-linux' : 'cloudflare-worker',
    streamableHttpSupported: true,
    stdioSupported,
    allowLocalHttp,
    stdioNotice: stdioSupported
      ? 'Runtime Node Linux aktif: mendukung Streamable HTTP maupun subprocess stdio lokal.'
      : 'Runtime serverless (Worker/Netlify) tidak mendukung proses subprocess stdio persisten. Gunakan endpoint Streamable HTTP atau jalankan backend Node Linux self-hosted.'
  };
}

export function normalizeMcpPermissionMode(rawMode, toolName = '') {
  const m = String(rawMode || '').trim().toLowerCase();
  if (MCP_PERMISSION_MODES.includes(m)) return m;
  return SENSITIVE_TOOL_NAME_RE.test(String(toolName || '')) ? 'ask' : 'ask';
}

export function validateMcpServerConfig(input = {}, env = {}) {
  const name = String(input.name || '').trim().slice(0, 80);
  if (!name) {
    return { ok: false, error: 'Nama MCP server wajib diisi.' };
  }

  const transportRaw = String(input.transport || 'streamable_http').trim().toLowerCase();
  const transport = (transportRaw === 'stdio') ? 'stdio' : 'streamable_http';

  const cleanHeaders = {};
  if (input.headers && typeof input.headers === 'object' && !Array.isArray(input.headers)) {
    for (const [k, v] of Object.entries(input.headers)) {
      const hk = String(k || '').trim();
      const hv = String(v ?? '').trim();
      if (!hk || !hv || hk.length > 80 || /[\r\n]/.test(hk) || /[\r\n]/.test(hv)) continue;
      cleanHeaders[hk] = hv.slice(0, 2000);
    }
  }

  const cleanEnv = {};
  if (input.env && typeof input.env === 'object' && !Array.isArray(input.env)) {
    for (const [k, v] of Object.entries(input.env)) {
      const ek = String(k || '').trim();
      const ev = String(v ?? '').trim();
      if (!/^[A-Z0-9_]{1,64}$/i.test(ek)) continue;
      cleanEnv[ek] = ev.slice(0, 2000);
    }
  }

  if (transport === 'streamable_http') {
    const rawUrl = String(input.endpointUrl || input.url || '').trim();
    const allowLocalHttp = String(env?.ALLOW_LOCAL_MCP_HTTP || '').toLowerCase() === 'true';
    const check = validatePublicFetchUrl(rawUrl);
    if (!check.ok) {
      if (allowLocalHttp && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(rawUrl)) {
        // Explicit opt-in for self-hosted local MCP HTTP bridge
      } else {
        return { ok: false, error: `Endpoint MCP HTTP tidak valid atau diblokir keamanan: ${check.reason}` };
      }
    }
    return {
      ok: true,
      config: {
        name,
        transport: 'streamable_http',
        endpointUrl: rawUrl,
        command: '',
        args: [],
        headers: cleanHeaders,
        env: cleanEnv
      }
    };
  }

  const rawCommand = String(input.command || '').trim();
  const baseExe = rawCommand.split(/[\\/]/).pop()?.toLowerCase() || '';
  if (!ALLOWED_STDIO_EXECUTABLES.has(baseExe)) {
    return {
      ok: false,
      error: `Command stdio "${rawCommand}" tidak ada di allowlist aman (${Array.from(ALLOWED_STDIO_EXECUTABLES).join(', ')}). Shell langsung (sh/bash/cmd) ditolak.`
    };
  }
  const rawArgs = Array.isArray(input.args)
    ? input.args
    : typeof input.args === 'string'
      ? input.args.split(/\s+/).filter(Boolean)
      : [];
  const cleanArgs = [];
  for (const a of rawArgs.slice(0, 20)) {
    const argStr = String(a ?? '').trim();
    if (!argStr || argStr.length > 256 || /[;&|`$<>]/.test(argStr)) {
      return { ok: false, error: `Argumen MCP stdio mengandung karakter berbahaya: "${argStr}"` };
    }
    cleanArgs.push(argStr);
  }

  return {
    ok: true,
    config: {
      name,
      transport: 'stdio',
      endpointUrl: '',
      command: baseExe,
      args: cleanArgs,
      headers: cleanHeaders,
      env: cleanEnv
    }
  };
}

export function maskMcpServerForClient(row, headersObj = {}, envObj = {}) {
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
  return {
    id: row.id,
    pluginId: row.plugin_id || '',
    name: row.name,
    transport: row.transport,
    endpointUrl: row.endpoint_url || '',
    command: row.command || '',
    args: safeJsonParseArray(row.args_json),
    enabled: Boolean(row.enabled),
    status: row.status || 'disconnected',
    statusMessage: row.status_message || '',
    lastCheckedAt: row.last_checked_at || null,
    discoveredTools: safeJsonParseArray(row.discovered_tools_json),
    toolPermissions: safeJsonParseObj(row.tool_permissions_json),
    configuredHeaders: maskedHeaders,
    configuredEnvKeys: maskedEnv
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

function parseJsonRpcFromHttpBody(rawText, contentType = '') {
  const text = String(rawText || '').trim();
  if (!text) return null;
  if (contentType.includes('text/event-stream') || text.startsWith('event:') || text.startsWith('data:')) {
    const lines = text.split(/\r?\n/);
    let lastValid = null;
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        lastValid = JSON.parse(payload);
      } catch {
        // continue
      }
    }
    return lastValid;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function sendStreamableHttpRpc(serverConfig, rpcBody, { headers = {}, sessionId = '', timeoutMs = 15000, signal = undefined, fetchImpl = globalThis.fetch, env = {} } = {}) {
  const endpoint = String(serverConfig.endpointUrl || '').trim();
  const allowLocalHttp = String(env?.ALLOW_LOCAL_MCP_HTTP || '').toLowerCase() === 'true';
  const check = validatePublicFetchUrl(endpoint);
  if (!check.ok && !(allowLocalHttp && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(endpoint))) {
    return { ok: false, error: check.reason || 'Endpoint MCP tidak diizinkan.' };
  }

  const ac = new AbortController();
  const onParentAbort = () => ac.abort();
  if (signal && typeof signal.addEventListener === 'function') {
    signal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => ac.abort(), timeoutMs);

  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
        ...(headers || {})
      },
      body: JSON.stringify(rpcBody),
      signal: ac.signal
    });
    const nextSessionId = res.headers?.get?.('mcp-session-id') || sessionId;
    const rawBody = await res.text().catch(() => '');
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        sessionId: nextSessionId,
        error: `MCP HTTP ${res.status}: ${rawBody.slice(0, 220) || 'Gagal menghubungi endpoint MCP.'}`
      };
    }
    const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
    const json = parseJsonRpcFromHttpBody(rawBody, contentType);
    if (!json && rpcBody.id !== undefined) {
      return { ok: false, status: res.status, sessionId: nextSessionId, error: 'Respons JSON-RPC MCP tidak valid.' };
    }
    if (json?.error) {
      return { ok: false, status: res.status, sessionId: nextSessionId, error: json.error.message || JSON.stringify(json.error) };
    }
    return { ok: true, status: res.status, sessionId: nextSessionId, result: json?.result ?? null };
  } catch (err) {
    return {
      ok: false,
      error: err?.name === 'AbortError' ? `Koneksi MCP timeout (${timeoutMs}ms).` : (err?.message || 'Gagal menghubungi MCP server.')
    };
  } finally {
    clearTimeout(timer);
    if (signal && typeof signal.removeEventListener === 'function') {
      signal.removeEventListener('abort', onParentAbort);
    }
  }
}

async function runNodeStdioMcpRpcSequence(serverConfig, envVars = {}, requests = [], { timeoutMs = 15000 } = {}) {
  const isNode = typeof process !== 'undefined' && Boolean(process?.versions?.node);
  if (!isNode) {
    return {
      ok: false,
      unsupported: true,
      error: 'Transport stdio MCP tidak didukung di runtime serverless (Worker/Netlify). Gunakan endpoint Streamable HTTP.'
    };
  }

  const command = String(serverConfig.command || '').trim();
  const baseExe = command.split(/[\\/]/).pop()?.toLowerCase() || '';
  if (!ALLOWED_STDIO_EXECUTABLES.has(baseExe)) {
    return { ok: false, error: `Command stdio "${command}" tidak diizinkan.` };
  }

  // Dynamic spec keeps Cloudflare Wrangler esbuild from attempting to bundle node:child_process
  const cpModName = 'node:' + 'child_process';
  const { spawn } = await import(/* @vite-ignore */ cpModName);

  // Build isolated child environment: NEVER leak host secrets (JWT_SECRET, GEMINI_API_KEY, NVIDIA_API_KEY, etc.)
  const childEnv = {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: process.env.HOME || '/tmp',
    LANG: process.env.LANG || 'C.UTF-8',
    ...(envVars || {})
  };

  return await new Promise((resolve) => {
    let settled = false;
    let buffer = '';
    let stderrText = '';
    const responses = new Map();
    const expectedIds = requests.filter((r) => r.id !== undefined).map((r) => r.id);

    const child = spawn(baseExe, Array.isArray(serverConfig.args) ? serverConfig.args : [], {
      shell: false,
      env: childEnv,
      stdio: ['pipe', 'pipe', 'pipe']
    });

    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.kill('SIGTERM'); } catch {}
      resolve(outcome);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, error: `Proses MCP stdio timeout (${timeoutMs}ms). ${stderrText ? stderrText.slice(0, 180) : ''}`.trim() });
    }, timeoutMs);

    const handleParsedMsg = (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.id !== undefined) {
        responses.set(msg.id, msg);
        if (expectedIds.every((id) => responses.has(id))) {
          finish({ ok: true, responses });
        }
      }
    };

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      while (true) {
        // Support Content-Length LSP framing or newline-delimited JSON-RPC
        const headerMatch = buffer.match(/Content-Length:\s*(\d+)\r?\n\r?\n/i);
        if (headerMatch && headerMatch.index === 0) {
          const len = Number.parseInt(headerMatch[1], 10);
          const bodyStart = headerMatch[0].length;
          if (buffer.length < bodyStart + len) break;
          const bodyStr = buffer.slice(bodyStart, bodyStart + len);
          buffer = buffer.slice(bodyStart + len);
          try {
            handleParsedMsg(JSON.parse(bodyStr));
          } catch {}
          continue;
        }
        const nlIdx = buffer.indexOf('\n');
        if (nlIdx === -1) break;
        const line = buffer.slice(0, nlIdx).trim();
        buffer = buffer.slice(nlIdx + 1);
        if (!line) continue;
        try {
          handleParsedMsg(JSON.parse(line));
        } catch {}
      }
    });

    child.stderr.on('data', (chunk) => {
      if (stderrText.length < 1000) stderrText += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      finish({ ok: false, error: `Gagal menjalankan proses stdio "${baseExe}": ${err.message}` });
    });

    child.on('exit', (code) => {
      if (!settled) {
        if (expectedIds.every((id) => responses.has(id))) {
          finish({ ok: true, responses });
        } else {
          finish({
            ok: false,
            error: `Proses stdio berhenti (exit ${code ?? -1}) sebelum merespons. ${stderrText.slice(0, 180)}`.trim()
          });
        }
      }
    });

    try {
      for (const reqMsg of requests) {
        child.stdin.write(`${JSON.stringify(reqMsg)}\n`);
      }
    } catch (writeErr) {
      finish({ ok: false, error: `Gagal menulis ke stdin MCP stdio: ${writeErr.message}` });
    }
  });
}

export async function discoverMcpServerTools(serverConfig, { headers = {}, envVars = {}, env = {}, timeoutMs = 15000, signal = undefined, fetchImpl = globalThis.fetch } = {}) {
  const initReq = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'Chat Ocong', version: '1.0.0' }
    }
  };
  const initializedNotif = { jsonrpc: '2.0', method: 'notifications/initialized', params: {} };
  const listToolsReq = { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} };

  if (serverConfig.transport === 'stdio') {
    const caps = getMcpRuntimeCapabilities(env);
    if (!caps.stdioSupported) {
      return {
        ok: false,
        unsupported: true,
        status: 'unsupported',
        error: caps.stdioNotice,
        tools: []
      };
    }
    const rpcRes = await runNodeStdioMcpRpcSequence(serverConfig, envVars, [initReq, initializedNotif, listToolsReq], { timeoutMs });
    if (!rpcRes.ok) {
      return {
        ok: false,
        unsupported: Boolean(rpcRes.unsupported),
        status: rpcRes.unsupported ? 'unsupported' : 'error',
        error: rpcRes.error,
        tools: []
      };
    }
    const toolsResp = rpcRes.responses.get(2);
    if (toolsResp?.error) {
      return { ok: false, status: 'error', error: toolsResp.error.message || 'MCP tools/list error', tools: [] };
    }
    const tools = normalizeDiscoveredToolsList(toolsResp?.result?.tools);
    return { ok: true, status: 'connected', error: '', tools };
  }

  // Streamable HTTP
  const initRes = await sendStreamableHttpRpc(serverConfig, initReq, { headers, timeoutMs, signal, fetchImpl, env });
  if (!initRes.ok) {
    return { ok: false, status: 'error', error: initRes.error, tools: [] };
  }
  const sessionId = initRes.sessionId || '';
  await sendStreamableHttpRpc(serverConfig, initializedNotif, { headers, sessionId, timeoutMs: 5000, signal, fetchImpl, env }).catch(() => {});
  const listRes = await sendStreamableHttpRpc(serverConfig, listToolsReq, { headers, sessionId, timeoutMs, signal, fetchImpl, env });
  if (!listRes.ok) {
    return { ok: false, status: 'error', error: listRes.error, tools: [] };
  }
  const tools = normalizeDiscoveredToolsList(listRes.result?.tools);
  return { ok: true, status: 'connected', error: '', tools, sessionId };
}

function normalizeDiscoveredToolsList(rawTools) {
  if (!Array.isArray(rawTools)) return [];
  return rawTools.slice(0, 50).map((t) => ({
    name: String(t?.name || '').trim(),
    description: String(t?.description || '').trim().slice(0, 400),
    inputSchema: (t?.inputSchema && typeof t.inputSchema === 'object') ? t.inputSchema : { type: 'object', properties: {} },
    sensitive: SENSITIVE_TOOL_NAME_RE.test(String(t?.name || '') + ' ' + String(t?.description || ''))
  })).filter((t) => Boolean(t.name));
}

export function evaluateMcpToolPermission({
  serverId,
  serverName,
  toolName,
  toolPermissions = {},
  discoveredTools = [],
  confirmed = false
}) {
  const mode = normalizeMcpPermissionMode(toolPermissions?.[toolName], toolName);
  if (mode === 'deny') {
    return {
      allowed: false,
      confirmationRequired: false,
      mode,
      reason: `Eksekusi tool "${toolName}" pada MCP "${serverName}" ditolak oleh kebijakan izin user (Deny).`
    };
  }
  const toolMeta = (Array.isArray(discoveredTools) ? discoveredTools : []).find((t) => t.name === toolName);
  const needsConfirm = mode === 'ask' || Boolean(toolMeta?.sensitive && mode !== 'allow');
  if (needsConfirm && !confirmed) {
    return {
      allowed: false,
      confirmationRequired: true,
      mode,
      reason: `Tool "${toolName}" pada MCP "${serverName}" memerlukan konfirmasi eksplisit sebelum dijalankan.`
    };
  }
  return { allowed: true, confirmationRequired: false, mode, reason: '' };
}

export async function callMcpServerTool(
  serverConfig,
  toolName,
  args = {},
  {
    headers = {},
    envVars = {},
    env = {},
    toolPermissions = {},
    discoveredTools = [],
    confirmed = false,
    timeoutMs = 20000,
    signal = undefined,
    fetchImpl = globalThis.fetch
  } = {}
) {
  const permCheck = evaluateMcpToolPermission({
    serverId: serverConfig.id,
    serverName: serverConfig.name,
    toolName,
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
      toolName,
      args,
      error: permCheck.reason
    };
  }

  const initReq = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'Chat Ocong', version: '1.0.0' }
    }
  };
  const initializedNotif = { jsonrpc: '2.0', method: 'notifications/initialized', params: {} };
  const callReq = {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: toolName, arguments: (args && typeof args === 'object') ? args : {} }
  };

  if (serverConfig.transport === 'stdio') {
    const caps = getMcpRuntimeCapabilities(env);
    if (!caps.stdioSupported) {
      return { ok: false, unsupported: true, error: caps.stdioNotice };
    }
    const rpcRes = await runNodeStdioMcpRpcSequence(serverConfig, envVars, [initReq, initializedNotif, callReq], { timeoutMs });
    if (!rpcRes.ok) {
      return { ok: false, error: redactMcpSecrets(rpcRes.error, headers, envVars) };
    }
    const callResp = rpcRes.responses.get(2);
    if (callResp?.error) {
      return { ok: false, error: redactMcpSecrets(callResp.error.message || 'MCP tools/call gagal.', headers, envVars) };
    }
    return { ok: true, result: callResp?.result ?? null };
  }

  const initRes = await sendStreamableHttpRpc(serverConfig, initReq, { headers, timeoutMs, signal, fetchImpl, env });
  if (!initRes.ok) {
    return { ok: false, error: redactMcpSecrets(initRes.error, headers, envVars) };
  }
  const sessionId = initRes.sessionId || '';
  await sendStreamableHttpRpc(serverConfig, initializedNotif, { headers, sessionId, timeoutMs: 5000, signal, fetchImpl, env }).catch(() => {});
  const callRes = await sendStreamableHttpRpc(serverConfig, callReq, { headers, sessionId, timeoutMs, signal, fetchImpl, env });
  if (!callRes.ok) {
    return { ok: false, error: redactMcpSecrets(callRes.error, headers, envVars) };
  }
  return { ok: true, result: callRes.result ?? null };
}

export function redactMcpSecrets(rawText, headers = {}, envVars = {}) {
  let out = String(rawText || '');
  const candidates = new Set();
  for (const val of [...Object.values(headers || {}), ...Object.values(envVars || {})]) {
    const clean = String(val || '').trim();
    if (clean.length >= 6) {
      candidates.add(clean);
      const stripped = clean.replace(/^(?:Bearer|Basic|Token|ApiKey)\s+/i, '').trim();
      if (stripped.length >= 6) {
        candidates.add(stripped);
      }
    }
  }
  const sorted = [...candidates].sort((a, b) => b.length - a.length);
  for (const secret of sorted) {
    out = out.split(secret).join('[REDACTED_MCP_SECRET]');
  }
  return out;
}

export function buildMcpOpenAiToolDefinitions(mcpServers = []) {
  const definitions = [];
  const toolBindingMap = new Map();

  for (const srv of Array.isArray(mcpServers) ? mcpServers : []) {
    if (!srv || !srv.enabled) continue;
    const shortId = String(srv.id || '').replace(/[^a-z0-9]/gi, '').slice(-8) || 'mcp';
    const perms = srv.toolPermissions || {};
    const tools = Array.isArray(srv.discoveredTools) ? srv.discoveredTools : [];

    for (const t of tools) {
      if (!t?.name) continue;
      if (normalizeMcpPermissionMode(perms[t.name], t.name) === 'deny') continue;
      const safeToolName = String(t.name).replace(/[^a-z0-9_]/gi, '_').slice(0, 32);
      const fnName = `mcp__${shortId}__${safeToolName}`;
      definitions.push({
        type: 'function',
        function: {
          name: fnName,
          description: `[MCP: ${srv.name}] ${t.description || t.name}`.slice(0, 500),
          parameters: (t.inputSchema && typeof t.inputSchema === 'object' && t.inputSchema.type === 'object')
            ? t.inputSchema
            : { type: 'object', properties: {} }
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
