'use strict';

/**
 * Diagnostic: reports what each display looks like and what resolution the
 * screenshot actually comes back at — the frame main grabs with GDI the moment
 * the hotkey fires, which is what the overlay freezes on. Prints metrics only
 * — never writes the captured image anywhere.
 *
 * It exits non-zero only when there is nothing to measure: no display at all,
 * or one GDI hands back no frame for, where the overlay would fall back to the
 * old, slower stream grab. The rest is reported, not judged: a size other than
 * the expected one is flagged !!, and a source ID that cannot be found — only
 * recordings and scrolling screenshots use them now — shows as MISSING.
 *
 *   npx electron tools/check-capture.js
 */

const { app } = require('electron');
const screens = require('../src/main/screens');
const { describeDisplays, grabDisplay } = require('../src/main/capture');

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  try {
    const shots = describeDisplays();
    if (!shots.length) throw new Error('没有找到屏幕');

    // As main does at the press: every display frozen before anything else.
    shots.forEach((shot) => {
      shot.frame = grabDisplay(shot.displayId);
    });

    // describeDisplays reads source IDs from a cache main fills at startup, and
    // nothing has filled it here: one lookup fills it for every display. Kept
    // apart, so a failed lookup cannot hide the frames.
    let noSource = 'MISSING';
    try {
      await screens.sourceIdFor(shots[0].displayId);
    } catch (err) {
      noSource = `MISSING  (${err.message})`;
    }

    shots.forEach((shot, i) => {
      const { bounds, pixelSize: expected, frame } = shot;

      console.log(`display #${i}  id=${shot.displayId}`);
      console.log(`  bounds      ${bounds.width}x${bounds.height} @ ${bounds.x},${bounds.y} (CSS px)`);
      console.log(`  scaleFactor ${shot.scaleFactor}`);
      console.log(`  expected    ${expected.width}x${expected.height} (native px)`);
      if (frame) {
        const native = frame.width === expected.width && frame.height === expected.height;
        console.log(`  captured    ${frame.width}x${frame.height}  ${native ? 'OK 原生分辨率' : '!! 分辨率不符'}`);
        console.log(`  ratio       ${(frame.width / bounds.width).toFixed(3)} native px / CSS px`);
        console.log(`  pixels      ${Math.round(frame.pixels.length / 1024)} KB`);
      } else {
        console.log('  captured    MISSING  !! GDI 没抓到画面');
        process.exitCode = 1;
      }
      console.log(`  sourceId    ${screens.cachedSourceId(shot.displayId) || noSource}`);
    });
  } catch (err) {
    console.error('capture failed:', err);
    process.exitCode = 1;
  }
  app.exit(process.exitCode || 0);
});
