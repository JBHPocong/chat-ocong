import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());
const FRONTEND = path.join(ROOT, 'chat-ocong/frontend');
const INDEX_HTML = fs.readFileSync(path.join(FRONTEND, 'index.html'), 'utf8');
const STYLE_CSS = fs.readFileSync(path.join(FRONTEND, 'style.css'), 'utf8');
const SCRIPT_JS = fs.readFileSync(path.join(FRONTEND, 'script.js'), 'utf8');
const WORKSPACE_JS = fs.readFileSync(path.join(FRONTEND, 'workspace.js'), 'utf8');

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function getZIndex(css, selectorRegex) {
  const cleaned = stripCssComments(css);
  const blockRe = /([^{}]+)\{([^{}]+)\}/g;
  let match;
  let found = null;
  while ((match = blockRe.exec(cleaned)) !== null) {
    const sel = match[1].replace(/\s+/g, ' ').trim();
    if (selectorRegex.test(sel)) {
      const zi = match[2].match(/\bz-index\s*:\s*(\d+)/);
      if (zi) found = Number(zi[1]);
    }
  }
  return found;
}

test('1. HTML viewport, 20 MB upload copy, 16px font option, and ARIA semantics', () => {
  assert.match(INDEX_HTML, /<meta[^>]+name="viewport"[^>]+viewport-fit=cover/i);
  assert.match(INDEX_HTML, /maks 20 MB/);
  assert.doesNotMatch(INDEX_HTML, /maks 5 MB/);

  const fontSelect = INDEX_HTML.match(/<select[^>]+id="settings-code-font-size"[\s\S]*?<\/select>/);
  assert.ok(fontSelect, '#settings-code-font-size should exist');
  assert.match(fontSelect[0], /<option\s+value="16px">16px<\/option>/);

  // #ws-activity-bar is a toolbar; .ws-activity-top holds role="tablist"
  assert.match(INDEX_HTML, /id="ws-activity-bar"[^>]*role="toolbar"/);
  assert.match(INDEX_HTML, /class="ws-activity-top"[^>]*role="tablist"/);

  // #plus-tools-btn menu trigger attributes
  assert.match(INDEX_HTML, /id="plus-tools-btn"[^>]*aria-haspopup="menu"/);
  assert.match(INDEX_HTML, /id="plus-tools-btn"[^>]*aria-expanded="false"/);

  // #conv-context-menu and responsive icon buttons have aria-label
  for (const id of [
    'ws-refresh-files-btn',
    'topbar-workspace-btn',
    'topbar-back-admin-btn',
    'open-diff-btn',
    'ws-back-chat-btn',
    'ws-project-menu-btn',
    'conv-context-menu',
    'ws-pref-line-numbers',
    'ws-pref-font-size',
    'settings-theme-select',
    'settings-code-font-size',
    'memory-input',
    'cmd-palette-input'
  ]) {
    const tagRe = new RegExp(`<[^>]+id="${id}"[^>]*>`);
    const m = INDEX_HTML.match(tagRe);
    assert.ok(m, `Expected element #${id}`);
    assert.match(m[0], /\baria-label="[^"]+"/, `#${id} should declare aria-label`);
  }

  // Zero duplicate IDs
  const ids = new Map();
  for (const m of INDEX_HTML.matchAll(/\bid="([^"]+)"/g)) {
    ids.set(m[1], (ids.get(m[1]) || 0) + 1);
  }
  const duplicates = [...ids.entries()].filter(([, count]) => count > 1);
  assert.deepEqual(duplicates, [], `Unexpected duplicate HTML IDs: ${JSON.stringify(duplicates)}`);

  // Context menus expose menuitem roles
  for (const menuId of [
    'conv-context-menu',
    'ws-editor-context-menu',
    'ws-tab-context-menu',
    'ws-explorer-context-menu'
  ]) {
    const idx = INDEX_HTML.indexOf(`id="${menuId}"`);
    assert.ok(idx !== -1, `Expected #${menuId}`);
    const slice = INDEX_HTML.slice(idx, idx + 1500);
    assert.match(slice, /role="menuitem"/, `#${menuId} should include role="menuitem"`);
  }
});

test('2. CSS braces, single reduced-motion block, monotonic z-index, and mobile activity-bar cascade', () => {
  const cleaned = stripCssComments(STYLE_CSS);
  let depth = 0;
  for (const ch of cleaned) {
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
    assert.ok(depth >= 0, 'CSS closing brace appeared without matching opening brace');
  }
  assert.equal(depth, 0, 'CSS braces must be balanced');

  const reducedMotionMatches = cleaned.match(/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/g) || [];
  assert.equal(reducedMotionMatches.length, 1, 'Expected exactly one prefers-reduced-motion media block');

  // Monotonic z-index hierarchy
  const popoverZ = getZIndex(STYLE_CSS, /^\.ws-popover-menu$/);
  const contextZ = getZIndex(STYLE_CSS, /^\.context-menu$/);
  const pickerZ = getZIndex(STYLE_CSS, /^\.cm-color-picker-popover$/);
  const focusExitZ = getZIndex(STYLE_CSS, /^\.ws-focus-exit-btn$/);
  const fullscreenZ = getZIndex(STYLE_CSS, /^\.workspace-shell\.ws-preview-fullscreen:not\(\.hidden\)$/);
  const modalZ = getZIndex(STYLE_CSS, /^\.modal-backdrop$/);
  const toastZ = getZIndex(STYLE_CSS, /^\.toast-container$/);
  const blockedZ = getZIndex(STYLE_CSS, /^\.blocked-screen$/);

  assert.ok(
    popoverZ < contextZ &&
      contextZ < pickerZ &&
      pickerZ < focusExitZ &&
      focusExitZ < fullscreenZ &&
      fullscreenZ < modalZ &&
      modalZ < toastZ &&
      toastZ < blockedZ,
    `Expected monotonic z-index order, got ${JSON.stringify({
      popoverZ,
      contextZ,
      pickerZ,
      focusExitZ,
      fullscreenZ,
      modalZ,
      toastZ,
      blockedZ
    })}`
  );

  // Mobile .ws-activity-bar override MUST come after base .ws-activity-bar rule
  const baseIdx = cleaned.indexOf('\n.ws-activity-bar {');
  const mobileMediaIdx = cleaned.indexOf('@media (max-width: 1080px)', baseIdx);
  assert.ok(baseIdx !== -1 && mobileMediaIdx > baseIdx, 'Mobile 1080px override for .ws-activity-bar must follow base rule');
  const mobileSlice = cleaned.slice(mobileMediaIdx, mobileMediaIdx + 500);
  assert.match(mobileSlice, /\.ws-activity-bar\s*\{[\s\S]*flex-direction\s*:\s*row/);

  // Terminal stays dark-surface readable even in light mode
  assert.match(cleaned, /\.ws-terminal-pane\s*\{[^}]*background\s*:\s*#0d1117/i);
  assert.match(cleaned, /\.ws-drawer-terminal-host\s*\{[^}]*background\s*:\s*#0d1117/i);
  assert.match(cleaned, /body\[data-theme="light"\][\s\S]*?\.ws-terminal-cwd/);
  assert.match(cleaned, /--accent-text\s*:\s*#818cf8/i);
  assert.match(cleaned, /--danger-text\s*:\s*#fca5a5/i);
  assert.match(cleaned, /--accent-text\s*:\s*#4f46e5/i);
  assert.match(cleaned, /--danger-text\s*:\s*#b91c1c/i);

  // Auth/blocked top-clipping guard & dvh pairing
  assert.match(cleaned, /\.auth-screen\s*\{[^}]*100dvh/);
  assert.match(cleaned, /\.auth-card\s*\{[^}]*margin\s*:\s*auto\s+0/);
  assert.match(cleaned, /\.toast-container\s*\{[^}]*pointer-events\s*:\s*none/);
  assert.match(cleaned, /\.toast\s*\{[^}]*pointer-events\s*:\s*auto/);

  // Hover/focus-within reveal keeps file actions accessible on fine pointers
  assert.match(cleaned, /@media\s*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)[\s\S]*?\.ws-tree-file-actions/);
  // Wider explorer default, empty tabs collapse & settings-row action non-clipping
  assert.match(cleaned, /--ws-explorer-w\s*:\s*268px/);
  assert.match(cleaned, /\.ws-tabs-row:has\(#ws-editor-tabs:empty\):has\(#ws-reopen-tab-btn\.hidden\)\s*\{[^}]*display\s*:\s*none/);
  assert.match(cleaned, /\.settings-content\s*\{[^}]*min-width\s*:\s*0/);
  assert.match(cleaned, /\.setting-row:not\(\.column\)\s*>\s*div:first-child\s*\{[^}]*flex\s*:\s*1\s+1\s+0/);
});

test('3. JS modal stack, Escape coordination, font-size sync, and floating menu contracts', () => {
  assert.match(SCRIPT_JS, /\bconst modalStack\s*=/);
  assert.match(SCRIPT_JS, /function syncModalStackZIndex\s*\(/);
  assert.match(SCRIPT_JS, /function closePopoversAndMenus\s*\(/);
  assert.match(SCRIPT_JS, /function closeTopModal\s*\(/);
  assert.match(SCRIPT_JS, /e\.isComposing/);
  assert.match(SCRIPT_JS, /__ocongEscapeHandled/);
  assert.match(SCRIPT_JS, /closeMobileSidebar\s*\(/);
  assert.match(SCRIPT_JS, /syncCodeFontSize\s*[:(]/);
  assert.match(SCRIPT_JS, /!el\.plusToolsBtn\?\.contains\(e\.target\)/);

  // showConfirm async guard & try/catch/finally
  const confirmIdx = SCRIPT_JS.indexOf('function showConfirm(');
  assert.ok(confirmIdx !== -1);
  const confirmSlice = SCRIPT_JS.slice(confirmIdx, confirmIdx + 1400);
  assert.match(confirmSlice, /okBtn\.disabled\s*=\s*false/);
  assert.match(confirmSlice, /catch\s*\(/);
  assert.match(confirmSlice, /finally\s*\{/);

  // workspace.js coordination & explorer width
  assert.match(WORKSPACE_JS, /explorerWidth\s*:\s*268/);
  assert.match(WORKSPACE_JS, /__ocongEscapeHandled/);
  assert.match(WORKSPACE_JS, /closeAllFloatingMenus/);
  assert.match(WORKSPACE_JS, /syncCodeFontSize/);
  assert.match(WORKSPACE_JS, /isNonEditorInput/);
  assert.match(WORKSPACE_JS, /window\.OcongWorkspace\s*=[\s\S]*closeAllFloatingMenus/);
});

test('4. Workspace sidebar nav does not trigger empty Fitur modal and unknown features are ignored', () => {
  const wsBtnMatch = INDEX_HTML.match(/<button[^>]*id="nav-workspace-btn"[^>]*>/);
  assert.ok(wsBtnMatch, '#nav-workspace-btn must exist');
  assert.doesNotMatch(wsBtnMatch[0], /\bdata-feature\s*=/);

  assert.match(SCRIPT_JS, /querySelectorAll\('\.nav-item\[data-feature\]'\)/);
  assert.match(SCRIPT_JS, /btn\.id === 'nav-workspace-btn'\s*\|\|\s*btn\.dataset\.feature === 'workspace'/);

  const fnStart = SCRIPT_JS.indexOf('async function openFeatureView(feature)');
  assert.ok(fnStart !== -1);
  const fnEnd = SCRIPT_JS.indexOf("openModal('feature-modal');", fnStart);
  assert.ok(fnEnd !== -1);
  const fnBody = SCRIPT_JS.slice(fnStart, fnEnd + 40);
  assert.match(fnBody, /if\s*\(feature === 'workspace'\)\s*\{\s*enterWorkspaceView\(/);
  assert.match(fnBody, /!\['gambar',\s*'terjadwal',\s*'pustaka',\s*'plugin',\s*'jelajahi'\]\.includes\(feature\)/);
  assert.match(fnBody, /if\s*\(!el\.featureModalBody\.hasChildNodes\(\)\)\s*return;/);
});

