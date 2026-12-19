/* Chat Ocong — Frontend Vanilla JavaScript */
(function () {
  'use strict';

  const CONFIG = window.CHAT_OCONG_CONFIG || {
    API_BASE_URL: '',
    MAX_FILE_SIZE_BYTES: 20 * 1024 * 1024,
    MAX_MEDIA_SIZE_BYTES: 15 * 1024 * 1024,
    SUPPORTED_EXTENSIONS: [
      'pdf', 'docx', 'xlsx', 'pptx', 'csv',
      'txt', 'md', 'markdown', 'json', 'xml', 'html', 'css', 'js', 'ts', 'jsx', 'tsx',
      'php', 'py', 'c', 'h', 'cpp', 'java', 'go', 'rs', 'sql', 'log',
      'yaml', 'yml', 'toml', 'zip'
    ],
    SUPPORTED_IMAGE_EXTENSIONS: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
    SUPPORTED_VIDEO_EXTENSIONS: ['mp4', 'webm', 'mov', 'm4v']
  };

  const BRAND_ASSETS = CONFIG.BRAND_ASSETS || {
    MAIN_LOGO: 'assets/images/ocong-logo.png',
    AVATAR_LOGO: 'assets/images/ocong-logo.png',
    FAVICON: 'assets/images/ocong-logo.png',
    APPLE_TOUCH_ICON: 'assets/images/ocong-logo.png'
  };
  const MAIN_LOGO_URL = BRAND_ASSETS.MAIN_LOGO || 'assets/images/ocong-logo.png';
  const AVATAR_LOGO_URL = BRAND_ASSETS.AVATAR_LOGO || MAIN_LOGO_URL;

  function syncBrandLogoAssets() {
    document.querySelectorAll('[data-ocong-logo]').forEach((imgEl) => {
      const kind = imgEl.getAttribute('data-ocong-logo');
      imgEl.src = kind === 'avatar' ? AVATAR_LOGO_URL : MAIN_LOGO_URL;
    });
    const iconLink = document.querySelector('link[rel="icon"]');
    if (iconLink && BRAND_ASSETS.FAVICON) {
      iconLink.setAttribute('href', BRAND_ASSETS.FAVICON);
    }
    const appleLink = document.querySelector('link[rel="apple-touch-icon"]');
    if (appleLink && BRAND_ASSETS.APPLE_TOUCH_ICON) {
      appleLink.setAttribute('href', BRAND_ASSETS.APPLE_TOUCH_ICON);
    }
  }

  const JWT_STORAGE_KEY = 'chat_ocong_jwt';
  const USER_STORAGE_KEY = 'chat_ocong_user';
  const BLOCKED_STORAGE_KEY = 'chat_ocong_blocked';
  const HLJS = window.hljs && window.hljs.highlight
    ? window.hljs
    : (window.hljs && window.hljs.default ? window.hljs.default : null);

  const TOOL_LABELS = {
    analyze: 'Analyze Code',
    debug: 'Debug Error',
    review: 'Review Code',
    optimize: 'Optimize Code',
    explain: 'Explain Error'
  };

  const LANG_EXT_MAP = {
    javascript: 'js', js: 'js', mjs: 'mjs', cjs: 'cjs', typescript: 'ts', ts: 'ts',
    mts: 'mts', cts: 'cts', jsx: 'jsx', tsx: 'tsx', python: 'py', py: 'py',
    php: 'php', html: 'html', htm: 'html', vue: 'vue', svelte: 'svelte',
    css: 'css', scss: 'scss', sass: 'sass', json: 'json',
    sql: 'sql', go: 'go', rust: 'rs', rs: 'rs',
    java: 'java', kotlin: 'kt', kt: 'kt', csharp: 'cs', cs: 'cs', dart: 'dart',
    ruby: 'rb', rb: 'rb', swift: 'swift', lua: 'lua',
    cpp: 'cpp', hpp: 'hpp', c: 'c', h: 'h',
    yaml: 'yaml', yml: 'yml', toml: 'toml', ini: 'ini', dotenv: 'env',
    xml: 'xml', svg: 'svg', markdown: 'md', md: 'md', bash: 'sh', sh: 'sh', zsh: 'sh',
    dockerfile: 'Dockerfile'
  };

  function normalizeHljsLang(lang) {
    const raw = String(lang || '').trim().toLowerCase();
    if (!raw) return '';
    const aliasMap = {
      jsx: 'javascript',
      mjs: 'javascript',
      cjs: 'javascript',
      js: 'javascript',
      tsx: 'typescript',
      mts: 'typescript',
      cts: 'typescript',
      ts: 'typescript',
      vue: 'xml',
      svelte: 'xml',
      svg: 'xml',
      htm: 'html',
      sh: 'bash',
      zsh: 'bash',
      yml: 'yaml',
      md: 'markdown',
      py: 'python',
      rs: 'rust',
      rb: 'ruby',
      kt: 'kotlin',
      kts: 'kotlin',
      cs: 'csharp',
      h: 'c',
      hpp: 'cpp',
      cc: 'cpp',
      cxx: 'cpp',
      dotenv: 'ini',
      env: 'ini',
      toml: 'ini',
      properties: 'ini'
    };
    const mapped = aliasMap[raw] || raw;
    if (HLJS && HLJS.getLanguage) {
      if (HLJS.getLanguage(raw)) return raw;
      if (HLJS.getLanguage(mapped)) return mapped;
    }
    return mapped;
  }

  function isHybridCookieMode() {
    return Boolean(window.OcongHybrid && typeof window.OcongHybrid.isNative === 'function' && window.OcongHybrid.isNative());
  }

  if (isHybridCookieMode()) {
    try { localStorage.removeItem(JWT_STORAGE_KEY); } catch {}
  }

  // Application State
  const state = {
    token: isHybridCookieMode() ? '' : (localStorage.getItem(JWT_STORAGE_KEY) || ''),
    isAuthenticated: false,
    user: null,
    settings: {
      theme: 'dark',
      preferences: {
        enterToSend: true,
        fontSize: 'medium',
        codeFontSize: '13px'
      }
    },
    conversations: [],
    convPage: 1,
    convLoadSeq: 0,
    hasMoreConvs: false,
    showArchived: false,
    activeConversationId: null,
    temporaryMode: false,
    messages: [],
    attachments: [],
    activeTool: '',
    thinkingMode: false,
    isStreaming: false,
    activeRequestId: '',
    clientStallTimer: null,
    streamBuffer: '',
    isRetrying: false,
    errorState: null,
    retryContext: null,
    aiLanguage: 'automatic',
    aiLanguageMode: 'auto',
    languageCatalog: [],
    byokConfig: null,
    byokProviders: [],
    byokModels: [],
    editingMessageId: null,
    abortController: null,
    userAborted: false,
    streamAbortReason: '',
    lastFailedRequest: null,
    memories: [],
    schedules: [],
    activeDiff: null,
    multiDiff: null,
    activeWorkspaceProjectId: '',
    activeWorkspaceProjectName: '',
    activeWorkspaceFilePath: '',
    contextTargetConv: null,
    recognition: null,
    isRecording: false,
    userScrolledUp: false
  };

  // DOM Cache
  const $ = (id) => document.getElementById(id);
  const el = {
    toastContainer: $('toast-container'),
    blockedScreen: $('blocked-screen'),
    blockedTitle: $('blocked-title'),
    blockedReasonText: $('blocked-reason-text'),
    blockedAccountEmail: $('blocked-account-email'),
    blockedAppealQuota: $('blocked-appeal-quota'),
    blockedAppealStatus: $('blocked-appeal-status'),
    blockedOpenAppealBtn: $('blocked-open-appeal-btn'),
    blockedAppealForm: $('blocked-appeal-form'),
    blockedAppealEmailGroup: $('blocked-appeal-email-group'),
    blockedAppealEmail: $('blocked-appeal-email'),
    blockedAppealInput: $('blocked-appeal-input'),
    blockedCancelAppealBtn: $('blocked-cancel-appeal-btn'),
    blockedSubmitAppealBtn: $('blocked-submit-appeal-btn'),
    authScreen: $('auth-screen'),
    sharedScreen: $('shared-screen'),
    sharedTitle: $('shared-title'),
    sharedMessages: $('shared-messages'),
    appShell: $('app-shell'),
    adminShell: $('admin-shell'),
    authRoleBar: $('auth-role-bar'),
    toggleAdminAuthBtn: $('toggle-admin-auth-btn'),
    authTabs: $('auth-tabs'),
    tabLogin: $('tab-login'),
    tabRegister: $('tab-register'),
    loginForm: $('login-form'),
    registerForm: $('register-form'),
    adminLoginForm: $('admin-login-form'),
    adminAuthNotice: $('admin-auth-notice'),
    authError: $('auth-error'),
    loginEmail: $('login-email'),
    loginPassword: $('login-password'),
    openForgotPwBtn: $('open-forgot-pw-btn'),
    loginSubmit: $('login-submit'),
    googleLoginBtn: $('google-login-btn'),
    regEmail: $('reg-email'),
    regPassword: $('reg-password'),
    regConfirm: $('reg-confirm'),
    regOtp: $('reg-otp'),
    sendOtpBtn: $('send-otp-btn'),
    regOtpStatus: $('reg-otp-status'),
    registerSubmit: $('register-submit'),
    googleRegisterBtn: $('google-register-btn'),
    googleLinkModal: $('google-link-modal'),
    googleLinkForm: $('google-link-form'),
    googleLinkAvatar: $('google-link-avatar'),
    googleLinkName: $('google-link-name'),
    googleLinkEmail: $('google-link-email'),
    googleLinkError: $('google-link-error'),
    googleLinkPassword: $('google-link-password'),
    googleLinkForgotBtn: $('google-link-forgot-btn'),
    googleLinkCancelBtn: $('google-link-cancel-btn'),
    googleLinkSubmitBtn: $('google-link-submit-btn'),
    forgotPasswordModal: $('forgot-password-modal'),
    forgotPwForm: $('forgot-pw-form'),
    forgotPwError: $('forgot-pw-error'),
    forgotPwEmail: $('forgot-pw-email'),
    forgotPwOtp: $('forgot-pw-otp'),
    forgotPwSendOtpBtn: $('forgot-pw-send-otp-btn'),
    forgotPwOtpStatus: $('forgot-pw-otp-status'),
    forgotPwNew: $('forgot-pw-new'),
    forgotPwConfirm: $('forgot-pw-confirm'),
    forgotPwSubmitBtn: $('forgot-pw-submit-btn'),
    adminEmail: $('admin-email'),
    adminPassword: $('admin-password'),
    adminPasswordLabel: $('admin-password-label'),
    adminSetupConfirmGroup: $('admin-setup-confirm-group'),
    adminPasswordConfirm: $('admin-password-confirm'),
    adminSubmit: $('admin-submit'),
    adminSubmitLabel: $('admin-submit-label'),
    backUserAuthBtn: $('back-user-auth-btn'),
    sidebar: $('sidebar'),
    sidebarBackdrop: $('sidebar-backdrop'),
    sidebarCollapseBtn: $('sidebar-collapse-btn'),
    sidebarExpandBtn: $('sidebar-expand-btn'),
    sidebarSearchBtn: $('sidebar-search-btn'),
    newChatBtn: $('new-chat-btn'),
    tempChatSidebarBtn: $('temp-chat-sidebar-btn'),
    pinnedSection: $('pinned-section'),
    pinnedList: $('pinned-list'),
    projectsList: $('projects-list'),
    toggleArchivedBtn: $('toggle-archived-btn'),
    historySkeleton: $('history-skeleton'),
    historyGroups: $('history-groups'),
    loadMoreConvsBtn: $('load-more-convs-btn'),
    userAvatar: $('user-avatar'),
    userDisplayName: $('user-display-name'),
    userPlanStatus: $('user-plan-status'),
    openSettingsUserBtn: $('open-settings-user-btn'),
    logoutBtn: $('logout-btn'),
    claimOfferBtn: $('claim-offer-btn'),
    claimOfferLabel: $('claim-offer-label'),
    topbarConvTitle: $('topbar-conv-title'),
    tempChatIndicator: $('temp-chat-indicator'),
    topbarBackAdminBtn: $('topbar-back-admin-btn'),
    openDiffBtn: $('open-diff-btn'),
    topbarMemoryBtn: $('topbar-memory-btn'),
    topbarShareBtn: $('topbar-share-btn'),
    topbarExportBtn: $('topbar-export-btn'),
    topbarSettingsBtn: $('topbar-settings-btn'),
    dropOverlay: $('drop-overlay'),
    chatScroll: $('chat-scroll'),
    emptyState: $('empty-state'),
    emptySubtitle: $('empty-subtitle'),
    chatSkeleton: $('chat-skeleton'),
    messagesList: $('messages-list'),
    chatError: $('chat-error'),
    chatErrorText: $('chat-error-text'),
    retryRequestBtn: $('retry-request-btn'),
    scrollBottomBtn: $('scroll-bottom-btn'),
    uploadProgress: $('upload-progress'),
    uploadProgressBar: $('upload-progress-bar'),
    attachmentPreviews: $('attachment-previews'),
    activeToolBar: $('active-tool-bar'),
    activeToolLabel: $('active-tool-label'),
    clearToolBtn: $('clear-tool-btn'),
    toolsPopover: $('tools-popover'),
    toolAttachBtn: $('tool-attach-btn'),
    toolMediaBtn: $('tool-media-btn'),
    toolCameraBtn: $('tool-camera-btn'),
    fileInput: $('file-input'),
    mediaInput: $('media-input'),
    nativeCameraInput: $('native-camera-input'),
    plusToolsBtn: $('plus-tools-btn'),
    chatInput: $('chat-input'),
    thinkingModeBtn: $('thinking-mode-btn'),
    micBtn: $('mic-btn'),
    sendBtn: $('send-btn'),
    sendIcon: $('send-icon'),
    stopIcon: $('stop-icon'),
    convContextMenu: $('conv-context-menu'),
    searchModalInput: $('search-modal-input'),
    searchResultsList: $('search-results-list'),
    diffBeforeCode: $('diff-before-code'),
    diffAfterCode: $('diff-after-code'),
    diffViewSide: $('diff-view-side'),
    diffViewUnified: $('diff-view-unified'),
    diffViewChangelog: $('diff-view-changelog'),
    diffCopyFixedBtn: $('diff-copy-fixed-btn'),
    diffDownloadFixedBtn: $('diff-download-fixed-btn'),
    settingsEmail: $('settings-email'),
    settingsAuthProvider: $('settings-auth-provider'),
    settingsBadgeEmail: $('settings-badge-email'),
    settingsBadgeGoogle: $('settings-badge-google'),
    settingsLinkGoogleBtn: $('settings-link-google-btn'),
    settingsPlanDesc: $('settings-plan-desc'),
    settingsPlanBadge: $('settings-plan-badge'),
    settingsUpgradeBtn: $('settings-upgrade-btn'),
    settingsUsername: $('settings-username'),
    saveUsernameBtn: $('save-username-btn'),
    settingsPwLabel: $('settings-pw-label'),
    settingsPwDesc: $('settings-pw-desc'),
    pwCurrent: $('pw-current'),
    pwNew: $('pw-new'),
    changePasswordBtn: $('change-password-btn'),
    settingsLogoutBtn: $('settings-logout-btn'),
    deleteAccountBtn: $('delete-account-btn'),
    composerFootnote: $('composer-footnote'),
    settingsAiLangMode: $('settings-ai-lang-mode'),
    settingsAiLangSelect: $('settings-ai-lang-select'),
    settingsAiLangCustom: $('settings-ai-lang-custom'),
    saveAiLangBtn: $('save-ai-lang-btn'),
    byokEnabledToggle: $('byok-enabled-toggle'),
    byokStatusBadge: $('byok-status-badge'),
    byokProviderSelect: $('byok-provider-select'),
    byokBaseUrlGroup: $('byok-base-url-group'),
    byokBaseUrlInput: $('byok-base-url-input'),
    byokApiKeyInput: $('byok-api-key-input'),
    byokToggleKeyVis: $('byok-toggle-key-vis'),
    byokKeySavedHint: $('byok-key-saved-hint'),
    byokModelSelect: $('byok-model-select'),
    byokFetchModelsBtn: $('byok-fetch-models-btn'),
    byokModelInput: $('byok-model-input'),
    byokCapabilitiesRow: $('byok-capabilities-row'),
    byokStatusMessage: $('byok-status-message'),
    byokTestBtn: $('byok-test-btn'),
    byokSaveBtn: $('byok-save-btn'),
    byokDeleteBtn: $('byok-delete-btn'),
    settingsThemeSelect: $('settings-theme-select'),
    settingsFontSize: $('settings-font-size'),
    settingsCodeFontSize: $('settings-code-font-size'),
    settingsEnterSend: $('settings-enter-send'),
    exportAllBtn: $('export-all-btn'),
    clearHistoryBtn: $('clear-history-btn'),
    privacyOpenMemoryBtn: $('privacy-open-memory-btn'),
    privacyDeleteConvsBtn: $('privacy-delete-convs-btn'),
    privacyDeleteAccountBtn: $('privacy-delete-account-btn'),
    memoryForm: $('memory-form'),
    memoryCategory: $('memory-category'),
    memoryInput: $('memory-input'),
    memoryList: $('memory-list'),
    clearMemoryBtn: $('clear-memory-btn'),
    shareUrlInput: $('share-url-input'),
    copyShareUrlBtn: $('copy-share-url-btn'),
    revokeShareBtn: $('revoke-share-btn'),
    featureModalTitle: $('feature-modal-title'),
    featureModalSubtitle: $('feature-modal-subtitle'),
    featureModalBody: $('feature-modal-body'),
    confirmModalTitle: $('confirm-modal-title'),
    confirmModalMessage: $('confirm-modal-message'),
    confirmModalOk: $('confirm-modal-ok'),
    promptModalTitle: $('prompt-modal-title'),
    promptModalForm: $('prompt-modal-form'),
    promptModalInput: $('prompt-modal-input'),
    cameraPreviewVideo: $('camera-preview-video'),
    cameraCapturedImg: $('camera-captured-img'),
    cameraRecordedVideo: $('camera-recorded-video'),
    cameraRecBadge: $('camera-rec-badge'),
    cameraRecTimer: $('camera-rec-timer'),
    cameraErrorBox: $('camera-error-box'),
    cameraErrorText: $('camera-error-text'),
    cameraNativeFallbackBtn: $('camera-native-fallback-btn'),
    cameraSwitchBtn: $('camera-switch-btn'),
    cameraShutterBtn: $('camera-shutter-btn'),
    cameraRecStartBtn: $('camera-rec-start-btn'),
    cameraRecStopBtn: $('camera-rec-stop-btn'),
    cameraRetakeBtn: $('camera-retake-btn'),
    cameraUseBtn: $('camera-use-btn'),
    premiumQrSection: $('premium-qr-section'),
    premiumActiveSection: $('premium-active-section'),
    qrMerchantLabel: $('qr-merchant-label'),
    qrAmountLabel: $('qr-amount-label'),
    qrStatusPill: $('qr-status-pill'),
    qrSvgContainer: $('qr-svg-container'),
    qrInvoiceCode: $('qr-invoice-code'),
    qrCountdown: $('qr-countdown'),
    qrCopyPayloadBtn: $('qr-copy-payload-btn'),
    qrOpenDanaBtn: $('qr-open-dana-btn'),
    qrProofForm: $('qr-proof-form'),
    qrProofInput: $('qr-proof-input'),
    qrProofBtn: $('qr-proof-btn'),
    qrProofStatus: $('qr-proof-status'),
    qrGatewayNotice: $('qr-gateway-notice'),
    qrErrorBox: $('qr-error-box'),
    qrRefreshBtn: $('qr-refresh-btn'),
    qrConfirmBtn: $('qr-confirm-btn'),
    premiumStartCodingBtn: $('premium-start-coding-btn'),
    adminDbEngineLabel: $('admin-db-engine-label'),
    adminEmailBadge: $('admin-email-badge'),
    adminRefreshBtn: $('admin-refresh-btn'),
    adminOpenChatBtn: $('admin-open-chat-btn'),
    adminLogoutBtn: $('admin-logout-btn'),
    adminStatUsers: $('admin-stat-users'),
    adminStatUsersSub: $('admin-stat-users-sub'),
    adminStatPending: $('admin-stat-pending'),
    adminStatRevenue: $('admin-stat-revenue'),
    adminStatPaidSub: $('admin-stat-paid-sub'),
    adminStatChats: $('admin-stat-chats'),
    adminStatMsgsSub: $('admin-stat-msgs-sub'),
    adminTabPayments: $('admin-tab-payments'),
    adminTabUsers: $('admin-tab-users'),
    adminAppealBadge: $('admin-appeal-badge'),
    adminUsersSearch: $('admin-users-search'),
    adminUsersList: $('admin-users-list'),
    adminWebhookUrl: $('admin-webhook-url'),
    adminWebhookSecretStatus: $('admin-webhook-secret-status'),
    adminPaymentsList: $('admin-payments-list'),
    adminBlockTargetEmail: $('admin-block-target-email'),
    adminBlockModalForm: $('admin-block-modal-form'),
    adminBlockReasonInput: $('admin-block-reason-input'),
    adminBlockSubmitBtn: $('admin-block-submit-btn'),
    adminUsersSort: $('admin-users-sort'),
    adminResetFiltersBtn: $('admin-reset-filters-btn'),
    adminQuickFilters: $('admin-quick-filters'),
    adminUsersResultMeta: $('admin-users-result-meta'),
    adminUsersPagination: $('admin-users-pagination'),
    adminUsersPrevBtn: $('admin-users-prev-btn'),
    adminUsersPageInfo: $('admin-users-page-info'),
    adminUsersNextBtn: $('admin-users-next-btn'),
    mainChat: document.querySelector('.main-chat'),
    workspaceShell: $('workspace-shell'),
    navWorkspaceBtn: $('nav-workspace-btn'),
    topbarWorkspaceBtn: $('topbar-workspace-btn'),
    topbarCmdPaletteBtn: $('topbar-cmd-palette-btn'),
    wsSidebarExpandBtn: $('ws-sidebar-expand-btn'),
    activeProjectChatPill: $('active-project-chat-pill'),
    activeProjectChatName: $('active-project-chat-name'),
    activeProjectOpenWsBtn: $('active-project-open-ws-btn'),
    activeProjectUnlinkBtn: $('active-project-unlink-btn'),
    composerMoreBtn: $('composer-more-btn'),
    composerOverflowMenu: $('composer-overflow-menu'),
    overflowThinkingBtn: $('overflow-thinking-btn'),
    overflowThinkingState: $('overflow-thinking-state'),
    overflowMicBtn: $('overflow-mic-btn'),
    overflowAttachBtn: $('overflow-attach-btn'),
    overflowCameraBtn: $('overflow-camera-btn'),
    overflowWorkspaceBtn: $('overflow-workspace-btn'),
    diffModalSubtitle: $('diff-modal-subtitle'),
    diffMultifileBar: $('diff-multifile-bar'),
    diffMultifileSummary: $('diff-multifile-summary'),
    diffRejectBtn: $('diff-reject-btn'),
    diffRollbackBtn: $('diff-rollback-btn'),
    diffApplySelectedBtn: $('diff-apply-selected-btn'),
    diffApplyAllBtn: $('diff-apply-all-btn'),
    diffFileSidebar: $('diff-file-sidebar')
  };

  const adminPortalState = {
    setupRequired: false,
    activeTab: 'payments',
    searchQuery: '',
    filter: 'all',
    sort: 'newest',
    page: 1,
    limit: 25,
    totalPages: 1,
    total: 0,
    pendingBlockUserId: null,
    pendingBlockEmail: ''
  };

  const blockedState = {
    email: '',
    reason: '',
    appealStatus: '',
    appealCount: 0,
    appealRejectedCount: 0,
    permanentBlocked: false
  };

  const billingState = {
    payment: null,
    provider: 'none',
    gatewayConfigured: false,
    timerId: null,
    pollTimerId: null
  };

  const cameraState = {
    stream: null,
    mode: 'photo',
    facingMode: 'environment',
    recorder: null,
    chunks: [],
    timerId: null,
    recSeconds: 0,
    capturedFile: null,
    previewObjectUrl: '',
    discardOnStop: false
  };

  // -------------------------------------------------------------------------
  // Utilities: API Client, Toast, Modals, Escaping, Formatting
  // -------------------------------------------------------------------------

  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    el.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3600);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatShortDate(iso) {
    if (!iso) return '';
    const d = new Date(iso.endsWith('Z') ? iso : `${iso}Z`);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
  }

  function apiUrl(path) {
    const base = window.OcongHybrid?.getApiBaseUrl?.() || CONFIG.API_BASE_URL || '';
    return `${base}${path}`;
  }

  function persistToken(token) {
    if (isHybridCookieMode()) {
      state.token = '';
      state.isAuthenticated = true;
      try { localStorage.removeItem(JWT_STORAGE_KEY); } catch {}
      return;
    }
    if (!token) return;
    state.token = token;
    state.isAuthenticated = true;
    try {
      localStorage.setItem(JWT_STORAGE_KEY, token);
    } catch {
      // Ignore storage quota issues
    }
  }

  function persistUser(user) {
    state.user = user || null;
    if (user) {
      state.isAuthenticated = true;
      window.OcongHybrid?.auth?.syncSession?.(user);
    } else if (isHybridCookieMode()) {
      state.isAuthenticated = false;
    }
    try {
      if (user) {
        localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
      } else {
        localStorage.removeItem(USER_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota issues
    }
  }

  function readCachedUser() {
    try {
      const raw = localStorage.getItem(USER_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  async function apiFetch(path, options = {}) {
    const fetchOpts = window.OcongHybrid?.buildAuthFetchOptions
      ? window.OcongHybrid.buildAuthFetchOptions(options, state.token)
      : { ...options, headers: new Headers(options.headers || {}) };
    if (!window.OcongHybrid?.buildAuthFetchOptions && state.token) {
      fetchOpts.headers.set('Authorization', `Bearer ${state.token}`);
    }
    if (options.body && typeof options.body === 'string' && !fetchOpts.headers.has('Content-Type')) {
      fetchOpts.headers.set('Content-Type', 'application/json');
    }

    const res = await fetch(apiUrl(path), fetchOpts);
    const refreshedToken = res.headers.get('X-Refreshed-Token');
    if (refreshedToken && !isHybridCookieMode()) {
      persistToken(refreshedToken);
    }

    const isAuthEndpoint =
      path.startsWith('/api/login') ||
      path.startsWith('/api/register') ||
      path.startsWith('/api/auth/google/') ||
      path.startsWith('/api/auth/password/') ||
      path.startsWith('/api/admin/login') ||
      path.startsWith('/api/admin/setup');
    if (res.status === 401 && !isAuthEndpoint) {
      if (!options.silentUnauthorized) {
        handleForceLogout('Sesi lu ditolak server. Login ulang dulu ya!');
      }
      const err = new Error('Unauthorized');
      err.status = 401;
      err.isUnauthorized = true;
      throw err;
    }

    const contentType = (res.headers.get('Content-Type') || '').toLowerCase();
    if (contentType.includes('application/json')) {
      const data = await res.json();
      if (res.status === 403 && data && data.blocked === true && !state.user?.isAdminSession) {
        const attemptedEmail =
          state.user?.email ||
          (el.loginEmail && el.loginEmail.value.trim()) ||
          (el.regEmail && el.regEmail.value.trim()) ||
          '';
        enterBlockedScreen(data.blockedReason || data.error, attemptedEmail);
        const err = new Error(data.error || 'Akun lu diblokir oleh Admin.');
        err.status = 403;
        err.isBlocked = true;
        throw err;
      }
      if (!res.ok) {
        const err = new Error(data.error || `Request gagal (${res.status})`);
        err.status = res.status;
        if (data && data.retryAfterSeconds !== undefined) {
          err.retryAfterSeconds = data.retryAfterSeconds;
        }
        if (data && data.needsPasswordSetup) {
          err.needsPasswordSetup = true;
        }
        if (data && data.code) {
          err.code = data.code;
        }
        throw err;
      }
      return data;
    }
    if (!res.ok) {
      const err = new Error(`Request gagal (${res.status})`);
      err.status = res.status;
      throw err;
    }
    const err = new Error('Server API mengembalikan respons non-JSON. Periksa konfigurasi backend API.');
    err.status = 502;
    throw err;
  }

  const modalStack = [];
  const MODAL_FOCUSABLE_SELECTOR = [
    'input:not([type="hidden"]):not(:disabled)',
    'textarea:not(:disabled)',
    'select:not(:disabled):not(.ocong-select-native)',
    'button:not(:disabled)',
    'a[href]',
    '[tabindex]:not([tabindex="-1"])'
  ].join(', ');

  function syncModalStackZIndex() {
    for (let i = modalStack.length - 1; i >= 0; i -= 1) {
      const node = $(modalStack[i].id);
      if (!node || node.classList.contains('hidden')) {
        if (node) node.style.removeProperty('z-index');
        modalStack.splice(i, 1);
      }
    }
    document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach((node) => {
      if (node.id && !modalStack.some((entry) => entry.id === node.id)) {
        modalStack.push({ id: node.id, prevFocus: null });
      }
    });
    modalStack.forEach((entry, idx) => {
      const node = $(entry.id);
      if (node) node.style.zIndex = String(1300 + idx * 10);
    });
  }

  let settingsLoadSeq = 0;
  let lastConfirmedAiLanguage = 'automatic';
  let lastConfirmedAiLanguageMode = 'auto';
  let byokLoadSeq = 0;
  let byokModelsSeq = 0;
  let byokFormDirty = false;
  let activeConvMenuAnchor = null;

  function flushPendingSelectSync(selectEl, fromEventType) {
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
    if (!selectEl) return false;
    if (items === undefined) {
      if (desiredValue !== undefined && selectEl.value !== String(desiredValue)) {
        selectEl.value = String(desiredValue);
      }
      if (typeof selectEl._ocongSyncUi === 'function') selectEl._ocongSyncUi();
      return false;
    }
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
        selectEl.addEventListener('blur', () => flushPendingSelectSync(selectEl, 'blur'));
        selectEl.addEventListener('change', () => flushPendingSelectSync(selectEl, 'change'));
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

  // -------------------------------------------------------------------------
  // Accessible In-DOM Custom Select (Progressive Enhancement)
  // Bypasses OS-level native <select> popup widgets (which can light-dismiss
  // on mouseup/touchend release under Chromium Wayland/GNOME, touchscreens,
  // or nested iframes) while keeping the backing <select> element 1:1 synced.
  // -------------------------------------------------------------------------
  const customSelectControllers = new Map();
  let activeCustomSelect = null;
  let customSelectUid = 0;
  let customSelectGlobalsBound = false;
  let lastDismissedBackdropTarget = null;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const COMPACT_SELECT_CLASSES = ['ws-project-select', 'ws-github-select', 'ws-preview-entry'];
  const MIRRORED_SELECT_CLASSES = ['ws-project-select', 'ws-github-select', 'ws-preview-entry', 'admin-sort-select'];
  const nativeSelectValueDesc = typeof HTMLSelectElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')
    : null;
  const nativeSelectIndexDesc = typeof HTMLSelectElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex')
    : null;
  const nativeSelectDisabledDesc = typeof HTMLSelectElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'disabled')
    : null;

  function isSelectInteracting(selectEl) {
    if (!selectEl || typeof document === 'undefined') return false;
    return (
      document.activeElement === selectEl ||
      Boolean(selectEl._ocongTrigger && document.activeElement === selectEl._ocongTrigger) ||
      Boolean(selectEl._ocongOpen)
    );
  }

  function createSvgIcon(pathPoints, className) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    if (className) svg.setAttribute('class', className);
    const poly = document.createElementNS(SVG_NS, 'polyline');
    poly.setAttribute('points', pathPoints);
    svg.appendChild(poly);
    return svg;
  }

  function closeActiveCustomSelect(opts = {}) {
    if (!activeCustomSelect) return false;
    const ctrl = activeCustomSelect;
    ctrl.close(opts);
    return true;
  }

  function cleanupDisconnectedCustomSelects() {
    for (const [selectEl, ctrl] of customSelectControllers.entries()) {
      if (!selectEl.isConnected) {
        ctrl.destroy();
        customSelectControllers.delete(selectEl);
      }
    }
  }

  function bindCustomSelectGlobals() {
    if (customSelectGlobalsBound || typeof document === 'undefined') return;
    customSelectGlobalsBound = true;

    document.addEventListener('pointerdown', (e) => {
      const target = e.target;
      if (!activeCustomSelect) {
        lastDismissedBackdropTarget = null;
        return;
      }
      if (activeCustomSelect.containsTarget(target) || activeCustomSelect.isLabelTarget(target)) {
        return;
      }
      if (target && target.classList && target.classList.contains('modal-backdrop')) {
        lastDismissedBackdropTarget = target;
      } else {
        lastDismissedBackdropTarget = null;
      }
      activeCustomSelect.close({ restoreFocus: false });
    }, true);

    document.addEventListener('scroll', (e) => {
      if (!activeCustomSelect) return;
      const target = e.target;
      if (target === activeCustomSelect.listbox || activeCustomSelect.listbox.contains(target)) {
        return;
      }
      activeCustomSelect.repositionOrClose(target);
    }, { capture: true, passive: true });

    window.addEventListener('resize', () => {
      if (activeCustomSelect) activeCustomSelect.repositionOrClose(window);
    }, { passive: true });

    window.addEventListener('blur', () => {
      if (activeCustomSelect && document.activeElement?.tagName === 'IFRAME') {
        activeCustomSelect.close({ restoreFocus: false });
      }
    });
  }

  function initCustomSelect(selectEl) {
    if (!selectEl || selectEl.tagName !== 'SELECT') return null;
    if (selectEl.multiple || Number(selectEl.size || 0) > 1) return null;
    if (selectEl.dataset?.nativeSelect === 'true') return null;
    if (customSelectControllers.has(selectEl)) {
      const existing = customSelectControllers.get(selectEl);
      existing.syncUi();
      return existing;
    }

    bindCustomSelectGlobals();
    const uid = ++customSelectUid;
    const baseId = selectEl.id || `select-${uid}`;
    const triggerId = `ocong-select-trigger-${baseId}-${uid}`;
    const valueId = `ocong-select-value-${baseId}-${uid}`;
    const listboxId = `ocong-select-listbox-${baseId}-${uid}`;

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.id = triggerId;
    trigger.className = 'ocong-select-trigger';
    trigger.setAttribute('role', 'combobox');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', listboxId);
    if (selectEl.id) trigger.dataset.selectFor = selectEl.id;

    const valueSpan = document.createElement('span');
    valueSpan.id = valueId;
    valueSpan.className = 'ocong-select-value';
    const chevron = createSvgIcon('6 9 12 15 18 9', 'ocong-select-chevron');
    trigger.appendChild(valueSpan);
    trigger.appendChild(chevron);

    const listbox = document.createElement('div');
    listbox.id = listboxId;
    listbox.className = 'ocong-select-listbox hidden';
    listbox.setAttribute('role', 'listbox');
    listbox.tabIndex = -1;
    if (selectEl.id) listbox.dataset.selectFor = selectEl.id;

    selectEl.classList.add('ocong-select-native');
    selectEl.setAttribute('aria-hidden', 'true');
    selectEl.tabIndex = -1;
    selectEl.insertAdjacentElement('afterend', trigger);

    const associatedLabels = [];
    const safeEsc = (val) => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(val)
      : String(val).replace(/["\\]/g, '\\$&'));
    const forLabel = selectEl.id ? document.querySelector(`label[for="${safeEsc(selectEl.id)}"]`) : null;
    if (forLabel) associatedLabels.push(forLabel);
    const wrappingLabel = selectEl.closest('label');
    if (wrappingLabel && !associatedLabels.includes(wrappingLabel)) {
      associatedLabels.push(wrappingLabel);
    }

    let isOpen = false;
    let highlightedIndex = -1;
    let optionNodes = [];
    let typeaheadBuf = '';
    let typeaheadAt = 0;
    let isSyncing = false;
    let lastRenderedSignature = '';

    function isOptionDisabled(opt) {
      if (!opt) return true;
      return Boolean(opt.disabled || (opt.parentElement?.tagName === 'OPTGROUP' && opt.parentElement.disabled));
    }

    function getPortalHost() {
      const modal = selectEl.closest('.modal-backdrop');
      return modal || document.body;
    }

    function computeListboxZIndex() {
      const modal = selectEl.closest('.modal-backdrop');
      if (modal) {
        const z = parseInt(window.getComputedStyle(modal).zIndex, 10) || 1300;
        return String(Math.min(z + 5, 1490));
      }
      if (selectEl.closest('.workspace-shell.ws-preview-fullscreen')) {
        return '1205';
      }
      return '105';
    }

    function syncLabelAttributes() {
      const ariaLabel = selectEl.getAttribute('aria-label');
      if (forLabel) {
        if (!forLabel.id) forLabel.id = `ocong-select-lbl-${baseId}-${uid}`;
        trigger.setAttribute('aria-labelledby', `${forLabel.id} ${valueId}`);
        listbox.setAttribute('aria-labelledby', forLabel.id);
        trigger.removeAttribute('aria-label');
      } else if (ariaLabel) {
        trigger.setAttribute('aria-label', ariaLabel);
        listbox.setAttribute('aria-label', ariaLabel);
        trigger.removeAttribute('aria-labelledby');
      } else if (wrappingLabel) {
        const spanText = wrappingLabel.querySelector('span')?.textContent?.trim();
        if (spanText) {
          trigger.setAttribute('aria-label', spanText);
          listbox.setAttribute('aria-label', spanText);
        }
      }
    }

    function buildOptionsSignature(optsArr) {
      return optsArr.map((opt) => {
        const grp = opt.parentElement?.tagName === 'OPTGROUP' ? (opt.parentElement.label || '') : '';
        return `${grp}\x1f${opt.value}\x1f${opt.textContent}\x1f${isOptionDisabled(opt) ? 1 : 0}`;
      }).join('\x1e');
    }

    function renderListboxOptions(force = false) {
      const optsArr = Array.from(selectEl.options || []);
      const sig = buildOptionsSignature(optsArr);
      if (!force && sig === lastRenderedSignature && listbox.childNodes.length > 0) {
        const selectedIdx = selectEl.selectedIndex;
        optionNodes.forEach((node) => {
          const idx = Number(node.dataset.index);
          node.setAttribute('aria-selected', idx === selectedIdx ? 'true' : 'false');
        });
        return;
      }
      lastRenderedSignature = sig;
      const frag = document.createDocumentFragment();
      optionNodes = [];
      let currentGroup = null;
      const selectedIdx = selectEl.selectedIndex;

      if (optsArr.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'ocong-select-empty';
        empty.textContent = 'Tidak ada opsi tersedia';
        frag.appendChild(empty);
      } else {
        optsArr.forEach((opt, idx) => {
          const parentGroup = opt.parentElement?.tagName === 'OPTGROUP' ? opt.parentElement : null;
          if (parentGroup && parentGroup !== currentGroup) {
            currentGroup = parentGroup;
            const grpLabel = document.createElement('div');
            grpLabel.className = 'ocong-select-group-label';
            grpLabel.setAttribute('role', 'presentation');
            grpLabel.textContent = parentGroup.label || '';
            frag.appendChild(grpLabel);
          } else if (!parentGroup) {
            currentGroup = null;
          }
          const disabled = isOptionDisabled(opt);
          const item = document.createElement('div');
          item.id = `${listboxId}-opt-${idx}`;
          item.className = 'ocong-select-option';
          item.setAttribute('role', 'option');
          item.setAttribute('aria-selected', idx === selectedIdx ? 'true' : 'false');
          if (disabled) item.setAttribute('aria-disabled', 'true');
          item.dataset.index = String(idx);
          const text = opt.textContent || opt.label || opt.value || '';
          item.title = text;

          const labelEl = document.createElement('span');
          labelEl.className = 'ocong-select-option-label';
          labelEl.textContent = text;
          const checkEl = createSvgIcon('20 6 9 17 4 12', 'ocong-select-option-check');
          item.appendChild(labelEl);
          item.appendChild(checkEl);
          frag.appendChild(item);
          optionNodes.push(item);
        });
      }

      listbox.textContent = '';
      listbox.appendChild(frag);
    }

    function setHighlight(idx, scrollIntoView = true) {
      if (highlightedIndex >= 0 && optionNodes[highlightedIndex]) {
        optionNodes[highlightedIndex].classList.remove('is-highlighted');
      }
      highlightedIndex = idx;
      const node = idx >= 0 ? optionNodes[idx] : null;
      if (node) {
        node.classList.add('is-highlighted');
        trigger.setAttribute('aria-activedescendant', node.id);
        if (scrollIntoView && typeof node.scrollIntoView === 'function') {
          node.scrollIntoView({ block: 'nearest' });
        }
      } else {
        trigger.removeAttribute('aria-activedescendant');
      }
    }

    function findEnabledIndex(startIdx, step) {
      const optsArr = selectEl.options;
      const len = optsArr.length;
      if (len === 0) return -1;
      let i = Math.max(0, Math.min(len - 1, startIdx));
      while (i >= 0 && i < len) {
        if (!isOptionDisabled(optsArr[i])) return i;
        i += step;
      }
      return -1;
    }

    function moveHighlight(delta) {
      const len = selectEl.options.length;
      if (len === 0) return;
      if (highlightedIndex < 0) {
        setHighlight(findEnabledIndex(delta > 0 ? 0 : len - 1, delta > 0 ? 1 : -1), true);
        return;
      }
      const step = delta >= 0 ? 1 : -1;
      let remaining = Math.abs(delta);
      let candidate = highlightedIndex;
      let lastValid = highlightedIndex;
      while (remaining > 0) {
        candidate += step;
        if (candidate < 0 || candidate >= len) break;
        if (!isOptionDisabled(selectEl.options[candidate])) {
          lastValid = candidate;
          remaining -= 1;
        }
      }
      setHighlight(lastValid, true);
    }

    function positionListbox() {
      const rect = trigger.getBoundingClientRect();
      const vw = window.innerWidth || document.documentElement.clientWidth || 1024;
      const vh = window.innerHeight || document.documentElement.clientHeight || 768;
      if (rect.width === 0 && rect.height === 0) {
        close({ restoreFocus: false });
        return;
      }
      const pad = 8;
      const gap = 4;
      const isCompact = COMPACT_SELECT_CLASSES.some((cls) => selectEl.classList.contains(cls));
      listbox.dataset.compact = isCompact ? 'true' : 'false';
      listbox.style.zIndex = computeListboxZIndex();

      const minW = Math.min(Math.max(rect.width, 96), vw - pad * 2);
      const maxW = Math.min(Math.max(rect.width, 340), vw - pad * 2);
      listbox.style.minWidth = `${Math.round(minW)}px`;
      listbox.style.maxWidth = `${Math.round(maxW)}px`;
      listbox.style.width = 'max-content';

      const spaceBelow = Math.max(0, vh - rect.bottom - pad - gap);
      const spaceAbove = Math.max(0, rect.top - pad - gap);
      const naturalH = Math.min(320, listbox.scrollHeight + 2);
      const openBelow = spaceBelow >= naturalH || spaceBelow >= Math.min(200, naturalH) || spaceBelow >= spaceAbove;
      const availH = Math.max(100, Math.min(320, openBelow ? spaceBelow : spaceAbove));
      listbox.style.maxHeight = `${Math.round(availH)}px`;

      const menuRect = listbox.getBoundingClientRect();
      const menuW = Math.min(Math.max(menuRect.width, minW), maxW);
      const menuH = Math.min(menuRect.height || naturalH, availH);
      const rawLeft = rect.left;
      const left = Math.max(pad, Math.min(vw - menuW - pad, rawLeft));
      const rawTop = openBelow ? (rect.bottom + gap) : (rect.top - gap - menuH);
      const top = Math.max(pad, Math.min(vh - menuH - pad, rawTop));
      const host = listbox.parentNode;
      const hostRect = (host && host !== document.body && host !== document.documentElement && typeof host.getBoundingClientRect === 'function')
        ? host.getBoundingClientRect()
        : { left: 0, top: 0 };

      listbox.style.left = `${Math.round(left - hostRect.left)}px`;
      listbox.style.top = `${Math.round(top - hostRect.top)}px`;
    }

    function repositionOrClose(scrollSource) {
      if (!isOpen) return;
      if (!selectEl.isConnected || !trigger.isConnected || selectEl.classList.contains('hidden')) {
        close({ restoreFocus: false });
        return;
      }
      const rect = trigger.getBoundingClientRect();
      const vh = window.innerHeight || 768;
      if (rect.width === 0 || rect.height === 0 || rect.bottom <= 4 || rect.top >= vh - 4) {
        close({ restoreFocus: false });
        return;
      }
      if (scrollSource && scrollSource !== window && scrollSource !== document && typeof scrollSource.getBoundingClientRect === 'function' && scrollSource.contains(trigger)) {
        const sr = scrollSource.getBoundingClientRect();
        if (rect.bottom <= sr.top + 2 || rect.top >= sr.bottom - 2) {
          close({ restoreFocus: false });
          return;
        }
      }
      positionListbox();
    }

    function syncUi() {
      if (isSyncing) return;
      isSyncing = true;
      try {
        for (const cls of MIRRORED_SELECT_CLASSES) {
          trigger.classList.toggle(cls, selectEl.classList.contains(cls));
        }
        const isHidden = selectEl.classList.contains('hidden') || selectEl.hidden;
        trigger.classList.toggle('hidden', isHidden);
        const isDisabled = Boolean(nativeSelectDisabledDesc ? nativeSelectDisabledDesc.get.call(selectEl) : selectEl.disabled);
        trigger.disabled = isDisabled;
        if (isDisabled) trigger.setAttribute('aria-disabled', 'true');
        else trigger.removeAttribute('aria-disabled');

        if (selectEl.title) trigger.title = selectEl.title;
        else trigger.removeAttribute('title');

        const selectedOpt = selectEl.options[selectEl.selectedIndex] || null;
        const text = selectedOpt ? (selectedOpt.textContent || selectedOpt.label || selectedOpt.value || '') : '';
        if (valueSpan.textContent !== text) valueSpan.textContent = text;
        syncLabelAttributes();

        if (isOpen) {
          if (isHidden || isDisabled || !selectEl.isConnected) {
            isSyncing = false;
            close({ restoreFocus: false });
            return;
          }
          renderListboxOptions(false);
          positionListbox();
        }
      } finally {
        isSyncing = false;
      }
    }

    function open() {
      if (isOpen || !selectEl.isConnected || trigger.disabled || selectEl.classList.contains('hidden')) return;
      cleanupDisconnectedCustomSelects();
      if (activeCustomSelect && activeCustomSelect !== controller) {
        activeCustomSelect.close({ restoreFocus: false });
      }
      closePopoversAndMenus({ exceptCustomSelect: true });
      lastDismissedBackdropTarget = null;

      const host = getPortalHost();
      if (listbox.parentNode !== host) {
        host.appendChild(listbox);
      }
      renderListboxOptions(false);
      isOpen = true;
      selectEl._ocongOpen = true;
      activeCustomSelect = controller;
      trigger.setAttribute('aria-expanded', 'true');

      listbox.style.visibility = 'hidden';
      listbox.classList.remove('hidden');
      positionListbox();
      listbox.style.visibility = '';

      const selIdx = selectEl.selectedIndex;
      const initialIdx = (selIdx >= 0 && !isOptionDisabled(selectEl.options[selIdx]))
        ? selIdx
        : findEnabledIndex(0, 1);
      setHighlight(initialIdx, false);
      if (initialIdx >= 0 && optionNodes[initialIdx] && typeof optionNodes[initialIdx].scrollIntoView === 'function') {
        optionNodes[initialIdx].scrollIntoView({ block: 'nearest' });
      }
    }

    function close(opts = {}) {
      if (!isOpen) return;
      isOpen = false;
      selectEl._ocongOpen = false;
      if (activeCustomSelect === controller) {
        activeCustomSelect = null;
      }
      trigger.setAttribute('aria-expanded', 'false');
      setHighlight(-1, false);
      listbox.classList.add('hidden');
      listbox.style.removeProperty('top');
      listbox.style.removeProperty('left');
      listbox.style.removeProperty('max-height');
      listbox.style.removeProperty('visibility');
      typeaheadBuf = '';
      if (opts.restoreFocus && trigger.isConnected && !trigger.disabled && !trigger.classList.contains('hidden')) {
        try { trigger.focus({ preventScroll: true }); } catch {}
      }
      if (!opts.skipPendingFlush && selectEl._ocongPendingSync) {
        flushPendingSelectSync(selectEl, opts.fromChange ? 'change' : 'close');
      }
    }

    function toggle() {
      if (isOpen) close({ restoreFocus: true });
      else open();
    }

    function commitIndex(idx, opts = {}) {
      const opt = selectEl.options[idx];
      if (!opt || isOptionDisabled(opt)) return;
      const prevVal = nativeSelectValueDesc ? nativeSelectValueDesc.get.call(selectEl) : selectEl.value;
      const nextVal = opt.value;
      const changed = prevVal !== nextVal;
      if (changed) {
        if (nativeSelectIndexDesc) nativeSelectIndexDesc.set.call(selectEl, idx);
        else selectEl.selectedIndex = idx;
      }
      close({
        restoreFocus: Boolean(opts.restoreFocus),
        fromChange: true,
        skipPendingFlush: !selectEl._ocongPendingSync
      });
      syncUi();
      if (changed) {
        selectEl.dispatchEvent(new Event('input', { bubbles: true }));
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    function handleTypeahead(ch) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - typeaheadAt > 650) typeaheadBuf = '';
      typeaheadAt = now;
      typeaheadBuf += ch.toLowerCase();
      const optsArr = selectEl.options;
      const len = optsArr.length;
      if (len === 0) return;
      const start = (highlightedIndex + 1) % len;
      for (let offset = 0; offset < len; offset += 1) {
        const i = (start + offset) % len;
        const opt = optsArr[i];
        if (isOptionDisabled(opt)) continue;
        const txt = String(opt.textContent || opt.label || '').trim().toLowerCase();
        if (txt.startsWith(typeaheadBuf)) {
          if (!isOpen) open();
          setHighlight(i, true);
          return;
        }
      }
    }

    function handleTriggerKeyDown(e) {
      if (e.isComposing || trigger.disabled) return;
      const key = e.key;
      if (!isOpen) {
        if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter' || key === ' ' || (e.altKey && key === 'ArrowDown')) {
          e.preventDefault();
          open();
          return;
        }
        if (key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          handleTypeahead(key);
        }
        return;
      }
      if (key === 'ArrowDown') {
        e.preventDefault();
        moveHighlight(1);
      } else if (key === 'ArrowUp') {
        e.preventDefault();
        moveHighlight(-1);
      } else if (key === 'Home') {
        e.preventDefault();
        setHighlight(findEnabledIndex(0, 1), true);
      } else if (key === 'End') {
        e.preventDefault();
        setHighlight(findEnabledIndex(selectEl.options.length - 1, -1), true);
      } else if (key === 'PageDown') {
        e.preventDefault();
        moveHighlight(6);
      } else if (key === 'PageUp') {
        e.preventDefault();
        moveHighlight(-6);
      } else if (key === 'Enter' || key === ' ') {
        e.preventDefault();
        if (highlightedIndex >= 0) commitIndex(highlightedIndex, { restoreFocus: true });
        else close({ restoreFocus: true });
      } else if (key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.__ocongEscapeHandled = true;
        close({ restoreFocus: true });
      } else if (key === 'Tab') {
        close({ restoreFocus: false });
      } else if (key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        handleTypeahead(key);
      }
    }

    // Open/toggle strictly on click (after full pointerdown->pointerup or touchstart->touchend)
    // so releasing the mouse button or lifting a finger can never light-dismiss the menu.
    trigger.addEventListener('click', (e) => {
      if (trigger.disabled) return;
      if (e.detail !== 0 && document.activeElement !== trigger) {
        try { trigger.focus({ preventScroll: true }); } catch {}
      }
      toggle();
    });
    trigger.addEventListener('keydown', handleTriggerKeyDown);
    trigger.addEventListener('blur', () => {
      if (!isOpen && selectEl._ocongPendingSync) {
        flushPendingSelectSync(selectEl, 'blur');
      }
    });

    // Keep focus on trigger when clicking an option with a mouse (without blocking scrollbar drag or touch scroll)
    listbox.addEventListener('mousedown', (e) => {
      if (e.target && typeof e.target.closest === 'function' && e.target.closest('.ocong-select-option')) {
        e.preventDefault();
      }
    });
    listbox.addEventListener('mousemove', (e) => {
      const optEl = e.target && typeof e.target.closest === 'function' ? e.target.closest('.ocong-select-option') : null;
      if (!optEl || optEl.getAttribute('aria-disabled') === 'true') return;
      const idx = Number(optEl.dataset.index);
      if (Number.isInteger(idx) && idx !== highlightedIndex) {
        setHighlight(idx, false);
      }
    });
    listbox.addEventListener('click', (e) => {
      const optEl = e.target && typeof e.target.closest === 'function' ? e.target.closest('.ocong-select-option') : null;
      if (!optEl || optEl.getAttribute('aria-disabled') === 'true') return;
      e.stopPropagation();
      const idx = Number(optEl.dataset.index);
      if (Number.isInteger(idx)) {
        commitIndex(idx, { restoreFocus: true });
      }
    });
    listbox.addEventListener('keydown', handleTriggerKeyDown);

    const onLabelClick = (e) => {
      if (e.target === trigger || trigger.contains(e.target)) return;
      e.preventDefault();
      if (trigger.disabled) return;
      try { trigger.focus({ preventScroll: true }); } catch {}
      toggle();
    };
    associatedLabels.forEach((lbl) => lbl.addEventListener('click', onLabelClick));

    const onSelectFocus = () => {
      if (trigger.isConnected && !trigger.disabled && !trigger.classList.contains('hidden')) {
        try { trigger.focus({ preventScroll: true }); } catch {}
      }
    };
    selectEl.addEventListener('focus', onSelectFocus);
    selectEl.addEventListener('change', syncUi);
    selectEl.addEventListener('input', syncUi);

    if (nativeSelectValueDesc && nativeSelectValueDesc.configurable) {
      try {
        Object.defineProperty(selectEl, 'value', {
          configurable: true,
          get() { return nativeSelectValueDesc.get.call(this); },
          set(v) {
            nativeSelectValueDesc.set.call(this, v);
            syncUi();
          }
        });
      } catch {}
    }
    if (nativeSelectIndexDesc && nativeSelectIndexDesc.configurable) {
      try {
        Object.defineProperty(selectEl, 'selectedIndex', {
          configurable: true,
          get() { return nativeSelectIndexDesc.get.call(this); },
          set(v) {
            nativeSelectIndexDesc.set.call(this, v);
            syncUi();
          }
        });
      } catch {}
    }
    if (nativeSelectDisabledDesc && nativeSelectDisabledDesc.configurable) {
      try {
        Object.defineProperty(selectEl, 'disabled', {
          configurable: true,
          get() { return nativeSelectDisabledDesc.get.call(this); },
          set(v) {
            nativeSelectDisabledDesc.set.call(this, v);
            syncUi();
          }
        });
      } catch {}
    }

    const observer = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => syncUi())
      : null;
    if (observer) {
      observer.observe(selectEl, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['class', 'disabled', 'aria-label', 'hidden', 'title', 'label']
      });
    }

    const controller = {
      selectEl,
      trigger,
      listbox,
      open,
      close,
      toggle,
      syncUi,
      repositionOrClose,
      containsTarget(target) {
        if (!target) return false;
        return target === trigger || trigger.contains(target) || target === listbox || listbox.contains(target);
      },
      isLabelTarget(target) {
        if (!target) return false;
        return associatedLabels.some((lbl) => lbl === target || lbl.contains(target));
      },
      destroy() {
        close({ restoreFocus: false, skipPendingFlush: true });
        if (observer) observer.disconnect();
        associatedLabels.forEach((lbl) => lbl.removeEventListener('click', onLabelClick));
        selectEl.removeEventListener('focus', onSelectFocus);
        selectEl.removeEventListener('change', syncUi);
        selectEl.removeEventListener('input', syncUi);
        if (listbox.parentNode) listbox.parentNode.removeChild(listbox);
        if (trigger.parentNode) trigger.parentNode.removeChild(trigger);
        delete selectEl._ocongTrigger;
        delete selectEl._ocongSyncUi;
        delete selectEl._ocongOpen;
      }
    };

    selectEl._ocongTrigger = trigger;
    selectEl._ocongSyncUi = syncUi;
    selectEl._ocongOpen = false;
    customSelectControllers.set(selectEl, controller);
    syncUi();
    return controller;
  }

  function enhanceCustomSelects(root = document) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    cleanupDisconnectedCustomSelects();
    root.querySelectorAll('select').forEach((sel) => initCustomSelect(sel));
  }

  function closePopoversAndMenus(opts = {}) {
    let closed = false;
    if (!opts?.exceptCustomSelect && closeActiveCustomSelect({ restoreFocus: false })) {
      closed = true;
    }
    if (el.toolsPopover && !el.toolsPopover.classList.contains('hidden')) {
      el.toolsPopover.classList.add('hidden');
      el.plusToolsBtn?.setAttribute('aria-expanded', 'false');
      closed = true;
    }
    if (el.composerOverflowMenu && !el.composerOverflowMenu.classList.contains('hidden')) {
      el.composerOverflowMenu.classList.add('hidden');
      el.composerMoreBtn?.setAttribute('aria-expanded', 'false');
      closed = true;
    }
    if (el.convContextMenu && !el.convContextMenu.classList.contains('hidden')) {
      el.convContextMenu.classList.add('hidden');
      activeConvMenuAnchor?.setAttribute?.('aria-expanded', 'false');
      activeConvMenuAnchor = null;
      closed = true;
    }
    if (!opts?.exceptWorkspace && window.OcongWorkspace?.closeAllFloatingMenus?.() === true) {
      closed = true;
    }
    return closed;
  }

  function openModal(id) {
    const m = $(id);
    if (!m) return;
    closePopoversAndMenus();
    const wasVisible = !m.classList.contains('hidden');
    const existingIdx = modalStack.findIndex((entry) => entry.id === id);
    const existingPrev = existingIdx >= 0 ? modalStack[existingIdx].prevFocus : null;
    if (existingIdx >= 0) modalStack.splice(existingIdx, 1);
    const activeEl = document.activeElement;
    const prevFocus = (!wasVisible && activeEl && typeof activeEl.focus === 'function' && activeEl !== document.body)
      ? activeEl
      : existingPrev;
    m.classList.remove('hidden');
    modalStack.push({ id, prevFocus });
    syncModalStackZIndex();
    if (!wasVisible && !m.contains(document.activeElement)) {
      const focusTarget = m.querySelector(MODAL_FOCUSABLE_SELECTOR);
      if (focusTarget && typeof focusTarget.focus === 'function') {
        try { focusTarget.focus({ preventScroll: true }); } catch {}
      }
    }
  }

  function closeModal(id, opts = {}) {
    closeActiveCustomSelect({ restoreFocus: false });
    if (id === 'camera-modal') {
      stopCameraHardware();
    }
    if (id === 'premium-modal') {
      stopQrCountdown();
    }
    const m = $(id);
    if (m) {
      m.classList.add('hidden');
      m.style.removeProperty('z-index');
    }
    const idx = modalStack.findIndex((entry) => entry.id === id);
    const removed = idx >= 0 ? modalStack.splice(idx, 1)[0] : null;
    syncModalStackZIndex();
    if (!opts.skipFocusRestore && removed?.prevFocus && removed.prevFocus.isConnected) {
      const topEntry = modalStack[modalStack.length - 1];
      const topNode = topEntry ? $(topEntry.id) : null;
      if (!topNode || topNode.contains(removed.prevFocus)) {
        try { removed.prevFocus.focus({ preventScroll: true }); } catch {}
      }
    }
  }

  function closeTopModal() {
    syncModalStackZIndex();
    if (modalStack.length === 0) return false;
    const top = modalStack[modalStack.length - 1];
    closeModal(top.id);
    return true;
  }

  function closeAllModals() {
    stopCameraHardware();
    stopQrCountdown();
    document.querySelectorAll('.modal-backdrop').forEach((m) => {
      m.classList.add('hidden');
      m.style.removeProperty('z-index');
    });
    modalStack.length = 0;
    closePopoversAndMenus();
  }

  function showConfirm(title, message, onConfirm, options = {}) {
    el.confirmModalTitle.textContent = title;
    el.confirmModalMessage.textContent = message;
    const cancelBtn = document.querySelector('#confirm-modal .modal-footer-actions .modal-close');
    if (cancelBtn) cancelBtn.textContent = options?.cancelLabel || 'Batal';
    const okBtn = el.confirmModalOk.cloneNode(true);
    okBtn.disabled = false;
    okBtn.textContent = options?.confirmLabel || 'Lanjutkan';
    el.confirmModalOk.parentNode.replaceChild(okBtn, el.confirmModalOk);
    el.confirmModalOk = okBtn;
    okBtn.addEventListener('click', async () => {
      if (okBtn.disabled) return;
      okBtn.disabled = true;
      closeModal('confirm-modal');
      try {
        await onConfirm();
      } catch (err) {
        showToast(err?.message || 'Gagal menjalankan tindakan.', 'error');
      } finally {
        okBtn.disabled = false;
      }
    });
    openModal('confirm-modal');
  }

  function getCurrentPlaceholderLang() {
    return state.aiLanguage || 'automatic';
  }

  function getLocalizedPlaceholder(key) {
    const ph = window.OcongPlaceholders;
    if (ph && typeof ph.getPlaceholder === 'function') {
      return ph.getPlaceholder(key, getCurrentPlaceholderLang());
    }
    return '';
  }

  function syncPlaceholders(extra = {}) {
    const ph = window.OcongPlaceholders;
    if (!ph || typeof ph.applyLocalizedPlaceholders !== 'function') return;
    const meta = getSelectedByokProviderMeta();
    const terminalBusy = typeof window.OcongWorkspace?.isTerminalBusy === 'function'
      ? window.OcongWorkspace.isTerminalBusy()
      : false;
    ph.applyLocalizedPlaceholders(getCurrentPlaceholderLang(), {
      byokDefaultUrl: extra.byokDefaultUrl !== undefined ? extra.byokDefaultUrl : (meta?.defaultBaseUrl || ''),
      terminalBusy: extra.terminalBusy !== undefined ? extra.terminalBusy : terminalBusy
    });
  }

  function showPrompt(title, initialValue, onSubmit, options = {}) {
    el.promptModalTitle.textContent = title;
    const form = el.promptModalForm.cloneNode(true);
    el.promptModalForm.parentNode.replaceChild(form, el.promptModalForm);
    el.promptModalForm = form;
    el.promptModalInput = form.querySelector('#prompt-modal-input');
    el.promptModalInput.value = initialValue || '';
    const pKey = options.placeholderKey || '';
    if (pKey) {
      el.promptModalInput.dataset.promptPlaceholderKey = pKey;
    } else {
      delete el.promptModalInput.dataset.promptPlaceholderKey;
    }
    el.promptModalInput.placeholder = options.placeholder
      || (pKey ? getLocalizedPlaceholder(pKey) : '')
      || getLocalizedPlaceholder('prompt-modal-input')
      || 'Masukkan nilai...';
    form.querySelectorAll('.modal-close').forEach((btn) => {
      btn.addEventListener('click', () => closeModal('prompt-modal'));
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const val = el.promptModalInput.value.trim();
      closeModal('prompt-modal');
      await onSubmit(val);
    });
    openModal('prompt-modal');
    setTimeout(() => el.promptModalInput.focus(), 40);
  }

  // -------------------------------------------------------------------------
  // Theme & Settings Application
  // -------------------------------------------------------------------------

  function applySettingsToUI(opts = {}) {
    const force = Boolean(opts.force);
    const theme = state.settings.theme === 'light' ? 'light' : 'dark';
    document.body.setAttribute('data-theme', theme);
    document.documentElement.classList.toggle('dark', theme === 'dark');
    window.OcongHybrid?.app?.setTheme?.(theme);

    const darkSheet = $('hljs-theme-dark');
    const lightSheet = $('hljs-theme-light');
    if (darkSheet && lightSheet) {
      darkSheet.disabled = theme !== 'dark';
      lightSheet.disabled = theme !== 'light';
    }

    const prefs = state.settings.preferences || {};
    const fontMap = { small: '14px', medium: '15px', large: '16.5px' };
    const fontSizeVal = prefs.fontSize || 'medium';
    const codeFontSizeVal = prefs.codeFontSize || '13px';
    document.documentElement.style.setProperty('--chat-font-size', fontMap[prefs.fontSize] || '15px');
    document.documentElement.style.setProperty('--code-font-size', codeFontSizeVal);

    if (el.settingsThemeSelect && el.settingsThemeSelect.value !== theme && (force || !isSelectInteracting(el.settingsThemeSelect))) {
      el.settingsThemeSelect.value = theme;
    }
    if (el.settingsFontSize && el.settingsFontSize.value !== fontSizeVal && (force || !isSelectInteracting(el.settingsFontSize))) {
      el.settingsFontSize.value = fontSizeVal;
    }
    if (el.settingsCodeFontSize && el.settingsCodeFontSize.value !== codeFontSizeVal && (force || !isSelectInteracting(el.settingsCodeFontSize))) {
      el.settingsCodeFontSize.value = codeFontSizeVal;
    }
    if (el.settingsEnterSend) {
      el.settingsEnterSend.checked = prefs.enterToSend !== false;
    }

    if (el.settingsAiLangSelect) {
      const existingVal = state.aiLanguage || 'automatic';
      const keepingCustomDraft = Boolean(
        !force &&
        el.settingsAiLangSelect.value === '__custom__' &&
        (document.activeElement === el.settingsAiLangCustom || (opts.preserveCustomDraft && el.settingsAiLangCustom?.value.trim()))
      );
      if (Array.isArray(state.languageCatalog) && state.languageCatalog.length > 0) {
        const langItems = state.languageCatalog.map((item) => {
          const displayLabel = item.label || item.nativeLabel || item.nativeName || item.code;
          return {
            value: item.code,
            label: item.code === 'automatic'
              ? displayLabel
              : (displayLabel.includes(`(${item.code})`) ? displayLabel : `${displayLabel} (${item.code})`)
          };
        });
        langItems.push({ value: '__custom__', label: 'Bahasa Lainnya (Kode Kustom)...' });
        const hasInList = state.languageCatalog.some((l) => l.code === existingVal);
        const desiredLang = hasInList ? existingVal : '__custom__';
        syncSelectOptions(el.settingsAiLangSelect, langItems, keepingCustomDraft ? undefined : desiredLang, {
          deferIfFocused: !force,
          preserveValueIfFocused: !force
        });
        if (!keepingCustomDraft && el.settingsAiLangCustom) {
          if (hasInList) {
            if (force || document.activeElement !== el.settingsAiLangCustom) {
              el.settingsAiLangCustom.value = '';
            }
            el.settingsAiLangCustom.classList.add('hidden');
          } else {
            if (force || document.activeElement !== el.settingsAiLangCustom) {
              el.settingsAiLangCustom.value = existingVal;
            }
            el.settingsAiLangCustom.classList.remove('hidden');
          }
        }
      } else if (!keepingCustomDraft) {
        const hasOpt = Array.from(el.settingsAiLangSelect.options).some((o) => o.value === existingVal);
        if (hasOpt) {
          if (el.settingsAiLangSelect.value !== existingVal && (force || !isSelectInteracting(el.settingsAiLangSelect))) {
            el.settingsAiLangSelect.value = existingVal;
          }
          if (el.settingsAiLangCustom) el.settingsAiLangCustom.classList.add('hidden');
        } else {
          if (el.settingsAiLangSelect.value !== '__custom__' && (force || !isSelectInteracting(el.settingsAiLangSelect))) {
            el.settingsAiLangSelect.value = '__custom__';
          }
          if (el.settingsAiLangCustom) {
            if (force || document.activeElement !== el.settingsAiLangCustom) {
              el.settingsAiLangCustom.value = existingVal;
            }
            el.settingsAiLangCustom.classList.remove('hidden');
          }
        }
      }
    }
    if (el.settingsAiLangMode) {
      const targetMode = state.aiLanguage === 'automatic' ? 'auto' : (state.aiLanguageMode || 'fixed');
      if (el.settingsAiLangMode.value !== targetMode && (force || !isSelectInteracting(el.settingsAiLangMode))) {
        el.settingsAiLangMode.value = targetMode;
      }
    }

    window.OcongPlaceholders?.persistUiLanguage?.(state.aiLanguage);
    syncPlaceholders();

    if (window.OcongWorkspace && typeof window.OcongWorkspace.onThemeChange === 'function') {
      window.OcongWorkspace.onThemeChange(theme);
    }
  }

  async function loadSettings() {
    const seq = ++settingsLoadSeq;
    try {
      const data = await apiFetch('/api/settings');
      if (seq !== settingsLoadSeq) return;
      state.settings = {
        theme: data.theme || 'dark',
        preferences: data.preferences || { enterToSend: true, fontSize: 'medium', codeFontSize: '13px' }
      };
      state.aiLanguage = data.aiLanguage || 'automatic';
      state.aiLanguageMode = data.aiLanguageMode || (state.aiLanguage === 'automatic' ? 'auto' : 'fixed');
      lastConfirmedAiLanguage = state.aiLanguage;
      lastConfirmedAiLanguageMode = state.aiLanguageMode;
      if (Array.isArray(data.languageCatalog)) {
        state.languageCatalog = data.languageCatalog;
      }
      applySettingsToUI({ preserveCustomDraft: true });
    } catch {
      if (seq !== settingsLoadSeq) return;
      applySettingsToUI({ preserveCustomDraft: true });
    }
  }

  async function saveSettings(patch, opts = {}) {
    const seq = ++settingsLoadSeq;
    const prevSettings = {
      theme: state.settings.theme,
      preferences: { ...(state.settings.preferences || {}) }
    };
    const prevLang = opts.prevAiLanguage !== undefined ? opts.prevAiLanguage : lastConfirmedAiLanguage;
    const prevMode = opts.prevAiLanguageMode !== undefined ? opts.prevAiLanguageMode : lastConfirmedAiLanguageMode;
    try {
      const data = await apiFetch('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify(patch)
      });
      if (seq !== settingsLoadSeq) return;
      state.settings = {
        theme: data.theme || patch.theme || state.settings.theme || 'dark',
        preferences: data.preferences || {
          ...(state.settings.preferences || {}),
          ...(patch.preferences || {})
        }
      };
      state.aiLanguage = data.aiLanguage || patch.aiLanguage || state.aiLanguage;
      state.aiLanguageMode = data.aiLanguageMode || patch.aiLanguageMode || state.aiLanguageMode;
      lastConfirmedAiLanguage = state.aiLanguage;
      lastConfirmedAiLanguageMode = state.aiLanguageMode;
      if (Array.isArray(data.languageCatalog)) state.languageCatalog = data.languageCatalog;
      applySettingsToUI({ force: true });
      if (!opts.silent) {
        showToast('Pengaturan disimpan.', 'success');
      }
    } catch (err) {
      if (seq === settingsLoadSeq) {
        state.settings = prevSettings;
        state.aiLanguage = prevLang;
        state.aiLanguageMode = prevMode;
        applySettingsToUI({ force: true });
      }
      showToast(err.message || 'Gagal menyimpan pengaturan.', 'error');
    }
  }

  // -------------------------------------------------------------------------
  // Account Tab: Custom AI / API Key (BYOK) Management
  // -------------------------------------------------------------------------

  function getSelectedByokProviderMeta() {
    const pid = String(el.byokProviderSelect?.value || state.byokConfig?.providerId || 'openai').trim().toLowerCase();
    return (state.byokProviders || []).find((p) => p.id === pid) || null;
  }

  function syncByokProviderVisibility() {
    if (!el.byokBaseUrlGroup || !el.byokProviderSelect) return;
    const meta = getSelectedByokProviderMeta();
    const pid = el.byokProviderSelect.value;
    const showBaseUrl = meta ? Boolean(meta.requiresBaseUrl || meta.allowCustomBaseUrl) : (pid === 'custom_openai' || pid === 'nvidia' || pid === 'openai');
    el.byokBaseUrlGroup.classList.toggle('hidden', !showBaseUrl);
    if (el.byokBaseUrlInput) {
      el.byokBaseUrlInput.placeholder = (meta && meta.defaultBaseUrl)
        ? meta.defaultBaseUrl
        : (getLocalizedPlaceholder('byok-base-url-input') || 'https://api.example.com/v1');
    }
  }

  function renderByokStatusBadge(testStatus, statusLabel, customMessage = '') {
    if (!el.byokStatusBadge) return;
    const validStatuses = ['connected', 'saved', 'invalid_api_key', 'model_unavailable', 'unreachable', 'not_configured'];
    const cleanStatus = validStatuses.includes(testStatus) ? testStatus : 'not_configured';
    const labelMap = {
      connected: 'Terhubung',
      saved: 'Tersimpan, belum diuji',
      invalid_api_key: 'API key tidak valid',
      model_unavailable: 'Model tidak tersedia',
      unreachable: 'Endpoint tidak dapat dijangkau',
      not_configured: 'Belum dikonfigurasi'
    };
    el.byokStatusBadge.className = `byok-status-badge status-${cleanStatus}`;
    el.byokStatusBadge.textContent = statusLabel || labelMap[cleanStatus] || 'Belum dikonfigurasi';
    if (el.byokStatusMessage) {
      el.byokStatusMessage.textContent = customMessage || '';
    }
  }

  function isByokCurrentlyActive() {
    return Boolean(state.byokConfig?.enabled && state.byokConfig?.hasApiKey);
  }

  function renderByokCapabilities(caps) {
    if (!el.byokCapabilitiesRow) return;
    el.byokCapabilitiesRow.innerHTML = '';
    if (!caps || typeof caps !== 'object') {
      el.byokCapabilitiesRow.classList.add('hidden');
      return;
    }
    const items = [];
    if (caps.streaming) items.push('Streaming');
    if (caps.tools) {
      items.push('Tool Calling');
    } else if (caps.chat) {
      items.push('Structured Fallback');
    }
    if (caps.structured_output) items.push('JSON Mode');
    if (caps.vision) items.push('Vision');
    if (caps.reasoning) items.push('Reasoning');
    if (Number(caps.max_context || 0) >= 1000) {
      items.push(`Context ${Math.round(Number(caps.max_context) / 1000)}K`);
    }
    if (Number(caps.max_output || 0) > 0) {
      items.push(`Max Output ${Number(caps.max_output).toLocaleString('id-ID')}`);
    }
    if (items.length === 0 && !caps.capability_summary) {
      el.byokCapabilitiesRow.classList.add('hidden');
      return;
    }
    items.forEach((label) => {
      const chip = document.createElement('span');
      chip.className = 'byok-cap-chip';
      chip.textContent = label;
      el.byokCapabilitiesRow.appendChild(chip);
    });
    if (caps.capability_summary) {
      const summaryEl = document.createElement('div');
      summaryEl.className = 'byok-cap-summary';
      summaryEl.textContent = String(caps.capability_summary);
      el.byokCapabilitiesRow.appendChild(summaryEl);
    }
    el.byokCapabilitiesRow.classList.remove('hidden');
  }

  function renderByokConfigToUI(opts = {}) {
    const cfg = state.byokConfig;
    if (!cfg || !el.byokEnabledToggle) return;
    const preserveDraft = Boolean(opts.preserveDraft);
    const keepDraft = Boolean(preserveDraft && byokFormDirty);
    if (el.byokProviderSelect && Array.isArray(state.byokProviders) && state.byokProviders.length > 0) {
      const providerItems = state.byokProviders.map((p) => ({ value: p.id, label: p.label }));
      syncSelectOptions(
        el.byokProviderSelect,
        providerItems,
        keepDraft ? undefined : (cfg.providerId || 'openai'),
        { deferIfFocused: preserveDraft, preserveValueIfFocused: preserveDraft }
      );
    }
    if (!keepDraft) {
      el.byokEnabledToggle.checked = Boolean(cfg.enabled);
      if (el.byokProviderSelect && cfg.providerId && (!preserveDraft || !isSelectInteracting(el.byokProviderSelect))) {
        if (el.byokProviderSelect.value !== cfg.providerId) {
          el.byokProviderSelect.value = cfg.providerId;
        }
      }
      if (el.byokBaseUrlInput) el.byokBaseUrlInput.value = cfg.baseUrl || '';
      if (el.byokModelInput) el.byokModelInput.value = cfg.modelId || '';
      if (el.byokApiKeyInput && (!preserveDraft || !el.byokApiKeyInput.value)) {
        el.byokApiKeyInput.value = '';
        el.byokApiKeyInput.type = 'password';
        if (el.byokToggleKeyVis) el.byokToggleKeyVis.textContent = 'Lihat';
      }
    }
    if (el.byokKeySavedHint) {
      el.byokKeySavedHint.textContent = cfg.hasApiKey
        ? `Key tersimpan: ${cfg.apiKeyMasked || '••••••••'} (terenkripsi di server)`
        : 'Belum ada API key tersimpan.';
    }
    if (el.byokDeleteBtn) {
      el.byokDeleteBtn.classList.toggle('hidden', !cfg.hasApiKey);
    }
    syncByokProviderVisibility();
    renderByokStatusBadge(cfg.testStatus, cfg.statusLabel, cfg.lastTestMessage || '');
    renderByokCapabilities(cfg.hasApiKey || cfg.modelId ? cfg.capabilities : null);
    updateUserUI();
  }

  async function loadByokConfig() {
    if (!state.token) return;
    const seq = ++byokLoadSeq;
    try {
      const data = await apiFetch('/api/account/ai-provider');
      if (seq !== byokLoadSeq) return;
      state.byokConfig = data.config || null;
      if (Array.isArray(data.providers)) {
        state.byokProviders = data.providers;
      }
      renderByokConfigToUI({ preserveDraft: true });
    } catch {
      // Keep existing UI state silently if settings tab not opened yet
    }
  }

  async function fetchByokModels() {
    if (!el.byokProviderSelect) return;
    const seq = ++byokModelsSeq;
    const providerId = el.byokProviderSelect.value;
    const baseUrl = el.byokBaseUrlInput ? el.byokBaseUrlInput.value.trim() : '';
    const apiKey = el.byokApiKeyInput ? el.byokApiKeyInput.value.trim() : '';
    if (el.byokFetchModelsBtn && !el.byokFetchModelsBtn.dataset.origLabel) {
      el.byokFetchModelsBtn.dataset.origLabel = el.byokFetchModelsBtn.textContent;
    }
    const origText = el.byokFetchModelsBtn?.dataset.origLabel || el.byokFetchModelsBtn?.textContent || 'Ambil Daftar Model';
    if (el.byokFetchModelsBtn) {
      el.byokFetchModelsBtn.disabled = true;
      el.byokFetchModelsBtn.textContent = 'Memuat...';
    }
    try {
      const data = await apiFetch('/api/account/ai-provider/models', {
        method: 'POST',
        body: JSON.stringify({
          providerId,
          baseUrl,
          apiKey: apiKey || undefined
        })
      });
      if (seq !== byokModelsSeq || el.byokProviderSelect?.value !== providerId) return;
      const list = Array.isArray(data.models) ? data.models : [];
      state.byokModels = list;
      if (el.byokModelSelect) {
        if (list.length > 0) {
          const curModel = el.byokModelInput ? el.byokModelInput.value.trim() : '';
          const hasCurInList = Boolean(curModel && list.some((m) => m.id === curModel));
          const modelItems = list.map((m) => ({
            value: m.id,
            label: m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id
          }));
          if (curModel && !hasCurInList) {
            modelItems.unshift({ value: '', label: '-- Pilih model dari daftar --' });
          }
          const desiredModelVal = hasCurInList ? curModel : (curModel ? '' : list[0].id);
          syncSelectOptions(el.byokModelSelect, modelItems, desiredModelVal, { allowEmpty: true });
          el.byokModelSelect.classList.remove('hidden');
          if (el.byokModelInput && !curModel) {
            el.byokModelInput.value = list[0].id;
          }
          showToast(`Berhasil memuat ${list.length} model dari provider.`, 'success');
        } else {
          syncSelectOptions(el.byokModelSelect, [], '', { allowEmpty: true });
          el.byokModelSelect.classList.add('hidden');
          showToast('Endpoint tidak mengembalikan daftar model; silakan ketik Model ID manual.', 'info');
        }
      }
    } catch (err) {
      if (seq !== byokModelsSeq || el.byokProviderSelect?.value !== providerId) return;
      if (el.byokModelSelect) {
        syncSelectOptions(el.byokModelSelect, [], '', { allowEmpty: true });
        el.byokModelSelect.classList.add('hidden');
      }
      showToast(err.message || 'Gagal mengambil daftar model. Anda tetap bisa isi Model ID manual.', 'error');
    } finally {
      if (seq === byokModelsSeq && el.byokFetchModelsBtn) {
        el.byokFetchModelsBtn.disabled = false;
        el.byokFetchModelsBtn.textContent = el.byokFetchModelsBtn.dataset.origLabel || origText;
      }
    }
  }

  async function testByokConnection() {
    if (!el.byokProviderSelect) return;
    const providerId = el.byokProviderSelect.value;
    const baseUrl = el.byokBaseUrlInput ? el.byokBaseUrlInput.value.trim() : '';
    const modelId = el.byokModelInput ? el.byokModelInput.value.trim() : '';
    const apiKey = el.byokApiKeyInput ? el.byokApiKeyInput.value.trim() : '';
    const origText = el.byokTestBtn.textContent;
    el.byokTestBtn.disabled = true;
    el.byokTestBtn.textContent = 'Menguji...';
    try {
      const testFetchInit = window.OcongHybrid?.buildAuthFetchOptions
        ? window.OcongHybrid.buildAuthFetchOptions({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              providerId,
              baseUrl,
              modelId,
              apiKey: apiKey || undefined
            })
          }, state.token)
        : {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${state.token}`
            },
            body: JSON.stringify({
              providerId,
              baseUrl,
              modelId,
              apiKey: apiKey || undefined
            })
          };
      const res = await fetch(apiUrl('/api/account/ai-provider/test'), testFetchInit);
      const refreshedToken = res.headers.get('X-Refreshed-Token');
      if (refreshedToken && !isHybridCookieMode()) {
        persistToken(refreshedToken);
      }
      if (res.status === 401) {
        handleForceLogout('Sesi lu ditolak server. Login ulang dulu ya!');
        return;
      }
      const data = await res.json().catch(() => ({}));
      const resolvedStatus = data.testStatus || (res.ok ? 'connected' : 'unreachable');
      const resolvedMsg = data.message || data.error || '';
      renderByokStatusBadge(resolvedStatus, data.statusLabel, resolvedMsg);
      if (data.capabilities) renderByokCapabilities(data.capabilities);
      if (state.byokConfig) {
        state.byokConfig = {
          ...state.byokConfig,
          testStatus: resolvedStatus,
          statusLabel: data.statusLabel || state.byokConfig.statusLabel,
          lastTestMessage: resolvedMsg,
          ...(data.capabilities ? { capabilities: data.capabilities } : {})
        };
      }
      if (res.ok && data.ok) {
        showToast(data.message || 'Koneksi Custom AI berhasil!', 'success');
      } else {
        showToast(data.error || data.message || 'Pengujian koneksi gagal.', 'error');
      }
    } catch (err) {
      renderByokStatusBadge('unreachable', 'Endpoint tidak dapat dijangkau', err.message || 'Koneksi gagal.');
      showToast(err.message || 'Gagal menghubungi server pengujian.', 'error');
    } finally {
      el.byokTestBtn.disabled = false;
      el.byokTestBtn.textContent = origText;
    }
  }

  async function saveByokConfig(overrideEnabled = null) {
    if (!el.byokProviderSelect) return;
    const seq = ++byokLoadSeq;
    const enabled = overrideEnabled !== null ? Boolean(overrideEnabled) : Boolean(el.byokEnabledToggle?.checked);
    const providerId = el.byokProviderSelect.value;
    const baseUrl = el.byokBaseUrlInput ? el.byokBaseUrlInput.value.trim() : '';
    const modelId = el.byokModelInput ? el.byokModelInput.value.trim() : '';
    const apiKey = el.byokApiKeyInput ? el.byokApiKeyInput.value.trim() : '';

    const origText = el.byokSaveBtn.textContent;
    el.byokSaveBtn.disabled = true;
    el.byokSaveBtn.textContent = 'Menyimpan...';
    try {
      const data = await apiFetch('/api/account/ai-provider', {
        method: 'PUT',
        body: JSON.stringify({
          enabled,
          providerId,
          baseUrl,
          modelId,
          ...(apiKey ? { apiKey } : {})
        })
      });
      if (seq !== byokLoadSeq) return;
      byokFormDirty = false;
      if (data.config) {
        state.byokConfig = data.config;
        renderByokConfigToUI({ preserveDraft: false });
      }
      showToast(data.message || 'Konfigurasi Custom AI disimpan.', 'success');
    } catch (err) {
      if (seq === byokLoadSeq && overrideEnabled !== null && el.byokEnabledToggle && state.byokConfig) {
        el.byokEnabledToggle.checked = Boolean(state.byokConfig.enabled);
      }
      showToast(err.message || 'Gagal menyimpan Custom AI.', 'error');
    } finally {
      el.byokSaveBtn.disabled = false;
      el.byokSaveBtn.textContent = origText;
    }
  }

  function deleteByokConfig() {
    showConfirm('Hapus Custom API Key?', 'API key terenkripsi Anda akan dihapus dan akun kembali memakai AI bawaan Chat Ocong.', async () => {
      const seq = ++byokLoadSeq;
      byokModelsSeq++;
      try {
        const data = await apiFetch('/api/account/ai-provider', { method: 'DELETE' });
        if (seq !== byokLoadSeq) return;
        byokFormDirty = false;
        state.byokConfig = data.config || null;
        state.byokModels = [];
        if (el.byokModelSelect) {
          syncSelectOptions(el.byokModelSelect, [], '', { allowEmpty: true });
          el.byokModelSelect.classList.add('hidden');
        }
        renderByokConfigToUI({ preserveDraft: false });
        showToast(data.message || 'API key dihapus.', 'success');
      } catch (err) {
        showToast(err.message || 'Gagal menghapus API key.', 'error');
      }
    });
  }

  // -------------------------------------------------------------------------
  // Auth Flow
  // -------------------------------------------------------------------------

  function applyAdminSetupUI(setupRequired) {
    adminPortalState.setupRequired = Boolean(setupRequired);
    if (el.adminSetupConfirmGroup) {
      el.adminSetupConfirmGroup.classList.toggle('hidden', !adminPortalState.setupRequired);
    }
    if (el.adminPasswordLabel) {
      el.adminPasswordLabel.textContent = adminPortalState.setupRequired
        ? 'Buat Password Admin Pertama Kali'
        : 'Password Admin';
    }
    if (el.adminSubmitLabel) {
      el.adminSubmitLabel.textContent = adminPortalState.setupRequired
        ? 'Simpan & Masuk sebagai Admin'
        : 'Masuk sebagai Admin';
    }
    if (el.adminAuthNotice) {
      el.adminAuthNotice.textContent = adminPortalState.setupRequired
        ? 'Password Admin belum ada di database D1. Isi email admin dan buat password admin pertama kali.'
        : 'Mode Login Admin · Akses langsung database Cloudflare D1 (Tanpa opsi daftar akun baru)';
    }
  }

  async function refreshAdminAuthStatus() {
    try {
      const data = await apiFetch('/api/admin/auth-status');
      applyAdminSetupUI(Boolean(data?.setupRequired));
    } catch {
      applyAdminSetupUI(false);
    }
  }

  function setAuthMode(mode) {
    const isAdmin = mode === 'admin';
    const isLogin = mode === 'login';
    if (el.authRoleBar) el.authRoleBar.classList.toggle('hidden', isAdmin);
    if (el.authTabs) el.authTabs.classList.toggle('hidden', isAdmin);
    el.tabLogin.classList.toggle('active', isLogin);
    el.tabRegister.classList.toggle('active', mode === 'register');
    el.loginForm.classList.toggle('hidden', isAdmin || !isLogin);
    el.registerForm.classList.toggle('hidden', isAdmin || isLogin);
    if (el.adminLoginForm) el.adminLoginForm.classList.toggle('hidden', !isAdmin);
    el.authError.classList.add('hidden');
    if (isAdmin) {
      refreshAdminAuthStatus();
      setTimeout(() => {
        if (el.adminEmail && !el.adminEmail.value) el.adminEmail.focus();
        else if (el.adminPassword) el.adminPassword.focus();
      }, 40);
    }
  }

  function showAuthError(msg) {
    el.authError.textContent = msg;
    el.authError.classList.remove('hidden');
  }

  function setBtnLoading(btn, loading) {
    btn.disabled = loading;
    const spinner = btn.querySelector('.spinner');
    if (spinner) spinner.classList.toggle('hidden', !loading);
  }

  function updateUserUI() {
    if (!state.user) return;
    const isAdminAI = Boolean(state.user.isAdminSession);
    const isPro = isAdminAI || String(state.user.plan || 'free').toLowerCase() === 'pro';
    const name = state.user.username || state.user.email.split('@')[0] || 'Coder';
    el.userDisplayName.textContent = name;
    el.userPlanStatus.textContent = isAdminAI ? 'Admin Unrestricted' : (isPro ? 'Premium Pro' : 'Gratis');
    const initials = name.slice(0, 2).toUpperCase();
    const avatarUrl = typeof state.user.avatarUrl === 'string' && state.user.avatarUrl.startsWith('https://')
      ? state.user.avatarUrl
      : '';
    if (el.userAvatar) {
      el.userAvatar.textContent = '';
      if (avatarUrl) {
        const img = document.createElement('img');
        img.src = avatarUrl;
        img.alt = name;
        img.className = 'user-avatar-img';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', () => {
          el.userAvatar.textContent = initials;
        });
        el.userAvatar.appendChild(img);
      } else {
        el.userAvatar.textContent = initials;
      }
    }
    el.settingsEmail.textContent = state.user.email;
    const provider = String(state.user.authProvider || 'local');
    const hasLocalPassword = state.user.hasPassword !== false;
    const hasGoogle = Boolean(state.user.hasGoogle) || provider === 'google' || provider === 'local+google';
    if (el.settingsAuthProvider) {
      el.settingsAuthProvider.textContent =
        hasLocalPassword && hasGoogle
          ? 'Metode login aktif: Email & Password + Google'
          : (hasGoogle
              ? 'Metode login aktif: Google (dapat ditambah Password Email)'
              : 'Metode login aktif: Email & Password (dapat dihubungkan ke Google)');
    }
    if (el.settingsBadgeEmail) {
      el.settingsBadgeEmail.textContent = hasLocalPassword ? 'Email & Password: Aktif' : 'Email & Password: Belum diset';
      el.settingsBadgeEmail.classList.toggle('connected', hasLocalPassword);
      el.settingsBadgeEmail.classList.toggle('disconnected', !hasLocalPassword);
    }
    if (el.settingsBadgeGoogle) {
      el.settingsBadgeGoogle.textContent = hasGoogle ? 'Google: Terhubung' : 'Google: Belum terhubung';
      el.settingsBadgeGoogle.classList.toggle('connected', hasGoogle);
      el.settingsBadgeGoogle.classList.toggle('disconnected', !hasGoogle);
    }
    if (el.settingsLinkGoogleBtn) {
      el.settingsLinkGoogleBtn.classList.toggle('hidden', hasGoogle);
    }
    if (el.pwCurrent) {
      el.pwCurrent.classList.toggle('hidden', !hasLocalPassword);
    }
    if (el.settingsPwLabel) {
      el.settingsPwLabel.textContent = hasLocalPassword ? 'Ubah Password' : 'Buat Password Login Email';
    }
    if (el.settingsPwDesc) {
      el.settingsPwDesc.textContent = hasLocalPassword
        ? 'Perbarui password untuk login menggunakan email.'
        : 'Akun ini belum memiliki password. Buat password agar Anda juga bisa login via Email & Password.';
    }
    if (el.changePasswordBtn) {
      el.changePasswordBtn.textContent = hasLocalPassword ? 'Perbarui Password' : 'Buat Password';
    }
    el.settingsUsername.value = name;

    if (el.claimOfferBtn) el.claimOfferBtn.classList.toggle('is-pro', isPro);
    if (el.claimOfferLabel) {
      el.claimOfferLabel.textContent = isAdminAI
        ? 'Mode Admin Aktif'
        : (isPro ? 'Premium Pro Aktif' : 'Upgrade Premium');
    }
    const byokActive = isByokCurrentlyActive();
    const byokLabel = byokActive
      ? `${state.byokConfig?.modelId || state.byokConfig?.providerId || 'Custom AI'}`
      : '';
    if (el.emptySubtitle) {
      el.emptySubtitle.textContent = byokActive
        ? `Custom AI (${byokLabel}) aktif — bebas buat project & kode dari nol, multi-file, dan buka di Workspace Preview!`
        : (isAdminAI
            ? 'Mode Admin Unrestricted aktif — bebas coding dari nol, Web Search & External RAG otomatis, dan bahas topik apa saja tanpa batasan.'
            : (isPro
                ? 'Mode Premium Pro aktif — NVIDIA NIM (Kimi K3.1 Pro / MiniMax M3.1 Flash) + Web Search & External RAG otomatis siap bantu bikin kode dari nol atau debug project lu!'
                : 'Mode Gratis (Groq AI) siap benerin kode lu + Web Search otomatis untuk pencarian info terbaru.'));
    }
    if (el.composerFootnote) {
      el.composerFootnote.textContent = byokActive
        ? `Custom AI (${state.byokConfig?.providerId || 'BYOK'}) aktif · Full Coding dari nol, Agentic Coding & Workspace Preview terbuka.`
        : (isAdminAI
            ? 'Mode Admin Unrestricted · Web Search & External RAG Otomatis · Tanpa batasan aturan.'
            : (isPro
                ? 'Mode Premium Pro · Web Search & External RAG Otomatis · Bebas bikin kode dari nol & analisis media.'
                : 'Mode Gratis · Groq AI + Web Search Otomatis · Perbaikan & analisis kode. Upgrade Premium untuk bikin kode dari nol.'));
    }
    if (el.settingsPlanBadge) {
      el.settingsPlanBadge.textContent = isAdminAI ? 'Admin Unrestricted' : (isPro ? 'Premium Pro' : 'Gratis');
      el.settingsPlanBadge.classList.toggle('pro', isPro);
      el.settingsPlanBadge.classList.toggle('free', !isPro);
    }
    if (el.settingsPlanDesc) {
      el.settingsPlanDesc.textContent = isAdminAI
        ? 'Akun Admin aktif · AI bebas tanpa aturan ketat (Web Search & External RAG Otomatis)'
        : (isPro
            ? 'Paket Premium Pro aktif · Web Search & External RAG Otomatis, bebas bikin kode dari nol'
            : 'Paket Gratis (Groq AI) · Perbaikan kode + Web Search Otomatis (limit QR 1x / 24 jam)');
    }
    if (el.settingsUpgradeBtn) {
      el.settingsUpgradeBtn.textContent = isPro ? 'Lihat Paket' : 'Upgrade QR';
    }
    if (el.topbarBackAdminBtn) {
      el.topbarBackAdminBtn.classList.toggle('hidden', !isAdminAI);
    }
    syncOverflowControlStates();
    if (window.OcongWorkspace && typeof window.OcongWorkspace.onSessionUpdate === 'function') {
      window.OcongWorkspace.onSessionUpdate(state.user);
    }
  }

  function syncOverflowControlStates() {
    if (el.overflowThinkingState) {
      el.overflowThinkingState.textContent = state.thinkingMode ? 'ON' : 'OFF';
      el.overflowThinkingState.classList.toggle('on', Boolean(state.thinkingMode));
    }
  }

  function setProjectChatContext(projectId = '', projectName = '', activeFilePath = '') {
    state.activeWorkspaceProjectId = String(projectId || '').trim();
    state.activeWorkspaceProjectName = String(projectName || '').trim();
    state.activeWorkspaceFilePath = String(activeFilePath || '').trim();
    if (el.activeProjectChatPill) {
      el.activeProjectChatPill.classList.toggle('hidden', !state.activeWorkspaceProjectId);
    }
    if (el.activeProjectChatName) {
      const filePart = state.activeWorkspaceFilePath ? ` · ${state.activeWorkspaceFilePath}` : '';
      el.activeProjectChatName.textContent = state.activeWorkspaceProjectName
        ? `Proyek: ${state.activeWorkspaceProjectName}${filePart}`
        : 'Konteks Proyek Aktif';
    }
  }

  function toggleMainSidebar(forceCollapse) {
    if (!el.appShell) return;
    if (window.innerWidth <= 768) {
      const shouldOpen = forceCollapse === undefined
        ? !el.appShell.classList.contains('mobile-sidebar-open')
        : !forceCollapse;
      if (shouldOpen) {
        el.appShell.classList.add('mobile-sidebar-open');
        el.sidebarBackdrop?.classList.remove('hidden');
      } else {
        closeMobileSidebar();
      }
      return;
    }
    if (typeof forceCollapse === 'boolean') {
      el.appShell.classList.toggle('sidebar-collapsed', forceCollapse);
    } else {
      el.appShell.classList.toggle('sidebar-collapsed');
    }
    window.OcongWorkspace?.onLayoutResize?.();
  }

  function enterWorkspaceView(projectId = '') {
    if (!state.user) return;
    closeMobileSidebar();
    window.OcongPlugins?.closeEcosystemViews?.();
    if (el.appShell && window.innerWidth > 768) {
      if (el.workspaceShell?.classList.contains('hidden')) {
        state._chatSidebarWasCollapsed = el.appShell.classList.contains('sidebar-collapsed');
      }
      el.appShell.classList.add('sidebar-collapsed');
    }
    if (el.mainChat) el.mainChat.classList.add('hidden');
    if (el.workspaceShell) el.workspaceShell.classList.remove('hidden');
    if (window.OcongWorkspace && typeof window.OcongWorkspace.open === 'function') {
      window.OcongWorkspace.open(projectId);
    }
  }

  function leaveWorkspaceView() {
    window.OcongPlugins?.closeEcosystemViews?.();
    if (el.workspaceShell) el.workspaceShell.classList.add('hidden');
    if (el.mainChat) el.mainChat.classList.remove('hidden');
    if (el.appShell && window.innerWidth > 768 && state._chatSidebarWasCollapsed !== undefined) {
      el.appShell.classList.toggle('sidebar-collapsed', Boolean(state._chatSidebarWasCollapsed));
    }
  }

  function readBlockedLockout() {
    try {
      const raw = localStorage.getItem(BLOCKED_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.blocked) return parsed;
      }
    } catch {
      // Ignore storage errors
    }
    if (document.cookie && document.cookie.includes('chat_ocong_blocked=1')) {
      return { blocked: true, reason: 'Akun diblokir oleh Admin.', email: '' };
    }
    return null;
  }

  function setBlockedLockout(email = '', reason = '', appealStatus = '', appealCount = 0, appealRejectedCount = 0, permanentBlocked = false) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanReason = String(reason || '').trim();
    const cleanAppealStatus = String(appealStatus || '').trim();
    const countNum = Math.max(0, Number(appealCount || 0));
    const rejectedNum = Math.max(0, Number(appealRejectedCount || 0));
    const isPerm = Boolean(permanentBlocked || cleanAppealStatus === 'permanent' || rejectedNum >= 3);
    blockedState.email = cleanEmail;
    blockedState.reason = cleanReason;
    blockedState.appealStatus = isPerm ? 'permanent' : cleanAppealStatus;
    blockedState.appealCount = countNum;
    blockedState.appealRejectedCount = rejectedNum;
    blockedState.permanentBlocked = isPerm;
    try {
      localStorage.setItem(
        BLOCKED_STORAGE_KEY,
        JSON.stringify({
          blocked: true,
          email: cleanEmail,
          reason: cleanReason,
          appealStatus: blockedState.appealStatus,
          appealCount: countNum,
          appealRejectedCount: rejectedNum,
          permanentBlocked: isPerm,
          at: Date.now()
        })
      );
      document.cookie = 'chat_ocong_blocked=1; path=/; max-age=2592000; SameSite=Lax';
    } catch {
      // Ignore storage errors
    }
  }

  function clearBlockedLockout() {
    blockedState.email = '';
    blockedState.reason = '';
    blockedState.appealStatus = '';
    blockedState.appealCount = 0;
    blockedState.appealRejectedCount = 0;
    blockedState.permanentBlocked = false;
    try {
      localStorage.removeItem(BLOCKED_STORAGE_KEY);
      document.cookie = 'chat_ocong_blocked=; path=/; max-age=0; SameSite=Lax';
    } catch {
      // Ignore storage errors
    }
    if (el.blockedScreen) el.blockedScreen.classList.add('hidden');
  }

  function renderBlockedAppealState(appealStatus = '', email = '', appealCount = 0, appealRejectedCount = 0, permanentBlocked = false) {
    const MAX_APPEALS = 3;
    const rawStatus = String(appealStatus || '').trim().toLowerCase();
    const countNum = Math.max(0, Number(appealCount || 0));
    const rejectedNum = Math.max(0, Number(appealRejectedCount || 0));
    const isPermanent = Boolean(
      permanentBlocked || rawStatus === 'permanent' || rejectedNum >= MAX_APPEALS || (countNum >= MAX_APPEALS && rawStatus !== 'pending')
    );
    const status = isPermanent ? 'permanent' : rawStatus;
    const remaining = Math.max(0, MAX_APPEALS - countNum);
    const cleanEmail = String(email || blockedState.email || '').trim().toLowerCase();

    if (el.blockedAppealEmailGroup) {
      el.blockedAppealEmailGroup.classList.toggle('hidden', Boolean(cleanEmail));
    }
    if (el.blockedAppealEmail && cleanEmail && !el.blockedAppealEmail.value) {
      el.blockedAppealEmail.value = cleanEmail;
    }
    if (el.blockedTitle) {
      el.blockedTitle.textContent = isPermanent ? 'Akun Diblokir Permanen' : 'Akses Website Diblokir';
    }
    if (el.blockedAppealQuota) {
      if (isPermanent) {
        el.blockedAppealQuota.textContent = `Banding ditolak ${Math.min(MAX_APPEALS, Math.max(rejectedNum, countNum))}/${MAX_APPEALS} — Diblokir Permanen`;
      } else {
        el.blockedAppealQuota.textContent = `Kesempatan banding tersisa: ${remaining} dari ${MAX_APPEALS}x`;
      }
      el.blockedAppealQuota.classList.remove('hidden');
    }

    if (isPermanent) {
      if (el.blockedAppealStatus) {
        el.blockedAppealStatus.className = 'blocked-appeal-status permanent';
        el.blockedAppealStatus.textContent =
          'Banding lu sudah ditolak 3 kali (3/3). Akun ini sekarang DIBLOKIR PERMANEN dan fitur banding ditutup sampai Admin membukanya secara manual.';
        el.blockedAppealStatus.classList.remove('hidden');
      }
      if (el.blockedOpenAppealBtn) el.blockedOpenAppealBtn.classList.add('hidden');
      if (el.blockedAppealForm) el.blockedAppealForm.classList.add('hidden');
      return;
    }

    if (status === 'pending') {
      if (el.blockedAppealStatus) {
        el.blockedAppealStatus.className = 'blocked-appeal-status pending';
        el.blockedAppealStatus.textContent = `Banding ke-${countNum || 1}/${MAX_APPEALS} sudah dikirim dan sedang menunggu tinjauan Admin. Jika disetujui, refresh halaman ini untuk masuk kembali.`;
        el.blockedAppealStatus.classList.remove('hidden');
      }
      if (el.blockedOpenAppealBtn) el.blockedOpenAppealBtn.classList.add('hidden');
      if (el.blockedAppealForm) el.blockedAppealForm.classList.add('hidden');
      return;
    }

    if (status === 'rejected') {
      if (el.blockedAppealStatus) {
        el.blockedAppealStatus.className = 'blocked-appeal-status rejected';
        el.blockedAppealStatus.textContent = `Banding ke-${rejectedNum || countNum || 1}/${MAX_APPEALS} ditolak Admin. Sisa kesempatan banding: ${remaining}x lagi (jika 3x ditolak, akun diblokir permanen).`;
        el.blockedAppealStatus.classList.remove('hidden');
      }
      if (el.blockedOpenAppealBtn) {
        el.blockedOpenAppealBtn.textContent = `Kirim Banding Ulang (${remaining}x tersisa)`;
        el.blockedOpenAppealBtn.classList.remove('hidden');
      }
      if (el.blockedAppealForm) el.blockedAppealForm.classList.add('hidden');
      return;
    }

    if (el.blockedAppealStatus) {
      el.blockedAppealStatus.textContent = '';
      el.blockedAppealStatus.className = 'blocked-appeal-status hidden';
    }
    if (el.blockedOpenAppealBtn) {
      el.blockedOpenAppealBtn.textContent = `Kirim Banding (${remaining}x kesempatan)`;
      el.blockedOpenAppealBtn.classList.remove('hidden');
    }
    if (el.blockedAppealForm) el.blockedAppealForm.classList.add('hidden');
  }

  function enterBlockedScreen(reason = '', email = '', appealStatus = '', appealCount = 0, appealRejectedCount = 0, permanentBlocked = false) {
    stopQrCountdown();
    if (state.abortController) {
      try {
        state.abortController.abort();
      } catch {
        // Ignore abort errors
      }
      state.abortController = null;
    }
    state.isStreaming = false;
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanReason = String(reason || '').trim();
    const cleanAppeal = String(appealStatus || '').trim();
    setBlockedLockout(cleanEmail, cleanReason, cleanAppeal, appealCount, appealRejectedCount, permanentBlocked);
    try {
      localStorage.removeItem(JWT_STORAGE_KEY);
      localStorage.removeItem(USER_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    state.token = '';
    state.isAuthenticated = false;
    state.user = null;
    window.OcongHybrid?.auth?.logout?.();
    state.conversations = [];
    state.messages = [];
    state.activeConversationId = null;

    document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
    if (el.appShell) el.appShell.classList.add('hidden');
    if (el.adminShell) el.adminShell.classList.add('hidden');
    if (el.authScreen) el.authScreen.classList.add('hidden');
    if (el.sharedScreen) el.sharedScreen.classList.add('hidden');
    if (el.blockedReasonText) {
      el.blockedReasonText.textContent = cleanReason || 'Spam / Pelanggaran Aturan';
    }
    if (el.blockedAccountEmail) {
      el.blockedAccountEmail.textContent = cleanEmail ? `Akun: ${cleanEmail}` : '';
      el.blockedAccountEmail.classList.toggle('hidden', !cleanEmail);
    }
    renderBlockedAppealState(cleanAppeal, cleanEmail, appealCount, appealRejectedCount, permanentBlocked);
    if (el.blockedScreen) el.blockedScreen.classList.remove('hidden');

    if (cleanEmail) {
      checkRemoteBlockedStatus(cleanEmail)
        .then((status) => {
          if (!status) return;
          if (status.blocked === false) {
            clearBlockedLockout();
            if (el.authScreen) el.authScreen.classList.remove('hidden');
            setAuthMode('login');
            return;
          }
          const nextReason = String(status.reason || cleanReason).trim();
          const nextAppeal = String(status.appealStatus || '').trim();
          const nextCount = Number(status.appealCount || 0);
          const nextRejected = Number(status.appealRejectedCount || 0);
          const nextPerm = Boolean(status.permanentBlocked);
          setBlockedLockout(cleanEmail, nextReason, nextAppeal, nextCount, nextRejected, nextPerm);
          if (el.blockedReasonText && nextReason) {
            el.blockedReasonText.textContent = nextReason;
          }
          renderBlockedAppealState(nextAppeal, cleanEmail, nextCount, nextRejected, nextPerm);
        })
        .catch(() => {});
    }
  }

  async function checkRemoteBlockedStatus(email) {
    if (!email) return { blocked: true, reason: '' };
    const res = await fetch(apiUrl(`/api/blocked-status?email=${encodeURIComponent(email)}`));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }

  function revokeBlobUrl(url) {
    if (typeof url === 'string' && url.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore revoke errors
      }
    }
  }

  function revokeSessionAttachmentUrls() {
    (state.attachments || []).forEach((att) => revokeBlobUrl(att?.previewUrl));
    (state.lastFailedRequest?.attachmentsCopy || []).forEach((att) => revokeBlobUrl(att?.previewUrl));
    (state.messages || []).forEach((msg) => {
      (msg?.attachments_meta || []).forEach((att) => revokeBlobUrl(att?.previewUrl));
    });
  }

  function handleForceLogout(reason) {
    if (state.isStreaming) stopStreaming();
    clearClientStallWatchdog();
    state.activeRequestId = '';
    setStreamingState(false);
    revokeSessionAttachmentUrls();
    try {
      localStorage.removeItem(JWT_STORAGE_KEY);
      localStorage.removeItem(USER_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    state.token = '';
    state.isAuthenticated = false;
    state.user = null;
    state.conversations = [];
    state.messages = [];
    state.attachments = [];
    state.lastFailedRequest = null;
    state.activeConversationId = null;
    state.editingMessageId = null;
    settingsLoadSeq++;
    lastConfirmedAiLanguage = 'automatic';
    lastConfirmedAiLanguageMode = 'auto';
    byokLoadSeq++;
    byokModelsSeq++;
    byokFormDirty = false;
    state.aiLanguage = 'automatic';
    state.aiLanguageMode = 'auto';
    state.byokConfig = null;
    state.byokModels = [];
    closePopoversAndMenus();
    el.appShell.classList.add('hidden');
    if (el.adminShell) el.adminShell.classList.add('hidden');
    el.authScreen.classList.remove('hidden');
    setAuthMode('login');
    if (reason) showToast(reason, 'error');
  }

  async function bootstrapSession() {
    const params = new URLSearchParams(window.location.search);
    const isAdminEntry = params.get('admin') === '1';

    if (!isAdminEntry) {
      const localBan = readBlockedLockout();
      if (localBan) {
        if (localBan.email) {
          try {
            const status = await checkRemoteBlockedStatus(localBan.email);
            if (status && status.blocked === false) {
              clearBlockedLockout();
            } else {
              enterBlockedScreen(
                status?.reason || localBan.reason,
                localBan.email,
                status?.appealStatus || localBan.appealStatus || '',
                status?.appealCount ?? localBan.appealCount ?? 0,
                status?.appealRejectedCount ?? localBan.appealRejectedCount ?? 0,
                Boolean(status?.permanentBlocked || localBan.permanentBlocked)
              );
              return;
            }
          } catch {
            enterBlockedScreen(
              localBan.reason,
              localBan.email,
              localBan.appealStatus || '',
              localBan.appealCount || 0,
              localBan.appealRejectedCount || 0,
              Boolean(localBan.permanentBlocked)
            );
            return;
          }
        } else {
          enterBlockedScreen(
            localBan.reason,
            '',
            localBan.appealStatus || '',
            localBan.appealCount || 0,
            localBan.appealRejectedCount || 0,
            Boolean(localBan.permanentBlocked)
          );
          return;
        }
      }
    }

    const shareToken = params.get('share');
    if (shareToken) {
      await loadSharedConversation(shareToken);
      return;
    }

    let nativeCachedUser = null;
    if (isHybridCookieMode()) {
      try {
        const prep = await window.OcongHybrid.auth.prepareSession();
        nativeCachedUser = prep?.cachedUser || null;
      } catch {
        nativeCachedUser = null;
      }
    }

    if (!state.token && !isHybridCookieMode()) {
      el.authScreen.classList.remove('hidden');
      el.appShell.classList.add('hidden');
      if (el.adminShell) el.adminShell.classList.add('hidden');
      if (isAdminEntry) setAuthMode('admin');
      window.OcongHybrid?.app?.markUiReady?.();
      return;
    }

    const fetchMe = async (silentUnauth = false) => {
      const data = await apiFetch('/api/me', silentUnauth ? { silentUnauthorized: true } : {});
      if (data.user && data.user.premiumBlocked && !data.user.isAdminSession) {
        enterBlockedScreen(data.user.premiumBlockedReason, data.user.email);
        return;
      }
      persistUser(data.user);
      if (data.user?.isAdminSession) {
        clearBlockedLockout();
        await enterAdminPortal();
      } else {
        await enterAuthenticatedApp();
      }
    };

    try {
      await fetchMe(isHybridCookieMode());
    } catch (err) {
      if (err && err.isUnauthorized && isHybridCookieMode()) {
        state.isAuthenticated = false;
        el.authScreen.classList.remove('hidden');
        el.appShell.classList.add('hidden');
        if (el.adminShell) el.adminShell.classList.add('hidden');
        if (isAdminEntry) setAuthMode('admin');
        window.OcongHybrid?.app?.markUiReady?.();
        return;
      }
      if (err && (err.isUnauthorized || err.isBlocked)) {
        window.OcongHybrid?.app?.markUiReady?.();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 750));
      try {
        await fetchMe(isHybridCookieMode());
      } catch (retryErr) {
        if (retryErr && retryErr.isUnauthorized && isHybridCookieMode()) {
          state.isAuthenticated = false;
          el.authScreen.classList.remove('hidden');
          el.appShell.classList.add('hidden');
          if (el.adminShell) el.adminShell.classList.add('hidden');
          if (isAdminEntry) setAuthMode('admin');
          window.OcongHybrid?.app?.markUiReady?.();
          return;
        }
        if (retryErr && (retryErr.isUnauthorized || retryErr.isBlocked)) {
          window.OcongHybrid?.app?.markUiReady?.();
          return;
        }
        const cachedUser = readCachedUser() || nativeCachedUser;
        if (cachedUser) {
          if (cachedUser.premiumBlocked && !cachedUser.isAdminSession) {
            enterBlockedScreen(cachedUser.premiumBlockedReason, cachedUser.email);
            return;
          }
          state.user = cachedUser;
          state.isAuthenticated = true;
          if (cachedUser.isAdminSession) {
            await enterAdminPortal();
          } else {
            await enterAuthenticatedApp();
          }
          showToast('Server lagi sibuk/offline, sesi login lu tetap aman.', 'info');
        } else {
          el.authScreen.classList.remove('hidden');
          el.appShell.classList.add('hidden');
          if (el.adminShell) el.adminShell.classList.add('hidden');
          showToast('Gagal menghubungi server. Coba muat ulang halaman bentar lagi.', 'error');
        }
      }
    }
    window.OcongHybrid?.app?.markUiReady?.();
  }

  async function enterAdminPortal() {
    el.authScreen.classList.add('hidden');
    el.sharedScreen.classList.add('hidden');
    el.appShell.classList.add('hidden');
    if (el.adminShell) el.adminShell.classList.remove('hidden');
    if (el.adminEmailBadge) {
      el.adminEmailBadge.textContent = state.user?.email || 'Admin';
    }
    await loadAdminDatabase(adminPortalState.searchQuery);
  }

  async function enterAuthenticatedApp() {
    el.authScreen.classList.add('hidden');
    el.sharedScreen.classList.add('hidden');
    if (el.adminShell) el.adminShell.classList.add('hidden');
    el.appShell.classList.remove('hidden');
    leaveWorkspaceView();
    updateUserUI();
    await Promise.all([
      loadSettings(),
      loadByokConfig(),
      loadConversations(true),
      loadMemories()
    ]);
    window.OcongPlugins?.refreshSlashCommands?.().catch(() => {});
    renderMessages();
    window.OcongHybrid?.loadDynamicConfig?.().catch(() => {});
    window.OcongHybrid?.app?.markUiReady?.();
    window.OcongHybrid?.app?.flushPendingActions?.();
  }

  async function loadSharedConversation(shareToken) {
    el.authScreen.classList.add('hidden');
    el.appShell.classList.add('hidden');
    el.sharedScreen.classList.remove('hidden');
    try {
      const data = await apiFetch(`/api/shared/${encodeURIComponent(shareToken)}`);
      el.sharedTitle.textContent = data.conversation.title;
      el.sharedMessages.innerHTML = '';
      for (const msg of data.messages || []) {
        const row = buildMessageElement(msg, true);
        el.sharedMessages.appendChild(row);
      }
    } catch (err) {
      el.sharedTitle.textContent = 'Tautan tidak tersedia';
      el.sharedMessages.innerHTML = `<div class="chat-error">${escapeHtml(err.message)}</div>`;
    }
  }

  // -------------------------------------------------------------------------
  // Markdown, Sanitization & Advanced Code Renderer
  // -------------------------------------------------------------------------

  function sanitizeHtml(dirty) {
    if (window.DOMPurify) {
      return window.DOMPurify.sanitize(dirty, {
        FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'style'],
        FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus']
      });
    }
    const div = document.createElement('div');
    div.textContent = dirty;
    return div.innerHTML;
  }

  function enhanceCodeBlocks(container) {
    const pres = container.querySelectorAll('pre');
    pres.forEach((pre) => {
      if (pre.closest('.code-block-card')) return;
      const codeEl = pre.querySelector('code');
      const rawText = codeEl ? codeEl.textContent || '' : pre.textContent || '';

      let lang = '';
      if (codeEl && codeEl.className) {
        const m = codeEl.className.match(/language-([a-zA-Z0-9_+-]+)/);
        if (m) lang = m[1].toLowerCase();
      }

      let highlightedHtml = '';
      let detectedLang = lang || 'code';
      const hljsLang = normalizeHljsLang(lang);
      if (HLJS) {
        try {
          if (hljsLang && HLJS.getLanguage && HLJS.getLanguage(hljsLang)) {
            highlightedHtml = HLJS.highlight(rawText, { language: hljsLang }).value;
          } else {
            const auto = HLJS.highlightAuto(rawText);
            highlightedHtml = auto.value;
            if (!lang && auto.language) detectedLang = auto.language;
          }
        } catch {
          highlightedHtml = escapeHtml(rawText);
        }
      } else {
        highlightedHtml = escapeHtml(rawText);
      }

      const card = document.createElement('div');
      card.className = 'code-block-card';

      const header = document.createElement('div');
      header.className = 'code-block-header';

      const langSpan = document.createElement('span');
      langSpan.className = 'code-lang-label';
      langSpan.textContent = detectedLang;

      const actions = document.createElement('div');
      actions.className = 'code-block-actions';

      const lineCount = rawText.split('\n').length;
      if (lineCount > 14) {
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'code-action-btn';
        toggleBtn.textContent = 'Ciutkan';
        toggleBtn.addEventListener('click', () => {
          const collapsed = card.classList.toggle('collapsed');
          toggleBtn.textContent = collapsed ? 'Perluas' : 'Ciutkan';
        });
        actions.appendChild(toggleBtn);
      }

      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'code-action-btn';
      dlBtn.textContent = 'Unduh';
      dlBtn.addEventListener('click', () => {
        const ext = LANG_EXT_MAP[detectedLang] || 'txt';
        downloadTextFile(`ocong-fix.${ext}`, rawText);
      });

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'code-action-btn';
      copyBtn.textContent = 'Salin';
      copyBtn.addEventListener('click', async () => {
        await copyToClipboard(rawText);
        copyBtn.textContent = 'Tersalin';
        setTimeout(() => { copyBtn.textContent = 'Salin'; }, 1600);
      });

      actions.appendChild(dlBtn);
      actions.appendChild(copyBtn);
      header.appendChild(langSpan);
      header.appendChild(actions);

      const scrollWrap = document.createElement('div');
      scrollWrap.className = 'code-scroll-wrap';

      const table = document.createElement('table');
      table.className = 'code-table';
      const tbody = document.createElement('tbody');
      const lines = highlightedHtml.split('\n');
      if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();

      lines.forEach((lineHtml, idx) => {
        const tr = document.createElement('tr');
        const tdNum = document.createElement('td');
        tdNum.className = 'code-line-num';
        tdNum.textContent = String(idx + 1);

        const tdCode = document.createElement('td');
        tdCode.className = 'code-line-text hljs';
        tdCode.innerHTML = lineHtml || ' ';

        tr.appendChild(tdNum);
        tr.appendChild(tdCode);
        tbody.appendChild(tr);
      });

      table.appendChild(tbody);
      scrollWrap.appendChild(table);
      card.appendChild(header);
      card.appendChild(scrollWrap);
      pre.replaceWith(card);
    });

    container.querySelectorAll('a').forEach((a) => {
      const href = a.getAttribute('href') || '';
      if (/^\s*javascript:/i.test(href)) {
        a.removeAttribute('href');
      } else {
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer');
      }
    });
  }

  function renderMarkdownToElement(targetEl, markdownText) {
    let rawHtml = '';
    if (window.marked && window.marked.parse) {
      rawHtml = window.marked.parse(String(markdownText || ''), {
        gfm: true,
        breaks: true
      });
    } else {
      rawHtml = `<p>${escapeHtml(markdownText).replace(/\n/g, '<br>')}</p>`;
    }
    targetEl.innerHTML = sanitizeHtml(rawHtml);
    enhanceCodeBlocks(targetEl);
  }

  async function copyToClipboard(text) {
    if (window.OcongHybrid?.isNative?.() && window.OcongHybrid?.hasCapability?.('clipboard')) {
      try {
        await window.OcongHybrid.clipboard.writeText(text);
        return;
      } catch {
        // Fallback to web clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
  }

  function downloadTextFile(filename, content) {
    if (window.OcongHybrid?.isNative?.() && window.OcongHybrid?.hasCapability?.('fileDownload')) {
      window.OcongHybrid.app.downloadFile(filename, content, 'text/plain;charset=utf-8').catch(() => {
        showToast('Gagal menyimpan file ke penyimpanan perangkat.', 'error');
      });
      return;
    }
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // -------------------------------------------------------------------------
  // Code Fix Engine (Before/After + LCS Unified Diff + Changelog)
  // -------------------------------------------------------------------------

  function extractCodePairFromMessages(assistantMsg, msgIndex) {
    let original = assistantMsg.original_code || '';
    let fixed = assistantMsg.fixed_code || '';

    if (!fixed) {
      const perbaikanIdx = (assistantMsg.content || '').search(/###\s*🛠️\s*Perbaikan/i);
      const region = perbaikanIdx >= 0 ? assistantMsg.content.slice(perbaikanIdx) : (assistantMsg.content || '');
      const m = region.match(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/);
      if (m) fixed = m[2].trim();
    }

    if (!original && msgIndex > 0) {
      for (let i = msgIndex - 1; i >= 0; i--) {
        if (state.messages[i].role === 'user') {
          if (state.messages[i].original_code) {
            original = state.messages[i].original_code;
            break;
          }
          const m = (state.messages[i].content || '').match(/```[a-zA-Z0-9_+-]*\n([\s\S]*?)```/);
          if (m) {
            original = m[1].trim();
            break;
          }
        }
      }
    }

    const langMatch = (assistantMsg.content || '').match(/```([a-zA-Z0-9_+-]+)\n/);
    const lang = langMatch ? langMatch[1].toLowerCase() : 'txt';
    return { original, fixed, lang, markdown: assistantMsg.content || '' };
  }

  function computeLineDiff(beforeText, afterText) {
    const a = String(beforeText || '').split('\n');
    const b = String(afterText || '').split('\n');
    const n = a.length;
    const m = b.length;

    // Fallback simple diff if very large file
    if (n * m > 250000) {
      const result = [];
      a.forEach((line, i) => result.push({ type: 'del', oldLn: i + 1, newLn: '', text: line }));
      b.forEach((line, j) => result.push({ type: 'add', oldLn: '', newLn: j + 1, text: line }));
      return result;
    }

    const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (a[i] === b[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }

    const diff = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        diff.push({ type: 'ctx', oldLn: i + 1, newLn: j + 1, text: a[i] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        diff.push({ type: 'del', oldLn: i + 1, newLn: '', text: a[i] });
        i++;
      } else {
        diff.push({ type: 'add', oldLn: '', newLn: j + 1, text: b[j] });
        j++;
      }
    }
    while (i < n) {
      diff.push({ type: 'del', oldLn: i + 1, newLn: '', text: a[i] });
      i++;
    }
    while (j < m) {
      diff.push({ type: 'add', oldLn: '', newLn: j + 1, text: b[j] });
      j++;
    }
    return diff;
  }

  function sanitizeExtractedWorkspacePath(rawPath = '') {
    let clean = String(rawPath || '')
      .trim()
      .replace(/^["'`]+|["'`]+$/g, '')
      .replace(/\\/g, '/')
      .replace(/^\.?\//, '');
    if (!clean || clean.includes('..') || clean.startsWith('/')) return '';
    if (!/^[a-zA-Z0-9._/-]+$/.test(clean)) return '';
    return clean.slice(0, 160);
  }

  function inferDefaultFilePathByLang(lang = '', content = '', usedPaths = new Set()) {
    const l = String(lang || '').toLowerCase();
    const trimmed = String(content || '').trim();
    let candidate = '';
    if (l === 'html' || l === 'htm' || /^<!doctype\s+html|<html[\s>]/i.test(trimmed)) {
      candidate = 'index.html';
    } else if (l === 'php' || /^<\?php/i.test(trimmed)) {
      candidate = usedPaths.has('index.php') ? 'app.php' : 'index.php';
    } else if (l === 'css') {
      candidate = 'styles.css';
    } else if (l === 'javascript' || l === 'js') {
      candidate = 'app.js';
    } else if (l === 'typescript' || l === 'ts') {
      candidate = 'app.ts';
    } else if (l === 'sql') {
      candidate = 'schema.sql';
    } else if (l === 'json') {
      candidate = 'package.json';
    } else if (l === 'python' || l === 'py') {
      candidate = 'main.py';
    }
    if (!candidate || usedPaths.has(candidate)) return '';
    return candidate;
  }

  function extractWorkspaceFilesFromMarkdown(markdown = '') {
    const src = String(markdown || '');
    if (!src.trim()) return [];
    const fenceRegex = /```([^\r\n`]*)\r?\n([\s\S]*?)```/g;
    const rawBlocks = [];
    let match;
    while ((match = fenceRegex.exec(src)) !== null) {
      const infoStr = String(match[1] || '').trim();
      const body = String(match[2] || '').replace(/\r\n/g, '\n');
      if (!body.trim()) continue;
      const beforeStart = Math.max(0, match.index - 220);
      const preceding = src.slice(beforeStart, match.index);
      rawBlocks.push({ infoStr, body, preceding });
    }
    if (rawBlocks.length === 0) return [];

    const filesMap = new Map();
    const unpathedBlocks = [];

    for (const blk of rawBlocks) {
      const firstInfoToken = (blk.infoStr.split(/\s+/)[0] || '').toLowerCase();
      let lang = firstInfoToken.includes(':') ? firstInfoToken.split(':')[0] : firstInfoToken;
      let explicitPath = '';

      if (firstInfoToken.includes(':')) {
        explicitPath = sanitizeExtractedWorkspacePath(firstInfoToken.slice(firstInfoToken.indexOf(':') + 1));
      }
      if (!explicitPath) {
        const attrMatch = blk.infoStr.match(/(?:file|path|filename)\s*=\s*["']?([^\s"']+)["']?/i);
        if (attrMatch) explicitPath = sanitizeExtractedWorkspacePath(attrMatch[1]);
      }
      if (!explicitPath) {
        const firstLine = blk.body.split('\n')[0] || '';
        const commentMatch = firstLine.match(/^(?:\/\/|#|<!--|--|\/\*)\s*(?:file|path|filename)\s*:\s*([^\s*]+?)(?:\s*(?:-->|\*\/))?$/i);
        if (commentMatch) explicitPath = sanitizeExtractedWorkspacePath(commentMatch[1]);
      }
      if (!explicitPath) {
        const precedingLines = blk.preceding.trimEnd().split(/\r?\n/);
        const lastLine = (precedingLines[precedingLines.length - 1] || '').trim();
        const headingPathMatch =
          lastLine.match(/^(?:#{1,6}\s*|\*\*|File\s*:?\s*)?[`"']?([a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*\.[a-zA-Z0-9]{1,10})[`"']?\*?\*?:?$/i);
        if (headingPathMatch) {
          explicitPath = sanitizeExtractedWorkspacePath(headingPathMatch[1]);
        }
      }

      if (explicitPath) {
        filesMap.set(explicitPath, {
          path: explicitPath,
          content: blk.body,
          language: lang || 'text'
        });
      } else {
        unpathedBlocks.push({ lang, body: blk.body });
      }
    }

    if (filesMap.size === 0 && unpathedBlocks.length >= 1) {
      const usedPaths = new Set();
      const firstBody = unpathedBlocks[0].body.trim();
      const isMultiWebOrApp =
        unpathedBlocks.length >= 2 ||
        /^(?:<!doctype\s+html|<html[\s>]|<\?php)/i.test(firstBody) ||
        (['html', 'htm', 'php'].includes(unpathedBlocks[0].lang) && firstBody.split('\n').length >= 6);

      if (isMultiWebOrApp) {
        for (const blk of unpathedBlocks) {
          const inferred = inferDefaultFilePathByLang(blk.lang, blk.body, usedPaths);
          if (inferred) {
            usedPaths.add(inferred);
            filesMap.set(inferred, {
              path: inferred,
              content: blk.body,
              language: blk.lang || 'text'
            });
          }
        }
      }
    }

    return Array.from(filesMap.values());
  }

  async function openAssistantProjectInWorkspace(extractedFiles = [], suggestedTitle = '') {
    if (!state.user || !Array.isArray(extractedFiles) || extractedFiles.length === 0) return;
    const cleanedTitle = String(suggestedTitle || '').replace(/[^\w\s-]/g, '').trim().slice(0, 36);
    showPrompt('Buat Proyek Workspace dari Chat', cleanedTitle, async (projectName) => {
      const cleanName = String(projectName || '').trim();
      if (cleanName.length < 2) {
        showToast('Nama proyek minimal 2 karakter.', 'error');
        return;
      }
      try {
        const created = await apiFetch('/api/projects', {
          method: 'POST',
          body: JSON.stringify({ name: cleanName, description: 'Dibuat dari hasil generasi AI di Chat' })
        });
        const projectId = created?.project?.id;
        if (!projectId) throw new Error('Gagal membuat proyek baru.');

        const preferredEntry =
          extractedFiles.find((f) => /^index\.php$/i.test(f.path))?.path ||
          extractedFiles.find((f) => /^index\.html?$/i.test(f.path))?.path ||
          extractedFiles.find((f) => /\.(php|html?)$/i.test(f.path))?.path ||
          extractedFiles[0].path;

        await apiFetch(`/api/projects/${encodeURIComponent(projectId)}/apply-patch`, {
          method: 'POST',
          body: JSON.stringify({
            label: 'Buat file dari hasil Chat AI',
            patches: extractedFiles.map((f) => ({
              path: f.path,
              action: 'create',
              content: f.content,
              language: f.language
            }))
          })
        });

        await apiFetch(`/api/projects/${encodeURIComponent(projectId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ entry_file: preferredEntry })
        }).catch(() => {});

        setProjectChatContext(projectId, cleanName, preferredEntry);
        enterWorkspaceView(projectId);
        showToast(`Proyek "${cleanName}" (${extractedFiles.length} file) dibuka di Workspace!`, 'success');
      } catch (err) {
        showToast(err.message || 'Gagal membuka proyek di Workspace.', 'error');
      }
    }, { placeholderKey: 'promptWorkspaceProject' });
  }

  function extractChangelogSection(markdown) {
    const m = String(markdown || '').match(/###\s*📝\s*Perubahan([\s\S]*?)(?=###\s*⚡|$)/i);
    if (m && m[1].trim()) return m[1].trim();
    const a = String(markdown || '').match(/###\s*🔍\s*Analisis([\s\S]*?)(?=###|$)/i);
    return a ? a[1].trim() : 'Perubahan tercantum pada panel Before / After dan Unified Diff.';
  }

  function renderDiffPairContent({ original = '', fixed = '', lang = 'txt', markdown = '', changelogHtml = '' }) {
    const hljsLang = normalizeHljsLang(lang);
    if (HLJS && hljsLang && HLJS.getLanguage && HLJS.getLanguage(hljsLang)) {
      try {
        el.diffBeforeCode.innerHTML = original
          ? HLJS.highlight(original, { language: hljsLang }).value
          : '<span style="color:var(--text-muted)">Kode asli kosong / file baru.</span>';
      } catch {
        el.diffBeforeCode.textContent = original || 'Kode asli kosong / file baru.';
      }
      try {
        el.diffAfterCode.innerHTML = fixed
          ? HLJS.highlight(fixed, { language: hljsLang }).value
          : '<span style="color:var(--text-muted)">File akan dihapus atau kosong.</span>';
      } catch {
        el.diffAfterCode.textContent = fixed || 'File akan dihapus atau kosong.';
      }
    } else {
      el.diffBeforeCode.textContent = original || 'Kode asli kosong / file baru.';
      el.diffAfterCode.textContent = fixed || 'File akan dihapus atau kosong.';
    }

    const diffLines = computeLineDiff(original || '', fixed || '');
    el.diffViewUnified.innerHTML = '';
    diffLines.forEach((line) => {
      const row = document.createElement('div');
      row.className = `diff-line ${line.type === 'add' ? 'add' : (line.type === 'del' ? 'del' : '')}`;

      const lnOld = document.createElement('span');
      lnOld.className = 'diff-ln';
      lnOld.textContent = line.oldLn || '';

      const lnNew = document.createElement('span');
      lnNew.className = 'diff-ln';
      lnNew.textContent = line.newLn || '';

      const sign = document.createElement('span');
      sign.className = 'diff-sign';
      sign.textContent = line.type === 'add' ? '+' : (line.type === 'del' ? '-' : ' ');

      const content = document.createElement('span');
      content.textContent = line.text;

      row.appendChild(lnOld);
      row.appendChild(lnNew);
      row.appendChild(sign);
      row.appendChild(content);
      el.diffViewUnified.appendChild(row);
    });

    const changelogMd = changelogHtml || extractChangelogSection(markdown);
    renderMarkdownToElement(el.diffViewChangelog, changelogMd);
  }

  function openCodeFixModal(pair) {
    state.activeDiff = pair;
    state.multiDiff = null;

    if (el.diffModalSubtitle) {
      el.diffModalSubtitle.textContent = 'Perbandingan kode asli vs hasil perbaikan Ocong AI';
    }
    if (el.diffMultifileBar) el.diffMultifileBar.classList.add('hidden');
    if (el.diffFileSidebar) {
      el.diffFileSidebar.classList.add('hidden');
      el.diffFileSidebar.innerHTML = '';
    }
    if (el.diffCopyFixedBtn) el.diffCopyFixedBtn.classList.remove('hidden');
    if (el.diffDownloadFixedBtn) el.diffDownloadFixedBtn.classList.remove('hidden');

    renderDiffPairContent({
      original: pair.original || '',
      fixed: pair.fixed || '',
      lang: pair.lang || 'txt',
      markdown: pair.markdown || ''
    });

    switchDiffTab('side-by-side');
    openModal('diff-modal');
  }

  function renderMultiFileDiffSidebar() {
    if (!el.diffFileSidebar || !state.multiDiff) return;
    const { patches, activeIndex } = state.multiDiff;
    el.diffFileSidebar.innerHTML = '';

    patches.forEach((p, idx) => {
      const item = document.createElement('div');
      item.className = `diff-file-item ${idx === activeIndex ? 'active' : ''}`;

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = p.selected !== false;
      cb.setAttribute('aria-label', `Pilih ${p.path}`);
      cb.addEventListener('click', (e) => e.stopPropagation());
      cb.addEventListener('change', () => {
        p.selected = cb.checked;
        updateMultiFileDiffSummary();
      });

      const meta = document.createElement('button');
      meta.type = 'button';
      meta.className = 'diff-file-select-btn';

      const badge = document.createElement('span');
      const act = String(p.action || 'update').toLowerCase();
      badge.className = `diff-action-badge ${act}`;
      badge.textContent = act === 'create' ? 'ADD' : (act === 'delete' ? 'DEL' : 'MOD');

      const pathSpan = document.createElement('span');
      pathSpan.className = 'diff-file-path';
      pathSpan.textContent = p.path;

      meta.append(badge, pathSpan);
      meta.addEventListener('click', () => {
        state.multiDiff.activeIndex = idx;
        selectMultiFileDiffPatch(idx);
      });

      item.append(cb, meta);
      el.diffFileSidebar.appendChild(item);
    });
  }

  function updateMultiFileDiffSummary() {
    if (!state.multiDiff || !el.diffMultifileSummary) return;
    const patches = state.multiDiff.patches || [];
    const selectedCount = patches.filter((p) => p.selected !== false).length;
    const added = patches.filter((p) => p.action === 'create').length;
    const modified = patches.filter((p) => p.action === 'update').length;
    const deleted = patches.filter((p) => p.action === 'delete').length;
    el.diffMultifileSummary.textContent =
      `${selectedCount}/${patches.length} file dipilih (+${added} baru, ~${modified} ubah, -${deleted} hapus)`;
  }

  function selectMultiFileDiffPatch(idx) {
    if (!state.multiDiff) return;
    const patch = state.multiDiff.patches[idx];
    if (!patch) return;
    state.multiDiff.activeIndex = idx;
    const ext = (patch.path || '').split('.').pop()?.toLowerCase() || 'txt';
    const lang = patch.language || ext;
    const summaryBlock = state.multiDiff.summary
      ? `### Ringkasan Perubahan Agent\n${state.multiDiff.summary}\n\n### File: \`${patch.path}\`\n${patch.rationale || 'Pembaruan oleh Agentic Coding.'}`
      : `### File: \`${patch.path}\`\n${patch.rationale || 'Perubahan tercantum pada Before / After & Unified Diff.'}`;

    renderDiffPairContent({
      original: patch.beforeContent || '',
      fixed: patch.action === 'delete' ? '' : (patch.content || ''),
      lang,
      changelogHtml: summaryBlock
    });
    renderMultiFileDiffSidebar();
  }

  function openMultiFileDiffModal(options = {}) {
    const patches = Array.isArray(options.patches)
      ? options.patches.map((p) => ({ ...p, selected: p.selected !== false }))
      : [];
    if (patches.length === 0) {
      showToast('Tidak ada patch perubahan file untuk ditampilkan.', 'info');
      return;
    }

    state.activeDiff = null;
    state.multiDiff = {
      patches,
      activeIndex: 0,
      summary: options.summary || '',
      checkpointId: options.checkpointId || '',
      onApply: options.onApply || null,
      onReject: options.onReject || null,
      onRollback: options.onRollback || null
    };

    if (el.diffModalSubtitle) {
      el.diffModalSubtitle.textContent = options.subtitle || `Tinjau ${patches.length} perubahan file sebelum diterapkan ke proyek`;
    }
    if (el.diffMultifileBar) el.diffMultifileBar.classList.remove('hidden');
    if (el.diffFileSidebar) el.diffFileSidebar.classList.remove('hidden');
    if (el.diffCopyFixedBtn) el.diffCopyFixedBtn.classList.add('hidden');
    if (el.diffDownloadFixedBtn) el.diffDownloadFixedBtn.classList.add('hidden');
    if (el.diffRollbackBtn) {
      el.diffRollbackBtn.classList.toggle('hidden', typeof options.onRollback !== 'function');
    }

    updateMultiFileDiffSummary();
    selectMultiFileDiffPatch(0);
    switchDiffTab('side-by-side');
    openModal('diff-modal');
  }

  function switchDiffTab(tab) {
    document.querySelectorAll('.diff-tab').forEach((btn) => {
      const active = btn.dataset.diffTab === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    el.diffViewSide.classList.toggle('hidden', tab !== 'side-by-side');
    el.diffViewUnified.classList.toggle('hidden', tab !== 'unified');
    el.diffViewChangelog.classList.toggle('hidden', tab !== 'changelog');
  }

  // -------------------------------------------------------------------------
  // Messages Rendering
  // -------------------------------------------------------------------------

  function buildMessageElement(msg, readOnly = false, idx = 0) {
    const row = document.createElement('div');
    row.className = `message-row ${msg.role}`;
    row.dataset.messageId = msg.id || '';

    if (msg.role === 'user') {
      let atts = [];
      try {
        atts = typeof msg.attachments_meta === 'string'
          ? JSON.parse(msg.attachments_meta || '[]')
          : (msg.attachments_meta || []);
      } catch {
        atts = [];
      }
      if (atts.length > 0) {
        const attWrap = document.createElement('div');
        attWrap.className = 'user-attachments';
        atts.forEach((a) => {
          const isImg = a.mediaKind === 'image' || (a.mimeType && a.mimeType.startsWith('image/'));
          const isVid = a.mediaKind === 'video' || (a.mimeType && a.mimeType.startsWith('video/'));
          if (a.previewUrl && (isImg || isVid)) {
            const mediaCard = document.createElement('div');
            mediaCard.className = 'user-att-media-card';
            if (isImg) {
              const img = document.createElement('img');
              img.className = 'user-att-media-img';
              img.src = a.previewUrl;
              img.alt = a.name || 'Foto';
              mediaCard.appendChild(img);
            } else {
              const vid = document.createElement('video');
              vid.className = 'user-att-media-video';
              vid.src = a.previewUrl;
              vid.controls = true;
              vid.playsInline = true;
              mediaCard.appendChild(vid);
            }
            const cap = document.createElement('span');
            cap.className = 'user-att-media-caption';
            cap.textContent = `${a.name} (${formatBytes(a.size)})`;
            mediaCard.appendChild(cap);
            attWrap.appendChild(mediaCard);
          } else {
            const item = document.createElement('span');
            item.className = 'user-att-item';
            const prefix = isImg ? '[Foto] ' : (isVid ? '[Video] ' : (a.isDocument ? `[DOC ${String(a.type || 'DOC').toUpperCase()}] ` : ''));
            item.textContent = `${prefix}${a.name} (${formatBytes(a.size)})`;
            attWrap.appendChild(item);
          }
        });
        row.appendChild(attWrap);
      }

      const isEditing = !readOnly && Boolean(state.editingMessageId) && state.editingMessageId === msg.id;
      if (isEditing) {
        const editBox = document.createElement('div');
        editBox.className = 'user-edit-box';

        const editTextarea = document.createElement('textarea');
        editTextarea.className = 'user-edit-textarea';
        editTextarea.rows = 1;
        editTextarea.value = msg.content || '';
        editTextarea.placeholder = getLocalizedPlaceholder('user-edit-textarea') || 'Edit pesan Anda...';
        editTextarea.setAttribute('aria-label', 'Edit pesan');

        const resizeEditTextarea = () => {
          editTextarea.style.height = 'auto';
          editTextarea.style.height = `${Math.min(320, Math.max(44, editTextarea.scrollHeight))}px`;
        };
        editTextarea.addEventListener('input', resizeEditTextarea);
        editTextarea.addEventListener('keydown', (e) => {
          if (e.isComposing) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            cancelEditMessage();
          } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            submitEditedMessage(msg.id, editTextarea.value);
          }
        });

        const footer = document.createElement('div');
        footer.className = 'user-edit-footer';

        const hint = document.createElement('span');
        hint.className = 'user-edit-hint';
        hint.textContent = 'Ctrl/Cmd + Enter simpan · Esc batal';

        const btnGroup = document.createElement('div');
        btnGroup.className = 'user-edit-buttons';

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn-secondary small';
        cancelBtn.textContent = 'Batal';
        cancelBtn.addEventListener('click', () => cancelEditMessage());

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'btn-primary small';
        saveBtn.textContent = 'Simpan & Kirim';
        saveBtn.addEventListener('click', () => submitEditedMessage(msg.id, editTextarea.value));

        btnGroup.appendChild(cancelBtn);
        btnGroup.appendChild(saveBtn);
        footer.appendChild(hint);
        footer.appendChild(btnGroup);
        editBox.appendChild(editTextarea);
        editBox.appendChild(footer);
        row.appendChild(editBox);

        requestAnimationFrame(() => {
          resizeEditTextarea();
          editTextarea.focus();
          const len = editTextarea.value.length;
          editTextarea.setSelectionRange(len, len);
        });
        return row;
      }

      const bubble = document.createElement('div');
      bubble.className = 'user-bubble';
      bubble.textContent = msg.content || '';
      row.appendChild(bubble);

      if (!readOnly) {
        const userActions = document.createElement('div');
        userActions.className = 'user-actions-row';

        const copyBtn = createActionBtn(
          'Salin',
          '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>'
        );
        copyBtn.addEventListener('click', async () => {
          await copyToClipboard(msg.content || '');
          showToast('Pesan disalin ke clipboard.', 'success');
        });

        const editBtn = createActionBtn(
          'Edit Pesan',
          '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>'
        );
        editBtn.disabled = state.isStreaming;
        editBtn.addEventListener('click', () => startEditMessage(msg.id));

        userActions.appendChild(copyBtn);
        userActions.appendChild(editBtn);
        row.appendChild(userActions);
      }

      return row;
    }

    // Assistant message
    const shell = document.createElement('div');
    shell.className = 'assistant-shell';

    const avatar = document.createElement('img');
    avatar.src = AVATAR_LOGO_URL;
    avatar.dataset.ocongLogo = 'avatar';
    avatar.alt = 'Ocong AI';
    avatar.className = 'ai-avatar';
    avatar.width = 28;
    avatar.height = 28;

    const col = document.createElement('div');
    col.className = 'ai-content-col';

    const md = document.createElement('div');
    md.className = 'ai-markdown';
    if (msg.streaming && !msg.content) {
      if (msg.researchStatusLabel) {
        const statusWrap = document.createElement('div');
        statusWrap.className = 'ai-research-status';
        const dot = document.createElement('span');
        dot.className = 'ai-research-status-dot';
        dot.setAttribute('aria-hidden', 'true');
        const txt = document.createElement('span');
        txt.textContent = msg.researchStatusDetail
          ? `${msg.researchStatusLabel} — ${msg.researchStatusDetail}`
          : msg.researchStatusLabel;
        statusWrap.appendChild(dot);
        statusWrap.appendChild(txt);
        md.appendChild(statusWrap);
      } else {
        md.innerHTML = '<div class="typing-dots"><span></span><span></span><span></span></div>';
      }
    } else {
      renderMarkdownToElement(md, msg.content || '');
    }
    col.appendChild(md);

    if (msg.streaming && msg.content && msg.researchStatusLabel) {
      const phaseWrap = document.createElement('div');
      phaseWrap.className = 'ai-streaming-phase';
      const dot = document.createElement('span');
      dot.className = 'ai-research-status-dot';
      dot.setAttribute('aria-hidden', 'true');
      const txt = document.createElement('span');
      txt.textContent = msg.researchStatusDetail
        ? `${msg.researchStatusLabel} — ${msg.researchStatusDetail}`
        : msg.researchStatusLabel;
      phaseWrap.appendChild(dot);
      phaseWrap.appendChild(txt);
      col.appendChild(phaseWrap);
    }

    if (!msg.streaming && !readOnly && (msg.truncated || msg.canContinue || (msg.failedPartial && String(msg.content || '').trim().length > 0))) {
      const truncNotice = document.createElement('div');
      truncNotice.className = 'ai-truncated-notice';
      truncNotice.setAttribute('role', 'status');

      const truncText = document.createElement('span');
      truncText.className = 'ai-truncated-notice-text';
      truncText.textContent = (msg.truncationReason === 'incomplete_code_fence' || msg.truncationReason === 'incomplete_code_block' || msg.truncationReason === 'unclosed_code_fence')
        ? 'Kode/respons tampak terpotong sebelum blok kode selesai. Lanjutkan di percakapan yang sama agar lengkap.'
        : (msg.failedPartial && !msg.truncated
            ? 'Koneksi terputus saat generasi belum selesai. Klik Lanjutkan Generasi untuk meneruskan di percakapan yang sama.'
            : 'Respons AI mencapai batas panjang output dan terpotong.');

      const continueBtn = document.createElement('button');
      continueBtn.type = 'button';
      continueBtn.className = 'btn-secondary small continue-generation-btn';
      continueBtn.textContent = 'Lanjutkan Generasi';
      continueBtn.disabled = state.isStreaming;
      continueBtn.addEventListener('click', () => continueTruncatedMessage(msg));

      truncNotice.appendChild(truncText);
      truncNotice.appendChild(continueBtn);
      col.appendChild(truncNotice);
    }

    if (!msg.streaming && !readOnly && Array.isArray(msg.pendingMcpApprovals) && msg.pendingMcpApprovals.length > 0 && window.OcongPlugins?.createMcpConfirmCard) {
      msg.pendingMcpApprovals.forEach((approval) => {
        const card = window.OcongPlugins.createMcpConfirmCard(approval, (chosen) => {
          const prevUser = idx > 0 ? state.messages[idx - 1] : null;
          const retryPrompt = (prevUser && prevUser.role === 'user') ? String(prevUser.content || '') : (state.lastFailedRequest?.promptText || '');
          const retryUserId = (prevUser && prevUser.role === 'user' && !String(prevUser.id || '').startsWith('local_u_')) ? prevUser.id : null;
          sendChatMessage(retryPrompt, null, null, {
            retryUserMessageId: retryUserId,
            failedAssistantMessageId: msg.id,
            approvedMcpCalls: [chosen.approvalKey]
          });
        });
        col.appendChild(card);
      });
    }

    if (!msg.streaming && msg.warning) {
      const warnBanner = document.createElement('div');
      warnBanner.className = 'ai-warning-banner';
      warnBanner.setAttribute('role', 'status');
      const warnIcon = document.createElement('span');
      warnIcon.className = 'ai-warning-icon';
      warnIcon.setAttribute('aria-hidden', 'true');
      warnIcon.textContent = '!';
      const warnText = document.createElement('span');
      warnText.textContent = msg.warning;
      warnBanner.appendChild(warnIcon);
      warnBanner.appendChild(warnText);
      col.appendChild(warnBanner);
    }

    if (!msg.streaming) {
      let parsedSources = [];
      let parsedQueries = Array.isArray(msg.queries) ? msg.queries : [];
      if (Array.isArray(msg.sources)) {
        parsedSources = msg.sources;
      } else if (typeof msg.sources_json === 'string' && msg.sources_json.trim()) {
        try {
          const decoded = JSON.parse(msg.sources_json);
          if (Array.isArray(decoded)) {
            parsedSources = decoded;
          } else if (decoded && Array.isArray(decoded.sources)) {
            parsedSources = decoded.sources;
            if (!parsedQueries.length && Array.isArray(decoded.queries)) {
              parsedQueries = decoded.queries;
            }
          }
        } catch {
          parsedSources = [];
        }
      }
      const seenSourceUrls = new Set();
      const validSources = parsedSources.filter((src) => {
        if (!src || src.filteredOut === true) return false;
        if (src.relevanceScore !== undefined && Number(src.relevanceScore) < 0.3) return false;
        const cleanUrl = String(src.url || '').trim();
        if (!/^https?:\/\//i.test(cleanUrl)) return false;
        const dedupKey = cleanUrl.replace(/#.*$/, '').replace(/\/+$/, '').toLowerCase();
        if (seenSourceUrls.has(dedupKey)) return false;
        seenSourceUrls.add(dedupKey);
        return true;
      });
      const canShowSources = msg.shouldDisplaySources !== false;
      if (canShowSources && validSources.length > 0) {
        const displaySources = validSources.slice(0, 8);
        const sourcesBox = document.createElement('div');
        sourcesBox.className = 'ai-sources-box is-compact';

        const allSnippetOnly = displaySources.every(
          (s) => s.verificationTier === 'unverified' || s.contentDepth === 'index_snippet_only'
        );

        let isExpanded = Boolean(msg._sourcesExpanded || msg.autoExpandSources);

        const bar = document.createElement('div');
        bar.className = 'ai-sources-bar';

        const titleEl = document.createElement('span');
        titleEl.className = 'ai-sources-title';
        titleEl.textContent = allSnippetOnly || msg.webSearchDetailedStatus === 'PARTIAL'
          ? `Sumber Referensi (${displaySources.length}) · Parsial`
          : `Sumber Referensi (${displaySources.length})`;
        bar.appendChild(titleEl);

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'ai-sources-toggle-btn';
        toggleBtn.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
        toggleBtn.textContent = isExpanded ? 'Sembunyikan' : 'Lihat sumber';
        bar.appendChild(toggleBtn);
        sourcesBox.appendChild(bar);

        const listEl = document.createElement('div');
        listEl.className = isExpanded ? 'ai-sources-list' : 'ai-sources-list hidden';

        displaySources.forEach((src) => {
          const cleanUrl = String(src.url).trim();
          const rawTag = String(src.sourceType || src.badge || 'web').trim().toLowerCase();
          const tagLabel = rawTag === 'document' ? 'Dokumen' : (rawTag === 'rag' ? 'RAG' : '');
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
          if (tagLabel) tooltipParts.push(tagLabel);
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
          const metaDomain = [tagLabel, domainText].filter(Boolean).join(' · ');
          if (metaDomain) {
            const domainSpan = document.createElement('span');
            domainSpan.className = 'ai-source-row-domain';
            domainSpan.textContent = metaDomain;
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
          msg._sourcesExpanded = isExpanded;
          listEl.classList.toggle('hidden', !isExpanded);
          toggleBtn.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
          toggleBtn.textContent = isExpanded ? 'Sembunyikan' : 'Lihat sumber';
        });

        sourcesBox.appendChild(listEl);
        col.appendChild(sourcesBox);
      }
    }

    if (!msg.streaming && !readOnly) {
      const pair = extractCodePairFromMessages(msg, idx);
      const workspaceFiles = extractWorkspaceFilesFromMarkdown(msg.content || '');
      const hasCodingAccess = Boolean(
        state.user?.plan === 'pro' ||
        state.user?.isAdminSession ||
        msg.isByok ||
        isByokCurrentlyActive()
      );
      if (pair.fixed || (hasCodingAccess && workspaceFiles.length > 0)) {
        const fixBar = document.createElement('div');
        fixBar.className = 'ai-fix-bar';
        const label = document.createElement('span');
        label.className = 'ai-fix-bar-label';
        label.textContent = workspaceFiles.length > 1
          ? `${workspaceFiles.length} file project siap`
          : (pair.fixed ? 'Code Fix Engine siap' : 'Kode siap dibuka di Workspace');
        fixBar.appendChild(label);

        if (hasCodingAccess && workspaceFiles.length > 0) {
          const prevUser = idx > 0 ? state.messages[idx - 1] : null;
          const suggestedTitle = prevUser && prevUser.role === 'user' ? String(prevUser.content || '').slice(0, 36) : '';
          const wsBtn = document.createElement('button');
          wsBtn.type = 'button';
          wsBtn.className = 'btn-primary small';
          wsBtn.textContent = 'Buka di Workspace & Preview';
          wsBtn.addEventListener('click', () => openAssistantProjectInWorkspace(workspaceFiles, suggestedTitle));
          fixBar.appendChild(wsBtn);
        }

        if (pair.fixed) {
          const openBtn = document.createElement('button');
          openBtn.type = 'button';
          openBtn.className = 'btn-secondary small';
          openBtn.textContent = 'Before/After & Diff';
          openBtn.addEventListener('click', () => openCodeFixModal(pair));

          const dlBtn = document.createElement('button');
          dlBtn.type = 'button';
          dlBtn.className = 'btn-secondary small';
          dlBtn.textContent = 'Unduh Fix';
          dlBtn.addEventListener('click', () => {
            const ext = LANG_EXT_MAP[pair.lang] || 'txt';
            downloadTextFile(`ocong-fixed.${ext}`, pair.fixed);
          });

          fixBar.appendChild(openBtn);
          fixBar.appendChild(dlBtn);
        }

        col.appendChild(fixBar);
      } else if (
        state.user?.plan !== 'pro' &&
        !state.user?.isAdminSession &&
        !msg.isByok &&
        !isByokCurrentlyActive() &&
        /(dilarang membuat|pabrik kode|jasa pembuatan tugas|upgrade ke \*?\*?ocong premium|scan qr)/i.test(msg.content || '')
      ) {
        const upgradeBar = document.createElement('div');
        upgradeBar.className = 'ai-fix-bar';
        const label = document.createElement('span');
        label.className = 'ai-fix-bar-label';
        label.textContent = 'Butuh Ocong bikinin kode dari nol?';
        const upgradeBtn = document.createElement('button');
        upgradeBtn.type = 'button';
        upgradeBtn.className = 'btn-primary small';
        upgradeBtn.textContent = 'Upgrade Premium (Scan QR)';
        upgradeBtn.addEventListener('click', () => openPremiumModal());
        upgradeBar.appendChild(label);
        upgradeBar.appendChild(upgradeBtn);
        col.appendChild(upgradeBar);
      }

      const actionsRow = document.createElement('div');
      actionsRow.className = 'ai-actions-row';

      // Copy
      const copyBtn = createActionBtn('Salin', '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>');
      copyBtn.addEventListener('click', async () => {
        await copyToClipboard(msg.content || '');
        showToast('Respons disalin ke clipboard.', 'success');
      });

      // Regenerate
      const regenBtn = createActionBtn('Regenerate', '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>');
      regenBtn.addEventListener('click', () => regenerateMessage(msg.id));

      // Like
      const likeBtn = createActionBtn('Suka', '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2h0a3.13 3.13 0 0 1 3 3.88Z"/></svg>');
      if (msg.user_rating === 'like') likeBtn.classList.add('active');

      // Dislike
      const dislikeBtn = createActionBtn('Kurang', '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 14V2"/><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22h0a3.13 3.13 0 0 1-3-3.88Z"/></svg>');
      if (msg.user_rating === 'dislike') dislikeBtn.classList.add('active');

      likeBtn.addEventListener('click', () => submitFeedback(msg.id, 'like', likeBtn, dislikeBtn));
      dislikeBtn.addEventListener('click', () => submitFeedback(msg.id, 'dislike', likeBtn, dislikeBtn));

      // More Actions
      const moreBtn = createActionBtn('Lainnya', '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>');
      moreBtn.addEventListener('click', () => {
        showConfirm('Hapus Pesan Ini?', 'Pesan respons ini bakal dihapus dari percakapan.', async () => {
          try {
            if (msg.id && !state.temporaryMode) {
              await apiFetch(`/api/messages/${encodeURIComponent(msg.id)}`, { method: 'DELETE' });
            }
            state.messages = state.messages.filter((m) => m.id !== msg.id);
            renderMessages();
            showToast('Pesan dihapus.', 'success');
          } catch (err) {
            showToast(err.message || 'Gagal menghapus pesan.', 'error');
          }
        });
      });

      actionsRow.appendChild(copyBtn);
      actionsRow.appendChild(regenBtn);
      actionsRow.appendChild(likeBtn);
      actionsRow.appendChild(dislikeBtn);
      actionsRow.appendChild(moreBtn);
      col.appendChild(actionsRow);
    }

    shell.appendChild(avatar);
    shell.appendChild(col);
    row.appendChild(shell);
    return row;
  }

  function createActionBtn(title, svgHtml) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'msg-action-btn';
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.innerHTML = svgHtml;
    return btn;
  }

  async function submitFeedback(messageId, rating, likeBtn, dislikeBtn) {
    if (!messageId || state.temporaryMode) {
      likeBtn.classList.toggle('active', rating === 'like');
      dislikeBtn.classList.toggle('active', rating === 'dislike');
      showToast('Feedback dicatat untuk sesi ini.', 'success');
      return;
    }
    try {
      await apiFetch('/api/feedback', {
        method: 'POST',
        body: JSON.stringify({ messageId, rating })
      });
      likeBtn.classList.toggle('active', rating === 'like');
      dislikeBtn.classList.toggle('active', rating === 'dislike');
      showToast(rating === 'like' ? 'Sip, Ocong seneng!' : 'Oke, nanti gw perbaiki lagi.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderMessages(preserveScroll = false) {
    const prevScrollTop = el.chatScroll.scrollTop;
    el.messagesList.innerHTML = '';
    const hasMessages = state.messages.length > 0;
    el.emptyState.classList.toggle('hidden', hasMessages);

    let lastFixPair = null;
    state.messages.forEach((msg, idx) => {
      const node = buildMessageElement(msg, false, idx);
      el.messagesList.appendChild(node);
      if (msg.role === 'assistant' && !msg.streaming) {
        const pair = extractCodePairFromMessages(msg, idx);
        if (pair.fixed) lastFixPair = pair;
      }
    });

    el.openDiffBtn.classList.toggle('hidden', !lastFixPair);
    if (lastFixPair) state.activeDiff = lastFixPair;

    const showConvActions = Boolean(state.activeConversationId) && !state.temporaryMode;
    el.topbarShareBtn.classList.toggle('hidden', !showConvActions);
    el.topbarExportBtn.classList.toggle('hidden', !hasMessages);

    if (preserveScroll) {
      el.chatScroll.scrollTop = prevScrollTop;
    } else {
      scrollToBottomIfNeeded(true);
    }
  }

  function startEditMessage(msgId) {
    if (state.isStreaming || !msgId) return;
    state.editingMessageId = msgId;
    renderMessages(true);
  }

  function cancelEditMessage() {
    state.editingMessageId = null;
    renderMessages(true);
  }

  async function submitEditedMessage(msgId, nextText) {
    if (state.isStreaming) return;
    const trimmed = String(nextText || '').trim();
    const idx = state.messages.findIndex((m) => m.id === msgId);
    if (idx < 0) {
      state.editingMessageId = null;
      renderMessages(true);
      return;
    }

    const targetMsg = state.messages[idx];
    let atts = [];
    try {
      atts = typeof targetMsg.attachments_meta === 'string'
        ? JSON.parse(targetMsg.attachments_meta || '[]')
        : (targetMsg.attachments_meta || []);
    } catch {
      atts = [];
    }

    if (!trimmed && atts.length === 0) {
      showToast('Pesan tidak boleh kosong.', 'error');
      return;
    }

    state.editingMessageId = null;
    targetMsg.content = trimmed || targetMsg.content;
    state.messages = state.messages.slice(0, idx + 1);
    await sendChatMessage(trimmed, null, msgId);
  }

  function scrollToBottomIfNeeded(force = false) {
    if (force || !state.userScrolledUp) {
      el.chatScroll.scrollTop = el.chatScroll.scrollHeight;
    }
  }

  // -------------------------------------------------------------------------
  // Streaming Chat Engine
  // -------------------------------------------------------------------------

  function formatRetryDelayId(rawDelay) {
    const clean = String(rawDelay || '').trim().replace(/\.$/, '');
    if (!clean) return '';
    const match = clean.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/i);
    if (!match || (!match[1] && !match[2] && !match[3])) return '';
    const h = parseInt(match[1] || '0', 10);
    const m = parseInt(match[2] || '0', 10);
    const s = Math.ceil(parseFloat(match[3] || '0'));
    const totalSeconds = h * 3600 + m * 60 + s;
    if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '';
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    if (hours > 0) return minutes > 0 ? `${hours} jam ${minutes} menit` : `${hours} jam`;
    if (minutes > 0) return seconds > 0 ? `${minutes} menit ${seconds} detik` : `${minutes} menit`;
    return `${seconds} detik`;
  }

  function stripInterruptedStreamMarkersClient(text) {
    return String(text || '').replace(/(?:\r?\n)*_\(Stream terputus(?:\s+sebelum\s+selesai)?\)_\s*$/gi, '');
  }

  function createFrontendSseParser() {
    let buffer = '';
    let currentEvent = 'message';
    let dataLines = [];

    const dispatchBlock = (events) => {
      if (dataLines.length === 0) {
        currentEvent = 'message';
        return;
      }
      const dataStr = dataLines.join('\n').trim();
      const evtName = currentEvent || 'message';
      dataLines = [];
      currentEvent = 'message';
      if (!dataStr || dataStr === '[DONE]') return;
      events.push({ event: evtName, data: dataStr });
    };

    const processLines = (lines, events) => {
      for (const rawLine of lines) {
        const line = rawLine.replace(/\r$/, '');
        if (line === '') {
          dispatchBlock(events);
          continue;
        }
        if (line.startsWith(':')) continue;
        if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim() || 'message';
          continue;
        }
        if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).replace(/^ /, ''));
          continue;
        }
        if (dataLines.length === 0 && line.trim().startsWith('{')) {
          events.push({ event: currentEvent || 'message', data: line.trim() });
        }
      }
    };

    return {
      pushChunk(chunkText) {
        const events = [];
        buffer += String(chunkText || '');
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        processLines(lines, events);
        return events;
      },
      flush() {
        const events = [];
        if (buffer.length > 0) {
          processLines([buffer], events);
          buffer = '';
        }
        dispatchBlock(events);
        return events;
      }
    };
  }

  function formatFriendlyChatError(rawMessage, errMeta = {}) {
    const msg = String(rawMessage || '').trim();
    const timeoutPhase = String(errMeta?.timeoutPhase || '').trim();
    if (!msg && timeoutPhase) {
      if (timeoutPhase === 'connection') {
        return 'Koneksi ke server AI timeout sebelum terhubung. Silakan pencet "Coba Lagi".';
      }
      if (timeoutPhase === 'first_token') {
        return 'Model AI tidak mengirim respons awal dari upstream dalam waktu tunggu wajar. Silakan pencet "Coba Lagi".';
      }
      if (timeoutPhase === 'idle_stream' || timeoutPhase === 'eof') {
        return 'Koneksi terputus saat generasi belum selesai. Silakan pencet "Lanjutkan Generasi" atau "Coba Lagi".';
      }
    }
    if (!msg) return 'Gagal menghubungi server.';
    if (/^(API key|Model Gemini|Model Groq|Model NVIDIA|Model AI|Akses ke model|Limit request|Server Gemini|Server Groq|Server NVIDIA|Koneksi ke Gemini|Koneksi ke Groq|Koneksi ke NVIDIA|Koneksi terputus|Koneksi streaming|Request ditolak|Provider AI|Stream respons AI|Koneksi ke server AI)/i.test(msg)) {
      return msg;
    }
    if (/failed to fetch|networkerror|load failed|network connection|err_network|err_connection/i.test(msg)) {
      return 'Koneksi jaringan ke server terputus saat memproses respons. Cek internet Anda lalu pencet "Coba Lagi".';
    }
    if (/429|RESOURCE_EXHAUSTED|Too Many Requests|quota exceeded/i.test(msg)) {
      const delayJsonMatch = msg.match(/"retryDelay"\s*:\s*"([^"]+)"/i);
      const retryInMatch = msg.match(/retry in\s+([0-9hms.]+)/i);
      const retryHuman = formatRetryDelayId((delayJsonMatch && delayJsonMatch[1]) || (retryInMatch && retryInMatch[1]) || '');
      if (retryHuman) {
        return `Kuota atau rate limit AI sedang penuh. Silakan coba lagi sekitar ${retryHuman} lagi.`;
      }
      return 'Kuota atau rate limit AI sedang penuh. Silakan tunggu sebentar sebelum mencoba lagi.';
    }
    if (/PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)) {
      return 'API key AI ditolak atau belum valid nih. Cek konfigurasi Secret server ya.';
    }
    if (msg.startsWith('{') && msg.includes('"error"')) {
      return 'Server AI lagi gangguan atau sibuk nih. Pencet "Coba Lagi" bentar lagi ya.';
    }
    return msg;
  }

  async function sendChatMessage(overridePrompt = null, regenerateId = null, editMessageId = null, retryOptions = null) {
    if (state.isStreaming) {
      stopStreaming();
      return;
    }

    const continueTargetMsg = (retryOptions && typeof retryOptions === 'object' && retryOptions.continueAssistantMessage)
      ? retryOptions.continueAssistantMessage
      : null;
    const isContinuation = Boolean(continueTargetMsg);

    if (state.attachments.some((a) => a && a.status === 'uploading')) {
      showToast('Tunggu upload lampiran selesai dulu ya.', 'info');
      return;
    }

    const readyAttachments = isContinuation
      ? []
      : state.attachments.filter((a) => a && a.status !== 'error' && a.status !== 'uploading');
    const failedCount = isContinuation
      ? 0
      : state.attachments.filter((a) => a && a.status === 'error').length;
    if (!isContinuation && failedCount > 0 && readyAttachments.length === 0 && !overridePrompt && !el.chatInput.value.trim()) {
      showToast('Ada lampiran yang gagal diupload. Klik Ulangi atau hapus lampiran yang gagal.', 'error');
      return;
    }

    const promptText = isContinuation
      ? ''
      : (overridePrompt !== null ? overridePrompt : el.chatInput.value.trim());
    const attachmentsCopy = readyAttachments.map((a) => ({
      name: a.name,
      type: a.type,
      size: a.size,
      content: a.content,
      mimeType: a.mimeType,
      mediaKind: a.mediaKind,
      isMedia: Boolean(a.isMedia),
      isDocument: Boolean(a.isDocument),
      docMeta: a.docMeta || undefined,
      summary: a.summary || undefined,
      truncated: Boolean(a.truncated),
      chunkCount: a.chunkCount || undefined,
      fileCount: a.fileCount || undefined,
      dataBase64: a.dataBase64,
      previewUrl: a.previewUrl
    }));

    if (!isContinuation && !promptText && attachmentsCopy.length === 0 && !regenerateId && !editMessageId) {
      showToast('Silakan kirim pesan atau potongan kode terlebih dahulu.', 'error');
      return;
    }

    const reqId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const isRetryAttempt = Boolean(retryOptions && typeof retryOptions === 'object' && !isContinuation);
    const retryUserMessageId = isRetryAttempt ? (retryOptions.retryUserMessageId || null) : null;
    const failedAssistantMessageId = isRetryAttempt ? (retryOptions.failedAssistantMessageId || null) : null;
    const approvedMcpCalls = Array.isArray(retryOptions?.approvedMcpCalls) ? retryOptions.approvedMcpCalls : undefined;

    state.activeRequestId = reqId;
    state.streamBuffer = '';
    state.isRetrying = isRetryAttempt;
    state.errorState = null;

    el.chatError.classList.add('hidden');
    state.editingMessageId = null;

    if (isRetryAttempt) {
      // Remove only the failed/partial assistant bubble on retry; keep conversation & user message intact without duplicating
      state.messages = state.messages.filter((m) => {
        if (!m) return false;
        if (failedAssistantMessageId && m.id === failedAssistantMessageId) return false;
        if (m.role === 'assistant' && m.failedPartial) return false;
        return true;
      });
    }

    let userMsg = null;
    let assistantMsg = null;
    let basePartialContent = '';

    if (isContinuation) {
      assistantMsg = state.messages.find((m) => m === continueTargetMsg || (continueTargetMsg.id && m.id === continueTargetMsg.id)) || continueTargetMsg;
      if (!state.messages.includes(assistantMsg)) {
        state.messages.push(assistantMsg);
      }
      basePartialContent = stripInterruptedStreamMarkersClient(assistantMsg.content || '');
      assistantMsg.content = basePartialContent;
      assistantMsg.failedPartial = false;
      assistantMsg.truncated = false;
      assistantMsg.canContinue = false;
      assistantMsg.warning = '';
      assistantMsg.streaming = true;
      state.streamBuffer = basePartialContent;
      const targetIdx = state.messages.indexOf(assistantMsg);
      for (let i = targetIdx - 1; i >= 0; i -= 1) {
        if (state.messages[i]?.role === 'user') {
          userMsg = state.messages[i];
          break;
        }
      }
    } else {
      if (!regenerateId && !editMessageId && !isRetryAttempt) {
        userMsg = {
          id: `local_u_${Date.now()}`,
          role: 'user',
          content: promptText || `Upload: ${attachmentsCopy.map((a) => a.name).join(', ')}`,
          attachments_meta: attachmentsCopy.map((a) => ({
            name: a.name,
            size: a.size,
            type: a.type,
            mimeType: a.mimeType,
            mediaKind: a.mediaKind,
            isDocument: Boolean(a.isDocument),
            docMeta: a.docMeta || undefined,
            previewUrl: a.previewUrl
          }))
        };
        state.messages.push(userMsg);
      } else if (retryUserMessageId) {
        userMsg = state.messages.find((m) => m.id === retryUserMessageId) || null;
      }

      assistantMsg = {
        id: `local_a_${Date.now()}`,
        role: 'assistant',
        content: '',
        sources: [],
        queries: [],
        streaming: true
      };
      state.messages.push(assistantMsg);
    }

    state.lastFailedRequest = {
      promptText,
      attachmentsCopy,
      tool: state.activeTool,
      regenerateId,
      editMessageId,
      conversationId: state.activeConversationId,
      retryUserMessageId: retryUserMessageId || (userMsg && !String(userMsg.id).startsWith('local_u_') ? userMsg.id : null),
      failedAssistantMessageId: assistantMsg.id,
      continueAssistantMessage: isContinuation ? assistantMsg : null
    };
    state.retryContext = state.lastFailedRequest;

    if (!isContinuation && overridePrompt === null) {
      el.chatInput.value = '';
      autoResizeTextarea();
      state.attachments = [];
      renderAttachmentPreviews();
    }

    state.userScrolledUp = false;
    renderMessages();

    // Grab the live markdown element of the target assistant message for incremental streaming
    const assistantPosition = state.messages.filter((m) => m && m.role === 'assistant').indexOf(assistantMsg);
    const allAiCols = el.messagesList.querySelectorAll('.message-row.assistant .ai-markdown');
    const liveMdEl = assistantPosition >= 0 && allAiCols[assistantPosition]
      ? allAiCols[assistantPosition]
      : allAiCols[allAiCols.length - 1];

    setStreamingState(true);
    state.userAborted = false;
    state.streamAbortReason = '';
    state.abortController = new AbortController();

    const CLIENT_WIRE_STALL_MS = 120000;
    clearClientStallWatchdog();
    const armClientStallWatchdog = () => {
      clearClientStallWatchdog();
      state.clientStallTimer = setTimeout(() => {
        if (state.activeRequestId === reqId && state.abortController && !state.userAborted) {
          state.streamAbortReason = 'stall';
          try {
            state.abortController.abort();
          } catch {
            // Ignore abort errors
          }
        }
      }, CLIENT_WIRE_STALL_MS);
    };

    const isExplicitSourcePrompt = /\b(?:kasih|minta|bagi|kirim|berikan|tampilkan|tunjukin|tunjukkan|lihat|liat|share|show|give(?:\s+me)?)\s+(?:dong\s+|nih\s+|aja\s+)?(?:link(?:nya)?|tautan(?:nya)?|sumber(?:\s+referensi)?(?:nya)?|referensi(?:nya)?|url(?:nya)?|website\s+asli(?:nya)?|situs\s+asli(?:nya)?)\b/i.test(promptText) ||
      /\b(?:link(?:nya)?|tautan(?:nya)?|sumber(?:\s+referensi)?(?:nya)?|referensi(?:nya)?|website\s+asli(?:nya)?|situs\s+asli(?:nya)?|url\s+asli(?:nya)?)(?:\s+(?:mana|dong|nih|ya|apa|aja))?[?!.]*$/i.test(promptText) ||
      /\b(?:mana|dimana|di\s*mana)\s+(?:link(?:nya)?|tautan(?:nya)?|sumber(?:\s+referensi)?(?:nya)?|referensi(?:nya)?|website\s+asli(?:nya)?|situs\s+asli(?:nya)?|url\s+asli(?:nya)?)\b/i.test(promptText) ||
      /\b(?:dari\s*mana\s+(?:informasi|info(?:nya)?|data(?:nya)?|sumber(?:nya)?|berita(?:nya)?|jawaban(?:nya)?|itu|tersebut|tadi)|dapat\s+dari\s*mana|dapet\s+dari\s*mana|asal\s+(?:info(?:rmasi)?(?:nya)?|sumber(?:nya)?)|where\s+did\s+you\s+get\s+(?:that|this|those)|sources?\s+please|citations?\s+please)\b/i.test(promptText);

    const clientHistory = state.temporaryMode
      ? (isContinuation
          ? state.messages.slice(0, Math.max(0, state.messages.indexOf(assistantMsg))).map((m) => ({
              role: m.role,
              content: m.content || '',
              original_code: m.original_code || '',
              ...(Array.isArray(m.sources) && m.sources.length ? { sources: m.sources.slice(0, 8) } : {})
            }))
          : state.messages.slice(0, -2).map((m) => ({
              role: m.role,
              content: m.content || '',
              original_code: m.original_code || '',
              ...(Array.isArray(m.sources) && m.sources.length ? { sources: m.sources.slice(0, 8) } : {})
            })))
      : undefined;

    let streamFailed = false;
    let sawDoneEvent = false;
    let sawErrorEvent = false;
    let continuationDeltaBuffer = '';
    let lastRenderTime = 0;

    const updateLivePhaseIndicator = (label, detail) => {
      if (!liveMdEl || !liveMdEl.parentElement) return;
      const parent = liveMdEl.parentElement;
      let phaseEl = parent.querySelector('.ai-streaming-phase');
      if (!label) {
        if (phaseEl) phaseEl.remove();
        return;
      }
      if (!assistantMsg.content) {
        if (phaseEl) phaseEl.remove();
        liveMdEl.textContent = '';
        const statusWrap = document.createElement('div');
        statusWrap.className = 'ai-research-status';
        const dot = document.createElement('span');
        dot.className = 'ai-research-status-dot';
        dot.setAttribute('aria-hidden', 'true');
        const txt = document.createElement('span');
        txt.textContent = detail ? `${label} — ${detail}` : label;
        statusWrap.appendChild(dot);
        statusWrap.appendChild(txt);
        liveMdEl.appendChild(statusWrap);
        return;
      }
      if (!phaseEl) {
        phaseEl = document.createElement('div');
        phaseEl.className = 'ai-streaming-phase';
        const dot = document.createElement('span');
        dot.className = 'ai-research-status-dot';
        dot.setAttribute('aria-hidden', 'true');
        const txt = document.createElement('span');
        phaseEl.appendChild(dot);
        phaseEl.appendChild(txt);
        parent.appendChild(phaseEl);
      }
      const txtSpan = phaseEl.querySelector('span:last-child');
      if (txtSpan) txtSpan.textContent = detail ? `${label} — ${detail}` : label;
    };

    const handleParsedSseEvent = (evt) => {
      if (!evt || typeof evt !== 'object') return;
      if (!evt.type && typeof evt.error === 'string' && evt.error.trim()) {
        sawErrorEvent = true;
        throw new Error(evt.error);
      }
      if (evt.type === 'meta') {
        if (!state.temporaryMode && evt.conversationId) {
          const isNew = !state.activeConversationId;
          state.activeConversationId = evt.conversationId;
          if (state.lastFailedRequest) state.lastFailedRequest.conversationId = evt.conversationId;
          if (isNew && promptText) {
            el.topbarConvTitle.textContent = promptText.slice(0, 46) || 'Obrolan Baru';
          }
        }
        if (evt.assistantMessageId && (!isContinuation || !assistantMsg.id || String(assistantMsg.id).startsWith('local_a_'))) {
          assistantMsg.id = evt.assistantMessageId;
          if (state.lastFailedRequest) state.lastFailedRequest.failedAssistantMessageId = evt.assistantMessageId;
        } else if (evt.assistantMessageId && isContinuation) {
          assistantMsg.id = evt.assistantMessageId;
        }
        if (evt.webSearchDetailedStatus) assistantMsg.webSearchDetailedStatus = evt.webSearchDetailedStatus;
        if (typeof evt.shouldDisplaySources === 'boolean') assistantMsg.shouldDisplaySources = evt.shouldDisplaySources;
        if (evt.autoExpandSources === true || (isExplicitSourcePrompt && evt.autoExpandSources !== false)) {
          assistantMsg.autoExpandSources = true;
          assistantMsg._sourcesExpanded = true;
        }
        if (typeof evt.isByok === 'boolean') assistantMsg.isByok = evt.isByok;
        if (evt.userMessageId) {
          const targetU = userMsg || (state.messages.length >= 2 ? state.messages[state.messages.length - 2] : null);
          if (targetU && targetU.role === 'user') targetU.id = evt.userMessageId;
          if (state.lastFailedRequest) state.lastFailedRequest.retryUserMessageId = evt.userMessageId;
        }
      } else if (evt.type === 'research_status') {
        assistantMsg.researchStatusLabel = String(evt.label || '').trim();
        assistantMsg.researchStatusDetail = String(evt.detail || '').trim();
        assistantMsg.researchPhase = String(evt.phase || '').trim();
        updateLivePhaseIndicator(assistantMsg.researchStatusLabel, assistantMsg.researchStatusDetail);
      } else if (evt.type === 'chunk') {
        assistantMsg.researchStatusLabel = '';
        assistantMsg.researchStatusDetail = '';
        const chunkText = String(evt.text || '');
        if (isContinuation) {
          continuationDeltaBuffer += chunkText;
          assistantMsg.content = basePartialContent + continuationDeltaBuffer;
          state.streamBuffer = assistantMsg.content;
        } else {
          state.streamBuffer += chunkText;
          assistantMsg.content = state.streamBuffer;
        }
        updateLivePhaseIndicator('', '');
        const now = Date.now();
        if (liveMdEl && now - lastRenderTime > 65) {
          lastRenderTime = now;
          renderMarkdownToElement(liveMdEl, assistantMsg.content);
          scrollToBottomIfNeeded();
        }
      } else if (evt.type === 'sources') {
        if (assistantMsg.shouldDisplaySources !== false) {
          assistantMsg.sources = Array.isArray(evt.sources) ? evt.sources : [];
          assistantMsg.queries = Array.isArray(evt.queries) ? evt.queries : [];
        }
      } else if (evt.type === 'mcp_confirm_required') {
        if (!Array.isArray(assistantMsg.pendingMcpApprovals)) assistantMsg.pendingMcpApprovals = [];
        const approvalKey = String(evt.approvalKey || '').trim();
        if (approvalKey && !assistantMsg.pendingMcpApprovals.some((a) => a.approvalKey === approvalKey)) {
          assistantMsg.pendingMcpApprovals.push({
            approvalKey,
            serverId: evt.serverId || '',
            serverName: evt.serverName || 'MCP Server',
            toolName: evt.toolName || '',
            args: evt.args && typeof evt.args === 'object' ? evt.args : {}
          });
        }
      } else if (evt.type === 'done') {
        sawDoneEvent = true;
        if (!state.temporaryMode && evt.conversationId) {
          state.activeConversationId = evt.conversationId;
        }
        if (evt.assistantMessageId) assistantMsg.id = evt.assistantMessageId;
        if (evt.userMessageId && userMsg) userMsg.id = evt.userMessageId;
        if (typeof evt.isByok === 'boolean') assistantMsg.isByok = evt.isByok;
        if (typeof evt.finalContent === 'string' && evt.finalContent.length > 0) {
          assistantMsg.content = stripInterruptedStreamMarkersClient(evt.finalContent);
          state.streamBuffer = assistantMsg.content;
        }
        assistantMsg.original_code = evt.originalCode || assistantMsg.original_code || '';
        assistantMsg.fixed_code = evt.fixedCode || assistantMsg.fixed_code || '';
        assistantMsg.warning = evt.warning || '';
        assistantMsg.truncated = Boolean(evt.truncated);
        assistantMsg.failedPartial = false;
        assistantMsg.truncationReason = evt.truncationReason || '';
        assistantMsg.finishReason = evt.finishReason || '';
        assistantMsg.taskCategory = evt.taskCategory || '';
        assistantMsg.canContinue = Boolean(evt.canContinue || evt.truncated);
        if (typeof evt.shouldDisplaySources === 'boolean') {
          assistantMsg.shouldDisplaySources = evt.shouldDisplaySources;
        }
        if (evt.autoExpandSources === true || (isExplicitSourcePrompt && evt.autoExpandSources !== false)) {
          assistantMsg.autoExpandSources = true;
          assistantMsg._sourcesExpanded = true;
        }
        if (assistantMsg.shouldDisplaySources === false) {
          assistantMsg.sources = [];
          assistantMsg.queries = [];
        } else {
          if (Array.isArray(evt.sources) && evt.sources.length) {
            assistantMsg.sources = evt.sources;
          }
          if (Array.isArray(evt.queries) && evt.queries.length) {
            assistantMsg.queries = evt.queries;
          }
        }
        if (evt.plan && state.user && state.user.plan !== evt.plan) {
          state.user.plan = evt.plan;
          persistUser(state.user);
          updateUserUI();
        }
      } else if (evt.type === 'error') {
        sawErrorEvent = true;
        if (!state.temporaryMode && evt.conversationId) {
          state.activeConversationId = evt.conversationId;
          if (state.lastFailedRequest) state.lastFailedRequest.conversationId = evt.conversationId;
        }
        if (evt.assistantMessageId) {
          assistantMsg.id = evt.assistantMessageId;
          if (state.lastFailedRequest) state.lastFailedRequest.failedAssistantMessageId = evt.assistantMessageId;
        }
        if (evt.userMessageId) {
          if (userMsg) userMsg.id = evt.userMessageId;
          if (state.lastFailedRequest) state.lastFailedRequest.retryUserMessageId = evt.userMessageId;
        }
        if (typeof evt.partialContent === 'string' && evt.partialContent.trim().length > 0) {
          const cleanPartial = stripInterruptedStreamMarkersClient(evt.partialContent);
          if (cleanPartial.length >= String(assistantMsg.content || '').length) {
            assistantMsg.content = cleanPartial;
            state.streamBuffer = cleanPartial;
          }
        }
        const diag = (evt.diagnostic && typeof evt.diagnostic === 'object') ? evt.diagnostic : null;
        state.errorState = {
          message: evt.error || 'Terjadi gangguan saat streaming.',
          errorType: evt.errorType || diag?.errorType || '',
          timeoutPhase: evt.timeoutPhase || diag?.timeoutPhase || '',
          taskCategory: evt.taskCategory || '',
          diagnosticCode: evt.diagnosticCode || '',
          partial: Boolean(evt.partial || assistantMsg.content.trim()),
          canContinue: Boolean(evt.canContinue ?? (assistantMsg.content.trim().length > 0))
        };
        throw new Error(evt.error || 'Terjadi gangguan saat streaming.');
      }
    };

    try {
      armClientStallWatchdog();
      const chatFetchInit = window.OcongHybrid?.buildAuthFetchOptions
        ? window.OcongHybrid.buildAuthFetchOptions({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
          }, state.token)
        : {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${state.token}`
            }
          };
      const res = await fetch(apiUrl('/api/chat'), {
        ...chatFetchInit,
        body: JSON.stringify({
          conversationId: state.activeConversationId,
          projectId: state.activeWorkspaceProjectId || undefined,
          activeFilePath: state.activeWorkspaceFilePath || undefined,
          message: promptText,
          tool: state.activeTool,
          thinkingMode: state.thinkingMode,
          temporary: state.temporaryMode,
          timeZone: (() => {
            try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
          })(),
          attachments: attachmentsCopy.map((a) => ({
            name: a.name,
            type: a.type,
            size: a.size,
            content: a.content,
            mimeType: a.mimeType,
            mediaKind: a.mediaKind,
            isMedia: Boolean(a.isMedia),
            isDocument: Boolean(a.isDocument),
            docMeta: a.docMeta || undefined,
            summary: a.summary || undefined,
            truncated: Boolean(a.truncated),
            chunkCount: a.chunkCount || undefined,
            fileCount: a.fileCount || undefined,
            dataBase64: a.dataBase64
          })),
          regenerateMessageId: regenerateId,
          editMessageId,
          retryUserMessageId: isRetryAttempt ? state.lastFailedRequest?.retryUserMessageId : undefined,
          failedAssistantMessageId: isRetryAttempt ? failedAssistantMessageId : undefined,
          continueAssistantMessageId: isContinuation ? assistantMsg.id : undefined,
          continuationPartialText: isContinuation ? basePartialContent : undefined,
          approvedMcpCalls,
          clientHistory
        }),
        signal: state.abortController.signal
      });

      if (state.activeRequestId !== reqId) return;

      const refreshedToken = res.headers.get('X-Refreshed-Token');
      if (refreshedToken) {
        persistToken(refreshedToken);
      }

      if (res.status === 401) {
        handleForceLogout('Sesi lu ditolak server. Login ulang ya.');
        return;
      }

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        if (!state.temporaryMode && errJson?.conversationId) {
          state.activeConversationId = errJson.conversationId;
          if (state.lastFailedRequest) state.lastFailedRequest.conversationId = errJson.conversationId;
        }
        if (errJson?.userMessageId) {
          if (userMsg) userMsg.id = errJson.userMessageId;
          if (state.lastFailedRequest) state.lastFailedRequest.retryUserMessageId = errJson.userMessageId;
        }
        if (res.status === 403 && errJson && errJson.blocked === true && !state.user?.isAdminSession) {
          enterBlockedScreen(errJson.blockedReason || errJson.error, state.user?.email || '');
          return;
        }
        throw new Error(errJson.error || `Gagal mengirim pesan (${res.status})`);
      }

      if (!res.body) {
        throw new Error('Koneksi streaming ke server tidak menyediakan body respons.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const sseParser = createFrontendSseParser();

      while (true) {
        if (state.activeRequestId !== reqId) {
          try { await reader.cancel(); } catch {}
          break;
        }
        armClientStallWatchdog();
        const { done, value } = await reader.read();
        if (state.activeRequestId !== reqId) break;
        const decoded = done
          ? decoder.decode()
          : decoder.decode(value, { stream: true });
        if (!done) {
          armClientStallWatchdog();
        }

        const sseEvents = sseParser.pushChunk(decoded);
        for (const sseEvt of sseEvents) {
          if (state.activeRequestId !== reqId) break;
          let parsed;
          try {
            parsed = JSON.parse(sseEvt.data);
          } catch {
            continue;
          }
          handleParsedSseEvent(parsed);
        }

        if (done) {
          const trailingEvents = sseParser.flush();
          for (const sseEvt of trailingEvents) {
            if (state.activeRequestId !== reqId) break;
            let parsed;
            try {
              parsed = JSON.parse(sseEvt.data);
            } catch {
              continue;
            }
            handleParsedSseEvent(parsed);
          }
          break;
        }
      }

      if (state.activeRequestId === reqId && !sawDoneEvent && !sawErrorEvent && !state.userAborted) {
        const hasPartial = Boolean(stripInterruptedStreamMarkersClient(assistantMsg.content || '').trim());
        state.errorState = {
          message: hasPartial
            ? 'Koneksi terputus saat generasi belum selesai. Silakan pencet "Lanjutkan Generasi" atau "Coba Lagi".'
            : 'Koneksi streaming ke server terputus sebelum jawaban selesai. Silakan pencet "Coba Lagi".',
          errorType: 'stream_eof',
          timeoutPhase: 'eof',
          partial: hasPartial,
          canContinue: hasPartial
        };
        throw new Error(state.errorState.message);
      }
    } catch (err) {
      if (state.activeRequestId !== reqId) return;
      if (err.name === 'AbortError' && state.streamAbortReason !== 'stall') {
        state.userAborted = true;
        const cleanCurrent = stripInterruptedStreamMarkersClient(assistantMsg.content || '');
        if (!cleanCurrent.trim()) {
          assistantMsg.content = '_(Dihentikan oleh pengguna)_';
        } else {
          assistantMsg.content = cleanCurrent;
          assistantMsg.failedPartial = true;
          assistantMsg.canContinue = true;
        }
      } else {
        streamFailed = true;
        const errMessage = err.name === 'AbortError' && state.streamAbortReason === 'stall'
          ? 'Koneksi streaming tidak menerima data dalam waktu lama. Silakan pencet "Lanjutkan Generasi" atau "Coba Lagi".'
          : err.message;
        const cleanCurrent = stripInterruptedStreamMarkersClient(assistantMsg.content || '');
        if (!cleanCurrent.trim()) {
          state.messages = state.messages.filter((m) => m.id !== assistantMsg.id);
        } else {
          assistantMsg.content = cleanCurrent;
          assistantMsg.failedPartial = true;
          assistantMsg.canContinue = true;
          if (state.lastFailedRequest) state.lastFailedRequest.failedAssistantMessageId = assistantMsg.id;
        }
        el.chatErrorText.textContent = formatFriendlyChatError(errMessage, state.errorState || {});
        el.chatError.classList.remove('hidden');
      }
    } finally {
      clearClientStallWatchdog();
      if (state.activeRequestId !== reqId) return;
      const cleanFinal = stripInterruptedStreamMarkersClient(assistantMsg.content || '');
      assistantMsg.content = cleanFinal;
      if (!streamFailed && !cleanFinal.trim()) {
        streamFailed = true;
        state.messages = state.messages.filter((m) => m.id !== assistantMsg.id);
        el.chatErrorText.textContent = sawDoneEvent
          ? 'Model AI tidak mengembalikan teks jawaban akhir. Silakan coba kirim ulang pertanyaanmu.'
          : 'Koneksi streaming ke server terputus sebelum jawaban diterima. Coba kirim ulang ya.';
        el.chatError.classList.remove('hidden');
      }
      assistantMsg.streaming = false;
      state.isRetrying = false;
      setStreamingState(false);
      renderMessages();
      if (!state.temporaryMode && (!streamFailed || state.activeConversationId)) {
        loadConversations(true);
      }
    }
  }

  function clearClientStallWatchdog() {
    if (state.clientStallTimer) {
      clearTimeout(state.clientStallTimer);
      state.clientStallTimer = null;
    }
  }

  function stopStreaming() {
    clearClientStallWatchdog();
    if (state.abortController) {
      state.userAborted = true;
      state.streamAbortReason = 'user';
      state.abortController.abort();
      state.abortController = null;
    }
  }

  function setStreamingState(streaming) {
    state.isStreaming = streaming;
    el.sendBtn.classList.toggle('streaming', streaming);
    el.sendIcon.classList.toggle('hidden', streaming);
    el.stopIcon.classList.toggle('hidden', !streaming);
    el.sendBtn.title = streaming ? 'Hentikan Generasi' : 'Kirim (Enter)';
  }

  async function regenerateMessage(assistantMessageId) {
    if (state.isStreaming) return;
    const idx = state.messages.findIndex((m) => m.id === assistantMessageId);
    if (idx < 0) return;

    let userPrompt = '';
    for (let i = idx - 1; i >= 0; i--) {
      if (state.messages[i].role === 'user') {
        userPrompt = state.messages[i].content;
        break;
      }
    }
    state.messages.splice(idx, 1);
    await sendChatMessage(userPrompt, assistantMessageId);
  }

  async function continueTruncatedMessage(assistantMsg) {
    if (state.isStreaming || !assistantMsg) return;
    await sendChatMessage('', null, null, {
      continueAssistantMessage: assistantMsg
    });
  }

  // -------------------------------------------------------------------------
  // Conversations & Sidebar History
  // -------------------------------------------------------------------------

  async function loadConversations(reset = false) {
    if (reset) {
      state.convPage = 1;
      el.historySkeleton.classList.remove('hidden');
    }
    try {
      const archivedFlag = state.showArchived ? '1' : '0';
      const data = await apiFetch(`/api/conversations?page=${state.convPage}&limit=25&archived=${archivedFlag}`);
      const list = data.conversations || [];
      state.conversations = reset ? list : [...state.conversations, ...list];
      state.hasMoreConvs = list.length === 25;
      if (state.activeConversationId) {
        const activeConv = state.conversations.find((c) => c.id === state.activeConversationId);
        if (activeConv && el.topbarConvTitle) {
          el.topbarConvTitle.textContent = activeConv.title || 'Obrolan Baru';
        }
      }
      renderSidebarHistory();
    } catch {
      // Ignore silently on transient failure
    } finally {
      el.historySkeleton.classList.add('hidden');
    }
  }

  function dateCategory(iso) {
    if (!iso) return 'Sebelumnya';
    const d = new Date(iso.endsWith('Z') ? iso : `${iso}Z`);
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startYesterday = new Date(startToday);
    startYesterday.setDate(startYesterday.getDate() - 1);
    const start7Days = new Date(startToday);
    start7Days.setDate(start7Days.getDate() - 7);

    if (d >= startToday) return 'Hari ini';
    if (d >= startYesterday) return 'Kemarin';
    if (d >= start7Days) return '7 hari terakhir';
    return 'Sebelumnya';
  }

  function createConvListItem(conv) {
    const li = document.createElement('li');
    li.className = `conv-item ${conv.id === state.activeConversationId ? 'active' : ''}`;

    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'conv-link';
    link.addEventListener('click', () => selectConversation(conv.id));

    const titleSpan = document.createElement('span');
    titleSpan.className = 'conv-title';
    titleSpan.textContent = conv.title;
    link.appendChild(titleSpan);

    if (conv.project_name) {
      const proj = document.createElement('span');
      proj.className = 'conv-project-tag';
      proj.textContent = conv.project_name;
      link.appendChild(proj);
    }

    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'conv-more-btn';
    moreBtn.setAttribute('aria-label', 'Opsi percakapan');
    moreBtn.setAttribute('aria-haspopup', 'menu');
    moreBtn.setAttribute('aria-expanded', 'false');
    moreBtn.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
    moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openConvContextMenu(conv, moreBtn);
    });

    li.appendChild(link);
    li.appendChild(moreBtn);
    return li;
  }

  function renderSidebarHistory() {
    el.pinnedList.innerHTML = '';
    el.projectsList.innerHTML = '';
    el.historyGroups.innerHTML = '';

    const pinned = state.conversations.filter((c) => c.pinned === 1);
    const projects = state.conversations.filter((c) => Boolean(c.project_name));
    const regular = state.conversations.filter((c) => c.pinned !== 1);

    el.pinnedSection.classList.toggle('hidden', pinned.length === 0);
    pinned.forEach((c) => el.pinnedList.appendChild(createConvListItem(c)));

    if (projects.length === 0) {
      const emptyProj = document.createElement('li');
      emptyProj.className = 'history-empty';
      emptyProj.textContent = state.showArchived ? 'Tidak ada arsip obrolan.' : 'Belum ada proyek dikelompokkan.';
      el.projectsList.appendChild(emptyProj);
    } else {
      projects.forEach((c) => el.projectsList.appendChild(createConvListItem(c)));
    }

    const buckets = { 'Hari ini': [], 'Kemarin': [], '7 hari terakhir': [], 'Sebelumnya': [] };
    regular.forEach((c) => {
      const cat = dateCategory(c.updated_at || c.created_at);
      buckets[cat].push(c);
    });

    let renderedAny = false;
    Object.entries(buckets).forEach(([label, items]) => {
      if (items.length === 0) return;
      renderedAny = true;
      const groupTitle = document.createElement('div');
      groupTitle.className = 'group-date-label';
      groupTitle.textContent = label;
      const ul = document.createElement('ul');
      ul.className = 'conv-list';
      items.forEach((c) => ul.appendChild(createConvListItem(c)));
      el.historyGroups.appendChild(groupTitle);
      el.historyGroups.appendChild(ul);
    });

    if (!renderedAny && pinned.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'history-empty';
      empty.textContent = 'Belum ada riwayat percakapan.';
      el.historyGroups.appendChild(empty);
    }

    el.loadMoreConvsBtn.classList.toggle('hidden', !state.hasMoreConvs);
  }

  async function selectConversation(convId) {
    if (state.isStreaming) {
      stopStreaming();
    } else {
      clearClientStallWatchdog();
    }
    state.activeRequestId = '';
    setStreamingState(false);

    const loadSeq = ++state.convLoadSeq;
    state.temporaryMode = false;
    state.editingMessageId = null;
    window.OcongPlugins?.closeEcosystemViews?.({ restoreChat: true });
    el.tempChatIndicator.classList.add('hidden');
    state.activeConversationId = convId;
    closeMobileSidebar();
    renderSidebarHistory();

    el.emptyState.classList.add('hidden');
    el.messagesList.innerHTML = '';
    el.chatSkeleton.classList.remove('hidden');

    try {
      const data = await apiFetch(`/api/conversations/${encodeURIComponent(convId)}`);
      if (state.convLoadSeq !== loadSeq || state.activeConversationId !== convId) return;
      el.topbarConvTitle.textContent = data.conversation.title || 'Ocong AI';
      state.messages = (data.messages || []).map((m) => {
        if (!m || m.role !== 'assistant') return m;
        const rawContent = String(m.content || '');
        const hasRawMarker = /_\(Stream terputus(?:\s+sebelum\s+selesai)?\)_\s*$/i.test(rawContent);
        const cleanContent = stripInterruptedStreamMarkersClient(rawContent);
        const isPartial = Boolean(m.is_partial || m.failed_partial || hasRawMarker);
        const isTruncated = Boolean(m.truncated);
        return {
          ...m,
          content: cleanContent,
          failedPartial: isPartial,
          truncated: isTruncated,
          canContinue: Boolean(m.can_continue || isPartial || isTruncated)
        };
      });
      renderMessages();
    } catch (err) {
      if (state.convLoadSeq !== loadSeq || state.activeConversationId !== convId) return;
      showToast(err.message || 'Gagal memuat percakapan.', 'error');
    } finally {
      if (state.convLoadSeq === loadSeq) {
        el.chatSkeleton.classList.add('hidden');
      }
    }
  }

  function startNewChat(temporary = false) {
    state.convLoadSeq += 1;
    window.OcongPlugins?.closeEcosystemViews?.({ restoreChat: true });
    if (state.isStreaming) {
      stopStreaming();
    } else {
      clearClientStallWatchdog();
    }
    state.activeRequestId = '';
    setStreamingState(false);
    state.activeConversationId = null;
    state.temporaryMode = temporary;
    state.editingMessageId = null;
    state.messages = [];
    state.activeDiff = null;
    el.topbarConvTitle.textContent = 'Ocong AI';
    el.tempChatIndicator.classList.toggle('hidden', !temporary);
    el.chatError.classList.add('hidden');
    closeMobileSidebar();
    renderSidebarHistory();
    renderMessages();
    el.chatInput.focus();
  }

  function openConvContextMenu(conv, anchorBtn) {
    const menu = el.convContextMenu;
    if (!menu) return;
    if (!menu.classList.contains('hidden') && state.contextTargetConv?.id === conv.id) {
      closePopoversAndMenus();
      return;
    }
    closePopoversAndMenus();
    state.contextTargetConv = conv;
    activeConvMenuAnchor = anchorBtn || null;
    activeConvMenuAnchor?.setAttribute?.('aria-expanded', 'true');
    const rect = anchorBtn.getBoundingClientRect();
    menu.classList.remove('hidden');
    const menuW = menu.offsetWidth || 200;
    const menuH = menu.offsetHeight || 260;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const left = Math.max(8, Math.min(vw - menuW - 8, rect.right - menuW));
    let top = rect.bottom + 4;
    if (top + menuH > vh - 8) {
      const aboveTop = rect.top - menuH - 4;
      top = aboveTop >= 8 ? aboveTop : Math.max(8, vh - menuH - 8);
    }
    menu.style.top = `${Math.round(top)}px`;
    menu.style.left = `${Math.round(left)}px`;
  }

  async function handleConvContextAction(action) {
    const conv = state.contextTargetConv;
    el.convContextMenu.classList.add('hidden');
    activeConvMenuAnchor?.setAttribute?.('aria-expanded', 'false');
    activeConvMenuAnchor = null;
    if (!conv) return;

    try {
      if (action === 'rename') {
        showPrompt('Ubah Nama Obrolan', conv.title, async (newTitle) => {
          if (!newTitle) return;
          try {
            const data = await apiFetch(`/api/conversations/${encodeURIComponent(conv.id)}`, {
              method: 'PATCH',
              body: JSON.stringify({ title: newTitle })
            });
            const assignedTitle = data?.conversation?.title || newTitle;
            if (state.activeConversationId === conv.id) el.topbarConvTitle.textContent = assignedTitle;
            await loadConversations(true);
          } catch (err) {
            showToast(err.message || 'Gagal mengubah nama obrolan.', 'error');
          }
        }, { placeholderKey: 'promptRenameConv' });
      } else if (action === 'pin') {
        await apiFetch(`/api/conversations/${encodeURIComponent(conv.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ pinned: conv.pinned !== 1 })
        });
        await loadConversations(true);
      } else if (action === 'project') {
        showPrompt('Nama Proyek (kosongkan untuk hapus)', conv.project_name || '', async (proj) => {
          try {
            await apiFetch(`/api/conversations/${encodeURIComponent(conv.id)}`, {
              method: 'PATCH',
              body: JSON.stringify({ project_name: proj })
            });
            await loadConversations(true);
          } catch (err) {
            showToast(err.message || 'Gagal memperbarui proyek obrolan.', 'error');
          }
        }, { placeholderKey: 'promptConvProject' });
      } else if (action === 'archive') {
        await apiFetch(`/api/conversations/${encodeURIComponent(conv.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ archived: conv.archived !== 1 })
        });
        if (state.activeConversationId === conv.id) startNewChat(false);
        await loadConversations(true);
        showToast(conv.archived === 1 ? 'Obrolan dipulihkan.' : 'Obrolan diarsipkan.', 'success');
      } else if (action === 'share') {
        await openShareModalForConv(conv.id);
      } else if (action === 'export') {
        const data = await apiFetch(`/api/conversations/${encodeURIComponent(conv.id)}`);
        exportConversationMarkdown(data.conversation.title, data.messages || []);
      } else if (action === 'delete') {
        showConfirm('Hapus Percakapan?', `"${conv.title}" bakal dihapus permanen.`, async () => {
          try {
            await apiFetch(`/api/conversations/${encodeURIComponent(conv.id)}`, { method: 'DELETE' });
            if (state.activeConversationId === conv.id) startNewChat(false);
            await loadConversations(true);
            showToast('Percakapan dihapus.', 'success');
          } catch (err) {
            showToast(err.message || 'Gagal menghapus percakapan.', 'error');
          }
        });
      }
    } catch (err) {
      showToast(err.message || 'Gagal memproses aksi obrolan.', 'error');
    }
  }

  function exportConversationMarkdown(title, messages) {
    const lines = [`# ${title}\n`];
    messages.forEach((m) => {
      lines.push(`## ${m.role === 'user' ? 'User' : 'Ocong AI'}\n\n${m.content}\n`);
    });
    const safeFile = (title || 'chat-ocong').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    downloadTextFile(`${safeFile}.md`, lines.join('\n---\n\n'));
  }

  async function openShareModalForConv(convId) {
    try {
      const data = await apiFetch(`/api/conversations/${encodeURIComponent(convId)}/share`, { method: 'POST' });
      const url = `${window.location.origin}/?share=${encodeURIComponent(data.shareToken)}`;
      el.shareUrlInput.value = url;
      el.shareUrlInput.dataset.convId = convId;
      openModal('share-modal');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // -------------------------------------------------------------------------
  // File Upload & Attachments (Drag & Drop + ZIP)
  // -------------------------------------------------------------------------

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const commaIdx = result.indexOf(',');
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      };
      reader.onerror = () => reject(new Error('Gagal membaca file.'));
      reader.readAsDataURL(file);
    });
  }

  function isMediaFile(file) {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const imgExts = CONFIG.SUPPORTED_IMAGE_EXTENSIONS || ['jpg', 'jpeg', 'png', 'webp', 'gif'];
    const vidExts = CONFIG.SUPPORTED_VIDEO_EXTENSIONS || ['mp4', 'webm', 'mov', 'm4v'];
    if (imgExts.includes(ext) || vidExts.includes(ext)) return true;
    const mime = String(file.type || '').toLowerCase();
    return mime.startsWith('image/') || mime.startsWith('video/');
  }

  function isDocumentExtension(ext) {
    const docExts = CONFIG.SUPPORTED_DOCUMENT_EXTENSIONS || ['pdf', 'docx', 'xlsx', 'pptx', 'csv', 'txt', 'md', 'markdown'];
    return docExts.includes(String(ext || '').toLowerCase());
  }

  function updateAggregateUploadProgress() {
    if (!el.uploadProgress || !el.uploadProgressBar) return;
    const uploading = state.attachments.filter((a) => a && a.status === 'uploading');
    if (uploading.length === 0) {
      el.uploadProgressBar.style.width = '0%';
      el.uploadProgress.classList.add('hidden');
      return;
    }
    const avg = Math.round(
      uploading.reduce((sum, a) => sum + (Number.isFinite(a.progress) ? a.progress : 0), 0) / uploading.length
    );
    el.uploadProgress.classList.remove('hidden');
    el.uploadProgressBar.style.width = `${Math.max(4, Math.min(100, avg))}%`;
  }

  function updateAttachmentCardProgressDom(localId, pct) {
    if (!el.attachmentPreviews) return;
    const card = el.attachmentPreviews.querySelector(`[data-att-id="${CSS?.escape ? CSS.escape(localId) : localId}"]`);
    if (!card) return;
    const fill = card.querySelector('.att-progress-fill');
    const meta = card.querySelector('.att-meta');
    if (fill) fill.style.width = `${pct}%`;
    if (meta && meta.dataset.sizeLabel) {
      meta.textContent = `Mengupload ${pct}% · ${meta.dataset.sizeLabel}`;
    }
  }

  function uploadFileWithProgress(file, onProgress, entryRef) {
    return new Promise((resolve, reject) => {
      if (typeof XMLHttpRequest !== 'function') {
        readFileAsBase64(file)
          .then((contentBase64) =>
            apiFetch('/api/upload', {
              method: 'POST',
              body: JSON.stringify({
                name: file.name,
                mimeType: file.type || '',
                contentBase64,
                conversationId: state.activeConversationId
              })
            })
          )
          .then(resolve)
          .catch(reject);
        return;
      }

      const xhr = new XMLHttpRequest();
      if (entryRef) entryRef._xhr = xhr;
      xhr.open('POST', apiUrl('/api/upload'));
      if (window.OcongHybrid?.applyXhrAuth) {
        window.OcongHybrid.applyXhrAuth(xhr, state.token);
      } else if (state.token) {
        xhr.setRequestHeader('Authorization', `Bearer ${state.token}`);
      }
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name || 'upload.txt'));
      if (file.type) {
        xhr.setRequestHeader('X-Mime-Type', file.type);
      }
      if (state.activeConversationId) {
        xhr.setRequestHeader('X-Conversation-Id', String(state.activeConversationId));
      }

      xhr.upload.onprogress = (ev) => {
        if (ev && ev.lengthComputable && ev.total > 0) {
          const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
          onProgress(pct);
        }
      };

      xhr.onload = () => {
        if (entryRef) entryRef._xhr = null;
        try {
          const refreshed = xhr.getResponseHeader?.('X-Refreshed-Token');
          if (refreshed) persistToken(refreshed);
        } catch {}
        if (xhr.status === 401) {
          handleForceLogout('Sesi lu ditolak server. Login ulang dulu ya!');
          reject(new Error('Unauthorized'));
          return;
        }
        let parsed = null;
        try {
          parsed = JSON.parse(xhr.responseText || '{}');
        } catch {
          parsed = null;
        }
        if (xhr.status >= 200 && xhr.status < 300 && parsed && parsed.file) {
          onProgress(100);
          resolve(parsed);
          return;
        }
        const msg = parsed?.error || `Upload gagal (${xhr.status})`;
        reject(new Error(msg));
      };

      xhr.onerror = () => {
        if (entryRef) entryRef._xhr = null;
        reject(new Error('Koneksi terputus saat mengupload file.'));
      };
      xhr.onabort = () => {
        if (entryRef) entryRef._xhr = null;
        const err = new Error('Upload dibatalkan.');
        err.isAborted = true;
        reject(err);
      };
      xhr.send(file);
    });
  }

  async function uploadSingleAttachment(entry) {
    if (!entry || !entry._rawFile) return;
    entry.status = 'uploading';
    entry.progress = 5;
    entry.errorMessage = '';
    updateAggregateUploadProgress();
    renderAttachmentPreviews();

    try {
      const data = await uploadFileWithProgress(
        entry._rawFile,
        (pct) => {
          if (entry.status !== 'uploading') return;
          entry.progress = pct;
          updateAggregateUploadProgress();
          updateAttachmentCardProgressDom(entry.localId, pct);
        },
        entry
      );
      if (!state.attachments.includes(entry)) return;
      const uploaded = data.file || {};
      const existingPreviewUrl = entry.previewUrl || '';
      Object.assign(entry, uploaded, {
        localId: entry.localId,
        status: 'ready',
        progress: 100,
        errorMessage: '',
        _rawFile: entry._rawFile,
        _xhr: null
      });
      if (uploaded.isMedia) {
        if (uploaded.dataBase64 && uploaded.mimeType) {
          if (existingPreviewUrl.startsWith('blob:')) {
            revokeBlobUrl(existingPreviewUrl);
          }
          entry.previewUrl = `data:${uploaded.mimeType};base64,${uploaded.dataBase64}`;
        } else if (!entry.previewUrl && entry._rawFile) {
          entry.previewUrl = URL.createObjectURL(entry._rawFile);
        }
      }
      showToast(`${entry.name} siap dianalisis.`, 'success');
    } catch (err) {
      if (err?.isAborted || !state.attachments.includes(entry)) return;
      entry.status = 'error';
      entry.progress = 0;
      entry.errorMessage = err?.message || 'Gagal mengupload file.';
      showToast(`${entry.name}: ${entry.errorMessage}`, 'error');
    } finally {
      updateAggregateUploadProgress();
      renderAttachmentPreviews();
    }
  }

  function normalizePastedFile(rawFile, fallbackIdx = 0) {
    if (!rawFile) return null;
    const rawName = String(rawFile.name || '').trim();
    if (rawName && rawName !== 'blob') return rawFile;
    const mime = String(rawFile.type || '').toLowerCase();
    const ext = mime.includes('png')
      ? 'png'
      : mime.includes('jpeg') || mime.includes('jpg')
        ? 'jpg'
        : mime.includes('webp')
          ? 'webp'
          : mime.includes('gif')
            ? 'gif'
            : mime.includes('pdf')
              ? 'pdf'
              : mime.includes('zip')
                ? 'zip'
                : 'bin';
    const generatedName = `${mime.startsWith('image/') ? 'screenshot' : 'clipboard'}-${Date.now()}${fallbackIdx ? `-${fallbackIdx}` : ''}.${ext}`;
    try {
      if (typeof File === 'function') {
        return new File([rawFile], generatedName, {
          type: rawFile.type || 'application/octet-stream',
          lastModified: rawFile.lastModified || Date.now()
        });
      }
    } catch {}
    rawFile.ocongFallbackName = generatedName;
    return rawFile;
  }

  function extractClipboardFiles(clipboardData) {
    if (!clipboardData) return { files: [], hasRestrictedFileFlavor: false };
    const collected = [];
    const seen = new Set();
    const pushUnique = (f) => {
      if (!f) return;
      const name = f.name || f.ocongFallbackName || '';
      const key = `${name}|${Number(f.size) || 0}|${String(f.type || '')}`;
      if (seen.has(key)) return;
      seen.add(key);
      collected.push(f);
    };

    const items = clipboardData.items ? Array.from(clipboardData.items) : [];
    let fileItemCount = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it && it.kind === 'file' && typeof it.getAsFile === 'function') {
        fileItemCount += 1;
        const f = normalizePastedFile(it.getAsFile(), i);
        if (f) pushUnique(f);
      }
    }

    const dtFiles = clipboardData.files ? Array.from(clipboardData.files) : [];
    for (let i = 0; i < dtFiles.length; i++) {
      const f = normalizePastedFile(dtFiles[i], i);
      if (f) pushUnique(f);
    }

    const types = clipboardData.types ? Array.from(clipboardData.types) : [];
    const hasRestrictedFileFlavor =
      collected.length === 0 && (fileItemCount > 0 || types.includes('Files'));

    return { files: collected, hasRestrictedFileFlavor };
  }

  function insertTextAtCursor(textarea, text) {
    if (!textarea || typeof text !== 'string') return;
    const start = Number.isFinite(textarea.selectionStart) ? textarea.selectionStart : textarea.value.length;
    const end = Number.isFinite(textarea.selectionEnd) ? textarea.selectionEnd : start;
    const before = textarea.value.slice(0, start);
    const after = textarea.value.slice(end);
    textarea.value = `${before}${text}${after}`;
    const nextPos = start + text.length;
    try {
      textarea.setSelectionRange(nextPos, nextPos);
    } catch {}
    autoResizeTextarea();
  }

  async function handleChatPaste(e) {
    const cd = e?.clipboardData;
    if (!cd) return;
    const { files, hasRestrictedFileFlavor } = extractClipboardFiles(cd);
    const textPlain = typeof cd.getData === 'function' ? cd.getData('text/plain') : '';

    if (files.length > 0) {
      e.preventDefault();
      if (textPlain) {
        insertTextAtCursor(el.chatInput, textPlain);
      }
      await processUploadedFiles(files);
      return;
    }

    if (hasRestrictedFileFlavor && !textPlain) {
      e.preventDefault();
      showToast('Browser membatasi akses langsung file dari clipboard. Gunakan drag & drop atau tombol + Upload.', 'info');
      return;
    }

    setTimeout(() => autoResizeTextarea(), 0);
  }

  async function processUploadedFiles(fileList) {
    const rawFiles = Array.from(fileList || []);
    if (rawFiles.length === 0) return;

    const maxDocOrCodeBytes = CONFIG.MAX_FILE_SIZE_BYTES || 20 * 1024 * 1024;
    const maxMediaBytes = CONFIG.MAX_MEDIA_SIZE_BYTES || 15 * 1024 * 1024;
    const legacyBinaryExts = new Set(['doc', 'xls', 'ppt']);

    const queuedEntries = [];
    for (let i = 0; i < rawFiles.length; i++) {
      const rawFile = rawFiles[i];
      const fileName = String(rawFile.name || rawFile.ocongFallbackName || `file-${Date.now()}-${i}`).trim();
      const file = rawFile.name ? rawFile : Object.assign(rawFile, { name: fileName });
      const mediaFlag = isMediaFile(file);
      const ext = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';

      if (legacyBinaryExts.has(ext)) {
        showToast(`${fileName}: format biner lama (.${ext}) belum didukung, simpan ulang sebagai .docx/.xlsx/.pptx atau .pdf.`, 'error');
        continue;
      }

      if (mediaFlag) {
        if (file.size > maxMediaBytes) {
          showToast(`${fileName}: ukuran foto/video melebihi 15 MB.`, 'error');
          continue;
        }
      } else {
        if (file.size > maxDocOrCodeBytes) {
          showToast(`${fileName}: ukuran melebihi ${Math.round(maxDocOrCodeBytes / (1024 * 1024))} MB.`, 'error');
          continue;
        }
        if (!CONFIG.SUPPORTED_EXTENSIONS.includes(ext)) {
          showToast(`${fileName}: ekstensi .${ext || '?'} tidak didukung.`, 'error');
          continue;
        }
      }

      let previewUrl = '';
      if (mediaFlag && typeof URL?.createObjectURL === 'function') {
        try {
          previewUrl = URL.createObjectURL(file);
        } catch {
          previewUrl = '';
        }
      }

      const mediaKind = mediaFlag
        ? (String(file.type || '').toLowerCase().startsWith('video/') || (CONFIG.SUPPORTED_VIDEO_EXTENSIONS || []).includes(ext)
            ? 'video'
            : 'image')
        : undefined;

      const entry = {
        localId: `att_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`,
        name: fileName,
        type: ext || (mediaFlag ? 'media' : 'txt'),
        mimeType: file.type || '',
        size: Number(file.size) || 0,
        isMedia: mediaFlag,
        mediaKind,
        isDocument: !mediaFlag && isDocumentExtension(ext),
        previewUrl,
        status: 'uploading',
        progress: 0,
        errorMessage: '',
        _rawFile: file,
        _xhr: null
      };
      state.attachments.push(entry);
      queuedEntries.push(entry);
    }

    if (queuedEntries.length === 0) return;

    updateAggregateUploadProgress();
    renderAttachmentPreviews();

    for (const entry of queuedEntries) {
      if (!state.attachments.includes(entry)) continue;
      await uploadSingleAttachment(entry);
    }
  }

  function renderAttachmentPreviews() {
    el.attachmentPreviews.innerHTML = '';
    el.attachmentPreviews.classList.toggle('hidden', state.attachments.length === 0);

    state.attachments.forEach((att, idx) => {
      const card = document.createElement('div');
      const statusCls = att.status === 'uploading' ? ' uploading' : (att.status === 'error' ? ' error' : '');
      card.className = `attachment-card${statusCls}`;
      if (att.localId) card.dataset.attId = att.localId;

      if (att.isMedia && att.previewUrl) {
        if (att.mediaKind === 'video' || (att.mimeType && att.mimeType.startsWith('video/'))) {
          const thumb = document.createElement('video');
          thumb.className = 'att-thumb';
          thumb.src = att.previewUrl;
          thumb.muted = true;
          thumb.playsInline = true;
          card.appendChild(thumb);
        } else {
          const thumb = document.createElement('img');
          thumb.className = 'att-thumb';
          thumb.src = att.previewUrl;
          thumb.alt = att.name || 'Foto';
          card.appendChild(thumb);
        }
      }

      const info = document.createElement('div');
      info.className = 'att-info';
      const name = document.createElement('span');
      name.className = 'att-name';
      name.textContent = att.name;

      const meta = document.createElement('span');
      meta.className = 'att-meta';
      const sizeStr = formatBytes(att.size || 0);
      meta.dataset.sizeLabel = sizeStr;

      if (att.status === 'uploading') {
        meta.textContent = `Mengupload ${att.progress || 0}% · ${sizeStr}`;
      } else if (att.status === 'error') {
        meta.className = 'att-error-text';
        meta.textContent = att.errorMessage || 'Upload gagal';
        meta.title = meta.textContent;
      } else if (att.isMedia) {
        const badge = document.createElement('span');
        badge.className = 'att-media-badge';
        badge.textContent = att.mediaKind === 'video' ? 'VIDEO' : 'FOTO';
        meta.appendChild(badge);
        meta.appendChild(document.createTextNode(`${(att.type || 'media').toUpperCase()} · ${sizeStr}`));
      } else if (att.isDocument) {
        const badge = document.createElement('span');
        badge.className = 'att-doc-badge';
        badge.textContent = `DOC ${(att.type || 'FILE').toUpperCase()}`;
        meta.appendChild(badge);
        const detailParts = [];
        if (att.docMeta?.pageCount) detailParts.push(`${att.docMeta.pageCount} hal`);
        else if (att.docMeta?.sheetCount) detailParts.push(`${att.docMeta.sheetCount} sheet`);
        else if (att.docMeta?.slideCount) detailParts.push(`${att.docMeta.slideCount} slide`);
        else if (att.docMeta?.rowCount) detailParts.push(`${att.docMeta.rowCount} baris`);
        detailParts.push(sizeStr);
        if (att.truncated) detailParts.push('sebagian');
        meta.appendChild(document.createTextNode(detailParts.join(' · ')));
      } else {
        meta.textContent = att.fileCount
          ? `${(att.type || 'zip').toUpperCase()} · ${att.fileCount} file · ${sizeStr}`
          : `${(att.type || 'code').toUpperCase()} · ${sizeStr}`;
      }

      info.appendChild(name);
      info.appendChild(meta);

      if (att.status === 'uploading') {
        const bar = document.createElement('div');
        bar.className = 'att-progress';
        const fill = document.createElement('div');
        fill.className = 'att-progress-fill';
        fill.style.width = `${att.progress || 0}%`;
        bar.appendChild(fill);
        info.appendChild(bar);
      }

      card.appendChild(info);

      if (att.status === 'error' && att._rawFile) {
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'att-retry-btn';
        retryBtn.textContent = 'Ulangi';
        retryBtn.addEventListener('click', () => uploadSingleAttachment(att));
        card.appendChild(retryBtn);
      }

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'att-remove';
      rm.setAttribute('aria-label', att.status === 'uploading' ? 'Batalkan upload' : 'Hapus lampiran');
      rm.innerHTML = '&times;';
      rm.addEventListener('click', () => {
        if (att._xhr) {
          try { att._xhr.abort(); } catch {}
        }
        const [removed] = state.attachments.splice(idx, 1);
        const removedUrl = removed?.previewUrl;
        if (removedUrl && removedUrl.startsWith('blob:')) {
          const stillReferenced = (state.messages || []).some((m) =>
            (m?.attachments_meta || []).some((a) => a?.previewUrl === removedUrl)
          ) || (state.lastFailedRequest?.attachmentsCopy || []).some((a) => a?.previewUrl === removedUrl);
          if (!stillReferenced) revokeBlobUrl(removedUrl);
        }
        updateAggregateUploadProgress();
        renderAttachmentPreviews();
      });

      card.appendChild(rm);
      el.attachmentPreviews.appendChild(card);
    });
  }

  // -------------------------------------------------------------------------
  // Camera Capture Modal (Photo & Video)
  // -------------------------------------------------------------------------

  function formatTimerMMSS(totalSeconds) {
    const mins = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
    const secs = String(totalSeconds % 60).padStart(2, '0');
    return `${mins}:${secs}`;
  }

  function stopCameraHardware() {
    if (cameraState.timerId) {
      clearInterval(cameraState.timerId);
      cameraState.timerId = null;
    }
    if (cameraState.recorder && cameraState.recorder.state !== 'inactive') {
      cameraState.discardOnStop = true;
      try {
        cameraState.recorder.stop();
      } catch {
        // Ignore stop errors
      }
    }
    cameraState.recorder = null;
    cameraState.chunks = [];
    if (cameraState.stream) {
      cameraState.stream.getTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
      cameraState.stream = null;
    }
    if (el.cameraPreviewVideo) {
      el.cameraPreviewVideo.srcObject = null;
    }
    if (cameraState.previewObjectUrl) {
      URL.revokeObjectURL(cameraState.previewObjectUrl);
      cameraState.previewObjectUrl = '';
    }
    if (el.cameraRecordedVideo) {
      el.cameraRecordedVideo.removeAttribute('src');
    }
    cameraState.capturedFile = null;
    el.cameraRecBadge?.classList.add('hidden');
  }

  function updateCameraControlsUI(stage) {
    // stage: 'live' | 'recording' | 'captured' | 'error'
    const isPhoto = cameraState.mode === 'photo';
    el.cameraErrorBox.classList.toggle('hidden', stage !== 'error');
    el.cameraPreviewVideo.classList.toggle('hidden', stage !== 'live' && stage !== 'recording');
    el.cameraCapturedImg.classList.toggle('hidden', !(stage === 'captured' && isPhoto));
    el.cameraRecordedVideo.classList.toggle('hidden', !(stage === 'captured' && !isPhoto));
    el.cameraRecBadge.classList.toggle('hidden', stage !== 'recording');

    el.cameraSwitchBtn.classList.toggle('hidden', stage === 'captured' || stage === 'recording' || stage === 'error');
    el.cameraShutterBtn.classList.toggle('hidden', !(stage === 'live' && isPhoto));
    el.cameraRecStartBtn.classList.toggle('hidden', !(stage === 'live' && !isPhoto));
    el.cameraRecStopBtn.classList.toggle('hidden', stage !== 'recording');
    el.cameraRetakeBtn.classList.toggle('hidden', stage !== 'captured');
    el.cameraUseBtn.classList.toggle('hidden', stage !== 'captured');
  }

  async function startCameraPreview() {
    stopCameraHardware();
    el.cameraErrorBox.classList.add('hidden');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      el.cameraErrorText.textContent = 'Browser/perangkat ini belum mendukung preview kamera langsung. Klik tombol di bawah untuk membuka kamera perangkat.';
      updateCameraControlsUI('error');
      return;
    }

    const wantAudio = cameraState.mode === 'video';
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: cameraState.facingMode },
        audio: wantAudio
      });
    } catch {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false
        });
      } catch (err) {
        const msg = err && err.name === 'NotAllowedError'
          ? 'Izin kamera ditolak oleh browser. Izinkan akses kamera atau pakai kamera perangkat di bawah.'
          : 'Kamera tidak ditemukan atau lagi dipakai aplikasi lain. Pakai tombol kamera perangkat di bawah.';
        el.cameraErrorText.textContent = msg;
        updateCameraControlsUI('error');
        return;
      }
    }

    cameraState.stream = stream;
    el.cameraPreviewVideo.srcObject = stream;
    try {
      await el.cameraPreviewVideo.play();
    } catch {
      // Autoplay fallback handled by playsinline/muted
    }
    updateCameraControlsUI('live');
  }

  async function openCameraModal(initialMode = 'photo') {
    const mode = initialMode === 'video' ? 'video' : 'photo';
    if (window.OcongHybrid?.isNative?.() && window.OcongHybrid?.hasCapability?.('camera')) {
      try {
        const captured = await window.OcongHybrid.camera.capture(mode);
        if (captured) {
          await processUploadedFiles([captured]);
        }
        return;
      } catch (err) {
        if (err?.code === 'PERMISSION_DENIED') {
          showToast(err.message || 'Izin kamera ditolak.', 'error');
          return;
        }
        // Fall through to web camera overlay if native capture is unavailable
      }
    }
    cameraState.mode = mode;
    document.querySelectorAll('.camera-tab').forEach((btn) => {
      const active = btn.dataset.camMode === cameraState.mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    openModal('camera-modal');
    startCameraPreview();
  }

  function closeCameraModal() {
    closeModal('camera-modal');
  }

  function captureCameraPhoto() {
    if (!cameraState.stream || !el.cameraPreviewVideo.videoWidth) {
      showToast('Kamera belum siap, tunggu sebentar!', 'error');
      return;
    }
    const width = el.cameraPreviewVideo.videoWidth;
    const height = el.cameraPreviewVideo.videoHeight;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(el.cameraPreviewVideo, 0, 0, width, height);

    canvas.toBlob((blob) => {
      if (!blob) {
        showToast('Gagal mengambil foto dari kamera.', 'error');
        return;
      }
      const file = new File([blob], `ocong-photo-${Date.now()}.jpg`, { type: 'image/jpeg' });
      const objUrl = URL.createObjectURL(blob);
      if (cameraState.previewObjectUrl) URL.revokeObjectURL(cameraState.previewObjectUrl);
      cameraState.previewObjectUrl = objUrl;
      cameraState.capturedFile = file;
      el.cameraCapturedImg.src = objUrl;
      updateCameraControlsUI('captured');
    }, 'image/jpeg', 0.9);
  }

  function pickSupportedRecorderMime() {
    if (typeof MediaRecorder === 'undefined') return '';
    const candidates = [
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4'
    ];
    for (const mime of candidates) {
      if (typeof MediaRecorder.isTypeSupported !== 'function' || MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    }
    return '';
  }

  function startVideoRecording() {
    if (!cameraState.stream) return;
    if (typeof MediaRecorder === 'undefined') {
      showToast('Browser ini belum mendukung rekaman video MediaRecorder. Pakai kamera perangkat.', 'error');
      el.nativeCameraInput.click();
      return;
    }

    const mimeType = pickSupportedRecorderMime();
    let recorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(cameraState.stream, { mimeType })
        : new MediaRecorder(cameraState.stream);
    } catch {
      try {
        recorder = new MediaRecorder(cameraState.stream);
      } catch {
        showToast('Gagal memulai perekaman video.', 'error');
        return;
      }
    }

    cameraState.chunks = [];
    cameraState.recSeconds = 0;
    cameraState.discardOnStop = false;
    cameraState.recorder = recorder;
    let totalRecordedBytes = 0;

    el.cameraRecTimer.textContent = '00:00';
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        cameraState.chunks.push(e.data);
        totalRecordedBytes += e.data.size;
        if (totalRecordedBytes >= 13 * 1024 * 1024) {
          stopVideoRecording();
          showToast('Rekaman dihentikan otomatis agar muat batas 15 MB.', 'info');
        }
      }
    };

    recorder.onstop = () => {
      if (cameraState.timerId) {
        clearInterval(cameraState.timerId);
        cameraState.timerId = null;
      }
      if (cameraState.discardOnStop || cameraState.chunks.length === 0) {
        cameraState.discardOnStop = false;
        return;
      }
      const rawMime = recorder.mimeType || mimeType || 'video/webm';
      const cleanMime = rawMime.split(';')[0].trim().toLowerCase();
      const ext = cleanMime.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(cameraState.chunks, { type: cleanMime });
      const file = new File([blob], `ocong-video-${Date.now()}.${ext}`, { type: cleanMime });
      const objUrl = URL.createObjectURL(blob);
      if (cameraState.previewObjectUrl) URL.revokeObjectURL(cameraState.previewObjectUrl);
      cameraState.previewObjectUrl = objUrl;
      cameraState.capturedFile = file;
      el.cameraRecordedVideo.src = objUrl;
      updateCameraControlsUI('captured');
    };

    recorder.start(500);
    updateCameraControlsUI('recording');

    cameraState.timerId = setInterval(() => {
      cameraState.recSeconds += 1;
      el.cameraRecTimer.textContent = formatTimerMMSS(cameraState.recSeconds);
      if (cameraState.recSeconds >= 45) {
        stopVideoRecording();
        showToast('Durasi rekaman maksimal 45 detik tercapai.', 'info');
      }
    }, 1000);
  }

  function stopVideoRecording() {
    if (cameraState.timerId) {
      clearInterval(cameraState.timerId);
      cameraState.timerId = null;
    }
    if (cameraState.recorder && cameraState.recorder.state !== 'inactive') {
      cameraState.discardOnStop = false;
      try {
        cameraState.recorder.stop();
      } catch {
        // Ignore stop errors
      }
    }
  }

  async function useCapturedCameraMedia() {
    const file = cameraState.capturedFile;
    if (!file) return;
    closeCameraModal();
    await processUploadedFiles([file]);
  }

  // -------------------------------------------------------------------------
  // Memory System
  // -------------------------------------------------------------------------

  async function loadMemories() {
    try {
      const data = await apiFetch('/api/memory');
      state.memories = data.memories || [];
      renderMemoryList();
    } catch {
      state.memories = [];
    }
  }

  function renderMemoryList() {
    el.memoryList.innerHTML = '';
    if (state.memories.length === 0) {
      const li = document.createElement('li');
      li.className = 'history-empty';
      li.textContent = 'Belum ada memory tersimpan.';
      el.memoryList.appendChild(li);
      return;
    }

    state.memories.forEach((mem) => {
      const li = document.createElement('li');
      li.className = 'memory-item';

      const left = document.createElement('div');
      const cat = document.createElement('span');
      cat.className = 'memory-item-cat';
      cat.textContent = mem.category || 'preference';
      const text = document.createElement('span');
      text.className = 'memory-item-text';
      text.textContent = mem.content;
      left.appendChild(cat);
      left.appendChild(text);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn-danger small';
      del.textContent = 'Hapus';
      del.addEventListener('click', async () => {
        await apiFetch(`/api/memory/${encodeURIComponent(mem.id)}`, { method: 'DELETE' });
        await loadMemories();
      });

      li.appendChild(left);
      li.appendChild(del);
      el.memoryList.appendChild(li);
    });
  }

  // -------------------------------------------------------------------------
  // Sidebar Feature Modals (Gambar, Terjadwal, Pustaka, Plugin, Jelajahi, Offer)
  // -------------------------------------------------------------------------

  async function openFeatureView(feature) {
    if (feature === 'workspace') {
      enterWorkspaceView(state.activeWorkspaceProjectId);
      return;
    }
    if (feature === 'offer') {
      closeMobileSidebar();
      openPremiumModal();
      return;
    }
    if (feature === 'mcp') feature = 'jelajahi';
    if (!['gambar', 'terjadwal', 'pustaka', 'plugin', 'jelajahi'].includes(feature)) {
      return;
    }
    closeMobileSidebar();
    if (feature === 'plugin' && window.OcongPlugins?.openPluginsView) {
      window.OcongPlugins.openPluginsView('marketplace');
      return;
    }
    if (feature === 'jelajahi' && window.OcongPlugins?.openMcpView) {
      window.OcongPlugins.openMcpView();
      return;
    }
    el.featureModalBody.innerHTML = '';

    if (feature === 'gambar') {
      el.featureModalTitle.textContent = 'Foto, Video & Lampiran Kode';
      el.featureModalSubtitle.textContent = 'Foto, video, file kode, dan proyek ZIP yang pernah dikirim di sesi ini';
      const items = [];
      state.messages.forEach((m) => {
        if (m.attachments_meta) {
          try {
            const arr = typeof m.attachments_meta === 'string' ? JSON.parse(m.attachments_meta) : m.attachments_meta;
            arr.forEach((a) => items.push(a));
          } catch {}
        }
      });
      if (items.length === 0) {
        el.featureModalBody.innerHTML = '<p class="modal-desc">Belum ada foto, video, atau file kode di percakapan aktif. Upload atau pakai kamera untuk memulai.</p>';
      } else {
        const grid = document.createElement('div');
        grid.className = 'feature-grid';
        items.forEach((item) => {
          const card = document.createElement('div');
          card.className = 'feature-card';
          const isImg = item.mediaKind === 'image' || (item.mimeType && item.mimeType.startsWith('image/'));
          const isVid = item.mediaKind === 'video' || (item.mimeType && item.mimeType.startsWith('video/'));
          if (item.previewUrl && isImg) {
            const img = document.createElement('img');
            img.className = 'user-att-media-img';
            img.src = item.previewUrl;
            img.alt = item.name || 'Foto';
            card.appendChild(img);
          } else if (item.previewUrl && isVid) {
            const vid = document.createElement('video');
            vid.className = 'user-att-media-video';
            vid.src = item.previewUrl;
            vid.controls = true;
            vid.playsInline = true;
            card.appendChild(vid);
          }
          const h4 = document.createElement('h4');
          h4.textContent = item.name || 'Lampiran';
          const p = document.createElement('p');
          p.textContent = `${(item.type || 'code').toUpperCase()} · ${formatBytes(item.size)}`;
          card.appendChild(h4);
          card.appendChild(p);
          grid.appendChild(card);
        });
        el.featureModalBody.appendChild(grid);
      }
    } else if (feature === 'terjadwal') {
      el.featureModalTitle.textContent = 'Audit Kode Terjadwal';
      el.featureModalSubtitle.textContent = 'Simpan preset audit rutin dan jalankan kapan saja ke kode lu';
      const data = await apiFetch('/api/schedules').catch(() => ({ schedules: [] }));
      state.schedules = data.schedules || [];

      const form = document.createElement('form');
      form.className = 'memory-add-form';
      form.innerHTML = `
        <select id="sch-tool">
          <option value="review">Review Code</option>
          <option value="debug">Debug Error</option>
          <option value="optimize">Optimize Code</option>
          <option value="analyze">Analyze Code</option>
        </select>
        <input id="sch-title" type="text" placeholder="${escapeHtml(getLocalizedPlaceholder('sch-title') || 'Judul audit (mis. Cek Security Endpoint)')}" required />
        <button type="submit" class="btn-primary small">Simpan</button>
      `;
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const title = form.querySelector('#sch-title').value.trim();
        const tool = form.querySelector('#sch-tool').value;
        if (!title) return;
        await apiFetch('/api/schedules', {
          method: 'POST',
          body: JSON.stringify({
            title,
            tool,
            prompt: `[${TOOL_LABELS[tool]}] Jalankan pemeriksaan rutin "${title}" pada kode yang gw tempel di bawah ini:`
          })
        });
        await openFeatureView('terjadwal');
      });
      el.featureModalBody.appendChild(form);
      enhanceCustomSelects(form);

      const list = document.createElement('div');
      list.className = 'feature-grid';
      if (state.schedules.length === 0) {
        const p = document.createElement('p');
        p.className = 'modal-desc';
        p.textContent = 'Belum ada jadwal audit tersimpan.';
        el.featureModalBody.appendChild(p);
      } else {
        state.schedules.forEach((sch) => {
          const card = document.createElement('div');
          card.className = 'feature-card';
          card.innerHTML = `<h4>${escapeHtml(sch.title)}</h4><p>Tool: ${escapeHtml(TOOL_LABELS[sch.tool] || sch.tool)}</p>`;
          const row = document.createElement('div');
          row.className = 'inline-form';
          const runBtn = document.createElement('button');
          runBtn.type = 'button';
          runBtn.className = 'btn-primary small';
          runBtn.textContent = 'Pakai Sekarang';
          runBtn.addEventListener('click', async () => {
            await apiFetch(`/api/schedules/${encodeURIComponent(sch.id)}`, { method: 'PATCH' });
            setActiveTool(sch.tool);
            el.chatInput.value = `${sch.prompt}\n\n\`\`\`\n// Tempel kode lu di sini\n\`\`\``;
            autoResizeTextarea();
            closeModal('feature-modal');
            el.chatInput.focus();
          });
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'btn-danger small';
          delBtn.textContent = 'Hapus';
          delBtn.addEventListener('click', async () => {
            await apiFetch(`/api/schedules/${encodeURIComponent(sch.id)}`, { method: 'DELETE' });
            await openFeatureView('terjadwal');
          });
          row.appendChild(runBtn);
          row.appendChild(delBtn);
          card.appendChild(row);
          list.appendChild(card);
        });
        el.featureModalBody.appendChild(list);
      }
    } else if (feature === 'pustaka') {
      el.featureModalTitle.textContent = 'Pustaka Perbaikan Kode';
      el.featureModalSubtitle.textContent = 'Semua hasil perbaikan kode di percakapan aktif';
      const fixes = state.messages
        .map((m, i) => (m.role === 'assistant' ? extractCodePairFromMessages(m, i) : null))
        .filter((p) => p && p.fixed);

      if (fixes.length === 0) {
        el.featureModalBody.innerHTML = '<p class="modal-desc">Belum ada kode perbaikan di percakapan ini. Kirim kode bermasalah dulu ke Ocong AI.</p>';
      } else {
        const grid = document.createElement('div');
        grid.className = 'feature-grid';
        fixes.forEach((pair, idx) => {
          const card = document.createElement('div');
          card.className = 'feature-card';
          card.innerHTML = `<h4>Perbaikan #${idx + 1} (${escapeHtml(pair.lang)})</h4><p>${pair.fixed.split('\n').length} baris kode</p>`;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn-secondary small';
          btn.textContent = 'Buka Diff Engine';
          btn.addEventListener('click', () => {
            closeModal('feature-modal');
            openCodeFixModal(pair);
          });
          card.appendChild(btn);
          grid.appendChild(card);
        });
        el.featureModalBody.appendChild(grid);
      }
    } else if (feature === 'plugin') {
      el.featureModalTitle.textContent = 'Alat & Analyzer Ocong AI';
      el.featureModalSubtitle.textContent = 'Pilih mode analisis khusus sebelum mengirim kode lu';
      const tools = [
        { id: 'analyze', title: 'Analyze Code', desc: 'Bedah arsitektur, alur data, dan edge case.' },
        { id: 'debug', title: 'Debug Error', desc: 'Lacak bug, syntax error, runtime & stack trace.' },
        { id: 'review', title: 'Review Code', desc: 'Code review ketat soal readability & security.' },
        { id: 'optimize', title: 'Optimize Code', desc: 'Bikin kode lebih ngebut dan hemat memori.' },
        { id: 'explain', title: 'Explain Error', desc: 'Jelasin maksud pesan error pakai bahasa manusia.' }
      ];
      const grid = document.createElement('div');
      grid.className = 'feature-grid';
      tools.forEach((t) => {
        const card = document.createElement('div');
        card.className = 'feature-card';
        card.innerHTML = `<h4>${t.title}</h4><p>${t.desc}</p>`;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-primary small';
        btn.textContent = 'Aktifkan Mode';
        btn.addEventListener('click', () => {
          setActiveTool(t.id);
          closeModal('feature-modal');
          el.chatInput.focus();
        });
        card.appendChild(btn);
        grid.appendChild(card);
      });
      el.featureModalBody.appendChild(grid);
    } else if (feature === 'jelajahi') {
      el.featureModalTitle.textContent = 'MCP & Template Debugging';
      el.featureModalSubtitle.textContent = 'Ingat: Ocong AI bukan generator dari nol—kirim kode asli lu!';
      const templates = [
        {
          title: 'Perbaiki Bug Async / Promise',
          tool: 'debug',
          text: 'Benerin kode JS gw yang error unhandled promise rejection ini dong:\n\n```js\n// Tempel kode async lu di sini\n```'
        },
        {
          title: 'Audit Keamanan & SQL Injection',
          tool: 'review',
          text: 'Review keamanan kode backend gw ini, ada celah SQLi/XSS nggak:\n\n```js\n// Tempel kode endpoint lu di sini\n```'
        },
        {
          title: 'Optimasi Query / Loop Lambat',
          tool: 'optimize',
          text: 'Kode gw lemot banget pas datanya gede, optimasiin dong:\n\n```js\n// Tempel fungsi/query lu di sini\n```'
        },
        {
          title: 'Analisis Error Log / Stack Trace',
          tool: 'explain',
          text: 'Error ini maksudnya apaan sih? Ini kode sama log-nya:\n\n```text\n// Tempel stack trace lu di sini\n```'
        }
      ];
      const grid = document.createElement('div');
      grid.className = 'feature-grid';
      templates.forEach((tpl) => {
        const card = document.createElement('div');
        card.className = 'feature-card';
        card.innerHTML = `<h4>${tpl.title}</h4><p>Mode: ${TOOL_LABELS[tpl.tool]}</p>`;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-secondary small';
        btn.textContent = 'Gunakan Template';
        btn.addEventListener('click', () => {
          setActiveTool(tpl.tool);
          el.chatInput.value = tpl.text;
          autoResizeTextarea();
          closeModal('feature-modal');
          el.chatInput.focus();
        });
        card.appendChild(btn);
        grid.appendChild(card);
      });
      el.featureModalBody.appendChild(grid);
    } else {
      return;
    }

    if (!el.featureModalBody.hasChildNodes()) return;
    openModal('feature-modal');
  }

  // -------------------------------------------------------------------------
  // Pure-JS QR Code SVG Generator (ISO/IEC 18004 Model 2, Byte Mode, ECC M)
  // -------------------------------------------------------------------------

  const QR_GF_EXP = new Uint8Array(512);
  const QR_GF_LOG = new Uint8Array(256);
  (() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      QR_GF_EXP[i] = x;
      QR_GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) QR_GF_EXP[i] = QR_GF_EXP[i - 255];
  })();

  function qrGfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return QR_GF_EXP[QR_GF_LOG[a] + QR_GF_LOG[b]];
  }

  function qrRsComputeEc(dataBytes, ecLen) {
    let gen = [1];
    for (let i = 0; i < ecLen; i++) {
      const next = new Array(gen.length + 1).fill(0);
      const factor = QR_GF_EXP[i];
      for (let j = 0; j < gen.length; j++) {
        next[j] ^= gen[j];
        next[j + 1] ^= qrGfMul(gen[j], factor);
      }
      gen = next;
    }
    const work = new Uint8Array(dataBytes.length + ecLen);
    work.set(dataBytes, 0);
    for (let i = 0; i < dataBytes.length; i++) {
      const lead = work[i];
      if (lead !== 0) {
        for (let j = 1; j < gen.length; j++) {
          work[i + j] ^= qrGfMul(gen[j], lead);
        }
      }
    }
    return work.slice(dataBytes.length);
  }

  // Version Specs for ECC Level M (Versions 1..14): [totalDataBytes, [[count, dataPerBlock, ecPerBlock], ...]]
  const QR_VERSIONS_M = [
    null,
    [16, [[1, 16, 10]]],
    [28, [[1, 28, 16]]],
    [44, [[1, 44, 26]]],
    [64, [[2, 32, 18]]],
    [86, [[2, 43, 24]]],
    [108, [[4, 27, 16]]],
    [124, [[4, 31, 18]]],
    [154, [[2, 38, 22], [2, 39, 22]]],
    [182, [[3, 36, 22], [2, 37, 22]]],
    [216, [[4, 43, 26], [1, 44, 26]]],
    [254, [[1, 50, 30], [4, 51, 30]]],
    [290, [[6, 36, 22], [2, 37, 22]]],
    [334, [[8, 37, 22], [1, 38, 22]]],
    [365, [[4, 40, 24], [5, 41, 24]]],
    [415, [[5, 41, 24], [5, 42, 24]]],
    [453, [[7, 45, 28], [3, 46, 28]]],
    [507, [[10, 46, 28], [1, 47, 28]]],
    [563, [[9, 43, 26], [4, 44, 26]]]
  ];

  const QR_ALIGN_POS = [
    null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
    [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66],
    [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82]
  ];

  function qrBchBits(val, poly, shift, mask) {
    let d = val << shift;
    const msbPoly = Math.floor(Math.log2(poly));
    while (d > 0 && Math.floor(Math.log2(d)) >= msbPoly) {
      d ^= poly << (Math.floor(Math.log2(d)) - msbPoly);
    }
    return ((val << shift) | d) ^ mask;
  }

  function encodeQrMatrix(text) {
    const rawBytes = new TextEncoder().encode(String(text || ''));
    let version = 0;
    for (let v = 1; v < QR_VERSIONS_M.length; v++) {
      const headerBits = v >= 10 ? 20 : 12;
      const capBytes = QR_VERSIONS_M[v][0];
      if (Math.ceil((headerBits + rawBytes.length * 8) / 8) <= capBytes) {
        version = v;
        break;
      }
    }
    if (!version) throw new Error('Payload QR terlalu panjang.');

    const [totalDataBytes, blockGroups] = QR_VERSIONS_M[version];
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };

    pushBits(0b0100, 4);
    pushBits(rawBytes.length, version >= 10 ? 16 : 8);
    for (const b of rawBytes) pushBits(b, 8);
    const maxDataBits = totalDataBytes * 8;
    for (let i = 0; i < 4 && bits.length < maxDataBits; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);
    const padBytes = [0xec, 0x11];
    let padIdx = 0;
    while (bits.length < maxDataBits) {
      pushBits(padBytes[padIdx % 2], 8);
      padIdx++;
    }

    const dataBytes = new Uint8Array(totalDataBytes);
    for (let i = 0; i < totalDataBytes; i++) {
      let byte = 0;
      for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i * 8 + b];
      dataBytes[i] = byte;
    }

    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (const [count, dataLen, ecLen] of blockGroups) {
      for (let i = 0; i < count; i++) {
        const slice = dataBytes.slice(offset, offset + dataLen);
        offset += dataLen;
        dataBlocks.push(slice);
        ecBlocks.push(qrRsComputeEc(slice, ecLen));
      }
    }

    const interleaved = [];
    const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of dataBlocks) if (i < blk.length) interleaved.push(blk[i]);
    }
    const maxEcLen = Math.max(...ecBlocks.map((b) => b.length));
    for (let i = 0; i < maxEcLen; i++) {
      for (const blk of ecBlocks) if (i < blk.length) interleaved.push(blk[i]);
    }

    const size = version * 4 + 17;
    const grid = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
    const fixed = Array.from({ length: size }, () => new Uint8Array(size));

    const setModule = (r, c, val, isFixed = true) => {
      if (r < 0 || r >= size || c < 0 || c >= size) return;
      grid[r][c] = val ? 1 : 0;
      if (isFixed) fixed[r][c] = 1;
    };

    const drawFinder = (topR, leftC) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = topR + dr;
          const c = leftC + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setModule(r, c, inBox && (onBorder || inCore), true);
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    for (let i = 8; i < size - 8; i++) {
      if (!fixed[6][i]) setModule(6, i, i % 2 === 0, true);
      if (!fixed[i][6]) setModule(i, 6, i % 2 === 0, true);
    }

    const alignCoords = QR_ALIGN_POS[version];
    for (const rCenter of alignCoords) {
      for (const cCenter of alignCoords) {
        if (fixed[rCenter][cCenter]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const onEdge = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
            setModule(rCenter + dr, cCenter + dc, onEdge, true);
          }
        }
      }
    }

    setModule(size - 8, 8, 1, true);

    for (let i = 0; i < 9; i++) {
      if (i !== 6) {
        if (!fixed[8][i]) fixed[8][i] = 1;
        if (!fixed[i][8]) fixed[i][8] = 1;
      }
    }
    for (let i = 0; i < 8; i++) {
      if (!fixed[8][size - 1 - i]) fixed[8][size - 1 - i] = 1;
      if (!fixed[size - 1 - i][8]) fixed[size - 1 - i][8] = 1;
    }

    if (version >= 7) {
      const verInfo = qrBchBits(version, 0x1f25, 12, 0);
      for (let i = 0; i < 18; i++) {
        const bit = (verInfo >> i) & 1;
        const r = Math.floor(i / 3);
        const c = size - 11 + (i % 3);
        setModule(r, c, bit, true);
        setModule(c, r, bit, true);
      }
    }

    const codeBits = [];
    for (const b of interleaved) {
      for (let k = 7; k >= 0; k--) codeBits.push((b >> k) & 1);
    }

    let bitIdx = 0;
    let upward = true;
    for (let col = size - 1; col >= 1; col -= 2) {
      if (col === 6) col--;
      for (let step = 0; step < size; step++) {
        const r = upward ? size - 1 - step : step;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (!fixed[r][c]) {
            grid[r][c] = bitIdx < codeBits.length ? codeBits[bitIdx++] : 0;
          }
        }
      }
      upward = !upward;
    }

    const maskFns = [
      (r, c) => (r + c) % 2 === 0,
      (r) => r % 2 === 0,
      (_r, c) => c % 3 === 0,
      (r, c) => (r + c) % 3 === 0,
      (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
      (r, c) => ((r * c) % 2 + (r * c) % 3) === 0,
      (r, c) => (((r * c) % 2 + (r * c) % 3) % 2) === 0,
      (r, c) => (((r + c) % 2 + (r * c) % 3) % 2) === 0
    ];

    const applyMaskAndFormat = (maskIdx) => {
      const out = grid.map((row) => Int8Array.from(row));
      const fn = maskFns[maskIdx];
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (!fixed[r][c] && fn(r, c)) {
            out[r][c] ^= 1;
          }
        }
      }
      // Format info for ECC M (00) + maskIdx (bit 14 = MSB at (8,0)/(size-1,8), bit 0 = LSB at (0,8)/(8,size-1))
      const fmt = qrBchBits((0b00 << 3) | maskIdx, 0x537, 10, 0x5412);
      for (let i = 0; i < 15; i++) {
        const bit = (fmt >> i) & 1;
        if (i < 6) out[i][8] = bit;
        else if (i === 6) out[7][8] = bit;
        else if (i === 7) out[8][8] = bit;
        else if (i === 8) out[8][7] = bit;
        else out[8][14 - i] = bit;

        if (i < 8) out[8][size - 1 - i] = bit;
        else out[size - 15 + i][8] = bit;
      }
      return out;
    };

    const penaltyScore = (mat) => {
      let score = 0;
      for (let r = 0; r < size; r++) {
        let runColor = mat[r][0];
        let runLen = 1;
        for (let c = 1; c < size; c++) {
          if (mat[r][c] === runColor) runLen++;
          else {
            if (runLen >= 5) score += 3 + (runLen - 5);
            runColor = mat[r][c];
            runLen = 1;
          }
        }
        if (runLen >= 5) score += 3 + (runLen - 5);
      }
      for (let c = 0; c < size; c++) {
        let runColor = mat[0][c];
        let runLen = 1;
        for (let r = 1; r < size; r++) {
          if (mat[r][c] === runColor) runLen++;
          else {
            if (runLen >= 5) score += 3 + (runLen - 5);
            runColor = mat[r][c];
            runLen = 1;
          }
        }
        if (runLen >= 5) score += 3 + (runLen - 5);
      }
      for (let r = 0; r < size - 1; r++) {
        for (let c = 0; c < size - 1; c++) {
          const sum = mat[r][c] + mat[r][c + 1] + mat[r + 1][c] + mat[r + 1][c + 1];
          if (sum === 0 || sum === 4) score += 3;
        }
      }
      return score;
    };

    let bestMat = applyMaskAndFormat(0);
    let bestScore = penaltyScore(bestMat);
    for (let m = 1; m < 8; m++) {
      const candidate = applyMaskAndFormat(m);
      const sc = penaltyScore(candidate);
      if (sc < bestScore) {
        bestScore = sc;
        bestMat = candidate;
      }
    }
    return bestMat;
  }

  function renderQrSvg(container, payload) {
    if (!container) return;
    container.innerHTML = '';
    try {
      const matrix = encodeQrMatrix(payload);
      const size = matrix.length;
      const margin = 2;
      const total = size + margin * 2;
      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', `0 0 ${total} ${total}`);
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', 'QR Code Pembayaran QRIS');

      const bg = document.createElementNS(svgNS, 'rect');
      bg.setAttribute('x', '0');
      bg.setAttribute('y', '0');
      bg.setAttribute('width', String(total));
      bg.setAttribute('height', String(total));
      bg.setAttribute('fill', '#ffffff');
      svg.appendChild(bg);

      let pathData = '';
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (matrix[r][c] === 1) {
            pathData += `M${c + margin},${r + margin}h1v1h-1z`;
          }
        }
      }
      const path = document.createElementNS(svgNS, 'path');
      path.setAttribute('d', pathData);
      path.setAttribute('fill', '#111827');
      svg.appendChild(path);
      container.appendChild(svg);
    } catch {
      const fallback = document.createElement('p');
      fallback.className = 'modal-desc';
      fallback.textContent = 'Gagal merender QR Code. Pakai tombol Salin Kode QRIS.';
      container.appendChild(fallback);
    }
  }

  // -------------------------------------------------------------------------
  // Premium Direct DANA Scan QR Billing Flow
  // -------------------------------------------------------------------------

  function stopQrCountdown() {
    if (billingState.timerId) {
      clearInterval(billingState.timerId);
      billingState.timerId = null;
    }
    if (billingState.pollTimerId) {
      clearInterval(billingState.pollTimerId);
      billingState.pollTimerId = null;
    }
  }

  function formatIdr(amount) {
    return `Rp ${Number(amount || 49000).toLocaleString('id-ID')}`;
  }

  function activateProUI(userObj, message) {
    stopQrCountdown();
    if (userObj) {
      persistUser(userObj);
      updateUserUI();
    }
    if (el.qrErrorBox) el.qrErrorBox.classList.add('hidden');
    if (el.qrGatewayNotice) el.qrGatewayNotice.classList.add('hidden');
    if (el.qrProofForm) el.qrProofForm.classList.add('hidden');
    el.premiumQrSection.classList.add('hidden');
    el.premiumActiveSection.classList.remove('hidden');
    if (message) showToast(message, 'success');
  }

  function updateGatewayNotice(gatewayConfigured, provider) {
    billingState.gatewayConfigured = Boolean(gatewayConfigured);
    billingState.provider = provider || 'none';
    if (!el.qrGatewayNotice) return;
    if (!gatewayConfigured || provider === 'none') {
      el.qrGatewayNotice.textContent = '';
      el.qrGatewayNotice.classList.add('hidden');
    } else if (provider === 'dana_qris') {
      el.qrGatewayNotice.textContent =
        'Scan QR langsung pakai aplikasi DANA & transfer persis sampai 3 digit terakhir kode unik. Premium aktif otomatis setelah dana masuk terverifikasi.';
      el.qrGatewayNotice.classList.remove('hidden');
    } else if (provider === 'dana_api') {
      el.qrGatewayNotice.textContent =
        'Terhubung langsung ke DANA Open API. Status Premium aktif otomatis beberapa detik setelah pembayaran berhasil.';
      el.qrGatewayNotice.classList.remove('hidden');
    } else {
      el.qrGatewayNotice.textContent = '';
      el.qrGatewayNotice.classList.add('hidden');
    }
  }

  function startQrStatusPolling(invoiceCode) {
    if (billingState.pollTimerId) {
      clearInterval(billingState.pollTimerId);
      billingState.pollTimerId = null;
    }
    if (!invoiceCode) return;
    billingState.pollTimerId = setInterval(async () => {
      const modal = $('premium-modal');
      if (!modal || modal.classList.contains('hidden')) {
        stopQrCountdown();
        return;
      }
      try {
        const data = await apiFetch(`/api/billing/status?invoice=${encodeURIComponent(invoiceCode)}`);
        if (data?.payment?.status === 'paid' && String(data?.user?.plan || '').toLowerCase() === 'pro') {
          activateProUI(data.user, 'Pembayaran DANA terverifikasi! Akun lu sekarang Ocong AI Premium.');
        } else if (data?.payment?.status === 'expired') {
          stopQrCountdown();
          if (el.qrStatusPill) {
            el.qrStatusPill.textContent = 'Kedaluwarsa';
            el.qrStatusPill.className = 'qr-status-pill expired';
          }
          if (el.qrProofForm) el.qrProofForm.classList.add('hidden');
        }
      } catch {
        // Ignore transient polling errors
      }
    }, 5000);
  }

  function startQrCountdown(expiresAtIso) {
    if (billingState.timerId) {
      clearInterval(billingState.timerId);
      billingState.timerId = null;
    }
    const parseIso = (iso) => {
      if (!iso) return Date.now() + 15 * 60 * 1000;
      const normalized = String(iso).includes('T') ? String(iso) : `${String(iso).replace(' ', 'T')}Z`;
      const ts = Date.parse(normalized);
      return Number.isFinite(ts) ? ts : Date.now() + 15 * 60 * 1000;
    };
    const targetMs = parseIso(expiresAtIso);

    const tick = () => {
      const diffSec = Math.max(0, Math.floor((targetMs - Date.now()) / 1000));
      if (el.qrCountdown) {
        el.qrCountdown.textContent = formatTimerMMSS(diffSec);
      }
      if (diffSec <= 0) {
        stopQrCountdown();
        if (el.qrStatusPill) {
          el.qrStatusPill.textContent = 'Kedaluwarsa';
          el.qrStatusPill.className = 'qr-status-pill expired';
        }
        if (el.qrProofForm) el.qrProofForm.classList.add('hidden');
      }
    };
    tick();
    billingState.timerId = setInterval(tick, 1000);
  }

  function renderProofStatus(payment) {
    if (!el.qrProofForm || !el.qrProofStatus) return;
    const isDanaQris = billingState.provider === 'dana_qris';
    const isPending = (payment?.status || 'pending') === 'pending';
    el.qrProofForm.classList.toggle('hidden', !(isDanaQris && isPending));
    if (payment?.proof_note) {
      el.qrProofStatus.textContent = `Info pengirim tercatat: "${payment.proof_note}" (menunggu dana masuk).`;
      el.qrProofStatus.classList.remove('hidden');
    } else {
      el.qrProofStatus.classList.add('hidden');
    }
  }

  function renderQrPaymentCard(payment) {
    billingState.payment = payment || null;
    if (!payment) return;
    if (el.qrMerchantLabel) {
      el.qrMerchantLabel.textContent = `${payment.merchant_name || 'OCONG AI PRO'} · DANA`;
    }
    if (el.qrAmountLabel) {
      el.qrAmountLabel.textContent = formatIdr(payment.amount_idr);
    }
    if (el.qrInvoiceCode) {
      el.qrInvoiceCode.textContent = payment.invoice_code || '-';
    }
    if (el.qrStatusPill) {
      const st = payment.status || 'pending';
      el.qrStatusPill.className = `qr-status-pill ${st}`;
      el.qrStatusPill.textContent = st === 'paid' ? 'Lunas' : (st === 'expired' ? 'Kedaluwarsa' : 'Menunggu Scan');
    }
    const payloadStr = String(payment.qr_payload || payment.invoice_code || '').trim();
    if (el.qrOpenDanaBtn) {
      const isHttpLink = /^https?:\/\//i.test(payloadStr);
      el.qrOpenDanaBtn.classList.toggle('hidden', !isHttpLink);
      el.qrOpenDanaBtn.href = isHttpLink ? payloadStr : '#';
    }
    renderProofStatus(payment);
    renderQrSvg(el.qrSvgContainer, payloadStr);
    startQrCountdown(payment.expires_at);
    if ((payment.status || 'pending') === 'pending') {
      startQrStatusPolling(payment.invoice_code);
    }
  }

  async function loadQrPayment(forceNew = false) {
    if (el.qrErrorBox) el.qrErrorBox.classList.add('hidden');
    if (el.qrProofForm) el.qrProofForm.classList.add('hidden');
    if (el.qrOpenDanaBtn) el.qrOpenDanaBtn.classList.add('hidden');
    if (el.qrSvgContainer) {
      el.qrSvgContainer.innerHTML = '<span style="color:#6b7280;font-size:12px;">Membuat QR DANA...</span>';
    }
    try {
      const data = await apiFetch('/api/billing/create-qr', {
        method: 'POST',
        body: JSON.stringify({ forceNew })
      });
      updateGatewayNotice(data.gateway_configured, data.gateway_provider);
      if (data.alreadyPro && data.user) {
        activateProUI(data.user);
        return;
      }
      if (data.payment) {
        renderQrPaymentCard(data.payment);
      }
    } catch (err) {
      stopQrCountdown();
      billingState.gatewayConfigured = false;
      billingState.provider = 'none';
      if (el.qrGatewayNotice) {
        el.qrGatewayNotice.textContent = '';
        el.qrGatewayNotice.classList.add('hidden');
      }
      const errMsg = err.message || 'Gagal membuat QR pembayaran DANA.';
      const isBlockedErr = /diblokir|spam/i.test(errMsg);
      const isCooldownErr = /1x dalam 24 jam|cooldown|tunggu sekitar/i.test(errMsg);
      if (el.qrSvgContainer) {
        el.qrSvgContainer.innerHTML = `<span style="color:#ef4444;font-size:12px;text-align:center;">${
          isBlockedErr ? 'Diblokir Admin' : (isCooldownErr ? 'Batas 1x / 24 Jam' : 'QR DANA belum siap')
        }</span>`;
      }
      if (el.qrErrorBox) {
        el.qrErrorBox.textContent = errMsg;
        el.qrErrorBox.classList.remove('hidden');
      }
    }
  }

  async function openPremiumModal() {
    closeMobileSidebar();
    const isPro = String(state.user?.plan || 'free').toLowerCase() === 'pro';
    el.premiumQrSection.classList.toggle('hidden', isPro);
    el.premiumActiveSection.classList.toggle('hidden', !isPro);
    openModal('premium-modal');
    if (!isPro) {
      await loadQrPayment(false);
    }
  }

  async function submitQrProof(e) {
    e.preventDefault();
    const payment = billingState.payment;
    if (!payment || !payment.invoice_code) return;
    const proofNote = (el.qrProofInput?.value || '').trim();
    if (proofNote.length < 3) {
      showToast('Isi nama akun DANA pengirim minimal 3 karakter.', 'error');
      return;
    }
    if (el.qrErrorBox) el.qrErrorBox.classList.add('hidden');
    if (el.qrProofBtn) el.qrProofBtn.disabled = true;
    try {
      const data = await apiFetch('/api/billing/submit-proof', {
        method: 'POST',
        body: JSON.stringify({
          invoiceCode: payment.invoice_code,
          paymentId: payment.id,
          proofNote
        })
      });
      if (data?.payment) {
        billingState.payment = { ...payment, ...data.payment };
        renderProofStatus(billingState.payment);
      }
      if (el.qrProofInput) el.qrProofInput.value = '';
      showToast(data?.message || 'Info transfer DANA dicatat.', 'success');
    } catch (err) {
      if (el.qrErrorBox) {
        el.qrErrorBox.textContent = err.message || 'Gagal mengirim info transfer.';
        el.qrErrorBox.classList.remove('hidden');
      }
    } finally {
      if (el.qrProofBtn) el.qrProofBtn.disabled = false;
    }
  }

  async function confirmQrPayment() {
    const payment = billingState.payment;
    if (!payment || !payment.invoice_code) {
      await loadQrPayment(true);
      return;
    }
    if (el.qrErrorBox) el.qrErrorBox.classList.add('hidden');
    setBtnLoading(el.qrConfirmBtn, true);
    try {
      const data = await apiFetch('/api/billing/confirm', {
        method: 'POST',
        body: JSON.stringify({
          invoiceCode: payment.invoice_code,
          paymentId: payment.id
        })
      });
      if (data?.paid === true && String(data?.user?.plan || '').toLowerCase() === 'pro') {
        activateProUI(data.user, data.message || 'Akun lu sekarang Premium Pro!');
      } else {
        if (el.qrErrorBox) {
          el.qrErrorBox.textContent = data?.error || 'Pembayaran DANA belum terverifikasi.';
          el.qrErrorBox.classList.remove('hidden');
        }
      }
    } catch (err) {
      if (el.qrErrorBox) {
        el.qrErrorBox.textContent = err.message || 'Dana transfer ke DANA belum terkonfirmasi masuk.';
        el.qrErrorBox.classList.remove('hidden');
      }
    } finally {
      setBtnLoading(el.qrConfirmBtn, false);
    }
  }

  function renderAdminPaymentsList(list) {
    if (!el.adminPaymentsList) return;
    el.adminPaymentsList.innerHTML = '';
    if (!list || list.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'modal-desc';
      empty.textContent = 'Belum ada transaksi QRIS DANA yang masuk di database.';
      el.adminPaymentsList.appendChild(empty);
      return;
    }
    list.forEach((p) => {
      const card = document.createElement('div');
      card.className = 'admin-payment-card';

      const main = document.createElement('div');
      main.className = 'admin-payment-main';

      const top = document.createElement('div');
      top.className = 'admin-payment-top';

      const inv = document.createElement('span');
      inv.className = 'admin-payment-inv';
      inv.textContent = p.invoice_code || p.id;

      const amt = document.createElement('span');
      amt.className = 'admin-payment-amt';
      amt.textContent = formatIdr(p.amount_idr);

      const pill = document.createElement('span');
      pill.className = `qr-status-pill ${p.status === 'paid' ? 'paid' : (p.status === 'pending' ? 'pending' : 'expired')}`;
      pill.textContent = p.status === 'paid' ? 'Lunas' : (p.status === 'pending' ? 'Pending' : (p.status === 'cancelled' ? 'Ditolak' : 'Kedaluwarsa'));

      top.append(inv, amt, pill);
      if (p.user_premium_blocked) {
        const blockedPill = document.createElement('span');
        blockedPill.className = 'plan-pill blocked';
        blockedPill.textContent = 'Diblokir';
        top.appendChild(blockedPill);
      }
      main.appendChild(top);

      const meta = document.createElement('div');
      meta.className = 'admin-payment-meta';
      const blockedSuffix =
        p.user_premium_blocked && p.user_premium_blocked_reason
          ? ` · Alasan blokir: ${p.user_premium_blocked_reason}`
          : '';
      meta.textContent = `${p.user_username || 'User'} (${p.user_email || '-'}) · Paket akun: ${String(p.user_plan || 'free').toUpperCase()}${blockedSuffix}`;
      main.appendChild(meta);

      if (p.proof_note) {
        const proof = document.createElement('div');
        proof.className = 'admin-payment-proof';
        proof.textContent = `Info pengirim DANA: "${p.proof_note}"`;
        main.appendChild(proof);
      }

      const actions = document.createElement('div');
      actions.className = 'admin-payment-actions';
      if (p.status !== 'paid') {
        const approveBtn = document.createElement('button');
        approveBtn.type = 'button';
        approveBtn.className = 'btn-primary small';
        approveBtn.textContent = 'ACC / Lunas';
        approveBtn.addEventListener('click', () => approveAdminPayment(p.invoice_code));
        actions.appendChild(approveBtn);

        if (p.status === 'pending') {
          const rejectBtn = document.createElement('button');
          rejectBtn.type = 'button';
          rejectBtn.className = 'btn-danger small';
          rejectBtn.textContent = 'Tolak';
          rejectBtn.addEventListener('click', () => rejectAdminPayment(p.invoice_code));
          actions.appendChild(rejectBtn);
        }
      }

      if (p.user_id && p.user_id !== state.user?.id) {
        const blockBtn = document.createElement('button');
        blockBtn.type = 'button';
        blockBtn.className = p.user_premium_blocked ? 'btn-secondary small' : 'btn-danger small';
        blockBtn.textContent = p.user_premium_blocked ? 'Buka Blokir' : 'Blokir User';
        blockBtn.addEventListener('click', () => {
          if (p.user_premium_blocked) {
            toggleAdminUserBlock(p.user_id, false, '');
          } else {
            openAdminBlockModal(p.user_id, p.user_email || `User #${p.user_id}`);
          }
        });
        actions.appendChild(blockBtn);
      }

      card.append(main, actions);
      el.adminPaymentsList.appendChild(card);
    });
  }

  function renderAdminUsersList(users) {
    if (!el.adminUsersList) return;
    el.adminUsersList.innerHTML = '';
    if (!users || users.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'modal-desc';
      empty.textContent = 'Tidak ada user yang cocok di database.';
      el.adminUsersList.appendChild(empty);
      return;
    }

    users.forEach((u) => {
      const card = document.createElement('div');
      card.className = 'admin-payment-card';

      const main = document.createElement('div');
      main.className = 'admin-payment-main';

      const top = document.createElement('div');
      top.className = 'admin-payment-top';

      const emailEl = document.createElement('span');
      emailEl.className = 'admin-payment-inv';
      emailEl.textContent = u.email || '-';

      const isPro = String(u.plan || 'free').toLowerCase() === 'pro';
      const isBlocked = Boolean(u.premium_blocked);
      const appealCount = Number(u.appeal_count || 0);
      const appealRejectedCount = Number(u.appeal_rejected_count || 0);
      const appealStatus = String(u.appeal_status || '').toLowerCase();
      const isPermanent = isBlocked && (appealStatus === 'permanent' || appealRejectedCount >= 3);
      const pill = document.createElement('span');
      pill.className = `plan-pill ${isPro ? 'pro' : 'free'}`;
      pill.textContent = isPro ? 'Premium Pro' : 'Gratis';

      top.append(emailEl, pill);
      if (isBlocked) {
        const blockedPill = document.createElement('span');
        blockedPill.className = 'plan-pill blocked';
        blockedPill.textContent = isPermanent ? 'Diblokir Permanen' : 'Diblokir';
        top.appendChild(blockedPill);
      }
      if (Number(u.pending_invoice_count || 0) > 0) {
        const invPill = document.createElement('span');
        invPill.className = 'plan-pill pending-inv';
        invPill.textContent = `${Number(u.pending_invoice_count)} Pending Invoice`;
        top.appendChild(invPill);
      }
      main.appendChild(top);

      const meta = document.createElement('div');
      meta.className = 'admin-payment-meta';
      const reasonSuffix = isBlocked && u.premium_blocked_reason ? ` · Alasan blokir: ${u.premium_blocked_reason}` : '';
      meta.textContent = `ID #${u.id} · Username: ${u.username || '-'} · Obrolan: ${Number(u.conversation_count || 0)} · Daftar: ${formatShortDate(u.created_at) || '-'}${reasonSuffix}`;
      main.appendChild(meta);

      if (isBlocked && (u.appeal_message || appealRejectedCount > 0)) {
        const appealBox = document.createElement('div');
        appealBox.className = `admin-appeal-box${appealStatus === 'rejected' || isPermanent ? ' rejected permanent' : ''}`;

        const appealHeader = document.createElement('div');
        appealHeader.className = 'admin-appeal-header';
        const headerLabel = document.createElement('span');
        if (isPermanent) {
          headerLabel.textContent = `Diblokir Permanen (Banding Ditolak ${Math.min(3, Math.max(appealRejectedCount, appealCount))}/3 — Hanya Admin bisa buka)`;
        } else if (appealStatus === 'pending') {
          headerLabel.textContent = `Banding ke-${appealCount || 1}/3 (Menunggu Tinjauan)`;
        } else {
          headerLabel.textContent = `Banding ke-${appealCount || appealRejectedCount || 1}/3 Ditolak (Sisa ${Math.max(0, 3 - appealCount)}x)`;
        }
        const headerDate = document.createElement('span');
        headerDate.textContent = u.appeal_submitted_at ? formatShortDate(u.appeal_submitted_at) : '';
        appealHeader.append(headerLabel, headerDate);

        const appealMsg = document.createElement('p');
        appealMsg.className = 'admin-appeal-msg';
        appealMsg.textContent = u.appeal_message || '-';

        appealBox.append(appealHeader, appealMsg);
        main.appendChild(appealBox);
      }

      const actions = document.createElement('div');
      actions.className = 'admin-payment-actions';
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = isPro ? 'btn-secondary small' : 'btn-primary small';
      toggleBtn.textContent = isPro ? 'Turunkan ke Free' : 'Upgrade ke Pro';
      toggleBtn.addEventListener('click', () => updateAdminUserPlan(u.id, isPro ? 'free' : 'pro'));
      actions.appendChild(toggleBtn);

      if (u.id !== state.user?.id) {
        const blockBtn = document.createElement('button');
        blockBtn.type = 'button';
        blockBtn.className = isBlocked ? 'btn-secondary small' : 'btn-danger small';
        blockBtn.textContent = isBlocked
          ? (u.appeal_status === 'pending' ? 'Terima & Buka Blokir' : 'Buka Blokir')
          : 'Blokir User';
        blockBtn.addEventListener('click', () => {
          if (isBlocked) {
            toggleAdminUserBlock(u.id, false, '');
          } else {
            openAdminBlockModal(u.id, u.email || `User #${u.id}`);
          }
        });
        actions.appendChild(blockBtn);

        if (isBlocked && u.appeal_status === 'pending') {
          const rejectAppealBtn = document.createElement('button');
          rejectAppealBtn.type = 'button';
          rejectAppealBtn.className = 'btn-danger small';
          rejectAppealBtn.textContent = 'Tolak Banding';
          rejectAppealBtn.addEventListener('click', () => rejectAdminUserAppeal(u.id));
          actions.appendChild(rejectAppealBtn);
        }
      }

      card.append(main, actions);
      el.adminUsersList.appendChild(card);
    });
  }

  function updateAdminFilterControlsUI(filterCounts = {}, pagination = {}) {
    document.querySelectorAll('.admin-filter-chip[data-admin-filter]').forEach((chip) => {
      const f = chip.dataset.adminFilter;
      chip.classList.toggle('active', f === adminPortalState.filter);
      const countSpan = chip.querySelector(`[data-filter-count="${f}"]`);
      if (countSpan && filterCounts && filterCounts[f] !== undefined) {
        countSpan.textContent = String(filterCounts[f]);
      }
    });
    if (el.adminUsersSort) {
      el.adminUsersSort.value = adminPortalState.sort || 'newest';
    }
    const total = Number(pagination.total ?? 0);
    const page = Number(pagination.page ?? adminPortalState.page ?? 1);
    const totalPages = Math.max(1, Number(pagination.totalPages ?? 1));
    adminPortalState.page = page;
    adminPortalState.totalPages = totalPages;
    adminPortalState.total = total;

    if (el.adminUsersResultMeta) {
      el.adminUsersResultMeta.textContent = `Menampilkan ${total} user (Filter: ${adminPortalState.filter}, Urut: ${adminPortalState.sort})`;
    }
    if (el.adminUsersPagination) {
      el.adminUsersPagination.classList.toggle('hidden', totalPages <= 1);
    }
    if (el.adminUsersPageInfo) {
      el.adminUsersPageInfo.textContent = `Halaman ${page} / ${totalPages}`;
    }
    if (el.adminUsersPrevBtn) el.adminUsersPrevBtn.disabled = page <= 1;
    if (el.adminUsersNextBtn) el.adminUsersNextBtn.disabled = page >= totalPages;
  }

  function openAdminBlockModal(userId, email) {
    adminPortalState.pendingBlockUserId = userId;
    adminPortalState.pendingBlockEmail = email || '';
    if (el.adminBlockTargetEmail) {
      el.adminBlockTargetEmail.textContent = email
        ? `Target akun: ${email}. Alasan ini akan tampil di halaman blokir user.`
        : 'User tidak akan bisa membuka website maupun memakai AI.';
    }
    if (el.adminBlockReasonInput) {
      el.adminBlockReasonInput.value = '';
    }
    openModal('admin-block-modal');
    setTimeout(() => {
      if (el.adminBlockReasonInput) el.adminBlockReasonInput.focus();
    }, 40);
  }

  async function loadAdminDatabase(search = adminPortalState.searchQuery, options = {}) {
    adminPortalState.searchQuery = String(search || '');
    if (options.filter !== undefined) adminPortalState.filter = options.filter || 'all';
    if (options.sort !== undefined) adminPortalState.sort = options.sort || 'newest';
    if (options.page !== undefined) adminPortalState.page = Math.max(1, Number(options.page) || 1);

    if (el.adminPaymentsList && !el.adminPaymentsList.children.length) {
      el.adminPaymentsList.textContent = 'Memuat data dari database Cloudflare D1...';
    }
    try {
      const qs = new URLSearchParams({
        filter: adminPortalState.filter,
        sort: adminPortalState.sort,
        page: String(adminPortalState.page),
        limit: String(adminPortalState.limit)
      });
      if (adminPortalState.searchQuery) qs.set('search', adminPortalState.searchQuery);
      const data = await apiFetch(`/api/admin/database?${qs.toString()}`);
      if (el.adminDbEngineLabel) {
        el.adminDbEngineLabel.textContent = data.databaseEngine || 'Cloudflare D1';
      }
      if (el.adminWebhookUrl) {
        el.adminWebhookUrl.textContent = data.webhookUrl || apiUrl('/api/billing/webhook');
      }
      if (el.adminWebhookSecretStatus) {
        el.adminWebhookSecretStatus.textContent = data.webhookConfigured
          ? 'Status Secret: BILLING_WEBHOOK_SECRET sudah aktif.'
          : 'Status Secret: BILLING_WEBHOOK_SECRET belum diset di Worker Secrets (set dulu kalau mau auto-konfirmasi dari MacroDroid).';
      }
      const stats = data.stats || {};
      const pendingAppeals = Number(stats.pendingAppeals || 0);
      if (el.adminStatUsers) el.adminStatUsers.textContent = String(stats.totalUsers ?? 0);
      if (el.adminStatUsersSub) {
        el.adminStatUsersSub.textContent = `${stats.proUsers ?? 0} Pro · ${stats.freeUsers ?? 0} Gratis · ${stats.blockedUsers ?? 0} Diblokir · ${pendingAppeals} Banding`;
      }
      if (el.adminAppealBadge) {
        el.adminAppealBadge.textContent = String(pendingAppeals);
        el.adminAppealBadge.classList.toggle('hidden', pendingAppeals <= 0);
      }
      if (el.adminStatPending) el.adminStatPending.textContent = String(stats.pendingPayments ?? 0);
      if (el.adminStatRevenue) el.adminStatRevenue.textContent = `Rp ${Number(stats.totalRevenueIdr || 0).toLocaleString('id-ID')}`;
      if (el.adminStatPaidSub) el.adminStatPaidSub.textContent = `${stats.paidPayments ?? 0} invoice lunas`;
      if (el.adminStatChats) el.adminStatChats.textContent = String(stats.totalConversations ?? 0);
      if (el.adminStatMsgsSub) el.adminStatMsgsSub.textContent = `${stats.totalMessages ?? 0} pesan tersimpan`;

      renderAdminPaymentsList(data.payments || []);
      renderAdminUsersList(data.users || []);
      updateAdminFilterControlsUI(data.filterCounts || {}, data.pagination || {});
    } catch (err) {
      if (el.adminPaymentsList) {
        el.adminPaymentsList.innerHTML = '';
        const errBox = document.createElement('p');
        errBox.className = 'auth-error';
        errBox.textContent = err.message || 'Gagal membaca database Cloudflare D1.';
        el.adminPaymentsList.appendChild(errBox);
      }
    }
  }

  async function updateAdminUserPlan(userId, plan) {
    try {
      const data = await apiFetch('/api/admin/users/plan', {
        method: 'POST',
        body: JSON.stringify({ userId, plan })
      });
      showToast(data?.message || 'Paket user diperbarui di database.', 'success');
      await loadAdminDatabase(adminPortalState.searchQuery);
    } catch (err) {
      showToast(err.message || 'Gagal mengubah paket user.', 'error');
    }
  }

  async function toggleAdminUserBlock(userId, blocked, customReason = '') {
    try {
      const reason = blocked ? (String(customReason || '').trim() || 'Spam / pelanggaran aturan') : '';
      const data = await apiFetch('/api/admin/users/block', {
        method: 'POST',
        body: JSON.stringify({ userId, blocked, reason })
      });
      showToast(
        data?.message || (blocked ? 'User diblokir penuh dari AI & akses website.' : 'Blokir user dicabut.'),
        blocked ? 'info' : 'success'
      );
      await loadAdminDatabase(adminPortalState.searchQuery);
    } catch (err) {
      showToast(err.message || 'Gagal memperbarui status blokir user.', 'error');
    }
  }

  async function rejectAdminUserAppeal(userId) {
    try {
      const data = await apiFetch('/api/admin/users/appeal-reject', {
        method: 'POST',
        body: JSON.stringify({ userId })
      });
      showToast(data?.message || 'Banding user ditolak.', 'info');
      await loadAdminDatabase(adminPortalState.searchQuery);
    } catch (err) {
      showToast(err.message || 'Gagal menolak banding user.', 'error');
    }
  }

  async function approveAdminPayment(invoiceCode) {
    try {
      const data = await apiFetch('/api/admin/payments/approve', {
        method: 'POST',
        body: JSON.stringify({ invoiceCode })
      });
      showToast(data?.message || `Invoice ${invoiceCode} berhasil di-ACC!`, 'success');
      await loadAdminDatabase(adminPortalState.searchQuery);
    } catch (err) {
      showToast(err.message || 'Gagal ACC invoice.', 'error');
    }
  }

  async function rejectAdminPayment(invoiceCode) {
    try {
      const data = await apiFetch('/api/admin/payments/reject', {
        method: 'POST',
        body: JSON.stringify({ invoiceCode })
      });
      showToast(data?.message || `Invoice ${invoiceCode} ditolak.`, 'info');
      await loadAdminDatabase(adminPortalState.searchQuery);
    } catch (err) {
      showToast(err.message || 'Gagal menolak invoice.', 'error');
    }
  }

  // -------------------------------------------------------------------------
  // Search, Tools, Composer & Speech Recognition
  // -------------------------------------------------------------------------

  let searchTimer = null;
  async function performSearch(query) {
    try {
      const data = await apiFetch(`/api/conversations?search=${encodeURIComponent(query)}&archived=all&limit=25`);
      const results = data.conversations || [];
      el.searchResultsList.innerHTML = '';
      if (results.length === 0) {
        const li = document.createElement('li');
        li.className = 'history-empty';
        li.textContent = 'Tidak ada percakapan yang cocok.';
        el.searchResultsList.appendChild(li);
        return;
      }
      results.forEach((c) => {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'search-result-item';
        const title = document.createElement('span');
        title.textContent = c.title;
        const date = document.createElement('span');
        date.className = 'search-result-date';
        date.textContent = formatShortDate(c.updated_at || c.created_at);
        btn.appendChild(title);
        btn.appendChild(date);
        btn.addEventListener('click', () => {
          closeModal('search-modal');
          selectConversation(c.id);
        });
        li.appendChild(btn);
        el.searchResultsList.appendChild(li);
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function setActiveTool(tool) {
    state.activeTool = tool;
    if (tool && TOOL_LABELS[tool]) {
      el.activeToolLabel.textContent = `Mode: ${TOOL_LABELS[tool]}`;
      el.activeToolBar.classList.remove('hidden');
    } else {
      el.activeToolBar.classList.add('hidden');
    }
  }

  function autoResizeTextarea() {
    el.chatInput.style.height = 'auto';
    el.chatInput.style.height = `${Math.min(200, el.chatInput.scrollHeight)}px`;
  }

  let nativeVoiceBound = false;
  function bindNativeVoiceEvents() {
    if (nativeVoiceBound || !window.OcongHybrid?.on) return;
    nativeVoiceBound = true;
    window.OcongHybrid.on('voice:state', (d) => {
      const listening = Boolean(d?.listening);
      state.isRecording = listening;
      el.micBtn?.classList.toggle('recording', listening);
    });
    window.OcongHybrid.on('voice:result', (d) => {
      const transcript = String(d?.text || '').trim();
      if (transcript && el.chatInput) {
        el.chatInput.value = el.chatInput.value ? `${el.chatInput.value} ${transcript}` : transcript;
        autoResizeTextarea();
      }
      state.isRecording = false;
      el.micBtn?.classList.remove('recording');
    });
    window.OcongHybrid.on('voice:error', (d) => {
      state.isRecording = false;
      el.micBtn?.classList.remove('recording');
      if (d?.message && d?.code !== 'CANCELLED') {
        showToast(String(d.message), 'error');
      }
    });
  }

  function toggleSpeechRecognition() {
    if (window.OcongHybrid?.isNative?.() && window.OcongHybrid?.hasCapability?.('voice')) {
      bindNativeVoiceEvents();
      if (state.isRecording) {
        window.OcongHybrid.voice.stop().catch(() => {});
        return;
      }
      const activeAiLang = String(state.aiLanguage || '').trim();
      const locale = (activeAiLang && activeAiLang !== 'automatic') ? activeAiLang : (navigator.language || 'id-ID');
      window.OcongHybrid.voice.start(locale).catch((err) => {
        showToast(err?.message || 'Gagal memulai input suara native.', 'error');
      });
      return;
    }
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Browser Anda belum mendukung input suara (Web Speech API).', 'error');
      return;
    }

    if (state.isRecording && state.recognition) {
      state.recognition.stop();
      return;
    }

    const rec = new SpeechRec();
    const speechLocaleMap = {
      id: 'id-ID',
      en: 'en-US',
      jv: 'jv-ID',
      su: 'su-ID',
      ms: 'ms-MY',
      ar: 'ar-SA',
      ja: 'ja-JP',
      ko: 'ko-KR',
      zh: 'zh-CN',
      es: 'es-ES',
      fr: 'fr-FR',
      de: 'de-DE',
      pt: 'pt-BR',
      ru: 'ru-RU',
      hi: 'hi-IN'
    };
    const activeAiLang = String(state.aiLanguage || '').trim();
    rec.lang = (activeAiLang && activeAiLang !== 'automatic')
      ? (speechLocaleMap[activeAiLang.toLowerCase()] || activeAiLang)
      : (navigator.language || 'id-ID');
    rec.interimResults = false;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      state.isRecording = true;
      el.micBtn.classList.add('recording');
    };
    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        el.chatInput.value = el.chatInput.value ? `${el.chatInput.value} ${transcript}` : transcript;
        autoResizeTextarea();
      }
    };
    rec.onerror = () => {
      showToast('Gagal merekam suara. Pastikan izin mikrofon aktif.', 'error');
    };
    rec.onend = () => {
      state.isRecording = false;
      el.micBtn.classList.remove('recording');
    };

    state.recognition = rec;
    rec.start();
  }

  function closeMobileSidebar() {
    el.appShell.classList.remove('mobile-sidebar-open');
    el.sidebarBackdrop.classList.add('hidden');
  }

  function openMobileOrDesktopSidebar() {
    if (window.innerWidth <= 768) {
      el.appShell.classList.add('mobile-sidebar-open');
      el.sidebarBackdrop.classList.remove('hidden');
    } else {
      el.appShell.classList.remove('sidebar-collapsed');
    }
  }

  // -------------------------------------------------------------------------
  // Event Binding
  // -------------------------------------------------------------------------

  function bindEvents() {
    // Auth Tabs & Switchers
    el.tabLogin.addEventListener('click', () => setAuthMode('login'));
    el.tabRegister.addEventListener('click', () => setAuthMode('register'));
    $('go-register').addEventListener('click', () => setAuthMode('register'));
    $('go-login').addEventListener('click', () => setAuthMode('login'));
    if (el.toggleAdminAuthBtn) {
      el.toggleAdminAuthBtn.addEventListener('click', () => setAuthMode('admin'));
    }
    if (el.backUserAuthBtn) {
      el.backUserAuthBtn.addEventListener('click', () => setAuthMode('login'));
    }

    document.querySelectorAll('.toggle-pw-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = $(btn.dataset.target);
        if (input) input.type = input.type === 'password' ? 'text' : 'password';
      });
    });

    if (el.blockedOpenAppealBtn) {
      el.blockedOpenAppealBtn.addEventListener('click', () => {
        if (el.blockedAppealForm) {
          el.blockedAppealForm.classList.remove('hidden');
        }
        el.blockedOpenAppealBtn.classList.add('hidden');
        const currentEmail = blockedState.email || readBlockedLockout()?.email || '';
        if (el.blockedAppealEmailGroup) {
          el.blockedAppealEmailGroup.classList.toggle('hidden', Boolean(currentEmail));
        }
        if (el.blockedAppealEmail && currentEmail) {
          el.blockedAppealEmail.value = currentEmail;
        }
        setTimeout(() => {
          if (!currentEmail && el.blockedAppealEmail) {
            el.blockedAppealEmail.focus();
          } else if (el.blockedAppealInput) {
            el.blockedAppealInput.focus();
          }
        }, 30);
      });
    }

    if (el.blockedCancelAppealBtn) {
      el.blockedCancelAppealBtn.addEventListener('click', () => {
        if (el.blockedAppealForm) el.blockedAppealForm.classList.add('hidden');
        if (el.blockedOpenAppealBtn) el.blockedOpenAppealBtn.classList.remove('hidden');
      });
    }

    if (el.blockedAppealForm) {
      el.blockedAppealForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = (blockedState.email || el.blockedAppealEmail?.value || readBlockedLockout()?.email || '').trim().toLowerCase();
        const message = (el.blockedAppealInput?.value || '').trim();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
          showToast('Masukkan email akun yang diblokir dengan benar.', 'error');
          return;
        }
        if (message.length < 10) {
          showToast('Isi alasan banding minimal 10 karakter.', 'error');
          return;
        }
        if (el.blockedSubmitAppealBtn) {
          el.blockedSubmitAppealBtn.disabled = true;
          el.blockedSubmitAppealBtn.textContent = 'Mengirim...';
        }
        try {
          const res = await fetch(apiUrl('/api/appeal'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, message })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(data.error || `Gagal mengirim banding (${res.status}).`);
          }
          if (el.blockedAppealInput) el.blockedAppealInput.value = '';
          const nextCount = Number(data.appealCount || (blockedState.appealCount + 1));
          const nextRejected = Number(data.appealRejectedCount || blockedState.appealRejectedCount || 0);
          setBlockedLockout(email, blockedState.reason, 'pending', nextCount, nextRejected, false);
          if (el.blockedAccountEmail) {
            el.blockedAccountEmail.textContent = `Akun: ${email}`;
            el.blockedAccountEmail.classList.remove('hidden');
          }
          renderBlockedAppealState('pending', email, nextCount, nextRejected, false);
          showToast(data.message || 'Banding berhasil dikirim ke Admin.', 'success');
        } catch (err) {
          showToast(err.message || 'Gagal mengirim banding ke server.', 'error');
        } finally {
          if (el.blockedSubmitAppealBtn) {
            el.blockedSubmitAppealBtn.disabled = false;
            el.blockedSubmitAppealBtn.textContent = 'Kirim Banding ke Admin';
          }
        }
      });
    }

    document.querySelectorAll('.admin-preset-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        if (el.adminBlockReasonInput) {
          el.adminBlockReasonInput.value = chip.dataset.blockPreset || '';
          el.adminBlockReasonInput.focus();
        }
      });
    });

    if (el.adminBlockModalForm) {
      el.adminBlockModalForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const targetId = adminPortalState.pendingBlockUserId;
        if (!targetId) return;
        const reason = (el.adminBlockReasonInput?.value || '').trim();
        if (reason.length < 3) {
          showToast('Tulis alasan pemblokiran minimal 3 karakter.', 'error');
          return;
        }
        if (el.adminBlockSubmitBtn) {
          el.adminBlockSubmitBtn.disabled = true;
          el.adminBlockSubmitBtn.textContent = 'Memblokir...';
        }
        try {
          await toggleAdminUserBlock(targetId, true, reason);
          closeModal('admin-block-modal');
          adminPortalState.pendingBlockUserId = null;
          adminPortalState.pendingBlockEmail = '';
        } finally {
          if (el.adminBlockSubmitBtn) {
            el.adminBlockSubmitBtn.disabled = false;
            el.adminBlockSubmitBtn.textContent = 'Blokir User Sekarang';
          }
        }
      });
    }

    el.loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      el.authError.classList.add('hidden');
      const email = el.loginEmail.value.trim();
      const password = el.loginPassword.value;
      if (!email || !password) {
        showAuthError('Isi email sama password lu dulu lah.');
        return;
      }
      setBtnLoading(el.loginSubmit, true);
      try {
        const data = await apiFetch('/api/login', {
          method: 'POST',
          body: JSON.stringify({ email, password })
        });
        persistToken(data.token);
        persistUser(data.user);
        await enterAuthenticatedApp();
      } catch (err) {
        showAuthError(err.message);
      } finally {
        setBtnLoading(el.loginSubmit, false);
      }
    });

    let otpCooldownTimer = null;
    let otpCooldownLeft = 0;

    function updateOtpButtonLabel() {
      if (!el.sendOtpBtn) return;
      if (otpCooldownLeft > 0) {
        el.sendOtpBtn.disabled = true;
        el.sendOtpBtn.textContent = `Kirim Ulang (${otpCooldownLeft}s)`;
      } else {
        el.sendOtpBtn.disabled = false;
        el.sendOtpBtn.textContent = el.regOtpStatus && !el.regOtpStatus.classList.contains('hidden') ? 'Kirim Ulang OTP' : 'Kirim OTP';
      }
    }

    function startOtpCooldown(seconds = 60) {
      if (otpCooldownTimer) {
        clearInterval(otpCooldownTimer);
        otpCooldownTimer = null;
      }
      otpCooldownLeft = Math.max(0, Number(seconds) || 0);
      updateOtpButtonLabel();
      if (otpCooldownLeft <= 0) return;
      otpCooldownTimer = setInterval(() => {
        otpCooldownLeft -= 1;
        if (otpCooldownLeft <= 0) {
          clearInterval(otpCooldownTimer);
          otpCooldownTimer = null;
          otpCooldownLeft = 0;
        }
        updateOtpButtonLabel();
      }, 1000);
    }

    function showOtpStatus(text, variant = '') {
      if (!el.regOtpStatus) return;
      el.regOtpStatus.textContent = text;
      el.regOtpStatus.classList.remove('hidden', 'success', 'error');
      if (variant) el.regOtpStatus.classList.add(variant);
    }

    async function sendRegistrationOtp() {
      el.authError.classList.add('hidden');
      const email = el.regEmail.value.trim();
      if (!email) {
        showAuthError('Isi Gmail lu dulu sebelum kirim kode OTP.');
        el.regEmail.focus();
        return false;
      }
      if (el.sendOtpBtn) {
        el.sendOtpBtn.disabled = true;
        el.sendOtpBtn.textContent = 'Mengirim...';
      }
      try {
        const data = await apiFetch('/api/register/send-otp', {
          method: 'POST',
          body: JSON.stringify({ email })
        });
        if (!data || data.ok !== true) {
          throw new Error((data && data.error) || 'Server tidak mengkonfirmasi pengiriman kode OTP.');
        }
        showOtpStatus(data.message || `Kode OTP dikirim ke ${email}. Cek Kotak Masuk / Spam.`, 'success');
        startOtpCooldown(data.resendAfterSeconds || 60);
        if (el.regOtp) el.regOtp.focus();
        return true;
      } catch (err) {
        showOtpStatus(err.message || 'Gagal mengirim kode OTP.', 'error');
        showAuthError(err.message || 'Gagal mengirim kode OTP.');
        if (err && Number(err.retryAfterSeconds) > 0) {
          startOtpCooldown(err.retryAfterSeconds);
        } else {
          startOtpCooldown(0);
        }
        return false;
      }
    }

    if (el.sendOtpBtn) {
      el.sendOtpBtn.addEventListener('click', () => {
        sendRegistrationOtp();
      });
    }

    if (el.regOtp) {
      el.regOtp.addEventListener('input', () => {
        el.regOtp.value = el.regOtp.value.replace(/\D/g, '').slice(0, 6);
      });
    }

    el.registerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      el.authError.classList.add('hidden');
      const email = el.regEmail.value.trim();
      const password = el.regPassword.value;
      const confirmPassword = el.regConfirm.value;
      const otp = (el.regOtp?.value || '').replace(/\D/g, '').trim();
      if (!email || !password) {
        showAuthError('Lengkapi Gmail dan password dulu.');
        return;
      }
      if (password !== confirmPassword) {
        showAuthError('Konfirmasi password lu nggak cocok.');
        return;
      }
      if (!otp) {
        await sendRegistrationOtp();
        return;
      }
      if (!/^\d{6}$/.test(otp)) {
        showAuthError('Masukkan 6 digit kode OTP yang dikirim ke Gmail lu.');
        if (el.regOtp) el.regOtp.focus();
        return;
      }
      setBtnLoading(el.registerSubmit, true);
      try {
        const data = await apiFetch('/api/register', {
          method: 'POST',
          body: JSON.stringify({ email, password, confirmPassword, otp })
        });
        startOtpCooldown(0);
        persistToken(data.token);
        persistUser(data.user);
        await enterAuthenticatedApp();
        showToast('Verifikasi OTP berhasil & akun dibuat. Gas debugging!', 'success');
      } catch (err) {
        showAuthError(err.message);
      } finally {
        setBtnLoading(el.registerSubmit, false);
      }
    });

    // Forgot / Create Password via Email OTP Modal
    let forgotOtpCooldownTimer = null;
    let forgotOtpCooldownLeft = 0;

    function showForgotPwError(msg) {
      if (!el.forgotPwError) return;
      if (!msg) {
        el.forgotPwError.textContent = '';
        el.forgotPwError.classList.add('hidden');
        return;
      }
      el.forgotPwError.textContent = msg;
      el.forgotPwError.classList.remove('hidden');
    }

    function showForgotOtpStatus(text, variant = '') {
      if (!el.forgotPwOtpStatus) return;
      if (!text) {
        el.forgotPwOtpStatus.textContent = '';
        el.forgotPwOtpStatus.className = 'otp-status-hint hidden';
        return;
      }
      el.forgotPwOtpStatus.textContent = text;
      el.forgotPwOtpStatus.classList.remove('hidden', 'success', 'error');
      if (variant) el.forgotPwOtpStatus.classList.add(variant);
    }

    function updateForgotOtpButtonLabel() {
      if (!el.forgotPwSendOtpBtn) return;
      if (forgotOtpCooldownLeft > 0) {
        el.forgotPwSendOtpBtn.disabled = true;
        el.forgotPwSendOtpBtn.textContent = `Kirim Ulang (${forgotOtpCooldownLeft}s)`;
      } else {
        el.forgotPwSendOtpBtn.disabled = false;
        el.forgotPwSendOtpBtn.textContent = el.forgotPwOtpStatus && !el.forgotPwOtpStatus.classList.contains('hidden')
          ? 'Kirim Ulang OTP'
          : 'Kirim OTP';
      }
    }

    function startForgotOtpCooldown(seconds = 60) {
      if (forgotOtpCooldownTimer) {
        clearInterval(forgotOtpCooldownTimer);
        forgotOtpCooldownTimer = null;
      }
      forgotOtpCooldownLeft = Math.max(0, Number(seconds) || 0);
      updateForgotOtpButtonLabel();
      if (forgotOtpCooldownLeft <= 0) return;
      forgotOtpCooldownTimer = setInterval(() => {
        forgotOtpCooldownLeft -= 1;
        if (forgotOtpCooldownLeft <= 0) {
          clearInterval(forgotOtpCooldownTimer);
          forgotOtpCooldownTimer = null;
          forgotOtpCooldownLeft = 0;
        }
        updateForgotOtpButtonLabel();
      }, 1000);
    }

    function openForgotPasswordModal(prefillEmail = '') {
      showForgotPwError('');
      showForgotOtpStatus('');
      if (el.forgotPwEmail) {
        el.forgotPwEmail.value = String(prefillEmail || el.loginEmail?.value || '').trim();
      }
      if (el.forgotPwOtp) el.forgotPwOtp.value = '';
      if (el.forgotPwNew) el.forgotPwNew.value = '';
      if (el.forgotPwConfirm) el.forgotPwConfirm.value = '';
      openModal('forgot-password-modal');
      setTimeout(() => {
        if (el.forgotPwEmail && !el.forgotPwEmail.value) el.forgotPwEmail.focus();
        else el.forgotPwSendOtpBtn?.focus();
      }, 50);
    }

    async function sendForgotPasswordOtp() {
      showForgotPwError('');
      const email = (el.forgotPwEmail?.value || '').trim();
      if (!email) {
        showForgotPwError('Masukkan Email / Gmail akun terlebih dahulu.');
        el.forgotPwEmail?.focus();
        return false;
      }
      if (el.forgotPwSendOtpBtn) {
        el.forgotPwSendOtpBtn.disabled = true;
        el.forgotPwSendOtpBtn.textContent = 'Mengirim...';
      }
      try {
        const data = await apiFetch('/api/auth/password/send-otp', {
          method: 'POST',
          body: JSON.stringify({ email })
        });
        if (!data || data.ok !== true) {
          throw new Error((data && data.error) || 'Gagal mengirim kode OTP.');
        }
        showForgotOtpStatus(data.message || `Kode OTP dikirim ke ${email}. Cek Kotak Masuk / Spam.`, 'success');
        startForgotOtpCooldown(data.resendAfterSeconds || 60);
        el.forgotPwOtp?.focus();
        return true;
      } catch (err) {
        const msg = err?.message || 'Gagal mengirim kode OTP.';
        showForgotOtpStatus(msg, 'error');
        showForgotPwError(msg);
        if (err && Number(err.retryAfterSeconds) > 0) {
          startForgotOtpCooldown(err.retryAfterSeconds);
        } else {
          startForgotOtpCooldown(0);
        }
        return false;
      }
    }

    if (el.openForgotPwBtn) {
      el.openForgotPwBtn.addEventListener('click', () => {
        openForgotPasswordModal(el.loginEmail?.value?.trim() || '');
      });
    }
    if (el.googleLinkForgotBtn) {
      el.googleLinkForgotBtn.addEventListener('click', () => {
        const prefill = googleAuthFlow.pendingLinkEmail || el.googleLinkEmail?.textContent || '';
        closeModal('google-link-modal');
        openForgotPasswordModal(prefill);
      });
    }
    if (el.forgotPwSendOtpBtn) {
      el.forgotPwSendOtpBtn.addEventListener('click', () => {
        sendForgotPasswordOtp();
      });
    }
    if (el.forgotPwOtp) {
      el.forgotPwOtp.addEventListener('input', () => {
        el.forgotPwOtp.value = el.forgotPwOtp.value.replace(/\D/g, '').slice(0, 6);
      });
    }
    if (el.forgotPwForm) {
      el.forgotPwForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        showForgotPwError('');
        const email = (el.forgotPwEmail?.value || '').trim();
        const otp = (el.forgotPwOtp?.value || '').replace(/\D/g, '').trim();
        const newPassword = el.forgotPwNew ? el.forgotPwNew.value : '';
        const confirmPassword = el.forgotPwConfirm ? el.forgotPwConfirm.value : '';
        if (!email) {
          showForgotPwError('Masukkan Email / Gmail akun terlebih dahulu.');
          return;
        }
        if (!otp) {
          await sendForgotPasswordOtp();
          return;
        }
        if (!/^\d{6}$/.test(otp)) {
          showForgotPwError('Masukkan 6 digit kode OTP yang dikirim ke email Anda.');
          el.forgotPwOtp?.focus();
          return;
        }
        if (!newPassword) {
          showForgotPwError('Masukkan password baru.');
          return;
        }
        if (newPassword !== confirmPassword) {
          showForgotPwError('Konfirmasi password baru tidak cocok.');
          return;
        }
        setBtnLoading(el.forgotPwSubmitBtn, true);
        try {
          const data = await apiFetch('/api/auth/password/reset', {
            method: 'POST',
            body: JSON.stringify({ email, otp, newPassword, confirmPassword })
          });
          startForgotOtpCooldown(0);
          closeModal('forgot-password-modal');
          if (el.loginEmail) el.loginEmail.value = email;
          if (el.loginPassword) el.loginPassword.value = '';
          if ((data.token || data.authenticated || isHybridCookieMode()) && data.user) {
            clearBlockedLockout();
            persistToken(data.token);
            persistUser(data.user);
            await enterAuthenticatedApp();
            showToast(data.message || 'Password berhasil diatur! Kedua metode login kini aktif.', 'success');
          } else {
            showToast(data.message || 'Password berhasil diperbarui. Silakan login.', 'success');
          }
        } catch (err) {
          showForgotPwError(err?.message || 'Gagal menyimpan password baru.');
        } finally {
          setBtnLoading(el.forgotPwSubmitBtn, false);
        }
      });
    }

    // Google OAuth 2.0 (Popup PKCE + Safe Account Linking)
    const googleAuthFlow = {
      active: false,
      mode: 'login',
      popup: null,
      pollTimer: null,
      closeGraceTimer: null,
      triggerBtn: null,
      pendingLinkToken: '',
      pendingLinkEmail: '',
      pendingNativeLink: false
    };

    function resetGoogleAuthUiState() {
      googleAuthFlow.active = false;
      googleAuthFlow.mode = 'login';
      if (googleAuthFlow.pollTimer) {
        clearInterval(googleAuthFlow.pollTimer);
        googleAuthFlow.pollTimer = null;
      }
      if (googleAuthFlow.closeGraceTimer) {
        clearTimeout(googleAuthFlow.closeGraceTimer);
        googleAuthFlow.closeGraceTimer = null;
      }
      if (googleAuthFlow.triggerBtn) {
        setBtnLoading(googleAuthFlow.triggerBtn, false);
        googleAuthFlow.triggerBtn = null;
      }
      if (el.googleLoginBtn) setBtnLoading(el.googleLoginBtn, false);
      if (el.googleRegisterBtn) setBtnLoading(el.googleRegisterBtn, false);
      if (el.settingsLinkGoogleBtn) el.settingsLinkGoogleBtn.disabled = false;
      googleAuthFlow.popup = null;
    }

    function isTrustedOAuthMessageOrigin(eventOrigin) {
      if (!eventOrigin) return false;
      if (eventOrigin === window.location.origin) return true;
      try {
        const apiOrigin = new URL(CONFIG.API_BASE_URL || window.location.origin, window.location.origin).origin;
        return eventOrigin === apiOrigin;
      } catch {
        return false;
      }
    }

    function openGoogleLinkModal(payload) {
      googleAuthFlow.pendingLinkToken = String(payload.linkToken || '');
      googleAuthFlow.pendingLinkEmail = String(payload.email || '');
      googleAuthFlow.pendingNativeLink = Boolean(payload.nativeLink);
      if (el.googleLinkError) {
        el.googleLinkError.textContent = '';
        el.googleLinkError.classList.add('hidden');
      }
      if (el.googleLinkName) {
        el.googleLinkName.textContent = payload.googleName || 'Akun Google';
      }
      if (el.googleLinkEmail) {
        el.googleLinkEmail.textContent = payload.email || '-';
      }
      if (el.googleLinkAvatar) {
        const pic = typeof payload.avatarUrl === 'string' && payload.avatarUrl.startsWith('https://')
          ? payload.avatarUrl
          : '';
        if (pic) {
          el.googleLinkAvatar.src = pic;
          el.googleLinkAvatar.classList.remove('hidden');
        } else {
          el.googleLinkAvatar.removeAttribute('src');
          el.googleLinkAvatar.classList.add('hidden');
        }
      }
      if (el.googleLinkPassword) {
        el.googleLinkPassword.value = '';
      }
      openModal('google-link-modal');
      setTimeout(() => el.googleLinkPassword?.focus(), 60);
    }

    window.addEventListener('message', async (event) => {
      if (!isTrustedOAuthMessageOrigin(event.origin)) return;
      const payload = event.data;
      if (!payload || typeof payload !== 'object' || payload.source !== 'ocong-google-auth') return;

      const wasActive = googleAuthFlow.active;
      const flowMode = googleAuthFlow.mode;
      resetGoogleAuthUiState();
      if (!wasActive && state.token) return;

      if (payload.blocked) {
        enterBlockedScreen(payload.blockedReason || payload.error, payload.email || '');
        return;
      }

      if (payload.requiresLink && payload.linkToken) {
        openGoogleLinkModal(payload);
        return;
      }

      if (payload.ok && payload.linked && payload.user) {
        if (payload.token) persistToken(payload.token);
        persistUser(payload.user);
        updateUserUI();
        showToast('Akun Google berhasil dihubungkan! Kedua metode login kini aktif.', 'success');
        return;
      }

      if (payload.ok && payload.token && payload.user) {
        clearBlockedLockout();
        persistToken(payload.token);
        persistUser(payload.user);
        await enterAuthenticatedApp();
        showToast(
          payload.isNewUser
            ? 'Akun Google berhasil dibuat & langsung masuk ke Chat Ocong!'
            : 'Berhasil masuk dengan Google!',
          'success'
        );
        return;
      }

      if (flowMode === 'link' && state.token) {
        showToast(payload.error || 'Penautan akun Google gagal atau dibatalkan.', 'error');
      } else {
        showAuthError(payload.error || 'Autentikasi Google gagal atau dibatalkan.');
      }
    });

    async function startGoogleAuth(mode, triggerBtn) {
      if (googleAuthFlow.active) return;
      const isSettingsLink = mode === 'link';
      if (!isSettingsLink && el.authError) el.authError.classList.add('hidden');

      if (window.OcongHybrid?.isNative?.() && window.OcongHybrid?.hasCapability?.('googleSignIn')) {
        googleAuthFlow.active = true;
        googleAuthFlow.mode = isSettingsLink ? 'link' : (mode === 'register' ? 'register' : 'login');
        googleAuthFlow.triggerBtn = triggerBtn || null;
        if (triggerBtn) setBtnLoading(triggerBtn, true);
        try {
          const res = await window.OcongHybrid.auth.signInWithGoogle({
            mode: mode === 'register' ? 'register' : 'login',
            intent: isSettingsLink ? 'link' : 'login'
          });
          if (res?.cancelled) return;
          if (res?.blocked) {
            enterBlockedScreen(res.blockedReason || res.error, res.email || '');
            return;
          }
          if (res?.requiresLink) {
            openGoogleLinkModal({
              nativeLink: true,
              email: res.email || '',
              googleName: res.googleName || '',
              avatarUrl: res.avatarUrl || ''
            });
            return;
          }
          if (res?.ok && res?.linked && res?.user) {
            persistUser(res.user);
            updateUserUI();
            showToast('Akun Google berhasil dihubungkan! Kedua metode login kini aktif.', 'success');
            return;
          }
          if (res?.ok && res?.user) {
            clearBlockedLockout();
            persistUser(res.user);
            await enterAuthenticatedApp();
            showToast(res.isNewUser ? 'Akun Google berhasil dibuat & masuk!' : 'Berhasil masuk dengan Google!', 'success');
            return;
          }
          const errMsg = res?.error || 'Autentikasi Google gagal.';
          if (isSettingsLink) showToast(errMsg, 'error');
          else showAuthError(errMsg);
        } catch (err) {
          const errMsg = err?.message || 'Autentikasi Google gagal.';
          if (err?.code !== 'CANCELLED') {
            if (isSettingsLink) showToast(errMsg, 'error');
            else showAuthError(errMsg);
          }
        } finally {
          resetGoogleAuthUiState();
          if (triggerBtn) setBtnLoading(triggerBtn, false);
        }
        return;
      }

      const width = 500;
      const height = 640;
      const left = Math.max(0, Math.round((window.screen.width - width) / 2));
      const top = Math.max(0, Math.round((window.screen.height - height) / 2));
      const popup = window.open(
        '',
        'ocong_google_auth',
        `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,location=yes,status=no,resizable=yes,scrollbars=yes`
      );

      if (!popup || popup.closed) {
        const popupMsg = 'Popup Google diblokir browser. Izinkan popup untuk situs ini lalu coba lagi.';
        if (isSettingsLink) showToast(popupMsg, 'error');
        else showAuthError(popupMsg);
        return;
      }

      googleAuthFlow.active = true;
      googleAuthFlow.mode = isSettingsLink ? 'link' : (mode === 'register' ? 'register' : 'login');
      googleAuthFlow.popup = popup;
      googleAuthFlow.triggerBtn = triggerBtn || null;
      if (triggerBtn) setBtnLoading(triggerBtn, true);

      try {
        const query = new URLSearchParams({
          mode: mode === 'register' ? 'register' : 'login',
          intent: isSettingsLink ? 'link' : 'login',
          clientOrigin: window.location.origin
        });
        const data = await apiFetch(`/api/auth/google/url?${query.toString()}`);
        if (!data || !data.url) {
          throw new Error('URL autentikasi Google tidak valid.');
        }
        let parsedAuthUrl;
        try {
          parsedAuthUrl = new URL(data.url);
        } catch {
          throw new Error('URL autentikasi Google tidak valid.');
        }
        if (
          parsedAuthUrl.origin !== 'https://accounts.google.com' ||
          parsedAuthUrl.pathname !== '/o/oauth2/v2/auth' ||
          !parsedAuthUrl.searchParams.get('client_id') ||
          !parsedAuthUrl.searchParams.get('redirect_uri') ||
          !parsedAuthUrl.searchParams.get('state') ||
          !parsedAuthUrl.searchParams.get('code_challenge')
        ) {
          throw new Error('Konfigurasi autentikasi Google website tidak valid.');
        }
        if (popup.closed) {
          resetGoogleAuthUiState();
          if (isSettingsLink) showToast('Penautan Google dibatalkan.', 'info');
          else showAuthError('Autentikasi Google dibatalkan.');
          return;
        }
        popup.location.href = parsedAuthUrl.toString();
        popup.focus();

        googleAuthFlow.pollTimer = setInterval(() => {
          if (!googleAuthFlow.active) return;
          if (!popup || popup.closed) {
            if (googleAuthFlow.pollTimer) {
              clearInterval(googleAuthFlow.pollTimer);
              googleAuthFlow.pollTimer = null;
            }
            googleAuthFlow.closeGraceTimer = setTimeout(() => {
              if (googleAuthFlow.active) {
                const cancelledDuringLink = googleAuthFlow.mode === 'link';
                resetGoogleAuthUiState();
                if (cancelledDuringLink) {
                  showToast('Penautan akun Google dibatalkan.', 'info');
                } else {
                  showAuthError('Autentikasi Google dibatalkan atau jendela ditutup.');
                }
              }
            }, 600);
          }
        }, 350);
      } catch (err) {
        try {
          if (popup && !popup.closed) popup.close();
        } catch {
          // ignore close failure
        }
        resetGoogleAuthUiState();
        if (isSettingsLink) {
          showToast(err?.message || 'Gagal memulai penautan akun Google.', 'error');
        } else {
          showAuthError(err?.message || 'Gagal memulai autentikasi Google.');
        }
      }
    }

    if (el.googleLoginBtn) {
      el.googleLoginBtn.addEventListener('click', () => startGoogleAuth('login', el.googleLoginBtn));
    }
    if (el.googleRegisterBtn) {
      el.googleRegisterBtn.addEventListener('click', () => startGoogleAuth('register', el.googleRegisterBtn));
    }
    if (el.settingsLinkGoogleBtn) {
      el.settingsLinkGoogleBtn.addEventListener('click', () => startGoogleAuth('link', el.settingsLinkGoogleBtn));
    }
    if (el.googleLinkCancelBtn) {
      el.googleLinkCancelBtn.addEventListener('click', () => {
        googleAuthFlow.pendingLinkToken = '';
        googleAuthFlow.pendingLinkEmail = '';
        closeModal('google-link-modal');
      });
    }
    if (el.googleLinkForm) {
      el.googleLinkForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (el.googleLinkError) el.googleLinkError.classList.add('hidden');
        const password = el.googleLinkPassword ? el.googleLinkPassword.value : '';
        if (!password) {
          if (el.googleLinkError) {
            el.googleLinkError.textContent = 'Masukkan password akun Chat Ocong lu dulu.';
            el.googleLinkError.classList.remove('hidden');
          }
          return;
        }
        setBtnLoading(el.googleLinkSubmitBtn, true);
        try {
          const data = googleAuthFlow.pendingNativeLink && window.OcongHybrid?.isNative?.()
            ? await window.OcongHybrid.auth.completeGoogleLink(password)
            : await apiFetch('/api/auth/google/link', {
                method: 'POST',
                body: JSON.stringify({
                  linkToken: googleAuthFlow.pendingLinkToken,
                  password
                })
              });
          googleAuthFlow.pendingLinkToken = '';
          googleAuthFlow.pendingLinkEmail = '';
          googleAuthFlow.pendingNativeLink = false;
          if (el.googleLinkPassword) el.googleLinkPassword.value = '';
          closeModal('google-link-modal');
          clearBlockedLockout();
          persistToken(data.token);
          persistUser(data.user);
          await enterAuthenticatedApp();
          showToast('Akun Google berhasil dihubungkan & masuk ke Chat Ocong!', 'success');
        } catch (err) {
          if (el.googleLinkError) {
            el.googleLinkError.textContent = err?.message || 'Gagal memverifikasi password.';
            el.googleLinkError.classList.remove('hidden');
          }
        } finally {
          setBtnLoading(el.googleLinkSubmitBtn, false);
        }
      });
    }

    if (el.adminLoginForm) {
      el.adminLoginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        el.authError.classList.add('hidden');
        const email = el.adminEmail.value.trim();
        const password = el.adminPassword.value;
        const confirmPassword = el.adminPasswordConfirm ? el.adminPasswordConfirm.value : '';
        if (!email || !password) {
          showAuthError('Isi email dan password Admin dulu.');
          return;
        }
        if (adminPortalState.setupRequired && password !== confirmPassword) {
          showAuthError('Konfirmasi password Admin tidak cocok.');
          return;
        }
        setBtnLoading(el.adminSubmit, true);
        try {
          const endpoint = adminPortalState.setupRequired ? '/api/admin/setup' : '/api/admin/login';
          const payload = adminPortalState.setupRequired
            ? { email, password, confirmPassword }
            : { email, password };
          const data = await apiFetch(endpoint, {
            method: 'POST',
            body: JSON.stringify(payload)
          });
          persistToken(data.token);
          persistUser(data.user);
          if (el.adminPassword) el.adminPassword.value = '';
          if (el.adminPasswordConfirm) el.adminPasswordConfirm.value = '';
          await enterAdminPortal();
          showToast('Login Admin berhasil! Terhubung ke database Cloudflare D1.', 'success');
        } catch (err) {
          if (err && err.status === 403 && /belum disetup/i.test(err.message || '')) {
            applyAdminSetupUI(true);
          }
          showAuthError(err.message || 'Gagal login Admin.');
        } finally {
          setBtnLoading(el.adminSubmit, false);
        }
      });
    }

    // Sidebar Controls
    el.sidebarCollapseBtn.addEventListener('click', () => {
      if (window.innerWidth <= 768) {
        closeMobileSidebar();
      } else {
        el.appShell.classList.add('sidebar-collapsed');
      }
    });
    el.sidebarExpandBtn.addEventListener('click', openMobileOrDesktopSidebar);
    el.sidebarBackdrop.addEventListener('click', closeMobileSidebar);
    $('brand-home-btn').addEventListener('click', () => startNewChat(false));
    el.newChatBtn.addEventListener('click', () => startNewChat(false));
    el.tempChatSidebarBtn.addEventListener('click', () => startNewChat(true));

    el.toggleArchivedBtn.addEventListener('click', () => {
      state.showArchived = !state.showArchived;
      el.toggleArchivedBtn.classList.toggle('active', state.showArchived);
      loadConversations(true);
    });

    el.loadMoreConvsBtn.addEventListener('click', () => {
      state.convPage += 1;
      loadConversations(false);
    });

    document.querySelectorAll('.nav-item[data-feature]').forEach((btn) => {
      if (btn.id === 'nav-workspace-btn' || btn.dataset.feature === 'workspace') return;
      btn.addEventListener('click', () => openFeatureView(btn.dataset.feature));
    });

    el.claimOfferBtn.addEventListener('click', () => openPremiumModal());
    if (el.settingsUpgradeBtn) {
      el.settingsUpgradeBtn.addEventListener('click', () => {
        closeModal('settings-modal');
        openPremiumModal();
      });
    }
    if (el.qrRefreshBtn) {
      el.qrRefreshBtn.addEventListener('click', () => loadQrPayment(true));
    }
    if (el.qrConfirmBtn) {
      el.qrConfirmBtn.addEventListener('click', confirmQrPayment);
    }
    if (el.qrProofForm) {
      el.qrProofForm.addEventListener('submit', submitQrProof);
    }
    if (el.qrCopyPayloadBtn) {
      el.qrCopyPayloadBtn.addEventListener('click', async () => {
        if (!billingState.payment?.qr_payload) return;
        await copyToClipboard(billingState.payment.qr_payload);
        showToast('Kode QRIS DANA disalin ke clipboard.', 'success');
      });
    }
    if (el.premiumStartCodingBtn) {
      el.premiumStartCodingBtn.addEventListener('click', () => {
        closeModal('premium-modal');
        el.chatInput.focus();
      });
    }
    el.logoutBtn.addEventListener('click', async () => {
      await apiFetch('/api/logout', { method: 'POST' }).catch(() => {});
      await window.OcongHybrid?.auth?.logout?.();
      handleForceLogout();
    });

    // Topbar & Starter Chips
    el.sidebarSearchBtn.addEventListener('click', () => {
      openModal('search-modal');
      el.searchModalInput.value = '';
      performSearch('');
      setTimeout(() => el.searchModalInput.focus(), 40);
    });

    el.topbarMemoryBtn.addEventListener('click', () => {
      loadMemories();
      openModal('memory-modal');
    });
    el.topbarSettingsBtn.addEventListener('click', () => {
      byokFormDirty = false;
      loadSettings();
      loadByokConfig();
      openModal('settings-modal');
    });
    el.openSettingsUserBtn.addEventListener('click', () => {
      byokFormDirty = false;
      loadSettings();
      loadByokConfig();
      openModal('settings-modal');
    });

    el.topbarShareBtn.addEventListener('click', () => {
      if (state.activeConversationId) openShareModalForConv(state.activeConversationId);
    });

    el.topbarExportBtn.addEventListener('click', () => {
      exportConversationMarkdown(el.topbarConvTitle.textContent, state.messages);
    });

    el.openDiffBtn.addEventListener('click', () => {
      if (state.activeDiff) openCodeFixModal(state.activeDiff);
    });

    document.querySelectorAll('.starter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.upload === 'true') {
          el.fileInput.click();
        } else if (btn.dataset.camera === 'true') {
          openCameraModal('photo');
        } else if (btn.dataset.tool) {
          setActiveTool(btn.dataset.tool);
          el.chatInput.focus();
        }
      });
    });

    // Composer & Tools
    el.plusToolsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = el.toolsPopover.classList.contains('hidden');
      closePopoversAndMenus();
      if (willOpen) {
        el.toolsPopover.classList.remove('hidden');
        el.plusToolsBtn.setAttribute('aria-expanded', 'true');
      }
    });

    document.querySelectorAll('.tool-menu-item[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setActiveTool(btn.dataset.tool);
        el.toolsPopover.classList.add('hidden');
        el.plusToolsBtn.setAttribute('aria-expanded', 'false');
        el.chatInput.focus();
      });
    });

    el.toolAttachBtn.addEventListener('click', () => {
      el.toolsPopover.classList.add('hidden');
      el.plusToolsBtn.setAttribute('aria-expanded', 'false');
      el.fileInput.click();
    });

    el.toolMediaBtn.addEventListener('click', () => {
      el.toolsPopover.classList.add('hidden');
      el.plusToolsBtn.setAttribute('aria-expanded', 'false');
      el.mediaInput.click();
    });

    el.toolCameraBtn.addEventListener('click', () => {
      el.toolsPopover.classList.add('hidden');
      el.plusToolsBtn.setAttribute('aria-expanded', 'false');
      openCameraModal('photo');
    });

    el.clearToolBtn.addEventListener('click', () => setActiveTool(''));

    el.fileInput.addEventListener('change', async (e) => {
      await processUploadedFiles(e.target.files);
      el.fileInput.value = '';
    });

    el.mediaInput.addEventListener('change', async (e) => {
      await processUploadedFiles(e.target.files);
      el.mediaInput.value = '';
    });

    el.nativeCameraInput.addEventListener('change', async (e) => {
      const files = e.target.files;
      if (files && files.length) {
        closeCameraModal();
        await processUploadedFiles(files);
      }
      el.nativeCameraInput.value = '';
    });

    // Camera Modal Controls
    document.querySelectorAll('.camera-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.camMode === 'video' ? 'video' : 'photo';
        if (nextMode === cameraState.mode && cameraState.stream && !cameraState.capturedFile) return;
        cameraState.mode = nextMode;
        document.querySelectorAll('.camera-tab').forEach((t) => {
          const active = t.dataset.camMode === nextMode;
          t.classList.toggle('active', active);
          t.setAttribute('aria-selected', String(active));
        });
        startCameraPreview();
      });
    });
    el.cameraSwitchBtn.addEventListener('click', () => {
      cameraState.facingMode = cameraState.facingMode === 'environment' ? 'user' : 'environment';
      startCameraPreview();
    });
    el.cameraShutterBtn.addEventListener('click', captureCameraPhoto);
    el.cameraRecStartBtn.addEventListener('click', startVideoRecording);
    el.cameraRecStopBtn.addEventListener('click', stopVideoRecording);
    el.cameraRetakeBtn.addEventListener('click', () => startCameraPreview());
    el.cameraUseBtn.addEventListener('click', useCapturedCameraMedia);
    el.cameraNativeFallbackBtn.addEventListener('click', () => {
      el.nativeCameraInput.click();
    });

    function toggleThinkingMode() {
      state.thinkingMode = !state.thinkingMode;
      el.thinkingModeBtn.classList.toggle('active', state.thinkingMode);
      el.thinkingModeBtn.setAttribute('aria-pressed', String(state.thinkingMode));
      syncOverflowControlStates();
    }

    function closeComposerOverflowMenu() {
      el.composerOverflowMenu?.classList.add('hidden');
      el.composerMoreBtn?.setAttribute('aria-expanded', 'false');
    }

    el.thinkingModeBtn.addEventListener('click', () => {
      toggleThinkingMode();
    });

    // Adaptive Composer Overflow Menu & Project Context Pill
    if (el.composerMoreBtn && el.composerOverflowMenu) {
      el.composerMoreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = el.composerOverflowMenu.classList.contains('hidden');
        closePopoversAndMenus();
        if (willOpen) {
          el.composerOverflowMenu.classList.remove('hidden');
          el.composerMoreBtn.setAttribute('aria-expanded', 'true');
          syncOverflowControlStates();
        }
      });
    }
    if (el.overflowThinkingBtn) {
      el.overflowThinkingBtn.addEventListener('click', () => {
        toggleThinkingMode();
      });
    }
    if (el.overflowMicBtn) {
      el.overflowMicBtn.addEventListener('click', () => {
        closeComposerOverflowMenu();
        toggleSpeechRecognition();
      });
    }
    if (el.overflowAttachBtn) {
      el.overflowAttachBtn.addEventListener('click', () => {
        closeComposerOverflowMenu();
        el.fileInput.click();
      });
    }
    if (el.overflowCameraBtn) {
      el.overflowCameraBtn.addEventListener('click', () => {
        closeComposerOverflowMenu();
        openCameraModal('photo');
      });
    }
    if (el.overflowWorkspaceBtn) {
      el.overflowWorkspaceBtn.addEventListener('click', () => {
        closeComposerOverflowMenu();
        enterWorkspaceView(state.activeWorkspaceProjectId);
      });
    }
    if (el.activeProjectOpenWsBtn) {
      el.activeProjectOpenWsBtn.addEventListener('click', () => {
        enterWorkspaceView(state.activeWorkspaceProjectId);
      });
    }
    if (el.activeProjectUnlinkBtn) {
      el.activeProjectUnlinkBtn.addEventListener('click', () => {
        setProjectChatContext('', '', '');
      });
    }

    // Workspace Navigation & Command Palette Triggers
    if (el.navWorkspaceBtn) {
      el.navWorkspaceBtn.addEventListener('click', () => enterWorkspaceView(state.activeWorkspaceProjectId));
    }
    if (el.topbarWorkspaceBtn) {
      el.topbarWorkspaceBtn.addEventListener('click', () => enterWorkspaceView(state.activeWorkspaceProjectId));
    }
    if (el.topbarCmdPaletteBtn) {
      el.topbarCmdPaletteBtn.addEventListener('click', () => {
        window.OcongWorkspace?.openCommandPalette?.();
      });
    }
    if (el.wsSidebarExpandBtn) {
      el.wsSidebarExpandBtn.addEventListener('click', () => toggleMainSidebar());
    }

    el.micBtn.addEventListener('click', toggleSpeechRecognition);
    el.sendBtn.addEventListener('click', () => sendChatMessage());
    el.retryRequestBtn.addEventListener('click', () => {
      if (state.isStreaming || state.isRetrying) return;
      if (state.lastFailedRequest) {
        if (state.lastFailedRequest.conversationId && !state.temporaryMode) {
          state.activeConversationId = state.lastFailedRequest.conversationId;
        }
        const retryContinueMsg = state.lastFailedRequest.continueAssistantMessage;
        if (retryContinueMsg && state.messages.includes(retryContinueMsg)) {
          sendChatMessage('', null, null, {
            continueAssistantMessage: retryContinueMsg
          });
          return;
        }
        state.attachments = state.lastFailedRequest.attachmentsCopy || [];
        setActiveTool(state.lastFailedRequest.tool || '');
        sendChatMessage(
          state.lastFailedRequest.promptText,
          state.lastFailedRequest.regenerateId || null,
          state.lastFailedRequest.editMessageId || null,
          {
            retryUserMessageId: state.lastFailedRequest.retryUserMessageId || null,
            failedAssistantMessageId: state.lastFailedRequest.failedAssistantMessageId || null
          }
        );
      }
    });

    el.chatInput.addEventListener('input', autoResizeTextarea);
    el.chatInput.addEventListener('paste', handleChatPaste);
    el.chatInput.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      const enterToSend = state.settings.preferences?.enterToSend !== false;
      if (e.key === 'Enter') {
        if ((enterToSend && !e.shiftKey) || (!enterToSend && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          sendChatMessage();
        }
      }
    });

    // Drag & Drop onto Main Chat
    const mainChat = document.querySelector('.main-chat');
    let dragCounter = 0;
    mainChat.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dragCounter++;
      el.dropOverlay.classList.remove('hidden');
    });
    mainChat.addEventListener('dragover', (e) => e.preventDefault());
    mainChat.addEventListener('dragleave', () => {
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) el.dropOverlay.classList.add('hidden');
    });
    mainChat.addEventListener('drop', async (e) => {
      e.preventDefault();
      dragCounter = 0;
      el.dropOverlay.classList.add('hidden');
      if (e.dataTransfer?.files?.length) {
        await processUploadedFiles(e.dataTransfer.files);
      }
    });

    // Chat Scroll & Scroll-to-Bottom Button
    el.chatScroll.addEventListener('scroll', () => {
      const distFromBottom = el.chatScroll.scrollHeight - el.chatScroll.scrollTop - el.chatScroll.clientHeight;
      state.userScrolledUp = distFromBottom > 120;
      el.scrollBottomBtn.classList.toggle('hidden', distFromBottom < 180);
    });
    el.scrollBottomBtn.addEventListener('click', () => {
      state.userScrolledUp = false;
      el.chatScroll.scrollTo({ top: el.chatScroll.scrollHeight, behavior: 'smooth' });
    });

    // Context Menu
    document.querySelectorAll('#conv-context-menu .context-item').forEach((btn) => {
      btn.addEventListener('click', () => handleConvContextAction(btn.dataset.action));
    });

    // Search Modal (Debounced)
    el.searchModalInput.addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => performSearch(e.target.value.trim()), 220);
    });

    // Diff Modal Tabs & Actions
    document.querySelectorAll('.diff-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchDiffTab(btn.dataset.diffTab));
    });
    el.diffCopyFixedBtn.addEventListener('click', async () => {
      if (!state.activeDiff?.fixed) return;
      await copyToClipboard(state.activeDiff.fixed);
      showToast('Kode hasil perbaikan disalin.', 'success');
    });
    el.diffDownloadFixedBtn.addEventListener('click', () => {
      if (!state.activeDiff?.fixed) return;
      const ext = LANG_EXT_MAP[state.activeDiff.lang] || 'txt';
      downloadTextFile(`ocong-fixed.${ext}`, state.activeDiff.fixed);
    });
    if (el.diffApplyAllBtn) {
      el.diffApplyAllBtn.addEventListener('click', async () => {
        if (!state.multiDiff?.onApply) return;
        await state.multiDiff.onApply(state.multiDiff.patches);
      });
    }
    if (el.diffApplySelectedBtn) {
      el.diffApplySelectedBtn.addEventListener('click', async () => {
        if (!state.multiDiff?.onApply) return;
        const selected = state.multiDiff.patches.filter((p) => p.selected !== false);
        if (selected.length === 0) {
          showToast('Pilih minimal 1 file untuk diterapkan.', 'error');
          return;
        }
        await state.multiDiff.onApply(selected);
      });
    }
    if (el.diffRejectBtn) {
      el.diffRejectBtn.addEventListener('click', async () => {
        if (state.multiDiff?.onReject) await state.multiDiff.onReject();
        closeModal('diff-modal');
      });
    }
    if (el.diffRollbackBtn) {
      el.diffRollbackBtn.addEventListener('click', async () => {
        if (state.multiDiff?.onRollback) await state.multiDiff.onRollback();
      });
    }

    // Settings Modal Tabs & Controls
    document.querySelectorAll('.settings-nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.settings-nav-btn').forEach((b) => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        });
        const tab = btn.dataset.settingsTab;
        document.querySelectorAll('.settings-panel').forEach((p) => p.classList.add('hidden'));
        $(`settings-tab-${tab}`).classList.remove('hidden');
      });
    });

    el.settingsThemeSelect.addEventListener('change', (e) => saveSettings({ theme: e.target.value }));
    el.settingsFontSize.addEventListener('change', (e) => saveSettings({ preferences: { fontSize: e.target.value } }));
    el.settingsCodeFontSize.addEventListener('change', (e) => {
      saveSettings({ preferences: { codeFontSize: e.target.value } });
      window.OcongWorkspace?.onCodeFontSizeChange?.(e.target.value);
    });
    el.settingsEnterSend.addEventListener('change', (e) => saveSettings({ preferences: { enterToSend: e.target.checked } }));

    // Account Tab: AI Language & Custom AI (BYOK) listeners
    if (el.settingsAiLangSelect) {
      el.settingsAiLangSelect.addEventListener('change', (e) => {
        const val = e.target.value;
        if (el.settingsAiLangCustom) {
          el.settingsAiLangCustom.classList.toggle('hidden', val !== '__custom__');
        }
        if (el.settingsAiLangMode) {
          el.settingsAiLangMode.value = val === 'automatic' ? 'auto' : 'fixed';
        }
        if (val !== '__custom__') {
          state.aiLanguage = val;
          syncPlaceholders();
          const aiLanguageMode = val === 'automatic' ? 'auto' : (el.settingsAiLangMode?.value || 'fixed');
          state.aiLanguageMode = aiLanguageMode;
          saveSettings({ aiLanguage: val, aiLanguageMode });
        }
      });
    }
    if (el.settingsAiLangCustom) {
      el.settingsAiLangCustom.addEventListener('input', () => {
        const customCode = el.settingsAiLangCustom.value.trim();
        if (el.settingsAiLangSelect?.value === '__custom__' && customCode) {
          state.aiLanguage = customCode;
          syncPlaceholders();
        }
      });
    }
    if (el.settingsAiLangMode) {
      el.settingsAiLangMode.addEventListener('change', () => {
        const selected = el.settingsAiLangSelect ? el.settingsAiLangSelect.value : 'automatic';
        if (selected === '__custom__') return;
        const prevLang = state.aiLanguage;
        const prevMode = state.aiLanguageMode;
        const desiredMode = el.settingsAiLangMode.value || 'fixed';
        if (selected === 'automatic' && desiredMode === 'fixed') {
          const resolved = window.OcongPlaceholders?.resolveUiLanguage?.('automatic') || 'id';
          const opts = Array.from(el.settingsAiLangSelect?.options || []);
          const nextLang = (resolved && resolved !== 'automatic' && resolved !== '__custom__' && opts.some((o) => o.value === resolved))
            ? resolved
            : (opts.some((o) => o.value === 'id') ? 'id' : (opts.find((o) => o.value && o.value !== 'automatic' && o.value !== '__custom__')?.value || 'id'));
          if (el.settingsAiLangSelect) el.settingsAiLangSelect.value = nextLang;
          if (el.settingsAiLangCustom) el.settingsAiLangCustom.classList.add('hidden');
          state.aiLanguage = nextLang;
          state.aiLanguageMode = 'fixed';
          syncPlaceholders();
          saveSettings({ aiLanguage: nextLang, aiLanguageMode: 'fixed' }, { prevAiLanguage: prevLang, prevAiLanguageMode: prevMode });
          return;
        }
        const aiLanguageMode = selected === 'automatic' ? 'auto' : desiredMode;
        state.aiLanguageMode = aiLanguageMode;
        saveSettings({ aiLanguage: selected, aiLanguageMode }, { prevAiLanguage: prevLang, prevAiLanguageMode: prevMode });
      });
    }
    if (el.saveAiLangBtn) {
      el.saveAiLangBtn.addEventListener('click', () => {
        const selected = el.settingsAiLangSelect ? el.settingsAiLangSelect.value : 'automatic';
        const customCode = el.settingsAiLangCustom ? el.settingsAiLangCustom.value.trim() : '';
        const aiLanguage = selected === '__custom__' ? (customCode || 'automatic') : selected;
        const prevLang = state.aiLanguage;
        const prevMode = state.aiLanguageMode;
        state.aiLanguage = aiLanguage;
        syncPlaceholders();
        const aiLanguageMode = aiLanguage === 'automatic' ? 'auto' : (el.settingsAiLangMode?.value || 'fixed');
        state.aiLanguageMode = aiLanguageMode;
        saveSettings({ aiLanguage, aiLanguageMode }, { prevAiLanguage: prevLang, prevAiLanguageMode: prevMode });
      });
    }
    if (el.byokProviderSelect) {
      el.byokProviderSelect.addEventListener('change', () => {
        byokFormDirty = true;
        byokModelsSeq++;
        syncByokProviderVisibility();
        state.byokModels = [];
        if (el.byokModelSelect) {
          syncSelectOptions(el.byokModelSelect, [], '', { allowEmpty: true });
          el.byokModelSelect.classList.add('hidden');
        }
        if (el.byokFetchModelsBtn) {
          el.byokFetchModelsBtn.disabled = false;
          if (el.byokFetchModelsBtn.dataset.origLabel) {
            el.byokFetchModelsBtn.textContent = el.byokFetchModelsBtn.dataset.origLabel;
          }
        }
      });
    }
    if (el.byokModelSelect) {
      el.byokModelSelect.addEventListener('change', (e) => {
        if (el.byokModelInput && e.target.value) {
          byokFormDirty = true;
          el.byokModelInput.value = e.target.value;
        }
      });
    }
    if (el.byokBaseUrlInput) {
      el.byokBaseUrlInput.addEventListener('input', () => { byokFormDirty = true; });
    }
    if (el.byokApiKeyInput) {
      el.byokApiKeyInput.addEventListener('input', () => { byokFormDirty = true; });
    }
    if (el.byokModelInput) {
      el.byokModelInput.addEventListener('input', () => {
        byokFormDirty = true;
        if (el.byokModelSelect && !el.byokModelSelect.classList.contains('hidden')) {
          const typed = el.byokModelInput.value.trim();
          const opts = Array.from(el.byokModelSelect.options || []);
          if (typed && opts.some((o) => o.value === typed)) {
            el.byokModelSelect.value = typed;
          } else {
            if (!opts.some((o) => o.value === '')) {
              const placeholder = document.createElement('option');
              placeholder.value = '';
              placeholder.textContent = '-- Pilih model dari daftar --';
              el.byokModelSelect.insertBefore(placeholder, el.byokModelSelect.firstChild);
            }
            el.byokModelSelect.value = '';
          }
        }
      });
    }
    if (el.byokToggleKeyVis) {
      el.byokToggleKeyVis.addEventListener('click', () => {
        if (!el.byokApiKeyInput) return;
        const nextShow = el.byokApiKeyInput.type === 'password';
        el.byokApiKeyInput.type = nextShow ? 'text' : 'password';
        el.byokToggleKeyVis.textContent = nextShow ? 'Tutup' : 'Lihat';
      });
    }
    if (el.byokEnabledToggle) {
      el.byokEnabledToggle.addEventListener('change', () => {
        saveByokConfig(el.byokEnabledToggle.checked);
      });
    }
    if (el.byokFetchModelsBtn) el.byokFetchModelsBtn.addEventListener('click', fetchByokModels);
    if (el.byokTestBtn) el.byokTestBtn.addEventListener('click', testByokConnection);
    if (el.byokSaveBtn) el.byokSaveBtn.addEventListener('click', () => saveByokConfig());
    if (el.byokDeleteBtn) el.byokDeleteBtn.addEventListener('click', deleteByokConfig);

    el.saveUsernameBtn.addEventListener('click', async () => {
      const username = el.settingsUsername.value.trim();
      if (!username) return;
      try {
        const data = await apiFetch('/api/account', {
          method: 'PATCH',
          body: JSON.stringify({ username })
        });
        persistUser(data.user);
        updateUserUI();
        showToast('Username diperbarui.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    el.changePasswordBtn.addEventListener('click', async () => {
      if (!el.pwNew.value) {
        showToast('Masukkan password baru dulu.', 'error');
        el.pwNew.focus();
        return;
      }
      try {
        const hasLocalPassword = state.user?.hasPassword !== false;
        const body = hasLocalPassword
          ? { currentPassword: el.pwCurrent.value, newPassword: el.pwNew.value }
          : { newPassword: el.pwNew.value };
        const data = await apiFetch('/api/account', {
          method: 'PATCH',
          body: JSON.stringify(body)
        });
        el.pwCurrent.value = '';
        el.pwNew.value = '';
        if (data?.token) {
          persistToken(data.token);
        }
        if (data?.user) {
          persistUser(data.user);
          updateUserUI();
        }
        showToast('Password berhasil disimpan. Kedua metode login kini siap digunakan.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    el.settingsLogoutBtn.addEventListener('click', async () => {
      closeModal('settings-modal');
      await apiFetch('/api/logout', { method: 'POST' }).catch(() => {});
      await window.OcongHybrid?.auth?.logout?.();
      handleForceLogout();
    });

    const handleDeleteAccount = () => {
      showConfirm('Hapus Akun Permanen?', 'Semua percakapan, memory, dan data akun lu akan dihapus selamanya.', async () => {
        try {
          await apiFetch('/api/account', { method: 'DELETE' });
          await window.OcongHybrid?.auth?.logout?.();
          closeModal('settings-modal');
          handleForceLogout('Akun lu sudah dihapus.');
        } catch (err) {
          showToast(err.message || 'Gagal menghapus akun.', 'error');
        }
      });
    };
    el.deleteAccountBtn.addEventListener('click', handleDeleteAccount);
    el.privacyDeleteAccountBtn.addEventListener('click', handleDeleteAccount);

    const handleClearAllHistory = () => {
      showConfirm('Hapus Semua Riwayat?', 'Semua percakapan lu bakal dihapus permanen.', async () => {
        try {
          await apiFetch('/api/conversations', { method: 'DELETE' });
          startNewChat(false);
          await loadConversations(true);
          showToast('Semua riwayat obrolan dibersihkan.', 'success');
        } catch (err) {
          showToast(err.message || 'Gagal menghapus riwayat obrolan.', 'error');
        }
      });
    };
    el.clearHistoryBtn.addEventListener('click', handleClearAllHistory);
    el.privacyDeleteConvsBtn.addEventListener('click', handleClearAllHistory);

    el.exportAllBtn.addEventListener('click', async () => {
      try {
        const data = await apiFetch('/api/conversations?limit=50&archived=all');
        downloadTextFile('chat-ocong-export.json', JSON.stringify(data.conversations || [], null, 2));
        showToast('Riwayat diexport ke JSON.', 'success');
      } catch (err) {
        showToast(err.message || 'Gagal mengexport riwayat.', 'error');
      }
    });

    el.privacyOpenMemoryBtn.addEventListener('click', () => {
      closeModal('settings-modal');
      loadMemories();
      openModal('memory-modal');
    });

    // Admin Portal Controls
    if (el.topbarBackAdminBtn) {
      el.topbarBackAdminBtn.addEventListener('click', () => {
        if (state.user?.isAdminSession) enterAdminPortal();
      });
    }
    if (el.adminRefreshBtn) {
      el.adminRefreshBtn.addEventListener('click', () => loadAdminDatabase(adminPortalState.searchQuery));
    }
    if (el.adminOpenChatBtn) {
      el.adminOpenChatBtn.addEventListener('click', () => enterAuthenticatedApp());
    }
    if (el.adminLogoutBtn) {
      el.adminLogoutBtn.addEventListener('click', async () => {
        await apiFetch('/api/logout', { method: 'POST' }).catch(() => {});
        await window.OcongHybrid?.auth?.logout?.();
        handleForceLogout();
      });
    }
    document.querySelectorAll('.admin-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.dataset.adminTab === 'users' ? 'users' : 'payments';
        adminPortalState.activeTab = nextTab;
        document.querySelectorAll('.admin-tab').forEach((t) => {
          const active = t.dataset.adminTab === nextTab;
          t.classList.toggle('active', active);
          t.setAttribute('aria-selected', String(active));
        });
        if (el.adminTabPayments) el.adminTabPayments.classList.toggle('hidden', nextTab !== 'payments');
        if (el.adminTabUsers) el.adminTabUsers.classList.toggle('hidden', nextTab !== 'users');
      });
    });
    let adminSearchTimer = null;
    if (el.adminUsersSearch) {
      el.adminUsersSearch.addEventListener('input', (e) => {
        clearTimeout(adminSearchTimer);
        const val = e.target.value.trim();
        adminSearchTimer = setTimeout(() => loadAdminDatabase(val, { page: 1 }), 250);
      });
    }
    if (el.adminUsersSort) {
      el.adminUsersSort.addEventListener('change', (e) => {
        loadAdminDatabase(adminPortalState.searchQuery, { sort: e.target.value, page: 1 });
      });
    }
    document.querySelectorAll('.admin-filter-chip[data-admin-filter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        loadAdminDatabase(adminPortalState.searchQuery, {
          filter: chip.dataset.adminFilter || 'all',
          page: 1
        });
      });
    });
    if (el.adminResetFiltersBtn) {
      el.adminResetFiltersBtn.addEventListener('click', () => {
        if (el.adminUsersSearch) el.adminUsersSearch.value = '';
        loadAdminDatabase('', { filter: 'all', sort: 'newest', page: 1 });
      });
    }
    if (el.adminUsersPrevBtn) {
      el.adminUsersPrevBtn.addEventListener('click', () => {
        if (adminPortalState.page > 1) {
          loadAdminDatabase(adminPortalState.searchQuery, { page: adminPortalState.page - 1 });
        }
      });
    }
    if (el.adminUsersNextBtn) {
      el.adminUsersNextBtn.addEventListener('click', () => {
        if (adminPortalState.page < adminPortalState.totalPages) {
          loadAdminDatabase(adminPortalState.searchQuery, { page: adminPortalState.page + 1 });
        }
      });
    }

    // Memory Modal
    el.memoryForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const content = el.memoryInput.value.trim();
      const category = el.memoryCategory.value;
      if (!content) return;
      try {
        await apiFetch('/api/memory', {
          method: 'POST',
          body: JSON.stringify({ content, category })
        });
        el.memoryInput.value = '';
        await loadMemories();
        showToast('Memory ditambahkan.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    el.clearMemoryBtn.addEventListener('click', () => {
      showConfirm('Hapus Semua Memory?', 'Semua preferensi yang diingat Ocong AI bakal dihapus.', async () => {
        try {
          await apiFetch('/api/memory', { method: 'DELETE' });
          await loadMemories();
          showToast('Semua memory dihapus.', 'success');
        } catch (err) {
          showToast(err.message || 'Gagal menghapus semua memory.', 'error');
        }
      });
    });

    // Share Modal
    el.copyShareUrlBtn.addEventListener('click', async () => {
      await copyToClipboard(el.shareUrlInput.value);
      showToast('Tautan disalin.', 'success');
    });
    el.revokeShareBtn.addEventListener('click', async () => {
      const convId = el.shareUrlInput.dataset.convId;
      if (!convId) return;
      try {
        await apiFetch(`/api/conversations/${encodeURIComponent(convId)}/share`, { method: 'DELETE' });
        closeModal('share-modal');
        showToast('Tautan share dicabut.', 'success');
      } catch (err) {
        showToast(err.message || 'Gagal mencabut tautan share.', 'error');
      }
    });

    // Modal Close Buttons & Backdrop Click
    document.querySelectorAll('.modal-close').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      let pointerDownTarget = null;
      backdrop.addEventListener('pointerdown', (e) => {
        pointerDownTarget = e.target;
      });
      backdrop.addEventListener('pointercancel', () => {
        pointerDownTarget = null;
      });
      backdrop.addEventListener('click', (e) => {
        if (lastDismissedBackdropTarget === backdrop) {
          lastDismissedBackdropTarget = null;
          pointerDownTarget = null;
          return;
        }
        const startedInsideContent = pointerDownTarget !== null && pointerDownTarget !== backdrop;
        pointerDownTarget = null;
        if (e.target === backdrop && !startedInsideContent) closeModal(backdrop.id);
      });
    });

    // Global Outside Click (Popover, Overflow Menu & Context Menu)
    document.addEventListener('click', (e) => {
      if (!el.toolsPopover.contains(e.target) && !el.plusToolsBtn?.contains(e.target)) {
        el.toolsPopover.classList.add('hidden');
        el.plusToolsBtn?.setAttribute('aria-expanded', 'false');
      }
      if (el.composerOverflowMenu && !el.composerOverflowMenu.contains(e.target) && !el.composerMoreBtn?.contains(e.target)) {
        el.composerOverflowMenu.classList.add('hidden');
        el.composerMoreBtn?.setAttribute('aria-expanded', 'false');
      }
      if (!el.convContextMenu.contains(e.target) && !el.convContextMenu.classList.contains('hidden')) {
        el.convContextMenu.classList.add('hidden');
        activeConvMenuAnchor?.setAttribute?.('aria-expanded', 'false');
        activeConvMenuAnchor = null;
      }
    });
    window.addEventListener('resize', () => closePopoversAndMenus({ exceptCustomSelect: true }), { passive: true });
    window.addEventListener('blur', () => {
      if (document.activeElement?.tagName === 'IFRAME') {
        closePopoversAndMenus();
      }
    });

    // Keyboard Shortcuts
    document.addEventListener('keydown', (e) => {
      const isCtrlOrCmd = e.ctrlKey || e.metaKey;

      if (e.key === 'Escape' && !e.isComposing && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (e.__ocongEscapeHandled) return;
        if (closePopoversAndMenus() || closeTopModal()) {
          e.__ocongEscapeHandled = true;
          e.preventDefault();
          return;
        }
        if (el.appShell?.classList.contains('mobile-sidebar-open')) {
          closeMobileSidebar();
          e.__ocongEscapeHandled = true;
          e.preventDefault();
        }
        return;
      }

      if (isCtrlOrCmd && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        if (state.user) {
          window.OcongWorkspace?.openCommandPalette?.();
        }
        return;
      }

      if (isCtrlOrCmd && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (state.user) {
          openModal('search-modal');
          el.searchModalInput.value = '';
          performSearch('');
          setTimeout(() => el.searchModalInput.focus(), 40);
        }
        return;
      }

      if (isCtrlOrCmd && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        if (state.user) {
          const wsVisible = !$('workspace-shell')?.classList?.contains('hidden');
          if (wsVisible && window.OcongWorkspace?.openGoToSymbol) {
            window.OcongWorkspace.openGoToSymbol();
          } else {
            leaveWorkspaceView();
            startNewChat(false);
          }
        }
      }
    });
  }

  window.ChatOcongBridge = {
    apiFetch,
    apiUrl,
    getState: () => state,
    getToken: () => state.token,
    isAuthenticated: () => Boolean(state.isAuthenticated || state.token || (isHybridCookieMode() && state.user)),
    getUser: () => state.user,
    isByokActive: isByokCurrentlyActive,
    getByokConfig: () => state.byokConfig,
    getTheme: () => (state.settings?.theme === 'light' ? 'light' : 'dark'),
    getPlaceholder: getLocalizedPlaceholder,
    syncPlaceholders,
    showToast,
    showConfirm,
    showPrompt,
    openModal,
    closeModal,
    closePopoversAndMenus,
    syncSelectOptions,
    enhanceCustomSelects,
    closeActiveCustomSelect,
    openFeatureView,
    openPremiumModal,
    openCodeFixModal,
    openMultiFileDiffModal,
    startNewChat: (temporary = false) => {
      leaveWorkspaceView();
      startNewChat(temporary);
    },
    selectConversation: async (convId) => {
      leaveWorkspaceView();
      await selectConversation(convId);
    },
    loadConversations,
    renderMarkdownToElement,
    computeLineDiff,
    downloadTextFile,
    copyToClipboard,
    saveSettings,
    syncCodeFontSize: (px, opts = {}) => {
      const num = Math.min(20, Math.max(11, parseInt(px, 10) || 13));
      const val = `${num}px`;
      if (!state.settings.preferences) state.settings.preferences = {};
      state.settings.preferences.codeFontSize = val;
      document.documentElement.style.setProperty('--code-font-size', val);
      if (el.settingsCodeFontSize) {
        const hasOpt = Array.from(el.settingsCodeFontSize.options).some((o) => o.value === val);
        if (hasOpt) el.settingsCodeFontSize.value = val;
      }
      if (opts.persist && state.user) {
        saveSettings({ preferences: { codeFontSize: val } }, { silent: true });
      }
    },
    enterAdminPortal,
    enterWorkspaceView,
    leaveWorkspaceView,
    toggleMainSidebar,
    setProjectChatContext,
    openSearchModal: () => {
      if (!state.user) return;
      openModal('search-modal');
      el.searchModalInput.value = '';
      performSearch('');
      setTimeout(() => el.searchModalInput.focus(), 40);
    },
    focusChatInput: (text = '') => {
      leaveWorkspaceView();
      if (text) {
        el.chatInput.value = text;
        autoResizeTextarea();
      }
      el.chatInput.focus();
    },
    handleChatPaste,
    extractClipboardFiles,
    processUploadedFiles,
    loadSharedConversation,
    handleHardwareBack: () => {
      if (closeActiveCustomSelect?.({ restoreFocus: false })) return true;
      if (closePopoversAndMenus?.()) return true;
      if (closeTopModal?.()) return true;
      if (window.OcongPlugins?.isEcosystemOpen?.()) {
        window.OcongPlugins.closeEcosystemViews?.();
        return true;
      }
      if (el.workspaceShell && !el.workspaceShell.classList.contains('hidden')) {
        if (window.OcongWorkspace?.exitPreviewFullscreenIfActive?.()) return true;
        if (window.OcongWorkspace?.exitFocusModeIfActive?.()) return true;
        leaveWorkspaceView();
        return true;
      }
      if (el.appShell && el.appShell.classList.contains('mobile-sidebar-open')) {
        closeMobileSidebar();
        return true;
      }
      return false;
    }
  };

  // Initialize
  syncBrandLogoAssets();
  bindEvents();
  enhanceCustomSelects(document);
  syncPlaceholders();
  bootstrapSession();
})();
