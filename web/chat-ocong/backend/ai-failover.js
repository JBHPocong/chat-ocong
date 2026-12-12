import { redactAllProviderSecrets } from './web-search-provider.js';
import {
  isConfiguredApiKeyValue,
  resolveNvidiaConfig,
  getMissingNvidiaConfigError
} from './nvidia-provider.js';
import { resolveGroqConfig } from './groq-provider.js';
import { resolveGeminiConfig } from './gemini-provider.js';

export const DEFAULT_CIRCUIT_FAILURE_THRESHOLD = 3;
export const DEFAULT_CIRCUIT_COOLDOWN_MS = 30000;
export const DEFAULT_CIRCUIT_WINDOW_MS = 60000;

const CIRCUIT_TRIPPING_CATEGORIES = new Set([
  'rate_limit',
  'server_error',
  'timeout',
  'network',
  'not_found',
  'stream_error',
  'empty_stream',
  'invalid_response'
]);

const NON_FAILOVER_CLIENT_CATEGORIES = new Set([
  'aborted',
  'bad_attachment',
  'client_validation'
]);

const circuitStore = new Map();

function getCircuitKey(provider, model) {
  return `${String(provider || '').trim().toLowerCase()}:${String(model || '').trim()}`;
}

function getCircuitSettings(env = null) {
  const threshold = Math.max(2, Math.min(20, Number(env?.AI_CIRCUIT_FAILURE_THRESHOLD) || DEFAULT_CIRCUIT_FAILURE_THRESHOLD));
  const cooldownMs = Math.max(1000, Math.min(300000, Number(env?.AI_CIRCUIT_COOLDOWN_MS) || DEFAULT_CIRCUIT_COOLDOWN_MS));
  const windowMs = Math.max(5000, Math.min(600000, Number(env?.AI_CIRCUIT_WINDOW_MS) || DEFAULT_CIRCUIT_WINDOW_MS));
  return { threshold, cooldownMs, windowMs };
}

function ensureCircuitEntry(key) {
  let entry = circuitStore.get(key);
  if (!entry) {
    entry = {
      key,
      state: 'CLOSED',
      consecutiveFailures: 0,
      failureTimestamps: [],
      openUntil: 0,
      openedAt: 0,
      lastFailureAt: 0,
      lastSuccessAt: 0,
      lastErrorCategory: '',
      halfOpenProbeInFlight: false
    };
    circuitStore.set(key, entry);
  }
  return entry;
}

/**
 * Inspect per-provider:model circuit breaker state (`CLOSED` | `OPEN` | `HALF_OPEN`).
 * Transitions `OPEN` -> `HALF_OPEN` automatically once cooldown expires.
 * @param {object} [params]
 * @param {string} [params.provider]
 * @param {string} [params.model]
 * @param {number} [params.now]
 * @param {Record<string, unknown> | null} [params.env]
 */
export function getCircuitState({ provider = '', model = '', now = Date.now(), env = null } = {}) {
  const key = getCircuitKey(provider, model);
  const { windowMs } = getCircuitSettings(env);
  const entry = ensureCircuitEntry(key);
  entry.failureTimestamps = entry.failureTimestamps.filter((ts) => now - ts <= windowMs);

  if (entry.state === 'OPEN' && now >= entry.openUntil) {
    entry.state = 'HALF_OPEN';
    entry.halfOpenProbeInFlight = false;
  }

  return {
    key,
    state: entry.state,
    consecutiveFailures: entry.consecutiveFailures,
    failuresInWindow: entry.failureTimestamps.length,
    openUntil: entry.openUntil,
    cooldownRemainingMs: entry.state === 'OPEN' ? Math.max(0, entry.openUntil - now) : 0,
    lastFailureAt: entry.lastFailureAt,
    lastSuccessAt: entry.lastSuccessAt,
    lastErrorCategory: entry.lastErrorCategory,
    halfOpenProbeInFlight: Boolean(entry.halfOpenProbeInFlight)
  };
}

/**
 * Record successful upstream completion/response for a provider:model circuit.
 * @param {object} [params]
 * @param {string} [params.provider]
 * @param {string} [params.model]
 * @param {number} [params.now]
 */
export function recordCircuitSuccess({ provider = '', model = '', now = Date.now() } = {}) {
  const key = getCircuitKey(provider, model);
  const entry = ensureCircuitEntry(key);
  entry.state = 'CLOSED';
  entry.consecutiveFailures = 0;
  entry.failureTimestamps = [];
  entry.openUntil = 0;
  entry.openedAt = 0;
  entry.lastSuccessAt = now;
  entry.lastErrorCategory = '';
  entry.halfOpenProbeInFlight = false;
  return getCircuitState({ provider, model, now });
}

/**
 * Record an upstream transient/availability failure for a provider:model circuit.
 * Auth, aborted, and bad client input errors NEVER trip the circuit.
 * @param {object} [params]
 * @param {string} [params.provider]
 * @param {string} [params.model]
 * @param {string} [params.errorCategory]
 * @param {number | null} [params.retryAfterMs]
 * @param {number} [params.now]
 * @param {Record<string, unknown> | null} [params.env]
 */
export function recordCircuitFailure({
  provider = '',
  model = '',
  errorCategory = 'server_error',
  retryAfterMs = null,
  now = Date.now(),
  env = null
} = {}) {
  const category = String(errorCategory || 'server_error').trim().toLowerCase();
  if (!CIRCUIT_TRIPPING_CATEGORIES.has(category)) {
    return getCircuitState({ provider, model, now, env });
  }

  const key = getCircuitKey(provider, model);
  const { threshold, cooldownMs, windowMs } = getCircuitSettings(env);
  const entry = ensureCircuitEntry(key);
  if (entry.state === 'OPEN' && now >= entry.openUntil) {
    entry.state = 'HALF_OPEN';
  }

  entry.failureTimestamps = entry.failureTimestamps.filter((ts) => now - ts <= windowMs);
  entry.failureTimestamps.push(now);
  entry.consecutiveFailures += 1;
  entry.lastFailureAt = now;
  entry.lastErrorCategory = category;

  const shouldOpen =
    entry.state === 'HALF_OPEN' ||
    entry.consecutiveFailures >= threshold ||
    entry.failureTimestamps.length >= threshold + 1;

  if (shouldOpen) {
    const effectiveCooldown = Math.max(
      cooldownMs,
      Math.min(120000, Number(retryAfterMs) || 0)
    );
    entry.state = 'OPEN';
    entry.openedAt = now;
    entry.openUntil = now + effectiveCooldown;
    entry.halfOpenProbeInFlight = false;
  }

  return getCircuitState({ provider, model, now, env });
}

/**
 * Order non-BYOK provider candidates using circuit breaker health so OPEN primary models
 * skip directly to healthy fallbacks during cooldown while permitting single HALF_OPEN probes.
 * @param {any[]} [candidates]
 * @param {object} [options]
 * @param {number} [options.now]
 * @param {Record<string, unknown> | null} [options.env]
 */
export function orderCandidatesWithCircuitBreaker(candidates = [], { now = Date.now(), env = null } = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return {
      orderedCandidates: [],
      skippedOpen: [],
      circuitFailover: false,
      circuitStates: []
    };
  }

  if (candidates[0]?.isByok) {
    return {
      orderedCandidates: [...candidates],
      skippedOpen: [],
      circuitFailover: false,
      circuitStates: []
    };
  }

  const eligible = [];
  const openSkipped = [];
  const circuitStates = [];

  for (const candidate of candidates) {
    const status = getCircuitState({ provider: candidate.provider, model: candidate.model, now, env });
    circuitStates.push({ key: status.key, state: status.state, cooldownRemainingMs: status.cooldownRemainingMs });

    if (status.state === 'OPEN') {
      openSkipped.push({ candidate, status });
      continue;
    }

    if (status.state === 'HALF_OPEN') {
      const entry = ensureCircuitEntry(status.key);
      if (entry.halfOpenProbeInFlight) {
        openSkipped.push({ candidate, status });
        continue;
      }
      entry.halfOpenProbeInFlight = true;
    }

    eligible.push(candidate);
  }

  if (eligible.length === 0 && openSkipped.length > 0) {
    // Emergency recovery probe: pick the open candidate whose cooldown expired soonest
    const sortedOpen = [...openSkipped].sort((a, b) => a.status.openUntil - b.status.openUntil);
    return {
      orderedCandidates: [sortedOpen[0].candidate],
      skippedOpen: sortedOpen.slice(1).map((x) => x.status.key),
      circuitFailover: sortedOpen[0].candidate !== candidates[0],
      circuitStates
    };
  }

  return {
    orderedCandidates: eligible,
    skippedOpen: openSkipped.map((x) => x.status.key),
    circuitFailover: Boolean(openSkipped.length > 0 && openSkipped[0].candidate === candidates[0]),
    circuitStates
  };
}

export function resetAllCircuitsForTesting() {
  circuitStore.clear();
}

export function getAllCircuitSnapshots(now = Date.now(), env = null) {
  const out = {};
  for (const [key, entry] of circuitStore.entries()) {
    const [provider, ...rest] = key.split(':');
    out[key] = getCircuitState({ provider, model: rest.join(':'), now, env });
    out[key].halfOpenProbeInFlight = entry.halfOpenProbeInFlight;
  }
  return out;
}

/**
 * Resolve verified user tier strictly from server-authenticated session flags.
 * Never trusts frontend plan, role, tier, or provider fields.
 *
 * @param {object} params
 * @param {boolean} [params.isAdminAI=false]
 * @param {boolean} [params.isProPlan=false]
 * @returns {'admin' | 'pro' | 'free'}
 */
export function resolveVerifiedUserPlan({ isAdminAI = false, isProPlan = false } = {}) {
  if (isAdminAI) return 'admin';
  if (isProPlan) return 'pro';
  return 'free';
}

/**
 * Build ordered provider+model candidates for the verified user plan and per-request input type:
 * - Free: Primary = Groq (qwen/qwen3.8-27b), Fallback = Gemini (gemini-3.5-flash-lite). Never NVIDIA.
 * - Pro / Admin (Text): NVIDIA Nemotron 3 Ultra (nvidia/nemotron-3-ultra-550b-a55b) ->
 *   Fallback 1 Nemotron 3.5 Super VL (nvidia/nemotron-3.5-super-vl-120b-a12b) ->
 *   Fallback 2 GLM-5.3-Flash (z-ai/glm-5.3-flash).
 * - Pro / Admin (With Image Attachments): Nemotron 3.5 Super VL (nvidia/nemotron-3.5-super-vl-120b-a12b) directly ->
 *   Fallback GLM-5.3-Flash (NEVER text-only Nemotron Ultra).
 *
 * @param {object} params
 * @param {boolean} [params.isAdminAI=false]
 * @param {boolean} [params.isProPlan=false]
 * @param {boolean} [params.hasImageAttachments=false]
 * @param {Record<string, unknown>} [params.env={}]
 */
export function resolveProviderCandidates({
  isAdminAI = false,
  isProPlan = false,
  hasImageAttachments = false,
  env = {}
} = {}) {
  const verifiedPlan = resolveVerifiedUserPlan({ isAdminAI, isProPlan });
  const candidates = [];
  let routingReason = 'free_tier_groq_gemini';

  switch (verifiedPlan) {
    case 'free': {
      const groqCfg = resolveGroqConfig(env);
      const geminiCfg = resolveGeminiConfig(env);
      if (groqCfg.configured) {
        candidates.push({
          provider: 'groq',
          model: groqCfg.primaryModel,
          role: 'primary'
        });
      }
      if (geminiCfg.configured) {
        candidates.push({
          provider: 'gemini',
          model: geminiCfg.fallbackModel,
          role: candidates.length === 0 ? 'primary' : 'fallback'
        });
      }
      break;
    }

    case 'pro':
    case 'admin': {
      const nvidiaCfg = resolveNvidiaConfig(env);
      const selectedModels = hasImageAttachments ? nvidiaCfg.imageModels : nvidiaCfg.textModels;
      routingReason = hasImageAttachments ? 'multimodal_image_nemotron_vl' : 'text_primary_nemotron';
      if (nvidiaCfg.configured) {
        for (let i = 0; i < selectedModels.length; i++) {
          candidates.push({
            provider: 'nvidia',
            model: selectedModels[i],
            role: i === 0 ? 'primary' : 'fallback'
          });
        }
      }
      // Optional explicit policy override only (never silently fall back to Free/OpenAI)
      const explicitFallback = String(env?.NVIDIA_FALLBACK_PROVIDER || '').trim().toLowerCase();
      if (explicitFallback === 'gemini' && isConfiguredApiKeyValue(env?.GEMINI_API_KEY)) {
        const geminiCfg = resolveGeminiConfig(env);
        candidates.push({ provider: 'gemini', model: geminiCfg.fallbackModel, role: 'fallback' });
      } else if (explicitFallback === 'groq' && isConfiguredApiKeyValue(env?.GROQ_API_KEY)) {
        const groqCfg = resolveGroqConfig(env);
        candidates.push({ provider: 'groq', model: groqCfg.primaryModel, role: 'fallback' });
      } else if (explicitFallback === 'openai' && isConfiguredApiKeyValue(env?.OPENAI_API_KEY)) {
        const openaiModel = String(env?.OPENAI_MODEL || 'gpt-4o-mini').trim() || 'gpt-4o-mini';
        candidates.push({ provider: 'openai', model: openaiModel, role: 'fallback' });
      }
      break;
    }
  }

  return {
    verifiedPlan,
    routingReason,
    hasImageAttachments: Boolean(hasImageAttachments),
    candidates
  };
}

/**
 * Get a safe Indonesian configuration error when zero provider candidates are available.
 * @param {'admin' | 'pro' | 'free'} verifiedPlan
 * @param {Record<string, unknown>} env
 * @param {object} [options={}]
 * @param {boolean} [options.hasImageAttachments=false]
 */
export function getMissingProviderConfigError(verifiedPlan, env = {}, { hasImageAttachments = false } = {}) {
  if (verifiedPlan === 'pro' || verifiedPlan === 'admin') {
    const nvidiaCfg = resolveNvidiaConfig(env);
    if (hasImageAttachments && nvidiaCfg.configured && nvidiaCfg.imageModels.length === 0) {
      return 'Model NVIDIA NIM untuk analisis gambar (seperti `nvidia/nemotron-3.5-super-vl-120b-a12b`) belum dikonfigurasi. Cek `NVIDIA_MODEL_IMAGE` / `NVIDIA_MODEL_FALLBACK` di konfigurasi worker.';
    }
    return getMissingNvidiaConfigError(env);
  }
  return 'GROQ_API_KEY dan GEMINI_API_KEY belum dikonfigurasi untuk akun Gratis. Set secret `GROQ_API_KEY` (atau `GEMINI_API_KEY`) terlebih dahulu!';
}

/**
 * Decide whether automatic failover should advance from a failed candidate to the next candidate.
 *
 * Rules:
 * - Never fail over when the user aborted/stopped generation.
 * - Never fail over when visible output has already started streaming to the client (prevents mixed/duplicate text).
 * - Never fail over on client validation or bad/corrupt user attachment errors.
 * - Never fail over to the SAME provider on HTTP 401/403 authentication failure (same key will fail again);
 *   cross-provider failover (e.g. Groq -> Gemini) IS allowed once when keys differ.
 * - Triggers on 429, 500-599, 404 model unavailable, timeout, network drop, pre-output stream error/empty stream,
 *   or persistent 400 after per-model parameter normalization.
 * @param {object} [params]
 * @param {Record<string, any> | null} [params.currentCandidate]
 * @param {Record<string, any> | null} [params.nextCandidate]
 * @param {Record<string, any> | null} [params.failureResult]
 * @param {boolean} [params.partialOutputEmitted]
 * @param {boolean} [params.userAborted]
 */
export function shouldTriggerFailover({
  currentCandidate = null,
  nextCandidate = null,
  failureResult = null,
  partialOutputEmitted = false,
  userAborted = false
} = {}) {
  if (!nextCandidate) return { failover: false, reason: 'no_fallback_available' };
  const category = String(failureResult?.errorCategory || 'server_error');

  if (userAborted || category === 'aborted' || failureResult?.status === 499) {
    return { failover: false, reason: 'user_aborted' };
  }
  if (partialOutputEmitted) {
    return { failover: false, reason: 'partial_output_already_emitted' };
  }
  if (NON_FAILOVER_CLIENT_CATEGORIES.has(category)) {
    return { failover: false, reason: category };
  }

  if (category === 'auth') {
    if (currentCandidate?.provider && currentCandidate.provider === nextCandidate.provider) {
      return { failover: false, reason: 'auth_same_provider' };
    }
    return { failover: true, reason: 'auth_cross_provider' };
  }

  return { failover: true, reason: category };
}

/**
 * Build safe non-sensitive provider status metadata for SSE meta/done and API responses.
 */
export function buildSafeProviderStatus({
  provider = '',
  model = '',
  fallbackUsed = false,
  routingReason = '',
  requestId = ''
} = {}) {
  return {
    provider: String(provider || ''),
    model: String(model || ''),
    fallback_used: Boolean(fallbackUsed),
    ...(routingReason ? { routing_reason: String(routingReason) } : {}),
    ...(requestId ? { request_id: String(requestId) } : {})
  };
}

/**
 * Safe structured internal logging for multi-provider execution and failover telemetry.
 * Never logs API keys, Authorization headers, JWTs, passwords, emails, or prompt/conversation contents.
 * @param {object} [params]
 * @param {string} [params.requestId]
 * @param {string} [params.plan]
 * @param {string} [params.provider]
 * @param {string} [params.model]
 * @param {string} [params.role]
 * @param {string} [params.routingReason]
 * @param {boolean} [params.fallbackUsed]
 * @param {string} [params.fallbackReason]
 * @param {string} [params.errorCategory]
 * @param {string} [params.circuitState]
 * @param {number | null} [params.httpStatus]
 * @param {number | null} [params.ttftMs]
 * @param {number | null} [params.streamDurationMs]
 * @param {number} [params.durationMs]
 * @param {Record<string, any> | null} [params.usage]
 * @param {boolean} [params.stream]
 * @param {string} [params.outcome]
 * @param {string} [params.endpoint]
 * @param {Record<string, unknown> | null} [params.env]
 */
export function logAiProviderTelemetry({
  requestId = '',
  plan = 'free',
  provider = '',
  model = '',
  role = 'primary',
  routingReason = '',
  fallbackUsed = false,
  fallbackReason = '',
  errorCategory = '',
  circuitState = '',
  httpStatus = null,
  ttftMs = null,
  streamDurationMs = null,
  durationMs = 0,
  usage = null,
  stream = true,
  outcome = 'success',
  endpoint = '/api/chat',
  env = null
} = {}) {
  const safeReason = redactAllProviderSecrets(String(fallbackReason || ''), env).slice(0, 80);
  const safeErrCat = redactAllProviderSecrets(String(errorCategory || ''), env).slice(0, 48);
  const safeUsage = usage && typeof usage === 'object'
    ? {
        prompt_tokens: Number(usage.prompt_tokens ?? usage.promptTokens ?? 0) || 0,
        completion_tokens: Number(usage.completion_tokens ?? usage.completionTokens ?? 0) || 0,
        reasoning_tokens: Number(usage.reasoning_tokens ?? usage.reasoningTokens ?? 0) || 0,
        total_tokens: Number(usage.total_tokens ?? usage.totalTokens ?? 0) || 0
      }
    : undefined;

  const entry = {
    type: 'ai_provider_telemetry',
    ts: new Date().toISOString(),
    ...(requestId ? { request_id: String(requestId).slice(0, 64) } : {}),
    endpoint: String(endpoint || '/api/chat'),
    plan: String(plan || 'free'),
    provider: String(provider || ''),
    model: String(model || ''),
    role: String(role || 'primary'),
    ...(routingReason ? { routing_reason: String(routingReason).slice(0, 64) } : {}),
    fallback_used: Boolean(fallbackUsed),
    ...(safeReason ? { fallback_reason: safeReason } : {}),
    ...(safeErrCat ? { error_category: safeErrCat } : {}),
    ...(circuitState ? { circuit_state: String(circuitState) } : {}),
    http_status: Number.isFinite(Number(httpStatus)) ? Number(httpStatus) : null,
    ...(Number.isFinite(Number(ttftMs)) && ttftMs !== null ? { ttft_ms: Math.max(0, Math.round(Number(ttftMs))) } : {}),
    ...(Number.isFinite(Number(streamDurationMs)) && streamDurationMs !== null
      ? { stream_duration_ms: Math.max(0, Math.round(Number(streamDurationMs))) }
      : {}),
    duration_ms: Math.max(0, Math.round(Number(durationMs) || 0)),
    ...(safeUsage ? { usage: safeUsage } : {}),
    stream: Boolean(stream),
    outcome: String(outcome || 'success')
  };

  if (outcome === 'failed' || outcome === 'auth_error' || outcome === 'fallback_triggered') {
    console.warn(JSON.stringify(entry));
  } else {
    console.info(JSON.stringify(entry));
  }
  return entry;
}

/**
 * Safe structured observability logging for uploads & document/ZIP processing.
 * Never logs raw file payloads, extracted text, tokens, or secrets.
 */
export function logUploadTelemetry({
  requestId = '',
  endpoint = '/api/upload',
  fileKind = 'file',
  mimeType = '',
  sizeBytes = 0,
  durationMs = 0,
  outcome = 'success',
  errorCode = ''
} = {}) {
  const entry = {
    type: 'upload_telemetry',
    ts: new Date().toISOString(),
    ...(requestId ? { request_id: String(requestId).slice(0, 64) } : {}),
    endpoint: String(endpoint || '/api/upload'),
    file_kind: String(fileKind || 'file'),
    mime_type: String(mimeType || '').slice(0, 80),
    size_bytes: Math.max(0, Math.round(Number(sizeBytes) || 0)),
    duration_ms: Math.max(0, Math.round(Number(durationMs) || 0)),
    outcome: String(outcome || 'success'),
    ...(errorCode ? { error_code: String(errorCode).slice(0, 64) } : {})
  };
  if (outcome === 'failed' || outcome === 'rejected') {
    console.warn(JSON.stringify(entry));
  } else {
    console.info(JSON.stringify(entry));
  }
  return entry;
}
