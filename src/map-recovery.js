// Recovers an account whose game could not load the map or sprite files.
//
// The game keeps the first failed load of the sprite pack and map tables until the page is reloaded, so one network drop
// leaves the account without a map and icons. This module watches the failed requests of each game page, tests the failed
// file from the account's own session until it answers, and then reloads that account: first a plain reload, then one that
// clears the HTTP cache. Cookies, login and local data are never touched. After MAX_RELOADS within WINDOW_MS it stops and
// tells the user, so a lasting problem cannot turn into a reload loop.
//
//   createMapRecovery({ sendLog, notify }) -> { attach(id, webContents), onCompleted(id, details), onError(id, details) }

const { t } = require('./i18n');
const accountNames = require('./account-names');

const HOST = 'pokeidle.io';
const PATHS = /^\/assets\/(asset-packs|world)\/.+\.json$|^\/assets-packs\/.+\.json$/;
const DELAYS_MS = [5000, 15000, 30000, 60000, 120000, 300000]; // the last one repeats
const WINDOW_MS = 30 * 60000;
const MAX_RELOADS = 2;
const PROBE_TIMEOUT_MS = 30000;

function isMapFile(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === HOST && PATHS.test(u.pathname);
  } catch {
    return false;
  }
}

async function probeInSession(wc, url) {
  const res = await wc.session.fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
  if (!res.ok) return false;
  await res.json(); // a truncated body or a block page must not count as an answer
  return true;
}

function createMapRecovery({
  sendLog = () => {},
  notify = () => {},
  probe = probeInSession,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  const states = new Map(); // account id -> { wc, pending, reloads, warned }

  const log = (id, level, text) => sendLog({ acc: `conta${id}`, kind: 'load', level, text });
  const warn = (id, key) => notify({ kind: 'fail', title: t('app.map.title', { name: accountNames.label(id) }), text: t(key), ms: 5000 });

  function cancel(state) {
    if (!state.pending) return;
    clearTimer(state.pending.timer);
    state.pending = null;
  }

  function attach(id, wc) {
    const previous = states.get(id);
    if (previous) cancel(previous);
    // the reload history survives turning the account off and on
    const state = { wc, pending: null, reloads: previous?.reloads ?? [], warned: previous?.warned ?? false };
    states.set(id, state);
    // a new page (by the user or by this module) starts loading everything again
    wc.on('did-start-navigation', (e, _url, inPage, mainFrame) => {
      if ((e?.isMainFrame ?? mainFrame) && !(e?.isSameDocument ?? inPage)) cancel(state);
    });
    wc.once('destroyed', () => cancel(state));
  }

  function schedule(id, state) {
    const { pending } = state;
    const delay = DELAYS_MS[Math.min(pending.attempt, DELAYS_MS.length - 1)];
    pending.timer = setTimer(() => check(id, state, pending), delay);
  }

  async function check(id, state, pending) {
    const { wc } = state;
    if (state.pending !== pending || wc.isDestroyed()) return;
    let ok = false;
    try {
      ok = await probe(wc, pending.url);
    } catch {}
    if (state.pending !== pending || wc.isDestroyed()) return; // reloaded or turned off while probing
    if (!ok) {
      pending.attempt++;
      if (pending.attempt === DELAYS_MS.length) {
        log(id, 'error', t('app.map.log.unreachable', { url: pending.url }));
        warn(id, 'app.map.unreachable');
      }
      schedule(id, state);
      return;
    }
    state.pending = null;
    state.reloads = state.reloads.filter((at) => now() - at < WINDOW_MS);
    const clear = state.reloads.length > 0;
    state.reloads.push(now());
    log(id, 'warn', t(clear ? 'app.map.log.clearCache' : 'app.map.log.reload'));
    try {
      if (!clear) return wc.reload();
      await wc.session.clearCache();
      if (!wc.isDestroyed()) wc.reloadIgnoringCache();
    } catch (err) {
      log(id, 'error', String(err?.message ?? err));
    }
  }

  function failed(id, url, reason) {
    const state = states.get(id);
    if (!state || state.pending) return;
    state.reloads = state.reloads.filter((at) => now() - at < WINDOW_MS);
    if (state.reloads.length >= MAX_RELOADS) {
      if (state.warned) return;
      state.warned = true;
      log(id, 'error', t('app.map.log.giveUp', { url }));
      warn(id, 'app.map.giveUp');
      return;
    }
    state.warned = false;
    state.pending = { url, attempt: 0, timer: null };
    log(id, 'warn', t('app.map.log.failed', { error: reason, url }));
    schedule(id, state);
  }

  // Completed requests: a server error counts as a failure. A success never cancels a pending recovery: the files that failed
  // together with this one (pack, tables) are not requested again by the game.
  function onCompleted(id, d) {
    if (!isMapFile(d.url)) return;
    if (d.statusCode >= 500 || d.statusCode === 429) failed(id, d.url, `HTTP ${d.statusCode}`);
  }

  // Requests with no answer at all. ERR_ABORTED is the page itself giving up (navigation, reload).
  function onError(id, d) {
    if (d.error === 'net::ERR_ABORTED' || !isMapFile(d.url)) return;
    failed(id, d.url, d.error);
  }

  return { attach, onCompleted, onError };
}

module.exports = { createMapRecovery, isMapFile, DELAYS_MS, WINDOW_MS, MAX_RELOADS };
