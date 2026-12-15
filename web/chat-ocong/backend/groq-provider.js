import { redactWebSearchSecret } from './web-search-provider.js';
import {
  isConfiguredApiKeyValue,
  detectNvidiaUnsupportedCapability,
  buildNvidiaChatPayload,
  stripThinkTagsOutsideCodeFences
} from './nvidia-provider.js';

export const DEFAULT_GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
export const DEFAULT_GROQ_MODEL_PRIMARY = 'qwen/qwen3.8-27b';
export const DEFAULT_GROQ_TIMEOUT_MS = 90000;

export const GROQ_RESEARCH_EXECUTION_NOTE =
  '[GROQ / QWEN EXECUTION NOTE]\n- Server-side search/RAG context ([WEB SOURCE], [DOCUMENT SOURCE], [RAG SOURCE]) is ALREADY injected above.\n- Prioritize directly producing an informative final response based on that evidence in the single active response language.\n- Only call tools if additional URL or query details are strictly needed, and ALWAYS finish with a non-empty text response.';

/**
 * Resolve Groq configuration for Free Primary tier.
 * Reuses existing GROQ_API_KEY and GROQ_MODEL while supporting GROQ_MODEL_PRIMARY.
 *
 * @param {Record<string, unknown>} [env]
 */
export function resolveGroqConfig(env = {}) {
  const apiKey = String(env?.GROQ_API_KEY || '').trim();
  const apiKeyConfigured = isConfiguredApiKeyValue(apiKey);
  const rawModel = String(env?.GROQ_MODEL_PRIMARY || env?.GROQ_MODEL || DEFAULT_GROQ_MODEL_PRIMARY).trim();
  const model = rawModel || DEFAULT_GROQ_MODEL_PRIMARY;
  const timeoutParsed = Number(env?.GROQ_TIMEOUT_MS || DEFAULT_GROQ_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeoutParsed) && timeoutParsed >= 5000 && timeoutParsed <= 300000
    ? timeoutParsed
    : DEFAULT_GROQ_TIMEOUT_MS;

  return {
    provider: 'groq',
    configured: apiKeyConfigured,
    apiKeyConfigured,
    apiKey,
    baseUrl: DEFAULT_GROQ_BASE_URL,
    endpoint: `${DEFAULT_GROQ_BASE_URL}/chat/completions`,
    model,
    primaryModel: model,
    timeoutMs
  };
}

/**
 * Convert Chat Ocong history entries into OpenAI-compatible text messages for Groq,
 * preserving assistant tool_calls and tool responses for multi-round tool loops.
 *
 * @param {object} params
 * @param {string} params.systemPrompt
 * @param {Array<Record<string, any>>} [params.historyMessages=[]]
 * @returns {Array<Record<string, any>>}
 */
export function buildGroqMessages({ systemPrompt, historyMessages = [] } = {}) {
  const out = [];
  if (systemPrompt && String(systemPrompt).trim()) {
    out.push({ role: 'system', content: String(systemPrompt) });
  }
  for (const m of historyMessages) {
    if (!m) continue;
    const rawRole = String(m.role || '').trim().toLowerCase();
    const role = rawRole === 'model'
      ? 'assistant'
      : (rawRole === 'assistant' || rawRole === 'tool' || rawRole === 'system' ? rawRole : 'user');

    if (role === 'tool') {
      out.push({
        role: 'tool',
        tool_call_id: String(m.tool_call_id || ''),
        ...(m.name ? { name: String(m.name) } : {}),
        content: String(m.content || '')
      });
      continue;
    }

    if (role === 'assistant') {
      const rawAssistantText = typeof m.content === 'string'
        ? m.content
        : (Array.isArray(m.parts)
            ? m.parts.map((p) => p?.text || '').join('\n')
            : (m.content === null || m.content === undefined ? '' : String(m.content)));
      const { cleanText: assistantText } = stripThinkTagsOutsideCodeFences(rawAssistantText);
      const msg = {
        role: 'assistant',
        content: assistantText
      };
      if (typeof m.reasoning_content === 'string' && m.reasoning_content) {
        msg.reasoning_content = m.reasoning_content;
      }
      if (Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
        msg.tool_calls = m.tool_calls;
      }
      out.push(msg);
      continue;
    }

    const textContent = typeof m.content === 'string'
      ? m.content
      : (Array.isArray(m.parts) ? m.parts.map((p) => p?.text || '').join('\n') : String(m.content || ''));
    out.push({ role, content: textContent });
  }
  return out;
}

/**
 * Build a minimal OpenAI-compatible payload for Groq Qwen models.
 * @param {object} [params]
 * @param {string} [params.model]
 * @param {Array<Record<string, any>>} [params.messages]
 * @param {boolean} [params.stream=true]
 * @param {Array<Record<string, any>>} [params.tools]
 * @param {string | Record<string, any>} [params.toolChoice]
 * @param {number} [params.temperature]
 * @param {number} [params.maxTokens]
 * @param {Record<string, any>} [params.responseFormat]
 * @returns {Record<string, any>}
 */
export function buildGroqChatPayload({
  model = DEFAULT_GROQ_MODEL_PRIMARY,
  messages = [],
  stream = true,
  tools = undefined,
  toolChoice = undefined,
  temperature = undefined,
  maxTokens = undefined,
  responseFormat = undefined
} = {}) {
  return buildNvidiaChatPayload({
    model: String(model || DEFAULT_GROQ_MODEL_PRIMARY).trim() || DEFAULT_GROQ_MODEL_PRIMARY,
    messages,
    stream,
    tools,
    toolChoice,
    temperature,
    maxTokens,
    responseFormat
  });
}

/**
 * Classify HTTP/provider failure into standardized failover categories.
 * @param {number} status
 * @param {string} rawBody
 */
export function classifyGroqFailure(status, rawBody = '') {
  const text = String(rawBody || '');
  if (status === 401 || status === 403 || /invalid api key|unauthorized|authentication|invalid_api_key/i.test(text)) {
    return 'auth';
  }
  if (status === 429 || /rate limit|too many requests|quota/i.test(text)) {
    return 'rate_limit';
  }
  if (status === 404 || /model.*not found|decommissioned|does not exist/i.test(text)) {
    return 'not_found';
  }
  if (status === 400 || status === 422) {
    return 'bad_request';
  }
  if (status >= 500) {
    return 'server_error';
  }
  return 'server_error';
}

/**
 * Format safe, friendly Indonesian error messages for Groq API errors without exposing secrets.
 */
export function parseGroqErrorResponse(status, rawBody, modelName = DEFAULT_GROQ_MODEL_PRIMARY, apiKeyToRedact = '') {
  let errMsg = '';
  try {
    const parsed = JSON.parse(String(rawBody || ''));
    errMsg = String(parsed?.error?.message || parsed?.message || '');
  } catch {
    errMsg = String(rawBody || '').slice(0, 200);
  }
  const safeDetail = redactWebSearchSecret(errMsg, apiKeyToRedact)
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]');

  if (status === 401 || status === 403 || /invalid api key|unauthorized/i.test(safeDetail)) {
    return 'API key Groq lu ditolak atau belum valid. Cek `GROQ_API_KEY` di Worker Secrets ya.';
  }
  if (status === 429 || /rate limit|too many requests|quota/i.test(safeDetail)) {
    return 'Limit request Groq API lagi penuh nih! Tunggu sebentar atau sistem akan fallback ke Gemini.';
  }
  if (status === 404 || /model.*not found|decommissioned|does not exist/i.test(safeDetail)) {
    return `Model Groq (${modelName || DEFAULT_GROQ_MODEL_PRIMARY}) nggak ditemukan atau udah tidak aktif. Cek \`GROQ_MODEL\` / \`GROQ_MODEL_PRIMARY\`.`;
  }
  return `Groq API error (${status || 'unknown'}): ${safeDetail || 'Gagal memproses respons.'}`;
}

/**
 * Execute a Groq chat completion call with timeout and AbortSignal propagation.
 * Does not loop-retry auth/rate-limit errors so centralized failover can switch immediately to Gemini.
 * @param {object} opts
 * @param {Record<string, unknown>} [opts.env={}]
 * @param {Record<string, any>} opts.payload
 * @param {number} [opts.timeoutMs]
 * @param {AbortSignal} [opts.signal]
 */
export async function callGroqChatCompletion({ env = {}, payload = {}, timeoutMs = undefined, signal = undefined } = {}) {
  const cfg = resolveGroqConfig(env);
  if (!cfg.configured) {
    return {
      ok: false,
      status: 503,
      rawStatus: 503,
      errorCategory: 'config',
      friendlyError: 'GROQ_API_KEY belum dikonfigurasi untuk paket Free.',
      unsupportedCapability: '',
      config: cfg
    };
  }

  if (signal?.aborted) {
    return {
      ok: false,
      status: 499,
      rawStatus: 499,
      errorCategory: 'aborted',
      friendlyError: 'Permintaan dihentikan oleh pengguna.',
      unsupportedCapability: '',
      config: cfg
    };
  }

  const effectiveTimeoutMs = Math.max(3000, Number(timeoutMs) || cfg.timeoutMs);
  const abortController = new AbortController();
  const onParentAbort = () => abortController.abort();
  if (signal) signal.addEventListener('abort', onParentAbort, { once: true });
  const timeoutId = setTimeout(() => abortController.abort(), effectiveTimeoutMs);

  try {
    const res = await fetch(cfg.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${cfg.apiKey}`,
        'Accept': payload?.stream ? 'text/event-stream' : 'application/json'
      },
      body: JSON.stringify(payload),
      signal: abortController.signal
    });
    clearTimeout(timeoutId);
    if (signal) signal.removeEventListener('abort', onParentAbort);

    if (res.ok) {
      return { ok: true, status: res.status, response: res, config: cfg };
    }

    const rawErr = await res.text().catch(() => '');
    const errorCategory = classifyGroqFailure(res.status, rawErr);
    const unsupportedCapability = detectNvidiaUnsupportedCapability(res.status, rawErr);
    const friendlyError = parseGroqErrorResponse(res.status, rawErr, payload?.model || cfg.model, cfg.apiKey);

    return {
      ok: false,
      status: res.status === 429 ? 429 : (res.status >= 400 && res.status < 500 ? res.status : 502),
      rawStatus: res.status,
      errorCategory,
      friendlyError,
      unsupportedCapability,
      config: cfg
    };
  } catch (err) {
    clearTimeout(timeoutId);
    if (signal) signal.removeEventListener('abort', onParentAbort);
    if (signal?.aborted) {
      return {
        ok: false,
        status: 499,
        rawStatus: 499,
        errorCategory: 'aborted',
        friendlyError: 'Permintaan dihentikan oleh pengguna.',
        unsupportedCapability: '',
        config: cfg
      };
    }
    const msg = redactWebSearchSecret(err?.message || '', cfg.apiKey);
    const isTimeout = /abort/i.test(msg);
    return {
      ok: false,
      status: 502,
      rawStatus: 0,
      errorCategory: isTimeout ? 'timeout' : 'network',
      friendlyError: isTimeout
        ? 'Koneksi ke Groq API timeout. Coba lagi bentar ya.'
        : 'Koneksi ke Groq API gagal. Coba lagi bentar ya.',
      unsupportedCapability: '',
      config: cfg
    };
  }
}
