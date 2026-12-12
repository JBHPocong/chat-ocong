import test from 'node:test';
import assert from 'node:assert/strict';

import { detectInternetRetrievalIntent } from '../chat-ocong/backend/workspace-shared.js';
import {
  analyzeWebSearchRequest,
  parseTelegramSourceInfo,
  buildAdaptiveExpansionQueries,
  scoreAndValidateWebSearchSource
} from '../chat-ocong/backend/web-search-relevance.js';
import {
  executeWebSearch,
  clearWebSearchCache
} from '../chat-ocong/backend/web-search.js';
import {
  buildWebSearchSystemNote,
  buildUnifiedContext
} from '../chat-ocong/backend/context-builder.js';
import { orchestrateTools } from '../chat-ocong/backend/tool-registry.js';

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
      usage: result?.usage || { input_tokens: 12, output_tokens: 140 }
    };
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  return { fetchImpl, calls };
}

test('Case A: MayatSilicon developer & Telegram query uses LangSearch, filters out Kaspersky/scam/Pavel Durov, and refines selectively', async () => {
  clearWebSearchCache();

  const intent = detectInternetRetrievalIntent('Siapa developer MayatSilicon Kernel?');
  assert.equal(intent.shouldSearch, true);
  assert.notEqual(intent.query.toLowerCase(), 'siapa developer mayatsilicon kernel?');
  assert.ok(intent.query.includes('MayatSilicon Kernel'));

  const tgIntent = detectInternetRetrievalIntent('Siapa itu MayatSilicon di Telegram?');
  assert.equal(tgIntent.shouldSearch, true);
  assert.ok(tgIntent.query.includes('MayatSilicon'));
  assert.ok(!tgIntent.query.startsWith('"MayatSilicon"'), 'Stage A primary query must be clean unquoted');
  assert.ok(!/^siapa itu/i.test(tgIntent.query));

  const { fetchImpl, calls } = makeLangSearchFetchMock((q) => {
    if (/github/i.test(q)) {
      return {
        webPages: [
          {
            name: 'GitHub - devhandle/kernel_xiaomi_tissot: MayatSilicon Kernel',
            url: 'https://github.com/devhandle/kernel_xiaomi_tissot',
            text: 'MayatSilicon Kernel for Xiaomi Mi A1 (tissot) maintained by devhandle.',
            snippet: 'MayatSilicon Kernel for Xiaomi Mi A1 (tissot) maintained by devhandle.'
          }
        ]
      };
    }
    if (q.startsWith('site:t.me')) {
      return {
        webPages: [
          {
            name: 'Mi A1 (Tissot) Updates - Telegram',
            url: 'https://t.me/s/tissot_sprout/9876',
            text: 'MayatSilicon Kernel r5 for Xiaomi Mi A1 (tissot) released by @devhandle.',
            datePublished: '2026-11-20'
          }
        ]
      };
    }
    return {
      summary: 'Pavel Durov is the founder of Telegram Messenger.',
      webPages: [
        {
          name: 'Beware of Telegram scams | Kaspersky',
          url: 'https://www.kaspersky.com/blog/telegram-scams',
          snippet: 'How scammers target Telegram users and steal accounts.'
        },
        {
          name: 'Jual Akun Telegram Murah Terpercaya',
          url: 'https://jualakun.example.com/telegram',
          snippet: 'Beli akun Telegram murah dan cepat.'
        },
        {
          name: 'Pavel Durov - Wikipedia',
          url: 'https://en.wikipedia.org/wiki/Pavel_Durov',
          snippet: 'Pavel Valeryevich Durov is the Russian-born entrepreneur who founded Telegram.'
        },
        {
          name: 'Mi A1 (Tissot) Updates - Telegram',
          url: 'https://t.me/s/tissot_sprout/1234',
          text: 'MayatSilicon Kernel for Xiaomi Mi A1 (tissot) update changelog & download.'
        }
      ]
    };
  });

  const res = await executeWebSearch({
    query: intent.query,
    rawPrompt: 'Siapa developer MayatSilicon Kernel?',
    intentReason: intent.reason,
    intentAnalysis: intent.analysis,
    env: { WEB_SEARCH_PROVIDER: 'langsearch', LANGSEARCH_API_KEY: 'ls-test-key-123456', WEB_SEARCH_MAX_RESULTS: '5' },
    fetchImpl
  });

  assert.equal(res.status, 'ok');
  assert.equal(res.provider, 'langsearch');
  assert.ok(calls.length >= 2 && calls.length <= 3, `Expected bounded refinement queries, got ${calls.length}`);
  assert.equal(calls[0].url, 'https://api.langsearch.com/v1/web-search');
  assert.equal(calls[0].headers.Authorization, 'Bearer ls-test-key-123456');
  assert.equal(calls[0].body.contents?.text?.max_characters, 2000);
  assert.equal(calls[0].body.freshness, undefined, 'Evergreen developer lookup must not set blind date filter');
  assert.ok(res.usage && res.usage.totalTokens > 0);
  assert.ok(res.sources.length >= 2);
  assert.equal(res.groundedSummary, '', 'Irrelevant Pavel Durov summary must be stripped');

  const urls = res.sources.map((s) => s.url);
  assert.ok(urls.some((u) => u.includes('t.me/s/tissot_sprout')), 'Must retain Mi A1 Tissot Telegram channel');
  assert.ok(urls.some((u) => u.includes('github.com/devhandle/kernel_xiaomi_tissot')), 'Must retain MayatSilicon GitHub repo');
  assert.ok(!urls.some((u) => u.includes('kaspersky.com')), 'Must reject Kaspersky');
  assert.ok(!urls.some((u) => u.includes('Pavel_Durov')), 'Must reject Pavel Durov Wikipedia');
  assert.ok(!urls.some((u) => u.includes('jualakun')), 'Must reject account-selling spam');
  assert.ok(res.filteredOutCount >= 3);

  const note = buildWebSearchSystemNote(res);
  assert.ok(note.includes('Provider Web Search: langsearch'));
  assert.ok(note.includes('[WEB SOURCE 1]'));
  assert.ok(note.includes('Skor Relevansi:'));
  assert.ok(note.includes('Bukti Pendukung:'));
  assert.ok(!note.includes('kaspersky.com'));
  assert.ok(!note.includes('Pavel Durov'));
});

test('Case A2: Release post alone does NOT claim developer identity attribution', () => {
  const analysis = analyzeWebSearchRequest('Siapa developer MayatSilicon Kernel?');
  const evalRelease = scoreAndValidateWebSearchSource(
    {
      title: 'Mi A1 (Tissot) Updates - Telegram',
      url: 'https://t.me/s/tissot_sprout/1234',
      domain: 't.me',
      snippet: 'MayatSilicon Kernel v4.9 update for Xiaomi Mi A1 (tissot) now available.'
    },
    analysis
  );
  assert.equal(evalRelease.valid, true);
  assert.equal(evalRelease.supportingEvidence.provesDeveloperIdentity, false);
  assert.match(evalRelease.supportingEvidence.summary, /belum membuktikan identitas developer/i);
});

test('Case B: GitHub repository search prioritizes MayatSilicon repos and rejects keyword-only lookalikes', async () => {
  clearWebSearchCache();

  const intent = detectInternetRetrievalIntent('Cari repository GitHub MayatSilicon');
  assert.equal(intent.shouldSearch, true);
  assert.ok(intent.query.includes('MayatSilicon'));
  assert.ok(intent.query.includes('GitHub'));

  const { fetchImpl } = makeLangSearchFetchMock(() => ({
    webPages: [
      {
        name: 'GitHub - randomuser/silicon-telegram-bot',
        url: 'https://github.com/randomuser/silicon-telegram-bot',
        snippet: 'A Telegram bot written for silicon kernel alerts.'
      },
      {
        name: 'GitHub - dev/MayatSilicon-Kernel: Custom kernel source for tissot',
        url: 'https://github.com/dev/MayatSilicon-Kernel',
        text: 'Official MayatSilicon Kernel source repository for Xiaomi Mi A1.'
      }
    ]
  }));

  const res = await executeWebSearch({
    query: intent.query,
    rawPrompt: 'Cari repository GitHub MayatSilicon',
    intentReason: intent.reason,
    intentAnalysis: intent.analysis,
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456' },
    fetchImpl
  });

  assert.equal(res.status, 'ok');
  assert.equal(res.sources.length, 1);
  assert.equal(res.sources[0].url, 'https://github.com/dev/MayatSilicon-Kernel');
  assert.equal(res.sources[0].supportingEvidence.evidenceType, 'repository');
});

test('Case C: "Apa itu Telegram?" returns Telegram app sources without MayatSilicon bias; CS concepts generate clean docs queries', async () => {
  clearWebSearchCache();

  const csConcept = detectInternetRetrievalIntent('Apa itu closure di JavaScript?');
  assert.equal(csConcept.shouldSearch, false);
  assert.equal(csConcept.shouldDisplaySources, false);
  assert.equal(csConcept.alwaysOnSearch, false);
  assert.equal(csConcept.intentCategory, 'general_knowledge');
  assert.equal(csConcept.reason, 'general_knowledge');
  assert.equal(csConcept.query, '');

  const intent = detectInternetRetrievalIntent('Apa itu Telegram?');
  assert.equal(intent.shouldSearch, true);
  assert.equal(intent.shouldDisplaySources, true);
  assert.equal(intent.analysis.hasDistinguishingEntity, false);
  assert.equal(intent.analysis.targetIsPlatformEntity, true);

  const { fetchImpl, calls } = makeLangSearchFetchMock(() => ({
    webPages: [
      {
        name: 'Telegram Messenger',
        url: 'https://telegram.org/',
        text: 'Telegram is a cloud-based mobile and desktop messaging app with a focus on security and speed.'
      },
      {
        name: 'Telegram (perangkat lunak) - Wikipedia',
        url: 'https://id.wikipedia.org/wiki/Telegram_(perangkat_lunak)',
        text: 'Telegram adalah sebuah aplikasi layanan pengirim pesan instan multiplatform berbasis awan.'
      }
    ]
  }));

  const res = await executeWebSearch({
    query: intent.query,
    rawPrompt: 'Apa itu Telegram?',
    intentReason: intent.reason,
    intentAnalysis: intent.analysis,
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456' },
    fetchImpl
  });

  assert.equal(calls.length, 1, 'High-confidence general definition should not trigger extra refinement calls');
  assert.equal(res.status, 'ok');
  assert.equal(res.sources.length, 2);
  assert.ok(res.sources[0].relevanceScore >= 0.7);
});

test('Case D: Version query prioritizes MayatSilicon Kernel updates and excludes generic Telegram updates', async () => {
  clearWebSearchCache();

  const intent = detectInternetRetrievalIntent('Apa versi terbaru MayatSilicon Kernel?');
  assert.equal(intent.shouldSearch, true);
  assert.equal(intent.analysis.intentType, 'version_or_release');

  const { fetchImpl } = makeLangSearchFetchMock(() => ({
    webPages: [
      {
        name: 'Telegram 11.5 update brings new mini app features',
        url: 'https://telegram.org/blog/mini-apps-2',
        snippet: 'Latest Telegram version 11.5 update changelog and release notes.'
      },
      {
        name: 'Mi A1 (Tissot) Updates',
        url: 'https://t.me/s/tissot_sprout/2450',
        text: 'MayatSilicon Kernel v4.9.337 release changelog and latest update for tissot.',
        datePublished: '2026-11-30'
      }
    ]
  }));

  const res = await executeWebSearch({
    query: intent.query,
    rawPrompt: 'Apa versi terbaru MayatSilicon Kernel?',
    intentReason: intent.reason,
    intentAnalysis: intent.analysis,
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456' },
    fetchImpl
  });

  assert.equal(res.status, 'ok');
  assert.equal(res.sources.length, 1);
  assert.equal(res.sources[0].url, 'https://t.me/s/tissot_sprout/2450');
  assert.equal(res.sources[0].supportingEvidence.hasVersionNumber, true);
  assert.equal(res.sources[0].publishedAt, '2026-11-30');
});

test('Case E: "Halo Ocong" skips Web Search completely and emits zero sources/citations', async () => {
  clearWebSearchCache();
  const { fetchImpl, calls } = makeLangSearchFetchMock(() => ({
    webPages: [
      {
        name: 'General AI Developer News',
        url: 'https://example.com/ai-dev',
        snippet: 'Overview of AI coding assistants.'
      }
    ]
  }));

  const result = await orchestrateTools({
    prompt: 'Halo Ocong',
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456' },
    fetchImpl
  });

  assert.equal(calls.length, 0, 'Casual greeting must never execute Web Search');
  assert.equal(result.intent.shouldSearch, false);
  assert.equal(result.intent.shouldDisplaySources, false);
  assert.equal(result.intent.alwaysOnSearch, false);
  assert.equal(result.intent.intentCategory, 'casual_conversation');
  assert.equal(result.shouldSearch, false);
  assert.equal(result.shouldDisplaySources, false);
  assert.equal(result.webSearch.triggered, false);
  assert.equal(result.webSearch.status, 'skipped');
  assert.equal(result.webSearch.sources.length, 0);
  assert.equal(result.webSearchNote, '', 'No [STATUS_WEB_SEARCH] or [WEB SOURCE] noise for greeting');
});

test('Case F: General coding/conceptual prompts skip Web Search while explicit docs search calls LangSearch and retains official docs', async () => {
  clearWebSearchCache();
  const { fetchImpl: phpFetch, calls: phpCalls } = makeLangSearchFetchMock(() => ({
    webPages: [
      {
        name: 'PHP: password_hash - Manual',
        url: 'https://www.php.net/manual/en/function.password-hash.php',
        text: 'PHP official documentation for password hashing and login authentication security.'
      },
      {
        name: 'PHP: Sessions - Manual',
        url: 'https://www.php.net/manual/en/book.session.php',
        text: 'Official PHP session documentation for login state management.'
      }
    ]
  }));

  const generalPhpResult = await orchestrateTools({
    prompt: 'Bantu gw bikin kode PHP untuk login.',
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456', WEB_SEARCH_TEXT_MAX_CHARS: '3000' },
    fetchImpl: phpFetch
  });

  assert.equal(phpCalls.length, 0);
  assert.equal(generalPhpResult.shouldSearch, false);
  assert.equal(generalPhpResult.shouldDisplaySources, false);
  assert.equal(generalPhpResult.webSearch.status, 'skipped');

  const explicitPhpResult = await orchestrateTools({
    prompt: 'Cari dokumentasi PHP untuk login authentication terbaru.',
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456', WEB_SEARCH_TEXT_MAX_CHARS: '3000' },
    fetchImpl: phpFetch
  });

  assert.equal(phpCalls.length, 1);
  assert.equal(phpCalls[0].body.contents?.text?.max_characters, 3000);
  assert.match(phpCalls[0].query, /PHP/i);
  assert.equal(explicitPhpResult.shouldSearch, true);
  assert.equal(explicitPhpResult.shouldDisplaySources, true);
  assert.equal(explicitPhpResult.webSearch.status, 'ok');
  assert.equal(explicitPhpResult.webSearch.sources.length, 2);

  clearWebSearchCache();
  const { fetchImpl: linuxFetch, calls: linuxCalls } = makeLangSearchFetchMock(() => ({
    webPages: [
      {
        name: 'The Linux Kernel documentation',
        url: 'https://docs.kernel.org/',
        text: 'Linux kernel architecture overview and official subsystem documentation.'
      },
      {
        name: 'Linux kernel - Wikipedia',
        url: 'https://en.wikipedia.org/wiki/Linux_kernel',
        text: 'The Linux kernel is a free and open-source monolithic Unix-like operating system kernel.'
      }
    ]
  }));

  const generalLinuxResult = await orchestrateTools({
    prompt: 'Apa itu kernel Linux?',
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456' },
    fetchImpl: linuxFetch
  });
  assert.equal(linuxCalls.length, 0);
  assert.equal(generalLinuxResult.shouldSearch, false);
  assert.equal(generalLinuxResult.shouldDisplaySources, false);

  const explicitLinuxResult = await orchestrateTools({
    prompt: 'Cari dokumentasi resmi kernel Linux',
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456' },
    fetchImpl: linuxFetch
  });
  assert.equal(linuxCalls.length, 1);
  assert.match(linuxCalls[0].query, /Linux/i);
  assert.equal(explicitLinuxResult.shouldDisplaySources, true);
  assert.equal(explicitLinuxResult.webSearch.status, 'ok');
  assert.equal(explicitLinuxResult.webSearch.sources.length, 2);
});

test('Case G: LangSearch validation handles invalid API key, quota exhaustion, HTTP 200 error code, empty results, and Serper removal', async () => {
  clearWebSearchCache();

  // 1. Legacy Serper provider must be unsupported (never called)
  let calledAny = false;
  const legacyRes = await executeWebSearch({
    query: 'MayatSilicon',
    rawPrompt: 'Siapa developer MayatSilicon?',
    env: { WEB_SEARCH_PROVIDER: 'serper', LANGSEARCH_API_KEY: 'ls-test-key-123456' },
    fetchImpl: async () => {
      calledAny = true;
      return new Response('{}', { status: 200 });
    }
  });
  assert.equal(calledAny, false, 'Removed Serper provider must never execute HTTP requests');
  assert.equal(legacyRes.status, 'failed');
  assert.equal(legacyRes.errorCode, 'unsupported_provider');

  // 2. HTTP 401 Invalid API key (no retry)
  clearWebSearchCache();
  const { fetchImpl: authFailFetch, calls: authFailCalls } = makeLangSearchFetchMock(() => ({
    httpStatus: 401,
    payload: { code: 401, message: 'Invalid API key', log_id: 'log-401' }
  }));
  const authRes = await executeWebSearch({
    query: 'MayatSilicon',
    rawPrompt: 'Siapa developer MayatSilicon?',
    env: { LANGSEARCH_API_KEY: 'bad-key-123456' },
    fetchImpl: authFailFetch
  });
  assert.equal(authRes.status, 'failed');
  assert.equal(authRes.errorCode, 'invalid_api_key');
  assert.equal(authFailCalls.length, 1, 'Invalid API key must not retry');

  // 3. HTTP 429 Daily Quota Exceeded (no retry)
  clearWebSearchCache();
  const { fetchImpl: quotaFetch, calls: quotaCalls } = makeLangSearchFetchMock(() => ({
    httpStatus: 429,
    payload: { code: '429', message: 'Daily token allowance exceeded', log_id: 'log-429' }
  }));
  const quotaRes = await executeWebSearch({
    query: 'MayatSilicon',
    rawPrompt: 'Siapa developer MayatSilicon?',
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456' },
    fetchImpl: quotaFetch
  });
  assert.equal(quotaRes.status, 'failed');
  assert.equal(quotaRes.errorCode, 'quota_exceeded');
  assert.equal(quotaCalls.length, 1, 'Daily quota exhaustion must not retry');

  // 4. HTTP 200 with non-200 payload code MUST be rejected
  clearWebSearchCache();
  const { fetchImpl: softErrFetch } = makeLangSearchFetchMock(() => ({
    httpStatus: 200,
    payload: { code: 429, message: 'Rate or daily token allowance exceeded', data: null }
  }));
  const softErrRes = await executeWebSearch({
    query: 'MayatSilicon',
    rawPrompt: 'Siapa developer MayatSilicon?',
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456' },
    fetchImpl: softErrFetch
  });
  assert.equal(softErrRes.status, 'failed');
  assert.equal(softErrRes.errorCode, 'quota_exceeded');
});

test('Empty-after-filter state & [WEB SOURCE] vs [RAG SOURCE] isolation', async () => {
  clearWebSearchCache();

  const { fetchImpl } = makeLangSearchFetchMock(() => ({
    webPages: [
      {
        name: 'Telegram Security Tips - Kaspersky',
        url: 'https://www.kaspersky.com/blog/telegram-tips',
        snippet: 'Keep your Telegram account safe.'
      },
      {
        name: 'Pavel Durov Interview',
        url: 'https://news.example.com/pavel-durov',
        snippet: 'Telegram founder Pavel Durov discusses privacy.'
      }
    ]
  }));

  const res = await executeWebSearch({
    query: '"MayatSilicon"',
    rawPrompt: 'Siapa itu MayatSilicon di Telegram?',
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456' },
    fetchImpl
  });

  assert.equal(res.status, 'empty');
  assert.equal(res.sources.length, 0);
  assert.ok(res.filteredOutCount >= 2);

  const webNote = buildWebSearchSystemNote(res);
  assert.match(webNote, /\[STATUS_WEB_SEARCH: KOSONG\]/);
  assert.match(webNote, /NO_RELEVANT_RESULTS/);
  assert.match(webNote, /disaring keluar/i);
  assert.match(webNote, /DILARANG menyimpulkan secara mutlak/i);

  const unified = buildUnifiedContext({
    baseSystemPrompt: 'Lo adalah Ocong AI.',
    externalRagNotes: '[RAG SOURCE 1] File: spec.md (chunk #0, skor=0.900)',
    webSearchNote: webNote
  });
  assert.ok(unified.includes('[RAG SOURCE 1]'));
  assert.ok(unified.includes('[STATUS_WEB_SEARCH: KOSONG]'));
  assert.ok(unified.includes('ATURAN GABUNGAN SUMBER ([WEB SOURCE] vs [RAG SOURCE])'));
});

test('Case H: Bare niche queries & multi-word device phrases keep clean Stage A queries and run Stage B/C discovery', async () => {
  clearWebSearchCache();

  const bareInputs = [
    'mayatsilicon telegram',
    'MayatSilicon Kernel',
    'MayatSilicon Xiaomi Mi A1',
    'MayatSilicon GitHub'
  ];

  for (const input of bareInputs) {
    const intent = detectInternetRetrievalIntent(input);
    assert.equal(intent.shouldSearch, true, `Expected shouldSearch=true for bare lookup "${input}"`);
    assert.ok(!intent.query.includes('"MayatSilicon Xiaomi Mi"'), `Must never mangle device tokens in "${intent.query}"`);
  }

  const miA1Intent = detectInternetRetrievalIntent('MayatSilicon Xiaomi Mi A1');
  assert.equal(miA1Intent.query, 'MayatSilicon Xiaomi Mi A1');
  assert.ok(miA1Intent.analysis.specificEntities.includes('MayatSilicon'));
  assert.ok(!miA1Intent.analysis.specificEntities.includes('Mi'), 'Short model code Mi must stay context, not primary entity');
  assert.ok(!miA1Intent.analysis.specificEntities.includes('A1'), 'Short model code A1 must stay context, not primary entity');

  const stageB = buildAdaptiveExpansionQueries({
    analysis: miA1Intent.analysis,
    rawSources: [],
    acceptedSources: [],
    executedQueries: [miA1Intent.query],
    maxTotalQueries: 5,
    stage: 'B'
  });
  assert.ok(stageB.some((q) => /MayatSilicon tissot kernel/i.test(q)));
  assert.ok(stageB.some((q) => /MayatSilicon GitHub/i.test(q)));

  const tgLookupForStageB = detectInternetRetrievalIntent('mayatsilicon telegram');
  const stageBTg = buildAdaptiveExpansionQueries({
    analysis: tgLookupForStageB.analysis,
    rawSources: [],
    acceptedSources: [],
    executedQueries: [tgLookupForStageB.query],
    maxTotalQueries: 4,
    stage: 'B'
  });
  assert.ok(stageBTg.some((q) => /^@?mayatsilicon$/i.test(q)));

  const stageC = buildAdaptiveExpansionQueries({
    analysis: miA1Intent.analysis,
    rawSources: [],
    acceptedSources: [],
    executedQueries: [miA1Intent.query, ...stageB],
    maxTotalQueries: 6,
    stage: 'C'
  });
  assert.ok(stageC.some((q) => /site:t\.me/i.test(q) || /site:github\.com/i.test(q)));

  // Simulate Stage A + Stage B returning 0 hits, then Stage C discovering a GitHub repo and Telegram channel
  const { fetchImpl, calls } = makeLangSearchFetchMock((q) => {
    if (q.startsWith('site:t.me')) {
      return {
        webPages: [
          {
            name: 'MayatSilicon Channel',
            url: 'https://t.me/s/MayatSilicon/42',
            text: 'MayatSilicon Kernel builds for Xiaomi Mi A1 (tissot) maintained by @mayatsilicon.'
          }
        ]
      };
    }
    if (q.startsWith('site:github.com')) {
      return {
        webPages: [
          {
            name: 'GitHub - mayatsilicon/android_kernel_xiaomi_tissot',
            url: 'https://github.com/mayatsilicon/android_kernel_xiaomi_tissot',
            text: 'MayatSilicon Kernel source tree for tissot.'
          }
        ]
      };
    }
    return { webPages: [] };
  });

  const tgLookup = detectInternetRetrievalIntent('mayatsilicon telegram');
  const res = await executeWebSearch({
    query: tgLookup.query,
    rawPrompt: 'mayatsilicon telegram',
    intentReason: tgLookup.reason,
    intentAnalysis: tgLookup.analysis,
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456', WEB_SEARCH_MAX_QUERIES: '6' },
    fetchImpl
  });

  assert.equal(res.status, 'ok');
  assert.equal(res.detailedStatus, 'SUCCESS');
  assert.ok(calls.length >= 3 && calls.length <= 6);
  assert.ok(res.queries.some((q) => q.startsWith('site:t.me')));
  assert.ok(res.sources.some((s) => s.url.includes('t.me/s/MayatSilicon/42')));
  assert.equal(res.sources[0].verificationTier, 'primary');
  assert.equal(res.sources[0].contentDepth, 'page_text');
});

test('Case I: Telegram recognition, 3-tier verification & snippet-only honesty, niche blog scoring, and TIMEOUT/RATE_LIMITED/PARTIAL statuses', async () => {
  // 1. Telegram source recognition
  const tgChan = parseTelegramSourceInfo('https://t.me/s/MayatSilicon/12', 'MayatSilicon Updates', 'Channel for Mi A1');
  assert.equal(tgChan.isTelegramSource, true);
  assert.equal(tgChan.telegramType, 'channel');
  assert.equal(tgChan.handle, '@MayatSilicon');
  assert.equal(tgChan.isPublicChannelPreview, true);

  const tgBot = parseTelegramSourceInfo('https://t.me/ocong_helper_bot', 'Ocong Bot', 'Helper Telegram bot');
  assert.equal(tgBot.telegramType, 'bot');

  const tgGroup = parseTelegramSourceInfo('https://telegram.me/tissot_id', 'Tissot Indonesia', 'Grup Telegram diskusi Mi A1');
  assert.equal(tgGroup.isTelegramSource, true);
  assert.equal(tgGroup.telegramType, 'group');

  // 2. Snippet-only results MUST stay unverified and NEVER be called verified in prompt context
  clearWebSearchCache();
  const { fetchImpl: snippetFetch } = makeLangSearchFetchMock(() => ({
    webPages: [
      {
        name: 'Random Tech Blog mentioning MayatSilicon',
        url: 'https://nichetechblog.example.org/mayatsilicon-notes',
        snippet: 'MayatSilicon kernel discussion and notes for tissot.'
      }
    ]
  }));
  const snippetRes = await executeWebSearch({
    query: 'MayatSilicon Kernel',
    rawPrompt: 'MayatSilicon Kernel',
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456', WEB_SEARCH_MAX_QUERIES: '2' },
    fetchImpl: snippetFetch
  });
  assert.equal(snippetRes.status, 'ok', 'Niche blog mentioning target entity must clear 0.45');
  assert.equal(snippetRes.detailedStatus, 'PARTIAL');
  assert.equal(snippetRes.sources[0].verificationTier, 'unverified');
  assert.equal(snippetRes.sources[0].contentDepth, 'index_snippet_only');
  assert.equal(snippetRes.sources[0].verified, false);

  const snippetNote = buildWebSearchSystemNote(snippetRes);
  assert.match(snippetNote, /HANYA SNIPPET \/ BELUM TERVERIFIKASI/);
  assert.match(snippetNote, /Belum Terverifikasi/);
  assert.ok(!snippetNote.includes('hasil pencarian internet terverifikasi'));

  // 3. TIMEOUT status
  clearWebSearchCache();
  const timeoutRes = await executeWebSearch({
    query: 'MayatSilicon Kernel',
    rawPrompt: 'MayatSilicon Kernel',
    maxRetries: 0,
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456' },
    fetchImpl: async () => {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'AbortError';
      throw err;
    }
  });
  assert.equal(timeoutRes.status, 'failed');
  assert.equal(timeoutRes.detailedStatus, 'TIMEOUT');
  assert.match(buildWebSearchSystemNote(timeoutRes), /\[STATUS_WEB_SEARCH: TIMEOUT\]/);

  // 4. RATE_LIMITED status (non-quota 429)
  clearWebSearchCache();
  const { fetchImpl: rlFetch } = makeLangSearchFetchMock(() => ({
    httpStatus: 429,
    payload: { code: 429, message: 'Too many requests, RPS limit exceeded' }
  }));
  const rlRes = await executeWebSearch({
    query: 'MayatSilicon Kernel',
    rawPrompt: 'MayatSilicon Kernel',
    maxRetries: 0,
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456' },
    fetchImpl: rlFetch
  });
  assert.equal(rlRes.status, 'failed');
  assert.equal(rlRes.detailedStatus, 'RATE_LIMITED');
  assert.match(buildWebSearchSystemNote(rlRes), /\[STATUS_WEB_SEARCH: RATE_LIMITED\]/);
});
