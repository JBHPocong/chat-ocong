import { snippet } from '@codemirror/autocomplete';

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

const DEFAULT_ATTRS = {
  a: 'href="${1:#}"',
  img: 'src="${1}" alt="${2}"',
  link: 'rel="stylesheet" href="${1:style.css}"',
  script: 'src="${1:app.js}"',
  input: 'type="${1:text}"',
  form: 'action="${1}" method="${2:post}"',
  button: 'type="${1:button}"',
  meta: 'name="${1}" content="${2}"',
  label: 'for="${1}"'
};

const CSS_ABBR = {
  df: 'display: flex;',
  dg: 'display: grid;',
  db: 'display: block;',
  dib: 'display: inline-block;',
  di: 'display: inline;',
  dn: 'display: none;',
  fdc: 'flex-direction: column;',
  fdr: 'flex-direction: row;',
  fww: 'flex-wrap: wrap;',
  jcc: 'justify-content: center;',
  jcsb: 'justify-content: space-between;',
  jcsa: 'justify-content: space-around;',
  jcfs: 'justify-content: flex-start;',
  jcfe: 'justify-content: flex-end;',
  aic: 'align-items: center;',
  aifs: 'align-items: flex-start;',
  aife: 'align-items: flex-end;',
  posr: 'position: relative;',
  posa: 'position: absolute;',
  posf: 'position: fixed;',
  poss: 'position: sticky;',
  tac: 'text-align: center;',
  tal: 'text-align: left;',
  tar: 'text-align: right;',
  tdn: 'text-decoration: none;',
  ttu: 'text-transform: uppercase;',
  ovh: 'overflow: hidden;',
  ova: 'overflow: auto;',
  curp: 'cursor: pointer;',
  bgc: 'background-color: ${1:#ffffff};',
  bg: 'background: ${1};',
  c: 'color: ${1:#111827};',
  bd: 'border: ${1:1px solid #e5e7eb};',
  bdrs: 'border-radius: ${1:8px};',
  bxsh: 'box-shadow: ${1:0 4px 12px rgba(0, 0, 0, 0.1)};',
  tr: 'transition: ${1:all 150ms ease};',
  gtc: 'grid-template-columns: ${1:repeat(auto-fit, minmax(220px, 1fr))};',
  whs: 'white-space: nowrap;',
  usn: 'user-select: none;'
};

const CSS_NUM_PROPS = {
  m: 'margin', mt: 'margin-top', mr: 'margin-right', mb: 'margin-bottom', ml: 'margin-left',
  p: 'padding', pt: 'padding-top', pr: 'padding-right', pb: 'padding-bottom', pl: 'padding-left',
  w: 'width', h: 'height', mw: 'max-width', mh: 'max-height', miw: 'min-width', mih: 'min-height',
  fz: 'font-size', fw: 'font-weight', lh: 'line-height', br: 'border-radius',
  g: 'gap', gap: 'gap', z: 'z-index', op: 'opacity', t: 'top', r: 'right', b: 'bottom', l: 'left'
};

export function expandCssEmmet(raw) {
  const token = String(raw || '').trim();
  if (!token) return null;
  if (CSS_ABBR[token]) return CSS_ABBR[token];

  const numMatch = token.match(/^([a-z]{1,3})(-?\d+(?:\.\d+)?)(p|rem|em|vh|vw|%)?$/i);
  if (numMatch) {
    const prop = CSS_NUM_PROPS[numMatch[1].toLowerCase()];
    if (!prop) return null;
    const num = numMatch[2];
    let unit = numMatch[3] || '';
    if (unit === 'p') unit = '%';
    if (!unit && num !== '0' && !['fw', 'lh', 'z', 'op'].includes(numMatch[1].toLowerCase())) {
      unit = 'px';
    }
    return `${prop}: ${num}${unit};`;
  }
  return null;
}

function tokenizeEmmet(input) {
  const tokens = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (ch === '>' || ch === '+' || ch === '^' || ch === '(' || ch === ')') {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    let buf = '';
    let bracketDepth = 0;
    let braceDepth = 0;
    while (i < input.length) {
      const c = input[i];
      if (c === '[') bracketDepth++;
      else if (c === ']') bracketDepth = Math.max(0, bracketDepth - 1);
      else if (c === '{') braceDepth++;
      else if (c === '}') braceDepth = Math.max(0, braceDepth - 1);
      else if (bracketDepth === 0 && braceDepth === 0 && (c === '>' || c === '+' || c === '^' || c === '(' || c === ')')) {
        break;
      }
      buf += c;
      i++;
    }
    if (buf) tokens.push({ type: 'node', value: buf });
  }
  return tokens;
}

function parseSingleNode(raw, isJsx = false) {
  let str = raw;
  let text = '';
  const textMatch = str.match(/\{([^}]*)\}/);
  if (textMatch) {
    text = textMatch[1];
    str = str.replace(textMatch[0], '');
  }

  const extraAttrs = [];
  str = str.replace(/\[([^\]]+)\]/g, (_, inner) => {
    inner.trim().split(/\s+/).forEach((part) => {
      if (!part) return;
      if (part.includes('=')) {
        const eqIdx = part.indexOf('=');
        const k = part.slice(0, eqIdx).trim();
        let v = part.slice(eqIdx + 1).trim();
        if (!/^["']/.test(v)) v = `"${v}"`;
        extraAttrs.push(`${k}=${v}`);
      } else {
        extraAttrs.push(`${part}="\${1}"`);
      }
    });
    return '';
  });

  let count = 1;
  const multMatch = str.match(/\*(\d+)$/);
  if (multMatch) {
    count = Math.min(25, Math.max(1, Number(multMatch[1]) || 1));
    str = str.slice(0, -multMatch[0].length);
  }

  let tag = '';
  const tagMatch = str.match(/^([a-zA-Z][a-zA-Z0-9:-]*)/);
  if (tagMatch) {
    tag = tagMatch[1];
    str = str.slice(tag.length);
  } else if (str.startsWith('.') || str.startsWith('#')) {
    tag = 'div';
  } else {
    return null;
  }

  let id = '';
  const classes = [];
  const modRe = /([.#])([a-zA-Z0-9_$-]+)/g;
  let mm;
  let consumed = 0;
  while ((mm = modRe.exec(str)) !== null) {
    consumed += mm[0].length;
    if (mm[1] === '#') id = mm[2];
    else classes.push(mm[2]);
  }
  if (consumed !== str.length) return null;

  return { tag, id, classes, extraAttrs, text, count, isJsx };
}

function renderNodeWithIndex(node, idx, childrenRenderer, indent = '', tabState) {
  const numStr = String(idx + 1);
  const sub = (s) => s.replace(/\$+/g, (m) => numStr.padStart(m.length, '0'));
  const attrs = [];
  if (node.id) attrs.push(`id="${sub(node.id)}"`);
  if (node.classes.length > 0) {
    const classAttr = node.isJsx ? 'className' : 'class';
    attrs.push(`${classAttr}="${node.classes.map(sub).join(' ')}"`);
  }
  if (node.extraAttrs.length > 0) {
    node.extraAttrs.forEach((a) => attrs.push(sub(a)));
  } else if (DEFAULT_ATTRS[node.tag.toLowerCase()] && attrs.length === 0) {
    attrs.push(DEFAULT_ATTRS[node.tag.toLowerCase()]);
  }

  const openTag = attrs.length > 0 ? `<${node.tag} ${attrs.join(' ')}>` : `<${node.tag}>`;
  if (VOID_TAGS.has(node.tag.toLowerCase())) {
    return `${indent}${openTag}`;
  }

  const innerText = node.text ? sub(node.text) : '';
  const childrenText = childrenRenderer ? childrenRenderer(indent + '  ') : '';
  if (childrenText) {
    return `${indent}${openTag}\n${childrenText}\n${indent}</${node.tag}>`;
  }
  const placeholder = innerText || `\${${++tabState.tab}:}`;
  return `${indent}${openTag}${placeholder}</${node.tag}>`;
}

function buildAst(tokens, isJsx) {
  const root = { children: [] };
  const stack = [root];

  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (tok.type === 'node') {
      const parsed = parseSingleNode(tok.value, isJsx);
      if (!parsed) return null;
      const astNode = { ...parsed, children: [] };
      stack[stack.length - 1].children.push(astNode);
      if (tokens[i + 1]?.type === 'op' && tokens[i + 1].value === '>') {
        stack.push(astNode);
        i += 2;
        continue;
      }
      i++;
    } else if (tok.type === 'op') {
      if (tok.value === '+') {
        i++;
      } else if (tok.value === '^') {
        if (stack.length > 1) stack.pop();
        i++;
      } else if (tok.value === '(' || tok.value === ')') {
        // Simple fallback: flatten parens
        i++;
      } else {
        return null;
      }
    }
  }
  return root.children;
}

function renderAstList(nodes, indent = '', tabState = { tab: 0 }) {
  const parts = [];
  for (const node of nodes) {
    for (let k = 0; k < node.count; k++) {
      const hasChildren = node.children && node.children.length > 0;
      parts.push(
        renderNodeWithIndex(
          node,
          k,
          hasChildren ? (childIndent) => renderAstList(node.children, childIndent, tabState) : null,
          indent,
          tabState
        )
      );
    }
  }
  return parts.join('\n');
}

export function expandHtmlEmmet(raw, isJsx = false) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (trimmed === '!' || trimmed === 'html:5') {
    return [
      '<!DOCTYPE html>',
      '<html lang="id">',
      '<head>',
      '  <meta charset="UTF-8">',
      '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
      '  <title>${1:Document}</title>',
      '</head>',
      '<body>',
      '  ${0}',
      '</body>',
      '</html>'
    ].join('\n');
  }
  // Avoid triggering on pure English words unless they contain Emmet syntax OR are valid HTML tag names
  const hasEmmetOp = /[.#>*+\[\]{}^]/.test(trimmed);
  const KNOWN_TAGS = new Set([
    'div', 'span', 'p', 'a', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'header', 'footer', 'main', 'section', 'article', 'nav', 'aside', 'form',
    'input', 'button', 'label', 'select', 'option', 'textarea', 'table', 'thead',
    'tbody', 'tr', 'th', 'td', 'img', 'video', 'audio', 'canvas', 'svg', 'script',
    'link', 'style', 'meta', 'br', 'hr', 'pre', 'code', 'strong', 'em', 'small'
  ]);
  if (!hasEmmetOp && !KNOWN_TAGS.has(trimmed.toLowerCase())) {
    return null;
  }
  const tokens = tokenizeEmmet(trimmed);
  if (!tokens.length) return null;
  const ast = buildAst(tokens, isJsx);
  if (!ast || ast.length === 0) return null;
  return renderAstList(ast, '', { tab: 0 });
}

export function extractEmmetAtCursor(lineBeforeCursor, lang) {
  const isCss = ['css', 'scss', 'sass'].includes(lang);
  const isMarkup = ['html', 'htm', 'xml', 'svg', 'vue', 'svelte', 'jsx', 'tsx'].includes(lang);
  if (!isCss && !isMarkup) return null;

  // Scan backwards allowing spaces inside {...} and [...]
  let braceDepth = 0;
  let bracketDepth = 0;
  let startIdx = lineBeforeCursor.length;
  for (let i = lineBeforeCursor.length - 1; i >= 0; i--) {
    const ch = lineBeforeCursor[i];
    if (ch === '}') braceDepth++;
    else if (ch === '{') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === ']') bracketDepth++;
    else if (ch === '[') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (braceDepth === 0 && bracketDepth === 0 && /[\s(]/.test(ch)) {
      break;
    }
    startIdx = i;
  }
  const abbr = lineBeforeCursor.slice(startIdx);
  if (!abbr || !/^[!a-zA-Z.#]/.test(abbr)) return null;
  const beforeAbbr = lineBeforeCursor.slice(0, startIdx);
  if (beforeAbbr.endsWith('<') || beforeAbbr.endsWith('</')) return null;

  if (isCss) {
    const cssExpanded = expandCssEmmet(abbr);
    if (!cssExpanded) return null;
    return { abbr, fromOffset: abbr.length, template: cssExpanded };
  }

  const isJsx = lang === 'jsx' || lang === 'tsx';
  const htmlExpanded = expandHtmlEmmet(abbr, isJsx);
  if (!htmlExpanded) return null;
  return { abbr, fromOffset: abbr.length, template: htmlExpanded };
}

export function tryExpandEmmet(view, getLang) {
  const state = view.state;
  const sel = state.selection.main;
  if (!sel.empty) return false;
  const line = state.doc.lineAt(sel.head);
  const before = line.text.slice(0, sel.head - line.from);
  const lang = getLang();
  const extracted = extractEmmetAtCursor(before, lang);
  if (!extracted) return false;

  const from = sel.head - extracted.fromOffset;
  const indent = line.text.match(/^\s*/)?.[0] || '';
  const indentedTemplate = extracted.template
    .split('\n')
    .map((ln, idx) => (idx === 0 ? ln : `${indent}${ln}`))
    .join('\n');

  const applySnippet = snippet(indentedTemplate);
  applySnippet(view, { label: extracted.abbr }, from, sel.head);
  return true;
}

export function emmetCompletionSource(getLang) {
  return (context) => {
    const lang = getLang();
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);
    const extracted = extractEmmetAtCursor(before, lang);
    if (!extracted) return null;

    const from = context.pos - extracted.fromOffset;
    const indent = line.text.match(/^\s*/)?.[0] || '';
    const indentedTemplate = extracted.template
      .split('\n')
      .map((ln, idx) => (idx === 0 ? ln : `${indent}${ln}`))
      .join('\n');

    const preview = extracted.template.replace(/\$\{\d+:?([^}]*)\}/g, '$1').replace(/\n\s*/g, ' ');
    return {
      from,
      options: [
        {
          label: extracted.abbr,
          detail: `Emmet -> ${preview.slice(0, 48)}${preview.length > 48 ? '...' : ''}`,
          type: 'keyword',
          boost: 95,
          apply: snippet(indentedTemplate)
        }
      ],
      filter: false
    };
  };
}
