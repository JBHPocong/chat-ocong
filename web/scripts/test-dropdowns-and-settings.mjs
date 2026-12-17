import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const frontendDir = path.join(repoRoot, 'web', 'chat-ocong', 'frontend');
const apkDir = path.join(repoRoot, 'apk', 'app', 'src', 'main', 'java', 'com', 'example');

const html = fs.readFileSync(path.join(frontendDir, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(frontendDir, 'style.css'), 'utf8');
const scriptJs = fs.readFileSync(path.join(frontendDir, 'script.js'), 'utf8');
const workspaceJs = fs.readFileSync(path.join(frontendDir, 'workspace.js'), 'utf8');

const authVmKt = fs.readFileSync(path.join(apkDir, 'ui', 'auth', 'AuthViewModel.kt'), 'utf8');
const cloudWsVmKt = fs.readFileSync(path.join(apkDir, 'ui', 'workspace', 'CloudWorkspaceViewModel.kt'), 'utf8');
const localWsVmKt = fs.readFileSync(path.join(apkDir, 'ui', 'workspace', 'LocalWorkspaceViewModel.kt'), 'utf8');
const explorerPaneKt = fs.readFileSync(path.join(apkDir, 'ui', 'workspace', 'WorkspaceExplorerPane.kt'), 'utf8');

function extractFunction(source, fnName) {
  const marker = `function ${fnName}(`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `Missing function ${fnName}`);
  let parenDepth = 0;
  let paramsEnd = -1;
  for (let i = start + marker.length - 1; i < source.length; i++) {
    if (source[i] === '(') parenDepth++;
    else if (source[i] === ')') {
      parenDepth--;
      if (parenDepth === 0) {
        paramsEnd = i;
        break;
      }
    }
  }
  assert.notEqual(paramsEnd, -1, `Unterminated params for ${fnName}`);
  let depth = 0;
  let inBody = false;
  let quote = '';
  let escaped = false;
  for (let i = paramsEnd + 1; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        quote = '';
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') {
      depth++;
      inBody = true;
    } else if (ch === '}') {
      depth--;
      if (inBody && depth === 0) {
        return source.slice(start, i + 1);
      }
    }
  }
  throw new Error(`Unterminated function ${fnName}`);
}

function createFakeSelectDom(initialOptions = []) {
  const listeners = new Map();
  let currentValue = initialOptions[0]?.value ?? '';
  const options = [];
  const doc = {
    activeElement: null,
    createElement(tag) {
      assert.equal(tag, 'option');
      return { tagName: 'OPTION', value: '', textContent: '', disabled: false, parentNode: null };
    }
  };
  const selectEl = {
    ownerDocument: doc,
    options,
    get value() { return currentValue; },
    set value(v) { currentValue = String(v); },
    appendChild(opt) {
      opt.parentNode = selectEl;
      options.push(opt);
      return opt;
    },
    remove(idx) {
      const [removed] = options.splice(idx, 1);
      if (removed) removed.parentNode = null;
    },
    removeChild(opt) {
      const idx = options.indexOf(opt);
      if (idx >= 0) this.remove(idx);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type) {
      for (const fn of listeners.get(type) || []) fn({ type, target: selectEl });
    }
  };
  for (const item of initialOptions) {
    const opt = doc.createElement('option');
    opt.value = String(item.value);
    opt.textContent = String(item.label ?? item.value);
    opt.disabled = Boolean(item.disabled);
    selectEl.appendChild(opt);
  }
  return { doc, selectEl };
}

test('syncSelectOptions preserves DOM option identity when unchanged and patches in-place', () => {
  const flushSrc = extractFunction(scriptJs, 'flushPendingSelectSync');
  const syncSrc = extractFunction(scriptJs, 'syncSelectOptions');
  const { doc, selectEl } = createFakeSelectDom([
    { value: 'openai', label: 'OpenAI' },
    { value: 'anthropic', label: 'Anthropic' }
  ]);
  const ctx = vm.createContext({ document: doc });
  vm.runInContext(`${flushSrc}\n${syncSrc}`, ctx);

  const firstOpt = selectEl.options[0];
  const secondOpt = selectEl.options[1];
  const mutatedSame = ctx.syncSelectOptions(
    selectEl,
    [
      { value: 'openai', label: 'OpenAI' },
      { value: 'anthropic', label: 'Anthropic' }
    ],
    'anthropic'
  );
  assert.equal(mutatedSame, false);
  assert.strictEqual(selectEl.options[0], firstOpt);
  assert.strictEqual(selectEl.options[1], secondOpt);
  assert.equal(selectEl.value, 'anthropic');

  const mutatedPatch = ctx.syncSelectOptions(
    selectEl,
    [
      { value: 'openai', label: 'OpenAI (Official)' },
      { value: 'anthropic', label: 'Anthropic' },
      { value: 'gemini', label: 'Gemini' }
    ],
    'gemini'
  );
  assert.equal(mutatedPatch, true);
  assert.strictEqual(selectEl.options[0], firstOpt);
  assert.equal(selectEl.options[0].textContent, 'OpenAI (Official)');
  assert.equal(selectEl.options.length, 3);
  assert.equal(selectEl.value, 'gemini');
});

test('syncSelectOptions defers mutations while focused and preserves user change selection on flush', () => {
  const flushSrc = extractFunction(scriptJs, 'flushPendingSelectSync');
  const syncSrc = extractFunction(scriptJs, 'syncSelectOptions');
  const { doc, selectEl } = createFakeSelectDom([
    { value: 'a', label: 'Alpha' },
    { value: 'b', label: 'Beta' }
  ]);
  const ctx = vm.createContext({ document: doc });
  vm.runInContext(`${flushSrc}\n${syncSrc}`, ctx);

  doc.activeElement = selectEl;
  selectEl.value = 'a';
  const optA = selectEl.options[0];
  const mutatedWhileFocused = ctx.syncSelectOptions(
    selectEl,
    [
      { value: 'a', label: 'Alpha' },
      { value: 'b', label: 'Beta' },
      { value: 'c', label: 'Gamma' }
    ],
    'a',
    { deferIfFocused: true, preserveValueIfFocused: true }
  );
  assert.equal(mutatedWhileFocused, false);
  assert.equal(selectEl.options.length, 2);
  assert.strictEqual(selectEl.options[0], optA);

  // User picks 'b' before blurring
  selectEl.value = 'b';
  selectEl.dispatch('change');
  assert.equal(selectEl.options.length, 3);
  assert.equal(selectEl.value, 'b');
  assert.strictEqual(selectEl.options[0], optA);
});

test('HTML & CSS define native select color-scheme, option contrast, BYOK select sizing, and popover ARIA', () => {
  assert.match(html, /id="composer-more-btn"[^>]*aria-haspopup="menu"/);
  assert.match(css, /:root\s*\{[^}]*color-scheme:\s*dark;/s);
  assert.match(css, /body\[data-theme="light"\]\s*\{[^}]*color-scheme:\s*light;/s);
  assert.match(css, /select option,\s*select optgroup\s*\{[^}]*background-color:\s*var\(--bg-elevated\);[^}]*color:\s*var\(--text-primary\);/s);
  assert.match(css, /\.byok-field select\s*\{[^}]*max-width:\s*100%;/s);
  assert.match(css, /\.ws-popover-menu\s*\{[^}]*z-index:\s*90;/s);
});

test('script.js guards settings/BYOK async races, language mode snap-back, modal drag-out, and popover mutual exclusion', () => {
  assert.doesNotMatch(scriptJs, /el\.settingsAiLangSelect\.innerHTML\s*=\s*['"]['"]/);
  assert.doesNotMatch(scriptJs, /el\.byokProviderSelect\.innerHTML\s*=\s*['"]['"]/);
  assert.doesNotMatch(scriptJs, /el\.byokModelSelect\.innerHTML\s*=\s*['"]['"]/);
  assert.doesNotMatch(scriptJs, /el\.thinkingModeBtn\.click\(\)/);
  assert.match(scriptJs, /function toggleThinkingMode\(\)/);
  assert.match(scriptJs, /function closeComposerOverflowMenu\(\)/);
  assert.match(scriptJs, /let settingsLoadSeq = 0;/);
  assert.match(scriptJs, /let byokLoadSeq = 0;/);
  assert.match(scriptJs, /let byokModelsSeq = 0;/);
  assert.match(scriptJs, /let byokFormDirty = false;/);
  assert.match(scriptJs, /selected === 'automatic' && desiredMode === 'fixed'/);
  assert.match(scriptJs, /-- Pilih model dari daftar --/);
  assert.match(scriptJs, /backdrop\.addEventListener\('pointerdown'/);
  assert.match(scriptJs, /startedInsideContent/);
  assert.match(scriptJs, /moreBtn\.setAttribute\('aria-haspopup',\s*'menu'\)/);
  assert.match(scriptJs, /state\.contextTargetConv\?\.id === conv\.id/);
  assert.match(scriptJs, /closePopoversAndMenus,/);
  assert.match(scriptJs, /syncSelectOptions,/);
});

test('workspace.js guards GitHub repo/branch races, avoids innerHTML wipes on selects, and clamps popover menus', () => {
  assert.doesNotMatch(workspaceJs, /repoSelect\.innerHTML\s*=\s*['"]['"]/);
  assert.doesNotMatch(workspaceJs, /branchSelect\.innerHTML\s*=\s*['"]['"]/);
  const renderProjSrc = extractFunction(workspaceJs, 'renderProjectDropdown');
  assert.doesNotMatch(renderProjSrc, /\.innerHTML\s*=/);
  const renderPreviewSrc = extractFunction(workspaceJs, 'renderPreviewEntryOptions');
  assert.doesNotMatch(renderPreviewSrc, /\.innerHTML\s*=/);
  assert.match(workspaceJs, /loadingBranches:\s*false/);
  assert.match(workspaceJs, /branchesSeq:\s*0/);
  assert.match(workspaceJs, /reposSeq:\s*0/);
  assert.match(workspaceJs, /userSelectedBranchForRepo:\s*''/);
  assert.match(workspaceJs, /-- Pilih dari \$\{filteredRepos\.length\} hasil --/);
  assert.match(workspaceJs, /function positionPopoverMenu\(/);
  assert.match(workspaceJs, /function clearPopoverMenuPosition\(/);
  assert.match(workspaceJs, /menu\.style\.position = 'fixed';/);
  assert.match(workspaceJs, /closePopoversAndMenus\?\.\(\{\s*exceptWorkspace:\s*true\s*\}\)/);
});

test('Android ViewModels and Explorer pane guard BYOK/GitHub races and preserve selected repository/branch', () => {
  assert.match(authVmKt, /private var byokModelsFetchSeq:\s*Long = 0L/);
  assert.match(authVmKt, /private var byokModelsFetchJob:\s*Job\? = null/);
  assert.match(authVmKt, /state\.byokProviderId == provider\.id/);
  assert.match(authVmKt, /AiLanguageCatalog\.DEFAULT_CODE/);
  for (const [label, src] of [['CloudWorkspaceViewModel', cloudWsVmKt], ['LocalWorkspaceViewModel', localWsVmKt]]) {
    assert.match(src, /private var githubReposSeq:\s*Long = 0L/, label);
    assert.match(src, /private var githubBranchesSeq:\s*Long = 0L/, label);
    assert.match(src, /private var githubBranchesJob:\s*Job\? = null/, label);
    assert.match(src, /private var githubUserSelectedBranchForRepo:\s*String\? = null/, label);
    assert.match(src, /if \(requestSeq != githubBranchesSeq\) return@onSuccess/, label);
    assert.match(src, /if \(requestSeq != githubBranchesSeq\) return@onFailure/, label);
    assert.match(src, /if \(requestSeq != githubReposSeq\) return@onSuccess/, label);
    assert.match(src, /userPickedForRepo/, label);
  }
  assert.match(explorerPaneKt, /listOf\(chosen\) \+ top\.take\(14\)/);
  assert.match(explorerPaneKt, /Branch Target \(Memuat\.\.\.\)/);
});

test('static HTML Provider AI and Pilihan Bahasa options match backend catalogs in order and label', async () => {
  const { AI_LANGUAGE_CATALOG } = await import(path.join(repoRoot, 'web', 'chat-ocong', 'backend', 'language-prefs.js'));
  const { BYOK_PROVIDER_CATALOG } = await import(path.join(repoRoot, 'web', 'chat-ocong', 'backend', 'byok-providers.js'));

  const extractOptions = (selectId) => {
    const re = new RegExp(`<select[^>]*id="${selectId}"[^>]*>([\\s\\S]*?)</select>`);
    const match = html.match(re);
    assert.ok(match, `Missing <select id="${selectId}">`);
    const out = [];
    const optRe = /<option\s+value="([^"]*)">([\s\S]*?)<\/option>/g;
    let m;
    while ((m = optRe.exec(match[1])) !== null) {
      out.push({ value: m[1], label: m[2].trim() });
    }
    return out;
  };

  const expectedLangs = AI_LANGUAGE_CATALOG.map((item) => {
    const displayLabel = item.label || item.nativeLabel || item.nativeName || item.code;
    return {
      value: item.code,
      label: item.code === 'automatic'
        ? displayLabel
        : (displayLabel.includes(`(${item.code})`) ? displayLabel : `${displayLabel} (${item.code})`)
    };
  });
  expectedLangs.push({ value: '__custom__', label: 'Bahasa Lainnya (Kode Kustom)...' });
  assert.deepEqual(extractOptions('settings-ai-lang-select'), expectedLangs);

  const expectedProviders = BYOK_PROVIDER_CATALOG.map((p) => ({ value: p.id, label: p.label }));
  assert.deepEqual(extractOptions('byok-provider-select'), expectedProviders);
});

test('syncSelectOptions defers mutations when custom select trigger is focused or listbox is open and guards blur flush', () => {
  const flushSrc = extractFunction(scriptJs, 'flushPendingSelectSync');
  const syncSrc = extractFunction(scriptJs, 'syncSelectOptions');
  const { doc, selectEl } = createFakeSelectDom([
    { value: 'openai', label: 'OpenAI' },
    { value: 'cerebras', label: 'Cerebras' }
  ]);
  let syncUiCalls = 0;
  const fakeTrigger = { tagName: 'BUTTON', id: 'trigger-prov' };
  selectEl._ocongTrigger = fakeTrigger;
  selectEl._ocongOpen = true;
  selectEl._ocongSyncUi = () => { syncUiCalls += 1; };
  doc.activeElement = fakeTrigger;

  const ctx = { document: doc };
  vm.createContext(ctx);
  vm.runInContext(`${flushSrc}\n${syncSrc}`, ctx);

  const mutated = ctx.syncSelectOptions(
    selectEl,
    [{ value: 'openai', label: 'OpenAI' }, { value: 'groq', label: 'Groq' }],
    'groq',
    { deferIfFocused: true, preserveValueIfFocused: true }
  );
  assert.equal(mutated, false);
  assert.ok(selectEl._ocongPendingSync, 'Expected pending sync while custom select is open');
  assert.equal(selectEl.options[1].value, 'cerebras');

  // Premature blur while listbox is still open must NOT mutate options
  selectEl.dispatch('blur');
  assert.ok(selectEl._ocongPendingSync, 'Blur must not flush while _ocongOpen is true');
  assert.equal(selectEl.options[1].value, 'cerebras');

  // Closing the listbox then flushing applies deferred options and updates UI
  selectEl._ocongOpen = false;
  doc.activeElement = null;
  ctx.flushPendingSelectSync(selectEl, 'close');
  assert.equal(selectEl._ocongPendingSync, undefined);
  assert.equal(selectEl.options[1].value, 'groq');
  assert.equal(selectEl.value, 'groq');
  assert.ok(syncUiCalls >= 1);
});

test('in-DOM custom select combobox architecture prevents OS popup release-close bugs across all selects', () => {
  assert.match(scriptJs, /select:not\(:disabled\):not\(\.ocong-select-native\)/);
  assert.match(scriptJs, /function initCustomSelect\(selectEl\)/);
  assert.match(scriptJs, /function enhanceCustomSelects\(root = document\)/);
  assert.match(scriptJs, /function closeActiveCustomSelect\(opts = \{\}\)/);
  assert.match(scriptJs, /function isSelectInteracting\(selectEl\)/);
  assert.match(scriptJs, /trigger\.setAttribute\('role',\s*'combobox'\)/);
  assert.match(scriptJs, /listbox\.setAttribute\('role',\s*'listbox'\)/);
  assert.match(scriptJs, /trigger\.addEventListener\('click',/);
  assert.match(scriptJs, /lastDismissedBackdropTarget === backdrop/);
  assert.match(scriptJs, /e\.__ocongEscapeHandled = true;\s*close\(\{ restoreFocus: true \}\);/);
  assert.match(scriptJs, /closePopoversAndMenus\(\{ exceptCustomSelect: true \}\)/);
  assert.match(scriptJs, /enhanceCustomSelects\(document\);/);
  assert.match(scriptJs, /enhanceCustomSelects\(form\);/);
  assert.match(scriptJs, /enhanceCustomSelects,/);

  assert.match(css, /select\.ocong-select-native\s*\{/);
  assert.match(css, /\.ocong-select-trigger\s*\{/);
  assert.match(css, /\.ocong-select-trigger \.ocong-select-value\s*\{[^}]*font-weight:\s*inherit;[^}]*color:\s*inherit;/s);
  assert.match(css, /\.ocong-select-listbox\s*\{/);
  assert.match(css, /\.ocong-select-option\s*\{/);
  assert.match(css, /\.ws-settings-body \.ocong-select-trigger/);
  assert.match(css, /@media \(pointer: coarse\)\s*\{[^}]*min-height:\s*40px;/s);
});

