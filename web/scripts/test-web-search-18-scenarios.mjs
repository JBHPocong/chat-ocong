import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { clearWebSearchCache } from '../chat-ocong/backend/web-search.js';
import { orchestrateTools } from '../chat-ocong/backend/tool-registry.js';
import { buildUnifiedContext } from '../chat-ocong/backend/context-builder.js';
import { ensureExternalRagSchema, indexRagDocument } from '../chat-ocong/backend/external-rag.js';

function makeLangSearchFetchMock(handler) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const headers = init?.headers || {};
    calls.push({ url, query: body.query || '', body, headers });
    const result = await handler(body.query || '', body, calls.length);
    const status = result?.httpStatus || 200;
    const payload = result?.payload !== undefined ? result.payload : {
      code: 200,
      data: {
        _type: 'SearchResponse',
        queryContext: { originalQuery: body.query || '' },
        webPages: {
          value: Array.isArray(result?.webPages) ? result.webPages : []
        },
        ...(result?.summary ? { summary: result.summary } : {})
      },
      usage: result?.usage || { input_tokens: 10, output_tokens: 120 }
    };
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  return { fetchImpl, calls };
}

function createInMemoryRagDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT,
      name TEXT
    );
    INSERT INTO users (id, email, name) VALUES (1, 'tester@ocong.local', 'Tester');
  `);
  return db;
}

const BASE_ENV = {
  WEB_SEARCH_PROVIDER: 'langsearch',
  LANGSEARCH_API_KEY: 'ls-test-key-123456',
  WEB_SEARCH_MAX_QUERIES: '6',
  WEB_SEARCH_MAX_RESULTS: '6'
};

test('Scenario 1: "mayatsilicon telegram" finds public Telegram page via adaptive Stage A/B/C', async () => {
  clearWebSearchCache();
  const { fetchImpl, calls } = makeLangSearchFetchMock((q) => {
    if (q.startsWith('site:t.me') || q.startsWith('@mayatsilicon')) {
      return {
        webPages: [
          {
            name: 'MayatSilicon Updates - Telegram',
            url: 'https://t.me/s/MayatSilicon',
            text: 'Public Telegram channel for @MayatSilicon kernel builds.'
          }
        ]
      };
    }
    return { webPages: [] };
  });

  const res = await orchestrateTools({
    prompt: 'mayatsilicon telegram',
    env: BASE_ENV,
    fetchImpl
  });

  assert.equal(res.webSearch.detailedStatus, 'SUCCESS');
  assert.ok(calls.length >= 2);
  const tgSrc = res.webSearch.sources.find((s) => s.url.includes('t.me/s/MayatSilicon'));
  assert.ok(tgSrc, 'Must discover public t.me/s/MayatSilicon source');
  assert.equal(tgSrc.telegramMeta.isTelegramSource, true);
  assert.equal(tgSrc.telegramMeta.telegramType, 'channel');
  assert.equal(tgSrc.verificationTier, 'primary');
});

test('Scenario 2: "MayatSilicon Kernel" runs Stage B/C expansion (not conceptual_tech) and resolves sources', async () => {
  clearWebSearchCache();
  const { fetchImpl, calls } = makeLangSearchFetchMock((q) => {
    if (q.startsWith('site:github.com')) {
      return {
        webPages: [
          {
            name: 'dev/MayatSilicon-Kernel',
            url: 'https://github.com/dev/MayatSilicon-Kernel',
            text: 'MayatSilicon Kernel source tree with EAS scheduler patches.'
          }
        ]
      };
    }
    return { webPages: [] };
  });

  const res = await orchestrateTools({
    prompt: 'MayatSilicon Kernel',
    env: BASE_ENV,
    fetchImpl
  });

  assert.notEqual(res.intent.analysis.intentType, 'conceptual_tech');
  assert.ok(calls.length >= 2, 'Should run multi-query discovery instead of stopping on empty Stage A');
  assert.equal(res.webSearch.detailedStatus, 'SUCCESS');
  assert.equal(res.webSearch.sources[0].url, 'https://github.com/dev/MayatSilicon-Kernel');
});

test('Scenario 3: "MayatSilicon Xiaomi Mi A1" preserves Xiaomi Mi A1 and discovers tissot kernel sources', async () => {
  clearWebSearchCache();
  const { fetchImpl, calls } = makeLangSearchFetchMock((q) => {
    if (/tissot/i.test(q)) {
      return {
        webPages: [
          {
            name: 'Mi A1 Tissot Kernel Archive',
            url: 'https://t.me/s/tissot_sprout/777',
            text: 'MayatSilicon Kernel r9 for Xiaomi Mi A1 (tissot) uploaded.'
          }
        ]
      };
    }
    return { webPages: [] };
  });

  const res = await orchestrateTools({
    prompt: 'MayatSilicon Xiaomi Mi A1',
    env: BASE_ENV,
    fetchImpl
  });

  assert.equal(calls[0].query, 'MayatSilicon Xiaomi Mi A1');
  assert.ok(calls.some((c) => /MayatSilicon tissot kernel/i.test(c.query)));
  assert.equal(res.webSearch.detailedStatus, 'SUCCESS');
  assert.ok(res.webSearch.sources[0].url.includes('t.me/s/tissot_sprout/777'));
});

test('Scenario 4: "MayatSilicon GitHub" prioritizes repository lookup queries and GitHub sources', async () => {
  clearWebSearchCache();
  const { fetchImpl, calls } = makeLangSearchFetchMock((q) => {
    if (/github/i.test(q)) {
      return {
        webPages: [
          {
            name: 'mayatsilicon/kernel_xiaomi_tissot',
            url: 'https://github.com/mayatsilicon/kernel_xiaomi_tissot',
            text: 'Official GitHub repository for MayatSilicon Kernel.'
          }
        ]
      };
    }
    return { webPages: [] };
  });

  const res = await orchestrateTools({
    prompt: 'MayatSilicon GitHub',
    env: BASE_ENV,
    fetchImpl
  });

  assert.equal(res.intent.analysis.intentType, 'repository_lookup');
  assert.equal(res.webSearch.detailedStatus, 'SUCCESS');
  assert.ok(calls.some((c) => /github/i.test(c.query)));
  assert.equal(res.webSearch.sources[0].supportingEvidence.evidenceType, 'repository');
});

test('Scenario 5: Arbitrary niche entity ("KuroganeKernel Void") discovered dynamically on obscure domains and GitLab without hardcoding', async () => {
  clearWebSearchCache();
  const { fetchImpl, calls } = makeLangSearchFetchMock((q) => {
    if (q.startsWith('site:gitlab.com')) {
      return {
        webPages: [
          {
            name: 'kurogane-team / kuroganekernel',
            url: 'https://gitlab.com/kurogane-team/kuroganekernel',
            text: 'KuroganeKernel Void experimental ARM64 builds and patches.'
          }
        ]
      };
    }
    if (q === 'KuroganeKernel Void') {
      return {
        webPages: [
          {
            name: 'KuroganeKernel notes on Void ROM',
            url: 'https://kurogane-notes.org/void-kernel-log',
            snippet: 'KuroganeKernel Void build 14 benchmark notes.'
          }
        ]
      };
    }
    return { webPages: [] };
  });

  const res = await orchestrateTools({
    prompt: 'KuroganeKernel Void',
    env: { ...BASE_ENV, WEB_SEARCH_MAX_QUERIES: '8' },
    fetchImpl
  });

  assert.equal(calls[0].query, 'KuroganeKernel Void');
  assert.ok(calls.length >= 2, 'Snippet-only Stage A must expand to Stage B/C');
  assert.equal(res.webSearch.detailedStatus, 'SUCCESS');
  assert.ok(res.webSearch.sources.some((s) => s.url === 'https://kurogane-notes.org/void-kernel-log'));
  assert.ok(res.webSearch.sources.some((s) => s.url === 'https://gitlab.com/kurogane-team/kuroganekernel'));
});

test('Scenario 6: GitHub repository lookup by username extracts actual handle instead of literal "username"', async () => {
  clearWebSearchCache();
  const { fetchImpl, calls } = makeLangSearchFetchMock((q) => {
    if (/torvalds/i.test(q)) {
      return {
        webPages: [
          {
            name: 'torvalds/linux - GitHub',
            url: 'https://github.com/torvalds/linux',
            text: 'Linux kernel source tree maintained by Linus Torvalds on GitHub.'
          }
        ]
      };
    }
    return { webPages: [] };
  });

  const res = await orchestrateTools({
    prompt: 'Cari repository GitHub username torvalds',
    env: BASE_ENV,
    fetchImpl
  });

  assert.equal(res.intent.analysis.specificEntities[0], 'torvalds');
  assert.ok(!calls[0].query.toLowerCase().includes('username'));
  assert.equal(res.webSearch.detailedStatus, 'SUCCESS');
  assert.equal(res.webSearch.sources[0].url, 'https://github.com/torvalds/linux');
});

test('Scenario 7: Technical documentation lookup ("Dokumentasi resmi Cloudflare Workers D1") keeps full product name', async () => {
  clearWebSearchCache();
  const { fetchImpl, calls } = makeLangSearchFetchMock(() => ({
    webPages: [
      {
        name: 'Cloudflare D1 documentation',
        url: 'https://developers.cloudflare.com/d1/',
        text: 'D1 is Cloudflare native serverless SQL database for Cloudflare Workers.'
      }
    ]
  }));

  const res = await orchestrateTools({
    prompt: 'Dokumentasi resmi Cloudflare Workers D1',
    env: BASE_ENV,
    fetchImpl
  });

  assert.match(calls[0].query, /Cloudflare Workers D1/i);
  assert.equal(res.webSearch.detailedStatus, 'SUCCESS');
  assert.equal(res.webSearch.sources[0].url, 'https://developers.cloudflare.com/d1/');
  assert.equal(res.webSearch.sources[0].verificationTier, 'primary');
});

test('Scenario 8: Latest news query injects dynamic runtime date and avoids duplicate topic tokens', async () => {
  clearWebSearchCache();
  const fixedNow = new Date('2027-02-14T08:00:00.000Z');
  const { fetchImpl, calls } = makeLangSearchFetchMock((q) => {
    if (/berita terkini/i.test(q)) {
      return { webPages: [] }; // force Stage B expansion to check deduplicated query
    }
    return {
      webPages: [
        {
          name: 'Teknologi AI 2027 Berkembang Pesat',
          url: 'https://tekno.example.id/ai-2027',
          text: 'Laporan perkembangan teknologi AI terbaru Februari 2027.',
          datePublished: '2027-02-14'
        }
      ]
    };
  });

  const res = await orchestrateTools({
    prompt: 'Berita teknologi terbaru hari ini',
    env: BASE_ENV,
    now: fixedNow,
    timeZone: 'Asia/Jakarta',
    fetchImpl
  });

  assert.match(calls[0].query, /2027/);
  assert.ok(calls.length >= 2);
  assert.ok(!/teknologi\s+teknologi/i.test(calls[1].query), `Duplicate token found in "${calls[1].query}"`);
  assert.equal(res.webSearch.detailedStatus, 'SUCCESS');
  assert.equal(res.webSearch.sources[0].publishedAt, '2027-02-14');
});

test('Scenario 9: General CS knowledge ("Apa itu closure di JavaScript?") skips web search, while explicit docs lookup runs MDN docs search', async () => {
  clearWebSearchCache();
  const { fetchImpl, calls } = makeLangSearchFetchMock(() => ({
    webPages: [
      {
        name: 'Closures - JavaScript | MDN',
        url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Closures',
        text: 'A closure is the combination of a function bundled together with references to its surrounding state.'
      }
    ]
  }));

  const generalRes = await orchestrateTools({
    prompt: 'Apa itu closure di JavaScript?',
    env: BASE_ENV,
    fetchImpl
  });

  assert.equal(calls.length, 0);
  assert.equal(generalRes.shouldSearch, false);
  assert.equal(generalRes.shouldDisplaySources, false);
  assert.equal(generalRes.webSearch.triggered, false);

  const explicitRes = await orchestrateTools({
    prompt: 'Cari dokumentasi resmi closure JavaScript di MDN',
    env: BASE_ENV,
    fetchImpl
  });

  assert.equal(calls.length, 1);
  assert.match(calls[0].query, /closure|JavaScript|MDN/i);
  assert.equal(explicitRes.shouldDisplaySources, true);
  assert.equal(explicitRes.webSearch.detailedStatus, 'SUCCESS');
  assert.equal(explicitRes.webSearch.sources[0].verificationTier, 'primary');
});

test('Scenario 10: Casual chat ("Halo Ocong") skips web search completely and shows no citations', async () => {
  clearWebSearchCache();
  const { fetchImpl, calls } = makeLangSearchFetchMock(() => ({
    webPages: [
      {
        name: 'Random Weather Report',
        url: 'https://weather.example.com/today',
        snippet: 'Sunny skies expected tomorrow.'
      }
    ]
  }));

  const res = await orchestrateTools({
    prompt: 'Halo Ocong',
    env: BASE_ENV,
    fetchImpl
  });

  assert.equal(calls.length, 0);
  assert.equal(res.shouldSearch, false);
  assert.equal(res.shouldDisplaySources, false);
  assert.equal(res.webSearch.triggered, false);
  assert.equal(res.webSearch.status, 'skipped');
  assert.equal(res.webSearch.sources.length, 0);
  assert.equal(res.webSearchNote, '');
});

test('Scenario 11: Empty search results exhaust bounded Stage A->B->C and return honest NO_RELEVANT_RESULTS', async () => {
  clearWebSearchCache();
  const { fetchImpl, calls } = makeLangSearchFetchMock(() => ({ webPages: [] }));

  const res = await orchestrateTools({
    prompt: 'Siapa developer XyzzNicheProject99?',
    env: BASE_ENV,
    fetchImpl
  });

  assert.ok(calls.length >= 3 && calls.length <= 6);
  assert.equal(res.webSearch.status, 'empty');
  assert.equal(res.webSearch.detailedStatus, 'NO_RELEVANT_RESULTS');
  assert.match(res.webSearchNote, /NO_RELEVANT_RESULTS/);
  assert.match(res.webSearchNote, /DILARANG menyimpulkan secara mutlak/i);
});

test('Scenario 12: Completely irrelevant results are filtered out and produce NO_RELEVANT_RESULTS', async () => {
  clearWebSearchCache();
  const { fetchImpl } = makeLangSearchFetchMock(() => ({
    webPages: [
      {
        name: 'Resep Nasi Goreng Kampung Spesial',
        url: 'https://resep.example.id/nasi-goreng',
        text: 'Cara memasak nasi goreng enak dengan bumbu tradisional.'
      },
      {
        name: 'Harga Emas Antam Hari Ini',
        url: 'https://ekonomi.example.id/emas',
        text: 'Daftar harga emas batangan Antam terbaru.'
      }
    ]
  }));

  const res = await orchestrateTools({
    prompt: 'MayatSilicon Kernel',
    env: BASE_ENV,
    fetchImpl
  });

  assert.equal(res.webSearch.status, 'empty');
  assert.equal(res.webSearch.detailedStatus, 'NO_RELEVANT_RESULTS');
  assert.ok(res.webSearch.filteredOutCount >= 2);
});

test('Scenario 13: LangSearch timeout returns detailedStatus TIMEOUT cleanly', async () => {
  clearWebSearchCache();
  const res = await orchestrateTools({
    prompt: 'Siapa developer MayatSilicon?',
    env: BASE_ENV,
    fetchImpl: async () => {
      const err = new Error('The operation timed out');
      err.name = 'AbortError';
      throw err;
    }
  });

  assert.equal(res.webSearch.status, 'failed');
  assert.equal(res.webSearch.detailedStatus, 'TIMEOUT');
  assert.match(res.webSearchNote, /\[STATUS_WEB_SEARCH: TIMEOUT\]/);
});

test('Scenario 14: LangSearch invalid API key returns SEARCH_FAILED without retrying', async () => {
  clearWebSearchCache();
  const { fetchImpl, calls } = makeLangSearchFetchMock(() => ({
    httpStatus: 401,
    payload: { code: 401, message: 'Invalid API key' }
  }));

  const res = await orchestrateTools({
    prompt: 'Siapa developer MayatSilicon?',
    env: { ...BASE_ENV, LANGSEARCH_API_KEY: 'invalid-key' },
    fetchImpl
  });

  assert.equal(calls.length, 1);
  assert.equal(res.webSearch.status, 'failed');
  assert.equal(res.webSearch.errorCode, 'invalid_api_key');
  assert.equal(res.webSearch.detailedStatus, 'SEARCH_FAILED');
});

test('Scenario 15: LangSearch quota exhausted returns RATE_LIMITED without retrying', async () => {
  clearWebSearchCache();
  const { fetchImpl, calls } = makeLangSearchFetchMock(() => ({
    httpStatus: 429,
    payload: { code: 429, message: 'Daily token allowance exceeded' }
  }));

  const res = await orchestrateTools({
    prompt: 'Siapa developer MayatSilicon?',
    env: BASE_ENV,
    fetchImpl
  });

  assert.equal(calls.length, 1);
  assert.equal(res.webSearch.status, 'failed');
  assert.equal(res.webSearch.errorCode, 'quota_exceeded');
  assert.equal(res.webSearch.detailedStatus, 'RATE_LIMITED');
  assert.match(res.webSearchNote, /\[STATUS_WEB_SEARCH: RATE_LIMITED\]/);
});

test('Scenario 16: LangSearch and External RAG run concurrently and remain strictly isolated', async () => {
  clearWebSearchCache();
  const db = createInMemoryRagDb();
  await ensureExternalRagSchema(db);
  await indexRagDocument({
    db,
    userId: 1,
    title: 'Internal Arsitektur Notes',
    filename: 'arsitektur.md',
    content: 'MayatSilicon internal changelog catatan lokal: versi build internal 4.9-dev memakai branch experimental-eas.'
  });

  const { fetchImpl } = makeLangSearchFetchMock(() => ({
    webPages: [
      {
        name: 'GitHub - dev/MayatSilicon-Kernel',
        url: 'https://github.com/dev/MayatSilicon-Kernel',
        text: 'MayatSilicon Kernel public source repository on GitHub.'
      }
    ]
  }));

  const res = await orchestrateTools({
    prompt: 'MayatSilicon Kernel changelog dan repo',
    env: BASE_ENV,
    db,
    userId: 1,
    fetchImpl
  });

  assert.equal(res.toolMode, 'web_and_rag');
  assert.equal(res.rag.status, 'ok');
  assert.equal(res.webSearch.status, 'ok');
  assert.match(res.ragNote, /\[RAG SOURCE 1\]/);
  assert.match(res.webSearchNote, /\[WEB SOURCE 1\]/);

  const unified = buildUnifiedContext({
    baseSystemPrompt: 'Lo adalah Ocong AI.',
    externalRagNotes: res.ragNote,
    webSearchNote: res.webSearchNote
  });
  assert.ok(unified.includes('[RAG SOURCE 1]'));
  assert.ok(unified.includes('[WEB SOURCE 1]'));
  assert.ok(unified.includes('ATURAN GABUNGAN SUMBER ([WEB SOURCE] vs [RAG SOURCE])'));
  db.close();
});

test('Scenario 17: LangSearch fails while External RAG continues and succeeds cleanly', async () => {
  clearWebSearchCache();
  const db = createInMemoryRagDb();
  await ensureExternalRagSchema(db);
  await indexRagDocument({
    db,
    userId: 1,
    title: 'SOP Deployment',
    filename: 'deploy-sop.txt',
    content: 'Prosedur deploy worker Chat Ocong wajib menjalankan wrangler deploy setelah audit secret.'
  });

  const { fetchImpl } = makeLangSearchFetchMock(() => ({
    httpStatus: 500,
    payload: { code: 500, message: 'LangSearch upstream error' }
  }));

  const res = await orchestrateTools({
    prompt: 'Cari info terbaru prosedur deploy worker Chat Ocong sesuai SOP',
    env: BASE_ENV,
    db,
    userId: 1,
    fetchImpl
  });

  assert.equal(res.webSearch.status, 'failed');
  assert.equal(res.webSearch.detailedStatus, 'SEARCH_FAILED');
  assert.equal(res.rag.status, 'ok');
  assert.ok(res.rag.matches.length > 0);
  assert.equal(res.toolMode, 'web_and_rag');
  assert.match(res.ragNote, /\[RAG SOURCE 1\]/);
  assert.match(res.webSearchNote, /\[STATUS_WEB_SEARCH: GAGAL\]/);
  db.close();
});

test('Scenario 18: External RAG fails while LangSearch continues and succeeds cleanly', async () => {
  clearWebSearchCache();
  const brokenDb = {
    prepare() {
      throw new Error('Simulated D1 database outage');
    }
  };

  const { fetchImpl } = makeLangSearchFetchMock(() => ({
    webPages: [
      {
        name: 'Cloudflare Workers Docs',
        url: 'https://developers.cloudflare.com/workers/',
        text: 'Official documentation for deploying Cloudflare Workers.'
      }
    ]
  }));

  const res = await orchestrateTools({
    prompt: 'Dokumentasi resmi Cloudflare Workers',
    env: BASE_ENV,
    db: brokenDb,
    userId: 1,
    fetchImpl
  });

  assert.equal(res.rag.status, 'failed');
  assert.match(res.ragNote, /\[STATUS_RAG: GAGAL\]/);
  assert.equal(res.webSearch.status, 'ok');
  assert.equal(res.webSearch.detailedStatus, 'SUCCESS');
  assert.equal(res.toolMode, 'web_only');
  assert.match(res.webSearchNote, /\[WEB SOURCE 1\]/);
});

test('Scenario 19: Bare host repository & Telegram URLs extract clean targets without host prefix truncation', async () => {
  clearWebSearchCache();
  const { fetchImpl, calls } = makeLangSearchFetchMock(() => ({
    webPages: [
      {
        name: 'expressjs/express - GitHub',
        url: 'https://github.com/expressjs/express',
        text: 'Fast, unopinionated, minimalist web framework for Node.js.'
      }
    ]
  }));

  const res = await orchestrateTools({
    prompt: 'Cek repo github.com/expressjs/express',
    env: BASE_ENV,
    fetchImpl
  });

  assert.equal(res.intent.analysis.specificEntities[0], 'expressjs/express');
  assert.equal(calls[0].query, 'site:github.com expressjs/express');
  assert.equal(res.webSearch.detailedStatus, 'SUCCESS');
  assert.equal(res.webSearch.sources[0].url, 'https://github.com/expressjs/express');
});
