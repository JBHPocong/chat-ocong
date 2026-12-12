export function createMinimapController(editorView, isEnabledFn) {
  let enabled = Boolean(isEnabledFn ? isEnabledFn() : false);
  let rafId = 0;
  let dragging = false;

  const panel = document.createElement('div');
  panel.className = 'cm-minimap-panel hidden';
  panel.setAttribute('aria-hidden', 'true');

  const canvas = document.createElement('canvas');
  canvas.className = 'cm-minimap-canvas';

  const viewportBox = document.createElement('div');
  viewportBox.className = 'cm-minimap-viewport';

  panel.append(canvas, viewportBox);

  const shouldDisplay = () => enabled && window.innerWidth >= 900;

  const updateVisibility = () => {
    const show = shouldDisplay();
    panel.classList.toggle('hidden', !show);
    if (show) scheduleRender();
  };

  const renderNow = () => {
    rafId = 0;
    if (!shouldDisplay() || !editorView || !editorView.dom.isConnected) return;

    const scroller = editorView.scrollDOM;
    const height = Math.max(80, panel.clientHeight || editorView.dom.clientHeight || 240);
    const width = 76;
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const doc = editorView.state.doc;
    const totalLines = doc.lines;
    const lineStep = 2.5;
    const maxDrawLines = Math.floor(height / lineStep);
    const stride = totalLines > maxDrawLines ? totalLines / maxDrawLines : 1;

    const isLight = document.body?.dataset?.theme === 'light';
    const baseColor = isLight ? 'rgba(55, 65, 81, 0.35)' : 'rgba(203, 213, 225, 0.32)';
    const commentColor = isLight ? 'rgba(107, 114, 128, 0.25)' : 'rgba(148, 163, 184, 0.2)';
    const accentColor = isLight ? 'rgba(79, 70, 229, 0.45)' : 'rgba(129, 140, 248, 0.45)';

    for (let i = 0; i < Math.min(totalLines, maxDrawLines); i++) {
      const lineNum = Math.min(totalLines, Math.floor(i * stride) + 1);
      const lineText = doc.line(lineNum).text;
      if (!lineText || !lineText.trim()) continue;
      const leading = Math.min(24, lineText.match(/^\s*/)?.[0]?.length || 0);
      const trimmedLen = Math.min(64, lineText.trimEnd().length - leading);
      if (trimmedLen <= 0) continue;

      const trim = lineText.trim();
      if (trim.startsWith('//') || trim.startsWith('/*') || trim.startsWith('#') || trim.startsWith('<!--')) {
        ctx.fillStyle = commentColor;
      } else if (/^(?:export\s+|function\s+|class\s+|def\s+|func\s+|@media|<[a-z])/i.test(trim)) {
        ctx.fillStyle = accentColor;
      } else {
        ctx.fillStyle = baseColor;
      }

      const x = 6 + leading * 0.85;
      const w = Math.max(4, Math.min(width - x - 4, trimmedLen * 0.82));
      const y = i * lineStep + 1;
      ctx.fillRect(x, y, w, 1.5);
    }

    // Viewport indicator box
    const scrollHeight = Math.max(1, scroller.scrollHeight);
    const contentSpan = Math.min(height, totalLines * lineStep);
    const visibleFrac = Math.min(1, scroller.clientHeight / scrollHeight);
    const topFrac = scroller.scrollTop / scrollHeight;
    const boxH = Math.max(18, contentSpan * visibleFrac);
    const boxTop = Math.min(Math.max(0, contentSpan - boxH), topFrac * contentSpan);
    viewportBox.style.top = `${boxTop}px`;
    viewportBox.style.height = `${boxH}px`;
  };

  const scheduleRender = () => {
    if (rafId || !shouldDisplay()) return;
    rafId = requestAnimationFrame(renderNow);
  };

  const scrollToClientY = (clientY) => {
    if (!editorView) return;
    const rect = panel.getBoundingClientRect();
    const scroller = editorView.scrollDOM;
    const doc = editorView.state.doc;
    const lineStep = 2.5;
    const contentSpan = Math.max(24, Math.min(rect.height || 1, doc.lines * lineStep));
    const relY = Math.max(0, Math.min(contentSpan, clientY - rect.top));
    const frac = relY / contentSpan;
    const targetScroll = frac * Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    scroller.scrollTop = targetScroll;
  };

  panel.addEventListener('mousedown', (e) => {
    e.preventDefault();
    dragging = true;
    scrollToClientY(e.clientY);
    const onMove = (me) => {
      if (dragging) scrollToClientY(me.clientY);
    };
    const onUp = () => {
      dragging = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });

  const scroller = editorView.scrollDOM;
  const onScroll = () => scheduleRender();
  const onResize = () => updateVisibility();
  scroller.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize, { passive: true });

  return {
    dom: panel,
    setEnabled(flag) {
      enabled = Boolean(flag);
      updateVisibility();
      return enabled;
    },
    isEnabled() {
      return enabled;
    },
    notifyUpdate() {
      updateVisibility();
    },
    destroy() {
      if (rafId) cancelAnimationFrame(rafId);
      scroller.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      panel.remove();
    }
  };
}
