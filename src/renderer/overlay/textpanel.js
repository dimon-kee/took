'use strict';

/**
 * The recognised-text panel beside the selection in Text mode.
 *
 * The text is editable as it stands — a misread character is fixed by
 * clicking into it and typing. Links in it are marked with the CSS Custom
 * Highlight API rather than wrapped in elements, so the text stays one plain
 * run: typing, undo and an input method all work as in any text field, and
 * the links are found again as it changes. A click places the caret, links
 * included; hovering a link floats an Open button above it.
 *
 * The overlay owns the keyboard until the text has focus; from then on the
 * panel takes the keys that finish the capture itself.
 */
window.TookTextPanel = (() => {
  // Scoped inside the IIFE: the overlay loads several classic scripts into one
  // global scope, and a top-level const T in more than one of them is a
  // redeclaration SyntaxError that stops the later script from loading at all.
  const T = (key, vars) => window.i18n.t(key, vars);

  const GAP = 10;
  const HIGHLIGHT = 'took-link';

  const REASONS = {
    unavailable: 'ocr.unavailable',
    crashed: 'ocr.crashed',
    timeout: 'ocr.timeout',
    failed: 'ocr.unreadable',
  };

  /**
   * @param hooks { copy(text), open(href), cancel(), retry(), findLinks(text),
   *                encodeQR(text), copyImage(dataURL), saveImage(dataURL) }
   */
  function create(root, hooks) {
    const el = document.createElement('div');
    el.className = 'textpanel hidden';
    el.innerHTML = `
      <div class="tp-head">
        <span class="tp-title"></span>
        <div class="tp-tools">
          <button class="tp-qr" type="button" title="${T('ocr.makeQr')}">${window.TookIcons.qr}</button>
          <button class="tp-close" type="button" title="${T('ocr.close')}">
            <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor"
              stroke-width="2" stroke-linecap="round"><path d="M5.5 5.5 L14.5 14.5 M14.5 5.5 L5.5 14.5"/></svg>
          </button>
        </div>
      </div>
      <div class="tp-status">
        <span class="tp-message"></span>
        <button class="tp-retry" type="button">${T('ocr.retry')}</button>
      </div>
      <div class="tp-text" contenteditable="plaintext-only" spellcheck="false"></div>
      <button class="tp-open hidden" type="button">${T('ocr.open')} ↗</button>
      <button class="tp-copy" type="button">${T('ocr.copyAll')}<span class="tp-key">Enter</span></button>
      <div class="tp-qrview hidden">
        <canvas class="tp-qrcode"></canvas>
        <div class="tp-qrnote"></div>
        <div class="tp-qractions">
          <button class="tp-qrcopy" type="button">${T('ocr.copyImage')}<span class="tp-key">Enter</span></button>
          <button class="tp-qrsave" type="button">${T('ocr.saveImage')}</button>
          <button class="tp-qrback" type="button">${T('ocr.backToText')}</button>
        </div>
      </div>`;
    root.appendChild(el);

    const panel = {
      el,
      hooks,
      state: 'idle', // idle | reading | result | empty | error
      view: 'text', // text | qr — which a result is showing
      qr: null, // the code on show, or null when the text was too long for one
      picked: '', // what was selected as the QR button was pressed
      links: [],
      hovered: null,
      hideTimer: null,
      composing: false,
      els: {
        title: el.querySelector('.tp-title'),
        qr: el.querySelector('.tp-qr'),
        status: el.querySelector('.tp-status'),
        message: el.querySelector('.tp-message'),
        retry: el.querySelector('.tp-retry'),
        text: el.querySelector('.tp-text'),
        open: el.querySelector('.tp-open'),
        copy: el.querySelector('.tp-copy'),
        qrview: el.querySelector('.tp-qrview'),
        qrcode: el.querySelector('.tp-qrcode'),
        qrnote: el.querySelector('.tp-qrnote'),
        qrcopy: el.querySelector('.tp-qrcopy'),
        qrsave: el.querySelector('.tp-qrsave'),
      },
    };
    const { text, open } = panel.els;

    // The overlay reads a mousedown anywhere as the start of a new selection,
    // and a right click as a step back; neither should happen in here.
    el.addEventListener('mousedown', (e) => e.stopPropagation());
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    el.querySelector('.tp-close').addEventListener('click', () => hooks.cancel());
    panel.els.copy.addEventListener('click', () => hooks.copy(textOf(panel)));
    panel.els.retry.addEventListener('click', () => hooks.retry());

    // Pressing the button moves focus off the text; what was selected there is
    // read first. From the keyboard there is no press, but focusing a button
    // leaves the text's selection in place, so it is still there to read.
    panel.els.qr.addEventListener('mousedown', () => (panel.picked = selectedText(panel)));
    panel.els.qr.addEventListener('click', () => {
      const picked = panel.picked || selectedText(panel);
      panel.picked = '';
      showQR(panel, picked);
    });
    panel.els.qrcopy.addEventListener('click', () => copyQR(panel));
    panel.els.qrsave.addEventListener('click', () => saveQR(panel));
    el.querySelector('.tp-qrback').addEventListener('click', () => {
      panel.view = 'text';
      sync(panel);
      replace(panel);
    });

    // An input method's candidates are not text yet; find links once they are.
    text.addEventListener('compositionstart', () => (panel.composing = true));
    text.addEventListener('compositionend', () => {
      panel.composing = false;
      markLinks(panel);
    });
    text.addEventListener('input', () => {
      if (!panel.composing) markLinks(panel);
      hideOpen(panel, 0);
    });

    text.addEventListener('keydown', (e) => {
      // Typing belongs to the text, not to the overlay's shortcuts.
      e.stopPropagation();
      // Enter also picks an input method's candidate; that one is not ours.
      if (e.isComposing || e.keyCode === 229) return;
      const mod = e.ctrlKey || e.metaKey;

      if (e.key === 'Escape') {
        e.preventDefault();
        hooks.cancel();
      } else if (e.key === 'Enter' && !e.shiftKey && !mod) {
        // Shift+Enter is the line break.
        e.preventDefault();
        hooks.copy(textOf(panel));
      } else if (mod && (e.key === 'c' || e.key === 'C')) {
        e.preventDefault();
        hooks.copy(selectedText(panel) || textOf(panel));
      }
    });

    text.addEventListener('mousemove', (e) => hoverAt(panel, e.clientX, e.clientY));
    text.addEventListener('mouseleave', () => hideOpen(panel));
    text.addEventListener('scroll', () => hideOpen(panel, 0));
    open.addEventListener('mouseenter', () => clearTimeout(panel.hideTimer));
    open.addEventListener('mouseleave', () => hideOpen(panel));
    open.addEventListener('click', () => {
      if (panel.hovered) hooks.open(panel.hovered.href);
    });

    // The panel grows — a QR code is taller than a line or two, and so is text
    // typed into it — and must not grow off the screen: placed again whenever
    // its size changes, against the region it was last placed beside.
    new ResizeObserver(() => replace(panel)).observe(el);

    sync(panel);
    return panel;
  }

  function show(panel, visible) {
    if (!panel) return;
    panel.el.classList.toggle('hidden', !visible);
    if (visible) return;
    hideOpen(panel, 0);
    // Whatever shows the panel again reads the region again. A QR code kept
    // meanwhile would be one nobody can see, there for Ctrl+S to save.
    if (panel.view === 'qr') {
      panel.view = 'text';
      sync(panel);
    }
  }

  function shown(panel) {
    return Boolean(panel) && !panel.el.classList.contains('hidden');
  }

  /** Place it again where it was last placed, for its size as it is now. */
  function replace(panel) {
    if (panel.placedAt) place(panel, ...panel.placedAt);
  }

  /** Beside the selection: right if it fits, else left, else inside its right edge. */
  function place(panel, sel, viewW, viewH, workArea) {
    if (!panel || !sel) return;
    panel.placedAt = [sel, viewW, viewH, workArea];
    const wa = workArea || { x: 0, y: 0, width: viewW, height: viewH };
    const w = panel.el.offsetWidth;
    const h = panel.el.offsetHeight;

    let left;
    if (sel.x + sel.w + GAP + w <= wa.x + wa.width - 6) left = sel.x + sel.w + GAP;
    else if (sel.x - GAP - w >= wa.x + 6) left = sel.x - GAP - w;
    else left = sel.x + sel.w - w - GAP;
    left = clamp(left, wa.x + 6, wa.x + wa.width - w - 6);
    const top = clamp(sel.y, wa.y + 6, wa.y + wa.height - h - 6);

    panel.el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  function reading(panel) {
    panel.state = 'reading';
    setText(panel, '');
    sync(panel);
  }

  function setLines(panel, lines) {
    const text = lines.join('\n');
    panel.state = text.trim() ? 'result' : 'empty';
    setText(panel, text);
    sync(panel);
  }

  function failed(panel, reason) {
    panel.state = 'error';
    panel.reason = reason;
    setText(panel, '');
    sync(panel);
  }

  /** Text on show. A reading from before a step back is not: the panel is gone. */
  function hasText(panel) {
    return shown(panel) && panel.state === 'result';
  }

  /** The text as it stands, edits included. */
  function text(panel) {
    return textOf(panel);
  }

  /** Text selected in the panel, or '' — a selection elsewhere does not count. */
  function selectedText(panel) {
    const s = window.getSelection();
    if (s.isCollapsed || !panel.els.text.contains(s.anchorNode)) return '';
    return s.toString();
  }

  function selectAll(panel) {
    const range = document.createRange();
    range.selectNodeContents(panel.els.text);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(range);
    panel.els.text.focus();
  }

  // -------------------------------------------------------------------------
  // the text and its links
  // -------------------------------------------------------------------------

  function setText(panel, value) {
    // New text, or none: whatever QR code was showing is of the old, and so is
    // whatever was selected when its button was pressed.
    panel.view = 'text';
    panel.qr = null;
    panel.picked = '';
    panel.els.text.textContent = value;
    hideOpen(panel, 0);
    markLinks(panel);
  }

  // -------------------------------------------------------------------------
  // QR code
  // -------------------------------------------------------------------------

  // The margin the standard asks for around a code, in modules.
  const QUIET = 4;
  // Shown at about this size, in CSS px, and up to the panel's whole width
  // when that is what it takes to keep a module at least QR_DENSE device
  // pixels — about what a phone needs to read it off a screen.
  const QR_SHOWN = 232;
  const QR_MAX = 356;
  const QR_DENSE = 3;
  // Per module, in the image that gets copied or saved.
  const QR_EXPORT = 10;

  /** Show a QR code of the selected text, or of all of it. */
  function showQR(panel, picked) {
    // Spaces or a line break alone are not a selection worth a code.
    const chosen = picked && picked.trim() ? picked : '';
    const value = chosen || textOf(panel);
    if (!value.trim()) return; // nothing to make a code of

    panel.qr = panel.hooks.encodeQR(value);
    panel.view = 'qr';
    hideOpen(panel, 0);

    let note = panel.qr ? T(chosen ? 'ocr.qrOfSelection' : 'ocr.qrOfAll', { count: [...value].length }) : T('ocr.qrTooLong');
    if (panel.qr) {
      // Whole device pixels per module, so every module is the same size and
      // the edges stay sharp.
      const dpr = window.devicePixelRatio;
      const span = panel.qr.size + QUIET * 2;
      let px = Math.floor((QR_SHOWN * dpr) / span);
      if (px < QR_DENSE) px = Math.max(1, Math.floor((QR_MAX * dpr) / span));
      const canvas = panel.els.qrcode;
      drawQR(canvas, panel.qr, px);
      canvas.style.width = canvas.style.height = `${canvas.width / dpr}px`;
      if (px < QR_DENSE) note += `\n${T('ocr.qrDense')}`;
    }
    panel.els.qrnote.textContent = note;
    sync(panel);
    // Taller than the text was: placed again now rather than whenever the
    // ResizeObserver next gets a frame.
    replace(panel);
  }

  function drawQR(canvas, { size, modules }, scale) {
    canvas.width = canvas.height = (size + QUIET * 2) * scale;
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = '#000';
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (modules[r * size + c]) g.fillRect((c + QUIET) * scale, (r + QUIET) * scale, scale, scale);
      }
    }
  }

  /** The code as a PNG, large enough to print or paste anywhere. */
  function qrImage(panel) {
    const canvas = document.createElement('canvas');
    drawQR(canvas, panel.qr, QR_EXPORT);
    return canvas.toDataURL('image/png');
  }

  /** A QR code on show — not one left behind a hidden panel. */
  function isQR(panel) {
    return shown(panel) && panel.view === 'qr';
  }

  function copyQR(panel) {
    if (panel.qr) panel.hooks.copyImage(qrImage(panel));
  }

  function saveQR(panel) {
    if (panel.qr) panel.hooks.saveImage(qrImage(panel));
  }

  /**
   * The editable text in reading order, with where each part of it lives:
   * text nodes as they are, a <br> or the start of a block as a line break.
   */
  function walk(panel) {
    const parts = [];
    let value = '';
    const visit = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        parts.push({ node, start: value.length });
        value += node.data;
      } else if (node.nodeName === 'BR') {
        value += '\n';
      } else {
        if (node !== panel.els.text && /^(DIV|P)$/.test(node.nodeName) && value && !value.endsWith('\n')) value += '\n';
        node.childNodes.forEach(visit);
      }
    };
    visit(panel.els.text);
    return { value, parts };
  }

  function textOf(panel) {
    return walk(panel).value;
  }

  /** A DOM position for an offset into the walked text. */
  function locate(parts, offset) {
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      if (offset >= p.start) return { node: p.node, offset: Math.min(offset - p.start, p.node.data.length) };
    }
    return null;
  }

  /** Find the links in the text as it is now, and mark them. */
  function markLinks(panel) {
    const { value, parts } = walk(panel);
    panel.links = panel.hooks.findLinks(value).map((link) => {
      const range = document.createRange();
      const from = locate(parts, link.start);
      const to = locate(parts, link.end);
      if (from && to) {
        range.setStart(from.node, from.offset);
        range.setEnd(to.node, to.offset);
      }
      return { ...link, range };
    });
    if (window.CSS && CSS.highlights) {
      CSS.highlights.set(HIGHLIGHT, new Highlight(...panel.links.map((l) => l.range)));
    }
  }

  /** Float the Open button over the link under the pointer, if there is one. */
  function hoverAt(panel, x, y) {
    const hit = panel.links.find((link) =>
      [...link.range.getClientRects()].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
    );
    if (!hit) {
      hideOpen(panel);
      return;
    }
    clearTimeout(panel.hideTimer);
    if (panel.hovered === hit) return;
    panel.hovered = hit;

    // Above the line the pointer is on — a link can wrap onto the next.
    const rect = [...hit.range.getClientRects()].find((r) => y >= r.top && y <= r.bottom) || hit.range.getBoundingClientRect();
    const box = panel.el.getBoundingClientRect();
    const open = panel.els.open;
    open.title = hit.href;
    open.classList.remove('hidden');
    const above = rect.top - box.top - open.offsetHeight - 4;
    const top = above >= 4 ? above : rect.bottom - box.top + 4;
    const left = clamp(Math.min(x, rect.right) - box.left - open.offsetWidth / 2, 4, box.width - open.offsetWidth - 4);
    open.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  /** Hide the Open button — after a moment, so the pointer can get to it. */
  function hideOpen(panel, delay = 180) {
    clearTimeout(panel.hideTimer);
    panel.hideTimer = setTimeout(() => {
      panel.hovered = null;
      panel.els.open.classList.add('hidden');
    }, delay);
  }

  function sync(panel) {
    const { state, view, els } = panel;
    const result = state === 'result';
    const showText = result && view === 'text';
    const qrShown = result && view === 'qr';

    els.title.textContent = qrShown ? T('ocr.qrTitle') : T('ocr.title');
    els.status.classList.toggle('hidden', result);
    els.status.classList.toggle('error', state === 'error');
    els.retry.classList.toggle('hidden', state !== 'error');
    if (state === 'reading') els.message.textContent = T('ocr.reading');
    else if (state === 'empty') els.message.textContent = T('ocr.empty');
    else if (state === 'error') els.message.textContent = `${T('ocr.failed')}${T(REASONS[panel.reason] || 'ocr.unreadable')}`;

    els.text.classList.toggle('hidden', !showText);
    els.copy.classList.toggle('hidden', !showText);
    els.qr.classList.toggle('hidden', !showText);

    els.qrview.classList.toggle('hidden', !qrShown);
    // Taller than the text it replaces; the cap meant for long text would cut
    // the buttons off on a short screen.
    panel.el.classList.toggle('qr', qrShown);
    // Too much text: the note says so, and there is nothing to copy or save.
    els.qrcode.classList.toggle('hidden', !panel.qr);
    els.qrcopy.classList.toggle('hidden', !panel.qr);
    els.qrsave.classList.toggle('hidden', !panel.qr);
    els.qrnote.classList.toggle('warn', qrShown && !panel.qr);
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  return {
    create,
    show,
    place,
    reading,
    setLines,
    failed,
    hasText,
    text,
    selectedText,
    selectAll,
    isQR,
    copyQR,
    saveQR,
  };
})();
