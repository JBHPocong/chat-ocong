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
  getMcpRuntimeCapabilities,
  validateMcpServerConfig,
  maskMcpServerForClient,
  discoverMcpServerTools,
  callMcpServerTool,
  redactMcpSecrets,
  normalizeMcpPermissionMode,
  buildMcpOpenAiToolDefinitions
} from './mcp-client.js';

export function createSqliteDbAdapter(db) {
  return {
    all: async (sql, params = []) => db.prepare(sql).all(...params),
    first: async (sql, params = []) => db.prepare(sql).get(...params) || null,
    run: async (sql, params = []) => db.prepare(sql).run(...params)
  };
}

export function createD1DbAdapter(d1) {
  return {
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
 */
export async function installPluginService(dbAdapter, userId, cryptoEnv, {
  pluginId,
  scope = 'user',
  projectId = '',
  grantedPermissions = [],
  config = {}
} = {}) {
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
  for (const [srvKey, srvDef] of Object.entries(mcpDefs)) {
    const validated = validateMcpServerConfig({
      name: srvDef.name || `${itemRow.name} (${srvKey})`,
      transport: srvDef.transport || (srvDef.url ? 'streamable_http' : 'stdio'),
      endpointUrl: srvDef.url || '',
      command: srvDef.command || '',
      args: srvDef.args || [],
      headers: srvDef.headers || {},
      env: srvDef.env || {}
    });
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
         SET transport = ?, endpoint_url = ?, command = ?, args_json = ?, enabled = 1, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND user_id = ?`,
        [cfg.transport, cfg.endpointUrl, cfg.command, JSON.stringify(cfg.args), existingSrv.id, userId]
      );
    } else {
      await dbAdapter.run(
        `INSERT INTO user_mcp_servers (
           id, user_id, plugin_id, name, transport, endpoint_url, command, args_json,
           headers_enc, env_enc, enabled, status, status_message
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'disconnected', ?)`,
        [
          genId('mcp'),
          userId,
          pluginId,
          cfg.name,
          cfg.transport,
          cfg.endpointUrl,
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
  // Clean up MCP servers provisioned by this plugin
  await dbAdapter.run(`DELETE FROM user_mcp_servers WHERE user_id = ? AND plugin_id = ?`, [userId, pluginId]);
  // If user created a private custom marketplace item for themselves, keep only if they explicitly want or let them delete custom item separately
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
  await dbAdapter.run(`DELETE FROM user_mcp_servers WHERE user_id = ? AND plugin_id = ?`, [userId, pluginId]);
  await dbAdapter.run(`DELETE FROM plugin_marketplace_items WHERE id = ? AND owner_user_id = ?`, [pluginId, userId]);
  return { ok: true, status: 200 };
}

export async function listMcpServersService(dbAdapter, userId, cryptoEnv, runtimeEnv = {}) {
  const rows = await dbAdapter.all(
    `SELECT * FROM user_mcp_servers WHERE user_id = ? ORDER BY created_at DESC`,
    [userId]
  );
  const servers = [];
  for (const row of rows) {
    const headersObj = await decryptJsonForUser(row.headers_enc, userId, cryptoEnv);
    const envObj = await decryptJsonForUser(row.env_enc, userId, cryptoEnv);
    servers.push(maskMcpServerForClient(row, headersObj, envObj));
  }
  return {
    capabilities: getMcpRuntimeCapabilities(runtimeEnv),
    servers
  };
}

export async function createMcpServerService(dbAdapter, userId, cryptoEnv, body = {}, runtimeEnv = {}) {
  const validated = validateMcpServerConfig(body, runtimeEnv);
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }
  const cfg = validated.config;
  const newId = genId('mcp');
  const headersEnc = await encryptJsonForUser(cfg.headers, userId, cryptoEnv);
  const envEnc = await encryptJsonForUser(cfg.env, userId, cryptoEnv);

  const caps = getMcpRuntimeCapabilities(runtimeEnv);
  const initialStatus = (cfg.transport === 'stdio' && !caps.stdioSupported) ? 'unsupported' : 'disconnected';
  const initialMsg = (cfg.transport === 'stdio' && !caps.stdioSupported) ? caps.stdioNotice : 'Siap diuji.';

  await dbAdapter.run(
    `INSERT INTO user_mcp_servers (
       id, user_id, plugin_id, name, transport, endpoint_url, command, args_json,
       headers_enc, env_enc, enabled, status, status_message
     ) VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    [
      newId,
      userId,
      cfg.name,
      cfg.transport,
      cfg.endpointUrl,
      cfg.command,
      JSON.stringify(cfg.args),
      headersEnc,
      envEnc,
      initialStatus,
      initialMsg
    ]
  );

  const row = await dbAdapter.first(`SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`, [newId, userId]);
  return {
    ok: true,
    status: 201,
    server: maskMcpServerForClient(row, cfg.headers, cfg.env)
  };
}

export async function updateMcpServerService(dbAdapter, userId, cryptoEnv, serverId, patch = {}, runtimeEnv = {}) {
  const existing = await dbAdapter.first(
    `SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`,
    [serverId, userId]
  );
  if (!existing) {
    return { ok: false, status: 404, error: 'MCP server tidak ditemukan.' };
  }

  const existingHeaders = await decryptJsonForUser(existing.headers_enc, userId, cryptoEnv);
  const existingEnv = await decryptJsonForUser(existing.env_enc, userId, cryptoEnv);
  let headersObj = { ...existingHeaders };
  let envObj = { ...existingEnv };

  if (patch.headers && typeof patch.headers === 'object' && !Array.isArray(patch.headers)) {
    const mergedHeaders = {};
    for (const [k, v] of Object.entries(patch.headers)) {
      const cleanK = String(k || '').trim();
      const valStr = String(v ?? '');
      if (!cleanK) continue;
      if (valStr === '••••••••' || valStr === '__KEEP__') {
        if (existingHeaders[cleanK] !== undefined) mergedHeaders[cleanK] = existingHeaders[cleanK];
      } else if (valStr.trim()) {
        mergedHeaders[cleanK] = valStr.trim();
      }
    }
    headersObj = mergedHeaders;
  }
  if (patch.env && typeof patch.env === 'object' && !Array.isArray(patch.env)) {
    const mergedEnv = {};
    for (const [k, v] of Object.entries(patch.env)) {
      const cleanK = String(k || '').trim();
      const valStr = String(v ?? '');
      if (!cleanK) continue;
      if (valStr === '••••••••' || valStr === '__KEEP__') {
        if (existingEnv[cleanK] !== undefined) mergedEnv[cleanK] = existingEnv[cleanK];
      } else if (valStr.trim()) {
        mergedEnv[cleanK] = valStr.trim();
      }
    }
    envObj = mergedEnv;
  }

  const nextName = patch.name !== undefined ? String(patch.name).trim() : existing.name;
  const nextTransport = patch.transport !== undefined ? String(patch.transport).trim() : existing.transport;
  const nextUrl = patch.endpointUrl !== undefined ? String(patch.endpointUrl).trim() : existing.endpoint_url;
  const nextCmd = patch.command !== undefined ? String(patch.command).trim() : existing.command;
  const nextArgs = patch.args !== undefined ? patch.args : safeParseJson(existing.args_json, []);

  if (patch.name !== undefined || patch.transport !== undefined || patch.endpointUrl !== undefined || patch.command !== undefined || patch.args !== undefined) {
    const validated = validateMcpServerConfig({
      name: nextName,
      transport: nextTransport,
      endpointUrl: nextUrl,
      command: nextCmd,
      args: nextArgs,
      headers: headersObj,
      env: envObj
    }, runtimeEnv);
    if (!validated.ok) {
      return { ok: false, status: 400, error: validated.error };
    }
  }

  const nextEnabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled;
  const nextPerms = safeParseJson(existing.tool_permissions_json, {});
  if (patch.toolPermissions && typeof patch.toolPermissions === 'object') {
    for (const [tName, tMode] of Object.entries(patch.toolPermissions)) {
      nextPerms[String(tName)] = normalizeMcpPermissionMode(tMode, tName);
    }
  }

  const headersEnc = await encryptJsonForUser(headersObj, userId, cryptoEnv);
  const envEnc = await encryptJsonForUser(envObj, userId, cryptoEnv);

  await dbAdapter.run(
    `UPDATE user_mcp_servers
     SET name = ?, transport = ?, endpoint_url = ?, command = ?, args_json = ?,
         headers_enc = ?, env_enc = ?, enabled = ?, tool_permissions_json = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
    [
      nextName,
      nextTransport === 'stdio' ? 'stdio' : 'streamable_http',
      nextTransport === 'stdio' ? '' : nextUrl,
      nextTransport === 'stdio' ? nextCmd : '',
      JSON.stringify(Array.isArray(nextArgs) ? nextArgs : []),
      headersEnc,
      envEnc,
      nextEnabled,
      JSON.stringify(nextPerms),
      serverId,
      userId
    ]
  );

  const updated = await dbAdapter.first(`SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`, [serverId, userId]);
  return { ok: true, status: 200, server: maskMcpServerForClient(updated, headersObj, envObj) };
}

export async function deleteMcpServerService(dbAdapter, userId, serverId) {
  const existing = await dbAdapter.first(
    `SELECT id FROM user_mcp_servers WHERE id = ? AND user_id = ?`,
    [serverId, userId]
  );
  if (!existing) {
    return { ok: false, status: 404, error: 'MCP server tidak ditemukan.' };
  }
  await dbAdapter.run(`DELETE FROM user_mcp_servers WHERE id = ? AND user_id = ?`, [serverId, userId]);
  return { ok: true, status: 200 };
}

export async function testMcpServerService(dbAdapter, userId, cryptoEnv, serverId, runtimeEnv = {}) {
  const row = await dbAdapter.first(
    `SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`,
    [serverId, userId]
  );
  if (!row) {
    return { ok: false, status: 404, error: 'MCP server tidak ditemukan.' };
  }
  const headersObj = await decryptJsonForUser(row.headers_enc, userId, cryptoEnv);
  const envObj = await decryptJsonForUser(row.env_enc, userId, cryptoEnv);

  const discovery = await discoverMcpServerTools(
    {
      id: row.id,
      name: row.name,
      transport: row.transport,
      endpointUrl: row.endpoint_url,
      command: row.command,
      args: safeParseJson(row.args_json, [])
    },
    { headers: headersObj, envVars: envObj, env: runtimeEnv }
  );

  const existingPerms = safeParseJson(row.tool_permissions_json, {});
  if (discovery.ok) {
    for (const t of discovery.tools) {
      if (!existingPerms[t.name]) {
        existingPerms[t.name] = t.sensitive ? 'ask' : 'ask';
      }
    }
  }

  await dbAdapter.run(
    `UPDATE user_mcp_servers
     SET status = ?, status_message = ?, last_checked_at = CURRENT_TIMESTAMP,
         discovered_tools_json = COALESCE(?, discovered_tools_json),
         tool_permissions_json = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
    [
      discovery.status,
      discovery.error || `Terhubung (${discovery.tools.length} tool ditemukan).`,
      discovery.ok ? JSON.stringify(discovery.tools) : null,
      JSON.stringify(existingPerms),
      serverId,
      userId
    ]
  );

  const updated = await dbAdapter.first(`SELECT * FROM user_mcp_servers WHERE id = ? AND user_id = ?`, [serverId, userId]);
  return {
    ok: discovery.ok,
    status: discovery.ok ? 200 : (discovery.unsupported ? 400 : 502),
    error: discovery.error || '',
    tools: discovery.tools || [],
    server: maskMcpServerForClient(updated, headersObj, envObj)
  };
}

export async function invokeMcpServerToolService(dbAdapter, userId, cryptoEnv, serverId, toolName, args = {}, { confirmed = false, runtimeEnv = {} } = {}) {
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
  const headersObj = await decryptJsonForUser(row.headers_enc, userId, cryptoEnv);
  const envObj = await decryptJsonForUser(row.env_enc, userId, cryptoEnv);
  const discoveredTools = safeParseJson(row.discovered_tools_json, []);
  const toolPermissions = safeParseJson(row.tool_permissions_json, {});

  const callRes = await callMcpServerTool(
    {
      id: row.id,
      name: row.name,
      transport: row.transport,
      endpointUrl: row.endpoint_url,
      command: row.command,
      args: safeParseJson(row.args_json, [])
    },
    toolName,
    args,
    {
      headers: headersObj,
      envVars: envObj,
      env: runtimeEnv,
      toolPermissions,
      discoveredTools,
      confirmed
    }
  );

  if (callRes.confirmationRequired) {
    return { ok: false, status: 409, confirmationRequired: true, ...callRes };
  }
  if (callRes.denied) {
    return { ok: false, status: 403, ...callRes };
  }
  const rawOutput = callRes.result ? (typeof callRes.result === 'string' ? callRes.result : JSON.stringify(callRes.result)) : '';
  const outputText = redactMcpSecrets(rawOutput, headersObj, envObj);
  return {
    ok: callRes.ok,
    status: callRes.ok ? 200 : 502,
    ...callRes,
    outputText
  };
}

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
  const installedData = await listInstalledPluginsService(dbAdapter, userId, cryptoEnv).catch(() => ({ plugins: [] }));
  const mcpRows = await dbAdapter.all(
    `SELECT * FROM user_mcp_servers WHERE user_id = ? AND enabled = 1`,
    [userId]
  ).catch(() => []);

  const enabledMcpServers = [];
  for (const row of mcpRows) {
    const discoveredTools = safeParseJson(row.discovered_tools_json, []);
    const toolPermissions = safeParseJson(row.tool_permissions_json, {});
    const headers = await decryptJsonForUser(row.headers_enc, userId, cryptoEnv);
    const envVars = await decryptJsonForUser(row.env_enc, userId, cryptoEnv);
    enabledMcpServers.push({
      id: row.id,
      name: row.name,
      transport: row.transport,
      endpointUrl: row.endpoint_url,
      command: row.command,
      args: safeParseJson(row.args_json, []),
      enabled: true,
      discoveredTools,
      toolPermissions,
      headers,
      envVars
    });
  }

  const runtime = resolveActivePluginRuntime({
    prompt,
    installedPlugins: installedData.plugins,
    projectFiles,
    projectId,
    mcpServers: enabledMcpServers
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
      let parsedArgs = {};
      if (typeof argsInput === 'string') {
        parsedArgs = safeParseJson(argsInput, {});
      } else if (argsInput && typeof argsInput === 'object') {
        parsedArgs = argsInput;
      }
      const approvalKey = `${binding.serverId}:${binding.toolName}`;
      const isConfirmed = Array.isArray(confirmedCallIds) && confirmedCallIds.includes(approvalKey);
      const res = await callMcpServerTool(binding.server, binding.toolName, parsedArgs, {
        headers: binding.server.headers,
        envVars: binding.server.envVars,
        env: runtimeEnv,
        toolPermissions: binding.server.toolPermissions,
        discoveredTools: binding.server.discoveredTools,
        confirmed: isConfirmed
      });
      const rawOutput = res.result ? (typeof res.result === 'string' ? res.result : JSON.stringify(res.result)) : '';
      const outputText = redactMcpSecrets(rawOutput, binding.server.headers, binding.server.envVars);
      return {
        ...res,
        outputText,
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
