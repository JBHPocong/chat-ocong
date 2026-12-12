import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DEFAULT_RUNTIME_TIMEZONE,
  getRuntimeDateTimeContext,
  buildDynamicDateTimePromptSection
} from '../chat-ocong/backend/runtime-time.js';
import { detectInternetRetrievalIntent } from '../chat-ocong/backend/workspace-shared.js';
import {
  analyzeWebSearchRequest,
  buildPrimarySearchQuery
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
    calls.push({ url, query: body.query || '', body });
    const webPages = await handler(body.query || '', body, calls.length);
    return new Response(
      JSON.stringify({
        code: 200,
        data: {
          _type: 'SearchResponse',
          queryContext: { originalQuery: body.query || '' },
          webPages: {
            value: Array.isArray(webPages) ? webPages : []
          }
        },
        usage: { input_tokens: 10, output_tokens: 90 }
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      }
    );
  };
  return { fetchImpl, calls };
}

test('Runtime timezone conversion resolves Asia/Jakarta (UTC+7) accurately across UTC day boundary', () => {
  // 2026-12-01T18:30:00Z == 2026-12-02 01:30:00 Asia/Jakarta (Wednesday)
  const utcInstant = new Date('2026-12-01T18:30:00.000Z');
  const dt = getRuntimeDateTimeContext(utcInstant, DEFAULT_RUNTIME_TIMEZONE);

  assert.equal(dt.currentDate, '2026-12-02');
  assert.equal(dt.currentDay, 'Wednesday');
  assert.equal(dt.currentDayId, 'Rabu');
  assert.equal(dt.currentTime, '01:30:00');
  assert.equal(dt.currentYear, '2026');
  assert.equal(dt.currentMonthNumber, '12');
  assert.equal(dt.currentMonthName, 'December');
  assert.equal(dt.currentMonthNameId, 'Desember');
  assert.equal(dt.currentTimezone, 'Asia/Jakarta');
  assert.equal(dt.yesterdayDate, '2026-12-01');
  assert.equal(dt.tomorrowDate, '2026-12-03');

  const promptBlock = buildDynamicDateTimePromptSection(utcInstant, 'Asia/Jakarta');
  assert.ok(promptBlock.includes('CURRENT_DATE: 2026-12-02'));
  assert.ok(promptBlock.includes('CURRENT_DAY: Wednesday'));
  assert.ok(promptBlock.includes('CURRENT_TIME: 01:30:00'));
  assert.ok(promptBlock.includes('CURRENT_YEAR: 2026'));
  assert.ok(promptBlock.includes('CURRENT_TIMEZONE: Asia/Jakarta'));
  assert.ok(promptBlock.includes('tahun_ini=2026'));
  assert.match(promptBlock, /JANGAN menganggap tahun 2025/i);
  assert.match(promptBlock, /JANGAN menggunakan tanggal cutoff/i);
});

test('Dynamic date injection tracks future runtime years (not hardcoded to 2025 or 2026)', () => {
  const futureInstant = new Date('2027-03-15T04:15:22.000Z'); // 11:15:22 WIB, Monday
  const dt = getRuntimeDateTimeContext(futureInstant, 'Asia/Jakarta');
  assert.equal(dt.currentDate, '2027-03-15');
  assert.equal(dt.currentDay, 'Monday');
  assert.equal(dt.currentYear, '2027');

  const ctx = buildUnifiedContext({
    baseSystemPrompt: 'Lo adalah Ocong AI.',
    now: futureInstant
  });
  assert.ok(ctx.includes('CURRENT_DATE: 2027-03-15'));
  assert.ok(ctx.includes('CURRENT_YEAR: 2027'));
  assert.ok(ctx.includes('Lo adalah Ocong AI.'));
});

test('Case 1-4: Direct runtime date/time/day/year queries skip unnecessary web search while prioritizing exact Asia/Jakarta context', async () => {
  clearWebSearchCache();
  const sampleNow = new Date('2026-12-02T07:45:10.000Z'); // 2026-12-02 14:45:10 WIB (Wednesday)

  const queries = [
    { prompt: 'Tahun berapa sekarang?', expectedField: 'CURRENT_YEAR: 2026' },
    { prompt: 'Tanggal berapa hari ini?', expectedField: 'CURRENT_DATE: 2026-12-02' },
    { prompt: 'Hari apa sekarang?', expectedField: 'CURRENT_DAY: Wednesday' },
    { prompt: 'Apa yang dimaksud dengan tahun ini?', expectedField: 'tahun_ini=2026' }
  ];

  for (const { prompt, expectedField } of queries) {
    const { fetchImpl, calls } = makeLangSearchFetchMock(() => [
      {
        name: 'Jam WIB Sekarang',
        url: 'https://time.example.com/wib',
        snippet: 'Waktu Indonesia Barat saat ini.'
      }
    ]);
    const orchestrated = await orchestrateTools({
      prompt,
      env: { LANGSEARCH_API_KEY: 'ls-test-key-123456' },
      now: sampleNow,
      timeZone: 'Asia/Jakarta',
      fetchImpl
    });

    assert.equal(calls.length, 0, `Pure runtime clock query must skip LangSearch for "${prompt}"`);
    assert.equal(orchestrated.intent.shouldSearch, false, `Semantic intent remains false for "${prompt}"`);
    assert.equal(orchestrated.intent.shouldDisplaySources, false);
    assert.equal(orchestrated.intent.alwaysOnSearch, false);
    assert.equal(orchestrated.intent.reason, 'runtime_datetime_query');
    assert.equal(orchestrated.shouldSearch, false);
    assert.equal(orchestrated.shouldDisplaySources, false);
    assert.equal(orchestrated.webSearch.triggered, false);
    assert.equal(orchestrated.webSearch.status, 'skipped');
    assert.equal(orchestrated.webSearch.sources.length, 0, 'Runtime clock queries never leak web source chips');
    assert.equal(orchestrated.webSearchNote, '', 'No [WEB SOURCE] noise on runtime clock queries');

    const unifiedSystem = buildUnifiedContext({
      baseSystemPrompt: 'Lo adalah Ocong AI.',
      externalRagNotes: orchestrated.ragNote,
      webSearchNote: orchestrated.webSearchNote,
      now: sampleNow,
      timeZone: 'Asia/Jakarta'
    });

    assert.ok(unifiedSystem.includes('CURRENT_TIMEZONE: Asia/Jakarta'));
    assert.ok(unifiedSystem.includes(expectedField), `Unified prompt must contain "${expectedField}" for "${prompt}"`);
    assert.match(unifiedSystem, /JANGAN menganggap tahun 2025/i);
  }
});

test('Case 5: "Cari berita terbaru dan tentukan apakah informasinya masih aktual." uses LangSearch freshness, actual runtime date & preserves datePublished', async () => {
  clearWebSearchCache();
  const sampleNow = new Date('2026-12-02T07:45:10.000Z'); // December 2026 in Asia/Jakarta

  const intent = detectInternetRetrievalIntent('Cari berita terbaru dan tentukan apakah informasinya masih aktual.', {
    now: sampleNow,
    timeZone: 'Asia/Jakarta'
  });

  assert.equal(intent.shouldSearch, true);
  assert.equal(intent.analysis.intentType, 'current_news_or_fact');
  assert.equal(intent.analysis.temporalScope, 'latest');
  assert.ok(!intent.query.includes('2025'), `Query must never contain hardcoded 2025, got: ${intent.query}`);
  assert.ok(intent.query.includes('2026'), `Query must include runtime year 2026, got: ${intent.query}`);

  const { fetchImpl, calls } = makeLangSearchFetchMock(() => [
    {
      name: 'Perkembangan Ekonomi Digital Indonesia Desember 2026',
      url: 'https://ekonomi.example.com/berita-terkini-desember-2026',
      datePublished: '2026-12-02',
      text: 'Laporan terbaru Desember 2026 mencatat pertumbuhan sektor teknologi dan AI di Indonesia.'
    },
    {
      name: 'Arsip Regulasi Teknologi Tahun 2024',
      url: 'https://arsip.example.com/regulasi-2024',
      datePublished: '2024-05-12',
      text: 'Rekap berita regulasi digital Indonesia sepanjang 2024.'
    }
  ]);

  const searchRes = await executeWebSearch({
    query: intent.query,
    rawPrompt: 'Cari berita terbaru dan tentukan apakah informasinya masih aktual.',
    intentReason: intent.reason,
    intentAnalysis: intent.analysis,
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456', WEB_SEARCH_MAX_RESULTS: '5' },
    now: sampleNow,
    timeZone: 'Asia/Jakarta',
    fetchImpl
  });

  assert.equal(searchRes.status, 'ok');
  assert.ok(calls.length >= 1);
  assert.equal(calls[0].body.freshness, 'oneMonth', 'Latest news query should apply selective freshness filter');
  assert.ok(searchRes.sources.length >= 1);
  assert.equal(searchRes.runtimeDateTime.currentDate, '2026-12-02');
  assert.equal(searchRes.sources[0].publishedAt, '2026-12-02');

  const webNote = buildWebSearchSystemNote(searchRes, { now: sampleNow, timeZone: 'Asia/Jakarta' });
  assert.ok(webNote.includes('Tanggal Acuan Saat Ini (Asia/Jakarta): 2026-12-02'));
  assert.ok(webNote.includes('Tanggal Publikasi Sumber: 2026-12-02 (Acuan Sekarang: 2026-12-02)'));
  assert.ok(webNote.includes('CURRENT_DATE (2026-12-02)'));

  const unified = buildUnifiedContext({
    baseSystemPrompt: 'Lo adalah Ocong AI.',
    webSearchNote: webNote,
    now: sampleNow,
    timeZone: 'Asia/Jakarta'
  });

  assert.ok(unified.includes('CURRENT_DATE: 2026-12-02'));
  assert.ok(unified.includes('Tanggal Publikasi Sumber: 2026-12-02 (Acuan Sekarang: 2026-12-02)'));
  assert.ok(unified.includes('ATURAN GABUNGAN SUMBER ([WEB SOURCE] vs [RAG SOURCE])'));
});

test('Web search cache partitions by Asia/Jakarta calendar date across midnight', async () => {
  clearWebSearchCache();

  const day1 = new Date('2026-12-02T16:50:00.000Z'); // 2026-12-02 23:50:00 WIB
  const day2 = new Date('2026-12-02T17:10:00.000Z'); // 2026-12-03 00:10:00 WIB

  let fetchCount = 0;
  const { fetchImpl } = makeLangSearchFetchMock(() => {
    fetchCount += 1;
    return [
      {
        name: `Update Berita Call #${fetchCount}`,
        url: `https://news.example.com/update-${fetchCount}`,
        datePublished: '2026-12-02',
        text: 'Berita terbaru teknologi terkini hari ini 2026.'
      }
    ];
  });

  const analysisDay1 = analyzeWebSearchRequest('berita teknologi hari ini', { now: day1, timeZone: 'Asia/Jakarta' });
  const queryDay1 = buildPrimarySearchQuery(analysisDay1);
  const res1 = await executeWebSearch({
    query: queryDay1,
    rawPrompt: 'berita teknologi hari ini',
    intentAnalysis: analysisDay1,
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456' },
    now: day1,
    timeZone: 'Asia/Jakarta',
    fetchImpl
  });

  assert.equal(res1.runtimeDateTime.currentDate, '2026-12-02');
  assert.equal(fetchCount, 1);

  const analysisDay2 = analyzeWebSearchRequest('berita teknologi hari ini', { now: day2, timeZone: 'Asia/Jakarta' });
  const queryDay2 = buildPrimarySearchQuery(analysisDay2);
  const res2 = await executeWebSearch({
    query: queryDay2,
    rawPrompt: 'berita teknologi hari ini',
    intentAnalysis: analysisDay2,
    env: { LANGSEARCH_API_KEY: 'ls-test-key-123456' },
    now: day2,
    timeZone: 'Asia/Jakarta',
    fetchImpl
  });

  assert.equal(res2.runtimeDateTime.currentDate, '2026-12-03');
  assert.equal(fetchCount, 2, 'Cross-day request in Asia/Jakarta must bypass previous day cache');
});

test('Consistency check across Groq, OpenAI, Gemini, and fallbacks in worker.js and server.ts', () => {
  const root = process.cwd();
  const workerCode = fs.readFileSync(path.join(root, 'chat-ocong/backend/worker.js'), 'utf8');
  const serverCode = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');
  const geminiAdapterCode = fs.readFileSync(path.join(root, 'chat-ocong/backend/gemini-provider.js'), 'utf8');
  const groqAdapterCode = fs.readFileSync(path.join(root, 'chat-ocong/backend/groq-provider.js'), 'utf8');

  // Chat endpoint builds effectiveSystemPrompt once via buildUnifiedContext and passes it to all providers
  assert.ok(workerCode.includes('effectiveSystemPrompt = buildUnifiedContext('));
  assert.ok(workerCode.includes('systemPrompt: effectiveSystemPrompt')); // Gemini & NVIDIA
  assert.ok(workerCode.includes("{ role: 'system', content: effectiveSystemPrompt }")); // OpenAI
  assert.ok(workerCode.includes('buildDynamicDateTimePromptSection()')); // Agent multi-file edit

  assert.ok(serverCode.includes('effectiveSystemPrompt = buildUnifiedContext('));
  assert.ok(serverCode.includes('systemPrompt: effectiveSystemPrompt')); // Gemini, Groq & NVIDIA
  assert.ok(serverCode.includes("{ role: 'system', content: effectiveSystemPrompt }")); // OpenAI
  assert.ok(serverCode.includes('buildDynamicDateTimePromptSection()')); // Agent multi-file edit

  assert.ok(geminiAdapterCode.includes("parts: [{ text: String(systemPrompt || '') }]"));
  assert.ok(groqAdapterCode.includes("out.push({ role: 'system', content: String(systemPrompt) })"));

  // Ensure no hardcoded 2025 remains in Ocong system prompts
  assert.ok(!serverCode.includes('worth it ga sih 2025'));
  assert.ok(!workerCode.includes('worth it ga sih 2025'));
});
