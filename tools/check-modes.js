'use strict';

/**
 * Checks the modes the user switches on and orders in the settings, from the
 * settings window to what they change: which hotkeys main registers and what
 * the tray lists (src/main/modes.js — the code main runs), and what the
 * overlay's mode bar and toolbar offer.
 *
 *   npx electron tools/check-modes.js
 */

const path = require('path');
const { app, BrowserWindow, globalShortcut, ipcMain } = require('electron');
const { activeShortcuts, trayModes, openingMode, shortcutPlan, registerShortcuts } = require('../src/main/modes');
const { DEFAULTS } = require('../src/main/settings');
const { LANGUAGES, createTranslator } = require('../src/shared/i18n');

process.on('uncaughtException', (err) => {
  console.error(err.stack);
  app.exit(1);
});
app.on('window-all-closed', () => {});

const ROOT = path.join(__dirname, '..');
const W = 1280;
const H = 720;

let failures = 0;

function check(label, condition, detail) {
  console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
  if (!condition) failures++;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// What the overlay and the settings window ask main for, answered here.
const saves = [];
ipcMain.handle('overlay:source-id', () => null);
ipcMain.handle('overlay:webcam', () => false);
['overlay:ready', 'overlay:claim', 'overlay:release', 'overlay:mode', 'overlay:rec', 'overlay:ocr-warm'].forEach((c) =>
  ipcMain.on(c, () => {})
);
ipcMain.handle('settings:load', () => ({
  settings: structuredClone(DEFAULTS),
  autoLaunch: false,
  version: '0.0.0',
  update: { status: 'latest' },
  defaults: { ...DEFAULTS, saveDirLabel: 'C:\\Took', languages: LANGUAGES },
}));
// The next save main is to refuse, when a check wants one: what it answers
// beside ok: false. Otherwise every save is taken.
let refusal = null;
let accepted = structuredClone(DEFAULTS);
ipcMain.handle('settings:save', (event, next) => {
  saves.push(next);
  if (refusal) {
    const answer = { ok: false, settings: structuredClone(accepted), autoLaunch: false, ...refusal };
    refusal = null;
    return answer;
  }
  accepted = structuredClone(next);
  return { ok: true, languageChanged: false, settings: next, autoLaunch: false };
});
ipcMain.handle('settings:pick-dir', () => null);
ipcMain.handle('update:check', () => ({ status: 'latest' }));

app.whenReady().then(async () => {
  try {
    rules();
    await overlay();
    await settingsWindow();
  } catch (err) {
    check('没有意外的异常', false, err.stack);
  }
  console.log(failures ? `\n${failures} 项失败` : '\n全部通过');
  app.exit(failures ? 1 : 0);
});

function rules() {
  console.log('快捷键和托盘');
  check('只注册开着的模式的快捷键', same(activeShortcuts(['text', 'long', 'capture']), ['capture', 'ocr']), JSON.stringify(activeShortcuts(['text', 'long', 'capture'])));
  check('长截图没有快捷键', same(activeShortcuts(['long', 'record']), ['record']));
  check('托盘按用户的顺序列出开着的模式，长截图不列', same(trayModes(['text', 'long', 'capture']), ['text', 'capture']));

  console.log('\n打开时的模式');
  check('要的模式开着：就用它', openingMode(['text', 'capture'], 'capture') === 'capture');
  // Never reached today — hotkeys and tray entries come and go with their
  // modes — but should it be, a capture must not open straight into Scrolling.
  const fallback = openingMode(['long', 'text', 'capture'], 'record');
  check('要的模式关了：退到第一个能单独打开的，不落在长截图', fallback === 'text', fallback);

  console.log('\n保存后注册快捷键');
  const all = ['capture', 'long', 'record', 'text'];
  check('没动快捷键：照原来的顺序注册', same(shortcutPlan(all, []), { register: ['capture', 'record', 'ocr'], tryOut: [] }));
  check('动了的排到最后：和别的撞了，失败的是它', same(shortcutPlan(all, ['capture']).register, ['record', 'ocr', 'capture']));
  check(
    '关着的模式改了快捷键：不注册，只试一下',
    same(shortcutPlan(['capture', 'record'], ['ocr']), { register: ['capture', 'record'], tryOut: ['ocr'] })
  );
  check('关着的模式没改：也不试', same(shortcutPlan(['capture', 'record'], []).tryOut, []));

  // The same with real hotkeys, on combinations nobody uses, so a copy of
  // Took running in the tray is left alone.
  const A = 'CommandOrControl+Alt+Shift+F5';
  const B = 'CommandOrControl+Alt+Shift+F6';
  const C = 'CommandOrControl+Alt+Shift+F7';
  const handlers = { capture: () => {}, record: () => {}, ocr: () => {} };
  const run = (enabled, touched, keys) => {
    globalShortcut.unregisterAll();
    return registerShortcuts(globalShortcut, shortcutPlan(enabled, touched), keys, handlers);
  };

  // Capture given Text's combination: before, Capture registered first and
  // took it, and Text's hotkey quietly stopped working.
  let failed = run(all, ['capture'], { capture: A, record: B, ocr: A });
  check('截图改成和文字一样：失败的是截图，文字的照常', same(failed, ['capture']) && globalShortcut.isRegistered(A), JSON.stringify(failed));

  failed = run(['capture', 'record'], ['ocr'], { capture: A, record: B, ocr: C });
  check('关着的文字改了一个空着的组合：试得通，试完就放掉', same(failed, []) && !globalShortcut.isRegistered(C), JSON.stringify(failed));

  failed = run(['capture', 'record'], ['ocr'], { capture: A, record: B, ocr: B });
  check('关着的文字改成和录屏一样：试不通', same(failed, ['ocr']) && globalShortcut.isRegistered(B), JSON.stringify(failed));

  failed = run(['capture', 'record'], [], { capture: A, record: B, ocr: C });
  check('关着的文字没改：不碰它的快捷键', same(failed, []) && !globalShortcut.isRegistered(C), JSON.stringify(failed));
  globalShortcut.unregisterAll();
}

async function overlay() {
  console.log('模式条和工具栏');
  // A fresh overlay for each case, as main gives every capture a fresh one.
  const open = async (modes, mode) => {
    const win = new BrowserWindow({
      width: W,
      height: H,
      frame: false,
      useContentSize: true,
      show: false,
      webPreferences: {
        preload: path.join(ROOT, 'src', 'preload', 'overlay.js'),
        contextIsolation: true,
        sandbox: false,
      },
    });
    await win.loadFile(path.join(ROOT, 'src', 'renderer', 'overlay', 'index.html'));
    const shot = await win.webContents.executeJavaScript(`(() => {
      const c = document.createElement('canvas'); c.width = ${W}; c.height = ${H};
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, ${W}, ${H});
      return c.toDataURL('image/png');
    })()`);
    ipcMain.removeHandler('overlay:fallback-shot');
    ipcMain.handle('overlay:fallback-shot', () => shot);
    win.webContents.send('overlay:init', {
      mode,
      modes,
      isPrimary: true,
      cursor: { x: 300, y: 300 },
      shot: {
        displayId: 1,
        sourceId: null,
        bounds: { x: 0, y: 0, width: W, height: H },
        workArea: { x: 0, y: 0, width: W, height: H },
        scaleFactor: 1,
        pixelSize: { width: W, height: H },
      },
    });
    await wait(700);
    return win;
  };
  const read = (win) =>
    win.webContents.executeJavaScript(`(() => ({
      bar: [...document.querySelectorAll('#modebar .mode')].filter((b) => !b.classList.contains('hidden')).map((b) => b.dataset.mode),
      barShown: !document.getElementById('modebar').classList.contains('hidden'),
      ocrTool: Boolean(document.querySelector('.tool[data-id="ocr"]')),
      mode: window.__tookDebug().mode,
    }))()`);

  let win = await open(['text', 'capture', 'record'], 'capture');
  let seen = await read(win);
  check('模式条按用户的顺序，只放开着的', same(seen.bar, ['text', 'capture', 'record']), JSON.stringify(seen.bar));
  check('文字开着：截图工具栏有「提取文字」', seen.ocrTool);
  // Another display switching to a mode this one does not offer changes nothing.
  win.webContents.send('overlay:mode', 'long');
  await wait(100);
  check('别的屏幕传来没开的模式，不切过去', (await read(win)).mode === 'capture');
  win.destroy();

  win = await open(['capture', 'long', 'record'], 'capture');
  seen = await read(win);
  check('文字关了：截图工具栏没有「提取文字」', !seen.ocrTool);
  win.destroy();

  win = await open(['capture'], 'capture');
  seen = await read(win);
  check('只开一个模式：不显示模式条', !seen.barShown);
  win.destroy();
}

async function settingsWindow() {
  console.log('设置窗口');
  const win = new BrowserWindow({
    width: 580,
    height: 680,
    show: false,
    webPreferences: {
      preload: path.join(ROOT, 'src', 'preload', 'settings.js'),
      additionalArguments: ['--took-lang=zh'],
      contextIsolation: true,
      sandbox: false,
    },
  });
  await win.loadFile(path.join(ROOT, 'src', 'renderer', 'settings', 'index.html'));
  await wait(500);
  const page = (js) => win.webContents.executeJavaScript(js);

  // Each row as `<mode>`, with -off when unticked and -locked when it cannot be.
  const rows = () =>
    page(`[...document.querySelectorAll('#mode-list .mode-row')].map((row) => {
      const box = row.querySelector('input');
      return row.dataset.mode + (box.checked ? '' : '-off') + (box.disabled ? '-locked' : '');
    })`);
  const saved = () => {
    const last = saves[saves.length - 1];
    return last ? last.modes.map((m) => m.id + (m.on ? '' : '-off')) : null;
  };
  const press = (mode, what) => page(`document.querySelector('#mode-list [data-mode="${mode}"] ${what}').click()`);
  const settle = () => wait(200);

  check('四个模式按顺序列出来，都勾着', same(await rows(), ['capture', 'long', 'record', 'text']), JSON.stringify(await rows()));
  const ends = await page(`(() => {
    const list = [...document.querySelectorAll('#mode-list .mode-row')];
    return { firstUp: list[0].querySelector('.move-up').disabled, lastDown: list[list.length - 1].querySelector('.move-down').disabled };
  })()`);
  check('第一个不能再上移，最后一个不能再下移', ends.firstUp && ends.lastDown, JSON.stringify(ends));

  await press('capture', '.move-down');
  await settle();
  check('下移：截图和长截图换位', same(await rows(), ['long', 'capture', 'record', 'text']), JSON.stringify(await rows()));
  check('马上保存新的顺序', same(saved(), ['long', 'capture', 'record', 'text']), JSON.stringify(saved()));

  await press('text', '.move-up');
  await settle();
  check('上移：文字排到录屏前面', same(saved(), ['long', 'capture', 'text', 'record']), JSON.stringify(saved()));

  // The hotkey rows greyed out, by the hotkey each holds.
  const offRows = () =>
    page(`[...document.querySelectorAll('.hotkey')].filter((b) => b.closest('.row').classList.contains('off')).map((b) => b.dataset.key)`);
  check('都开着：没有哪行快捷键变灰', same(await offRows(), []), JSON.stringify(await offRows()));

  await press('text', 'input');
  await settle();
  check('取消勾选：文字关掉并保存', same(saved(), ['long', 'capture', 'text-off', 'record']), JSON.stringify(saved()));
  check('关掉的模式，它的快捷键那一行变灰', same(await offRows(), ['ocr']), JSON.stringify(await offRows()));

  await press('record', 'input');
  await settle();
  check('录屏也关掉：它那一行也变灰，截图那一行不变', same(await offRows(), ['record', 'ocr']), JSON.stringify(await offRows()));
  check('只剩截图能打开截图：它勾不掉', (await rows()).includes('capture-locked'), JSON.stringify(await rows()));
  const count = saves.length;
  await press('capture', 'input');
  await settle();
  check('点了也没关掉，也没多存一次', saves.length === count && (await rows()).includes('capture-locked'), `${saves.length - count} 次`);
  // The box is disabled, so a click never gets through; the guard behind it
  // still has to hold should a change arrive anyway.
  await page(`(() => {
    const box = document.querySelector('#mode-list [data-mode="capture"] input');
    box.checked = false;
    box.dispatchEvent(new Event('change'));
  })()`);
  await settle();
  check('硬发一个取消勾选：照样不关，也不存', saves.length === count && (await rows()).includes('capture-locked'), JSON.stringify(await rows()));

  await press('text', 'input');
  await settle();
  check(
    '再打开文字：截图又能勾掉了，文字那一行恢复',
    !(await rows()).some((r) => r.endsWith('-locked')) && same(await offRows(), ['record']),
    JSON.stringify(await offRows())
  );

  // Moving a row by keyboard: the focus stays with it, even once the arrow
  // just pressed is disabled at the top.
  const pressFocused = (mode, what) =>
    page(`(() => {
      const btn = document.querySelector('#mode-list [data-mode="${mode}"] ${what}');
      btn.focus();
      btn.click();
      const now = document.activeElement;
      const row = now && now.closest('.mode-row');
      return row ? row.dataset.mode + ' ' + now.className : now ? now.tagName : null;
    })()`);
  let focus = await pressFocused('text', '.move-up');
  check('键盘上移：焦点还在这个按钮上', focus === 'text move-up', focus);
  focus = await pressFocused('text', '.move-up');
  check('移到最上面：上移按钮不能按了，焦点换到同一行的下移', focus === 'text move-down', focus);
  await settle();
  check('文字排到第一', same(saved(), ['text', 'long', 'capture', 'record-off']), JSON.stringify(saved()));

  // Main refusing a save: the window shows what main kept, not what it sent.
  refusal = { message: '主进程不收' };
  await press('long', '.move-down');
  await settle();
  check('主进程拒收：顺序退回原样', same(await rows(), ['text', 'long', 'capture', 'record-off']), JSON.stringify(await rows()));
  const status = () => page(`document.getElementById('status').textContent`);
  check('主进程拒收：说明原因', (await status()) === '主进程不收', await status());

  console.log('\n快捷键');
  const tr = createTranslator('zh');
  const hotkeys = () => saves[saves.length - 1].shortcuts;
  // Click a hotkey field and press a combination on it.
  const type = (key, code, mods) =>
    page(`(() => {
      document.getElementById('hk-${key}').click();
      document.dispatchEvent(new KeyboardEvent('keydown', { code: '${code}', ${mods}, bubbles: true, cancelable: true }));
    })()`);
  const CTRL_SHIFT = 'ctrlKey: true, shiftKey: true';
  const CTRL_ALT = 'ctrlKey: true, altKey: true';

  // Of two hotkeys on one combination, only one could ever fire.
  let before = saves.length;
  await type('capture', 'KeyX', CTRL_SHIFT);
  await settle();
  check('截图改成文字的组合：不收，也不存', saves.length === before, `${saves.length - before} 次`);
  check('说明和谁撞了', (await status()) === tr('settings.sameHotkey', { name: tr('settings.ocr') }), await status());

  await type('ocr', 'KeyT', CTRL_ALT);
  await settle();
  await type('capture', 'KeyX', CTRL_SHIFT);
  await settle();
  check('文字换掉以后，截图拿它原来的组合：收下', hotkeys().capture === 'CommandOrControl+Shift+X' && hotkeys().ocr === 'CommandOrControl+Alt+T', JSON.stringify(hotkeys()));
  before = saves.length;
  await page(`document.querySelector('[data-reset="ocr"]').click()`);
  await settle();
  check('文字恢复默认会和截图撞上：也不收', saves.length === before && hotkeys().ocr === 'CommandOrControl+Alt+T', `${saves.length - before} 次`);
  check('恢复默认被拦下：也说明和谁撞了', (await status()) === tr('settings.sameHotkey', { name: tr('settings.capture') }), await status());

  // Main refusing because a hotkey did not register: whether it was changed
  // or its mode was switched back on decides what the window says.
  await press('text', 'input');
  await settle();
  refusal = { conflicts: ['ocr'] };
  await press('text', 'input');
  await settle();
  check('重新打开文字时它的快捷键被占：文字还是关着', (await rows()).includes('text-off'), JSON.stringify(await rows()));
  check('说明模式先不打开，要先换快捷键', (await status()) === tr('settings.modeHotkeyTaken', { modes: tr('overlay.modeText') }), await status());

  refusal = { conflicts: ['record'] };
  await type('record', 'KeyR', CTRL_ALT);
  await settle();
  check('改的快捷键被占：还是原来那句，沿用旧的', (await status()) === tr('settings.conflict', { names: tr('settings.record') }), await status());

  console.log('\n键盘');
  // The tick boxes are drawn by CSS; the real box underneath still has to be
  // there for Tab to reach and Space to tick.
  const focused = await page(`(() => {
    const box = document.querySelector('#mode-list [data-mode="long"] input');
    box.focus();
    return document.activeElement === box;
  })()`);
  check('Tab 够得着模式的勾选框', focused);
  before = saves.length;
  win.webContents.focus();
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Space' });
  win.webContents.sendInputEvent({ type: 'char', keyCode: ' ' });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Space' });
  await settle();
  check('按空格：长截图关掉并保存', saves.length === before + 1 && saved().includes('long-off'), JSON.stringify(saved()));

  win.destroy();
}

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
