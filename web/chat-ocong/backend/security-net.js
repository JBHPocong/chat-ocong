// SSRF-safe public HTTP/HTTPS URL validator and bounded streaming fetcher.
// Compatible with both Cloudflare Workers (V8 isolates) and Node.js.

const PRIVATE_OR_INTERNAL_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.localdomain',
  '.home.arpa',
  '.arpa',
  '.lan',
  '.home',
  '.corp',
  '.intranet',
  '.private'
];

const BLOCKED_EXACT_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
  '169.254.169.254',
  '100.100.100.200',
  'fd00:ec2::254'
]);

/**
 * Parse single-part or dotted numeric IPv4 (decimal, octal, hex, shorthand like 127.1)
 * into 4 octets `[a, b, c, d]`, or null if hostname is a normal domain.
 * @param {string} host
 * @returns {[number, number, number, number] | null}
 */
function parseObfuscatedOrStandardIPv4(host) {
  const clean = String(host || '').trim().toLowerCase();
  if (!clean) return null;

  // Reject anything containing non-numeric/non-hex/non-dot chars
  if (!/^[0-9a-fx.]+$/i.test(clean)) return null;

  const parseNum = (part) => {
    if (!part) return NaN;
    if (/^0x[0-9a-f]+$/i.test(part)) return Number.parseInt(part, 16);
    if (/^0[0-7]+$/.test(part)) return Number.parseInt(part, 8);
    if (/^\d+$/.test(part)) return Number.parseInt(part, 10);
    return NaN;
  };

  const parts = clean.split('.');
  if (parts.length > 4 || parts.some((p) => !p)) return null;

  const nums = parts.map(parseNum);
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;

  if (nums.length === 1) {
    const val = nums[0];
    if (val > 0xffffffff) return null;
    return [
      (val >>> 24) & 0xff,
      (val >>> 16) & 0xff,
      (val >>> 8) & 0xff,
      val & 0xff
    ];
  }
  if (nums.length === 2) {
    if (nums[0] > 255 || nums[1] > 0xffffff) return null;
    return [
      nums[0],
      (nums[1] >>> 16) & 0xff,
      (nums[1] >>> 8) & 0xff,
      nums[1] & 0xff
    ];
  }
  if (nums.length === 3) {
    if (nums[0] > 255 || nums[1] > 255 || nums[2] > 0xffff) return null;
    return [
      nums[0],
      nums[1],
      (nums[2] >>> 8) & 0xff,
      nums[2] & 0xff
    ];
  }
  if (nums.some((n) => n > 255)) return null;
  return /** @type {[number, number, number, number]} */ (nums);
}

/**
 * Check if an IPv4 `[a, b, c, d]` falls inside loopback, private, link-local,
 * CGNAT, metadata, documentation, or reserved ranges.
 * @param {[number, number, number, number]} octets
 * @returns {boolean}
 */
function isBlockedIPv4Octets(octets) {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8 ("this network")
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & Reserved (224.0.0.0/4+)
  return false;
}

/**
 * Expand IPv6 string into 8 16-bit integer groups, or null if not valid IPv6.
 * Handles embedded IPv4 suffix like ::ffff:127.0.0.1 or ::ffff:7f00:1.
 * @param {string} host
 * @returns {number[] | null}
 */
function parseIPv6Groups(host) {
  let clean = String(host || '').trim().toLowerCase();
  if (clean.startsWith('[') && clean.endsWith(']')) {
    clean = clean.slice(1, -1);
  }
  const zoneIdx = clean.indexOf('%');
  if (zoneIdx >= 0) clean = clean.slice(0, zoneIdx);
  if (!clean.includes(':')) return null;

  // Handle IPv4-embedded tail e.g. ::ffff:127.0.0.1
  const lastColon = clean.lastIndexOf(':');
  const tail = clean.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseObfuscatedOrStandardIPv4(tail);
    if (!v4) return null;
    const hexHi = ((v4[0] << 8) | v4[1]).toString(16);
    const hexLo = ((v4[2] << 8) | v4[3]).toString(16);
    clean = `${clean.slice(0, lastColon)}:${hexHi}:${hexLo}`;
  }

  const dblSplit = clean.split('::');
  if (dblSplit.length > 2) return null;

  const parsePartList = (s) => (s ? s.split(':').map((g) => Number.parseInt(g, 16)) : []);
  if (dblSplit.length === 2) {
    const left = parsePartList(dblSplit[0]);
    const right = parsePartList(dblSplit[1]);
    if (left.some((n) => !Number.isFinite(n) || n < 0 || n > 0xffff)) return null;
    if (right.some((n) => !Number.isFinite(n) || n < 0 || n > 0xffff)) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    return [...left, ...new Array(missing).fill(0), ...right];
  }

  const full = parsePartList(clean);
  if (full.length !== 8 || full.some((n) => !Number.isFinite(n) || n < 0 || n > 0xffff)) {
    return null;
  }
  return full;
}

/**
 * @param {number[]} groups
 * @returns {boolean}
 */
function isBlockedIPv6Groups(groups) {
  const isAllZeroPrefix = groups.slice(0, 7).every((g) => g === 0);
  // :: (unspecified) or ::1 (loopback)
  if (isAllZeroPrefix && (groups[7] === 0 || groups[7] === 1)) return true;

  // ::ffff:0:0/96 (IPv4-mapped) or ::0:0/96 (IPv4-compatible)
  const isV4Mapped = groups.slice(0, 5).every((g) => g === 0) && (groups[5] === 0xffff || groups[5] === 0);
  if (isV4Mapped) {
    const v4 = [
      (groups[6] >> 8) & 0xff,
      groups[6] & 0xff,
      (groups[7] >> 8) & 0xff,
      groups[7] & 0xff
    ];
    if (isBlockedIPv4Octets(/** @type {[number, number, number, number]} */ (v4))) return true;
  }

  // NAT64 64:ff9b::/96 or 64:ff9b:1::/48
  if (groups[0] === 0x0064 && groups[1] === 0xff9b) {
    const v4 = [
      (groups[6] >> 8) & 0xff,
      groups[6] & 0xff,
      (groups[7] >> 8) & 0xff,
      groups[7] & 0xff
    ];
    if (isBlockedIPv4Octets(/** @type {[number, number, number, number]} */ (v4))) return true;
  }

  // Unique Local Address fc00::/7 (includes fd00::/8)
  if ((groups[0] & 0xfe00) === 0xfc00) return true;
  // Link-local fe80::/10
  if ((groups[0] & 0xffc0) === 0xfe80) return true;
  // Site-local deprecated fec0::/10
  if ((groups[0] & 0xffc0) === 0xfec0) return true;
  // Multicast ff00::/8
  if ((groups[0] & 0xff00) === 0xff00) return true;
  // Documentation 2001:db8::/32
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true;

  return false;
}

/**
 * Strictly validate an external HTTP/HTTPS URL to prevent SSRF, protocol abuse,
 * credential smuggling, obfuscated IPs, internal hostnames, and loopback/metadata access.
 *
 * @param {unknown} rawUrl
 * @param {{ baseUrl?: string }} [options]
 * @returns {{ ok: boolean, url: string, hostname: string, reason: string }}
 */
export function validatePublicFetchUrl(rawUrl, options = {}) {
  const input = String(rawUrl ?? '').trim();
  if (!input || input.length > 2048 || /[\u0000-\u001F\u007F]/.test(input)) {
    return { ok: false, url: '', hostname: '', reason: 'URL kosong atau mengandung karakter kontrol.' };
  }

  let parsed;
  try {
    parsed = options?.baseUrl ? new URL(input, options.baseUrl) : new URL(input);
  } catch {
    return { ok: false, url: '', hostname: '', reason: 'Format URL tidak valid.' };
  }

  const protocol = String(parsed.protocol || '').toLowerCase();
  if (protocol !== 'http:' && protocol !== 'https:') {
    return { ok: false, url: '', hostname: '', reason: `Protokol ${protocol || 'tidak dikenal'} ditolak; hanya HTTP/HTTPS diizinkan.` };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, url: '', hostname: '', reason: 'URL dengan kredensial tersemat ditolak.' };
  }

  const rawHost = String(parsed.hostname || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!rawHost) {
    return { ok: false, url: '', hostname: '', reason: 'Hostname URL kosong.' };
  }

  if (BLOCKED_EXACT_HOSTS.has(rawHost)) {
    return { ok: false, url: '', hostname: rawHost, reason: `Host internal/terlarang (${rawHost}) diblokir.` };
  }

  for (const suffix of PRIVATE_OR_INTERNAL_HOST_SUFFIXES) {
    if (rawHost.endsWith(suffix)) {
      return { ok: false, url: '', hostname: rawHost, reason: `Domain internal (${suffix}) diblokir.` };
    }
  }

  // Check IPv6 literal
  if (rawHost.includes(':') || (rawHost.startsWith('[') && rawHost.endsWith(']'))) {
    const groups = parseIPv6Groups(rawHost);
    if (!groups || isBlockedIPv6Groups(groups)) {
      return { ok: false, url: '', hostname: rawHost, reason: 'Alamat IPv6 privat/loopback/link-local diblokir.' };
    }
    return { ok: true, url: parsed.toString(), hostname: rawHost, reason: '' };
  }

  // Check IPv4 (including decimal, octal, hex, and shorthand forms)
  const ipv4 = parseObfuscatedOrStandardIPv4(rawHost);
  if (ipv4) {
    if (isBlockedIPv4Octets(ipv4)) {
      return { ok: false, url: '', hostname: rawHost, reason: 'Alamat IPv4 privat/loopback/link-local/metadata diblokir.' };
    }
    return { ok: true, url: parsed.toString(), hostname: rawHost, reason: '' };
  }

  // Reject single-label hostnames (e.g., "http://backend", "http://redis:6379")
  if (!rawHost.includes('.') || rawHost.startsWith('.') || rawHost.includes('..')) {
    return { ok: false, url: '', hostname: rawHost, reason: 'Hostname harus berupa domain publik yang valid.' };
  }

  const tld = rawHost.split('.').pop() || '';
  if (!/^(?:[a-z]{2,24}|xn--[a-z0-9]{2,})$/i.test(tld)) {
    return { ok: false, url: '', hostname: rawHost, reason: 'TLD domain tidak valid.' };
  }

  return {
    ok: true,
    url: parsed.toString(),
    hostname: rawHost,
    reason: ''
  };
}

/**
 * Safely read response bytes with hard byte ceiling so oversized pages/PDFs
 * cannot exhaust memory.
 * @param {Response} response
 * @param {number} maxBytes
 * @returns {Promise<{ bytes: Uint8Array, truncated: boolean, exceededHardLimit: boolean }>}
 */
export async function readBoundedResponseBytes(response, maxBytes) {
  const headerLen = Number(response.headers.get('content-length') || '0');
  if (Number.isFinite(headerLen) && headerLen > maxBytes * 2.5) {
    try {
      await response.body?.cancel?.();
    } catch {}
    return { bytes: new Uint8Array(0), truncated: true, exceededHardLimit: true };
  }

  if (!response.body || typeof response.body.getReader !== 'function') {
    const ab = await response.arrayBuffer();
    const raw = new Uint8Array(ab);
    if (raw.byteLength > maxBytes) {
      return { bytes: raw.slice(0, maxBytes), truncated: true, exceededHardLimit: false };
    }
    return { bytes: raw, truncated: false, exceededHardLimit: false };
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  let truncated = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;

    if (total + value.byteLength > maxBytes) {
      const remaining = Math.max(0, maxBytes - total);
      if (remaining > 0) {
        chunks.push(value.slice(0, remaining));
        total += remaining;
      }
      truncated = true;
      try {
        await reader.cancel();
      } catch {}
      break;
    }

    chunks.push(value);
    total += value.byteLength;
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const ch of chunks) {
    out.set(ch, offset);
    offset += ch.byteLength;
  }
  return { bytes: out, truncated, exceededHardLimit: false };
}

/**
 * Fetch a public URL safely:
 * - SSRF validation on initial URL AND every redirect hop
 * - Protocol restricted to http/https
 * - No cookies, tokens, or internal credentials sent externally
 * - Bounded timeout and response byte cap
 *
 * @param {string} rawUrl
 * @param {Object} [options]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.maxBytes]
 * @param {number} [options.maxRedirects]
 * @param {string} [options.accept]
 * @param {Record<string, string>} [options.headers]
 * @param {AbortSignal | null} [options.signal]
 * @param {typeof fetch} [options.fetchImpl]
 */
export async function safeFetchPublicUrl(rawUrl, options = {}) {
  const initialCheck = validatePublicFetchUrl(rawUrl);
  if (!initialCheck.ok) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: 'ssrf_blocked',
      errorMessage: initialCheck.reason,
      finalUrl: '',
      redirectChain: [],
      contentType: '',
      bytes: new Uint8Array(0),
      truncated: false
    };
  }

  const timeoutMs = Math.min(25000, Math.max(1500, Number(options.timeoutMs) || 7500));
  const maxBytes = Math.min(8 * 1024 * 1024, Math.max(16 * 1024, Number(options.maxBytes) || 1500 * 1024));
  const maxRedirects = Math.min(5, Math.max(0, Number(options.maxRedirects ?? 4)));
  const doFetch = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch;

  const extraHeaders = {};
  if (options.headers && typeof options.headers === 'object') {
    for (const [k, v] of Object.entries(options.headers)) {
      const lowerK = k.toLowerCase();
      // Never forward sensitive auth/cookie headers to arbitrary external sites
      if (lowerK === 'cookie' || lowerK === 'authorization' || lowerK === 'x-api-key') continue;
      extraHeaders[k] = String(v);
    }
  }

  const controller = new AbortController();
  let abortedByCaller = false;
  let timedOut = false;
  const onAbort = () => {
    abortedByCaller = true;
    controller.abort();
  };
  if (options.signal && typeof options.signal.addEventListener === 'function') {
    if (options.signal.aborted) {
      return {
        ok: false,
        statusCode: 499,
        errorCode: 'aborted',
        errorMessage: 'Permintaan dibatalkan oleh pengguna.',
        finalUrl: initialCheck.url,
        redirectChain: [],
        contentType: '',
        bytes: new Uint8Array(0),
        truncated: false
      };
    }
    options.signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let currentUrl = initialCheck.url;
  const redirectChain = [];

  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const res = await doFetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
        headers: {
          'User-Agent': 'ChatOcongResearchBot/1.0 (+https://chat-ocongai.netlify.app)',
          'Accept': options.accept || 'text/html,application/xhtml+xml,application/pdf,text/plain,application/json;q=0.9,*/*;q=0.5',
          'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
          ...extraHeaders
        },
        signal: controller.signal
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location') || '';
        try {
          await res.body?.cancel?.();
        } catch {}
        if (!location || hop >= maxRedirects) {
          return {
            ok: false,
            statusCode: res.status,
            errorCode: 'too_many_redirects',
            errorMessage: 'Terlalu banyak pengalihan (redirect) pada URL target.',
            finalUrl: currentUrl,
            redirectChain,
            contentType: '',
            bytes: new Uint8Array(0),
            truncated: false
          };
        }
        const hopValidation = validatePublicFetchUrl(location, { baseUrl: currentUrl });
        if (!hopValidation.ok) {
          return {
            ok: false,
            statusCode: 403,
            errorCode: 'ssrf_redirect_blocked',
            errorMessage: `Redirect menuju target tidak diizinkan (${hopValidation.reason})`,
            finalUrl: currentUrl,
            redirectChain,
            contentType: '',
            bytes: new Uint8Array(0),
            truncated: false
          };
        }
        redirectChain.push(hopValidation.url);
        currentUrl = hopValidation.url;
        continue;
      }

      const contentType = String(res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok) {
        try {
          await res.body?.cancel?.();
        } catch {}
        return {
          ok: false,
          statusCode: res.status,
          errorCode: `http_${res.status}`,
          errorMessage: `Halaman mengembalikan status HTTP ${res.status}.`,
          finalUrl: currentUrl,
          redirectChain,
          contentType,
          bytes: new Uint8Array(0),
          truncated: false
        };
      }

      const readRes = await readBoundedResponseBytes(res, maxBytes);
      if (readRes.exceededHardLimit) {
        return {
          ok: false,
          statusCode: 413,
          errorCode: 'payload_too_large',
          errorMessage: `Ukuran file/halaman melebihi batas aman (${Math.round(maxBytes / 1024)} KB).`,
          finalUrl: currentUrl,
          redirectChain,
          contentType,
          bytes: new Uint8Array(0),
          truncated: true
        };
      }

      return {
        ok: true,
        statusCode: res.status,
        errorCode: '',
        errorMessage: '',
        finalUrl: currentUrl,
        redirectChain,
        contentType,
        bytes: readRes.bytes,
        truncated: readRes.truncated
      };
    }

    return {
      ok: false,
      statusCode: 508,
      errorCode: 'too_many_redirects',
      errorMessage: 'Batas redirect terlampaui.',
      finalUrl: currentUrl,
      redirectChain,
      contentType: '',
      bytes: new Uint8Array(0),
      truncated: false
    };
  } catch (err) {
    if (abortedByCaller || options.signal?.aborted) {
      return {
        ok: false,
        statusCode: 499,
        errorCode: 'aborted',
        errorMessage: 'Pengambilan halaman dibatalkan oleh pengguna.',
        finalUrl: currentUrl,
        redirectChain,
        contentType: '',
        bytes: new Uint8Array(0),
        truncated: false
      };
    }
    const isTimeout = timedOut || err?.name === 'AbortError' || /abort|timeout/i.test(String(err?.message || ''));
    return {
      ok: false,
      statusCode: isTimeout ? 504 : 502,
      errorCode: isTimeout ? 'timeout' : 'fetch_error',
      errorMessage: isTimeout
        ? `Waktu pengambilan halaman habis (${timeoutMs}ms).`
        : `Gagal mengambil halaman: ${String(err?.message || 'network error').slice(0, 180)}`,
      finalUrl: currentUrl,
      redirectChain,
      contentType: '',
      bytes: new Uint8Array(0),
      truncated: false
    };
  } finally {
    clearTimeout(timer);
    if (options.signal && typeof options.signal.removeEventListener === 'function') {
      options.signal.removeEventListener('abort', onAbort);
    }
  }
}

/**
 * Execute async tasks with a strict concurrency cap and AbortSignal awareness.
 * @template T, R
 * @param {T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<R>} worker
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<R[]>}
 */
export async function runWithConcurrency(items, concurrency, worker, signal = null) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];
  const cap = Math.max(1, Math.min(6, Math.floor(Number(concurrency) || 2)));
  const results = new Array(list.length);
  let cursor = 0;

  const runner = async () => {
    while (cursor < list.length) {
      if (signal?.aborted) break;
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(list[idx], idx);
    }
  };

  const workers = Array.from({ length: Math.min(cap, list.length) }, () => runner());
  await Promise.all(workers);
  return results;
}
