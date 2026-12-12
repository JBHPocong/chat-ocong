import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import workerModule from '../chat-ocong/backend/worker.js';
import {
  DEFAULT_NVIDIA_PRIMARY_MODEL,
  DEFAULT_NVIDIA_IMAGE_MODEL,
  DEFAULT_NVIDIA_FALLBACK_MODEL,
  DEFAULT_NVIDIA_FALLBACK_2_MODEL,
  isNvidiaVisionCapableModel,
  parseRetryAfterMs,
  resolveNvidiaConfig,
  buildNvidiaMessages,
  createStreamingThinkTagSplitter,
  resolveAdaptiveTimeouts,
  TASK_CATEGORIES
} from '../chat-ocong/backend/nvidia-provider.js';
import {
  resolveProviderCandidates,
  shouldTriggerFailover,
  getCircuitState,
  recordCircuitFailure,
  recordCircuitSuccess,
  orderCandidatesWithCircuitBreaker,
  resetAllCircuitsForTesting,
  logAiProviderTelemetry,
  logUploadTelemetry
} from '../chat-ocong/backend/ai-failover.js';

const WEBSITE_ORIGIN = 'https://chat-ocongai.netlify.app';
const WORKER_ORIGIN = 'https://chat-ocong-api.workers.dev';
const TEST_JWT_SECRET = 'smart-routing-stability-jwt-secret-987654';
const TEST_NVIDIA_KEY = 'nvapi-smart-routing-sentinel-secret-1111';
const TEST_GROQ_KEY = 'gsk_smart_routing_sentinel_secret_2222';
const TEST_GEMINI_KEY = 'AIzaSySmartRoutingSentinelSecret3333';
const SCHEMA_SQL = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/backend/schema.sql'), 'utf8');

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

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
        async first() {
          const row = sqlite.prepare(sql).get(...boundParams);
          return row === undefined ? null : row;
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
    }
  };
}

function makeEnv(db, overrides = {}) {
  return {
    DB: db,
    JWT_SECRET: TEST_JWT_SECRET,
    BYOK_ENCRYPTION_SECRET: 'smart-routing-byok-secret-key-2026',
    NVIDIA_API_KEY: TEST_NVIDIA_KEY,
    NVIDIA_MODEL_PRIMARY: DEFAULT_NVIDIA_PRIMARY_MODEL,
    NVIDIA_MODEL_IMAGE: DEFAULT_NVIDIA_IMAGE_MODEL,
    NVIDIA_MODEL_FALLBACK: DEFAULT_NVIDIA_FALLBACK_MODEL,
    NVIDIA_MODEL_FALLBACK_2: DEFAULT_NVIDIA_FALLBACK_2_MODEL,
    GROQ_API_KEY: TEST_GROQ_KEY,
    GEMINI_API_KEY: TEST_GEMINI_KEY,
    ALLOWED_ORIGIN: WEBSITE_ORIGIN,
    FRONTEND_URL: WEBSITE_ORIGIN,
    ...overrides
  };
}

async function createAndAuthUser(db, env, { email, plan = 'pro' }) {
  const password = 'Password123!';
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256');
  const passwordHash = `pbkdf2$100000$${salt.toString('base64url')}$${derived.toString('base64url')}`;
  db.sqlite
    .prepare(
      `INSERT INTO users (email, username, password_hash, plan, auth_provider)
       VALUES (?, ?, ?, ?, 'local')`
    )
    .run(email.toLowerCase(), email.split('@')[0], passwordHash, plan);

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
  return { userId: loginBody.user?.id, token: loginBody.token };
}

function makeSseResponse(chunks, { status = 200 } = {}) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const item of chunks) {
        const line = typeof item === 'string' ? item : `data: ${JSON.stringify(item)}\n\n`;
        controller.enqueue(encoder.encode(line));
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    }
  });
  return new Response(body, { status, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

function makeDropMidStreamResponse(firstDelta) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: firstDelta } }] })}\n\n`)
      );
      setTimeout(() => {
        controller.error(new Error('Simulated mid-stream TCP reset'));
      }, 15);
    }
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

function parseSseEvents(rawText) {
  const events = [];
  for (const block of String(rawText || '').split(/\n\n+/)) {
    const line = block
      .split('\n')
      .find((l) => l.startsWith('data:'));
    if (!line) continue;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') continue;
    try {
      events.push(JSON.parse(data));
    } catch {
      // ignore ping/partial comments
    }
  }
  return events;
}

test('1. Model routing chains & image_url vision guard', () => {
  const env = {
    NVIDIA_API_KEY: TEST_NVIDIA_KEY,
    GROQ_API_KEY: TEST_GROQ_KEY,
    GEMINI_API_KEY: TEST_GEMINI_KEY
  };

  assert.equal(isNvidiaVisionCapableModel(DEFAULT_NVIDIA_PRIMARY_MODEL), false);
  assert.equal(isNvidiaVisionCapableModel(DEFAULT_NVIDIA_IMAGE_MODEL), true);
  assert.equal(isNvidiaVisionCapableModel(DEFAULT_NVIDIA_FALLBACK_MODEL), true);
  assert.equal(isNvidiaVisionCapableModel(DEFAULT_NVIDIA_FALLBACK_2_MODEL), true);

  const nvidiaCfg = resolveNvidiaConfig(env);
  assert.deepEqual(nvidiaCfg.textModels, [
    'nvidia/nemotron-3-ultra-550b-a55b',
    'nvidia/nemotron-3.5-super-vl-120b-a12b',
    'z-ai/glm-5.3-flash'
  ]);
  assert.deepEqual(nvidiaCfg.imageModels, [
    'nvidia/nemotron-3.5-super-vl-120b-a12b',
    'z-ai/glm-5.3-flash'
  ]);

  const textPlan = resolveProviderCandidates({ isProPlan: true, hasImageAttachments: false, env });
  assert.equal(textPlan.routingReason, 'text_primary_nemotron');
  assert.deepEqual(
    textPlan.candidates.map((c) => c.model),
    ['nvidia/nemotron-3-ultra-550b-a55b', 'nvidia/nemotron-3.5-super-vl-120b-a12b', 'z-ai/glm-5.3-flash']
  );

  const imagePlan = resolveProviderCandidates({ isProPlan: true, hasImageAttachments: true, env });
  assert.equal(imagePlan.routingReason, 'multimodal_image_nemotron_vl');
  assert.deepEqual(
    imagePlan.candidates.map((c) => c.model),
    ['nvidia/nemotron-3.5-super-vl-120b-a12b', 'z-ai/glm-5.3-flash']
  );
  assert.equal(imagePlan.candidates.some((c) => c.model === DEFAULT_NVIDIA_PRIMARY_MODEL), false);

  const freeImagePlan = resolveProviderCandidates({ isProPlan: false, isAdminAI: false, hasImageAttachments: true, env });
  assert.deepEqual(freeImagePlan.candidates.map((c) => c.provider), ['groq', 'gemini']);

  const historyMessages = [{ role: 'user', content: 'Jelaskan screenshot ini' }];
  const mediaParts = [{ name: 'screen.png', mimeType: 'image/png', mediaKind: 'image', dataBase64: TINY_PNG_BASE64 }];

  const nemotronBuilt = buildNvidiaMessages({
    systemPrompt: 'System prompt',
    historyMessages,
    mediaParts,
    model: DEFAULT_NVIDIA_PRIMARY_MODEL
  });
  assert.equal(typeof nemotronBuilt[1].content, 'string', 'Nemotron Ultra must never receive image_url array');

  const vlBuilt = buildNvidiaMessages({
    systemPrompt: 'System prompt',
    historyMessages,
    mediaParts,
    model: DEFAULT_NVIDIA_IMAGE_MODEL
  });
  assert.ok(Array.isArray(vlBuilt[1].content), 'Nemotron 3.5 Super VL must receive multimodal content array');
  assert.equal(vlBuilt[1].content[1].type, 'image_url');
});

test('2. Multi-turn per-request switching: text -> Nemotron, image turn -> Kimi (skipping Nemotron), next text turn -> back to Nemotron', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const { token } = await createAndAuthUser(db, env, { email: 'multiturn@ocong.test', plan: 'pro' });
    const observed = [];

    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), 'https://integrate.api.nvidia.com/v1/chat/completions');
      const body = JSON.parse(String(init?.body || '{}'));
      observed.push({
        model: body.model,
        lastUserHasArray: Array.isArray(body.messages?.[body.messages.length - 1]?.content),
        historyLen: body.messages.length
      });
      return makeSseResponse([
        { choices: [{ delta: { content: `OK via ${body.model}` }, finish_reason: 'stop' }] }
      ]);
    };

    // Turn 1: Text-only
    const res1 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Buat kerangka API Node.js' })
      }),
      env
    );
    assert.equal(res1.status, 200);
    const ev1 = parseSseEvents(await res1.text());
    const done1 = ev1.find((e) => e.type === 'done');
    assert.equal(done1.model, DEFAULT_NVIDIA_PRIMARY_MODEL);
    assert.equal(done1.routing_reason, 'text_primary_nemotron');

    // Turn 2: Same conversation, with PNG screenshot
    const res2 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          conversationId: done1.conversationId,
          message: 'Perbaiki error pada screenshot terminal ini',
          attachments: [{ name: 'err.png', mimeType: 'image/png', dataBase64: TINY_PNG_BASE64, mediaKind: 'image' }]
        })
      }),
      env
    );
    assert.equal(res2.status, 200);
    const ev2 = parseSseEvents(await res2.text());
    const done2 = ev2.find((e) => e.type === 'done');
    assert.equal(done2.model, DEFAULT_NVIDIA_IMAGE_MODEL);
    assert.equal(done2.routing_reason, 'multimodal_image_nemotron_vl');
    assert.equal(observed[1].lastUserHasArray, true);
    assert.ok(observed[1].historyLen >= 3, 'Conversation history preserved across model switch');

    // Turn 3: Same conversation, back to text-only -> returns to Nemotron
    const res3 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          conversationId: done1.conversationId,
          message: 'Sekarang lanjutkan tulis unit test-nya'
        })
      }),
      env
    );
    assert.equal(res3.status, 200);
    const ev3 = parseSseEvents(await res3.text());
    const done3 = ev3.find((e) => e.type === 'done');
    assert.equal(done3.model, DEFAULT_NVIDIA_PRIMARY_MODEL);
    assert.equal(done3.routing_reason, 'text_primary_nemotron');
    assert.deepEqual(
      observed.map((o) => o.model),
      [DEFAULT_NVIDIA_PRIMARY_MODEL, DEFAULT_NVIDIA_IMAGE_MODEL, DEFAULT_NVIDIA_PRIMARY_MODEL]
    );
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('3. 2-level text fallback (Nemotron -> MiniMax -> GLM) on 429/503 + image fallback (Kimi -> MiniMax -> GLM) retaining image_url', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const { token } = await createAndAuthUser(db, env, { email: 'fallback2@ocong.test', plan: 'pro' });

    // 3A. Text failover all the way to GLM-5.3-Flash
    const textAttemptModels = [];
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), 'https://integrate.api.nvidia.com/v1/chat/completions');
      const body = JSON.parse(String(init?.body || '{}'));
      textAttemptModels.push(body.model);
      if (body.model === DEFAULT_NVIDIA_PRIMARY_MODEL) {
        return new Response(JSON.stringify({ error: { message: 'Rate limited' } }), {
          status: 429,
          headers: { 'Retry-After': '0' }
        });
      }
      if (body.model === DEFAULT_NVIDIA_FALLBACK_MODEL) {
        return new Response(JSON.stringify({ error: { message: 'Upstream down' } }), { status: 503 });
      }
      assert.equal(body.model, DEFAULT_NVIDIA_FALLBACK_2_MODEL);
      return makeSseResponse([
        { choices: [{ delta: { content: 'Respon dari GLM-5.3-Flash level 2' }, finish_reason: 'stop' }] }
      ]);
    };

    const resText = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Uji fallback level 2 teks' })
      }),
      env
    );
    assert.equal(resText.status, 200);
    const evText = parseSseEvents(await resText.text());
    const doneText = evText.find((e) => e.type === 'done');
    assert.deepEqual(textAttemptModels, [
      DEFAULT_NVIDIA_PRIMARY_MODEL,
      DEFAULT_NVIDIA_FALLBACK_MODEL,
      DEFAULT_NVIDIA_FALLBACK_2_MODEL
    ]);
    assert.equal(doneText.model, DEFAULT_NVIDIA_FALLBACK_2_MODEL);
    assert.equal(doneText.fallback_used, true);

    // 3B. Image failover Nemotron 3.5 Super VL -> GLM retaining image_url and NEVER touching Nemotron Ultra
    resetAllCircuitsForTesting();
    const imgAttemptModels = [];
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), 'https://integrate.api.nvidia.com/v1/chat/completions');
      const body = JSON.parse(String(init?.body || '{}'));
      imgAttemptModels.push(body.model);
      const lastUser = body.messages?.[body.messages.length - 1];
      assert.ok(Array.isArray(lastUser?.content), `${body.model} must preserve image_url array`);
      assert.equal(lastUser.content[1]?.type, 'image_url');
      if (body.model !== DEFAULT_NVIDIA_FALLBACK_2_MODEL) {
        return new Response(JSON.stringify({ error: { message: 'Vision model timeout' } }), { status: 504 });
      }
      return makeSseResponse([
        { choices: [{ delta: { content: 'GLM vision fallback sukses!' }, finish_reason: 'stop' }] }
      ]);
    };

    const resImg = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          message: 'Analisis gambar ini',
          attachments: [{ name: 'diagram.png', mimeType: 'image/png', dataBase64: TINY_PNG_BASE64, mediaKind: 'image' }]
        })
      }),
      env
    );
    assert.equal(resImg.status, 200);
    const evImg = parseSseEvents(await resImg.text());
    const doneImg = evImg.find((e) => e.type === 'done');
    assert.deepEqual(imgAttemptModels, [
      DEFAULT_NVIDIA_IMAGE_MODEL,
      DEFAULT_NVIDIA_FALLBACK_2_MODEL
    ]);
    assert.equal(imgAttemptModels.includes(DEFAULT_NVIDIA_PRIMARY_MODEL), false);
    assert.equal(doneImg.model, DEFAULT_NVIDIA_FALLBACK_2_MODEL);
    assert.equal(doneImg.fallback_used, true);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('4. Non-fallback guards: mid-stream drop after partial output, 401 auth same-provider, bad_attachment, and BYOK isolation', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const { token } = await createAndAuthUser(db, env, { email: 'guards@ocong.test', plan: 'pro' });

    // 4A. Mid-stream failure AFTER partial output emitted -> MUST NOT switch model or append second response
    const midStreamCalls = [];
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      midStreamCalls.push(body.model);
      return makeDropMidStreamResponse('Bagian pertama jawaban ');
    };
    const resMid = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Tulis tutorial panjang' })
      }),
      env
    );
    assert.equal(resMid.status, 200);
    const evMid = parseSseEvents(await resMid.text());
    assert.deepEqual(midStreamCalls, [DEFAULT_NVIDIA_PRIMARY_MODEL], 'Must never fail over after partial output emitted');
    assert.ok(evMid.some((e) => e.type === 'error'));
    assert.equal(evMid.find((e) => e.type === 'done'), undefined);

    // 4B. 401 auth failure on NVIDIA -> stops immediately after candidate 1 (same-provider auth error)
    resetAllCircuitsForTesting();
    const authCalls = [];
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      authCalls.push(body.model);
      return new Response(JSON.stringify({ error: { message: 'Invalid NVIDIA API key' } }), { status: 401 });
    };
    const resAuth = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Halo' })
      }),
      env
    );
    assert.equal(resAuth.status, 401);
    assert.deepEqual(authCalls, [DEFAULT_NVIDIA_PRIMARY_MODEL]);
    assert.equal(getCircuitState({ provider: 'nvidia', model: DEFAULT_NVIDIA_PRIMARY_MODEL }).consecutiveFailures, 0);

    // 4C. Corrupt / invalid base64 attachment -> 400 bad_attachment with ZERO upstream AI calls
    let aiCallCountBadAtt = 0;
    globalThis.fetch = async () => {
      aiCallCountBadAtt += 1;
      throw new Error('Must not call AI on bad attachment');
    };
    const resBadAtt = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          message: 'Baca gambar rusak ini',
          attachments: [{ name: 'corrupt.png', mimeType: 'image/png', dataBase64: '!!!NOT_BASE64!!!', mediaKind: 'image' }]
        })
      }),
      env
    );
    assert.equal(resBadAtt.status, 400);
    const badAttJson = await resBadAtt.json();
    assert.equal(badAttJson.errorCode, 'bad_attachment');
    assert.equal(aiCallCountBadAtt, 0);

    // 4D. BYOK isolation: custom OpenAI endpoint fails -> never falls back to NVIDIA/Nemotron
    const byokUrls = [];
    const byokCfgRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/account/ai-provider`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          enabled: true,
          providerId: 'openai',
          modelId: 'gpt-4.1-mini',
          apiKey: 'sk-custom-byok-secret-key-999999'
        })
      }),
      env
    );
    assert.equal(byokCfgRes.status, 200);
    globalThis.fetch = async (url) => {
      byokUrls.push(String(url));
      return new Response(JSON.stringify({ error: { message: 'Custom endpoint unavailable' } }), { status: 503 });
    };
    const resByok = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Tes BYOK isolation' })
      }),
      env
    );
    assert.equal(resByok.status, 502);
    assert.equal(byokUrls.length, 1);
    assert.ok(!byokUrls.some((u) => u.includes('nvidia.com')), 'BYOK failure must never fall back to NVIDIA');
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('5. Circuit Breaker state transitions (CLOSED -> OPEN -> HALF_OPEN -> CLOSED) and live Worker failover routing', async () => {
  resetAllCircuitsForTesting();
  const baseCandidates = resolveProviderCandidates({
    isProPlan: true,
    hasImageAttachments: false,
    env: { NVIDIA_API_KEY: TEST_NVIDIA_KEY }
  }).candidates;

  // 3 upstream failures open Nemotron circuit
  const t0 = 1_000_000;
  recordCircuitFailure({ provider: 'nvidia', model: DEFAULT_NVIDIA_PRIMARY_MODEL, errorCategory: 'server_error', now: t0 });
  recordCircuitFailure({ provider: 'nvidia', model: DEFAULT_NVIDIA_PRIMARY_MODEL, errorCategory: 'server_error', now: t0 + 100 });
  const stateOpen = recordCircuitFailure({
    provider: 'nvidia',
    model: DEFAULT_NVIDIA_PRIMARY_MODEL,
    errorCategory: 'rate_limit',
    retryAfterMs: 5000,
    now: t0 + 200
  });
  assert.equal(stateOpen.state, 'OPEN');

  // Auth / bad_attachment / abort NEVER trip a clean model circuit
  recordCircuitFailure({ provider: 'nvidia', model: DEFAULT_NVIDIA_FALLBACK_MODEL, errorCategory: 'auth', now: t0 + 200 });
  recordCircuitFailure({ provider: 'nvidia', model: DEFAULT_NVIDIA_FALLBACK_MODEL, errorCategory: 'aborted', now: t0 + 200 });
  recordCircuitFailure({ provider: 'nvidia', model: DEFAULT_NVIDIA_FALLBACK_MODEL, errorCategory: 'bad_attachment', now: t0 + 200 });
  assert.equal(getCircuitState({ provider: 'nvidia', model: DEFAULT_NVIDIA_FALLBACK_MODEL, now: t0 + 200 }).state, 'CLOSED');

  // During OPEN window, Nemotron is skipped -> MiniMax is first
  const orderedOpen = orderCandidatesWithCircuitBreaker(baseCandidates, { now: t0 + 1000 });
  assert.equal(orderedOpen.circuitFailover, true);
  assert.equal(orderedOpen.orderedCandidates[0].model, DEFAULT_NVIDIA_FALLBACK_MODEL);

  // After 30s cooldown, transitions to HALF_OPEN allowing 1 probe of Nemotron, while concurrent call skips HALF_OPEN in-flight
  const afterCooldown = t0 + 35_000;
  const probe1 = orderCandidatesWithCircuitBreaker(baseCandidates, { now: afterCooldown });
  assert.equal(probe1.orderedCandidates[0].model, DEFAULT_NVIDIA_PRIMARY_MODEL);
  const probe2Concurrent = orderCandidatesWithCircuitBreaker(baseCandidates, { now: afterCooldown + 50 });
  assert.equal(probe2Concurrent.orderedCandidates[0].model, DEFAULT_NVIDIA_FALLBACK_MODEL);

  // Probe success restores CLOSED
  const closedAgain = recordCircuitSuccess({ provider: 'nvidia', model: DEFAULT_NVIDIA_PRIMARY_MODEL, now: afterCooldown + 100 });
  assert.equal(closedAgain.state, 'CLOSED');
  assert.equal(closedAgain.consecutiveFailures, 0);

  // Live Worker verification: when Nemotron circuit is OPEN, /api/chat routes straight to MiniMax and reports fallback_used: true + circuit_open_failover
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;
  try {
    const { token } = await createAndAuthUser(db, env, { email: 'cb-live@ocong.test', plan: 'pro' });
    recordCircuitFailure({ provider: 'nvidia', model: DEFAULT_NVIDIA_PRIMARY_MODEL, errorCategory: 'server_error' });
    recordCircuitFailure({ provider: 'nvidia', model: DEFAULT_NVIDIA_PRIMARY_MODEL, errorCategory: 'server_error' });
    recordCircuitFailure({ provider: 'nvidia', model: DEFAULT_NVIDIA_PRIMARY_MODEL, errorCategory: 'server_error' });

    const hitModels = [];
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      hitModels.push(body.model);
      return makeSseResponse([
        { choices: [{ delta: { content: 'Circuit failover langsung ke MiniMax' }, finish_reason: 'stop' }] }
      ]);
    };

    const res = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Tes saat circuit Nemotron OPEN' })
      }),
      env
    );
    assert.equal(res.status, 200);
    const ev = parseSseEvents(await res.text());
    const meta = ev.find((e) => e.type === 'meta');
    const done = ev.find((e) => e.type === 'done');
    assert.deepEqual(hitModels, [DEFAULT_NVIDIA_FALLBACK_MODEL]);
    assert.equal(meta.routing_reason, 'circuit_open_failover');
    assert.equal(meta.fallback_used, true);
    assert.equal(done.fallback_used, true);
    assert.equal(done.model, DEFAULT_NVIDIA_FALLBACK_MODEL);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
    resetAllCircuitsForTesting();
  }
});

test('6. No generation timeout, <think> fenced-code preservation, Retry-After parser, safe telemetry, & Express server.ts parity', () => {
  // Zero total wall-clock timeout across all task categories
  for (const category of Object.values(TASK_CATEGORIES)) {
    const profile = resolveAdaptiveTimeouts({}, category);
    assert.equal(profile.totalBudgetMs, null);
    assert.equal(profile.nonStreamGenerationTimeoutMs, null);
  }

  assert.equal(parseRetryAfterMs('3'), 3000);
  assert.equal(parseRetryAfterMs('999', 5000), 5000);

  // <think> tag inside fenced Markdown code block stays intact while outer <think> routes to reasoning
  const splitter = createStreamingThinkTagSplitter();
  const sample =
    '<think>Rencana kode\n</think>\nBerikut contoh HTML:\n```html\n<think>Ini teks literal dalam code block</think>\n```\nSelesai.';
  let visible = '';
  let reasoning = '';
  for (let i = 0; i < sample.length; i += 7) {
    const out = splitter.push(sample.slice(i, i + 7));
    visible += out.text;
    reasoning += out.reasoning;
  }
  const flushed = splitter.flush();
  visible += flushed.text;
  reasoning += flushed.reasoning;

  assert.match(reasoning, /Rencana kode/);
  assert.ok(!visible.includes('Rencana kode'));
  assert.ok(visible.includes('<think>Ini teks literal dalam code block</think>'));

  // Telemetry redacts secrets & never leaks user prompt text
  const origInfo = console.info;
  console.info = () => {};
  try {
    const aiLog = logAiProviderTelemetry({
      requestId: 'req_123',
      plan: 'pro',
      provider: 'nvidia',
      model: DEFAULT_NVIDIA_PRIMARY_MODEL,
      routingReason: 'text_primary_nemotron',
      fallbackUsed: false,
      fallbackReason: `key=${TEST_NVIDIA_KEY}`,
      circuitState: 'CLOSED',
      httpStatus: 200,
      ttftMs: 420,
      streamDurationMs: 1850,
      durationMs: 2270,
      usage: { prompt_tokens: 100, completion_tokens: 250, reasoning_tokens: 50, total_tokens: 400 },
      env: { NVIDIA_API_KEY: TEST_NVIDIA_KEY }
    });
    assert.ok(!JSON.stringify(aiLog).includes(TEST_NVIDIA_KEY));
    assert.equal(aiLog.type, 'ai_provider_telemetry');

    const upLog = logUploadTelemetry({
      requestId: 'up_123',
      endpoint: '/api/upload',
      fileKind: 'document',
      mimeType: 'application/pdf',
      sizeBytes: 204800,
      durationMs: 145,
      outcome: 'success'
    });
    assert.equal(upLog.type, 'upload_telemetry');
    assert.equal(upLog.size_bytes, 204800);
  } finally {
    console.info = origInfo;
  }

  // Express server.ts parity checks
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.ok(serverSrc.includes('server.requestTimeout = 0'), 'Express server must disable Node default 300s requestTimeout');
  assert.ok(serverSrc.includes('orderCandidatesWithCircuitBreaker'), 'Express must apply circuit breaker routing');
  assert.ok(serverSrc.includes("errorCode: 'bad_attachment'"), 'Express must validate bad attachments with 400/413');
  assert.ok(serverSrc.includes('logUploadTelemetry'), 'Express must emit upload telemetry');
  assert.ok(
    shouldTriggerFailover({
      currentCandidate: { provider: 'nvidia', model: DEFAULT_NVIDIA_PRIMARY_MODEL },
      nextCandidate: { provider: 'nvidia', model: DEFAULT_NVIDIA_FALLBACK_MODEL },
      failureResult: { errorCategory: 'server_error', status: 502 },
      partialOutputEmitted: false,
      userAborted: false
    }).failover === true
  );
});
