import { RangeSetBuilder } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view';

export function computeIndentInfo(lineText, tabSize = 2) {
  const safeTab = Number(tabSize) === 4 ? 4 : 2;
  const text = String(lineText || '');
  let cols = 0;
  let hasContent = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ' ') {
      cols += 1;
    } else if (ch === '\t') {
      cols += safeTab;
    } else {
      hasContent = true;
      break;
    }
  }
  return { cols, hasContent, levels: Math.min(16, Math.floor(cols / safeTab)) };
}

function buildIndentGuideDecorations(view, getIndentSize) {
  const builder = new RangeSetBuilder();
  const indentSize = Number(typeof getIndentSize === 'function' ? getIndentSize() : 2) === 4 ? 4 : 2;
  const doc = view.state.doc;
  const seenLines = new Set();

  for (const { from, to } of view.visibleRanges) {
    const startLine = doc.lineAt(from).number;
    const endLine = doc.lineAt(to).number;
    let prevLevels = 0;

    // Seed prevLevels from nearest preceding non-empty line if visible slice starts mid-block
    if (startLine > 1) {
      for (let probe = startLine - 1; probe >= Math.max(1, startLine - 20); probe--) {
        const info = computeIndentInfo(doc.line(probe).text, indentSize);
        if (info.hasContent) {
          prevLevels = info.levels;
          break;
        }
      }
    }

    for (let ln = startLine; ln <= endLine; ln++) {
      if (seenLines.has(ln)) continue;
      seenLines.add(ln);

      const lineObj = doc.line(ln);
      const info = computeIndentInfo(lineObj.text, indentSize);
      let levels = info.levels;
      if (!info.hasContent) {
        levels = prevLevels;
      } else {
        prevLevels = levels;
      }

      if (levels > 0) {
        const stopWidth = levels === 1
          ? '1px'
          : `calc(${(levels - 1) * indentSize}ch + 1px)`;
        builder.add(
          lineObj.from,
          lineObj.from,
          Decoration.line({
            class: 'cm-has-indent-guide',
            attributes: {
              style: `--cm-ig-size:${indentSize}ch;--cm-ig-stops:${stopWidth};`
            }
          })
        );
      }
    }
  }

  return builder.finish();
}

export function indentGuidesExtension(getIndentSize = () => 2) {
  return ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = buildIndentGuideDecorations(view, getIndentSize);
      }
      update(update) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = buildIndentGuideDecorations(update.view, getIndentSize);
        }
      }
    },
    {
      decorations: (v) => v.decorations
    }
  );
}
