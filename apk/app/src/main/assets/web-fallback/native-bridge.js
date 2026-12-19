// Chat Ocong — Secure Hybrid Native Android Bridge Client & Dynamic Platform Controller
// Zero sensitive tokens stored in JS globals or localStorage.
// Handshake nonce is injected exclusively into the main frame by the trusted Android host
// and sealed inside this IIFE closure.
(function (global) {
  'use strict';

  const CONFIG = global.CHAT_OCONG_CONFIG || {};
  const CONFIG_CACHE_KEY = 'ocong_app_platform_config_v1';
  const HYBRID_REQUESTED_WITH = 'ChatOcong-Hybrid';

  const BLOCKED_STORAGE_KEY_PATTERN =
    /(token|jwt|secret|password|passwd|cookie|session|apikey|api_key|auth|credential|private|bearer|refresh)/i;

  const ALLOWED_INBOUND_EVENTS = new Set([
    'voice:state',
    'voice:partial',
    'voice:result',
    'voice:error',
    'app:back-pressed',
    'app:exit-preview-fullscreen',
    'app:deep-link',
    'app:resume',
    'share:incoming',
    'github:oauth-callback',
    'network:changed',
    'ui:update-ready',
    'ui:update-status',
    'apk:update-status',
    'theme:system-changed',
    'auth:session-changed'
  ]);

  let sessionNonce = '';
  let handshakeReady = false;
  let hostMeta = {
    platform: 'web',
    nativeVersionCode: 0,
    nativeVersionName: '',
    uiVersion: String(CONFIG.UI_VERSION || ''),
    apiVersion: String(CONFIG.API_VERSION || '2.0.0'),
    featureCompatVersion: Number(CONFIG.FEATURE_COMPAT_VERSION || 2),
    capabilities: new Set(),
    webOrigin: String(CONFIG.OFFICIAL_WEB_ORIGIN || 'https://chat-ocongai.netlify.app'),
    apiBaseUrl: String(CONFIG.API_BASE_URL || ''),
    uiSource: 'web',
    isDarkTheme: true
  };

  let rpcCounter = 0;
  const pendingRpc = new Map();
  const handshakeWaiters = [];
  const queuedEvents = [];
  const listeners = new Map();
  let uiReadyNotified = false;
  let currentPlatformConfig = null;
  let pendingDeepLinks = [];
  let pendingShares = [];
  let pendingUpdateInfo = null;
  let lastOfflineState = typeof navigator !== 'undefined' ? navigator.onLine === false : false;

  function hasNativeHostTransport() {
    try {
      return Boolean(
        global.OcongNativeHost && typeof global.OcongNativeHost.postMessage === 'function'
      );
    } catch {
      return false;
    }
  }

  function isNative() {
    return handshakeReady || hasNativeHostTransport() || global.__OCONG_NATIVE_RUNTIME__ === true;
  }

  function hasCapability(name) {
    if (!isNative()) return false;
    if (!name) return false;
    return hostMeta.capabilities.has(String(name));
  }

  function getApiBaseUrl() {
    if (isNative() && hostMeta.apiBaseUrl) return hostMeta.apiBaseUrl;
    return String(CONFIG.API_BASE_URL || '');
  }

  function buildAuthFetchOptions(baseOptions = {}, bearerToken = '') {
    const headers = new Headers(baseOptions.headers || {});
    const nativeMode = isNative();
    if (nativeMode) {
      headers.delete('Authorization');
      headers.set('X-Ocong-Auth-Mode', 'cookie');
      headers.set('X-Ocong-Platform', 'android-hybrid');
      if (hostMeta.nativeVersionCode > 0) {
        headers.set('X-Ocong-Native-Version', String(hostMeta.nativeVersionCode));
      }
      if (!headers.has('X-Requested-With')) {
        headers.set('X-Requested-With', HYBRID_REQUESTED_WITH);
      }
      return {
        ...baseOptions,
        headers,
        credentials: 'include'
      };
    }
    if (bearerToken && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${bearerToken}`);
    }
    return {
      ...baseOptions,
      headers
    };
  }

  function applyXhrAuth(xhr, bearerToken = '') {
    if (!xhr) return;
    if (isNative()) {
      xhr.withCredentials = true;
      xhr.setRequestHeader('X-Ocong-Auth-Mode', 'cookie');
      xhr.setRequestHeader('X-Ocong-Platform', 'android-hybrid');
      if (hostMeta.nativeVersionCode > 0) {
        xhr.setRequestHeader('X-Ocong-Native-Version', String(hostMeta.nativeVersionCode));
      }
      xhr.setRequestHeader('X-Requested-With', HYBRID_REQUESTED_WITH);
      return;
    }
    if (bearerToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${bearerToken}`);
    }
  }

  function waitForHandshake(timeoutMs = 3000) {
    if (handshakeReady) return Promise.resolve(true);
    if (!hasNativeHostTransport()) return Promise.resolve(false);
    return new Promise((resolve) => {
      const timer = global.setTimeout(() => {
        const idx = handshakeWaiters.indexOf(onReady);
        if (idx >= 0) handshakeWaiters.splice(idx, 1);
        resolve(handshakeReady);
      }, timeoutMs);
      function onReady() {
        global.clearTimeout(timer);
        resolve(true);
      }
      handshakeWaiters.push(onReady);
    });
  }

  function invoke(method, params = {}, timeoutMs = 20000) {
    const cleanMethod = String(method || '').trim();
    if (!cleanMethod || !/^[a-zA-Z0-9_]+\.[a-zA-Z0-9_]+$/.test(cleanMethod)) {
      return Promise.reject(new Error('Nama method native bridge tidak valid.'));
    }
    if (!hasNativeHostTransport()) {
      return Promise.reject(new Error('Native Android host tidak tersedia.'));
    }

    const execute = () =>
      new Promise((resolve, reject) => {
        if (!handshakeReady || !sessionNonce) {
          reject(new Error('Handshake native bridge belum terverifikasi.'));
          return;
        }
        const id = `rpc_${Date.now()}_${++rpcCounter}`;
        const timer = global.setTimeout(() => {
          pendingRpc.delete(id);
          reject(new Error(`Timeout memanggil bridge native (${cleanMethod}).`));
        }, Math.max(1000, Math.min(timeoutMs, 180000)));

        pendingRpc.set(id, { resolve, reject, timer, method: cleanMethod });
        try {
          const envelope = JSON.stringify({
            id,
            nonce: sessionNonce,
            method: cleanMethod,
            params: params && typeof params === 'object' ? params : {}
          });
          global.OcongNativeHost.postMessage(envelope);
        } catch (err) {
          global.clearTimeout(timer);
          pendingRpc.delete(id);
          reject(new Error(err?.message || 'Gagal mengirim pesan ke native host.'));
        }
      });

    if (!handshakeReady) {
      return waitForHandshake(3000).then((ok) => {
        if (!ok) throw new Error('Native host belum menyelesaikan handshake.');
        return execute();
      });
    }
    return execute();
  }

  function emitEvent(eventName, detail) {
    const set = listeners.get(eventName);
    if (set && set.size > 0) {
      for (const fn of Array.from(set)) {
        try {
          fn(detail);
        } catch {
          // Isolate listener errors
        }
      }
    }
    try {
      global.dispatchEvent(new CustomEvent(`ocong:${eventName}`, { detail }));
    } catch {
      // Ignore CustomEvent issues
    }
  }

  function on(eventName, handler) {
    if (typeof handler !== 'function') return () => {};
    const key = String(eventName || '');
    if (!listeners.has(key)) listeners.set(key, new Set());
    listeners.get(key).add(handler);
    return () => {
      const set = listeners.get(key);
      if (set) set.delete(handler);
    };
  }

  function handleHostEnvelope(rawPayload) {
    if (!rawPayload || typeof rawPayload !== 'object') return;
    if (!handshakeReady || !sessionNonce || rawPayload.nonce !== sessionNonce) return;

    if (rawPayload.type === 'response' && rawPayload.id) {
      const entry = pendingRpc.get(String(rawPayload.id));
      if (!entry) return;
      pendingRpc.delete(String(rawPayload.id));
      global.clearTimeout(entry.timer);
      if (rawPayload.ok) {
        entry.resolve(rawPayload.data ?? null);
      } else {
        const err = new Error(String(rawPayload.error || 'Permintaan native ditolak.'));
        err.code = String(rawPayload.code || 'NATIVE_ERROR');
        entry.reject(err);
      }
      return;
    }

    if (rawPayload.type === 'event') {
      const eventName = String(rawPayload.event || '');
      if (!ALLOWED_INBOUND_EVENTS.has(eventName)) return;
      const data = rawPayload.data && typeof rawPayload.data === 'object' ? rawPayload.data : {};
      handleInternalHostEvent(eventName, data);
      if (uiReadyNotified || eventName === 'app:back-pressed' || eventName === 'app:exit-preview-fullscreen' || eventName.startsWith('voice:') || eventName === 'network:changed') {
        emitEvent(eventName, data);
      } else {
        queuedEvents.push({ eventName, data });
      }
    }
  }

  function base64ToFile(base64, filename = 'attachment', mimeType = 'application/octet-stream') {
    const clean = String(base64 || '').replace(/^data:[^;]+;base64,/, '');
    const binary = atob(clean);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new File([bytes], String(filename || 'attachment'), {
      type: String(mimeType || 'application/octet-stream')
    });
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const idx = res.indexOf(',');
        resolve(idx >= 0 ? res.slice(idx + 1) : res);
      };
      reader.onerror = () => reject(new Error('Gagal membaca data file.'));
      reader.readAsDataURL(blob);
    });
  }

  function ensureSafeStorageKey(key) {
    const clean = String(key || '').trim();
    if (!clean || clean.length > 64 || !/^[a-zA-Z0-9._-]+$/.test(clean)) {
      throw new Error('Kunci penyimpanan tidak valid.');
    }
    if (BLOCKED_STORAGE_KEY_PATTERN.test(clean)) {
      throw new Error('Token atau data sensitif tidak boleh disimpan lewat bridge JavaScript.');
    }
    return clean;
  }

  // -------------------------------------------------------------------------
  // Host Banners (APK update required, Remote UI update ready, Offline notice)
  // -------------------------------------------------------------------------
  function ensureBannerHost() {
    if (!document || !document.body) return null;
    let host = document.getElementById('ocong-hybrid-banner-stack');
    if (!host) {
      host = document.createElement('div');
      host.id = 'ocong-hybrid-banner-stack';
      host.className = 'ocong-hybrid-banner-stack';
      host.setAttribute('aria-live', 'polite');
      document.body.prepend(host);
    }
    return host;
  }

  function renderBanners() {
    const host = ensureBannerHost();
    if (!host) return;
    host.textContent = '';

    const compat = currentPlatformConfig?.compatibility;
    const apkUpdate = currentPlatformConfig?.apkUpdate;
    if (isNative() && compat && (compat.requiresApkUpdate || compat.apkUpdateRecommended)) {
      const bar = document.createElement('div');
      bar.className = `ocong-hybrid-banner ${compat.requiresApkUpdate ? 'is-danger' : 'is-warn'}`;
      const msg = document.createElement('span');
      msg.className = 'ocong-hybrid-banner-text';
      msg.textContent = compat.reason || `Update APK Chat Ocong ke versi ${apkUpdate?.minVersionName || 'terbaru'}.`;
      bar.appendChild(msg);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ocong-hybrid-banner-btn';
      btn.textContent = 'Update APK';
      btn.addEventListener('click', () => {
        if (hasCapability('apkUpdate')) {
          api.app.installApkUpdate().catch(() => {
            if (apkUpdate?.downloadUrl) api.app.openExternalUrl(apkUpdate.downloadUrl).catch(() => {});
          });
        } else if (apkUpdate?.downloadUrl) {
          api.app.openExternalUrl(apkUpdate.downloadUrl).catch(() => {});
        }
      });
      bar.appendChild(btn);
      host.appendChild(bar);
    }

    if (isNative() && pendingUpdateInfo && pendingUpdateInfo.version) {
      const bar = document.createElement('div');
      bar.className = 'ocong-hybrid-banner is-info';
      const msg = document.createElement('span');
      msg.className = 'ocong-hybrid-banner-text';
      msg.textContent = `Pembaruan tampilan UI v${pendingUpdateInfo.version} siap diterapkan.`;
      bar.appendChild(msg);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ocong-hybrid-banner-btn';
      btn.textContent = 'Muat Ulang';
      btn.addEventListener('click', () => {
        api.app.applyUiUpdate().catch(() => global.location.reload());
      });
      bar.appendChild(btn);
      host.appendChild(bar);
    }

    if (lastOfflineState && isNative()) {
      const bar = document.createElement('div');
      bar.className = 'ocong-hybrid-banner is-offline';
      const msg = document.createElement('span');
      msg.className = 'ocong-hybrid-banner-text';
      msg.textContent = 'Mode offline aktif. Menampilkan antarmuka tersimpan terakhir.';
      bar.appendChild(msg);

      if (hasCapability('localWorkspace')) {
        const localBtn = document.createElement('button');
        localBtn.type = 'button';
        localBtn.className = 'ocong-hybrid-banner-btn';
        localBtn.textContent = 'Workspace Lokal';
        localBtn.addEventListener('click', () => {
          api.localWorkspace.openNative().catch(() => {});
        });
        bar.appendChild(localBtn);
      }

      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'ocong-hybrid-banner-btn is-secondary';
      retryBtn.textContent = 'Coba Lagi';
      retryBtn.addEventListener('click', () => {
        global.location.reload();
      });
      bar.appendChild(retryBtn);
      host.appendChild(bar);
    }
  }

  function applyDynamicNavigation(config) {
    if (!config || !Array.isArray(config.navigation)) return;
    const navContainer = document.querySelector('.sidebar-nav');
    if (!navContainer) return;
    const ordered = [...config.navigation].sort((a, b) => Number(a.order || 0) - Number(b.order || 0));
    for (const item of ordered) {
      const id = String(item.id || '').trim();
      if (!/^[a-z0-9_-]{1,32}$/i.test(id)) continue;
      const btn = navContainer.querySelector(`button[data-feature="${id}"]`);
      if (!btn) continue;
      btn.classList.toggle('hidden', item.visible === false);
      btn.setAttribute('aria-hidden', item.visible === false ? 'true' : 'false');
      if (item.label && typeof item.label === 'string') {
        const labelSpan = btn.querySelector('.nav-label, span');
        if (labelSpan && labelSpan.children.length === 0) {
          labelSpan.textContent = item.label.trim();
        }
      }
      if (Number.isFinite(Number(item.order))) {
        btn.style.order = String(Math.floor(Number(item.order)));
      }
    }
  }

  function readCachedPlatformConfig() {
    try {
      const raw = global.localStorage.getItem(CONFIG_CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  async function loadDynamicConfig() {
    const cached = readCachedPlatformConfig();
    if (cached && !currentPlatformConfig) {
      currentPlatformConfig = cached;
      applyDynamicNavigation(cached);
      renderBanners();
    }
    try {
      const params = new URLSearchParams({
        platform: isNative() ? 'android-hybrid' : 'web',
        nativeVersionCode: String(hostMeta.nativeVersionCode || 0),
        nativeVersionName: String(hostMeta.nativeVersionName || ''),
        uiVersion: String(hostMeta.uiVersion || CONFIG.UI_VERSION || ''),
        capabilities: Array.from(hostMeta.capabilities).join(',')
      });
      const base = getApiBaseUrl();
      const url = `${base}/api/app/config?${params.toString()}`;
      const res = await fetch(url, buildAuthFetchOptions({ method: 'GET' }));
      if (!res.ok) return currentPlatformConfig;
      const data = await res.json();
      if (data && data.ok) {
        currentPlatformConfig = data;
        try {
          global.localStorage.setItem(CONFIG_CACHE_KEY, JSON.stringify(data));
        } catch {
          // Ignore quota errors
        }
        applyDynamicNavigation(data);
        renderBanners();
        emitEvent('config:updated', data);
        global.dispatchEvent(new CustomEvent('ocong:config-updated', { detail: data }));
      }
    } catch {
      // Keep last cached config offline
    }
    return currentPlatformConfig;
  }

  // -------------------------------------------------------------------------
  // Deep Link, Incoming Share, and Android Hardware Back Routing
  // -------------------------------------------------------------------------
  function processDeepLink(payload, fromFlush = false) {
    const bridge = global.ChatOcongBridge;
    if (!bridge || !uiReadyNotified) {
      if (pendingDeepLinks.length < 5) pendingDeepLinks.push(payload);
      return;
    }
    const rawUrl = String(payload?.url || '').trim();
    if (!rawUrl) return;
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return;
    }
    const isCustom = parsed.protocol === 'chatocong:';
    const isOfficial = parsed.origin === String(CONFIG.OFFICIAL_WEB_ORIGIN || 'https://chat-ocongai.netlify.app');
    if (!isCustom && !isOfficial) return;

    const host = isCustom ? String(parsed.hostname || '').toLowerCase() : '';
    const pathname = String(parsed.pathname || '/').replace(/^\/+|\/+$/g, '').toLowerCase();
    const target = host || pathname.split('/')[0] || '';

    if (target === 'github-oauth-callback') {
      emitEvent('github:oauth-callback', {
        status: parsed.searchParams.get('status') || '',
        login: parsed.searchParams.get('login') || '',
        error: parsed.searchParams.get('error') || parsed.searchParams.get('message') || ''
      });
      return;
    }

    const shareParam = parsed.searchParams.get('share') || (target === 'share' ? parsed.searchParams.get('token') : '');
    if (shareParam && /^[a-zA-Z0-9_-]{16,100}$/.test(shareParam) && typeof bridge.loadSharedConversation === 'function') {
      bridge.loadSharedConversation(shareParam);
      return;
    }

    if (!bridge.isAuthenticated?.()) {
      if (!fromFlush && pendingDeepLinks.length < 5) pendingDeepLinks.push(payload);
      return;
    }

    if (target === 'workspace') {
      const pid = parsed.searchParams.get('projectId') || '';
      bridge.enterWorkspaceView?.(pid);
    } else if (target === 'plugins' || target === 'plugin' || target === 'extensions') {
      bridge.openFeatureView?.('plugin');
    } else if (target === 'mcp') {
      bridge.openFeatureView?.('mcp');
    } else if (target === 'settings') {
      bridge.openModal?.('settings-modal');
    } else if (target === 'chat') {
      const convId = parsed.searchParams.get('id') || parsed.searchParams.get('conversationId') || '';
      const prompt = parsed.searchParams.get('prompt') || '';
      if (convId && typeof bridge.selectConversation === 'function') {
        bridge.selectConversation(convId);
      } else if (prompt) {
        bridge.focusChatInput?.(prompt);
      } else {
        bridge.startNewChat?.(false);
      }
    }
  }

  function processIncomingShare(payload) {
    const bridge = global.ChatOcongBridge;
    if (!bridge || !uiReadyNotified || !bridge.isAuthenticated?.()) {
      pendingShares.push(payload);
      return;
    }
    const text = String(payload?.text || '').trim();
    const subject = String(payload?.subject || '').trim();
    const combined = [subject, text].filter(Boolean).join('\n');
    if (combined) {
      bridge.focusChatInput?.(combined);
    }
    if (Array.isArray(payload?.files) && payload.files.length > 0 && typeof bridge.processUploadedFiles === 'function') {
      const files = [];
      for (const item of payload.files) {
        if (!item?.dataBase64) continue;
        try {
          files.push(base64ToFile(item.dataBase64, item.name || 'shared-file', item.mimeType || 'application/octet-stream'));
        } catch {
          // Skip invalid attachment
        }
      }
      if (files.length > 0) {
        bridge.processUploadedFiles(files);
      }
    }
  }

  function handleInternalHostEvent(eventName, data) {
    if (eventName === 'app:back-pressed') {
      const requestId = String(data.requestId || '');
      let handled = false;
      try {
        handled = Boolean(global.ChatOcongBridge?.handleHardwareBack?.());
      } catch {
        handled = false;
      }
      if (hasNativeHostTransport() && handshakeReady) {
        invoke('app.notifyBackHandled', { requestId, handled }, 3000).catch(() => {});
      }
      return;
    }
    if (eventName === 'app:exit-preview-fullscreen') {
      try {
        global.OcongWorkspace?.exitPreviewFullscreen?.();
      } catch {
        // Ignore exit handler failure
      }
      return;
    }
    if (eventName === 'network:changed') {
      lastOfflineState = data.online === false;
      renderBanners();
      if (!lastOfflineState) {
        loadDynamicConfig().catch(() => {});
      }
      return;
    }
    if (eventName === 'ui:update-ready') {
      pendingUpdateInfo = {
        version: String(data.version || ''),
        uiVersion: String(data.version || '')
      };
      renderBanners();
      return;
    }
    if (eventName === 'app:deep-link') {
      processDeepLink(data);
      return;
    }
    if (eventName === 'share:incoming') {
      processIncomingShare(data);
      return;
    }
  }

  // -------------------------------------------------------------------------
  // Public Frozen API (window.OcongHybrid)
  // -------------------------------------------------------------------------
  const api = {
    isNative,
    isReady: () => handshakeReady,
    hasCapability,
    getApiBaseUrl,
    getHostInfo: () => ({
      platform: hostMeta.platform,
      nativeVersionCode: hostMeta.nativeVersionCode,
      nativeVersionName: hostMeta.nativeVersionName,
      uiVersion: hostMeta.uiVersion,
      apiVersion: hostMeta.apiVersion,
      featureCompatVersion: hostMeta.featureCompatVersion,
      uiSource: hostMeta.uiSource,
      capabilities: Array.from(hostMeta.capabilities)
    }),
    getFeatureConfig: () => currentPlatformConfig,
    isFeatureEnabled: (featureId) => {
      if (!currentPlatformConfig || !currentPlatformConfig.flags) return true;
      return currentPlatformConfig.flags[featureId] !== false;
    },
    buildAuthFetchOptions,
    applyXhrAuth,
    base64ToFile,
    blobToBase64,
    invoke,
    on,
    loadDynamicConfig,

    camera: {
      async capture(mode = 'photo') {
        const cleanMode = mode === 'video' ? 'video' : 'photo';
        const res = await invoke('camera.capture', { mode: cleanMode }, 180000);
        if (!res || res.cancelled) return null;
        return base64ToFile(res.dataBase64, res.name || (cleanMode === 'video' ? 'video.mp4' : 'photo.jpg'), res.mimeType);
      }
    },

    photoPicker: {
      async pick(options = {}) {
        const res = await invoke('photoPicker.pick', {
          multiple: Boolean(options.multiple),
          mediaType: options.mediaType === 'video' ? 'video' : (options.mediaType === 'all' ? 'all' : 'image')
        }, 120000);
        const list = Array.isArray(res?.files) ? res.files : [];
        return list.filter((f) => f?.dataBase64).map((f) => base64ToFile(f.dataBase64, f.name, f.mimeType));
      }
    },

    filePicker: {
      async pick(options = {}) {
        const res = await invoke('filePicker.pick', {
          multiple: Boolean(options.multiple),
          accept: String(options.accept || '*/*')
        }, 120000);
        const list = Array.isArray(res?.files) ? res.files : [];
        return list.filter((f) => f?.dataBase64).map((f) => base64ToFile(f.dataBase64, f.name, f.mimeType));
      }
    },

    voice: {
      start: (locale = '') => invoke('voice.start', { locale: String(locale || '') }, 10000),
      stop: () => invoke('voice.stop', {}, 5000),
      cancel: () => invoke('voice.cancel', {}, 5000),
      isAvailable: () => invoke('voice.isAvailable', {}, 5000)
    },

    localWorkspace: {
      listProjects: () => invoke('localWorkspace.listProjects', {}, 15000),
      createProject: (name, template = 'web') => invoke('localWorkspace.createProject', { name, template }, 15000),
      renameProject: (projectId, name) => invoke('localWorkspace.renameProject', { projectId, name }, 15000),
      setEntryFile: (projectId, entryFile) => invoke('localWorkspace.setEntryFile', { projectId, entryFile }, 15000),
      deleteProject: (projectId) => invoke('localWorkspace.deleteProject', { projectId }, 15000),
      listFiles: (projectId) => invoke('localWorkspace.listFiles', { projectId }, 15000),
      readFile: (projectId, path) => invoke('localWorkspace.readFile', { projectId, path }, 15000),
      saveFile: (projectId, path, content) => invoke('localWorkspace.saveFile', { projectId, path, content }, 20000),
      createFile: (projectId, path, content = '') => invoke('localWorkspace.createFile', { projectId, path, content }, 15000),
      renameFile: (projectId, oldPath, newPath) => invoke('localWorkspace.renameFile', { projectId, oldPath, newPath }, 15000),
      duplicateFile: (projectId, path, newPath) => invoke('localWorkspace.duplicateFile', { projectId, path, newPath }, 15000),
      deleteFile: (projectId, path) => invoke('localWorkspace.deleteFile', { projectId, path }, 15000),
      renameFolder: (projectId, oldFolder, newFolder) => invoke('localWorkspace.renameFolder', { projectId, oldFolder, newFolder }, 20000),
      deleteFolder: (projectId, folderPath) => invoke('localWorkspace.deleteFolder', { projectId, folderPath }, 20000),
      openSafFolder: (options = {}) => invoke('localWorkspace.openSafFolder', {
        name: options.name ? String(options.name) : '',
        linkLiveSaf: options.linkLiveSaf !== false
      }, 180000),
      relinkSafFolder: (projectId) => invoke('localWorkspace.relinkSafFolder', { projectId }, 180000),
      syncFromSaf: (projectId) => invoke('localWorkspace.syncFromSaf', { projectId }, 120000),
      exportToSafFolder: (projectId) => invoke('localWorkspace.exportToSafFolder', { projectId }, 180000),
      exportZip: (projectId) => invoke('localWorkspace.exportZip', { projectId }, 60000),
      openNative: () => invoke('localWorkspace.openNative', {}, 5000)
    },

    secureStorage: {
      set: (key, value) => invoke('secureStorage.set', { key: ensureSafeStorageKey(key), value: String(value ?? '') }, 5000),
      get: (key) => invoke('secureStorage.get', { key: ensureSafeStorageKey(key) }, 5000),
      remove: (key) => invoke('secureStorage.remove', { key: ensureSafeStorageKey(key) }, 5000),
      has: (key) => invoke('secureStorage.has', { key: ensureSafeStorageKey(key) }, 5000)
    },

    notifications: {
      show: (title, body, options = {}) => invoke('notifications.show', {
        title: String(title || 'Chat Ocong'),
        body: String(body || ''),
        channel: String(options.channel || 'general'),
        deepLink: String(options.deepLink || '')
      }, 5000),
      hasPermission: () => invoke('notifications.hasPermission', {}, 5000),
      requestPermission: () => invoke('notifications.requestPermission', {}, 60000)
    },

    clipboard: {
      writeText: (text) => invoke('clipboard.writeText', { text: String(text ?? '') }, 5000),
      readText: () => invoke('clipboard.readText', {}, 5000)
    },

    share: {
      text: (payload = {}) => invoke('share.text', {
        title: String(payload.title || 'Chat Ocong'),
        text: String(payload.text || '')
      }, 10000)
    },

    terminal: {
      execute: (projectId, command) => invoke('terminal.execute', {
        projectId: String(projectId || ''),
        command: String(command || '')
      }, 30000),
      openNative: () => invoke('terminal.openNative', {}, 5000)
    },

    auth: {
      prepareSession: async () => {
        if (!hasNativeHostTransport()) return { hasNativeSession: false, cachedUser: null };
        const ok = await waitForHandshake(3000);
        if (!ok) return { hasNativeSession: false, cachedUser: null };
        return invoke('auth.prepareSession', {}, 10000);
      },
      getStatus: () => invoke('auth.getStatus', {}, 5000),
      signInWithGoogle: (options = {}) => invoke('auth.signInWithGoogle', {
        mode: options.mode === 'register' ? 'register' : 'login',
        intent: options.intent === 'link' ? 'link' : 'login'
      }, 120000),
      completeGoogleLink: (password) => invoke('auth.completeGoogleLink', {
        password: String(password || '')
      }, 30000),
      syncSession: (user) => {
        if (!hasNativeHostTransport() || !handshakeReady) return Promise.resolve({ ok: false });
        // Only send non-sensitive public profile metadata to native host (never tokens/passwords).
        const safeUser = user ? {
          id: user.id ?? null,
          email: String(user.email || ''),
          username: String(user.username || ''),
          plan: String(user.plan || 'free'),
          avatarUrl: String(user.avatarUrl || user.avatar_url || ''),
          isAdmin: Boolean(user.isAdminSession || user.is_admin)
        } : null;
        return invoke('auth.syncSession', { user: safeUser }, 5000).catch(() => ({ ok: false }));
      },
      logout: () => {
        if (!hasNativeHostTransport()) return Promise.resolve({ ok: true });
        return invoke('auth.logout', {}, 10000).catch(() => ({ ok: false }));
      }
    },

    app: {
      getInfo: () => invoke('app.getInfo', {}, 5000),
      markUiReady: () => {
        uiReadyNotified = true;
        if (hasNativeHostTransport()) {
          invoke('app.markUiReady', { uiVersion: String(CONFIG.UI_VERSION || '') }, 5000).catch(() => {});
        }
        while (queuedEvents.length > 0) {
          const item = queuedEvents.shift();
          emitEvent(item.eventName, item.data);
        }
        while (pendingDeepLinks.length > 0) {
          processDeepLink(pendingDeepLinks.shift());
        }
        while (pendingShares.length > 0) {
          processIncomingShare(pendingShares.shift());
        }
        renderBanners();
      },
      flushPendingActions: () => {
        const links = pendingDeepLinks.splice(0, pendingDeepLinks.length);
        for (const l of links) processDeepLink(l, true);
        const shares = pendingShares.splice(0, pendingShares.length);
        for (const s of shares) processIncomingShare(s);
      },
      checkUiUpdate: () => invoke('app.checkUiUpdate', {}, 60000),
      applyUiUpdate: () => invoke('app.applyUiUpdate', {}, 10000),
      checkApkUpdate: () => invoke('app.checkApkUpdate', {}, 30000),
      installApkUpdate: () => invoke('app.installApkUpdate', {}, 30000),
      openExternalUrl: (url) => invoke('app.openExternalUrl', { url: String(url || '') }, 10000),
      downloadFile: async (filename, content, mimeType = 'text/plain;charset=utf-8') => {
        const blob = new Blob([content], { type: mimeType });
        const dataBase64 = await blobToBase64(blob);
        return invoke('app.downloadBase64', { filename: String(filename || 'download.txt'), mimeType, dataBase64 }, 60000);
      },
      downloadBlob: async (filename, blob, mimeType = '') => {
        const dataBase64 = await blobToBase64(blob);
        return invoke('app.downloadBase64', {
          filename: String(filename || 'download.bin'),
          mimeType: String(mimeType || blob.type || 'application/octet-stream'),
          dataBase64
        }, 60000);
      },
      setTheme: (theme) => {
        if (!hasNativeHostTransport() || !handshakeReady) return Promise.resolve();
        return invoke('app.setTheme', { theme: theme === 'light' ? 'light' : 'dark' }, 3000).catch(() => {});
      },
      setPreviewFullscreen: (active) => {
        if (!hasNativeHostTransport() || !handshakeReady) return Promise.resolve();
        return invoke('app.setPreviewFullscreen', { active: Boolean(active) }, 3000).catch(() => {});
      },
      openNativeFallback: () => invoke('app.openNativeFallback', {}, 5000)
    }
  };

  Object.defineProperty(global, '__OCONG_NATIVE_HANDSHAKE__', {
    configurable: true,
    enumerable: false,
    writable: false,
    value: function acceptHostHandshake(payload) {
      if (handshakeReady) return false;
      if (!payload || typeof payload !== 'object') return false;
      const nonce = String(payload.nonce || '').trim();
      if (!/^[a-f0-9]{32,128}$/i.test(nonce)) return false;
      sessionNonce = nonce;
      handshakeReady = true;
      hostMeta = {
        platform: String(payload.platform || 'android-hybrid'),
        nativeVersionCode: Number(payload.nativeVersionCode || 0),
        nativeVersionName: String(payload.nativeVersionName || ''),
        uiVersion: String(payload.uiVersion || CONFIG.UI_VERSION || ''),
        apiVersion: String(payload.apiVersion || CONFIG.API_VERSION || '2.0.0'),
        featureCompatVersion: Number(payload.featureCompatVersion || CONFIG.FEATURE_COMPAT_VERSION || 2),
        capabilities: new Set(Array.isArray(payload.capabilities) ? payload.capabilities.map(String) : []),
        webOrigin: String(payload.webOrigin || CONFIG.OFFICIAL_WEB_ORIGIN || 'https://chat-ocongai.netlify.app'),
        apiBaseUrl: String(payload.apiBaseUrl || CONFIG.API_BASE_URL || ''),
        uiSource: String(payload.uiSource || 'remote'),
        isDarkTheme: payload.isDarkTheme !== false
      };
      // Remove legacy plaintext JWT from localStorage immediately in hybrid mode.
      try {
        global.localStorage.removeItem('chat_ocong_jwt');
      } catch {
        // Ignore storage errors
      }
      if (document && document.documentElement) {
        document.documentElement.classList.add('is-android-hybrid');
      }
      // Remove one-time handshake entrypoint so nothing else can call or inspect it.
      try {
        delete global.__OCONG_NATIVE_HANDSHAKE__;
      } catch {
        // Ignore delete restriction
      }
      while (handshakeWaiters.length > 0) {
        const fn = handshakeWaiters.shift();
        try { fn(); } catch {}
      }
      loadDynamicConfig().catch(() => {});
      renderBanners();
      return true;
    }
  });

  Object.defineProperty(global, '__ocongReceiveNativeMessage', {
    configurable: false,
    enumerable: false,
    writable: false,
    value: handleHostEnvelope
  });

  Object.defineProperty(global, 'OcongHybrid', {
    configurable: false,
    enumerable: true,
    writable: false,
    value: Object.freeze(api)
  });

  global.addEventListener('online', () => {
    lastOfflineState = false;
    renderBanners();
    loadDynamicConfig().catch(() => {});
  });
  global.addEventListener('offline', () => {
    lastOfflineState = true;
    renderBanners();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      loadDynamicConfig().catch(() => {});
      renderBanners();
    }, { once: true });
  } else {
    loadDynamicConfig().catch(() => {});
    renderBanners();
  }
})(window);
