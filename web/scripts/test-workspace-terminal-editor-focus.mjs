import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import { LinuxTerminalAdapter } from '../chat-ocong/backend/terminal-service.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const FRONTEND_DIR = path.join(ROOT, 'chat-ocong', 'frontend');
const INDEX_HTML = fs.readFileSync(path.join(FRONTEND_DIR, 'index.html'), 'utf8');
const STYLE_CSS = fs.readFileSync(path.join(FRONTEND_DIR, 'style.css'), 'utf8');
const WORKSPACE_JS = fs.readFileSync(path.join(FRONTEND_DIR, 'workspace.js'), 'utf8');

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
}

class MiniEventTarget {
  constructor() {
    this._listeners = new Map();
  }
  addEventListener(type, fn, opts) {
    if (!fn) return;
    const arr = this._listeners.get(type) || [];
    arr.push(fn);
    this._listeners.set(type, arr);
    if (opts && opts.signal && typeof opts.signal.addEventListener === 'function') {
      opts.signal.addEventListener('abort', () => this.removeEventListener(type, fn), { once: true });
    }
  }
  removeEventListener(type, fn) {
    const arr = this._listeners.get(type);
    if (!arr) return;
    const idx = arr.indexOf(fn);
    if (idx >= 0) arr.splice(idx, 1);
  }
  dispatchEvent(ev) {
    const event = {
      type: ev?.type || '',
      target: ev?.target || this,
      currentTarget: this,
      key: ev?.key || '',
      ctrlKey: Boolean(ev?.ctrlKey),
      metaKey: Boolean(ev?.metaKey),
      shiftKey: Boolean(ev?.shiftKey),
      altKey: Boolean(ev?.altKey),
      isComposing: Boolean(ev?.isComposing),
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      ...ev
    };
    const arr = [...(this._listeners.get(event.type) || [])];
    for (const fn of arr) {
      fn.call(this, event);
    }
    return !event.defaultPrevented;
  }
}

class MiniElement extends MiniEventTarget {
  constructor(tagName = 'div', id = '', classes = [], attrs = {}) {
    super();
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.classList = new MiniClassList(classes);
    this.attributes = {};
    this.dataset = {};
    this._parent = null;
    for (const [k, v] of Object.entries(attrs)) {
      this.setAttribute(k, v);
    }
    this.style = {
      _props: new Map(),
      setProperty: (k, v) => this.style._props.set(k, String(v)),
      getPropertyValue: (k) => this.style._props.get(k) || ''
    };
    this.children = [];
    this._textContent = '';
    this.value = '';
    this.placeholder = '';
    this.scrollTop = 0;
    this.scrollHeight = 100;
    this.focused = false;
  }
  get parentElement() {
    return this._parent;
  }
  get childNodes() {
    return this.children;
  }
  get firstChild() {
    return this.children[0] || null;
  }
  set innerHTML(val) {
    this._innerHTML = String(val || '');
    if (val === '') {
      this.children = [];
      this._textContent = '';
    }
  }
  get innerHTML() {
    return this._innerHTML || '';
  }
  set textContent(val) {
    this._textContent = String(val ?? '');
  }
  get textContent() {
    if (this.children.length > 0 && !this._textContent) {
      return this.children.map((c) => c.textContent ?? c.nodeValue ?? '').join('');
    }
    return this._textContent;
  }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[camel] = String(v);
    }
  }
  getAttribute(k) {
    return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
  }
  appendChild(child) {
    if (!child) return child;
    if (child._parent && child._parent !== this && Array.isArray(child._parent.children)) {
      const idx = child._parent.children.indexOf(child);
      if (idx >= 0) child._parent.children.splice(idx, 1);
    }
    if (child.tagName === 'FRAGMENT') {
      for (const nested of [...child.children]) {
        this.appendChild(nested);
      }
      return child;
    }
    child._parent = this;
    this.children.push(child);
    return child;
  }
  append(...nodes) {
    for (const n of nodes) {
      if (typeof n === 'string') {
        this.appendChild({ nodeType: 3, nodeValue: n, textContent: n });
      } else if (n) {
        this.appendChild(n);
      }
    }
  }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) this.children.splice(idx, 1);
    if (child) child._parent = null;
    return child;
  }
  querySelectorAll(sel) {
    const out = [];
    const cls = sel.startsWith('.') ? sel.slice(1) : '';
    const walk = (node) => {
      for (const c of node.children || []) {
        if (cls && c.classList?.contains(cls)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  getBoundingClientRect() {
    return { width: 1280, height: 720, top: 0, left: 0 };
  }
  focus() {
    this.focused = true;
  }
  click() {
    this.dispatchEvent({ type: 'click', target: this });
  }
  setSelectionRange() {}
}

test('1. HTML & CSS audit: Terminal tab sits beside Output in drawer and is hidden in Split View & Preview Only', () => {
  const drawerIdx = INDEX_HTML.indexOf('id="ws-editor-bottom-drawer"');
  const outputTabIdx = INDEX_HTML.indexOf('id="ws-drawer-tab-output"', drawerIdx);
  const terminalTabIdx = INDEX_HTML.indexOf('id="ws-drawer-tab-terminal"', drawerIdx);
  const actionsIdx = INDEX_HTML.indexOf('class="ws-drawer-actions"', drawerIdx);
  assert.ok(drawerIdx > 0 && outputTabIdx > drawerIdx, 'Output tab must exist in drawer');
  assert.ok(terminalTabIdx > outputTabIdx && terminalTabIdx < actionsIdx, 'Terminal tab must appear next to Output inside .ws-drawer-tabs');

  for (const id of [
    'ws-drawer-resizer',
    'ws-drawer-terminal-meta-slot',
    'ws-drawer-terminal-actions-slot',
    'ws-drawer-terminal-host',
    'ws-terminal-meta-wb-host',
    'ws-terminal-actions-wb-host',
    'ws-terminal-pane-wb-host'
  ]) {
    assert.ok(INDEX_HTML.includes(`id="${id}"`), `Expected #${id} in index.html`);
  }

  assert.match(
    STYLE_CSS,
    /\.workspace-body:not\(\[data-layout="editor"\]\):not\(\[data-layout="focus"\]\)\s+#ws-drawer-tab-terminal/
  );
  assert.match(STYLE_CSS, /\.ws-terminal-contents-host\s*\{\s*display:\s*contents;\s*\}/);
});

test('2. Interactive Workspace Terminal in Editor Only & Focus Mode uses real backend terminal and keeps Split View untouched', async () => {
  const sandboxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ocong-ws-term-test-'));
  const adapter = new LinuxTerminalAdapter({ ...process.env, TERMINAL_RUNTIME: 'linux', TERMINAL_SANDBOX_ROOT: sandboxRoot });
  let sessionCount = 0;

  try {
    const byId = new Map();
    const doc = new MiniEventTarget();
    doc.readyState = 'complete';
    doc.body = new MiniElement('body');
    doc.activeElement = doc.body;

    const reg = (tag, id, classes = [], attrs = {}) => {
      const el = new MiniElement(tag, id, classes, attrs);
      if (id) byId.set(id, el);
      return el;
    };

    const wsShell = reg('section', 'workspace-shell', ['workspace-shell']);
    const wsBody = reg('div', 'ws-body', ['workspace-body'], { 'data-layout': 'split' });
    const drawer = reg('div', 'ws-editor-bottom-drawer', ['ws-editor-bottom-drawer', 'collapsed']);
    const drawerResizer = reg('div', 'ws-drawer-resizer', ['ws-resizer', 'ws-resizer-row', 'ws-drawer-resizer']);
    const drawerBody = reg('div', 'ws-drawer-body', ['ws-drawer-body', 'hidden']);
    const drawerMetaSlot = reg('div', 'ws-drawer-terminal-meta-slot', ['ws-drawer-terminal-slot', 'hidden']);
    const drawerActionsSlot = reg('div', 'ws-drawer-terminal-actions-slot', ['ws-drawer-terminal-slot', 'hidden']);
    const drawerTermHost = reg('div', 'ws-drawer-terminal-host', ['ws-drawer-panel', 'ws-drawer-terminal-host', 'hidden']);
    drawerBody.appendChild(drawerTermHost);
    drawer.appendChild(drawerResizer);
    drawer.appendChild(drawerBody);

    const drawerTabs = [
      reg('button', 'ws-drawer-tab-problems', ['ws-drawer-tab', 'active'], { 'data-ws-drawer': 'problems' }),
      reg('button', 'ws-drawer-tab-symbols', ['ws-drawer-tab'], { 'data-ws-drawer': 'symbols' }),
      reg('button', 'ws-drawer-tab-output', ['ws-drawer-tab'], { 'data-ws-drawer': 'output' }),
      reg('button', 'ws-drawer-tab-terminal', ['ws-drawer-tab'], { 'data-ws-drawer': 'terminal' })
    ];

    const consolePanel = reg('div', 'ws-preview-console-panel', ['ws-preview-console-panel', 'ws-terminal-panel']);
    const wbMetaHost = reg('div', 'ws-terminal-meta-wb-host', ['ws-terminal-contents-host']);
    const termMeta = reg('div', 'ws-terminal-meta', ['ws-terminal-meta']);
    wbMetaHost.appendChild(termMeta);
    const wbActionsHost = reg('span', 'ws-terminal-actions-wb-host', ['ws-terminal-contents-host']);
    const stopBtn = reg('button', 'ws-terminal-stop-btn', ['mini-text-btn', 'hidden']);
    const clearBtn = reg('button', 'ws-terminal-clear-btn', ['mini-text-btn']);
    const restartBtn = reg('button', 'ws-terminal-restart-btn', ['mini-text-btn']);
    wbActionsHost.appendChild(stopBtn);
    wbActionsHost.appendChild(clearBtn);
    wbActionsHost.appendChild(restartBtn);
    const wbPaneHost = reg('div', 'ws-terminal-pane-wb-host', ['ws-terminal-contents-host']);
    const termPane = reg('div', 'ws-terminal-pane', ['ws-terminal-pane']);
    const termOutput = reg('div', 'ws-terminal-output', ['ws-terminal-output']);
    const termForm = reg('form', 'ws-terminal-form', ['ws-terminal-prompt-line']);
    const termInput = reg('input', 'ws-terminal-input', ['ws-terminal-input']);
    termPane.appendChild(termOutput);
    termPane.appendChild(termForm);
    wbPaneHost.appendChild(termPane);
    consolePanel.appendChild(wbMetaHost);
    consolePanel.appendChild(wbActionsHost);
    consolePanel.appendChild(wbPaneHost);

    const layoutBtns = [
      reg('button', '', ['ws-layout-btn'], { 'data-ws-layout': 'editor' }),
      reg('button', '', ['ws-layout-btn', 'active'], { 'data-ws-layout': 'split' }),
      reg('button', '', ['ws-layout-btn'], { 'data-ws-layout': 'preview' }),
      reg('button', '', ['ws-layout-btn'], { 'data-ws-layout': 'focus' })
    ];
    const consoleTabs = [
      reg('button', 'ws-console-tab-terminal', ['ws-console-tab', 'active'], { 'data-ws-console-tab': 'terminal' }),
      reg('button', 'ws-console-tab-errors', ['ws-console-tab'], { 'data-ws-console-tab': 'errors' })
    ];

    for (const id of [
      'ws-drawer-toggle-btn', 'ws-drawer-clear-btn', 'ws-problems-list', 'ws-symbols-list', 'ws-output-list',
      'ws-problems-count-badge', 'ws-terminal-cwd', 'ws-terminal-exit', 'ws-terminal-prompt-label',
      'ws-terminal-max-btn', 'ws-runtime-errors-pane', 'ws-preview-console', 'ws-preview-console-clear',
      'ws-runtime-err-count', 'ws-file-tree', 'ws-editor-tabs', 'ws-editor-empty', 'cm-editor-host',
      'ws-fallback-editor', 'ws-file-breadcrumb', 'ws-unsaved-badge', 'ws-file-lang-badge', 'ws-project-select',
      'ws-preview-entry', 'ws-preview-stage', 'ws-preview-frame-wrap', 'live-preview-iframe', 'ws-wb-preview',
      'ws-wb-agent', 'ws-focus-mode-exit-btn', 'ws-nav-back-btn', 'ws-nav-forward-btn', 'ws-reopen-tab-btn',
      'ws-status-problems', 'ws-status-err-count', 'ws-status-warn-count', 'ws-status-cursor',
      'ws-status-indent', 'ws-status-wrap', 'ws-status-minimap', 'ws-status-lang', 'ws-php-query-wrap',
      'ws-php-query', 'ws-agent-steps', 'ws-agent-logs', 'ws-agent-runs-history', 'ws-sc-dirty-badge',
      'ws-sc-changes-list'
    ]) {
      if (!byId.has(id)) reg('div', id);
    }

    doc.getElementById = (id) => byId.get(id) || null;
    doc.createElement = (tag) => new MiniElement(tag);
    doc.createTextNode = (txt) => ({ nodeType: 3, nodeValue: String(txt || ''), textContent: String(txt || '') });
    doc.createDocumentFragment = () => new MiniElement('fragment');
    doc.querySelector = (s) => (s === '.workspace-body' ? wsBody : (s === '.ws-preview-stage' ? byId.get('ws-preview-stage') : null));
    doc.querySelectorAll = (s) => {
      if (s === '.ws-drawer-tab[data-ws-drawer]') return drawerTabs;
      if (s === '.ws-layout-btn[data-ws-layout]') return layoutBtns;
      if (s === '.ws-console-tab[data-ws-console-tab]') return consoleTabs;
      if (s === '.modal-backdrop') return [];
      return [];
    };

    const storage = new Map([['ocong_ws_layout', 'split']]);
    const localStorage = {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    };

    const projectFiles = [{ id: 'f1', path: 'index.html', language: 'html', content: '<h1>Hi</h1>' }];
    const handleTerminalFetch = async (url, init = {}) => {
      const parsed = new URL(url, 'https://chat-ocongai.netlify.app');
      const body = init.body ? JSON.parse(init.body) : {};
      if (parsed.pathname === '/api/terminal/history') {
        return new Response(JSON.stringify({ ok: true, history: [] }), { status: 200 });
      }
      if (parsed.pathname === '/api/terminal/session') {
        sessionCount += 1;
        const out = await adapter.createSession({
          userId: 1,
          projectId: body.projectId || 'proj-1',
          initialFiles: body.files || projectFiles,
          cols: 96,
          rows: 24,
          restart: Boolean(body.restart)
        });
        return new Response(JSON.stringify({
          ...out.body,
          capabilities: { ...(out.body.capabilities || {}), websocket: { persistentServerWs: false } }
        }), { status: out.status });
      }
      if (parsed.pathname === '/api/terminal/output') {
        const since = Number(parsed.searchParams.get('since') || '0');
        const out = await adapter.getOutput({
          userId: 1,
          projectId: parsed.searchParams.get('projectId') || 'proj-1',
          since
        });
        return new Response(JSON.stringify(out.body), { status: out.status });
      }
      if (parsed.pathname === '/api/terminal/input') {
        const out = await adapter.sendInput({
          userId: 1,
          projectId: body.projectId || 'proj-1',
          data: body.data || ''
        });
        return new Response(JSON.stringify(out.body), { status: out.status });
      }
      if (parsed.pathname === '/api/terminal/signal') {
        const out = await adapter.sendSignal({
          userId: 1,
          projectId: body.projectId || 'proj-1',
          signal: body.signal || 'SIGINT'
        });
        return new Response(JSON.stringify(out.body), { status: out.status });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const win = new MiniEventTarget();
    win.innerWidth = 1440;
    win.location = { protocol: 'https:', host: 'chat-ocongai.netlify.app', origin: 'https://chat-ocongai.netlify.app', href: 'https://chat-ocongai.netlify.app/' };
    win.document = doc;
    win.localStorage = localStorage;
    win.AbortController = AbortController;
    win.requestAnimationFrame = (cb) => { cb(); return 1; };
    win.cancelAnimationFrame = () => {};
    win.getSelection = () => ({ toString: () => '' });
    win.ChatOcongBridge = {
      getUser: () => ({ id: 1, email: 'dev@test.dev', plan: 'pro' }),
      getToken: () => 'jwt-token',
      getTheme: () => 'dark',
      apiUrl: (p) => `https://chat-ocongai.netlify.app${p}`,
      apiFetch: async (url, init = {}) => {
        if (url.startsWith('/api/terminal/')) {
          const res = await handleTerminalFetch(url, init);
          return res.json();
        }
        if (url === '/api/projects') return { projects: [{ id: 'proj-1', name: 'Demo', entry_file: 'index.html', file_count: 1 }] };
        if (url === '/api/projects/proj-1') return { project: { id: 'proj-1', name: 'Demo', entry_file: 'index.html' }, files: projectFiles };
        if (url.endsWith('/preview-frame')) return { ok: true, frameUrl: 'blob:demo' };
        return { ok: true, files: [], checkpoints: [], runs: [] };
      },
      setProjectChatContext: () => {},
      toggleMainSidebar: () => {},
      showToast: (m, t) => { if (t === 'error') console.error('TEST BRIDGE ERROR:', m); }
    };

    const sandbox = {
      window: win,
      document: doc,
      localStorage,
      navigator: { language: 'id-ID' },
      fetch: handleTerminalFetch,
      URL,
      URLSearchParams,
      Blob,
      AbortController,
      Response,
      Promise,
      Error,
      RegExp,
      Map, Set, Array, Object, String, Number, Boolean, Date, Math, JSON,
      WebSocket: class DummyWs {},
      requestAnimationFrame: win.requestAnimationFrame,
      cancelAnimationFrame: win.cancelAnimationFrame,
      setTimeout, clearTimeout, setInterval, clearInterval, console
    };
    sandbox.self = sandbox;
    vm.runInNewContext(WORKSPACE_JS, sandbox, { filename: 'workspace.js' });

    await win.OcongWorkspace.open('proj-1');
    for (let i = 0; i < 40 && sessionCount === 0; i++) {
      await new Promise((r) => setTimeout(r, 25));
    }

    // In Split View, terminal stays in workbench slot
    assert.equal(wsBody.getAttribute('data-layout'), 'split');
    assert.equal(termPane.parentElement, wbPaneHost);
    assert.equal(termMeta.parentElement, wbMetaHost);
    assert.equal(clearBtn.parentElement, wbActionsHost);
    assert.equal(sessionCount, 1);

    // Switch to Editor Only -> click Terminal tab in bottom drawer
    layoutBtns.find((b) => b.dataset.wsLayout === 'editor').click();
    assert.equal(wsBody.getAttribute('data-layout'), 'editor');
    drawerTabs.find((b) => b.dataset.wsDrawer === 'terminal').click();

    assert.equal(drawer.classList.contains('collapsed'), false);
    assert.equal(drawer.getAttribute('data-drawer-tab'), 'terminal');
    assert.equal(termPane.parentElement, drawerTermHost);
    assert.equal(termPane.classList.contains('hidden'), false);
    assert.equal(termMeta.parentElement, drawerMetaSlot);
    assert.equal(clearBtn.parentElement, drawerActionsSlot);
    assert.equal(restartBtn.parentElement, drawerActionsSlot);
    assert.equal(sessionCount, 1, 'Must reuse existing live terminal session without recreating');

    // Run real bash command inside Editor Only terminal
    termInput.value = 'echo OCONG_EDITOR_MODE_OK';
    termForm.dispatchEvent({ type: 'submit', target: termForm });

    let waited = 0;
    while (waited < 6000 && !termOutput.textContent.includes('OCONG_EDITOR_MODE_OK')) {
      await new Promise((r) => setTimeout(r, 100));
      waited += 100;
    }
    assert.match(termOutput.textContent, /OCONG_EDITOR_MODE_OK/);

    // Switch drawer tab Output -> Terminal: must keep output & session intact
    drawerTabs.find((b) => b.dataset.wsDrawer === 'output').click();
    assert.equal(drawer.getAttribute('data-drawer-tab'), 'output');
    assert.equal(drawerTermHost.classList.contains('hidden'), true);

    drawerTabs.find((b) => b.dataset.wsDrawer === 'terminal').click();
    assert.equal(termPane.parentElement, drawerTermHost);
    assert.match(termOutput.textContent, /OCONG_EDITOR_MODE_OK/);
    assert.equal(sessionCount, 1);

    // Switch Editor Only -> Focus Mode: terminal stays in drawer & preserves session
    layoutBtns.find((b) => b.dataset.wsLayout === 'focus').click();
    assert.equal(wsBody.getAttribute('data-layout'), 'focus');
    assert.equal(drawer.classList.contains('collapsed'), false);
    assert.equal(termPane.parentElement, drawerTermHost);
    assert.match(termOutput.textContent, /OCONG_EDITOR_MODE_OK/);

    termInput.value = 'echo OCONG_FOCUS_MODE_OK';
    termForm.dispatchEvent({ type: 'submit', target: termForm });

    waited = 0;
    while (waited < 6000 && !termOutput.textContent.includes('OCONG_FOCUS_MODE_OK')) {
      await new Promise((r) => setTimeout(r, 100));
      waited += 100;
    }
    assert.match(termOutput.textContent, /OCONG_EDITOR_MODE_OK/);
    assert.match(termOutput.textContent, /OCONG_FOCUS_MODE_OK/);
    assert.equal(sessionCount, 1);

    // Collapse & reopen drawer in Focus Mode: output still preserved
    byId.get('ws-drawer-toggle-btn').click();
    assert.equal(drawer.classList.contains('collapsed'), true);
    byId.get('ws-drawer-toggle-btn').click();
    assert.equal(drawer.classList.contains('collapsed'), false);
    assert.equal(termPane.parentElement, drawerTermHost);
    assert.match(termOutput.textContent, /OCONG_FOCUS_MODE_OK/);

    // Switch back to Split View: terminal returns seamlessly to #ws-preview-console-panel
    layoutBtns.find((b) => b.dataset.wsLayout === 'split').click();
    assert.equal(wsBody.getAttribute('data-layout'), 'split');
    assert.equal(termPane.parentElement, wbPaneHost);
    assert.equal(termMeta.parentElement, wbMetaHost);
    assert.equal(clearBtn.parentElement, wbActionsHost);
    assert.equal(termPane.classList.contains('hidden'), false);
    assert.match(termOutput.textContent, /OCONG_FOCUS_MODE_OK/);
    assert.equal(sessionCount, 1);

    win.OcongWorkspace.destroy();
  } finally {
    adapter.shutdown();
    fs.rmSync(sandboxRoot, { recursive: true, force: true });
  }
});
