import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';

import workerModule from '../chat-ocong/backend/worker.js';
import {
  DEFAULT_NVIDIA_PRIMARY_MODEL,
  DEFAULT_NVIDIA_FALLBACK_MODEL,
  DEFAULT_NVIDIA_FALLBACK_2_MODEL,
  extractOpenAiCompatTextParts,
  createSseEventDecoder,
  hasInterruptedStreamMarker,
  stripInterruptedStreamMarkers,
  hasUnclosedCodeFence,
  stripContinuationOverlap,
  mergeContinuationText
} from '../chat-ocong/backend/nvidia-provider.js';
import { collectSseCompletionResponse } from '../chat-ocong/backend/byok-providers.js';
import { resetAllCircuitsForTesting } from '../chat-ocong/backend/ai-failover.js';

const WEBSITE_ORIGIN = 'https://chat-ocongai.netlify.app';
const WORKER_ORIGIN = 'https://chat-ocong-api.workers.dev';
const TEST_JWT_SECRET = 'stream-resume-hotfix-jwt-secret-2026';
const TEST_NVIDIA_KEY = 'nvapi-stream-resume-sentinel-secret-9999';
const TEST_GROQ_KEY = 'gsk_stream-resume-sentinel-secret-8888';
const TEST_GEMINI_KEY = 'AIzaSyStreamResumeSentinelSecret7777';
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
    JWT_SECRET: TEST_JWT_SECRET,
    BYOK_ENCRYPTION_SECRET: 'stream-resume-byok-secret-2026',
    NVIDIA_API_KEY: TEST_NVIDIA_KEY,
    NVIDIA_MODEL_PRIMARY: DEFAULT_NVIDIA_PRIMARY_MODEL,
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

function parseWorkerSseEvents(rawText) {
  const decoder = createSseEventDecoder();
  const parsed = [...decoder.push(rawText), ...decoder.flush()];
  const events = [];
  for (const item of parsed) {
    if (!item.data || item.data === '[DONE]') continue;
    try {
      events.push(JSON.parse(item.data));
    } catch {
      // ignore non-JSON fallback lines
    }
  }
  return events;
}

function makeSseResponse(lines, { status = 200, contentType = 'text/event-stream; charset=utf-8' } = {}) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const item of lines) {
        const txt = typeof item === 'string' ? item : `data: ${JSON.stringify(item)}\n\n`;
        controller.enqueue(encoder.encode(txt));
      }
      controller.close();
    }
  });
  return new Response(body, { status, headers: { 'Content-Type': contentType } });
}

function makeDropMidStreamResponse(chunksBeforeError) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const c of chunksBeforeError) {
        const line = typeof c === 'string' ? c : `data: ${JSON.stringify(c)}\n\n`;
        controller.enqueue(encoder.encode(line));
      }
      setTimeout(() => {
        controller.error(new Error('Simulated network drop during streaming'));
      }, 10);
    }
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

test('1. OpenAI-compat content part extractor, SSE decoder, and continuation overlap helpers', async () => {
  assert.equal(extractOpenAiCompatTextParts('Halo Ocong'), 'Halo Ocong');
  assert.equal(
    extractOpenAiCompatTextParts([
      { type: 'text', text: 'Bagian 1 ' },
      { type: 'output_text', text: { value: 'Bagian 2' } },
      ' Bagian 3'
    ]),
    'Bagian 1 Bagian 2 Bagian 3'
  );
  assert.equal(extractOpenAiCompatTextParts({ text: 'Objek teks' }), 'Objek teks');

  const decoder = createSseEventDecoder();
  const evA = decoder.push('event: delta\r\ndata: {"a":1,\r\n');
  assert.equal(evA.length, 0);
  const evB = decoder.push('data: "b":2}\r\n\r\n: keepalive\r\ndata: {"c":3}');
  const sseB = evB.filter((e) => e.type === 'sse');
  const cmtB = evB.filter((e) => e.type === 'comment');
  assert.equal(sseB.length, 1);
  assert.equal(cmtB.length, 1);
  assert.equal(cmtB[0].raw, 'keepalive');
  assert.equal(sseB[0].event, 'delta');
  assert.equal(sseB[0].data, '{"a":1,\n"b":2}');
  const evFlush = decoder.flush().filter((e) => e.type === 'sse');
  assert.equal(evFlush.length, 1);
  assert.equal(evFlush[0].data, '{"c":3}');

  const interruptedText = '```php\n<?php\necho "Halo";\n\n_(Stream terputus sebelum selesai)_';
  assert.equal(hasInterruptedStreamMarker(interruptedText), true);
  assert.equal(stripInterruptedStreamMarkers(interruptedText), '```php\n<?php\necho "Halo";\n');
  assert.equal(hasUnclosedCodeFence(interruptedText), true);

  const overlapped = stripContinuationOverlap(
    '```php\n<?php\necho "Halo";\n',
    '```php\necho "Halo";\necho "Dunia";\n```'
  );
  assert.equal(overlapped, 'echo "Dunia";\n```');
  assert.equal(
    mergeContinuationText(interruptedText, '```php\necho "Halo";\necho "Dunia";\n```'),
    '```php\n<?php\necho "Halo";\necho "Dunia";\n```'
  );

  // BYOK collectSseCompletionResponse captures non-SSE JSON body even when header claims text/event-stream
  const jsonAsSse = new Response(
    JSON.stringify({
      choices: [{ message: { content: [{ type: 'text', text: 'Jawaban JSON fallback' }] }, finish_reason: 'stop' }]
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
  );
  const collected = await collectSseCompletionResponse(jsonAsSse, 'openai_compat', () => {});
  assert.equal(collected.content, 'Jawaban JSON fallback');
  assert.equal(collected.sawSseFraming, false);
});

test('2. Empty / whitespace-only delta triggers failover, and JSON/array content recovers final answer', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const { token } = await createAndAuthUser(db, env, { email: 'empty-recovery@ocong.test', plan: 'pro' });
    const attemptedModels = [];

    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), 'https://integrate.api.nvidia.com/v1/chat/completions');
      const body = JSON.parse(String(init?.body || '{}'));
      attemptedModels.push(body.model);

      // 1st model emits only whitespace + finish_reason=stop (previously poisoned hasClientVisibleOutput and blocked failover)
      if (attemptedModels.length === 1) {
        return makeSseResponse([
          { choices: [{ delta: { content: '   \n  ' } }] },
          { choices: [{ delta: {}, finish_reason: 'stop' }] },
          'data: [DONE]\n\n'
        ]);
      }

      // 2nd model returns non-SSE JSON payload under text/event-stream header with array content parts
      return new Response(
        JSON.stringify({
          choices: [{
            message: {
              content: [
                { type: 'text', text: 'Ini penjelasan lengkap ' },
                { type: 'output_text', text: { value: 'tentang mayatsilicon kernel.' } }
              ]
            },
            finish_reason: 'stop'
          }]
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } }
      );
    };

    const res = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ message: 'cari info tentang mayatsilicon kernel' })
      }),
      env
    );

    assert.equal(res.status, 200);
    const events = parseWorkerSseEvents(await res.text());
    const fullText = events.filter((e) => e.type === 'chunk').map((e) => e.text).join('');
    const doneEvt = events.find((e) => e.type === 'done');
    const errEvt = events.find((e) => e.type === 'error');

    assert.equal(errEvt, undefined, `Did not expect error event: ${JSON.stringify(errEvt)}`);
    assert.ok(doneEvt, 'Expected done event');
    assert.equal(fullText.trim(), 'Ini penjelasan lengkap tentang mayatsilicon kernel.');
    assert.deepEqual(attemptedModels, [DEFAULT_NVIDIA_PRIMARY_MODEL, DEFAULT_NVIDIA_FALLBACK_MODEL]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('3. Tool calling round with empty primary follow-up recovers cleanly & all-empty reports safe diagnostic', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const { token } = await createAndAuthUser(db, env, { email: 'tool-recovery@ocong.test', plan: 'pro' });
    let callCount = 0;

    globalThis.fetch = async (url, init) => {
      if (String(url).includes('integrate.api.nvidia.com')) {
        callCount += 1;
        const body = JSON.parse(String(init?.body || '{}'));
        if (callCount === 1) {
          // Tool call delta
          return makeSseResponse([
            {
              choices: [{
                delta: {
                  tool_calls: [{
                    index: 0,
                    id: 'call_ws_1',
                    type: 'function',
                    function: { name: 'web_search', arguments: '{"query":"mayatsilicon kernel"}' }
                  }]
                },
                finish_reason: 'tool_calls'
              }]
            },
            'data: [DONE]\n\n'
          ]);
        }
        if (callCount === 2) {
          // Primary returns empty after tool call -> should failover to fallback!
          assert.equal(body.model, DEFAULT_NVIDIA_PRIMARY_MODEL);
          return makeSseResponse([
            { choices: [{ delta: {}, finish_reason: 'stop' }] },
            'data: [DONE]\n\n'
          ]);
        }
        assert.equal(body.model, DEFAULT_NVIDIA_FALLBACK_MODEL);
        return makeSseResponse([
          { choices: [{ delta: { content: 'Hasil akhir setelah tool call sukses.' }, finish_reason: 'stop' }] },
          'data: [DONE]\n\n'
        ]);
      }
      // Web search fallback/internal fetches return quick empty/minimal JSON so tool completes fast
      return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };

    const res = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ message: 'cari info mayatsilicon kernel terbaru' })
      }),
      env
    );

    const events = parseWorkerSseEvents(await res.text());
    const text = events.filter((e) => e.type === 'chunk').map((e) => e.text).join('');
    assert.ok(events.some((e) => e.type === 'done'), 'Expected done event');
    assert.ok(text.includes('Hasil akhir setelah tool call sukses.'), `Unexpected text: ${text}`);

    // Now test all candidates empty -> clear error event with safe non-secret diagnostic
    resetAllCircuitsForTesting();
    globalThis.fetch = async () => makeSseResponse([
      { choices: [{ delta: { content: '' }, finish_reason: 'stop' }] },
      'data: [DONE]\n\n'
    ]);
    const failRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ message: 'pertanyaan test semua kosong' })
      }),
      env
    );
    const failRaw = await failRes.text();
    const failEvents = parseWorkerSseEvents(failRaw);
    const failErr = failEvents.find((e) => e.type === 'error');
    assert.ok(failErr, 'Expected explicit error event when all candidates return empty');
    assert.match(failErr.error, /tidak mengembalikan teks jawaban akhir/i);
    assert.ok(failErr.diagnostic && typeof failErr.diagnostic === 'object', 'Expected safe diagnostic payload');
    assert.equal(failRaw.includes(TEST_NVIDIA_KEY), false, 'Must NEVER leak API key in SSE');
    assert.equal(failRaw.includes(token), false, 'Must NEVER leak JWT in SSE');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('4. Mid-stream drop + multi-hop Lanjutkan Generasi without duplicate messages, overlap, or marker leakage', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const { token } = await createAndAuthUser(db, env, { email: 'resume-chain@ocong.test', plan: 'pro' });
    let phase = 1;
    const observedPayloads = [];

    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      observedPayloads.push(body);

      if (phase === 1) {
        // Initial coding request drops mid-code-fence!
        return makeDropMidStreamResponse([
          { choices: [{ delta: { content: '```php\n<?php\necho "Baris 1";\n' } }] }
        ]);
      }
      if (phase === 2) {
        // First resume: echoes redundant ```php + overlapping suffix, adds Baris 2, drops AGAIN!
        return makeDropMidStreamResponse([
          { choices: [{ delta: { content: '```php\necho "Baris 1";\necho "Baris 2";\n' } }] }
        ]);
      }
      // Second resume: overlaps Baris 2, finishes cleanly with closing code fence!
      return makeSseResponse([
        { choices: [{ delta: { content: 'echo "Baris 2";\necho "Baris 3";\n```' }, finish_reason: 'stop' }] },
        'data: [DONE]\n\n'
      ]);
    };

    // Step A: Initial request disconnects mid-stream
    const res1 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ message: 'Buatkan skrip PHP 3 baris sederhana' })
      }),
      env
    );
    const ev1 = parseWorkerSseEvents(await res1.text());
    const meta1 = ev1.find((e) => e.type === 'meta');
    const err1 = ev1.find((e) => e.type === 'error');
    assert.ok(meta1?.conversationId && meta1?.assistantMessageId);
    assert.ok(err1, 'Expected mid-stream error event');
    assert.equal(err1.partial, true);
    assert.equal(err1.canContinue, true);

    const convId = meta1.conversationId;
    const assistantMsgId = meta1.assistantMessageId;

    // Reload conversation from DB API: marker must be stripped and partial flags hydrated
    const convLoad1 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/conversations/${encodeURIComponent(convId)}`, {
        headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` }
      }),
      env
    );
    const convData1 = await convLoad1.json();
    assert.equal(convData1.messages.length, 2);
    assert.equal(convData1.messages[1].id, assistantMsgId);
    assert.equal(convData1.messages[1].is_partial, true);
    assert.equal(convData1.messages[1].can_continue, true);
    assert.equal(hasInterruptedStreamMarker(convData1.messages[1].content), false);
    assert.equal(convData1.messages[1].content.trimEnd(), '```php\n<?php\necho "Baris 1";');

    // Step B: Resume 1 — also drops mid-stream after adding Baris 2
    phase = 2;
    const res2 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          conversationId: convId,
          continueAssistantMessageId: assistantMsgId
        })
      }),
      env
    );
    const ev2 = parseWorkerSseEvents(await res2.text());
    const delta2 = ev2.filter((e) => e.type === 'chunk').map((e) => e.text).join('');
    const err2 = ev2.find((e) => e.type === 'error');
    assert.ok(err2, 'Expected second mid-stream error event');
    assert.equal(err2.partial, true);
    assert.equal(err2.canContinue, true);
    assert.ok(delta2.includes('echo "Baris 2";'), `Expected Baris 2 delta, got: ${delta2}`);
    assert.equal(delta2.includes('Baris 1'), false, `Should strip overlapping Baris 1, got: ${delta2}`);

    const rowCountAfterResume1 = db.sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM messages WHERE conversation_id = ?')
      .get(convId).cnt;
    assert.equal(rowCountAfterResume1, 2, 'Continuation must NOT insert duplicate user/assistant rows');

    // Step C: Resume 2 — finishes cleanly!
    phase = 3;
    const res3 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          conversationId: convId,
          continueAssistantMessageId: assistantMsgId
        })
      }),
      env
    );
    const ev3 = parseWorkerSseEvents(await res3.text());
    const done3 = ev3.find((e) => e.type === 'done');
    const delta3 = ev3.filter((e) => e.type === 'chunk').map((e) => e.text).join('');
    assert.ok(done3, 'Expected final done event after second resume');
    assert.equal(delta3.includes('Baris 2'), false, `Should strip overlapping Baris 2, got: ${delta3}`);
    assert.ok(delta3.includes('echo "Baris 3";'));

    const convLoadFinal = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/conversations/${encodeURIComponent(convId)}`, {
        headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` }
      }),
      env
    );
    const convFinal = await convLoadFinal.json();
    assert.equal(convFinal.messages.length, 2, 'Still exactly 1 user + 1 assistant message');
    assert.equal(convFinal.messages[1].is_partial, false);
    assert.equal(convFinal.messages[1].can_continue, false);
    assert.equal(hasInterruptedStreamMarker(convFinal.messages[1].content), false);
    assert.equal(
      convFinal.messages[1].content,
      '```php\n<?php\necho "Baris 1";\necho "Baris 2";\necho "Baris 3";\n```'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('5. Temporary mode continuation preserves partial text & context without DB writes', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const { token } = await createAndAuthUser(db, env, { email: 'temp-resume@ocong.test', plan: 'pro' });
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      const hasOrigUser = body.messages.some((m) => m.role === 'user' && String(m.content).includes('Pertanyaan awal'));
      assert.equal(hasOrigUser, true, 'Continuation must preserve original user prompt context');
      return makeSseResponse([
        { choices: [{ delta: { content: 'selesai lengkap.' }, finish_reason: 'stop' }] },
        'data: [DONE]\n\n'
      ]);
    };

    const res = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          temporary: true,
          continueAssistantMessageId: 'local_a_temp_1',
          continuationPartialText: 'Bagian awal yang belum ',
          clientHistory: [{ role: 'user', content: 'Pertanyaan awal sementara' }]
        })
      }),
      env
    );

    const events = parseWorkerSseEvents(await res.text());
    const doneEvt = events.find((e) => e.type === 'done');
    assert.ok(doneEvt, 'Expected done event in temporary mode continuation');
    assert.equal(doneEvt.finalContent, 'Bagian awal yang belum selesai lengkap.');
    assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS cnt FROM conversations').get().cnt, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('6. Frontend script.js and workspace.js compile cleanly & handle premature EOF, resume payload, and reload hydration', () => {
  const scriptSrc = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/frontend/script.js'), 'utf8');
  const workspaceSrc = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/frontend/workspace.js'), 'utf8');

  // Verify valid JS syntax for both large frontend bundles
  assert.doesNotThrow(() => new vm.Script(scriptSrc, { filename: 'script.js' }));
  assert.doesNotThrow(() => new vm.Script(workspaceSrc, { filename: 'workspace.js' }));

  // Verify critical regression contracts in frontend code
  assert.ok(scriptSrc.includes('continue-generation-btn'), 'Must preserve continue-generation-btn class');
  assert.ok(scriptSrc.includes('continueAssistantMessageId: isContinuation ? assistantMsg.id : undefined'));
  assert.ok(scriptSrc.includes('!sawDoneEvent && !sawErrorEvent && !state.userAborted'));
  assert.ok(scriptSrc.includes('Boolean(m.is_partial || m.failed_partial || hasRawMarker)'));
  assert.ok(workspaceSrc.includes('!sawDoneEvent && !sawErrorEvent && !patchReadyEvent'));
});
