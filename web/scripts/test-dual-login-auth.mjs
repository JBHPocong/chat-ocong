import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

import workerModule from '../chat-ocong/backend/worker.js';

const WEB_CLIENT_ID = '490492976996-lfjolc5n6j0u1ftq18k28oefgondu8j7.apps.googleusercontent.com';
const ANDROID_CLIENT_ID = '490492976996-f9j2cdltlghl5bvrm582qb870c8tacm9.apps.googleusercontent.com';
const TEST_JWT_SECRET = 'test-dual-login-jwt-secret-0123456789abcdef';
const TEST_CLIENT_SECRET = 'GOCSPX-test-secret-never-exposed';
const WORKER_ORIGIN = 'https://chat-ocong-worker.fadlan29fadillah.workers.dev';
const WEBSITE_ORIGIN = 'https://chat-ocongai.netlify.app';

const FORBIDDEN_SINGLE_METHOD_MESSAGES = [
  "Akun ini terdaftar menggunakan Google. Klik 'Lanjutkan dengan Google' untuk masuk.",
  'Email ini sudah terdaftar lewat Google. Klik "Lanjutkan dengan Google" untuk masuk.'
];

function createFullD1SqliteMock({ includeModernSchema = true } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  if (includeModernSchema) {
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
        token_version INTEGER NOT NULL DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_uid ON users(google_uid) WHERE google_uid IS NOT NULL;
      CREATE TABLE IF NOT EXISTS user_identities (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        provider TEXT NOT NULL CHECK (provider IN ('local', 'google')),
        provider_uid TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '',
        email_verified INTEGER NOT NULL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (provider, provider_uid),
        UNIQUE (user_id, provider),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    `);
  } else {
    // Legacy D1 schema without token_version or user_identities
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
    `);
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0,
      project_name TEXT DEFAULT '',
      project_id TEXT DEFAULT '',
      share_token TEXT UNIQUE,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      tool_used TEXT DEFAULT '',
      original_code TEXT DEFAULT '',
      fixed_code TEXT DEFAULT '',
      attachments_meta TEXT DEFAULT '[]',
      sources_json TEXT DEFAULT '[]',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS user_settings (
      user_id INTEGER PRIMARY KEY,
      theme TEXT DEFAULT 'dark',
      preferences TEXT DEFAULT '{}',
      ai_language TEXT DEFAULT 'automatic',
      ai_language_mode TEXT DEFAULT 'auto',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS rate_limits (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL DEFAULT 0,
      reset_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS email_otps (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT 'register',
      otp_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      expires_at DATETIME NOT NULL,
      used_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      invoice_code TEXT UNIQUE NOT NULL,
      plan TEXT NOT NULL DEFAULT 'pro',
      amount_idr INTEGER NOT NULL DEFAULT 49000,
      qr_payload TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      proof_note TEXT DEFAULT '',
      proof_submitted_at DATETIME,
      paid_at DATETIME,
      expires_at DATETIME NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      conversation_id TEXT,
      filename TEXT NOT NULL,
      mime_type TEXT DEFAULT 'text/plain',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      r2_key TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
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

function decodeFakeJwtPayload(token) {
  const parts = String(token || '').split('.');
  if (parts.length < 2) return null;
  return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8'));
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
    OTP_EMAIL_WEBHOOK_URL: `${WEBSITE_ORIGIN}/.netlify/functions/send-otp`,
    OTP_SERVICE_SECRET: 'test-otp-service-secret',
    GOOGLE_WEB_CLIENT_ID: WEB_CLIENT_ID,
    GOOGLE_CLIENT_ID: ANDROID_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: TEST_CLIENT_SECRET,
    ADMIN_EMAILS: 'admin-dual@chatocong.id',
    ...overrides
  };
}

async function callWorker(db, env, pathUrl, { method = 'GET', headers = {}, body = undefined } = {}) {
  const reqHeaders = new Headers({
    Origin: WEBSITE_ORIGIN,
    'CF-Connecting-IP': '198.51.100.77',
    ...headers
  });
  let reqBody = body;
  if (body !== undefined && typeof body !== 'string') {
    reqBody = JSON.stringify(body);
    if (!reqHeaders.has('Content-Type')) reqHeaders.set('Content-Type', 'application/json');
  }
  const req = new Request(`${WORKER_ORIGIN}${pathUrl}`, {
    method,
    headers: reqHeaders,
    ...(reqBody !== undefined ? { body: reqBody } : {})
  });
  return workerModule.fetch(req, env);
}

function createWorkerFetchMock({ codeClaimsMap = new Map(), codeNonceMap = new Map(), sentOtps = [] } = {}) {
  return async (url, opts = {}) => {
    const u = String(url);
    if (u.startsWith(`${WEBSITE_ORIGIN}/.netlify/functions/send-otp`)) {
      const parsed = JSON.parse(String(opts.body || '{}'));
      sentOtps.push(parsed);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u === 'https://oauth2.googleapis.com/token') {
      const params = new URLSearchParams(String(opts.body || ''));
      const code = params.get('code') || '';
      const claims = codeClaimsMap.get(code);
      if (!claims) {
        return new Response(JSON.stringify({ error: 'invalid_grant' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      const nonce = codeNonceMap.get(code) || claims.nonce || '';
      const idToken = makeFakeJwtWithPayload({
        iss: 'https://accounts.google.com',
        aud: WEB_CLIENT_ID,
        azp: WEB_CLIENT_ID,
        ...(nonce ? { nonce } : {}),
        exp: Math.floor(Date.now() / 1000) + 3600,
        ...claims
      });
      return new Response(JSON.stringify({
        access_token: `ya29.mock_${code}`,
        id_token: idToken
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
      const tokenParam = new URL(u).searchParams.get('id_token') || '';
      const decoded = decodeFakeJwtPayload(tokenParam);
      if (!decoded) {
        return new Response(JSON.stringify({ error_description: 'Invalid Value' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify(decoded), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u === 'https://openidconnect.googleapis.com/v1/userinfo') {
      const auth = String((opts.headers || {}).Authorization || (opts.headers instanceof Headers ? opts.headers.get('Authorization') : '') || '');
      const code = auth.replace(/^Bearer\s+ya29\.mock_/, '');
      const claims = codeClaimsMap.get(code) || {};
      return new Response(JSON.stringify({
        sub: claims.sub,
        email: claims.email,
        email_verified: claims.email_verified,
        name: claims.name,
        picture: claims.picture
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    throw new Error(`Unexpected external fetch URL in test: ${u}`);
  };
}

async function performWebGoogleCallback(db, env, {
  code,
  intent = 'auth',
  mode = 'login',
  bearerToken = '',
  ip = '198.51.100.77',
  codeNonceMap = null
}) {
  const urlPath = `/api/auth/google/url?mode=${encodeURIComponent(mode)}&intent=${encodeURIComponent(intent)}&clientOrigin=${encodeURIComponent(WEBSITE_ORIGIN)}`;
  const urlRes = await callWorker(db, env, urlPath, {
    headers: {
      'CF-Connecting-IP': ip,
      ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {})
    }
  });
  const urlData = await urlRes.json();
  assert.equal(urlRes.status, 200, `Expected 200 from /api/auth/google/url, got ${urlRes.status}: ${JSON.stringify(urlData)}`);
  const parsedAuthUrl = new URL(urlData.url);
  const state = parsedAuthUrl.searchParams.get('state');
  const nonce = parsedAuthUrl.searchParams.get('nonce');
  assert.ok(state);
  if (codeNonceMap && nonce) {
    codeNonceMap.set(code, nonce);
  } else if (nonce && performWebGoogleCallback._activeNonceMap) {
    performWebGoogleCallback._activeNonceMap.set(code, nonce);
  }

  const cbRes = await callWorker(
    db,
    env,
    `/api/auth/google/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`,
    { headers: { 'CF-Connecting-IP': ip } }
  );
  const html = await cbRes.text();
  const parsed = extractCallbackPostMessagePayload(html);
  return parsed.payload || parsed;
}

// ===========================================================================
// S1: Google-first user creates password via OTP (/api/auth/password/*) ->
// logs in via email/password -> same user.id, plan, and conversations intact
// ===========================================================================
test('S1: Google-first account creates password via Email OTP and logs in with same user.id & conversations', async () => {
  const db = createFullD1SqliteMock();
  const env = makeWorkerEnv(db);
  const sentOtps = [];
  const codeClaims = new Map([
    ['google_s1', {
      sub: 'g_uid_s1',
      email: 'googlefirst@example.com',
      email_verified: true,
      name: 'Google First User',
      picture: 'https://lh3.googleusercontent.com/a/s1'
    }]
  ]);

  const codeNonceMap = new Map();
  performWebGoogleCallback._activeNonceMap = codeNonceMap;
  const origFetch = globalThis.fetch;
  globalThis.fetch = createWorkerFetchMock({ codeClaimsMap: codeClaims, codeNonceMap, sentOtps });
  try {
    const oauthPayload = await performWebGoogleCallback(db, env, { code: 'google_s1', mode: 'login' });
    assert.equal(oauthPayload.ok, true);
    assert.equal(oauthPayload.user.hasGoogle, true);
    assert.equal(oauthPayload.user.hasPassword, false);
    const originalId = oauthPayload.user.id;

    // Give user 'pro' plan & existing conversation + message
    db.sqlite.prepare('UPDATE users SET plan = ? WHERE id = ?').run('pro', originalId);
    db.sqlite.prepare('INSERT INTO conversations (id, user_id, title) VALUES (?, ?, ?)').run('conv_s1', originalId, 'Google History');
    db.sqlite.prepare('INSERT INTO messages (id, conversation_id, role, content) VALUES (?, ?, ?, ?)').run('msg_s1', 'conv_s1', 'user', 'Hello before password');

    // Request OTP via forgot/create password flow
    const sendRes = await callWorker(db, env, '/api/auth/password/send-otp', {
      method: 'POST',
      body: { email: 'googlefirst@example.com' }
    });
    const sendData = await sendRes.json();
    assert.equal(sendRes.status, 200, JSON.stringify(sendData));
    assert.equal(sendData.hasPassword, false);
    assert.equal(sentOtps.length, 1);
    assert.equal(sentOtps[0].purpose, 'reset_password');
    const otp = sentOtps[0].otp;
    assert.match(otp, /^\d{6}$/);

    // Complete password creation
    const resetRes = await callWorker(db, env, '/api/auth/password/reset', {
      method: 'POST',
      body: {
        email: 'googlefirst@example.com',
        otp,
        newPassword: 'DualLogin123',
        confirmPassword: 'DualLogin123'
      }
    });
    const resetData = await resetRes.json();
    assert.equal(resetRes.status, 200, JSON.stringify(resetData));
    assert.equal(resetData.user.id, originalId);
    assert.equal(resetData.user.plan, 'pro');
    assert.equal(resetData.user.hasPassword, true);
    assert.equal(resetData.user.hasGoogle, true);

    // Log in with email & password
    const loginRes = await callWorker(db, env, '/api/login', {
      method: 'POST',
      body: { email: 'googlefirst@example.com', password: 'DualLogin123' }
    });
    const loginData = await loginRes.json();
    assert.equal(loginRes.status, 200, JSON.stringify(loginData));
    assert.equal(loginData.user.id, originalId);
    assert.equal(loginData.user.plan, 'pro');
    assert.equal(loginData.user.hasPassword, true);
    assert.equal(loginData.user.hasGoogle, true);

    // Log in with Google again -> still same user ID & conversation preserved
    const googleAgain = await performWebGoogleCallback(db, env, { code: 'google_s1', mode: 'login' });
    assert.equal(googleAgain.ok, true);
    assert.equal(googleAgain.user.id, originalId);

    const convsRes = await callWorker(db, env, '/api/conversations', {
      headers: { Authorization: `Bearer ${loginData.token}` }
    });
    const convsData = await convsRes.json();
    assert.equal(convsData.conversations.length, 1);
    assert.equal(convsData.conversations[0].id, 'conv_s1');

    const userCount = db.sqlite.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
    assert.equal(userCount, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

// ===========================================================================
// S2 & S3: Google-first user sets password via Settings PATCH /api/account
// AND via Register upgrade flow without duplication
// ===========================================================================
test('S2 & S3: Google-first account sets password via Settings PATCH /api/account and Register flow upgrades in place', async () => {
  const db = createFullD1SqliteMock();
  const env = makeWorkerEnv(db);
  const sentOtps = [];
  const codeClaims = new Map([
    ['g_s2', { sub: 'g_uid_s2', email: 'settingspw@example.com', email_verified: true, name: 'Settings User' }],
    ['g_s3', { sub: 'g_uid_s3', email: 'regupgrade@example.com', email_verified: true, name: 'Register Upgrade User' }]
  ]);

  const origFetch = globalThis.fetch;
  globalThis.fetch = createWorkerFetchMock({ codeClaimsMap: codeClaims, sentOtps });
  try {
    // S2: Google user sets password directly via PATCH /api/account without currentPassword
    const g2 = await performWebGoogleCallback(db, env, { code: 'g_s2' });
    assert.equal(g2.user.hasPassword, false);

    const patchRes = await callWorker(db, env, '/api/account', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${g2.token}` },
      body: { newPassword: 'SettingsPw123' }
    });
    const patchData = await patchRes.json();
    assert.equal(patchRes.status, 200, JSON.stringify(patchData));
    assert.ok(patchData.token, 'PATCH /api/account must return rotated token');
    assert.notEqual(patchData.token, g2.token);
    assert.equal(patchData.user.id, g2.user.id);
    assert.equal(patchData.user.hasPassword, true);
    assert.equal(patchData.user.hasGoogle, true);

    // Old JWT is revoked
    const oldMeRes = await callWorker(db, env, '/api/me', {
      headers: { Authorization: `Bearer ${g2.token}` }
    });
    assert.equal(oldMeRes.status, 401);

    // Rotated JWT works
    const newMeRes = await callWorker(db, env, '/api/me', {
      headers: { Authorization: `Bearer ${patchData.token}` }
    });
    assert.equal(newMeRes.status, 200);

    // Email/password login succeeds
    const login2 = await callWorker(db, env, '/api/login', {
      method: 'POST',
      body: { email: 'settingspw@example.com', password: 'SettingsPw123' }
    });
    assert.equal(login2.status, 200);
    assert.equal((await login2.json()).user.id, g2.user.id);

    // S3: Passwordless Google user completes Email Registration -> upgrades same row
    const g3 = await performWebGoogleCallback(db, env, { code: 'g_s3' });
    assert.equal(g3.user.hasPassword, false);
    const g3Id = g3.user.id;

    const regOtpRes = await callWorker(db, env, '/api/register/send-otp', {
      method: 'POST',
      body: { email: 'regupgrade@example.com' }
    });
    assert.equal(regOtpRes.status, 200);
    const regOtp = sentOtps.find((x) => x.email === 'regupgrade@example.com')?.otp;
    assert.ok(regOtp);

    const regRes = await callWorker(db, env, '/api/register', {
      method: 'POST',
      body: {
        email: 'regupgrade@example.com',
        otp: regOtp,
        username: 'UpgradedName',
        password: 'UpgradedPassword123'
      }
    });
    const regData = await regRes.json();
    assert.ok([200, 201].includes(regRes.status), JSON.stringify(regData));
    assert.equal(regData.user.id, g3Id);
    assert.equal(regData.user.hasPassword, true);
    assert.equal(regData.user.hasGoogle, true);

    const rowCountForG3 = db.sqlite.prepare('SELECT COUNT(*) AS cnt FROM users WHERE lower(email) = ?').get('regupgrade@example.com').cnt;
    assert.equal(rowCountForG3, 1);

    // S3b: Register OTP on user that ALREADY has a password returns neutral 409 without forbidden single-method copy
    const dupOtpRes = await callWorker(db, env, '/api/register/send-otp', {
      method: 'POST',
      body: { email: 'regupgrade@example.com' }
    });
    const dupOtpData = await dupOtpRes.json();
    assert.equal(dupOtpRes.status, 409);
    for (const banned of FORBIDDEN_SINGLE_METHOD_MESSAGES) {
      assert.ok(!String(dupOtpData.error || '').includes(banned));
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

// ===========================================================================
// S4, S7 & S8: Email-first user links Google on login (requiresLink), wrong
// password lockout, passwordless login needsPasswordSetup
// ===========================================================================
test('S4, S7, S8: Email-first links via requiresLink + password verify, lockout at 5 failures, and passwordless returns needsPasswordSetup', async () => {
  const db = createFullD1SqliteMock();
  const env = makeWorkerEnv(db);
  const sentOtps = [];
  const codeClaims = new Map([
    ['g_s4', { sub: 'g_uid_s4', email: 'emailfirst@example.com', email_verified: true, name: 'Email First', picture: 'https://lh3.googleusercontent.com/a/s4' }],
    ['g_nopw', { sub: 'g_uid_nopw', email: 'nopw@example.com', email_verified: true, name: 'No Pw' }]
  ]);

  const codeNonceMap = new Map();
  performWebGoogleCallback._activeNonceMap = codeNonceMap;
  const origFetch = globalThis.fetch;
  globalThis.fetch = createWorkerFetchMock({ codeClaimsMap: codeClaims, codeNonceMap, sentOtps });
  try {
    // Register email-first user
    const otp1 = await callWorker(db, env, '/api/register/send-otp', {
      method: 'POST',
      body: { email: 'emailfirst@example.com' }
    });
    assert.equal(otp1.status, 200);
    const code1 = sentOtps[0].otp;

    const reg1 = await callWorker(db, env, '/api/register', {
      method: 'POST',
      body: { email: 'emailfirst@example.com', otp: code1, username: 'EmailFirst', password: 'EmailFirst123' }
    });
    const regData = await reg1.json();
    assert.ok([200, 201].includes(reg1.status), JSON.stringify(regData));
    const userId = regData.user.id;
    db.sqlite.prepare('INSERT INTO conversations (id, user_id, title) VALUES (?, ?, ?)').run('conv_s4', userId, 'Original Email Conv');

    // Attempt Google login on unlinked email-first account -> requiresLink: true
    const linkPrompt = await performWebGoogleCallback(db, env, { code: 'g_s4', mode: 'login' });
    assert.equal(linkPrompt.ok, false);
    assert.equal(linkPrompt.requiresLink, true);
    assert.ok(linkPrompt.linkToken);

    // Wrong password 4 times -> 401, 5th failure -> 429 lockout
    for (let i = 1; i <= 4; i++) {
      const badLink = await callWorker(db, env, '/api/auth/google/link', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': `198.51.100.${i + 10}` },
        body: { linkToken: linkPrompt.linkToken, password: 'WrongPassword1' }
      });
      assert.equal(badLink.status, 401, `Attempt ${i} should return 401`);
    }
    const lockedLink = await callWorker(db, env, '/api/auth/google/link', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.19' },
      body: { linkToken: linkPrompt.linkToken, password: 'WrongPassword1' }
    });
    assert.equal(lockedLink.status, 429);
    const lockedBody = await lockedLink.json();
    assert.ok(lockedBody.retryAfterSeconds > 0);

    // Lockout applies across /api/login too for that account
    const lockedLogin = await callWorker(db, env, '/api/login', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.20' },
      body: { email: 'emailfirst@example.com', password: 'EmailFirst123' }
    });
    assert.equal(lockedLogin.status, 429);

    // Admin login lockout check (S8)
    for (let i = 1; i <= 4; i++) {
      const adminBad = await callWorker(db, env, '/api/admin/login', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': `198.51.100.${30 + i}` },
        body: { email: 'admin-dual@chatocong.id', password: 'WrongAdminPassword' }
      });
      assert.ok([401, 403].includes(adminBad.status));
    }

    // Clear lockout for emailfirst@example.com and test correct link
    db.sqlite.prepare('DELETE FROM rate_limits WHERE key = ?').run('login_lockout:emailfirst@example.com');
    const okLink = await callWorker(db, env, '/api/auth/google/link', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.25' },
      body: { linkToken: linkPrompt.linkToken, password: 'EmailFirst123' }
    });
    const okLinkData = await okLink.json();
    assert.equal(okLink.status, 200, JSON.stringify(okLinkData));
    assert.equal(okLinkData.user.id, userId);
    assert.equal(okLinkData.user.hasPassword, true);
    assert.equal(okLinkData.user.hasGoogle, true);
    assert.equal(okLinkData.user.authProvider, 'local+google');

    // Old email/password still works (password_hash was NOT overwritten)
    const pwLogin = await callWorker(db, env, '/api/login', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.26' },
      body: { email: 'emailfirst@example.com', password: 'EmailFirst123' }
    });
    assert.equal(pwLogin.status, 200);
    assert.equal((await pwLogin.json()).user.id, userId);

    // Direct Google login now succeeds without requiresLink
    const directGoogle = await performWebGoogleCallback(db, env, { code: 'g_s4', mode: 'login', ip: '198.51.100.27' });
    assert.equal(directGoogle.ok, true);
    assert.equal(directGoogle.user.id, userId);

    // S7: Passwordless Google user trying /api/login gets needsPasswordSetup: true, NOT single-method rejection
    const gNoPw = await performWebGoogleCallback(db, env, { code: 'g_nopw', mode: 'login', ip: '198.51.100.28' });
    assert.equal(gNoPw.ok, true);
    const noPwLogin = await callWorker(db, env, '/api/login', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.29' },
      body: { email: 'nopw@example.com', password: 'AnyPassword1' }
    });
    assert.equal(noPwLogin.status, 401);
    const noPwData = await noPwLogin.json();
    assert.equal(noPwData.needsPasswordSetup, true);
    for (const banned of FORBIDDEN_SINGLE_METHOD_MESSAGES) {
      assert.ok(!String(noPwData.error || '').includes(banned));
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

// ===========================================================================
// S5: Authenticated Settings Google Linking (Web intent=link & Android /api/account/google/link)
// & Conflict / Security rejections (401 missing Bearer, 409 email mismatch, 409 uid conflict)
// ===========================================================================
test('S5: Authenticated Settings Google linking (Web & Android) preserves password & enforces email/uid security', async () => {
  const db = createFullD1SqliteMock();
  const env = makeWorkerEnv(db);
  const sentOtps = [];
  const codeClaims = new Map([
    ['g_web_link_ok', { sub: 'g_uid_web_link', email: 'websettings@example.com', email_verified: true, name: 'Web Linker' }],
    ['g_web_mismatch', { sub: 'g_uid_mismatch', email: 'attacker@example.com', email_verified: true, name: 'Attacker' }],
    ['g_other_user', { sub: 'g_uid_conflict_owner', email: 'owner2@example.com', email_verified: true, name: 'Owner2' }]
  ]);

  const origFetch = globalThis.fetch;
  globalThis.fetch = createWorkerFetchMock({ codeClaimsMap: codeClaims, sentOtps });
  try {
    // Create User A via email
    await callWorker(db, env, '/api/register/send-otp', {
      method: 'POST',
      body: { email: 'websettings@example.com' }
    });
    const otpA = sentOtps[0].otp;
    const regA = await callWorker(db, env, '/api/register', {
      method: 'POST',
      body: { email: 'websettings@example.com', otp: otpA, username: 'WebSettings', password: 'WebPassword123' }
    });
    const userA = await regA.json();

    // Unauthenticated /api/auth/google/url?intent=link -> 401
    const unauthUrl = await callWorker(db, env, `/api/auth/google/url?intent=link&clientOrigin=${encodeURIComponent(WEBSITE_ORIGIN)}`);
    assert.equal(unauthUrl.status, 401);

    // Unauthenticated POST /api/account/google/link -> 401
    const unauthNativeLink = await callWorker(db, env, '/api/account/google/link', {
      method: 'POST',
      body: { idToken: 'fake' }
    });
    assert.equal(unauthNativeLink.status, 401);

    // Email mismatch during authenticated Settings link -> fails cleanly, does NOT link
    const mismatchPayload = await performWebGoogleCallback(db, env, {
      code: 'g_web_mismatch',
      intent: 'link',
      bearerToken: userA.token
    });
    assert.equal(mismatchPayload.ok, false);
    assert.match(String(mismatchPayload.error || ''), /harus sama/i);
    const userAAfterMismatch = db.sqlite.prepare('SELECT google_uid FROM users WHERE id = ?').get(userA.user.id);
    assert.equal(userAAfterMismatch.google_uid, null);

    // Same-email Web Settings link succeeds
    const okLinkPayload = await performWebGoogleCallback(db, env, {
      code: 'g_web_link_ok',
      intent: 'link',
      bearerToken: userA.token
    });
    assert.equal(okLinkPayload.ok, true);
    assert.equal(okLinkPayload.linked, true);
    assert.equal(okLinkPayload.user.id, userA.user.id);
    assert.equal(okLinkPayload.user.hasPassword, true);
    assert.equal(okLinkPayload.user.hasGoogle, true);

    // Create User B via email and test Android /api/account/google/link + uid conflict
    await callWorker(db, env, '/api/register/send-otp', {
      method: 'POST',
      body: { email: 'androidsettings@example.com' }
    });
    const otpB = sentOtps[1].otp;
    const regB = await callWorker(db, env, '/api/register', {
      method: 'POST',
      body: { email: 'androidsettings@example.com', otp: otpB, username: 'AndroidUser', password: 'AndroidPassword123' }
    });
    const userB = await regB.json();

    // Native Android link with matching email & Android client aud
    const androidIdToken = makeFakeJwtWithPayload({
      iss: 'https://accounts.google.com',
      aud: ANDROID_CLIENT_ID,
      azp: ANDROID_CLIENT_ID,
      sub: 'g_uid_android_b',
      email: 'androidsettings@example.com',
      email_verified: true,
      picture: 'https://lh3.googleusercontent.com/a/androidb',
      exp: Math.floor(Date.now() / 1000) + 3600
    });
    const nativeLinkRes = await callWorker(db, env, '/api/account/google/link', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userB.token}` },
      body: { idToken: androidIdToken }
    });
    const nativeLinkData = await nativeLinkRes.json();
    assert.equal(nativeLinkRes.status, 200, JSON.stringify(nativeLinkData));
    assert.equal(nativeLinkData.user.id, userB.user.id);
    assert.equal(nativeLinkData.user.hasPassword, true);
    assert.equal(nativeLinkData.user.hasGoogle, true);

    // Attempt Android link with email mismatch -> 409
    const mismatchIdToken = makeFakeJwtWithPayload({
      iss: 'https://accounts.google.com',
      aud: ANDROID_CLIENT_ID,
      sub: 'g_uid_mismatch_android',
      email: 'someoneelse@example.com',
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) + 3600
    });
    const mismatchAndroidRes = await callWorker(db, env, '/api/account/google/link', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userB.token}` },
      body: { idToken: mismatchIdToken }
    });
    assert.equal(mismatchAndroidRes.status, 409);

    // Attempt Android link with User A's google_uid (even if email matches B) -> 409 conflict
    const hijackedUidToken = makeFakeJwtWithPayload({
      iss: 'https://accounts.google.com',
      aud: ANDROID_CLIENT_ID,
      sub: 'g_uid_web_link',
      email: 'androidsettings@example.com',
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) + 3600
    });
    const uidConflictRes = await callWorker(db, env, '/api/account/google/link', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userB.token}` },
      body: { idToken: hijackedUidToken }
    });
    assert.equal(uidConflictRes.status, 409);
  } finally {
    globalThis.fetch = origFetch;
  }
});

// ===========================================================================
// S6 & S9: Full Cross-Method Round-Trip + Token Revocation via token_version
// ===========================================================================
test('S6 & S9: Cross-method round-trip preserves single identity & identities table; OTP reset revokes prior JWTs and keeps Google', async () => {
  const db = createFullD1SqliteMock();
  const env = makeWorkerEnv(db);
  const sentOtps = [];
  const codeClaims = new Map([
    ['g_roundtrip', { sub: 'g_uid_roundtrip', email: 'roundtrip@example.com', email_verified: true, name: 'Roundtrip' }]
  ]);

  const origFetch = globalThis.fetch;
  globalThis.fetch = createWorkerFetchMock({ codeClaimsMap: codeClaims, sentOtps });
  try {
    // 1. Register via Email
    await callWorker(db, env, '/api/register/send-otp', {
      method: 'POST',
      body: { email: 'roundtrip@example.com' }
    });
    const reg = await callWorker(db, env, '/api/register', {
      method: 'POST',
      body: { email: 'roundtrip@example.com', otp: sentOtps[0].otp, username: 'RT', password: 'PasswordOne1' }
    });
    const regJson = await reg.json();
    const uid = regJson.user.id;
    const oldToken = regJson.token;

    // 2. Link Google via Settings Web
    const linked = await performWebGoogleCallback(db, env, {
      code: 'g_roundtrip',
      intent: 'link',
      bearerToken: oldToken
    });
    assert.equal(linked.ok, true);
    assert.equal(linked.user.id, uid);

    // 3. Google Login works
    const gLogin = await performWebGoogleCallback(db, env, { code: 'g_roundtrip', mode: 'login' });
    assert.equal(gLogin.ok, true);
    assert.equal(gLogin.user.id, uid);

    // 4. Forgot/Reset password via OTP -> rotates token_version & revokes oldToken & gLogin.token
    await callWorker(db, env, '/api/auth/password/send-otp', {
      method: 'POST',
      body: { email: 'roundtrip@example.com' }
    });
    const resetRes = await callWorker(db, env, '/api/auth/password/reset', {
      method: 'POST',
      body: {
        email: 'roundtrip@example.com',
        otp: sentOtps[1].otp,
        newPassword: 'PasswordTwo2',
        confirmPassword: 'PasswordTwo2'
      }
    });
    const resetJson = await resetRes.json();
    assert.equal(resetRes.status, 200);
    assert.equal(resetJson.user.id, uid);
    assert.equal(resetJson.user.hasPassword, true);
    assert.equal(resetJson.user.hasGoogle, true);

    // Previously issued tokens are revoked immediately (S9)
    assert.equal((await callWorker(db, env, '/api/me', { headers: { Authorization: `Bearer ${oldToken}` } })).status, 401);
    assert.equal((await callWorker(db, env, '/api/me', { headers: { Authorization: `Bearer ${gLogin.token}` } })).status, 401);
    assert.equal((await callWorker(db, env, '/api/me', { headers: { Authorization: `Bearer ${resetJson.token}` } })).status, 200);

    // 5. Log in with new password
    const pwLogin = await callWorker(db, env, '/api/login', {
      method: 'POST',
      body: { email: 'roundtrip@example.com', password: 'PasswordTwo2' }
    });
    assert.equal(pwLogin.status, 200);
    assert.equal((await pwLogin.json()).user.id, uid);

    // 6. Log in with Google again (Google identity was NOT erased by password reset!)
    const gAgain = await performWebGoogleCallback(db, env, { code: 'g_roundtrip', mode: 'login' });
    assert.equal(gAgain.ok, true);
    assert.equal(gAgain.user.id, uid);
    assert.equal(gAgain.user.hasPassword, true);
    assert.equal(gAgain.user.hasGoogle, true);

    // Verify DB integrity
    assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt, 1);
    const identities = db.sqlite.prepare('SELECT provider, provider_uid FROM user_identities WHERE user_id = ? ORDER BY provider ASC').all(uid);
    assert.equal(identities.length, 2);
    assert.deepEqual(identities.map((r) => r.provider), ['google', 'local']);
  } finally {
    globalThis.fetch = origFetch;
  }
});

// ===========================================================================
// S10: Safe Legacy D1 Schema Migration & Backfill Preserving Existing Users
// ===========================================================================
test('S10: Legacy D1 schema without token_version/user_identities migrates cleanly preserving IDs, plans, hashes, and conversations', async () => {
  const db = createFullD1SqliteMock({ includeModernSchema: false });
  const env = makeWorkerEnv(db);

  // Seed legacy users & conversations BEFORE worker boots on this DB
  db.sqlite.prepare(
    'INSERT INTO users (id, email, username, password_hash, plan, google_uid, auth_provider) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(101, 'legacy-local@example.com', 'LegacyLocal', 'pbkdf2$100000$c2FsdA$aGFzaA', 'free', null, 'local');
  db.sqlite.prepare(
    'INSERT INTO users (id, email, username, password_hash, plan, google_uid, auth_provider) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(202, 'legacy-google@example.com', 'LegacyGoogle', '__google_oauth_only__', 'pro', 'g_legacy_202', 'google');
  db.sqlite.prepare(
    'INSERT INTO users (id, email, username, password_hash, plan, google_uid, auth_provider) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(303, 'legacy-dual@example.com', 'LegacyDual', 'pbkdf2$100000$c2FsdA$aGFzaDI', 'pro', 'g_legacy_303', 'local+google');
  db.sqlite.prepare(
    'INSERT INTO conversations (id, user_id, title) VALUES (?, ?, ?)'
  ).run('conv_legacy_202', 202, 'Legacy Pro Chat');

  // Trigger Worker request that runs ensureD1SchemaReady on legacy DB
  const loginProbe = await callWorker(db, env, '/api/login', {
    method: 'POST',
    body: { email: 'legacy-google@example.com', password: 'AnyPassword1' }
  });
  assert.equal(loginProbe.status, 401);
  assert.equal((await loginProbe.json()).needsPasswordSetup, true);

  // Verify token_version column and user_identities table exist and are backfilled
  const usersAfter = db.sqlite.prepare('SELECT id, plan, token_version, password_hash, google_uid, auth_provider FROM users ORDER BY id ASC').all();
  assert.equal(usersAfter.length, 3);
  assert.equal(usersAfter[0].id, 101);
  assert.equal(usersAfter[0].token_version, 1);
  assert.equal(usersAfter[1].id, 202);
  assert.equal(usersAfter[1].plan, 'pro');
  assert.equal(usersAfter[1].google_uid, 'g_legacy_202');
  assert.equal(usersAfter[2].id, 303);

  const idRows = db.sqlite
    .prepare('SELECT user_id, provider FROM user_identities ORDER BY user_id ASC, provider ASC')
    .all()
    .map((r) => ({ user_id: r.user_id, provider: r.provider }));
  assert.deepEqual(idRows, [
    { user_id: 101, provider: 'local' },
    { user_id: 202, provider: 'google' },
    { user_id: 303, provider: 'google' },
    { user_id: 303, provider: 'local' }
  ]);

  const convRow = db.sqlite.prepare('SELECT id, user_id, title FROM conversations WHERE id = ?').get('conv_legacy_202');
  assert.equal(convRow.user_id, 202);
});

// ===========================================================================
// S11: Security, Static Hygiene & Web vs Android Client ID Isolation Checks
// ===========================================================================
test('S11: No banned single-method strings, no sensitive DB leaks in responses, Web vs Android Client IDs isolated', () => {
  const filesToScan = [
    'server.ts',
    'chat-ocong/backend/worker.js',
    'chat-ocong/frontend/index.html',
    'chat-ocong/frontend/script.js',
    '../apk/app/src/main/java/com/example/ui/auth/AuthScreen.kt',
    '../apk/app/src/main/java/com/example/ui/auth/AuthViewModel.kt',
    '../apk/app/src/main/java/com/example/data/repository/AuthRepository.kt',
    '../apk/app/src/main/java/com/example/ui/settings/SettingsAccountScreen.kt'
  ];

  for (const rel of filesToScan) {
    const content = fs.readFileSync(path.resolve(rel), 'utf-8');
    for (const banned of FORBIDDEN_SINGLE_METHOD_MESSAGES) {
      assert.equal(content.includes(banned), false, `Forbidden single-method text found in ${rel}`);
    }
  }

  // Verify Android ApiConfig preserves strict separation of Web vs Android client IDs
  const apiConfig = fs.readFileSync(path.resolve('../apk/app/src/main/java/com/example/core/network/ApiConfig.kt'), 'utf-8');
  assert.ok(apiConfig.includes(WEB_CLIENT_ID), 'ApiConfig.kt must preserve GOOGLE_WEB_CLIENT_ID');
  assert.ok(apiConfig.includes(ANDROID_CLIENT_ID), 'ApiConfig.kt must preserve GOOGLE_ANDROID_CLIENT_ID');
  assert.notEqual(WEB_CLIENT_ID, ANDROID_CLIENT_ID);

  // Verify Worker response DTO sanitizer never leaks password_hash, google_uid, or token_version
  const workerSrc = fs.readFileSync(path.resolve('chat-ocong/backend/worker.js'), 'utf-8');
  assert.ok(workerSrc.includes('delete clone.password_hash'));
  assert.ok(workerSrc.includes('delete clone.google_uid'));
  assert.ok(workerSrc.includes('delete clone.token_version'));
});

// ===========================================================================
// S12: Live Spawned Express server.ts E2E Test (Real SQLite, Real HTTP, Fake SMTP)
// ===========================================================================
async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function startFakeSmtpServer() {
  const capturedEmails = [];
  const server = net.createServer((socket) => {
    let buffer = '';
    let inData = false;
    let currentData = '';
    let rcptTo = '';

    const write = (line) => socket.write(`${line}\r\n`);
    write('220 localhost ESMTP FakeSMTP');

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf-8');
      while (buffer.includes('\n')) {
        const idx = buffer.indexOf('\n');
        const rawLine = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);

        if (inData) {
          if (rawLine === '.') {
            inData = false;
            const normalizedBody = currentData.replace(/=\r?\n/g, '');
            const otpMatch = normalizedBody.match(/adalah:\s*(\d{6})/i) || normalizedBody.match(/\b(\d{6})\b/);
            capturedEmails.push({
              to: rcptTo,
              raw: currentData,
              otp: otpMatch ? otpMatch[1] : ''
            });
            currentData = '';
            write('250 2.0.0 OK queued');
          } else {
            currentData += `${rawLine}\n`;
          }
          continue;
        }

        const upper = rawLine.toUpperCase();
        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
          write('250-localhost');
          write('250 AUTH PLAIN LOGIN');
        } else if (upper.startsWith('AUTH PLAIN')) {
          write('235 2.7.0 Authentication successful');
        } else if (upper.startsWith('AUTH LOGIN')) {
          write('334 VXNlcm5hbWU6');
        } else if (upper.startsWith('MAIL FROM')) {
          write('250 2.1.0 OK');
        } else if (upper.startsWith('RCPT TO')) {
          rcptTo = rawLine;
          write('250 2.1.5 OK');
        } else if (upper === 'DATA') {
          inData = true;
          currentData = '';
          write('354 End data with <CR><LF>.<CR><LF>');
        } else if (upper === 'QUIT') {
          write('221 2.0.0 Bye');
          socket.end();
        } else {
          // Username/password continuation lines during AUTH LOGIN or RSET/NOOP
          if (!rawLine.includes(' ')) {
            write(rawLine.includes('dGVzdC') ? '334 UGFzc3dvcmQ6' : '235 2.7.0 Authentication successful');
          } else {
            write('250 OK');
          }
        }
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        port: addr.port,
        capturedEmails,
        close: () => new Promise((res) => server.close(() => res()))
      });
    });
  });
}

test('S12: Live Express server.ts E2E test — email register, Android Settings link, Google login, OTP password reset, JWT revocation, & security', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocong-dual-e2e-'));
  const dataDir = path.join(tmpDir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const preloadFile = path.join(tmpDir, 'mock-google-fetch.mjs');

  fs.writeFileSync(preloadFile, `
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts = {}) => {
      const u = String(url);
      if (u.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
        const tokenParam = new URL(u).searchParams.get('id_token') || '';
        const parts = tokenParam.split('.');
        if (parts.length < 2) {
          return new Response(JSON.stringify({ error: 'invalid_token' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
        }
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8'));
        return new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return origFetch(url, opts);
    };
  `);

  const smtp = await startFakeSmtpServer();
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  const child = spawn(
    process.execPath,
    ['./node_modules/tsx/dist/cli.mjs', '--import', preloadFile, 'server.ts'],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: String(port),
        DATA_DIR: dataDir,
        JWT_SECRET: TEST_JWT_SECRET,
        GMAIL_USER: 'test-mailer@chatocong.local',
        GMAIL_APP_PASSWORD: 'testapppassword123',
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String(smtp.port),
        SMTP_SECURE: 'false',
        GOOGLE_WEB_CLIENT_ID: WEB_CLIENT_ID,
        GOOGLE_ANDROID_CLIENT_ID: ANDROID_CLIENT_ID,
        GOOGLE_CLIENT_SECRET: TEST_CLIENT_SECRET,
        ALLOWED_ORIGIN: baseUrl
      },
      stdio: ['ignore', 'pipe', 'pipe']
    }
  );

  let logs = '';
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });

  try {
    // Poll /api/health until live Express server accepts connections
    let healthy = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        const r = await fetch(`${baseUrl}/api/health`);
        if (r.ok) {
          healthy = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.equal(healthy, true, `server.ts failed to become healthy. Logs:\n${logs}`);

    const api = async (urlPath, opts = {}) => {
      const r = await fetch(`${baseUrl}${urlPath}`, {
        method: opts.method || 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...(opts.headers || {})
        },
        ...(opts.body ? { body: JSON.stringify(opts.body) } : {})
      });
      const data = await r.json().catch(() => ({}));
      return { status: r.status, headers: r.headers, data };
    };

    // 1. Register email user via real SMTP OTP capture
    const sendReg = await api('/api/register/send-otp', {
      method: 'POST',
      body: { email: 'live-e2e@example.com' }
    });
    assert.equal(sendReg.status, 200, JSON.stringify(sendReg.data));
    assert.equal(smtp.capturedEmails.length, 1);
    const regOtp = smtp.capturedEmails[0].otp;
    assert.match(regOtp, /^\d{6}$/);

    const reg = await api('/api/register', {
      method: 'POST',
      body: { email: 'live-e2e@example.com', otp: regOtp, username: 'LiveUser', password: 'LivePassword1' }
    });
    assert.ok([200, 201].includes(reg.status), JSON.stringify(reg.data));
    const userId = reg.data.user.id;
    const token1 = reg.data.token;
    assert.equal(reg.data.user.hasPassword, true);
    assert.equal(reg.data.user.hasGoogle, false);
    assert.equal(reg.data.user.password_hash, undefined);
    assert.equal(reg.data.user.google_uid, undefined);
    assert.equal(reg.data.user.token_version, undefined);

    // Create conversation to verify data continuity
    const convCreate = await api('/api/conversations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token1}` },
      body: { title: 'Live Dual Auth Conv' }
    });
    assert.ok([200, 201].includes(convCreate.status), JSON.stringify(convCreate.data));
    const convId = convCreate.data.conversation?.id || convCreate.data.id;
    assert.ok(convId);

    // 2. Link Google via Android /api/account/google/link
    const liveAndroidIdToken = makeFakeJwtWithPayload({
      iss: 'https://accounts.google.com',
      aud: ANDROID_CLIENT_ID,
      azp: ANDROID_CLIENT_ID,
      sub: 'g_uid_live_e2e',
      email: 'live-e2e@example.com',
      email_verified: true,
      picture: 'https://lh3.googleusercontent.com/a/live',
      exp: Math.floor(Date.now() / 1000) + 3600
    });
    const linkRes = await api('/api/account/google/link', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token1}` },
      body: { idToken: liveAndroidIdToken }
    });
    assert.equal(linkRes.status, 200, JSON.stringify(linkRes.data));
    assert.equal(linkRes.data.user.id, userId);
    assert.equal(linkRes.data.user.hasPassword, true);
    assert.equal(linkRes.data.user.hasGoogle, true);
    assert.equal(linkRes.data.user.authProvider, 'local+google');

    // 3. Google native login returns exact same user ID
    const gNative = await api('/api/auth/google/native', {
      method: 'POST',
      body: { idToken: liveAndroidIdToken, mode: 'login' }
    });
    assert.equal(gNative.status, 200, JSON.stringify(gNative.data));
    assert.equal(gNative.data.user.id, userId);

    // 4. Forgot/Reset password via real SMTP OTP -> bumps token_version -> revokes token1 & gNative.data.token
    const sendReset = await api('/api/auth/password/send-otp', {
      method: 'POST',
      body: { email: 'live-e2e@example.com' }
    });
    assert.equal(sendReset.status, 200, JSON.stringify(sendReset.data));
    assert.equal(smtp.capturedEmails.length, 2);
    const resetOtp = smtp.capturedEmails[1].otp;
    assert.match(resetOtp, /^\d{6}$/);

    const doReset = await api('/api/auth/password/reset', {
      method: 'POST',
      body: {
        email: 'live-e2e@example.com',
        otp: resetOtp,
        newPassword: 'LivePassword2',
        confirmPassword: 'LivePassword2'
      }
    });
    assert.equal(doReset.status, 200, JSON.stringify(doReset.data));
    assert.equal(doReset.data.user.id, userId);
    assert.equal(doReset.data.user.hasPassword, true);
    assert.equal(doReset.data.user.hasGoogle, true);

    // Old tokens rejected with 401
    assert.equal((await api('/api/me', { headers: { Authorization: `Bearer ${token1}` } })).status, 401);
    assert.equal((await api('/api/me', { headers: { Authorization: `Bearer ${gNative.data.token}` } })).status, 401);

    // New password login works & conversation intact
    const newLogin = await api('/api/login', {
      method: 'POST',
      body: { email: 'live-e2e@example.com', password: 'LivePassword2' }
    });
    assert.equal(newLogin.status, 200);
    assert.equal(newLogin.data.user.id, userId);

    const listConvs = await api('/api/conversations', {
      headers: { Authorization: `Bearer ${newLogin.data.token}` }
    });
    assert.equal(listConvs.status, 200);
    assert.ok(listConvs.data.conversations.some((c) => c.id === convId));

    // Google login still works after password reset
    const gNative2 = await api('/api/auth/google/native', {
      method: 'POST',
      body: { idToken: liveAndroidIdToken, mode: 'login' }
    });
    assert.equal(gNative2.status, 200);
    assert.equal(gNative2.data.user.id, userId);

    // Verify SQLite DB has 1 user + 2 identities
    const dbInspect = new DatabaseSync(path.join(dataDir, 'chat-ocong.db'), { readonly: true });
    const countRow = dbInspect.prepare('SELECT COUNT(*) AS cnt FROM users').get();
    const idRows = dbInspect.prepare('SELECT provider FROM user_identities WHERE user_id = ? ORDER BY provider ASC').all(userId);
    dbInspect.close();
    assert.equal(countRow.cnt, 1);
    assert.deepEqual(idRows.map((r) => r.provider), ['google', 'local']);
  } finally {
    child.kill('SIGTERM');
    await new Promise((res) => {
      const t = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
        res();
      }, 2000);
      child.once('exit', () => {
        clearTimeout(t);
        res();
      });
    });
    await smtp.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
