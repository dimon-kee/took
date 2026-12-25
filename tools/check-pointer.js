'use strict';

/**
 * Proves the frozen screenshot leaves the mouse pointer out.
 *
 * Chromium draws the pointer into every frame of a desktop MediaStream, so
 * while the overlay froze one of those, every screenshot kept the pointer
 * where it was at the press. Main grabs the screen with GDI now, which leaves
 * it out. This puts up a plain grey window, moves the pointer onto it, and
 * freezes the screen through a real overlay twice:
 *
 *   - the way the app does it, with the frame main grabs at the press;
 *   - as a control without one, so the overlay falls back to a stream frame.
 *     The pointer has to show up there; if it does not, the run has proved
 *     nothing, and says so.
 *
 * Around the pointer, each frozen frame is checked against the grey the window
 * is painted, and diffed against a GDI grab of the same spot. The whole window
 * is diffed too, black border included, so a frame off by a single pixel
 * cannot pass.
 *
 * Two things can spoil a run. Typing hides the pointer from the stream until
 * the mouse really moves, so the pointer gets onto the window by an injected
 * move rather than SetCursorPos alone. And GDI has been seen copying the
 * pointer too, for about a tenth of a second after a desktop stream stopped —
 * on an older Windows 11 build, not reproduced since — so every GDI grab here
 * still comes before the control opens its stream.
 *
 * It moves your pointer for a few seconds, then puts it back. Leave the mouse
 * and the keyboard alone meanwhile.
 *
 *   npx electron tools/check-pointer.js
 */

const { app, BrowserWindow, ipcMain, screen } = require('electron');
const koffi = require('koffi');
const { describeDisplays, grabDisplay, captureDisplayImage } = require('../src/main/capture');
const { createOverlayWindow } = require('../src/main/windows');
const screens = require('../src/main/screens');
const win32 = require('../src/main/win32');

const user32 = koffi.load('user32.dll');
koffi.struct('POINT', { x: 'int32', y: 'int32' });
const SetCursorPos = user32.func('bool __stdcall SetCursorPos(int x, int y)');
const GetCursorPos = user32.func('bool __stdcall GetCursorPos(_Out_ POINT *point)');
const mouse_event = user32.func('void __stdcall mouse_event(uint32 flags, int32 dx, int32 dy, int32 data, uintptr extra)');
const MOUSE_MOVE = 0x0001;
const MOUSE_ABSOLUTE = 0x8000;

app.setName('Took');
app.on('window-all-closed', () => {});

const TARGET = { width: 360, height: 240 }; // CSS px
// Not #808080: a pointer drawn by inverting what lies under it would turn that
// into #7f7f7f, which nothing here could tell apart.
const GREY = '#c0c0c0';
// Device px around the pointer's hotspot. The arrow hangs down and to the right
// of it; the rest covers shapes drawn centred on it, like the I-beam.
const REACH = 48;
// A channel off by more than this is a different pixel, not the rounding a
// video frame brings.
const TOLERANCE = 24;
// The arrow covers about 140 pixels at 125%, some ninety at 100%. Fewer than
// this and the control did not really see a pointer.
const MIN_POINTER = 30;

let failures = 0;

function check(label, condition, detail) {
  console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
  if (!condition) failures++;
}

// What the control's overlay asks main for, answered the way main does.
ipcMain.handle('overlay:source-id', (event, id) => screens.sourceIdFor(id));
// Counted: a control that fell back to the PNG never had a pointer to show.
let pngFallbacks = 0;
ipcMain.handle('overlay:fallback-shot', (event, id) => {
  pngFallbacks++;
  return captureDisplayImage(id);
});

app.whenReady().then(async () => {
  const home = {};
  GetCursorPos(home);
  let target = null;

  try {
    target = await showTarget();
    await run(target.bounds);
  } catch (err) {
    check('跑完', false, err.message);
  } finally {
    SetCursorPos(home.x, home.y);
    if (target && !target.win.isDestroyed()) target.win.destroy();
  }

  console.log(`\n${failures ? `${failures} 项失败` : '全部通过'}`);
  app.exit(failures ? 1 : 0);
});

async function run(bounds) {
  const display = screen.getPrimaryDisplay();
  // Looked up ahead, so the control's stream does not wait on getSources.
  const sourceId = await screens.sourceIdFor(display.id);
  if (!sourceId) throw new Error('找不到主屏幕的捕获源');
  const shot = () => ({ ...describeDisplays().find((s) => s.displayId === display.id), sourceId });

  const physical = screen.dipToScreenRect(null, bounds);
  const origin = screen.dipToScreenRect(null, display.bounds);
  // The window in the frozen frame's own pixels, which start at the display's
  // top-left corner.
  const inFrame = { ...physical, x: physical.x - origin.x, y: physical.y - origin.y };

  const hotspot = {
    x: physical.x + Math.round(physical.width / 2),
    y: physical.y + Math.round(physical.height / 2),
  };
  await movePointer(hotspot);

  // The part of the window the pointer can cover, in window-local pixels.
  const box = {
    x: hotspot.x - physical.x - REACH,
    y: hotspot.y - physical.y - REACH,
    width: REACH * 2,
    height: REACH * 2,
  };

  console.log(
    `屏幕 ${display.bounds.width}x${display.bounds.height} @ ${display.scaleFactor}x，` +
      `指针停在灰色窗口中间 (${hotspot.x}, ${hotspot.y})\n`
  );

  const reference = win32.grabScreen(physical);
  if (!reference) throw new Error('GDI 抓不到屏幕');
  check('GDI 抓的参照里没有指针', stray(reference.pixels, reference.width, box) === 0, '参照不干净的话，下面和它比就没有意义');

  console.log('\n截图：按下快捷键时主进程用 GDI 抓屏，交给覆盖层（应用的做法）');
  const frozen = await freeze(shot(), true, inFrame);
  check('主进程用 GDI 抓到了画面', frozen.grabbed, '没抓到的话覆盖层会退回抓流');

  const off = stray(frozen.rgba, frozen.width, box);
  const left = diff(frozen, reference, box);
  check(
    '冻住的画面里没有指针',
    off === 0 && left.inside === 0,
    `指针周围 ${off} 像素不是底色，${left.inside} 像素和 GDI 不同`
  );
  if (left.inside) drawMap(left.map);
  check(
    '整个窗口和 GDI 逐像素一致',
    left.outside === 0,
    `指针以外 ${left.outside} / ${left.outsideTotal} 像素不同（含黑边，偏一个像素也会露馅）`
  );

  console.log('\n对照：同一个场景，不给画面，覆盖层自己从 MediaStream 抓一帧（以前的做法）');
  const fallbacksBefore = pngFallbacks;
  const control = await freeze(shot(), false, inFrame);
  const streamed = pngFallbacks === fallbacksBefore;
  const seen = stray(control.rgba, control.width, box);
  const shown = diff(control, reference, box);

  let detail = `指针周围 ${seen} 像素不是底色，${shown.inside} 像素和 GDI 不同，形状如下`;
  if (!streamed) {
    detail = '覆盖层没抓到流，退回了 PNG，那里面本来就没有指针。这次什么也证明不了';
  } else if (seen < MIN_POINTER) {
    detail = `只有 ${seen} 像素不是底色。看不到指针，这次什么也证明不了 —— 跑的时候别碰鼠标和键盘`;
  }
  check('冻住的画面里看得到指针', streamed && seen >= MIN_POINTER, detail);
  if (streamed && shown.inside) drawMap(shown.map);

  const now = {};
  GetCursorPos(now);
  check('跑的时候指针没被挪动', now.x === hotspot.x && now.y === hotspot.y, `现在在 (${now.x}, ${now.y})`);
}

/** Plain grey inside a black border, centred on the primary display, never focused. */
async function showTarget() {
  const wa = screen.getPrimaryDisplay().workArea;
  const bounds = {
    x: Math.round(wa.x + (wa.width - TARGET.width) / 2),
    y: Math.round(wa.y + (wa.height - TARGET.height) / 2),
    width: TARGET.width,
    height: TARGET.height,
  };

  const win = new BrowserWindow({
    ...bounds,
    frame: false,
    show: false,
    focusable: false,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: GREY,
  });
  const html =
    `<body style="margin:0;height:100vh;box-sizing:border-box;background:${GREY};` +
    'border:4px solid #000;cursor:default"></body>';
  await win.loadURL(`data:text/html,${encodeURIComponent(html)}`);
  win.showInactive();
  await wait(400);
  return { win, bounds };
}

/**
 * Puts the pointer's hotspot on a physical point by way of an injected move:
 * that counts as the mouse moving, which is what brings back a pointer Windows
 * hid because you were typing. SetCursorPos alone does not.
 */
async function movePointer(p) {
  const primary = screen.dipToScreenRect(null, screen.getPrimaryDisplay().bounds);
  const moveTo = (x, y) =>
    mouse_event(
      MOUSE_MOVE | MOUSE_ABSOLUTE,
      Math.round(((x - primary.x) * 65535) / (primary.width - 1)),
      Math.round(((y - primary.y) * 65535) / (primary.height - 1)),
      0,
      0
    );

  // Two steps: a move to where the pointer already is would be no move at all.
  moveTo(p.x - 20, p.y - 20);
  await wait(50);
  moveTo(p.x, p.y);
  await wait(50);
  SetCursorPos(p.x, p.y); // exact, whatever the normalised move rounded to
  await wait(300);
}

/**
 * Freezes the screen through a real overlay and reads its frame back over a
 * rect. Loaded first, like the spare overlay the app keeps; then, with
 * `grab`, the frame is taken the way the hotkey takes it, and without, the
 * overlay is left to its stream.
 */
async function freeze(shot, grab, rect) {
  const win = createOverlayWindow(shot);
  try {
    await within(
      new Promise((resolve) => win.webContents.once('did-finish-load', resolve)),
      10000,
      '覆盖层 10 秒内没载完'
    );

    shot.frame = grab ? grabDisplay(shot.displayId) : null;
    const grabbed = Boolean(shot.frame);
    const ready = painted(win);
    win.webContents.send('overlay:init', {
      mode: 'capture',
      isPrimary: true,
      cursor: screen.getCursorScreenPoint(),
      shot,
    });
    await ready;

    const rgba = await win.webContents.executeJavaScript(`(() => {
      const c = document.getElementById('base');
      return c.getContext('2d').getImageData(${rect.x}, ${rect.y}, ${rect.width}, ${rect.height}).data;
    })()`);
    return { width: rect.width, height: rect.height, rgba, grabbed };
  } finally {
    win.destroy();
  }
}

/** Resolves once this overlay reports its screenshot painted. */
function painted(win) {
  return new Promise((resolve, reject) => {
    const onReady = (event) => {
      if (event.sender !== win.webContents) return;
      clearTimeout(timer);
      ipcMain.removeListener('overlay:ready', onReady);
      resolve();
    };
    const timer = setTimeout(() => {
      ipcMain.removeListener('overlay:ready', onReady);
      reject(new Error('覆盖层 10 秒内没画好'));
    }, 10000);
    ipcMain.on('overlay:ready', onReady);
  });
}

/**
 * Pixels in the box that stand out from the grey around them. Needs no
 * reference, and does not care whether the channels run RGBA or BGRX.
 */
function stray(bytes, width, box) {
  const pixels = [];
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let x = box.x; x < box.x + box.width; x++) {
      const i = (y * width + x) * 4;
      pixels.push([bytes[i], bytes[i + 1], bytes[i + 2]]);
    }
  }

  // The grey as captured: colour management can move it off #808080.
  const grey = [0, 1, 2].map((c) => pixels.map((p) => p[c]).sort((m, n) => m - n)[pixels.length >> 1]);
  return pixels.filter((p) => p.some((v, c) => Math.abs(v - grey[c]) > TOLERANCE)).length;
}

/** The overlay's RGBA against GDI's BGRX, inside the box and everywhere else. */
function diff(frozen, reference, box) {
  if (reference.width !== frozen.width || reference.height !== frozen.height) {
    throw new Error(`尺寸对不上：覆盖层 ${frozen.width}x${frozen.height}，GDI ${reference.width}x${reference.height}`);
  }

  const a = frozen.rgba;
  const b = reference.pixels;
  let inside = 0;
  let outside = 0;
  const map = [];

  for (let y = 0; y < frozen.height; y++) {
    const row = [];
    for (let x = 0; x < frozen.width; x++) {
      const i = (y * frozen.width + x) * 4;
      const differs =
        Math.abs(a[i] - b[i + 2]) > TOLERANCE ||
        Math.abs(a[i + 1] - b[i + 1]) > TOLERANCE ||
        Math.abs(a[i + 2] - b[i]) > TOLERANCE;
      const inBox = x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;

      if (!inBox) {
        if (differs) outside++;
        continue;
      }
      if (differs) inside++;
      row.push(differs);
    }
    if (row.length) map.push(row);
  }

  return { inside, outside, outsideTotal: frozen.width * frozen.height - box.width * box.height, map };
}

/** The differing pixels as a picture, cropped to where they are. */
function drawMap(map) {
  const rows = map.map((row, y) => (row.some(Boolean) ? y : -1)).filter((y) => y >= 0);
  const cols = map[0].map((_, x) => x).filter((x) => map.some((row) => row[x]));
  if (!rows.length) return;

  const left = cols[0];
  const right = cols[cols.length - 1];
  // Two pixel rows per line: a character cell is about twice as tall as wide.
  for (let y = rows[0]; y <= rows[rows.length - 1]; y += 2) {
    const next = map[y + 1] || [];
    const line = map[y].slice(left, right + 1).map((on, i) => (on || next[left + i] ? '#' : '·'));
    console.log(`          ${line.join('')}`);
  }
}

/** The promise, or a failure once `ms` pass without it settling. */
function within(promise, ms, message) {
  let timer = null;
  const late = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
