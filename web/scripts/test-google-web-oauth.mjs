import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import workerModule from '../chat-ocong/backend/worker.js';

const WEB_CLIENT_ID = '490492976996-lfjolc5n6j0u1ftq18k28oefgondu8j7.apps.googleusercontent.com';
const ANDROID_CLIENT_ID = '490492976996-f9j2cdltlghl5bvrm582qb870c8tacm9.apps.googleusercontent.com';
const TEST_JWT_SECRET = 'test-jwt-secret-ocong-google-oauth-0123456789';
const TEST_CLIENT_SECRET = 'GOCSPX-test-secret-never-exposed-to-frontend';
const WORKER_ORIGIN = 'https://chat-ocong-worker.fadlan29fadillah.workers.dev';
const WEBSITE_ORIGIN = 'https://chat-ocongai.netlify.app';

function createD1SqliteMock() {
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
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_uid ON users(google_uid) WHERE google_uid IS NOT NULL;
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
          const stmt = sqlite.prepare(sql);
          const row = stmt.get(...boundParams);
          return row === undefined ? null : row;
        },
        async all() {
          const stmt = sqlite.prepare(sql);
          const rows = stmt.all(...boundParams);
          return { results: Array.isArray(rows) ? rows : [] };
        },
        async run() {
          const stmt = sqlite.prepare(sql);
          const info = stmt.run(...boundParams);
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

function makeFakeJwtWithPayload(payloadObj) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  return `${header}.${payload}.fake_google_sig`;
}

function extractCallbackPostMessagePayload(html) {
  const match = String(html || '').match(/<script type="application\/json" id="oauth-result">([\s\S]*?)<\/script>/i);
  assert.ok(match, 'Callback HTML must embed #oauth-result JSON');
  const unescaped = match[1]
    .replace(/\\u003c/gi, '<')
    .replace(/\\u003e/gi, '>')
    .replace(/\\u0026/gi, '&');
  return JSON.parse(unescaped);
}

function makeWorkerEnv(db, overrides = {}) {
  return {
    DB: db,
    JWT_SECRET: TEST_JWT_SECRET,
    ALLOWED_ORIGIN: WEBSITE_ORIGIN,
    GOOGLE_WEB_CLIENT_ID: WEB_CLIENT_ID,
    GOOGLE_CLIENT_ID: ANDROID_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: TEST_CLIENT_SECRET,
    ADMIN_EMAILS: 'fadlan29fadillah@gmail.com',
    ...overrides
  };
}

test('Google OAuth config: wrangler.toml sets separated GOOGLE_WEB_CLIENT_ID & GOOGLE_ANDROID_CLIENT_ID, server.ts exposes native & web endpoints, & frontend never exposes secrets', () => {
  const wranglerPath = path.resolve(process.cwd(), 'chat-ocong/backend/wrangler.toml');
  const wranglerToml = fs.readFileSync(wranglerPath, 'utf8');
  assert.match(wranglerToml, new RegExp(`GOOGLE_WEB_CLIENT_ID\\s*=\\s*"${WEB_CLIENT_ID.replace(/\./g, '\\.')}"`));
  assert.match(wranglerToml, new RegExp(`GOOGLE_ANDROID_CLIENT_ID\\s*=\\s*"${ANDROID_CLIENT_ID.replace(/\./g, '\\.')}"`));

  const serverPath = path.resolve(process.cwd(), 'server.ts');
  const serverSrc = fs.readFileSync(serverPath, 'utf8');
  assert.match(serverSrc, /function getGoogleWebOAuthConfig/);
  assert.match(serverSrc, /function getGoogleAndroidOAuthConfig/);
  assert.match(serverSrc, /app\.post\('\/api\/auth\/google\/native'/);

  const scriptPath = path.resolve(process.cwd(), 'chat-ocong/frontend/script.js');
  const scriptSrc = fs.readFileSync(scriptPath, 'utf8');
  assert.ok(!scriptSrc.includes(ANDROID_CLIENT_ID), 'Frontend must NOT contain Android Client ID');
  assert.ok(!scriptSrc.includes('GOCSPX-'), 'Frontend must NEVER contain Google Client Secret');
});

test('Google Web OAuth rejects merged multi-ID strings and rejects Android Client ID when set as GOOGLE_WEB_CLIENT_ID', async () => {
  const db = createD1SqliteMock();
  try {
    // 1. Merged two Client IDs in one string must be rejected
    const mergedEnv = makeWorkerEnv(db, {
      GOOGLE_WEB_CLIENT_ID: `${WEB_CLIENT_ID},${ANDROID_CLIENT_ID}`
    });
    const resMerged = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/auth/google/url?mode=login&clientOrigin=${encodeURIComponent(WEBSITE_ORIGIN)}`, {
        headers: { Origin: WEBSITE_ORIGIN }
      }),
      mergedEnv,
      {}
    );
    assert.equal(resMerged.status, 503);

    // 2. Android Client ID explicitly placed into GOOGLE_WEB_CLIENT_ID must be rejected
    const androidAsWebEnv = makeWorkerEnv(db, {
      GOOGLE_WEB_CLIENT_ID: ANDROID_CLIENT_ID
    });
    const resAndroidAsWeb = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/auth/google/url?mode=login&clientOrigin=${encodeURIComponent(WEBSITE_ORIGIN)}`, {
        headers: { Origin: WEBSITE_ORIGIN }
      }),
      androidAsWebEnv,
      {}
    );
    assert.equal(resAndroidAsWeb.status, 503);

    // 3. Even if GOOGLE_WEB_CLIENT_ID is omitted and GOOGLE_CLIENT_ID holds Android Client ID,
    // website automatically isolates itself and uses Web Client ID (never Android Client ID!)
    const legacyAndroidEnv = makeWorkerEnv(db, {
      GOOGLE_WEB_CLIENT_ID: '',
      GOOGLE_CLIENT_ID: ANDROID_CLIENT_ID
    });
    const resFallbackWeb = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/auth/google/url?mode=login&clientOrigin=${encodeURIComponent(WEBSITE_ORIGIN)}`, {
        headers: { Origin: WEBSITE_ORIGIN }
      }),
      legacyAndroidEnv,
      {}
    );
    assert.equal(resFallbackWeb.status, 200);
    const data = await resFallbackWeb.json();
    const authUrl = new URL(data.url);
    assert.equal(authUrl.searchParams.get('client_id'), WEB_CLIENT_ID);
  } finally {
    db.sqlite.close();
  }
});

test('Website Google Authorization Code Flow E2E: /url -> /callback -> user creation -> JWT -> /api/me -> refresh token', async () => {
  const db = createD1SqliteMock();
  const env = makeWorkerEnv(db);
  const prevFetch = globalThis.fetch;

  let capturedTokenBody = null;
  const mockSub = 'google-sub-website-user-001';
  const mockEmail = 'webuser@gmail.com';

  try {
    // Step 1: Request Authorization Code URL from Worker
    const urlRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/auth/google/url?mode=login&clientOrigin=${encodeURIComponent(WEBSITE_ORIGIN)}`, {
        headers: { Origin: WEBSITE_ORIGIN }
      }),
      env,
      {}
    );
    assert.equal(urlRes.status, 200);
    const urlJson = await urlRes.json();
    assert.ok(urlJson.url, 'Must return Google OAuth URL');
    assert.ok(!urlJson.url.includes(TEST_CLIENT_SECRET), 'Client Secret must NEVER appear in OAuth URL');

    const authUrl = new URL(urlJson.url);
    assert.equal(authUrl.origin, 'https://accounts.google.com');
    assert.equal(authUrl.pathname, '/o/oauth2/v2/auth');
    assert.equal(authUrl.searchParams.get('client_id'), WEB_CLIENT_ID);
    assert.equal(authUrl.searchParams.get('redirect_uri'), `${WORKER_ORIGIN}/api/auth/google/callback`);
    assert.equal(authUrl.searchParams.get('response_type'), 'code');
    assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(authUrl.searchParams.get('code_challenge'));
    assert.ok(authUrl.searchParams.get('state'));
    assert.ok(authUrl.searchParams.get('nonce'));

    const stateParam = authUrl.searchParams.get('state');
    const nonceParam = authUrl.searchParams.get('nonce');
    const expFuture = Math.floor(Date.now() / 1000) + 3600;
    const fakeIdToken = makeFakeJwtWithPayload({
      aud: WEB_CLIENT_ID,
      azp: WEB_CLIENT_ID,
      iss: 'https://accounts.google.com',
      sub: mockSub,
      email: mockEmail,
      email_verified: true,
      nonce: nonceParam,
      exp: expFuture,
      name: 'Web Tester'
    });

    globalThis.fetch = async (input, init = {}) => {
      const target = String(input);
      if (target === 'https://oauth2.googleapis.com/token') {
        capturedTokenBody = new URLSearchParams(String(init.body || ''));
        return new Response(JSON.stringify({
          access_token: 'mock-access-token',
          id_token: fakeIdToken,
          token_type: 'Bearer'
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (target.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
        return new Response(JSON.stringify({
          aud: WEB_CLIENT_ID,
          azp: WEB_CLIENT_ID,
          iss: 'https://accounts.google.com',
          sub: mockSub,
          email: mockEmail,
          email_verified: 'true',
          nonce: nonceParam,
          exp: String(expFuture),
          name: 'Web Tester',
          picture: 'https://lh3.googleusercontent.com/a/avatar-test'
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      throw new Error(`Unexpected fetch to ${target}`);
    };

    // Step 2: Simulate Google OAuth redirect callback
    const cbUrl = new URL(`${WORKER_ORIGIN}/api/auth/google/callback`);
    cbUrl.searchParams.set('code', '4/0AcvDMrMockAuthCode123');
    cbUrl.searchParams.set('state', stateParam);

    const cbRes = await workerModule.fetch(new Request(cbUrl.toString()), env, {});
    assert.equal(cbRes.status, 200);

    // Verify code exchange used Web Client ID + Client Secret + redirect_uri + PKCE verifier
    assert.ok(capturedTokenBody, 'Token exchange must have been invoked');
    assert.equal(capturedTokenBody.get('client_id'), WEB_CLIENT_ID);
    assert.equal(capturedTokenBody.get('client_secret'), TEST_CLIENT_SECRET);
    assert.equal(capturedTokenBody.get('redirect_uri'), `${WORKER_ORIGIN}/api/auth/google/callback`);
    assert.equal(capturedTokenBody.get('grant_type'), 'authorization_code');
    assert.ok(capturedTokenBody.get('code_verifier'), 'PKCE code_verifier must be sent');

    const cbHtml = await cbRes.text();
    const { targetOrigin, payload } = extractCallbackPostMessagePayload(cbHtml);
    assert.equal(targetOrigin, WEBSITE_ORIGIN);
    assert.equal(payload.source, 'ocong-google-auth');
    assert.equal(payload.ok, true);
    assert.equal(payload.isNewUser, true);
    assert.ok(payload.token, 'JWT session token must be generated');
    assert.equal(payload.user.email, mockEmail);
    assert.equal(payload.user.auth_provider, 'google');
    assert.equal(payload.user.plan, 'free');

    // Step 3: Verify account persisted in D1 SQLite & JWT works on /api/me
    const dbUser = db.sqlite.prepare('SELECT id, email, google_uid, plan, auth_provider FROM users WHERE email = ?').get(mockEmail);
    assert.ok(dbUser, 'User must be persisted in D1 database');
    assert.equal(dbUser.google_uid, mockSub);
    assert.equal(dbUser.plan, 'free');

    const meRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/me`, {
        headers: {
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${payload.token}`
        }
      }),
      env,
      {}
    );
    assert.equal(meRes.status, 200);
    const meJson = await meRes.json();
    assert.equal(meJson.user.id, dbUser.id);
    assert.equal(meJson.user.email, mockEmail);

    // Step 4: Verify sliding JWT refresh token (X-Refreshed-Token) continues working
    const nowSec = Math.floor(Date.now() / 1000);
    const agingHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const agingPayload = Buffer.from(JSON.stringify({
      sub: dbUser.id,
      email: mockEmail,
      iat: nowSec - 86400 * 400,
      exp: nowSec + 86400 * 365 * 8 // < 9 years remaining triggers sliding refresh
    })).toString('base64url');
    const agingSig = crypto
      .createHmac('sha256', TEST_JWT_SECRET)
      .update(`${agingHeader}.${agingPayload}`)
      .digest('base64url');
    const agingJwt = `${agingHeader}.${agingPayload}.${agingSig}`;

    const refreshRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/me`, {
        headers: {
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${agingJwt}`
        }
      }),
      env,
      {}
    );
    assert.equal(refreshRes.status, 200);
    const refreshedToken = refreshRes.headers.get('X-Refreshed-Token');
    assert.ok(refreshedToken, 'Sliding refresh token must be emitted in X-Refreshed-Token header');
    assert.notEqual(refreshedToken, agingJwt);

    const meAfterRefresh = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/me`, {
        headers: {
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${refreshedToken}`
        }
      }),
      env,
      {}
    );
    assert.equal(meAfterRefresh.status, 200);
    const meAfterJson = await meAfterRefresh.json();
    assert.equal(meAfterJson.user.email, mockEmail);
  } finally {
    globalThis.fetch = prevFetch;
    db.sqlite.close();
  }
});

test('Website Google OAuth callback strictly rejects wrong aud (Android Client ID), wrong iss, expired exp, missing sub, unverified email, & wrong nonce', async () => {
  const db = createD1SqliteMock();
  const env = makeWorkerEnv(db);
  const prevFetch = globalThis.fetch;

  async function runCallbackWithClaims(claimOverrides, jwtOverrides = {}) {
    const urlRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/auth/google/url?mode=login&clientOrigin=${encodeURIComponent(WEBSITE_ORIGIN)}`, {
        headers: { Origin: WEBSITE_ORIGIN }
      }),
      env,
      {}
    );
    const { url } = await urlRes.json();
    const authUrl = new URL(url);
    const state = authUrl.searchParams.get('state');
    const nonce = authUrl.searchParams.get('nonce');
    const expFuture = Math.floor(Date.now() / 1000) + 3600;

    const baseClaims = {
      aud: WEB_CLIENT_ID,
      azp: WEB_CLIENT_ID,
      iss: 'https://accounts.google.com',
      sub: 'sub-999',
      email: 'securitycheck@gmail.com',
      email_verified: true,
      nonce,
      exp: expFuture,
      ...claimOverrides
    };
    const fakeIdToken = makeFakeJwtWithPayload({ ...baseClaims, ...jwtOverrides });

    globalThis.fetch = async (input) => {
      const target = String(input);
      if (target === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ id_token: fakeIdToken }), { status: 200 });
      }
      if (target.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
        return new Response(JSON.stringify(baseClaims), { status: 200 });
      }
      throw new Error(`Unexpected fetch ${target}`);
    };

    const cbUrl = new URL(`${WORKER_ORIGIN}/api/auth/google/callback`);
    cbUrl.searchParams.set('code', 'mock-code');
    cbUrl.searchParams.set('state', state);
    const cbRes = await workerModule.fetch(new Request(cbUrl.toString()), env, {});
    const cbHtml = await cbRes.text();
    return { status: cbRes.status, ...extractCallbackPostMessagePayload(cbHtml) };
  }

  try {
    // 1. Wrong audience: Android Client ID token on Website endpoint MUST be rejected!
    const wrongAud = await runCallbackWithClaims({ aud: ANDROID_CLIENT_ID, azp: ANDROID_CLIENT_ID });
    assert.equal(wrongAud.status, 400);
    assert.equal(wrongAud.payload.ok, false);
    assert.match(wrongAud.payload.error, /Client ID/i);

    // 2. Wrong authorized party (azp)
    const wrongAzp = await runCallbackWithClaims({ azp: ANDROID_CLIENT_ID });
    assert.equal(wrongAzp.status, 400);
    assert.equal(wrongAzp.payload.ok, false);

    // 3. Wrong issuer (iss)
    const wrongIss = await runCallbackWithClaims({ iss: 'https://evil-issuer.example' });
    assert.equal(wrongIss.status, 400);
    assert.equal(wrongIss.payload.ok, false);
    assert.match(wrongIss.payload.error, /Penerbit/i);

    // 4. Expired token (exp)
    const expired = await runCallbackWithClaims({ exp: Math.floor(Date.now() / 1000) - 60 });
    assert.equal(expired.status, 400);
    assert.equal(expired.payload.ok, false);
    assert.match(expired.payload.error, /kedaluwarsa/i);

    // 5. Missing sub
    const missingSub = await runCallbackWithClaims({ sub: '' });
    assert.equal(missingSub.status, 400);
    assert.equal(missingSub.payload.ok, false);

    // 6. Unverified email
    const unverifiedEmail = await runCallbackWithClaims({ email_verified: false });
    assert.equal(unverifiedEmail.status, 400);
    assert.equal(unverifiedEmail.payload.ok, false);
    assert.match(unverifiedEmail.payload.error, /terverifikasi/i);

    // 7. Nonce mismatch
    const wrongNonce = await runCallbackWithClaims({ nonce: 'tampered-nonce-value' });
    assert.equal(wrongNonce.status, 400);
    assert.equal(wrongNonce.payload.ok, false);
    assert.match(wrongNonce.payload.error, /Nonce/i);
  } finally {
    globalThis.fetch = prevFetch;
    db.sqlite.close();
  }
});

test('Android /api/auth/google/native works with isolated GOOGLE_ANDROID_CLIENT_ID, survives legacy GOOGLE_CLIENT_ID=WEB_CLIENT_ID, supports azp=ANDROID+aud=WEB, & rejects Web/foreign tokens', async () => {
  const db = createD1SqliteMock();
  const prevFetch = globalThis.fetch;

  try {
    const expFuture = String(Math.floor(Date.now() / 1000) + 3600);
    let mockClaims = {
      aud: ANDROID_CLIENT_ID,
      iss: 'https://accounts.google.com',
      sub: 'android-sub-777',
      email: 'apkuser@gmail.com',
      email_verified: 'true',
      exp: expFuture,
      name: 'APK User'
    };

    globalThis.fetch = async (input) => {
      const target = String(input);
      if (target.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
        return new Response(JSON.stringify(mockClaims), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      throw new Error(`Unexpected fetch ${target}`);
    };

    // 1. Standard isolated config: GOOGLE_WEB_CLIENT_ID=WEB, GOOGLE_ANDROID_CLIENT_ID=ANDROID
    const envIsolated = makeWorkerEnv(db, {
      GOOGLE_ANDROID_CLIENT_ID: ANDROID_CLIENT_ID,
      GOOGLE_CLIENT_ID: WEB_CLIENT_ID
    });
    const nativeRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/auth/google/native`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'mock.android.idtoken', mode: 'login' })
      }),
      envIsolated,
      {}
    );
    assert.equal(nativeRes.status, 200);
    const json1 = await nativeRes.json();
    assert.equal(json1.ok, true);
    assert.ok(json1.token);
    assert.equal(json1.user.email, 'apkuser@gmail.com');

    // 2. Regression trap: GOOGLE_ANDROID_CLIENT_ID omitted & legacy GOOGLE_CLIENT_ID holds WEB_CLIENT_ID
    // Android must NOT match against WEB_CLIENT_ID and throw "Token Google tidak cocok dengan Client ID aplikasi."
    const envLegacyWebTrap = makeWorkerEnv(db, {
      GOOGLE_ANDROID_CLIENT_ID: '',
      GOOGLE_CLIENT_ID: WEB_CLIENT_ID
    });
    const legacyTrapRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/auth/google/native`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'mock.android.idtoken', mode: 'login' })
      }),
      envLegacyWebTrap,
      {}
    );
    assert.equal(legacyTrapRes.status, 200);
    const json2 = await legacyTrapRes.json();
    assert.equal(json2.ok, true);

    // 3. Android Google Sign-In / Credential Manager using serverClientId=WEB_CLIENT_ID (aud=WEB, azp=ANDROID)
    mockClaims = {
      aud: WEB_CLIENT_ID,
      azp: ANDROID_CLIENT_ID,
      iss: 'https://accounts.google.com',
      sub: 'android-sub-888',
      email: 'apkcred@gmail.com',
      email_verified: true,
      exp: expFuture,
      name: 'APK Cred Manager'
    };
    const azpAndroidRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/auth/google/native`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'mock.android.azp.idtoken', mode: 'login' })
      }),
      envIsolated,
      {}
    );
    assert.equal(azpAndroidRes.status, 200);
    const json3 = await azpAndroidRes.json();
    assert.equal(json3.ok, true);
    assert.equal(json3.user.email, 'apkcred@gmail.com');

    // 4. Website token sent to Android endpoint (aud=WEB, azp=WEB) MUST be rejected with 401
    mockClaims = {
      aud: WEB_CLIENT_ID,
      azp: WEB_CLIENT_ID,
      iss: 'https://accounts.google.com',
      sub: 'web-sub-attempt',
      email: 'webtoken@gmail.com',
      email_verified: true,
      exp: expFuture
    };
    const webTokenOnNative = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/auth/google/native`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'mock.web.idtoken', mode: 'login' })
      }),
      envIsolated,
      {}
    );
    assert.equal(webTokenOnNative.status, 401);

    // 5. Foreign app token MUST be rejected with 401
    mockClaims = {
      aud: '999999999999-foreignapp.apps.googleusercontent.com',
      iss: 'https://accounts.google.com',
      sub: 'foreign-sub',
      email: 'foreign@gmail.com',
      email_verified: true,
      exp: expFuture
    };
    const foreignRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/auth/google/native`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'mock.foreign.idtoken', mode: 'login' })
      }),
      envIsolated,
      {}
    );
    assert.equal(foreignRes.status, 401);

    // 6. Misconfigured swapped/merged GOOGLE_ANDROID_CLIENT_ID must fail cleanly with 503
    const swappedEnv = makeWorkerEnv(db, { GOOGLE_ANDROID_CLIENT_ID: WEB_CLIENT_ID });
    const swappedRes = await workerModule.fetch(
      new Request(`${WORKER_ORIGIN}/api/auth/google/native`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'mock.android.idtoken', mode: 'login' })
      }),
      swappedEnv,
      {}
    );
    assert.equal(swappedRes.status, 503);
  } finally {
    globalThis.fetch = prevFetch;
    db.sqlite.close();
  }
});
