import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const FRONTEND_DIR = path.join(ROOT, 'chat-ocong', 'frontend');
const INDEX_HTML = fs.readFileSync(path.join(FRONTEND_DIR, 'index.html'), 'utf8');
const STYLE_CSS = fs.readFileSync(path.join(FRONTEND_DIR, 'style.css'), 'utf8');
const WORKSPACE_JS = fs.readFileSync(path.join(FRONTEND_DIR, 'workspace.js'), 'utf8');

// ---------------------------------------------------------------------------
// Minimal Realistic DOM / EventTarget Harness for workspace.js VM Execution
// ---------------------------------------------------------------------------

class MiniClassList {
  constructor(initial = []) {
    this._set = new Set(initial.filter(Boolean));
  }
  add(...tokens) {
    for (const t of tokens) if (t) this._set.add(t);
  }
  remove(...tokens) {
    for (const t of tokens) this._set.delete(t);
  }
  toggle(token, force) {
    if (force === true) {
      this._set.add(token);
      return true;
    }
    if (force === false) {
      this._set.delete(token);
      return false;
    }
    if (this._set.has(token)) {
      this._set.delete(token);
      return false;
    }
    this._set.add(token);
    return true;
  }
  contains(token) {
    return this._set.has(token);
  }
  toString() {
    return Array.from(this._set).join(' ');
  }
}

class MiniEventTarget {
  constructor() {
    this._listeners = new Map();
  }
  addEventListener(type, listener, opts) {
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
    const signal = typeof opts === 'object' && opts ? opts.signal : undefined;
    if (signal?.aborted) return;

    const list = this._listeners.get(type) || [];
    const entry = { listener, capture };
    list.push(entry);
    this._listeners.set(type, list);

    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', () => {
        this.removeEventListener(type, listener, capture);
      }, { once: true });
    }
  }
  removeEventListener(type, listener, opts) {
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
    const list = this._listeners.get(type);
    if (!list) return;
    this._listeners.set(
      type,
      list.filter((e) => !(e.listener === listener && e.capture === capture))
    );
  }
  listenerCount(type) {
    return (this._listeners.get(type) || []).length;
  }
  dispatchEvent(event) {
    if (!event || typeof event !== 'object') return true;
    event.target = event.target || this;
    event.currentTarget = this;
    let stopped = false;
    event.stopPropagation = () => { stopped = true; };
    event.preventDefault = () => { event.defaultPrevented = true; };

    const list = [...(this._listeners.get(event.type) || [])];
    // Capture phase first, then bubble phase
    for (const phaseCapture of [true, false]) {
      for (const entry of list) {
        if (entry.capture !== phaseCapture) continue;
        entry.listener.call(this, event);
        if (stopped) return !event.defaultPrevented;
      }
    }
    return !event.defaultPrevented;
  }
}

class MiniElement extends MiniEventTarget {
  constructor(tagName, id = '', classes = [], attrs = {}) {
    super();
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.classList = new MiniClassList(classes);
    this.dataset = {};
    this._attrs = { ...attrs };
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith('data-')) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[camel] = v;
      }
    }
    this.children = [];
    this.parentNode = null;
    this.value = '';
    this.checked = true;
    this.disabled = false;
    this.textContent = '';
    this._innerHTML = '';
    this.isConnected = true;
    this.style = {
      _props: {},
      setProperty: (k, v) => { this.style._props[k] = v; },
      getPropertyValue: (k) => this.style._props[k] || ''
    };
    this.contentWindow = { postMessage: () => {} };
  }
  get innerHTML() {
    return this._innerHTML;
  }
  set innerHTML(val) {
    this._innerHTML = String(val || '');
    if (this._innerHTML === '') this.children = [];
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...nodes) {
    nodes.forEach((n) => this.appendChild(n));
  }
  remove() {
    if (this.parentNode) {
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode = null;
    }
  }
  setAttribute(k, v) {
    this._attrs[k] = String(v);
    if (k === 'id') this.id = String(v);
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      this.dataset[camel] = String(v);
    }
  }
  getAttribute(k) {
    return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null;
  }
  hasAttribute(k) {
    return Object.prototype.hasOwnProperty.call(this._attrs, k);
  }
  removeAttribute(k) {
    delete this._attrs[k];
  }
  getBoundingClientRect() {
    return { width: 1280, height: 800, top: 0, left: 0 };
  }
  focus() {
    if (this._doc) this._doc.activeElement = this;
  }
  blur() {
    if (this._doc && this._doc.activeElement === this) {
      this._doc.activeElement = this._doc.body;
    }
  }
  click() {
    this.dispatchEvent({ type: 'click', target: this });
  }
  setSelectionRange() {}
}

function createWorkspaceTestHarness({ savedLayout = 'split', fetchImpl = null, innerWidth = 1440 } = {}) {
  const byId = new Map();
  const doc = new MiniEventTarget();
  doc.readyState = 'complete';
  doc.body = new MiniElement('body', '', []);
  doc.body._doc = doc;
  doc.activeElement = doc.body;

  const reg = (tag, id, classes = [], attrs = {}) => {
    const el = new MiniElement(tag, id, classes, attrs);
    el._doc = doc;
    if (id) byId.set(id, el);
    return el;
  };

  // Core workspace & modal elements referenced by workspace.js
  const wsShell = reg('section', 'workspace-shell', ['workspace-shell', 'hidden']);
  const wsBody = reg('div', 'ws-body', ['workspace-body'], { 'data-layout': 'split', 'data-active-pane': 'editor' });
  const previewStage = reg('div', 'ws-preview-stage', ['ws-preview-stage'], { 'data-viewport': 'desktop' });
  const previewWrap = reg('div', 'ws-preview-frame-wrap', ['ws-preview-frame-wrap']);
  const iframe = reg('iframe', 'live-preview-iframe', [], { sandbox: 'allow-scripts allow-forms' });
  previewWrap.appendChild(iframe);
  previewStage.appendChild(previewWrap);

  const wbPreview = reg('div', 'ws-wb-preview', ['ws-wb-panel']);
  const wbAgent = reg('div', 'ws-wb-agent', ['ws-wb-panel', 'hidden']);
  const wbChat = reg('div', 'ws-wb-chat', ['ws-wb-panel', 'hidden']);
  const phpQueryWrap = reg('div', 'ws-php-query-wrap', ['ws-php-query-wrap', 'hidden']);
  const phpQueryInput = reg('input', 'ws-php-query', ['ws-php-query-input']);
  const consolePanel = reg('div', 'ws-preview-console-panel', ['ws-preview-console-panel']);
  const modalCmd = reg('div', 'command-palette-modal', ['modal-backdrop', 'hidden']);

  const layoutBtns = [
    reg('button', '', ['ws-layout-btn'], { 'data-ws-layout': 'editor' }),
    reg('button', '', ['ws-layout-btn', 'active'], { 'data-ws-layout': 'split' }),
    reg('button', '', ['ws-layout-btn'], { 'data-ws-layout': 'preview' }),
    reg('button', '', ['ws-layout-btn'], { 'data-ws-layout': 'focus' })
  ];
  const wbSubtabs = [
    reg('button', '', ['ws-subtab', 'active'], { 'data-ws-wb': 'preview' }),
    reg('button', '', ['ws-subtab'], { 'data-ws-wb': 'agent' }),
    reg('button', '', ['ws-subtab'], { 'data-ws-wb': 'chat' })
  ];
  const exSubtabs = [
    reg('button', '', ['ws-subtab', 'active'], { 'data-ws-ex': 'files' }),
    reg('button', '', ['ws-subtab'], { 'data-ws-ex': 'intel' }),
    reg('button', '', ['ws-subtab'], { 'data-ws-ex': 'memory' }),
    reg('button', '', ['ws-subtab'], { 'data-ws-ex': 'history' })
  ];
  const vpBtns = [
    reg('button', '', ['ws-vp-btn', 'active'], { 'data-vp': 'desktop' }),
    reg('button', '', ['ws-vp-btn'], { 'data-vp': 'mobile' }),
    reg('button', '', ['ws-vp-btn'], { 'data-vp': 'responsive' })
  ];
  const consoleTabs = [
    reg('button', 'ws-console-tab-terminal', ['ws-console-tab', 'active'], { 'data-ws-console-tab': 'terminal' }),
    reg('button', 'ws-console-tab-errors', ['ws-console-tab'], { 'data-ws-console-tab': 'errors' })
  ];

  // Register other DOM nodes touched by workspace.js
  for (const id of [
    'ws-enter-preview-only-btn', 'ws-toggle-preview-btn', 'ws-cmd-palette-btn',
    'ws-back-chat-btn', 'ws-upgrade-btn', 'ws-project-select', 'ws-new-project-btn',
    'ws-rename-project-btn', 'ws-delete-project-btn', 'ws-import-zip-btn',
    'ws-empty-import-zip-btn', 'ws-zip-input', 'ws-export-zip-btn',
    'ws-new-file-btn', 'ws-empty-new-file-btn', 'ws-new-folder-btn', 'ws-refresh-files-btn',
    'ws-file-tree', 'ws-editor-tabs', 'ws-editor-empty', 'cm-editor-host', 'ws-fallback-editor',
    'ws-file-breadcrumb', 'ws-unsaved-badge', 'ws-file-lang-badge', 'ws-autosave-toggle',
    'ws-save-file-btn', 'ws-find-replace-btn', 'ws-copy-file-btn', 'ws-download-file-btn',
    'ws-entry-file-btn', 'ws-preview-entry', 'ws-php-run-btn', 'ws-preview-refresh-btn',
    'ws-preview-console', 'ws-preview-console-clear', 'ws-runtime-err-count',
    'ws-terminal-pane', 'ws-runtime-errors-pane', 'ws-terminal-output', 'ws-terminal-form',
    'ws-terminal-input', 'ws-terminal-cwd', 'ws-terminal-exit', 'ws-terminal-prompt-label',
    'ws-terminal-stop-btn', 'ws-terminal-clear-btn', 'ws-terminal-restart-btn',
    'ws-terminal-max-btn', 'ws-agent-steps', 'ws-agent-input', 'ws-agent-start-btn',
    'ws-agent-stop-btn', 'ws-agent-retry-btn', 'ws-agent-rollback-btn', 'ws-agent-logs',
    'ws-agent-usage', 'ws-chat-open-main-btn', 'ws-chat-prompt', 'cmd-palette-input',
    'cmd-palette-list', 'ws-resizer-left', 'ws-resizer-right', 'ws-resizer-console',
    'ws-free-gate', 'ws-ex-files', 'ws-ex-intel', 'ws-ex-memory', 'ws-ex-history',
    'ws-pane-explorer', 'ws-pane-editor', 'ws-pane-workbench'
  ]) {
    if (!byId.has(id)) reg('div', id);
  }

  doc.getElementById = (id) => byId.get(id) || null;
  doc.createElement = (tag) => {
    const el = new MiniElement(tag);
    el._doc = doc;
    if (el.tagName === 'IFRAME') {
      Object.defineProperty(el, 'src', {
        get: () => el.getAttribute('src') || '',
        set: (v) => { el.setAttribute('src', v); }
      });
    }
    return el;
  };
  doc.createDocumentFragment = () => reg('fragment', '');
  doc.querySelector = (sel) => {
    if (sel === '.workspace-body') return wsBody;
    if (sel === '.ws-preview-stage') return previewStage;
    if (sel === '.ws-subtab[data-ws-wb].active') {
      return wbSubtabs.find((b) => b.classList.contains('active')) || null;
    }
    return null;
  };
  doc.querySelectorAll = (sel) => {
    if (sel === '.ws-layout-btn[data-ws-layout]') return layoutBtns;
    if (sel === '.ws-subtab[data-ws-wb]') return wbSubtabs;
    if (sel === '.ws-subtab[data-ws-ex]') return exSubtabs;
    if (sel === '.ws-vp-btn') return vpBtns;
    if (sel === '.ws-console-tab[data-ws-console-tab]') return consoleTabs;
    if (sel === '.ws-mobile-tab') return [];
    if (sel === '.modal-backdrop') return [modalCmd];
    return [];
  };

  const storageMap = new Map([['ocong_ws_layout', savedLayout]]);
  const localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k)
  };

  const win = new MiniEventTarget();
  win.innerWidth = innerWidth;
  win.location = { origin: 'https://chat-ocongai.netlify.app', href: 'https://chat-ocongai.netlify.app/' };
  win.document = doc;
  win.localStorage = localStorage;
  win.AbortController = AbortController;
  win.requestAnimationFrame = (cb) => {
    if (typeof cb === 'function') cb();
    return 1;
  };
  win.cancelAnimationFrame = () => {};
  win.getSelection = () => ({ toString: () => '' });

  let editorContent = '<h1>Hello</h1>';
  const cmEditor = {
    view: {
      focusCalls: 0,
      measureCalls: 0,
      focus() { this.focusCalls += 1; },
      requestMeasure() { this.measureCalls += 1; }
    },
    getValue: () => editorContent,
    setValue: (v) => { editorContent = String(v || ''); },
    setLanguage: () => {},
    setTheme: () => {},
    setReadOnly: () => {},
    openSearch: () => {}
  };
  win.OcongCodeMirror = {
    createEditor: () => cmEditor
  };

  const apiRequests = [];
  const defaultFetch = async (url, init = {}) => {
    apiRequests.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
    if (fetchImpl) return fetchImpl(url, init);
    if (String(url).includes('/preview-frame')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, frameUrl: '/api/preview/frame/test-frame-1' })
      };
    }
    if (String(url).includes('/php-preview')) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          ok: true,
          html: '<main><h1>PHP Kasir</h1><form method="POST"><button type="submit">Bayar</button></form></main>',
          entryPath: 'index.php',
          query: 'page=1'
        })
      };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({})
    };
  };

  const bridgeUser = { id: 'u-1', email: 'coder@test.dev', plan: 'pro' };
  const sampleProject = { id: 'proj-1', name: 'Kasir Web', entry_file: 'index.html', file_count: 3 };
  const sampleFiles = [
    { id: 'f1', path: 'index.html', language: 'html', content: '<!DOCTYPE html><html><head><link rel="stylesheet" href="style.css"></head><body><h1>Kasir</h1><div style="height:2400px">Scrollable</div><script src="app.js"></script></body></html>' },
    { id: 'f2', path: 'style.css', language: 'css', content: 'body { margin: 0; overflow-y: auto; }' },
    { id: 'f3', path: 'app.js', language: 'javascript', content: 'console.log("ready");' },
    { id: 'f4', path: 'index.php', language: 'php', content: '<?php echo "PHP Ready"; ?>' }
  ];

  win.ChatOcongBridge = {
    getUser: () => bridgeUser,
    getToken: () => 'jwt-test-token',
    getTheme: () => 'dark',
    apiUrl: (p) => `https://api.chat-ocong.test${p}`,
    apiFetch: async (p) => {
      if (p === '/api/projects') return { projects: [sampleProject] };
      if (p === `/api/projects/${sampleProject.id}`) return { project: sampleProject, files: sampleFiles, memory: {} };
      if (p.endsWith('/index')) return { index: null };
      if (p.endsWith('/memory')) return { memory: {} };
      if (p.endsWith('/checkpoints')) return { checkpoints: [] };
      if (p.endsWith('/agent-runs')) return { runs: [] };
      if (p.endsWith('/conversations')) return { conversations: [] };
      if (p.includes('/terminal/session')) return { sessionId: 'term-1', transport: 'http', cwd: '.' };
      return {};
    },
    setProjectChatContext: () => {},
    showToast: () => {},
    openModal: (id) => byId.get(id)?.classList.remove('hidden'),
    closeModal: (id) => byId.get(id)?.classList.add('hidden'),
    leaveWorkspaceView: () => wsShell.classList.add('hidden'),
    enterWorkspaceView: () => wsShell.classList.remove('hidden'),
    toggleMainSidebar: () => {}
  };

  const sandbox = {
    window: win,
    document: doc,
    localStorage,
    fetch: defaultFetch,
    URL,
    URLSearchParams,
    AbortController,
    requestAnimationFrame: win.requestAnimationFrame,
    cancelAnimationFrame: win.cancelAnimationFrame,
    setTimeout,
    clearTimeout,
    console
  };
  sandbox.self = sandbox;

  vm.runInNewContext(WORKSPACE_JS, sandbox, { filename: 'workspace.js' });

  return {
    win,
    doc,
    byId,
    wsShell,
    wsBody,
    previewStage,
    previewWrap,
    wbPreview,
    wbAgent,
    wbChat,
    phpQueryWrap,
    phpQueryInput,
    consolePanel,
    modalCmd,
    layoutBtns,
    wbSubtabs,
    vpBtns,
    storageMap,
    apiRequests,
    cmEditor,
    getIframe: () => byId.get('live-preview-iframe') || previewWrap.children.find((c) => c.id === 'live-preview-iframe')
  };
}

// ===========================================================================
// TESTS
// ===========================================================================

test('1 & 2. Fullscreen CSS & HTML: 100vw x 100dvh, zero borders/toolbars, and zero exit buttons/badges', () => {
  // No exit button, icon, ESC badge, or "Keluar Preview" anywhere in frontend files
  assert.equal(/ws-exit-preview-btn/i.test(INDEX_HTML), false);
  assert.equal(/Keluar Preview/i.test(INDEX_HTML), false);
  assert.equal(/Keluar dari Preview Only/i.test(INDEX_HTML), false);
  assert.equal(/ws-exit-preview-btn/i.test(STYLE_CSS), false);
  assert.equal(/ws-exit-preview-btn/i.test(WORKSPACE_JS), false);

  // Clean fullscreen viewport sizing rules
  const fsBlockMatch = STYLE_CSS.match(/\.workspace-shell\.ws-preview-fullscreen:not\(\.hidden\)\s*\{([^}]+)\}/);
  assert.ok(fsBlockMatch, 'Fullscreen CSS block must exist');
  const fsBlock = fsBlockMatch[1];
  assert.match(fsBlock, /position:\s*fixed;/);
  assert.match(fsBlock, /inset:\s*0;/);
  assert.match(fsBlock, /width:\s*100vw;/);
  assert.match(fsBlock, /height:\s*100dvh;/);
  assert.match(fsBlock, /max-width:\s*100vw;/);
  assert.match(fsBlock, /max-height:\s*100dvh;/);
  assert.match(fsBlock, /margin:\s*0;/);
  assert.match(fsBlock, /padding:\s*0;/);
  assert.match(fsBlock, /border:\s*none;/);
  assert.match(fsBlock, /border-radius:\s*0;/);

  // All non-preview workspace chrome must be hidden in fullscreen
  for (const selector of [
    '.workspace-topbar',
    '.ws-free-gate',
    '.ws-mobile-tabs',
    '#ws-pane-explorer',
    '#ws-resizer-left',
    '#ws-pane-editor',
    '#ws-resizer-right',
    '#ws-pane-workbench > .ws-subtabs',
    '#ws-wb-agent',
    '#ws-wb-chat',
    '#ws-wb-preview > .ws-preview-toolbar',
    '#ws-php-query-wrap',
    '#ws-resizer-console',
    '#ws-preview-console-panel'
  ]) {
    assert.ok(
      STYLE_CSS.includes(`.workspace-shell.ws-preview-fullscreen ${selector}`),
      `Expected fullscreen CSS to hide ${selector}`
    );
  }

  // Mobile/responsive media query must not override fullscreen workbench visibility
  assert.ok(
    STYLE_CSS.includes('.workspace-shell:not(.ws-preview-fullscreen) .workspace-body[data-active-pane="editor"] #ws-pane-workbench'),
    'Mobile pane hiding rule must be scoped with :not(.ws-preview-fullscreen)'
  );
  // Instant transition (no width animation lag into fullscreen)
  assert.match(STYLE_CSS, /\.workspace-shell\.ws-preview-fullscreen \.ws-preview-frame-wrap[\s\S]*?transition:\s*none;/);
});

test('3 & 4. Escape exits fullscreen Preview from parent & restores exact previous layout, workbench tab, viewport, and terminal state', async () => {
  const h = createWorkspaceTestHarness({ savedLayout: 'editor' });
  h.wsShell.classList.remove('hidden');
  await h.win.OcongWorkspace.open('proj-1');

  // Set user workspace state before entering Preview:
  // - Layout: editor
  // - Workbench tab: agent
  // - Viewport: mobile
  // - Terminal panel: maximized
  h.wbSubtabs.find((b) => b.dataset.wsWb === 'agent').click();
  h.vpBtns.find((b) => b.dataset.vp === 'mobile').click();
  h.byId.get('ws-terminal-max-btn').click();
  assert.equal(h.wsBody.getAttribute('data-layout'), 'editor');
  assert.equal(h.previewStage.getAttribute('data-viewport'), 'mobile');
  assert.equal(h.consolePanel.classList.contains('is-maximized'), true);

  // Enter Preview via Fullscreen button
  h.byId.get('ws-enter-preview-only-btn').click();
  assert.equal(h.wsShell.classList.contains('ws-preview-fullscreen'), true);
  assert.equal(h.wsBody.getAttribute('data-layout'), 'preview');
  assert.equal(h.wbSubtabs.find((b) => b.dataset.wsWb === 'preview').classList.contains('active'), true);

  // Press Escape while a modal IS open -> must NOT exit Preview
  h.modalCmd.classList.remove('hidden');
  h.doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.equal(h.wsShell.classList.contains('ws-preview-fullscreen'), true, 'Escape should not exit Preview while modal is open');

  // Close modal, then press Escape -> exits Preview and restores previous state
  h.modalCmd.classList.add('hidden');
  h.doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.equal(h.wsShell.classList.contains('ws-preview-fullscreen'), false);
  assert.equal(h.wsBody.getAttribute('data-layout'), 'editor');
  assert.equal(h.wbSubtabs.find((b) => b.dataset.wsWb === 'agent').classList.contains('active'), true);
  assert.equal(h.previewStage.getAttribute('data-viewport'), 'mobile');
  assert.equal(h.consolePanel.classList.contains('is-maximized'), true);
});

test('3 & 5 & 6. Escape inside sandboxed HTML preview iframe posts exit-preview and exits cleanly while preserving site scripts/scroll', async () => {
  const h = createWorkspaceTestHarness({ savedLayout: 'split' });
  h.wsShell.classList.remove('hidden');
  await h.win.OcongWorkspace.open('proj-1');

  // Inspect generated preview HTML sent to /preview-frame
  const frameReq = h.apiRequests.find((r) => r.url.includes('/preview-frame'));
  assert.ok(frameReq, 'Preview frame HTML should be generated');
  const injectedHtml = frameReq.body.html;
  assert.ok(injectedHtml.includes('Scrollable'), 'Previewed website body must stay intact');
  assert.ok(injectedHtml.includes('console.log("ready")'), 'Previewed website script must stay intact');
  assert.ok(injectedHtml.includes("action: 'exit-preview'"), 'Injected bridge must forward Escape key to parent');

  // Extract inline consoleBridgeScript from <head> and execute in simulated iframe window
  const scriptMatches = Array.from(injectedHtml.matchAll(/<script>([\s\S]*?)<\/script>/g));
  const bridgeCode = scriptMatches.find((m) => m[1].includes('ocong-live-preview'))?.[1];
  assert.ok(bridgeCode, 'Console bridge script must be present');

  const iframeWin = new MiniEventTarget();
  const iframeDoc = new MiniEventTarget();
  iframeDoc.documentElement = {};
  iframeDoc.body = {};
  const posted = [];
  const iframeSandbox = {
    window: iframeWin,
    document: iframeDoc,
    console: { log: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    parent: {
      postMessage: (msg) => {
        posted.push(msg);
        // Relay postMessage to parent window just like browser iframe -> parent
        const iframeEl = h.getIframe();
        h.win.dispatchEvent({
          type: 'message',
          source: iframeEl.contentWindow,
          data: msg
        });
      }
    },
    setTimeout,
    clearTimeout,
    URLSearchParams,
    Event: class { constructor(t) { this.type = t; } }
  };
  iframeWin.addEventListener = MiniEventTarget.prototype.addEventListener.bind(iframeWin);
  vm.runInNewContext(bridgeCode, iframeSandbox);

  // Enter Preview Only and simulate user focusing inside iframe
  h.layoutBtns.find((b) => b.dataset.wsLayout === 'preview').click();
  const iframeEl = h.getIframe();
  iframeEl.focus();
  assert.equal(h.wsShell.classList.contains('ws-preview-fullscreen'), true);
  assert.equal(h.doc.activeElement, iframeEl);

  // Pressing Escape with modifier keys inside iframe should NOT exit
  iframeWin.dispatchEvent({ type: 'keydown', key: 'Escape', shiftKey: true });
  assert.equal(h.wsShell.classList.contains('ws-preview-fullscreen'), true);

  // Pressing plain Escape inside iframe MUST exit Preview and blur iframe
  iframeWin.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.ok(posted.some((m) => m.action === 'exit-preview'));
  assert.equal(h.wsShell.classList.contains('ws-preview-fullscreen'), false);
  assert.equal(h.wsBody.getAttribute('data-layout'), 'split');
  assert.notEqual(h.doc.activeElement, iframeEl);
});

test('7. PHP Preview routes through client bridge (includeFrame: false), stays clean in fullscreen, and exits on Escape', async () => {
  const h = createWorkspaceTestHarness({ savedLayout: 'split' });
  h.wsShell.classList.remove('hidden');
  await h.win.OcongWorkspace.open('proj-1');

  // Switch preview entry to index.php
  const entrySelect = h.byId.get('ws-preview-entry');
  entrySelect.value = 'index.php';
  entrySelect.dispatchEvent({ type: 'change', target: entrySelect });

  await new Promise((r) => setTimeout(r, 20));
  const phpReq = h.apiRequests.find((r) => r.url.includes('/php-preview'));
  assert.ok(phpReq, 'PHP preview endpoint must be called');
  assert.equal(phpReq.body.includeFrame, false, 'PHP preview must use frontend bridge processing so Escape works inside iframe');
  assert.equal(h.phpQueryWrap.classList.contains('hidden'), false, 'PHP query bar visible in Split View');

  // Find latest preview-frame HTML for PHP output
  const frameReqs = h.apiRequests.filter((r) => r.url.includes('/preview-frame'));
  const phpFrameHtml = frameReqs[frameReqs.length - 1].body.html;
  assert.ok(phpFrameHtml.includes('PHP Kasir'));
  assert.ok(phpFrameHtml.includes("action: 'exit-preview'"));

  // Enter fullscreen preview & exit with Escape inside PHP iframe
  h.byId.get('ws-enter-preview-only-btn').click();
  assert.equal(h.wsShell.classList.contains('ws-preview-fullscreen'), true);

  const iframeEl = h.getIframe();
  h.win.dispatchEvent({
    type: 'message',
    source: iframeEl.contentWindow,
    data: { source: 'ocong-live-preview', action: 'exit-preview' }
  });
  assert.equal(h.wsShell.classList.contains('ws-preview-fullscreen'), false);
  assert.equal(h.wsBody.getAttribute('data-layout'), 'split');
  assert.equal(h.phpQueryWrap.classList.contains('hidden'), false, 'PHP query bar remains restored after exiting Preview');
});

test('8 & 9. Responsive viewport compatibility, non-interference outside Preview, and listener cleanup on destroy()', async () => {
  // Small viewport (< 1080px)
  const h = createWorkspaceTestHarness({ savedLayout: 'split', innerWidth: 390 });
  h.wsShell.classList.remove('hidden');
  await h.win.OcongWorkspace.open('proj-1');

  // In Split view, Escape inside iframe or document must NOT change layout
  const iframeEl = h.getIframe();
  h.doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
  h.win.dispatchEvent({
    type: 'message',
    source: iframeEl.contentWindow,
    data: { source: 'ocong-live-preview', action: 'exit-preview' }
  });
  assert.equal(h.wsBody.getAttribute('data-layout'), 'split');
  assert.equal(h.wsShell.classList.contains('ws-preview-fullscreen'), false);

  // When workspace shell is hidden (in Chat mode), Escape must NOT alter ws.layout even if layout === preview
  h.layoutBtns.find((b) => b.dataset.wsLayout === 'preview').click();
  assert.equal(h.wsShell.classList.contains('ws-preview-fullscreen'), true);
  h.wsShell.classList.add('hidden');
  h.doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.equal(h.wsBody.getAttribute('data-layout'), 'preview', 'Hidden workspace must ignore Escape');

  // Show workspace again -> Escape exits Preview
  h.wsShell.classList.remove('hidden');
  h.doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.equal(h.wsShell.classList.contains('ws-preview-fullscreen'), false);
  assert.equal(h.wsBody.getAttribute('data-layout'), 'split');

  // Destroy cleans up all global keydown and message listeners
  assert.ok(h.doc.listenerCount('keydown') >= 2);
  assert.ok(h.win.listenerCount('message') >= 1);
  h.win.OcongWorkspace.destroy();
  assert.equal(h.doc.listenerCount('keydown'), 0, 'All document keydown listeners must be removed on destroy');
  assert.equal(h.win.listenerCount('message'), 0, 'Window message listener must be removed on destroy');
});
