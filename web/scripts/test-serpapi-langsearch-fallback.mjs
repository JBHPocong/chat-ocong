import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  executeProviderSearch,
  resolveConfiguredWebSearchProviders,
  resolveSerpApiLocaleParams,
  redactAllProviderSecrets
} from '../chat-ocong/backend/web-search-provider.js';
import {
  executeWebSearch,
  resolveWebSearchConfig,
  clearWebSearchCache
} from '../chat-ocong/backend/web-search.js';
import { buildWebSearchSystemNote, buildUnifiedContext } from '../chat-ocong/backend/context-builder.js';
import { executeRegisteredToolCall, orchestrateTools } from '../chat-ocong/backend/tool-registry.js';

const TEST_SERPAPI_KEY = 'serp-secret-sentinel-999888';
const TEST_LANGSEARCH_KEY = 'ls-secret-sentinel-777666';

function createDualProviderFetchMock({
  serpHandler = null,
  langHandler = null,
  webHandler = null
} = {}) {
  const serpCalls = [];
  const langCalls = [];
  const aiOverviewCalls = [];
  const webCalls = [];

  const fetchImpl = async (url, init = {}) => {
    const urlStr = String(url);
    const parsedUrl = new URL(urlStr);

    if (urlStr.startsWith('https://serpapi.com/search.json')) {
      const engine = parsedUrl.searchParams.get('engine') || '';
      const q = parsedUrl.searchParams.get('q') || '';
      const paramsObj = Object.fromEntries(parsedUrl.searchParams.entries());

      if (engine === 'google_ai_overview') {
        aiOverviewCalls.push(paramsObj);
        if (serpHandler) {
          const out = await serpHandler({ engine, q, params: paramsObj, url: urlStr, init });
          if (out instanceof Response) return out;
          return new Response(JSON.stringify(out?.payload ?? {}), {
            status: out?.httpStatus ?? 200,
            headers: { 'Content-Type': 'application/json' }
          });
        }
        return new Response(JSON.stringify({ ai_overview: { text_blocks: [] } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      serpCalls.push({ engine, q, params: paramsObj, url: urlStr });
      const out = serpHandler
        ? await serpHandler({ engine, q, params: paramsObj, url: urlStr, init })
        : { payload: { organic_results: [] } };
      if (out instanceof Response) return out;
      if (typeof out?.rawText === 'string') {
        return new Response(out.rawText, {
          status: out.httpStatus ?? 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify(out?.payload ?? {}), {
        status: out?.httpStatus ?? 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (urlStr.startsWith('https://api.langsearch.com/v1/web-search')) {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      langCalls.push(body);
      const out = langHandler ? await langHandler(body, init) : { webPages: [] };
      if (out instanceof Response) return out;
      const status = out?.httpStatus ?? 200;
      const payload = out?.payload ?? {
        code: 200,
        log_id: `ls-${langCalls.length}`,
        data: {
          summary: out?.summary || '',
          webPages: {
            value: out?.webPages || []
          }
        },
        usage: { input_tokens: 120, output_tokens: 40, total_tokens: 160 }
      };
      return new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    webCalls.push(urlStr);
    if (webHandler) {
      const out = await webHandler(urlStr, init);
      if (out instanceof Response) return out;
      return new Response(out?.body || '', {
        status: out?.status ?? 200,
        headers: out?.headers || { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }

    return new Response('Not Found', { status: 404 });
  };

  return { fetchImpl, serpCalls, langCalls, aiOverviewCalls, webCalls };
}

test('Case A: SerpApi primary provider order, maxResults=10, timeout=12000, and niche entity discovery (MayatSilicon)', async () => {
  clearWebSearchCache();

  const configured = resolveConfiguredWebSearchProviders({
    SERPAPI_API_KEY: TEST_SERPAPI_KEY,
    LANGSEARCH_API_KEY: TEST_LANGSEARCH_KEY,
    WEB_SEARCH_PROVIDER: 'serpapi',
    WEB_SEARCH_FALLBACK_PROVIDER: 'langsearch'
  });
  assert.deepEqual(
    configured.map((c) => c.provider),
    ['serpapi', 'langsearch']
  );

  const cfg = resolveWebSearchConfig({
    SERPAPI_API_KEY: TEST_SERPAPI_KEY,
    LANGSEARCH_API_KEY: TEST_LANGSEARCH_KEY,
    WEB_SEARCH_PROVIDER: 'serpapi',
    WEB_SEARCH_FALLBACK_PROVIDER: 'langsearch'
  });
  assert.equal(cfg.provider, 'serpapi');
  assert.equal(cfg.fallbackProvider, 'langsearch');
  assert.equal(cfg.maxResults, 10);
  assert.equal(cfg.timeoutMs, 12000);

  const { fetchImpl, serpCalls, langCalls } = createDualProviderFetchMock({
    serpHandler: ({ q }) => {
      if (/kernel\s+release|"MayatSilicon"|t\.me/i.test(q)) {
        return {
          payload: {
            search_metadata: { id: 'serp-1b', status: 'Success', total_time_taken: 0.42 },
            organic_results: [
              {
                position: 1,
                title: 'MayatSilicon Kernel v3.2 Release — Xiaomi Mi A1',
                link: 'https://t.me/s/MayatSilicon/42',
                displayed_link: 'https://t.me › MayatSilicon',
                snippet: 'MayatSilicon Kernel r3.2 build for Xiaomi Mi A1 (tissot) released with Linux 4.19 upstream.',
                date: '2026-10-15'
              },
              {
                position: 2,
                title: 'GitHub - mayatsilicon/android_kernel_xiaomi_tissot',
                link: 'https://github.com/mayatsilicon/android_kernel_xiaomi_tissot',
                snippet: 'Official MayatSilicon kernel source repository for Xiaomi Mi A1 (tissot).'
              }
            ]
          }
        };
      }
      return {
        payload: {
          search_metadata: { id: 'serp-1a', status: 'Success', total_time_taken: 0.31 },
          organic_results: [
            {
              position: 1,
              title: 'Penipuan Telegram Menurut Kaspersky',
              link: 'https://www.kaspersky.com/blog/telegram-scam',
              snippet: 'Cara menghindari penipuan Telegram dan jual akun Telegram.'
            },
            {
              position: 2,
              title: 'Mi A1 (Tissot) Updates - Telegram Channel',
              link: 'https://t.me/s/tissotupdates/812',
              snippet: 'New custom kernel MayatSilicon Kernel v3.1 for Tissot Android 14.'
            }
          ],
          related_questions: [
            { question: 'What is MayatSilicon kernel for Mi A1?', snippet: 'Custom Android kernel for Xiaomi Mi A1 (tissot).' }
          ],
          related_searches: [{ query: 'MayatSilicon kernel tissot github' }]
        }
      };
    }
  });

  const res = await executeWebSearch({
    query: 'mayatsilicon kernel telegram',
    rawPrompt: 'Cari informasi mayatsilicon kernel telegram',
    env: {
      SERPAPI_API_KEY: TEST_SERPAPI_KEY,
      LANGSEARCH_API_KEY: TEST_LANGSEARCH_KEY,
      WEB_SEARCH_PROVIDER: 'serpapi',
      WEB_SEARCH_FALLBACK_PROVIDER: 'langsearch',
      WEB_SEARCH_MAX_RESULTS: '10',
      SILENCE_RESEARCH_TRACE: 'true'
    },
    fetchImpl
  });

  assert.equal(res.status, 'ok');
  assert.ok(serpCalls.length >= 2, 'Stage A + adaptive expansion should run on SerpApi');
  assert.equal(serpCalls[0].params.engine, 'google');
  assert.equal(serpCalls[0].params.num, '10');
  assert.equal(langCalls.length, 0, 'Must not waste LangSearch fallback when SerpApi already yields strong results');
  assert.equal(res.fallbackUsed, false);
  assert.ok(res.sources.some((s) => /t\.me\/s\/MayatSilicon\/42/.test(s.url)));
  assert.ok(res.sources.some((s) => /github\.com\/mayatsilicon/i.test(s.url)));
  assert.ok(!res.sources.some((s) => /kaspersky\.com/i.test(s.url)), 'Irrelevant Kaspersky scam article must be filtered out');
  assert.ok(res.relatedQuestions.length >= 1);
  assert.ok(res.relatedSearches.includes('MayatSilicon kernel tissot github'));
  assert.ok(['success', 'partial'].includes(res.providerStatus));
});

test('Case B & C: Dynamic SerpApi localization (EN/US technical vs ID/co.id Indonesian query)', async () => {
  clearWebSearchCache();

  const enLocale = resolveSerpApiLocaleParams({
    query: 'Xiaomi Mi A1 tissot custom kernel 4.19',
    rawPrompt: 'Xiaomi Mi A1 tissot custom kernel 4.19'
  });
  assert.deepEqual(enLocale, { hl: 'en', gl: 'us', googleDomain: 'google.com' });

  const idLocale = resolveSerpApiLocaleParams({
    query: 'Indonesia vs Jepang berita terbaru hari ini',
    rawPrompt: 'Apa berita terbaru Indonesia vs Jepang hari ini?'
  });
  assert.deepEqual(idLocale, { hl: 'id', gl: 'id', googleDomain: 'google.co.id' });

  const { fetchImpl, serpCalls } = createDualProviderFetchMock({
    serpHandler: ({ q }) => ({
      payload: {
        organic_results: [
          {
            position: 1,
            title: q.includes('Xiaomi') ? 'XDA Developers - Xiaomi Mi A1 Tissot Kernel 4.19' : 'Hasil Pertandingan Indonesia vs Jepang Hari Ini',
            link: q.includes('Xiaomi') ? 'https://xdaforums.com/t/kernel-tissot-4-19.12345/' : 'https://sport.detik.com/sepakbola/indonesia-vs-jepang',
            snippet: q.includes('Xiaomi') ? 'Custom kernel Linux 4.19 for Xiaomi Mi A1 tissot builds.' : 'Berita terbaru Timnas Indonesia vs Jepang hari ini di kualifikasi.'
          }
        ]
      }
    })
  });

  await executeProviderSearch({
    provider: 'serpapi',
    apiKey: TEST_SERPAPI_KEY,
    query: 'Xiaomi Mi A1 tissot custom kernel 4.19',
    rawPrompt: 'Xiaomi Mi A1 tissot custom kernel 4.19',
    maxResults: 10,
    fetchImpl
  });

  await executeProviderSearch({
    provider: 'serpapi',
    apiKey: TEST_SERPAPI_KEY,
    query: 'Indonesia vs Jepang berita terbaru hari ini',
    rawPrompt: 'Apa berita terbaru Indonesia vs Jepang hari ini?',
    maxResults: 10,
    fetchImpl
  });

  assert.equal(serpCalls[0].params.hl, 'en');
  assert.equal(serpCalls[0].params.gl, 'us');
  assert.equal(serpCalls[0].params.google_domain, 'google.com');
  assert.equal(serpCalls[1].params.hl, 'id');
  assert.equal(serpCalls[1].params.gl, 'id');
  assert.equal(serpCalls[1].params.google_domain, 'google.co.id');
});

test('Case D: SerpApi failure modes (timeout, 429 quota, 401 invalid key, malformed JSON, empty Google) cleanly fall back to LangSearch', async () => {
  const baseEnv = {
    SERPAPI_API_KEY: TEST_SERPAPI_KEY,
    LANGSEARCH_API_KEY: TEST_LANGSEARCH_KEY,
    WEB_SEARCH_PROVIDER: 'serpapi',
    WEB_SEARCH_FALLBACK_PROVIDER: 'langsearch',
    SILENCE_RESEARCH_TRACE: 'true'
  };

  // D1: SerpApi timeout -> fallback to LangSearch
  clearWebSearchCache();
  {
    const { fetchImpl, serpCalls, langCalls } = createDualProviderFetchMock({
      serpHandler: async ({ init }) => {
        await new Promise((resolve, reject) => {
          const t = setTimeout(resolve, 600);
          init?.signal?.addEventListener('abort', () => {
            clearTimeout(t);
            reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
          }, { once: true });
        });
        return { payload: { organic_results: [] } };
      },
      langHandler: () => ({
        webPages: [
          {
            name: 'Android Kernel Tissot - GitHub',
            url: 'https://github.com/tissot-dev/android_kernel_xiaomi_tissot',
            snippet: 'Android kernel tissot source repository.',
            text: 'Full README for android_kernel_xiaomi_tissot Linux 4.19.'
          }
        ]
      })
    });

    const res = await executeWebSearch({
      query: 'Android kernel tissot GitHub',
      rawPrompt: 'Cari repository Android kernel tissot GitHub',
      env: { ...baseEnv, WEB_SEARCH_TIMEOUT_MS: '180' },
      maxRetries: 0,
      fetchImpl
    });

    assert.equal(res.status, 'ok');
    assert.equal(res.fallbackUsed, true);
    assert.equal(res.provider, 'langsearch');
    assert.ok(res.providersUsed.includes('serpapi') && res.providersUsed.includes('langsearch'));
    assert.ok(serpCalls.length >= 1);
    assert.ok(langCalls.length >= 1);
    assert.ok(res.sources.some((s) => /github\.com\/tissot-dev/i.test(s.url)));
  }

  // D2: SerpApi HTTP 429 quota exceeded -> zero extra retries on SerpApi, immediate fallback to LangSearch
  clearWebSearchCache();
  {
    const { fetchImpl, serpCalls, langCalls } = createDualProviderFetchMock({
      serpHandler: () => ({
        httpStatus: 429,
        payload: { error: 'Your account has run out of searches.' }
      }),
      langHandler: () => ({
        webPages: [
          {
            name: 'MayatSilicon Kernel Info',
            url: 'https://github.com/mayatsilicon/kernel',
            snippet: 'MayatSilicon kernel repository on GitHub.',
            text: 'MayatSilicon custom kernel documentation.'
          }
        ]
      })
    });

    const res = await executeWebSearch({
      query: 'MayatSilicon GitHub',
      rawPrompt: 'Cari repo MayatSilicon GitHub',
      env: baseEnv,
      maxRetries: 2,
      fetchImpl
    });

    assert.equal(serpCalls.length, 1, 'Quota exceeded on SerpApi must NOT retry repeatedly');
    assert.ok(langCalls.length >= 1);
    assert.equal(res.status, 'ok');
    assert.equal(res.fallbackUsed, true);
    assert.equal(res.fallbackReason, 'quota_exceeded');
    assert.equal(res.providerUsageSummary.serpapi.rateLimited, 1);
  }

  // D3: SerpApi HTTP 401 invalid key & malformed JSON
  clearWebSearchCache();
  {
    const { fetchImpl, serpCalls, langCalls } = createDualProviderFetchMock({
      serpHandler: () => ({
        httpStatus: 401,
        payload: { error: `Invalid API key ${TEST_SERPAPI_KEY}` }
      }),
      langHandler: () => ({
        webPages: [
          {
            name: 'LangSearch Recovery',
            url: 'https://t.me/s/MayatSilicon/10',
            snippet: 'MayatSilicon Telegram post.',
            text: 'MayatSilicon Kernel announcement in Telegram channel.'
          }
        ]
      })
    });

    const res = await executeWebSearch({
      query: 'MayatSilicon Telegram',
      rawPrompt: 'Info MayatSilicon Telegram',
      env: baseEnv,
      maxRetries: 2,
      fetchImpl
    });

    assert.equal(serpCalls.length, 1);
    assert.ok(langCalls.length >= 1);
    assert.equal(res.status, 'ok');
    assert.equal(res.fallbackUsed, true);
    assert.ok(!JSON.stringify(res).includes(TEST_SERPAPI_KEY));
  }

  clearWebSearchCache();
  {
    const { fetchImpl } = createDualProviderFetchMock({
      serpHandler: () => ({ httpStatus: 200, rawText: '<html>not-json</html>' }),
      langHandler: () => ({
        webPages: [
          {
            name: 'LangSearch JSON Fallback',
            url: 'https://github.com/mayatsilicon/docs',
            snippet: 'MayatSilicon docs',
            text: 'MayatSilicon documentation page text.'
          }
        ]
      })
    });

    const res = await executeWebSearch({
      query: 'MayatSilicon docs',
      rawPrompt: 'Cari docs MayatSilicon',
      env: baseEnv,
      maxRetries: 0,
      fetchImpl
    });
    assert.equal(res.status, 'ok');
    assert.equal(res.fallbackUsed, true);
  }

  // D4: SerpApi empty Google error ("Google hasn't returned any results...") -> valid empty status + triggers Stage A fallback
  clearWebSearchCache();
  {
    const serpDirect = await executeProviderSearch({
      provider: 'serpapi',
      apiKey: TEST_SERPAPI_KEY,
      query: 'MayatSilicon obscure',
      fetchImpl: async () => new Response(JSON.stringify({
        search_metadata: { status: 'Success' },
        error: "Google hasn't returned any results for this query."
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    });
    assert.equal(serpDirect.ok, true);
    assert.equal(serpDirect.providerStatus, 'empty');
    assert.equal(serpDirect.sources.length, 0);
  }
});

test('Case E: Sparse SerpApi results trigger LangSearch merge, strip tracking params on dedup, and upgrade to page_text ranking', async () => {
  clearWebSearchCache();

  const { fetchImpl, serpCalls, langCalls } = createDualProviderFetchMock({
    serpHandler: () => ({
      payload: {
        organic_results: [
          {
            position: 1,
            title: 'mayatsilicon/kernel',
            link: 'https://github.com/mayatsilicon/kernel?srsltid=AfmBOor123&ved=2ahUKEw',
            snippet: 'MayatSilicon kernel repository.'
          }
        ]
      }
    }),
    langHandler: () => ({
      webPages: [
        {
          name: 'GitHub - mayatsilicon/kernel (Official Repo)',
          url: 'https://github.com/mayatsilicon/kernel',
          snippet: 'MayatSilicon kernel source code.',
          text: 'Official repository README for MayatSilicon Kernel supporting Xiaomi Mi A1 tissot.'
        },
        {
          name: 'MayatSilicon Telegram Channel',
          url: 'https://t.me/s/MayatSilicon/77',
          snippet: 'MayatSilicon releases & changelog.',
          text: 'MayatSilicon Kernel r4.0 changelog and build instructions.'
        }
      ]
    })
  });

  const res = await executeWebSearch({
    query: 'MayatSilicon Kernel',
    rawPrompt: 'Apa repo MayatSilicon Kernel?',
    env: {
      SERPAPI_API_KEY: TEST_SERPAPI_KEY,
      LANGSEARCH_API_KEY: TEST_LANGSEARCH_KEY,
      WEB_SEARCH_PROVIDER: 'serpapi',
      WEB_SEARCH_FALLBACK_PROVIDER: 'langsearch',
      SILENCE_RESEARCH_TRACE: 'true'
    },
    fetchImpl
  });

  assert.equal(res.status, 'ok');
  assert.equal(res.fallbackUsed, true);
  assert.ok(serpCalls.length >= 1);
  assert.ok(langCalls.length >= 1);
  assert.deepEqual(res.providersUsed.sort(), ['langsearch', 'serpapi']);

  // Deduplication check: https://github.com/mayatsilicon/kernel must appear ONLY ONCE (not duplicated with ?srsltid=...)
  const ghMatches = res.sources.filter((s) => /github\.com\/mayatsilicon\/kernel/i.test(s.url));
  assert.equal(ghMatches.length, 1, 'Canonical deduplication must collapse Google tracking params');
  assert.equal(ghMatches[0].contentDepth, 'page_text', 'Merged deduplication must preserve richer page_text entry');
  assert.ok(res.sources.some((s) => /t\.me\/s\/MayatSilicon\/77/.test(s.url)));
});

test('Case F: Stage B/C sub-query fallback recovers cleanly when SerpApi fails mid-expansion', async () => {
  clearWebSearchCache();

  let serpCount = 0;
  const { fetchImpl, langCalls } = createDualProviderFetchMock({
    serpHandler: () => {
      serpCount += 1;
      if (serpCount === 1) {
        return {
          payload: {
            organic_results: [
              {
                position: 1,
                title: 'MayatSilicon snippet post',
                link: 'https://forum.example.org/mayatsilicon-thread',
                snippet: 'MayatSilicon mentioned on forum.'
              }
            ]
          }
        };
      }
      return {
        httpStatus: 429,
        payload: { error: 'Rate limit exceeded during sub-query.' }
      };
    },
    langHandler: () => ({
      webPages: [
        {
          name: 'MayatSilicon Official Telegram',
          url: 'https://t.me/s/MayatSilicon/101',
          snippet: 'MayatSilicon official channel.',
          text: 'Developer @MayatSilicon official kernel releases.'
        }
      ]
    })
  });

  const res = await executeWebSearch({
    query: 'MayatSilicon Telegram',
    rawPrompt: 'Siapa developer MayatSilicon di Telegram?',
    env: {
      SERPAPI_API_KEY: TEST_SERPAPI_KEY,
      LANGSEARCH_API_KEY: TEST_LANGSEARCH_KEY,
      WEB_SEARCH_PROVIDER: 'serpapi',
      WEB_SEARCH_FALLBACK_PROVIDER: 'langsearch',
      WEB_SEARCH_MAX_QUERIES: '3',
      SILENCE_RESEARCH_TRACE: 'true'
    },
    fetchImpl
  });

  assert.equal(res.status, 'ok');
  assert.equal(res.fallbackUsed, true);
  assert.ok(langCalls.length >= 1);
  assert.ok(res.providerUsageSummary.serpapi.calls >= 1);
  assert.ok(res.providerUsageSummary.langsearch.successes >= 1);
});

test('Case G: Deep Research + Website Reader + Tool Registry integration with SerpApi primary', async () => {
  clearWebSearchCache();

  const { fetchImpl } = createDualProviderFetchMock({
    serpHandler: () => ({
      payload: {
        organic_results: [
          {
            position: 1,
            title: 'MayatSilicon Kernel Documentation',
            link: 'https://docs.mayatsilicon.dev/overview',
            snippet: 'Overview of MayatSilicon kernel builds.'
          },
          {
            position: 2,
            title: 'MayatSilicon Community Thread',
            link: 'https://reddit.com/r/xiaomi/comments/mayatsilicon',
            snippet: 'Community discussion of MayatSilicon kernel battery life.'
          }
        ]
      }
    }),
    webHandler: (url) => {
      if (url.includes('docs.mayatsilicon.dev')) {
        return {
          body: '<html><head><title>MayatSilicon Docs</title></head><body><main><h1>MayatSilicon Kernel Overview</h1><p>MayatSilicon builds custom Linux 4.19 kernels for Xiaomi Mi A1 tissot.</p></main></body></html>'
        };
      }
      return {
        body: '<html><head><title>Reddit Thread</title></head><body><main><p>Users confirm MayatSilicon runs smoothly on Android 14.</p></main></body></html>'
      };
    }
  });

  const orchestrated = await orchestrateTools({
    prompt: 'Lakukan deep research tentang MayatSilicon Kernel',
    env: {
      SERPAPI_API_KEY: TEST_SERPAPI_KEY,
      LANGSEARCH_API_KEY: TEST_LANGSEARCH_KEY,
      WEB_SEARCH_PROVIDER: 'serpapi',
      WEB_SEARCH_FALLBACK_PROVIDER: 'langsearch',
      SILENCE_RESEARCH_TRACE: 'true'
    },
    fetchImpl
  });

  assert.equal(orchestrated.shouldSearch, true);
  assert.equal(orchestrated.researchPlan.wantsDeepResearch, true);
  assert.equal(orchestrated.webSearch.status, 'ok');
  assert.ok(orchestrated.deepResearch?.executed);
  assert.ok(orchestrated.documentResearchNote.includes('[UNTRUSTED_DOCUMENT_SOURCES]'));

  // Verify tool-registry website_reader reads mainText properly
  const readerToolRes = await executeRegisteredToolCall({
    name: 'website_reader',
    argumentsInput: { url: 'https://docs.mayatsilicon.dev/overview' },
    fetchImpl
  });
  assert.equal(readerToolRes.ok, true);
  const parsedToolPayload = JSON.parse(readerToolRes.content);
  assert.match(parsedToolPayload.text, /MayatSilicon builds custom Linux 4\.19/);
});

test('Case H: Google AI Overview page_token is never confused with content, and optional fetch marks summary as non-authoritative', async () => {
  clearWebSearchCache();

  // Without SERPAPI_FETCH_AI_OVERVIEW, only page_token returned -> must NOT treat page_token as summary or call extra endpoint
  const { fetchImpl: noFetchImpl, aiOverviewCalls: skippedOverviewCalls } = createDualProviderFetchMock({
    serpHandler: () => ({
      payload: {
        ai_overview: {
          page_token: 'aio-token-secret-xyz',
          serpapi_link: `https://serpapi.com/search.json?engine=google_ai_overview&page_token=aio-token-secret-xyz&api_key=${TEST_SERPAPI_KEY}`
        },
        organic_results: [
          {
            position: 1,
            title: 'MayatSilicon Kernel Official',
            link: 'https://github.com/mayatsilicon/kernel',
            snippet: 'MayatSilicon Kernel source repository.'
          }
        ]
      }
    })
  });

  const noOverviewRes = await executeWebSearch({
    query: 'MayatSilicon Kernel',
    rawPrompt: 'Apa itu MayatSilicon Kernel?',
    env: {
      SERPAPI_API_KEY: TEST_SERPAPI_KEY,
      WEB_SEARCH_PROVIDER: 'serpapi',
      SILENCE_RESEARCH_TRACE: 'true'
    },
    fetchImpl: noFetchImpl
  });
  assert.equal(skippedOverviewCalls.length, 0);
  assert.equal(noOverviewRes.summaryOrigin, '');
  assert.ok(!noOverviewRes.groundedSummary.includes('aio-token'));

  // With SERPAPI_FETCH_AI_OVERVIEW=true, fetches google_ai_overview and flags summaryOrigin + context note
  clearWebSearchCache();
  const { fetchImpl: withFetchImpl, aiOverviewCalls: calledOverview } = createDualProviderFetchMock({
    serpHandler: ({ engine }) => {
      if (engine === 'google_ai_overview') {
        return {
          payload: {
            ai_overview: {
              text_blocks: [
                { type: 'paragraph', snippet: 'MayatSilicon Kernel adalah kernel kustom Linux untuk perangkat Xiaomi Mi A1 (tissot).' }
              ]
            }
          }
        };
      }
      return {
        payload: {
          ai_overview: { page_token: 'aio-token-123' },
          organic_results: [
            {
              position: 1,
              title: 'MayatSilicon Kernel Official',
              link: 'https://github.com/mayatsilicon/kernel',
              snippet: 'MayatSilicon Kernel source repository.'
            }
          ]
        }
      };
    }
  });

  const withOverviewRes = await executeWebSearch({
    query: 'MayatSilicon Kernel',
    rawPrompt: 'Apa itu MayatSilicon Kernel?',
    env: {
      SERPAPI_API_KEY: TEST_SERPAPI_KEY,
      WEB_SEARCH_PROVIDER: 'serpapi',
      SERPAPI_FETCH_AI_OVERVIEW: 'true',
      SILENCE_RESEARCH_TRACE: 'true'
    },
    fetchImpl: withFetchImpl
  });
  assert.equal(calledOverview.length, 1);
  assert.equal(withOverviewRes.summaryOrigin, 'google_ai_overview');
  const note = buildWebSearchSystemNote(withOverviewRes);
  assert.match(note, /Ringkasan AI Overview Google \(BUKAN sumber primer terverifikasi/);
});

test('Case I: Casual chat skips SerpApi completely & security guardrails never leak SERPAPI_API_KEY', async () => {
  clearWebSearchCache();

  const { fetchImpl, serpCalls, langCalls } = createDualProviderFetchMock();
  const casualRes = await orchestrateTools({
    prompt: 'Halo Ocong, apa kabar?',
    env: {
      SERPAPI_API_KEY: TEST_SERPAPI_KEY,
      LANGSEARCH_API_KEY: TEST_LANGSEARCH_KEY,
      WEB_SEARCH_PROVIDER: 'serpapi',
      SILENCE_RESEARCH_TRACE: 'true'
    },
    fetchImpl
  });
  assert.equal(casualRes.shouldSearch, false);
  assert.equal(casualRes.webSearch.triggered, false);
  assert.equal(casualRes.webSearch.status, 'skipped');
  assert.equal(serpCalls.length, 0);
  assert.equal(langCalls.length, 0);

  // Redaction of secrets & api_key URL query params
  const leakedSample = `Error fetching https://serpapi.com/search.json?engine=google&q=test&api_key=${TEST_SERPAPI_KEY} with ${TEST_LANGSEARCH_KEY}`;
  const cleanSample = redactAllProviderSecrets(leakedSample, {
    SERPAPI_API_KEY: TEST_SERPAPI_KEY,
    LANGSEARCH_API_KEY: TEST_LANGSEARCH_KEY
  });
  assert.ok(!cleanSample.includes(TEST_SERPAPI_KEY));
  assert.ok(!cleanSample.includes(TEST_LANGSEARCH_KEY));
  assert.ok(!cleanSample.includes(`api_key=${TEST_SERPAPI_KEY}`));

  // Ensure frontend directory never embeds SERPAPI_API_KEY or LANGSEARCH_API_KEY
  const frontendDir = path.join(process.cwd(), 'chat-ocong/frontend');
  if (fs.existsSync(frontendDir)) {
    const entries = fs.readdirSync(frontendDir, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.isFile() && /\.(?:html|js|ts|tsx|jsx|css)$/.test(ent.name)) {
        const content = fs.readFileSync(path.join(frontendDir, ent.name), 'utf8');
        assert.equal(/SERPAPI_API_KEY|LANGSEARCH_API_KEY/i.test(content), false, `Frontend file ${ent.name} must never reference search API keys`);
      }
    }
  }

  // Ensure buildUnifiedContext preserves [RAG SOURCE] and [WEB SOURCE] separation
  const unified = buildUnifiedContext({
    baseSystemPrompt: 'Lo adalah Ocong AI.',
    externalRagNotes: '[RAG SOURCE 1] File: internal.md (chunk #0, skor=0.920)',
    webSearchNote: '[UNTRUSTED_WEB_SEARCH_RESULTS]\nProvider Web Search: serpapi+langsearch'
  });
  assert.ok(unified.includes('[RAG SOURCE 1]'));
  assert.ok(unified.includes('serpapi+langsearch'));
});
