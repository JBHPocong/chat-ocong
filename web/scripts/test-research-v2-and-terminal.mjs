import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';

import {
  resolveConfiguredWebSearchProviders,
  executeProviderSearch,
  redactAllProviderSecrets
} from '../chat-ocong/backend/web-search-provider.js';
import { readWebPage, clearWebsiteReaderCache } from '../chat-ocong/backend/website-reader.js';
import {
  executeGitHubResearch,
  executePlatformDiscoveryFallback
} from '../chat-ocong/backend/specialized-search.js';
import {
  splitCompoundIdentifier,
  analyzeWebSearchRequest,
  buildAdaptiveExpansionQueries,
  scoreAndValidateWebSearchSource
} from '../chat-ocong/backend/web-search-relevance.js';
import { executeWebSearch, clearWebSearchCache } from '../chat-ocong/backend/web-search.js';
import { runUnifiedResearchOrchestrator } from '../chat-ocong/backend/research-orchestrator.js';
import { orchestrateTools } from '../chat-ocong/backend/tool-registry.js';
import { buildUnifiedContext } from '../chat-ocong/backend/context-builder.js';
import {
  TerminalSessionManager,
  filterSensitiveHistoryCommand,
  safeResolveInSandbox,
  detectLanguageFromPath
} from '../chat-ocong/backend/terminal-service.ts';

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ============================================================================
// PART A — UNIFIED RESEARCH ENGINE V2 (UNIT & MOCK INTEGRATION)
// ============================================================================

test('Research V2 [Unit]: Brave Search & Google CSE adapters normalize results and redact all provider secrets', async () => {
  const env = {
    LANGSEARCH_API_KEY: 'ls_secret_test_value_12345',
    BRAVE_SEARCH_API_KEY: 'brave_secret_key_998877',
    GOOGLE_CSE_API_KEY: 'AIzaTestGoogleCseSecretKey123456',
    GOOGLE_CSE_ID: 'cx_12345_test'
  };

  const providers = resolveConfiguredWebSearchProviders(env);
  assert.deepEqual(
    providers.map((p) => p.provider),
    ['langsearch', 'brave', 'google_cse']
  );

  const fetchImpl = async (url, init) => {
    const u = String(url);
    if (u.includes('api.search.brave.com')) {
      assert.equal(init.headers['X-Subscription-Token'], env.BRAVE_SEARCH_API_KEY);
      return new Response(
        JSON.stringify({
          web: {
            results: [
              {
                title: 'MayatSilicon Kernel Build Notes',
                url: 'https://github.com/MayatSilicon/android_kernel_xiaomi_tissot',
                description: 'Custom Linux kernel for Xiaomi Mi A1 (tissot).',
                age: '2026-04-12'
              }
            ]
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.includes('www.googleapis.com/customsearch/v1')) {
      assert.ok(u.includes(`key=${encodeURIComponent(env.GOOGLE_CSE_API_KEY)}`));
      assert.ok(u.includes(`cx=${encodeURIComponent(env.GOOGLE_CSE_ID)}`));
      return new Response(
        JSON.stringify({
          items: [
            {
              title: 'Telegram Mi A1 Tissot Channel',
              link: 'https://t.me/s/tissot_sprout',
              snippet: 'MayatSilicon Kernel v4.9 release post for Mi A1.'
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('Unexpected URL', { status: 404 });
  };

  const braveRes = await executeProviderSearch({
    provider: 'brave',
    apiKey: env.BRAVE_SEARCH_API_KEY,
    query: 'MayatSilicon',
    fetchImpl
  });
  assert.equal(braveRes.ok, true);
  assert.equal(braveRes.sources.length, 1);
  assert.equal(braveRes.sources[0].provider, 'brave');

  const cseRes = await executeProviderSearch({
    provider: 'google_cse',
    apiKey: env.GOOGLE_CSE_API_KEY,
    cseId: env.GOOGLE_CSE_ID,
    query: 'MayatSilicon',
    fetchImpl
  });
  assert.equal(cseRes.ok, true);
  assert.equal(cseRes.sources.length, 1);
  assert.equal(cseRes.sources[0].provider, 'google_cse');

  const leaked = `Failed with ${env.BRAVE_SEARCH_API_KEY} and ${env.GOOGLE_CSE_API_KEY} and ${env.LANGSEARCH_API_KEY}`;
  const redacted = redactAllProviderSecrets(leaked, env);
  assert.ok(!redacted.includes(env.BRAVE_SEARCH_API_KEY));
  assert.ok(!redacted.includes(env.GOOGLE_CSE_API_KEY));
  assert.ok(!redacted.includes(env.LANGSEARCH_API_KEY));
});

test('Research V2 [Unit]: CamelCase compound identifier splitting and Stage B query variations work cleanly', () => {
  const split = splitCompoundIdentifier('MayatSilicon');
  assert.equal(split, 'Mayat Silicon');

  const analysis = analyzeWebSearchRequest('Siapa itu MayatSilicon di Telegram?');
  assert.ok(analysis.primaryEntities.includes('MayatSilicon'));

  const expansions = buildAdaptiveExpansionQueries({
    analysis,
    executedQueries: ['MayatSilicon'],
    stage: 'B',
    maxTotalQueries: 8
  });
  assert.ok(expansions.some((q) => /MayatSilicon GitHub|MayatSilicon developer|@MayatSilicon|"Mayat Silicon"/i.test(q)));
  assert.ok(expansions.some((q) => /Mayat Silicon/i.test(q)));
});

test('Research V2 [Mock Integration]: Multi-provider fallback automatically switches from failed LangSearch to Brave and records redacted researchTrace', async () => {
  clearWebSearchCache();
  const env = {
    LANGSEARCH_API_KEY: 'ls_test_primary_key',
    BRAVE_SEARCH_API_KEY: 'brave_test_fallback_key',
    SILENCE_RESEARCH_TRACE: 'true'
  };

  const seenProviders = [];
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u.includes('api.langsearch.com')) {
      seenProviders.push('langsearch');
      return new Response('Service Unavailable', { status: 503 });
    }
    if (u.includes('api.search.brave.com')) {
      seenProviders.push('brave');
      return new Response(
        JSON.stringify({
          web: {
            results: [
              {
                title: 'Cloudflare D1 Benchmark 2026',
                url: 'https://developers.cloudflare.com/d1/',
                description: 'Official Cloudflare D1 serverless SQLite documentation and 2026 release notes.'
              }
            ]
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('Not Found', { status: 404 });
  };

  const res = await executeWebSearch({
    query: 'Cloudflare D1 release notes 2026',
    env,
    fetchImpl,
    maxRetries: 1
  });

  assert.equal(res.status, 'ok');
  assert.equal(res.provider, 'brave');
  assert.ok(seenProviders.includes('langsearch'));
  assert.ok(seenProviders.includes('brave'));
  assert.ok(res.researchId);
  assert.ok(res.researchTrace);
  const serializedTrace = JSON.stringify(res.researchTrace);
  assert.ok(!serializedTrace.includes(env.LANGSEARCH_API_KEY));
  assert.ok(!serializedTrace.includes(env.BRAVE_SEARCH_API_KEY));
});

test('Research V2 [Mock Integration]: Telegram t.me/s/ posts, metadataOnly pages, and HTTP 403/429 classification work honestly', async () => {
  clearWebsiteReaderCache();
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u === 'https://t.me/s/tissot_sprout') {
      return new Response(
        `<html><head><meta property="og:title" content="Mi A1 Tissot Updates"><meta property="og:description" content="Official Xiaomi Mi A1 ROM and Kernel releases"></head>
        <body>
          <div class="tgme_channel_info_header_title">Mi A1 (tissot) Updates</div>
          <div class="tgme_widget_message_wrap">
            <div class="tgme_widget_message_text">MayatSilicon Kernel v3.2 for Xiaomi Mi A1 (tissot) - Linux 4.9.337 build by @mayatsilicon</div>
          </div>
        </body></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
    }
    if (u === 'https://t.me/mayatsilicon') {
      return new Response(
        `<html><head><title>Telegram: Contact @mayatsilicon</title><meta property="og:title" content="MayatSilicon"><meta property="og:description" content="Kernel maintainer for tissot"></head><body><div class="tgme_page_title"><span>MayatSilicon</span></div><div class="tgme_page_description">Kernel maintainer for tissot</div></body></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
    }
    if (u === 'https://restricted.example/doc') {
      return new Response('Forbidden', { status: 403 });
    }
    if (u === 'https://ratelimited.example/doc') {
      return new Response('Too Many Requests', { status: 429 });
    }
    return new Response('Not Found', { status: 404 });
  };

  const tgChannel = await readWebPage('https://t.me/s/tissot_sprout', { fetchImpl });
  assert.equal(tgChannel.ok, true);
  assert.ok(tgChannel.mainText.includes('MayatSilicon Kernel v3.2'));

  const tgMetaOnly = await readWebPage('https://t.me/mayatsilicon', { fetchImpl });
  assert.equal(tgMetaOnly.ok, true);
  assert.equal(tgMetaOnly.metadataOnly, true);
  assert.ok(tgMetaOnly.mainText.includes('Kernel maintainer for tissot'));

  // Validate relevance scorer accepts clean metadata_only Telegram source without crashing
  const scoredMeta = scoreAndValidateWebSearchSource(
    {
      title: 'MayatSilicon Telegram Profile',
      url: 'https://t.me/mayatsilicon',
      snippet: 'Kernel maintainer for tissot Xiaomi Mi A1',
      contentDepth: 'metadata_only'
    },
    analyzeWebSearchRequest('Siapa itu MayatSilicon di Telegram?')
  );
  assert.equal(scoredMeta.valid, true);
  assert.equal(scoredMeta.verificationTier, 'unverified');
  assert.equal(scoredMeta.contentDepth, 'metadata_only');

  const blocked403 = await readWebPage('https://restricted.example/doc', { fetchImpl });
  assert.equal(blocked403.ok, false);
  assert.equal(blocked403.errorCode, 'access_restricted');

  const limited429 = await readWebPage('https://ratelimited.example/doc', { fetchImpl });
  assert.equal(limited429.ok, false);
  assert.equal(limited429.errorCode, 'rate_limited');
});

test('Research V2 [Mock Integration]: Auto-escalation platform fallback discovers GitHub/Telegram sources when Web Search is empty', async () => {
  clearWebSearchCache();
  clearWebsiteReaderCache();

  const fetchImpl = async (url) => {
    const u = String(url);
    if (u.includes('api.langsearch.com')) {
      return new Response(JSON.stringify({ data: { webPages: { value: [] } } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.includes('api.github.com/search/repositories')) {
      return new Response(
        JSON.stringify({
          items: [
            {
              full_name: 'mayatsilicon/kernel_xiaomi_tissot',
              html_url: 'https://github.com/mayatsilicon/kernel_xiaomi_tissot',
              description: 'MayatSilicon Kernel source for Xiaomi Mi A1 (tissot)',
              stargazers_count: 14,
              updated_at: '2026-03-01T00:00:00Z'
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
          description: 'MayatSilicon Kernel source for Xiaomi Mi A1 (tissot)',
          stargazers_count: 14,
          forks_count: 3,
          fork: false,
          archived: false,
          default_branch: 'main',
          language: 'C',
          updated_at: '2026-03-01T00:00:00Z',
          pushed_at: '2026-03-01T00:00:00Z'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u === 'https://api.github.com/repos/mayatsilicon/kernel_xiaomi_tissot/readme') {
      return new Response(
        JSON.stringify({
          content: Buffer.from('# MayatSilicon Kernel\nCustom kernel for Xiaomi Mi A1 (tissot).', 'utf8').toString('base64')
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.startsWith('https://api.github.com/repos/mayatsilicon/kernel_xiaomi_tissot/releases')) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.includes('api.github.com/search/users')) {
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.includes('gitlab.com/api/v4/projects')) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.includes('reddit.com/search.json')) {
      return new Response(JSON.stringify({ data: { children: [] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.includes('t.me/s/mayatsilicon')) {
      return new Response('<html><head><title>MayatSilicon</title></head><body></body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' }
      });
    }
    return new Response('Not Found', { status: 404 });
  };

  const res = await runUnifiedResearchOrchestrator({
    prompt: 'Siapa itu MayatSilicon di Telegram dan GitHub?',
    env: {
      LANGSEARCH_API_KEY: 'ls_test_key',
      ENABLE_PLATFORM_FALLBACK: 'true',
      SILENCE_RESEARCH_TRACE: 'true'
    },
    fetchImpl
  });

  assert.equal(res.webSearch.status, 'ok');
  assert.ok(res.webSearch.sources.some((s) => s.url.includes('github.com/mayatsilicon/kernel_xiaomi_tissot')));
  assert.ok(res.researchTrace);
});

// ============================================================================
// PART A — LIVE INTERNET INTEGRATION (PUBLIC NON-KEYED ENDPOINTS, HONEST CHECK)
// ============================================================================

test('Research V2 [Live Network Check]: Live GitHub public API & Cloudflare Docs page reading', async (t) => {
  clearWebsiteReaderCache();
  let ghRes;
  try {
    ghRes = await executeGitHubResearch({
      searchQuery: 'cloudflare workers',
      fetchImpl: globalThis.fetch
    });
  } catch (err) {
    t.skip(`Outbound network unavailable in container: ${err?.message}`);
    return;
  }

  if (!ghRes.ok) {
    t.skip(`Outbound GitHub API unavailable/restricted in container sandbox (searchStatus=${ghRes.searchStatus})`);
    return;
  }

  assert.equal(ghRes.ok, true);
  assert.ok(Array.isArray(ghRes.repos) && ghRes.repos.length >= 1, 'Expected at least 1 real GitHub repo hit');

  const docRes = await readWebPage('https://developers.cloudflare.com/workers/', {
    fetchImpl: globalThis.fetch,
    timeoutMs: 8000
  });
  if (!docRes.ok) {
    t.skip(`Live web page fetch unavailable in sandbox (${docRes.errorCode}: ${docRes.errorMessage})`);
    return;
  }
  assert.equal(docRes.ok, true);
  assert.ok(docRes.mainText.toLowerCase().includes('worker'));
});

// ============================================================================
// PART B — REAL LINUX TERMINAL SANDBOX + SECURITY + WS INTEGRATION
// ============================================================================

async function runCommandInSession(session, cmd, timeoutMs = 8000) {
  let out = '';
  let finishedState = null;
  let completedEntry = null;
  let fsDiff = null;

  const donePromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsub();
      reject(new Error(`Timeout waiting for command "${cmd}" (output=${JSON.stringify(out.slice(-200))})`));
    }, timeoutMs);

    const unsub = session.addListener({
      onOutput: (chunk) => {
        out += chunk;
      },
      onState: (st) => {
        if (!st.busy && completedEntry) {
          finishedState = st;
          clearTimeout(timer);
          unsub();
          resolve({ out, state: finishedState, entry: completedEntry, fsDiff });
        }
      },
      onCommandComplete: (entry) => {
        completedEntry = entry;
      },
      onFsSync: (diff) => {
        fsDiff = diff;
      }
    });
  });

  // Give shell prompt a brief tick if newly spawned
  session.writeInput(`${cmd}\r`);
  const result = await donePromise;
  return result;
}

test('Terminal Sandbox [Real Linux PTY]: Bash navigation, pipes, redirection, Python 3 execution, exit codes & fs_sync', async () => {
  const tmpSandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'ocong-term-unit-'));
  const manager = new TerminalSessionManager({
    TERMINAL_SANDBOX_BASE_DIR: tmpSandbox,
    TERMINAL_COMMAND_TIMEOUT: '10000',
    TERMINAL_MAX_OUTPUT_BYTES: '262144'
  });

  try {
    const session = manager.getOrCreateSession({
      userId: 101,
      projectId: 'proj_alpha',
      initialFiles: [
        { path: 'hello.txt', content: 'from_editor_initial\n' }
      ]
    });

    // Wait briefly for bash initial prompt ready
    await wait(350);

    // 1. Real Linux identity & OS checks (avoid whoami since ephemeral UIDs >= 100000 aren't in /etc/passwd)
    const sysInfo = await runCommandInSession(session, 'pwd && id -u && echo "USER=$USER" && uname -s');
    assert.equal(sysInfo.state.exitCode, 0);
    assert.ok(sysInfo.out.includes(path.join('u101', 'p_proj_alpha')));
    assert.ok(sysInfo.out.includes('USER=ocong'));
    assert.ok(sysInfo.out.includes('Linux'));
    if (typeof process.getuid === 'function' && process.getuid() === 0) {
      const uidLine = sysInfo.out.match(/\b(\d{6})\b/);
      assert.ok(uidLine && Number(uidLine[1]) >= 100000, `Expected non-root UID >= 100000, got output: ${sysInfo.out}`);
    }

    // 2. Verify initial synced editor file is present in sandbox
    const catInit = await runCommandInSession(session, 'cat hello.txt');
    assert.equal(catInit.state.exitCode, 0);
    assert.ok(catInit.out.includes('from_editor_initial'));

    // 3. Pipes, redirection, mkdir, cd, and bidirectional fs_sync back to project_files
    const pipeRes = await runCommandInSession(session, 'mkdir -p sub && echo "alpha beta" | tr a-z A-Z > sub/out.txt && cat sub/out.txt');
    assert.equal(pipeRes.state.exitCode, 0);
    assert.ok(pipeRes.out.includes('ALPHA BETA'));
    assert.ok(pipeRes.fsDiff && pipeRes.fsDiff.upserted.some((f) => f.path === 'sub/out.txt' && f.content.includes('ALPHA BETA')));

    // 4. Real Python 3 execution + file creation + non-zero exit code
    const pyVer = await runCommandInSession(session, 'python3 --version && python3 -c "print(6 * 7)"');
    assert.equal(pyVer.state.exitCode, 0);
    assert.ok(/Python 3\.\d+/.test(pyVer.out));
    assert.ok(pyVer.out.includes('42'));

    const pyScript = await runCommandInSession(
      session,
      'printf "import sys\\nprint(\\"PY_OK\\", sum([1, 2, 3]))\\n" > calc.py && python3 calc.py'
    );
    assert.equal(pyScript.state.exitCode, 0);
    assert.ok(pyScript.out.includes('PY_OK 6'));
    assert.ok(pyScript.fsDiff && pyScript.fsDiff.upserted.some((f) => f.path === 'calc.py'));

    const failExit = await runCommandInSession(session, 'python3 -c "import sys; sys.exit(42)"');
    assert.equal(failExit.state.exitCode, 42);

    // 5. Interactive Python stdin()
    let sawPrompt = false;
    let interactiveOut = '';
    const interactiveDone = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Interactive stdin timeout')), 6000);
      const unsub = session.addListener({
        onOutput: (chunk) => {
          interactiveOut += chunk;
          if (!sawPrompt && interactiveOut.includes('NAME_PROMPT:')) {
            sawPrompt = true;
            session.writeInput('OcongUser\r');
          }
        },
        onState: (st) => {
          if (sawPrompt && !st.busy) {
            clearTimeout(timer);
            unsub();
            resolve();
          }
        }
      });
    });
    session.writeInput('python3 -c "n = input(\'NAME_PROMPT:\'); print(\'GREET:\' + n)"\r');
    await interactiveDone;
    assert.ok(interactiveOut.includes('GREET:OcongUser'));

    // 6. Real streaming + Ctrl+C SIGINT interrupting infinite loop
    let loopOut = '';
    let interrupted = false;
    const sigintDone = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('SIGINT interrupt timeout')), 6000);
      const unsub = session.addListener({
        onOutput: (chunk) => {
          loopOut += chunk;
          if (!interrupted && loopOut.includes('TICK_1')) {
            interrupted = true;
            session.sendSignal('SIGINT');
          }
        },
        onState: (st) => {
          if (interrupted && !st.busy) {
            clearTimeout(timer);
            unsub();
            resolve(st);
          }
        }
      });
    });
    session.writeInput('python3 -c "import time; [print(f\'TICK_{i}\', flush=True) or time.sleep(0.1) for i in range(100)]"\r');
    const sigState = await sigintDone;
    assert.equal(sigState.busy, false);
    assert.ok(loopOut.includes('TICK_1'));

    // 7. Editor -> Sandbox sync updates file inside running Bash
    session.syncProjectFilesToSandbox([{ path: 'hello.txt', content: 'updated_from_editor\n' }], false);
    const catUpdated = await runCommandInSession(session, 'cat hello.txt');
    assert.ok(catUpdated.out.includes('updated_from_editor'));
  } finally {
    manager.shutdown();
    fs.rmSync(tmpSandbox, { recursive: true, force: true });
  }
});

test('Terminal Sandbox [Security & Watchdog]: Confinement, symlink escape block, zero leaked host secrets, timeout & cross-user isolation', async () => {
  const tmpSandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'ocong-term-sec-'));
  const secretSentinel = 'TEST_HOST_SECRET_DO_NOT_LEAK_987654';
  const prevSentinel = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = secretSentinel;

  const manager = new TerminalSessionManager({
    TERMINAL_SANDBOX_BASE_DIR: tmpSandbox,
    TERMINAL_COMMAND_TIMEOUT: '2000'
  });

  try {
    const s1 = manager.getOrCreateSession({ userId: 201, projectId: 'sec_proj' });
    const s2 = manager.getOrCreateSession({ userId: 202, projectId: 'other_proj' });
    await wait(350);

    // 1. Child env must NEVER leak host secrets
    const envCheck = await runCommandInSession(s1, 'env');
    assert.equal(envCheck.state.exitCode, 0);
    assert.ok(!envCheck.out.includes(secretSentinel), 'Child shell env leaked OPENAI_API_KEY!');
    assert.ok(!envCheck.out.includes('JWT_SECRET'));

    // 2. cd confinement outside sandbox is rejected and snaps back
    const cdCheck = await runCommandInSession(s1, 'cd /etc; pwd');
    assert.ok(cdCheck.out.includes('access restricted to project sandbox'));
    assert.ok(cdCheck.out.includes(path.join('u201', 'p_sec_proj')));

    // 3. Path traversal & symlink escape blocked by safeResolveInSandbox
    assert.throws(() => safeResolveInSandbox(s1.projectDir, '../../etc/passwd'), /Invalid|forbidden/i);
    assert.throws(() => safeResolveInSandbox(s1.projectDir, '../other/file.txt'), /Invalid|forbidden/i);

    const symlinkPath = path.join(s1.projectDir, 'evil_link');
    fs.symlinkSync('/etc/passwd', symlinkPath);
    assert.throws(() => safeResolveInSandbox(s1.projectDir, 'evil_link'), /Symlink escape/i);
    fs.unlinkSync(symlinkPath);

    // 4. Cross-user directory isolation (uid 100201 cannot read u202's 0700 folder when running as root)
    fs.writeFileSync(path.join(s2.projectDir, 'private.txt'), 'TOP_SECRET_U202');
    if (typeof process.getuid === 'function' && process.getuid() === 0) {
      fs.chownSync(path.join(s2.projectDir, 'private.txt'), 100202, 100202);
      const readOther = await runCommandInSession(s1, `cat ${JSON.stringify(path.join(s2.projectDir, 'private.txt'))}`);
      assert.notEqual(readOther.state.exitCode, 0);
      assert.ok(/Permission denied/i.test(readOther.out));
    }

    // 5. History secret scrubber blocks sensitive credentials from DB storage
    assert.equal(filterSensitiveHistoryCommand('export OPENAI_API_KEY=sk-abcdefghijklmnop'), '[redacted sensitive command]');
    assert.equal(filterSensitiveHistoryCommand('python3 app.py'), 'python3 app.py');

    // 6. Command timeout watchdog (TERMINAL_COMMAND_TIMEOUT = 2000ms) interrupts long sleep
    let timeoutOut = '';
    const timedOut = await new Promise((resolve, reject) => {
      const hardTimer = setTimeout(() => reject(new Error('Watchdog did not fire in time')), 7000);
      const unsub = s1.addListener({
        onOutput: (chunk) => {
          timeoutOut += chunk;
        },
        onState: (st) => {
          if (!st.busy && timeoutOut.includes('timed out')) {
            clearTimeout(hardTimer);
            unsub();
            resolve(st);
          }
        }
      });
      s1.writeInput('sleep 30\r');
    });
    assert.equal(timedOut.busy, false);
    assert.ok(timeoutOut.includes('Command timed out'));
  } finally {
    if (prevSentinel === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevSentinel;
    manager.shutdown();
    fs.rmSync(tmpSandbox, { recursive: true, force: true });
  }
});

test('Terminal HTTP + WebSocket Integration: End-to-end authenticated PTY WebSocket, SQLite project_files sync, terminal_history & 401/404 isolation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocong-ws-e2e-'));
  fs.chmodSync(tmpDir, 0o711);
  const db = new DatabaseSync(path.join(tmpDir, 'test.db'));
  db.exec(fs.readFileSync(path.resolve('chat-ocong/backend/schema.sql'), 'utf8'));

  db.prepare('INSERT INTO users (id, email, username, password_hash, plan) VALUES (?, ?, ?, ?, ?)').run(1, 'owner@test.local', 'owner', 'pbkdf2$100000$aa$bb', 'free');
  db.prepare('INSERT INTO users (id, email, username, password_hash, plan) VALUES (?, ?, ?, ?, ?)').run(2, 'other@test.local', 'other', 'pbkdf2$100000$aa$bb', 'free');
  db.prepare('INSERT INTO projects (id, user_id, name, entry_file) VALUES (?, ?, ?, ?)').run('proj_1', 1, 'Demo', 'main.py');
  db.prepare('INSERT INTO project_files (id, project_id, user_id, path, content, language, size_bytes) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    'pf_1', 'proj_1', 1, 'main.py', 'print("FROM_DB")\n', 'python', 17
  );

  const secret = 'test_jwt_secret_for_ws_e2e_123456';
  const signToken = (sub) => {
    const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const p = Buffer.from(JSON.stringify({ sub, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url');
    return `${h}.${p}.${sig}`;
  };
  const verifyToken = (tok) => {
    try {
      const [h, p, s] = String(tok || '').split('.');
      const exp = crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url');
      if (exp !== s) return null;
      return JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
  };

  const manager = new TerminalSessionManager({ TERMINAL_SANDBOX_BASE_DIR: path.join(tmpDir, 'sandboxes') });
  const app = express();
  app.use(express.json());

  app.post('/api/terminal/session', (req, res) => {
    const payload = verifyToken((req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
    if (!payload) return res.status(401).json({ error: 'Unauthorized' });
    const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(String(req.body?.projectId || ''), payload.sub);
    if (!proj) return res.status(404).json({ error: 'Not found' });
    const files = db.prepare('SELECT id, path, content, language, size_bytes FROM project_files WHERE project_id = ? AND user_id = ?').all(proj.id, payload.sub);
    const sess = manager.getOrCreateSession({ userId: payload.sub, projectId: proj.id, initialFiles: files });
    res.json({ ok: true, sessionId: sess.sessionId, cwd: sess.cwd, exitCode: sess.lastExitCode, busy: sess.busy });
  });

  app.get('/api/terminal/history', (req, res) => {
    const payload = verifyToken((req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
    if (!payload) return res.status(401).json({ error: 'Unauthorized' });
    const rows = db.prepare('SELECT command, cwd, exit_code FROM terminal_history WHERE user_id = ? AND project_id = ? ORDER BY rowid ASC').all(payload.sub, String(req.query.projectId || ''));
    res.json({ ok: true, history: rows });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname !== '/api/terminal/ws') return socket.destroy();
    const payload = verifyToken(u.searchParams.get('token'));
    if (!payload) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      return socket.destroy();
    }
    const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(u.searchParams.get('projectId'), payload.sub);
    if (!proj) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      return socket.destroy();
    }
    const files = db.prepare('SELECT id, path, content, language, size_bytes FROM project_files WHERE project_id = ? AND user_id = ?').all(proj.id, payload.sub);
    wss.handleUpgrade(req, socket, head, (wsConn) => {
      const sess = manager.getOrCreateSession({ userId: payload.sub, projectId: proj.id, initialFiles: files });
      const sendWs = (o) => wsConn.readyState === WebSocket.OPEN && wsConn.send(JSON.stringify(o));
      sendWs({ type: 'ready', cwd: sess.cwd, exitCode: sess.lastExitCode, busy: sess.busy });
      const unsub = sess.addListener({
        onOutput: (data) => sendWs({ type: 'output', data }),
        onState: (st) => sendWs({ type: 'state', ...st }),
        onFsSync: (diff) => {
          for (const f of diff.upserted) {
            db.prepare('INSERT INTO project_files (id, project_id, user_id, path, content, language, size_bytes) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(project_id, path) DO UPDATE SET content = excluded.content').run(
              `pf_${Date.now()}`, proj.id, payload.sub, f.path, f.content, detectLanguageFromPath(f.path), f.size_bytes
            );
          }
          sendWs({ type: 'fs_sync', ...diff });
        },
        onCommandComplete: (entry) => {
          const safe = filterSensitiveHistoryCommand(entry.command);
          if (safe) {
            db.prepare('INSERT INTO terminal_history (id, user_id, project_id, command, cwd, exit_code) VALUES (?, ?, ?, ?, ?, ?)').run(
              `th_${Date.now()}_${Math.random()}`, payload.sub, proj.id, safe, entry.cwd, entry.exitCode
            );
          }
        }
      }, true);
      wsConn.on('message', (raw) => {
        const m = JSON.parse(raw.toString());
        if (m.type === 'input') sess.writeInput(m.data);
      });
      wsConn.on('close', () => unsub());
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const ownerTok = signToken(1);
    const otherTok = signToken(2);

    // 1. Unauthenticated & cross-user WS / HTTP rejected
    const unauthHttp = await fetch(`http://127.0.0.1:${port}/api/terminal/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: 'proj_1' })
    });
    assert.equal(unauthHttp.status, 401);

    const otherHttp = await fetch(`http://127.0.0.1:${port}/api/terminal/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${otherTok}` },
      body: JSON.stringify({ projectId: 'proj_1' })
    });
    assert.equal(otherHttp.status, 404);

    // 2. Owner initializes session & runs python3 main.py + creates ws_out.txt over real WebSocket
    const okHttp = await fetch(`http://127.0.0.1:${port}/api/terminal/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerTok}` },
      body: JSON.stringify({ projectId: 'proj_1' })
    });
    assert.equal(okHttp.status, 200);

    await new Promise((resolve, reject) => {
      const wsClient = new WebSocket(`ws://127.0.0.1:${port}/api/terminal/ws?projectId=proj_1&token=${ownerTok}`);
      let accOut = '';
      let sawReady = false;
      let sawFsSync = false;
      let sawIdleAfterOutput = false;
      const timer = setTimeout(() => reject(new Error(`WS E2E timeout; out=${accOut} sawFsSync=${sawFsSync} sawIdle=${sawIdleAfterOutput}`)), 8000);

      const maybeFinish = () => {
        if (sawFsSync && sawIdleAfterOutput && accOut.includes('FROM_DB')) {
          clearTimeout(timer);
          wsClient.close();
          resolve();
        }
      };

      wsClient.on('message', (buf) => {
        const msg = JSON.parse(buf.toString());
        if (msg.type === 'ready' && !sawReady) {
          sawReady = true;
          setTimeout(() => {
            wsClient.send(JSON.stringify({ type: 'input', data: 'python3 main.py && echo "WS_SAVED" > ws_out.txt\r' }));
          }, 250);
        } else if (msg.type === 'output') {
          accOut += msg.data;
        } else if (msg.type === 'fs_sync' && msg.upserted?.some((f) => f.path === 'ws_out.txt')) {
          sawFsSync = true;
          maybeFinish();
        } else if (msg.type === 'state' && !msg.busy && accOut.includes('FROM_DB')) {
          sawIdleAfterOutput = true;
          maybeFinish();
        }
      });
      wsClient.on('error', reject);
    });

    // 3. Verify SQLite project_files & terminal_history persisted via WS events
    const createdRow = db.prepare('SELECT content FROM project_files WHERE project_id = ? AND path = ?').get('proj_1', 'ws_out.txt');
    assert.ok(createdRow && createdRow.content.includes('WS_SAVED'));

    const histRes = await fetch(`http://127.0.0.1:${port}/api/terminal/history?projectId=proj_1`, {
      headers: { Authorization: `Bearer ${ownerTok}` }
    });
    const histJson = await histRes.json();
    assert.equal(histRes.status, 200);
    assert.ok(histJson.history.some((h) => h.command.includes('python3 main.py')));
  } finally {
    manager.shutdown();
    for (const c of wss.clients) {
      try { c.terminate(); } catch {}
    }
    wss.close();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
