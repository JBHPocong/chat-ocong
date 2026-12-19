// Unified SQLite + Cloudflare D1 Service Layer for Plugin Marketplace & MCP Ecosystem
// Uses parameterized queries, AES-256-GCM encryption via byok-crypto.js, and strict per-user isolation.

import { encryptByokApiKey, decryptByokApiKey } from './byok-crypto.js';
import {
  getBuiltinMarketplaceCatalog,
  parseAndValidatePluginBundle,
  importPluginFromGithubUrl,
  importPluginFromRegistryUrl,
  extractMarketplaceItemsFromRegistryJson,
  resolveActivePluginRuntime,
  BUILTIN_SLASH_COMMANDS
} from './plugin-ecosystem.js';
import {
  validateMcpUrl,
  safeMcpFetch,
  sanitizeUntrustedMcpText,
  redactMcpSecrets,
  appendSanitizedErrorLog,
  randomHex,
  sha256Hex,
  timingSafeEqualStrings
} from './mcp-security.js';
import {
  normalizeAuthType,
  normalizeAndMergeAuthConfig,
  extractSecretsFromAuth,
  parseWwwAuthenticateHeader,
  discoverOAuthMetadata,
  registerOAuthClientDynamic,
  generatePkcePair,
  buildOAuthAuthorizationUrl,
  exchangeOAuthToken,
  revokeOAuthToken,
  resolveMcpRequestAuth
} from './mcp-auth.js';
import {
  ALLOWED_STDIO_EXECUTABLES,
  isMcpConnectedStatus,
  getMcpRuntimeCapabilities,
  normalizeTransport,
  validateMcpServerConfig,
  maskMcpServerForClient,
  discoverMcpServer,
  callMcpServerTool,
  readMcpServerResource,
  getMcpServerPrompt,
  disconnectMcpServer,
  normalizeMcpPermissionMode,
  normalizeDefaultPermission,
  buildMcpOpenAiToolDefinitions
} from './mcp-client.js';

export function createSqliteDbAdapter(db) {
  return {
    _rawDb: db,
    all: async (sql, params = []) => db.prepare(sql).all(...params),
    first: async (sql, params = []) => db.prepare(sql).get(...params) || null,
    run: async (sql, params = []) => db.prepare(sql).run(...params)
  };
}

export function createD1DbAdapter(d1) {
  return {
    _rawDb: d1,
    all: async (sql, params = []) => {
      const stmt = d1.prepare(sql);
      const res = await (params.length ? stmt.bind(...params) : stmt).all();
      return Array.isArray(res?.results) ? res.results : [];
    },
    first: async (sql, params = []) => {
      const stmt = d1.prepare(sql);
      return await (params.length ? stmt.bind(...params) : stmt).first();
    },
    run: async (sql, params = []) => {
      const stmt = d1.prepare(sql);
      return await (params.length ? stmt.bind(...params) : stmt).run();
    }
  };
}

function safeParseJson(raw, fallback) {
  try {
    const val = JSON.parse(String(raw ?? ''));
    return val ?? fallback;
  } catch {
    return fallback;
  }
}

function genId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

async function encryptJsonForUser(obj, userId, cryptoEnv) {
  const clean = (obj && typeof obj === 'object') ? obj : {};
  if (Object.keys(clean).length === 0) return '';
  return await encryptByokApiKey(JSON.stringify(clean), userId, cryptoEnv);
}

async function decryptJsonForUser(encStr, userId, cryptoEnv) {
  const raw = String(encStr || '').trim();
  if (!raw) return {};
  try {
    const plain = await decryptByokApiKey(raw, userId, cryptoEnv);
    return safeParseJson(plain, {});
  } catch {
    return {};
  }
}

let seededOfficialHash = '';

export async function ensureOfficialMarketplaceSeeded(dbAdapter) {
  const catalog = getBuiltinMarketplaceCatalog();
  const hashKey = catalog.map((c) => `${c.id}:${c.version}`).join('|');
  if (seededOfficialHash === hashKey) return;

  for (const item of catalog) {
    await dbAdapter.run(
      `INSERT INTO plugin_marketplace_items (
         id, slug, name, category, author, version, latest_version, summary, readme,
         source_platform, source_type, source_url, manifest_json, components_json,
         compatibility_json, permissions_json, owner_user_id, is_public, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, CURRENT_TIMESTAMP)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         category = excluded.category,
         author = excluded.author,
         latest_version = excluded.latest_version,
         version = excluded.version,
         summary = excluded.summary,
         readme = excluded.readme,
         source_platform = excluded.source_platform,
         source_url = excluded.source_url,
         manifest_json = excluded.manifest_json,
         components_json = excluded.components_json,
         compatibility_json = excluded.compatibility_json,
         permissions_json = excluded.permissions_json,
         is_public = 1,
         updated_at = CURRENT_TIMESTAMP`,
      [
        item.id,
        item.slug,
        item.name,
        item.category,
        item.author,
        item.version,
        item.latestVersion || item.version,
        item.summary,
        item.readme || '',
        item.sourcePlatform || 'claude-code',
        item.sourceType || 'builtin',
        item.sourceUrl || '',
        JSON.stringify(item.manifest || {}),
        JSON.stringify(item.components || {}),
        JSON.stringify(item.compatibility || {}),
        JSON.stringify(item.permissions || [])
      ]
    );
  }
  seededOfficialHash = hashKey;
}

function formatMarketplaceItemRow(row, installedRow = null) {
  const components = safeParseJson(row.components_json, {});
  const compatibility = safeParseJson(row.compatibility_json, {});
  const permissions = safeParseJson(row.permissions_json, []);
  const manifest = safeParseJson(row.manifest_json, {});
  const installedVersion = installedRow?.installed_version || '';
  const latestVersion = row.latest_version || row.version || '1.0.0';
  const hasUpdate = Boolean(installedRow && installedVersion && latestVersion && installedVersion !== latestVersion);

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    category: row.category,
    author: row.author,
    version: row.version,
    latestVersion,
    summary: row.summary,
    readme: row.readme || '',
    sourcePlatform: row.source_platform || 'chat-ocong',
    sourceType: row.source_type || 'builtin',
    sourceUrl: row.source_url || '',
    isPublic: Boolean(row.is_public),
    isOwner: Boolean(row.owner_user_id),
    manifest,
    components: {
      skills: Array.isArray(components.skills) ? components.skills : [],
      agents: Array.isArray(components.agents) ? components.agents : [],
      commands: Array.isArray(components.commands) ? components.commands : [],
      mcpServers: (components.mcpServers && typeof components.mcpServers === 'object') ? components.mcpServers : {}
    },
    compatibility,
    permissions: Array.isArray(permissions) ? permissions : [],
    installed: Boolean(installedRow),
    enabled: installedRow ? Boolean(installedRow.enabled) : false,
    installedVersion,
    hasUpdate,
    scope: installedRow?.scope || 'user',
    projectId: installedRow?.project_id || ''
  };
}

export async function listMarketplacePluginsService(dbAdapter, userId, { category = '', search = '' } = {}) {
  await ensureOfficialMarketplaceSeeded(dbAdapter);

  const items = await dbAdapter.all(
    `SELECT * FROM plugin_marketplace_items
     WHERE is_public = 1 OR owner_user_id = ?
     ORDER BY is_public DESC, created_at DESC, name ASC`,
    [userId]
  );
  const installedRows = await dbAdapter.all(
    `SELECT * FROM user_installed_plugins WHERE user_id = ?`,
    [userId]
  );
  const installedMap = new Map(installedRows.map((r) => [r.plugin_id, r]));

  const cleanCat = String(category || '').trim().toLowerCase();
  const cleanSearch = String(search || '').trim().toLowerCase();

  const mapped = items
    .map((row) => formatMarketplaceItemRow(row, installedMap.get(row.id) || null))
    .filter((item) => {
      if (cleanCat && cleanCat !== 'all' && item.category !== cleanCat) return false;
      if (cleanSearch) {
        const hay = `${item.name} ${item.slug} ${item.author} ${item.summary} ${item.category} ${(item.manifest?.keywords || []).join(' ')}`.toLowerCase();
        if (!hay.includes(cleanSearch)) return false;
      }
      return true;
    });

  return { items: mapped };
}

export async function getMarketplacePluginDetailService(dbAdapter, userId, pluginId) {
  await ensureOfficialMarketplaceSeeded(dbAdapter);
  const row = await dbAdapter.first(
    `SELECT * FROM plugin_marketplace_items WHERE id = ? AND (is_public = 1 OR owner_user_id = ?)`,
    [pluginId, userId]
  );
  if (!row) return null;
  const installedRow = await dbAdapter.first(
    `SELECT * FROM user_installed_plugins WHERE user_id = ? AND plugin_id = ?`,
    [userId, pluginId]
  );
  return formatMarketplaceItemRow(row, installedRow);
}

export async function listInstalledPluginsService(dbAdapter, userId, cryptoEnv) {
  await ensureOfficialMarketplaceSeeded(dbAdapter);
  const rows = await dbAdapter.all(
    `SELECT uip.*, pmi.slug, pmi.name, pmi.category, pmi.author, pmi.version, pmi.latest_version,
            pmi.summary, pmi.readme, pmi.source_platform, pmi.source_type, pmi.source_url,
            pmi.manifest_json, pmi.components_json, pmi.compatibility_json, pmi.permissions_json
     FROM user_installed_plugins uip
     JOIN plugin_marketplace_items pmi ON pmi.id = uip.plugin_id
     WHERE uip.user_id = ?
     ORDER BY uip.updated_at DESC`,
    [userId]
  );

  const out = [];
  for (const row of rows) {
    const config = await decryptJsonForUser(row.config_enc, userId, cryptoEnv);
    const base = formatMarketplaceItemRow({ ...row, id: row.plugin_id }, row);
    out.push({
      ...base,
      installId: row.id,
      pluginId: row.plugin_id,
      enabled: Boolean(row.enabled),
      scope: row.scope || 'user',
      projectId: row.project_id || '',
      config,
      grantedPermissions: safeParseJson(row.granted_permissions_json, []),
      installedAt: row.installed_at
    });
  }
  return { plugins: out };
}

export async function importCustomPluginService(dbAdapter, userId, body = {}, env = {}) {
  await ensureOfficialMarketplaceSeeded(dbAdapter);
  const mode = String(body.mode || 'manual').trim().toLowerCase();

  let parsedItems = [];
  if (mode === 'github') {
    const ghRes = await importPluginFromGithubUrl(body.githubUrl || body.url || '', { env });
    if (!ghRes.ok) return { ok: false, status: 400, error: ghRes.error };
    parsedItems = [{ ...ghRes, sourceType: 'github', sourceUrl: ghRes.sourceUrl || body.githubUrl || '' }];
  } else if (mode === 'registry') {
    const regRes = await importPluginFromRegistryUrl(body.registryUrl || body.url || '');
    if (!regRes.ok) return { ok: false, status: 400, error: regRes.error };
    parsedItems = regRes.items.map((it) => ({ ...it, sourceType: 'registry', sourceUrl: it.sourceUrl || body.registryUrl || '' }));
  } else if (mode === 'upload') {
    if (body.registryJson && typeof body.registryJson === 'object' && (Array.isArray(body.registryJson.plugins) || Array.isArray(body.registryJson.items))) {
      const regParsed = extractMarketplaceItemsFromRegistryJson(body.registryJson, '');
      if (!regParsed.ok) return { ok: false, status: 400, error: regParsed.error };
      parsedItems = regParsed.items.map((it) => ({ ...it, sourceType: 'upload' }));
    } else {
      const single = parseAndValidatePluginBundle({ ...body, sourceType: 'upload' });
      if (!single.ok) return { ok: false, status: 400, error: single.error };
      parsedItems = [{ ...single, sourceType: 'upload' }];
    }
  } else {
    // Manual configuration form
    const files = {};
    const slug = String(body.slug || body.name || 'custom-plugin').toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
    if (body.skillInstructions) {
      files[`skills/${slug}/SKILL.md`] = `---\nname: ${slug}\ndescription: ${String(body.summary || body.name || slug)}\ntriggers:\n${(Array.isArray(body.triggers) ? body.triggers : String(body.triggers || '').split(',')).map((t) => t.trim()).filter(Boolean).map((t) => `  - ${t}`).join('\n')}\n---\n\n${String(body.skillInstructions)}`;
    }
    if (body.agentInstructions) {
      files[`agents/${slug}.md`] = `---\nname: ${slug}\ndescription: ${String(body.summary || body.name || slug)}\nmodelPreference: ${String(body.modelPreference || '').trim()}\n---\n\n${String(body.agentInstructions)}`;
    }
    if (body.commandName && body.commandPrompt) {
      const cleanCmd = String(body.commandName).replace(/^\//, '').trim().toLowerCase();
      files[`commands/${cleanCmd}.md`] = `---\nname: ${cleanCmd}\ndescription: ${String(body.summary || cleanCmd)}\n---\n\n${String(body.commandPrompt)}`;
    }
    if (body.mcpEndpointUrl) {
      files['.mcp.json'] = JSON.stringify({
        mcpServers: {
          [slug]: {
            transport: 'streamable_http',
            url: String(body.mcpEndpointUrl).trim()
          }
        }
      }, null, 2);
    }
    const single = parseAndValidatePluginBundle({
      name: body.name,
      slug,
      author: body.author || 'User Custom',
      version: body.version || '1.0.0',
      summary: body.summary || '',
      sourcePlatform: body.sourcePlatform || 'claude-code',
      sourceType: 'manual',
      files: Object.keys(files).length > 0 ? files : (body.files || {}),
      manifest: body.manifest || undefined,
      rawMarkdown: body.rawMarkdown || undefined
    });
    if (!single.ok) return { ok: false, status: 400, error: single.error };
    parsedItems = [{ ...single, sourceType: 'manual' }];
  }

  const savedIds = [];
  for (const item of parsedItems) {
    const newId = genId('plug');
    await dbAdapter.run(
      `INSERT INTO plugin_marketplace_items (
         id, slug, name, category, author, version, latest_version, summary, readme,
         source_platform, source_type, source_url, manifest_json, components_json,
         compatibility_json, permissions_json, owner_user_id, is_public
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        newId,
        item.slug,
        item.name,
        item.category,
        item.author || 'Komunitas',
        item.version || '1.0.0',
        item.version || '1.0.0',
        item.summary || '',
        item.readme || '',
        item.sourcePlatform || 'chat-ocong',
        item.sourceType || mode,
        item.sourceUrl || '',
        JSON.stringify(item.manifest || {}),
        JSON.stringify(item.components || {}),
        JSON.stringify(item.compatibility || {}),
        JSON.stringify(item.permissions || []),
        userId
      ]
    );
    savedIds.push(newId);
  }

  const { items } = await listMarketplacePluginsService(dbAdapter, userId);
  const created = items.filter((i) => savedIds.includes(i.id));
  return { ok: true, status: 201, items: created, primary: created[0] || null };
}

/**
 * @param {any} dbAdapter
 * @param {string | number} userId
 * @param {Record<string, unknown>} cryptoEnv
 * @param {{ pluginId: string, scope?: string, projectId?: string, grantedPermissions?: string[], config?: Record<string, unknown> }} [opts]
 * @param {Record<string, unknown>} [runtimeEnv]
 */
export async function installPluginService(dbAdapter, userId, cryptoEnv, {
  pluginId,
  scope = 'user',
  projectId = '',
  grantedPermissions = [],
  config = {}
} = {}, runtimeEnv = {}) {
  await ensureOfficialMarketplaceSeeded(dbAdapter);
  const itemRow = await dbAdapter.first(
    `SELECT * FROM plugin_marketplace_items WHERE id = ? AND (is_public = 1 OR owner_user_id = ?)`,
    [pluginId, userId]
  );
  if (!itemRow) {
    return { ok: false, status: 404, error: 'Plugin tidak ditemukan di marketplace atau Anda tidak memiliki akses.' };
  }

  const requiredPerms = safeParseJson(itemRow.permissions_json, []);
  const cleanPerms = Array.isArray(grantedPermissions) && grantedPermissions.length > 0
    ? grantedPermissions.map(String)
    : requiredPerms;

  const cleanScope = scope === 'project' && projectId ? 'project' : 'user';
  const cleanProjectId = cleanScope === 'project' ? String(projectId).trim() : '';
  const configEnc = await encryptJsonForUser(config, userId, cryptoEnv);

  const existing = await dbAdapter.first(
    `SELECT id FROM user_installed_plugins WHERE user_id = ? AND plugin_id = ?`,
    [userId, pluginId]
  );
  const installId = existing?.id || genId('uip');
  const sourceMeta = {
    sourcePlatform: itemRow.source_platform,
    sourceType: itemRow.source_type,
    sourceUrl: itemRow.source_url
  };

  if (existing) {
    await dbAdapter.run(
      `UPDATE user_installed_plugins
       SET installed_version = ?, enabled = 1, scope = ?, project_id = ?, config_enc = ?,
           granted_permissions_json = ?, source_meta_json = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ?`,
      [
        itemRow.latest_version || itemRow.version,
        cleanScope,
        cleanProjectId,
        configEnc,
        JSON.stringify(cleanPerms),
        JSON.stringify(sourceMeta),
        installId,
        userId
      ]
    );
  } else {
    await dbAdapter.run(
      `INSERT INTO user_installed_plugins (
         id, user_id, plugin_id, installed_version, enabled, scope, project_id,
         config_enc, granted_permissions_json, source_meta_json
       ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
      [
        installId,
        userId,
        pluginId,
        itemRow.latest_version || itemRow.version,
        cleanScope,
        cleanProjectId,
        configEnc,
        JSON.stringify(cleanPerms),
        JSON.stringify(sourceMeta)
      ]
    );
  }

  // Register any MCP servers declared by the plugin into user_mcp_servers
  const components = safeParseJson(itemRow.components_json, {});
  const mcpDefs = (components.mcpServers && typeof components.mcpServers === 'object') ? components.mcpServers : {};
  const mcpEntries = Object.entries(mcpDefs);
  if (mcpEntries.length > 0) {
    await ensureMcpSchemaUpgraded(dbAdapter);
  }
  for (const [srvKey, srvDef] of mcpEntries) {
    const validated = validateMcpServerConfig({
      name: srvDef.name || `${itemRow.name} (${srvKey})`,
      transport: srvDef.transport || (srvDef.url ? 'streamable_http' : 'stdio'),
      endpointUrl: srvDef.url || '',
      gatewayTarget: srvDef.gatewayTarget || srvDef.target || '',
      command: srvDef.command || '',
      args: srvDef.args || [],
      defaultPermission: 'ask',
      headers: srvDef.headers || {},
      env: srvDef.env || {}
    }, runtimeEnv);
    if (!validated.ok) continue;
    const cfg = validated.config;
    const existingSrv = await dbAdapter.first(
      `SELECT id FROM user_mcp_servers WHERE user_id = ? AND plugin_id = ? AND name = ?`,
      [userId, pluginId, cfg.name]
    );
    const headersEnc = await encryptJsonForUser(cfg.headers, userId, cryptoEnv);
    const envEnc = await encryptJsonForUser(cfg.env, userId, cryptoEnv);
    if (existingSrv) {
      await dbAdapter.run(
        `UPDATE user_mcp_servers
         SET transport = ?, endpoint_url = ?, gateway_target = ?, command = ?, args_json = ?, enabled = 1, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND user_id = ?`,
        [cfg.transport, cfg.endpointUrl, cfg.gatewayTarget || '', cfg.command, JSON.stringify(cfg.args), existingSrv.id, userId]
      );
    } else {
      await dbAdapter.run(
        `INSERT INTO user_mcp_servers (
           id, user_id, plugin_id, name, transport, endpoint_url, gateway_target, command, args_json,
           auth_type, default_permission, headers_enc, env_enc, enabled, status, status_message
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'none', 'ask', ?, ?, 1, 'disconnected', ?)`,
        [
          genId('mcp'),
          userId,
          pluginId,
          cfg.name,
          cfg.transport,
          cfg.endpointUrl,
          cfg.gatewayTarget || '',
          cfg.command,
          JSON.stringify(cfg.args),
          headersEnc,
          envEnc,
          `Dipasang dari plugin ${itemRow.name}. Klik Uji Koneksi untuk sinkronisasi tool.`
        ]
      );
    }
  }

  return { ok: true, status: 200, installId };
}

export async function updateInstalledPluginService(dbAdapter, userId, cryptoEnv, pluginId, patch = {}) {
  const existing = await dbAdapter.first(
    `SELECT * FROM user_installed_plugins WHERE user_id = ? AND plugin_id = ?`,
    [userId, pluginId]
  );
  if (!existing) {
    return { ok: false, status: 404, error: 'Plugin belum terpasang di akun Anda.' };
  }

  const nextEnabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled;
  const nextScope = patch.scope !== undefined ? (patch.scope === 'project' ? 'project' : 'user') : existing.scope;
  const nextProjectId = patch.projectId !== undefined ? String(patch.projectId || '').trim() : existing.project_id;

  let nextConfigEnc = existing.config_enc;
  if (patch.config && typeof patch.config === 'object') {
    nextConfigEnc = await encryptJsonForUser(patch.config, userId, cryptoEnv);
  }

  let nextVersion = existing.installed_version;
  if (patch.applyUpdate) {
    const item = await dbAdapter.first(`SELECT latest_version, version FROM plugin_marketplace_items WHERE id = ?`, [pluginId]);
    if (item) {
      nextVersion = item.latest_version || item.version || nextVersion;
    }
  }

  await dbAdapter.run(
    `UPDATE user_installed_plugins
     SET enabled = ?, scope = ?, project_id = ?, config_enc = ?, installed_version = ?, updated_at = CURRENT_TIMESTAMP
     WHERE user_id = ? AND plugin_id = ?`,
    [nextEnabled, nextScope, nextScope === 'project' ? nextProjectId : '', nextConfigEnc, nextVersion, userId, pluginId]
  );

  // Sync enabled state to any MCP servers owned by this plugin
  if (patch.enabled !== undefined) {
    await dbAdapter.run(
      `UPDATE user_mcp_servers SET enabled = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND plugin_id = ?`,
      [nextEnabled, userId, pluginId]
    );
  }

  return { ok: true, status: 200 };
}

export async function uninstallPluginService(dbAdapter, userId, pluginId) {
  const existing = await dbAdapter.first(
    `SELECT id FROM user_installed_plugins WHERE user_id = ? AND plugin_id = ?`,
    [userId, pluginId]
  );
  if (!existing) {
    return { ok: false, status: 404, error: 'Plugin tidak terpasang di akun Anda.' };
  }
  await dbAdapter.run(`DELETE FROM user_installed_plugins WHERE user_id = ? AND plugin_id = ?`, [userId, pluginId]);
  await dbAdapter.run(
    `DELETE FROM mcp_oauth_states WHERE user_id = ? AND server_id IN (SELECT id FROM user_mcp_servers WHERE user_id = ? AND plugin_id = ?)`,
    [userId, userId, pluginId]
  ).catch(() => {});
  await dbAdapter.run(`DELETE FROM user_mcp_servers WHERE user_id = ? AND plugin_id = ?`, [userId, pluginId]);
  return { ok: true, status: 200 };
}

export async function deleteCustomMarketplacePluginService(dbAdapter, userId, pluginId) {
  const existing = await dbAdapter.first(
    `SELECT id FROM plugin_marketplace_items WHERE id = ? AND owner_user_id = ?`,
    [pluginId, userId]
  );
  if (!existing) {
    return { ok: false, status: 404, error: 'Plugin custom tidak ditemukan atau bukan milik Anda.' };
  }
  await dbAdapter.run(`DELETE FROM user_installed_plugins WHERE user_id = ? AND plugin_id = ?`, [userId, pluginId]);
  await dbAdapter.run(
    `DELETE FROM mcp_oauth_states WHERE user_id = ? AND server_id IN (SELECT id FROM user_mcp_servers WHERE user_id = ? AND plugin_id = ?)`,
    [userId, userId, pluginId]
  ).catch(() => {});
  await dbAdapter.run(`DELETE FROM user_mcp_servers WHERE user_id = ? AND plugin_id = ?`, [userId, pluginId]);
  await dbAdapter.run(`DELETE FROM plugin_marketplace_items WHERE id = ? AND owner_user_id = ?`, [pluginId, userId]);
  return { ok: true, status: 200 };
}

// ---------------------------------------------------------------------------
// Universal MCP Schema Upgrade (SQLite + Cloudflare D1, idempotent)
// ---------------------------------------------------------------------------

const upgradedMcpSchemaDbs = new WeakSet();
const upgradedMcpSchemaPromises = new WeakMap();
const MCP_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const ALLOWED_STDIO_SET = new Set(ALLOWED_STDIO_EXECUTABLES);
const registryTextDecoder = new TextDecoder();

const ALL_USER_MCP_COLUMNS = [
  'id',
  'user_id',
  'plugin_id',
  'name',
  'transport',
  'endpoint_url',
  'gateway_target',
  'command',
  'args_json',
  'auth_type',
  'auth_config_enc',
  'auth_tokens_enc',
  'oauth_meta_json',
  'headers_enc',
  'env_enc',
  'default_permission',
  'enabled',
  'status',
  'status_message',
  'sync_status',
  'protocol_version',
  'server_info_json',
  'capabilities_json',
  'session_id',
  'last_connected_at',
  'last_checked_at',
  'last_synced_at',
  'discovered_tools_json',
  'discovered_resources_json',
  'discovered_prompts_json',
  'tool_permissions_json',
  'error_log_json',
  'created_at',
  'updated_at'
];

const REQUIRED_MCP_MIGRATION_COLUMNS = [
  ['gateway_target', "TEXT NOT NULL DEFAULT ''"],
  ['auth_type', "TEXT NOT NULL DEFAULT 'none'"],
  ['auth_config_enc', "TEXT NOT NULL DEFAULT ''"],
  ['auth_tokens_enc', "TEXT NOT NULL DEFAULT ''"],
  ['oauth_meta_json', "TEXT NOT NULL DEFAULT '{}'"],
  ['default_permission', "TEXT NOT NULL DEFAULT 'ask'"],
  ['sync_status', "TEXT NOT NULL DEFAULT 'idle'"],
  ['protocol_version', "TEXT NOT NULL DEFAULT ''"],
  ['server_info_json', "TEXT NOT NULL DEFAULT '{}'"],
  ['capabilities_json', "TEXT NOT NULL DEFAULT '{}'"],
  ['session_id', "TEXT NOT NULL DEFAULT ''"],
  ['last_connected_at', 'DATETIME'],
  ['last_synced_at', 'DATETIME'],
  ['discovered_resources_json', "TEXT NOT NULL DEFAULT '[]'"],
  ['discovered_prompts_json', "TEXT NOT NULL DEFAULT '[]'"],
  ['error_log_json', "TEXT NOT NULL DEFAULT '[]'"]
];

function buildUserMcpTableDdl(tableName) {
  return `CREATE TABLE IF NOT EXISTS ${tableName} (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    plugin_id TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    transport TEXT NOT NULL DEFAULT 'streamable_http',
    endpoint_url TEXT NOT NULL DEFAULT '',
    gateway_target TEXT NOT NULL DEFAULT '',
    command TEXT NOT NULL DEFAULT '',
    args_json TEXT NOT NULL DEFAULT '[]',
    auth_type TEXT NOT NULL DEFAULT 'none',
    auth_config_enc TEXT NOT NULL DEFAULT '',
    auth_tokens_enc TEXT NOT NULL DEFAULT '',
    oauth_meta_json TEXT NOT NULL DEFAULT '{}',
    headers_enc TEXT NOT NULL DEFAULT '',
    env_enc TEXT NOT NULL DEFAULT '',
    default_permission TEXT NOT NULL DEFAULT 'ask',
    enabled INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'disconnected',
    status_message TEXT NOT NULL DEFAULT '',
    sync_status TEXT NOT NULL DEFAULT 'idle',
    protocol_version TEXT NOT NULL DEFAULT '',
    server_info_json TEXT NOT NULL DEFAULT '{}',
    capabilities_json TEXT NOT NULL DEFAULT '{}',
    session_id TEXT NOT NULL DEFAULT '',
    last_connected_at DATETIME,
    last_checked_at DATETIME,
    last_synced_at DATETIME,
    discovered_tools_json TEXT NOT NULL DEFAULT '[]',
    discovered_resources_json TEXT NOT NULL DEFAULT '[]',
    discovered_prompts_json TEXT NOT NULL DEFAULT '[]',
    tool_permissions_json TEXT NOT NULL DEFAULT '{}',
    error_log_json TEXT NOT NULL DEFAULT '[]',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`;
}

export async function ensureMcpSchemaUpgraded(dbAdapter) {
  if (!dbAdapter) return;
  const cacheKey = dbAdapter._rawDb || dbAdapter;
  if (upgradedMcpSchemaDbs.has(cacheKey)) return;

  let pending = upgradedMcpSchemaPromises.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      try {
        const tableRow = await dbAdapter.first(
          `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'user_mcp_servers'`
        );
        if (!tableRow) {
          await dbAdapter.run(buildUserMcpTableDdl('user_mcp_servers'));
        } else {
          const tableSql = String(tableRow.sql || '');
          const hasRestrictiveTransportCheck = /CHECK\s*\([^)]*transport[^)]*\)/i.test(tableSql);
          const colRows = await dbAdapter.all(`PRAGMA table_info(user_mcp_servers)`);
          const existingCols = new Set(colRows.map((c) => String(c?.name || '').trim()).filter(Boolean));

          if (hasRestrictiveTransportCheck) {
            await dbAdapter.run(`DROP TABLE IF EXISTS user_mcp_servers__new`);
            await dbAdapter.run(buildUserMcpTableDdl('user_mcp_servers__new'));
            const commonCols = ALL_USER_MCP_COLUMNS.filter((col) => existingCols.has(col));
            if (commonCols.length > 0) {
              const colList = commonCols.join(', ');
              await dbAdapter.run(
                `INSERT INTO user_mcp_servers__new (${colList}) SELECT ${colList} FROM user_mcp_servers`
              );
            }
            await dbAdapter.run(`DROP TABLE user_mcp_servers`);
            await dbAdapter.run(`ALTER TABLE user_mcp_servers__new RENAME TO user_mcp_servers`);
          } else {
            for (const [colName, colDef] of REQUIRED_MCP_MIGRATION_COLUMNS) {
              if (!existingCols.has(colName)) {
                try {
                  await dbAdapter.run(`ALTER TABLE user_mcp_servers ADD COLUMN ${colName} ${colDef}`);
                } catch {
                  // Ignore duplicate-column races across concurrent workers
                }
              }
            }
          }
        }

        await dbAdapter.run(`CREATE INDEX IF NOT EXISTS idx_user_mcp_servers_user ON user_mcp_servers(user_id, enabled)`);
        await dbAdapter.run(`CREATE INDEX IF NOT EXISTS idx_user_mcp_servers_plugin ON user_mcp_servers(user_id, plugin_id)`);

        await dbAdapter.run(
          `CREATE TABLE IF NOT EXISTS mcp_oauth_states (
             state_id TEXT PRIMARY KEY,
             user_id INTEGER NOT NULL,
             server_id TEXT NOT NULL,
             nonce_hash TEXT NOT NULL DEFAULT '',
             code_verifier_enc TEXT NOT NULL DEFAULT '',
             client_origin TEXT NOT NULL DEFAULT '',
             client_mode TEXT NOT NULL DEFAULT 'web',
             redirect_uri TEXT NOT NULL,
             resource_url TEXT NOT NULL DEFAULT '',
             token_endpoint TEXT NOT NULL DEFAULT '',
             expires_at INTEGER NOT NULL,
             created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
             FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
           )`
        );
        await dbAdapter.run(`CREATE INDEX IF NOT EXISTS idx_mcp_oauth_states_expires ON mcp_oauth_states(expires_at)`);
        await dbAdapter.run(`CREATE INDEX IF NOT EXISTS idx_mcp_oauth_states_server ON mcp_oauth_states(user_id, server_id)`);

        upgradedMcpSchemaDbs.add(cacheKey);
      } catch (err) {
        upgradedMcpSchemaPromises.delete(cacheKey);
        throw err;
      }
    })();
    upgradedMcpSchemaPromises.set(cacheKey, pending);
  }
  await pending;
}

// ---------------------------------------------------------------------------
// Internal MCP Helpers
// ---------------------------------------------------------------------------

function getChangesCount(runRes) {
  if (!runRes || typeof runRes !== 'object') return 0;
  if (runRes.changes !== undefined && runRes.changes !== null) return Number(runRes.changes) || 0;
  if (runRes.meta?.changes !== undefined && runRes.meta?.changes !== null) return Number(runRes.meta.changes) || 0;
  return 0;
}

function isLocalMcpHttpAllowed(runtimeEnv = {}) {
  return String(runtimeEnv?.ALLOW_LOCAL_MCP_HTTP || '').toLowerCase() === 'true';
}

function redactJsonValue(value, redactFn, depth = 0) {
  if (depth > 10 || value === null || value === undefined) return value;
  if (typeof value === 'string') return redactFn(value);
  if (Array.isArray(value)) return value.map((item) => redactJsonValue(item, redactFn, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = redactJsonValue(v, redactFn, depth + 1);
    }
    return out;
  }
  return value;
}

function rowToServerConfig(row) {
  return {
    id: row.id,
    name: row.name,
    transport: normalizeTransport(row.transport),
    endpointUrl: row.endpoint_url || '',
    gatewayTarget: row.gateway_target || '',
    command: row.command || '',
    args: safeParseJson(row.args_json, [])
  };
}

async function hydrateMcpServerRow(row, userId, cryptoEnv) {
  const [headersObj, envObj, authConfig, authTokens] = await Promise.all([
    decryptJsonForUser(row.headers_enc, userId, cryptoEnv),
    decryptJsonForUser(row.env_enc, userId, cryptoEnv),
    decryptJsonForUser(row.auth_config_enc, userId, cryptoEnv),
    decryptJsonForUser(row.auth_tokens_enc, userId, cryptoEnv)
  ]);
  return {
    row,
    authType: normalizeAuthType(row.auth_type || 'none'),
    headersObj,
    envObj,
    authConfig,
    authTokens
  };
}

function maskHydratedServer(ctx, rowOverride = null) {
  return maskMcpServerForClient(
    rowOverride || ctx.row,
    ctx.headersObj,
    ctx.envObj,
    ctx.authConfig,
    ctx.authTokens
  );
}

function mergeMaskedKeyValueMap(incoming, existing) {
  const merged = {};
  const prev = existing && typeof existing === 'object' ? existing : {};
  for (const [k, v] of Object.entries(incoming || {})) {
    const cleanK = String(k || '').trim();
    const valStr = String(v ?? '');
    if (!cleanK) continue;
    if (valStr === '••••••••' || valStr === '__KEEP__' || valStr === '********') {
      if (prev[cleanK] !== undefined) merged[cleanK] = prev[cleanK];
    } else if (valStr.trim()) {
      merged[cleanK] = valStr.trim();
    }
  }
  return merged;
}

async function withMcpAuthRetry(dbAdapter, userId, cryptoEnv, ctx, actionFn, runtimeEnv = {}) {
  const allowLocalHttp = isLocalMcpHttpAllowed(runtimeEnv);

  const persistTokensIfUpdated = async (authRes) => {
    if (authRes?.tokensUpdated && authRes?.nextTokens) {
      ctx.authTokens = authRes.nextTokens;
      const tokensEnc = await encryptJsonForUser(authRes.nextTokens, userId, cryptoEnv);
      await dbAdapter.run(
        `UPDATE user_mcp_servers SET auth_tokens_enc = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
        [tokensEnc, ctx.row.id, userId]
      );
      ctx.row.auth_tokens_enc = tokensEnc;
    }
  };

  const firstAuth = await resolveMcpRequestAuth({
    authType: ctx.authType,
    authConfig: ctx.authConfig,
    authTokens: ctx.authTokens,
    baseHeaders: ctx.headersObj,
    allowLocalHttp,
    forceRefresh: false
  });
  await persistTokensIfUpdated(firstAuth);
  if (!firstAuth.ok) {
    return {
      ok: false,
      authFailed: true,
      needsUserAuth: Boolean(firstAuth.needsUserAuth),
      mcpStatus: firstAuth.mcpStatus || 'unauthorized',
      status: firstAuth.mcpStatus || 'unauthorized',
      upstreamStatus: 401,
      error: firstAuth.error || 'Autentikasi MCP gagal.'
    };
  }

  let extraSecrets = extractSecretsFromAuth(ctx.authConfig, ctx.authTokens, ctx.headersObj, ctx.envObj);
  let result = await actionFn({
    headers: firstAuth.headers,
    queryParams: firstAuth.queryParams,
    hasCredentials: Boolean(firstAuth.hasCredentials),
    extraSecrets,
    resetSession: false
  });

  if (!result.ok && Number(result.upstreamStatus) === 401 && firstAuth.canRefresh) {
    const refreshed = await resolveMcpRequestAuth({
      authType: ctx.authType,
      authConfig: ctx.authConfig,
      authTokens: ctx.authTokens,
      baseHeaders: ctx.headersObj,
      allowLocalHttp,
      forceRefresh: true
    });
    await persistTokensIfUpdated(refreshed);
    if (!refreshed.ok) {
      return {
        ok: false,
        authFailed: true,
        needsUserAuth: Boolean(refreshed.needsUserAuth),
        mcpStatus: refreshed.mcpStatus || 'unauthorized',
        status: refreshed.mcpStatus || 'unauthorized',
        upstreamStatus: 401,
        error: refreshed.error || 'Gagal memperbarui token MCP.'
      };
    }
    extraSecrets = extractSecretsFromAuth(ctx.authConfig, ctx.authTokens, ctx.headersObj, ctx.envObj);
    result = await actionFn({
      headers: refreshed.headers,
      queryParams: refreshed.queryParams,
      hasCredentials: Boolean(refreshed.hasCredentials),
      extraSecrets,
      resetSession: true
    });
  }

  return result;
}

function mergeOAuthMetaWithWwwAuth(existingMeta, wwwAuthenticate) {
  const meta = existingMeta && typeof existingMeta === 'object' ? { ...existingMeta } : {};
  const parsed = parseWwwAuthenticateHeader(wwwAuthenticate);
  if (parsed) {
    meta.lastAuthScheme = parsed.scheme || '';
    if (parsed.params?.resource_metadata) meta.resourceMetadataUrl = String(parsed.params.resource_metadata).slice(0, 1024);
    if (parsed.params?.scope) meta.wwwAuthenticateScope = String(parsed.params.scope).slice(0, 1000);
    if (parsed.params?.realm) meta.realm = String(parsed.params.realm).slice(0, 200);
    meta.lastChallengeAt = new Date().toISOString();
  }
  return meta;
}

async function appendServerErrorLogDb(dbAdapter, userId, ctx, entry) {
  const existingLog = safeParseJson(ctx.row.error_log_json, []);
  const extraSecrets = extractSecretsFromAuth(ctx.authConfig, ctx.authTokens, ctx.headersObj, ctx.envObj);
  const nextLog = appendSanitizedErrorLog(existingLog, entry, {
    headers: ctx.headersObj,
    envVars: ctx.envObj,
    extraSecrets
  });
  ctx.row.error_log_json = JSON.stringify(nextLog);
  await dbAdapter.run(
    `UPDATE user_mcp_servers SET error_log_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
    [ctx.row.error_log_json, ctx.row.id, userId]
  ).catch(() => {});
  return nextLog;
}

// ---------------------------------------------------------------------------
// Universal MCP Server CRUD & Lifecycle Services
// ---------------------------------------------------------------------------

export async function listMcpServersService(dbAdapter, userId, cryptoEnv, runtimeEnv = {}) {
  await ensureMcpSchemaUpgraded(dbAdapter);
  const rows = await dbAdapter.all(
    `SELECT * FROM user_mcp_servers WHERE user_id = ? ORDER BY created_at DESC`,
    [userId]
  );
  const servers = [];
  for (const row of rows) {
    const ctx = await hydrateMcpServerRow(row, userId, cryptoEnv);
    servers.push(maskHydratedServer(ctx));
  }
  return {
    capabilities: getMcpRuntimeCapabilities(runtimeEnv),
    servers
  };
}

export async function getMcpServerDetailService(dbAdapter, userId, cryptoEnv, serverId) {
  await ensureMcpSchemaUpgraded(dbAdapter);
  const row = await dbAdapter.first(
    `SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`,
    [serverId, userId]
  );
  if (!row) {
    return { ok: false, status: 404, error: 'MCP server tidak ditemukan.' };
  }
  const ctx = await hydrateMcpServerRow(row, userId, cryptoEnv);
  return { ok: true, status: 200, server: maskHydratedServer(ctx) };
}

export async function createMcpServerService(dbAdapter, userId, cryptoEnv, body = {}, runtimeEnv = {}) {
  await ensureMcpSchemaUpgraded(dbAdapter);
  const validated = validateMcpServerConfig(body, runtimeEnv);
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }
  const cfg = validated.config;
  const allowLocalHttp = isLocalMcpHttpAllowed(runtimeEnv);

  const authCheck = normalizeAndMergeAuthConfig(
    cfg.transport === 'stdio' ? 'none' : cfg.authType,
    body.authConfig || body.auth || {},
    {},
    { allowLocalHttp }
  );
  if (!authCheck.ok) {
    return { ok: false, status: 400, error: authCheck.error };
  }

  const newId = genId('mcp');
  const [headersEnc, envEnc, authConfigEnc] = await Promise.all([
    encryptJsonForUser(cfg.headers, userId, cryptoEnv),
    encryptJsonForUser(cfg.env, userId, cryptoEnv),
    encryptJsonForUser(authCheck.config, userId, cryptoEnv)
  ]);

  const caps = getMcpRuntimeCapabilities(runtimeEnv);
  const initialStatus = (cfg.transport === 'stdio' && !caps.stdioSupported) ? 'unsupported' : 'disconnected';
  const initialMsg = (cfg.transport === 'stdio' && !caps.stdioSupported) ? caps.stdioNotice : 'Siap diuji.';
  const enabledVal = body.enabled !== undefined ? (body.enabled ? 1 : 0) : 1;

  await dbAdapter.run(
    `INSERT INTO user_mcp_servers (
       id, user_id, plugin_id, name, transport, endpoint_url, gateway_target, command, args_json,
       auth_type, auth_config_enc, auth_tokens_enc, oauth_meta_json,
       headers_enc, env_enc, default_permission, enabled, status, status_message, sync_status
     ) VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, '', '{}', ?, ?, ?, ?, ?, ?, 'idle')`,
    [
      newId,
      userId,
      cfg.name,
      cfg.transport,
      cfg.endpointUrl,
      cfg.gatewayTarget || '',
      cfg.command,
      JSON.stringify(cfg.args),
      authCheck.authType,
      authConfigEnc,
      headersEnc,
      envEnc,
      cfg.defaultPermission,
      enabledVal,
      initialStatus,
      initialMsg
    ]
  );

  const row = await dbAdapter.first(`SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`, [newId, userId]);
  return {
    ok: true,
    status: 201,
    server: maskMcpServerForClient(row, cfg.headers, cfg.env, authCheck.config, {})
  };
}

export async function updateMcpServerService(dbAdapter, userId, cryptoEnv, serverId, patch = {}, runtimeEnv = {}) {
  await ensureMcpSchemaUpgraded(dbAdapter);
  const existing = await dbAdapter.first(
    `SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`,
    [serverId, userId]
  );
  if (!existing) {
    return { ok: false, status: 404, error: 'MCP server tidak ditemukan.' };
  }

  const ctx = await hydrateMcpServerRow(existing, userId, cryptoEnv);
  const headersObj = (patch.headers && typeof patch.headers === 'object' && !Array.isArray(patch.headers))
    ? mergeMaskedKeyValueMap(patch.headers, ctx.headersObj)
    : { ...ctx.headersObj };
  const envObj = (patch.env && typeof patch.env === 'object' && !Array.isArray(patch.env))
    ? mergeMaskedKeyValueMap(patch.env, ctx.envObj)
    : { ...ctx.envObj };

  const nextName = patch.name !== undefined ? String(patch.name).trim() : existing.name;
  const nextTransport = patch.transport !== undefined ? normalizeTransport(patch.transport) : normalizeTransport(existing.transport);
  const nextUrl = patch.endpointUrl !== undefined ? String(patch.endpointUrl).trim() : (patch.url !== undefined ? String(patch.url).trim() : existing.endpoint_url);
  const nextGatewayTarget = patch.gatewayTarget !== undefined
    ? String(patch.gatewayTarget).trim()
    : (patch.target !== undefined ? String(patch.target).trim() : (existing.gateway_target || ''));
  const nextCmd = patch.command !== undefined ? String(patch.command).trim() : existing.command;
  const nextArgs = patch.args !== undefined ? patch.args : safeParseJson(existing.args_json, []);
  const nextAuthTypeRaw = patch.authType !== undefined ? patch.authType : ctx.authType;
  const nextDefaultPerm = patch.defaultPermission !== undefined
    ? normalizeDefaultPermission(patch.defaultPermission)
    : normalizeDefaultPermission(existing.default_permission || 'ask');

  // Always validate full merged config (including header/env/auth-only PATCHes)
  const validated = validateMcpServerConfig({
    name: nextName,
    transport: nextTransport,
    endpointUrl: nextUrl,
    gatewayTarget: nextGatewayTarget,
    command: nextCmd,
    args: nextArgs,
    authType: nextAuthTypeRaw,
    defaultPermission: nextDefaultPerm,
    headers: headersObj,
    env: envObj
  }, runtimeEnv);
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }
  const cfg = validated.config;

  const allowLocalHttp = isLocalMcpHttpAllowed(runtimeEnv);
  const effectiveAuthType = cfg.transport === 'stdio' ? 'none' : cfg.authType;
  const authTypeChanged = effectiveAuthType !== ctx.authType;
  const incomingAuth = patch.authConfig !== undefined ? patch.authConfig : patch.auth;
  const authCheck = normalizeAndMergeAuthConfig(
    effectiveAuthType,
    incomingAuth !== undefined ? incomingAuth : (authTypeChanged ? {} : ctx.authConfig),
    authTypeChanged ? {} : ctx.authConfig,
    { allowLocalHttp }
  );
  if (!authCheck.ok) {
    return { ok: false, status: 400, error: authCheck.error };
  }

  const nextEnabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled;
  const nextPerms = safeParseJson(existing.tool_permissions_json, {});
  if (patch.toolPermissions && typeof patch.toolPermissions === 'object' && !Array.isArray(patch.toolPermissions)) {
    for (const [tName, tMode] of Object.entries(patch.toolPermissions)) {
      const cleanName = String(tName || '').trim();
      if (!cleanName || cleanName === '__proto__' || cleanName === 'constructor' || cleanName === 'prototype') continue;
      const rawMode = String(tMode ?? '').trim().toLowerCase();
      if (!rawMode || rawMode === 'inherit' || rawMode === 'default') {
        delete nextPerms[cleanName];
      } else {
        nextPerms[cleanName] = normalizeMcpPermissionMode(rawMode, cleanName, cfg.defaultPermission);
      }
    }
  }

  const prevArgsJson = JSON.stringify(safeParseJson(existing.args_json, []));
  const nextArgsJson = JSON.stringify(cfg.args);
  const targetChanged = (
    cfg.transport !== normalizeTransport(existing.transport) ||
    cfg.endpointUrl !== String(existing.endpoint_url || '') ||
    (cfg.gatewayTarget || '') !== String(existing.gateway_target || '') ||
    cfg.command !== String(existing.command || '') ||
    nextArgsJson !== prevArgsJson ||
    authTypeChanged
  );

  let nextSessionId = existing.session_id || '';
  let nextStatus = existing.status || 'disconnected';
  let nextStatusMsg = existing.status_message || '';
  let nextAuthTokens = ctx.authTokens;
  let nextAuthTokensEnc = existing.auth_tokens_enc || '';

  if (targetChanged) {
    nextSessionId = '';
    const caps = getMcpRuntimeCapabilities(runtimeEnv);
    if (cfg.transport === 'stdio' && !caps.stdioSupported) {
      nextStatus = 'unsupported';
      nextStatusMsg = caps.stdioNotice;
    } else {
      nextStatus = 'disconnected';
      nextStatusMsg = 'Konfigurasi berubah. Klik Uji Koneksi untuk menyambung ulang.';
    }
    if (authTypeChanged || cfg.endpointUrl !== String(existing.endpoint_url || '')) {
      nextAuthTokens = {};
      nextAuthTokensEnc = '';
    }
  }

  if (patch.clearErrorLog) {
    await dbAdapter.run(
      `UPDATE user_mcp_servers SET error_log_json = '[]' WHERE id = ? AND user_id = ?`,
      [serverId, userId]
    );
  }

  const [headersEnc, envEnc, authConfigEnc] = await Promise.all([
    encryptJsonForUser(cfg.headers, userId, cryptoEnv),
    encryptJsonForUser(cfg.env, userId, cryptoEnv),
    encryptJsonForUser(authCheck.config, userId, cryptoEnv)
  ]);

  await dbAdapter.run(
    `UPDATE user_mcp_servers
     SET name = ?, transport = ?, endpoint_url = ?, gateway_target = ?, command = ?, args_json = ?,
         auth_type = ?, auth_config_enc = ?, auth_tokens_enc = ?,
         headers_enc = ?, env_enc = ?, default_permission = ?, enabled = ?,
         tool_permissions_json = ?, session_id = ?, status = ?, status_message = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
    [
      cfg.name,
      cfg.transport,
      cfg.endpointUrl,
      cfg.gatewayTarget || '',
      cfg.command,
      nextArgsJson,
      authCheck.authType,
      authConfigEnc,
      nextAuthTokensEnc,
      headersEnc,
      envEnc,
      cfg.defaultPermission,
      nextEnabled,
      JSON.stringify(nextPerms),
      nextSessionId,
      nextStatus,
      nextStatusMsg,
      serverId,
      userId
    ]
  );

  const updated = await dbAdapter.first(`SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`, [serverId, userId]);
  return {
    ok: true,
    status: 200,
    server: maskMcpServerForClient(updated, cfg.headers, cfg.env, authCheck.config, nextAuthTokens)
  };
}

/**
 * @param {any} dbAdapter
 * @param {string | number} userId
 * @param {string} serverId
 * @param {Record<string, unknown> | null} [cryptoEnv]
 * @param {Record<string, unknown>} [runtimeEnv]
 */
export async function deleteMcpServerService(dbAdapter, userId, serverId, cryptoEnv = null, runtimeEnv = {}) {
  await ensureMcpSchemaUpgraded(dbAdapter);
  const existing = await dbAdapter.first(
    `SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`,
    [serverId, userId]
  );
  if (!existing) {
    return { ok: false, status: 404, error: 'MCP server tidak ditemukan.' };
  }

  // Best-effort upstream session close if credentials context was supplied
  if (cryptoEnv && existing.session_id) {
    try {
      const ctx = await hydrateMcpServerRow(existing, userId, cryptoEnv);
      const authRes = await resolveMcpRequestAuth({
        authType: ctx.authType,
        authConfig: ctx.authConfig,
        authTokens: ctx.authTokens,
        baseHeaders: ctx.headersObj,
        allowLocalHttp: isLocalMcpHttpAllowed(runtimeEnv)
      });
      await disconnectMcpServer(rowToServerConfig(existing), {
        headers: authRes.ok ? authRes.headers : ctx.headersObj,
        queryParams: authRes.ok ? authRes.queryParams : {},
        sessionId: existing.session_id,
        protocolVersion: existing.protocol_version || '',
        env: runtimeEnv
      });
    } catch {
      // Ignore upstream errors during deletion
    }
  }

  await dbAdapter.run(`DELETE FROM mcp_oauth_states WHERE user_id = ? AND server_id = ?`, [userId, serverId]).catch(() => {});
  await dbAdapter.run(`DELETE FROM user_mcp_servers WHERE id = ? AND user_id = ?`, [serverId, userId]);
  return { ok: true, status: 200 };
}

async function runMcpConnectOrSync(dbAdapter, userId, cryptoEnv, serverId, runtimeEnv = {}, { action = 'connect', resetFirst = false } = {}) {
  await ensureMcpSchemaUpgraded(dbAdapter);
  const row = await dbAdapter.first(
    `SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`,
    [serverId, userId]
  );
  if (!row) {
    return { ok: false, status: 404, error: 'MCP server tidak ditemukan.' };
  }

  const ctx = await hydrateMcpServerRow(row, userId, cryptoEnv);
  const srvCfg = rowToServerConfig(row);

  if (resetFirst && row.session_id) {
    try {
      const authPre = await resolveMcpRequestAuth({
        authType: ctx.authType,
        authConfig: ctx.authConfig,
        authTokens: ctx.authTokens,
        baseHeaders: ctx.headersObj,
        allowLocalHttp: isLocalMcpHttpAllowed(runtimeEnv)
      });
      await disconnectMcpServer(srvCfg, {
        headers: authPre.ok ? authPre.headers : ctx.headersObj,
        queryParams: authPre.ok ? authPre.queryParams : {},
        sessionId: row.session_id,
        protocolVersion: row.protocol_version || '',
        env: runtimeEnv
      });
    } catch {
      // Ignore disconnect errors on reconnect
    }
    await dbAdapter.run(
      `UPDATE user_mcp_servers SET session_id = '' WHERE id = ? AND user_id = ?`,
      [serverId, userId]
    );
    ctx.row.session_id = '';
  }

  await dbAdapter.run(
    `UPDATE user_mcp_servers SET sync_status = 'syncing', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
    [serverId, userId]
  ).catch(() => {});

  const discovery = await withMcpAuthRetry(
    dbAdapter,
    userId,
    cryptoEnv,
    ctx,
    ({ headers, queryParams, hasCredentials, extraSecrets }) =>
      discoverMcpServer(srvCfg, {
        headers,
        queryParams,
        envVars: ctx.envObj,
        extraSecrets,
        env: runtimeEnv,
        hasCredentials
      }),
    runtimeEnv
  );

  const existingMeta = safeParseJson(row.oauth_meta_json, {});
  const nextMeta = discovery.wwwAuthenticate
    ? mergeOAuthMetaWithWwwAuth(existingMeta, discovery.wwwAuthenticate)
    : existingMeta;
  const extraSecrets = extractSecretsFromAuth(ctx.authConfig, ctx.authTokens, ctx.headersObj, ctx.envObj);
  const existingLog = safeParseJson(row.error_log_json, []);

  if (discovery.ok) {
    const tools = Array.isArray(discovery.tools) ? discovery.tools : [];
    const resources = Array.isArray(discovery.resources) ? discovery.resources : [];
    const prompts = Array.isArray(discovery.prompts) ? discovery.prompts : [];
    const mcpStatus = discovery.status || (tools.length > 0 ? 'connected_tools_available' : 'connected_no_tools');
    const summaryMsg = discovery.statusMessage || (tools.length > 0 ? `Terhubung (${tools.length} tool ditemukan).` : 'Terhubung (0 tool tersedia).');

    await dbAdapter.run(
      `UPDATE user_mcp_servers
       SET status = ?, status_message = ?, sync_status = 'synced',
           protocol_version = ?, server_info_json = ?, capabilities_json = ?, session_id = ?,
           oauth_meta_json = ?, last_connected_at = CURRENT_TIMESTAMP, last_checked_at = CURRENT_TIMESTAMP,
           last_synced_at = CURRENT_TIMESTAMP,
           discovered_tools_json = ?, discovered_resources_json = ?, discovered_prompts_json = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ?`,
      [
        mcpStatus,
        summaryMsg,
        String(discovery.protocolVersion || ''),
        JSON.stringify(discovery.serverInfo || {}),
        JSON.stringify(discovery.capabilities || {}),
        String(discovery.sessionId || ''),
        JSON.stringify(nextMeta),
        JSON.stringify(tools),
        JSON.stringify(resources),
        JSON.stringify(prompts),
        serverId,
        userId
      ]
    );

    const updated = await dbAdapter.first(`SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`, [serverId, userId]);
    return {
      ok: true,
      status: 200,
      action,
      mcpStatus,
      upstreamStatus: 200,
      error: '',
      statusMessage: summaryMsg,
      protocolVersion: discovery.protocolVersion || '',
      serverInfo: discovery.serverInfo || {},
      capabilities: discovery.capabilities || {},
      tools,
      resources,
      prompts,
      server: maskHydratedServer(ctx, updated)
    };
  }

  // Failed connect/discovery/auth — always return HTTP 200 so frontend apiFetch never logs the user out
  // and reverse proxies never replace the JSON payload with an error page.
  const mcpStatus = discovery.mcpStatus || discovery.status || 'connection_failed';
  const errMsg = sanitizeUntrustedMcpText(
    redactMcpSecrets(discovery.error || 'Gagal terhubung ke server MCP.', ctx.headersObj, ctx.envObj, extraSecrets),
    400
  );
  const nextLog = appendSanitizedErrorLog(
    existingLog,
    { code: mcpStatus, status: discovery.upstreamStatus || 0, message: errMsg },
    { headers: ctx.headersObj, envVars: ctx.envObj, extraSecrets }
  );

  await dbAdapter.run(
    `UPDATE user_mcp_servers
     SET status = ?, status_message = ?, sync_status = 'error',
         protocol_version = COALESCE(NULLIF(?, ''), protocol_version),
         server_info_json = CASE WHEN ? != '' THEN ? ELSE server_info_json END,
         capabilities_json = CASE WHEN ? != '' THEN ? ELSE capabilities_json END,
         session_id = ?,
         oauth_meta_json = ?,
         error_log_json = ?,
         last_checked_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
    [
      mcpStatus,
      errMsg,
      String(discovery.protocolVersion || ''),
      discovery.serverInfo && Object.keys(discovery.serverInfo).length ? '1' : '',
      JSON.stringify(discovery.serverInfo || {}),
      discovery.capabilities && Object.keys(discovery.capabilities).length ? '1' : '',
      JSON.stringify(discovery.capabilities || {}),
      mcpStatus === 'discovery_failed' ? String(discovery.sessionId || '') : '',
      JSON.stringify(nextMeta),
      JSON.stringify(nextLog),
      serverId,
      userId
    ]
  );

  const updated = await dbAdapter.first(`SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`, [serverId, userId]);
  return {
    ok: false,
    status: 200,
    action,
    mcpStatus,
    unsupported: Boolean(discovery.unsupported),
    needsUserAuth: Boolean(discovery.needsUserAuth || mcpStatus === 'auth_required' || mcpStatus === 'unauthorized'),
    upstreamStatus: Number(discovery.upstreamStatus || 0),
    error: errMsg,
    statusMessage: errMsg,
    tools: [],
    resources: [],
    prompts: [],
    server: maskHydratedServer(ctx, updated)
  };
}

export async function testMcpServerService(dbAdapter, userId, cryptoEnv, serverId, runtimeEnv = {}) {
  return await runMcpConnectOrSync(dbAdapter, userId, cryptoEnv, serverId, runtimeEnv, { action: 'test' });
}

export async function connectMcpServerService(dbAdapter, userId, cryptoEnv, serverId, runtimeEnv = {}) {
  return await runMcpConnectOrSync(dbAdapter, userId, cryptoEnv, serverId, runtimeEnv, { action: 'connect' });
}

export async function syncMcpServerService(dbAdapter, userId, cryptoEnv, serverId, runtimeEnv = {}) {
  return await runMcpConnectOrSync(dbAdapter, userId, cryptoEnv, serverId, runtimeEnv, { action: 'sync' });
}

export async function reconnectMcpServerService(dbAdapter, userId, cryptoEnv, serverId, runtimeEnv = {}) {
  return await runMcpConnectOrSync(dbAdapter, userId, cryptoEnv, serverId, runtimeEnv, { action: 'reconnect', resetFirst: true });
}

export async function disconnectMcpServerService(dbAdapter, userId, cryptoEnv, serverId, { revokeAuth = false, runtimeEnv = {} } = {}) {
  await ensureMcpSchemaUpgraded(dbAdapter);
  const row = await dbAdapter.first(
    `SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`,
    [serverId, userId]
  );
  if (!row) {
    return { ok: false, status: 404, error: 'MCP server tidak ditemukan.' };
  }

  const ctx = await hydrateMcpServerRow(row, userId, cryptoEnv);
  const allowLocalHttp = isLocalMcpHttpAllowed(runtimeEnv);

  if (row.session_id) {
    try {
      const authRes = await resolveMcpRequestAuth({
        authType: ctx.authType,
        authConfig: ctx.authConfig,
        authTokens: ctx.authTokens,
        baseHeaders: ctx.headersObj,
        allowLocalHttp
      });
      await disconnectMcpServer(rowToServerConfig(row), {
        headers: authRes.ok ? authRes.headers : ctx.headersObj,
        queryParams: authRes.ok ? authRes.queryParams : {},
        sessionId: row.session_id,
        protocolVersion: row.protocol_version || '',
        env: runtimeEnv
      });
    } catch {
      // Ignore upstream DELETE failure during disconnect
    }
  }

  let nextTokensEnc = row.auth_tokens_enc || '';
  if (revokeAuth) {
    if (ctx.authType === 'oauth2') {
      const oauthMeta = safeParseJson(row.oauth_meta_json, {});
      const revUrl = ctx.authConfig.revocationUrl || oauthMeta.revocationUrl || '';
      if (revUrl && ctx.authTokens.refreshToken) {
        await revokeOAuthToken({
          revocationUrl: revUrl,
          token: ctx.authTokens.refreshToken,
          tokenTypeHint: 'refresh_token',
          clientId: ctx.authConfig.clientId,
          clientSecret: ctx.authConfig.clientSecret,
          tokenAuthMethod: ctx.authConfig.tokenAuthMethod,
          allowLocalHttp
        }).catch(() => {});
      }
      if (revUrl && ctx.authTokens.accessToken) {
        await revokeOAuthToken({
          revocationUrl: revUrl,
          token: ctx.authTokens.accessToken,
          tokenTypeHint: 'access_token',
          clientId: ctx.authConfig.clientId,
          clientSecret: ctx.authConfig.clientSecret,
          tokenAuthMethod: ctx.authConfig.tokenAuthMethod,
          allowLocalHttp
        }).catch(() => {});
      }
    }
    ctx.authTokens = {};
    nextTokensEnc = '';
  }

  await dbAdapter.run(
    `UPDATE user_mcp_servers
     SET status = 'disconnected',
         status_message = ?,
         sync_status = 'idle',
         session_id = '',
         auth_tokens_enc = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
    [
      revokeAuth ? 'Terputus dan token OAuth dicabut.' : 'Terputus.',
      nextTokensEnc,
      serverId,
      userId
    ]
  );

  const updated = await dbAdapter.first(`SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`, [serverId, userId]);
  return { ok: true, status: 200, mcpStatus: 'disconnected', server: maskHydratedServer(ctx, updated) };
}

// ---------------------------------------------------------------------------
// Tool Invocation, Resources & Prompts
// ---------------------------------------------------------------------------

export async function invokeMcpServerToolService(dbAdapter, userId, cryptoEnv, serverId, toolName, args = {}, { confirmed = false, runtimeEnv = {} } = {}) {
  await ensureMcpSchemaUpgraded(dbAdapter);
  const row = await dbAdapter.first(
    `SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`,
    [serverId, userId]
  );
  if (!row) {
    return { ok: false, status: 404, error: 'MCP server tidak ditemukan.' };
  }
  if (!row.enabled) {
    return { ok: false, status: 400, error: 'MCP server sedang dinonaktifkan.' };
  }

  const ctx = await hydrateMcpServerRow(row, userId, cryptoEnv);
  const srvCfg = rowToServerConfig(row);
  const discoveredTools = safeParseJson(row.discovered_tools_json, []);
  const toolPermissions = safeParseJson(row.tool_permissions_json, {});
  const defaultPermission = normalizeDefaultPermission(row.default_permission || 'ask');

  const callRes = await withMcpAuthRetry(
    dbAdapter,
    userId,
    cryptoEnv,
    ctx,
    ({ headers, queryParams, hasCredentials, extraSecrets, resetSession }) =>
      callMcpServerTool(srvCfg, toolName, args, {
        headers,
        queryParams,
        envVars: ctx.envObj,
        extraSecrets,
        env: runtimeEnv,
        defaultPermission,
        toolPermissions,
        discoveredTools,
        sessionId: resetSession ? '' : (row.session_id || ''),
        protocolVersion: resetSession ? '' : (row.protocol_version || ''),
        hasCredentials,
        confirmed
      }),
    runtimeEnv
  );

  if (callRes.confirmationRequired) {
    return { ok: false, status: 409, confirmationRequired: true, ...callRes };
  }
  if (callRes.denied) {
    return { ok: false, status: 403, denied: true, ...callRes };
  }
  if (callRes.validationFailed) {
    return { ok: false, status: 400, validationFailed: true, ...callRes };
  }

  if (callRes.sessionId && callRes.sessionId !== row.session_id) {
    await dbAdapter.run(
      `UPDATE user_mcp_servers SET session_id = ?, protocol_version = COALESCE(NULLIF(?, ''), protocol_version), updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
      [String(callRes.sessionId), String(callRes.protocolVersion || ''), serverId, userId]
    ).catch(() => {});
  }

  const extraSecrets = extractSecretsFromAuth(ctx.authConfig, ctx.authTokens, ctx.headersObj, ctx.envObj);
  const redactFn = (text) => redactMcpSecrets(text, ctx.headersObj, ctx.envObj, extraSecrets);
  const safeResult = callRes.result !== undefined ? redactJsonValue(callRes.result, redactFn) : undefined;
  const outputText = typeof callRes.outputText === 'string'
    ? redactFn(callRes.outputText)
    : (safeResult !== undefined ? (typeof safeResult === 'string' ? safeResult : JSON.stringify(safeResult)) : '');
  const wrappedOutput = typeof callRes.wrappedOutput === 'string' ? redactFn(callRes.wrappedOutput) : '';

  if (!callRes.ok) {
    const errMsg = redactFn(callRes.error || 'MCP tools/call gagal.');
    await appendServerErrorLogDb(dbAdapter, userId, ctx, {
      code: callRes.isToolError ? 'tool_error' : (callRes.mcpStatus || 'call_failed'),
      status: callRes.upstreamStatus || 0,
      message: `${toolName}: ${errMsg}`
    });
    if (callRes.mcpStatus === 'unauthorized' || callRes.mcpStatus === 'auth_required' || callRes.mcpStatus === 'forbidden') {
      await dbAdapter.run(
        `UPDATE user_mcp_servers SET status = ?, status_message = ?, session_id = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
        [callRes.mcpStatus, errMsg, serverId, userId]
      ).catch(() => {});
    }
    return {
      ok: false,
      status: 200,
      mcpStatus: callRes.mcpStatus || (callRes.isToolError ? 'tool_error' : 'connection_failed'),
      upstreamStatus: Number(callRes.upstreamStatus || 0),
      isToolError: Boolean(callRes.isToolError),
      needsUserAuth: Boolean(callRes.needsUserAuth || callRes.mcpStatus === 'unauthorized' || callRes.mcpStatus === 'auth_required'),
      error: errMsg,
      result: safeResult,
      outputText,
      wrappedOutput
    };
  }

  return {
    ok: true,
    status: 200,
    isToolError: false,
    result: safeResult,
    outputText,
    wrappedOutput
  };
}

export async function readMcpServerResourceService(dbAdapter, userId, cryptoEnv, serverId, uri, { runtimeEnv = {} } = {}) {
  await ensureMcpSchemaUpgraded(dbAdapter);
  const cleanUri = String(uri || '').trim();
  if (!cleanUri) {
    return { ok: false, status: 400, error: 'URI resource MCP wajib diisi.' };
  }
  const row = await dbAdapter.first(
    `SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`,
    [serverId, userId]
  );
  if (!row) {
    return { ok: false, status: 404, error: 'MCP server tidak ditemukan.' };
  }
  const ctx = await hydrateMcpServerRow(row, userId, cryptoEnv);
  const res = await withMcpAuthRetry(
    dbAdapter,
    userId,
    cryptoEnv,
    ctx,
    ({ headers, queryParams, hasCredentials, extraSecrets, resetSession }) =>
      readMcpServerResource(rowToServerConfig(row), cleanUri, {
        headers,
        queryParams,
        envVars: ctx.envObj,
        extraSecrets,
        env: runtimeEnv,
        sessionId: resetSession ? '' : (row.session_id || ''),
        protocolVersion: resetSession ? '' : (row.protocol_version || ''),
        hasCredentials
      }),
    runtimeEnv
  );
  if (res.sessionId && res.sessionId !== row.session_id) {
    await dbAdapter.run(
      `UPDATE user_mcp_servers SET session_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
      [String(res.sessionId), serverId, userId]
    ).catch(() => {});
  }
  if (!res.ok) {
    await appendServerErrorLogDb(dbAdapter, userId, ctx, {
      code: res.mcpStatus || 'resource_read_failed',
      status: res.upstreamStatus || 0,
      message: `resources/read (${cleanUri}): ${res.error || 'Gagal membaca resource.'}`
    });
    return {
      ok: false,
      status: 200,
      mcpStatus: res.mcpStatus || 'connection_failed',
      upstreamStatus: Number(res.upstreamStatus || 0),
      error: res.error || 'Gagal membaca resource MCP.'
    };
  }
  return { ok: true, status: 200, contents: res.contents || [] };
}

export async function getMcpServerPromptService(dbAdapter, userId, cryptoEnv, serverId, promptName, args = {}, { runtimeEnv = {} } = {}) {
  await ensureMcpSchemaUpgraded(dbAdapter);
  const cleanName = String(promptName || '').trim();
  if (!cleanName) {
    return { ok: false, status: 400, error: 'Nama prompt MCP wajib diisi.' };
  }
  const row = await dbAdapter.first(
    `SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`,
    [serverId, userId]
  );
  if (!row) {
    return { ok: false, status: 404, error: 'MCP server tidak ditemukan.' };
  }
  const ctx = await hydrateMcpServerRow(row, userId, cryptoEnv);
  const res = await withMcpAuthRetry(
    dbAdapter,
    userId,
    cryptoEnv,
    ctx,
    ({ headers, queryParams, hasCredentials, extraSecrets, resetSession }) =>
      getMcpServerPrompt(rowToServerConfig(row), cleanName, args, {
        headers,
        queryParams,
        envVars: ctx.envObj,
        extraSecrets,
        env: runtimeEnv,
        sessionId: resetSession ? '' : (row.session_id || ''),
        protocolVersion: resetSession ? '' : (row.protocol_version || ''),
        hasCredentials
      }),
    runtimeEnv
  );
  if (res.sessionId && res.sessionId !== row.session_id) {
    await dbAdapter.run(
      `UPDATE user_mcp_servers SET session_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
      [String(res.sessionId), serverId, userId]
    ).catch(() => {});
  }
  if (!res.ok) {
    await appendServerErrorLogDb(dbAdapter, userId, ctx, {
      code: res.mcpStatus || 'prompt_get_failed',
      status: res.upstreamStatus || 0,
      message: `prompts/get (${cleanName}): ${res.error || 'Gagal mengambil prompt.'}`
    });
    return {
      ok: false,
      status: 200,
      mcpStatus: res.mcpStatus || 'connection_failed',
      upstreamStatus: Number(res.upstreamStatus || 0),
      error: res.error || 'Gagal mengambil prompt MCP.'
    };
  }
  return { ok: true, status: 200, description: res.description || '', messages: res.messages || [] };
}

// ---------------------------------------------------------------------------
// Universal MCP OAuth 2.0 Lifecycle (Discovery, DCR, Start, Callback, Refresh, Revoke)
// ---------------------------------------------------------------------------

export async function discoverMcpOAuthMetadataService(
  dbAdapter,
  userId,
  cryptoEnv,
  { serverId = '', endpointUrl = '', wwwAuthenticate = '', applyToServer = false, runtimeEnv = {} } = {}
) {
  await ensureMcpSchemaUpgraded(dbAdapter);
  const allowLocalHttp = isLocalMcpHttpAllowed(runtimeEnv);
  let targetUrl = String(endpointUrl || '').trim();
  let wwwHint = String(wwwAuthenticate || '').trim();
  let ctx = null;
  let existingMeta = {};

  if (serverId) {
    const row = await dbAdapter.first(
      `SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`,
      [serverId, userId]
    );
    if (!row) {
      return { ok: false, status: 404, error: 'MCP server tidak ditemukan.' };
    }
    ctx = await hydrateMcpServerRow(row, userId, cryptoEnv);
    if (!targetUrl) targetUrl = row.endpoint_url || '';
    existingMeta = safeParseJson(row.oauth_meta_json, {});
    if (!wwwHint && existingMeta.resourceMetadataUrl) {
      wwwHint = `Bearer resource_metadata="${existingMeta.resourceMetadataUrl}"`;
    }
  }

  if (!targetUrl) {
    return { ok: false, status: 400, error: 'Endpoint URL MCP wajib diisi untuk auto-discover OAuth.' };
  }

  const meta = await discoverOAuthMetadata(targetUrl, { wwwAuthenticate: wwwHint, allowLocalHttp });
  if (!meta.ok) {
    return { ok: false, status: 200, error: meta.error || 'Metadata OAuth tidak ditemukan.' };
  }

  let updatedServer = null;
  if (ctx) {
    const mergedMeta = {
      ...existingMeta,
      resource: meta.resource,
      authorizationServer: meta.authorizationServer,
      issuer: meta.issuer,
      authorizationUrl: meta.authorizationUrl,
      tokenUrl: meta.tokenUrl,
      registrationUrl: meta.registrationUrl,
      revocationUrl: meta.revocationUrl,
      scopesSupported: meta.scopesSupported,
      codeChallengeMethodsSupported: meta.codeChallengeMethodsSupported,
      tokenAuthMethodsSupported: meta.tokenAuthMethodsSupported,
      grantTypesSupported: meta.grantTypesSupported,
      discoveredAt: new Date().toISOString()
    };

    if (applyToServer) {
      const mergedAuth = normalizeAndMergeAuthConfig(
        'oauth2',
        {
          authorizationUrl: meta.authorizationUrl || ctx.authConfig.authorizationUrl || '',
          tokenUrl: meta.tokenUrl || ctx.authConfig.tokenUrl || '',
          registrationUrl: meta.registrationUrl || ctx.authConfig.registrationUrl || '',
          revocationUrl: meta.revocationUrl || ctx.authConfig.revocationUrl || '',
          issuer: meta.issuer || ctx.authConfig.issuer || '',
          resource: meta.resource || ctx.authConfig.resource || '',
          scopes: ctx.authConfig.scopes || meta.wwwAuthenticateScope || (meta.scopesSupported || []).join(' ')
        },
        ctx.authType === 'oauth2' ? ctx.authConfig : {},
        { allowLocalHttp }
      );
      if (mergedAuth.ok) {
        ctx.authType = 'oauth2';
        ctx.authConfig = mergedAuth.config;
        const authConfigEnc = await encryptJsonForUser(mergedAuth.config, userId, cryptoEnv);
        await dbAdapter.run(
          `UPDATE user_mcp_servers
           SET auth_type = 'oauth2', auth_config_enc = ?, oauth_meta_json = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND user_id = ?`,
          [authConfigEnc, JSON.stringify(mergedMeta), ctx.row.id, userId]
        );
      } else {
        await dbAdapter.run(
          `UPDATE user_mcp_servers SET oauth_meta_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
          [JSON.stringify(mergedMeta), ctx.row.id, userId]
        );
      }
    } else {
      await dbAdapter.run(
        `UPDATE user_mcp_servers SET oauth_meta_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
        [JSON.stringify(mergedMeta), ctx.row.id, userId]
      );
    }

    const updated = await dbAdapter.first(`SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`, [ctx.row.id, userId]);
    updatedServer = maskHydratedServer(ctx, updated);
  }

  return { ok: true, status: 200, metadata: meta, ...(updatedServer ? { server: updatedServer } : {}) };
}

export async function registerMcpOAuthClientService(
  dbAdapter,
  userId,
  cryptoEnv,
  serverId,
  { registrationUrl = '', redirectUri = '', clientName = 'Chat Ocong MCP Client', scope = '', tokenAuthMethod = 'none', runtimeEnv = {} } = {}
) {
  await ensureMcpSchemaUpgraded(dbAdapter);
  const row = await dbAdapter.first(
    `SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`,
    [serverId, userId]
  );
  if (!row) {
    return { ok: false, status: 404, error: 'MCP server tidak ditemukan.' };
  }
  const ctx = await hydrateMcpServerRow(row, userId, cryptoEnv);
  const oauthMeta = safeParseJson(row.oauth_meta_json, {});
  const targetRegUrl = String(registrationUrl || ctx.authConfig.registrationUrl || oauthMeta.registrationUrl || '').trim();
  if (!targetRegUrl) {
    return { ok: false, status: 400, error: 'Registration endpoint OAuth (RFC 7591) tidak tersedia.' };
  }
  if (!redirectUri) {
    return { ok: false, status: 400, error: 'Redirect URI callback OAuth wajib tersedia.' };
  }

  const allowLocalHttp = isLocalMcpHttpAllowed(runtimeEnv);
  const regRes = await registerOAuthClientDynamic(targetRegUrl, {
    clientName,
    redirectUris: [redirectUri],
    scope: scope || ctx.authConfig.scopes || '',
    tokenAuthMethod,
    allowLocalHttp
  });
  if (!regRes.ok) {
    return { ok: false, status: 200, error: regRes.error || 'Dynamic Client Registration gagal.' };
  }

  const mergedAuth = normalizeAndMergeAuthConfig(
    'oauth2',
    {
      authorizationUrl: ctx.authConfig.authorizationUrl || oauthMeta.authorizationUrl || '',
      tokenUrl: ctx.authConfig.tokenUrl || oauthMeta.tokenUrl || '',
      registrationUrl: targetRegUrl,
      revocationUrl: ctx.authConfig.revocationUrl || oauthMeta.revocationUrl || '',
      issuer: ctx.authConfig.issuer || oauthMeta.issuer || '',
      resource: ctx.authConfig.resource || oauthMeta.resource || '',
      clientId: regRes.clientId,
      clientSecret: regRes.clientSecret || '',
      tokenAuthMethod: regRes.tokenAuthMethod || (regRes.clientSecret ? 'client_secret_post' : 'none')
    },
    ctx.authType === 'oauth2' ? ctx.authConfig : {},
    { allowLocalHttp }
  );
  if (!mergedAuth.ok) {
    return { ok: false, status: 400, error: mergedAuth.error };
  }

  ctx.authType = 'oauth2';
  ctx.authConfig = mergedAuth.config;
  const authConfigEnc = await encryptJsonForUser(mergedAuth.config, userId, cryptoEnv);
  await dbAdapter.run(
    `UPDATE user_mcp_servers
     SET auth_type = 'oauth2', auth_config_enc = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
    [authConfigEnc, serverId, userId]
  );
  const updated = await dbAdapter.first(`SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`, [serverId, userId]);
  return {
    ok: true,
    status: 200,
    clientId: regRes.clientId,
    hasClientSecret: Boolean(regRes.clientSecret),
    tokenAuthMethod: mergedAuth.config.tokenAuthMethod,
    server: maskHydratedServer(ctx, updated)
  };
}

export async function startMcpOAuthService(
  dbAdapter,
  userId,
  cryptoEnv,
  serverId,
  { redirectUri = '', clientOrigin = '', clientMode = 'web', runtimeEnv = {} } = {}
) {
  await ensureMcpSchemaUpgraded(dbAdapter);
  const row = await dbAdapter.first(
    `SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`,
    [serverId, userId]
  );
  if (!row) {
    return { ok: false, status: 404, error: 'MCP server tidak ditemukan.' };
  }
  const ctx = await hydrateMcpServerRow(row, userId, cryptoEnv);
  const oauthMeta = safeParseJson(row.oauth_meta_json, {});
  const authUrlBase = String(ctx.authConfig.authorizationUrl || oauthMeta.authorizationUrl || '').trim();
  const tokenUrlBase = String(ctx.authConfig.tokenUrl || oauthMeta.tokenUrl || '').trim();
  const clientId = String(ctx.authConfig.clientId || '').trim();
  const grantType = ctx.authConfig.grantType === 'client_credentials' ? 'client_credentials' : 'authorization_code';

  if (grantType === 'client_credentials') {
    return { ok: false, status: 400, error: 'Server ini menggunakan grant_type client_credentials. Klik "Uji Koneksi" atau "Hubungkan" untuk mengambil token otomatis tanpa popup OAuth.' };
  }
  if (!authUrlBase || !tokenUrlBase || !clientId) {
    return { ok: false, status: 400, error: 'Konfigurasi OAuth belum lengkap (authorizationUrl, tokenUrl, dan clientId wajib diisi). Gunakan "Auto-Discover" atau isi manual.' };
  }
  if (!redirectUri) {
    return { ok: false, status: 400, error: 'Redirect URI callback OAuth tidak tersedia.' };
  }

  const allowLocalHttp = isLocalMcpHttpAllowed(runtimeEnv);
  const mode = clientMode === 'android' ? 'android' : 'web';
  const state = randomHex(32);
  const nonce = mode === 'web' ? randomHex(32) : '';
  const nonceHash = nonce ? await sha256Hex(nonce) : '';
  const usePkce = ctx.authConfig.usePkce !== false;
  const pkce = usePkce ? await generatePkcePair() : null;
  const codeVerifierEnc = pkce ? await encryptByokApiKey(pkce.codeVerifier, userId, cryptoEnv) : '';
  const resourceUrl = String(ctx.authConfig.resource || oauthMeta.resource || '').trim();

  const built = buildOAuthAuthorizationUrl({
    authorizationUrl: authUrlBase,
    clientId,
    redirectUri,
    state,
    scopes: ctx.authConfig.scopes || '',
    codeChallenge: pkce ? pkce.codeChallenge : '',
    resource: resourceUrl,
    extraAuthParams: ctx.authConfig.extraAuthParams || {},
    allowLocalHttp
  });
  if (!built.ok) {
    return { ok: false, status: 400, error: built.error };
  }

  const nowMs = Date.now();
  await dbAdapter.run(`DELETE FROM mcp_oauth_states WHERE expires_at <= ?`, [nowMs]).catch(() => {});
  await dbAdapter.run(
    `INSERT INTO mcp_oauth_states (
       state_id, user_id, server_id, nonce_hash, code_verifier_enc,
       client_origin, client_mode, redirect_uri, resource_url, token_endpoint, expires_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      state,
      userId,
      serverId,
      nonceHash,
      codeVerifierEnc,
      String(clientOrigin || ''),
      mode,
      redirectUri,
      resourceUrl,
      tokenUrlBase,
      nowMs + MCP_OAUTH_STATE_TTL_MS
    ]
  );

  return {
    ok: true,
    status: 200,
    url: built.url,
    state,
    nonce,
    clientMode: mode,
    ttlSeconds: Math.floor(MCP_OAUTH_STATE_TTL_MS / 1000)
  };
}

/**
 * @param {any} dbAdapter
 * @param {Record<string, unknown>} cryptoEnv
 * @param {{ state?: string, code?: string, oauthError?: string, oauthErrorDescription?: string, cookieNonce?: string, isOriginAllowed?: ((origin: string) => boolean) | null, autoConnect?: boolean, runtimeEnv?: Record<string, unknown> }} [opts]
 */
export async function completeMcpOAuthService(
  dbAdapter,
  cryptoEnv,
  {
    state = '',
    code = '',
    oauthError = '',
    oauthErrorDescription = '',
    cookieNonce = '',
    isOriginAllowed = null,
    autoConnect = true,
    runtimeEnv = {}
  } = {}
) {
  await ensureMcpSchemaUpgraded(dbAdapter);
  const rawState = String(state || '').trim();
  if (!rawState) {
    return { ok: false, status: 400, reason: 'invalid_state', error: 'Parameter state OAuth MCP tidak ditemukan.' };
  }

  const candidate = await dbAdapter.first(
    `SELECT * FROM mcp_oauth_states WHERE state_id = ?`,
    [rawState]
  );
  if (!candidate) {
    return { ok: false, status: 400, reason: 'invalid_state', error: 'Sesi otorisasi OAuth MCP tidak valid atau sudah digunakan.' };
  }

  const delRes = await dbAdapter.run(`DELETE FROM mcp_oauth_states WHERE state_id = ?`, [rawState]);
  if (getChangesCount(delRes) !== 1) {
    return { ok: false, status: 400, reason: 'invalid_state', error: 'Sesi otorisasi OAuth MCP sudah digunakan.' };
  }

  if (Number(candidate.expires_at || 0) <= Date.now()) {
    return { ok: false, status: 400, reason: 'expired', error: 'Sesi otorisasi OAuth MCP telah kedaluwarsa. Silakan coba lagi.' };
  }

  const clientMode = candidate.client_mode === 'android' ? 'android' : 'web';
  const clientOrigin = String(candidate.client_origin || '').trim();

  if (clientMode === 'web') {
    if (!cookieNonce || !candidate.nonce_hash) {
      return {
        ok: false,
        status: 400,
        reason: 'missing_nonce',
        error: 'Cookie verifikasi OAuth tidak ditemukan. Pastikan browser mengizinkan cookie pihak ketiga lalu coba lagi.'
      };
    }
    const actualHash = await sha256Hex(String(cookieNonce));
    if (!timingSafeEqualStrings(actualHash, String(candidate.nonce_hash))) {
      return {
        ok: false,
        status: 400,
        reason: 'nonce_mismatch',
        error: 'Verifikasi browser OAuth tidak cocok. Tutup jendela ini dan ulangi otorisasi.'
      };
    }
    if (typeof isOriginAllowed === 'function' && (!clientOrigin || !isOriginAllowed(clientOrigin))) {
      return { ok: false, status: 400, reason: 'invalid_origin', error: 'Origin klien OAuth tidak diizinkan.' };
    }
  }

  const safeOrigin = clientMode === 'web' ? clientOrigin : null;
  if (oauthError || !code) {
    const msg = oauthError === 'access_denied'
      ? 'Otorisasi OAuth MCP dibatalkan oleh pengguna.'
      : sanitizeUntrustedMcpText(oauthErrorDescription || oauthError || 'Kode otorisasi OAuth MCP tidak diterima.', 260);
    return {
      ok: false,
      status: 400,
      reason: 'oauth_error',
      error: msg,
      serverId: candidate.server_id,
      clientOrigin: safeOrigin,
      clientMode
    };
  }

  const row = await dbAdapter.first(
    `SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`,
    [candidate.server_id, candidate.user_id]
  );
  if (!row) {
    return {
      ok: false,
      status: 404,
      reason: 'server_not_found',
      error: 'MCP server tidak ditemukan.',
      clientOrigin: safeOrigin,
      clientMode
    };
  }

  const ctx = await hydrateMcpServerRow(row, candidate.user_id, cryptoEnv);
  const oauthMeta = safeParseJson(row.oauth_meta_json, {});
  const codeVerifier = candidate.code_verifier_enc
    ? await decryptByokApiKey(candidate.code_verifier_enc, candidate.user_id, cryptoEnv).catch(() => '')
    : '';
  const tokenUrl = String(candidate.token_endpoint || ctx.authConfig.tokenUrl || oauthMeta.tokenUrl || '').trim();
  const allowLocalHttp = isLocalMcpHttpAllowed(runtimeEnv);

  const exchanged = await exchangeOAuthToken({
    tokenUrl,
    grantType: 'authorization_code',
    code: String(code).trim(),
    redirectUri: candidate.redirect_uri,
    codeVerifier,
    clientId: ctx.authConfig.clientId,
    clientSecret: ctx.authConfig.clientSecret,
    scopes: ctx.authConfig.scopes,
    resource: candidate.resource_url || ctx.authConfig.resource || '',
    tokenAuthMethod: ctx.authConfig.tokenAuthMethod,
    allowLocalHttp
  });

  if (!exchanged.ok) {
    const extraSecrets = extractSecretsFromAuth(ctx.authConfig, ctx.authTokens, ctx.headersObj, ctx.envObj);
    const errMsg = sanitizeUntrustedMcpText(
      redactMcpSecrets(exchanged.error || 'Penukaran token OAuth gagal.', ctx.headersObj, ctx.envObj, extraSecrets),
      320
    );
    await appendServerErrorLogDb(dbAdapter, candidate.user_id, ctx, {
      code: 'oauth_token_exchange_failed',
      status: exchanged.status || 0,
      message: errMsg
    });
    await dbAdapter.run(
      `UPDATE user_mcp_servers SET status = 'unauthorized', status_message = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
      [errMsg, row.id, candidate.user_id]
    ).catch(() => {});
    return {
      ok: false,
      status: 500,
      reason: 'token_exchange_failed',
      error: errMsg,
      serverId: row.id,
      serverName: row.name,
      clientOrigin: safeOrigin,
      clientMode
    };
  }

  ctx.authTokens = exchanged.tokens;
  const tokensEnc = await encryptJsonForUser(exchanged.tokens, candidate.user_id, cryptoEnv);
  await dbAdapter.run(
    `UPDATE user_mcp_servers
     SET auth_type = 'oauth2', auth_tokens_enc = ?, session_id = '',
         status_message = 'Otorisasi OAuth berhasil.', updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
    [tokensEnc, row.id, candidate.user_id]
  );

  if (autoConnect) {
    const connRes = await connectMcpServerService(dbAdapter, candidate.user_id, cryptoEnv, row.id, runtimeEnv);
    return {
      ok: true,
      status: 200,
      connected: Boolean(connRes.ok),
      warning: connRes.ok ? '' : (connRes.error || ''),
      serverId: row.id,
      serverName: row.name,
      clientOrigin: safeOrigin,
      clientMode,
      server: connRes.server
    };
  }

  const updated = await dbAdapter.first(`SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`, [row.id, candidate.user_id]);
  return {
    ok: true,
    status: 200,
    connected: false,
    warning: '',
    serverId: row.id,
    serverName: row.name,
    clientOrigin: safeOrigin,
    clientMode,
    server: maskHydratedServer(ctx, updated)
  };
}

export async function refreshMcpOAuthService(dbAdapter, userId, cryptoEnv, serverId, runtimeEnv = {}) {
  await ensureMcpSchemaUpgraded(dbAdapter);
  const row = await dbAdapter.first(
    `SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`,
    [serverId, userId]
  );
  if (!row) {
    return { ok: false, status: 404, error: 'MCP server tidak ditemukan.' };
  }
  const ctx = await hydrateMcpServerRow(row, userId, cryptoEnv);
  if (ctx.authType !== 'oauth2' && !(ctx.authType === 'custom' && ctx.authConfig.mode === 'token_exchange')) {
    return { ok: false, status: 400, error: 'Server ini tidak menggunakan autentikasi berbasis refresh token.' };
  }

  const authRes = await resolveMcpRequestAuth({
    authType: ctx.authType,
    authConfig: ctx.authConfig,
    authTokens: ctx.authTokens,
    baseHeaders: ctx.headersObj,
    allowLocalHttp: isLocalMcpHttpAllowed(runtimeEnv),
    forceRefresh: true
  });

  if (authRes.tokensUpdated && authRes.nextTokens) {
    ctx.authTokens = authRes.nextTokens;
    const tokensEnc = await encryptJsonForUser(authRes.nextTokens, userId, cryptoEnv);
    await dbAdapter.run(
      `UPDATE user_mcp_servers SET auth_tokens_enc = ?, status_message = 'Token berhasil diperbarui.', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
      [tokensEnc, serverId, userId]
    );
    const updated = await dbAdapter.first(`SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`, [serverId, userId]);
    return { ok: true, status: 200, server: maskHydratedServer(ctx, updated) };
  }

  const errMsg = authRes.error || 'Tidak ada refresh token atau pembaruan token ditolak.';
  await appendServerErrorLogDb(dbAdapter, userId, ctx, { code: 'oauth_refresh_failed', status: 401, message: errMsg });
  await dbAdapter.run(
    `UPDATE user_mcp_servers SET status = 'unauthorized', status_message = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
    [errMsg, serverId, userId]
  ).catch(() => {});
  const updated = await dbAdapter.first(`SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`, [serverId, userId]);
  return { ok: false, status: 200, mcpStatus: 'unauthorized', error: errMsg, server: maskHydratedServer(ctx, updated) };
}

export async function revokeMcpOAuthService(dbAdapter, userId, cryptoEnv, serverId, runtimeEnv = {}) {
  return await disconnectMcpServerService(dbAdapter, userId, cryptoEnv, serverId, { revokeAuth: true, runtimeEnv });
}

// ---------------------------------------------------------------------------
// Generic MCP Registry Importer (External Untrusted JSON / Official Registry)
// ---------------------------------------------------------------------------

function normalizeRegistryEntry(rawEntry, fallbackKey, allowLocalHttp) {
  const entry = rawEntry?.server && typeof rawEntry.server === 'object' ? rawEntry.server : rawEntry;
  if (!entry || typeof entry !== 'object') return null;

  const rawName = String(entry.title || entry.name || fallbackKey || '').trim();
  if (!rawName) return null;
  const name = sanitizeUntrustedMcpText(rawName, 80);
  const description = sanitizeUntrustedMcpText(entry.description || entry.summary || '', 300);

  let transport = '';
  let endpointUrl = '';
  let gatewayTarget = '';
  let command = '';
  let args = [];
  const headerKeys = [];
  const envKeys = [];

  if (Array.isArray(entry.remotes) && entry.remotes.length > 0) {
    const preferred = entry.remotes.find((r) => /streamable/i.test(String(r?.type || r?.transport || ''))) || entry.remotes[0];
    transport = normalizeTransport(preferred?.type || preferred?.transport || 'streamable_http');
    endpointUrl = String(preferred?.url || '').trim();
    if (Array.isArray(preferred?.headers)) {
      for (const h of preferred.headers) {
        const hk = String(h?.name || '').trim();
        if (hk && !headerKeys.includes(hk)) headerKeys.push(hk);
      }
    }
  } else if (entry.url || entry.endpointUrl) {
    transport = normalizeTransport(entry.transport || entry.type || 'streamable_http');
    endpointUrl = String(entry.endpointUrl || entry.url || '').trim();
    gatewayTarget = String(entry.gatewayTarget || entry.target || '').trim();
  } else if (entry.command) {
    transport = 'stdio';
    command = String(entry.command || '').trim();
    args = Array.isArray(entry.args) ? entry.args.map((a) => String(a ?? '').trim()).filter(Boolean).slice(0, 30) : [];
  } else if (Array.isArray(entry.packages) && entry.packages.length > 0) {
    const pkg = entry.packages[0];
    if (pkg?.identifier) {
      transport = 'stdio';
      const regType = String(pkg.registryType || pkg.registry_type || '').toLowerCase();
      command = regType === 'pypi' ? 'uvx' : 'npx';
      args = regType === 'pypi' ? [String(pkg.identifier)] : ['-y', String(pkg.identifier)];
      if (Array.isArray(pkg.environmentVariables)) {
        for (const ev of pkg.environmentVariables) {
          const ek = String(ev?.name || '').trim();
          if (ek && !envKeys.includes(ek)) envKeys.push(ek);
        }
      }
    }
  }

  // Strip ALL secret values from imported headers & env; expose only key names as hints
  if (entry.headers && typeof entry.headers === 'object' && !Array.isArray(entry.headers)) {
    for (const k of Object.keys(entry.headers)) {
      const cleanK = String(k || '').trim();
      if (cleanK && !headerKeys.includes(cleanK)) headerKeys.push(cleanK);
    }
  }
  if (entry.env && typeof entry.env === 'object' && !Array.isArray(entry.env)) {
    for (const k of Object.keys(entry.env)) {
      const cleanK = String(k || '').trim();
      if (cleanK && !envKeys.includes(cleanK)) envKeys.push(cleanK);
    }
  }

  if (transport === 'streamable_http' || transport === 'sse' || transport === 'stdio_gateway') {
    const check = validateMcpUrl(endpointUrl, { allowLocalHttp, allowHttpsOnly: true });
    if (!check.ok) return null;
    endpointUrl = check.url;
  } else if (transport === 'stdio') {
    const baseExe = command.split(/[\\/]/).pop()?.toLowerCase() || '';
    if (!ALLOWED_STDIO_SET.has(baseExe)) return null;
    command = baseExe;
  } else {
    return null;
  }

  return {
    name,
    description,
    version: sanitizeUntrustedMcpText(entry.version || '', 40),
    transport,
    endpointUrl,
    gatewayTarget,
    command,
    args,
    requiredHeaderKeys: headerKeys.slice(0, 20),
    requiredEnvKeys: envKeys.slice(0, 20),
    requiresLocalStdio: transport === 'stdio',
    untrusted: true,
    defaultPermission: 'ask',
    enabledByDefault: false
  };
}

export async function fetchMcpRegistryService({ url = '', registryJson = null, runtimeEnv = {} } = {}) {
  const allowLocalHttp = isLocalMcpHttpAllowed(runtimeEnv);
  let parsed = null;

  if (registryJson !== null && registryJson !== undefined && registryJson !== '') {
    if (typeof registryJson === 'string') {
      try {
        parsed = JSON.parse(registryJson);
      } catch {
        return { ok: false, status: 400, error: 'JSON registry MCP tidak valid.' };
      }
    } else if (typeof registryJson === 'object') {
      parsed = registryJson;
    }
  } else if (url) {
    const check = validateMcpUrl(String(url).trim(), { allowLocalHttp, allowHttpsOnly: true });
    if (!check.ok) {
      return { ok: false, status: 400, error: `URL registry MCP tidak valid atau diblokir: ${check.reason}` };
    }
    const res = await safeMcpFetch(check.url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      timeoutMs: 12_000,
      maxBytes: 1024 * 1024,
      allowLocalHttp,
      allowHttpsOnly: true,
      allowCrossOriginRedirect: true
    });
    if (!res.ok) {
      return { ok: false, status: 200, error: res.error || 'Gagal mengunduh registry MCP.' };
    }
    if (res.status < 200 || res.status >= 300) {
      return { ok: false, status: 200, error: `Server registry mengembalikan HTTP ${res.status}.` };
    }
    try {
      parsed = JSON.parse(registryTextDecoder.decode(res.bytes));
    } catch {
      return { ok: false, status: 200, error: 'Respons URL registry bukan JSON yang valid.' };
    }
  } else {
    return { ok: false, status: 400, error: 'Masukkan URL registry HTTPS atau tempel JSON registry MCP.' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, status: 400, error: 'Format registry MCP tidak dikenali.' };
  }

  const candidates = [];
  if (Array.isArray(parsed.servers)) {
    parsed.servers.forEach((item, idx) => candidates.push([item, `server-${idx + 1}`]));
  } else if (parsed.mcpServers && typeof parsed.mcpServers === 'object' && !Array.isArray(parsed.mcpServers)) {
    Object.entries(parsed.mcpServers).forEach(([k, v]) => candidates.push([v, k]));
  } else if (Array.isArray(parsed.items)) {
    parsed.items.forEach((item, idx) => candidates.push([item, `item-${idx + 1}`]));
  } else if (Array.isArray(parsed)) {
    parsed.forEach((item, idx) => candidates.push([item, `server-${idx + 1}`]));
  } else {
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v === 'object' && (v.url || v.endpointUrl || v.command || Array.isArray(v.remotes))) {
        candidates.push([v, k]);
      }
    }
  }

  const items = [];
  let skippedCount = 0;
  for (const [rawEntry, key] of candidates) {
    if (items.length >= 100) break;
    const norm = normalizeRegistryEntry(rawEntry, key, allowLocalHttp);
    if (norm) items.push(norm);
    else skippedCount += 1;
  }

  return {
    ok: true,
    status: 200,
    warning: 'Server dari registry eksternal bersifat tidak tepercaya. Semua kredensial tersemat telah dihapus otomatis, izin default disetel ke "Ask", dan server ditambahkan dalam kondisi nonaktif.',
    items,
    skippedCount
  };
}

// ---------------------------------------------------------------------------
// Active AI Runtime Integration (Plugins + Universal MCP Tools)
// ---------------------------------------------------------------------------

/**
 * @param {any} dbAdapter
 * @param {string | number} userId
 * @param {Record<string, unknown>} cryptoEnv
 * @param {{ prompt?: string, projectId?: string, projectFiles?: Array<{ path: string, content?: string, language?: string }>, runtimeEnv?: Record<string, unknown> }} [opts]
 */
export async function loadActiveAiPluginRuntimeForUser(dbAdapter, userId, cryptoEnv, {
  prompt = '',
  projectId = '',
  projectFiles = [],
  runtimeEnv = {}
} = {}) {
  await ensureMcpSchemaUpgraded(dbAdapter).catch(() => {});
  const installedData = await listInstalledPluginsService(dbAdapter, userId, cryptoEnv).catch(() => ({ plugins: [] }));
  const mcpRows = await dbAdapter.all(
    `SELECT * FROM user_mcp_servers WHERE user_id = ? AND enabled = 1`,
    [userId]
  ).catch(() => []);

  const enabledMcpServers = [];
  const ctxByServerId = new Map();
  for (const row of mcpRows) {
    const ctx = await hydrateMcpServerRow(row, userId, cryptoEnv);
    ctxByServerId.set(row.id, ctx);
    const discoveredTools = safeParseJson(row.discovered_tools_json, []);
    const toolPermissions = safeParseJson(row.tool_permissions_json, {});
    const status = String(row.status || 'disconnected');
    enabledMcpServers.push({
      id: row.id,
      name: row.name,
      transport: normalizeTransport(row.transport),
      endpointUrl: row.endpoint_url || '',
      gatewayTarget: row.gateway_target || '',
      command: row.command || '',
      args: safeParseJson(row.args_json, []),
      enabled: true,
      status,
      connected: isMcpConnectedStatus(status),
      defaultPermission: normalizeDefaultPermission(row.default_permission || 'ask'),
      discoveredTools,
      toolPermissions,
      headers: ctx.headersObj,
      envVars: ctx.envObj
    });
  }

  const runtime = resolveActivePluginRuntime({
    prompt,
    installedPlugins: installedData.plugins,
    projectFiles,
    projectId,
    mcpServers: enabledMcpServers.filter((s) => s.connected)
  });

  const { definitions: mcpOpenAiTools, toolBindingMap } = buildMcpOpenAiToolDefinitions(enabledMcpServers);

  return {
    ...runtime,
    installedCount: installedData.plugins.filter((p) => p.enabled).length,
    enabledMcpServers,
    mcpOpenAiTools,
    mcpToolBindingMap: toolBindingMap,
    callMcpToolByBinding: async (fnName, argsInput, { confirmedCallIds = [] } = {}) => {
      const binding = toolBindingMap.get(fnName);
      if (!binding) return null;
      const ctx = ctxByServerId.get(binding.serverId);
      if (!ctx) return null;

      let parsedArgs = {};
      if (typeof argsInput === 'string') {
        try {
          parsedArgs = JSON.parse(argsInput);
        } catch {
          return {
            ok: false,
            validationFailed: true,
            error: `Argumen JSON untuk tool "${binding.toolName}" tidak valid.`,
            outputText: '',
            wrappedOutput: '',
            serverId: binding.serverId,
            serverName: binding.server.name,
            toolName: binding.toolName
          };
        }
      } else if (argsInput && typeof argsInput === 'object') {
        parsedArgs = argsInput;
      }

      const approvalKey = `${binding.serverId}:${binding.toolName}`;
      const isConfirmed = Array.isArray(confirmedCallIds) && confirmedCallIds.includes(approvalKey);
      const res = await withMcpAuthRetry(
        dbAdapter,
        userId,
        cryptoEnv,
        ctx,
        ({ headers, queryParams, hasCredentials, extraSecrets, resetSession }) =>
          callMcpServerTool(binding.server, binding.toolName, parsedArgs, {
            headers,
            queryParams,
            envVars: ctx.envObj,
            extraSecrets,
            env: runtimeEnv,
            defaultPermission: binding.server.defaultPermission,
            toolPermissions: binding.server.toolPermissions,
            discoveredTools: binding.server.discoveredTools,
            sessionId: resetSession ? '' : (ctx.row.session_id || ''),
            protocolVersion: resetSession ? '' : (ctx.row.protocol_version || ''),
            hasCredentials,
            confirmed: isConfirmed
          }),
        runtimeEnv
      );

      if (res.sessionId && res.sessionId !== ctx.row.session_id) {
        ctx.row.session_id = String(res.sessionId);
        await dbAdapter.run(
          `UPDATE user_mcp_servers SET session_id = ?, protocol_version = COALESCE(NULLIF(?, ''), protocol_version), updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
          [ctx.row.session_id, String(res.protocolVersion || ''), binding.serverId, userId]
        ).catch(() => {});
      }

      const extraSecrets = extractSecretsFromAuth(ctx.authConfig, ctx.authTokens, ctx.headersObj, ctx.envObj);
      const redactFn = (text) => redactMcpSecrets(text, ctx.headersObj, ctx.envObj, extraSecrets);
      const outputText = typeof res.outputText === 'string'
        ? redactFn(res.outputText)
        : (res.result !== undefined ? redactFn(typeof res.result === 'string' ? res.result : JSON.stringify(res.result)) : '');
      const wrappedOutput = typeof res.wrappedOutput === 'string' ? redactFn(res.wrappedOutput) : '';

      if (!res.ok && !res.confirmationRequired && !res.denied) {
        await appendServerErrorLogDb(dbAdapter, userId, ctx, {
          code: res.isToolError ? 'ai_tool_error' : (res.mcpStatus || 'ai_call_failed'),
          status: res.upstreamStatus || 0,
          message: `${binding.toolName}: ${redactFn(res.error || 'Gagal menjalankan tool MCP.')}`
        });
      }

      return {
        ...res,
        result: res.result !== undefined ? redactJsonValue(res.result, redactFn) : undefined,
        error: res.error ? redactFn(res.error) : '',
        outputText,
        wrappedOutput,
        approvalKey,
        serverId: binding.serverId,
        serverName: binding.server.name,
        toolName: binding.toolName,
        args: parsedArgs
      };
    }
  };
}

export async function getAvailableSlashCommandsForUser(dbAdapter, userId, cryptoEnv, projectId = '') {
  const installedData = await listInstalledPluginsService(dbAdapter, userId, cryptoEnv).catch(() => ({ plugins: [] }));
  const runtime = resolveActivePluginRuntime({
    prompt: '',
    installedPlugins: installedData.plugins,
    projectId
  });
  return { commands: runtime.availableCommands || [...BUILTIN_SLASH_COMMANDS] };
}
