import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import { completionStatus } from '@codemirror/autocomplete';

const setInlineSuggestionEffect = StateEffect.define();

class GhostTextWidget extends WidgetType {
  constructor(text) {
    super();
    this.text = text;
  }
  eq(other) {
    return other.text === this.text;
  }
  toDOM() {
    const span = document.createElement('span');
    span.className = 'cm-inline-suggestion';
    span.textContent = this.text;
    span.setAttribute('aria-hidden', 'true');
    return span;
  }
  ignoreEvent() {
    return true;
  }
}

const inlineSuggestionField = StateField.define({
  create() {
    return { pos: -1, text: '', deco: Decoration.none };
  },
  update(value, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setInlineSuggestionEffect)) {
        if (!eff.value || !eff.value.text || eff.value.pos < 0) {
          return { pos: -1, text: '', deco: Decoration.none };
        }
        const widget = Decoration.widget({
          widget: new GhostTextWidget(eff.value.text),
          side: 1
        });
        return {
          pos: eff.value.pos,
          text: eff.value.text,
          deco: Decoration.set([widget.range(eff.value.pos)])
        };
      }
    }
    if (tr.docChanged || tr.selection) {
      return { pos: -1, text: '', deco: Decoration.none };
    }
    return value;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco)
});

const PREFIX_PATTERNS = [
  // JS / TS
  { langs: ['javascript', 'jsx', 'typescript', 'tsx'], re: /console\.l$/, add: 'og($1);' },
  { langs: ['javascript', 'jsx', 'typescript', 'tsx'], re: /document\.queryS$/, add: "elector('')" },
  { langs: ['javascript', 'jsx', 'typescript', 'tsx'], re: /document\.getElementByI$/, add: "d('')" },
  { langs: ['javascript', 'jsx', 'typescript', 'tsx'], re: /\.addEventListener\($/, add: "'click', (e) => {\n  \n})" },
  { langs: ['javascript', 'jsx', 'typescript', 'tsx'], re: /localStorage\.getI$/, add: "tem('')" },
  { langs: ['javascript', 'jsx', 'typescript', 'tsx'], re: /localStorage\.setI$/, add: "tem('', '')" },
  { langs: ['javascript', 'jsx', 'typescript', 'tsx'], re: /JSON\.stringi$/, add: 'fy(data, null, 2)' },
  { langs: ['javascript', 'jsx', 'typescript', 'tsx'], re: /\btry\s*\{$/, add: '\n  \n} catch (err) {\n  console.error(err);\n}' },
  { langs: ['javascript', 'jsx', 'typescript', 'tsx'], re: /\bexport async function\s+$/, add: 'handler() {\n  \n}' },
  { langs: ['javascript', 'jsx', 'typescript', 'tsx'], re: /\bfetch\(\s*['"]$/, add: "/api/data')" },
  { langs: ['javascript', 'jsx', 'typescript', 'tsx'], re: /\bfor\s*\(\s*let\s+i\s*=\s*0$/, add: '; i < items.length; i++) {\n  \n}' },
  // Python
  { langs: ['python'], re: /\bif __name__\s*$/, add: '== "__main__":\n    main()' },
  { langs: ['python'], re: /\bdef\s+([a-zA-Z_]\w*)\($/, add: 'self):' },
  { langs: ['python'], re: /\btry:$/, add: '\n    pass\nexcept Exception as err:\n    print(err)' },
  // Go
  { langs: ['go'], re: /\bif err\s*$/, add: '!= nil {\n\treturn err\n}' },
  // CSS
  { langs: ['css', 'scss'], re: /display:\s*f$/, add: 'lex;' },
  { langs: ['css', 'scss'], re: /display:\s*g$/, add: 'rid;' },
  { langs: ['css', 'scss'], re: /justify-content:\s*c$/, add: 'enter;' },
  { langs: ['css', 'scss'], re: /align-items:\s*c$/, add: 'enter;' },
  // SQL
  { langs: ['sql'], re: /SELECT \*\s+F$/i, add: 'ROM table_name WHERE id = 1;' }
];

function computeInlineSuggestion(state, lang, getProjectSymbols) {
  const sel = state.selection.main;
  if (!sel.empty) return null;
  if (completionStatus(state) !== null) return null;

  const line = state.doc.lineAt(sel.head);
  const before = line.text.slice(0, sel.head - line.from);
  const after = line.text.slice(sel.head - line.from);
  if (after.trim().length > 0 && !/^[)\]}'",;]+$/.test(after.trim())) return null;
  if (before.trim().length < 2) return null;

  const indent = line.text.match(/^\s*/)?.[0] || '';
  for (const rule of PREFIX_PATTERNS) {
    if (rule.langs && !rule.langs.includes(lang)) continue;
    if (rule.re.test(before)) {
      const cleanAdd = rule.add.replace('$1', '');
      return cleanAdd.split('\n').map((l, i) => (i === 0 ? l : `${indent}${l}`)).join('\n');
    }
  }

  // Contextual identifier completion from same file or project symbols
  const identMatch = before.match(/([A-Za-z_$][A-Za-z0-9_$]{2,})$/);
  if (identMatch) {
    const partial = identMatch[1];
    const docText = state.doc.toString();
    const candidates = new Set();
    const wordRe = /\b([A-Za-z_$][A-Za-z0-9_$]{4,})\b/g;
    let m;
    while ((m = wordRe.exec(docText)) !== null) {
      if (m[1] !== partial && m[1].startsWith(partial)) {
        candidates.add(m[1]);
      }
    }
    if (typeof getProjectSymbols === 'function') {
      const syms = getProjectSymbols() || [];
      for (const s of syms) {
        if (s?.name && s.name !== partial && s.name.startsWith(partial)) {
          candidates.add(s.name);
        }
      }
    }
    const first = Array.from(candidates)[0];
    if (first && first.length > partial.length) {
      return first.slice(partial.length);
    }
  }

  return null;
}

export function hasInlineSuggestion(state) {
  const val = state.field(inlineSuggestionField, false);
  return Boolean(val && val.text && val.pos >= 0);
}

export function acceptInlineSuggestion(view) {
  const val = view.state.field(inlineSuggestionField, false);
  if (!val || !val.text || val.pos !== view.state.selection.main.head) return false;
  view.dispatch({
    changes: { from: val.pos, to: val.pos, insert: val.text },
    selection: { anchor: val.pos + val.text.length },
    effects: setInlineSuggestionEffect.of(null)
  });
  return true;
}

export function dismissInlineSuggestion(view) {
  const val = view.state.field(inlineSuggestionField, false);
  if (!val || !val.text) return false;
  view.dispatch({ effects: setInlineSuggestionEffect.of(null) });
  return true;
}

export function inlineSuggestionExtension({ isEnabled, getLang, getProjectSymbols }) {
  const plugin = ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.view = view;
        this.timer = null;
      }
      update(update) {
        if (!isEnabled()) {
          if (hasInlineSuggestion(update.state)) {
            this.clearSoon();
          }
          return;
        }
        if (update.docChanged) {
          this.schedule();
        }
      }
      clearSoon() {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          if (hasInlineSuggestion(this.view.state)) {
            this.view.dispatch({ effects: setInlineSuggestionEffect.of(null) });
          }
        }, 0);
      }
      schedule() {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          if (!isEnabled()) return;
          const suggestion = computeInlineSuggestion(this.view.state, getLang(), getProjectSymbols);
          if (suggestion) {
            this.view.dispatch({
              effects: setInlineSuggestionEffect.of({
                pos: this.view.state.selection.main.head,
                text: suggestion
              })
            });
          }
        }, 160);
      }
      destroy() {
        clearTimeout(this.timer);
      }
    }
  );
  return [inlineSuggestionField, plugin];
}
