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

module.exports = { MODES, OPENERS, SHORTCUT_MODES, TRAY_SHORTCUTS, activeShortcuts, trayModes, openingMode };
