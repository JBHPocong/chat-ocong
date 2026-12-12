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
  NVIDIA_DIAGNOSTIC_CODES,
  resolveNvidiaConfig,
  resolveNvidiaTimeouts,
  resolveNvidiaReasoningConfig,
  resolveTierProviderOrder,
  buildNvidiaChatPayload,
  createStageLatencyTracker,
  readStreamChunkWithWatchdog
} from '../chat-ocong/backend/nvidia-provider.js';
import { resolveProviderCandidates, shouldTriggerFailover, resetAllCircuitsForTesting } from '../chat-ocong/backend/ai-failover.js';

const WEBSITE_ORIGIN = 'https://chat-ocongai.netlify.app';
const WORKER_ORIGIN = 'https://chat-ocong-api.workers.dev';
const MOCK_WEB_CLIENT_ID = '490492976996-lfjolc5n6j0u1ftq18k28oefgondu8j7.apps.googleusercontent.com';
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
    JWT_SECRET: 'master-hotfix-kimi-jwt-secret-key-2026',
    BYOK_ENCRYPTION_SECRET: 'master-hotfix-byok-aes-secret-key-2026',
    ALLOWED_ORIGIN: WEBSITE_ORIGIN,
    GOOGLE_WEB_CLIENT_ID: MOCK_WEB_CLIENT_ID,
    NVIDIA_API_KEY: 'nvapi-test-secret-kimi-0000111122223333',
    NVIDIA_MODEL_PRIMARY: 'nvidia/nemotron-3-ultra-550b-a55b',
    NVIDIA_MODEL_IMAGE: 'moonshotai/kimi-k3.1-pro',
    NVIDIA_MODEL_FALLBACK: 'minimaxai/minimax-m3.1-flash',
    NVIDIA_MODEL_FALLBACK_2: 'z-ai/glm-5.3-flash',
    GROQ_API_KEY: 'gsk_test_groq_key_0000111122223333',
    GEMINI_API_KEY: 'AIzaSyTestGeminiKey0000111122223333',
    SERPAPI_API_KEY: 'serpapi-test-secret-key-0001',
    LANGSEARCH_API_KEY: 'langsearch-test-secret-key-0001',
    ADMIN_EMAIL: 'admin@ocong.test',
    ADMIN_PASSWORD: 'AdminPassword123!',
    ...overrides
  };
}

function makeSseResponse(chunks, status = 200) {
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
  return new Response(stream, { status, headers: { 'Content-Type': 'text/event-stream' } });
}

function makeBrokenStreamResponse(initialChunks, errorMessage = 'Stream dropped mid-flight') {
  const encoder = new TextEncoder();
  let sent = false;
  const stream = new ReadableStream({
    pull(controller) {
      if (!sent) {
        sent = true;
        for (const item of initialChunks) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(item)}\n\n`));
        }
        if (initialChunks.length > 0) return;
      }
      controller.error(new Error(errorMessage));
    }
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

function parseSseEvents(rawText) {
  const events = [];
  for (const block of String(rawText || '').split(/\n\n+/)) {
    const line = block.split('\n').find((l) => l.startsWith('data: '));
    if (!line) continue;
    const raw = line.slice(6).trim();
    if (!raw || raw === '[DONE]') continue;
    try {
      events.push(JSON.parse(raw));
    } catch {
      // ignore
    }
  }
  return events;
}

async function createAndAuthUser(db, env, { email, plan = 'pro' }) {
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
  return { token: loginBody.token, user: loginBody.user };
}

test('1. Pro/Admin Nemotron 3 Ultra text primary, Nemotron 3.5 Super VL image primary & GLM fallback config parity + Free Groq->Gemini isolation', () => {
  resetAllCircuitsForTesting();
  assert.equal(DEFAULT_NVIDIA_BASE_URL, 'https://integrate.api.nvidia.com/v1');
  assert.equal(DEFAULT_NVIDIA_PRIMARY_MODEL, 'nvidia/nemotron-3-ultra-550b-a55b');
  assert.equal(DEFAULT_NVIDIA_IMAGE_MODEL, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.equal(DEFAULT_NVIDIA_FALLBACK_MODEL, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.equal(DEFAULT_NVIDIA_FALLBACK_2_MODEL, 'z-ai/glm-5.3-flash');

  const baseEnv = {
    NVIDIA_API_KEY: 'nvapi-test-key-000111222333',
    GROQ_API_KEY: 'gsk_test_key_000111222333',
    GEMINI_API_KEY: 'AIzaSyTestGemini000111222'
  };

  const nvidiaCfg = resolveNvidiaConfig(baseEnv);
  assert.equal(nvidiaCfg.configured, true);
  assert.equal(nvidiaCfg.primaryModel, 'nvidia/nemotron-3-ultra-550b-a55b');
  assert.equal(nvidiaCfg.imageModel, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.equal(nvidiaCfg.fallbackModel, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.equal(nvidiaCfg.fallback2Model, 'z-ai/glm-5.3-flash');
  assert.equal(nvidiaCfg.endpoint, 'https://integrate.api.nvidia.com/v1/chat/completions');

  const proCandidates = resolveProviderCandidates({ isAdminAI: false, isProPlan: true, hasImageAttachments: false, env: baseEnv });
  const adminCandidates = resolveProviderCandidates({ isAdminAI: true, isProPlan: false, hasImageAttachments: false, env: baseEnv });
  const proImageCandidates = resolveProviderCandidates({ isAdminAI: false, isProPlan: true, hasImageAttachments: true, env: baseEnv });
  const freeCandidates = resolveProviderCandidates({ isAdminAI: false, isProPlan: false, env: baseEnv });

  assert.deepEqual(
    proCandidates.candidates.map((c) => `${c.provider}:${c.model}`),
    ['nvidia:nvidia/nemotron-3-ultra-550b-a55b', 'nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b', 'nvidia:z-ai/glm-5.3-flash']
  );
  assert.deepEqual(
    proImageCandidates.candidates.map((c) => `${c.provider}:${c.model}`),
    ['nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b', 'nvidia:z-ai/glm-5.3-flash']
  );
  assert.deepEqual(adminCandidates.candidates, proCandidates.candidates, 'Admin and Pro must share identical NVIDIA candidates');
  assert.deepEqual(resolveTierProviderOrder({ isAdminAI: false, isProPlan: true, env: baseEnv }), ['nvidia']);
  assert.deepEqual(resolveTierProviderOrder({ isAdminAI: false, isProPlan: false, env: baseEnv }), ['groq', 'gemini']);
  assert.equal(freeCandidates.candidates.some((c) => c.provider === 'nvidia'), false, 'Free tier must never route to NVIDIA');
});

test('2. Tiered reasoning_effort (low default, high on deep/thinking, never max) & capability strip', () => {
  const normal = resolveNvidiaReasoningConfig({ model: 'moonshotai/kimi-k3.1-pro', thinkingMode: false, isDeepTask: false });
  assert.equal(normal.isReasoningCapable, true);
  assert.equal(normal.reasoningEffort, 'low');
  assert.equal(normal.recommendedMaxTokens, 4096);

  const deep = resolveNvidiaReasoningConfig({ model: 'moonshotai/kimi-k3.1-pro', thinkingMode: true, isDeepTask: true });
  assert.equal(deep.reasoningEffort, 'high');
  assert.equal(deep.recommendedMaxTokens, 8192);

  const payloadLow = buildNvidiaChatPayload({
    model: 'moonshotai/kimi-k3.1-pro',
    messages: [{ role: 'user', content: 'Halo' }],
    reasoningEffort: normal.reasoningEffort
  });
  assert.equal(payloadLow.reasoning_effort, 'low');

  const payloadStripped = buildNvidiaChatPayload({
    model: 'moonshotai/kimi-k3.1-pro',
    messages: [{ role: 'user', content: 'Halo' }],
    reasoningEffort: 'low',
    disableReasoningEffort: true
  });
  assert.equal(payloadStripped.reasoning_effort, undefined);

  const payloadMaxRejected = buildNvidiaChatPayload({
    model: 'moonshotai/kimi-k3.1-pro',
    messages: [{ role: 'user', content: 'Halo' }],
    reasoningEffort: 'max'
  });
  assert.equal(payloadMaxRejected.reasoning_effort, undefined, 'Never forwards unsupported max effort');
});

test('3. Stage latency timeouts, stage tracker, watchdog heartbeats + STREAM_TIMEOUT, and diagnostic codes', async () => {
  const timeouts = resolveNvidiaTimeouts({});
  assert.ok(timeouts.providerConnectionMs >= 3000 && timeouts.providerConnectionMs <= 60000);
  assert.ok(timeouts.firstTokenTimeoutMs >= 5000 && timeouts.firstTokenTimeoutMs <= 90000);
  assert.ok(timeouts.streamIdleTimeoutMs >= 5000 && timeouts.streamIdleTimeoutMs <= 90000);
  assert.equal(timeouts.totalGenerationTimeoutMs, null);

  for (const requiredCode of [
    'EMPTY_MODEL_RESPONSE',
    'AI_FINAL_RESPONSE_MISSING',
    'NVIDIA_STREAM_PARSE_ERROR',
    'NVIDIA_TOOL_CALL_ERROR',
    'AI_PROVIDER_TIMEOUT',
    'AI_PROVIDER_ERROR',
    'SEARCH_PROVIDER_FAILED',
    'RESEARCH_ORCHESTRATOR_FAILED'
  ]) {
    assert.equal(NVIDIA_DIAGNOSTIC_CODES[requiredCode], requiredCode);
  }

  const tracker = createStageLatencyTracker();
  tracker.markQueueDone();
  tracker.recordProviderConnection(42);
  tracker.recordWebSearch(120);
  tracker.recordSourceReader(85);
  tracker.recordToolExecution(35);
  tracker.markVisibleToken();
  await new Promise((r) => setTimeout(r, 10));
  tracker.markVisibleToken();
  const metrics = tracker.finalize({ promptTokens: 100, completionTokens: 25, reasoningTokens: 15 });
  assert.equal(typeof metrics.queue_ms, 'number');
  assert.equal(metrics.provider_connection_ms, 42);
  assert.equal(metrics.web_search_ms, 120);
  assert.equal(metrics.source_reader_ms, 85);
  assert.equal(metrics.tool_execution_ms, 35);
  assert.equal(metrics.chunk_count, 2);
  assert.equal(metrics.reasoning_tokens, 15);
  assert.equal(metrics.output_tokens, 25);

  // Watchdog emits periodic heartbeats and rejects with STREAM_TIMEOUT when idle
  let heartbeatCount = 0;
  const stalledReader = {
    read: () => new Promise(() => {})
  };
  await assert.rejects(
    () => readStreamChunkWithWatchdog(stalledReader, {
      timeoutMs: 1500,
      heartbeatIntervalMs: 400,
      onHeartbeat: () => {
        heartbeatCount += 1;
      }
    }),
    (err) => err?.code === 'STREAM_TIMEOUT'
  );
  assert.ok(heartbeatCount >= 2, `Expected >=2 watchdog heartbeats before timeout, got ${heartbeatCount}`);

  // Watchdog stops immediately on user AbortSignal
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 30);
  await assert.rejects(
    () => readStreamChunkWithWatchdog(stalledReader, {
      timeoutMs: 5000,
      heartbeatIntervalMs: 2000,
      signal: ac.signal
    }),
    (err) => err?.name === 'AbortError'
  );
});

test('4. Failover rules: mid-stream partial output & user Stop NEVER trigger MiniMax fallback', () => {
  const currentCandidate = { provider: 'nvidia', model: 'moonshotai/kimi-k3.1-pro', role: 'primary' };
  const nextCandidate = { provider: 'nvidia', model: 'minimaxai/minimax-m3.1-flash', role: 'fallback' };

  const preOutput = shouldTriggerFailover({
    currentCandidate,
    nextCandidate,
    failureResult: { errorCategory: 'server_error', status: 503 },
    partialOutputEmitted: false,
    userAborted: false
  });
  assert.equal(preOutput.failover, true);

  const partialGuard = shouldTriggerFailover({
    currentCandidate,
    nextCandidate,
    failureResult: { errorCategory: 'server_error', status: 503 },
    partialOutputEmitted: true,
    userAborted: false
  });
  assert.equal(partialGuard.failover, false);

  const stopGuard = shouldTriggerFailover({
    currentCandidate,
    nextCandidate,
    failureResult: { errorCategory: 'timeout', status: 504 },
    partialOutputEmitted: false,
    userAborted: true
  });
  assert.equal(stopGuard.failover, false);
});

test('5. E2E Worker /api/chat: Nemotron reasoning_effort (low vs high), pre-output MiniMax failover, mid-stream protection, & niche SerpApi synthesis', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const { token: proToken } = await createAndAuthUser(db, env, { email: 'kimi-pro@ocong.test', plan: 'pro' });

    // 5A. Regular text chat sends Nemotron 3 Ultra with reasoning_effort: 'low', returns chunk + latencyMetrics
    const recordedBodies = [];
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), 'https://integrate.api.nvidia.com/v1/chat/completions');
      const body = JSON.parse(String(init?.body || '{}'));
      recordedBodies.push(body);
      return makeSseResponse([
        { choices: [{ delta: { content: 'Halo dari Nemotron 3 Ultra!' } }] },
        { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 6, total_tokens: 26 } }
      ]);
    };

    const resLow = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proToken}` },
        body: JSON.stringify({ message: 'Halo Ocong' })
      }),
      env
    );
    assert.equal(resLow.status, 200);
    const eventsLow = parseSseEvents(await resLow.text());
    const doneLow = eventsLow.find((e) => e.type === 'done');
    assert.equal(recordedBodies[0].model, 'nvidia/nemotron-3-ultra-550b-a55b');
    assert.equal(recordedBodies[0].reasoning_effort, 'low');
    assert.equal(doneLow.model, 'nvidia/nemotron-3-ultra-550b-a55b');
    assert.equal(doneLow.fallback_used, false);
    assert.ok(doneLow.latencyMetrics && typeof doneLow.latencyMetrics.ttft_ms === 'number');

    // 5B. Thinking mode sends reasoning_effort: 'high'
    recordedBodies.length = 0;
    const resHigh = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proToken}` },
        body: JSON.stringify({ message: 'Analisis mendalam arsitektur kernel', thinkingMode: true })
      }),
      env
    );
    assert.equal(resHigh.status, 200);
    await resHigh.text();
    assert.equal(recordedBodies[0].reasoning_effort, 'high');

    // 5C. Nemotron HTTP 503 pre-output -> fails over once to MiniMax M3.1 Flash and reports meta.model === fallback
    let calls5C = [];
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      calls5C.push(body.model);
      if (body.model === 'nvidia/nemotron-3-ultra-550b-a55b') {
        return new Response(JSON.stringify({ error: { message: 'Upstream overloaded' } }), { status: 503 });
      }
      return makeSseResponse([
        { choices: [{ delta: { content: 'Fallback MiniMax sukses.' }, finish_reason: 'stop' }] }
      ]);
    };
    const resFailover = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proToken}` },
        body: JSON.stringify({ message: 'Tes failover' })
      }),
      env
    );
    const eventsFailover = parseSseEvents(await resFailover.text());
    const metaFailover = eventsFailover.find((e) => e.type === 'meta');
    const doneFailover = eventsFailover.find((e) => e.type === 'done');
    assert.deepEqual(calls5C, ['nvidia/nemotron-3-ultra-550b-a55b', 'minimaxai/minimax-m3.1-flash']);
    assert.equal(metaFailover.model, 'minimaxai/minimax-m3.1-flash');
    assert.equal(doneFailover.fallback_used, true);

    // 5D. Nemotron drops stream AFTER visible chunk -> MUST NOT splice MiniMax fallback; preserves conversationId on error
    let calls5D = [];
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      calls5D.push(body.model);
      return makeBrokenStreamResponse([{ choices: [{ delta: { content: 'Sebagian teks Nemotron ' } }] }], 'Socket reset');
    };
    const resMidDrop = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proToken}` },
        body: JSON.stringify({ message: 'Tes mid stream drop' })
      }),
      env
    );
    const eventsMidDrop = parseSseEvents(await resMidDrop.text());
    const errMidDrop = eventsMidDrop.find((e) => e.type === 'error');
    assert.deepEqual(calls5D, ['nvidia/nemotron-3-ultra-550b-a55b'], 'Mid-stream error must NOT trigger MiniMax fallback');
    assert.ok(errMidDrop && errMidDrop.conversationId && errMidDrop.userMessageId);

    // 5E. Niche Search-to-Answer (MayatSilicon Kernel) uses SerpApi + synthesizes Nemotron answer without empty response
    let sawWebSourceContext = false;
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.startsWith('https://serpapi.com/search.json')) {
        return new Response(
          JSON.stringify({
            organic_results: [
              {
                title: 'MayatSilicon Kernel — Xiaomi Mi A1 (tissot)',
                link: 'https://github.com/mayatsilicon/android_kernel_xiaomi_tissot',
                snippet: 'MayatSilicon Kernel adalah custom kernel Linux untuk Xiaomi Mi A1 (tissot) dengan tuning scheduler & baterai.'
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.includes('github.com/mayatsilicon')) {
        return new Response('<html><title>MayatSilicon Kernel</title><body>Custom kernel for tissot Xiaomi Mi A1.</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' }
        });
      }
      const body = JSON.parse(String(init?.body || '{}'));
      const sysMsg = String(body.messages?.[0]?.content || '');
      sawWebSourceContext = sysMsg.includes('[WEB SOURCE') && sysMsg.includes('MayatSilicon');
      return makeSseResponse([
        { choices: [{ delta: { content: 'MayatSilicon Kernel adalah custom kernel Android untuk Xiaomi Mi A1 (tissot).' }, finish_reason: 'stop' }] }
      ]);
    };
    const resNiche = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proToken}` },
        body: JSON.stringify({ message: 'Cari informasi tentang MayatSilicon Kernel untuk Xiaomi Mi A1 tissot' })
      }),
      env
    );
    assert.equal(resNiche.status, 200);
    const eventsNiche = parseSseEvents(await resNiche.text());
    const doneNiche = eventsNiche.find((e) => e.type === 'done');
    assert.equal(sawWebSourceContext, true, 'Web search results must reach Nemotron system context');
    assert.ok(Array.isArray(doneNiche?.sources) && doneNiche.sources.length >= 1);
    assert.equal(doneNiche.model, 'nvidia/nemotron-3-ultra-550b-a55b');
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('6. Parity check: server.ts uses NVIDIA timeouts, reasoning_effort, watchdog, & latency tracker', () => {
  const serverSource = fs.readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.ok(serverSource.includes('resolveNvidiaTimeouts'));
  assert.ok(serverSource.includes('resolveNvidiaReasoningConfig'));
  assert.ok(serverSource.includes('readStreamChunkWithWatchdog'));
  assert.ok(serverSource.includes('createStageLatencyTracker'));
});
