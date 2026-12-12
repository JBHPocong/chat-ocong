import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { EditorState, Compartment } from '@codemirror/state';
import { lineNumbers, highlightActiveLine, highlightActiveLineGutter } from '@codemirror/view';
import { foldGutter } from '@codemirror/language';
import { computeIndentInfo, indentGuidesExtension } from './cm/indent-guides.mjs';
import { runStaticDiagnostics } from './cm/diagnostics.mjs';

const ROOT = path.resolve(process.cwd());
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'chat-ocong/frontend/index.html'), 'utf8');
const STYLE_CSS = fs.readFileSync(path.join(ROOT, 'chat-ocong/frontend/style.css'), 'utf8');
const WORKSPACE_JS = fs.readFileSync(path.join(ROOT, 'chat-ocong/frontend/workspace.js'), 'utf8');
const CM_ENTRY_JS = fs.readFileSync(path.join(ROOT, 'scripts/codemirror-entry.mjs'), 'utf8');
const CM_BUNDLE_JS = fs.readFileSync(path.join(ROOT, 'chat-ocong/frontend/assets/vendor/codemirror.bundle.js'), 'utf8');

test('1. Indentation guide helper computes columns and levels cleanly for 2-space, 4-space & tabs', () => {
  assert.deepEqual(computeIndentInfo('const x = 1;', 2), { cols: 0, hasContent: true, levels: 0 });
  assert.deepEqual(computeIndentInfo('  return x;', 2), { cols: 2, hasContent: true, levels: 1 });
  assert.deepEqual(computeIndentInfo('      nested()', 2), { cols: 6, hasContent: true, levels: 3 });
  assert.deepEqual(computeIndentInfo('    return x;', 4), { cols: 4, hasContent: true, levels: 1 });
  assert.deepEqual(computeIndentInfo('\t\treturn x;', 4), { cols: 8, hasContent: true, levels: 2 });
  assert.deepEqual(computeIndentInfo('    ', 2), { cols: 4, hasContent: false, levels: 2 });
});

test('2. codemirror-entry.mjs & codemirror.bundle.js use explicit lineNumbers, activeLine, single foldGutter & indentGuides without basicSetup duplicates', () => {
  assert.equal(/\bbasicSetup\b/.test(CM_ENTRY_JS), false, 'Should replace opaque basicSetup with explicit extensions');
  assert.match(CM_ENTRY_JS, /lineNumbersComp\.of\(lineNumbersEnabled \? lineNumbers\(\) : \[\]\)/);
  assert.match(CM_ENTRY_JS, /activeLineComp\.of\(buildActiveLineExt\(\)\)/);
  assert.match(CM_ENTRY_JS, /indentGuidesComp\.of\(indentGuidesEnabled \? indentGuidesExtension/);
  assert.equal((CM_ENTRY_JS.match(/foldGutter\(/g) || []).length, 1, 'foldGutter must only be registered once');

  for (const method of [
    'setLineNumbersEnabled',
    'getLineNumbersEnabled',
    'setHighlightActiveLine',
    'getHighlightActiveLine',
    'setIndentGuidesEnabled',
    'getIndentGuidesEnabled'
  ]) {
    assert.ok(CM_BUNDLE_JS.includes(method), `Bundle missing API method ${method}`);
  }
});

test('3. Real CodeMirror 6 state configures lineNumbers, highlightActiveLine, highlightActiveLineGutter, foldGutter & indentGuides across 1,500 lines', () => {
  const lnComp = new Compartment();
  const alComp = new Compartment();
  const igComp = new Compartment();
  const doc1500 = Array.from({ length: 1500 }, (_, i) => `  line_${i + 1}();`).join('\n');

  let state = EditorState.create({
    doc: doc1500,
    extensions: [
      lnComp.of(lineNumbers()),
      alComp.of([highlightActiveLine(), highlightActiveLineGutter()]),
      foldGutter({ openText: '▾', closedText: '▸' }),
      igComp.of(indentGuidesExtension(() => 2))
    ]
  });

  assert.equal(state.doc.lines, 1500);
  // Insert & delete lines keep doc.lines accurate
  state = state.update({ changes: { from: state.doc.length, insert: '\n  line_1501();' } }).state;
  assert.equal(state.doc.lines, 1501);
  const lastLine = state.doc.line(1501);
  state = state.update({ changes: { from: lastLine.from - 1, to: lastLine.to, insert: '' } }).state;
  assert.equal(state.doc.lines, 1500);

  // Toggling compartments reconfigures cleanly without error
  state = state.update({ effects: lnComp.reconfigure([]) }).state;
  state = state.update({ effects: lnComp.reconfigure(lineNumbers()) }).state;
  state = state.update({ effects: alComp.reconfigure([]) }).state;
  state = state.update({ effects: igComp.reconfigure([]) }).state;

  // Diagnostics produce accurate 1-based line & col
  const brokenJson = EditorState.create({ doc: '{\n  "a": 1,\n}' });
  const jsonDiags = runStaticDiagnostics(brokenJson, 'json');
  assert.equal(jsonDiags.length, 1);
  assert.ok(jsonDiags[0].line >= 1 && jsonDiags[0].col >= 1);
});

test('4. CSS workbench layout, sticky gutter, lineNumbers, foldGutter, indent guides & problem items are properly structured', () => {
  const hostBlock = STYLE_CSS.match(/\.cm-workbench-host\s*\{[^}]+\}/)?.[0] || '';
  assert.match(hostBlock, /flex-direction:\s*row;/);

  const mainBlock = STYLE_CSS.match(/\.cm-workbench-main\s*\{[^}]+\}/)?.[0] || '';
  assert.match(mainBlock, /flex-direction:\s*column;/);
  assert.match(mainBlock, /min-width:\s*0;/);
  assert.match(mainBlock, /min-height:\s*0;/);

  assert.match(STYLE_CSS, /\.cm-workbench-main\s*>\s*\.cm-editor[\s\S]*?flex:\s*1;/);
  assert.match(STYLE_CSS, /\.cm-workbench-main\s+\.cm-gutters\s*\{[\s\S]*?position:\s*sticky;[\s\S]*?left:\s*0;/);
  assert.match(STYLE_CSS, /\.cm-workbench-main\s+\.cm-lineNumbers\s+\.cm-gutterElement\s*\{[\s\S]*?min-width:\s*36px;/);
  assert.match(STYLE_CSS, /\.cm-workbench-main\s+\.cm-line\.cm-has-indent-guide\s*\{[\s\S]*?repeating-linear-gradient/);

  assert.match(STYLE_CSS, /\.ws-problem-item\s*\{/);
  assert.match(STYLE_CSS, /\.ws-problem-item\.error\s+\.ws-problem-sev/);
});

test('5. HTML settings modal includes Show Line Numbers, Highlight Active Line & Indentation Guides enabled by default', () => {
  for (const id of [
    'ws-pref-line-numbers',
    'ws-pref-active-line',
    'ws-pref-indent-guides',
    'ws-pref-word-wrap',
    'ws-pref-tab-size',
    'ws-pref-font-size'
  ]) {
    assert.ok(INDEX_HTML.includes(`id="${id}"`), `Missing setting control #${id}`);
  }
  assert.match(INDEX_HTML, /id="ws-pref-line-numbers"\s+checked/);
  assert.match(INDEX_HTML, /id="ws-pref-active-line"\s+checked/);
  assert.match(INDEX_HTML, /id="ws-pref-indent-guides"\s+checked/);
});

// Lightweight DOM + CodeMirror Editor double to test workspace.js integration end-to-end
class MiniClassList {
  constructor(initial = []) { this._set = new Set(initial.filter(Boolean)); }
  add(...t) { t.forEach((x) => x && this._set.add(x)); }
  remove(...t) { t.forEach((x) => this._set.delete(x)); }
  toggle(t, f) {
    if (f === true) { this._set.add(t); return true; }
    if (f === false) { this._set.delete(t); return false; }
    if (this._set.has(t)) { this._set.delete(t); return false; }
    this._set.add(t); return true;
  }
  contains(t) { return this._set.has(t); }
}

class MiniEventTarget {
  constructor() { this._listeners = new Map(); }
  addEventListener(type, fn, opts) {
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
    const signal = typeof opts === 'object' && opts ? opts.signal : undefined;
    if (signal?.aborted) return;
    const list = this._listeners.get(type) || [];
    list.push({ fn, capture });
    this._listeners.set(type, list);
    signal?.addEventListener('abort', () => this.removeEventListener(type, fn, capture), { once: true });
  }
  removeEventListener(type, fn, opts) {
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
    const list = this._listeners.get(type) || [];
    this._listeners.set(type, list.filter((e) => !(e.fn === fn && e.capture === capture)));
  }
  dispatchEvent(ev) {
    const list = this._listeners.get(ev.type) || [];
    for (const e of list) e.fn.call(this, ev);
    return true;
  }
}

class MiniEl extends MiniEventTarget {
  constructor(tag = 'div', id = '') {
    super();
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.className = '';
    this.classList = new MiniClassList();
    this.dataset = {};
    this.style = { setProperty() {}, removeProperty() {} };
    this.children = [];
    this.value = '';
    this.checked = false;
    this.textContent = '';
    this._innerHTML = '';
    this.attributes = {};
  }
  set className(val) {
    this._className = String(val || '');
    this.classList = new MiniClassList(this._className.split(/\s+/).filter(Boolean));
  }
  get className() {
    return this._className || Array.from(this.classList._set).join(' ');
  }
  set innerHTML(v) { this._innerHTML = String(v || ''); this.children = []; }
  get innerHTML() { return this._innerHTML; }
  appendChild(c) { this.children.push(c); return c; }
  append(...items) { items.forEach((x) => typeof x === 'object' && x && this.children.push(x)); }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[camel] = String(v);
    }
  }
  getAttribute(k) { return this.attributes[k] ?? null; }
  querySelectorAll(sel) {
    const out = [];
    const walk = (node) => {
      for (const ch of node.children || []) {
        if (sel.startsWith('.')) {
          const cls = sel.slice(1).split('[')[0];
          if (ch.classList?.contains(cls)) out.push(ch);
        }
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  contains(other) { return other === this || this.children.some((c) => c === other || c.contains?.(other)); }
  click() { this.dispatchEvent({ type: 'click', target: this, currentTarget: this, preventDefault() {}, stopPropagation() {} }); }
  focus() {}
  blur() {}
}

test('6. workspace.js E2E: lineNumbers/activeLine/indentGuides default true across HTML/CSS/JS/PHP/JSON + 1500 lines + Diagnostics click syncs Ln/Col', async () => {
  const byId = new Map();
  const reg = (tag, id, cls = [], extra = {}) => {
    const el = new MiniEl(tag, id);
    cls.forEach((c) => el.classList.add(c));
    Object.assign(el, extra);
    byId.set(id, el);
    return el;
  };

  reg('section', 'workspace-shell');
  const wsBody = reg('div', 'ws-body', ['workspace-body'], { dataset: { layout: 'split', activePane: 'editor' } });
  reg('div', 'cm-editor-host', ['cm-editor-host', 'hidden']);
  reg('textarea', 'ws-fallback-editor', ['hidden']);
  reg('div', 'ws-editor-empty');
  reg('div', 'ws-editor-tabs');
  const fileTree = reg('div', 'ws-file-tree');
  reg('div', 'ws-file-breadcrumb');
  reg('span', 'ws-unsaved-badge', ['hidden']);
  reg('span', 'ws-file-lang-badge');
  reg('div', 'ws-problems-list');
  reg('div', 'ws-symbols-list');
  reg('div', 'ws-output-list');
  reg('button', 'ws-status-cursor', [], { textContent: 'Ln 1, Col 1' });
  reg('button', 'ws-status-indent');
  reg('button', 'ws-status-wrap');
  reg('button', 'ws-status-minimap');
  reg('span', 'ws-status-lang');
  reg('span', 'ws-status-err-count');
  reg('span', 'ws-status-warn-count');
  reg('button', 'ws-status-problems');
  reg('span', 'ws-problems-count-badge');
  reg('div', 'ws-editor-bottom-drawer', ['collapsed']);
  reg('div', 'ws-drawer-body', ['hidden']);
  reg('button', 'ws-drawer-toggle-btn');
  reg('button', 'ws-drawer-clear-btn', ['hidden']);
  reg('input', 'ws-pref-line-numbers', [], { checked: true });
  reg('input', 'ws-pref-active-line', [], { checked: true });
  reg('input', 'ws-pref-indent-guides', [], { checked: true });
  reg('input', 'ws-pref-minimap', [], { checked: true });
  reg('input', 'ws-pref-sticky-scroll', [], { checked: true });
  reg('input', 'ws-pref-word-wrap', [], { checked: false });
  reg('input', 'ws-pref-diagnostics', [], { checked: true });
  reg('select', 'ws-pref-tab-size', [], { value: '2' });
  reg('select', 'ws-pref-font-size', [], { value: '13' });
  reg('select', 'ws-project-select');
  reg('select', 'ws-preview-entry');
  reg('div', 'ws-preview-stage');
  reg('div', 'ws-preview-frame-wrap');
  reg('iframe', 'live-preview-iframe');

  const layoutBtns = ['split', 'editor', 'preview', 'focus'].map((m) => {
    const b = new MiniEl('button');
    b.classList.add('ws-layout-btn');
    b.dataset.wsLayout = m;
    return b;
  });

  const doc = new MiniEventTarget();
  doc.readyState = 'complete';
  doc.body = new MiniEl('body');
  doc.getElementById = (id) => byId.get(id) || null;
  doc.querySelectorAll = (sel) => {
    if (sel.includes('ws-layout-btn')) return layoutBtns;
    return [];
  };
  doc.querySelector = (s) => (s === '.workspace-body' ? wsBody : (s === '.ws-preview-stage' ? byId.get('ws-preview-stage') : null));
  doc.createElement = (tag) => new MiniEl(tag);
  doc.createDocumentFragment = () => new MiniEl('fragment');

  const win = new MiniEventTarget();
  win.innerWidth = 1280;
  win.location = { origin: 'https://chat-ocongai.netlify.app', href: 'https://chat-ocongai.netlify.app/' };
  win.document = doc;
  win.requestAnimationFrame = (fn) => { fn(); return 1; };
  win.cancelAnimationFrame = () => {};
  const store = new Map();
  win.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v))
  };

  let createdEditorOpts = null;
  let editorApi = null;
  const manyLines = Array.from({ length: 1500 }, (_, i) => `const line_${i + 1} = ${i + 1};`).join('\n');
  const projectFiles = [
    { id: 'f1', path: 'index.html', language: 'html', content: '<!DOCTYPE html>\n<html>\n<body>\n  <div>Hi\n</body>\n</html>' },
    { id: 'f2', path: 'style.css', language: 'css', content: '.app {\n  color: #3498db;\n}\n' },
    { id: 'f3', path: 'app.js', language: 'javascript', content: manyLines },
    { id: 'f4', path: 'api.php', language: 'php', content: '<?php\nfunction hello($name) {\n  return "Hi " . $name;\n}\n' },
    { id: 'f5', path: 'data.json', language: 'json', content: '{\n  "ok": true\n}\n' }
  ];

  win.OcongCodeMirror = {
    createEditor(container, opts) {
      createdEditorOpts = { ...opts };
      let docText = String(opts.value || '');
      let curLang = opts.filename || 'index.html';
      let lineNumbersOn = opts.lineNumbers !== false;
      let activeLineOn = opts.highlightActiveLine !== false;
      let indentGuidesOn = opts.indentGuides !== false;
      let cursor = { line: 1, col: 1 };
      const getVisibleLineNumbers = () => {
        if (!lineNumbersOn) return [];
        const total = docText.split('\n').length;
        return Array.from({ length: total }, (_, idx) => idx + 1);
      };
      editorApi = {
        getValue: () => docText,
        setValue(val, fn) {
          docText = String(val ?? '');
          if (fn) curLang = fn;
          cursor = { line: 1, col: 1 };
        },
        goToLine(line, col = 1) {
          const lines = docText.split('\n');
          const ln = Math.min(Math.max(1, Number(line) || 1), lines.length);
          const c = Math.max(1, Number(col) || 1);
          cursor = { line: ln, col: c };
          opts.onCursor?.({ ...cursor, cursors: 1, lang: curLang });
          return cursor;
        },
        getCursorPos: () => cursor,
        setLineNumbersEnabled(v) { lineNumbersOn = Boolean(v); return lineNumbersOn; },
        getLineNumbersEnabled: () => lineNumbersOn,
        getVisibleLineNumbers,
        setHighlightActiveLine(v) { activeLineOn = Boolean(v); return activeLineOn; },
        getHighlightActiveLine: () => activeLineOn,
        setIndentGuidesEnabled(v) { indentGuidesOn = Boolean(v); return indentGuidesOn; },
        getIndentGuidesEnabled: () => indentGuidesOn,
        setMinimapEnabled: () => {},
        setStickyScrollEnabled: () => {},
        setWordWrap: () => {},
        setDiagnosticsEnabled: () => {},
        setIndentSize: () => {},
        setFontSize: () => {},
        setTheme: () => {},
        setReadOnly: () => {},
        focus: () => {}
      };
      return editorApi;
    }
  };

  let curTheme = 'dark';
  win.ChatOcongBridge = {
    getUser: () => ({ id: 'u1', email: 'dev@test.id', plan: 'pro' }),
    getToken: () => 'jwt',
    getState: () => ({ settings: { preferences: { codeFontSize: '13' } } }),
    getTheme: () => curTheme,
    apiUrl: (p) => `https://api.test${p}`,
    setProjectChatContext: () => {},
    showToast: () => {},
    apiFetch: async (url) => {
      if (url === '/api/projects') return { projects: [{ id: 'p1', name: 'Demo', entry_file: 'index.html' }] };
      if (url === '/api/projects/p1') return { project: { id: 'p1', name: 'Demo', entry_file: 'index.html' }, files: projectFiles };
      if (url.includes('/checkpoints')) return { checkpoints: [] };
      if (url.includes('/versions')) return { versions: [] };
      return {};
    }
  };

  const sandbox = {
    window: win,
    document: doc,
    localStorage: win.localStorage,
    console,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: win.requestAnimationFrame,
    cancelAnimationFrame: win.cancelAnimationFrame,
    AbortController,
    URL,
    Map,
    Set
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInNewContext(WORKSPACE_JS, sandbox, { filename: 'workspace.js' });

  await win.OcongWorkspace.open('p1');

  assert.equal(createdEditorOpts.lineNumbers, true);
  assert.equal(createdEditorOpts.highlightActiveLine, true);
  assert.equal(createdEditorOpts.indentGuides, true);
  assert.equal(editorApi.getLineNumbersEnabled(), true);
  assert.equal(editorApi.getHighlightActiveLine(), true);
  assert.equal(editorApi.getIndentGuidesEnabled(), true);

  for (const f of projectFiles) {
    const btn = fileTree.querySelectorAll('.ws-tree-file-btn').find((b) => b.title === f.path);
    assert.ok(btn, `${f.path} should appear in explorer`);
    btn.click();
    const expectedTotal = f.content.split('\n').length;
    const nums = editorApi.getVisibleLineNumbers();
    assert.equal(nums[0], 1, `${f.path} starts at line 1`);
    assert.equal(nums.length, expectedTotal, `${f.path} has all ${expectedTotal} line numbers`);
    assert.equal(nums[nums.length - 1], expectedTotal);
  }

  // Open 1500-line JS file and jump to line 1420:7
  fileTree.querySelectorAll('.ws-tree-file-btn').find((b) => b.title === 'app.js').click();
  editorApi.goToLine(1420, 7);
  assert.equal(byId.get('ws-status-cursor').textContent, 'Ln 1420, Col 7');

  // Switch back to index.html, emit diagnostic, click in Problems drawer -> jumps to exact Ln/Col
  fileTree.querySelectorAll('.ws-tree-file-btn').find((b) => b.title === 'index.html').click();
  createdEditorOpts.onDiagnostics([
    { from: 25, to: 30, line: 4, col: 3, severity: 'error', message: 'Tag <div> belum ditutup.' }
  ]);
  const probItem = byId.get('ws-problems-list').children[0];
  assert.ok(probItem, 'Problems drawer must render diagnostic row');
  assert.ok(probItem.className.includes('ws-problem-item error'));
  probItem.click();
  assert.equal(byId.get('ws-status-cursor').textContent, 'Ln 4, Col 3');

  // Toggle settings controls
  const lnToggle = byId.get('ws-pref-line-numbers');
  lnToggle.checked = false;
  lnToggle.dispatchEvent({ type: 'change', target: lnToggle });
  assert.equal(editorApi.getLineNumbersEnabled(), false);
  lnToggle.checked = true;
  lnToggle.dispatchEvent({ type: 'change', target: lnToggle });
  assert.equal(editorApi.getLineNumbersEnabled(), true);

  const alToggle = byId.get('ws-pref-active-line');
  alToggle.checked = false;
  alToggle.dispatchEvent({ type: 'change', target: alToggle });
  assert.equal(editorApi.getHighlightActiveLine(), false);

  const igToggle = byId.get('ws-pref-indent-guides');
  igToggle.checked = false;
  igToggle.dispatchEvent({ type: 'change', target: igToggle });
  assert.equal(editorApi.getIndentGuidesEnabled(), false);

  // Switch Dark <-> Light & Split View <-> Editor Only
  curTheme = 'light';
  win.OcongWorkspace.onThemeChange?.('light');
  layoutBtns.find((b) => b.dataset.wsLayout === 'editor').click();
  assert.equal(wsBody.getAttribute('data-layout'), 'editor');
  layoutBtns.find((b) => b.dataset.wsLayout === 'split').click();
  assert.equal(wsBody.getAttribute('data-layout'), 'split');

  win.OcongWorkspace.destroy();
});
