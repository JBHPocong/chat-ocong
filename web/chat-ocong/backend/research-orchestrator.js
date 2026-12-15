// Unified Research & Information Retrieval Engine
// Coordinates:
// - Smart Intent-Based LangSearch Web Search (Fast vs Deep orchestration) & Source Display Gating
// - Specialized Search & Category Research Adapters (GitHub REST API, Docs, News, etc.)
// - Website Reader (SSRF-guarded, HTML cleaning, Find-in-Page, Link Nav, Comparison)
// - Pure-JS PDF Reader (FlateDecode, page/table extraction, honest scan/no-OCR detection)
// - Deep Research Engine (bounded iterative gap filling & cross-source verification)
// - Independent External RAG (D1 + Vectorize + Workers AI; failure isolated from Web/Docs)
// - Evidence-Based Context Builder & real-time progress events

import { detectInternetRetrievalIntent, extractDomainFromUrl, sanitizeUntrustedWebText } from './workspace-shared.js';
import { executeWebSearch } from './web-search.js';
import { retrieveRagContext } from './external-rag.js';
import { readWebPage, compareWebPages, findInPageContent } from './website-reader.js';
import { readPdfFromUrl } from './pdf-reader.js';
import { validatePublicFetchUrl, runWithConcurrency } from './security-net.js';
import { classifyResearchCategory, executeGitHubResearch, executePlatformDiscoveryFallback } from './specialized-search.js';
import {
  clusterIndependentSources,
  verifyClaimsAndDetectContradictions,
  buildChronologicalTimeline,
  computeGroundedNumericStats
} from './source-verification.js';
import { executeDeepResearch, resolveResearchLimits } from './deep-research.js';
import { buildWebSearchSystemNote, buildRagSystemNote, buildDocumentResearchNote } from './context-builder.js';
import { redactAllProviderSecrets } from './web-search-provider.js';

/**
 * Determine whether External RAG should run for the given prompt & context.
 * @param {string} prompt
 * @param {{ skipRag?: boolean }} [opts]
 * @returns {boolean}
 */
export function shouldRunExternalRag(prompt, opts = {}) {
  if (opts?.skipRag) return false;
  const clean = String(prompt || '').trim();
  if (!clean || clean.length < 3) return false;

  const isPureCasual = /^(?:(?:hai+|halo+|hello+|hi+|hey+|pagi+|siang+|sore+|malam+|selamat\s+(?:pagi|siang|sore|malam)|apa\s+kabar|thanks|thank\s+you|makasih(?:\s+banyak)?|terima\s+kasih|ok|oke|okay|sip|mantap|siap|yoi|gas|bro|cuy|woy|bang|test|tes)(?:\s+(?:ocong|cong|ai|bro|cuy|bang|ya|dong|nih|kah|deh|banget))?[!?. ,]*)+$/i.test(clean);
  if (isPureCasual) return false;

  const isLaughterOrBanter =
    /^(?:(?:wk)+k*|(?:ha)+h*a*|(?:he)+h*e*|lol+|lmao+|wkwkwk+|hahaha+|hehehe+|ngakak+|kocak+|gokil+|anjir+|anjay+|bjir+|mantul+|keren+|bagus+|bener+|setuju+|paham+|ngerti+)(?:\s+(?:banget|bgt|dah|deh|nih|sih|cong|ocong|bro|cuy|ya|nih))?[!?. ,]*$/i.test(clean) ||
    /^(?:(?:(?:hai+|halo+|hello+|hi+|hey+|(?:wk)+k*|(?:ha)+h*a*|(?:he)+h*e*|lol+|wkwkwk+|hahaha+|oke|ok|sip|wah|anjir|anjay)\b[!?. ,]*)+)?(?:(?:lagi\s+)?sibuk\s+(?:gak|ga|nggak|enggak)?|(?:gimana|apa)\s+kabar(?:\s+lu|\s+lo|\s+kamu|\s+hari\s+ini)?|sehat(?:\s+(?:gak|ga|nggak|lu|cong))?|lagi\s+(?:ngapain|apa)|ngapain\s+(?:lu|lo|kamu|nih)?|udah\s+makan|capek\s+(?:ya|gak|banget|bgt)?|(?:gw|gue|aku|saya)\s+(?:mau\s+)?ngobrol(?:\s+aja|\s+nih|\s+dong)?|ngobrol\s+(?:yuk|aja|dong|nih)|temenin\s+(?:gw|gue|aku)|bosen\s+(?:nih|banget)?|gabut\s+(?:nih|banget)?|cerita\s+dong|curhat\s+dong|makasih(?:\s+banyak)?|thanks)(?:\s+(?:ocong|cong|bro|cuy|bang|ai|nih|dong|ya|hari\s+ini|sekarang|banget))*[?!., ]*$/i.test(clean);
  if (isLaughterOrBanter) return false;

  const isPureSimpleMath = /^(?:(?:berapa(?:\s+hasil(?:\s+dari)?)?|hitung(?:kan)?|what\s+is)\s+)?(?:\(?\s*-?\d+(?:[.,]\d+)?\s*\)?(?:\s*(?:[+\-*/×÷^%]|(?<=\d)\s*[xX]\s*(?=\d)|\b(?:kali|bagi|tambah|kurang)\b)\s*\(?\s*-?\d+(?:[.,]\d+)?\s*\)?)+)[? =!.]*$/i.test(clean);
  if (isPureSimpleMath) return false;

  return true;
}

/**
 * Extract all raw HTTP/HTTPS URLs (including local/private targets so SSRF blocks are reported cleanly).
 * @param {string} prompt
 * @returns {string[]}
 */
function extractAllRawUrlsFromPrompt(prompt) {
  const matches = String(prompt || '').match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/gi) || [];
  const unique = [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[),.;:!?]+$/, '').trim();
    if (cleaned && !unique.includes(cleaned)) unique.push(cleaned);
    if (unique.length >= 5) break;
  }
  return unique;
}

/**
 * Detect whether a prompt requires Deep Research vs Fast Search orchestration,
 * Website Reading, PDF Reading, Website Comparison, Fact Verification, or GitHub Research.
 *
 * @param {string} prompt
 * @param {any} intent
 * @param {any} category
 * @param {string[]} rawUrls
 */
export function selectResearchPlan(prompt, intent, category, rawUrls = []) {
  const clean = String(prompt || '').trim();
  const isOptionalOnly = Boolean(intent?.optionalContextOnly);
  const hasExplicitUrls = rawUrls.length > 0;
  const searchEnabled = intent ? Boolean(intent.shouldSearch || hasExplicitUrls) : !isOptionalOnly;

  if (!searchEnabled) {
    return {
      researchMode: 'fast',
      wantsDeepResearch: false,
      wantsWebsiteReader: false,
      wantsPdfReader: false,
      wantsComparison: false,
      wantsFactCheck: false,
      wantsTimeline: false,
      wantsGitHubResearch: false,
      hasExplicitUrls: false
    };
  }

  const isCodingCreationPrompt =
    /\b(?:bikin(?:in)?|buat(?:kan|in)?|generate|create|build|implement(?:asikan)?|bangun(?:kan)?|rancang(?:kan)?|koding(?:in)?|tulis(?:kan|in)?|refactor|debug|fix|perbaiki)\b/i.test(clean) &&
    /\b(?:html|css|js|javascript|typescript|jsx|tsx|php|python|react|vue|tailwind|landing\s+page|halaman\s+web|website|dashboard|komponen|component|tabel|card|ui|ux|multi[- ]?file|kode|code|script|aplikasi)\b/i.test(clean) &&
    !hasExplicitUrls &&
    !/\b(?:deep\s+research|riset\s+mendalam|riset\s+komprehensif|fact\s*check|cek\s+fakta|cari(?:kan)?\s+di\s+(?:internet|web|google)|sumber\s+berita)\b/i.test(clean);

  const hasPdfUrl = rawUrls.some((u) => /\.pdf(?:[?#]|$)/i.test(u)) || /\b(?:baca|ringkas|analisis|ekstrak)\s+(?:file\s+)?pdf\b/i.test(clean);

  const wantsComparison =
    !isCodingCreationPrompt &&
    /\b(?:bandingkan|perbandingan|komparasi|beda(?:nya)?|perbedaan|vs\.?|versus|compare|comparison)\b/i.test(clean) &&
    (rawUrls.length >= 2 || !isOptionalOnly);

  const wantsFactCheck =
    !isCodingCreationPrompt &&
    /\b(?:fact\s*check|cek\s+fakta|verifikasi(?:\s+klaim|\s+kebenaran|\s+informasi)?|benarkah|apakah\s+benar|hoax|validasi\s+sumber)\b/i.test(clean);

  const wantsTimeline =
    !isCodingCreationPrompt &&
    /\b(?:kronologi|timeline|linimasa|urut(?:an)?\s+waktu|sejarah\s+perkembangan|history\s+of|trend\s+analysis|analisis\s+tren)\b/i.test(clean);

  const wantsDeepResearch =
    !isOptionalOnly &&
    !isCodingCreationPrompt &&
    (
      /\b(?:deep\s+research|riset\s+mendalam|investigasi|teliti\s+lebih\s+dalam|laporan\s+riset|analisis\s+mendalam|riset\s+komprehensif|riset\s+multi[- ]?sumber)\b/i.test(clean) ||
      wantsFactCheck ||
      wantsTimeline ||
      category?.id === 'news_investigation' ||
      (wantsComparison && !/perbedaan\s+(?:antara\s+)?(?:var|let|const|==|===|sql|nosql|html\s+dan\s+css)/i.test(clean))
    );

  const wantsGitHubResearch =
    !isOptionalOnly &&
    (category?.id === 'github_research' ||
      (Array.isArray(intent?.analysis?.repoSlugs) && intent.analysis.repoSlugs.length > 0) ||
      Boolean(intent?.analysis?.isUsernameLookup));

  const wantsWebsiteReader = hasExplicitUrls || wantsDeepResearch || wantsComparison || wantsFactCheck;

  const researchMode = wantsDeepResearch
    ? 'deep'
    : (wantsWebsiteReader || wantsGitHubResearch)
      ? 'targeted'
      : 'fast';

  return {
    researchMode,
    wantsDeepResearch,
    wantsWebsiteReader,
    wantsPdfReader: hasPdfUrl,
    wantsComparison,
    wantsFactCheck,
    wantsTimeline,
    wantsGitHubResearch,
    hasExplicitUrls
  };
}

/**
 * Parse requested PDF page numbers if the user asks for specific pages (e.g. "halaman 1-3", "page 2").
 * @param {string} prompt
 * @returns {number[] | undefined}
 */
function extractRequestedPdfPages(prompt) {
  const mRange = String(prompt || '').match(/\b(?:halaman|hal|page|pages|p\.?)\s*(\d{1,3})\s*(?:-|sampai|to)\s*(\d{1,3})\b/i);
  if (mRange) {
    const start = Math.max(1, Number.parseInt(mRange[1], 10));
    const end = Math.min(start + 15, Math.max(start, Number.parseInt(mRange[2], 10)));
    const arr = [];
    for (let p = start; p <= end; p += 1) arr.push(p);
    return arr;
  }
  const mSingle = String(prompt || '').match(/\b(?:halaman|hal|page)\s*(\d{1,3})\b/i);
  if (mSingle) {
    const p = Number.parseInt(mSingle[1], 10);
    if (Number.isFinite(p) && p >= 1) return [p];
  }
  return undefined;
}

/**
 * Unified Research & Information Retrieval Engine.
 * Preserves full backward compatibility with `orchestrateTools()` return schema
 * while adding multi-stage Website/PDF Reading, Deep Research, GitHub API Research,
 * Specialized Search adapters, Source Credibility, Contradiction Detection, and Progress Events.
 */
export async function runUnifiedResearchOrchestrator({
  prompt,
  env = null,
  db = null,
  vectorize = null,
  ai = null,
  userId = null,
  projectId = '',
  ragTopK = 5,
  ragCharBudget = 4500,
  hasAttachments = false,
  hasMediaAttachments = false,
  hasProjectContext = false,
  skipRag = false,
  skipWebSearch = false,
  inlineAttachmentNote = '',
  conversationHistory = [],
  now = undefined,
  timeZone = undefined,
  signal = null,
  onProgress = undefined,
  fetchImpl = globalThis.fetch
} = {}) {
  const progressTimeline = [];
  const reportProgress = (stage, label, status = 'running', detail = '') => {
    const entry = {
      stage,
      label,
      status,
      ...(detail ? { detail: sanitizeUntrustedWebText(detail, 120) } : {}),
      at: Date.now()
    };
    // Avoid duplicate back-to-back identical entries
    const prev = progressTimeline[progressTimeline.length - 1];
    if (!prev || prev.stage !== entry.stage || prev.status !== entry.status || prev.detail !== entry.detail) {
      progressTimeline.push(entry);
    }
    if (typeof onProgress === 'function') {
      try {
        onProgress(entry);
      } catch {}
    }
  };

  // 1. Run External RAG independently (never blocks or aborts Web/Document research)
  const runRagPromise = (async () => {
    if (!db || !userId || !shouldRunExternalRag(prompt, { skipRag })) {
      return {
        matches: [],
        contextText: '',
        mode: 'skipped',
        totalScopedChunks: 0,
        status: 'skipped',
        errorMessage: ''
      };
    }
    try {
      const res = await retrieveRagContext({
        db,
        vectorize,
        ai,
        userId,
        projectId: projectId || '',
        query: prompt,
        topK: ragTopK,
        charBudget: ragCharBudget
      });
      return {
        ...res,
        status: res.matches && res.matches.length > 0 ? 'ok' : 'empty',
        errorMessage: ''
      };
    } catch (err) {
      return {
        matches: [],
        contextText: '',
        mode: 'failed',
        totalScopedChunks: 0,
        status: 'failed',
        errorMessage: err instanceof Error ? err.message : String(err || 'External RAG gagal dijalankan.')
      };
    }
  })();

  // 2. Analyze user intent & classify research strategy + specialized category
  const rawPromptUrls = extractAllRawUrlsFromPrompt(prompt);
  const intent = detectInternetRetrievalIntent(prompt, {
    hasAttachments,
    hasMediaAttachments,
    hasProjectContext,
    conversationHistory,
    now,
    timeZone
  });
  const category = classifyResearchCategory(prompt, intent?.analysis);
  const plan = selectResearchPlan(prompt, intent, category, rawPromptUrls);
  const limits = resolveResearchLimits(env);

  const hasExternalNeed = Boolean(intent.shouldSearch || intent.hasExplicitUrls || plan.hasExplicitUrls);
  const shouldTriggerWeb = !skipWebSearch && hasExternalNeed;
  const optionalContextOnly = Boolean(intent.optionalContextOnly) && !plan.hasExplicitUrls && !intent.shouldSearch;
  const requiresExternalVerification = Boolean(shouldTriggerWeb && (intent.shouldSearch || intent.hasExplicitUrls || plan.hasExplicitUrls));
  const shouldDisplaySources = Boolean(
    shouldTriggerWeb &&
    (intent.shouldDisplaySources || plan.hasExplicitUrls || plan.wantsDeepResearch || plan.wantsComparison || plan.wantsFactCheck || plan.wantsGitHubResearch)
  );

  // 3. Execute Web Search + GitHub Research + Direct URL/PDF Reader concurrently where appropriate
  const runWebAndResearchPromise = (async () => {
    let webSearchResult = {
      triggered: false,
      status: 'skipped',
      providerStatus: 'empty',
      provider: '',
      providersUsed: [],
      fallbackUsed: false,
      fallbackReason: '',
      providerUsageSummary: {},
      query: '',
      queries: [],
      sources: [],
      groundedSummary: '',
      summaryOrigin: '',
      aiOverview: null,
      relatedQuestions: [],
      relatedSearches: [],
      cached: false,
      errorMessage: '',
      rawResultCount: 0,
      filteredOutCount: 0,
      optionalContextOnly,
      requiresExternalVerification
    };

    if (shouldTriggerWeb) {
      reportProgress('searching_web', 'Searching the web', 'running', intent.query || '');
      try {
        // Tune query budget based on strategy (Fast vs Deep/Multi-Query)
        const tunedEnv = plan.wantsDeepResearch
          ? { ...(env || {}), WEB_SEARCH_MAX_QUERIES: String(Math.max(4, limits.maxTotalQueries)) }
          : env;

        webSearchResult = await executeWebSearch({
          query: intent.query || prompt,
          rawPrompt: intent.rawQuery || prompt,
          intentReason: intent.reason || '',
          intentAnalysis: intent.analysis || null,
          optionalContextOnly,
          requiresExternalVerification,
          detectedUrls: intent.detectedUrls,
          env: tunedEnv,
          now,
          timeZone,
          signal,
          fetchImpl
        });

        if (Array.isArray(webSearchResult.queries) && webSearchResult.queries.length > 1) {
          reportProgress('expanding_queries', 'Expanding search queries', 'done', `${webSearchResult.queries.length} query`);
        }
      } catch (err) {
        webSearchResult = {
          triggered: true,
          status: signal?.aborted ? 'aborted' : 'failed',
          detailedStatus: signal?.aborted ? 'SEARCH_FAILED' : 'SEARCH_FAILED',
          providerStatus: 'provider_error',
          provider: String(env?.WEB_SEARCH_PROVIDER || (env?.SERPAPI_API_KEY ? 'serpapi' : 'langsearch')),
          providersUsed: [],
          fallbackUsed: false,
          fallbackReason: '',
          providerUsageSummary: {},
          query: String(intent.query || prompt || '').slice(0, 220),
          queries: [],
          sources: [],
          groundedSummary: '',
          summaryOrigin: '',
          aiOverview: null,
          relatedQuestions: [],
          relatedSearches: [],
          cached: false,
          errorMessage: err instanceof Error ? err.message : String(err || 'Web Search gagal dijalankan.'),
          rawResultCount: 0,
          filteredOutCount: 0,
          optionalContextOnly,
          requiresExternalVerification
        };
      }
    }

    if (signal?.aborted) {
      return {
        webSearch: webSearchResult,
        directReads: [],
        blockedUrls: [],
        githubResearch: null,
        deepResearch: null,
        verification: null,
        comparison: null,
        timeline: [],
        stats: null
      };
    }

    // 3b. Direct URL Reader / PDF Reader for explicit URLs in prompt (enforcing SSRF check even on blocked URLs!)
    const directReads = [];
    const blockedUrls = [];
    const requestedPdfPages = extractRequestedPdfPages(prompt);

    if (rawPromptUrls.length > 0 && !signal?.aborted) {
      const safeUrls = [];
      for (const rawU of rawPromptUrls.slice(0, 4)) {
        const ssrfCheck = validatePublicFetchUrl(rawU);
        if (!ssrfCheck.ok) {
          blockedUrls.push({ url: rawU, reason: ssrfCheck.reason });
        } else {
          safeUrls.push(ssrfCheck.url);
        }
      }

      if (safeUrls.length > 0) {
        reportProgress('reading_sources', 'Reading sources', 'running', `${safeUrls.length} URL`);
        const readResults = await runWithConcurrency(
          safeUrls,
          limits.readConcurrency,
          async (targetUrl) => {
            if (signal?.aborted) return null;
            const page = await readWebPage(targetUrl, {
              timeoutMs: 7500,
              maxBytes: limits.maxPageBytes,
              maxTextChars: 7500,
              signal,
              fetchImpl
            });
            if (page.isPdf && page.ok) {
              reportProgress('analyzing_documents', 'Analyzing documents', 'running', targetUrl);
              const pdf = await readPdfFromUrl(targetUrl, {
                prefetchedBytes: page.pdfBytes,
                pages: requestedPdfPages,
                timeoutMs: 9000,
                maxBytes: limits.maxPdfBytes,
                maxChars: 9000,
                signal,
                fetchImpl
              });
              return {
                sourceKind: 'read_pdf',
                url: pdf.finalUrl || targetUrl,
                domain: pdf.domain || extractDomainFromUrl(targetUrl),
                title: pdf.metadata?.title || extractDomainFromUrl(targetUrl),
                publishedAt: pdf.metadata?.creationDate || pdf.metadata?.modDate || '',
                ok: pdf.ok,
                isPdf: true,
                isScannedOrImageOnly: pdf.isScannedOrImageOnly,
                ocrAvailable: pdf.ocrAvailable,
                pdfScreenshotSupported: pdf.pdfScreenshotSupported,
                pageCount: pdf.pageCount,
                tables: pdf.tables || [],
                chunks: pdf.chunks || [],
                mainText: pdf.extractedText || '',
                snippet: pdf.summary || pdf.errorMessage || '',
                errorCode: pdf.errorCode,
                errorMessage: pdf.errorMessage
              };
            }
              return {
                sourceKind: 'read_webpage',
                url: page.finalUrl || targetUrl,
                domain: page.domain || extractDomainFromUrl(targetUrl),
                title: page.title || extractDomainFromUrl(targetUrl),
                publishedAt: page.publishedAt || '',
                ok: page.ok,
                isPdf: false,
                metadataOnly: Boolean(page.metadataOnly),
                contentDepth: page.metadataOnly ? 'metadata_only' : 'page_text',
                headings: page.headings || [],
                importantLinks: page.importantLinks || [],
                mainText: page.mainText || '',
                snippet: page.description || sanitizeUntrustedWebText(page.mainText, 300),
                wordCount: page.wordCount || 0,
                truncated: page.truncated,
                errorCode: page.errorCode,
                errorMessage: page.errorMessage
              };
            },
            signal
          );
        for (const r of readResults) {
          if (r) directReads.push(r);
        }
      }
    }

    // 3c. GitHub Research Adapter (real metadata, fork vs official, README, releases, + searchQuery fallback)
    let githubResearch = null;
    const isLiveFetch = fetchImpl === globalThis.fetch || env?.ENABLE_PLATFORM_FALLBACK === 'true';
    const isLiveEntityEnrich = fetchImpl === globalThis.fetch || env?.ENABLE_ENTITY_PAGE_READ === 'true';
    const discoveredGitHubSlugs = [];
    for (const s of Array.isArray(webSearchResult?.sources) ? webSearchResult.sources : []) {
      const ghMatch = String(s.url || '').match(/^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i);
      if (ghMatch && !/^(?:topics|search|orgs|users|features|marketplace|settings)$/i.test(ghMatch[1])) {
        discoveredGitHubSlugs.push(`${ghMatch[1]}/${ghMatch[2].replace(/\.git$/i, '')}`);
      }
    }
    const shouldEnrichDiscoveredGitHub =
      isLiveEntityEnrich &&
      shouldTriggerWeb &&
      !optionalContextOnly &&
      Boolean(intent?.analysis?.hasDistinguishingEntity) &&
      discoveredGitHubSlugs.length > 0;

    if ((plan.wantsGitHubResearch || shouldEnrichDiscoveredGitHub) && !signal?.aborted) {
      const slugSet = new Set([
        ...(Array.isArray(intent?.analysis?.repoSlugs) ? intent.analysis.repoSlugs : []),
        ...discoveredGitHubSlugs
      ]);
      for (const rawU of rawPromptUrls) {
        const ghMatch = String(rawU || '').match(/^https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i);
        if (ghMatch && !/^(?:topics|search|orgs|users|features|marketplace|settings)$/i.test(ghMatch[1])) {
          slugSet.add(`${ghMatch[1]}/${ghMatch[2].replace(/\.git$/i, '')}`);
        }
      }
      const username = intent?.analysis?.isUsernameLookup
        ? (intent?.analysis?.specificEntities?.[0] || '').replace(/^@/, '')
        : '';
      const ghSearchQuery = (slugSet.size === 0 && !username && (isLiveFetch || plan.wantsDeepResearch))
        ? (intent?.analysis?.compoundEntities?.[0] || intent?.analysis?.specificEntities?.[0] || '')
        : '';

      if (slugSet.size > 0 || username || ghSearchQuery) {
        reportProgress('reading_sources', 'Reading sources', 'running', 'GitHub Repository');
        githubResearch = await executeGitHubResearch({
          repoSlugs: Array.from(slugSet),
          username,
          searchQuery: ghSearchQuery,
          env,
          signal,
          fetchImpl
        });
      }
    }

    // 3c-2. Auto-Escalation Platform Discovery Fallback when Web Search on a distinguishing entity is empty/sparse
    let platformFallback = null;
    const needsPlatformAutoEscalation =
      shouldTriggerWeb &&
      !optionalContextOnly &&
      !plan.wantsDeepResearch &&
      Boolean(intent?.analysis?.hasDistinguishingEntity) &&
      (isLiveFetch || env?.ENABLE_PLATFORM_FALLBACK === 'true') &&
      ((webSearchResult?.sources?.length || 0) === 0 || webSearchResult?.sources?.every((s) => s.verificationTier === 'unverified'));

    if (needsPlatformAutoEscalation && !signal?.aborted) {
      reportProgress('platform_investigation', 'Investigating platforms', 'running', (intent?.analysis?.specificEntities?.[0] || '').slice(0, 60));
      platformFallback = await executePlatformDiscoveryFallback({
        entities: [...(intent?.analysis?.compoundEntities || []), ...(intent?.analysis?.specificEntities || [])],
        handles: intent?.analysis?.handles || [],
        platformHints: intent?.analysis?.platformHints || [],
        enableTelegramProbe: true,
        enableGitLab: true,
        enableReddit: true,
        env,
        signal,
        fetchImpl
      });
    }

    // 3c-3. Auto-Read top 1-2 primary/community entity URLs when search returned snippet-only hits
    if (
      isLiveEntityEnrich &&
      shouldTriggerWeb &&
      !optionalContextOnly &&
      !plan.wantsDeepResearch &&
      directReads.length === 0 &&
      Boolean(intent?.analysis?.hasDistinguishingEntity) &&
      Array.isArray(webSearchResult?.sources) &&
      webSearchResult.sources.length > 0 &&
      !signal?.aborted
    ) {
      const entityReadTargets = webSearchResult.sources
        .filter((s) => s && s.url && s.contentDepth === 'index_snippet_only' && !/^https?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/i.test(String(s.url)))
        .map((s) => validatePublicFetchUrl(s.url))
        .filter((chk) => chk.ok)
        .map((chk) => chk.url)
        .slice(0, 2);

      if (entityReadTargets.length > 0) {
        reportProgress('reading_sources', 'Reading primary/community sources', 'running', `${entityReadTargets.length} URL`);
        const readEntityPages = await runWithConcurrency(
          entityReadTargets,
          2,
          async (targetUrl) => {
            if (signal?.aborted) return null;
            const page = await readWebPage(targetUrl, {
              timeoutMs: 4500,
              maxBytes: limits.maxPageBytes,
              maxTextChars: 5500,
              signal,
              fetchImpl
            });
            if (!page || !page.ok || page.isPdf) return null;
            return {
              sourceKind: 'read_webpage',
              url: page.finalUrl || targetUrl,
              domain: page.domain || extractDomainFromUrl(targetUrl),
              title: page.title || extractDomainFromUrl(targetUrl),
              publishedAt: page.publishedAt || '',
              ok: page.ok,
              isPdf: false,
              metadataOnly: Boolean(page.metadataOnly),
              contentDepth: page.metadataOnly ? 'metadata_only' : 'page_text',
              headings: page.headings || [],
              importantLinks: page.importantLinks || [],
              mainText: page.mainText || '',
              snippet: page.description || sanitizeUntrustedWebText(page.mainText, 300),
              wordCount: page.wordCount || 0,
              truncated: page.truncated,
              errorCode: page.errorCode,
              errorMessage: page.errorMessage
            };
          },
          signal
        );
        for (const r of readEntityPages) {
          if (r) directReads.push(r);
        }
      }
    }

    // 3d. Deep Research Engine OR Targeted Verification / Comparison
    let deepResearch = null;
    if (plan.wantsDeepResearch && !signal?.aborted) {
      deepResearch = await executeDeepResearch({
        prompt,
        intent,
        category,
        initialWebSearch: webSearchResult,
        env,
        onProgress: (evt) => reportProgress(evt.stage, evt.label, evt.status, evt.detail || ''),
        now,
        timeZone,
        signal,
        fetchImpl
      });
      if (Array.isArray(deepResearch.executedQueries)) {
        const mergedQ = Array.from(new Set([...(webSearchResult.queries || []), ...deepResearch.executedQueries]));
        webSearchResult.queries = mergedQ;
      }
    }

    // Consolidate verification, comparison, timeline, and stats across Deep Research OR Direct Reads + Web Search
    let verification = deepResearch?.verification || null;
    let comparison = deepResearch?.comparison || null;
    let timeline = deepResearch?.timeline || [];
    let stats = deepResearch?.stats || null;

    if (!deepResearch && shouldTriggerWeb) {
      const allDocsForVerify = [
        ...(Array.isArray(webSearchResult.sources) ? webSearchResult.sources : []),
        ...directReads.filter((d) => d.ok)
      ];
      if (allDocsForVerify.length > 0 && !optionalContextOnly) {
        const clusters = clusterIndependentSources(allDocsForVerify, intent?.analysis);
        verification = verifyClaimsAndDetectContradictions(clusters);
        if (plan.wantsComparison && directReads.filter((d) => d.ok && !d.isPdf).length >= 2) {
          reportProgress('comparing_sources', 'Comparing sources', 'running', 'Perbandingan URL');
          comparison = compareWebPages(
            directReads.filter((d) => d.ok && !d.isPdf),
            intent?.analysis?.specificEntities || []
          );
        }
        if (plan.wantsTimeline) {
          timeline = buildChronologicalTimeline(allDocsForVerify);
        }
        stats = computeGroundedNumericStats(allDocsForVerify);
      }
    }

    return {
      webSearch: webSearchResult,
      directReads,
      blockedUrls,
      githubResearch,
      platformFallback,
      deepResearch,
      verification,
      comparison,
      timeline,
      stats
    };
  })();

  const [resolvedRag, resolvedResearch] = await Promise.all([runRagPromise, runWebAndResearchPromise]);
  const resolvedWeb = resolvedResearch.webSearch;

  // Combine citations cleanly (Web Search sources + Platform Fallback + Direct Read URLs/PDFs + GitHub Repos), deduplicated by URL
  const citationMap = new Map();
  const addCitation = (src) => {
    if (!src || !src.url) return;
    const key = String(src.url).trim();
    if (!citationMap.has(key)) {
      citationMap.set(key, src);
    } else {
      const prev = citationMap.get(key);
      citationMap.set(key, {
        ...prev,
        ...src,
        snippet: src.snippet || prev.snippet,
        publishedAt: src.publishedAt || prev.publishedAt
      });
    }
  };

  for (const s of Array.isArray(resolvedWeb.sources) ? resolvedWeb.sources : []) {
    addCitation(s);
  }
  for (const pf of resolvedResearch.platformFallback?.discoveredSources || []) {
    addCitation({
      ...pf,
      verificationTier: pf.contentDepth === 'metadata_only' ? 'unverified' : 'secondary'
    });
  }
  for (const dr of resolvedResearch.deepResearch?.combinedSources || []) {
    addCitation(dr);
  }
  for (const d of resolvedResearch.directReads || []) {
    if (!d.ok) continue;
    addCitation({
      title: d.title,
      domain: d.domain,
      url: d.url,
      snippet: d.snippet,
      sourceType: d.isPdf ? 'document' : 'web',
      metadataOnly: Boolean(d.metadataOnly),
      contentDepth: d.metadataOnly ? 'metadata_only' : 'page_text',
      verificationTier: d.metadataOnly ? 'unverified' : 'primary',
      ...(d.publishedAt ? { publishedAt: d.publishedAt } : {})
    });
  }
  for (const repo of resolvedResearch.githubResearch?.repos || []) {
    addCitation({
      title: `${repo.fullName}${repo.isFork ? ' (Fork)' : ' (Resmi)'}`,
      domain: 'github.com',
      url: repo.url,
      snippet: repo.description || `Repository ${repo.fullName} (${repo.stars} stars)`,
      sourceType: 'web',
      contentDepth: 'page_text',
      verificationTier: repo.isFork ? 'secondary' : 'primary',
      ...(repo.pushedAt ? { publishedAt: repo.pushedAt.slice(0, 10) } : {})
    });
  }

  const combinedWebSources = Array.from(citationMap.values()).slice(0, 10);
  if (combinedWebSources.length > 0 && resolvedWeb.status !== 'ok') {
    const prevWebStatus = resolvedWeb.status;
    resolvedWeb.status = 'ok';
    resolvedWeb.detailedStatus = (resolvedWeb.detailedStatus === 'NO_RELEVANT_RESULTS' || prevWebStatus === 'failed')
      ? (resolvedResearch.platformFallback?.discoveredSources?.length ? 'PARTIAL' : 'SUCCESS')
      : resolvedWeb.detailedStatus;
  }
  if (combinedWebSources.length > 0) {
    resolvedWeb.sources = combinedWebSources;
  }

  // Classify honest detailed error status when explicit direct reads failed and nothing else resolved
  const failedReads = (resolvedResearch.directReads || []).filter((d) => !d.ok);
  if (combinedWebSources.length === 0 && failedReads.length > 0 && resolvedWeb.status !== 'ok') {
    if (failedReads.some((d) => d.errorCode === 'access_restricted')) {
      resolvedWeb.detailedStatus = 'ACCESS_RESTRICTED';
    } else if (failedReads.some((d) => d.errorCode === 'rate_limited')) {
      resolvedWeb.detailedStatus = 'RATE_LIMITED';
    } else if (failedReads.some((d) => d.errorCode === 'timeout')) {
      resolvedWeb.detailedStatus = 'TIMEOUT';
    } else if (failedReads.some((d) => d.errorCode === 'source_unavailable')) {
      resolvedWeb.detailedStatus = 'SOURCE_UNAVAILABLE';
    }
  } else if (
    combinedWebSources.length === 0 &&
    plan.wantsFactCheck &&
    resolvedWeb.detailedStatus === 'NO_RELEVANT_RESULTS'
  ) {
    resolvedWeb.detailedStatus = 'INSUFFICIENT_EVIDENCE';
  }

  const hasWebHits = resolvedWeb.triggered && (resolvedWeb.status === 'ok' || resolvedWeb.status === 'failed' || resolvedWeb.status === 'empty');
  const hasDocHits = (resolvedResearch.directReads?.length || 0) > 0 || (resolvedResearch.blockedUrls?.length || 0) > 0 || Boolean(resolvedResearch.githubResearch?.ok) || Boolean(resolvedResearch.deepResearch?.executed);
  const hasRagHits = Array.isArray(resolvedRag.matches) && resolvedRag.matches.length > 0;

  /** @type {'web_and_rag' | 'web_only' | 'rag_only' | 'none'} */
  let toolMode = 'none';
  if ((hasWebHits || hasDocHits) && hasRagHits) {
    toolMode = 'web_and_rag';
  } else if (hasWebHits || hasDocHits) {
    toolMode = 'web_only';
  } else if (hasRagHits) {
    toolMode = 'rag_only';
  }

  // Aggregate redacted researchTrace across search + platform discovery + deep research
  const researchId = String(resolvedWeb.researchId || resolvedResearch.deepResearch?.researchId || `rs_${Date.now().toString(36)}`);
  const researchTrace = [
    ...(Array.isArray(resolvedWeb.researchTrace) ? resolvedWeb.researchTrace : []),
    ...(Array.isArray(resolvedResearch.platformFallback?.traceEntries)
      ? resolvedResearch.platformFallback.traceEntries.map((t) => ({
          researchId,
          stage: t.stage || 'platform_probe',
          provider: t.provider || 'platform_probe',
          query: redactAllProviderSecrets(t.query || '', env),
          resultsReceived: Number(t.resultsReceived || 0),
          uniqueResults: Number(t.resultsReceived || 0),
          relevantResults: Number(t.resultsReceived || 0),
          droppedReasons: {},
          durationMs: Number(t.durationMs || 0),
          status: t.status || 'ok'
        }))
      : []),
    ...(Array.isArray(resolvedResearch.deepResearch?.stageTrace) ? resolvedResearch.deepResearch.stageTrace : [])
  ];

  const webSearchNote = buildWebSearchSystemNote(resolvedWeb, { now, timeZone, shouldDisplaySources });
  const ragNote = buildRagSystemNote(resolvedRag, inlineAttachmentNote);
  const documentResearchNote = buildDocumentResearchNote({
    category,
    plan,
    directReads: resolvedResearch.directReads,
    blockedUrls: resolvedResearch.blockedUrls,
    githubResearch: resolvedResearch.githubResearch,
    deepResearch: resolvedResearch.deepResearch,
    verification: resolvedResearch.verification,
    comparison: resolvedResearch.comparison,
    timeline: resolvedResearch.timeline,
    stats: resolvedResearch.stats,
    maxContextChars: limits.maxContextChars
  });

  if (shouldDisplaySources && (documentResearchNote || (resolvedWeb.status === 'ok' && !optionalContextOnly))) {
    reportProgress('preparing_report', 'Preparing research report', 'done');
  }

  return {
    researchId,
    researchTrace,
    intent,
    shouldSearch: shouldTriggerWeb,
    shouldDisplaySources,
    intentCategory: intent.intentCategory || 'general_knowledge',
    sourceDisplayReason: intent.sourceDisplayReason || '',
    category,
    researchPlan: plan,
    toolMode,
    rag: resolvedRag,
    webSearch: resolvedWeb,
    internetRetrieval: resolvedWeb,
    directReads: resolvedResearch.directReads,
    blockedUrls: resolvedResearch.blockedUrls,
    githubResearch: resolvedResearch.githubResearch,
    platformFallback: resolvedResearch.platformFallback,
    deepResearch: resolvedResearch.deepResearch,
    verification: resolvedResearch.verification,
    comparison: resolvedResearch.comparison,
    timeline: resolvedResearch.timeline,
    stats: resolvedResearch.stats,
    progressTimeline,
    ragNote,
    webSearchNote,
    documentResearchNote
  };
}
