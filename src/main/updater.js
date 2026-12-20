'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, powerMonitor } = require('electron');
const { autoUpdater } = require('electron-updater');
const win32 = require('./win32');

/**
 * Updates from the GitHub releases, through electron-updater. The installed
 * app knows where to look from resources/app-update.yml, which electron-builder
 * writes from the `publish` block in package.json; every release carries a
 * latest.yml naming its installer and checksum.
 *
 * With automatic updates on, it checks a little after start and every few
 * hours and downloads in the background. The downloaded update then waits for
 * nobody to be at the computer — no keyboard or mouse for ten minutes, or
 * locked, on two looks a minute apart — and for Took to have nothing open that
 * a restart would lose, and installs itself, starting Took again in the tray.
 * The tray offers it at once too.
 *
 * Waiting for Took to quit instead would mean waiting for ever: it runs in the
 * tray all day, and Windows shutting down closes it without the quit event
 * electron-updater installs on.
 *
 * Some updates wait for a click even so: one whose install needs an
 * administrator's yes, which nobody would be there to give, and one that was
 * tried before and did not take, which would only fail again with Took gone.
 *
 * Off, nothing touches the network until someone presses Check for updates; an
 * update found that way waits for a second click before it downloads, and for
 * a third, or Quit in the tray, before it installs.
 *
 * An unpacked dev run has no app-update.yml and cannot check at all, so it
 * says so instead of failing.
 */

const RECHECK = 6 * 60 * 60 * 1000;

// How long the computer goes untouched before nobody counts as being at it,
// and how often a downloaded update looks.
const AWAY_SECONDS = 10 * 60;
const AWAY_CHECK = 60 * 1000;

// electron-updater's cache, named by electron-builder after the package:
// "<name>-updater". The uninstaller removes it too (build/installer.nsh).
const CACHE = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'took-updater');

// In it, the version an install was last started for. Started up still older
// than that, Took knows the install did not take.
const ATTEMPT = 'install-attempt.json';

// Where the installer records an install for every user of the computer:
// HKLM\Software\<electron-builder's GUID for Took>. The GUID is pinned in
// package.json (build.nsis.guid), so the two cannot drift apart.
const INSTALL_KEY = 'HKLM\\Software\\a48a9231-7506-513d-bc7e-f13c8a7ade62';

// idle | checking | latest | available | downloading | ready | error | unsupported
let state = { status: 'idle' };
let hooks = { onChange() {}, onReady() {}, mayRestart: () => false };
let auto = false;
let timer = null;
let awayTimer = null;
let awayEvery = AWAY_CHECK;
let awayStreak = 0; // looks running that found nobody at the computer
let lastLook = 0;
let cacheDir = CACHE;
let currentVersion = '0.0.0';
let installKey = INSTALL_KEY;
let restarting = false;

/**
 * @param opts.autoUpdate  check and download without being asked
 * @param opts.onChange    (state) => void, on every change
 * @param opts.onReady     (version) => void, once an update is downloaded
 * @param opts.mayRestart  () => boolean: Took has nothing open that a restart
 *                         would lose. Without it, no update installs itself.
 * @param opts.firstCheck  ms after start before the first automatic check
 * @param opts.awayCheck   ms between looks at whether anyone is at the computer
 * @param opts.cache       where the note of the install last started is kept
 * @param opts.version     the version running
 * @param opts.installKey  where the installer records an install for every user
 */
function init({
  autoUpdate,
  onChange,
  onReady,
  mayRestart = () => false,
  firstCheck = 15000,
  awayCheck = AWAY_CHECK,
  cache = CACHE,
  version = app.getVersion(),
  installKey: key = INSTALL_KEY,
}) {
  hooks = { onChange, onReady, mayRestart };
  awayEvery = awayCheck;
  cacheDir = cache;
  currentVersion = version;
  installKey = key;
  if (app.isPackaged) sweepInstalled();

  // electron-updater narrates every step to the console; only trouble is
  // worth a line in ours.
  autoUpdater.logger = {
    info() {},
    debug() {},
    warn: (message) => console.warn('[took] 更新:', message),
    error: (message) => console.error('[took] 更新:', message),
  };
  // Downloads are started from here, so that a manual check can ask first.
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  // Releases carry the full installer; there is no web installer to look for.
  autoUpdater.disableWebInstaller = true;

  autoUpdater.on('checking-for-update', () => update({ status: 'checking' }));
  autoUpdater.on('update-not-available', () => update({ status: 'latest' }));
  autoUpdater.on('update-available', (info) => {
    update({ status: 'available', version: info.version });
    if (auto) download();
  });
  autoUpdater.on('download-progress', (progress) =>
    update({ status: 'downloading', version: state.version, percent: Math.floor(progress.percent) })
  );
  autoUpdater.on('update-downloaded', (info) => {
    update({ status: 'ready', version: info.version, selfInstall: mayInstallItself(info.version) });
    hooks.onReady(info.version);
    watchForAway();
  });
  autoUpdater.on('error', (err) => update({ status: 'error', message: brief(err) }));

  setAuto(autoUpdate, firstCheck);
}

/**
 * Automatic updates on or off. On means a check shortly, then every few hours,
 * and an update already downloaded installs itself once nobody is around.
 */
function setAuto(on, delay = 3000) {
  auto = Boolean(on);
  clearTimeout(timer);
  timer = null;
  watchForAway();
  if (!auto || !supported()) return;

  const tick = () => {
    check();
    timer = setTimeout(tick, RECHECK);
  };
  timer = setTimeout(tick, delay);
}

/**
 * Whether `version`, downloaded, may install itself once automatic updates
 * say so: not when installing it needs an administrator's yes, nor when it
 * was tried before and did not take.
 */
function mayInstallItself(version) {
  return !needsAdmin() && !failedBefore(version);
}

/** Whether the update downloaded installs itself once nobody is around. */
function installsItself() {
  return auto && state.status === 'ready' && state.selfInstall === true;
}

/**
 * While the update downloaded installs itself, look every so often for the
 * moment: nobody at the computer, so the restart lands on no one, and nothing
 * open in Took for it to lose.
 */
function watchForAway() {
  clearInterval(awayTimer);
  awayTimer = null;
  awayStreak = 0;
  if (installsItself()) awayTimer = setInterval(installIfAway, awayEvery);
}

function installIfAway() {
  // The update failed to install, say: stop looking until another is ready.
  if (!installsItself()) return watchForAway();

  // Nobody there on two looks running before it counts. One look alone may be
  // the one that fell due while the computer slept, landing as its owner wakes
  // it — still locked, about to type the PIN — so a look long after the one
  // before starts the count again.
  const now = Date.now();
  const steady = now - lastLook < awayEvery * 2;
  lastLook = now;
  awayStreak = away() ? (steady ? awayStreak + 1 : 1) : 0;
  if (awayStreak < 2 || !hooks.mayRestart()) return;

  clearInterval(awayTimer);
  awayTimer = null;
  install(true);
}

/** No keyboard or mouse for AWAY_SECONDS, or the computer is locked. */
function away() {
  const idle = powerMonitor.getSystemIdleState(AWAY_SECONDS);
  return idle === 'idle' || idle === 'locked';
}

/**
 * Whether installing an update needs an administrator's yes. The installer
 * asks for one whenever Took is installed for every user of the computer —
 * recorded under HKLM — even if the copy running was installed for one user
 * only. Should the registry not answer, an install under Program Files still
 * gives the usual case away.
 */
function needsAdmin(exe = process.execPath, key = installKey) {
  return underProgramFiles(exe) || installRecorded(key);
}

function underProgramFiles(exe) {
  const roots = [process.env.ProgramFiles, process.env.ProgramW6432, process.env['ProgramFiles(x86)']];
  const file = exe.toLowerCase();
  return roots.some((root) => root && file.startsWith(path.join(root, path.sep).toLowerCase()));
}

/**
 * An install recorded at `key`, the way the installer records one. Should the
 * registry not be readable at all, that counts as none: Program Files above
 * still gives the usual all-users install away, and the note of the install
 * attempt keeps any other from being tried unattended more than once.
 */
function installRecorded(key) {
  return win32.registryHasString(key, 'InstallLocation') === true;
}

/**
 * Whether installing `version` was started before and did not take: the note
 * names it, and Took is still older than that.
 */
function failedBefore(version) {
  try {
    const tried = JSON.parse(fs.readFileSync(path.join(cacheDir, ATTEMPT), 'utf8')).version;
    return tried === version && newer(parts(tried), parts(currentVersion));
  } catch {
    return false; // never tried, or the note is unreadable
  }
}

function noteAttempt(version) {
  try {
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(path.join(cacheDir, ATTEMPT), JSON.stringify({ version }));
  } catch {
    // Without the note, an install that fails may be tried once more unattended.
  }
}

function supported() {
  return autoUpdater.isUpdaterActive();
}

/** Ask the server. How it went arrives through the events above. */
function check() {
  if (!supported()) return update({ status: 'unsupported' });
  // Already at it, or already holding an update: a new check adds nothing.
  if (['checking', 'downloading', 'ready'].includes(state.status)) return get();

  autoUpdater.checkForUpdates().catch(() => {}); // failures also arrive as 'error'
  return get();
}

function download() {
  if (state.status !== 'available') return get();
  update({ status: 'downloading', version: state.version, percent: 0 });
  autoUpdater.downloadUpdate().catch(() => {});
  return get();
}

/**
 * Quit and run the downloaded installer — silently, since this is an update
 * the user has already chosen, not a fresh install.
 * @param relaunch  start Took again afterwards
 * @returns false when there is nothing to install
 */
function install(relaunch = true) {
  if (state.status !== 'ready') return false;
  noteAttempt(state.version);
  restarting = relaunch;
  autoUpdater.quitAndInstall(true, relaunch);
  return true;
}

/**
 * Whether Took is quitting to install an update and start again — so what it
 * keeps for later, a recording the clipboard may point at, stays.
 */
function restartingForUpdate() {
  return restarting;
}

function get() {
  return { ...state };
}

/**
 * Once an update has installed, the installer it ran stays in the cache until
 * a later update replaces it — a hundred-odd megabytes doing nothing. Clear it
 * unless it holds something newer than what is running. (installer.exe beside
 * it is this version's own, kept on purpose: the next update diffs against it
 * and downloads only the blocks that changed.)
 * @returns whether the pending folder was cleared
 */
function sweepInstalled(cache = CACHE, current = app.getVersion()) {
  const pending = path.join(cache, 'pending');
  try {
    const { fileName } = JSON.parse(fs.readFileSync(path.join(pending, 'update-info.json'), 'utf8'));
    const version = /(\d+)\.(\d+)\.(\d+)/.exec(fileName || '');
    if (version && newer(version.slice(1, 4).map(Number), parts(current))) return false;
  } catch {
    // Nothing pending, or a half-finished download: nothing worth keeping.
  }
  try {
    fs.rmSync(pending, { recursive: true, force: true });
  } catch {}
  return true;
}

function parts(version) {
  return String(version).split('.').map(Number);
}

function newer(a, b) {
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

function update(next) {
  state = next;
  hooks.onChange(get());
  return get();
}

/** electron-updater errors can carry a whole HTTP response; the first line says enough. */
function brief(err) {
  const text = String((err && err.message) || err).split('\n')[0];
  return text.length > 160 ? `${text.slice(0, 157)}…` : text;
}

module.exports = {
  INSTALL_KEY,
  init,
  setAuto,
  check,
  download,
  install,
  restartingForUpdate,
  get,
  supported,
  installsItself,
  needsAdmin,
  sweepInstalled,
};
