'use strict';

/**
 * What the modes switched on in the settings mean outside the overlay: which
 * hotkeys get registered, what the tray lists, and which mode a capture opens
 * in. Kept apart from index.js so the modes check can run the very same code.
 */

// The modes the mode bar can offer, in their standard order.
const MODES = ['capture', 'long', 'record', 'text'];
// Those with a hotkey and a tray entry of their own. Scrolling is reached from
// the mode bar only, so one of these has to stay on to open a capture at all.
const OPENERS = ['capture', 'record', 'text'];

// The mode each hotkey opens.
const SHORTCUT_MODES = { capture: 'capture', record: 'record', ocr: 'text' };

// The modes with a tray entry, each with the hotkey shown beside it.
// Scrolling has none: it is reached from the mode bar.
const TRAY_SHORTCUTS = { capture: 'capture', record: 'record', text: 'ocr' };

/** The hotkeys to register: those whose mode is switched on. */
function activeShortcuts(enabled) {
  return Object.keys(SHORTCUT_MODES).filter((action) => enabled.includes(SHORTCUT_MODES[action]));
}

/** The tray's capture entries: the modes switched on that have one, in the user's order. */
function trayModes(enabled) {
  return enabled.filter((mode) => mode in TRAY_SHORTCUTS);
}

/**
 * The mode a capture opens in: the one its hotkey or tray entry asked for, or —
 * should that one be switched off — the first mode on that can open a capture
 * by itself, never Scrolling.
 */
function openingMode(enabled, asked) {
  if (enabled.includes(asked)) return asked;
  return enabled.find((mode) => OPENERS.includes(mode)) || enabled[0];
}

/**
 * How to register the hotkeys, given the ones a save touched — set anew, or
 * brought back by switching their mode on (settings.touchedShortcuts).
 *
 * The hotkeys of the modes switched on are registered, the untouched ones
 * first: of two on one combination, the one registered second is refused, and
 * that has to be the one just set, not one that worked until now.
 *
 * A switched-off mode's hotkey that was touched is only tried, last, against
 * all of the above: so a combination that would never work is refused as it
 * is set, not found out once the mode is back on.
 */
function shortcutPlan(enabled, touched = []) {
  const active = activeShortcuts(enabled);
  return {
    register: [...active.filter((a) => !touched.includes(a)), ...active.filter((a) => touched.includes(a))],
    tryOut: touched.filter((action) => Object.hasOwn(SHORTCUT_MODES, action) && !active.includes(action)),
  };
}

/**
 * Carry out a shortcutPlan. Electron's globalShortcut comes in as `shortcut`,
 * so the modes check can run this very code; `accelerators` and `handlers` are
 * by action. A hotkey only tried is let go again at once.
 * @returns the actions whose hotkey did not register — taken by another
 *          program, or by one of Took's own registered before it
 */
function registerShortcuts(shortcut, { register, tryOut }, accelerators, handlers) {
  const take = (action, handler) => {
    const accelerator = accelerators[action];
    try {
      if (shortcut.register(accelerator, handler)) return true;
      console.warn(`[took] 无法注册快捷键 ${accelerator}，可能被其他程序占用`);
    } catch (err) {
      // A malformed accelerator throws instead of returning false.
      console.warn(`[took] 快捷键 ${accelerator} 无效:`, err.message);
    }
    return false;
  };

  const failed = register.filter((action) => !take(action, handlers[action]));
  tryOut.forEach((action) => {
    if (take(action, () => {})) shortcut.unregister(accelerators[action]);
    else failed.push(action);
  });
  return failed;
}

module.exports = {
  MODES,
  OPENERS,
  SHORTCUT_MODES,
  TRAY_SHORTCUTS,
  activeShortcuts,
  trayModes,
  openingMode,
  shortcutPlan,
  registerShortcuts,
};
