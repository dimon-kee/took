'use strict';

/**
 * Makes QR codes out of the kinds of text the Text panel hands over — links,
 * Chinese, emoji, a mix, a long paragraph — then reads each one back with
 * jsQR, the decoder Took's own Decode QR button uses, and compares it with
 * what went in. Also checks text too long for any QR code is refused rather
 * than cut short.
 *
 * Plain Node, so CI runs it too.
 *
 *   node tools/check-qr.js
 */

const jsQR = require('jsqr');
const { encodeQR } = require('../src/shared/qr');

// The margin the standard asks for around a code, in modules.
const QUIET = 4;

/** The code as RGBA pixels, `scale` pixels a module, with its quiet zone. */
function renderRGBA({ size, modules }, scale) {
  const width = (size + QUIET * 2) * scale;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!modules[r * size + c]) continue;
      for (let y = 0; y < scale; y++) {
        for (let x = 0; x < scale; x++) {
          const i = (((r + QUIET) * scale + y) * width + (c + QUIET) * scale + x) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
      }
    }
  }
  return { width, height: width, data };
}

let failures = 0;

function check(label, condition, detail) {
  console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
  if (!condition) failures++;
}

/** Encode, draw at 4 px a module with the standard margin, decode again. */
function roundTrip(text) {
  const qr = encodeQR(text);
  if (!qr) return { qr, read: null };
  const image = renderRGBA(qr, 4);
  const found = jsQR(image.data, image.width, image.height);
  return { qr, read: found ? found.data : null };
}

console.log('生成后读回来');

const SAMPLES = [
  ['网址', 'https://github.com/dimon-kee/took/releases/tag/v0.1.9'],
  ['中文', '会议时间：10月18日 14:00，地点：3F 会议室 B'],
  ['emoji 和繁体', '你裝的外掛 👍🏽 沒有被用到'],
  ['中英混排多行', '资料：https://example.com/agenda\n联系 sales@example.com\nTook 0.1.9'],
  ['符号', '~!@#$%^&*()_+-=[]{}|;\':",./<>?`'],
  ['一个字', 'A'],
];

for (const [label, text] of SAMPLES) {
  const { qr, read } = roundTrip(text);
  check(`${label}：读出来跟原文一样`, read === text, qr ? `${qr.size}×${qr.size}，读到 ${JSON.stringify(read)}` : '没生成');
}

console.log('容量');

// 2,500 bytes: more than the largest code holds at level M (2,331), less than
// at L (2,953) — so this one has to drop to L to fit.
const longLatin = 'x'.repeat(2500);
const long = roundTrip(longLatin);
check('M 级装不下时退到 L 级', long.qr && long.qr.level === 'L' && long.read === longLatin, long.qr ? `level ${long.qr.level}` : '没生成');

const short = encodeQR('hello');
check('装得下就用 M 级，扫起来更稳', short && short.level === 'M', short && short.level);

// The largest code, at level L, holds 2,953 bytes: that many Latin letters, or
// 984 Chinese characters at three bytes each — the README's figures.
const edge = [
  ['2953 个字母装得下', 'x'.repeat(2953), true],
  ['2954 个字母装不下', 'x'.repeat(2954), false],
  ['984 个汉字装得下', '汉'.repeat(984), true],
  ['985 个汉字装不下', '汉'.repeat(985), false],
];
for (const [label, text, fits] of edge) {
  const { qr, read } = fits ? roundTrip(text) : { qr: encodeQR(text), read: null };
  check(label, fits ? Boolean(qr) && read === text : qr === null);
}
check('空文字不生成', encodeQR('') === null);

// A long document pasted into the panel: refused at once, not after trying
// every size at both levels on the overlay's thread.
const started = Date.now();
const huge = encodeQR('汉'.repeat(300000));
const ms = Date.now() - started;
check('很长的文字马上就说装不下', huge === null && ms < 50, `${ms} ms`);

console.log(failures ? `\n${failures} 项失败` : '\n全部通过');
process.exit(failures ? 1 : 0);
