import {
  sanitizeWebSourceUrl,
  extractDomainFromUrl,
  sanitizeUntrustedWebText
} from './workspace-shared.js';

/**
 * @typedef {Object} WebSearchSource
 * @property {string} title
 * @property {string} domain
 * @property {string} url
 * @property {string} snippet
 * @property {string} [rawText]
 * @property {boolean} [hasFullText]
 * @property {'page_text' | 'index_snippet_only'} [contentDepth]
 * @property {'web'} sourceType
 * @property {string} provider
 * @property {string} [publishedAt]
 */

/**
 * @typedef {Object} ProviderSearchUsage
 * @property {number} inputTokens
 * @property {number} outputTokens
 * @property {number} totalTokens
 */

/**
 * @typedef {Object} ProviderSearchResponse
 * @property {boolean} ok
 * @property {string} provider
 * @property {WebSearchSource[]} sources
 * @property {string} summary
 * @property {boolean} retryable
 * @property {number} statusCode
 * @property {string} errorCode
 * @property {string} errorMessage
 * @property {ProviderSearchUsage | null} [usage]
 * @property {string} [logId]
 */

const SERPAPI_ENDPOINT = 'https://serpapi.com/search.json';
const LANGSEARCH_ENDPOINT = 'https://api.langsearch.com/v1/web-search';
const BRAVE_SEARCH_ENDPOINT = 'https://api.search.brave.com/res/v1/web/search';
const GOOGLE_CSE_ENDPOINT = 'https://www.googleapis.com/customsearch/v1';
const PRIVATE_OR_LOCAL_HOST_RE = /^(localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|0\.0\.0\.0|\[?::1\]?|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|.*\.(?:local|internal|localhost))$/i;
const VALID_LANGSEARCH_FRESHNESS = new Set(['noLimit', 'oneDay', 'oneWeek', 'oneMonth', 'oneYear']);
const LANGSEARCH_DATE_FRESHNESS_RE = /^\d{4}-\d{2}-\d{2}(?:\.\.\d{4}-\d{2}-\d{2})?$/;

/**
 * @param {unknown} text
 * @param {unknown} secret
 * @returns {string}
 */
export function redactWebSearchSecret(text, secret) {
  const raw = String(text || '').replace(/([?&](?:api_key|key)=)[^&\s"'<>]+/gi, '$1[REDACTED]');
  const key = String(secret || '').trim();
  if (!key || key.length < 6) return raw;
  return raw.split(key).join('[REDACTED]');
}

/**
 * Redact all configured search/API keys from log or trace strings.
 * @param {unknown} text
 * @param {Record<string, unknown> | null | undefined} env
 * @returns {string}
 */
export function redactAllProviderSecrets(text, env = null) {
  let out = String(text || '').replace(/([?&](?:api_key|key)=)[^&\s"'<>]+/gi, '$1[REDACTED]');
  const src = env && typeof env === 'object'
    ? env
    : (typeof process !== 'undefined' && process.env ? process.env : {});
  const secretKeys = [
    'SERPAPI_API_KEY',
    'LANGSEARCH_API_KEY',
    'WEB_SEARCH_API_KEY',
    'BRAVE_SEARCH_API_KEY',
    'GOOGLE_CSE_API_KEY',
    'GOOGLE_SEARCH_API_KEY',
    'GITHUB_TOKEN',
    'GEMINI_API_KEY',
    'NVIDIA_API_KEY',
    'OPENAI_API_KEY',
    'GROQ_API_KEY',
    'JWT_SECRET',
    'TERMINAL_SERVICE_SECRET'
  ];
  for (const name of secretKeys) {
    out = redactWebSearchSecret(out, src[name]);
  }
  return out;
}

/**
 * Validate and sanitize external search result URLs.
 * Allows only public http/https URLs and blocks loopback/private network hosts.
 * @param {unknown} rawUrl
 * @returns {string}
 */
export function validatePublicSearchResultUrl(rawUrl) {
  const safe = sanitizeWebSourceUrl(rawUrl);
  if (!safe) return '';
  try {
    const parsed = new URL(safe);
    const hostname = String(parsed.hostname || '').trim().toLowerCase();
    if (!hostname || PRIVATE_OR_LOCAL_HOST_RE.test(hostname)) {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

/**
 * Validate whether a date string returned by a search engine looks like an actual date
 * rather than random noisy text.
 * @param {unknown} rawDate
 * @returns {string}
 */
export function sanitizePlausibleSearchDate(rawDate) {
  const clean = sanitizeUntrustedWebText(rawDate, 40);
  if (!clean) return '';
  if (
    /^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/.test(clean) ||
    /^(?:Jan|Feb|Mar|Apr|May|Mei|Jun|Jul|Aug|Agu|Sep|Oct|Okt|Nov|Dec|Des)[a-z]*\s+\d{1,2},?\s+\d{4}$/i.test(clean) ||
    /^\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Mei|Jun|Jul|Aug|Agu|Sep|Oct|Okt|Nov|Dec|Des)[a-z]*\s+\d{4}$/i.test(clean) ||
    /^\d+\s+(?:second|seconds|minute|minutes|hour|hours|day|days|week|weeks|month|months|year|years|detik|menit|jam|hari|minggu|bulan|tahun)(?:\s+(?:ago|yang\s+lalu|lalu))?$/i.test(clean) ||
    /^(?:today|yesterday|hari\s+ini|kemarin)$/i.test(clean)
  ) {
    return clean;
  }
  return '';
}

/**
 * Normalize a single LangSearch, SerpApi, Brave, or Google CSE item into a safe WebSearchSource.
 * For SerpApi, always prefers canonical `link` over `redirect_link`.
 *
 * @param {Record<string, unknown>} rawItem
 * @param {string} providerName
 * @returns {WebSearchSource | null}
 */
export function normalizeWebSearchResultItem(rawItem, providerName) {
  if (!rawItem || typeof rawItem !== 'object') return null;
  const candidateUrl = providerName === 'serpapi'
    ? (rawItem.link || rawItem.url || rawItem.formattedUrl || '')
    : (rawItem.url || rawItem.link || rawItem.formattedUrl || '');
  const url = validatePublicSearchResultUrl(candidateUrl);
  if (!url) return null;

  const domain = extractDomainFromUrl(url);
  const title = sanitizeUntrustedWebText(rawItem.name || rawItem.title || rawItem.displayed_link || domain || url, 160) || domain || url;
  const rawText = sanitizeUntrustedWebText(rawItem.text || rawItem.content || '', 3000);
  const hasFullText = Boolean(rawText && rawText.length > 0);
  const contentDepth = hasFullText ? 'page_text' : 'index_snippet_only';

  let richSnippetText = '';
  if (!rawItem.snippet && rawItem.rich_snippet && typeof rawItem.rich_snippet === 'object') {
    const ext = [
      ...(Array.isArray(rawItem.rich_snippet?.top?.extensions) ? rawItem.rich_snippet.top.extensions : []),
      ...(Array.isArray(rawItem.rich_snippet?.bottom?.extensions) ? rawItem.rich_snippet.bottom.extensions : [])
    ].filter((v) => typeof v === 'string');
    if (ext.length > 0) richSnippetText = ext.join(' · ');
  }

  const snippetSource = rawItem.snippet || richSnippetText || rawItem.summary || rawItem.description || rawText || '';
  const snippet = sanitizeUntrustedWebText(snippetSource, 380);
  const metaPublished =
    rawItem?.pagemap?.metatags?.[0]?.['article:published_time'] ||
    rawItem?.pagemap?.metatags?.[0]?.['og:updated_time'] ||
    '';
  const rawDateCandidate =
    rawItem.datePublished ||
    rawItem.publishedDate ||
    rawItem.dateLastCrawled ||
    rawItem.publishedAt ||
    rawItem.published_date ||
    metaPublished ||
    (rawItem.date ? sanitizePlausibleSearchDate(rawItem.date) : '') ||
    '';
  const publishedAt = sanitizeUntrustedWebText(rawDateCandidate, 40);
  const displayedLink = sanitizeUntrustedWebText(rawItem.displayed_link || rawItem.displayedLink || '', 160);
  const sourceName = sanitizeUntrustedWebText(rawItem.source || rawItem.sourceName || '', 80);
  const position = Number.isFinite(Number(rawItem.position)) && Number(rawItem.position) > 0
    ? Math.floor(Number(rawItem.position))
    : undefined;

  return {
    title,
    domain,
    url,
    snippet,
    ...(rawText ? { rawText } : {}),
    hasFullText,
    contentDepth,
    sourceType: 'web',
    provider: providerName,
    ...(publishedAt ? { publishedAt } : {}),
    ...(displayedLink ? { displayedLink } : {}),
    ...(sourceName ? { sourceName } : {}),
    ...(position !== undefined ? { position } : {})
  };
}

/**
 * Normalize provider identifier. Supports serpapi (Google Search), langsearch, brave & google_cse.
 * Empty string defaults to 'serpapi' unless caller explicitly passes a provider name.
 * @param {unknown} provider
 * @returns {'serpapi' | 'langsearch' | 'brave' | 'google_cse' | 'multi' | ''}
 */
export function normalizeWebSearchProviderName(provider) {
  const clean = String(provider ?? '').trim().toLowerCase();
  if (!clean || clean === 'serpapi' || clean === 'serp_api' || clean === 'serpapi.com' || clean === 'serpapi_google') {
    return 'serpapi';
  }
  if (clean === 'langsearch' || clean === 'lang_search' || clean === 'langsearch.com') {
    return 'langsearch';
  }
  if (clean === 'brave' || clean === 'brave_search' || clean === 'bravesearch') {
    return 'brave';
  }
  if (clean === 'google_cse' || clean === 'google-cse' || clean === 'google' || clean === 'cse') {
    return 'google_cse';
  }
  if (clean === 'multi' || clean === 'auto') {
    return 'multi';
  }
  return '';
}

export function getSupportedWebSearchProviders() {
  return [
    {
      id: 'serpapi',
      name: 'SerpApi Google Search API',
      endpoint: SERPAPI_ENDPOINT,
      requiresCseId: false
    },
    {
      id: 'langsearch',
      name: 'LangSearch Web Search API',
      endpoint: LANGSEARCH_ENDPOINT,
      requiresCseId: false
    },
    {
      id: 'brave',
      name: 'Brave Web Search API',
      endpoint: BRAVE_SEARCH_ENDPOINT,
      requiresCseId: false
    },
    {
      id: 'google_cse',
      name: 'Google Programmable Search (CSE)',
      endpoint: GOOGLE_CSE_ENDPOINT,
      requiresCseId: true
    }
  ];
}

/**
 * Resolve ordered list of configured live search providers (only those with valid keys/config).
 * Places primary provider (default SerpApi if configured) first, followed by fallback provider
 * (default LangSearch) and any optional secondary providers without fabricating unavailable keys.
 *
 * @param {Record<string, unknown> | null | undefined} env
 * @returns {Array<{ provider: 'serpapi' | 'langsearch' | 'brave' | 'google_cse', apiKey: string, cseId?: string, isPrimary: boolean }>}
 */
export function resolveConfiguredWebSearchProviders(env = null) {
  const source = env && typeof env === 'object'
    ? env
    : (typeof process !== 'undefined' && process.env ? process.env : {});

  const isRealSecret = (v) => {
    const s = String(v || '').trim();
    return Boolean(s) && !/^MY_.*(?:KEY|SECRET|ID)$/i.test(s);
  };

  const serpKey = String(source.SERPAPI_API_KEY || '').trim();
  const langKey = String(source.LANGSEARCH_API_KEY || source.WEB_SEARCH_API_KEY || '').trim();
  const braveKey = String(source.BRAVE_SEARCH_API_KEY || '').trim();
  const googleKey = String(source.GOOGLE_CSE_API_KEY || source.GOOGLE_SEARCH_API_KEY || '').trim();
  const googleCseId = String(source.GOOGLE_CSE_ID || source.GOOGLE_SEARCH_ENGINE_ID || '').trim();

  const available = [];
  if (isRealSecret(serpKey)) {
    available.push({ provider: 'serpapi', apiKey: serpKey, isPrimary: true });
  }
  if (isRealSecret(langKey)) {
    available.push({ provider: 'langsearch', apiKey: langKey, isPrimary: available.length === 0 });
  }
  if (isRealSecret(braveKey)) {
    available.push({ provider: 'brave', apiKey: braveKey, isPrimary: available.length === 0 });
  }
  if (isRealSecret(googleKey) && isRealSecret(googleCseId)) {
    available.push({ provider: 'google_cse', apiKey: googleKey, cseId: googleCseId, isPrimary: available.length === 0 });
  }

  const rawPrimary = String(source.WEB_SEARCH_PROVIDER ?? '').trim();
  const preferred = rawPrimary
    ? normalizeWebSearchProviderName(rawPrimary)
    : (isRealSecret(serpKey) ? 'serpapi' : 'langsearch');
  const rawFallback = String(source.WEB_SEARCH_FALLBACK_PROVIDER ?? 'langsearch').trim();
  const fallback = normalizeWebSearchProviderName(rawFallback);

  const rankOf = (providerName) => {
    if (preferred && preferred !== 'multi' && providerName === preferred) return 0;
    if (fallback && fallback !== 'multi' && providerName === fallback) return 1;
    if (providerName === 'serpapi') return 2;
    if (providerName === 'langsearch') return 3;
    if (providerName === 'brave') return 4;
    if (providerName === 'google_cse') return 5;
    return 9;
  };

  available.sort((a, b) => rankOf(a.provider) - rankOf(b.provider));
  available.forEach((p, idx) => { p.isPrimary = idx === 0; });
  return available;
}

/**
 * Sanitize optional domain lists for LangSearch includeDomains / excludeDomains.
 * @param {unknown} domains
 * @returns {string[]}
 */
function sanitizeDomainList(domains) {
  if (!Array.isArray(domains)) return [];
  const unique = [];
  for (const raw of domains) {
    const clean = String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split('/')[0]
      .trim();
    if (!clean || clean.length > 120 || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(clean)) continue;
    if (PRIVATE_OR_LOCAL_HOST_RE.test(clean)) continue;
    if (!unique.includes(clean)) unique.push(clean);
    if (unique.length >= 10) break;
  }
  return unique;
}

/**
 * Validate optional freshness parameter for LangSearch API.
 * @param {unknown} freshness
 * @returns {string}
 */
function sanitizeLangSearchFreshness(freshness) {
  const clean = String(freshness || '').trim();
  if (!clean || clean === 'noLimit') return '';
  if (VALID_LANGSEARCH_FRESHNESS.has(clean) || LANGSEARCH_DATE_FRESHNESS_RE.test(clean)) {
    return clean;
  }
  return '';
}

/**
 * Classify error codes/messages from LangSearch API cleanly, distinguishing invalid key,
 * daily token/quota exhaustion (non-retryable), and transient RPS/TPM rate limits (retryable).
 * @param {number} httpStatus
 * @param {any} payload
 * @param {string} rawBody
 * @param {string} apiKey
 */
function classifyLangSearchError(httpStatus, payload, rawBody, apiKey) {
  const payloadCodeNum = Number(payload?.code);
  const rawMessage = payload?.message || payload?.msg || payload?.error?.message || payload?.error || rawBody || '';
  const cleanMsg = sanitizeUntrustedWebText(redactWebSearchSecret(String(rawMessage), apiKey), 240);
  const logId = sanitizeUntrustedWebText(String(payload?.log_id || payload?.logId || ''), 64);

  const effectiveStatus = Number.isFinite(payloadCodeNum) && payloadCodeNum >= 400
    ? payloadCodeNum
    : (Number(httpStatus) || 502);

  if (effectiveStatus === 401 || effectiveStatus === 403 || /unauthorized|invalid\s*api\s*key|authentication\s*failed|invalid\s*token/i.test(cleanMsg)) {
    return {
      statusCode: effectiveStatus === 403 ? 403 : 401,
      errorCode: 'invalid_api_key',
      retryable: false,
      errorMessage: cleanMsg
        ? `LANGSEARCH_API_KEY ditolak oleh LangSearch: ${cleanMsg}`
        : `LANGSEARCH_API_KEY tidak valid atau ditolak oleh LangSearch (HTTP ${effectiveStatus}).`,
      logId
    };
  }

  const isQuotaExhausted = /daily\s*(?:token|quota|limit)|token\s*allowance|quota\s*(?:exceeded|exhausted)|insufficient|out\s*of\s*credits|tpd|kuota\s*habis/i.test(cleanMsg);
  if (effectiveStatus === 429 || isQuotaExhausted || /rate\s*limit|too\s*many\s*requests/i.test(cleanMsg)) {
    return {
      statusCode: 429,
      errorCode: isQuotaExhausted ? 'quota_exceeded' : 'rate_limited',
      retryable: !isQuotaExhausted,
      errorMessage: isQuotaExhausted
        ? `Kuota harian atau token LangSearch habis${cleanMsg ? `: ${cleanMsg}` : '.'}`
        : `Rate limit LangSearch tercapai${cleanMsg ? `: ${cleanMsg}` : '.'}`,
      logId
    };
  }

  const retryable = effectiveStatus >= 500;
  return {
    statusCode: effectiveStatus,
    errorCode: 'provider_http_error',
    retryable,
    errorMessage: cleanMsg || `LangSearch API mengembalikan status ${effectiveStatus}.`,
    logId
  };
}

/**
 * Normalize LangSearch token usage metadata safely.
 * @param {any} rawUsage
 * @returns {ProviderSearchUsage | null}
 */
function normalizeLangSearchUsage(rawUsage) {
  if (!rawUsage || typeof rawUsage !== 'object') return null;
  const inputTokens = Math.max(0, Number(rawUsage.input_tokens ?? rawUsage.inputTokens ?? 0) || 0);
  const outputTokens = Math.max(0, Number(rawUsage.output_tokens ?? rawUsage.outputTokens ?? 0) || 0);
  const totalTokens = Math.max(
    inputTokens + outputTokens,
    Number(rawUsage.total_tokens ?? rawUsage.totalTokens ?? 0) || 0
  );
  return { inputTokens, outputTokens, totalTokens };
}

/**
 * Call LangSearch Official Web Search API (`POST https://api.langsearch.com/v1/web-search`).
 * Strictly validates HTTP status, JSON payload `code`, `message`, `data.webPages.value`, and `usage`.
 *
 * @param {Object} params
 * @param {string} params.query
 * @param {string} params.apiKey
 * @param {number} params.maxResults
 * @param {boolean} [params.includeTextContent]
 * @param {number} [params.textMaxCharacters]
 * @param {string} [params.freshness]
 * @param {string[]} [params.includeDomains]
 * @param {string[]} [params.excludeDomains]
 * @param {AbortSignal} params.signal
 * @param {typeof fetch} params.fetchImpl
 * @returns {Promise<ProviderSearchResponse>}
 */
async function callLangSearchProvider({
  query,
  apiKey,
  maxResults,
  includeTextContent = true,
  textMaxCharacters = 2000,
  freshness = '',
  includeDomains = [],
  excludeDomains = [],
  signal,
  fetchImpl
}) {
  /** @type {Record<string, any>} */
  const requestBody = {
    query,
    count: Math.min(10, Math.max(1, Math.floor(Number(maxResults) || 5)))
  };

  const validFreshness = sanitizeLangSearchFreshness(freshness);
  if (validFreshness) {
    requestBody.freshness = validFreshness;
  }

  const cleanIncludeDomains = sanitizeDomainList(includeDomains);
  if (cleanIncludeDomains.length > 0) {
    requestBody.includeDomains = cleanIncludeDomains;
  }

  const cleanExcludeDomains = sanitizeDomainList(excludeDomains);
  if (cleanExcludeDomains.length > 0) {
    requestBody.excludeDomains = cleanExcludeDomains;
  }

  if (includeTextContent) {
    const clampedChars = Math.min(3000, Math.max(400, Math.floor(Number(textMaxCharacters) || 2000)));
    requestBody.contents = {
      text: {
        max_characters: clampedChars
      }
    };
  }

  const res = await fetchImpl(LANGSEARCH_ENDPOINT, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(requestBody),
    signal
  });

  const rawBody = await res.text().catch(() => '');
  let payload = null;
  try {
    payload = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const classified = classifyLangSearchError(res.status, payload, rawBody, apiKey);
    return {
      ok: false,
      provider: 'langsearch',
      providerStatus: classified.statusCode === 429 ? 'rate_limited' : 'provider_error',
      sources: [],
      summary: '',
      retryable: classified.retryable,
      statusCode: classified.statusCode,
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage,
      usage: normalizeLangSearchUsage(payload?.usage),
      ...(classified.logId ? { logId: classified.logId } : {})
    };
  }

  if (!payload || typeof payload !== 'object') {
    return {
      ok: false,
      provider: 'langsearch',
      providerStatus: 'invalid_response',
      sources: [],
      summary: '',
      retryable: true,
      statusCode: 502,
      errorCode: 'invalid_json',
      errorMessage: 'Respons JSON dari LangSearch tidak valid.',
      usage: null
    };
  }

  // Never trust HTTP 200 blindly: verify API-level `code` and error payload first.
  const hasPayloadCode = payload.code !== undefined && payload.code !== null && String(payload.code).trim() !== '';
  const codeStr = hasPayloadCode ? String(payload.code).trim().toLowerCase() : '';
  const isCodeSuccess = !hasPayloadCode || codeStr === '200' || codeStr === '0' || codeStr === 'ok';
  if (!isCodeSuccess || payload.error) {
    const classified = classifyLangSearchError(200, payload, rawBody, apiKey);
    return {
      ok: false,
      provider: 'langsearch',
      providerStatus: classified.statusCode === 429 ? 'rate_limited' : 'provider_error',
      sources: [],
      summary: '',
      retryable: classified.retryable,
      statusCode: classified.statusCode,
      errorCode: classified.errorCode === 'provider_http_error' ? 'provider_error' : classified.errorCode,
      errorMessage: classified.errorMessage,
      usage: normalizeLangSearchUsage(payload?.usage),
      ...(classified.logId ? { logId: classified.logId } : {})
    };
  }

  const webPages = payload?.data?.webPages;
  if (!payload.data || typeof payload.data !== 'object' || !webPages || !Array.isArray(webPages.value)) {
    return {
      ok: false,
      provider: 'langsearch',
      providerStatus: 'invalid_response',
      sources: [],
      summary: '',
      retryable: false,
      statusCode: 502,
      errorCode: 'invalid_response_schema',
      errorMessage: 'Respons LangSearch tidak memiliki struktur data.webPages.value yang valid.',
      usage: normalizeLangSearchUsage(payload?.usage)
    };
  }

  const seenUrls = new Set();
  /** @type {WebSearchSource[]} */
  const sources = [];
  for (const item of webPages.value) {
    const normalized = normalizeWebSearchResultItem(item, 'langsearch');
    if (!normalized || seenUrls.has(normalized.url)) continue;
    seenUrls.add(normalized.url);
    sources.push(normalized);
    if (sources.length >= requestBody.count) break;
  }

  const summary = sanitizeUntrustedWebText(
    payload?.data?.summary || webPages?.summary || '',
    420
  );

  return {
    ok: true,
    provider: 'langsearch',
    providerStatus: sources.length > 0 ? 'success' : 'empty',
    sources,
    summary,
    retryable: false,
    statusCode: 200,
    errorCode: '',
    errorMessage: '',
    usage: normalizeLangSearchUsage(payload?.usage || payload?.data?.usage)
  };
}

/**
 * Brave Web Search API adapter (`GET https://api.search.brave.com/res/v1/web/search`).
 */
async function callBraveSearchProvider({
  query,
  apiKey,
  maxResults,
  freshness = '',
  signal,
  fetchImpl
}) {
  const params = new URLSearchParams({
    q: query,
    count: String(Math.min(10, Math.max(1, Math.floor(Number(maxResults) || 5)))),
    text_decorations: 'false'
  });
  const braveFreshMap = { oneDay: 'pd', oneWeek: 'pw', oneMonth: 'pm', oneYear: 'py' };
  if (freshness && braveFreshMap[freshness]) {
    params.set('freshness', braveFreshMap[freshness]);
  }

  const res = await fetchImpl(`${BRAVE_SEARCH_ENDPOINT}?${params.toString()}`, {
    method: 'GET',
    headers: {
      'Accept': 'application/json',
      'X-Subscription-Token': apiKey
    },
    signal
  });

  const rawBody = await res.text().catch(() => '');
  let payload = null;
  try {
    payload = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const cleanMsg = sanitizeUntrustedWebText(
      redactWebSearchSecret(payload?.error?.detail || payload?.message || rawBody || '', apiKey),
      220
    );
    const isAuth = res.status === 401 || res.status === 403;
    const isRate = res.status === 429;
    return {
      ok: false,
      provider: 'brave',
      providerStatus: isRate ? 'rate_limited' : 'provider_error',
      sources: [],
      summary: '',
      retryable: isRate || res.status >= 500,
      statusCode: res.status,
      errorCode: isAuth ? 'invalid_api_key' : (isRate ? 'rate_limited' : 'provider_http_error'),
      errorMessage: cleanMsg || `Brave Search HTTP ${res.status}`,
      usage: null
    };
  }

  const results = Array.isArray(payload?.web?.results) ? payload.web.results : [];
  const seenUrls = new Set();
  const sources = [];
  for (const item of results) {
    const extraSnippet = Array.isArray(item.extra_snippets) ? item.extra_snippets.join(' ') : '';
    const normalized = normalizeWebSearchResultItem({
      title: item.title,
      url: item.url,
      snippet: item.description || extraSnippet,
      text: extraSnippet,
      datePublished: item.page_age || item.age || ''
    }, 'brave');
    if (!normalized || seenUrls.has(normalized.url)) continue;
    seenUrls.add(normalized.url);
    sources.push(normalized);
    if (sources.length >= Math.min(10, Math.max(1, Number(maxResults) || 5))) break;
  }

  return {
    ok: true,
    provider: 'brave',
    providerStatus: sources.length > 0 ? 'success' : 'empty',
    sources,
    summary: '',
    retryable: false,
    statusCode: 200,
    errorCode: '',
    errorMessage: '',
    usage: null
  };
}

/**
 * Google Programmable Search (CSE) adapter (`GET https://www.googleapis.com/customsearch/v1`).
 */
async function callGoogleCseProvider({
  query,
  apiKey,
  cseId = '',
  maxResults,
  freshness = '',
  signal,
  fetchImpl
}) {
  const cleanCx = String(cseId || '').trim();
  if (!cleanCx) {
    return {
      ok: false,
      provider: 'google_cse',
      sources: [],
      summary: '',
      retryable: false,
      statusCode: 503,
      errorCode: 'missing_cse_id',
      errorMessage: 'GOOGLE_CSE_ID belum dikonfigurasi.',
      usage: null
    };
  }

  const params = new URLSearchParams({
    key: apiKey,
    cx: cleanCx,
    q: query,
    num: String(Math.min(10, Math.max(1, Math.floor(Number(maxResults) || 5))))
  });
  const cseFreshMap = { oneDay: 'd1', oneWeek: 'w1', oneMonth: 'm1', oneYear: 'y1' };
  if (freshness && cseFreshMap[freshness]) {
    params.set('dateRestrict', cseFreshMap[freshness]);
  }

  const res = await fetchImpl(`${GOOGLE_CSE_ENDPOINT}?${params.toString()}`, {
    method: 'GET',
    headers: { 'Accept': 'application/json' },
    signal
  });

  const rawBody = await res.text().catch(() => '');
  let payload = null;
  try {
    payload = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const cleanMsg = sanitizeUntrustedWebText(
      redactWebSearchSecret(payload?.error?.message || rawBody || '', apiKey),
      220
    );
    const isAuth = res.status === 400 || res.status === 401 || res.status === 403;
    const isRate = res.status === 429 || /rateLimitExceeded|dailyLimitExceeded/i.test(cleanMsg);
    return {
      ok: false,
      provider: 'google_cse',
      sources: [],
      summary: '',
      retryable: isRate || res.status >= 500,
      statusCode: res.status,
      errorCode: isRate ? 'rate_limited' : (isAuth ? 'invalid_api_key' : 'provider_http_error'),
      errorMessage: cleanMsg || `Google CSE HTTP ${res.status}`,
      usage: null
    };
  }

  const items = Array.isArray(payload?.items) ? payload.items : [];
  const seenUrls = new Set();
  const sources = [];
  for (const item of items) {
    const normalized = normalizeWebSearchResultItem(item, 'google_cse');
    if (!normalized || seenUrls.has(normalized.url)) continue;
    seenUrls.add(normalized.url);
    sources.push(normalized);
  }

  return {
    ok: true,
    provider: 'google_cse',
    providerStatus: sources.length > 0 ? 'success' : 'empty',
    sources,
    summary: '',
    retryable: false,
    statusCode: 200,
    errorCode: '',
    errorMessage: '',
    usage: null
  };
}

/**
 * Determine dynamic Google Search localization (`hl`, `gl`, `google_domain`) based on query language
 * and context without blindly forcing US/English on Indonesian questions.
 *
 * @param {{ query?: string, rawPrompt?: string, hl?: string, gl?: string, googleDomain?: string }} [opts]
 * @returns {{ hl: string, gl: string, googleDomain: string }}
 */
export function resolveSerpApiLocaleParams({
  query = '',
  rawPrompt = '',
  hl = '',
  gl = '',
  googleDomain = ''
} = {}) {
  const explicitHl = String(hl || '').trim().toLowerCase();
  const explicitGl = String(gl || '').trim().toLowerCase();
  const explicitDomain = String(googleDomain || '').trim().toLowerCase();
  if (explicitHl && explicitGl && explicitDomain) {
    return { hl: explicitHl, gl: explicitGl, googleDomain: explicitDomain };
  }

  const combined = `${rawPrompt || ''} ${query || ''}`.trim();
  const hasIndonesianCue =
    /\b(?:apa|apakah|siapa|siapakah|dimana|di\s*mana|bagaimana|gimana|kenapa|mengapa|berapa|kapan|berita|terbaru|terkini|hari\s+ini|sekarang|indonesia|jakarta|rupiah|harga|kurs|cuaca|cara|perbedaan|pengertian|adalah|yang|dan|atau|dari|untuk|dengan|pada|dalam|di\s+(?:telegram|github|gitlab|internet)|resmi|panduan|dokumentasi|sumber|referensi|bandingkan|riset|cari(?:kan)?|temukan|telusuri|perbandingan|masih|aktif)\b/i.test(combined) ||
    /\.id\b/i.test(combined);

  const defaultLocale = hasIndonesianCue
    ? { hl: 'id', gl: 'id', googleDomain: 'google.co.id' }
    : { hl: 'en', gl: 'us', googleDomain: 'google.com' };

  return {
    hl: explicitHl || defaultLocale.hl,
    gl: explicitGl || defaultLocale.gl,
    googleDomain: explicitDomain || defaultLocale.googleDomain
  };
}

function collectSerpApiTextBlocks(blocks, depth = 0) {
  if (!Array.isArray(blocks) || depth > 4) return [];
  const parts = [];
  for (const blk of blocks) {
    if (!blk || typeof blk !== 'object') continue;
    if (typeof blk.snippet === 'string' && blk.snippet.trim()) {
      parts.push(blk.snippet.trim());
    }
    if (typeof blk.text === 'string' && blk.text.trim()) {
      parts.push(blk.text.trim());
    }
    if (typeof blk.title === 'string' && blk.title.trim() && blk.type === 'heading') {
      parts.push(blk.title.trim());
    }
    if (Array.isArray(blk.list)) {
      for (const li of blk.list) {
        if (typeof li === 'string' && li.trim()) {
          parts.push(li.trim());
        } else if (li && typeof li === 'object') {
          if (typeof li.snippet === 'string' && li.snippet.trim()) parts.push(li.snippet.trim());
          else if (typeof li.title === 'string' && li.title.trim()) parts.push(li.title.trim());
          if (Array.isArray(li.text_blocks)) {
            parts.push(...collectSerpApiTextBlocks(li.text_blocks, depth + 1));
          }
        }
      }
    }
    if (Array.isArray(blk.text_blocks)) {
      parts.push(...collectSerpApiTextBlocks(blk.text_blocks, depth + 1));
    }
  }
  return parts;
}

/**
 * Safely extract SerpApi `ai_overview` without confusing `page_token` or `serpapi_link` with content.
 * @param {any} rawAiOverview
 */
export function extractSerpApiAiOverview(rawAiOverview) {
  if (!rawAiOverview || typeof rawAiOverview !== 'object') {
    return { present: false, text: '', references: [], pageToken: '', hasPageTokenOnly: false };
  }
  const blockTexts = collectSerpApiTextBlocks(rawAiOverview.text_blocks);
  const directText = [
    typeof rawAiOverview.snippet === 'string' ? rawAiOverview.snippet.trim() : '',
    typeof rawAiOverview.summary === 'string' ? rawAiOverview.summary.trim() : '',
    typeof rawAiOverview.markdown === 'string' ? rawAiOverview.markdown.trim() : '',
    ...blockTexts
  ]
    .filter(Boolean)
    .join(' ');
  const cleanText = sanitizeUntrustedWebText(directText, 900);
  const pageToken = typeof rawAiOverview.page_token === 'string' ? rawAiOverview.page_token.trim() : '';

  const references = [];
  if (Array.isArray(rawAiOverview.references)) {
    for (const ref of rawAiOverview.references) {
      if (!ref || typeof ref !== 'object') continue;
      const safeUrl = validatePublicSearchResultUrl(ref.link || ref.url || '');
      if (!safeUrl) continue;
      references.push({
        title: sanitizeUntrustedWebText(ref.title || ref.source || safeUrl, 140),
        url: safeUrl,
        source: sanitizeUntrustedWebText(ref.source || '', 80)
      });
      if (references.length >= 6) break;
    }
  }

  return {
    present: Boolean(cleanText || pageToken || references.length > 0),
    text: cleanText,
    references,
    pageToken,
    hasPageTokenOnly: Boolean(!cleanText && (pageToken || rawAiOverview.serpapi_link))
  };
}

/**
 * Optional follow-up call to SerpApi Google AI Overview endpoint (`engine=google_ai_overview`)
 * behind strict timeout; never blocks or fails primary organic search results.
 */
async function fetchSerpApiAiOverviewByToken({
  pageToken,
  apiKey,
  timeoutMs = 3000,
  signal = null,
  fetchImpl = globalThis.fetch
}) {
  if (!pageToken || !apiKey || signal?.aborted) return null;
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  if (signal && typeof signal.addEventListener === 'function') {
    signal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), Math.min(4000, Math.max(800, timeoutMs)));
  try {
    const params = new URLSearchParams({
      engine: 'google_ai_overview',
      page_token: pageToken,
      api_key: apiKey
    });
    const res = await fetchImpl(`${SERPAPI_ENDPOINT}?${params.toString()}`, {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      signal: controller.signal
    });
    if (!res.ok) return null;
    const payload = await res.json().catch(() => null);
    if (!payload || payload.error) return null;
    const parsed = extractSerpApiAiOverview(payload.ai_overview || payload);
    return parsed.text ? parsed : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    if (signal && typeof signal.removeEventListener === 'function') {
      signal.removeEventListener('abort', onParentAbort);
    }
  }
}

/**
 * Classify SerpApi HTTP / JSON-level errors accurately (never trusting HTTP 200 blindly).
 */
function classifySerpApiError(httpStatus, payload, rawBody, apiKey) {
  const rawErr = payload?.error || payload?.message || payload?.search_metadata?.error || rawBody || '';
  const cleanMsg = sanitizeUntrustedWebText(redactWebSearchSecret(String(rawErr), apiKey), 240);
  const status = Number(httpStatus) || 502;

  if (status === 401 || status === 403 || /invalid\s*api\s*key|unauthorized|authentication\s*failed/i.test(cleanMsg)) {
    return {
      statusCode: status === 403 ? 403 : 401,
      errorCode: 'invalid_api_key',
      providerStatus: 'provider_error',
      retryable: false,
      errorMessage: cleanMsg
        ? `SERPAPI_API_KEY ditolak oleh SerpApi: ${cleanMsg}`
        : `SERPAPI_API_KEY tidak valid atau ditolak oleh SerpApi (HTTP ${status}).`
    };
  }

  const isQuota = /run\s+out\s+of\s+searches|monthly\s+(?:search|quota)|plan\s+limit|upgrade\s+your\s+plan|insufficient\s+credits|out\s+of\s+credits|quota\s*(?:exceeded|exhausted)/i.test(cleanMsg);
  if (status === 429 || isQuota || /rate\s*limit|too\s*many\s*requests|throttl/i.test(cleanMsg)) {
    return {
      statusCode: 429,
      errorCode: isQuota ? 'quota_exceeded' : 'rate_limited',
      providerStatus: 'rate_limited',
      retryable: !isQuota,
      errorMessage: isQuota
        ? `Kuota pencarian SerpApi habis${cleanMsg ? `: ${cleanMsg}` : '.'}`
        : `Rate limit SerpApi tercapai${cleanMsg ? `: ${cleanMsg}` : '.'}`
    };
  }

  const retryable = status >= 500 || status === 408;
  return {
    statusCode: status >= 400 ? status : 502,
    errorCode: status >= 500 ? 'provider_http_error' : 'provider_error',
    providerStatus: 'provider_error',
    retryable,
    errorMessage: cleanMsg || `SerpApi mengembalikan error (${status}).`
  };
}

/**
 * SerpApi Google Search adapter (`GET https://serpapi.com/search.json`).
 * Parses organic_results, search_metadata, search_information, pagination,
 * related_questions, related_searches, and optional ai_overview safely.
 */
async function callSerpApiProvider({
  query,
  rawPrompt = '',
  apiKey,
  maxResults = 10,
  freshness = '',
  hl = '',
  gl = '',
  googleDomain = '',
  start = 0,
  fetchAiOverview = false,
  signal,
  fetchImpl
}) {
  const numResults = Math.min(10, Math.max(1, Math.floor(Number(maxResults) || 10)));
  const locale = resolveSerpApiLocaleParams({ query, rawPrompt, hl, gl, googleDomain });
  const params = new URLSearchParams({
    engine: 'google',
    q: query,
    api_key: apiKey,
    num: String(numResults),
    hl: locale.hl,
    gl: locale.gl,
    google_domain: locale.googleDomain
  });

  if (Number.isFinite(Number(start)) && Number(start) > 0) {
    params.set('start', String(Math.floor(Number(start))));
  }

  const tbsMap = { oneDay: 'qdr:d', oneWeek: 'qdr:w', oneMonth: 'qdr:m', oneYear: 'qdr:y' };
  const cleanFreshness = sanitizeLangSearchFreshness(freshness);
  if (cleanFreshness && tbsMap[cleanFreshness]) {
    params.set('tbs', tbsMap[cleanFreshness]);
  }

  const res = await fetchImpl(`${SERPAPI_ENDPOINT}?${params.toString()}`, {
    method: 'GET',
    headers: { 'Accept': 'application/json' },
    signal
  });

  const rawBody = await res.text().catch(() => '');
  let payload = null;
  try {
    payload = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const classified = classifySerpApiError(res.status, payload, rawBody, apiKey);
    return {
      ok: false,
      provider: 'serpapi',
      providerStatus: classified.providerStatus,
      sources: [],
      summary: '',
      retryable: classified.retryable,
      statusCode: classified.statusCode,
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage,
      usage: null,
      locale
    };
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      ok: false,
      provider: 'serpapi',
      providerStatus: 'invalid_response',
      sources: [],
      summary: '',
      retryable: true,
      statusCode: 502,
      errorCode: 'invalid_json',
      errorMessage: 'Respons JSON dari SerpApi tidak valid.',
      usage: null,
      locale
    };
  }

  // SerpApi reports Google zero-hit queries as `error: "Google hasn't returned any results for this query."`
  // Treat empty search response honestly as ok + empty rather than provider failure.
  if (payload.error && /hasn.?t\s+returned\s+any\s+results|did\s+not\s+match\s+any\s+documents|no\s+results\s+found/i.test(String(payload.error))) {
    return {
      ok: true,
      provider: 'serpapi',
      providerStatus: 'empty',
      sources: [],
      summary: '',
      summaryOrigin: '',
      aiOverview: null,
      relatedQuestions: [],
      relatedSearches: [],
      searchInformation: payload.search_information || null,
      searchMetadata: payload.search_metadata
        ? {
            id: String(payload.search_metadata.id || ''),
            status: String(payload.search_metadata.status || 'Success'),
            totalTimeTaken: Number(payload.search_metadata.total_time_taken || 0)
          }
        : null,
      retryable: false,
      statusCode: 200,
      errorCode: '',
      errorMessage: '',
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, searches: 1 },
      locale
    };
  }

  if (payload.error || String(payload?.search_metadata?.status || '').toLowerCase() === 'error') {
    const classified = classifySerpApiError(200, payload, rawBody, apiKey);
    return {
      ok: false,
      provider: 'serpapi',
      providerStatus: classified.providerStatus,
      sources: [],
      summary: '',
      retryable: classified.retryable,
      statusCode: classified.statusCode,
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage,
      usage: null,
      locale
    };
  }

  const hasKnownResultContainers =
    Array.isArray(payload.organic_results) ||
    Boolean(payload.search_information) ||
    Boolean(payload.search_metadata) ||
    Boolean(payload.answer_box) ||
    Boolean(payload.knowledge_graph);

  if (!hasKnownResultContainers) {
    return {
      ok: false,
      provider: 'serpapi',
      providerStatus: 'invalid_response',
      sources: [],
      summary: '',
      retryable: false,
      statusCode: 502,
      errorCode: 'invalid_response_schema',
      errorMessage: 'Respons SerpApi tidak memiliki struktur hasil pencarian Google yang valid.',
      usage: null,
      locale
    };
  }

  const organicItems = Array.isArray(payload.organic_results) ? payload.organic_results : [];
  const seenUrls = new Set();
  /** @type {WebSearchSource[]} */
  const sources = [];

  for (const item of organicItems) {
    const normalized = normalizeWebSearchResultItem(item, 'serpapi');
    if (!normalized || seenUrls.has(normalized.url)) continue;
    seenUrls.add(normalized.url);
    sources.push(normalized);
    if (sources.length >= numResults) break;
  }

  const relatedQuestions = Array.isArray(payload.related_questions)
    ? payload.related_questions
        .map((rq) => {
          const safeLink = rq?.link ? validatePublicSearchResultUrl(rq.link) : '';
          const question = sanitizeUntrustedWebText(rq?.question || '', 180);
          const snippet = sanitizeUntrustedWebText(rq?.snippet || '', 320);
          if (!question) return null;
          return {
            question,
            ...(snippet ? { snippet } : {}),
            ...(safeLink ? { url: safeLink } : {}),
            ...(rq?.title ? { title: sanitizeUntrustedWebText(rq.title, 140) } : {})
          };
        })
        .filter(Boolean)
        .slice(0, 5)
    : [];

  const relatedSearches = Array.isArray(payload.related_searches)
    ? payload.related_searches
        .map((rs) => sanitizeUntrustedWebText(rs?.query || rs?.title || '', 120))
        .filter(Boolean)
        .slice(0, 6)
    : [];

  // Optional AI Overview handling: never confuse page_token / serpapi_link with content
  let aiOverview = extractSerpApiAiOverview(payload.ai_overview);
  if (fetchAiOverview && aiOverview.hasPageTokenOnly && aiOverview.pageToken && !signal?.aborted) {
    const fetchedOverview = await fetchSerpApiAiOverviewByToken({
      pageToken: aiOverview.pageToken,
      apiKey,
      timeoutMs: 2800,
      signal,
      fetchImpl
    });
    if (fetchedOverview && fetchedOverview.text) {
      aiOverview = fetchedOverview;
    }
  }

  const answerBoxSnippet = sanitizeUntrustedWebText(
    payload?.answer_box?.answer ||
      payload?.answer_box?.snippet ||
      payload?.answer_box?.result ||
      payload?.knowledge_graph?.description ||
      '',
    420
  );

  let summary = '';
  let summaryOrigin = '';
  if (aiOverview.text) {
    summary = aiOverview.text.slice(0, 500);
    summaryOrigin = 'google_ai_overview';
  } else if (answerBoxSnippet) {
    summary = answerBoxSnippet;
    summaryOrigin = 'answer_box';
  }

  const rawSearchMeta = payload.search_metadata && typeof payload.search_metadata === 'object'
    ? {
        id: sanitizeUntrustedWebText(payload.search_metadata.id || '', 64),
        status: sanitizeUntrustedWebText(payload.search_metadata.status || 'Success', 32),
        createdAt: sanitizeUntrustedWebText(payload.search_metadata.created_at || '', 40),
        totalTimeTaken: Number(payload.search_metadata.total_time_taken || 0)
      }
    : null;

  const searchInfo = payload.search_information && typeof payload.search_information === 'object'
    ? {
        queryDisplayed: sanitizeUntrustedWebText(payload.search_information.query_displayed || query, 180),
        totalResults: Number(payload.search_information.total_results || 0) || 0,
        timeTakenDisplayed: Number(payload.search_information.time_taken_displayed || 0) || 0
      }
    : null;

  return {
    ok: true,
    provider: 'serpapi',
    providerStatus: sources.length > 0 ? 'success' : 'empty',
    sources,
    summary,
    summaryOrigin,
    aiOverview: aiOverview.present ? aiOverview : null,
    relatedQuestions,
    relatedSearches,
    searchInformation: searchInfo,
    searchMetadata: rawSearchMeta,
    hasNextPage: Boolean(payload?.serpapi_pagination?.next || payload?.pagination?.next),
    retryable: false,
    statusCode: 200,
    errorCode: '',
    errorMessage: '',
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, searches: 1 },
    locale
  };
}

/** @type {Record<string, (params: any) => Promise<ProviderSearchResponse>>} */
const PROVIDER_ADAPTERS = {
  serpapi: callSerpApiProvider,
  langsearch: callLangSearchProvider,
  brave: callBraveSearchProvider,
  google_cse: callGoogleCseProvider
};

/**
 * Execute a single HTTP request to the configured Web Search provider (SerpApi, LangSearch, Brave, or Google CSE).
 * Retains clean provider adapter abstraction so multi-provider search does not rewrite orchestration.
 *
 * @param {Object} opts
 * @param {string} [opts.provider]
 * @param {string} opts.apiKey
 * @param {string} [opts.cseId]
 * @param {string} opts.query
 * @param {string} [opts.rawPrompt]
 * @param {number} [opts.maxResults]
 * @param {number} [opts.timeoutMs]
 * @param {boolean} [opts.includeTextContent]
 * @param {number} [opts.textMaxCharacters]
 * @param {string} [opts.freshness]
 * @param {string[]} [opts.includeDomains]
 * @param {string[]} [opts.excludeDomains]
 * @param {string} [opts.hl]
 * @param {string} [opts.gl]
 * @param {string} [opts.googleDomain]
 * @param {number} [opts.start]
 * @param {boolean} [opts.fetchAiOverview]
 * @param {AbortSignal | null} [opts.signal]
 * @param {typeof fetch} [opts.fetchImpl]
 * @returns {Promise<ProviderSearchResponse>}
 */
export async function executeProviderSearch({
  provider = 'serpapi',
  apiKey,
  cseId = '',
  query,
  rawPrompt = '',
  maxResults = 10,
  timeoutMs = 12000,
  includeTextContent = true,
  textMaxCharacters = 2000,
  freshness = '',
  includeDomains = [],
  excludeDomains = [],
  hl = '',
  gl = '',
  googleDomain = '',
  start = 0,
  fetchAiOverview = false,
  signal = null,
  fetchImpl = globalThis.fetch
} = {}) {
  const normalizedProvider = normalizeWebSearchProviderName(provider);
  const adapter = (normalizedProvider && normalizedProvider !== 'multi') ? PROVIDER_ADAPTERS[normalizedProvider] : null;
  if (!normalizedProvider || !adapter) {
    return {
      ok: false,
      provider: String(provider || ''),
      providerStatus: 'provider_error',
      sources: [],
      summary: '',
      retryable: false,
      statusCode: 400,
      errorCode: 'unsupported_provider',
      errorMessage: `Provider web search "${String(provider || '')}" tidak didukung. Gunakan serpapi, langsearch, brave, atau google_cse.`,
      usage: null
    };
  }

  if (signal?.aborted) {
    return {
      ok: false,
      provider: normalizedProvider,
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

  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey || /^MY_.*API_KEY$/i.test(cleanKey)) {
    const missingEnvName = normalizedProvider === 'serpapi'
      ? 'SERPAPI_API_KEY'
      : normalizedProvider === 'brave'
        ? 'BRAVE_SEARCH_API_KEY'
        : normalizedProvider === 'google_cse'
          ? 'GOOGLE_CSE_API_KEY'
          : 'LANGSEARCH_API_KEY';
    return {
      ok: false,
      provider: normalizedProvider,
      providerStatus: 'provider_error',
      sources: [],
      summary: '',
      retryable: false,
      statusCode: 503,
      errorCode: 'missing_api_key',
      errorMessage: `${missingEnvName} belum dikonfigurasi di Worker Secrets.`,
      usage: null
    };
  }

  const cleanQuery = String(query || '').trim().slice(0, 240);
  if (!cleanQuery) {
    return {
      ok: false,
      provider: normalizedProvider,
      providerStatus: 'provider_error',
      sources: [],
      summary: '',
      retryable: false,
      statusCode: 400,
      errorCode: 'empty_query',
      errorMessage: 'Query pencarian tidak boleh kosong.',
      usage: null
    };
  }

  const clampedMax = Math.min(10, Math.max(1, Math.floor(Number(maxResults) || 10)));
  const clampedTimeout = Math.min(25000, Math.max(150, Math.floor(Number(timeoutMs) || 12000)));
  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;

  const controller = new AbortController();
  let abortedByTimeout = false;
  let abortedByCaller = false;
  const onExternalAbort = () => {
    abortedByCaller = true;
    controller.abort();
  };
  if (signal && typeof signal.addEventListener === 'function') {
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => {
    abortedByTimeout = true;
    controller.abort();
  }, clampedTimeout);

  try {
    return await adapter({
      query: cleanQuery,
      rawPrompt,
      apiKey: cleanKey,
      cseId,
      maxResults: clampedMax,
      includeTextContent,
      textMaxCharacters,
      freshness,
      includeDomains,
      excludeDomains,
      hl,
      gl,
      googleDomain,
      start,
      fetchAiOverview,
      signal: controller.signal,
      fetchImpl: doFetch
    });
  } catch (err) {
    if (abortedByCaller || signal?.aborted) {
      return {
        ok: false,
        provider: normalizedProvider,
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
    const isAbort = abortedByTimeout || err?.name === 'AbortError' || /abort|timeout/i.test(String(err?.message || ''));
    const rawMsg = redactWebSearchSecret(err?.message || 'Gagal menghubungi provider pencarian web.', cleanKey);
    return {
      ok: false,
      provider: normalizedProvider,
      providerStatus: isAbort ? 'timeout' : 'provider_error',
      sources: [],
      summary: '',
      retryable: true,
      statusCode: isAbort ? 504 : 502,
      errorCode: isAbort ? 'timeout' : 'network_error',
      errorMessage: isAbort
        ? `Permintaan Web Search (${normalizedProvider}) timeout setelah ${clampedTimeout}ms.`
        : sanitizeUntrustedWebText(rawMsg, 220),
      usage: null
    };
  } finally {
    clearTimeout(timer);
    if (signal && typeof signal.removeEventListener === 'function') {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
