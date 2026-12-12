// Cryptographic utilities for BYOK (Bring Your Own Key) per-user API key protection.
// Uses Web Crypto AES-256-GCM with HKDF-SHA256 key derivation and per-user AAD binding.
// Compatible with both Cloudflare Workers and Node.js 18+.

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const HKDF_SALT = textEncoder.encode('chat-ocong-byok-v1-salt');
const HKDF_INFO = textEncoder.encode('chat-ocong-byok-aes-256-gcm-v1');
const CIPHER_PREFIX = 'v1:';

function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const clean = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
  const binary = atob(clean + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Resolve dedicated backend encryption secret.
 * Never derives from userId, email, or public constants.
 * @param {Record<string, unknown>} [env]
 * @returns {string}
 */
export function resolveByokMasterSecret(env = {}) {
  const byokSecret = String(env?.BYOK_ENCRYPTION_SECRET || '').trim();
  if (byokSecret && byokSecret.length >= 16) return byokSecret;
  const jwtSecret = String(env?.JWT_SECRET || '').trim();
  if (jwtSecret && jwtSecret.length >= 16) return jwtSecret;
  throw new Error('BYOK_ENCRYPTION_SECRET atau JWT_SECRET belum dikonfigurasi dengan panjang memadai.');
}

/**
 * Derive a domain-separated 256-bit AES-GCM CryptoKey from master secret using HKDF-SHA256.
 * @param {Record<string, unknown>} [env]
 * @returns {Promise<CryptoKey>}
 */
async function deriveByokAesKey(env = {}) {
  const master = resolveByokMasterSecret(env);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(master),
    { name: 'HKDF' },
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      salt: HKDF_SALT,
      info: HKDF_INFO,
      hash: 'SHA-256'
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypt a user API key with AES-256-GCM bound to verified userId via AAD.
 * Output format: `v1:<iv_b64u>:<ciphertext_b64u>`
 *
 * @param {string} plainApiKey
 * @param {number | string} userId
 * @param {Record<string, unknown>} [env]
 * @returns {Promise<string>}
 */
export async function encryptByokApiKey(plainApiKey, userId, env = {}) {
  const cleanKey = String(plainApiKey || '').trim();
  if (!cleanKey) {
    throw new Error('API key kosong tidak dapat dienkripsi.');
  }
  const uid = String(userId ?? '').trim();
  if (!uid) {
    throw new Error('User ID tidak valid untuk enkripsi API key.');
  }

  const aesKey = await deriveByokAesKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = textEncoder.encode(`chat-ocong-byok-user:${uid}`);
  const cipherBuffer = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: aad,
      tagLength: 128
    },
    aesKey,
    textEncoder.encode(cleanKey)
  );

  return `${CIPHER_PREFIX}${toBase64Url(iv)}:${toBase64Url(new Uint8Array(cipherBuffer))}`;
}

/**
 * Decrypt a stored BYOK API key bound to verified userId via AAD.
 * Throws if ciphertext is corrupted, tampered, wrong secret, or belongs to a different userId.
 *
 * @param {string} encryptedPayload
 * @param {number | string} userId
 * @param {Record<string, unknown>} [env]
 * @returns {Promise<string>}
 */
export async function decryptByokApiKey(encryptedPayload, userId, env = {}) {
  const payload = String(encryptedPayload || '').trim();
  if (!payload.startsWith(CIPHER_PREFIX)) {
    throw new Error('Format ciphertext API key tidak valid.');
  }
  const uid = String(userId ?? '').trim();
  if (!uid) {
    throw new Error('User ID tidak valid untuk dekripsi API key.');
  }

  const rest = payload.slice(CIPHER_PREFIX.length);
  const parts = rest.split(':');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error('Struktur ciphertext API key rusak.');
  }

  const iv = fromBase64Url(parts[0]);
  const cipherBytes = fromBase64Url(parts[1]);
  if (iv.byteLength !== 12 || cipherBytes.byteLength < 17) {
    throw new Error('Panjang IV atau ciphertext API key tidak valid.');
  }

  const aesKey = await deriveByokAesKey(env);
  const aad = textEncoder.encode(`chat-ocong-byok-user:${uid}`);
  const plainBuffer = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: aad,
      tagLength: 128
    },
    aesKey,
    cipherBytes
  );
  return textDecoder.decode(plainBuffer);
}

/**
 * Produce a safe masked representation of an API key for UI display only.
 * Never reveals the full secret.
 * @param {unknown} rawKey
 * @returns {string}
 */
export function maskApiKey(rawKey) {
  const clean = String(rawKey || '').trim();
  if (!clean) return '';
  if (clean.length <= 8) {
    return `${'•'.repeat(Math.max(4, clean.length - 2))}${clean.slice(-2)}`;
  }
  if (clean.length <= 14) {
    return `${clean.slice(0, 2)}••••••${clean.slice(-4)}`;
  }
  return `${clean.slice(0, 6)}••••••${clean.slice(-4)}`;
}

/**
 * Redact BYOK secret values and common provider key patterns from error strings or logs.
 * @param {unknown} input
 * @param {string} [rawSecret='']
 * @returns {string}
 */
export function redactByokSecrets(input, rawSecret = '') {
  let out = String(input || '');
  const sec = String(rawSecret || '').trim();
  if (sec) {
    out = out.split(sec).join('[redacted]');
  }
  return out
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/\b(sk-ant-[A-Za-z0-9_-]{8,}|sk-or-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{12,}|nvapi-[A-Za-z0-9_-]{8,}|gsk_[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{12,})\b/g, '[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted]');
}
