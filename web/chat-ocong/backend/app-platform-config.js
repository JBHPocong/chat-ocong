// Chat Ocong — Shared Hybrid Platform, Feature Flag, Version & Session Cookie Config
// Zero-dependency ESM module shared by Node/Express (web/server.ts) and Cloudflare Workers (worker.js).

export const WEB_UI_VERSION = '2026.12.18-hybrid.1';
export const BACKEND_API_VERSION = '2.0.0';
export const FEATURE_COMPAT_VERSION = 2;

// Matches apk/app/build.gradle.kts default versionCode / versionName (v1.1 / 10100).
// Bumping MIN_NATIVE_VERSION_CODE remotely prompts older APKs to update natively
// without modifying or redeploying APK code.
export const MIN_NATIVE_VERSION_CODE = 10100;
export const MIN_NATIVE_VERSION_NAME = '1.1';
export const RECOMMENDED_NATIVE_VERSION_CODE = 10100;
export const RECOMMENDED_NATIVE_VERSION_NAME = '1.1';

export const OFFICIAL_WEB_ORIGIN = 'https://chat-ocongai.netlify.app';
export const OFFICIAL_API_ORIGIN = 'https://chat-ocong-worker.fadlan29fadillah.workers.dev';
export const OFFICIAL_APK_RELEASE_URL = 'https://github.com/JBHPocong/chat-ocong/releases/latest';
export const OFFICIAL_APK_METADATA_URL =
  'https://github.com/JBHPocong/chat-ocong/releases/latest/download/update-metadata.json';

export const SESSION_COOKIE_NAME = 'ocong_session';
export const HYBRID_AUTH_MODE_HEADER = 'x-ocong-auth-mode';
export const HYBRID_REQUESTED_WITH_VALUE = 'ChatOcong-Hybrid';
export const DEFAULT_SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 365 * 10;

export const NATIVE_CAPABILITIES = Object.freeze([
  'camera',
  'photoPicker',
  'filePicker',
  'voice',
  'localWorkspace',
  'secureStorage',
  'notifications',
  'clipboard',
  'share',
  'nativeTerminal',
  'googleSignIn',
  'apkUpdate',
  'fileDownload',
  'themeSync',
  'deepLinks',
  'remoteUiUpdate'
]);

const DEFAULT_FEATURE_SPECS = Object.freeze([
  { id: 'chat', enabled: true, minNativeVersionCode: 1, requiredCapabilities: [], webFallback: true, description: 'Chat AI utama dengan SSE streaming.' },
  { id: 'projectChat', enabled: true, minNativeVersionCode: 1, requiredCapabilities: [], webFallback: true, description: 'Project Chat terhubung ke workspace.' },
  { id: 'agenticCoding', enabled: true, minNativeVersionCode: 1, requiredCapabilities: [], webFallback: true, description: 'Agentic coding, patch diff, dan checkpoint.' },
  { id: 'workspace', enabled: true, minNativeVersionCode: 1, requiredCapabilities: [], webFallback: true, description: 'Workspace IDE (Editor, Preview, Split, Focus, GitHub).' },
  { id: 'terminal', enabled: true, minNativeVersionCode: 1, requiredCapabilities: ['nativeTerminal'], webFallback: true, description: 'Terminal web & fallback terminal native Android.' },
  { id: 'plugins', enabled: true, minNativeVersionCode: 1, requiredCapabilities: [], webFallback: true, description: 'Plugin & Ekstensi Marketplace.' },
  { id: 'mcp', enabled: true, minNativeVersionCode: 1, requiredCapabilities: [], webFallback: true, description: 'Model Context Protocol (MCP) & Connectors.' },
  { id: 'gambar', enabled: true, minNativeVersionCode: 1, requiredCapabilities: [], webFallback: true, description: 'Galeri dan pembuatan gambar.' },
  { id: 'terjadwal', enabled: true, minNativeVersionCode: 1, requiredCapabilities: [], webFallback: true, description: 'Tugas terjadwal.' },
  { id: 'pustaka', enabled: true, minNativeVersionCode: 1, requiredCapabilities: [], webFallback: true, description: 'Pustaka lampiran dan dokumen.' },
  { id: 'jelajahi', enabled: true, minNativeVersionCode: 1, requiredCapabilities: [], webFallback: true, description: 'Model Context Protocol (MCP) Manager & Connectors.' },
  { id: 'cameraCapture', enabled: true, minNativeVersionCode: 10100, requiredCapabilities: ['camera'], webFallback: true, description: 'Ambil foto/video via CameraX native atau kamera web.' },
  { id: 'photoPicker', enabled: true, minNativeVersionCode: 10100, requiredCapabilities: ['photoPicker'], webFallback: true, description: 'Pemilih foto/video Android Photo Picker.' },
  { id: 'fileUpload', enabled: true, minNativeVersionCode: 1, requiredCapabilities: ['filePicker'], webFallback: true, description: 'Unggah gambar, dokumen, dan ZIP.' },
  { id: 'fileDownload', enabled: true, minNativeVersionCode: 10100, requiredCapabilities: ['fileDownload'], webFallback: true, description: 'Unduh hasil ekspor, kode, dan ZIP.' },
  { id: 'voiceInput', enabled: true, minNativeVersionCode: 10100, requiredCapabilities: ['voice'], webFallback: true, description: 'Input suara native SpeechRecognizer atau Web Speech API.' },
  { id: 'localWorkspace', enabled: true, minNativeVersionCode: 10100, requiredCapabilities: ['localWorkspace'], webFallback: false, description: 'Penyimpanan proyek lokal perangkat berbasis Room & SAF.' },
  { id: 'notifications', enabled: true, minNativeVersionCode: 10100, requiredCapabilities: ['notifications'], webFallback: false, description: 'Notifikasi native Android.' },
  { id: 'share', enabled: true, minNativeVersionCode: 10100, requiredCapabilities: ['share'], webFallback: true, description: 'Berbagi teks & menerima intent share Android.' },
  { id: 'deepLinks', enabled: true, minNativeVersionCode: 10100, requiredCapabilities: ['deepLinks'], webFallback: true, description: 'Navigasi deep link chatocong:// dan HTTPS.' },
  { id: 'remoteUiUpdate', enabled: true, minNativeVersionCode: 10100, requiredCapabilities: ['remoteUiUpdate'], webFallback: false, description: 'Pembaruan UI web otomatis tanpa rebuild APK.' },
  { id: 'offlineFallback', enabled: true, minNativeVersionCode: 10100, requiredCapabilities: [], webFallback: true, description: 'Cache UI offline & fallback native jika server tidak terjangkau.' },
  { id: 'settings', enabled: true, minNativeVersionCode: 1, requiredCapabilities: [], webFallback: true, description: 'Pengaturan aplikasi dan tampilan.' },
  { id: 'profile', enabled: true, minNativeVersionCode: 1, requiredCapabilities: [], webFallback: true, description: 'Profil akun dan keamanan.' },
  { id: 'modelSelection', enabled: true, minNativeVersionCode: 1, requiredCapabilities: [], webFallback: true, description: 'Pemilihan model AI dan konfigurasi BYOK.' },
  { id: 'googleLogin', enabled: true, minNativeVersionCode: 1, requiredCapabilities: ['googleSignIn'], webFallback: true, description: 'Login dengan akun Google (Credential Manager di APK).' },
  { id: 'emailLogin', enabled: true, minNativeVersionCode: 1, requiredCapabilities: [], webFallback: true, description: 'Login dan registrasi dengan email & password.' }
]);

const DEFAULT_NAVIGATION_SPECS = Object.freeze([
  { id: 'workspace', feature: 'workspace', selector: '[data-feature="workspace"]', label: 'Workspace', order: 10, visible: true },
  { id: 'gambar', feature: 'gambar', selector: '[data-feature="gambar"]', label: 'Gambar', order: 20, visible: true },
  { id: 'terjadwal', feature: 'terjadwal', selector: '[data-feature="terjadwal"]', label: 'Terjadwal', order: 30, visible: true },
  { id: 'pustaka', feature: 'pustaka', selector: '[data-feature="pustaka"]', label: 'Pustaka', order: 40, visible: true },
  { id: 'plugin', feature: 'plugins', selector: '[data-feature="plugin"]', label: 'Plugin & Ekstensi', order: 50, visible: true },
  { id: 'jelajahi', feature: 'jelajahi', selector: '[data-feature="jelajahi"]', label: 'MCP', order: 60, visible: true }
]);

export function parseCookieString(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const raw = part.slice(eq + 1).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(raw);
    } catch {
      out[name] = raw;
    }
  }
  return out;
}

export function getSessionTokenFromCookie(cookieHeader) {
  const parsed = parseCookieString(cookieHeader);
  const val = String(parsed[SESSION_COOKIE_NAME] || '').trim();
  return val;
}

export function wantsCookieOnlyAuth(getHeader) {
  if (typeof getHeader !== 'function') return false;
  const mode = String(getHeader(HYBRID_AUTH_MODE_HEADER) || '').trim().toLowerCase();
  if (mode === 'cookie' || mode === 'httponly') return true;
  const reqWith = String(getHeader('x-requested-with') || '').trim();
  return reqWith === HYBRID_REQUESTED_WITH_VALUE;
}

export function isHttpsRequest({ forwardedProto, secure, url }) {
  const proto = String(forwardedProto || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https') return true;
  if (proto === 'http') return false;
  if (secure === true) return true;
  const rawUrl = String(url || '').trim().toLowerCase();
  return rawUrl.startsWith('https://');
}

export function buildSessionCookieHeader(token, options = {}) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) return '';
  const secure = options.secure !== false;
  const partitioned = secure && options.partitioned === true;
  const maxAge = Number.isFinite(Number(options.maxAgeSeconds))
    ? Math.max(0, Math.floor(Number(options.maxAgeSeconds)))
    : DEFAULT_SESSION_MAX_AGE_SECONDS;
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(cleanToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAge}`
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None');
    if (partitioned) parts.push('Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function buildClearSessionCookieHeaders(options = {}) {
  const secure = options.secure !== false;
  const expires = 'Thu, 01 Jan 1970 00:00:00 GMT';
  if (!secure) {
    return [
      `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=${expires}`
    ];
  }
  return [
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0; Expires=${expires}`,
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0; Expires=${expires}`
  ];
}

export function hasValidCookieCsrfCheck({ method, origin, isOriginAllowed, requestedWith }) {
  const upper = String(method || 'GET').toUpperCase();
  if (upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS') return true;
  const cleanOrigin = String(origin || '').trim();
  if (cleanOrigin) {
    return typeof isOriginAllowed === 'function' ? Boolean(isOriginAllowed(cleanOrigin)) : false;
  }
  const cleanReqWith = String(requestedWith || '').trim();
  return cleanReqWith === HYBRID_REQUESTED_WITH_VALUE || cleanReqWith === 'XMLHttpRequest';
}

function parseFeatureFlagOverrides(raw) {
  if (!raw || typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function normalizeCapabilities(raw) {
  const list = Array.isArray(raw)
    ? raw
    : String(raw || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
  const allowed = new Set(NATIVE_CAPABILITIES);
  const seen = new Set();
  for (const cap of list) {
    if (allowed.has(cap)) seen.add(cap);
  }
  return Array.from(seen);
}

export function isValidUiVersion(value) {
  const clean = String(value || '').trim();
  return /^[0-9A-Za-z._-]{1,64}$/.test(clean);
}

export function validateUiManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { valid: false, reason: 'Manifest harus berupa objek JSON.' };
  }
  if (!isValidUiVersion(manifest.uiVersion)) {
    return { valid: false, reason: 'uiVersion tidak valid.' };
  }
  const entry = String(manifest.entry || 'index.html').trim();
  if (entry !== 'index.html') {
    return { valid: false, reason: 'Entry point harus index.html.' };
  }
  const minNative = Number(manifest.minNativeVersionCode || 0);
  if (!Number.isFinite(minNative) || minNative < 0) {
    return { valid: false, reason: 'minNativeVersionCode tidak valid.' };
  }
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    return { valid: false, reason: 'Daftar file manifest kosong.' };
  }
  let hasEntry = false;
  for (const file of manifest.files) {
    if (!file || typeof file !== 'object') {
      return { valid: false, reason: 'Entri file manifest tidak valid.' };
    }
    const rel = String(file.path || '').trim();
    if (!rel || rel.startsWith('/') || rel.includes('..') || rel.includes('\\') || rel.includes('\0')) {
      return { valid: false, reason: `Path file tidak aman: ${rel}` };
    }
    if (!/^[a-f0-9]{64}$/i.test(String(file.sha256 || ''))) {
      return { valid: false, reason: `Checksum SHA-256 tidak valid untuk ${rel}` };
    }
    const size = Number(file.size);
    if (!Number.isFinite(size) || size < 0) {
      return { valid: false, reason: `Ukuran file tidak valid untuk ${rel}` };
    }
    if (rel === 'index.html') hasEntry = true;
  }
  if (!hasEntry) {
    return { valid: false, reason: 'Manifest tidak menyertakan index.html.' };
  }
  return { valid: true, reason: '' };
}

/**
 * @param {{
 *   platform?: string,
 *   nativeVersionCode?: number | string,
 *   nativeVersionName?: string,
 *   uiVersion?: string,
 *   capabilities?: string | string[],
 *   user?: { plan?: string, isAdminSession?: boolean, is_admin?: boolean | number, role?: string } | null,
 *   availablePlugins?: Array<{ id?: unknown, name?: unknown, version?: unknown, category?: unknown, enabled?: unknown, installed?: unknown, minFeatureCompatVersion?: unknown }>,
 *   env?: Record<string, unknown>
 * }} [options]
 */
export function buildAppPlatformConfig({
  platform = 'web',
  nativeVersionCode = 0,
  nativeVersionName = '',
  uiVersion = '',
  capabilities = [],
  user = null,
  availablePlugins = [],
  env = {}
} = {}) {
  const normalizedPlatform = ['android', 'android-hybrid', 'web'].includes(String(platform).toLowerCase())
    ? String(platform).toLowerCase()
    : 'web';
  const isAndroid = normalizedPlatform === 'android' || normalizedPlatform === 'android-hybrid';
  const parsedNativeCode = Number.isFinite(Number(nativeVersionCode))
    ? Math.max(0, Math.floor(Number(nativeVersionCode)))
    : 0;
  const cleanUiVersion = isValidUiVersion(uiVersion) ? String(uiVersion).trim() : '';
  const activeCapabilities = new Set(normalizeCapabilities(capabilities));

  const envUiVersion = isValidUiVersion(env?.WEB_UI_VERSION) ? String(env.WEB_UI_VERSION).trim() : WEB_UI_VERSION;
  const envMinNative = Number.isFinite(Number(env?.MIN_NATIVE_VERSION_CODE)) && Number(env?.MIN_NATIVE_VERSION_CODE) > 0
    ? Math.floor(Number(env.MIN_NATIVE_VERSION_CODE))
    : MIN_NATIVE_VERSION_CODE;
  const envMinNativeName = String(env?.MIN_NATIVE_VERSION_NAME || MIN_NATIVE_VERSION_NAME).trim() || MIN_NATIVE_VERSION_NAME;
  const envRecNative = Math.max(
    envMinNative,
    Number.isFinite(Number(env?.RECOMMENDED_NATIVE_VERSION_CODE)) && Number(env?.RECOMMENDED_NATIVE_VERSION_CODE) > 0
      ? Math.floor(Number(env.RECOMMENDED_NATIVE_VERSION_CODE))
      : RECOMMENDED_NATIVE_VERSION_CODE
  );
  const envRecNativeName = String(env?.RECOMMENDED_NATIVE_VERSION_NAME || RECOMMENDED_NATIVE_VERSION_NAME).trim() || RECOMMENDED_NATIVE_VERSION_NAME;

  const overrides = parseFeatureFlagOverrides(env?.APP_FEATURE_FLAGS_JSON);
  const features = {};
  const flags = {};
  const missingCapabilities = new Set();

  for (const spec of DEFAULT_FEATURE_SPECS) {
    const override = overrides[spec.id];
    const baseEnabled = typeof override === 'boolean'
      ? override
      : (override && typeof override === 'object' && typeof override.enabled === 'boolean'
          ? override.enabled
          : spec.enabled);
    const minNative = override && typeof override === 'object' && Number.isFinite(Number(override.minNativeVersionCode))
      ? Math.floor(Number(override.minNativeVersionCode))
      : spec.minNativeVersionCode;
    const reqCaps = Array.isArray(spec.requiredCapabilities) ? spec.requiredCapabilities : [];
    const missingForFeature = isAndroid ? reqCaps.filter((c) => !activeCapabilities.has(c)) : [];
    const meetsVersion = !isAndroid || parsedNativeCode === 0 || parsedNativeCode >= minNative;
    const nativeReady = isAndroid && meetsVersion && missingForFeature.length === 0;
    const effectiveEnabled = Boolean(baseEnabled && (nativeReady || spec.webFallback));
    if (baseEnabled && isAndroid && parsedNativeCode > 0 && (!meetsVersion || missingForFeature.length > 0)) {
      for (const cap of missingForFeature) missingCapabilities.add(cap);
    }
    features[spec.id] = {
      id: spec.id,
      enabled: baseEnabled,
      effectiveEnabled,
      minNativeVersionCode: minNative,
      requiredCapabilities: reqCaps,
      nativeReady,
      webFallback: Boolean(spec.webFallback),
      description: spec.description
    };
    flags[spec.id] = effectiveEnabled;
  }

  const navigation = DEFAULT_NAVIGATION_SPECS.map((item) => {
    const feat = features[item.feature];
    const visible = Boolean(item.visible && (!feat || feat.effectiveEnabled));
    return {
      id: item.id,
      feature: item.feature,
      selector: item.selector,
      label: item.label,
      order: item.order,
      visible
    };
  }).sort((a, b) => a.order - b.order);

  const requiresApkUpdate = isAndroid && parsedNativeCode > 0 && parsedNativeCode < envMinNative;
  const apkUpdateRecommended = isAndroid && parsedNativeCode > 0 && parsedNativeCode < envRecNative;
  const shouldUpdateWebUi = Boolean(cleanUiVersion && cleanUiVersion !== envUiVersion && !requiresApkUpdate);

  const webOrigin = String(env?.OFFICIAL_WEB_ORIGIN || OFFICIAL_WEB_ORIGIN).trim().replace(/\/+$/, '');
  const manifestUrl = String(env?.UI_MANIFEST_URL || `${webOrigin}/ui-manifest.json`).trim();
  const safePlugins = Array.isArray(availablePlugins)
    ? availablePlugins.slice(0, 100).map((p) => ({
        id: String(p.id || ''),
        name: String(p.name || ''),
        version: String(p.version || '1.0.0'),
        category: String(p.category || 'general'),
        enabled: p.enabled !== false,
        installed: Boolean(p.installed),
        minFeatureCompatVersion: Number(p.minFeatureCompatVersion || 1)
      })).filter((p) => p.id)
    : [];

  return {
    ok: true,
    platform: normalizedPlatform,
    versions: {
      webUiVersion: envUiVersion,
      backendApiVersion: BACKEND_API_VERSION,
      featureCompatVersion: FEATURE_COMPAT_VERSION,
      minNativeVersionCode: envMinNative,
      minNativeVersionName: envMinNativeName,
      recommendedNativeVersionCode: envRecNative,
      recommendedNativeVersionName: envRecNativeName,
      clientNativeVersionCode: parsedNativeCode || null,
      clientNativeVersionName: String(nativeVersionName || '').trim() || null,
      clientUiVersion: cleanUiVersion || null
    },
    urls: {
      webOrigin,
      apiOrigin: OFFICIAL_API_ORIGIN,
      uiManifestUrl: manifestUrl,
      apkReleaseUrl: OFFICIAL_APK_RELEASE_URL,
      apkMetadataUrl: OFFICIAL_APK_METADATA_URL
    },
    compatibility: {
      isNativeSupported: !requiresApkUpdate,
      requiresApkUpdate,
      apkUpdateRecommended,
      shouldUpdateWebUi,
      missingCapabilities: Array.from(missingCapabilities),
      reason: requiresApkUpdate
        ? `Versi APK saat ini (${nativeVersionName || parsedNativeCode}) terlalu lama. Perbarui minimal ke versi ${envMinNativeName} untuk melanjutkan.`
        : (apkUpdateRecommended
            ? `Tersedia pembaruan APK rekomendasi (${envRecNativeName}) untuk kemampuan native terbaru.`
            : '')
    },
    apkUpdate: {
      required: requiresApkUpdate,
      recommended: apkUpdateRecommended,
      minVersionCode: envMinNative,
      minVersionName: envMinNativeName,
      downloadUrl: OFFICIAL_APK_RELEASE_URL,
      metadataUrl: OFFICIAL_APK_METADATA_URL
    },
    features,
    flags,
    navigation,
    plugins: {
      totalAvailable: safePlugins.length,
      installedCount: safePlugins.filter((p) => p.installed).length,
      items: safePlugins
    },
    session: user
      ? {
          authenticated: true,
          plan: String(user.plan || 'free'),
          isAdmin: Boolean(user.isAdminSession || user.is_admin || user.role === 'admin')
        }
      : { authenticated: false, plan: 'guest', isAdmin: false },
    generatedAt: new Date().toISOString()
  };
}
