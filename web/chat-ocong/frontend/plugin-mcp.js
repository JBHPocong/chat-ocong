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
    oauthCallbackUrl: '',
    activeServerDetailId: '',
    activeServerDetailTab: 'tools',
    detailToolSearch: '',
    registryItems: [],
    oauthPopup: null,
    oauthPollTimer: null,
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
  // Universal MCP Manager Console
  // -------------------------------------------------------------------------

  const MCP_STATUS_META = {
    connected_tools_available: { label: 'Terhubung · Tools Siap', cls: 'is-ok' },
    connected_no_tools: { label: 'Terhubung · 0 Tool', cls: 'is-info' },
    connected: { label: 'Terhubung', cls: 'is-ok' },
    disconnected: { label: 'Terputus', cls: 'is-muted' },
    connection_failed: { label: 'Koneksi Gagal', cls: 'is-err' },
    auth_required: { label: 'Perlu Autentikasi', cls: 'is-warn' },
    unauthorized: { label: 'Tidak Sah (401)', cls: 'is-err' },
    forbidden: { label: 'Ditolak (403)', cls: 'is-err' },
    discovery_failed: { label: 'Discovery Gagal', cls: 'is-warn' },
    unsupported: { label: 'Tidak Didukung', cls: 'is-err' },
    error: { label: 'Error', cls: 'is-err' }
  };

  const MCP_TRANSPORT_LABELS = {
    streamable_http: 'Streamable HTTP',
    sse: 'SSE',
    stdio_gateway: 'stdio Gateway',
    stdio: 'stdio'
  };

  const MCP_AUTH_LABELS = {
    none: 'No Auth',
    bearer: 'Bearer',
    api_key: 'API Key',
    custom_headers: 'Custom Headers',
    oauth2: 'OAuth 2.0',
    custom: 'Custom Auth'
  };

  function getMcpStatusMeta(status) {
    const key = String(status || 'disconnected').toLowerCase();
    return MCP_STATUS_META[key] || { label: key || 'Terputus', cls: 'is-muted' };
  }

  function isMcpConnected(srv) {
    if (!srv) return false;
    if (typeof srv.connected === 'boolean') return srv.connected;
    const s = String(srv.status || '').toLowerCase();
    return s === 'connected' || s === 'connected_tools_available' || s === 'connected_no_tools';
  }

  function formatMcpTimestamp(raw) {
    if (!raw) return '—';
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return String(raw);
    try {
      return d.toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' });
    } catch {
      return d.toISOString();
    }
  }

  function isLocalLoopbackHostname(hostname) {
    const h = String(hostname || '').toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1';
  }

  function getDefaultOAuthCallbackUrl() {
    if (eco.oauthCallbackUrl) return eco.oauthCallbackUrl;
    try {
      const apiBase = bridge()?.apiUrl?.('/api/mcp/oauth/callback') || '/api/mcp/oauth/callback';
      return new URL(apiBase, window.location.origin).toString();
    } catch {
      return `${window.location.origin}/api/mcp/oauth/callback`;
    }
  }

  function syncSelectUi(id, value) {
    const sel = $(id);
    if (!sel) return;
    if (value !== undefined && value !== null) sel.value = String(value);
    sel._ocongSyncUi?.();
  }

  async function mcpApiRequest(path, { method = 'GET', body = undefined, headers = {}, credentials = 'include' } = {}) {
    const b = bridge();
    const url = b?.apiUrl ? b.apiUrl(path) : path;
    const token = String(b?.getToken?.() || '').trim();
    const reqHeaders = { ...headers };
    if (body !== undefined && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
    }
    const baseOpts = {
      method,
      headers: reqHeaders,
      ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {})
    };
    const fetchOpts = window.OcongHybrid?.buildAuthFetchOptions
      ? window.OcongHybrid.buildAuthFetchOptions(baseOpts, token)
      : {
          ...baseOpts,
          headers: token ? { ...reqHeaders, Authorization: `Bearer ${token}` } : reqHeaders
        };
    fetchOpts.credentials = credentials;

    const res = await fetch(url, fetchOpts);
    const data = await res.json().catch(() => ({}));
    return {
      res,
      status: res.status,
      httpOk: res.ok,
      ok: res.ok && data?.ok !== false,
      data
    };
  }

  function upsertLocalMcpServer(server) {
    if (!server || !server.id) return;
    const idx = eco.mcpServers.findIndex((s) => s.id === server.id);
    if (idx >= 0) eco.mcpServers[idx] = server;
    else eco.mcpServers.unshift(server);
  }

  function findMcpServer(serverId) {
    return eco.mcpServers.find((s) => s.id === serverId) || null;
  }

  function refreshActiveDetailIfOpen() {
    const modal = $('mcp-server-detail-modal');
    if (!modal || modal.classList.contains('hidden') || !eco.activeServerDetailId) return;
    const srv = findMcpServer(eco.activeServerDetailId);
    if (!srv) {
      bridge()?.closeModal?.('mcp-server-detail-modal');
      eco.activeServerDetailId = '';
      return;
    }
    renderMcpServerDetail(srv);
  }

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
      if (typeof data?.oauthCallbackUrl === 'string' && data.oauthCallbackUrl.trim()) {
        eco.oauthCallbackUrl = data.oauthCallbackUrl.trim();
      }
      renderMcpCapabilityBanner();
      renderMcpSummaryBar();
      renderMcpServersList();
      refreshActiveDetailIfOpen();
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
    const runtimeLabel = cap.runtime === 'node-linux'
      ? 'Node.js Linux (Full Transport)'
      : 'Cloudflare Worker / Serverless';
    const transports = Array.isArray(cap.supportedTransports)
      ? cap.supportedTransports.map((t) => MCP_TRANSPORT_LABELS[t] || t).join(', ')
      : 'Streamable HTTP, SSE, stdio Gateway';
    const protocols = Array.isArray(cap.supportedProtocolVersions)
      ? cap.supportedProtocolVersions.join(', ')
      : '';
    banner.innerHTML = `
      <div>
        <strong>Runtime: ${escapeHtml(runtimeLabel)}</strong>
        <p>${escapeHtml(cap.stdioNotice || '')}</p>
        <p class="eco-banner-meta">Transport aktif: ${escapeHtml(transports)}${protocols ? ` · Protokol MCP: ${escapeHtml(protocols)}` : ''}</p>
      </div>
    `;
  }

  function renderMcpSummaryBar() {
    const el = $('eco-mcp-summary');
    if (!el) return;
    if (!eco.mcpServers.length) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    const total = eco.mcpServers.length;
    const connected = eco.mcpServers.filter((s) => isMcpConnected(s)).length;
    const enabled = eco.mcpServers.filter((s) => s.enabled).length;
    const toolsCount = eco.mcpServers.reduce((acc, s) => acc + (Array.isArray(s.discoveredTools) ? s.discoveredTools.length : 0), 0);
    const resCount = eco.mcpServers.reduce((acc, s) => acc + (Array.isArray(s.discoveredResources) ? s.discoveredResources.length : 0), 0);
    const promptCount = eco.mcpServers.reduce((acc, s) => acc + (Array.isArray(s.discoveredPrompts) ? s.discoveredPrompts.length : 0), 0);
    el.classList.remove('hidden');
    el.innerHTML = `
      <span class="eco-mcp-stat"><strong>${total}</strong> Server</span>
      <span class="eco-mcp-stat"><strong>${connected}</strong> Terhubung</span>
      <span class="eco-mcp-stat"><strong>${enabled}</strong> Aktif</span>
      <span class="eco-mcp-stat"><strong>${toolsCount}</strong> Tools</span>
      <span class="eco-mcp-stat"><strong>${resCount}</strong> Resources</span>
      <span class="eco-mcp-stat"><strong>${promptCount}</strong> Prompts</span>
    `;
  }

  function shouldShowOAuthConnectButton(srv) {
    if (!srv || srv.authType !== 'oauth2') return false;
    const auth = srv.auth || {};
    if (auth.grantType === 'client_credentials') return false;
    const st = String(srv.status || '').toLowerCase();
    return auth.state === 'not_authorized' || auth.state === 'expired' || st === 'auth_required' || st === 'unauthorized';
  }

  function buildToolRowElement(srv, tool, { showSchemaToggle = false } = {}) {
    const tRow = document.createElement('div');
    tRow.className = 'eco-tool-row';

    const tInfo = document.createElement('div');
    tInfo.className = 'eco-tool-info';
    const tName = document.createElement('div');
    tName.className = 'eco-tool-name eco-mono';
    tName.textContent = tool.name || '';
    const tDesc = document.createElement('div');
    tDesc.className = 'eco-tool-desc';
    tDesc.textContent = tool.description || 'Tool eksternal MCP';
    tInfo.append(tName, tDesc);

    if (showSchemaToggle && tool.inputSchema && typeof tool.inputSchema === 'object') {
      const details = document.createElement('details');
      details.className = 'eco-tool-schema-details';
      const summary = document.createElement('summary');
      summary.textContent = 'Lihat inputSchema JSON';
      const pre = document.createElement('pre');
      pre.className = 'eco-schema-pre';
      pre.textContent = JSON.stringify(tool.inputSchema, null, 2);
      details.append(summary, pre);
      tInfo.appendChild(details);
    }

    const tCtrl = document.createElement('div');
    tCtrl.className = 'eco-tool-controls';

    const permSel = document.createElement('select');
    permSel.className = 'eco-tool-perm-select';
    permSel.setAttribute('aria-label', `Kebijakan izin untuk tool ${tool.name}`);
    const defPerm = String(srv.defaultPermission || 'ask').toLowerCase();
    const defLabel = defPerm === 'allow' ? 'Allow' : (defPerm === 'deny' ? 'Deny' : 'Ask');
    [
      { val: 'inherit', label: `Ikuti Default (${defLabel})` },
      { val: 'ask', label: 'Minta Izin (Ask)' },
      { val: 'allow', label: 'Izinkan Otomatis (Allow)' },
      { val: 'deny', label: 'Blokir (Deny)' }
    ].forEach((optDef) => {
      const o = document.createElement('option');
      o.value = optDef.val;
      o.textContent = optDef.label;
      permSel.appendChild(o);
    });
    const currentOverride = srv.toolPermissions && Object.prototype.hasOwnProperty.call(srv.toolPermissions, tool.name)
      ? srv.toolPermissions[tool.name]
      : '';
    permSel.value = currentOverride || 'inherit';
    permSel.addEventListener('change', async (e) => {
      e.stopPropagation();
      const prevVal = currentOverride || 'inherit';
      const nextVal = permSel.value;
      const r = await mcpApiRequest(`/api/mcp/servers/${encodeURIComponent(srv.id)}`, {
        method: 'PATCH',
        body: { toolPermissions: { [tool.name]: nextVal } }
      });
      if (!r.ok) {
        permSel.value = prevVal;
        bridge().showToast(r.data?.error || 'Gagal memperbarui izin tool.', 'error');
        return;
      }
      if (r.data?.server) upsertLocalMcpServer(r.data.server);
      bridge().showToast(`Izin tool "${tool.name}" diubah ke ${nextVal}.`, 'success');
      renderMcpServersList();
      refreshActiveDetailIfOpen();
    });

    const invokeBtn = document.createElement('button');
    invokeBtn.type = 'button';
    invokeBtn.className = 'btn-secondary small';
    invokeBtn.textContent = 'Test Tool';
    invokeBtn.setAttribute('aria-label', `Test Tool ${tool.name}`);
    invokeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openToolTestModal(srv, tool);
    });

    tCtrl.append(permSel, invokeBtn);
    tRow.append(tInfo, tCtrl);
    return tRow;
  }

  function renderMcpServersList() {
    const listEl = $('eco-mcp-servers-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    if (!eco.mcpServers.length) {
      listEl.innerHTML = '<div class="eco-empty">Belum ada MCP Server terdaftar. Klik "+ Tambah MCP Server", "Impor Registry", atau pasang plugin kategori MCP dari Plugin &amp; Ekstensi.</div>';
      return;
    }

    eco.mcpServers.forEach((srv) => {
      const card = document.createElement('article');
      card.className = `eco-mcp-card${srv.enabled ? '' : ' is-disabled'}`;
      card.setAttribute('data-mcp-id', srv.id);

      const head = document.createElement('div');
      head.className = 'eco-mcp-head';

      const titleGroup = document.createElement('div');
      titleGroup.className = 'eco-mcp-title-group';

      const nameRow = document.createElement('div');
      nameRow.className = 'eco-mcp-name-row';
      const h3 = document.createElement('h3');
      h3.textContent = srv.name || 'MCP Server';

      const statusMeta = getMcpStatusMeta(srv.status);
      const statusBadge = document.createElement('span');
      statusBadge.className = `eco-status-badge ${statusMeta.cls}`;
      statusBadge.textContent = statusMeta.label;
      nameRow.append(h3, statusBadge);

      const badgesRow = document.createElement('div');
      badgesRow.className = 'eco-mcp-badges';
      const transportBadge = document.createElement('span');
      transportBadge.className = 'eco-status-badge is-muted';
      transportBadge.textContent = MCP_TRANSPORT_LABELS[srv.transport] || srv.transport || 'HTTP';
      const authBadge = document.createElement('span');
      authBadge.className = `eco-status-badge ${srv.auth?.state === 'authorized' || srv.auth?.state === 'configured' ? 'is-info' : (srv.auth?.state === 'expired' || srv.auth?.state === 'not_authorized' ? 'is-warn' : 'is-muted')}`;
      const authStateSuffix = srv.authType === 'oauth2' && srv.auth?.state === 'authorized'
        ? ' · Terotorisasi'
        : (srv.authType === 'oauth2' && srv.auth?.state === 'expired' ? ' · Kedaluwarsa' : '');
      authBadge.textContent = `${MCP_AUTH_LABELS[srv.authType] || srv.authType || 'No Auth'}${authStateSuffix}`;
      const permBadge = document.createElement('span');
      permBadge.className = 'eco-status-badge is-muted';
      permBadge.textContent = `Default: ${(srv.defaultPermission || 'ask').toUpperCase()}`;
      badgesRow.append(transportBadge, authBadge, permBadge);
      if (!srv.enabled) {
        const offBadge = document.createElement('span');
        offBadge.className = 'eco-status-badge is-muted';
        offBadge.textContent = 'Nonaktif';
        badgesRow.appendChild(offBadge);
      }

      const targetLine = document.createElement('div');
      targetLine.className = 'eco-card-meta eco-mono';
      if (srv.transport === 'stdio') {
        targetLine.textContent = `${srv.command || ''} ${(srv.args || []).join(' ')}`.trim();
      } else if (srv.transport === 'stdio_gateway') {
        targetLine.textContent = `${srv.endpointUrl || ''}${srv.gatewayTarget ? `  [target: ${srv.gatewayTarget}]` : ''}`;
      } else {
        targetLine.textContent = srv.endpointUrl || '';
      }

      const tools = Array.isArray(srv.discoveredTools) ? srv.discoveredTools : [];
      const resources = Array.isArray(srv.discoveredResources) ? srv.discoveredResources : [];
      const prompts = Array.isArray(srv.discoveredPrompts) ? srv.discoveredPrompts : [];
      const errLogs = Array.isArray(srv.errorLog) ? srv.errorLog : [];

      const metaLine = document.createElement('div');
      metaLine.className = 'eco-mcp-meta-line';
      const metaParts = [
        `${tools.length} tool`,
        `${resources.length} resource`,
        `${prompts.length} prompt`
      ];
      if (srv.serverInfo?.name) {
        metaParts.push(`${srv.serverInfo.name}${srv.serverInfo.version ? ` v${srv.serverInfo.version}` : ''}`);
      }
      if (srv.protocolVersion) metaParts.push(`MCP ${srv.protocolVersion}`);
      if (srv.lastSyncedAt) metaParts.push(`Sync: ${formatMcpTimestamp(srv.lastSyncedAt)}`);
      if (errLogs.length) metaParts.push(`${errLogs.length} log error`);
      metaLine.textContent = metaParts.join(' · ');

      const statusMsg = document.createElement('div');
      statusMsg.className = 'eco-mcp-status-msg';
      const secretParts = [];
      if (srv.configuredHeaders?.length) secretParts.push(`${srv.configuredHeaders.length} Header`);
      if (srv.configuredEnvKeys?.length) secretParts.push(`${srv.configuredEnvKeys.length} Env Var`);
      statusMsg.textContent = [srv.statusMessage || '', secretParts.join(' · ')].filter(Boolean).join(' · ');

      titleGroup.append(nameRow, badgesRow, targetLine, metaLine);
      if (statusMsg.textContent) titleGroup.appendChild(statusMsg);

      const headActions = document.createElement('div');
      headActions.className = 'eco-mcp-actions';

      const switchLabel = document.createElement('label');
      switchLabel.className = 'switch';
      switchLabel.setAttribute('aria-label', `Aktifkan atau nonaktifkan ${srv.name}`);
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = Boolean(srv.enabled);
      cb.addEventListener('change', async (e) => {
        e.stopPropagation();
        const r = await mcpApiRequest(`/api/mcp/servers/${encodeURIComponent(srv.id)}`, {
          method: 'PATCH',
          body: { enabled: cb.checked }
        });
        if (!r.ok) {
          cb.checked = !cb.checked;
          bridge().showToast(r.data?.error || 'Gagal mengubah status MCP server.', 'error');
          return;
        }
        bridge().showToast(cb.checked ? `${srv.name} diaktifkan.` : `${srv.name} dinonaktifkan.`, 'success');
        if (r.data?.server) {
          upsertLocalMcpServer(r.data.server);
          renderMcpSummaryBar();
          renderMcpServersList();
          refreshActiveDetailIfOpen();
        } else {
          await loadMcpServers();
        }
      });
      const slider = document.createElement('span');
      slider.className = 'slider';
      switchLabel.append(cb, slider);
      headActions.appendChild(switchLabel);

      if (shouldShowOAuthConnectButton(srv)) {
        const oauthBtn = document.createElement('button');
        oauthBtn.type = 'button';
        oauthBtn.className = 'btn-primary small';
        oauthBtn.textContent = 'Hubungkan OAuth';
        oauthBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          startMcpOAuthFlow(srv.id, oauthBtn);
        });
        headActions.appendChild(oauthBtn);
      }

      const connected = isMcpConnected(srv);
      if (connected) {
        const syncBtn = document.createElement('button');
        syncBtn.type = 'button';
        syncBtn.className = 'btn-secondary small';
        syncBtn.textContent = 'Sync';
        syncBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          runMcpServerAction(srv.id, 'sync', syncBtn, 'Menyinkronkan...');
        });
        const reconnBtn = document.createElement('button');
        reconnBtn.type = 'button';
        reconnBtn.className = 'btn-secondary small';
        reconnBtn.textContent = 'Reconnect';
        reconnBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          runMcpServerAction(srv.id, 'reconnect', reconnBtn, 'Menyambung...');
        });
        const discBtn = document.createElement('button');
        discBtn.type = 'button';
        discBtn.className = 'btn-secondary small';
        discBtn.textContent = 'Putuskan';
        discBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          disconnectMcpServerUi(srv.id, false, discBtn);
        });
        headActions.append(syncBtn, reconnBtn, discBtn);
      } else {
        const testBtn = document.createElement('button');
        testBtn.type = 'button';
        testBtn.className = 'btn-primary small';
        testBtn.textContent = 'Hubungkan';
        testBtn.setAttribute('aria-label', `Hubungkan atau Uji Koneksi ${srv.name}`);
        testBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          runMcpServerAction(srv.id, 'connect', testBtn, 'Menghubungkan...');
        });
        headActions.appendChild(testBtn);
      }

      const detailBtn = document.createElement('button');
      detailBtn.type = 'button';
      detailBtn.className = 'btn-secondary small';
      detailBtn.textContent = 'Detail';
      detailBtn.setAttribute('aria-label', `Detail ${srv.name}`);
      detailBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openMcpServerDetail(srv.id, 'tools');
      });

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn-secondary small';
      editBtn.textContent = 'Edit';
      editBtn.setAttribute('aria-label', `Edit ${srv.name}`);
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openMcpServerModal(srv);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-danger small';
      delBtn.textContent = 'Hapus';
      delBtn.setAttribute('aria-label', `Hapus ${srv.name}`);
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        bridge().showConfirm(
          `Hapus MCP Server "${srv.name}"?`,
          'Semua kredensial terenkripsi, token OAuth, dan daftar tool untuk server ini akan dihapus.',
          async () => {
            const r = await mcpApiRequest(`/api/mcp/servers/${encodeURIComponent(srv.id)}`, { method: 'DELETE' });
            if (!r.ok) {
              bridge().showToast(r.data?.error || 'Gagal menghapus MCP server.', 'error');
              return;
            }
            bridge().showToast('MCP server dihapus.', 'success');
            if (eco.activeServerDetailId === srv.id) {
              eco.activeServerDetailId = '';
              bridge().closeModal('mcp-server-detail-modal');
            }
            await loadMcpServers();
          }
        );
      });

      headActions.append(detailBtn, editBtn, delBtn);
      head.append(titleGroup, headActions);
      card.appendChild(head);

      // Compact inline tools preview (first 5 tools)
      const toolsWrap = document.createElement('div');
      toolsWrap.className = 'eco-tools-wrap';

      if (tools.length === 0) {
        const emptyTools = document.createElement('div');
        emptyTools.className = 'eco-tools-empty';
        emptyTools.textContent = srv.status === 'connected_no_tools'
          ? 'Terhubung, tetapi server ini melaporkan 0 tool.'
          : 'Belum ada tool ditemukan. Klik "Hubungkan" untuk initialize dan sinkronisasi tools/list.';
        toolsWrap.appendChild(emptyTools);
      } else {
        const toolsHead = document.createElement('div');
        toolsHead.className = 'eco-tools-head';
        toolsHead.textContent = `Daftar Tool (${tools.length}) & Kebijakan Izin`;
        toolsWrap.appendChild(toolsHead);

        const previewLimit = 5;
        tools.slice(0, previewLimit).forEach((t) => {
          toolsWrap.appendChild(buildToolRowElement(srv, t, { showSchemaToggle: false }));
        });

        if (tools.length > previewLimit) {
          const moreRow = document.createElement('div');
          moreRow.className = 'eco-tools-more';
          const moreBtn = document.createElement('button');
          moreBtn.type = 'button';
          moreBtn.className = 'btn-secondary small';
          moreBtn.textContent = `Lihat semua ${tools.length} tool di Detail`;
          moreBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            openMcpServerDetail(srv.id, 'tools');
          });
          moreRow.appendChild(moreBtn);
          toolsWrap.appendChild(moreRow);
        }
      }

      card.appendChild(toolsWrap);
      listEl.appendChild(card);
    });
  }

  async function runMcpServerAction(serverId, action, btnEl = null, loadingLabel = 'Memproses...') {
    const origText = btnEl ? btnEl.textContent : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = loadingLabel;
    }
    try {
      const r = await mcpApiRequest(`/api/mcp/servers/${encodeURIComponent(serverId)}/${action}`, {
        method: 'POST',
        body: {}
      });
      if (r.data?.server) upsertLocalMcpServer(r.data.server);
      if (!r.ok) {
        const msg = r.data?.error || r.data?.statusMessage || `Aksi MCP "${action}" gagal.`;
        bridge().showToast(msg, 'error');
      } else {
        const toolCount = Array.isArray(r.data?.tools) ? r.data.tools.length : 0;
        const resCount = Array.isArray(r.data?.resources) ? r.data.resources.length : 0;
        const promptCount = Array.isArray(r.data?.prompts) ? r.data.prompts.length : 0;
        bridge().showToast(
          r.data?.statusMessage || `Berhasil (${toolCount} tool, ${resCount} resource, ${promptCount} prompt).`,
          'success'
        );
      }
    } catch (err) {
      bridge().showToast(err.message || `Aksi MCP "${action}" gagal.`, 'error');
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = origText;
      }
      await loadMcpServers();
    }
  }

  async function disconnectMcpServerUi(serverId, revokeAuth = false, btnEl = null) {
    const origText = btnEl ? btnEl.textContent : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = revokeAuth ? 'Mencabut...' : 'Memutus...';
    }
    try {
      const r = await mcpApiRequest(`/api/mcp/servers/${encodeURIComponent(serverId)}/disconnect`, {
        method: 'POST',
        body: { revokeAuth: Boolean(revokeAuth) }
      });
      if (!r.ok) {
        bridge().showToast(r.data?.error || 'Gagal memutus koneksi MCP server.', 'error');
      } else {
        bridge().showToast(revokeAuth ? 'Koneksi diputus dan token dicabut.' : 'Koneksi MCP server diputus.', 'success');
      }
    } catch (err) {
      bridge().showToast(err.message || 'Gagal memutus koneksi MCP server.', 'error');
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = origText;
      }
      await loadMcpServers();
    }
  }

  // -------------------------------------------------------------------------
  // MCP Server Detail Modal (Tools, Resources, Prompts, Logs, Config)
  // -------------------------------------------------------------------------

  async function openMcpServerDetail(serverId, initialTab = 'tools') {
    eco.activeServerDetailId = serverId;
    eco.activeServerDetailTab = initialTab || 'tools';
    eco.detailToolSearch = '';

    let srv = findMcpServer(serverId);
    if (srv) {
      renderMcpServerDetail(srv);
      bridge().openModal('mcp-server-detail-modal');
    }

    const r = await mcpApiRequest(`/api/mcp/servers/${encodeURIComponent(serverId)}`);
    if (r.ok && r.data?.server) {
      srv = r.data.server;
      upsertLocalMcpServer(srv);
      renderMcpSummaryBar();
      renderMcpServersList();
      renderMcpServerDetail(srv);
      if ($('mcp-server-detail-modal')?.classList.contains('hidden')) {
        bridge().openModal('mcp-server-detail-modal');
      }
    } else if (!srv) {
      bridge().showToast(r.data?.error || 'Detail MCP server tidak ditemukan.', 'error');
    }
  }

  function switchMcpDetailTab(tab) {
    eco.activeServerDetailTab = tab || 'tools';
    const srv = findMcpServer(eco.activeServerDetailId);
    if (srv) renderMcpServerDetail(srv);
  }

  function renderMcpServerDetail(srv) {
    const titleEl = $('mcp-detail-title');
    const subEl = $('mcp-detail-subtitle');
    const bodyEl = $('mcp-detail-body');
    const actionsEl = $('mcp-detail-actions');
    if (!titleEl || !bodyEl || !actionsEl) return;

    const statusMeta = getMcpStatusMeta(srv.status);
    titleEl.textContent = srv.name || 'Detail MCP Server';
    if (subEl) {
      subEl.textContent = `${statusMeta.label} · ${MCP_TRANSPORT_LABELS[srv.transport] || srv.transport} · ${MCP_AUTH_LABELS[srv.authType] || srv.authType}`;
    }

    const tools = Array.isArray(srv.discoveredTools) ? srv.discoveredTools : [];
    const resources = Array.isArray(srv.discoveredResources) ? srv.discoveredResources : [];
    const prompts = Array.isArray(srv.discoveredPrompts) ? srv.discoveredPrompts : [];
    const logs = Array.isArray(srv.errorLog) ? srv.errorLog : [];

    const tabLabels = {
      tools: `Tools (${tools.length})`,
      resources: `Resources (${resources.length})`,
      prompts: `Prompts (${prompts.length})`,
      logs: `Log Error (${logs.length})`,
      config: 'Konfigurasi'
    };
    document.querySelectorAll('#mcp-detail-tabs .eco-mcp-detail-tab').forEach((btn) => {
      const t = btn.getAttribute('data-mcp-detail-tab');
      const active = t === eco.activeServerDetailTab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      if (tabLabels[t]) btn.textContent = tabLabels[t];
    });

    bodyEl.innerHTML = '';

    if (eco.activeServerDetailTab === 'tools') {
      const bar = document.createElement('div');
      bar.className = 'eco-mcp-perm-bar';

      const searchInput = document.createElement('input');
      searchInput.type = 'search';
      searchInput.className = 'search-input';
      searchInput.placeholder = 'Cari nama atau deskripsi tool...';
      searchInput.value = eco.detailToolSearch || '';
      searchInput.setAttribute('aria-label', 'Cari tool MCP');

      const defWrap = document.createElement('label');
      defWrap.className = 'eco-mcp-inline-field';
      const defSpan = document.createElement('span');
      defSpan.textContent = 'Izin Default:';
      const defSel = document.createElement('select');
      defSel.className = 'eco-tool-perm-select';
      [
        { val: 'ask', label: 'Ask (Minta Izin)' },
        { val: 'allow', label: 'Allow (Otomatis)' },
        { val: 'deny', label: 'Deny (Blokir)' }
      ].forEach((o) => {
        const opt = document.createElement('option');
        opt.value = o.val;
        opt.textContent = o.label;
        defSel.appendChild(opt);
      });
      defSel.value = srv.defaultPermission || 'ask';
      defSel.addEventListener('change', async () => {
        const r = await mcpApiRequest(`/api/mcp/servers/${encodeURIComponent(srv.id)}`, {
          method: 'PATCH',
          body: { defaultPermission: defSel.value }
        });
        if (!r.ok) {
          defSel.value = srv.defaultPermission || 'ask';
          bridge().showToast(r.data?.error || 'Gagal memperbarui izin default.', 'error');
          return;
        }
        if (r.data?.server) upsertLocalMcpServer(r.data.server);
        bridge().showToast(`Izin default diubah ke ${defSel.value.toUpperCase()}.`, 'success');
        renderMcpServersList();
        refreshActiveDetailIfOpen();
      });
      defWrap.append(defSpan, defSel);
      bar.append(searchInput, defWrap);
      bodyEl.appendChild(bar);

      const listWrap = document.createElement('div');
      listWrap.className = 'eco-form-stack';
      const renderFiltered = () => {
        listWrap.innerHTML = '';
        const q = String(eco.detailToolSearch || '').trim().toLowerCase();
        const filtered = q
          ? tools.filter((t) => `${t.name || ''} ${t.description || ''}`.toLowerCase().includes(q))
          : tools;
        if (!filtered.length) {
          listWrap.innerHTML = `<div class="eco-empty">${tools.length ? 'Tidak ada tool yang cocok dengan pencarian.' : 'Belum ada tool ditemukan. Klik "Sync" atau "Hubungkan".'}</div>`;
          return;
        }
        filtered.forEach((t) => listWrap.appendChild(buildToolRowElement(srv, t, { showSchemaToggle: true })));
      };
      searchInput.addEventListener('input', () => {
        eco.detailToolSearch = searchInput.value;
        renderFiltered();
      });
      renderFiltered();
      bodyEl.appendChild(listWrap);
    } else if (eco.activeServerDetailTab === 'resources') {
      if (!resources.length) {
        bodyEl.innerHTML = '<div class="eco-empty">Server ini belum melaporkan resource MCP (resources/list kosong atau tidak didukung).</div>';
      } else {
        resources.forEach((resItem) => {
          const row = document.createElement('div');
          row.className = 'eco-tool-row eco-mcp-stack-row';
          const top = document.createElement('div');
          top.className = 'eco-mcp-row-top';
          const info = document.createElement('div');
          info.className = 'eco-tool-info';
          const nameEl = document.createElement('div');
          nameEl.className = 'eco-tool-name eco-mono';
          nameEl.textContent = resItem.name || resItem.uri || 'Resource';
          const uriEl = document.createElement('div');
          uriEl.className = 'eco-tool-desc eco-mono';
          uriEl.textContent = [resItem.uri || '', resItem.mimeType || ''].filter(Boolean).join(' · ');
          info.append(nameEl, uriEl);
          if (resItem.description) {
            const desc = document.createElement('div');
            desc.className = 'eco-tool-desc';
            desc.textContent = resItem.description;
            info.appendChild(desc);
          }

          const readBtn = document.createElement('button');
          readBtn.type = 'button';
          readBtn.className = 'btn-secondary small';
          readBtn.textContent = 'Baca';
          const preview = document.createElement('pre');
          preview.className = 'eco-mcp-preview-pre hidden';

          readBtn.addEventListener('click', async () => {
            readBtn.disabled = true;
            readBtn.textContent = 'Membaca...';
            const r = await mcpApiRequest(`/api/mcp/servers/${encodeURIComponent(srv.id)}/resources/read`, {
              method: 'POST',
              body: { uri: resItem.uri }
            });
            readBtn.disabled = false;
            readBtn.textContent = 'Baca';
            preview.classList.remove('hidden');
            if (!r.ok) {
              preview.textContent = r.data?.error || 'Gagal membaca resource.';
              bridge().showToast(r.data?.error || 'Gagal membaca resource.', 'error');
            } else {
              preview.textContent = JSON.stringify(r.data?.contents ?? r.data, null, 2);
            }
          });

          top.append(info, readBtn);
          row.append(top, preview);
          bodyEl.appendChild(row);
        });
      }
    } else if (eco.activeServerDetailTab === 'prompts') {
      if (!prompts.length) {
        bodyEl.innerHTML = '<div class="eco-empty">Server ini belum melaporkan prompt MCP (prompts/list kosong atau tidak didukung).</div>';
      } else {
        prompts.forEach((pItem) => {
          const row = document.createElement('div');
          row.className = 'eco-tool-row eco-mcp-stack-row';
          const top = document.createElement('div');
          top.className = 'eco-mcp-row-top';
          const info = document.createElement('div');
          info.className = 'eco-tool-info';
          const nameEl = document.createElement('div');
          nameEl.className = 'eco-tool-name eco-mono';
          nameEl.textContent = pItem.name || 'Prompt';
          const desc = document.createElement('div');
          desc.className = 'eco-tool-desc';
          desc.textContent = pItem.description || 'Prompt template MCP';
          info.append(nameEl, desc);

          const getBtn = document.createElement('button');
          getBtn.type = 'button';
          getBtn.className = 'btn-secondary small';
          getBtn.textContent = 'Ambil Prompt';
          top.append(info, getBtn);
          row.appendChild(top);

          const argInputs = {};
          const pArgs = Array.isArray(pItem.arguments) ? pItem.arguments : [];
          if (pArgs.length) {
            const argsWrap = document.createElement('div');
            argsWrap.className = 'eco-form-grid';
            pArgs.forEach((argDef) => {
              const lbl = document.createElement('label');
              lbl.className = 'eco-field';
              const sp = document.createElement('span');
              sp.textContent = `${argDef.name || 'arg'}${argDef.required ? ' *' : ''}`;
              const inp = document.createElement('input');
              inp.type = 'text';
              inp.className = 'search-input eco-mono';
              inp.placeholder = argDef.description || argDef.name || '';
              argInputs[argDef.name] = inp;
              lbl.append(sp, inp);
              argsWrap.appendChild(lbl);
            });
            row.appendChild(argsWrap);
          }

          const preview = document.createElement('pre');
          preview.className = 'eco-mcp-preview-pre hidden';
          row.appendChild(preview);

          getBtn.addEventListener('click', async () => {
            const argsPayload = {};
            for (const [k, inp] of Object.entries(argInputs)) {
              if (k && inp.value !== '') argsPayload[k] = inp.value;
            }
            getBtn.disabled = true;
            getBtn.textContent = 'Mengambil...';
            const r = await mcpApiRequest(`/api/mcp/servers/${encodeURIComponent(srv.id)}/prompts/${encodeURIComponent(pItem.name)}/get`, {
              method: 'POST',
              body: { args: argsPayload }
            });
            getBtn.disabled = false;
            getBtn.textContent = 'Ambil Prompt';
            preview.classList.remove('hidden');
            if (!r.ok) {
              preview.textContent = r.data?.error || 'Gagal mengambil prompt.';
              bridge().showToast(r.data?.error || 'Gagal mengambil prompt.', 'error');
            } else {
              preview.textContent = JSON.stringify({
                description: r.data?.description || '',
                messages: r.data?.messages || []
              }, null, 2);
            }
          });

          bodyEl.appendChild(row);
        });
      }
    } else if (eco.activeServerDetailTab === 'logs') {
      if (!logs.length) {
        bodyEl.innerHTML = '<div class="eco-empty">Tidak ada catatan error untuk server ini.</div>';
      } else {
        const logActions = document.createElement('div');
        logActions.className = 'eco-mcp-inline-actions';
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'btn-secondary small';
        clearBtn.textContent = 'Bersihkan Log';
        clearBtn.addEventListener('click', async () => {
          clearBtn.disabled = true;
          const r = await mcpApiRequest(`/api/mcp/servers/${encodeURIComponent(srv.id)}`, {
            method: 'PATCH',
            body: { clearErrorLog: true }
          });
          clearBtn.disabled = false;
          if (!r.ok) {
            bridge().showToast(r.data?.error || 'Gagal membersihkan log.', 'error');
            return;
          }
          if (r.data?.server) upsertLocalMcpServer(r.data.server);
          bridge().showToast('Log error dibersihkan.', 'success');
          renderMcpServersList();
          refreshActiveDetailIfOpen();
        });
        logActions.appendChild(clearBtn);
        bodyEl.appendChild(logActions);

        const list = document.createElement('div');
        list.className = 'eco-mcp-log-list';
        logs.forEach((entry) => {
          const item = document.createElement('div');
          item.className = 'eco-mcp-log-item';
          const meta = document.createElement('div');
          meta.className = 'eco-mcp-log-meta eco-mono';
          meta.textContent = [
            formatMcpTimestamp(entry.at),
            entry.code || 'mcp_error',
            entry.status ? `HTTP ${entry.status}` : ''
          ].filter(Boolean).join(' · ');
          const msg = document.createElement('div');
          msg.className = 'eco-mcp-log-msg';
          msg.textContent = entry.message || '';
          item.append(meta, msg);
          list.appendChild(item);
        });
        bodyEl.appendChild(list);
      }
    } else if (eco.activeServerDetailTab === 'config') {
      const grid = document.createElement('div');
      grid.className = 'eco-mcp-detail-grid';
      const addKv = (label, value, mono = false) => {
        const box = document.createElement('div');
        box.className = 'eco-mcp-detail-kv';
        const k = document.createElement('span');
        k.className = 'eco-mcp-detail-k';
        k.textContent = label;
        const v = document.createElement('div');
        v.className = `eco-mcp-detail-v${mono ? ' eco-mono' : ''}`;
        v.textContent = value || '—';
        box.append(k, v);
        grid.appendChild(box);
      };

      addKv('ID Server', srv.id, true);
      addKv('Status', statusMeta.label);
      addKv('Transport', MCP_TRANSPORT_LABELS[srv.transport] || srv.transport);
      addKv('Protokol MCP', srv.protocolVersion || '—', true);
      addKv('Server Info', srv.serverInfo?.name ? `${srv.serverInfo.name}${srv.serverInfo.version ? ` v${srv.serverInfo.version}` : ''}` : '—');
      addKv('Sesi Aktif', srv.hasSession ? `Ya (${srv.sessionHint || '••••'})` : 'Tidak', true);
      if (srv.transport === 'stdio') {
        addKv('Command', `${srv.command || ''} ${(srv.args || []).join(' ')}`.trim(), true);
      } else {
        addKv('Endpoint URL', srv.endpointUrl || '—', true);
        if (srv.gatewayTarget) addKv('Gateway Target', srv.gatewayTarget, true);
      }
      addKv('Autentikasi', `${MCP_AUTH_LABELS[srv.authType] || srv.authType} (${srv.auth?.state || 'none'})`);
      addKv('Terakhir Terhubung', formatMcpTimestamp(srv.lastConnectedAt));
      addKv('Terakhir Sync', formatMcpTimestamp(srv.lastSyncedAt));
      addKv('Header Tambahan', (srv.configuredHeaders || []).map((h) => h.key).join(', ') || 'Tidak ada', true);
      addKv('Env Vars', (srv.configuredEnvKeys || []).map((e) => e.key).join(', ') || 'Tidak ada', true);
      bodyEl.appendChild(grid);

      if (srv.authType === 'oauth2' || (srv.authType === 'custom' && srv.auth?.mode === 'token_exchange')) {
        const oauthBox = document.createElement('div');
        oauthBox.className = 'eco-mcp-oauth-box';
        const heading = document.createElement('strong');
        heading.textContent = srv.authType === 'oauth2' ? 'Kontrol OAuth 2.0' : 'Kontrol Token Exchange';
        const info = document.createElement('p');
        info.className = 'eco-field-hint';
        if (srv.authType === 'oauth2') {
          const parts = [
            `Grant: ${srv.auth?.grantType || 'authorization_code'}`,
            `Client ID: ${srv.auth?.clientId || 'belum diisi'}`,
            `Client Secret: ${srv.auth?.hasClientSecret ? 'tersimpan (terenkripsi)' : 'tidak ada'}`,
            `Access Token: ${srv.auth?.hasAccessToken ? (srv.auth?.tokenExpired ? 'kedaluwarsa' : 'aktif') : 'belum ada'}`,
            `Refresh Token: ${srv.auth?.hasRefreshToken ? 'tersedia' : 'tidak ada'}`
          ];
          if (srv.auth?.expiresAt) parts.push(`Exp: ${formatMcpTimestamp(srv.auth.expiresAt)}`);
          info.textContent = parts.join(' · ');
        } else {
          info.textContent = `Access Token: ${srv.auth?.hasAccessToken ? (srv.auth?.tokenExpired ? 'kedaluwarsa' : 'aktif') : 'belum ada'}${srv.auth?.expiresAt ? ` · Exp: ${formatMcpTimestamp(srv.auth.expiresAt)}` : ''}`;
        }

        const btnRow = document.createElement('div');
        btnRow.className = 'eco-mcp-inline-actions';
        if (srv.authType === 'oauth2') {
          const discBtn = document.createElement('button');
          discBtn.type = 'button';
          discBtn.className = 'btn-secondary small';
          discBtn.textContent = 'Auto-Discover OAuth';
          discBtn.addEventListener('click', async () => {
            discBtn.disabled = true;
            const r = await mcpApiRequest(`/api/mcp/servers/${encodeURIComponent(srv.id)}/oauth/discover`, {
              method: 'POST',
              body: { applyToServer: true }
            });
            discBtn.disabled = false;
            if (!r.ok) {
              bridge().showToast(r.data?.error || 'Auto-discover OAuth gagal.', 'error');
              return;
            }
            if (r.data?.server) upsertLocalMcpServer(r.data.server);
            bridge().showToast('Metadata OAuth ditemukan dan diterapkan.', 'success');
            renderMcpServersList();
            refreshActiveDetailIfOpen();
          });
          btnRow.appendChild(discBtn);

          const regBtn = document.createElement('button');
          regBtn.type = 'button';
          regBtn.className = 'btn-secondary small';
          regBtn.textContent = 'Daftar Client (DCR)';
          regBtn.addEventListener('click', async () => {
            regBtn.disabled = true;
            const r = await mcpApiRequest(`/api/mcp/servers/${encodeURIComponent(srv.id)}/oauth/register`, {
              method: 'POST',
              body: {}
            });
            regBtn.disabled = false;
            if (!r.ok) {
              bridge().showToast(r.data?.error || 'Dynamic Client Registration gagal.', 'error');
              return;
            }
            if (r.data?.server) upsertLocalMcpServer(r.data.server);
            bridge().showToast(`Client OAuth terdaftar (${r.data?.clientId || ''}).`, 'success');
            renderMcpServersList();
            refreshActiveDetailIfOpen();
          });
          btnRow.appendChild(regBtn);

          if (srv.auth?.grantType !== 'client_credentials') {
            const connOauthBtn = document.createElement('button');
            connOauthBtn.type = 'button';
            connOauthBtn.className = 'btn-primary small';
            connOauthBtn.textContent = srv.auth?.hasAccessToken ? 'Otorisasi Ulang OAuth' : 'Hubungkan OAuth';
            connOauthBtn.addEventListener('click', () => startMcpOAuthFlow(srv.id, connOauthBtn));
            btnRow.appendChild(connOauthBtn);
          }
        }

        const refreshTokBtn = document.createElement('button');
        refreshTokBtn.type = 'button';
        refreshTokBtn.className = 'btn-secondary small';
        refreshTokBtn.textContent = 'Refresh Token';
        refreshTokBtn.addEventListener('click', async () => {
          refreshTokBtn.disabled = true;
          const r = await mcpApiRequest(`/api/mcp/servers/${encodeURIComponent(srv.id)}/oauth/refresh`, {
            method: 'POST',
            body: {}
          });
          refreshTokBtn.disabled = false;
          if (!r.ok) {
            bridge().showToast(r.data?.error || 'Refresh token gagal.', 'error');
          } else {
            bridge().showToast('Token berhasil diperbarui.', 'success');
          }
          await loadMcpServers();
        });
        btnRow.appendChild(refreshTokBtn);

        const revokeBtn = document.createElement('button');
        revokeBtn.type = 'button';
        revokeBtn.className = 'btn-danger small';
        revokeBtn.textContent = 'Cabut Token & Putuskan';
        revokeBtn.addEventListener('click', () => disconnectMcpServerUi(srv.id, true, revokeBtn));
        btnRow.appendChild(revokeBtn);

        oauthBox.append(heading, info, btnRow);
        bodyEl.appendChild(oauthBox);
      }
    }

    // Footer actions
    actionsEl.innerHTML = '';
    const testBtn = document.createElement('button');
    testBtn.type = 'button';
    testBtn.className = 'btn-secondary small';
    testBtn.textContent = 'Uji Koneksi';
    testBtn.addEventListener('click', () => runMcpServerAction(srv.id, 'test', testBtn, 'Menguji...'));

    const syncBtn = document.createElement('button');
    syncBtn.type = 'button';
    syncBtn.className = 'btn-secondary small';
    syncBtn.textContent = 'Sync Tools';
    syncBtn.addEventListener('click', () => runMcpServerAction(srv.id, 'sync', syncBtn, 'Menyinkronkan...'));

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn-secondary small';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => {
      bridge().closeModal('mcp-server-detail-modal');
      openMcpServerModal(srv);
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn-primary small modal-close';
    closeBtn.setAttribute('data-close', 'mcp-server-detail-modal');
    closeBtn.textContent = 'Tutup';
    closeBtn.addEventListener('click', () => bridge().closeModal('mcp-server-detail-modal'));

    actionsEl.append(testBtn, syncBtn, editBtn, closeBtn);
  }

  // -------------------------------------------------------------------------
  // OAuth 2.0 Popup / External Flow
  // -------------------------------------------------------------------------

  function stopMcpOAuthPolling() {
    if (eco.oauthPollTimer) {
      clearInterval(eco.oauthPollTimer);
      eco.oauthPollTimer = null;
    }
  }

  function isTrustedMcpOAuthOrigin(origin) {
    if (!origin) return false;
    if (origin === window.location.origin) return true;
    try {
      const apiOrigin = new URL(bridge()?.apiUrl?.('') || window.location.origin, window.location.origin).origin;
      if (origin === apiOrigin) return true;
    } catch {}
    return false;
  }

  function handleMcpOAuthMessage(event) {
    const data = event?.data;
    if (!data || typeof data !== 'object' || data.source !== 'ocong-mcp-oauth') return;
    if (data.type !== 'MCP_OAUTH_SUCCESS' && data.type !== 'MCP_OAUTH_ERROR') return;
    if (!isTrustedMcpOAuthOrigin(event.origin)) return;
    if (!eco.oauthPopup || event.source !== eco.oauthPopup) return;

    stopMcpOAuthPolling();
    try { eco.oauthPopup.close(); } catch {}
    eco.oauthPopup = null;

    if (data.type === 'MCP_OAUTH_SUCCESS' && data.ok !== false) {
      const label = data.serverName ? ` "${data.serverName}"` : '';
      const suffix = data.connected ? ' dan terhubung.' : ' (klik Hubungkan untuk sync tool).';
      bridge()?.showToast?.(`Otorisasi OAuth MCP${label} berhasil${suffix}`, 'success');
      if (data.warning) bridge()?.showToast?.(String(data.warning), 'info');
    } else {
      bridge()?.showToast?.(String(data.error || 'Otorisasi OAuth MCP gagal.'), 'error');
    }
    loadMcpServers();
  }

  async function startMcpOAuthFlow(serverId, btnEl = null) {
    const isAndroid = Boolean(window.OcongHybrid?.isNative?.());
    let popup = null;
    if (!isAndroid) {
      try {
        popup = window.open('about:blank', 'ocong_mcp_oauth', 'width=560,height=700,resizable=yes,scrollbars=yes');
      } catch {
        popup = null;
      }
    }

    const origText = btnEl ? btnEl.textContent : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = 'Membuka OAuth...';
    }

    try {
      const r = await mcpApiRequest(`/api/mcp/servers/${encodeURIComponent(serverId)}/oauth/start`, {
        method: 'POST',
        credentials: 'include',
        body: {
          clientOrigin: window.location.origin,
          platform: isAndroid ? 'android' : 'web'
        }
      });

      if (!r.ok || !r.data?.url) {
        if (popup && !popup.closed) popup.close();
        bridge().showToast(r.data?.error || 'Gagal memulai alur OAuth MCP.', 'error');
        return;
      }

      let parsedAuthUrl = null;
      try {
        parsedAuthUrl = new URL(String(r.data.url));
      } catch {
        parsedAuthUrl = null;
      }
      const allowedProto = parsedAuthUrl && (
        parsedAuthUrl.protocol === 'https:' ||
        (parsedAuthUrl.protocol === 'http:' && isLocalLoopbackHostname(parsedAuthUrl.hostname))
      );
      if (!allowedProto) {
        if (popup && !popup.closed) popup.close();
        bridge().showToast('URL otorisasi OAuth tidak valid atau tidak aman.', 'error');
        return;
      }

      if (isAndroid && window.OcongHybrid?.app?.openExternalUrl) {
        await window.OcongHybrid.app.openExternalUrl(parsedAuthUrl.toString());
        bridge().showToast('Selesaikan otorisasi OAuth di browser lalu kembali ke aplikasi.', 'info');
        return;
      }

      if (!popup || popup.closed) {
        bridge().showToast('Popup OAuth diblokir oleh browser. Izinkan popup untuk situs ini lalu coba lagi.', 'error');
        return;
      }

      eco.oauthPopup = popup;
      popup.location.replace(parsedAuthUrl.toString());
      popup.focus?.();

      stopMcpOAuthPolling();
      eco.oauthPollTimer = setInterval(() => {
        if (!eco.oauthPopup || eco.oauthPopup.closed) {
          stopMcpOAuthPolling();
          eco.oauthPopup = null;
          loadMcpServers();
        }
      }, 400);
    } catch (err) {
      if (popup && !popup.closed) popup.close();
      bridge().showToast(err.message || 'Gagal memulai alur OAuth MCP.', 'error');
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = origText;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Add / Edit MCP Server Modal
  // -------------------------------------------------------------------------

  function appendKvRow(containerId, key = '', value = '', isMasked = false) {
    const container = $(containerId);
    if (!container) return;
    const row = document.createElement('div');
    row.className = 'eco-kv-row';

    const keyInput = document.createElement('input');
    keyInput.type = 'text';
    keyInput.className = 'search-input eco-mono';
    keyInput.placeholder = containerId.includes('header') ? 'X-Custom-Header' : 'API_TOKEN';
    keyInput.value = key;

    const valInput = document.createElement('input');
    valInput.type = isMasked ? 'text' : 'password';
    valInput.className = 'search-input eco-mono';
    valInput.autocomplete = 'new-password';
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

  function setSecretInputState(id, hasExisting, hint = '', emptyPlaceholder = '') {
    const inp = $(id);
    if (!inp) return;
    if (hasExisting) {
      inp.type = 'text';
      inp.value = '••••••••';
      inp.placeholder = hint ? `${hint} (biarkan jika tetap)` : '•••••••• (biarkan jika tetap)';
      inp.dataset.hasExisting = '1';
    } else {
      inp.type = 'password';
      inp.value = '';
      inp.placeholder = emptyPlaceholder;
      delete inp.dataset.hasExisting;
    }
  }

  function syncMcpTransportFields() {
    const transport = $('mcp-form-transport')?.value || 'streamable_http';
    const isStdio = transport === 'stdio';
    const isGateway = transport === 'stdio_gateway';
    $('mcp-form-http-group')?.classList.toggle('hidden', isStdio);
    $('mcp-form-gateway-group')?.classList.toggle('hidden', !isGateway);
    $('mcp-form-stdio-group')?.classList.toggle('hidden', !isStdio);
    $('mcp-form-auth-section')?.classList.toggle('hidden', isStdio);
  }

  function syncMcpAuthFields() {
    const authType = $('mcp-form-auth-type')?.value || 'none';
    $('mcp-auth-bearer-panel')?.classList.toggle('hidden', authType !== 'bearer');
    $('mcp-auth-apikey-panel')?.classList.toggle('hidden', authType !== 'api_key');
    $('mcp-auth-custom-headers-panel')?.classList.toggle('hidden', authType !== 'custom_headers');
    $('mcp-auth-oauth2-panel')?.classList.toggle('hidden', authType !== 'oauth2');
    $('mcp-auth-custom-panel')?.classList.toggle('hidden', authType !== 'custom');

    const placement = $('mcp-auth-apikey-placement')?.value || 'header';
    $('mcp-auth-apikey-header-row')?.classList.toggle('hidden', placement === 'query');
    $('mcp-auth-apikey-query-row')?.classList.toggle('hidden', placement !== 'query');

    const customMode = $('mcp-auth-custom-mode')?.value || 'static_header';
    $('mcp-auth-custom-exchange-group')?.classList.toggle('hidden', customMode !== 'token_exchange');
  }

  function openMcpServerModal(existingServer = null) {
    const isEdit = Boolean(existingServer && existingServer.id);
    const auth = existingServer?.auth || {};
    $('mcp-server-modal-title').textContent = isEdit ? `Edit ${existingServer.name}` : 'Tambah MCP Server';
    $('mcp-form-id').value = isEdit ? existingServer.id : '';
    $('mcp-form-name').value = isEdit ? (existingServer.name || '') : '';
    $('mcp-form-url').value = isEdit ? (existingServer.endpointUrl || '') : '';
    $('mcp-form-gateway-target').value = isEdit ? (existingServer.gatewayTarget || '') : '';
    $('mcp-form-command').value = isEdit ? (existingServer.command || '') : '';
    $('mcp-form-args').value = isEdit ? (existingServer.args || []).join(' ') : '';
    $('mcp-form-enabled').checked = isEdit ? Boolean(existingServer.enabled) : true;

    const transportSel = $('mcp-form-transport');
    const desiredTransport = isEdit ? (existingServer.transport || 'streamable_http') : 'streamable_http';
    bridge().syncSelectOptions?.(
      transportSel,
      [
        { value: 'streamable_http', label: 'Streamable HTTP (Direkomendasikan · Web & Serverless)' },
        { value: 'sse', label: 'SSE Legacy (Kompatibilitas · Web & Serverless)' },
        { value: 'stdio_gateway', label: 'stdio Gateway Self-Hosted (Jembatan HTTP ke stdio lokal)' },
        { value: 'stdio', label: 'Subprocess stdio (Node.js Linux Lokal)' }
      ],
      desiredTransport
    );
    syncSelectUi('mcp-form-transport', desiredTransport);
    syncSelectUi('mcp-form-default-perm', isEdit ? (existingServer.defaultPermission || 'ask') : 'ask');
    syncSelectUi('mcp-form-auth-type', isEdit ? (existingServer.authType || 'none') : 'none');

    // Auth panels reset / hydrate
    setSecretInputState('mcp-auth-bearer-token', Boolean(isEdit && auth.type === 'bearer' && auth.hasToken), auth.tokenHint || '', 'Masukkan token tanpa awalan Bearer');
    setSecretInputState('mcp-auth-apikey-value', Boolean(isEdit && auth.type === 'api_key' && auth.hasApiKey), auth.apiKeyHint || '', 'Masukkan API Key');
    syncSelectUi('mcp-auth-apikey-placement', (isEdit && auth.type === 'api_key' && auth.placement) || 'header');
    $('mcp-auth-apikey-header').value = (isEdit && auth.type === 'api_key' && auth.headerName) || 'X-API-Key';
    $('mcp-auth-apikey-prefix').value = (isEdit && auth.type === 'api_key' && auth.prefix) || '';
    $('mcp-auth-apikey-query').value = (isEdit && auth.type === 'api_key' && auth.queryParamName) || 'api_key';

    const authHeadersList = $('mcp-auth-headers-list');
    if (authHeadersList) authHeadersList.innerHTML = '';
    if (isEdit && auth.type === 'custom_headers' && Array.isArray(auth.headerKeys)) {
      auth.headerKeys.forEach((h) => appendKvRow('mcp-auth-headers-list', h.key, h.masked, true));
    }

    $('mcp-oauth-callback-url').value = getDefaultOAuthCallbackUrl();
    syncSelectUi('mcp-oauth-grant-type', (isEdit && auth.type === 'oauth2' && auth.grantType) || 'authorization_code');
    syncSelectUi('mcp-oauth-token-auth-method', (isEdit && auth.type === 'oauth2' && auth.tokenAuthMethod) || 'client_secret_post');
    $('mcp-oauth-auth-url').value = (isEdit && auth.type === 'oauth2' && auth.authorizationUrl) || '';
    $('mcp-oauth-token-url').value = (isEdit && auth.type === 'oauth2' && auth.tokenUrl) || '';
    $('mcp-oauth-reg-url').value = (isEdit && auth.type === 'oauth2' && auth.registrationUrl) || '';
    $('mcp-oauth-rev-url').value = (isEdit && auth.type === 'oauth2' && auth.revocationUrl) || '';
    $('mcp-oauth-client-id').value = (isEdit && auth.type === 'oauth2' && auth.clientId) || '';
    setSecretInputState('mcp-oauth-client-secret', Boolean(isEdit && auth.type === 'oauth2' && auth.hasClientSecret), auth.clientSecretHint || '', 'client_secret');
    $('mcp-oauth-scopes').value = (isEdit && auth.type === 'oauth2' && auth.scopes) || '';
    $('mcp-oauth-resource').value = (isEdit && auth.type === 'oauth2' && auth.resource) || '';
    $('mcp-oauth-use-pkce').checked = !(isEdit && auth.type === 'oauth2' && auth.usePkce === false);

    syncSelectUi('mcp-auth-custom-mode', (isEdit && auth.type === 'custom' && auth.mode) || 'static_header');
    $('mcp-auth-custom-header-name').value = (isEdit && auth.type === 'custom' && auth.headerName) || 'Authorization';
    $('mcp-auth-custom-template').value = (isEdit && auth.type === 'custom' && auth.valueTemplate) || 'Bearer {{token}}';
    setSecretInputState('mcp-auth-custom-token', Boolean(isEdit && auth.type === 'custom' && auth.hasToken), '', 'Opsional');
    setSecretInputState('mcp-auth-custom-secret', Boolean(isEdit && auth.type === 'custom' && auth.hasSecret), '', 'Opsional');
    $('mcp-auth-custom-exchange-url').value = (isEdit && auth.type === 'custom' && auth.exchangeUrl) || '';
    syncSelectUi('mcp-auth-custom-exchange-method', (isEdit && auth.type === 'custom' && auth.exchangeMethod) || 'POST');
    syncSelectUi('mcp-auth-custom-exchange-ct', (isEdit && auth.type === 'custom' && auth.exchangeContentType) || 'json');
    $('mcp-auth-custom-exchange-body').value = '';
    $('mcp-auth-custom-token-path').value = (isEdit && auth.type === 'custom' && auth.tokenJsonPath) || 'access_token';
    $('mcp-auth-custom-expires-path').value = (isEdit && auth.type === 'custom' && auth.expiresInJsonPath) || 'expires_in';

    const headersList = $('mcp-headers-list');
    const envList = $('mcp-env-list');
    if (headersList) headersList.innerHTML = '';
    if (envList) envList.innerHTML = '';

    if (isEdit) {
      (existingServer.configuredHeaders || []).forEach((h) => appendKvRow('mcp-headers-list', h.key, h.masked, true));
      (existingServer.configuredEnvKeys || []).forEach((e) => appendKvRow('mcp-env-list', e.key, e.masked, true));
    }

    syncMcpTransportFields();
    syncMcpAuthFields();
    bridge().openModal('mcp-server-modal');
  }

  function buildAuthConfigFromForm(authType, isEdit) {
    if (authType === 'bearer') {
      return { token: String($('mcp-auth-bearer-token')?.value || '').trim() };
    }
    if (authType === 'api_key') {
      return {
        apiKey: String($('mcp-auth-apikey-value')?.value || '').trim(),
        placement: $('mcp-auth-apikey-placement')?.value === 'query' ? 'query' : 'header',
        headerName: String($('mcp-auth-apikey-header')?.value || 'X-API-Key').trim(),
        prefix: String($('mcp-auth-apikey-prefix')?.value || '').trim(),
        queryParamName: String($('mcp-auth-apikey-query')?.value || 'api_key').trim()
      };
    }
    if (authType === 'custom_headers') {
      return { headers: collectKvObject('mcp-auth-headers-list') };
    }
    if (authType === 'oauth2') {
      return {
        grantType: $('mcp-oauth-grant-type')?.value === 'client_credentials' ? 'client_credentials' : 'authorization_code',
        tokenAuthMethod: $('mcp-oauth-token-auth-method')?.value || 'client_secret_post',
        authorizationUrl: String($('mcp-oauth-auth-url')?.value || '').trim(),
        tokenUrl: String($('mcp-oauth-token-url')?.value || '').trim(),
        registrationUrl: String($('mcp-oauth-reg-url')?.value || '').trim(),
        revocationUrl: String($('mcp-oauth-rev-url')?.value || '').trim(),
        clientId: String($('mcp-oauth-client-id')?.value || '').trim(),
        clientSecret: String($('mcp-oauth-client-secret')?.value || '').trim(),
        scopes: String($('mcp-oauth-scopes')?.value || '').trim(),
        resource: String($('mcp-oauth-resource')?.value || '').trim(),
        usePkce: Boolean($('mcp-oauth-use-pkce')?.checked)
      };
    }
    if (authType === 'custom') {
      const mode = $('mcp-auth-custom-mode')?.value === 'token_exchange' ? 'token_exchange' : 'static_header';
      const cfg = {
        mode,
        headerName: String($('mcp-auth-custom-header-name')?.value || 'Authorization').trim(),
        valueTemplate: String($('mcp-auth-custom-template')?.value || 'Bearer {{token}}').trim(),
        token: String($('mcp-auth-custom-token')?.value || '').trim(),
        secret: String($('mcp-auth-custom-secret')?.value || '').trim(),
        exchangeUrl: String($('mcp-auth-custom-exchange-url')?.value || '').trim(),
        exchangeMethod: $('mcp-auth-custom-exchange-method')?.value === 'GET' ? 'GET' : 'POST',
        exchangeContentType: $('mcp-auth-custom-exchange-ct')?.value === 'form' ? 'form' : 'json',
        tokenJsonPath: String($('mcp-auth-custom-token-path')?.value || 'access_token').trim(),
        expiresInJsonPath: String($('mcp-auth-custom-expires-path')?.value || 'expires_in').trim()
      };
      const rawBody = String($('mcp-auth-custom-exchange-body')?.value || '').trim();
      if (rawBody) {
        let parsed = null;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          throw new Error('Exchange Body JSON tidak valid.');
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Exchange Body harus berupa objek JSON.');
        }
        cfg.exchangeBody = parsed;
      } else if (!isEdit && mode === 'token_exchange') {
        cfg.exchangeBody = {};
      }
      return cfg;
    }
    return {};
  }

  async function discoverOAuthInForm() {
    const id = String($('mcp-form-id')?.value || '').trim();
    const endpointUrl = String($('mcp-form-url')?.value || '').trim();
    if (!endpointUrl) {
      bridge().showToast('Isi Endpoint URL MCP terlebih dahulu untuk auto-discover OAuth.', 'error');
      return;
    }
    const btn = $('mcp-oauth-discover-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Mencari metadata...';
    }
    try {
      const path = id ? `/api/mcp/servers/${encodeURIComponent(id)}/oauth/discover` : '/api/mcp/oauth/discover';
      const r = await mcpApiRequest(path, {
        method: 'POST',
        body: id ? { endpointUrl, applyToServer: false } : { endpointUrl }
      });
      if (!r.ok || !r.data?.metadata) {
        bridge().showToast(r.data?.error || 'Metadata OAuth tidak ditemukan di server tersebut.', 'error');
        return;
      }
      const m = r.data.metadata;
      if (m.authorizationUrl) $('mcp-oauth-auth-url').value = m.authorizationUrl;
      if (m.tokenUrl) $('mcp-oauth-token-url').value = m.tokenUrl;
      if (m.registrationUrl) $('mcp-oauth-reg-url').value = m.registrationUrl;
      if (m.revocationUrl) $('mcp-oauth-rev-url').value = m.revocationUrl;
      if (m.resource) $('mcp-oauth-resource').value = m.resource;
      if (!$('mcp-oauth-scopes').value.trim()) {
        const scopes = m.wwwAuthenticateScope || (Array.isArray(m.scopesSupported) ? m.scopesSupported.join(' ') : '');
        if (scopes) $('mcp-oauth-scopes').value = scopes;
      }
      bridge().showToast('Metadata OAuth berhasil ditemukan dan diisikan ke form.', 'success');
    } catch (err) {
      bridge().showToast(err.message || 'Gagal menjalankan auto-discover OAuth.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Auto-Discover OAuth (RFC 9728 / 8414)';
      }
    }
  }

  async function registerOAuthClientInForm() {
    const id = String($('mcp-form-id')?.value || '').trim();
    if (!id) {
      bridge().showToast('Simpan MCP server terlebih dahulu sebelum mendaftarkan client via DCR.', 'info');
      return;
    }
    const registrationUrl = String($('mcp-oauth-reg-url')?.value || '').trim();
    const btn = $('mcp-oauth-register-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Mendaftarkan...';
    }
    try {
      const r = await mcpApiRequest(`/api/mcp/servers/${encodeURIComponent(id)}/oauth/register`, {
        method: 'POST',
        body: {
          registrationUrl: registrationUrl || undefined,
          scope: String($('mcp-oauth-scopes')?.value || '').trim() || undefined,
          tokenAuthMethod: $('mcp-oauth-token-auth-method')?.value || 'none'
        }
      });
      if (!r.ok) {
        bridge().showToast(r.data?.error || 'Dynamic Client Registration gagal.', 'error');
        return;
      }
      if (r.data?.clientId) $('mcp-oauth-client-id').value = r.data.clientId;
      if (r.data?.hasClientSecret) setSecretInputState('mcp-oauth-client-secret', true, '', 'client_secret');
      if (r.data?.tokenAuthMethod) syncSelectUi('mcp-oauth-token-auth-method', r.data.tokenAuthMethod);
      if (r.data?.server) upsertLocalMcpServer(r.data.server);
      bridge().showToast(`Client OAuth terdaftar (${r.data?.clientId || ''}).`, 'success');
    } catch (err) {
      bridge().showToast(err.message || 'Dynamic Client Registration gagal.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Daftar Client (DCR)';
      }
    }
  }

  async function submitMcpServerForm(e) {
    e.preventDefault();
    const id = String($('mcp-form-id')?.value || '').trim();
    const isEdit = Boolean(id);
    const transport = $('mcp-form-transport')?.value || 'streamable_http';
    const isStdio = transport === 'stdio';
    const authType = isStdio ? 'none' : ($('mcp-form-auth-type')?.value || 'none');

    let authConfig = {};
    try {
      authConfig = isStdio ? {} : buildAuthConfigFromForm(authType, isEdit);
    } catch (err) {
      bridge().showToast(err.message || 'Konfigurasi autentikasi tidak valid.', 'error');
      return;
    }

    const payload = {
      name: String($('mcp-form-name')?.value || '').trim(),
      transport,
      endpointUrl: isStdio ? '' : String($('mcp-form-url')?.value || '').trim(),
      gatewayTarget: transport === 'stdio_gateway' ? String($('mcp-form-gateway-target')?.value || '').trim() : '',
      command: isStdio ? String($('mcp-form-command')?.value || '').trim() : '',
      args: isStdio ? String($('mcp-form-args')?.value || '').trim().split(/\s+/).filter(Boolean) : [],
      defaultPermission: $('mcp-form-default-perm')?.value || 'ask',
      authType,
      authConfig,
      headers: collectKvObject('mcp-headers-list'),
      env: collectKvObject('mcp-env-list'),
      enabled: Boolean($('mcp-form-enabled')?.checked)
    };

    const btn = $('mcp-form-save-btn');
    if (btn) btn.disabled = true;
    try {
      const r = await mcpApiRequest(id ? `/api/mcp/servers/${encodeURIComponent(id)}` : '/api/mcp/servers', {
        method: id ? 'PATCH' : 'POST',
        body: payload
      });
      if (!r.ok) {
        bridge().showToast(r.data?.error || 'Gagal menyimpan MCP server.', 'error');
        return;
      }
      bridge().showToast(
        id ? 'MCP server diperbarui.' : 'MCP server ditambahkan. Klik "Hubungkan" untuk sinkronisasi tool.',
        'success'
      );
      bridge().closeModal('mcp-server-modal');
      await loadMcpServers();
    } catch (err) {
      bridge().showToast(err.message || 'Gagal menyimpan MCP server.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // -------------------------------------------------------------------------
  // MCP Registry Importer Modal
  // -------------------------------------------------------------------------

  function openMcpRegistryModal() {
    eco.registryItems = [];
    if ($('mcp-registry-status')) $('mcp-registry-status').textContent = '';
    if ($('mcp-registry-list')) {
      $('mcp-registry-list').innerHTML = '<div class="eco-empty">Masukkan URL registry HTTPS atau tempel JSON untuk memuat daftar server.</div>';
    }
    bridge().openModal('mcp-registry-modal');
  }

  async function fetchMcpRegistry({ fromJson = false } = {}) {
    const statusEl = $('mcp-registry-status');
    const listEl = $('mcp-registry-list');
    const urlVal = String($('mcp-registry-url')?.value || '').trim();
    const jsonVal = String($('mcp-registry-json')?.value || '').trim();
    if (!fromJson && !urlVal) {
      bridge().showToast('Masukkan URL registry MCP HTTPS terlebih dahulu.', 'error');
      return;
    }
    if (fromJson && !jsonVal) {
      bridge().showToast('Tempel JSON registry MCP terlebih dahulu.', 'error');
      return;
    }
    if (statusEl) statusEl.textContent = 'Memuat dan memvalidasi entri registry...';
    const r = await mcpApiRequest('/api/mcp/registry/fetch', {
      method: 'POST',
      body: fromJson ? { registryJson: jsonVal } : { url: urlVal }
    });
    if (!r.ok) {
      const msg = r.data?.error || 'Gagal memuat registry MCP.';
      if (statusEl) statusEl.textContent = msg;
      if (listEl) listEl.innerHTML = `<div class="eco-empty">${escapeHtml(msg)}</div>`;
      bridge().showToast(msg, 'error');
      return;
    }
    eco.registryItems = Array.isArray(r.data?.items) ? r.data.items : [];
    const skipped = Number(r.data?.skippedCount || 0);
    if (statusEl) {
      statusEl.textContent = `Ditemukan ${eco.registryItems.length} server valid${skipped ? ` (${skipped} entri dilewati karena tidak valid/diblokir)` : ''}.`;
    }
    renderMcpRegistryItems();
  }

  function renderMcpRegistryItems() {
    const listEl = $('mcp-registry-list');
    if (!listEl) return;
    listEl.innerHTML = '';
    if (!eco.registryItems.length) {
      listEl.innerHTML = '<div class="eco-empty">Tidak ada entri server MCP yang valid pada registry tersebut.</div>';
      return;
    }

    eco.registryItems.forEach((item) => {
      const card = document.createElement('div');
      card.className = 'eco-mcp-registry-item';

      const info = document.createElement('div');
      info.className = 'eco-tool-info';
      const titleRow = document.createElement('div');
      titleRow.className = 'eco-mcp-name-row';
      const title = document.createElement('strong');
      title.textContent = item.name || 'MCP Server';
      const tBadge = document.createElement('span');
      tBadge.className = 'eco-status-badge is-muted';
      tBadge.textContent = MCP_TRANSPORT_LABELS[item.transport] || item.transport;
      titleRow.append(title, tBadge);
      if (item.version) {
        const vBadge = document.createElement('span');
        vBadge.className = 'eco-status-badge is-muted';
        vBadge.textContent = `v${item.version}`;
        titleRow.appendChild(vBadge);
      }

      const target = document.createElement('div');
      target.className = 'eco-card-meta eco-mono';
      target.textContent = item.transport === 'stdio'
        ? `${item.command || ''} ${(item.args || []).join(' ')}`.trim()
        : (item.endpointUrl || '');
      info.append(titleRow, target);

      if (item.description) {
        const desc = document.createElement('div');
        desc.className = 'eco-tool-desc';
        desc.textContent = item.description;
        info.appendChild(desc);
      }

      const hints = [];
      if (Array.isArray(item.requiredHeaderKeys) && item.requiredHeaderKeys.length) {
        hints.push(`Header diperlukan: ${item.requiredHeaderKeys.join(', ')}`);
      }
      if (Array.isArray(item.requiredEnvKeys) && item.requiredEnvKeys.length) {
        hints.push(`Env var diperlukan: ${item.requiredEnvKeys.join(', ')}`);
      }
      if (hints.length) {
        const hintEl = document.createElement('div');
        hintEl.className = 'eco-field-hint eco-mono';
        hintEl.textContent = hints.join(' · ');
        info.appendChild(hintEl);
      }

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'btn-secondary small';
      addBtn.textContent = 'Tambahkan (Nonaktif)';
      addBtn.addEventListener('click', async () => {
        addBtn.disabled = true;
        addBtn.textContent = 'Menambahkan...';
        const r = await mcpApiRequest('/api/mcp/servers', {
          method: 'POST',
          body: {
            name: item.name,
            transport: item.transport,
            endpointUrl: item.endpointUrl || '',
            gatewayTarget: item.gatewayTarget || '',
            command: item.command || '',
            args: Array.isArray(item.args) ? item.args : [],
            authType: 'none',
            defaultPermission: 'ask',
            enabled: false
          }
        });
        if (!r.ok) {
          addBtn.disabled = false;
          addBtn.textContent = 'Tambahkan (Nonaktif)';
          bridge().showToast(r.data?.error || 'Gagal menambahkan server dari registry.', 'error');
          return;
        }
        addBtn.textContent = 'Ditambahkan';
        bridge().showToast(`"${item.name}" ditambahkan (nonaktif, izin Ask). Lengkapi autentikasi sebelum mengaktifkan.`, 'success');
        await loadMcpServers();
      });

      card.append(info, addBtn);
      listEl.appendChild(card);
    });
  }

  // -------------------------------------------------------------------------
  // Interactive MCP Tool Test Runner Modal
  // -------------------------------------------------------------------------

  function buildJsonSkeletonFromSchema(schema) {
    if (!schema || typeof schema !== 'object' || !schema.properties || typeof schema.properties !== 'object') {
      return {};
    }
    const out = {};
    const requiredSet = new Set(Array.isArray(schema.required) ? schema.required : []);
    const entries = Object.entries(schema.properties);
    for (const [k, prop] of entries) {
      if (!requiredSet.has(k) && entries.length > 6) continue;
      if (prop && typeof prop === 'object') {
        if (prop.default !== undefined) out[k] = prop.default;
        else if (Array.isArray(prop.enum) && prop.enum.length > 0) out[k] = prop.enum[0];
        else if (prop.type === 'number' || prop.type === 'integer') out[k] = 0;
        else if (prop.type === 'boolean') out[k] = false;
        else if (prop.type === 'array') out[k] = [];
        else if (prop.type === 'object') out[k] = {};
        else out[k] = '';
      }
    }
    return out;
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

    const skeleton = buildJsonSkeletonFromSchema(tool.inputSchema);
    $('mcp-tool-args-input').value = Object.keys(skeleton).length ? JSON.stringify(skeleton, null, 2) : '{}';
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
      const r = await mcpApiRequest(
        `/api/mcp/servers/${encodeURIComponent(eco.activeToolTest.serverId)}/tools/${encodeURIComponent(eco.activeToolTest.tool.name)}/invoke`,
        {
          method: 'POST',
          body: { args: parsedArgs, confirmed }
        }
      );

      if (r.status === 409 && r.data?.confirmationRequired) {
        if (confirmBox) confirmBox.classList.remove('hidden');
        if ($('mcp-tool-confirm-text')) {
          $('mcp-tool-confirm-text').textContent = r.data.error || `Tool "${eco.activeToolTest.tool.name}" membutuhkan persetujuan eksplisit sebelum dijalankan.`;
        }
        return;
      }

      if (confirmBox) confirmBox.classList.add('hidden');
      if (resPre) {
        resPre.classList.remove('hidden');
        resPre.textContent = JSON.stringify(r.data, null, 2);
      }
      if (!r.ok) {
        bridge().showToast(r.data?.error || `Eksekusi tool gagal (${r.status})`, 'error');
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
    $('eco-mcp-refresh-btn')?.addEventListener('click', () => loadMcpServers());
    $('eco-mcp-registry-btn')?.addEventListener('click', () => openMcpRegistryModal());
    $('eco-mcp-add-btn')?.addEventListener('click', () => openMcpServerModal(null));

    document.querySelectorAll('.eco-tab[data-eco-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchPluginTab(btn.getAttribute('data-eco-tab')));
    });

    document.querySelectorAll('#mcp-detail-tabs .eco-mcp-detail-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchMcpDetailTab(btn.getAttribute('data-mcp-detail-tab')));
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
    $('mcp-form-auth-type')?.addEventListener('change', syncMcpAuthFields);
    $('mcp-auth-apikey-placement')?.addEventListener('change', syncMcpAuthFields);
    $('mcp-auth-custom-mode')?.addEventListener('change', syncMcpAuthFields);
    $('mcp-add-auth-header-btn')?.addEventListener('click', () => appendKvRow('mcp-auth-headers-list'));
    $('mcp-add-header-btn')?.addEventListener('click', () => appendKvRow('mcp-headers-list'));
    $('mcp-add-env-btn')?.addEventListener('click', () => appendKvRow('mcp-env-list'));
    $('mcp-oauth-copy-callback-btn')?.addEventListener('click', async () => {
      const val = String($('mcp-oauth-callback-url')?.value || getDefaultOAuthCallbackUrl());
      try {
        await bridge()?.copyToClipboard?.(val);
        bridge()?.showToast?.('Callback URL disalin.', 'success');
      } catch {
        bridge()?.showToast?.('Gagal menyalin callback URL.', 'error');
      }
    });
    $('mcp-oauth-discover-btn')?.addEventListener('click', discoverOAuthInForm);
    $('mcp-oauth-register-btn')?.addEventListener('click', registerOAuthClientInForm);
    $('mcp-server-form')?.addEventListener('submit', submitMcpServerForm);
    $('mcp-tool-run-btn')?.addEventListener('click', () => executeToolTest(false));
    $('mcp-tool-confirm-run-btn')?.addEventListener('click', () => executeToolTest(true));
    $('mcp-registry-fetch-btn')?.addEventListener('click', () => fetchMcpRegistry({ fromJson: false }));
    $('mcp-registry-parse-btn')?.addEventListener('click', () => fetchMcpRegistry({ fromJson: true }));

    window.addEventListener('message', handleMcpOAuthMessage);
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
    openMcpRegistryModal,
    closeEcosystemViews,
    refreshSlashCommands,
    attachSlashAutocomplete,
    createMcpConfirmCard,
    isEcosystemOpen: () => Boolean(eco.activeView)
  };
})();
