'use strict';

/** Shortcut to the translator the preload exposed. */
const T = (key, vars) => window.i18n.t(key, vars);

(() => {
  const els = {
    saveDir: document.getElementById('save-dir'),
    saveHint: document.getElementById('save-hint'),
    saveMode: document.getElementById('save-mode'),
    langRow: document.getElementById('lang-row'),
    autoLaunch: document.getElementById('auto-launch'),
    version: document.getElementById('app-version'),
    checkUpdate: document.getElementById('btn-check-update'),
    updateRow: document.getElementById('update-row'),
    updateStatus: document.getElementById('update-status'),
    updateAction: document.getElementById('btn-update-action'),
    autoUpdate: document.getElementById('auto-update'),
    status: document.getElementById('status'),
    modeList: document.getElementById('mode-list'),
  };

  const LABELS = { capture: 'settings.capture', record: 'settings.record', ocr: 'settings.ocr' };

  // Each mode by the name the mode bar gives it.
  const MODE_NAMES = {
    capture: 'overlay.modeCapture',
    long: 'overlay.modeLong',
    record: 'overlay.modeRecord',
    text: 'overlay.modeText',
  };
  // The modes with a hotkey of their own — OPENERS in src/main/modes.js; main
  // refuses a save that leaves none on. One has to stay on: Scrolling alone
  // could not be opened at all.
  const OPENERS = ['capture', 'record', 'text'];
  // Which mode each hotkey row opens — SHORTCUT_MODES there.
  const HOTKEY_MODES = { capture: 'capture', record: 'record', ocr: 'text' };

  const ARROW = (d) =>
    `<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" ` +
    `stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  const ARROW_UP = ARROW('M2.5 7.5 L6 4 L9.5 7.5');
  const ARROW_DOWN = ARROW('M2.5 4.5 L6 8 L9.5 4.5');

  let current = null; // the settings as shown
  let defaults = null;
  let listening = null; // which hotkey button is capturing right now
  // Start-with-Windows lives in the registry, not settings.json, so something
  // else (`task autostart:on|off`) can flip it while this window is open. Keep
  // what the registry last said, so a save only touches it when the user
  // actually changed it here.
  let registryAutoLaunch = false;
  let update = { status: 'idle' }; // the updater's state, as main last reported it
  let saving = Promise.resolve(); // saves run one after another, in order
  let statusTimer = null;

  init();

  async function init() {
    const data = await window.took.load();
    defaults = data.defaults;
    current = data.settings;
    current.autoLaunch = Boolean(data.autoLaunch);
    registryAutoLaunch = current.autoLaunch;
    els.version.textContent = data.version;
    renderUpdate(data.update);

    wire();
    // After wire(), not before: the language buttons do not exist until
    // buildLanguages() has run, so an earlier render could not mark one active.
    render();
    idle();
  }

  function render() {
    document.querySelectorAll('.hotkey').forEach((btn) => {
      if (btn === listening) return;
      btn.textContent = pretty(current.shortcuts[btn.dataset.key]);
    });
    els.saveDir.value = current.saveDir || defaults.saveDirLabel;

    const ask = current.saveMode === 'ask';
    els.saveHint.textContent = T(ask ? 'settings.saveAskHint' : 'settings.saveDirectHint');
    els.saveMode.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.classList.toggle('is-on', btn.dataset.mode === (ask ? 'ask' : 'direct'));
    });

    els.langRow.querySelectorAll('.lang').forEach((btn) => {
      btn.classList.toggle('is-on', btn.dataset.lang === current.language);
    });

    els.autoLaunch.checked = current.autoLaunch;
    els.autoUpdate.checked = current.autoUpdate;
    // A downloaded update says whether it installs itself, which this switch decides.
    renderUpdate(update);
    renderModes();
  }

  // -------------------------------------------------------------------------
  // modes
  // -------------------------------------------------------------------------

  /** A row per mode: its tick, and buttons to move it along the bar. */
  function buildModes() {
    current.modes.forEach(({ id }) => {
      const row = document.createElement('li');
      row.className = 'mode-row';
      row.dataset.mode = id;
      row.innerHTML = `
        <label class="check">
          <input type="checkbox" />
          <i></i>
          <span>${T(MODE_NAMES[id])}</span>
        </label>
        <div class="mode-moves">
          <button class="move-up" type="button" title="${T('settings.moveUp')}">${ARROW_UP}</button>
          <button class="move-down" type="button" title="${T('settings.moveDown')}">${ARROW_DOWN}</button>
        </div>`;
      row.querySelector('input').addEventListener('change', (e) => change(() => switchMode(id, e.target.checked)));
      row.querySelector('.move-up').addEventListener('click', () => change(() => moveMode(id, -1)));
      row.querySelector('.move-down').addEventListener('click', () => change(() => moveMode(id, 1)));
      els.modeList.appendChild(row);
    });
  }

  function switchMode(id, on) {
    const next = current.modes.map((m) => (m.id === id ? { ...m, on } : m));
    // Its box is disabled, but a change must never leave nothing to open a
    // capture with; render() puts the tick back.
    if (next.some((m) => m.on && OPENERS.includes(m.id))) current.modes = next;
  }

  function moveMode(id, step) {
    const modes = [...current.modes];
    const from = modes.findIndex((m) => m.id === id);
    const to = from + step;
    if (from < 0 || to < 0 || to >= modes.length) return;
    [modes[from], modes[to]] = [modes[to], modes[from]];
    current.modes = modes;
  }

  function renderModes() {
    // Moving a row takes the focus off the button that moved it; it goes back.
    const focused = els.modeList.contains(document.activeElement) ? document.activeElement : null;
    const openersOn = current.modes.filter((m) => m.on && OPENERS.includes(m.id));

    current.modes.forEach((mode, i) => {
      const row = els.modeList.querySelector(`[data-mode="${mode.id}"]`);
      if (!row) return;
      if (els.modeList.children[i] !== row) els.modeList.insertBefore(row, els.modeList.children[i]);

      const box = row.querySelector('input');
      const locked = mode.on && openersOn.length === 1 && openersOn[0].id === mode.id;
      box.checked = mode.on;
      box.disabled = locked;
      row.querySelector('.check').title = locked ? T('settings.keepOne') : '';
      row.querySelector('.move-up').disabled = i === 0;
      row.querySelector('.move-down').disabled = i === current.modes.length - 1;
    });
    if (focused) {
      // The arrow that just took its row to the top or the bottom is disabled
      // now, and would drop the focus; the row's other arrow takes it instead.
      const next = focused.disabled
        ? focused.closest('.mode-row').querySelector('.mode-moves button:not(:disabled)')
        : focused;
      if (next) next.focus();
    }

    // A hotkey whose mode is off is kept, and does nothing until it is back on.
    document.querySelectorAll('.hotkey').forEach((btn) => {
      const on = current.modes.some((m) => m.id === HOTKEY_MODES[btn.dataset.key] && m.on);
      const row = btn.closest('.row');
      row.classList.toggle('off', !on);
      row.title = on ? '' : T('settings.modeOffHotkey');
    });
  }

  /**
   * Checking and installing happen when their buttons are pressed — only the
   * automatic-updates switch is a setting.
   */
  function renderUpdate(state) {
    update = state || { status: 'idle' };
    const { status, version, percent, message } = update;

    const text = {
      checking: T('update.checking'),
      latest: T('update.latest'),
      available: T('update.available', { version }),
      downloading: T('update.downloading', { version, percent: percent || 0 }),
      // Automatic updates install it once nobody is at the computer — unless
      // main says this one cannot install itself (it needs an administrator,
      // or it was tried before and did not take).
      ready: T(current.autoUpdate && update.selfInstall ? 'update.readyAuto' : 'update.ready', { version }),
      error: T('update.error', { message }),
      unsupported: T('update.unsupported'),
    }[status];
    els.updateRow.classList.toggle('hidden', !text);
    els.updateStatus.textContent = text || '';
    els.updateStatus.classList.toggle('warn', status === 'error');

    const action = { available: T('update.download'), ready: T('update.install') }[status];
    els.updateAction.classList.toggle('hidden', !action);
    els.updateAction.textContent = action || '';

    els.checkUpdate.disabled = status === 'checking' || status === 'downloading';
  }

  function buildLanguages() {
    // Never let one missing field take the whole window down — the rest of the
    // settings are still usable without a language picker.
    const languages = defaults.languages || [];
    if (!languages.length) return;

    els.langRow.innerHTML = languages
      .map(
        (l) => `<button class="lang radio rec-radio" data-lang="${l.code}" type="button">
            <i class="dot"></i><span>${l.label}</span>
          </button>`
      )
      .join('');

    els.langRow.querySelectorAll('.lang').forEach((btn) => {
      btn.addEventListener('click', () => change(() => (current.language = btn.dataset.lang)));
    });
  }

  function wire() {
    buildLanguages();
    buildModes();

    els.autoLaunch.addEventListener('change', () => change(() => (current.autoLaunch = els.autoLaunch.checked)));
    els.autoUpdate.addEventListener('change', () => change(() => (current.autoUpdate = els.autoUpdate.checked)));

    els.checkUpdate.addEventListener('click', async () => renderUpdate(await window.took.checkUpdate()));
    els.updateAction.addEventListener('click', async () => {
      if (update.status === 'available') renderUpdate(await window.took.downloadUpdate());
      else if (update.status === 'ready') window.took.installUpdate();
    });
    window.took.onUpdate(renderUpdate);

    document.querySelectorAll('.hotkey').forEach((btn) => {
      btn.addEventListener('click', () => startListening(btn));
    });

    document.querySelectorAll('[data-reset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        stopListening();
        setHotkey(btn.dataset.reset, defaults.shortcuts[btn.dataset.reset]);
      });
    });

    document.getElementById('btn-browse').addEventListener('click', async () => {
      const dir = await window.took.pickDir(current.saveDir);
      if (dir) change(() => (current.saveDir = dir));
    });

    document.getElementById('btn-open').addEventListener('click', () => window.took.openDir());
    document.getElementById('btn-reset-dir').addEventListener('click', () => change(() => (current.saveDir = null)));
    els.saveMode.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => change(() => (current.saveMode = btn.dataset.mode)));
    });

    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', stopListening);
  }

  // -------------------------------------------------------------------------
  // hotkey capture
  // -------------------------------------------------------------------------

  function startListening(btn) {
    stopListening();
    listening = btn;
    btn.classList.add('listening');
    btn.textContent = T('settings.listening');
    clearError();
  }

  function stopListening() {
    if (!listening) return;
    listening.classList.remove('listening');
    listening = null;
    render();
  }

  function onKeyDown(e) {
    if (!listening) {
      if (e.key === 'Escape') window.took.close();
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    if (e.key === 'Escape') return stopListening();

    const accelerator = toAccelerator(e);
    if (!accelerator) return; // modifiers alone, keep waiting

    const key = listening.dataset.key;
    stopListening();
    setHotkey(key, accelerator);
  }

  /**
   * Give a hotkey a new combination — unless another of them has it already:
   * of two on one combination only one could ever fire. That holds for a
   * switched-off mode's hotkey too, which counts again once the mode is on.
   */
  function setHotkey(key, accelerator) {
    const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
    const owner = Object.keys(current.shortcuts).find((other) => other !== key && same(current.shortcuts[other], accelerator));
    if (owner) {
      showError(T('settings.sameHotkey', { name: T(LABELS[owner] || owner) }));
      return;
    }
    change(() => (current.shortcuts[key] = accelerator));
  }

  /**
   * Build an Electron accelerator from a key event. Uses e.code rather than
   * e.key so the result does not shift with the keyboard layout or with Shift
   * being held (Shift+2 must stay "2", not "@").
   */
  function toAccelerator(e) {
    const parts = [];
    if (e.ctrlKey) parts.push('CommandOrControl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    if (e.metaKey) parts.push('Super');

    const key = codeToKey(e.code);
    if (!key) return null;

    // A bare key would swallow that key system-wide; require a modifier.
    if (!parts.length) return null;

    parts.push(key);
    return parts.join('+');
  }

  function codeToKey(code) {
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^Numpad[0-9]$/.test(code)) return `num${code.slice(6)}`;
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;

    return {
      Space: 'Space',
      Tab: 'Tab',
      Enter: 'Return',
      Backspace: 'Backspace',
      Delete: 'Delete',
      Insert: 'Insert',
      Home: 'Home',
      End: 'End',
      PageUp: 'PageUp',
      PageDown: 'PageDown',
      ArrowUp: 'Up',
      ArrowDown: 'Down',
      ArrowLeft: 'Left',
      ArrowRight: 'Right',
      Minus: '-',
      Equal: '=',
      BracketLeft: '[',
      BracketRight: ']',
      Backslash: '\\',
      Semicolon: ';',
      Quote: "'",
      Comma: ',',
      Period: '.',
      Slash: '/',
      Backquote: '`',
    }[code] || null;
  }

  function pretty(accelerator) {
    return String(accelerator)
      .replace('CommandOrControl', 'Ctrl')
      .replace('Super', 'Win')
      .split('+')
      .join(' + ');
  }

  // -------------------------------------------------------------------------
  // saving — every change, as it is made
  // -------------------------------------------------------------------------

  /** Apply a change from the window, show it, and save it if anything moved. */
  function change(apply) {
    const before = JSON.stringify(current);
    apply();
    clearError();
    render();
    if (JSON.stringify(current) !== before) {
      saving = saving.then(save).catch((err) => showError(err.message || T('settings.saveFailed')));
    }
  }

  async function save() {
    const payload = { ...current };
    delete payload.autoLaunch;
    if (current.autoLaunch !== registryAutoLaunch) payload.autoLaunch = current.autoLaunch;

    const result = await window.took.save(payload);
    registryAutoLaunch = result.autoLaunch;

    if (result.ok) {
      current.autoLaunch = result.autoLaunch;
      render();
      // On a language change main rebuilds this window in the new language.
      setStatus(T('settings.saved'), 'saved');
      statusTimer = setTimeout(idle, 1500);
      return;
    }

    // Refused: show what is actually in effect again — all of it, since the
    // refused save carried every setting, not just the one that failed — and why.
    current = { ...result.settings, autoLaunch: result.autoLaunch };
    render();
    if (result.conflicts && result.conflicts.length) {
      // A hotkey that would not register: a new combination is dropped for the
      // old one; a mode switched back on stays off until its hotkey is changed.
      const list = (names) => names.join(T('settings.listSeparator'));
      const changed = result.conflicts.filter((k) => payload.shortcuts[k] !== result.settings.shortcuts[k]);
      const reopened = result.conflicts.filter((k) => !changed.includes(k));
      const messages = [];
      if (changed.length) messages.push(T('settings.conflict', { names: list(changed.map((k) => T(LABELS[k] || k))) }));
      if (reopened.length) {
        messages.push(T('settings.modeHotkeyTaken', { modes: list(reopened.map((k) => T(MODE_NAMES[HOTKEY_MODES[k]] || k))) }));
      }
      showError(messages.join(' '));
      return;
    }
    showError(result.message || T('settings.saveFailed'));
  }

  function setStatus(text, kind) {
    clearTimeout(statusTimer);
    els.status.textContent = text;
    els.status.className = kind;
  }

  function idle() {
    setStatus(T('settings.autoSaves'), '');
  }

  function showError(message) {
    setStatus(message, 'warn');
  }

  function clearError() {
    if (els.status.classList.contains('warn')) idle();
  }
})();
