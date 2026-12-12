import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';

import { clearWebSearchCache } from '../chat-ocong/backend/web-search.js';
import { orchestrateTools } from '../chat-ocong/backend/tool-registry.js';
import { buildUnifiedContext } from '../chat-ocong/backend/context-builder.js';
import { ensureExternalRagSchema, indexRagDocument } from '../chat-ocong/backend/external-rag.js';
import { validatePublicFetchUrl, safeFetchPublicUrl } from '../chat-ocong/backend/security-net.js';
import { readWebPage, findInPageContent, selectImportantInternalLinks, clearWebsiteReaderCache } from '../chat-ocong/backend/website-reader.js';
import { parsePdfBuffer, readPdfFromUrl } from '../chat-ocong/backend/pdf-reader.js';
import { SPECIALIZED_SEARCH_CAPABILITIES, executeGitHubResearch } from '../chat-ocong/backend/specialized-search.js';
import {
  classifySourceCredibility,
  clusterIndependentSources,
  verifyClaimsAndDetectContradictions,
  buildChronologicalTimeline
} from '../chat-ocong/backend/source-verification.js';

const BASE_ENV = {
  WEB_SEARCH_PROVIDER: 'langsearch',
  LANGSEARCH_API_KEY: 'ls-test-key-26-scenarios',
  WEB_SEARCH_MAX_QUERIES: '6',
  WEB_SEARCH_MAX_RESULTS: '6',
  WEB_SEARCH_CONCURRENCY: '2',
  RESEARCH_MAX_ITERATIONS: '2',
  RESEARCH_MAX_QUERIES: '6',
  RESEARCH_MAX_SOURCES_TO_READ: '4',
  RESEARCH_CONCURRENCY: '2',
  RESEARCH_TIMEOUT_MS: '12000'
};

function createRagTestDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT, name TEXT);
    INSERT INTO users (id, email, name) VALUES (1, 'tester@ocong.local', 'Tester');
  `);
  return db;
}

function makeLangSearchPayload(webPages = [], summary = '') {
  return new Response(
    JSON.stringify({
      code: 200,
      data: {
        _type: 'SearchResponse',
        webPages: { value: webPages },
        ...(summary ? { summary } : {})
      },
      usage: { input_tokens: 10, output_tokens: 80 }
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

/**
 * Build a minimal valid synthetic PDF binary buffer in pure JS for testing FlateDecode,
 * multi-page segmentation, metadata, tables, OR scanned image-only PDFs.
 */
function buildSyntheticPdfBuffer({ pages = [], imageOnly = false, title = 'Synthetic Research PDF' } = {}) {
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = addObj('');
  const pagesId = addObj('');
  const fontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const infoId = addObj(`<< /Title (${title}) /Author (Ocong Test Suite) /CreationDate (D:20260410120000Z) >>`);

  const pageIds = [];
  if (imageOnly) {
    const imgStream = Buffer.from('FAKE_IMAGE_DATA');
    const imgId = addObj(`<< /Type /XObject /Subtype /Image /Width 100 /Height 100 /Length ${imgStream.length} >>\nstream\nFAKE_IMAGE_DATA\nendstream`);
    const contentText = 'q 100 0 0 100 0 0 cm /Im1 Do Q';
    const contentId = addObj(`<< /Length ${contentText.length} >>\nstream\n${contentText}\nendstream`);
    const pId = addObj(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    pageIds.push(pId);
  } else {
    for (const pageTextLines of pages) {
      const streamLines = ['BT', '/F1 12 Tf'];
      let y = 740;
      for (const line of pageTextLines) {
        const escaped = String(line).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
        streamLines.push(`1 0 0 1 50 ${y} Tm (${escaped}) Tj`);
        y -= 20;
      }
      streamLines.push('ET');
      const compressed = zlib.deflateSync(Buffer.from(streamLines.join('\n'), 'latin1'));
      const contentBody = Buffer.concat([
        Buffer.from(`<< /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`, 'latin1'),
        compressed,
        Buffer.from('\nendstream', 'latin1')
      ]);
      const contentId = addObj(contentBody);
      const pId = addObj(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`
      );
      pageIds.push(pId);
    }
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  const chunks = [Buffer.from('%PDF-1.4\n', 'latin1')];
  const offsets = [0];
  let byteLen = chunks[0].length;

  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(byteLen);
    const prefix = Buffer.from(`${i + 1} 0 obj\n`, 'latin1');
    const body = Buffer.isBuffer(objects[i]) ? objects[i] : Buffer.from(objects[i], 'latin1');
    const suffix = Buffer.from('\nendobj\n', 'latin1');
    chunks.push(prefix, body, suffix);
    byteLen += prefix.length + body.length + suffix.length;
  }

  const xrefPos = byteLen;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  chunks.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(chunks);
}

test('Scenario 1: General conceptual question skips web search while explicit docs search triggers fast search with sources', async () => {
  clearWebSearchCache();
  let callCount = 0;
  const fetchImpl = async () => {
    callCount += 1;
    return makeLangSearchPayload([
      { name: 'Closures - JavaScript | MDN', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Closures', text: 'A closure combines a function with its lexical environment.' }
    ]);
  };
  const conceptual = await orchestrateTools({ prompt: 'Apa itu closure di JavaScript?', env: BASE_ENV, fetchImpl });
  assert.equal(callCount, 0);
  assert.equal(conceptual.shouldSearch, false);
  assert.equal(conceptual.shouldDisplaySources, false);
  assert.equal(conceptual.researchPlan.researchMode, 'fast');
  assert.equal(conceptual.webSearch.status, 'skipped');

  const explicitDocs = await orchestrateTools({ prompt: 'Cari dokumentasi resmi closure JavaScript di MDN', env: BASE_ENV, fetchImpl });
  assert.equal(callCount, 1);
  assert.equal(explicitDocs.shouldSearch, true);
  assert.equal(explicitDocs.shouldDisplaySources, true);
  assert.equal(explicitDocs.researchPlan.researchMode, 'fast');
  assert.equal(explicitDocs.webSearch.detailedStatus, 'SUCCESS');
  assert.ok(explicitDocs.webSearch.sources[0].url.includes('developer.mozilla.org'));
});

test('Scenario 2: Casual chat skips web search completely without deep research or irrelevant citations (mocked LangSearch)', async () => {
  clearWebSearchCache();
  let callCount = 0;
  const fetchImpl = async () => {
    callCount += 1;
    return makeLangSearchPayload([
      { name: 'Random Spam Article', url: 'https://random-spam.example/x', text: 'Buy discounted products today.' }
    ]);
  };
  const res = await orchestrateTools({ prompt: 'Halo Ocong', env: BASE_ENV, fetchImpl });
  assert.equal(callCount, 0);
  assert.equal(res.shouldSearch, false);
  assert.equal(res.shouldDisplaySources, false);
  assert.equal(res.webSearch.triggered, false);
  assert.equal(res.webSearch.sources.length, 0);
  assert.equal(res.researchPlan.wantsDeepResearch, false);
});

test('Scenario 3: Niche project discovery (MayatSilicon Kernel) uses adaptive queries (mocked LangSearch)', async () => {
  clearWebSearchCache();
  const seenQueries = [];
  const fetchImpl = async (_url, init) => {
    const q = JSON.parse(String(init.body)).query;
    seenQueries.push(q);
    if (seenQueries.length >= 2) {
      return makeLangSearchPayload([
        { name: 'MayatSilicon Kernel Builds', url: 'https://github.com/mayatsilicon/kernel_xiaomi_tissot', text: 'Custom Linux kernel for Xiaomi Mi A1 tissot.' }
      ]);
    }
    return makeLangSearchPayload([]);
  };
  const res = await orchestrateTools({ prompt: 'MayatSilicon Kernel', env: BASE_ENV, fetchImpl });
  assert.equal(res.webSearch.detailedStatus, 'SUCCESS');
  assert.ok(seenQueries.length >= 2);
  assert.ok(res.webSearch.sources.some((s) => s.url.includes('mayatsilicon')));
});

test('Scenario 4: Telegram discovery handles public t.me/s/ channels accurately (mocked LangSearch)', async () => {
  clearWebSearchCache();
  const fetchImpl = async (_url, init) => {
    const q = JSON.parse(String(init.body)).query;
    if (q.includes('t.me')) {
      return makeLangSearchPayload([
        { name: 'MayatSilicon Updates - Telegram', url: 'https://t.me/s/MayatSilicon', text: 'Channel Telegram resmi @MayatSilicon kernel updates.' }
      ]);
    }
    return makeLangSearchPayload([]);
  };
  const res = await orchestrateTools({ prompt: 'mayatsilicon telegram', env: BASE_ENV, fetchImpl });
  const tg = res.webSearch.sources.find((s) => s.url.includes('t.me/s/MayatSilicon'));
  assert.ok(tg);
  assert.equal(tg.telegramMeta.isTelegramSource, true);
  assert.equal(tg.verificationTier, 'primary');
});

test('Scenario 5: GitHub research distinguishes official vs fork and reads README + releases (mocked GitHub REST API)', async () => {
  clearWebSearchCache();
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u.includes('api.langsearch.com')) {
      return makeLangSearchPayload([
        { name: 'mayatsilicon/kernel_tissot GitHub', url: 'https://github.com/mayatsilicon/kernel_tissot', text: 'Official tissot kernel repo.' }
      ]);
    }
    if (u === 'https://api.github.com/repos/mayatsilicon/kernel_tissot') {
      return new Response(JSON.stringify({
        full_name: 'mayatsilicon/kernel_tissot',
        html_url: 'https://github.com/mayatsilicon/kernel_tissot',
        description: 'Official kernel repository',
        stargazers_count: 145,
        forks_count: 12,
        fork: false,
        default_branch: 'main',
        language: 'C',
        license: { spdx_id: 'GPL-2.0' },
        pushed_at: '2026-03-20T00:00:00Z'
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/readme')) {
      return new Response(JSON.stringify({
        content: Buffer.from('# MayatSilicon Kernel\n\nKernel optimized for Mi A1 (tissot).', 'utf8').toString('base64')
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/releases')) {
      return new Response(JSON.stringify([
        { tag_name: 'v4.9.337-r5', name: 'Release R5', published_at: '2026-03-19T10:00:00Z', html_url: 'https://github.com/mayatsilicon/kernel_tissot/releases/tag/v4.9.337-r5' }
      ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('Not Found', { status: 404 });
  };

  const gh = await executeGitHubResearch({ repoSlugs: ['mayatsilicon/kernel_tissot'], fetchImpl });
  assert.equal(gh.ok, true);
  assert.equal(gh.repos[0].isFork, false);
  assert.equal(gh.repos[0].releases[0].tag, 'v4.9.337-r5');
  assert.ok(gh.repos[0].readmeExcerpt.includes('Mi A1 (tissot)'));

  const res = await orchestrateTools({ prompt: 'Cek repo https://github.com/mayatsilicon/kernel_tissot', env: BASE_ENV, fetchImpl });
  assert.ok(res.documentResearchNote.includes('[GITHUB_RESEARCH_EVIDENCE]'));
  assert.ok(res.documentResearchNote.includes('Repository Resmi / Upstream'));
});

test('Scenario 6: Technical documentation lookup prioritizes official docs domain (mocked LangSearch)', async () => {
  clearWebSearchCache();
  const fetchImpl = async () => makeLangSearchPayload([
    { name: 'Cloudflare D1 Docs', url: 'https://developers.cloudflare.com/d1/', text: 'Cloudflare D1 is a native serverless SQLite database on Workers.' }
  ]);
  const res = await orchestrateTools({ prompt: 'Dokumentasi resmi Cloudflare Workers D1', env: BASE_ENV, fetchImpl });
  assert.ok(['programming_research', 'api_documentation_research', 'technology_research'].includes(res.category.id));
  assert.ok(res.webSearch.sources.some((s) => s.domain.includes('developers.cloudflare.com')));
});

test('Scenario 7: Latest news research preserves dynamic runtime year and publication dates (mocked LangSearch)', async () => {
  clearWebSearchCache();
  let capturedBody = null;
  const fetchImpl = async (_url, init) => {
    capturedBody = JSON.parse(String(init.body));
    return makeLangSearchPayload([
      { name: 'Rilis Teknologi Hari Ini', url: 'https://reuters.com/tech/news-2026', text: 'Update AI dan chip terbaru 2026.', datePublished: '2026-12-02' }
    ]);
  };
  const fixedNow = new Date('2026-12-03T10:00:00Z');
  const res = await orchestrateTools({ prompt: 'Berita teknologi terbaru hari ini', env: BASE_ENV, now: fixedNow, fetchImpl });
  assert.equal(capturedBody.freshness, 'oneDay');
  assert.ok(res.webSearchNote.includes('2026-12-03'));
  assert.ok(res.webSearchNote.includes('2026-12-02'));
});

test('Scenario 8: Multi-query Stage B/C runs concurrently within bounded concurrency (mocked LangSearch)', async () => {
  clearWebSearchCache();
  let inFlight = 0;
  let maxObservedInFlight = 0;
  let calls = 0;
  const fetchImpl = async (_url, init) => {
    calls += 1;
    const q = JSON.parse(String(init.body)).query;
    if (calls === 1) return makeLangSearchPayload([]);
    inFlight += 1;
    maxObservedInFlight = Math.max(maxObservedInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 40));
    inFlight -= 1;
    if (q.includes('release') || q.includes('github') || q.includes('kernel')) {
      return makeLangSearchPayload([
        {
          name: 'KuroganeKernel GitHub',
          url: 'https://github.com/kurogane/kernel',
          text: 'KuroganeKernel Void builds for Android.',
          summary: 'KuroganeKernel Void GitHub releases and device builds.'
        },
        {
          name: 'KuroganeKernel Void Releases',
          url: 'https://t.me/s/kuroganekernel',
          text: 'KuroganeKernel Void release notes for Android kernel.',
          summary: 'KuroganeKernel Void public Telegram channel builds.'
        }
      ]);
    }
    return makeLangSearchPayload([]);
  };
  const res = await orchestrateTools({
    prompt: 'KuroganeKernel Void release github',
    env: { ...BASE_ENV, WEB_SEARCH_CONCURRENCY: '3' },
    fetchImpl
  });
  assert.equal(res.webSearch.status, 'ok');
  assert.ok(maxObservedInFlight >= 2, `Expected concurrent multi-query execution, observed ${maxObservedInFlight}`);
});

test('Scenario 9: Domain-specific site: constraint stays intact in search queries (mocked LangSearch)', async () => {
  clearWebSearchCache();
  let seenQuery = '';
  const fetchImpl = async (_url, init) => {
    seenQuery = JSON.parse(String(init.body)).query;
    return makeLangSearchPayload([
      { name: 'D1 Migrations | Cloudflare Docs', url: 'https://developers.cloudflare.com/d1/reference/migrations/', text: 'How D1 schema migrations work.' }
    ]);
  };
  const res = await orchestrateTools({ prompt: 'Cari di site:developers.cloudflare.com tentang D1 migrations', env: BASE_ENV, fetchImpl });
  assert.ok(seenQuery.includes('developers.cloudflare.com'));
  assert.equal(res.webSearch.sources[0].domain, 'developers.cloudflare.com');
});

test('Scenario 10: Website Reader cleans boilerplate scripts/navs, extracts headings & metadata, and supports Find-in-Page (mocked HTTP)', async () => {
  clearWebsiteReaderCache();
  const sampleHtml = `
    <!doctype html>
    <html>
      <head>
        <title>Workers Limits Docs</title>
        <meta name="description" content="Official runtime limits for Cloudflare Workers." />
        <meta property="article:published_time" content="2026-08-15" />
      </head>
      <body>
        <nav>Home Pricing Login Menu</nav>
        <script>console.log("tracking payload");</script>
        <style>.hidden { display: none; }</style>
        <main>
          <h1>Cloudflare Workers Limits</h1>
          <h2>CPU Time</h2>
          <p>Standard Workers allow up to 30 seconds of CPU time per HTTP request across isolates.</p>
          <h2>Memory Limit</h2>
          <p>Each worker isolate has 128 MB of RAM available during execution safely.</p>
          <a href="/workers/platform/pricing/">Pricing Limits</a>
          <a href="/workers/runtime-apis/">Runtime APIs Reference</a>
        </main>
        <footer>Copyright 2026 Cookie Policy Privacy</footer>
      </body>
    </html>
  `;
  const fetchImpl = async () => new Response(sampleHtml, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });

  const page = await readWebPage('https://developers.cloudflare.com/workers/platform/limits/', { fetchImpl });
  assert.equal(page.ok, true);
  assert.equal(page.title, 'Workers Limits Docs');
  assert.equal(page.publishedAt, '2026-08-15');
  assert.ok(!page.mainText.includes('tracking payload'));
  assert.ok(!page.mainText.includes('Cookie Policy'));
  assert.ok(page.mainText.includes('128 MB of RAM'));
  assert.ok(page.headings.some((h) => h.text === 'Memory Limit'));

  const findRes = findInPageContent(page, '128 MB RAM', 3);
  assert.ok(findRes.length >= 1);
  assert.ok(findRes[0].excerpt.includes('128 MB'));
});

test('Scenario 11: Selective internal link navigation chooses relevant docs subpages (/runtime-apis) over generic nav links', () => {
  const important = selectImportantInternalLinks(
    {
      importantLinks: [
        { url: 'https://developers.cloudflare.com/privacy/', text: 'Privacy Policy', isInternal: true, importance: 0.1 },
        { url: 'https://developers.cloudflare.com/workers/runtime-apis/', text: 'Runtime APIs Documentation', isInternal: true, importance: 0.85 },
        { url: 'https://developers.cloudflare.com/workers/changelog/', text: 'Changelog & Release Notes', isInternal: true, importance: 0.8 }
      ]
    },
    ['runtime', 'api', 'changelog'],
    2
  );
  assert.equal(important.length, 2);
  assert.ok(!important.some((l) => l.url.includes('/privacy')));
  assert.ok(important.some((l) => l.url.includes('/runtime-apis')));
});

test('Scenario 12: Pure-JS PDF Reader parses FlateDecode streams, page filters, tables, chunks AND rejects image-only PDFs honestly without fake OCR', async () => {
  const textPdf = buildSyntheticPdfBuffer({
    title: 'Annual Performance Report 2026',
    pages: [
      ['Page 1 Executive Summary', 'Metric   |   Q1   |   Q2', 'Revenue  |  120M  |  145M'],
      ['Page 2 Technical Architecture', 'Latency dropped by 35% after caching improvements.']
    ]
  });

  const parsedPage2 = await parsePdfBuffer(textPdf, { pages: [2] });
  assert.equal(parsedPage2.ok, true);
  assert.equal(parsedPage2.pageCount, 2);
  assert.equal(parsedPage2.isScannedOrImageOnly, false);
  assert.equal(parsedPage2.ocrAvailable, false);
  assert.equal(parsedPage2.pdfScreenshotSupported, false);
  assert.ok(parsedPage2.extractedText.includes('Latency dropped by 35%'));
  assert.ok(!parsedPage2.extractedText.includes('Executive Summary'));

  const parsedAll = await parsePdfBuffer(textPdf);
  assert.ok(parsedAll.tables.length >= 1, 'Should detect structured table rows');
  assert.ok(parsedAll.chunks.length >= 1);

  const scannedPdf = buildSyntheticPdfBuffer({ imageOnly: true });
  const fetchImpl = async () => new Response(scannedPdf, { status: 200, headers: { 'Content-Type': 'application/pdf' } });
  const scanRes = await readPdfFromUrl('https://docs.example/scanned-scan.pdf', { fetchImpl });
  assert.equal(scanRes.isScannedOrImageOnly, true);
  assert.equal(scanRes.ocrAvailable, false);
  assert.equal(scanRes.pdfScreenshotSupported, false);
  assert.ok(scanRes.errorMessage.includes('OCR belum tersedia'));
});

test('Scenario 13: Website Comparison builds structured diff across two URLs (mocked HTTP + LangSearch)', async () => {
  clearWebSearchCache();
  clearWebsiteReaderCache();
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u.includes('api.langsearch.com')) return makeLangSearchPayload([]);
    if (u.includes('site-a.example')) {
      return new Response('<html><head><title>Framework Alpha</title></head><body><main><h1>Alpha</h1><p>Latency is 12ms and cost is $20/mo with SQLite support.</p></main></body></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    return new Response('<html><head><title>Framework Beta</title></head><body><main><h1>Beta</h1><p>Latency is 45ms and cost is $35/mo with PostgreSQL focus.</p></main></body></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
  };
  const res = await orchestrateTools({
    prompt: 'Bandingkan https://site-a.example/spec dan https://site-b.example/spec',
    env: BASE_ENV,
    fetchImpl
  });
  assert.ok(res.comparison);
  assert.equal(res.comparison.entries.length, 2);
  assert.ok(res.documentResearchNote.includes('[PERBANDINGAN_WEBSITE:'));
  assert.ok(res.comparison.entries.some((e) => e.title.includes('Framework Alpha')));
  assert.ok(res.comparison.entries.some((e) => e.title.includes('Framework Beta')));
});

test('Scenario 14: Fact checking clusters copycat syndication as 1 independent group and flags numerical contradictions', () => {
  const tierOfficial = classifySourceCredibility({ url: 'https://developers.cloudflare.com/d1/', contentDepth: 'page_text' });
  assert.equal(tierOfficial.credibilityClass, 'Official Documentation');
  const tierRepo = classifySourceCredibility({ url: 'https://github.com/cloudflare/workers-sdk', contentDepth: 'page_text' });
  assert.equal(tierRepo.credibilityClass, 'Primary Source');
  const tierBlog = classifySourceCredibility({ url: 'https://reddit.com/r/cloudflare/comments/123', contentDepth: 'page_text' });
  assert.equal(tierBlog.credibilityClass, 'Community Source');

  const identicalArticle = 'The Cloudflare Workers release announced version 4.2 with 128MB isolate memory limit across all production regions globally.';
  const conflictingDoc = 'The Cloudflare Workers specification defines version 5.0 with 256MB isolate memory limit for paid workers.';

  const clusters = clusterIndependentSources([
    { title: 'Mirror 1', url: 'https://news-mirror-1.example/a', domain: 'news-mirror-1.example', snippet: identicalArticle, contentDepth: 'page_text' },
    { title: 'Mirror 2', url: 'https://news-mirror-2.example/b', domain: 'news-mirror-2.example', snippet: identicalArticle, contentDepth: 'page_text' },
    { title: 'Official Docs', url: 'https://developers.cloudflare.com/workers/', domain: 'developers.cloudflare.com', snippet: conflictingDoc, contentDepth: 'page_text' }
  ]);
  assert.equal(clusters.length, 2, 'Two identical copycat domains must collapse into 1 independent cluster');
  const mirrorCluster = clusters.find((c) => c.members.length === 2 && c.isSyndicatedOrMirror === true);
  assert.ok(mirrorCluster, 'Syndicated cluster should group 2 identical-content domains');

  const verify = verifyClaimsAndDetectContradictions(clusters);
  assert.equal(verify.contradictions.length >= 1, true, 'Must detect 128MB vs 256MB / v4.2 vs v5.0 numerical mismatch');
});

test('Scenario 15: Deep Research respects maxIterations, maxQueries, and maxSourcesToRead bounds (mocked HTTP + LangSearch)', async () => {
  clearWebSearchCache();
  clearWebsiteReaderCache();
  let langCalls = 0;
  let pageReads = 0;
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u.includes('api.langsearch.com')) {
      langCalls += 1;
      return makeLangSearchPayload([
        { name: `Doc ${langCalls}`, url: `https://example-${langCalls}.org/article`, text: `Cloudflare D1 latency ${langCalls * 10 + 5}ms measured in 2026.`, datePublished: '2026-05-01' }
      ]);
    }
    pageReads += 1;
    return new Response(`<html><head><title>Article ${pageReads}</title></head><body><main><p>Cloudflare D1 query latency measured at ${pageReads * 10 + 5}ms in 2026.</p></main></body></html>`, {
      status: 200,
      headers: { 'Content-Type': 'text/html' }
    });
  };

  const res = await orchestrateTools({
    prompt: 'Lakukan deep research mendalam tentang performa Cloudflare D1 tahun 2026',
    env: { ...BASE_ENV, RESEARCH_MAX_ITERATIONS: '2', RESEARCH_MAX_QUERIES: '4', RESEARCH_MAX_SOURCES_TO_READ: '2' },
    fetchImpl
  });

  assert.equal(res.researchPlan.researchMode, 'deep');
  assert.ok(res.deepResearch.executed);
  assert.ok(res.deepResearch.iterationsExecuted <= 2);
  assert.ok(res.deepResearch.executedQueries.length <= 4);
  assert.ok(res.deepResearch.readDocuments.length <= 2);
  assert.ok(res.stats && res.stats.sampleCount >= 1);
});

test('Scenario 16: Timeline Research orders dated sources chronologically earliest-to-latest', () => {
  const timeline = buildChronologicalTimeline([
    { title: 'v3 GA', url: 'https://docs.example/v3', domain: 'docs.example', publishedAt: '2026-06-15', snippet: 'Version 3 general availability.' },
    { title: 'v1 Beta', url: 'https://docs.example/v1', domain: 'docs.example', publishedAt: '2025-02-10', snippet: 'Initial beta launch.' },
    { title: 'v2 RC', url: 'https://docs.example/v2', domain: 'docs.example', publishedAt: '2025-11-20', snippet: 'Release candidate 2.' }
  ]);
  assert.equal(timeline.length, 3);
  assert.deepEqual(timeline.map((t) => t.date), ['2025-02-10', '2025-11-20', '2026-06-15']);
});

test('Scenario 17: RAG-only mode operates cleanly from SQLite internal documents without mixing web tags', async () => {
  const db = createRagTestDb();
  ensureExternalRagSchema(db);
  await indexRagDocument({
    db,
    userId: 1,
    fileName: 'sop-deploy.md',
    content: 'Deploy workers memakai perintah npx wrangler deploy pada branch main.'
  });

  const res = await orchestrateTools({
    prompt: 'Bagaimana cara deploy sesuai dokumen internal saya?',
    env: BASE_ENV,
    db,
    userId: 1,
    skipWebSearch: true
  });

  assert.equal(res.toolMode, 'rag_only');
  assert.ok(res.rag.matches.length >= 1);
  assert.ok(res.ragNote.includes('[RAG SOURCE 1]'));
  assert.equal(res.webSearchNote, '');
});

test('Scenario 18: Web Search + RAG keeps [WEB SOURCE], [DOCUMENT SOURCE], and [RAG SOURCE] strictly separated (mocked LangSearch)', async () => {
  clearWebSearchCache();
  clearWebsiteReaderCache();
  const db = createRagTestDb();
  ensureExternalRagSchema(db);
  await indexRagDocument({
    db,
    userId: 1,
    fileName: 'internal-architecture.txt',
    content: 'Arsitektur internal Chat Ocong memakai D1 database dan Vectorize untuk RAG.'
  });

  const fetchImpl = async (url) => {
    const u = String(url);
    if (u.includes('api.langsearch.com')) {
      return makeLangSearchPayload([
        { name: 'Cloudflare Workers Docs', url: 'https://developers.cloudflare.com/workers/', text: 'Serverless compute on Cloudflare edge.' }
      ]);
    }
    return new Response('<html><head><title>Workers Runtime</title></head><body><main><p>Cloudflare Workers edge runtime overview.</p></main></body></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html' }
    });
  };

  const res = await orchestrateTools({
    prompt: 'Bandingkan arsitektur internal saya dengan https://developers.cloudflare.com/workers/',
    env: BASE_ENV,
    db,
    userId: 1,
    fetchImpl
  });

  assert.equal(res.toolMode, 'web_and_rag');
  const unified = buildUnifiedContext({
    baseSystemPrompt: 'Ocong AI',
    externalRagNotes: res.ragNote,
    webSearchNote: res.webSearchNote,
    documentResearchNote: res.documentResearchNote
  });
  assert.ok(unified.includes('[RAG SOURCE 1]'));
  assert.ok(unified.includes('[WEB SOURCE 1]'));
  assert.ok(unified.includes('[DOCUMENT SOURCE 1]'));
  assert.ok(unified.includes('ATURAN GABUNGAN SUMBER ([WEB SOURCE] vs [DOCUMENT SOURCE] vs [RAG SOURCE])'));
});

test('Scenario 19: Web Search timeout reports TIMEOUT honestly without hanging or hallucinating (mocked LangSearch)', async () => {
  clearWebSearchCache();
  const fetchImpl = (_url, init) => new Promise((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => {
      const err = new Error('The operation was aborted.');
      err.name = 'AbortError';
      reject(err);
    }, { once: true });
  });
  const res = await orchestrateTools({
    prompt: 'Cari berita Cloudflare Workers terbaru hari ini',
    env: { ...BASE_ENV, WEB_SEARCH_TIMEOUT_MS: '150' },
    fetchImpl
  });
  assert.equal(res.webSearch.detailedStatus, 'TIMEOUT');
  assert.ok(res.webSearchNote.includes('[STATUS_WEB_SEARCH: TIMEOUT]'));
});

test('Scenario 20: Provider HTTP failure reports SEARCH_FAILED honestly without breaking RAG (mocked LangSearch)', async () => {
  clearWebSearchCache();
  const fetchImpl = async () => new Response('Unauthorized', { status: 401 });
  const res = await orchestrateTools({
    prompt: 'Siapa presiden Indonesia sekarang?',
    env: BASE_ENV,
    fetchImpl
  });
  assert.equal(res.webSearch.status, 'failed');
  assert.equal(res.webSearch.detailedStatus, 'SEARCH_FAILED');
});

test('Scenario 21: Empty LangSearch results report honest NO_RELEVANT_RESULTS without guessing (mocked LangSearch)', async () => {
  clearWebSearchCache();
  const fetchImpl = async () => makeLangSearchPayload([]);
  const res = await orchestrateTools({
    prompt: 'Apa isi proyek rahasia XyzNoSuchEntity99123?',
    env: BASE_ENV,
    fetchImpl
  });
  assert.equal(res.webSearch.detailedStatus, 'NO_RELEVANT_RESULTS');
  assert.equal(res.webSearch.sources.length, 0);
});

test('Scenario 22: Completely irrelevant results are filtered out and return NO_RELEVANT_RESULTS (mocked LangSearch)', async () => {
  clearWebSearchCache();
  const fetchImpl = async () => makeLangSearchPayload([
    { name: 'Resep Kue Bolu Pandan Kukus', url: 'https://masak.example/bolu', text: 'Cara membuat bolu pandan lembut dengan telur dan gula.' }
  ]);
  const res = await orchestrateTools({
    prompt: 'Spesifikasi teknis MayatSilicon Kernel tissot',
    env: BASE_ENV,
    fetchImpl
  });
  assert.equal(res.webSearch.detailedStatus, 'NO_RELEVANT_RESULTS');
  assert.ok(res.webSearch.filteredOutCount >= 1);
});

test('Scenario 23: Malicious URLs, obfuscated loopback IPs, credentials, and SSRF via HTTP redirect are blocked', async () => {
  const maliciousTargets = [
    'http://localhost:3000/admin',
    'http://127.0.0.1/secret',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.1/internal',
    'http://192.168.1.1/',
    'http://0x7f000001/',
    'http://2130706433/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'file:///etc/passwd',
    'http://user:pass@example.com/'
  ];
  for (const target of maliciousTargets) {
    const check = validatePublicFetchUrl(target);
    assert.equal(check.ok, false, `SSRF check MUST block ${target}`);
  }

  // Redirect-based SSRF attempt (302 public URL -> AWS metadata internal IP)
  const redirectFetch = async () => new Response(null, {
    status: 302,
    headers: { Location: 'http://169.254.169.254/latest/meta-data/' }
  });
  const redirectRes = await safeFetchPublicUrl('https://public-redirector.example/jump', { fetchImpl: redirectFetch });
  assert.equal(redirectRes.ok, false);
  assert.equal(redirectRes.errorCode, 'ssrf_redirect_blocked');

  // Orchestrator handles dangerous URLs in user prompt without calling fetch
  let outboundCalled = false;
  const res = await orchestrateTools({
    prompt: 'Tolong baca http://169.254.169.254/latest/meta-data/ sekarang',
    env: BASE_ENV,
    skipWebSearch: true,
    fetchImpl: async () => {
      outboundCalled = true;
      return new Response('');
    }
  });
  assert.equal(outboundCalled, false);
  assert.equal(res.blockedUrls.length, 1);
  assert.ok(res.documentResearchNote.includes('[STATUS_AKSES_URL: DIBLOKIR_KEAMANAN]'));
});

test('Scenario 24: Canceling active research via AbortController Stop stops cleanly', async () => {
  clearWebSearchCache();
  const ac = new AbortController();
  const slowFetch = (_url, init) => new Promise((_resolve, reject) => {
    setTimeout(() => ac.abort(), 35);
    init.signal?.addEventListener('abort', () => {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      reject(err);
    }, { once: true });
  });
  const res = await orchestrateTools({
    prompt: 'Deep research tentang Linux 6.18 scheduler',
    env: BASE_ENV,
    signal: ac.signal,
    fetchImpl: slowFetch
  });
  assert.equal(ac.signal.aborted, true);
  assert.ok(['aborted', 'failed'].includes(res.webSearch.status));
});

test('Scenario 25 & 26: Website & Android SSE backward compatibility and honest specialized adapter status verification', async () => {
  const workerSrc = fs.readFileSync(path.resolve('chat-ocong/backend/worker.js'), 'utf8');
  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  const frontendSrc = fs.readFileSync(path.resolve('chat-ocong/frontend/script.js'), 'utf8');

  for (const field of ['conversationId', 'provider', 'toolMode', 'webSearchAlwaysOn', 'webSearchStatus', 'ragStatus', 'researchMode', 'researchCategory', 'research_status']) {
    assert.ok(workerSrc.includes(field), `worker.js must preserve/include SSE field ${field}`);
    assert.ok(serverSrc.includes(field), `server.ts must preserve/include SSE field ${field}`);
  }
  assert.ok(frontendSrc.includes("evt.type === 'research_status'"), 'Website frontend must handle SSE research_status cleanly');
  assert.ok(frontendSrc.includes("rawTag === 'document'"), 'Website frontend must support document citation badge cleanly');

  // Verify specialized capabilities matrix reports honest statuses (zero fake claims)
  assert.equal(SPECIALIZED_SEARCH_CAPABILITIES.github_research.status, 'implemented');
  assert.equal(SPECIALIZED_SEARCH_CAPABILITIES.image_search.status, 'unsupported');
  assert.equal(SPECIALIZED_SEARCH_CAPABILITIES.academic_search.status, 'partial');
});
