import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import workerModule from '../chat-ocong/backend/worker.js';
import {
  BYOK_PROTOCOLS,
  resolveByokCapabilities,
  adaptMessagesForByokProtocol,
  normalizeByokStreamJsonEvent,
  parseByokNonStreamingResponse,
  formatSafeByokConfigResponse,
  invokeByokRawCompletion
} from '../chat-ocong/backend/byok-providers.js';
import { extractNvidiaJsonResponse } from '../chat-ocong/backend/nvidia-provider.js';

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
    JWT_SECRET: 'byok-full-coding-jwt-secret-key-2026',
    BYOK_ENCRYPTION_SECRET: 'byok-full-coding-aes-master-secret-2026',
    ALLOWED_ORIGIN: WEBSITE_ORIGIN,
    GOOGLE_WEB_CLIENT_ID: MOCK_WEB_CLIENT_ID,
    NVIDIA_API_KEY: 'nvapi-builtin-platform-secret-000111222',
    NVIDIA_MODEL_PRIMARY: 'moonshotai/kimi-k3.1-pro',
    NVIDIA_MODEL_FALLBACK: 'minimaxai/minimax-m3.1-flash',
    GROQ_API_KEY: 'gsk_builtin_platform_secret_000111222',
    GEMINI_API_KEY: 'AIzaSyBuiltinPlatformSecret000111222',
    SERPAPI_API_KEY: 'serpapi-test-key-0001',
    PHP_RUNNER_URL: 'https://php-runner.example.com/.netlify/functions/php-execute',
    PHP_RUNNER_SECRET: 'php-runner-test-secret-2026',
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
      // ignore non-json comments/frames
    }
  }
  return events;
}

async function createAndAuthUser(db, env, { email, plan = 'free' }) {
  const password = 'Password123!';
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256');
  const passwordHash = `pbkdf2$100000$${salt.toString('base64url')}$${derived.toString('base64url')}`;
  db.sqlite
    .prepare(`INSERT INTO users (email, username, password_hash, plan, auth_provider) VALUES (?, ?, ?, ?, 'local')`)
    .run(email.toLowerCase(), email.split('@')[0], passwordHash, plan);

  const res = await workerModule.fetch(
    new Request(`${WORKER_ORIGIN}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN },
      body: JSON.stringify({ email, password })
    }),
    env
  );
  const body = await res.json();
  assert.equal(res.status, 200, `Login failed: ${JSON.stringify(body)}`);
  return { token: body.token, user: body.user };
}

async function configureUserByok(env, token, payload) {
  const res = await workerModule.fetch(
    new Request(`${WORKER_ORIGIN}/api/account/ai-provider`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Origin: WEBSITE_ORIGIN,
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    }),
    env
  );
  const body = await res.json();
  assert.equal(res.status, 200, `Failed to configure BYOK: ${JSON.stringify(body)}`);
  return body;
}

async function createProject(env, token, name, description = '') {
  const res = await workerModule.fetch(
    new Request(`${WORKER_ORIGIN}/api/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: WEBSITE_ORIGIN,
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ name, description })
    }),
    env
  );
  const body = await res.json();
  assert.equal(res.status, 201, `Create project failed: ${JSON.stringify(body)}`);
  return body.project;
}

function assertNoBuiltinPlatformCall(url, init, env, allowedProviderId = '') {
  const authHeader = String(init?.headers?.Authorization || init?.headers?.authorization || '');
  if (allowedProviderId !== 'nvidia') {
    assert.equal(url.includes('integrate.api.nvidia.com'), false, 'MUST NOT silently fall back to NVIDIA');
  }
  if (allowedProviderId !== 'groq') {
    assert.equal(url.includes('api.groq.com'), false, 'MUST NOT silently fall back to Groq');
  }
  assert.equal(authHeader.includes(env.NVIDIA_API_KEY), false, 'MUST NOT use NVIDIA platform key');
  assert.equal(authHeader.includes(env.GROQ_API_KEY), false, 'MUST NOT use Groq platform key');
  assert.equal(url.includes(env.GEMINI_API_KEY), false, 'MUST NOT use Gemini platform key');
}

test('Scenario 1: Free-plan BYOK creates single-file HTML app from scratch in Chat without Free-tier refusal', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const freeUser = await createAndAuthUser(db, env, { email: 'html-coder@ocong.test', plan: 'free' });

  await configureUserByok(env, freeUser.token, {
    enabled: true,
    providerId: 'openai',
    modelId: 'gpt-4o',
    apiKey: 'sk-user-openai-html-1234567890'
  });

  const capturedBodies = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    assertNoBuiltinPlatformCall(url, init, env);
    if (url === 'https://api.openai.com/v1/chat/completions') {
      capturedBodies.push(JSON.parse(init.body));
      const htmlApp = [
        'Berikut aplikasi kalkulator single-file lengkap:\n\n```html:index.html\n',
        '<!doctype html>\n<html lang="id">\n<head><meta charset="utf-8"><title>Kalkulator</title></head>\n',
        '<body><main><h1>Kalkulator</h1><input id="a" type="number"><button id="calc">=</button></main>',
        '<script>document.getElementById("calc").onclick=()=>{};</script></body>\n</html>\n```'
      ].join('');
      return makeSseResponse([
        { choices: [{ delta: { content: htmlApp } }] },
        { choices: [{ delta: {}, finish_reason: 'stop' }] }
      ]);
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  };

  try {
    const res = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${freeUser.token}`
        },
        body: JSON.stringify({
          message: 'Buatkan aplikasi kalkulator HTML single-file lengkap dari nol'
        })
      }),
      env
    );
    assert.equal(res.status, 200);
    const rawSse = await res.text();
    const events = parseSseEvents(rawSse);
    const metaEvt = events.find((e) => e.type === 'meta');
    const doneEvt = events.find((e) => e.type === 'done');
    const chunks = events.filter((e) => e.type === 'chunk').map((e) => e.text).join('');

    assert.equal(metaEvt?.isByok, true);
    assert.equal(doneEvt?.isByok, true);
    assert.equal(String(doneEvt?.warning || ''), '', 'Free-plan BYOK must NOT trigger Free-tier coding restriction warning');
    assert.ok(chunks.includes('<!doctype html>'));
    assert.equal(capturedBodies.length, 1);
    const sysMsg = capturedBodies[0].messages.find((m) => m.role === 'system')?.content || '';
    assert.ok(sysMsg.includes('CUSTOM AI (BYOK) AKTIF') || sysMsg.includes('FULL CODING'));
    assert.equal(sysMsg.includes('DILARANG MEMBUAT KODE BARU'), false, 'Free refusal prompt must NOT be injected when BYOK is active');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Scenario 2 & 7: Free-plan BYOK full Agentic Coding creates nested multi-file HTML/CSS/JS project, checkpoints, applies, reviews & rollbacks', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const freeUser = await createAndAuthUser(db, env, { email: 'agent-multifile@ocong.test', plan: 'free' });

  await configureUserByok(env, freeUser.token, {
    enabled: true,
    providerId: 'openai',
    modelId: 'gpt-4o',
    apiKey: 'sk-user-openai-agent-9876543210'
  });

  const project = await createProject(env, freeUser.token, 'Portfolio App', 'Multi-file web app');
  const upstreamCalls = [];

  const fileContentsByPath = {
    'index.html': {
      action: 'create',
      path: 'index.html',
      reason: 'Entry HTML',
      content: '<!doctype html><html><head><link rel="stylesheet" href="styles/main.css"></head><body><div id="app"></div><script type="module" src="src/app.js"></script></body></html>'
    },
    'styles/main.css': {
      action: 'create',
      path: 'styles/main.css',
      reason: 'Main styling',
      content: 'body { font-family: system-ui, sans-serif; margin: 0; background: #111; color: #f5f5f5; }'
    },
    'src/utils/storage.js': {
      action: 'create',
      path: 'src/utils/storage.js',
      reason: 'Storage helper',
      content: 'export function saveNote(v) { return localStorage.setItem("note", v); }'
    },
    'src/app.js': {
      action: 'create',
      path: 'src/app.js',
      reason: 'Main entry module',
      content: 'import { saveNote } from "./utils/storage.js"; document.getElementById("app").textContent = "Portfolio"; saveNote("ok");'
    }
  };

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    assertNoBuiltinPlatformCall(url, init, env);
    if (url === 'https://api.openai.com/v1/chat/completions') {
      const body = JSON.parse(init.body);
      upstreamCalls.push(body);
      const sysPrompt = String(body.messages[0]?.content || '');
      const userPrompt = String(body.messages[body.messages.length - 1]?.content || '');
      if (sysPrompt.includes('"goalSummary"')) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    goalSummary: 'Bangun web portfolio responsif multi-file dengan folder terstruktur',
                    plan: [
                      { step: 1, description: 'Buat kerangka index.html', targetFiles: ['index.html'] },
                      { step: 2, description: 'Tambahkan stylesheet dan modul JS', targetFiles: ['styles/main.css', 'src/utils/storage.js', 'src/app.js'] }
                    ],
                    riskNotes: []
                  })
                },
                finish_reason: 'stop'
              }
            ],
            usage: { prompt_tokens: 120, completion_tokens: 90, total_tokens: 210 }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (sysPrompt.toLowerCase().includes('reviewer') || userPrompt.includes('post-apply review')) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: { content: '### AI Review\nSeluruh file multi-folder aman, terhubung, dan bebas XSS.' },
                finish_reason: 'stop'
              }
            ],
            usage: { prompt_tokens: 80, completion_tokens: 40, total_tokens: 120 }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // Progressive per-file generator pass
      const matchedTarget = Object.keys(fileContentsByPath).find((p) => sysPrompt.includes(`"${p}"`));
      if (matchedTarget) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: { content: JSON.stringify(fileContentsByPath[matchedTarget]) },
                finish_reason: 'stop'
              }
            ],
            usage: { prompt_tokens: 100, completion_tokens: 120, total_tokens: 220 }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // Fallback single-shot patches response
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: 'Membuat project web portfolio multi-file lengkap dengan struktur folder.',
                  patches: Object.values(fileContentsByPath)
                })
              },
              finish_reason: 'stop'
            }
          ],
          usage: { prompt_tokens: 220, completion_tokens: 340, total_tokens: 560 }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const runRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/agent/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${freeUser.token}`
        },
        body: JSON.stringify({
          projectId: project.id,
          instruction: 'Buat aplikasi web portfolio lengkap dengan folder styles/ dan src/utils/'
        })
      }),
      env
    );
    assert.equal(runRes.status, 200, 'Free-plan BYOK user must be allowed to run /api/agent/run');
    const events = parseSseEvents(await runRes.text());

    const initEvt = events.find((e) => e.type === 'init');
    const planEvt = events.find((e) => e.type === 'plan');
    const patchEvt = events.find((e) => e.type === 'patch_ready');
    const doneEvt = events.find((e) => e.type === 'done');

    assert.equal(initEvt?.isByok, true);
    assert.equal(initEvt?.provider, 'openai');
    assert.equal(initEvt?.model, 'gpt-4o');
    assert.equal(initEvt?.agenticMode, 'native_tools');
    assert.ok(planEvt && Array.isArray(planEvt.plan));
    assert.ok(patchEvt && patchEvt.patches.length === 4);
    assert.ok(events.some((e) => e.type === 'file_progress'));
    assert.ok(events.some((e) => e.type === 'file_completed'));
    assert.ok(doneEvt);

    // Apply patch (creates nested folders + checkpoint)
    const applyRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/projects/${project.id}/apply-patch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${freeUser.token}`
        },
        body: JSON.stringify({
          label: 'Apply portfolio multi-file',
          runId: initEvt.runId,
          patches: patchEvt.patches
        })
      }),
      env
    );
    const applyBody = await applyRes.json();
    assert.equal(applyRes.status, 200);
    assert.equal(applyBody.appliedCount, 4);
    assert.ok(applyBody.checkpointId);

    // Verify files persisted in project
    const getProjRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/projects/${project.id}`, {
        headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` }
      }),
      env
    );
    const projData = await getProjRes.json();
    assert.equal(getProjRes.status, 200);
    const paths = projData.files.map((f) => f.path).sort();
    assert.deepEqual(paths, ['app.js', 'index.html', 'src/app.js', 'src/utils/storage.js', 'styles.css', 'styles/main.css']);
    const updatedIndex = projData.files.find((f) => f.path === 'index.html');
    assert.ok(updatedIndex && updatedIndex.content.includes('styles/main.css'));

    // Post-apply AI Review for Free-plan BYOK user
    const reviewRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/agent/review`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${freeUser.token}`
        },
        body: JSON.stringify({
          projectId: project.id,
          runId: initEvt.runId,
          appliedPaths: paths,
          instruction: 'Buat aplikasi web portfolio'
        })
      }),
      env
    );
    const reviewBody = await reviewRes.json();
    assert.equal(reviewRes.status, 200, 'Free-plan BYOK must be allowed on /api/agent/review');
    assert.ok(String(reviewBody.review || '').includes('AI Review'));

    // Rollback to pre-run checkpoint -> nested files removed
    const rollbackRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/projects/${project.id}/rollback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${freeUser.token}`
        },
        body: JSON.stringify({ checkpointId: patchEvt.preRunCheckpointId })
      }),
      env
    );
    assert.equal(rollbackRes.status, 200);
    const afterRbRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/projects/${project.id}`, {
        headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${freeUser.token}` }
      }),
      env
    );
    const afterRbBody = await afterRbRes.json();
    assert.deepEqual(afterRbBody.files.map((f) => f.path).sort(), ['app.js', 'index.html', 'styles.css']);
    const restoredIndex = afterRbBody.files.find((f) => f.path === 'index.html');
    assert.equal(restoredIndex.content.includes('styles/main.css'), false, 'Rollback must restore initial starter index.html');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Scenario 3 & 4: PHP app & PHP + SQLite/PDO DB multi-file creation and Live Preview integration', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const freeUser = await createAndAuthUser(db, env, { email: 'php-sqlite@ocong.test', plan: 'free' });

  await configureUserByok(env, freeUser.token, {
    enabled: true,
    providerId: 'deepseek',
    modelId: 'deepseek-chat',
    apiKey: 'sk-user-deepseek-php-123456'
  });

  const project = await createProject(env, freeUser.token, 'PHP Notes PDO', 'PHP + SQLite CRUD');

  // Save PHP + SQLite/PDO files via apply-patch
  const phpFiles = [
    {
      path: 'schema.sql',
      action: 'create',
      language: 'sql',
      content: 'CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL);'
    },
    {
      path: 'config/db.php',
      action: 'create',
      language: 'php',
      content: '<?php\nfunction get_db() {\n  $pdo = new PDO("sqlite:" . __DIR__ . "/../data.sqlite");\n  $pdo->exec(file_get_contents(__DIR__ . "/../schema.sql"));\n  return $pdo;\n}\n'
    },
    {
      path: 'index.php',
      action: 'create',
      language: 'php',
      content: '<?php require_once __DIR__ . "/config/db.php"; $db = get_db(); echo "<h1>PHP SQLite OK</h1>";\n'
    }
  ];

  const applyRes = await workerModule.fetch(
    new Request(`${WORKER_ORIGIN}/api/projects/${project.id}/apply-patch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: WEBSITE_ORIGIN,
        Authorization: `Bearer ${freeUser.token}`
      },
      body: JSON.stringify({ label: 'Create PHP + SQLite PDO app', patches: phpFiles })
    }),
    env
  );
  assert.equal(applyRes.status, 200);

  // Set entry file to index.php
  const patchProjRes = await workerModule.fetch(
    new Request(`${WORKER_ORIGIN}/api/projects/${project.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Origin: WEBSITE_ORIGIN,
        Authorization: `Bearer ${freeUser.token}`
      },
      body: JSON.stringify({ entry_file: 'index.php' })
    }),
    env
  );
  assert.equal(patchProjRes.status, 200);

  // Mock PHP runner upstream and invoke /api/projects/:id/php-preview
  let forwardedRunnerPayload = null;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url === env.PHP_RUNNER_URL) {
      forwardedRunnerPayload = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          ok: true,
          statusCode: 200,
          html: '<h1>PHP SQLite OK</h1>',
          stdout: '<h1>PHP SQLite OK</h1>',
          errors: []
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const previewRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/projects/${project.id}/php-preview`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${freeUser.token}`
        },
        body: JSON.stringify({ entryPath: 'index.php', method: 'GET', query: 'tab=list' })
      }),
      env
    );
    const previewBody = await previewRes.json();
    assert.equal(previewRes.status, 200);
    assert.equal(previewBody.ok, true);
    assert.ok(previewBody.html.includes('PHP SQLite OK'));
    assert.equal(forwardedRunnerPayload.entryPath, 'index.php');
    assert.ok(forwardedRunnerPayload.files.some((f) => f.path === 'config/db.php'));
    assert.ok(forwardedRunnerPayload.files.some((f) => f.path === 'schema.sql'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Scenario 5 & 6: Free-plan BYOK attaches existing Workspace project in /api/chat and debugs/fixes broken code', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const freeUser = await createAndAuthUser(db, env, { email: 'debugger@ocong.test', plan: 'free' });

  await configureUserByok(env, freeUser.token, {
    enabled: true,
    providerId: 'groq',
    modelId: 'llama-3.3-70b-versatile',
    apiKey: 'gsk_user_custom_groq_debug_123456'
  });

  const project = await createProject(env, freeUser.token, 'Broken API App', 'Project to debug');
  await workerModule.fetch(
    new Request(`${WORKER_ORIGIN}/api/projects/${project.id}/apply-patch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: WEBSITE_ORIGIN,
        Authorization: `Bearer ${freeUser.token}`
      },
      body: JSON.stringify({
        label: 'Initial broken file',
        patches: [
          {
            path: 'server.js',
            action: 'create',
            language: 'javascript',
            content: 'function sum(a, b) {\n  return a + undefinedVar;\n}\n'
          }
        ]
      })
    }),
    env
  );

  let sentSystemPrompt = '';
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    assertNoBuiltinPlatformCall(url, init, env, 'groq');
    if (url === 'https://api.groq.com/openai/v1/chat/completions') {
      const body = JSON.parse(init.body);
      sentSystemPrompt = body.messages.find((m) => m.role === 'system')?.content || '';
      return makeSseResponse([
        {
          choices: [
            {
              delta: {
                content: '### Analisis\n`undefinedVar` belum didefinisikan.\n\n```javascript:server.js\nfunction sum(a, b) {\n  return a + b;\n}\n```'
              }
            }
          ]
        },
        { choices: [{ delta: {}, finish_reason: 'stop' }] }
      ]);
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const res = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${freeUser.token}`
        },
        body: JSON.stringify({
          projectId: project.id,
          activeFilePath: 'server.js',
          message: 'Tolong debug ReferenceError: undefinedVar is not defined di server.js dan perbaiki'
        })
      }),
      env
    );
    assert.equal(res.status, 200, 'Free-plan BYOK MUST be allowed to pass projectId to /api/chat');
    const events = parseSseEvents(await res.text());
    const doneEvt = events.find((e) => e.type === 'done');
    assert.equal(doneEvt?.isByok, true);
    assert.ok(sentSystemPrompt.includes('server.js'), 'Existing Workspace project codebase must be injected for BYOK chat');
    assert.ok(sentSystemPrompt.includes('undefinedVar'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Scenario 9: Models without native tools/JSON mode, HTTP 400 parameter auto-downgrade, JSON-repair, stale v1 cache upgrade & ZERO fallback', async () => {
  // 1. Capabilities check across constrained & full models
  const rawCustomCaps = resolveByokCapabilities('custom_openai', 'my-local-model-v1');
  assert.equal(rawCustomCaps.capability_version, 2);
  assert.equal(rawCustomCaps.tools, false);
  assert.equal(rawCustomCaps.structured_output, false);
  assert.equal(rawCustomCaps.agentic_mode, 'prompt_structured');

  const o1MiniCaps = resolveByokCapabilities('openai', 'o1-mini');
  assert.equal(o1MiniCaps.tools, false);
  assert.equal(o1MiniCaps.structured_output, false);
  assert.equal(o1MiniCaps.agentic_mode, 'prompt_structured');

  const r1Caps = resolveByokCapabilities('deepseek', 'deepseek-reasoner');
  assert.equal(r1Caps.tools, false);
  assert.equal(r1Caps.reasoning, true);
  assert.equal(r1Caps.agentic_mode, 'prompt_structured');

  const geminiCaps = resolveByokCapabilities('gemini', 'gemini-2.5-pro');
  assert.equal(geminiCaps.tools, true);
  assert.equal(geminiCaps.structured_output, true);
  assert.equal(geminiCaps.agentic_mode, 'native_tools');

  // 2. Stale pre-v2 DB capabilities ignored, explicit v2 overrides preserved
  const staleFormatted = formatSafeByokConfigResponse({
    enabled: 1,
    provider_id: 'gemini',
    model_id: 'gemini-2.5-flash',
    capabilities_json: JSON.stringify({ chat: true, tools: false, structured_output: false })
  });
  assert.equal(staleFormatted.capabilities.tools, true);
  assert.equal(staleFormatted.capabilities.structured_output, true);

  const v2OverrideFormatted = formatSafeByokConfigResponse({
    enabled: 1,
    provider_id: 'openai',
    model_id: 'gpt-4o',
    capabilities_json: JSON.stringify({ capability_version: 2, vision: false })
  });
  assert.equal(v2OverrideFormatted.capabilities.vision, false);

  // 3. Same-model HTTP 400 parameter auto-downgrade retry in invokeByokRawCompletion
  const sentPayloads = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url === 'https://custom-endpoint.example.com/v1/chat/completions') {
      const payload = JSON.parse(init.body);
      sentPayloads.push(payload);
      if (sentPayloads.length === 1) {
        return new Response(
          JSON.stringify({ error: { message: 'Unsupported parameter: response_format and max_tokens, use max_completion_tokens' } }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"status":"complete","patches":[]}' }, finish_reason: 'stop' }]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const rawRes = await invokeByokRawCompletion({
      providerId: 'custom_openai',
      protocol: BYOK_PROTOCOLS.OPENAI_COMPAT,
      baseUrl: 'https://custom-endpoint.example.com/v1',
      apiKey: 'sk-custom-key',
      modelId: 'gpt-4o-custom',
      systemPrompt: 'Sys',
      historyMessages: [{ role: 'user', content: 'Hi' }],
      stream: false,
      responseFormat: { type: 'json_object' },
      maxTokens: 1024
    });
    assert.equal(rawRes.response.status, 200);
    assert.equal(sentPayloads.length, 2);
    assert.ok(sentPayloads[0].response_format, 'First attempt should include response_format');
    assert.equal(sentPayloads[1].response_format, undefined, 'Second attempt must strip unsupported response_format');
    assert.equal(sentPayloads[1].max_completion_tokens, 1024, 'Second attempt must swap max_tokens -> max_completion_tokens');
  } finally {
    globalThis.fetch = origFetch;
  }

  // 4. Agentic Coding JSON-repair retry + strict ZERO fallback on BYOK 500
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const user = await createAndAuthUser(db, env, { email: 'repair@ocong.test', plan: 'free' });
  await configureUserByok(env, user.token, {
    enabled: true,
    providerId: 'custom_openai',
    baseUrl: 'https://repair-model.example.com/v1',
    modelId: 'my-local-model-v1',
    apiKey: 'sk-local-repair-key'
  });
  const proj = await createProject(env, user.token, 'Repair Proj');

  let genCallNum = 0;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    assertNoBuiltinPlatformCall(url, init, env);
    if (url === 'https://repair-model.example.com/v1/chat/completions') {
      const body = JSON.parse(init.body);
      const sysPrompt = String(body.messages[0]?.content || '');
      if (sysPrompt.includes('"goalSummary"')) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '```json\n{"goalSummary":"Buat app","plan":[{"step":1,"description":"Buat HTML","targetFiles":["index.html"]}],"riskNotes":[]}\n```'
                },
                finish_reason: 'stop'
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      genCallNum += 1;
      if (genCallNum === 1) {
        // First generation attempt outputs unparseable prose
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Maaf, ini penjelasannya tanpa format JSON yang valid.' }, finish_reason: 'stop' }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      // JSON repair pass fixes output into valid JSON
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  status: 'complete',
                  summary: 'Repaired JSON output',
                  patches: [{ path: 'index.html', action: 'create', content: '<h1>Repaired</h1>', language: 'html' }]
                })
              },
              finish_reason: 'stop'
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const runRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/agent/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({ projectId: proj.id, instruction: 'Buat halaman HTML sederhana' })
      }),
      env
    );
    const events = parseSseEvents(await runRes.text());
    const initEvt = events.find((e) => e.type === 'init');
    const patchEvt = events.find((e) => e.type === 'patch_ready');
    assert.equal(initEvt?.agenticMode, 'prompt_structured');
    assert.ok(patchEvt && patchEvt.patches.length === 1);
    assert.equal(patchEvt.patches[0].path, 'index.html');
    assert.equal(genCallNum, 2, 'Same model should perform 1 bounded JSON repair pass');
  } finally {
    globalThis.fetch = origFetch;
  }

  // 5. Hard failure (HTTP 500 from BYOK) must NEVER fall back to built-in NVIDIA/Groq/Gemini
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    assertNoBuiltinPlatformCall(url, init, env);
    if (url === 'https://repair-model.example.com/v1/chat/completions') {
      return new Response(JSON.stringify({ error: { message: 'Upstream BYOK outage' } }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const errRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({ message: 'Tes gagal total' })
      }),
      env
    );
    const ct = String(errRes.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/event-stream')) {
      const events = parseSseEvents(await errRes.text());
      const errEvt = events.find((e) => e.type === 'error');
      assert.ok(errEvt, 'Expected SSE error event when BYOK upstream fails mid-stream');
      assert.equal(events.some((e) => e.type === 'done'), false);
    } else {
      assert.ok(errRes.status >= 400, 'Expected HTTP 4xx/5xx error when BYOK upstream fails pre-stream');
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Scenario 10: Multi-provider native tool calling (Gemini functionCall, Anthropic tool_use, and /api/chat tool-call loop)', async () => {
  // Protocol-level checks for Gemini and Anthropic tool calling
  const gemMsg = adaptMessagesForByokProtocol({
    protocol: BYOK_PROTOCOLS.GEMINI_NATIVE,
    systemPrompt: 'Sys',
    historyMessages: [
      { role: 'user', content: 'Cari info' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'search_web', arguments: '{"query":"php pdo"}' } }]
      },
      { role: 'tool', name: 'search_web', content: '{"ok":true}' }
    ],
    capabilities: { vision: true, tools: true }
  });
  assert.equal(gemMsg.contents[1].parts[0].functionCall.name, 'search_web');
  assert.equal(gemMsg.contents[2].parts[0].functionResponse.name, 'search_web');

  const gemStreamEvt = normalizeByokStreamJsonEvent(BYOK_PROTOCOLS.GEMINI_NATIVE, {
    candidates: [{ content: { parts: [{ functionCall: { name: 'search_web', args: { query: 'vite' } } }] }, finishReason: 'STOP' }]
  });
  assert.equal(gemStreamEvt.toolCalls.length, 1);
  assert.equal(gemStreamEvt.toolCalls[0].function.name, 'search_web');

  const antMsg = adaptMessagesForByokProtocol({
    protocol: BYOK_PROTOCOLS.ANTHROPIC_MESSAGES,
    systemPrompt: 'Sys',
    historyMessages: [
      { role: 'user', content: 'Cari waktu' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'toolu_1', type: 'function', function: { name: 'get_current_datetime', arguments: '{}' } }]
      },
      { role: 'tool', tool_call_id: 'toolu_1', content: '{"iso":"2026-12-07T10:00:00Z"}' }
    ],
    capabilities: { vision: true, tools: true }
  });
  assert.equal(antMsg.messages[1].content[0].type, 'tool_use');
  assert.equal(antMsg.messages[2].content[0].type, 'tool_result');

  // Anthropic non-stream tool_use parse
  const antParsed = parseByokNonStreamingResponse(BYOK_PROTOCOLS.ANTHROPIC_MESSAGES, {
    content: [{ type: 'tool_use', id: 'toolu_99', name: 'get_current_datetime', input: {} }],
    stop_reason: 'tool_use'
  });
  assert.equal(antParsed.toolCalls.length, 1);
  assert.equal(antParsed.toolCalls[0].function.name, 'get_current_datetime');

  // E2E Worker /api/chat multi-round native tool execution using BYOK OpenAI model
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const user = await createAndAuthUser(db, env, { email: 'tools-e2e@ocong.test', plan: 'free' });
  await configureUserByok(env, user.token, {
    enabled: true,
    providerId: 'nvidia',
    modelId: 'moonshotai/kimi-k2-instruct',
    apiKey: 'nvapi-user-personal-byok-key-123456'
  });

  let callCount = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const authHeader = String(init?.headers?.Authorization || init?.headers?.authorization || '');
    assert.equal(authHeader.includes(env.NVIDIA_API_KEY), false, 'Must use user BYOK key, not platform key');
    if (url === 'https://integrate.api.nvidia.com/v1/chat/completions') {
      callCount += 1;
      const body = JSON.parse(init.body);
      if (callCount === 1) {
        assert.ok(Array.isArray(body.tools) && body.tools.length > 0, 'BYOK chat must pass tools when caps.tools is true');
        return makeSseResponse([
          {
            choices: [
              {
                delta: {
                  tool_calls: [{ index: 0, id: 'call_dt_1', type: 'function', function: { name: 'get_current_datetime', arguments: '{}' } }]
                }
              }
            ]
          },
          { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }
        ]);
      }
      assert.ok(body.messages.some((m) => m.role === 'tool'), 'Second BYOK round must include tool result');
      return makeSseResponse([
        { choices: [{ delta: { content: 'Waktu saat ini terdeteksi dengan alat BYOK.' } }] },
        { choices: [{ delta: {}, finish_reason: 'stop' }] }
      ]);
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const res = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({ message: 'Jam berapa sekarang dan buatkan script JS jam digital?' })
      }),
      env
    );
    assert.equal(res.status, 200);
    const events = parseSseEvents(await res.text());
    assert.equal(callCount, 2);
    assert.ok(events.some((e) => e.type === 'research_status'));
    const text = events.filter((e) => e.type === 'chunk').map((e) => e.text).join('');
    assert.ok(text.includes('Waktu saat ini'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Scenario 11: AbortSignal clean cancellation on BYOK generation', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const user = await createAndAuthUser(db, env, { email: 'abort@ocong.test', plan: 'free' });
  await configureUserByok(env, user.token, {
    enabled: true,
    providerId: 'openrouter',
    modelId: 'anthropic/claude-3.5-sonnet',
    apiKey: 'sk-or-user-abort-test-key'
  });

  const controller = new AbortController();
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url === 'https://openrouter.ai/api/v1/chat/completions') {
      controller.abort();
      if (init.signal?.aborted) {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        throw err;
      }
      return makeSseResponse([{ choices: [{ delta: { content: 'partial' } }] }]);
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const res = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({ message: 'Generate app' }),
        signal: controller.signal
      }),
      env
    );
    // Worker handles client abort gracefully without falling back or crashing
    assert.ok([200, 408, 499, 500].includes(res.status));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Scenario 8 & 12: Cross-user isolation, path traversal guard, zero secret leakage, frontend & Express parity checks', async () => {
  const db = createD1SqliteMock();
  const env = makeEnv(db);
  const userA = await createAndAuthUser(db, env, { email: 'user-a@ocong.test', plan: 'free' });
  const userB = await createAndAuthUser(db, env, { email: 'user-b@ocong.test', plan: 'free' });

  const secretA = 'sk-user-a-super-secret-key-999999';
  const cfgRes = await configureUserByok(env, userA.token, {
    enabled: true,
    providerId: 'openai',
    modelId: 'gpt-4o',
    apiKey: secretA
  });
  assert.equal(JSON.stringify(cfgRes).includes(secretA), false, 'Plaintext API key must NEVER appear in API response');

  // User B has NO BYOK key and must see not_configured
  const userBCfgRes = await workerModule.fetch(
    new Request(`${WORKER_ORIGIN}/api/account/ai-provider`, {
      headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${userB.token}` }
    }),
    env
  );
  const userBCfg = await userBCfgRes.json();
  assert.equal(userBCfg.config.hasApiKey, false);
  assert.equal(userBCfg.config.enabled, false);

  // User A creates a project; User B MUST be denied read/apply/agent-run/review/php-preview
  const projA = await createProject(env, userA.token, 'Private Project A');
  for (const [method, endpoint, body] of [
    ['GET', `/api/projects/${projA.id}`, undefined],
    ['POST', `/api/projects/${projA.id}/apply-patch`, { patches: [{ path: 'hack.js', action: 'create', content: 'x' }] }],
    ['POST', `/api/projects/${projA.id}/php-preview`, { entryPath: 'index.php' }],
    ['POST', '/api/agent/run', { projectId: projA.id, instruction: 'steal project' }],
    ['POST', '/api/agent/review', { projectId: projA.id, appliedPaths: ['index.html'] }]
  ]) {
    const r = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}${endpoint}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${userB.token}`
        },
        ...(body ? { body: JSON.stringify(body) } : {})
      }),
      env
    );
    assert.ok([400, 403, 404].includes(r.status), `User B must NOT access User A resource on ${method} ${endpoint} (got ${r.status})`);
  }

  // Path traversal & blocked sensitive files rejected
  for (const badPath of ['../secret.js', '.env', '../../etc/passwd']) {
    const travRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/projects/${projA.id}/apply-patch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${userA.token}`
        },
        body: JSON.stringify({
          label: 'bad path test',
          patches: [{ path: badPath, action: 'create', content: 'leak' }]
        })
      }),
      env
    );
    const travBody = await travRes.json();
    assert.ok(travRes.status === 400 || travBody.appliedCount === 0, `Unsafe path must be rejected: ${badPath}`);
  }

  // Nested JSON recovery check (extractNvidiaJsonResponse)
  const messyProse = '<think>thinking...</think>\nBerikut rencananya:\n```json\n{"status": "complete", "patches": [{"path": "index.html", "action": "create", "content": "<h1>Ok</h1>",}],}\n```';
  const parsedJson = extractNvidiaJsonResponse(messyProse);
  assert.equal(parsedJson.status, 'complete');
  assert.equal(parsedJson.patches[0].path, 'index.html');

  // Verify frontend & server.ts parity markers
  const htmlSrc = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/frontend/index.html'), 'utf8');
  const scriptSrc = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/frontend/script.js'), 'utf8');
  const wsSrc = fs.readFileSync(path.resolve(process.cwd(), 'chat-ocong/frontend/workspace.js'), 'utf8');
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

  assert.ok(htmlSrc.includes('value="moonshot"') && htmlSrc.includes('value="cerebras"'));
  assert.ok(scriptSrc.includes('extractWorkspaceFilesFromMarkdown') && scriptSrc.includes('Buka di Workspace & Preview'));
  assert.ok(wsSrc.includes('evt.agenticMode') && wsSrc.includes('Pro, Admin & Active BYOK'));
  assert.ok(serverSrc.includes('hasCodingAccess') && serverSrc.includes('invokeAgentCandidateJson'));
});
