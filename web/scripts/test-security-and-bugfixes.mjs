import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { computeGroundedNumericStats } from '../chat-ocong/backend/source-verification.js';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

test('send-otp Netlify Function fails closed without secrets and rejects unauthenticated/tampered requests', async () => {
  const sendOtpPath = path.join(rootDir, 'chat-ocong/frontend/netlify/functions/send-otp.js');
  const sendOtp = require(sendOtpPath);

  const prevOtpSecret = process.env.OTP_SERVICE_SECRET;
  const prevJwtSecret = process.env.JWT_SECRET;
  try {
    delete process.env.OTP_SERVICE_SECRET;
    delete process.env.JWT_SECRET;

    const payload = JSON.stringify({ to: 'user@example.com', otp: '123456' });

    const res503 = await sendOtp.handler({
      httpMethod: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload
    });
    assert.equal(res503.statusCode, 503);

    process.env.OTP_SERVICE_SECRET = 'test-otp-secret-123';
    process.env.JWT_SECRET = 'test-jwt-secret-456';

    // Unauthenticated request (original vulnerability scenario) -> 403
    const res403NoAuth = await sendOtp.handler({
      httpMethod: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload
    });
    assert.equal(res403NoAuth.statusCode, 403);

    // Wrong key -> 403
    const res403BadKey = await sendOtp.handler({
      httpMethod: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-otp-service-key': 'wrong-key'
      },
      body: payload
    });
    assert.equal(res403BadKey.statusCode, 403);

    // Expired HMAC timestamp -> 403
    const staleTs = String(Math.floor(Date.now() / 1000) - 600);
    const digest = crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
    const staleSig = crypto.createHmac('sha256', process.env.OTP_SERVICE_SECRET).update(`${staleTs}.${digest}`).digest('hex');
    const res403Expired = await sendOtp.handler({
      httpMethod: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-otp-service-ts': staleTs,
        'x-otp-service-sig': staleSig
      },
      body: payload
    });
    assert.equal(res403Expired.statusCode, 403);

    // Valid HMAC signature + invalid email fails at 400 validation (proving auth middleware passed without invoking SMTP)
    const nowTs = String(Math.floor(Date.now() / 1000));
    const badEmailBody = JSON.stringify({ to: 'not-an-email', otp: '123456' });
    const badEmailDigest = crypto.createHash('sha256').update(badEmailBody, 'utf8').digest('hex');
    const validSig = crypto
      .createHmac('sha256', process.env.OTP_SERVICE_SECRET)
      .update(`${nowTs}.${badEmailDigest}`)
      .digest('hex');

    const res400Validation = await sendOtp.handler({
      httpMethod: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-otp-service-ts': nowTs,
        'x-otp-service-sig': validSig
      },
      body: badEmailBody
    });
    assert.equal(res400Validation.statusCode, 400);
  } finally {
    if (prevOtpSecret === undefined) delete process.env.OTP_SERVICE_SECRET;
    else process.env.OTP_SERVICE_SECRET = prevOtpSecret;
    if (prevJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevJwtSecret;
  }
});

test('computeGroundedNumericStats extracts percentage values and safely escapes regex metacharacters in unitFilter', () => {
  const pctStats = computeGroundedNumericStats([
    { domain: 'a.test', mainText: 'Pertumbuhan mencapai 50% tahun ini.' },
    { domain: 'b.test', mainText: 'Rata-rata adopsi naik menjadi 70%.' }
  ]);
  assert.ok(pctStats, 'Expected grounded percentage stats to match despite whitespace after %');
  assert.equal(pctStats.unit, '%');
  assert.equal(pctStats.sampleCount, 2);
  assert.equal(pctStats.mean, 60);

  const symbolStats = computeGroundedNumericStats(
    [
      { domain: 'c.test', mainText: 'Harga minimum adalah 10$ dan biaya admin 20$.' }
    ],
    '$'
  );
  assert.ok(symbolStats, 'Expected custom metacharacter unitFilter ($) not to throw or treat $ as end-of-string');
  assert.equal(symbolStats.unit, '$');
  assert.equal(symbolStats.sampleCount, 2);
  assert.equal(symbolStats.mean, 15);
});

test('Vendored DOMPurify is upgraded past GHSA-hrxw-jjj6-2g2j (>=3.5.0)', () => {
  const vendorSrc = fs.readFileSync(
    path.join(rootDir, 'chat-ocong/frontend/assets/vendor/purify.min.js'),
    'utf8'
  );
  const versionMatch = vendorSrc.match(/DOMPurify\s+(\d+)\.(\d+)\.(\d+)/);
  assert.ok(versionMatch, 'Expected DOMPurify version header in vendored purify.min.js');
  const major = Number(versionMatch[1]);
  const minor = Number(versionMatch[2]);
  assert.ok(major > 3 || (major === 3 && minor >= 5), `Expected DOMPurify >= 3.5.0, got ${versionMatch[0]}`);
});

test('Worker D1 cold-boot schema, OTP signing, and authHeaders propagation checks', () => {
  const workerSrc = fs.readFileSync(path.join(rootDir, 'chat-ocong/backend/worker.js'), 'utf8');

  assert.match(workerSrc, /async function buildOtpServiceAuthHeaders\(/);
  assert.match(workerSrc, /headers\['X-OTP-Service-Sig'\]/);
  assert.match(workerSrc, /CREATE TABLE IF NOT EXISTS conversations/);
  assert.match(workerSrc, /CREATE TABLE IF NOT EXISTS messages/);
  assert.match(workerSrc, /CREATE TABLE IF NOT EXISTS user_settings/);
  assert.match(workerSrc, /CREATE TABLE IF NOT EXISTS rate_limits/);

  const authRoutesStart = workerSrc.indexOf("if (path === '/api/conversations' && request.method === 'GET')");
  const authRoutesEnd = workerSrc.indexOf("if (path === '/api/rag/documents')");
  assert.ok(authRoutesStart > 0 && authRoutesEnd > authRoutesStart);
  const convUploadSlice = workerSrc.slice(authRoutesStart, authRoutesEnd);
  const missingAuthHeaders = convUploadSlice.match(/jsonResponse\([\s\S]*?,\s*\d+\s*,\s*origin\s*,\s*env\s*\)/g) || [];
  assert.equal(
    missingAuthHeaders.length,
    0,
    `Found jsonResponse calls omitting authHeaders: ${missingAuthHeaders.join('\n')}`
  );
});

test('Frontend script.js and workspace.js concurrency & lifecycle hardening checks', () => {
  const scriptSrc = fs.readFileSync(path.join(rootDir, 'chat-ocong/frontend/script.js'), 'utf8');
  const workspaceSrc = fs.readFileSync(path.join(rootDir, 'chat-ocong/frontend/workspace.js'), 'utf8');

  assert.match(scriptSrc, /convLoadSeq:\s*0/);
  assert.match(scriptSrc, /state\.convLoadSeq !== loadSeq \|\| state\.activeConversationId !== convId/);
  assert.match(scriptSrc, /function clearClientStallWatchdog\(/);
  assert.match(scriptSrc, /function revokeSessionAttachmentUrls\(/);
  assert.doesNotMatch(scriptSrc, /Mode Premium Pro aktif — OpenAI\/Gemini/);

  assert.match(workspaceSrc, /const prevActiveFilePath = ws\.activeFilePath;/);
  assert.match(workspaceSrc, /ws\.activeFilePath = prevActiveFilePath;/);

  const bindStart = workspaceSrc.indexOf('function bindWorkspaceEvents()');
  const bindEnd = workspaceSrc.indexOf('renderAgentSteps();', bindStart);
  const bindBody = workspaceSrc.slice(bindStart, bindEnd);
  const addListenerMatches = bindBody.match(/\.addEventListener\([^)]+\)/g) || [];
  assert.ok(addListenerMatches.length > 20, 'Expected event listeners inside bindWorkspaceEvents');
});
