import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  detectFollowUpSourceReferenceIntent
} from '../chat-ocong/backend/workspace-shared.js';
import { clearWebSearchCache } from '../chat-ocong/backend/web-search.js';
import {
  DEFAULT_NVIDIA_PRIMARY_MODEL,
  DEFAULT_NVIDIA_FALLBACK_MODEL
} from '../chat-ocong/backend/nvidia-provider.js';
import workerModule from '../chat-ocong/backend/worker.js';

const WORKER_ORIGIN = 'https://chatocong-api.local';
const WEBSITE_ORIGIN = 'https://chatocong.test';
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
        async first(colName) {
          const row = sqlite.prepare(sql).get(...boundParams);
          if (row === undefined) return null;
          return colName ? row[colName] : row;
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
    },
    async batch() {
      return [];
    }
  };
}

function makeEnv(db, extra = {}) {
  return {
    DB: db,
    JWT_SECRET: 'test-sources-jwt-secret-9876543210abcdef',
    BYOK_ENCRYPTION_SECRET: 'test-sources-aes-secret-9876543210abcdef',
    NVIDIA_API_KEY: 'nvapi-test-sources-key',
    NVIDIA_MODEL_PRIMARY: DEFAULT_NVIDIA_PRIMARY_MODEL,
    NVIDIA_MODEL_FALLBACK: DEFAULT_NVIDIA_FALLBACK_MODEL,
    GROQ_API_KEY: 'gsk_test_sources_key',
    GEMINI_API_KEY: 'AIzaTestSourcesKey123456',
    SERPAPI_API_KEY: 'serpapi-test-sources-key',
    LANGSEARCH_API_KEY: 'langsearch-test-sources-key',
    ALLOWED_ORIGIN: WEBSITE_ORIGIN,
    SILENCE_RESEARCH_TRACE: 'true',
    ...extra
  };
}

async function createAndAuthUser(db, env, { email, plan }) {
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
  return { userId: loginBody.user?.id, token: loginBody.token, plan };
}

function makeOpenAiSseResponse(text) {
  const encoder = new TextEncoder();
  const chunk = `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`;
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(chunk));
        controller.close();
      }
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
  );
}

function parseSseEvents(rawText) {
  const events = [];
  for (const frame of String(rawText || '').split(/\r?\n\r?\n/)) {
    const trimmed = frame.trim();
    if (!trimmed) continue;
    const dataLines = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    const rawData = dataLines.join('\n');
    try {
      const parsed = JSON.parse(rawData);
      events.push({ event: parsed.type || 'message', data: parsed });
    } catch {
      // ignore non-json
    }
  }
  return events;
}

test('detectFollowUpSourceReferenceIntent recognizes explicit source/link requests and prevents stale hijacking', () => {
  const savedSources = [
    {
      title: 'Xiaomi Mi A1 - Full phone specifications',
      url: 'https://www.gsmarena.com/xiaomi_mi_a1-8776.php',
      domain: 'gsmarena.com',
      snippet: 'Xiaomi Mi A1 Android smartphone announced Sep 2017 with Snapdragon 625.'
    }
  ];
  const priorContextText = 'Xiaomi Mi A1 menggunakan SoC Snapdragon 625 dengan dual camera 12MP.';

  for (const phrase of [
    'kasih linknya',
    'Kasih link sumbernya.',
    'sumbernya mana?',
    'referensinya?',
    'mana website aslinya?',
    'tampilkan sumber',
    'bagi tautannya',
    'Dari mana informasi itu?'
  ]) {
    const res = detectFollowUpSourceReferenceIntent(phrase, { savedSources, priorContextText });
    assert.equal(res.isSourceRequest, true, `Expected isSourceRequest=true for "${phrase}"`);
    assert.equal(res.shouldReuseSavedSources, true, `Expected shouldReuseSavedSources=true for "${phrase}"`);
  }

  // Different topic / fresh search should NOT reuse old Xiaomi Mi A1 sources
  const unrelated = detectFollowUpSourceReferenceIntent('kasih link sumbernya buat iPhone 16 Pro Max', {
    savedSources,
    priorContextText
  });
  assert.equal(unrelated.isSourceRequest, true);
  assert.equal(unrelated.shouldReuseSavedSources, false);

  const freshSearch = detectFollowUpSourceReferenceIntent('cari sumber tentang Laravel 12', {
    savedSources,
    priorContextText
  });
  assert.equal(freshSearch.shouldReuseSavedSources, false);

  const normalSearch = detectFollowUpSourceReferenceIntent('Cari informasi Xiaomi Mi A1.', {
    savedSources,
    priorContextText
  });
  assert.equal(normalSearch.isSourceRequest, false);
  assert.equal(normalSearch.shouldReuseSavedSources, false);

  const withUrl = detectFollowUpSourceReferenceIntent('kasih link ini https://example.com', {
    savedSources,
    priorContextText
  });
  assert.equal(withUrl.isSourceRequest, false);
});

test('Worker /api/chat persists sources_json, keeps autoExpandSources=false on normal search, and reuses saved sources on follow-up without re-searching', async () => {
  clearWebSearchCache();
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  let serpCallCount = 0;
  const llmPrompts = [];

  globalThis.fetch = async (input, init = {}) => {
    const u = typeof input === 'string' ? input : input.url;

    if (u.startsWith('https://serpapi.com/search.json')) {
      serpCallCount += 1;
      return new Response(
        JSON.stringify({
          organic_results: [
            {
              title: 'Xiaomi Mi A1 - Full phone specifications',
              link: 'https://www.gsmarena.com/xiaomi_mi_a1-8776.php',
              snippet: 'Xiaomi Mi A1 features 5.5" display, Snapdragon 625 chipset, 3080 mAh battery.'
            },
            {
              title: 'Xiaomi Mi A1 Specs & Review',
              link: 'https://www.phonearena.com/phones/Xiaomi-Mi-A1_id10656',
              snippet: 'Detailed specs and camera review of Xiaomi Mi A1.'
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (u.includes('api.groq.com/openai/v1/chat/completions') || u.includes('integrate.api.nvidia.com/v1/chat/completions')) {
      const payload = JSON.parse(String(init.body || '{}'));
      const sysPrompt = payload.messages?.find((m) => m.role === 'system')?.content || '';
      llmPrompts.push(sysPrompt);
      return makeOpenAiSseResponse('Xiaomi Mi A1 menggunakan Snapdragon 625 dengan layar 5.5 inci.');
    }

    throw new Error(`Unexpected URL: ${u}`);
  };

  try {
    const user = await createAndAuthUser(db, env, { email: 'sources-ui@ocong.test', plan: 'free' });

    // Turn 1: Search prompt in persistent conversation
    const res1 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${user.token}`
        },
        body: JSON.stringify({ message: 'Cari informasi Xiaomi Mi A1.', temporary: false })
      }),
      env
    );
    assert.equal(res1.status, 200);
    const events1 = parseSseEvents(await res1.text());
    const meta1 = events1.find((e) => e.event === 'meta')?.data;
    const done1 = events1.find((e) => e.event === 'done')?.data;
    assert.ok(meta1?.conversationId);
    assert.equal(serpCallCount, 1);
    assert.equal(meta1?.autoExpandSources, false);
    assert.equal(done1?.autoExpandSources, false);
    assert.ok(Array.isArray(done1?.sources) && done1.sources.length >= 2);

    const convId = meta1.conversationId;

    // Turn 2: Follow-up "Kasih link sumbernya." -> reuses saved sources WITHOUT running SerpAPI again
    const res2 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${user.token}`
        },
        body: JSON.stringify({ conversationId: convId, message: 'Kasih link sumbernya.', temporary: false })
      }),
      env
    );
    assert.equal(res2.status, 200);
    const events2 = parseSseEvents(await res2.text());
    const meta2 = events2.find((e) => e.event === 'meta')?.data;
    const done2 = events2.find((e) => e.event === 'done')?.data;
    assert.equal(serpCallCount, 1, 'SerpAPI must NOT be called again on follow-up source link request');
    assert.equal(meta2?.autoExpandSources, true);
    assert.equal(done2?.autoExpandSources, true);
    assert.ok(done2?.sources?.some((s) => s.url.includes('gsmarena.com')));
    assert.match(llmPrompts[1], /\[WEB SOURCE 1\]/);
    assert.match(llmPrompts[1], /gsmarena\.com/);

    // Turn 3: Follow-up "Dari mana informasi itu?" -> ALSO reuses saved sources without extra SerpAPI call
    const res3 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${user.token}`
        },
        body: JSON.stringify({ conversationId: convId, message: 'Dari mana informasi itu?', temporary: false })
      }),
      env
    );
    assert.equal(res3.status, 200);
    const events3 = parseSseEvents(await res3.text());
    const done3 = events3.find((e) => e.event === 'done')?.data;
    assert.equal(serpCallCount, 1, 'SerpAPI must STILL not be called on "Dari mana informasi itu?"');
    assert.equal(done3?.autoExpandSources, true);
    assert.ok(done3?.sources?.some((s) => s.url.includes('gsmarena.com')));

    // Verify DB history retained sources_json on reloaded conversation
    const convRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/conversations/${convId}`, {
        method: 'GET',
        headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user.token}` }
      }),
      env
    );
    assert.equal(convRes.status, 200);
    const convBody = await convRes.json();
    const assistantRows = (convBody.messages || []).filter((m) => m.role === 'assistant');
    assert.ok(assistantRows.length >= 3);
    const parsedSources0 = JSON.parse(assistantRows[0].sources_json || '[]');
    assert.ok(parsedSources0.some((s) => s.url.includes('gsmarena.com')));

    // Turn 4 (Temporary mode): clientHistory carries saved sources -> reused without SerpAPI call
    const resTemp = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${user.token}`
        },
        body: JSON.stringify({
          message: 'bagi tautannya',
          temporary: true,
          clientHistory: [
            { role: 'user', content: 'Cari informasi Xiaomi Mi A1.' },
            {
              role: 'assistant',
              content: 'Xiaomi Mi A1 memakai Snapdragon 625.',
              sources: done1.sources
            }
          ]
        })
      }),
      env
    );
    assert.equal(resTemp.status, 200);
    const eventsTemp = parseSseEvents(await resTemp.text());
    const doneTemp = eventsTemp.find((e) => e.event === 'done')?.data;
    assert.equal(serpCallCount, 1, 'Temporary mode follow-up should reuse clientHistory.sources without calling SerpAPI');
    assert.equal(doneTemp?.autoExpandSources, true);
    assert.ok(doneTemp?.sources?.some((s) => s.url.includes('gsmarena.com')));
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('Web Frontend UI (script.js, workspace.js, style.css) and server.ts enforce compact collapsed-by-default source bar and parity', () => {
  const scriptSrc = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/frontend/script.js'), 'utf8');
  const workspaceSrc = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/frontend/workspace.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/frontend/style.css'), 'utf8');
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

  // Compact single-line bar with collapsed-by-default toggle in script.js
  assert.match(scriptSrc, /sourcesBox\.className\s*=\s*'ai-sources-box is-compact'/);
  assert.match(scriptSrc, /Sumber Referensi \(\$\{displaySources\.length\}\)/);
  assert.match(scriptSrc, /toggleBtn\.textContent\s*=\s*isExpanded\s*\?\s*'Sembunyikan'\s*:\s*'Lihat sumber'/);
  assert.match(scriptSrc, /listEl\.className\s*=\s*isExpanded\s*\?\s*'ai-sources-list'\s*:\s*'ai-sources-list hidden'/);
  assert.match(scriptSrc, /\{\s*sources:\s*m\.sources\.slice\(0,\s*8\)\s*\}/);
  // No query dump pills or snippet paragraphs rendered inside compact list
  assert.doesNotMatch(scriptSrc, /ai-sources-queries/);
  assert.doesNotMatch(scriptSrc, /ai-source-card-snippet/);

  // Compact single-line bar in workspace.js agent panel
  assert.match(workspaceSrc, /box\.className\s*=\s*'ai-sources-box is-compact ws-agent-sources'/);
  assert.match(workspaceSrc, /listEl\.className\s*=\s*'ai-sources-list hidden'/);

  // CSS rules keep hidden list collapsed & compact row styling
  assert.match(cssSrc, /\.ai-sources-bar\s*\{/);
  assert.match(cssSrc, /\.ai-sources-toggle-btn\s*\{/);
  assert.match(cssSrc, /\.ai-sources-list\.hidden\s*\{\s*display:\s*none;/);
  assert.match(cssSrc, /\.ai-source-row\s*\{/);

  // server.ts parity checks
  assert.match(serverSrc, /detectFollowUpSourceReferenceIntent/);
  assert.match(serverSrc, /autoExpandSources/);
  assert.match(serverSrc, /provider:\s*'saved_history_sources'/);
});
