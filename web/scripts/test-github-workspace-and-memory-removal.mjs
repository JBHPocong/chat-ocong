import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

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
