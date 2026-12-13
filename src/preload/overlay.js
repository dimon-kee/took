'use strict';

const { contextBridge, ipcRenderer } = require('electron');
const { setupI18n } = require('./i18n-bridge');
const { findLinks } = require('../shared/links');
const { encodeQR } = require('../shared/qr');
const jsQR = require('jsqr');

contextBridge.exposeInMainWorld('took', {
  onInit: (fn) => ipcRenderer.on('overlay:init', (_e, payload) => fn(payload)),
  onYield: (fn) => ipcRenderer.on('overlay:yield', () => fn()),

  /** Tells main the screenshot is painted, so the window can be revealed. */
  ready: () => ipcRenderer.send('overlay:ready'),

  /** The display's desktopCapturer source, for opening a stream on it. */
  sourceId: (displayId) => ipcRenderer.invoke('overlay:source-id', displayId),

  /** PNG fallback for when the MediaStream grab fails. */
  fallbackShot: (displayId) => ipcRenderer.invoke('overlay:fallback-shot', displayId),

  claim: () => ipcRenderer.send('overlay:claim'),

  /** The pointer left this display before anything was chosen on it. */
  release: () => ipcRenderer.send('overlay:release'),
  /** The pointer is on this display now: it takes the keyboard. */
  onTakeOver: (fn) => ipcRenderer.on('overlay:take-over', (_e, cursor) => fn(cursor)),

  /** The user picked a mode here: the other displays follow. */
  setMode: (mode) => ipcRenderer.send('overlay:mode', mode),
  /** The user picked a mode on another display. */
  onMode: (fn) => ipcRenderer.on('overlay:mode', (_e, mode) => fn(mode)),

  /** The 录屏 card's options changed here: the other displays take them too. */
  setRec: (rec) => ipcRenderer.send('overlay:rec', rec),
  /** The 录屏 card's options changed on another display. */
  onRec: (fn) => ipcRenderer.on('overlay:rec', (_e, rec) => fn(rec)),

  cancel: () => ipcRenderer.send('overlay:cancel'),

  copy: (dataURL) => ipcRenderer.invoke('overlay:copy', dataURL),
  /** `{ kind: 'qr' }` saves a QR code under its own name, not as a screenshot. */
  save: (dataURL, options) => ipcRenderer.invoke('overlay:save', dataURL, options || {}),
  pin: (payload) => ipcRenderer.invoke('overlay:pin', payload),
  /** `{ close: true }` ends the capture once the text is on the clipboard. */
  copyText: (text, options) => ipcRenderer.invoke('overlay:copy-text', text, options),
  startRecord: (payload) => ipcRenderer.invoke('overlay:record', payload),
  webcam: (payload) => ipcRenderer.invoke('overlay:webcam', payload),

  /** Scrolling screenshot: main hides us from the capture and lets the wheel through. */
  longStart: (rects) => ipcRenderer.invoke('overlay:long-start', rects),
  longPanel: (rect) => ipcRenderer.send('overlay:long-panel', rect),
  longStop: () => ipcRenderer.send('overlay:long-stop'),
  onPointer: (fn) => ipcRenderer.on('overlay:pointer', (_e, p) => fn(p)),

  /** Text recognition: load the models now, so a region picked soon is read at once. */
  warmOcr: () => ipcRenderer.send('overlay:ocr-warm'),
  /** RGBA pixels `{ width, height, data }` → `{ lines }` or `{ error }`. */
  recognize: (image) => ipcRenderer.invoke('overlay:ocr', image),
  /** The links in a piece of text: `[{ start, end, href }]`. */
  findLinks: (text) => findLinks(text),
  /** A QR code of `text`: `{ size, level, modules }`, or null when it cannot hold it. */
  encodeQR: (text) => encodeQR(text),
  /** Open a link from the recognised text; the capture ends. */
  openLink: (href) => ipcRenderer.invoke('overlay:open-link', href),

  /** Decode a QR code out of raw RGBA pixels. Returns the text, or null. */
  decodeQR: (data, width, height) => {
    const result = jsQR(data, width, height, { inversionAttempts: 'attemptBoth' });
    return result ? result.data : null;
  },
});

setupI18n();
