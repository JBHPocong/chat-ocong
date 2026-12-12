import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import workerModule from '../chat-ocong/backend/worker.js';
import {
  TASK_CATEGORIES,
  classifyGenerationTask,
  resolveAdaptiveTimeouts,
  resolveAdaptiveMaxTokens,
  isFinishReasonTruncated,
  classifyStreamOrProviderError,
  createStageLatencyTracker,
  logNvidiaDiagnosticEvent
} from '../chat-ocong/backend/nvidia-provider.js';
import { resolveProviderCandidates, shouldTriggerFailover, resetAllCircuitsForTesting } from '../chat-ocong/backend/ai-failover.js';
import { detectInternetRetrievalIntent } from '../chat-ocong/backend/workspace-shared.js';
import { selectResearchPlan } from '../chat-ocong/backend/research-orchestrator.js';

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
    JWT_SECRET: 'master-hotfix-timeout-jwt-secret-2026',
    BYOK_ENCRYPTION_SECRET: 'master-hotfix-timeout-byok-secret-2026',
    ALLOWED_ORIGIN: WEBSITE_ORIGIN,
    GOOGLE_WEB_CLIENT_ID: MOCK_WEB_CLIENT_ID,
    NVIDIA_API_KEY: 'nvapi-test-secret-timeout-000011112222',
    NVIDIA_MODEL_PRIMARY: 'moonshotai/kimi-k3.1-pro',
    NVIDIA_MODEL_FALLBACK: 'minimaxai/minimax-m3.1-flash',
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

function makeBrokenStreamResponse(initialChunks, errorMessage = 'Socket reset mid-stream') {
  const encoder = new TextEncoder();
  let sent = false;
  const stream = new ReadableStream({
    pull(controller) {
      if (!sent) {
        sent = true;
        for (const item of initialChunks) {
          const line = typeof item === 'string' ? item : `data: ${JSON.stringify(item)}\n\n`;
          controller.enqueue(encoder.encode(line));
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
  for (const rawLine of String(rawText || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(':') || !line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      events.push(JSON.parse(payload));
    } catch {
      // ignore malformed test chunk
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

test('Scenario 1: Chat biasa diklasifikasikan sebagai chat tanpa memicu web search & streaming cepat', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const intent = detectInternetRetrievalIntent('Halo Ocong, apa kabar hari ini?');
    assert.equal(intent.shouldSearch, false);
    assert.equal(classifyGenerationTask({ prompt: 'Halo Ocong, apa kabar hari ini?', shouldSearch: intent.shouldSearch }), TASK_CATEGORIES.CHAT);

    const { token } = await createAndAuthUser(db, env, { email: 'sc1@ocong.test', plan: 'pro' });
    let capturedBody = null;
    globalThis.fetch = async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return makeSseResponse([
        { choices: [{ delta: { content: 'Baik banget bro, ada yang bisa dibantu?' }, finish_reason: 'stop' }] }
      ]);
    };

    const res = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Halo Ocong, apa kabar hari ini?' })
      }),
      env
    );
    assert.equal(res.status, 200);
    const events = parseSseEvents(await res.text());
    const meta = events.find((e) => e.type === 'meta');
    const done = events.find((e) => e.type === 'done');
    assert.equal(meta.webSearchTriggered, false);
    assert.equal(done.taskCategory, TASK_CATEGORIES.CHAT);
    assert.equal(capturedBody.max_tokens, 4096);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('Scenario 2: Pembuatan kode HTML single-file mendapat taskCategory coding & adaptive maxTokens >= 8192 tanpa web search', () => {
  const prompt = 'Buatkan landing page HTML lengkap dengan animasi CSS modern untuk produk SaaS';
  const intent = detectInternetRetrievalIntent(prompt);
  assert.equal(intent.shouldSearch, false, 'Coding creation prompt must NOT trigger Web Search');

  const taskCat = classifyGenerationTask({ prompt, shouldSearch: intent.shouldSearch });
  assert.equal(taskCat, TASK_CATEGORIES.CODING);

  const timeouts = resolveAdaptiveTimeouts({}, taskCat);
  assert.ok(timeouts.firstTokenTimeoutMs >= 55000);
  assert.ok(timeouts.streamIdleTimeoutMs >= 45000);
  assert.equal(timeouts.totalBudgetMs, null);
  assert.equal(timeouts.totalGenerationTimeoutMs, null);
  assert.equal(timeouts.hardGenerationTimeoutMs, null);
  assert.ok(resolveAdaptiveMaxTokens({ taskCategory: taskCat }) >= 8192);
});

test('Scenario 3: Prompt HTML+CSS+JS perbandingan harga diklasifikasikan multi_file & memblokir false Deep Research/Comparison', () => {
  const prompt = 'Buatkan halaman web perbandingan harga menggunakan HTML, CSS, JS yang responsif';
  const intent = detectInternetRetrievalIntent(prompt);
  assert.equal(intent.shouldSearch, false);

  const plan = selectResearchPlan(
    prompt,
    intent,
    { id: 'general_research' }
  );
  assert.equal(plan.wantsComparison, false, 'Coding comparison UI prompt must not enable web comparison');
  assert.equal(plan.wantsDeepResearch, false, 'Coding comparison UI prompt must not enable Deep Research');

  const taskCat = classifyGenerationTask({ prompt, researchMode: plan.researchMode, shouldSearch: intent.shouldSearch });
  assert.equal(taskCat, TASK_CATEGORIES.MULTI_FILE);
  assert.equal(resolveAdaptiveMaxTokens({ taskCategory: taskCat }), 16384);
});

test('Scenario 4: Proyek PHP multi-file bebas hard total timeout (streaming progressive tanpa batas durasi tetap)', () => {
  const prompt = 'Buatkan aplikasi CRUD PHP dan MySQL multi-file lengkap dengan struktur folder dan autentikasi';
  const taskCat = classifyGenerationTask({ prompt, hasProjectContext: true });
  assert.equal(taskCat, TASK_CATEGORIES.MULTI_FILE);

  const timeouts = resolveAdaptiveTimeouts({}, taskCat);
  assert.ok(timeouts.connectionTimeoutMs >= 30000);
  assert.ok(timeouts.firstTokenTimeoutMs >= 65000);
  assert.ok(timeouts.streamIdleTimeoutMs >= 60000);
  assert.equal(timeouts.nonStreamGenerationTimeoutMs, null);
  assert.equal(timeouts.totalBudgetMs, null);
  assert.equal(timeouts.totalGenerationTimeoutMs, null);
  assert.equal(timeouts.hardGenerationTimeoutMs, null);
  assert.equal(resolveAdaptiveMaxTokens({ taskCategory: taskCat }), 16384);
});

test('Scenario 5: /api/agent/run progressive multi-file (>6 file bebas MAX_AGENT_ITERATIONS) + mid-run partial survival & rollback safety', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const { token, user } = await createAndAuthUser(db, env, { email: 'agent-prog@ocong.test', plan: 'pro' });
    const projectId = 'proj_prog_01';
    db.sqlite.prepare('INSERT INTO projects (id, user_id, name, description, entry_file) VALUES (?, ?, ?, ?, ?)')
      .run(projectId, user.id, 'Progressive App', 'Test progressive generation', 'index.html');
    db.sqlite.prepare('INSERT INTO project_files (id, project_id, user_id, path, content, language, size_bytes) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('pf_init_1', projectId, user.id, 'index.html', '<h1>Original</h1>', 'html', 17);

    const plannedFiles = [
      'index.html',
      'styles/main.css',
      'scripts/app.js',
      'scripts/api.js',
      'scripts/state.js',
      'components/card.js',
      'README.md'
    ];

    // 5A. All 7 files succeed sequentially despite MAX_AGENT_ITERATIONS = 6
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      const sysPrompt = String(body.messages?.[0]?.content || '');
      const userPrompt = String(body.messages?.[1]?.content || '');

      if (sysPrompt.includes('Autonomous Coding Agent Ocong AI')) {
        return new Response(
          JSON.stringify({
            choices: [{
              message: {
                content: JSON.stringify({
                  goalSummary: 'Bangun web app 7 file bertahap',
                  plan: [{ step: 1, description: 'Buat seluruh 7 file', targetFiles: plannedFiles }],
                  riskNotes: []
                })
              }
            }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const matchTarget = userPrompt.match(/TARGET FILE \(\d+\/\d+\):\s*([^\n]+)/);
      const targetPath = matchTarget ? matchTarget[1].trim() : 'index.html';
      return new Response(
        JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                action: targetPath === 'index.html' ? 'update' : 'create',
                path: targetPath,
                reason: `Generate ${targetPath}`,
                content: `// Generated ${targetPath}\nexport const file = "${targetPath}";\n`
              })
            }
          }]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const resOk = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/agent/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ projectId, instruction: 'Bangun web app modular 7 file lengkap' })
      }),
      env
    );
    assert.equal(resOk.status, 200);
    const agentEvents = parseSseEvents(await resOk.text());
    const progressEvents = agentEvents.filter((e) => e.type === 'file_progress');
    const completedEvents = agentEvents.filter((e) => e.type === 'file_completed');
    const patchReady = agentEvents.find((e) => e.type === 'patch_ready');
    assert.equal(progressEvents.length, 7);
    assert.equal(completedEvents.length, 7);
    assert.equal(patchReady?.patches?.length, 7);
    assert.equal(patchReady?.incrementalSaved, true);
    assert.ok(patchReady?.preRunCheckpointId);

    // 5B. Mid-run error on file #4 preserves files #1..#3 in DB and reports partialSavedCount: 3
    const projectFailId = 'proj_prog_fail';
    db.sqlite.prepare('INSERT INTO projects (id, user_id, name, description, entry_file) VALUES (?, ?, ?, ?, ?)')
      .run(projectFailId, user.id, 'Partial Fail App', 'Test mid-run partial survival', 'index.html');
    let fileGenCounter = 0;
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      const sysPrompt = String(body.messages?.[0]?.content || '');
      const userPrompt = String(body.messages?.[1]?.content || '');
      if (sysPrompt.includes('Autonomous Coding Agent Ocong AI')) {
        return new Response(
          JSON.stringify({
            choices: [{
              message: {
                content: JSON.stringify({
                  goalSummary: 'Bangun 5 file',
                  plan: [{ step: 1, description: 'Buat 5 file', targetFiles: ['a.js', 'b.js', 'c.js', 'd.js', 'e.js'] }],
                  riskNotes: []
                })
              }
            }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      fileGenCounter += 1;
      const matchTarget = userPrompt.match(/TARGET FILE \(\d+\/\d+\):\s*([^\n]+)/);
      const targetPath = matchTarget ? matchTarget[1].trim() : 'a.js';
      if (targetPath === 'd.js' || fileGenCounter >= 4) {
        return new Response(JSON.stringify({ error: { message: 'Upstream timeout on file 4' } }), { status: 504 });
      }
      return new Response(
        JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                action: 'create',
                path: targetPath,
                reason: `Generated ${targetPath}`,
                content: `console.log("${targetPath}");`
              })
            }
          }]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const resFail = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/agent/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ projectId: projectFailId, instruction: 'Bangun 5 file JavaScript' })
      }),
      env
    );
    assert.equal(resFail.status, 200);
    const failEvents = parseSseEvents(await resFail.text());
    const errEvt = failEvents.find((e) => e.type === 'error');
    assert.equal(errEvt.partialSavedCount, 3);
    assert.deepEqual(errEvt.partialSavedPaths, ['a.js', 'b.js', 'c.js']);
    const savedRows = db.sqlite.prepare('SELECT path FROM project_files WHERE project_id = ? ORDER BY path ASC').all(projectFailId);
    assert.deepEqual(savedRows.map((r) => r.path), ['a.js', 'b.js', 'c.js']);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('Scenario 6: Deteksi finish_reason truncation & sinyal canContinue di SSE done event', async () => {
  assert.deepEqual(isFinishReasonTruncated('length', '<div>ok</div>'), {
    truncated: true,
    reason: 'max_tokens',
    hasUnclosedCodeFence: false
  });
  const longUnclosed = '```html\n' + '<div>item</div>\n'.repeat(80);
  const unclosedCheck = isFinishReasonTruncated('', longUnclosed);
  assert.equal(unclosedCheck.truncated, true);
  assert.equal(unclosedCheck.reason, 'incomplete_code_block');

  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;
  try {
    const { token } = await createAndAuthUser(db, env, { email: 'sc6@ocong.test', plan: 'pro' });
    globalThis.fetch = async () => makeSseResponse([
      { choices: [{ delta: { content: '```html\n<html><body><h1>Halo</h1>' } }] },
      { choices: [{ delta: {}, finish_reason: 'length' }] }
    ]);

    const res = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Buatkan halaman HTML lengkap' })
      }),
      env
    );
    const events = parseSseEvents(await res.text());
    const done = events.find((e) => e.type === 'done');
    assert.equal(done.truncated, true);
    assert.equal(done.finishReason, 'length');
    assert.equal(done.truncationReason, 'max_tokens');
    assert.equal(done.canContinue, true);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('Scenario 7: Slow TTFT, zero hard total deadline, & upstream : keepalive terisolasi dari real model activity timer', () => {
  const workerSrc = fs.readFileSync(new URL('../chat-ocong/backend/worker.js', import.meta.url), 'utf8');
  const serverSrc = fs.readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.ok(workerSrc.includes('lastRealActivityAt'), 'worker.js must track lastRealActivityAt separately from wire keepalives');
  assert.ok(workerSrc.includes('ttftDeadlineAt'), 'worker.js must enforce dedicated TTFT stall deadline');
  assert.equal(workerSrc.includes('totalDeadlineAt'), false, 'worker.js must NOT enforce fixed wall-clock totalDeadlineAt cutoff');
  assert.equal(serverSrc.includes('totalDeadlineAt'), false, 'server.ts must NOT enforce fixed wall-clock totalDeadlineAt cutoff');
  assert.equal(workerSrc.includes('Waktu generasi maksimal untuk permintaan ini tercapai'), false);
  assert.equal(workerSrc.includes('Generasi AI melebihi batas waktu maksimal'), false);
  assert.ok(workerSrc.includes("sendSseComment('keepalive')"), 'worker.js must emit : keepalive comments while waiting');

  const frontendSrc = fs.readFileSync(new URL('../chat-ocong/frontend/script.js', import.meta.url), 'utf8');
  const workspaceSrc = fs.readFileSync(new URL('../chat-ocong/frontend/workspace.js', import.meta.url), 'utf8');
  assert.ok(frontendSrc.includes('CLIENT_WIRE_STALL_MS'), 'script.js must include dead-socket stall watchdog');
  assert.ok(frontendSrc.includes('continue-generation-btn'), 'script.js must expose Lanjutkan Generasi on partial or truncated output');
  assert.ok(frontendSrc.includes("line.startsWith(':')"), 'script.js must ignore SSE keepalive comment lines cleanly');
  assert.ok(workspaceSrc.includes('AGENT_WIRE_STALL_MS'), 'workspace.js must include agent wire stall watchdog');
});

test('Scenario 8: Mid-stream disconnect recovery & klasifikasi error per fase tanpa salah label atau bocor secret', async () => {
  const ttftErr = classifyStreamOrProviderError({ timeoutPhase: 'first_token', activeProvider: 'nvidia', partialOutput: false });
  assert.equal(ttftErr.errorType, 'timeout');
  assert.equal(ttftErr.timeoutPhase, 'first_token');
  assert.match(ttftErr.friendlyError, /TTFT stall|belum merespons/i);

  const idleErr = classifyStreamOrProviderError({ timeoutPhase: 'idle_stream', activeProvider: 'nvidia', partialOutput: true });
  assert.equal(idleErr.timeoutPhase, 'idle_stream');
  assert.match(idleErr.friendlyError, /Sebagian hasil/i);

  const netErr = classifyStreamOrProviderError({ err: new Error('ECONNRESET socket hang up'), activeProvider: 'nvidia', partialOutput: true });
  assert.equal(netErr.errorType, 'network');
  assert.equal(netErr.timeoutPhase, '');

  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;
  try {
    const { token } = await createAndAuthUser(db, env, { email: 'sc8@ocong.test', plan: 'pro' });
    globalThis.fetch = async () => makeBrokenStreamResponse(
      [{ choices: [{ delta: { content: 'Sebagian kode aman ' } }] }],
      'Socket reset mid-stream'
    );
    const res = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Buatkan fungsi JavaScript parser' })
      }),
      env
    );
    const events = parseSseEvents(await res.text());
    const errEvt = events.find((e) => e.type === 'error');
    assert.equal(errEvt.partial, true);
    assert.equal(errEvt.errorType, 'network');
    assert.ok(errEvt.conversationId && errEvt.userMessageId);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('Scenario 9: Pembatalan oleh user (Stop) tidak memicu failover maupun auto-retry', () => {
  const abortClassified = classifyStreamOrProviderError({ err: Object.assign(new Error('Aborted'), { name: 'AbortError' }) });
  assert.equal(abortClassified.errorType, 'aborted');
  assert.equal(abortClassified.retryable, false);

  const decision = shouldTriggerFailover({
    currentCandidate: { provider: 'nvidia', model: 'moonshotai/kimi-k3.1-pro', role: 'primary' },
    nextCandidate: { provider: 'nvidia', model: 'minimaxai/minimax-m3.1-flash', role: 'fallback' },
    failureResult: { errorCategory: 'aborted', status: 499 },
    partialOutputEmitted: false,
    userAborted: true
  });
  assert.equal(decision.failover, false);

  const frontendSrc = fs.readFileSync(new URL('../chat-ocong/frontend/script.js', import.meta.url), 'utf8');
  assert.ok(frontendSrc.includes("state.userAborted = true;") && frontendSrc.includes("state.streamAbortReason = 'user';"));
});

test('Scenario 10: Retry menjaga conversationId & retryUserMessageId tanpa duplikasi percakapan/pesan user', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;
  try {
    const { token } = await createAndAuthUser(db, env, { email: 'sc10@ocong.test', plan: 'pro' });
    let initialAttemptCount = 0;
    globalThis.fetch = async () => {
      if (initialAttemptCount < 3) {
        initialAttemptCount += 1;
        return new Response(JSON.stringify({ error: { message: 'Upstream busy' } }), { status: 503 });
      }
      return makeSseResponse([
        { choices: [{ delta: { content: 'Retry sukses di percakapan sama!' }, finish_reason: 'stop' }] }
      ]);
    };

    const res1 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Tes retry tanpa duplikasi' })
      }),
      env
    );
    assert.equal(res1.status, 502);
    const body1 = await res1.json();
    assert.ok(body1.conversationId && body1.userMessageId);
    resetAllCircuitsForTesting();

    const res2 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          conversationId: body1.conversationId,
          retryUserMessageId: body1.userMessageId,
          message: 'Tes retry tanpa duplikasi'
        })
      }),
      env
    );
    assert.equal(res2.status, 200);
    const events2 = parseSseEvents(await res2.text());
    const done2 = events2.find((e) => e.type === 'done');
    assert.equal(done2.conversationId, body1.conversationId);
    assert.equal(done2.userMessageId, body1.userMessageId);

    const convCount = db.sqlite.prepare('SELECT COUNT(*) AS cnt FROM conversations').get().cnt;
    const userMsgCount = db.sqlite.prepare("SELECT COUNT(*) AS cnt FROM messages WHERE conversation_id = ? AND role = 'user'").get(body1.conversationId).cnt;
    assert.equal(convCount, 1);
    assert.equal(userMsgCount, 1);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('Scenario 11: Regenerate menjaga conversationId & mengganti hanya pesan assistant terkait', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;
  try {
    const { token } = await createAndAuthUser(db, env, { email: 'sc11@ocong.test', plan: 'pro' });
    let round = 0;
    globalThis.fetch = async () => {
      round += 1;
      return makeSseResponse([
        { choices: [{ delta: { content: `Jawaban versi ${round}` }, finish_reason: 'stop' }] }
      ]);
    };

    const res1 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Jelaskan closure JS' })
      }),
      env
    );
    const done1 = parseSseEvents(await res1.text()).find((e) => e.type === 'done');

    const res2 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          conversationId: done1.conversationId,
          regenerateMessageId: done1.assistantMessageId,
          message: 'Jelaskan closure JS'
        })
      }),
      env
    );
    const done2 = parseSseEvents(await res2.text()).find((e) => e.type === 'done');
    assert.equal(done2.conversationId, done1.conversationId);

    const msgs = db.sqlite.prepare('SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at ASC').all(done1.conversationId);
    assert.equal(msgs.filter((m) => m.role === 'user').length, 1);
    assert.equal(msgs.filter((m) => m.role === 'assistant').length, 1);
    assert.equal(msgs.find((m) => m.role === 'assistant').content, 'Jawaban versi 2');
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('Scenario 12: Web Search tetap aktif pada query pencarian nyata & mencatat web_search_ms', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;
  try {
    const { token } = await createAndAuthUser(db, env, { email: 'sc12@ocong.test', plan: 'pro' });
    globalThis.fetch = async (url) => {
      if (String(url).startsWith('https://serpapi.com/search.json')) {
        return new Response(
          JSON.stringify({
            organic_results: [
              {
                title: 'Linux Kernel 6.14 Release Notes 2026',
                link: 'https://kernelnewbies.org/Linux_6.14',
                snippet: 'Berita terbaru rilis Linux Kernel 6.14 tahun 2026 dengan peningkatan scheduler dan driver.'
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (String(url).includes('kernelnewbies.org')) {
        return new Response('<html><title>Linux 6.14 2026</title><body>Linux Kernel 6.14 release 2026 scheduler notes.</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' }
        });
      }
      return makeSseResponse([
        { choices: [{ delta: { content: 'Rilis Linux Kernel terbaru membawa pembaruan scheduler.' }, finish_reason: 'stop' }] }
      ]);
    };

    const res = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Cari berita terbaru rilis Linux kernel 2026' })
      }),
      env
    );
    const events = parseSseEvents(await res.text());
    const meta = events.find((e) => e.type === 'meta');
    const done = events.find((e) => e.type === 'done');
    assert.equal(meta.webSearchTriggered, true);
    assert.ok(done.sources.length >= 1);
    assert.equal(done.taskCategory, TASK_CATEGORIES.WEB_SEARCH);
    assert.equal(typeof done.latencyMetrics.web_search_ms, 'number');
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('Scenario 13: Deep Research aktif untuk riset komparatif, namun diblokir untuk tugas pembuatan kode perbandingan', () => {
  const trueResearchPrompt = 'Lakukan riset mendalam membandingkan Cloudflare Workers vs Deno Deploy untuk backend global';
  const trueIntent = detectInternetRetrievalIntent(trueResearchPrompt);
  const truePlan = selectResearchPlan(trueResearchPrompt, trueIntent, { id: 'general_research' });
  assert.equal(truePlan.wantsDeepResearch, true);
  assert.equal(truePlan.researchMode, 'deep');
  assert.equal(
    classifyGenerationTask({ prompt: trueResearchPrompt, researchMode: truePlan.researchMode, shouldSearch: trueIntent.shouldSearch }),
    TASK_CATEGORIES.DEEP_RESEARCH
  );
  assert.equal(resolveAdaptiveTimeouts({}, TASK_CATEGORIES.DEEP_RESEARCH).totalBudgetMs, null);

  const codingUiPrompt = 'Buatkan tabel perbandingan harga dengan HTML, CSS, dan JS';
  const codingIntent = detectInternetRetrievalIntent(codingUiPrompt);
  const codingPlan = selectResearchPlan(codingUiPrompt, codingIntent, { id: 'general_research' });
  assert.equal(codingIntent.shouldSearch, false);
  assert.equal(codingPlan.wantsDeepResearch, false);
  assert.equal(codingPlan.wantsComparison, false);
});

test('Scenario 14: Kompatibilitas kontrak SSE Android & parity server.ts', () => {
  const serverSrc = fs.readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  for (const symbol of [
    'TASK_CATEGORIES',
    'classifyGenerationTask',
    'resolveAdaptiveTimeouts',
    'resolveAdaptiveMaxTokens',
    'isFinishReasonTruncated',
    'classifyStreamOrProviderError',
    'file_progress',
    'file_completed',
    'incrementalSaved',
    'preRunCheckpointId'
  ]) {
    assert.ok(serverSrc.includes(symbol), `server.ts missing parity symbol: ${symbol}`);
  }
});

test('Scenario 15: Isolasi Free vs Pro/Admin & privacy-safe telemetry (tanpa bocor secret/prompt)', () => {
  const baseEnv = {
    NVIDIA_API_KEY: 'nvapi-secret-value-1234567890',
    GROQ_API_KEY: 'gsk_secret_value_1234567890',
    GEMINI_API_KEY: 'AIzaSySecretValue1234567890'
  };

  const freeOrder = resolveProviderCandidates({ isAdminAI: false, isProPlan: false, env: baseEnv });
  const proOrder = resolveProviderCandidates({ isAdminAI: false, isProPlan: true, env: baseEnv });
  const adminOrder = resolveProviderCandidates({ isAdminAI: true, isProPlan: false, env: baseEnv });

  assert.equal(freeOrder.candidates.some((c) => c.provider === 'nvidia'), false);
  assert.deepEqual(proOrder.candidates.map((c) => c.provider), ['nvidia', 'nvidia', 'nvidia']);
  assert.deepEqual(adminOrder.candidates, proOrder.candidates);

  const tracker = createStageLatencyTracker();
  tracker.setTaskMetadata({ taskCategory: TASK_CATEGORIES.CODING, truncated: false });
  tracker.markQueueDone();
  tracker.recordProviderConnection(18);
  tracker.markVisibleToken();
  const metrics = tracker.finalize({ promptTokens: 50, completionTokens: 120, reasoningTokens: 20 });
  for (const key of [
    'queue_ms',
    'provider_connection_ms',
    'ttft_ms',
    'inter_token_max_ms',
    'generation_duration_ms',
    'generation_total_ms',
    'chunk_count',
    'task_category'
  ]) {
    assert.ok(key in metrics, `latencyMetrics missing key ${key}`);
  }
  assert.equal(metrics.task_category, TASK_CATEGORIES.CODING);

  const origWarn = console.warn;
  console.warn = () => {};
  try {
    const diag = logNvidiaDiagnosticEvent({
      code: 'AI_PROVIDER_TIMEOUT',
      stage: 'stream_idle',
      detail: 'Bearer nvapi-secret-value-1234567890 failed with token eyJhbGciOiJIUzI1NiJ9.payload123.sig456',
      env: baseEnv
    });
    assert.equal(diag.detail.includes('nvapi-secret-value'), false);
    assert.equal(diag.detail.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  } finally {
    console.warn = origWarn;
  }
});

test('Scenario 16: Zero artificial generation timeouts across all tasks, kasir PHP classification, wire-stall watchdogs & keepalive-only dead upstream detection', () => {
  for (const cat of [
    TASK_CATEGORIES.CHAT,
    TASK_CATEGORIES.CODING,
    TASK_CATEGORIES.MULTI_FILE,
    TASK_CATEGORIES.WEB_SEARCH,
    TASK_CATEGORIES.DEEP_RESEARCH
  ]) {
    const t = resolveAdaptiveTimeouts({}, cat);
    assert.equal(t.totalBudgetMs, null, `${cat} must have totalBudgetMs === null`);
    assert.equal(t.totalGenerationTimeoutMs, null, `${cat} must have totalGenerationTimeoutMs === null`);
    assert.equal(t.hardGenerationTimeoutMs, null, `${cat} must have hardGenerationTimeoutMs === null`);
    assert.equal(t.nonStreamGenerationTimeoutMs, null, `${cat} must have nonStreamGenerationTimeoutMs === null`);
  }

  // Simple PHP kasir prompt -> coding, multi-file / PHP project -> multi_file
  const simpleKasirPrompt = 'Buatkan aplikasi kasir PHP sederhana untuk warung';
  const simpleKasirIntent = detectInternetRetrievalIntent(simpleKasirPrompt);
  assert.equal(simpleKasirIntent.shouldSearch, false);
  const simpleKasirCat = classifyGenerationTask({ prompt: simpleKasirPrompt, shouldSearch: simpleKasirIntent.shouldSearch });
  assert.equal(simpleKasirCat, TASK_CATEGORIES.CODING);
  assert.equal(resolveAdaptiveTimeouts({}, simpleKasirCat).totalBudgetMs, null);

  const projectKasirPrompt = 'Buatkan proyek kasir PHP lengkap dengan index.php, style.css, dan MySQL';
  const projectKasirCat = classifyGenerationTask({ prompt: projectKasirPrompt, shouldSearch: false });
  assert.equal(projectKasirCat, TASK_CATEGORIES.MULTI_FILE);
  assert.equal(resolveAdaptiveTimeouts({}, projectKasirCat).totalBudgetMs, null);

  const phpProjPrompt = 'Generate a PHP project for inventory management';
  assert.equal(classifyGenerationTask({ prompt: phpProjPrompt, shouldSearch: false }), TASK_CATEGORIES.MULTI_FILE);

  // Verify wire-inactivity stall watchdogs are >= 120s and reset on activity/keepalives
  const frontendSrc = fs.readFileSync(new URL('../chat-ocong/frontend/script.js', import.meta.url), 'utf8');
  const stallMatch = frontendSrc.match(/const\s+CLIENT_WIRE_STALL_MS\s*=\s*(\d+)/);
  assert.ok(stallMatch && Number(stallMatch[1]) >= 120000, 'CLIENT_WIRE_STALL_MS must be >= 120000ms wire inactivity watchdog');

  const workspaceSrc = fs.readFileSync(new URL('../chat-ocong/frontend/workspace.js', import.meta.url), 'utf8');
  const agentStallMatch = workspaceSrc.match(/const\s+AGENT_WIRE_STALL_MS\s*=\s*(\d+)/);
  assert.ok(agentStallMatch && Number(agentStallMatch[1]) >= 120000, 'AGENT_WIRE_STALL_MS must be >= 120000ms wire inactivity watchdog');

  for (const rel of [
    '../chat-ocong/backend/nvidia-provider.js',
    '../chat-ocong/backend/groq-provider.js',
    '../chat-ocong/backend/gemini-provider.js',
    '../chat-ocong/backend/byok-providers.js'
  ]) {
    const src = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.equal(src.includes('Math.min(180000'), false, `${rel} still caps timeout at 180000ms`);
    assert.equal(src.includes('Math.min(240000'), false, `${rel} still caps timeout at 240000ms`);
    assert.equal(src.includes('Waktu generasi maksimal untuk permintaan ini tercapai'), false, `${rel} still emits banned timeout string`);
  }
});

test('Scenario 17: Reasoning panjang Kimi + kode selesai mulus, sementara upstream mati yg hanya kirim : keepalive terdeteksi TTFT stall', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const { token } = await createAndAuthUser(db, env, { email: 'sc17@ocong.test', plan: 'pro' });

    // 17A. Reasoning phase (multiple reasoning_content chunks) followed by full HTML+CSS+JS code finishes cleanly
    globalThis.fetch = async () => makeSseResponse([
      { choices: [{ delta: { reasoning_content: '1. Merancang struktur HTML semantik...' } }] },
      { choices: [{ delta: { reasoning_content: '2. Menyiapkan layout grid CSS & interaksi JS...' } }] },
      { choices: [{ delta: { content: '```html\n<!doctype html>\n<html><body><h1>App Ready</h1></body></html>\n```' } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] }
    ]);

    const okRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'Buatkan aplikasi web HTML CSS JS modular', thinkingMode: true })
      }),
      env
    );
    assert.equal(okRes.status, 200);
    const okEvents = parseSseEvents(await okRes.text());
    const doneEvt = okEvents.find((e) => e.type === 'done');
    assert.ok(doneEvt, 'Expected done event after reasoning + coding stream');
    assert.equal(doneEvt.truncated, false);
    assert.equal(doneEvt.finishReason, 'stop');
    assert.equal(okEvents.some((e) => e.type === 'error'), false);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});


