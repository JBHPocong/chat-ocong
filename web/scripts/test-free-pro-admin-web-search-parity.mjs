import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  detectInternetRetrievalIntent
} from '../chat-ocong/backend/workspace-shared.js';
import {
  analyzeWebSearchRequest,
  buildPrimarySearchQuery
} from '../chat-ocong/backend/web-search-relevance.js';
import { clearWebSearchCache } from '../chat-ocong/backend/web-search.js';
import {
  DEFAULT_NVIDIA_PRIMARY_MODEL,
  DEFAULT_NVIDIA_FALLBACK_MODEL
} from '../chat-ocong/backend/nvidia-provider.js';
import { FREE_WEB_SEARCH_PARITY_RULE } from '../chat-ocong/backend/ocong-persona.js';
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
    JWT_SECRET: 'test-parity-jwt-secret-9876543210abcdef',
    BYOK_ENCRYPTION_SECRET: 'test-parity-aes-secret-9876543210abcdef',
    ADMIN_EMAILS: 'admin-parity@ocong.test',
    ADMIN_PASSWORD: 'AdminPassword123!',
    NVIDIA_API_KEY: 'nvapi-test-parity-key',
    NVIDIA_MODEL_PRIMARY: DEFAULT_NVIDIA_PRIMARY_MODEL,
    NVIDIA_MODEL_FALLBACK: DEFAULT_NVIDIA_FALLBACK_MODEL,
    GROQ_API_KEY: 'gsk_test_parity_key',
    GEMINI_API_KEY: 'AIzaTestParityKey123456',
    SERPAPI_API_KEY: 'serpapi-test-parity-key',
    LANGSEARCH_API_KEY: 'langsearch-test-parity-key',
    ALLOWED_ORIGIN: WEBSITE_ORIGIN,
    SILENCE_RESEARCH_TRACE: 'true',
    ...extra
  };
}

async function createAndAuthUser(db, env, { email, plan }) {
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
  assert.equal(loginRes.status, 200, `Login failed for ${email}: ${JSON.stringify(loginBody)}`);
  return { userId: loginBody.user?.id, token: loginBody.token, plan };
}

async function loginAdmin(db, env) {
  await createAndAuthUser(db, env, { email: 'admin-parity@ocong.test', plan: 'pro' });
  const loginRes = await workerModule.fetch(
    new Request(`${WORKER_ORIGIN}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN },
      body: JSON.stringify({ email: 'admin-parity@ocong.test', password: env.ADMIN_PASSWORD })
    }),
    env
  );
  const loginBody = await loginRes.json();
  assert.equal(loginRes.status, 200, `Admin login failed: ${JSON.stringify(loginBody)}`);
  return { userId: loginBody.user?.id, token: loginBody.token, plan: 'admin' };
}

function makeOpenAiSseResponse(text) {
  const encoder = new TextEncoder();
  const chunk = `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`;
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(chunk));
        controller.close();
      }
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
  );
}

function makeOpenAiToolCallSseResponse(toolCalls) {
  const encoder = new TextEncoder();
  const lines = toolCalls.map((tc, index) => (
    `data: ${JSON.stringify({
      choices: [{
        delta: {
          tool_calls: [{
            index,
            id: tc.id,
            type: 'function',
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.arguments)
            }
          }]
        }
      }]
    })}\n\n`
  ));
  lines.push(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}\n\n`);
  lines.push('data: [DONE]\n\n');
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const l of lines) controller.enqueue(encoder.encode(l));
        controller.close();
      }
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
  );
}

function makeGeminiSseResponse(text) {
  const encoder = new TextEncoder();
  const payload = {
    candidates: [{
      content: { parts: [{ text }] },
      finishReason: 'STOP'
    }],
    usageMetadata: { promptTokenCount: 25, candidatesTokenCount: 15, totalTokenCount: 40 }
  };
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        controller.close();
      }
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
  );
}

function parseSseEvents(rawText) {
  const events = [];
  for (const frame of String(rawText || '').split(/\r?\n\r?\n/)) {
    const trimmed = frame.trim();
    if (!trimmed) continue;
    let eventName = '';
    const dataLines = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    const rawData = dataLines.join('\n');
    let parsed = rawData;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      // keep raw
    }
    const resolvedType = (parsed && typeof parsed === 'object' && parsed.type) ? parsed.type : (eventName || 'message');
    events.push({ event: resolvedType, data: parsed });
  }
  return events;
}

function getStreamedText(events) {
  return events
    .filter((e) => e.event === 'chunk')
    .map((e) => e.data?.text || '')
    .join('');
}

test('Requirement 2: Informal Indonesian intent detection & exact technical query builder', () => {
  const expectedQueries = [
    ['cariin di internet tentang TISSOT-MI A1', 'TISSOT-MI A1'],
    ['cariin info TISSOT-MI A1', 'TISSOT-MI A1'],
    ['kasih tau spek TISSOT-MI A1', 'TISSOT-MI A1 specifications'],
    ['informasi MayatSilicon Kernel 4.9.337', 'MayatSilicon Kernel 4.9.337'],
    ['apa itu MSM8953?', 'MSM8953'],
    ['apa itu TISSOT-MI A1?', 'TISSOT-MI A1'],
    ['cariin informasi tentang Xiaomi Mi A1 (tissot) di internet', 'tissot Xiaomi Mi A1']
  ];

  for (const [prompt, expectedQuery] of expectedQueries) {
    const intent = detectInternetRetrievalIntent(prompt);
    assert.equal(intent.shouldSearch, true, `Expected shouldSearch=true for "${prompt}"`);
    const built = buildPrimarySearchQuery(analyzeWebSearchRequest(prompt));
    assert.equal(built, expectedQuery, `Query mismatch for "${prompt}"`);
  }

  const recentIntent = detectInternetRetrievalIntent('apa perkembangan terbaru Xiaomi Mi A1?');
  assert.equal(recentIntent.shouldSearch, true);
  assert.match(recentIntent.query, /Xiaomi Mi A1/);

  for (const noSearch of [
    'hai, apa kabar?',
    'jelaskan apa itu Linux kernel',
    'apa itu kernel?',
    'apa itu kernel Linux?',
    'apa itu closure di JavaScript?',
    'bikinin website dari nol'
  ]) {
    const intent = detectInternetRetrievalIntent(noSearch);
    assert.equal(intent.shouldSearch, false, `Expected shouldSearch=false for "${noSearch}"`);
  }
});

test('Regression across FREE, PRO, and ADMIN: identical Web Search parity, SSE events, and preserved FREE Gatekeeper', async () => {
  clearWebSearchCache();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  const serpQueries = [];
  const providerCalls = [];

  globalThis.fetch = async (input, init = {}) => {
    const u = typeof input === 'string' ? input : input.url;

    if (u.startsWith('https://serpapi.com/search.json')) {
      const parsed = new URL(u);
      const q = parsed.searchParams.get('q') || '';
      serpQueries.push(q);
      return new Response(
        JSON.stringify({
          organic_results: [
            {
              title: `${q} — Verified Technical Spec & Docs`,
              link: `https://example.org/docs/${encodeURIComponent(q)}`,
              snippet: `Verified technical overview for ${q}: Xiaomi Mi A1 (tissot) uses Qualcomm Snapdragon 625 (MSM8953).`
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (u.includes('api.groq.com/openai/v1/chat/completions')) {
      const payload = JSON.parse(String(init.body || '{}'));
      const sysPrompt = payload.messages?.find((m) => m.role === 'system')?.content || '';
      providerCalls.push({ tierProvider: 'groq', model: payload.model, sysPrompt, tools: payload.tools || null });
      return makeOpenAiSseResponse('Jawaban berdasarkan sumber terverifikasi dari search.');
    }

    if (u.includes('integrate.api.nvidia.com/v1/chat/completions')) {
      const payload = JSON.parse(String(init.body || '{}'));
      const sysPrompt = payload.messages?.find((m) => m.role === 'system')?.content || '';
      providerCalls.push({ tierProvider: 'nvidia', model: payload.model, sysPrompt, tools: payload.tools || null });
      return makeOpenAiSseResponse('Jawaban PRO/ADMIN berdasarkan sumber terverifikasi.');
    }

    // Platform probe fallback safety
    if (u.includes('gitlab.com/api') || u.includes('reddit.com/search.json') || u.includes('t.me/s/') || u.includes('github.com')) {
      return new Response(u.includes('t.me') ? '<html><body></body></html>' : JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': u.includes('t.me') ? 'text/html' : 'application/json' }
      });
    }

    throw new Error(`Unexpected URL: ${u}`);
  };

  try {
    const freeUser = await createAndAuthUser(db, env, { email: 'free-parity@ocong.test', plan: 'free' });
    const proUser = await createAndAuthUser(db, env, { email: 'pro-parity@ocong.test', plan: 'pro' });
    const adminUser = await loginAdmin(db, env);

    const users = [freeUser, proUser, adminUser];

    const searchPrompts = [
      { prompt: 'apa itu TISSOT-MI A1?', expectQueryPart: 'TISSOT-MI A1' },
      { prompt: 'apa itu MSM8953?', expectQueryPart: 'MSM8953' },
      { prompt: 'cariin di internet tentang TISSOT-MI A1', expectQueryPart: 'TISSOT-MI A1' },
      { prompt: 'cariin informasi tentang Xiaomi Mi A1 (tissot) di internet', expectQueryPart: 'Xiaomi Mi A1' },
      { prompt: 'apa perkembangan terbaru Xiaomi Mi A1?', expectQueryPart: 'Xiaomi Mi A1' }
    ];

    for (const tc of searchPrompts) {
      for (const user of users) {
        clearWebSearchCache();
        const serpBefore = serpQueries.length;
        const callBefore = providerCalls.length;
        const res = await workerModule.fetch(
          new Request(`${WORKER_ORIGIN}/api/chat`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: WEBSITE_ORIGIN,
              Authorization: `Bearer ${user.token}`
            },
            body: JSON.stringify({ message: tc.prompt, temporary: true })
          }),
          env
        );
        assert.equal(res.status, 200, `${user.plan} failed for "${tc.prompt}"`);
        const rawSse = await res.text();
        const events = parseSseEvents(rawSse);

        const metaEvent = events.find((e) => e.event === 'meta')?.data;
        assert.equal(metaEvent?.webSearchTriggered, true, `${user.plan} meta.webSearchTriggered must be true for "${tc.prompt}"`);
        assert.ok(events.some((e) => e.event === 'research_status'), `${user.plan} missing research_status for "${tc.prompt}"`);
        assert.ok(events.some((e) => e.event === 'chunk'), `${user.plan} missing chunk for "${tc.prompt}"`);
        assert.ok(events.some((e) => e.event === 'done'), `${user.plan} missing done for "${tc.prompt}"`);

        const newSerpQueries = serpQueries.slice(serpBefore);
        assert.ok(newSerpQueries.length >= 1, `${user.plan} did not invoke SerpAPI for "${tc.prompt}"`);
        assert.ok(
          newSerpQueries[0].toLowerCase().includes(tc.expectQueryPart.toLowerCase()),
          `${user.plan} query "${newSerpQueries[0]}" missing "${tc.expectQueryPart}"`
        );

        const call = providerCalls[callBefore];
        assert.ok(call, `${user.plan} did not call LLM provider`);
        assert.match(call.sysPrompt, /\[WEB SOURCE 1\]/, `${user.plan} missing [WEB SOURCE 1]`);
        assert.ok(Array.isArray(call.tools) && call.tools.some((t) => t.function?.name === 'web_search'), `${user.plan} missing web_search tool`);

        if (user.plan === 'free') {
          assert.equal(call.tierProvider, 'groq');
          assert.match(call.sysPrompt, /DILARANG mengklaim pencarian internet hanya fitur Premium\/Pro/);
          assert.doesNotMatch(call.sysPrompt, /kodenya belum disertakan/i);
        } else {
          assert.equal(call.tierProvider, 'nvidia');
        }
      }
    }

    const noSearchPrompts = [
      'hai, apa kabar?',
      'jelaskan apa itu Linux kernel',
      'apa itu closure di JavaScript?'
    ];
    for (const prompt of noSearchPrompts) {
      for (const user of users) {
        const serpBefore = serpQueries.length;
        const res = await workerModule.fetch(
          new Request(`${WORKER_ORIGIN}/api/chat`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: WEBSITE_ORIGIN,
              Authorization: `Bearer ${user.token}`
            },
            body: JSON.stringify({ message: prompt, temporary: true })
          }),
          env
        );
        assert.equal(res.status, 200);
        const events = parseSseEvents(await res.text());
        const metaEvent = events.find((e) => e.event === 'meta')?.data;
        assert.equal(metaEvent?.webSearchTriggered, false, `${user.plan} unexpectedly searched for "${prompt}"`);
        assert.equal(serpQueries.length, serpBefore, `${user.plan} should not invoke SerpAPI for "${prompt}"`);
      }
    }

    // Coding Gatekeeper verification: FREE keeps ATURAN 0 / ATURAN 1 on "bikinin website dari nol"
    {
      const callBefore = providerCalls.length;
      const resFreeGate = await workerModule.fetch(
        new Request(`${WORKER_ORIGIN}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` },
          body: JSON.stringify({ message: 'bikinin website dari nol', temporary: true })
        }),
        env
      );
      assert.equal(resFreeGate.status, 200);
      const eventsFree = parseSseEvents(await resFreeGate.text());
      assert.equal(eventsFree.find((e) => e.event === 'meta')?.data?.webSearchTriggered, false);
      const freeSys = providerCalls[callBefore].sysPrompt;
      assert.match(freeSys, /=== ATURAN 0: GATEKEEPER ===/);
      assert.match(freeSys, /=== ATURAN 1: LARANGAN CODE GENERATION ===/);

      const callProBefore = providerCalls.length;
      const resProCode = await workerModule.fetch(
        new Request(`${WORKER_ORIGIN}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proUser.token}` },
          body: JSON.stringify({ message: 'bikinin website dari nol', temporary: true })
        }),
        env
      );
      assert.equal(resProCode.status, 200);
      await resProCode.text();
      const proSys = providerCalls[callProBefore].sysPrompt;
      assert.doesNotMatch(proSys, /=== ATURAN 0: GATEKEEPER ===/);
    }
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('SerpAPI->LangSearch fallback, Groq tool-calling loop, Groq tool_use_failed retry, Groq empty-stream retry, and Groq->Gemini failover', async () => {
  clearWebSearchCache();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  let scenario = 'langsearch_and_groq_tool_loop';
  let groqCallCount = 0;
  let geminiCallCount = 0;
  const groqRequestBodies = [];
  const langSearchCalls = [];

  globalThis.fetch = async (input, init = {}) => {
    const u = typeof input === 'string' ? input : input.url;

    if (u.startsWith('https://serpapi.com/search.json')) {
      return new Response(JSON.stringify({ error: 'SerpAPI down' }), { status: 503 });
    }

    if (u.startsWith('https://api.langsearch.com/v1/web-search')) {
      const body = JSON.parse(String(init.body || '{}'));
      langSearchCalls.push(body);
      return new Response(
        JSON.stringify({
          code: 200,
          data: {
            webPages: {
              value: [
                {
                  name: 'Xiaomi Mi A1 (tissot) — LangSearch Verified',
                  url: 'https://langsearch.example.org/tissot-mi-a1',
                  snippet: 'TISSOT-MI A1 uses Snapdragon 625 MSM8953 with dual 12MP cameras.'
                }
              ]
            }
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (u.includes('api.groq.com/openai/v1/chat/completions')) {
      const body = JSON.parse(String(init.body || '{}'));
      groqRequestBodies.push(body);
      groqCallCount += 1;

      if (scenario === 'langsearch_and_groq_tool_loop') {
        if (groqCallCount === 1) {
          assert.ok(Array.isArray(body.tools) && body.tools.length > 0);
          return makeOpenAiToolCallSseResponse([
            { id: 'call_groq_1', name: 'web_search', arguments: { query: 'TISSOT-MI A1 specs' } }
          ]);
        }
        const toolMsg = body.messages.find((m) => m.role === 'tool' && m.tool_call_id === 'call_groq_1');
        assert.ok(toolMsg, 'Expected tool result message passed back to Groq on round 2');
        return makeOpenAiSseResponse('TISSOT-MI A1 pakai Snapdragon 625 (MSM8953) sesuai LangSearch.');
      }

      if (scenario === 'groq_tool_use_failed_400') {
        if (Array.isArray(body.tools) && body.tools.length > 0) {
          return new Response(
            JSON.stringify({
              error: {
                code: 'tool_use_failed',
                message: 'Failed to call a function. Please adjust your prompt.'
              }
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return makeOpenAiSseResponse('Berhasil retry tanpa tools setelah tool_use_failed.');
      }

      if (scenario === 'groq_empty_stream_with_tools') {
        if (Array.isArray(body.tools) && body.tools.length > 0) {
          return makeOpenAiSseResponse('');
        }
        return makeOpenAiSseResponse('Berhasil tool-free retry setelah empty stream.');
      }

      if (scenario === 'groq_503_to_gemini') {
        return new Response(JSON.stringify({ error: { message: 'Groq outage' } }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' }
        });
      }
    }

    if (u.includes('generativelanguage.googleapis.com')) {
      geminiCallCount += 1;
      return makeGeminiSseResponse('Gemini fallback sukses jawab dengan bukti [WEB SOURCE].');
    }

    if (u.includes('gitlab.com/api') || u.includes('reddit.com/search.json') || u.includes('t.me/s/')) {
      return new Response(u.includes('t.me') ? '<html><body></body></html>' : JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': u.includes('t.me') ? 'text/html' : 'application/json' }
      });
    }

    throw new Error(`Unexpected URL: ${u}`);
  };

  try {
    const freeUser = await createAndAuthUser(db, env, { email: 'free-resilience@ocong.test', plan: 'free' });

    // 1) SerpAPI 503 -> LangSearch fallback + Groq tool calling loop
    {
      scenario = 'langsearch_and_groq_tool_loop';
      groqCallCount = 0;
      const res = await workerModule.fetch(
        new Request(`${WORKER_ORIGIN}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` },
          body: JSON.stringify({ message: 'apa itu TISSOT-MI A1?', temporary: true })
        }),
        env
      );
      assert.equal(res.status, 200);
      const events = parseSseEvents(await res.text());
      assert.ok(langSearchCalls.length >= 1, 'Expected LangSearch fallback when SerpAPI returns 503');
      assert.equal(groqCallCount, 2, 'Expected Groq 2-round tool loop');
      const doneEvt = events.find((e) => e.event === 'done')?.data;
      const streamedText = getStreamedText(events);
      assert.ok(streamedText.includes('Snapdragon 625'), `Unexpected streamed text: ${streamedText}`);
      assert.ok(Array.isArray(doneEvt?.sources) && doneEvt.sources.length >= 1);
    }

    // 2) Groq tool_use_failed (HTTP 400) -> auto-retry without tools
    {
      clearWebSearchCache();
      scenario = 'groq_tool_use_failed_400';
      groqCallCount = 0;
      const res = await workerModule.fetch(
        new Request(`${WORKER_ORIGIN}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` },
          body: JSON.stringify({ message: 'apa itu MSM8953?', temporary: true })
        }),
        env
      );
      assert.equal(res.status, 200);
      const events = parseSseEvents(await res.text());
      assert.equal(groqCallCount, 2);
      const streamedText = getStreamedText(events);
      assert.ok(streamedText.includes('Berhasil retry tanpa tools'), `Unexpected streamed text: ${streamedText}`);
    }

    // 3) Groq empty stream with tools -> tool-free retry on same Groq model
    {
      clearWebSearchCache();
      scenario = 'groq_empty_stream_with_tools';
      groqCallCount = 0;
      const res = await workerModule.fetch(
        new Request(`${WORKER_ORIGIN}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` },
          body: JSON.stringify({ message: 'cariin info TISSOT-MI A1', temporary: true })
        }),
        env
      );
      assert.equal(res.status, 200);
      const events = parseSseEvents(await res.text());
      assert.equal(groqCallCount, 2);
      const streamedText = getStreamedText(events);
      assert.ok(streamedText.includes('tool-free retry'), `Unexpected streamed text: ${streamedText}`);
    }

    // 4) Groq 503 -> Gemini fallback still works and keeps Web Search evidence
    {
      clearWebSearchCache();
      scenario = 'groq_503_to_gemini';
      geminiCallCount = 0;
      const res = await workerModule.fetch(
        new Request(`${WORKER_ORIGIN}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` },
          body: JSON.stringify({ message: 'kasih tau spek TISSOT-MI A1', temporary: true })
        }),
        env
      );
      assert.equal(res.status, 200);
      const events = parseSseEvents(await res.text());
      assert.equal(geminiCallCount, 1);
      const streamedText = getStreamedText(events);
      assert.ok(streamedText.includes('Gemini fallback'), `Unexpected streamed text: ${streamedText}`);
    }

    // 5) web/server.ts parity check
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.match(serverSrc, /FREE_WEB_SEARCH_PARITY_RULE/);
    assert.match(serverSrc, /canRetryToolFreeGroq/);
    assert.match(serverSrc, /isGroqToolLoop/);
    assert.match(serverSrc, /callGroqRoundCompletion/);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});
