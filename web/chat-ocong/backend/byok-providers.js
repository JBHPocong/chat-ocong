// Extensible BYOK (Bring Your Own Key) provider registry, SSRF guard, capability resolution,
// real /models discovery, connection validation, and multi-protocol completion/streaming adapters.
// Supports OpenAI-compatible providers, Google Gemini native API, and Anthropic Messages API.

import { validatePublicFetchUrl } from './security-net.js';
import { maskApiKey, redactByokSecrets } from './byok-crypto.js';
import {
  createSseEventDecoder,
  createStreamingThinkTagSplitter,
  extractOpenAiCompatReasoningField,
  extractOpenAiCompatTextParts,
  mergeStreamToolCallDeltas,
  normalizeAssistantToolCalls,
  parseNonStreamingNvidiaCompletion,
  readStreamChunkWithWatchdog
} from './nvidia-provider.js';

export const BYOK_PROTOCOLS = Object.freeze({
  OPENAI_COMPAT: 'openai_compat',
  GEMINI_NATIVE: 'gemini_native',
  ANTHROPIC_MESSAGES: 'anthropic_messages'
});

export const BYOK_TEST_STATUS = Object.freeze({
  NOT_CONFIGURED: 'not_configured',
  SAVED: 'saved',
  CONNECTED: 'connected',
  INVALID_API_KEY: 'invalid_api_key',
  MODEL_UNAVAILABLE: 'model_unavailable',
  UNREACHABLE: 'unreachable'
});

export const BYOK_STATUS_LABELS = Object.freeze({
  [BYOK_TEST_STATUS.NOT_CONFIGURED]: 'Belum dikonfigurasi',
  [BYOK_TEST_STATUS.SAVED]: 'Tersimpan',
  [BYOK_TEST_STATUS.CONNECTED]: 'Koneksi berhasil',
  [BYOK_TEST_STATUS.INVALID_API_KEY]: 'API key tidak valid',
  [BYOK_TEST_STATUS.MODEL_UNAVAILABLE]: 'Model tidak tersedia',
  [BYOK_TEST_STATUS.UNREACHABLE]: 'Provider tidak dapat dihubungi'
});

export const BYOK_PROVIDER_CATALOG = Object.freeze([
  {
    id: 'openai',
    label: 'OpenAI',
    protocol: BYOK_PROTOCOLS.OPENAI_COMPAT,
    defaultBaseUrl: 'https://api.openai.com/v1',
    requiresBaseUrl: false,
    allowCustomBaseUrl: false,
    supportsModelList: true,
    defaultCapabilities: {
      chat: true,
      streaming: true,
      tools: true,
      vision: true,
      reasoning: true,
      structured_output: true,
      max_context: 128000,
      max_output: 16384
    }
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    protocol: BYOK_PROTOCOLS.GEMINI_NATIVE,
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    requiresBaseUrl: false,
    allowCustomBaseUrl: false,
    supportsModelList: true,
    defaultCapabilities: {
      chat: true,
      streaming: true,
      tools: true,
      vision: true,
      reasoning: true,
      structured_output: true,
      max_context: 1000000,
      max_output: 8192
    }
  },
  {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    protocol: BYOK_PROTOCOLS.ANTHROPIC_MESSAGES,
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    requiresBaseUrl: false,
    allowCustomBaseUrl: true,
    supportsModelList: true,
    defaultCapabilities: {
      chat: true,
      streaming: true,
      tools: true,
      vision: true,
      reasoning: true,
      structured_output: true,
      max_context: 200000,
      max_output: 8192
    }
  },
  {
    id: 'nvidia',
    label: 'NVIDIA NIM',
    protocol: BYOK_PROTOCOLS.OPENAI_COMPAT,
    defaultBaseUrl: 'https://integrate.api.nvidia.com/v1',
    requiresBaseUrl: false,
    allowCustomBaseUrl: false,
    supportsModelList: true,
    defaultCapabilities: {
      chat: true,
      streaming: true,
      tools: true,
      vision: true,
      reasoning: true,
      structured_output: true,
      max_context: 128000,
      max_output: 16384
    }
  },
  {
    id: 'groq',
    label: 'Groq',
    protocol: BYOK_PROTOCOLS.OPENAI_COMPAT,
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    requiresBaseUrl: false,
    allowCustomBaseUrl: false,
    supportsModelList: true,
    defaultCapabilities: {
      chat: true,
      streaming: true,
      tools: true,
      vision: false,
      reasoning: true,
      structured_output: true,
      max_context: 131072,
      max_output: 8192
    }
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    protocol: BYOK_PROTOCOLS.OPENAI_COMPAT,
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    requiresBaseUrl: false,
    allowCustomBaseUrl: false,
    supportsModelList: true,
    defaultCapabilities: {
      chat: true,
      streaming: true,
      tools: true,
      vision: false,
      reasoning: true,
      structured_output: true,
      max_context: 64000,
      max_output: 8192
    }
  },
  {
    id: 'moonshot',
    label: 'Moonshot AI (Kimi)',
    protocol: BYOK_PROTOCOLS.OPENAI_COMPAT,
    defaultBaseUrl: 'https://api.moonshot.ai/v1',
    requiresBaseUrl: false,
    allowCustomBaseUrl: false,
    supportsModelList: true,
    defaultCapabilities: {
      chat: true,
      streaming: true,
      tools: true,
      vision: true,
      reasoning: true,
      structured_output: true,
      max_context: 128000,
      max_output: 8192
    }
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    protocol: BYOK_PROTOCOLS.OPENAI_COMPAT,
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    requiresBaseUrl: false,
    allowCustomBaseUrl: false,
    supportsModelList: true,
    defaultCapabilities: {
      chat: true,
      streaming: true,
      tools: true,
      vision: true,
      reasoning: true,
      structured_output: true,
      max_context: 128000,
      max_output: 8192
    }
  },
  {
    id: 'together',
    label: 'Together AI',
    protocol: BYOK_PROTOCOLS.OPENAI_COMPAT,
    defaultBaseUrl: 'https://api.together.xyz/v1',
    requiresBaseUrl: false,
    allowCustomBaseUrl: false,
    supportsModelList: true,
    defaultCapabilities: {
      chat: true,
      streaming: true,
      tools: true,
      vision: false,
      reasoning: true,
      structured_output: true,
      max_context: 128000,
      max_output: 8192
    }
  },
  {
    id: 'mistral',
    label: 'Mistral AI',
    protocol: BYOK_PROTOCOLS.OPENAI_COMPAT,
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    requiresBaseUrl: false,
    allowCustomBaseUrl: false,
    supportsModelList: true,
    defaultCapabilities: {
      chat: true,
      streaming: true,
      tools: true,
      vision: false,
      reasoning: false,
      structured_output: true,
      max_context: 128000,
      max_output: 8192
    }
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    protocol: BYOK_PROTOCOLS.OPENAI_COMPAT,
    defaultBaseUrl: 'https://api.cerebras.ai/v1',
    requiresBaseUrl: false,
    allowCustomBaseUrl: false,
    supportsModelList: true,
    defaultCapabilities: {
      chat: true,
      streaming: true,
      tools: true,
      vision: false,
      reasoning: true,
      structured_output: true,
      max_context: 64000,
      max_output: 8192
    }
  },
  {
    id: 'fireworks',
    label: 'Fireworks AI',
    protocol: BYOK_PROTOCOLS.OPENAI_COMPAT,
    defaultBaseUrl: 'https://api.fireworks.ai/inference/v1',
    requiresBaseUrl: false,
    allowCustomBaseUrl: false,
    supportsModelList: true,
    defaultCapabilities: {
      chat: true,
      streaming: true,
      tools: true,
      vision: true,
      reasoning: true,
      structured_output: true,
      max_context: 128000,
      max_output: 16384
    }
  },
  {
    id: 'custom_openai',
    label: 'Custom OpenAI-Compatible',
    protocol: BYOK_PROTOCOLS.OPENAI_COMPAT,
    defaultBaseUrl: '',
    requiresBaseUrl: true,
    allowCustomBaseUrl: true,
    supportsModelList: true,
    defaultCapabilities: {
      chat: true,
      streaming: true,
      tools: false,
      vision: false,
      reasoning: false,
      structured_output: false,
      max_context: 32768,
      max_output: 8192
    }
  }
]);

const PROVIDER_MAP = new Map(BYOK_PROVIDER_CATALOG.map((p) => [p.id, p]));

export function getByokProviderSpec(providerId) {
  const clean = String(providerId || '').trim().toLowerCase();
  return PROVIDER_MAP.get(clean) || null;
}

export function listByokProviderMetadata() {
  return BYOK_PROVIDER_CATALOG.map((p) => ({
    id: p.id,
    label: p.label,
    protocol: p.protocol,
    defaultBaseUrl: p.defaultBaseUrl,
    requiresBaseUrl: p.requiresBaseUrl,
    allowCustomBaseUrl: p.allowCustomBaseUrl,
    supportsModelList: p.supportsModelList,
    defaultCapabilities: { ...p.defaultCapabilities }
  }));
}

/**
 * Strictly validate custom Base URL against SSRF, private IPs, metadata endpoints,
 * invalid schemes, embedded credentials, and non-HTTPS URLs in production.
 *
 * @param {unknown} rawUrl
 * @param {{ requireHttps?: boolean; allowHttpLocalhostDev?: boolean }} [options]
 * @returns {{ ok: boolean; url: string; hostname: string; reason: string }}
 */
export function validateCustomBaseUrl(rawUrl, options = {}) {
  const cleanInput = String(rawUrl || '').trim();
  if (!cleanInput) {
    return { ok: false, url: '', hostname: '', reason: 'Base URL wajib diisi untuk provider ini.' };
  }

  let parsed;
  try {
    parsed = new URL(cleanInput);
  } catch {
    return { ok: false, url: '', hostname: '', reason: 'Format Base URL tidak valid. Gunakan URL lengkap seperti https://api.example.com/v1.' };
  }

  const protocol = String(parsed.protocol || '').toLowerCase();
  if (protocol !== 'https:' && protocol !== 'http:') {
    return { ok: false, url: '', hostname: '', reason: `Protokol ${protocol} tidak diizinkan. Gunakan HTTPS.` };
  }

  const requireHttps = options.requireHttps !== false;
  if (requireHttps && protocol !== 'https:') {
    return { ok: false, url: '', hostname: '', reason: 'Base URL kustom wajib menggunakan protokol HTTPS yang aman.' };
  }

  const publicCheck = validatePublicFetchUrl(cleanInput);
  if (!publicCheck.ok) {
    return { ok: false, url: '', hostname: publicCheck.hostname, reason: publicCheck.reason };
  }

  // Strip trailing endpoint suffixes if user pasted full /chat/completions or /messages path
  const normalizedUrl = parsed.toString()
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/messages$/i, '');

  return {
    ok: true,
    url: normalizedUrl,
    hostname: publicCheck.hostname,
    reason: ''
  };
}

/**
 * Resolve effective Base URL for a provider, enforcing SSRF guard on custom URLs.
 * @param {string} providerId
 * @param {string} [customBaseUrl]
 * @param {{ requireHttps?: boolean }} [options]
 */
export function resolveByokBaseUrl(providerId, customBaseUrl = '', options = {}) {
  const spec = getByokProviderSpec(providerId);
  if (!spec) {
    return { ok: false, url: '', reason: `Provider "${providerId}" tidak dikenal.` };
  }

  const trimmedCustom = String(customBaseUrl || '').trim();
  if (spec.requiresBaseUrl && !trimmedCustom) {
    return { ok: false, url: '', reason: `Base URL wajib diisi untuk provider ${spec.label}.` };
  }

  if (trimmedCustom && spec.allowCustomBaseUrl) {
    return validateCustomBaseUrl(trimmedCustom, options);
  }

  return {
    ok: true,
    url: spec.defaultBaseUrl,
    hostname: new URL(spec.defaultBaseUrl).hostname,
    reason: ''
  };
}

function modelRequiresNoTemperature(modelId = '') {
  return /^(?:openai\/)?(?:o1|o3|o4|gpt-5)(?:[-_/]|$)/i.test(String(modelId || '').trim());
}

/**
 * Infer capability flags for a provider + model ID.
 * Accurately maps native tool calling, structured output, reasoning, vision, context/output windows,
 * and agentic execution strategy while remaining conservative for unknown custom endpoints.
 * @param {string} providerId
 * @param {string} [modelId='']
 * @param {Partial<Record<string, any>> | null} [overrides=null]
 */
export function resolveByokCapabilities(providerId, modelId = '', overrides = null) {
  const spec = getByokProviderSpec(providerId);
  const base = spec
    ? { ...spec.defaultCapabilities }
    : {
        chat: true,
        streaming: true,
        tools: false,
        vision: false,
        reasoning: false,
        structured_output: false,
        max_context: 32768,
        max_output: 8192
      };

  const cleanProvider = String(providerId || '').trim().toLowerCase();
  const lowerModel = String(modelId || '').trim().toLowerCase();

  if (lowerModel) {
    // Vision inference
    if (/(vision|gpt-4o|gpt-4\.1|gpt-4-turbo|gpt-5|claude-3|claude-4|claude-sonnet-4|claude-opus-4|claude-haiku-4|gemini|kimi|qwen.*vl|pixtral|llava|multimodal)/i.test(lowerModel)) {
      base.vision = true;
    } else if (/deepseek-r1|deepseek-reasoner|deepseek-chat|deepseek-v3|mixtral|llama-3\.3|qwen2\.5-coder|codestral/i.test(lowerModel)) {
      base.vision = false;
    }

    // Reasoning inference
    if (/(o1|o3|o4|gpt-5|reason|thinking|r1|kimi-k2|kimi-k3|nemotron|claude-3-7|claude-4|claude-sonnet-4|claude-opus-4|gemini-2\.5|gemini-3|qwen3|qwq)/i.test(lowerModel)) {
      base.reasoning = true;
    }

    // Known families without native tool calling or JSON mode (even on OpenAI/DeepSeek)
    if (/(^|\/)(o1-mini|o1-preview|deepseek-r1|deepseek-reasoner)($|[:\-])/i.test(lowerModel)) {
      base.tools = false;
      base.structured_output = false;
    } else if (
      cleanProvider === 'custom_openai' &&
      /(gpt-4o|gpt-4\.1|gpt-5|o3|o4|claude-3-5|claude-3-7|claude-4|claude-sonnet-4|claude-opus-4|gemini-2|gemini-3|deepseek-chat|deepseek-v3|kimi-k|qwen3|qwen2\.5|llama-3\.3|mistral-large|codestral)/i.test(lowerModel)
    ) {
      base.tools = true;
      base.structured_output = true;
    }

    // Output & context token budgets for strong coding models
    if (/(claude-3-7|claude-4|claude-sonnet-4|claude-opus-4|gpt-4\.1|gpt-5|o3|o4|gemini-2\.5|gemini-3|kimi-k3|deepseek-r1|deepseek-reasoner)/i.test(lowerModel)) {
      base.max_output = Math.max(Number(base.max_output || 8192), 16384);
    } else if (/(gpt-4o|deepseek-chat|deepseek-v3|qwen3|qwen2\.5-coder|codestral|mistral-large|kimi-k2)/i.test(lowerModel)) {
      base.max_output = Math.max(Number(base.max_output || 8192), 8192);
    }

    if (/(gemini-1\.5|gemini-2|gemini-3)/i.test(lowerModel)) {
      base.max_context = Math.max(Number(base.max_context || 128000), 1000000);
    } else if (/(claude-3|claude-4|claude-sonnet-4|claude-opus-4)/i.test(lowerModel)) {
      base.max_context = Math.max(Number(base.max_context || 128000), 200000);
    }
  }

  if (overrides && typeof overrides === 'object') {
    for (const key of ['chat', 'streaming', 'tools', 'vision', 'reasoning', 'structured_output']) {
      if (typeof overrides[key] === 'boolean') base[key] = overrides[key];
    }
    if (Number.isFinite(Number(overrides.max_context)) && Number(overrides.max_context) > 0) {
      base.max_context = Math.floor(Number(overrides.max_context));
    }
    if (Number.isFinite(Number(overrides.max_output)) && Number(overrides.max_output) > 0) {
      base.max_output = Math.floor(Number(overrides.max_output));
    }
  }

  base.capability_version = 2;
  base.agentic_mode = base.tools
    ? 'native_tools'
    : (base.structured_output ? 'structured_json' : 'prompt_structured');

  if (!base.tools && !base.structured_output) {
    base.capability_summary = 'Chat + Coding Agent aktif via Structured Prompt Fallback (model ini belum mengaktifkan native tools/JSON mode).';
  } else if (!base.tools) {
    base.capability_summary = 'Chat + Coding Agent aktif via Structured JSON mode (tanpa native function calling).';
  } else {
    base.capability_summary = 'Dukungan penuh: Tool Calling, Multi-file Project Creation, Agentic Coding, & Workspace Preview.';
  }

  return base;
}

/**
 * Perform outbound fetch safely with timeout and SSRF redirect protection
 * (never redirects to private hosts or forwards API key cross-origin).
 */
async function safeByokFetch(targetUrl, init = {}, { timeoutMs = 20000, apiKeyToRedact = '', signal = undefined, requireHttps = true } = {}) {
  const initialCheck = validateCustomBaseUrl(targetUrl, { requireHttps });
  if (!initialCheck.ok) {
    return {
      ok: false,
      networkError: true,
      status: 400,
      errorMessage: initialCheck.reason
    };
  }

  const ac = new AbortController();
  let callerAborted = false;
  const onParentAbort = () => {
    callerAborted = true;
    ac.abort();
  };
  if (signal) {
    if (signal.aborted) {
      return { ok: false, aborted: true, status: 499, errorMessage: 'Permintaan dibatalkan oleh pengguna.' };
    }
    signal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => ac.abort(), Math.max(3000, Number(timeoutMs) || 30000));

  try {
    const res = await fetch(targetUrl, {
      ...init,
      redirect: 'manual',
      signal: ac.signal
    });
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);

    if (res.status >= 300 && res.status < 400) {
      try {
        await res.body?.cancel?.();
      } catch {}
      return {
        ok: false,
        networkError: true,
        status: 502,
        errorMessage: 'Provider melakukan redirect tidak terduga; permintaan dihentikan demi keamanan API key.'
      };
    }
    return { ok: true, response: res };
  } catch (err) {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);
    if (callerAborted || signal?.aborted) {
      return { ok: false, aborted: true, status: 499, errorMessage: 'Permintaan dibatalkan oleh pengguna.' };
    }
    const safeMsg = redactByokSecrets(err?.message || 'Koneksi gagal.', apiKeyToRedact);
    const isTimeout = /abort|timeout/i.test(safeMsg);
    return {
      ok: false,
      networkError: true,
      timedOut: isTimeout,
      status: isTimeout ? 504 : 502,
      errorMessage: isTimeout
        ? 'Koneksi ke provider AI timeout.'
        : `Provider tidak dapat dihubungi (${safeMsg.slice(0, 140)}).`
    };
  }
}

function classifyByokHttpFailure(status, rawBody, providerLabel, modelId, apiKeyToRedact = '') {
  let errMsg = '';
  let errCode = '';
  try {
    const parsed = JSON.parse(String(rawBody || ''));
    errMsg = String(parsed?.error?.message || parsed?.message || parsed?.detail || '');
    errCode = String(parsed?.error?.code || parsed?.error?.type || parsed?.status || '');
  } catch {
    errMsg = String(rawBody || '').slice(0, 220);
  }
  const safeDetail = redactByokSecrets(errMsg, apiKeyToRedact);
  const combined = `${errCode} ${safeDetail}`;

  if (status === 401 || status === 403 || /invalid api key|incorrect api key|authentication|unauthorized|api_key_invalid|permission_denied|invalid_api_key|invalid x-api-key/i.test(combined)) {
    return {
      testStatus: BYOK_TEST_STATUS.INVALID_API_KEY,
      errorCategory: 'auth',
      httpStatus: status,
      message: `${BYOK_STATUS_LABELS.invalid_api_key} untuk ${providerLabel}.${safeDetail ? ` (${safeDetail.slice(0, 140)})` : ''}`
    };
  }
  if (status === 404 || /model.*not found|does not exist|unknown model|not_found_error|model_not_found|unsupported model|not supported for generateContent/i.test(combined)) {
    return {
      testStatus: BYOK_TEST_STATUS.MODEL_UNAVAILABLE,
      errorCategory: 'not_found',
      httpStatus: status,
      message: `${BYOK_STATUS_LABELS.model_unavailable}: "${modelId || '-'}" pada ${providerLabel}.${safeDetail ? ` (${safeDetail.slice(0, 140)})` : ''}`
    };
  }
  if (status === 429 || /rate limit|quota|credit|insufficient_quota|too many requests/i.test(combined)) {
    return {
      testStatus: BYOK_TEST_STATUS.CONNECTED,
      errorCategory: 'rate_limit',
      httpStatus: 429,
      message: `API key ${providerLabel} valid, namun kuota/rate limit sedang penuh (${safeDetail.slice(0, 140) || '429'}).`
    };
  }
  if (status === 400 || status === 422) {
    return {
      testStatus: /model/i.test(combined) ? BYOK_TEST_STATUS.MODEL_UNAVAILABLE : BYOK_TEST_STATUS.UNREACHABLE,
      errorCategory: 'bad_request',
      httpStatus: status,
      message: `Request ditolak ${providerLabel} (${status}): ${safeDetail.slice(0, 160) || 'Parameter atau model tidak kompatibel.'}`
    };
  }
  return {
    testStatus: BYOK_TEST_STATUS.UNREACHABLE,
    errorCategory: 'server_error',
    httpStatus: status >= 500 ? 502 : (status || 502),
    message: `${BYOK_STATUS_LABELS.unreachable} (HTTP ${status || 'network'}): ${safeDetail.slice(0, 140) || 'Gagal menghubungi endpoint.'}`
  };
}

/**
 * Fetch real model catalog from provider endpoint (`/models`).
 * Never invents or hardcodes fake model responses if endpoint fails or doesn't expose /models.
 *
 * @param {object} params
 * @param {string} params.providerId
 * @param {string} params.apiKey
 * @param {string} [params.baseUrl]
 * @param {boolean} [params.requireHttps=true]
 */
export async function fetchByokProviderModels({
  providerId,
  apiKey,
  baseUrl = '',
  requireHttps = true
} = {}) {
  const spec = getByokProviderSpec(providerId);
  if (!spec) {
    return {
      ok: false,
      status: 400,
      testStatus: BYOK_TEST_STATUS.NOT_CONFIGURED,
      error: `Provider "${providerId}" tidak dikenal.`,
      models: [],
      supportsManualModel: true
    };
  }
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    return {
      ok: false,
      status: 400,
      testStatus: BYOK_TEST_STATUS.NOT_CONFIGURED,
      error: 'Masukkan API key terlebih dahulu untuk mengambil daftar model.',
      models: [],
      supportsManualModel: true
    };
  }
  const baseRes = resolveByokBaseUrl(providerId, baseUrl, { requireHttps });
  if (!baseRes.ok) {
    return {
      ok: false,
      status: 400,
      testStatus: BYOK_TEST_STATUS.UNREACHABLE,
      error: baseRes.reason,
      models: [],
      supportsManualModel: true
    };
  }

  let targetUrl = `${baseRes.url}/models`;
  const headers = { Accept: 'application/json' };
  if (spec.protocol === BYOK_PROTOCOLS.GEMINI_NATIVE) {
    headers['x-goog-api-key'] = cleanKey;
    targetUrl = `${baseRes.url}/models?pageSize=100`;
  } else if (spec.protocol === BYOK_PROTOCOLS.ANTHROPIC_MESSAGES) {
    headers['x-api-key'] = cleanKey;
    headers['anthropic-version'] = '2023-06-01';
  } else {
    headers.Authorization = `Bearer ${cleanKey}`;
  }

  const fetched = await safeByokFetch(targetUrl, { method: 'GET', headers }, {
    timeoutMs: 12000,
    apiKeyToRedact: cleanKey,
    requireHttps
  });
  if (!fetched.ok) {
    return {
      ok: false,
      status: fetched.status || 502,
      testStatus: BYOK_TEST_STATUS.UNREACHABLE,
      error: fetched.errorMessage,
      models: [],
      supportsManualModel: true
    };
  }

  const res = fetched.response;
  if (!res.ok) {
    const rawErr = await res.text().catch(() => '');
    const classified = classifyByokHttpFailure(res.status, rawErr, spec.label, '', cleanKey);
    return {
      ok: false,
      status: classified.httpStatus,
      testStatus: classified.testStatus,
      error: classified.message,
      models: [],
      supportsManualModel: true
    };
  }

  const data = await res.json().catch(() => null);
  if (!data || typeof data !== 'object') {
    return {
      ok: false,
      status: 502,
      testStatus: BYOK_TEST_STATUS.UNREACHABLE,
      error: 'Respons daftar model dari provider tidak valid (bukan JSON). Isi Model ID secara manual.',
      models: [],
      supportsManualModel: true
    };
  }

  let models = [];
  if (spec.protocol === BYOK_PROTOCOLS.GEMINI_NATIVE && Array.isArray(data.models)) {
    models = data.models
      .filter((m) => {
        const methods = Array.isArray(m?.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
        return methods.length === 0 || methods.includes('generateContent');
      })
      .map((m) => {
        const id = String(m?.name || '').replace(/^models\//, '').trim();
        return {
          id,
          name: String(m?.displayName || id),
          contextLength: Number(m?.inputTokenLimit || 0) || undefined
        };
      })
      .filter((m) => m.id);
  } else if (Array.isArray(data.data)) {
    models = data.data
      .map((m) => ({
        id: String(m?.id || '').trim(),
        name: String(m?.name || m?.display_name || m?.id || '').trim(),
        contextLength: Number(m?.context_length || m?.max_context_length || 0) || undefined
      }))
      .filter((m) => m.id);
  } else if (Array.isArray(data.models)) {
    models = data.models
      .map((m) => ({
        id: String(m?.id || m?.name || '').trim(),
        name: String(m?.display_name || m?.name || m?.id || '').trim()
      }))
      .filter((m) => m.id);
  }

  models.sort((a, b) => a.id.localeCompare(b.id));

  return {
    ok: true,
    status: 200,
    testStatus: BYOK_TEST_STATUS.CONNECTED,
    providerId: spec.id,
    models,
    supportsManualModel: true
  };
}

/**
 * Perform a real lightweight API call against the selected provider + model + key
 * to verify credentials, base URL reachability, and model availability.
 *
 * @param {object} [params]
 * @param {string} [params.providerId]
 * @param {string} [params.apiKey]
 * @param {string} [params.modelId]
 * @param {string} [params.baseUrl='']
 * @param {boolean} [params.requireHttps=true]
 */
export async function testByokProviderConnection({
  providerId,
  apiKey,
  modelId,
  baseUrl = '',
  requireHttps = true
} = {}) {
  const spec = getByokProviderSpec(providerId);
  if (!spec) {
    return {
      ok: false,
      status: 400,
      testStatus: BYOK_TEST_STATUS.NOT_CONFIGURED,
      statusLabel: BYOK_STATUS_LABELS.not_configured,
      message: `Provider "${providerId}" tidak dikenal.`
    };
  }
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    return {
      ok: false,
      status: 400,
      testStatus: BYOK_TEST_STATUS.NOT_CONFIGURED,
      statusLabel: BYOK_STATUS_LABELS.not_configured,
      message: 'API key wajib diisi sebelum menguji koneksi.'
    };
  }
  const cleanModel = String(modelId || '').trim();
  if (!cleanModel) {
    return {
      ok: false,
      status: 400,
      testStatus: BYOK_TEST_STATUS.MODEL_UNAVAILABLE,
      statusLabel: BYOK_STATUS_LABELS.model_unavailable,
      message: 'Model ID wajib diisi atau dipilih dari daftar model.'
    };
  }

  const baseRes = resolveByokBaseUrl(providerId, baseUrl, { requireHttps });
  if (!baseRes.ok) {
    return {
      ok: false,
      status: 400,
      testStatus: BYOK_TEST_STATUS.UNREACHABLE,
      statusLabel: BYOK_STATUS_LABELS.unreachable,
      message: baseRes.reason
    };
  }

  const start = Date.now();
  const res = await invokeByokRawCompletion({
    providerId: spec.id,
    apiKey: cleanKey,
    modelId: cleanModel,
    baseUrl: baseRes.url,
    systemPrompt: 'Connection check. Reply with OK.',
    messages: [{ role: 'user', content: 'OK' }],
    stream: false,
    maxTokens: 12,
    temperature: 0,
    timeoutMs: 15000,
    requireHttps
  });
  const latencyMs = Date.now() - start;

  if (!res.ok) {
    return {
      ok: false,
      status: res.httpStatus || res.status || 502,
      testStatus: res.testStatus || BYOK_TEST_STATUS.UNREACHABLE,
      statusLabel: BYOK_STATUS_LABELS[res.testStatus] || BYOK_STATUS_LABELS.unreachable,
      message: res.friendlyError,
      latencyMs
    };
  }

  // Drain non-streaming JSON cleanly to verify valid response body
  const rawBody = await res.response.text().catch(() => '');
  let parsedOk = false;
  try {
    const json = JSON.parse(rawBody);
    if (spec.protocol === BYOK_PROTOCOLS.GEMINI_NATIVE) {
      parsedOk = Array.isArray(json?.candidates);
    } else if (spec.protocol === BYOK_PROTOCOLS.ANTHROPIC_MESSAGES) {
      parsedOk = json?.type === 'message' || Array.isArray(json?.content);
    } else {
      parsedOk = Array.isArray(json?.choices);
    }
  } catch {
    parsedOk = false;
  }

  if (!parsedOk) {
    return {
      ok: false,
      status: 502,
      testStatus: BYOK_TEST_STATUS.UNREACHABLE,
      statusLabel: BYOK_STATUS_LABELS.unreachable,
      message: `Endpoint ${spec.label} merespons HTTP 200 tetapi format bukan respons AI yang valid.`,
      latencyMs
    };
  }

  return {
    ok: true,
    status: 200,
    testStatus: BYOK_TEST_STATUS.CONNECTED,
    statusLabel: BYOK_STATUS_LABELS.connected,
    message: `${BYOK_STATUS_LABELS.connected} (${spec.label} · ${cleanModel}, ${latencyMs}ms).`,
    latencyMs,
    capabilities: resolveByokCapabilities(spec.id, cleanModel)
  };
}

function sanitizeSchemaForGemini(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return { type: 'OBJECT', properties: {} };
  const clone = {};
  if (typeof schema.type === 'string') {
    clone.type = schema.type.toUpperCase();
  }
  if (typeof schema.description === 'string') clone.description = schema.description;
  if (Array.isArray(schema.enum)) clone.enum = schema.enum;
  if (Array.isArray(schema.required)) clone.required = schema.required;
  if (schema.items && typeof schema.items === 'object') {
    clone.items = sanitizeSchemaForGemini(schema.items);
  }
  if (schema.properties && typeof schema.properties === 'object') {
    clone.properties = {};
    for (const [k, v] of Object.entries(schema.properties)) {
      clone.properties[k] = sanitizeSchemaForGemini(v);
    }
  }
  return clone;
}

export function convertOpenAIToolsToGemini(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return undefined;
  const decls = [];
  for (const t of tools) {
    const fn = t?.function || t;
    const name = String(fn?.name || '').trim();
    if (!name) continue;
    decls.push({
      name,
      description: String(fn?.description || ''),
      ...(fn?.parameters ? { parameters: sanitizeSchemaForGemini(fn.parameters) } : {})
    });
  }
  return decls.length > 0 ? [{ functionDeclarations: decls }] : undefined;
}

export function convertOpenAIToolsToAnthropic(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return undefined;
  const out = [];
  for (const t of tools) {
    const fn = t?.function || t;
    const name = String(fn?.name || '').trim();
    if (!name) continue;
    out.push({
      name,
      description: String(fn?.description || ''),
      input_schema: fn?.parameters && typeof fn.parameters === 'object'
        ? fn.parameters
        : { type: 'object', properties: {} }
    });
  }
  return out.length > 0 ? out : undefined;
}

function safeParseToolArgsObject(rawArgs) {
  if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) return rawArgs;
  try {
    const parsed = JSON.parse(String(rawArgs || '{}'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Normalize generic conversation messages (including assistant tool_calls & tool responses)
 * for Anthropic / Gemini / OpenAI-compat while respecting capability boundaries
 * (no images sent if `!capabilities.vision`).
 */
export function adaptMessagesForByokProtocol({
  protocol,
  systemPrompt = '',
  historyMessages = [],
  mediaParts = [],
  capabilities = {}
} = {}) {
  const allowVision = Boolean(capabilities?.vision);
  const imageMedia = allowVision && Array.isArray(mediaParts)
    ? mediaParts.filter((m) => m && m.mediaKind === 'image' && m.dataBase64 && m.mimeType)
    : [];

  if (protocol === BYOK_PROTOCOLS.GEMINI_NATIVE) {
    const contents = [];
    for (let i = 0; i < historyMessages.length; i += 1) {
      const m = historyMessages[i];
      if (!m) continue;
      const rawRole = String(m.role || '').toLowerCase();

      if (rawRole === 'tool') {
        let parsedResp = null;
        try {
          parsedResp = typeof m.content === 'string' ? JSON.parse(m.content) : m.content;
        } catch {
          parsedResp = { result: String(m.content || '') };
        }
        const fnPart = {
          functionResponse: {
            name: String(m.name || 'tool_result'),
            response: (parsedResp && typeof parsedResp === 'object' && !Array.isArray(parsedResp))
              ? parsedResp
              : { result: parsedResp ?? '' }
          }
        };
        const prev = contents[contents.length - 1];
        if (prev && prev.role === 'user' && Array.isArray(prev.parts) && prev.parts.some((p) => p.functionResponse)) {
          prev.parts.push(fnPart);
        } else {
          contents.push({ role: 'user', parts: [fnPart] });
        }
        continue;
      }

      const role = (rawRole === 'assistant' || rawRole === 'model') ? 'model' : 'user';
      const text = typeof m.content === 'string'
        ? m.content
        : (Array.isArray(m.parts) ? m.parts.map((p) => p?.text || '').join('\n') : String(m.content || ''));
      const parts = [];
      const isLastUser = role === 'user' && i === historyMessages.length - 1;
      if (isLastUser && imageMedia.length > 0) {
        for (const img of imageMedia) {
          parts.push({ inlineData: { mimeType: img.mimeType, data: img.dataBase64 } });
        }
      }
      if (text) {
        parts.push({ text });
      }
      if (role === 'model' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
        for (const tc of m.tool_calls) {
          const fnName = String(tc?.function?.name || tc?.name || '').trim();
          if (!fnName) continue;
          parts.push({
            functionCall: {
              name: fnName,
              args: safeParseToolArgsObject(tc?.function?.arguments ?? tc?.args)
            }
          });
        }
      }
      if (parts.length === 0) parts.push({ text: ' ' });
      contents.push({ role, parts });
    }
    return { systemInstruction: systemPrompt, contents };
  }

  if (protocol === BYOK_PROTOCOLS.ANTHROPIC_MESSAGES) {
    const messages = [];
    const pushAnthropicMsg = (role, contentBlocksOrStr) => {
      const blocks = Array.isArray(contentBlocksOrStr)
        ? contentBlocksOrStr
        : [{ type: 'text', text: String(contentBlocksOrStr || ' ') }];
      const prev = messages[messages.length - 1];
      if (prev && prev.role === role) {
        const prevBlocks = Array.isArray(prev.content)
          ? prev.content
          : [{ type: 'text', text: String(prev.content || '') }];
        prev.content = prevBlocks.concat(blocks);
      } else {
        messages.push({ role, content: Array.isArray(contentBlocksOrStr) ? blocks : String(contentBlocksOrStr || ' ') });
      }
    };

    for (let i = 0; i < historyMessages.length; i += 1) {
      const m = historyMessages[i];
      if (!m) continue;
      const rawRole = String(m.role || '').toLowerCase();

      if (rawRole === 'tool') {
        const resultText = typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '');
        pushAnthropicMsg('user', [{
          type: 'tool_result',
          tool_use_id: String(m.tool_call_id || `tool_${i}`),
          content: resultText || '{}'
        }]);
        continue;
      }

      const role = (rawRole === 'assistant' || rawRole === 'model') ? 'assistant' : 'user';
      const text = typeof m.content === 'string'
        ? m.content
        : (Array.isArray(m.parts) ? m.parts.map((p) => p?.text || '').join('\n') : String(m.content || ''));
      const isLastUser = role === 'user' && i === historyMessages.length - 1;

      if (role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
        const blocks = [];
        if (text) blocks.push({ type: 'text', text });
        for (let tIdx = 0; tIdx < m.tool_calls.length; tIdx += 1) {
          const tc = m.tool_calls[tIdx];
          const fnName = String(tc?.function?.name || tc?.name || '').trim();
          if (!fnName) continue;
          blocks.push({
            type: 'tool_use',
            id: String(tc?.id || `toolu_${i}_${tIdx}`),
            name: fnName,
            input: safeParseToolArgsObject(tc?.function?.arguments)
          });
        }
        pushAnthropicMsg('assistant', blocks.length > 0 ? blocks : text || ' ');
        continue;
      }

      if (isLastUser && imageMedia.length > 0) {
        const blocks = imageMedia.map((img) => ({
          type: 'image',
          source: {
            type: 'base64',
            media_type: img.mimeType,
            data: img.dataBase64
          }
        }));
        blocks.push({ type: 'text', text: text || 'Analyze the attached image(s) using the active response language.' });
        pushAnthropicMsg(role, blocks);
      } else {
        pushAnthropicMsg(role, text || ' ');
      }
    }
    return { system: systemPrompt, messages };
  }

  // Default: OpenAI-compatible
  const messages = [];
  if (systemPrompt && String(systemPrompt).trim()) {
    messages.push({ role: 'system', content: String(systemPrompt) });
  }
  for (let i = 0; i < historyMessages.length; i += 1) {
    const m = historyMessages[i];
    if (!m) continue;
    const rawRole = String(m.role || '').toLowerCase();
    const role = rawRole === 'model' ? 'assistant' : (rawRole === 'assistant' || rawRole === 'system' || rawRole === 'tool' ? rawRole : 'user');
    const text = typeof m.content === 'string'
      ? m.content
      : (Array.isArray(m.parts) ? m.parts.map((p) => p?.text || '').join('\n') : String(m.content || ''));
    const isLastUser = role === 'user' && i === historyMessages.length - 1;

    if (role === 'tool') {
      messages.push({
        role: 'tool',
        tool_call_id: String(m.tool_call_id || `call_${i}`),
        ...(m.name ? { name: String(m.name) } : {}),
        content: text || '{}'
      });
    } else if (role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
      messages.push({
        role: 'assistant',
        content: text || null,
        tool_calls: m.tool_calls
      });
    } else if (isLastUser && imageMedia.length > 0) {
      const parts = [{ type: 'text', text: text || 'Analyze the attached image(s) using the active response language.' }];
      for (const img of imageMedia) {
        parts.push({
          type: 'image_url',
          image_url: { url: `data:${img.mimeType};base64,${img.dataBase64}` }
        });
      }
      messages.push({ role: 'user', content: parts });
    } else {
      messages.push({ role, content: text });
    }
  }
  return { messages };
}

function buildByokRequestPayload({
  spec,
  cleanModel,
  baseUrl,
  cleanKey,
  effectiveSystemPrompt,
  messages,
  mediaParts,
  capabilities,
  stream,
  maxTokens,
  temperature,
  tools,
  responseFormat,
  stripResponseFormat = false,
  stripTools = false,
  stripTemperature = false,
  useMaxCompletionTokens = false
}) {
  let endpoint = '';
  const headers = { 'Content-Type': 'application/json' };
  let payload = {};
  const allowStructured = Boolean(responseFormat && typeof responseFormat === 'object' && capabilities.structured_output && !stripResponseFormat);
  const allowTools = Boolean(capabilities.tools && Array.isArray(tools) && tools.length > 0 && !stripTools);
  const noTemp = stripTemperature || modelRequiresNoTemperature(cleanModel);
  const hasTemp = !noTemp && Number.isFinite(Number(temperature));
  const resolvedMaxTokens = Number.isFinite(Number(maxTokens)) && Number(maxTokens) > 0
    ? Math.floor(Number(maxTokens))
    : undefined;

  if (spec.protocol === BYOK_PROTOCOLS.GEMINI_NATIVE) {
    const adapted = adaptMessagesForByokProtocol({
      protocol: spec.protocol,
      systemPrompt: effectiveSystemPrompt,
      historyMessages: messages,
      mediaParts,
      capabilities
    });
    const encodedModel = encodeURIComponent(cleanModel);
    endpoint = stream
      ? `${baseUrl}/models/${encodedModel}:streamGenerateContent?alt=sse`
      : `${baseUrl}/models/${encodedModel}:generateContent`;
    headers['x-goog-api-key'] = cleanKey;
    const geminiTools = allowTools ? convertOpenAIToolsToGemini(tools) : undefined;
    payload = {
      ...(adapted.systemInstruction ? { systemInstruction: { parts: [{ text: adapted.systemInstruction }] } } : {}),
      contents: adapted.contents,
      ...(geminiTools ? { tools: geminiTools } : {}),
      generationConfig: {
        ...(hasTemp ? { temperature: Number(temperature) } : {}),
        ...(resolvedMaxTokens ? { maxOutputTokens: resolvedMaxTokens } : {}),
        ...(allowStructured ? { responseMimeType: 'application/json' } : {})
      }
    };
  } else if (spec.protocol === BYOK_PROTOCOLS.ANTHROPIC_MESSAGES) {
    const adapted = adaptMessagesForByokProtocol({
      protocol: spec.protocol,
      systemPrompt: effectiveSystemPrompt,
      historyMessages: messages,
      mediaParts,
      capabilities
    });
    endpoint = `${baseUrl}/messages`;
    headers['x-api-key'] = cleanKey;
    headers['anthropic-version'] = '2023-06-01';
    headers['Accept'] = stream ? 'text/event-stream' : 'application/json';
    const anthropicTools = allowTools ? convertOpenAIToolsToAnthropic(tools) : undefined;
    payload = {
      model: cleanModel,
      max_tokens: resolvedMaxTokens || capabilities.max_output || 8192,
      ...(adapted.system ? { system: adapted.system } : {}),
      messages: adapted.messages,
      stream: Boolean(stream),
      ...(anthropicTools ? { tools: anthropicTools } : {}),
      ...(hasTemp ? { temperature: Number(temperature) } : {})
    };
  } else {
    const adapted = adaptMessagesForByokProtocol({
      protocol: spec.protocol,
      systemPrompt: effectiveSystemPrompt,
      historyMessages: messages,
      mediaParts,
      capabilities
    });
    endpoint = `${baseUrl}/chat/completions`;
    headers.Authorization = `Bearer ${cleanKey}`;
    headers.Accept = stream ? 'text/event-stream' : 'application/json';
    payload = {
      model: cleanModel,
      messages: adapted.messages,
      stream: Boolean(stream),
      ...(hasTemp ? { temperature: Number(temperature) } : {}),
      ...(resolvedMaxTokens
        ? (useMaxCompletionTokens ? { max_completion_tokens: resolvedMaxTokens } : { max_tokens: resolvedMaxTokens })
        : {}),
      ...(allowStructured ? { response_format: responseFormat } : {}),
      ...(allowTools ? { tools } : {})
    };
  }

  return { endpoint, headers, payload };
}

/**
 * Execute a chat completion request against a user's BYOK configuration across
 * OpenAI-compatible, Gemini Native, or Anthropic Messages protocols.
 * Automatically performs same-model parameter-downgrade retries on HTTP 400/422
 * (e.g. dropping response_format/tools/temperature or switching max_tokens->max_completion_tokens)
 * and NEVER falls back to built-in platform providers.
 *
 * @param {object} [params]
 * @param {string} [params.providerId]
 * @param {string} [params.apiKey]
 * @param {string} [params.modelId]
 * @param {string} [params.baseUrl='']
 * @param {string} [params.systemPrompt='']
 * @param {Array<Record<string, any>>} [params.messages=[]]
 * @param {Array<Record<string, any>>} [params.mediaParts=[]]
 * @param {boolean} [params.stream=true]
 * @param {number} [params.maxTokens]
 * @param {number} [params.temperature]
 * @param {Array<Record<string, any>>} [params.tools]
 * @param {Record<string, any> | null} [params.responseFormat=null]
 * @param {Record<string, any> | null} [params.capabilityOverrides=null]
 * @param {number} [params.timeoutMs=35000]
 * @param {AbortSignal} [params.signal]
 * @param {boolean} [params.requireHttps=true]
 */
export async function invokeByokRawCompletion({
  providerId,
  apiKey,
  modelId,
  baseUrl = '',
  systemPrompt = '',
  messages = [],
  mediaParts = [],
  stream = true,
  maxTokens = undefined,
  temperature = undefined,
  tools = undefined,
  responseFormat = null,
  capabilityOverrides = null,
  timeoutMs = 35000,
  signal = undefined,
  requireHttps = true
} = {}) {
  const spec = getByokProviderSpec(providerId);
  if (!spec) {
    return {
      ok: false,
      status: 400,
      httpStatus: 400,
      testStatus: BYOK_TEST_STATUS.NOT_CONFIGURED,
      errorCategory: 'config',
      friendlyError: `Provider Custom AI "${providerId}" tidak dikenal.`
    };
  }
  const cleanKey = String(apiKey || '').trim();
  const cleanModel = String(modelId || '').trim();
  if (!cleanKey || !cleanModel) {
    return {
      ok: false,
      status: 400,
      httpStatus: 400,
      testStatus: BYOK_TEST_STATUS.NOT_CONFIGURED,
      errorCategory: 'config',
      friendlyError: 'API key atau Model ID Custom AI belum lengkap.'
    };
  }

  const baseRes = resolveByokBaseUrl(providerId, baseUrl, { requireHttps });
  if (!baseRes.ok) {
    return {
      ok: false,
      status: 400,
      httpStatus: 400,
      testStatus: BYOK_TEST_STATUS.UNREACHABLE,
      errorCategory: 'config',
      friendlyError: baseRes.reason
    };
  }

  const capabilities = resolveByokCapabilities(spec.id, cleanModel, capabilityOverrides);
  const effectiveSystemPrompt = !capabilities.vision && Array.isArray(mediaParts) && mediaParts.some((m) => m.mediaKind === 'image')
    ? `${systemPrompt}\n\n[CATATAN VISI]: Model kustom yang dipilih tidak mendukung input gambar langsung; fokus jawab berdasarkan teks pertanyaan.`
    : systemPrompt;

  const downgradeFlags = {
    stripResponseFormat: false,
    stripTools: false,
    stripTemperature: false,
    useMaxCompletionTokens: false
  };
  const downgradedParams = [];

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { endpoint, headers, payload } = buildByokRequestPayload({
      spec,
      cleanModel,
      baseUrl: baseRes.url,
      cleanKey,
      effectiveSystemPrompt,
      messages,
      mediaParts,
      capabilities,
      stream,
      maxTokens,
      temperature,
      tools,
      responseFormat,
      ...downgradeFlags
    });

    const fetched = await safeByokFetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    }, {
      timeoutMs,
      apiKeyToRedact: cleanKey,
      signal,
      requireHttps
    });

    if (!fetched.ok) {
      return {
        ok: false,
        status: fetched.status || 502,
        httpStatus: fetched.status || 502,
        rawStatus: fetched.status || 0,
        testStatus: BYOK_TEST_STATUS.UNREACHABLE,
        errorCategory: fetched.aborted ? 'aborted' : (fetched.timedOut ? 'timeout' : 'network'),
        friendlyError: fetched.errorMessage,
        protocol: spec.protocol,
        capabilities,
        downgradedParams
      };
    }

    const res = fetched.response;
    if (res.ok) {
      return {
        ok: true,
        status: res.status,
        response: res,
        providerId: spec.id,
        protocol: spec.protocol,
        modelId: cleanModel,
        capabilities,
        downgradedParams
      };
    }

    const rawErr = await res.text().catch(() => '');
    const canInspectParamDowngrade = (res.status === 400 || res.status === 422) && attempt < 2;
    let appliedDowngrade = false;
    if (canInspectParamDowngrade) {
      const lowerErr = rawErr.toLowerCase();
      if (!downgradeFlags.stripResponseFormat && payload.response_format && /(response_format|json_object|json_schema|structured)/i.test(lowerErr)) {
        downgradeFlags.stripResponseFormat = true;
        downgradedParams.push('response_format');
        appliedDowngrade = true;
      }
      if (!downgradeFlags.stripResponseFormat && payload.generationConfig?.responseMimeType && /(responsemimetype|response_mime_type|json)/i.test(lowerErr)) {
        downgradeFlags.stripResponseFormat = true;
        downgradedParams.push('responseMimeType');
        appliedDowngrade = true;
      }
      if (!downgradeFlags.stripTools && (payload.tools || payload.functionDeclarations) && /(tool|function_call|functiondeclarations|tools is not supported)/i.test(lowerErr)) {
        downgradeFlags.stripTools = true;
        downgradedParams.push('tools');
        appliedDowngrade = true;
      }
      if (!downgradeFlags.useMaxCompletionTokens && spec.protocol === BYOK_PROTOCOLS.OPENAI_COMPAT && payload.max_tokens && /max_completion_tokens/i.test(lowerErr)) {
        downgradeFlags.useMaxCompletionTokens = true;
        downgradedParams.push('max_completion_tokens');
        appliedDowngrade = true;
      }
      if (!downgradeFlags.stripTemperature && /(temperature|unsupported value.*temperature|only the default.*temperature)/i.test(lowerErr)) {
        downgradeFlags.stripTemperature = true;
        downgradedParams.push('temperature');
        appliedDowngrade = true;
      }
    }

    if (appliedDowngrade) {
      continue;
    }

    const classified = classifyByokHttpFailure(res.status, rawErr, spec.label, cleanModel, cleanKey);
    return {
      ok: false,
      status: classified.httpStatus,
      httpStatus: classified.httpStatus,
      rawStatus: res.status,
      testStatus: classified.testStatus,
      errorCategory: classified.errorCategory,
      friendlyError: classified.message,
      protocol: spec.protocol,
      capabilities,
      downgradedParams
    };
  }

  return {
    ok: false,
    status: 400,
    httpStatus: 400,
    testStatus: BYOK_TEST_STATUS.UNREACHABLE,
    errorCategory: 'bad_request',
    friendlyError: `Request ke ${spec.label} (${cleanModel}) ditolak setelah penyesuaian parameter.`,
    protocol: spec.protocol,
    capabilities,
    downgradedParams
  };
}

/**
 * Parse a single parsed JSON SSE event from OpenAI-compat, Gemini Native, or Anthropic Messages
 * into normalized text/reasoning/toolCalls/finishReason/usage.
 */
export function normalizeByokStreamJsonEvent(protocol, parsedJson) {
  if (!parsedJson || typeof parsedJson !== 'object') {
    return { text: '', reasoning: '', toolCalls: [], finishReason: '', usage: null, errorMessage: '' };
  }
  if (parsedJson.error?.message) {
    return { text: '', reasoning: '', toolCalls: [], finishReason: 'error', usage: null, errorMessage: String(parsedJson.error.message) };
  }

  if (protocol === BYOK_PROTOCOLS.GEMINI_NATIVE) {
    const parts = parsedJson.candidates?.[0]?.content?.parts;
    let text = '';
    let reasoning = '';
    const toolCalls = [];
    if (Array.isArray(parts)) {
      let fcIdx = 0;
      for (const p of parts) {
        if (!p || typeof p !== 'object') continue;
        if (typeof p.text === 'string') {
          if (p.thought) reasoning += p.text;
          else text += p.text;
        }
        if (p.functionCall && p.functionCall.name) {
          toolCalls.push({
            index: fcIdx++,
            id: `call_gemini_${fcIdx}_${String(p.functionCall.name)}`,
            type: 'function',
            function: {
              name: String(p.functionCall.name),
              arguments: JSON.stringify(p.functionCall.args || {})
            }
          });
        }
      }
    }
    return {
      text,
      reasoning,
      toolCalls,
      finishReason: String(parsedJson.candidates?.[0]?.finishReason || (toolCalls.length ? 'tool_calls' : '')),
      usage: parsedJson.usageMetadata || null,
      errorMessage: ''
    };
  }

  if (protocol === BYOK_PROTOCOLS.ANTHROPIC_MESSAGES) {
    let text = '';
    let reasoning = '';
    const toolCalls = [];
    if (parsedJson.type === 'content_block_start' && parsedJson.content_block?.type === 'tool_use') {
      const idx = Number.isInteger(parsedJson.index) ? parsedJson.index : 0;
      toolCalls.push({
        index: idx,
        id: String(parsedJson.content_block.id || `call_anthropic_${idx}`),
        type: 'function',
        function: {
          name: String(parsedJson.content_block.name || ''),
          arguments: ''
        }
      });
    } else if (parsedJson.type === 'content_block_delta') {
      if (parsedJson.delta?.type === 'text_delta' && typeof parsedJson.delta?.text === 'string') {
        text = parsedJson.delta.text;
      } else if (parsedJson.delta?.type === 'thinking_delta' && typeof parsedJson.delta?.thinking === 'string') {
        reasoning = parsedJson.delta.thinking;
      } else if (parsedJson.delta?.type === 'input_json_delta' && typeof parsedJson.delta?.partial_json === 'string') {
        const idx = Number.isInteger(parsedJson.index) ? parsedJson.index : 0;
        toolCalls.push({
          index: idx,
          function: {
            arguments: parsedJson.delta.partial_json
          }
        });
      }
    } else if (parsedJson.type === 'message' && Array.isArray(parsedJson.content)) {
      text = parsedJson.content.filter((b) => b?.type === 'text').map((b) => b.text || '').join('');
      parsedJson.content
        .filter((b) => b?.type === 'tool_use' && b?.name)
        .forEach((b, idx) => {
          toolCalls.push({
            index: idx,
            id: String(b.id || `call_anthropic_${idx}`),
            type: 'function',
            function: {
              name: String(b.name),
              arguments: JSON.stringify(b.input || {})
            }
          });
        });
    }
    const rawStop = String(parsedJson.delta?.stop_reason || parsedJson.stop_reason || '');
    return {
      text,
      reasoning,
      toolCalls,
      finishReason: rawStop === 'tool_use' ? 'tool_calls' : rawStop,
      usage: parsedJson.usage || parsedJson.message?.usage || null,
      errorMessage: ''
    };
  }

  // OpenAI-compatible
  const choice = parsedJson.choices?.[0];
  const delta = choice?.delta || choice?.message;
  const text = extractOpenAiCompatTextParts(delta?.content);
  const reasoning = extractOpenAiCompatReasoningField(delta);
  return {
    text,
    reasoning,
    toolCalls: Array.isArray(delta?.tool_calls) ? delta.tool_calls : [],
    finishReason: String(choice?.finish_reason || ''),
    usage: parsedJson.usage || parsedJson.x_groq?.usage || null,
    errorMessage: ''
  };
}

/**
 * Parse a non-streaming completion JSON response across protocols (used for Agent / Review or non-SSE fallback).
 */
export function parseByokNonStreamingResponse(protocol, rawBody) {
  let parsed = null;
  if (rawBody && typeof rawBody === 'object') {
    parsed = rawBody;
  } else {
    try {
      parsed = JSON.parse(String(rawBody || ''));
    } catch {
      return { ok: false, content: '', reasoning: '', toolCalls: [], finishReason: '', usage: null, errorMessage: '' };
    }
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, content: '', reasoning: '', toolCalls: [], finishReason: '', usage: null, errorMessage: '' };
  }
  if (parsed.error?.message) {
    return { ok: false, content: '', reasoning: '', toolCalls: [], finishReason: 'error', usage: null, errorMessage: String(parsed.error.message) };
  }

  if (protocol === BYOK_PROTOCOLS.GEMINI_NATIVE) {
    const parts = parsed.candidates?.[0]?.content?.parts || [];
    const content = Array.isArray(parts) ? parts.filter((p) => !p?.thought && typeof p?.text === 'string').map((p) => p.text).join('') : '';
    const reasoning = Array.isArray(parts) ? parts.filter((p) => p?.thought && typeof p?.text === 'string').map((p) => p.text).join('') : '';
    const toolCalls = [];
    if (Array.isArray(parts)) {
      let fcIdx = 0;
      for (const p of parts) {
        if (p?.functionCall?.name) {
          toolCalls.push({
            index: fcIdx++,
            id: `call_gemini_${fcIdx}_${String(p.functionCall.name)}`,
            type: 'function',
            function: {
              name: String(p.functionCall.name),
              arguments: JSON.stringify(p.functionCall.args || {})
            }
          });
        }
      }
    }
    return {
      ok: Boolean(parsed.candidates),
      content,
      reasoning,
      toolCalls: normalizeAssistantToolCalls(toolCalls),
      finishReason: String(parsed.candidates?.[0]?.finishReason || (toolCalls.length ? 'tool_calls' : '')),
      usage: parsed.usageMetadata || null,
      errorMessage: ''
    };
  }

  if (protocol === BYOK_PROTOCOLS.ANTHROPIC_MESSAGES) {
    const blocks = Array.isArray(parsed.content) ? parsed.content : [];
    const content = blocks.filter((b) => b?.type === 'text').map((b) => b.text || '').join('');
    const reasoning = blocks.filter((b) => b?.type === 'thinking').map((b) => b.thinking || '').join('');
    const toolCalls = normalizeAssistantToolCalls(
      blocks
        .filter((b) => b?.type === 'tool_use' && b?.name)
        .map((b, idx) => ({
          index: idx,
          id: String(b.id || `call_anthropic_${idx}`),
          type: 'function',
          function: {
            name: String(b.name),
            arguments: JSON.stringify(b.input || {})
          }
        }))
    );
    const rawStop = String(parsed.stop_reason || '');
    return {
      ok: Boolean(parsed.content),
      content,
      reasoning,
      toolCalls,
      finishReason: rawStop === 'tool_use' ? 'tool_calls' : rawStop,
      usage: parsed.usage || null,
      errorMessage: ''
    };
  }

  return parseNonStreamingNvidiaCompletion(parsed);
}

/**
 * Build a sanitized API view of a stored `user_ai_configs` DB row.
 * NEVER includes `api_key_enc` or plaintext API keys.
 */
export function formatSafeByokConfigResponse(row) {
  if (!row) {
    return {
      enabled: false,
      hasApiKey: false,
      providerId: 'openai',
      protocol: BYOK_PROTOCOLS.OPENAI_COMPAT,
      modelId: '',
      baseUrl: '',
      apiKeyMasked: '',
      testStatus: BYOK_TEST_STATUS.NOT_CONFIGURED,
      statusLabel: BYOK_STATUS_LABELS.not_configured,
      lastTestMessage: '',
      lastTestedAt: null,
      capabilities: resolveByokCapabilities('openai', '')
    };
  }
  const hasKey = Boolean(row.api_key_enc && String(row.api_key_enc).trim());
  let parsedCaps = null;
  try {
    parsedCaps = row.capabilities_json ? JSON.parse(row.capabilities_json) : null;
  } catch {
    parsedCaps = null;
  }
  const spec = getByokProviderSpec(row.provider_id);
  const status = hasKey
    ? (BYOK_STATUS_LABELS[row.last_test_status] ? row.last_test_status : BYOK_TEST_STATUS.SAVED)
    : BYOK_TEST_STATUS.NOT_CONFIGURED;
  const effectiveOverrides = parsedCaps && Number(parsedCaps.capability_version) >= 2 ? parsedCaps : null;
  return {
    enabled: Boolean(row.enabled) && hasKey,
    hasApiKey: hasKey,
    providerId: String(row.provider_id || 'openai'),
    protocol: String(spec?.protocol || row.protocol || BYOK_PROTOCOLS.OPENAI_COMPAT),
    modelId: String(row.model_id || ''),
    baseUrl: String(row.base_url || ''),
    apiKeyMasked: hasKey ? (String(row.api_key_hint || '') || maskApiKey('sk-stored-key')) : '',
    testStatus: status,
    statusLabel: BYOK_STATUS_LABELS[status] || BYOK_STATUS_LABELS.saved,
    lastTestMessage: String(row.last_test_message || ''),
    lastTestedAt: row.last_tested_at || null,
    capabilities: resolveByokCapabilities(row.provider_id, row.model_id, effectiveOverrides)
  };
}

/**
 * Consume an SSE or JSON completion response with phase-separated liveness monitoring
 * (connection/TTFT/idle stall only — NO artificial total generation duration cutoff).
 * Upstream keepalives keep the socket alive without resetting `lastRealActivityAt`.
 * @param {object} [params]
 * @param {Response} [params.response]
 * @param {string} [params.protocol='openai_compat']
 * @param {number} [params.firstTokenTimeoutMs=120000]
 * @param {number} [params.streamIdleTimeoutMs=120000]
 * @param {number} [params.heartbeatIntervalMs=4500]
 * @param {(() => void) | null} [params.onHeartbeat=null]
 * @param {AbortSignal | null} [params.signal=null]
 */
export async function collectSseCompletionResponse({
  response,
  protocol = BYOK_PROTOCOLS.OPENAI_COMPAT,
  firstTokenTimeoutMs = 120000,
  streamIdleTimeoutMs = 120000,
  heartbeatIntervalMs = 4500,
  onHeartbeat = null,
  signal = null
} = {}) {
  if (!response?.body) {
    const fallbackText = typeof response?.text === 'function' ? await response.text().catch(() => '') : '';
    const parsed = parseByokNonStreamingResponse(protocol, fallbackText);
    if (parsed.ok) {
      return {
        ok: true,
        content: parsed.content || '',
        reasoning: parsed.reasoning || '',
        toolCalls: Array.isArray(parsed.toolCalls) ? parsed.toolCalls : [],
        finishReason: parsed.finishReason || '',
        usage: parsed.usage || null
      };
    }
    return {
      ok: false,
      errorCategory: 'server_error',
      timeoutPhase: '',
      friendlyError: parsed.errorMessage || 'Provider AI tidak mengirimkan body respons.'
    };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const sseDecoder = createSseEventDecoder();
  const startAt = Date.now();
  const ttftDeadlineAt = startAt + Math.max(10000, Number(firstTokenTimeoutMs) || 120000);
  const idleMs = Math.max(10000, Number(streamIdleTimeoutMs) || 120000);

  let lastRealActivityAt = startAt;
  let sawModelActivity = false;
  let rawNonSseBody = '';
  let sseDataLines = 0;
  let fullContent = '';
  let fullReasoning = '';
  const toolCallsMap = new Map();
  let finishReason = '';
  let usage = null;
  const thinkSplitter = protocol === BYOK_PROTOCOLS.OPENAI_COMPAT
    ? createStreamingThinkTagSplitter()
    : null;

  const processEvents = (items) => {
    for (const item of items) {
      if (item.type === 'raw') {
        if (sseDataLines === 0 && rawNonSseBody.length < 262144) {
          rawNonSseBody += `${item.line}\n`;
        }
        continue;
      }
      if (item.type !== 'sse') continue;
      sseDataLines += 1;
      const payloadStr = String(item.data || '').trim();
      if (!payloadStr || payloadStr === '[DONE]') continue;

      let parsed = null;
      try {
        parsed = JSON.parse(payloadStr);
      } catch {
        continue;
      }
      if (parsed?.error?.message) {
        throw new Error(String(parsed.error.message));
      }

      const evtNorm = normalizeByokStreamJsonEvent(protocol, parsed);
      if (evtNorm.errorMessage) {
        throw new Error(evtNorm.errorMessage);
      }
      if (evtNorm.usage) usage = evtNorm.usage;
      if (evtNorm.finishReason) {
        finishReason = evtNorm.finishReason;
        sawModelActivity = true;
        lastRealActivityAt = Date.now();
      }
      if (evtNorm.reasoning) {
        fullReasoning += evtNorm.reasoning;
        sawModelActivity = true;
        lastRealActivityAt = Date.now();
      }
      if (Array.isArray(evtNorm.toolCalls) && evtNorm.toolCalls.length > 0) {
        mergeStreamToolCallDeltas(toolCallsMap, evtNorm.toolCalls);
        sawModelActivity = true;
        lastRealActivityAt = Date.now();
      }
      if (evtNorm.text) {
        if (evtNorm.text.trim().length > 0 || fullContent.trim().length > 0) {
          sawModelActivity = true;
          lastRealActivityAt = Date.now();
        }
        if (thinkSplitter) {
          const split = thinkSplitter.push(evtNorm.text);
          if (split.reasoning) fullReasoning += split.reasoning;
          if (split.text) fullContent += split.text;
        } else {
          fullContent += evtNorm.text;
        }
      }
    }
  };

  try {
    while (true) {
      if (signal?.aborted) {
        try { await reader.cancel(); } catch {}
        return {
          ok: false,
          errorCategory: 'aborted',
          timeoutPhase: '',
          friendlyError: 'Permintaan dihentikan oleh pengguna.'
        };
      }
      const now = Date.now();
      if (!sawModelActivity && now > ttftDeadlineAt) {
        try { await reader.cancel(); } catch {}
        return {
          ok: false,
          errorCategory: 'timeout',
          timeoutPhase: 'first_token',
          friendlyError: 'Model AI belum merespons sama sekali dalam waktu tunggu awal (TTFT stall).'
        };
      }
      if (sawModelActivity && (now - lastRealActivityAt) > idleMs) {
        try { await reader.cancel(); } catch {}
        return {
          ok: false,
          errorCategory: 'timeout',
          timeoutPhase: 'idle_stream',
          friendlyError: 'Stream AI berhenti mengirim output dari upstream (idle stall).'
        };
      }

      const currentPhase = sawModelActivity ? 'idle_stream' : 'first_token';
      const stepTimeoutMs = currentPhase === 'idle_stream'
        ? Math.max(1000, idleMs - (now - lastRealActivityAt))
        : Math.max(1000, ttftDeadlineAt - now);

      const { done, value } = await readStreamChunkWithWatchdog(reader, {
        timeoutMs: stepTimeoutMs,
        timeoutPhase: currentPhase,
        heartbeatIntervalMs,
        signal,
        onHeartbeat
      });

      if (done) {
        const tailText = decoder.decode();
        if (tailText) processEvents(sseDecoder.push(tailText));
        processEvents(sseDecoder.flush());
        if (thinkSplitter) {
          const tailSplit = thinkSplitter.flush();
          if (tailSplit.reasoning) fullReasoning += tailSplit.reasoning;
          if (tailSplit.text) fullContent += tailSplit.text;
        }
        break;
      }

      processEvents(sseDecoder.push(decoder.decode(value, { stream: true })));
    }

    if (sseDataLines === 0 && rawNonSseBody.trim()) {
      const nonStream = parseByokNonStreamingResponse(protocol, rawNonSseBody.trim());
      if (nonStream.errorMessage) {
        return { ok: false, errorCategory: 'server_error', timeoutPhase: '', friendlyError: nonStream.errorMessage };
      }
      if (nonStream.ok) {
        if (nonStream.usage) usage = nonStream.usage;
        if (nonStream.finishReason) finishReason = nonStream.finishReason;
        if (nonStream.reasoning) fullReasoning += nonStream.reasoning;
        if (Array.isArray(nonStream.toolCalls) && nonStream.toolCalls.length > 0) {
          mergeStreamToolCallDeltas(toolCallsMap, nonStream.toolCalls);
        }
        if (nonStream.content) fullContent += nonStream.content;
      }
    }

    return {
      ok: true,
      content: fullContent,
      reasoning: fullReasoning,
      toolCalls: normalizeAssistantToolCalls(toolCallsMap),
      finishReason,
      usage
    };
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) {
      return {
        ok: false,
        errorCategory: 'aborted',
        timeoutPhase: '',
        friendlyError: 'Permintaan dihentikan oleh pengguna.'
      };
    }
    return {
      ok: false,
      errorCategory: err?.code === 'STREAM_TIMEOUT' ? 'timeout' : 'network',
      timeoutPhase: err?.timeoutPhase || '',
      friendlyError: err?.message || 'Koneksi streaming terputus.'
    };
  }
}

