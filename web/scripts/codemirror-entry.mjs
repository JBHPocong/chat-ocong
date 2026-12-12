import { EditorState, Compartment, Prec } from '@codemirror/state';
import {
  WORKSPACE_MAX_FILE_BYTES,
  WORKSPACE_MAX_FILES_PER_PROJECT,
  WORKSPACE_MAX_ZIP_BYTES,
  WORKSPACE_ZIP_MAX_EXTRACTED_BYTES,
  WORKSPACE_ZIP_CHUNK_BYTES,
  normalizeFolderPath,
  normalizeProjectPath,
  detectLanguageFromPath,
  parseZipEocdAndCdLocator,
  inspectZipCentralDirectory
} from '../chat-ocong/backend/workspace-shared.js';
import {
  EditorView,
  lineNumbers,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  highlightActiveLine,
  keymap
} from '@codemirror/view';
import {
  history,
  defaultKeymap,
  historyKeymap,
  indentWithTab,
  indentLess,
  addCursorAbove,
  addCursorBelow,
  toggleComment
} from '@codemirror/commands';
import {
  autocompletion,
  acceptCompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  completeAnyWord,
  snippet,
  snippetCompletion,
  nextSnippetField,
  prevSnippetField,
  hasNextSnippetField,
  hasPrevSnippetField
} from '@codemirror/autocomplete';
import {
  openSearchPanel,
  search,
  searchKeymap,
  getSearchQuery,
  setSearchQuery,
  SearchQuery,
  selectNextOccurrence,
  selectSelectionMatches,
  highlightSelectionMatches
} from '@codemirror/search';
import {
  indentUnit,
  indentOnInput,
  syntaxHighlighting,
  defaultHighlightStyle,
  foldGutter,
  foldKeymap,
  foldAll,
  unfoldAll,
  bracketMatching,
  StreamLanguage
} from '@codemirror/language';
import { lintKeymap } from '@codemirror/lint';
import { javascript, autoCloseTags as jsxAutoCloseTags } from '@codemirror/lang-javascript';
import { html, autoCloseTags } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { sql } from '@codemirror/lang-sql';
import { oneDark } from '@codemirror/theme-one-dark';
import { c, cpp, java, csharp, kotlin, dart, clike } from '@codemirror/legacy-modes/mode/clike';
import { go } from '@codemirror/legacy-modes/mode/go';
import { rust } from '@codemirror/legacy-modes/mode/rust';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { yaml } from '@codemirror/legacy-modes/mode/yaml';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile';
import { properties } from '@codemirror/legacy-modes/mode/properties';
import { ruby } from '@codemirror/legacy-modes/mode/ruby';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { swift } from '@codemirror/legacy-modes/mode/swift';
import { xml } from '@codemirror/legacy-modes/mode/xml';

import { emmetCompletionSource, tryExpandEmmet } from './cm/emmet.mjs';
import {
  BUILTIN_SIGNATURES,
  BUILTIN_SNIPPETS,
  LANGUAGE_KEYWORDS,
  extractDocumentFunctionsAndSymbols
} from './cm/intellisense-data.mjs';
import {
  autoRenameTagExtension,
  findIdentifierAtPos,
  findSymbolOccurrences
} from './cm/tag-tools.mjs';
import {
  inlineSuggestionExtension,
  acceptInlineSuggestion,
  dismissInlineSuggestion,
  hasInlineSuggestion
} from './cm/inline-suggest.mjs';
import {
  signatureHelpExtension,
  hoverInfoExtension,
  forceSignatureHelpEffect
} from './cm/signature-hover.mjs';
import {
  colorDecoratorsExtension,
  openColorPickerAtCursor,
  closeActiveColorPicker,
  extractCssVariablesMap,
  parseCssColor,
  formatCssColor
} from './cm/color-picker.mjs';
import { contextAwareCompletionSource } from './cm/context-completions.mjs';
import { diagnosticsExtension, runStaticDiagnostics } from './cm/diagnostics.mjs';
import { formatCode } from './cm/formatter.mjs';
import { createMinimapController } from './cm/minimap.mjs';
import { createStickyScrollController, computeEnclosingScopes } from './cm/sticky-scroll.mjs';
import { indentGuidesExtension } from './cm/indent-guides.mjs';

function wordsMap(str) {
  const obj = {};
  for (const w of str.split(/\s+/)) {
    if (w) obj[w] = true;
  }
  return obj;
}

const phpMode = clike({
  name: 'php',
  keywords: wordsMap(
    'abstract and array as break callable case catch class clone const continue declare default do ' +
    'echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum eval exit extends ' +
    'final finally fn for foreach function global goto if implements include include_once instanceof ' +
    'insteadof interface isset list match namespace new or print private protected public readonly ' +
    'require require_once return static switch throw trait try unset use var while xor yield from'
  ),
  types: wordsMap('int float bool string array object callable iterable mixed void never self parent'),
  atoms: wordsMap('true false null TRUE FALSE NULL'),
  multiLineStrings: true
});

function normalizeLangName(extOrPath) {
  const s = String(extOrPath || '').trim().toLowerCase();
  const base = s.split('/').pop() || s;
  if (base === 'dockerfile' || base.startsWith('dockerfile.')) return 'dockerfile';
  if (base === 'makefile' || base === '.gitignore' || base === '.env.example' || base === '.env') return 'ini';
  const ext = base.includes('.') ? base.split('.').pop() : base;
  const alias = {
    mjs: 'javascript', cjs: 'javascript', js: 'javascript',
    mts: 'typescript', cts: 'typescript', ts: 'typescript',
    htm: 'html', scss: 'css', sass: 'css',
    py: 'python', rs: 'rust', rb: 'ruby', sh: 'bash', zsh: 'bash',
    yml: 'yaml', kt: 'kotlin', kts: 'kotlin', cs: 'csharp',
    h: 'c', hpp: 'cpp', cc: 'cpp', cxx: 'cpp', md: 'markdown'
  };
  return alias[ext] || ext || 'text';
}

function resolveLangExtension(extOrPath) {
  const s = String(extOrPath || '').trim().toLowerCase();
  const base = s.split('/').pop() || s;

  if (base === 'dockerfile' || base.startsWith('dockerfile.')) {
    return StreamLanguage.define(dockerFile);
  }
  if (base === 'makefile' || base === '.gitignore' || base === '.env.example' || base === '.env') {
    return StreamLanguage.define(properties);
  }

  const ext = base.includes('.') ? base.split('.').pop() : base;
  switch (ext) {
    case 'js':
    case 'mjs':
    case 'cjs':
    case 'javascript':
      return javascript();
    case 'jsx':
      return [javascript({ jsx: true }), jsxAutoCloseTags];
    case 'ts':
    case 'mts':
    case 'cts':
    case 'typescript':
      return javascript({ typescript: true });
    case 'tsx':
      return [javascript({ jsx: true, typescript: true }), jsxAutoCloseTags];
    case 'html':
    case 'htm':
    case 'vue':
    case 'svelte':
      return html({ autoCloseTags: true });
    case 'xml':
    case 'svg':
      return [StreamLanguage.define(xml), autoCloseTags];
    case 'css':
    case 'scss':
    case 'sass':
      return css();
    case 'json':
    case 'prettierrc':
    case 'eslintrc':
      return json();
    case 'md':
    case 'markdown':
      return markdown();
    case 'py':
    case 'python':
      return python();
    case 'sql':
      return sql();
    case 'c':
    case 'h':
      return StreamLanguage.define(c);
    case 'cpp':
    case 'hpp':
    case 'cc':
    case 'cxx':
      return StreamLanguage.define(cpp);
    case 'java':
      return StreamLanguage.define(java);
    case 'cs':
    case 'csharp':
      return StreamLanguage.define(csharp);
    case 'kt':
    case 'kts':
    case 'kotlin':
      return StreamLanguage.define(kotlin);
    case 'dart':
      return StreamLanguage.define(dart);
    case 'php':
      return StreamLanguage.define(phpMode);
    case 'go':
      return StreamLanguage.define(go);
    case 'rs':
    case 'rust':
      return StreamLanguage.define(rust);
    case 'rb':
    case 'ruby':
      return StreamLanguage.define(ruby);
    case 'lua':
      return StreamLanguage.define(lua);
    case 'swift':
      return StreamLanguage.define(swift);
    case 'sh':
    case 'bash':
    case 'zsh':
      return StreamLanguage.define(shell);
    case 'yaml':
    case 'yml':
      return StreamLanguage.define(yaml);
    case 'toml':
      return StreamLanguage.define(toml);
    case 'ini':
    case 'conf':
    case 'env':
    case 'properties':
      return StreamLanguage.define(properties);
    default:
      return [];
  }
}

const lightTheme = EditorView.theme({
  '&': {
    backgroundColor: '#ffffff',
    color: '#111827',
    height: '100%',
    '--cm-indent-guide-color': 'rgba(15, 23, 42, 0.11)'
  },
  '.cm-gutters': {
    backgroundColor: '#f7f7f9',
    color: '#6b7280',
    borderRight: '1px solid rgba(0, 0, 0, 0.09)'
  },
  '.cm-lineNumbers .cm-gutterElement': {
    color: '#6b7280',
    minWidth: '36px',
    padding: '0 8px 0 8px',
    textAlign: 'right'
  },
  '.cm-activeLineGutter': {
    backgroundColor: '#e8ebf5',
    color: '#111827',
    fontWeight: '600'
  },
  '.cm-activeLine': {
    backgroundColor: 'rgba(99, 102, 241, 0.07)'
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeft: '2px solid #4f46e5'
  }
}, { dark: false });

const darkBaseTheme = EditorView.theme({
  '&': {
    backgroundColor: '#141519',
    height: '100%',
    '--cm-indent-guide-color': 'rgba(148, 163, 184, 0.17)'
  },
  '.cm-gutters': {
    backgroundColor: '#16171d',
    color: '#7c8599',
    borderRight: '1px solid rgba(255, 255, 255, 0.08)'
  },
  '.cm-lineNumbers .cm-gutterElement': {
    color: '#7c8599',
    minWidth: '36px',
    padding: '0 8px 0 8px',
    textAlign: 'right'
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'rgba(99, 102, 241, 0.15)',
    color: '#e2e8f0',
    fontWeight: '600'
  },
  '.cm-activeLine': {
    backgroundColor: 'rgba(99, 102, 241, 0.08)'
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeft: '2px solid #a5b4fc'
  }
}, { dark: true });

function buildSizingTheme(fontSize) {
  return EditorView.theme({
    '&': { fontSize, fontFamily: 'var(--font-mono, monospace)', height: '100%' },
    '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--font-mono, monospace)', lineHeight: '1.55' },
    '.cm-content': { fontFamily: 'var(--font-mono, monospace)', padding: '6px 0' }
  });
}

function resolveDefinitionTarget(view, currentFilename, getLang, getProjectFiles) {
  const state = view.state;
  const pos = state.selection.main.head;
  const docText = state.doc.toString();
  const lang = getLang();
  const line = state.doc.lineAt(pos);
  const lineText = line.text;
  const projectFiles = typeof getProjectFiles === 'function' ? (getProjectFiles() || []) : [];

  // 1. Check relative file import / href / src at current line
  const pathMatch = lineText.match(/(?:import\s+[\s\S]*?\s+from\s+|require\s*\(\s*|src\s*=\s*|href\s*=\s*|url\(\s*)(["'])([^"']+)\1/);
  if (pathMatch) {
    const rawHref = pathMatch[2].split('?')[0].split('#')[0].trim();
    if (rawHref && !/^(https?:)?\/\/|^data:/i.test(rawHref)) {
      const baseDir = currentFilename.includes('/') ? currentFilename.slice(0, currentFilename.lastIndexOf('/')) : '';
      const rawParts = (rawHref.startsWith('/') ? rawHref.slice(1) : `${baseDir ? `${baseDir}/` : ''}${rawHref}`).split('/');
      const resolvedParts = [];
      for (const seg of rawParts) {
        if (!seg || seg === '.') continue;
        if (seg === '..') resolvedParts.pop();
        else resolvedParts.push(seg);
      }
      const norm = resolvedParts.join('/');
      const bare = rawHref.replace(/^\.\//, '').replace(/^\//, '');
      const hit = projectFiles.find((f) =>
        f.path === norm || f.path === bare || f.path === `${norm}.js` || f.path === `${norm}.ts` || f.path.endsWith(`/${bare}`)
      );
      if (hit) {
        return { path: hit.path, line: 1, col: 1, symbol: hit.path, kind: 'file' };
      }
    }
  }

  // 2. Check CSS custom property var(--name)
  const colOffset = pos - line.from;
  const leftPart = lineText.slice(0, colOffset);
  const rightPart = lineText.slice(colOffset);
  const varLeft = leftPart.match(/(--[A-Za-z0-9_-]*)$/)?.[1] || '';
  const varRight = rightPart.match(/^([A-Za-z0-9_-]*)/)?.[1] || '';
  const fullVar = `${varLeft}${varRight}`;
  if (fullVar.startsWith('--') && fullVar.length > 2) {
    const vars = extractCssVariablesMap(docText, projectFiles);
    const def = vars.get(fullVar);
    if (def) {
      return {
        path: def.filePath || currentFilename,
        line: def.line,
        col: 1,
        symbol: fullVar,
        kind: 'css-var'
      };
    }
  }

  // 3. Check identifier in active file, then across project files
  const ident = findIdentifierAtPos(state, pos);
  if (!ident) return null;
  const localSyms = extractDocumentFunctionsAndSymbols(docText, lang);
  const localHit = localSyms.find((s) => s.name === ident.name);
  if (localHit) {
    return {
      path: currentFilename,
      line: localHit.line,
      col: 1,
      symbol: localHit.name,
      kind: localHit.kind
    };
  }
  for (const f of projectFiles) {
    if (!f?.path || f.path === currentFilename) continue;
    const fLang = normalizeLangName(f.path);
    const syms = extractDocumentFunctionsAndSymbols(f.content || '', fLang);
    const hit = syms.find((s) => s.name === ident.name);
    if (hit) {
      return {
        path: f.path,
        line: hit.line,
        col: 1,
        symbol: hit.name,
        kind: hit.kind
      };
    }
  }
  return null;
}

function createEditor(container, options = {}) {
  const languageComp = new Compartment();
  const themeComp = new Compartment();
  const readOnlyComp = new Compartment();
  const wordWrapComp = new Compartment();
  const columnSelectComp = new Compartment();
  const sizingComp = new Compartment();
  const indentComp = new Compartment();
  const lineNumbersComp = new Compartment();
  const activeLineComp = new Compartment();
  const indentGuidesComp = new Compartment();

  let currentFilename = String(options.filename || options.language || 'index.html');
  let wordWrapEnabled = Boolean(options.wordWrap);
  let inlineSuggestEnabled = options.inlineSuggestions !== false;
  let columnSelectEnabled = Boolean(options.columnSelection);
  let minimapEnabled = options.minimap !== undefined ? Boolean(options.minimap) : false;
  let stickyScrollEnabled = options.stickyScroll !== false;
  let diagnosticsEnabled = options.diagnostics !== false;
  let lineNumbersEnabled = options.lineNumbers !== false;
  let activeLineEnabled = options.highlightActiveLine !== false;
  let indentGuidesEnabled = options.indentGuides !== false;
  let indentSize = Number(options.tabSize) === 4 ? 4 : 2;
  let customSnippets = Array.isArray(options.customSnippets) ? options.customSnippets : [];
  let fontSize = options.fontSize || '13px';

  const getLang = () => normalizeLangName(currentFilename);
  const getProjectSymbols = () => (typeof options.getProjectSymbols === 'function' ? options.getProjectSymbols() : []);
  const getProjectFiles = () => (typeof options.getProjectFiles === 'function' ? options.getProjectFiles() : []);
  const getActiveFilePath = () => currentFilename;

  const isDark = options.theme !== 'light';

  // Build wrapper structure inside container: [main column: stickyBar + view, side: minimap]
  container.innerHTML = '';
  const shellEl = document.createElement('div');
  shellEl.className = 'cm-workbench-host';
  const mainColEl = document.createElement('div');
  mainColEl.className = 'cm-workbench-main';
  shellEl.appendChild(mainColEl);
  container.appendChild(shellEl);

  const diagMod = diagnosticsExtension(
    getLang,
    (items) => {
      options.onDiagnostics?.(items);
    },
    () => diagnosticsEnabled
  );

  // Cross-file IntelliSense + Snippets + Keywords completion source
  const projectIntelliSenseSource = (context) => {
    const word = context.matchBefore(/[A-Za-z_$][A-Za-z0-9_$.]*/);
    if (!word && !context.explicit) return null;
    const from = word ? word.from : context.pos;
    const lang = getLang();
    const completionItems = [];
    const seen = new Set();

    const addOption = (item) => {
      const key = `${item.type || ''}:${item.label}`;
      if (seen.has(key)) return;
      seen.add(key);
      completionItems.push(item);
    };

    for (const snip of customSnippets) {
      if (!snip || !snip.trigger || !snip.body) continue;
      const snipLang = String(snip.lang || '*').toLowerCase();
      if (snipLang !== '*' && snipLang !== 'all' && snipLang !== lang) continue;
      addOption(
        snippetCompletion(snip.body, {
          label: snip.trigger,
          detail: snip.description || 'Custom Snippet',
          type: 'text',
          boost: 85
        })
      );
    }

    for (const snip of BUILTIN_SNIPPETS) {
      if (!snip.langs.includes(lang)) continue;
      addOption(
        snippetCompletion(snip.template, {
          label: snip.label,
          detail: snip.detail,
          type: 'keyword',
          boost: 75
        })
      );
    }

    const localSyms = extractDocumentFunctionsAndSymbols(context.state.doc.toString(), lang);
    for (const sym of localSyms) {
      addOption({
        label: sym.name,
        detail: sym.label,
        info: sym.doc || `Baris ${sym.line}`,
        type: sym.kind === 'class' || sym.kind === 'interface' ? 'class' : (sym.kind === 'function' ? 'function' : 'variable'),
        boost: 70
      });
    }

    const projSyms = getProjectSymbols() || [];
    for (const ps of projSyms) {
      if (!ps?.name) continue;
      addOption({
        label: ps.name,
        detail: `${ps.kind || 'symbol'} (${ps.file || 'project'})`,
        type: ps.kind === 'class' ? 'class' : (ps.kind === 'function' ? 'function' : 'variable'),
        boost: 55
      });
    }

    for (const [fnName, sig] of Object.entries(BUILTIN_SIGNATURES)) {
      addOption({
        label: fnName,
        detail: sig.label,
        info: sig.doc,
        type: 'function',
        boost: 40
      });
    }

    const kws = LANGUAGE_KEYWORDS[lang] || [];
    for (const kw of kws) {
      addOption({ label: kw, type: 'keyword', boost: 25 });
    }

    return {
      from,
      options: completionItems,
      validFor: /^[A-Za-z0-9_$.]*$/
    };
  };

  const triggerRenameSymbol = (viewArg) => {
    const targetView = viewArg || view;
    const ident = findIdentifierAtPos(targetView.state, targetView.state.selection.main.head);
    if (!ident) return false;
    if (typeof options.onRenameSymbol === 'function') {
      const occs = findSymbolOccurrences(targetView.state.doc.toString(), ident.name);
      options.onRenameSymbol({
        symbol: ident.name,
        line: ident.line,
        occurrencesCount: occs.length
      });
      return true;
    }
    return false;
  };

  const triggerGoToDefinition = (viewArg) => {
    const targetView = viewArg || view;
    const target = resolveDefinitionTarget(targetView, currentFilename, getLang, getProjectFiles);
    if (target && typeof options.onGoToDefinition === 'function') {
      options.onGoToDefinition(target);
      return true;
    }
    if (target && target.path === currentFilename) {
      api.goToLine(target.line, target.col);
      return true;
    }
    return false;
  };

  let minimapCtrl = null;
  let stickyCtrl = null;

  const ideKeymap = Prec.high(
    keymap.of([
      {
        key: 'Tab',
        run: (targetView) => {
          if (acceptCompletion(targetView)) return true;
          if (acceptInlineSuggestion(targetView)) return true;
          if (hasNextSnippetField(targetView.state) && nextSnippetField(targetView)) return true;
          if (tryExpandEmmet(targetView, getLang)) return true;
          return indentWithTab.run(targetView);
        }
      },
      {
        key: 'Shift-Tab',
        run: (targetView) => {
          if (hasPrevSnippetField(targetView.state) && prevSnippetField(targetView)) return true;
          return indentLess(targetView);
        }
      },
      {
        key: 'Escape',
        run: (targetView) => {
          closeActiveColorPicker();
          if (hasInlineSuggestion(targetView.state)) {
            return dismissInlineSuggestion(targetView);
          }
          return false;
        }
      },
      {
        key: 'Alt-z',
        run: () => {
          api.setWordWrap(!wordWrapEnabled);
          return true;
        }
      },
      {
        key: 'Shift-Alt-f',
        run: () => {
          api.formatDocument();
          return true;
        }
      },
      {
        key: 'F2',
        run: (targetView) => triggerRenameSymbol(targetView)
      },
      {
        key: 'F12',
        run: (targetView) => triggerGoToDefinition(targetView)
      },
      {
        key: 'Ctrl-d',
        mac: 'Cmd-d',
        run: selectNextOccurrence
      },
      {
        key: 'Ctrl-Shift-l',
        mac: 'Cmd-Shift-l',
        run: selectSelectionMatches
      },
      {
        key: 'Ctrl-Alt-ArrowUp',
        shift: addCursorAbove,
        run: addCursorAbove
      },
      {
        key: 'Ctrl-Alt-ArrowDown',
        run: addCursorBelow
      },
      {
        key: 'Shift-Alt-ArrowUp',
        run: addCursorAbove
      },
      {
        key: 'Shift-Alt-ArrowDown',
        run: addCursorBelow
      },
      {
        key: 'Ctrl-Shift-Space',
        run: (targetView) => {
          targetView.dispatch({ effects: forceSignatureHelpEffect.of(true) });
          return true;
        }
      }
    ])
  );

  const updateListener = EditorView.updateListener.of((update) => {
    if (update.docChanged && typeof options.onChange === 'function') {
      options.onChange(update.state.doc.toString());
    }
    if (update.docChanged || update.viewportChanged) {
      minimapCtrl?.notifyUpdate();
      stickyCtrl?.notifyUpdate();
    }
    if ((update.selectionSet || update.docChanged) && typeof options.onCursor === 'function') {
      const sel = update.state.selection;
      const head = sel.main.head;
      const line = update.state.doc.lineAt(head);
      const selectedChars = sel.ranges.reduce((sum, r) => sum + Math.abs(r.to - r.from), 0);
      options.onCursor({
        line: line.number,
        col: head - line.from + 1,
        cursors: sel.ranges.length,
        selectedChars,
        lang: getLang()
      });
    }
  });

  const buildActiveLineExt = () => (
    activeLineEnabled ? [highlightActiveLine(), highlightActiveLineGutter()] : []
  );

  const state = EditorState.create({
    doc: String(options.value || ''),
    extensions: [
      lineNumbersComp.of(lineNumbersEnabled ? lineNumbers() : []),
      activeLineComp.of(buildActiveLineExt()),
      foldGutter({ openText: '▾', closedText: '▸' }),
      ...diagMod.extensions,
      highlightSpecialChars(),
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      bracketMatching(),
      closeBrackets(),
      autocompletion({
        activateOnTyping: true,
        icons: true,
        closeOnBlur: true
      }),
      EditorView.clickAddsSelectionRange.of((e) => e.altKey && !e.ctrlKey && !e.metaKey),
      rectangularSelection(),
      crosshairCursor(),
      highlightSelectionMatches(),
      indentGuidesComp.of(indentGuidesEnabled ? indentGuidesExtension(() => indentSize) : []),
      EditorState.languageData.of(() => [
        { autocomplete: emmetCompletionSource(getLang) },
        { autocomplete: contextAwareCompletionSource(getLang, getProjectFiles, getActiveFilePath) },
        { autocomplete: projectIntelliSenseSource },
        { autocomplete: completeAnyWord }
      ]),
      autoRenameTagExtension(getLang),
      colorDecoratorsExtension(getLang, getProjectFiles),
      inlineSuggestionExtension({
        isEnabled: () => inlineSuggestEnabled,
        getLang,
        getProjectSymbols
      }),
      signatureHelpExtension(getLang, getProjectFiles),
      hoverInfoExtension(getLang, getProjectFiles, getActiveFilePath),
      search({ top: false }),
      indentComp.of([indentUnit.of(' '.repeat(indentSize)), EditorState.tabSize.of(indentSize)]),
      ideKeymap,
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...completionKeymap,
        ...lintKeymap
      ]),
      sizingComp.of(buildSizingTheme(fontSize)),
      languageComp.of(resolveLangExtension(currentFilename)),
      themeComp.of(isDark ? [oneDark, darkBaseTheme] : [lightTheme]),
      readOnlyComp.of(EditorState.readOnly.of(Boolean(options.readOnly))),
      wordWrapComp.of(wordWrapEnabled ? EditorView.lineWrapping : []),
      columnSelectComp.of(
        columnSelectEnabled
          ? rectangularSelection({ eventFilter: () => true })
          : []
      ),
      updateListener
    ]
  });

  const view = new EditorView({
    state,
    parent: mainColEl
  });

  stickyCtrl = createStickyScrollController(view, getLang, () => stickyScrollEnabled);
  mainColEl.insertBefore(stickyCtrl.dom, view.dom);

  minimapCtrl = createMinimapController(view, () => minimapEnabled);
  shellEl.appendChild(minimapCtrl.dom);

  // Ctrl+Click / Cmd+Click -> Go to Definition
  view.dom.addEventListener('click', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
      if (pos != null) {
        view.dispatch({ selection: { anchor: pos } });
        if (triggerGoToDefinition(view)) {
          e.preventDefault();
        }
      }
    }
  });

  // Right-click Context Menu Hook
  view.dom.addEventListener('contextmenu', (e) => {
    if (typeof options.onContextMenu === 'function') {
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
      if (pos != null) {
        const sel = view.state.selection.main;
        if (sel.empty || pos < sel.from || pos > sel.to) {
          view.dispatch({ selection: { anchor: pos } });
        }
      }
      options.onContextMenu(e, {
        hasSelection: !view.state.selection.main.empty,
        symbolAtCursor: api.getSymbolAtCursor(),
        canOpenColorPicker: false
      });
    }
  });

  const api = {
    view,
    getValue() {
      return view.state.doc.toString();
    },
    setValue(nextText, filename) {
      const targetText = String(nextText ?? '');
      const effects = [];
      if (filename !== undefined && String(filename || '') !== currentFilename) {
        currentFilename = String(filename || '');
        effects.push(languageComp.reconfigure(resolveLangExtension(currentFilename)));
      }
      const sameDoc = targetText === view.state.doc.toString();
      if (!sameDoc || effects.length > 0) {
        view.dispatch({
          changes: sameDoc ? undefined : { from: 0, to: view.state.doc.length, insert: targetText },
          effects
        });
      }
      setTimeout(() => {
        diagMod.refreshNow(view);
        minimapCtrl?.notifyUpdate();
        stickyCtrl?.notifyUpdate();
      }, 20);
    },
    setLanguage(filenameOrExt) {
      currentFilename = String(filenameOrExt || '');
      view.dispatch({
        effects: languageComp.reconfigure(resolveLangExtension(currentFilename))
      });
      diagMod.refreshNow(view);
    },
    setTheme(theme) {
      const dark = theme !== 'light';
      view.dispatch({
        effects: themeComp.reconfigure(dark ? [oneDark, darkBaseTheme] : [lightTheme])
      });
      minimapCtrl?.notifyUpdate();
    },
    setFontSize(pxSize) {
      fontSize = String(pxSize || '13px');
      view.dispatch({
        effects: sizingComp.reconfigure(buildSizingTheme(fontSize))
      });
    },
    setReadOnly(flag) {
      view.dispatch({
        effects: readOnlyComp.reconfigure(EditorState.readOnly.of(Boolean(flag)))
      });
    },
    setWordWrap(enabled) {
      wordWrapEnabled = Boolean(enabled);
      view.dispatch({
        effects: wordWrapComp.reconfigure(wordWrapEnabled ? EditorView.lineWrapping : [])
      });
      options.onFeatureChange?.({ wordWrap: wordWrapEnabled });
      return wordWrapEnabled;
    },
    getWordWrap() {
      return wordWrapEnabled;
    },
    setLineNumbersEnabled(enabled) {
      lineNumbersEnabled = Boolean(enabled);
      view.dispatch({
        effects: lineNumbersComp.reconfigure(lineNumbersEnabled ? lineNumbers() : [])
      });
      options.onFeatureChange?.({ lineNumbers: lineNumbersEnabled });
      return lineNumbersEnabled;
    },
    getLineNumbersEnabled() {
      return lineNumbersEnabled;
    },
    setHighlightActiveLine(enabled) {
      activeLineEnabled = Boolean(enabled);
      view.dispatch({
        effects: activeLineComp.reconfigure(buildActiveLineExt())
      });
      options.onFeatureChange?.({ highlightActiveLine: activeLineEnabled });
      return activeLineEnabled;
    },
    getHighlightActiveLine() {
      return activeLineEnabled;
    },
    setIndentGuidesEnabled(enabled) {
      indentGuidesEnabled = Boolean(enabled);
      view.dispatch({
        effects: indentGuidesComp.reconfigure(
          indentGuidesEnabled ? indentGuidesExtension(() => indentSize) : []
        )
      });
      options.onFeatureChange?.({ indentGuides: indentGuidesEnabled });
      return indentGuidesEnabled;
    },
    getIndentGuidesEnabled() {
      return indentGuidesEnabled;
    },
    setInlineSuggestions(enabled) {
      inlineSuggestEnabled = Boolean(enabled);
      if (!inlineSuggestEnabled) dismissInlineSuggestion(view);
      options.onFeatureChange?.({ inlineSuggestions: inlineSuggestEnabled });
      return inlineSuggestEnabled;
    },
    getInlineSuggestions() {
      return inlineSuggestEnabled;
    },
    setMinimapEnabled(enabled) {
      minimapEnabled = Boolean(enabled);
      minimapCtrl?.setEnabled(minimapEnabled);
      options.onFeatureChange?.({ minimap: minimapEnabled });
      return minimapEnabled;
    },
    getMinimapEnabled() {
      return minimapEnabled;
    },
    setStickyScrollEnabled(enabled) {
      stickyScrollEnabled = Boolean(enabled);
      stickyCtrl?.setEnabled(stickyScrollEnabled);
      options.onFeatureChange?.({ stickyScroll: stickyScrollEnabled });
      return stickyScrollEnabled;
    },
    getStickyScrollEnabled() {
      return stickyScrollEnabled;
    },
    setDiagnosticsEnabled(enabled) {
      diagnosticsEnabled = Boolean(enabled);
      diagMod.refreshNow(view);
      return diagnosticsEnabled;
    },
    getDiagnosticsEnabled() {
      return diagnosticsEnabled;
    },
    setIndentSize(size) {
      indentSize = Number(size) === 4 ? 4 : 2;
      const effects = [
        indentComp.reconfigure([
          indentUnit.of(' '.repeat(indentSize)),
          EditorState.tabSize.of(indentSize)
        ])
      ];
      if (indentGuidesEnabled) {
        effects.push(indentGuidesComp.reconfigure(indentGuidesExtension(() => indentSize)));
      }
      view.dispatch({ effects });
      return indentSize;
    },
    getIndentSize() {
      return indentSize;
    },
    setColumnSelectionMode(enabled) {
      columnSelectEnabled = Boolean(enabled);
      view.dispatch({
        effects: columnSelectComp.reconfigure(
          columnSelectEnabled ? rectangularSelection({ eventFilter: () => true }) : []
        )
      });
      options.onFeatureChange?.({ columnSelection: columnSelectEnabled });
      return columnSelectEnabled;
    },
    getColumnSelectionMode() {
      return columnSelectEnabled;
    },
    setCustomSnippets(list) {
      customSnippets = Array.isArray(list) ? list : [];
    },
    insertSnippet(templateOrCode) {
      const sel = view.state.selection.main;
      const line = view.state.doc.lineAt(sel.head);
      const indent = line.text.match(/^\s*/)?.[0] || '';
      const indented = String(templateOrCode || '')
        .split('\n')
        .map((ln, idx) => (idx === 0 ? ln : `${indent}${ln}`))
        .join('\n');
      const applySnip = snippet(indented);
      applySnip(view, { label: 'snippet' }, sel.from, sel.to);
      view.focus();
    },
    openSearch(searchOpts = {}) {
      openSearchPanel(view);
      if (searchOpts.regex !== undefined) {
        const cur = getSearchQuery(view.state);
        view.dispatch({
          effects: setSearchQuery.of(
            new SearchQuery({
              search: cur.search,
              replace: cur.replace,
              caseSensitive: cur.caseSensitive,
              wholeWord: cur.wholeWord,
              regexp: Boolean(searchOpts.regex)
            })
          )
        });
      }
      if (searchOpts.replace) {
        setTimeout(() => {
          const rep = view.dom.querySelector('.cm-search input[name="replace"]');
          rep?.focus();
        }, 15);
      }
      view.focus();
    },
    formatDocument() {
      const docStr = view.state.doc.toString();
      const res = formatCode(docStr, getLang(), ' '.repeat(indentSize));
      if (!res.ok) return res;
      if (res.formatted !== docStr) {
        view.dispatch({
          changes: { from: 0, to: docStr.length, insert: res.formatted }
        });
      }
      return { ok: true, changed: res.formatted !== docStr };
    },
    formatSelection() {
      const sel = view.state.selection.main;
      if (sel.empty) return api.formatDocument();
      const slice = view.state.doc.sliceString(sel.from, sel.to);
      const res = formatCode(slice, getLang(), ' '.repeat(indentSize));
      if (!res.ok) return res;
      const clean = res.formatted.replace(/\n$/, '');
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: clean }
      });
      return { ok: true, changed: clean !== slice };
    },
    foldAllCode() {
      foldAll(view);
      view.focus();
    },
    unfoldAllCode() {
      unfoldAll(view);
      view.focus();
    },
    toggleCommentLine() {
      toggleComment(view);
      view.focus();
    },
    goToLine(lineNumber, colNumber = 1) {
      const doc = view.state.doc;
      const ln = Math.min(Math.max(1, Number(lineNumber) || 1), doc.lines);
      const lineObj = doc.line(ln);
      const colOffset = Math.max(0, Math.min(lineObj.length, (Number(colNumber) || 1) - 1));
      const anchor = lineObj.from + colOffset;
      view.dispatch({
        selection: { anchor },
        scrollIntoView: true
      });
      view.focus();
      return { line: ln, col: colOffset + 1 };
    },
    getCursorPos() {
      const head = view.state.selection.main.head;
      const line = view.state.doc.lineAt(head);
      return { line: line.number, col: head - line.from + 1 };
    },
    getDocumentSymbols() {
      return extractDocumentFunctionsAndSymbols(view.state.doc.toString(), getLang());
    },
    getActiveScopeBreadcrumbs() {
      const head = view.state.selection.main.head;
      const ln = view.state.doc.lineAt(head).number;
      return computeEnclosingScopes(view.state.doc, ln, getLang());
    },
    goToDefinition() {
      return triggerGoToDefinition(view);
    },
    openColorPicker() {
      return openColorPickerAtCursor(view, getLang, getProjectFiles);
    },
    getDiagnostics() {
      return diagMod.getDiagnostics(view.state);
    },
    refreshDiagnostics() {
      return diagMod.refreshNow(view);
    },
    getBuiltinSnippets() {
      return BUILTIN_SNIPPETS.slice();
    },
    getSymbolAtCursor() {
      const ident = findIdentifierAtPos(view.state, view.state.selection.main.head);
      if (!ident) return null;
      const occs = findSymbolOccurrences(view.state.doc.toString(), ident.name);
      return { symbol: ident.name, line: ident.line, occurrencesCount: occs.length };
    },
    renameSymbolInActiveDoc(oldName, newName) {
      const occs = findSymbolOccurrences(view.state.doc.toString(), oldName);
      if (!occs.length) return 0;
      view.dispatch({
        changes: occs.map((o) => ({ from: o.from, to: o.to, insert: newName }))
      });
      return occs.length;
    },
    triggerRenameSymbol() {
      return triggerRenameSymbol(view);
    },
    selectNextMatch() {
      selectNextOccurrence(view);
      view.focus();
    },
    addCursorBelowLine() {
      addCursorBelow(view);
      view.focus();
    },
    focus() {
      view.focus();
    },
    destroy() {
      closeActiveColorPicker();
      stickyCtrl?.destroy();
      minimapCtrl?.destroy();
      view.destroy();
    }
  };

  return api;
}

window.OcongCodeMirror = {
  createEditor,
  resolveLangExtension,
  findSymbolOccurrences,
  normalizeLangName,
  formatCode,
  runStaticDiagnostics,
  parseCssColor,
  formatCssColor,
  extractDocumentFunctionsAndSymbols,
  zipUtils: {
    WORKSPACE_MAX_FILE_BYTES,
    WORKSPACE_MAX_FILES_PER_PROJECT,
    WORKSPACE_MAX_ZIP_BYTES,
    WORKSPACE_ZIP_MAX_EXTRACTED_BYTES,
    WORKSPACE_ZIP_CHUNK_BYTES,
    normalizeFolderPath,
    normalizeProjectPath,
    detectLanguageFromPath,
    parseZipEocdAndCdLocator,
    inspectZipCentralDirectory
  }
};
