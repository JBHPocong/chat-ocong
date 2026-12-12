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
    activeProject: null,
    files: [],
    virtualFolders: new Set(),
    collapsedFolders: new Set(),
    openTabs: [], // [{ fileId, path, language, savedContent, draftContent, dirty }]
    activeFilePath: '',
    editor: null,
    suppressEditorChange: false,
    autosaveTimer: null,
    lastIndex: null,
    memory: null,
    checkpoints: [],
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
    explorerWidth: 220,
    workbenchWidth: 390,
    consoleHeight: 130,
    agentRunning: false,
    agentAbort: null,
    agentLastInstruction: '',
    agentLastCheckpointId: '',
    agentStepsStatus: {},
    cmdItems: [],
    cmdSelectedIndex: 0
  };

  function isAuthenticatedUser() {
    const bridge = getBridge();
    return Boolean(bridge?.getToken?.() && bridge?.getUser?.());
  }

  function isProUser() {
    const user = getBridge()?.getUser?.();
    if (!user) return false;
    return Boolean(user.isAdminSession) || String(user.plan || 'free').toLowerCase() === 'pro';
  }

  function hasWorkspaceAccess() {
    return isAuthenticatedUser();
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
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

  async function refreshProjects(preferredId = '') {
    const bridge = getBridge();
    if (!bridge || !bridge.getToken()) return;
    if (!hasWorkspaceAccess()) {
      ws.projects = [];
      ws.activeProject = null;
      ws.files = [];
      renderProjectDropdown();
      renderWorkspaceAccessState();
      return;
    }

    try {
      const data = await bridge.apiFetch('/api/projects');
      ws.projects = Array.isArray(data.projects) ? data.projects : [];
      renderProjectDropdown();

      const targetId = preferredId || ws.activeProject?.id || ws.projects[0]?.id || '';
      if (targetId && ws.projects.some((p) => p.id === targetId)) {
        await loadProject(targetId);
      } else {
        ws.activeProject = null;
        ws.files = [];
        ws.openTabs = [];
        ws.activeFilePath = '';
        renderAllWorkspacePanels();
      }
    } catch (err) {
      bridge.showToast(err.message || 'Gagal memuat daftar proyek.', 'error');
    }
  }

  async function loadProject(projectId) {
    const bridge = getBridge();
    if (!bridge || !projectId || !hasWorkspaceAccess()) return;
    const isSwitchingProject = ws.activeProject?.id !== projectId;
    try {
      const data = await bridge.apiFetch(`/api/projects/${encodeURIComponent(projectId)}`);
      ws.activeProject = data.project || null;
      ws.files = Array.isArray(data.files) ? data.files : [];
      ws.memory = data.memory || null;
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
      await Promise.all([
        loadProjectIndex().catch(() => {}),
        loadProjectMemory().catch(() => {}),
        loadCheckpoints().catch(() => {}),
        loadAgentRuns().catch(() => {}),
        loadProjectConversations().catch(() => {})
      ]);
      scheduleLivePreviewRender(true);
    } catch (err) {
      bridge.showToast(err.message || 'Gagal membuka proyek.', 'error');
    }
  }

  function renderWorkspaceAccessState() {
    const unlocked = hasWorkspaceAccess();
    const gate = $('ws-free-gate');
    if (gate) gate.classList.toggle('hidden', unlocked);

    const disableIds = [
      'ws-new-project-btn', 'ws-rename-project-btn', 'ws-delete-project-btn',
      'ws-import-zip-btn', 'ws-export-zip-btn', 'ws-new-file-btn', 'ws-new-folder-btn',
      'ws-save-file-btn', 'ws-memory-save-btn', 'ws-checkpoint-create-btn',
      'ws-agent-start-btn', 'ws-empty-new-file-btn', 'ws-empty-import-zip-btn'
    ];
    disableIds.forEach((id) => {
      const btn = $(id);
      if (btn) btn.disabled = !unlocked;
    });
    if (ws.editor) ws.editor.setReadOnly(!unlocked);
  }

  function renderProjectDropdown() {
    const sel = $('ws-project-select');
    if (!sel) return;
    sel.innerHTML = '';
    if (ws.projects.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = hasWorkspaceAccess() ? '-- Belum ada proyek --' : 'Login Diperlukan';
      sel.appendChild(opt);
      return;
    }
    ws.projects.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = `${p.name} (${p.file_count ?? 0} file)`;
      if (ws.activeProject && ws.activeProject.id === p.id) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  function renderAllWorkspacePanels() {
    renderWorkspaceAccessState();
    renderProjectDropdown();
    renderFileTree();
    renderEditorTabs();
    renderPreviewEntryOptions();
  }

  // ---------------------------------------------------------------------------
  // Project CRUD + ZIP Import / Export
  // ---------------------------------------------------------------------------

  async function promptCreateProject() {
    const bridge = getBridge();
    if (!hasWorkspaceAccess()) {
      bridge?.showToast?.('Silakan login untuk membuat proyek Cloud Workspace.', 'error');
      return;
    }
    bridge.showPrompt('Buat Proyek Coding Baru', 'Proyek Web Baru', async (name) => {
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
    });
  }

  async function promptRenameProject() {
    const bridge = getBridge();
    if (!ws.activeProject) return;
    bridge.showPrompt('Ubah Nama Proyek', ws.activeProject.name, async (nextName) => {
      if (!nextName || nextName.trim().length < 2) return;
      try {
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
    });
  }

  function confirmDeleteProject() {
    const bridge = getBridge();
    if (!ws.activeProject) return;
    const target = ws.activeProject;
    bridge.showConfirm(
      'Hapus Proyek?',
      `Semua file, memory, checkpoint, dan riwayat agent pada "${target.name}" akan dihapus permanen.`,
      async () => {
        try {
          await bridge.apiFetch(`/api/projects/${encodeURIComponent(target.id)}`, { method: 'DELETE' });
          ws.activeProject = null;
          ws.openTabs = [];
          ws.activeFilePath = '';
          ws.phpCookies = {};
          ws.phpSessionStore = {};
          ws.phpQuery = '';
          ws.previewEntry = '';
          bridge.setProjectChatContext('', '', '');
          bridge.showToast(`Proyek "${target.name}" dihapus.`, 'success');
          await refreshProjects();
        } catch (err) {
          bridge.showToast(err.message || 'Gagal menghapus proyek.', 'error');
        }
      }
    );
  }

  async function handleImportZip(file) {
    const bridge = getBridge();
    if (!file || !ws.activeProject) {
      if (!ws.activeProject) bridge?.showToast('Pilih atau buat proyek terlebih dahulu sebelum import ZIP.', 'error');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      bridge.showToast('Ukuran ZIP maksimal 5 MB.', 'error');
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      const contentBase64 = arrayBufferToBase64(buf);
      const data = await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/import-zip`, {
        method: 'POST',
        body: JSON.stringify({ contentBase64 })
      });
      bridge.showToast(
        `Berhasil import ${data.importedCount || 0} file${data.skipped?.length ? ` (${data.skipped.length} dilewati)` : ''}.`,
        'success'
      );
      await loadProject(ws.activeProject.id);
    } catch (err) {
      bridge.showToast(err.message || 'Gagal mengimpor ZIP.', 'error');
    }
  }

  async function handleExportZip() {
    const bridge = getBridge();
    if (!ws.activeProject) {
      bridge?.showToast('Tidak ada proyek aktif.', 'error');
      return;
    }
    try {
      const res = await fetch(bridge.apiUrl(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/export-zip`), {
        headers: { Authorization: `Bearer ${bridge.getToken()}` }
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Gagal export ZIP (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const slug = ws.activeProject.name.toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'project';
      a.download = `${slug}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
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

  function renderFileTree() {
    const host = $('ws-file-tree');
    if (!host) return;
    host.innerHTML = '';

    if (!ws.activeProject) {
      const p = document.createElement('p');
      p.className = 'ws-tree-empty';
      p.textContent = hasWorkspaceAccess() ? 'Buat proyek baru untuk mulai.' : 'Login untuk membuat proyek.';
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

    const tree = buildFolderTree(ws.files);

    const renderNode = (node, depth = 0) => {
      const frag = document.createDocumentFragment();
      const sortedFolders = Array.from(node.folders.values()).sort((a, b) => a.name.localeCompare(b.name));
      sortedFolders.forEach((folder) => {
        const isCollapsed = ws.collapsedFolders.has(folder.path);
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

        const addInBtn = document.createElement('button');
        addInBtn.type = 'button';
        addInBtn.className = 'ws-tree-act-btn';
        addInBtn.title = `Tambah file di ${folder.path}`;
        addInBtn.textContent = '+';
        addInBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          promptCreateFile(`${folder.path}/`);
        });

        row.append(toggleBtn, addInBtn);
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

        const row = document.createElement('div');
        row.className = `ws-tree-file ${isActive ? 'active' : ''}`;
        row.style.paddingLeft = `${12 + depth * 14}px`;

        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'ws-tree-file-btn';
        openBtn.title = file.path;
        openBtn.textContent = `${name}${isDirty ? ' ●' : ''}`;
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

  async function promptCreateFile(prefix = '') {
    const bridge = getBridge();
    if (!ws.activeProject) {
      bridge?.showToast('Pilih atau buat proyek dulu.', 'error');
      return;
    }
    bridge.showPrompt('Buat File Baru (contoh: src/utils.js)', `${prefix}new-file.js`, async (inputPath) => {
      const clean = String(inputPath || '').trim().replace(/^\/+/, '');
      if (!clean) return;
      try {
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
    });
  }

  function promptCreateFolder() {
    const bridge = getBridge();
    if (!ws.activeProject) {
      bridge?.showToast('Pilih atau buat proyek dulu.', 'error');
      return;
    }
    bridge.showPrompt('Buat Folder Baru (contoh: src/components)', 'src/components', async (folderPath) => {
      const clean = String(folderPath || '').trim().replace(/^\/+|\/+$/g, '').replace(/\.\./g, '');
      if (!clean) return;
      ws.virtualFolders.add(clean);
      renderFileTree();
      bridge.showToast(`Folder "${clean}" siap diisi file.`, 'info');
    });
  }

  async function promptRenameFile(file) {
    const bridge = getBridge();
    if (!ws.activeProject || !file) return;
    bridge.showPrompt(`Ubah Path/Nama File (${file.path})`, file.path, async (nextPath) => {
      const clean = String(nextPath || '').trim().replace(/^\/+/, '');
      if (!clean || clean === file.path) return;
      try {
        const data = await bridge.apiFetch(
          `/api/projects/${encodeURIComponent(ws.activeProject.id)}/files/${encodeURIComponent(file.id)}`,
          { method: 'PATCH', body: JSON.stringify({ path: clean }) }
        );
        const oldPath = file.path;
        Object.assign(file, data.file);
        const tab = ws.openTabs.find((t) => t.path === oldPath);
        if (tab) {
          tab.path = data.file.path;
          tab.language = data.file.language;
        }
        if (ws.activeFilePath === oldPath) {
          ws.activeFilePath = data.file.path;
          renderEditorForTab(ws.activeFilePath);
        }
        renderFileTree();
        renderEditorTabs();
        renderPreviewEntryOptions();
        bridge.showToast(`File diubah menjadi "${data.file.path}".`, 'success');
      } catch (err) {
        bridge.showToast(err.message || 'Gagal rename file.', 'error');
      }
    });
  }

  async function duplicateFile(file) {
    const bridge = getBridge();
    if (!ws.activeProject || !file) return;
    try {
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
    bridge.showConfirm('Hapus File?', `Hapus "${file.path}"? Backup checkpoint otomatis akan dibuat.`, async () => {
      try {
        await bridge.apiFetch(
          `/api/projects/${encodeURIComponent(ws.activeProject.id)}/files/${encodeURIComponent(file.id)}`,
          { method: 'DELETE' }
        );
        ws.files = ws.files.filter((f) => f.id !== file.id);
        closeFileTab(file.path, true);
        renderFileTree();
        renderPreviewEntryOptions();
        scheduleLivePreviewRender(true);
        loadCheckpoints().catch(() => {});
        bridge.showToast(`File "${file.path}" dihapus.`, 'success');
      } catch (err) {
        bridge.showToast(err.message || 'Gagal menghapus file.', 'error');
      }
    });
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
        onChange: (nextVal) => handleEditorContentChange(nextVal)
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
    scheduleLivePreviewRender(false);

    if (tab.dirty && $('ws-autosave-toggle')?.checked) {
      clearTimeout(ws.autosaveTimer);
      ws.autosaveTimer = setTimeout(() => {
        saveActiveFile(true);
      }, 1500);
    }
  }

  function openFileTab(filePath, lineNumber = null) {
    const file = ws.files.find((f) => f.path === filePath);
    if (!file) return;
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
    renderEditorForTab(file.path, lineNumber);
    renderEditorTabs();
    renderFileTree();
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
  }

  function renderEditorForTab(filePath, lineNumber = null) {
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
      if (lineNumber && Number(lineNumber) > 0 && ws.editor.view) {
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
    } else {
      const fb = $('ws-fallback-editor');
      if (fb) {
        fb.classList.remove('hidden');
        fb.value = tab.draftContent;
      }
    }
    ws.suppressEditorChange = false;
    updateEditorToolbarMeta(tab);
  }

  function updateEditorToolbarMeta(tab) {
    const crumb = $('ws-file-breadcrumb');
    if (crumb) crumb.textContent = tab ? tab.path : 'Belum ada file terbuka';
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

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ws-tab-label';
      const name = tab.path.includes('/') ? tab.path.slice(tab.path.lastIndexOf('/') + 1) : tab.path;
      btn.textContent = `${name}${tab.dirty ? ' ●' : ''}`;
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
    if (!ws.activeProject || !ws.activeFilePath || !hasWorkspaceAccess()) return;
    const tab = ws.openTabs.find((t) => t.path === ws.activeFilePath);
    if (!tab) return;
    if (isAutosave && !tab.dirty) return;

    try {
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
      tab.savedContent = data.file.content;
      tab.dirty = tab.draftContent !== tab.savedContent;
      const f = ws.files.find((x) => x.id === tab.fileId);
      if (f) {
        f.content = data.file.content;
        f.size_bytes = data.file.size_bytes;
      }
      updateEditorToolbarMeta(tab);
      renderEditorTabs();
      renderFileTree();
      if (!isAutosave) {
        bridge.showToast(`"${tab.path}" disimpan.`, 'success');
        loadFileVersions(tab.fileId, tab.path).catch(() => {});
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
  // Project Memory
  // ---------------------------------------------------------------------------

  async function loadProjectMemory() {
    const bridge = getBridge();
    if (!ws.activeProject || !hasWorkspaceAccess()) return;
    try {
      const data = await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/memory`);
      const m = data.memory || {};
      ws.memory = m;
      if ($('ws-mem-lang')) $('ws-mem-lang').value = m.programming_language || '';
      if ($('ws-mem-framework')) $('ws-mem-framework').value = m.framework || '';
      if ($('ws-mem-goal')) $('ws-mem-goal').value = m.project_goal || '';
      if ($('ws-mem-structure')) $('ws-mem-structure').value = m.structure_summary || '';
      if ($('ws-mem-deps')) $('ws-mem-deps').value = m.dependencies_json || '[]';
      if ($('ws-mem-conventions')) $('ws-mem-conventions').value = m.coding_conventions || '';
      if ($('ws-mem-arch')) $('ws-mem-arch').value = m.architecture_decisions || '';
      if ($('ws-mem-prefs')) $('ws-mem-prefs').value = m.preferences || '';
    } catch {}
  }

  async function saveProjectMemory(e) {
    e.preventDefault();
    const bridge = getBridge();
    if (!ws.activeProject || !hasWorkspaceAccess()) return;
    try {
      const payload = {
        programming_language: $('ws-mem-lang')?.value || '',
        framework: $('ws-mem-framework')?.value || '',
        project_goal: $('ws-mem-goal')?.value || '',
        structure_summary: $('ws-mem-structure')?.value || '',
        dependencies_json: $('ws-mem-deps')?.value || '[]',
        coding_conventions: $('ws-mem-conventions')?.value || '',
        architecture_decisions: $('ws-mem-arch')?.value || '',
        preferences: $('ws-mem-prefs')?.value || ''
      };
      const data = await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/memory`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      ws.memory = data.memory;
      bridge.showToast('Project Memory disimpan & terisolasi untuk proyek ini.', 'success');
    } catch (err) {
      bridge.showToast(err.message || 'Gagal menyimpan Project Memory.', 'error');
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
    sel.innerHTML = '';
    if (previewableFiles.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Tidak ada file untuk preview';
      sel.appendChild(opt);
      ws.previewEntry = '';
      return;
    }
    previewableFiles.forEach((f) => {
      const opt = document.createElement('option');
      opt.value = f.path;
      opt.textContent = f.path;
      sel.appendChild(opt);
    });
    const preferred =
      previewableFiles.find((f) => f.path === ws.previewEntry) ||
      previewableFiles.find((f) => f.path === ws.activeProject?.entry_file) ||
      previewableFiles.find((f) => /\.html?$/i.test(f.path)) ||
      previewableFiles.find((f) => /\.php$/i.test(f.path)) ||
      previewableFiles.find((f) => /\.(js|mjs|cjs)$/i.test(f.path)) ||
      previewableFiles[0];
    ws.previewEntry = preferred ? preferred.path : '';
    sel.value = ws.previewEntry;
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

  function appendPreviewConsole(level, message) {
    const host = $('ws-preview-console');
    if (!host) return;
    const row = document.createElement('div');
    row.className = `ws-console-row ${level}`;
    const time = new Date().toLocaleTimeString('id-ID', { hour12: false });
    row.textContent = `[${time}] [${level.toUpperCase()}] ${message}`;
    host.appendChild(row);
    host.scrollTop = host.scrollHeight;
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

    const bridge = getBridge();
    const token = bridge?.getToken?.();
    if (!bridge || !ws.activeProject?.id || !token) {
      renderPreviewDomNotice(
        'Login Diperlukan untuk Live Preview',
        'Masuk ke akun Pro/Admin dan pilih project aktif untuk merender preview terisolasi melalui CSP frame endpoint.',
        false
      );
      return;
    }

    try {
      const res = await fetch(bridge.apiUrl(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/preview-frame`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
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
      includeFrame: true,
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
      const res = await fetch(bridge.apiUrl(`/api/projects/${encodeURIComponent(ws.activeProject.id)}/php-preview`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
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
      const activePhpEntry = ws.previewEntry || entryPath;
      const totalMs = data?.workerTimingMs?.totalMs;
      if (Number.isFinite(totalMs)) {
        appendPreviewConsole('info', `[PHP Diag] ${activePhpEntry} • HTTP ${res.status} • ${totalMs} ms • ${renderedBody.length} chars`);
      }
      if (!renderedBody.trim() && errorLines.length > 0) {
        mountPhpErrorNotice(`PHP Runtime Error (${activePhpEntry})`, errorLines.join('\n'));
        return;
      }
      if (!renderedBody.trim() && !data.location) {
        renderPreviewDomNotice(
          `PHP Selesai Dieksekusi (Output Kosong)`,
          `File ${activePhpEntry} selesai dijalankan (HTTP ${res.status}) tanpa output HTML. Pastikan skrip memanggil echo atau menghasilkan HTML.`,
          false
        );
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
  // Agentic Coding 10-Step Workflow (Pro & Admin Only)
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

  async function runAgenticTask(overrideInstruction = '') {
    const bridge = getBridge();
    if (!hasWorkspaceAccess()) {
      bridge?.showToast?.('Silakan login untuk menjalankan Agentic Coding.', 'error');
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
    const dirtyTabs = ws.openTabs.filter((t) => t.dirty);
    for (const t of dirtyTabs) {
      ws.activeFilePath = t.path;
      await saveActiveFile(true);
    }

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

    try {
      const res = await fetch(bridge.apiUrl('/api/agent/run'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bridge.getToken()}`
        },
        body: JSON.stringify({
          projectId: ws.activeProject.id,
          instruction,
          activeFilePath: ws.activeFilePath
        }),
        signal: ws.agentAbort.signal
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `Gagal memulai Agent (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let patchReadyEvent = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';
        for (const chunk of chunks) {
          const line = chunk.trim();
          if (!line.startsWith('data:')) continue;
          let evt;
          try {
            evt = JSON.parse(line.slice(5).trim());
          } catch {
            continue;
          }
          if (evt.type === 'init') {
            currentRunId = evt.runId || '';
            appendAgentLog(`Agent run ${currentRunId} dimulai.`);
          } else if (evt.type === 'step') {
            ws.agentStepsStatus[evt.step] = evt.status;
            renderAgentSteps();
          } else if (evt.type === 'log') {
            appendAgentLog(evt.msg || '');
          } else if (evt.type === 'usage') {
            const u = evt.usage || {};
            if ($('ws-agent-usage')) {
              $('ws-agent-usage').textContent = `${Number(u.totalTokens || 0).toLocaleString('id-ID')} token · ${evt.iterations || 0}/6 iter`;
            }
          } else if (evt.type === 'plan') {
            const planEl = $('ws-agent-plan');
            if (planEl) {
              const items = Array.isArray(evt.plan) ? evt.plan : [];
              planEl.innerHTML = `
                <strong>Rencana Eksekusi</strong>
                <p>${escapeHtml(evt.goalSummary || '')}</p>
                <ol>${items.map((p) => `<li>${escapeHtml(p.description || '')}</li>`).join('')}</ol>
              `;
              planEl.classList.remove('hidden');
            }
          } else if (evt.type === 'patch_ready') {
            patchReadyEvent = evt;
            ws.agentStepsStatus[7] = 'running';
            renderAgentSteps();
          } else if (evt.type === 'error') {
            throw new Error(evt.error || 'Agent mengalami error.');
          }
        }
      }

      if (patchReadyEvent && Array.isArray(patchReadyEvent.patches) && patchReadyEvent.patches.length > 0) {
        appendAgentLog(`Membuka Multi-file Diff (${patchReadyEvent.patches.length} file) untuk persetujuan Anda...`);
        bridge.openMultiFileDiffModal({
          patches: patchReadyEvent.patches,
          summary: patchReadyEvent.summary || '',
          subtitle: `Agent: ${instruction.slice(0, 70)}`,
          onApply: async (selectedPatches) => {
            await applyAgentApprovedPatches({
              projectId: ws.activeProject.id,
              runId: currentRunId || patchReadyEvent.runId,
              instruction,
              selectedPatches,
              summary: patchReadyEvent.summary || ''
            });
          },
          onReject: async () => {
            ws.agentStepsStatus[7] = 'error';
            renderAgentSteps();
            appendAgentLog('Perubahan multi-file ditolak oleh user (proyek tidak dimodifikasi).');
            loadAgentRuns().catch(() => {});
          }
        });
      }
    } catch (err) {
      if (err.name === 'AbortError') {
        appendAgentLog('Agent dihentikan oleh pengguna.');
      } else {
        appendAgentLog(`Error: ${err.message}`);
        bridge.showToast(err.message || 'Agent gagal menyelesaikan tugas.', 'error');
      }
    } finally {
      setAgentRunningUI(false);
    }
  }

  async function applyAgentApprovedPatches({ projectId, runId, instruction, selectedPatches, summary }) {
    const bridge = getBridge();
    ws.agentStepsStatus[7] = 'done';
    ws.agentStepsStatus[8] = 'running';
    renderAgentSteps();

    try {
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
        body: JSON.stringify({ projectId, runId, appliedPaths })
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
  // Project Chat Panel
  // ---------------------------------------------------------------------------

  async function loadProjectConversations() {
    const bridge = getBridge();
    const host = $('ws-project-convs-list');
    if (!host || !ws.activeProject || !hasWorkspaceAccess()) return;
    try {
      const data = await bridge.apiFetch(
        `/api/conversations?projectId=${encodeURIComponent(ws.activeProject.id)}&limit=20`
      );
      const convs = Array.isArray(data.conversations) ? data.conversations : [];
      host.innerHTML = '';
      if (convs.length === 0) {
        host.innerHTML = '<p class="ws-tree-empty">Belum ada obrolan terkait proyek ini.</p>';
        return;
      }
      convs.forEach((c) => {
        const card = document.createElement('div');
        card.className = 'ws-history-item';
        card.innerHTML = `
          <div class="ws-history-info">
            <strong>${escapeHtml(c.title || 'Obrolan Proyek')}</strong>
            <span>${escapeHtml(c.updated_at || c.created_at || '')}</span>
          </div>
        `;
        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'btn-secondary small';
        openBtn.textContent = 'Buka';
        openBtn.addEventListener('click', () => {
          bridge.setProjectChatContext(ws.activeProject.id, ws.activeProject.name, ws.activeFilePath);
          bridge.selectConversation(c.id);
        });
        card.appendChild(openBtn);
        host.appendChild(card);
      });
    } catch {}
  }

  // ---------------------------------------------------------------------------
  // Command Palette (Ctrl+Shift+P)
  // ---------------------------------------------------------------------------

  function buildCommandCatalog() {
    const bridge = getBridge();
    const user = bridge?.getUser?.();
    const commands = [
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
      { id: 'agent-open', label: 'Buka Agentic Coding', group: 'Workspace', shortcut: '', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); setWorkbenchTab('agent'); $('ws-agent-input')?.focus(); } },
      { id: 'intel-open', label: 'Cari Simbol & Codebase Intelligence', group: 'Workspace', shortcut: '', action: () => { bridge.enterWorkspaceView(ws.activeProject?.id || ''); setExplorerTab('intel'); $('ws-intel-search')?.focus(); } },
      { id: 'feat-gambar', label: 'Buka Gambar & Media Lampiran', group: 'Fitur', shortcut: '', action: () => { bridge.leaveWorkspaceView(); bridge.openFeatureView('gambar'); } },
      { id: 'feat-terjadwal', label: 'Buka Audit Terjadwal', group: 'Fitur', shortcut: '', action: () => { bridge.leaveWorkspaceView(); bridge.openFeatureView('terjadwal'); } },
      { id: 'feat-pustaka', label: 'Buka Pustaka Perbaikan Kode', group: 'Fitur', shortcut: '', action: () => { bridge.leaveWorkspaceView(); bridge.openFeatureView('pustaka'); } },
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
    const q = String(query || '').trim().toLowerCase();
    const all = buildCommandCatalog();
    ws.cmdItems = q
      ? all.filter((c) => `${c.label} ${c.group}`.toLowerCase().includes(q)).slice(0, 30)
      : all.slice(0, 20);
    if (ws.cmdSelectedIndex >= ws.cmdItems.length) ws.cmdSelectedIndex = 0;

    list.innerHTML = '';
    if (ws.cmdItems.length === 0) {
      const li = document.createElement('li');
      li.className = 'history-empty';
      li.textContent = 'Tidak ada perintah atau file yang cocok.';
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
      b.classList.toggle('active', b.dataset.wsEx === tab);
    });
    ['files', 'intel', 'memory', 'history'].forEach((k) => {
      $(`ws-ex-${k}`)?.classList.toggle('hidden', k !== tab);
    });
    if (tab === 'intel') loadProjectIndex().then(() => performCodebaseSearch($('ws-intel-search')?.value || ''));
    if (tab === 'memory') loadProjectMemory();
    if (tab === 'history') {
      loadCheckpoints();
      const tabObj = ws.openTabs.find((t) => t.path === ws.activeFilePath);
      if (tabObj) loadFileVersions(tabObj.fileId, tabObj.path);
    }
  }

  function setWorkbenchTab(tab, opts = {}) {
    document.querySelectorAll('.ws-subtab[data-ws-wb]').forEach((b) => {
      b.classList.toggle('active', b.dataset.wsWb === tab);
    });
    ['preview', 'agent', 'chat'].forEach((k) => {
      $(`ws-wb-${k}`)?.classList.toggle('hidden', k !== tab);
    });
    if (tab === 'preview' && !opts.skipRender) {
      const hasMountedIframe = Boolean($('live-preview-iframe')?.getAttribute('src'));
      if (!hasMountedIframe || ws.previewStale) {
        renderLivePreviewNow();
      }
    }
    if (tab === 'chat') loadProjectConversations();
  }

  function setMobilePane(pane) {
    const body = document.querySelector('.workspace-body');
    if (body) body.setAttribute('data-active-pane', pane);
    document.querySelectorAll('.ws-mobile-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.wsPane === pane);
    });
    if (pane === 'workbench' && !$('ws-wb-preview')?.classList.contains('hidden')) {
      const hasMountedIframe = Boolean($('live-preview-iframe')?.getAttribute('src'));
      if (!hasMountedIframe || ws.previewStale) {
        renderLivePreviewNow();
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
  }

  function restoreWorkspaceLayoutPrefs() {
    try {
      const savedEx = parseInt(localStorage.getItem('ocong_ws_explorer_w') || '', 10);
      const savedWb = parseInt(localStorage.getItem('ocong_ws_workbench_w') || '', 10);
      const savedCon = parseInt(localStorage.getItem('ocong_ws_console_h') || '', 10);
      const savedLayout = localStorage.getItem('ocong_ws_layout') || 'split';
      if (Number.isFinite(savedEx) && savedEx >= 150 && savedEx <= 460) ws.explorerWidth = savedEx;
      if (Number.isFinite(savedWb) && savedWb >= 260 && savedWb <= 900) ws.workbenchWidth = savedWb;
      if (Number.isFinite(savedCon) && savedCon >= 64 && savedCon <= 380) ws.consoleHeight = savedCon;
      applyWorkspacePanelSizes();
      if (['editor', 'split', 'preview', 'focus'].includes(savedLayout)) {
        setWorkspaceLayout(savedLayout, { persist: false, skipPreviewRefresh: true });
      }
    } catch {}
  }

  function setWorkspaceLayout(mode, opts = {}) {
    const valid = ['editor', 'split', 'preview', 'focus'].includes(mode) ? mode : 'split';
    if (ws.layout && ws.layout !== 'focus' && valid === 'focus') {
      ws.prevNonFocusLayout = ws.layout;
    }
    if (ws.layout && ws.layout !== 'preview' && ws.layout !== 'focus' && valid === 'preview') {
      ws.prevNonPreviewLayout = ws.layout;
    }
    ws.layout = valid;

    const wsShell = $('workspace-shell');
    if (wsShell) {
      wsShell.classList.toggle('ws-preview-fullscreen', valid === 'preview');
    }
    $('ws-exit-preview-btn')?.classList.toggle('hidden', valid !== 'preview');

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

    if (valid === 'preview') {
      setWorkbenchTab('preview', { skipRender: true });
    }

    if ((valid === 'preview' || valid === 'split') && !opts.skipPreviewRefresh) {
      const hasMountedIframe = Boolean($('live-preview-iframe')?.getAttribute('src'));
      if (!$('ws-wb-preview')?.classList.contains('hidden') && ws.activeProject && (!hasMountedIframe || ws.previewStale)) {
        renderLivePreviewNow();
      }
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
    if (!body) return;

    const startDrag = (handle, axis, onMove) => {
      const begin = (startX, startY) => {
        wsShell?.classList.add('ws-is-resizing');
        handle.classList.add('dragging');
        const initEx = ws.explorerWidth;
        const initWb = ws.workbenchWidth;
        const initCon = ws.consoleHeight;
        const bodyRect = body.getBoundingClientRect();

        const moveHandler = (ev) => {
          const pt = ev.touches ? ev.touches[0] : ev;
          onMove({
            dx: pt.clientX - startX,
            dy: pt.clientY - startY,
            initEx,
            initWb,
            initCon,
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
        ws.explorerWidth = 220;
        applyWorkspacePanelSizes();
        try { localStorage.setItem('ocong_ws_explorer_w', '220'); } catch {}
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
        ws.consoleHeight = Math.round(Math.max(64, Math.min(380, initCon - dy)));
      });
      consoleHandle.addEventListener('dblclick', () => {
        ws.consoleHeight = 130;
        applyWorkspacePanelSizes();
        try { localStorage.setItem('ocong_ws_console_h', '130'); } catch {}
      });
      consoleHandle.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const delta = e.key === 'ArrowUp' ? 16 : -16;
          ws.consoleHeight = Math.max(64, Math.min(380, ws.consoleHeight + delta));
          applyWorkspacePanelSizes();
          try { localStorage.setItem('ocong_ws_console_h', String(ws.consoleHeight)); } catch {}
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

    restoreWorkspaceLayoutPrefs();
    initWorkspaceResizers();

    $('ws-back-chat-btn')?.addEventListener('click', () => getBridge()?.leaveWorkspaceView?.());
    $('ws-upgrade-btn')?.addEventListener('click', () => getBridge()?.openPremiumModal?.());

    $('ws-project-select')?.addEventListener('change', (e) => {
      if (e.target.value) loadProject(e.target.value);
    });
    $('ws-new-project-btn')?.addEventListener('click', promptCreateProject);
    $('ws-rename-project-btn')?.addEventListener('click', promptRenameProject);
    $('ws-delete-project-btn')?.addEventListener('click', confirmDeleteProject);

    $('ws-import-zip-btn')?.addEventListener('click', () => $('ws-zip-input')?.click());
    $('ws-empty-import-zip-btn')?.addEventListener('click', () => $('ws-zip-input')?.click());
    $('ws-zip-input')?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (f) await handleImportZip(f);
      e.target.value = '';
    });
    $('ws-export-zip-btn')?.addEventListener('click', handleExportZip);

    document.querySelectorAll('.ws-layout-btn[data-ws-layout]').forEach((btn) => {
      btn.addEventListener('click', () => setWorkspaceLayout(btn.dataset.wsLayout || 'split'));
    });

    $('ws-enter-preview-only-btn')?.addEventListener('click', () => {
      setWorkspaceLayout('preview');
    });
    $('ws-exit-preview-btn')?.addEventListener('click', () => {
      setWorkspaceLayout(ws.prevNonPreviewLayout || 'split');
    });

    $('ws-toggle-preview-btn')?.addEventListener('click', () => {
      if (ws.layout === 'editor' || ws.layout === 'focus') {
        setWorkspaceLayout('split');
      }
      setWorkbenchTab('preview');
      setMobilePane('workbench');
    });
    $('ws-cmd-palette-btn')?.addEventListener('click', openCommandPalette);

    // Subtabs & Mobile pane tabs
    document.querySelectorAll('.ws-subtab[data-ws-ex]').forEach((b) => {
      b.addEventListener('click', () => setExplorerTab(b.dataset.wsEx));
    });
    document.querySelectorAll('.ws-subtab[data-ws-wb]').forEach((b) => {
      b.addEventListener('click', () => setWorkbenchTab(b.dataset.wsWb));
    });
    document.querySelectorAll('.ws-mobile-tab').forEach((b) => {
      b.addEventListener('click', () => setMobilePane(b.dataset.wsPane));
    });

    // Explorer actions
    $('ws-new-file-btn')?.addEventListener('click', () => promptCreateFile(''));
    $('ws-empty-new-file-btn')?.addEventListener('click', () => promptCreateFile(''));
    $('ws-new-folder-btn')?.addEventListener('click', promptCreateFolder);
    $('ws-refresh-files-btn')?.addEventListener('click', () => {
      if (ws.activeProject) loadProject(ws.activeProject.id);
    });

    // Codebase Intelligence search
    let intelTimer = null;
    $('ws-intel-search')?.addEventListener('input', (e) => {
      clearTimeout(intelTimer);
      intelTimer = setTimeout(() => performCodebaseSearch(e.target.value), 200);
    });
    $('ws-intel-reindex-btn')?.addEventListener('click', async () => {
      await loadProjectIndex();
      await performCodebaseSearch($('ws-intel-search')?.value || '');
      getBridge()?.showToast?.('Index codebase diperbarui.', 'success');
    });

    // Project Memory form
    $('ws-memory-form')?.addEventListener('submit', saveProjectMemory);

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
      });
    });

    // Editor toolbar actions
    $('ws-save-file-btn')?.addEventListener('click', () => saveActiveFile(false));
    $('ws-find-replace-btn')?.addEventListener('click', () => {
      if (ws.editor && typeof ws.editor.openSearch === 'function') {
        ws.editor.openSearch();
      } else {
        getBridge()?.showToast?.('Gunakan Ctrl+F pada browser untuk mencari di fallback editor.', 'info');
      }
    });
    $('ws-copy-file-btn')?.addEventListener('click', async () => {
      const tab = ws.openTabs.find((t) => t.path === ws.activeFilePath);
      if (!tab) return;
      await getBridge()?.copyToClipboard?.(tab.draftContent);
      getBridge()?.showToast?.(`Isi "${tab.path}" disalin.`, 'success');
    });
    $('ws-download-file-btn')?.addEventListener('click', () => {
      const tab = ws.openTabs.find((t) => t.path === ws.activeFilePath);
      if (!tab) return;
      const name = tab.path.includes('/') ? tab.path.slice(tab.path.lastIndexOf('/') + 1) : tab.path;
      getBridge()?.downloadTextFile?.(name, tab.draftContent);
    });
    $('ws-entry-file-btn')?.addEventListener('click', async () => {
      const bridge = getBridge();
      if (!ws.activeProject || !ws.activeFilePath) return;
      try {
        const data = await bridge.apiFetch(`/api/projects/${encodeURIComponent(ws.activeProject.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ entry_file: ws.activeFilePath })
        });
        ws.activeProject = data.project;
        ws.previewEntry = ws.activeFilePath;
        renderPreviewEntryOptions();
        renderLivePreviewNow();
        bridge.showToast(`Entry file diubah ke "${ws.activeFilePath}".`, 'success');
      } catch (err) {
        bridge.showToast(err.message || 'Gagal mengubah entry file.', 'error');
      }
    });

    // Ctrl+S inside workspace saves active file; Escape exits Focus Mode
    document.addEventListener('keydown', (e) => {
      const wsShell = $('workspace-shell');
      if (!wsShell || wsShell.classList.contains('hidden')) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveActiveFile(false);
        return;
      }

      if (e.key === 'Escape' && (ws.layout === 'focus' || ws.layout === 'preview')) {
        const anyModalOpen = Array.from(document.querySelectorAll('.modal-backdrop')).some(
          (m) => !m.classList.contains('hidden')
        );
        if (!anyModalOpen) {
          setWorkspaceLayout(
            ws.layout === 'preview'
              ? (ws.prevNonPreviewLayout || 'split')
              : (ws.prevNonFocusLayout || 'split')
          );
        }
      }
    });

    // Live Preview controls + isolated iframe postMessage listener
    $('ws-preview-entry')?.addEventListener('change', (e) => {
      ws.previewEntry = e.target.value;
      renderLivePreviewNow();
    });
    $('ws-php-run-btn')?.addEventListener('click', renderLivePreviewNow);
    $('ws-php-query')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        renderLivePreviewNow();
      }
    });
    document.querySelectorAll('.ws-vp-btn').forEach((btn) => {
      btn.addEventListener('click', () => setPreviewViewport(btn.dataset.vp || 'desktop'));
    });
    $('ws-preview-refresh-btn')?.addEventListener('click', renderLivePreviewNow);
    $('ws-preview-console-clear')?.addEventListener('click', () => {
      const host = $('ws-preview-console');
      if (host) host.innerHTML = '';
    });

    window.addEventListener('message', (event) => {
      const iframe = $('live-preview-iframe');
      if (!iframe || event.source !== iframe.contentWindow) return;
      const data = event.data;
      if (data && data.source === 'ocong-live-preview') {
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
    });

    // Agentic Coding controls
    $('ws-agent-start-btn')?.addEventListener('click', () => runAgenticTask());
    $('ws-agent-stop-btn')?.addEventListener('click', () => {
      if (ws.agentAbort) ws.agentAbort.abort();
    });
    $('ws-agent-retry-btn')?.addEventListener('click', () => {
      if (ws.agentLastInstruction) runAgenticTask(ws.agentLastInstruction);
    });
    $('ws-agent-rollback-btn')?.addEventListener('click', () => {
      const cpId = ws.agentLastCheckpointId || ws.checkpoints[0]?.id;
      if (!cpId) {
        getBridge()?.showToast?.('Belum ada checkpoint untuk di-rollback.', 'info');
        return;
      }
      rollbackToCheckpoint(cpId, 'Checkpoint Terakhir');
    });

    // Project Chat panel
    $('ws-chat-open-main-btn')?.addEventListener('click', () => {
      const bridge = getBridge();
      const prompt = $('ws-chat-prompt')?.value?.trim() || '';
      if (ws.activeProject) {
        bridge.setProjectChatContext(ws.activeProject.id, ws.activeProject.name, ws.activeFilePath);
      }
      bridge.startNewChat(false);
      if (prompt) bridge.focusChatInput(prompt);
    });

    // Command Palette input & keyboard nav
    $('cmd-palette-input')?.addEventListener('input', (e) => {
      ws.cmdSelectedIndex = 0;
      renderCommandPaletteList(e.target.value);
    });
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
    });

    renderAgentSteps();
  }

  window.OcongWorkspace = {
    async open(projectId = '') {
      bindWorkspaceEvents();
      renderWorkspaceAccessState();
      if (!hasWorkspaceAccess()) return;
      if (projectId && projectId === ws.activeProject?.id && ws.files.length > 0) {
        renderAllWorkspacePanels();
        const hasMountedIframe = Boolean($('live-preview-iframe')?.getAttribute('src'));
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
    onLayoutResize() {
      requestAnimationFrame(() => {
        ws.editor?.view?.requestMeasure?.();
      });
    },
    openCommandPalette() {
      bindWorkspaceEvents();
      openCommandPalette();
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindWorkspaceEvents);
  } else {
    bindWorkspaceEvents();
  }
})();
