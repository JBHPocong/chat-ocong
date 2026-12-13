import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import workerModule from '../chat-ocong/backend/worker.js';
import {
  buildNvidiaMessages,
  createStreamingThinkTagSplitter,
  extractOpenAiCompatReasoningField,
  stripThinkTagsOutsideCodeFences,
  parseNonStreamingNvidiaCompletion
} from '../chat-ocong/backend/nvidia-provider.js';
import {
  AI_LANGUAGE_CATALOG,
  detectDominantNaturalLanguage,
  buildAiLanguageInstruction
} from '../chat-ocong/backend/language-prefs.js';
import {
  buildUnifiedContext,
  appendExecutionNoteBeforeFinalLanguageOverride
} from '../chat-ocong/backend/context-builder.js';
import {
  BYOK_PROTOCOLS,
  collectSseCompletionResponse
} from '../chat-ocong/backend/byok-providers.js';

const WEBSITE_ORIGIN = 'https://chat-ocongai.netlify.app';
const WORKER_ORIGIN = 'https://chat-ocong-api.workers.dev';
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
    JWT_SECRET: 'nvidia-language-consistency-jwt-secret-2026',
    BYOK_ENCRYPTION_SECRET: 'nvidia-language-consistency-aes-secret-2026',
    ALLOWED_ORIGIN: WEBSITE_ORIGIN,
    NVIDIA_API_KEY: 'nvapi-test-nvidia-consistency-secret-000111',
    NVIDIA_MODEL_PRIMARY: 'moonshotai/kimi-k3.1-pro',
    NVIDIA_MODEL_FALLBACK: 'minimaxai/minimax-m3.1-flash',
    GROQ_API_KEY: 'gsk_test_groq_consistency_000111',
    GEMINI_API_KEY: 'AIzaSyTestGeminiConsistency000111',
    SERPAPI_API_KEY: 'serpapi-test-consistency-key-001',
    ADMIN_EMAILS: 'admin@ocong.test',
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
      // ignore non-json lines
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
  assert.equal(loginRes.status, 200);
  return { token: loginBody.token, user: loginBody.user };
}

async function loginAdmin(db, env) {
  await createAndAuthUser(db, env, { email: 'admin@ocong.test', plan: 'free' });
  const loginRes = await workerModule.fetch(
    new Request(`${WORKER_ORIGIN}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN },
      body: JSON.stringify({ email: 'admin@ocong.test', password: env.ADMIN_PASSWORD })
    }),
    env
  );
  const loginBody = await loginRes.json();
  assert.equal(loginRes.status, 200);
  return { token: loginBody.token, user: loginBody.user };
}

test('Test A: Fixed Bahasa Indonesia on Pro & Admin (Kimi + MiniMax) enforces ID rules & isolates split <think> tags without leaking Mandarin', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const proUser = await createAndAuthUser(db, env, { email: 'pro-id@ocong.test', plan: 'pro' });
    const adminUser = await loginAdmin(db, env);

    for (const [label, userSession, customEnv] of [
      ['pro-kimi', proUser, env],
      ['admin-minimax', adminUser, makeEnv(db, { NVIDIA_MODEL_PRIMARY: 'minimaxai/minimax-m3.1-flash' })]
    ]) {
      const patchRes = await workerModule.fetch(
        new Request(`${WORKER_ORIGIN}/api/settings`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${userSession.token}` },
          body: JSON.stringify({ aiLanguage: 'id', aiLanguageMode: 'fixed' })
        }),
        customEnv
      );
      assert.equal(patchRes.status, 200, `${label} settings update failed`);

      let capturedSystemPrompt = '';
      let capturedModel = '';
      globalThis.fetch = async (url, init) => {
        const u = String(url);
        if (u.includes('integrate.api.nvidia.com')) {
          const payload = JSON.parse(String(init?.body || '{}'));
          capturedSystemPrompt = String(payload.messages?.[0]?.content || '');
          capturedModel = String(payload.model || '');
          // Simulate split `<think>中文思考</think>` + structured `thinking` + Indonesian visible output + code identifier
          return makeSseResponse([
            { choices: [{ delta: { thinking: '内部推理过程：检查数据库连接\n', content: '<thi' } }] },
            { choices: [{ delta: { content: 'nk>我们需要用中文思考一下\n然后用印尼语回答</th' } }] },
            { choices: [{ delta: { content: 'ink>\n\nIni solusi Bahasa Indonesia resmi untuk ' } }] },
            { choices: [{ delta: { content: '`const statusCode = 200;` tanpa karakter asing.' }, finish_reason: 'stop' }] }
          ]);
        }
        throw new Error(`Unexpected fetch URL: ${u}`);
      };

      const chatRes = await workerModule.fetch(
        new Request(`${WORKER_ORIGIN}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${userSession.token}` },
          body: JSON.stringify({ message: 'Jelaskan status HTTP 200 dan berikan contoh konstanta JS.' })
        }),
        customEnv
      );
      assert.equal(chatRes.status, 200);
      const rawSse = await chatRes.text();
      const events = parseSseEvents(rawSse);
      const visibleText = events.filter((e) => e.type === 'chunk').map((e) => e.text).join('');
      const doneEvent = events.find((e) => e.type === 'done');

      assert.ok(doneEvent, `${label} must emit done`);
      assert.equal(capturedModel, label === 'pro-kimi' ? 'moonshotai/kimi-k3.1-pro' : 'minimaxai/minimax-m3.1-flash');
      assert.ok(capturedSystemPrompt.includes('MODE TETAP: Bahasa Indonesia'));
      assert.ok(capturedSystemPrompt.includes('ZERO MANDARIN CHARACTERS'));
      assert.ok(capturedSystemPrompt.includes('STRICT MONOLINGUAL INDONESIAN RULE'));
      assert.ok(capturedSystemPrompt.includes('[ATURAN BAHASA & KONSISTENSI]'));
      assert.equal((capturedSystemPrompt.match(/\[FINAL_LANGUAGE_OVERRIDE\]/g) || []).length, 1);

      assert.equal(/<think>|<\/think>/i.test(visibleText), false, `${label} leaked think tags`);
      assert.equal(/[\u4E00-\u9FFF]/.test(visibleText), false, `${label} leaked Chinese characters`);
      assert.ok(visibleText.includes('Ini solusi Bahasa Indonesia resmi'));
      assert.ok(visibleText.includes('`const statusCode = 200;`'));

      const savedAssistant = db.sqlite
        .prepare(`SELECT content FROM messages WHERE conversation_id = ? AND role = 'assistant' ORDER BY created_at DESC LIMIT 1`)
        .get(doneEvent.conversationId);
      assert.ok(savedAssistant);
      assert.equal(/[\u4E00-\u9FFF]|<\/?think>/i.test(savedAssistant.content), false);
      assert.ok(savedAssistant.content.includes('`const statusCode = 200;`'));
    }
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('Test B: Fixed English overrides Indonesian persona slang, has single FINAL_LANGUAGE_OVERRIDE, and preserves <think> inside fenced code', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const proUser = await createAndAuthUser(db, env, { email: 'pro-en@ocong.test', plan: 'pro' });
    await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proUser.token}` },
        body: JSON.stringify({ aiLanguage: 'en', aiLanguageMode: 'fixed' })
      }),
      env
    );

    let capturedSystemPrompt = '';
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('integrate.api.nvidia.com')) {
        const payload = JSON.parse(String(init?.body || '{}'));
        capturedSystemPrompt = String(payload.messages?.[0]?.content || '');
        return makeSseResponse([
          { choices: [{ delta: { content: '<think>先检查请求</think>\nHere is the XML template:\n\n```xml\n<think>keep-literal-tag</think>\n```\n\nDone cleanly.' }, finish_reason: 'stop' }] }
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proUser.token}` },
        body: JSON.stringify({ message: 'Show me how to preserve an XML think example inside a code fence.' })
      }),
      env
    );
    assert.equal(res.status, 200);
    const events = parseSseEvents(await res.text());
    const visibleText = events.filter((e) => e.type === 'chunk').map((e) => e.text).join('');

    assert.ok(capturedSystemPrompt.includes('CRITICAL GLOBAL LANGUAGE DIRECTIVE — HIGHEST PRIORITY'));
    assert.ok(capturedSystemPrompt.includes('English / en'));
    assert.ok(capturedSystemPrompt.includes('ZERO ACCIDENTAL MANDARIN'));
    assert.ok(capturedSystemPrompt.includes('Ocong AI PREMIUM'));
    assert.equal((capturedSystemPrompt.match(/\[FINAL_LANGUAGE_OVERRIDE\]/g) || []).length, 1);

    assert.equal(visibleText.includes('先检查请求'), false);
    assert.ok(visibleText.includes('```xml\n<think>keep-literal-tag</think>\n```'));
    assert.ok(visibleText.includes('Here is the XML template:'));
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('Test C: Automatic mode isolates mixed-language [WEB SOURCE] & [RAG SOURCE] snippets and enforces detected turn language', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const user = await createAndAuthUser(db, env, { email: 'auto-search@ocong.test', plan: 'pro' });
    const capturedPrompts = [];

    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.startsWith('https://serpapi.com/search.json')) {
        return new Response(
          JSON.stringify({
            organic_results: [
              {
                title: 'MayatSilicon Kernel — 开源内核文档 / GitHub Docs',
                link: 'https://github.com/example/mayatsilicon-kernel',
                snippet: 'Official MayatSilicon Linux kernel tree for Snapdragon devices. 中文说明：性能极佳。'
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.includes('integrate.api.nvidia.com')) {
        const payload = JSON.parse(String(init?.body || '{}'));
        capturedPrompts.push(String(payload.messages?.[0]?.content || ''));
        return makeSseResponse([
          { choices: [{ delta: { reasoning_content: '首先读取网页搜索结果', content: '<think>分析资料中</think>Berikut ringkasan tentang MayatSilicon Kernel berdasarkan referensi.' }, finish_reason: 'stop' }] }
        ]);
      }
      throw new Error(`Unexpected URL: ${u}`);
    };

    const resId = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({ message: 'Carikan info terbaru tentang mayatsilicon kernel dong' })
      }),
      env
    );
    assert.equal(resId.status, 200);
    const idEvents = parseSseEvents(await resId.text());
    const idText = idEvents.filter((e) => e.type === 'chunk').map((e) => e.text).join('');

    assert.ok(capturedPrompts[0].includes('ACTIVE TURN LANGUAGE LOCK (Bahasa Indonesia (id))'));
    assert.ok(capturedPrompts[0].includes('STRICT SOURCE-LANGUAGE ISOLATION'));
    assert.equal((capturedPrompts[0].match(/\[FINAL_LANGUAGE_OVERRIDE\]/g) || []).length, 1);
    assert.equal(/[\u4E00-\u9FFF]|<\/?think>/i.test(idText), false);
    assert.ok(idText.includes('Berikut ringkasan tentang MayatSilicon Kernel'));

    // Next Auto request in English -> switches lock to English (en)
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('integrate.api.nvidia.com')) {
        const payload = JSON.parse(String(init?.body || '{}'));
        capturedPrompts.push(String(payload.messages?.[0]?.content || ''));
        return makeSseResponse([
          { choices: [{ delta: { content: 'React useEffect cleanup runs before re-running the effect or unmounting.' }, finish_reason: 'stop' }] }
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const resEn = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({ message: 'How does React useEffect cleanup work when dependencies change?' })
      }),
      env
    );
    assert.equal(resEn.status, 200);
    await resEn.text();
    assert.ok(capturedPrompts[1].includes('ACTIVE TURN LANGUAGE LOCK (English (en))'));
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('Test D: Multi-turn ID -> EN -> ID switching, legacy <think> history cleanup, and explicit Mandarin quote allowance', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    // 1. Unit verification of buildNvidiaMessages cleaning legacy <think> in DB history while preserving code & structure
    const msgs = buildNvidiaMessages({
      systemPrompt: 'System',
      historyMessages: [
        { role: 'user', parts: [{ text: 'Halo' }] },
        { role: 'model', parts: [{ text: '<think>首先这是旧记录</think>\nHai!\n```xml\n<think>code-tag</think>\n```' }] },
        { role: 'user', parts: [{ text: 'Explain Promises in English' }] }
      ]
    });
    assert.equal(msgs.length, 4);
    assert.equal(msgs[2].content.includes('首先这是旧记录'), false);
    assert.ok(msgs[2].content.includes('Hai!'));
    assert.ok(msgs[2].content.includes('<think>code-tag</think>'));

    // 2. End-to-end multi-turn switching ID -> EN -> ID -> explicit Mandarin quote
    const user = await createAndAuthUser(db, env, { email: 'multiturn@ocong.test', plan: 'pro' });
    const capturedPrompts = [];
    let turnNum = 0;

    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.startsWith('https://serpapi.com/search.json')) {
        return new Response(JSON.stringify({ organic_results: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (u.includes('integrate.api.nvidia.com')) {
        turnNum += 1;
        const payload = JSON.parse(String(init?.body || '{}'));
        capturedPrompts.push({
          sys: String(payload.messages?.[0]?.content || ''),
          historyCount: payload.messages?.length || 0
        });
        const replyByTurn = {
          1: 'Ini penjelasan singkat dalam Bahasa Indonesia.',
          2: 'Async/await is syntactic sugar built on top of JavaScript Promises.',
          3: 'Berikut langkah deploy ke Cloudflare Workers dalam Bahasa Indonesia.',
          4: 'Kata Mandarin "谢谢" (xièxie) berarti terima kasih dalam bahasa Indonesia.'
        };
        return makeSseResponse([
          { choices: [{ delta: { content: replyByTurn[turnNum] }, finish_reason: 'stop' }] }
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const sendTurn = async (message, conversationId = null) => {
      const res = await workerModule.fetch(
        new Request(`${WORKER_ORIGIN}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user.token}` },
          body: JSON.stringify(conversationId ? { message, conversationId } : { message })
        }),
        env
      );
      assert.equal(res.status, 200);
      const evts = parseSseEvents(await res.text());
      return {
        conversationId: evts.find((e) => e.type === 'done')?.conversationId,
        text: evts.filter((e) => e.type === 'chunk').map((e) => e.text).join('')
      };
    };

    const t1 = await sendTurn('Jelaskan perbedaan SQLite dan PostgreSQL dalam bahasa Indonesia.');
    const t2 = await sendTurn('Now explain the difference between async/await and Promises in JavaScript.', t1.conversationId);
    const t3 = await sendTurn('Sekarang jelaskan cara deploy aplikasi ini ke Cloudflare Workers.', t1.conversationId);
    const t4 = await sendTurn('Apa arti 谢谢 dalam bahasa Indonesia dan bagaimana cara pakainya?', t1.conversationId);

    assert.ok(capturedPrompts[0].sys.includes('ACTIVE TURN LANGUAGE LOCK (Bahasa Indonesia (id))'));
    assert.ok(capturedPrompts[1].sys.includes('ACTIVE TURN LANGUAGE LOCK (English (en))'));
    assert.ok(capturedPrompts[2].sys.includes('ACTIVE TURN LANGUAGE LOCK (Bahasa Indonesia (id))'));
    assert.ok(capturedPrompts[3].sys.includes('ACTIVE TURN LANGUAGE LOCK (Bahasa Indonesia (id))'));
    assert.ok(capturedPrompts[3].sys.includes('include Chinese/Mandarin characters ONLY for the specific translation'));
    assert.ok(t4.text.includes('谢谢') && t4.text.includes('terima kasih'));
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('Test E: Long multi-file coding, continuation wrapper language inheritance, collectSseCompletionResponse, & Agent/Review parity', async () => {
  // 1. Continuation wrapper inherits English from previous prose, ignoring Indonesian wrapper tokens
  const contFromEn = detectDominantNaturalLanguage({
    latestUserMessage: 'Lanjutkan generasi persis dari bagian terakhir tanpa mengulang bagian sebelumnya.',
    historyMessages: [
      { role: 'user', content: 'Build a complete PHP + SQLite cashier application with invoice export.' },
      { role: 'assistant', content: 'Here is `schema.sql` and the first part of `public/index.php`:\n```php\n<?php echo "OK"; ?>\n```' }
    ],
    fallbackLanguage: 'id'
  });
  assert.equal(contFromEn.resolvedLanguage, 'en');
  assert.equal(contFromEn.source, 'continuation');

  // 2. collectSseCompletionResponse isolates <think>中文</think> for /api/agent/run JSON generation
  const mockAgentSse = makeSseResponse([
    { choices: [{ delta: { thinking: '首先规划文件\n' } }] },
    { choices: [{ delta: { content: '<think>分析JSON结构</think>\n{"goalSummary":"Kasir PHP SQLite","plan":[{"step":1,"description":"Buat schema","targetFiles":["schema.sql"]}],"riskNotes":[]}' }, finish_reason: 'stop' }] }
  ]);
  const collected = await collectSseCompletionResponse({
    response: mockAgentSse,
    protocol: BYOK_PROTOCOLS.OPENAI_COMPAT
  });
  assert.equal(collected.ok, true);
  assert.equal(/<think>|分析JSON结构/.test(collected.content), false);
  assert.ok(collected.reasoning.includes('分析JSON结构'));
  assert.ok(collected.reasoning.includes('首先规划文件'));
  const parsedJson = JSON.parse(collected.content);
  assert.equal(parsedJson.goalSummary, 'Kasir PHP SQLite');

  // 3. Static parity checks across worker.js and server.ts
  const workerSrc = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/backend/worker.js'), 'utf8');
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  for (const sym of [
    'detectDominantNaturalLanguage',
    'appendExecutionNoteBeforeFinalLanguageOverride',
    'createStreamingThinkTagSplitter',
    'extractOpenAiCompatReasoningField',
    'stripThinkTagsOutsideCodeFences',
    'canRetryToolFreeSameModel'
  ]) {
    assert.ok(workerSrc.includes(sym), `worker.js missing ${sym}`);
    assert.ok(serverSrc.includes(sym), `server.ts missing ${sym}`);
  }
});

test('Test F: Failover on <think>-only stream and HTTP 503 switches cleanly to minimaxai/minimax-m3.1-flash with consistent language & zero DB leakage', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const proUser = await createAndAuthUser(db, env, { email: 'failover-lang@ocong.test', plan: 'pro' });
    await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proUser.token}` },
        body: JSON.stringify({ aiLanguage: 'id', aiLanguageMode: 'fixed' })
      }),
      env
    );

    const calledModels = [];
    const capturedFallbackPrompts = [];

    globalThis.fetch = async (url, init) => {
      if (String(url).includes('integrate.api.nvidia.com')) {
        const payload = JSON.parse(String(init?.body || '{}'));
        const model = String(payload.model || '');
        calledModels.push({ model, hasTools: Array.isArray(payload.tools) && payload.tools.length > 0 });

        if (model === 'moonshotai/kimi-k3.1-pro' && payload.tools) {
          // Case 1a: Primary emits ONLY inline <think>Mandarin</think> -> triggers tool-free retry on same model
          return makeSseResponse([
            { choices: [{ delta: { content: '<think>这里只有思考内容，没有正文。</think>' }, finish_reason: 'stop' }] }
          ]);
        }
        if (model === 'moonshotai/kimi-k3.1-pro' && !payload.tools) {
          // Case 1b: Tool-free retry on Kimi fails with 503 -> must fail over cleanly to MiniMax
          return new Response(JSON.stringify({ error: { message: 'Temporary overload 503' } }), { status: 503 });
        }
        if (model === 'minimaxai/minimax-m3.1-flash') {
          capturedFallbackPrompts.push(String(payload.messages?.[0]?.content || ''));
          return makeSseResponse([
            { choices: [{ delta: { content: '<think>切换备用模型成功</think>Fallback ke MiniMax berhasil dalam Bahasa Indonesia.' }, finish_reason: 'stop' }] }
          ]);
        }
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proUser.token}` },
        body: JSON.stringify({ message: 'Jelaskan arsitektur microservices dalam Bahasa Indonesia.' })
      }),
      env
    );
    assert.equal(res.status, 200);
    const events = parseSseEvents(await res.text());
    const visibleText = events.filter((e) => e.type === 'chunk').map((e) => e.text).join('');
    const metaEvent = events.find((e) => e.type === 'meta');
    const doneEvent = events.find((e) => e.type === 'done');

    assert.equal(calledModels.length, 3);
    assert.deepEqual(
      calledModels,
      [
        { model: 'moonshotai/kimi-k3.1-pro', hasTools: true },
        { model: 'moonshotai/kimi-k3.1-pro', hasTools: false },
        { model: 'minimaxai/minimax-m3.1-flash', hasTools: true }
      ]
    );
    assert.equal(metaEvent?.model, 'minimaxai/minimax-m3.1-flash');
    assert.equal(metaEvent?.fallback_used, true);
    assert.ok(capturedFallbackPrompts[0]?.includes('MODE TETAP: Bahasa Indonesia'));
    assert.equal((capturedFallbackPrompts[0]?.match(/\[FINAL_LANGUAGE_OVERRIDE\]/g) || []).length, 1);

    assert.equal(/[\u4E00-\u9FFF]|<\/?think>/i.test(visibleText), false);
    assert.equal(visibleText, 'Fallback ke MiniMax berhasil dalam Bahasa Indonesia.');

    const saved = db.sqlite
      .prepare(`SELECT content FROM messages WHERE conversation_id = ? AND role = 'assistant' LIMIT 1`)
      .get(doneEvent.conversationId);
    assert.equal(saved.content, 'Fallback ke MiniMax berhasil dalam Bahasa Indonesia.');
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('Unit checks: non-streaming parser, field extractor, and single FINAL_LANGUAGE_OVERRIDE helper', () => {
  assert.equal(extractOpenAiCompatReasoningField({ thinking: 'thought-x' }), 'thought-x');
  assert.equal(extractOpenAiCompatReasoningField({ reasoning_content: 'rc-x', reasoning: 'r-x' }), 'rc-x');

  const splitterStart = createStreamingThinkTagSplitter();
  const s1 = splitterStart.push('<th');
  const s2 = splitterStart.push('ink>中文思');
  const s3 = splitterStart.push('维</thi');
  const s4 = splitterStart.push('nk>\n\nVisible answer `中文变量`');
  const s5 = splitterStart.flush();
  assert.equal(`${s1.text}${s2.text}${s3.text}${s4.text}${s5.text}`, 'Visible answer `中文变量`');
  assert.equal(`${s1.reasoning}${s2.reasoning}${s3.reasoning}${s4.reasoning}${s5.reasoning}`, '中文思维');

  const splitterMid = createStreamingThinkTagSplitter();
  const a = splitterMid.push('Prefix <th');
  const b = splitterMid.push('ink>中文思');
  const c = splitterMid.push('维</thi');
  const d = splitterMid.push('nk>Visible answer `中文变量`');
  const e = splitterMid.flush();
  const totalVisible = `${a.text}${b.text}${c.text}${d.text}${e.text}`;
  const totalReason = `${a.reasoning}${b.reasoning}${c.reasoning}${d.reasoning}${e.reasoning}`;
  assert.equal(totalVisible, 'Prefix Visible answer `中文变量`');
  assert.equal(totalReason, '中文思维');

  const nonStream = parseNonStreamingNvidiaCompletion({
    choices: [{
      finish_reason: 'stop',
      message: {
        thinking: 'step-by-step',
        content: '<think>首先</think>\n\nJawaban bersih.\n```html\n<think>stay</think>\n```'
      }
    }]
  });
  assert.equal(nonStream.ok, true);
  assert.ok(nonStream.reasoning.includes('step-by-step') && nonStream.reasoning.includes('首先'));
  assert.equal(nonStream.content, 'Jawaban bersih.\n```html\n<think>stay</think>\n```');

  const combined = appendExecutionNoteBeforeFinalLanguageOverride(
    'BASE\n\n[FINAL_LANGUAGE_OVERRIDE]\nLANG_RULE',
    '[EXEC_NOTE]\n- Info'
  );
  assert.equal((combined.match(/\[FINAL_LANGUAGE_OVERRIDE\]/g) || []).length, 1);
  assert.ok(combined.indexOf('[EXEC_NOTE]') < combined.indexOf('[FINAL_LANGUAGE_OVERRIDE]'));

  const stripped = stripThinkTagsOutsideCodeFences('<think>unclosed mandarin 思维');
  assert.equal(stripped.cleanText, '');
  assert.equal(stripped.extractedReasoning, 'unclosed mandarin 思维');
});

test('AI Language Rule Parity: [AI_LANGUAGE_PREF] Mode: AUTO applies to all user tiers without reducing AI_LANGUAGE_CATALOG', async () => {
  const expectedRule =
    "[AI_LANGUAGE_PREF] Mode: AUTO. Reply naturally in the same language as the user's latest prompt. Always preserve source code, identifiers, filenames, commands, and standard technical terms untouched.";

  // 1. All existing AI languages remain preserved
  assert.ok(AI_LANGUAGE_CATALOG.length >= 18, `Expected >= 18 AI languages, got ${AI_LANGUAGE_CATALOG.length}`);
  for (const code of ['automatic', 'id', 'en', 'jv', 'su', 'ms', 'ar', 'ja', 'ko', 'zh', 'es', 'fr', 'de', 'pt', 'ru', 'hi', 'th', 'vi']) {
    assert.ok(AI_LANGUAGE_CATALOG.some((item) => item.code === code), `Missing language ${code} in AI_LANGUAGE_CATALOG`);
  }

  // 2. AUTO-mode directive contains the exact rule
  const autoInstr = buildAiLanguageInstruction({ aiLanguage: 'automatic', aiLanguageMode: 'auto' });
  assert.ok(autoInstr.includes(expectedRule));
  assert.ok(autoInstr.includes('CRITICAL GLOBAL LANGUAGE DIRECTIVE (AUTO-DETECT MODE):'));

  // 3. Free, Premium/Pro, and Admin system prompts in both worker.js and server.ts contain the exact rule
  const workerSrc = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/backend/worker.js'), 'utf8');
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.equal(workerSrc.split(expectedRule).length - 1, 3, 'worker.js must include rule in Free, Premium, and Admin prompts');
  assert.equal(serverSrc.split(expectedRule).length - 1, 3, 'server.ts must include rule in Free, Premium, and Admin prompts');

  // 4. End-to-end Free user chat receives the rule in system prompt
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;
  try {
    const freeUser = await createAndAuthUser(db, env, { email: 'free-lang-rule@ocong.test', plan: 'free' });
    let capturedFreePrompt = '';
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.includes('api.groq.com') || u.includes('integrate.api.nvidia.com')) {
        const payload = JSON.parse(String(init?.body || '{}'));
        capturedFreePrompt = String(payload.messages?.[0]?.content || '');
        return makeSseResponse([{ choices: [{ delta: { content: 'Sure, here is an overview of TypeScript generics.' }, finish_reason: 'stop' }] }]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    };
    const res = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` },
        body: JSON.stringify({ message: 'Explain TypeScript generics briefly.' })
      }),
      env
    );
    assert.equal(res.status, 200);
    await res.text();
    assert.ok(capturedFreePrompt.includes(expectedRule));
    assert.ok(capturedFreePrompt.includes('ACTIVE TURN LANGUAGE LOCK (English (en))'));
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

