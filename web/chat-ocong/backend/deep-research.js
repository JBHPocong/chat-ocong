// Bounded Iterative Deep Research Engine
// Flow: Objective -> Research Questions -> Search Queries -> Multi-Query Search ->
//       Read Relevant Pages/PDFs -> Extract Evidence -> Identify Gaps ->
//       Additional Search -> Cross-Source Verification -> Synthesize Findings

import { extractDomainFromUrl, sanitizeUntrustedWebText } from './workspace-shared.js';
import { executeWebSearch } from './web-search.js';
import { readWebPage, findInPageContent, selectImportantInternalLinks, compareWebPages } from './website-reader.js';
import { readPdfFromUrl } from './pdf-reader.js';
import { executeGitHubResearch, executePlatformDiscoveryFallback } from './specialized-search.js';
import {
  clusterIndependentSources,
  verifyClaimsAndDetectContradictions,
  computeGroundedNumericStats,
  buildChronologicalTimeline
} from './source-verification.js';
import { runWithConcurrency } from './security-net.js';

/**
 * Resolve bounded Deep Research limits from Cloudflare Worker / Node env vars.
 * @param {Record<string, unknown> | null | undefined} env
 */
export function resolveResearchLimits(env) {
  const src = env && typeof env === 'object'
    ? env
    : (typeof process !== 'undefined' && process.env ? process.env : {});

  const clampInt = (raw, def, min, max) => {
    const n = Number.parseInt(String(raw ?? def), 10);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  };

  return {
    maxIterations: clampInt(src.RESEARCH_MAX_ITERATIONS, 2, 1, 3),
    maxTotalQueries: clampInt(src.RESEARCH_MAX_QUERIES || src.WEB_SEARCH_MAX_QUERIES, 6, 1, 8),
    maxSourcesToRead: clampInt(src.RESEARCH_MAX_SOURCES_TO_READ, 4, 1, 6),
    readConcurrency: clampInt(src.RESEARCH_CONCURRENCY || src.WEB_SEARCH_CONCURRENCY, 2, 1, 3),
    timeoutMs: clampInt(src.RESEARCH_TIMEOUT_MS, 18000, 4000, 30000),
    maxPageBytes: clampInt(src.RESEARCH_MAX_PAGE_BYTES, 1500 * 1024, 64 * 1024, 4 * 1024 * 1024),
    maxPdfBytes: clampInt(src.RESEARCH_MAX_PDF_BYTES, 4 * 1024 * 1024, 128 * 1024, 6 * 1024 * 1024),
    maxContextChars: clampInt(src.RESEARCH_MAX_CONTEXT_CHARS, 9500, 3000, 16000)
  };
}

/**
 * Generate 2-4 concrete research sub-questions from objective, entities, and category.
 * @param {string} prompt
 * @param {any} analysis
 * @param {any} category
 * @returns {string[]}
 */
export function generateResearchQuestions(prompt, analysis, category) {
  const entity = analysis?.compoundEntities?.[0] || analysis?.specificEntities?.[0] || analysis?.primaryEntities?.[0] || '';
  const questions = [];

  if (category?.id === 'github_research') {
    questions.push(`Apa repository resmi ${entity || 'proyek ini'} vs fork atau tiruannya?`);
    questions.push(`Apa isi README, bahasa/arsitektur, lisensi, dan rilis/changelog terbaru?`);
  } else if (category?.id === 'news_investigation') {
    questions.push(`Apa fakta inti yang terkonfirmasi dari beberapa sumber independen terkait ${entity || 'topik ini'}?`);
    questions.push(`Bagaimana kronologi waktu dan apakah ada pertentangan laporan antar media?`);
  } else if (/\b(bandingkan|perbandingan|komparasi|vs|versus|compare)\b/i.test(prompt)) {
    questions.push(`Apa perbedaan fitur, arsitektur, versi, atau metrik aktual antar objek yang dibandingkan?`);
    questions.push(`Apa kelebihan, keterbatasan, dan bukti resmi masing-masing sumber?`);
  } else if (/\b(verifikasi|fact\s*check|cek\s+fakta|benarkah|apakah\s+benar)\b/i.test(prompt)) {
    questions.push(`Apakah klaim didukung sumber primer atau dokumentasi resmi?`);
    questions.push(`Adakah bukti pembanding yang membantah atau mengoreksi klaim tersebut?`);
  } else {
    questions.push(`Apa fakta utama dan sumber primer paling kredibel mengenai ${entity || 'topik riset'}?`);
    questions.push(`Bagaimana bukti pendukung, tanggal publikasi, serta batas atau celah informasinya?`);
  }

  return questions.slice(0, 4);
}

/**
 * Identify information gaps after reading initial sources.
 * @param {Array<any>} readDocs
 * @param {ReturnType<typeof verifyClaimsAndDetectContradictions>} verification
 * @param {any} analysis
 * @returns {string[]}
 */
function identifyInformationGaps(readDocs, verification, analysis) {
  const gaps = [];
  if (verification.primarySourceCount === 0) {
    gaps.push('Belum ada sumber primer atau dokumentasi resmi yang berhasil diverifikasi.');
  }
  if (verification.fullTextIndependentCount < 2 && analysis?.intentType !== 'casual_or_non_external') {
    gaps.push('Baru tersedia kurang dari 2 sumber independen dengan isi halaman terbaca penuh.');
  }
  if (verification.contradictions.length > 0) {
    gaps.push('Terdeteksi perbedaan angka, versi, atau status antar sumber yang memerlukan konfirmasi silang.');
  }
  if (readDocs.some((d) => d.isPdf && d.isScannedOrImageOnly)) {
    gaps.push('Dokumen PDF berbasis gambar/scan tanpa OCR sehingga teks tidak terbaca penuh.');
  }
  return gaps;
}

/**
 * Execute Deep Research loop (bounded by maxIterations, maxTotalQueries, maxSourcesToRead, and timeoutMs).
 *
 * @param {Object} opts
 * @param {string} opts.prompt
 * @param {any} opts.intent
 * @param {any} opts.category
 * @param {any} opts.initialWebSearch
 * @param {Record<string, unknown> | null} [opts.env]
 * @param {(evt: { stage: string, label: string, status: string, detail?: string }) => void} [opts.onProgress]
 * @param {Date | number | string} [opts.now]
 * @param {string} [opts.timeZone]
 * @param {AbortSignal | null} [opts.signal]
 * @param {typeof fetch} [opts.fetchImpl]
 */
export async function executeDeepResearch({
  prompt,
  intent,
  category,
  initialWebSearch,
  env = null,
  onProgress = undefined,
  now = undefined,
  timeZone = undefined,
  signal = null,
  fetchImpl = globalThis.fetch
} = {}) {
  const limits = resolveResearchLimits(env);
  const startedAt = Date.now();
  const analysis = intent?.analysis || null;
  const researchQuestions = generateResearchQuestions(prompt, analysis, category);

  const emitProgress = (stage, label, status = 'running', detail = '') => {
    if (typeof onProgress === 'function') {
      try {
        onProgress({ stage, label, status, detail });
      } catch {}
    }
  };

  const stageTrace = [];
  const researchId = String(initialWebSearch?.researchId || `dr_${Date.now().toString(36)}`);
  const isTimedOutOrAborted = () => Boolean(signal?.aborted) || Date.now() - startedAt >= limits.timeoutMs;

  // Stage 1 — Initial Discovery record
  stageTrace.push({
    researchId,
    stage: '1_initial_discovery',
    provider: initialWebSearch?.provider || 'langsearch',
    query: initialWebSearch?.query || prompt.slice(0, 120),
    resultsReceived: initialWebSearch?.rawResultCount || (initialWebSearch?.sources?.length || 0),
    uniqueResults: initialWebSearch?.rawResultCount || (initialWebSearch?.sources?.length || 0),
    relevantResults: initialWebSearch?.sources?.length || 0,
    droppedReasons: initialWebSearch?.rejectionReasons || {},
    durationMs: 0,
    status: initialWebSearch?.status || 'skipped'
  });

  // Candidate URLs: start with user's explicit URLs + initial search results
  const candidateUrls = [];
  const seenUrls = new Set();
  const addCandidateUrl = (url, title = '') => {
    const clean = String(url || '').trim();
    if (!clean || seenUrls.has(clean)) return;
    seenUrls.add(clean);
    candidateUrls.push({ url: clean, title });
  };

  for (const u of Array.isArray(intent?.detectedUrls) ? intent.detectedUrls : []) {
    addCandidateUrl(u, 'URL Pengguna');
  }
  for (const src of Array.isArray(initialWebSearch?.sources) ? initialWebSearch.sources : []) {
    addCandidateUrl(src.url, src.title || '');
  }

  let allSearchSources = Array.isArray(initialWebSearch?.sources) ? [...initialWebSearch.sources] : [];
  let executedQueries = Array.isArray(initialWebSearch?.queries) ? [...initialWebSearch.queries] : [];

  // Stage 2 & 3 — Entity Expansion & Platform Investigation (Telegram, GitHub Search, GitLab, Reddit)
  const canRunPlatformProbes =
    (fetchImpl === globalThis.fetch || env?.ENABLE_PLATFORM_FALLBACK === 'true') &&
    analysis?.hasDistinguishingEntity &&
    !isTimedOutOrAborted();
  if (canRunPlatformProbes && (allSearchSources.length < 2 || allSearchSources.every((s) => s.verificationTier === 'unverified'))) {
    const p3Start = Date.now();
    emitProgress('platform_investigation', 'Investigating platforms', 'running', (analysis.specificEntities[0] || '').slice(0, 60));
    const platformRes = await executePlatformDiscoveryFallback({
      entities: [...(analysis.compoundEntities || []), ...(analysis.specificEntities || [])],
      handles: analysis.handles || [],
      platformHints: analysis.platformHints || [],
      enableTelegramProbe: true,
      enableGitLab: true,
      enableReddit: true,
      env,
      signal,
      fetchImpl
    });
    const ghFallback = await executeGitHubResearch({
      searchQuery: analysis.compoundEntities?.[0] || analysis.specificEntities?.[0] || '',
      env,
      signal,
      fetchImpl
    });
    if (ghFallback?.ok && Array.isArray(ghFallback.repos)) {
      for (const r of ghFallback.repos) {
        if (!allSearchSources.some((x) => x.url === r.url)) {
          allSearchSources.push({
            title: `${r.fullName}${r.isFork ? ' (Fork)' : ''}`,
            domain: 'github.com',
            url: r.url,
            snippet: r.description || `GitHub repo ${r.fullName}`,
            rawText: r.readmeExcerpt || r.description || '',
            hasFullText: true,
            contentDepth: 'page_text',
            verificationTier: r.isFork ? 'secondary' : 'primary',
            sourceType: 'web',
            provider: 'github_rest_api',
            publishedAt: r.pushedAt ? r.pushedAt.slice(0, 10) : ''
          });
          addCandidateUrl(r.url, r.fullName);
        }
      }
    }
    for (const ds of platformRes?.discoveredSources || []) {
      if (!allSearchSources.some((x) => x.url === ds.url)) {
        allSearchSources.push({
          ...ds,
          verificationTier: ds.contentDepth === 'metadata_only' ? 'unverified' : 'secondary'
        });
        addCandidateUrl(ds.url, ds.title);
      }
    }
    stageTrace.push({
      researchId,
      stage: '3_platform_investigation',
      provider: 'github+gitlab+telegram+reddit',
      query: analysis.specificEntities?.[0] || '',
      resultsReceived: (platformRes?.discoveredSources?.length || 0) + (ghFallback?.repos?.length || 0),
      uniqueResults: allSearchSources.length,
      relevantResults: allSearchSources.length,
      droppedReasons: {},
      durationMs: Date.now() - p3Start,
      status: allSearchSources.length > 0 ? 'ok' : 'empty'
    });
  }

  // Stage 4 — Direct Source Reading (pages/PDFs/Telegram previews + metadata-only fallback)
  const readDocuments = [];
  const urlsToRead = candidateUrls.slice(0, limits.maxSourcesToRead);

  if (urlsToRead.length > 0 && !isTimedOutOrAborted()) {
    const rStart = Date.now();
    emitProgress('reading_sources', 'Reading sources', 'running', `${urlsToRead.length} URL`);
    const pages = await runWithConcurrency(
      urlsToRead,
      limits.readConcurrency,
      async (item) => {
        if (isTimedOutOrAborted()) return null;
        const page = await readWebPage(item.url, {
          timeoutMs: Math.min(7500, Math.max(2000, limits.timeoutMs - (Date.now() - startedAt))),
          maxBytes: limits.maxPageBytes,
          maxTextChars: 6500,
          signal,
          fetchImpl
        });
        if (page.isPdf && page.ok) {
          emitProgress('analyzing_documents', 'Analyzing documents', 'running', item.url);
          const pdf = await readPdfFromUrl(item.url, {
            prefetchedBytes: page.pdfBytes,
            timeoutMs: 8000,
            maxBytes: limits.maxPdfBytes,
            maxChars: 8000,
            signal,
            fetchImpl
          });
          return {
            sourceKind: 'read_pdf',
            url: pdf.finalUrl || item.url,
            domain: pdf.domain || extractDomainFromUrl(item.url),
            title: pdf.metadata?.title || item.title || pdf.domain,
            publishedAt: pdf.metadata?.creationDate || pdf.metadata?.modDate || '',
            ok: pdf.ok,
            isPdf: true,
            isScannedOrImageOnly: pdf.isScannedOrImageOnly,
            ocrAvailable: pdf.ocrAvailable,
            pdfScreenshotSupported: pdf.pdfScreenshotSupported,
            pageCount: pdf.pageCount,
            tables: pdf.tables || [],
            mainText: pdf.extractedText || '',
            snippet: pdf.summary || pdf.errorMessage || '',
            errorCode: pdf.errorCode,
            errorMessage: pdf.errorMessage
          };
        }
        return {
          sourceKind: 'read_webpage',
          url: page.finalUrl || item.url,
          domain: page.domain || extractDomainFromUrl(item.url),
          title: page.title || item.title || page.domain,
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
          errorCode: page.errorCode,
          errorMessage: page.errorMessage
        };
      },
      signal
    );

    for (const p of pages) {
      if (p) readDocuments.push(p);
    }
    stageTrace.push({
      researchId,
      stage: '4_direct_source_reading',
      provider: 'website_reader',
      query: urlsToRead.map((u) => u.url).join(', ').slice(0, 160),
      resultsReceived: urlsToRead.length,
      uniqueResults: readDocuments.length,
      relevantResults: readDocuments.filter((d) => d.ok).length,
      droppedReasons: readDocuments.filter((d) => !d.ok).reduce((acc, d) => {
        const k = d.errorCode || 'read_failed';
        acc[k] = (acc[k] || 0) + 1;
        return acc;
      }, {}),
      durationMs: Date.now() - rStart,
      status: readDocuments.some((d) => d.ok) ? 'ok' : 'failed'
    });
  }

  // Selective internal link follow (max 1 high-signal docs/changelog link on Iteration 1 if reading gave shallow overview)
  const focusKeywords = [
    ...(analysis?.specificEntities || []),
    ...(analysis?.contextHints || [])
  ];
  if (
    readDocuments.length > 0 &&
    readDocuments.length < limits.maxSourcesToRead &&
    !isTimedOutOrAborted()
  ) {
    const firstReadable = readDocuments.find((d) => d.ok && !d.isPdf && Array.isArray(d.importantLinks) && d.importantLinks.length > 0);
    if (firstReadable) {
      const followCandidates = selectImportantInternalLinks(firstReadable, focusKeywords, 1)
        .filter((l) => !seenUrls.has(l.url));
      if (followCandidates.length > 0) {
        const followed = await readWebPage(followCandidates[0].url, {
          timeoutMs: 5500,
          maxBytes: limits.maxPageBytes,
          maxTextChars: 4500,
          signal,
          fetchImpl
        });
        if (followed.ok && !followed.isPdf) {
          seenUrls.add(followed.finalUrl || followed.url);
          readDocuments.push({
            sourceKind: 'read_webpage',
            url: followed.finalUrl || followed.url,
            domain: followed.domain,
            title: followed.title,
            publishedAt: followed.publishedAt || '',
            ok: true,
            isPdf: false,
            headings: followed.headings || [],
            importantLinks: followed.importantLinks || [],
            mainText: followed.mainText || '',
            snippet: followed.description || sanitizeUntrustedWebText(followed.mainText, 280),
            wordCount: followed.wordCount || 0,
            followedFrom: firstReadable.url
          });
        }
      }
    }
  }

  // Merge search sources + deep-read document payloads for cross-source verification
  const buildCombinedSources = (searchSources, docs) => {
    const docByUrl = new Map();
    for (const d of docs) {
      if (d?.url && d.ok) docByUrl.set(d.url, d);
    }
    const merged = [];
    const mergedUrls = new Set();

    for (const s of Array.isArray(searchSources) ? searchSources : []) {
      const doc = docByUrl.get(s.url);
      mergedUrls.add(s.url);
      merged.push(
        doc
          ? {
              ...s,
              sourceKind: doc.sourceKind,
              title: doc.title || s.title,
              publishedAt: doc.publishedAt || s.publishedAt || '',
              mainText: doc.mainText || s.rawText || '',
              metadataOnly: Boolean(doc.metadataOnly),
              contentDepth: doc.metadataOnly ? 'metadata_only' : 'page_text',
              verificationTier: doc.metadataOnly
                ? 'unverified'
                : (s.verificationTier === 'unverified' ? 'secondary' : s.verificationTier)
            }
          : s
      );
    }

    for (const d of docs) {
      if (!d.ok || mergedUrls.has(d.url)) continue;
      mergedUrls.add(d.url);
      merged.push({
        title: d.title,
        domain: d.domain,
        url: d.url,
        snippet: d.snippet,
        mainText: d.mainText,
        publishedAt: d.publishedAt || '',
        sourceKind: d.sourceKind,
        metadataOnly: Boolean(d.metadataOnly),
        contentDepth: d.metadataOnly ? 'metadata_only' : 'page_text',
        sourceType: 'web'
      });
    }
    return merged;
  };

  let combinedSources = buildCombinedSources(allSearchSources, readDocuments);
  let clusters = clusterIndependentSources(combinedSources, analysis);
  let verification = verifyClaimsAndDetectContradictions(clusters);
  let gaps = identifyInformationGaps(readDocuments, verification, analysis);

  // Iteration 2 (Gap-driven additional search + read), strictly bounded by maxIterations & timeout
  let iterationsExecuted = 1;
  if (
    limits.maxIterations >= 2 &&
    gaps.length > 0 &&
    verification.verificationLevel !== 'corroborated_with_primary' &&
    executedQueries.length < limits.maxTotalQueries &&
    !isTimedOutOrAborted()
  ) {
    const entity = analysis?.compoundEntities?.[0] || analysis?.specificEntities?.[0] || analysis?.primaryEntities?.[0] || '';
    const gapQuery = entity
      ? (verification.primarySourceCount === 0
          ? `${entity} official documentation OR github`
          : `${entity} analysis OR benchmark OR changelog`)
      : '';

    if (gapQuery && !executedQueries.some((q) => q.toLowerCase() === gapQuery.toLowerCase())) {
      iterationsExecuted = 2;
      emitProgress('expanding_queries', 'Expanding search queries', 'running', gapQuery);
      const remainingQueryBudget = Math.max(1, limits.maxTotalQueries - executedQueries.length);
      const iter2Search = await executeWebSearch({
        query: gapQuery,
        rawPrompt: gapQuery,
        env: { ...(env || {}), WEB_SEARCH_MAX_QUERIES: String(Math.min(2, remainingQueryBudget)) },
        now,
        timeZone,
        signal,
        fetchImpl
      });
      if (Array.isArray(iter2Search?.queries)) {
        for (const q of iter2Search.queries) {
          if (q && !executedQueries.includes(q) && executedQueries.length < limits.maxTotalQueries) {
            executedQueries.push(q);
          }
        }
      }
      if (iter2Search?.status === 'ok' && Array.isArray(iter2Search.sources)) {
        for (const src of iter2Search.sources) {
          if (!allSearchSources.some((existing) => existing.url === src.url)) {
            allSearchSources.push(src);
          }
        }
        const extraUrl = iter2Search.sources.find((s) => s.url && !seenUrls.has(s.url));
        if (extraUrl && readDocuments.length < limits.maxSourcesToRead && !isTimedOutOrAborted()) {
          seenUrls.add(extraUrl.url);
          emitProgress('reading_sources', 'Reading sources', 'running', extraUrl.url);
          const extraPage = await readWebPage(extraUrl.url, {
            timeoutMs: 5500,
            maxBytes: limits.maxPageBytes,
            maxTextChars: 5500,
            signal,
            fetchImpl
          });
          if (extraPage.ok && !extraPage.isPdf) {
            readDocuments.push({
              sourceKind: 'read_webpage',
              url: extraPage.finalUrl || extraUrl.url,
              domain: extraPage.domain,
              title: extraPage.title,
              publishedAt: extraPage.publishedAt || '',
              ok: true,
              isPdf: false,
              headings: extraPage.headings || [],
              importantLinks: extraPage.importantLinks || [],
              mainText: extraPage.mainText || '',
              snippet: extraPage.description || sanitizeUntrustedWebText(extraPage.mainText, 280),
              wordCount: extraPage.wordCount || 0
            });
          }
        }
      }
      combinedSources = buildCombinedSources(allSearchSources, readDocuments);
      clusters = clusterIndependentSources(combinedSources, analysis);
      verification = verifyClaimsAndDetectContradictions(clusters);
      gaps = identifyInformationGaps(readDocuments, verification, analysis);
    }
  }

  emitProgress('verifying_information', 'Verifying information', 'running', `${clusters.length} klaster sumber`);

  // Find-in-page highlights on readable web pages
  const pageMatches = [];
  if (focusKeywords.length > 0) {
    for (const d of readDocuments) {
      if (!d.ok || !d.mainText) continue;
      const hits = findInPageContent(d, focusKeywords, 2);
      if (hits.length > 0) {
        pageMatches.push({
          url: d.url,
          title: d.title,
          excerpts: hits.map((h) => h.excerpt)
        });
      }
    }
  }

  // Website comparison if 2+ pages read or explicit comparison requested
  const readableHtmlDocs = readDocuments.filter((d) => d.ok && !d.isPdf);
  let comparison = null;
  if (readableHtmlDocs.length >= 2) {
    emitProgress('comparing_sources', 'Comparing sources', 'running', `${readableHtmlDocs.length} halaman`);
    comparison = compareWebPages(readableHtmlDocs, focusKeywords);
  }

  // Chronological timeline & grounded statistics when applicable
  const timeline = buildChronologicalTimeline(combinedSources);
  const stats = computeGroundedNumericStats(combinedSources);

  stageTrace.push({
    researchId,
    stage: '6_7_verification_synthesis',
    provider: 'deep_research_engine',
    query: prompt.slice(0, 140),
    resultsReceived: combinedSources.length,
    uniqueResults: clusters.length,
    relevantResults: combinedSources.length,
    droppedReasons: {},
    durationMs: Date.now() - startedAt,
    status: combinedSources.length > 0 ? 'ok' : 'empty'
  });

  emitProgress('preparing_report', 'Preparing research report', 'done', `${combinedSources.length} sumber`);

  return {
    executed: true,
    researchId,
    mode: 'deep',
    category,
    iterationsExecuted,
    researchQuestions,
    executedQueries,
    readDocuments,
    combinedSources,
    clusters,
    verification,
    gaps,
    pageMatches,
    comparison,
    timeline,
    stats,
    stageTrace,
    elapsedMs: Date.now() - startedAt,
    maxContextChars: limits.maxContextChars
  };
}
