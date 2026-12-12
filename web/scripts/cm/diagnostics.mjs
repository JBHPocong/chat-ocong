import { StateEffect, StateField, RangeSetBuilder } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, hoverTooltip, gutter, GutterMarker } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';

const setDiagnosticsEffect = StateEffect.define();

class DiagGutterMarker extends GutterMarker {
  constructor(severity, message) {
    super();
    this.severity = severity;
    this.message = message;
  }
  toDOM() {
    const span = document.createElement('span');
    span.className = `cm-diag-gutter-dot ${this.severity}`;
    span.title = this.message;
    span.textContent = this.severity === 'error' ? '●' : (this.severity === 'warning' ? '▲' : 'ℹ');
    return span;
  }
}

const diagField = StateField.define({
  create() {
    return { items: [], decos: Decoration.none };
  },
  update(val, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setDiagnosticsEffect)) {
        const items = Array.isArray(eff.value) ? eff.value : [];
        const docLen = tr.state.doc.length;
        const marks = [];
        for (const d of items) {
          const from = Math.max(0, Math.min(docLen, d.from));
          let to = Math.max(from, Math.min(docLen, d.to));
          if (to === from && from < docLen) to = from + 1;
          if (to > from) {
            marks.push({
              from,
              to,
              deco: Decoration.mark({
                class: `cm-diag-mark cm-diag-${d.severity || 'error'}`
              })
            });
          }
        }
        marks.sort((a, b) => a.from - b.from || a.to - b.to);
        const builder = new RangeSetBuilder();
        for (const m of marks) {
          builder.add(m.from, m.to, m.deco);
        }
        return { items, decos: builder.finish() };
      }
    }
    if (tr.docChanged) {
      // Map existing decorations cleanly until next debounced lint pass
      return {
        items: val.items,
        decos: val.decos.map(tr.changes)
      };
    }
    return val;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.decos)
});

function posToLineCol(doc, pos) {
  const safe = Math.max(0, Math.min(doc.length, pos));
  const ln = doc.lineAt(safe);
  return { line: ln.number, col: safe - ln.from + 1 };
}

function analyzeJson(doc) {
  const text = doc.toString();
  if (!text.trim()) return [];
  try {
    JSON.parse(text);
    return [];
  } catch (err) {
    const msg = String(err?.message || 'JSON tidak valid');
    let pos = 0;
    const posMatch = msg.match(/position\s+(\d+)/i);
    const lcMatch = msg.match(/line\s+(\d+)\s+column\s+(\d+)/i);
    if (lcMatch) {
      const ln = Math.min(doc.lines, Math.max(1, Number(lcMatch[1])));
      const lineObj = doc.line(ln);
      pos = Math.min(lineObj.to, lineObj.from + Math.max(0, Number(lcMatch[2]) - 1));
    } else if (posMatch) {
      pos = Math.min(doc.length, Number(posMatch[1]) || 0);
    }
    const { line, col } = posToLineCol(doc, pos);
    return [{
      from: pos,
      to: Math.min(doc.length, pos + 1),
      line,
      col,
      severity: 'error',
      message: msg,
      source: 'JSON'
    }];
  }
}

const HTML_VOID = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

function analyzeHtml(doc) {
  const text = doc.toString();
  const diagnostics = [];
  const stack = [];
  const seenIds = new Map();

  // Strip comments, script/style bodies, and php blocks by replacing content with spaces to preserve offsets!
  const masked = text
    .replace(/<!--[\s\S]*?-->/g, (m) => ' '.repeat(m.length))
    .replace(/<\?(?:php|=)?[\s\S]*?\?>/gi, (m) => ' '.repeat(m.length))
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, (m, tag) => {
      const openEnd = m.indexOf('>') + 1;
      const closeStart = m.lastIndexOf('<');
      if (openEnd > 0 && closeStart > openEnd) {
        return m.slice(0, openEnd) + ' '.repeat(closeStart - openEnd) + m.slice(closeStart);
      }
      return m;
    });

  const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g;
  let m;
  while ((m = tagRe.exec(masked)) !== null) {
    const full = m[0];
    const tagName = m[1].toLowerCase();
    const isClose = full.startsWith('</');
    const isSelfClose = full.endsWith('/>') || HTML_VOID.has(tagName);
    const from = m.index;
    const to = m.index + full.length;

    if (!isClose) {
      // Check duplicate id
      const idM = m[2].match(/\bid\s*=\s*["']([^"']+)["']/i);
      if (idM) {
        const idVal = idM[1];
        if (seenIds.has(idVal)) {
          const { line, col } = posToLineCol(doc, from);
          diagnostics.push({
            from,
            to,
            line,
            col,
            severity: 'warning',
            message: `Atribut id="${idVal}" duplikat (sudah dipakai pada baris ${seenIds.get(idVal)}).`,
            source: 'HTML'
          });
        } else {
          const { line } = posToLineCol(doc, from);
          seenIds.set(idVal, line);
        }
      }
      if (tagName === 'img' && !/\balt\s*=/i.test(m[2])) {
        const { line, col } = posToLineCol(doc, from);
        diagnostics.push({
          from,
          to,
          line,
          col,
          severity: 'info',
          message: 'Tag <img> sebaiknya memiliki atribut alt untuk aksesibilitas.',
          source: 'HTML'
        });
      }
      if (!isSelfClose) {
        stack.push({ tagName, from, to });
      }
    } else {
      if (HTML_VOID.has(tagName)) continue;
      const idx = stack.map((s) => s.tagName).lastIndexOf(tagName);
      if (idx < 0) {
        const { line, col } = posToLineCol(doc, from);
        diagnostics.push({
          from,
          to,
          line,
          col,
          severity: 'error',
          message: `Tag penutup </${tagName}> tidak memiliki pasangan tag pembuka.`,
          source: 'HTML'
        });
      } else {
        while (stack.length - 1 > idx) {
          const unclosed = stack.pop();
          const { line, col } = posToLineCol(doc, unclosed.from);
          diagnostics.push({
            from: unclosed.from,
            to: unclosed.to,
            line,
            col,
            severity: 'warning',
            message: `Tag <${unclosed.tagName}> belum ditutup sebelum </${tagName}>.`,
            source: 'HTML'
          });
        }
        stack.pop();
      }
    }
  }

  for (const unclosed of stack) {
    const { line, col } = posToLineCol(doc, unclosed.from);
    diagnostics.push({
      from: unclosed.from,
      to: unclosed.to,
      line,
      col,
      severity: 'warning',
      message: `Tag <${unclosed.tagName}> kemungkinan belum ditutup.`,
      source: 'HTML'
    });
  }

  return diagnostics.slice(0, 40);
}

function analyzeCss(doc, state) {
  const diagnostics = [];
  const text = doc.toString();

  // Check brace balance excluding strings & comments
  let depth = 0;
  let lastOpenPos = -1;
  let inComment = false;
  let inQuote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inComment) {
      if (ch === '*' && next === '/') { inComment = false; i++; }
      continue;
    }
    if (inQuote) {
      if (ch === '\\') { i++; continue; }
      if (ch === inQuote) inQuote = '';
      continue;
    }
    if (ch === '/' && next === '*') { inComment = true; i++; continue; }
    if (ch === '"' || ch === "'") { inQuote = ch; continue; }
    if (ch === '{') {
      depth++;
      if (depth === 1) lastOpenPos = i;
    } else if (ch === '}') {
      depth--;
      if (depth < 0) {
        const { line, col } = posToLineCol(doc, i);
        diagnostics.push({
          from: i,
          to: i + 1,
          line,
          col,
          severity: 'error',
          message: 'Kurung kurawal penutup "}" berlebih atau tanpa pembuka.',
          source: 'CSS'
        });
        depth = 0;
      }
    }
  }
  if (inComment) {
    diagnostics.push({
      from: Math.max(0, text.length - 2),
      to: text.length,
      ...posToLineCol(doc, Math.max(0, text.length - 2)),
      severity: 'error',
      message: 'Komentar CSS /* ... */ belum ditutup.',
      source: 'CSS'
    });
  }
  if (depth > 0 && lastOpenPos >= 0) {
    const { line, col } = posToLineCol(doc, lastOpenPos);
    diagnostics.push({
      from: lastOpenPos,
      to: lastOpenPos + 1,
      line,
      col,
      severity: 'error',
      message: 'Blok CSS "{" belum ditutup dengan "}".',
      source: 'CSS'
    });
  }

  // Empty rulesets check (warning)
  const emptyRuleRe = /([^{};\n]+)\{\s*\}/g;
  let em;
  while ((em = emptyRuleRe.exec(text)) !== null) {
    const sel = em[1].trim();
    if (!sel || sel.startsWith('/*')) continue;
    const { line, col } = posToLineCol(doc, em.index);
    diagnostics.push({
      from: em.index,
      to: em.index + em[0].length,
      line,
      col,
      severity: 'info',
      message: `Aturan CSS kosong untuk "${sel.slice(0, 40)}".`,
      source: 'CSS'
    });
  }

  if (state) {
    try {
      const tree = syntaxTree(state);
      tree.iterate({
        enter(node) {
          if (node.type.isError && diagnostics.length < 30) {
            const { line, col } = posToLineCol(doc, node.from);
            const already = diagnostics.some((d) => Math.abs(d.from - node.from) <= 2);
            if (!already) {
              diagnostics.push({
                from: node.from,
                to: Math.max(node.from + 1, node.to),
                line,
                col,
                severity: 'error',
                message: 'Syntax CSS tidak valid di dekat posisi ini.',
                source: 'CSS'
              });
            }
          }
        }
      });
    } catch {}
  }

  return diagnostics.slice(0, 40);
}

function analyzeJsLikeSyntax(doc, state, lang) {
  const diagnostics = [];
  if (!state) return diagnostics;
  try {
    const tree = syntaxTree(state);
    tree.iterate({
      enter(node) {
        if (node.type.isError && diagnostics.length < 30) {
          const { line, col } = posToLineCol(doc, node.from);
          const snippet = doc.sliceString(node.from, Math.min(doc.length, node.from + 24)).replace(/\s+/g, ' ');
          diagnostics.push({
            from: node.from,
            to: Math.max(node.from + 1, Math.min(doc.length, node.to || node.from + 1)),
            line,
            col,
            severity: 'error',
            message: snippet
              ? `Syntax error (${lang.toUpperCase()}) dekat "${snippet}".`
              : `Syntax error (${lang.toUpperCase()}).`,
            source: lang.toUpperCase()
          });
        }
      }
    });
  } catch {}
  return diagnostics;
}

export function runStaticDiagnostics(state, lang) {
  const doc = state.doc;
  if (!doc || doc.length === 0 || doc.length > 300000) return [];
  if (lang === 'json') return analyzeJson(doc);
  if (lang === 'html' || lang === 'htm') return analyzeHtml(doc);
  if (lang === 'css' || lang === 'scss' || lang === 'sass') return analyzeCss(doc, state);
  if (['javascript', 'jsx', 'typescript', 'tsx'].includes(lang)) {
    return analyzeJsLikeSyntax(doc, state, lang);
  }
  return [];
}

export function diagnosticsExtension(getLang, onDiagnostics, isEnabled = () => true) {
  const plugin = ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.view = view;
        this.timer = null;
        this.schedule(40);
      }
      update(update) {
        if (update.docChanged) {
          this.schedule(260);
        }
      }
      schedule(delay = 260) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          const enabled = typeof isEnabled === 'function' ? Boolean(isEnabled()) : true;
          const items = enabled ? runStaticDiagnostics(this.view.state, getLang()) : [];
          this.view.dispatch({ effects: setDiagnosticsEffect.of(items) });
          if (typeof onDiagnostics === 'function') {
            onDiagnostics(items);
          }
        }, delay);
      }
      destroy() {
        clearTimeout(this.timer);
      }
    }
  );

  const diagGutter = gutter({
    class: 'cm-diag-gutter',
    lineMarker(view, line) {
      if (typeof isEnabled === 'function' && !isEnabled()) return null;
      const field = view.state.field(diagField, false);
      if (!field || !field.items.length) return null;
      const lineItems = field.items.filter((d) => d.line === line.number || (d.from >= line.from && d.from <= line.to));
      if (lineItems.length === 0) return null;
      const best =
        lineItems.find((d) => d.severity === 'error') ||
        lineItems.find((d) => d.severity === 'warning') ||
        lineItems[0];
      return new DiagGutterMarker(best.severity, lineItems.map((x) => x.message).join('\n'));
    }
  });

  const diagHover = hoverTooltip((view, pos) => {
    if (typeof isEnabled === 'function' && !isEnabled()) return null;
    const field = view.state.field(diagField, false);
    if (!field || !field.items.length) return null;
    const hit = field.items.find((d) => pos >= d.from && pos <= Math.max(d.to, d.from + 1));
    if (!hit) return null;
    return {
      pos: hit.from,
      end: Math.max(hit.to, hit.from + 1),
      above: true,
      create() {
        const dom = document.createElement('div');
        dom.className = `cm-diag-tooltip ${hit.severity}`;
        const badge = document.createElement('span');
        badge.className = 'cm-diag-tooltip-sev';
        badge.textContent = `${hit.source || 'Lint'} · ${hit.severity.toUpperCase()}`;
        const msg = document.createElement('div');
        msg.className = 'cm-diag-tooltip-msg';
        msg.textContent = hit.message;
        dom.append(badge, msg);
        return { dom };
      }
    };
  }, { hoverTime: 180 });

  return {
    extensions: [diagField, plugin, diagGutter, diagHover],
    getDiagnostics(state) {
      const field = state.field(diagField, false);
      return field ? field.items.slice() : [];
    },
    refreshNow(view) {
      const enabled = typeof isEnabled === 'function' ? Boolean(isEnabled()) : true;
      const items = enabled ? runStaticDiagnostics(view.state, getLang()) : [];
      view.dispatch({ effects: setDiagnosticsEffect.of(items) });
      if (typeof onDiagnostics === 'function') onDiagnostics(items);
      return items;
    }
  };
}
