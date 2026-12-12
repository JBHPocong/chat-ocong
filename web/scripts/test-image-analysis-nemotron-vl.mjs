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
  TASK_CATEGORIES,
  isNvidiaNemotronModel,
  isNvidiaVisionCapableModel,
  resolveAdaptiveTimeouts,
  resolveNvidiaConfig,
  resolveNvidiaReasoningConfig,
  buildNvidiaMessages,
  buildNvidiaChatPayload
} from '../chat-ocong/backend/nvidia-provider.js';
import {
  resolveProviderCandidates,
  getMissingProviderConfigError,
  resetAllCircuitsForTesting
} from '../chat-ocong/backend/ai-failover.js';
import { detectInternetRetrievalIntent } from '../chat-ocong/backend/workspace-shared.js';

const WORKER_ORIGIN = 'https://chat-ocong-worker.fadlan29fadillah.workers.dev';
const WEBSITE_ORIGIN = 'https://chat-ocongai.netlify.app';
const TEST_JWT_SECRET = 'test-jwt-secret-nemotron-vl-0123456789';
const TEST_NVIDIA_KEY = 'nvapi-test-nemotron-vl-987654321';
const TEST_GROQ_KEY = 'gsk_test_nemotron_vl_123456';
const TEST_GEMINI_KEY = 'AIzaSyTestGeminiNemotronVl123456';

const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8b0AAAAASUVORK5CYII=';
const TINY_WEBP_BASE64 = Buffer.from('RIFF\x18\x00\x00\x00WEBPVP8 \x0c\x00\x00\x000\x01\x00\x9d\x01\x2a\x01\x00\x01\x00', 'binary').toString('base64');
const TINY_JPEG_BASE64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]).toString('base64');

const SCHEMA_SQL = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/backend/schema.sql'), 'utf8');

function createD1SqliteMock() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA_SQL);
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
    ALLOWED_ORIGIN: WEBSITE_ORIGIN,
    ADMIN_EMAILS: 'admin@ocong.test',
    NVIDIA_API_KEY: TEST_NVIDIA_KEY,
    NVIDIA_BASE_URL: DEFAULT_NVIDIA_BASE_URL,
    NVIDIA_MODEL_PRIMARY: DEFAULT_NVIDIA_PRIMARY_MODEL,
    NVIDIA_MODEL_IMAGE: DEFAULT_NVIDIA_IMAGE_MODEL,
    NVIDIA_MODEL_FALLBACK: DEFAULT_NVIDIA_FALLBACK_MODEL,
    NVIDIA_MODEL_FALLBACK_2: DEFAULT_NVIDIA_FALLBACK_2_MODEL,
    GROQ_API_KEY: TEST_GROQ_KEY,
    GEMINI_API_KEY: TEST_GEMINI_KEY,
    ...overrides
  };
}

async function createAndAuthUser(db, env, { email = 'vl-user@ocong.test', plan = 'pro' } = {}) {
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

function parseSseEvents(rawText) {
  const events = [];
  for (const block of String(rawText || '').split(/\r?\n\r?\n/)) {
    const line = block.split(/\r?\n/).find((l) => l.startsWith('data:'));
    if (!line) continue;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') continue;
    try {
      events.push(JSON.parse(data));
    } catch {
      // ignore comments / partial frames
    }
  }
  return events;
}

function makeSseResponse(chunks) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const item of chunks) {
        if (typeof item === 'string') {
          controller.enqueue(encoder.encode(item));
        } else {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(item)}\n\n`));
        }
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    }
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
  });
}

test('1. Vision model classifier, Nemotron VL payload hygiene, multimodal timeouts, & local image intent bypass', () => {
  assert.equal(isNvidiaNemotronModel('nvidia/nemotron-3.5-super-vl-120b-a12b'), true);
  assert.equal(isNvidiaVisionCapableModel('nvidia/nemotron-3.5-super-vl-120b-a12b'), true);
  assert.equal(isNvidiaVisionCapableModel('nvidia/nemotron-3-ultra-550b-a55b'), false);
  assert.equal(isNvidiaVisionCapableModel('z-ai/glm-5.3-flash'), true);
  assert.equal(isNvidiaVisionCapableModel('deepseek-ai/deepseek-r1'), false);

  const cfg = resolveNvidiaConfig({ NVIDIA_API_KEY: TEST_NVIDIA_KEY });
  assert.equal(cfg.imageModel, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.deepEqual(cfg.imageModels, ['nvidia/nemotron-3.5-super-vl-120b-a12b', 'z-ai/glm-5.3-flash']);
  assert.deepEqual(cfg.textModels, [
    'nvidia/nemotron-3-ultra-550b-a55b',
    'nvidia/nemotron-3.5-super-vl-120b-a12b',
    'z-ai/glm-5.3-flash'
  ]);

  // Even with stale 15s env connect timeout, multimodal uploads get >= 60s handshake + >= 120s TTFT/idle budgets
  const mediaTimeouts = resolveAdaptiveTimeouts(
    { NVIDIA_CONNECT_TIMEOUT_MS: '15000', NVIDIA_TTFT_TIMEOUT_MS: '35000', NVIDIA_STREAM_IDLE_TIMEOUT_MS: '30000' },
    TASK_CATEGORIES.CHAT,
    { hasMediaAttachments: true }
  );
  assert.ok(mediaTimeouts.connectionTimeoutMs >= 60000);
  assert.ok(mediaTimeouts.firstTokenTimeoutMs >= 120000);
  assert.ok(mediaTimeouts.streamIdleTimeoutMs >= 120000);

  // Sub-10s explicit test overrides remain honored
  const fastTestTimeouts = resolveAdaptiveTimeouts({ NVIDIA_CONNECT_TIMEOUT_MS: '3500' }, TASK_CATEGORIES.CHAT, { hasMediaAttachments: true });
  assert.equal(fastTestTimeouts.connectionTimeoutMs, 3500);

  // VL payload must NEVER get chat_template_kwargs injected, even if tools were accidentally passed
  const vlPayload = buildNvidiaChatPayload({
    model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Ini gambar apa?' }, { type: 'image_url', image_url: { url: `data:image/png;base64,${TINY_PNG_BASE64}` } }] }],
    tools: [{ type: 'function', function: { name: 'web_search', parameters: {} } }]
  });
  assert.equal(vlPayload.chat_template_kwargs, undefined);

  // Non-thinking image prompt omits reasoning_effort on VL model; explicit thinkingMode enables 'high'
  const vlNormalReason = resolveNvidiaReasoningConfig({
    model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    thinkingMode: false,
    isDeepTask: false,
    hasImageAttachments: true
  });
  assert.equal(vlNormalReason.reasoningEffort, undefined);

  const vlDeepReason = resolveNvidiaReasoningConfig({
    model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    thinkingMode: true,
    isDeepTask: true,
    hasImageAttachments: true
  });
  assert.equal(vlDeepReason.reasoningEffort, 'high');

  // image/jpg normalization in buildNvidiaMessages
  const builtJpg = buildNvidiaMessages({
    systemPrompt: 'Sys',
    historyMessages: [{ role: 'user', content: 'Baca tulisan di foto' }],
    mediaParts: [{ name: 'photo.jpg', mimeType: 'image/jpg', mediaKind: 'image', dataBase64: TINY_JPEG_BASE64 }],
    model: 'nvidia/nemotron-3.5-super-vl-120b-a12b'
  });
  assert.equal(builtJpg[1].content[1].image_url.url, `data:image/jpeg;base64,${TINY_JPEG_BASE64}`);

  // Local image inspection must NOT trigger unnecessary SerpApi web search
  for (const q of [
    'Jelaskan gambar ini',
    'Baca teks yang ada di screenshot GitHub ini',
    'Apa isi foto struk ini?',
    'Tolong analisis foto/video yang gw kirim ini.'
  ]) {
    const intent = detectInternetRetrievalIntent({ query: q, hasMediaAttachments: true });
    assert.equal(intent.shouldSearch, false, `Should not trigger web search for local media query: ${q}`);
  }
});

test('2. End-to-end /api/upload -> /api/chat for PNG, JPEG (incl image/jpg), WebP, & multi-image without tools/web-search', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db, { SERPAPI_API_KEY: 'serp-should-not-run' });
  const originalFetch = globalThis.fetch;

  try {
    const { token } = await createAndAuthUser(db, env, { email: 'formats@ocong.test', plan: 'pro' });

    const formats = [
      { name: 'screen.png', declaredMime: 'image/png', b64: TINY_PNG_BASE64, expectedMime: 'image/png', prompt: 'Jelaskan screenshot ini' },
      { name: 'camera_photo', declaredMime: 'image/jpg', b64: TINY_JPEG_BASE64, expectedMime: 'image/jpeg', prompt: 'Baca teks pada foto ini (OCR)' },
      { name: 'graphic.webp', declaredMime: 'image/webp', b64: TINY_WEBP_BASE64, expectedMime: 'image/webp', prompt: 'Apa isi diagram webp ini?' }
    ];

    for (const fmt of formats) {
      const uploadRes = await workerModule.fetch(
        new Request(`${WORKER_ORIGIN}/api/upload`, {
          method: 'POST',
          headers: {
            Origin: WEBSITE_ORIGIN,
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/octet-stream',
            'X-File-Name': encodeURIComponent(fmt.name),
            'X-Mime-Type': fmt.declaredMime
          },
          body: Buffer.from(fmt.b64, 'base64')
        }),
        env
      );
      assert.equal(uploadRes.status, 200, `Upload failed for ${fmt.name}`);
      const uploadJson = await uploadRes.json();
      assert.equal(uploadJson.file.mediaKind, 'image');
      assert.equal(uploadJson.file.mimeType, fmt.expectedMime);
      assert.equal(uploadJson.file.dataBase64, fmt.b64);

      let capturedPayload = null;
      globalThis.fetch = async (url, init) => {
        const urlStr = String(url);
        assert.equal(urlStr, 'https://integrate.api.nvidia.com/v1/chat/completions', `Unexpected external fetch to ${urlStr}`);
        capturedPayload = JSON.parse(String(init?.body || '{}'));
        return makeSseResponse([
          { choices: [{ delta: { content: `Analisis ${fmt.expectedMime} berhasil.` }, finish_reason: 'stop' }] }
        ]);
      };

      const chatRes = await workerModule.fetch(
        new Request(`${WORKER_ORIGIN}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            message: fmt.prompt,
            attachments: [uploadJson.file]
          })
        }),
        env
      );
      assert.equal(chatRes.status, 200);
      const events = parseSseEvents(await chatRes.text());
      const done = events.find((e) => e.type === 'done');
      assert.equal(capturedPayload.model, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
      assert.equal(capturedPayload.tools, undefined, 'Vision request must NOT attach function-calling tools');
      assert.equal(capturedPayload.chat_template_kwargs, undefined);
      assert.equal(capturedPayload.reasoning_effort, undefined);
      const lastUser = capturedPayload.messages[capturedPayload.messages.length - 1];
      assert.ok(Array.isArray(lastUser.content));
      assert.equal(lastUser.content[0].type, 'text');
      assert.equal(lastUser.content[1].type, 'image_url');
      assert.equal(lastUser.content[1].image_url.url, `data:${fmt.expectedMime};base64,${fmt.b64}`);
      assert.equal(done.model, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
      assert.equal(done.routing_reason, 'multimodal_image_nemotron_vl');
      assert.match(events.filter((e) => e.type === 'chunk').map((e) => e.text).join(''), /berhasil/);
    }

    // Multi-image single message test
    let multiPayload = null;
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), 'https://integrate.api.nvidia.com/v1/chat/completions');
      multiPayload = JSON.parse(String(init?.body || '{}'));
      return makeSseResponse([
        { choices: [{ delta: { content: 'Kedua gambar berhasil dibandingkan.' }, finish_reason: 'stop' }] }
      ]);
    };

    const multiRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          message: 'Bandingkan kedua gambar ini',
          attachments: [
            { name: 'a.png', mimeType: 'image/png', mediaKind: 'image', dataBase64: TINY_PNG_BASE64 },
            { name: 'b.webp', mimeType: 'image/webp', mediaKind: 'image', dataBase64: TINY_WEBP_BASE64 }
          ]
        })
      }),
      env
    );
    assert.equal(multiRes.status, 200);
    await multiRes.text();
    const multiLastUser = multiPayload.messages[multiPayload.messages.length - 1];
    assert.equal(multiLastUser.content.length, 3);
    assert.equal(multiLastUser.content[1].image_url.url, `data:image/png;base64,${TINY_PNG_BASE64}`);
    assert.equal(multiLastUser.content[2].image_url.url, `data:image/webp;base64,${TINY_WEBP_BASE64}`);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('3. Large image (~4.5MB binary -> ~6MB base64), multi-turn text->image->follow-up text, and slow reasoning SSE parsing', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const { token } = await createAndAuthUser(db, env, { email: 'reasoning-vl@ocong.test', plan: 'pro' });

    // Large ~4.5 MB PNG upload -> /api/chat
    const largeBytes = Buffer.alloc(4_500_000, 0x41);
    const largeUploadRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/upload`, {
        method: 'POST',
        headers: {
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/octet-stream',
          'X-File-Name': 'large-photo.png',
          'X-Mime-Type': 'image/png'
        },
        body: largeBytes
      }),
      env
    );
    assert.equal(largeUploadRes.status, 200);
    const largeUploadJson = await largeUploadRes.json();
    assert.equal(largeUploadJson.file.size, 4_500_000);

    // Simulate Nemotron 3.5 Super VL emitting reasoning_content AND <think> before visible answer (no leakage, no duplication, no failover)
    const callHistory = [];
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), 'https://integrate.api.nvidia.com/v1/chat/completions');
      const body = JSON.parse(String(init?.body || '{}'));
      callHistory.push({ model: body.model, msgCount: body.messages.length });
      if (body.model === 'nvidia/nemotron-3.5-super-vl-120b-a12b') {
        return makeSseResponse([
          { choices: [{ delta: { reasoning_content: 'Mengamati resolusi foto dan detail objek...' } }] },
          { choices: [{ delta: { content: '<think>Mengecek warna dominan.</think>\n\nFoto besar ' } }] },
          { choices: [{ delta: { content: 'teranalisis dengan jelas!' }, finish_reason: 'stop' }] }
        ]);
      }
      return makeSseResponse([
        { choices: [{ delta: { content: `Teks lanjutan dari ${body.model}` }, finish_reason: 'stop' }] }
      ]);
    };

    const resLarge = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          message: 'Deskripsikan foto beresolusi besar ini',
          attachments: [largeUploadJson.file]
        })
      }),
      env
    );
    assert.equal(resLarge.status, 200);
    const evLarge = parseSseEvents(await resLarge.text());
    const visibleText = evLarge.filter((e) => e.type === 'chunk').map((e) => e.text).join('');
    const doneLarge = evLarge.find((e) => e.type === 'done');
    assert.equal(visibleText, 'Foto besar teranalisis dengan jelas!');
    assert.ok(!visibleText.includes('<think>') && !visibleText.includes('Mengecek warna dominan'));
    assert.equal(doneLarge.model, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
    assert.equal(doneLarge.fallback_used, false);
    assert.equal(callHistory.length, 1);

    // Follow-up text-only turn in same conversation -> back to nvidia/nemotron-3-ultra-550b-a55b with context
    const resFollowUp = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          conversationId: doneLarge.conversationId,
          message: 'Dari penjelasan tadi, simpulin jadi 1 kalimat'
        })
      }),
      env
    );
    assert.equal(resFollowUp.status, 200);
    const evFollow = parseSseEvents(await resFollowUp.text());
    const doneFollow = evFollow.find((e) => e.type === 'done');
    assert.equal(doneFollow.model, 'nvidia/nemotron-3-ultra-550b-a55b');
    assert.equal(doneFollow.routing_reason, 'text_primary_nemotron');
    assert.ok(callHistory[1].msgCount >= 3);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('4. Reasoning-only stall retry strips reasoning_effort; fallback stays multimodal; missing vision config fails explicitly', async () => {
  resetAllCircuitsForTesting();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const { token } = await createAndAuthUser(db, env, { email: 'recovery-vl@ocong.test', plan: 'pro' });

    // 4A. Reasoning-only response on thinkingMode image request retries once without reasoning_effort and produces text
    const retryBodies = [];
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      retryBodies.push(body);
      if (retryBodies.length === 1) {
        assert.equal(body.reasoning_effort, 'high');
        return makeSseResponse([
          { choices: [{ delta: { reasoning_content: 'Internal thinking only...' }, finish_reason: 'stop' }] }
        ]);
      }
      assert.equal(body.reasoning_effort, undefined, 'Reasoning-only retry must strip reasoning_effort');
      return makeSseResponse([
        { choices: [{ delta: { content: 'Hasil akhir setelah retry tanpa reasoning_effort.' }, finish_reason: 'stop' }] }
      ]);
    };

    const resRetry = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          message: 'Analisis mendalam gambar ini',
          thinkingMode: true,
          attachments: [{ name: 'deep.png', mimeType: 'image/png', mediaKind: 'image', dataBase64: TINY_PNG_BASE64 }]
        })
      }),
      env
    );
    assert.equal(resRetry.status, 200);
    const evRetry = parseSseEvents(await resRetry.text());
    assert.equal(retryBodies.length, 2);
    assert.equal(retryBodies[0].model, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
    assert.equal(retryBodies[1].model, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
    assert.equal(evRetry.filter((e) => e.type === 'chunk').map((e) => e.text).join(''), 'Hasil akhir setelah retry tanpa reasoning_effort.');

    // 4B. Misconfigured env with ONLY text-only Nemotron models rejects image chat explicitly (NEVER silently drops images)
    const textOnlyEnv = makeEnv(db, {
      NVIDIA_MODEL_IMAGE: 'nvidia/nemotron-3-ultra-550b-a55b',
      NVIDIA_MODEL_FALLBACK: 'nvidia/nemotron-3-ultra-550b-a55b',
      NVIDIA_MODEL_FALLBACK_2: 'deepseek-ai/deepseek-r1'
    });
    const missingErr = getMissingProviderConfigError('pro', textOnlyEnv, { hasImageAttachments: true });
    assert.match(missingErr, /analisis gambar/i);

    let upstreamCallsOnMisconfig = 0;
    globalThis.fetch = async () => {
      upstreamCallsOnMisconfig += 1;
      throw new Error('Must not call text-only model on image request');
    };
    const resMisconfig = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          message: 'Tes tanpa model vision',
          attachments: [{ name: 'x.png', mimeType: 'image/png', mediaKind: 'image', dataBase64: TINY_PNG_BASE64 }]
        })
      }),
      textOnlyEnv
    );
    assert.equal(resMisconfig.status, 503);
    assert.equal(upstreamCallsOnMisconfig, 0);
    const misconfigJson = await resMisconfig.json();
    assert.match(misconfigJson.error, /analisis gambar/i);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('5. Server.ts parity check for Nemotron 3.5 Super VL routing, multimodal timeouts, and reasoning retry', () => {
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.match(serverSrc, /multimodal_image_nemotron_vl/);
  assert.match(serverSrc, /resolveAdaptiveTimeouts\(chatEnv,\s*taskCategory,\s*\{\s*hasMediaAttachments\s*\}\)/);
  assert.match(serverSrc, /isContinuationMode\s*\|\|\s*hasImageAttachments/);
  assert.match(serverSrc, /resolveNvidiaReasoningConfig\(\{[\s\S]*?hasImageAttachments[\s\S]*?\}\)/);
  assert.match(serverSrc, /rawNormMime === 'image\/jpg'\s*\?\s*'image\/jpeg'/);
});
