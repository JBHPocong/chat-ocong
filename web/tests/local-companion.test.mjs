import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildDefaultShellArgs,
  createCompanionServer,
  detectOsShell
} from '../local-companion/server.mjs';

test('detectOsShell selects Linux shell in priority order ($SHELL -> bash -> zsh -> sh)', () => {
  const withShellEnv = detectOsShell({
    platform: 'linux',
    env: { SHELL: '/usr/bin/zsh' },
    existsFn: (p) => ['/usr/bin/zsh', '/bin/bash', '/bin/sh'].includes(p),
    findOnPath: () => ''
  });
  assert.equal(withShellEnv.platform, 'linux');
  assert.equal(withShellEnv.name, 'zsh');
  assert.equal(withShellEnv.path, '/usr/bin/zsh');
  assert.equal(withShellEnv.available, true);

  const fallbackBash = detectOsShell({
    platform: 'linux',
    env: { SHELL: '/nonexistent/shell' },
    existsFn: (p) => p === '/bin/bash',
    findOnPath: () => ''
  });
  assert.equal(fallbackBash.name, 'bash');
  assert.equal(fallbackBash.path, '/bin/bash');
});

test('detectOsShell selects macOS zsh/bash cleanly', () => {
  const darwin = detectOsShell({
    platform: 'darwin',
    env: {},
    existsFn: (p) => ['/bin/zsh', '/bin/bash'].includes(p),
    findOnPath: () => ''
  });
  assert.equal(darwin.platform, 'darwin');
  assert.equal(darwin.name, 'zsh');
  assert.equal(darwin.path, '/bin/zsh');
  assert.deepEqual(buildDefaultShellArgs('darwin', '/bin/zsh'), ['-i']);
});

test('detectOsShell selects Windows native shells (pwsh -> powershell -> cmd), never bash', () => {
  const pwsh = detectOsShell({
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows' },
    existsFn: (p) => p === 'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
    findOnPath: () => ''
  });
  assert.equal(pwsh.platform, 'win32');
  assert.equal(pwsh.name, 'pwsh');
  assert.deepEqual(buildDefaultShellArgs('win32', pwsh.path), ['-NoLogo', '-NoExit']);

  const powershell = detectOsShell({
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows' },
    existsFn: (p) => p === 'C:\\Windows/System32/WindowsPowerShell/v1.0/powershell.exe'
      || p === 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    findOnPath: () => ''
  });
  assert.equal(powershell.name, 'powershell');

  const cmd = detectOsShell({
    platform: 'win32',
    env: { COMSPEC: 'C:\\Windows\\System32\\cmd.exe' },
    existsFn: (p) => p === 'C:\\Windows\\System32\\cmd.exe',
    findOnPath: () => ''
  });
  assert.equal(cmd.name, 'cmd');
  assert.deepEqual(buildDefaultShellArgs('win32', cmd.path), ['/Q']);
});

test('createCompanionServer rejects non-loopback hosts', () => {
  assert.throws(() => createCompanionServer({ host: '0.0.0.0', consent: true }), /loopback/i);
  assert.throws(() => createCompanionServer({ host: '192.168.1.10', consent: true }), /loopback/i);
});

test('companion enforces origin allowlist, consent, and pairing token', async () => {
  const origin = 'http://localhost:3000';
  const noConsent = createCompanionServer({
    host: '127.0.0.1',
    consent: false,
    token: 'test-token-123456',
    allowedOrigins: [origin]
  });

  await new Promise((resolve) => noConsent.server.listen(0, '127.0.0.1', resolve));
  const { port } = noConsent.server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const health = await fetch(`${base}/health`, { headers: { Origin: origin } });
    assert.equal(health.status, 200);
    const healthJson = await health.json();
    assert.equal(healthJson.consentGranted, false);

    const badOrigin = await fetch(`${base}/sessions`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example', Authorization: 'Bearer test-token-123456' }
    });
    assert.equal(badOrigin.status, 403);

    const deniedConsent = await fetch(`${base}/sessions`, {
      method: 'POST',
      headers: { Origin: origin, Authorization: 'Bearer test-token-123456' }
    });
    assert.equal(deniedConsent.status, 403);
    const consentBody = await deniedConsent.json();
    assert.equal(consentBody.errorCode, 'PERMISSION_REQUIRED');
  } finally {
    noConsent.shutdown();
  }
});

test('companion executes real OS shell session over loopback with auth and cleanup', async () => {
  const origin = 'http://localhost:3000';
  const companion = createCompanionServer({
    host: '127.0.0.1',
    consent: true,
    token: 'secret-pair-token-abcdef',
    allowedOrigins: [origin]
  });

  await new Promise((resolve) => companion.server.listen(0, '127.0.0.1', resolve));
  const { port } = companion.server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const unauth = await fetch(`${base}/sessions`, {
      method: 'POST',
      headers: { Origin: origin, Authorization: 'Bearer wrong-token' }
    });
    assert.equal(unauth.status, 401);

    const created = await fetch(`${base}/sessions`, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        Authorization: 'Bearer secret-pair-token-abcdef'
      },
      body: JSON.stringify({ cols: 80, rows: 24 })
    });
    assert.equal(created.status, 201);
    const sess = await created.json();
    assert.ok(sess.sessionId);
    assert.equal(sess.platform, process.platform);

    const marker = `OCONG_OK_${Date.now()}`;
    const sendRes = await fetch(`${base}/sessions/${sess.sessionId}/input`, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        Authorization: 'Bearer secret-pair-token-abcdef'
      },
      body: JSON.stringify({ data: `echo ${marker}\n` })
    });
    assert.equal(sendRes.status, 200);

    let collected = '';
    for (let i = 0; i < 20; i++) {
      const outRes = await fetch(`${base}/sessions/${sess.sessionId}/output?since=0`, {
        headers: { Origin: origin, Authorization: 'Bearer secret-pair-token-abcdef' }
      });
      assert.equal(outRes.status, 200);
      const out = await outRes.json();
      collected = out.data || '';
      if (collected.includes(marker)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(collected.includes(marker), `Expected shell output to contain ${marker}, got: ${collected}`);

    const resizeRes = await fetch(`${base}/sessions/${sess.sessionId}/resize`, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        Authorization: 'Bearer secret-pair-token-abcdef'
      },
      body: JSON.stringify({ cols: 100, rows: 30 })
    });
    assert.equal(resizeRes.status, 200);

    const delRes = await fetch(`${base}/sessions/${sess.sessionId}`, {
      method: 'DELETE',
      headers: { Origin: origin, Authorization: 'Bearer secret-pair-token-abcdef' }
    });
    assert.equal(delRes.status, 200);
  } finally {
    companion.shutdown();
  }
});
