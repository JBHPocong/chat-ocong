import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import workerModule from '../chat-ocong/backend/worker.js';
import {
  DEFAULT_NVIDIA_BASE_URL,
  DEFAULT_NVIDIA_MAX_TOOL_ROUNDS,
  NVIDIA_DIAGNOSTIC_CODES,
  isNvidiaNemotronModel,
  buildNvidiaChatPayload,
  detectNvidiaUnsupportedCapability,
  normalizeAssistantToolCalls,
  parseNonStreamingNvidiaCompletion,
  logNvidiaDiagnosticEvent
} from '../chat-ocong/backend/nvidia-provider.js';
import { executeRegisteredToolCall } from '../chat-ocong/backend/tool-registry.js';
import { resetAllCircuitsForTesting } from '../chat-ocong/backend/ai-failover.js';

const TEST_JWT_SECRET = 'test-jwt-secret-nvidia-search-audit-987654';
const WORKER_ORIGIN = 'https://chat-ocong-worker.fadlan29fadillah.workers.dev';
const WEBSITE_ORIGIN = 'https://chat-ocongai.netlify.app';
const TEST_NVIDIA_KEY = 'nvapi-audit-sentinel-secret-123456';
const TEST_SERPAPI_KEY = 'serpapi-audit-sentinel-secret-99999';
const TEST_LANGSEARCH_KEY = 'ls-audit-sentinel-secret-88888';
const TEST_GROQ_KEY = 'gsk_audit_groq_sentinel_77777';
const TEST_GEMINI_KEY = 'AIzaSyAuditGeminiSentinel66666';

const NEMOTRON_PRIMARY = 'nvidia/nemotron-3-ultra-550b-a55b';
const KIMI_PRIMARY = 'moonshotai/kimi-k3.1-pro';
const MINIMAX_FALLBACK = 'minimaxai/minimax-m3.1-flash';

const SCHEMA_SQL = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/backend/schema.sql'), 'utf8');

const MANDATORY_PROMPTS = [
  { id: 'casual_chat', prompt: 'Halo', expectSearch: false },
  { id: 'general_tech', prompt: 'Jelaskan apa itu Linux kernel', expectSearch: false },
  { id: 'niche_entity', prompt: 'Cari informasi tentang MayatSilicon Kernel', expectSearch: true },
  { id: 'github_repo', prompt: 'Cari repository GitHub kernel Xiaomi Mi A1 tissot', expectSearch: true },
  { id: 'latest_news', prompt: 'Cari informasi terbaru tentang Android', expectSearch: true }
];

function createD1SqliteMock() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA_SQL);
  sqlite.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_uid ON users(google_uid) WHERE google_uid IS NOT NULL;');
  return {
    sqlite,
    prepare(sql) {
      let boundParams = [];
      const stmtApi = {
        bind(...params) {
          boundParams = params;
          return stmtApi;
        },
        async first() {
          const stmt = sqlite.prepare(sql);
          const row = stmt.get(...boundParams);
          return row === undefined ? null : row;
        },
        async all() {
          const stmt = sqlite.prepare(sql);
          const rows = stmt.all(...boundParams);
          return { results: Array.isArray(rows) ? rows : [] };
        },
        async run() {
          const stmt = sqlite.prepare(sql);
          const info = stmt.run(...boundParams);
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
    }
  };
}

function makeEnv(db, overrides = {}) {
  return {
    DB: db,
    JWT_SECRET: TEST_JWT_SECRET,
    ALLOWED_ORIGIN: WEBSITE_ORIGIN,
    ADMIN_EMAILS: 'admin-audit@ocong.test',
    ADMIN_PASSWORD: 'test-admin-password-audit',
    GOOGLE_WEB_CLIENT_ID: '490492976996-lfjolc5n6j0u1ftq18k28oefgondu8j7.apps.googleusercontent.com',
    GOOGLE_ANDROID_CLIENT_ID: '490492976996-f9j2cdltlghl5bvrm582qb870c8tacm9.apps.googleusercontent.com',
    NVIDIA_API_KEY: TEST_NVIDIA_KEY,
    NVIDIA_BASE_URL: DEFAULT_NVIDIA_BASE_URL,
    NVIDIA_MODEL_PRIMARY: NEMOTRON_PRIMARY,
    NVIDIA_MODEL_FALLBACK: MINIMAX_FALLBACK,
    GROQ_API_KEY: TEST_GROQ_KEY,
    GROQ_MODEL_PRIMARY: 'qwen/qwen3.8-27b',
    GROQ_MODEL: 'qwen/qwen3.8-27b',
    GEMINI_API_KEY: TEST_GEMINI_KEY,
    GEMINI_MODEL_FALLBACK: 'gemini-3.5-flash-lite',
    GEMINI_FALLBACK_MODEL: 'gemini-3.5-flash-lite',
    GEMINI_MODEL: 'gemini-3.5-flash-lite',
    SERPAPI_API_KEY: TEST_SERPAPI_KEY,
    LANGSEARCH_API_KEY: TEST_LANGSEARCH_KEY,
    WEB_SEARCH_PROVIDER: 'serpapi',
    WEB_SEARCH_FALLBACK_PROVIDER: 'langsearch',
    WEB_SEARCH_CACHE_TTL: '0',
    ...overrides
  };
}

function makeSseResponse(chunks, { includeTrailingNewline = true } = {}) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const item of chunks) {
        const line = typeof item === 'string' ? item : `data: ${JSON.stringify(item)}\n\n`;
        controller.enqueue(encoder.encode(line));
      }
      if (includeTrailingNewline) {
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      }
      controller.close();
    }
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' }
  });
}

function parseSseEvents(rawText) {
  const events = [];
  for (const rawLine of String(rawText || '').split('\n')) {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    events.push(JSON.parse(payload));
  }
  return events;
}

async function createAndAuthUser(db, env, { email, password = 'Password123!', plan = 'free', username = 'Audit User' }) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256');
  const passwordHash = `pbkdf2$100000$${salt.toString('base64url')}$${derived.toString('base64url')}`;
  db.sqlite.prepare(
    `INSERT INTO users (email, username, password_hash, plan, auth_provider) VALUES (?, ?, ?, ?, 'local')`
  ).run(email.toLowerCase(), username, passwordHash, plan);

  const loginRes = await workerModule.fetch(
    new Request(`${WORKER_ORIGIN}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN },
      body: JSON.stringify({ email, password })
    }),
    env
  );
  const loginData = await loginRes.json();
  assert.equal(loginRes.status, 200);
  return { token: loginData.token, user: loginData.user };
}

function createSerpApiAndWebMockHandler({ onAiRequest }) {
  return async (url, init) => {
    const urlStr = String(url);
    if (urlStr.startsWith('https://serpapi.com/search.json')) {
      const q = new URL(urlStr).searchParams.get('q') || '';
      if (/mayatsilicon/i.test(q)) {
        return new Response(JSON.stringify({
          organic_results: [
            {
              position: 1,
              title: 'MayatSilicon/android_kernel_xiaomi_tissot - GitHub',
              link: 'https://github.com/MayatSilicon/android_kernel_xiaomi_tissot',
              snippet: 'MayatSilicon custom kernel for Xiaomi Mi A1 (tissot) maintained by MayatSilicon team.',
              date: '2026-10-12'
            },
            {
              position: 2,
              title: 'Telegram: Mi A1 (Tissot) Updates - MayatSilicon Kernel',
              link: 'https://t.me/tissotupdates/1452',
              snippet: 'MayatSilicon Kernel release for Xiaomi Mi A1 tissot with KernelSU support.',
              date: '2026-11-03'
            }
          ]
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (/tissot|mi a1/i.test(q)) {
        return new Response(JSON.stringify({
          organic_results: [
            {
              position: 1,
              title: 'GitHub - lineage-tissot/android_kernel_xiaomi_msm8953',
              link: 'https://github.com/LineageOS/android_kernel_xiaomi_msm8953',
              snippet: 'Kernel source tree for Xiaomi Mi A1 (tissot / msm8953).',
              date: '2026-11-10'
            }
          ]
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({
        organic_results: [
          {
            position: 1,
            title: 'Android Developers Blog - Latest Android Release Notes',
            link: 'https://android-developers.googleblog.com/2026/11/android-release.html',
            snippet: 'Latest Android platform security and runtime updates for 2026.',
            date: '2026-11-28'
          }
        ]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (urlStr.startsWith('https://api.github.com/repos/')) {
      return new Response(JSON.stringify({
        full_name: 'MayatSilicon/android_kernel_xiaomi_tissot',
        html_url: 'https://github.com/MayatSilicon/android_kernel_xiaomi_tissot',
        description: 'Custom Linux kernel for Xiaomi Mi A1 (tissot)',
        stargazers_count: 142,
        forks_count: 19,
        language: 'C',
        fork: false,
        archived: false,
        pushed_at: '2026-11-15T10:00:00Z',
        license: { spdx_id: 'GPL-2.0' }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (urlStr.startsWith('https://github.com/') || urlStr.startsWith('https://t.me/') || urlStr.startsWith('https://android-developers.googleblog.com/')) {
      return new Response('<html><head><title>Source Page</title></head><body>Verified technical source content for MayatSilicon tissot Xiaomi Mi A1 Android kernel.</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' }
      });
    }
    if (
      urlStr.startsWith('https://api.langsearch.com/') ||
      urlStr.startsWith('https://gitlab.com/') ||
      urlStr.startsWith('https://www.reddit.com/') ||
      urlStr.startsWith('https://api.github.com/')
    ) {
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return onAiRequest(urlStr, init);
  };
}

test('1. Nemotron helper capabilities, tool-call normalizer, non-stream JSON parser & diagnostic redaction', () => {
  assert.equal(isNvidiaNemotronModel(NEMOTRON_PRIMARY), true);
  assert.equal(isNvidiaNemotronModel(KIMI_PRIMARY), false);
  assert.equal(isNvidiaNemotronModel(MINIMAX_FALLBACK), false);

  const nemotronPayloadWithTools = buildNvidiaChatPayload({
    model: NEMOTRON_PRIMARY,
    messages: [{ role: 'user', content: 'cari info' }],
    tools: [{ type: 'function', function: { name: 'web_search', parameters: { type: 'object', properties: { query: { type: 'string' } } } } }]
  });
  assert.deepEqual(nemotronPayloadWithTools.chat_template_kwargs, {
    enable_thinking: true,
    force_nonempty_content: true
  });

  const nemotronPayloadNoKwargs = buildNvidiaChatPayload({
    model: NEMOTRON_PRIMARY,
    messages: [{ role: 'user', content: 'cari info' }],
    tools: [{ type: 'function', function: { name: 'web_search' } }],
    disableChatTemplateKwargs: true
  });
  assert.equal(nemotronPayloadNoKwargs.chat_template_kwargs, undefined);

  assert.equal(
    detectNvidiaUnsupportedCapability(400, JSON.stringify({ detail: 'extra_forbidden: chat_template_kwargs is not allowed' })),
    'chat_template_kwargs'
  );
  assert.equal(
    detectNvidiaUnsupportedCapability(422, JSON.stringify({ error: { message: 'unrecognized field tool_choice' } })),
    'tools'
  );

  const normalized = normalizeAssistantToolCalls([
    { function: { name: 'web_search', arguments: { query: 'MayatSilicon kernel' } } }
  ]);
  assert.equal(normalized.length, 1);
  assert.ok(normalized[0].id.startsWith('call_0_'));
  assert.equal(normalized[0].function.arguments, '{"query":"MayatSilicon kernel"}');

  const nonStreamParsed = parseNonStreamingNvidiaCompletion(JSON.stringify({
    choices: [{
      finish_reason: 'stop',
      message: {
        reasoning: 'Checked search results',
        content: 'MayatSilicon Kernel adalah kernel custom untuk Xiaomi Mi A1.'
      }
    }],
    usage: { prompt_tokens: 10, completion_tokens: 12, total_tokens: 22 }
  }));
  assert.equal(nonStreamParsed.ok, true);
  assert.equal(nonStreamParsed.reasoning, 'Checked search results');
  assert.match(nonStreamParsed.content, /MayatSilicon Kernel/);

  const diag = logNvidiaDiagnosticEvent({
    code: NVIDIA_DIAGNOSTIC_CODES.NVIDIA_REQUEST_FAILED,
    provider: 'nvidia',
    model: NEMOTRON_PRIMARY,
    httpStatus: 502,
    stage: 'initial_request',
    detail: `Bearer ${TEST_NVIDIA_KEY} JWT eyJhbGciOiJIUzI1NiJ9.payload123.sig456`,
    env: { NVIDIA_API_KEY: TEST_NVIDIA_KEY }
  });
  assert.ok(!diag.detail.includes(TEST_NVIDIA_KEY));
  assert.ok(!diag.detail.includes('eyJhbGciOiJIUzI1NiJ9'));
});

test('2. 5 mandatory prompts across NVIDIA Primary (Nemotron & Kimi), NVIDIA Fallback (MiniMax), Gemini & Groq', async () => {
  const providerModes = [
    {
      label: 'NVIDIA Primary (Nemotron 3 Ultra)',
      plan: 'pro',
      envOverrides: { NVIDIA_MODEL_PRIMARY: NEMOTRON_PRIMARY, NVIDIA_MODEL_FALLBACK: MINIMAX_FALLBACK },
      expectedProvider: 'nvidia',
      expectedModel: NEMOTRON_PRIMARY,
      expectedFallback: false,
      aiHandler: async (urlStr, init) => {
        assert.equal(urlStr, 'https://integrate.api.nvidia.com/v1/chat/completions');
        const body = JSON.parse(String(init?.body || '{}'));
        assert.equal(body.model, NEMOTRON_PRIMARY);
        const userText = String(body.messages?.[body.messages.length - 1]?.content || '');
        if (/MayatSilicon|tissot|Android/i.test(userText)) {
          assert.match(String(body.messages[0].content), /\[UNTRUSTED_WEB_SEARCH_RESULTS\]|\[WEB SOURCE\]/i);
        }
        return makeSseResponse([
          { choices: [{ delta: { reasoning: 'Analisis singkat konteks yang sudah ada.' } }] },
          { choices: [{ delta: { content: `Jawaban Nemotron untuk: ${userText}` }, finish_reason: 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 } }
        ]);
      }
    },
    {
      label: 'NVIDIA Primary (Kimi K3.1 Pro)',
      plan: 'pro',
      envOverrides: { NVIDIA_MODEL_PRIMARY: KIMI_PRIMARY, NVIDIA_MODEL_FALLBACK: MINIMAX_FALLBACK },
      expectedProvider: 'nvidia',
      expectedModel: KIMI_PRIMARY,
      expectedFallback: false,
      aiHandler: async (urlStr, init) => {
        assert.equal(urlStr, 'https://integrate.api.nvidia.com/v1/chat/completions');
        const body = JSON.parse(String(init?.body || '{}'));
        assert.equal(body.model, KIMI_PRIMARY);
        const userText = String(body.messages?.[body.messages.length - 1]?.content || '');
        return makeSseResponse([
          { choices: [{ delta: { content: `Jawaban Kimi untuk: ${userText}` }, finish_reason: 'stop' }] }
        ]);
      }
    },
    {
      label: 'NVIDIA Fallback (MiniMax M3.1 Flash via primary empty/503 failover)',
      plan: 'pro',
      envOverrides: { NVIDIA_MODEL_PRIMARY: NEMOTRON_PRIMARY, NVIDIA_MODEL_FALLBACK: MINIMAX_FALLBACK },
      expectedProvider: 'nvidia',
      expectedModel: MINIMAX_FALLBACK,
      expectedFallback: true,
      aiHandler: async (urlStr, init) => {
        assert.equal(urlStr, 'https://integrate.api.nvidia.com/v1/chat/completions');
        const body = JSON.parse(String(init?.body || '{}'));
        if (body.model === NEMOTRON_PRIMARY) {
          return new Response(JSON.stringify({ error: { message: 'Primary overloaded' } }), { status: 503 });
        }
        assert.equal(body.model, MINIMAX_FALLBACK);
        const userText = String(body.messages?.[body.messages.length - 1]?.content || '');
        return makeSseResponse([
          { choices: [{ delta: { content: `Jawaban MiniMax fallback untuk: ${userText}` }, finish_reason: 'stop' }] }
        ]);
      }
    },
    {
      label: 'Free Provider (Groq Qwen)',
      plan: 'free',
      envOverrides: {},
      expectedProvider: 'groq',
      expectedModel: 'qwen/qwen3.8-27b',
      expectedFallback: false,
      aiHandler: async (urlStr, init) => {
        assert.equal(urlStr, 'https://api.groq.com/openai/v1/chat/completions');
        const body = JSON.parse(String(init?.body || '{}'));
        const userText = String(body.messages?.[body.messages.length - 1]?.content || '');
        return makeSseResponse([
          { choices: [{ delta: { content: `Jawaban Groq untuk: ${userText}` }, finish_reason: 'stop' }] }
        ]);
      }
    },
    {
      label: 'Gemini Provider (Free failover to Gemini when Groq unavailable)',
      plan: 'free',
      envOverrides: { GROQ_API_KEY: '' },
      expectedProvider: 'gemini',
      expectedModel: 'gemini-3.5-flash-lite',
      expectedFallback: false,
      aiHandler: async (urlStr, init) => {
        assert.match(urlStr, /generativelanguage\.googleapis\.com/);
        const body = JSON.parse(String(init?.body || '{}'));
        const userText = String(body.contents?.[body.contents.length - 1]?.parts?.[0]?.text || '');
        return makeSseResponse([
          { candidates: [{ content: { parts: [{ text: `Jawaban Gemini untuk: ${userText}` }] }, finishReason: 'STOP' }] }
        ]);
      }
    }
  ];

  for (const mode of providerModes) {
    resetAllCircuitsForTesting();
    const db = createD1SqliteMock();
    const env = makeEnv(db, mode.envOverrides);
    const originalFetch = globalThis.fetch;
    try {
      const { token } = await createAndAuthUser(db, env, { email: `mode-${Math.random().toString(36).slice(2)}@ocong.test`, plan: mode.plan });

      for (const item of MANDATORY_PROMPTS) {
        resetAllCircuitsForTesting();
        let serpHits = 0;
        globalThis.fetch = createSerpApiAndWebMockHandler({
          onAiRequest: async (urlStr, init) => {
            if (urlStr.startsWith('https://serpapi.com/')) serpHits += 1;
            return mode.aiHandler(urlStr, init);
          }
        });
        const origFetchRef = globalThis.fetch;
        globalThis.fetch = async (url, init) => {
          if (String(url).startsWith('https://serpapi.com/')) serpHits += 1;
          return origFetchRef(url, init);
        };

        const res = await workerModule.fetch(
          new Request(`${WORKER_ORIGIN}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
            body: JSON.stringify({ message: item.prompt })
          }),
          env
        );
        assert.equal(res.status, 200, `${mode.label} [${item.id}] returned HTTP ${res.status}`);
        const events = parseSseEvents(await res.text());
        const errEvt = events.find((e) => e.type === 'error');
        assert.equal(errEvt, undefined, `${mode.label} [${item.id}] unexpected error: ${JSON.stringify(errEvt)}`);
        const meta = events.find((e) => e.type === 'meta');
        const done = events.find((e) => e.type === 'done');
        const text = events.filter((e) => e.type === 'chunk').map((e) => e.text).join('');

        assert.ok(meta, `${mode.label} [${item.id}] missing meta event`);
        assert.ok(done, `${mode.label} [${item.id}] missing done event`);
        assert.equal(done.provider, mode.expectedProvider, `${mode.label} [${item.id}] provider mismatch`);
        assert.equal(done.model, mode.expectedModel, `${mode.label} [${item.id}] model mismatch`);
        assert.equal(done.fallback_used, mode.expectedFallback, `${mode.label} [${item.id}] fallback mismatch`);
        assert.ok(text.includes(item.prompt), `${mode.label} [${item.id}] missing prompt answer text: ${text}`);
        assert.equal(meta.webSearchTriggered, item.expectSearch, `${mode.label} [${item.id}] webSearchTriggered mismatch`);
        if (item.expectSearch) {
          assert.ok(serpHits >= 1, `${mode.label} [${item.id}] expected SerpApi call`);
          assert.ok(Array.isArray(done.sources) && done.sources.length >= 1, `${mode.label} [${item.id}] expected web sources`);
        }
      }
    } finally {
      globalThis.fetch = originalFetch;
      db.sqlite.close();
    }
  }
});

test('3. Reasoning-only stall (Nemotron delta.reasoning / Kimi delta.reasoning_content) recovers via tool-free retry OR MiniMax fallback without empty done', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const { token } = await createAndAuthUser(db, env, { email: 'reasoning-stall@ocong.test', plan: 'pro' });

    // 3A. Nemotron emits ONLY delta.reasoning on Round 1 (with tools) -> auto-retries without tools on same candidate and succeeds!
    let roundCalls3A = [];
    globalThis.fetch = createSerpApiAndWebMockHandler({
      onAiRequest: async (urlStr, init) => {
        assert.equal(urlStr, 'https://integrate.api.nvidia.com/v1/chat/completions');
        const body = JSON.parse(String(init?.body || '{}'));
        roundCalls3A.push({ model: body.model, hasTools: Boolean(body.tools), hasKwargs: Boolean(body.chat_template_kwargs) });
        if (roundCalls3A.length === 1) {
          assert.equal(body.tools?.length > 0, true);
          assert.deepEqual(body.chat_template_kwargs, { enable_thinking: true, force_nonempty_content: true });
          return makeSseResponse([
            { choices: [{ delta: { reasoning: 'Analyzing MayatSilicon sources carefully...' }, finish_reason: 'length' }] }
          ]);
        }
        assert.equal(body.tools, undefined, 'Tool-free recovery pass must omit tools');
        assert.equal(body.chat_template_kwargs, undefined, 'Tool-free recovery pass must disable chat_template_kwargs');
        return makeSseResponse([
          { choices: [{ delta: { content: 'MayatSilicon Kernel adalah custom kernel Xiaomi Mi A1 (tissot) yang ditemukan di GitHub & Telegram.' }, finish_reason: 'stop' }] }
        ]);
      }
    });

    const res3A = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Cari informasi tentang MayatSilicon Kernel' })
      }),
      env
    );
    assert.equal(res3A.status, 200);
    const events3A = parseSseEvents(await res3A.text());
    assert.equal(roundCalls3A.length, 2);
    assert.equal(events3A.find((e) => e.type === 'done')?.model, NEMOTRON_PRIMARY);
    assert.match(events3A.filter((e) => e.type === 'chunk').map((e) => e.text).join(''), /MayatSilicon Kernel/);

    // 3B. Primary emits reasoning_content only even after tool-free retry -> fails over cleanly to MiniMax fallback!
    const calls3B = [];
    globalThis.fetch = createSerpApiAndWebMockHandler({
      onAiRequest: async (urlStr, init) => {
        assert.equal(urlStr, 'https://integrate.api.nvidia.com/v1/chat/completions');
        const body = JSON.parse(String(init?.body || '{}'));
        calls3B.push(body.model);
        if (body.model === NEMOTRON_PRIMARY) {
          return makeSseResponse([
            { choices: [{ delta: { reasoning_content: 'Still thinking without writing content...' }, finish_reason: 'stop' }] }
          ]);
        }
        assert.equal(body.model, MINIMAX_FALLBACK);
        return makeSseResponse([
          { choices: [{ delta: { content: 'MiniMax M3.1 Flash berhasil menjawab soal MayatSilicon Kernel!' }, finish_reason: 'stop' }] }
        ]);
      }
    });

    const res3B = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Cari informasi tentang MayatSilicon Kernel' })
      }),
      env
    );
    assert.equal(res3B.status, 200);
    const events3B = parseSseEvents(await res3B.text());
    const meta3B = events3B.find((e) => e.type === 'meta');
    const done3B = events3B.find((e) => e.type === 'done');
    assert.deepEqual(calls3B, [NEMOTRON_PRIMARY, NEMOTRON_PRIMARY, MINIMAX_FALLBACK]);
    assert.equal(meta3B.model, MINIMAX_FALLBACK);
    assert.equal(done3B.model, MINIMAX_FALLBACK);
    assert.equal(done3B.fallback_used, true);
    assert.match(events3B.filter((e) => e.type === 'chunk').map((e) => e.text).join(''), /MiniMax M3\.1 Flash/);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('4. Multi-turn NVIDIA tool calling: max rounds synthesis, EOF buffer flush, non-stream JSON fallback, & unsupported kwargs retry', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const { token } = await createAndAuthUser(db, env, { email: 'tool-loop-audit@ocong.test', plan: 'pro' });

    // 4A. Model keeps calling tools past DEFAULT_NVIDIA_MAX_TOOL_ROUNDS (3) -> forces final synthesis call WITHOUT tools
    let toolLoopCalls = 0;
    globalThis.fetch = createSerpApiAndWebMockHandler({
      onAiRequest: async (urlStr, init) => {
        assert.equal(urlStr, 'https://integrate.api.nvidia.com/v1/chat/completions');
        toolLoopCalls += 1;
        const body = JSON.parse(String(init?.body || '{}'));
        if (toolLoopCalls === 1) {
          // Verify unsupported chat_template_kwargs triggers automatic retry without kwargs
          if (body.chat_template_kwargs) {
            return new Response(JSON.stringify({ detail: 'chat_template_kwargs is unsupported' }), { status: 400 });
          }
        }
        if (toolLoopCalls <= DEFAULT_NVIDIA_MAX_TOOL_ROUNDS + 2) {
          // Rounds 1..4 keep returning tool_calls until final forced tool-free round
          if (Array.isArray(body.tools) && body.tools.length > 0) {
            return makeSseResponse([
              {
                choices: [{
                  delta: {
                    reasoning_content: `Round ${toolLoopCalls} check`,
                    tool_calls: [{ index: 0, id: `call_r_${toolLoopCalls}`, type: 'function', function: { name: 'web_search', arguments: '{"query":"MayatSilicon kernel tissot"}' } }]
                  },
                  finish_reason: 'tool_calls'
                }]
              }
            ]);
          }
        }
        // Final synthesis pass MUST omit tools and include assistant + tool messages
        assert.equal(body.tools, undefined);
        assert.ok(body.messages.some((m) => m.role === 'tool' && String(m.tool_call_id || '').startsWith('call_r_')));
        return makeSseResponse([
          { choices: [{ delta: { content: 'Ringkasan final setelah tool rounds selesai.' }, finish_reason: 'stop' }] }
        ]);
      }
    });

    const res4A = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Cari informasi tentang MayatSilicon Kernel' })
      }),
      env
    );
    assert.equal(res4A.status, 200);
    const events4A = parseSseEvents(await res4A.text());
    assert.match(events4A.filter((e) => e.type === 'chunk').map((e) => e.text).join(''), /Ringkasan final setelah tool rounds selesai/);

    // 4B. Non-streaming JSON response from NVIDIA + SSE without trailing newline (EOF flush)
    globalThis.fetch = createSerpApiAndWebMockHandler({
      onAiRequest: async (urlStr) => {
        assert.equal(urlStr, 'https://integrate.api.nvidia.com/v1/chat/completions');
        return new Response(JSON.stringify({
          choices: [{
            finish_reason: 'stop',
            message: { content: 'Respons JSON non-stream dari NVIDIA berhasil dibaca.' }
          }],
          usage: { prompt_tokens: 15, completion_tokens: 10, total_tokens: 25 }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
    });
    const res4B = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Halo' })
      }),
      env
    );
    assert.equal(res4B.status, 200);
    const events4B = parseSseEvents(await res4B.text());
    assert.equal(events4B.filter((e) => e.type === 'chunk').map((e) => e.text).join(''), 'Respons JSON non-stream dari NVIDIA berhasil dibaca.');

    // 4C. SSE final chunk without trailing newline -> must still flush on EOF!
    globalThis.fetch = createSerpApiAndWebMockHandler({
      onAiRequest: async () => makeSseResponse([
        `data: ${JSON.stringify({ choices: [{ delta: { content: 'Chunk tanpa newline akhir.' }, finish_reason: 'stop' }] })}`
      ], { includeTrailingNewline: false })
    });
    const res4C = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Halo' })
      }),
      env
    );
    assert.equal(res4C.status, 200);
    const events4C = parseSseEvents(await res4C.text());
    assert.equal(events4C.filter((e) => e.type === 'chunk').map((e) => e.text).join(''), 'Chunk tanpa newline akhir.');
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('5. Pro/Admin strict routing on search error (NO silent fallback to Gemini/Groq) + explicit SSE error instead of empty done + tool exception safety', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const { token } = await createAndAuthUser(db, env, { email: 'strict-pro-error@ocong.test', plan: 'pro' });

    // 5A. Both Primary & Fallback return reasoning-only (empty text) -> NEVER emits empty done, NEVER calls Gemini/Groq, emits SSE error!
    let leakedNonNvidia = false;
    const seenModels = [];
    globalThis.fetch = createSerpApiAndWebMockHandler({
      onAiRequest: async (urlStr, init) => {
        if (/generativelanguage\.googleapis\.com|api\.groq\.com|api\.openai\.com/i.test(urlStr)) {
          leakedNonNvidia = true;
        }
        assert.equal(urlStr, 'https://integrate.api.nvidia.com/v1/chat/completions');
        const body = JSON.parse(String(init?.body || '{}'));
        seenModels.push(body.model);
        return makeSseResponse([
          { choices: [{ delta: { reasoning_content: 'Thinking only, empty answer.' }, finish_reason: 'stop' }] }
        ]);
      }
    });

    const res5A = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Cari informasi tentang MayatSilicon Kernel' })
      }),
      env
    );
    assert.equal(res5A.status, 200);
    const events5A = parseSseEvents(await res5A.text());
    assert.equal(leakedNonNvidia, false, 'Pro/Admin MUST NEVER silently fall back to Gemini/Groq/OpenAI');
    assert.ok(seenModels.includes(NEMOTRON_PRIMARY) && seenModels.includes(MINIMAX_FALLBACK));
    assert.equal(events5A.find((e) => e.type === 'done'), undefined, 'MUST NOT emit empty done event');
    const errEvt5A = events5A.find((e) => e.type === 'error');
    assert.ok(errEvt5A && errEvt5A.error && !errEvt5A.error.includes(TEST_NVIDIA_KEY));

    // 5B. Tool execution throwing unexpectedly is caught safely in tool-registry
    const toolRes = await executeRegisteredToolCall({
      name: 'web_search',
      argumentsInput: '{"query":"MayatSilicon"}',
      env,
      fetchImpl: async () => { throw new Error('Simulated socket error'); }
    });
    assert.equal(toolRes.ok, false);
    assert.ok(toolRes.content);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('6. Parity check: server.ts and frontend/script.js contain synchronized NVIDIA search/stream/error safeguards', () => {
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const workerSource = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/backend/worker.js'), 'utf8');
  const scriptSource = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/frontend/script.js'), 'utf8');

  for (const symbol of [
    'NVIDIA_DIAGNOSTIC_CODES',
    'callNvidiaRoundCompletion',
    'canRetryToolFreeSameModel',
    'parseNonStreamingNvidiaCompletion',
    'normalizeAssistantToolCalls',
    'final_output_guard'
  ]) {
    assert.ok(workerSource.includes(symbol), `worker.js missing ${symbol}`);
    assert.ok(serverSource.includes(symbol), `server.ts missing ${symbol}`);
  }

  assert.ok(scriptSource.includes('sawDoneEvent'));
  assert.ok(scriptSource.includes('Model NVIDIA'));
});
