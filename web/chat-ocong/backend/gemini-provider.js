import { redactWebSearchSecret } from './web-search-provider.js';
import { isConfiguredApiKeyValue } from './nvidia-provider.js';

export const DEFAULT_GEMINI_MODEL_PRIMARY = 'gemini-4-hydrogen';
export const DEFAULT_GEMINI_MODEL_FALLBACK = 'gemini-3.5-flash-lite';
export const DEFAULT_GEMINI_TIMEOUT_MS = 90000;

/**
 * Resolve Google Gemini configuration.
 * Reuses existing GEMINI_API_KEY and GEMINI_MODEL / GEMINI_FALLBACK_MODEL while supporting GEMINI_MODEL_FALLBACK.
 *
 * @param {Record<string, unknown>} [env]
 */
export function resolveGeminiConfig(env = {}) {
  const apiKey = String(env?.GEMINI_API_KEY || '').trim();
  const apiKeyConfigured = isConfiguredApiKeyValue(apiKey);
  const primaryModel = String(env?.GEMINI_MODEL || DEFAULT_GEMINI_MODEL_PRIMARY).trim() || DEFAULT_GEMINI_MODEL_PRIMARY;
  const fallbackModel = String(
    env?.GEMINI_MODEL_FALLBACK ||
    env?.GEMINI_FALLBACK_MODEL ||
    env?.GEMINI_MODEL ||
    DEFAULT_GEMINI_MODEL_FALLBACK
  ).trim() || DEFAULT_GEMINI_MODEL_FALLBACK;

  const timeoutParsed = Number(env?.GEMINI_TIMEOUT_MS || DEFAULT_GEMINI_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeoutParsed) && timeoutParsed >= 5000 && timeoutParsed <= 300000
    ? timeoutParsed
    : DEFAULT_GEMINI_TIMEOUT_MS;

  return {
    provider: 'gemini',
    configured: apiKeyConfigured,
    apiKeyConfigured,
    apiKey,
    primaryModel,
    fallbackModel,
    timeoutMs
  };
}

export function getGeminiThinkingLevel(modelName, tool = 'chat', useThinking = false) {
  if (useThinking) return 'HIGH';
  if (tool === 'debug' || tool === 'review' || tool === 'analyze') return 'MEDIUM';
  if (String(modelName).includes('flash-lite')) return 'MINIMAL';
  return 'LOW';
}

function formatRetryDelayIndonesian(delayStr) {
  const s = String(delayStr || '').trim();
  if (!s) return '';
  const secMatch = s.match(/([0-9]+(?:\.[0-9]+)?)\s*s/i);
  if (secMatch) {
    const secs = Math.ceil(parseFloat(secMatch[1]));
    if (secs >= 60) {
      const mins = Math.ceil(secs / 60);
      return `${mins} menit`;
    }
    return `${secs} detik`;
  }
  return s;
}

export function classifyGeminiFailure(statusCode, rawText = '') {
  const combined = String(rawText || '');
  if (statusCode === 401 || statusCode === 403 || /PERMISSION_DENIED|API_KEY_INVALID|API key not valid/i.test(combined)) {
    return 'auth';
  }
  if (statusCode === 429 || /RESOURCE_EXHAUSTED|Too Many Requests|quota exceeded/i.test(combined)) {
    return 'rate_limit';
  }
  if (statusCode === 404 || /NOT_FOUND|is not found for API version/i.test(combined)) {
    return 'not_found';
  }
  if (statusCode === 400 || statusCode === 422) {
    return 'bad_request';
  }
  return 'server_error';
}

/**
 * Format safe, friendly Indonesian error messages for Gemini API errors without leaking GEMINI_API_KEY.
 */
export function parseGeminiErrorResponse(statusCode, rawBody, modelName = DEFAULT_GEMINI_MODEL_FALLBACK, apiKeyToRedact = '') {
  const rawText = redactWebSearchSecret(String(rawBody || ''), apiKeyToRedact);
  let errStatus = '';
  let errMsg = '';
  let retryDelay = '';

  try {
    const parsed = JSON.parse(rawText);
    const errObj = parsed?.error;
    if (errObj) {
      if (typeof errObj.status === 'string') errStatus = errObj.status;
      if (typeof errObj.message === 'string') errMsg = errObj.message;
      if (Array.isArray(errObj.details)) {
        for (const d of errObj.details) {
          if (d && typeof d.retryDelay === 'string' && !retryDelay) {
            retryDelay = d.retryDelay;
          }
        }
      }
    }
  } catch {
    // ignore non-JSON body
  }

  if (!retryDelay) {
    const delayJsonMatch = rawText.match(/"retryDelay"\s*:\s*"([^"]+)"/i);
    if (delayJsonMatch) retryDelay = delayJsonMatch[1];
  }
  if (!retryDelay) {
    const retryInMatch = rawText.match(/retry in\s+([0-9hms.]+)/i);
    if (retryInMatch) retryDelay = retryInMatch[1];
  }

  const safeMsg = redactWebSearchSecret(errMsg, apiKeyToRedact);
  const combined = `${errStatus} ${safeMsg} ${rawText}`;

  if (statusCode === 401 || statusCode === 403 || /PERMISSION_DENIED|API_KEY_INVALID|API key not valid/i.test(combined)) {
    return 'API key Gemini lu ditolak atau belum valid nih. Cek `GEMINI_API_KEY` di Cloudflare Worker Secrets ya.';
  }
  if (statusCode === 429 || errStatus.toUpperCase() === 'RESOURCE_EXHAUSTED' || /RESOURCE_EXHAUSTED|Too Many Requests|quota exceeded/i.test(combined)) {
    const retryHuman = formatRetryDelayIndonesian(retryDelay);
    if (retryHuman) {
      return `Woy, kuota gratis Gemini API lagi habis nih! Coba lagi sekitar ${retryHuman} lagi. Jangan spam, bacot!`;
    }
    return 'Woy, kuota Gemini API lagi habis nih! Tunggu sebentar sebelum coba lagi. Jangan spam, bacot!';
  }
  if (statusCode === 404 || errStatus.toUpperCase() === 'NOT_FOUND' || /is not found for API version/i.test(combined)) {
    return `Model Gemini (${modelName || DEFAULT_GEMINI_MODEL_FALLBACK}) belum tersedia atau nggak ketemu di akun API ini. Cek \`GEMINI_MODEL_FALLBACK\` / \`GEMINI_MODEL\`.`;
  }
  if (statusCode === 400) {
    return `Request ditolak Gemini API (${safeMsg || 'format payload atau lampiran tidak didukung model'}). Coba kirim ulang dengan potongan teks/kode langsung.`;
  }
  return 'Server Gemini lagi gangguan atau sibuk nih. Pencet "Coba Lagi" bentar lagi ya.';
}

/**
 * Call Gemini streamGenerateContent with parameter normalization (retry without thinkingConfig or media if rejected with 400)
 * and full AbortSignal + timeout support.
 * @param {object} [params]
 * @param {Record<string, unknown>} [params.env={}]
 * @param {string} [params.modelName='']
 * @param {string} [params.systemPrompt='']
 * @param {Array<Record<string, any>>} [params.contents=[]]
 * @param {Array<Record<string, any>>} [params.contentsTextOnly=[]]
 * @param {string} [params.tool='chat']
 * @param {boolean} [params.thinkingMode=false]
 * @param {boolean} [params.hasMediaAttachments=false]
 * @param {number} [params.maxTokens]
 * @param {number} [params.temperature]
 * @param {string} [params.responseMimeType='']
 * @param {number} [params.timeoutMs]
 * @param {AbortSignal} [params.signal]
 */
export async function callGeminiStream({
  env = {},
  modelName = '',
  systemPrompt = '',
  contents = [],
  contentsTextOnly = [],
  tool = 'chat',
  thinkingMode = false,
  hasMediaAttachments = false,
  maxTokens = undefined,
  temperature = undefined,
  responseMimeType = '',
  timeoutMs = undefined,
  signal = undefined
} = {}) {
  const cfg = resolveGeminiConfig(env);
  if (!cfg.configured) {
    return {
      ok: false,
      status: 503,
      rawStatus: 503,
      errorCategory: 'config',
      friendlyError: 'GEMINI_API_KEY belum dikonfigurasi.',
      config: cfg
    };
  }

  const targetModel = String(modelName || cfg.fallbackModel).trim() || cfg.fallbackModel;
  const effectiveTimeoutMs = Math.max(3000, Number(timeoutMs) || cfg.timeoutMs);
  const boundedMaxTokens = Number.isFinite(Number(maxTokens)) && Number(maxTokens) > 0
    ? Math.floor(Number(maxTokens))
    : undefined;

  const invokeOnce = async (activeModel, activeContents, includeThinkingConfig) => {
    if (signal?.aborted) {
      return { ok: false, aborted: true };
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(activeModel)}:streamGenerateContent?alt=sse`;
    const genConfig = {};
    if (boundedMaxTokens) {
      genConfig.maxOutputTokens = boundedMaxTokens;
    }
    if (Number.isFinite(Number(temperature))) {
      genConfig.temperature = Number(temperature);
    }
    if (responseMimeType) {
      genConfig.responseMimeType = String(responseMimeType);
    }
    if (includeThinkingConfig) {
      genConfig.thinkingConfig = {
        thinkingLevel: getGeminiThinkingLevel(activeModel, tool, thinkingMode)
      };
    }
    const body = {
      systemInstruction: {
        parts: [{ text: String(systemPrompt || '') }]
      },
      contents: activeContents,
      ...(Object.keys(genConfig).length > 0 ? { generationConfig: genConfig } : {})
    };

    const abortController = new AbortController();
    const onParentAbort = () => abortController.abort();
    if (signal) signal.addEventListener('abort', onParentAbort, { once: true });
    const timeoutId = setTimeout(() => abortController.abort(), effectiveTimeoutMs);

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cfg.apiKey
        },
        body: JSON.stringify(body),
        signal: abortController.signal
      });
      clearTimeout(timeoutId);
      if (signal) signal.removeEventListener('abort', onParentAbort);
      return { ok: true, res };
    } catch (err) {
      clearTimeout(timeoutId);
      if (signal) signal.removeEventListener('abort', onParentAbort);
      if (signal?.aborted) {
        return { ok: false, aborted: true };
      }
      const msg = redactWebSearchSecret(err?.message || '', cfg.apiKey);
      return { ok: false, aborted: false, isTimeout: /abort/i.test(msg), message: msg };
    }
  };

  let attempt = await invokeOnce(targetModel, contents, true);
  if (!attempt.ok) {
    if (attempt.aborted) {
      return {
        ok: false,
        status: 499,
        rawStatus: 499,
        errorCategory: 'aborted',
        friendlyError: 'Permintaan dihentikan oleh pengguna.',
        config: cfg
      };
    }
    return {
      ok: false,
      status: 502,
      rawStatus: 0,
      errorCategory: attempt.isTimeout ? 'timeout' : 'network',
      friendlyError: attempt.isTimeout
        ? 'Koneksi ke Gemini API timeout. Coba lagi bentar ya.'
        : 'Koneksi ke Gemini API gagal. Coba lagi bentar ya.',
      config: cfg
    };
  }

  let res = attempt.res;
  let lastErrBody = '';

  // Parameter normalization when model rejects thinkingConfig or multimodal media with HTTP 400
  if (!res.ok && res.status === 400) {
    lastErrBody = await res.text().catch(() => '');
    if (!/API_KEY_INVALID|PERMISSION_DENIED/i.test(lastErrBody)) {
      const retryNoThinking = await invokeOnce(targetModel, contents, false);
      if (retryNoThinking.ok) {
        res = retryNoThinking.res;
        if (!res.ok && res.status === 400 && hasMediaAttachments && Array.isArray(contentsTextOnly) && contentsTextOnly.length > 0) {
          lastErrBody = (await res.text().catch(() => '')) || lastErrBody;
          const retryTextOnly = await invokeOnce(targetModel, contentsTextOnly, false);
          if (retryTextOnly.ok) {
            res = retryTextOnly.res;
          }
        }
      }
    }
  }

  if (!res.ok) {
    const errBody = (await res.text().catch(() => '')) || lastErrBody;
    const errorCategory = classifyGeminiFailure(res.status, errBody);
    return {
      ok: false,
      status: res.status === 429 ? 429 : (res.status >= 400 && res.status < 500 ? res.status : 502),
      rawStatus: res.status,
      errorCategory,
      friendlyError: parseGeminiErrorResponse(res.status, errBody, targetModel, cfg.apiKey),
      config: cfg
    };
  }

  return {
    ok: true,
    status: res.status,
    model: targetModel,
    response: res,
    config: cfg
  };
}

/**
 * Call Gemini non-streaming generateContent for JSON responses (e.g. explicit fallback in Agent/Review).
 * @param {object} [params]
 * @param {Record<string, unknown>} [params.env={}]
 * @param {string} [params.modelName='']
 * @param {string} [params.systemPrompt='']
 * @param {string} [params.userPrompt='']
 * @param {string} [params.responseMimeType='']
 * @param {number} [params.temperature=0.25]
 * @param {number} [params.maxTokens]
 * @param {number} [params.timeoutMs]
 * @param {AbortSignal} [params.signal]
 */
export async function callGeminiGenerateContent({
  env = {},
  modelName = '',
  systemPrompt = '',
  userPrompt = '',
  responseMimeType = '',
  temperature = 0.25,
  maxTokens = undefined,
  timeoutMs = undefined,
  signal = undefined
} = {}) {
  const cfg = resolveGeminiConfig(env);
  if (!cfg.configured) {
    return {
      ok: false,
      status: 503,
      rawStatus: 503,
      errorCategory: 'config',
      friendlyError: 'GEMINI_API_KEY belum dikonfigurasi.',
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
      config: cfg
    };
  }

  const targetModel = String(modelName || cfg.fallbackModel).trim() || cfg.fallbackModel;
  const effectiveTimeoutMs = Math.max(3000, Number(timeoutMs) || cfg.timeoutMs);
  const boundedMaxTokens = Number.isFinite(Number(maxTokens)) && Number(maxTokens) > 0
    ? Math.floor(Number(maxTokens))
    : undefined;
  const abortController = new AbortController();
  const onParentAbort = () => abortController.abort();
  if (signal) signal.addEventListener('abort', onParentAbort, { once: true });
  const timeoutId = setTimeout(() => abortController.abort(), effectiveTimeoutMs);

  try {
    const body = {
      contents: [{ role: 'user', parts: [{ text: String(userPrompt || '') }] }],
      generationConfig: {
        temperature,
        ...(boundedMaxTokens ? { maxOutputTokens: boundedMaxTokens } : {}),
        ...(responseMimeType ? { responseMimeType } : {})
      },
      ...(systemPrompt ? { systemInstruction: { parts: [{ text: String(systemPrompt) }] } } : {})
    };
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey },
        body: JSON.stringify(body),
        signal: abortController.signal
      }
    );
    clearTimeout(timeoutId);
    if (signal) signal.removeEventListener('abort', onParentAbort);

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return {
        ok: false,
        status: res.status === 429 ? 429 : (res.status >= 400 && res.status < 500 ? res.status : 502),
        rawStatus: res.status,
        errorCategory: classifyGeminiFailure(res.status, errBody),
        friendlyError: parseGeminiErrorResponse(res.status, errBody, targetModel, cfg.apiKey),
        config: cfg
      };
    }

    return { ok: true, status: res.status, model: targetModel, response: res, config: cfg };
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
      friendlyError: isTimeout ? 'Koneksi ke Gemini API timeout.' : 'Koneksi ke Gemini API gagal.',
      config: cfg
    };
  }
}
