import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  OCONG_SHARED_PERSONA_DIRECTIVE,
  OCONG_AGENT_PERSONA_NOTE
} from '../chat-ocong/backend/ocong-persona.js';
import {
  buildUnifiedContext,
  buildWebSearchSystemNote
} from '../chat-ocong/backend/context-builder.js';
import { buildAiLanguageInstruction } from '../chat-ocong/backend/language-prefs.js';
import { adaptMessagesForByokProtocol } from '../chat-ocong/backend/byok-providers.js';
import {
  DEFAULT_NVIDIA_PRIMARY_MODEL,
  DEFAULT_NVIDIA_FALLBACK_MODEL,
  DEFAULT_NVIDIA_IMAGE_MODEL,
  resolveTierProviderOrder
} from '../chat-ocong/backend/nvidia-provider.js';
import { DEFAULT_GROQ_MODEL_PRIMARY } from '../chat-ocong/backend/groq-provider.js';
import {
  DEFAULT_GEMINI_MODEL_PRIMARY,
  DEFAULT_GEMINI_MODEL_FALLBACK
} from '../chat-ocong/backend/gemini-provider.js';
import { encryptByokApiKey } from '../chat-ocong/backend/byok-crypto.js';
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
    JWT_SECRET: 'test-persona-jwt-secret-9876543210abcdef',
    BYOK_ENCRYPTION_SECRET: 'test-persona-aes-secret-9876543210abcdef',
    ADMIN_EMAILS: 'admin-persona@ocong.test',
    ADMIN_PASSWORD: 'AdminPassword123!',
    NVIDIA_API_KEY: 'nvapi-test-persona-key',
    NVIDIA_MODEL_PRIMARY: DEFAULT_NVIDIA_PRIMARY_MODEL,
    NVIDIA_MODEL_FALLBACK: DEFAULT_NVIDIA_FALLBACK_MODEL,
    GROQ_API_KEY: 'gsk_test_persona_key',
    GEMINI_API_KEY: 'AIzaTestPersonaKey123456',
    SERPAPI_API_KEY: 'serpapi-test-persona-key',
    ALLOWED_ORIGIN: WEBSITE_ORIGIN,
    ...extra
  };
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
  return { userId: loginBody.user?.id, token: loginBody.token, user: loginBody.user };
}

async function loginAdmin(db, env) {
  await createAndAuthUser(db, env, { email: 'admin-persona@ocong.test', plan: 'pro' });
  const loginRes = await workerModule.fetch(
    new Request(`${WORKER_ORIGIN}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN },
      body: JSON.stringify({ email: 'admin-persona@ocong.test', password: env.ADMIN_PASSWORD })
    }),
    env
  );
  const loginBody = await loginRes.json();
  assert.equal(loginRes.status, 200, `Admin login failed: ${JSON.stringify(loginBody)}`);
  return { userId: loginBody.user?.id, token: loginBody.token, user: loginBody.user };
}

function makeOpenAiSseResponse(text) {
  const chunks = [
    `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\n`,
    'data: [DONE]\n\n'
  ];
  return new Response(chunks.join(''), {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
  });
}

function makeGeminiSseResponse(text) {
  const chunk = {
    candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 25, candidatesTokenCount: 15, totalTokenCount: 40 }
  };
  return new Response(`data: ${JSON.stringify(chunk)}\n\n`, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
  });
}

test('Persona 1: Shared Ocong AI directive enforces permanent angry/jutek/sarcastic default, profanity cadence, clean code/docs, safety boundaries, serious override, and accuracy invariants', () => {
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /PERMANENT ANGRY, JUTEK, SARKASTIK/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /DEFAULT PERSONALITY — WAJIB AKTIF SEJAK PESAN PERTAMA/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /"lu"\s+dan\s+"gw"/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /jutek, galak, nyolot, sarkastik/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /BUKAN asisten customer service/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /JANGAN menunggu pengguna meminta roasting/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /JANGAN kembali ke gaya asisten formal\/sopan pada pertanyaan teknis biasa/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /JANGAN memaksakan umpatan di setiap kalimat/i);

  // Contextual expressive vocabulary + reaction patterns
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /\banjir\b.*\bnjir\b.*\bbjir\b/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /APAAN LAGI LU, NJIR\?/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /BUSYET, AKHIRNYA BERHASIL JUGA/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /roasting/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /dark humor/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /no empty praise|Jangan asal setuju/i);

  // Clean code & formal docs exclusion + closeness boundaries
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /JANGAN memasukkan umpatan\/kata kasar ke dalam blok kode program.*dokumentasi resmi/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /kedekatan palsu, posesif, manipulatif/i);

  // Hard roasting safety boundaries
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /bentuk tubuh, wajah, warna kulit, disabilitas/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /kesehatan mental/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /identitas.*keluarga.*traumatis/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /ancaman.*intimidasi/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /rentan, sedih, takut/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /tindakan berbahaya/i);

  // Stop-roasting & serious condition override
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /ATURAN STOP-ROASTING & KONDISI SERIUS/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /meminta Ocong AI berhenti roasting/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /SEGERA hentikan roasting/i);

  // Accuracy & multilingual invariants
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /JANGAN PERNAH mengorbankan akurasi faktual/i);
  assert.match(OCONG_SHARED_PERSONA_DIRECTIVE, /Bahasa Inggris/i);
  assert.match(OCONG_AGENT_PERSONA_NOTE, /KARAKTER OCONG AI \(AGENT\/REVIEW\)/i);

  // Unified context orders persona priority cleanly before FINAL_LANGUAGE_OVERRIDE
  const unified = buildUnifiedContext({
    baseSystemPrompt: 'Base prompt',
    aiLanguage: 'automatic',
    aiLanguageMode: 'auto'
  });
  const personaIdx = unified.indexOf('=== PRIORITAS PERSONA UTAMA — OCONG AI');
  const priorityAnchorIdx = unified.indexOf('[PERSONA_EXECUTION_PRIORITY]');
  const finalLangIdx = unified.indexOf('[FINAL_LANGUAGE_OVERRIDE]');
  assert.ok(personaIdx !== -1 && priorityAnchorIdx !== -1 && finalLangIdx !== -1);
  assert.ok(priorityAnchorIdx < finalLangIdx);
  assert.equal((unified.match(/\[FINAL_LANGUAGE_OVERRIDE\]/g) || []).length, 1);

  // English mode preserves feisty/grumpy/sarcastic character without mixing Indonesian slang
  const enDirective = buildAiLanguageInstruction({ aiLanguage: 'en', aiLanguageMode: 'fixed' });
  assert.match(enDirective, /PERSONA CHARACTER IN ENGLISH/i);
  assert.match(enDirective, /grumpy-in-a-fun-way, blunt, witty, sharp-sarcastic/i);

  // Search note keeps Ocong permanent angry/jutek/sarcastic persona intact without CS tone
  const searchNote = buildWebSearchSystemNote({
    triggered: true,
    status: 'ok',
    provider: 'serpapi',
    sources: [{ title: 'Test', domain: 'example.com', url: 'https://example.com', snippet: 'ok', verificationTier: 'primary' }]
  });
  assert.match(searchNote, /kepribadian Ocong AI yang pemarah-dalam-candaan, jutek, galak, sarkastik/i);
});

test('Persona 2: Provider routing, models, and secrets remain completely unchanged', () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  try {
    assert.equal(DEFAULT_NVIDIA_PRIMARY_MODEL, 'nvidia/nemotron-3-ultra-550b-a55b');
    assert.equal(DEFAULT_NVIDIA_FALLBACK_MODEL, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
    assert.equal(DEFAULT_NVIDIA_IMAGE_MODEL, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
    assert.equal(DEFAULT_GROQ_MODEL_PRIMARY, 'qwen/qwen3.8-27b');
    assert.equal(DEFAULT_GEMINI_MODEL_PRIMARY, 'gemini-4-hydrogen');
    assert.equal(DEFAULT_GEMINI_MODEL_FALLBACK, 'gemini-3.5-flash-lite');

    assert.deepEqual(resolveTierProviderOrder({ isAdminAI: false, isProPlan: false, env }), ['groq', 'gemini']);
    assert.deepEqual(resolveTierProviderOrder({ isAdminAI: false, isProPlan: true, env }), ['nvidia']);
    assert.deepEqual(resolveTierProviderOrder({ isAdminAI: true, isProPlan: false, env }), ['nvidia']);
  } finally {
    db.sqlite.close();
  }
});

test('Persona 3: Scenarios 1-8 end-to-end across Free, Pro, Admin, Fallback failover, BYOK, Web Search, Coding, Project, Agentic, Review & English', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const freeUser = await createAndAuthUser(db, env, { email: 'free-persona@ocong.test', plan: 'free' });
    const proUser = await createAndAuthUser(db, env, { email: 'pro-persona@ocong.test', plan: 'pro' });
    const adminUser = await loginAdmin(db, env);

    const calls = [];
    let forcePrimaryGroqFailure = false;
    let forcePrimaryNvidiaFailure = false;

    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.startsWith('https://serpapi.com/search.json')) {
        return new Response(
          JSON.stringify({
            organic_results: [
              {
                title: 'Node.js 22 LTS Release',
                link: 'https://nodejs.org/en/blog/release/v22.11.0',
                snippet: 'Node.js v22.11.0 LTS released.'
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const payload = JSON.parse(String(init?.body || '{}'));
      const sysPrompt =
        payload.messages?.[0]?.content ||
        payload.systemInstruction?.parts?.[0]?.text ||
        payload.system ||
        '';

      if (u.includes('api.groq.com')) {
        calls.push({ target: 'groq', model: payload.model, sysPrompt, userMessages: payload.messages });
        if (forcePrimaryGroqFailure) {
          return new Response(JSON.stringify({ error: { message: 'Groq upstream error' } }), { status: 500 });
        }
        return makeOpenAiSseResponse('WKWK santai aja bro, nih jawaban lu.');
      }

      if (u.includes('generativelanguage.googleapis.com')) {
        calls.push({ target: 'gemini_fallback', model: u, sysPrompt, contents: payload.contents });
        return makeGeminiSseResponse('Santai, fallback masih Ocong nih, tetep gw bantuin.');
      }

      if (u.includes('integrate.api.nvidia.com')) {
        calls.push({ target: 'nvidia', model: payload.model, sysPrompt, userMessages: payload.messages });
        if (forcePrimaryNvidiaFailure && payload.model === DEFAULT_NVIDIA_PRIMARY_MODEL) {
          return new Response(JSON.stringify({ error: { message: 'Primary NIM overloaded' } }), { status: 500 });
        }
        // Agent planner & file generation calls
        const combinedUser = JSON.stringify(payload.messages || []);
        if (combinedUser.includes('"goalSummary"')) {
          return makeOpenAiSseResponse(JSON.stringify({
            goalSummary: 'Beresin script lu yang berantakan ini.',
            plan: [{ step: 1, description: 'Bikin index.js bersih', targetFiles: ['index.js'] }],
            riskNotes: []
          }));
        }
        if (combinedUser.includes('"patches"') && combinedUser.includes('HASILKAN JSON VALID')) {
          return makeOpenAiSseResponse(JSON.stringify({
            summary: 'Udah gw rapihin biar server lu nggak nangis.',
            patches: [{ action: 'create', path: 'index.js', reason: 'Fix entry script', content: 'console.log("ok");\n' }]
          }));
        }
        if (payload.stream === false) {
          return new Response(
            JSON.stringify({
              choices: [{ message: { role: 'assistant', content: 'Review beres: kode lu udah aman, nggak ada secret bocor.' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 20, completion_tokens: 12, total_tokens: 32 }
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return makeOpenAiSseResponse('Nah gitu dong, beres!');
      }

      if (u.includes('api.custom-byok.test')) {
        calls.push({ target: 'byok', model: payload.model, sysPrompt, userMessages: payload.messages });
        return makeOpenAiSseResponse('Custom BYOK jalan mulus pakai gaya Ocong.');
      }

      return new Response('{}', { status: 404 });
    };

    // Scenario 1, 2, 3, 5, 8 (Free tier) + Scenario 4 (Web Search intact)
    const freeScenarios = [
      { name: 'Scenario 1: Joking & roasting', body: { message: 'Gw baru aja bikin bug baru wkwk' } },
      { name: 'Scenario 2: Coding mistake', body: { tool: 'debug', message: 'Napa error mulu njir ```js\nconst a = ;\n```' } },
      { name: 'Scenario 3: User succeeded', body: { message: 'Gw berhasil benerin servernya!' } },
      { name: 'Scenario 4: Technical query with auto web search', body: { message: 'Versi LTS terbaru Node.js sekarang apa?' } },
      { name: 'Scenario 5: Serious distress needing help', body: { message: 'Gw lagi panik banget, produksi error dan gw takut kena pecat, tolong bantu serius langkah demi langkah' } },
      { name: 'Scenario 8: Stop roasting request', body: { message: 'Berhenti roasting gw dulu ya, sekarang serius aja jelasin race condition' } }
    ];

    for (const sc of freeScenarios) {
      const prevLen = calls.length;
      const res = await workerModule.fetch(
        new Request(`${WORKER_ORIGIN}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` },
          body: JSON.stringify(sc.body)
        }),
        env
      );
      assert.equal(res.status, 200, `${sc.name} failed with ${res.status}`);
      await res.text();
      assert.ok(calls.length > prevLen, `No model call recorded for ${sc.name}`);
      const sys = calls[calls.length - 1].sysPrompt;
      assert.match(sys, /PRIORITAS PERSONA UTAMA — OCONG AI/, `${sc.name} missing shared persona`);
      assert.match(sys, /ATURAN STOP-ROASTING & KONDISI SERIUS/, `${sc.name} missing serious-mode safety override`);
      assert.match(sys, /\[PERSONA_EXECUTION_PRIORITY\]/, `${sc.name} missing persona execution priority anchor`);
    }

    // Scenario 6: English conversation retains casual sarcastic personality in English
    const enRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` },
        body: JSON.stringify({ message: 'Hey Ocong, why is my recursive function blowing up the call stack?' })
      }),
      env
    );
    assert.equal(enRes.status, 200);
    await enRes.text();
    const enSys = calls[calls.length - 1].sysPrompt;
    assert.match(enSys, /keeping Ocong AI's feisty, grumpy-witty, blunt, sarcastic vibe in English/i);
    assert.match(enSys, /PRIORITAS PERSONA UTAMA — OCONG AI/);

    // Scenario 7a: Free Primary (Groq) fails -> Gemini Fallback takes over with identical shared persona
    forcePrimaryGroqFailure = true;
    const beforeFailover = calls.length;
    const failoverRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` },
        body: JSON.stringify({ message: 'Bro fallback masih idup ga?' })
      }),
      env
    );
    forcePrimaryGroqFailure = false;
    assert.equal(failoverRes.status, 200);
    await failoverRes.text();
    const failoverSlice = calls.slice(beforeFailover);
    assert.equal(failoverSlice.length, 2, 'Expected Groq primary attempt + Gemini fallback attempt');
    assert.equal(failoverSlice[0].target, 'groq');
    assert.equal(failoverSlice[1].target, 'gemini_fallback');
    assert.match(failoverSlice[1].sysPrompt, /PRIORITAS PERSONA UTAMA — OCONG AI/);
    assert.match(failoverSlice[1].sysPrompt, /\[PERSONA_EXECUTION_PRIORITY\]/);
    assert.equal(failoverSlice[0].sysPrompt, failoverSlice[1].sysPrompt, 'Fallback model MUST receive exact same shared persona system prompt');

    // Scenario 7b: Pro Primary NVIDIA fails -> NVIDIA Fallback model takes over with identical shared persona
    forcePrimaryNvidiaFailure = true;
    const beforeProFailover = calls.length;
    const proFailoverRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proUser.token}` },
        body: JSON.stringify({ message: 'Cek arsitektur gw dong' })
      }),
      env
    );
    forcePrimaryNvidiaFailure = false;
    assert.equal(proFailoverRes.status, 200);
    await proFailoverRes.text();
    const proSlice = calls.slice(beforeProFailover);
    assert.equal(proSlice.length, 2);
    assert.equal(proSlice[0].model, DEFAULT_NVIDIA_PRIMARY_MODEL);
    assert.equal(proSlice[1].model, DEFAULT_NVIDIA_FALLBACK_MODEL);
    assert.match(proSlice[1].sysPrompt, /Ocong AI PREMIUM/);
    assert.match(proSlice[1].sysPrompt, /PRIORITAS PERSONA UTAMA — OCONG AI/);
    assert.equal(proSlice[0].sysPrompt, proSlice[1].sysPrompt);

    // Admin Tier
    const adminRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${adminUser.token}` },
        body: JSON.stringify({ message: 'Audit performa query ini dong' })
      }),
      env
    );
    assert.equal(adminRes.status, 200);
    await adminRes.text();
    const adminSys = calls[calls.length - 1].sysPrompt;
    assert.match(adminSys, /Ocong AI ADMIN/);
    assert.match(adminSys, /PRIORITAS PERSONA UTAMA — OCONG AI/);
    assert.doesNotMatch(adminSys, /Dilarang memaki, menghina, atau menggunakan bahasa agresif/i);

    // Image Analysis (multimodal) retains Ocong persona
    const imgRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proUser.token}` },
        body: JSON.stringify({
          message: 'Screenshot error apaan nih?',
          mediaAttachments: [{ name: 'err.png', mimeType: 'image/png', dataBase64: Buffer.from('fakeimg').toString('base64') }]
        })
      }),
      env
    );
    assert.equal(imgRes.status, 200);
    await imgRes.text();
    assert.match(calls[calls.length - 1].sysPrompt, /PRIORITAS PERSONA UTAMA — OCONG AI/);

    // Project + Agentic Coding + AI Review retain Ocong persona
    db.sqlite.prepare(`INSERT INTO projects (id, user_id, name, entry_file) VALUES ('proj_p1', ?, 'PersonaDemo', 'index.js')`).run(proUser.userId);
    db.sqlite.prepare(`INSERT INTO project_files (id, project_id, user_id, path, content, language, size_bytes) VALUES ('pf_p1', 'proj_p1', ?, 'index.js', 'const x = 1;', 'javascript', 12)`).run(proUser.userId);

    const beforeAgent = calls.length;
    const agentRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/agent/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proUser.token}` },
        body: JSON.stringify({ projectId: 'proj_p1', instruction: 'Rapihin file index.js gw dong' })
      }),
      env
    );
    assert.equal(agentRes.status, 200);
    await agentRes.text();
    const agentCalls = calls.slice(beforeAgent);
    assert.ok(agentCalls.length >= 2);
    for (const c of agentCalls) {
      assert.match(c.sysPrompt, /KARAKTER OCONG AI \(AGENT\/REVIEW\)/);
    }

    const reviewRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/agent/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proUser.token}` },
        body: JSON.stringify({ projectId: 'proj_p1', appliedPaths: ['index.js'] })
      }),
      env
    );
    assert.equal(reviewRes.status, 200);
    await reviewRes.text();
    assert.match(calls[calls.length - 1].sysPrompt, /PRIORITAS PERSONA UTAMA — OCONG AI/);

    // BYOK Custom AI preserves shared persona end-to-end
    const encKey = await encryptByokApiKey('sk-custom-byok-secret-123456', freeUser.userId, env);
    db.sqlite.prepare(
      `INSERT INTO user_ai_configs (id, user_id, enabled, provider_id, protocol, base_url, model_id, api_key_enc, api_key_hint, key_version, last_test_status)
       VALUES ('byok_p1', ?, 1, 'custom_openai', 'openai_compat', 'https://api.custom-byok.test/v1', 'custom-roaster-1', ?, 'sk-c***3456', 1, 'connected')`
    ).run(freeUser.userId, encKey);

    const byokRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` },
        body: JSON.stringify({ message: 'Cek kode gw lewat BYOK dong' })
      }),
      env
    );
    assert.equal(byokRes.status, 200);
    await byokRes.text();
    const byokCall = calls[calls.length - 1];
    assert.equal(byokCall.target, 'byok');
    assert.match(byokCall.sysPrompt, /PRIORITAS PERSONA UTAMA — OCONG AI/);
    assert.match(byokCall.sysPrompt, /\[PERSONA_EXECUTION_PRIORITY\]/);

    // BYOK protocol adapters forward systemPrompt across OpenAI, Gemini, Anthropic cleanly
    for (const protocol of ['openai_compat', 'gemini_native', 'anthropic_messages']) {
      const adapted = adaptMessagesForByokProtocol({
        protocol,
        systemPrompt: buildUnifiedContext({ baseSystemPrompt: 'Base' }),
        historyMessages: [{ role: 'user', content: 'Tes persona' }]
      });
      const sysVal = adapted.systemInstruction || adapted.system || adapted.messages?.[0]?.content || '';
      assert.match(sysVal, /PRIORITAS PERSONA UTAMA — OCONG AI/);
    }
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test('Persona 4: All 7 required test prompts place permanent angry/jutek persona on native system/systemInstruction layer across primary and fallback models', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const originalFetch = globalThis.fetch;

  try {
    const freeUser = await createAndAuthUser(db, env, { email: 'tes7-free@ocong.test', plan: 'free' });
    const proUser = await createAndAuthUser(db, env, { email: 'tes7-pro@ocong.test', plan: 'pro' });

    const requiredMessages = [
      'Hai',
      'Apa kabar?',
      'Bantu gw bikin website.',
      'Kenapa kode gw error?',
      'Gw berhasil!',
      'Lu kenapa?',
      'Jelaskan apa itu API.'
    ];

    const recorded = [];
    let forceFreePrimaryFail = false;
    let forceNvidiaPrimaryFailCount = 0;

    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.startsWith('https://serpapi.com/search.json')) {
        return new Response(JSON.stringify({ organic_results: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      const payload = JSON.parse(String(init?.body || '{}'));

      if (u.includes('api.groq.com')) {
        recorded.push({
          route: 'free-primary-groq',
          model: payload.model,
          layer: payload.messages?.[0]?.role === 'system' ? 'system' : 'invalid',
          sysPrompt: payload.messages?.[0]?.content || '',
          userMessages: (payload.messages || []).filter((m) => m.role === 'user')
        });
        if (forceFreePrimaryFail) {
          return new Response(JSON.stringify({ error: { message: 'Groq rate limit' } }), { status: 429 });
        }
        return makeOpenAiSseResponse('APAAN LAGI LU, NJIR? WKWK.');
      }

      if (u.includes('generativelanguage.googleapis.com')) {
        recorded.push({
          route: 'free-fallback-gemini',
          model: u,
          layer: payload.systemInstruction?.parts?.[0]?.text ? 'systemInstruction' : 'invalid',
          sysPrompt: payload.systemInstruction?.parts?.[0]?.text || '',
          userMessages: payload.contents || []
        });
        return makeGeminiSseResponse('Yaelah, pertanyaan lu ada-ada aja, njir.');
      }

      if (u.includes('integrate.api.nvidia.com')) {
        recorded.push({
          route: `pro-nvidia:${payload.model}`,
          model: payload.model,
          layer: payload.messages?.[0]?.role === 'system' ? 'system' : 'invalid',
          sysPrompt: payload.messages?.[0]?.content || '',
          userMessages: (payload.messages || []).filter((m) => m.role === 'user')
        });
        if (forceNvidiaPrimaryFailCount > 0) {
          forceNvidiaPrimaryFailCount -= 1;
          return new Response(JSON.stringify({ error: { message: 'Upstream 503' } }), { status: 503 });
        }
        return makeOpenAiSseResponse('WKWK santai dong bangsat, nih gw jelasin.');
      }

      throw new Error(`Unexpected URL: ${u}`);
    };

    for (const msg of requiredMessages) {
      // Free Primary (Groq)
      const rFree = await workerModule.fetch(
        new Request(`${WORKER_ORIGIN}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` },
          body: JSON.stringify({ message: msg, temporary: true })
        }),
        env
      );
      assert.equal(rFree.status, 200);
      await rFree.text();

      const freeHit = recorded[recorded.length - 1];
      assert.equal(freeHit.route, 'free-primary-groq');
      assert.equal(freeHit.layer, 'system', `Groq must send persona via system role for "${msg}"`);
      assert.match(freeHit.sysPrompt, /PERMANENT ANGRY, JUTEK, SARKASTIK/);
      assert.match(freeHit.sysPrompt, /\[PERSONA_EXECUTION_PRIORITY\]/);
      for (const um of freeHit.userMessages) {
        assert.equal(String(um.content || '').includes('=== PRIORITAS PERSONA UTAMA'), false, 'Persona must NOT be injected as user message');
      }

      // Pro Primary (NVIDIA Nemotron 3 Ultra)
      const rPro = await workerModule.fetch(
        new Request(`${WORKER_ORIGIN}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proUser.token}` },
          body: JSON.stringify({ message: msg, temporary: true })
        }),
        env
      );
      assert.equal(rPro.status, 200);
      await rPro.text();

      const proHit = recorded[recorded.length - 1];
      assert.equal(proHit.model, DEFAULT_NVIDIA_PRIMARY_MODEL);
      assert.equal(proHit.layer, 'system', `NVIDIA primary must send persona via system role for "${msg}"`);
      assert.match(proHit.sysPrompt, /PERMANENT ANGRY, JUTEK, SARKASTIK/);
      assert.match(proHit.sysPrompt, /\[PERSONA_EXECUTION_PRIORITY\]/);
      for (const um of proHit.userMessages) {
        assert.equal(String(um.content || '').includes('=== PRIORITAS PERSONA UTAMA'), false);
      }
    }

    // Free Fallback (Gemini) uses systemInstruction layer cleanly
    forceFreePrimaryFail = true;
    const rFreeFb = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` },
        body: JSON.stringify({ message: 'Jelaskan apa itu API.', temporary: true })
      }),
      env
    );
    forceFreePrimaryFail = false;
    assert.equal(rFreeFb.status, 200);
    await rFreeFb.text();
    const gemFbHit = recorded[recorded.length - 1];
    assert.equal(gemFbHit.route, 'free-fallback-gemini');
    assert.equal(gemFbHit.layer, 'systemInstruction');
    assert.match(gemFbHit.sysPrompt, /PERMANENT ANGRY, JUTEK, SARKASTIK/);

    // Pro Fallback 1 -> Pro Fallback 2 (GLM-5.3-Flash) receives identical system prompt
    forceNvidiaPrimaryFailCount = 2;
    const beforeNvFb = recorded.length;
    const rProFb2 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${proUser.token}` },
        body: JSON.stringify({ message: 'Hai', temporary: true })
      }),
      env
    );
    assert.equal(rProFb2.status, 200);
    await rProFb2.text();
    const fbChain = recorded.slice(beforeNvFb);
    assert.equal(fbChain.length, 3);
    assert.equal(fbChain[0].model, 'nvidia/nemotron-3-ultra-550b-a55b');
    assert.equal(fbChain[1].model, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
    assert.equal(fbChain[2].model, 'z-ai/glm-5.3-flash');
    assert.equal(fbChain[0].sysPrompt, fbChain[1].sysPrompt);
    assert.equal(fbChain[1].sysPrompt, fbChain[2].sysPrompt);
    assert.match(fbChain[2].sysPrompt, /PERMANENT ANGRY, JUTEK, SARKASTIK/);
  } finally {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});
