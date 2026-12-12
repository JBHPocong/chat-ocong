import {
  sanitizeWebSourceUrl,
  extractDomainFromUrl,
  sanitizeUntrustedWebText
} from './workspace-shared.js';
import {
  executeProviderSearch,
  normalizeWebSearchProviderName,
  resolveConfiguredWebSearchProviders,
  resolveSerpApiLocaleParams,
  redactAllProviderSecrets
} from './web-search-provider.js';
import {
  DEFAULT_MIN_RELEVANCE,
  DEFAULT_MAX_SEARCH_QUERIES,
  analyzeWebSearchRequest,
  buildPrimarySearchQuery,
  assessSearchPassAdequacy,
  buildAdaptiveExpansionQueries,
  filterAndRankWebSearchSources,
  isAnswerBoxRelevant
} from './web-search-relevance.js';
import { getRuntimeDateTimeContext } from './runtime-time.js';
import { runWithConcurrency } from './security-net.js';

/**
 * @typedef {Object} WebSearchConfig
 * @property {'serpapi' | 'langsearch' | 'brave' | 'google_cse' | 'multi' | ''} provider
 * @property {string} rawProvider
 * @property {'serpapi' | 'langsearch' | 'brave' | 'google_cse' | 'multi' | ''} fallbackProvider
 * @property {string} apiKey
 * @property {string} cseId
 * @property {Array<{ provider: 'serpapi' | 'langsearch' | 'brave' | 'google_cse', apiKey: string, cseId?: string, isPrimary: boolean }>} configuredProviders
 * @property {number} maxResults
 * @property {number} timeoutMs
 * @property {number} cacheTtlMs
 * @property {number} minRelevance
 * @property {number} maxQueries
 * @property {number} textMaxCharacters
 * @property {string[]} excludeDomains
 * @property {string} hl
 * @property {string} gl
 * @property {string} googleDomain
 * @property {boolean} fetchAiOverview
 * @property {Record<string, unknown>} rawEnv
 */

/**
 * @typedef {'SUCCESS' | 'PARTIAL' | 'NO_RELEVANT_RESULTS' | 'SEARCH_FAILED' | 'RATE_LIMITED' | 'TIMEOUT' | 'SOURCE_UNAVAILABLE' | 'ACCESS_RESTRICTED' | 'INSUFFICIENT_EVIDENCE'} WebSearchDetailedStatus
 */

/**
 * @typedef {'success' | 'partial' | 'empty' | 'timeout' | 'rate_limited' | 'provider_error' | 'invalid_response'} CanonicalProviderStatus
 */

/**
 * @typedef {Object} WebSearchExecutionResult
 * @property {boolean} triggered
 * @property {'skipped' | 'ok' | 'empty' | 'failed' | 'aborted'} status
 * @property {WebSearchDetailedStatus} [detailedStatus]
 * @property {CanonicalProviderStatus} [providerStatus]
 * @property {string} provider
 * @property {string} [primaryProvider]
 * @property {string[]} [providersUsed]
 * @property {boolean} [fallbackUsed]
 * @property {string} [fallbackReason]
 * @property {Record<string, any>} [providerUsageSummary]
 * @property {string} query
 * @property {string[]} queries
 * @property {Array<{ stage: string, query: string, provider?: string, fallbackUsed?: boolean, ok: boolean, rawCount: number, acceptedCount: number, errorCode: string }>} [stageBreakdown]
 * @property {Array<import('./web-search-provider.js').WebSearchSource & { relevanceScore?: number, verificationTier?: string, contentDepth?: string, verified?: boolean, telegramMeta?: any, supportingEvidence?: any }>} sources
 * @property {string} groundedSummary
 * @property {string} [summaryOrigin]
 * @property {any} [aiOverview]
 * @property {Array<{ question: string, snippet?: string, title?: string, link?: string }>} [relatedQuestions]
 * @property {string[]} [relatedSearches]
 * @property {{ hl: string, gl: string, googleDomain: string }} [locale]
 * @property {boolean} [cached]
 * @property {string} [errorCode]
 * @property {string} errorMessage
 * @property {number} [rawResultCount]
 * @property {number} [filteredOutCount]
 * @property {number} [minRelevance]
 * @property {string} [intentType]
 * @property {boolean} [optionalContextOnly]
 * @property {boolean} [requiresExternalVerification]
 * @property {{ inputTokens: number, outputTokens: number, totalTokens: number } | null} [usage]
 */

const WEB_SEARCH_CACHE = new Map();
const WEB_SEARCH_CACHE_MAX = 150;

/**
 * @param {Record<string, unknown> | undefined | null} env
 * @returns {WebSearchConfig}
 */
export function resolveWebSearchConfig(env) {
  const source = env && typeof env === 'object'
    ? env
    : (typeof process !== 'undefined' && process.env ? process.env : {});

  const configuredProviders = resolveConfiguredWebSearchProviders(source);
  const explicitRawProvider = String(source.WEB_SEARCH_PROVIDER ?? '').trim();
  const rawProvider = explicitRawProvider || (configuredProviders[0]?.provider || 'serpapi');
  const normalizedProvider = explicitRawProvider
    ? normalizeWebSearchProviderName(explicitRawProvider)
    : (configuredProviders[0]?.provider || 'serpapi');

  const rawFallbackProvider = String(source.WEB_SEARCH_FALLBACK_PROVIDER ?? 'langsearch').trim();
  const fallbackProvider = normalizeWebSearchProviderName(rawFallbackProvider);

  const primaryCfg = normalizedProvider === 'multi'
    ? (configuredProviders[0] || { provider: 'serpapi', apiKey: '', cseId: '' })
    : (configuredProviders.find((p) => p.provider === normalizedProvider) ||
       (normalizedProvider ? configuredProviders[0] : null) ||
       {
         provider: normalizedProvider,
         apiKey: normalizedProvider === 'serpapi'
           ? String(source.SERPAPI_API_KEY || '').trim()
           : normalizedProvider === 'brave'
             ? String(source.BRAVE_SEARCH_API_KEY || '').trim()
             : normalizedProvider === 'google_cse'
               ? String(source.GOOGLE_CSE_API_KEY || '').trim()
               : String(source.LANGSEARCH_API_KEY || source.WEB_SEARCH_API_KEY || '').trim(),
         cseId: normalizedProvider === 'google_cse' ? String(source.GOOGLE_CSE_ID || '').trim() : ''
       });

  const provider = normalizedProvider === '' ? '' : (primaryCfg.provider || normalizedProvider);
  const apiKey = String(primaryCfg.apiKey || '').trim();
  const cseId = String(primaryCfg.cseId || '').trim();

  const parsedMax = Number.parseInt(String(source.WEB_SEARCH_MAX_RESULTS ?? '10'), 10);
  const maxResults = Number.isFinite(parsedMax) ? Math.min(10, Math.max(1, parsedMax)) : 10;

  const parsedTimeout = Number.parseInt(String(source.SEARCH_PROVIDER_TIMEOUT_MS ?? source.WEB_SEARCH_TIMEOUT_MS ?? '12000'), 10);
  const timeoutMs = Number.isFinite(parsedTimeout) ? Math.min(25000, Math.max(150, parsedTimeout)) : 12000;

  const parsedTtlSec = Number.parseInt(String(source.WEB_SEARCH_CACHE_TTL ?? '300'), 10);
  const cacheTtlSec = Number.isFinite(parsedTtlSec) ? Math.min(3600, Math.max(0, parsedTtlSec)) : 300;

  const parsedMinRel = Number.parseFloat(String(source.WEB_SEARCH_MIN_RELEVANCE ?? DEFAULT_MIN_RELEVANCE));
  const minRelevance = Number.isFinite(parsedMinRel)
    ? Math.min(0.9, Math.max(0.15, parsedMinRel))
    : DEFAULT_MIN_RELEVANCE;

  const parsedMaxQueries = Number.parseInt(String(source.WEB_SEARCH_MAX_QUERIES ?? DEFAULT_MAX_SEARCH_QUERIES), 10);
  const maxQueries = Number.isFinite(parsedMaxQueries)
    ? Math.min(8, Math.max(1, parsedMaxQueries))
    : DEFAULT_MAX_SEARCH_QUERIES;

  const parsedConcurrency = Number.parseInt(String(source.WEB_SEARCH_CONCURRENCY ?? '2'), 10);
  const concurrency = Number.isFinite(parsedConcurrency) ? Math.min(3, Math.max(1, parsedConcurrency)) : 2;

  const parsedTextChars = Number.parseInt(String(source.WEB_SEARCH_TEXT_MAX_CHARS ?? '2000'), 10);
  const textMaxCharacters = Number.isFinite(parsedTextChars)
    ? Math.min(3000, Math.max(400, parsedTextChars))
    : 2000;

  const excludeDomains = String(source.WEB_SEARCH_EXCLUDE_DOMAINS || '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);

  const hl = String(source.SERPAPI_HL || '').trim().toLowerCase();
  const gl = String(source.SERPAPI_GL || '').trim().toLowerCase();
  const googleDomain = String(source.SERPAPI_GOOGLE_DOMAIN || '').trim().toLowerCase();
  const fetchAiOverview = String(source.SERPAPI_FETCH_AI_OVERVIEW || '').toLowerCase() === 'true';

  return {
    provider,
    rawProvider,
    fallbackProvider,
    apiKey,
    cseId,
    configuredProviders,
    maxResults,
    timeoutMs,
    cacheTtlMs: cacheTtlSec * 1000,
    minRelevance,
    maxQueries,
    concurrency,
    textMaxCharacters,
    excludeDomains,
    hl,
    gl,
    googleDomain,
    fetchAiOverview,
    rawEnv: source
  };
}

/**
 * @param {string} cacheKey
 * @param {number} cacheTtlMs
 * @returns {WebSearchExecutionResult | null}
 */
function getCachedWebSearchResult(cacheKey, cacheTtlMs) {
  if (cacheTtlMs <= 0) return null;
  const entry = WEB_SEARCH_CACHE.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.createdAt > cacheTtlMs) {
    WEB_SEARCH_CACHE.delete(cacheKey);
    return null;
  }
  return {
    ...entry.value,
    cached: true
  };
}

/**
 * @param {string} cacheKey
 * @param {WebSearchExecutionResult} value
 * @param {number} cacheTtlMs
 */
function setCachedWebSearchResult(cacheKey, value, cacheTtlMs) {
  if (cacheTtlMs <= 0) return;
  if (!value || value.status !== 'ok' || !Array.isArray(value.sources) || value.sources.length === 0) return;
  if (WEB_SEARCH_CACHE.size >= WEB_SEARCH_CACHE_MAX) {
    const oldestKey = WEB_SEARCH_CACHE.keys().next().value;
    if (oldestKey) WEB_SEARCH_CACHE.delete(oldestKey);
  }
  WEB_SEARCH_CACHE.set(cacheKey, { createdAt: Date.now(), value });
}

export function clearWebSearchCache() {
  WEB_SEARCH_CACHE.clear();
}

/**
 * Build a clean entity- and context-preserving query for search providers,
 * stripping raw conversational filler.
 * @param {string} rawQuery
 * @param {string[]} [detectedUrls]
 * @param {{ intentReason?: string, intentAnalysis?: any }} [options]
 * @returns {string}
 */
export function buildEffectiveWebSearchQuery(rawQuery, detectedUrls = [], options = {}) {
  const analysis = options?.intentAnalysis || analyzeWebSearchRequest(rawQuery, {
    intentReason: options?.intentReason,
    detectedUrls
  });
  const built = buildPrimarySearchQuery(analysis);
  if (built) return built.slice(0, 220);

  const firstSafeUrl = (Array.isArray(detectedUrls) ? detectedUrls : [])
    .map((u) => sanitizeWebSourceUrl(u))
    .find(Boolean);
  if (firstSafeUrl) {
    const domain = extractDomainFromUrl(firstSafeUrl);
    return domain ? `site:${domain}` : firstSafeUrl.slice(0, 200);
  }
  return '';
}

/**
 * Derive smart LangSearch request options (freshness, includeDomains, count, text mode)
 * calibrated to query intent so daily token quotas & RPS limits stay efficient.
 *
 * @param {any} analysis
 * @param {string} searchQuery
 * @param {boolean} isOptionalContextOnly
 * @param {WebSearchConfig} cfg
 * @param {string[]} [detectedUrls]
 */
function buildLangSearchRequestOptions(analysis, searchQuery, isOptionalContextOnly, cfg, detectedUrls = []) {
  // Selectively apply freshness ONLY when query explicitly demands recency;
  // do NOT restrict evergreen technical, developer, or project lookups by date.
  let freshness = '';
  if (!isOptionalContextOnly && analysis) {
    if (analysis.temporalScope === 'today' || analysis.temporalScope === 'yesterday') {
      freshness = 'oneDay';
    } else if (analysis.temporalScope === 'this_week') {
      freshness = 'oneWeek';
    } else if (
      analysis.temporalScope === 'this_month' ||
      (analysis.temporalScope === 'latest' && analysis.intentType === 'current_news_or_fact')
    ) {
      freshness = 'oneMonth';
    } else if (analysis.temporalScope === 'this_year') {
      freshness = 'oneYear';
    }
  }

  // Extract domain-level includeDomains from explicit URLs or pure site:domain filters (without subpaths like t.me/s/channel)
  const includeDomains = [];
  const pushDomain = (dom) => {
    const clean = String(dom || '').trim().toLowerCase().replace(/^www\./, '');
    if (!clean || clean.includes('/')) return;
    if (!includeDomains.includes(clean)) includeDomains.push(clean);
  };
  for (const u of Array.isArray(detectedUrls) ? detectedUrls : []) {
    pushDomain(extractDomainFromUrl(u));
  }
  const siteTokens = String(searchQuery || '').match(/\bsite:([A-Za-z0-9.-]+(?:\.[A-Za-z]{2,}))(?:\s|$)/gi) || [];
  for (const st of siteTokens) {
    const dom = st.replace(/^site:/i, '').trim();
    pushDomain(dom);
  }

  // Token-saving candidate pool:
  // - Optional/greeting queries use lightweight snippet mode + smaller count (3)
  // - Factual/entity/coding/docs queries fetch 5-10 candidates with bounded text mode
  const fetchCount = isOptionalContextOnly
    ? Math.min(3, cfg.maxResults)
    : Math.min(10, Math.max(cfg.maxResults, 5));

  return {
    fetchCount,
    includeTextContent: !isOptionalContextOnly,
    textMaxCharacters: cfg.textMaxCharacters,
    freshness,
    includeDomains,
    excludeDomains: cfg.excludeDomains
  };
}

/**
 * Merge token usage metadata across Pass 1 and Pass 2+ queries.
 * @param {Array<import('./web-search-provider.js').ProviderSearchUsage | null | undefined>} usages
 */
function aggregateUsageMetadata(usages) {
  let hasAny = false;
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  for (const u of usages) {
    if (!u || typeof u !== 'object') continue;
    hasAny = true;
    inputTokens += Number(u.inputTokens || 0);
    outputTokens += Number(u.outputTokens || 0);
    totalTokens += Number(u.totalTokens || 0);
  }
  return hasAny ? { inputTokens, outputTokens, totalTokens } : null;
}

/**
 * Run a single provider query with bounded transient retries.
 * Never retries invalid_api_key or quota_exceeded errors.
 */
async function runSingleProviderQuery({
  cfg,
  providerOverride = null,
  apiKeyOverride = '',
  cseIdOverride = '',
  searchQuery,
  rawPrompt = '',
  hl = '',
  gl = '',
  googleDomain = '',
  fetchAiOverview = false,
  fetchCount,
  includeTextContent,
  textMaxCharacters,
  freshness,
  includeDomains,
  excludeDomains,
  maxRetries,
  signal,
  fetchImpl
}) {
  const effectiveProvider = providerOverride || cfg.provider;
  const effectiveKey = apiKeyOverride || cfg.apiKey;
  const effectiveCseId = cseIdOverride || cfg.cseId || '';
  const attempts = Math.min(2, Math.max(0, Math.floor(Number(maxRetries) || 0))) + 1;
  let lastResponse = null;

  for (let attempt = 0; attempt < attempts; attempt++) {
    if (signal?.aborted) {
      return {
        ok: false,
        provider: effectiveProvider,
        providerStatus: 'provider_error',
        sources: [],
        summary: '',
        retryable: false,
        statusCode: 499,
        errorCode: 'aborted',
        errorMessage: 'Permintaan Web Search dibatalkan oleh pengguna.',
        usage: null
      };
    }

    lastResponse = await executeProviderSearch({
      provider: effectiveProvider,
      apiKey: effectiveKey,
      cseId: effectiveCseId,
      query: searchQuery,
      rawPrompt,
      hl,
      gl,
      googleDomain,
      fetchAiOverview,
      maxResults: fetchCount,
      timeoutMs: cfg.timeoutMs,
      includeTextContent,
      textMaxCharacters,
      freshness,
      includeDomains,
      excludeDomains,
      signal,
      fetchImpl
    });

    if (
      lastResponse.ok ||
      lastResponse.errorCode === 'aborted' ||
      lastResponse.errorCode === 'invalid_api_key' ||
      lastResponse.errorCode === 'quota_exceeded' ||
      !lastResponse.retryable ||
      attempt >= attempts - 1
    ) {
      break;
    }

    const jitterMs = Math.floor(Math.random() * 120);
    await new Promise((resolve) => setTimeout(resolve, 250 * (2 ** attempt) + jitterMs));
  }

  return lastResponse;
}

function createResearchTraceEntry(cfg, entry) {
  const cleanEntry = {
    researchId: String(entry.researchId || ''),
    stage: String(entry.stage || 'A'),
    provider: String(entry.provider || cfg.provider || 'langsearch'),
    query: sanitizeUntrustedWebText(redactAllProviderSecrets(entry.query || '', cfg.rawEnv), 180),
    resultsReceived: Number(entry.resultsReceived || 0),
    uniqueResults: Number(entry.uniqueResults || 0),
    relevantResults: Number(entry.relevantResults || 0),
    droppedReasons: entry.droppedReasons && typeof entry.droppedReasons === 'object' ? entry.droppedReasons : {},
    durationMs: Math.max(0, Number(entry.durationMs || 0)),
    status: String(entry.status || 'ok')
  };
  const silenceTrace = String(
    cfg.rawEnv?.SILENCE_RESEARCH_TRACE ??
    (typeof process !== 'undefined' && process.env ? process.env.SILENCE_RESEARCH_TRACE : '')
  ).toLowerCase() === 'true';
  if (!silenceTrace) {
    try {
      console.info(JSON.stringify({ type: 'research_trace', ...cleanEntry }));
    } catch {}
  }
  return cleanEntry;
}

/**
 * Execute Web Search Tool independently of any LLM/Gemini Grounding API using LangSearch.
 * Includes entity/intent-aware query generation, multi-pass selective refinement,
 * relevance scoring & threshold filtering, URL/source validation, and TTL cache.
 *
 * @param {Object} opts
 * @param {string} opts.query
 * @param {string} [opts.rawPrompt]
 * @param {string} [opts.intentReason]
 * @param {any} [opts.intentAnalysis]
 * @param {boolean} [opts.optionalContextOnly]
 * @param {boolean} [opts.requiresExternalVerification]
 * @param {string[]} [opts.detectedUrls]
 * @param {Record<string, unknown> | null} [opts.env]
 * @param {number} [opts.maxRetries]
 * @param {number} [opts.minRelevance]
 * @param {AbortSignal | null} [opts.signal]
 * @param {typeof fetch} [opts.fetchImpl]
 * @returns {Promise<WebSearchExecutionResult>}
 */
export async function executeWebSearch({
  query,
  rawPrompt = '',
  intentReason = '',
  intentAnalysis = null,
  optionalContextOnly = undefined,
  requiresExternalVerification = undefined,
  detectedUrls = [],
  env = null,
  maxRetries = 1,
  minRelevance = undefined,
  now = undefined,
  timeZone = undefined,
  signal = null,
  fetchImpl = globalThis.fetch
} = {}) {
  const cfg = resolveWebSearchConfig(env);
  const effectiveMinRelevance = Number.isFinite(Number(minRelevance))
    ? Math.min(0.9, Math.max(0.15, Number(minRelevance)))
    : cfg.minRelevance;

  const runtimeDateTime = intentAnalysis?.runtimeDateTime || getRuntimeDateTimeContext(now, timeZone);

  const analysis = intentAnalysis && typeof intentAnalysis === 'object'
    ? intentAnalysis
    : analyzeWebSearchRequest(rawPrompt || query, { intentReason, detectedUrls, now, timeZone });

  const isOptionalContextOnly = optionalContextOnly !== undefined
    ? Boolean(optionalContextOnly)
    : Boolean(analysis.optionalContextOnly);
  const needsExternalVerification = requiresExternalVerification !== undefined
    ? Boolean(requiresExternalVerification)
    : !isOptionalContextOnly;

  const effectiveQuery = buildEffectiveWebSearchQuery(rawPrompt || query, detectedUrls, {
    intentReason,
    intentAnalysis: analysis
  });

  const mapErrorToDetailedStatus = (errorCode) => {
    if (errorCode === 'timeout') return 'TIMEOUT';
    if (errorCode === 'rate_limited' || errorCode === 'quota_exceeded') return 'RATE_LIMITED';
    return 'SEARCH_FAILED';
  };

  /**
   * Map public status + errorCode to canonical providerStatus taxonomy.
   * @returns {CanonicalProviderStatus}
   */
  const mapCanonicalProviderStatus = (pubStatus, detStatus, errCode) => {
    if (pubStatus === 'ok') {
      return detStatus === 'PARTIAL' ? 'partial' : 'success';
    }
    if (pubStatus === 'empty' || detStatus === 'NO_RELEVANT_RESULTS') {
      return 'empty';
    }
    if (errCode === 'timeout' || detStatus === 'TIMEOUT') return 'timeout';
    if (errCode === 'rate_limited' || errCode === 'quota_exceeded' || detStatus === 'RATE_LIMITED') return 'rate_limited';
    if (errCode === 'invalid_json' || errCode === 'invalid_response_schema') return 'invalid_response';
    return 'provider_error';
  };

  if (!effectiveQuery) {
    return {
      triggered: false,
      status: 'skipped',
      detailedStatus: 'NO_RELEVANT_RESULTS',
      providerStatus: 'empty',
      provider: cfg.provider || cfg.rawProvider || 'serpapi',
      primaryProvider: cfg.provider || cfg.rawProvider || 'serpapi',
      providersUsed: [],
      fallbackUsed: false,
      fallbackReason: '',
      providerUsageSummary: {},
      query: '',
      queries: [],
      stageBreakdown: [],
      sources: [],
      groundedSummary: '',
      summaryOrigin: '',
      aiOverview: null,
      relatedQuestions: [],
      relatedSearches: [],
      cached: false,
      errorCode: '',
      errorMessage: '',
      rawResultCount: 0,
      filteredOutCount: 0,
      minRelevance: effectiveMinRelevance,
      intentType: analysis.intentType,
      optionalContextOnly: isOptionalContextOnly,
      requiresExternalVerification: needsExternalVerification,
      usage: null,
      runtimeDateTime
    };
  }

  if (signal?.aborted) {
    return {
      triggered: true,
      status: 'aborted',
      detailedStatus: 'SEARCH_FAILED',
      providerStatus: 'provider_error',
      provider: cfg.provider || cfg.rawProvider || 'serpapi',
      primaryProvider: cfg.provider || cfg.rawProvider || 'serpapi',
      providersUsed: [],
      fallbackUsed: false,
      fallbackReason: '',
      providerUsageSummary: {},
      query: effectiveQuery,
      queries: [],
      stageBreakdown: [],
      sources: [],
      groundedSummary: '',
      summaryOrigin: '',
      aiOverview: null,
      relatedQuestions: [],
      relatedSearches: [],
      cached: false,
      errorCode: 'aborted',
      errorMessage: 'Permintaan Web Search dibatalkan oleh pengguna.',
      rawResultCount: 0,
      filteredOutCount: 0,
      minRelevance: effectiveMinRelevance,
      intentType: analysis.intentType,
      optionalContextOnly: isOptionalContextOnly,
      requiresExternalVerification: needsExternalVerification,
      usage: null,
      runtimeDateTime
    };
  }

  const safeExplicitUrls = (Array.isArray(detectedUrls) ? detectedUrls : [])
    .map((u) => sanitizeWebSourceUrl(u))
    .filter(Boolean)
    .slice(0, 5);

  const langOpts = buildLangSearchRequestOptions(analysis, effectiveQuery, isOptionalContextOnly, cfg, safeExplicitUrls);
  const locale = resolveSerpApiLocaleParams({
    query: effectiveQuery,
    rawPrompt: rawPrompt || query,
    hl: cfg.hl,
    gl: cfg.gl,
    googleDomain: cfg.googleDomain
  });

  const providerChainKey = cfg.configuredProviders.map((p) => p.provider).join(',') || cfg.provider || cfg.rawProvider;
  const cacheKey = `${providerChainKey}:${locale.hl}:${locale.gl}:${locale.googleDomain}:${cfg.maxResults}:${cfg.maxQueries}:${effectiveMinRelevance}:${runtimeDateTime.currentDate}:${analysis.intentType}:${isOptionalContextOnly ? 'opt' : 'req'}:${langOpts.freshness || 'noLimit'}:${effectiveQuery.toLowerCase()}:${safeExplicitUrls.join('|')}`;
  const cached = getCachedWebSearchResult(cacheKey, cfg.cacheTtlMs);
  if (cached) {
    return {
      ...cached,
      optionalContextOnly: isOptionalContextOnly,
      requiresExternalVerification: needsExternalVerification
    };
  }

  if (!cfg.provider) {
    return {
      triggered: true,
      status: 'failed',
      detailedStatus: 'SEARCH_FAILED',
      providerStatus: 'provider_error',
      provider: cfg.rawProvider || 'unknown',
      primaryProvider: cfg.rawProvider || 'unknown',
      providersUsed: [],
      fallbackUsed: false,
      fallbackReason: '',
      providerUsageSummary: {},
      query: effectiveQuery,
      queries: [effectiveQuery],
      stageBreakdown: [{ stage: 'A', provider: cfg.rawProvider || 'unknown', fallbackUsed: false, query: effectiveQuery, ok: false, rawCount: 0, acceptedCount: 0, errorCode: 'unsupported_provider' }],
      sources: [],
      groundedSummary: '',
      summaryOrigin: '',
      aiOverview: null,
      relatedQuestions: [],
      relatedSearches: [],
      cached: false,
      errorCode: 'unsupported_provider',
      errorMessage: `WEB_SEARCH_PROVIDER "${cfg.rawProvider}" tidak didukung. Gunakan serpapi atau langsearch.`,
      rawResultCount: 0,
      filteredOutCount: 0,
      minRelevance: effectiveMinRelevance,
      intentType: analysis.intentType,
      optionalContextOnly: isOptionalContextOnly,
      requiresExternalVerification: needsExternalVerification,
      usage: null
    };
  }

  if (!cfg.apiKey || /^MY_.*API_KEY$/i.test(cfg.apiKey)) {
    const missingKeyLabel = cfg.provider === 'serpapi'
      ? 'SERPAPI_API_KEY / LANGSEARCH_API_KEY'
      : cfg.provider === 'brave'
        ? 'BRAVE_SEARCH_API_KEY'
        : cfg.provider === 'google_cse'
          ? 'GOOGLE_CSE_API_KEY'
          : 'LANGSEARCH_API_KEY';
    return {
      triggered: true,
      status: 'failed',
      detailedStatus: 'SEARCH_FAILED',
      providerStatus: 'provider_error',
      provider: cfg.provider,
      primaryProvider: cfg.provider,
      providersUsed: [],
      fallbackUsed: false,
      fallbackReason: '',
      providerUsageSummary: {},
      query: effectiveQuery,
      queries: [effectiveQuery],
      stageBreakdown: [{ stage: 'A', provider: cfg.provider, fallbackUsed: false, query: effectiveQuery, ok: false, rawCount: 0, acceptedCount: 0, errorCode: 'missing_api_key' }],
      sources: [],
      groundedSummary: '',
      summaryOrigin: '',
      aiOverview: null,
      relatedQuestions: [],
      relatedSearches: [],
      cached: false,
      errorCode: 'missing_api_key',
      errorMessage: `${missingKeyLabel} belum dikonfigurasi di Worker Secrets.`,
      rawResultCount: 0,
      filteredOutCount: 0,
      minRelevance: effectiveMinRelevance,
      intentType: analysis.intentType,
      optionalContextOnly: isOptionalContextOnly,
      requiresExternalVerification: needsExternalVerification,
      usage: null
    };
  }

  const executedQueries = [effectiveQuery];
  const stageBreakdown = [];
  const researchTrace = [];
  const usageRecords = [];
  const researchId = `rs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  const secondaryProviders = cfg.configuredProviders.filter((p) => p.provider !== cfg.provider);
  const providersUsedSet = new Set();
  /** @type {Record<string, { provider: string, calls: number, successes: number, empty: number, failures: number, timeouts: number, rateLimited: number, totalDurationMs: number, resultsReceived: number }>} */
  const providerUsageSummary = {};
  const recordProviderStat = (provName, resp, durationMs) => {
    const key = String(provName || cfg.provider || 'unknown');
    providersUsedSet.add(key);
    if (!providerUsageSummary[key]) {
      providerUsageSummary[key] = {
        provider: key,
        calls: 0,
        successes: 0,
        empty: 0,
        failures: 0,
        timeouts: 0,
        rateLimited: 0,
        totalDurationMs: 0,
        resultsReceived: 0
      };
    }
    const bucket = providerUsageSummary[key];
    bucket.calls += 1;
    bucket.totalDurationMs += Math.max(0, Number(durationMs || 0));
    if (resp?.ok) {
      const cnt = Array.isArray(resp.sources) ? resp.sources.length : 0;
      bucket.resultsReceived += cnt;
      if (cnt > 0) bucket.successes += 1;
      else bucket.empty += 1;
    } else {
      bucket.failures += 1;
      if (resp?.errorCode === 'timeout' || resp?.providerStatus === 'timeout') bucket.timeouts += 1;
      if (resp?.errorCode === 'rate_limited' || resp?.errorCode === 'quota_exceeded' || resp?.providerStatus === 'rate_limited') {
        bucket.rateLimited += 1;
      }
    }
  };

  let fallbackUsed = false;
  let fallbackReason = '';
  const relatedQuestionsMap = new Map();
  const relatedSearchesSet = new Set();
  let capturedAiOverview = null;
  let capturedSummaryOrigin = '';
  const candidateSummaries = [];

  const absorbProviderMetadata = (resp) => {
    if (!resp || !resp.ok) return;
    if (resp.summary && isAnswerBoxRelevant(resp.summary, analysis)) {
      candidateSummaries.push({ summary: resp.summary, origin: resp.summaryOrigin || '' });
      if (!capturedSummaryOrigin && resp.summaryOrigin) {
        capturedSummaryOrigin = resp.summaryOrigin;
      }
    }
    if (resp.aiOverview && !capturedAiOverview) {
      capturedAiOverview = resp.aiOverview;
    }
    for (const rq of Array.isArray(resp.relatedQuestions) ? resp.relatedQuestions : []) {
      if (rq?.question && !relatedQuestionsMap.has(rq.question.toLowerCase()) && relatedQuestionsMap.size < 6) {
        relatedQuestionsMap.set(rq.question.toLowerCase(), rq);
      }
    }
    for (const rs of Array.isArray(resp.relatedSearches) ? resp.relatedSearches : []) {
      if (rs && relatedSearchesSet.size < 8) {
        relatedSearchesSet.add(rs);
      }
    }
  };

  const p1Started = Date.now();
  let pass1Resp = await runSingleProviderQuery({
    cfg,
    searchQuery: effectiveQuery,
    rawPrompt: rawPrompt || query,
    hl: locale.hl,
    gl: locale.gl,
    googleDomain: locale.googleDomain,
    fetchAiOverview: cfg.fetchAiOverview,
    fetchCount: langOpts.fetchCount,
    includeTextContent: langOpts.includeTextContent,
    textMaxCharacters: langOpts.textMaxCharacters,
    freshness: langOpts.freshness,
    includeDomains: langOpts.includeDomains,
    excludeDomains: langOpts.excludeDomains,
    maxRetries,
    signal,
    fetchImpl
  });
  recordProviderStat(pass1Resp?.provider || cfg.provider, pass1Resp, Date.now() - p1Started);

  if (pass1Resp?.usage) usageRecords.push(pass1Resp.usage);

  let activeProvider = {
    provider: pass1Resp?.provider || cfg.provider,
    apiKey: cfg.apiKey,
    cseId: cfg.cseId || ''
  };

  // Automatic fallback to secondary search provider (LangSearch / Google CSE / Brave) when primary fails (except aborted)
  if ((!pass1Resp || !pass1Resp.ok) && !signal?.aborted && pass1Resp?.errorCode !== 'aborted' && secondaryProviders.length > 0) {
    const primaryFailureReason = pass1Resp?.errorCode || pass1Resp?.providerStatus || 'provider_error';
    for (const sec of secondaryProviders) {
      const secStart = Date.now();
      const secResp = await runSingleProviderQuery({
        cfg,
        providerOverride: sec.provider,
        apiKeyOverride: sec.apiKey,
        cseIdOverride: sec.cseId || '',
        searchQuery: effectiveQuery,
        rawPrompt: rawPrompt || query,
        hl: locale.hl,
        gl: locale.gl,
        googleDomain: locale.googleDomain,
        fetchAiOverview: cfg.fetchAiOverview,
        fetchCount: langOpts.fetchCount,
        includeTextContent: langOpts.includeTextContent,
        textMaxCharacters: langOpts.textMaxCharacters,
        freshness: langOpts.freshness,
        includeDomains: langOpts.includeDomains,
        excludeDomains: langOpts.excludeDomains,
        maxRetries: sec.provider === 'langsearch' ? 1 : 0,
        signal,
        fetchImpl
      });
      recordProviderStat(sec.provider, secResp, Date.now() - secStart);
      if (secResp?.usage) usageRecords.push(secResp.usage);
      if (secResp?.ok) {
        fallbackUsed = true;
        fallbackReason = primaryFailureReason;
        pass1Resp = secResp;
        activeProvider = {
          provider: sec.provider,
          apiKey: sec.apiKey,
          cseId: sec.cseId || ''
        };
        researchTrace.push(createResearchTraceEntry(cfg, {
          researchId,
          stage: 'A_fallback_provider',
          provider: sec.provider,
          query: effectiveQuery,
          resultsReceived: secResp.sources?.length || 0,
          uniqueResults: secResp.sources?.length || 0,
          relevantResults: secResp.sources?.length || 0,
          droppedReasons: {},
          durationMs: Date.now() - secStart,
          status: 'ok'
        }));
        break;
      }
    }
  }

  if (!pass1Resp || !pass1Resp.ok) {
    const errCode = pass1Resp?.errorCode || (signal?.aborted ? 'aborted' : 'provider_error');
    const isAborted = errCode === 'aborted' || signal?.aborted;
    const detStatus = mapErrorToDetailedStatus(errCode);
    stageBreakdown.push({
      stage: 'A',
      provider: pass1Resp?.provider || cfg.provider,
      fallbackUsed,
      query: effectiveQuery,
      ok: false,
      rawCount: 0,
      acceptedCount: 0,
      errorCode: errCode
    });
    researchTrace.push(createResearchTraceEntry(cfg, {
      researchId,
      stage: 'A',
      provider: pass1Resp?.provider || cfg.provider,
      query: effectiveQuery,
      resultsReceived: 0,
      uniqueResults: 0,
      relevantResults: 0,
      droppedReasons: { [errCode]: 1 },
      durationMs: Date.now() - p1Started,
      status: isAborted ? 'aborted' : 'failed'
    }));
    return {
      triggered: true,
      researchId,
      status: isAborted ? 'aborted' : 'failed',
      detailedStatus: detStatus,
      providerStatus: mapCanonicalProviderStatus(isAborted ? 'aborted' : 'failed', detStatus, errCode),
      provider: pass1Resp?.provider || cfg.provider,
      primaryProvider: cfg.provider,
      providersUsed: Array.from(providersUsedSet),
      fallbackUsed,
      fallbackReason,
      providerUsageSummary,
      query: effectiveQuery,
      queries: executedQueries,
      stageBreakdown,
      researchTrace,
      sources: [],
      groundedSummary: '',
      summaryOrigin: '',
      aiOverview: null,
      relatedQuestions: [],
      relatedSearches: [],
      locale,
      cached: false,
      errorCode: errCode,
      errorMessage: sanitizeUntrustedWebText(
        redactAllProviderSecrets(
          pass1Resp?.errorMessage || (isAborted ? 'Permintaan Web Search dibatalkan.' : 'Layanan Web Search gagal dihubungi.'),
          cfg.rawEnv
        ),
        240
      ),
      rawResultCount: 0,
      filteredOutCount: 0,
      rejectionReasons: {},
      minRelevance: effectiveMinRelevance,
      intentType: analysis.intentType,
      optionalContextOnly: isOptionalContextOnly,
      requiresExternalVerification: needsExternalVerification,
      usage: aggregateUsageMetadata(usageRecords)
    };
  }

  const allRawSources = Array.isArray(pass1Resp.sources) ? [...pass1Resp.sources] : [];
  absorbProviderMetadata(pass1Resp);

  let currentEval = filterAndRankWebSearchSources(allRawSources, analysis, {
    minRelevance: effectiveMinRelevance,
    maxResults: cfg.maxResults
  });

  stageBreakdown.push({
    stage: 'A',
    provider: pass1Resp.provider || cfg.provider,
    fallbackUsed,
    query: effectiveQuery,
    ok: true,
    rawCount: Array.isArray(pass1Resp.sources) ? pass1Resp.sources.length : 0,
    acceptedCount: currentEval.accepted.length,
    errorCode: ''
  });
  researchTrace.push(createResearchTraceEntry(cfg, {
    researchId,
    stage: 'A',
    provider: pass1Resp.provider || cfg.provider,
    query: effectiveQuery,
    resultsReceived: Array.isArray(pass1Resp.sources) ? pass1Resp.sources.length : 0,
    uniqueResults: currentEval.totalUniqueEvaluated,
    relevantResults: currentEval.accepted.length,
    droppedReasons: currentEval.rejectionReasons || {},
    durationMs: Date.now() - p1Started,
    status: currentEval.accepted.length > 0 ? 'ok' : 'empty'
  }));

  // If Stage A succeeded cleanly on primary search engine yet yielded 0 relevant hits and secondary providers are configured,
  // query secondary provider(s) (e.g. LangSearch) on the primary query before moving into deep expansion.
  if (
    !fallbackUsed &&
    currentEval.accepted.length === 0 &&
    !isOptionalContextOnly &&
    secondaryProviders.length > 0 &&
    !signal?.aborted
  ) {
    for (const sec of secondaryProviders) {
      const secStart = Date.now();
      const secResp = await runSingleProviderQuery({
        cfg,
        providerOverride: sec.provider,
        apiKeyOverride: sec.apiKey,
        cseIdOverride: sec.cseId || '',
        searchQuery: effectiveQuery,
        rawPrompt: rawPrompt || query,
        hl: locale.hl,
        gl: locale.gl,
        googleDomain: locale.googleDomain,
        fetchAiOverview: false,
        fetchCount: langOpts.fetchCount,
        includeTextContent: langOpts.includeTextContent,
        textMaxCharacters: langOpts.textMaxCharacters,
        freshness: langOpts.freshness,
        includeDomains: langOpts.includeDomains,
        excludeDomains: langOpts.excludeDomains,
        maxRetries: 0,
        signal,
        fetchImpl
      });
      recordProviderStat(sec.provider, secResp, Date.now() - secStart);
      if (secResp?.usage) usageRecords.push(secResp.usage);
      if (secResp?.ok && Array.isArray(secResp.sources)) {
        fallbackUsed = true;
        if (!fallbackReason) fallbackReason = 'empty_or_irrelevant_primary';
        const beforeAccepted = currentEval.accepted.length;
        allRawSources.push(...secResp.sources);
        absorbProviderMetadata(secResp);
        currentEval = filterAndRankWebSearchSources(allRawSources, analysis, {
          minRelevance: effectiveMinRelevance,
          maxResults: cfg.maxResults
        });
        if (currentEval.accepted.length > beforeAccepted && beforeAccepted === 0) {
          activeProvider = {
            provider: sec.provider,
            apiKey: sec.apiKey,
            cseId: sec.cseId || ''
          };
        }
        researchTrace.push(createResearchTraceEntry(cfg, {
          researchId,
          stage: 'A_secondary_provider',
          provider: sec.provider,
          query: effectiveQuery,
          resultsReceived: secResp.sources.length,
          uniqueResults: currentEval.totalUniqueEvaluated,
          relevantResults: currentEval.accepted.length,
          droppedReasons: currentEval.rejectionReasons || {},
          durationMs: Date.now() - secStart,
          status: currentEval.accepted.length > 0 ? 'ok' : 'empty'
        }));
        if (currentEval.accepted.length >= 2) break;
      }
    }
  }

  let subQueryFailed = false;
  let lastSubErrorCode = '';
  let lastSubErrorMessage = '';
  let abortedExpansion = false;

  const runAdaptiveStage = async (stageLabel) => {
    if (abortedExpansion || signal?.aborted || executedQueries.length >= cfg.maxQueries) return;
    const stageQueries = buildAdaptiveExpansionQueries({
      analysis,
      rawSources: allRawSources,
      acceptedSources: currentEval.accepted,
      executedQueries,
      maxTotalQueries: cfg.maxQueries,
      stage: stageLabel
    });

    const batchSize = Math.max(1, cfg.concurrency || 2);
    for (let bStart = 0; bStart < stageQueries.length; bStart += batchSize) {
      if (signal?.aborted || abortedExpansion) {
        if (signal?.aborted) abortedExpansion = true;
        break;
      }
      const remainingSlots = Math.max(0, cfg.maxQueries - executedQueries.length);
      if (remainingSlots <= 0) break;

      const batch = stageQueries.slice(bStart, bStart + Math.min(batchSize, remainingSlots));
      if (batch.length === 0) break;
      for (const q of batch) executedQueries.push(q);

      const batchResponses = await runWithConcurrency(
        batch,
        batchSize,
        async (expQuery) => {
          const expStart = Date.now();
          const expOpts = buildLangSearchRequestOptions(analysis, expQuery, isOptionalContextOnly, cfg, safeExplicitUrls);
          const expansionTextChars = isOptionalContextOnly
            ? expOpts.textMaxCharacters
            : Math.max(expOpts.textMaxCharacters, 3000);
          const subLocale = resolveSerpApiLocaleParams({
            query: expQuery,
            rawPrompt: rawPrompt || expQuery,
            hl: cfg.hl,
            gl: cfg.gl,
            googleDomain: cfg.googleDomain
          });
          let expResp = await runSingleProviderQuery({
            cfg,
            providerOverride: activeProvider.provider,
            apiKeyOverride: activeProvider.apiKey,
            cseIdOverride: activeProvider.cseId,
            searchQuery: expQuery,
            rawPrompt: rawPrompt || expQuery,
            hl: subLocale.hl,
            gl: subLocale.gl,
            googleDomain: subLocale.googleDomain,
            fetchAiOverview: false,
            fetchCount: expOpts.fetchCount,
            includeTextContent: expOpts.includeTextContent,
            textMaxCharacters: expansionTextChars,
            freshness: expOpts.freshness,
            includeDomains: expOpts.includeDomains,
            excludeDomains: expOpts.excludeDomains,
            maxRetries: 0,
            signal,
            fetchImpl
          });
          recordProviderStat(expResp?.provider || activeProvider.provider, expResp, Date.now() - expStart);
          if (expResp?.usage) usageRecords.push(expResp.usage);

          let subFallbackUsed = false;
          if ((!expResp || !expResp.ok) && !signal?.aborted && expResp?.errorCode !== 'aborted') {
            const subFallbacks = cfg.configuredProviders.filter((p) => p.provider !== activeProvider.provider);
            for (const subFb of subFallbacks) {
              const fbStart = Date.now();
              const fbResp = await runSingleProviderQuery({
                cfg,
                providerOverride: subFb.provider,
                apiKeyOverride: subFb.apiKey,
                cseIdOverride: subFb.cseId || '',
                searchQuery: expQuery,
                rawPrompt: rawPrompt || expQuery,
                hl: subLocale.hl,
                gl: subLocale.gl,
                googleDomain: subLocale.googleDomain,
                fetchAiOverview: false,
                fetchCount: expOpts.fetchCount,
                includeTextContent: expOpts.includeTextContent,
                textMaxCharacters: expansionTextChars,
                freshness: expOpts.freshness,
                includeDomains: expOpts.includeDomains,
                excludeDomains: expOpts.excludeDomains,
                maxRetries: 0,
                signal,
                fetchImpl
              });
              recordProviderStat(subFb.provider, fbResp, Date.now() - fbStart);
              if (fbResp?.usage) usageRecords.push(fbResp.usage);
              if (fbResp?.ok) {
                subFallbackUsed = true;
                fallbackUsed = true;
                if (!fallbackReason) {
                  fallbackReason = expResp?.errorCode || expResp?.providerStatus || 'subquery_fallback';
                }
                if (
                  expResp?.errorCode === 'quota_exceeded' ||
                  expResp?.errorCode === 'invalid_api_key' ||
                  expResp?.errorCode === 'rate_limited'
                ) {
                  activeProvider = {
                    provider: subFb.provider,
                    apiKey: subFb.apiKey,
                    cseId: subFb.cseId || ''
                  };
                }
                expResp = fbResp;
                break;
              }
            }
          }

          return { expQuery, expResp, subFallbackUsed, durationMs: Date.now() - expStart };
        },
        signal
      );

      for (const item of batchResponses) {
        if (!item) continue;
        const { expQuery, expResp, subFallbackUsed, durationMs } = item;

        if (expResp && expResp.ok) {
          if (Array.isArray(expResp.sources)) {
            allRawSources.push(...expResp.sources);
          }
          absorbProviderMetadata(expResp);
          currentEval = filterAndRankWebSearchSources(allRawSources, analysis, {
            minRelevance: effectiveMinRelevance,
            maxResults: cfg.maxResults
          });
          stageBreakdown.push({
            stage: stageLabel,
            provider: expResp.provider || activeProvider.provider,
            fallbackUsed: subFallbackUsed,
            query: expQuery,
            ok: true,
            rawCount: Array.isArray(expResp.sources) ? expResp.sources.length : 0,
            acceptedCount: currentEval.accepted.length,
            errorCode: ''
          });
          researchTrace.push(createResearchTraceEntry(cfg, {
            researchId,
            stage: stageLabel,
            provider: expResp.provider || cfg.provider,
            query: expQuery,
            resultsReceived: Array.isArray(expResp.sources) ? expResp.sources.length : 0,
            uniqueResults: currentEval.totalUniqueEvaluated,
            relevantResults: currentEval.accepted.length,
            droppedReasons: currentEval.rejectionReasons || {},
            durationMs,
            status: currentEval.accepted.length > 0 ? 'ok' : 'empty'
          }));
        } else {
          subQueryFailed = true;
          lastSubErrorCode = expResp?.errorCode || 'provider_error';
          lastSubErrorMessage = redactAllProviderSecrets(expResp?.errorMessage || '', cfg.rawEnv);
          stageBreakdown.push({
            stage: stageLabel,
            provider: expResp?.provider || activeProvider.provider,
            fallbackUsed: subFallbackUsed,
            query: expQuery,
            ok: false,
            rawCount: 0,
            acceptedCount: currentEval.accepted.length,
            errorCode: lastSubErrorCode
          });
          researchTrace.push(createResearchTraceEntry(cfg, {
            researchId,
            stage: stageLabel,
            provider: expResp?.provider || cfg.provider,
            query: expQuery,
            resultsReceived: 0,
            uniqueResults: currentEval.totalUniqueEvaluated,
            relevantResults: currentEval.accepted.length,
            droppedReasons: { [lastSubErrorCode]: 1 },
            durationMs,
            status: 'failed'
          }));
          if (
            lastSubErrorCode === 'quota_exceeded' ||
            lastSubErrorCode === 'invalid_api_key' ||
            lastSubErrorCode === 'aborted'
          ) {
            abortedExpansion = true;
          }
        }
      }

      const adequacy = assessSearchPassAdequacy(currentEval.accepted, analysis);
      if (abortedExpansion || (adequacy.adequate && currentEval.accepted.length >= Math.min(2, cfg.maxResults))) {
        break;
      }
    }
  };

  // Stage B — Query Expansion (entity variants, handles, camelCase split, platform/device keywords)
  await runAdaptiveStage('B');

  // Stage C — Source Discovery (t.me, t.me/s, telegram.me, github.com, gitlab.com, reddit.com) if Stage B still needs proof
  const afterStageBAdequacy = assessSearchPassAdequacy(currentEval.accepted, analysis);
  if (!afterStageBAdequacy.adequate && !abortedExpansion && executedQueries.length < cfg.maxQueries) {
    await runAdaptiveStage('C');
  }

  // Post-expansion sparse fallback: if SerpApi Stages A+B+C still yielded < 2 relevant unverified hits,
  // augment cleanly with fallback provider (LangSearch) to merge full-text pages & deduplicate canonical URLs.
  const isSparsePostExpansion =
    !isOptionalContextOnly &&
    analysis.hasDistinguishingEntity &&
    currentEval.accepted.length < 2 &&
    currentEval.accepted.every((s) => s.verificationTier === 'unverified');

  if (
    !fallbackUsed &&
    !abortedExpansion &&
    isSparsePostExpansion &&
    secondaryProviders.length > 0 &&
    !signal?.aborted
  ) {
    for (const sec of secondaryProviders) {
      const secStart = Date.now();
      const secResp = await runSingleProviderQuery({
        cfg,
        providerOverride: sec.provider,
        apiKeyOverride: sec.apiKey,
        cseIdOverride: sec.cseId || '',
        searchQuery: effectiveQuery,
        rawPrompt: rawPrompt || query,
        hl: locale.hl,
        gl: locale.gl,
        googleDomain: locale.googleDomain,
        fetchAiOverview: false,
        fetchCount: langOpts.fetchCount,
        includeTextContent: langOpts.includeTextContent,
        textMaxCharacters: langOpts.textMaxCharacters,
        freshness: langOpts.freshness,
        includeDomains: langOpts.includeDomains,
        excludeDomains: langOpts.excludeDomains,
        maxRetries: 0,
        signal,
        fetchImpl
      });
      recordProviderStat(sec.provider, secResp, Date.now() - secStart);
      if (secResp?.usage) usageRecords.push(secResp.usage);
      if (secResp?.ok && Array.isArray(secResp.sources)) {
        fallbackUsed = true;
        if (!fallbackReason) fallbackReason = 'sparse_primary_results';
        allRawSources.push(...secResp.sources);
        absorbProviderMetadata(secResp);
        currentEval = filterAndRankWebSearchSources(allRawSources, analysis, {
          minRelevance: effectiveMinRelevance,
          maxResults: cfg.maxResults
        });
        researchTrace.push(createResearchTraceEntry(cfg, {
          researchId,
          stage: 'C_fallback_augment',
          provider: sec.provider,
          query: effectiveQuery,
          resultsReceived: secResp.sources.length,
          uniqueResults: currentEval.totalUniqueEvaluated,
          relevantResults: currentEval.accepted.length,
          droppedReasons: currentEval.rejectionReasons || {},
          durationMs: Date.now() - secStart,
          status: currentEval.accepted.length > 0 ? 'ok' : 'empty'
        }));
        if (currentEval.accepted.length >= 2) break;
      }
    }
  }

  // Stage D — Final Consolidation & Verification Classification
  const finalEval = filterAndRankWebSearchSources(allRawSources, analysis, {
    minRelevance: effectiveMinRelevance,
    maxResults: cfg.maxResults
  });

  const finalSources = finalEval.accepted;
  const firstCandidateSummary = candidateSummaries[0] || null;
  const groundedSummary = finalSources.length > 0 && firstCandidateSummary?.summary
    ? sanitizeUntrustedWebText(firstCandidateSummary.summary, 500)
    : '';
  const summaryOrigin = groundedSummary ? (firstCandidateSummary?.origin || capturedSummaryOrigin || '') : '';

  const finalAdequacy = assessSearchPassAdequacy(finalSources, analysis);
  const allUnverifiedSnippets = finalSources.length > 0 && finalSources.every((s) => s.verificationTier === 'unverified');

  /** @type {WebSearchDetailedStatus} */
  let detailedStatus = 'NO_RELEVANT_RESULTS';
  if (finalSources.length > 0) {
    detailedStatus = (subQueryFailed || allUnverifiedSnippets || !finalAdequacy.adequate)
      ? 'PARTIAL'
      : 'SUCCESS';
  } else if (subQueryFailed) {
    detailedStatus = mapErrorToDetailedStatus(lastSubErrorCode);
  }

  const publicStatus = finalSources.length > 0
    ? 'ok'
    : (detailedStatus === 'NO_RELEVANT_RESULTS' ? 'empty' : 'failed');

  const providersUsed = Array.from(providersUsedSet);
  const effectiveProviderLabel = activeProvider.provider || cfg.provider;
  const providerStatus = mapCanonicalProviderStatus(publicStatus, detailedStatus, lastSubErrorCode);

  const result = /** @type {WebSearchExecutionResult} */ ({
    triggered: true,
    researchId,
    status: publicStatus,
    detailedStatus,
    providerStatus,
    provider: effectiveProviderLabel,
    primaryProvider: cfg.provider,
    providersUsed,
    fallbackUsed,
    fallbackReason,
    providerUsageSummary,
    query: effectiveQuery,
    queries: executedQueries,
    stageBreakdown,
    researchTrace,
    sources: finalSources,
    groundedSummary,
    summaryOrigin,
    aiOverview: capturedAiOverview,
    relatedQuestions: Array.from(relatedQuestionsMap.values()),
    relatedSearches: Array.from(relatedSearchesSet),
    locale,
    cached: false,
    errorCode: publicStatus === 'failed' ? lastSubErrorCode : '',
    errorMessage: publicStatus === 'failed' ? sanitizeUntrustedWebText(redactAllProviderSecrets(lastSubErrorMessage, cfg.rawEnv), 240) : '',
    rawResultCount: finalEval.totalUniqueEvaluated,
    filteredOutCount: finalEval.rejectedCount,
    rejectionReasons: finalEval.rejectionReasons || {},
    minRelevance: effectiveMinRelevance,
    intentType: analysis.intentType,
    optionalContextOnly: isOptionalContextOnly,
    requiresExternalVerification: needsExternalVerification,
    usage: aggregateUsageMetadata(usageRecords),
    executedAt: runtimeDateTime.isoTimestamp,
    runtimeDateTime
  });

  if (result.status === 'ok') {
    setCachedWebSearchResult(cacheKey, result, cfg.cacheTtlMs);
  }

  return result;
}
