import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import workerModule from '../chat-ocong/backend/worker.js';
import {
  isValidGitHubOwner,
  isValidGitHubRepo,
  isValidGitHubBranch,
  fetchGitHubUser,
  listGitHubRepos,
  listGitHubBranches,
  pullGitHubRepoFiles,
  pushWorkspaceFilesToGitHub,
} from '../chat-ocong/backend/github-workspace.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const FRONTEND_DIR = path.join(ROOT, 'chat-ocong', 'frontend');
const BACKEND_DIR = path.join(ROOT, 'chat-ocong', 'backend');

const INDEX_HTML = fs.readFileSync(path.join(FRONTEND_DIR, 'index.html'), 'utf8');
const STYLE_CSS = fs.readFileSync(path.join(FRONTEND_DIR, 'style.css'), 'utf8');
const WORKSPACE_JS = fs.readFileSync(path.join(FRONTEND_DIR, 'workspace.js'), 'utf8');
const PLACEHOLDERS_JS = fs.readFileSync(path.join(FRONTEND_DIR, 'placeholders-i18n.js'), 'utf8');
const SCHEMA_SQL = fs.readFileSync(path.join(BACKEND_DIR, 'schema.sql'), 'utf8');
const CONTEXT_BUILDER_JS = fs.readFileSync(path.join(BACKEND_DIR, 'context-builder.js'), 'utf8');
const WORKER_JS = fs.readFileSync(path.join(BACKEND_DIR, 'worker.js'), 'utf8');
const SERVER_TS = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('Project Memory is completely removed from web while Chat Memory stays intact', () => {
  const removedMarkers = [
    'project_memory',
    'project-memory',
    'Memori Proyek',
    'Project Memory',
    'ws-memory-btn',
    'ws-memory-panel',
    'ws-memory-drawer',
    'buildProjectMemoryPrompt',
    'formatProjectMemory',
    'loadMemory',
    'saveMemory',
  ];

  for (const marker of removedMarkers) {
    assert.equal(INDEX_HTML.includes(marker), false, `index.html still contains ${marker}`);
    assert.equal(WORKSPACE_JS.includes(marker), false, `workspace.js still contains ${marker}`);
    assert.equal(STYLE_CSS.includes(marker), false, `style.css still contains ${marker}`);
    assert.equal(PLACEHOLDERS_JS.includes(marker), false, `placeholders-i18n.js still contains ${marker}`);
    assert.equal(SCHEMA_SQL.includes(marker), false, `schema.sql still contains ${marker}`);
    assert.equal(CONTEXT_BUILDER_JS.includes(marker), false, `context-builder.js still contains ${marker}`);
    assert.equal(WORKER_JS.includes(marker), false, `worker.js still contains ${marker}`);
    assert.equal(SERVER_TS.includes(marker), false, `server.ts still contains ${marker}`);
  }

  // Chat Memory (#memory-modal & /api/memory) must still exist untouched
  assert.equal(INDEX_HTML.includes('id="memory-modal"'), true);
  assert.equal(SCHEMA_SQL.includes('CREATE TABLE IF NOT EXISTS memory'), true);
  assert.equal(SERVER_TS.includes('/api/memory'), true);
  assert.equal(WORKER_JS.includes('/api/memory'), true);
  assert.equal(PLACEHOLDERS_JS.includes('memory-input'), true);
});

test('Web frontend exposes GitHub Explorer panel, buttons, and Terminal tabs', () => {
  assert.equal(INDEX_HTML.includes('data-ws-ex="github"'), true);

  const requiredHtmlIds = [
    'ws-ex-github',
    'ws-github-pat-input',
    'ws-github-connect-btn',
    'ws-github-oauth-btn',
    'ws-github-disconnect-btn',
    'ws-github-repo-filter',
    'ws-github-repo-select',
    'ws-github-branch-select',
    'ws-github-link-btn',
    'ws-github-import-new-btn',
    'ws-github-pull-btn',
    'ws-github-commit-msg',
    'ws-github-push-btn',
  ];
  for (const id of requiredHtmlIds) {
    assert.equal(INDEX_HTML.includes(`id="${id}"`), true, `Missing #${id} in index.html`);
  }

  assert.equal(WORKSPACE_JS.includes("setExplorerTab('github')"), true);
  assert.equal(WORKSPACE_JS.includes('/api/github/status'), true);
  assert.equal(WORKSPACE_JS.includes('/api/projects/${encodeURIComponent(ws.activeProject.id)}/github/pull'), true);
  assert.equal(WORKSPACE_JS.includes('/api/projects/${encodeURIComponent(ws.activeProject.id)}/github/push'), true);

  // Preserve Workspace Terminal drawer tabs
  assert.equal(INDEX_HTML.includes('id="ws-editor-bottom-drawer"'), true);
  assert.equal(INDEX_HTML.includes('data-ws-drawer="terminal"'), true);
});

test('Backend server.ts and worker.js define GitHub Workspace schema and endpoints', () => {
  assert.equal(SCHEMA_SQL.includes('CREATE TABLE IF NOT EXISTS user_github_connections'), true);
  assert.equal(SCHEMA_SQL.includes('CREATE TABLE IF NOT EXISTS project_github_links'), true);

  const requiredRoutes = [
    '/api/github/status',
    '/api/github/connect',
    '/api/github/disconnect',
    '/api/github/oauth/url',
    '/api/github/oauth/callback',
    '/api/github/repos',
    '/api/github/import-project',
  ];
  for (const route of requiredRoutes) {
    assert.equal(SERVER_TS.includes(route), true, `server.ts missing ${route}`);
    assert.equal(WORKER_JS.includes(route), true, `worker.js missing ${route}`);
  }
  assert.equal(SERVER_TS.includes('/api/projects/:id/github/pull'), true);
  assert.equal(SERVER_TS.includes('/api/projects/:id/github/push'), true);
  assert.equal(WORKER_JS.includes('/github(?:\\/(link|pull|push))?'), true);
});

test('github-workspace helpers validate owner, repo, branches, and API errors', async () => {
  assert.equal(isValidGitHubOwner('JBHPocong'), true);
  assert.equal(isValidGitHubOwner('../bad'), false);
  assert.equal(isValidGitHubRepo('chat-ocong'), true);
  assert.equal(isValidGitHubRepo('..'), false);
  assert.equal(isValidGitHubBranch('feat/workspace-sync'), true);
  assert.equal(isValidGitHubBranch('bad..branch'), false);

  await assert.rejects(
    () =>
      fetchGitHubUser('ghp_invalid', async () => jsonResponse({ message: 'Bad credentials' }, 401)),
    (err) => err?.statusCode === 401,
  );
});

test('github-workspace listGitHubRepos filters results & listGitHubBranches returns branches', async () => {
  const mockFetch = async (url) => {
    const u = String(url);
    if (u.includes('/user/repos')) {
      return jsonResponse([
        {
          id: 1,
          name: 'chat-ocong',
          full_name: 'ocong/chat-ocong',
          owner: { login: 'ocong' },
          default_branch: 'main',
          private: true,
          html_url: 'https://github.com/ocong/chat-ocong',
          description: 'AI IDE',
          updated_at: '2026-01-01T00:00:00Z',
        },
        {
          id: 2,
          name: 'notes-app',
          full_name: 'ocong/notes-app',
          owner: { login: 'ocong' },
          default_branch: 'master',
          private: false,
          html_url: 'https://github.com/ocong/notes-app',
          description: 'Notes',
          updated_at: '2026-01-02T00:00:00Z',
        },
      ]);
    }
    if (u.endsWith('/repos/ocong/chat-ocong')) {
      return jsonResponse({
        id: 1,
        name: 'chat-ocong',
        full_name: 'ocong/chat-ocong',
        owner: { login: 'ocong' },
        default_branch: 'main',
        private: true,
        html_url: 'https://github.com/ocong/chat-ocong',
      });
    }
    if (u.includes('/repos/ocong/chat-ocong/branches')) {
      return jsonResponse([
        { name: 'main', protected: true, commit: { sha: 'abc1234' } },
        { name: 'dev', protected: false, commit: { sha: 'def5678' } },
      ]);
    }
    return jsonResponse({}, 404);
  };

  const filtered = await listGitHubRepos('ghp_test', { query: 'chat' }, mockFetch);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].fullName, 'ocong/chat-ocong');

  const result = await listGitHubBranches('ghp_test', 'ocong', 'chat-ocong', mockFetch);
  assert.deepEqual(
    result.branches.map((b) => b.name),
    ['main', 'dev'],
  );
});

test('github-workspace pullGitHubRepoFiles skips binary/oversize/traversal paths and pulls text files', async () => {
  const indexContent = Buffer.from('<h1>Hello GitHub</h1>\n', 'utf8').toString('base64');
  const binaryContent = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]).toString('base64');

  const mockFetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/repos/ocong/demo')) {
      return jsonResponse({
        id: 10,
        name: 'demo',
        full_name: 'ocong/demo',
        owner: { login: 'ocong' },
        default_branch: 'main',
        private: false,
        html_url: 'https://github.com/ocong/demo',
      });
    }
    if (u.includes('/repos/ocong/demo/git/ref/heads/main')) {
      return jsonResponse({ object: { sha: 'commit_sha_1' } });
    }
    if (u.includes('/repos/ocong/demo/git/trees/commit_sha_1')) {
      return jsonResponse({
        sha: 'tree_sha_1',
        truncated: false,
        tree: [
          { path: 'index.html', type: 'blob', sha: 'blob_1', size: 22 },
          { path: 'assets/raw.txt', type: 'blob', sha: 'blob_5', size: 6 },
          { path: 'dist/huge.js', type: 'blob', sha: 'blob_3', size: 9999999 },
          { path: '../secret.txt', type: 'blob', sha: 'blob_4', size: 10 },
        ],
      });
    }
    if (u.endsWith('/git/blobs/blob_1')) {
      return jsonResponse({ encoding: 'base64', content: indexContent });
    }
    if (u.endsWith('/git/blobs/blob_5')) {
      return jsonResponse({ encoding: 'base64', content: binaryContent });
    }
    return jsonResponse({}, 404);
  };

  const pulled = await pullGitHubRepoFiles('ghp_test', { owner: 'ocong', repo: 'demo', branch: 'main' }, mockFetch);
  assert.equal(pulled.emptyRepo, false);
  assert.equal(pulled.files.length, 1);
  assert.equal(pulled.files[0].path, 'index.html');
  assert.equal(pulled.files[0].content, '<h1>Hello GitHub</h1>\n');
  assert.ok(pulled.skipped.some((s) => s.path === 'dist/huge.js'));
  assert.ok(pulled.skipped.some((s) => s.path === '../secret.txt'));
  assert.ok(pulled.skipped.some((s) => s.path === 'assets/raw.txt' && s.reason === 'binary_file'));
});

test('github-workspace pushWorkspaceFilesToGitHub commits files on existing branch', async () => {
  const calls = [];
  const mockFetch = async (url, init = {}) => {
    const u = String(url);
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, u, body });

    if (method === 'GET' && u.endsWith('/repos/ocong/demo')) {
      return jsonResponse({
        id: 10,
        name: 'demo',
        full_name: 'ocong/demo',
        owner: { login: 'ocong' },
        default_branch: 'main',
        private: false,
        html_url: 'https://github.com/ocong/demo',
      });
    }
    if (method === 'GET' && u.includes('/git/ref/heads/main')) {
      return jsonResponse({ object: { sha: 'commit_parent_1' } });
    }
    if (method === 'GET' && u.endsWith('/git/commits/commit_parent_1')) {
      return jsonResponse({ sha: 'commit_parent_1', tree: { sha: 'tree_parent_1' } });
    }
    if (method === 'POST' && u.endsWith('/git/blobs')) {
      return jsonResponse({ sha: `blob_${calls.length}` }, 201);
    }
    if (method === 'POST' && u.endsWith('/git/trees')) {
      return jsonResponse({ sha: 'new_tree_sha' }, 201);
    }
    if (method === 'POST' && u.endsWith('/git/commits')) {
      return jsonResponse({ sha: 'new_commit_sha', html_url: 'https://github.com/ocong/demo/commit/new_commit_sha' }, 201);
    }
    if (method === 'PATCH' && u.includes('/git/refs/heads/main')) {
      return jsonResponse({ object: { sha: 'new_commit_sha' } });
    }
    return jsonResponse({ message: `Unexpected ${method} ${u}` }, 404);
  };

  const pushed = await pushWorkspaceFilesToGitHub(
    'ghp_test',
    {
      owner: 'ocong',
      repo: 'demo',
      branch: 'main',
      message: 'Update from test',
      files: [
        { path: 'index.html', content: '<h1>Updated</h1>' },
        { path: 'app.js', content: 'console.log(1);' },
      ],
    },
    mockFetch,
  );

  assert.equal(pushed.branch, 'main');
  assert.equal(pushed.commitSha, 'new_commit_sha');
  assert.equal(pushed.filesPushed, 2);
  assert.equal(pushed.commitUrl, 'https://github.com/ocong/demo/commit/new_commit_sha');
});

test('Sign in with GitHub button is rendered visibly above PAT and hardened across web, backends, and Android', () => {
  const oauthBtnMatch = INDEX_HTML.match(/<button\b[^>]*id="ws-github-oauth-btn"[^>]*>/i);
  assert.ok(oauthBtnMatch, 'index.html must contain #ws-github-oauth-btn');
  assert.equal(/\bhidden\b/i.test(oauthBtnMatch[0]), false, '#ws-github-oauth-btn must NOT start with class="hidden"');

  assert.equal(INDEX_HTML.includes('Sign in with GitHub'), true);
  assert.equal(INDEX_HTML.includes('ws-github-oauth-icon'), true);
  assert.equal(INDEX_HTML.includes('id="ws-github-oauth-hint"'), true);
  assert.equal(INDEX_HTML.includes('class="ws-github-divider"'), true);
  assert.equal(INDEX_HTML.includes('Hubungkan PAT'), true);
  assert.ok(
    INDEX_HTML.indexOf('id="ws-github-oauth-btn"') < INDEX_HTML.indexOf('id="ws-github-pat-input"'),
    'Sign in with GitHub button must appear above PAT input',
  );
  assert.ok(
    INDEX_HTML.indexOf('id="ws-github-pat-input"') < INDEX_HTML.indexOf('id="ws-github-connect-btn"'),
    'PAT input must remain paired with Hubungkan PAT button',
  );

  assert.equal(STYLE_CSS.includes('.ws-github-oauth-btn'), true);
  assert.equal(STYLE_CSS.includes('.ws-github-divider'), true);
  assert.equal(STYLE_CSS.includes('.ws-github-badge'), true);

  assert.equal(WORKSPACE_JS.includes('isTrustedGitHubOAuthOrigin'), true);
  assert.equal(WORKSPACE_JS.includes("credentials: 'include'"), true);
  assert.equal(WORKSPACE_JS.includes("parsedAuthUrl.origin !== 'https://github.com'"), true);
  assert.equal(WORKSPACE_JS.includes("parsedAuthUrl.pathname !== '/login/oauth/authorize'"), true);
  assert.equal(WORKSPACE_JS.includes('stopGitHubOAuthPolling'), true);
  assert.equal(WORKSPACE_JS.includes('popup.closed'), true);
  assert.equal(WORKSPACE_JS.includes('event.source'), true);
  assert.equal(WORKSPACE_JS.includes('OAUTH_AUTH_SUCCESS'), true);
  assert.equal(WORKSPACE_JS.includes('OAUTH_AUTH_ERROR'), true);
  assert.equal(WORKSPACE_JS.includes('GITHUB_OAUTH_NOT_CONFIGURED'), true);
  assert.equal(
    /oauthBtn\.classList\.toggle\(\s*['"]hidden['"]\s*,\s*!gh\.oauthAvailable/.test(WORKSPACE_JS),
    false,
    'workspace.js must keep #ws-github-oauth-btn visible when oauthAvailable is false',
  );

  assert.equal(SCHEMA_SQL.includes('CREATE TABLE IF NOT EXISTS github_oauth_states'), true);
  assert.equal(SERVER_TS.includes("app.set('trust proxy', 1)"), true);
  assert.equal(SERVER_TS.includes('oauth_state_nonce'), true);
  assert.equal(SERVER_TS.includes('APP_URL'), true);
  assert.equal(SERVER_TS.includes('select_account'), true);
  assert.equal(SERVER_TS.includes('grant_type'), true);
  assert.equal(SERVER_TS.includes('authorization_code'), true);
  assert.equal(SERVER_TS.includes('Access-Control-Allow-Credentials'), true);
  assert.equal(SERVER_TS.includes("sameSite: 'none'"), true);
  assert.equal(SERVER_TS.includes('httpOnly: true'), true);
  assert.equal(SERVER_TS.includes('secure: true'), true);
  assert.equal(SERVER_TS.includes('OAUTH_AUTH_SUCCESS'), true);
  assert.equal(SERVER_TS.includes('OAUTH_AUTH_ERROR'), true);
  assert.equal(SERVER_TS.includes('chatocong://github-oauth-callback'), true);
  assert.equal(/\bpartitioned\b/i.test(SERVER_TS), false, 'server.ts must not set Partitioned on OAuth state cookie');
  assert.equal(/\bPartitioned\b/.test(WORKER_JS), false, 'worker.js must not set Partitioned on OAuth state cookie');

  const wranglerToml = fs.readFileSync(path.join(BACKEND_DIR, 'wrangler.toml'), 'utf8');
  assert.equal(wranglerToml.includes('GITHUB_CLIENT_ID'), true);
  assert.equal(wranglerToml.includes('GITHUB_CLIENT_SECRET'), true);
  assert.equal(wranglerToml.includes('GITHUB_REDIRECT_URI'), true);

  const envExample = fs.readFileSync(path.resolve(ROOT, '..', '.env.example'), 'utf8');
  assert.equal(envExample.includes('APP_URL='), true);
  assert.equal(envExample.includes('GITHUB_CLIENT_ID='), true);
  assert.equal(envExample.includes('GITHUB_CLIENT_SECRET='), true);

  const explorerKt = fs.readFileSync(
    path.resolve(ROOT, '..', 'apk', 'app', 'src', 'main', 'java', 'com', 'example', 'ui', 'workspace', 'WorkspaceExplorerPane.kt'),
    'utf8',
  );
  assert.equal(explorerKt.includes('explorer_github_oauth_button'), true);
  assert.equal(explorerKt.includes('Sign in with GitHub'), true);
  assert.equal(explorerKt.includes('R.drawable.ic_github_mark'), true);
  assert.equal(explorerKt.includes('explorer_github_pat_input'), true);
  assert.equal(explorerKt.includes('explorer_github_connect_button'), true);

  const manifestXml = fs.readFileSync(
    path.resolve(ROOT, '..', 'apk', 'app', 'src', 'main', 'AndroidManifest.xml'),
    'utf8',
  );
  assert.equal(manifestXml.includes('android:launchMode="singleTop"'), true);
  assert.equal(manifestXml.includes('android:scheme="chatocong"'), true);
  assert.equal(manifestXml.includes('android:host="github-oauth-callback"'), true);
});

function createGitHubWorkerD1Mock() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      username TEXT,
      password_hash TEXT NOT NULL,
      plan TEXT NOT NULL DEFAULT 'free',
      google_uid TEXT,
      avatar_url TEXT DEFAULT '',
      auth_provider TEXT NOT NULL DEFAULT 'local',
      premium_blocked INTEGER NOT NULL DEFAULT 0,
      premium_blocked_reason TEXT DEFAULT '',
      appeal_message TEXT DEFAULT '',
      appeal_status TEXT DEFAULT '',
      appeal_submitted_at DATETIME,
      appeal_count INTEGER NOT NULL DEFAULT 0,
      appeal_rejected_count INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS user_settings (
      user_id INTEGER PRIMARY KEY,
      theme TEXT DEFAULT 'dark',
      preferences TEXT DEFAULT '{}',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS rate_limits (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL DEFAULT 0,
      reset_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS preview_frames (id TEXT PRIMARY KEY, handler_hashes_json TEXT DEFAULT '[]');
    CREATE TABLE IF NOT EXISTS rag_documents (id TEXT PRIMARY KEY, vector_synced INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS rag_chunks (id TEXT PRIMARY KEY, embedding_json TEXT DEFAULT '[]');
    CREATE TABLE IF NOT EXISTS terminal_history (id INTEGER PRIMARY KEY AUTOINCREMENT);
    INSERT INTO users (id, email, username, password_hash, plan) VALUES (1, 'ghuser@example.com', 'ghuser', 'hash', 'free');
  `);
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
              changes: Number(info.changes || 0),
            },
          };
        },
      };
      return stmtApi;
    },
  };
}

function signTestJwt(userId, email, secret) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: userId, email, iat: now, exp: now + 86400 * 365 * 10 })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

function parseGitHubCallbackResult(html) {
  const match = String(html || '').match(/<script type="application\/json" id="gh-oauth-result">([\s\S]*?)<\/script>/i);
  assert.ok(match, 'GitHub callback HTML must embed #gh-oauth-result JSON');
  const raw = match[1].replace(/\\u003c/gi, '<').replace(/\\u003e/gi, '>').replace(/\\u0026/gi, '&');
  return JSON.parse(raw);
}

test('Worker GitHub OAuth E2E: unconfigured 500, CORS credentials, CSRF cookie binding, single-use replay, encryption, disconnect, Android callback, and 5xx clamping', async () => {
  const WORKER_ORIGIN = 'https://chat-ocong-worker.fadlan29fadillah.workers.dev';
  const WEBSITE_ORIGIN = 'https://chat-ocongai.netlify.app';
  const JWT_SECRET = 'test-jwt-secret-github-oauth-0123456789abcdef';
  const CLIENT_ID = 'Iv1.testgithubclientid123';
  const CLIENT_SECRET = 'gh_test_client_secret_never_leak_987';
  const MOCK_ACCESS_TOKEN = 'gho_mock_access_token_never_leak_555';

  const db = createGitHubWorkerD1Mock();
  const jwt = signTestJwt(1, 'ghuser@example.com', JWT_SECRET);
  const prevFetch = globalThis.fetch;

  const baseEnv = {
    DB: db,
    JWT_SECRET,
    ALLOWED_ORIGIN: WEBSITE_ORIGIN,
    GITHUB_CLIENT_ID: CLIENT_ID,
    GITHUB_CLIENT_SECRET: CLIENT_SECRET,
  };

  try {
    // 1. Unconfigured returns 500 + GITHUB_OAUTH_NOT_CONFIGURED
    const uncfgRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/github/oauth/url?clientOrigin=${encodeURIComponent(WEBSITE_ORIGIN)}`, {
        headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${jwt}` },
      }),
      { ...baseEnv, GITHUB_CLIENT_ID: '', GITHUB_CLIENT_SECRET: '' },
      {},
    );
    assert.equal(uncfgRes.status, 500);
    const uncfgJson = await uncfgRes.json();
    assert.equal(uncfgJson.code, 'GITHUB_OAUTH_NOT_CONFIGURED');

    // 2. Preflight OPTIONS emits Access-Control-Allow-Credentials for exact allowed origin
    const preflightRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/github/oauth/url`, {
        method: 'OPTIONS',
        headers: { Origin: WEBSITE_ORIGIN, 'Access-Control-Request-Method': 'GET' },
      }),
      baseEnv,
      {},
    );
    assert.equal(preflightRes.status, 204);
    assert.equal(preflightRes.headers.get('Access-Control-Allow-Origin'), WEBSITE_ORIGIN);
    assert.equal(preflightRes.headers.get('Access-Control-Allow-Credentials'), 'true');

    // 3. Start web OAuth -> returns authorize URL + strict unpartitioned state cookie
    const urlRes1 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/github/oauth/url?clientOrigin=${encodeURIComponent(WEBSITE_ORIGIN)}`, {
        headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${jwt}` },
      }),
      baseEnv,
      {},
    );
    assert.equal(urlRes1.status, 200);
    assert.equal(urlRes1.headers.get('Access-Control-Allow-Credentials'), 'true');
    const setCookie1 = urlRes1.headers.get('Set-Cookie') || '';
    assert.match(setCookie1, /^oauth_state_nonce=[a-f0-9]+/i);
    assert.match(setCookie1, /HttpOnly/i);
    assert.match(setCookie1, /Secure/i);
    assert.match(setCookie1, /SameSite=None/i);
    assert.match(setCookie1, /Path=\/api\/github\/oauth\/callback/);
    assert.match(setCookie1, /Max-Age=600/);
    assert.equal(/Partitioned/i.test(setCookie1), false);
    const cookiePair1 = setCookie1.split(';')[0];

    const { url: rawAuthUrl1 } = await urlRes1.json();
    const authUrl1 = new URL(rawAuthUrl1);
    assert.equal(authUrl1.origin, 'https://github.com');
    assert.equal(authUrl1.pathname, '/login/oauth/authorize');
    assert.equal(authUrl1.searchParams.get('client_id'), CLIENT_ID);
    assert.equal(authUrl1.searchParams.get('redirect_uri'), `${WORKER_ORIGIN}/api/github/oauth/callback`);
    assert.equal(authUrl1.searchParams.get('response_type'), 'code');
    assert.equal(authUrl1.searchParams.get('prompt'), 'select_account');
    assert.ok((authUrl1.searchParams.get('scope') || '').includes('repo'));
    const state1 = authUrl1.searchParams.get('state');
    assert.ok(state1 && state1.length >= 32);

    // 4. Callback WITHOUT cookie -> 400 + null targetOrigin (CSRF blocked & state consumed)
    const noCookieCb = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/github/oauth/callback?code=abc&state=${encodeURIComponent(state1)}`),
      baseEnv,
      {},
    );
    assert.equal(noCookieCb.status, 400);
    const noCookieData = parseGitHubCallbackResult(await noCookieCb.text());
    assert.equal(noCookieData.targetOrigin, null);
    assert.equal(noCookieData.payload.ok, false);
    assert.equal(noCookieData.payload.type, 'OAUTH_AUTH_ERROR');

    // State was consumed even on failed cookie check
    const consumedRetry = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/github/oauth/callback?code=abc&state=${encodeURIComponent(state1)}`, {
        headers: { Cookie: cookiePair1 },
      }),
      baseEnv,
      {},
    );
    assert.equal(consumedRetry.status, 400);

    // 5. Fresh web OAuth -> valid callback exchanges form-encoded code, encrypts token, clears cookie
    const urlRes2 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/github/oauth/url?clientOrigin=${encodeURIComponent(WEBSITE_ORIGIN)}`, {
        headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${jwt}` },
      }),
      baseEnv,
      {},
    );
    const cookiePair2 = (urlRes2.headers.get('Set-Cookie') || '').split(';')[0];
    const state2 = new URL((await urlRes2.json()).url).searchParams.get('state');

    let tokenExchangeHeaders = null;
    let tokenExchangeBody = null;
    globalThis.fetch = async (input, init = {}) => {
      const target = String(input);
      if (target === 'https://github.com/login/oauth/access_token') {
        tokenExchangeHeaders = new Headers(init.headers || {});
        tokenExchangeBody = new URLSearchParams(String(init.body || ''));
        return jsonResponse({ access_token: MOCK_ACCESS_TOKEN, scope: 'repo,read:user', token_type: 'bearer' });
      }
      if (target === 'https://api.github.com/user') {
        const authHeader = new Headers(init.headers || {}).get('Authorization') || '';
        assert.match(authHeader, new RegExp(MOCK_ACCESS_TOKEN));
        return jsonResponse({ id: 4242, login: 'ocongdev', avatar_url: 'https://avatars.githubusercontent.com/u/4242' });
      }
      throw new Error(`Unexpected fetch to ${target}`);
    };

    const okCb = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/github/oauth/callback?code=valid_code_123&state=${encodeURIComponent(state2)}`, {
        headers: { Cookie: cookiePair2 },
      }),
      baseEnv,
      {},
    );
    assert.equal(okCb.status, 200);
    assert.match(tokenExchangeHeaders.get('content-type') || '', /application\/x-www-form-urlencoded/i);
    assert.equal(tokenExchangeBody.get('grant_type'), 'authorization_code');
    assert.equal(tokenExchangeBody.get('code'), 'valid_code_123');
    assert.equal(tokenExchangeBody.get('client_id'), CLIENT_ID);
    assert.equal(tokenExchangeBody.get('client_secret'), CLIENT_SECRET);
    assert.equal(tokenExchangeBody.get('redirect_uri'), `${WORKER_ORIGIN}/api/github/oauth/callback`);

    const clearCookie = okCb.headers.get('Set-Cookie') || '';
    assert.match(clearCookie, /oauth_state_nonce=;/i);
    assert.match(clearCookie, /Max-Age=0/);

    const okHtml = await okCb.text();
    assert.equal(okHtml.includes(MOCK_ACCESS_TOKEN), false, 'Access token must NEVER leak into callback HTML');
    assert.equal(okHtml.includes(CLIENT_SECRET), false, 'Client secret must NEVER leak into callback HTML');
    const okData = parseGitHubCallbackResult(okHtml);
    assert.equal(okData.targetOrigin, WEBSITE_ORIGIN);
    assert.equal(okData.payload.type, 'OAUTH_AUTH_SUCCESS');
    assert.equal(okData.payload.source, 'ocong-github-auth');
    assert.equal(okData.payload.ok, true);
    assert.equal(okData.payload.account.login, 'ocongdev');

    const savedRow = db.sqlite.prepare('SELECT github_login, token_enc FROM user_github_connections WHERE user_id = 1').get();
    assert.ok(savedRow);
    assert.equal(savedRow.github_login, 'ocongdev');
    assert.ok(savedRow.token_enc && savedRow.token_enc !== MOCK_ACCESS_TOKEN);

    // 6. Replaying exact same state + cookie -> 400 (single-use)
    const replayCb = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/github/oauth/callback?code=valid_code_123&state=${encodeURIComponent(state2)}`, {
        headers: { Cookie: cookiePair2 },
      }),
      baseEnv,
      {},
    );
    assert.equal(replayCb.status, 400);

    // 7. Disconnect preserves oauthAvailable: true
    const discRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/github/disconnect`, {
        method: 'DELETE',
        headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${jwt}` },
      }),
      baseEnv,
      {},
    );
    assert.equal(discRes.status, 200);
    const discJson = await discRes.json();
    assert.equal(discJson.connected, false);
    assert.equal(discJson.oauthAvailable, true);

    // 8. Android flow skips cookie requirement and returns deep link without token
    const androidUrlRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/github/oauth/url?platform=android`, {
        headers: { Authorization: `Bearer ${jwt}` },
      }),
      baseEnv,
      {},
    );
    assert.equal(androidUrlRes.status, 200);
    assert.equal(androidUrlRes.headers.get('Set-Cookie'), null);
    const androidState = new URL((await androidUrlRes.json()).url).searchParams.get('state');

    const androidCb = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/github/oauth/callback?code=android_code&state=${encodeURIComponent(androidState)}`),
      baseEnv,
      {},
    );
    assert.equal(androidCb.status, 200);
    const androidHtml = await androidCb.text();
    assert.equal(androidHtml.includes(MOCK_ACCESS_TOKEN), false);
    const androidData = parseGitHubCallbackResult(androidHtml);
    assert.equal(androidData.appRedirectUrl, 'chatocong://github-oauth-callback?status=success');

    // 9. Upstream 503 is clamped to 500 (never 502/503/504)
    const urlRes3 = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/github/oauth/url?clientOrigin=${encodeURIComponent(WEBSITE_ORIGIN)}`, {
        headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${jwt}` },
      }),
      baseEnv,
      {},
    );
    const cookiePair3 = (urlRes3.headers.get('Set-Cookie') || '').split(';')[0];
    const state3 = new URL((await urlRes3.json()).url).searchParams.get('state');
    globalThis.fetch = async () => new Response('Service Unavailable', { status: 503 });
    const errCb = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/github/oauth/callback?code=boom&state=${encodeURIComponent(state3)}`, {
        headers: { Cookie: cookiePair3 },
      }),
      baseEnv,
      {},
    );
    assert.equal(errCb.status, 500);
  } finally {
    globalThis.fetch = prevFetch;
    db.sqlite.close();
  }
});
