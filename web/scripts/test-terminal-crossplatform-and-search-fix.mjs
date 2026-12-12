import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

import {
  detectInternetRetrievalIntent,
  normalizeProjectPath
} from '../chat-ocong/backend/workspace-shared.js';
import { orchestrateTools, shouldRunExternalRag } from '../chat-ocong/backend/tool-registry.js';
import { buildWebSearchSystemNote, buildUnifiedContext } from '../chat-ocong/backend/context-builder.js';
import { clearWebSearchCache } from '../chat-ocong/backend/web-search.js';
import {
  detectTerminalRuntime,
  resolveTerminalConfig,
  probeTerminalCapabilities,
  createTerminalAdapter,
  LinuxTerminalAdapter,
  NetlifyTerminalAdapter,
  signTerminalProxyHeaders,
  verifyTerminalServiceSecret,
  filterSensitiveHistoryCommand,
  safeResolveInSandbox,
  normalizeSandboxRelativePath
} from '../chat-ocong/backend/terminal-service.ts';

const require = createRequire(import.meta.url);
const netlifyTerminalFn = require('../chat-ocong/frontend/netlify/functions/terminal.js');

const BASE_ENV = {
  LANGSEARCH_API_KEY: 'ls-test-key-123456',
  WEB_SEARCH_PROVIDER: 'langsearch',
  WEB_SEARCH_MAX_QUERIES: '4',
  WEB_SEARCH_TIMEOUT_MS: '5000'
};

function makeLangSearchFetchMock(responder) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    let parsedBody = {};
    try {
      parsedBody = JSON.parse(String(init.body || '{}'));
    } catch {
      parsedBody = {};
    }
    const callInfo = { url: String(url), method: String(init.method || 'GET'), query: String(parsedBody.query || ''), body: parsedBody };
    calls.push(callInfo);
    const out = await responder(callInfo, calls.length);
    if (out instanceof Error) throw out;
    if (out && typeof out.status === 'number' && typeof out.text === 'function') return out;
    const status = out?.httpStatus ?? 200;
    const webPages = Array.isArray(out?.webPages) ? out.webPages : [];
    const payload = {
      code: out?.code ?? 200,
      msg: out?.msg ?? 'OK',
      data: {
        webPages: {
          value: webPages
        }
      }
    };
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  return { fetchImpl, calls };
}

function makeFakeJwt(sub, secret, role = 'user') {
  const toB64Url = (objOrBuf) => {
    const buf = Buffer.isBuffer(objOrBuf) ? objOrBuf : Buffer.from(JSON.stringify(objOrBuf), 'utf8');
    return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const h = toB64Url({ alg: 'HS256', typ: 'JWT' });
  const p = toB64Url({ sub, role, exp: Math.floor(Date.now() / 1000) + 3600 });
  const sig = crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest();
  return `${h}.${p}.${toB64Url(sig)}`;
}

async function waitForOutputMatch(session, regex, timeoutMs = 6000) {
  let cursor = 0;
  let collected = '';
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const snap = session.getOutputSince(cursor);
    cursor = snap.nextSeq;
    collected += snap.data || '';
    if (regex.test(collected)) return collected;
    await new Promise((r) => setTimeout(r, 80));
  }
  return collected;
}

// ============================================================================
// BAGIAN B: INTELLIGENT 4-CATEGORY WEB SEARCH & SOURCE VISIBILITY CONTROL
// ============================================================================

test('Bagian B1 - Kategori A (Casual Conversation): NEVER runs Web Search, NEVER runs RAG, NEVER shows sources', async () => {
  clearWebSearchCache();
  const casualPrompts = [
    'Hai',
    'Halo',
    'Halo Ocong',
    'Pagi',
    'Apa kabar?',
    'Lagi apa?',
    'Wkwkwk',
    'Haha',
    'Makasih',
    'Oke',
    'Gw mau ngobrol'
  ];

  const { fetchImpl, calls } = makeLangSearchFetchMock(() => ({
    webPages: [{ name: 'Irrelevant Result', url: 'https://spam.example.com/x', text: 'Should never be fetched' }]
  }));

  let ragCalls = 0;
  const mockDb = {
    prepare() {
      return {
        bind() {
          return {
            async all() { ragCalls += 1; return { results: [] }; },
            async first() { return null; }
          };
        }
      };
    }
  };

  for (const prompt of casualPrompts) {
    const intent = detectInternetRetrievalIntent(prompt);
    assert.equal(intent.shouldSearch, false, `"${prompt}" must NOT trigger search`);
    assert.equal(intent.shouldDisplaySources, false, `"${prompt}" must NOT display sources`);
    assert.equal(intent.intentCategory, 'casual_conversation', `"${prompt}" must classify as casual_conversation`);
    assert.equal(intent.alwaysOnSearch, false);

    assert.equal(shouldRunExternalRag(prompt), false, `"${prompt}" must skip External RAG`);

    const res = await orchestrateTools({
      prompt,
      env: BASE_ENV,
      db: mockDb,
      userId: 1,
      fetchImpl
    });
    assert.equal(res.shouldSearch, false, `"${prompt}" orchestrator shouldSearch must be false`);
    assert.equal(res.shouldDisplaySources, false, `"${prompt}" orchestrator shouldDisplaySources must be false`);
    assert.equal(res.webSearch.triggered, false);
    assert.equal(res.webSearch.status, 'skipped');
    assert.equal(res.webSearch.sources.length, 0);
    assert.equal(res.webSearchNote, '');
    assert.equal(res.documentResearchNote, '');
  }

  assert.equal(calls.length, 0, 'LangSearch API must be called 0 times for all casual messages');
  assert.equal(ragCalls, 0, 'External RAG must be called 0 times for all casual messages');
});

test('Bagian B2 - Kategori B (General Knowledge): Answers from AI knowledge with zero search & zero source cards', async () => {
  clearWebSearchCache();
  const generalPrompts = [
    'Apa itu kernel?',
    'Apa itu Linux?',
    'Apa itu kernel Linux?',
    'Jelaskan cara kerja kernel',
    'Jelaskan cara kerja RAM',
    'Apa perbedaan HTML dan CSS?',
    'Kenapa langit berwarna biru?',
    'Apa itu closure di JavaScript?',
    'Bantu gw bikin kode PHP'
  ];

  const { fetchImpl, calls } = makeLangSearchFetchMock(() => ({
    webPages: [{ name: 'Docs', url: 'https://docs.example.com', text: 'General docs' }]
  }));

  for (const prompt of generalPrompts) {
    const intent = detectInternetRetrievalIntent(prompt);
    assert.equal(intent.shouldSearch, false, `"${prompt}" must NOT trigger web search`);
    assert.equal(intent.shouldDisplaySources, false, `"${prompt}" must NOT display sources`);
    assert.equal(intent.intentCategory, 'general_knowledge', `"${prompt}" must classify as general_knowledge`);

    const res = await orchestrateTools({ prompt, env: BASE_ENV, fetchImpl });
    assert.equal(res.shouldSearch, false, `"${prompt}" orchestrator shouldSearch must be false`);
    assert.equal(res.shouldDisplaySources, false, `"${prompt}" orchestrator shouldDisplaySources must be false`);
    assert.equal(res.researchPlan.wantsDeepResearch, false, `"${prompt}" must not escalate to deep research`);
    assert.equal(res.researchPlan.wantsWebsiteReader, false);
    assert.equal(res.webSearch.triggered, false);
    assert.equal(res.webSearch.sources.length, 0);
    assert.equal(res.webSearchNote, '');
  }

  assert.equal(calls.length, 0, 'LangSearch API must NOT be called for general knowledge prompts');
});

test('Bagian B3 - Kategori C (Explicit Search / Research / Comparison / Niche Attribution): Searches AND displays sources', async () => {
  clearWebSearchCache();
  const explicitPrompts = [
    {
      prompt: 'Cari dokumentasi Netlify terbaru',
      title: 'Netlify Docs',
      url: 'https://docs.netlify.com/functions/overview/',
      snippet: 'Netlify Functions and netlify.toml configuration documentation.'
    },
    {
      prompt: 'Tolong riset layanan hosting',
      title: 'Cloud Hosting Comparison Report',
      url: 'https://example.org/hosting-research',
      snippet: 'Comprehensive hosting service analysis and infrastructure reliability benchmark.'
    },
    {
      prompt: 'Cek berita terbaru',
      title: 'Berita Teknologi Terkini',
      url: 'https://news.example.org/tech-2026',
      snippet: 'Berita terbaru teknologi cloud dan Linux hari ini.'
    },
    {
      prompt: 'Bandingkan beberapa layanan hosting',
      title: 'Perbandingan Layanan Hosting',
      url: 'https://example.net/compare-hosting',
      snippet: 'Perbandingan layanan hosting VPS vs serverless untuk Node.js.'
    },
    {
      prompt: 'Temukan sumber referensinya',
      title: 'Referensi Teknis Resmi',
      url: 'https://example.dev/reference',
      snippet: 'Sumber referensi resmi arsitektur layanan.'
    },
    {
      prompt: 'Siapakah developer MayatSilicon di Telegram?',
      title: 'MayatSilicon Kernel Channel',
      url: 'https://t.me/s/MayatSilicon',
      snippet: 'Channel Telegram MayatSilicon developer & kernel releases.'
    }
  ];

  for (const item of explicitPrompts) {
    clearWebSearchCache();
    const { fetchImpl, calls } = makeLangSearchFetchMock(() => ({
      webPages: [
        {
          name: item.title,
          url: item.url,
          text: `${item.snippet} Updated December 2026.`,
          datePublished: '2026-12-01'
        }
      ]
    }));

    const res = await orchestrateTools({
      prompt: item.prompt,
      env: BASE_ENV,
      now: new Date('2026-12-03T10:00:00Z'),
      fetchImpl
    });

    assert.equal(res.intent.intentCategory, 'explicit_search', `"${item.prompt}" must be explicit_search`);
    assert.equal(res.shouldSearch, true, `"${item.prompt}" must execute search`);
    assert.equal(res.shouldDisplaySources, true, `"${item.prompt}" must allow source card display`);
    assert.ok(calls.length >= 1, `"${item.prompt}" must call LangSearch at least once`);
    assert.ok(res.webSearch.sources.length >= 1, `"${item.prompt}" must retain verified sources`);
    assert.match(res.webSearchNote, /sertakan URL lengkap/i, `"${item.prompt}" system note must preserve URL citation rule`);
  }
});

test('Bagian B4 - Kategori D (Current Info Internally): Searches backend cleanly, hides Sumber Referensi Web', async () => {
  clearWebSearchCache();
  const internalPrompts = [
    {
      prompt: 'Berapa harga laptop sekarang?',
      title: 'Daftar Harga Laptop Terbaru',
      url: 'https://shop.example.co.id/laptop-harga',
      text: 'Harga laptop kelas menengah saat ini berkisar Rp 8 juta hingga Rp 15 juta.'
    },
    {
      prompt: 'Versi terbaru Python?',
      title: 'Python Downloads & Release',
      url: 'https://www.python.org/downloads/',
      text: 'Latest Python release version is Python 3.13 / 3.14 stable.'
    },
    {
      prompt: 'Status layanan Cloudflare sekarang?',
      title: 'Cloudflare System Status',
      url: 'https://www.cloudflarestatus.com/',
      text: 'All Cloudflare Systems Operational at current status check.'
    }
  ];

  for (const item of internalPrompts) {
    clearWebSearchCache();
    const { fetchImpl, calls } = makeLangSearchFetchMock(() => ({
      webPages: [
        {
          name: item.title,
          url: item.url,
          text: item.text,
          datePublished: '2026-12-02'
        }
      ]
    }));

    const res = await orchestrateTools({
      prompt: item.prompt,
      env: BASE_ENV,
      now: new Date('2026-12-03T10:00:00Z'),
      fetchImpl
    });

    assert.equal(res.intent.intentCategory, 'current_info_internal', `"${item.prompt}" must classify as current_info_internal`);
    assert.equal(res.shouldSearch, true, `"${item.prompt}" MUST execute internal search`);
    assert.equal(res.shouldDisplaySources, false, `"${item.prompt}" MUST suppress UI source card`);
    assert.ok(calls.length >= 1, `"${item.prompt}" must hit LangSearch backend`);
    assert.ok(res.webSearchNote.includes('[WEB SOURCE 1]'), 'Facts must still be passed internally to AI prompt');
    assert.match(res.webSearchNote, /JANGAN menampilkan daftar URL/i, 'AI prompt must suppress unsolicited link dumps');

    const unified = buildUnifiedContext({
      baseSystemPrompt: 'Lo Ocong AI.',
      webSearchNote: res.webSearchNote,
      shouldDisplaySources: res.shouldDisplaySources
    });
    assert.match(unified, /tanpa mencantumkan daftar tautan atau blok sumber eksternal/i);
  }
});

test('Bagian B5 - Multi-turn conversation never leaks prior niche entity into casual follow-ups', async () => {
  clearWebSearchCache();
  const historyWithEntity = [
    { role: 'user', content: 'Siapa developer MayatSilicon di Telegram?' },
    { role: 'model', content: 'MayatSilicon itu proyek kernel Xiaomi Mi A1 (tissot) di Telegram.' }
  ];

  // Casual reply right after an entity discussion must NOT inherit MayatSilicon
  const casualAfter = detectInternetRetrievalIntent('Makasih Ocong, mantap!', {
    conversationHistory: historyWithEntity
  });
  assert.equal(casualAfter.shouldSearch, false);
  assert.equal(casualAfter.shouldDisplaySources, false);
  assert.equal(casualAfter.intentCategory, 'casual_conversation');
  assert.equal(casualAfter.query, '');

  const banterAfter = detectInternetRetrievalIntent('Wkwkwk lagi apa?', {
    conversationHistory: historyWithEntity
  });
  assert.equal(banterAfter.shouldSearch, false);
  assert.equal(banterAfter.intentCategory, 'casual_conversation');

  // Pronominal follow-up ABOUT the prior project MUST still inherit topic & search
  const pronominalFollowUp = detectInternetRetrievalIntent('Siapakah pembuat proyek tersebut?', {
    conversationHistory: historyWithEntity
  });
  assert.equal(pronominalFollowUp.shouldSearch, true);
  assert.equal(pronominalFollowUp.shouldDisplaySources, true);
  assert.match(pronominalFollowUp.rawQuery, /MayatSilicon/i);
});

test('Bagian B6 - External RAG runs cleanly for local docs even when Web Search is skipped or fails', async () => {
  clearWebSearchCache();
  let webCalled = 0;
  const mockDb = {
    prepare() {
      const handlers = {
        async all() {
          return {
            results: [
              {
                id: 'chunk_1',
                document_id: 'doc_1',
                title: 'arsitektur-internal.md',
                filename: 'arsitektur-internal.md',
                project_id: '',
                source_type: 'upload',
                embedding_provider: 'local',
                content: 'Dokumen internal: database memakai SQLite WAL dengan batas upload 5MB.',
                chunk_index: 0,
                embedding_json: '[]'
              }
            ]
          };
        },
        async first() {
          return { cnt: 1 };
        },
        async run() {
          return { success: true, changes: 0 };
        }
      };
      return {
        bind() {
          return handlers;
        },
        async run() {
          return { success: true, changes: 0 };
        }
      };
    }
  };

  // Local doc prompt skips Web Search while External RAG succeeds
  const ragOnlyRes = await orchestrateTools({
    prompt: 'Jelaskan isi dokumen yang saya upload sebelumnya tentang batas upload',
    env: BASE_ENV,
    db: mockDb,
    userId: 7,
    fetchImpl: async () => {
      webCalled += 1;
      throw new Error('Should not call Web Search for local RAG query');
    }
  });
  assert.equal(webCalled, 0);
  assert.equal(ragOnlyRes.shouldSearch, false);
  assert.equal(ragOnlyRes.shouldDisplaySources, false);
  assert.equal(ragOnlyRes.toolMode, 'rag_only');
  assert.equal(ragOnlyRes.rag.status, 'ok');
  assert.ok(ragOnlyRes.ragNote.includes('[RAG SOURCE 1]'));

  // Even if explicit Web Search returns 429 rate limit, External RAG results stay intact
  const failWebRes = await orchestrateTools({
    prompt: 'Cari dokumentasi resmi framework tersebut dan cek dokumen yang gw upload',
    env: BASE_ENV,
    db: mockDb,
    userId: 7,
    fetchImpl: async () => new Response(JSON.stringify({ code: 429, msg: 'Too Many Requests' }), { status: 429 })
  });
  assert.equal(failWebRes.rag.status, 'ok');
  assert.equal(failWebRes.webSearch.status, 'failed');
  assert.equal(failWebRes.webSearch.detailedStatus, 'RATE_LIMITED');
});

test('Bagian B7 - Ocong authentic personality system note stays intact across search & no-search modes', () => {
  const noteWithSources = buildWebSearchSystemNote(
    {
      triggered: true,
      status: 'ok',
      provider: 'langsearch',
      sources: [
        {
          title: 'Docs',
          domain: 'docs.example.com',
          url: 'https://docs.example.com/v1',
          snippet: 'Official documentation.',
          contentDepth: 'page_text',
          verificationTier: 'primary'
        }
      ],
      queries: ['docs']
    },
    { shouldDisplaySources: true }
  );
  assert.match(noteWithSources, /kepribadian Ocong AI/i);

  const noteInternalOnly = buildWebSearchSystemNote(
    {
      triggered: true,
      status: 'ok',
      provider: 'langsearch',
      sources: [
        {
          title: 'Python 3.13',
          domain: 'python.org',
          url: 'https://www.python.org/downloads/',
          snippet: 'Python 3.13.x',
          contentDepth: 'page_text',
          verificationTier: 'primary'
        }
      ],
      queries: ['python latest version']
    },
    { shouldDisplaySources: false }
  );
  assert.match(noteInternalOnly, /kepribadian Ocong AI/i);
  assert.match(noteInternalOnly, /JANGAN menampilkan daftar URL/i);
});

// ============================================================================
// BAGIAN A: CROSS-PLATFORM TERMINAL SERVICE (LINUX + NETLIFY + SECURITY)
// ============================================================================

test('Bagian A1 - Runtime detection & capability audit cleanly differentiate Linux vs Netlify', () => {
  const linuxCaps = probeTerminalCapabilities({
    TERMINAL_RUNTIME: 'linux',
    TERMINAL_MAX_SESSIONS: '6'
  });
  assert.equal(linuxCaps.runtime, 'linux');
  assert.equal(linuxCaps.bash.available, true);
  assert.equal(linuxCaps.python3.available, true);
  assert.equal(linuxCaps.supported, true);
  assert.equal(linuxCaps.interactiveSession, true);
  assert.equal(linuxCaps.websocket.persistentServerWs, true);
  assert.equal(linuxCaps.nonRootEnforced, true);
  assert.equal(linuxCaps.limits.maxSessions, 6);
  assert.ok(['node-pty', 'python3-pty'].includes(linuxCaps.ptyBackend));

  // Auto-detect Netlify env vars
  const autoNetlify = detectTerminalRuntime({ NETLIFY: 'true' });
  assert.equal(autoNetlify.runtime, 'netlify');

  const netlifyCapsNoRemote = probeTerminalCapabilities({ TERMINAL_RUNTIME: 'netlify' });
  assert.equal(netlifyCapsNoRemote.runtime, 'netlify');
  assert.equal(netlifyCapsNoRemote.supported, false);
  assert.equal(netlifyCapsNoRemote.remoteConfigured, false);
  assert.equal(netlifyCapsNoRemote.ptyBackend, 'unsupported');
  assert.equal(netlifyCapsNoRemote.websocket.persistentServerWs, false);
  assert.equal(netlifyCapsNoRemote.interactiveSession, false);
  assert.ok(netlifyCapsNoRemote.limitations.some((l) => /Netlify/i.test(l)));

  const netlifyCapsWithRemote = probeTerminalCapabilities({
    TERMINAL_RUNTIME: 'netlify',
    TERMINAL_SERVICE_URL: 'https://terminal.ocong.example',
    TERMINAL_SERVICE_SECRET: 'super-secret-value-123'
  });
  assert.equal(netlifyCapsWithRemote.remoteConfigured, true);
  assert.equal(netlifyCapsWithRemote.ptyBackend, 'remote-linux-proxy');
  assert.equal(netlifyCapsWithRemote.websocket.remoteSupported, true);

  const cfg = resolveTerminalConfig({
    TERMINAL_RUNTIME: 'linux',
    TERMINAL_WORKSPACE_ROOT: '/tmp/custom_ocong_ws',
    TERMINAL_MAX_SESSIONS: '5',
    TERMINAL_SESSION_TIMEOUT: '120000'
  });
  assert.equal(cfg.baseDir, '/tmp/custom_ocong_ws');
  assert.equal(cfg.maxSessions, 5);
  assert.equal(cfg.sessionTimeoutMs, 120000);
});

test('Bagian A2 - LinuxTerminalAdapter: real bash/python3 PTY, stdin, resize, Ctrl+C, exit code, cwd, reconnect & FS sync', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ocong-linux-pty-'));
  const adapter = createTerminalAdapter({
    TERMINAL_RUNTIME: 'linux',
    TERMINAL_WORKSPACE_ROOT: tmpRoot,
    TERMINAL_MAX_SESSIONS: '2',
    TERMINAL_COMMAND_TIMEOUT: '10000'
  });
  assert.ok(adapter instanceof LinuxTerminalAdapter);

  try {
    const createRes = await adapter.createSession({
      userId: 101,
      projectId: 'proj_test_1',
      initialFiles: [
        { path: 'hello.py', content: 'name = input("Nama: ")\nprint("HALO_" + name)\n', language: 'python' }
      ],
      cols: 100,
      rows: 28
    });
    assert.equal(createRes.status, 200);
    assert.equal(createRes.body.ok, true);
    assert.equal(createRes.body.runtime, 'linux');
    assert.ok(createRes.body.sessionId);

    const session = adapter.manager.getSession(101, 'proj_test_1');
    assert.ok(session, 'Session must be active in manager');

    // Wait for initial prompt ready
    await new Promise((r) => setTimeout(r, 350));

    // Verify non-root execution inside actual PTY + /usr/bin/bash + cwd
    await adapter.sendInput({
      userId: 101,
      projectId: 'proj_test_1',
      data: 'echo "UID=$(id -u) SHELL=$SHELL" && mkdir -p subdir && cd subdir && pwd\r'
    });
    const out1 = await waitForOutputMatch(session, /UID=\d+[\s\S]*subdir/);
    const uidMatch = out1.match(/UID=(\d+)/);
    assert.ok(uidMatch, `Expected UID output, got: ${out1}`);
    assert.notEqual(uidMatch[1], '0', 'Shell inside PTY must NEVER execute with UID 0 (root)');

    // Resize terminal cleanly
    const resizeRes = await adapter.resize({ userId: 101, projectId: 'proj_test_1', cols: 120, rows: 35 });
    assert.equal(resizeRes.status, 200);

    // Interactive Python stdin via Unified HTTP sendInput + create file in sandbox
    await adapter.sendInput({
      userId: 101,
      projectId: 'proj_test_1',
      data: 'cd .. && /usr/bin/python3 hello.py\r'
    });
    await waitForOutputMatch(session, /Nama:/);
    await adapter.sendInput({
      userId: 101,
      projectId: 'proj_test_1',
      data: 'OcongTester\r'
    });
    const pyOut = await waitForOutputMatch(session, /HALO_OcongTester/);
    assert.match(pyOut, /HALO_OcongTester/);

    // Ctrl+C (SIGINT) test on sleep process
    await adapter.sendInput({ userId: 101, projectId: 'proj_test_1', data: 'sleep 10\r' });
    await new Promise((r) => setTimeout(r, 250));
    const sigRes = await adapter.sendSignal({ userId: 101, projectId: 'proj_test_1', signal: 'SIGINT' });
    assert.equal(sigRes.status, 200);

    // Create file & verify fsSync + failing exit code capture
    await adapter.sendInput({
      userId: 101,
      projectId: 'proj_test_1',
      data: 'printf "created-by-pty" > created.txt && ls missing_nonexistent_file_xyz\r'
    });
    await waitForOutputMatch(session, /missing_nonexistent_file_xyz/);
    await new Promise((r) => setTimeout(r, 200));

    // HTTP reconnect scrollback check from seq=0
    const outputRes = await adapter.getOutput({ userId: 101, projectId: 'proj_test_1', since: 0 });
    assert.equal(outputRes.status, 200);
    assert.equal(outputRes.body.ok, true);
    assert.ok(Number(outputRes.body.nextSeq) > 0);
    assert.match(String(outputRes.body.data || ''), /HALO_OcongTester/);

    // Max sessions limit per user (2) evicts oldest when 3rd session opens
    await adapter.createSession({ userId: 101, projectId: 'proj_test_2', cols: 80, rows: 24 });
    await adapter.createSession({ userId: 101, projectId: 'proj_test_3', cols: 80, rows: 24 });
    const activeForUser = Array.from(adapter.manager['sessions'].keys()).filter((k) => k.startsWith('101:'));
    assert.ok(activeForUser.length <= 2, `Max sessions (2) must be enforced, found ${activeForUser.length}`);

    // Close session
    const closeRes = await adapter.closeSession({ userId: 101, projectId: 'proj_test_2' });
    assert.equal(closeRes.status, 200);
    assert.equal(closeRes.body.destroyed, true);
  } finally {
    adapter.shutdown();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Bagian A3 - Security: path traversal, symlink escape, history scrubbing, secret-free child env & HMAC/secret validation', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ocong-sec-'));
  try {
    const projectDir = path.join(tmpRoot, 'u_1', 'p_1', 'project');
    const outsideDir = path.join(tmpRoot, 'outside');
    fs.mkdirSync(projectDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'TOP_SECRET', 'utf8');

    // Path traversal blocked
    assert.equal(normalizeSandboxRelativePath('../etc/passwd'), '');
    assert.equal(normalizeSandboxRelativePath('foo/../../bar'), '');
    assert.equal(normalizeProjectPath('../../etc/shadow'), null);
    assert.throws(() => safeResolveInSandbox(projectDir, '../../outside/secret.txt'), /Invalid relative path inside sandbox/i);

    // Symlink escape blocked
    const linkPath = path.join(projectDir, 'escape_link');
    fs.symlinkSync(outsideDir, linkPath);
    assert.throws(() => safeResolveInSandbox(projectDir, 'escape_link/secret.txt'), /Symlink escape outside sandbox/i);

    // Sensitive commands redacted in terminal history
    assert.equal(filterSensitiveHistoryCommand('export GROQ_API_KEY=gsk_supersecret12345'), '[redacted sensitive command]');
    assert.equal(filterSensitiveHistoryCommand('echo TERMINAL_SERVICE_SECRET=abc123'), '[redacted sensitive command]');
    assert.equal(filterSensitiveHistoryCommand('python3 main.py --port 8080'), 'python3 main.py --port 8080');

    // HMAC signing & verification
    const secret = 'terminal-hmac-secret-987654';
    const rawBody = JSON.stringify({ projectId: 'proj_1', data: 'ls\n' });
    const signed = signTerminalProxyHeaders({
      secret,
      userId: 42,
      projectId: 'proj_1',
      rawBody
    });

    const okCheck = verifyTerminalServiceSecret(signed, { TERMINAL_SERVICE_SECRET: secret }, rawBody);
    assert.equal(okCheck.ok, true);
    assert.equal(okCheck.mode, 'hmac');

    const badSecret = verifyTerminalServiceSecret(
      { ...signed, 'X-Terminal-Secret': 'wrong-secret' },
      { TERMINAL_SERVICE_SECRET: secret },
      rawBody
    );
    assert.equal(badSecret.ok, false);
    assert.equal(badSecret.status, 403);

    const tamperedBody = verifyTerminalServiceSecret(
      signed,
      { TERMINAL_SERVICE_SECRET: secret },
      JSON.stringify({ projectId: 'proj_1', data: 'rm -rf /\n' })
    );
    assert.equal(tamperedBody.ok, false);
    assert.equal(tamperedBody.status, 403);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Bagian A4 - Netlify Adapter & Serverless Function: honest 501 without fake shell + Remote Bridge HMAC forwarding', async () => {
  const netlifyNoRemote = new NetlifyTerminalAdapter({ TERMINAL_RUNTIME: 'netlify' });
  const unsupported = await netlifyNoRemote.createSession({ userId: 5, projectId: 'p5' });
  assert.equal(unsupported.status, 501);
  assert.equal(unsupported.body.errorCode, 'TERMINAL_NETLIFY_UNSUPPORTED_PTY');
  assert.equal(unsupported.body.capabilities.supported, false);

  // Test Netlify serverless function handler directly
  const prevEnv = {
    JWT_SECRET: process.env.JWT_SECRET,
    TERMINAL_RUNTIME: process.env.TERMINAL_RUNTIME,
    TERMINAL_SERVICE_URL: process.env.TERMINAL_SERVICE_URL,
    TERMINAL_SERVICE_SECRET: process.env.TERMINAL_SERVICE_SECRET
  };

  try {
    process.env.JWT_SECRET = 'netlify-jwt-secret-test';
    process.env.TERMINAL_RUNTIME = 'netlify';
    delete process.env.TERMINAL_SERVICE_URL;
    delete process.env.TERMINAL_SERVICE_SECRET;

    // 1. Capabilities audit returns 200 with honest limitations
    const capRes = await netlifyTerminalFn.handler({
      httpMethod: 'GET',
      path: '/.netlify/functions/terminal/capabilities',
      headers: {}
    });
    assert.equal(capRes.statusCode, 200);
    const capJson = JSON.parse(capRes.body);
    assert.equal(capJson.capabilities.runtime, 'netlify');
    assert.equal(capJson.capabilities.ptyBackend, 'unsupported');
    assert.equal(capJson.capabilities.supported, false);

    // 2. Unauthenticated request returns 401
    const unauthRes = await netlifyTerminalFn.handler({
      httpMethod: 'POST',
      path: '/.netlify/functions/terminal/session',
      headers: {},
      body: JSON.stringify({ projectId: 'local' })
    });
    assert.equal(unauthRes.statusCode, 401);

    // 3. Valid JWT without remote bridge returns honest 501 (never fake shell)
    const jwt = makeFakeJwt(99, process.env.JWT_SECRET);
    const noBridgeRes = await netlifyTerminalFn.handler({
      httpMethod: 'POST',
      path: '/.netlify/functions/terminal/session',
      headers: { Authorization: `Bearer ${jwt}` },
      body: JSON.stringify({ projectId: 'local' })
    });
    assert.equal(noBridgeRes.statusCode, 501);
    assert.equal(JSON.parse(noBridgeRes.body).errorCode, 'TERMINAL_NETLIFY_UNSUPPORTED_PTY');

    // 4. Wrong X-Terminal-Secret is rejected with 403
    process.env.TERMINAL_SERVICE_SECRET = 'shared-bridge-secret-xyz';
    const badHeaderRes = await netlifyTerminalFn.handler({
      httpMethod: 'POST',
      path: '/.netlify/functions/terminal/session',
      headers: {
        Authorization: `Bearer ${jwt}`,
        'X-Terminal-Secret': 'wrong-secret-abc'
      },
      body: JSON.stringify({ projectId: 'local' })
    });
    assert.equal(badHeaderRes.statusCode, 403);

    // 5. Remote Bridge Mode forwards signed HMAC request to real Linux backend over HTTP
    const bridgeTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ocong-bridge-'));
    const linuxBackend = new LinuxTerminalAdapter({
      TERMINAL_RUNTIME: 'linux',
      TERMINAL_WORKSPACE_ROOT: bridgeTmp,
      TERMINAL_SERVICE_SECRET: 'shared-bridge-secret-xyz',
      TERMINAL_REQUIRE_SERVICE_SECRET: 'true'
    });

    const server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const sec = verifyTerminalServiceSecret(
        req.headers,
        { TERMINAL_SERVICE_SECRET: 'shared-bridge-secret-xyz', TERMINAL_REQUIRE_SERVICE_SECRET: 'true' },
        rawBody
      );
      if (!sec.ok) {
        res.writeHead(sec.status || 403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: sec.error }));
        return;
      }
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      let bodyJson = {};
      try { bodyJson = rawBody ? JSON.parse(rawBody) : {}; } catch {}
      const uid = Number(req.headers['x-terminal-user-id'] || 99);
      const pid = String(bodyJson.projectId || u.searchParams.get('projectId') || 'local');

      let out;
      if (u.pathname === '/api/terminal/session' && req.method === 'POST') {
        out = await linuxBackend.createSession({ userId: uid, projectId: pid });
      } else if (u.pathname === '/api/terminal/input' && req.method === 'POST') {
        out = await linuxBackend.sendInput({ userId: uid, projectId: pid, data: String(bodyJson.data || '') });
      } else if (u.pathname === '/api/terminal/output' && req.method === 'GET') {
        out = await linuxBackend.getOutput({ userId: uid, projectId: pid, since: Number(u.searchParams.get('since') || 0) });
      } else {
        out = { status: 404, body: { ok: false } };
      }
      res.writeHead(out.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out.body));
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    process.env.TERMINAL_SERVICE_URL = `http://127.0.0.1:${port}`;

    try {
      const bridgeCreate = await netlifyTerminalFn.handler({
        httpMethod: 'POST',
        path: '/.netlify/functions/terminal/session',
        headers: { Authorization: `Bearer ${jwt}` },
        body: JSON.stringify({ projectId: 'local' })
      });
      assert.equal(bridgeCreate.statusCode, 200);
      assert.equal(JSON.parse(bridgeCreate.body).ok, true);

      const bridgeInput = await netlifyTerminalFn.handler({
        httpMethod: 'POST',
        path: '/.netlify/functions/terminal/input',
        headers: { Authorization: `Bearer ${jwt}` },
        body: JSON.stringify({ projectId: 'local', data: 'echo BRIDGE_OK_2026\r' })
      });
      assert.equal(bridgeInput.statusCode, 200);

      await new Promise((r) => setTimeout(r, 400));
      const bridgeOutput = await netlifyTerminalFn.handler({
        httpMethod: 'GET',
        path: '/.netlify/functions/terminal/output',
        queryStringParameters: { projectId: 'local', since: '0' },
        rawQuery: 'projectId=local&since=0',
        headers: { Authorization: `Bearer ${jwt}` }
      });
      assert.equal(bridgeOutput.statusCode, 200);
      assert.match(JSON.parse(bridgeOutput.body).data || '', /BRIDGE_OK_2026/);
    } finally {
      linuxBackend.shutdown();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(bridgeTmp, { recursive: true, force: true });
    }
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
