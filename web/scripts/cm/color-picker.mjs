import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import { RangeSetBuilder } from '@codemirror/state';

// Complete CSS Level 4 named colors table (excluding keywords like currentColor/inherit)
export const CSS_NAMED_COLORS = {
  aliceblue: '#f0f8ff', antiquewhite: '#faebd7', aqua: '#00ffff', aquamarine: '#7fffd4',
  azure: '#f0ffff', beige: '#f5f5dc', bisque: '#ffe4c4', black: '#000000',
  blanchedalmond: '#ffebcd', blue: '#0000ff', blueviolet: '#8a2be2', brown: '#a52a2a',
  burlywood: '#deb887', cadetblue: '#5f9ea0', chartreuse: '#7fff00', chocolate: '#d2691e',
  coral: '#ff7f50', cornflowerblue: '#6495ed', cornsilk: '#fff8dc', crimson: '#dc143c',
  cyan: '#00ffff', darkblue: '#00008b', darkcyan: '#008b8b', darkgoldenrod: '#b8860b',
  darkgray: '#a9a9a9', darkgreen: '#006400', darkgrey: '#a9a9a9', darkkhaki: '#bdb76b',
  darkmagenta: '#8b008b', darkolivegreen: '#556b2f', darkorange: '#ff8c00', darkorchid: '#9932cc',
  darkred: '#8b0000', darksalmon: '#e9967a', darkseagreen: '#8fbc8f', darkslateblue: '#483d8b',
  darkslategray: '#2f4f4f', darkslategrey: '#2f4f4f', darkturquoise: '#00ced1', darkviolet: '#9400d3',
  deeppink: '#ff1493', deepskyblue: '#00bfff', dimgray: '#696969', dimgrey: '#696969',
  dodgerblue: '#1e90ff', firebrick: '#b22222', floralwhite: '#fffaf0', forestgreen: '#228b22',
  fuchsia: '#ff00ff', gainsboro: '#dcdcdc', ghostwhite: '#f8f8ff', gold: '#ffd700',
  goldenrod: '#daa520', gray: '#808080', green: '#008000', greenyellow: '#adff2f',
  grey: '#808080', honeydew: '#f0fff0', hotpink: '#ff69b4', indianred: '#cd5c5c',
  indigo: '#4b0082', ivory: '#fffff0', khaki: '#f0e68c', lavender: '#e6e6fa',
  lavenderblush: '#fff0f5', lawngreen: '#7cfc00', lemonchiffon: '#fffacd', lightblue: '#add8e6',
  lightcoral: '#f08080', lightcyan: '#e0ffff', lightgoldenrodyellow: '#fafad2', lightgray: '#d3d3d3',
  lightgreen: '#90ee90', lightgrey: '#d3d3d3', lightpink: '#ffb6c1', lightsalmon: '#ffa07a',
  lightseagreen: '#20b2aa', lightskyblue: '#87cefa', lightslategray: '#778899', lightslategrey: '#778899',
  lightsteelblue: '#b0c4de', lightyellow: '#ffffe0', lime: '#00ff00', limegreen: '#32cd32',
  linen: '#faf0e6', magenta: '#ff00ff', maroon: '#800000', mediumaquamarine: '#66cdaa',
  mediumblue: '#0000cd', mediumorchid: '#ba55d3', mediumpurple: '#9370db', mediumseagreen: '#3cb371',
  mediumslateblue: '#7b68ee', mediumspringgreen: '#00fa9a', mediumturquoise: '#48d1cc', mediumvioletred: '#c71585',
  midnightblue: '#191970', mintcream: '#f5fffa', mistyrose: '#ffe4e1', moccasin: '#ffe4b5',
  navajowhite: '#ffdead', navy: '#000080', oldlace: '#fdf5e6', olive: '#808000',
  olivedrab: '#6b8e23', orange: '#ffa500', orangered: '#ff4500', orchid: '#da70d6',
  palegoldenrod: '#eee8aa', palegreen: '#98fb98', paleturquoise: '#afeeee', palevioletred: '#db7093',
  papayawhip: '#ffefd5', peachpuff: '#ffdab9', peru: '#cd853f', pink: '#ffc0cb',
  plum: '#dda0dd', powderblue: '#b0e0e6', purple: '#800080', rebeccapurple: '#663399',
  red: '#ff0000', rosybrown: '#bc8f8f', royalblue: '#4169e1', saddlebrown: '#8b4513',
  salmon: '#fa8072', sandybrown: '#f4a460', seagreen: '#2e8b57', seashell: '#fff5ee',
  sienna: '#a0522d', silver: '#c0c0c0', skyblue: '#87ceeb', slateblue: '#6a5acd',
  slategray: '#708090', slategrey: '#708090', snow: '#fffafa', springgreen: '#00ff7f',
  steelblue: '#4682b4', tan: '#d2b48c', teal: '#008080', thistle: '#d8bfd8',
  tomato: '#ff6347', turquoise: '#40e0d0', violet: '#ee82ee', wheat: '#f5deb3',
  white: '#ffffff', whitesmoke: '#f5f5f5', yellow: '#ffff00', yellowgreen: '#9acd32'
};

function clamp(num, min, max) {
  return Math.min(max, Math.max(min, num));
}

export function hslToRgb(h, s, l) {
  const hh = ((h % 360) + 360) % 360;
  const ss = clamp(s, 0, 100) / 100;
  const ll = clamp(l, 0, 100) / 100;
  const k = (n) => (n + hh / 30) % 12;
  const a = ss * Math.min(ll, 1 - ll);
  const f = (n) => ll - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return {
    r: Math.round(f(0) * 255),
    g: Math.round(f(8) * 255),
    b: Math.round(f(4) * 255)
  };
}

export function rgbToHsl(r, g, b) {
  const rr = clamp(r, 0, 255) / 255;
  const gg = clamp(g, 0, 255) / 255;
  const bb = clamp(b, 0, 255) / 255;
  const max = Math.max(rr, gg, bb);
  const min = Math.min(rr, gg, bb);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rr: h = (gg - bb) / d + (gg < bb ? 6 : 0); break;
      case gg: h = (bb - rr) / d + 2; break;
      case bb: h = (rr - gg) / d + 4; break;
    }
    h *= 60;
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

export function rgbToHsv(r, g, b) {
  const rr = clamp(r, 0, 255) / 255;
  const gg = clamp(g, 0, 255) / 255;
  const bb = clamp(b, 0, 255) / 255;
  const max = Math.max(rr, gg, bb);
  const min = Math.min(rr, gg, bb);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rr) h = ((gg - bb) / d + (gg < bb ? 6 : 0)) * 60;
    else if (max === gg) h = ((bb - rr) / d + 2) * 60;
    else h = ((rr - gg) / d + 4) * 60;
  }
  const s = max === 0 ? 0 : (d / max) * 100;
  const v = max * 100;
  return { h, s, v };
}

export function hsvToRgb(h, s, v) {
  const hh = ((h % 360) + 360) % 360;
  const ss = clamp(s, 0, 100) / 100;
  const vv = clamp(v, 0, 100) / 100;
  const c = vv * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = vv - c;
  let r1 = 0, g1 = 0, b1 = 0;
  if (hh < 60) { r1 = c; g1 = x; }
  else if (hh < 120) { r1 = x; g1 = c; }
  else if (hh < 180) { g1 = c; b1 = x; }
  else if (hh < 240) { g1 = x; b1 = c; }
  else if (hh < 300) { r1 = x; b1 = c; }
  else { r1 = c; b1 = x; }
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255)
  };
}

export function parseCssColor(raw) {
  const str = String(raw || '').trim();
  if (!str) return null;

  // HEX (#rgb, #rgba, #rrggbb, #rrggbbaa)
  const hexM = str.match(/^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
  if (hexM) {
    const hex = hexM[1];
    let r = 0, g = 0, b = 0, a = 1;
    if (hex.length === 3 || hex.length === 4) {
      r = parseInt(hex[0] + hex[0], 16);
      g = parseInt(hex[1] + hex[1], 16);
      b = parseInt(hex[2] + hex[2], 16);
      if (hex.length === 4) a = Number((parseInt(hex[3] + hex[3], 16) / 255).toFixed(2));
    } else {
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
      if (hex.length === 8) a = Number((parseInt(hex.slice(6, 8), 16) / 255).toFixed(2));
    }
    return { r, g, b, a, format: hex.length === 4 || hex.length === 8 ? 'hexa' : 'hex' };
  }

  // RGB / RGBA (comma or CSS4 space/slash syntax)
  const rgbM = str.match(/^rgba?\(\s*([^)]+)\s*\)$/i);
  if (rgbM) {
    const inner = rgbM[1].replace(/\//g, ',').replace(/\s+/g, ',').replace(/,+/g, ',');
    const parts = inner.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 3 && parts.length <= 4) {
      const parseChan = (v) => {
        if (v.endsWith('%')) return clamp(Math.round((parseFloat(v) / 100) * 255), 0, 255);
        return clamp(Math.round(parseFloat(v)), 0, 255);
      };
      const r = parseChan(parts[0]);
      const g = parseChan(parts[1]);
      const b = parseChan(parts[2]);
      if ([r, g, b].some(Number.isNaN)) return null;
      let a = 1;
      if (parts[3] !== undefined) {
        a = parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
        if (Number.isNaN(a)) return null;
        a = clamp(Number(a.toFixed(2)), 0, 1);
      }
      return { r, g, b, a, format: str.toLowerCase().startsWith('rgba') || a < 1 ? 'rgba' : 'rgb' };
    }
  }

  // HSL / HSLA
  const hslM = str.match(/^hsla?\(\s*([^)]+)\s*\)$/i);
  if (hslM) {
    const inner = hslM[1].replace(/\//g, ',').replace(/\s+/g, ',').replace(/,+/g, ',');
    const parts = inner.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 3 && parts.length <= 4) {
      const h = parseFloat(parts[0]);
      const s = parseFloat(parts[1]);
      const l = parseFloat(parts[2]);
      if ([h, s, l].some(Number.isNaN)) return null;
      let a = 1;
      if (parts[3] !== undefined) {
        a = parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
        if (Number.isNaN(a)) return null;
        a = clamp(Number(a.toFixed(2)), 0, 1);
      }
      const { r, g, b } = hslToRgb(h, s, l);
      return { r, g, b, a, format: str.toLowerCase().startsWith('hsla') || a < 1 ? 'hsla' : 'hsl' };
    }
  }

  // Named CSS colors
  const lower = str.toLowerCase();
  if (CSS_NAMED_COLORS[lower]) {
    const parsed = parseCssColor(CSS_NAMED_COLORS[lower]);
    if (parsed) return { ...parsed, format: 'named' };
  }

  return null;
}

export function formatCssColor({ r, g, b, a = 1 }, targetFormat = 'hex') {
  const rr = clamp(Math.round(r), 0, 255);
  const gg = clamp(Math.round(g), 0, 255);
  const bb = clamp(Math.round(b), 0, 255);
  const aa = clamp(Number(a.toFixed(2)), 0, 1);
  const hexByte = (n) => n.toString(16).padStart(2, '0');

  if (targetFormat === 'rgb' || (targetFormat === 'rgba' && aa >= 1)) {
    return aa < 1 ? `rgba(${rr}, ${gg}, ${bb}, ${aa})` : `rgb(${rr}, ${gg}, ${bb})`;
  }
  if (targetFormat === 'rgba') {
    return `rgba(${rr}, ${gg}, ${bb}, ${aa})`;
  }
  if (targetFormat === 'hsl' || targetFormat === 'hsla') {
    const { h, s, l } = rgbToHsl(rr, gg, bb);
    return aa < 1 || targetFormat === 'hsla'
      ? `hsla(${h}, ${s}%, ${l}%, ${aa})`
      : `hsl(${h}, ${s}%, ${l}%)`;
  }
  if (aa < 1 || targetFormat === 'hexa') {
    return `#${hexByte(rr)}${hexByte(gg)}${hexByte(bb)}${hexByte(Math.round(aa * 255))}`;
  }
  return `#${hexByte(rr)}${hexByte(gg)}${hexByte(bb)}`;
}

export function extractCssVariablesMap(docText, projectFiles = []) {
  const vars = new Map();
  const collectFrom = (text, filePath) => {
    const src = String(text || '');
    const re = /(--[A-Za-z0-9_-]+)\s*:\s*([^;\n}]+)/g;
    let m;
    let line = 1;
    let lastPos = 0;
    while ((m = re.exec(src)) !== null) {
      for (let i = lastPos; i < m.index; i++) {
        if (src.charCodeAt(i) === 10) line++;
      }
      lastPos = m.index;
      const name = m[1];
      const rawVal = m[2].trim();
      const parsed = parseCssColor(rawVal);
      if (parsed && !vars.has(name)) {
        vars.set(name, {
          name,
          rawVal,
          color: parsed,
          filePath,
          line,
          from: m.index + m[0].indexOf(rawVal),
          to: m.index + m[0].indexOf(rawVal) + rawVal.length
        });
      }
    }
  };
  collectFrom(docText, '');
  if (Array.isArray(projectFiles)) {
    for (const f of projectFiles) {
      if (f && /\.(css|scss|sass|html?)$/i.test(f.path || '')) {
        collectFrom(f.content || '', f.path);
      }
    }
  }
  return vars;
}

const NAMED_COLOR_SET = new Set(Object.keys(CSS_NAMED_COLORS));
const COLOR_LANGS = new Set(['css', 'scss', 'sass', 'html', 'htm', 'vue', 'svelte', 'jsx', 'tsx', 'javascript', 'typescript']);
const CSS_ONLY_NAMED_LANGS = new Set(['css', 'scss', 'sass']);

export function scanColorMatchesInText(text, lang, varMap = null) {
  const results = [];
  if (!COLOR_LANGS.has(lang)) return results;

  // Match hex, rgb/rgba, hsl/hsla, and var(--name)
  const tokenRe = /(#[0-9a-fA-F]{3,8}\b|rgba?\([^)\n]{3,45}\)|hsla?\([^)\n]{3,45}\)|var\(\s*(--[A-Za-z0-9_-]+)\s*(?:,[^)\n]*)?\))/g;
  let m;
  while ((m = tokenRe.exec(text)) !== null) {
    // Avoid matching hex URL fragments in HTML/JS unless preceded by : , space = ' " (
    const prev = m.index > 0 ? text[m.index - 1] : '';
    if (m[0].startsWith('#') && /[A-Za-z0-9_/?&.]/.test(prev)) continue;
    if (m[2]) {
      const def = varMap?.get(m[2]);
      if (def) {
        results.push({
          from: m.index,
          to: m.index + m[0].length,
          raw: m[0],
          color: def.color,
          varRef: def
        });
      }
      continue;
    }
    const parsed = parseCssColor(m[0]);
    if (parsed) {
      results.push({ from: m.index, to: m.index + m[0].length, raw: m[0], color: parsed, varRef: null });
    }
  }

  // Named colors in CSS / SCSS declarations (e.g. "color: red;")
  if (CSS_ONLY_NAMED_LANGS.has(lang)) {
    const namedDeclRe = /:\s*([^;\n{}]+?)(?=[;!\n}])/g;
    let dm;
    while ((dm = namedDeclRe.exec(text)) !== null) {
      const rhs = dm[1];
      const rhsStart = dm.index + dm[0].indexOf(rhs);
      const wordRe = /\b([a-zA-Z]{3,20})\b/g;
      let wm;
      while ((wm = wordRe.exec(rhs)) !== null) {
        const lower = wm[1].toLowerCase();
        if (!NAMED_COLOR_SET.has(lower)) continue;
        // Skip identifiers inside quotes or custom property names (--red) or URLs
        const absFrom = rhsStart + wm.index;
        const chBefore = absFrom > 0 ? text[absFrom - 1] : '';
        if (chBefore === '-' || chBefore === '#' || chBefore === '.') continue;
        const parsed = parseCssColor(lower);
        if (parsed) {
          results.push({
            from: absFrom,
            to: absFrom + wm[1].length,
            raw: wm[1],
            color: parsed,
            varRef: null
          });
        }
      }
    }
  }

  results.sort((a, b) => a.from - b.from);
  return results;
}

class ColorSwatchWidget extends WidgetType {
  constructor(cssColor, from, to, raw, varRef) {
    super();
    this.cssColor = cssColor;
    this.from = from;
    this.to = to;
    this.raw = raw;
    this.varRef = varRef;
  }
  eq(other) {
    return (
      other.cssColor === this.cssColor &&
      other.from === this.from &&
      other.to === this.to &&
      other.raw === this.raw
    );
  }
  toDOM(view) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cm-color-swatch';
    btn.title = this.varRef
      ? `${this.varRef.name} = ${this.varRef.rawVal} (klik untuk buka picker / edit)`
      : `${this.raw} (klik untuk Color Picker)`;
    btn.setAttribute('aria-label', `Warna ${this.raw}`);
    const inner = document.createElement('span');
    inner.className = 'cm-color-swatch-inner';
    inner.style.backgroundColor = this.cssColor;
    btn.appendChild(inner);
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openPickerForMatch(view, btn, {
        from: this.from,
        to: this.to,
        raw: this.raw,
        varRef: this.varRef
      });
    });
    return btn;
  }
  ignoreEvent() {
    return true;
  }
}

let activePickerCleanup = null;

export function closeActiveColorPicker() {
  if (typeof activePickerCleanup === 'function') {
    activePickerCleanup();
    activePickerCleanup = null;
  }
}

function openPickerForMatch(view, anchorEl, match) {
  closeActiveColorPicker();
  if (!view || !match) return;

  const docText = view.state.doc.toString();
  let currentFrom = clamp(Number(match.from) || 0, 0, docText.length);
  let currentTo = clamp(Number(match.to) || currentFrom, currentFrom, docText.length);
  let currentRaw = docText.slice(currentFrom, currentTo) || match.raw;

  let initialParsed = parseCssColor(currentRaw);
  let targetMode = 'inline';
  if (!initialParsed && match.varRef) {
    initialParsed = match.varRef.color;
    targetMode = 'var';
  }
  if (!initialParsed) return;

  let rgba = { r: initialParsed.r, g: initialParsed.g, b: initialParsed.b, a: initialParsed.a };
  let hsv = rgbToHsv(rgba.r, rgba.g, rgba.b);
  let outputFormat =
    initialParsed.format === 'named' ? 'hex'
    : initialParsed.format === 'hexa' ? 'hex'
    : initialParsed.format === 'rgba' ? 'rgb'
    : initialParsed.format === 'hsla' ? 'hsl'
    : initialParsed.format;

  const pop = document.createElement('div');
  pop.className = 'cm-color-picker-popover';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'CSS Color Picker');

  // Header
  const header = document.createElement('div');
  header.className = 'cm-cp-header';

  const previewBadge = document.createElement('div');
  previewBadge.className = 'cm-cp-preview';
  const previewFill = document.createElement('div');
  previewFill.className = 'cm-cp-preview-fill';
  previewBadge.appendChild(previewFill);

  const headerValue = document.createElement('span');
  headerValue.className = 'cm-cp-header-value';
  headerValue.title = targetMode === 'var' && match.varRef
    ? `Mengubah ${match.varRef.name} (${match.varRef.rawVal})`
    : 'Warna aktif';

  const formatBtn = document.createElement('button');
  formatBtn.type = 'button';
  formatBtn.className = 'cm-cp-fmt-btn';
  formatBtn.title = 'Ganti format output (HEX / RGB / HSL)';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'cm-cp-close-btn';
  closeBtn.innerHTML = '&times;';
  closeBtn.title = 'Tutup (Esc)';
  closeBtn.setAttribute('aria-label', 'Tutup Color Picker');

  header.append(previewBadge, headerValue, formatBtn, closeBtn);

  // 2D Saturation / Value Box
  const svBox = document.createElement('div');
  svBox.className = 'cm-cp-sv-box';
  const svWhite = document.createElement('div');
  svWhite.className = 'cm-cp-sv-white';
  const svBlack = document.createElement('div');
  svBlack.className = 'cm-cp-sv-black';
  const svThumb = document.createElement('div');
  svThumb.className = 'cm-cp-sv-thumb';
  svBox.append(svWhite, svBlack, svThumb);

  // Sliders (Hue + Alpha with clear labels & numeric readouts)
  const slidersWrap = document.createElement('div');
  slidersWrap.className = 'cm-cp-sliders';

  const hueRow = document.createElement('label');
  hueRow.className = 'cm-cp-slider-row';
  const hueLbl = document.createElement('span');
  hueLbl.className = 'cm-cp-slider-label';
  hueLbl.textContent = 'Hue';
  const hueInput = document.createElement('input');
  hueInput.type = 'range';
  hueInput.min = '0';
  hueInput.max = '360';
  hueInput.step = '1';
  hueInput.className = 'cm-cp-range hue';
  hueInput.setAttribute('aria-label', 'Hue (0-360 derajat)');
  const hueReadout = document.createElement('span');
  hueReadout.className = 'cm-cp-slider-val';
  hueRow.append(hueLbl, hueInput, hueReadout);

  const alphaRow = document.createElement('label');
  alphaRow.className = 'cm-cp-slider-row';
  const alphaLbl = document.createElement('span');
  alphaLbl.className = 'cm-cp-slider-label';
  alphaLbl.textContent = 'Alpha';
  const alphaTrackWrap = document.createElement('div');
  alphaTrackWrap.className = 'cm-cp-alpha-track';
  const alphaInput = document.createElement('input');
  alphaInput.type = 'range';
  alphaInput.min = '0';
  alphaInput.max = '100';
  alphaInput.step = '1';
  alphaInput.className = 'cm-cp-range alpha';
  alphaInput.setAttribute('aria-label', 'Alpha / Opacity (0-100%)');
  alphaTrackWrap.appendChild(alphaInput);
  const alphaReadout = document.createElement('span');
  alphaReadout.className = 'cm-cp-slider-val';
  alphaRow.append(alphaLbl, alphaTrackWrap, alphaReadout);

  slidersWrap.append(hueRow, alphaRow);

  // Labeled Inputs (HEX / RGB / HSL)
  const fieldsGrid = document.createElement('div');
  fieldsGrid.className = 'cm-cp-inputs';

  const makeField = (labelText, ariaLabel, placeholderText, fullWidth = false) => {
    const field = document.createElement('label');
    field.className = `cm-cp-input-field${fullWidth ? ' full' : ''}`;
    const lbl = document.createElement('span');
    lbl.textContent = labelText;
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'cm-cp-text-input';
    inp.spellcheck = false;
    inp.autocomplete = 'off';
    inp.placeholder = placeholderText;
    inp.setAttribute('aria-label', ariaLabel);
    field.append(lbl, inp);
    return { field, inp };
  };

  const { field: hexField, inp: hexInput } = makeField('HEX', 'Kode warna HEX', '#3498db', true);
  const { field: rgbField, inp: rgbReadout } = makeField('RGB', 'Kode warna RGB atau RGBA', 'rgb(52, 152, 219)', true);
  const { field: hslField, inp: hslReadout } = makeField('HSL', 'Kode warna HSL atau HSLA', 'hsl(204, 70%, 53%)', true);
  fieldsGrid.append(hexField, rgbField, hslField);

  // Presets & Copy Action Row
  const presetsRow = document.createElement('div');
  presetsRow.className = 'cm-cp-presets';
  const PRESET_COLORS = ['#6366f1', '#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#ec4899', '#14b8a6', '#ffffff', '#0f172a'];
  PRESET_COLORS.forEach((pHex) => {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'cm-cp-preset';
    dot.style.backgroundColor = pHex;
    dot.title = pHex;
    dot.setAttribute('aria-label', `Pilih preset ${pHex}`);
    dot.addEventListener('click', () => {
      const p = parseCssColor(pHex);
      if (!p) return;
      rgba = { r: p.r, g: p.g, b: p.b, a: rgba.a };
      hsv = rgbToHsv(rgba.r, rgba.g, rgba.b);
      syncUIAndApply(true);
    });
    presetsRow.appendChild(dot);
  });

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'cm-cp-copy-btn';
  copyBtn.textContent = 'Salin';
  copyBtn.title = 'Salin kode warna aktif';
  copyBtn.addEventListener('click', async () => {
    const val = formatCssColor(rgba, outputFormat);
    try {
      await navigator.clipboard?.writeText?.(val);
      copyBtn.textContent = 'Tersalin';
      setTimeout(() => { copyBtn.textContent = 'Salin'; }, 1200);
    } catch {}
  });
  presetsRow.appendChild(copyBtn);

  pop.append(header, svBox, slidersWrap, fieldsGrid, presetsRow);
  document.body.appendChild(pop);

  // Position popover proportionally inside viewport without hiding anchor line
  const positionPopover = () => {
    const anchorRect = anchorEl && anchorEl.isConnected
      ? anchorEl.getBoundingClientRect()
      : view.coordsAtPos(currentFrom);
    const popRect = pop.getBoundingClientRect();
    const popW = popRect.width || 272;
    const popH = popRect.height || 360;
    const margin = 10;
    const baseLeft = anchorRect ? anchorRect.left : 80;
    const baseBottom = anchorRect ? (anchorRect.bottom ?? anchorRect.top + 18) : 80;
    const baseTop = anchorRect ? (anchorRect.top ?? baseBottom - 18) : 80;

    const left = clamp(baseLeft, margin, Math.max(margin, window.innerWidth - popW - margin));
    let top = baseBottom + 8;
    if (top + popH > window.innerHeight - margin) {
      const aboveTop = baseTop - popH - 8;
      if (aboveTop >= margin) {
        top = aboveTop;
      } else {
        top = clamp(window.innerHeight - popH - margin, margin, Math.max(margin, window.innerHeight - margin));
      }
    }
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  };
  positionPopover();

  const applyDocChange = (nextStr) => {
    if (nextStr === currentRaw) return;
    const liveDoc = view.state.doc;
    if (currentFrom < 0 || currentTo > liveDoc.length || currentFrom > currentTo) return;
    if (liveDoc.sliceString(currentFrom, currentTo) !== currentRaw) return;
    view.dispatch({
      changes: { from: currentFrom, to: currentTo, insert: nextStr },
      userEvent: 'input.colorpicker'
    });
    currentTo = currentFrom + nextStr.length;
    currentRaw = nextStr;
    targetMode = 'inline';
  };

  const syncUIAndApply = (commit = false, skipField = '') => {
    const pureHue = hsvToRgb(hsv.h, 100, 100);
    svBox.style.backgroundColor = `rgb(${pureHue.r}, ${pureHue.g}, ${pureHue.b})`;
    svThumb.style.left = `${clamp(hsv.s, 0, 100)}%`;
    svThumb.style.top = `${clamp(100 - hsv.v, 0, 100)}%`;

    hueInput.value = String(Math.round(hsv.h));
    hueReadout.textContent = `${Math.round(hsv.h)}°`;

    const alphaPct = Math.round(rgba.a * 100);
    alphaInput.value = String(alphaPct);
    alphaReadout.textContent = `${alphaPct}%`;
    alphaInput.style.background = `linear-gradient(to right, rgba(${rgba.r}, ${rgba.g}, ${rgba.b}, 0), rgb(${rgba.r}, ${rgba.g}, ${rgba.b}))`;

    previewFill.style.backgroundColor = `rgba(${rgba.r}, ${rgba.g}, ${rgba.b}, ${rgba.a})`;

    const activeOutputStr = formatCssColor(rgba, outputFormat);
    headerValue.textContent = targetMode === 'var' && match.varRef
      ? `${match.varRef.name}: ${activeOutputStr}`
      : activeOutputStr;
    formatBtn.textContent = rgba.a < 1
      ? (outputFormat === 'hex' ? 'HEXA' : outputFormat === 'rgb' ? 'RGBA' : 'HSLA')
      : outputFormat.toUpperCase();

    if (skipField !== 'hex') {
      hexInput.value = formatCssColor(rgba, rgba.a < 1 ? 'hexa' : 'hex');
      hexInput.classList.remove('is-invalid');
    }
    if (skipField !== 'rgb') {
      rgbReadout.value = formatCssColor(rgba, rgba.a < 1 ? 'rgba' : 'rgb');
      rgbReadout.classList.remove('is-invalid');
    }
    if (skipField !== 'hsl') {
      hslReadout.value = formatCssColor(rgba, rgba.a < 1 ? 'hsla' : 'hsl');
      hslReadout.classList.remove('is-invalid');
    }

    if (commit) {
      applyDocChange(activeOutputStr);
    }
  };

  syncUIAndApply(false);

  // Interactive SV drag (mouse + touch)
  const handleSvPointer = (ev) => {
    const boxRect = svBox.getBoundingClientRect();
    if (!boxRect.width || !boxRect.height) return;
    const pt = ev.touches && ev.touches[0] ? ev.touches[0] : ev;
    const s = clamp(((pt.clientX - boxRect.left) / boxRect.width) * 100, 0, 100);
    const v = clamp(100 - ((pt.clientY - boxRect.top) / boxRect.height) * 100, 0, 100);
    hsv.s = s;
    hsv.v = v;
    const nextRgb = hsvToRgb(hsv.h, hsv.s, hsv.v);
    rgba = { ...nextRgb, a: rgba.a };
    syncUIAndApply(true);
  };

  svBox.addEventListener('mousedown', (e) => {
    e.preventDefault();
    handleSvPointer(e);
    const onMove = (me) => handleSvPointer(me);
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });

  svBox.addEventListener('touchstart', (e) => {
    e.preventDefault();
    handleSvPointer(e);
    const onTouchMove = (te) => handleSvPointer(te);
    const onTouchEnd = () => {
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
    };
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd);
  }, { passive: false });

  hueInput.addEventListener('input', () => {
    hsv.h = clamp(Number(hueInput.value) || 0, 0, 360);
    const nextRgb = hsvToRgb(hsv.h, hsv.s, hsv.v);
    rgba = { ...nextRgb, a: rgba.a };
    syncUIAndApply(true);
  });

  alphaInput.addEventListener('input', () => {
    rgba.a = Number((clamp(Number(alphaInput.value) || 0, 0, 100) / 100).toFixed(2));
    syncUIAndApply(true);
  });

  formatBtn.addEventListener('click', () => {
    const cycle = ['hex', 'rgb', 'hsl'];
    const baseFmt = outputFormat === 'rgba' ? 'rgb' : (outputFormat === 'hsla' ? 'hsl' : (outputFormat === 'hexa' ? 'hex' : outputFormat));
    const idx = cycle.indexOf(baseFmt);
    outputFormat = cycle[(idx + 1) % cycle.length];
    syncUIAndApply(true);
  });

  const bindTextField = (inputEl, keyName, fmtName) => {
    const tryApply = (normalizeActiveField) => {
      const parsed = parseCssColor(inputEl.value);
      if (!parsed) {
        inputEl.classList.add('is-invalid');
        return false;
      }
      inputEl.classList.remove('is-invalid');
      rgba = { r: parsed.r, g: parsed.g, b: parsed.b, a: parsed.a };
      hsv = rgbToHsv(rgba.r, rgba.g, rgba.b);
      outputFormat = fmtName;
      syncUIAndApply(true, normalizeActiveField ? '' : keyName);
      return true;
    };

    inputEl.addEventListener('input', () => {
      tryApply(false);
    });
    inputEl.addEventListener('change', () => {
      if (!tryApply(true)) {
        syncUIAndApply(false);
      }
    });
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (tryApply(true)) {
          closeActiveColorPicker();
          view.focus();
        }
      }
    });
  };
  bindTextField(hexInput, 'hex', 'hex');
  bindTextField(rgbReadout, 'rgb', 'rgb');
  bindTextField(hslReadout, 'hsl', 'hsl');

  const onOutsideDown = (e) => {
    if (!pop.contains(e.target) && e.target !== anchorEl) {
      closeActiveColorPicker();
    }
  };
  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeActiveColorPicker();
      view.focus();
    }
  };
  const onWindowResize = () => positionPopover();

  closeBtn.addEventListener('click', () => {
    closeActiveColorPicker();
    view.focus();
  });

  const bindTimer = setTimeout(() => {
    document.addEventListener('mousedown', onOutsideDown);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onWindowResize, { passive: true });
  }, 10);

  activePickerCleanup = () => {
    clearTimeout(bindTimer);
    document.removeEventListener('mousedown', onOutsideDown);
    document.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('resize', onWindowResize);
    pop.remove();
  };
}

export function openColorPickerAtCursor(view, getLang, getProjectFiles) {
  if (!view) return false;
  const pos = view.state.selection.main.head;
  const docText = view.state.doc.toString();
  const lang = getLang();
  const vars = extractCssVariablesMap(docText, getProjectFiles ? getProjectFiles() : []);
  const matches = scanColorMatchesInText(docText, lang, vars);
  const hit = matches.find((m) => pos >= m.from && pos <= m.to);
  if (!hit) return false;
  openPickerForMatch(view, null, hit);
  return true;
}

function buildDecorationsForView(view, getLang, getProjectFiles) {
  const lang = getLang();
  if (!COLOR_LANGS.has(lang)) return Decoration.none;
  const doc = view.state.doc;
  const docText = doc.toString();
  const varMap = extractCssVariablesMap(docText, getProjectFiles ? getProjectFiles() : []);

  const ranges = [];
  for (const { from, to } of view.visibleRanges) {
    const slice = doc.sliceString(from, to);
    const hits = scanColorMatchesInText(slice, lang, varMap);
    for (const h of hits) {
      const absFrom = from + h.from;
      const absTo = from + h.to;
      const cssStr = `rgba(${h.color.r}, ${h.color.g}, ${h.color.b}, ${h.color.a})`;
      ranges.push({
        from: absFrom,
        widget: Decoration.widget({
          widget: new ColorSwatchWidget(cssStr, absFrom, absTo, h.raw, h.varRef),
          side: -1
        })
      });
    }
  }
  ranges.sort((a, b) => a.from - b.from);
  const builder = new RangeSetBuilder();
  for (const r of ranges) {
    builder.add(r.from, r.from, r.widget);
  }
  return builder.finish();
}

export function colorDecoratorsExtension(getLang, getProjectFiles) {
  return ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = buildDecorationsForView(view, getLang, getProjectFiles);
      }
      update(update) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = buildDecorationsForView(update.view, getLang, getProjectFiles);
        }
      }
      destroy() {
        closeActiveColorPicker();
      }
    },
    {
      decorations: (v) => v.decorations
    }
  );
}
