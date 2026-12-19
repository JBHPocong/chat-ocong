// Universal MCP Authentication Adapters
// Supports: none, bearer, api_key, custom_headers, oauth2 (Auth Code + PKCE,
// Client Credentials, Refresh Token, RFC 9728/8414 discovery, RFC 7591 DCR,
// RFC 7009 revocation), and custom configurable auth adapters.
// Worker + Node ESM compatible (zero Node-only built-ins).

import { maskApiKey } from './byok-crypto.js';
import {
  validateMcpUrl,
  sanitizeMcpHeaders,
  safeMcpFetch,
  toBase64Url,
  utf8ToBase64,
  sha256Base64Url,
  getSafeJsonPath
} from './mcp-security.js';

export const MCP_AUTH_TYPES = Object.freeze([
  'none',
  'bearer',
  'api_key',
  'custom_headers',
  'oauth2',
  'custom'
]);

export const MCP_OAUTH_GRANT_TYPES = Object.freeze([
  'authorization_code',
  'client_credentials'
]);

export const MCP_OAUTH_TOKEN_AUTH_METHODS = Object.freeze([
  'client_secret_post',
  'client_secret_basic',
  'none'
]);

const KEEP_SENTINELS = new Set(['••••••••', '__KEEP__', '********']);
const textDecoder = new TextDecoder();

function isKeepSentinel(val) {
  return typeof val === 'string' && KEEP_SENTINELS.has(val.trim());
}

function mergeSecretString(incoming, existing, { allowClear = true } = {}) {
  if (incoming === undefined || isKeepSentinel(incoming)) {
    return String(existing || '');
  }
  const str = String(incoming ?? '').trim();
  if (!str && !allowClear) return String(existing || '');
  return str.slice(0, 4096);
}

function mergeHeadersMap(incoming, existing, opts = {}) {
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    return existing && typeof existing === 'object' ? { ...existing } : {};
  }
  const merged = {};
  const prev = existing && typeof existing === 'object' ? existing : {};
  for (const [rawK, rawV] of Object.entries(incoming)) {
    const k = String(rawK || '').trim();
    if (!k) continue;
    if (isKeepSentinel(rawV)) {
      if (prev[k] !== undefined) merged[k] = prev[k];
    } else if (String(rawV ?? '').trim()) {
      merged[k] = String(rawV).trim();
    }
  }
  const checked = sanitizeMcpHeaders(merged, { ...opts, strict: false });
  return checked;
}

export function normalizeAuthType(raw) {
  const clean = String(raw || 'none').trim().toLowerCase();
  if (clean === 'oauth' || clean === 'oauth2') return 'oauth2';
  if (clean === 'apikey' || clean === 'api-key' || clean === 'api_key') return 'api_key';
  if (clean === 'headers' || clean === 'custom-headers' || clean === 'custom_headers') return 'custom_headers';
  if (MCP_AUTH_TYPES.includes(clean)) return clean;
  return 'none';
}

export function normalizeAndMergeAuthConfig(authTypeRaw, incoming = {}, existing = {}, { allowLocalHttp = false } = {}) {
  const authType = normalizeAuthType(authTypeRaw);
  const inc = (incoming && typeof incoming === 'object' && !Array.isArray(incoming)) ? incoming : {};
  const prev = (existing && typeof existing === 'object' && !Array.isArray(existing)) ? existing : {};

  if (authType === 'none') {
    return { ok: true, authType, config: {} };
  }

  if (authType === 'bearer') {
    const token = mergeSecretString(inc.token, prev.token).replace(/^Bearer\s+/i, '').trim();
    if (/[\r\n\0]/.test(token)) {
      return { ok: false, error: 'Bearer token mengandung karakter kontrol tidak valid.' };
    }
    return { ok: true, authType, config: { token } };
  }

  if (authType === 'api_key') {
    const apiKey = mergeSecretString(inc.apiKey, prev.apiKey);
    const placement = String(inc.placement ?? prev.placement ?? 'header').trim().toLowerCase() === 'query' ? 'query' : 'header';
    const headerName = String(inc.headerName ?? prev.headerName ?? 'X-API-Key').trim() || 'X-API-Key';
    const queryParamName = String(inc.queryParamName ?? prev.queryParamName ?? 'api_key').trim() || 'api_key';
    const prefix = String(inc.prefix ?? prev.prefix ?? '').trim().slice(0, 64);

    if (placement === 'header' && !/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,80}$/.test(headerName)) {
      return { ok: false, error: 'Nama header API Key tidak valid.' };
    }
    if (placement === 'query' && !/^[A-Za-z0-9._-]{1,64}$/.test(queryParamName)) {
      return { ok: false, error: 'Nama query parameter API Key tidak valid.' };
    }
    if (/[\r\n\0]/.test(apiKey) || /[\r\n\0]/.test(prefix)) {
      return { ok: false, error: 'Nilai API Key atau prefix mengandung karakter tidak valid.' };
    }
    return {
      ok: true,
      authType,
      config: { apiKey, placement, headerName, queryParamName, prefix }
    };
  }

  if (authType === 'custom_headers') {
    const headers = inc.headers !== undefined
      ? mergeHeadersMap(inc.headers, prev.headers)
      : sanitizeMcpHeaders(prev.headers || {});
    return { ok: true, authType, config: { headers } };
  }

  if (authType === 'oauth2') {
    const grantRaw = String(inc.grantType ?? prev.grantType ?? 'authorization_code').trim().toLowerCase();
    const grantType = MCP_OAUTH_GRANT_TYPES.includes(grantRaw) ? grantRaw : 'authorization_code';
    const methodRaw = String(inc.tokenAuthMethod ?? prev.tokenAuthMethod ?? 'client_secret_post').trim().toLowerCase();
    const tokenAuthMethod = MCP_OAUTH_TOKEN_AUTH_METHODS.includes(methodRaw) ? methodRaw : 'client_secret_post';

    const urlFields = ['authorizationUrl', 'tokenUrl', 'registrationUrl', 'revocationUrl', 'issuer', 'resource'];
    const cleanUrls = {};
    for (const field of urlFields) {
      const rawVal = inc[field] !== undefined ? String(inc[field] ?? '').trim() : String(prev[field] ?? '').trim();
      if (!rawVal) {
        cleanUrls[field] = '';
        continue;
      }
      const check = validateMcpUrl(rawVal, { allowLocalHttp, allowHttpsOnly: true });
      if (!check.ok) {
        return { ok: false, error: `URL OAuth "${field}" tidak valid atau diblokir: ${check.reason}` };
      }
      cleanUrls[field] = check.url;
    }

    const clientId = String(inc.clientId ?? prev.clientId ?? '').trim().slice(0, 512);
    const clientSecret = mergeSecretString(inc.clientSecret, prev.clientSecret);
    const scopesRaw = inc.scopes !== undefined ? inc.scopes : (inc.scope !== undefined ? inc.scope : prev.scopes);
    const scopes = Array.isArray(scopesRaw)
      ? scopesRaw.map((s) => String(s || '').trim()).filter(Boolean).join(' ')
      : String(scopesRaw || '').trim();
    const usePkce = inc.usePkce !== undefined ? Boolean(inc.usePkce) : (prev.usePkce !== undefined ? Boolean(prev.usePkce) : true);

    const extraAuthParams = {};
    const rawExtraAuth = inc.extraAuthParams !== undefined ? inc.extraAuthParams : prev.extraAuthParams;
    if (rawExtraAuth && typeof rawExtraAuth === 'object' && !Array.isArray(rawExtraAuth)) {
      for (const [k, v] of Object.entries(rawExtraAuth).slice(0, 12)) {
        const ck = String(k || '').trim();
        const cv = String(v ?? '').trim();
        if (/^[A-Za-z0-9._-]{1,64}$/.test(ck) && cv && !['client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method', 'response_type'].includes(ck)) {
          extraAuthParams[ck] = cv.slice(0, 512);
        }
      }
    }

    return {
      ok: true,
      authType,
      config: {
        grantType,
        ...cleanUrls,
        clientId,
        clientSecret,
        scopes: scopes.slice(0, 1000),
        usePkce,
        tokenAuthMethod,
        extraAuthParams
      }
    };
  }

  // authType === 'custom'
  const mode = String(inc.mode ?? prev.mode ?? 'static_header').trim().toLowerCase() === 'token_exchange'
    ? 'token_exchange'
    : 'static_header';
  const headerName = String(inc.headerName ?? prev.headerName ?? 'Authorization').trim() || 'Authorization';
  if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,80}$/.test(headerName)) {
    return { ok: false, error: 'Nama header Custom Auth tidak valid.' };
  }
  const valueTemplate = String(inc.valueTemplate ?? prev.valueTemplate ?? 'Bearer {{token}}').trim().slice(0, 512) || 'Bearer {{token}}';
  if (/[\r\n\0]/.test(valueTemplate)) {
    return { ok: false, error: 'Template header Custom Auth mengandung karakter tidak valid.' };
  }
  const token = mergeSecretString(inc.token, prev.token);
  const secret = mergeSecretString(inc.secret, prev.secret);
  const extraHeaders = inc.extraHeaders !== undefined
    ? mergeHeadersMap(inc.extraHeaders, prev.extraHeaders)
    : sanitizeMcpHeaders(prev.extraHeaders || {});

  let exchangeUrl = String(inc.exchangeUrl ?? prev.exchangeUrl ?? '').trim();
  if (exchangeUrl) {
    const check = validateMcpUrl(exchangeUrl, { allowLocalHttp, allowHttpsOnly: true });
    if (!check.ok) {
      return { ok: false, error: `Exchange URL Custom Auth tidak valid: ${check.reason}` };
    }
    exchangeUrl = check.url;
  } else if (mode === 'token_exchange') {
    return { ok: false, error: 'Exchange URL wajib diisi untuk Custom Auth mode token_exchange.' };
  }

  const exchangeMethod = String(inc.exchangeMethod ?? prev.exchangeMethod ?? 'POST').trim().toUpperCase() === 'GET' ? 'GET' : 'POST';
  const exchangeContentType = String(inc.exchangeContentType ?? prev.exchangeContentType ?? 'json').trim().toLowerCase() === 'form' ? 'form' : 'json';
  const exchangeHeaders = inc.exchangeHeaders !== undefined
    ? mergeHeadersMap(inc.exchangeHeaders, prev.exchangeHeaders)
    : sanitizeMcpHeaders(prev.exchangeHeaders || {});
  const exchangeBody = inc.exchangeBody !== undefined
    ? (typeof inc.exchangeBody === 'object' && inc.exchangeBody !== null ? inc.exchangeBody : {})
    : (prev.exchangeBody && typeof prev.exchangeBody === 'object' ? prev.exchangeBody : {});
  const tokenJsonPath = String(inc.tokenJsonPath ?? prev.tokenJsonPath ?? 'access_token').trim().slice(0, 128) || 'access_token';
  const expiresInJsonPath = String(inc.expiresInJsonPath ?? prev.expiresInJsonPath ?? 'expires_in').trim().slice(0, 128) || 'expires_in';

  return {
    ok: true,
    authType,
    config: {
      mode,
      headerName,
      valueTemplate,
      token,
      secret,
      extraHeaders,
      exchangeUrl,
      exchangeMethod,
      exchangeContentType,
      exchangeHeaders,
      exchangeBody,
      tokenJsonPath,
      expiresInJsonPath
    }
  };
}

export function extractSecretsFromAuth(authConfig = {}, authTokens = {}, headers = {}, envVars = {}) {
  const secrets = [];
  const push = (v) => {
    if (typeof v === 'string' && v.trim().length >= 6) secrets.push(v.trim());
  };
  const cfg = authConfig && typeof authConfig === 'object' ? authConfig : {};
  const tok = authTokens && typeof authTokens === 'object' ? authTokens : {};
  push(cfg.token);
  push(cfg.apiKey);
  push(cfg.clientSecret);
  push(cfg.secret);
  if (cfg.headers && typeof cfg.headers === 'object') Object.values(cfg.headers).forEach(push);
  if (cfg.extraHeaders && typeof cfg.extraHeaders === 'object') Object.values(cfg.extraHeaders).forEach(push);
  if (cfg.exchangeHeaders && typeof cfg.exchangeHeaders === 'object') Object.values(cfg.exchangeHeaders).forEach(push);
  if (cfg.exchangeBody && typeof cfg.exchangeBody === 'object') Object.values(cfg.exchangeBody).forEach(push);
  push(tok.accessToken);
  push(tok.refreshToken);
  push(tok.idToken);
  if (headers && typeof headers === 'object') Object.values(headers).forEach(push);
  if (envVars && typeof envVars === 'object') Object.values(envVars).forEach(push);
  return secrets;
}

export function maskAuthForClient(authTypeRaw, authConfig = {}, authTokens = {}, oauthMeta = {}) {
  const authType = normalizeAuthType(authTypeRaw);
  const cfg = authConfig && typeof authConfig === 'object' ? authConfig : {};
  const tok = authTokens && typeof authTokens === 'object' ? authTokens : {};
  const now = Date.now();
  const expiresAt = Number(tok.expiresAt || 0) || null;
  const hasAccessToken = Boolean(tok.accessToken);
  const hasRefreshToken = Boolean(tok.refreshToken);
  const tokenExpired = Boolean(hasAccessToken && expiresAt && expiresAt <= now + 30_000);

  const base = {
    type: authType,
    configured: false
  };

  if (authType === 'none') {
    return { ...base, configured: true, state: 'none' };
  }
  if (authType === 'bearer') {
    const hasToken = Boolean(cfg.token);
    return {
      ...base,
      configured: hasToken,
      hasToken,
      tokenHint: hasToken ? maskApiKey(cfg.token) : '',
      state: hasToken ? 'configured' : 'missing_credentials'
    };
  }
  if (authType === 'api_key') {
    const hasApiKey = Boolean(cfg.apiKey);
    return {
      ...base,
      configured: hasApiKey,
      hasApiKey,
      apiKeyHint: hasApiKey ? maskApiKey(cfg.apiKey) : '',
      placement: cfg.placement === 'query' ? 'query' : 'header',
      headerName: cfg.headerName || 'X-API-Key',
      queryParamName: cfg.queryParamName || 'api_key',
      prefix: cfg.prefix || '',
      state: hasApiKey ? 'configured' : 'missing_credentials'
    };
  }
  if (authType === 'custom_headers') {
    const keys = Object.keys(cfg.headers || {});
    return {
      ...base,
      configured: keys.length > 0,
      headerKeys: keys.map((key) => ({ key, hasValue: true, masked: '••••••••' })),
      state: keys.length > 0 ? 'configured' : 'missing_credentials'
    };
  }
  if (authType === 'oauth2') {
    const grantType = cfg.grantType === 'client_credentials' ? 'client_credentials' : 'authorization_code';
    const hasClientId = Boolean(cfg.clientId);
    const hasClientSecret = Boolean(cfg.clientSecret);
    const configured = grantType === 'client_credentials'
      ? Boolean(cfg.tokenUrl && hasClientId && hasClientSecret)
      : Boolean(cfg.authorizationUrl && cfg.tokenUrl && hasClientId);
    const state = hasAccessToken
      ? (tokenExpired ? (hasRefreshToken ? 'refreshable' : 'expired') : 'authorized')
      : (grantType === 'client_credentials' && configured ? 'ready' : 'not_authorized');
    return {
      ...base,
      configured,
      state,
      grantType,
      authorizationUrl: cfg.authorizationUrl || oauthMeta?.authorizationUrl || '',
      tokenUrl: cfg.tokenUrl || oauthMeta?.tokenUrl || '',
      registrationUrl: cfg.registrationUrl || oauthMeta?.registrationUrl || '',
      revocationUrl: cfg.revocationUrl || oauthMeta?.revocationUrl || '',
      issuer: cfg.issuer || oauthMeta?.issuer || '',
      resource: cfg.resource || oauthMeta?.resource || '',
      clientId: cfg.clientId || '',
      hasClientSecret,
      clientSecretHint: hasClientSecret ? maskApiKey(cfg.clientSecret) : '',
      scopes: cfg.scopes || '',
      usePkce: cfg.usePkce !== false,
      tokenAuthMethod: cfg.tokenAuthMethod || 'client_secret_post',
      hasAccessToken,
      accessTokenHint: hasAccessToken ? maskApiKey(tok.accessToken) : '',
      hasRefreshToken,
      expiresAt,
      tokenExpired,
      tokenScope: tok.scope || ''
    };
  }

  // custom
  const mode = cfg.mode === 'token_exchange' ? 'token_exchange' : 'static_header';
  const configured = mode === 'token_exchange'
    ? Boolean(cfg.exchangeUrl)
    : Boolean(cfg.token || cfg.secret || Object.keys(cfg.extraHeaders || {}).length > 0);
  return {
    ...base,
    configured,
    mode,
    headerName: cfg.headerName || 'Authorization',
    valueTemplate: cfg.valueTemplate || 'Bearer {{token}}',
    hasToken: Boolean(cfg.token),
    hasSecret: Boolean(cfg.secret),
    extraHeaderKeys: Object.keys(cfg.extraHeaders || {}),
    exchangeUrl: cfg.exchangeUrl || '',
    exchangeMethod: cfg.exchangeMethod || 'POST',
    exchangeContentType: cfg.exchangeContentType || 'json',
    exchangeHeaderKeys: Object.keys(cfg.exchangeHeaders || {}),
    tokenJsonPath: cfg.tokenJsonPath || 'access_token',
    expiresInJsonPath: cfg.expiresInJsonPath || 'expires_in',
    hasAccessToken,
    expiresAt,
    tokenExpired,
    state: mode === 'token_exchange'
      ? (hasAccessToken ? (tokenExpired ? 'expired' : 'authorized') : 'ready')
      : (configured ? 'configured' : 'missing_credentials')
  };
}

export function parseWwwAuthenticateHeader(rawHeader) {
  const text = String(rawHeader || '').trim();
  if (!text) return null;
  const schemeMatch = text.match(/^([A-Za-z0-9!#$%&'*+.^_`|~-]+)\s*(.*)$/);
  if (!schemeMatch) return null;
  const scheme = schemeMatch[1];
  const rest = schemeMatch[2] || '';
  const params = {};
  const paramRe = /([A-Za-z0-9_-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/g;
  let m;
  while ((m = paramRe.exec(rest)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] !== undefined ? m[2].replace(/\\(.)/g, '$1') : m[3];
    params[key] = val;
  }
  return { scheme, params };
}

function safeParseJsonBytes(bytes) {
  try {
    const parsed = JSON.parse(textDecoder.decode(bytes));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export async function discoverOAuthMetadata(
  endpointUrl,
  { wwwAuthenticate = '', allowLocalHttp = false, fetchImpl = globalThis.fetch, signal = undefined } = {}
) {
  const baseCheck = validateMcpUrl(endpointUrl, { allowLocalHttp, allowHttpsOnly: true });
  if (!baseCheck.ok) {
    return { ok: false, error: `Endpoint MCP tidak valid untuk discovery OAuth: ${baseCheck.reason}` };
  }

  const parsedEndpoint = new URL(baseCheck.url);
  const wwwParsed = parseWwwAuthenticateHeader(wwwAuthenticate);
  const prmCandidates = [];

  if (wwwParsed?.params?.resource_metadata) {
    prmCandidates.push(wwwParsed.params.resource_metadata);
  }
  const cleanPath = parsedEndpoint.pathname.replace(/\/+$/, '');
  if (cleanPath && cleanPath !== '/') {
    prmCandidates.push(`${parsedEndpoint.origin}/.well-known/oauth-protected-resource${cleanPath}`);
  }
  prmCandidates.push(`${parsedEndpoint.origin}/.well-known/oauth-protected-resource`);

  let protectedResourceMeta = null;
  for (const candidate of prmCandidates) {
    const res = await safeMcpFetch(candidate, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      timeoutMs: 8000,
      maxBytes: 256 * 1024,
      allowLocalHttp,
      allowHttpsOnly: true,
      allowCrossOriginRedirect: true,
      fetchImpl,
      signal
    });
    if (res.ok && res.status >= 200 && res.status < 300) {
      const json = safeParseJsonBytes(res.bytes);
      if (json && (Array.isArray(json.authorization_servers) || json.resource)) {
        protectedResourceMeta = json;
        break;
      }
    }
  }

  const authServerBaseRaw = Array.isArray(protectedResourceMeta?.authorization_servers) && protectedResourceMeta.authorization_servers[0]
    ? String(protectedResourceMeta.authorization_servers[0]).trim()
    : parsedEndpoint.origin;

  const asCheck = validateMcpUrl(authServerBaseRaw, { allowLocalHttp, allowHttpsOnly: true });
  if (!asCheck.ok) {
    return { ok: false, error: `Authorization server URL tidak valid: ${asCheck.reason}` };
  }
  const parsedAs = new URL(asCheck.url);
  const asPath = parsedAs.pathname.replace(/\/+$/, '');

  const asCandidates = [];
  if (asPath && asPath !== '/') {
    asCandidates.push(`${parsedAs.origin}/.well-known/oauth-authorization-server${asPath}`);
    asCandidates.push(`${parsedAs.origin}/.well-known/openid-configuration${asPath}`);
    asCandidates.push(`${parsedAs.origin}${asPath}/.well-known/openid-configuration`);
  }
  asCandidates.push(`${parsedAs.origin}/.well-known/oauth-authorization-server`);
  asCandidates.push(`${parsedAs.origin}/.well-known/openid-configuration`);

  let authServerMeta = null;
  for (const candidate of asCandidates) {
    const res = await safeMcpFetch(candidate, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      timeoutMs: 8000,
      maxBytes: 256 * 1024,
      allowLocalHttp,
      allowHttpsOnly: true,
      allowCrossOriginRedirect: true,
      fetchImpl,
      signal
    });
    if (res.ok && res.status >= 200 && res.status < 300) {
      const json = safeParseJsonBytes(res.bytes);
      if (json && (json.authorization_endpoint || json.token_endpoint)) {
        authServerMeta = json;
        break;
      }
    }
  }

  if (!authServerMeta && !protectedResourceMeta) {
    return {
      ok: false,
      error: 'Metadata OAuth tidak ditemukan (RFC 9728 / RFC 8414). Anda tetap dapat mengisi endpoint OAuth secara manual.'
    };
  }

  const pickSafeUrl = (raw) => {
    if (!raw) return '';
    const v = validateMcpUrl(String(raw), { allowLocalHttp, allowHttpsOnly: true });
    return v.ok ? v.url : '';
  };

  const scopesSupported = Array.isArray(protectedResourceMeta?.scopes_supported)
    ? protectedResourceMeta.scopes_supported.map(String)
    : Array.isArray(authServerMeta?.scopes_supported)
      ? authServerMeta.scopes_supported.map(String)
      : [];

  return {
    ok: true,
    resource: pickSafeUrl(protectedResourceMeta?.resource) || baseCheck.url,
    authorizationServer: asCheck.url,
    issuer: pickSafeUrl(authServerMeta?.issuer) || asCheck.url,
    authorizationUrl: pickSafeUrl(authServerMeta?.authorization_endpoint),
    tokenUrl: pickSafeUrl(authServerMeta?.token_endpoint),
    registrationUrl: pickSafeUrl(authServerMeta?.registration_endpoint),
    revocationUrl: pickSafeUrl(authServerMeta?.revocation_endpoint),
    scopesSupported,
    wwwAuthenticateScope: wwwParsed?.params?.scope || '',
    codeChallengeMethodsSupported: Array.isArray(authServerMeta?.code_challenge_methods_supported)
      ? authServerMeta.code_challenge_methods_supported.map(String)
      : [],
    tokenAuthMethodsSupported: Array.isArray(authServerMeta?.token_endpoint_auth_methods_supported)
      ? authServerMeta.token_endpoint_auth_methods_supported.map(String)
      : [],
    grantTypesSupported: Array.isArray(authServerMeta?.grant_types_supported)
      ? authServerMeta.grant_types_supported.map(String)
      : []
  };
}

export async function registerOAuthClientDynamic(
  registrationUrl,
  {
    clientName = 'Chat Ocong MCP Client',
    redirectUris = [],
    grantTypes = ['authorization_code', 'refresh_token'],
    responseTypes = ['code'],
    tokenAuthMethod = 'none',
    scope = '',
    allowLocalHttp = false,
    fetchImpl = globalThis.fetch,
    signal = undefined
  } = {}
) {
  const urlCheck = validateMcpUrl(registrationUrl, { allowLocalHttp, allowHttpsOnly: true });
  if (!urlCheck.ok) {
    return { ok: false, error: `Registration endpoint tidak valid: ${urlCheck.reason}` };
  }

  const payload = {
    client_name: String(clientName || 'Chat Ocong MCP Client').slice(0, 120),
    redirect_uris: Array.isArray(redirectUris) ? redirectUris.filter(Boolean) : [],
    grant_types: grantTypes,
    response_types: responseTypes,
    token_endpoint_auth_method: MCP_OAUTH_TOKEN_AUTH_METHODS.includes(tokenAuthMethod) ? tokenAuthMethod : 'none',
    ...(scope ? { scope: String(scope).trim() } : {})
  };

  const res = await safeMcpFetch(urlCheck.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify(payload),
    timeoutMs: 12_000,
    maxBytes: 256 * 1024,
    allowLocalHttp,
    allowHttpsOnly: true,
    fetchImpl,
    signal
  });

  if (!res.ok) {
    return { ok: false, error: res.error || 'Dynamic Client Registration gagal.' };
  }
  const json = safeParseJsonBytes(res.bytes);
  if (res.status < 200 || res.status >= 300 || !json?.client_id) {
    return {
      ok: false,
      status: res.status,
      error: json?.error_description || json?.error || `Dynamic Client Registration gagal (HTTP ${res.status}).`
    };
  }
  return {
    ok: true,
    clientId: String(json.client_id).trim(),
    clientSecret: json.client_secret ? String(json.client_secret).trim() : '',
    tokenAuthMethod: MCP_OAUTH_TOKEN_AUTH_METHODS.includes(json.token_endpoint_auth_method)
      ? json.token_endpoint_auth_method
      : (json.client_secret ? 'client_secret_post' : 'none'),
    expiresAt: json.client_secret_expires_at ? Number(json.client_secret_expires_at) * 1000 : null
  };
}

export async function generatePkcePair() {
  const bytes = new Uint8Array(48);
  crypto.getRandomValues(bytes);
  const codeVerifier = toBase64Url(bytes); // 64 URL-safe chars
  const codeChallenge = await sha256Base64Url(codeVerifier);
  return { codeVerifier, codeChallenge, method: 'S256' };
}

export function buildOAuthAuthorizationUrl({
  authorizationUrl,
  clientId,
  redirectUri,
  state,
  scopes = '',
  codeChallenge = '',
  resource = '',
  extraAuthParams = {},
  allowLocalHttp = false
}) {
  const check = validateMcpUrl(authorizationUrl, { allowLocalHttp, allowHttpsOnly: true });
  if (!check.ok) {
    return { ok: false, error: `Authorization URL tidak valid: ${check.reason}` };
  }
  if (!clientId) {
    return { ok: false, error: 'OAuth client_id belum diisi.' };
  }
  const u = new URL(check.url);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', String(clientId).trim());
  u.searchParams.set('redirect_uri', String(redirectUri).trim());
  u.searchParams.set('state', String(state).trim());
  if (scopes) u.searchParams.set('scope', String(scopes).trim());
  if (codeChallenge) {
    u.searchParams.set('code_challenge', codeChallenge);
    u.searchParams.set('code_challenge_method', 'S256');
  }
  if (resource) u.searchParams.set('resource', String(resource).trim());
  if (extraAuthParams && typeof extraAuthParams === 'object') {
    for (const [k, v] of Object.entries(extraAuthParams)) {
      if (k && v && !u.searchParams.has(k)) {
        u.searchParams.set(k, String(v));
      }
    }
  }
  return { ok: true, url: u.toString() };
}

function applyOAuthClientAuth(headers, params, { clientId, clientSecret, tokenAuthMethod }) {
  const method = MCP_OAUTH_TOKEN_AUTH_METHODS.includes(tokenAuthMethod)
    ? tokenAuthMethod
    : (clientSecret ? 'client_secret_post' : 'none');

  if (method === 'client_secret_basic' && clientId && clientSecret) {
    const encoded = utf8ToBase64(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`);
    headers.Authorization = `Basic ${encoded}`;
  } else if (method === 'client_secret_post' && clientId) {
    params.set('client_id', clientId);
    if (clientSecret) params.set('client_secret', clientSecret);
  } else if (clientId) {
    params.set('client_id', clientId);
  }
}

export async function exchangeOAuthToken({
  tokenUrl,
  grantType = 'authorization_code',
  code = '',
  redirectUri = '',
  codeVerifier = '',
  refreshToken = '',
  clientId = '',
  clientSecret = '',
  scopes = '',
  resource = '',
  tokenAuthMethod = 'client_secret_post',
  allowLocalHttp = false,
  fetchImpl = globalThis.fetch,
  signal = undefined
}) {
  const check = validateMcpUrl(tokenUrl, { allowLocalHttp, allowHttpsOnly: true });
  if (!check.ok) {
    return { ok: false, error: `Token URL OAuth tidak valid: ${check.reason}` };
  }

  const params = new URLSearchParams();
  params.set('grant_type', grantType);
  if (grantType === 'authorization_code') {
    params.set('code', code);
    if (redirectUri) params.set('redirect_uri', redirectUri);
    if (codeVerifier) params.set('code_verifier', codeVerifier);
  } else if (grantType === 'refresh_token') {
    params.set('refresh_token', refreshToken);
    if (scopes) params.set('scope', scopes);
  } else if (grantType === 'client_credentials') {
    if (scopes) params.set('scope', scopes);
  }
  if (resource) params.set('resource', resource);

  const headers = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json'
  };
  applyOAuthClientAuth(headers, params, { clientId, clientSecret, tokenAuthMethod });

  const res = await safeMcpFetch(check.url, {
    method: 'POST',
    headers,
    body: params.toString(),
    timeoutMs: 12_000,
    maxBytes: 256 * 1024,
    allowLocalHttp,
    allowHttpsOnly: true,
    fetchImpl,
    signal
  });

  if (!res.ok) {
    return { ok: false, status: res.status, error: res.error || 'Gagal menukar token OAuth.' };
  }

  const rawText = textDecoder.decode(res.bytes).trim();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    // Some legacy OAuth servers reply with application/x-www-form-urlencoded
    if (rawText.includes('access_token=')) {
      const sp = new URLSearchParams(rawText);
      json = Object.fromEntries(sp.entries());
    }
  }

  if (res.status < 200 || res.status >= 300 || !json || !json.access_token) {
    const errDesc = json?.error_description || json?.error || `Token endpoint menolak permintaan (HTTP ${res.status}).`;
    return { ok: false, status: res.status, oauthError: json?.error || '', error: String(errDesc) };
  }

  const expiresInSec = Number(json.expires_in);
  const expiresAt = Number.isFinite(expiresInSec) && expiresInSec > 0
    ? Date.now() + Math.floor(expiresInSec * 1000)
    : null;

  return {
    ok: true,
    tokens: {
      accessToken: String(json.access_token),
      tokenType: String(json.token_type || 'Bearer'),
      refreshToken: json.refresh_token ? String(json.refresh_token) : (grantType === 'refresh_token' ? refreshToken : ''),
      expiresAt,
      scope: json.scope ? String(json.scope) : scopes,
      obtainedAt: Date.now()
    }
  };
}

export async function revokeOAuthToken({
  revocationUrl,
  token,
  tokenTypeHint = 'refresh_token',
  clientId = '',
  clientSecret = '',
  tokenAuthMethod = 'client_secret_post',
  allowLocalHttp = false,
  fetchImpl = globalThis.fetch,
  signal = undefined
}) {
  if (!revocationUrl || !token) return { ok: true, skipped: true };
  const check = validateMcpUrl(revocationUrl, { allowLocalHttp, allowHttpsOnly: true });
  if (!check.ok) return { ok: false, error: check.reason };
  const params = new URLSearchParams();
  params.set('token', token);
  if (tokenTypeHint) params.set('token_type_hint', tokenTypeHint);
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  applyOAuthClientAuth(headers, params, { clientId, clientSecret, tokenAuthMethod });
  await safeMcpFetch(check.url, {
    method: 'POST',
    headers,
    body: params.toString(),
    timeoutMs: 6000,
    maxBytes: 64 * 1024,
    allowLocalHttp,
    allowHttpsOnly: true,
    fetchImpl,
    signal
  }).catch(() => {});
  return { ok: true };
}

export async function exchangeCustomAuthToken({
  authConfig,
  allowLocalHttp = false,
  fetchImpl = globalThis.fetch,
  signal = undefined
}) {
  const cfg = authConfig && typeof authConfig === 'object' ? authConfig : {};
  const check = validateMcpUrl(cfg.exchangeUrl || '', { allowLocalHttp, allowHttpsOnly: true });
  if (!check.ok) {
    return { ok: false, error: `Exchange URL Custom Auth tidak valid: ${check.reason}` };
  }
  const method = cfg.exchangeMethod === 'GET' ? 'GET' : 'POST';
  const headers = {
    Accept: 'application/json',
    ...sanitizeMcpHeaders(cfg.exchangeHeaders || {})
  };
  let body;
  if (method === 'POST') {
    if (cfg.exchangeContentType === 'form') {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      const sp = new URLSearchParams();
      for (const [k, v] of Object.entries(cfg.exchangeBody || {})) {
        sp.set(k, String(v ?? ''));
      }
      body = sp.toString();
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(cfg.exchangeBody || {});
    }
  }
  const res = await safeMcpFetch(check.url, {
    method,
    headers,
    body,
    timeoutMs: 12_000,
    maxBytes: 256 * 1024,
    allowLocalHttp,
    allowHttpsOnly: true,
    fetchImpl,
    signal
  });
  if (!res.ok) {
    return { ok: false, error: res.error || 'Custom token exchange gagal.' };
  }
  const json = safeParseJsonBytes(res.bytes);
  if (res.status < 200 || res.status >= 300 || !json) {
    return { ok: false, status: res.status, error: `Custom token exchange gagal (HTTP ${res.status}).` };
  }
  const accessToken = getSafeJsonPath(json, cfg.tokenJsonPath || 'access_token');
  if (!accessToken || typeof accessToken !== 'string') {
    return { ok: false, error: `Field token "${cfg.tokenJsonPath || 'access_token'}" tidak ditemukan pada respons token exchange.` };
  }
  const expiresRaw = Number(getSafeJsonPath(json, cfg.expiresInJsonPath || 'expires_in'));
  const expiresAt = Number.isFinite(expiresRaw) && expiresRaw > 0
    ? Date.now() + Math.floor(expiresRaw * 1000)
    : null;
  return {
    ok: true,
    tokens: {
      accessToken: accessToken.trim(),
      expiresAt,
      obtainedAt: Date.now()
    }
  };
}

function renderCustomTemplate(template, vars) {
  return String(template || 'Bearer {{token}}')
    .replace(/\{\{\s*token\s*\}\}/gi, String(vars.token || ''))
    .replace(/\{\{\s*secret\s*\}\}/gi, String(vars.secret || ''));
}

/**
 * Resolve outbound HTTP headers & optional query params for an MCP request,
 * automatically refreshing OAuth2 or custom token-exchange credentials when needed.
 */
export async function resolveMcpRequestAuth({
  authType: rawAuthType = 'none',
  authConfig = {},
  authTokens = {},
  baseHeaders = {},
  allowLocalHttp = false,
  forceRefresh = false,
  fetchImpl = globalThis.fetch,
  signal = undefined
} = {}) {
  const authType = normalizeAuthType(rawAuthType);
  const headers = { ...sanitizeMcpHeaders(baseHeaders || {}) };
  const queryParams = {};
  const cfg = authConfig && typeof authConfig === 'object' ? authConfig : {};
  const tok = authTokens && typeof authTokens === 'object' ? authTokens : {};

  if (authType === 'none') {
    return { ok: true, headers, queryParams, tokensUpdated: false, nextTokens: tok, hasCredentials: Object.keys(headers).length > 0 };
  }

  if (authType === 'bearer') {
    const token = String(cfg.token || '').trim();
    if (!token) {
      return { ok: true, headers, queryParams, tokensUpdated: false, nextTokens: tok, hasCredentials: false, missingCredentials: true };
    }
    headers.Authorization = `Bearer ${token}`;
    return { ok: true, headers, queryParams, tokensUpdated: false, nextTokens: tok, hasCredentials: true };
  }

  if (authType === 'api_key') {
    const apiKey = String(cfg.apiKey || '').trim();
    if (!apiKey) {
      return { ok: true, headers, queryParams, tokensUpdated: false, nextTokens: tok, hasCredentials: false, missingCredentials: true };
    }
    if (cfg.placement === 'query') {
      queryParams[cfg.queryParamName || 'api_key'] = apiKey;
    } else {
      const hName = cfg.headerName || 'X-API-Key';
      headers[hName] = cfg.prefix ? `${cfg.prefix} ${apiKey}` : apiKey;
    }
    return { ok: true, headers, queryParams, tokensUpdated: false, nextTokens: tok, hasCredentials: true };
  }

  if (authType === 'custom_headers') {
    const customH = sanitizeMcpHeaders(cfg.headers || {});
    Object.assign(headers, customH);
    return { ok: true, headers, queryParams, tokensUpdated: false, nextTokens: tok, hasCredentials: Object.keys(customH).length > 0 };
  }

  if (authType === 'oauth2') {
    const now = Date.now();
    const isExpired = Boolean(tok.expiresAt && Number(tok.expiresAt) <= now + 60_000);
    let currentTokens = tok;
    let tokensUpdated = false;

    if (!currentTokens.accessToken || isExpired || forceRefresh) {
      if (currentTokens.refreshToken && cfg.tokenUrl) {
        const refreshed = await exchangeOAuthToken({
          tokenUrl: cfg.tokenUrl,
          grantType: 'refresh_token',
          refreshToken: currentTokens.refreshToken,
          clientId: cfg.clientId,
          clientSecret: cfg.clientSecret,
          scopes: cfg.scopes,
          resource: cfg.resource,
          tokenAuthMethod: cfg.tokenAuthMethod,
          allowLocalHttp,
          fetchImpl,
          signal
        });
        if (refreshed.ok) {
          currentTokens = refreshed.tokens;
          tokensUpdated = true;
        } else {
          return {
            ok: false,
            needsUserAuth: true,
            mcpStatus: 'unauthorized',
            tokensUpdated: false,
            nextTokens: tok,
            error: `Gagal memperbarui token OAuth (refresh token ditolak/kedaluwarsa): ${refreshed.error}`
          };
        }
      } else if (cfg.grantType === 'client_credentials' && cfg.tokenUrl && cfg.clientId) {
        const fetched = await exchangeOAuthToken({
          tokenUrl: cfg.tokenUrl,
          grantType: 'client_credentials',
          clientId: cfg.clientId,
          clientSecret: cfg.clientSecret,
          scopes: cfg.scopes,
          resource: cfg.resource,
          tokenAuthMethod: cfg.tokenAuthMethod,
          allowLocalHttp,
          fetchImpl,
          signal
        });
        if (fetched.ok) {
          currentTokens = fetched.tokens;
          tokensUpdated = true;
        } else {
          return {
            ok: false,
            needsUserAuth: true,
            mcpStatus: 'unauthorized',
            tokensUpdated: false,
            nextTokens: tok,
            error: `Autentikasi OAuth client_credentials gagal: ${fetched.error}`
          };
        }
      } else if (!currentTokens.accessToken || isExpired) {
        return {
          ok: false,
          needsUserAuth: true,
          mcpStatus: isExpired ? 'unauthorized' : 'auth_required',
          tokensUpdated: false,
          nextTokens: tok,
          error: isExpired
            ? 'Access token OAuth sudah kedaluwarsa dan tidak ada refresh token. Silakan hubungkan ulang OAuth.'
            : 'Server MCP memerlukan otorisasi OAuth. Klik "Hubungkan OAuth" untuk melanjutkan.'
        };
      }
    }

    const tokenType = currentTokens.tokenType && /^bearer$/i.test(currentTokens.tokenType) ? 'Bearer' : (currentTokens.tokenType || 'Bearer');
    headers.Authorization = `${tokenType} ${currentTokens.accessToken}`;
    return {
      ok: true,
      headers,
      queryParams,
      tokensUpdated,
      nextTokens: currentTokens,
      hasCredentials: true,
      canRefresh: Boolean(currentTokens.refreshToken || cfg.grantType === 'client_credentials')
    };
  }

  // custom
  Object.assign(headers, sanitizeMcpHeaders(cfg.extraHeaders || {}));
  if (cfg.mode === 'token_exchange') {
    const now = Date.now();
    const isExpired = Boolean(tok.expiresAt && Number(tok.expiresAt) <= now + 60_000);
    let currentTokens = tok;
    let tokensUpdated = false;
    if (!currentTokens.accessToken || isExpired || forceRefresh) {
      const exchanged = await exchangeCustomAuthToken({ authConfig: cfg, allowLocalHttp, fetchImpl, signal });
      if (!exchanged.ok) {
        return {
          ok: false,
          needsUserAuth: true,
          mcpStatus: 'unauthorized',
          tokensUpdated: false,
          nextTokens: tok,
          error: exchanged.error
        };
      }
      currentTokens = exchanged.tokens;
      tokensUpdated = true;
    }
    headers[cfg.headerName || 'Authorization'] = renderCustomTemplate(cfg.valueTemplate, {
      token: currentTokens.accessToken,
      secret: cfg.secret
    });
    return {
      ok: true,
      headers,
      queryParams,
      tokensUpdated,
      nextTokens: currentTokens,
      hasCredentials: true,
      canRefresh: true
    };
  }

  if (cfg.token || cfg.secret) {
    headers[cfg.headerName || 'Authorization'] = renderCustomTemplate(cfg.valueTemplate, {
      token: cfg.token,
      secret: cfg.secret
    });
  }
  return {
    ok: true,
    headers,
    queryParams,
    tokensUpdated: false,
    nextTokens: tok,
    hasCredentials: Boolean(cfg.token || cfg.secret || Object.keys(cfg.extraHeaders || {}).length > 0)
  };
}

export function appendQueryParamsToUrl(rawUrl, queryParams = {}) {
  const entries = Object.entries(queryParams || {}).filter(([k, v]) => k && v !== undefined && v !== '');
  if (entries.length === 0) return rawUrl;
  const u = new URL(rawUrl);
  for (const [k, v] of entries) {
    u.searchParams.set(k, String(v));
  }
  return u.toString();
}
