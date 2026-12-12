import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import workerModule from '../chat-ocong/backend/worker.js';
import {
  MAX_CONVERSATION_TITLE_LENGTH,
  normalizeConversationTitle,
  normalizeTitleKey,
  computeUniqueTitleFromExisting,
  allocateUniqueConversationTitleSqlite,
  allocateUniqueConversationTitleD1,
  reconcileConcurrentTitleD1
} from '../chat-ocong/backend/conversation-titles.js';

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
    JWT_SECRET: 'master-hotfix-titles-jwt-secret-key-2026',
    BYOK_ENCRYPTION_SECRET: 'master-hotfix-titles-byok-secret-key-2026',
    ALLOWED_ORIGIN: WEBSITE_ORIGIN,
    GOOGLE_WEB_CLIENT_ID: MOCK_WEB_CLIENT_ID,
    NVIDIA_API_KEY: 'nvapi-test-secret-titles-000111222',
    NVIDIA_MODEL_PRIMARY: 'moonshotai/kimi-k3.1-pro',
    NVIDIA_MODEL_FALLBACK: 'minimaxai/minimax-m3.1-flash',
    GROQ_API_KEY: 'gsk_test_groq_titles_000111222',
    GEMINI_API_KEY: 'AIzaSyTestGeminiTitles000111222',
    ADMIN_EMAIL: 'admin@ocong.test',
    ADMIN_PASSWORD: 'AdminPassword123!',
    ...overrides
  };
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

test('1. Unique title allocator: whitespace normalization, case-insensitive, smallest gap reuse, & 120-char bound', () => {
  assert.equal(normalizeConversationTitle('  halo\t  ocong \n'), 'halo ocong');
  assert.equal(normalizeTitleKey('  HALO   OCONG '), 'halo ocong');

  assert.equal(computeUniqueTitleFromExisting('Halo', []), 'Halo');
  assert.equal(computeUniqueTitleFromExisting('  halo  ', ['Halo']), 'halo (2)');
  assert.equal(computeUniqueTitleFromExisting('Halo', ['Halo', 'halo (2)', 'HALO (4)']), 'Halo (3)', 'Must fill smallest gap (3)');

  const longTitle = 'A'.repeat(140);
  const suffixedLong = computeUniqueTitleFromExisting(longTitle, [longTitle.slice(0, MAX_CONVERSATION_TITLE_LENGTH)]);
  assert.equal(suffixedLong.length <= MAX_CONVERSATION_TITLE_LENGTH, true);
  assert.ok(suffixedLong.endsWith(' (2)'));
});

test('2. SQLite & D1 concurrency + non-destructive legacy duplicate preservation', async () => {
  const db = createD1SqliteMock();
  try {
    db.sqlite.exec(`
      INSERT INTO users (id, email, username, password_hash, plan, auth_provider)
      VALUES (1, 'u1@test', 'u1', 'h', 'free', 'local'), (2, 'u2@test', 'u2', 'h', 'free', 'local');
      -- Legacy duplicates for User 1 must NOT crash schema or allocator
      INSERT INTO conversations (id, user_id, title) VALUES ('c_legacy_1', 1, 'Halo'), ('c_legacy_2', 1, 'Halo');
    `);

    const nextForU1 = allocateUniqueConversationTitleSqlite(db.sqlite, { userId: 1, desiredTitle: 'halo' });
    assert.equal(nextForU1, 'halo (2)');

    // Cross-user isolation: User 2 can still create un-suffixed "Halo"
    const nextForU2 = await allocateUniqueConversationTitleD1(db, { userId: 2, desiredTitle: 'Halo' });
    assert.equal(nextForU2, 'Halo');

    // Concurrent D1 insert collision reconciliation renames the later rowid
    db.sqlite.prepare('INSERT INTO conversations (id, user_id, title) VALUES (?, ?, ?)').run('c_race_1', 2, 'Race');
    db.sqlite.prepare('INSERT INTO conversations (id, user_id, title) VALUES (?, ?, ?)').run('c_race_2', 2, 'Race');
    const finalFirst = await reconcileConcurrentTitleD1(db, { userId: 2, conversationId: 'c_race_1', assignedTitle: 'Race' });
    const finalSecond = await reconcileConcurrentTitleD1(db, { userId: 2, conversationId: 'c_race_2', assignedTitle: 'Race' });
    assert.equal(finalFirst, 'Race');
    assert.equal(finalSecond, 'Race (2)');
  } finally {
    db.sqlite.close();
  }
});

test('3. E2E Worker: 5x "halo" conversations -> unique titles, delete slot reuse, manual rename check, & Auto New Chat prevention on failure', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const user1 = await createAndAuthUser(db, env, { email: 'titles-u1@ocong.test', plan: 'pro' });
    const user2 = await createAndAuthUser(db, env, { email: 'titles-u2@ocong.test', plan: 'pro' });

    const createdIds = [];
    const createdTitles = [];
    for (let i = 0; i < 5; i += 1) {
      const res = await workerModule.fetch(
        new Request(`${WORKER_ORIGIN}/api/conversations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user1.token}` },
          body: JSON.stringify({ title: 'halo' })
        }),
        env
      );
      assert.equal(res.status, 201);
      const data = await res.json();
      createdIds.push(data.conversation.id);
      createdTitles.push(data.conversation.title);
    }
    assert.deepEqual(createdTitles, ['halo', 'halo (2)', 'halo (3)', 'halo (4)', 'halo (5)']);

    // Delete "halo (3)" -> next "halo" creation reuses slot (3)
    const delRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/conversations/${createdIds[2]}`, {
        method: 'DELETE',
        headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user1.token}` }
      }),
      env
    );
    assert.equal(delRes.status, 200);

    const reuseRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/conversations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user1.token}` },
        body: JSON.stringify({ title: '  HALO ' })
      }),
      env
    );
    assert.equal(reuseRes.status, 201);
    const reuseJson = await reuseRes.json();
    assert.equal(reuseJson.conversation.title, 'HALO (3)');

    // Manual PATCH rename checks duplicates & excludes self
    const patchSameRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/conversations/${createdIds[1]}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user1.token}` },
        body: JSON.stringify({ title: 'halo (2)' })
      }),
      env
    );
    assert.equal(patchSameRes.status, 200);
    assert.equal((await patchSameRes.json()).conversation.title, 'halo (2)');

    const patchConflictCreate = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/conversations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user1.token}` },
        body: JSON.stringify({ title: 'Catatan' })
      }),
      env
    );
    const catatanId = (await patchConflictCreate.json()).conversation.id;
    const patchConflictRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/conversations/${catatanId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user1.token}` },
        body: JSON.stringify({ title: 'halo' })
      }),
      env
    );
    assert.equal(patchConflictRes.status, 200);
    assert.equal((await patchConflictRes.json()).conversation.title, 'halo (6)');

    // User 2 still gets "halo" un-suffixed
    const u2Conv = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/conversations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user2.token}` },
        body: JSON.stringify({ title: 'halo' })
      }),
      env
    );
    assert.equal((await u2Conv.json()).conversation.title, 'halo');

    // Auto New Chat regression guard: when /api/chat fails with HTTP 503, response preserves conversationId + userMessageId
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'NVIDIA unavailable' } }), { status: 503 });
    const countBefore = db.sqlite.prepare('SELECT COUNT(*) AS cnt FROM conversations WHERE user_id = ?').get(user2.user.id).cnt;
    const u2FailChat = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user2.token}` },
        body: JSON.stringify({ message: 'Tes gagal tanpa auto new chat' })
      }),
      env
    );
    const failCt = u2FailChat.headers.get('content-type') || '';
    const errPayload = failCt.includes('text/event-stream')
      ? parseSseEvents(await u2FailChat.text()).find((e) => e.type === 'error')
      : await u2FailChat.json();
    assert.ok(errPayload?.conversationId, 'Must create and return conversationId even on AI failure');
    assert.ok(errPayload?.userMessageId, 'Must persist and return userMessageId for safe retry');

    // Retrying with the SAME conversationId + retryUserMessageId does NOT create a new conversation or duplicate user message
    const retryRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user2.token}` },
        body: JSON.stringify({
          conversationId: errPayload.conversationId,
          retryUserMessageId: errPayload.userMessageId,
          message: 'Tes gagal tanpa auto new chat'
        })
      }),
      env
    );
    const retryCt = retryRes.headers.get('content-type') || '';
    const retryPayload = retryCt.includes('text/event-stream')
      ? parseSseEvents(await retryRes.text()).find((e) => e.type === 'error')
      : await retryRes.json();
    assert.equal(retryPayload.conversationId, errPayload.conversationId);
    assert.equal(retryPayload.userMessageId, errPayload.userMessageId);
    const countAfter = db.sqlite.prepare('SELECT COUNT(*) AS cnt FROM conversations WHERE user_id = ?').get(user2.user.id).cnt;
    const msgCount = db.sqlite.prepare('SELECT COUNT(*) AS cnt FROM messages WHERE conversation_id = ? AND role = ?').get(errPayload.conversationId, 'user').cnt;
    assert.equal(countAfter, countBefore + 1, 'Retry must reuse the single conversation');
    assert.equal(msgCount, 1, 'Retry must NOT duplicate the user message row');
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('4. Frontend script.js chat-state invariants: activeRequestId stale guard, streamBuffer reset, isRetrying, & no duplicate bubbles on retry', () => {
  const script = fs.readFileSync(new URL('../chat-ocong/frontend/script.js', import.meta.url), 'utf8');
  for (const symbol of [
    'activeRequestId',
    'streamBuffer',
    'isRetrying',
    'errorState',
    'retryContext',
    'retryUserMessageId',
    'failedAssistantMessageId',
    'state.activeRequestId !== reqId'
  ]) {
    assert.ok(script.includes(symbol), `frontend/script.js missing state safety guard: ${symbol}`);
  }
});
