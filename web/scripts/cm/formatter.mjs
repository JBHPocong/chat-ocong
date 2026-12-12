const HTML_VOID = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

const HTML_RAW_TAGS = new Set(['script', 'style', 'pre', 'textarea']);

export function formatJson(text, indentStr = '  ') {
  const parsed = JSON.parse(text);
  return JSON.stringify(parsed, null, indentStr) + (text.endsWith('\n') ? '\n' : '');
}

export function formatCss(text, indentStr = '  ') {
  const src = String(text || '').replace(/\r\n/g, '\n');
  let out = '';
  let depth = 0;
  let i = 0;
  const n = src.length;
  let buf = '';

  const indent = (d) => indentStr.repeat(Math.max(0, d));

  const flushLine = () => {
    const trimmed = buf.trim().replace(/\s+/g, ' ');
    buf = '';
    if (!trimmed) return;
    out += `${indent(depth)}${trimmed}\n`;
  };

  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];

    // Preserve /* ... */ comments
    if (ch === '/' && next === '*') {
      flushLine();
      const end = src.indexOf('*/', i + 2);
      const comment = end >= 0 ? src.slice(i, end + 2) : src.slice(i);
      const lines = comment.split('\n').map((l) => l.trim());
      out += `${indent(depth)}${lines.join(`\n${indent(depth)} `)}\n`;
      i = end >= 0 ? end + 2 : n;
      continue;
    }

    // Preserve strings
    if (ch === '"' || ch === "'") {
      const q = ch;
      let j = i + 1;
      while (j < n) {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === q) { j++; break; }
        j++;
      }
      buf += src.slice(i, j);
      i = j;
      continue;
    }

    if (ch === '{') {
      const header = buf.trim().replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ');
      buf = '';
      if (out && !out.endsWith('\n\n') && depth === 0) {
        out += '\n';
      }
      out += `${indent(depth)}${header ? `${header} ` : ''}{\n`;
      depth++;
      i++;
      continue;
    }

    if (ch === '}') {
      const pending = buf.trim();
      buf = '';
      if (pending) {
        if (depth > 0 && pending.includes(':')) {
          const colonIdx = pending.indexOf(':');
          const prop = pending.slice(0, colonIdx).trim();
          const val = pending.slice(colonIdx + 1).trim().replace(/\s+/g, ' ');
          out += `${indent(depth)}${prop}: ${val};\n`;
        } else {
          out += `${indent(depth)}${pending.replace(/\s+/g, ' ')}\n`;
        }
      }
      depth = Math.max(0, depth - 1);
      out += `${indent(depth)}}\n`;
      i++;
      continue;
    }

    if (ch === ';' && depth > 0) {
      const rawProp = buf.trim();
      buf = '';
      if (rawProp) {
        const colonIdx = rawProp.indexOf(':');
        if (colonIdx > 0) {
          const prop = rawProp.slice(0, colonIdx).trim();
          const val = rawProp.slice(colonIdx + 1).trim().replace(/\s+/g, ' ');
          out += `${indent(depth)}${prop}: ${val};\n`;
        } else {
          out += `${indent(depth)}${rawProp};\n`;
        }
      }
      i++;
      continue;
    }

    buf += ch === '\n' || ch === '\t' ? ' ' : ch;
    i++;
  }

  flushLine();
  return out.replace(/^\n+/, '').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

export function formatHtml(text, indentStr = '  ') {
  const src = String(text || '').replace(/\r\n/g, '\n');
  const tokens = [];
  let i = 0;
  const n = src.length;

  while (i < n) {
    if (src[i] === '<') {
      // Comment
      if (src.startsWith('<!--', i)) {
        const end = src.indexOf('-->', i + 4);
        const raw = end >= 0 ? src.slice(i, end + 3) : src.slice(i);
        tokens.push({ type: 'comment', raw });
        i = end >= 0 ? end + 3 : n;
        continue;
      }
      // Doctype / Processing instruction / PHP block
      if (src.startsWith('<!', i) || src.startsWith('<?', i)) {
        const closeToken = src.startsWith('<?', i) ? '?>' : '>';
        const end = src.indexOf(closeToken, i + 2);
        const raw = end >= 0 ? src.slice(i, end + closeToken.length) : src.slice(i);
        tokens.push({ type: 'special', raw });
        i = end >= 0 ? end + closeToken.length : n;
        continue;
      }
      // Standard tag
      const gtIdx = src.indexOf('>', i + 1);
      if (gtIdx > i) {
        const raw = src.slice(i, gtIdx + 1);
        const tagMatch = raw.match(/^<\/?\s*([a-zA-Z][a-zA-Z0-9:-]*)/);
        const tagName = tagMatch ? tagMatch[1].toLowerCase() : '';
        const isClose = raw.startsWith('</');
        const isSelf = raw.endsWith('/>') || HTML_VOID.has(tagName);
        tokens.push({ type: 'tag', raw, tagName, isClose, isSelf });
        i = gtIdx + 1;

        // Capture raw body for <script>, <style>, <pre>, <textarea>
        if (!isClose && !isSelf && HTML_RAW_TAGS.has(tagName)) {
          const closeRe = new RegExp(`</\\s*${tagName}\\s*>`, 'i');
          const rest = src.slice(i);
          const cm = closeRe.exec(rest);
          if (cm) {
            tokens.push({ type: 'rawbody', tagName, raw: rest.slice(0, cm.index) });
            tokens.push({ type: 'tag', raw: cm[0], tagName, isClose: true, isSelf: false });
            i += cm.index + cm[0].length;
          }
        }
        continue;
      }
    }

    const nextLt = src.indexOf('<', i + 1);
    const rawText = nextLt >= 0 ? src.slice(i, nextLt) : src.slice(i);
    if (rawText.trim()) {
      tokens.push({ type: 'text', raw: rawText.trim().replace(/\s+/g, ' ') });
    }
    i = nextLt >= 0 ? nextLt : n;
  }

  let depth = 0;
  const lines = [];
  const indent = (d) => indentStr.repeat(Math.max(0, d));

  for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
    const tok = tokens[tIdx];
    const nextTok = tokens[tIdx + 1];
    const nextNextTok = tokens[tIdx + 2];

    if (tok.type === 'special' || tok.type === 'comment') {
      lines.push(`${indent(depth)}${tok.raw.trim()}`);
      continue;
    }

    if (tok.type === 'text') {
      lines.push(`${indent(depth)}${tok.raw}`);
      continue;
    }

    if (tok.type === 'rawbody') {
      if (tok.tagName === 'pre' || tok.tagName === 'textarea') {
        lines.push(tok.raw);
      } else if (tok.tagName === 'style' && tok.raw.trim()) {
        const cssInner = formatCss(tok.raw, indentStr)
          .trimEnd()
          .split('\n')
          .map((l) => (l ? `${indent(depth)}${l}` : ''))
          .join('\n');
        lines.push(cssInner);
      } else if (tok.raw.trim()) {
        const jsInner = formatBraceCode(tok.raw, indentStr)
          .trimEnd()
          .split('\n')
          .map((l) => (l ? `${indent(depth)}${l}` : ''))
          .join('\n');
        lines.push(jsInner);
      }
      continue;
    }

    if (tok.type === 'tag') {
      if (tok.isClose) {
        depth = Math.max(0, depth - 1);
        lines.push(`${indent(depth)}${tok.raw.trim()}`);
      } else if (tok.isSelf) {
        lines.push(`${indent(depth)}${tok.raw.trim()}`);
      } else if (
        nextTok?.type === 'text' &&
        nextTok.raw.length <= 72 &&
        nextNextTok?.type === 'tag' &&
        nextNextTok.isClose &&
        nextNextTok.tagName === tok.tagName
      ) {
        // Keep short inline text elements on single line: <h1>Title</h1>
        lines.push(`${indent(depth)}${tok.raw.trim()}${nextTok.raw}${nextNextTok.raw.trim()}`);
        tIdx += 2;
      } else if (
        nextTok?.type === 'tag' &&
        nextTok.isClose &&
        nextTok.tagName === tok.tagName
      ) {
        // Empty tag pair on one line: <div id="app"></div>
        lines.push(`${indent(depth)}${tok.raw.trim()}${nextTok.raw.trim()}`);
        tIdx += 1;
      } else {
        lines.push(`${indent(depth)}${tok.raw.trim()}`);
        depth++;
      }
    }
  }

  return lines.join('\n') + '\n';
}

export function formatBraceCode(text, indentStr = '  ') {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let depth = 0;
  let inBlockComment = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
      continue;
    }

    // Count net brace delta outside strings & line comments
    let closeLead = 0;
    while (trimmed[closeLead] === '}' || trimmed[closeLead] === ']' || trimmed[closeLead] === ')') {
      closeLead++;
    }
    const lineDepth = Math.max(0, depth - closeLead);
    out.push(`${indentStr.repeat(lineDepth)}${trimmed}`);

    let openCount = 0;
    let closeCount = 0;
    let inQuote = '';
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i];
      const next = trimmed[i + 1];
      if (inBlockComment) {
        if (ch === '*' && next === '/') { inBlockComment = false; i++; }
        continue;
      }
      if (inQuote) {
        if (ch === '\\') { i++; continue; }
        if (ch === inQuote) inQuote = '';
        continue;
      }
      if (ch === '/' && next === '/') break;
      if (ch === '/' && next === '*') { inBlockComment = true; i++; continue; }
      if (ch === '"' || ch === "'" || ch === '`') { inQuote = ch; continue; }
      if (ch === '{' || ch === '[' || ch === '(') openCount++;
      else if (ch === '}' || ch === ']' || ch === ')') closeCount++;
    }
    depth = Math.max(0, depth + openCount - closeCount);
  }

  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  return out.join('\n') + '\n';
}

const SUPPORTED_BRACE_LANGS = new Set([
  'javascript', 'jsx', 'typescript', 'tsx', 'php', 'go', 'rust', 'java', 'csharp', 'c', 'cpp', 'kotlin', 'dart'
]);

export function formatCode(text, lang, indentStr = '  ') {
  const cleanLang = String(lang || '').toLowerCase();
  const src = String(text || '');
  try {
    if (cleanLang === 'json') {
      return { ok: true, formatted: formatJson(src, indentStr) };
    }
    if (cleanLang === 'css' || cleanLang === 'scss' || cleanLang === 'sass') {
      return { ok: true, formatted: formatCss(src, indentStr) };
    }
    if (cleanLang === 'html' || cleanLang === 'htm' || cleanLang === 'xml' || cleanLang === 'svg') {
      return { ok: true, formatted: formatHtml(src, indentStr) };
    }
    if (SUPPORTED_BRACE_LANGS.has(cleanLang)) {
      return { ok: true, formatted: formatBraceCode(src, indentStr) };
    }
    return {
      ok: false,
      reason: `Format otomatis belum mendukung bahasa "${cleanLang || 'text'}" secara aman.`
    };
  } catch (err) {
    return {
      ok: false,
      reason: err?.message || 'Gagal memformat kode karena sintaks belum valid.'
    };
  }
}
