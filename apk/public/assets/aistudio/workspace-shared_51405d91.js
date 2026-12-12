// Shared pure-JS Workspace, Codebase Intelligence, Patch Validation & ZIP utilities
// Compatible with both Node.js (Express) and Cloudflare Workers (ESM).

export const WORKSPACE_MAX_FILE_BYTES = 512 * 1024;
export const WORKSPACE_MAX_FILES_PER_PROJECT = 120;
export const WORKSPACE_MAX_PATCH_FILES = 25;
export const WORKSPACE_DEFAULT_CHAR_BUDGET = 24000;
export const MAX_AGENT_ITERATIONS = 6;

export const WORKSPACE_ALLOWED_EXTENSIONS = new Set([
  'html', 'htm', 'css', 'scss', 'sass', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx',
  'vue', 'svelte', 'json', 'md', 'markdown', 'txt', 'xml', 'svg', 'py', 'php',
  'c', 'h', 'cpp', 'hpp', 'cc', 'cxx', 'java', 'cs', 'kt', 'kts', 'dart',
  'go', 'rs', 'rb', 'lua', 'swift', 'sql', 'yaml', 'yml', 'toml', 'sh', 'bash', 'zsh',
  'log', 'ini', 'conf', 'env', 'properties'
]);

const ALLOWED_SPECIAL_FILENAMES = new Set([
  'dockerfile', 'makefile', 'readme', 'license', '.gitignore', '.env.example', '.prettierrc', '.eslintrc'
]);

const FORBIDDEN_PATH_SEGMENTS = new Set([
  '.git', 'node_modules', 'dist', 'build', '.next', '.nuxt', '__pycache__', '.venv', 'vendor', 'target'
]);

export function normalizeProjectPath(rawPath) {
  let p = String(rawPath || '').trim();
  if (!p) return null;
  if (p.includes('\0') || /[\x00-\x1f\x7f]/.test(p)) return null;
  if (p.includes('\\')) return null;
  if (p.startsWith('/') || p.endsWith('/')) return null;
  p = p.replace(/\/+/g, '/');
  if (p.length > 180) return null;

  const segments = p.split('/');
  if (segments.length === 0 || segments.length > 8) return null;

  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || seg.includes('..')) return null;
    if (FORBIDDEN_PATH_SEGMENTS.has(seg.toLowerCase())) return null;
    if (/^\.env(\..+)?$/i.test(seg) && seg.toLowerCase() !== '.env.example') return null;
  }

  const filename = segments[segments.length - 1];
  const lowerName = filename.toLowerCase();
  if (ALLOWED_SPECIAL_FILENAMES.has(lowerName)) {
    return segments.join('/');
  }

  const dotIdx = filename.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === filename.length - 1) return null;
  const ext = filename.slice(dotIdx + 1).toLowerCase();
  if (!WORKSPACE_ALLOWED_EXTENSIONS.has(ext)) return null;

  return segments.join('/');
}

export function detectLanguageFromPath(filePath) {
  const lower = String(filePath || '').toLowerCase();
  const base = lower.split('/').pop() || '';
  if (base === 'dockerfile' || base.startsWith('dockerfile.')) return 'dockerfile';
  if (base === 'makefile') return 'makefile';
  const ext = base.includes('.') ? base.split('.').pop() : '';
  const map = {
    js: 'javascript', mjs: 'javascript', cjs: 'javascript',
    jsx: 'jsx', ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx',
    html: 'html', htm: 'html', vue: 'html', svelte: 'html', svg: 'xml', xml: 'xml',
    css: 'css', scss: 'css', sass: 'css',
    json: 'json', md: 'markdown', markdown: 'markdown', txt: 'plaintext',
    py: 'python', php: 'php',
    c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', cc: 'cpp', cxx: 'cpp',
    java: 'java', cs: 'csharp', kt: 'kotlin', kts: 'kotlin', dart: 'dart',
    go: 'go', rs: 'rust', rb: 'ruby', lua: 'lua', swift: 'swift', sql: 'sql',
    yaml: 'yaml', yml: 'yaml', toml: 'toml', sh: 'bash', bash: 'bash', zsh: 'bash',
    ini: 'ini', conf: 'ini', env: 'ini', properties: 'ini'
  };
  return map[ext] || 'plaintext';
}

function resolveRelativeImport(fromPath, importSpec) {
  if (!importSpec || (!importSpec.startsWith('./') && !importSpec.startsWith('../'))) {
    return '';
  }
  const fromParts = String(fromPath || '').split('/');
  fromParts.pop(); // current directory
  const specParts = String(importSpec).split('/');
  for (const part of specParts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (fromParts.length === 0) return '';
      fromParts.pop();
    } else {
      fromParts.push(part);
    }
  }
  return fromParts.join('/');
}

export function extractFileMetadata(file) {
  const filePath = String(file.path || '');
  const content = String(file.content || '');
  const lang = file.language || detectLanguageFromPath(filePath);
  const lines = content.split('\n');
  const symbols = [];
  const imports = [];
  const exports = [];

  if (['javascript', 'jsx', 'typescript', 'tsx'].includes(lang)) {
    // Support multi-line ES imports, side-effect imports, dynamic import(), and export ... from
    const multiImportRe = /\b(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
    let mm;
    while ((mm = multiImportRe.exec(content)) !== null) {
      imports.push(mm[1]);
    }
    const dynImportRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    let dm;
    while ((dm = dynImportRe.exec(content)) !== null) {
      imports.push(dm[1]);
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const ln = i + 1;
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (['javascript', 'jsx', 'typescript', 'tsx'].includes(lang)) {
      const fnMatch = trimmed.match(/^(export\s+(?:default\s+)?)?(?:async\s+)?function\*?\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>]+>)?\s*\(/);
      if (fnMatch) {
        symbols.push({ name: fnMatch[2], kind: 'function', file: filePath, line: ln, exported: Boolean(fnMatch[1]) });
        if (fnMatch[1]) exports.push(fnMatch[2]);
      }
      const clsMatch = trimmed.match(/^(export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
      if (clsMatch) {
        symbols.push({ name: clsMatch[2], kind: 'class', file: filePath, line: ln, exported: Boolean(clsMatch[1]) });
        if (clsMatch[1]) exports.push(clsMatch[2]);
      }
      const constFnMatch = trimmed.match(/^(export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)(?:\s*:\s*[^=]+)?\s*=\s*(?:async\s*)?(?:<[^>]+>\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)(?:\s*:\s*[^=>{]+)?\s*=>/);
      if (constFnMatch) {
        symbols.push({ name: constFnMatch[2], kind: 'function', file: filePath, line: ln, exported: Boolean(constFnMatch[1]) });
        if (constFnMatch[1]) exports.push(constFnMatch[2]);
      }
      const tsDeclMatch = trimmed.match(/^(export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
      if (tsDeclMatch) {
        symbols.push({ name: tsDeclMatch[2], kind: 'type', file: filePath, line: ln, exported: Boolean(tsDeclMatch[1]) });
        if (tsDeclMatch[1]) exports.push(tsDeclMatch[2]);
      }
      const exportVarMatch = trimmed.match(/^export\s+(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
      if (exportVarMatch && !constFnMatch) {
        symbols.push({ name: exportVarMatch[1], kind: 'export', file: filePath, line: ln, exported: true });
        exports.push(exportVarMatch[1]);
      }
      const reqMatch = trimmed.match(/require\(\s*['"]([^'"]+)['"]\s*\)/);
      if (reqMatch) {
        imports.push(reqMatch[1]);
      }
    } else if (lang === 'python') {
      const pyDef = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      if (pyDef) symbols.push({ name: pyDef[1], kind: 'function', file: filePath, line: ln, exported: !pyDef[1].startsWith('_') });
      const pyCls = trimmed.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (pyCls) symbols.push({ name: pyCls[1], kind: 'class', file: filePath, line: ln, exported: true });
      const pyImp = trimmed.match(/^(?:from\s+([A-Za-z0-9_.]+)\s+import|import\s+([A-Za-z0-9_.]+))/);
      if (pyImp) imports.push(pyImp[1] || pyImp[2]);
    } else if (lang === 'html') {
      const scriptRe = /<script[^>]+src=['"]([^'"]+)['"]/gi;
      let sm;
      while ((sm = scriptRe.exec(trimmed)) !== null) imports.push(sm[1]);
      const linkRe = /<link[^>]+href=['"]([^'"]+)['"]/gi;
      let lm;
      while ((lm = linkRe.exec(trimmed)) !== null) imports.push(lm[1]);
    } else if (lang === 'css') {
      const cssImp = trimmed.match(/@import\s+(?:url\()?['"]?([^'")]+)['"]?\)?/);
      if (cssImp) imports.push(cssImp[1]);
    } else if (lang === 'php') {
      const phpFn = trimmed.match(/^(?:(?:public|protected|private|static|final)\s+)*function\s+&?\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      if (phpFn) symbols.push({ name: phpFn[1], kind: 'function', file: filePath, line: ln, exported: !trimmed.startsWith('private') });
      const phpCls = trimmed.match(/^(?:abstract\s+|final\s+)?(?:class|interface|trait|enum)\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (phpCls) symbols.push({ name: phpCls[1], kind: 'class', file: filePath, line: ln, exported: true });
      const phpUse = trimmed.match(/^(?:use|require(?:_once)?|include(?:_once)?)\s+['"]?([^;'"]+)['"]?/);
      if (phpUse) imports.push(phpUse[1].trim());
    } else if (lang === 'go') {
      const goFn = trimmed.match(/^func\s+(?:\([^)]+\)\s*)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      if (goFn) symbols.push({ name: goFn[1], kind: 'function', file: filePath, line: ln, exported: /^[A-Z]/.test(goFn[1]) });
      const goType = trimmed.match(/^type\s+([A-Za-z_][A-Za-z0-9_]*)\s+(?:struct|interface)\b/);
      if (goType) symbols.push({ name: goType[1], kind: 'type', file: filePath, line: ln, exported: /^[A-Z]/.test(goType[1]) });
      const goImp = trimmed.match(/^(?:import\s+)?['"]([^'"]+)['"]/);
      if (goImp && trimmed.startsWith('import')) imports.push(goImp[1]);
    } else if (lang === 'rust') {
      const rsFn = trimmed.match(/^(?:pub(?:\([^)]+\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (rsFn) symbols.push({ name: rsFn[1], kind: 'function', file: filePath, line: ln, exported: trimmed.startsWith('pub') });
      const rsType = trimmed.match(/^(?:pub(?:\([^)]+\))?\s+)?(?:struct|enum|trait|mod)\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (rsType) symbols.push({ name: rsType[1], kind: 'type', file: filePath, line: ln, exported: trimmed.startsWith('pub') });
      const rsUse = trimmed.match(/^(?:pub\s+)?use\s+([^;]+);/);
      if (rsUse) imports.push(rsUse[1].trim());
    } else if (['java', 'csharp', 'kotlin', 'dart'].includes(lang)) {
      const jvmType = trimmed.match(/^(?:(?:public|private|protected|internal|abstract|final|sealed|data|open)\s+)*(?:class|interface|enum|record)\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (jvmType) symbols.push({ name: jvmType[1], kind: 'class', file: filePath, line: ln, exported: !trimmed.startsWith('private') });
      const jvmImp = trimmed.match(/^(?:import|using)\s+([^;]+);?/);
      if (jvmImp) imports.push(jvmImp[1].trim());
    } else if (['c', 'cpp'].includes(lang)) {
      const cType = trimmed.match(/^(?:typedef\s+)?(?:class|struct|enum|namespace)\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (cType) symbols.push({ name: cType[1], kind: 'type', file: filePath, line: ln, exported: true });
      const cInc = trimmed.match(/^#include\s+[<"]([^>"]+)[>"]/);
      if (cInc) imports.push(cInc[1]);
    } else if (lang === 'sql') {
      const sqlDecl = trimmed.match(/^CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMP(?:ORARY)?\s+)?(?:TABLE|VIEW|FUNCTION|PROCEDURE|TRIGGER)\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"[]?([A-Za-z_][A-Za-z0-9_.]*)[`"\]]?/i);
      if (sqlDecl) symbols.push({ name: sqlDecl[1], kind: 'table', file: filePath, line: ln, exported: true });
    } else if (lang === 'bash') {
      const shFn = trimmed.match(/^(?:function\s+([A-Za-z_][A-Za-z0-9_]*)|([A-Za-z_][A-Za-z0-9_]*)\s*\(\s*\)\s*\{)/);
      if (shFn) symbols.push({ name: shFn[1] || shFn[2], kind: 'function', file: filePath, line: ln, exported: true });
    } else if (['ruby', 'swift', 'lua'].includes(lang)) {
      const fnM = trimmed.match(/^(?:(?:public|private|internal|local)\s+)?(?:def|func|function)\s+([A-Za-z_][A-Za-z0-9_.!?]*)/);
      if (fnM) symbols.push({ name: fnM[1], kind: 'function', file: filePath, line: ln, exported: !trimmed.startsWith('private') && !trimmed.startsWith('local') });
      const clsM = trimmed.match(/^(?:(?:public|private|internal|final)\s+)?(?:class|struct|module|protocol|enum)\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (clsM) symbols.push({ name: clsM[1], kind: 'class', file: filePath, line: ln, exported: true });
    }
  }

  return {
    path: filePath,
    language: lang,
    lines: lines.length,
    sizeBytes: typeof Buffer !== 'undefined' && Buffer.byteLength ? Buffer.byteLength(content, 'utf8') : new TextEncoder().encode(content).byteLength,
    symbols: symbols.slice(0, 80),
    imports: Array.from(new Set(imports)).slice(0, 40),
    exports: Array.from(new Set(exports)).slice(0, 40)
  };
}

export function buildProjectIndex(files) {
  const fileList = Array.isArray(files) ? files : [];
  const filePathsSet = new Set(fileList.map((f) => String(f.path || '')));
  const metaList = fileList.map((f) => extractFileMetadata(f));
  const allSymbols = [];
  const dependencies = [];
  const depSeen = new Set();
  const relationships = [];

  const addDep = (name, version, source) => {
    const key = `${source}:${name}`;
    if (depSeen.has(key)) return;
    depSeen.add(key);
    dependencies.push({ name: String(name), version: String(version || '*'), source });
  };

  for (const meta of metaList) {
    allSymbols.push(...meta.symbols);

    for (const imp of meta.imports) {
      if (/^https?:\/\//i.test(imp)) {
        addDep(imp, 'cdn', meta.path);
        continue;
      }
      if (!imp.startsWith('.')) {
        if (meta.language !== 'html' && meta.language !== 'css') {
          addDep(imp.split('/')[0].startsWith('@') ? imp.split('/').slice(0, 2).join('/') : imp.split('/')[0], 'import', meta.path);
        }
      }

      // Resolve relative or local HTML script/css paths
      let resolved = '';
      if (imp.startsWith('./') || imp.startsWith('../')) {
        resolved = resolveRelativeImport(meta.path, imp);
      } else {
        const clean = imp.replace(/^\/+/, '').split('?')[0].split('#')[0];
        if (filePathsSet.has(clean)) resolved = clean;
      }

      if (resolved) {
        const candidates = [
          resolved,
          `${resolved}.js`, `${resolved}.mjs`, `${resolved}.ts`, `${resolved}.jsx`, `${resolved}.tsx`,
          `${resolved}.css`, `${resolved}.py`, `${resolved}.php`, `${resolved}/index.js`, `${resolved}/index.ts`
        ];
        const target = candidates.find((c) => filePathsSet.has(c));
        if (target && target !== meta.path) {
          relationships.push({ from: meta.path, to: target, importSpecifier: imp });
        }
      }
    }
  }

  // Parse package.json, requirements.txt, composer.json, go.mod, Cargo.toml
  for (const f of fileList) {
    const p = String(f.path || '').toLowerCase();
    if (p === 'package.json' || p.endsWith('/package.json')) {
      try {
        const pkg = JSON.parse(String(f.content || '{}'));
        for (const [k, v] of Object.entries(pkg.dependencies || {})) {
          addDep(k, String(v), f.path);
        }
        for (const [k, v] of Object.entries(pkg.devDependencies || {})) {
          addDep(k, `${String(v)} (dev)`, f.path);
        }
      } catch {
        // ignore invalid json
      }
    } else if (p === 'composer.json' || p.endsWith('/composer.json')) {
      try {
        const comp = JSON.parse(String(f.content || '{}'));
        for (const [k, v] of Object.entries(comp.require || {})) {
          if (k !== 'php') addDep(k, String(v), f.path);
        }
        for (const [k, v] of Object.entries(comp['require-dev'] || {})) {
          addDep(k, `${String(v)} (dev)`, f.path);
        }
      } catch {
        // ignore invalid json
      }
    } else if (p === 'requirements.txt' || p.endsWith('/requirements.txt')) {
      for (const rawLine of String(f.content || '').split('\n')) {
        const clean = rawLine.split('#')[0].trim();
        if (!clean) continue;
        const m = clean.match(/^([A-Za-z0-9_.-]+)(.*)$/);
        if (m) addDep(m[1], (m[2] || '*').trim(), f.path);
      }
    } else if (p === 'go.mod' || p.endsWith('/go.mod')) {
      for (const rawLine of String(f.content || '').split('\n')) {
        const clean = rawLine.split('//')[0].trim();
        const m = clean.match(/^(?:require\s+)?([a-zA-Z0-9._-]+\/[a-zA-Z0-9._/-]+)\s+(v[^\s]+)/);
        if (m) addDep(m[1], m[2], f.path);
      }
    } else if (p === 'cargo.toml' || p.endsWith('/cargo.toml')) {
      let inDeps = false;
      for (const rawLine of String(f.content || '').split('\n')) {
        const clean = rawLine.split('#')[0].trim();
        if (!clean) continue;
        if (clean.startsWith('[')) {
          inDeps = /^\[(?:dev-|build-)?dependencies\]$/i.test(clean);
          continue;
        }
        if (inDeps) {
          const m = clean.match(/^([A-Za-z0-9_-]+)\s*=\s*(.+)$/);
          if (m) addDep(m[1], m[2].replace(/["']/g, '').trim(), f.path);
        }
      }
    }
  }

  return {
    totalFiles: metaList.length,
    totalSymbols: allSymbols.length,
    files: metaList,
    symbols: allSymbols.slice(0, 600),
    dependencies: dependencies.slice(0, 100),
    relationships: relationships.slice(0, 200)
  };
}

export function searchProjectIndex(files, index, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) {
    return {
      files: index.files.slice(0, 40),
      symbols: index.symbols.slice(0, 40),
      matches: []
    };
  }
  const matchedFiles = index.files.filter((f) => f.path.toLowerCase().includes(q));
  const matchedSymbols = index.symbols.filter((s) => s.name.toLowerCase().includes(q) || s.file.toLowerCase().includes(q));
  const contentMatches = [];

  for (const f of files) {
    const lines = String(f.content || '').split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(q)) {
        contentMatches.push({
          path: f.path,
          line: i + 1,
          preview: lines[i].trim().slice(0, 180)
        });
        if (contentMatches.length >= 80) break;
      }
    }
    if (contentMatches.length >= 80) break;
  }

  return {
    files: matchedFiles.slice(0, 40),
    symbols: matchedSymbols.slice(0, 60),
    matches: contentMatches
  };
}

export function selectRelevantProjectContext({
  files,
  index,
  query = '',
  activeFilePath = '',
  entryFile = 'index.html',
  charBudget = WORKSPACE_DEFAULT_CHAR_BUDGET
}) {
  const fileList = Array.isArray(files) ? files : [];
  const idx = index || buildProjectIndex(fileList);
  const terms = Array.from(
    new Set(
      String(query || '')
        .toLowerCase()
        .split(/[^a-z0-9_.-]+/)
        .filter((t) => t.length >= 3)
    )
  ).slice(0, 16);

  const relatedSet = new Set();
  for (const rel of idx.relationships) {
    if (rel.from === activeFilePath) relatedSet.add(rel.to);
    if (rel.to === activeFilePath) relatedSet.add(rel.from);
  }

  const scored = fileList.map((f) => {
    const p = String(f.path || '');
    const pLower = p.toLowerCase();
    const contentLower = String(f.content || '').toLowerCase();
    let score = 0;
    if (activeFilePath && p === activeFilePath) score += 100;
    if (entryFile && p === entryFile) score += 35;
    if (relatedSet.has(p)) score += 30;
    if (pLower === 'package.json') score += 20;

    for (const term of terms) {
      if (pLower.includes(term)) score += 25;
      if (contentLower.includes(term)) score += 10;
    }

    const fileSymbols = idx.symbols.filter((s) => s.file === p);
    for (const sym of fileSymbols) {
      const sLower = sym.name.toLowerCase();
      if (terms.some((t) => sLower.includes(t))) score += 22;
    }

    return { file: f, score };
  });

  scored.sort((a, b) => b.score - a.score || a.file.path.localeCompare(b.file.path));

  const overviewLines = idx.files.slice(0, 60).map((f) => {
    const syms = f.symbols.slice(0, 6).map((s) => s.name).join(', ');
    return `- ${f.path} (${f.language}, ${f.lines} lines${syms ? `; symbols: ${syms}` : ''})`;
  });
  const relLines = idx.relationships.slice(0, 30).map((r) => `- ${r.from} -> ${r.to}`);
  const depLines = idx.dependencies.slice(0, 20).map((d) => `${d.name}@${d.version}`);

  let header = `STRUKTUR PROJECT (${idx.totalFiles} file, ${idx.totalSymbols} simbol):\n${overviewLines.join('\n')}`;
  if (relLines.length > 0) {
    header += `\n\nRELASI IMPORT:\n${relLines.join('\n')}`;
  }
  if (depLines.length > 0) {
    header += `\n\nDEPENDENCIES: ${depLines.join(', ')}`;
  }

  let remaining = Math.max(4000, charBudget - Math.min(header.length, 4500));
  const includedFiles = [];
  for (const item of scored) {
    const content = String(item.file.content || '');
    const block = `--- FILE: ${item.file.path} ---\n\`\`\`${item.file.language || ''}\n${content}\n\`\`\``;
    if (block.length <= remaining) {
      includedFiles.push({ path: item.file.path, block, truncated: false });
      remaining -= block.length;
    } else if (remaining > 900 && item.score >= 30) {
      const sliceLen = remaining - 140;
      const sliced = content.slice(0, Math.max(300, sliceLen));
      includedFiles.push({
        path: item.file.path,
        block: `--- FILE: ${item.file.path} (truncated to fit budget) ---\n\`\`\`${item.file.language || ''}\n${sliced}\n...(truncated)\n\`\`\``,
        truncated: true
      });
      remaining = 0;
      break;
    }
    if (remaining <= 200) break;
  }

  return {
    overviewText: header.slice(0, 4500),
    includedFiles,
    contextText: `${header.slice(0, 4500)}\n\nKONTEN FILE RELEVAN:\n${includedFiles.map((x) => x.block).join('\n\n')}`,
    usedChars: charBudget - remaining,
    budgetChars: charBudget
  };
}

export function validateAgentPatchList(rawPatches, existingFilesMap) {
  if (!Array.isArray(rawPatches)) {
    return { valid: false, error: 'Patch harus berupa array JSON.', patches: [], warnings: [] };
  }
  if (rawPatches.length > WORKSPACE_MAX_PATCH_FILES) {
    return {
      valid: false,
      error: `Terlalu banyak file dalam 1 patch (${rawPatches.length} > ${WORKSPACE_MAX_PATCH_FILES}).`,
      patches: [],
      warnings: []
    };
  }

  const normalized = [];
  const warnings = [];
  const seenPaths = new Set();

  for (const item of rawPatches) {
    const action = String(item?.action || '').toLowerCase().trim();
    if (!['create', 'update', 'delete'].includes(action)) {
      return { valid: false, error: `Aksi patch tidak valid: ${action}`, patches: [], warnings };
    }
    const cleanPath = normalizeProjectPath(item?.path);
    if (!cleanPath) {
      return { valid: false, error: `Path file tidak valid atau berbahaya: ${String(item?.path || '')}`, patches: [], warnings };
    }
    if (seenPaths.has(cleanPath)) continue;
    seenPaths.add(cleanPath);

    const beforeContent = existingFilesMap.has(cleanPath) ? String(existingFilesMap.get(cleanPath).content || '') : '';
    const existed = existingFilesMap.has(cleanPath);

    if (action === 'delete') {
      if (!existed) {
        warnings.push(`Lewati delete ${cleanPath} karena file belum ada.`);
        continue;
      }
      normalized.push({
        action: 'delete',
        path: cleanPath,
        language: detectLanguageFromPath(cleanPath),
        reason: String(item?.reason || 'Hapus file').slice(0, 240),
        beforeContent,
        afterContent: ''
      });
      continue;
    }

    const afterContent = typeof item?.content === 'string' ? item.content : '';
    if (afterContent.includes('\0')) {
      return { valid: false, error: `File ${cleanPath} mengandung byte biner ilegal.`, patches: [], warnings };
    }
    const byteLen = new TextEncoder().encode(afterContent).byteLength;
    if (byteLen > WORKSPACE_MAX_FILE_BYTES) {
      return { valid: false, error: `File ${cleanPath} melebihi batas 512 KB.`, patches: [], warnings };
    }

    const lang = detectLanguageFromPath(cleanPath);
    if (lang === 'json') {
      try {
        JSON.parse(afterContent);
      } catch (err) {
        return { valid: false, error: `Syntax JSON tidak valid pada ${cleanPath}: ${err.message}`, patches: [], warnings };
      }
    }

    const resolvedAction = existed ? 'update' : 'create';
    if (existed && beforeContent === afterContent) {
      warnings.push(`${cleanPath} tidak mengalami perubahan isi.`);
    }

    normalized.push({
      action: resolvedAction,
      path: cleanPath,
      language: lang,
      reason: String(item?.reason || (resolvedAction === 'create' ? 'Buat file baru' : 'Perbarui file')).slice(0, 240),
      beforeContent,
      afterContent
    });
  }

  return { valid: true, error: '', patches: normalized, warnings };
}

// Pure-JS Stored ZIP Builder (Zero dependencies, Cloudflare Worker & Node compatible)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Bytes(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function buildStoredZip(entries) {
  const encoder = new TextEncoder();
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = normalizeProjectPath(entry.path);
    if (!cleanName) continue;
    const nameBytes = encoder.encode(cleanName);
    const dataBytes = entry.content instanceof Uint8Array
      ? entry.content
      : encoder.encode(String(entry.content || ''));
    const crc = crc32Bytes(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // stored (no compression)
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localChunks.push(localHeader, dataBytes);
    centralChunks.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  let centralSize = 0;
  for (const c of centralChunks) centralSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, centralChunks.length, true);
  ev.setUint16(10, centralChunks.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const out = new Uint8Array(offset + centralSize + 22);
  let pos = 0;
  for (const chunk of localChunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  for (const chunk of centralChunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  out.set(eocd, pos);
  return out;
}

export function normalizeAdminQueryParams(params) {
  const validFilters = new Set([
    'all', 'free', 'pro', 'blocked', 'pending_appeal', 'permanent_blocked', 'pending_invoice'
  ]);
  const validSorts = new Set(['newest', 'oldest', 'email', 'plan', 'conversations']);
  const rawFilter = String(params?.filter || 'all').toLowerCase().trim();
  const rawSort = String(params?.sort || 'newest').toLowerCase().trim();
  const page = Math.max(1, parseInt(String(params?.page || '1'), 10) || 1);
  const limit = Math.min(100, Math.max(5, parseInt(String(params?.limit || '25'), 10) || 25));
  return {
    filter: validFilters.has(rawFilter) ? rawFilter : 'all',
    sort: validSorts.has(rawSort) ? rawSort : 'newest',
    search: String(params?.search || '').trim().toLowerCase(),
    page,
    limit,
    offset: (page - 1) * limit
  };
}

function decodePreviewHtmlEntities(str) {
  return String(str || '')
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : _;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : _;
    })
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

async function sha256Base64(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const arr = new Uint8Array(digest);
  let bin = '';
  for (let i = 0; i < arr.length; i += 1) {
    bin += String.fromCharCode(arr[i]);
  }
  return btoa(bin);
}

export async function prepareSandboxedPreviewHtml(rawHtml, nonce) {
  const safeNonce = String(nonce || '').replace(/[^A-Za-z0-9+/=_-]/g, '');
  let html = String(rawHtml ?? '');

  // Strip any meta CSP tags inside preview HTML so the server HTTP CSP header is authoritative
  html = html.replace(/<meta\b[^>]*\bhttp-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, '');

  // Mask <script> and <style> blocks while collecting inline HTML event-handler hashes
  const maskedBlocks = [];
  const maskedHtml = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, (full) => {
    const idx = maskedBlocks.length;
    maskedBlocks.push(full);
    return `__OCONG_BLOCK_${idx}__`;
  });

  const handlerExprs = new Set();
  const tagRe = /<[a-zA-Z][a-zA-Z0-9:-]*\b([^>]*)>/g;
  let tagMatch;
  while ((tagMatch = tagRe.exec(maskedHtml)) !== null) {
    const attrs = tagMatch[1] || '';
    const attrRe = /\bon[a-z]+\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
    let attrMatch;
    while ((attrMatch = attrRe.exec(attrs)) !== null) {
      const rawExpr = attrMatch[1] !== undefined ? attrMatch[1] : (attrMatch[2] || '');
      const decoded = decodePreviewHtmlEntities(rawExpr);
      if (decoded.trim()) {
        handlerExprs.add(decoded);
      }
    }
  }

  const handlerHashes = [];
  for (const expr of handlerExprs) {
    const b64 = await sha256Base64(expr);
    handlerHashes.push(`'sha256-${b64}'`);
  }

  // Stamp the per-response cryptographic nonce onto every <script> tag
  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (_full, attrs, body) => {
    const cleanedAttrs = String(attrs || '')
      .replace(/\s*\bnonce\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .trim();
    const attrPart = cleanedAttrs ? ` ${cleanedAttrs}` : '';
    return `<script${attrPart} nonce="${safeNonce}">${body}</script>`;
  });

  return {
    html,
    nonce: safeNonce,
    handlerHashes
  };
}

export function buildPreviewCspHeader(nonce, handlerHashes = [], frameAncestors = "'self'") {
  const safeNonce = String(nonce || '').replace(/[^A-Za-z0-9+/=_-]/g, '');
  const safeAncestors = String(frameAncestors || "'self'").trim() || "'self'";
  const hashes = Array.isArray(handlerHashes)
    ? handlerHashes.filter((h) => /^'sha256-[A-Za-z0-9+/=]+'$/.test(String(h || '')))
    : [];
  const handlerClause = hashes.length > 0 ? ` 'unsafe-hashes' ${hashes.join(' ')}` : '';
  return [
    "default-src 'self' https: http: data: blob:",
    `script-src 'nonce-${safeNonce}' https: http: data: blob:${handlerClause}`,
    "style-src 'unsafe-inline' https: http: data: blob:",
    'img-src * data: blob:',
    'font-src * data: blob:',
    'connect-src https: http: data: blob:',
    'media-src * data: blob:',
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self' https: http:",
    `frame-ancestors ${safeAncestors}`
  ].join('; ') + ';';
}

function fnv1aPair(str, seedA = 0x811c9dc5, seedB = 0x9e3779b9) {
  let h1 = seedA >>> 0;
  let h2 = seedB >>> 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return [h1 >>> 0, h2 >>> 0];
}

export function computeWorkspaceFilesFingerprint(files) {
  const list = Array.isArray(files) ? files.slice() : [];
  list.sort((a, b) => String(a?.path || '').localeCompare(String(b?.path || '')));
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (const f of list) {
    const p = String(f?.path || '');
    const c = typeof f?.content === 'string' ? f.content : '';
    [h1, h2] = fnv1aPair(`${p}\0${c.length}\0`, h1, h2);
    [h1, h2] = fnv1aPair(c, h1, h2);
  }
  return `${list.length.toString(36)}-${h1.toString(36)}-${h2.toString(36)}`;
}

function escapeHtmlAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function resolvePosixRelativePreviewPath(fromFile, targetRel) {
  const cleanRel = String(targetRel || '').split('?')[0].split('#')[0].trim();
  if (!cleanRel) return '';
  if (cleanRel.startsWith('/')) return cleanRel.replace(/^\/+/, '');
  const baseParts = String(fromFile || '').split('/');
  baseParts.pop();
  for (const part of cleanRel.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') baseParts.pop();
    else baseParts.push(part);
  }
  return baseParts.join('/');
}

const PREVIEW_STATIC_BUNDLE_CACHE = new Map();
const PREVIEW_STATIC_BUNDLE_MAX = 40;

function getOrBuildStaticPreviewBundle(files, fingerprintHint = '') {
  const fp = fingerprintHint || computeWorkspaceFilesFingerprint(files);
  const cached = PREVIEW_STATIC_BUNDLE_CACHE.get(fp);
  if (cached) {
    // LRU touch
    PREVIEW_STATIC_BUNDLE_CACHE.delete(fp);
    PREVIEW_STATIC_BUNDLE_CACHE.set(fp, cached);
    return cached;
  }

  const fileMap = new Map();
  for (const f of Array.isArray(files) ? files : []) {
    if (f?.path && typeof f.content === 'string') {
      fileMap.set(f.path, f.content);
    }
  }

  const resolveAssetFrom = (fromPath, relHref, tryJsExt = false) => {
    const clean = String(relHref || '').split('?')[0].split('#')[0].trim();
    if (!clean || /^(https?:)?\/\/|^data:|^blob:|^mailto:|^tel:|^#/i.test(clean)) return null;

    const tryPath = (candidate) => {
      if (!candidate) return null;
      if (fileMap.has(candidate)) return { path: candidate, content: fileMap.get(candidate) };
      if (tryJsExt) {
        for (const suffix of ['.js', '.mjs', '.cjs', '/index.js', '/index.mjs']) {
          const withExt = candidate + suffix;
          if (fileMap.has(withExt)) return { path: withExt, content: fileMap.get(withExt) };
        }
      }
      return null;
    };

    const target = resolvePosixRelativePreviewPath(fromPath, clean);
    const exact = tryPath(target);
    if (exact) return exact;

    const bare = clean.replace(/^\.\//, '').replace(/^\//, '');
    const directBare = tryPath(bare);
    if (directBare) return directBare;

    for (const [p, content] of fileMap.entries()) {
      if (
        p === bare ||
        p.endsWith(`/${bare}`) ||
        bare.endsWith(`/${p}`) ||
        p.split('/').pop() === bare.split('/').pop()
      ) {
        return { path: p, content };
      }
    }
    return null;
  };

  const rewriteModuleSpecifiers = (code, fromPath) => {
    const mapSpecifier = (spec) => {
      const resolved = resolveAssetFrom(fromPath, spec, true);
      return resolved ? `@ocong/${resolved.path}` : spec;
    };
    let out = String(code || '');
    out = out.replace(
      /((?:\bimport|\bexport)\b[\w\s{},*$]*?\bfrom\s*)(['"])((?:\.\.?\/|\/)[^'"\r\n]+)\2/g,
      (_m, prefix, quote, spec) => `${prefix}${quote}${mapSpecifier(spec)}${quote}`
    );
    out = out.replace(
      /(\bimport\s*)(['"])((?:\.\.?\/|\/)[^'"\r\n]+)\2/g,
      (_m, prefix, quote, spec) => `${prefix}${quote}${mapSpecifier(spec)}${quote}`
    );
    out = out.replace(
      /(\bimport\s*\(\s*)(['"])((?:\.\.?\/|\/)[^'"\r\n]+)\2(\s*\))/g,
      (_m, prefix, quote, spec, suffix) => `${prefix}${quote}${mapSpecifier(spec)}${quote}${suffix}`
    );
    return out;
  };

  const importMapEntries = {};
  for (const [p, content] of fileMap.entries()) {
    if (/\.(js|mjs|cjs)$/i.test(p)) {
      const rewrittenModule = rewriteModuleSpecifiers(content, p);
      importMapEntries[`@ocong/${p}`] = `data:text/javascript;charset=utf-8,${encodeURIComponent(rewrittenModule)}`;
    }
  }
  const importMapScript = Object.keys(importMapEntries).length > 0
    ? `<script type="importmap">\n${JSON.stringify({ imports: importMapEntries }, null, 2).replace(/<\/(script\b)/gi, '<\\/$1')}\n</script>`
    : '';

  const entry = { fp, fileMap, importMapScript, resolveAssetFrom, rewriteModuleSpecifiers };
  if (PREVIEW_STATIC_BUNDLE_CACHE.size >= PREVIEW_STATIC_BUNDLE_MAX) {
    const oldest = PREVIEW_STATIC_BUNDLE_CACHE.keys().next().value;
    if (oldest !== undefined) PREVIEW_STATIC_BUNDLE_CACHE.delete(oldest);
  }
  PREVIEW_STATIC_BUNDLE_CACHE.set(fp, entry);
  return entry;
}

function rewritePreviewLocationNav(code) {
  const src = String(code || '');
  if (!/\blocation\b/.test(src)) return src;
  let out = '';
  let i = 0;
  const n = src.length;
  const skipWs = (idx) => {
    while (idx < n && (src[idx] === ' ' || src[idx] === '\t' || src[idx] === '\r' || src[idx] === '\n')) idx += 1;
    return idx;
  };
  const isIdentChar = (ch) => /[A-Za-z0-9_$]/.test(ch);
  while (i < n) {
    const ch = src[i];
    if (ch === '\'' || ch === '"' || ch === '`') {
      const quote = ch;
      let j = i + 1;
      while (j < n) {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === quote) { j += 1; break; }
        j += 1;
      }
      out += src.slice(i, j);
      i = j;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      const end = src.indexOf('\n', i);
      const j = end >= 0 ? end + 1 : n;
      out += src.slice(i, j);
      i = j;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const j = end >= 0 ? end + 2 : n;
      out += src.slice(i, j);
      i = j;
      continue;
    }
    const rest = src.slice(i);
    const match = rest.match(/^(?:(?:window|self|top|parent|document)\s*\.\s*)?location(?:\s*\.\s*href)?\b/);
    if (match) {
      const prevChar = i > 0 ? src[i - 1] : '';
      let k = i - 1;
      while (k >= 0 && /\s/.test(src[k])) k -= 1;
      let prevWord = '';
      if (k >= 0 && isIdentChar(src[k])) {
        let wStart = k;
        while (wStart > 0 && isIdentChar(src[wStart - 1])) wStart -= 1;
        prevWord = src.slice(wStart, k + 1);
      }
      const badPrevChar = prevChar && (isIdentChar(prevChar) || prevChar === '.');
      const badPrevWord = /^(var|let|const|function|class)$/.test(prevWord);
      if (!badPrevChar && !badPrevWord) {
        const afterMatchIdx = skipWs(i + match[0].length);
        if (src[afterMatchIdx] === '=' && src[afterMatchIdx + 1] !== '=') {
          const rhsStart = skipWs(afterMatchIdx + 1);
          let j = rhsStart;
          let paren = 0;
          let bracket = 0;
          let brace = 0;
          while (j < n) {
            const rc = src[j];
            if (rc === '\'' || rc === '"' || rc === '`') {
              const q = rc;
              j += 1;
              while (j < n) {
                if (src[j] === '\\') { j += 2; continue; }
                if (src[j] === q) { j += 1; break; }
                j += 1;
              }
              continue;
            }
            if (rc === '(') paren += 1;
            else if (rc === ')') { if (paren === 0 && bracket === 0 && brace === 0) break; paren = Math.max(0, paren - 1); }
            else if (rc === '[') bracket += 1;
            else if (rc === ']') { if (bracket === 0 && paren === 0 && brace === 0) break; bracket = Math.max(0, bracket - 1); }
            else if (rc === '{') brace += 1;
            else if (rc === '}') { if (brace === 0 && paren === 0 && bracket === 0) break; brace = Math.max(0, brace - 1); }
            else if ((rc === ';' || rc === '\n' || rc === '\r') && paren === 0 && bracket === 0 && brace === 0) {
              break;
            }
            j += 1;
          }
          const rhsExpr = src.slice(rhsStart, j).trim();
          if (rhsExpr) {
            out += `window.__ocongNav(${rhsExpr})`;
            i = j;
            continue;
          }
        }
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function processPreviewHtmlForServer(rawHtml, entryPath, files, opts = {}) {
  const bundle = getOrBuildStaticPreviewBundle(files, opts.filesFingerprint || '');
  const { importMapScript, resolveAssetFrom, rewriteModuleSpecifiers } = bundle;
  const isPhpMode = Boolean(opts.isPhpMode);
  const currentPhpQuery = typeof opts.query === 'string' ? opts.query : '';
  const parentOrigin = String(opts.parentOrigin || '').trim();
  const apiOrigin = String(opts.apiOrigin || '').trim();

  const escapeInlineScript = (jsText) => String(jsText || '').replace(/<\/(script\b)/gi, '<\\/$1');
  const escapeInlineStyle = (cssText) => String(cssText || '').replace(/<\/(style\b)/gi, '<\\/$1');

  let html = String(rawHtml ?? '');

  html = html.replace(/<link\b([^>]*)>/gi, (full, attrs) => {
    if (!/\brel\s*=\s*["']stylesheet["']/i.test(attrs)) return full;
    const hrefMatch = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hrefMatch) return full;
    const href = hrefMatch[1];
    const found = resolveAssetFrom(entryPath, href, false);
    if (found) {
      return `<style data-ocong-src="${escapeHtmlAttr(href)}">\n${escapeInlineStyle(found.content)}\n</style>`;
    }
    return full;
  });

  const deferredScripts = [];
  html = html.replace(/<script\b([^>]*)\bsrc\s*=\s*["']([^"']+)["']([^>]*)>\s*<\/script\s*>/gi, (full, preAttrs, src, postAttrs) => {
    const found = resolveAssetFrom(entryPath, src, true);
    if (!found) return full;
    const rawAttrs = `${preAttrs || ''} ${postAttrs || ''}`.trim();
    const isModule = /\btype\s*=\s*["']module["']/i.test(rawAttrs);
    const hasDefer = /\bdefer\b/i.test(rawAttrs);
    const cleanedAttrs = rawAttrs
      .replace(/\bdefer(?:\s*=\s*["'][^"']*["'])?/gi, '')
      .replace(/\basync(?:\s*=\s*["'][^"']*["'])?/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    const scriptCode = isModule ? rewriteModuleSpecifiers(found.content, found.path) : found.content;
    const safeJs = escapeInlineScript(scriptCode);
    const tag = `<script ${cleanedAttrs} data-ocong-src="${escapeHtmlAttr(src)}">\n${safeJs}\n</script>`;
    if (hasDefer && !isModule) {
      deferredScripts.push(tag);
      return '';
    }
    return tag;
  });

  html = html.replace(/<script\b([^>]*\btype\s*=\s*["']module["'][^>]*)>([\s\S]*?)<\/script\s*>/gi, (full, attrs, body) => {
    if (/\bsrc\s*=/i.test(attrs) || !body.trim()) return full;
    const rewritten = escapeInlineScript(rewriteModuleSpecifiers(body, entryPath));
    return `<script${attrs}>\n${rewritten}\n</script>`;
  });

  if (deferredScripts.length > 0) {
    const deferredBlock = `\n${deferredScripts.join('\n')}\n`;
    if (/<\/body\s*>/i.test(html)) {
      html = html.replace(/<\/body\s*>/i, `${deferredBlock}</body>`);
    } else {
      html += deferredBlock;
    }
  }

  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (full, attrs, body) => {
    if (/\bsrc\s*=/i.test(attrs) || !body.trim()) return full;
    if (/\btype\s*=\s*["'](?:application\/json|application\/ld\+json|importmap)["']/i.test(attrs)) return full;
    return `<script${attrs}>${rewritePreviewLocationNav(body)}</script>`;
  });
  html = html.replace(/(\bon[a-z]+\s*=\s*)(["'])([\s\S]*?)\2/gi, (full, prefix, quote, handlerBody) => {
    if (!/\blocation\b/.test(handlerBody)) return full;
    return `${prefix}${quote}${rewritePreviewLocationNav(handlerBody)}${quote}`;
  });

  const metaRefreshes = [];
  html = html.replace(/<meta\b([^>]*\bhttp-equiv\s*=\s*["']?refresh["']?[^>]*)>/gi, (_full, attrs) => {
    const contentMatch = attrs.match(/\bcontent\s*=\s*["']([^"']+)["']/i);
    if (contentMatch) {
      const rawContent = contentMatch[1].trim();
      const semiIdx = rawContent.indexOf(';');
      const delaySec = Math.max(0, parseFloat(semiIdx >= 0 ? rawContent.slice(0, semiIdx) : rawContent) || 0);
      const urlPartMatch = rawContent.match(/\burl\s*=\s*['"]?([^'">\s]+)['"]?/i);
      metaRefreshes.push({
        delayMs: Math.min(30000, Math.round(delaySec * 1000)),
        url: urlPartMatch ? urlPartMatch[1].trim() : ''
      });
    }
    return '';
  });

  const phpEntryLiteral = JSON.stringify(String(entryPath || ''));
  const phpQueryLiteral = JSON.stringify(String(currentPhpQuery || ''));
  const parentOriginLiteral = JSON.stringify(parentOrigin);
  const apiOriginLiteral = JSON.stringify(apiOrigin);
  const metaRefreshLiteral = JSON.stringify(metaRefreshes).replace(/<\/(script\b)/gi, '<\\/$1');
  const consoleBridgeScript = `<script>
(function(){
  var OCONG_PHP_MODE = ${isPhpMode ? 'true' : 'false'};
  var OCONG_PHP_ENTRY = ${phpEntryLiteral};
  var OCONG_PHP_QUERY = ${phpQueryLiteral};
  var OCONG_PARENT_ORIGIN = ${parentOriginLiteral};
  var OCONG_API_ORIGIN = ${apiOriginLiteral};
  var OCONG_TARGET_ORIGIN = OCONG_PARENT_ORIGIN || '*';
  var OCONG_META_REFRESHES = ${metaRefreshLiteral};
  var send = function(level, args) {
    try {
      var text = Array.prototype.slice.call(args).map(function(x){
        if (x instanceof Error) return x.stack || x.message;
        if (typeof x === 'object' && x !== null) { try { return JSON.stringify(x); } catch(e) { return String(x); } }
        return String(x);
      }).join(' ');
      parent.postMessage({ source: 'ocong-live-preview', level: level, message: text }, OCONG_TARGET_ORIGIN);
    } catch(e) {}
  };
  ['log','info','warn','error'].forEach(function(lvl){
    var orig = console[lvl];
    console[lvl] = function(){ send(lvl, arguments); if (orig) return orig.apply(console, arguments); };
  });
  window.addEventListener('error', function(e){
    send('error', [e.message + (e.lineno ? ' (line ' + e.lineno + ')' : '')]);
  });
  window.addEventListener('unhandledrejection', function(e){
    send('error', ['UnhandledRejection: ' + (e.reason && (e.reason.message || e.reason) || 'unknown')]);
  });
  var makeMemoryStorage = function() {
    var store = Object.create(null);
    return {
      getItem: function(k) { var key = String(k); return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null; },
      setItem: function(k, v) { store[String(k)] = String(v); },
      removeItem: function(k) { delete store[String(k)]; },
      clear: function() { store = Object.create(null); },
      key: function(i) { var keys = Object.keys(store); return i >= 0 && i < keys.length ? keys[i] : null; },
      get length() { return Object.keys(store).length; }
    };
  };
  ['localStorage', 'sessionStorage'].forEach(function(prop){
    try {
      var s = window[prop];
      s.setItem('__ocong_test__', '1');
      s.removeItem('__ocong_test__');
    } catch (e) {
      try {
        var mem = makeMemoryStorage();
        Object.defineProperty(window, prop, { configurable: true, enumerable: true, get: function(){ return mem; } });
      } catch (e2) {}
    }
  });
  try {
    var _c = document.cookie;
  } catch (e) {
    try {
      var _cookieJar = '';
      Object.defineProperty(document, 'cookie', {
        configurable: true,
        get: function(){ return _cookieJar; },
        set: function(v){ _cookieJar = String(v || ''); }
      });
    } catch (e2) {}
  }
  var showBanner = function(msg) {
    try {
      var mount = document.body || document.documentElement;
      if (!mount) return;
      var box = document.createElement('div');
      box.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;max-width:320px;background:#1e293b;color:#f8fafc;border:1px solid #38bdf8;border-radius:8px;padding:10px 14px;font:13px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,0.35);display:flex;gap:10px;align-items:flex-start;';
      var span = document.createElement('span');
      span.textContent = String(msg === undefined ? '' : msg);
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'OK';
      btn.style.cssText = 'background:#0284c7;color:#fff;border:none;border-radius:4px;padding:2px 8px;cursor:pointer;font-size:12px;';
      btn.onclick = function(){ box.remove(); };
      box.appendChild(span);
      box.appendChild(btn);
      mount.appendChild(box);
      setTimeout(function(){ if (box.parentNode) box.remove(); }, 5000);
    } catch(e) {}
  };
  window.alert = function(msg) {
    send('info', ['[alert] ' + String(msg === undefined ? '' : msg)]);
    showBanner(msg);
  };
  window.confirm = function(msg) {
    send('info', ['[confirm -> true] ' + String(msg === undefined ? '' : msg)]);
    return true;
  };
  window.prompt = function(msg, defVal) {
    var val = defVal === undefined ? '' : String(defVal);
    send('info', ['[prompt -> "' + val + '"] ' + String(msg === undefined ? '' : msg)]);
    return val;
  };
  var stripParentOrigin = function(rawUrl) {
    var val = String(rawUrl || '').trim();
    if (!val) return '';
    var prefixes = [OCONG_PARENT_ORIGIN, OCONG_API_ORIGIN].filter(Boolean);
    for (var i = 0; i < prefixes.length; i++) {
      var prefix = prefixes[i];
      if (val.indexOf(prefix) === 0) {
        var rest = val.slice(prefix.length);
        if (!rest || rest.charAt(0) === '/' || rest.charAt(0) === '?' || rest.charAt(0) === '#') {
          val = rest || '/';
          break;
        }
      }
    }
    val = val.replace(/^\\/api\\/preview\\/frame\\/[^/?#]+(?:\\/)?/, '');
    if (val === '/api/preview/frame' || val === '/api/preview/frame/') return '';
    return val;
  };
  var isExternalUrl = function(val) {
    return /^(https?:)?\\/\\/|^mailto:|^tel:|^data:|^blob:/i.test(String(val || '').trim());
  };
  var triggerContainedNav = function(rawUrl) {
    var norm = stripParentOrigin(rawUrl);
    if (!norm || norm === './' || norm === '.') {
      if (OCONG_PHP_MODE) {
        parent.postMessage({ source: 'ocong-live-preview', action: 'php-request', method: 'GET', target: OCONG_PHP_ENTRY, query: '', postBody: '' }, OCONG_TARGET_ORIGIN);
      } else {
        parent.postMessage({ source: 'ocong-live-preview', action: 'navigate', target: OCONG_PHP_ENTRY }, OCONG_TARGET_ORIGIN);
      }
      return;
    }
    if (norm.charAt(0) === '#') {
      var hashId = norm.slice(1);
      if (hashId) {
        var el = document.getElementById(hashId);
        if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth' });
      }
      return;
    }
    if (/^javascript:/i.test(norm)) return;
    if (isExternalUrl(norm)) {
      send('info', ['[Preview] Navigasi eksternal ke "' + norm + '" dicegah agar preview tetap terisolasi.']);
      return;
    }
    var clean = norm.split('#')[0];
    var qIdx = clean.indexOf('?');
    var targetPart = (qIdx >= 0 ? clean.slice(0, qIdx) : clean).trim();
    var queryPart = qIdx >= 0 ? clean.slice(qIdx + 1) : '';
    if (OCONG_PHP_MODE && (!targetPart || norm.charAt(0) === '?' || /\\.php(?:[?#]|$)/i.test(clean))) {
      parent.postMessage({
        source: 'ocong-live-preview',
        action: 'php-request',
        method: 'GET',
        target: targetPart || OCONG_PHP_ENTRY,
        query: queryPart,
        postBody: ''
      }, OCONG_TARGET_ORIGIN);
      return;
    }
    parent.postMessage({
      source: 'ocong-live-preview',
      action: 'navigate',
      target: targetPart || norm,
      query: queryPart
    }, OCONG_TARGET_ORIGIN);
  };
  var handleContainedForm = function(form, submitter) {
    if (!form) return;
    var rawAttrAction = (submitter && submitter.getAttribute && submitter.getAttribute('formaction'))
      || (form.getAttribute && form.getAttribute('action'))
      || '';
    var hadExplicitAction = Boolean(rawAttrAction && String(rawAttrAction).trim());
    var action = stripParentOrigin(rawAttrAction);
    if (isExternalUrl(action)) {
      send('info', ['[Preview] Submit form ke URL eksternal "' + action + '" dicegah agar preview tetap aman.']);
      return;
    }
    if (OCONG_PHP_MODE) {
      var rawMethod = (submitter && submitter.getAttribute && submitter.getAttribute('formmethod'))
        || (form.getAttribute && form.getAttribute('method'))
        || 'GET';
      var method = String(rawMethod).toUpperCase() === 'POST' ? 'POST' : 'GET';
      var rawAction = action.split('#')[0];
      var qIdx = rawAction.indexOf('?');
      var actionPath = (qIdx >= 0 ? rawAction.slice(0, qIdx) : rawAction).trim();
      var actionQuery = qIdx >= 0 ? rawAction.slice(qIdx + 1) : '';
      var params = new URLSearchParams();
      try {
        var fd = new FormData(form);
        fd.forEach(function(val, key){
          if (typeof val === 'string') params.append(key, val);
          else if (val && val.name) params.append(key, val.name);
        });
        if (submitter && submitter.name) {
          params.append(submitter.name, submitter.value !== undefined ? String(submitter.value) : '');
        }
      } catch(err) {}
      var formEncoded = params.toString();
      var queryStr = actionQuery;
      var postBodyStr = '';
      if (method === 'POST') {
        if (!hadExplicitAction && OCONG_PHP_QUERY) {
          queryStr = OCONG_PHP_QUERY;
        }
        postBodyStr = formEncoded;
      } else {
        queryStr = [actionQuery, formEncoded].filter(Boolean).join('&');
      }
      parent.postMessage({
        source: 'ocong-live-preview',
        action: 'php-request',
        method: method,
        target: actionPath || OCONG_PHP_ENTRY,
        query: queryStr,
        postBody: postBodyStr
      }, OCONG_TARGET_ORIGIN);
      return;
    }
    send('info', ['Form submit dicegah otomatis agar Live Preview tetap aktif.']);
  };
  var lastSubmitter = null;
  var lastSubmitterTimer = 0;
  document.addEventListener('click', function(e){
    var subBtn = e.target && e.target.closest
      ? e.target.closest('button[type="submit"], button:not([type]), input[type="submit"], input[type="image"]')
      : null;
    if (subBtn && !subBtn.disabled) {
      lastSubmitter = subBtn;
      clearTimeout(lastSubmitterTimer);
      lastSubmitterTimer = setTimeout(function(){ lastSubmitter = null; }, 50);
    } else {
      lastSubmitter = null;
    }
  }, true);
  document.addEventListener('submit', function(e){
    if (e.defaultPrevented) return;
    e.preventDefault();
    var form = e.target;
    var submitter = e.submitter || lastSubmitter;
    lastSubmitter = null;
    clearTimeout(lastSubmitterTimer);
    handleContainedForm(form, submitter);
  });
  try {
    if (typeof HTMLFormElement !== 'undefined' && HTMLFormElement.prototype) {
      HTMLFormElement.prototype.submit = function() {
        handleContainedForm(this, null);
      };
      HTMLFormElement.prototype.requestSubmit = function(submitter) {
        var ev = new Event('submit', { bubbles: true, cancelable: true });
        if (submitter) {
          try { Object.defineProperty(ev, 'submitter', { value: submitter }); } catch(err) {}
        }
        var notCanceled = this.dispatchEvent(ev);
        if (notCanceled && !ev.defaultPrevented) {
          handleContainedForm(this, submitter || null);
        }
      };
    }
  } catch (e) {}
  window.__ocongNav = triggerContainedNav;
  try {
    if (typeof Location !== 'undefined' && Location.prototype) {
      Location.prototype.assign = function(url) { triggerContainedNav(url); };
      Location.prototype.replace = function(url) { triggerContainedNav(url); };
    }
  } catch (e) {}
  window.open = function(url) {
    if (url) triggerContainedNav(url);
    return null;
  };
  document.addEventListener('click', function(e){
    if (e.defaultPrevented) return;
    var link = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!link) return;
    var rawHref = link.getAttribute('href') || '';
    if (!rawHref || /^javascript:/i.test(rawHref)) return;
    if (link.hasAttribute('target')) link.removeAttribute('target');
    e.preventDefault();
    triggerContainedNav(rawHref);
  });
  if (Array.isArray(OCONG_META_REFRESHES) && OCONG_META_REFRESHES.length > 0) {
    OCONG_META_REFRESHES.forEach(function(item){
      setTimeout(function(){
        triggerContainedNav(item && item.url ? item.url : '');
      }, (item && item.delayMs) || 0);
    });
  }
})();
</script>`;

  const injectedHead = [importMapScript, consoleBridgeScript].filter(Boolean).join('\n');
  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head[^>]*>/i, (m) => `${m}\n${injectedHead}`);
  } else if (/<html[^>]*>/i.test(html)) {
    html = html.replace(/<html[^>]*>/i, (m) => `${m}\n<head>${injectedHead}</head>`);
  } else {
    html = `<!DOCTYPE html><html><head>${injectedHead}</head><body>\n${html}\n</body></html>`;
  }
  return html;
}


