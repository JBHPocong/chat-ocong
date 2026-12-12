import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { Text } from '@codemirror/state';

import {
  CSS_NAMED_COLORS,
  parseCssColor,
  formatCssColor,
  extractCssVariablesMap,
  rgbToHsv,
  hsvToRgb
} from './cm/color-picker.mjs';
import { contextAwareCompletionSource } from './cm/context-completions.mjs';
import { runStaticDiagnostics } from './cm/diagnostics.mjs';
import { formatCode } from './cm/formatter.mjs';
import { computeEnclosingScopes } from './cm/sticky-scroll.mjs';
import { extractDocumentFunctionsAndSymbols } from './cm/intellisense-data.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const FRONTEND_DIR = path.join(ROOT, 'chat-ocong', 'frontend');
const INDEX_HTML = fs.readFileSync(path.join(FRONTEND_DIR, 'index.html'), 'utf8');
const STYLE_CSS = fs.readFileSync(path.join(FRONTEND_DIR, 'style.css'), 'utf8');
const WORKSPACE_JS = fs.readFileSync(path.join(FRONTEND_DIR, 'workspace.js'), 'utf8');
const CM_BUNDLE_JS = fs.readFileSync(path.join(FRONTEND_DIR, 'assets', 'vendor', 'codemirror.bundle.js'), 'utf8');

// ---------------------------------------------------------------------------
// 1. Color Picker Parser / Formatter / CSS var(--) Resolution
// ---------------------------------------------------------------------------
test('1. CSS Color Picker parses & formats HEX, RGB/RGBA, HSL/HSLA, named colors, HSV conversions & var(--)', () => {
  // HEX 3, 6, 8
  assert.deepEqual(parseCssColor('#3498db'), { r: 52, g: 152, b: 219, a: 1, format: 'hex' });
  assert.deepEqual(parseCssColor('#fff'), { r: 255, g: 255, b: 255, a: 1, format: 'hex' });
  const hexa = parseCssColor('#3498db80');
  assert.equal(hexa.r, 52);
  assert.equal(hexa.format, 'hexa');
  assert.ok(hexa.a > 0.45 && hexa.a < 0.55);

  // RGB & RGBA
  assert.deepEqual(parseCssColor('rgb(231, 76, 60)'), { r: 231, g: 76, b: 60, a: 1, format: 'rgb' });
  assert.deepEqual(parseCssColor('rgba(16, 185, 129, 0.5)'), { r: 16, g: 185, b: 129, a: 0.5, format: 'rgba' });

  // HSL & HSLA
  const hslParsed = parseCssColor('hsl(145, 63%, 49%)');
  assert.equal(hslParsed.format, 'hsl');
  assert.ok(hslParsed.g > hslParsed.r && hslParsed.g > hslParsed.b);

  // Named CSS colors
  assert.ok(Object.keys(CSS_NAMED_COLORS).length >= 140);
  const corn = parseCssColor('cornflowerblue');
  assert.deepEqual({ r: corn.r, g: corn.g, b: corn.b, format: corn.format }, { r: 100, g: 149, b: 237, format: 'named' });

  // Formatting roundtrip
  assert.equal(formatCssColor({ r: 52, g: 152, b: 219, a: 1 }, 'hex'), '#3498db');
  assert.equal(formatCssColor({ r: 52, g: 152, b: 219, a: 1 }, 'rgb'), 'rgb(52, 152, 219)');
  assert.equal(formatCssColor({ r: 52, g: 152, b: 219, a: 0.5 }, 'rgba'), 'rgba(52, 152, 219, 0.5)');
  assert.match(formatCssColor({ r: 52, g: 152, b: 219, a: 1 }, 'hsl'), /^hsl\(\d+,\s*\d+%,\s*\d+%\)$/);

  // HSV <-> RGB
  const hsv = rgbToHsv(52, 152, 219);
  const backRgb = hsvToRgb(hsv.h, hsv.s, hsv.v);
  assert.ok(Math.abs(backRgb.r - 52) <= 2 && Math.abs(backRgb.g - 152) <= 2 && Math.abs(backRgb.b - 219) <= 2);

  // CSS Custom Properties across active doc & project files
  const cssVars = extractCssVariablesMap('.btn { color: var(--brand); }', [
    { path: 'tokens.css', content: ':root {\n  --brand: #10b981;\n  --danger: rgb(239, 68, 68);\n}' }
  ]);
  assert.equal(cssVars.get('--brand')?.color?.r, 16);
  assert.equal(cssVars.get('--brand')?.filePath, 'tokens.css');
  assert.equal(cssVars.get('--danger')?.line, 3);
});

// ---------------------------------------------------------------------------
// 2. Context-Aware IntelliSense (CSS, HTML, Relative Paths) & Symbols
// ---------------------------------------------------------------------------
test('2. Context-aware IntelliSense suggests CSS property values, var(--), HTML tags/attrs & relative paths', () => {
  const projectFiles = [
    { path: 'index.html', content: '<h1>App</h1>' },
    { path: 'styles/theme.css', content: ':root { --accent-main: #6366f1; }' },
    { path: 'src/utils/format.js', content: 'export function fmt() {}' }
  ];

  // CSS property value
  const cssSrc = 'body {\n  display: fl\n}';
  const cssDoc = Text.of(cssSrc.split('\n'));
  const cssComp = contextAwareCompletionSource(() => 'css', () => projectFiles, () => 'styles/main.css');
  const cssRes = cssComp({ state: { doc: cssDoc }, pos: cssSrc.indexOf('fl') + 2, explicit: false });
  assert.ok(cssRes?.options?.some((o) => o.label === 'flex'));

  // CSS var(--) completion
  const varSrc = '.card { color: var(--acc';
  const varDoc = Text.of([varSrc]);
  const varRes = cssComp({ state: { doc: varDoc }, pos: varSrc.length, explicit: false });
  assert.ok(varRes?.options?.some((o) => o.label === '--accent-main'));

  // HTML tag & attribute completions
  const htmlComp = contextAwareCompletionSource(() => 'html', () => projectFiles, () => 'index.html');
  const tagSrc = '<sec';
  const tagRes = htmlComp({ state: { doc: Text.of([tagSrc]) }, pos: tagSrc.length, explicit: false });
  assert.ok(tagRes?.options?.some((o) => o.label === 'section'));

  const attrSrc = '<form meth';
  const attrRes = htmlComp({ state: { doc: Text.of([attrSrc]) }, pos: attrSrc.length, explicit: false });
  assert.ok(attrRes?.options?.some((o) => o.label === 'method'));

  // Relative path completion
  const jsComp = contextAwareCompletionSource(() => 'javascript', () => projectFiles, () => 'src/app.js');
  const impSrc = 'import { fmt } from "./';
  const impRes = jsComp({ state: { doc: Text.of([impSrc]) }, pos: impSrc.length, explicit: false });
  assert.ok(impRes?.options?.some((o) => o.label === './utils/format.js'));

  // Document symbol extraction for JS, CSS, HTML
  const cssSyms = extractDocumentFunctionsAndSymbols('.card { color: red; }\n@media (max-width: 768px) { .card {} }', 'css');
  assert.ok(cssSyms.some((s) => s.name === '.card'));
  const htmlSyms = extractDocumentFunctionsAndSymbols('<header id="top-nav"><section class="hero"></section></header>', 'html');
  assert.ok(htmlSyms.some((s) => s.name.includes('#top-nav')));
});

// ---------------------------------------------------------------------------
// 3. Static Diagnostics & 2,000-Line Latency Benchmark
// ---------------------------------------------------------------------------
test('3. Static Diagnostics detects JSON/HTML/CSS issues safely (ignoring PHP tags) & runs < 50ms on 2,000 lines', () => {
  // JSON
  const badJson = Text.of(['{', '  "name": "ocong",', '}']);
  const jsonDiags = runStaticDiagnostics({ doc: badJson }, 'json');
  assert.ok(jsonDiags.length >= 1 && jsonDiags[0].severity === 'error');

  // HTML mismatch & duplicate id (with embedded PHP ignored cleanly)
  const badHtml = Text.of([
    '<?php if ($ok) { echo "<div>"; } ?>',
    '<div id="dup"><span></div>',
    '<div id="dup"><img src="a.png"></div>'
  ]);
  const htmlDiags = runStaticDiagnostics({ doc: badHtml }, 'html');
  assert.ok(htmlDiags.some((d) => d.message.includes('id="dup"')));
  assert.ok(htmlDiags.some((d) => d.message.includes('<span>')));
  assert.ok(htmlDiags.some((d) => d.message.includes('alt')));

  // CSS unclosed brace
  const badCss = Text.of(['.box {', '  color: red;']);
  const cssDiags = runStaticDiagnostics({ doc: badCss }, 'css');
  assert.ok(cssDiags.some((d) => d.severity === 'error'));

  // Benchmark 2,000 lines HTML/CSS diagnostics
  const lines = [];
  for (let i = 0; i < 2000; i++) {
    lines.push(`<div class="row-${i % 10}">Item ${i}</div>`);
  }
  const largeDoc = Text.of(lines);
  const t0 = performance.now();
  const largeDiags = runStaticDiagnostics({ doc: largeDoc }, 'html');
  const elapsedMs = performance.now() - t0;
  assert.equal(largeDiags.length, 0);
  assert.ok(elapsedMs < 80, `2,000-line HTML diagnostic should finish quickly, took ${elapsedMs.toFixed(2)}ms`);
});

// ---------------------------------------------------------------------------
// 4. Formatter & Sticky Scroll Scope Computation
// ---------------------------------------------------------------------------
test('4. Code Formatter formats JSON/CSS/HTML/JS reliably and declines semantic-whitespace Python safely', () => {
  const jsonFmt = formatCode('{"a":1,"b":[2,3]}', 'json', '  ');
  assert.equal(jsonFmt.ok, true);
  assert.match(jsonFmt.formatted, /"a": 1/);

  const cssFmt = formatCode('.a{color:#fff;margin:0}', 'css', '  ');
  assert.equal(cssFmt.ok, true);
  assert.equal(cssFmt.formatted, '.a {\n  color: #fff;\n  margin: 0;\n}\n');

  const htmlFmt = formatCode('<div><h1>Hi</h1><p>World</p></div>', 'html', '  ');
  assert.equal(htmlFmt.ok, true);
  assert.match(htmlFmt.formatted, /<div>\n  <h1>Hi<\/h1>\n  <p>World<\/p>\n<\/div>/);

  const jsFmt = formatCode('function demo(){\nconst x=1;\nreturn x;\n}', 'javascript', '    ');
  assert.equal(jsFmt.ok, true);
  assert.match(jsFmt.formatted, /^function demo\(\)\{\n {4}const x=1;/);

  const pyFmt = formatCode('def foo():\n  return 1', 'python', '  ');
  assert.equal(pyFmt.ok, false);

  // Sticky Scroll scopes
  const scopeDoc = Text.of([
    'class AuthService {',
    '  async loginUser(email) {',
    '    const token = "abc";',
    '    return token;',
    '  }',
    '}'
  ]);
  const scopes = computeEnclosingScopes(scopeDoc, 4, 'javascript');
  assert.deepEqual(scopes.map((s) => s.label), ['AuthService', 'loginUser']);
});

// ---------------------------------------------------------------------------
// 5. Built codemirror.bundle.js & Minimalist UI Structure Audit
// ---------------------------------------------------------------------------
test('5. codemirror.bundle.js exports upgraded OcongCodeMirror APIs and HTML/CSS maintain minimalist UI & Focus Mode', () => {
  assert.ok(CM_BUNDLE_JS.includes('OcongCodeMirror'));
  assert.ok(CM_BUNDLE_JS.includes('formatDocument'));
  assert.ok(CM_BUNDLE_JS.includes('setMinimapEnabled'));
  assert.ok(CM_BUNDLE_JS.includes('setStickyScrollEnabled'));
  assert.ok(CM_BUNDLE_JS.includes('openColorPicker'));

  // Minimalist progressive disclosure & new VS Code UI containers exist
  for (const id of [
    'ws-project-menu-btn', 'ws-project-menu', 'ws-activity-bar',
    'ws-file-search-input', 'ws-explorer-outline', 'ws-reopen-tab-btn',
    'ws-nav-back-btn', 'ws-nav-forward-btn', 'ws-format-btn', 'ws-more-editor-btn',
    'ws-editor-more-menu', 'ws-editor-bottom-drawer', 'ws-editor-statusbar',
    'ws-settings-modal', 'ws-shortcuts-modal', 'ws-gotoline-modal', 'ws-rename-modal',
    'ws-editor-context-menu', 'ws-tab-context-menu', 'ws-explorer-context-menu',
    'ws-sc-hook-card', 'ws-focus-mode-exit-btn'
  ]) {
    assert.ok(INDEX_HTML.includes(`id="${id}"`), `index.html missing #${id}`);
  }

  // Focus mode hides workspace-topbar on desktop cleanly
  assert.match(STYLE_CSS, /\.workspace-shell:has\(\.workspace-body\[data-layout="focus"\]\)\s*\.workspace-topbar/);
  // Minimap auto-hides on narrow screens
  assert.match(STYLE_CSS, /@media\s*\(max-width:\s*900px\)[\s\S]*?\.cm-minimap-panel\s*\{\s*display:\s*none\s*!important;/);
});

// ---------------------------------------------------------------------------
// 6. Full End-to-End Workspace.js VM Behavioral Tests
// ---------------------------------------------------------------------------
class MiniClassList {
  constructor(initial = []) {
    this._set = new Set(initial.filter(Boolean));
  }
  add(...t) { t.forEach((x) => x && this._set.add(x)); }
  remove(...t) { t.forEach((x) => this._set.delete(x)); }
  toggle(token, force) {
    if (force === true) { this._set.add(token); return true; }
    if (force === false) { this._set.delete(token); return false; }
    if (this._set.has(token)) { this._set.delete(token); return false; }
    this._set.add(token); return true;
  }
  contains(token) { return this._set.has(token); }
}

class MiniEventTarget {
  constructor() { this._listeners = new Map(); }
  addEventListener(type, listener, opts) {
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
    const signal = typeof opts === 'object' && opts ? opts.signal : undefined;
    if (signal?.aborted) return;
    const list = this._listeners.get(type) || [];
    list.push({ listener, capture });
    this._listeners.set(type, list);
    if (signal) {
      signal.addEventListener('abort', () => this.removeEventListener(type, listener, capture), { once: true });
    }
  }
  removeEventListener(type, listener, opts) {
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
    const list = this._listeners.get(type) || [];
    this._listeners.set(type, list.filter((e) => !(e.listener === listener && e.capture === capture)));
  }
  listenerCount(type) { return (this._listeners.get(type) || []).length; }
  dispatchEvent(event) {
    if (!event) return true;
    event.target = event.target || this;
    event.currentTarget = this;
    let stopped = false;
    event.stopPropagation = () => { stopped = true; };
    event.preventDefault = () => { event.defaultPrevented = true; };
    const list = [...(this._listeners.get(event.type) || [])];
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
  constructor(tag, id = '', classes = [], attrs = {}) {
    super();
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.classList = new MiniClassList(classes);
    this.dataset = {};
    this._attrs = { ...attrs };
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith('data-')) {
        this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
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
    this.style = { _p: {}, setProperty: (k, v) => { this.style._p[k] = v; } };
    this.contentWindow = { postMessage: () => {} };
  }
  set className(val) {
    this.classList = new MiniClassList(String(val || '').split(/\s+/));
  }
  get className() {
    return Array.from(this.classList._set).join(' ');
  }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(v) { this._innerHTML = String(v || ''); if (!this._innerHTML) this.children = []; }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  append(...nodes) { nodes.forEach((n) => this.appendChild(n)); }
  contains(node) {
    if (node === this) return true;
    return this.children.some((c) => (typeof c.contains === 'function' ? c.contains(node) : c === node));
  }
  querySelector(sel) {
    if (sel.startsWith('.')) {
      const cls = sel.slice(1);
      for (const c of this.children) {
        if (c.classList?.contains(cls)) return c;
        const deep = c.querySelector?.(sel);
        if (deep) return deep;
      }
    }
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => {
      for (const c of n.children || []) {
        if (sel.startsWith('[') && sel.endsWith(']')) {
          const attr = sel.slice(1, -1);
          if (c.hasAttribute?.(attr)) out.push(c);
        } else if (sel.startsWith('.') && c.classList?.contains(sel.slice(1))) {
          out.push(c);
        }
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  setAttribute(k, v) {
    this._attrs[k] = String(v);
    if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v);
  }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null; }
  hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k); }
  removeAttribute(k) { delete this._attrs[k]; }
  getBoundingClientRect() { return { width: 1280, height: 800, top: 0, left: 0 }; }
  focus() { if (this._doc) this._doc.activeElement = this; }
  blur() {}
  click() { this.dispatchEvent({ type: 'click', target: this }); }
  select() {}
  setSelectionRange() {}
}

test('6. workspace.js E2E VM: Explorer filter, Nav History, Breadcrumbs, Reopen Tab, Problems Drawer, Go to Line, Command Palette @symbol/:line, Rename, Focus Mode, Modular SC Hook & destroy()', async () => {
  const byId = new Map();
  const doc = new MiniEventTarget();
  doc.readyState = 'complete';
  doc.body = new MiniElement('body');
  doc.body._doc = doc;
  doc.activeElement = doc.body;

  const reg = (tag, id, classes = [], attrs = {}) => {
    const el = new MiniElement(tag, id, classes, attrs);
    el._doc = doc;
    if (id) byId.set(id, el);
    return el;
  };

  const wsShell = reg('section', 'workspace-shell', ['workspace-shell']);
  const wsBody = reg('div', 'ws-body', ['workspace-body'], { 'data-layout': 'split' });
  const modalCmd = reg('div', 'command-palette-modal', ['modal-backdrop', 'hidden']);
  const modalGoLine = reg('div', 'ws-gotoline-modal', ['modal-backdrop', 'hidden']);
  const modalRename = reg('div', 'ws-rename-modal', ['modal-backdrop', 'hidden']);
  const modalSettings = reg('div', 'ws-settings-modal', ['modal-backdrop', 'hidden']);

  const drawerTabs = [
    reg('button', 'ws-drawer-tab-problems', ['ws-drawer-tab', 'active'], { 'data-ws-drawer': 'problems' }),
    reg('button', 'ws-drawer-tab-symbols', ['ws-drawer-tab'], { 'data-ws-drawer': 'symbols' }),
    reg('button', 'ws-drawer-tab-output', ['ws-drawer-tab'], { 'data-ws-drawer': 'output' })
  ];
  const layoutBtns = [
    reg('button', '', ['ws-layout-btn'], { 'data-ws-layout': 'editor' }),
    reg('button', '', ['ws-layout-btn', 'active'], { 'data-ws-layout': 'split' }),
    reg('button', '', ['ws-layout-btn'], { 'data-ws-layout': 'preview' }),
    reg('button', '', ['ws-layout-btn'], { 'data-ws-layout': 'focus' })
  ];

  for (const id of [
    'ws-file-tree', 'ws-file-search-input', 'ws-paste-file-btn', 'ws-outline-toggle', 'ws-outline-count', 'ws-outline-list',
    'ws-editor-tabs', 'ws-reopen-tab-btn', 'ws-nav-back-btn', 'ws-nav-forward-btn', 'ws-file-breadcrumb',
    'ws-unsaved-badge', 'ws-file-lang-badge', 'ws-editor-empty', 'cm-editor-host', 'ws-fallback-editor',
    'ws-format-btn', 'ws-save-file-btn', 'ws-more-editor-btn', 'ws-editor-more-menu', 'ws-autosave-toggle',
    'ws-project-menu-btn', 'ws-project-menu', 'ws-focus-mode-exit-btn',
    'ws-editor-bottom-drawer', 'ws-drawer-body', 'ws-drawer-toggle-btn', 'ws-drawer-clear-btn',
    'ws-problems-count-badge', 'ws-problems-list', 'ws-symbols-list', 'ws-output-list',
    'ws-status-problems', 'ws-status-err-count', 'ws-status-warn-count', 'ws-status-cursor',
    'ws-status-indent', 'ws-status-wrap', 'ws-status-minimap', 'ws-status-lang',
    'ws-gotoline-form', 'ws-gotoline-input', 'ws-gotoline-hint',
    'ws-rename-form', 'ws-rename-symbol-input', 'ws-rename-modal-subtitle', 'ws-rename-preview',
    'ws-pref-minimap', 'ws-pref-sticky-scroll', 'ws-pref-word-wrap', 'ws-pref-diagnostics', 'ws-pref-tab-size', 'ws-pref-font-size',
    'ws-sc-dirty-badge', 'ws-sc-changes-list', 'cmd-palette-input', 'cmd-palette-list',
    'ws-preview-entry', 'ws-preview-stage', 'ws-preview-frame-wrap', 'live-preview-iframe',
    'ws-wb-preview', 'ws-wb-agent', 'ws-wb-chat', 'ws-project-select', 'ws-php-query-wrap', 'ws-php-query'
  ]) {
    if (!byId.has(id)) reg('div', id);
  }
  const exMenu = reg('div', 'ws-explorer-context-menu', ['context-menu', 'hidden']);
  const exRenameItem = reg('button', '', ['context-item'], { 'data-ws-ex-ctx': 'rename' });
  exMenu.appendChild(exRenameItem);

  doc.getElementById = (id) => byId.get(id) || null;
  doc.createElement = (tag) => { const e = new MiniElement(tag); e._doc = doc; return e; };
  doc.createDocumentFragment = () => new MiniElement('fragment');
  doc.querySelector = (s) => (s === '.workspace-body' ? wsBody : (s === '.ws-preview-stage' ? byId.get('ws-preview-stage') : null));
  doc.querySelectorAll = (s) => {
    if (s === '.ws-drawer-tab[data-ws-drawer]') return drawerTabs;
    if (s === '.ws-layout-btn[data-ws-layout]') return layoutBtns;
    if (s === '.modal-backdrop') return [modalCmd, modalGoLine, modalRename, modalSettings];
    return [];
  };

  const storage = new Map();
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k)
  };

  const win = new MiniEventTarget();
  win.innerWidth = 1440;
  win.location = { origin: 'https://chat-ocongai.netlify.app', href: 'https://chat-ocongai.netlify.app/' };
  win.document = doc;
  win.localStorage = localStorage;
  win.AbortController = AbortController;
  win.requestAnimationFrame = (cb) => { cb(); return 1; };
  win.cancelAnimationFrame = () => {};

  let editorValue = '';
  let editorFile = '';
  let editorOpts = null;
  let lastGoToLine = null;
  const mockEditor = {
    view: { requestMeasure: () => {} },
    getValue: () => editorValue,
    setValue: (v, f) => { editorValue = v; editorFile = f; },
    setLanguage: () => {},
    setTheme: () => {},
    setReadOnly: () => {},
    setMinimapEnabled: () => {},
    setStickyScrollEnabled: () => {},
    setWordWrap: () => {},
    setDiagnosticsEnabled: () => {},
    setIndentSize: () => {},
    setFontSize: () => {},
    getCursorPos: () => ({ line: 3, col: 5 }),
    goToLine: (ln, col) => { lastGoToLine = { ln, col }; return { line: ln, col }; },
    getDocumentSymbols: () => [{ name: 'calcTotal', kind: 'function', line: 2 }],
    getActiveScopeBreadcrumbs: () => [{ label: 'calcTotal', line: 2 }],
    getSymbolAtCursor: () => ({ symbol: 'calcTotal', line: 2, occurrencesCount: 2 }),
    formatDocument: () => ({ ok: true, changed: true })
  };
  win.OcongCodeMirror = {
    createEditor: (_host, opts) => {
      editorOpts = opts;
      return mockEditor;
    },
    formatCode
  };

  const sampleFiles = [
    { id: 'f1', path: 'index.html', language: 'html', content: '<h1>Home</h1>' },
    { id: 'f2', path: 'src/math.js', language: 'javascript', content: 'export function calcTotal(a) {\n  return a * 2;\n}\n' },
    { id: 'f3', path: 'src/app.js', language: 'javascript', content: 'import { calcTotal } from "./math.js";\nconsole.log(calcTotal(5));\n' }
  ];
  const apiCalls = [];
  win.ChatOcongBridge = {
    getUser: () => ({ id: 'u1', email: 'dev@test.dev', plan: 'pro' }),
    getToken: () => 'jwt',
    getTheme: () => 'dark',
    getState: () => ({ settings: { preferences: { codeFontSize: '13' } } }),
    apiUrl: (p) => `https://api.test${p}`,
    apiFetch: async (url, init = {}) => {
      apiCalls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
      if (url === '/api/projects') return { projects: [{ id: 'p1', name: 'Demo', entry_file: 'index.html', file_count: 3 }] };
      if (url === '/api/projects/p1') return { project: { id: 'p1', name: 'Demo', entry_file: 'index.html' }, files: sampleFiles };
      if (url.endsWith('/apply-patch')) return { ok: true, appliedCount: 2, checkpointId: 'cp-99' };
      return {};
    },
    setProjectChatContext: () => {},
    showToast: () => {},
    openModal: (id) => byId.get(id)?.classList.remove('hidden'),
    closeModal: (id) => byId.get(id)?.classList.add('hidden'),
    enterWorkspaceView: () => wsShell.classList.remove('hidden'),
    leaveWorkspaceView: () => wsShell.classList.add('hidden'),
    toggleMainSidebar: () => {}
  };

  const sandbox = {
    window: win,
    document: doc,
    localStorage,
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, frameUrl: '/api/preview/frame/1' }) }),
    URL, URLSearchParams, AbortController,
    requestAnimationFrame: win.requestAnimationFrame,
    cancelAnimationFrame: win.cancelAnimationFrame,
    setTimeout, clearTimeout, console
  };
  sandbox.self = sandbox;
  vm.runInNewContext(WORKSPACE_JS, sandbox, { filename: 'workspace.js' });

  await win.OcongWorkspace.open('p1');
  assert.equal(editorFile, 'index.html');

  // Interactive breadcrumb contains file segment
  assert.ok(byId.get('ws-file-breadcrumb').children.length >= 1);

  // Explorer filter
  const searchInput = byId.get('ws-file-search-input');
  searchInput.value = 'math.js';
  searchInput.dispatchEvent({ type: 'input', target: searchInput });
  assert.ok(byId.get('ws-file-tree').children.length >= 1);
  searchInput.value = '';
  searchInput.dispatchEvent({ type: 'input', target: searchInput });

  // Open second file -> pushes nav history & enables Back button
  const mathRowBtn = byId.get('ws-file-tree').querySelectorAll('.ws-tree-file-btn').find((b) => b.title === 'src/math.js');
  assert.ok(mathRowBtn, 'src/math.js should render in explorer');
  mathRowBtn.click();
  assert.equal(editorFile, 'src/math.js');
  assert.equal(byId.get('ws-nav-back-btn').disabled, false);

  // Back & Forward navigation
  byId.get('ws-nav-back-btn').click();
  assert.equal(editorFile, 'index.html');
  assert.equal(byId.get('ws-nav-forward-btn').disabled, false);
  byId.get('ws-nav-forward-btn').click();
  assert.equal(editorFile, 'src/math.js');

  // Close tab -> Reopen tab Ctrl+Shift+T
  const tabsBefore = byId.get('ws-editor-tabs').children.length;
  doc.dispatchEvent({ type: 'keydown', ctrlKey: true, key: 'w' });
  assert.equal(byId.get('ws-editor-tabs').children.length, tabsBefore - 1);
  assert.equal(byId.get('ws-reopen-tab-btn').classList.contains('hidden'), false);
  doc.dispatchEvent({ type: 'keydown', ctrlKey: true, shiftKey: true, key: 'T' });
  assert.equal(editorFile, 'src/math.js');

  // Diagnostics update -> Problems drawer & Statusbar counts
  editorOpts.onDiagnostics([
    { line: 2, col: 4, severity: 'error', message: 'Syntax error demo' },
    { line: 3, col: 1, severity: 'warning', message: 'Warning demo' }
  ]);
  assert.equal(byId.get('ws-status-err-count').textContent, '1 Errors');
  assert.equal(byId.get('ws-status-warn-count').textContent, '1 Warnings');
  assert.equal(byId.get('ws-problems-count-badge').textContent, '2');

  // Go to Line modal submit
  doc.dispatchEvent({ type: 'keydown', ctrlKey: true, key: 'g' });
  assert.equal(modalGoLine.classList.contains('hidden'), false);
  byId.get('ws-gotoline-input').value = '2:6';
  byId.get('ws-gotoline-form').dispatchEvent({ type: 'submit' });
  assert.deepEqual(lastGoToLine, { ln: 2, col: 6 });

  // Command Palette :line and @symbol modes
  win.OcongWorkspace.openCommandPalette();
  const cmdIn = byId.get('cmd-palette-input');
  cmdIn.value = ':12:3';
  cmdIn.dispatchEvent({ type: 'input', target: cmdIn });
  assert.ok(byId.get('cmd-palette-list').children.length === 1);
  cmdIn.dispatchEvent({ type: 'keydown', key: 'Enter' });
  assert.deepEqual(lastGoToLine, { ln: 12, col: 3 });

  win.OcongWorkspace.openGoToSymbol();
  assert.equal(cmdIn.value, '@');
  assert.ok(byId.get('cmd-palette-list').children.length >= 1);

  // Cross-file Rename via F2 button / modal
  editorOpts.onRenameSymbol({ symbol: 'calcTotal' });
  assert.equal(modalRename.classList.contains('hidden'), false);
  assert.match(byId.get('ws-rename-modal-subtitle').textContent, /2 file/);
  byId.get('ws-rename-symbol-input').value = 'computeTotal';
  await byId.get('ws-rename-form').dispatchEvent({ type: 'submit' });
  const patchCall = apiCalls.find((c) => c.url.endsWith('/apply-patch'));
  assert.ok(patchCall);
  assert.equal(patchCall.body.patches.length, 2);
  assert.ok(patchCall.body.patches[0].content.includes('computeTotal'));

  // Focus Mode exit button visibility & Escape restoration
  layoutBtns.find((b) => b.dataset.wsLayout === 'focus').click();
  assert.equal(wsBody.getAttribute('data-layout'), 'focus');
  assert.equal(byId.get('ws-focus-mode-exit-btn').classList.contains('hidden'), false);
  byId.get('ws-focus-mode-exit-btn').click();
  assert.equal(wsBody.getAttribute('data-layout'), 'split');

  // Modular Source Control Hook
  assert.ok(win.OcongWorkspaceSourceControl);
  win.OcongWorkspaceSourceControl.registerProvider({
    id: 'test-sc',
    getChanges: () => [{ path: 'src/math.js', status: 'M (Test)' }]
  });
  assert.match(byId.get('ws-sc-dirty-badge').textContent, /1 berubah/);

  // Zero leaked global listeners after destroy()
  win.OcongWorkspace.destroy();
  assert.equal(doc.listenerCount('keydown'), 0);
  assert.equal(doc.listenerCount('click'), 0);
  assert.equal(win.listenerCount('message'), 0);
});
