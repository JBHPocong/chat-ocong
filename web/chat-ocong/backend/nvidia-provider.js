import { redactWebSearchSecret } from './web-search-provider.js';

export const DEFAULT_NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1';
export const DEFAULT_NVIDIA_PRIMARY_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b';
export const DEFAULT_NVIDIA_IMAGE_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
export const DEFAULT_NVIDIA_FALLBACK_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
export const DEFAULT_NVIDIA_FALLBACK_2_MODEL = 'z-ai/glm-5.3-flash';
export const DEFAULT_NVIDIA_TIMEOUT_MS = 90000;
export const DEFAULT_NVIDIA_CONNECT_TIMEOUT_MS = 30000;
export const DEFAULT_NVIDIA_TTFT_TIMEOUT_MS = 90000;
export const DEFAULT_NVIDIA_STREAM_IDLE_TIMEOUT_MS = 90000;
export const DEFAULT_NVIDIA_TOTAL_TIMEOUT_MS = null;
export const DEFAULT_NVIDIA_MAX_TOOL_ROUNDS = 3;

export const TASK_CATEGORIES = Object.freeze({
  CHAT: 'chat',
  CODING: 'coding',
  MULTI_FILE: 'multi_file',
  WEB_SEARCH: 'web_search',
  DEEP_RESEARCH: 'deep_research'
});

// Phase-separated liveness thresholds ONLY (zero artificial wall-clock total generation hard caps).
// Models with long reasoning/coding sessions (e.g. Kimi K3.1 Pro) may generate without arbitrary duration cutoffs
// as long as the upstream connection stays healthy and emits activity/chunks.
const ADAPTIVE_TIMEOUT_PROFILES = Object.freeze({
  [TASK_CATEGORIES.CHAT]: Object.freeze({
    connectionTimeoutMs: 25000,
    firstTokenTimeoutMs: 90000,
    streamIdleTimeoutMs: 90000,
    totalBudgetMs: null,
    nonStreamGenerationTimeoutMs: null,
    webSearchTimeoutMs: 15000,
    deepResearchTimeoutMs: 25000,
    toolTimeoutMs: 30000
  }),
  [TASK_CATEGORIES.WEB_SEARCH]: Object.freeze({
    connectionTimeoutMs: 25000,
    firstTokenTimeoutMs: 90000,
    streamIdleTimeoutMs: 90000,
    totalBudgetMs: null,
    nonStreamGenerationTimeoutMs: null,
    webSearchTimeoutMs: 18000,
    deepResearchTimeoutMs: 25000,
    toolTimeoutMs: 30000
  }),
  [TASK_CATEGORIES.DEEP_RESEARCH]: Object.freeze({
    connectionTimeoutMs: 30000,
    firstTokenTimeoutMs: 120000,
    streamIdleTimeoutMs: 120000,
    totalBudgetMs: null,
    nonStreamGenerationTimeoutMs: null,
    webSearchTimeoutMs: 22000,
    deepResearchTimeoutMs: 35000,
    toolTimeoutMs: 35000
  }),
  [TASK_CATEGORIES.CODING]: Object.freeze({
    connectionTimeoutMs: 30000,
    firstTokenTimeoutMs: 120000,
    streamIdleTimeoutMs: 120000,
    totalBudgetMs: null,
    nonStreamGenerationTimeoutMs: null,
    webSearchTimeoutMs: 15000,
    deepResearchTimeoutMs: 25000,
    toolTimeoutMs: 30000
  }),
  [TASK_CATEGORIES.MULTI_FILE]: Object.freeze({
    connectionTimeoutMs: 30000,
    firstTokenTimeoutMs: 120000,
    streamIdleTimeoutMs: 120000,
    totalBudgetMs: null,
    nonStreamGenerationTimeoutMs: null,
    webSearchTimeoutMs: 15000,
    deepResearchTimeoutMs: 25000,
    toolTimeoutMs: 35000
  })
});

export const NVIDIA_DIAGNOSTIC_CODES = Object.freeze({
  // Existing codes preserved for backward compatibility
  NVIDIA_REQUEST_FAILED: 'NVIDIA_REQUEST_FAILED',
  NVIDIA_UNSUPPORTED_TOOL_CALL: 'NVIDIA_UNSUPPORTED_TOOL_CALL',
  NVIDIA_INVALID_RESPONSE: 'NVIDIA_INVALID_RESPONSE',
  NVIDIA_STREAM_ERROR: 'NVIDIA_STREAM_ERROR',
  NVIDIA_TOOL_EXECUTION_FAILED: 'NVIDIA_TOOL_EXECUTION_FAILED',
  NVIDIA_EMPTY_RESPONSE: 'NVIDIA_EMPTY_RESPONSE',
  SEARCH_PROVIDER_FAILED: 'SEARCH_PROVIDER_FAILED',
  RESEARCH_ORCHESTRATOR_FAILED: 'RESEARCH_ORCHESTRATOR_FAILED',
  // Master Hotfix canonical diagnostic codes
  EMPTY_MODEL_RESPONSE: 'EMPTY_MODEL_RESPONSE',
  AI_FINAL_RESPONSE_MISSING: 'AI_FINAL_RESPONSE_MISSING',
  NVIDIA_STREAM_PARSE_ERROR: 'NVIDIA_STREAM_PARSE_ERROR',
  NVIDIA_TOOL_CALL_ERROR: 'NVIDIA_TOOL_CALL_ERROR',
  AI_PROVIDER_TIMEOUT: 'AI_PROVIDER_TIMEOUT',
  AI_PROVIDER_ERROR: 'AI_PROVIDER_ERROR'
});

const PRIVATE_OR_LOCAL_HOST_RE = /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|::1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|.*\.local)$/i;

/**
 * Detect whether the configured NVIDIA NIM model belongs to the NVIDIA Nemotron reasoning family
 * which requires `chat_template_kwargs: { enable_thinking: true, force_nonempty_content: true }`
 * when tools/reasoning are used.
 * @param {unknown} modelName
 * @returns {boolean}
 */
export function isNvidiaNemotronModel(modelName) {
  return /\bnemotron\b/i.test(String(modelName || '').trim());
}

/**
 * Determine whether an NVIDIA NIM model supports multimodal image_url payloads.
 * Nemotron 3 Ultra (and other text-only Nemotron models) are strictly text-only;
 * Nemotron 3.5 Super VL (`nvidia/nemotron-3.5-super-vl-120b-a12b`), other `*-vl*` models,
 * and GLM-5.3-Flash carry multimodal image requests along the image routing chain.
 * @param {unknown} modelName
 * @returns {boolean}
 */
export function isNvidiaVisionCapableModel(modelName) {
  const clean = String(modelName || '').trim().toLowerCase();
  if (!clean) return false;
  if (/(?:[-_/]vl\b|\bvl[-_/]|nemotron-3\.5-super-vl|\bvision\b|\bmultimodal\b)/i.test(clean)) {
    return true;
  }
  if (isNvidiaNemotronModel(clean)) return false;
  if (/(?:deepseek-r1|codestral|devstral|qwen3-coder)/i.test(clean)) return false;
  return true;
}

/**
 * Parse HTTP Retry-After header (seconds or HTTP-date) into bounded milliseconds.
 * @param {unknown} rawHeader
 * @param {number} [maxWaitMs=10000]
 * @returns {number | null}
 */
export function parseRetryAfterMs(rawHeader, maxWaitMs = 10000) {
  const clean = String(rawHeader || '').trim();
  if (!clean) return null;
  const cap = Math.max(0, Number(maxWaitMs) || 10000);
  if (/^\d+(?:\.\d+)?$/.test(clean)) {
    const ms = Math.round(Number(clean) * 1000);
    if (!Number.isFinite(ms) || ms < 0) return null;
    return Math.min(cap, ms);
  }
  const dateMs = Date.parse(clean);
  if (Number.isFinite(dateMs)) {
    const delta = Math.max(0, dateMs - Date.now());
    return Math.min(cap, delta);
  }
  return null;
}

/**
 * Extract structured reasoning fields from OpenAI/NVIDIA delta or message objects.
 * Supports `reasoning_content`, `reasoning`, and `thinking` without touching visible prose.
 * @param {Record<string, any> | null | undefined} deltaOrMessage
 * @returns {string}
 */
export function extractOpenAiCompatReasoningField(deltaOrMessage) {
  if (!deltaOrMessage || typeof deltaOrMessage !== 'object') return '';
  if (typeof deltaOrMessage.reasoning_content === 'string' && deltaOrMessage.reasoning_content) {
    return deltaOrMessage.reasoning_content;
  }
  if (typeof deltaOrMessage.reasoning === 'string' && deltaOrMessage.reasoning) {
    return deltaOrMessage.reasoning;
  }
  if (typeof deltaOrMessage.thinking === 'string' && deltaOrMessage.thinking) {
    return deltaOrMessage.thinking;
  }
  return '';
}

/**
 * Create a streaming state-machine splitter that separates inline `<think>...</think>` blocks
 * from visible prose across arbitrary chunk boundaries, while preserving `<think>` inside
 * Markdown fenced code blocks (``` or ~~~) verbatim.
 */
export function createStreamingThinkTagSplitter() {
  const OPEN_TAG = '<think>';
  const CLOSE_TAG = '</think>';
  let inThink = false;
  let pending = '';
  let hasEmittedVisible = false;
  let trimLeadingBlankAfterThink = false;
  let atLineStart = true;
  let fenceChar = '';
  let fenceLen = 0;
  let lineBuffer = '';

  const updateFenceTracking = (str) => {
    for (let i = 0; i < str.length; i += 1) {
      const ch = str[i];
      if (ch === '\n') {
        const trimmed = lineBuffer.trimStart();
        const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
        if (fenceMatch) {
          const run = fenceMatch[1];
          if (!fenceChar) {
            fenceChar = run[0];
            fenceLen = run.length;
          } else if (run[0] === fenceChar && run.length >= fenceLen && trimmed.slice(run.length).trim() === '') {
            fenceChar = '';
            fenceLen = 0;
          }
        }
        lineBuffer = '';
        atLineStart = true;
      } else {
        lineBuffer += ch;
        if (atLineStart && ch !== ' ' && ch !== '\t' && ch !== '\r') {
          atLineStart = false;
        }
      }
    }
  };

  const detectIncompleteLineFencePrefix = () => {
    const trimmed = lineBuffer.trimStart();
    return /^(`{1,2}|~{1,2})$/.test(trimmed);
  };

  const pushVisible = (chunk, outTextParts) => {
    if (!chunk) return;
    let slice = chunk;
    if (!hasEmittedVisible && trimLeadingBlankAfterThink) {
      slice = slice.replace(/^\s*\n+/, '');
      if (!slice) return;
      trimLeadingBlankAfterThink = false;
    }
    if (slice.trim().length > 0 || hasEmittedVisible) {
      hasEmittedVisible = true;
      trimLeadingBlankAfterThink = false;
    }
    outTextParts.push(slice);
    updateFenceTracking(slice);
  };

  const longestTagPrefixMatch = (buf, tagLower) => {
    const lower = buf.toLowerCase();
    const maxLen = Math.min(buf.length, tagLower.length - 1);
    for (let len = maxLen; len >= 1; len -= 1) {
      if (lower.endsWith(tagLower.slice(0, len))) {
        return len;
      }
    }
    return 0;
  };

  return {
    /**
     * @param {string} chunk
     * @returns {{ text: string; reasoning: string }}
     */
    push(chunk) {
      if (typeof chunk !== 'string' || !chunk) {
        return { text: '', reasoning: '' };
      }
      pending += chunk;
      const outTextParts = [];
      const outReasoningParts = [];

      while (pending.length > 0) {
        // Inside fenced code block: only track line endings so we can exit the fence,
        // never strip `<think>` inside code examples.
        if (fenceChar) {
          const nlIdx = pending.indexOf('\n');
          if (nlIdx === -1) {
            pushVisible(pending, outTextParts);
            pending = '';
          } else {
            pushVisible(pending.slice(0, nlIdx + 1), outTextParts);
            pending = pending.slice(nlIdx + 1);
          }
          continue;
        }

        const lower = pending.toLowerCase();
        if (!inThink) {
          const openIdx = lower.indexOf(OPEN_TAG);
          if (openIdx !== -1) {
            // Check whether openIdx sits inside a markdown fence line started before openIdx
            const before = pending.slice(0, openIdx);
            if (before) {
              pushVisible(before, outTextParts);
              if (fenceChar) {
                pending = pending.slice(openIdx);
                continue;
              }
            }
            inThink = true;
            pending = pending.slice(openIdx + OPEN_TAG.length);
            continue;
          }

          const partialLen = longestTagPrefixMatch(pending, OPEN_TAG);
          if (partialLen > 0) {
            const safePrefix = pending.slice(0, pending.length - partialLen);
            if (safePrefix) pushVisible(safePrefix, outTextParts);
            pending = pending.slice(pending.length - partialLen);
            break;
          }

          if (detectIncompleteLineFencePrefix()) {
            pushVisible(pending, outTextParts);
            pending = '';
            break;
          }

          pushVisible(pending, outTextParts);
          pending = '';
        } else {
          const closeIdx = lower.indexOf(CLOSE_TAG);
          if (closeIdx !== -1) {
            const thoughtPart = pending.slice(0, closeIdx);
            if (thoughtPart) outReasoningParts.push(thoughtPart);
            inThink = false;
            trimLeadingBlankAfterThink = !hasEmittedVisible;
            pending = pending.slice(closeIdx + CLOSE_TAG.length);
            continue;
          }

          const partialLen = longestTagPrefixMatch(pending, CLOSE_TAG);
          if (partialLen > 0) {
            const safeThought = pending.slice(0, pending.length - partialLen);
            if (safeThought) outReasoningParts.push(safeThought);
            pending = pending.slice(pending.length - partialLen);
            break;
          }

          outReasoningParts.push(pending);
          pending = '';
        }
      }

      return {
        text: outTextParts.join(''),
        reasoning: outReasoningParts.join('')
      };
    },
    /**
     * Flush any trailing buffered characters at end-of-stream.
     * @returns {{ text: string; reasoning: string }}
     */
    flush() {
      if (!pending) return { text: '', reasoning: '' };
      const rem = pending;
      pending = '';
      if (inThink) {
        return { text: '', reasoning: rem };
      }
      const outTextParts = [];
      pushVisible(rem, outTextParts);
      return { text: outTextParts.join(''), reasoning: '' };
    },
    isInThink() {
      return inThink;
    }
  };
}

/**
 * Cleanly separate `<think>...</think>` reasoning blocks from non-streaming text
 * while keeping `<think>` inside Markdown fenced code blocks completely untouched.
 * @param {unknown} rawText
 * @returns {{ cleanText: string; extractedReasoning: string }}
 */
export function stripThinkTagsOutsideCodeFences(rawText) {
  const input = typeof rawText === 'string' ? rawText : String(rawText || '');
  if (!input || !/<\/?think>/i.test(input)) {
    return { cleanText: input, extractedReasoning: '' };
  }
  const splitter = createStreamingThinkTagSplitter();
  const res = splitter.push(input);
  const tail = splitter.flush();
  return {
    cleanText: `${res.text}${tail.text}`.trimStart(),
    extractedReasoning: `${res.reasoning}${tail.reasoning}`.trim()
  };
}

/**
 * Safe structured diagnostic logger for NVIDIA NIM, search provider, and research orchestrator failures.
 * Never logs API keys, Authorization headers, JWTs, passwords, emails, or user prompts.
 * @param {object} [params]
 */
export function logNvidiaDiagnosticEvent({
  requestId = '',
  code = 'NVIDIA_REQUEST_FAILED',
  provider = 'nvidia',
  model = '',
  httpStatus = null,
  stage = '',
  durationMs = 0,
  toolCallDetected = false,
  searchResultsObtained = false,
  detail = '',
  env = null
} = {}) {
  const safeDetail = redactWebSearchSecret(String(detail || ''), String(env?.NVIDIA_API_KEY || ''))
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/\b(nvapi|sk|gsk|AIza)[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted]')
    .slice(0, 200);
  const entry = {
    type: 'nvidia_research_diagnostic',
    ts: new Date().toISOString(),
    ...(requestId ? { request_id: String(requestId).slice(0, 64) } : {}),
    code: String(code || 'NVIDIA_REQUEST_FAILED'),
    provider: String(provider || 'nvidia'),
    model: String(model || ''),
    httpStatus: Number.isFinite(Number(httpStatus)) ? Number(httpStatus) : null,
    stage: String(stage || ''),
    durationMs: Math.max(0, Math.round(Number(durationMs) || 0)),
    toolCallDetected: Boolean(toolCallDetected),
    searchResultsObtained: Boolean(searchResultsObtained),
    ...(safeDetail ? { detail: safeDetail } : {})
  };
  console.warn(JSON.stringify(entry));
  return entry;
}

/**
 * Check if an API key is configured (non-empty and not an unreplaced placeholder).
 * @param {unknown} rawKey
 * @param {string} [placeholderPrefix='MY_']
 * @returns {boolean}
 */
export function isConfiguredApiKeyValue(rawKey, placeholderPrefix = 'MY_') {
  const clean = String(rawKey || '').trim();
  if (!clean) return false;
  if (clean.startsWith(placeholderPrefix) && clean.endsWith('_API_KEY')) return false;
  const upper = clean.toUpperCase();
  if (upper === 'YOUR_NVIDIA_API_KEY' || upper === 'YOUR_API_KEY') return false;
  return true;
}

/**
 * Validate that NVIDIA_MODEL is explicitly configured (never invent or hardcode a default model name).
 * Uses single shared NVIDIA_MODEL for both Pro and Admin.
 * @param {unknown} rawModel
 * @returns {boolean}
 */
export function isConfiguredNvidiaModel(rawModel) {
  const clean = String(rawModel || '').trim();
  if (!clean) return false;
  const upper = clean.toUpperCase();
  if (upper === 'MY_NVIDIA_MODEL' || upper === 'YOUR_NVIDIA_MODEL') return false;
  return true;
}

/**
 * Normalize and validate NVIDIA NIM OpenAI-compatible base URL.
 * Defaults to https://integrate.api.nvidia.com/v1 if unset.
 * @param {unknown} rawBaseUrl
 * @returns {string}
 */
export function resolveNvidiaBaseUrl(rawBaseUrl) {
  const clean = String(rawBaseUrl || '').trim().replace(/\/+$/, '');
  if (!clean || clean === 'MY_NVIDIA_BASE_URL') {
    return DEFAULT_NVIDIA_BASE_URL;
  }
  try {
    const withoutEndpoint = clean.replace(/\/chat\/completions$/i, '');
    const parsed = new URL(withoutEndpoint);
    const hostname = String(parsed.hostname || '').trim().toLowerCase();
    const isLoopback = hostname === '127.0.0.1' || hostname === 'localhost';
    if (parsed.protocol === 'https:') {
      if (PRIVATE_OR_LOCAL_HOST_RE.test(hostname) && !isLoopback) {
        return DEFAULT_NVIDIA_BASE_URL;
      }
      return withoutEndpoint;
    }
    if (parsed.protocol === 'http:' && isLoopback) {
      return withoutEndpoint;
    }
  } catch {
    // invalid URL -> fall back safely
  }
  return DEFAULT_NVIDIA_BASE_URL;
}

function boundMs(raw, fallback, min, max) {
  const n = Number(raw);
  return Number.isFinite(n) && n >= min && n <= max ? Math.floor(n) : fallback;
}

/**
 * Classify incoming request into an adaptive generation task profile so coding,
 * multi-file project creation, web search, deep research, and casual chat each receive
 * appropriate phase-separated timeout budgets and output token caps.
 *
 * @param {object} [params]
 * @returns {'chat' | 'coding' | 'multi_file' | 'web_search' | 'deep_research'}
 */
export function classifyGenerationTask({
  prompt = '',
  tool = '',
  thinkingMode = false,
  hasProjectContext = false,
  hasAttachments = false,
  hasCodeInPrompt = false,
  hasCodeInAttachments = false,
  hasCodeInHistory = false,
  researchMode = 'fast',
  shouldSearch = false,
  isAgentTask = false
} = {}) {
  if (isAgentTask) return TASK_CATEGORIES.MULTI_FILE;

  const clean = String(prompt || '').trim();
  const isMultiFilePattern =
    /\b(?:multi[- ]?file|beberapa\s+file|banyak\s+file|struktur\s+(?:folder|project|proyek)|full[- ]?stack|frontend\s+(?:dan|&|\+)\s+backend|html\s*,?\s*css\s*,?\s*(?:dan|&|\+)?\s*(?:js|javascript)|php\s+(?:dan|&|\+|dengan)\s+(?:html|css|mysql|js)|(?:php|web|node|react|vue|html)\s+(?:project|proyek)|project\s+(?:[a-z0-9_-]+\s+){0,2}(?:web|aplikasi|php|html|node|react|vue|kasir)|proyek\s+(?:[a-z0-9_-]+\s+){0,2}(?:web|aplikasi|php|html|node|react|vue|kasir)|buat(?:kan|in)?\s+(?:aplikasi|website|web\s+app|dashboard|portfolio|toko\s+online|sistem)\s+(?:[a-z0-9_-]+\s+){0,2}(?:lengkap|multi|dengan\s+(?:index|style|script|php|mysql)))\b/i.test(clean);

  if (isMultiFilePattern || (hasProjectContext && /\b(?:buat|bikin|create|generate|build|implement|refactor|tambah)\b/i.test(clean))) {
    return TASK_CATEGORIES.MULTI_FILE;
  }

  const isCodingTool = tool === 'debug' || tool === 'review' || tool === 'optimize' || tool === 'explain';
  const isCodingIntent =
    isCodingTool ||
    hasCodeInPrompt ||
    hasCodeInAttachments ||
    /\b(?:html|css|javascript|typescript|php|python|golang|rust|java|kotlin|swift|sql|react|vue|svelte|node\.?js|express|cloudflare\s+worker|script|fungsi|function|komponen|component|landing\s+page|website|web\s+page|form\s+login|kalkulator|todo\s+list|kode|coding|program|aplikasi|api\s+endpoint|regex|query\s+sql|bug|error|debug|refactor)\b/i.test(clean);

  if (researchMode === 'deep' && !isCodingIntent) {
    return TASK_CATEGORIES.DEEP_RESEARCH;
  }

  if (isCodingIntent || (hasAttachments && hasCodeInHistory)) {
    return TASK_CATEGORIES.CODING;
  }

  if (shouldSearch) {
    return TASK_CATEGORIES.WEB_SEARCH;
  }

  if (thinkingMode) {
    return TASK_CATEGORIES.CODING;
  }

  return TASK_CATEGORIES.CHAT;
}

/**
 * Resolve stage-specific adaptive timeouts for the classified task category.
 * Preserves backward compatibility with NVIDIA_* environment variable overrides,
 * while granting larger initial handshake/TTFT headroom for multimodal image/media payloads.
 *
 * @param {Record<string, unknown>} [env={}]
 * @param {string} [taskCategory='chat']
 * @param {object} [options={}]
 * @param {boolean} [options.hasMediaAttachments=false]
 */
export function resolveAdaptiveTimeouts(env = {}, taskCategory = TASK_CATEGORIES.CHAT, options = {}) {
  const normalizedCategory = Object.values(TASK_CATEGORIES).includes(taskCategory)
    ? taskCategory
    : TASK_CATEGORIES.CHAT;
  const profile = ADAPTIVE_TIMEOUT_PROFILES[normalizedCategory] || ADAPTIVE_TIMEOUT_PROFILES[TASK_CATEGORIES.CHAT];
  const hasMediaAttachments = Boolean(options?.hasMediaAttachments);

  const defaultConnect = hasMediaAttachments
    ? Math.max(profile.connectionTimeoutMs, 60000)
    : profile.connectionTimeoutMs;
  const rawEnvConnect = env?.NVIDIA_CONNECT_TIMEOUT_MS
    ? boundMs(env.NVIDIA_CONNECT_TIMEOUT_MS, defaultConnect, 3000, 120000)
    : defaultConnect;
  // Stale low defaults (e.g. 15s-25s) choke large image prefill on 120B VL models; raise floor to 60s
  // while still honoring sub-10s explicit overrides used by fast timeout tests.
  const connectionTimeoutMs = hasMediaAttachments && rawEnvConnect >= 10000
    ? Math.max(rawEnvConnect, 60000)
    : rawEnvConnect;

  const defaultTtft = hasMediaAttachments
    ? Math.max(profile.firstTokenTimeoutMs, 120000)
    : profile.firstTokenTimeoutMs;
  const rawEnvTtft = (env?.NVIDIA_TTFT_TIMEOUT_MS || env?.NVIDIA_TIMEOUT_MS)
    ? boundMs(env.NVIDIA_TTFT_TIMEOUT_MS || env.NVIDIA_TIMEOUT_MS, defaultTtft, 5000, 300000)
    : defaultTtft;
  const firstTokenTimeoutMs = hasMediaAttachments && rawEnvTtft >= 10000
    ? Math.max(rawEnvTtft, 120000)
    : (normalizedCategory === TASK_CATEGORIES.CHAT
        ? rawEnvTtft
        : Math.max(rawEnvTtft, profile.firstTokenTimeoutMs));

  const defaultIdle = hasMediaAttachments
    ? Math.max(profile.streamIdleTimeoutMs, 120000)
    : profile.streamIdleTimeoutMs;
  const rawEnvIdle = env?.NVIDIA_STREAM_IDLE_TIMEOUT_MS
    ? boundMs(env.NVIDIA_STREAM_IDLE_TIMEOUT_MS, defaultIdle, 5000, 300000)
    : defaultIdle;
  const streamIdleTimeoutMs = hasMediaAttachments && rawEnvIdle >= 10000
    ? Math.max(rawEnvIdle, 120000)
    : (normalizedCategory === TASK_CATEGORIES.CHAT
        ? rawEnvIdle
        : Math.max(rawEnvIdle, profile.streamIdleTimeoutMs));

  return {
    taskCategory: normalizedCategory,
    connectionTimeoutMs,
    providerConnectionMs: connectionTimeoutMs,
    firstTokenTimeoutMs,
    streamIdleTimeoutMs,
    hardGenerationTimeoutMs: null,
    totalBudgetMs: null,
    totalGenerationTimeoutMs: null,
    nonStreamGenerationTimeoutMs: null,
    webSearchTimeoutMs: boundMs(env?.WEB_SEARCH_TIMEOUT_MS, profile.webSearchTimeoutMs, 4000, 30000),
    deepResearchTimeoutMs: boundMs(env?.RESEARCH_TIMEOUT_MS, profile.deepResearchTimeoutMs, 5000, 45000),
    toolTimeoutMs: profile.toolTimeoutMs
  };
}

/**
 * Resolve stage-specific NVIDIA latency timeouts (backward-compatible wrapper around resolveAdaptiveTimeouts).
 * @param {Record<string, unknown>} [env={}]
 * @param {string} [taskCategory='chat']
 * @param {object} [options={}]
 */
export function resolveNvidiaTimeouts(env = {}, taskCategory = TASK_CATEGORIES.CHAT, options = {}) {
  return resolveAdaptiveTimeouts(env, taskCategory, options);
}

/**
 * Resolve adaptive max output token budget by task category and provider capability.
 * @param {object} [params]
 */
export function resolveAdaptiveMaxTokens({
  taskCategory = TASK_CATEGORIES.CHAT,
  thinkingMode = false,
  isDeepTask = false,
  capabilityMaxOutput = undefined
} = {}) {
  let target = 4096;
  if (taskCategory === TASK_CATEGORIES.MULTI_FILE) {
    target = 16384;
  } else if (taskCategory === TASK_CATEGORIES.CODING) {
    target = thinkingMode ? 12288 : 8192;
  } else if (taskCategory === TASK_CATEGORIES.DEEP_RESEARCH || thinkingMode || isDeepTask) {
    target = 8192;
  } else if (taskCategory === TASK_CATEGORIES.WEB_SEARCH) {
    target = 6144;
  }

  const cap = Number(capabilityMaxOutput);
  if (Number.isFinite(cap) && cap >= 1024) {
    return Math.min(target, Math.floor(cap));
  }
  return target;
}

/**
 * Detect whether streamed/completed output was truncated due to max_tokens or unclosed code fence.
 * @param {string} finishReason
 * @param {string} text
 */
export function isFinishReasonTruncated(finishReason = '', text = '') {
  const normReason = String(finishReason || '').trim().toLowerCase();
  const hitTokenLimit = normReason === 'length' || normReason === 'max_tokens' || normReason === 'max_output_tokens';
  const fenceMatches = String(text || '').match(/```/g);
  const hasUnclosedCodeFence = Array.isArray(fenceMatches) && fenceMatches.length % 2 === 1;
  if (hitTokenLimit) {
    return { truncated: true, reason: 'max_tokens', hasUnclosedCodeFence };
  }
  if (hasUnclosedCodeFence && String(text || '').length >= 800 && (!normReason || normReason === 'unknown')) {
    return { truncated: true, reason: 'incomplete_code_block', hasUnclosedCodeFence: true };
  }
  return { truncated: false, reason: normReason || 'stop', hasUnclosedCodeFence };
}

/**
 * Classify runtime streaming/connection/provider errors into clear, phase-specific diagnostic payloads.
 * Avoids mislabeling network or provider errors as generic generation timeouts.
 * @param {object} [params]
 * @param {any} [params.err=null]
 * @param {string} [params.timeoutPhase='']
 * @param {string} [params.activeProvider='ai']
 * @param {boolean} [params.partialOutput=false]
 */
export function classifyStreamOrProviderError({
  err = null,
  timeoutPhase = '',
  activeProvider = 'ai',
  partialOutput = false
} = {}) {
  const rawMsg = String(err?.message || err || '').trim();
  const explicitPhase = String(err?.timeoutPhase || timeoutPhase || '').trim();
  const code = String(err?.code || '').trim();

  if (err?.name === 'AbortError' || /dibatalkan|dihentikan oleh pengguna/i.test(rawMsg)) {
    return {
      errorType: 'aborted',
      timeoutPhase: '',
      diagnosticCode: 'ABORTED',
      retryable: false,
      friendlyError: 'Permintaan dihentikan oleh pengguna.'
    };
  }

  if (code === 'STREAM_TIMEOUT' || explicitPhase) {
    if (explicitPhase === 'connection') {
      return {
        errorType: 'timeout',
        timeoutPhase: 'connection',
        diagnosticCode: NVIDIA_DIAGNOSTIC_CODES.AI_PROVIDER_TIMEOUT,
        retryable: true,
        friendlyError: `Koneksi awal ke ${activeProvider} timeout sebelum terhubung. Silakan coba lagi.`
      };
    }
    if (explicitPhase === 'first_token') {
      return {
        errorType: 'timeout',
        timeoutPhase: 'first_token',
        diagnosticCode: NVIDIA_DIAGNOSTIC_CODES.AI_PROVIDER_TIMEOUT,
        retryable: !partialOutput,
        friendlyError: `Model AI (${activeProvider}) belum merespons sama sekali dalam waktu tunggu awal (TTFT stall). Silakan coba lagi.`
      };
    }
    return {
      errorType: 'timeout',
      timeoutPhase: 'idle_stream',
      diagnosticCode: NVIDIA_DIAGNOSTIC_CODES.AI_PROVIDER_TIMEOUT,
      retryable: true,
      friendlyError: partialOutput
        ? 'Stream AI berhenti mengirim token dari upstream tanpa aktivitas baru (idle stall). Sebagian hasil aman — klik Lanjutkan Generasi atau Coba Lagi.'
        : 'Stream AI berhenti merespons dari upstream sebelum output selesai (idle stall). Silakan coba lagi.'
    };
  }

  if (/401|403|api key|unauthorized|permission_denied|invalid_api_key/i.test(rawMsg)) {
    return {
      errorType: 'auth',
      timeoutPhase: '',
      diagnosticCode: NVIDIA_DIAGNOSTIC_CODES.AI_PROVIDER_ERROR,
      retryable: false,
      friendlyError: rawMsg
    };
  }

  if (/429|rate limit|quota|resource_exhausted|too many requests/i.test(rawMsg)) {
    return {
      errorType: 'rate_limit',
      timeoutPhase: '',
      diagnosticCode: NVIDIA_DIAGNOSTIC_CODES.AI_PROVIDER_ERROR,
      retryable: true,
      friendlyError: rawMsg
    };
  }

  if (/fetch|socket|econnreset|broken pipe|network|stream.*drop|terminated|unexpected end/i.test(rawMsg)) {
    return {
      errorType: 'network',
      timeoutPhase: '',
      diagnosticCode: NVIDIA_DIAGNOSTIC_CODES.NVIDIA_STREAM_ERROR,
      retryable: true,
      friendlyError: partialOutput
        ? 'Koneksi streaming ke provider AI terputus di tengah jalan. Sebagian output tetap aman — silakan klik Coba Lagi.'
        : 'Koneksi jaringan ke provider AI terputus sebelum jawaban diterima. Silakan coba lagi.'
    };
  }

  return {
    errorType: 'provider_error',
    timeoutPhase: '',
    diagnosticCode: NVIDIA_DIAGNOSTIC_CODES.AI_PROVIDER_ERROR,
    retryable: true,
    friendlyError: rawMsg || 'Terjadi kesalahan saat memproses respons model AI.'
  };
}

/**
 * Create a privacy-safe per-request stage latency & token telemetry tracker.
 * Never stores prompts, secrets, headers, or user identifiers.
 */
export function createStageLatencyTracker() {
  const startedAt = Date.now();
  let lastTokenAt = 0;
  let maxInterTokenMs = 0;
  let ttftMs = null;
  let firstChunkAt = 0;
  let chunkCount = 0;
  let taskCategory = TASK_CATEGORIES.CHAT;
  let timeoutPhase = '';
  let truncated = false;
  const stages = {
    queue_ms: 0,
    provider_connection_ms: 0,
    ttft_ms: null,
    inter_token_max_ms: 0,
    generation_duration_ms: 0,
    generation_total_ms: 0,
    tool_execution_ms: 0,
    web_search_ms: 0,
    deep_research_ms: 0,
    source_reader_ms: 0
  };

  return {
    markQueueDone() {
      stages.queue_ms = Math.max(0, Date.now() - startedAt);
    },
    recordProviderConnection(ms) {
      stages.provider_connection_ms += Math.max(0, Math.round(Number(ms) || 0));
    },
    recordToolExecution(ms) {
      stages.tool_execution_ms += Math.max(0, Math.round(Number(ms) || 0));
    },
    recordWebSearch(ms) {
      stages.web_search_ms += Math.max(0, Math.round(Number(ms) || 0));
    },
    recordDeepResearch(ms) {
      stages.deep_research_ms += Math.max(0, Math.round(Number(ms) || 0));
    },
    recordSourceReader(ms) {
      stages.source_reader_ms += Math.max(0, Math.round(Number(ms) || 0));
    },
    setTaskMetadata({ taskCategory: cat, timeoutPhase: phase, truncated: isTrunc } = {}) {
      if (cat) taskCategory = String(cat);
      if (phase !== undefined) timeoutPhase = String(phase || '');
      if (typeof isTrunc === 'boolean') truncated = isTrunc;
    },
    markVisibleToken() {
      const now = Date.now();
      chunkCount += 1;
      if (ttftMs === null) {
        ttftMs = Math.max(0, now - startedAt);
        stages.ttft_ms = ttftMs;
        firstChunkAt = now;
      } else if (lastTokenAt > 0) {
        const gap = now - lastTokenAt;
        if (gap > maxInterTokenMs) {
          maxInterTokenMs = gap;
          stages.inter_token_max_ms = maxInterTokenMs;
        }
      }
      lastTokenAt = now;
    },
    hasVisibleToken() {
      return firstChunkAt > 0;
    },
    /**
     * @param {Record<string, any> | null} [usage=null]
     */
    finalize(usage = null) {
      const now = Date.now();
      stages.generation_total_ms = Math.max(0, now - startedAt);
      stages.generation_duration_ms = firstChunkAt > 0 ? Math.max(0, now - firstChunkAt) : 0;
      return {
        ...stages,
        chunk_count: chunkCount,
        task_category: taskCategory,
        ...(timeoutPhase ? { timeout_phase: timeoutPhase } : {}),
        ...(truncated ? { truncated: true } : {}),
        reasoning_tokens: Number(usage?.reasoningTokens ?? usage?.completion_tokens_details?.reasoning_tokens ?? 0) || 0,
        output_tokens: Number(usage?.completionTokens ?? usage?.completion_tokens ?? 0) || 0,
        prompt_tokens: Number(usage?.promptTokens ?? usage?.prompt_tokens ?? 0) || 0
      };
    }
  };
}

/**
 * Resolve tiered reasoning parameters (`low` default, `high` for explicit thinking/deep tasks).
 * Never forces `max` on all normal queries to avoid multi-minute latency spikes.
 * @param {object} [params]
 * @param {string} [params.model='']
 * @param {boolean} [params.thinkingMode=false]
 * @param {boolean} [params.isDeepTask=false]
 * @param {string} [params.taskCategory='chat']
 * @param {boolean} [params.hasImageAttachments=false]
 */
export function resolveNvidiaReasoningConfig({
  model = '',
  thinkingMode = false,
  isDeepTask = false,
  taskCategory = TASK_CATEGORIES.CHAT,
  hasImageAttachments = false
} = {}) {
  const clean = String(model || '').trim().toLowerCase();
  const isReasoningCapable = /(kimi-k3|nemotron|deepseek-r1|qwq|o1|o3|thinking)/i.test(clean);
  const effort = (thinkingMode || isDeepTask) ? 'high' : 'low';
  const recommendedMaxTokens = resolveAdaptiveMaxTokens({
    taskCategory,
    thinkingMode,
    isDeepTask
  });
  const suppressImageReasoningEffort = Boolean(hasImageAttachments && isNvidiaVisionCapableModel(clean) && !thinkingMode && !isDeepTask);
  return {
    isReasoningCapable,
    reasoningEffort: (isReasoningCapable && !suppressImageReasoningEffort) ? effort : undefined,
    recommendedMaxTokens
  };
}

/**
 * Resolve unified NVIDIA NIM configuration shared identically by Pro and Admin.
 * Text route: NVIDIA_MODEL_PRIMARY (default nvidia/nemotron-3-ultra-550b-a55b) ->
 *   NVIDIA_MODEL_FALLBACK (default nvidia/nemotron-3.5-super-vl-120b-a12b) ->
 *   NVIDIA_MODEL_FALLBACK_2 (default z-ai/glm-5.3-flash).
 * Image route: NVIDIA_MODEL_IMAGE (default nvidia/nemotron-3.5-super-vl-120b-a12b) ->
 *   NVIDIA_MODEL_FALLBACK -> NVIDIA_MODEL_FALLBACK_2 (never routes images to text-only Nemotron Ultra).
 * Never reads separate per-tier model overrides (no NVIDIA_MODEL_PRO / NVIDIA_MODEL_ADMIN).
 * @param {Record<string, unknown>} [env]
 */
export function resolveNvidiaConfig(env = {}) {
  const apiKey = String(env?.NVIDIA_API_KEY || '').trim();
  const apiKeyConfigured = isConfiguredApiKeyValue(apiKey);
  const rawPrimary = String(env?.NVIDIA_MODEL_PRIMARY ?? env?.NVIDIA_MODEL ?? '').trim();
  const rawImage = String(env?.NVIDIA_MODEL_IMAGE ?? '').trim();
  const rawFallback = String(env?.NVIDIA_MODEL_FALLBACK ?? '').trim();
  const rawFallback2 = String(env?.NVIDIA_MODEL_FALLBACK_2 ?? '').trim();

  const isPrimaryPlaceholder = /^MY_NVIDIA_MODEL|^YOUR_NVIDIA_MODEL/i.test(rawPrimary);
  const isImagePlaceholder = /^MY_NVIDIA_MODEL|^YOUR_NVIDIA_MODEL/i.test(rawImage);
  const isFallbackPlaceholder = /^MY_NVIDIA_MODEL|^YOUR_NVIDIA_MODEL/i.test(rawFallback);
  const isFallback2Placeholder = /^MY_NVIDIA_MODEL|^YOUR_NVIDIA_MODEL/i.test(rawFallback2);

  const primaryModel = isPrimaryPlaceholder
    ? ''
    : (rawPrimary || DEFAULT_NVIDIA_PRIMARY_MODEL);
  const imageModel = isImagePlaceholder
    ? ''
    : (rawImage || DEFAULT_NVIDIA_IMAGE_MODEL);
  const fallbackModel = isFallbackPlaceholder
    ? ''
    : (rawFallback || DEFAULT_NVIDIA_FALLBACK_MODEL);
  const fallback2Model = isFallback2Placeholder
    ? ''
    : (rawFallback2 || DEFAULT_NVIDIA_FALLBACK_2_MODEL);

  const modelConfigured = isConfiguredNvidiaModel(primaryModel);
  const configured = apiKeyConfigured && modelConfigured;
  const baseUrl = resolveNvidiaBaseUrl(env?.NVIDIA_BASE_URL);
  const endpoint = `${baseUrl}/chat/completions`;
  const timeouts = resolveNvidiaTimeouts(env);
  const timeoutMs = timeouts.providerConnectionMs;

  const textModels = [];
  for (const m of [primaryModel, fallbackModel, fallback2Model]) {
    if (isConfiguredNvidiaModel(m) && !textModels.includes(m)) {
      textModels.push(m);
    }
  }

  const imageModels = [];
  for (const m of [imageModel, fallbackModel, fallback2Model]) {
    if (isConfiguredNvidiaModel(m) && isNvidiaVisionCapableModel(m) && !imageModels.includes(m)) {
      imageModels.push(m);
    }
  }

  return {
    provider: 'nvidia',
    configured,
    apiKeyConfigured,
    modelConfigured,
    apiKey,
    baseUrl,
    endpoint,
    model: primaryModel,
    primaryModel,
    imageModel,
    fallbackModel,
    fallback2Model,
    models: textModels,
    textModels,
    imageModels,
    timeoutMs,
    timeouts
  };
}

/**
 * Return a safe, user-friendly Indonesian 503 error message describing missing NVIDIA NIM configuration
 * without leaking secrets or internal paths.
 * @param {Record<string, unknown>} [env]
 * @returns {string}
 */
export function getMissingNvidiaConfigError(env = {}) {
  const cfg = resolveNvidiaConfig(env);
  if (!cfg.apiKeyConfigured && !cfg.modelConfigured) {
    return 'NVIDIA_API_KEY dan NVIDIA_MODEL_PRIMARY belum dikonfigurasi untuk paket Pro/Admin. Set secret NVIDIA_API_KEY dan variable NVIDIA_MODEL_PRIMARY di Cloudflare Worker terlebih dahulu.';
  }
  if (!cfg.apiKeyConfigured) {
    return 'NVIDIA_API_KEY belum dikonfigurasi untuk paket Pro/Admin. Set secret NVIDIA_API_KEY di Cloudflare Worker Secrets terlebih dahulu.';
  }
  if (!cfg.modelConfigured) {
    return 'NVIDIA_MODEL_PRIMARY belum dikonfigurasi untuk paket Pro/Admin. Set variable NVIDIA_MODEL_PRIMARY terlebih dahulu.';
  }
  return 'Konfigurasi NVIDIA NIM belum siap.';
}

/**
 * Server-verified package routing:
 * - Free: Primary Groq -> Fallback Gemini (never routes Free to NVIDIA).
 * - Pro / Admin: Primary NVIDIA NIM (NVIDIA_MODEL_PRIMARY) -> Fallback NVIDIA NIM (NVIDIA_MODEL_FALLBACK).
 *   Never silently falls back to Free/OpenAI/GPT; only honors an explicit NVIDIA_FALLBACK_PROVIDER if configured.
 *
 * @param {object} params
 * @param {boolean} [params.isAdminAI=false]
 * @param {boolean} [params.isProPlan=false]
 * @param {Record<string, unknown>} [params.env={}]
 * @returns {Array<'nvidia' | 'groq' | 'gemini' | 'openai'>}
 */
export function resolveTierProviderOrder({
  isAdminAI = false,
  isProPlan = false,
  env = {}
} = {}) {
  const groqConfigured = isConfiguredApiKeyValue(env?.GROQ_API_KEY);
  const openaiConfigured = isConfiguredApiKeyValue(env?.OPENAI_API_KEY);
  const geminiConfigured = isConfiguredApiKeyValue(env?.GEMINI_API_KEY);
  const nvidiaCfg = resolveNvidiaConfig(env);

  const verifiedPlan = isAdminAI ? 'admin' : (isProPlan ? 'pro' : 'free');

  switch (verifiedPlan) {
    case 'free':
      return ['groq', 'gemini'].filter((provider) => {
        if (provider === 'groq') return groqConfigured;
        if (provider === 'gemini') return geminiConfigured;
        return false;
      });

    case 'pro':
    case 'admin': {
      const order = [];
      if (nvidiaCfg.configured) {
        order.push('nvidia');
      }
      // Explicit fallback provider override only (never silently switch Pro/Admin to Free/OpenAI).
      const explicitFallback = String(env?.NVIDIA_FALLBACK_PROVIDER || '').trim().toLowerCase();
      if (explicitFallback === 'gemini' && geminiConfigured) {
        order.push('gemini');
      } else if (explicitFallback === 'openai' && openaiConfigured) {
        order.push('openai');
      } else if (explicitFallback === 'groq' && groqConfigured) {
        order.push('groq');
      }
      return order;
    }

    default:
      return [];
  }
}

/**
 * Convert conversation history entries into OpenAI-compatible messages suitable for NVIDIA NIM,
 * preserving reasoning_content & tool_calls in multi-turn tool chains and optional image attachments.
 * Never attaches `image_url` blocks if the target model is text-only Nemotron.
 *
 * @param {object} params
 * @param {string} params.systemPrompt
 * @param {Array<Record<string, any>>} params.historyMessages
 * @param {Array<{ name: string; mimeType: string; mediaKind: string; dataBase64: string }>} [params.mediaParts=[]]
 * @param {string} [params.model='']
 * @returns {Array<Record<string, any>>}
 */
export function buildNvidiaMessages({ systemPrompt, historyMessages = [], mediaParts = [], model = '' } = {}) {
  const out = [];
  if (systemPrompt && String(systemPrompt).trim()) {
    out.push({ role: 'system', content: String(systemPrompt) });
  }

  const allowImages = isNvidiaVisionCapableModel(model || DEFAULT_NVIDIA_IMAGE_MODEL);
  const imageMedia = allowImages && Array.isArray(mediaParts)
    ? mediaParts.filter((m) => m && m.mediaKind === 'image' && m.dataBase64 && m.mimeType)
    : [];

  for (let i = 0; i < historyMessages.length; i++) {
    const m = historyMessages[i];
    if (!m) continue;
    const rawRole = String(m.role || '').trim().toLowerCase();
    const role = rawRole === 'model' ? 'assistant' : (rawRole === 'assistant' || rawRole === 'tool' || rawRole === 'system' ? rawRole : 'user');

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

    const isLastUserMessage = role === 'user' && i === historyMessages.length - 1;
    const textContent = typeof m.content === 'string'
      ? m.content
      : (Array.isArray(m.parts) ? m.parts.map((p) => p?.text || '').join('\n') : String(m.content || ''));

    if (isLastUserMessage && imageMedia.length > 0) {
      const contentParts = [{ type: 'text', text: textContent || 'Analyze the attached image(s) using the active response language.' }];
      for (const img of imageMedia) {
        const rawMime = String(img.mimeType || 'image/png').trim().toLowerCase();
        const normalizedMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
        const rawB64 = String(img.dataBase64 || '').trim();
        const cleanB64 = rawB64.startsWith('data:') && rawB64.includes(';base64,')
          ? rawB64.slice(rawB64.indexOf(';base64,') + 8).replace(/\s+/g, '')
          : rawB64.replace(/\s+/g, '');
        if (!cleanB64) continue;
        contentParts.push({
          type: 'image_url',
          image_url: {
            url: `data:${normalizedMime};base64,${cleanB64}`
          }
        });
      }
      out.push({ role: 'user', content: contentParts });
    } else {
      out.push({ role, content: textContent });
    }
  }

  return out;
}

/**
 * Build a minimal, maximally compatible NVIDIA NIM OpenAI-compatible request payload.
 * Avoids unsupported model-specific flags (e.g. stream_options combined with tools, custom thinking flags)
 * unless explicitly requested via safe supported fields.
 *
 * @param {object} params
 * @param {string} params.model
 * @param {Array<Record<string, any>>} params.messages
 * @param {boolean} [params.stream=true]
 * @param {Array<Record<string, any>>} [params.tools]
 * @param {string | Record<string, any>} [params.toolChoice]
 * @param {number} [params.maxTokens]
 * @param {number} [params.temperature]
 * @param {Record<string, any>} [params.responseFormat]
 * @param {string} [params.reasoningEffort]
 * @param {boolean} [params.disableChatTemplateKwargs=false]
 * @param {boolean} [params.disableReasoningEffort=false]
 * @returns {Record<string, any>}
 */
export function buildNvidiaChatPayload({
  model = '',
  messages = [],
  stream = true,
  tools = undefined,
  toolChoice = undefined,
  maxTokens = undefined,
  temperature = undefined,
  responseFormat = undefined,
  reasoningEffort = undefined,
  disableChatTemplateKwargs = false,
  disableReasoningEffort = false
} = {}) {
  const cleanModel = String(model || '').trim();
  const payload = {
    model: cleanModel,
    messages,
    stream: Boolean(stream)
  };

  if (Number.isFinite(Number(temperature))) {
    payload.temperature = Number(temperature);
  }
  const hasTools = Array.isArray(tools) && tools.length > 0;
  if (hasTools) {
    payload.tools = tools;
    if (toolChoice) {
      payload.tool_choice = toolChoice;
    }
  }
  if (!disableReasoningEffort && (reasoningEffort === 'low' || reasoningEffort === 'medium' || reasoningEffort === 'high')) {
    payload.reasoning_effort = reasoningEffort;
  }
  if (!disableChatTemplateKwargs && hasTools && isNvidiaNemotronModel(cleanModel) && !isNvidiaVisionCapableModel(cleanModel)) {
    payload.chat_template_kwargs = {
      enable_thinking: true,
      force_nonempty_content: true
    };
  }
  if (Number.isFinite(Number(maxTokens)) && Number(maxTokens) > 0) {
    payload.max_tokens = Math.floor(Number(maxTokens));
  }
  if (responseFormat && typeof responseFormat === 'object') {
    payload.response_format = responseFormat;
  }

  return payload;
}

/**
 * Normalize token usage metadata across providers so billing/analytics/SSE record consistent counts.
 * @param {string} provider
 * @param {string} model
 * @param {Record<string, any> | null | undefined} rawUsage
 * @returns {Record<string, any> | null}
 */
export function normalizeProviderUsage(provider, model, rawUsage) {
  if (!rawUsage || typeof rawUsage !== 'object') return null;

  const promptTokens = Number(
    rawUsage.prompt_tokens ??
    rawUsage.input_tokens ??
    rawUsage.promptTokenCount ??
    rawUsage.promptTokens ??
    0
  );
  const completionTokens = Number(
    rawUsage.completion_tokens ??
    rawUsage.output_tokens ??
    rawUsage.candidatesTokenCount ??
    rawUsage.candidateTokens ??
    rawUsage.completionTokens ??
    0
  );
  const reasoningTokens = Number(
    rawUsage.completion_tokens_details?.reasoning_tokens ??
    rawUsage.output_tokens_details?.reasoning_tokens ??
    rawUsage.thoughtsTokenCount ??
    rawUsage.reasoningTokens ??
    0
  );
  const totalTokens = Number(
    rawUsage.total_tokens ??
    rawUsage.totalTokenCount ??
    rawUsage.totalTokens ??
    (promptTokens + completionTokens)
  );

  return {
    provider: String(provider || 'nvidia'),
    model: String(model || ''),
    promptTokens: Number.isFinite(promptTokens) ? promptTokens : 0,
    completionTokens: Number.isFinite(completionTokens) ? completionTokens : 0,
    candidateTokens: Number.isFinite(completionTokens) ? completionTokens : 0,
    reasoningTokens: Number.isFinite(reasoningTokens) ? reasoningTokens : 0,
    totalTokens: Number.isFinite(totalTokens) ? totalTokens : 0,
    prompt_tokens: Number.isFinite(promptTokens) ? promptTokens : 0,
    completion_tokens: Number.isFinite(completionTokens) ? completionTokens : 0,
    total_tokens: Number.isFinite(totalTokens) ? totalTokens : 0
  };
}

/**
 * Detect specific unsupported parameter errors returned by some NVIDIA NIM model containers
 * (e.g. tools/function calling, response_format, or multimodal image_url).
 * @param {number} status
 * @param {string} rawBody
 * @returns {'tools' | 'response_format' | 'image_url' | 'chat_template_kwargs' | ''}
 */
export function detectNvidiaUnsupportedCapability(status, rawBody) {
  if (status !== 400 && status !== 422) return '';
  const text = String(rawBody || '');
  if (/\b(reasoning_effort)\b/i.test(text) && /(not supported|unsupported|invalid|unknown|unexpected|extra_forbidden|not allowed|unrecognized)/i.test(text)) {
    return 'reasoning_effort';
  }
  if (/\b(chat_template_kwargs|force_nonempty_content|enable_thinking|extra_body)\b/i.test(text) && /(not supported|unsupported|invalid|unknown|unexpected|extra_forbidden|not allowed|unrecognized)/i.test(text)) {
    return 'chat_template_kwargs';
  }
  if (
    /\b(tool_use_failed|failed_generation)\b/i.test(text) ||
    /failed to call a function/i.test(text) ||
    (/\b(tools?|tool_choice|function.?call|tool calling)\b/i.test(text) && /(not supported|unsupported|invalid|unknown|unexpected|extra_forbidden|not allowed|unrecognized)/i.test(text))
  ) {
    return 'tools';
  }
  if (/\b(response_format|json_object|json_schema)\b/i.test(text) && /(not supported|unsupported|invalid|unknown|not allowed)/i.test(text)) {
    return 'response_format';
  }
  if (/\b(image_url|multimodal|vision|image input)\b/i.test(text) || /expected a string.*messages\[\d+\]\.content/i.test(text)) {
    return 'image_url';
  }
  return '';
}

/**
 * Format safe, friendly Indonesian error messages for NVIDIA NIM API errors without leaking secrets.
 * @param {number} status
 * @param {string} rawBody
 * @param {string} [modelName='']
 * @param {string} [apiKeyToRedact='']
 * @returns {string}
 */
export function parseNvidiaErrorResponse(status, rawBody, modelName = '', apiKeyToRedact = '') {
  let errMsg = '';
  let errCode = '';
  try {
    const parsed = JSON.parse(String(rawBody || ''));
    errMsg = String(parsed?.error?.message || parsed?.detail || parsed?.message || '');
    errCode = String(parsed?.error?.code || parsed?.error?.type || parsed?.status || '');
  } catch {
    errMsg = String(rawBody || '').slice(0, 220);
  }
  const safeDetail = redactWebSearchSecret(errMsg, apiKeyToRedact)
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]');

  if (status === 401 || /invalid api key|unauthorized|authentication|invalid_api_key/i.test(`${errCode} ${safeDetail}`)) {
    return 'API key NVIDIA NIM ditolak atau belum valid. Cek `NVIDIA_API_KEY` di Cloudflare Worker Secrets ya.';
  }
  if (status === 403 || /forbidden|access denied|permission|not authorized/i.test(`${errCode} ${safeDetail}`)) {
    return 'Akses ke model/API NVIDIA NIM ditolak (403). Pastikan `NVIDIA_API_KEY` aktif dan memiliki izin akses model tersebut.';
  }
  if (status === 429 || /rate limit|quota|too many requests|credit/i.test(`${errCode} ${safeDetail}`)) {
    return 'Limit request atau kuota NVIDIA NIM API lagi penuh! Tunggu sebentar lalu coba lagi.';
  }
  if (status === 404 || /model.*not found|does not exist|unknown model|not found/i.test(`${errCode} ${safeDetail}`)) {
    return `Model NVIDIA NIM (${modelName || 'NVIDIA_MODEL'}) tidak ditemukan atau belum tersedia. Cek konfigurasi \`NVIDIA_MODEL\`.`;
  }
  const unsupported = detectNvidiaUnsupportedCapability(status, rawBody);
  if (unsupported === 'tools') {
    return `Model NVIDIA NIM (${modelName || 'NVIDIA_MODEL'}) tidak mendukung parameter tool calling.`;
  }
  if (unsupported === 'image_url') {
    return `Model NVIDIA NIM (${modelName || 'NVIDIA_MODEL'}) tidak mendukung input gambar langsung (multimodal). Kirim kode atau teks error secara langsung ya.`;
  }
  if (status === 400 || status === 422) {
    return `Request ditolak NVIDIA NIM API (${safeDetail || 'parameter atau format pesan tidak didukung model'}).`;
  }
  if (status >= 500) {
    return `Server NVIDIA NIM API sedang gangguan (${status}). Pencet "Coba Lagi" sebentar lagi ya.`;
  }
  return `NVIDIA NIM API error (${status || 'unknown'}): ${safeDetail || 'Gagal memproses respons.'}`;
}

/**
 * Accumulate OpenAI-style delta.tool_calls fragments during SSE streaming.
 * Tolerates NVIDIA NIM backends that omit `index` or deliver arguments in one final chunk.
 * @param {Map<number, { id: string; type: string; function: { name: string; arguments: string } }>} toolCallsMap
 * @param {Array<Record<string, any>>} deltaToolCalls
 */
export function mergeStreamToolCallDeltas(toolCallsMap, deltaToolCalls) {
  if (!Array.isArray(deltaToolCalls)) return;
  for (const tc of deltaToolCalls) {
    if (!tc || typeof tc !== 'object') continue;
    let idx = Number.isInteger(tc.index) ? tc.index : 0;
    if (!Number.isInteger(tc.index) && tc.id) {
      let matchedIdx = -1;
      for (const [k, existingItem] of toolCallsMap.entries()) {
        if (existingItem.id === tc.id) {
          matchedIdx = k;
          break;
        }
      }
      if (matchedIdx !== -1) {
        idx = matchedIdx;
      } else if (toolCallsMap.has(idx) && toolCallsMap.get(idx).id !== tc.id) {
        idx = toolCallsMap.size;
      }
    }
    const existing = toolCallsMap.get(idx) || {
      id: String(tc.id || `call_${idx}_${Date.now()}`),
      type: 'function',
      function: { name: '', arguments: '' }
    };
    if (tc.id) existing.id = String(tc.id);
    if (tc.type) existing.type = String(tc.type);
    if (tc.function?.name) existing.function.name += String(tc.function.name);
    if (typeof tc.function?.arguments === 'string') {
      existing.function.arguments += tc.function.arguments;
    } else if (tc.function?.arguments && typeof tc.function.arguments === 'object') {
      existing.function.arguments = JSON.stringify(tc.function.arguments);
    }
    toolCallsMap.set(idx, existing);
  }
}

/**
 * Normalize accumulated or non-streaming tool_calls into valid OpenAI assistant tool_calls objects.
 * @param {Map<number, any> | Array<any>} toolCallsSource
 * @returns {Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>}
 */
export function normalizeAssistantToolCalls(toolCallsSource) {
  const entries = toolCallsSource instanceof Map
    ? Array.from(toolCallsSource.entries()).sort((a, b) => a[0] - b[0]).map(([, tc]) => tc)
    : (Array.isArray(toolCallsSource) ? toolCallsSource : []);
  const out = [];
  for (let i = 0; i < entries.length; i++) {
    const tc = entries[i];
    if (!tc || typeof tc !== 'object') continue;
    const fnName = String(tc.function?.name || tc.name || '').trim();
    if (!fnName) continue;
    const rawArgs = tc.function?.arguments ?? tc.arguments ?? '{}';
    const argsStr = typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs);
    out.push({
      id: String(tc.id || `call_${i}_${Date.now()}`),
      type: 'function',
      function: {
        name: fnName,
        arguments: argsStr || '{}'
      }
    });
  }
  return out;
}

/**
 * Extract text string cleanly from OpenAI-compatible `content` fields
 * (supports string, array of `{ type: 'text'|'output_text', text }`, or single `{ text|content }` object).
 * @param {unknown} rawContent
 * @returns {string}
 */
export function extractOpenAiCompatTextParts(rawContent) {
  if (typeof rawContent === 'string') return rawContent;
  if (Array.isArray(rawContent)) {
    let out = '';
    for (const part of rawContent) {
      if (typeof part === 'string') {
        out += part;
        continue;
      }
      if (!part || typeof part !== 'object') continue;
      const type = String(part.type || '').toLowerCase();
      if (type === 'reasoning' || type === 'thinking' || type === 'tool_use' || type === 'tool_call') continue;
      if (typeof part.text === 'string') {
        out += part.text;
      } else if (part.text && typeof part.text === 'object' && typeof part.text.value === 'string') {
        out += part.text.value;
      } else if (typeof part.content === 'string') {
        out += part.content;
      }
    }
    return out;
  }
  if (rawContent && typeof rawContent === 'object') {
    if (typeof rawContent.text === 'string') return rawContent.text;
    if (rawContent.text && typeof rawContent.text === 'object' && typeof rawContent.text.value === 'string') {
      return rawContent.text.value;
    }
    if (typeof rawContent.value === 'string') return rawContent.value;
    if (typeof rawContent.content === 'string') return rawContent.content;
  }
  return '';
}

/**
 * Stateful SSE frame decoder supporting CRLF, multi-line `data:` blocks, `event:` names,
 * `: keepalive` comments, non-SSE raw line fallback, and clean EOF flush.
 */
export function createSseEventDecoder() {
  let lineBuffer = '';
  let currentEvent = '';
  let currentDataLines = [];
  let inSseBlock = false;

  const flushBlock = (out) => {
    if (currentDataLines.length > 0) {
      out.push({
        type: 'sse',
        event: currentEvent || 'message',
        data: currentDataLines.join('\n')
      });
    }
    currentEvent = '';
    currentDataLines = [];
    inSseBlock = false;
  };

  const handleLine = (rawLine, out) => {
    const line = String(rawLine || '').replace(/\r$/, '');
    if (line === '') {
      flushBlock(out);
      return;
    }
    if (line.startsWith(':')) {
      inSseBlock = true;
      out.push({ type: 'comment', raw: line.slice(1).trim() });
      return;
    }
    if (line.startsWith('event:')) {
      inSseBlock = true;
      currentEvent = line.slice(6).trim();
      return;
    }
    if (line.startsWith('id:') || line.startsWith('retry:')) {
      inSseBlock = true;
      return;
    }
    if (line.startsWith('data:')) {
      inSseBlock = true;
      const val = line.slice(5);
      currentDataLines.push(val.startsWith(' ') ? val.slice(1) : val);
      return;
    }
    if (!inSseBlock) {
      out.push({ type: 'raw', line });
    }
  };

  return {
    push(chunkText) {
      const out = [];
      lineBuffer += String(chunkText || '');
      const parts = lineBuffer.split('\n');
      lineBuffer = parts.pop() ?? '';
      for (const part of parts) {
        handleLine(part, out);
      }
      return out;
    },
    flush() {
      const out = [];
      if (lineBuffer.length > 0) {
        handleLine(lineBuffer, out);
        lineBuffer = '';
      }
      flushBlock(out);
      return out;
    }
  };
}

export const INTERRUPTED_STREAM_MARKER = '_(Stream terputus sebelum selesai)_';
const INTERRUPTED_STREAM_MARKER_REGEX = /(?:\r?\n)*_\(Stream terputus(?:\s+sebelum\s+selesai)?\)_\s*$/gi;

export function hasInterruptedStreamMarker(text) {
  return /_\(Stream terputus(?:\s+sebelum\s+selesai)?\)_\s*$/i.test(String(text || ''));
}

export function stripInterruptedStreamMarkers(text) {
  return String(text || '').replace(INTERRUPTED_STREAM_MARKER_REGEX, '').replace(/\s+$/g, (ws) => (ws.includes('\n') ? '\n' : ws));
}

export function hasUnclosedCodeFence(text) {
  const clean = stripInterruptedStreamMarkers(text);
  const lines = clean.split(/\r?\n/);
  let openFenceLen = 0;
  let openFenceChar = '';
  for (const line of lines) {
    const trimmed = line.trimStart();
    const m = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
    if (!m) continue;
    const fence = m[1];
    const rest = m[2] || '';
    if (!openFenceChar) {
      openFenceChar = fence[0];
      openFenceLen = fence.length;
    } else if (fence[0] === openFenceChar && fence.length >= openFenceLen && !rest.trim()) {
      openFenceChar = '';
      openFenceLen = 0;
    }
  }
  return openFenceChar !== '';
}

/**
 * Strip overlapping prefix from a continuation chunk so resuming mid-sentence or mid-codeblock
 * never duplicates the trailing fragment already delivered before disconnect.
 * @param {string} existingText
 * @param {string} continuationText
 * @returns {string}
 */
export function stripContinuationOverlap(existingText, continuationText) {
  const base = stripInterruptedStreamMarkers(existingText);
  let cont = String(continuationText || '');
  if (!base || !cont) return cont;

  if (hasUnclosedCodeFence(base)) {
    const redundantOpenFence = cont.match(/^\s*```[a-z0-9_+-]*\r?\n/i);
    if (redundantOpenFence) {
      cont = cont.slice(redundantOpenFence[0].length);
    }
  }

  const maxWindow = Math.min(420, base.length, cont.length);
  const baseTail = base.slice(-maxWindow);

  // 1. Direct exact suffix-prefix overlap (min 6 chars to avoid accidental short-token collision)
  for (let len = maxWindow; len >= 6; len -= 1) {
    if (cont.startsWith(baseTail.slice(-len))) {
      return cont.slice(len);
    }
  }

  // 2. Boundary-tolerant overlap (handles model emitting leading newline/spaces before repeating tail)
  const contTrimmedStart = cont.replace(/^[ \t\r\n]+/, '');
  const trimmedOffset = cont.length - contTrimmedStart.length;
  if (trimmedOffset > 0 && contTrimmedStart.length >= 8) {
    const maxTrimWindow = Math.min(420, base.length, contTrimmedStart.length);
    const tailTrimmed = base.slice(-maxTrimWindow);
    for (let len = maxTrimWindow; len >= 8; len -= 1) {
      if (contTrimmedStart.startsWith(tailTrimmed.slice(-len))) {
        return contTrimmedStart.slice(len);
      }
    }
  }

  return cont;
}

export function mergeContinuationText(existingText, continuationText) {
  const base = stripInterruptedStreamMarkers(existingText);
  const cleanSuffix = stripContinuationOverlap(base, continuationText);
  if (!cleanSuffix) return base;
  if (!base) return cleanSuffix;
  return `${base}${cleanSuffix}`;
}

export function buildContinuationSystemPrompt(existingText) {
  const cleanExisting = stripInterruptedStreamMarkers(existingText);
  const tailSnippet = cleanExisting.slice(-360);
  const unclosedFence = hasUnclosedCodeFence(cleanExisting);
  return [
    'MODE LANJUTKAN GENERASI (SEAMLESS CONTINUATION):',
    'Respons assistant sebelumnya terputus di tengah stream sebelum selesai.',
    'Tugasmu: lanjutkan respons PERSIS dari karakter terakhir potongan sebelumnya sampai tuntas.',
    'ATURAN KETAT:',
    '1. DILARANG mengulang kata pengantar, judul, daftar, atau kode yang sudah tertulis sebelumnya.',
    '2. Jangan memulai ulang blok kode ``` baru jika blok kode sebelumnya masih terbuka — langsung tulis baris kode berikutnya dan tutup ``` hanya di akhir blok tersebut.' + (unclosedFence ? ' (Catatan: blok kode sebelumnya MASIH TERBUKA).' : ''),
    '3. Jangan menulis catatan meta seperti "Baik, saya lanjutkan" atau menyisipkan teks "Stream terputus".',
    `Akhir teks sebelumnya untuk referensi sambungan tepat:\n<<<END_OF_PARTIAL>>>\n${tailSnippet}\n<<<CONTINUE_AFTER_THIS>>>`
  ].join('\n');
}

export function buildContinuationUserInstruction(existingText) {
  const cleanExisting = stripInterruptedStreamMarkers(existingText);
  const tailSnippet = cleanExisting.slice(-220);
  return [
    'Lanjutkan respons assistant sebelumnya tepat setelah potongan terakhir berikut TANPA mengulang bagian yang sudah ada dan tanpa pembukaan baru:',
    tailSnippet
  ].join('\n\n');
}

/**
 * Parse a non-streaming OpenAI/NVIDIA completion JSON payload (fallback when endpoint ignores stream: true).
 * @param {string | Record<string, any>} rawInput
 * @returns {{ ok: boolean; content: string; reasoning: string; toolCalls: Array<any>; finishReason: string; usage: any; errorMessage: string }}
 */
export function parseNonStreamingNvidiaCompletion(rawInput) {
  let parsed = null;
  if (rawInput && typeof rawInput === 'object') {
    parsed = rawInput;
  } else {
    try {
      parsed = JSON.parse(String(rawInput || ''));
    } catch {
      return { ok: false, content: '', reasoning: '', toolCalls: [], finishReason: '', usage: null, errorMessage: '' };
    }
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, content: '', reasoning: '', toolCalls: [], finishReason: '', usage: null, errorMessage: '' };
  }
  if (parsed?.error?.message) {
    return { ok: false, content: '', reasoning: '', toolCalls: [], finishReason: 'error', usage: null, errorMessage: String(parsed.error.message) };
  }
  const choice = Array.isArray(parsed.choices) ? parsed.choices[0] : null;
  if (!choice) {
    return { ok: false, content: '', reasoning: '', toolCalls: [], finishReason: '', usage: parsed.usage || null, errorMessage: '' };
  }
  const msg = choice.message || choice.delta || {};
  const rawContent = extractOpenAiCompatTextParts(msg.content);
  const { cleanText: content, extractedReasoning } = stripThinkTagsOutsideCodeFences(rawContent);
  const structuredReasoning = extractOpenAiCompatReasoningField(msg);
  const reasoning = [structuredReasoning, extractedReasoning].filter(Boolean).join('\n').trim();
  const toolCalls = normalizeAssistantToolCalls(msg.tool_calls);
  return {
    ok: true,
    content,
    reasoning,
    toolCalls,
    finishReason: String(choice.finish_reason || ''),
    usage: parsed.usage || null,
    errorMessage: ''
  };
}

function tryParseJsonCandidate(candidate) {
  const txt = String(candidate || '').trim();
  if (!txt) return { ok: false, value: null };
  try {
    return { ok: true, value: JSON.parse(txt) };
  } catch {
    // Tolerate minor trailing commas emitted by non-JSON-mode models
    const repairedCommas = txt.replace(/,\s*([}\]])/g, '$1');
    if (repairedCommas !== txt) {
      try {
        return { ok: true, value: JSON.parse(repairedCommas) };
      } catch {}
    }
    return { ok: false, value: null };
  }
}

function findBalancedJsonSpan(text) {
  const s = String(text || '');
  for (let start = 0; start < s.length; start += 1) {
    const ch = s[start];
    if (ch !== '{' && ch !== '[') continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < s.length; i += 1) {
      const c = s[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (c === '\\' && inString) {
        escaped = true;
        continue;
      }
      if (c === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (c === '{' || c === '[') depth += 1;
      else if (c === '}' || c === ']') {
        depth -= 1;
        if (depth === 0) {
          const parsed = tryParseJsonCandidate(s.slice(start, i + 1));
          if (parsed.ok) return parsed;
          break;
        }
      }
    }
  }
  return { ok: false, value: null };
}

/**
 * Extract JSON object from LLM response text, tolerating markdown code fences, prose, trailing commas, or <think> blocks.
 * @param {string} rawText
 * @returns {any}
 */
export function extractNvidiaJsonResponse(rawText) {
  let clean = String(rawText || '').trim();
  clean = clean.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

  const direct = tryParseJsonCandidate(clean);
  if (direct.ok) return direct.value;

  const fenceRegex = /```(?:json|json5|javascript|js)?\s*([\s\S]*?)```/gi;
  let match;
  while ((match = fenceRegex.exec(clean)) !== null) {
    const inside = String(match[1] || '').trim();
    const fencedDirect = tryParseJsonCandidate(inside);
    if (fencedDirect.ok) return fencedDirect.value;
    const fencedBalanced = findBalancedJsonSpan(inside);
    if (fencedBalanced.ok) return fencedBalanced.value;
  }

  const balanced = findBalancedJsonSpan(clean);
  if (balanced.ok) return balanced.value;

  const firstBrace = clean.indexOf('{');
  const lastBrace = clean.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const sliceAttempt = tryParseJsonCandidate(clean.slice(firstBrace, lastBrace + 1));
    if (sliceAttempt.ok) return sliceAttempt.value;
  }
  throw new Error('Respons JSON dari model AI tidak valid.');
}

function sleepWithAbort(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Dibatalkan oleh pengguna.'));
      return;
    }
    const timer = setTimeout(() => {
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Dibatalkan oleh pengguna.'));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function classifyNvidiaFailure(status, rawBody = '') {
  const text = String(rawBody || '');
  if (status === 401 || status === 403 || /invalid api key|unauthorized|authentication|invalid_api_key|forbidden|access denied|not authorized/i.test(text)) {
    return 'auth';
  }
  if (status === 429 || /rate limit|quota|too many requests|credit/i.test(text)) {
    return 'rate_limit';
  }
  if (status === 404 || /model.*not found|does not exist|unknown model|not found/i.test(text)) {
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
 * Perform an NVIDIA NIM chat completion request (streaming or non-streaming) with timeout,
 * AbortSignal propagation, and optional bounded retry. Defaults to maxRetries = 0 so
 * centralized failover switches from NVIDIA Primary to NVIDIA Fallback without redundant retries.
 * Never logs or exposes NVIDIA_API_KEY.
 *
 * @param {object} opts
 * @param {Record<string, unknown>} opts.env
 * @param {Record<string, any>} opts.payload
 * @param {AbortSignal} [opts.signal]
 * @param {number} [opts.maxRetries=0]
 */
export function shouldRetryNvidiaHttpStatus(status, errorCategory = '') {
  if (errorCategory === 'auth' || errorCategory === 'not_found' || errorCategory === 'bad_request' || errorCategory === 'aborted') {
    return false;
  }
  return status === 429 || status === 408 || status >= 500;
}

/**
 * Read next chunk from a ReadableStreamDefaultReader with a strict idle/TTFT timeout
 * and optional periodic heartbeat callbacks so SSE stays alive without hanging indefinitely.
 * @param {ReadableStreamDefaultReader<Uint8Array>} reader
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs]
 * @param {string} [opts.timeoutPhase='idle_stream']
 * @param {number} [opts.heartbeatIntervalMs=4500]
 * @param {(() => void) | null} [opts.onHeartbeat=null]
 * @param {AbortSignal | null} [opts.signal=null]
 */
export async function readStreamChunkWithWatchdog(reader, {
  timeoutMs = DEFAULT_NVIDIA_STREAM_IDLE_TIMEOUT_MS,
  timeoutPhase = 'idle_stream',
  heartbeatIntervalMs = 4500,
  onHeartbeat = null,
  signal = null
} = {}) {
  const effectiveTimeoutMs = Math.max(1500, Number(timeoutMs) || DEFAULT_NVIDIA_STREAM_IDLE_TIMEOUT_MS);
  let heartbeatTimer = null;
  let timeoutTimer = null;
  let abortListener = null;

  try {
    if (signal?.aborted) {
      const abortErr = new Error('Permintaan dihentikan oleh pengguna.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    if (typeof onHeartbeat === 'function' && heartbeatIntervalMs > 0) {
      heartbeatTimer = setInterval(() => {
        try {
          onHeartbeat();
        } catch {}
      }, heartbeatIntervalMs);
    }

    const racePromises = [reader.read()];
    racePromises.push(
      new Promise((_, reject) => {
        timeoutTimer = setTimeout(() => {
          const timeoutErr = new Error(
            timeoutPhase === 'first_token'
              ? `TTFT timeout (${effectiveTimeoutMs}ms)`
              : `Stream idle timeout (${effectiveTimeoutMs}ms)`
          );
          timeoutErr.code = 'STREAM_TIMEOUT';
          timeoutErr.timeoutPhase = timeoutPhase;
          reject(timeoutErr);
        }, effectiveTimeoutMs);
        if (signal && typeof signal.addEventListener === 'function') {
          abortListener = () => {
            const abortErr = new Error('Permintaan dihentikan oleh pengguna.');
            abortErr.name = 'AbortError';
            reject(abortErr);
          };
          signal.addEventListener('abort', abortListener, { once: true });
        }
      })
    );

    return await Promise.race(racePromises);
  } finally {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (timeoutTimer) clearTimeout(timeoutTimer);
    if (signal && abortListener && typeof signal.removeEventListener === 'function') {
      signal.removeEventListener('abort', abortListener);
    }
  }
}

/**
 * Perform an NVIDIA NIM chat completion request (streaming or non-streaming) with connection timeout,
 * AbortSignal propagation, and bounded exponential-backoff retries ONLY for retryable 429/5xx/network errors
 * (never retries 401/403/400 auth/bad-request errors).
 * Never logs or exposes NVIDIA_API_KEY.
 *
 * @param {object} opts
 * @param {Record<string, unknown>} opts.env
 * @param {Record<string, any>} opts.payload
 * @param {AbortSignal} [opts.signal]
 * @param {number} [opts.maxRetries=0]
 * @param {number} [opts.connectTimeoutMs]
 */
export async function callNvidiaChatCompletion({
  env = {},
  payload,
  signal = undefined,
  maxRetries = 0,
  connectTimeoutMs = undefined
} = {}) {
  const cfg = resolveNvidiaConfig(env);
  if (!cfg.configured) {
    return {
      ok: false,
      status: 503,
      rawStatus: 503,
      errorCategory: 'config',
      diagnosticCode: NVIDIA_DIAGNOSTIC_CODES.AI_PROVIDER_ERROR,
      friendlyError: getMissingNvidiaConfigError(env),
      unsupportedCapability: '',
      rawErrSnippet: '',
      config: cfg
    };
  }

  const activeModel = String(payload?.model || cfg.primaryModel).trim() || cfg.primaryModel;
  const effectiveConnectTimeout = Math.max(
    3000,
    Number(connectTimeoutMs) || cfg.timeouts?.providerConnectionMs || cfg.timeoutMs
  );

  let lastFailure = {
    ok: false,
    status: 502,
    rawStatus: 0,
    errorCategory: 'network',
    diagnosticCode: NVIDIA_DIAGNOSTIC_CODES.AI_PROVIDER_ERROR,
    friendlyError: 'Koneksi ke NVIDIA NIM API gagal.',
    unsupportedCapability: '',
    rawErrSnippet: '',
    config: cfg
  };

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) {
      return {
        ok: false,
        status: 499,
        rawStatus: 499,
        errorCategory: 'aborted',
        diagnosticCode: 'ABORTED',
        friendlyError: 'Permintaan dihentikan oleh pengguna.',
        unsupportedCapability: '',
        rawErrSnippet: '',
        config: cfg
      };
    }

    const abortController = new AbortController();
    const onParentAbort = () => abortController.abort();
    if (signal) signal.addEventListener('abort', onParentAbort, { once: true });
    const timeoutId = setTimeout(() => abortController.abort(), effectiveConnectTimeout);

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
      const retryAfterMs = parseRetryAfterMs(res.headers?.get?.('retry-after'), 10000);
      const errorCategory = classifyNvidiaFailure(res.status, rawErr);
      const unsupportedCapability = detectNvidiaUnsupportedCapability(res.status, rawErr);
      const friendlyError = parseNvidiaErrorResponse(res.status, rawErr, activeModel, cfg.apiKey);
      const safeDetailSnippet = redactWebSearchSecret(String(rawErr || ''), cfg.apiKey)
        .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
        .slice(0, 180);
      const isRetryableStatus = shouldRetryNvidiaHttpStatus(res.status, errorCategory);
      lastFailure = {
        ok: false,
        status: res.status === 429 ? 429 : (res.status >= 400 && res.status < 500 ? res.status : 502),
        rawStatus: res.status,
        errorCategory,
        diagnosticCode: res.status >= 500 || res.status === 429
          ? NVIDIA_DIAGNOSTIC_CODES.AI_PROVIDER_ERROR
          : NVIDIA_DIAGNOSTIC_CODES.NVIDIA_REQUEST_FAILED,
        friendlyError,
        unsupportedCapability,
        retryAfterMs,
        rawErrSnippet: safeDetailSnippet,
        config: cfg
      };

      if (!isRetryableStatus || attempt >= maxRetries) {
        return lastFailure;
      }
    } catch (err) {
      clearTimeout(timeoutId);
      if (signal) signal.removeEventListener('abort', onParentAbort);
      if (signal?.aborted) {
        return {
          ok: false,
          status: 499,
          rawStatus: 499,
          errorCategory: 'aborted',
          diagnosticCode: 'ABORTED',
          friendlyError: 'Permintaan dihentikan oleh pengguna.',
          unsupportedCapability: '',
          retryAfterMs: null,
          rawErrSnippet: '',
          config: cfg
        };
      }
      const msg = redactWebSearchSecret(err?.message || '', cfg.apiKey);
      const isTimeout = /abort|timeout/i.test(msg);
      lastFailure = {
        ok: false,
        status: isTimeout ? 504 : 502,
        rawStatus: 0,
        errorCategory: isTimeout ? 'timeout' : 'network',
        timeoutPhase: isTimeout ? 'connection' : '',
        diagnosticCode: isTimeout ? NVIDIA_DIAGNOSTIC_CODES.AI_PROVIDER_TIMEOUT : NVIDIA_DIAGNOSTIC_CODES.AI_PROVIDER_ERROR,
        friendlyError: isTimeout
          ? 'Koneksi ke NVIDIA NIM API timeout. Coba lagi bentar ya.'
          : 'Koneksi ke NVIDIA NIM API gagal. Coba lagi bentar ya.',
        unsupportedCapability: '',
        retryAfterMs: null,
        rawErrSnippet: msg.slice(0, 180),
        config: cfg
      };
      if (attempt >= maxRetries) {
        return lastFailure;
      }
    }

    try {
      const jitterMs = Math.floor(Math.random() * 200);
      const baseBackoffMs = Math.min(4000, 400 * (2 ** attempt) + jitterMs);
      const retryAfterWaitMs = Number.isFinite(Number(lastFailure?.retryAfterMs)) && Number(lastFailure.retryAfterMs) > 0
        ? Math.min(5000, Number(lastFailure.retryAfterMs))
        : 0;
      await sleepWithAbort(Math.max(baseBackoffMs, retryAfterWaitMs), signal);
    } catch {
      return {
        ok: false,
        status: 499,
        rawStatus: 499,
        errorCategory: 'aborted',
        diagnosticCode: 'ABORTED',
        friendlyError: 'Permintaan dihentikan oleh pengguna.',
        unsupportedCapability: '',
        retryAfterMs: null,
        rawErrSnippet: '',
        config: cfg
      };
    }
  }

  return lastFailure;
}
