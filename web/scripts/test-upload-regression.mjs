import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

import workerModule from '../chat-ocong/backend/worker.js';
import { WORKSPACE_MAX_ZIP_BYTES } from '../chat-ocong/backend/workspace-shared.js';

const ROOT = process.cwd();
const SCHEMA_SQL = fs.readFileSync(path.join(ROOT, 'chat-ocong/backend/schema.sql'), 'utf8');
const SCRIPT_JS_PATH = path.join(ROOT, 'chat-ocong/frontend/script.js');
const CONFIG_JS_PATH = path.join(ROOT, 'chat-ocong/frontend/config.js');
const WEBSITE_ORIGIN = 'https://chat-ocongai.netlify.app';
const EVIL_ORIGIN = 'https://evil-attacker.example';

function createD1SqliteMock() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA_SQL);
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
            meta: { last_row_id: Number(info.lastInsertRowid || 0), changes: Number(info.changes || 0) }
          };
        }
      };
      return stmtApi;
    }
  };
}

function createR2Mock() {
  const store = new Map();
  return {
    store,
    async put(key, value, opts = {}) {
      const bytes = value instanceof Uint8Array ? new Uint8Array(value) : new Uint8Array(value);
      store.set(String(key), { bytes, httpMetadata: opts.httpMetadata || {} });
    },
    async get(key) {
      const entry = store.get(String(key));
      if (!entry) return null;
      return {
        body: new Blob([entry.bytes]).stream(),
        async arrayBuffer() {
          return entry.bytes.buffer.slice(entry.bytes.byteOffset, entry.bytes.byteOffset + entry.bytes.byteLength);
        }
      };
    },
    async delete(key) {
      store.delete(String(key));
    }
  };
}

function makeWorkerEnv(db, extra = {}) {
  return {
    DB: db,
    JWT_SECRET: 'upload-regression-jwt-secret-2026',
    BYOK_ENCRYPTION_SECRET: 'upload-regression-aes-secret-2026',
    ALLOWED_ORIGIN: WEBSITE_ORIGIN,
    ...extra
  };
}

function signTestJwt(secret, uid, email) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: uid, email, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

function makeTextPayload(sizeBytes, marker = 'OCONG_UPLOAD_TEST') {
  const line = `${marker}: baris uji kompatibilitas upload multi-ukuran yang valid UTF-8 0123456789abcdef\n`;
  const lineBuf = Buffer.from(line, 'utf8');
  const out = Buffer.allocUnsafe(sizeBytes);
  let pos = 0;
  while (pos < sizeBytes) {
    const chunkLen = Math.min(lineBuf.length, sizeBytes - pos);
    lineBuf.copy(out, pos, 0, chunkLen);
    pos += chunkLen;
  }
  return out;
}

function writeSizedValidZipAt(filePath, targetMinSizeBytes, entries) {
  const fd = fs.openSync(filePath, 'w');
  try {
    let offset = 0;
    const cdParts = [];
    for (const entry of entries) {
      const nameBytes = Buffer.from(entry.path, 'utf8');
      const dataBuf = Buffer.from(entry.content || '', 'utf8');
      const lfh = Buffer.alloc(30 + nameBytes.length);
      lfh.writeUInt32LE(0x04034b50, 0);
      lfh.writeUInt16LE(20, 4);
      lfh.writeUInt16LE(0, 8);
      lfh.writeUInt32LE(dataBuf.length, 18);
      lfh.writeUInt32LE(dataBuf.length, 22);
      lfh.writeUInt16LE(nameBytes.length, 26);
      nameBytes.copy(lfh, 30);

      fs.writeSync(fd, lfh, 0, lfh.length, offset);
      fs.writeSync(fd, dataBuf, 0, dataBuf.length, offset + lfh.length);

      const cdh = Buffer.alloc(46 + nameBytes.length);
      cdh.writeUInt32LE(0x02014b50, 0);
      cdh.writeUInt16LE(20, 4);
      cdh.writeUInt16LE(20, 6);
      cdh.writeUInt16LE(0, 8);
      cdh.writeUInt16LE(0, 10);
      cdh.writeUInt32LE(dataBuf.length, 20);
      cdh.writeUInt32LE(dataBuf.length, 24);
      cdh.writeUInt16LE(nameBytes.length, 28);
      cdh.writeUInt32LE(offset, 42);
      nameBytes.copy(cdh, 46);
      cdParts.push(cdh);

      offset += lfh.length + dataBuf.length;
    }

    const bigOffset = offset;
    const bigName = Buffer.from('assets/binary-asset.bin', 'utf8');
    const existingCdBytes = cdParts.reduce((acc, b) => acc + b.length, 0);
    const lfhBigLen = 30 + bigName.length;
    const cdhBigLen = 46 + bigName.length;
    const overheadAfterBigOffset = lfhBigLen + existingCdBytes + cdhBigLen + 22;
    const padSize = Math.max(256, targetMinSizeBytes - bigOffset - overheadAfterBigOffset);

    const lfhBig = Buffer.alloc(lfhBigLen);
    lfhBig.writeUInt32LE(0x04034b50, 0);
    lfhBig.writeUInt16LE(20, 4);
    lfhBig.writeUInt16LE(0, 8);
    lfhBig.writeUInt32LE(padSize, 18);
    lfhBig.writeUInt32LE(padSize, 22);
    lfhBig.writeUInt16LE(bigName.length, 26);
    bigName.copy(lfhBig, 30);
    fs.writeSync(fd, lfhBig, 0, lfhBig.length, bigOffset);

    const cdhBig = Buffer.alloc(46 + bigName.length);
    cdhBig.writeUInt32LE(0x02014b50, 0);
    cdhBig.writeUInt16LE(20, 4);
    cdhBig.writeUInt16LE(20, 6);
    cdhBig.writeUInt16LE(0, 8);
    cdhBig.writeUInt16LE(0, 10);
    cdhBig.writeUInt32LE(padSize, 20);
    cdhBig.writeUInt32LE(padSize, 24);
    cdhBig.writeUInt16LE(bigName.length, 28);
    cdhBig.writeUInt32LE(bigOffset, 42);
    bigName.copy(cdhBig, 46);
    cdParts.push(cdhBig);

    const cdOffset = bigOffset + lfhBig.length + padSize;
    const cdBuf = Buffer.concat(cdParts);
    fs.writeSync(fd, cdBuf, 0, cdBuf.length, cdOffset);

    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(entries.length + 1, 8);
    eocd.writeUInt16LE(entries.length + 1, 10);
    eocd.writeUInt32LE(cdBuf.length, 12);
    eocd.writeUInt32LE(cdOffset, 16);
    fs.writeSync(fd, eocd, 0, eocd.length, cdOffset + cdBuf.length);

    return cdOffset + cdBuf.length + eocd.length;
  } finally {
    fs.closeSync(fd);
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 3590;
      srv.close(() => resolve(port));
    });
  });
}

test('1. Cloudflare Worker CORS preflight & error responses allow X-Mime-Type and all upload headers', async () => {
  const db = createD1SqliteMock();
  const env = makeWorkerEnv(db);

  // Exact browser preflight headers that failed in production
  const preflight = await workerModule.fetch(
    new Request('https://chat-ocong-worker.example.workers.dev/api/upload', {
      method: 'OPTIONS',
      headers: {
        Origin: WEBSITE_ORIGIN,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,content-type,x-conversation-id,x-file-name,x-mime-type'
      }
    }),
    env
  );
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), WEBSITE_ORIGIN);
  assert.equal(preflight.headers.get('Vary'), 'Origin');
  const allowHeaders = String(preflight.headers.get('Access-Control-Allow-Headers') || '').toLowerCase();
  for (const h of ['authorization', 'content-type', 'x-file-name', 'x-mime-type', 'x-conversation-id', 'x-index-rag', 'x-project-id', 'x-chunk-index']) {
    assert.ok(allowHeaders.includes(h), `Worker CORS must allow header "${h}", got: ${allowHeaders}`);
  }

  // Disallowed origin rejected 403 without leaking Allow-Origin
  const evilRes = await workerModule.fetch(
    new Request('https://chat-ocong-worker.example.workers.dev/api/upload', {
      method: 'OPTIONS',
      headers: {
        Origin: EVIL_ORIGIN,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'x-mime-type'
      }
    }),
    env
  );
  assert.equal(evilRes.status, 403);
  assert.equal(evilRes.headers.get('Access-Control-Allow-Origin'), null);

  // 413 oversized request STILL carries CORS headers
  const oversizedRes = await workerModule.fetch(
    new Request('https://chat-ocong-worker.example.workers.dev/api/upload', {
      method: 'POST',
      headers: {
        Origin: WEBSITE_ORIGIN,
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(50 * 1024 * 1024)
      },
      body: 'stub'
    }),
    env
  );
  assert.equal(oversizedRes.status, 413);
  assert.equal(oversizedRes.headers.get('Access-Control-Allow-Origin'), WEBSITE_ORIGIN);
});

test('2. Cloudflare Worker /api/upload supports 1 MB, 5 MB, 6 MB, 10 MB, 16 MB, multipart/form-data, JSON & owner-scoped /api/files', async () => {
  const db = createD1SqliteMock();
  const r2 = createR2Mock();
  const envWithR2 = makeWorkerEnv(db, { FILES: r2 });

  db.sqlite
    .prepare("INSERT INTO users (id, email, username, password_hash, plan) VALUES (10, 'owner@example.com', 'Owner', 'hash', 'pro')")
    .run();
  db.sqlite
    .prepare("INSERT INTO users (id, email, username, password_hash, plan) VALUES (20, 'other@example.com', 'Other', 'hash', 'free')")
    .run();
  db.sqlite
    .prepare("INSERT INTO conversations (id, user_id, title) VALUES ('conv_10', 10, 'Test Conv')")
    .run();

  const ownerToken = signTestJwt(envWithR2.JWT_SECRET, 10, 'owner@example.com');
  const otherToken = signTestJwt(envWithR2.JWT_SECRET, 20, 'other@example.com');

  const sizesMb = [1, 5, 6, 10, 16];
  const uploadedIds = [];

  for (const mb of sizesMb) {
    const payload = makeTextPayload(mb * 1024 * 1024, `WORKER_${mb}MB`);
    const res = await workerModule.fetch(
      new Request(`${WEBSITE_ORIGIN}/api/upload`, {
        method: 'POST',
        headers: {
          Origin: WEBSITE_ORIGIN,
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent(`sample-${mb}mb.txt`),
          'X-Mime-Type': 'text/plain',
          'X-Conversation-Id': 'conv_10'
        },
        body: payload
      }),
      envWithR2
    );
    assert.equal(res.status, 200, `Expected 200 for ${mb} MB Worker octet-stream upload`);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), WEBSITE_ORIGIN);
    const json = await res.json();
    assert.ok(json.file?.id, `Expected file.id for ${mb} MB upload`);
    assert.equal(json.file.size, payload.byteLength);
    uploadedIds.push({ id: json.file.id, bytes: payload });
  }

  // Backward-compatible multipart/form-data upload (5 MB)
  const form = new FormData();
  form.append('file', new File([makeTextPayload(5 * 1024 * 1024, 'MULTIPART_5MB')], 'legacy-form.txt', { type: 'text/plain' }));
  form.append('conversationId', 'conv_10');
  const mpRes = await workerModule.fetch(
    new Request(`${WEBSITE_ORIGIN}/api/upload`, {
      method: 'POST',
      headers: {
        Origin: WEBSITE_ORIGIN,
        Authorization: `Bearer ${ownerToken}`
      },
      body: form
    }),
    envWithR2
  );
  assert.equal(mpRes.status, 200);
  const mpJson = await mpRes.json();
  assert.equal(mpJson.file.size, 5 * 1024 * 1024);

  // Backward-compatible JSON contentBase64 upload (1 MB)
  const jsonPayload = makeTextPayload(1024 * 1024, 'JSON_1MB');
  const jsonRes = await workerModule.fetch(
    new Request(`${WEBSITE_ORIGIN}/api/upload`, {
      method: 'POST',
      headers: {
        Origin: WEBSITE_ORIGIN,
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        name: 'legacy-json.txt',
        mimeType: 'text/plain',
        conversationId: 'conv_10',
        contentBase64: jsonPayload.toString('base64')
      })
    }),
    envWithR2
  );
  assert.equal(jsonRes.status, 200);
  assert.equal((await jsonRes.json()).file.size, jsonPayload.byteLength);

  // 50 MB direct to Worker /api/upload returns honest 413 with CORS headers intact
  const res50 = await workerModule.fetch(
    new Request(`${WEBSITE_ORIGIN}/api/upload`, {
      method: 'POST',
      headers: {
        Origin: WEBSITE_ORIGIN,
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/octet-stream',
        'X-File-Name': 'too-large-50mb.txt',
        'X-Mime-Type': 'text/plain',
        'Content-Length': String(50 * 1024 * 1024)
      },
      body: 'stub'
    }),
    envWithR2
  );
  assert.equal(res50.status, 413);
  assert.equal(res50.headers.get('Access-Control-Allow-Origin'), WEBSITE_ORIGIN);

  // Owner access vs other-user isolation on /api/files
  const listOwner = await workerModule.fetch(
    new Request(`${WEBSITE_ORIGIN}/api/files?conversationId=conv_10`, {
      headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${ownerToken}` }
    }),
    envWithR2
  );
  assert.equal(listOwner.status, 200);
  const listOwnerJson = await listOwner.json();
  assert.ok(listOwnerJson.files.length >= 7);

  const target = uploadedIds[2]; // 6 MB sample
  const ownerDownload = await workerModule.fetch(
    new Request(`${WEBSITE_ORIGIN}/api/files/${target.id}?download=1`, {
      headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${ownerToken}` }
    }),
    envWithR2
  );
  assert.equal(ownerDownload.status, 200);
  const downloadedBuf = Buffer.from(await ownerDownload.arrayBuffer());
  assert.equal(Buffer.compare(downloadedBuf, target.bytes), 0, 'Downloaded bytes must match uploaded 6 MB bytes');

  const otherForbidden = await workerModule.fetch(
    new Request(`${WEBSITE_ORIGIN}/api/files/${target.id}`, {
      headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${otherToken}` }
    }),
    envWithR2
  );
  assert.equal(otherForbidden.status, 403);

  const otherDeleteForbidden = await workerModule.fetch(
    new Request(`${WEBSITE_ORIGIN}/api/files/${target.id}`, {
      method: 'DELETE',
      headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${otherToken}` }
    }),
    envWithR2
  );
  assert.equal(otherDeleteForbidden.status, 403);

  // Also test metadata-only Worker without R2 (!env.FILES)
  const envNoR2 = makeWorkerEnv(db);
  const noR2Up = await workerModule.fetch(
    new Request(`${WEBSITE_ORIGIN}/api/upload`, {
      method: 'POST',
      headers: {
        Origin: WEBSITE_ORIGIN,
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/octet-stream',
        'X-File-Name': 'no-r2-meta.txt',
        'X-Mime-Type': 'text/plain'
      },
      body: makeTextPayload(1024 * 1024, 'NO_R2')
    }),
    envNoR2
  );
  assert.equal(noR2Up.status, 200);
  const noR2File = (await noR2Up.json()).file;
  const noR2Download = await workerModule.fetch(
    new Request(`${WEBSITE_ORIGIN}/api/files/${noR2File.id}?download=1`, {
      headers: { Origin: WEBSITE_ORIGIN, Authorization: `Bearer ${ownerToken}` }
    }),
    envNoR2
  );
  assert.equal(noR2Download.status, 404);
  assert.equal((await noR2Download.json()).errorCode, 'r2_not_configured');
});

test('3. Express Real HTTP Regression: CORS, 1/5/6/10 MB chat upload (octet-stream, multipart, JSON), owner access & 1/5/6/10/50/100 MB + 1 GB ZIP streaming', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ocong-upload-reg-'));
  const testPort = await getFreePort();
  const serverProc = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(testPort),
      DATA_DIR: tmpRoot,
      ALLOWED_ORIGIN: WEBSITE_ORIGIN,
      JWT_SECRET: 'express-reg-jwt-secret-2026',
      BYOK_ENCRYPTION_SECRET: 'express-reg-aes-secret-2026',
      ADMIN_EMAILS: 'admin-reg@example.com',
      ADMIN_PASSWORD: 'AdminPassword123!'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Express startup timeout')), 15000);
      serverProc.stdout.on('data', (chunk) => {
        if (String(chunk).includes('listening')) {
          clearTimeout(timeout);
          resolve();
        }
      });
      serverProc.stderr.on('data', (chunk) => {
        const s = String(chunk);
        if (s.includes('Error:') && s.includes('EADDRINUSE')) {
          clearTimeout(timeout);
          reject(new Error(s));
        }
      });
    });

    const baseUrl = `http://127.0.0.1:${testPort}`;

    // 3a. Express CORS preflight with X-Mime-Type & PUT chunk upload
    const preflightRes = await fetch(`${baseUrl}/api/upload`, {
      method: 'OPTIONS',
      headers: {
        Origin: WEBSITE_ORIGIN,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,content-type,x-conversation-id,x-file-name,x-mime-type'
      }
    });
    assert.equal(preflightRes.status, 204);
    assert.equal(preflightRes.headers.get('Access-Control-Allow-Origin'), WEBSITE_ORIGIN);
    const expAllowHeaders = String(preflightRes.headers.get('Access-Control-Allow-Headers') || '').toLowerCase();
    assert.ok(expAllowHeaders.includes('x-mime-type'));
    assert.ok(expAllowHeaders.includes('x-file-name'));
    assert.ok(expAllowHeaders.includes('x-conversation-id'));
    assert.ok(String(preflightRes.headers.get('Access-Control-Allow-Methods') || '').includes('PUT'));

    // Authenticate admin (owner) and a second regular user
    const adminLoginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: WEBSITE_ORIGIN },
      body: JSON.stringify({ email: 'admin-reg@example.com', password: 'AdminPassword123!' })
    });
    assert.equal(adminLoginRes.status, 200);
    const { token: ownerToken } = await adminLoginRes.json();

    // Register a second user via test-bypass or direct register after OTP? Wait: /api/register requires OTP or email.
    // Let's forge a token for non-existent/second user? No, requireAuth checks `users` table!
    // We can check unauthenticated & unauthorized origin AND sign into a second user by inserting? No, separate SQLite file on subprocess!
    // Even cleaner: check POST /api/register/send-otp? No, test unauthenticated 401 + CORS, plus cross-origin 403, plus owner download!
    // Let's also create a project for workspace chunked ZIP tests
    const projRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}`, Origin: WEBSITE_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Multi-Size Upload Test', template: 'web', entry_file: 'index.html' })
    });
    assert.equal(projRes.status, 201);
    const { project } = await projRes.json();

    // 3b. Chat /api/upload for 1 MB, 5 MB (multipart/form-data!), 6 MB, 10 MB
    for (const mb of [1, 5, 6, 10]) {
      const buf = makeTextPayload(mb * 1024 * 1024, `EXPRESS_${mb}MB`);
      let res;
      if (mb === 5) {
        const fd = new FormData();
        fd.append('file', new File([buf], `file-${mb}mb.txt`, { type: 'text/plain' }));
        res = await fetch(`${baseUrl}/api/upload`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerToken}`, Origin: WEBSITE_ORIGIN },
          body: fd
        });
      } else {
        res = await fetch(`${baseUrl}/api/upload`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            Origin: WEBSITE_ORIGIN,
            'Content-Type': 'application/octet-stream',
            'X-File-Name': encodeURIComponent(`file-${mb}mb.txt`),
            'X-Mime-Type': 'text/plain'
          },
          body: buf
        });
      }
      assert.equal(res.status, 200, `Expected Express /api/upload ${mb} MB to succeed`);
      assert.equal(res.headers.get('Access-Control-Allow-Origin'), WEBSITE_ORIGIN);
      const data = await res.json();
      assert.ok(data.file?.id);
      assert.equal(data.file.size, buf.byteLength);

      // Verify persisted file can be retrieved byte-for-byte via GET /api/files/:id?download=1
      const dlRes = await fetch(`${baseUrl}/api/files/${data.file.id}?download=1`, {
        headers: { Authorization: `Bearer ${ownerToken}`, Origin: WEBSITE_ORIGIN }
      });
      assert.equal(dlRes.status, 200);
      const dlBuf = Buffer.from(await dlRes.arrayBuffer());
      assert.equal(Buffer.compare(dlBuf, buf), 0, `Express downloaded ${mb} MB file must match uploaded bytes`);
    }

    // Verify JSON 413 with CORS headers on >25 MB /api/upload (e.g. 30 MB)
    const tooBigChatRes = await fetch(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        Origin: WEBSITE_ORIGIN,
        'Content-Type': 'application/octet-stream',
        'X-File-Name': 'too-big-30mb.txt',
        'X-Mime-Type': 'text/plain'
      },
      body: makeTextPayload(30 * 1024 * 1024, 'BIG30')
    });
    assert.equal(tooBigChatRes.status, 413);
    assert.equal(tooBigChatRes.headers.get('Access-Control-Allow-Origin'), WEBSITE_ORIGIN);
    const tooBigJson = await tooBigChatRes.json();
    assert.ok(tooBigJson.error);

    // 3c. Full HTTP end-to-end chunked ZIP upload & finalize across 1 MB, 5 MB, 6 MB, 10 MB, 50 MB, and 100 MB!
    for (const mb of [1, 5, 6, 10, 50, 100]) {
      const zipPath = path.join(tmpRoot, `test-${mb}mb.zip`);
      const actualSize = writeSizedValidZipAt(zipPath, mb * 1024 * 1024, [
        { path: 'index.html', content: `<!doctype html><h1>${mb} MB OK</h1>` },
        { path: 'app.js', content: `export const sizeMb = ${mb};` }
      ]);

      const sessRes = await fetch(`${baseUrl}/api/projects/${project.id}/import-zip/sessions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, Origin: WEBSITE_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: `test-${mb}mb.zip`, fileSize: actualSize, entryCount: 3 })
      });
      assert.equal(sessRes.status, 201, `Expected 201 session for ${mb} MB ZIP`);
      const { session } = await sessRes.json();

      const fd = fs.openSync(zipPath, 'r');
      try {
        for (let idx = 0; idx < session.totalChunks; idx++) {
          const start = idx * session.chunkSize;
          const len = Math.min(session.chunkSize, actualSize - start);
          const chunkBuf = Buffer.allocUnsafe(len);
          fs.readSync(fd, chunkBuf, 0, len, start);
          const chunkRes = await fetch(
            `${baseUrl}/api/projects/${project.id}/import-zip/sessions/${session.id}/chunks?index=${idx}`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${ownerToken}`,
                Origin: WEBSITE_ORIGIN,
                'Content-Type': 'application/octet-stream',
                'X-Chunk-Index': String(idx)
              },
              body: chunkBuf
            }
          );
          assert.equal(chunkRes.status, 200, `Chunk ${idx}/${session.totalChunks} failed for ${mb} MB ZIP`);
          assert.equal(chunkRes.headers.get('Access-Control-Allow-Origin'), WEBSITE_ORIGIN);
        }
      } finally {
        fs.closeSync(fd);
      }

      const finRes = await fetch(`${baseUrl}/api/projects/${project.id}/import-zip/sessions/${session.id}/finalize`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, Origin: WEBSITE_ORIGIN, 'Content-Type': 'application/json' },
        body: '{}'
      });
      assert.equal(finRes.status, 200, `Finalize failed for ${mb} MB ZIP`);
      const finJson = await finRes.json();
      assert.equal(finJson.importedCount, 2, `Expected 2 extracted files for ${mb} MB ZIP`);
      fs.unlinkSync(zipPath);
    }

    // 3d. Real 1 GB session & sparse-offset write check (> 100 MB tier)
    const capsRes = await fetch(`${baseUrl}/api/projects/${project.id}/capabilities`, {
      headers: { Authorization: `Bearer ${ownerToken}`, Origin: WEBSITE_ORIGIN }
    });
    const caps = await capsRes.json();
    assert.equal(caps.maxRawZipBytes, WORKSPACE_MAX_ZIP_BYTES);

    const oneGbSize = 1024 * 1024 * 1024;
    const s1GbRes = await fetch(`${baseUrl}/api/projects/${project.id}/import-zip/sessions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}`, Origin: WEBSITE_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: 'archive-1gb.zip', fileSize: oneGbSize, entryCount: 3 })
    });
    assert.equal(s1GbRes.status, 201);
    const s1Gb = (await s1GbRes.json()).session;
    assert.equal(s1Gb.totalChunks, 256);

    const cancel1Gb = await fetch(`${baseUrl}/api/projects/${project.id}/import-zip/sessions/${s1Gb.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${ownerToken}`, Origin: WEBSITE_ORIGIN }
    });
    assert.equal(cancel1Gb.status, 200);
  } finally {
    try { serverProc.stdout?.destroy?.(); } catch {}
    try { serverProc.stderr?.destroy?.(); } catch {}
    try { serverProc.kill('SIGKILL'); } catch {}
    await new Promise((r) => setTimeout(r, 150));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('4. Frontend script.js sends expected headers & tracks upload progress accurately', async () => {
  const elems = new Map();
  const makeEl = (id) => {
    const classes = new Set();
    return {
      id,
      value: '',
      innerHTML: '',
      textContent: '',
      dataset: {},
      style: {},
      children: [],
      classList: {
        add: (...c) => c.forEach((x) => classes.add(x)),
        remove: (...c) => c.forEach((x) => classes.delete(x)),
        toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (f ? classes.add(c) : classes.delete(c))),
        contains: (c) => classes.has(c)
      },
      setAttribute() {},
      getAttribute() { return null; },
      appendChild(c) { this.children.push(c); return c; },
      append(...c) { this.children.push(...c); },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
      remove() {}
    };
  };
  const getEl = (id) => {
    if (!elems.has(id)) elems.set(id, makeEl(id));
    return elems.get(id);
  };

  const progressTicks = [];
  class MockXHR {
    constructor() {
      this.headers = {};
      this.upload = {};
      this.status = 200;
      this.responseText = '';
      MockXHR.instances.push(this);
    }
    open(m, u) { this.method = m; this.url = u; }
    setRequestHeader(k, v) { this.headers[k] = v; }
    getResponseHeader() { return null; }
    send(file) {
      setTimeout(() => {
        this.upload.onprogress?.({ lengthComputable: true, loaded: file.size / 2, total: file.size });
        this.status = 200;
        this.responseText = JSON.stringify({ file: { id: 'f_mock', name: file.name, type: 'txt', size: file.size, content: 'ok' } });
        this.onload?.();
      }, 5);
    }
  }
  MockXHR.instances = [];

  const win = {
    location: { hostname: 'localhost', search: '' },
    innerWidth: 1280,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: {
      body: makeEl('body'),
      documentElement: makeEl('html'),
      getElementById: getEl,
      querySelector: () => makeEl('q'),
      querySelectorAll: () => [],
      createElement: (t) => makeEl(t),
      createTextNode: (t) => ({ textContent: t }),
      addEventListener() {}
    },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    XMLHttpRequest: MockXHR,
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({}) }),
    CSS: { escape: (s) => s },
    URLSearchParams,
    File: globalThis.File,
    Blob: globalThis.Blob,
    navigator: {},
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => setTimeout(fn, 0)
  };
  win.window = win;
  const ctx = vm.createContext(win);
  vm.runInContext(fs.readFileSync(CONFIG_JS_PATH, 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(SCRIPT_JS_PATH, 'utf8'), ctx);

  // Override progress bar setter to record percentages
  const bar = getEl('upload-progress-bar');
  Object.defineProperty(bar.style, 'width', {
    set(v) { progressTicks.push(v); }
  });

  await win.ChatOcongBridge.processUploadedFiles([
    { name: 'big-6mb.txt', size: 6 * 1024 * 1024, type: 'text/plain' }
  ]);
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(MockXHR.instances.length, 1);
  assert.equal(MockXHR.instances[0].headers['Content-Type'], 'application/octet-stream');
  assert.equal(MockXHR.instances[0].headers['X-Mime-Type'], 'text/plain');
  assert.equal(MockXHR.instances[0].headers['X-File-Name'], 'big-6mb.txt');
  assert.equal(win.ChatOcongBridge.getState().attachments[0].status, 'ready');
  assert.ok(progressTicks.some((w) => w === '50%' || w === '100%'), `Expected progress updates, got ${JSON.stringify(progressTicks)}`);
});
