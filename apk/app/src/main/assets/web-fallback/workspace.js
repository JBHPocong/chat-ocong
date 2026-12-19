/* Chat Ocong — Dedicated AI Coding Workspace, CodeMirror 6, Codebase Intelligence, Live Preview, Agentic Coding & Command Palette */
(function () {
  'use strict';

  const getBridge = () => window.ChatOcongBridge;
  const $ = (id) => document.getElementById(id);

  const AGENT_STEPS_META = [
    { step: 1, title: '1. Analisis instruksi & target tugas' },
    { step: 2, title: '2. Indexing codebase & dependensi' },
    { step: 3, title: '3. Membaca file relevan (budget token)' },
    { step: 4, title: '4. Menyusun rencana eksekusi bertahap' },
    { step: 5, title: '5. Menghasilkan perubahan multi-file' },
    { step: 6, title: '6. Validasi path & keamanan patch' },
    { step: 7, title: '7. Tinjau Multi-file Diff (Approval)' },
    { step: 8, title: '8. Checkpoint & terapkan perubahan' },
    { step: 9, title: '9. Post-apply AI review & cek keamanan' },
    { step: 10, title: '10. Laporan akhir jujur' }
  ];

  const ws = {
    initialized: false,
    projects: [],
    localProjects: [],
    activeProject: null,
    nativeLocalProjectId: '',
    files: [],
    virtualFolders: new Set(),
    collapsedFolders: new Set(),
    openTabs: [], // [{ fileId, path, language, savedContent, draftContent, dirty }]
    activeFilePath: '',
    editor: null,
    suppressEditorChange: false,
    autosaveTimer: null,
    lastIndex: null,
    checkpoints: [],
    github: {
      connected: false,
      oauthAvailable: false,
      oauthConnecting: false,
      oauthError: '',
      account: null,
      repos: [],
      branches: [],
      selectedRepoFullName: '',
      selectedBranch: '',
      repoFilter: '',
      projectLink: null,
      busy: false,
      loadingBranches: false,
      statusSeq: 0,
      linkSeq: 0,
      reposSeq: 0,
      branchesSeq: 0,
      userSelectedBranchForRepo: '',
      userSelectedRepoProjectId: '',
      popup: null,
      pollTimer: null,
      closeGraceTimer: null
    },
    fileVersions: [],
    previewViewport: 'desktop',
    previewEntry: '',
    previewTimer: null,
    previewRaf: 0,
    phpRenderSeq: 0,
    frameMountSeq: 0,
    phpQuery: '',
    phpCookies: {},
    phpSessionStore: {},
    filesFingerprint: '',
    dirtyNonTabFiles: false,
    previewStale: false,
    staticBundleCache: { fp: '', importMapScript: '' },
    layout: 'split',
    prevNonFocusLayout: 'split',
    prevNonPreviewLayout: 'split',
    prevWorkbenchTab: 'preview',
    prevFocusBeforePreview: null,
    eventAbortController: null,
    explorerWidth: 268,
    workbenchWidth: 390,
    consoleHeight: 170,
    drawerHeight: 0,
    consoleTab: 'terminal',
    runtimeErrorCount: 0,
    terminal: {
      source: 'cloud', // 'cloud' | 'companion' | 'android-local'
      ws: null,
      projectId: '',
      connected: false,
      connecting: false,
      busy: false,
      cwd: '.',
      exitCode: 0,
      history: [],
      historyIndex: -1,
      historyDraft: '',
      unavailableMessage: '',
      sessionPromise: null,
      companion: {
        url: 'http://127.0.0.1:47910',
        token: '',
        sessionId: '',
        ws: null,
        connected: false,
        connecting: false,
        status: 'disconnected', // 'disconnected' | 'connecting' | 'connected' | 'permission_required'
        shellName: '',
        platform: '',
        ptyBackend: '',
        pollTimer: null,
        seq: 0,
        error: ''
      }
    },
    agentRunning: false,
    agentAbort: null,
    agentLastInstruction: '',
    agentLastCheckpointId: '',
    agentStepsStatus: {},
    cmdItems: [],
    cmdSelectedIndex: 0,
    fileFilter: '',
    clipboardFile: null,
    closedTabsHistory: [],
    navHistory: [],
    navHistoryIndex: -1,
    isNavigatingHistory: false,
    outlineExpanded: false,
    drawerCollapsed: true,
    drawerTab: 'problems',
    outputLogs: [],
    diagnosticsByPath: new Map(),
    activeDiagnostics: [],
    localRootHandle: null,
    zipImportState: null,
    renameContext: null,
    contextTabPath: '',
    contextExplorerItem: null,
    scProviders: [],
    editorPrefs: {
      lineNumbers: true,
      highlightActiveLine: true,
      indentGuides: true,
      minimap: true,
      stickyScroll: true,
      wordWrap: false,
      diagnostics: true,
      tabSize: 2,
      fontSize: 13
    }
  };

  function hasWorkspaceAccess() {
    return Boolean(getBridge()?.getUser?.());
  }

  function isNativeLocalBridgeAvailable() {
    return Boolean(
      window.OcongHybrid?.isNative?.() &&
      window.OcongHybrid?.hasCapability?.('localWorkspace') &&
      window.OcongHybrid?.localWorkspace
    );
  }

  function isNativeLocalProjectActive() {
    return Boolean(ws.activeProject?.isNativeLocal && ws.activeProject?.nativeProjectId);
  }

  function isDesktopLocalProjectActive() {
    return Boolean(ws.localRootHandle && ws.activeProject?.isLocal && !ws.activeProject?.isNativeLocal);
  }

  function isLocalProjectActive() {
    return isDesktopLocalProjectActive() || isNativeLocalProjectActive();
  }

  function canAccessLocalProjects() {
    return hasWorkspaceAccess() || isNativeLocalBridgeAvailable();
  }

  function formatBytesWs(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function normalizeClientFolderPath(rawPath) {
    const zipUtils = window.OcongCodeMirror?.zipUtils;
    if (zipUtils && typeof zipUtils.normalizeFolderPath === 'function') {
      return zipUtils.normalizeFolderPath(rawPath);
    }
    const clean = String(rawPath || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/');
    if (!clean || clean.includes('..') || /^[A-Za-z]:/.test(clean)) return null;
    return clean;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function flushPendingSelectSyncWs(selectEl, fromEventType) {
    const pending = selectEl?._ocongPendingSync;
    if (!pending) return;
    if (fromEventType === 'blur' && selectEl._ocongOpen) return;
    delete selectEl._ocongPendingSync;
    let nextDesired = pending.desiredValue;
    if (fromEventType === 'change') {
      const picked = String(selectEl.value ?? '');
      if (pending.items.some((it) => it.value === picked)) {
        nextDesired = picked;
      }
    }
    syncSelectOptions(selectEl, pending.items, nextDesired, {
      ...pending.opts,
      deferIfFocused: false,
      preserveValueIfFocused: false
    });
  }

  function syncSelectOptions(selectEl, items, desiredValue, opts = {}) {
    const bridgeFn = getBridge()?.syncSelectOptions;
    if (typeof bridgeFn === 'function') {
      return bridgeFn(selectEl, items, desiredValue, opts);
    }
    if (!selectEl) return false;
    const normalized = (Array.isArray(items) ? items : []).map((it) => ({
      value: String(it?.value ?? ''),
      label: String(it?.label ?? it?.text ?? it?.value ?? ''),
      disabled: Boolean(it?.disabled)
    }));
    const existingOpts = Array.from(selectEl.options || []);
    const sameList =
      existingOpts.length === normalized.length &&
      existingOpts.every((opt, i) =>
        opt.value === normalized[i].value &&
        opt.textContent === normalized[i].label &&
        Boolean(opt.disabled) === normalized[i].disabled
      );
    const isFocused = typeof document !== 'undefined' && (
      document.activeElement === selectEl ||
      Boolean(selectEl._ocongTrigger && document.activeElement === selectEl._ocongTrigger) ||
      Boolean(selectEl._ocongOpen)
    );
    const applyDesiredValue = () => {
      if (desiredValue === undefined) return;
      if (opts.preserveValueIfFocused && isFocused) return;
      const targetVal = String(desiredValue);
      const hasTarget = normalized.some((it) => it.value === targetVal);
      if ((hasTarget || opts.allowEmpty) && selectEl.value !== targetVal) {
        selectEl.value = targetVal;
      }
    };
    if (sameList) {
      if (selectEl._ocongPendingSync) delete selectEl._ocongPendingSync;
      applyDesiredValue();
      if (typeof selectEl._ocongSyncUi === 'function') selectEl._ocongSyncUi();
      return false;
    }
    if (opts.deferIfFocused && isFocused) {
      selectEl._ocongPendingSync = {
        items: normalized,
        desiredValue,
        opts: { ...opts, deferIfFocused: false }
      };
      if (!selectEl._ocongSyncFlushBound && typeof selectEl.addEventListener === 'function') {
        selectEl._ocongSyncFlushBound = true;
        selectEl.addEventListener('blur', () => flushPendingSelectSyncWs(selectEl, 'blur'));
        selectEl.addEventListener('change', () => flushPendingSelectSyncWs(selectEl, 'change'));
      }
      return false;
    }
    if (selectEl._ocongPendingSync) delete selectEl._ocongPendingSync;
    const doc = selectEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    for (let i = 0; i < normalized.length; i++) {
      const item = normalized[i];
      let opt = existingOpts[i];
      if (!opt) {
        if (!doc?.createElement) break;
        opt = doc.createElement('option');
        opt.value = item.value;
        opt.textContent = item.label;
        opt.disabled = item.disabled;
        selectEl.appendChild(opt);
      } else {
        if (opt.value !== item.value) opt.value = item.value;
        if (opt.textContent !== item.label) opt.textContent = item.label;
        if (Boolean(opt.disabled) !== item.disabled) opt.disabled = item.disabled;
      }
    }
    for (let i = existingOpts.length - 1; i >= normalized.length; i--) {
      if (typeof selectEl.remove === 'function') {
        selectEl.remove(i);
      } else if (existingOpts[i]?.parentNode === selectEl) {
        selectEl.removeChild(existingOpts[i]);
      }
    }
    applyDesiredValue();
    if (typeof selectEl._ocongSyncUi === 'function') selectEl._ocongSyncUi();
    return true;
  }

  function detectLangLabel(filePath) {
    const raw = String(filePath || '').trim();
    const base = (raw.split('/').pop() || '').toLowerCase();
    if (base === 'dockerfile' || base.startsWith('dockerfile.')) return 'dockerfile';
    if (base === 'makefile' || base === 'gnumakefile') return 'makefile';
    if (base === '.env' || base.startsWith('.env.')) return 'dotenv';
    const ext = base.includes('.') ? base.split('.').pop() : '';
    const map = {
      js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx',
      ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx',
      html: 'html', htm: 'html', vue: 'vue', svelte: 'svelte',
      css: 'css', scss: 'scss', sass: 'sass',
      json: 'json', md: 'markdown', markdown: 'markdown',
      py: 'python', sql: 'sql', sh: 'bash', bash: 'bash', zsh: 'bash',
      yml: 'yaml', yaml: 'yaml', toml: 'toml', ini: 'ini', conf: 'ini', env: 'dotenv', properties: 'properties',
      go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', kts: 'kotlin',
      cs: 'csharp', dart: 'dart', php: 'php', rb: 'ruby', swift: 'swift', lua: 'lua',
      c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', cc: 'cpp', cxx: 'cpp',
      xml: 'xml', svg: 'svg'
    };
    return map[ext] || ext || 'text';
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  // ---------------------------------------------------------------------------
  // Project & File Loaders
  // ---------------------------------------------------------------------------

  function mapNativeLocalProjectRecord(raw) {
    const rawId = String(raw?.id || '').trim();
    if (!rawId) return null;
    const isSaf = Boolean(raw?.safLinked || raw?.storageMode === 'SAF');
    return {
      id: `native-local:${rawId}`,
      nativeProjectId: rawId,
      name: String(raw?.name || 'Proyek Lokal'),
      entry_file: String(raw?.entryFile || raw?.entry_file || 'index.html'),
      template: String(raw?.template || 'web'),
      storageMode: String(raw?.storageMode || (isSaf ? 'SAF' : 'APP')),
      safLinked: isSaf,
      safPermissionMissing: Boolean(raw?.safPermissionMissing),
      file_count: Number(raw?.fileCount ?? raw?.file_count ?? 0),
      updated_at: raw?.updatedAt || raw?.updated_at || '',
      isLocal: true,
      isNativeLocal: true
    };
  }

  function getAllVisibleProjects() {
    return [...ws.localProjects, ...ws.projects];
  }

  async function refreshNativeLocalProjects() {
    if (!isNativeLocalBridgeAvailable()) {
      ws.localProjects = [];
      return [];
    }
    try {
      const res = await window.OcongHybrid.localWorkspace.listProjects();
      const rows = Array.isArray(res?.projects) ? res.projects : [];
      ws.localProjects = rows.map(mapNativeLocalProjectRecord).filter(Boolean);
    } catch {
      ws.localProjects = [];
    }
    return ws.localProjects;
  }

  async function refreshProjects(preferredId = '') {
    const bridge = getBridge();
    const hasCloudAuth = Boolean(bridge && (bridge.isAuthenticated?.() || bridge.getToken()) && hasWorkspaceAccess());
    await refreshNativeLocalProjects();

    if (hasCloudAuth) {
      try {
        const data = await bridge.apiFetch('/api/projects');
        ws.projects = Array.isArray(data.projects) ? data.projects : [];
      } catch (err) {
        if (!isNativeLocalBridgeAvailable()) {
          bridge?.showToast?.(err.message || 'Gagal memuat daftar proyek.', 'error');
        }
        ws.projects = [];
      }
    } else {
      ws.projects = [];
    }

    renderProjectDropdown();
    renderWorkspaceAccessState();

    const allProjects = getAllVisibleProjects();
    const targetId = preferredId || ws.activeProject?.id || allProjects[0]?.id || '';
    if (targetId && allProjects.some((p) => p.id === targetId)) {
      await loadProject(targetId);
    } else {
      ws.activeProject = null;
      ws.nativeLocalProjectId = '';
      ws.files = [];
      ws.openTabs = [];
      ws.activeFilePath = '';
      renderAllWorkspacePanels();
    }
  }

  async function loadNativeLocalProject(projectId) {
    const bridge = getBridge();
    const nativeId = String(projectId || '').replace(/^native-local:/, '');
    if (!nativeId || !isNativeLocalBridgeAvailable()) return;
    const isSwitchingProject = ws.activeProject?.id !== `native-local:${nativeId}`;
    try {
      await refreshNativeLocalProjects();
      const meta = ws.localProjects.find((p) => p.nativeProjectId === nativeId) || {
        id: `native-local:${nativeId}`,
        nativeProjectId: nativeId,
        name: 'Proyek Lokal',
        entry_file: 'index.html',
        storageMode: 'APP',
        safLinked: false,
        safPermissionMissing: false,
        file_count: 0,
        isLocal: true,
        isNativeLocal: true
      };
      const fileListRes = await window.OcongHybrid.localWorkspace.listFiles(nativeId);
      const rawFiles = Array.isArray(fileListRes?.files) ? fileListRes.files : [];
      const loadedFiles = [];
      for (const rf of rawFiles) {
        const relPath = String(rf?.path || '').trim();
        if (!relPath) continue;
        let content = '';
        try {
          const readRes = await window.OcongHybrid.localWorkspace.readFile(nativeId, relPath);
          content = typeof readRes?.content === 'string' ? readRes.content : '';
        } catch {
          content = '';
        }
        loadedFiles.push({
          id: `native-local-file:${rf.id || relPath}`,
          nativeFileId: rf.id || '',
          path: relPath,
          language: String(rf.language || detectLangLabel(relPath)),
          content,
          size_bytes: Number(rf.sizeBytes ?? content.length),
          isLocal: true,
          isNativeLocal: true
        });
      }
      loadedFiles.sort((a, b) => a.path.localeCompare(b.path));
      meta.file_count = loadedFiles.length;

      ws.localRootHandle = null;
      ws.nativeLocalProjectId = nativeId;
      ws.activeProject = meta;
      ws.files = loadedFiles;
      ws.virtualFolders = new Set();
      ws.dirtyNonTabFiles = false;
      ws.previewStale = false;
      ws.staticBundleCache = { fp: '', importMapScript: '' };
      if (isSwitchingProject) {
        ws.filesFingerprint = '';
        ws.phpCookies = {};
        ws.phpSessionStore = {};
        ws.phpQuery = '';
        ws.previewEntry = meta.entry_file || '';
        ws.navHistory = [];
        ws.navHistoryIndex = -1;
        ws.closedTabsHistory = [];
        ws.diagnosticsByPath.clear();
        ws.activeDiagnostics = [];
        const qInput = $('ws-php-query');
        if (qInput) qInput.value = '';
      }

      const byPath = new Map(ws.files.map((f) => [f.path, f]));
      ws.openTabs = ws.openTabs
        .filter((t) => byPath.has(t.path))
        .map((t) => {
          const fresh = byPath.get(t.path);
          return t.dirty
            ? { ...t, fileId: fresh.id }
            : { ...t, fileId: fresh.id, savedContent: fresh.content, draftContent: fresh.content, language: fresh.language };
        });

      const select = $('ws-project-select');
      if (select && ws.activeProject) select.value = ws.activeProject.id;

      if (ws.openTabs.length === 0 && ws.files.length > 0) {
        const entry = ws.files.find((f) => f.path === ws.activeProject?.entry_file) || ws.files[0];
        if (entry) openFileTab(entry.path);
      } else if (ws.activeFilePath && byPath.has(ws.activeFilePath)) {
        renderEditorForTab(ws.activeFilePath);
      } else if (ws.openTabs.length > 0) {
        renderEditorForTab(ws.openTabs[0].path);
      } else {
        ws.activeFilePath = '';
        renderEditorEmpty();
      }

      bridge?.setProjectChatContext?.(ws.activeProject.id, ws.activeProject.name, ws.activeFilePath);
      renderAllWorkspacePanels();
      updateNavButtons();
      renderProblemsDrawer();
      renderEditorOutline();
      renderSourceControlHook();
      updateEditorStatusbar();
      scheduleLivePreviewRender(true);
      if (ws.terminal.source === 'android-local') {
        updateTerminalStatusUI();
      }
    } catch (err) {
      bridge?.showToast?.(err?.message || 'Gagal membuka proyek lokal.', 'error');
    }
  }

  async function loadProject(projectId) {
    const bridge = getBridge();
    if (!projectId) return;
    if (String(projectId).startsWith('native-local:')) {
      await loadNativeLocalProject(projectId);
      return;
    }
    if (String(projectId).startsWith('local:') && isDesktopLocalProjectActive()) {
      await reloadLocalProjectFiles();
      return;
    }
    if (!bridge || !hasWorkspaceAccess()) return;
    ws.localRootHandle = null;
    ws.nativeLocalProjectId = '';
    const isSwitchingProject = ws.activeProject?.id !== projectId;
    try {
      const data = await bridge.apiFetch(`/api/projects/${encodeURIComponent(projectId)}`);
      ws.activeProject = data.project || null;
      ws.files = Array.isArray(data.files) ? data.files : [];
      ws.virtualFolders = new Set();
      ws.dirtyNonTabFiles = false;
      ws.previewStale = false;
      ws.staticBundleCache = { fp: '', importMapScript: '' };
      if (isSwitchingProject) {
        ws.filesFingerprint = '';
        ws.phpCookies = {};
        ws.phpSessionStore = {};
        ws.phpQuery = '';
        ws.previewEntry = '';
        ws.navHistory = [];
        ws.navHistoryIndex = -1;
        ws.closedTabsHistory = [];
        ws.diagnosticsByPath.clear();
        ws.activeDiagnostics = [];
        ws.github.userSelectedRepoProjectId = '';
        ws.github.userSelectedBranchForRepo = '';
        const qInput = $('ws-php-query');
        if (qInput) qInput.value = '';
      }

      // Reconcile open tabs with loaded files
      const byPath = new Map(ws.files.map((f) => [f.path, f]));
      ws.openTabs = ws.openTabs
        .filter((t) => byPath.has(t.path))
        .map((t) => {
          const fresh = byPath.get(t.path);
          return t.dirty
            ? { ...t, fileId: fresh.id }
            : { ...t, fileId: fresh.id, savedContent: fresh.content, draftContent: fresh.content, language: fresh.language };
        });

      const select = $('ws-project-select');
      if (select && ws.activeProject) select.value = ws.activeProject.id;

      // Auto-open entry file or first file if no tab open
      if (ws.openTabs.length === 0 && ws.files.length > 0) {
        const entry = ws.files.find((f) => f.path === ws.activeProject?.entry_file) || ws.files[0];
        if (entry) openFileTab(entry.path);
      } else if (ws.activeFilePath && byPath.has(ws.activeFilePath)) {
        renderEditorForTab(ws.activeFilePath);
      } else if (ws.openTabs.length > 0) {
        renderEditorForTab(ws.openTabs[0].path);
      } else {
        ws.activeFilePath = '';
        renderEditorEmpty();
      }

      bridge.setProjectChatContext(
        ws.activeProject?.id || '',
        ws.activeProject?.name || '',
        ws.activeFilePath
      );

      renderAllWorkspacePanels();
      updateNavButtons();
      renderProblemsDrawer();
      renderEditorOutline();
      renderSourceControlHook();
      updateEditorStatusbar();
      await Promise.all([
        loadProjectIndex().catch(() => {}),
        loadCheckpoints().catch(() => {}),
        loadAgentRuns().catch(() => {}),
        loadProjectGitHubLink().catch(() => {})
      ]);
      scheduleLivePreviewRender(true);
      connectTerminalForProject(ws.activeProject?.id || '', { restart: false }).catch(() => {});
    } catch (err) {
      bridge.showToast(err.message || 'Gagal membuka proyek.', 'error');
    }
  }

  function renderWorkspaceAccessState() {
    const cloudAllowed = hasWorkspaceAccess();
    const localAllowed = canAccessLocalProjects();
    const isNativeLocal = isNativeLocalProjectActive();
    const hasActiveLocal = isLocalProjectActive();
    const gate = $('ws-free-gate');
    if (gate) gate.classList.toggle('hidden', cloudAllowed || isNativeLocalBridgeAvailable());

    const cloudOnlyIds = [
      'ws-import-zip-btn', 'ws-github-project-btn', 'ws-checkpoint-create-btn',
      'ws-github-connect-btn', 'ws-github-oauth-btn', 'ws-github-link-btn',
      'ws-github-import-new-btn', 'ws-github-pull-btn', 'ws-github-push-btn',
      'ws-agent-start-btn', 'ws-empty-import-zip-btn'
    ];
    cloudOnlyIds.forEach((id) => {
      const btn = $(id);
      if (btn) btn.disabled = !cloudAllowed || (isLocalProjectActive() && id === 'ws-agent-start-btn');
    });

    const localCapableIds = [
      'ws-new-project-btn', 'ws-rename-project-btn', 'ws-delete-project-btn',
      'ws-export-zip-btn', 'ws-new-file-btn', 'ws-new-folder-btn',
      'ws-save-file-btn', 'ws-empty-new-file-btn'
    ];
    localCapableIds.forEach((id) => {
      const btn = $(id);
      if (btn) btn.disabled = !localAllowed;
    });

    // Progressive local/SAF menu items
    const newLocalBtn = $('ws-new-local-project-btn');
    if (newLocalBtn) newLocalBtn.classList.toggle('hidden', !isNativeLocalBridgeAvailable());
    const safSyncBtn = $('ws-saf-sync-btn');
    if (safSyncBtn) safSyncBtn.classList.toggle('hidden', !(isNativeLocal && ws.activeProject?.safLinked));
    const safRelinkBtn = $('ws-saf-relink-btn');
    if (safRelinkBtn) safRelinkBtn.classList.toggle('hidden', !(isNativeLocal && ws.activeProject?.safPermissionMissing));
    const safExportBtn = $('ws-saf-export-btn');
    if (safExportBtn) safExportBtn.classList.toggle('hidden', !isNativeLocal);
    const pushCloudBtn = $('ws-push-local-cloud-btn');
    if (pushCloudBtn) {
      pushCloudBtn.classList.toggle('hidden', !(hasActiveLocal && cloudAllowed));
      pushCloudBtn.disabled = !(hasActiveLocal && cloudAllowed);
    }

    const safBanner = $('ws-saf-perm-banner');
    if (safBanner) {
      safBanner.classList.toggle('hidden', !(isNativeLocal && ws.activeProject?.safPermissionMissing));
    }

    if (ws.editor) ws.editor.setReadOnly(!(cloudAllowed || hasActiveLocal || isNativeLocalBridgeAvailable()));
  }

  function renderProjectDropdown() {
    const sel = $('ws-project-select');
    if (!sel) return;
    const allProjects = getAllVisibleProjects();
    if (allProjects.length === 0) {
      const emptyLabel = canAccessLocalProjects() ? '-- Belum ada proyek --' : 'Masuk untuk mengakses';
      syncSelectOptions(
        sel,
        [{ value: '', label: emptyLabel }],
        '',
        { deferIfFocused: true, allowEmpty: true }
      );
      return;
    }
    const items = [
      ...ws.localProjects.map((p) => ({
        value: p.id,
        label: `[Lokal] ${p.name} (${p.file_count ?? 0} file)${p.safPermissionMissing ? ' · Perlu izin' : ''}`
      })),
      ...ws.projects.map((p) => ({
        value: p.id,
        label: `${ws.localProjects.length > 0 ? '[Cloud] ' : ''}${p.name} (${p.file_count ?? 0} file)`
      }))
    ];
    const desired = ws.activeProject?.id || allProjects[0]?.id || '';
    syncSelectOptions(sel, items, desired, { deferIfFocused: true });
  }

  function renderAllWorkspacePanels() {
    renderWorkspaceAccessState();
    renderProjectDropdown();
    renderFileTree();
    renderEditorTabs();
    renderPreviewEntryOptions();
    renderReopenTabButton();
    renderSourceControlHook();
    renderGitHubPanel();
    updateEditorStatusbar();
    syncTerminalSourceUI();
  }

  // ---------------------------------------------------------------------------
  // Project CRUD + ZIP Import / Export
  // ---------------------------------------------------------------------------

  async function promptCreateLocalProject() {
    const bridge = getBridge();
    if (!isNativeLocalBridgeAvailable()) {
      bridge?.showToast?.('Proyek lokal perangkat hanya tersedia di APK Android Chat Ocong.', 'info');
      return;
    }
    bridge.showPrompt('Buat Proyek Lokal (Offline)', '', async (name) => {
      if (!name || name.trim().length < 2) {
        bridge.showToast('Nama proyek minimal 2 karakter.', 'error');
        return;
      }
      try {
        const res = await window.OcongHybrid.localWorkspace.createProject(name.trim(), 'web');
        const createdId = res?.id ? `native-local:${res.id}` : '';
        bridge.showToast(`Proyek lokal "${res?.name || name.trim()}" dibuat.`, 'success');
        ws.openTabs = [];
        ws.activeFilePath = '';
        await refreshProjects(createdId);
      } catch (err) {
        bridge.showToast(err?.message || 'Gagal membuat proyek lokal.', 'error');
      }
    }, { placeholderKey: 'promptNewProject' });
  }

  async function promptCreateProject() {
    const bridge = getBridge();
    if (!hasWorkspaceAccess()) {
      if (isNativeLocalBridgeAvailable()) {
        await promptCreateLocalProject();
        return;
      }
      bridge?.showToast?.('Silakan masuk terlebih dahulu.', 'error');
      return;
    }
    bridge.showPrompt('Buat Proyek Coding Baru', '', async (name) => {
      if (!name || name.trim().length < 2) {
        bridge.showToast('Nama proyek minimal 2 karakter.', 'error');
        return;
      }
      try {
        const data = await bridge.apiFetch('/api/projects', {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim(),
            template: 'web',
            entry_file: 'index.html'
          })
        });
        bridge.showToast(`Proyek "${data.project.name}" dibuat.`, 'success');
        ws.openTabs = [];
        ws.activeFilePath = '';
        await refreshProjects(data.project.id);
      } catch (err) {
        bridge.showToast(err.message || 'Gagal membuat proyek.', 'error');
      }
    }, { placeholderKey: 'promptNewProject' });
  }

  async function promptRenameProject() {
    const bridge = getBridge();
    if (!ws.activeProject) return;
    bridge.showPrompt('Ubah Nama Proyek', ws.activeProject.name, async (nextName) => {
      if (!nextName || nextName.trim().length < 2) return;
      try {
        if (isNativeLocalProjectActive()) {
          const res = await window.OcongHybrid.localWorkspace.renameProject(ws.activeProject.nativeProjectId, nextName.trim());
          ws.activeProject.name = res?.name || nextName.trim();
          bridge.setProjectChatContext(ws.activeProject.id, ws.activeProject.name, ws.activeFilePath);
          await refreshProjects(ws.activeProject.id);
          bridge.showToast('Nama proyek lokal diperbarui.', 'success');
          return;
        }
        const data = await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: nextName.trim() })
        });
        ws.activeProject = data.project;
        bridge.setProjectChatContext(ws.activeProject.id, ws.activeProject.name, ws.activeFilePath);
        await refreshProjects(ws.activeProject.id);
        bridge.showToast('Nama proyek diperbarui.', 'success');
      } catch (err) {
        bridge.showToast(err.message || 'Gagal rename proyek.', 'error');
      }
    }, { placeholderKey: 'promptNewProject' });
  }

  function confirmDeleteProject() {
    const bridge = getBridge();
    if (!ws.activeProject) return;
    const target = ws.activeProject;
    const isNativeLocal = Boolean(target.isNativeLocal && target.nativeProjectId);
    bridge.showConfirm(
      'Hapus Proyek?',
      isNativeLocal
        ? `Proyek lokal "${target.name}" akan dihapus dari penyimpanan aplikasi Chat Ocong. File asli di folder SAF perangkat (jika ditautkan) tidak dihapus.`
        : `Semua file, memory, checkpoint, dan riwayat agent pada "${target.name}" akan dihapus permanen.`,
      async () => {
        try {
          if (isNativeLocal) {
            await window.OcongHybrid.localWorkspace.deleteProject(target.nativeProjectId);
          } else {
            await bridge.apiFetch(`/api/projects/${encodeURIComponent(target.id)}`, { method: 'DELETE' });
          }
          ws.activeProject = null;
          ws.nativeLocalProjectId = '';
          ws.openTabs = [];
          ws.activeFilePath = '';
          ws.phpCookies = {};
          ws.phpSessionStore = {};
          ws.phpQuery = '';
          ws.previewEntry = '';
          disconnectTerminal();
          bridge.setProjectChatContext('', '', '');
          bridge.showToast(`Proyek "${target.name}" dihapus.`, 'success');
          await refreshProjects();
        } catch (err) {
          bridge.showToast(err.message || 'Gagal menghapus proyek.', 'error');
        }
      }
    );
  }

  async function syncNativeLocalFromSaf() {
    const bridge = getBridge();
    if (!isNativeLocalProjectActive()) return;
    try {
      const res = await window.OcongHybrid.localWorkspace.syncFromSaf(ws.activeProject.nativeProjectId);
      await loadNativeLocalProject(ws.activeProject.id);
      bridge?.showToast?.(`Sinkronisasi SAF selesai (${res?.syncedCount ?? 0} file).`, 'success');
    } catch (err) {
      bridge?.showToast?.(err?.message || 'Gagal sinkronisasi dari folder SAF.', 'error');
    }
  }

  async function relinkNativeLocalSaf() {
    const bridge = getBridge();
    if (!isNativeLocalProjectActive()) return;
    try {
      const res = await window.OcongHybrid.localWorkspace.relinkSafFolder(ws.activeProject.nativeProjectId);
      if (res?.cancelled) return;
      await loadNativeLocalProject(ws.activeProject.id);
      bridge?.showToast?.('Izin folder SAF berhasil ditautkan ulang.', 'success');
    } catch (err) {
      bridge?.showToast?.(err?.message || 'Gagal menautkan ulang izin folder SAF.', 'error');
    }
  }

  async function exportNativeLocalToSaf() {
    const bridge = getBridge();
    if (!isNativeLocalProjectActive()) return;
    try {
      const res = await window.OcongHybrid.localWorkspace.exportToSafFolder(ws.activeProject.nativeProjectId);
      if (res?.cancelled) return;
      bridge?.showToast?.(`${res?.exportedCount ?? 0} file diekspor ke folder perangkat.`, 'success');
    } catch (err) {
      bridge?.showToast?.(err?.message || 'Gagal mengekspor proyek ke folder SAF.', 'error');
    }
  }

  function syncNativeLocalToCloud() {
    const bridge = getBridge();
    if (!isLocalProjectActive() || !hasWorkspaceAccess()) {
      bridge?.showToast?.('Masuk ke akun Cloud terlebih dahulu untuk menyalin proyek lokal ke Cloud.', 'info');
      return;
    }
    const sourceProject = ws.activeProject;
    const filesSnapshot = ws.files.map((f) => ({
      path: f.path,
      content: String(f.content ?? '')
    }));
    bridge.showConfirm(
      'Salin Proyek Lokal ke Cloud?',
      `${filesSnapshot.length} file dari "${sourceProject.name}" akan diunggah sebagai proyek Cloud baru. File lokal asli Anda tetap aman dan tidak berubah.`,
      async () => {
        try {
          const created = await bridge.apiFetch('/api/projects', {
            method: 'POST',
            body: JSON.stringify({
              name: sourceProject.name.replace(/^\[Lokal\]\s*/i, ''),
              template: 'web',
              entry_file: sourceProject.entry_file || 'index.html'
            })
          });
          const cloudId = created?.project?.id;
          if (!cloudId) throw new Error('Gagal membuat proyek Cloud tujuan.');
          let uploaded = 0;
          for (const file of filesSnapshot) {
            await bridge.apiFetch(`/api/projects/${encodeURIComponent(cloudId)}/files`, {
              method: 'POST',
              body: JSON.stringify({ path: file.path, content: file.content })
            });
            uploaded += 1;
          }
          bridge.showToast(`${uploaded} file berhasil disalin ke proyek Cloud "${created.project.name}".`, 'success');
          await refreshProjects(cloudId);
        } catch (err) {
          bridge.showToast(err?.message || 'Gagal menyalin proyek lokal ke Cloud.', 'error');
        }
      },
      { confirmLabel: 'Salin ke Cloud', cancelLabel: 'Batal' }
    );
  }

  async function setEntryFileForActiveProject(targetPath) {
    const bridge = getBridge();
    if (!ws.activeProject || !targetPath) return;
    try {
      if (isNativeLocalProjectActive()) {
        await window.OcongHybrid.localWorkspace.setEntryFile(ws.activeProject.nativeProjectId, targetPath);
        ws.activeProject.entry_file = targetPath;
      } else if (isDesktopLocalProjectActive()) {
        ws.activeProject.entry_file = targetPath;
      } else {
        const data = await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ entry_file: targetPath })
        });
        ws.activeProject = data.project;
      }
      ws.previewEntry = targetPath;
      renderPreviewEntryOptions();
      renderLivePreviewNow();
      bridge?.showToast?.(`Entry file diubah ke "${targetPath}".`, 'success');
    } catch (err) {
      bridge?.showToast?.(err?.message || 'Gagal mengubah entry file.', 'error');
    }
  }

  function setZipProgressUi({ visible = true, name = '', pct = 0, status = '', paused = false } = {}) {
    const box = $('ws-zip-progress');
    if (!box) return;
    box.classList.toggle('hidden', !visible);
    if (!visible) return;
    const nameEl = $('ws-zip-progress-name');
    const pctEl = $('ws-zip-progress-pct');
    const fillEl = $('ws-zip-progress-fill');
    const statusEl = $('ws-zip-progress-status');
    const pauseBtn = $('ws-zip-pause-btn');
    if (nameEl && name) nameEl.textContent = name;
    const clampedPct = Math.max(0, Math.min(100, Number(pct) || 0));
    if (pctEl) pctEl.textContent = `${clampedPct.toFixed(clampedPct > 0 && clampedPct < 10 ? 1 : 0)}%`;
    if (fillEl) fillEl.style.width = `${clampedPct}%`;
    if (statusEl && status !== undefined) statusEl.textContent = status;
    if (pauseBtn) pauseBtn.textContent = paused ? 'Lanjutkan' : 'Jeda';
  }

  async function waitWhileZipPaused(stateObj) {
    while (stateObj.paused && !stateObj.cancelled) {
      await new Promise((r) => setTimeout(r, 150));
    }
    if (stateObj.cancelled) {
      const err = new Error('Import ZIP dibatalkan.');
      err.isCancelled = true;
      throw err;
    }
  }

  async function inspectZipFileStreaming(file) {
    const zipUtils = window.OcongCodeMirror?.zipUtils;
    if (!zipUtils || typeof zipUtils.parseZipEocdAndCdLocator !== 'function') {
      throw new Error('Modul inspeksi ZIP belum siap. Muat ulang halaman.');
    }
    if (!file || file.size <= 0) throw new Error('File ZIP kosong.');
    if (file.size > zipUtils.WORKSPACE_MAX_ZIP_BYTES) {
      throw new Error(`Ukuran ZIP melebihi batas maksimal ${formatBytesWs(zipUtils.WORKSPACE_MAX_ZIP_BYTES)}.`);
    }

    const headerSlice = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (headerSlice.length < 4 || headerSlice[0] !== 0x50 || headerSlice[1] !== 0x4b) {
      throw new Error('File bukan arsip ZIP yang valid (signature PK tidak ditemukan).');
    }

    const tailSize = Math.min(file.size, 65536);
    const tailOffset = file.size - tailSize;
    const tailBytes = new Uint8Array(await file.slice(tailOffset, file.size).arrayBuffer());
    const locator = zipUtils.parseZipEocdAndCdLocator(tailBytes, file.size, tailOffset);

    if (locator.cdOffset + locator.cdSize > file.size) {
      throw new Error('Struktur Central Directory ZIP tidak valid atau terpotong.');
    }
    if (locator.cdSize > 64 * 1024 * 1024) {
      throw new Error('Ukuran Central Directory ZIP melebihi batas keamanan 64 MB.');
    }

    const cdBytes = new Uint8Array(await file.slice(locator.cdOffset, locator.cdOffset + locator.cdSize).arrayBuffer());
    const inspected = zipUtils.inspectZipCentralDirectory(cdBytes, {
      totalEntries: locator.totalEntries,
      maxFileBytes: zipUtils.WORKSPACE_MAX_FILE_BYTES,
      maxTotalExtractedBytes: zipUtils.WORKSPACE_ZIP_MAX_EXTRACTED_BYTES,
      maxFiles: zipUtils.WORKSPACE_MAX_FILES_PER_PROJECT
    });
    return inspected;
  }

  async function extractZipEntryBytesClient(file, entry) {
    const lfhHeader = new Uint8Array(
      await file.slice(entry.localHeaderOffset, entry.localHeaderOffset + 30).arrayBuffer()
    );
    if (lfhHeader.length < 30 || lfhHeader[0] !== 0x50 || lfhHeader[1] !== 0x4b || lfhHeader[2] !== 0x03 || lfhHeader[3] !== 0x04) {
      throw new Error(`Local header korup pada "${entry.path}".`);
    }
    const view = new DataView(lfhHeader.buffer, lfhHeader.byteOffset, lfhHeader.byteLength);
    const fnLen = view.getUint16(26, true);
    const extraLen = view.getUint16(28, true);
    const dataStart = entry.localHeaderOffset + 30 + fnLen + extraLen;
    const compressedSlice = file.slice(dataStart, dataStart + entry.compressedSize);

    if (entry.method === 0) {
      return new Uint8Array(await compressedSlice.arrayBuffer());
    }
    if (entry.method === 8) {
      if (typeof DecompressionStream !== 'function') {
        throw new Error('Browser ini belum mendukung DecompressionStream untuk ekstraksi ZIP streaming.');
      }
      const ds = new DecompressionStream('deflate-raw');
      const stream = compressedSlice.stream().pipeThrough(ds);
      const buf = await new Response(stream).arrayBuffer();
      return new Uint8Array(buf);
    }
    throw new Error(`Metode kompresi ZIP (${entry.method}) belum didukung untuk "${entry.path}".`);
  }

  async function handleImportZip(file) {
    const bridge = getBridge();
    if (!file || !ws.activeProject) {
      if (!ws.activeProject) bridge?.showToast('Pilih atau buat proyek terlebih dahulu sebelum import ZIP.', 'error');
      return;
    }

    if (ws.zipImportState?.active) {
      bridge?.showToast('Proses import ZIP lain masih berjalan.', 'info');
      return;
    }

    const importState = {
      active: true,
      paused: false,
      cancelled: false,
      abortController: typeof AbortController === 'function' ? new AbortController() : null,
      sessionId: '',
      projectId: ws.activeProject.id,
      fileName: file.name,
      totalBytes: file.size
    };
    ws.zipImportState = importState;

    setZipProgressUi({
      visible: true,
      name: file.name,
      pct: 1,
      status: `Memeriksa Central Directory (${formatBytesWs(file.size)})...`,
      paused: false
    });

    try {
      const inspected = await inspectZipFileStreaming(file);
      await waitWhileZipPaused(importState);

      if (!inspected.entries || inspected.entries.length === 0) {
        const firstSkipped = Array.isArray(inspected.skipped) && inspected.skipped.length > 0
          ? (typeof inspected.skipped[0] === 'string' ? inspected.skipped[0] : (inspected.skipped[0]?.reason || ''))
          : '';
        throw new Error(firstSkipped || 'ZIP tidak berisi file kode yang didukung atau aman untuk diimpor.');
      }

      // LOCAL PROJECT MODE: extract directly to local disk via File System Access API (up to 1 GB)
      if (isLocalProjectActive()) {
        const hasPerm = await verifyLocalDirPermission(ws.localRootHandle, true);
        if (!hasPerm) {
          throw new Error('Izin tulis folder lokal ditolak oleh pengguna.');
        }
        const decoder = new TextDecoder('utf-8');
        let importedCount = 0;
        let doneBytes = 0;
        const totalEntryBytes = Math.max(1, inspected.entries.reduce((s, e) => s + (e.uncompressedSize || 1), 0));

        for (const entry of inspected.entries) {
          await waitWhileZipPaused(importState);
          const rawBytes = await extractZipEntryBytesClient(file, entry);
          const content = decoder.decode(rawBytes);
          const parts = entry.path.split('/');
          const leafName = parts.pop();
          const dirHandle = await resolveLocalDirHandle(parts.join('/'), true);
          const fh = await dirHandle.getFileHandle(leafName, { create: true });
          const writable = await fh.createWritable();
          await writable.write(content);
          await writable.close();
          importedCount += 1;
          doneBytes += entry.uncompressedSize || 1;
          setZipProgressUi({
            visible: true,
            name: file.name,
            pct: Math.round((doneBytes / totalEntryBytes) * 100),
            status: `Lokal: ${importedCount}/${inspected.entries.length} file`,
            paused: importState.paused
          });
        }
        await reloadLocalProjectFiles();
        bridge.showToast(`Berhasil ekstrak ${importedCount} file dari "${file.name}" ke folder lokal.`, 'success');
        return;
      }

      // CLOUD PROJECT MODE: Query backend capabilities
      const caps = await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/capabilities`).catch(() => ({
        engine: 'express',
        maxRawZipBytes: 1024 * 1024 * 1024,
        chunkSizeBytes: 4 * 1024 * 1024,
        supportsChunkedZip: true,
        supportsBatchImport: true
      }));

      // Fast path for tiny legacy payloads <= 2 MB can still use chunked session consistently
      if (caps.supportsChunkedZip && file.size <= (caps.maxRawZipBytes || 0)) {
        const sessResp = await bridge.apiFetch(
          `/api/projects/${encodeURIComponent(ws.activeProject.id)}/import-zip/sessions`,
          {
            method: 'POST',
            body: JSON.stringify({
              fileName: file.name,
              fileSize: file.size,
              entryCount: inspected.totalEntriesCount,
              totalUncompressedBytes: inspected.totalPlannedBytes
            })
          }
        );
        const sess = sessResp.session;
        importState.sessionId = sess.id;
        const chunkSize = sess.chunkSize || caps.chunkSizeBytes || 4 * 1024 * 1024;
        const totalChunks = sess.totalChunks || Math.ceil(file.size / chunkSize);
        let uploadedSet = new Set(Array.isArray(sess.uploadedIndices) ? sess.uploadedIndices : []);

        for (let idx = 0; idx < totalChunks; idx++) {
          await waitWhileZipPaused(importState);
          if (uploadedSet.has(idx)) continue;

          const start = idx * chunkSize;
          const end = Math.min(file.size, start + chunkSize);
          const slice = file.slice(start, end);

          let attempt = 0;
          let chunkOk = false;
          let lastChunkErr = null;
          while (attempt < 3 && !chunkOk && !importState.cancelled) {
            await waitWhileZipPaused(importState);
            try {
              const controller = typeof AbortController === 'function' ? new AbortController() : null;
              importState.abortController = controller;
              const chunkOpts = window.OcongHybrid?.buildAuthFetchOptions
                ? window.OcongHybrid.buildAuthFetchOptions({
                    method: 'POST',
                    headers: { 'Content-Type': 'application/octet-stream' },
                    body: slice,
                    signal: controller ? controller.signal : undefined
                  }, bridge.getToken())
                : {
                    method: 'POST',
                    headers: {
                      'Authorization': `Bearer ${bridge.getToken()}`,
                      'Content-Type': 'application/octet-stream'
                    },
                    body: slice,
                    signal: controller ? controller.signal : undefined
                  };
              const res = await fetch(
                bridge.apiUrl(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/import-zip/sessions/${encodeURIComponent(sess.id)}/chunks?index=${idx}`),
                chunkOpts
              );
              const json = await res.json().catch(() => ({}));
              if (!res.ok) {
                throw new Error(json.error || `Gagal upload chunk ${idx + 1} (${res.status})`);
              }
              chunkOk = true;
              uploadedSet.add(idx);
              const uploadedBytes = Math.min(file.size, end);
              const pct = Math.max(1, Math.min(98, (uploadedBytes / Math.max(1, file.size)) * 100));
              setZipProgressUi({
                visible: true,
                name: file.name,
                pct,
                status: `${formatBytesWs(uploadedBytes)} / ${formatBytesWs(file.size)} · Chunk ${idx + 1}/${totalChunks}`,
                paused: importState.paused
              });
            } catch (chunkErr) {
              if (importState.cancelled) throw chunkErr;
              lastChunkErr = chunkErr;
              attempt += 1;
              if (attempt < 3) {
                setZipProgressUi({
                  visible: true,
                  name: file.name,
                  pct: Math.round((start / Math.max(1, file.size)) * 100),
                  status: `Mengulang chunk ${idx + 1}/${totalChunks} (${attempt}/3)...`,
                  paused: importState.paused
                });
                await new Promise((r) => setTimeout(r, 500 * Math.pow(2, attempt - 1)));
                const check = await bridge.apiFetch(
                  `/api/projects/${encodeURIComponent(ws.activeProject.id)}/import-zip/sessions/${encodeURIComponent(sess.id)}`
                ).catch(() => null);
                if (check?.session?.uploadedIndices?.includes?.(idx)) {
                  chunkOk = true;
                  uploadedSet = new Set(check.session.uploadedIndices);
                }
              }
            }
          }
          if (!chunkOk) {
            throw lastChunkErr || new Error(`Upload chunk ${idx + 1} gagal setelah 3 percobaan.`);
          }
        }

        await waitWhileZipPaused(importState);
        setZipProgressUi({
          visible: true,
          name: file.name,
          pct: 99,
          status: 'Mengekstrak file dari arsip ZIP di server...',
          paused: false
        });
        const data = await bridge.apiFetch(
          `/api/projects/${encodeURIComponent(ws.activeProject.id)}/import-zip/sessions/${encodeURIComponent(sess.id)}/finalize`,
          { method: 'POST', body: JSON.stringify({}) }
        );
        const skippedCount = (data.skipped?.length || 0) + (inspected.skipped?.length || 0);
        bridge.showToast(
          `Berhasil import ${data.importedCount || 0} file dari "${file.name}"${skippedCount ? ` (${skippedCount} dilewati)` : ''}.`,
          'success'
        );
        await loadProject(ws.activeProject.id);
        return;
      }

      // WORKER D1 WITHOUT R2 OVER RAW LIMIT: honest fallback via streaming browser extraction + batch upload
      if (caps.supportsBatchImport) {
        bridge.showToast(
          `Server (${caps.engine}) tanpa R2 membatasi raw ZIP ${formatBytesWs(caps.maxRawZipBytes || 16 * 1024 * 1024)}. Mengekstrak file kode secara streaming...`,
          'info'
        );
        const decoder = new TextDecoder('utf-8');
        const batch = [];
        let batchBytes = 0;
        let importedTotal = 0;
        let processed = 0;

        const flushBatch = async () => {
          if (batch.length === 0) return;
          const res = await bridge.apiFetch(
            `/api/projects/${encodeURIComponent(ws.activeProject.id)}/import-zip-batch`,
            {
              method: 'POST',
              body: JSON.stringify({ files: batch.splice(0, batch.length) })
            }
          );
          importedTotal += res.importedCount || 0;
          batchBytes = 0;
        };

        for (const entry of inspected.entries) {
          await waitWhileZipPaused(importState);
          const rawBytes = await extractZipEntryBytesClient(file, entry);
          const content = decoder.decode(rawBytes);
          batch.push({ path: entry.path, content });
          batchBytes += content.length;
          processed += 1;
          if (batch.length >= 20 || batchBytes >= 1.2 * 1024 * 1024) {
            await flushBatch();
          }
          setZipProgressUi({
            visible: true,
            name: file.name,
            pct: Math.round((processed / Math.max(1, inspected.entries.length)) * 100),
            status: `Streaming batch: ${processed}/${inspected.entries.length} file`,
            paused: importState.paused
          });
        }
        await flushBatch();
        bridge.showToast(
          `Berhasil import ${importedTotal} file dari "${file.name}"${inspected.skipped?.length ? ` (${inspected.skipped.length} dilewati)` : ''}.`,
          'success'
        );
        await loadProject(ws.activeProject.id);
        return;
      }

      throw new Error(`Ukuran ZIP ${formatBytesWs(file.size)} melebihi batas backend (${formatBytesWs(caps.maxRawZipBytes || 0)}).`);
    } catch (err) {
      if (importState.cancelled || err?.isCancelled) {
        if (importState.sessionId && !isLocalProjectActive()) {
          bridge.apiFetch(
            `/api/projects/${encodeURIComponent(importState.projectId)}/import-zip/sessions/${encodeURIComponent(importState.sessionId)}`,
            { method: 'DELETE' }
          ).catch(() => {});
        }
        bridge.showToast('Import ZIP dibatalkan.', 'info');
      } else {
        bridge.showToast(err?.message || 'Gagal mengimpor ZIP.', 'error');
      }
    } finally {
      ws.zipImportState = null;
      setZipProgressUi({ visible: false });
    }
  }

  async function handleExportZip() {
    const bridge = getBridge();
    if (!ws.activeProject) {
      bridge?.showToast('Tidak ada proyek aktif.', 'error');
      return;
    }
    try {
      if (isNativeLocalProjectActive()) {
        const res = await window.OcongHybrid.localWorkspace.exportZip(ws.activeProject.nativeProjectId);
        bridge?.showToast?.(`Proyek lokal diexport sebagai ZIP${res?.filename ? `: ${res.filename}` : '.'}`, 'success');
        return;
      }
      const zipFetchOpts = window.OcongHybrid?.buildAuthFetchOptions
        ? window.OcongHybrid.buildAuthFetchOptions({}, bridge.getToken())
        : { headers: { Authorization: `Bearer ${bridge.getToken()}` } };
      const res = await fetch(bridge.apiUrl(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/export-zip`), zipFetchOpts);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Gagal export ZIP (${res.status})`);
      }
      const blob = await res.blob();
      const slug = ws.activeProject.name.toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'project';
      const zipName = `${slug}.zip`;
      if (window.OcongHybrid?.isNative?.() && window.OcongHybrid?.hasCapability?.('fileDownload')) {
        await window.OcongHybrid.app.downloadBlob(zipName, blob, 'application/zip');
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = zipName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      }
      bridge.showToast('Proyek diexport sebagai ZIP.', 'success');
    } catch (err) {
      bridge.showToast(err.message || 'Gagal export ZIP.', 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Nested Folder & File Tree Explorer
  // ---------------------------------------------------------------------------

  function buildFolderTree(files) {
    const root = { name: '', path: '', folders: new Map(), files: [] };
    const ensureFolder = (folderPath) => {
      if (!folderPath) return root;
      const parts = folderPath.split('/').filter(Boolean);
      let curr = root;
      let acc = '';
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        if (!curr.folders.has(part)) {
          curr.folders.set(part, { name: part, path: acc, folders: new Map(), files: [] });
        }
        curr = curr.folders.get(part);
      }
      return curr;
    };

    ws.virtualFolders.forEach((fp) => ensureFolder(fp));

    for (const file of files) {
      const idx = file.path.lastIndexOf('/');
      const dir = idx >= 0 ? file.path.slice(0, idx) : '';
      const parent = ensureFolder(dir);
      parent.files.push(file);
    }
    return root;
  }

  function getFileBadgeMeta(filePath) {
    const base = (String(filePath || '').split('/').pop() || '').toLowerCase();
    const ext = base.includes('.') ? base.split('.').pop() : '';
    const map = {
      html: { label: 'HTM', cls: 'html' },
      htm: { label: 'HTM', cls: 'html' },
      css: { label: 'CSS', cls: 'css' },
      scss: { label: 'SCS', cls: 'css' },
      sass: { label: 'SAS', cls: 'css' },
      js: { label: 'JS', cls: 'js' },
      mjs: { label: 'MJS', cls: 'js' },
      cjs: { label: 'CJS', cls: 'js' },
      jsx: { label: 'JSX', cls: 'js' },
      ts: { label: 'TS', cls: 'ts' },
      tsx: { label: 'TSX', cls: 'ts' },
      php: { label: 'PHP', cls: 'php' },
      json: { label: '{}', cls: 'json' },
      md: { label: 'MD', cls: 'md' },
      py: { label: 'PY', cls: 'py' },
      svg: { label: 'SVG', cls: 'svg' },
      sql: { label: 'SQL', cls: 'sql' }
    };
    if (map[ext]) return map[ext];
    const clean = (ext || 'TXT').slice(0, 3).toUpperCase();
    return { label: clean, cls: 'other' };
  }

  async function moveFileToFolder(filePath, targetFolder) {
    const bridge = getBridge();
    if (!ws.activeProject || !filePath) return;
    const file = ws.files.find((f) => f.path === filePath);
    if (!file) return;
    const baseName = file.path.includes('/') ? file.path.slice(file.path.lastIndexOf('/') + 1) : file.path;
    const cleanFolder = String(targetFolder || '').replace(/^\/+|\/+$/g, '');
    const nextPath = cleanFolder ? `${cleanFolder}/${baseName}` : baseName;
    if (nextPath === file.path) return;
    try {
      let updatedFile;
      if (isNativeLocalProjectActive()) {
        await window.OcongHybrid.localWorkspace.renameFile(ws.activeProject.nativeProjectId, file.path, nextPath);
        updatedFile = { ...file, id: `native-local-file:${nextPath}`, path: nextPath, language: detectLangLabel(nextPath), isLocal: true, isNativeLocal: true };
      } else if (isDesktopLocalProjectActive()) {
        const ok = await verifyLocalDirPermission(ws.localRootHandle, true);
        if (!ok) throw new Error('Izin tulis folder lokal ditolak.');
        const destDir = await resolveLocalDirHandle(cleanFolder, true);
        const fh = await destDir.getFileHandle(baseName, { create: true });
        const writable = await fh.createWritable();
        await writable.write(file.content || '');
        await writable.close();
        const oldParts = file.path.split('/').filter(Boolean);
        const oldLeaf = oldParts.pop();
        const oldDir = await resolveLocalDirHandle(oldParts.join('/'), false);
        await oldDir.removeEntry(oldLeaf);
        updatedFile = { ...file, id: `local:${nextPath}`, path: nextPath, language: detectLangLabel(nextPath) };
      } else {
        const data = await bridge.apiFetch(
          `/api/projects/${encodeURIComponent(ws.activeProject.id)}/files/${encodeURIComponent(file.id)}`,
          { method: 'PATCH', body: JSON.stringify({ path: nextPath }) }
        );
        updatedFile = data.file;
      }
      const oldPath = file.path;
      Object.assign(file, updatedFile);
      const tab = ws.openTabs.find((t) => t.path === oldPath);
      if (tab) {
        tab.fileId = updatedFile.id;
        tab.path = updatedFile.path;
        tab.language = updatedFile.language;
      }
      if (ws.activeFilePath === oldPath) {
        ws.activeFilePath = updatedFile.path;
        renderEditorForTab(ws.activeFilePath);
      }
      renderFileTree();
      renderEditorTabs();
      renderPreviewEntryOptions();
      logWorkspaceOutput(`Dipindahkan: ${oldPath} → ${updatedFile.path}`);
      bridge.showToast(`File dipindahkan ke "${updatedFile.path}".`, 'success');
    } catch (err) {
      bridge.showToast(err.message || 'Gagal memindahkan file.', 'error');
    }
  }

  async function pasteClipboardFile(targetFolder = '') {
    const bridge = getBridge();
    if (!ws.activeProject || !ws.clipboardFile) return;
    const srcName = ws.clipboardFile.path.includes('/')
      ? ws.clipboardFile.path.slice(ws.clipboardFile.path.lastIndexOf('/') + 1)
      : ws.clipboardFile.path;
    const dotIdx = srcName.lastIndexOf('.');
    const stem = dotIdx > 0 ? srcName.slice(0, dotIdx) : srcName;
    const ext = dotIdx > 0 ? srcName.slice(dotIdx) : '';
    const prefix = targetFolder ? `${String(targetFolder).replace(/^\/+|\/+$/g, '')}/` : '';
    let candidate = `${prefix}${stem}${ext}`;
    let counter = 1;
    const existing = new Set(ws.files.map((f) => f.path));
    while (existing.has(candidate)) {
      candidate = `${prefix}${stem}-copy${counter > 1 ? counter : ''}${ext}`;
      counter += 1;
    }
    try {
      let createdFile;
      if (isNativeLocalProjectActive()) {
        await window.OcongHybrid.localWorkspace.createFile(ws.activeProject.nativeProjectId, candidate, ws.clipboardFile.content || '');
        createdFile = {
          id: `native-local-file:${candidate}`,
          path: candidate,
          language: detectLangLabel(candidate),
          content: ws.clipboardFile.content || '',
          size_bytes: (ws.clipboardFile.content || '').length,
          isLocal: true,
          isNativeLocal: true
        };
      } else if (isDesktopLocalProjectActive()) {
        const ok = await verifyLocalDirPermission(ws.localRootHandle, true);
        if (!ok) throw new Error('Izin tulis folder lokal ditolak.');
        const parts = candidate.split('/').filter(Boolean);
        const leafName = parts.pop();
        const dirHandle = await resolveLocalDirHandle(parts.join('/'), true);
        const fh = await dirHandle.getFileHandle(leafName, { create: true });
        const writable = await fh.createWritable();
        await writable.write(ws.clipboardFile.content || '');
        await writable.close();
        createdFile = {
          id: `local:${candidate}`,
          path: candidate,
          language: detectLangLabel(candidate),
          content: ws.clipboardFile.content || '',
          size_bytes: (ws.clipboardFile.content || '').length,
          isLocal: true
        };
      } else {
        const data = await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/files`, {
          method: 'POST',
          body: JSON.stringify({ path: candidate, content: ws.clipboardFile.content || '' })
        });
        createdFile = data.file;
      }
      ws.files.push(createdFile);
      renderFileTree();
      renderPreviewEntryOptions();
      openFileTab(createdFile.path);
      logWorkspaceOutput(`File ditempel: ${createdFile.path}`);
      bridge.showToast(`File ditempel sebagai "${createdFile.path}".`, 'success');
    } catch (err) {
      bridge.showToast(err.message || 'Gagal menempel file.', 'error');
    }
  }

  function renderFileTree() {
    const host = $('ws-file-tree');
    if (!host) return;
    host.innerHTML = '';

    const pasteBtn = $('ws-paste-file-btn');
    if (pasteBtn) {
      pasteBtn.classList.toggle('hidden', !ws.clipboardFile || !ws.activeProject);
    }

    if (!ws.activeProject) {
      const p = document.createElement('p');
      p.className = 'ws-tree-empty';
      p.textContent = hasWorkspaceAccess() ? 'Buat proyek baru untuk mulai.' : 'Masuk terlebih dahulu untuk membuat proyek.';
      host.appendChild(p);
      return;
    }

    if (ws.files.length === 0 && ws.virtualFolders.size === 0) {
      const p = document.createElement('p');
      p.className = 'ws-tree-empty';
      p.textContent = 'Belum ada file. Klik + File atau Import ZIP.';
      host.appendChild(p);
      return;
    }

    const filterQ = String(ws.fileFilter || '').trim().toLowerCase();
    const visibleFiles = filterQ
      ? ws.files.filter((f) => f.path.toLowerCase().includes(filterQ))
      : ws.files;

    if (filterQ && visibleFiles.length === 0) {
      const p = document.createElement('p');
      p.className = 'ws-tree-empty';
      p.textContent = `Tidak ada file yang cocok dengan "${ws.fileFilter}".`;
      host.appendChild(p);
      return;
    }

    const tree = buildFolderTree(visibleFiles);

    const renderNode = (node, depth = 0) => {
      const frag = document.createDocumentFragment();
      const sortedFolders = Array.from(node.folders.values()).sort((a, b) => a.name.localeCompare(b.name));
      sortedFolders.forEach((folder) => {
        const isCollapsed = !filterQ && ws.collapsedFolders.has(folder.path);
        const row = document.createElement('div');
        row.className = 'ws-tree-folder';
        row.style.paddingLeft = `${8 + depth * 14}px`;

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'ws-tree-toggle';
        toggleBtn.textContent = `${isCollapsed ? '▸' : '▾'} 📁 ${folder.name}`;
        toggleBtn.addEventListener('click', () => {
          if (ws.collapsedFolders.has(folder.path)) ws.collapsedFolders.delete(folder.path);
          else ws.collapsedFolders.add(folder.path);
          renderFileTree();
        });

        row.addEventListener('dragover', (e) => {
          e.preventDefault();
          row.classList.add('drag-over');
        });
        row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
        row.addEventListener('drop', (e) => {
          e.preventDefault();
          row.classList.remove('drag-over');
          const draggedPath = e.dataTransfer?.getData?.('text/plain');
          if (draggedPath) moveFileToFolder(draggedPath, folder.path);
        });
        row.addEventListener('contextmenu', (e) => {
          ws.contextExplorerItem = { type: 'folder', path: folder.path };
          showExplorerContextMenu(e);
        });

        const addInBtn = document.createElement('button');
        addInBtn.type = 'button';
        addInBtn.className = 'ws-tree-act-btn';
        addInBtn.title = `Tambah file di ${folder.path}`;
        addInBtn.textContent = '+';
        addInBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          promptCreateFile(`${folder.path}/`);
        });

        const renFolderBtn = document.createElement('button');
        renFolderBtn.type = 'button';
        renFolderBtn.className = 'ws-tree-act-btn';
        renFolderBtn.title = `Rename folder ${folder.path}`;
        renFolderBtn.textContent = '✎';
        renFolderBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          promptRenameFolder(folder.path);
        });

        const delFolderBtn = document.createElement('button');
        delFolderBtn.type = 'button';
        delFolderBtn.className = 'ws-tree-act-btn danger';
        delFolderBtn.title = `Hapus folder ${folder.path}`;
        delFolderBtn.textContent = '×';
        delFolderBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          confirmDeleteFolder(folder.path);
        });

        const folderActs = document.createElement('div');
        folderActs.className = 'ws-tree-file-actions';
        folderActs.append(addInBtn, renFolderBtn, delFolderBtn);

        row.append(toggleBtn, folderActs);
        frag.appendChild(row);

        if (!isCollapsed) {
          frag.appendChild(renderNode(folder, depth + 1));
        }
      });

      const sortedFiles = [...node.files].sort((a, b) => a.path.localeCompare(b.path));
      sortedFiles.forEach((file) => {
        const name = file.path.includes('/') ? file.path.slice(file.path.lastIndexOf('/') + 1) : file.path;
        const tab = ws.openTabs.find((t) => t.path === file.path);
        const isDirty = Boolean(tab?.dirty);
        const isActive = ws.activeFilePath === file.path;
        const badgeMeta = getFileBadgeMeta(file.path);

        const row = document.createElement('div');
        row.className = `ws-tree-file ${isActive ? 'active' : ''}`;
        row.style.paddingLeft = `${12 + depth * 14}px`;
        row.draggable = true;
        row.addEventListener('dragstart', (e) => {
          e.dataTransfer?.setData?.('text/plain', file.path);
        });
        row.addEventListener('contextmenu', (e) => {
          ws.contextExplorerItem = { type: 'file', file };
          showExplorerContextMenu(e);
        });

        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'ws-tree-file-btn';
        openBtn.title = file.path;

        const badgeEl = document.createElement('span');
        badgeEl.className = `ws-file-badge ${badgeMeta.cls}`;
        badgeEl.textContent = badgeMeta.label;
        const nameEl = document.createElement('span');
        nameEl.className = 'ws-file-name-txt';
        nameEl.textContent = `${name}${isDirty ? ' ●' : ''}`;
        openBtn.append(badgeEl, nameEl);

        openBtn.addEventListener('click', () => {
          openFileTab(file.path);
          setMobilePane('editor');
        });

        const actWrap = document.createElement('div');
        actWrap.className = 'ws-tree-file-actions';

        const renBtn = document.createElement('button');
        renBtn.type = 'button';
        renBtn.className = 'ws-tree-act-btn';
        renBtn.title = 'Rename File';
        renBtn.textContent = '✎';
        renBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          promptRenameFile(file);
        });

        const dupBtn = document.createElement('button');
        dupBtn.type = 'button';
        dupBtn.className = 'ws-tree-act-btn';
        dupBtn.title = 'Duplikat File';
        dupBtn.textContent = '⧉';
        dupBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          duplicateFile(file);
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'ws-tree-act-btn danger';
        delBtn.title = 'Hapus File';
        delBtn.textContent = '×';
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          confirmDeleteFile(file);
        });

        actWrap.append(renBtn, dupBtn, delBtn);
        row.append(openBtn, actWrap);
        frag.appendChild(row);
      });

      return frag;
    };

    host.appendChild(renderNode(tree, 0));
  }

  // ---------------------------------------------------------------------------
  // Local Project (File System Access API) Helpers
  // ---------------------------------------------------------------------------

  const LOCAL_FORBIDDEN_DIRS = new Set([
    '.git', 'node_modules', 'dist', 'build', '.next', '.nuxt', '__pycache__', '.venv', 'vendor', 'target'
  ]);

  async function verifyLocalDirPermission(handle, write = true) {
    if (!handle) return false;
    const opts = { mode: write ? 'readwrite' : 'read' };
    try {
      if (typeof handle.queryPermission === 'function') {
        const status = await handle.queryPermission(opts);
        if (status === 'granted') return true;
      }
      if (typeof handle.requestPermission === 'function') {
        const res = await handle.requestPermission(opts);
        return res === 'granted';
      }
      return true;
    } catch {
      return false;
    }
  }

  async function resolveLocalDirHandle(relDirPath, create = false) {
    if (!ws.localRootHandle) throw new Error('Folder lokal belum dibuka.');
    const clean = String(relDirPath || '').replace(/^\/+|\/+$/g, '');
    if (!clean) return ws.localRootHandle;
    const parts = clean.split('/').filter(Boolean);
    let curr = ws.localRootHandle;
    for (const seg of parts) {
      if (seg === '.' || seg === '..' || LOCAL_FORBIDDEN_DIRS.has(seg.toLowerCase())) {
        throw new Error(`Segment folder "${seg}" tidak diizinkan.`);
      }
      curr = await curr.getDirectoryHandle(seg, { create: Boolean(create) });
    }
    return curr;
  }

  async function readLocalTreeRecursive(dirHandle, prefix = '', filesOut = [], emptyFoldersOut = []) {
    let hasAnyChild = false;
    for await (const [name, handle] of dirHandle.entries()) {
      hasAnyChild = true;
      if (LOCAL_FORBIDDEN_DIRS.has(String(name).toLowerCase())) continue;
      if (/^\.env(\..+)?$/i.test(name)) continue;
      const relPath = prefix ? `${prefix}/${name}` : name;
      if (handle.kind === 'directory') {
        await readLocalTreeRecursive(handle, relPath, filesOut, emptyFoldersOut);
      } else if (handle.kind === 'file') {
        if (filesOut.length >= 250) continue;
        try {
          const fileObj = await handle.getFile();
          if (fileObj.size > 512 * 1024) continue;
          const content = await fileObj.text();
          if (content.includes('\u0000')) continue;
          filesOut.push({
            id: `local:${relPath}`,
            path: relPath,
            language: detectLangLabel(relPath),
            content,
            size_bytes: fileObj.size,
            isLocal: true
          });
        } catch {}
      }
    }
    if (!hasAnyChild && prefix) {
      emptyFoldersOut.push(prefix);
    }
  }

  async function reloadLocalProjectFiles() {
    if (!ws.localRootHandle) return;
    const filesOut = [];
    const emptyFoldersOut = [];
    await readLocalTreeRecursive(ws.localRootHandle, '', filesOut, emptyFoldersOut);
    filesOut.sort((a, b) => a.path.localeCompare(b.path));
    ws.files = filesOut;
    ws.virtualFolders = new Set(emptyFoldersOut);
    const entryCandidate =
      ws.files.find((f) => f.path === (ws.activeProject?.entry_file || 'index.html'))?.path ||
      ws.files.find((f) => f.path.endsWith('.html') || f.path.endsWith('.php'))?.path ||
      ws.files[0]?.path ||
      '';
    ws.activeProject = {
      id: `local:${ws.localRootHandle.name}`,
      name: `[Lokal] ${ws.localRootHandle.name}`,
      entry_file: entryCandidate,
      file_count: filesOut.length,
      isLocal: true
    };
    ws.previewEntry = entryCandidate;

    const byPath = new Map(ws.files.map((f) => [f.path, f]));
    ws.openTabs = ws.openTabs
      .filter((t) => byPath.has(t.path))
      .map((t) => {
        const fresh = byPath.get(t.path);
        return t.dirty ? { ...t, fileId: fresh.id } : { ...t, fileId: fresh.id, savedContent: fresh.content, draftContent: fresh.content };
      });
    if (ws.activeFilePath && byPath.has(ws.activeFilePath)) {
      renderEditorForTab(ws.activeFilePath);
    } else if (ws.openTabs.length > 0) {
      ws.activeFilePath = ws.openTabs[0].path;
      renderEditorForTab(ws.activeFilePath);
    } else if (ws.files.length > 0 && entryCandidate) {
      openFileTab(entryCandidate);
    } else {
      ws.activeFilePath = '';
      renderEditorEmpty();
    }
    renderAllWorkspacePanels();
    renderProblemsDrawer();
    renderEditorOutline();
    scheduleLivePreviewRender(true);
  }

  async function openLocalProjectFolder() {
    const bridge = getBridge();
    if (isNativeLocalBridgeAvailable()) {
      try {
        const res = await window.OcongHybrid.localWorkspace.openSafFolder({ linkLiveSaf: true });
        if (res?.cancelled) return;
        const createdId = res?.id ? `native-local:${res.id}` : '';
        ws.openTabs = [];
        ws.activeFilePath = '';
        await refreshProjects(createdId);
        bridge?.showToast?.(`Folder perangkat "${res?.name || 'Lokal'}" dimuat (${res?.fileCount ?? ws.files.length} file).`, 'success');
      } catch (err) {
        bridge?.showToast?.(err?.message || 'Gagal membuka folder perangkat (SAF).', 'error');
      }
      return;
    }
    if (typeof window.showDirectoryPicker !== 'function') {
      bridge?.showToast?.('Browser ini belum mendukung File System Access API (Buka Folder Lokal). Gunakan Chrome/Edge desktop, APK Android Chat Ocong, atau Import ZIP.', 'error');
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      const granted = await verifyLocalDirPermission(handle, true);
      if (!granted) {
        bridge?.showToast?.('Izin akses baca/tulis folder lokal ditolak.', 'error');
        return;
      }
      ws.localRootHandle = handle;
      ws.nativeLocalProjectId = '';
      ws.openTabs = [];
      ws.activeFilePath = '';
      ws.activeProject = { id: `local:${handle.name}`, name: `[Lokal] ${handle.name}`, entry_file: '', isLocal: true };
      await reloadLocalProjectFiles();
      bridge?.showToast?.(`Folder lokal "${handle.name}" dimuat (${ws.files.length} file).`, 'success');
    } catch (err) {
      if (err?.name === 'AbortError') return;
      bridge?.showToast?.(err?.message || 'Gagal membuka folder lokal.', 'error');
    }
  }

  async function copyLocalDirRecursive(srcDir, destDir) {
    for await (const [name, handle] of srcDir.entries()) {
      if (handle.kind === 'directory') {
        const nextDest = await destDir.getDirectoryHandle(name, { create: true });
        await copyLocalDirRecursive(handle, nextDest);
      } else if (handle.kind === 'file') {
        const srcFile = await handle.getFile();
        const destFile = await destDir.getFileHandle(name, { create: true });
        const writable = await destFile.createWritable();
        await writable.write(await srcFile.arrayBuffer());
        await writable.close();
      }
    }
  }

  async function promptCreateFile(prefix = '') {
    const bridge = getBridge();
    if (!ws.activeProject) {
      bridge?.showToast('Pilih atau buat proyek dulu.', 'error');
      return;
    }
    bridge.showPrompt('Buat File Baru', prefix || '', async (inputPath) => {
      const clean = String(inputPath || '').trim().replace(/^\/+/, '');
      if (!clean || clean.endsWith('/')) return;
      try {
        if (isNativeLocalProjectActive()) {
          await window.OcongHybrid.localWorkspace.createFile(ws.activeProject.nativeProjectId, clean, '');
          const created = { id: `native-local-file:${clean}`, path: clean, language: detectLangLabel(clean), content: '', size_bytes: 0, isLocal: true, isNativeLocal: true };
          if (!ws.files.some((f) => f.path === clean)) ws.files.push(created);
          renderFileTree();
          renderPreviewEntryOptions();
          openFileTab(clean);
          setMobilePane('editor');
          bridge.showToast(`File lokal "${clean}" dibuat.`, 'success');
          return;
        }
        if (isDesktopLocalProjectActive()) {
          const ok = await verifyLocalDirPermission(ws.localRootHandle, true);
          if (!ok) throw new Error('Izin tulis folder lokal ditolak.');
          const parts = clean.split('/').filter(Boolean);
          const leafName = parts.pop();
          const dirHandle = await resolveLocalDirHandle(parts.join('/'), true);
          const fh = await dirHandle.getFileHandle(leafName, { create: true });
          const writable = await fh.createWritable();
          await writable.write('');
          await writable.close();
          const created = { id: `local:${clean}`, path: clean, language: detectLangLabel(clean), content: '', size_bytes: 0, isLocal: true };
          if (!ws.files.some((f) => f.path === clean)) ws.files.push(created);
          renderFileTree();
          renderPreviewEntryOptions();
          openFileTab(clean);
          setMobilePane('editor');
          bridge.showToast(`File lokal "${clean}" dibuat.`, 'success');
          return;
        }
        const data = await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/files`, {
          method: 'POST',
          body: JSON.stringify({ path: clean, content: '' })
        });
        ws.files.push(data.file);
        renderFileTree();
        renderPreviewEntryOptions();
        openFileTab(data.file.path);
        setMobilePane('editor');
        bridge.showToast(`File "${data.file.path}" dibuat.`, 'success');
      } catch (err) {
        bridge.showToast(err.message || 'Gagal membuat file.', 'error');
      }
    }, { placeholderKey: 'promptNewFile' });
  }

  async function promptCreateFolder() {
    const bridge = getBridge();
    if (!ws.activeProject) {
      bridge?.showToast('Pilih atau buat proyek dulu.', 'error');
      return;
    }
    bridge.showPrompt('Buat Folder Baru', '', async (folderPath) => {
      const clean = normalizeClientFolderPath(folderPath);
      if (!clean) {
        bridge.showToast('Path folder tidak valid.', 'error');
        return;
      }
      if (isDesktopLocalProjectActive()) {
        try {
          const ok = await verifyLocalDirPermission(ws.localRootHandle, true);
          if (!ok) throw new Error('Izin tulis folder lokal ditolak.');
          await resolveLocalDirHandle(clean, true);
        } catch (err) {
          bridge.showToast(err?.message || 'Gagal membuat folder lokal.', 'error');
          return;
        }
      }
      ws.virtualFolders.add(clean);
      renderFileTree();
      bridge.showToast(`Folder "${clean}" siap diisi file.`, 'info');
    }, { placeholderKey: 'promptNewFolder' });
  }

  function getFolderImpactSummary(folderPath) {
    const prefix = `${folderPath}/`;
    const files = ws.files.filter((f) => f.path.startsWith(prefix));
    const subfolderSet = new Set();
    ws.virtualFolders.forEach((vf) => {
      if (vf.startsWith(prefix)) subfolderSet.add(vf);
    });
    files.forEach((f) => {
      const rel = f.path.slice(prefix.length);
      if (rel.includes('/')) {
        const sub = `${prefix}${rel.slice(0, rel.lastIndexOf('/'))}`;
        subfolderSet.add(sub);
      }
    });
    const openTabs = ws.openTabs.filter((t) => t.path.startsWith(prefix));
    const dirtyTabs = openTabs.filter((t) => t.dirty);
    return {
      files,
      fileCount: files.length,
      subfolderCount: subfolderSet.size,
      openTabs,
      dirtyTabs
    };
  }

  function confirmDeleteFolder(rawFolderPath) {
    const bridge = getBridge();
    if (!ws.activeProject) return;
    const folderPath = normalizeClientFolderPath(rawFolderPath);
    if (!folderPath) {
      bridge?.showToast?.('Path folder tidak valid untuk dihapus.', 'error');
      return;
    }
    const impact = getFolderImpactSummary(folderPath);
    const parts = [];
    if (impact.fileCount === 0 && impact.subfolderCount === 0) {
      parts.push(`Folder "${folderPath}" kosong. Hapus folder ini?`);
    } else {
      parts.push(
        `Folder "${folderPath}" berisi ${impact.fileCount} file${impact.subfolderCount ? ` dan ${impact.subfolderCount} subfolder` : ''}. Semua file dan subfolder di dalamnya akan dihapus secara rekursif!`
      );
    }
    if (impact.dirtyTabs.length > 0) {
      parts.push(`PERINGATAN: ${impact.dirtyTabs.length} file memiliki perubahan belum disimpan yang akan ikut hilang.`);
    }
    if (!isLocalProjectActive() && impact.fileCount > 0) {
      parts.push('Backup checkpoint otomatis akan dibuat.');
    }

    bridge.showConfirm(
      'Hapus Folder?',
      parts.join('\n'),
      async () => {
        try {
          if (isNativeLocalProjectActive()) {
            await window.OcongHybrid.localWorkspace.deleteFolder(ws.activeProject.nativeProjectId, folderPath);
          } else if (isDesktopLocalProjectActive()) {
            const granted = await verifyLocalDirPermission(ws.localRootHandle, true);
            if (!granted) {
              throw new Error('Izin tulis folder lokal ditolak. Folder tidak dihapus.');
            }
            const segs = folderPath.split('/').filter(Boolean);
            const leafName = segs.pop();
            const parentHandle = await resolveLocalDirHandle(segs.join('/'), false);
            await parentHandle.removeEntry(leafName, { recursive: true });
          } else {
            const data = await bridge.apiFetch(
              `/api/projects/${encodeURIComponent(ws.activeProject.id)}/folders?path=${encodeURIComponent(folderPath)}`,
              { method: 'DELETE' }
            );
            if (data?.entryFile && ws.activeProject) {
              ws.activeProject.entry_file = data.entryFile;
              ws.previewEntry = data.entryFile;
            }
          }

          const prefix = `${folderPath}/`;
          Array.from(ws.virtualFolders).forEach((vf) => {
            if (vf === folderPath || vf.startsWith(prefix)) ws.virtualFolders.delete(vf);
          });
          Array.from(ws.collapsedFolders).forEach((cf) => {
            if (cf === folderPath || cf.startsWith(prefix)) ws.collapsedFolders.delete(cf);
          });
          ws.files = ws.files.filter((f) => !f.path.startsWith(prefix));
          const tabsToClose = ws.openTabs.filter((t) => t.path.startsWith(prefix)).map((t) => t.path);
          tabsToClose.forEach((p) => closeFileTab(p, true));

          if (ws.activeProject && (!ws.files.some((f) => f.path === ws.activeProject.entry_file))) {
            const fallback = ws.files.find((f) => f.path.endsWith('.html') || f.path.endsWith('.php'))?.path || ws.files[0]?.path || '';
            ws.activeProject.entry_file = fallback;
            ws.previewEntry = fallback;
          }

          renderFileTree();
          renderEditorTabs();
          renderPreviewEntryOptions();
          renderSourceControlHook();
          scheduleLivePreviewRender(true);
          if (!isLocalProjectActive()) {
            loadCheckpoints().catch(() => {});
          }
          bridge.showToast(
            `Folder "${folderPath}"${impact.fileCount ? ` (${impact.fileCount} file)` : ''} dihapus.`,
            'success'
          );
        } catch (err) {
          bridge.showToast(err?.message || 'Gagal menghapus folder.', 'error');
        }
      },
      { confirmLabel: 'Hapus Folder', cancelLabel: 'Batal' }
    );
  }

  async function promptRenameFolder(rawOldPath) {
    const bridge = getBridge();
    if (!ws.activeProject) return;
    const oldFolder = normalizeClientFolderPath(rawOldPath);
    if (!oldFolder) return;
    bridge.showPrompt(`Rename Folder (${oldFolder})`, oldFolder, async (nextInput) => {
      const nextFolder = normalizeClientFolderPath(nextInput);
      if (!nextFolder || nextFolder === oldFolder) return;
      if (nextFolder.startsWith(`${oldFolder}/`)) {
        bridge.showToast('Tidak dapat memindahkan folder ke dalam dirinya sendiri.', 'error');
        return;
      }
      const oldPrefix = `${oldFolder}/`;
      const nextPrefix = `${nextFolder}/`;
      try {
        if (isNativeLocalProjectActive()) {
          await window.OcongHybrid.localWorkspace.renameFolder(ws.activeProject.nativeProjectId, oldFolder, nextFolder);
          await loadNativeLocalProject(ws.activeProject.id);
        } else if (isDesktopLocalProjectActive()) {
          const granted = await verifyLocalDirPermission(ws.localRootHandle, true);
          if (!granted) throw new Error('Izin tulis folder lokal ditolak.');
          const srcDir = await resolveLocalDirHandle(oldFolder, false);
          const destDir = await resolveLocalDirHandle(nextFolder, true);
          await copyLocalDirRecursive(srcDir, destDir);
          const oldSegs = oldFolder.split('/');
          const oldLeaf = oldSegs.pop();
          const oldParent = await resolveLocalDirHandle(oldSegs.join('/'), false);
          await oldParent.removeEntry(oldLeaf, { recursive: true });
          await reloadLocalProjectFiles();
        } else {
          const data = await bridge.apiFetch(
            `/api/projects/${encodeURIComponent(ws.activeProject.id)}/folders`,
            { method: 'PATCH', body: JSON.stringify({ oldPath: oldFolder, newPath: nextFolder }) }
          );
          if (data?.entryFile && ws.activeProject) {
            ws.activeProject.entry_file = data.entryFile;
            ws.previewEntry = data.entryFile;
          }
          const updatedVirtual = new Set();
          ws.virtualFolders.forEach((vf) => {
            if (vf === oldFolder) updatedVirtual.add(nextFolder);
            else if (vf.startsWith(oldPrefix)) updatedVirtual.add(`${nextPrefix}${vf.slice(oldPrefix.length)}`);
            else updatedVirtual.add(vf);
          });
          ws.virtualFolders = updatedVirtual;

          ws.files.forEach((f) => {
            if (f.path.startsWith(oldPrefix)) {
              f.path = `${nextPrefix}${f.path.slice(oldPrefix.length)}`;
            }
          });
          ws.openTabs.forEach((t) => {
            if (t.path.startsWith(oldPrefix)) {
              t.path = `${nextPrefix}${t.path.slice(oldPrefix.length)}`;
            }
          });
          if (ws.activeFilePath.startsWith(oldPrefix)) {
            ws.activeFilePath = `${nextPrefix}${ws.activeFilePath.slice(oldPrefix.length)}`;
            renderEditorForTab(ws.activeFilePath);
          }
          renderFileTree();
          renderEditorTabs();
          renderPreviewEntryOptions();
          renderSourceControlHook();
        }
        bridge.showToast(`Folder diubah menjadi "${nextFolder}".`, 'success');
      } catch (err) {
        bridge.showToast(err?.message || 'Gagal rename folder.', 'error');
      }
    }, { placeholderKey: 'promptNewFolder' });
  }

  async function promptRenameFile(file) {
    const bridge = getBridge();
    if (!ws.activeProject || !file) return;
    bridge.showPrompt(`Ubah Path/Nama File (${file.path})`, file.path, async (nextPath) => {
      const clean = String(nextPath || '').trim().replace(/^\/+/, '');
      if (!clean || clean === file.path) return;
      try {
        let updatedFile;
        if (isNativeLocalProjectActive()) {
          await window.OcongHybrid.localWorkspace.renameFile(ws.activeProject.nativeProjectId, file.path, clean);
          updatedFile = { ...file, id: `native-local-file:${clean}`, path: clean, language: detectLangLabel(clean), isLocal: true, isNativeLocal: true };
        } else if (isDesktopLocalProjectActive()) {
          const ok = await verifyLocalDirPermission(ws.localRootHandle, true);
          if (!ok) throw new Error('Izin tulis folder lokal ditolak.');
          const parts = clean.split('/').filter(Boolean);
          const leafName = parts.pop();
          const dirHandle = await resolveLocalDirHandle(parts.join('/'), true);
          const fh = await dirHandle.getFileHandle(leafName, { create: true });
          const writable = await fh.createWritable();
          await writable.write(file.content || '');
          await writable.close();
          const oldParts = file.path.split('/').filter(Boolean);
          const oldLeaf = oldParts.pop();
          const oldDir = await resolveLocalDirHandle(oldParts.join('/'), false);
          await oldDir.removeEntry(oldLeaf);
          updatedFile = { ...file, id: `local:${clean}`, path: clean, language: detectLangLabel(clean) };
        } else {
          const data = await bridge.apiFetch(
            `/api/projects/${encodeURIComponent(ws.activeProject.id)}/files/${encodeURIComponent(file.id)}`,
            { method: 'PATCH', body: JSON.stringify({ path: clean }) }
          );
          updatedFile = data.file;
        }
        const oldPath = file.path;
        Object.assign(file, updatedFile);
        const tab = ws.openTabs.find((t) => t.path === oldPath);
        if (tab) {
          tab.fileId = updatedFile.id;
          tab.path = updatedFile.path;
          tab.language = updatedFile.language;
        }
        if (ws.activeFilePath === oldPath) {
          ws.activeFilePath = updatedFile.path;
          renderEditorForTab(ws.activeFilePath);
        }
        renderFileTree();
        renderEditorTabs();
        renderPreviewEntryOptions();
        bridge.showToast(`File diubah menjadi "${updatedFile.path}".`, 'success');
      } catch (err) {
        bridge.showToast(err.message || 'Gagal rename file.', 'error');
      }
    }, { placeholderKey: 'promptNewFile' });
  }

  async function duplicateFile(file) {
    const bridge = getBridge();
    if (!ws.activeProject || !file) return;
    try {
      if (isNativeLocalProjectActive()) {
        const base = file.path.includes('/') ? file.path.slice(file.path.lastIndexOf('/') + 1) : file.path;
        const dir = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';
        const dotIdx = base.lastIndexOf('.');
        const stem = dotIdx > 0 ? base.slice(0, dotIdx) : base;
        const ext = dotIdx > 0 ? base.slice(dotIdx) : '';
        const existingPaths = new Set(ws.files.map((f) => f.path));
        let counter = 1;
        let nextPath = `${dir ? `${dir}/` : ''}${stem}-copy${ext}`;
        while (existingPaths.has(nextPath)) {
          counter += 1;
          nextPath = `${dir ? `${dir}/` : ''}${stem}-copy${counter}${ext}`;
        }
        await window.OcongHybrid.localWorkspace.duplicateFile(ws.activeProject.nativeProjectId, file.path, nextPath);
        const created = { id: `native-local-file:${nextPath}`, path: nextPath, language: file.language, content: file.content || '', size_bytes: (file.content || '').length, isLocal: true, isNativeLocal: true };
        ws.files.push(created);
        renderFileTree();
        renderPreviewEntryOptions();
        openFileTab(created.path);
        bridge.showToast(`File diduplikat: ${created.path}`, 'success');
        return;
      }
      if (isDesktopLocalProjectActive()) {
        const ok = await verifyLocalDirPermission(ws.localRootHandle, true);
        if (!ok) throw new Error('Izin tulis folder lokal ditolak.');
        const base = file.path.includes('/') ? file.path.slice(file.path.lastIndexOf('/') + 1) : file.path;
        const dir = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';
        const dotIdx = base.lastIndexOf('.');
        const stem = dotIdx > 0 ? base.slice(0, dotIdx) : base;
        const ext = dotIdx > 0 ? base.slice(dotIdx) : '';
        const nextPath = `${dir ? `${dir}/` : ''}${stem}-copy${ext}`;
        const dirHandle = await resolveLocalDirHandle(dir, true);
        const fh = await dirHandle.getFileHandle(`${stem}-copy${ext}`, { create: true });
        const w = await fh.createWritable();
        await w.write(file.content || '');
        await w.close();
        const created = { id: `local:${nextPath}`, path: nextPath, language: file.language, content: file.content || '', size_bytes: (file.content || '').length, isLocal: true };
        ws.files.push(created);
        renderFileTree();
        renderPreviewEntryOptions();
        openFileTab(created.path);
        bridge.showToast(`File diduplikat: ${created.path}`, 'success');
        return;
      }
      const data = await bridge.apiFetch(
        `/api/projects/${encodeURIComponent(ws.activeProject.id)}/files/${encodeURIComponent(file.id)}/duplicate`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      ws.files.push(data.file);
      renderFileTree();
      renderPreviewEntryOptions();
      openFileTab(data.file.path);
      bridge.showToast(`File diduplikat: ${data.file.path}`, 'success');
    } catch (err) {
      bridge.showToast(err.message || 'Gagal menduplikat file.', 'error');
    }
  }

  function confirmDeleteFile(file) {
    const bridge = getBridge();
    if (!ws.activeProject || !file) return;
    bridge.showConfirm('Hapus File?', `Hapus "${file.path}"?${isLocalProjectActive() ? ' File akan dihapus langsung dari folder lokal.' : ' Backup checkpoint otomatis akan dibuat.'}`, async () => {
      try {
        if (isNativeLocalProjectActive()) {
          await window.OcongHybrid.localWorkspace.deleteFile(ws.activeProject.nativeProjectId, file.path);
        } else if (isDesktopLocalProjectActive()) {
          const ok = await verifyLocalDirPermission(ws.localRootHandle, true);
          if (!ok) throw new Error('Izin tulis folder lokal ditolak.');
          const parts = file.path.split('/').filter(Boolean);
          const leafName = parts.pop();
          const dirHandle = await resolveLocalDirHandle(parts.join('/'), false);
          await dirHandle.removeEntry(leafName);
        } else {
          await bridge.apiFetch(
            `/api/projects/${encodeURIComponent(ws.activeProject.id)}/files/${encodeURIComponent(file.id)}`,
            { method: 'DELETE' }
          );
        }
        ws.files = ws.files.filter((f) => f.id !== file.id);
        closeFileTab(file.path, true);
        renderFileTree();
        renderPreviewEntryOptions();
        scheduleLivePreviewRender(true);
        if (!isLocalProjectActive()) {
          loadCheckpoints().catch(() => {});
        }
        bridge.showToast(`File "${file.path}" dihapus.`, 'success');
      } catch (err) {
        bridge.showToast(err.message || 'Gagal menghapus file.', 'error');
      }
    }, { confirmLabel: 'Hapus File', cancelLabel: 'Batal' });
  }

  // ---------------------------------------------------------------------------
  // Editor Preferences, Diagnostics, Outline, Breadcrumbs, History & Context Menus
  // ---------------------------------------------------------------------------

  function loadEditorPrefs() {
    try {
      const raw = localStorage.getItem('ocong_ws_editor_prefs');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed.lineNumbers === 'boolean') ws.editorPrefs.lineNumbers = parsed.lineNumbers;
        if (typeof parsed.highlightActiveLine === 'boolean') ws.editorPrefs.highlightActiveLine = parsed.highlightActiveLine;
        if (typeof parsed.indentGuides === 'boolean') ws.editorPrefs.indentGuides = parsed.indentGuides;
        if (typeof parsed.minimap === 'boolean') ws.editorPrefs.minimap = parsed.minimap;
        if (typeof parsed.stickyScroll === 'boolean') ws.editorPrefs.stickyScroll = parsed.stickyScroll;
        if (typeof parsed.wordWrap === 'boolean') ws.editorPrefs.wordWrap = parsed.wordWrap;
        if (typeof parsed.diagnostics === 'boolean') ws.editorPrefs.diagnostics = parsed.diagnostics;
        if (Number(parsed.tabSize) === 4 || Number(parsed.tabSize) === 2) ws.editorPrefs.tabSize = Number(parsed.tabSize);
        if (Number(parsed.fontSize) >= 11 && Number(parsed.fontSize) <= 20) ws.editorPrefs.fontSize = Number(parsed.fontSize);
      }
    } catch {}
    const bridgeFont = parseInt(getBridge()?.getState?.()?.settings?.preferences?.codeFontSize || '', 10);
    if (Number.isFinite(bridgeFont) && bridgeFont >= 11 && bridgeFont <= 20) {
      ws.editorPrefs.fontSize = bridgeFont;
    }
    syncEditorPrefsUI();
  }

  function saveEditorPrefs() {
    try {
      localStorage.setItem('ocong_ws_editor_prefs', JSON.stringify(ws.editorPrefs));
    } catch {}
  }

  function syncEditorPrefsUI() {
    if ($('ws-pref-line-numbers')) $('ws-pref-line-numbers').checked = ws.editorPrefs.lineNumbers !== false;
    if ($('ws-pref-active-line')) $('ws-pref-active-line').checked = ws.editorPrefs.highlightActiveLine !== false;
    if ($('ws-pref-indent-guides')) $('ws-pref-indent-guides').checked = ws.editorPrefs.indentGuides !== false;
    if ($('ws-pref-minimap')) $('ws-pref-minimap').checked = Boolean(ws.editorPrefs.minimap);
    if ($('ws-pref-sticky-scroll')) $('ws-pref-sticky-scroll').checked = Boolean(ws.editorPrefs.stickyScroll);
    if ($('ws-pref-word-wrap')) $('ws-pref-word-wrap').checked = Boolean(ws.editorPrefs.wordWrap);
    if ($('ws-pref-diagnostics')) $('ws-pref-diagnostics').checked = Boolean(ws.editorPrefs.diagnostics);
    if ($('ws-pref-tab-size')) $('ws-pref-tab-size').value = String(ws.editorPrefs.tabSize);
    if ($('ws-pref-font-size')) $('ws-pref-font-size').value = String(ws.editorPrefs.fontSize);
    updateEditorStatusbar();
  }

  function applyEditorPrefsToInstance() {
    if (!ws.editor) return;
    ws.editor.setLineNumbersEnabled?.(ws.editorPrefs.lineNumbers !== false);
    ws.editor.setHighlightActiveLine?.(ws.editorPrefs.highlightActiveLine !== false);
    ws.editor.setIndentGuidesEnabled?.(ws.editorPrefs.indentGuides !== false);
    ws.editor.setMinimapEnabled?.(ws.editorPrefs.minimap);
    ws.editor.setStickyScrollEnabled?.(ws.editorPrefs.stickyScroll);
    ws.editor.setWordWrap?.(ws.editorPrefs.wordWrap);
    ws.editor.setDiagnosticsEnabled?.(ws.editorPrefs.diagnostics);
    ws.editor.setIndentSize?.(ws.editorPrefs.tabSize);
    ws.editor.setFontSize?.(`${ws.editorPrefs.fontSize}px`);
  }

  function updateEditorStatusbar(cursorInfo = null) {
    const cur = cursorInfo || ws.editor?.getCursorPos?.() || { line: 1, col: 1 };
    const cursorEl = $('ws-status-cursor');
    if (cursorEl) {
      cursorEl.textContent = `Ln ${cur.line}, Col ${cur.col}${cur.cursors > 1 ? ` (${cur.cursors} cursors)` : ''}`;
    }
    const indentEl = $('ws-status-indent');
    if (indentEl) indentEl.textContent = `${ws.editorPrefs.tabSize} Spaces`;
    const wrapEl = $('ws-status-wrap');
    if (wrapEl) {
      wrapEl.textContent = `Wrap: ${ws.editorPrefs.wordWrap ? 'On' : 'Off'}`;
      wrapEl.classList.toggle('active', Boolean(ws.editorPrefs.wordWrap));
    }
    const mapEl = $('ws-status-minimap');
    if (mapEl) {
      mapEl.textContent = `Minimap: ${ws.editorPrefs.minimap ? 'On' : 'Off'}`;
      mapEl.classList.toggle('active', Boolean(ws.editorPrefs.minimap));
    }
    const langEl = $('ws-status-lang');
    if (langEl) {
      langEl.textContent = ws.activeFilePath ? detectLangLabel(ws.activeFilePath) : 'text';
    }
    let errs = 0;
    let warns = 0;
    ws.diagnosticsByPath.forEach((items) => {
      if (!Array.isArray(items)) return;
      for (const d of items) {
        if (d.severity === 'error') errs += 1;
        else if (d.severity === 'warning' || d.severity === 'info') warns += 1;
      }
    });
    const errEl = $('ws-status-err-count');
    const warnEl = $('ws-status-warn-count');
    const probBtn = $('ws-status-problems');
    const badgeEl = $('ws-problems-count-badge');
    if (errEl) errEl.textContent = `${errs} Errors`;
    if (warnEl) warnEl.textContent = `${warns} Warnings`;
    if (probBtn) probBtn.classList.toggle('has-errors', errs > 0);
    if (badgeEl) badgeEl.textContent = String(errs + warns);
  }

  function logWorkspaceOutput(msg, level = 'info') {
    const time = new Date().toLocaleTimeString('id-ID', { hour12: false });
    ws.outputLogs.push({ time, level, message: String(msg || '') });
    if (ws.outputLogs.length > 120) ws.outputLogs.shift();
    const list = $('ws-output-list');
    if (!list) return;
    list.innerHTML = '';
    if (ws.outputLogs.length === 0) {
      list.innerHTML = '<p class="ws-tree-empty">Belum ada output editor.</p>';
      return;
    }
    ws.outputLogs.forEach((entry) => {
      const row = document.createElement('div');
      row.className = `ws-output-item ${entry.level}`;
      row.innerHTML = `<span class="ws-output-time">[${escapeHtml(entry.time)}]</span><span>${escapeHtml(entry.message)}</span>`;
      list.appendChild(row);
    });
    list.scrollTop = list.scrollHeight;
  }

  function handleActiveEditorDiagnostics(items) {
    if (!ws.activeFilePath) return;
    ws.activeDiagnostics = Array.isArray(items) ? items : [];
    ws.diagnosticsByPath.set(ws.activeFilePath, ws.activeDiagnostics);
    renderProblemsDrawer();
    updateEditorStatusbar();
  }

  function renderProblemsDrawer() {
    const host = $('ws-problems-list');
    if (!host) return;
    host.innerHTML = '';
    const all = [];
    ws.diagnosticsByPath.forEach((items, filePath) => {
      if (!Array.isArray(items)) return;
      items.forEach((item) => {
        all.push({ ...item, path: filePath });
      });
    });
    if (all.length === 0) {
      host.innerHTML = '<p class="ws-tree-empty">Tidak ada error atau peringatan terdeteksi.</p>';
      return;
    }
    all.slice(0, 80).forEach((d) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ws-problem-item ${d.severity || 'error'}`;
      btn.innerHTML = `
        <span class="ws-problem-sev">${escapeHtml((d.severity || 'err').toUpperCase())}</span>
        <span class="ws-problem-msg">${escapeHtml(d.message)}</span>
        <span class="ws-problem-loc">${escapeHtml(d.path)}:${Number(d.line || 1)}:${Number(d.col || 1)}</span>
      `;
      btn.addEventListener('click', () => {
        openFileTab(d.path, d.line || 1, { col: d.col || 1 });
      });
      host.appendChild(btn);
    });
  }

  function isDrawerTerminalLayout(layout = ws.layout) {
    return layout === 'editor' || layout === 'focus';
  }

  function moveTerminalNode(node, target) {
    if (!node || !target) return;
    if (node.parentElement === target) return;
    if (Array.isArray(target.children) && target.children.includes(node)) return;
    if (typeof target.appendChild === 'function') {
      target.appendChild(node);
    }
  }

  function isTerminalHostedInDrawer() {
    return (
      isDrawerTerminalLayout() &&
      !ws.drawerCollapsed &&
      ws.drawerTab === 'terminal' &&
      Boolean($('ws-drawer-terminal-host')) &&
      Boolean($('ws-terminal-pane'))
    );
  }

  function syncTerminalHostLocation() {
    const termPane = $('ws-terminal-pane');
    const drawerHost = $('ws-drawer-terminal-host');
    const wbPaneHost = $('ws-terminal-pane-wb-host');
    if (!termPane || !drawerHost || !wbPaneHost) return;

    const termMeta = $('ws-terminal-meta');
    const drawerMetaSlot = $('ws-drawer-terminal-meta-slot');
    const wbMetaHost = $('ws-terminal-meta-wb-host');

    const stopBtn = $('ws-terminal-stop-btn');
    const clearBtn = $('ws-terminal-clear-btn');
    const restartBtn = $('ws-terminal-restart-btn');
    const drawerActionsSlot = $('ws-drawer-terminal-actions-slot');
    const wbActionsHost = $('ws-terminal-actions-wb-host');

    const showInDrawer = isDrawerTerminalLayout() && !ws.drawerCollapsed && ws.drawerTab === 'terminal';

    if (showInDrawer) {
      moveTerminalNode(termPane, drawerHost);
      termPane.classList.remove('hidden');
      drawerHost.classList.remove('hidden');
      if (termMeta && drawerMetaSlot) {
        moveTerminalNode(termMeta, drawerMetaSlot);
        drawerMetaSlot.classList.remove('hidden');
      }
      if (drawerActionsSlot) {
        if (stopBtn) moveTerminalNode(stopBtn, drawerActionsSlot);
        if (clearBtn) {
          moveTerminalNode(clearBtn, drawerActionsSlot);
          clearBtn.classList.remove('hidden');
        }
        if (restartBtn) {
          moveTerminalNode(restartBtn, drawerActionsSlot);
          restartBtn.classList.remove('hidden');
        }
        drawerActionsSlot.classList.remove('hidden');
      }
    } else {
      moveTerminalNode(termPane, wbPaneHost);
      drawerHost.classList.add('hidden');
      if (termMeta && wbMetaHost) moveTerminalNode(termMeta, wbMetaHost);
      if (drawerMetaSlot) drawerMetaSlot.classList.add('hidden');
      if (wbActionsHost) {
        if (stopBtn) moveTerminalNode(stopBtn, wbActionsHost);
        if (clearBtn) moveTerminalNode(clearBtn, wbActionsHost);
        if (restartBtn) moveTerminalNode(restartBtn, wbActionsHost);
      }
      if (drawerActionsSlot) drawerActionsSlot.classList.add('hidden');

      const showTermInWb = ws.consoleTab === 'terminal';
      termPane.classList.toggle('hidden', !showTermInWb);
      if (clearBtn) clearBtn.classList.toggle('hidden', !showTermInWb);
      if (restartBtn) restartBtn.classList.toggle('hidden', !showTermInWb);
    }
    updateTerminalStatusUI();
  }

  function setEditorBottomDrawer(collapsed, tab = '') {
    ws.drawerCollapsed = Boolean(collapsed);
    if (tab) {
      ws.drawerTab = (tab === 'terminal' && !isDrawerTerminalLayout()) ? 'problems' : tab;
    } else if (ws.drawerTab === 'terminal' && !isDrawerTerminalLayout()) {
      ws.drawerTab = 'problems';
    }
    const drawer = $('ws-editor-bottom-drawer');
    const body = $('ws-drawer-body');
    const toggleBtn = $('ws-drawer-toggle-btn');
    const clearBtn = $('ws-drawer-clear-btn');
    if (drawer) {
      drawer.classList.toggle('collapsed', ws.drawerCollapsed);
      drawer.setAttribute('data-drawer-tab', ws.drawerTab);
    }
    if (body) body.classList.toggle('hidden', ws.drawerCollapsed);
    if (toggleBtn) {
      toggleBtn.textContent = ws.drawerCollapsed ? 'Buka' : 'Tutup';
      toggleBtn.setAttribute('aria-expanded', String(!ws.drawerCollapsed));
    }
    if (clearBtn) {
      clearBtn.classList.toggle('hidden', ws.drawerCollapsed || ws.drawerTab !== 'output');
    }
    document.querySelectorAll('.ws-drawer-tab[data-ws-drawer]').forEach((b) => {
      const active = b.dataset.wsDrawer === ws.drawerTab;
      b.classList.toggle('active', active);
      b.setAttribute?.('aria-selected', active ? 'true' : 'false');
    });
    $('ws-problems-list')?.classList.toggle('hidden', ws.drawerTab !== 'problems');
    $('ws-symbols-list')?.classList.toggle('hidden', ws.drawerTab !== 'symbols');
    $('ws-output-list')?.classList.toggle('hidden', ws.drawerTab !== 'output');

    syncTerminalHostLocation();

    if (!ws.drawerCollapsed) {
      if (ws.drawerTab === 'problems') renderProblemsDrawer();
      else if (ws.drawerTab === 'symbols') renderEditorOutline();
      else if (ws.drawerTab === 'output' && ws.outputLogs.length === 0) logWorkspaceOutput('Editor diagnostics & output siap.', 'info');
      else if (ws.drawerTab === 'terminal' && isDrawerTerminalLayout()) {
        if (ws.activeProject?.id && !ws.terminal.connected && !ws.terminal.connecting && !ws.terminal.unavailableMessage) {
          connectTerminalForProject(ws.activeProject.id, { restart: false }).catch(() => {});
        }
        const termOut = $('ws-terminal-output');
        if (termOut) termOut.scrollTop = termOut.scrollHeight;
        setTimeout(() => $('ws-terminal-input')?.focus(), 20);
      }
    }
  }

  function extractFallbackSymbols(code, lang) {
    const out = [];
    const lines = String(code || '').split('\n');
    const re = /^(?:export\s+)?(?:async\s+)?(?:function\s+([A-Za-z_$][A-Za-z0-9_$]*)|class\s+([A-Za-z_$][A-Za-z0-9_$]*)|(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>)/;
    const cssRe = /^\s*([.#@]?[A-Za-z0-9_.:[\]="'>~+\s-]{2,50})\s*\{/;
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      if (lang === 'css' || lang === 'scss' || lang === 'sass') {
        const cm = ln.match(cssRe);
        if (cm) out.push({ name: cm[1].trim(), kind: 'selector', line: i + 1 });
      } else {
        const m = ln.match(re);
        if (m) {
          const name = m[1] || m[2] || m[3];
          if (name) out.push({ name, kind: m[2] ? 'class' : 'function', line: i + 1 });
        }
      }
      if (out.length >= 60) break;
    }
    return out;
  }

  function renderEditorOutline() {
    const tab = ws.openTabs.find((t) => t.path === ws.activeFilePath);
    const listEl = $('ws-outline-list');
    const drawerListEl = $('ws-symbols-list');
    const countEl = $('ws-outline-count');
    let symbols = [];
    if (tab) {
      symbols = ws.editor?.getDocumentSymbols?.()
        || window.OcongCodeMirror?.extractDocumentFunctionsAndSymbols?.(tab.draftContent, detectLangLabel(tab.path))
        || extractFallbackSymbols(tab.draftContent, detectLangLabel(tab.path));
    }
    if (countEl) countEl.textContent = String(symbols.length);
    const populate = (host) => {
      if (!host) return;
      host.innerHTML = '';
      if (!tab || symbols.length === 0) {
        host.innerHTML = `<p class="ws-tree-empty">${tab ? 'Belum ada simbol terdeteksi.' : 'Buka file untuk melihat simbol.'}</p>`;
        return;
      }
      symbols.slice(0, 80).forEach((sym) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ws-outline-item';
        btn.innerHTML = `
          <span class="ws-outline-kind">${escapeHtml(sym.kind || 'sym')}</span>
          <span class="ws-outline-name">${escapeHtml(sym.name)}</span>
          <span class="ws-outline-line">:${Number(sym.line || 1)}</span>
        `;
        btn.addEventListener('click', () => {
          openFileTab(tab.path, sym.line || 1);
          setMobilePane('editor');
        });
        host.appendChild(btn);
      });
    };
    populate(listEl);
    populate(drawerListEl);
  }

  function pushNavHistory(path, line = 1) {
    if (!path || ws.isNavigatingHistory) return;
    const ln = Math.max(1, Number(line) || 1);
    const current = ws.navHistory[ws.navHistoryIndex];
    if (current && current.path === path && current.line === ln) return;
    if (ws.navHistoryIndex < ws.navHistory.length - 1) {
      ws.navHistory = ws.navHistory.slice(0, ws.navHistoryIndex + 1);
    }
    ws.navHistory.push({ path, line: ln });
    if (ws.navHistory.length > 50) {
      ws.navHistory.shift();
    }
    ws.navHistoryIndex = ws.navHistory.length - 1;
    updateNavButtons();
  }

  function updateNavButtons() {
    const backBtn = $('ws-nav-back-btn');
    const fwdBtn = $('ws-nav-forward-btn');
    if (backBtn) backBtn.disabled = ws.navHistoryIndex <= 0;
    if (fwdBtn) fwdBtn.disabled = ws.navHistoryIndex < 0 || ws.navHistoryIndex >= ws.navHistory.length - 1;
  }

  function goBackNav() {
    if (ws.navHistoryIndex <= 0) return;
    ws.navHistoryIndex -= 1;
    const entry = ws.navHistory[ws.navHistoryIndex];
    updateNavButtons();
    if (entry) {
      ws.isNavigatingHistory = true;
      openFileTab(entry.path, entry.line, { fromHistory: true });
      ws.isNavigatingHistory = false;
    }
  }

  function goForwardNav() {
    if (ws.navHistoryIndex >= ws.navHistory.length - 1) return;
    ws.navHistoryIndex += 1;
    const entry = ws.navHistory[ws.navHistoryIndex];
    updateNavButtons();
    if (entry) {
      ws.isNavigatingHistory = true;
      openFileTab(entry.path, entry.line, { fromHistory: true });
      ws.isNavigatingHistory = false;
    }
  }

  function handleGoToDefinition(target) {
    if (!target || !target.path) return;
    pushNavHistory(ws.activeFilePath, ws.editor?.getCursorPos?.()?.line || 1);
    openFileTab(target.path, target.line || 1, { col: target.col || 1 });
    setMobilePane('editor');
    getBridge()?.showToast?.(`Definition: ${target.symbol || target.path} (${target.path}:${target.line || 1})`, 'info');
  }

  function handleEditorCursorUpdate(info) {
    updateEditorStatusbar(info);
    const tab = ws.openTabs.find((t) => t.path === ws.activeFilePath);
    if (tab) renderInteractiveBreadcrumbs(tab);
  }

  function handleEditorFeatureChange(chg) {
    if (!chg || typeof chg !== 'object') return;
    let changed = false;
    for (const key of ['lineNumbers', 'highlightActiveLine', 'indentGuides', 'minimap', 'stickyScroll', 'wordWrap', 'diagnostics']) {
      if (typeof chg[key] === 'boolean' && ws.editorPrefs[key] !== chg[key]) {
        ws.editorPrefs[key] = chg[key];
        changed = true;
      }
    }
    if (changed) {
      saveEditorPrefs();
      syncEditorPrefsUI();
    }
  }

  function renderInteractiveBreadcrumbs(tab) {
    const crumb = $('ws-file-breadcrumb');
    if (!crumb) return;
    if (!tab) {
      crumb.textContent = 'Belum ada file terbuka';
      return;
    }
    const parts = tab.path.split('/');
    crumb.innerHTML = '';
    let acc = '';
    parts.forEach((seg, idx) => {
      const isLast = idx === parts.length - 1;
      acc = acc ? `${acc}/${seg}` : seg;
      const folderAcc = acc;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ws-crumb-seg ${isLast ? 'file' : 'folder'}`;
      btn.textContent = seg;
      btn.title = isLast ? tab.path : `Filter folder ${folderAcc}`;
      btn.addEventListener('click', () => {
        if (isLast) {
          ws.editor?.focus?.();
        } else {
          setExplorerTab('files');
          ws.collapsedFolders.delete(folderAcc);
          ws.fileFilter = `${folderAcc}/`;
          const searchInput = $('ws-file-search-input');
          if (searchInput) searchInput.value = ws.fileFilter;
          renderFileTree();
        }
      });
      crumb.appendChild(btn);
      if (!isLast) {
        const sep = document.createElement('span');
        sep.className = 'ws-crumb-sep';
        sep.textContent = '/';
        crumb.appendChild(sep);
      }
    });

    const scopes = ws.editor?.getActiveScopeBreadcrumbs?.() || [];
    if (scopes.length > 0) {
      const topScope = scopes[scopes.length - 1];
      const sep = document.createElement('span');
      sep.className = 'ws-crumb-sep';
      sep.textContent = '›';
      const symBtn = document.createElement('button');
      symBtn.type = 'button';
      symBtn.className = 'ws-crumb-seg symbol';
      symBtn.textContent = topScope.label;
      symBtn.title = `Lompat ke baris ${topScope.line}`;
      symBtn.addEventListener('click', () => {
        ws.editor?.goToLine?.(topScope.line, 1);
      });
      crumb.append(sep, symBtn);
    }
  }

  function clearPopoverMenuPosition(menu) {
    if (!menu?.style) return;
    menu.style.removeProperty('position');
    menu.style.removeProperty('top');
    menu.style.removeProperty('left');
    menu.style.removeProperty('right');
    menu.style.removeProperty('bottom');
    menu.style.removeProperty('max-height');
    menu.style.removeProperty('max-width');
    menu.style.removeProperty('overflow-y');
  }

  function positionPopoverMenu(menu, anchorBtn, { align = 'left' } = {}) {
    if (!menu || !anchorBtn?.getBoundingClientRect) return;
    const rect = anchorBtn.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return;
    const pad = 8;
    const gap = 6;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    menu.style.position = 'fixed';
    menu.style.right = 'auto';
    menu.style.bottom = 'auto';
    menu.style.maxWidth = `${Math.max(160, vw - pad * 2)}px`;
    menu.style.maxHeight = `${Math.max(120, Math.min(420, vh - pad * 2))}px`;
    menu.style.overflowY = 'auto';
    const menuW = Math.min(Number(menu.offsetWidth) || 210, Math.max(160, vw - pad * 2));
    const naturalH = Number(menu.scrollHeight) || Number(menu.offsetHeight) || 240;
    const spaceBelow = vh - rect.bottom - gap - pad;
    const spaceAbove = rect.top - gap - pad;
    let top;
    let availH;
    if (spaceBelow >= naturalH || spaceBelow >= spaceAbove) {
      availH = Math.max(120, Math.min(420, spaceBelow));
      top = Math.min(rect.bottom + gap, Math.max(pad, vh - Math.min(naturalH, availH) - pad));
    } else {
      availH = Math.max(120, Math.min(420, spaceAbove));
      top = Math.max(pad, rect.top - gap - Math.min(naturalH, availH));
    }
    const rawLeft = align === 'right' ? rect.right - menuW : rect.left;
    const left = Math.max(pad, Math.min(vw - menuW - pad, rawLeft));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
    menu.style.maxHeight = `${Math.round(availH)}px`;
  }

  function closeAllFloatingMenus() {
    let closed = false;
    const hide = (id, clearPos = false) => {
      const node = $(id);
      if (node && clearPos) clearPopoverMenuPosition(node);
      if (node && !node.classList.contains('hidden')) {
        node.classList.add('hidden');
        closed = true;
      }
    };
    hide('ws-project-menu', true);
    $('ws-project-menu-btn')?.setAttribute('aria-expanded', 'false');
    hide('ws-editor-more-menu', true);
    $('ws-more-editor-btn')?.setAttribute('aria-expanded', 'false');
    hide('ws-editor-context-menu');
    hide('ws-tab-context-menu');
    hide('ws-explorer-context-menu');
    return closed;
  }

  function showFloatingContextMenu(menuId, event) {
    const menu = $(menuId);
    if (!menu) return;
    event?.preventDefault?.();
    event?.stopPropagation?.();
    getBridge()?.closePopoversAndMenus?.({ exceptWorkspace: true });
    closeAllFloatingMenus();
    menu.classList.remove('hidden');
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const menuW = Number(menu.offsetWidth) || 220;
    const menuH = Number(menu.offsetHeight) || 260;
    const rawX = Number(event?.clientX) || 120;
    const rawY = Number(event?.clientY) || 120;
    const x = Math.min(Math.max(8, rawX), Math.max(8, vw - menuW - 8));
    let y = Math.max(8, rawY);
    if (y + menuH > vh - 8) {
      const flipped = rawY - menuH;
      y = flipped >= 8 ? flipped : Math.max(8, vh - menuH - 8);
    }
    menu.style.left = `${Math.round(x)}px`;
    menu.style.top = `${Math.round(y)}px`;
  }

  function showEditorContextMenu(event) {
    showFloatingContextMenu('ws-editor-context-menu', event);
  }

  function showTabContextMenu(event, tabPath) {
    ws.contextTabPath = tabPath;
    showFloatingContextMenu('ws-tab-context-menu', event);
  }

  function showExplorerContextMenu(event) {
    const item = ws.contextExplorerItem;
    const menu = $('ws-explorer-context-menu');
    if (!menu) return;
    const isFile = item?.type === 'file';
    const isFolder = item?.type === 'folder';
    menu.querySelectorAll?.('[data-ws-ex-ctx]')?.forEach?.((btn) => {
      const act = btn.dataset.wsExCtx;
      if (['rename', 'delete'].includes(act)) {
        btn.classList.toggle('hidden', !isFile && !isFolder);
        if (act === 'rename') btn.textContent = isFolder ? 'Rename Folder' : 'Rename File';
        if (act === 'delete') btn.textContent = isFolder ? 'Hapus Folder' : 'Hapus File';
      } else if (['duplicate', 'copy', 'set-entry'].includes(act)) {
        btn.classList.toggle('hidden', !isFile);
      } else if (act === 'copy-path') {
        btn.classList.toggle('hidden', !isFile && !isFolder);
      }
      if (act === 'paste') {
        btn.classList.toggle('hidden', !ws.clipboardFile);
      }
    });
    showFloatingContextMenu('ws-explorer-context-menu', event);
  }

  function formatActiveDocument() {
    const bridge = getBridge();
    if (!ws.activeFilePath) {
      bridge?.showToast?.('Buka file terlebih dahulu.', 'info');
      return;
    }
    if (ws.editor && typeof ws.editor.formatDocument === 'function') {
      const res = ws.editor.formatDocument();
      if (res?.ok) {
        logWorkspaceOutput(`Format dokumen: ${ws.activeFilePath}${res.changed ? ' (diperbarui)' : ' (sudah rapi)'}`);
        bridge?.showToast?.(res.changed ? `Kode "${ws.activeFilePath}" dirapikan.` : 'Kode sudah rapi.', 'success');
      } else {
        bridge?.showToast?.(res?.reason || 'Bahasa file ini belum didukung untuk auto-format.', 'info');
      }
      return;
    }
    const tab = ws.openTabs.find((t) => t.path === ws.activeFilePath);
    const fmt = window.OcongCodeMirror?.formatCode;
    if (tab && typeof fmt === 'function') {
      const res = fmt(tab.draftContent, detectLangLabel(tab.path), ' '.repeat(ws.editorPrefs.tabSize));
      if (res.ok && res.formatted !== tab.draftContent) {
        tab.draftContent = res.formatted;
        tab.dirty = tab.draftContent !== tab.savedContent;
        renderEditorForTab(tab.path);
        renderEditorTabs();
        renderFileTree();
        bridge?.showToast?.(`Kode "${tab.path}" dirapikan.`, 'success');
      } else {
        bridge?.showToast?.(res.reason || 'Kode sudah rapi.', res.ok ? 'success' : 'info');
      }
    }
  }

  function openGoToLineModal() {
    const bridge = getBridge();
    if (!ws.activeFilePath) {
      bridge?.showToast?.('Buka file terlebih dahulu.', 'info');
      return;
    }
    const tab = ws.openTabs.find((t) => t.path === ws.activeFilePath);
    const totalLines = Math.max(1, String(tab?.draftContent || '').split('\n').length);
    const hint = $('ws-gotoline-hint');
    if (hint) hint.textContent = `File aktif: ${ws.activeFilePath} (1 – ${totalLines} baris).`;
    const input = $('ws-gotoline-input');
    if (input) input.value = '';
    bridge?.openModal?.('ws-gotoline-modal');
    setTimeout(() => input?.focus(), 30);
  }

  function openGoToSymbolPalette() {
    const bridge = getBridge();
    if (!bridge?.getUser?.()) return;
    bridge.enterWorkspaceView?.(ws.activeProject?.id || '');
    ws.cmdSelectedIndex = 0;
    const input = $('cmd-palette-input');
    if (input) input.value = '@';
    renderCommandPaletteList('@');
    bridge.openModal('command-palette-modal');
    setTimeout(() => input?.focus(), 30);
  }

  function openRenameSymbolModal(explicitSymbol = '') {
    const bridge = getBridge();
    if (!ws.activeProject || !ws.activeFilePath) {
      bridge?.showToast?.('Buka file proyek terlebih dahulu.', 'info');
      return;
    }
    const symInfo = explicitSymbol
      ? { symbol: explicitSymbol }
      : ws.editor?.getSymbolAtCursor?.();

    const startWithSymbol = (oldName) => {
      const cleanOld = String(oldName || '').trim();
      if (!/^[A-Za-z_$][A-Za-z0-9_$-]*$/.test(cleanOld)) {
        bridge?.showToast?.('Pilih atau ketik nama simbol yang valid untuk di-rename.', 'info');
        return;
      }
      const fileMap = getWorkspaceFileMap();
      const findOccs = window.OcongCodeMirror?.findSymbolOccurrences;
      const affected = [];
      let totalOccs = 0;
      for (const [fPath, content] of fileMap.entries()) {
        let occs = [];
        if (typeof findOccs === 'function') {
          occs = findOccs(content, cleanOld);
        } else {
          const esc = cleanOld.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const re = new RegExp(`(?<![A-Za-z0-9_$])${esc}(?![A-Za-z0-9_$])`, 'g');
          let m;
          while ((m = re.exec(content)) !== null) {
            occs.push({ from: m.index, to: m.index + m[0].length });
          }
        }
        if (occs.length > 0) {
          affected.push({ path: fPath, occs, content });
          totalOccs += occs.length;
        }
      }
      ws.renameContext = { oldName: cleanOld, affected, totalOccs };
      const sub = $('ws-rename-modal-subtitle');
      if (sub) sub.textContent = `Ganti "${cleanOld}" di ${affected.length} file (${totalOccs} kemunculan)`;
      const input = $('ws-rename-symbol-input');
      if (input) input.value = cleanOld;
      const previewEl = $('ws-rename-preview');
      if (previewEl) {
        if (affected.length === 0) {
          previewEl.innerHTML = '<p class="ws-tree-empty">Tidak ditemukan kemunculan simbol di proyek.</p>';
        } else {
          previewEl.innerHTML = affected
            .slice(0, 20)
            .map((a) => `<div class="ws-rename-file-row"><span>${escapeHtml(a.path)}</span><strong>${a.occs.length}×</strong></div>`)
            .join('');
        }
      }
      bridge?.openModal?.('ws-rename-modal');
      setTimeout(() => {
        input?.focus();
        input?.select?.();
      }, 30);
    };

    if (symInfo?.symbol) {
      startWithSymbol(symInfo.symbol);
    } else {
      bridge?.showPrompt?.('Nama Simbol yang Ingin Di-rename', '', (val) => {
        if (val) startWithSymbol(val);
      });
    }
  }

  async function applyCrossFileRename(newNameRaw) {
    const bridge = getBridge();
    const ctx = ws.renameContext;
    if (!ctx || !ws.activeProject) return;
    const newName = String(newNameRaw || '').trim();
    if (!/^[A-Za-z_$][A-Za-z0-9_$-]*$/.test(newName)) {
      bridge?.showToast?.('Nama simbol baru harus berupa identifier yang valid.', 'error');
      return;
    }
    if (newName === ctx.oldName) {
      bridge?.closeModal?.('ws-rename-modal');
      return;
    }
    const patches = ctx.affected.map((item) => {
      const sorted = [...item.occs].sort((a, b) => b.from - a.from);
      let next = item.content;
      for (const o of sorted) {
        next = next.slice(0, o.from) + newName + next.slice(o.to);
      }
      return { action: 'update', path: item.path, content: next };
    });

    if (patches.length === 0) {
      bridge?.closeModal?.('ws-rename-modal');
      return;
    }

    try {
      await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/apply-patch`, {
        method: 'POST',
        body: JSON.stringify({
          label: `Rename ${ctx.oldName} → ${newName}`,
          patches
        })
      });
      patches.forEach((p) => {
        const f = ws.files.find((x) => x.path === p.path);
        if (f) f.content = p.content;
        const tab = ws.openTabs.find((t) => t.path === p.path);
        if (tab) {
          tab.savedContent = p.content;
          tab.draftContent = p.content;
          tab.dirty = false;
        }
      });
      if (ws.activeFilePath) renderEditorForTab(ws.activeFilePath);
      renderEditorTabs();
      renderFileTree();
      renderEditorOutline();
      renderSourceControlHook();
      scheduleLivePreviewRender(true);
      loadCheckpoints().catch(() => {});
      logWorkspaceOutput(`Rename multi-file: ${ctx.oldName} → ${newName} (${ctx.totalOccs} kemunculan di ${patches.length} file).`);
      bridge?.closeModal?.('ws-rename-modal');
      bridge?.showToast?.(`Simbol "${ctx.oldName}" diubah ke "${newName}" di ${patches.length} file.`, 'success');
    } catch (err) {
      bridge?.showToast?.(err.message || 'Gagal menerapkan rename simbol.', 'error');
    }
  }

  function renderSourceControlHook() {
    const badge = $('ws-sc-dirty-badge');
    const list = $('ws-sc-changes-list');
    if (!badge && !list) return;
    const dirtyTabs = ws.openTabs.filter((t) => t.dirty);
    const providerItems = [];
    ws.scProviders.forEach((p) => {
      try {
        const items = typeof p.getChanges === 'function' ? p.getChanges({ project: ws.activeProject, files: ws.files, openTabs: ws.openTabs }) : [];
        if (Array.isArray(items)) providerItems.push(...items);
      } catch {}
    });
    const changes = [
      ...dirtyTabs.map((t) => ({ path: t.path, status: 'M (Draft)', action: () => openFileTab(t.path) })),
      ...providerItems
    ];
    if (badge) badge.textContent = `${changes.length} berubah`;
    if (list) {
      list.innerHTML = '';
      if (changes.length === 0) {
        list.innerHTML = '<p class="ws-tree-empty">Semua tab tersimpan rapi.</p>';
      } else {
        changes.forEach((ch) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ws-sc-change-row';
          btn.innerHTML = `<span>${escapeHtml(ch.path)}</span><span class="ws-sc-status">${escapeHtml(ch.status || 'M')}</span>`;
          btn.addEventListener('click', () => {
            if (typeof ch.action === 'function') ch.action();
            else openFileTab(ch.path);
          });
          list.appendChild(btn);
        });
      }
    }
    const scNote = $('ws-sc-hook-note');
    if (scNote) {
      const link = ws.github.projectLink;
      scNote.textContent = link
        ? `Terhubung ke GitHub: ${link.fullName} (${link.branch})${link.lastCommitSha ? ` · ${link.lastCommitSha.slice(0, 7)}` : ''}`
        : 'Hubungkan repository melalui tab GitHub di sidebar Workspace untuk Pull & Push langsung.';
    }
  }

  // ---------------------------------------------------------------------------
  // GitHub Workspace Integration (PAT + OAuth, Repo/Branch Link, Pull & Push)
  // ---------------------------------------------------------------------------

  function parseRepoFullName(fullName) {
    const clean = String(fullName || '').trim();
    const slash = clean.indexOf('/');
    if (slash <= 0 || slash >= clean.length - 1) return null;
    return { owner: clean.slice(0, slash), repo: clean.slice(slash + 1) };
  }

  function renderGitHubPanel() {
    const statusBox = $('ws-github-status-box');
    const accountLabel = $('ws-github-account-label');
    const connectBox = $('ws-github-connect-box');
    const connectedActions = $('ws-github-connected-actions');
    const oauthBtn = $('ws-github-oauth-btn');
    const oauthHint = $('ws-github-oauth-hint');
    const connectBtn = $('ws-github-connect-btn');
    const repoCard = $('ws-github-repo-card');
    const syncCard = $('ws-github-sync-card');
    const repoSelect = $('ws-github-repo-select');
    const branchSelect = $('ws-github-branch-select');
    const linkedBadge = $('ws-github-linked-badge');
    const linkBtn = $('ws-github-link-btn');
    const unlinkBtn = $('ws-github-unlink-btn');
    const importBtn = $('ws-github-import-new-btn');
    const pullBtn = $('ws-github-pull-btn');
    const pushBtn = $('ws-github-push-btn');
    const syncMeta = $('ws-github-sync-meta');

    if (!statusBox && !repoCard) return;

    const gh = ws.github;
    const connected = Boolean(gh.connected && gh.account);
    const link = gh.projectLink;
    const hasCloudProject = Boolean(ws.activeProject && !isLocalProjectActive());
    const allowed = hasWorkspaceAccess();

    if (statusBox) {
      statusBox.textContent = connected ? `@${gh.account.login}` : 'Belum Terhubung';
      statusBox.classList.toggle('connected', connected);
    }
    if (accountLabel) {
      accountLabel.textContent = connected
        ? `Terhubung sebagai @${gh.account.login}${gh.account.tokenHint ? ` (${gh.account.tokenHint})` : ''}.`
        : 'Login langsung dengan akun GitHub atau gunakan Personal Access Token (PAT) untuk sinkronisasi repository.';
    }
    if (connectBox) connectBox.classList.toggle('hidden', connected);
    if (connectedActions) connectedActions.classList.toggle('hidden', !connected);
    if (oauthBtn) {
      oauthBtn.classList.remove('hidden');
      oauthBtn.disabled = !allowed || gh.busy || gh.oauthConnecting;
      const oauthLabel = oauthBtn.querySelector('.ws-github-oauth-label');
      if (oauthLabel) {
        oauthLabel.textContent = gh.oauthConnecting ? 'Menghubungkan...' : 'Sign in with GitHub';
      }
    }
    if (oauthHint) {
      const hintText = !connected && gh.oauthError ? String(gh.oauthError) : '';
      oauthHint.textContent = hintText;
      oauthHint.classList.toggle('hidden', !hintText);
    }
    if (connectBtn) {
      connectBtn.disabled = !allowed || gh.busy || gh.oauthConnecting;
    }
    if (repoCard) repoCard.classList.toggle('hidden', !connected);
    if (syncCard) syncCard.classList.toggle('hidden', !connected);

    if (repoSelect) {
      const q = String(gh.repoFilter || '').trim().toLowerCase();
      const filteredRepos = q
        ? gh.repos.filter((r) => `${r.fullName} ${r.description || ''}`.toLowerCase().includes(q))
        : gh.repos;

      if (filteredRepos.length === 0) {
        if (gh.repos.length === 0 && !q && gh.selectedRepoFullName) {
          syncSelectOptions(
            repoSelect,
            [{ value: gh.selectedRepoFullName, label: gh.selectedRepoFullName }],
            gh.selectedRepoFullName,
            { deferIfFocused: true }
          );
        } else {
          syncSelectOptions(
            repoSelect,
            [{ value: '', label: gh.repos.length === 0 ? '-- Klik Muat Repo --' : '-- Tidak ada repo cocok --' }],
            '',
            { deferIfFocused: true, allowEmpty: true }
          );
        }
      } else {
        const repoItems = filteredRepos.map((r) => ({
          value: r.fullName,
          label: `${r.fullName}${r.isPrivate ? ' (Private)' : ''}`
        }));
        let desiredRepo = gh.selectedRepoFullName || '';
        const hasSelectedInFiltered = Boolean(desiredRepo && filteredRepos.some((r) => r.fullName === desiredRepo));
        if (!desiredRepo) {
          gh.selectedRepoFullName = filteredRepos[0].fullName;
          desiredRepo = gh.selectedRepoFullName;
        } else if (!hasSelectedInFiltered) {
          if (q) {
            repoItems.unshift({ value: '', label: `-- Pilih dari ${filteredRepos.length} hasil --` });
            desiredRepo = '';
          } else {
            repoItems.unshift({ value: desiredRepo, label: desiredRepo });
          }
        }
        syncSelectOptions(repoSelect, repoItems, desiredRepo, { deferIfFocused: true, allowEmpty: true });
      }
    }

    if (branchSelect) {
      if (gh.loadingBranches) {
        branchSelect.disabled = true;
        syncSelectOptions(
          branchSelect,
          [{ value: '', label: 'Memuat branch...', disabled: true }],
          '',
          { allowEmpty: true }
        );
      } else {
        branchSelect.disabled = false;
        const linkMatchesRepo = Boolean(link?.branch && (!gh.selectedRepoFullName || link.fullName === gh.selectedRepoFullName));
        const branches = gh.branches.length > 0
          ? gh.branches
          : (gh.selectedBranch ? [{ name: gh.selectedBranch }] : (linkMatchesRepo ? [{ name: link.branch }] : []));
        if (branches.length === 0) {
          syncSelectOptions(branchSelect, [{ value: 'main', label: 'main' }], 'main', { deferIfFocused: true });
        } else {
          const branchItems = branches.map((b) => ({ value: b.name, label: b.name }));
          const desiredBranch = gh.selectedBranch && branches.some((b) => b.name === gh.selectedBranch)
            ? gh.selectedBranch
            : branches[0].name;
          syncSelectOptions(branchSelect, branchItems, desiredBranch, { deferIfFocused: true });
        }
      }
    }

    if (linkedBadge) {
      linkedBadge.textContent = link ? `${link.fullName} (${link.branch})` : 'Belum Ditautkan';
    }
    if (linkBtn) {
      linkBtn.disabled = gh.busy || !hasCloudProject || !gh.selectedRepoFullName;
      linkBtn.textContent = link ? 'Perbarui Tautan Repo' : 'Tautkan ke Proyek';
    }
    if (unlinkBtn) {
      unlinkBtn.classList.toggle('hidden', !link || !hasCloudProject);
      unlinkBtn.disabled = gh.busy;
    }
    if (importBtn) {
      importBtn.disabled = gh.busy || !gh.selectedRepoFullName;
    }

    const canSyncTarget = Boolean(connected && ws.activeProject && (link || parseRepoFullName(gh.selectedRepoFullName)));
    if (pullBtn) pullBtn.disabled = gh.busy || !canSyncTarget;
    if (pushBtn) pushBtn.disabled = gh.busy || !canSyncTarget;
    if (syncMeta) {
      if (link) {
        syncMeta.textContent = `Repo tertaut: ${link.fullName} @ ${link.branch}${link.lastCommitSha ? ` (commit ${link.lastCommitSha.slice(0, 7)})` : ''}.`;
      } else if (ws.activeProject) {
        const chosen = gh.selectedRepoFullName || '(pilih repo di atas)';
        syncMeta.textContent = `Target sync: ${chosen}. Tautkan atau langsung Pull / Push ke proyek "${ws.activeProject.name}".`;
      } else {
        syncMeta.textContent = 'Pilih proyek atau klik "Import sebagai Proyek Baru".';
      }
    }
  }

  async function loadGitHubStatus({ loadReposIfConnected = false } = {}) {
    const bridge = getBridge();
    if (!bridge || !hasWorkspaceAccess()) return;
    const seq = ++ws.github.statusSeq;
    try {
      const data = await bridge.apiFetch('/api/github/status');
      if (seq !== ws.github.statusSeq) return;
      ws.github.connected = Boolean(data.connected);
      ws.github.oauthAvailable = Boolean(data.oauthAvailable);
      ws.github.account = data.account || null;
      if (ws.github.connected) ws.github.oauthError = '';
      renderGitHubPanel();
      if (ws.github.connected && loadReposIfConnected && ws.github.repos.length === 0) {
        await loadGitHubRepos();
      }
    } catch {
      if (seq !== ws.github.statusSeq) return;
      renderGitHubPanel();
    }
  }

  async function loadProjectGitHubLink() {
    const bridge = getBridge();
    const seq = ++ws.github.linkSeq;
    const projId = ws.activeProject?.id || '';
    if (!bridge || !ws.activeProject || isLocalProjectActive() || !hasWorkspaceAccess()) {
      ws.github.projectLink = null;
      renderGitHubPanel();
      renderSourceControlHook();
      return;
    }
    try {
      const data = await bridge.apiFetch(`/api/projects/${encodeURIComponent(projId)}/github`);
      if (seq !== ws.github.linkSeq || (ws.activeProject?.id || '') !== projId) return;
      ws.github.projectLink = data.link || null;
      const keepUserChoice = Boolean(ws.github.selectedRepoFullName && ws.github.userSelectedRepoProjectId === projId);
      if (ws.github.projectLink && !keepUserChoice) {
        ws.github.selectedRepoFullName = ws.github.projectLink.fullName;
        ws.github.selectedBranch = ws.github.projectLink.branch;
      }
    } catch {
      if (seq !== ws.github.linkSeq || (ws.activeProject?.id || '') !== projId) return;
      ws.github.projectLink = null;
    }
    renderGitHubPanel();
    renderSourceControlHook();
  }

  async function loadGitHubRepos() {
    const bridge = getBridge();
    if (!bridge || !ws.github.connected) return;
    const seq = ++ws.github.reposSeq;
    const projId = ws.activeProject?.id || '';
    ws.github.busy = true;
    renderGitHubPanel();
    try {
      const data = await bridge.apiFetch('/api/github/repos');
      if (seq !== ws.github.reposSeq) return;
      ws.github.repos = Array.isArray(data.repos) ? data.repos : [];
      const hasUserRepoChoice = Boolean(
        ws.github.userSelectedRepoProjectId === projId && ws.github.selectedRepoFullName
      );
      if (hasUserRepoChoice) {
        // Preserve explicit user repository selection
      } else if (ws.github.projectLink?.fullName) {
        ws.github.selectedRepoFullName = ws.github.projectLink.fullName;
      } else if (!ws.github.selectedRepoFullName && ws.github.repos[0]) {
        ws.github.selectedRepoFullName = ws.github.repos[0].fullName;
      }
      renderGitHubPanel();
      const parsed = parseRepoFullName(ws.github.selectedRepoFullName);
      if (parsed) {
        const preferredBranch = ws.github.projectLink?.fullName === ws.github.selectedRepoFullName
          ? (ws.github.projectLink?.branch || '')
          : '';
        await loadGitHubBranches(parsed.owner, parsed.repo, preferredBranch);
      }
    } catch (err) {
      if (seq !== ws.github.reposSeq) return;
      bridge.showToast(err.message || 'Gagal memuat repository GitHub.', 'error');
    } finally {
      if (seq === ws.github.reposSeq) {
        ws.github.busy = false;
        renderGitHubPanel();
      }
    }
  }

  async function loadGitHubBranches(owner, repo, preferredBranch = '') {
    const bridge = getBridge();
    if (!bridge || !owner || !repo) return;
    const seq = ++ws.github.branchesSeq;
    const targetFull = `${owner}/${repo}`;
    ws.github.loadingBranches = true;
    renderGitHubPanel();
    try {
      const data = await bridge.apiFetch(
        `/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`
      );
      if (seq !== ws.github.branchesSeq) return;
      if (ws.github.selectedRepoFullName && ws.github.selectedRepoFullName !== targetFull) return;
      ws.github.branches = Array.isArray(data.branches) ? data.branches : [];
      const fallback = data.repo?.defaultBranch || ws.github.branches[0]?.name || 'main';
      const userPickedForRepo = Boolean(
        ws.github.userSelectedBranchForRepo === targetFull &&
        ws.github.selectedBranch &&
        ws.github.branches.some((b) => b.name === ws.github.selectedBranch)
      );
      if (userPickedForRepo) {
        // Keep branch explicitly selected by the user while branches loaded
      } else if (preferredBranch && ws.github.branches.some((b) => b.name === preferredBranch)) {
        ws.github.selectedBranch = preferredBranch;
      } else if (ws.github.branches.some((b) => b.name === fallback)) {
        ws.github.selectedBranch = fallback;
      } else {
        ws.github.selectedBranch = ws.github.branches[0]?.name || fallback;
      }
    } catch {
      if (seq !== ws.github.branchesSeq) return;
      ws.github.branches = [];
    } finally {
      if (seq === ws.github.branchesSeq) {
        ws.github.loadingBranches = false;
        renderGitHubPanel();
      }
    }
  }

  async function connectGitHubToken() {
    const bridge = getBridge();
    const input = $('ws-github-pat-input');
    const token = String(input?.value || '').trim();
    if (!token) {
      bridge?.showToast?.('Masukkan Personal Access Token GitHub terlebih dahulu.', 'error');
      return;
    }
    ws.github.busy = true;
    ws.github.oauthError = '';
    renderGitHubPanel();
    try {
      const data = await bridge.apiFetch('/api/github/connect', {
        method: 'POST',
        body: JSON.stringify({ token })
      });
      if (input) input.value = '';
      ws.github.connected = Boolean(data.connected);
      ws.github.account = data.account || null;
      ws.github.oauthError = '';
      bridge.showToast(`GitHub terhubung (@${data.account?.login || 'user'}).`, 'success');
      await loadGitHubRepos();
    } catch (err) {
      bridge.showToast(err.message || 'Gagal menghubungkan GitHub.', 'error');
    } finally {
      ws.github.busy = false;
      renderGitHubPanel();
    }
  }

  function stopGitHubOAuthPolling() {
    if (ws.github.pollTimer) {
      window.clearInterval(ws.github.pollTimer);
      ws.github.pollTimer = null;
    }
    if (ws.github.closeGraceTimer) {
      window.clearTimeout(ws.github.closeGraceTimer);
      ws.github.closeGraceTimer = null;
    }
  }

  function getGitHubApiOrigin() {
    try {
      const apiBase = getBridge()?.apiUrl?.('') || '';
      if (apiBase) {
        return new URL(apiBase, window.location.origin).origin;
      }
    } catch {}
    return window.location.origin;
  }

  function isTrustedGitHubOAuthOrigin(eventOrigin) {
    if (!eventOrigin) return false;
    if (eventOrigin === window.location.origin) return true;
    return eventOrigin === getGitHubApiOrigin();
  }

  async function startGitHubOAuth() {
    const bridge = getBridge();
    if (!bridge || !hasWorkspaceAccess() || ws.github.oauthConnecting || ws.github.busy) return;
    stopGitHubOAuthPolling();
    ws.github.oauthConnecting = true;
    ws.github.oauthError = '';
    renderGitHubPanel();

    try {
      const isHybridAndroid = Boolean(window.OcongHybrid?.isNative?.());
      const oauthQuery = isHybridAndroid
        ? `platform=android&clientOrigin=${encodeURIComponent(window.location.origin)}`
        : `clientOrigin=${encodeURIComponent(window.location.origin)}`;
      const data = await bridge.apiFetch(
        `/api/github/oauth/url?${oauthQuery}`,
        { credentials: 'include' }
      );
      const rawUrl = String(data?.url || '').trim();
      let parsedAuthUrl = null;
      try {
        parsedAuthUrl = new URL(rawUrl);
      } catch {
        parsedAuthUrl = null;
      }
      if (
        !parsedAuthUrl ||
        parsedAuthUrl.origin !== 'https://github.com' ||
        parsedAuthUrl.pathname !== '/login/oauth/authorize'
      ) {
        throw new Error('URL otorisasi GitHub tidak valid.');
      }

      if (isHybridAndroid) {
        await window.OcongHybrid.app.openExternalUrl(parsedAuthUrl.toString());
        return;
      }

      const width = 600;
      const height = 700;
      const left = Math.max(0, Math.round((window.screen.width - width) / 2));
      const top = Math.max(0, Math.round((window.screen.height - height) / 2));
      // Open GitHub's authorization URL directly (never an app container route)
      const popup = window.open(
        parsedAuthUrl.toString(),
        'ocong_github_auth',
        `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,location=yes,status=no,resizable=yes,scrollbars=yes`
      );
      if (!popup || popup.closed) {
        ws.github.oauthConnecting = false;
        ws.github.popup = null;
        const msg = 'Popup diblokir browser. Izinkan popup untuk situs ini atau gunakan PAT di bawah.';
        ws.github.oauthError = msg;
        renderGitHubPanel();
        bridge.showToast(msg, 'error');
        return;
      }

      ws.github.popup = popup;
      try { popup.focus(); } catch {}
      ws.github.pollTimer = window.setInterval(() => {
        if (!ws.github.popup || !ws.github.popup.closed) return;
        window.clearInterval(ws.github.pollTimer);
        ws.github.pollTimer = null;
        ws.github.closeGraceTimer = window.setTimeout(async () => {
          ws.github.closeGraceTimer = null;
          if (!ws.github.oauthConnecting) return;
          ws.github.popup = null;
          ws.github.oauthConnecting = false;
          const wasConnected = Boolean(ws.github.connected);
          try {
            const status = await bridge.apiFetch('/api/github/status', { credentials: 'include' });
            ws.github.connected = Boolean(status?.connected);
            ws.github.oauthAvailable = Boolean(status?.oauthAvailable);
            ws.github.account = status?.account || null;
            if (ws.github.connected) {
              ws.github.oauthError = '';
              if (!wasConnected) {
                bridge.showToast(`GitHub terhubung (@${ws.github.account?.login || 'user'}).`, 'success');
              }
              await loadGitHubRepos();
              await loadProjectGitHubLink();
            }
          } catch {
            // Ignore transient status check errors when popup was closed manually
          }
          renderGitHubPanel();
        }, 400);
      }, 400);
    } catch (err) {
      stopGitHubOAuthPolling();
      ws.github.popup = null;
      ws.github.oauthConnecting = false;
      const isUnconfigured = err?.code === 'GITHUB_OAUTH_NOT_CONFIGURED' || /belum dikonfigurasi/i.test(String(err?.message || ''));
      const callbackUrl = `${getGitHubApiOrigin()}/api/github/oauth/callback`;
      const msg = isUnconfigured
        ? `GitHub OAuth belum dikonfigurasi. Atur GITHUB_CLIENT_ID & GITHUB_CLIENT_SECRET dengan callback URL: ${callbackUrl}`
        : (err?.message || 'Gagal memulai GitHub OAuth.');
      ws.github.oauthError = msg;
      renderGitHubPanel();
      bridge.showToast(isUnconfigured ? 'GitHub OAuth belum dikonfigurasi di server.' : msg, 'error');
    }
  }

  async function disconnectGitHub() {
    const bridge = getBridge();
    if (!bridge) return;
    try {
      const data = await bridge.apiFetch('/api/github/disconnect', { method: 'DELETE' });
      ws.github.connected = false;
      ws.github.account = null;
      ws.github.oauthError = '';
      if (typeof data?.oauthAvailable === 'boolean') {
        ws.github.oauthAvailable = data.oauthAvailable;
      }
      ws.github.reposSeq++;
      ws.github.branchesSeq++;
      ws.github.loadingBranches = false;
      ws.github.userSelectedRepoProjectId = '';
      ws.github.userSelectedBranchForRepo = '';
      ws.github.repos = [];
      ws.github.branches = [];
      ws.github.selectedRepoFullName = '';
      ws.github.selectedBranch = '';
      renderGitHubPanel();
      bridge.showToast('Koneksi akun GitHub diputus.', 'success');
    } catch (err) {
      bridge.showToast(err.message || 'Gagal memutus GitHub.', 'error');
    }
  }

  async function linkGitHubRepo() {
    const bridge = getBridge();
    if (!bridge || !ws.activeProject || isLocalProjectActive()) return;
    const parsed = parseRepoFullName(ws.github.selectedRepoFullName);
    if (!parsed) {
      bridge.showToast('Pilih repository GitHub terlebih dahulu.', 'error');
      return;
    }
    ws.github.busy = true;
    renderGitHubPanel();
    try {
      const data = await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/github/link`, {
        method: 'PUT',
        body: JSON.stringify({
          owner: parsed.owner,
          repo: parsed.repo,
          branch: ws.github.selectedBranch || undefined
        })
      });
      ws.github.projectLink = data.link || null;
      renderSourceControlHook();
      bridge.showToast(`Proyek ditautkan ke ${data.link?.fullName || parsed.owner + '/' + parsed.repo}.`, 'success');
    } catch (err) {
      bridge.showToast(err.message || 'Gagal menautkan repository.', 'error');
    } finally {
      ws.github.busy = false;
      renderGitHubPanel();
    }
  }

  async function unlinkGitHubRepo() {
    const bridge = getBridge();
    if (!bridge || !ws.activeProject || isLocalProjectActive()) return;
    ws.github.busy = true;
    renderGitHubPanel();
    try {
      await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/github/link`, {
        method: 'DELETE'
      });
      ws.github.projectLink = null;
      renderSourceControlHook();
      bridge.showToast('Tautan GitHub dilepas dari proyek.', 'success');
    } catch (err) {
      bridge.showToast(err.message || 'Gagal melepas tautan GitHub.', 'error');
    } finally {
      ws.github.busy = false;
      renderGitHubPanel();
    }
  }

  async function pullGitHubRepo() {
    const bridge = getBridge();
    if (!bridge || !ws.activeProject) return;
    const parsed = parseRepoFullName(ws.github.selectedRepoFullName || ws.github.projectLink?.fullName || '');
    if (!parsed) {
      bridge.showToast('Pilih atau tautkan repository GitHub terlebih dahulu.', 'error');
      return;
    }
    const targetBranch = ws.github.selectedBranch || ws.github.projectLink?.branch || '';

    const runPull = async () => {
      ws.github.busy = true;
      renderGitHubPanel();
      try {
        if (isLocalProjectActive()) {
          const data = await bridge.apiFetch(
            `/api/github/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/pull-files`,
            { method: 'POST', body: JSON.stringify({ branch: targetBranch }) }
          );
          for (const f of data.files || []) {
            await writeLocalFileByPath(f.path, f.content || '');
          }
          await reloadLocalProjectFiles();
          ws.github.projectLink = {
            projectId: ws.activeProject.id,
            owner: data.owner,
            repo: data.repo,
            fullName: data.fullName,
            branch: data.branch,
            defaultBranch: data.defaultBranch,
            isPrivate: Boolean(data.isPrivate),
            lastCommitSha: data.commitSha || ''
          };
          logWorkspaceOutput(`GitHub Pull lokal selesai: ${data.files?.length || 0} file dari ${data.fullName} (${data.branch}).`);
          bridge.showToast(`Pull selesai: ${(data.files || []).length} file dimuat ke folder lokal.`, 'success');
          return;
        }

        const data = await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/github/pull`, {
          method: 'POST',
          body: JSON.stringify({
            owner: parsed.owner,
            repo: parsed.repo,
            branch: targetBranch || undefined
          })
        });
        ws.github.projectLink = data.link || null;
        ws.openTabs = [];
        await loadProject(ws.activeProject.id);
        logWorkspaceOutput(
          `GitHub Pull: ${data.importedCount || 0} file baru, ${data.updatedCount || 0} diperbarui dari ${parsed.owner}/${parsed.repo} (${targetBranch || data.link?.branch || 'default'}).`
        );
        bridge.showToast(
          `Pull selesai: ${data.importedCount || 0} baru, ${data.updatedCount || 0} diperbarui.`,
          'success'
        );
      } catch (err) {
        bridge.showToast(err.message || 'Gagal pull dari GitHub.', 'error');
      } finally {
        ws.github.busy = false;
        renderGitHubPanel();
        renderSourceControlHook();
      }
    };

    const hasDirty = ws.openTabs.some((t) => t.dirty);
    if (hasDirty) {
      bridge.showConfirm(
        'Pull dari GitHub?',
        'Ada tab yang belum disimpan. Pull akan menimpa file yang sama dari GitHub (checkpoint otomatis dibuat untuk Cloud Workspace). Lanjutkan?',
        runPull
      );
    } else {
      await runPull();
    }
  }

  async function pushGitHubRepo() {
    const bridge = getBridge();
    if (!bridge || !ws.activeProject) return;
    const parsed = parseRepoFullName(ws.github.selectedRepoFullName || ws.github.projectLink?.fullName || '');
    if (!parsed) {
      bridge.showToast('Pilih atau tautkan repository GitHub terlebih dahulu.', 'error');
      return;
    }
    const targetBranch = ws.github.selectedBranch || ws.github.projectLink?.branch || '';
    const commitMsgInput = $('ws-github-commit-msg');
    const message = String(commitMsgInput?.value || '').trim() || `Update ${ws.activeProject.name} dari Chat Ocong Workspace`;

    ws.github.busy = true;
    renderGitHubPanel();
    try {
      // Save any dirty open tab first so pushed files reflect latest edits
      const dirtyTab = ws.openTabs.find((t) => t.dirty);
      if (dirtyTab && ws.activeFilePath === dirtyTab.path) {
        await saveActiveFile(true);
      }

      if (isLocalProjectActive()) {
        const localFiles = ws.files.map((f) => {
          const openTab = ws.openTabs.find((t) => t.path === f.path);
          return { path: f.path, content: openTab ? openTab.draftContent : (f.content || '') };
        });
        const data = await bridge.apiFetch(
          `/api/github/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/push-files`,
          {
            method: 'POST',
            body: JSON.stringify({
              branch: targetBranch || undefined,
              message,
              files: localFiles
            })
          }
        );
        if (commitMsgInput) commitMsgInput.value = '';
        ws.github.projectLink = {
          projectId: ws.activeProject.id,
          owner: data.owner,
          repo: data.repo,
          fullName: data.fullName,
          branch: data.branch,
          defaultBranch: data.defaultBranch,
          isPrivate: Boolean(data.isPrivate),
          lastCommitSha: data.commitSha || ''
        };
        logWorkspaceOutput(`GitHub Push lokal: ${data.filesPushed || localFiles.length} file ke ${data.fullName}@${data.branch} (${String(data.commitSha || '').slice(0, 7)}).`);
        bridge.showToast(`Push berhasil (${String(data.commitSha || '').slice(0, 7)}).`, 'success');
        return;
      }

      const data = await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/github/push`, {
        method: 'POST',
        body: JSON.stringify({
          owner: parsed.owner,
          repo: parsed.repo,
          branch: targetBranch || undefined,
          message
        })
      });
      if (commitMsgInput) commitMsgInput.value = '';
      ws.github.projectLink = data.link || ws.github.projectLink;
      logWorkspaceOutput(
        `GitHub Push: ${data.filesPushed || 0} file di-commit ke ${data.link?.fullName || parsed.owner + '/' + parsed.repo}@${data.branch} (${String(data.commitSha || '').slice(0, 7)}).`
      );
      bridge.showToast(`Push berhasil (${String(data.commitSha || '').slice(0, 7)}).`, 'success');
    } catch (err) {
      bridge.showToast(err.message || 'Gagal push ke GitHub.', 'error');
    } finally {
      ws.github.busy = false;
      renderGitHubPanel();
      renderSourceControlHook();
    }
  }

  async function importGitHubAsNewProject() {
    const bridge = getBridge();
    if (!bridge || !hasWorkspaceAccess()) return;
    const parsed = parseRepoFullName(ws.github.selectedRepoFullName);
    if (!parsed) {
      bridge.showToast('Pilih repository GitHub terlebih dahulu.', 'error');
      return;
    }
    ws.github.busy = true;
    renderGitHubPanel();
    try {
      const data = await bridge.apiFetch('/api/github/import-project', {
        method: 'POST',
        body: JSON.stringify({
          owner: parsed.owner,
          repo: parsed.repo,
          branch: ws.github.selectedBranch || undefined
        })
      });
      ws.openTabs = [];
      ws.activeFilePath = '';
      ws.github.projectLink = data.link || null;
      await refreshProjects(data.project?.id || '');
      setExplorerTab('files');
      logWorkspaceOutput(`Import repo GitHub "${parsed.owner}/${parsed.repo}" selesai (${data.importedCount || 0} file).`);
      bridge.showToast(`Proyek "${data.project?.name || parsed.repo}" dibuat dari GitHub.`, 'success');
    } catch (err) {
      bridge.showToast(err.message || 'Gagal mengimpor repository GitHub.', 'error');
    } finally {
      ws.github.busy = false;
      renderGitHubPanel();
    }
  }

  function renderReopenTabButton() {
    const btn = $('ws-reopen-tab-btn');
    if (!btn) return;
    btn.classList.toggle('hidden', ws.closedTabsHistory.length === 0);
  }

  function reopenLastClosedTab() {
    while (ws.closedTabsHistory.length > 0) {
      const last = ws.closedTabsHistory.pop();
      const exists = ws.files.find((f) => f.path === last.path);
      if (exists) {
        renderReopenTabButton();
        openFileTab(exists.path, last.line || null);
        return true;
      }
    }
    renderReopenTabButton();
    return false;
  }

  function closeOtherTabs(keepPath) {
    const targets = ws.openTabs.filter((t) => t.path !== keepPath && !t.dirty).map((t) => t.path);
    targets.forEach((p) => closeFileTab(p, true));
    if (keepPath && ws.openTabs.some((t) => t.path === keepPath)) {
      openFileTab(keepPath);
    }
  }

  function closeAllTabs() {
    const targets = ws.openTabs.filter((t) => !t.dirty).map((t) => t.path);
    targets.forEach((p) => closeFileTab(p, true));
  }

  // ---------------------------------------------------------------------------
  // Multi-File CodeMirror 6 Editor & Auto-Save
  // ---------------------------------------------------------------------------

  function ensureEditorMounted() {
    const host = $('cm-editor-host');
    const fallback = $('ws-fallback-editor');
    if (!host) return;

    if (ws.editor) return;

    if (window.OcongCodeMirror && typeof window.OcongCodeMirror.createEditor === 'function') {
      host.classList.remove('hidden');
      if (fallback) fallback.classList.add('hidden');
      ws.editor = window.OcongCodeMirror.createEditor(host, {
        value: '',
        filename: 'index.html',
        theme: getBridge()?.getTheme?.() || 'dark',
        readOnly: !hasWorkspaceAccess(),
        lineNumbers: ws.editorPrefs.lineNumbers !== false,
        highlightActiveLine: ws.editorPrefs.highlightActiveLine !== false,
        indentGuides: ws.editorPrefs.indentGuides !== false,
        minimap: ws.editorPrefs.minimap,
        stickyScroll: ws.editorPrefs.stickyScroll,
        wordWrap: ws.editorPrefs.wordWrap,
        diagnostics: ws.editorPrefs.diagnostics,
        tabSize: ws.editorPrefs.tabSize,
        fontSize: `${ws.editorPrefs.fontSize}px`,
        getProjectFiles: () => ws.files,
        onChange: (nextVal) => handleEditorContentChange(nextVal),
        onDiagnostics: (items) => handleActiveEditorDiagnostics(items),
        onCursor: (info) => handleEditorCursorUpdate(info),
        onGoToDefinition: (target) => handleGoToDefinition(target),
        onRenameSymbol: (ctx) => openRenameSymbolModal(ctx?.symbol || ''),
        onFeatureChange: (chg) => handleEditorFeatureChange(chg),
        onContextMenu: (ev) => showEditorContextMenu(ev)
      });
    } else if (fallback) {
      fallback.classList.remove('hidden');
      host.classList.add('hidden');
      fallback.addEventListener('input', () => handleEditorContentChange(fallback.value));
    }
  }

  function handleEditorContentChange(nextVal) {
    if (ws.suppressEditorChange || !ws.activeFilePath) return;
    const tab = ws.openTabs.find((t) => t.path === ws.activeFilePath);
    if (!tab) return;
    tab.draftContent = nextVal;
    tab.dirty = tab.draftContent !== tab.savedContent;

    const fileObj = ws.files.find((f) => f.path === tab.path);
    if (fileObj) fileObj.content = nextVal;

    ws.previewStale = true;
    updateEditorToolbarMeta(tab);
    renderEditorTabs();
    renderFileTree();
    renderEditorOutline();
    renderSourceControlHook();
    scheduleLivePreviewRender(false);

    if (tab.dirty && $('ws-autosave-toggle')?.checked) {
      clearTimeout(ws.autosaveTimer);
      ws.autosaveTimer = setTimeout(() => {
        saveActiveFile(true);
      }, 1500);
    }
  }

  function openFileTab(filePath, lineNumber = null, opts = {}) {
    const file = ws.files.find((f) => f.path === filePath);
    if (!file) return;
    if (!opts.fromHistory) {
      if (ws.activeFilePath && ws.activeFilePath !== filePath) {
        const curLine = ws.editor?.getCursorPos?.()?.line || 1;
        pushNavHistory(ws.activeFilePath, curLine);
      }
      pushNavHistory(file.path, lineNumber || 1);
    }

    let tab = ws.openTabs.find((t) => t.path === filePath);
    if (!tab) {
      tab = {
        fileId: file.id,
        path: file.path,
        language: file.language || detectLangLabel(file.path),
        savedContent: file.content || '',
        draftContent: file.content || '',
        dirty: false
      };
      ws.openTabs.push(tab);
    }
    ws.activeFilePath = file.path;
    getBridge()?.setProjectChatContext?.(
      ws.activeProject?.id || '',
      ws.activeProject?.name || '',
      ws.activeFilePath
    );
    renderEditorForTab(file.path, lineNumber, opts.col || 1);
    renderEditorTabs();
    renderFileTree();
    renderEditorOutline();
    updateEditorStatusbar();
    loadFileVersions(file.id, file.path).catch(() => {});
  }

  function closeFileTab(filePath, force = false) {
    const idx = ws.openTabs.findIndex((t) => t.path === filePath);
    if (idx < 0) return;
    const tab = ws.openTabs[idx];
    if (tab.dirty && !force) {
      getBridge()?.showConfirm?.(
        'Tutup Tab Belum Disimpan?',
        `Perubahan pada "${tab.path}" belum disimpan ke server. Tetap tutup?`,
        () => closeFileTab(filePath, true)
      );
      return;
    }
    const prevTop = ws.closedTabsHistory[ws.closedTabsHistory.length - 1];
    if (!prevTop || prevTop.path !== tab.path) {
      ws.closedTabsHistory.push({ path: tab.path, fileId: tab.fileId });
      if (ws.closedTabsHistory.length > 20) ws.closedTabsHistory.shift();
    }
    renderReopenTabButton();

    ws.openTabs.splice(idx, 1);
    if (ws.activeFilePath === filePath) {
      const next = ws.openTabs[Math.min(idx, ws.openTabs.length - 1)];
      if (next) {
        ws.activeFilePath = next.path;
        renderEditorForTab(next.path);
      } else {
        ws.activeFilePath = '';
        renderEditorEmpty();
      }
    }
    renderEditorTabs();
    renderFileTree();
    renderEditorOutline();
    renderSourceControlHook();
    updateEditorStatusbar();
  }

  function renderEditorEmpty() {
    $('ws-editor-empty')?.classList.remove('hidden');
    $('cm-editor-host')?.classList.add('hidden');
    $('ws-fallback-editor')?.classList.add('hidden');
    const crumb = $('ws-file-breadcrumb');
    if (crumb) crumb.textContent = 'Belum ada file terbuka';
    const badge = $('ws-unsaved-badge');
    if (badge) badge.classList.add('hidden');
    const lang = $('ws-file-lang-badge');
    if (lang) lang.textContent = 'text';
    renderEditorOutline();
    updateEditorStatusbar();
  }

  function renderEditorForTab(filePath, lineNumber = null, colNumber = 1) {
    const tab = ws.openTabs.find((t) => t.path === filePath);
    if (!tab) {
      renderEditorEmpty();
      return;
    }
    $('ws-editor-empty')?.classList.add('hidden');
    ensureEditorMounted();

    ws.suppressEditorChange = true;
    if (ws.editor) {
      $('cm-editor-host')?.classList.remove('hidden');
      ws.editor.setValue(tab.draftContent, tab.path);
      if (lineNumber && Number(lineNumber) > 0) {
        if (typeof ws.editor.goToLine === 'function') {
          ws.editor.goToLine(lineNumber, colNumber);
        } else if (ws.editor.view) {
          try {
            const doc = ws.editor.view.state.doc;
            const clamped = Math.min(Math.max(1, Number(lineNumber)), doc.lines);
            const lineInfo = doc.line(clamped);
            ws.editor.view.dispatch({
              selection: { anchor: lineInfo.from },
              scrollIntoView: true
            });
            ws.editor.focus();
          } catch {}
        }
      }
    } else {
      const fb = $('ws-fallback-editor');
      if (fb) {
        fb.classList.remove('hidden');
        fb.value = tab.draftContent;
      }
    }
    ws.suppressEditorChange = false;
    updateEditorToolbarMeta(tab);
    renderEditorOutline();
    updateEditorStatusbar();
  }

  function updateEditorToolbarMeta(tab) {
    renderInteractiveBreadcrumbs(tab);
    const badge = $('ws-unsaved-badge');
    if (badge) badge.classList.toggle('hidden', !tab?.dirty);
    const lang = $('ws-file-lang-badge');
    if (lang) lang.textContent = tab ? detectLangLabel(tab.path) : 'text';
  }

  function renderEditorTabs() {
    const host = $('ws-editor-tabs');
    if (!host) return;
    host.innerHTML = '';
    ws.openTabs.forEach((tab) => {
      const item = document.createElement('div');
      item.className = `ws-editor-tab ${tab.path === ws.activeFilePath ? 'active' : ''}`;
      item.role = 'tab';
      item.addEventListener('auxclick', (e) => {
        if (e.button === 1) {
          e.preventDefault();
          closeFileTab(tab.path);
        }
      });
      item.addEventListener('contextmenu', (e) => showTabContextMenu(e, tab.path));

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ws-tab-label';
      const name = tab.path.includes('/') ? tab.path.slice(tab.path.lastIndexOf('/') + 1) : tab.path;
      const badgeMeta = getFileBadgeMeta(tab.path);
      const badgeEl = document.createElement('span');
      badgeEl.className = `ws-file-badge ${badgeMeta.cls}`;
      badgeEl.textContent = badgeMeta.label;
      const txtEl = document.createElement('span');
      txtEl.textContent = `${name}${tab.dirty ? ' ●' : ''}`;
      btn.append(badgeEl, txtEl);
      btn.title = tab.path;
      btn.addEventListener('click', () => openFileTab(tab.path));

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ws-tab-close';
      closeBtn.setAttribute('aria-label', `Tutup ${tab.path}`);
      closeBtn.innerHTML = '&times;';
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeFileTab(tab.path);
      });

      item.append(btn, closeBtn);
      host.appendChild(item);
    });
  }

  async function saveActiveFile(isAutosave = false) {
    const bridge = getBridge();
    if (!ws.activeProject || !ws.activeFilePath) return;
    if (!isLocalProjectActive() && !hasWorkspaceAccess()) return;
    const tab = ws.openTabs.find((t) => t.path === ws.activeFilePath);
    if (!tab) return;
    if (isAutosave && !tab.dirty) return;

    try {
      let savedContent = tab.draftContent;
      let savedSize = tab.draftContent.length;
      if (isNativeLocalProjectActive()) {
        await window.OcongHybrid.localWorkspace.saveFile(ws.activeProject.nativeProjectId, tab.path, tab.draftContent);
      } else if (isDesktopLocalProjectActive()) {
        const ok = await verifyLocalDirPermission(ws.localRootHandle, true);
        if (!ok) throw new Error('Izin tulis folder lokal ditolak.');
        const parts = tab.path.split('/').filter(Boolean);
        const leafName = parts.pop();
        const dirHandle = await resolveLocalDirHandle(parts.join('/'), true);
        const fh = await dirHandle.getFileHandle(leafName, { create: true });
        const writable = await fh.createWritable();
        await writable.write(tab.draftContent);
        await writable.close();
      } else {
        const data = await bridge.apiFetch(
          `/api/projects/${encodeURIComponent(ws.activeProject.id)}/files/${encodeURIComponent(tab.fileId)}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              content: tab.draftContent,
              autosave: isAutosave
            })
          }
        );
        savedContent = data.file.content;
        savedSize = data.file.size_bytes;
      }
      tab.savedContent = savedContent;
      tab.dirty = tab.draftContent !== tab.savedContent;
      const f = ws.files.find((x) => x.id === tab.fileId || x.path === tab.path);
      if (f) {
        f.content = savedContent;
        f.size_bytes = savedSize;
      }
      updateEditorToolbarMeta(tab);
      renderEditorTabs();
      renderFileTree();
      renderSourceControlHook();
      if (!isLocalProjectActive()) {
        syncWorkspaceFilesToTerminal(false).catch(() => {});
      }
      if (!isAutosave) {
        bridge.showToast(`"${tab.path}" disimpan.`, 'success');
        if (!isLocalProjectActive()) {
          loadFileVersions(tab.fileId, tab.path).catch(() => {});
        }
      }
    } catch (err) {
      if (!isAutosave) bridge.showToast(err.message || 'Gagal menyimpan file.', 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Codebase Intelligence
  // ---------------------------------------------------------------------------

  async function loadProjectIndex() {
    const bridge = getBridge();
    if (!ws.activeProject || !hasWorkspaceAccess()) return;
    try {
      const data = await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/index`);
      ws.lastIndex = data.index || null;
      renderIntelSummary(ws.lastIndex);
    } catch {
      ws.lastIndex = null;
    }
  }

  function renderIntelSummary(index) {
    const sum = $('ws-intel-summary');
    if (!sum) return;
    if (!index) {
      sum.textContent = 'Belum terindeks.';
      return;
    }
    const deps = (index.dependencies || []).slice(0, 12);
    sum.innerHTML = `
      <div class="ws-intel-stats">${index.totalFiles || 0} file · ${index.totalSymbols || 0} simbol · ${index.dependencies?.length || 0} dependensi</div>
      ${deps.length ? `<div class="ws-intel-deps">${deps.map((d) => `<span class="ws-dep-chip">${escapeHtml(d)}</span>`).join('')}</div>` : ''}
    `;
  }

  async function performCodebaseSearch(query) {
    const bridge = getBridge();
    const resultsHost = $('ws-intel-results');
    if (!resultsHost || !ws.activeProject || !hasWorkspaceAccess()) return;

    const q = String(query || '').trim();
    if (!q) {
      // Show top symbols from cached index
      resultsHost.innerHTML = '';
      if (ws.lastIndex && Array.isArray(ws.lastIndex.files)) {
        ws.lastIndex.files.forEach((f) => {
          if (!f.symbols || f.symbols.length === 0) return;
          const group = document.createElement('div');
          group.className = 'ws-intel-item';
          group.innerHTML = `<strong>${escapeHtml(f.path)}</strong>`;
          f.symbols.slice(0, 6).forEach((sym) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ws-intel-hit';
            btn.textContent = `${sym.kind}: ${sym.name} (L${sym.line})`;
            btn.addEventListener('click', () => {
              openFileTab(f.path, sym.line);
              setMobilePane('editor');
            });
            group.appendChild(btn);
          });
          resultsHost.appendChild(group);
        });
      }
      return;
    }

    try {
      const data = await bridge.apiFetch(
        `/api/projects/${encodeURIComponent(ws.activeProject.id)}/search?q=${encodeURIComponent(q)}`
      );
      resultsHost.innerHTML = '';
      const rawResults = data.results;
      const hits = [];
      if (Array.isArray(rawResults)) {
        hits.push(...rawResults);
      } else if (rawResults && typeof rawResults === 'object') {
        if (Array.isArray(rawResults.symbols)) {
          rawResults.symbols.forEach((sym) => {
            hits.push({
              label: `${sym.name}`,
              path: sym.file,
              line: sym.line || 1,
              kind: sym.kind || 'symbol'
            });
          });
        }
        if (Array.isArray(rawResults.files)) {
          rawResults.files.forEach((f) => {
            hits.push({
              label: f.path,
              path: f.path,
              line: 1,
              kind: 'file'
            });
          });
        }
        if (Array.isArray(rawResults.matches)) {
          rawResults.matches.forEach((m) => {
            hits.push({
              label: m.preview || m.path,
              path: m.path,
              line: m.line || 1,
              kind: 'match'
            });
          });
        }
      }
      if (hits.length === 0) {
        resultsHost.innerHTML = '<p class="ws-tree-empty">Tidak ditemukan simbol atau teks yang cocok.</p>';
        return;
      }
      hits.slice(0, 80).forEach((hit) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ws-intel-hit';
        btn.innerHTML = `
          <span class="ws-hit-title">${escapeHtml(hit.label || hit.path)}</span>
          <span class="ws-hit-meta">${escapeHtml(hit.path)}${hit.line ? `:${hit.line}` : ''} · ${escapeHtml(hit.kind || hit.matchType || '')}</span>
        `;
        btn.addEventListener('click', () => {
          openFileTab(hit.path, hit.line || 1);
          setMobilePane('editor');
        });
        resultsHost.appendChild(btn);
      });
    } catch (err) {
      bridge.showToast(err.message || 'Gagal mencari codebase.', 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Checkpoints & File Version History
  // ---------------------------------------------------------------------------

  async function loadCheckpoints() {
    const bridge = getBridge();
    const host = $('ws-checkpoints-list');
    if (!host || !ws.activeProject || !hasWorkspaceAccess()) return;
    try {
      const data = await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/checkpoints`);
      ws.checkpoints = Array.isArray(data.checkpoints) ? data.checkpoints : [];
      host.innerHTML = '';
      if (ws.checkpoints.length === 0) {
        host.innerHTML = '<p class="ws-tree-empty">Belum ada checkpoint.</p>';
        return;
      }
      ws.checkpoints.forEach((cp) => {
        const card = document.createElement('div');
        card.className = 'ws-history-item';
        card.innerHTML = `
          <div class="ws-history-info">
            <strong>${escapeHtml(cp.label || 'Checkpoint')}</strong>
            <span>${Number(cp.file_count || 0)} file · ${escapeHtml(cp.created_at || '')}</span>
          </div>
        `;
        const rbBtn = document.createElement('button');
        rbBtn.type = 'button';
        rbBtn.className = 'btn-secondary small';
        rbBtn.textContent = 'Rollback';
        rbBtn.addEventListener('click', () => rollbackToCheckpoint(cp.id, cp.label));
        card.appendChild(rbBtn);
        host.appendChild(card);
      });
    } catch {}
  }

  async function rollbackToCheckpoint(checkpointId, label = '') {
    const bridge = getBridge();
    if (!ws.activeProject || !checkpointId) return;
    bridge.showConfirm(
      'Rollback ke Checkpoint?',
      `Kembalikan file proyek ke snapshot "${label || checkpointId}"?`,
      async () => {
        try {
          const data = await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/rollback`, {
            method: 'POST',
            body: JSON.stringify({ checkpointId })
          });
          ws.openTabs = [];
          await loadProject(ws.activeProject.id);
          bridge.showToast(`Proyek dikembalikan ke "${data.restoredLabel || 'checkpoint'}".`, 'success');
        } catch (err) {
          bridge.showToast(err.message || 'Gagal rollback checkpoint.', 'error');
        }
      }
    );
  }

  async function loadFileVersions(fileId, filePath) {
    const bridge = getBridge();
    const host = $('ws-file-versions-list');
    const pathEl = $('ws-file-versions-path');
    if (pathEl) pathEl.textContent = filePath || 'Pilih file';
    if (!host || !ws.activeProject || !fileId || !hasWorkspaceAccess()) return;
    try {
      const data = await bridge.apiFetch(
        `/api/projects/${encodeURIComponent(ws.activeProject.id)}/files/${encodeURIComponent(fileId)}/versions`
      );
      const versions = Array.isArray(data.versions) ? data.versions : [];
      host.innerHTML = '';
      if (versions.length === 0) {
        host.innerHTML = '<p class="ws-tree-empty">Belum ada histori versi.</p>';
        return;
      }
      versions.forEach((v) => {
        const item = document.createElement('div');
        item.className = 'ws-history-item';
        item.innerHTML = `
          <div class="ws-history-info">
            <strong>${escapeHtml(v.source || 'edit')}</strong>
            <span>${(v.content || '').split('\n').length} baris · ${escapeHtml(v.created_at || '')}</span>
          </div>
        `;
        const restoreBtn = document.createElement('button');
        restoreBtn.type = 'button';
        restoreBtn.className = 'btn-secondary small';
        restoreBtn.textContent = 'Pulihkan';
        restoreBtn.addEventListener('click', async () => {
          try {
            const res = await bridge.apiFetch(
              `/api/projects/${encodeURIComponent(ws.activeProject.id)}/files/${encodeURIComponent(fileId)}/restore-version`,
              { method: 'POST', body: JSON.stringify({ versionId: v.id }) }
            );
            const f = ws.files.find((x) => x.id === fileId);
            if (f && res.file) Object.assign(f, res.file);
            const tab = ws.openTabs.find((t) => t.fileId === fileId);
            if (tab && res.file) {
              tab.savedContent = res.file.content;
              tab.draftContent = res.file.content;
              tab.dirty = false;
              if (ws.activeFilePath === tab.path) renderEditorForTab(tab.path);
              renderEditorTabs();
              renderFileTree();
            }
            scheduleLivePreviewRender(true);
            await loadFileVersions(fileId, filePath);
            bridge.showToast('Versi file dipulihkan.', 'success');
          } catch (err) {
            bridge.showToast(err.message || 'Gagal memulihkan versi file.', 'error');
          }
        });
        item.appendChild(restoreBtn);
        host.appendChild(item);
      });
    } catch {}
  }

  // ---------------------------------------------------------------------------
  // Isolated Live Code Preview (sandbox="allow-scripts allow-forms", NEVER allow-same-origin)
  // ---------------------------------------------------------------------------

  function renderPreviewEntryOptions() {
    const sel = $('ws-preview-entry');
    if (!sel) return;
    const previewableFiles = ws.files.filter((f) =>
      /\.(html?|js|mjs|cjs|jsx|ts|mts|cts|tsx|css|scss|svg|json|md|markdown|txt|py|go|rs|java|c|cpp|php|sql|sh|yaml|yml|toml|xml)$/i.test(f.path)
    );
    if (previewableFiles.length === 0) {
      ws.previewEntry = '';
      syncSelectOptions(
        sel,
        [{ value: '', label: 'Tidak ada file untuk preview' }],
        '',
        { deferIfFocused: true, allowEmpty: true }
      );
      return;
    }
    const items = previewableFiles.map((f) => ({ value: f.path, label: f.path }));
    const preferred =
      previewableFiles.find((f) => f.path === ws.previewEntry) ||
      previewableFiles.find((f) => f.path === ws.activeProject?.entry_file) ||
      previewableFiles.find((f) => /\.html?$/i.test(f.path)) ||
      previewableFiles.find((f) => /\.php$/i.test(f.path)) ||
      previewableFiles.find((f) => /\.(js|mjs|cjs)$/i.test(f.path)) ||
      previewableFiles[0];
    ws.previewEntry = preferred ? preferred.path : '';
    syncSelectOptions(sel, items, ws.previewEntry, { deferIfFocused: true });
  }

  function resolveRelativePath(baseHtmlPath, relHref) {
    const cleanHref = String(relHref || '').split('?')[0].split('#')[0].replace(/^\.\//, '');
    if (!cleanHref || /^(https?:)?\/\/|^data:|^blob:/i.test(cleanHref)) return null;
    if (cleanHref.startsWith('/')) return cleanHref.slice(1);
    const dirIdx = baseHtmlPath.lastIndexOf('/');
    const baseDir = dirIdx >= 0 ? baseHtmlPath.slice(0, dirIdx + 1) : '';
    const joined = `${baseDir}${cleanHref}`.split('/');
    const stack = [];
    for (const seg of joined) {
      if (!seg || seg === '.') continue;
      if (seg === '..') stack.pop();
      else stack.push(seg);
    }
    return stack.join('/');
  }

  function updateRuntimeErrorBadge() {
    const badge = $('ws-runtime-err-count');
    if (!badge) return;
    badge.textContent = String(ws.runtimeErrorCount);
    badge.classList.toggle('hidden', ws.runtimeErrorCount <= 0);
  }

  function setConsoleTab(tab) {
    const next = tab === 'errors' ? 'errors' : 'terminal';
    ws.consoleTab = next;
    document.querySelectorAll('.ws-console-tab[data-ws-console-tab]').forEach((btn) => {
      const isActive = btn.dataset.wsConsoleTab === next;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });
    const hostedInDrawer = isTerminalHostedInDrawer();
    if (!hostedInDrawer) {
      $('ws-terminal-pane')?.classList.toggle('hidden', next !== 'terminal');
      $('ws-terminal-clear-btn')?.classList.toggle('hidden', next !== 'terminal');
      $('ws-terminal-restart-btn')?.classList.toggle('hidden', next !== 'terminal');
    }
    $('ws-runtime-errors-pane')?.classList.toggle('hidden', next !== 'errors');
    $('ws-preview-console-clear')?.classList.toggle('hidden', next !== 'errors');
    if (next === 'terminal') {
      updateTerminalStatusUI();
      if (!hostedInDrawer) {
        setTimeout(() => $('ws-terminal-input')?.focus(), 20);
      }
    } else if (!hostedInDrawer) {
      $('ws-terminal-stop-btn')?.classList.add('hidden');
    }
  }

  function appendPreviewConsole(level, message) {
    const host = $('ws-preview-console');
    if (!host) return;
    const row = document.createElement('div');
    row.className = `ws-console-row ${level}`;
    const time = new Date().toLocaleTimeString('id-ID', { hour12: false });
    row.textContent = `[${time}] [${level.toUpperCase()}] ${message}`;
    host.appendChild(row);
    host.scrollTop = host.scrollHeight;
    if (level === 'error' || level === 'warn') {
      ws.runtimeErrorCount += 1;
      updateRuntimeErrorBadge();
    }
  }

  // ---------------------------------------------------------------------------
  // Real Linux Bash Terminal Client (PTY over WebSocket + Bidirectional Sync)
  // ---------------------------------------------------------------------------

  function formatTerminalPromptCwd(rawCwd) {
    const clean = String(rawCwd || '.').trim().replace(/^\/+/, '');
    if (!clean || clean === '.') return '~/project';
    return `~/project/${clean}`;
  }

  function isNativeTerminalAvailable() {
    return Boolean(
      window.OcongHybrid?.isNative?.() &&
      window.OcongHybrid?.hasCapability?.('terminal') &&
      window.OcongHybrid?.terminal
    );
  }

  function getTerminalStatusDescriptor() {
    const src = ws.terminal.source;
    if (src === 'companion') {
      const comp = ws.terminal.companion;
      if (comp.status === 'connected') {
        const shellTag = comp.shellName ? ` · ${comp.shellName}` : '';
        return { cls: 'connected', label: `Connected${shellTag}` };
      }
      if (comp.status === 'connecting') return { cls: 'connecting', label: 'Connecting...' };
      if (comp.status === 'permission_required') return { cls: 'permission', label: 'Permission Required' };
      return { cls: 'disconnected', label: 'Disconnected' };
    }
    if (src === 'android-local') {
      return isNativeTerminalAvailable()
        ? { cls: 'connected', label: 'Helper Lokal' }
        : { cls: 'disconnected', label: 'Disconnected' };
    }
    if (ws.terminal.connected) return { cls: 'connected', label: 'Connected' };
    if (ws.terminal.connecting) return { cls: 'connecting', label: 'Connecting...' };
    return { cls: 'disconnected', label: 'Disconnected' };
  }

  function syncTerminalSourceUI() {
    const sel = $('ws-terminal-source-select');
    if (sel) {
      const androidOpt = sel.querySelector('option[value="android-local"]');
      if (androidOpt) androidOpt.hidden = !isNativeTerminalAvailable();
      if (!isNativeTerminalAvailable() && ws.terminal.source === 'android-local') {
        ws.terminal.source = 'cloud';
      }
      if (sel.value !== ws.terminal.source) sel.value = ws.terminal.source;
    }
    const pairBar = $('ws-companion-pair-bar');
    if (pairBar) {
      pairBar.classList.toggle('hidden', ws.terminal.source !== 'companion');
    }
    const badge = $('ws-terminal-status-badge');
    if (badge) {
      const desc = getTerminalStatusDescriptor();
      badge.textContent = desc.label;
      badge.setAttribute('data-state', desc.cls);
    }
    const connBtn = $('ws-companion-connect-btn');
    const discBtn = $('ws-companion-disconnect-btn');
    const isCompConnected = ws.terminal.companion.connected;
    if (connBtn) connBtn.classList.toggle('hidden', isCompConnected);
    if (discBtn) discBtn.classList.toggle('hidden', !isCompConnected);
  }

  function updateTerminalStatusUI() {
    const cwdEl = $('ws-terminal-cwd');
    const exitEl = $('ws-terminal-exit');
    const promptEl = $('ws-terminal-prompt-label');
    const stopBtn = $('ws-terminal-stop-btn');
    const inputEl = $('ws-terminal-input');

    const src = ws.terminal.source;
    const promptCwd = formatTerminalPromptCwd(ws.terminal.cwd);
    if (cwdEl) {
      if (src === 'companion' && ws.terminal.companion.shellName) {
        cwdEl.textContent = `${ws.terminal.companion.platform || 'local'}:${ws.terminal.companion.shellName}`;
      } else if (src === 'android-local') {
        cwdEl.textContent = 'android-helper';
      } else {
        cwdEl.textContent = promptCwd;
      }
    }
    if (exitEl) {
      exitEl.textContent = `exit ${ws.terminal.exitCode}`;
      exitEl.classList.toggle('nonzero', Number(ws.terminal.exitCode) !== 0);
    }
    if (promptEl) {
      if (ws.terminal.busy) {
        promptEl.textContent = '[stdin]>';
      } else if (src === 'companion') {
        promptEl.textContent = `${ws.terminal.companion.shellName || 'local'}>`;
      } else if (src === 'android-local') {
        promptEl.textContent = 'helper>';
      } else {
        promptEl.textContent = `ocong:${promptCwd}$`;
      }
      promptEl.classList.toggle('busy', Boolean(ws.terminal.busy));
    }
    if (stopBtn) {
      const terminalVisible = isTerminalHostedInDrawer() || ws.consoleTab === 'terminal';
      stopBtn.classList.toggle('hidden', !terminalVisible || (!ws.terminal.busy && src !== 'companion'));
    }
    if (inputEl) {
      const bridge = getBridge();
      if (src === 'companion') {
        inputEl.placeholder = ws.terminal.companion.connected
          ? `Perintah shell asli (${ws.terminal.companion.shellName || 'OS shell'})...`
          : 'Hubungkan Local Companion (URL + Pairing Token) terlebih dahulu...';
      } else if (src === 'android-local') {
        inputEl.placeholder = 'Perintah helper lokal Android: help, files, pwd, clear...';
      } else {
        const phKey = ws.terminal.busy ? 'ws-terminal-input-busy' : 'ws-terminal-input';
        const fallback = ws.terminal.busy
          ? 'Program menunggu input stdin (tekan Ctrl+C untuk hentikan)...'
          : 'Ketik perintah Bash / Python (mis. ls -la, python3 --version)...';
        inputEl.placeholder = bridge?.getPlaceholder?.(phKey) || fallback;
      }
    }
    syncTerminalSourceUI();
  }

  function trimTerminalOutputScrollback() {
    const host = $('ws-terminal-output');
    if (!host) return;
    while (host.childNodes.length > 1500) {
      host.removeChild(host.firstChild);
    }
  }

  function appendTerminalNotice(message, level = 'info') {
    const host = $('ws-terminal-output');
    if (!host || !message) return;
    const div = document.createElement('div');
    div.className = `ws-terminal-line notice-${level}`;
    div.textContent = String(message);
    host.appendChild(div);
    trimTerminalOutputScrollback();
    host.scrollTop = host.scrollHeight;
  }

  function clearTerminalOutput() {
    const host = $('ws-terminal-output');
    if (host) host.innerHTML = '';
  }

  function appendTerminalAnsiText(rawChunk) {
    const host = $('ws-terminal-output');
    if (!host || !rawChunk) return;

    // Strip OSC sequences & normalize CRLF / carriage returns
    let cleaned = String(rawChunk)
      .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
      .replace(/\r\n/g, '\n');

    // Handle clear screen sequence \x1b[2J or \x1b[H\x1b[2J
    if (/\x1b\[2J/.test(cleaned)) {
      host.innerHTML = '';
      cleaned = cleaned.replace(/\x1b\[(?:2J|3J|H)/g, '');
    }

    // Handle standalone carriage return overwrites per line
    if (cleaned.includes('\r')) {
      cleaned = cleaned
        .split('\n')
        .map((line) => (line.includes('\r') ? line.split('\r').pop() : line))
        .join('\n');
    }

    const frag = document.createDocumentFragment();
    const sgrRe = /\x1b\[([0-9;]*)m/g;
    let lastIdx = 0;
    let bold = false;
    let dim = false;
    let fgClass = '';

    const pushSegment = (text) => {
      if (!text) return;
      // Strip remaining non-SGR CSI cursor controls cleanly
      const visible = text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
      if (!visible) return;
      if (!bold && !dim && !fgClass) {
        frag.appendChild(document.createTextNode(visible));
        return;
      }
      const span = document.createElement('span');
      const classes = [];
      if (bold) classes.push('ansi-bold');
      if (dim) classes.push('ansi-dim');
      if (fgClass) classes.push(fgClass);
      span.className = classes.join(' ');
      span.textContent = visible;
      frag.appendChild(span);
    };

    let m;
    while ((m = sgrRe.exec(cleaned)) !== null) {
      if (m.index > lastIdx) {
        pushSegment(cleaned.slice(lastIdx, m.index));
      }
      const codes = (m[1] || '0').split(';').map((c) => Number.parseInt(c || '0', 10));
      for (const code of codes) {
        if (code === 0) {
          bold = false;
          dim = false;
          fgClass = '';
        } else if (code === 1) {
          bold = true;
        } else if (code === 2) {
          dim = true;
        } else if (code === 22) {
          bold = false;
          dim = false;
        } else if (code === 39) {
          fgClass = '';
        } else if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97)) {
          fgClass = `ansi-fg-${code}`;
        }
      }
      lastIdx = sgrRe.lastIndex;
    }
    if (lastIdx < cleaned.length) {
      pushSegment(cleaned.slice(lastIdx));
    }

    host.appendChild(frag);
    trimTerminalOutputScrollback();
    host.scrollTop = host.scrollHeight;
  }

  function buildTerminalWsUrl(projectId, restart = false) {
    const bridge = getBridge();
    const rawHttpUrl = bridge?.apiUrl?.('/api/terminal/ws') || '/api/terminal/ws';
    const token = bridge?.getToken?.() || '';
    let baseWs;
    if (/^https?:\/\//i.test(rawHttpUrl)) {
      baseWs = rawHttpUrl.replace(/^http/i, 'ws');
    } else {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      baseWs = `${proto}//${window.location.host}${rawHttpUrl.startsWith('/') ? '' : '/'}${rawHttpUrl}`;
    }
    const url = new URL(baseWs);
    url.searchParams.set('projectId', projectId);
    if (token) url.searchParams.set('token', token);
    url.searchParams.set('cols', '96');
    url.searchParams.set('rows', '24');
    if (restart) url.searchParams.set('restart', '1');
    return url.toString();
  }

  function buildCurrentProjectFileList() {
    const fileMap = getWorkspaceFileMap();
    return Array.from(fileMap.entries()).map(([p, content]) => ({
      path: p,
      content: String(content || ''),
      language: detectLangLabel(p)
    }));
  }

  function stopTerminalHttpPolling() {
    if (ws.terminal.httpPollTimer) {
      clearInterval(ws.terminal.httpPollTimer);
      ws.terminal.httpPollTimer = null;
    }
    ws.terminal.httpMode = false;
    ws.terminal.httpSeq = 0;
  }

  function normalizeCompanionBaseUrl(raw) {
    const clean = String(raw || '').trim().replace(/\/+$/, '');
    if (!clean) return 'http://127.0.0.1:47910';
    let parsed;
    try {
      parsed = new URL(clean);
    } catch {
      throw new Error('URL Local Companion tidak valid.');
    }
    if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(parsed.hostname)) {
      throw new Error('Local Companion hanya diizinkan pada alamat loopback (127.0.0.1 / localhost).');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Protokol Local Companion harus http:// atau https://.');
    }
    return parsed.origin;
  }

  function stopCompanionPolling() {
    const comp = ws.terminal.companion;
    if (comp.pollTimer) {
      clearInterval(comp.pollTimer);
      comp.pollTimer = null;
    }
  }

  function disconnectCompanionTerminal(opts = {}) {
    const comp = ws.terminal.companion;
    const prevBase = comp.url;
    const prevSid = comp.sessionId;
    const prevToken = comp.token;
    stopCompanionPolling();
    if (comp.ws) {
      try {
        comp.ws.onopen = null;
        comp.ws.onmessage = null;
        comp.ws.onerror = null;
        comp.ws.onclose = null;
        comp.ws.close();
      } catch {}
    }
    comp.ws = null;
    comp.connected = false;
    comp.connecting = false;
    comp.sessionId = '';
    comp.seq = 0;
    if (!opts.keepStatus) {
      comp.status = 'disconnected';
    }
    if (opts.clearToken) {
      comp.token = '';
      const tokenInput = $('ws-companion-token-input');
      if (tokenInput) tokenInput.value = '';
    }
    if (opts.destroyRemote && prevBase && prevSid && prevToken) {
      fetch(`${prevBase}/sessions/${encodeURIComponent(prevSid)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${prevToken}` }
      }).catch(() => {});
    }
    updateTerminalStatusUI();
  }

  function startCompanionPolling(baseUrl, sessionId, token) {
    stopCompanionPolling();
    const comp = ws.terminal.companion;
    comp.seq = 0;
    const poll = async () => {
      if (ws.terminal.source !== 'companion' || !comp.connected || comp.sessionId !== sessionId) return;
      try {
        const res = await fetch(`${baseUrl}/sessions/${encodeURIComponent(sessionId)}/output?since=${encodeURIComponent(String(comp.seq))}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.status === 401 || res.status === 403) {
          comp.status = 'permission_required';
          appendTerminalNotice('[Local Companion] Autentikasi atau izin diperlukan. Periksa Pairing Token dan --consent.', 'error');
          disconnectCompanionTerminal({ keepStatus: true });
          return;
        }
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (!data?.ok) return;
        if (Number.isFinite(Number(data.nextSeq))) comp.seq = Number(data.nextSeq);
        if (typeof data.data === 'string' && data.data) appendTerminalAnsiText(data.data);
        if (Number.isFinite(Number(data.exitCode))) ws.terminal.exitCode = Number(data.exitCode);
        if (data.closed) {
          appendTerminalNotice(`\n[Local Companion] Sesi shell berakhir (exit ${data.exitCode ?? 0}).`, 'warn');
          disconnectCompanionTerminal();
        }
        updateTerminalStatusUI();
      } catch {
        // Keep trying briefly until user disconnects
      }
    };
    poll().catch(() => {});
    comp.pollTimer = setInterval(() => { poll().catch(() => {}); }, 450);
  }

  async function connectCompanionTerminal() {
    const comp = ws.terminal.companion;
    const urlInput = $('ws-companion-url-input');
    const tokenInput = $('ws-companion-token-input');
    let baseUrl;
    try {
      baseUrl = normalizeCompanionBaseUrl(urlInput?.value || comp.url);
    } catch (err) {
      comp.status = 'disconnected';
      comp.error = err.message;
      appendTerminalNotice(`[Local Companion] ${err.message}`, 'error');
      updateTerminalStatusUI();
      return;
    }
    const pairingToken = String(tokenInput?.value || comp.token || '').trim();
    if (!pairingToken) {
      comp.status = 'permission_required';
      comp.error = 'Pairing token wajib diisi.';
      appendTerminalNotice('[Local Companion] Masukkan Pairing Token dari jendela terminal lokal tempat `node web/local-companion/server.mjs` berjalan.', 'warn');
      updateTerminalStatusUI();
      tokenInput?.focus?.();
      return;
    }

    disconnectCompanionTerminal({ keepStatus: true });
    comp.url = baseUrl;
    comp.token = pairingToken;
    comp.status = 'connecting';
    comp.connecting = true;
    comp.error = '';
    clearTerminalOutput();
    updateTerminalStatusUI();

    try {
      const healthRes = await fetch(`${baseUrl}/health`, { method: 'GET' });
      const healthData = await healthRes.json().catch(() => null);
      if (!healthRes.ok || !healthData?.ok) {
        throw new Error(healthData?.error || `Local Companion tidak merespons (HTTP ${healthRes.status}).`);
      }
      if (!healthData.consentGranted) {
        comp.status = 'permission_required';
        comp.connecting = false;
        appendTerminalNotice('[Local Companion] Izin eksekusi belum diberikan. Jalankan ulang dengan `--consent` atau ketik `ya` pada prompt lokal.', 'warn');
        updateTerminalStatusUI();
        return;
      }
      const sessRes = await fetch(`${baseUrl}/sessions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pairingToken}`
        },
        body: JSON.stringify({ cols: 96, rows: 24 })
      });
      const sessData = await sessRes.json().catch(() => null);
      if (sessRes.status === 401 || sessRes.status === 403) {
        comp.status = 'permission_required';
        comp.connecting = false;
        appendTerminalNotice(`[Local Companion] ${sessData?.error || 'Akses ditolak: token pairing tidak valid atau origin belum diizinkan.'}`, 'error');
        updateTerminalStatusUI();
        return;
      }
      if (!sessRes.ok || !sessData?.ok || !sessData?.sessionId) {
        throw new Error(sessData?.error || `Gagal membuat sesi shell lokal (HTTP ${sessRes.status}).`);
      }

      comp.sessionId = sessData.sessionId;
      comp.platform = sessData.platform || healthData.platform || '';
      comp.shellName = sessData.shell?.name || healthData.shell?.name || 'shell';
      comp.ptyBackend = sessData.ptyBackend || healthData.ptyBackend || '';
      comp.connected = true;
      comp.connecting = false;
      comp.status = 'connected';
      ws.terminal.exitCode = 0;
      ws.terminal.busy = false;
      appendTerminalNotice(
        `[Local Companion] Terhubung ke ${comp.shellName} (${comp.platform}${comp.ptyBackend ? ` · ${comp.ptyBackend}` : ''}).`,
        'info'
      );
      if (comp.ptyBackend === 'pipe-interactive') {
        appendTerminalNotice('  • Mode pipe interaktif aktif (fitur PTY resize penuh bergantung pada OS/python3).', 'info');
      }
      updateTerminalStatusUI();

      // Authenticate over first WS frame so pairing token never appears in URL query logs.
      let wsFallbackStarted = false;
      const fallbackToPoll = () => {
        if (wsFallbackStarted || !comp.connected || comp.sessionId !== sessData.sessionId) return;
        wsFallbackStarted = true;
        startCompanionPolling(baseUrl, sessData.sessionId, pairingToken);
      };
      try {
        const wsBase = baseUrl.replace(/^http/i, 'ws');
        const sock = new WebSocket(`${wsBase}/ws?sessionId=${encodeURIComponent(sessData.sessionId)}`);
        comp.ws = sock;
        sock.onopen = () => {
          sock.send(JSON.stringify({ type: 'auth', token: pairingToken }));
        };
        sock.onmessage = (ev) => {
          let msg;
          try { msg = JSON.parse(ev.data); } catch { return; }
          if (msg.type === 'output' && typeof msg.data === 'string') {
            appendTerminalAnsiText(msg.data);
          } else if (msg.type === 'exit') {
            ws.terminal.exitCode = Number(msg.code ?? 0);
            appendTerminalNotice(`\n[Local Companion] Sesi shell berakhir (exit ${msg.code ?? 0}).`, 'warn');
            disconnectCompanionTerminal();
          } else if (msg.type === 'error') {
            if (msg.errorCode === 'INVALID_PAIRING_TOKEN') {
              comp.status = 'permission_required';
              appendTerminalNotice(`[Local Companion] ${msg.error || 'Token pairing ditolak.'}`, 'error');
              disconnectCompanionTerminal({ keepStatus: true });
            } else if (msg.error) {
              appendTerminalNotice(`[Local Companion] ${msg.error}`, 'error');
            }
          }
        };
        sock.onerror = () => fallbackToPoll();
        sock.onclose = () => {
          if (comp.ws === sock && comp.connected) {
            comp.ws = null;
            fallbackToPoll();
          }
        };
      } catch {
        fallbackToPoll();
      }
    } catch (err) {
      comp.connecting = false;
      comp.connected = false;
      comp.status = 'disconnected';
      comp.error = err?.message || 'Tidak dapat terhubung ke Local Companion.';
      appendTerminalNotice(`[Local Companion] ${comp.error}`, 'error');
      appendTerminalNotice('  • Pastikan agen lokal berjalan: `node web/local-companion/server.mjs --consent`', 'info');
      updateTerminalStatusUI();
    }
  }

  function setTerminalSource(nextSource) {
    const valid = ['cloud', 'companion', 'android-local'].includes(nextSource) ? nextSource : 'cloud';
    if (valid === 'android-local' && !isNativeTerminalAvailable()) return;
    if (ws.terminal.source === valid) return;

    if (ws.terminal.source === 'companion') {
      disconnectCompanionTerminal({ destroyRemote: true });
    } else if (ws.terminal.source === 'cloud') {
      disconnectTerminal();
    }
    ws.terminal.source = valid;
    clearTerminalOutput();

    if (valid === 'companion') {
      appendTerminalNotice('[Local Companion] Mode shell OS lokal dipilih. Masukkan Pairing Token untuk terhubung ke perangkat Anda (tidak ada fallback ke server cloud).', 'info');
      updateTerminalStatusUI();
    } else if (valid === 'android-local') {
      appendTerminalNotice('[Android Helper] Mode helper lokal Android aktif (bukan shell laptop). Ketik `help` atau `files`.', 'info');
      updateTerminalStatusUI();
    } else {
      updateTerminalStatusUI();
      if (ws.activeProject?.id && !isLocalProjectActive() && hasWorkspaceAccess()) {
        connectTerminalForProject(ws.activeProject.id, { restart: false }).catch(() => {});
      } else {
        appendTerminalNotice('[Cloud Terminal] Pilih proyek Cloud untuk menghubungkan terminal sandbox.', 'info');
      }
    }
  }

  function disconnectTerminal() {
    stopTerminalHttpPolling();
    if (ws.terminal.ws) {
      try {
        ws.terminal.ws.onopen = null;
        ws.terminal.ws.onmessage = null;
        ws.terminal.ws.onerror = null;
        ws.terminal.ws.onclose = null;
        ws.terminal.ws.close();
      } catch {}
    }
    ws.terminal.ws = null;
    ws.terminal.connected = false;
    ws.terminal.connecting = false;
    ws.terminal.busy = false;
    ws.terminal.projectId = '';
    updateTerminalStatusUI();
  }

  async function loadTerminalHistory(projectId) {
    const bridge = getBridge();
    if (!bridge || !projectId || !hasWorkspaceAccess()) return;
    try {
      const data = await bridge.apiFetch(`/api/terminal/history?projectId=${encodeURIComponent(projectId)}&limit=100`);
      const rows = Array.isArray(data?.history) ? data.history : [];
      ws.terminal.history = rows
        .map((r) => String(r?.command || '').trim())
        .filter(Boolean);
      ws.terminal.historyIndex = ws.terminal.history.length;
    } catch {
      // Ignore transient history fetch errors
    }
  }

  function applyTerminalFsSync(diff) {
    if (!diff || (!Array.isArray(diff.upserted) && !Array.isArray(diff.deleted))) return;
    let changed = false;

    const deletedSet = new Set(Array.isArray(diff.deleted) ? diff.deleted : []);
    if (deletedSet.size > 0) {
      const beforeLen = ws.files.length;
      ws.files = ws.files.filter((f) => !deletedSet.has(f.path));
      if (ws.files.length !== beforeLen) changed = true;
      for (const delPath of deletedSet) {
        const idx = ws.openTabs.findIndex((t) => t.path === delPath);
        if (idx >= 0) {
          ws.openTabs.splice(idx, 1);
          if (ws.activeFilePath === delPath) {
            const nextTab = ws.openTabs[Math.min(idx, ws.openTabs.length - 1)];
            ws.activeFilePath = nextTab ? nextTab.path : '';
            if (nextTab) renderEditorForTab(nextTab.path);
            else renderEditorEmpty();
          }
        }
      }
    }

    const upsertedList = Array.isArray(diff.upserted) ? diff.upserted : [];
    for (const item of upsertedList) {
      if (!item?.path) continue;
      changed = true;
      const existing = ws.files.find((f) => f.path === item.path);
      if (existing) {
        existing.content = item.content;
        existing.language = item.language || existing.language || detectLangLabel(item.path);
        existing.size_bytes = item.size_bytes ?? item.content.length;
      } else {
        ws.files.push({
          id: `term_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          project_id: ws.activeProject?.id || '',
          path: item.path,
          content: item.content,
          language: item.language || detectLangLabel(item.path),
          size_bytes: item.size_bytes ?? item.content.length
        });
      }
      const tab = ws.openTabs.find((t) => t.path === item.path);
      if (tab && !tab.dirty) {
        tab.savedContent = item.content;
        tab.draftContent = item.content;
        if (ws.activeFilePath === item.path) {
          renderEditorForTab(item.path);
        }
      }
    }

    if (changed) {
      ws.files.sort((a, b) => String(a.path).localeCompare(String(b.path)));
      ws.previewStale = true;
      renderFileTree();
      renderEditorTabs();
      renderPreviewEntryOptions();
      scheduleLivePreviewRender(false);
    }
  }

  async function syncWorkspaceFilesToTerminal(prune = false) {
    const bridge = getBridge();
    const projectId = ws.activeProject?.id || '';
    if (!bridge || !projectId || !hasWorkspaceAccess()) return;
    if (ws.terminal.unavailableMessage) return;
    const files = buildCurrentProjectFileList();
    if (ws.terminal.ws && ws.terminal.ws.readyState === WebSocket.OPEN) {
      ws.terminal.ws.send(JSON.stringify({ type: 'sync', files, prune }));
      return;
    }
    try {
      await bridge.apiFetch('/api/terminal/sync', {
        method: 'POST',
        body: JSON.stringify({ projectId, files, prune })
      });
    } catch {
      // Ignore sync when sandbox isn't running
    }
  }

  function startTerminalHttpPolling(projectId) {
    stopTerminalHttpPolling();
    const bridge = getBridge();
    if (!bridge || !projectId) return;
    ws.terminal.httpMode = true;
    ws.terminal.httpSeq = 0;
    ws.terminal.connected = true;
    ws.terminal.connecting = false;
    updateTerminalStatusUI();

    const pollOnce = async () => {
      if (!ws.terminal.httpMode || ws.terminal.projectId !== projectId) return;
      try {
        const termOutOpts = window.OcongHybrid?.buildAuthFetchOptions
          ? window.OcongHybrid.buildAuthFetchOptions({}, bridge.getToken())
          : { headers: { Authorization: `Bearer ${bridge.getToken()}` } };
        const res = await fetch(
          bridge.apiUrl(`/api/terminal/output?projectId=${encodeURIComponent(projectId)}&since=${encodeURIComponent(String(ws.terminal.httpSeq || 0))}`),
          termOutOpts
        );
        if (!res.ok) return;
        const out = await res.json().catch(() => ({}));
        if (!out || !out.ok) return;
        if (Number.isFinite(Number(out.nextSeq))) {
          ws.terminal.httpSeq = Number(out.nextSeq);
        }
        if (typeof out.data === 'string' && out.data) {
          appendTerminalAnsiText(out.data);
        }
        ws.terminal.cwd = out.cwd || ws.terminal.cwd || '.';
        if (Number.isFinite(Number(out.exitCode))) {
          ws.terminal.exitCode = Number(out.exitCode);
        }
        ws.terminal.busy = Boolean(out.busy);
        if (out.fsDiff) {
          applyTerminalFsSync(out.fsDiff);
        }
        if (out.closed) {
          stopTerminalHttpPolling();
          ws.terminal.connected = false;
          ws.terminal.busy = false;
          appendTerminalNotice('\n[Terminal] Sesi shell berakhir. Klik Restart untuk membuka sesi baru.', 'warn');
        }
        updateTerminalStatusUI();
      } catch {
        // Ignore transient HTTP poll errors
      }
    };

    pollOnce().catch(() => {});
    ws.terminal.httpPollTimer = setInterval(() => {
      pollOnce().catch(() => {});
    }, 550);
  }

  async function connectTerminalForProject(projectId, opts = {}) {
    if (ws.terminal.source === 'companion') {
      updateTerminalStatusUI();
      return;
    }
    if (ws.terminal.source === 'android-local') {
      updateTerminalStatusUI();
      return;
    }
    const bridge = getBridge();
    const restart = Boolean(opts.restart);
    if (!bridge || !projectId || isLocalProjectActive() || !hasWorkspaceAccess()) {
      disconnectTerminal();
      return;
    }
    if (
      !restart &&
      ws.terminal.projectId === projectId &&
      ((ws.terminal.ws && ws.terminal.ws.readyState <= WebSocket.OPEN) || ws.terminal.httpMode)
    ) {
      return;
    }

    disconnectTerminal();
    clearTerminalOutput();
    ws.terminal.projectId = projectId;
    ws.terminal.connecting = true;
    ws.terminal.unavailableMessage = '';
    ws.terminal.cwd = '.';
    ws.terminal.exitCode = 0;
    ws.terminal.busy = false;
    updateTerminalStatusUI();

    try {
      await loadTerminalHistory(projectId);
      const termSessInit = window.OcongHybrid?.buildAuthFetchOptions
        ? window.OcongHybrid.buildAuthFetchOptions({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
          }, bridge.getToken())
        : {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${bridge.getToken()}`
            }
          };
      const sessionRes = await fetch(bridge.apiUrl('/api/terminal/session'), {
        ...termSessInit,
        body: JSON.stringify({
          projectId,
          files: buildCurrentProjectFileList(),
          cols: 96,
          rows: 24,
          restart
        })
      });
      const sessionData = await sessionRes.json().catch(() => ({}));
      if (!sessionRes.ok || !sessionData.ok) {
        const errMsg = sessionData.error || `Terminal Sandbox tidak tersedia (${sessionRes.status}).`;
        ws.terminal.connecting = false;
        ws.terminal.unavailableMessage = errMsg;
        appendTerminalNotice(`[Terminal] ${errMsg}`, 'warn');
        if (Array.isArray(sessionData?.capabilities?.limitations)) {
          for (const lim of sessionData.capabilities.limitations) {
            appendTerminalNotice(`  • ${lim}`, 'info');
          }
        }
        updateTerminalStatusUI();
        return;
      }

      ws.terminal.cwd = sessionData.cwd || '.';
      ws.terminal.exitCode = Number(sessionData.exitCode || 0);
      ws.terminal.busy = Boolean(sessionData.busy);
      updateTerminalStatusUI();

      // When Netlify Remote Bridge is active, serverless functions cannot upgrade WebSockets persistently;
      // fall back cleanly to unified HTTP PTY polling over /api/terminal/input & /api/terminal/output.
      if (
        sessionData.proxiedVia === 'netlify-remote-bridge' ||
        sessionData?.capabilities?.websocket?.persistentServerWs === false
      ) {
        appendTerminalNotice('[Terminal] Terhubung ke Remote Linux Terminal via HTTP Bridge.', 'info');
        startTerminalHttpPolling(projectId);
        return;
      }

      const sock = new WebSocket(buildTerminalWsUrl(projectId, false));
      ws.terminal.ws = sock;

      sock.onopen = () => {
        ws.terminal.connected = true;
        ws.terminal.connecting = false;
        updateTerminalStatusUI();
      };

      sock.onmessage = (ev) => {
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (msg.type === 'ready' || msg.type === 'state') {
          ws.terminal.cwd = msg.cwd || '.';
          ws.terminal.exitCode = Number.isFinite(Number(msg.exitCode)) ? Number(msg.exitCode) : 0;
          ws.terminal.busy = Boolean(msg.busy);
          updateTerminalStatusUI();
        } else if (msg.type === 'output' && typeof msg.data === 'string') {
          appendTerminalAnsiText(msg.data);
        } else if (msg.type === 'fs_sync') {
          applyTerminalFsSync(msg);
        } else if (msg.type === 'notice' && msg.message) {
          appendTerminalNotice(msg.message, msg.level || 'info');
        } else if (msg.type === 'history_entry' && msg.command) {
          const hist = ws.terminal.history;
          if (hist[hist.length - 1] !== msg.command) {
            hist.push(msg.command);
          }
          ws.terminal.historyIndex = hist.length;
        } else if (msg.type === 'exit') {
          ws.terminal.busy = false;
          ws.terminal.connected = false;
          appendTerminalNotice(`\n[Terminal] Sesi shell berakhir (exit ${msg.code ?? 0}). Klik Restart untuk membuka sesi baru.`, 'warn');
          updateTerminalStatusUI();
        }
      };

      sock.onerror = () => {
        if (ws.terminal.ws === sock) {
          appendTerminalNotice('[Terminal] Koneksi WebSocket terganggu.', 'error');
        }
      };

      sock.onclose = () => {
        if (ws.terminal.ws === sock) {
          ws.terminal.connected = false;
          ws.terminal.connecting = false;
          ws.terminal.busy = false;
          updateTerminalStatusUI();
        }
      };
    } catch (err) {
      ws.terminal.connecting = false;
      const msg = err?.message || 'Gagal menghubungkan ke Linux Terminal.';
      ws.terminal.unavailableMessage = msg;
      appendTerminalNotice(`[Terminal] ${msg}`, 'error');
      updateTerminalStatusUI();
    }
  }

  function sendTerminalInput(text) {
    const cleanText = String(text || '');
    if (ws.terminal.source === 'companion') {
      const comp = ws.terminal.companion;
      if (!comp.connected || !comp.sessionId) {
        appendTerminalNotice('[Local Companion] Belum terhubung. Klik Hubungkan setelah memasukkan Pairing Token.', 'warn');
        return;
      }
      if (comp.ws && comp.ws.readyState === WebSocket.OPEN) {
        comp.ws.send(JSON.stringify({ type: 'input', data: cleanText }));
        return;
      }
      fetch(`${comp.url}/sessions/${encodeURIComponent(comp.sessionId)}/input`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${comp.token}`
        },
        body: JSON.stringify({ data: cleanText })
      }).catch(() => {
        appendTerminalNotice('[Local Companion] Gagal mengirim perintah ke agen lokal.', 'error');
      });
      return;
    }
    if (ws.terminal.source === 'android-local') {
      const cmd = cleanText.replace(/\r?\n$/, '').trim();
      if (!cmd) return;
      appendTerminalNotice(`helper> ${cmd}`, 'info');
      if (cmd.toLowerCase() === 'clear' || cmd.toLowerCase() === 'cls') {
        clearTerminalOutput();
        return;
      }
      if (!isNativeTerminalAvailable()) {
        appendTerminalNotice('[Android Helper] Bridge terminal lokal Android tidak tersedia.', 'error');
        return;
      }
      const targetProjId = ws.activeProject?.nativeProjectId || '';
      window.OcongHybrid.terminal.execute(targetProjId, cmd)
        .then((res) => {
          const out = String(res?.output || res?.stdout || '');
          if (out) appendTerminalAnsiText(`${out}\n`);
          if (Number.isFinite(Number(res?.exitCode))) ws.terminal.exitCode = Number(res.exitCode);
          updateTerminalStatusUI();
        })
        .catch((err) => {
          appendTerminalNotice(`[Android Helper] ${err?.message || 'Perintah gagal dijalankan.'}`, 'error');
        });
      return;
    }
    if (ws.terminal.httpMode && ws.terminal.connected && ws.terminal.projectId) {
      const bridge = getBridge();
      if (bridge) {
        bridge.apiFetch('/api/terminal/input', {
          method: 'POST',
          body: JSON.stringify({ projectId: ws.terminal.projectId, data: cleanText })
        }).catch(() => {});
      }
      return;
    }
    if (!ws.terminal.ws || ws.terminal.ws.readyState !== WebSocket.OPEN) {
      if (ws.activeProject?.id && !isLocalProjectActive() && !ws.terminal.unavailableMessage) {
        connectTerminalForProject(ws.activeProject.id, { restart: false }).catch(() => {});
      } else if (ws.terminal.unavailableMessage) {
        appendTerminalNotice(`[Terminal] ${ws.terminal.unavailableMessage}`, 'warn');
      } else if (isLocalProjectActive()) {
        appendTerminalNotice('[Terminal] Proyek lokal aktif. Pilih sumber "Local Companion" (desktop) atau "Android Helper" (APK) untuk menjalankan perintah.', 'info');
      }
      return;
    }
    ws.terminal.ws.send(JSON.stringify({ type: 'input', data: cleanText }));
  }

  async function sendTerminalSignal(sig = 'SIGINT') {
    if (ws.terminal.source === 'companion') {
      const comp = ws.terminal.companion;
      if (!comp.connected || !comp.sessionId) return;
      if (comp.ws && comp.ws.readyState === WebSocket.OPEN) {
        comp.ws.send(JSON.stringify({ type: 'signal', sig }));
        return;
      }
      await fetch(`${comp.url}/sessions/${encodeURIComponent(comp.sessionId)}/signal`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${comp.token}`
        },
        body: JSON.stringify({ signal: sig })
      }).catch(() => {});
      return;
    }
    if (ws.terminal.source === 'android-local') {
      return;
    }
    if (ws.terminal.ws && ws.terminal.ws.readyState === WebSocket.OPEN) {
      ws.terminal.ws.send(JSON.stringify({ type: 'signal', sig }));
      return;
    }
    const bridge = getBridge();
    if (bridge && ws.activeProject?.id && !isLocalProjectActive()) {
      await bridge.apiFetch('/api/terminal/signal', {
        method: 'POST',
        body: JSON.stringify({ projectId: ws.activeProject.id, signal: sig })
      }).catch(() => {});
    }
  }

  function getWorkspaceFileMap() {
    const fileMap = new Map(ws.files.map((f) => [f.path, f.content || '']));
    // Overlay unsaved editor drafts for real-time preview!
    ws.openTabs.forEach((t) => {
      fileMap.set(t.path, t.draftContent);
    });
    return fileMap;
  }

  function fnv1aPairLocal(str, seedA = 0x811c9dc5, seedB = 0x9e3779b9) {
    let h1 = seedA >>> 0;
    let h2 = seedB >>> 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i += 1) {
      const c = s.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 ^= c + (i & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return [h1 >>> 0, h2 >>> 0];
  }

  function computeFilesFingerprint(fileMap) {
    const entries = Array.from(fileMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (const [p, c] of entries) {
      const text = typeof c === 'string' ? c : '';
      [h1, h2] = fnv1aPairLocal(`${p}\0${text.length}\0`, h1, h2);
      [h1, h2] = fnv1aPairLocal(text, h1, h2);
    }
    return `${entries.length.toString(36)}-${h1.toString(36)}-${h2.toString(36)}`;
  }

  function processPreviewHtmlDocument(rawHtml, entryPath, fileMap, opts = {}) {
    const isPhpMode = Boolean(opts.isPhpMode);
    const currentPhpQuery = typeof opts.query === 'string' ? opts.query : (ws.phpQuery || '');
    const resolveAssetFrom = (fromPath, relHref, tryJsExt = false) => {
      const clean = String(relHref || '').split('?')[0].split('#')[0].trim();
      if (!clean || /^(https?:)?\/\/|^data:|^blob:|^mailto:|^tel:|^#/i.test(clean)) return null;

      const tryPath = (candidate) => {
        if (!candidate) return null;
        if (fileMap.has(candidate)) return { path: candidate, content: fileMap.get(candidate) };
        if (tryJsExt) {
          for (const suffix of ['.js', '.mjs', '.cjs', '/index.js', '/index.mjs']) {
            const withExt = candidate + suffix;
            if (fileMap.has(withExt)) return { path: withExt, content: fileMap.get(withExt) };
          }
        }
        return null;
      };

      const target = resolveRelativePath(fromPath, clean);
      const exact = tryPath(target);
      if (exact) return exact;

      const bare = clean.replace(/^\.\//, '').replace(/^\//, '');
      const directBare = tryPath(bare);
      if (directBare) return directBare;

      for (const [p, content] of fileMap.entries()) {
        if (
          p === bare ||
          p.endsWith(`/${bare}`) ||
          bare.endsWith(`/${p}`) ||
          p.split('/').pop() === bare.split('/').pop()
        ) {
          return { path: p, content };
        }
      }
      return null;
    };

    const resolveFileContent = (relHref) => {
      const found = resolveAssetFrom(entryPath, relHref, false);
      return found ? found.content : null;
    };

    const rewriteModuleSpecifiers = (code, fromPath) => {
      const mapSpecifier = (spec) => {
        const resolved = resolveAssetFrom(fromPath, spec, true);
        return resolved ? `@ocong/${resolved.path}` : spec;
      };
      let out = String(code || '');
      // 1. import ... from './x' | export ... from './x' (supports multiline)
      out = out.replace(
        /((?:\bimport|\bexport)\b[\w\s{},*$]*?\bfrom\s*)(['"])((?:\.\.?\/|\/)[^'"\r\n]+)\2/g,
        (m, prefix, quote, spec) => `${prefix}${quote}${mapSpecifier(spec)}${quote}`
      );
      // 2. side-effect import './x'
      out = out.replace(
        /(\bimport\s*)(['"])((?:\.\.?\/|\/)[^'"\r\n]+)\2/g,
        (m, prefix, quote, spec) => `${prefix}${quote}${mapSpecifier(spec)}${quote}`
      );
      // 3. dynamic import('./x')
      out = out.replace(
        /(\bimport\s*\(\s*)(['"])((?:\.\.?\/|\/)[^'"\r\n]+)\2(\s*\))/g,
        (m, prefix, quote, spec, suffix) => `${prefix}${quote}${mapSpecifier(spec)}${quote}${suffix}`
      );
      return out;
    };

    const escapeInlineScript = (jsText) => String(jsText || '').replace(/<\/(script\b)/gi, '<\\/$1');
    const escapeInlineStyle = (cssText) => String(cssText || '').replace(/<\/(style\b)/gi, '<\\/$1');

    let html = String(rawHtml ?? '');

    // Build import map for all project JS/MJS files (cached by workspace fingerprint)
    const fp = typeof opts.filesFingerprint === 'string' && opts.filesFingerprint
      ? opts.filesFingerprint
      : computeFilesFingerprint(fileMap);
    let importMapScript = '';
    if (ws.staticBundleCache && ws.staticBundleCache.fp === fp) {
      importMapScript = ws.staticBundleCache.importMapScript;
    } else {
      const importMapEntries = {};
      for (const [p, content] of fileMap.entries()) {
        if (/\.(js|mjs|cjs)$/i.test(p)) {
          const rewrittenModule = rewriteModuleSpecifiers(content, p);
          importMapEntries[`@ocong/${p}`] = `data:text/javascript;charset=utf-8,${encodeURIComponent(rewrittenModule)}`;
        }
      }
      importMapScript = Object.keys(importMapEntries).length > 0
        ? `<script type="importmap">\n${JSON.stringify({ imports: importMapEntries }, null, 2).replace(/<\/(script\b)/gi, '<\\/$1')}\n` + '</' + 'script>'
        : '';
      ws.staticBundleCache = { fp, importMapScript };
    }

    // Replace relative <link rel="stylesheet" href="..."> (in any attribute order) with inline <style>
    html = html.replace(/<link\b([^>]*)>/gi, (full, attrs) => {
      if (!/\brel\s*=\s*["']stylesheet["']/i.test(attrs)) return full;
      const hrefMatch = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
      if (!hrefMatch) return full;
      const href = hrefMatch[1];
      const content = resolveFileContent(href);
      if (content !== null) {
        return `<style data-ocong-src="${escapeHtml(href)}">\n${escapeInlineStyle(content)}\n</style>`;
      }
      return full;
    });

    // Replace relative <script src="...">...</script> (allowing whitespace before </script>)
    // Preserve `defer` execution order for non-module scripts by appending them just before </body>
    const deferredScripts = [];
    html = html.replace(/<script\b([^>]*)\bsrc\s*=\s*["']([^"']+)["']([^>]*)>\s*<\/script\s*>/gi, (full, preAttrs, src, postAttrs) => {
      const found = resolveAssetFrom(entryPath, src, true);
      if (!found) return full;
      const rawAttrs = `${preAttrs || ''} ${postAttrs || ''}`.trim();
      const isModule = /\btype\s*=\s*["']module["']/i.test(rawAttrs);
      const hasDefer = /\bdefer\b/i.test(rawAttrs);
      const cleanedAttrs = rawAttrs
        .replace(/\bdefer(?:\s*=\s*["'][^"']*["'])?/gi, '')
        .replace(/\basync(?:\s*=\s*["'][^"']*["'])?/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      const scriptCode = isModule ? rewriteModuleSpecifiers(found.content, found.path) : found.content;
      const safeJs = escapeInlineScript(scriptCode);
      const tag = `<script ${cleanedAttrs} data-ocong-src="${escapeHtml(src)}">\n${safeJs}\n` + '</' + 'script>';
      if (hasDefer && !isModule) {
        deferredScripts.push(tag);
        return '';
      }
      return tag;
    });

    // Also rewrite relative module imports inside inline <script type="module">...</script>
    html = html.replace(/<script\b([^>]*\btype\s*=\s*["']module["'][^>]*)>([\s\S]*?)<\/script\s*>/gi, (full, attrs, body) => {
      if (/\bsrc\s*=/i.test(attrs) || !body.trim()) return full;
      const rewritten = escapeInlineScript(rewriteModuleSpecifiers(body, entryPath));
      return `<script${attrs}>\n${rewritten}\n` + '</' + 'script>';
    });

    if (deferredScripts.length > 0) {
      const deferredBlock = `\n${deferredScripts.join('\n')}\n`;
      if (/<\/body\s*>/i.test(html)) {
        html = html.replace(/<\/body\s*>/i, `${deferredBlock}</body>`);
      } else {
        html += deferredBlock;
      }
    }

    // Safely intercept JS location / location.href assignments (e.g. onclick="location.href='next.php'")
    const rewriteJsLocationNavigation = (code) => {
      const src = String(code || '');
      if (!/\blocation\b/.test(src)) return src;
      let out = '';
      let i = 0;
      const n = src.length;
      const skipWs = (idx) => {
        while (idx < n && (src[idx] === ' ' || src[idx] === '\t' || src[idx] === '\r' || src[idx] === '\n')) idx += 1;
        return idx;
      };
      const isIdentChar = (ch) => /[A-Za-z0-9_$]/.test(ch);
      while (i < n) {
        const ch = src[i];
        // Skip strings
        if (ch === '\'' || ch === '"' || ch === '`') {
          const quote = ch;
          let j = i + 1;
          while (j < n) {
            if (src[j] === '\\') { j += 2; continue; }
            if (src[j] === quote) { j += 1; break; }
            j += 1;
          }
          out += src.slice(i, j);
          i = j;
          continue;
        }
        // Skip comments
        if (ch === '/' && src[i + 1] === '/') {
          const end = src.indexOf('\n', i);
          const j = end >= 0 ? end + 1 : n;
          out += src.slice(i, j);
          i = j;
          continue;
        }
        if (ch === '/' && src[i + 1] === '*') {
          const end = src.indexOf('*/', i + 2);
          const j = end >= 0 ? end + 2 : n;
          out += src.slice(i, j);
          i = j;
          continue;
        }
        // Match optional (window|self|top|parent|document).location(.href)? =
        const rest = src.slice(i);
        const match = rest.match(/^(?:(?:window|self|top|parent|document)\s*\.\s*)?location(?:\s*\.\s*href)?\b/);
        if (match) {
          const prevChar = i > 0 ? src[i - 1] : '';
          let k = i - 1;
          while (k >= 0 && /\s/.test(src[k])) k -= 1;
          let prevWord = '';
          if (k >= 0 && isIdentChar(src[k])) {
            let wStart = k;
            while (wStart > 0 && isIdentChar(src[wStart - 1])) wStart -= 1;
            prevWord = src.slice(wStart, k + 1);
          }
          const badPrevChar = prevChar && (isIdentChar(prevChar) || prevChar === '.');
          const badPrevWord = /^(var|let|const|function|class)$/.test(prevWord);
          if (!badPrevChar && !badPrevWord) {
            const afterMatchIdx = skipWs(i + match[0].length);
            if (src[afterMatchIdx] === '=' && src[afterMatchIdx + 1] !== '=') {
              // Scan RHS expression up to unnested ;, newline, or }
              let rhsStart = skipWs(afterMatchIdx + 1);
              let j = rhsStart;
              let paren = 0;
              let bracket = 0;
              let brace = 0;
              while (j < n) {
                const rc = src[j];
                if (rc === '\'' || rc === '"' || rc === '`') {
                  const q = rc;
                  j += 1;
                  while (j < n) {
                    if (src[j] === '\\') { j += 2; continue; }
                    if (src[j] === q) { j += 1; break; }
                    j += 1;
                  }
                  continue;
                }
                if (rc === '(') paren += 1;
                else if (rc === ')') { if (paren === 0 && bracket === 0 && brace === 0) break; paren = Math.max(0, paren - 1); }
                else if (rc === '[') bracket += 1;
                else if (rc === ']') { if (bracket === 0 && paren === 0 && brace === 0) break; bracket = Math.max(0, bracket - 1); }
                else if (rc === '{') brace += 1;
                else if (rc === '}') { if (brace === 0 && paren === 0 && bracket === 0) break; brace = Math.max(0, brace - 1); }
                else if ((rc === ';' || rc === '\n' || rc === '\r') && paren === 0 && bracket === 0 && brace === 0) {
                  break;
                }
                j += 1;
              }
              const rhsExpr = src.slice(rhsStart, j).trim();
              if (rhsExpr) {
                out += `window.__ocongNav(${rhsExpr})`;
                i = j;
                continue;
              }
            }
          }
        }
        out += ch;
        i += 1;
      }
      return out;
    };

    // Apply JS location-assignment containment on inline scripts and inline HTML event handlers
    html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (full, attrs, body) => {
      if (/\bsrc\s*=/i.test(attrs) || !body.trim()) return full;
      if (/\btype\s*=\s*["'](?:application\/json|application\/ld\+json|importmap)["']/i.test(attrs)) return full;
      return `<script${attrs}>${rewriteJsLocationNavigation(body)}` + '</' + 'script>';
    });
    html = html.replace(/(\bon[a-z]+\s*=\s*)(["'])([\s\S]*?)\2/gi, (full, prefix, quote, handlerBody) => {
      if (!/\blocation\b/.test(handlerBody)) return full;
      return `${prefix}${quote}${rewriteJsLocationNavigation(handlerBody)}${quote}`;
    });

    // Neutralize <meta http-equiv="refresh"> tags so browser never navigates preview out of sandbox
    const metaRefreshes = [];
    html = html.replace(/<meta\b([^>]*\bhttp-equiv\s*=\s*["']?refresh["']?[^>]*)>/gi, (full, attrs) => {
      const contentMatch = attrs.match(/\bcontent\s*=\s*["']([^"']+)["']/i);
      if (contentMatch) {
        const rawContent = contentMatch[1].trim();
        const semiIdx = rawContent.indexOf(';');
        const delaySec = Math.max(0, parseFloat(semiIdx >= 0 ? rawContent.slice(0, semiIdx) : rawContent) || 0);
        const urlPartMatch = rawContent.match(/\burl\s*=\s*['"]?([^'">\s]+)['"]?/i);
        metaRefreshes.push({
          delayMs: Math.min(30000, Math.round(delaySec * 1000)),
          url: urlPartMatch ? urlPartMatch[1].trim() : ''
        });
      }
      return '';
    });

    const bridge = getBridge();
    let apiOrigin = '';
    try {
      if (bridge && typeof bridge.apiUrl === 'function' && typeof window !== 'undefined') {
        apiOrigin = new URL(bridge.apiUrl('/'), window.location.href).origin;
      }
    } catch {
      apiOrigin = '';
    }
    const phpEntryLiteral = JSON.stringify(String(entryPath || ''));
    const phpQueryLiteral = JSON.stringify(String(currentPhpQuery || ''));
    const parentOriginLiteral = JSON.stringify(typeof window !== 'undefined' && window.location ? window.location.origin : '');
    const apiOriginLiteral = JSON.stringify(apiOrigin);
    const metaRefreshLiteral = JSON.stringify(metaRefreshes).replace(/<\/(script\b)/gi, '<\\/$1');
    const consoleBridgeScript = `<script>
(function(){
  var OCONG_PHP_MODE = ${isPhpMode ? 'true' : 'false'};
  var OCONG_PHP_ENTRY = ${phpEntryLiteral};
  var OCONG_PHP_QUERY = ${phpQueryLiteral};
  var OCONG_PARENT_ORIGIN = ${parentOriginLiteral};
  var OCONG_API_ORIGIN = ${apiOriginLiteral};
  var OCONG_TARGET_ORIGIN = OCONG_PARENT_ORIGIN || '*';
  var OCONG_META_REFRESHES = ${metaRefreshLiteral};
  var send = function(level, args) {
    try {
      var text = Array.prototype.slice.call(args).map(function(x){
        if (x instanceof Error) return x.stack || x.message;
        if (typeof x === 'object' && x !== null) { try { return JSON.stringify(x); } catch(e) { return String(x); } }
        return String(x);
      }).join(' ');
      parent.postMessage({ source: 'ocong-live-preview', level: level, message: text }, OCONG_TARGET_ORIGIN);
    } catch(e) {}
  };
  ['log','info','warn','error'].forEach(function(lvl){
    var orig = console[lvl];
    console[lvl] = function(){ send(lvl, arguments); if (orig) return orig.apply(console, arguments); };
  });
  window.addEventListener('error', function(e){
    send('error', [e.message + (e.lineno ? ' (line ' + e.lineno + ')' : '')]);
  });
  window.addEventListener('unhandledrejection', function(e){
    send('error', ['UnhandledRejection: ' + (e.reason && (e.reason.message || e.reason) || 'unknown')]);
  });
  window.addEventListener('keydown', function(e){
    if (e && e.key === 'Escape' && !e.isComposing && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      try {
        parent.postMessage({ source: 'ocong-live-preview', action: 'exit-preview' }, OCONG_TARGET_ORIGIN);
      } catch (err) {}
    }
  });

  // Safe in-memory Storage polyfill when sandbox="allow-scripts" blocks localStorage/sessionStorage
  var makeMemoryStorage = function() {
    var store = Object.create(null);
    return {
      getItem: function(k) { var key = String(k); return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null; },
      setItem: function(k, v) { store[String(k)] = String(v); },
      removeItem: function(k) { delete store[String(k)]; },
      clear: function() { store = Object.create(null); },
      key: function(i) { var keys = Object.keys(store); return i >= 0 && i < keys.length ? keys[i] : null; },
      get length() { return Object.keys(store).length; }
    };
  };
  ['localStorage', 'sessionStorage'].forEach(function(prop){
    try {
      var s = window[prop];
      s.setItem('__ocong_test__', '1');
      s.removeItem('__ocong_test__');
    } catch (e) {
      try {
        var mem = makeMemoryStorage();
        Object.defineProperty(window, prop, { configurable: true, enumerable: true, get: function(){ return mem; } });
      } catch (e2) {}
    }
  });
  try {
    var _c = document.cookie;
  } catch (e) {
    try {
      var _cookieJar = '';
      Object.defineProperty(document, 'cookie', {
        configurable: true,
        get: function(){ return _cookieJar; },
        set: function(v){ _cookieJar = String(v || ''); }
      });
    } catch (e2) {}
  }

  // Non-blocking alert/confirm/prompt shims inside sandboxed iframe
  var showBanner = function(msg) {
    try {
      var mount = document.body || document.documentElement;
      if (!mount) return;
      var box = document.createElement('div');
      box.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;max-width:320px;background:#1e293b;color:#f8fafc;border:1px solid #38bdf8;border-radius:8px;padding:10px 14px;font:13px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,0.35);display:flex;gap:10px;align-items:flex-start;';
      var span = document.createElement('span');
      span.textContent = String(msg === undefined ? '' : msg);
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'OK';
      btn.style.cssText = 'background:#0284c7;color:#fff;border:none;border-radius:4px;padding:2px 8px;cursor:pointer;font-size:12px;';
      btn.onclick = function(){ box.remove(); };
      box.appendChild(span);
      box.appendChild(btn);
      mount.appendChild(box);
      setTimeout(function(){ if (box.parentNode) box.remove(); }, 5000);
    } catch(e) {}
  };
  window.alert = function(msg) {
    send('info', ['[alert] ' + String(msg === undefined ? '' : msg)]);
    showBanner(msg);
  };
  window.confirm = function(msg) {
    send('info', ['[confirm -> true] ' + String(msg === undefined ? '' : msg)]);
    return true;
  };
  window.prompt = function(msg, defVal) {
    var val = defVal === undefined ? '' : String(defVal);
    send('info', ['[prompt -> "' + val + '"] ' + String(msg === undefined ? '' : msg)]);
    return val;
  };

  var stripParentOrigin = function(rawUrl) {
    var val = String(rawUrl || '').trim();
    if (!val) return '';
    var prefixes = [OCONG_PARENT_ORIGIN, OCONG_API_ORIGIN].filter(Boolean);
    for (var i = 0; i < prefixes.length; i++) {
      var prefix = prefixes[i];
      if (val.indexOf(prefix) === 0) {
        var rest = val.slice(prefix.length);
        if (!rest || rest.charAt(0) === '/' || rest.charAt(0) === '?' || rest.charAt(0) === '#') {
          val = rest || '/';
          break;
        }
      }
    }
    val = val.replace(/^\\/api\\/preview\\/frame\\/[^/?#]+(?:\\/)?/, '');
    if (val === '/api/preview/frame' || val === '/api/preview/frame/') return '';
    return val;
  };

  var isExternalUrl = function(val) {
    return /^(https?:)?\\/\\/|^mailto:|^tel:|^data:|^blob:/i.test(String(val || '').trim());
  };

  var triggerContainedNav = function(rawUrl) {
    var norm = stripParentOrigin(rawUrl);
    if (!norm || norm === './' || norm === '.') {
      if (OCONG_PHP_MODE) {
        parent.postMessage({ source: 'ocong-live-preview', action: 'php-request', method: 'GET', target: OCONG_PHP_ENTRY, query: '', postBody: '' }, OCONG_TARGET_ORIGIN);
      } else {
        parent.postMessage({ source: 'ocong-live-preview', action: 'navigate', target: OCONG_PHP_ENTRY }, OCONG_TARGET_ORIGIN);
      }
      return;
    }
    if (norm.charAt(0) === '#') {
      var hashId = norm.slice(1);
      if (hashId) {
        var el = document.getElementById(hashId);
        if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth' });
      }
      return;
    }
    if (/^javascript:/i.test(norm)) return;
    if (isExternalUrl(norm)) {
      send('info', ['[Preview] Navigasi eksternal ke "' + norm + '" dicegah agar preview tetap terisolasi.']);
      return;
    }
    var clean = norm.split('#')[0];
    var qIdx = clean.indexOf('?');
    var targetPart = (qIdx >= 0 ? clean.slice(0, qIdx) : clean).trim();
    var queryPart = qIdx >= 0 ? clean.slice(qIdx + 1) : '';
    if (OCONG_PHP_MODE && (!targetPart || norm.charAt(0) === '?' || /\\.php(?:[?#]|$)/i.test(clean))) {
      parent.postMessage({
        source: 'ocong-live-preview',
        action: 'php-request',
        method: 'GET',
        target: targetPart || OCONG_PHP_ENTRY,
        query: queryPart,
        postBody: ''
      }, OCONG_TARGET_ORIGIN);
      return;
    }
    parent.postMessage({
      source: 'ocong-live-preview',
      action: 'navigate',
      target: targetPart || norm,
      query: queryPart
    }, OCONG_TARGET_ORIGIN);
  };

  var handleContainedForm = function(form, submitter) {
    if (!form) return;
    var rawAttrAction = (submitter && submitter.getAttribute && submitter.getAttribute('formaction'))
      || (form.getAttribute && form.getAttribute('action'))
      || '';
    var hadExplicitAction = Boolean(rawAttrAction && String(rawAttrAction).trim());
    var action = stripParentOrigin(rawAttrAction);
    if (isExternalUrl(action)) {
      send('info', ['[Preview] Submit form ke URL eksternal "' + action + '" dicegah agar preview tetap aman.']);
      return;
    }
    if (OCONG_PHP_MODE) {
      var rawMethod = (submitter && submitter.getAttribute && submitter.getAttribute('formmethod'))
        || (form.getAttribute && form.getAttribute('method'))
        || 'GET';
      var method = String(rawMethod).toUpperCase() === 'POST' ? 'POST' : 'GET';
      var rawAction = action.split('#')[0];
      var qIdx = rawAction.indexOf('?');
      var actionPath = (qIdx >= 0 ? rawAction.slice(0, qIdx) : rawAction).trim();
      var actionQuery = qIdx >= 0 ? rawAction.slice(qIdx + 1) : '';
      var params = new URLSearchParams();
      try {
        var fd = new FormData(form);
        fd.forEach(function(val, key){
          if (typeof val === 'string') params.append(key, val);
          else if (val && val.name) params.append(key, val.name);
        });
        if (submitter && submitter.name) {
          params.append(submitter.name, submitter.value !== undefined ? String(submitter.value) : '');
        }
      } catch(err) {}
      var formEncoded = params.toString();
      var queryStr = actionQuery;
      var postBodyStr = '';
      if (method === 'POST') {
        if (!hadExplicitAction && OCONG_PHP_QUERY) {
          queryStr = OCONG_PHP_QUERY;
        }
        postBodyStr = formEncoded;
      } else {
        queryStr = [actionQuery, formEncoded].filter(Boolean).join('&');
      }
      parent.postMessage({
        source: 'ocong-live-preview',
        action: 'php-request',
        method: method,
        target: actionPath || OCONG_PHP_ENTRY,
        query: queryStr,
        postBody: postBodyStr
      }, OCONG_TARGET_ORIGIN);
      return;
    }
    send('info', ['Form submit dicegah otomatis agar Live Preview tetap aktif.']);
  };

  var lastSubmitter = null;
  var lastSubmitterTimer = 0;
  document.addEventListener('click', function(e){
    var subBtn = e.target && e.target.closest
      ? e.target.closest('button[type="submit"], button:not([type]), input[type="submit"], input[type="image"]')
      : null;
    if (subBtn && !subBtn.disabled) {
      lastSubmitter = subBtn;
      clearTimeout(lastSubmitterTimer);
      lastSubmitterTimer = setTimeout(function(){ lastSubmitter = null; }, 50);
    } else {
      lastSubmitter = null;
    }
  }, true);

  // Intercept declarative form submits
  document.addEventListener('submit', function(e){
    if (e.defaultPrevented) return;
    e.preventDefault();
    var form = e.target;
    var submitter = e.submitter || lastSubmitter;
    lastSubmitter = null;
    clearTimeout(lastSubmitterTimer);
    handleContainedForm(form, submitter);
  });

  // Intercept programmatic form.submit() & form.requestSubmit() so sandboxed preview never navigates away
  try {
    if (typeof HTMLFormElement !== 'undefined' && HTMLFormElement.prototype) {
      HTMLFormElement.prototype.submit = function() {
        handleContainedForm(this, null);
      };
      HTMLFormElement.prototype.requestSubmit = function(submitter) {
        var ev = new Event('submit', { bubbles: true, cancelable: true });
        if (submitter) {
          try { Object.defineProperty(ev, 'submitter', { value: submitter }); } catch(err) {}
        }
        var notCanceled = this.dispatchEvent(ev);
        if (notCanceled && !ev.defaultPrevented) {
          handleContainedForm(this, submitter || null);
        }
      };
    }
  } catch (e) {}

  window.__ocongNav = triggerContainedNav;

  // Intercept Location.prototype.assign / replace and window.open inside preview
  try {
    if (typeof Location !== 'undefined' && Location.prototype) {
      Location.prototype.assign = function(url) { triggerContainedNav(url); };
      Location.prototype.replace = function(url) { triggerContainedNav(url); };
    }
  } catch (e) {}
  window.open = function(url) {
    if (url) triggerContainedNav(url);
    return null;
  };

  // Intercept anchor clicks (including target="_top", "_parent", "_blank", external URLs, and relative PHP/HTML links)
  document.addEventListener('click', function(e){
    if (e.defaultPrevented) return;
    var link = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!link) return;
    var rawHref = link.getAttribute('href') || '';
    if (!rawHref || /^javascript:/i.test(rawHref)) return;
    if (link.hasAttribute('target')) link.removeAttribute('target');
    e.preventDefault();
    triggerContainedNav(rawHref);
  });

  // Replay parsed <meta http-equiv="refresh"> cleanly inside preview runtime
  if (Array.isArray(OCONG_META_REFRESHES) && OCONG_META_REFRESHES.length > 0) {
    OCONG_META_REFRESHES.forEach(function(item){
      setTimeout(function(){
        triggerContainedNav(item && item.url ? item.url : '');
      }, (item && item.delayMs) || 0);
    });
  }
})();
` + '</' + 'script>';

    const injectedHead = [importMapScript, consoleBridgeScript].filter(Boolean).join('\n');
    if (/<head[^>]*>/i.test(html)) {
      html = html.replace(/<head[^>]*>/i, (m) => `${m}\n${injectedHead}`);
    } else if (/<html[^>]*>/i.test(html)) {
      html = html.replace(/<html[^>]*>/i, (m) => `${m}\n<head>${injectedHead}</head>`);
    } else {
      html = `<!DOCTYPE html><html><head>${injectedHead}</head><body>\n${html}\n</body></html>`;
    }
    return html;
  }

  function buildIsolatedPreviewSrcdoc() {
    const fileMap = getWorkspaceFileMap();

    let entryPath = ws.previewEntry || ws.activeProject?.entry_file || '';
    if (!entryPath || !fileMap.has(entryPath)) {
      const firstHtml = ws.files.find((f) => /\.html?$/i.test(f.path));
      entryPath = firstHtml ? firstHtml.path : (ws.files[0]?.path || 'index.html');
    }

    const resolveAssetFrom = (fromPath, relHref, tryJsExt = false) => {
      const clean = String(relHref || '').split('?')[0].split('#')[0].trim();
      if (!clean || /^(https?:)?\/\/|^data:|^blob:|^mailto:|^tel:|^#/i.test(clean)) return null;

      const tryPath = (candidate) => {
        if (!candidate) return null;
        if (fileMap.has(candidate)) return { path: candidate, content: fileMap.get(candidate) };
        if (tryJsExt) {
          for (const suffix of ['.js', '.mjs', '.cjs', '/index.js', '/index.mjs']) {
            const withExt = candidate + suffix;
            if (fileMap.has(withExt)) return { path: withExt, content: fileMap.get(withExt) };
          }
        }
        return null;
      };

      const target = resolveRelativePath(fromPath, clean);
      const exact = tryPath(target);
      if (exact) return exact;

      const bare = clean.replace(/^\.\//, '').replace(/^\//, '');
      const directBare = tryPath(bare);
      if (directBare) return directBare;

      for (const [p, content] of fileMap.entries()) {
        if (
          p === bare ||
          p.endsWith(`/${bare}`) ||
          bare.endsWith(`/${p}`) ||
          p.split('/').pop() === bare.split('/').pop()
        ) {
          return { path: p, content };
        }
      }
      return null;
    };

    const rewriteModuleSpecifiers = (code, fromPath) => {
      const mapSpecifier = (spec) => {
        const resolved = resolveAssetFrom(fromPath, spec, true);
        return resolved ? `@ocong/${resolved.path}` : spec;
      };
      let out = String(code || '');
      out = out.replace(
        /((?:\bimport|\bexport)\b[\w\s{},*$]*?\bfrom\s*)(['"])((?:\.\.?\/|\/)[^'"\r\n]+)\2/g,
        (m, prefix, quote, spec) => `${prefix}${quote}${mapSpecifier(spec)}${quote}`
      );
      out = out.replace(
        /(\bimport\s*)(['"])((?:\.\.?\/|\/)[^'"\r\n]+)\2/g,
        (m, prefix, quote, spec) => `${prefix}${quote}${mapSpecifier(spec)}${quote}`
      );
      out = out.replace(
        /(\bimport\s*\(\s*)(['"])((?:\.\.?\/|\/)[^'"\r\n]+)\2(\s*\))/g,
        (m, prefix, quote, spec, suffix) => `${prefix}${quote}${mapSpecifier(spec)}${quote}${suffix}`
      );
      return out;
    };

    const escapeInlineScript = (jsText) => String(jsText || '').replace(/<\/(script\b)/gi, '<\\/$1');
    const escapeInlineStyle = (cssText) => String(cssText || '').replace(/<\/(style\b)/gi, '<\\/$1');

    let html = fileMap.get(entryPath);
    if (html === undefined) {
      html = `<!DOCTYPE html><html><body style="font-family:system-ui,sans-serif;padding:24px;background:#0f172a;color:#e2e8f0;">
        <h3>Live Preview</h3>
        <p>Belum ada file yang dipilih atau project masih kosong.</p>
      </body></html>`;
    }

    // If entry file is not HTML, build an appropriate preview container
    if (!/\.html?$/i.test(entryPath)) {
      const isRunnableJs = /\.(js|mjs|cjs)$/i.test(entryPath);
      const isCss = /\.(css|scss)$/i.test(entryPath);
      const isSvg = /\.svg$/i.test(entryPath);
      const isJson = /\.json$/i.test(entryPath);
      const isMd = /\.(md|markdown)$/i.test(entryPath);
      const langLabel = detectLangLabel(entryPath);
      const rawSource = String(html || '');

      if (isRunnableJs) {
        const isEsm = /\.mjs$/i.test(entryPath) || /(?:^|\n)\s*(?:import\s+[\s\S]*?from|import\s+['"]|export\s+(?:default|const|let|var|function|class|\{|\*))/m.test(rawSource);
        const preparedJs = isEsm ? rewriteModuleSpecifiers(rawSource, entryPath) : rawSource;
        const safeInlineJs = escapeInlineScript(preparedJs);
        html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Preview - ${escapeHtml(entryPath)}</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; padding: 20px; margin: 0; line-height: 1.5; }
    .ocong-pv-head { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; }
    .ocong-pv-badge { font-size: 11px; padding: 2px 8px; border-radius: 6px; background: #1d4ed8; color: #fff; font-weight: 600; }
    .ocong-pv-panel { background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 12px 14px; margin-bottom: 14px; }
    .ocong-pv-label { font-size: 12px; color: #94a3b8; margin-bottom: 8px; font-weight: 600; }
    #ocong-js-live-log { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; white-space: pre-wrap; word-break: break-word; }
    .ocong-log-line { padding: 3px 0; border-bottom: 1px solid rgba(51,65,85,0.45); }
    .ocong-log-line.error { color: #fca5a5; }
    .ocong-log-line.warn { color: #fde047; }
    pre { margin: 0; overflow-x: auto; font-size: 12.5px; color: #cbd5e1; }
  </style>
</head>
<body>
  <div class="ocong-pv-head">
    <h3 style="margin:0;">Live JS Runner: ${escapeHtml(entryPath)}</h3>
    <span class="ocong-pv-badge">${isEsm ? 'ES Module' : 'Script'}</span>
  </div>
  <div class="ocong-pv-panel">
    <div class="ocong-pv-label">Output Eksekusi &amp; Console</div>
    <div id="ocong-js-live-log"><span style="color:#64748b;">Menunggu output console...</span></div>
  </div>
  <div id="app"></div>
  <div class="ocong-pv-panel">
    <div class="ocong-pv-label">Source Code</div>
    <pre><code>${escapeHtml(rawSource)}</code></pre>
  </div>
  <script>
  (function(){
    var logBox = document.getElementById('ocong-js-live-log');
    var cleared = false;
    var addLine = function(lvl, args) {
      if (!logBox) return;
      if (!cleared) { logBox.innerHTML = ''; cleared = true; }
      var line = document.createElement('div');
      line.className = 'ocong-log-line ' + lvl;
      var msg = Array.prototype.slice.call(args).map(function(x){
        if (x instanceof Error) return x.stack || x.message;
        if (typeof x === 'object' && x !== null) { try { return JSON.stringify(x, null, 2); } catch(e) { return String(x); } }
        return String(x);
      }).join(' ');
      line.textContent = '[' + lvl.toUpperCase() + '] ' + msg;
      logBox.appendChild(line);
    };
    ['log','info','warn','error'].forEach(function(lvl){
      var prev = console[lvl];
      console[lvl] = function(){ addLine(lvl, arguments); if (prev) return prev.apply(console, arguments); };
    });
    window.addEventListener('error', function(e){ addLine('error', [e.message || 'Runtime error']); });
    window.addEventListener('unhandledrejection', function(e){ addLine('error', ['UnhandledRejection: ' + (e.reason && (e.reason.message || e.reason) || 'unknown')]); });
  })();
  ` + '</' + 'script>' + `
  <script${isEsm ? ' type="module"' : ''}>\n${safeInlineJs}\n` + '</' + 'script>' + `
</body>
</html>`;
      } else if (isCss) {
        html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Preview - ${escapeHtml(entryPath)}</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; padding: 24px; margin: 0; }
    .ocong-css-demo { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 16px; margin-bottom: 16px; }
    pre { background: #1e293b; padding: 16px; border-radius: 8px; overflow-x: auto; border: 1px solid #334155; }
    ${escapeInlineStyle(rawSource)}
  </style>
</head>
<body>
  <h2>CSS Preview: ${escapeHtml(entryPath)}</h2>
  <div class="ocong-css-demo card container box">
    <p>Stylesheet dimuat. Contoh elemen: <button type="button" class="btn button primary">Tombol Demo</button></p>
  </div>
  <pre><code>${escapeHtml(rawSource)}</code></pre>
</body>
</html>`;
      } else if (isSvg) {
        html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Preview - ${escapeHtml(entryPath)}</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; padding: 24px; margin: 0; }
    .svg-stage { background: #ffffff; border-radius: 10px; padding: 24px; display: flex; align-items: center; justify-content: center; min-height: 180px; margin-bottom: 16px; }
    pre { background: #1e293b; padding: 16px; border-radius: 8px; overflow-x: auto; border: 1px solid #334155; }
  </style>
</head>
<body>
  <h2>SVG Preview: ${escapeHtml(entryPath)}</h2>
  <div class="svg-stage">${rawSource.replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')}</div>
  <pre><code>${escapeHtml(rawSource)}</code></pre>
</body>
</html>`;
      } else if (isJson) {
        let jsonStatus = '<span style="color:#4ade80;">JSON Valid</span>';
        let formattedJson = rawSource;
        try {
          const parsed = JSON.parse(rawSource);
          formattedJson = JSON.stringify(parsed, null, 2);
        } catch (err) {
          jsonStatus = `<span style="color:#f87171;">JSON Tidak Valid: ${escapeHtml(err.message)}</span>`;
        }
        html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>Preview - ${escapeHtml(entryPath)}</title>
<style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#f8fafc;padding:24px;margin:0;}pre{background:#1e293b;padding:16px;border-radius:8px;overflow-x:auto;border:1px solid #334155;}</style>
</head>
<body>
  <h2>JSON Inspector: ${escapeHtml(entryPath)}</h2>
  <p>${jsonStatus}</p>
  <pre><code>${escapeHtml(formattedJson)}</code></pre>
</body></html>`;
      } else if (isMd) {
        let renderedMd = escapeHtml(rawSource)
          .replace(/^###\s+(.+)$/gm, '<h3>$1</h3>')
          .replace(/^##\s+(.+)$/gm, '<h2>$1</h2>')
          .replace(/^#\s+(.+)$/gm, '<h1>$1</h1>')
          .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
          .replace(/`([^`]+)`/g, '<code style="background:#1e293b;padding:2px 5px;border-radius:4px;">$1</code>')
          .replace(/\n/g, '<br>');
        html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Preview - ${escapeHtml(entryPath)}</title>
<style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#f8fafc;padding:24px;margin:0;line-height:1.65;}h1,h2,h3{color:#e2e8f0;}</style>
</head><body><div>${renderedMd}</div></body></html>`;
      } else {
        const isTypedJsVariant = /\.(ts|mts|cts|tsx|jsx)$/i.test(entryPath);
        const infoNote = isTypedJsVariant
          ? 'File TypeScript/JSX membutuhkan proses kompilasi/transpile (tidak dijalankan langsung sebagai raw script browser agar tidak SyntaxError). Pilih index.html atau file .js hasil build jika tersedia.'
          : `File berbahasa ${escapeHtml(langLabel)} ditampilkan dalam mode inspeksi kode (sandbox browser hanya mengeksekusi HTML, CSS, dan JavaScript).`;
        html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Preview - ${escapeHtml(entryPath)}</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; padding: 24px; margin: 0; }
    .notice { background: #1e293b; border-left: 4px solid #38bdf8; padding: 12px 14px; border-radius: 6px; margin-bottom: 16px; color: #cbd5e1; font-size: 13.5px; }
    pre { background: #1e293b; padding: 16px; border-radius: 8px; overflow-x: auto; border: 1px solid #334155; }
  </style>
</head>
<body>
  <h2>Code Preview: ${escapeHtml(entryPath)} <small style="color:#94a3b8;font-size:13px;">(${escapeHtml(langLabel)})</small></h2>
  <div class="notice">${infoNote}</div>
  <pre><code>${escapeHtml(rawSource)}</code></pre>
</body>
</html>`;
      }
    }

    return processPreviewHtmlDocument(html, entryPath, fileMap, { isPhpMode: false });
  }

  function renderPreviewDomNotice(title, msg, isError = false) {
    const wrap = $('ws-preview-frame-wrap');
    if (!wrap) return;
    const notice = document.createElement('div');
    notice.className = `ws-preview-notice${isError ? ' is-error' : ''}`;
    const box = document.createElement('div');
    box.className = 'ws-preview-notice-box';
    const h3 = document.createElement('h3');
    h3.className = 'ws-preview-notice-title';
    h3.textContent = String(title || '');
    const p = document.createElement('p');
    p.className = 'ws-preview-notice-msg';
    p.textContent = String(msg || '');
    box.appendChild(h3);
    box.appendChild(p);
    notice.appendChild(box);
    wrap.innerHTML = '';
    wrap.appendChild(notice);
  }

  function mountIframeFrameUrl(frameSrc, seq = ws.frameMountSeq) {
    if (seq !== ws.frameMountSeq) return;
    const wrap = $('ws-preview-frame-wrap');
    if (!wrap) return;
    const existingIframe = $('live-preview-iframe');
    if (existingIframe && existingIframe.parentNode === wrap) {
      if (existingIframe.getAttribute('sandbox') !== 'allow-scripts allow-forms') {
        existingIframe.setAttribute('sandbox', 'allow-scripts allow-forms');
      }
      existingIframe.src = frameSrc;
      return;
    }
    const freshIframe = document.createElement('iframe');
    freshIframe.id = 'live-preview-iframe';
    freshIframe.setAttribute('sandbox', 'allow-scripts allow-forms');
    freshIframe.setAttribute('title', 'Live Code Preview');
    freshIframe.src = frameSrc;
    wrap.innerHTML = '';
    wrap.appendChild(freshIframe);
  }

  async function mountIframeHtml(htmlDoc, entryPath = '') {
    const seq = ++ws.frameMountSeq;
    if (ws.previewRaf) {
      cancelAnimationFrame(ws.previewRaf);
      ws.previewRaf = 0;
    }

    const wrap = $('ws-preview-frame-wrap');
    if (!wrap) return;

    // Local projects render strictly on-device via sandboxed srcdoc so files are never uploaded to Cloud.
    if (isLocalProjectActive()) {
      const existingIframe = $('live-preview-iframe');
      if (existingIframe && existingIframe.parentNode === wrap) {
        existingIframe.removeAttribute('src');
        if (existingIframe.getAttribute('sandbox') !== 'allow-scripts allow-forms') {
          existingIframe.setAttribute('sandbox', 'allow-scripts allow-forms');
        }
        existingIframe.srcdoc = String(htmlDoc ?? '');
        return;
      }
      const freshIframe = document.createElement('iframe');
      freshIframe.id = 'live-preview-iframe';
      freshIframe.setAttribute('sandbox', 'allow-scripts allow-forms');
      freshIframe.setAttribute('title', 'Live Code Preview (Lokal)');
      freshIframe.srcdoc = String(htmlDoc ?? '');
      wrap.innerHTML = '';
      wrap.appendChild(freshIframe);
      return;
    }

    const bridge = getBridge();
    const token = bridge?.getToken?.();
    const isAuthed = Boolean(bridge?.isAuthenticated?.() || token);
    if (!bridge || !ws.activeProject?.id || !isAuthed) {
      renderPreviewDomNotice(
        'Login Diperlukan untuk Live Preview',
        'Masuk ke akun Pro/Admin dan pilih project aktif untuk merender preview terisolasi melalui CSP frame endpoint.',
        false
      );
      return;
    }

    try {
      const previewInit = window.OcongHybrid?.buildAuthFetchOptions
        ? window.OcongHybrid.buildAuthFetchOptions({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
          }, token)
        : {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`
            }
          };
      const res = await fetch(bridge.apiUrl(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/preview-frame`), {
        ...previewInit,
        body: JSON.stringify({
          html: String(htmlDoc ?? ''),
          entryPath: String(entryPath || ws.previewEntry || '')
        })
      });

      if (seq !== ws.frameMountSeq) return;

      if (res.status === 401) {
        appendPreviewConsole('error', 'Sesi login berakhir saat menyiapkan dokumen preview.');
        renderPreviewDomNotice(
          'Sesi Login Diperlukan',
          'Sesi autentikasi Anda berakhir. Silakan login ulang pada tab utama untuk melanjutkan Live Preview.',
          true
        );
        bridge.apiFetch?.('/api/me').catch(() => {});
        return;
      }

      const data = await res.json().catch(() => null);
      if (seq !== ws.frameMountSeq) return;

      if (!res.ok || !data?.frameUrl) {
        const errMsg = data?.error || `Gagal menyiapkan dokumen preview (HTTP ${res.status}).`;
        appendPreviewConsole('error', errMsg);
        renderPreviewDomNotice('Gagal Memuat Preview', errMsg, true);
        return;
      }

      const frameSrc = bridge.apiUrl(data.frameUrl);
      mountIframeFrameUrl(frameSrc, seq);
    } catch (err) {
      if (seq !== ws.frameMountSeq) return;
      const errMsg = err?.message || 'Gagal menghubungi server frame preview.';
      appendPreviewConsole('error', errMsg);
      renderPreviewDomNotice('Gagal Memuat Preview', errMsg, true);
    }
  }

  function isPreviewPaneVisible() {
    const wsShell = $('workspace-shell');
    if (!wsShell || wsShell.classList.contains('hidden')) return false;
    if (ws.layout === 'preview') return true;
    const wbPreview = $('ws-wb-preview');
    if (!wbPreview || wbPreview.classList.contains('hidden')) return false;
    const isMobile = typeof window !== 'undefined' && window.innerWidth <= 1080;
    if (isMobile) {
      const body = $('ws-body');
      return body?.getAttribute('data-active-pane') === 'workbench';
    }
    return ws.layout === 'split';
  }

  async function renderPhpLivePreview(entryPath, reqOpts = {}) {
    const bridge = getBridge();
    if (!bridge || !ws.activeProject) return;

    const seq = ++ws.phpRenderSeq;
    const method = String(reqOpts.method || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
    const queryInput = $('ws-php-query');
    const query = reqOpts.query !== undefined ? String(reqOpts.query) : String(queryInput?.value || ws.phpQuery || '');
    ws.phpQuery = query;
    if (queryInput && reqOpts.query !== undefined && queryInput.value !== query) {
      queryInput.value = query;
    }
    const postBody = method === 'POST' ? String(reqOpts.postBody || '') : '';

    const consoleHost = $('ws-preview-console');
    if (consoleHost) consoleHost.innerHTML = '';

    const existingIframe = $('live-preview-iframe');
    if (!existingIframe || !existingIframe.getAttribute('src')) {
      renderPreviewDomNotice('Menjalankan PHP Runtime', `Menjalankan PHP (${entryPath}) di runtime server-side...`, false);
    }

    const fileMap = getWorkspaceFileMap();
    const fp = computeFilesFingerprint(fileMap);
    const sendFullFiles = Boolean(ws.dirtyNonTabFiles);
    const dirtyFilesPayload = ws.openTabs
      .filter((t) => t.dirty)
      .map((t) => ({ path: t.path, content: t.draftContent }));
    const token = bridge.getToken?.();

    let apiOrigin = '';
    try {
      if (typeof bridge.apiUrl === 'function' && typeof window !== 'undefined') {
        apiOrigin = new URL(bridge.apiUrl('/'), window.location.href).origin;
      }
    } catch {
      apiOrigin = '';
    }
    const parentOrigin = typeof window !== 'undefined' && window.location ? window.location.origin : '';

    const reqPayload = {
      entryPath,
      method,
      query,
      postBody,
      cookies: ws.phpCookies || {},
      sessionStore: ws.phpSessionStore || {},
      includeFrame: false,
      parentOrigin,
      apiOrigin,
      filesFingerprint: fp
    };
    if (sendFullFiles) {
      reqPayload.files = Array.from(fileMap.entries()).map(([path, content]) => ({ path, content }));
    } else {
      reqPayload.dirtyFiles = dirtyFilesPayload;
    }

    const mountPhpErrorNotice = (title, msg) => {
      renderPreviewDomNotice(title, msg, true);
    };

    try {
      const phpInit = window.OcongHybrid?.buildAuthFetchOptions
        ? window.OcongHybrid.buildAuthFetchOptions({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
          }, token)
        : {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { Authorization: `Bearer ${token}` } : {})
            }
          };
      const res = await fetch(bridge.apiUrl(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/php-preview`), {
        ...phpInit,
        body: JSON.stringify(reqPayload)
      });

      if (seq !== ws.phpRenderSeq) return;

      if (res.status === 401) {
        appendPreviewConsole('error', 'Sesi login utama berakhir. Silakan login kembali di jendela utama.');
        mountPhpErrorNotice('Sesi Login Diperlukan', 'Sesi autentikasi Anda berakhir. Silakan login ulang pada tab utama untuk melanjutkan PHP Live Preview.');
        bridge.apiFetch?.('/api/me').catch(() => {});
        return;
      }

      const contentType = (res.headers.get('Content-Type') || '').toLowerCase();
      const data = contentType.includes('application/json')
        ? await res.json().catch(() => null)
        : null;

      if (seq !== ws.phpRenderSeq) return;

      if (!data || typeof data !== 'object') {
        const msg = `Respons server PHP Runner tidak valid (HTTP ${res.status}).`;
        appendPreviewConsole('error', msg);
        mountPhpErrorNotice('PHP Runtime Production Error', msg);
        return;
      }

      if (data.cookies && typeof data.cookies === 'object' && !Array.isArray(data.cookies)) {
        ws.phpCookies = data.cookies;
      }
      if (data.sessionStore && typeof data.sessionStore === 'object' && !Array.isArray(data.sessionStore)) {
        ws.phpSessionStore = data.sessionStore;
      }

      if (Array.isArray(data.redirectTrail) && data.redirectTrail.length > 1) {
        appendPreviewConsole('info', `[PHP Redirect] ${data.redirectTrail.join(' -> ')}`);
      }
      if (data.redirectedTo && data.redirectedTo !== entryPath) {
        ws.previewEntry = data.redirectedTo;
        const sel = $('ws-preview-entry');
        if (sel) sel.value = data.redirectedTo;
        if (typeof data.query === 'string') {
          ws.phpQuery = data.query;
          if (queryInput) queryInput.value = data.query;
        }
      } else if (typeof data.query === 'string' && data.query !== ws.phpQuery) {
        ws.phpQuery = data.query;
        if (queryInput) queryInput.value = data.query;
      }

      const errorLines = Array.isArray(data?.errors) ? data.errors.filter(Boolean) : [];
      if (!res.ok && data?.error && !errorLines.includes(data.error)) {
        errorLines.unshift(data.error);
      }

      errorLines.forEach((line) => appendPreviewConsole('error', line));

      if (
        res.status === 501 ||
        res.status === 502 ||
        res.status === 503 ||
        data?.runtime === 'cloudflare-worker-no-php' ||
        data?.runtime === 'cloudflare-worker-php-runner-unavailable' ||
        data?.runtime === 'cloudflare-worker-php-runner-error' ||
        data?.runtime === 'php-runner-unconfigured' ||
        data?.runtime === 'php-runner-unauthorized'
      ) {
        const msg = data?.error || 'PHP runtime production belum tersedia.';
        mountPhpErrorNotice('PHP Runtime Production Tidak Tersedia', msg);
        return;
      }

      if (data.location) {
        const locTarget = String(data.location);
        if (fileMap.has(locTarget) && /\.html?$/i.test(locTarget)) {
          ws.previewEntry = locTarget;
          const sel = $('ws-preview-entry');
          if (sel) sel.value = locTarget;
          renderLivePreviewNow();
          return;
        }
        appendPreviewConsole('info', `Redirect PHP ke "${locTarget}" ditahan oleh sandbox preview.`);
      }

      const renderedBody = typeof data?.html === 'string' ? data.html : '';
      if (!renderedBody && errorLines.length > 0) {
        mountPhpErrorNotice(`PHP Runtime Error (${ws.previewEntry || entryPath})`, errorLines.join('\n'));
        return;
      }

      ws.filesFingerprint = fp;
      ws.dirtyNonTabFiles = false;
      ws.previewStale = false;

      if (typeof data.frameUrl === 'string' && data.frameUrl) {
        const mountSeq = ++ws.frameMountSeq;
        if (ws.previewRaf) {
          cancelAnimationFrame(ws.previewRaf);
          ws.previewRaf = 0;
        }
        mountIframeFrameUrl(bridge.apiUrl(data.frameUrl), mountSeq);
        return;
      }

      const activePhpEntry = ws.previewEntry || entryPath;
      const processed = processPreviewHtmlDocument(renderedBody, activePhpEntry, fileMap, {
        isPhpMode: true,
        query: ws.phpQuery,
        filesFingerprint: fp
      });
      await mountIframeHtml(processed, activePhpEntry);
    } catch (err) {
      if (seq !== ws.phpRenderSeq) return;
      const msg = err?.message || 'Gagal menghubungi PHP runtime server.';
      appendPreviewConsole('error', msg);
      mountPhpErrorNotice('Gagal Menjalankan PHP', msg);
    }
  }

  function renderLivePreviewNow() {
    const wrap = $('ws-preview-frame-wrap');
    if (!wrap) return;

    const entryPath = ws.previewEntry || ws.activeProject?.entry_file || '';
    const isPhpEntry = /\.php$/i.test(entryPath);
    $('ws-php-query-wrap')?.classList.toggle('hidden', !isPhpEntry);

    if (!ws.activeProject) {
      renderPreviewDomNotice(
        'Belum Ada Project Aktif',
        'Pilih atau buat project di Workspace untuk menjalankan Live Preview.',
        false
      );
      return;
    }

    if (isPhpEntry) {
      renderPhpLivePreview(entryPath);
      return;
    }

    ws.previewStale = false;
    const consoleHost = $('ws-preview-console');
    if (consoleHost) consoleHost.innerHTML = '';
    const nextHtml = buildIsolatedPreviewSrcdoc();
    mountIframeHtml(nextHtml, entryPath);
  }

  function scheduleLivePreviewRender(immediate = false) {
    clearTimeout(ws.previewTimer);
    if (immediate) {
      renderLivePreviewNow();
      return;
    }
    const entryPath = ws.previewEntry || ws.activeProject?.entry_file || '';
    const isPhpEntry = /\.php$/i.test(entryPath);
    if (isPhpEntry && !isPreviewPaneVisible()) {
      return;
    }
    ws.previewTimer = setTimeout(renderLivePreviewNow, isPhpEntry ? 550 : 380);
  }

  function setPreviewViewport(vp) {
    ws.previewViewport = vp;
    const stage = document.querySelector('.ws-preview-stage');
    if (stage) stage.setAttribute('data-viewport', vp);
    document.querySelectorAll('.ws-vp-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.vp === vp);
    });
  }

  // ---------------------------------------------------------------------------
  // Agentic Coding 10-Step Workflow (Pro, Admin & Active BYOK)
  // ---------------------------------------------------------------------------

  function renderAgentSteps() {
    const host = $('ws-agent-steps');
    if (!host) return;
    host.innerHTML = '';
    AGENT_STEPS_META.forEach((item) => {
      const status = ws.agentStepsStatus[item.step] || 'pending';
      const row = document.createElement('div');
      row.className = `ws-agent-step ${status}`;
      const icon = status === 'done' ? '✓' : (status === 'running' ? '●' : (status === 'error' ? '✕' : '○'));
      row.innerHTML = `<span class="ws-step-icon">${icon}</span><span>${escapeHtml(item.title)}</span>`;
      host.appendChild(row);
    });
  }

  function appendAgentLog(msg) {
    const host = $('ws-agent-logs');
    if (!host) return;
    const line = document.createElement('div');
    line.className = 'ws-agent-log-line';
    const time = new Date().toLocaleTimeString('id-ID', { hour12: false });
    line.textContent = `[${time}] ${msg}`;
    host.appendChild(line);
    host.scrollTop = host.scrollHeight;
  }

  function setAgentRunningUI(running) {
    ws.agentRunning = running;
    const startBtn = $('ws-agent-start-btn');
    const stopBtn = $('ws-agent-stop-btn');
    const retryBtn = $('ws-agent-retry-btn');
    if (startBtn) startBtn.disabled = running || !hasWorkspaceAccess();
    if (stopBtn) stopBtn.classList.toggle('hidden', !running);
    if (retryBtn) retryBtn.classList.toggle('hidden', running || !ws.agentLastInstruction);
  }

  async function loadAgentRuns() {
    const bridge = getBridge();
    const host = $('ws-agent-runs-history');
    if (!host || !ws.activeProject || !hasWorkspaceAccess()) return;
    try {
      const data = await bridge.apiFetch(`/api/agent/runs/${encodeURIComponent(ws.activeProject.id)}`);
      const runs = Array.isArray(data.runs) ? data.runs : [];
      host.innerHTML = '';
      if (runs.length === 0) return;
      const title = document.createElement('div');
      title.className = 'ws-console-head';
      title.innerHTML = '<span>Riwayat Run Agent</span>';
      host.appendChild(title);
      runs.slice(0, 6).forEach((r) => {
        const card = document.createElement('div');
        card.className = 'ws-history-item';
        card.innerHTML = `
          <div class="ws-history-info">
            <strong>${escapeHtml((r.instruction || '').slice(0, 60))}</strong>
            <span>Status: ${escapeHtml(r.status)} · ${r.iterations || 0} iterasi</span>
          </div>
        `;
        if (r.checkpoint_id) {
          const rb = document.createElement('button');
          rb.type = 'button';
          rb.className = 'btn-secondary small';
          rb.textContent = 'Rollback';
          rb.addEventListener('click', () => rollbackToCheckpoint(r.checkpoint_id, r.instruction));
          card.appendChild(rb);
        }
        host.appendChild(card);
      });
    } catch {}
  }

  function renderAgentSourcesBox(container, sources, queries = []) {
    if (!container) return;
    const seenUrls = new Set();
    const validSources = Array.isArray(sources)
      ? sources.filter((src) => {
          if (!src || src.filteredOut === true) return false;
          if (src.relevanceScore !== undefined && Number(src.relevanceScore) < 0.3) return false;
          const cleanUrl = String(src.url || '').trim();
          if (!/^https?:\/\//i.test(cleanUrl)) return false;
          const dedupKey = cleanUrl.replace(/#.*$/, '').replace(/\/+$/, '').toLowerCase();
          if (seenUrls.has(dedupKey)) return false;
          seenUrls.add(dedupKey);
          return true;
        })
      : [];
    const existing = container.querySelector('.ws-agent-sources');
    if (existing) existing.remove();
    if (validSources.length === 0) return;

    const displaySources = validSources.slice(0, 8);
    const box = document.createElement('div');
    box.className = 'ai-sources-box is-compact ws-agent-sources';

    const allSnippetOnly = displaySources.every(
      (s) => s.verificationTier === 'unverified' || s.contentDepth === 'index_snippet_only'
    );
    let isExpanded = false;

    const bar = document.createElement('div');
    bar.className = 'ai-sources-bar';

    const titleEl = document.createElement('span');
    titleEl.className = 'ai-sources-title';
    titleEl.textContent = allSnippetOnly
      ? `Sumber Referensi (${displaySources.length}) · Parsial`
      : `Sumber Referensi (${displaySources.length})`;
    bar.appendChild(titleEl);

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'ai-sources-toggle-btn';
    toggleBtn.setAttribute('aria-expanded', 'false');
    toggleBtn.textContent = 'Lihat sumber';
    bar.appendChild(toggleBtn);
    box.appendChild(bar);

    const listEl = document.createElement('div');
    listEl.className = 'ai-sources-list hidden';
    displaySources.forEach((src) => {
      const cleanUrl = String(src.url).trim();
      let domainText = String(src.domain || '').trim();
      if (!domainText) {
        try {
          domainText = new URL(cleanUrl).hostname.replace(/^www\./, '');
        } catch {
          domainText = '';
        }
      }
      const a = document.createElement('a');
      a.className = 'ai-source-row';
      a.href = cleanUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';

      const tooltipParts = [src.title || cleanUrl];
      if (domainText) tooltipParts.push(domainText);
      tooltipParts.push(cleanUrl);
      if (src.snippet) tooltipParts.push(String(src.snippet));
      a.title = tooltipParts.filter(Boolean).join('\n');

      const titleSpan = document.createElement('span');
      titleSpan.className = 'ai-source-row-title';
      titleSpan.textContent = String(src.title || domainText || cleanUrl).trim();
      a.appendChild(titleSpan);

      const metaSpan = document.createElement('span');
      metaSpan.className = 'ai-source-row-meta';
      if (domainText) {
        const domainSpan = document.createElement('span');
        domainSpan.className = 'ai-source-row-domain';
        domainSpan.textContent = domainText;
        metaSpan.appendChild(domainSpan);
      }
      const urlSpan = document.createElement('span');
      urlSpan.className = 'ai-source-row-url';
      urlSpan.textContent = cleanUrl;
      metaSpan.appendChild(urlSpan);
      a.appendChild(metaSpan);

      listEl.appendChild(a);
    });

    toggleBtn.addEventListener('click', () => {
      isExpanded = !isExpanded;
      listEl.classList.toggle('hidden', !isExpanded);
      toggleBtn.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
      toggleBtn.textContent = isExpanded ? 'Sembunyikan' : 'Lihat sumber';
    });

    box.appendChild(listEl);
    container.appendChild(box);
  }

  async function runAgenticTask(overrideInstruction = '') {
    const bridge = getBridge();
    if (!hasWorkspaceAccess()) {
      bridge?.showToast?.('Silakan masuk terlebih dahulu.', 'error');
      return;
    }
    if (!ws.activeProject) {
      bridge.showToast('Pilih atau buat proyek terlebih dahulu.', 'error');
      return;
    }
    const input = $('ws-agent-input');
    const instruction = String(overrideInstruction || input?.value || '').trim();
    if (instruction.length < 4) {
      bridge.showToast('Tulis instruksi tugas untuk Agent minimal 4 karakter.', 'error');
      input?.focus();
      return;
    }

    // Flush unsaved draft to DB first so agent reads latest code
    const prevActiveFilePath = ws.activeFilePath;
    const dirtyTabs = ws.openTabs.filter((t) => t.dirty);
    for (const t of dirtyTabs) {
      ws.activeFilePath = t.path;
      await saveActiveFile(true);
    }
    ws.activeFilePath = prevActiveFilePath;

    ws.agentLastInstruction = instruction;
    ws.agentStepsStatus = { 1: 'running' };
    renderAgentSteps();
    if ($('ws-agent-logs')) $('ws-agent-logs').innerHTML = '';
    if ($('ws-agent-plan')) $('ws-agent-plan').classList.add('hidden');
    if ($('ws-agent-review')) $('ws-agent-review').classList.add('hidden');
    if ($('ws-agent-usage')) $('ws-agent-usage').textContent = '0 token · 0/6 iter';

    ws.agentAbort = new AbortController();
    setAgentRunningUI(true);
    setWorkbenchTab('agent');
    setMobilePane('workbench');

    let currentRunId = '';
    let latestAgentSources = [];
    let latestAgentQueries = [];
    let preRunCheckpointId = '';
    let incrementalSaved = false;
    let partialSavedCount = 0;
    const AGENT_WIRE_STALL_MS = 120000;
    let agentAbortReason = '';
    let agentWireTimer = null;
    const armAgentWireWatchdog = () => {
      if (agentWireTimer) clearTimeout(agentWireTimer);
      agentWireTimer = setTimeout(() => {
        if (ws.agentAbort) {
          agentAbortReason = 'stall';
          try { ws.agentAbort.abort(); } catch {}
        }
      }, AGENT_WIRE_STALL_MS);
    };
    const clearAgentWireWatchdog = () => {
      if (agentWireTimer) {
        clearTimeout(agentWireTimer);
        agentWireTimer = null;
      }
    };

    const setAgentFileProgressLabel = (text = '') => {
      const logsWrap = $('ws-agent-logs')?.parentElement;
      if (!logsWrap) return;
      let badge = logsWrap.previousElementSibling;
      if (!badge || !badge.classList?.contains('ws-agent-file-progress')) {
        if (!text) return;
        badge = document.createElement('div');
        badge.className = 'ws-agent-file-progress';
        logsWrap.parentElement?.insertBefore(badge, logsWrap);
      }
      if (!text) {
        badge.remove();
      } else {
        badge.textContent = text;
      }
    };

    try {
      armAgentWireWatchdog();
      const agentInit = window.OcongHybrid?.buildAuthFetchOptions
        ? window.OcongHybrid.buildAuthFetchOptions({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
          }, bridge.getToken())
        : {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${bridge.getToken()}`
            }
          };
      const res = await fetch(bridge.apiUrl('/api/agent/run'), {
        ...agentInit,
        body: JSON.stringify({
          projectId: ws.activeProject.id,
          instruction,
          activeFilePath: ws.activeFilePath,
          timeZone: (() => {
            try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
          })()
        }),
        signal: ws.agentAbort.signal
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `Gagal memulai Agent (${res.status})`);
      }

      if (!res.body) {
        throw new Error('Server Agent tidak mengembalikan stream respons yang valid.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let sseDataLines = [];
      let patchReadyEvent = null;
      let sawDoneEvent = false;
      let sawErrorEvent = false;

      const handleAgentSsePayload = (payloadStr) => {
        if (!payloadStr || payloadStr === '[DONE]') return;
        let evt;
        try {
          evt = JSON.parse(payloadStr);
        } catch {
          return;
        }
        if (evt.type === 'init') {
          currentRunId = evt.runId || '';
          if (evt.preRunCheckpointId) preRunCheckpointId = evt.preRunCheckpointId;
          const byokProvider = evt.providerId || evt.provider || 'byok';
          const byokModel = evt.modelId || evt.model || '';
          const byokDetail = evt.isByok
            ? ` · Custom AI: ${byokProvider}${byokModel ? ` (${byokModel})` : ''}${evt.agenticMode ? ` [${evt.agenticMode}]` : ''}`
            : '';
          appendAgentLog(`Agent run ${currentRunId} dimulai.${byokDetail}`);
        } else if (evt.type === 'step') {
          ws.agentStepsStatus[evt.step] = evt.status;
          renderAgentSteps();
          if (evt.status === 'running') {
            const stepMilestoneMap = {
              1: 'Memahami kebutuhan & instruksi...',
              2: 'Menganalisis struktur project & memory...',
              3: 'Menentukan struktur folder & rencana file...',
              4: 'Menyusun rencana modifikasi...',
              5: 'Menulis & menyusun kode project...',
              6: 'Memvalidasi konsistensi struktur & keamanan...'
            };
            const label = stepMilestoneMap[Number(evt.step)];
            if (label) setAgentFileProgressLabel(label);
          } else if (Number(evt.step) >= 6 && evt.status === 'done') {
            setAgentFileProgressLabel('');
          }
        } else if (evt.type === 'log') {
          appendAgentLog(evt.msg || '');
        } else if (evt.type === 'file_progress') {
          const idxNum = Number(evt.current || evt.index || 1);
          const totalNum = Number(evt.total || 1);
          const targetPath = String(evt.path || '').trim();
          setAgentFileProgressLabel(`Sedang membuat file ${idxNum} dari ${totalNum}: ${targetPath}`);
          appendAgentLog(`Membuat file ${idxNum}/${totalNum}: ${targetPath}...`);
        } else if (evt.type === 'file_completed') {
          const idxNum = Number(evt.current || evt.index || 1);
          const totalNum = Number(evt.total || 1);
          const targetPath = String(evt.path || '').trim();
          if (evt.saved !== false) partialSavedCount += 1;
          setAgentFileProgressLabel(`File selesai ${idxNum} dari ${totalNum}: ${targetPath}`);
          appendAgentLog(`Selesai (${idxNum}/${totalNum}): ${targetPath} [${evt.action || 'update'}]`);
        } else if (evt.type === 'sources') {
          if (evt.shouldDisplaySources !== false) {
            latestAgentSources = Array.isArray(evt.sources) ? evt.sources : [];
            latestAgentQueries = Array.isArray(evt.queries) ? evt.queries : [];
          } else {
            latestAgentSources = [];
            latestAgentQueries = [];
          }
        } else if (evt.type === 'usage') {
          const u = evt.usage || {};
          if ($('ws-agent-usage')) {
            $('ws-agent-usage').textContent = `${Number(u.totalTokens || 0).toLocaleString('id-ID')} token · ${evt.iterations || 0}/6 iter`;
          }
        } else if (evt.type === 'plan') {
          if (Array.isArray(evt.sources) && evt.sources.length > 0) {
            latestAgentSources = evt.sources;
            latestAgentQueries = Array.isArray(evt.queries) ? evt.queries : latestAgentQueries;
          }
          const planEl = $('ws-agent-plan');
          if (planEl) {
            const items = Array.isArray(evt.plan) ? evt.plan : [];
            planEl.innerHTML = `
              <strong>Rencana Eksekusi</strong>
              <p>${escapeHtml(evt.goalSummary || '')}</p>
              <ol>${items.map((p) => `<li>${escapeHtml(p.description || '')}</li>`).join('')}</ol>
            `;
            renderAgentSourcesBox(planEl, latestAgentSources, latestAgentQueries);
            planEl.classList.remove('hidden');
          }
        } else if (evt.type === 'patch_ready') {
          patchReadyEvent = evt;
          if (evt.preRunCheckpointId) preRunCheckpointId = evt.preRunCheckpointId;
          if (evt.incrementalSaved) incrementalSaved = true;
          if (Array.isArray(evt.sources) && evt.sources.length > 0) {
            latestAgentSources = evt.sources;
            latestAgentQueries = Array.isArray(evt.queries) ? evt.queries : latestAgentQueries;
            renderAgentSourcesBox($('ws-agent-plan'), latestAgentSources, latestAgentQueries);
          }
          ws.agentStepsStatus[7] = 'running';
          renderAgentSteps();
        } else if (evt.type === 'done') {
          sawDoneEvent = true;
          if (evt.preRunCheckpointId) preRunCheckpointId = evt.preRunCheckpointId;
          if (evt.incrementalSaved) incrementalSaved = true;
        } else if (evt.type === 'error') {
          sawErrorEvent = true;
          if (evt.preRunCheckpointId) preRunCheckpointId = evt.preRunCheckpointId;
          if (Number(evt.partialSavedCount || 0) > partialSavedCount) {
            partialSavedCount = Number(evt.partialSavedCount || 0);
          }
          const agentErr = new Error(evt.error || 'Agent mengalami error.');
          agentErr.partialSavedCount = partialSavedCount;
          throw agentErr;
        }
      };

      const processAgentLines = (lines) => {
        for (const rawLine of lines) {
          const line = rawLine.replace(/\r$/, '');
          if (line === '') {
            if (sseDataLines.length > 0) {
              const joined = sseDataLines.join('\n').trim();
              sseDataLines = [];
              handleAgentSsePayload(joined);
            }
            continue;
          }
          if (line.startsWith(':')) continue;
          if (line.startsWith('data:')) {
            sseDataLines.push(line.slice(5).replace(/^ /, ''));
          }
        }
      };

      while (true) {
        armAgentWireWatchdog();
        const { done, value } = await reader.read();
        if (done) {
          buffer += decoder.decode();
        } else {
          armAgentWireWatchdog();
          buffer += decoder.decode(value, { stream: true });
        }
        const lines = buffer.split('\n');
        buffer = done ? '' : (lines.pop() ?? '');
        processAgentLines(lines);
        if (done) {
          if (sseDataLines.length > 0) {
            const joined = sseDataLines.join('\n').trim();
            sseDataLines = [];
            handleAgentSsePayload(joined);
          }
          break;
        }
      }

      if (!sawDoneEvent && !sawErrorEvent && !patchReadyEvent) {
        throw new Error('Koneksi terputus saat Agent belum menyelesaikan generasi.');
      }

      if (patchReadyEvent && Array.isArray(patchReadyEvent.patches) && patchReadyEvent.patches.length > 0) {
        const cpRollbackId = patchReadyEvent.preRunCheckpointId || preRunCheckpointId;
        const isIncremental = Boolean(patchReadyEvent.incrementalSaved || incrementalSaved);
        if (isIncremental) {
          await loadProject(ws.activeProject.id).catch(() => {});
        }
        appendAgentLog(`Membuka Multi-file Diff (${patchReadyEvent.patches.length} file) untuk persetujuan Anda...`);
        bridge.openMultiFileDiffModal({
          patches: patchReadyEvent.patches,
          checkpointId: cpRollbackId,
          summary: patchReadyEvent.summary || '',
          subtitle: `Agent: ${instruction.slice(0, 70)}`,
          onApply: async (selectedPatches) => {
            await applyAgentApprovedPatches({
              projectId: ws.activeProject.id,
              runId: currentRunId || patchReadyEvent.runId,
              instruction,
              selectedPatches,
              totalPatchCount: patchReadyEvent.patches.length,
              preRunCheckpointId: isIncremental ? cpRollbackId : '',
              summary: patchReadyEvent.summary || ''
            });
          },
          onReject: async () => {
            if (isIncremental && cpRollbackId) {
              try {
                await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/rollback`, {
                  method: 'POST',
                  body: JSON.stringify({ checkpointId: cpRollbackId })
                });
                ws.openTabs = [];
                await loadProject(ws.activeProject.id);
                appendAgentLog(`Perubahan ditolak — proyek dikembalikan ke checkpoint ${cpRollbackId}.`);
                bridge.showToast('Perubahan ditolak & proyek dikembalikan ke kondisi semula.', 'info');
              } catch (rbErr) {
                appendAgentLog(`Gagal rollback otomatis setelah penolakan: ${rbErr.message}`);
              }
            } else {
              appendAgentLog('Perubahan multi-file ditolak oleh user (proyek tidak dimodifikasi).');
            }
            ws.agentStepsStatus[7] = 'error';
            renderAgentSteps();
            loadAgentRuns().catch(() => {});
          }
        });
      }
    } catch (err) {
      if (partialSavedCount > 0 && ws.activeProject?.id) {
        await loadProject(ws.activeProject.id).catch(() => {});
        appendAgentLog(`${partialSavedCount} file yang sudah selesai tetap tersimpan aman di proyek.`);
      }
      if (err.name === 'AbortError' && agentAbortReason !== 'stall') {
        appendAgentLog('Agent dihentikan oleh pengguna.');
      } else {
        const msg = err.name === 'AbortError' && agentAbortReason === 'stall'
          ? 'Koneksi Agent terputus atau tidak mengirim sinyal dalam waktu lama. Silakan coba lagi.'
          : (err.message || 'Agent gagal menyelesaikan tugas.');
        appendAgentLog(`Error: ${msg}`);
        bridge.showToast(msg, 'error');
      }
    } finally {
      clearAgentWireWatchdog();
      setAgentFileProgressLabel('');
      setAgentRunningUI(false);
    }
  }

  async function applyAgentApprovedPatches({ projectId, runId, instruction, selectedPatches, totalPatchCount = 0, preRunCheckpointId = '', summary }) {
    const bridge = getBridge();
    ws.agentStepsStatus[7] = 'done';
    ws.agentStepsStatus[8] = 'running';
    renderAgentSteps();

    try {
      if (preRunCheckpointId && totalPatchCount > 0 && selectedPatches.length < totalPatchCount) {
        await bridge.apiFetch(`/api/projects/${encodeURIComponent(projectId)}/rollback`, {
          method: 'POST',
          body: JSON.stringify({ checkpointId: preRunCheckpointId })
        });
      }
      const applyRes = await bridge.apiFetch(`/api/projects/${encodeURIComponent(projectId)}/apply-patch`, {
        method: 'POST',
        body: JSON.stringify({
          label: `Agent: ${instruction.slice(0, 60)}`,
          runId,
          patches: selectedPatches
        })
      });
      ws.agentLastCheckpointId = applyRes.checkpointId || '';
      ws.agentStepsStatus[8] = 'done';
      ws.agentStepsStatus[9] = 'running';
      renderAgentSteps();
      appendAgentLog(`Checkpoint ${ws.agentLastCheckpointId} dibuat & ${applyRes.appliedCount} file diterapkan.`);

      bridge.closeModal('diff-modal');
      ws.openTabs = [];
      await loadProject(projectId);

      // Step 9: Post-apply AI Review & Security Check
      const appliedPaths = selectedPatches.map((p) => p.path);
      const revRes = await bridge.apiFetch('/api/agent/review', {
        method: 'POST',
        body: JSON.stringify({ projectId, runId, appliedPaths, instruction })
      });
      ws.agentStepsStatus[9] = 'done';
      ws.agentStepsStatus[10] = 'done';
      renderAgentSteps();

      const reviewBox = $('ws-agent-review');
      if (reviewBox) {
        reviewBox.innerHTML = '<strong>Laporan Akhir &amp; AI Security Review</strong><div class="ws-review-md"></div>';
        bridge.renderMarkdownToElement(
          reviewBox.querySelector('.ws-review-md'),
          `${summary ? `**Ringkasan:** ${summary}\n\n` : ''}${revRes.review || ''}`
        );
        renderAgentSourcesBox(reviewBox, revRes.sources, revRes.queries);
        reviewBox.classList.remove('hidden');
      }
      appendAgentLog('Step 9 & 10 selesai: Review keamanan & laporan akhir tersedia.');
      loadCheckpoints().catch(() => {});
      loadAgentRuns().catch(() => {});
      bridge.showToast('Perubahan Agent berhasil diterapkan & direview!', 'success');
    } catch (err) {
      ws.agentStepsStatus[8] = 'error';
      renderAgentSteps();
      bridge.showToast(err.message || 'Gagal menerapkan perubahan Agent.', 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Command Palette (Ctrl+Shift+P)
  // ---------------------------------------------------------------------------

  function buildCommandCatalog() {
    const bridge = getBridge();
    const user = bridge?.getUser?.();
    const commands = [
      { id: 'format-doc', label: 'Format Document (Rapikan Kode)', group: 'Editor', shortcut: 'Shift+Alt+F', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); formatActiveDocument(); } },
      { id: 'goto-line', label: 'Go to Line (Lompat ke Baris)', group: 'Editor', shortcut: 'Ctrl+G', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); openGoToLineModal(); } },
      { id: 'goto-symbol', label: 'Go to Symbol (@simbol)', group: 'Editor', shortcut: 'Ctrl+Shift+O', action: () => openGoToSymbolPalette() },
      { id: 'goto-def', label: 'Go to Definition (Ke Definisi)', group: 'Editor', shortcut: 'F12', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); if (!ws.editor?.goToDefinition?.()) bridge?.showToast?.('Definisi simbol tidak ditemukan.', 'info'); } },
      { id: 'rename-symbol', label: 'Rename Symbol Multi-File', group: 'Editor', shortcut: 'F2', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); openRenameSymbolModal(); } },
      { id: 'open-color-picker', label: 'Buka CSS Color Picker di Kursor', group: 'Editor', shortcut: '', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); if (!ws.editor?.openColorPicker?.()) bridge?.showToast?.('Letakkan kursor pada nilai warna CSS.', 'info'); } },
      { id: 'toggle-line-numbers', label: `Toggle Line Numbers (${ws.editorPrefs.lineNumbers !== false ? 'Sembunyikan' : 'Tampilkan'})`, group: 'Editor', shortcut: '', action: () => { ws.editorPrefs.lineNumbers = !(ws.editorPrefs.lineNumbers !== false); saveEditorPrefs(); syncEditorPrefsUI(); ws.editor?.setLineNumbersEnabled?.(ws.editorPrefs.lineNumbers); } },
      { id: 'toggle-active-line', label: `Toggle Highlight Active Line (${ws.editorPrefs.highlightActiveLine !== false ? 'Matikan' : 'Aktifkan'})`, group: 'Editor', shortcut: '', action: () => { ws.editorPrefs.highlightActiveLine = !(ws.editorPrefs.highlightActiveLine !== false); saveEditorPrefs(); syncEditorPrefsUI(); ws.editor?.setHighlightActiveLine?.(ws.editorPrefs.highlightActiveLine); } },
      { id: 'toggle-indent-guides', label: `Toggle Indentation Guides (${ws.editorPrefs.indentGuides !== false ? 'Matikan' : 'Aktifkan'})`, group: 'Editor', shortcut: '', action: () => { ws.editorPrefs.indentGuides = !(ws.editorPrefs.indentGuides !== false); saveEditorPrefs(); syncEditorPrefsUI(); ws.editor?.setIndentGuidesEnabled?.(ws.editorPrefs.indentGuides); } },
      { id: 'toggle-minimap', label: `Toggle Minimap (${ws.editorPrefs.minimap ? 'Matikan' : 'Aktifkan'})`, group: 'Editor', shortcut: '', action: () => { ws.editorPrefs.minimap = !ws.editorPrefs.minimap; saveEditorPrefs(); syncEditorPrefsUI(); ws.editor?.setMinimapEnabled?.(ws.editorPrefs.minimap); } },
      { id: 'toggle-sticky-scroll', label: `Toggle Sticky Scroll (${ws.editorPrefs.stickyScroll ? 'Matikan' : 'Aktifkan'})`, group: 'Editor', shortcut: '', action: () => { ws.editorPrefs.stickyScroll = !ws.editorPrefs.stickyScroll; saveEditorPrefs(); syncEditorPrefsUI(); ws.editor?.setStickyScrollEnabled?.(ws.editorPrefs.stickyScroll); } },
      { id: 'toggle-word-wrap', label: `Toggle Word Wrap (${ws.editorPrefs.wordWrap ? 'Off' : 'On'})`, group: 'Editor', shortcut: 'Alt+Z', action: () => { ws.editorPrefs.wordWrap = !ws.editorPrefs.wordWrap; saveEditorPrefs(); syncEditorPrefsUI(); ws.editor?.setWordWrap?.(ws.editorPrefs.wordWrap); } },
      { id: 'toggle-problems', label: 'Toggle Problems & Diagnostics Panel', group: 'Editor', shortcut: '', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); setEditorBottomDrawer(!ws.drawerCollapsed, 'problems'); } },
      { id: 'fold-all', label: 'Fold All (Lipat Semua Blok Kode)', group: 'Editor', shortcut: '', action: () => ws.editor?.foldAllCode?.() },
      { id: 'unfold-all', label: 'Unfold All (Buka Semua Blok Kode)', group: 'Editor', shortcut: '', action: () => ws.editor?.unfoldAllCode?.() },
      { id: 'reopen-tab', label: 'Reopen Closed Tab (Buka Tab Terakhir Ditutup)', group: 'Editor', shortcut: 'Ctrl+Shift+T', action: () => reopenLastClosedTab() },
      { id: 'ws-settings', label: 'Pengaturan Editor Workspace', group: 'Editor', shortcut: 'Ctrl+,', action: () => { syncEditorPrefsUI(); bridge.openModal('ws-settings-modal'); } },
      { id: 'ws-shortcuts', label: 'Daftar Pintasan Keyboard Workspace', group: 'Editor', shortcut: '', action: () => bridge.openModal('ws-shortcuts-modal') },
      { id: 'ws-open', label: 'Buka Workspace Coding', group: 'Navigasi', shortcut: '', action: () => bridge.enterWorkspaceView(ws.activeProject?.id || '') },
      { id: 'chat-home', label: 'Buka Chat Utama', group: 'Navigasi', shortcut: '', action: () => bridge.leaveWorkspaceView() },
      { id: 'new-chat', label: 'Obrolan Baru', group: 'Chat', shortcut: 'Ctrl+Shift+O', action: () => bridge.startNewChat(false) },
      { id: 'temp-chat', label: 'Obrolan Sementara (Incognito)', group: 'Chat', shortcut: '', action: () => bridge.startNewChat(true) },
      { id: 'search-chat', label: 'Cari Riwayat Obrolan', group: 'Chat', shortcut: 'Ctrl+K', action: () => bridge.openSearchModal() },
      { id: 'new-project', label: 'Buat Proyek Workspace Baru', group: 'Workspace', shortcut: '', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); promptCreateProject(); } },
      { id: 'layout-split', label: 'Layout: Split View (Explorer + Editor + Preview)', group: 'Workspace', shortcut: '', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); setWorkspaceLayout('split'); } },
      { id: 'layout-editor', label: 'Layout: Editor Only', group: 'Workspace', shortcut: '', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); setWorkspaceLayout('editor'); } },
      { id: 'layout-preview', label: 'Layout: Preview Only', group: 'Workspace', shortcut: '', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); setWorkspaceLayout('preview'); } },
      { id: 'layout-focus', label: 'Layout: Focus Mode (Full-Screen Code Editor)', group: 'Workspace', shortcut: '', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); setWorkspaceLayout('focus'); } },
      { id: 'toggle-main-sidebar', label: 'Tampilkan / Sembunyikan Sidebar Utama', group: 'Workspace', shortcut: '', action: () => { bridge.toggleMainSidebar?.(); } },
      { id: 'preview-refresh', label: 'Refresh Live Code Preview', group: 'Workspace', shortcut: '', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); setWorkbenchTab('preview'); renderLivePreviewNow(); } },
      { id: 'terminal-focus', label: 'Buka & Fokus Terminal Linux (Bash / Python)', group: 'Workspace', shortcut: '', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); if (isDrawerTerminalLayout()) { setEditorBottomDrawer(false, 'terminal'); } else { setWorkbenchTab('preview'); setConsoleTab('terminal'); } $('ws-terminal-input')?.focus(); } },
      { id: 'agent-open', label: 'Buka Agentic Coding', group: 'Workspace', shortcut: '', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); setWorkbenchTab('agent'); $('ws-agent-input')?.focus(); } },
      { id: 'intel-open', label: 'Cari Simbol & Codebase Intelligence', group: 'Workspace', shortcut: '', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); setExplorerTab('intel'); $('ws-intel-search')?.focus(); } },
      { id: 'github-open', label: 'GitHub: Hubungkan / Sync Repository', group: 'Workspace', shortcut: '', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); setExplorerTab('github'); } },
      { id: 'feat-gambar', label: 'Buka Gambar & Media Lampiran', group: 'Fitur', shortcut: '', action: () => { bridge.leaveWorkspaceView(); bridge.openFeatureView('gambar'); } },
      { id: 'feat-terjadwal', label: 'Buka Audit Terjadwal', group: 'Fitur', shortcut: '', action: () => { bridge.leaveWorkspaceView(); bridge.openFeatureView('terjadwal'); } },
      { id: 'feat-pustaka', label: 'Buka Pustaka Perbaikan Kode', group: 'Fitur', shortcut: '', action: () => { bridge.leaveWorkspaceView(); bridge.openFeatureView('pustaka'); } },
      { id: 'feat-plugins', label: 'Buka Plugin & Ekstensi Marketplace', group: 'Fitur', shortcut: '', action: () => { bridge.leaveWorkspaceView(); window.OcongPlugins?.openPluginsView?.('marketplace'); } },
      { id: 'feat-mcp', label: 'Buka Konsol MCP Ecosystem', group: 'Fitur', shortcut: '', action: () => { bridge.leaveWorkspaceView(); window.OcongPlugins?.openMcpView?.(); } },
      { id: 'open-settings', label: 'Buka Pengaturan Akun & Tampilan', group: 'Sistem', shortcut: '', action: () => bridge.openModal('settings-modal') },
      {
        id: 'toggle-theme',
        label: `Ganti Tema (${bridge.getTheme() === 'dark' ? 'ke Terang' : 'ke Gelap'})`,
        group: 'Sistem',
        shortcut: '',
        action: () => bridge.saveSettings({ theme: bridge.getTheme() === 'dark' ? 'light' : 'dark' })
      }
    ];

    if (user?.isAdminSession) {
      commands.push({
        id: 'admin-portal',
        label: 'Buka Panel Admin Database (D1)',
        group: 'Admin',
        shortcut: '',
        action: () => bridge.enterAdminPortal()
      });
    }

    if (ws.activeProject && ws.files.length > 0) {
      ws.files.forEach((f) => {
        commands.push({
          id: `file:${f.path}`,
          label: `Buka File: ${f.path}`,
          group: 'File Proyek',
          shortcut: f.language || '',
          action: () => {
            bridge.enterWorkspaceView(ws.activeProject.id);
            openFileTab(f.path);
          }
        });
      });
    }
    return commands;
  }

  function renderCommandPaletteList(query = '') {
    const list = $('cmd-palette-list');
    if (!list) return;
    const raw = String(query || '').trim();
    const q = raw.toLowerCase();

    if (q.startsWith(':')) {
      const m = q.slice(1).match(/^(\d+)(?::(\d+))?/);
      if (m && ws.activeFilePath) {
        const line = Math.max(1, Number(m[1]));
        const col = Math.max(1, Number(m[2] || 1));
        ws.cmdItems = [{
          id: `goto:${line}:${col}`,
          label: `Lompat ke Baris ${line}${m[2] ? `, Kolom ${col}` : ''} (${ws.activeFilePath})`,
          group: 'Go to Line',
          shortcut: 'Enter',
          action: () => {
            getBridge()?.enterWorkspaceView?.(ws.activeProject?.id || '');
            if (ws.editor?.goToLine) ws.editor.goToLine(line, col);
            else openFileTab(ws.activeFilePath, line);
          }
        }];
      } else {
        ws.cmdItems = [];
      }
    } else if (q.startsWith('@')) {
      const symQ = q.slice(1).trim();
      const symItems = [];
      const tab = ws.openTabs.find((t) => t.path === ws.activeFilePath);
      if (tab) {
        const localSyms = ws.editor?.getDocumentSymbols?.()
          || window.OcongCodeMirror?.extractDocumentFunctionsAndSymbols?.(tab.draftContent, detectLangLabel(tab.path))
          || extractFallbackSymbols(tab.draftContent, detectLangLabel(tab.path));
        localSyms.forEach((s) => {
          symItems.push({
            id: `sym:active:${s.name}:${s.line}`,
            label: `${s.name} (${s.kind || 'symbol'})`,
            group: tab.path,
            shortcut: `L${s.line}`,
            action: () => openFileTab(tab.path, s.line || 1)
          });
        });
      }
      if (ws.lastIndex && Array.isArray(ws.lastIndex.files)) {
        ws.lastIndex.files.forEach((f) => {
          if (f.path === ws.activeFilePath) return;
          (f.symbols || []).forEach((s) => {
            symItems.push({
              id: `sym:${f.path}:${s.name}:${s.line}`,
              label: `${s.name} (${s.kind || 'symbol'})`,
              group: f.path,
              shortcut: `L${s.line || 1}`,
              action: () => openFileTab(f.path, s.line || 1)
            });
          });
        });
      }
      ws.cmdItems = (symQ
        ? symItems.filter((item) => `${item.label} ${item.group}`.toLowerCase().includes(symQ))
        : symItems
      ).slice(0, 35);
    } else {
      const all = buildCommandCatalog();
      ws.cmdItems = q
        ? all.filter((c) => `${c.label} ${c.group}`.toLowerCase().includes(q)).slice(0, 30)
        : all.slice(0, 20);
    }
    if (ws.cmdSelectedIndex >= ws.cmdItems.length) ws.cmdSelectedIndex = 0;

    list.innerHTML = '';
    if (ws.cmdItems.length === 0) {
      const li = document.createElement('li');
      li.className = 'history-empty';
      li.textContent = q.startsWith(':')
        ? 'Ketik nomor baris, mis. :42 atau :42:8'
        : (q.startsWith('@') ? 'Tidak ada simbol ditemukan.' : 'Tidak ada perintah atau file yang cocok.');
      list.appendChild(li);
      return;
    }

    ws.cmdItems.forEach((cmd, idx) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cmd-palette-item ${idx === ws.cmdSelectedIndex ? 'active' : ''}`;
      btn.innerHTML = `
        <span class="cmd-item-main">
          <span class="cmd-item-group">${escapeHtml(cmd.group)}</span>
          <span class="cmd-item-label">${escapeHtml(cmd.label)}</span>
        </span>
        ${cmd.shortcut ? `<kbd class="cmd-item-kbd">${escapeHtml(cmd.shortcut)}</kbd>` : ''}
      `;
      btn.addEventListener('click', () => {
        getBridge()?.closeModal?.('command-palette-modal');
        cmd.action();
      });
      li.appendChild(btn);
      list.appendChild(li);
    });
  }

  function openCommandPalette() {
    const bridge = getBridge();
    if (!bridge?.getUser?.()) return;
    ws.cmdSelectedIndex = 0;
    const input = $('cmd-palette-input');
    if (input) input.value = '';
    renderCommandPaletteList('');
    bridge.openModal('command-palette-modal');
    setTimeout(() => input?.focus(), 30);
  }

  // ---------------------------------------------------------------------------
  // Sub-tabs & Mobile Panes
  // ---------------------------------------------------------------------------

  function setExplorerTab(tab) {
    document.querySelectorAll('.ws-subtab[data-ws-ex]').forEach((b) => {
      const active = b.dataset.wsEx === tab;
      b.classList.toggle('active', active);
      b.setAttribute?.('aria-selected', String(active));
    });
    ['files', 'intel', 'github', 'history'].forEach((k) => {
      $(`ws-ex-${k}`)?.classList.toggle('hidden', k !== tab);
    });
    if (tab === 'intel') loadProjectIndex().then(() => performCodebaseSearch($('ws-intel-search')?.value || ''));
    if (tab === 'github') {
      loadGitHubStatus({ loadReposIfConnected: true });
      loadProjectGitHubLink();
    }
    if (tab === 'history') {
      loadCheckpoints();
      renderSourceControlHook();
      const tabObj = ws.openTabs.find((t) => t.path === ws.activeFilePath);
      if (tabObj) loadFileVersions(tabObj.fileId, tabObj.path);
    }
  }

  function setWorkbenchTab(tab, opts = {}) {
    document.querySelectorAll('.ws-subtab[data-ws-wb]').forEach((b) => {
      const active = b.dataset.wsWb === tab;
      b.classList.toggle('active', active);
      b.setAttribute?.('aria-selected', String(active));
    });
    ['preview', 'agent'].forEach((k) => {
      $(`ws-wb-${k}`)?.classList.toggle('hidden', k !== tab);
    });
    if (tab === 'preview' && !opts.skipRender) {
      const hasMountedIframe = Boolean($('live-preview-iframe')?.getAttribute('src'));
      if (!hasMountedIframe || ws.previewStale) {
        renderLivePreviewNow();
      }
    }
  }

  function setMobilePane(pane) {
    const body = document.querySelector('.workspace-body');
    if (body) body.setAttribute('data-active-pane', pane);
    document.querySelectorAll('.ws-mobile-tab').forEach((b) => {
      const active = b.dataset.wsPane === pane;
      b.classList.toggle('active', active);
      b.setAttribute?.('aria-selected', String(active));
    });
    if (pane === 'workbench') {
      if (ws.drawerTab === 'terminal') {
        setEditorBottomDrawer(true, 'problems');
      } else {
        syncTerminalHostLocation();
      }
      if (!$('ws-wb-preview')?.classList.contains('hidden')) {
        const hasMountedIframe = Boolean($('live-preview-iframe')?.getAttribute('src'));
        if (!hasMountedIframe || ws.previewStale) {
          renderLivePreviewNow();
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Layout Modes & Draggable Resizers
  // ---------------------------------------------------------------------------

  function applyWorkspacePanelSizes() {
    const body = $('ws-body');
    if (!body) return;
    body.style.setProperty('--ws-explorer-w', `${ws.explorerWidth}px`);
    body.style.setProperty('--ws-workbench-w', `${ws.workbenchWidth}px`);
    body.style.setProperty('--ws-console-h', `${ws.consoleHeight}px`);
    if (ws.drawerHeight > 0) {
      body.style.setProperty('--ws-drawer-h', `${ws.drawerHeight}px`);
    }
  }

  function restoreWorkspaceLayoutPrefs() {
    try {
      const savedEx = parseInt(localStorage.getItem('ocong_ws_explorer_w') || '', 10);
      const savedWb = parseInt(localStorage.getItem('ocong_ws_workbench_w') || '', 10);
      const savedCon = parseInt(localStorage.getItem('ocong_ws_console_h') || '', 10);
      const savedDrawer = parseInt(localStorage.getItem('ocong_ws_drawer_h') || '', 10);
      const savedLayout = localStorage.getItem('ocong_ws_layout') || 'split';
      if (Number.isFinite(savedEx) && savedEx >= 150 && savedEx <= 460) ws.explorerWidth = savedEx;
      if (Number.isFinite(savedWb) && savedWb >= 260 && savedWb <= 900) ws.workbenchWidth = savedWb;
      if (Number.isFinite(savedCon) && savedCon >= 64 && savedCon <= 380) ws.consoleHeight = savedCon;
      if (Number.isFinite(savedDrawer) && savedDrawer >= 110 && savedDrawer <= 460) ws.drawerHeight = savedDrawer;
      applyWorkspacePanelSizes();
      if (['editor', 'split', 'preview', 'focus'].includes(savedLayout)) {
        setWorkspaceLayout(savedLayout, { persist: false, skipPreviewRefresh: true });
      }
    } catch {}
  }

  function hasOpenWorkspaceModal() {
    return Array.from(document.querySelectorAll('.modal-backdrop')).some(
      (m) => !m.classList.contains('hidden')
    );
  }

  function exitFullscreenPreview() {
    if (ws.layout !== 'preview') return false;
    const targetLayout = ws.prevNonPreviewLayout && ws.prevNonPreviewLayout !== 'preview'
      ? ws.prevNonPreviewLayout
      : 'split';
    const prevTab = ws.prevWorkbenchTab;
    const prevFocus = ws.prevFocusBeforePreview;
    ws.prevFocusBeforePreview = null;

    const iframe = $('live-preview-iframe');
    if (iframe && document.activeElement === iframe && typeof iframe.blur === 'function') {
      iframe.blur();
    }

    setWorkspaceLayout(targetLayout);

    if (prevTab && prevTab !== 'preview') {
      setWorkbenchTab(prevTab, { skipRender: true });
    }

    if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') {
      try {
        prevFocus.focus({ preventScroll: true });
      } catch {}
    }
    return true;
  }

  function setWorkspaceLayout(mode, opts = {}) {
    const valid = ['editor', 'split', 'preview', 'focus'].includes(mode) ? mode : 'split';
    if (ws.layout && ws.layout !== 'focus' && valid === 'focus') {
      ws.prevNonFocusLayout = ws.layout;
    }
    if (ws.layout && ws.layout !== 'preview' && valid === 'preview') {
      ws.prevNonPreviewLayout = ws.layout;
      const activeWbBtn = document.querySelector('.ws-subtab[data-ws-wb].active');
      ws.prevWorkbenchTab = activeWbBtn?.dataset?.wsWb || 'preview';
      const activeEl = document.activeElement;
      const iframe = $('live-preview-iframe');
      ws.prevFocusBeforePreview = (activeEl && activeEl !== document.body && activeEl !== iframe)
        ? activeEl
        : null;
    }
    ws.layout = valid;

    const wsShell = $('workspace-shell');
    if (wsShell) {
      wsShell.classList.toggle('ws-preview-fullscreen', valid === 'preview');
    }

    const body = $('ws-body');
    if (body) body.setAttribute('data-layout', valid);
    document.querySelectorAll('.ws-layout-btn[data-ws-layout]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.wsLayout === valid);
    });

    if (opts.persist !== false) {
      try { localStorage.setItem('ocong_ws_layout', valid); } catch {}
    }

    if (valid === 'focus') {
      getBridge()?.toggleMainSidebar?.(true);
    }
    const focusExitBtn = $('ws-focus-mode-exit-btn');
    if (focusExitBtn) {
      focusExitBtn.classList.toggle('hidden', valid !== 'focus');
    }

    if (valid === 'preview') {
      setWorkbenchTab('preview', { skipRender: true });
    }

    window.OcongHybrid?.app?.setPreviewFullscreen?.(valid === 'preview');

    if ((valid === 'preview' || valid === 'split') && !opts.skipPreviewRefresh) {
      const iframeEl = $('live-preview-iframe');
      const hasMountedIframe = Boolean(iframeEl?.getAttribute('src') || iframeEl?.getAttribute('srcdoc'));
      if (!$('ws-wb-preview')?.classList.contains('hidden') && ws.activeProject && (!hasMountedIframe || ws.previewStale)) {
        renderLivePreviewNow();
      }
    }

    if (!isDrawerTerminalLayout(valid) && ws.drawerTab === 'terminal') {
      setEditorBottomDrawer(ws.drawerCollapsed, 'problems');
    } else {
      syncTerminalHostLocation();
    }

    requestAnimationFrame(() => {
      ws.editor?.view?.requestMeasure?.();
    });
  }

  function initWorkspaceResizers() {
    const wsShell = $('workspace-shell');
    const body = $('ws-body');
    const leftHandle = $('ws-resizer-left');
    const rightHandle = $('ws-resizer-right');
    const consoleHandle = $('ws-resizer-console');
    const drawerHandle = $('ws-drawer-resizer');
    if (!body) return;

    const startDrag = (handle, axis, onMove) => {
      const begin = (startX, startY) => {
        wsShell?.classList.add('ws-is-resizing');
        handle.classList.add('dragging');
        const initEx = ws.explorerWidth;
        const initWb = ws.workbenchWidth;
        const initCon = ws.consoleHeight;
        const initDrawer = ws.drawerHeight || (ws.drawerTab === 'terminal' ? 220 : 168);
        const bodyRect = body.getBoundingClientRect();

        const moveHandler = (ev) => {
          const pt = ev.touches ? ev.touches[0] : ev;
          onMove({
            dx: pt.clientX - startX,
            dy: pt.clientY - startY,
            initEx,
            initWb,
            initCon,
            initDrawer,
            bodyWidth: bodyRect.width || window.innerWidth
          });
          applyWorkspacePanelSizes();
        };

        const upHandler = () => {
          wsShell?.classList.remove('ws-is-resizing');
          handle.classList.remove('dragging');
          window.removeEventListener('mousemove', moveHandler);
          window.removeEventListener('mouseup', upHandler);
          window.removeEventListener('touchmove', moveHandler);
          window.removeEventListener('touchend', upHandler);
          try {
            localStorage.setItem('ocong_ws_explorer_w', String(ws.explorerWidth));
            localStorage.setItem('ocong_ws_workbench_w', String(ws.workbenchWidth));
            localStorage.setItem('ocong_ws_console_h', String(ws.consoleHeight));
            if (ws.drawerHeight > 0) localStorage.setItem('ocong_ws_drawer_h', String(ws.drawerHeight));
          } catch {}
          ws.editor?.view?.requestMeasure?.();
        };

        window.addEventListener('mousemove', moveHandler);
        window.addEventListener('mouseup', upHandler);
        window.addEventListener('touchmove', moveHandler, { passive: true });
        window.addEventListener('touchend', upHandler);
      };

      handle.addEventListener('mousedown', (e) => {
        e.preventDefault();
        begin(e.clientX, e.clientY);
      });
      handle.addEventListener('touchstart', (e) => {
        if (e.touches?.[0]) begin(e.touches[0].clientX, e.touches[0].clientY);
      }, { passive: true });
    };

    if (leftHandle) {
      startDrag(leftHandle, 'x', ({ dx, initEx, bodyWidth }) => {
        const reserved = ws.layout === 'split' ? ws.workbenchWidth + 280 : 280;
        const maxEx = Math.max(180, Math.min(460, bodyWidth - reserved));
        ws.explorerWidth = Math.round(Math.max(150, Math.min(maxEx, initEx + dx)));
      });
      leftHandle.addEventListener('dblclick', () => {
        ws.explorerWidth = 268;
        applyWorkspacePanelSizes();
        try { localStorage.setItem('ocong_ws_explorer_w', '268'); } catch {}
        ws.editor?.view?.requestMeasure?.();
      });
      leftHandle.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          const delta = e.key === 'ArrowRight' ? 16 : -16;
          ws.explorerWidth = Math.max(150, Math.min(460, ws.explorerWidth + delta));
          applyWorkspacePanelSizes();
          try { localStorage.setItem('ocong_ws_explorer_w', String(ws.explorerWidth)); } catch {}
          ws.editor?.view?.requestMeasure?.();
        }
      });
    }

    if (rightHandle) {
      startDrag(rightHandle, 'x', ({ dx, initWb, bodyWidth }) => {
        const maxWb = Math.max(280, bodyWidth - ws.explorerWidth - 280);
        ws.workbenchWidth = Math.round(Math.max(260, Math.min(maxWb, initWb - dx)));
      });
      rightHandle.addEventListener('dblclick', () => {
        ws.workbenchWidth = 390;
        applyWorkspacePanelSizes();
        try { localStorage.setItem('ocong_ws_workbench_w', '390'); } catch {}
        ws.editor?.view?.requestMeasure?.();
      });
      rightHandle.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          const delta = e.key === 'ArrowLeft' ? 20 : -20;
          const bodyWidth = body.getBoundingClientRect().width || window.innerWidth;
          const maxWb = Math.max(280, bodyWidth - ws.explorerWidth - 280);
          ws.workbenchWidth = Math.max(260, Math.min(maxWb, ws.workbenchWidth + delta));
          applyWorkspacePanelSizes();
          try { localStorage.setItem('ocong_ws_workbench_w', String(ws.workbenchWidth)); } catch {}
          ws.editor?.view?.requestMeasure?.();
        }
      });
    }

    if (consoleHandle) {
      startDrag(consoleHandle, 'y', ({ dy, initCon }) => {
        ws.consoleHeight = Math.round(Math.max(84, Math.min(460, initCon - dy)));
      });
      consoleHandle.addEventListener('dblclick', () => {
        ws.consoleHeight = 170;
        applyWorkspacePanelSizes();
        try { localStorage.setItem('ocong_ws_console_h', '170'); } catch {}
      });
      consoleHandle.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const delta = e.key === 'ArrowUp' ? 16 : -16;
          ws.consoleHeight = Math.max(84, Math.min(460, ws.consoleHeight + delta));
          applyWorkspacePanelSizes();
          try { localStorage.setItem('ocong_ws_console_h', String(ws.consoleHeight)); } catch {}
        }
      });
    }

    if (drawerHandle) {
      startDrag(drawerHandle, 'y', ({ dy, initDrawer }) => {
        ws.drawerHeight = Math.round(Math.max(110, Math.min(460, initDrawer - dy)));
      });
      drawerHandle.addEventListener('dblclick', () => {
        ws.drawerHeight = 220;
        applyWorkspacePanelSizes();
        try { localStorage.setItem('ocong_ws_drawer_h', '220'); } catch {}
        ws.editor?.view?.requestMeasure?.();
      });
      drawerHandle.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const delta = e.key === 'ArrowUp' ? 16 : -16;
          const base = ws.drawerHeight || (ws.drawerTab === 'terminal' ? 220 : 168);
          ws.drawerHeight = Math.max(110, Math.min(460, base + delta));
          applyWorkspacePanelSizes();
          try { localStorage.setItem('ocong_ws_drawer_h', String(ws.drawerHeight)); } catch {}
          ws.editor?.view?.requestMeasure?.();
        }
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Event Wiring & Public Lifecycle
  // ---------------------------------------------------------------------------

  function bindWorkspaceEvents() {
    if (ws.initialized) return;
    ws.initialized = true;
    ws.eventAbortController?.abort?.();
    ws.eventAbortController = typeof AbortController === 'function' ? new AbortController() : null;
    const listenerOpts = ws.eventAbortController ? { signal: ws.eventAbortController.signal } : undefined;

    restoreWorkspaceLayoutPrefs();
    loadEditorPrefs();
    initWorkspaceResizers();

    $('ws-back-chat-btn')?.addEventListener('click', () => getBridge()?.leaveWorkspaceView?.(), listenerOpts);
    $('ws-upgrade-btn')?.addEventListener('click', () => getBridge()?.openPremiumModal?.(), listenerOpts);
    $('ws-focus-mode-exit-btn')?.addEventListener('click', () => {
      setWorkspaceLayout(ws.prevNonFocusLayout || 'split');
    }, listenerOpts);

    // Progressive topbar Project menu & editor More menu
    $('ws-project-menu-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = $('ws-project-menu-btn');
      const menu = $('ws-project-menu');
      const willOpen = menu?.classList.contains('hidden');
      getBridge()?.closePopoversAndMenus?.({ exceptWorkspace: true });
      closeAllFloatingMenus();
      if (menu && willOpen) {
        menu.classList.remove('hidden');
        positionPopoverMenu(menu, btn, { align: 'left' });
        btn?.setAttribute('aria-expanded', 'true');
      }
    }, listenerOpts);
    $('ws-more-editor-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = $('ws-more-editor-btn');
      const menu = $('ws-editor-more-menu');
      const willOpen = menu?.classList.contains('hidden');
      getBridge()?.closePopoversAndMenus?.({ exceptWorkspace: true });
      closeAllFloatingMenus();
      if (menu && willOpen) {
        menu.classList.remove('hidden');
        positionPopoverMenu(menu, btn, { align: 'right' });
        btn?.setAttribute('aria-expanded', 'true');
      }
    }, listenerOpts);
    document.addEventListener('click', (e) => {
      const target = e?.target;
      const projMenu = $('ws-project-menu');
      const projBtn = $('ws-project-menu-btn');
      if (projMenu && !projMenu.classList.contains('hidden')) {
        if (!projMenu.contains?.(target) && target !== projBtn && !projBtn?.contains?.(target)) {
          clearPopoverMenuPosition(projMenu);
          projMenu.classList.add('hidden');
          projBtn?.setAttribute('aria-expanded', 'false');
        }
      }
      const edMenu = $('ws-editor-more-menu');
      const edBtn = $('ws-more-editor-btn');
      if (edMenu && !edMenu.classList.contains('hidden')) {
        if (!edMenu.contains?.(target) && target !== edBtn && !edBtn?.contains?.(target)) {
          clearPopoverMenuPosition(edMenu);
          edMenu.classList.add('hidden');
          edBtn?.setAttribute('aria-expanded', 'false');
        }
      }
      for (const id of ['ws-editor-context-menu', 'ws-tab-context-menu', 'ws-explorer-context-menu']) {
        const cm = $(id);
        if (cm && !cm.classList.contains('hidden') && !cm.contains?.(target)) {
          cm.classList.add('hidden');
        }
      }
    }, listenerOpts);
    const scrollListenerOpts = ws.eventAbortController
      ? { signal: ws.eventAbortController.signal, capture: true, passive: true }
      : { capture: true, passive: true };
    $('workspace-shell')?.addEventListener('scroll', (e) => {
      const target = e?.target;
      const menuIds = ['ws-project-menu', 'ws-editor-more-menu', 'ws-editor-context-menu', 'ws-tab-context-menu', 'ws-explorer-context-menu'];
      for (const id of menuIds) {
        const m = $(id);
        if (m && !m.classList.contains('hidden') && (m === target || m.contains?.(target))) {
          return;
        }
      }
      closeAllFloatingMenus();
    }, scrollListenerOpts);
    window.addEventListener('blur', () => {
      if (document.activeElement?.tagName === 'IFRAME') {
        closeAllFloatingMenus();
      }
    }, listenerOpts);

    $('ws-project-select')?.addEventListener('change', (e) => {
      if (e.target.value) loadProject(e.target.value);
    }, listenerOpts);
    $('ws-new-project-btn')?.addEventListener('click', () => { closeAllFloatingMenus(); promptCreateProject(); }, listenerOpts);
    $('ws-rename-project-btn')?.addEventListener('click', () => { closeAllFloatingMenus(); promptRenameProject(); }, listenerOpts);
    $('ws-open-local-folder-btn')?.addEventListener('click', () => { closeAllFloatingMenus(); openLocalProjectFolder(); }, listenerOpts);
    $('ws-new-local-project-btn')?.addEventListener('click', () => { closeAllFloatingMenus(); promptCreateLocalProject(); }, listenerOpts);
    $('ws-saf-sync-btn')?.addEventListener('click', () => { closeAllFloatingMenus(); syncNativeLocalFromSaf(); }, listenerOpts);
    $('ws-saf-relink-btn')?.addEventListener('click', () => { closeAllFloatingMenus(); relinkNativeLocalSaf(); }, listenerOpts);
    $('ws-saf-perm-relink-btn')?.addEventListener('click', () => { relinkNativeLocalSaf(); }, listenerOpts);
    $('ws-saf-export-btn')?.addEventListener('click', () => { closeAllFloatingMenus(); exportNativeLocalToSaf(); }, listenerOpts);
    $('ws-push-local-cloud-btn')?.addEventListener('click', () => { closeAllFloatingMenus(); syncNativeLocalToCloud(); }, listenerOpts);
    $('ws-delete-project-btn')?.addEventListener('click', () => { closeAllFloatingMenus(); confirmDeleteProject(); }, listenerOpts);

    $('ws-import-zip-btn')?.addEventListener('click', () => { closeAllFloatingMenus(); $('ws-zip-input')?.click(); }, listenerOpts);
    $('ws-empty-import-zip-btn')?.addEventListener('click', () => $('ws-zip-input')?.click(), listenerOpts);
    $('ws-zip-input')?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (f) await handleImportZip(f);
      e.target.value = '';
    }, listenerOpts);
    $('ws-zip-pause-btn')?.addEventListener('click', () => {
      if (!ws.zipImportState) return;
      ws.zipImportState.paused = !ws.zipImportState.paused;
      setZipProgressUi({
        visible: true,
        paused: ws.zipImportState.paused,
        status: ws.zipImportState.paused ? 'Dijeda — klik Lanjutkan' : 'Melanjutkan upload...'
      });
    }, listenerOpts);
    $('ws-zip-cancel-btn')?.addEventListener('click', () => {
      if (!ws.zipImportState) return;
      ws.zipImportState.cancelled = true;
      try { ws.zipImportState.abortController?.abort?.(); } catch {}
    }, listenerOpts);
    $('ws-export-zip-btn')?.addEventListener('click', () => { closeAllFloatingMenus(); handleExportZip(); }, listenerOpts);
    $('ws-github-project-btn')?.addEventListener('click', () => { closeAllFloatingMenus(); setExplorerTab('github'); }, listenerOpts);

    // GitHub Workspace Integration events
    $('ws-github-connect-btn')?.addEventListener('click', connectGitHubToken, listenerOpts);
    $('ws-github-pat-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        connectGitHubToken();
      }
    }, listenerOpts);
    $('ws-github-oauth-btn')?.addEventListener('click', startGitHubOAuth, listenerOpts);
    $('ws-github-disconnect-btn')?.addEventListener('click', disconnectGitHub, listenerOpts);
    $('ws-github-refresh-repos-btn')?.addEventListener('click', () => loadGitHubRepos(), listenerOpts);
    $('ws-github-repo-filter')?.addEventListener('input', (e) => {
      ws.github.repoFilter = e.target.value || '';
      renderGitHubPanel();
    }, listenerOpts);
    $('ws-github-repo-select')?.addEventListener('change', async (e) => {
      const chosenRepo = e.target.value || '';
      ws.github.selectedRepoFullName = chosenRepo;
      ws.github.userSelectedRepoProjectId = ws.activeProject?.id || '';
      ws.github.userSelectedBranchForRepo = '';
      ws.github.branches = [];
      const matchedRepo = ws.github.repos.find((r) => r.fullName === chosenRepo);
      ws.github.selectedBranch = matchedRepo?.defaultBranch || '';
      const parsed = parseRepoFullName(chosenRepo);
      if (parsed) {
        await loadGitHubBranches(parsed.owner, parsed.repo);
      } else {
        ws.github.branchesSeq++;
        ws.github.loadingBranches = false;
        renderGitHubPanel();
      }
    }, listenerOpts);
    $('ws-github-branch-select')?.addEventListener('change', (e) => {
      if (!e.target.value) return;
      ws.github.selectedBranch = e.target.value;
      ws.github.userSelectedBranchForRepo = ws.github.selectedRepoFullName || '';
      renderGitHubPanel();
    }, listenerOpts);
    $('ws-github-link-btn')?.addEventListener('click', linkGitHubRepo, listenerOpts);
    $('ws-github-unlink-btn')?.addEventListener('click', unlinkGitHubRepo, listenerOpts);
    $('ws-github-import-new-btn')?.addEventListener('click', importGitHubAsNewProject, listenerOpts);
    $('ws-github-pull-btn')?.addEventListener('click', pullGitHubRepo, listenerOpts);
    $('ws-github-push-btn')?.addEventListener('click', pushGitHubRepo, listenerOpts);

    window.addEventListener('message', async (event) => {
      if (!isTrustedGitHubOAuthOrigin(event.origin)) return;
      const popup = ws.github.popup;
      if (!popup || event.source !== popup) return;
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      const isGitHubMsg =
        data.source === 'ocong-github-auth' ||
        data.type === 'OAUTH_AUTH_SUCCESS' ||
        data.type === 'OAUTH_AUTH_ERROR';
      if (!isGitHubMsg) return;

      stopGitHubOAuthPolling();
      ws.github.popup = null;
      ws.github.oauthConnecting = false;
      if (!popup.closed) {
        try { popup.close(); } catch {}
      }
      if ((data.type === 'OAUTH_AUTH_SUCCESS' || data.ok) && data.connected !== false) {
        ws.github.connected = true;
        ws.github.account = data.account || ws.github.account || null;
        ws.github.oauthError = '';
        if (!ws.github.account) {
          await loadGitHubStatus({ loadReposIfConnected: false });
        }
        getBridge()?.showToast?.(`GitHub terhubung (@${ws.github.account?.login || 'user'}).`, 'success');
        await loadGitHubRepos();
        await loadProjectGitHubLink();
      } else {
        const errMsg = data.error || 'Otorisasi GitHub gagal atau dibatalkan.';
        ws.github.oauthError = errMsg;
        getBridge()?.showToast?.(errMsg, 'error');
      }
      renderGitHubPanel();
    }, listenerOpts);

    document.querySelectorAll('.ws-layout-btn[data-ws-layout]').forEach((btn) => {
      btn.addEventListener('click', () => setWorkspaceLayout(btn.dataset.wsLayout || 'split'), listenerOpts);
    });

    $('ws-enter-preview-only-btn')?.addEventListener('click', () => {
      setWorkspaceLayout('preview');
    }, listenerOpts);

    $('ws-toggle-preview-btn')?.addEventListener('click', () => {
      if (ws.layout === 'editor' || ws.layout === 'focus') {
        setWorkspaceLayout('split');
      }
      setWorkbenchTab('preview');
      setMobilePane('workbench');
    }, listenerOpts);
    $('ws-cmd-palette-btn')?.addEventListener('click', openCommandPalette, listenerOpts);

    // Subtabs & Mobile pane tabs
    document.querySelectorAll('.ws-subtab[data-ws-ex]').forEach((b) => {
      b.addEventListener('click', () => setExplorerTab(b.dataset.wsEx), listenerOpts);
    });
    document.querySelectorAll('.ws-subtab[data-ws-wb]').forEach((b) => {
      b.addEventListener('click', () => setWorkbenchTab(b.dataset.wsWb), listenerOpts);
    });
    document.querySelectorAll('.ws-mobile-tab').forEach((b) => {
      b.addEventListener('click', () => setMobilePane(b.dataset.wsPane), listenerOpts);
    });

    // Explorer actions & search filter + outline
    $('ws-new-file-btn')?.addEventListener('click', () => promptCreateFile(''), listenerOpts);
    $('ws-empty-new-file-btn')?.addEventListener('click', () => promptCreateFile(''), listenerOpts);
    $('ws-new-folder-btn')?.addEventListener('click', promptCreateFolder, listenerOpts);
    $('ws-paste-file-btn')?.addEventListener('click', () => pasteClipboardFile(''), listenerOpts);
    $('ws-refresh-files-btn')?.addEventListener('click', () => {
      if (ws.activeProject) loadProject(ws.activeProject.id);
    }, listenerOpts);
    $('ws-file-search-input')?.addEventListener('input', (e) => {
      ws.fileFilter = e.target.value || '';
      renderFileTree();
    }, listenerOpts);
    $('ws-outline-toggle')?.addEventListener('click', () => {
      ws.outlineExpanded = !ws.outlineExpanded;
      $('ws-outline-toggle')?.setAttribute('aria-expanded', String(ws.outlineExpanded));
      $('ws-outline-list')?.classList.toggle('hidden', !ws.outlineExpanded);
      const chev = $('ws-outline-toggle')?.querySelector?.('.ws-outline-chevron');
      if (chev) chev.textContent = ws.outlineExpanded ? '▾' : '▸';
      if (ws.outlineExpanded) renderEditorOutline();
    }, listenerOpts);

    // Navigation history, Reopen tab, Bottom Drawer, Statusbar
    $('ws-nav-back-btn')?.addEventListener('click', goBackNav, listenerOpts);
    $('ws-nav-forward-btn')?.addEventListener('click', goForwardNav, listenerOpts);
    $('ws-reopen-tab-btn')?.addEventListener('click', reopenLastClosedTab, listenerOpts);
    $('ws-editor-tabs')?.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        const tabsEl = $('ws-editor-tabs');
        if (tabsEl) tabsEl.scrollLeft += e.deltaY;
      }
    }, listenerOpts);

    $('ws-drawer-toggle-btn')?.addEventListener('click', () => {
      setEditorBottomDrawer(!ws.drawerCollapsed, ws.drawerTab);
    }, listenerOpts);
    $('ws-drawer-clear-btn')?.addEventListener('click', () => {
      ws.outputLogs = [];
      const list = $('ws-output-list');
      if (list) list.innerHTML = '<p class="ws-tree-empty">Output dibersihkan.</p>';
    }, listenerOpts);
    document.querySelectorAll('.ws-drawer-tab[data-ws-drawer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setEditorBottomDrawer(false, btn.dataset.wsDrawer || 'problems');
      }, listenerOpts);
    });
    $('ws-status-problems')?.addEventListener('click', () => {
      if (ws.drawerCollapsed || ws.drawerTab !== 'problems') setEditorBottomDrawer(false, 'problems');
      else setEditorBottomDrawer(true, 'problems');
    }, listenerOpts);
    $('ws-status-cursor')?.addEventListener('click', openGoToLineModal, listenerOpts);
    $('ws-status-indent')?.addEventListener('click', () => {
      ws.editorPrefs.tabSize = ws.editorPrefs.tabSize === 2 ? 4 : 2;
      saveEditorPrefs();
      syncEditorPrefsUI();
      ws.editor?.setIndentSize?.(ws.editorPrefs.tabSize);
    }, listenerOpts);
    $('ws-status-wrap')?.addEventListener('click', () => {
      ws.editorPrefs.wordWrap = !ws.editorPrefs.wordWrap;
      saveEditorPrefs();
      syncEditorPrefsUI();
      ws.editor?.setWordWrap?.(ws.editorPrefs.wordWrap);
    }, listenerOpts);
    $('ws-status-minimap')?.addEventListener('click', () => {
      ws.editorPrefs.minimap = !ws.editorPrefs.minimap;
      saveEditorPrefs();
      syncEditorPrefsUI();
      ws.editor?.setMinimapEnabled?.(ws.editorPrefs.minimap);
    }, listenerOpts);

    // Codebase Intelligence search
    let intelTimer = null;
    $('ws-intel-search')?.addEventListener('input', (e) => {
      clearTimeout(intelTimer);
      intelTimer = setTimeout(() => performCodebaseSearch(e.target.value), 200);
    }, listenerOpts);
    $('ws-intel-reindex-btn')?.addEventListener('click', async () => {
      await loadProjectIndex();
      await performCodebaseSearch($('ws-intel-search')?.value || '');
      getBridge()?.showToast?.('Index codebase diperbarui.', 'success');
    }, listenerOpts);

    // Manual Checkpoint button
    $('ws-checkpoint-create-btn')?.addEventListener('click', async () => {
      const bridge = getBridge();
      if (!ws.activeProject) return;
      bridge.showPrompt('Nama Snapshot Checkpoint', `Manual ${new Date().toLocaleTimeString('id-ID')}`, async (label) => {
        if (!label) return;
        try {
          await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/apply-patch`, {
            method: 'POST',
            body: JSON.stringify({
              label,
              patches: ws.files.slice(0, 1).map((f) => ({
                action: 'update',
                path: f.path,
                content: f.content
              }))
            })
          });
          await loadCheckpoints();
          bridge.showToast('Checkpoint proyek disimpan.', 'success');
        } catch (err) {
          bridge.showToast(err.message || 'Gagal membuat checkpoint.', 'error');
        }
      }, { placeholderKey: 'promptCheckpoint' });
    }, listenerOpts);

    // Editor toolbar & menu actions
    $('ws-format-btn')?.addEventListener('click', () => { closeAllFloatingMenus(); formatActiveDocument(); }, listenerOpts);
    $('ws-save-file-btn')?.addEventListener('click', () => saveActiveFile(false), listenerOpts);
    $('ws-find-replace-btn')?.addEventListener('click', () => {
      closeAllFloatingMenus();
      if (ws.editor && typeof ws.editor.openSearch === 'function') {
        ws.editor.openSearch();
      } else {
        getBridge()?.showToast?.('Gunakan Ctrl+F pada browser untuk mencari di fallback editor.', 'info');
      }
    }, listenerOpts);
    $('ws-gotoline-btn')?.addEventListener('click', () => { closeAllFloatingMenus(); openGoToLineModal(); }, listenerOpts);
    $('ws-rename-symbol-btn')?.addEventListener('click', () => { closeAllFloatingMenus(); openRenameSymbolModal(); }, listenerOpts);
    $('ws-color-picker-btn')?.addEventListener('click', () => {
      closeAllFloatingMenus();
      if (!ws.editor?.openColorPicker?.()) {
        getBridge()?.showToast?.('Letakkan kursor di nilai warna CSS (#hex, rgb, hsl, var(--...)).', 'info');
      }
    }, listenerOpts);
    $('ws-fold-all-btn')?.addEventListener('click', () => { closeAllFloatingMenus(); ws.editor?.foldAllCode?.(); }, listenerOpts);
    $('ws-unfold-all-btn')?.addEventListener('click', () => { closeAllFloatingMenus(); ws.editor?.unfoldAllCode?.(); }, listenerOpts);
    $('ws-copy-file-btn')?.addEventListener('click', async () => {
      closeAllFloatingMenus();
      const tab = ws.openTabs.find((t) => t.path === ws.activeFilePath);
      if (!tab) return;
      await getBridge()?.copyToClipboard?.(tab.draftContent);
      getBridge()?.showToast?.(`Isi "${tab.path}" disalin.`, 'success');
    }, listenerOpts);
    $('ws-download-file-btn')?.addEventListener('click', () => {
      closeAllFloatingMenus();
      const tab = ws.openTabs.find((t) => t.path === ws.activeFilePath);
      if (!tab) return;
      const name = tab.path.includes('/') ? tab.path.slice(tab.path.lastIndexOf('/') + 1) : tab.path;
      getBridge()?.downloadTextFile?.(name, tab.draftContent);
    }, listenerOpts);
    $('ws-entry-file-btn')?.addEventListener('click', async () => {
      closeAllFloatingMenus();
      if (!ws.activeProject || !ws.activeFilePath) return;
      await setEntryFileForActiveProject(ws.activeFilePath);
    }, listenerOpts);

    // Workspace Settings, Shortcuts, Go to Line, Rename Symbol modals
    const openWsSettings = () => {
      closeAllFloatingMenus();
      syncEditorPrefsUI();
      getBridge()?.openModal?.('ws-settings-modal');
    };
    const openWsShortcuts = () => {
      closeAllFloatingMenus();
      getBridge()?.openModal?.('ws-shortcuts-modal');
    };
    $('ws-settings-open-btn')?.addEventListener('click', openWsSettings, listenerOpts);
    $('ws-editor-settings-menu-btn')?.addEventListener('click', openWsSettings, listenerOpts);
    $('ws-shortcuts-open-btn')?.addEventListener('click', openWsShortcuts, listenerOpts);
    $('ws-shortcuts-menu-btn')?.addEventListener('click', openWsShortcuts, listenerOpts);

    $('ws-pref-line-numbers')?.addEventListener('change', (e) => {
      ws.editorPrefs.lineNumbers = Boolean(e.target.checked);
      saveEditorPrefs();
      ws.editor?.setLineNumbersEnabled?.(ws.editorPrefs.lineNumbers);
    }, listenerOpts);
    $('ws-pref-active-line')?.addEventListener('change', (e) => {
      ws.editorPrefs.highlightActiveLine = Boolean(e.target.checked);
      saveEditorPrefs();
      ws.editor?.setHighlightActiveLine?.(ws.editorPrefs.highlightActiveLine);
    }, listenerOpts);
    $('ws-pref-indent-guides')?.addEventListener('change', (e) => {
      ws.editorPrefs.indentGuides = Boolean(e.target.checked);
      saveEditorPrefs();
      ws.editor?.setIndentGuidesEnabled?.(ws.editorPrefs.indentGuides);
    }, listenerOpts);
    $('ws-pref-minimap')?.addEventListener('change', (e) => {
      ws.editorPrefs.minimap = Boolean(e.target.checked);
      saveEditorPrefs();
      updateEditorStatusbar();
      ws.editor?.setMinimapEnabled?.(ws.editorPrefs.minimap);
    }, listenerOpts);
    $('ws-pref-sticky-scroll')?.addEventListener('change', (e) => {
      ws.editorPrefs.stickyScroll = Boolean(e.target.checked);
      saveEditorPrefs();
      ws.editor?.setStickyScrollEnabled?.(ws.editorPrefs.stickyScroll);
    }, listenerOpts);
    $('ws-pref-word-wrap')?.addEventListener('change', (e) => {
      ws.editorPrefs.wordWrap = Boolean(e.target.checked);
      saveEditorPrefs();
      updateEditorStatusbar();
      ws.editor?.setWordWrap?.(ws.editorPrefs.wordWrap);
    }, listenerOpts);
    $('ws-pref-diagnostics')?.addEventListener('change', (e) => {
      ws.editorPrefs.diagnostics = Boolean(e.target.checked);
      saveEditorPrefs();
      ws.editor?.setDiagnosticsEnabled?.(ws.editorPrefs.diagnostics);
    }, listenerOpts);
    $('ws-pref-tab-size')?.addEventListener('change', (e) => {
      ws.editorPrefs.tabSize = Number(e.target.value) === 4 ? 4 : 2;
      saveEditorPrefs();
      updateEditorStatusbar();
      ws.editor?.setIndentSize?.(ws.editorPrefs.tabSize);
    }, listenerOpts);
    $('ws-pref-font-size')?.addEventListener('change', (e) => {
      ws.editorPrefs.fontSize = Math.min(20, Math.max(11, Number(e.target.value) || 13));
      saveEditorPrefs();
      const px = `${ws.editorPrefs.fontSize}px`;
      ws.editor?.setFontSize?.(px);
      document.documentElement?.style?.setProperty?.('--code-font-size', px);
      const settingsSelect = $('settings-code-font-size');
      if (settingsSelect && Array.from(settingsSelect.options || []).some((o) => o.value === px)) {
        settingsSelect.value = px;
      }
      getBridge()?.syncCodeFontSize?.(px, { persist: true });
    }, listenerOpts);

    $('ws-gotoline-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = String($('ws-gotoline-input')?.value || '').trim();
      const m = raw.match(/^(\d+)(?::(\d+))?$/);
      if (!m) {
        getBridge()?.showToast?.('Masukkan nomor baris valid, mis. 42 atau 42:10.', 'error');
        return;
      }
      const line = Math.max(1, Number(m[1]));
      const col = Math.max(1, Number(m[2] || 1));
      getBridge()?.closeModal?.('ws-gotoline-modal');
      if (ws.editor?.goToLine) ws.editor.goToLine(line, col);
      else openFileTab(ws.activeFilePath, line);
    }, listenerOpts);

    $('ws-rename-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await applyCrossFileRename($('ws-rename-symbol-input')?.value || '');
    }, listenerOpts);

    // Editor, Tab & Explorer Floating Context Menus
    $('ws-editor-context-menu')?.querySelectorAll?.('[data-ws-ctx]')?.forEach?.((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.wsCtx;
        closeAllFloatingMenus();
        if (act === 'goto-def') {
          if (!ws.editor?.goToDefinition?.()) getBridge()?.showToast?.('Definisi simbol tidak ditemukan.', 'info');
        } else if (act === 'rename-symbol') openRenameSymbolModal();
        else if (act === 'color-picker') {
          if (!ws.editor?.openColorPicker?.()) getBridge()?.showToast?.('Letakkan kursor di warna CSS.', 'info');
        } else if (act === 'format') formatActiveDocument();
        else if (act === 'toggle-comment') ws.editor?.toggleCommentLine?.();
        else if (act === 'find-replace') ws.editor?.openSearch?.();
        else if (act === 'fold-all') ws.editor?.foldAllCode?.();
        else if (act === 'unfold-all') ws.editor?.unfoldAllCode?.();
      }, listenerOpts);
    });

    $('ws-tab-context-menu')?.querySelectorAll?.('[data-ws-tab-ctx]')?.forEach?.((btn) => {
      btn.addEventListener('click', async () => {
        const act = btn.dataset.wsTabCtx;
        const targetPath = ws.contextTabPath || ws.activeFilePath;
        closeAllFloatingMenus();
        if (!targetPath) return;
        if (act === 'close') closeFileTab(targetPath);
        else if (act === 'close-others') closeOtherTabs(targetPath);
        else if (act === 'close-all') closeAllTabs();
        else if (act === 'copy-path') {
          await getBridge()?.copyToClipboard?.(targetPath);
          getBridge()?.showToast?.(`Path "${targetPath}" disalin.`, 'success');
        } else if (act === 'set-entry' && ws.activeProject) {
          await setEntryFileForActiveProject(targetPath);
        }
      }, listenerOpts);
    });

    $('ws-explorer-context-menu')?.querySelectorAll?.('[data-ws-ex-ctx]')?.forEach?.((btn) => {
      btn.addEventListener('click', async () => {
        const act = btn.dataset.wsExCtx;
        const item = ws.contextExplorerItem;
        closeAllFloatingMenus();
        const folderPrefix = item?.type === 'folder'
          ? `${item.path}/`
          : (item?.file?.path?.includes('/') ? `${item.file.path.slice(0, item.file.path.lastIndexOf('/'))}/` : '');
        if (act === 'new-file') promptCreateFile(folderPrefix);
        else if (act === 'new-folder') promptCreateFolder();
        else if (act === 'rename') {
          if (item?.type === 'folder') promptRenameFolder(item.path);
          else if (item?.file) promptRenameFile(item.file);
        } else if (act === 'duplicate' && item?.file) duplicateFile(item.file);
        else if (act === 'copy' && item?.file) {
          ws.clipboardFile = { path: item.file.path, content: item.file.content || '' };
          renderFileTree();
          getBridge()?.showToast?.(`File "${item.file.path}" siap ditempel.`, 'info');
        } else if (act === 'paste') {
          await pasteClipboardFile(folderPrefix.replace(/\/$/, ''));
        } else if (act === 'copy-path') {
          const p = item?.file?.path || item?.path || '';
          if (p) {
            await getBridge()?.copyToClipboard?.(p);
            getBridge()?.showToast?.(`Path "${p}" disalin.`, 'success');
          }
        } else if (act === 'set-entry' && item?.file && ws.activeProject) {
          await setEntryFileForActiveProject(item.file.path);
        } else if (act === 'delete') {
          if (item?.type === 'folder') confirmDeleteFolder(item.path);
          else if (item?.file) confirmDeleteFile(item.file);
        }
      }, listenerOpts);
    });

    // Capture-phase Escape exits Fullscreen Preview cleanly when no modal is open
    const previewEscapeCaptureOpts = ws.eventAbortController
      ? { capture: true, signal: ws.eventAbortController.signal }
      : true;
    document.addEventListener('keydown', (e) => {
      const wsShell = $('workspace-shell');
      if (!wsShell || wsShell.classList.contains('hidden')) return;
      if (ws.layout !== 'preview') return;
      if (e.key !== 'Escape' || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (hasOpenWorkspaceModal()) return;

      e.preventDefault();
      e.stopPropagation();
      exitFullscreenPreview();
    }, previewEscapeCaptureOpts);

    // Workspace keyboard shortcuts: Ctrl+S, Ctrl+G, Ctrl+Shift+T, Ctrl+W, Ctrl+,, Alt+ArrowLeft/Right, Escape Focus Mode
    document.addEventListener('keydown', (e) => {
      const wsShell = $('workspace-shell');
      if (!wsShell || wsShell.classList.contains('hidden')) return;
      const isCtrlOrCmd = e.ctrlKey || e.metaKey;
      const lowerKey = String(e.key || '').toLowerCase();
      const activeEl = document.activeElement;
      const activeTag = String(activeEl?.tagName || '').toLowerCase();
      const isNonEditorInput = (activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select')
        && activeEl?.id !== 'ws-fallback-editor';
      const modalOpen = hasOpenWorkspaceModal();

      if (e.key === 'Escape' && !e.isComposing && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (e.__ocongEscapeHandled) return;
        const closedMenu = closeAllFloatingMenus();
        if (closedMenu) {
          e.__ocongEscapeHandled = true;
          e.preventDefault?.();
          return;
        }
        if (ws.layout === 'focus' && !modalOpen) {
          setWorkspaceLayout(ws.prevNonFocusLayout || 'split');
        }
        return;
      }

      if (modalOpen) return;

      if (isCtrlOrCmd && !e.shiftKey && lowerKey === 's') {
        e.preventDefault();
        saveActiveFile(false);
        return;
      }

      if (isCtrlOrCmd && !e.shiftKey && lowerKey === 'g') {
        if (isNonEditorInput) return;
        e.preventDefault();
        openGoToLineModal();
        return;
      }

      if (isCtrlOrCmd && e.shiftKey && lowerKey === 't') {
        if (isNonEditorInput) return;
        e.preventDefault();
        reopenLastClosedTab();
        return;
      }

      if (isCtrlOrCmd && !e.shiftKey && lowerKey === ',') {
        e.preventDefault();
        openWsSettings();
        return;
      }

      if (isCtrlOrCmd && !e.shiftKey && lowerKey === 'w' && ws.activeFilePath) {
        if (isNonEditorInput) return;
        e.preventDefault();
        closeFileTab(ws.activeFilePath);
        return;
      }

      if (e.altKey && !isCtrlOrCmd && !e.shiftKey && e.key === 'ArrowLeft') {
        if (isNonEditorInput) return;
        e.preventDefault();
        goBackNav();
        return;
      }

      if (e.altKey && !isCtrlOrCmd && !e.shiftKey && e.key === 'ArrowRight') {
        if (isNonEditorInput) return;
        e.preventDefault();
        goForwardNav();
        return;
      }
    }, listenerOpts);

    // Live Preview controls + isolated iframe postMessage listener
    $('ws-preview-entry')?.addEventListener('change', (e) => {
      ws.previewEntry = e.target.value;
      renderLivePreviewNow();
    }, listenerOpts);
    $('ws-php-run-btn')?.addEventListener('click', renderLivePreviewNow, listenerOpts);
    $('ws-php-query')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        renderLivePreviewNow();
      }
    }, listenerOpts);
    document.querySelectorAll('.ws-vp-btn').forEach((btn) => {
      btn.addEventListener('click', () => setPreviewViewport(btn.dataset.vp || 'desktop'), listenerOpts);
    });
    $('ws-preview-refresh-btn')?.addEventListener('click', renderLivePreviewNow, listenerOpts);
    $('ws-preview-console-clear')?.addEventListener('click', () => {
      const host = $('ws-preview-console');
      if (host) host.innerHTML = '';
      ws.runtimeErrorCount = 0;
      updateRuntimeErrorBadge();
    }, listenerOpts);

    // Terminal & Runtime Errors tab controls
    document.querySelectorAll('.ws-console-tab[data-ws-console-tab]').forEach((btn) => {
      btn.addEventListener('click', () => setConsoleTab(btn.dataset.wsConsoleTab), listenerOpts);
    });
    $('ws-terminal-output')?.addEventListener('click', () => {
      const sel = window.getSelection?.()?.toString();
      if (!sel) $('ws-terminal-input')?.focus();
    }, listenerOpts);
    $('ws-terminal-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $('ws-terminal-input');
      if (!input) return;
      const val = input.value;
      input.value = '';
      ws.terminal.historyDraft = '';
      ws.terminal.historyIndex = ws.terminal.history.length;
      if (val === 'clear' && !ws.terminal.busy) {
        clearTerminalOutput();
      }
      sendTerminalInput(`${val}\r`);
    }, listenerOpts);
    $('ws-terminal-input')?.addEventListener('keydown', (e) => {
      const input = e.currentTarget;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !window.getSelection?.()?.toString()) {
        e.preventDefault();
        sendTerminalSignal('SIGINT');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        clearTerminalOutput();
        return;
      }
      if (ws.terminal.busy) return;
      const hist = ws.terminal.history;
      if (e.key === 'ArrowUp') {
        if (hist.length === 0) return;
        e.preventDefault();
        if (ws.terminal.historyIndex >= hist.length) {
          ws.terminal.historyDraft = input.value;
        }
        ws.terminal.historyIndex = Math.max(0, ws.terminal.historyIndex - 1);
        input.value = hist[ws.terminal.historyIndex] || '';
        input.setSelectionRange(input.value.length, input.value.length);
      } else if (e.key === 'ArrowDown') {
        if (hist.length === 0) return;
        e.preventDefault();
        ws.terminal.historyIndex = Math.min(hist.length, ws.terminal.historyIndex + 1);
        input.value = ws.terminal.historyIndex >= hist.length
          ? (ws.terminal.historyDraft || '')
          : (hist[ws.terminal.historyIndex] || '');
        input.setSelectionRange(input.value.length, input.value.length);
      }
    }, listenerOpts);
    $('ws-terminal-stop-btn')?.addEventListener('click', () => {
      sendTerminalSignal('SIGINT');
      $('ws-terminal-input')?.focus();
    }, listenerOpts);
    $('ws-terminal-clear-btn')?.addEventListener('click', () => {
      clearTerminalOutput();
      $('ws-terminal-input')?.focus();
    }, listenerOpts);
    $('ws-terminal-source-select')?.addEventListener('change', (e) => {
      setTerminalSource(e.target.value);
    }, listenerOpts);
    $('ws-companion-connect-btn')?.addEventListener('click', () => {
      connectCompanionTerminal().catch(() => {});
    }, listenerOpts);
    $('ws-companion-disconnect-btn')?.addEventListener('click', () => {
      disconnectCompanionTerminal({ destroyRemote: true });
      appendTerminalNotice('[Local Companion] Koneksi diputuskan.', 'info');
    }, listenerOpts);
    $('ws-companion-token-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        connectCompanionTerminal().catch(() => {});
      }
    }, listenerOpts);
    $('ws-terminal-restart-btn')?.addEventListener('click', () => {
      if (ws.terminal.source === 'companion') {
        connectCompanionTerminal().catch(() => {});
        $('ws-terminal-input')?.focus();
        return;
      }
      if (ws.terminal.source === 'android-local') {
        clearTerminalOutput();
        appendTerminalNotice('[Android Helper] Sesi helper lokal siap.', 'info');
        $('ws-terminal-input')?.focus();
        return;
      }
      if (ws.activeProject?.id && !isLocalProjectActive()) {
        connectTerminalForProject(ws.activeProject.id, { restart: true }).catch(() => {});
        $('ws-terminal-input')?.focus();
      }
    }, listenerOpts);
    $('ws-terminal-max-btn')?.addEventListener('click', (e) => {
      const panel = $('ws-preview-console-panel');
      if (!panel) return;
      const isMax = panel.classList.toggle('is-maximized');
      e.currentTarget.textContent = isMax ? 'Min' : 'Max';
    }, listenerOpts);

    window.addEventListener('message', (event) => {
      const iframe = $('live-preview-iframe');
      if (!iframe || event.source !== iframe.contentWindow) return;
      const data = event.data;
      if (data && data.source === 'ocong-live-preview') {
        if (data.action === 'exit-preview') {
          const wsShell = $('workspace-shell');
          if (wsShell && !wsShell.classList.contains('hidden') && ws.layout === 'preview' && !hasOpenWorkspaceModal()) {
            exitFullscreenPreview();
          }
          return;
        }
        const fileMap = getWorkspaceFileMap();
        const findProjectPath = (rawTarget) => {
          const cleanTarget = String(rawTarget || '').split('?')[0].split('#')[0].replace(/^\.\//, '');
          if (!cleanTarget) return '';
          const relResolved = resolveRelativePath(ws.previewEntry || '', cleanTarget);
          const bare = cleanTarget.replace(/^\/+/, '');
          const paths = Array.from(fileMap.keys());
          return (
            paths.find((p) => p === relResolved) ||
            paths.find((p) => p === bare) ||
            paths.find((p) => p.endsWith(`/${bare}`)) ||
            ''
          );
        };

        if (data.action === 'php-request') {
          const rawTarget = String(data.target || '').trim();
          const effectiveTarget = rawTarget || ws.previewEntry || '';
          const matchedPath = findProjectPath(effectiveTarget);
          if (!matchedPath) {
            appendPreviewConsole('error', `Target "${effectiveTarget || '(kosong)'}" tidak ditemukan dalam proyek.`);
            return;
          }
          if (/\.html?$/i.test(matchedPath)) {
            ws.previewEntry = matchedPath;
            const sel = $('ws-preview-entry');
            if (sel) sel.value = matchedPath;
            renderLivePreviewNow();
            return;
          }
          if (!/\.php$/i.test(matchedPath)) {
            appendPreviewConsole('info', `Navigasi ke "${matchedPath}" bukan file PHP/HTML yang dapat dijalankan di preview.`);
            return;
          }
          ws.previewEntry = matchedPath;
          const sel = $('ws-preview-entry');
          if (sel) sel.value = matchedPath;
          renderPhpLivePreview(matchedPath, {
            method: data.method || 'GET',
            query: data.query !== undefined ? String(data.query) : '',
            postBody: data.postBody || ''
          });
          return;
        }
        if (data.action === 'navigate' && data.target) {
          const matchedPath = findProjectPath(data.target);
          if (matchedPath && /\.(html?|php)$/i.test(matchedPath)) {
            ws.previewEntry = matchedPath;
            const sel = $('ws-preview-entry');
            if (sel) sel.value = matchedPath;
            if (/\.php$/i.test(matchedPath)) {
              renderPhpLivePreview(matchedPath, {
                method: 'GET',
                query: data.query !== undefined ? String(data.query) : ''
              });
            } else {
              renderLivePreviewNow();
            }
            return;
          }
          appendPreviewConsole('info', `Navigasi ke "${data.target}" dicegah (file target tidak ditemukan di proyek).`);
          return;
        }
        appendPreviewConsole(data.level || 'log', data.message || '');
      }
    }, listenerOpts);

    // Agentic Coding controls
    $('ws-agent-start-btn')?.addEventListener('click', () => runAgenticTask(), listenerOpts);
    window.OcongPlugins?.attachSlashAutocomplete?.($('ws-agent-input'), $('ws-slash-popover'));
    $('ws-agent-stop-btn')?.addEventListener('click', () => {
      if (ws.agentAbort) ws.agentAbort.abort();
    }, listenerOpts);
    $('ws-agent-retry-btn')?.addEventListener('click', () => {
      if (ws.agentLastInstruction) runAgenticTask(ws.agentLastInstruction);
    }, listenerOpts);
    $('ws-agent-rollback-btn')?.addEventListener('click', () => {
      const cpId = ws.agentLastCheckpointId || ws.checkpoints[0]?.id;
      if (!cpId) {
        getBridge()?.showToast?.('Belum ada checkpoint untuk di-rollback.', 'info');
        return;
      }
      rollbackToCheckpoint(cpId, 'Checkpoint Terakhir');
    }, listenerOpts);

    // Command Palette input & keyboard nav
    $('cmd-palette-input')?.addEventListener('input', (e) => {
      ws.cmdSelectedIndex = 0;
      renderCommandPaletteList(e.target.value);
    }, listenerOpts);
    $('cmd-palette-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (ws.cmdItems.length > 0) {
          ws.cmdSelectedIndex = (ws.cmdSelectedIndex + 1) % ws.cmdItems.length;
          renderCommandPaletteList(e.target.value);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (ws.cmdItems.length > 0) {
          ws.cmdSelectedIndex = (ws.cmdSelectedIndex - 1 + ws.cmdItems.length) % ws.cmdItems.length;
          renderCommandPaletteList(e.target.value);
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = ws.cmdItems[ws.cmdSelectedIndex];
        if (chosen) {
          getBridge()?.closeModal?.('command-palette-modal');
          chosen.action();
        }
      }
    }, listenerOpts);

    renderAgentSteps();
  }

  window.OcongWorkspaceSourceControl = {
    registerProvider(provider) {
      if (!provider || !provider.id) return false;
      ws.scProviders = ws.scProviders.filter((p) => p.id !== provider.id);
      ws.scProviders.push(provider);
      renderSourceControlHook();
      return true;
    },
    unregisterProvider(id) {
      ws.scProviders = ws.scProviders.filter((p) => p.id !== id);
      renderSourceControlHook();
    },
    getStatus() {
      return {
        projectId: ws.activeProject?.id || '',
        dirtyTabs: ws.openTabs.filter((t) => t.dirty).map((t) => t.path),
        providerCount: ws.scProviders.length
      };
    }
  };

  window.OcongWorkspace = {
    async open(projectId = '') {
      bindWorkspaceEvents();
      renderWorkspaceAccessState();
      if (!canAccessLocalProjects()) return;
      if (projectId && projectId === ws.activeProject?.id && ws.files.length > 0) {
        renderAllWorkspacePanels();
        const iframeEl = $('live-preview-iframe');
        const hasMountedIframe = Boolean(iframeEl?.getAttribute('src') || iframeEl?.getAttribute('srcdoc'));
        if (!$('ws-wb-preview')?.classList.contains('hidden') && (!hasMountedIframe || ws.previewStale)) {
          renderLivePreviewNow();
        }
        return;
      }
      await refreshProjects(projectId);
    },
    onSessionUpdate() {
      bindWorkspaceEvents();
      renderWorkspaceAccessState();
    },
    onThemeChange(theme) {
      if (ws.editor && typeof ws.editor.setTheme === 'function') {
        ws.editor.setTheme(theme === 'light' ? 'light' : 'dark');
      }
    },
    onCodeFontSizeChange(px) {
      const size = Math.min(20, Math.max(11, parseInt(px, 10) || 13));
      ws.editorPrefs.fontSize = size;
      saveEditorPrefs();
      syncEditorPrefsUI();
      ws.editor?.setFontSize?.(`${size}px`);
    },
    onLayoutResize() {
      requestAnimationFrame(() => {
        ws.editor?.view?.requestMeasure?.();
      });
    },
    openCommandPalette() {
      bindWorkspaceEvents();
      openCommandPalette();
    },
    openGoToSymbol() {
      bindWorkspaceEvents();
      openGoToSymbolPalette();
    },
    formatActiveDocument() {
      bindWorkspaceEvents();
      formatActiveDocument();
    },
    closeAllTabs() {
      bindWorkspaceEvents();
      closeAllTabs();
    },
    closeAllFloatingMenus() {
      return closeAllFloatingMenus();
    },
    exitPreviewFullscreen() {
      return exitFullscreenPreview();
    },
    exitPreviewFullscreenIfActive() {
      return ws.layout === 'preview' ? exitFullscreenPreview() : false;
    },
    exitFocusModeIfActive() {
      if (ws.layout === 'focus') {
        setWorkspaceLayout(ws.prevNonFocusLayout || 'split');
        return true;
      }
      return false;
    },
    isTerminalBusy() {
      return Boolean(ws.terminal.busy);
    },
    confirmDeleteFolder,
    promptRenameFolder,
    openLocalProjectFolder,
    promptCreateLocalProject,
    syncNativeLocalFromSaf,
    relinkNativeLocalSaf,
    exportNativeLocalToSaf,
    syncNativeLocalToCloud,
    handleImportZip,
    inspectZipFileStreaming,
    destroy() {
      ws.eventAbortController?.abort?.();
      ws.eventAbortController = null;
      stopGitHubOAuthPolling();
      ws.github.popup = null;
      ws.github.oauthConnecting = false;
      clearTimeout(ws.previewTimer);
      clearTimeout(ws.autosaveTimer);
      if (ws.previewRaf) {
        cancelAnimationFrame(ws.previewRaf);
        ws.previewRaf = 0;
      }
      disconnectTerminal();
      ws.prevFocusBeforePreview = null;
      ws.initialized = false;
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindWorkspaceEvents);
  } else {
    bindWorkspaceEvents();
  }

  if (window.OcongHybrid && typeof window.OcongHybrid.on === 'function') {
    window.OcongHybrid.on('github:oauth-callback', async (detail) => {
      ws.github.oauthConnecting = false;
      const bridge = getBridge();
      const status = String(detail?.status || '').toLowerCase();
      if (status === 'success') {
        ws.github.oauthError = '';
        await loadGitHubStatus?.().catch?.(() => {});
        await loadGitHubRepos?.().catch?.(() => {});
        renderGitHubPanel();
        bridge?.showToast?.(detail?.login ? `GitHub terhubung (@${detail.login}).` : 'Akun GitHub berhasil terhubung.', 'success');
      } else {
        const msg = String(detail?.error || 'Otorisasi GitHub dibatalkan atau gagal.');
        ws.github.oauthError = msg;
        renderGitHubPanel();
        bridge?.showToast?.(msg, 'error');
      }
    });
  }
})();
