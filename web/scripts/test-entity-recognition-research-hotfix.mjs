import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  detectInternetRetrievalIntent
} from '../chat-ocong/backend/workspace-shared.js';
import {
  analyzeWebSearchRequest,
  buildPrimarySearchQuery
} from '../chat-ocong/backend/web-search-relevance.js';
import {
  CORE_ACCURACY_AND_TONE_DIRECTIVE,
  buildWebSearchSystemNote
} from '../chat-ocong/backend/context-builder.js';
import { runUnifiedResearchOrchestrator } from '../chat-ocong/backend/research-orchestrator.js';
import { clearWebSearchCache } from '../chat-ocong/backend/web-search.js';
import { DEFAULT_NVIDIA_PRIMARY_MODEL, DEFAULT_NVIDIA_FALLBACK_MODEL } from '../chat-ocong/backend/nvidia-provider.js';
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
    JWT_SECRET: 'test-entity-jwt-secret-9876543210abcdef',
    BYOK_ENCRYPTION_SECRET: 'test-entity-aes-secret-9876543210abcdef',
    ADMIN_EMAILS: 'admin-entity@ocong.test',
    ADMIN_PASSWORD: 'AdminPassword123!',
    NVIDIA_API_KEY: 'nvapi-test-entity-key',
    NVIDIA_MODEL_PRIMARY: DEFAULT_NVIDIA_PRIMARY_MODEL,
    NVIDIA_MODEL_FALLBACK: DEFAULT_NVIDIA_FALLBACK_MODEL,
    GROQ_API_KEY: 'gsk_test_entity_key',
    GEMINI_API_KEY: 'AIzaTestEntityKey123456',
    SERPAPI_API_KEY: 'serpapi-test-entity-key',
    ALLOWED_ORIGIN: WEBSITE_ORIGIN,
    SILENCE_RESEARCH_TRACE: 'true',
    ...extra
  };
}

async function createAndAuthFreeUser(db, env, email = 'free-entity@ocong.test') {
  const password = 'Password123!';
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256');
  const passwordHash = `pbkdf2$100000$${salt.toString('base64url')}$${derived.toString('base64url')}`;
  db.sqlite.prepare(
    `INSERT INTO users (email, username, password_hash, plan, auth_provider) VALUES (?, ?, ?, 'free', 'local')`
  ).run(email.toLowerCase(), email.split('@')[0], passwordHash);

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

test('Entity Recognition & Auto-Search Intent: exact spelling preserved and custom entities trigger search without breaking conceptual CS prompts', () => {
  const autoSearchPrompts = [
    { prompt: 'Carikan gw informasi tentang MayatSilicon Kernel.', expectTerm: 'MayatSilicon Kernel' },
    { prompt: 'Apa itu MayatSilicon Kernel?', expectTerm: 'MayatSilicon Kernel' },
    { prompt: 'Apa itu mayatsilicon kernel?', expectTerm: 'mayatsilicon kernel' },
    { prompt: 'Jelaskan tentang MayatSilicon Kernel', expectTerm: 'MayatSilicon Kernel' },
    { prompt: 'Info tentang mayatsilicon kernel', expectTerm: 'mayatsilicon kernel' },
    { prompt: 'Info tentang kurogane rom', expectTerm: 'kurogane rom' },
    { prompt: 'mayatsilicon kernel', expectTerm: 'mayatsilicon kernel' },
    { prompt: 'Analisis MayatSilicon Kernel', expectTerm: 'MayatSilicon Kernel' },
    { prompt: 'Carikan info tentang Hyperion X9 Kernel.', expectTerm: 'Hyperion X9 Kernel' }
  ];

  for (const tc of autoSearchPrompts) {
    const intent = detectInternetRetrievalIntent(tc.prompt);
    assert.equal(intent.shouldSearch, true, `Expected shouldSearch=true for "${tc.prompt}", got: ${JSON.stringify(intent)}`);
    assert.equal(intent.shouldDisplaySources, true, `Expected shouldDisplaySources=true for "${tc.prompt}"`);
    assert.ok(
      intent.query.toLowerCase().includes(tc.expectTerm.toLowerCase()),
      `Expected Stage A query "${intent.query}" to preserve exact entity "${tc.expectTerm}"`
    );
    assert.equal(/mantis/i.test(intent.query), false, 'Must NEVER alter spelling into Mantis');
  }

  // Ensure "Jelaskan tentang MayatSilicon Kernel" does NOT fall into conceptual_tech
  const jelaskanIntent = detectInternetRetrievalIntent('Jelaskan tentang MayatSilicon Kernel');
  assert.notEqual(jelaskanIntent.analysis.intentType, 'conceptual_tech');
  assert.equal(buildPrimarySearchQuery(jelaskanIntent.analysis), 'MayatSilicon Kernel');

  // Ensure generic conceptual CS questions stay shouldSearch=false
  const noSearchPrompts = [
    'Apa itu kernel?',
    'Apa itu kernel Linux?',
    'Apa itu closure di JavaScript?',
    'Jelaskan konsep polymorphism dalam OOP',
    'Jelaskan Docker dalam Bahasa Jepang',
    'Jelaskan apa itu API.'
  ];
  for (const prompt of noSearchPrompts) {
    const intent = detectInternetRetrievalIntent(prompt);
    assert.equal(intent.shouldSearch, false, `Expected shouldSearch=false for generic prompt "${prompt}", got: ${JSON.stringify(intent)}`);
  }
});

test('CORE_ACCURACY_AND_TONE_DIRECTIVE and buildWebSearchSystemNote enforce entity preservation & structured/honest reporting', () => {
  assert.match(CORE_ACCURACY_AND_TONE_DIRECTIVE, /JANGAN ASAL MENGOREKSI NAMA/);
  assert.match(CORE_ACCURACY_AND_TONE_DIRECTIVE, /MayatSilicon.*Mantis Silicon/);
  assert.match(CORE_ACCURACY_AND_TONE_DIRECTIVE, /Identitas project/i);
  assert.match(CORE_ACCURACY_AND_TONE_DIRECTIVE, /Developer atau maintainer/i);
  assert.match(CORE_ACCURACY_AND_TONE_DIRECTIVE, /Device yang didukung/i);
  assert.match(CORE_ACCURACY_AND_TONE_DIRECTIVE, /Versi dan tanggal rilis/i);
  assert.match(CORE_ACCURACY_AND_TONE_DIRECTIVE, /Changelog/i);
  assert.match(CORE_ACCURACY_AND_TONE_DIRECTIVE, /Kompatibilitas/i);
  assert.match(CORE_ACCURACY_AND_TONE_DIRECTIVE, /DILARANG mengarang bahwa project\/entitas tersebut "tidak ada"/);

  const emptyNote = buildWebSearchSystemNote({
    triggered: true,
    status: 'empty',
    detailedStatus: 'NO_RELEVANT_RESULTS',
    query: 'MayatSilicon Kernel',
    queries: ['MayatSilicon Kernel'],
    sources: [],
    requiresExternalVerification: true
  });
  assert.match(emptyNote, /PERTAHANKAN EJAAN ASLI USER/);
  assert.match(emptyNote, /DILARANG menyimpulkan secara mutlak atau mengarang bahwa entitas\/proyek\/akun tersebut tidak ada/);
});

test('FREE Worker /api/chat for "Carikan gw informasi tentang MayatSilicon Kernel." searches exact name, enriches GitHub/web sources, disables coding Gatekeeper, and handles not-found honestly', async () => {
  clearWebSearchCache();
  const db = createD1SqliteMock();
  const env = makeEnv(db, { ENABLE_ENTITY_PAGE_READ: 'true' });
  const originalFetch = globalThis.fetch;

  const serpQueries = [];
  const groqPayloads = [];
  let emptySearchMode = false;

  globalThis.fetch = async (input, init = {}) => {
    const u = typeof input === 'string' ? input : input.url;

    if (u.startsWith('https://serpapi.com/search.json')) {
      const parsed = new URL(u);
      const q = parsed.searchParams.get('q') || '';
      serpQueries.push(q);
      if (emptySearchMode) {
        return new Response(JSON.stringify({ organic_results: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(
        JSON.stringify({
          organic_results: [
            {
              title: 'mayatsilicon/kernel_xiaomi_tissot - MayatSilicon Kernel',
              link: 'https://github.com/mayatsilicon/kernel_xiaomi_tissot',
              snippet: 'MayatSilicon Kernel custom EAS kernel for Xiaomi Mi A1 (tissot). Maintained by @MayatSiliconDev.'
            },
            {
              title: 'MayatSilicon Updates - Telegram',
              link: 'https://t.me/s/MayatSilicon',
              snippet: 'MayatSilicon Kernel v4.9.337-r5 released on 2026-03-19 for Xiaomi Mi A1 (tissot).'
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (u === 'https://api.github.com/repos/mayatsilicon/kernel_xiaomi_tissot') {
      return new Response(
        JSON.stringify({
          full_name: 'mayatsilicon/kernel_xiaomi_tissot',
          html_url: 'https://github.com/mayatsilicon/kernel_xiaomi_tissot',
          description: 'MayatSilicon Kernel for Xiaomi Mi A1 (tissot)',
          stargazers_count: 142,
          forks_count: 18,
          language: 'C',
          license: { spdx_id: 'GPL-2.0' },
          pushed_at: '2026-03-19T10:00:00Z',
          fork: false,
          archived: false
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (u === 'https://api.github.com/repos/mayatsilicon/kernel_xiaomi_tissot/readme') {
      return new Response(
        JSON.stringify({
          encoding: 'base64',
          content: Buffer.from('# MayatSilicon Kernel\n\nCustom kernel for Xiaomi Mi A1 (tissot), Android 11-14 ROMs.\n\n## Changelog\n- Upstreamed Linux 4.9.337\n- EAS scheduler tuning', 'utf8').toString('base64')
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (u === 'https://api.github.com/repos/mayatsilicon/kernel_xiaomi_tissot/releases?per_page=5') {
      return new Response(
        JSON.stringify([
          {
            tag_name: 'v4.9.337-r5',
            name: 'Release r5',
            published_at: '2026-03-19T10:00:00Z',
            html_url: 'https://github.com/mayatsilicon/kernel_xiaomi_tissot/releases/tag/v4.9.337-r5'
          }
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (u.startsWith('https://t.me/s/MayatSilicon')) {
      return new Response(
        '<html><head><title>MayatSilicon Updates</title></head><body><article>MayatSilicon Kernel v4.9.337-r5 for Xiaomi Mi A1 (tissot) by @MayatSiliconDev. Changelog: battery & EAS tweaks.</article></body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
    }

    if (u.includes('api.groq.com/openai/v1/chat/completions')) {
      const payload = JSON.parse(String(init.body || '{}'));
      groqPayloads.push(payload);
      return makeOpenAiSseResponse(
        'Nih bangsat info **MayatSilicon Kernel** berdasarkan sumber terverifikasi:\n' +
        '- Identitas: MayatSilicon Kernel (custom kernel C).\n' +
        '- Sumber: https://github.com/mayatsilicon/kernel_xiaomi_tissot'
      );
    }

    // Fallback for platform probe (gitlab/reddit/telegram) if triggered in empty mode
    if (u.includes('gitlab.com/api') || u.includes('reddit.com/search.json') || u.includes('t.me/s/')) {
      return new Response(u.includes('t.me') ? '<html><title>Telegram</title><body></body></html>' : JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': u.includes('t.me') ? 'text/html' : 'application/json' }
      });
    }

    throw new Error(`Unexpected fetch URL: ${u}`);
  };

  try {
    const freeUser = await createAndAuthFreeUser(db, env);

    // 1) Required Test Case with found sources
    const resFound = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` },
        body: JSON.stringify({ message: 'Carikan gw informasi tentang MayatSilicon Kernel.', temporary: true })
      }),
      env
    );
    assert.equal(resFound.status, 200);
    await resFound.text();

    assert.ok(serpQueries.length >= 1, 'Expected automatic SerpApi search to run');
    assert.equal(serpQueries[0], 'MayatSilicon Kernel', 'First Stage A query must match exact user entity name');
    assert.equal(serpQueries.some((q) => /mantis/i.test(q)), false, 'Must never search for Mantis Silicon');

    const groqFound = groqPayloads[groqPayloads.length - 1];
    const sysFound = groqFound.messages.find((m) => m.role === 'system')?.content || '';
    assert.match(sysFound, /Lo adalah Ocong AI FREE/);
    assert.match(sysFound, /=== ATURAN 3: EXTREME TOXIC PERSONALITY ===/);
    assert.match(sysFound, /=== ATURAN 9: ENTITY RECOGNITION & RESEARCH ACCURACY ===/);
    assert.match(sysFound, /PERTANYAAN NON-CODING \/ RISET ENTITAS & INFO EKSTERNAL/);
    assert.doesNotMatch(sysFound, /kodenya belum disertakan/i, 'Non-coding entity research must NOT hit coding Gatekeeper');
    assert.match(sysFound, /\[WEB SOURCE 1\]/);
    assert.match(sysFound, /https:\/\/github\.com\/mayatsilicon\/kernel_xiaomi_tissot/);
    assert.match(sysFound, /\[GITHUB_RESEARCH_EVIDENCE\]/);
    assert.match(sysFound, /v4\.9\.337-r5/);

    // 2) FREE non-coding query containing "Analisis" must also NOT hit coding Gatekeeper
    const resAnalisis = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` },
        body: JSON.stringify({ message: 'Analisis MayatSilicon Kernel', temporary: true })
      }),
      env
    );
    assert.equal(resAnalisis.status, 200);
    await resAnalisis.text();
    const sysAnalisis = groqPayloads[groqPayloads.length - 1].messages.find((m) => m.role === 'system')?.content || '';
    assert.doesNotMatch(sysAnalisis, /kodenya belum disertakan/i);
    assert.match(sysAnalisis, /PERTANYAAN NON-CODING \/ RISET ENTITAS & INFO EKSTERNAL/);

    // 3) Empty search result scenario for a completely unknown entity
    clearWebSearchCache();
    emptySearchMode = true;
    const resEmpty = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` },
        body: JSON.stringify({ message: 'Carikan gw informasi tentang XyzUnindexed99 Kernel.', temporary: true })
      }),
      env
    );
    assert.equal(resEmpty.status, 200);
    await resEmpty.text();
    const sysEmpty = groqPayloads[groqPayloads.length - 1].messages.find((m) => m.role === 'system')?.content || '';
    assert.match(sysEmpty, /\[STATUS_WEB_SEARCH: KOSONG\]/);
    assert.match(sysEmpty, /PERTAHANKAN EJAAN ASLI USER/);
    assert.match(sysEmpty, /DILARANG menyimpulkan secara mutlak atau mengarang bahwa entitas\/proyek\/akun tersebut tidak ada/);
    assert.doesNotMatch(sysEmpty, /kodenya belum disertakan/i);

    // 4) Server.ts parity check
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.match(serverSrc, /=== ATURAN 9: ENTITY RECOGNITION & RESEARCH ACCURACY ===/);
    assert.match(serverSrc, /const isExternalResearchQuery = Boolean\(internetRetrieval\?\.triggered && !internetRetrieval\?\.optionalContextOnly\)/);
    assert.match(serverSrc, /PERTANYAAN NON-CODING \/ RISET ENTITAS & INFO EKSTERNAL/);

    // 5) Orchestrator sanity: empty result uses exact query without typo replacement
    const emptyOrch = await runUnifiedResearchOrchestrator({
      prompt: 'Carikan gw informasi tentang XyzUnindexed99 Kernel.',
      env,
      fetchImpl: globalThis.fetch
    });
    assert.equal(emptyOrch.shouldSearch, true);
    assert.equal(emptyOrch.webSearch.query, 'XyzUnindexed99 Kernel');
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});
