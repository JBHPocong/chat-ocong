export function computeEnclosingScopes(doc, targetLineNum, lang) {
  if (!doc || targetLineNum <= 1) return [];
  const total = Math.min(doc.lines, targetLineNum);
  const stack = [];

  if (lang === 'python') {
    for (let ln = 1; ln <= total; ln++) {
      const raw = doc.line(ln).text;
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const indent = raw.match(/^\s*/)?.[0]?.length || 0;
      while (stack.length > 0 && indent <= stack[stack.length - 1].indent) {
        stack.pop();
      }
      const m = trimmed.match(/^(?:async\s+)?(def|class)\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (m) {
        stack.push({ label: `${m[1]} ${m[2]}`, line: ln, indent });
      }
    }
    return stack.slice(0, 3);
  }

  let braceDepth = 0;
  for (let ln = 1; ln <= total; ln++) {
    const raw = doc.line(ln).text;
    const trimmed = raw.trim();
    const prevDepth = braceDepth;

    // Count braces on line simply outside quotes
    let inQ = '';
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (inQ) {
        if (ch === '\\') { i++; continue; }
        if (ch === inQ) inQ = '';
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') { inQ = ch; continue; }
      if (ch === '/' && raw[i + 1] === '/') break;
      if (ch === '{') braceDepth++;
      else if (ch === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
        while (stack.length > 0 && braceDepth < stack[stack.length - 1].depth) {
          stack.pop();
        }
      }
    }

    if (braceDepth > prevDepth && ln < targetLineNum) {
      let label = '';
      if (['css', 'scss', 'sass'].includes(lang)) {
        const cssM = trimmed.match(/^([^{]+)\{/);
        if (cssM) label = cssM[1].trim().slice(0, 44);
      } else {
        const fnM = trimmed.match(/^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function\*?|class|interface|type|func)\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
        const arrowM = trimmed.match(/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s*)?\(/);
        const methodM = trimmed.match(/^(?:async\s+|public\s+|private\s+|protected\s+|static\s+)*([A-Za-z_$][A-Za-z0-9_$]*)\s*\([^)]*\)\s*\{/);
        if (fnM) label = fnM[1];
        else if (arrowM) label = arrowM[1];
        else if (methodM && !['if', 'for', 'while', 'switch', 'catch'].includes(methodM[1])) label = methodM[1];
      }
      if (label) {
        stack.push({ label, line: ln, depth: braceDepth });
      }
    }
  }
  return stack.slice(0, 3);
}

export function createStickyScrollController(editorView, getLang, isEnabledFn) {
  let enabled = Boolean(isEnabledFn ? isEnabledFn() : true);
  let rafId = 0;

  const bar = document.createElement('div');
  bar.className = 'cm-sticky-scroll-bar hidden';
  bar.setAttribute('aria-label', 'Sticky Scroll Scope');

  const updateNow = () => {
    rafId = 0;
    if (!enabled || !editorView || !editorView.dom.isConnected) {
      bar.classList.add('hidden');
      return;
    }
    const scroller = editorView.scrollDOM;
    if (!scroller || scroller.scrollTop < 14) {
      bar.classList.add('hidden');
      return;
    }
    let topPos = null;
    if (typeof editorView.lineBlockAtHeight === 'function') {
      try {
        topPos = editorView.lineBlockAtHeight(scroller.scrollTop + 4).from;
      } catch {}
    }
    if (topPos == null) {
      const rect = scroller.getBoundingClientRect();
      topPos = editorView.posAtCoords({ x: rect.left + 72, y: rect.top + 8 }, false);
    }
    if (topPos == null) {
      bar.classList.add('hidden');
      return;
    }
    const topLine = editorView.state.doc.lineAt(topPos).number;
    const scopes = computeEnclosingScopes(editorView.state.doc, topLine, getLang());
    if (!scopes.length) {
      bar.classList.add('hidden');
      return;
    }
    bar.innerHTML = '';
    scopes.forEach((sc, idx) => {
      if (idx > 0) {
        const sep = document.createElement('span');
        sep.className = 'cm-sticky-sep';
        sep.textContent = '›';
        bar.appendChild(sep);
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cm-sticky-crumb';
      btn.textContent = sc.label;
      btn.title = `Lompat ke baris ${sc.line}`;
      btn.addEventListener('click', () => {
        const targetLine = Math.min(editorView.state.doc.lines, Math.max(1, sc.line));
        const info = editorView.state.doc.line(targetLine);
        editorView.dispatch({
          selection: { anchor: info.from },
          scrollIntoView: true
        });
        editorView.focus();
      });
      bar.appendChild(btn);
    });
    bar.classList.remove('hidden');
  };

  const scheduleUpdate = () => {
    if (rafId) return;
    rafId = requestAnimationFrame(updateNow);
  };

  const scroller = editorView.scrollDOM;
  scroller.addEventListener('scroll', scheduleUpdate, { passive: true });

  return {
    dom: bar,
    setEnabled(flag) {
      enabled = Boolean(flag);
      if (!enabled) bar.classList.add('hidden');
      else scheduleUpdate();
      return enabled;
    },
    isEnabled() {
      return enabled;
    },
    notifyUpdate() {
      scheduleUpdate();
    },
    destroy() {
      if (rafId) cancelAnimationFrame(rafId);
      scroller.removeEventListener('scroll', scheduleUpdate);
      bar.remove();
    }
  };
}
