// Map recovery: a failed map file is tested until it answers, then the account is reloaded (first plain, then clearing the
// cache), and after that the module stops instead of looping. Uses fake timers and fake pages; the last check runs a real
// Electron view through a navigation to make sure the pending test is cancelled.
const { app, check, finish } = require('./helpers');
const { EventEmitter } = require('events');
const { WebContentsView } = require('electron');
const { createMapRecovery, isMapFile, DELAYS_MS, WINDOW_MS } = require('../src/map-recovery');

const URL_PACK = 'https://pokeidle.io/assets/asset-packs/version.json';

function fakePage() {
  const wc = new EventEmitter();
  wc.calls = [];
  wc.isDestroyed = () => false;
  wc.reload = () => wc.calls.push('reload');
  wc.reloadIgnoringCache = () => wc.calls.push('reloadIgnoringCache');
  wc.session = { clearCache: async () => { wc.calls.push('clearCache'); } };
  return wc;
}

function setup() {
  const s = { clock: 1000, timers: [], notices: [], answers: true };
  s.recovery = createMapRecovery({
    notify: (n) => s.notices.push(n),
    probe: async () => s.answers,
    now: () => s.clock,
    setTimer: (fn, ms) => { const timer = { fn, ms }; s.timers.push(timer); return timer; },
    clearTimer: (timer) => { s.timers = s.timers.filter((x) => x !== timer); },
  });
  s.run = async () => { const timer = s.timers.shift(); await timer.fn(); return timer.ms; };
  s.wc = fakePage();
  s.recovery.attach(1, s.wc);
  s.fail = () => s.recovery.onError(1, { url: URL_PACK, error: 'net::ERR_FAILED' });
  return s;
}

app.whenReady().then(async () => {
  try {
    check(isMapFile(URL_PACK) && isMapFile('https://pokeidle.io/assets/world/maps/abc.json'), 'pack and map files are watched');
    check(!isMapFile('https://pokeidle.io/api/me') && !isMapFile('https://example.com/assets/world/offsets.json'), 'other requests are ignored');

    let s = setup();
    s.recovery.onError(1, { url: URL_PACK, error: 'net::ERR_ABORTED' });
    s.recovery.onCompleted(1, { url: URL_PACK, statusCode: 404 });
    check(s.timers.length === 0, 'aborted requests and 404 do nothing');
    s.recovery.onCompleted(1, { url: URL_PACK, statusCode: 503 });
    check(s.timers.length === 1, 'a server error starts the test');
    s.recovery.onCompleted(1, { url: URL_PACK, statusCode: 200 });
    check(s.timers.length === 1, 'a later success of the same file does not cancel it');
    await s.run();
    check(s.wc.calls.join() === 'reload', 'and the account is still reloaded');

    s = setup();
    const URL_MAP = 'https://pokeidle.io/assets/world/maps/abc.json';
    s.recovery.onError(1, { url: URL_MAP, error: 'net::ERR_FAILED' });
    s.fail(); // the pack fails too and the game never asks for it again
    s.recovery.onCompleted(1, { url: URL_MAP, statusCode: 200 });
    await s.run();
    check(s.wc.calls.join() === 'reload', 'a map that loads later does not hide the failed pack');

    s = setup();
    s.answers = false;
    s.fail();
    s.fail();
    check(s.timers.length === 1, 'several failures share one pending test');
    const delays = [];
    for (let i = 0; i < DELAYS_MS.length + 2; i++) delays.push(await s.run());
    check(delays.join() === [...DELAYS_MS, 300000, 300000].join(), 'waits longer each time and keeps the last delay');
    check(s.notices.length === 1 && s.wc.calls.length === 0, 'warns once and does not reload while there is no answer');
    s.answers = true;
    await s.run();
    check(s.wc.calls.join() === 'reload', 'reloads once the file answers');

    s.fail();
    await s.run();
    check(s.wc.calls.join() === 'reload,clearCache,reloadIgnoringCache', 'the second time clears the cache');

    s.fail();
    s.fail();
    check(s.timers.length === 0 && s.notices.length === 2, 'then stops and warns once');

    s.clock += WINDOW_MS + 1;
    s.fail();
    check(s.timers.length === 1, 'tries again after the window');
    s.wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    check(s.timers.length === 0, 'a new page cancels the pending test');

    const view = new WebContentsView();
    s = setup();
    s.recovery.attach(2, view.webContents);
    s.recovery.onError(2, { url: URL_PACK, error: 'net::ERR_FAILED' });
    await view.webContents.loadURL('data:text/html,ok');
    check(s.timers.length === 0, 'a real navigation cancels the pending test');
  } catch (err) {
    check(false, `unexpected error: ${err.stack || err}`);
  }
  finish();
});
