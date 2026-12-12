import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { EditorState } from '@codemirror/state';

import {
  parseCssColor,
  formatCssColor,
  extractCssVariablesMap,
  scanColorMatchesInText,
  openColorPickerAtCursor,
  closeActiveColorPicker
} from './cm/color-picker.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const FRONTEND_DIR = path.join(ROOT, 'chat-ocong', 'frontend');
const STYLE_CSS = fs.readFileSync(path.join(FRONTEND_DIR, 'style.css'), 'utf8');
const BUNDLE_JS = fs.readFileSync(path.join(FRONTEND_DIR, 'assets', 'vendor', 'codemirror.bundle.js'), 'utf8');

function createMockDOM() {
  class MockClassList {
    constructor(el) {
      this.el = el;
      this.set = new Set();
    }
    _sync() {
      this.set = new Set(String(this.el._className || '').trim().split(/\s+/).filter(Boolean));
    }
    _commit() {
      this.el._className = [...this.set].join(' ');
    }
    add(...tokens) {
      tokens.forEach((t) => this.set.add(t));
      this._commit();
    }
    remove(...tokens) {
      tokens.forEach((t) => this.set.delete(t));
      this._commit();
    }
    contains(token) {
      return this.set.has(token);
    }
  }

  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName || 'div').toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.attrs = new Map();
      this.style = {};
      this._className = '';
      this.classList = new MockClassList(this);
      this.value = '';
      this.textContent = '';
      this.innerHTML = '';
      this.type = '';
      this.title = '';
      this.placeholder = '';
      this.min = '';
      this.max = '';
      this.step = '';
    }
    get className() {
      return this._className;
    }
    set className(val) {
      this._className = String(val || '');
      this.classList._sync();
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === doc.body) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    append(...nodes) {
      nodes.forEach((n) => this.appendChild(n));
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    contains(target) {
      if (target === this) return true;
      return this.children.some((c) => c.contains(target));
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
    }
    getAttribute(k) {
      return this.attrs.get(k) ?? null;
    }
    addEventListener(type, fn, opts) {
      const list = this.listeners.get(type) || [];
      list.push({ fn, capture: opts === true || Boolean(opts && opts.capture) });
      this.listeners.set(type, list);
    }
    removeEventListener(type, fn, opts) {
      const cap = opts === true || Boolean(opts && opts.capture);
      const list = (this.listeners.get(type) || []).filter((e) => !(e.fn === fn && e.capture === cap));
      this.listeners.set(type, list);
    }
    dispatchEvent(evt) {
      const e = evt || {};
      e.target = e.target || this;
      e.preventDefault = e.preventDefault || (() => {});
      e.stopPropagation = e.stopPropagation || (() => {});
      const list = [...(this.listeners.get(e.type) || [])];
      for (const item of list) item.fn(e);
    }
    getBoundingClientRect() {
      if (this.classList.contains('cm-cp-sv-box')) {
        return { left: 100, top: 100, right: 350, bottom: 220, width: 250, height: 120 };
      }
      if (this.classList.contains('cm-color-picker-popover')) {
        return { left: 0, top: 0, right: 272, bottom: 345, width: 272, height: 345 };
      }
      return { left: 120, top: 140, right: 132, bottom: 152, width: 12, height: 12 };
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    querySelectorAll(sel) {
      const results = [];
      const matches = (el) => {
        if (sel.startsWith('.')) {
          return sel.slice(1).split('.').every((cls) => el.classList.contains(cls));
        }
        return el.tagName.toLowerCase() === sel.toLowerCase();
      };
      const walk = (node) => {
        for (const ch of node.children) {
          if (matches(ch)) results.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return results;
    }
  }

  const docListeners = new Map();
  const winListeners = new Map();
  const doc = {
    body: new MockElement('body'),
    createElement(tag) {
      return new MockElement(tag);
    },
    addEventListener(type, fn, opts) {
      const cap = opts === true || Boolean(opts && opts.capture);
      const list = docListeners.get(type) || [];
      list.push({ fn, cap });
      docListeners.set(type, list);
    },
    removeEventListener(type, fn, opts) {
      const cap = opts === true || Boolean(opts && opts.capture);
      const list = (docListeners.get(type) || []).filter((e) => !(e.fn === fn && e.cap === cap));
      docListeners.set(type, list);
    },
    dispatchEvent(evt) {
      const list = [...(docListeners.get(evt.type) || [])];
      for (const item of list) item.fn(evt);
    }
  };
  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener(type, fn) {
      const list = winListeners.get(type) || [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener(type, fn) {
      winListeners.set(type, (winListeners.get(type) || []).filter((f) => f !== fn));
    }
  };

  return { doc, win, MockElement };
}

test('1. CSS guarantees readable Color Picker inputs, slider tracks, preview transparency, and Light/Dark contrast', () => {
  // Swatch inner
  assert.match(STYLE_CSS, /\.cm-color-swatch-inner\s*\{[\s\S]*?width:\s*100%;[\s\S]*?height:\s*100%;/);

  // Popover bounds & theme vars
  assert.match(STYLE_CSS, /\.cm-color-picker-popover\s*\{[\s\S]*?background:\s*var\(--bg-sidebar\);[\s\S]*?color:\s*var\(--text-primary\);/);
  assert.match(STYLE_CSS, /\.cm-color-picker-popover\s*\{[\s\S]*?max-width:\s*calc\(100vw - 20px\);/);

  // Preview fill + checkerboard
  assert.match(STYLE_CSS, /\.cm-cp-preview\s*\{[\s\S]*?background-image:/);
  assert.match(STYLE_CSS, /\.cm-cp-preview-fill\s*\{[\s\S]*?width:\s*100%;[\s\S]*?height:\s*100%;/);

  // Sliders labels, readouts, rainbow Hue, Alpha checkerboard track, custom thumbs
  assert.match(STYLE_CSS, /\.cm-cp-slider-label\s*\{/);
  assert.match(STYLE_CSS, /\.cm-cp-slider-val\s*\{/);
  assert.match(STYLE_CSS, /\.cm-cp-range\.hue\s*\{[\s\S]*?linear-gradient\(/);
  assert.match(STYLE_CSS, /\.cm-cp-alpha-track\s*\{[\s\S]*?background-image:/);
  assert.match(STYLE_CSS, /\.cm-cp-range::-webkit-slider-thumb\s*\{/);

  // Input boxes MUST explicitly override background-color & color so Dark Mode never renders white-on-white
  assert.match(
    STYLE_CSS,
    /\.cm-cp-input-field input,\s*\.cm-cp-text-input\s*\{[\s\S]*?background-color:\s*var\(--bg-input\);[\s\S]*?color:\s*var\(--text-primary\);/
  );
  assert.match(STYLE_CSS, /\.cm-cp-text-input\.is-invalid\s*\{[\s\S]*?border-color:\s*var\(--danger\);/);

  // Light theme defines explicit readable input bg + primary text
  assert.match(STYLE_CSS, /body\[data-theme="light"\]\s*\{[\s\S]*?--bg-input:\s*#f0f0f2;[\s\S]*?--text-primary:\s*#171717;/);

  // Rebuilt CM bundle contains updated Color Picker classes
  assert.match(BUNDLE_JS, /cm-cp-preview-fill/);
  assert.match(BUNDLE_JS, /cm-cp-slider-label/);
  assert.match(BUNDLE_JS, /cm-cp-alpha-track/);
  assert.match(BUNDLE_JS, /cm-cp-close-btn/);
});

test('2. Color Picker DOM renders labeled HEX/RGB/HSL inputs, Hue/Alpha sliders, SV box, and syncs live with CodeMirror 6 doc', async () => {
  const { doc, win } = createMockDOM();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = win;

  try {
    const initialCss = ':root {\n  --primary: #3498db;\n  --badge: rgba(231, 76, 60, 0.5);\n}\n';
    const cursorPos = initialCss.indexOf('#3498db') + 2;
    let state = EditorState.create({
      doc: initialCss,
      selection: { anchor: cursorPos }
    });
    let focusCount = 0;
    const view = {
      get state() {
        return state;
      },
      focus() {
        focusCount += 1;
      },
      coordsAtPos() {
        return { left: 220, top: 160, bottom: 180 };
      },
      dispatch(tr) {
        state = state.update(tr).state;
      }
    };

    const opened = openColorPickerAtCursor(view, () => 'css', () => []);
    assert.equal(opened, true);

    const pop = doc.body.querySelector('.cm-color-picker-popover');
    assert.ok(pop, 'Popover must be appended to document.body');

    // Check Preview & Header
    const previewFill = pop.querySelector('.cm-cp-preview-fill');
    assert.ok(previewFill, 'Preview fill element must exist');
    assert.equal(previewFill.style.backgroundColor, 'rgba(52, 152, 219, 1)');

    const headerVal = pop.querySelector('.cm-cp-header-value');
    assert.equal(headerVal.textContent, '#3498db');

    // Check Sliders (Hue + Alpha) with clear labels and value readouts
    const sliderLabels = pop.querySelectorAll('.cm-cp-slider-label').map((el) => el.textContent);
    assert.deepEqual(sliderLabels, ['Hue', 'Alpha']);
    const hueSlider = pop.querySelector('.cm-cp-range.hue');
    const alphaSlider = pop.querySelector('.cm-cp-range.alpha');
    const sliderVals = pop.querySelectorAll('.cm-cp-slider-val');
    assert.ok(hueSlider && alphaSlider);
    assert.equal(hueSlider.value, '204');
    assert.equal(sliderVals[0].textContent, '204°');
    assert.equal(alphaSlider.value, '100');
    assert.equal(sliderVals[1].textContent, '100%');

    // Check all 3 labeled input fields (HEX, RGB, HSL) — NO blank boxes!
    const fieldWraps = pop.querySelectorAll('.cm-cp-input-field');
    assert.equal(fieldWraps.length, 3);
    const fieldLabels = fieldWraps.map((w) => w.querySelector('span')?.textContent);
    assert.deepEqual(fieldLabels, ['HEX', 'RGB', 'HSL']);

    const inputs = pop.querySelectorAll('.cm-cp-text-input');
    assert.equal(inputs.length, 3);
    assert.equal(inputs[0].value, '#3498db');
    assert.equal(inputs[1].value, 'rgb(52, 152, 219)');
    assert.match(inputs[2].value, /^hsl\(204,\s*70%,\s*53%\)$/);

    // Test 1: Moving Hue slider updates preview, HEX/RGB/HSL inputs, and CM6 document in real time
    hueSlider.value = '120';
    hueSlider.dispatchEvent({ type: 'input' });
    assert.equal(sliderVals[0].textContent, '120°');
    assert.notEqual(inputs[0].value, '#3498db');
    assert.match(inputs[1].value, /^rgb\(/);
    assert.match(inputs[2].value, /^hsl\(120,/);
    assert.ok(state.doc.toString().includes(inputs[0].value), 'CM6 document must update with new color');
    assert.equal(previewFill.style.backgroundColor.includes('0)'), false);

    // Test 2: Moving Alpha slider updates alpha readout, preview opacity, HEXA/RGBA/HSLA fields, and CSS doc
    alphaSlider.value = '50';
    alphaSlider.dispatchEvent({ type: 'input' });
    assert.equal(sliderVals[1].textContent, '50%');
    assert.match(inputs[0].value, /^#[0-9a-f]{8}$/i);
    assert.match(inputs[1].value, /^rgba\(/);
    assert.match(inputs[2].value, /^hsla\(/);
    assert.ok(previewFill.style.backgroundColor.endsWith('0.5)'));

    // Test 3: Typing valid color into RGB input syncs Hue/Alpha sliders, HEX/HSL inputs, preview, and CM6 doc
    inputs[1].value = 'rgb(255, 0, 0)';
    inputs[1].dispatchEvent({ type: 'input' });
    assert.equal(inputs[0].value, '#ff0000');
    assert.equal(inputs[2].value, 'hsl(0, 100%, 50%)');
    assert.equal(hueSlider.value, '0');
    assert.equal(alphaSlider.value, '100');
    assert.equal(previewFill.style.backgroundColor, 'rgba(255, 0, 0, 1)');
    assert.ok(state.doc.toString().includes('--primary: rgb(255, 0, 0);'));

    // Test 4: Invalid input marks .is-invalid without corrupting CM6 doc, and restores on change
    inputs[0].value = '#zzz';
    inputs[0].dispatchEvent({ type: 'input' });
    assert.equal(inputs[0].classList.contains('is-invalid'), true);
    assert.ok(state.doc.toString().includes('--primary: rgb(255, 0, 0);'));
    inputs[0].dispatchEvent({ type: 'change' });
    assert.equal(inputs[0].classList.contains('is-invalid'), false);
    assert.equal(inputs[0].value, '#ff0000');

    // Test 5: Clicking SV box updates saturation & lightness and syncs fields + CM6 doc in active format (RGB)
    const svBox = pop.querySelector('.cm-cp-sv-box');
    svBox.dispatchEvent({ type: 'mousedown', clientX: 225, clientY: 160 }); // S=50%, V=50%
    assert.notEqual(inputs[0].value, '#ff0000');
    assert.ok(state.doc.toString().includes(inputs[1].value));

    // Test 6: Clicking preset dot applies color and updates CM6 doc
    const presets = pop.querySelectorAll('.cm-cp-preset');
    assert.ok(presets.length >= 8);
    presets[0].dispatchEvent({ type: 'click' }); // #6366f1
    assert.equal(inputs[0].value, '#6366f1');
    assert.ok(state.doc.toString().includes('rgb(99, 102, 241)'));

    // Test 7: Clicking format switcher cycles RGB -> HSL -> HEX & updates CM6 doc
    const fmtBtn = pop.querySelector('.cm-cp-fmt-btn');
    fmtBtn.dispatchEvent({ type: 'click' });
    assert.equal(fmtBtn.textContent, 'HSL');
    assert.ok(state.doc.toString().includes(inputs[2].value));
    fmtBtn.dispatchEvent({ type: 'click' });
    assert.equal(fmtBtn.textContent, 'HEX');
    assert.ok(state.doc.toString().includes('#6366f1'));

    // Test 8: Escape closes popover and restores editor focus
    await new Promise((r) => setTimeout(r, 25));
    doc.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {}, stopPropagation() {} });
    assert.equal(doc.body.querySelector('.cm-color-picker-popover'), null);
    assert.equal(focusCount, 1);
  } finally {
    closeActiveColorPicker();
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('3. Popover clamps cleanly inside narrow mobile viewports and scans named/var/hex/rgb/hsl matches', () => {
  const { doc, win } = createMockDOM();
  win.innerWidth = 320;
  win.innerHeight = 480;
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = win;

  try {
    const css = '.btn { color: rebeccapurple; background: var(--card-bg); }';
    const vars = extractCssVariablesMap(css, [{ path: 'vars.css', content: ':root { --card-bg: #1e293b; }' }]);
    const matches = scanColorMatchesInText(css, 'css', vars);
    assert.equal(matches.length, 2);
    assert.equal(matches[0].raw, 'rebeccapurple');
    assert.equal(matches[1].raw, 'var(--card-bg)');
    assert.equal(matches[1].varRef?.color?.r, 30);

    let state = EditorState.create({ doc: css, selection: { anchor: css.indexOf('rebeccapurple') + 3 } });
    const view = {
      get state() { return state; },
      focus() {},
      coordsAtPos() { return { left: 290, top: 440, bottom: 460 }; },
      dispatch(tr) { state = state.update(tr).state; }
    };

    assert.equal(openColorPickerAtCursor(view, () => 'css', () => []), true);
    const pop = doc.body.querySelector('.cm-color-picker-popover');
    assert.ok(pop);
    const leftPx = parseInt(pop.style.left, 10);
    const topPx = parseInt(pop.style.top, 10);
    assert.ok(leftPx + 272 <= win.innerWidth - 10, `Expected left clamped inside viewport, got ${leftPx}`);
    assert.ok(topPx >= 10 && topPx + 345 <= win.innerHeight - 10, `Expected top flipped above cursor cleanly, got ${topPx}`);

    // Close button works cleanly
    pop.querySelector('.cm-cp-close-btn').dispatchEvent({ type: 'click' });
    assert.equal(doc.body.querySelector('.cm-color-picker-popover'), null);
  } finally {
    closeActiveColorPicker();
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('4. parseCssColor and formatCssColor handle edge formats cleanly', () => {
  assert.deepEqual(parseCssColor('  #abc  '), { r: 170, g: 187, b: 204, a: 1, format: 'hex' });
  assert.deepEqual(parseCssColor('rgba(0, 128, 255, 0)'), { r: 0, g: 128, b: 255, a: 0, format: 'rgba' });
  assert.equal(formatCssColor({ r: 0, g: 128, b: 255, a: 0 }, 'rgba'), 'rgba(0, 128, 255, 0)');
  assert.equal(formatCssColor({ r: 0, g: 128, b: 255, a: 0 }, 'hexa'), '#0080ff00');
  assert.equal(parseCssColor('not-a-color'), null);
});
