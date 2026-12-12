const crypto = require('node:crypto');

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store'
};

const MAX_HMAC_SKEW_SECONDS = 180;

function jsonResponse(statusCode, payload) {
  return {
    statusCode,
    headers: JSON_HEADERS,
    body: JSON.stringify(payload)
  };
}

function getHeader(headers, name) {
  const target = String(name || '').toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? String(v[0] || '') : String(v || '');
    }
  }
  return '';
}

function timingSafeMatch(aStr, bStr) {
  const a = Buffer.from(String(aStr || ''), 'utf8');
  const b = Buffer.from(String(bStr || ''), 'utf8');
  if (!a.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function fromBase64Url(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

function verifyJwtHs256(token, secret) {
  if (!token || !secret) return null;
  const parts = String(token).split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest();
  const actualSig = fromBase64Url(sigB64);
  if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
    return null;
  }
  try {
    const payload = JSON.parse(fromBase64Url(payloadB64).toString('utf8'));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function isSafeServiceUrl(rawUrl) {
  const clean = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  try {
    const u = new URL(clean);
    if (u.protocol === 'https:') return clean;
    if (
      u.protocol === 'http:' &&
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]')
    ) {
      return clean;
    }
    return '';
  } catch {
    return '';
  }
}

function buildNetlifyCapabilities(env = process.env) {
  const serviceUrl = isSafeServiceUrl(env.TERMINAL_SERVICE_URL);
  const serviceSecret = String(env.TERMINAL_SERVICE_SECRET || '').trim();
  const remoteConfigured = Boolean(serviceUrl && serviceSecret);

  return {
    runtime: 'netlify',
    runtimeRequested: String(env.TERMINAL_RUNTIME || 'netlify').toLowerCase(),
    platform: process.platform,
    arch: process.arch,
    supported: false,
    remoteConfigured,
    ptyBackend: remoteConfigured ? 'remote-linux-proxy' : 'unsupported',
    nodejs: { available: true, version: process.version },
    websocket: {
      available: false,
      persistentServerWs: false,
      remoteSupported: remoteConfigured
    },
    nodePty: {
      installed: false,
      available: false,
      reason: 'Native C++ addon node-pty tidak dapat berjalan secara persisten di Netlify Functions.'
    },
    bash: {
      available: false,
      path: '/usr/bin/bash'
    },
    python3: {
      available: false,
      path: '/usr/bin/python3'
    },
    childProcess: {
      available: false,
      persistent: false
    },
    interactiveSession: false,
    writableWorkspace: false,
    nonRootEnforced: true,
    limitations: [
      'Netlify Functions bersifat stateless/ephemeral HTTP (timeout pendek), sehingga tidak mendukung WebSocket persisten, node-pty, atau sesi shell /usr/bin/bash interaktif lokal.',
      remoteConfigured
        ? 'Mode Remote Bridge aktif: perintah terminal diteruskan secara terotentikasi (HMAC + X-Terminal-Secret) ke layanan Linux self-hosted.'
        : 'Konfigurasikan TERMINAL_SERVICE_URL dan TERMINAL_SERVICE_SECRET di Netlify Environment Variables agar terminal tersambung ke server Linux self-hosted.'
    ]
  };
}

function signProxyHeaders(secret, userId, projectId, rawBody, authHeader) {
  const ts = Math.floor(Date.now() / 1000);
  const uid = String(userId || '');
  const pid = String(projectId || '');
  const bodyHash = crypto.createHash('sha256').update(String(rawBody || ''), 'utf8').digest('hex');
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${ts}.${uid}.${pid}.${bodyHash}`)
    .digest('hex');
  const out = {
    'X-Terminal-Secret': secret,
    'X-Terminal-Ts': String(ts),
    'X-Terminal-Sig': sig,
    ...(uid ? { 'X-Terminal-User-Id': uid } : {}),
    ...(pid ? { 'X-Terminal-Project-Id': pid } : {})
  };
  if (authHeader) out.Authorization = authHeader;
  return out;
}

exports.buildNetlifyCapabilities = buildNetlifyCapabilities;

exports.handler = async (event) => {
  const method = String(event.httpMethod || 'GET').toUpperCase();
  const rawPath = String(event.path || '/');
  const normalizedPath = rawPath.replace(/^\/\.netlify\/functions\/terminal/, '/api/terminal');
  const capabilities = buildNetlifyCapabilities(process.env);

  if (normalizedPath.endsWith('/capabilities') && method === 'GET') {
    return jsonResponse(200, { ok: true, capabilities });
  }

  const rawBody = event.isBase64Encoded
    ? Buffer.from(String(event.body || ''), 'base64').toString('utf8')
    : String(event.body || '');

  const authHeader = getHeader(event.headers, 'authorization');
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const jwtSecret = String(process.env.JWT_SECRET || '').trim();

  if (!jwtSecret) {
    return jsonResponse(503, { ok: false, error: 'JWT_SECRET belum dikonfigurasi pada Netlify environment.' });
  }
  const jwtPayload = verifyJwtHs256(bearerToken, jwtSecret);
  if (!jwtPayload || !jwtPayload.sub) {
    return jsonResponse(401, { ok: false, error: 'Unauthorized. Login diperlukan untuk mengakses Terminal.' });
  }

  const headerSecret = getHeader(event.headers, 'x-terminal-secret').trim();
  const configuredSecret = String(process.env.TERMINAL_SERVICE_SECRET || '').trim();
  if (headerSecret && (!configuredSecret || !timingSafeMatch(configuredSecret, headerSecret))) {
    return jsonResponse(403, { ok: false, error: 'TERMINAL_SERVICE_SECRET tidak valid.' });
  }

  const headerTs = getHeader(event.headers, 'x-terminal-ts').trim();
  const headerSig = getHeader(event.headers, 'x-terminal-sig').trim();
  if (headerTs || headerSig) {
    const tsNum = Number(headerTs);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!configuredSecret || !Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > MAX_HMAC_SKEW_SECONDS) {
      return jsonResponse(403, { ok: false, error: 'Timestamp tanda tangan terminal kedaluwarsa.' });
    }
    const reqUid = getHeader(event.headers, 'x-terminal-user-id').trim();
    const reqPid = getHeader(event.headers, 'x-terminal-project-id').trim();
    const bodyHash = crypto.createHash('sha256').update(rawBody, 'utf8').digest('hex');
    const expectedSig = crypto
      .createHmac('sha256', configuredSecret)
      .update(`${tsNum}.${reqUid}.${reqPid}.${bodyHash}`)
      .digest('hex');
    if (!timingSafeMatch(expectedSig, headerSig.toLowerCase())) {
      return jsonResponse(403, { ok: false, error: 'Tanda tangan HMAC terminal tidak valid.' });
    }
  }

  const serviceUrl = isSafeServiceUrl(process.env.TERMINAL_SERVICE_URL);
  if (!serviceUrl || !configuredSecret) {
    return jsonResponse(501, {
      ok: false,
      runtime: 'netlify',
      errorCode: 'TERMINAL_NETLIFY_UNSUPPORTED_PTY',
      error:
        'Netlify tidak mendukung Real Linux Terminal (PTY / WebSocket / bash persisten) secara lokal. Konfigurasikan TERMINAL_SERVICE_URL & TERMINAL_SERVICE_SECRET untuk menyambungkan backend Linux self-hosted.',
      capabilities
    });
  }

  let parsedBody = null;
  if (rawBody && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      parsedBody = null;
    }
  }
  const projectId =
    String(event.queryStringParameters?.projectId || parsedBody?.projectId || '').trim();

  const qs = event.rawQuery ? `?${event.rawQuery}` : '';
  const targetUrl = `${serviceUrl}${normalizedPath}${qs}`;
  const fwdHeaders = {
    ...signProxyHeaders(configuredSecret, jwtPayload.sub, projectId, rawBody, authHeader),
    ...(rawBody ? { 'Content-Type': 'application/json' } : {})
  };

  try {
    const upstreamRes = await fetch(targetUrl, {
      method,
      headers: fwdHeaders,
      ...(rawBody && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? { body: rawBody } : {})
    });
    const text = await upstreamRes.text();
    return {
      statusCode: upstreamRes.status,
      headers: JSON_HEADERS,
      body: text
    };
  } catch (err) {
    return jsonResponse(503, {
      ok: false,
      runtime: 'netlify',
      errorCode: 'TERMINAL_REMOTE_UNREACHABLE',
      error: `Gagal menghubungi Linux Terminal Service: ${err instanceof Error ? err.message : 'Network error'}`
    });
  }
};
