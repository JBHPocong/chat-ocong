import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { AI_LANGUAGE_CATALOG } from '../chat-ocong/backend/language-prefs.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const FRONTEND_DIR = path.join(ROOT, 'chat-ocong', 'frontend');
const INDEX_HTML = fs.readFileSync(path.join(FRONTEND_DIR, 'index.html'), 'utf8');
const STYLE_CSS = fs.readFileSync(path.join(FRONTEND_DIR, 'style.css'), 'utf8');
const PLACEHOLDERS_JS = fs.readFileSync(path.join(FRONTEND_DIR, 'placeholders-i18n.js'), 'utf8');
const SCRIPT_JS = fs.readFileSync(path.join(FRONTEND_DIR, 'script.js'), 'utf8');
const WORKSPACE_JS = fs.readFileSync(path.join(FRONTEND_DIR, 'workspace.js'), 'utf8');

function hexToRelativeLuminance(hex) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
}

function contrastRatio(hexA, hexB) {
  const l1 = hexToRelativeLuminance(hexA);
  const l2 = hexToRelativeLuminance(hexB);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
}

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

class MiniElement {
  constructor(tagName = 'div', id = '', attrs = {}) {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.dataset = {};
    this.style = {};
    this.attributes = { ...attrs };
    this.classList = new MiniClassList((attrs.class || '').split(/\s+/));
    this.value = attrs.value || '';
    this.placeholder = attrs.placeholder || '';
    this.type = attrs.type || '';
    this.children = [];
    this._listeners = new Map();
    this._innerHTML = '';
    this.textContent = '';
  }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k === 'placeholder') this.placeholder = String(v);
  }
  getAttribute(k) {
    if (k === 'placeholder') return this.placeholder;
    return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
  }
  addEventListener(type, fn) {
    const arr = this._listeners.get(type) || [];
    arr.push(fn);
    this._listeners.set(type, arr);
  }
  dispatchEvent(ev) {
    const arr = this._listeners.get(ev.type) || [];
    for (const fn of arr) fn(ev);
  }
  appendChild(child) {
    this.children.push(child);
    return child;
  }
  append(...nodes) {
    for (const n of nodes) this.children.push(n);
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  focus() {}
  set innerHTML(val) {
    this._innerHTML = String(val || '');
    this.children = [];
  }
  get innerHTML() {
    return this._innerHTML;
  }
}

test('1. HTML audit: every text input and textarea has proper placeholder, no pre-filled example value, and script load order is valid', () => {
  const inputTags = [...INDEX_HTML.matchAll(/<input\b([^>]*)>/gi)];
  const textareaTags = [...INDEX_HTML.matchAll(/<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/gi)];

  assert.ok(inputTags.length >= 20, 'Expected at least 20 <input> fields in index.html');
  assert.ok(textareaTags.length >= 10, 'Expected at least 10 <textarea> fields in index.html');

  for (const m of inputTags) {
    const attrs = m[1];
    const typeMatch = attrs.match(/\btype=["']([^"']+)["']/i);
    const type = (typeMatch ? typeMatch[1] : 'text').toLowerCase();
    if (type === 'file' || type === 'checkbox' || type === 'radio' || type === 'hidden') continue;

    const idMatch = attrs.match(/\bid=["']([^"']+)["']/i);
    const id = idMatch ? idMatch[1] : '(unknown)';
    assert.match(attrs, /\bplaceholder=["'][^"']+["']/i, `Input #${id} must define a non-empty placeholder attribute`);
    assert.equal(/\bvalue=["'][^"']+["']/i.test(attrs), false, `Input #${id} must not hardcode a pre-filled value attribute`);
  }

  for (const m of textareaTags) {
    const attrs = m[1];
    const innerText = m[2].trim();
    const idMatch = attrs.match(/\bid=["']([^"']+)["']/i);
    const id = idMatch ? idMatch[1] : '(unknown)';
    assert.match(attrs, /\bplaceholder=["'][^"']+["']/i, `Textarea #${id} must define a non-empty placeholder attribute`);
    assert.equal(innerText, '', `Textarea #${id} must be empty by default rather than containing example inner text`);
  }

  // Script order: placeholders-i18n.js must load before script.js and workspace.js
  const idxPh = INDEX_HTML.indexOf('src="placeholders-i18n.js"');
  const idxScript = INDEX_HTML.indexOf('src="script.js"');
  const idxWorkspace = INDEX_HTML.indexOf('src="workspace.js"');
  assert.ok(idxPh > 0 && idxPh < idxScript && idxScript < idxWorkspace, 'placeholders-i18n.js must precede script.js and workspace.js');

  // Preserve validation labels & hints
  assert.match(INDEX_HTML, /\(min\. 8 karakter, huruf &amp; angka\)/);
  assert.match(INDEX_HTML, /\(6 digit\)/);
});

test('2. CSS audit: dark and light themes define global ::placeholder styling with accessible WCAG contrast', () => {
  const darkBlock = STYLE_CSS.match(/:root\s*\{([\s\S]*?)\}/);
  const lightBlock = STYLE_CSS.match(/body\[data-theme="light"\]\s*\{([\s\S]*?)\}/);
  assert.ok(darkBlock && lightBlock, 'Theme variable blocks must exist');

  const darkPh = darkBlock[1].match(/--placeholder-color:\s*(#[0-9a-fA-F]{6})/)?.[1];
  const darkBgInput = darkBlock[1].match(/--bg-input:\s*(#[0-9a-fA-F]{6})/)?.[1];
  const darkTextPrimary = darkBlock[1].match(/--text-primary:\s*(#[0-9a-fA-F]{6})/)?.[1];
  assert.ok(darkPh && darkBgInput && darkTextPrimary);

  const lightPh = lightBlock[1].match(/--placeholder-color:\s*(#[0-9a-fA-F]{6})/)?.[1];
  const lightBgInput = lightBlock[1].match(/--bg-input:\s*(#[0-9a-fA-F]{6})/)?.[1];
  const lightTextPrimary = lightBlock[1].match(/--text-primary:\s*(#[0-9a-fA-F]{6})/)?.[1];
  assert.ok(lightPh && lightBgInput && lightTextPrimary);

  const darkContrast = contrastRatio(darkPh, darkBgInput);
  const lightContrast = contrastRatio(lightPh, lightBgInput);
  assert.ok(darkContrast >= 4.5, `Dark placeholder contrast (${darkContrast.toFixed(2)}) must be >= 4.5:1`);
  assert.ok(lightContrast >= 4.5, `Light placeholder contrast (${lightContrast.toFixed(2)}) must be >= 4.5:1`);
  assert.notEqual(darkPh.toLowerCase(), darkTextPrimary.toLowerCase());
  assert.notEqual(lightPh.toLowerCase(), lightTextPrimary.toLowerCase());

  assert.match(
    STYLE_CSS,
    /input::placeholder,\s*textarea::placeholder\s*\{[\s\S]*?color:\s*var\(--placeholder-color\);\s*opacity:\s*1;/
  );
  assert.match(STYLE_CSS, /#chat-input::placeholder\s*\{[\s\S]*?color:\s*var\(--placeholder-color\)/);
  assert.match(STYLE_CSS, /\.ws-terminal-input::placeholder\s*\{/);
});

test('3. Multilingual coverage: all 17 catalog languages, automatic locale detection, and dynamic switching work without Indonesian lock-in', () => {
  const domMap = new Map();
  const inputTags = [...INDEX_HTML.matchAll(/<(input|textarea)\b([^>]*)>/gi)];
  for (const m of inputTags) {
    const tag = m[1];
    const attrs = m[2];
    const id = attrs.match(/\bid=["']([^"']+)["']/i)?.[1];
    if (!id) continue;
    const type = attrs.match(/\btype=["']([^"']+)["']/i)?.[1] || '';
    const ph = attrs.match(/\bplaceholder=["']([^"']*)["']/i)?.[1] || '';
    domMap.set(id, new MiniElement(tag, id, { type, placeholder: ph }));
  }

  const editTa = new MiniElement('textarea', '', { class: 'user-edit-textarea' });
  const storage = new Map();
  const sandbox = {
    window: null,
    navigator: { language: 'en-US', languages: ['en-US'] },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    },
    document: {
      getElementById: (id) => domMap.get(id) || null,
      querySelectorAll: (sel) => (sel === '.user-edit-textarea' ? [editTa] : [])
    }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(PLACEHOLDERS_JS, sandbox);

  const phApi = sandbox.window.OcongPlaceholders;
  assert.ok(phApi, 'OcongPlaceholders must be registered');

  const catalogCodes = AI_LANGUAGE_CATALOG.map((c) => c.code).filter((c) => c !== 'automatic');
  const idKeys = Object.keys(phApi.TRANSLATIONS.id);

  for (const code of catalogCodes) {
    assert.ok(phApi.TRANSLATIONS[code], `Missing translation dictionary for catalog language "${code}"`);
    for (const key of idKeys) {
      const val = phApi.TRANSLATIONS[code][key];
      assert.equal(typeof val, 'string', `Missing key "${key}" for language "${code}"`);
      assert.ok(val.trim().length > 0, `Empty key "${key}" for language "${code}"`);
    }
  }

  // Automatic follows navigator.language ('en-US' -> 'en')
  assert.equal(phApi.resolveUiLanguage('automatic'), 'en');
  // Custom BCP-47 subtag fallback ('pt-BR' -> 'pt', unknown 'nl' -> 'en')
  assert.equal(phApi.resolveUiLanguage('pt-BR'), 'pt');
  assert.equal(phApi.resolveUiLanguage('nl'), 'en');

  // Dynamic switching updates DOM placeholders cleanly and never locks into Indonesian
  phApi.applyLocalizedPlaceholders('en');
  assert.equal(domMap.get('chat-input').placeholder, 'Ask Ocong AI...');
  assert.equal(domMap.get('login-password').placeholder, 'Enter your password');
  assert.equal(domMap.get('ws-agent-input').placeholder.includes('Instruct Agentic Coding'), true);
  assert.equal(editTa.placeholder, 'Edit your message...');

  phApi.applyLocalizedPlaceholders('ja');
  assert.equal(domMap.get('chat-input').placeholder, 'Ocong AIに質問する...');
  assert.equal(domMap.get('ws-terminal-input').placeholder.includes('Bash / Pythonコマンドを入力'), true);

  // BYOK custom default URL override is respected while other fields remain localized
  phApi.applyLocalizedPlaceholders('en', { byokDefaultUrl: 'https://integrate.api.nvidia.com/v1', terminalBusy: true });
  assert.equal(domMap.get('byok-base-url-input').placeholder, 'https://api.example.com/v1' ? 'https://integrate.api.nvidia.com/v1' : '');
  assert.equal(domMap.get('ws-terminal-input').placeholder, 'Program waiting for stdin (press Ctrl+C to stop)...');

  // Empty value still stays empty when placeholder changes (never turns into input value)
  assert.equal(domMap.get('chat-input').value, '');
  assert.equal(domMap.get('ws-agent-input').value, '');
});

test('4. Workspace & Prompt behavior: example strings act as placeholders, never pre-filled values, while rename preserves real names', async () => {
  const domMap = new Map();
  for (const id of [
    'ws-file-tree', 'ws-preview-entry', 'ws-terminal-output', 'ws-terminal-input',
    'ws-terminal-cwd', 'ws-terminal-exit', 'ws-terminal-prompt-label', 'ws-terminal-stop-btn',
    'ws-mem-lang', 'ws-mem-framework', 'ws-mem-goal', 'ws-mem-structure',
    'ws-mem-deps', 'ws-mem-conventions', 'ws-mem-arch', 'ws-mem-prefs'
  ]) {
    domMap.set(id, new MiniElement(id.includes('mem-') ? 'textarea' : 'div', id));
  }

  const storage = new Map();
  const promptsShown = [];
  const apiRequests = [];

  const sandbox = {
    window: null,
    navigator: { language: 'en-US', languages: ['en-US'] },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    },
    document: {
      readyState: 'complete',
      getElementById: (id) => domMap.get(id) || null,
      querySelectorAll: () => [],
      createElement: (tag) => new MiniElement(tag),
      createDocumentFragment: () => new MiniElement('fragment'),
      addEventListener: () => {}
    },
    requestAnimationFrame: (fn) => fn(),
    cancelAnimationFrame: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout,
    clearTimeout,
    AbortController
  };
  sandbox.window = sandbox;

  vm.runInNewContext(PLACEHOLDERS_JS, sandbox);
  const phApi = sandbox.window.OcongPlaceholders;

  sandbox.window.ChatOcongBridge = {
    getUser: () => ({ id: 'u1', email: 'dev@example.com', plan: 'pro' }),
    getToken: () => 'jwt-token',
    getTheme: () => 'dark',
    getPlaceholder: (key) => phApi.getPlaceholder(key, 'en'),
    showToast: () => {},
    showConfirm: () => {},
    showPrompt: (title, initialValue, onSubmit, opts = {}) => {
      const placeholder = opts.placeholder || (opts.placeholderKey ? phApi.getPlaceholder(opts.placeholderKey, 'en') : '');
      promptsShown.push({ title, initialValue, placeholder, onSubmit, opts });
    },
    setProjectChatContext: () => {},
    apiUrl: (p) => p,
    apiFetch: async (url, init = {}) => {
      apiRequests.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
      if (url === '/api/projects') {
        return { projects: [{ id: 'p1', name: 'My Real App', entry_file: 'index.html' }] };
      }
      if (url === '/api/projects/p1') {
        return {
          project: { id: 'p1', name: 'My Real App', entry_file: 'index.html' },
          files: [{ id: 'f1', path: 'index.html', content: '<h1>Hi</h1>', language: 'html' }]
        };
      }
      if (url === '/api/projects/p1/memory') {
        return {
          memory: {
            programming_language: '',
            framework: '',
            project_goal: '',
            structure_summary: '',
            dependencies_json: '[]',
            coding_conventions: '',
            architecture_decisions: '',
            preferences: ''
          }
        };
      }
      if (url === '/api/projects/p1/checkpoints') return { checkpoints: [] };
      if (url === '/api/projects/p1/agent/runs') return { runs: [] };
      if (url === '/api/projects/p1/conversations') return { conversations: [] };
      if (url === '/api/projects/p1/index') return { files: [] };
      return {};
    }
  };

  // Expose internal prompt handlers via hooking button clicks on MiniElement
  const newProjBtn = new MiniElement('button', 'ws-new-project-btn');
  const renProjBtn = new MiniElement('button', 'ws-rename-project-btn');
  const newFileBtn = new MiniElement('button', 'ws-new-file-btn');
  const newFolderBtn = new MiniElement('button', 'ws-new-folder-btn');
  const memForm = new MiniElement('form', 'ws-memory-form');
  domMap.set('ws-new-project-btn', newProjBtn);
  domMap.set('ws-rename-project-btn', renProjBtn);
  domMap.set('ws-new-file-btn', newFileBtn);
  domMap.set('ws-new-folder-btn', newFolderBtn);
  domMap.set('ws-memory-form', memForm);

  vm.runInNewContext(WORKSPACE_JS, sandbox);
  await sandbox.window.OcongWorkspace.open('p1');

  // Terminal idle placeholder localized via bridge
  assert.equal(domMap.get('ws-terminal-input').placeholder, 'Type Bash / Python command (e.g. ls -la, python3 --version)...');

  // 1) Create Project: NO pre-filled 'Proyek Web Baru', uses localized placeholder
  newProjBtn.dispatchEvent({ type: 'click' });
  const createProjPrompt = promptsShown.at(-1);
  assert.equal(createProjPrompt.initialValue, '');
  assert.equal(createProjPrompt.placeholder, 'e.g. Cashier App / Web Portfolio');
  // Submitting empty string does not create project with placeholder text
  await createProjPrompt.onSubmit('');
  assert.equal(apiRequests.some((r) => r.url === '/api/projects' && r.method === 'POST'), false);

  // 2) Rename Project: preserves genuine existing project name
  renProjBtn.dispatchEvent({ type: 'click' });
  const renameProjPrompt = promptsShown.at(-1);
  assert.equal(renameProjPrompt.initialValue, 'My Real App');
  assert.equal(renameProjPrompt.placeholder, 'e.g. Cashier App / Web Portfolio');

  // 3) Create File: clean title (no embedded example), empty initialValue, localized placeholder
  newFileBtn.dispatchEvent({ type: 'click' });
  const createFilePrompt = promptsShown.at(-1);
  assert.equal(createFilePrompt.title, 'Buat File Baru');
  assert.equal(createFilePrompt.initialValue, '');
  assert.equal(createFilePrompt.placeholder, 'e.g. src/utils.js');
  // Submitting trailing-slash folder prefix without filename is safely ignored
  await createFilePrompt.onSubmit('src/');
  assert.equal(apiRequests.some((r) => r.url === '/api/projects/p1/files' && r.method === 'POST'), false);

  // 4) Create Folder: clean title, empty initialValue (NOT 'src/components'), localized placeholder
  newFolderBtn.dispatchEvent({ type: 'click' });
  const createFolderPrompt = promptsShown.at(-1);
  assert.equal(createFolderPrompt.title, 'Buat Folder Baru');
  assert.equal(createFolderPrompt.initialValue, '');
  assert.equal(createFolderPrompt.placeholder, 'e.g. src/components');

  // 5) Project Memory empty dependencies_json ('[]') clears input value so placeholder shows, and saving blank restores '[]' without placeholder text
  assert.equal(domMap.get('ws-mem-deps').value, '');
  await memForm.dispatchEvent({ type: 'submit', preventDefault: () => {} });
  const savedMemReq = apiRequests.find((r) => r.url === '/api/projects/p1/memory' && r.method === 'PUT');
  assert.ok(savedMemReq);
  assert.equal(savedMemReq.body.dependencies_json, '[]');

  // 6) Verify script.js showPrompt assigns value & placeholder after form clone
  assert.match(SCRIPT_JS, /el\.promptModalInput\s*=\s*form\.querySelector\('#prompt-modal-input'\);\s*\n\s*el\.promptModalInput\.value\s*=\s*initialValue\s*\|\|\s*'';/);
  assert.match(SCRIPT_JS, /editTextarea\.placeholder\s*=\s*getLocalizedPlaceholder\('user-edit-textarea'\)/);
});
