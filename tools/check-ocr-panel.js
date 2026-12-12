'use strict';

/**
 * Works the recognised-text panel in the real overlay, recording what it asks
 * main to do: Enter copies everything and finishes — but not the Enter that
 * picks an input method's candidate, nor Shift+Enter; Ctrl+C copies what is
 * selected; Esc and ✕ cancel; editing finds the links again; the Open button
 * that floats over a link opens it. The QR button codes the selection or all
 * of the text, and what Enter copies and Ctrl+S saves must scan back to it;
 * text too long for one code says so instead.
 *
 *   npx electron tools/check-ocr-panel.js
 */

const path = require('path');
const { app, BrowserWindow, ipcMain, nativeImage } = require('electron');
const jsQR = require('jsqr');
const { createTranslator } = require('../src/shared/i18n');

// The window runs in Chinese (see --took-lang below).
const Tzh = createTranslator('zh');

process.on('uncaughtException', (err) => {
  console.error(err.stack);
  app.exit(1);
});
app.on('window-all-closed', () => {});

const W = 1280;
const H = 720;
const LINES = ['会议时间：10月18日 14:00', '资料：https://example.com/agenda 联系 sales@example.com'];

const calls = [];
ipcMain.handle('overlay:ocr', () => ({ lines: LINES }));
ipcMain.on('overlay:ocr-warm', () => {});
ipcMain.handle('overlay:copy-text', (event, text, options) => calls.push(['copy', text, options && options.close]));
ipcMain.handle('overlay:open-link', (event, href) => calls.push(['open', href]));
ipcMain.on('overlay:cancel', () => calls.push(['cancel']));
ipcMain.handle('overlay:copy', (event, dataURL) => calls.push(['copyImage', decodePNG(dataURL)]) && true);
ipcMain.handle('overlay:save', (event, dataURL, options) => calls.push(['saveImage', decodePNG(dataURL), options]) && true);
ipcMain.on('overlay:ready', () => {});
// No desktop to stream from or camera to place here; the overlay falls back.
ipcMain.handle('overlay:source-id', () => null);
ipcMain.handle('overlay:webcam', () => false);
['overlay:claim', 'overlay:release'].forEach((c) => ipcMain.on(c, () => {}));

let failures = 0;

function check(label, condition, detail) {
  console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
  if (!condition) failures++;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: W,
    height: H,
    // The overlay's own shape: all of W×H is page, as the screenshot says.
    frame: false,
    useContentSize: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'src', 'preload', 'overlay.js'),
      additionalArguments: ['--took-lang=zh'],
      contextIsolation: true,
      sandbox: false,
    },
  });
  // A key handler that throws leaves nothing else behind: no copy, no save —
  // which is also what "does nothing" looks like. Errors are collected instead.
  const errors = [];
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error') errors.push(e.message);
  });
  await win.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'overlay', 'index.html'));
  const page = (js) => win.webContents.executeJavaScript(js);
  await page(`window.addEventListener('error', (e) => console.error('UNCAUGHT ' + e.message)); true`);

  // A blank screen is enough: what is "recognised" comes from the stub above.
  const shot = await page(`(() => {
    const c = document.createElement('canvas'); c.width = ${W}; c.height = ${H};
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, ${W}, ${H});
    return c.toDataURL('image/png');
  })()`);
  ipcMain.handle('overlay:fallback-shot', () => shot);
  win.webContents.send('overlay:init', {
    mode: 'text',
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
  await wait(800);

  // Drag a region; letting go reads it.
  await page(`(() => {
    const fire = (type, x, y) => document.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true }));
    fire('mousedown', 200, 200); fire('mousemove', 500, 300); fire('mousemove', 700, 400); fire('mouseup', 700, 400);
  })()`);
  await wait(300);

  const key = (init) =>
    page(`document.querySelector('.tp-text').dispatchEvent(new KeyboardEvent('keydown', ${JSON.stringify({
      bubbles: true,
      cancelable: true,
      ...init,
    })}))`);
  const take = () => calls.splice(0);

  console.log('键盘');
  check('识别结果进了面板', (await page(`document.querySelector('.tp-text').textContent`)) === LINES.join('\n'));

  await key({ key: 'Enter', isComposing: true });
  check('输入法选词的 Enter 不算', take().length === 0);

  await key({ key: 'Enter', shiftKey: true });
  check('Shift+Enter 是换行，不复制', take().length === 0);

  await key({ key: 'Enter' });
  check('Enter 复制全部并结束', JSON.stringify(take()) === JSON.stringify([['copy', LINES.join('\n'), true]]));

  await page(`(() => {
    const node = document.querySelector('.tp-text').firstChild;
    const r = document.createRange(); r.setStart(node, 0); r.setEnd(node, 4);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  })()`);
  await key({ key: 'c', ctrlKey: true });
  check('Ctrl+C 只复制选中的部分', JSON.stringify(take()) === JSON.stringify([['copy', '会议时间', true]]));

  await key({ key: 'Escape' });
  check('Esc 取消', JSON.stringify(take()) === JSON.stringify([['cancel']]));

  await page(`document.querySelector('.tp-close').click()`);
  check('✕ 取消', JSON.stringify(take()) === JSON.stringify([['cancel']]));

  console.log('链接');
  const links = () => page(`[...CSS.highlights.get('took-link')].map((r) => r.toString())`);
  check('认出的链接都标出来了', JSON.stringify(await links()) === JSON.stringify(['https://example.com/agenda', 'sales@example.com']), JSON.stringify(await links()));

  // Typing at the end, as a person would, through the editing commands.
  await page(`(() => {
    const t = document.querySelector('.tp-text'); t.focus();
    const s = getSelection(); s.selectAllChildren(t); s.collapseToEnd();
    document.execCommand('insertText', false, ' 官网 www.took.app');
  })()`);
  check('改了文字，链接重新找', (await links()).includes('www.took.app'), JSON.stringify(await links()));
  check('改过的文字照样能复制', (await page(`window.__tookDebug().ocr.text`)).endsWith('官网 www.took.app'));

  await page(`(() => {
    const r = [...CSS.highlights.get('took-link')][0].getBoundingClientRect();
    document.querySelector('.tp-text').dispatchEvent(new MouseEvent('mousemove', {
      clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true }));
  })()`);
  const shown = await page(`!document.querySelector('.tp-open').classList.contains('hidden')`);
  check('指着链接，浮出「打开」', shown);
  await page(`document.querySelector('.tp-open').click()`);
  check('点「打开」打开那个链接', JSON.stringify(take()) === JSON.stringify([['open', 'https://example.com/agenda']]));

  await page(`document.querySelector('.tp-text').dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }))`);
  await wait(400);
  check('指针离开后「打开」收起来', await page(`document.querySelector('.tp-open').classList.contains('hidden')`));

  console.log('二维码');
  const all = await page(`window.__tookDebug().ocr.text`);
  const view = () => page(`window.__tookDebug().ocr.view`);
  const note = () => page(`document.querySelector('.tp-qrnote').textContent`);
  // What a phone would read off the code on screen.
  const scanned = () =>
    page(`(() => {
      const c = document.querySelector('.tp-qrcode');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      return window.took.decodeQR(d.data, c.width, c.height);
    })()`);
  // The button reads the selection on its press, before focus leaves the text.
  const pressQR = () =>
    page(`(() => {
      const b = document.querySelector('.tp-qr');
      b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      b.click();
    })()`);
  const docKey = (init) =>
    page(`document.dispatchEvent(new KeyboardEvent('keydown', ${JSON.stringify({ bubbles: true, cancelable: true, ...init })}))`);
  const back = () => page(`document.querySelector('.tp-qrback').click()`);
  const select = (from, to) =>
    page(`(() => {
      const node = document.querySelector('.tp-text').firstChild;
      const r = document.createRange(); r.setStart(node, ${from}); r.setEnd(node, ${to});
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    })()`);
  // Real key presses, as a keyboard sends them to whatever has focus.
  const realKey = async (keyCode, char) => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode });
    if (char) win.webContents.sendInputEvent({ type: 'char', keyCode: char });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    await wait(150);
  };
  const rightClick = () =>
    page(`document.dispatchEvent(new MouseEvent('contextmenu', { clientX: 400, clientY: 300, button: 2, bubbles: true }))`);

  await page(`getSelection().removeAllRanges()`);
  await pressQR();
  check('点二维码按钮，面板换成二维码', (await view()) === 'qr');
  check('没选文字时，二维码是全部文字', (await scanned()) === all, JSON.stringify(await scanned()));
  check('下面说明是全部文字和字数', (await note()) === Tzh('ocr.qrOfAll', { count: [...all].length }), await note());
  // Drawn at whole device pixels per module and shown at exactly that size —
  // scaled at all, modules come out uneven.
  const pixels = await page(`(() => {
    const c = document.querySelector('.tp-qrcode');
    return { canvas: c.width, shown: parseFloat(c.style.width) * devicePixelRatio };
  })()`);
  check('屏幕上的码不缩放，每格都是整数个像素', pixels.canvas === pixels.shown, JSON.stringify(pixels));

  await docKey({ key: 'Enter' });
  check('Enter 复制二维码图片，复制出去的图扫得出原文', same(take(), [['copyImage', all]]));
  await docKey({ key: 'c', ctrlKey: true });
  check('Ctrl+C 也是复制二维码图片', same(take(), [['copyImage', all]]));
  await docKey({ key: 's', ctrlKey: true });
  check('Ctrl+S 存成二维码，存的图扫得出原文', same(take(), [['saveImage', all, { kind: 'qr' }]]));
  await page(`document.querySelector('.tp-qrcopy').click()`);
  await page(`document.querySelector('.tp-qrsave').click()`);
  check('「复制图片」和「保存」按钮各做各的', same(take(), [['copyImage', all], ['saveImage', all, { kind: 'qr' }]]));

  await docKey({ key: 'a', ctrlKey: true });
  check('Ctrl+A 不会把二维码换成整屏的新识别', (await view()) === 'qr' && take().length === 0);
  await docKey({ key: 'ArrowDown' });
  await wait(600);
  check('方向键不挪选区、不重新识别，码还在', (await view()) === 'qr');

  await back();
  check('「返回文字」回到文字', (await view()) === 'text');

  await select(0, 4);
  await pressQR();
  check('选中了一部分，就只用选中的', (await scanned()) === '会议时间', JSON.stringify(await scanned()));
  check('下面说明是选中的文字', (await note()) === Tzh('ocr.qrOfSelection', { count: 4 }), await note());
  await back();

  // From the keyboard there is no press to read the selection on, and Enter
  // must work the button rather than copy all of the text.
  await select(0, 4);
  await page(`document.querySelector('.tp-qr').focus()`);
  await realKey('Enter', '\r');
  const byEnter = { view: await view(), read: await scanned(), calls: take() };
  check('键盘对着二维码按钮按 Enter：生成选中部分的码，不复制文字', byEnter.view === 'qr' && byEnter.read === '会议时间' && !byEnter.calls.length, JSON.stringify(byEnter));
  await back();
  await select(0, 4);
  await page(`document.querySelector('.tp-qr').focus()`);
  await realKey('Space', ' ');
  check('按空格也一样', (await view()) === 'qr' && (await scanned()) === '会议时间', JSON.stringify(await scanned()));
  await back();

  const lineBreak = all.indexOf('\n');
  await select(lineBreak, lineBreak + 1);
  await pressQR();
  check('只选中一个换行不算选中，用全部文字', (await scanned()) === all, JSON.stringify(await scanned()));

  // Reading the region again — here by switching away and back — brings new
  // text, and the code of the old one goes.
  await page(`document.querySelector('.mode[data-mode="capture"]').click()`);
  await page(`document.querySelector('.mode[data-mode="text"]').click()`);
  await wait(300);
  check('重新识别后回到文字，不留旧的码', (await view()) === 'text' && (await page(`window.__tookDebug().ocr.text`)) === LINES.join('\n'));

  // A right click steps back to choosing a region. The panel goes, and the
  // code with it: Ctrl+S has nothing to save, and Ctrl+A takes the whole screen.
  await pressQR();
  await rightClick();
  await docKey({ key: 's', ctrlKey: true });
  check('右键退回后 Ctrl+S 不会存一个看不见的码', take().length === 0);
  await docKey({ key: 'a', ctrlKey: true });
  await wait(300);
  const whole = await page(`window.__tookDebug().sel`);
  check('退回后 Ctrl+A 选中整屏', Boolean(whole) && whole.w === W && whole.h === H, JSON.stringify(whole));

  // Near the foot of the screen, the taller QR view must stay on it.
  await rightClick();
  await page(`(() => {
    const fire = (type, x, y) => document.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true }));
    fire('mousedown', 100, ${H - 90}); fire('mousemove', 400, ${H - 40}); fire('mouseup', 400, ${H - 40});
  })()`);
  await wait(300);
  await pressQR();
  await wait(100);
  const box = await page(`(() => { const r = document.querySelector('.textpanel').getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; })()`);
  check('选区在屏幕底部时，二维码面板整个留在屏幕里', box.top >= 0 && box.bottom <= H, JSON.stringify(box));
  await back();

  await page(`(() => {
    const t = document.querySelector('.tp-text'); t.focus();
    getSelection().selectAllChildren(t);
    document.execCommand('delete');
  })()`);
  await page(`getSelection().removeAllRanges()`);
  await pressQR();
  check('文字删光了：不生成码，也不说「太长」', (await view()) === 'text');

  await page(`(() => {
    const t = document.querySelector('.tp-text'); t.focus();
    getSelection().selectAllChildren(t);
    document.execCommand('insertText', false, '汉'.repeat(1000));
  })()`);
  await page(`getSelection().removeAllRanges()`);
  await pressQR();
  const tooLong = await page(`(() => {
    const hidden = (sel) => document.querySelector(sel).classList.contains('hidden');
    return { warn: document.querySelector('.tp-qrnote').classList.contains('warn'),
             nothing: hidden('.tp-qrcode') && hidden('.tp-qrcopy') && hidden('.tp-qrsave') };
  })()`);
  check('一千个汉字：说明装不下，没有码可复制或保存', tooLong.warn && tooLong.nothing && (await note()) === Tzh('ocr.qrTooLong'), await note());
  await docKey({ key: 'Enter' });
  check('装不下时按 Enter 什么都不做', take().length === 0);

  check('整个过程渲染进程没有报错', errors.length === 0, errors.join(' | '));

  console.log(failures ? `\n${failures} 项失败` : '\n全部通过');
  app.exit(failures ? 1 : 0);
});

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** What a QR code in a PNG data URL reads as, or null. */
function decodePNG(dataURL) {
  const image = nativeImage.createFromDataURL(dataURL);
  const { width, height } = image.getSize();
  const bgra = image.toBitmap();
  const rgba = new Uint8ClampedArray(bgra.length);
  for (let i = 0; i < bgra.length; i += 4) {
    rgba[i] = bgra[i + 2];
    rgba[i + 1] = bgra[i + 1];
    rgba[i + 2] = bgra[i];
    rgba[i + 3] = bgra[i + 3];
  }
  const found = jsQR(rgba, width, height);
  return found ? found.data : null;
}
