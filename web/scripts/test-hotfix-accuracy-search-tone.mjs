import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  DEFAULT_RUNTIME_TIMEZONE,
  normalizeRuntimeTimeZone,
  getRuntimeDateTimeContext,
  buildDynamicDateTimePromptSection,
  buildUnifiedContext,
  buildWebSearchSystemNote
} from '../chat-ocong/backend/context-builder.js';
import {
  detectInternetRetrievalIntent
} from '../chat-ocong/backend/workspace-shared.js';
import {
  analyzeWebSearchRequest,
  buildPrimarySearchQuery
} from '../chat-ocong/backend/web-search-relevance.js';
import { orchestrateTools } from '../chat-ocong/backend/tool-registry.js';
import { parseGeminiErrorResponse } from '../chat-ocong/backend/gemini-provider.js';
import workerModule from '../chat-ocong/backend/worker.js';

const WORKER_ORIGIN = 'https://chatocong-api.local';
const WEBSITE_ORIGIN = 'https://chatocong.test';
const SCHEMA_SQL = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/backend/schema.sql'), 'utf8');

function createD1SqliteMock() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA_SQL);
  sqlite.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_uid ON users(google_uid) WHERE google_uid IS NOT NULL;');
  sqlite.exec('PRAGMA foreign_keys = ON;');

  return {
    sqlite,
    prepare(sql) {
      let boundParams = [];
      const stmtApi = {
        bind(...params) {
          boundParams = params;
          return stmtApi;
        },
        async first(colName) {
          const row = sqlite.prepare(sql).get(...boundParams);
          if (row === undefined) return null;
          return colName ? row[colName] : row;
        },
        async all() {
          const rows = sqlite.prepare(sql).all(...boundParams);
          return { results: Array.isArray(rows) ? rows : [] };
        },
        async run() {
          const info = sqlite.prepare(sql).run(...boundParams);
          return {
            success: true,
            meta: {
              last_row_id: Number(info.lastInsertRowid || 0),
              changes: Number(info.changes || 0)
            }
          };
        }
      };
      return stmtApi;
    },
    async batch() {
      return [];
    }
  };
}

function makeEnv(db, extra = {}) {
  return {
    DB: db,
    JWT_SECRET: 'test-hotfix-jwt-secret-9876543210abcdef',
    BYOK_ENCRYPTION_SECRET: 'test-hotfix-aes-secret-9876543210abcdef',
    NVIDIA_API_KEY: 'nvapi-test-hotfix-key',
    NVIDIA_MODEL_PRIMARY: 'moonshotai/kimi-k3.1-pro',
    NVIDIA_MODEL_FALLBACK: 'minimaxai/minimax-m3.1-flash',
    GROQ_API_KEY: 'gsk_test_hotfix_key',
    GEMINI_API_KEY: 'AIzaTestHotfixKey123456',
    SERPAPI_API_KEY: 'serpapi-test-hotfix-key',
    ALLOWED_ORIGIN: WEBSITE_ORIGIN,
    ...extra
  };
}

async function createAndAuthUser(db, env, { email, plan = 'free' }) {
  const password = 'Password123!';
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256');
  const passwordHash = `pbkdf2$100000$${salt.toString('base64url')}$${derived.toString('base64url')}`;
  db.sqlite.prepare(
    `INSERT INTO users (email, username, password_hash, plan, auth_provider) VALUES (?, ?, ?, ?, 'local')`
  ).run(email.toLowerCase(), email.split('@')[0], passwordHash, plan);

  const loginRes = await workerModule.fetch(
    new Request(`${WORKER_ORIGIN}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN },
      body: JSON.stringify({ email, password })
    }),
    env
  );
  const loginBody = await loginRes.json();
  assert.equal(loginRes.status, 200, `Login failed: ${JSON.stringify(loginBody)}`);
  return { userId: loginBody.user?.id, token: loginBody.token, user: loginBody.user };
}

function makeOpenAiSseResponse(text) {
  const chunks = [
    `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\n`,
    'data: [DONE]\n\n'
  ];
  return new Response(chunks.join(''), {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
  });
}

test('Hotfix A1: Dynamic runtime date/time & timezone normalization work safely with valid and invalid timeZones', () => {
  assert.equal(normalizeRuntimeTimeZone('Asia/Tokyo'), 'Asia/Tokyo');
  assert.equal(normalizeRuntimeTimeZone('America/New_York'), 'America/New_York');
  assert.equal(normalizeRuntimeTimeZone('Mars/Olympus'), DEFAULT_RUNTIME_TIMEZONE);
  assert.equal(normalizeRuntimeTimeZone(''), DEFAULT_RUNTIME_TIMEZONE);
  assert.equal(normalizeRuntimeTimeZone(null), DEFAULT_RUNTIME_TIMEZONE);

  const sample = new Date('2026-12-13T16:30:00.000Z');
  const tokyo = getRuntimeDateTimeContext(sample, 'Asia/Tokyo');
  assert.equal(tokyo.currentTimezone, 'Asia/Tokyo');
  assert.equal(tokyo.currentDate, '2026-12-14');

  const ny = getRuntimeDateTimeContext(sample, 'America/New_York');
  assert.equal(ny.currentTimezone, 'America/New_York');
  assert.equal(ny.currentDate, '2026-12-13');

  const invalidFallback = getRuntimeDateTimeContext(sample, 'Invalid/Zone_XYZ');
  assert.equal(invalidFallback.currentTimezone, DEFAULT_RUNTIME_TIMEZONE);
  assert.equal(invalidFallback.currentDate, '2026-12-13');

  const section = buildDynamicDateTimePromptSection(sample, 'Asia/Tokyo');
  assert.match(section, /Asia\/Tokyo/);
  assert.match(section, /2026-12-14/);
  assert.match(section, /JANGAN mengarang tanggal/i);
  assert.match(section, /tanggal publikasi sumber dengan CURRENT_DATE/i);
});

test('Hotfix A2: Automatic contextual web search detects all 7 indirect/informal examples + topic shifts and skips non-search queries', () => {
  const casesWithHistory = [
    {
      query: 'Emang model itu sudah rilis?',
      history: [{ role: 'user', content: 'Bagaimana kabar DeepSeek R2?' }],
      expectedEntity: 'DeepSeek R2'
    },
    {
      query: 'Sekarang versi terbarunya apa?',
      history: [{ role: 'user', content: 'Aku lagi pakai Node.js di server.' }],
      expectedEntity: 'Node.js'
    },
    {
      query: 'Kok punya gw beda?',
      history: [{ role: 'user', content: 'Di dokumen resmi Claude 4 Sonnet fiturnya katanya ada.' }],
      expectedEntity: 'Claude 4 Sonnet'
    },
    {
      query: 'Itu benchmark beneran?',
      history: [{ role: 'user', content: 'Ada postingan skor SWE-bench Qwen 3 tinggi banget.' }],
      expectedEntity: 'Qwen 3'
    },
    {
      query: 'Masih berlaku nggak?',
      history: [{ role: 'user', content: 'Kebijakan rate limit OpenAI API gratis sebelumnya gimana?' }],
      expectedEntity: 'OpenAI'
    },
    {
      query: 'Apa yang berubah dari versi sebelumnya?',
      history: [{ role: 'user', content: 'Lagi bahas Next.js 16 sekarang.' }],
      expectedEntity: 'Next.js 16'
    },
    {
      query: 'Katanya ada update baru, bener nggak?',
      history: [{ role: 'user', content: 'Pakai Kotlin 2.1 di Android.' }],
      expectedEntity: 'Kotlin 2.1'
    }
  ];

  for (const tc of casesWithHistory) {
    const intent = detectInternetRetrievalIntent(tc.query, { conversationHistory: tc.history });
    assert.equal(intent.shouldSearch, true, `Expected shouldSearch=true for "${tc.query}", got: ${JSON.stringify(intent)}`);
    assert.ok(
      intent.query.toLowerCase().includes(tc.expectedEntity.toLowerCase()),
      `Expected query "${intent.query}" to inherit entity "${tc.expectedEntity}" for "${tc.query}"`
    );
  }

  // Standalone versions (no history) also trigger
  const standalonePrompts = [
    'Emang model itu sudah rilis?',
    'Sekarang versi terbarunya apa?',
    'Kok punya gw beda?',
    'Itu benchmark beneran?',
    'Masih berlaku nggak?',
    'Apa yang berubah dari versi sebelumnya?',
    'Katanya ada update baru, bener nggak?',
    'ud rilis blm sih GPT-5.2?'
  ];
  for (const prompt of standalonePrompts) {
    const intent = detectInternetRetrievalIntent(prompt);
    assert.equal(intent.shouldSearch, true, `Expected standalone shouldSearch=true for "${prompt}", got: ${JSON.stringify(intent)}`);
  }

  // Multi-turn topic shift: must pick newest entity (Next.js 16), NOT stale earlier topic (Python 3.11)
  const shiftedHistory = [
    { role: 'user', content: 'Sebelumnya aku bahas Python 3.11.' },
    { role: 'assistant', content: 'Baik, ada yang mau ditanyakan soal Python 3.11?' },
    { role: 'user', content: 'Sekarang pindah ke Next.js 16 deh.' }
  ];
  const shiftedFollowup = detectInternetRetrievalIntent('Apa yang berubah dari versi sebelumnya?', {
    conversationHistory: shiftedHistory
  });
  assert.equal(shiftedFollowup.shouldSearch, true);
  assert.match(shiftedFollowup.query, /Next\.js 16/i);
  assert.doesNotMatch(shiftedFollowup.query, /Python/i);

  // Relevance analysis produces clean non-stopword query terms
  const reqAnalysis = analyzeWebSearchRequest('Katanya ada update baru GPT-5, bener nggak?', {
    contextTopic: 'GPT-5'
  });
  assert.equal(reqAnalysis.optionalContextOnly, false);
  assert.equal(reqAnalysis.intentType, 'version_or_release');
  assert.ok(reqAnalysis.specificEntities.some((e) => /gpt-5/i.test(e)));
  const builtQ = buildPrimarySearchQuery(reqAnalysis);
  assert.match(builtQ, /gpt-5/i);
  assert.doesNotMatch(builtQ, /\b(katanya|nggak|bener)\b/i);

  // Non-search queries MUST stay shouldSearch=false
  const noSearchPrompts = [
    { q: 'Halo', opts: {} },
    { q: '25 * 4 + 10 berapa?', opts: {} },
    { q: 'Siapa kamu?', opts: {} },
    { q: 'Sekarang jam berapa dan tanggal berapa?', opts: {} },
    { q: 'Jelaskan konsep polymorphism dalam OOP', opts: {} },
    { q: 'Jelaskan isi file yang baru saja saya lampirkan', opts: { hasAttachments: true } }
  ];
  for (const { q, opts } of noSearchPrompts) {
    const res = detectInternetRetrievalIntent(q, opts);
    assert.equal(res.shouldSearch, false, `Expected shouldSearch=false for "${q}", got: ${JSON.stringify(res)}`);
  }
});

test('Hotfix A3 & A4: Search failure/empty states and shared buildUnifiedContext enforce epistemic separation, benchmark precision, & zero-fake-source rule', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  try {
    const failedRes = await orchestrateTools({
      prompt: 'Emang GPT-5.9 sudah rilis atau belum?',
      env,
      db,
      userId: 1,
      timeZone: 'Asia/Jakarta',
      fetchImpl: async () => new Response(JSON.stringify({ error: 'Upstream unavailable' }), { status: 503 })
    });
    assert.equal(failedRes.webSearch.triggered, true);
    assert.equal(failedRes.webSearch.status, 'failed');
    assert.equal(failedRes.webSearch.sources.length, 0);
    assert.match(failedRes.webSearchNote, /DILARANG mengarang|belum dapat diverifikasi/i);

    const emptyRes = await orchestrateTools({
      prompt: 'Katanya ada update baru ZxUnknownModelX99, bener nggak?',
      env,
      db,
      userId: 1,
      timeZone: 'Asia/Tokyo',
      fetchImpl: async () => new Response(JSON.stringify({ organic_results: [] }), { status: 200 })
    });
    assert.equal(emptyRes.webSearch.triggered, true);
    assert.equal(emptyRes.webSearch.status, 'empty');
    assert.equal(emptyRes.webSearch.sources.length, 0);
    assert.match(emptyRes.webSearchNote, /DILARANG mengarang URL/i);

    // Unified context includes epistemic separation, unknown model policy, benchmark precision, restored Ocong persona, & strict citation integrity
    const unifiedNoSources = buildUnifiedContext({
      baseSystemPrompt: 'Base prompt',
      shouldDisplaySources: false,
      timeZone: 'Asia/Tokyo'
    });
    assert.match(unifiedNoSources, /Fakta terverifikasi/i);
    assert.match(unifiedNoSources, /Klaim pengguna/i);
    assert.match(unifiedNoSources, /Hasil pencarian/i);
    assert.match(unifiedNoSources, /Kesimpulan \/ asumsi/i);
    assert.match(unifiedNoSources, /Informasi belum terverifikasi/i);
    assert.match(unifiedNoSources, /Informasi tersebut belum dapat diverifikasi dari sumber yang tersedia/i);
    assert.match(unifiedNoSources, /Anti-Halusinasi & Model Asing/i);
    assert.match(unifiedNoSources, /Presisi Benchmark & Evaluasi/i);
    assert.match(unifiedNoSources, /jangan membuat bagian "Sumber"\/"Referensi" palsu atau kosong/i);
    assert.match(unifiedNoSources, /PRIORITAS PERSONA UTAMA — OCONG AI/i);
    assert.match(unifiedNoSources, /BATAS KERAS ROASTING/i);

    const internalNote = buildWebSearchSystemNote(
      {
        triggered: true,
        status: 'ok',
        provider: 'serpapi',
        sources: [{ title: 'Release', domain: 'example.com', url: 'https://example.com/r', snippet: 'v2.0', verificationTier: 'primary' }],
        queries: ['example release']
      },
      { timeZone: 'Asia/Tokyo', shouldDisplaySources: false }
    );
    assert.match(internalNote, /JANGAN menampilkan daftar URL/i);
    assert.match(internalNote, /Asia\/Tokyo/);
  } finally {
    db.sqlite.close();
  }
});

test('Hotfix A5: Shared Ocong AI persona is wired across both backends while error formatters & frontend stay clean', () => {
  const workerSrc = fs.readFileSync(path.join(process.cwd(), 'chat-ocong/backend/worker.js'), 'utf8');
  const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
  const geminiSrc = fs.readFileSync(path.join(process.cwd(), 'chat-ocong/backend/gemini-provider.js'), 'utf8');
  const scriptSrc = fs.readFileSync(path.join(process.cwd(), 'chat-ocong/frontend/script.js'), 'utf8');

  const bannedUiSlurs = /\b(bacot|goblok|anjing|bangsat|tolol|kontol|ngentot|asu|bajingan|babi|monyet|dongo|bego|bloon)\b|EXTREME TOXIC|gaya galak|Dasar manja/i;

  for (const [label, src] of [
    ['gemini-provider.js', geminiSrc],
    ['script.js', scriptSrc]
  ]) {
    assert.equal(bannedUiSlurs.test(src), false, `Unexpected profanity/hostile phrase found in ${label}`);
  }

  // Shared Ocong persona module is imported and applied in both backends
  assert.match(workerSrc, /OCONG_SHARED_PERSONA_DIRECTIVE/);
  assert.match(serverSrc, /OCONG_SHARED_PERSONA_DIRECTIVE/);
  assert.match(workerSrc, /sarkastik/i);
  assert.match(serverSrc, /sarkastik/i);

  // Specifically verify runtime Gemini error formatter uses clean text
  const g429 = parseGeminiErrorResponse(429, JSON.stringify({ error: { message: 'quota exceeded', details: [{ retryDelay: '12s' }] } }), 'gemini-2.5-flash');
  assert.doesNotMatch(g429, /\b(woy|lu|gw|bacot)\b/i);
  assert.match(g429, /12 detik/);

  // Verify both backends propagate normalized userTimeZone
  assert.match(workerSrc, /userTimeZone\s*=\s*normalizeRuntimeTimeZone/);
  assert.match(serverSrc, /userTimeZone\s*=\s*normalizeRuntimeTimeZone/);
});

test('Hotfix C: End-to-end Worker /api/chat applies shared epistemic accuracy, timezone, indirect web search, and polite tone across Free and Pro plans', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const freeUser = await createAndAuthUser(db, env, { email: 'free-hotfix@ocong.test', plan: 'free' });
    const proUser = await createAndAuthUser(db, env, { email: 'pro-hotfix@ocong.test', plan: 'pro' });

    const capturedSystemPrompts = [];
    const searchQueries = [];

    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.startsWith('https://serpapi.com/search.json')) {
        const parsedUrl = new URL(u);
        searchQueries.push(parsedUrl.searchParams.get('q') || '');
        return new Response(
          JSON.stringify({
            organic_results: [
              {
                title: 'DeepSeek R2 Official Release Notes',
                link: 'https://api-docs.deepseek.com/news/r2-release',
                snippet: 'DeepSeek R2 released on 2026-11-18 with reasoning improvements.',
                date: '2026-11-18'
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.includes('api.groq.com') || u.includes('integrate.api.nvidia.com') || u.includes('generativelanguage.googleapis.com')) {
        const body = JSON.parse(String(init?.body || '{}'));
        const sys = body.messages?.[0]?.content || body.systemInstruction?.parts?.[0]?.text || '';
        capturedSystemPrompts.push(sys);
        return makeOpenAiSseResponse('Berdasarkan hasil pencarian, DeepSeek R2 dirilis pada 18 November 2026.');
      }
      return new Response('{}', { status: 404 });
    };

    // 1. Free plan with emotional/informal indirect search query + client timeZone
    const resFree = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` },
        body: JSON.stringify({
          message: 'Woy kok AI lu goblok sih, emang DeepSeek R2 sudah rilis?',
          timeZone: 'Asia/Tokyo'
        })
      }),
      env
    );
    assert.equal(resFree.status, 200);
    await resFree.text();

    // 2. Pro plan with benchmark query + invalid timeZone fallback
    const resPro = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proUser.token}` },
        body: JSON.stringify({
          message: 'Itu benchmark SWE-bench beneran?',
          timeZone: 'Mars/Invalid'
        })
      }),
      env
    );
    assert.equal(resPro.status, 200);
    await resPro.text();

    assert.equal(capturedSystemPrompts.length, 2);
    assert.ok(searchQueries.length >= 2, 'Expected automatic web search to run for both informal & benchmark queries');

    // Free system prompt uses Asia/Tokyo, restored Ocong persona, and epistemic rules
    assert.match(capturedSystemPrompts[0], /Asia\/Tokyo/);
    assert.match(capturedSystemPrompts[0], /Fakta terverifikasi/);
    assert.match(capturedSystemPrompts[0], /Ocong AI FREE/);
    assert.match(capturedSystemPrompts[0], /PRIORITAS PERSONA UTAMA — OCONG AI/);
    assert.match(capturedSystemPrompts[0], /\[PERSONA_EXECUTION_PRIORITY\]/);

    // Pro system prompt falls back invalid timezone to Asia/Jakarta, enforces benchmark precision & Ocong persona
    assert.match(capturedSystemPrompts[1], /Asia\/Jakarta/);
    assert.match(capturedSystemPrompts[1], /Presisi Benchmark & Evaluasi/);
    assert.match(capturedSystemPrompts[1], /Ocong AI PREMIUM/);
    assert.match(capturedSystemPrompts[1], /PRIORITAS PERSONA UTAMA — OCONG AI/);
    assert.match(capturedSystemPrompts[1], /\[PERSONA_EXECUTION_PRIORITY\]/);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});
