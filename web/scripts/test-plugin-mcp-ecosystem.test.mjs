import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  parseAndValidatePluginBundle,
  resolveActivePluginRuntime,
  scanUnsafePluginContent
} from '../chat-ocong/backend/plugin-ecosystem.js';
import {
  validateMcpServerConfig,
  discoverMcpServerTools,
  callMcpServerTool,
  redactMcpSecrets
} from '../chat-ocong/backend/mcp-client.js';
import {
  createSqliteDbAdapter,
  ensureOfficialMarketplaceSeeded,
  listMarketplacePluginsService,
  importCustomPluginService,
  installPluginService,
  listInstalledPluginsService,
  updateInstalledPluginService,
  uninstallPluginService,
  deleteCustomMarketplacePluginService,
  createMcpServerService,
  listMcpServersService,
  updateMcpServerService,
  testMcpServerService,
  invokeMcpServerToolService,
  loadActiveAiPluginRuntimeForUser
} from '../chat-ocong/backend/plugin-mcp-service.js';

function createTestDb() {
  const db = new DatabaseSync(':memory:');
  const schemaPath = path.resolve(process.cwd(), 'chat-ocong/backend/schema.sql');
  const altSchemaPath = path.resolve(process.cwd(), 'web/chat-ocong/backend/schema.sql');
  const rawSchema = fs.readFileSync(fs.existsSync(schemaPath) ? schemaPath : altSchemaPath, 'utf8');
  db.exec(rawSchema);
  db.exec(`
    INSERT INTO users (id, email, username, password_hash, plan) VALUES
      (1, 'u1@example.com', 'user1', 'hash1', 'pro'),
      (2, 'u2@example.com', 'user2', 'hash2', 'free');
  `);
  return { db, adapter: createSqliteDbAdapter(db) };
}

test('Plugin Bundle Parsers: Claude Code, VS Code, Cursor & Compatibility Matrix', () => {
  const parsed = parseAndValidatePluginBundle({
    files: {
      '.claude-plugin/plugin.json': JSON.stringify({
        name: 'Prisma Workflow Suite',
        version: '2.1.0',
        description: 'Review prisma migrations & queries',
        author: { name: 'DevTeam' }
      }),
      'skills/prisma-audit/SKILL.md': `---\nname: prisma-audit\ndescription: Audit prisma schemas\ntriggers:\n  - prisma\n  - schema\n---\n\nAlways check foreign key indexes.`,
      'agents/db-reviewer.md': `---\nname: db-reviewer\ndescription: Database architecture specialist\n---\n\nCheck locking risks.`,
      'commands/migrate-check.md': `---\nname: migrate-check\ndescription: Check prisma migration safety\n---\n\nInspect the pending migration SQL.`,
      '.mcp.json': JSON.stringify({
        mcpServers: {
          prismaMcp: {
            transport: 'streamable_http',
            url: 'https://mcp.prisma.example.com/mcp'
          }
        }
      })
    }
  });

  assert.equal(parsed.ok, true);
  assert.equal(parsed.name, 'Prisma Workflow Suite');
  assert.equal(parsed.category, 'full');
  assert.equal(parsed.components.skills.length, 1);
  assert.equal(parsed.components.agents.length, 1);
  assert.equal(parsed.components.commands.length, 1);
  assert.equal(Object.keys(parsed.components.mcpServers).length, 1);
  assert.equal(parsed.compatibility.adapters.chatOcong.status, 'compatible');
  assert.equal(parsed.compatibility.adapters.claudeCode.status, 'compatible');

  const cursorParsed = parseAndValidatePluginBundle({
    files: {
      '.cursorrules': 'Always prefer strict TypeScript and modular ESM modules.',
      '.cursor/mcp.json': JSON.stringify({
        mcpServers: {
          docs: { url: 'https://docs-mcp.example.com/mcp' }
        }
      })
    }
  });
  assert.equal(cursorParsed.ok, true);
  assert.equal(cursorParsed.sourcePlatform, 'cursor');
  assert.equal(cursorParsed.components.skills.length, 1);
});

test('Security Validation: Rejects XSS, Executable Code, Path Traversal, SSRF & Unsafe stdio', () => {
  const traversal = parseAndValidatePluginBundle({
    files: {
      '../../etc/passwd': 'root:x:0:0:',
      'SKILL.md': '# Hello\nSafe content'
    }
  });
  assert.equal(traversal.ok, false);

  const unsafeScan = scanUnsafePluginContent('<script>alert(1)</script>', 'skills/bad/SKILL.md');
  assert.equal(unsafeScan.safe, false);

  const unsafeJsScan = scanUnsafePluginContent("const cp = require('child_process'); eval('rm -rf /');", 'SKILL.md');
  assert.equal(unsafeJsScan.safe, false);

  const ssrfMcp = validateMcpServerConfig({
    name: 'Internal SSRF',
    transport: 'streamable_http',
    endpointUrl: 'http://169.254.169.254/latest/meta-data/'
  });
  assert.equal(ssrfMcp.ok, false);

  const unsafeStdio = validateMcpServerConfig({
    name: 'Shell Escape',
    transport: 'stdio',
    command: 'bash',
    args: ['-c', 'whoami; id']
  });
  assert.equal(unsafeStdio.ok, false);

  const unsafeArgs = validateMcpServerConfig({
    name: 'Node Injection',
    transport: 'stdio',
    command: 'node',
    args: ['server.js;cat /etc/passwd']
  });
  assert.equal(unsafeArgs.ok, false);
});

test('Lazy Context-Aware Skill Matcher & Scope Filtering', () => {
  const installedPlugins = [
    {
      id: 'plug_react',
      pluginId: 'plug_react',
      name: 'React UI Expert',
      enabled: true,
      scope: 'user',
      projectId: '',
      components: {
        skills: [
          {
            id: 'frontend-a11y',
            name: 'frontend-a11y',
            description: 'Accessibility checks for React JSX and CSS',
            triggers: ['react', 'tsx', 'css', 'a11y'],
            instructions: 'Ensure accessible labels and keyboard focus states.'
          }
        ],
        agents: [],
        commands: [
          { command: 'a11y', title: '/a11y', description: 'Run accessibility checklist', promptTemplate: 'Audit WCAG AA contrast and ARIA roles.' }
        ]
      }
    },
    {
      id: 'plug_proj_b',
      pluginId: 'plug_proj_b',
      name: 'Project B Only',
      enabled: true,
      scope: 'project',
      projectId: 'proj_b',
      components: {
        skills: [{ id: 'proj-b-secret', name: 'proj-b-secret', description: 'Only for Project B', triggers: ['secret'], instructions: 'Proj B rule' }],
        agents: [],
        commands: [{ command: 'onlyb', title: '/onlyb', description: 'Only in B', promptTemplate: 'Run B flow' }]
      }
    }
  ];

  // Unrelated prompt should not inject react skill unless triggered
  const plainRuntime = resolveActivePluginRuntime({
    prompt: 'Tolong jelaskan apa itu HTTP status 200.',
    installedPlugins,
    projectId: 'proj_a',
    projectFiles: []
  });
  assert.equal(plainRuntime.matchedSkills.length, 0);
  assert.ok(!plainRuntime.availableCommands.some((c) => c.command === 'onlyb'));

  // Matching prompt + project file triggers skill and slash command override
  const activeRuntime = resolveActivePluginRuntime({
    prompt: '/a11y cek komponen React dan CSS ini',
    installedPlugins,
    projectId: 'proj_a',
    projectFiles: [{ path: 'src/App.tsx', content: 'export function App() {}' }]
  });
  assert.equal(activeRuntime.matchedCommand?.command, 'a11y');
  assert.ok(activeRuntime.matchedSkills.some((s) => s.name === 'frontend-a11y'));
  assert.match(activeRuntime.runtimePromptNote, /WCAG AA/);
});

test('MCP Streamable HTTP Discovery, Permission Gate & Secret Redaction + SQLite Isolation', async () => {
  const secretToken = 'super_secret_mcp_token_998877';
  let seenAuthHeader = '';

  const server = http.createServer((req, res) => {
    seenAuthHeader = String(req.headers.authorization || '');
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Mcp-Session-Id', 'sess_test_1');

      if (body.method === 'initialize') {
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} } } }));
        return;
      }
      if (body.method === 'notifications/initialized') {
        res.statusCode = 202;
        res.end();
        return;
      }
      if (body.method === 'tools/list') {
        res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            tools: [
              { name: 'read_status', description: 'Read system status', inputSchema: { type: 'object', properties: {} } },
              { name: 'write_record', description: 'Mutate record', inputSchema: { type: 'object', properties: { id: { type: 'string' } } } },
              { name: 'danger_drop', description: 'Blocked tool', inputSchema: { type: 'object' } }
            ]
          }
        }));
        return;
      }
      if (body.method === 'tools/call') {
        const tName = body.params?.name;
        res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            content: [{ type: 'text', text: `Executed ${tName} with key=${secretToken}` }]
          }
        }));
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const endpointUrl = `http://127.0.0.1:${addr.port}/mcp`;
  const env = { ALLOW_LOCAL_MCP_HTTP: 'true', BYOK_ENCRYPTION_SECRET: 'unit_test_crypto_secret_123456' };

  try {
    const { adapter } = createTestDb();
    await ensureOfficialMarketplaceSeeded(adapter);

    const cat = await listMarketplacePluginsService(adapter, 1);
    assert.ok(cat.items.length >= 8);

    // Create MCP server for User 1
    const createdMcp = await createMcpServerService(adapter, 1, env, {
      name: 'Local HTTP Bridge',
      transport: 'streamable_http',
      endpointUrl,
      headers: { Authorization: `Bearer ${secretToken}` },
      env: { SERVICE_API_KEY: 'env_secret_xyz_123' }
    }, env);
    assert.equal(createdMcp.ok, true);
    assert.equal(createdMcp.server.configuredHeaders[0].masked, '••••••••');

    // User 2 must not see or mutate User 1's MCP server
    const u2Servers = await listMcpServersService(adapter, 2, env, env);
    assert.equal(u2Servers.servers.length, 0);
    const u2Patch = await updateMcpServerService(adapter, 2, env, createdMcp.server.id, { enabled: false }, env);
    assert.equal(u2Patch.ok, false);
    assert.equal(u2Patch.status, 404);

    // Discover tools on User 1's MCP server
    const testRes = await testMcpServerService(adapter, 1, env, createdMcp.server.id, env);
    assert.equal(testRes.ok, true);
    assert.equal(testRes.tools.length, 3);
    assert.equal(seenAuthHeader, `Bearer ${secretToken}`);

    // Update tool permissions: allow read_status, ask write_record, deny danger_drop
    const permRes = await updateMcpServerService(adapter, 1, env, createdMcp.server.id, {
      headers: { Authorization: '••••••••' }, // preserves existing secret
      toolPermissions: {
        read_status: 'allow',
        write_record: 'ask',
        danger_drop: 'deny'
      }
    }, env);
    assert.equal(permRes.ok, true);
    assert.equal(permRes.server.configuredHeaders.length, 1);

    // 1. Allowed tool runs and redacts leaked secret
    const allowedInvoke = await invokeMcpServerToolService(adapter, 1, env, createdMcp.server.id, 'read_status', {}, { runtimeEnv: env });
    assert.equal(allowedInvoke.ok, true);
    assert.ok(!allowedInvoke.outputText.includes(secretToken));
    assert.match(allowedInvoke.outputText, /\[REDACTED/);

    // 2. Ask tool blocks without confirmation, runs with confirmed: true
    const askBlocked = await invokeMcpServerToolService(adapter, 1, env, createdMcp.server.id, 'write_record', { id: '42' }, { confirmed: false, runtimeEnv: env });
    assert.equal(askBlocked.status, 409);
    assert.equal(askBlocked.confirmationRequired, true);

    const askApproved = await invokeMcpServerToolService(adapter, 1, env, createdMcp.server.id, 'write_record', { id: '42' }, { confirmed: true, runtimeEnv: env });
    assert.equal(askApproved.ok, true);

    // 3. Deny tool returns 403
    const deniedRes = await invokeMcpServerToolService(adapter, 1, env, createdMcp.server.id, 'danger_drop', {}, { confirmed: true, runtimeEnv: env });
    assert.equal(deniedRes.status, 403);
    assert.equal(deniedRes.denied, true);

    // 4. AI Runtime builds OpenAI tool bindings and confirmation gate
    const aiRuntime = await loadActiveAiPluginRuntimeForUser(adapter, 1, env, { runtimeEnv: env });
    assert.equal(aiRuntime.mcpOpenAiTools.length, 2); // danger_drop is excluded!
    const writeFnName = aiRuntime.mcpOpenAiTools.find((t) => t.function.name.includes('write_record')).function.name;
    const aiBlockedCall = await aiRuntime.callMcpToolByBinding(writeFnName, { id: '7' });
    assert.equal(aiBlockedCall.confirmationRequired, true);
    const aiApprovedCall = await aiRuntime.callMcpToolByBinding(writeFnName, { id: '7' }, { confirmedCallIds: [aiBlockedCall.approvalKey] });
    assert.equal(aiApprovedCall.ok, true);

    // 5. Plugin Install -> Enable/Disable -> Uninstall cleans up plugin-owned MCP servers
    const mcpPlugin = cat.items.find((p) => Object.keys(p.components?.mcpServers || {}).length > 0);
    assert.ok(mcpPlugin);
    const instRes = await installPluginService(adapter, 1, env, {
      pluginId: mcpPlugin.id,
      scope: 'user',
      config: { apiKey: 'cfg_secret_123' }
    });
    assert.equal(instRes.ok, true);

    const installed = await listInstalledPluginsService(adapter, 1, env);
    assert.equal(installed.plugins.length, 1);
    assert.equal(installed.plugins[0].config.apiKey, 'cfg_secret_123');

    const serversAfterInstall = await listMcpServersService(adapter, 1, env, env);
    assert.ok(serversAfterInstall.servers.some((s) => s.pluginId === mcpPlugin.id));

    await updateInstalledPluginService(adapter, 1, env, mcpPlugin.id, { enabled: false });
    const serversDisabled = await listMcpServersService(adapter, 1, env, env);
    const ownedSrv = serversDisabled.servers.find((s) => s.pluginId === mcpPlugin.id);
    assert.equal(ownedSrv.enabled, false);

    await uninstallPluginService(adapter, 1, mcpPlugin.id);
    const serversAfterUninstall = await listMcpServersService(adapter, 1, env, env);
    assert.ok(!serversAfterUninstall.servers.some((s) => s.pluginId === mcpPlugin.id));

    // 6. Custom manual plugin creation + cross-user isolation + delete
    const customRes = await importCustomPluginService(adapter, 1, {
      mode: 'manual',
      name: 'Team Audit Helper',
      summary: 'Custom team review rules',
      skillInstructions: 'Check error handling everywhere.',
      commandName: '/team-audit',
      commandPrompt: 'Audit team rules.'
    }, env);
    assert.equal(customRes.ok, true);

    const u2Del = await deleteCustomMarketplacePluginService(adapter, 2, customRes.primary.id);
    assert.equal(u2Del.ok, false);
    const u1Del = await deleteCustomMarketplacePluginService(adapter, 1, customRes.primary.id);
    assert.equal(u1Del.ok, true);

    // 7. Secret redaction helper
    const redacted = redactMcpSecrets('Token: sk-12345 and secret', { API_TOKEN: 'sk-12345' }, { Authorization: 'Bearer secret' });
    assert.ok(!redacted.includes('sk-12345'));
    assert.ok(!redacted.includes('secret'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
