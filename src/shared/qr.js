'use strict';

/**
 * QR codes for recognised text, made with qrcode-generator.
 *
 * Text goes in as UTF-8. The library's default turns each UTF-16 unit into a
 * single byte — fine for Latin-1, garbage for Chinese — so UTF-8 is switched
 * on here, once, for everything that loads it. Error correction is M, which
 * scans well off a screen; it drops to L only for text that would not fit
 * otherwise.
 */

const qrcode = require('qrcode-generator');

qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

// The most bytes any QR code holds: the largest size, at level L. Past this
// the library would try every size at both levels before giving up — seconds,
// on the overlay's thread, for a long document pasted into the panel.
const MAX_BYTES = 2953;

/**
 * `{ size, level, modules }` — `modules` row by row, 1 for dark — or null when
 * there is no text, or more than any QR code holds.
 */
function encodeQR(text) {
  if (!text || Buffer.byteLength(text, 'utf8') > MAX_BYTES) return null;

  for (const level of ['M', 'L']) {
    const qr = qrcode(0, level);
    qr.addData(text, 'Byte');
    try {
      qr.make();
    } catch (err) {
      // The library throws a string when the text does not fit; anything
      // else is a real fault.
      if (String(err).includes('overflow')) continue;
      throw err;
    }

    const size = qr.getModuleCount();
    const modules = new Uint8Array(size * size);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) modules[r * size + c] = qr.isDark(r, c) ? 1 : 0;
    }
    return { size, level, modules };
  }
  return null;
}

module.exports = { encodeQR };
