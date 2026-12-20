'use strict';

/**
 * Runs src/main/updater.js against a stand-in for GitHub: a local HTTP server
 * with a latest.yml and an "installer". Every path goes through the real
 * module — the dev build that cannot update, already up to date, the server
 * failing, a download that does not match its checksum, an update found then
 * downloaded and verified, automatic mode, clearing the cache once an update
 * has installed, and a downloaded update installing itself once the computer
 * is left alone — and when it must not — without touching the real releases
 * or installing anything. Then the settings window, to see it says which of
 * the two it will be.
 *
 *   npx electron tools/check-update.js
 *   npx electron tools/check-update.js --live
 *
 * --live asks the real GitHub releases instead and downloads the newest
 * installer, proving latest.yml, the asset's name and its checksum on the
 * release all agree. Run it after publishing one.
 */

const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, ipcMain, powerMonitor } = require('electron');
const { autoUpdater } = require('electron-updater');
const { UUID } = require('builder-util-runtime');
const pkg = require('../package.json');
const { DEFAULTS } = require('../src/main/settings');
const { registryHasString } = require('../src/main/win32');
const { LANGUAGES } = require('../src/shared/i18n');

app.on('window-all-closed', () => {});

const ROOT = path.join(__dirname, '..');

// A cache of its own, so a real pending update is never touched.
const CACHE_NAME = 'took-updater-check';
const CACHE = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), CACHE_NAME);
const CONFIG = path.join(os.tmpdir(), `took-update-check-${process.pid}.yml`);

// Where the updater looks for an install for every user, played under HKCU
// so nothing here needs an administrator: one never written, and one that a
// check writes and removes again.
const NO_RECORD = `HKCU\\Software\\took-update-check-none-${process.pid}`;
const RECORD = `HKCU\\Software\\took-update-check-${process.pid}`;

let failures = 0;

function check(label, condition, detail) {
  console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
  if (!condition) failures++;
}

app.whenReady().then(async () => {
  try {
    if (process.argv.includes('--live')) await live();
    else {
      await local();
      await settingsWindow();
    }
  } catch (err) {
    check('跑完', false, err.message);
  } finally {
    // The downloaded "installer" must never look like an update to run on quit.
    autoUpdater.autoInstallOnAppQuit = false;
    fs.rmSync(CACHE, { recursive: true, force: true });
    fs.rmSync(CONFIG, { force: true });
  }

  console.log(`\n${failures ? `${failures} 项失败` : '全部通过'}`);
  app.exit(failures ? 1 : 0);
});

async function local() {
  console.log('更新（本地假服务器）');
  const { server, routes, url } = await serve();
  fs.writeFileSync(CONFIG, `provider: generic\nurl: ${url}\nupdaterCacheDirName: ${CACHE_NAME}\n`);
  autoUpdater.updateConfigPath = CONFIG;
  const installer = crypto.randomBytes(256 * 1024);

  try {
    autoUpdater.forceDevUpdateConfig = false;
    let u = fresh();
    check('开发版说明只有安装版能更新', u.updater.check().status === 'unsupported');

    autoUpdater.forceDevUpdateConfig = true;
    publish(routes, '0.0.1', installer);
    u = fresh();
    u.updater.check();
    check('已经是最新', (await u.until('latest', 'error')).status === 'latest');

    routes.clear();
    u.updater.check();
    const down = await u.until('error', 'latest');
    check('服务器出错时报错，不崩', down.status === 'error', down.message);

    publish(routes, '999.0.0', installer, { tamper: true });
    u = fresh();
    u.updater.check();
    await u.until('available', 'error');
    u.updater.download();
    const bad = await u.until('error', 'ready');
    check('下载的文件对不上校验值就拒绝', bad.status === 'error' && /sha512|checksum/i.test(bad.message), bad.message);

    publish(routes, '999.0.1', installer);
    u = fresh();
    u.updater.check();
    const found = await u.until('available', 'error');
    check('发现新版本', found.status === 'available' && found.version === '999.0.1', found.version);
    await wait(600);
    check('自动更新关着时，不问就不下载', u.updater.get().status === 'available');
    u.updater.download();
    const ready = await u.until('ready', 'error');
    check('下载完并通过校验', ready.status === 'ready', ready.message);
    check('通知可以重启安装了', u.ready.includes('999.0.1'), JSON.stringify(u.ready));
    check('下载过程有进度', u.seen.some((s) => s.status === 'downloading'));
    check('已经下载好时再检查，不重复', u.updater.check().status === 'ready');

    publish(routes, '999.0.2', installer);
    u = fresh({ autoUpdate: true, firstCheck: 50 });
    const auto = await u.until('ready', 'error');
    check('自动更新开着：自己检查、自己下载', auto.status === 'ready' && auto.version === '999.0.2', auto.message || auto.version);
    check('没有可装的更新时，不会去装', fresh().updater.install() === false);

    console.log('\n更新装好之后');
    const pending = path.join(CACHE, 'pending');
    check('装好的这一版，安装包从缓存里清掉', u.updater.sweepInstalled(CACHE, '999.0.2') && !fs.existsSync(pending));
    fs.mkdirSync(pending, { recursive: true });
    fs.writeFileSync(path.join(pending, 'update-info.json'), JSON.stringify({ fileName: 'Took-Setup-999.1.0.exe' }));
    check('还没装的更新留着', u.updater.sweepInstalled(CACHE, '999.0.2') === false && fs.existsSync(pending));
    fs.rmSync(pending, { recursive: true, force: true });

    await awayInstall(routes, installer);
  } finally {
    server.close();
  }
}

/**
 * A downloaded update installs itself only with automatic updates on, once
 * nobody is at the computer — ten minutes without input, or locked, on two
 * looks running — and only when Took has nothing open that a restart would
 * lose, the install needs no administrator, and that version has not failed
 * to install before.
 *
 * The system's idle time is played here, the way powerMonitor reports it
 * against the threshold it is asked about; so is the clock, for a computer
 * that sleeps between two looks. Installing is recorded instead of done: the
 * real one would quit this check and run the made-up installer.
 */
async function awayInstall(routes, installer) {
  console.log('\n离开电脑时自己装');
  const realIdle = powerMonitor.getSystemIdleState;
  const answer = realIdle.call(powerMonitor, 600);
  check('powerMonitor 真的说得出电脑闲不闲', ['active', 'idle', 'locked', 'unknown'].includes(answer), answer);

  let idleFor = 0;
  let locked = false;
  let free = true;
  let sleepAfterLook = false;
  let skew = 0;
  const installs = [];
  const installsAtLook = []; // how many installs had happened as each look began
  const realNow = Date.now;
  powerMonitor.getSystemIdleState = (threshold) => {
    installsAtLook.push(installs.length);
    if (sleepAfterLook) {
      skew += 10 * 60 * 1000; // the computer sleeps ten minutes before the next look
      sleepAfterLook = false;
    }
    return locked ? 'locked' : idleFor >= threshold ? 'idle' : 'active';
  };
  autoUpdater.quitAndInstall = (silent, relaunch) => installs.push([silent, relaunch]);
  Date.now = () => realNow() + skew;

  // Each copy gets a cache of its own for its note of what it tried to
  // install, unless a check carries one across restarts on purpose.
  const caches = [];
  const own = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'took-update-check-'));
    caches.push(dir);
    return dir;
  };
  const auto = (extra = {}) => ({ autoUpdate: true, firstCheck: 50, mayRestart: () => free, awayCheck: 40, cache: own(), ...extra });
  /** Wait for `n` more looks — or a second, since nobody looks once an update is installing. */
  const looks = async (n) => {
    const target = installsAtLook.length + n;
    for (let i = 0; i < 100 && installsAtLook.length < target; i++) await wait(10);
  };
  const shown = () => JSON.stringify(installs);

  try {
    publish(routes, '999.0.3', installer);

    let u = fresh(auto());
    await ready(u);
    await looks(3);
    check('有人在用电脑时不装', installs.length === 0, shown());
    idleFor = 9 * 60 + 59;
    await looks(3);
    check('闲置不到十分钟不装', installs.length === 0, shown());
    idleFor = 10 * 60;
    free = false;
    await looks(3);
    check('Took 还开着东西（取景层、录屏、贴图……）时不装', installs.length === 0, shown());
    free = true;
    await looks(2);
    check('离开十分钟、Took 也空着：静默安装，装完重新打开', shown() === '[[true,true]]', shown());
    check('因为更新重启：暂存的录屏留着，剪贴板可能还指着它', u.updater.restartingForUpdate() === true);
    await looks(3);
    check('只装一次，不会过一会儿再来', installs.length === 1, shown());

    installs.length = 0;
    idleFor = 0;
    u = fresh(auto());
    await ready(u);
    await looks(1);
    idleFor = 60 * 60;
    let first = installsAtLook.length;
    await looks(3);
    check('要连着两次都看到没人才装', installsAtLook[first + 1] === 0 && installs.length === 1, JSON.stringify(installsAtLook.slice(first)));

    // A look after the computer slept starts the count again: it may be the
    // one that fell due during the sleep, landing as its owner wakes it.
    installs.length = 0;
    idleFor = 0;
    u = fresh(auto());
    await ready(u);
    await looks(1);
    idleFor = 60 * 60;
    sleepAfterLook = true;
    first = installsAtLook.length;
    await looks(4);
    check('睡过一觉回来，要重新连着看两次才装', installsAtLook[first + 2] === 0 && installs.length === 1, JSON.stringify(installsAtLook.slice(first)));

    installs.length = 0;
    idleFor = 0;
    locked = true;
    u = fresh(auto());
    await ready(u);
    await looks(3);
    check('锁屏了也算离开', installs.length === 1, shown());

    installs.length = 0;
    locked = false;
    idleFor = 60 * 60;
    u = fresh(auto({ autoUpdate: false }));
    u.updater.check();
    await u.until('available', 'error');
    u.updater.download();
    await ready(u);
    await looks(3);
    check('自动更新关着：下载好了也等你点', installs.length === 0, shown());
    u.updater.setAuto(true);
    await looks(3);
    check('下载好之后才打开自动更新，离开时也会自己装', installs.length === 1, shown());

    installs.length = 0;
    u = fresh(auto({ autoUpdate: false }));
    u.updater.check();
    await u.until('available', 'error');
    u.updater.download();
    await ready(u);
    u.updater.install(false);
    check('从托盘退出时装：不重启，暂存的录屏照常删掉', shown() === '[[true,false]]' && u.updater.restartingForUpdate() === false, shown());

    installs.length = 0;
    idleFor = 0;
    u = fresh(auto());
    await ready(u);
    u.updater.setAuto(false);
    idleFor = 60 * 60;
    await looks(3);
    check('关掉自动更新以后，不再自己装', installs.length === 0, shown());

    // Installed for every user, the installer asks for an administrator's yes,
    // and nobody would be there to give it: such an update waits for a click.
    installs.length = 0;
    await withProgramFiles(path.dirname(path.dirname(process.execPath)), async () => {
      u = fresh(auto());
      const found = await ready(u);
      await looks(3);
      check('装在 Program Files 里：要管理员同意，不自己装', found.selfInstall === false && installs.length === 0, shown());
      fresh(); // stops it before the folders are put back
    });
    await withInstallRecord(async () => {
      u = fresh(auto({ installKey: RECORD }));
      const found = await ready(u);
      await looks(3);
      check('注册表里记着为所有用户装过：要管理员同意，不自己装', found.selfInstall === false && installs.length === 0, shown());
      fresh(); // stops it before the record goes
    });

    // An install that did not take — Took is back, still on the old version —
    // is not tried again unattended: that version waits for a click.
    installs.length = 0;
    const kept = own();
    const restart = () => fresh(auto({ cache: kept, version: '0.1.10' }));
    u = restart();
    await ready(u);
    await looks(3);
    const tried = installs.length;
    u = restart();
    const again = await ready(u);
    await looks(3);
    check('上次自己装没装上的版本，不再自己装', tried === 1 && again.selfInstall === false && installs.length === 1, shown());
    publish(routes, '999.0.5', installer);
    u = restart();
    const next = await ready(u);
    await looks(3);
    check('出了更新的版本，又会自己装', next.version === '999.0.5' && next.selfInstall === true && installs.length === 2, shown());
  } finally {
    fresh(); // stops the last one's timers
    powerMonitor.getSystemIdleState = realIdle;
    // Never the real one again in this check: a copy a broken updater left
    // looking would run the made-up installer and quit.
    autoUpdater.quitAndInstall = () => {};
    Date.now = realNow;
    caches.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }));
  }

  console.log('\n怎么装的，更新要管理员同意');
  const { updater } = fresh();
  check('找的安装记录，用的是 package.json 里固定的 guid', updater.INSTALL_KEY === `HKLM\\Software\\${pkg.build.nsis.guid}`, updater.INSTALL_KEY);
  const computed = UUID.v5(pkg.build.appId, UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3'));
  check('固定的 guid 就是 electron-builder 按 appId 算出来的，已经装好的 Took 对得上', computed === pkg.build.nsis.guid, computed);
  await withProgramFiles('C:\\Program Files', async () => {
    const cases = [
      ['只为自己装的（AppData 里）', 'C:\\Users\\dimon\\AppData\\Local\\Programs\\took\\Took.exe', false],
      ['为所有用户装的（Program Files 里）', 'C:\\Program Files\\Took\\Took.exe', true],
      ['32 位的 Program Files 也算', 'C:\\Program Files (x86)\\Took\\Took.exe', true],
      ['大小写不同也认得', 'c:\\program files\\Took\\Took.exe', true],
      ['名字开头一样的别的文件夹不算', 'C:\\Program Files Extra\\Took\\Took.exe', false],
    ];
    for (const [label, exe, want] of cases) check(label, updater.needsAdmin(exe, NO_RECORD) === want, exe);
  });
  await withInstallRecord(async () => {
    const mine = 'C:\\Users\\dimon\\AppData\\Local\\Programs\\took\\Took.exe';
    check('这份只为自己装，但还有一份为所有用户装的：安装程序照样要管理员', updater.needsAdmin(mine, RECORD) === true);
    // Managed PCs may forbid reg.exe; with no program found at all, the
    // registry must still be read.
    const path_ = process.env.PATH;
    process.env.PATH = '';
    try {
      check('读注册表不靠另开程序（reg.exe 被禁用也读得到）', updater.needsAdmin(mine, RECORD) === true);
    } finally {
      process.env.PATH = path_;
    }
  });
  // The real record lives under HKLM, which anyone may read: every Windows
  // names itself there.
  const windowsName = registryHasString('HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion', 'ProductName');
  check('HKLM 也读得到（拿 Windows 自己的版本名试）', windowsName === true, String(windowsName));
}

/** The update downloaded and verified — anything else fails the run, so no check after it passes for nothing. */
async function ready(u) {
  const state = await u.until('ready', 'error');
  if (state.status !== 'ready') throw new Error(`更新没下载好：${state.message || state.status}`);
  return state;
}

/** Run `fn` with an install for every user recorded at RECORD, the way the installer records one, then remove it. */
async function withInstallRecord(fn) {
  const reg = (args) => execFileSync('reg', args, { stdio: 'ignore', windowsHide: true });
  reg(['add', RECORD, '/v', 'InstallLocation', '/d', 'C:\\Program Files\\Took', '/f']);
  try {
    await fn();
  } finally {
    reg(['delete', RECORD, '/f']);
  }
}

/**
 * Run `fn` with the Program Files folders Windows names in the environment
 * set as if `root` were the 64-bit one, then put them back.
 */
async function withProgramFiles(root, fn) {
  const names = ['ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)'];
  const saved = names.map((name) => process.env[name]);
  process.env.ProgramFiles = root;
  process.env.ProgramW6432 = root;
  process.env['ProgramFiles(x86)'] = `${root} (x86)`;
  try {
    await fn();
  } finally {
    names.forEach((name, i) => {
      if (saved[i] === undefined) delete process.env[name];
      else process.env[name] = saved[i];
    });
  }
}

/**
 * The settings window, holding a downloaded update: with automatic updates on
 * it says the update installs itself once you step away; off — or for an
 * update that cannot install itself — that it waits for the button.
 */
async function settingsWindow() {
  console.log('\n设置窗口');
  let selfInstall = true;
  const holding = () => ({ status: 'ready', version: '999.0.4', selfInstall });
  ipcMain.handle('settings:load', () => ({
    settings: { ...structuredClone(DEFAULTS), autoUpdate: true },
    autoLaunch: false,
    version: '0.0.0',
    update: holding(),
    defaults: { ...DEFAULTS, saveDirLabel: 'C:\\Took', languages: LANGUAGES },
  }));
  ipcMain.handle('settings:save', (event, next) => ({ ok: true, languageChanged: false, settings: next, autoLaunch: false }));
  ipcMain.handle('settings:pick-dir', () => null);
  ipcMain.handle('update:check', () => holding());

  let page = await openSettings();
  try {
    const auto = await page.status();
    check('自动更新开着：说离开电脑时会自己装', auto.includes('999.0.4') && auto.includes('离开电脑'), auto);
    check('也能马上装', (await page.button()) === '重启并安装', await page.button());

    await page.run(`document.getElementById('auto-update').click()`);
    await wait(300);
    const manual = await page.status();
    check('关掉自动更新：不再说会自己装', manual.includes('999.0.4') && !manual.includes('离开电脑'), manual);
    check('还是可以按按钮装', (await page.button()) === '重启并安装', await page.button());
  } finally {
    page.close();
  }

  selfInstall = false;
  page = await openSettings();
  try {
    const waits = await page.status();
    check('要管理员同意、或者上次没装上的：自动更新开着也不说会自己装', waits.includes('999.0.4') && !waits.includes('离开电脑'), waits);
  } finally {
    page.close();
  }
}

/** The real settings page, in Chinese, with what main answers stood in for above. */
async function openSettings() {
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
  const run = (js) => win.webContents.executeJavaScript(js);
  const status = () => run(`document.getElementById('update-status').textContent`);
  // Until the page has asked main for the update's state and shown it.
  for (let i = 0; i < 150 && !(await status()); i++) await wait(20);
  return {
    run,
    status,
    button: () => run(`document.getElementById('btn-update-action').textContent`),
    close: () => win.destroy(),
  };
}

async function live() {
  console.log('更新（真的 GitHub Releases）');
  fs.writeFileSync(CONFIG, `provider: github\nowner: dimon-kee\nrepo: took\nupdaterCacheDirName: ${CACHE_NAME}\n`);
  autoUpdater.updateConfigPath = CONFIG;
  autoUpdater.forceDevUpdateConfig = true;
  // Run as a script, "the running version" is Electron's own, which outranks
  // every Took release — so the newest one counts as a downgrade.
  autoUpdater.allowDowngrade = true;

  const u = fresh();
  u.updater.check();
  const found = await u.until('available', 'error', 60000);
  check('找到最新的发布', found.status === 'available', found.version || found.message);
  if (found.status !== 'available') return;

  u.updater.download();
  const ready = await u.until('ready', 'error', 15 * 60000);
  check('安装包下载下来，校验值对得上', ready.status === 'ready', ready.message || `v${ready.version}`);
}

/** The copy of the updater module fresh() made last. */
let latest = null;

/**
 * A fresh copy of the updater module, wired to a fresh set of listeners. The
 * copy before it stops checking, so its timers cannot act on later checks.
 */
function fresh(opts = {}) {
  if (latest) latest.setAuto(false);
  autoUpdater.removeAllListeners();
  delete require.cache[require.resolve('../src/main/updater')];
  const updater = require('../src/main/updater');
  latest = updater;

  const seen = [];
  const ready = [];
  updater.init({
    autoUpdate: false,
    // The note of what it tried to install, and the install record it reads,
    // are this check's own — never the real Took's.
    cache: CACHE,
    installKey: NO_RECORD,
    onChange: (s) => seen.push(s),
    onReady: (v) => ready.push(v),
    ...opts,
  });

  /** Wait for any of the given statuses, starting from the next change. */
  async function until(...args) {
    const ms = typeof args[args.length - 1] === 'number' ? args.pop() : 20000;
    const from = seen.length;
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const hit = seen.slice(from).find((s) => args.includes(s.status));
      if (hit) return hit;
      await wait(25);
    }
    throw new Error(`等不到 ${args.join(' / ')}，最后是 ${JSON.stringify(seen[seen.length - 1])}`);
  }

  return { updater, seen, ready, until };
}

/** Put a release up: its latest.yml, and the installer it names. */
function publish(routes, version, installer, { tamper = false } = {}) {
  const name = `Took-Setup-${version}.exe`;
  const sha512 = crypto.createHash('sha512').update(tamper ? Buffer.from('something else') : installer).digest('base64');
  routes.set(
    '/latest.yml',
    Buffer.from(
      `version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${sha512}\n    size: ${installer.length}\n` +
        `path: ${name}\nsha512: ${sha512}\nreleaseDate: '2026-01-01T00:00:00.000Z'\n`
    )
  );
  routes.set(`/${name}`, installer);
}

function serve() {
  const routes = new Map();
  const server = http.createServer((req, res) => {
    const body = routes.get(decodeURIComponent(req.url.split('?')[0]));
    if (!body) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Length': body.length });
    res.end(body);
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve({ server, routes, url: `http://127.0.0.1:${server.address().port}/` }))
  );
}

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
