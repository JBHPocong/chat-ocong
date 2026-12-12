import { StateEffect, StateField } from '@codemirror/state';
import { hoverTooltip, showTooltip } from '@codemirror/view';
import {
  BUILTIN_SIGNATURES,
  HOVER_DOCS,
  extractDocumentFunctionsAndSymbols
} from './intellisense-data.mjs';
import { findIdentifierAtPos } from './tag-tools.mjs';

export const forceSignatureHelpEffect = StateEffect.define();

function analyzeCallSite(docText, pos) {
  const startScan = Math.max(0, pos - 600);
  const slice = docText.slice(startScan, pos);
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  let commaCount = 0;
  let inQuote = '';

  for (let i = slice.length - 1; i >= 0; i--) {
    const ch = slice[i];
    const prev = i > 0 ? slice[i - 1] : '';
    if (inQuote) {
      if (ch === inQuote && prev !== '\\') inQuote = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inQuote = ch;
      continue;
    }
    if (ch === ')') depthParen++;
    else if (ch === ']') depthBracket++;
    else if (ch === '}') depthBrace++;
    else if (ch === '[') {
      if (depthBracket > 0) depthBracket--;
    } else if (ch === '{') {
      if (depthBrace > 0) depthBrace--;
    } else if (ch === ',' && depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
      commaCount++;
    } else if (ch === '(') {
      if (depthParen > 0) {
        depthParen--;
      } else {
        const beforeParen = slice.slice(0, i).trimEnd();
        const fnMatch = beforeParen.match(/([A-Za-z_$][A-Za-z0-9_$.]*)$/);
        if (!fnMatch) return null;
        return {
          callPos: startScan + i,
          fnName: fnMatch[1],
          activeParam: commaCount
        };
      }
    }
  }
  return null;
}

function resolveSignatureInfo(fnName, state, lang, getProjectFiles) {
  if (BUILTIN_SIGNATURES[fnName]) return BUILTIN_SIGNATURES[fnName];
  const tail = fnName.includes('.') ? fnName.split('.').pop() : fnName;
  if (BUILTIN_SIGNATURES[tail]) return BUILTIN_SIGNATURES[tail];

  const localSyms = extractDocumentFunctionsAndSymbols(state.doc.toString(), lang);
  const localMatch = localSyms.find((s) => s.name === tail && (s.kind === 'function' || s.kind === 'method'));
  if (localMatch) {
    return {
      label: localMatch.label,
      params: localMatch.params,
      doc: localMatch.doc || `Fungsi lokal (baris ${localMatch.line})`
    };
  }

  if (typeof getProjectFiles === 'function') {
    const files = getProjectFiles() || [];
    for (const f of files) {
      const fSyms = extractDocumentFunctionsAndSymbols(f.content || '', lang);
      const found = fSyms.find((s) => s.name === tail && (s.kind === 'function' || s.kind === 'method'));
      if (found) {
        return {
          label: found.label,
          params: found.params,
          doc: found.doc || `Didefinisikan di ${f.path}:${found.line}`
        };
      }
    }
  }
  return null;
}

function buildSignatureTooltip(state, getLang, getProjectFiles) {
  const sel = state.selection.main;
  if (!sel.empty) return null;
  const call = analyzeCallSite(state.doc.toString(), sel.head);
  if (!call) return null;

  const info = resolveSignatureInfo(call.fnName, state, getLang(), getProjectFiles);
  if (!info || !info.params || info.params.length === 0) return null;

  return {
    pos: call.callPos,
    above: true,
    strictSide: true,
    arrow: true,
    create() {
      const dom = document.createElement('div');
      dom.className = 'cm-signature-tooltip';

      const sigRow = document.createElement('div');
      sigRow.className = 'cm-sig-row';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'cm-sig-fn';
      nameSpan.textContent = `${call.fnName}(`;
      sigRow.appendChild(nameSpan);

      info.params.forEach((p, idx) => {
        if (idx > 0) sigRow.appendChild(document.createTextNode(', '));
        const pSpan = document.createElement('span');
        pSpan.className = idx === Math.min(call.activeParam, info.params.length - 1) ? 'cm-sig-active-param' : 'cm-sig-param';
        pSpan.textContent = p;
        sigRow.appendChild(pSpan);
      });
      sigRow.appendChild(document.createTextNode(')'));
      dom.appendChild(sigRow);

      if (info.doc) {
        const docRow = document.createElement('div');
        docRow.className = 'cm-sig-doc';
        docRow.textContent = info.doc;
        dom.appendChild(docRow);
      }
      return { dom };
    }
  };
}

export function signatureHelpExtension(getLang, getProjectFiles) {
  return StateField.define({
    create(state) {
      return buildSignatureTooltip(state, getLang, getProjectFiles);
    },
    update(val, tr) {
      const forced = tr.effects.some((e) => e.is(forceSignatureHelpEffect));
      if (!tr.docChanged && !tr.selection && !forced) return val;
      return buildSignatureTooltip(tr.state, getLang, getProjectFiles);
    },
    provide: (f) => showTooltip.from(f)
  });
}

export function hoverInfoExtension(getLang, getProjectFiles, getActivePath) {
  return hoverTooltip((view, pos) => {
    const ident = findIdentifierAtPos(view.state, pos);
    if (!ident) return null;

    const lineText = view.state.doc.lineAt(pos).text;
    const beforeChar = lineText.slice(0, ident.from - view.state.doc.lineAt(pos).from);
    const dottedMatch = `${beforeChar}${ident.name}`.match(/([A-Za-z_$][A-Za-z0-9_$]*\.[A-Za-z_$][A-Za-z0-9_$]*)$/);
    const lookupKey = dottedMatch ? dottedMatch[1] : ident.name;

    let entry = null;
    const localSyms = extractDocumentFunctionsAndSymbols(view.state.doc.toString(), getLang());
    const localHit = localSyms.find((s) => s.name === ident.name);
    if (localHit) {
      entry = {
        kind: localHit.kind,
        sig: localHit.label,
        doc: localHit.doc || `Didefinisikan di ${getActivePath?.() || 'file ini'} baris ${localHit.line}.`
      };
    } else if (BUILTIN_SIGNATURES[lookupKey] || BUILTIN_SIGNATURES[ident.name]) {
      const b = BUILTIN_SIGNATURES[lookupKey] || BUILTIN_SIGNATURES[ident.name];
      entry = { kind: 'API / Function', sig: b.label, doc: b.doc };
    } else if (HOVER_DOCS[ident.name]) {
      entry = HOVER_DOCS[ident.name];
    } else if (typeof getProjectFiles === 'function') {
      const files = getProjectFiles() || [];
      for (const f of files) {
        const syms = extractDocumentFunctionsAndSymbols(f.content || '', getLang());
        const hit = syms.find((s) => s.name === ident.name);
        if (hit) {
          entry = {
            kind: `${hit.kind} (project)`,
            sig: hit.label,
            doc: hit.doc || `Didefinisikan di ${f.path}:${hit.line}`
          };
          break;
        }
      }
    }

    if (!entry) return null;
    return {
      pos: ident.from,
      end: ident.to,
      above: true,
      create() {
        const dom = document.createElement('div');
        dom.className = 'cm-hover-tooltip';

        const header = document.createElement('div');
        header.className = 'cm-hover-head';
        const kindBadge = document.createElement('span');
        kindBadge.className = 'cm-hover-kind';
        kindBadge.textContent = entry.kind || 'symbol';
        const sigCode = document.createElement('code');
        sigCode.className = 'cm-hover-sig';
        sigCode.textContent = entry.sig || ident.name;
        header.appendChild(kindBadge);
        header.appendChild(sigCode);
        dom.appendChild(header);

        if (entry.doc) {
          const desc = document.createElement('div');
          desc.className = 'cm-hover-doc';
          desc.textContent = entry.doc;
          dom.appendChild(desc);
        }
        return { dom };
      }
    };
  }, { hoverTime: 260 });
}
