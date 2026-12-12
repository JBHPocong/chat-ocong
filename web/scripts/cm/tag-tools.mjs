import { Annotation, EditorState } from '@codemirror/state';

export const autoRenameAnnotation = Annotation.define();

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

const TAG_LANGS = new Set(['html', 'htm', 'xml', 'svg', 'vue', 'svelte', 'jsx', 'tsx']);

function findMatchingClosingTag(docText, openEndPos, tagName) {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tagRe = new RegExp(`<(\\/)?(${escaped})(?=[\\s/>])[^>]*>`, 'gi');
  tagRe.lastIndex = openEndPos;
  let depth = 1;
  let m;
  while ((m = tagRe.exec(docText)) !== null) {
    const full = m[0];
    const isClose = Boolean(m[1]);
    const isSelfClosing = full.endsWith('/>');
    if (isSelfClosing) continue;
    if (isClose) {
      depth--;
      if (depth === 0) {
        const nameStart = m.index + 2;
        return { from: nameStart, to: nameStart + m[2].length };
      }
    } else {
      depth++;
    }
  }
  return null;
}

function findMatchingOpeningTag(docText, closeStartPos, tagName) {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tagRe = new RegExp(`<(\\/)?(${escaped})(?=[\\s/>])[^>]*>`, 'gi');
  const matches = [];
  let m;
  while ((m = tagRe.exec(docText)) !== null) {
    if (m.index >= closeStartPos) break;
    matches.push({
      index: m.index,
      name: m[2],
      isClose: Boolean(m[1]),
      isSelfClosing: m[0].endsWith('/>')
    });
  }
  let depth = 1;
  for (let i = matches.length - 1; i >= 0; i--) {
    const item = matches[i];
    if (item.isSelfClosing) continue;
    if (item.isClose) {
      depth++;
    } else {
      depth--;
      if (depth === 0) {
        const nameStart = item.index + 1;
        return { from: nameStart, to: nameStart + item.name.length };
      }
    }
  }
  return null;
}

export function autoRenameTagExtension(getLang) {
  return EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || tr.annotation(autoRenameAnnotation)) return tr;
    if (!TAG_LANGS.has(getLang())) return tr;
    if (tr.newSelection.ranges.length !== 1 || !tr.newSelection.main.empty) return tr;

    // Only react to single contiguous edit
    let editCount = 0;
    let editFromA = -1;
    let editToA = -1;
    tr.changes.iterChanges((fromA, toA) => {
      editCount++;
      editFromA = fromA;
      editToA = toA;
    });
    if (editCount !== 1) return tr;

    const oldDoc = tr.startState.doc.toString();
    const newDoc = tr.newDoc.toString();
    const cursorPos = tr.newSelection.main.head;

    // Inspect tag around cursor in oldDoc & newDoc
    const scanStart = Math.max(0, editFromA - 80);
    const oldLeft = oldDoc.slice(scanStart, editFromA);
    const openMatchOld = oldLeft.match(/<(\/)?([a-zA-Z][a-zA-Z0-9.:_-]*)$/);
    const emptyTagOld = oldLeft.match(/<(\/)?$/);
    if (!openMatchOld && !emptyTagOld) return tr;

    const newLeft = newDoc.slice(Math.max(0, cursorPos - 80), cursorPos);
    const newRight = newDoc.slice(cursorPos, Math.min(newDoc.length, cursorPos + 80));
    const leftTagPart = newLeft.match(/<(\/)?([a-zA-Z0-9.:_-]*)$/);
    if (!leftTagPart) return tr;

    const rightTagPart = newRight.match(/^([a-zA-Z0-9.:_-]*)(?=[\s/>])/);
    const rightTail = rightTagPart ? rightTagPart[1] : '';
    const isClosingEdit = Boolean(leftTagPart[1]);
    const newTagName = `${leftTagPart[2]}${rightTail}`;
    if (!newTagName || !/^[a-zA-Z][a-zA-Z0-9.:_-]*$/.test(newTagName)) return tr;

    // Reconstruct old tag name around editFromA..editToA
    const oldTagLeft = oldDoc.slice(Math.max(0, editFromA - 80), editFromA).match(/<(\/)?([a-zA-Z0-9.:_-]*)$/);
    if (!oldTagLeft) return tr;
    const oldRightPart = oldDoc.slice(editFromA, Math.min(oldDoc.length, editToA + 80)).match(/^([a-zA-Z0-9.:_-]*)(?=[\s/>])/);
    const oldTagName = `${oldTagLeft[2]}${oldRightPart ? oldRightPart[1] : ''}`;
    if (!oldTagName || oldTagName === newTagName || VOID_TAGS.has(oldTagName.toLowerCase())) {
      return tr;
    }

    const oldTagStart = editFromA - oldTagLeft[0].length;
    if (isClosingEdit) {
      const pair = findMatchingOpeningTag(oldDoc, oldTagStart, oldTagName);
      if (!pair) return tr;
      return [
        tr,
        {
          changes: { from: pair.from, to: pair.to, insert: newTagName },
          annotations: autoRenameAnnotation.of(true)
        }
      ];
    } else {
      const gtIdx = oldDoc.indexOf('>', editToA);
      if (gtIdx < 0 || oldDoc[gtIdx - 1] === '/') return tr;
      const pair = findMatchingClosingTag(oldDoc, gtIdx + 1, oldTagName);
      if (!pair) return tr;
      return [
        tr,
        {
          changes: { from: pair.from, to: pair.to, insert: newTagName },
          annotations: autoRenameAnnotation.of(true)
        }
      ];
    }
  });
}

export function findIdentifierAtPos(state, pos) {
  const line = state.doc.lineAt(pos);
  const offset = pos - line.from;
  const text = line.text;
  const isIdentChar = (ch) => /[A-Za-z0-9_$]/.test(ch);

  let start = offset;
  let end = offset;
  if (start > 0 && !isIdentChar(text[start] || '') && isIdentChar(text[start - 1])) {
    start--;
    end = start;
  }
  if (!isIdentChar(text[start] || '')) return null;
  while (start > 0 && isIdentChar(text[start - 1])) start--;
  while (end < text.length && isIdentChar(text[end])) end++;
  const name = text.slice(start, end);
  if (!name || /^\d/.test(name)) return null;
  return {
    name,
    from: line.from + start,
    to: line.from + end,
    line: line.number
  };
}

export function findSymbolOccurrences(docText, symbolName) {
  const escaped = String(symbolName || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!escaped) return [];
  const re = new RegExp(`(?<![A-Za-z0-9_$])${escaped}(?![A-Za-z0-9_$])`, 'g');
  const occurrences = [];
  let m;
  while ((m = re.exec(docText)) !== null) {
    occurrences.push({ from: m.index, to: m.index + symbolName.length });
  }
  return occurrences;
}
