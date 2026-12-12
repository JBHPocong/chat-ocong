import { snippetCompletion } from '@codemirror/autocomplete';
import {
  CSS_PROPERTIES,
  HTML_TAGS,
  HTML_GLOBAL_ATTRS,
  HTML_ATTR_VALUES
} from './intellisense-data.mjs';
import { CSS_NAMED_COLORS, extractCssVariablesMap } from './color-picker.mjs';

function normalizeRelSuggestion(fromFilePath, targetFilePath) {
  const fromParts = String(fromFilePath || '').split('/').filter(Boolean);
  fromParts.pop(); // drop current file name
  const toParts = String(targetFilePath || '').split('/').filter(Boolean);
  let i = 0;
  while (i < fromParts.length && i < toParts.length && fromParts[i] === toParts[i]) {
    i++;
  }
  const ups = new Array(fromParts.length - i).fill('..');
  const rest = toParts.slice(i);
  const rel = [...ups, ...rest].join('/');
  return rel.startsWith('.') ? rel : `./${rel}`;
}

export function contextAwareCompletionSource(getLang, getProjectFiles, getActiveFilePath) {
  return (context) => {
    const lang = getLang();
    const docText = context.state.doc.toString();
    const line = context.state.doc.lineAt(context.pos);
    const beforeLine = line.text.slice(0, context.pos - line.from);

    // 1. Relative file path completion inside import/require/src/href/url(...)
    const importPathMatch = beforeLine.match(/(?:import\s+[\s\S]*?\s+from\s+|import\s+|require\s*\(\s*|src\s*=\s*|href\s*=\s*|url\(\s*)(["'])([^"']*)$/);
    if (importPathMatch && typeof getProjectFiles === 'function') {
      const files = getProjectFiles() || [];
      const activePath = getActiveFilePath ? getActiveFilePath() : '';
      const typed = importPathMatch[2] || '';
      const from = context.pos - typed.length;
      const options = [];
      for (const f of files) {
        if (!f?.path || f.path === activePath) continue;
        const rel = normalizeRelSuggestion(activePath, f.path);
        options.push({
          label: rel,
          detail: f.path,
          type: 'text',
          boost: 92
        });
        if (!rel.startsWith('../')) {
          options.push({
            label: f.path,
            detail: 'project root path',
            type: 'text',
            boost: 70
          });
        }
      }
      if (options.length > 0) {
        return { from, options, validFor: /^[^"']*$/ };
      }
    }

    // 2. CSS / SCSS context completion (properties, values, CSS variables, named colors)
    if (['css', 'scss', 'sass'].includes(lang)) {
      const varCallMatch = beforeLine.match(/var\(\s*(--[A-Za-z0-9_-]*)$/);
      if (varCallMatch) {
        const varMap = extractCssVariablesMap(docText, getProjectFiles ? getProjectFiles() : []);
        const from = context.pos - varCallMatch[1].length;
        const options = Array.from(varMap.values()).map((v) => ({
          label: v.name,
          detail: v.rawVal,
          type: 'variable',
          boost: 95
        }));
        if (options.length > 0) {
          return { from, options, validFor: /^--[A-Za-z0-9_-]*$/ };
        }
      }

      // Property value after colon (e.g. "display: f" or "color: ")
      const valMatch = beforeLine.match(/^\s*([a-zA-Z-]+)\s*:\s*([^;{]*)$/);
      if (valMatch) {
        const propName = valMatch[1].toLowerCase();
        const rhs = valMatch[2];
        const wordM = rhs.match(/([A-Za-z0-9_#-]*)$/);
        const token = wordM ? wordM[1] : '';
        if (!token && !context.explicit) return null;
        const from = context.pos - token.length;
        const options = [];
        const propDef = CSS_PROPERTIES[propName];
        if (propDef) {
          propDef.values.forEach((v, idx) => {
            options.push({
              label: v,
              detail: propName,
              type: 'constant',
              boost: 90 - idx
            });
          });
        }
        if (/color|background|border|outline|fill|stroke|shadow/.test(propName)) {
          options.push({
            label: 'var(--)',
            detail: 'CSS Custom Property',
            type: 'variable',
            boost: 82
          });
          Object.keys(CSS_NAMED_COLORS).forEach((name) => {
            options.push({
              label: name,
              detail: CSS_NAMED_COLORS[name],
              type: 'constant',
              boost: 45
            });
          });
        }
        if (options.length > 0) {
          return { from, options, validFor: /^[A-Za-z0-9_#-]*$/ };
        }
      }

      // Property name inside a rule block (or --custom-property)
      const propMatch = beforeLine.match(/^\s*([a-zA-Z-]{1,32})$/);
      if (propMatch || context.explicit) {
        const prefix = propMatch ? propMatch[1] : '';
        const from = context.pos - prefix.length;
        const options = Object.entries(CSS_PROPERTIES).map(([prop, info]) =>
          snippetCompletion(`${prop}: \${1:${info.values[0] || ''}};`, {
            label: prop,
            detail: info.values.slice(0, 3).join(' | '),
            info: info.doc,
            type: 'property',
            boost: 80
          })
        );
        return { from, options, validFor: /^[a-zA-Z-]*$/ };
      }
    }

    // 3. HTML / JSX / Vue / Svelte tag & attribute completion
    if (['html', 'htm', 'vue', 'svelte', 'jsx', 'tsx'].includes(lang)) {
      // Tag name after `<`
      const tagOpenM = beforeLine.match(/<([a-zA-Z0-9-]*)$/);
      if (tagOpenM) {
        const from = context.pos - tagOpenM[1].length;
        const options = Object.entries(HTML_TAGS).map(([tag, info]) => ({
          label: tag,
          detail: `<${tag}>`,
          info: info.doc,
          type: 'type',
          boost: 85
        }));
        return { from, options, validFor: /^[a-zA-Z0-9-]*$/ };
      }

      // Attribute value inside `attr="...`
      const attrValM = beforeLine.match(/\b([a-zA-Z-]+)\s*=\s*["']([^"']*)$/);
      if (attrValM) {
        const attrName = attrValM[1].toLowerCase();
        const vals = HTML_ATTR_VALUES[attrName];
        if (vals && vals.length > 0) {
          const from = context.pos - attrValM[2].length;
          return {
            from,
            options: vals.map((v, i) => ({
              label: v,
              detail: `${attrName} value`,
              type: 'enum',
              boost: 90 - i
            })),
            validFor: /^[a-zA-Z0-9_/-]*$/
          };
        }
      }

      // Attribute name inside `<tagName ...`
      const insideTagM = beforeLine.match(/<([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*\s+([a-zA-Z-]*)$/);
      if (insideTagM) {
        const tagName = insideTagM[1].toLowerCase();
        const typedAttr = insideTagM[2] || '';
        if (!typedAttr && !context.explicit) return null;
        const from = context.pos - typedAttr.length;
        const tagSpecific = HTML_TAGS[tagName]?.attrs || [];
        const combined = Array.from(new Set([...tagSpecific, ...HTML_GLOBAL_ATTRS]));
        const options = combined.map((attr, idx) =>
          snippetCompletion(attr.endsWith('-') ? `${attr}\${1:name}="\${2}"` : `${attr}="\${1}"`, {
            label: attr,
            detail: `<${tagName}> attribute`,
            type: 'property',
            boost: idx < tagSpecific.length ? 88 : 65
          })
        );
        return { from, options, validFor: /^[a-zA-Z-]*$/ };
      }
    }

    return null;
  };
}
