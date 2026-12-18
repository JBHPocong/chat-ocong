import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  WEB_UI_VERSION,
  BACKEND_API_VERSION,
  FEATURE_COMPAT_VERSION,
  MIN_NATIVE_VERSION_CODE,
  NATIVE_CAPABILITIES,
  SESSION_COOKIE_NAME,
  HYBRID_REQUESTED_WITH_VALUE,
  parseCookieString,
  getSessionTokenFromCookie,
  wantsCookieOnlyAuth,
  isHttpsRequest,
  buildSessionCookieHeader,
  buildClearSessionCookieHeaders,
  hasValidCookieCsrfCheck,
  normalizeCapabilities,
  isValidUiVersion,
  validateUiManifest,
  buildAppPlatformConfig
} from '../chat-ocong/backend/app-platform-config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIR = path.resolve(__dirname, '..');
const REPO_DIR = path.resolve(WEB_DIR, '..');
const FRONTEND_DIR = path.join(WEB_DIR, 'chat-ocong', 'frontend');
const APK_FALLBACK_DIR = path.join(REPO_DIR, 'apk', 'app', 'src', 'main', 'assets', 'web-fallback');

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

test('app-platform-config cookie & CSRF helpers enforce HttpOnly security', () => {
  const rawCookie = `foo=bar; ${SESSION_COOKIE_NAME}=${encodeURIComponent('eyJ.abc.def')}; theme=dark`;
  assert.equal(parseCookieString(rawCookie).foo, 'bar');
  assert.equal(getSessionTokenFromCookie(rawCookie), 'eyJ.abc.def');
  assert.equal(getSessionTokenFromCookie(''), '');

  assert.equal(wantsCookieOnlyAuth((h) => (h === 'x-ocong-auth-mode' ? 'cookie' : '')), true);
  assert.equal(wantsCookieOnlyAuth((h) => (h === 'x-ocong-auth-mode' ? 'HttpOnly' : '')), true);
  assert.equal(wantsCookieOnlyAuth((h) => (h === 'x-requested-with' ? HYBRID_REQUESTED_WITH_VALUE : '')), true);
  assert.equal(wantsCookieOnlyAuth(() => ''), false);

  assert.equal(isHttpsRequest({ forwardedProto: 'https, http', secure: false, url: '/api/me' }), true);
  assert.equal(isHttpsRequest({ forwardedProto: 'http', secure: false, url: 'https://example.com' }), false);
  assert.equal(isHttpsRequest({ forwardedProto: '', secure: true, url: '/api/me' }), true);
  assert.equal(isHttpsRequest({ forwardedProto: '', secure: false, url: 'https://example.com' }), true);

  const hybridSecure = buildSessionCookieHeader('tok.123', { secure: true, partitioned: false });
  assert.match(hybridSecure, /^ocong_session=tok\.123;/);
  assert.match(hybridSecure, /HttpOnly/);
  assert.match(hybridSecure, /Secure/);
  assert.match(hybridSecure, /SameSite=None/);
  assert.doesNotMatch(hybridSecure, /Partitioned/);

  const webPartitioned = buildSessionCookieHeader('tok.123', { secure: true, partitioned: true });
  assert.match(webPartitioned, /Partitioned/);

  const localCookie = buildSessionCookieHeader('tok.123', { secure: false });
  assert.match(localCookie, /SameSite=Lax/);
  assert.doesNotMatch(localCookie, /Secure/);

  const clearSecure = buildClearSessionCookieHeaders({ secure: true });
  assert.equal(clearSecure.length, 2);
  assert.ok(clearSecure.every((c) => c.includes('Max-Age=0') && c.includes('HttpOnly')));
  assert.ok(clearSecure.some((c) => c.includes('Partitioned')));

  const allow = (o) => o === 'https://chat-ocongai.netlify.app';
  assert.equal(hasValidCookieCsrfCheck({ method: 'GET', origin: '', isOriginAllowed: allow }), true);
  assert.equal(hasValidCookieCsrfCheck({ method: 'POST', origin: 'https://chat-ocongai.netlify.app', isOriginAllowed: allow }), true);
  assert.equal(hasValidCookieCsrfCheck({ method: 'POST', origin: 'https://evil.example', isOriginAllowed: allow }), false);
  assert.equal(hasValidCookieCsrfCheck({ method: 'POST', origin: '', requestedWith: '', isOriginAllowed: allow }), false);
  assert.equal(hasValidCookieCsrfCheck({ method: 'POST', origin: '', requestedWith: HYBRID_REQUESTED_WITH_VALUE, isOriginAllowed: allow }), true);
});

test('buildAppPlatformConfig computes compatibility, flags, navigation, and plugins', () => {
  const currentAndroid = buildAppPlatformConfig({
    platform: 'android-hybrid',
    nativeVersionCode: MIN_NATIVE_VERSION_CODE,
    nativeVersionName: '1.1',
    uiVersion: '2026.01.01-old',
    capabilities: NATIVE_CAPABILITIES.join(','),
    availablePlugins: [{ id: 'p1', name: 'Demo', version: '1.0.0', installed: true }]
  });
  assert.equal(currentAndroid.ok, true);
  assert.equal(currentAndroid.versions.webUiVersion, WEB_UI_VERSION);
  assert.equal(currentAndroid.versions.backendApiVersion, BACKEND_API_VERSION);
  assert.equal(currentAndroid.versions.featureCompatVersion, FEATURE_COMPAT_VERSION);
  assert.equal(currentAndroid.compatibility.requiresApkUpdate, false);
  assert.equal(currentAndroid.compatibility.shouldUpdateWebUi, true);
  assert.equal(currentAndroid.flags.localWorkspace, true);
  assert.equal(currentAndroid.plugins.installedCount, 1);

  const outdatedAndroid = buildAppPlatformConfig({
    platform: 'android-hybrid',
    nativeVersionCode: MIN_NATIVE_VERSION_CODE - 100,
    nativeVersionName: '1.0',
    uiVersion: '2026.01.01-old',
    capabilities: 'camera'
  });
  assert.equal(outdatedAndroid.compatibility.requiresApkUpdate, true);
  assert.equal(outdatedAndroid.compatibility.shouldUpdateWebUi, false);
  assert.equal(outdatedAndroid.flags.localWorkspace, false);
  assert.equal(outdatedAndroid.flags.cameraCapture, true); // has webFallback: true

  const overridden = buildAppPlatformConfig({
    platform: 'web',
    env: { APP_FEATURE_FLAGS_JSON: JSON.stringify({ gambar: false, plugins: { enabled: false } }) }
  });
  assert.equal(overridden.flags.gambar, false);
  assert.equal(overridden.navigation.find((n) => n.id === 'gambar')?.visible, false);
  assert.equal(overridden.navigation.find((n) => n.id === 'plugin')?.visible, false);

  assert.deepEqual(normalizeCapabilities('camera, unknownCap, camera, voice'), ['camera', 'voice']);
  assert.equal(isValidUiVersion('2026.12.18-hybrid.1'), true);
  assert.equal(isValidUiVersion('../evil'), false);
});

test('validateUiManifest rejects invalid or unsafe payloads', () => {
  const validSha = 'a'.repeat(64);
  assert.equal(validateUiManifest({ uiVersion: '1.0', entry: 'index.html', files: [{ path: 'index.html', sha256: validSha, size: 10 }] }).valid, true);
  assert.equal(validateUiManifest({ uiVersion: '1.0', entry: 'main.html', files: [{ path: 'index.html', sha256: validSha, size: 10 }] }).valid, false);
  assert.equal(validateUiManifest({ uiVersion: '1.0', entry: 'index.html', files: [{ path: '../x', sha256: validSha, size: 10 }] }).valid, false);
  assert.equal(validateUiManifest({ uiVersion: '1.0', entry: 'index.html', files: [{ path: 'app.js', sha256: validSha, size: 10 }] }).valid, false);
  assert.equal(validateUiManifest({ uiVersion: '1.0', entry: 'index.html', files: [{ path: 'index.html', sha256: 'bad', size: 10 }] }).valid, false);
});

test('native-bridge.js seals handshake nonce, strips Authorization, blocks secret storage, and handles routing', async () => {
  const storage = new Map([['chat_ocong_jwt', 'legacy-should-be-deleted']]);
  const sentMessages = [];
  const docClassList = new Set();
  const mockDocument = {
    readyState: 'complete',
    body: null,
    documentElement: { classList: { add: (c) => docClassList.add(c) } },
    getElementById: () => null,
    querySelector: () => null,
    createElement: () => ({
      className: '',
      textContent: '',
      setAttribute() {},
      appendChild() {},
      addEventListener() {},
      classList: { toggle() {} },
      style: {}
    }),
    addEventListener() {}
  };

  let authed = false;
  const openedFeatures = [];
  const enteredWorkspaces = [];
  const bridgeMock = {
    isAuthenticated: () => authed,
    handleHardwareBack: () => true,
    openFeatureView: (f) => openedFeatures.push(f),
    enterWorkspaceView: (pid) => enteredWorkspaces.push(pid)
  };

  const sandbox = {
    CHAT_OCONG_CONFIG: {
      UI_VERSION: WEB_UI_VERSION,
      API_VERSION: BACKEND_API_VERSION,
      FEATURE_COMPAT_VERSION,
      OFFICIAL_WEB_ORIGIN: 'https://chat-ocongai.netlify.app',
      API_BASE_URL: 'https://chat-ocong-worker.fadlan29fadillah.workers.dev'
    },
    ChatOcongBridge: bridgeMock,
    OcongNativeHost: {
      postMessage(raw) {
        sentMessages.push(JSON.parse(raw));
      }
    },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    },
    document: mockDocument,
    navigator: { onLine: true },
    location: { reload() {} },
    Headers,
    URL,
    URLSearchParams,
    Blob,
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    addEventListener() {},
    dispatchEvent() {},
    setTimeout,
    clearTimeout,
    fetch: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    atob: (s) => Buffer.from(s, 'base64').toString('binary')
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const code = fs.readFileSync(path.join(FRONTEND_DIR, 'native-bridge.js'), 'utf8');
  vm.runInNewContext(code, sandbox, { filename: 'native-bridge.js' });

  assert.equal(Object.isFrozen(sandbox.OcongHybrid), true);
  assert.equal(sandbox.__OCONG_NATIVE_HANDSHAKE__({ nonce: 'short' }), false);

  const validNonce = 'a'.repeat(64);
  const accepted = sandbox.__OCONG_NATIVE_HANDSHAKE__({
    nonce: validNonce,
    platform: 'android-hybrid',
    nativeVersionCode: 10100,
    nativeVersionName: '1.1',
    uiVersion: WEB_UI_VERSION,
    capabilities: ['camera', 'voice']
  });
  assert.equal(accepted, true);
  assert.equal('__OCONG_NATIVE_HANDSHAKE__' in sandbox, false);
  assert.equal(storage.has('chat_ocong_jwt'), false);
  assert.equal(docClassList.has('is-android-hybrid'), true);
  assert.equal(sandbox.OcongHybrid.isReady(), true);
  assert.equal(JSON.stringify(sandbox.OcongHybrid.getHostInfo()).includes(validNonce), false);

  // Cookie-only fetch & XHR helpers strip Authorization
  const fetchOpts = sandbox.OcongHybrid.buildAuthFetchOptions(
    { method: 'POST', headers: { Authorization: 'Bearer should-strip' } },
    'should-not-use'
  );
  assert.equal(fetchOpts.credentials, 'include');
  assert.equal(fetchOpts.headers.get('Authorization'), null);
  assert.equal(fetchOpts.headers.get('X-Ocong-Auth-Mode'), 'cookie');
  assert.equal(fetchOpts.headers.get('X-Requested-With'), HYBRID_REQUESTED_WITH_VALUE);

  const xhrHeaders = {};
  const fakeXhr = { withCredentials: false, setRequestHeader: (k, v) => { xhrHeaders[k] = v; } };
  sandbox.OcongHybrid.applyXhrAuth(fakeXhr, 'should-not-use');
  assert.equal(fakeXhr.withCredentials, true);
  assert.equal(xhrHeaders['X-Ocong-Auth-Mode'], 'cookie');
  assert.equal(xhrHeaders.Authorization, undefined);

  // Secret storage key denylist
  assert.throws(() => sandbox.OcongHybrid.secureStorage.set('chat_ocong_jwt', 'x'), /sensitif/i);
  assert.throws(() => sandbox.OcongHybrid.secureStorage.get('api_key'), /sensitif/i);

  // RPC invoke verifies nonce and ignores spoofed response
  sentMessages.length = 0;
  const infoPromise = sandbox.OcongHybrid.app.getInfo();
  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0].nonce, validNonce);
  assert.equal(sentMessages[0].method, 'app.getInfo');

  sandbox.__ocongReceiveNativeMessage({ type: 'response', id: sentMessages[0].id, nonce: 'b'.repeat(64), ok: true, data: { spoofed: true } });
  sandbox.__ocongReceiveNativeMessage({ type: 'response', id: sentMessages[0].id, nonce: validNonce, ok: true, data: { nativeVersionCode: 10100 } });
  const info = await infoPromise;
  assert.deepEqual(info, { nativeVersionCode: 10100 });

  // Hardware back handler
  sentMessages.length = 0;
  sandbox.__ocongReceiveNativeMessage({ type: 'event', nonce: validNonce, event: 'app:back-pressed', data: { requestId: 'bk1' } });
  assert.equal(sentMessages.some((m) => m.method === 'app.notifyBackHandled' && m.params.requestId === 'bk1' && m.params.handled === true), true);

  // Deep links queue until authenticated & ignore untrusted origins
  sandbox.OcongHybrid.app.markUiReady();
  sandbox.__ocongReceiveNativeMessage({ type: 'event', nonce: validNonce, event: 'app:deep-link', data: { url: 'chatocong://workspace?projectId=p99' } });
  sandbox.__ocongReceiveNativeMessage({ type: 'event', nonce: validNonce, event: 'app:deep-link', data: { url: 'https://evil.example/workspace' } });
  assert.deepEqual(enteredWorkspaces, []);
  authed = true;
  sandbox.OcongHybrid.app.flushPendingActions();
  assert.deepEqual(enteredWorkspaces, ['p99']);

  sandbox.__ocongReceiveNativeMessage({ type: 'event', nonce: validNonce, event: 'app:deep-link', data: { url: 'chatocong://mcp' } });
  assert.deepEqual(openedFeatures, ['mcp']);
});

test('ui-manifest.json and apk/app/src/main/assets/web-fallback are synchronized with matching SHA-256', () => {
  const manifestPath = path.join(FRONTEND_DIR, 'ui-manifest.json');
  assert.equal(fs.existsSync(manifestPath), true, 'web/chat-ocong/frontend/ui-manifest.json must exist');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const check = validateUiManifest(manifest);
  assert.equal(check.valid, true, check.reason);
  assert.equal(manifest.uiVersion, WEB_UI_VERSION);

  const paths = new Set(manifest.files.map((f) => f.path));
  assert.equal(paths.has('index.html'), true);
  assert.equal(paths.has('native-bridge.js'), true);
  assert.equal(paths.has('script.js'), true);
  assert.equal(paths.has('workspace.js'), true);
  assert.equal(paths.has('plugin-mcp.js'), true);

  for (const entry of manifest.files) {
    const srcFile = path.join(FRONTEND_DIR, entry.path);
    const apkFile = path.join(APK_FALLBACK_DIR, entry.path);
    assert.equal(fs.existsSync(srcFile), true, `Missing frontend file: ${entry.path}`);
    assert.equal(fs.existsSync(apkFile), true, `Missing APK fallback file: ${entry.path}`);
    assert.equal(fs.statSync(srcFile).size, entry.size, `Size mismatch frontend: ${entry.path}`);
    assert.equal(fs.statSync(apkFile).size, entry.size, `Size mismatch APK fallback: ${entry.path}`);
    assert.equal(sha256File(srcFile), entry.sha256, `SHA-256 mismatch frontend: ${entry.path}`);
    assert.equal(sha256File(apkFile), entry.sha256, `SHA-256 mismatch APK fallback: ${entry.path}`);
  }
});

test('Cloudflare Worker bundles cleanly with app-platform-config.js', () => {
  const esbuildBin = path.join(WEB_DIR, 'node_modules', '.bin', 'esbuild');
  const workerEntry = path.join(WEB_DIR, 'chat-ocong', 'backend', 'worker.js');
  const out = execFileSync(
    esbuildBin,
    [workerEntry, '--bundle', '--format=esm', '--platform=browser'],
    { cwd: WEB_DIR, maxBuffer: 25 * 1024 * 1024 }
  );
  assert.ok(out.length > 1000, 'Expected non-empty bundled worker output');
});
