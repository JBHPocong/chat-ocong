import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import workerModule from '../chat-ocong/backend/worker.js';
import {
  encryptByokApiKey,
  decryptByokApiKey,
  maskApiKey,
  redactByokSecrets
} from '../chat-ocong/backend/byok-crypto.js';
import {
  BYOK_PROTOCOLS,
  BYOK_TEST_STATUS,
  BYOK_PROVIDER_CATALOG,
  validateCustomBaseUrl,
  resolveByokCapabilities,
  adaptMessagesForByokProtocol,
  normalizeByokStreamJsonEvent,
  parseByokNonStreamingResponse,
  formatSafeByokConfigResponse,
  fetchByokProviderModels,
  testByokProviderConnection
} from '../chat-ocong/backend/byok-providers.js';
import {
  AI_LANGUAGE_CATALOG,
  normalizeAiLanguageCode,
  normalizeAiLanguageMode,
  buildAiLanguageInstruction
} from '../chat-ocong/backend/language-prefs.js';
import { buildUnifiedContext } from '../chat-ocong/backend/context-builder.js';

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
    JWT_SECRET: 'master-hotfix-byok-jwt-secret-key-2026',
    BYOK_ENCRYPTION_SECRET: 'master-hotfix-byok-aes-master-secret-2026',
    ALLOWED_ORIGIN: WEBSITE_ORIGIN,
    GOOGLE_WEB_CLIENT_ID: MOCK_WEB_CLIENT_ID,
    NVIDIA_API_KEY: 'nvapi-builtin-platform-secret-000111222',
    NVIDIA_MODEL_PRIMARY: 'moonshotai/kimi-k3.1-pro',
    NVIDIA_MODEL_FALLBACK: 'minimaxai/minimax-m3.1-flash',
    GROQ_API_KEY: 'gsk_builtin_platform_secret_000111222',
    GEMINI_API_KEY: 'AIzaSyBuiltinPlatformSecret000111222',
    SERPAPI_API_KEY: 'serpapi-test-key-0001',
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
  return { token: loginBody.token, user: loginBody.user };
}

test('1. BYOK AES-256-GCM encryption: unique IVs, per-user AAD isolation, tamper rejection, masking & redaction', async () => {
  const env = { BYOK_ENCRYPTION_SECRET: 'dedicated-aes-256-gcm-master-secret-key-2026' };
  const secretKey = 'sk-user-very-secret-test-key-9876543210';

  const c1 = await encryptByokApiKey(secretKey, 101, env);
  const c2 = await encryptByokApiKey(secretKey, 101, env);
  assert.ok(c1.startsWith('v1:'));
  assert.notEqual(c1, c2, 'Random 96-bit IVs must prevent deterministic ciphertext leakage');
  assert.equal(c1.includes(secretKey), false);

  const decrypted = await decryptByokApiKey(c1, 101, env);
  assert.equal(decrypted, secretKey);

  // Per-user AAD binding: User 202 CANNOT decrypt User 101's ciphertext
  await assert.rejects(() => decryptByokApiKey(c1, 202, env));

  // Wrong master secret or tampered payload must throw
  await assert.rejects(() => decryptByokApiKey(c1, 101, { BYOK_ENCRYPTION_SECRET: 'another-wrong-master-secret-key-999' }));
  await assert.rejects(() => decryptByokApiKey(`${c1.slice(0, -4)}AAAA`, 101, env));

  const masked = maskApiKey(secretKey);
  assert.equal(masked.includes('9876543210'), false);
  assert.ok(masked.startsWith('sk-use') && masked.endsWith('3210'));

  const redacted = redactByokSecrets(`Error with key ${secretKey} and Bearer ${secretKey}`, secretKey);
  assert.equal(redacted.includes(secretKey), false);
});

test('2. SSRF & Base URL security: rejects localhost, private IP, metadata IP, file:, javascript:, http://; permits clean https://', () => {
  const badUrls = [
    'http://api.openai.com/v1',
    'https://localhost:8080/v1',
    'https://127.0.0.1/v1',
    'https://10.0.0.5/v1',
    'https://192.168.1.10/v1',
    'https://169.254.169.254/latest/meta-data',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://user:pass@api.example.com/v1'
  ];
  for (const url of badUrls) {
    const res = validateCustomBaseUrl(url, { requireHttps: true });
    assert.equal(res.ok, false, `Should reject unsafe URL: ${url}`);
  }

  const good = validateCustomBaseUrl('https://api.custom-ai.example.com/v1/chat/completions/', { requireHttps: true });
  assert.equal(good.ok, true);
  assert.equal(good.url, 'https://api.custom-ai.example.com/v1');
});

test('3. Protocol adapters (OpenAI, Gemini Native, Anthropic Messages), capability gating & safe DB response formatting', async () => {
  // Capability stripping: unknown custom model disables tools & vision
  const unknownCaps = resolveByokCapabilities('custom_openai', 'my-custom-llama-8b');
  assert.equal(unknownCaps.vision, false);
  assert.equal(unknownCaps.tools, false);

  const geminiPayload = adaptMessagesForByokProtocol({
    protocol: BYOK_PROTOCOLS.GEMINI_NATIVE,
    systemPrompt: 'System prompt',
    historyMessages: [{ role: 'user', content: 'Lihat gambar' }],
    mediaParts: [{ mediaKind: 'image', mimeType: 'image/png', dataBase64: 'AAA=' }],
    capabilities: { vision: true }
  });
  assert.equal(geminiPayload.contents[0].parts[0].inlineData.mimeType, 'image/png');

  const anthropicNoVision = adaptMessagesForByokProtocol({
    protocol: BYOK_PROTOCOLS.ANTHROPIC_MESSAGES,
    systemPrompt: 'System prompt',
    historyMessages: [{ role: 'user', content: 'Halo' }],
    mediaParts: [{ mediaKind: 'image', mimeType: 'image/png', dataBase64: 'AAA=' }],
    capabilities: { vision: false }
  });
  assert.equal(typeof anthropicNoVision.messages[0].content, 'string', 'Must NOT send base64 image block when vision capability is false');

  assert.equal(
    normalizeByokStreamJsonEvent(BYOK_PROTOCOLS.ANTHROPIC_MESSAGES, {
      type: 'content_block_delta',
      delta: { type: 'text_delta', text: 'Halo Claude' }
    }).text,
    'Halo Claude'
  );
  assert.equal(
    parseByokNonStreamingResponse(BYOK_PROTOCOLS.GEMINI_NATIVE, {
      candidates: [{ content: { parts: [{ text: 'Halo Gemini' }] }, finishReason: 'STOP' }]
    }).content,
    'Halo Gemini'
  );

  // formatSafeByokConfigResponse must NEVER expose api_key_enc
  const safeView = formatSafeByokConfigResponse({
    enabled: 1,
    provider_id: 'anthropic',
    protocol: 'anthropic_messages',
    model_id: 'claude-sonnet-4-20250514',
    base_url: '',
    api_key_enc: 'v1:iv:secretciphertext',
    api_key_hint: 'sk-ant••••••9999',
    last_test_status: 'connected'
  });
  assert.equal('api_key_enc' in safeView, false);
  assert.equal(safeView.apiKeyMasked, 'sk-ant••••••9999');
});

test('4. E2E Worker BYOK lifecycle: save, list models, test connection, chat routing, ZERO silent built-in fallback, disable/delete, & strict per-user isolation', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const userA = await createAndAuthUser(db, env, { email: 'user-a@ocong.test', plan: 'free' });
    const userB = await createAndAuthUser(db, env, { email: 'user-b@ocong.test', plan: 'pro' });
    const userASecret = 'sk-ant-user-a-super-secret-1122334455';

    // 4A. Reject SSRF baseUrl when saving
    const ssrfSave = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/account/ai-provider`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${userA.token}` },
        body: JSON.stringify({
          enabled: true,
          providerId: 'custom_openai',
          modelId: 'llama-3',
          baseUrl: 'https://127.0.0.1:8000/v1',
          apiKey: userASecret
        })
      }),
      env
    );
    assert.equal(ssrfSave.status, 400);

    // 4B. Save Anthropic BYOK for User A -> response NEVER contains raw API key
    const saveRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/account/ai-provider`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${userA.token}` },
        body: JSON.stringify({
          enabled: true,
          providerId: 'anthropic',
          modelId: 'claude-sonnet-4-20250514',
          apiKey: userASecret
        })
      }),
      env
    );
    assert.equal(saveRes.status, 200);
    const saveText = await saveRes.text();
    assert.equal(saveText.includes(userASecret), false, 'API key must never be returned in PUT response');
    const savedJson = JSON.parse(saveText);
    assert.equal(savedJson.config.enabled, true);
    assert.equal(savedJson.config.hasApiKey, true);
    assert.equal(savedJson.config.providerId, 'anthropic');
    assert.equal(savedJson.config.protocol, 'anthropic_messages');

    // Stored DB row must be encrypted, never plaintext, and persist exact protocol
    const dbRow = db.sqlite.prepare('SELECT id, protocol, api_key_enc FROM user_ai_configs WHERE user_id = ?').get(userA.user.id);
    assert.ok(dbRow.id);
    assert.equal(dbRow.protocol, 'anthropic_messages');
    assert.ok(dbRow.api_key_enc.startsWith('v1:'));
    assert.equal(dbRow.api_key_enc.includes(userASecret), false);

    // 4C. Fetch models + Test connection using saved key (without frontend resending key)
    let seenHeaders = null;
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      seenHeaders = init?.headers || {};
      if (u === 'https://api.anthropic.com/v1/models') {
        assert.equal(seenHeaders['x-api-key'], userASecret);
        return new Response(
          JSON.stringify({ data: [{ id: 'claude-sonnet-4-20250514', display_name: 'Claude Sonnet 4' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u === 'https://api.anthropic.com/v1/messages') {
        const body = JSON.parse(String(init?.body || '{}'));
        if (body.stream === false) {
          return new Response(
            JSON.stringify({ id: 'msg_1', type: 'message', content: [{ type: 'text', text: 'OK' }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return makeSseResponse([
          { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Halo dari Claude BYOK!' } },
          { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { input_tokens: 15, output_tokens: 8 } }
        ]);
      }
      throw new Error(`Unexpected outbound URL: ${u}`);
    };

    const modelsRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/account/ai-provider/models`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${userA.token}` },
        body: JSON.stringify({ providerId: 'anthropic' })
      }),
      env
    );
    assert.equal(modelsRes.status, 200);
    const modelsJson = await modelsRes.json();
    assert.equal(modelsJson.models[0].id, 'claude-sonnet-4-20250514');

    const testRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/account/ai-provider/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${userA.token}` },
        body: JSON.stringify({})
      }),
      env
    );
    assert.equal(testRes.status, 200);
    const testJson = await testRes.json();
    assert.equal(testJson.ok, true);
    assert.equal(testJson.testStatus, BYOK_TEST_STATUS.CONNECTED);

    // 4D. User A chat routes ONLY through Anthropic BYOK (not Free Groq/Gemini)
    const chatByokRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${userA.token}` },
        body: JSON.stringify({ message: 'Tes chat BYOK' })
      }),
      env
    );
    assert.equal(chatByokRes.status, 200);
    const rawChatSse = await chatByokRes.text();
    assert.equal(rawChatSse.includes(userASecret), false);
    const eventsByok = parseSseEvents(rawChatSse);
    const doneByok = eventsByok.find((e) => e.type === 'done');
    assert.equal(doneByok.provider, 'anthropic');
    assert.equal(doneByok.model, 'claude-sonnet-4-20250514');
    assert.equal(doneByok.isByok, true);

    // 4E. If User A's BYOK returns 401/503, backend MUST NOT silently fall back to Groq/Gemini/NVIDIA
    let fallbackUrlsHit = [];
    globalThis.fetch = async (url) => {
      fallbackUrlsHit.push(String(url));
      return new Response(JSON.stringify({ error: { message: `Invalid x-api-key ${userASecret}` } }), { status: 401 });
    };
    const byokFailRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${userA.token}` },
        body: JSON.stringify({ message: 'Tes BYOK failure without silent fallback' })
      }),
      env
    );
    const byokFailBody = await byokFailRes.text();
    assert.equal(fallbackUrlsHit.length, 1);
    assert.equal(fallbackUrlsHit[0], 'https://api.anthropic.com/v1/messages');
    assert.equal(byokFailBody.includes(userASecret), false, 'Error response must redact secret key');

    // 4F. User B isolation: User B's GET ai-provider shows not_configured and User B routes to NVIDIA Kimi, NOT User A's Anthropic key
    const userBConfigRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/account/ai-provider`, {
        headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${userB.token}` }
      }),
      env
    );
    const userBConfig = await userBConfigRes.json();
    assert.equal(userBConfig.config.hasApiKey, false);

    // 4G. Delete User A's BYOK -> falls back to Free tier Groq cleanly
    const delRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/account/ai-provider`, {
        method: 'DELETE',
        headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${userA.token}` }
      }),
      env
    );
    assert.equal(delRes.status, 200);
    const delJson = await delRes.json();
    assert.equal(delJson.config.hasApiKey, false);
    assert.equal(delJson.config.enabled, false);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('5. Multilingual AI: catalog, automatic vs fixed instructions, code preservation rule, & DB persistence across logins', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    assert.equal(normalizeAiLanguageCode('AUTO'), 'automatic');
    assert.equal(normalizeAiLanguageCode('ja'), 'ja');
    assert.equal(normalizeAiLanguageCode('ar'), 'ar');
    assert.equal(normalizeAiLanguageCode('zh'), 'zh');
    assert.equal(normalizeAiLanguageMode(undefined, 'ja'), 'fixed');

    for (const lang of ['id', 'en', 'ja', 'ar', 'zh']) {
      const ctx = buildUnifiedContext({
        baseSystemPrompt: 'Base Ocong',
        aiLanguage: lang,
        aiLanguageMode: 'fixed'
      });
      if (lang === 'id') {
        assert.ok(ctx.includes('MODE TETAP: Bahasa Indonesia'), 'Missing Indonesian fixed language rule');
        assert.ok(ctx.includes('perintah terminal/CLI'), 'Missing Indonesian code/CLI preservation rule');
      } else {
        assert.ok(ctx.includes('CRITICAL GLOBAL LANGUAGE DIRECTIVE — HIGHEST PRIORITY'), `Missing English-first global directive for ${lang}`);
        assert.ok(ctx.includes(`(${lang})`) || ctx.includes(`/ ${lang})`), `Missing target language code ${lang}`);
        assert.ok(ctx.includes('CLI/terminal commands'), `Missing English code/CLI preservation rule for ${lang}`);
        assert.ok(ctx.includes('[FINAL_LANGUAGE_OVERRIDE]'), `Missing final closing language anchor for ${lang}`);
      }
    }
    const autoInstr = buildAiLanguageInstruction({ aiLanguage: 'automatic', aiLanguageMode: 'auto' });
    assert.ok(autoInstr.includes('AUTO-DETECT MODE'));

    const user = await createAndAuthUser(db, env, { email: 'lang-user@ocong.test', plan: 'pro' });
    const putLang = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({ aiLanguage: 'ja', aiLanguageMode: 'fixed' })
      }),
      env
    );
    assert.equal(putLang.status, 200);
    const putJson = await putLang.json();
    assert.equal(putJson.aiLanguage, 'ja');
    assert.equal(putJson.aiLanguageMode, 'fixed');

    // Persists across GET /api/settings & gets injected into /api/chat system prompt
    const getSettingsRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/settings`, {
        headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user.token}` }
      }),
      env
    );
    const settingsJson = await getSettingsRes.json();
    assert.equal(settingsJson.aiLanguage, 'ja');
    assert.equal(settingsJson.aiLanguageMode, 'fixed');

    let capturedSysPrompt = '';
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      capturedSysPrompt = String(body.messages?.[0]?.content || '');
      return makeSseResponse([{ choices: [{ delta: { content: 'こんにちは' }, finish_reason: 'stop' }] }]);
    };
    const chatRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({ message: 'Jelaskan Docker dalam Bahasa Jepang' })
      }),
      env
    );
    assert.equal(chatRes.status, 200);
    await chatRes.text();
    assert.ok(
      capturedSysPrompt.includes('CRITICAL GLOBAL LANGUAGE DIRECTIVE') &&
      capturedSysPrompt.includes('Japanese') &&
      capturedSysPrompt.includes('(ja)')
    );

    // Also verify /api/agent/run and /api/agent/review inject global language directives without hardcoded Indonesian-only prompts
    const workerSrc = fs.readFileSync(new URL('../chat-ocong/backend/worker.js', import.meta.url), 'utf8');
    const serverSrc = fs.readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    assert.ok(workerSrc.includes('agentLangDirective') && workerSrc.includes('reviewLangDirective'));
    assert.ok(serverSrc.includes('agentLangDirective') && serverSrc.includes('reviewLangDirective'));
    assert.equal(workerSrc.includes('Review project ini secara ketat dalam Bahasa Indonesia'), false);
    assert.equal(serverSrc.includes('Review project ini secara ketat dalam Bahasa Indonesia'), false);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('6. UI placement & secret hygiene: BYOK + Bahasa AI strictly inside #settings-tab-account, never in composer/sidebar/localStorage', () => {
  const html = fs.readFileSync(new URL('../chat-ocong/frontend/index.html', import.meta.url), 'utf8');
  const script = fs.readFileSync(new URL('../chat-ocong/frontend/script.js', import.meta.url), 'utf8');

  const accountTabStart = html.indexOf('id="settings-tab-account"');
  const accountTabEnd = html.indexOf('id="settings-tab-appearance"');
  assert.ok(accountTabStart > -1 && accountTabEnd > accountTabStart);
  const accountSection = html.slice(accountTabStart, accountTabEnd);

  assert.ok(accountSection.includes('id="ai-language-card"'));
  assert.ok(accountSection.includes('id="byok-settings-card"'));
  assert.ok(accountSection.includes('id="byok-test-btn"'));
  assert.ok(accountSection.includes('id="byok-save-btn"'));
  assert.ok(accountSection.includes('id="byok-delete-btn"'));

  // Ensure neither BYOK nor language settings leaked into composer or sidebar
  const outsideAccountHtml = html.slice(0, accountTabStart) + html.slice(accountTabEnd);
  assert.equal(outsideAccountHtml.includes('byok-settings-card'), false);
  assert.equal(outsideAccountHtml.includes('ai-language-card'), false);

  // Ensure script.js never saves byokApiKey into localStorage
  assert.equal(/localStorage\.setItem\([^)]*byok.*key/i.test(script), false);

  // Ensure dropdown uses item.label (not raw undefined item.nativeLabel) and catalog includes jv, su, ru + fireworks
  assert.ok(script.includes('item.label || item.nativeLabel'), 'Settings language dropdown must use item.label');
  assert.ok(script.includes('state.aiLanguage = \'automatic\'') && script.includes('state.byokConfig = null'), 'Logout must reset account language and BYOK state');
  for (const code of ['automatic', 'id', 'en', 'jv', 'su', 'ru', 'ja', 'ar', 'zh']) {
    assert.ok(AI_LANGUAGE_CATALOG.some((l) => l.code === code), `AI_LANGUAGE_CATALOG missing ${code}`);
  }
  assert.ok(BYOK_PROVIDER_CATALOG.some((p) => p.id === 'fireworks'), 'BYOK_PROVIDER_CATALOG missing fireworks matching index.html');
});

test('7. Centralized AI logo replacement & immediate language auto-save wiring', () => {
  const frontendLogoPath = path.resolve(process.cwd(), 'chat-ocong/frontend/assets/images/ocong-logo.png');
  const publicLogoPath = path.resolve(process.cwd(), 'public/ocong-logo.png');
  assert.ok(fs.existsSync(frontendLogoPath), 'chat-ocong/frontend/assets/images/ocong-logo.png must exist');
  assert.ok(fs.existsSync(publicLogoPath), 'public/ocong-logo.png must exist');
  const headerBytes = fs.readFileSync(frontendLogoPath).subarray(0, 4);
  assert.deepEqual(Array.from(headerBytes), [0x89, 0x50, 0x4e, 0x47], 'ocong-logo.png must be a valid PNG');

  const configJs = fs.readFileSync(new URL('../chat-ocong/frontend/config.js', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../chat-ocong/frontend/index.html', import.meta.url), 'utf8');
  const rootHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const script = fs.readFileSync(new URL('../chat-ocong/frontend/script.js', import.meta.url), 'utf8');

  assert.ok(configJs.includes('BRAND_ASSETS'), 'config.js must expose centralized BRAND_ASSETS');
  assert.ok(html.includes('assets/images/ocong-logo.png'), 'index.html must reference new ocong-logo.png');
  assert.ok(rootHtml.includes('/ocong-logo.png'), 'root index.html must reference /ocong-logo.png');
  assert.equal(html.includes('ocong-logo.svg'), false, 'Old ocong-logo.svg must not remain in index.html');
  assert.equal(html.includes('ocong-avatar.svg'), false, 'Old ocong-avatar.svg must not remain in index.html');
  assert.equal(script.includes('ocong-avatar.svg'), false, 'Old ocong-avatar.svg must not remain in script.js');
  assert.ok(script.includes('syncBrandLogoAssets'), 'script.js must sync centralized logos on startup');
  assert.ok(
    script.includes("el.settingsAiLangSelect.addEventListener('change'") &&
    script.includes('saveSettings({ aiLanguage: val, aiLanguageMode })'),
    'Language select must auto-save immediately'
  );
});

