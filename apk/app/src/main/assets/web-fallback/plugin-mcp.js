// Chat Ocong Plugin Marketplace & MCP Ecosystem Module
(function () {
  'use strict';

  const eco = {
    activeView: '', // '' | 'plugins' | 'mcp'
    activePluginTab: 'marketplace',
    categoryFilter: 'all',
    searchQuery: '',
    installedScopeFilter: 'all',
    marketplaceItems: [],
    installedPlugins: [],
    projectsList: [],
    mcpServers: [],
    mcpCapabilities: null,
    selectedPluginDetail: null,
    slashCommands: [],
    activeToolTest: null, // { serverId, serverName, tool }
    uploadedFilesBuffer: {},
    eventsBound: false
  };

  function $(id) {
    return document.getElementById(id);
  }

  function bridge() {
    return window.ChatOcongBridge || null;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatPlatformLabel(platform) {
    const p = String(platform || '').trim().toLowerCase();
    if (p === 'claude-code') return 'Claude Code';
    if (p === 'vscode') return 'VS Code';
    if (p === 'cursor') return 'Cursor';
    if (p === 'chat-ocong') return 'Chat Ocong';
    return platform || 'Universal';
  }

  function formatCategoryLabel(cat) {
    const c = String(cat || '').trim().toLowerCase();
    if (c === 'skills') return 'Skill';
    if (c === 'agents') return 'Agent';
    if (c === 'commands') return 'Command';
    if (c === 'mcp') return 'MCP';
    if (c === 'full') return 'Full Bundle';
    return c || 'Plugin';
  }

  function formatPermissionLabel(perm) {
    const map = {
      read_context: 'Baca konteks obrolan & prompt saat skill aktif',
      read_project_files: 'Baca daftar & file proyek Workspace aktif',
      slash_command: 'Daftarkan slash command (/) di Chat & Agent',
      mcp_remote: 'Hubungkan server MCP eksternal (Streamable HTTP)',
      mcp_local_stdio: 'Jalankan proses MCP stdio lokal (Node.js Linux)',
      env_secrets: 'Simpan kredensial / token terenkripsi (AES-256-GCM)'
    };
    return map[perm] || String(perm || '');
  }

  function summarizeComponents(components) {
    const c = components && typeof components === 'object' ? components : {};
    const parts = [];
    if (Array.isArray(c.skills) && c.skills.length) parts.push(`${c.skills.length} Skill`);
    if (Array.isArray(c.agents) && c.agents.length) parts.push(`${c.agents.length} Agent`);
    if (Array.isArray(c.commands) && c.commands.length) parts.push(`${c.commands.length} Command`);
    const mcpCount = c.mcpServers && typeof c.mcpServers === 'object' ? Object.keys(c.mcpServers).length : 0;
    if (mcpCount > 0) parts.push(`${mcpCount} MCP`);
    return parts.join(' · ') || 'Konfigurasi Plugin';
  }

  function setActiveSidebarNav(featureName) {
    document.querySelectorAll('.nav-item[data-feature]').forEach((btn) => {
      const feat = btn.getAttribute('data-feature');
      btn.classList.toggle('active', Boolean(featureName) && feat === featureName);
    });
  }

  function closeEcosystemViews({ restoreChat = false } = {}) {
    eco.activeView = '';
    $('plugin-marketplace-shell')?.classList.add('hidden');
    $('mcp-console-shell')?.classList.add('hidden');
    setActiveSidebarNav('');
    if (restoreChat) {
      const wsShell = $('workspace-shell');
      const mainChat = document.querySelector('main.main-chat');
      if (wsShell) wsShell.classList.add('hidden');
      if (mainChat) mainChat.classList.remove('hidden');
    }
  }

  async function openPluginsView(tab = '') {
    const b = bridge();
    if (!b?.getUser?.()) return;
    bindEvents();
    eco.activeView = 'plugins';
    $('workspace-shell')?.classList.add('hidden');
    document.querySelector('main.main-chat')?.classList.add('hidden');
    $('mcp-console-shell')?.classList.add('hidden');
    $('plugin-marketplace-shell')?.classList.remove('hidden');
    setActiveSidebarNav('plugin');

    if (tab && ['marketplace', 'installed', 'custom'].includes(tab)) {
      switchPluginTab(tab);
    } else {
      switchPluginTab(eco.activePluginTab || 'marketplace');
    }
    await Promise.allSettled([
      loadMarketplace(),
      loadInstalledPlugins(),
      loadUserProjects()
    ]);
  }

  async function openMcpView() {
    const b = bridge();
    if (!b?.getUser?.()) return;
    bindEvents();
    eco.activeView = 'mcp';
    $('workspace-shell')?.classList.add('hidden');
    document.querySelector('main.main-chat')?.classList.add('hidden');
    $('plugin-marketplace-shell')?.classList.add('hidden');
    $('mcp-console-shell')?.classList.remove('hidden');
    setActiveSidebarNav('jelajahi');

    await loadMcpServers();
  }

  function switchPluginTab(tabName) {
    eco.activePluginTab = tabName;
    document.querySelectorAll('.eco-tab[data-eco-tab]').forEach((btn) => {
      const active = btn.getAttribute('data-eco-tab') === tabName;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    $('eco-panel-marketplace')?.classList.toggle('hidden', tabName !== 'marketplace');
    $('eco-panel-installed')?.classList.toggle('hidden', tabName !== 'installed');
    $('eco-panel-custom')?.classList.toggle('hidden', tabName !== 'custom');

    if (tabName === 'installed') renderInstalledList();
    if (tabName === 'custom') renderMyCustomList();
  }

  async function loadUserProjects() {
    try {
      const data = await bridge().apiFetch('/api/projects');
      eco.projectsList = Array.isArray(data?.projects) ? data.projects : [];
    } catch {
      eco.projectsList = [];
    }
  }

  async function loadMarketplace() {
    const grid = $('eco-plugin-grid');
    if (grid && eco.marketplaceItems.length === 0) {
      grid.innerHTML = '<div class="eco-empty">Memuat katalog plugin...</div>';
    }
    try {
      const params = new URLSearchParams();
      if (eco.categoryFilter && eco.categoryFilter !== 'all') params.set('category', eco.categoryFilter);
      if (eco.searchQuery) params.set('search', eco.searchQuery);
      const q = params.toString();
      const data = await bridge().apiFetch(`/api/plugins/marketplace${q ? `?${q}` : ''}`);
      eco.marketplaceItems = Array.isArray(data?.items) ? data.items : [];
      renderMarketplaceGrid();
      renderMyCustomList();
    } catch (err) {
      if (grid) {
        grid.innerHTML = `<div class="eco-empty">${escapeHtml(err.message || 'Gagal memuat marketplace plugin.')}</div>`;
      }
    }
  }

  async function loadInstalledPlugins() {
    try {
      const data = await bridge().apiFetch('/api/plugins/installed');
      eco.installedPlugins = Array.isArray(data?.plugins) ? data.plugins : [];
      const countEl = $('eco-installed-count');
      if (countEl) countEl.textContent = String(eco.installedPlugins.length);
      renderInstalledList();
      await refreshSlashCommands();
    } catch {
      eco.installedPlugins = [];
    }
  }

  function renderMarketplaceGrid() {
    const grid = $('eco-plugin-grid');
    if (!grid) return;
    grid.innerHTML = '';

    if (!eco.marketplaceItems.length) {
      grid.innerHTML = '<div class="eco-empty">Tidak ada plugin yang cocok dengan pencarian atau kategori saat ini.</div>';
      return;
    }

    eco.marketplaceItems.forEach((item) => {
      const card = document.createElement('article');
      card.className = 'eco-card';
      card.setAttribute('data-plugin-id', item.id);

      const header = document.createElement('div');
      header.className = 'eco-card-head';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'eco-card-title-wrap';
      const title = document.createElement('h3');
      title.className = 'eco-card-title';
      title.textContent = item.name;
      const meta = document.createElement('div');
      meta.className = 'eco-card-meta';
      meta.textContent = `${item.author || 'Komunitas'} · v${item.version || '1.0.0'} · ${formatPlatformLabel(item.sourcePlatform)} · ${formatCategoryLabel(item.category)}`;
      titleWrap.append(title, meta);
      header.appendChild(titleWrap);

      if (item.hasUpdate) {
        const updBadge = document.createElement('span');
        updBadge.className = 'eco-status-badge is-update';
        updBadge.textContent = `Update v${item.latestVersion}`;
        header.appendChild(updBadge);
      } else if (item.installed) {
        const instBadge = document.createElement('span');
        instBadge.className = `eco-status-badge ${item.enabled ? 'is-ok' : 'is-muted'}`;
        instBadge.textContent = item.enabled ? 'Aktif' : 'Nonaktif';
        header.appendChild(instBadge);
      }

      const summary = document.createElement('p');
      summary.className = 'eco-card-summary';
      summary.textContent = item.summary || 'Ekstensi kompatibel Chat Ocong.';

      const componentsLine = document.createElement('div');
      componentsLine.className = 'eco-card-components';
      componentsLine.textContent = summarizeComponents(item.components);

      const actions = document.createElement('div');
      actions.className = 'eco-card-actions';

      const detailBtn = document.createElement('button');
      detailBtn.type = 'button';
      detailBtn.className = 'btn-secondary small';
      detailBtn.textContent = 'Detail';
      detailBtn.setAttribute('aria-label', `Detail Plugin ${item.name}`);
      detailBtn.addEventListener('click', () => openPluginDetailModal(item.id));
      actions.appendChild(detailBtn);

      if (item.installed) {
        if (item.hasUpdate) {
          const updBtn = document.createElement('button');
          updBtn.type = 'button';
          updBtn.className = 'btn-primary small';
          updBtn.textContent = 'Update';
          updBtn.setAttribute('aria-label', `Update ${item.name}`);
          updBtn.addEventListener('click', () => applyPluginUpdate(item.id, item.name));
          actions.appendChild(updBtn);
        } else {
          const cfgBtn = document.createElement('button');
          cfgBtn.type = 'button';
          cfgBtn.className = 'btn-secondary small';
          cfgBtn.textContent = 'Kelola';
          cfgBtn.setAttribute('aria-label', `Kelola ${item.name}`);
          cfgBtn.addEventListener('click', () => openPluginDetailModal(item.id));
          actions.appendChild(cfgBtn);
        }
      } else {
        const instBtn = document.createElement('button');
        instBtn.type = 'button';
        instBtn.className = 'btn-primary small';
        instBtn.textContent = 'Pasang';
        instBtn.setAttribute('aria-label', `Pasang ${item.name}`);
        instBtn.addEventListener('click', () => openPluginDetailModal(item.id));
        actions.appendChild(instBtn);
      }

      card.append(header, summary, componentsLine, actions);
      grid.appendChild(card);
    });
  }

  function renderInstalledList() {
    const listEl = $('eco-installed-list');
    const summaryEl = $('eco-installed-summary');
    if (!listEl) return;

    const filtered = eco.installedPlugins.filter((p) => {
      if (eco.installedScopeFilter === 'all') return true;
      return (p.scope || 'user') === eco.installedScopeFilter;
    });

    if (summaryEl) {
      const enabledCount = eco.installedPlugins.filter((p) => p.enabled).length;
      summaryEl.textContent = `${eco.installedPlugins.length} terpasang · ${enabledCount} aktif`;
    }

    listEl.innerHTML = '';
    if (!filtered.length) {
      listEl.innerHTML = '<div class="eco-empty">Belum ada plugin terpasang di scope ini. Buka tab Marketplace untuk memasang ekstensi.</div>';
      return;
    }

    filtered.forEach((p) => {
      const row = document.createElement('article');
      row.className = 'eco-installed-row';

      const info = document.createElement('div');
      info.className = 'eco-installed-info';

      const titleRow = document.createElement('div');
      titleRow.className = 'eco-installed-title-row';
      const title = document.createElement('h3');
      title.textContent = p.name;
      const meta = document.createElement('span');
      meta.className = 'eco-card-meta';
      meta.textContent = `v${p.installedVersion || p.version} · ${p.scope === 'project' ? 'Project' : 'User Global'} · ${summarizeComponents(p.components)}`;
      titleRow.append(title, meta);

      const desc = document.createElement('p');
      desc.className = 'eco-card-summary';
      desc.textContent = p.summary || '';

      info.append(titleRow, desc);

      const controls = document.createElement('div');
      controls.className = 'eco-installed-controls';

      const switchLabel = document.createElement('label');
      switchLabel.className = 'switch';
      switchLabel.setAttribute('aria-label', `Aktifkan atau nonaktifkan ${p.name}`);
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = Boolean(p.enabled);
      checkbox.addEventListener('change', () => toggleInstalledPlugin(p.pluginId || p.id, checkbox.checked));
      const slider = document.createElement('span');
      slider.className = 'slider';
      switchLabel.append(checkbox, slider);

      if (p.hasUpdate) {
        const updBtn = document.createElement('button');
        updBtn.type = 'button';
        updBtn.className = 'btn-primary small';
        updBtn.textContent = `Update v${p.latestVersion}`;
        updBtn.addEventListener('click', () => applyPluginUpdate(p.pluginId || p.id, p.name));
        controls.appendChild(updBtn);
      }

      const detailBtn = document.createElement('button');
      detailBtn.type = 'button';
      detailBtn.className = 'btn-secondary small';
      detailBtn.textContent = 'Konfigurasi';
      detailBtn.setAttribute('aria-label', `Konfigurasi ${p.name}`);
      detailBtn.addEventListener('click', () => openPluginDetailModal(p.pluginId || p.id));

      const uninstallBtn = document.createElement('button');
      uninstallBtn.type = 'button';
      uninstallBtn.className = 'btn-danger small';
      uninstallBtn.textContent = 'Hapus';
      uninstallBtn.setAttribute('aria-label', `Hapus instalasi ${p.name}`);
      uninstallBtn.addEventListener('click', () => confirmUninstallPlugin(p.pluginId || p.id, p.name));

      controls.append(switchLabel, detailBtn, uninstallBtn);
      row.append(info, controls);
      listEl.appendChild(row);
    });
  }

  function renderMyCustomList() {
    const host = $('eco-my-custom-list');
    if (!host) return;
    const customItems = eco.marketplaceItems.filter((i) => i.isOwner);
    host.innerHTML = '';
    if (!customItems.length) {
      host.innerHTML = '<div class="eco-empty">Belum ada plugin custom yang Anda impor atau buat.</div>';
      return;
    }

    customItems.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'eco-installed-row';

      const info = document.createElement('div');
      info.className = 'eco-installed-info';
      const title = document.createElement('h4');
      title.textContent = item.name;
      const meta = document.createElement('div');
      meta.className = 'eco-card-meta';
      meta.textContent = `v${item.version} · ${item.sourceType} · ${formatPlatformLabel(item.sourcePlatform)} · ${summarizeComponents(item.components)}`;
      info.append(title, meta);

      const actions = document.createElement('div');
      actions.className = 'eco-installed-controls';
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'btn-secondary small';
      openBtn.textContent = item.installed ? 'Kelola' : 'Pasang';
      openBtn.addEventListener('click', () => openPluginDetailModal(item.id));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-danger small';
      delBtn.textContent = 'Hapus Custom';
      delBtn.addEventListener('click', () => {
        bridge().showConfirm(
          `Hapus Plugin Custom "${item.name}"?`,
          'Plugin ini dan server MCP bawaannya akan dihapus permanen dari katalog pribadi Anda.',
          async () => {
            try {
              await bridge().apiFetch(`/api/plugins/custom/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
              bridge().showToast('Plugin custom berhasil dihapus.', 'success');
              await Promise.all([loadMarketplace(), loadInstalledPlugins(), loadMcpServersIfActive()]);
            } catch (err) {
              bridge().showToast(err.message || 'Gagal menghapus plugin custom.', 'error');
            }
          }
        );
      });

      actions.append(openBtn, delBtn);
      row.append(info, actions);
      host.appendChild(row);
    });
  }

  async function openPluginDetailModal(pluginId) {
    try {
      const data = await bridge().apiFetch(`/api/plugins/marketplace/${encodeURIComponent(pluginId)}`);
      const plugin = data?.plugin;
      if (!plugin) {
        bridge().showToast('Detail plugin tidak ditemukan.', 'error');
        return;
      }
      eco.selectedPluginDetail = plugin;
      const installedMatch = eco.installedPlugins.find((p) => (p.pluginId || p.id) === plugin.id);

      $('plugin-detail-title').textContent = plugin.name;
      $('plugin-detail-subtitle').textContent = `${plugin.author || 'Komunitas'} · v${plugin.version} · ${formatPlatformLabel(plugin.sourcePlatform)}`;
      $('plugin-detail-meta').textContent = `${formatCategoryLabel(plugin.category)} · ${summarizeComponents(plugin.components)}${plugin.sourceUrl ? ` · Sumber: ${plugin.sourceUrl}` : ''}`;

      const warnBox = $('plugin-detail-warnings');
      const secWarnings = [
        ...(Array.isArray(plugin.manifest?.securityWarnings) ? plugin.manifest.securityWarnings : []),
        ...(Array.isArray(plugin.compatibility?.unsupportedFeatures) ? plugin.compatibility.unsupportedFeatures : [])
      ];
      if (secWarnings.length > 0) {
        warnBox.textContent = `Catatan kompatibilitas: ${secWarnings.join('; ')}`;
        warnBox.classList.remove('hidden');
      } else {
        warnBox.textContent = '';
        warnBox.classList.add('hidden');
      }

      // Compatibility matrix
      const compatEl = $('plugin-detail-compat');
      compatEl.innerHTML = '';
      const adapters = plugin.compatibility?.adapters || plugin.compatibility || {};
      const compatEntries = [
        { plat: 'chat-ocong', entry: adapters.chatOcong || adapters['chat-ocong'] },
        { plat: 'claude-code', entry: adapters.claudeCode || adapters['claude-code'] },
        { plat: 'vscode', entry: adapters.vscode },
        { plat: 'cursor', entry: adapters.cursor }
      ];
      compatEntries.forEach(({ plat, entry: rawEntry }) => {
        const entry = rawEntry || { status: 'unsupported', notes: 'Tidak terdeteksi' };
        const st = String(entry.status || '').toLowerCase();
        const isOk = st === 'compatible' || st === 'supported';
        const isPartial = st === 'adapted' || st === 'runtime_dependent' || st === 'partial';
        const div = document.createElement('div');
        div.className = `eco-compat-item ${isOk ? 'is-ok' : (isPartial ? 'is-partial' : 'is-none')}`;
        const label = st === 'runtime_dependent'
          ? 'Butuh Node Linux'
          : (isOk ? 'Didukung Penuh' : (st === 'adapted' ? 'Adaptasi Adapter' : (isPartial ? 'Parsial' : 'Tidak Tersedia')));
        div.innerHTML = `<strong>${escapeHtml(entry.label || formatPlatformLabel(plat))}</strong><span>${escapeHtml(label)}</span><small>${escapeHtml(entry.notes || '')}</small>`;
        compatEl.appendChild(div);
      });

      // Components list
      const compEl = $('plugin-detail-components');
      compEl.innerHTML = '';
      const c = plugin.components || {};
      const addCompSection = (label, items, formatter) => {
        if (!items || !items.length) return;
        const block = document.createElement('div');
        block.className = 'eco-comp-group';
        const h5 = document.createElement('h5');
        h5.textContent = `${label} (${items.length})`;
        block.appendChild(h5);
        items.forEach((it) => {
          const row = document.createElement('div');
          row.className = 'eco-comp-row';
          row.textContent = formatter(it);
          block.appendChild(row);
        });
        compEl.appendChild(block);
      };
      addCompSection('Skills', c.skills, (s) => `${s.name} (${s.path || 'SKILL.md'}) — ${s.description || 'Pengetahuan kontekstual AI'}`);
      addCompSection('Sub-Agents', c.agents, (a) => `${a.name} (${a.path || 'agents'}) — ${a.description || 'Persona tugas khusus'}`);
      addCompSection('Slash Commands', c.commands, (cmd) => `/${cmd.command || cmd.name || ''} — ${cmd.description || ''}`);
      const mcpEntries = c.mcpServers && typeof c.mcpServers === 'object' ? Object.entries(c.mcpServers) : [];
      if (mcpEntries.length) {
        addCompSection('MCP Servers', mcpEntries, ([k, s]) => `${k} (${s.transport || (s.url ? 'streamable_http' : 'stdio')}) — ${s.url || s.command || ''}`);
      }
      if (!compEl.hasChildNodes()) {
        compEl.innerHTML = '<p class="modal-desc">Paket metadata tanpa sub-komponen tambahan.</p>';
      }

      // README markdown
      const readmeEl = $('plugin-detail-readme');
      bridge().renderMarkdownToElement(readmeEl, plugin.readme || plugin.summary || 'Tidak ada dokumentasi README tambahan.');

      // Permissions checklist
      const permsEl = $('plugin-detail-permissions');
      permsEl.innerHTML = '';
      const perms = Array.isArray(plugin.permissions) ? plugin.permissions : [];
      const grantedSet = new Set(installedMatch?.grantedPermissions || perms);
      if (perms.length === 0) {
        permsEl.innerHTML = '<p class="modal-desc">Plugin ini hanya menambahkan instruksi teks tanpa izin khusus.</p>';
      } else {
        perms.forEach((perm) => {
          const label = document.createElement('label');
          label.className = 'eco-checkbox-inline';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.value = perm;
          cb.checked = grantedSet.has(perm);
          const span = document.createElement('span');
          span.textContent = formatPermissionLabel(perm);
          label.append(cb, span);
          permsEl.appendChild(label);
        });
      }

      // Scope & Project picker
      const scopeSel = $('plugin-install-scope');
      const projWrap = $('plugin-install-project-wrap');
      const projSel = $('plugin-install-project');
      const currentScope = installedMatch?.scope || plugin.scope || 'user';
      const targetScope = currentScope === 'project' ? 'project' : 'user';
      const projItems = !eco.projectsList.length
        ? [{ value: '', label: '(Belum ada proyek Workspace)' }]
        : eco.projectsList.map((pr) => ({ value: String(pr.id || ''), label: String(pr.name || pr.id || '') }));
      const targetProj = installedMatch?.projectId || projItems[0]?.value || '';
      bridge().syncSelectOptions?.(
        scopeSel,
        [
          { value: 'user', label: 'User Global (Semua Obrolan & Proyek)' },
          { value: 'project', label: 'Proyek Workspace Spesifik' }
        ],
        targetScope
      );
      bridge().syncSelectOptions?.(projSel, projItems, targetProj, { allowEmpty: true });
      projWrap.classList.toggle('hidden', scopeSel.value !== 'project');

      const configTa = $('plugin-install-config');
      configTa.value = JSON.stringify(installedMatch?.config || {}, null, 2);

      // Footer action buttons
      const actionsEl = $('plugin-detail-actions');
      actionsEl.innerHTML = '';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn-secondary small modal-close';
      cancelBtn.textContent = 'Tutup';
      cancelBtn.addEventListener('click', () => bridge().closeModal('plugin-detail-modal'));
      actionsEl.appendChild(cancelBtn);

      if (plugin.installed) {
        const uninstallBtn = document.createElement('button');
        uninstallBtn.type = 'button';
        uninstallBtn.className = 'btn-danger small';
        uninstallBtn.textContent = 'Uninstall';
        uninstallBtn.addEventListener('click', async () => {
          const ok = await confirmUninstallPlugin(plugin.id, plugin.name);
          if (ok) bridge().closeModal('plugin-detail-modal');
        });
        actionsEl.appendChild(uninstallBtn);

        if (plugin.hasUpdate) {
          const updBtn = document.createElement('button');
          updBtn.type = 'button';
          updBtn.className = 'btn-secondary small';
          updBtn.textContent = `Update ke v${plugin.latestVersion}`;
          updBtn.addEventListener('click', async () => {
            await applyPluginUpdate(plugin.id, plugin.name);
            bridge().closeModal('plugin-detail-modal');
          });
          actionsEl.appendChild(updBtn);
        }

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'btn-primary small';
        saveBtn.textContent = 'Simpan Konfigurasi';
        saveBtn.addEventListener('click', () => saveInstalledDetailConfig(plugin.id));
        actionsEl.appendChild(saveBtn);
      } else {
        const installBtn = document.createElement('button');
        installBtn.type = 'button';
        installBtn.className = 'btn-primary small';
        installBtn.textContent = 'Setujui Izin & Pasang Plugin';
        installBtn.addEventListener('click', () => performInstallSelectedPlugin(plugin.id));
        actionsEl.appendChild(installBtn);
      }

      scopeSel._ocongSyncUi?.();
      projSel._ocongSyncUi?.();
      bridge().openModal('plugin-detail-modal');
    } catch (err) {
      bridge().showToast(err.message || 'Gagal membuka detail plugin.', 'error');
    }
  }

  function readDetailModalFormValues() {
    const scope = $('plugin-install-scope')?.value || 'user';
    const projectId = scope === 'project' ? ($('plugin-install-project')?.value || '') : '';
    if (scope === 'project' && !projectId) {
      throw new Error('Pilih proyek Workspace tujuan jika menggunakan scope Proyek.');
    }
    let config = {};
    const rawCfg = String($('plugin-install-config')?.value || '{}').trim();
    if (rawCfg) {
      try {
        config = JSON.parse(rawCfg);
        if (!config || typeof config !== 'object' || Array.isArray(config)) {
          throw new Error('Konfigurasi harus berupa objek JSON.');
        }
      } catch {
        throw new Error('Format JSON konfigurasi plugin tidak valid.');
      }
    }
    const grantedPermissions = Array.from(
      document.querySelectorAll('#plugin-detail-permissions input[type="checkbox"]:checked')
    ).map((cb) => cb.value);

    return { scope, projectId, config, grantedPermissions };
  }

  async function performInstallSelectedPlugin(pluginId) {
    try {
      const form = readDetailModalFormValues();
      await bridge().apiFetch('/api/plugins/install', {
        method: 'POST',
        body: JSON.stringify({
          pluginId,
          scope: form.scope,
          projectId: form.projectId,
          grantedPermissions: form.grantedPermissions,
          config: form.config
        })
      });
      bridge().closeModal('plugin-detail-modal');
      bridge().showToast('Plugin berhasil dipasang dan siap dipakai AI.', 'success');
      await Promise.all([loadMarketplace(), loadInstalledPlugins(), loadMcpServersIfActive()]);
    } catch (err) {
      bridge().showToast(err.message || 'Gagal memasang plugin.', 'error');
    }
  }

  async function saveInstalledDetailConfig(pluginId) {
    try {
      const form = readDetailModalFormValues();
      await bridge().apiFetch(`/api/plugins/installed/${encodeURIComponent(pluginId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          scope: form.scope,
          projectId: form.projectId,
          config: form.config
        })
      });
      bridge().closeModal('plugin-detail-modal');
      bridge().showToast('Konfigurasi plugin diperbarui.', 'success');
      await Promise.all([loadMarketplace(), loadInstalledPlugins()]);
    } catch (err) {
      bridge().showToast(err.message || 'Gagal menyimpan konfigurasi plugin.', 'error');
    }
  }

  async function toggleInstalledPlugin(pluginId, enabled) {
    try {
      await bridge().apiFetch(`/api/plugins/installed/${encodeURIComponent(pluginId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: Boolean(enabled) })
      });
      bridge().showToast(enabled ? 'Plugin diaktifkan.' : 'Plugin dinonaktifkan.', 'success');
      await Promise.all([loadMarketplace(), loadInstalledPlugins(), loadMcpServersIfActive()]);
    } catch (err) {
      bridge().showToast(err.message || 'Gagal mengubah status plugin.', 'error');
      await loadInstalledPlugins();
    }
  }

  async function applyPluginUpdate(pluginId, name) {
    try {
      await bridge().apiFetch(`/api/plugins/installed/${encodeURIComponent(pluginId)}/update`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      bridge().showToast(`${name} berhasil diperbarui ke versi terbaru.`, 'success');
      await Promise.all([loadMarketplace(), loadInstalledPlugins()]);
    } catch (err) {
      bridge().showToast(err.message || 'Gagal memperbarui plugin.', 'error');
    }
  }

  function confirmUninstallPlugin(pluginId, name) {
    return new Promise((resolve) => {
      bridge().showConfirm(
        `Uninstall "${name}"?`,
        'Skill, agent, slash command, dan server MCP yang terhubung dengan plugin ini akan dihapus.',
        async () => {
          try {
            await bridge().apiFetch(`/api/plugins/installed/${encodeURIComponent(pluginId)}`, {
              method: 'DELETE'
            });
            bridge().showToast(`${name} berhasil di-uninstall.`, 'success');
            await Promise.all([loadMarketplace(), loadInstalledPlugins(), loadMcpServersIfActive()]);
            resolve(true);
          } catch (err) {
            bridge().showToast(err.message || 'Gagal menghapus instalasi plugin.', 'error');
            resolve(false);
          }
        }
      );
    });
  }

  // -------------------------------------------------------------------------
  // Custom Plugin Import (GitHub, URL, File / ZIP, Manual Form)
  // -------------------------------------------------------------------------

  async function handleCustomFileSelection(fileList) {
    eco.uploadedFilesBuffer = {};
    const previewEl = $('eco-custom-upload-preview');
    const files = Array.from(fileList || []);
    if (!files.length) {
      if (previewEl) {
        previewEl.textContent = '';
        previewEl.classList.add('hidden');
      }
      return;
    }

    const SAFE_TEXT_RE = /\.(json|md|mdx|mdc|txt|yaml|yml|toml)$/i;
    for (const file of files) {
      if (file.name.toLowerCase().endsWith('.zip')) {
        if (!window.fflate || typeof window.fflate.unzipSync !== 'function') {
          throw new Error('Library ZIP browser belum siap. Muat ulang halaman.');
        }
        const buf = await file.arrayBuffer();
        const unzipped = window.fflate.unzipSync(new Uint8Array(buf));
        const rawKeys = Object.keys(unzipped).filter((k) => !k.endsWith('/') && (SAFE_TEXT_RE.test(k) || k.endsWith('.cursorrules')));
        let commonPrefix = '';
        if (rawKeys.length > 0 && rawKeys[0].includes('/')) {
          const firstSeg = rawKeys[0].slice(0, rawKeys[0].indexOf('/') + 1);
          if (rawKeys.every((k) => k.startsWith(firstSeg))) {
            commonPrefix = firstSeg;
          }
        }
        for (const key of rawKeys.slice(0, 80)) {
          const bytes = unzipped[key];
          if (!bytes || bytes.byteLength > 512 * 1024) continue;
          const cleanName = commonPrefix ? key.slice(commonPrefix.length) : key;
          if (!cleanName || cleanName.includes('..')) continue;
          eco.uploadedFilesBuffer[cleanName] = new TextDecoder().decode(bytes);
        }
      } else if (SAFE_TEXT_RE.test(file.name) || file.name.endsWith('.cursorrules')) {
        if (file.size > 1024 * 1024) continue;
        eco.uploadedFilesBuffer[file.name] = await file.text();
      }
    }

    const count = Object.keys(eco.uploadedFilesBuffer).length;
    if (previewEl) {
      previewEl.textContent = count > 0
        ? `${count} file siap diimpor: ${Object.keys(eco.uploadedFilesBuffer).slice(0, 6).join(', ')}${count > 6 ? '...' : ''}`
        : 'Tidak ada file plugin valid (.json, .md, .zip) yang terbaca.';
      previewEl.classList.remove('hidden');
    }
  }

  async function submitCustomGithubImport(e) {
    e.preventDefault();
    const url = String($('eco-custom-github-url')?.value || '').trim();
    if (!url) return;
    const btn = $('eco-custom-github-submit');
    if (btn) btn.disabled = true;
    try {
      const data = await bridge().apiFetch('/api/plugins/custom', {
        method: 'POST',
        body: JSON.stringify({ mode: 'github', githubUrl: url })
      });
      $('eco-custom-github-url').value = '';
      bridge().showToast(`Berhasil mengimpor "${data?.primary?.name || 'Plugin GitHub'}".`, 'success');
      await loadMarketplace();
      if (data?.primary?.id) await openPluginDetailModal(data.primary.id);
    } catch (err) {
      bridge().showToast(err.message || 'Gagal mengimpor repository GitHub.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function submitCustomUrlImport(e) {
    e.preventDefault();
    const url = String($('eco-custom-url-input')?.value || '').trim();
    if (!url) return;
    const btn = $('eco-custom-url-submit');
    if (btn) btn.disabled = true;
    try {
      const data = await bridge().apiFetch('/api/plugins/custom', {
        method: 'POST',
        body: JSON.stringify({ mode: 'registry', registryUrl: url })
      });
      $('eco-custom-url-input').value = '';
      bridge().showToast(`Berhasil mengimpor ${data?.items?.length || 1} plugin dari URL.`, 'success');
      await loadMarketplace();
      if (data?.primary?.id) await openPluginDetailModal(data.primary.id);
    } catch (err) {
      bridge().showToast(err.message || 'Gagal mengimpor plugin dari URL.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function submitCustomUploadImport(e) {
    e.preventDefault();
    const keys = Object.keys(eco.uploadedFilesBuffer);
    if (!keys.length) {
      bridge().showToast('Pilih minimal satu file .zip, .json, atau .md terlebih dahulu.', 'error');
      return;
    }
    const btn = $('eco-custom-upload-submit');
    if (btn) btn.disabled = true;
    try {
      const payload = { mode: 'upload', files: eco.uploadedFilesBuffer };
      if (keys.length === 1 && keys[0].endsWith('.json')) {
        try {
          const parsed = JSON.parse(eco.uploadedFilesBuffer[keys[0]]);
          if (parsed && (Array.isArray(parsed.plugins) || Array.isArray(parsed.items))) {
            payload.registryJson = parsed;
          }
        } catch {
          // fallback to files parser
        }
      }
      const data = await bridge().apiFetch('/api/plugins/custom', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      eco.uploadedFilesBuffer = {};
      if ($('eco-custom-file-input')) $('eco-custom-file-input').value = '';
      if ($('eco-custom-upload-preview')) $('eco-custom-upload-preview').classList.add('hidden');
      bridge().showToast(`Berhasil mengimpor "${data?.primary?.name || 'Bundle Plugin'}".`, 'success');
      await loadMarketplace();
      if (data?.primary?.id) await openPluginDetailModal(data.primary.id);
    } catch (err) {
      bridge().showToast(err.message || 'Gagal mengunggah bundle plugin.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function submitCustomManualForm(e) {
    e.preventDefault();
    const name = String($('eco-manual-name')?.value || '').trim();
    if (!name) {
      bridge().showToast('Nama plugin wajib diisi.', 'error');
      return;
    }
    const btn = $('eco-custom-manual-submit');
    if (btn) btn.disabled = true;
    try {
      const data = await bridge().apiFetch('/api/plugins/custom', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'manual',
          name,
          version: String($('eco-manual-version')?.value || '1.0.0').trim(),
          summary: String($('eco-manual-summary')?.value || '').trim(),
          triggers: String($('eco-manual-triggers')?.value || '').trim(),
          commandName: String($('eco-manual-cmd-name')?.value || '').trim(),
          commandPrompt: String($('eco-manual-cmd-prompt')?.value || '').trim(),
          skillInstructions: String($('eco-manual-skill-md')?.value || '').trim(),
          agentInstructions: String($('eco-manual-agent-md')?.value || '').trim(),
          mcpEndpointUrl: String($('eco-manual-mcp-url')?.value || '').trim()
        })
      });
      $('eco-custom-manual-form')?.reset();
      if ($('eco-manual-version')) $('eco-manual-version').value = '1.0.0';
      bridge().showToast(`Plugin custom "${data?.primary?.name || name}" berhasil dibuat.`, 'success');
      await loadMarketplace();
      if (data?.primary?.id) await openPluginDetailModal(data.primary.id);
    } catch (err) {
      bridge().showToast(err.message || 'Gagal membuat plugin custom.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // -------------------------------------------------------------------------
  // MCP Ecosystem Console
  // -------------------------------------------------------------------------

  async function loadMcpServersIfActive() {
    if (eco.activeView === 'mcp') {
      await loadMcpServers();
    }
  }

  async function loadMcpServers() {
    const listEl = $('eco-mcp-servers-list');
    if (listEl && eco.mcpServers.length === 0) {
      listEl.innerHTML = '<div class="eco-empty">Memuat daftar server MCP...</div>';
    }
    try {
      const data = await bridge().apiFetch('/api/mcp/servers');
      eco.mcpCapabilities = data?.capabilities || null;
      eco.mcpServers = Array.isArray(data?.servers) ? data.servers : [];
      renderMcpCapabilityBanner();
      renderMcpServersList();
    } catch (err) {
      if (listEl) {
        listEl.innerHTML = `<div class="eco-empty">${escapeHtml(err.message || 'Gagal memuat server MCP.')}</div>`;
      }
    }
  }

  function renderMcpCapabilityBanner() {
    const banner = $('eco-mcp-capability-banner');
    if (!banner || !eco.mcpCapabilities) return;
    const cap = eco.mcpCapabilities;
    banner.className = `eco-banner ${cap.stdioSupported ? 'is-info' : 'is-warn'}`;
    banner.innerHTML = `
      <div>
        <strong>Runtime: ${escapeHtml(cap.runtime === 'node-linux' ? 'Node.js Linux (Full Transport)' : 'Cloudflare Worker / Serverless')}</strong>
        <p>${escapeHtml(cap.stdioNotice || '')}</p>
      </div>
    `;
  }

  function renderMcpServersList() {
    const listEl = $('eco-mcp-servers-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    if (!eco.mcpServers.length) {
      listEl.innerHTML = '<div class="eco-empty">Belum ada MCP Server terhubung. Klik "+ Tambah MCP Server" atau pasang plugin kategori MCP dari Plugin & Ekstensi.</div>';
      return;
    }

    eco.mcpServers.forEach((srv) => {
      const card = document.createElement('article');
      card.className = 'eco-mcp-card';
      card.setAttribute('data-mcp-id', srv.id);

      const head = document.createElement('div');
      head.className = 'eco-mcp-head';

      const titleGroup = document.createElement('div');
      titleGroup.className = 'eco-mcp-title-group';
      const nameRow = document.createElement('div');
      nameRow.className = 'eco-mcp-name-row';
      const h3 = document.createElement('h3');
      h3.textContent = srv.name;
      const statusBadge = document.createElement('span');
      const statusNorm = String(srv.status || 'disconnected').toLowerCase();
      statusBadge.className = `eco-status-badge ${statusNorm === 'connected' ? 'is-ok' : (statusNorm === 'error' || statusNorm === 'unsupported' ? 'is-err' : 'is-muted')}`;
      statusBadge.textContent = statusNorm === 'connected'
        ? 'Terhubung'
        : (statusNorm === 'unsupported' ? 'Tidak Didukung' : (statusNorm === 'error' ? 'Error' : 'Belum Diuji'));
      nameRow.append(h3, statusBadge);

      const targetLine = document.createElement('div');
      targetLine.className = 'eco-card-meta eco-mono';
      targetLine.textContent = srv.transport === 'stdio'
        ? `stdio · ${srv.command} ${(srv.args || []).join(' ')}`
        : `streamable_http · ${srv.endpointUrl}`;

      const statusMsg = document.createElement('div');
      statusMsg.className = 'eco-mcp-status-msg';
      const secretParts = [];
      if (srv.configuredHeaders?.length) secretParts.push(`${srv.configuredHeaders.length} Header terenkripsi`);
      if (srv.configuredEnvKeys?.length) secretParts.push(`${srv.configuredEnvKeys.length} Env Var terenkripsi`);
      statusMsg.textContent = [srv.statusMessage || '', secretParts.join(' · ')].filter(Boolean).join(' · ');

      titleGroup.append(nameRow, targetLine);
      if (statusMsg.textContent) titleGroup.appendChild(statusMsg);

      const headActions = document.createElement('div');
      headActions.className = 'eco-mcp-actions';

      const switchLabel = document.createElement('label');
      switchLabel.className = 'switch';
      switchLabel.setAttribute('aria-label', `Aktifkan atau nonaktifkan ${srv.name}`);
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = Boolean(srv.enabled);
      cb.addEventListener('change', async () => {
        try {
          await bridge().apiFetch(`/api/mcp/servers/${encodeURIComponent(srv.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ enabled: cb.checked })
          });
          bridge().showToast(cb.checked ? `${srv.name} diaktifkan.` : `${srv.name} dinonaktifkan.`, 'success');
          await loadMcpServers();
        } catch (err) {
          bridge().showToast(err.message || 'Gagal mengubah status MCP server.', 'error');
          cb.checked = !cb.checked;
        }
      });
      const slider = document.createElement('span');
      slider.className = 'slider';
      switchLabel.append(cb, slider);

      const testBtn = document.createElement('button');
      testBtn.type = 'button';
      testBtn.className = 'btn-primary small';
      testBtn.textContent = 'Uji Koneksi';
      testBtn.setAttribute('aria-label', `Uji Koneksi ${srv.name}`);
      testBtn.addEventListener('click', () => testMcpServerConnection(srv.id, testBtn));

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn-secondary small';
      editBtn.textContent = 'Edit';
      editBtn.setAttribute('aria-label', `Edit ${srv.name}`);
      editBtn.addEventListener('click', () => openMcpServerModal(srv));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-danger small';
      delBtn.textContent = 'Hapus';
      delBtn.setAttribute('aria-label', `Hapus ${srv.name}`);
      delBtn.addEventListener('click', () => {
        bridge().showConfirm(
          `Hapus MCP Server "${srv.name}"?`,
          'Semua kredensial terenkripsi dan daftar tool untuk server ini akan dihapus.',
          async () => {
            try {
              await bridge().apiFetch(`/api/mcp/servers/${encodeURIComponent(srv.id)}`, { method: 'DELETE' });
              bridge().showToast('MCP server dihapus.', 'success');
              await loadMcpServers();
            } catch (err) {
              bridge().showToast(err.message || 'Gagal menghapus MCP server.', 'error');
            }
          }
        );
      });

      headActions.append(switchLabel, testBtn, editBtn, delBtn);
      head.append(titleGroup, headActions);
      card.appendChild(head);

      // Discovered tools & per-tool permission gate
      const tools = Array.isArray(srv.discoveredTools) ? srv.discoveredTools : [];
      const toolsWrap = document.createElement('div');
      toolsWrap.className = 'eco-tools-wrap';

      if (tools.length === 0) {
        const emptyTools = document.createElement('div');
        emptyTools.className = 'eco-tools-empty';
        emptyTools.textContent = 'Belum ada tool ditemukan. Klik "Uji Koneksi" untuk sinkronisasi tools/list dari server.';
        toolsWrap.appendChild(emptyTools);
      } else {
        const toolsHead = document.createElement('div');
        toolsHead.className = 'eco-tools-head';
        toolsHead.textContent = `Daftar Tool (${tools.length}) & Kebijakan Izin`;
        toolsWrap.appendChild(toolsHead);

        tools.forEach((t) => {
          const tRow = document.createElement('div');
          tRow.className = 'eco-tool-row';

          const tInfo = document.createElement('div');
          tInfo.className = 'eco-tool-info';
          const tName = document.createElement('div');
          tName.className = 'eco-tool-name eco-mono';
          tName.textContent = t.name;
          const tDesc = document.createElement('div');
          tDesc.className = 'eco-tool-desc';
          tDesc.textContent = t.description || 'Tool eksternal MCP';
          tInfo.append(tName, tDesc);

          const tCtrl = document.createElement('div');
          tCtrl.className = 'eco-tool-controls';

          const permSel = document.createElement('select');
          permSel.className = 'eco-tool-perm-select';
          permSel.setAttribute('aria-label', `Kebijakan izin untuk tool ${t.name}`);
          [
            { val: 'ask', label: 'Minta Izin (Ask)' },
            { val: 'allow', label: 'Izinkan Otomatis (Allow)' },
            { val: 'deny', label: 'Blokir (Deny)' }
          ].forEach((optDef) => {
            const o = document.createElement('option');
            o.value = optDef.val;
            o.textContent = optDef.label;
            permSel.appendChild(o);
          });
          permSel.value = srv.toolPermissions?.[t.name] || 'ask';
          permSel.addEventListener('change', async () => {
            try {
              await bridge().apiFetch(`/api/mcp/servers/${encodeURIComponent(srv.id)}`, {
                method: 'PATCH',
                body: JSON.stringify({ toolPermissions: { [t.name]: permSel.value } })
              });
              bridge().showToast(`Izin tool "${t.name}" diubah ke ${permSel.value}.`, 'success');
            } catch (err) {
              bridge().showToast(err.message || 'Gagal memperbarui izin tool.', 'error');
            }
          });

          const invokeBtn = document.createElement('button');
          invokeBtn.type = 'button';
          invokeBtn.className = 'btn-secondary small';
          invokeBtn.textContent = 'Test Tool';
          invokeBtn.setAttribute('aria-label', `Test Tool ${t.name}`);
          invokeBtn.addEventListener('click', () => openToolTestModal(srv, t));

          tCtrl.append(permSel, invokeBtn);
          tRow.append(tInfo, tCtrl);
          toolsWrap.appendChild(tRow);
        });
      }

      card.appendChild(toolsWrap);
      listEl.appendChild(card);
    });
  }

  async function testMcpServerConnection(serverId, btnEl) {
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = 'Menguji...';
    }
    try {
      const data = await bridge().apiFetch(`/api/mcp/servers/${encodeURIComponent(serverId)}/test`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      bridge().showToast(`Terhubung ke MCP server (${data?.tools?.length || 0} tool ditemukan).`, 'success');
    } catch (err) {
      bridge().showToast(err.message || 'Uji koneksi MCP gagal.', 'error');
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = 'Uji Koneksi';
      }
      await loadMcpServers();
    }
  }

  function appendKvRow(containerId, key = '', value = '', isMasked = false) {
    const container = $(containerId);
    if (!container) return;
    const row = document.createElement('div');
    row.className = 'eco-kv-row';

    const keyInput = document.createElement('input');
    keyInput.type = 'text';
    keyInput.className = 'search-input eco-mono';
    keyInput.placeholder = containerId.includes('headers') ? 'Authorization' : 'API_TOKEN';
    keyInput.value = key;

    const valInput = document.createElement('input');
    valInput.type = isMasked ? 'text' : 'password';
    valInput.className = 'search-input eco-mono';
    valInput.placeholder = isMasked ? '•••••••• (biarkan jika tetap)' : 'Nilai rahasia';
    valInput.value = isMasked ? '••••••••' : value;
    valInput.addEventListener('focus', () => {
      if (valInput.value === '••••••••') {
        valInput.dataset.wasMasked = '1';
      }
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-danger small';
    delBtn.textContent = 'Hapus';
    delBtn.setAttribute('aria-label', 'Hapus baris ini');
    delBtn.addEventListener('click', () => row.remove());

    row.append(keyInput, valInput, delBtn);
    container.appendChild(row);
  }

  function collectKvObject(containerId) {
    const out = {};
    document.querySelectorAll(`#${containerId} .eco-kv-row`).forEach((row) => {
      const inputs = row.querySelectorAll('input');
      const k = String(inputs[0]?.value || '').trim();
      const v = String(inputs[1]?.value || '').trim();
      if (k && v) out[k] = v;
    });
    return out;
  }

  function syncMcpTransportFields() {
    const transport = $('mcp-form-transport')?.value || 'streamable_http';
    $('mcp-form-http-group')?.classList.toggle('hidden', transport === 'stdio');
    $('mcp-form-stdio-group')?.classList.toggle('hidden', transport !== 'stdio');
  }

  function openMcpServerModal(existingServer = null) {
    const isEdit = Boolean(existingServer && existingServer.id);
    $('mcp-server-modal-title').textContent = isEdit ? `Edit ${existingServer.name}` : 'Tambah MCP Server';
    $('mcp-form-id').value = isEdit ? existingServer.id : '';
    $('mcp-form-name').value = isEdit ? existingServer.name : '';
    $('mcp-form-transport').value = isEdit ? (existingServer.transport || 'streamable_http') : 'streamable_http';
    $('mcp-form-url').value = isEdit ? (existingServer.endpointUrl || '') : '';
    $('mcp-form-command').value = isEdit ? (existingServer.command || '') : '';
    $('mcp-form-args').value = isEdit ? (existingServer.args || []).join(' ') : '';
    $('mcp-form-enabled').checked = isEdit ? Boolean(existingServer.enabled) : true;

    const headersList = $('mcp-headers-list');
    const envList = $('mcp-env-list');
    if (headersList) headersList.innerHTML = '';
    if (envList) envList.innerHTML = '';

    if (isEdit) {
      (existingServer.configuredHeaders || []).forEach((h) => appendKvRow('mcp-headers-list', h.key, h.masked, true));
      (existingServer.configuredEnvKeys || []).forEach((e) => appendKvRow('mcp-env-list', e.key, e.masked, true));
    }

    const transportSel = $('mcp-form-transport');
    const desiredTransport = isEdit ? (existingServer.transport || 'streamable_http') : 'streamable_http';
    bridge().syncSelectOptions?.(
      transportSel,
      [
        { value: 'streamable_http', label: 'Streamable HTTP (Direkomendasikan · Web & Serverless)' },
        { value: 'stdio', label: 'Subprocess stdio (Node.js Linux Lokal)' }
      ],
      desiredTransport
    );
    transportSel?._ocongSyncUi?.();
    syncMcpTransportFields();
    bridge().openModal('mcp-server-modal');
  }

  async function submitMcpServerForm(e) {
    e.preventDefault();
    const id = String($('mcp-form-id')?.value || '').trim();
    const transport = $('mcp-form-transport')?.value || 'streamable_http';
    const payload = {
      name: String($('mcp-form-name')?.value || '').trim(),
      transport,
      endpointUrl: transport === 'streamable_http' ? String($('mcp-form-url')?.value || '').trim() : '',
      command: transport === 'stdio' ? String($('mcp-form-command')?.value || '').trim() : '',
      args: transport === 'stdio' ? String($('mcp-form-args')?.value || '').trim().split(/\s+/).filter(Boolean) : [],
      headers: collectKvObject('mcp-headers-list'),
      env: collectKvObject('mcp-env-list'),
      enabled: Boolean($('mcp-form-enabled')?.checked)
    };

    const btn = $('mcp-form-save-btn');
    if (btn) btn.disabled = true;
    try {
      if (id) {
        await bridge().apiFetch(`/api/mcp/servers/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify(payload)
        });
        bridge().showToast('MCP server diperbarui.', 'success');
      } else {
        await bridge().apiFetch('/api/mcp/servers', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        bridge().showToast('MCP server ditambahkan. Klik "Uji Koneksi" untuk sinkronisasi tool.', 'success');
      }
      bridge().closeModal('mcp-server-modal');
      await loadMcpServers();
    } catch (err) {
      bridge().showToast(err.message || 'Gagal menyimpan MCP server.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function openToolTestModal(server, tool) {
    eco.activeToolTest = { serverId: server.id, serverName: server.name, tool };
    $('mcp-tool-test-title').textContent = `Test Tool: ${tool.name}`;
    $('mcp-tool-test-subtitle').textContent = `Server: ${server.name}`;
    const schemaBox = $('mcp-tool-schema-box');
    schemaBox.innerHTML = `<div class="eco-card-meta">${escapeHtml(tool.description || 'Tanpa deskripsi')}</div>`;
    if (tool.inputSchema && typeof tool.inputSchema === 'object') {
      const pre = document.createElement('pre');
      pre.className = 'eco-schema-pre';
      pre.textContent = JSON.stringify(tool.inputSchema, null, 2);
      schemaBox.appendChild(pre);
    }

    $('mcp-tool-args-input').value = '{}';
    $('mcp-tool-confirm-box')?.classList.add('hidden');
    const resPre = $('mcp-tool-result-pre');
    if (resPre) {
      resPre.textContent = '';
      resPre.classList.add('hidden');
    }
    bridge().openModal('mcp-tool-test-modal');
  }

  async function executeToolTest(confirmed = false) {
    if (!eco.activeToolTest) return;
    let parsedArgs = {};
    try {
      const raw = String($('mcp-tool-args-input')?.value || '{}').trim();
      parsedArgs = raw ? JSON.parse(raw) : {};
    } catch {
      bridge().showToast('Format JSON argumen tidak valid.', 'error');
      return;
    }

    const resPre = $('mcp-tool-result-pre');
    const confirmBox = $('mcp-tool-confirm-box');
    const runBtn = $('mcp-tool-run-btn');
    if (runBtn) runBtn.disabled = true;

    try {
      const url = bridge().apiUrl(`/api/mcp/servers/${encodeURIComponent(eco.activeToolTest.serverId)}/tools/${encodeURIComponent(eco.activeToolTest.tool.name)}/invoke`);
      const invokeOpts = window.OcongHybrid?.buildAuthFetchOptions
        ? window.OcongHybrid.buildAuthFetchOptions({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ args: parsedArgs, confirmed })
          }, bridge().getToken())
        : {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${bridge().getToken()}`
            },
            body: JSON.stringify({ args: parsedArgs, confirmed })
          };
      const res = await fetch(url, invokeOpts);
      const json = await res.json().catch(() => ({}));

      if (res.status === 409 && json.confirmationRequired) {
        if (confirmBox) confirmBox.classList.remove('hidden');
        if ($('mcp-tool-confirm-text')) {
          $('mcp-tool-confirm-text').textContent = json.error || `Tool "${eco.activeToolTest.tool.name}" membutuhkan persetujuan eksplisit sebelum dijalankan.`;
        }
        return;
      }

      if (confirmBox) confirmBox.classList.add('hidden');
      if (resPre) {
        resPre.classList.remove('hidden');
        resPre.textContent = JSON.stringify(json, null, 2);
      }
      if (!res.ok) {
        bridge().showToast(json.error || `Eksekusi tool gagal (${res.status})`, 'error');
      } else {
        bridge().showToast('Tool MCP berhasil dijalankan.', 'success');
      }
    } catch (err) {
      bridge().showToast(err.message || 'Gagal menjalankan tool MCP.', 'error');
    } finally {
      if (runBtn) runBtn.disabled = false;
    }
  }

  // -------------------------------------------------------------------------
  // Slash Command Autocomplete & Inline MCP Approval Banner
  // -------------------------------------------------------------------------

  async function refreshSlashCommands(projectId = '') {
    const b = bridge();
    if (!b?.isAuthenticated?.() && !b?.getToken?.()) return;
    try {
      const activePid = projectId || b.getState?.()?.activeWorkspaceProjectId || '';
      const q = activePid ? `?projectId=${encodeURIComponent(activePid)}` : '';
      const data = await b.apiFetch(`/api/plugins/commands${q}`);
      eco.slashCommands = Array.isArray(data?.commands) ? data.commands : [];
    } catch {
      // keep existing cached commands on transient error
    }
  }

  function attachSlashAutocomplete(inputEl, popoverEl) {
    if (!inputEl || !popoverEl || inputEl.dataset.slashBound === '1') return;
    inputEl.dataset.slashBound = '1';
    let selectedIndex = 0;
    let visibleItems = [];

    const hide = () => {
      visibleItems = [];
      popoverEl.classList.add('hidden');
      popoverEl.innerHTML = '';
    };

    const applyItem = (cmd) => {
      if (!cmd) return;
      const cmdName = String(cmd.command || cmd.name || '').trim();
      if (!cmdName) return;
      const val = String(inputEl.value || '');
      const rest = val.replace(/^\/\S*\s*/, '');
      inputEl.value = `/${cmdName} ${rest}`.trimEnd() + ' ';
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      hide();
      inputEl.focus();
    };

    const render = (items) => {
      visibleItems = items;
      if (!items.length) {
        hide();
        return;
      }
      if (selectedIndex >= items.length) selectedIndex = 0;
      popoverEl.innerHTML = '';
      items.forEach((cmd, idx) => {
        const cmdName = String(cmd.command || cmd.name || '').trim();
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `slash-popover-item ${idx === selectedIndex ? 'active' : ''}`;
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', idx === selectedIndex ? 'true' : 'false');
        btn.innerHTML = `
          <span class="slash-cmd-name">/${escapeHtml(cmdName)}</span>
          <span class="slash-cmd-desc">${escapeHtml(cmd.description || cmd.pluginName || '')}</span>
        `;
        btn.addEventListener('mousedown', (ev) => {
          ev.preventDefault();
          applyItem(cmd);
        });
        popoverEl.appendChild(btn);
      });
      popoverEl.classList.remove('hidden');
    };

    const syncFromInput = () => {
      const val = String(inputEl.value || '');
      const m = val.match(/^\/([a-z0-9_-]*)$/i);
      if (!m) {
        hide();
        return;
      }
      const query = m[1].toLowerCase();
      const source = eco.slashCommands.length > 0 ? eco.slashCommands : [
        { command: 'review', description: 'Code review ketat soal bug & keamanan' },
        { command: 'test', description: 'Rancang test case & edge cases' },
        { command: 'commit', description: 'Susun pesan commit Conventional Commits' },
        { command: 'frontend', description: 'Audit UI, responsivitas, dan aksesibilitas' },
        { command: 'debug', description: 'Analisis root cause stack trace & bug' }
      ];
      const matches = source.filter((c) => {
        const cname = String(c.command || c.name || '').toLowerCase();
        return !query || cname.startsWith(query) || cname.includes(query);
      });
      render(matches.slice(0, 8));
    };

    inputEl.addEventListener('input', syncFromInput);
    inputEl.addEventListener('focus', () => {
      if (String(inputEl.value || '').startsWith('/')) syncFromInput();
    });
    inputEl.addEventListener('blur', () => {
      setTimeout(hide, 140);
    });
    inputEl.addEventListener('keydown', (e) => {
      if (popoverEl.classList.contains('hidden') || !visibleItems.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        selectedIndex = (selectedIndex + 1) % visibleItems.length;
        render(visibleItems);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        selectedIndex = (selectedIndex - 1 + visibleItems.length) % visibleItems.length;
        render(visibleItems);
      } else if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        applyItem(visibleItems[selectedIndex]);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        hide();
      }
    }, true);
  }

  function createMcpConfirmCard(approval, onApprove) {
    const card = document.createElement('div');
    card.className = 'mcp-confirm-card';
    card.setAttribute('role', 'region');
    card.setAttribute('aria-label', `Konfirmasi Tool MCP ${approval.toolName}`);

    const header = document.createElement('div');
    header.className = 'mcp-confirm-head';
    header.innerHTML = `<strong>Konfirmasi Izin Tool MCP</strong> · <span>${escapeHtml(approval.serverName || 'MCP')} · <code>${escapeHtml(approval.toolName || '')}</code></span>`;

    const argsPre = document.createElement('pre');
    argsPre.className = 'mcp-confirm-args';
    argsPre.textContent = JSON.stringify(approval.args || {}, null, 2);

    const actions = document.createElement('div');
    actions.className = 'mcp-confirm-actions';
    const approveBtn = document.createElement('button');
    approveBtn.type = 'button';
    approveBtn.className = 'btn-primary small';
    approveBtn.textContent = 'Setujui & Jalankan Tool MCP';
    approveBtn.addEventListener('click', () => {
      approveBtn.disabled = true;
      onApprove(approval);
    });

    actions.appendChild(approveBtn);
    card.append(header, argsPre, actions);
    return card;
  }

  // -------------------------------------------------------------------------
  // Event Binding
  // -------------------------------------------------------------------------

  function bindEvents() {
    if (eco.eventsBound) return;
    eco.eventsBound = true;

    $('eco-plugin-sidebar-btn')?.addEventListener('click', () => bridge()?.toggleMainSidebar?.());
    $('eco-mcp-sidebar-btn')?.addEventListener('click', () => bridge()?.toggleMainSidebar?.());
    $('eco-plugin-back-btn')?.addEventListener('click', () => closeEcosystemViews({ restoreChat: true }));
    $('eco-mcp-back-btn')?.addEventListener('click', () => closeEcosystemViews({ restoreChat: true }));
    $('eco-plugin-goto-mcp-btn')?.addEventListener('click', () => openMcpView());
    $('eco-mcp-goto-plugins-btn')?.addEventListener('click', () => openPluginsView('marketplace'));
    $('eco-mcp-add-btn')?.addEventListener('click', () => openMcpServerModal(null));

    document.querySelectorAll('.eco-tab[data-eco-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchPluginTab(btn.getAttribute('data-eco-tab')));
    });

    document.querySelectorAll('.eco-filter-btn[data-eco-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        eco.categoryFilter = btn.getAttribute('data-eco-cat') || 'all';
        document.querySelectorAll('.eco-filter-btn[data-eco-cat]').forEach((b) => b.classList.toggle('active', b === btn));
        loadMarketplace();
      });
    });

    document.querySelectorAll('.eco-scope-filter-btn[data-eco-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        eco.installedScopeFilter = btn.getAttribute('data-eco-scope') || 'all';
        document.querySelectorAll('.eco-scope-filter-btn[data-eco-scope]').forEach((b) => b.classList.toggle('active', b === btn));
        renderInstalledList();
      });
    });

    let searchTimer = null;
    $('eco-plugin-search')?.addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        eco.searchQuery = String(e.target.value || '').trim();
        loadMarketplace();
      }, 180);
    });

    $('plugin-install-scope')?.addEventListener('change', (e) => {
      $('plugin-install-project-wrap')?.classList.toggle('hidden', e.target.value !== 'project');
    });

    $('eco-custom-github-form')?.addEventListener('submit', submitCustomGithubImport);
    $('eco-custom-url-form')?.addEventListener('submit', submitCustomUrlImport);
    $('eco-custom-file-input')?.addEventListener('change', (e) => {
      handleCustomFileSelection(e.target.files).catch((err) => {
        bridge()?.showToast?.(err.message || 'Gagal membaca file plugin.', 'error');
      });
    });
    $('eco-custom-upload-form')?.addEventListener('submit', submitCustomUploadImport);
    $('eco-custom-manual-form')?.addEventListener('submit', submitCustomManualForm);

    $('mcp-form-transport')?.addEventListener('change', syncMcpTransportFields);
    $('mcp-add-header-btn')?.addEventListener('click', () => appendKvRow('mcp-headers-list'));
    $('mcp-add-env-btn')?.addEventListener('click', () => appendKvRow('mcp-env-list'));
    $('mcp-server-form')?.addEventListener('submit', submitMcpServerForm);
    $('mcp-tool-run-btn')?.addEventListener('click', () => executeToolTest(false));
    $('mcp-tool-confirm-run-btn')?.addEventListener('click', () => executeToolTest(true));
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    const chatInput = $('chat-input');
    const chatPopover = $('chat-slash-popover');
    if (chatInput && chatPopover) attachSlashAutocomplete(chatInput, chatPopover);
    const wsInput = $('ws-agent-input');
    const wsPopover = $('ws-slash-popover');
    if (wsInput && wsPopover) attachSlashAutocomplete(wsInput, wsPopover);
  });

  window.OcongPlugins = {
    openPluginsView,
    openMcpView,
    closeEcosystemViews,
    refreshSlashCommands,
    attachSlashAutocomplete,
    createMcpConfirmCard,
    isEcosystemOpen: () => Boolean(eco.activeView)
  };
})();
