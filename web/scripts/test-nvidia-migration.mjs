import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import workerModule from '../chat-ocong/backend/worker.js';
import {
  DEFAULT_NVIDIA_BASE_URL,
  DEFAULT_NVIDIA_PRIMARY_MODEL,
  DEFAULT_NVIDIA_IMAGE_MODEL,
  DEFAULT_NVIDIA_FALLBACK_MODEL,
  DEFAULT_NVIDIA_FALLBACK_2_MODEL,
  resolveNvidiaBaseUrl,
  resolveNvidiaConfig,
  getMissingNvidiaConfigError,
  resolveTierProviderOrder,
  buildNvidiaMessages,
  buildNvidiaChatPayload,
  detectNvidiaUnsupportedCapability,
  extractNvidiaJsonResponse,
  parseNvidiaErrorResponse
} from '../chat-ocong/backend/nvidia-provider.js';
import {
  DEFAULT_GROQ_MODEL_PRIMARY,
  resolveGroqConfig
} from '../chat-ocong/backend/groq-provider.js';
import {
  DEFAULT_GEMINI_MODEL_FALLBACK,
  resolveGeminiConfig
} from '../chat-ocong/backend/gemini-provider.js';
import {
  resolveProviderCandidates,
  shouldTriggerFailover,
  buildSafeProviderStatus,
  logAiProviderTelemetry,
  resetAllCircuitsForTesting
} from '../chat-ocong/backend/ai-failover.js';
import { redactAllProviderSecrets } from '../chat-ocong/backend/web-search-provider.js';

const TEST_JWT_SECRET = 'test-jwt-secret-multi-provider-0123456789';
const WORKER_ORIGIN = 'https://chat-ocong-worker.fadlan29fadillah.workers.dev';
const WEBSITE_ORIGIN = 'https://chat-ocongai.netlify.app';
const TEST_NVIDIA_KEY = 'nvapi-test-secret-sentinel-987654321';
const TEST_NVIDIA_PRIMARY = 'nvidia/nemotron-3-ultra-550b-a55b';
const TEST_NVIDIA_IMAGE = 'moonshotai/kimi-k3.1-pro';
const TEST_NVIDIA_FALLBACK = 'minimaxai/minimax-m3.1-flash';
const TEST_NVIDIA_FALLBACK_2 = 'z-ai/glm-5.3-flash';
const TEST_GROQ_KEY = 'gsk_groq_sentinel_123456';
const TEST_GROQ_PRIMARY = 'qwen/qwen3.8-27b';
const TEST_OPENAI_KEY = 'sk-openai-sentinel-123456';
const TEST_GEMINI_KEY = 'AIzaSyTestGeminiSentinel123456';
const TEST_GEMINI_FALLBACK = 'gemini-3.5-flash-lite';
const TEST_LANGSEARCH_KEY = 'ls-test-sentinel-123456';

const SCHEMA_SQL = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/backend/schema.sql'), 'utf8');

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
    ADMIN_EMAILS: 'admin@ocong.test',
    ADMIN_PASSWORD: 'test-admin-password-nvidia',
    GOOGLE_WEB_CLIENT_ID: '490492976996-lfjolc5n6j0u1ftq18k28oefgondu8j7.apps.googleusercontent.com',
    GOOGLE_ANDROID_CLIENT_ID: '490492976996-f9j2cdltlghl5bvrm582qb870c8tacm9.apps.googleusercontent.com',
    NVIDIA_API_KEY: TEST_NVIDIA_KEY,
    NVIDIA_BASE_URL: DEFAULT_NVIDIA_BASE_URL,
    NVIDIA_MODEL_PRIMARY: TEST_NVIDIA_PRIMARY,
    NVIDIA_MODEL_IMAGE: TEST_NVIDIA_IMAGE,
    NVIDIA_MODEL_FALLBACK: TEST_NVIDIA_FALLBACK,
    NVIDIA_MODEL_FALLBACK_2: TEST_NVIDIA_FALLBACK_2,
    GROQ_API_KEY: TEST_GROQ_KEY,
    GROQ_MODEL_PRIMARY: TEST_GROQ_PRIMARY,
    GROQ_MODEL: TEST_GROQ_PRIMARY,
    OPENAI_API_KEY: TEST_OPENAI_KEY,
    OPENAI_MODEL: 'gpt-6-luna',
    GEMINI_API_KEY: TEST_GEMINI_KEY,
    GEMINI_MODEL_FALLBACK: TEST_GEMINI_FALLBACK,
    GEMINI_FALLBACK_MODEL: TEST_GEMINI_FALLBACK,
    GEMINI_MODEL: TEST_GEMINI_FALLBACK,
    ...overrides
  };
}

function makeSseResponse(chunks) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const item of chunks) {
        const line = typeof item === 'string' ? item : `data: ${JSON.stringify(item)}\n\n`;
        controller.enqueue(encoder.encode(line));
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    }
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' }
  });
}

function makeBrokenStreamResponse(chunksBeforeError, errorMsg = 'Upstream connection reset') {
  const encoder = new TextEncoder();
  let idx = 0;
  const stream = new ReadableStream({
    pull(controller) {
      if (idx < chunksBeforeError.length) {
        const item = chunksBeforeError[idx++];
        const line = typeof item === 'string' ? item : `data: ${JSON.stringify(item)}\n\n`;
        controller.enqueue(encoder.encode(line));
        return;
      }
      controller.error(new Error(errorMsg));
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

async function createAndAuthUser(db, env, { email, password = 'Password123!', plan = 'free', username = 'User Test' }) {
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
  assert.equal(loginRes.status, 200, `Login failed: ${JSON.stringify(loginData)}`);
  return {
    token: loginData.token,
    user: loginData.user
  };
}

async function authAdminUser(db, env) {
  await createAndAuthUser(db, env, {
    email: 'admin@ocong.test',
    plan: 'free',
    username: 'Admin Ocong'
  });
  const res = await workerModule.fetch(
    new Request(`${WORKER_ORIGIN}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN },
      body: JSON.stringify({ email: 'admin@ocong.test', password: 'test-admin-password-nvidia' })
    }),
    env
  );
  const data = await res.json();
  assert.equal(res.status, 200);
  return { token: data.token, user: data.user };
}

test('1. Plan routing & model identity: Free -> Groq/Gemini; Pro & Admin -> Nemotron text + Kimi image + MiniMax/GLM 2-level fallback', () => {
  resetAllCircuitsForTesting();
  assert.equal(DEFAULT_NVIDIA_PRIMARY_MODEL, 'nvidia/nemotron-3-ultra-550b-a55b');
  assert.equal(DEFAULT_NVIDIA_IMAGE_MODEL, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.equal(DEFAULT_NVIDIA_FALLBACK_MODEL, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.equal(DEFAULT_NVIDIA_FALLBACK_2_MODEL, 'z-ai/glm-5.3-flash');
  assert.equal(DEFAULT_GROQ_MODEL_PRIMARY, 'qwen/qwen3.8-27b');
  assert.equal(DEFAULT_GEMINI_MODEL_FALLBACK, 'gemini-3.5-flash-lite');

  const freeRes = resolveProviderCandidates({
    isAdminAI: false,
    isProPlan: false,
    env: {
      GROQ_API_KEY: TEST_GROQ_KEY,
      GEMINI_API_KEY: TEST_GEMINI_KEY,
      OPENAI_API_KEY: TEST_OPENAI_KEY,
      NVIDIA_API_KEY: TEST_NVIDIA_KEY
    }
  });
  assert.equal(freeRes.verifiedPlan, 'free');
  assert.deepEqual(freeRes.candidates, [
    { provider: 'groq', model: 'qwen/qwen3.8-27b', role: 'primary' },
    { provider: 'gemini', model: 'gemini-3.5-flash-lite', role: 'fallback' }
  ]);

  const freeOnlyGroq = resolveTierProviderOrder({
    isAdminAI: false,
    isProPlan: false,
    env: { GROQ_API_KEY: TEST_GROQ_KEY }
  });
  assert.deepEqual(freeOnlyGroq, ['groq']);

  const proRes = resolveProviderCandidates({
    isAdminAI: false,
    isProPlan: true,
    hasImageAttachments: false,
    env: {
      NVIDIA_API_KEY: TEST_NVIDIA_KEY,
      OPENAI_API_KEY: TEST_OPENAI_KEY,
      GEMINI_API_KEY: TEST_GEMINI_KEY,
      GROQ_API_KEY: TEST_GROQ_KEY
    }
  });
  const adminRes = resolveProviderCandidates({
    isAdminAI: true,
    isProPlan: false,
    hasImageAttachments: false,
    env: {
      NVIDIA_API_KEY: TEST_NVIDIA_KEY,
      OPENAI_API_KEY: TEST_OPENAI_KEY,
      GEMINI_API_KEY: TEST_GEMINI_KEY,
      GROQ_API_KEY: TEST_GROQ_KEY
    }
  });
  assert.equal(proRes.verifiedPlan, 'pro');
  assert.equal(adminRes.verifiedPlan, 'admin');
  assert.deepEqual(proRes.candidates, [
    { provider: 'nvidia', model: 'nvidia/nemotron-3-ultra-550b-a55b', role: 'primary' },
    { provider: 'nvidia', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b', role: 'fallback' },
    { provider: 'nvidia', model: 'z-ai/glm-5.3-flash', role: 'fallback' }
  ]);
  assert.deepEqual(adminRes.candidates, proRes.candidates, 'Pro and Admin must have identical provider+model candidates');

  const imageRes = resolveProviderCandidates({
    isAdminAI: false,
    isProPlan: true,
    hasImageAttachments: true,
    env: { NVIDIA_API_KEY: TEST_NVIDIA_KEY }
  });
  assert.deepEqual(imageRes.candidates, [
    { provider: 'nvidia', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b', role: 'primary' },
    { provider: 'nvidia', model: 'z-ai/glm-5.3-flash', role: 'fallback' }
  ]);

  // Missing NVIDIA_API_KEY -> empty order (never silent GPT/Free fallback)
  assert.deepEqual(
    resolveProviderCandidates({
      isAdminAI: true,
      isProPlan: false,
      env: { OPENAI_API_KEY: TEST_OPENAI_KEY, GEMINI_API_KEY: TEST_GEMINI_KEY, GROQ_API_KEY: TEST_GROQ_KEY }
    }).candidates,
    []
  );

  // NVIDIA_MODEL_PRO / NVIDIA_MODEL_ADMIN must NEVER be honored
  const cfg = resolveNvidiaConfig({
    NVIDIA_API_KEY: TEST_NVIDIA_KEY,
    NVIDIA_MODEL_PRO: 'other/pro-model',
    NVIDIA_MODEL_ADMIN: 'other/admin-model'
  });
  assert.equal(cfg.primaryModel, 'nvidia/nemotron-3-ultra-550b-a55b');
  assert.equal(cfg.imageModel, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.equal(cfg.fallbackModel, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.equal(cfg.fallback2Model, 'z-ai/glm-5.3-flash');

  // Explicit fallback policy only honors NVIDIA_FALLBACK_PROVIDER
  const proExplicitFallback = resolveProviderCandidates({
    isAdminAI: false,
    isProPlan: true,
    env: {
      NVIDIA_API_KEY: TEST_NVIDIA_KEY,
      GEMINI_API_KEY: TEST_GEMINI_KEY,
      NVIDIA_FALLBACK_PROVIDER: 'gemini'
    }
  });
  assert.deepEqual(proExplicitFallback.candidates, [
    { provider: 'nvidia', model: 'nvidia/nemotron-3-ultra-550b-a55b', role: 'primary' },
    { provider: 'nvidia', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b', role: 'fallback' },
    { provider: 'nvidia', model: 'z-ai/glm-5.3-flash', role: 'fallback' },
    { provider: 'gemini', model: 'gemini-3.5-flash-lite', role: 'fallback' }
  ]);
});

test('2. Failover decision matrix, adapters, URL/capability validation, and safe telemetry logging', () => {
  assert.equal(resolveNvidiaBaseUrl(''), 'https://integrate.api.nvidia.com/v1');
  assert.equal(resolveNvidiaBaseUrl('http://127.0.0.1:8080/v1'), 'http://127.0.0.1:8080/v1');
  assert.equal(resolveNvidiaBaseUrl('http://169.254.169.254/latest'), 'https://integrate.api.nvidia.com/v1');
  assert.equal(resolveNvidiaBaseUrl('https://10.0.0.5/v1'), 'https://integrate.api.nvidia.com/v1');

  const groqCfg = resolveGroqConfig({ GROQ_API_KEY: TEST_GROQ_KEY });
  assert.equal(groqCfg.primaryModel, 'qwen/qwen3.8-27b');
  const geminiCfg = resolveGeminiConfig({ GEMINI_API_KEY: TEST_GEMINI_KEY });
  assert.equal(geminiCfg.fallbackModel, 'gemini-3.5-flash-lite');

  const messages = buildNvidiaMessages({
    systemPrompt: 'System prompt Ocong',
    historyMessages: [
      { role: 'user', content: 'Halo' },
      { role: 'model', content: 'Apaan?' },
      { role: 'user', content: 'Cek screenshot ini' }
    ],
    mediaParts: [{ name: 'err.png', mimeType: 'image/png', mediaKind: 'image', dataBase64: 'AAAA' }]
  });
  assert.equal(messages[0].role, 'system');
  assert.equal(messages[2].role, 'assistant');
  assert.ok(Array.isArray(messages[3].content));

  const payload = buildNvidiaChatPayload({ model: TEST_NVIDIA_PRIMARY, messages, stream: true });
  assert.equal(payload.model, TEST_NVIDIA_PRIMARY);
  assert.equal(payload.stream, true);
  assert.equal(detectNvidiaUnsupportedCapability(400, '{"detail":"tools are not supported by this model"}'), 'tools');
  assert.equal(detectNvidiaUnsupportedCapability(422, '{"error":{"message":"response_format json_object is unsupported"}}'), 'response_format');
  assert.equal(detectNvidiaUnsupportedCapability(400, '{"detail":"image_url multimodal input not supported"}'), 'image_url');
  assert.deepEqual(extractNvidiaJsonResponse('<think>reasoning</think>\n```json\n{"ok":true,"count":2}\n```'), { ok: true, count: 2 });

  // Failover decision matrix checks
  const nvPrimary = { provider: 'nvidia', model: TEST_NVIDIA_PRIMARY, role: 'primary' };
  const nvFallback = { provider: 'nvidia', model: TEST_NVIDIA_FALLBACK, role: 'fallback' };
  const groqPrimary = { provider: 'groq', model: TEST_GROQ_PRIMARY, role: 'primary' };
  const geminiFallback = { provider: 'gemini', model: TEST_GEMINI_FALLBACK, role: 'fallback' };

  assert.equal(shouldTriggerFailover({ currentCandidate: nvPrimary, nextCandidate: nvFallback, failureResult: { errorCategory: 'rate_limit' } }).failover, true);
  assert.equal(shouldTriggerFailover({ currentCandidate: nvPrimary, nextCandidate: nvFallback, failureResult: { errorCategory: 'server_error' } }).failover, true);
  assert.equal(shouldTriggerFailover({ currentCandidate: nvPrimary, nextCandidate: nvFallback, failureResult: { errorCategory: 'not_found' } }).failover, true);
  assert.equal(shouldTriggerFailover({ currentCandidate: nvPrimary, nextCandidate: nvFallback, failureResult: { errorCategory: 'timeout' } }).failover, true);
  assert.equal(shouldTriggerFailover({ currentCandidate: nvPrimary, nextCandidate: nvFallback, failureResult: { errorCategory: 'auth' } }).failover, false);
  assert.equal(shouldTriggerFailover({ currentCandidate: groqPrimary, nextCandidate: geminiFallback, failureResult: { errorCategory: 'auth' } }).failover, true);
  assert.equal(shouldTriggerFailover({ currentCandidate: nvPrimary, nextCandidate: nvFallback, failureResult: { errorCategory: 'stream_error' }, partialOutputEmitted: true }).failover, false);
  assert.equal(shouldTriggerFailover({ currentCandidate: nvPrimary, nextCandidate: nvFallback, failureResult: { errorCategory: 'aborted' }, userAborted: true }).failover, false);

  assert.deepEqual(buildSafeProviderStatus({ provider: 'nvidia', model: TEST_NVIDIA_FALLBACK, fallbackUsed: true }), {
    provider: 'nvidia',
    model: TEST_NVIDIA_FALLBACK,
    fallback_used: true
  });

  // Telemetry sanitization check: secrets and prompt contents never appear
  const originalWarn = console.warn;
  let capturedLog = '';
  console.warn = (msg) => { capturedLog = String(msg); };
  try {
    const entry = logAiProviderTelemetry({
      plan: 'pro',
      provider: 'nvidia',
      model: TEST_NVIDIA_PRIMARY,
      role: 'primary',
      fallbackUsed: true,
      fallbackReason: `rate_limit ${TEST_NVIDIA_KEY}`,
      httpStatus: 429,
      durationMs: 120,
      stream: true,
      outcome: 'fallback_triggered',
      env: { NVIDIA_API_KEY: TEST_NVIDIA_KEY }
    });
    assert.equal(entry.fallback_used, true);
    assert.ok(!capturedLog.includes(TEST_NVIDIA_KEY), 'Telemetry logs must redact API keys');
    assert.equal(Object.prototype.hasOwnProperty.call(entry, 'prompt'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(entry, 'token'), false);
  } finally {
    console.warn = originalWarn;
  }
});

test('3. Free account: Groq Primary succeeds (fallback_used=false) & ignores spoofed provider/plan, and auto-failovers to Gemini Fallback on 429/401/5xx', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db, { NVIDIA_API_KEY: '' });
  const originalFetch = globalThis.fetch;

  try {
    const { token } = await createAndAuthUser(db, env, { email: 'free-user@ocong.test', plan: 'free' });

    // 3A. Groq primary succeeds
    const calledUrlsA = [];
    globalThis.fetch = async (url, init) => {
      calledUrlsA.push(String(url));
      const body = JSON.parse(String(init?.body || '{}'));
      if (String(url).includes('api.groq.com')) {
        assert.equal(body.model, 'qwen/qwen3.8-27b');
        assert.match(body.messages[0].content, /(Lo|Lu) adalah Ocong AI FREE/);
        return makeSseResponse([
          { choices: [{ delta: { content: 'Santai bangsat, ini jawaban Free dari Groq.' } }], usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 } }
        ]);
      }
      throw new Error(`Unexpected fetch for Free primary test: ${url}`);
    };

    const resA = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Halo Ocong, apa kabar?', provider: 'nvidia', plan: 'pro', role: 'admin' })
      }),
      env
    );
    assert.equal(resA.status, 200);
    const eventsA = parseSseEvents(await resA.text());
    const metaA = eventsA.find((e) => e.type === 'meta');
    const doneA = eventsA.find((e) => e.type === 'done');
    assert.equal(metaA.provider, 'groq');
    assert.equal(metaA.model, 'qwen/qwen3.8-27b');
    assert.equal(metaA.fallback_used, false);
    assert.equal(doneA.provider, 'groq');
    assert.equal(doneA.fallback_used, false);
    assert.equal(doneA.plan, 'free');
    assert.ok(calledUrlsA.every((u) => u.includes('api.groq.com')));

    // 3B. Groq returns 429 -> automatic failover to Gemini (gemini-3.5-flash-lite), fallback_used=true
    const calledUrlsB = [];
    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      calledUrlsB.push(urlStr);
      if (urlStr.includes('api.groq.com')) {
        return new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), { status: 429 });
      }
      if (urlStr.includes('generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent')) {
        return makeSseResponse([
          { candidates: [{ content: { parts: [{ text: 'Fallback Gemini jalan mulus, anjing!' }] } }], usageMetadata: { promptTokenCount: 15, candidatesTokenCount: 9, totalTokenCount: 24 } }
        ]);
      }
      throw new Error(`Unexpected URL during Free failover: ${urlStr}`);
    };

    const resB = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Tes failover Free ke Gemini dong' })
      }),
      env
    );
    assert.equal(resB.status, 200);
    const eventsB = parseSseEvents(await resB.text());
    const metaB = eventsB.find((e) => e.type === 'meta');
    const doneB = eventsB.find((e) => e.type === 'done');
    assert.equal(metaB.provider, 'gemini');
    assert.equal(metaB.model, 'gemini-3.5-flash-lite');
    assert.equal(metaB.fallback_used, true);
    assert.equal(doneB.provider, 'gemini');
    assert.equal(doneB.model, 'gemini-3.5-flash-lite');
    assert.equal(doneB.fallback_used, true);
    assert.equal(eventsB.filter((e) => e.type === 'chunk').map((e) => e.text).join(''), 'Fallback Gemini jalan mulus, anjing!');
    assert.equal(calledUrlsB.filter((u) => u.includes('api.groq.com')).length, 1);
    assert.equal(calledUrlsB.filter((u) => u.includes('generativelanguage.googleapis.com')).length, 1);

    // 3C. Groq 401/403 -> cross-provider single failover to Gemini without loop
    let groq401Hits = 0;
    let geminiHitsAfter401 = 0;
    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes('api.groq.com')) {
        groq401Hits += 1;
        return new Response(JSON.stringify({ error: { message: 'Invalid API Key' } }), { status: 401 });
      }
      if (urlStr.includes('generativelanguage.googleapis.com')) {
        geminiHitsAfter401 += 1;
        return makeSseResponse([{ candidates: [{ content: { parts: [{ text: 'Saved by Gemini.' }] } }] }]);
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };
    const resC = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Tes auth error Groq' })
      }),
      env
    );
    assert.equal(resC.status, 200);
    const eventsC = parseSseEvents(await resC.text());
    assert.equal(groq401Hits, 1);
    assert.equal(geminiHitsAfter401, 1);
    assert.equal(eventsC.find((e) => e.type === 'done').fallback_used, true);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('4. Pro & Admin: Image attaches route directly to Kimi K3.1 Pro, text routes to Nemotron 3 Ultra (fallback_used=false), preserves history & regenerate/edit', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const proAuth = await createAndAuthUser(db, env, { email: 'pro-user@ocong.test', plan: 'pro' });
    const adminAuth = await authAdminUser(db, env);
    const proModelsSeen = [];
    const adminModelsSeen = [];

    globalThis.fetch = async (url, init) => {
      const urlStr = String(url);
      if (urlStr !== 'https://integrate.api.nvidia.com/v1/chat/completions') {
        throw new Error(`Pro/Admin must NOT call non-NVIDIA provider: ${urlStr}`);
      }
      const body = JSON.parse(String(init?.body || '{}'));
      if (body.messages[0].content.includes('ADMIN MODE')) {
        assert.equal(body.model, TEST_NVIDIA_PRIMARY);
        adminModelsSeen.push(body.model);
        return makeSseResponse([
          { choices: [{ delta: { content: 'Respon Admin OK.' } }], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } }
        ]);
      }
      assert.equal(body.model, TEST_NVIDIA_IMAGE);
      proModelsSeen.push(body);
      return makeSseResponse([
        { choices: [{ delta: { reasoning_content: 'Mikir dulu bentar...' } }] },
        { choices: [{ delta: { content: 'Nih jawaban Pro dari ' } }] },
        { choices: [{ delta: { content: 'Kimi K3.1 Pro.' } }], usage: { prompt_tokens: 45, completion_tokens: 15, completion_tokens_details: { reasoning_tokens: 5 }, total_tokens: 60 } }
      ]);
    };

    const resPro = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proAuth.token}` },
        body: JSON.stringify({
          message: 'Bikinin fungsi Fibonacci JS dong',
          provider: 'openai',
          attachments: [{ name: 'ref.png', mimeType: 'image/png', dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }]
        })
      }),
      env
    );
    assert.equal(resPro.status, 200);
    const proEvents = parseSseEvents(await resPro.text());
    const proMeta = proEvents.find((e) => e.type === 'meta');
    const proDone = proEvents.find((e) => e.type === 'done');
    assert.equal(proMeta.provider, 'nvidia');
    assert.equal(proMeta.model, TEST_NVIDIA_IMAGE);
    assert.equal(proMeta.fallback_used, false);
    assert.equal(proDone.model, TEST_NVIDIA_IMAGE);
    assert.equal(proDone.fallback_used, false);
    assert.equal(proEvents.filter((e) => e.type === 'chunk').map((e) => e.text).join(''), 'Nih jawaban Pro dari Kimi K3.1 Pro.');
    assert.match(proModelsSeen[0].messages[0].content, /Ocong AI PREMIUM/);

    // Admin call (text-only -> Nemotron 3 Ultra) + Regenerate + Edit
    const resAdmin = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${adminAuth.token}` },
        body: JSON.stringify({ message: 'Audit sistem' })
      }),
      env
    );
    assert.equal(resAdmin.status, 200);
    const adminEvents = parseSseEvents(await resAdmin.text());
    const adminDone = adminEvents.find((e) => e.type === 'done');
    const adminMeta = adminEvents.find((e) => e.type === 'meta');
    assert.equal(adminDone.provider, 'nvidia');
    assert.equal(adminDone.model, TEST_NVIDIA_PRIMARY);
    assert.equal(adminDone.fallback_used, false);
    assert.deepEqual(adminModelsSeen, [TEST_NVIDIA_PRIMARY]);

    const resRegen = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${adminAuth.token}` },
        body: JSON.stringify({ conversationId: adminDone.conversationId, regenerateMessageId: adminDone.assistantMessageId, message: 'Audit sistem' })
      }),
      env
    );
    assert.equal(resRegen.status, 200);
    await resRegen.text();

    const resEdit = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${adminAuth.token}` },
        body: JSON.stringify({ conversationId: adminDone.conversationId, editMessageId: adminMeta.userMessageId, message: 'Audit sistem v2' })
      }),
      env
    );
    assert.equal(resEdit.status, 200);
    await resEdit.text();
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('5. Failover simulations on Pro/Admin: 429, 500-599, 404, timeout, pre-output stream failure -> minimaxai/minimax-m3.1-flash (fallback_used=true)', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const proAuth = await createAndAuthUser(db, env, { email: 'pro-failover@ocong.test', plan: 'pro' });
    const adminAuth = await authAdminUser(db, env);

    const failureModes = [
      { name: 'HTTP 429', responder: () => new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), { status: 429 }) },
      { name: 'HTTP 503', responder: () => new Response(JSON.stringify({ error: { message: 'Service unavailable' } }), { status: 503 }) },
      { name: 'HTTP 404 model unavailable', responder: () => new Response(JSON.stringify({ error: { message: 'Model not found' } }), { status: 404 }) },
      { name: 'Timeout/network error', responder: () => { throw new Error('AbortError: request timed out'); } },
      { name: 'Empty stream pre-output', responder: () => makeSseResponse([{ choices: [{ delta: {} }] }]) },
      { name: 'Pre-output stream drop', responder: () => makeBrokenStreamResponse([], 'Socket dropped before first token') }
    ];

    for (const mode of failureModes) {
      resetAllCircuitsForTesting();
      const modelsCalled = [];
      globalThis.fetch = async (url, init) => {
        const urlStr = String(url);
        assert.equal(urlStr, 'https://integrate.api.nvidia.com/v1/chat/completions', `${mode.name}: must stay on NVIDIA NIM`);
        const body = JSON.parse(String(init?.body || '{}'));
        modelsCalled.push(body.model);
        if (body.model === TEST_NVIDIA_PRIMARY) {
          return mode.responder();
        }
        assert.equal(body.model, TEST_NVIDIA_FALLBACK);
        return makeSseResponse([
          { choices: [{ delta: { content: `Fallback sukses (${mode.name})` } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }
        ]);
      };

      const token = mode.name === 'HTTP 429' ? adminAuth.token : proAuth.token;
      const res = await workerModule.fetch(
        new Request(`${WORKER_ORIGIN}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
          body: JSON.stringify({ message: `Simulasi ${mode.name}` })
        }),
        env
      );
      assert.equal(res.status, 200, `${mode.name} failed with HTTP ${res.status}`);
      const events = parseSseEvents(await res.text());
      const meta = events.find((e) => e.type === 'meta');
      const done = events.find((e) => e.type === 'done');
      assert.deepEqual(modelsCalled, [TEST_NVIDIA_PRIMARY, TEST_NVIDIA_FALLBACK], `${mode.name} must try Primary then Fallback`);
      assert.equal(meta.provider, 'nvidia');
      assert.equal(meta.model, TEST_NVIDIA_FALLBACK);
      assert.equal(meta.fallback_used, true);
      assert.equal(done.provider, 'nvidia');
      assert.equal(done.model, TEST_NVIDIA_FALLBACK);
      assert.equal(done.fallback_used, true);
      assert.equal(events.filter((e) => e.type === 'chunk').map((e) => e.text).join(''), `Fallback sukses (${mode.name})`);
    }
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('6. Mid-stream protection & user abort: NO fallback mixing after partial output, NO failover on AbortSignal, NO retry loop on 401/403, clean failure when all 3 NVIDIA models fail', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const { token } = await createAndAuthUser(db, env, { email: 'guardrails@ocong.test', plan: 'pro' });

    // 6A. Partial output emitted before stream drop -> MUST NOT splice fallback text onto partial text
    const partialModelsCalled = [];
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      partialModelsCalled.push(body.model);
      return makeBrokenStreamResponse([
        { choices: [{ delta: { content: 'Sebagian jawaban awal...' } }] }
      ], 'Upstream stream disconnected mid-way');
    };
    const resPartial = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Test mid-stream drop after partial text' })
      }),
      env
    );
    assert.equal(resPartial.status, 200);
    const partialEvents = parseSseEvents(await resPartial.text());
    const errEvent = partialEvents.find((e) => e.type === 'error');
    assert.deepEqual(partialModelsCalled, [TEST_NVIDIA_PRIMARY], 'Must NOT invoke fallback after partial output already streamed');
    assert.equal(partialEvents.filter((e) => e.type === 'chunk').map((e) => e.text).join(''), 'Sebagian jawaban awal...');
    assert.equal(errEvent.partial, true);
    assert.equal(errEvent.fallback_used, false);

    // 6B. User AbortSignal -> never triggers failover
    const ac = new AbortController();
    ac.abort();
    let abortedFetched = false;
    globalThis.fetch = async () => {
      abortedFetched = true;
      return new Response('should not run', { status: 500 });
    };
    const abortedRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Test abort' }),
        signal: ac.signal
      }),
      env
    );
    assert.equal(abortedRes.status, 499);
    assert.equal(abortedFetched, false);

    // 6C. HTTP 401/403 same-key NVIDIA auth error -> stops immediately after 1 attempt without retry loop or leaking key
    for (const status of [401, 403]) {
      resetAllCircuitsForTesting();
      let authHits = 0;
      let nonNvidiaCalled = false;
      globalThis.fetch = async (url) => {
        if (!String(url).includes('integrate.api.nvidia.com')) nonNvidiaCalled = true;
        authHits += 1;
        return new Response(JSON.stringify({ error: { message: `Auth error ${status} Bearer ${TEST_NVIDIA_KEY}` } }), { status });
      };
      const authRes = await workerModule.fetch(
        new Request(`${WORKER_ORIGIN}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
          body: JSON.stringify({ message: `Test auth ${status}` })
        }),
        env
      );
      assert.equal(authRes.status, status);
      const authBody = await authRes.text();
      assert.equal(authHits, 1, `HTTP ${status} on same provider key must NOT loop-retry or waste fallback attempt`);
      assert.equal(nonNvidiaCalled, false);
      assert.ok(!authBody.includes(TEST_NVIDIA_KEY));
    }

    // 6D. All 3 NVIDIA models (Primary -> Fallback 1 -> Fallback 2) fail -> clean 502 error, NO silent fallback to Free/OpenAI
    resetAllCircuitsForTesting();
    const bothCalledModels = [];
    let leakedToOtherProvider = false;
    globalThis.fetch = async (url, init) => {
      if (!String(url).includes('integrate.api.nvidia.com')) {
        leakedToOtherProvider = true;
      }
      const body = JSON.parse(String(init?.body || '{}'));
      bothCalledModels.push(body.model);
      return new Response(JSON.stringify({ error: { message: `Overload ${TEST_NVIDIA_KEY}` } }), { status: 503 });
    };
    const bothFailRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Test all NVIDIA models fail' })
      }),
      env
    );
    assert.equal(bothFailRes.status, 502);
    const bothFailText = await bothFailRes.text();
    assert.deepEqual(bothCalledModels, [TEST_NVIDIA_PRIMARY, TEST_NVIDIA_FALLBACK, TEST_NVIDIA_FALLBACK_2]);
    assert.equal(leakedToOtherProvider, false);
    assert.ok(!bothFailText.includes(TEST_NVIDIA_KEY));
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('7. NVIDIA NIM + External RAG + LangSearch Web Search + Deep Research + Multi-Turn Tool Calling + tools-unsupported fallback', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db, { LANGSEARCH_API_KEY: TEST_LANGSEARCH_KEY });
  const originalFetch = globalThis.fetch;

  try {
    const { token } = await createAndAuthUser(db, env, { email: 'research-pro@ocong.test', plan: 'pro' });

    await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/rag/documents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          title: 'Internal Runbook MayatSilicon',
          content: 'Internal telemetry notes: target hardware codename tissot Xiaomi Mi A1 uses custom kernel tree MayatSilicon.'
        })
      }),
      env
    );

    let nvidiaRound = 0;
    globalThis.fetch = async (url, init) => {
      const urlStr = String(url);
      if (urlStr === 'https://api.langsearch.com/v1/web-search') {
        return new Response(JSON.stringify({
          code: 200,
          data: {
            webPages: {
              value: [
                {
                  name: 'MayatSilicon Kernel GitHub',
                  url: 'https://github.com/MayatSilicon/android_kernel_xiaomi_tissot',
                  snippet: 'Custom kernel repository for Xiaomi Mi A1 (tissot) maintained by MayatSilicon.',
                  dateLastCrawled: '2026-10-01'
                }
              ]
            }
          }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (urlStr.startsWith('https://github.com/MayatSilicon') || urlStr.startsWith('https://api.github.com/')) {
        return new Response('<html><head><title>MayatSilicon/android_kernel_xiaomi_tissot</title></head><body>Custom kernel for tissot Xiaomi Mi A1.</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' }
        });
      }
      if (urlStr === 'https://integrate.api.nvidia.com/v1/chat/completions') {
        nvidiaRound += 1;
        const body = JSON.parse(String(init?.body || '{}'));
        if (nvidiaRound === 1) {
          assert.equal(body.model, TEST_NVIDIA_PRIMARY);
          assert.match(body.messages[0].content, /RAG SOURCE|Internal Runbook MayatSilicon/i);
          assert.ok(Array.isArray(body.tools) && body.tools.some((t) => t.function?.name === 'web_search'));
          return makeSseResponse([
            {
              choices: [{
                delta: {
                  reasoning_content: 'Perlu cek detail tambahan lewat tool web_search.',
                  tool_calls: [{ index: 0, id: 'call_ws_1', type: 'function', function: { name: 'web_search', arguments: '{"query":"MayatSilicon ' } }]
                }
              }]
            },
            {
              choices: [{
                delta: {
                  tool_calls: [{ index: 0, function: { arguments: 'tissot github"}' } }]
                }
              }]
            }
          ]);
        }
        return makeSseResponse([
          { choices: [{ delta: { content: 'MayatSilicon ngembangin kernel tissot untuk Xiaomi Mi A1.' } }], usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 } }
        ]);
      }
      return new Response('Not mocked', { status: 404 });
    };

    const res = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Riset mendalam tentang MayatSilicon tissot di dokumen dan internet terbaru dong' })
      }),
      env
    );
    assert.equal(res.status, 200);
    const events = parseSseEvents(await res.text());
    const done = events.find((e) => e.type === 'done');
    const meta = events.find((e) => e.type === 'meta');
    assert.equal(nvidiaRound, 2);
    assert.equal(done.provider, 'nvidia');
    assert.equal(done.model, TEST_NVIDIA_PRIMARY);
    assert.equal(meta.ragStatus, 'ok');

    // Parameter normalization when tools rejected with HTTP 400 -> retries once without tools on same candidate
    let toolRejectCalls = 0;
    globalThis.fetch = async (url, init) => {
      if (String(url) === 'https://integrate.api.nvidia.com/v1/chat/completions') {
        toolRejectCalls += 1;
        const body = JSON.parse(String(init?.body || '{}'));
        if (toolRejectCalls === 1) {
          return new Response(JSON.stringify({ detail: 'tools are not supported by this model' }), { status: 400 });
        }
        assert.equal(body.tools, undefined);
        return makeSseResponse([{ choices: [{ delta: { content: 'Tetap jalan tanpa tool_calls.' } }] }]);
      }
      return new Response('{}', { status: 200 });
    };
    const resNoTools = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Halo test tanpa tools' })
      }),
      env
    );
    assert.equal(resNoTools.status, 200);
    const noToolsEvents = parseSseEvents(await resNoTools.text());
    assert.equal(toolRejectCalls, 2);
    assert.equal(noToolsEvents.filter((e) => e.type === 'chunk').map((e) => e.text).join(''), 'Tetap jalan tanpa tool_calls.');
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('8. Coding Agent (/api/agent/run) & Workspace AI Review (/api/agent/review) auto-failover from nemotron-3-ultra to minimax-m3.1-flash and block Free users', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const freeAuth = await createAndAuthUser(db, env, { email: 'free-agent@ocong.test', plan: 'free' });
    const proAuth = await createAndAuthUser(db, env, { email: 'pro-agent@ocong.test', plan: 'pro' });

    const createProjRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proAuth.token}` },
        body: JSON.stringify({ name: 'NVIDIA Agent Failover Test', entry_file: 'index.js' })
      }),
      env
    );
    const projData = await createProjRes.json();
    const projectId = projData.project.id;

    const freeAgentRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/agent/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeAuth.token}` },
        body: JSON.stringify({ projectId, instruction: 'Buat file halo.js' })
      }),
      env
    );
    assert.equal(freeAgentRes.status, 403);

    const agentCalls = [];
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), 'https://integrate.api.nvidia.com/v1/chat/completions');
      const body = JSON.parse(String(init?.body || '{}'));
      agentCalls.push(body.model);

      // Step 4 planning: Primary returns 429 -> Failover to minimax-m3.1-flash
      if (agentCalls.length === 1) {
        assert.equal(body.model, TEST_NVIDIA_PRIMARY);
        return new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), { status: 429 });
      }
      if (agentCalls.length === 2) {
        assert.equal(body.model, TEST_NVIDIA_FALLBACK);
        return new Response(JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ goalSummary: 'Tambah helper.js', plan: [{ step: 1, description: 'Buat utils/helper.js', targetFiles: ['utils/helper.js'] }], riskNotes: [] }) } }],
          usage: { prompt_tokens: 50, completion_tokens: 25, total_tokens: 75 }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (agentCalls.length === 3) {
        // Patch step stays on active fallback candidate cleanly
        assert.equal(body.model, TEST_NVIDIA_FALLBACK);
        return new Response(JSON.stringify({
          choices: [{
            message: {
              content: '```json\n' + JSON.stringify({
                summary: 'Berhasil bikin utils/helper.js via MiniMax fallback.',
                patches: [{ action: 'create', path: 'utils/helper.js', reason: 'Helper function', content: 'export const greet = () => "hello";\n' }]
              }) + '\n```'
            }
          }],
          usage: { prompt_tokens: 70, completion_tokens: 35, total_tokens: 105 }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      // Review call: Primary fails 503 -> Failover to MiniMax fallback
      if (body.model === TEST_NVIDIA_PRIMARY) {
        return new Response(JSON.stringify({ error: { message: 'Temporary 503' } }), { status: 503 });
      }
      return new Response(JSON.stringify({
        choices: [{ message: { content: '<think>Cek keamanan dulu</think>1. Aman dari secret leak.\n2. Patch valid.' } }],
        usage: { prompt_tokens: 30, completion_tokens: 15, total_tokens: 45 }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };

    const agentRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/agent/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proAuth.token}` },
        body: JSON.stringify({ projectId, instruction: 'Tambahkan file utils/helper.js dengan fungsi greet' })
      }),
      env
    );
    assert.equal(agentRes.status, 200);
    const agentEvents = parseSseEvents(await agentRes.text());
    const patchEv = agentEvents.find((e) => e.type === 'patch_ready');
    const doneEv = agentEvents.find((e) => e.type === 'done');
    assert.equal(patchEv.patches.length, 1);
    assert.equal(doneEv.provider, 'nvidia');
    assert.equal(doneEv.model, TEST_NVIDIA_FALLBACK);
    assert.equal(doneEv.fallback_used, true);
    assert.equal(doneEv.usage.totalTokens, 180);

    const reviewRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/agent/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proAuth.token}` },
        body: JSON.stringify({ projectId, runId: doneEv.runId, appliedPaths: ['utils/helper.js'] })
      }),
      env
    );
    const reviewJson = await reviewRes.json();
    assert.equal(reviewRes.status, 200);
    assert.equal(reviewJson.ok, true);
    assert.equal(reviewJson.provider, 'nvidia');
    assert.equal(reviewJson.model, TEST_NVIDIA_FALLBACK);
    assert.equal(reviewJson.fallback_used, true);
    assert.ok(!reviewJson.review.includes('<think>'));
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('9. Parity, env config, secret hygiene, and Google Native auth isolation check', () => {
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.match(serverSrc, /resolveProviderCandidates/);
  assert.match(serverSrc, /shouldTriggerFailover/);
  assert.match(serverSrc, /buildSafeProviderStatus/);
  assert.match(serverSrc, /logAiProviderTelemetry/);
  assert.match(serverSrc, /app\.post\('\/api\/auth\/google\/native'/);
  assert.match(serverSrc, /app\.post\('\/api\/agent\/run'/);
  assert.match(serverSrc, /app\.post\('\/api\/agent\/review'/);

  const workerSrc = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/backend/worker.js'), 'utf8');
  assert.match(workerSrc, /\/api\/auth\/google\/native/);
  assert.match(workerSrc, /resolveProviderCandidates/);
  assert.match(workerSrc, /shouldTriggerFailover/);
  assert.doesNotMatch(workerSrc, /NVIDIA_MODEL_PRO|NVIDIA_MODEL_ADMIN/);
  assert.doesNotMatch(serverSrc, /NVIDIA_MODEL_PRO|NVIDIA_MODEL_ADMIN/);

  const wranglerSrc = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/backend/wrangler.toml'), 'utf8');
  assert.match(wranglerSrc, /NVIDIA_BASE_URL\s*=\s*"https:\/\/integrate\.api\.nvidia\.com\/v1"/);
  assert.match(wranglerSrc, /NVIDIA_MODEL_PRIMARY\s*=\s*"nvidia\/nemotron-3-ultra-550b-a55b"/);
  assert.match(wranglerSrc, /NVIDIA_MODEL_IMAGE\s*=\s*"nvidia\/nemotron-3\.5-super-vl-120b-a12b"/);
  assert.match(wranglerSrc, /NVIDIA_MODEL_FALLBACK\s*=\s*"nvidia\/nemotron-3\.5-super-vl-120b-a12b"/);
  assert.match(wranglerSrc, /NVIDIA_MODEL_FALLBACK_2\s*=\s*"z-ai\/glm-5\.3-flash"/);
  assert.match(wranglerSrc, /GROQ_MODEL\s*=\s*"qwen\/qwen3\.8-27b"/);
  assert.match(wranglerSrc, /GEMINI_MODEL_FALLBACK\s*=\s*"gemini-3\.5-flash-lite"/);
  assert.doesNotMatch(wranglerSrc, /NVIDIA_MODEL_PRO|NVIDIA_MODEL_ADMIN/);

  const envExampleSrc = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
  assert.match(envExampleSrc, /^NVIDIA_API_KEY=/m);
  assert.match(envExampleSrc, /^NVIDIA_BASE_URL=https:\/\/integrate\.api\.nvidia\.com\/v1/m);
  assert.match(envExampleSrc, /^NVIDIA_MODEL_PRIMARY=nvidia\/nemotron-3-ultra-550b-a55b/m);
  assert.match(envExampleSrc, /^NVIDIA_MODEL_IMAGE=nvidia\/nemotron-3\.5-super-vl-120b-a12b/m);
  assert.match(envExampleSrc, /^NVIDIA_MODEL_FALLBACK=nvidia\/nemotron-3\.5-super-vl-120b-a12b/m);
  assert.match(envExampleSrc, /^NVIDIA_MODEL_FALLBACK_2=z-ai\/glm-5\.3-flash/m);
  assert.match(envExampleSrc, /^GROQ_API_KEY=/m);
  assert.match(envExampleSrc, /^GROQ_MODEL_PRIMARY=/m);
  assert.match(envExampleSrc, /^GEMINI_API_KEY=/m);
  assert.match(envExampleSrc, /^GEMINI_MODEL_FALLBACK=/m);
  assert.doesNotMatch(envExampleSrc, /NVIDIA_MODEL_PRO|NVIDIA_MODEL_ADMIN/);

  assert.ok(!redactAllProviderSecrets(`leaked ${TEST_NVIDIA_KEY}`, { NVIDIA_API_KEY: TEST_NVIDIA_KEY }).includes(TEST_NVIDIA_KEY));
  assert.ok(!parseNvidiaErrorResponse(400, JSON.stringify({ error: { message: `Bad ${TEST_NVIDIA_KEY}` } }), TEST_NVIDIA_PRIMARY, TEST_NVIDIA_KEY).includes(TEST_NVIDIA_KEY));
  assert.match(getMissingNvidiaConfigError({ NVIDIA_API_KEY: '' }), /NVIDIA_API_KEY/);

  for (const rel of ['chat-ocong/frontend/script.js', 'chat-ocong/frontend/workspace.js', 'chat-ocong/frontend/index.html']) {
    const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    assert.ok(!content.includes('NVIDIA_API_KEY'), `Frontend file ${rel} must NOT reference NVIDIA_API_KEY`);
  }
});
