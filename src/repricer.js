// Listing repricer for the Community Market (📉). Loaded by main.js (one call, isolated in try/catch).
// The account bar button turns it on/off; the ⚙ opens a window where the player picks which listings to manage, the
// target price and the step. The work itself runs in the game page (src/preload/repricer-frame.js), where the socket
// and the account state are. Here we only keep the configuration (repricer.json), push it to the page and read the
// summary every second.
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { isProblem } = require('./problem-text');
const { t, loadPage, dicts } = require('./i18n');
const accountNames = require('./account-names');
const { createRestockLog } = require('./restock-log');

const TICK_MS = 1000;
const MAX_ACCOUNTS = 4;
const MAX_LISTINGS = 300;
const MAX_PRICE = 1e12;
const DEFAULT_STEP_PCT = 1;

// Values coming from the window or the file: anything that makes no sense falls back to a default or to its limit.
function sanitize(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const int = (x, min, max, def) => {
    const n = Number(x);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : def;
  };
  const listings = {};
  const src = c.listings && typeof c.listings === 'object' ? c.listings : {};
  for (const [id, l] of Object.entries(src).slice(0, MAX_LISTINGS)) {
    const n = Number(id);
    if (!Number.isInteger(n) || n <= 0 || !l || typeof l !== 'object') continue;
    const kind = l.kind === 'abs' ? 'abs' : 'pct';
    listings[n] = {
      on: l.on !== false,
      target: int(l.target, 1, MAX_PRICE, 1),
      kind,
      step: kind === 'abs' ? int(l.step, 1, MAX_PRICE, 1) : Math.min(90, Math.max(0.1, Number(l.step) || DEFAULT_STEP_PCT)),
    };
  }
  return { on: !!c.on, extend: c.extend !== false, goldFloor: int(c.goldFloor, 0, MAX_PRICE, 0), listings };
}

// The script that runs in the page: pushes the config only when it changed (or the page reloaded) and returns the summary.
const script = (json) => `(() => {
  const r = window.__pkRepricer;
  if (!r) return null;
  ${json ? `r.configure(${json});` : ''}
  return r.summary();
})()`;

// Texts the game page uses (its preload cannot see the language files): only the repricer.frame.* keys, in the current language.
function frameDict() {
  const out = {};
  for (const k of Object.keys(dicts.en)) if (k.startsWith('repricer.frame.')) out[k] = t(k);
  return out;
}

module.exports = function init({ getSlots, sendLog, onProblem = () => {} }) {
  const file = () => path.join(app.getPath('userData'), 'repricer.json');
  const framePath = path.join(__dirname, 'preload', 'repricer-frame.js');
  const windowPreload = path.join(__dirname, 'preload', 'repricer-window.js');
  const windowPage = path.join(__dirname, 'ui', 'repricer.html');

  const hist = createRestockLog(app.getPath('userData'), { prefix: 'repricer-log' });
  const cfgs = new Map(); // account id -> sanitized config
  const status = new Map(); // account id -> summary returned by the page in the last cycle
  const pushed = new Map(); // account id -> last JSON pushed to the page
  const seen = new Map(); // account id -> last log line already taken to the app log
  const wins = new Map(); // account id -> settings window
  let running = false;

  function load() {
    let raw = {};
    try {
      raw = JSON.parse(fs.readFileSync(file(), 'utf8')) || {};
    } catch {
      /* no file: everything off, defaults */
    }
    for (let id = 1; id <= MAX_ACCOUNTS; id++) cfgs.set(id, sanitize(raw[id]));
  }

  const cfgOf = (id) => cfgs.get(id) ?? sanitize(null);

  function save(id, cfg) {
    cfgs.set(id, cfg);
    try {
      fs.writeFileSync(file(), JSON.stringify(Object.fromEntries(cfgs), null, 2));
    } catch (err) {
      console.error('could not save repricer.json:', err);
    }
  }

  function logNew(id, lines) {
    if (!Array.isArray(lines) || !lines.length) return;
    const last = seen.get(id);
    const i = last === undefined ? -1 : lines.lastIndexOf(last);
    const fresh = lines.slice(i + 1);
    for (const line of fresh) {
      const problem = isProblem(line);
      sendLog({ acc: `conta${id}`, kind: 'load', level: problem ? 'warn' : 'info', text: t('repricer.log.line', { text: line }) });
      if (problem) onProblem({ source: 'repricer', acc: id, text: line });
    }
    hist.append(id, fresh);
    seen.set(id, lines[lines.length - 1]);
  }

  // Short text next to the button (orange when something prevents the repricing) and a detailed hint.
  function diag(id) {
    const c = cfgOf(id);
    if (!c.on) return { badge: '', hint: t('repricer.diag.off') };
    const s = status.get(id);
    if (!s) return { badge: t('repricer.diag.noHook.badge'), hint: t('repricer.diag.noHook.hint') };
    if (!s.connected) return { badge: t('repricer.diag.noGame.badge'), hint: t('repricer.diag.noGame.hint') };
    if (s.tfa) return { badge: t('repricer.diag.tfa.badge'), hint: t('repricer.diag.tfa.hint') };
    const managed = Object.values(c.listings).filter((l) => l.on).length;
    if (!managed) return { badge: t('repricer.diag.none.badge'), hint: t('repricer.diag.none.hint') };
    const last = s.log?.at(-1);
    return { badge: '', hint: t('repricer.diag.running', { n: managed, last: last ? t('repricer.diag.last', { text: last }) : '' }) };
  }

  const payload = (id) => ({ ...cfgOf(id), watch: !!(wins.get(id) && !wins.get(id).isDestroyed()), i18n: frameDict() });

  // One cycle: for each open account, push the config if it changed and read the page's summary.
  async function tick() {
    if (running) return;
    running = true;
    try {
      for (const { id, view } of getSlots()) {
        let wc;
        try {
          wc = view.webContents;
          if (wc.isDestroyed() || wc.isLoading()) continue;
        } catch {
          continue; // view already destroyed
        }
        const json = JSON.stringify(payload(id));
        const push = pushed.get(id) !== json;
        try {
          const s = await wc.executeJavaScript(script(push ? json : null));
          if (!s) {
            status.delete(id);
            pushed.delete(id);
            continue;
          }
          status.set(id, s);
          if (push) pushed.set(id, json);
          if (!s.configured) pushed.delete(id); // new page (F5): push again on the next cycle
          logNew(id, s.log);
          // Listings that are gone (sold, cancelled, expired) leave the configuration.
          if (Array.isArray(s.gone) && s.gone.length) {
            const c = cfgOf(id);
            const listings = { ...c.listings };
            let changed = false;
            for (const g of s.gone) if (listings[g]) { delete listings[g]; changed = true; }
            if (changed) save(id, { ...c, listings });
          }
        } catch {
          /* page navigating: try again on the next cycle */
        }
      }
    } finally {
      running = false;
    }
  }

  function openWindow(id) {
    const w = wins.get(id);
    if (w && !w.isDestroyed()) {
      w.show();
      w.focus();
      return;
    }
    const win = new BrowserWindow({
      width: 900,
      height: 760,
      title: t('repricer.win.title', { name: accountNames.label(id) }),
      autoHideMenuBar: true,
      webPreferences: { preload: windowPreload },
    });
    loadPage(win.webContents, windowPage, { id: String(id) });
    wins.set(id, win);
    win.on('closed', () => { wins.delete(id); tick(); });
    tick(); // tells the page the window is open, so it reads the listing list right away
  }

  const idOf = (e) => [...wins].find(([, w]) => !w.isDestroyed() && w.webContents === e.sender)?.[0];

  load();
  accountNames.onChange((id) => { const w = wins.get(id); if (w && !w.isDestroyed()) w.setTitle(t('repricer.win.title', { name: accountNames.label(id) })); });
  ipcMain.handle('rpc:get', (e) => {
    const id = idOf(e);
    if (id === undefined) return null;
    const st = status.get(id) ?? null;
    if (st) logNew(id, st.log);
    return { id, label: accountNames.label(id), cfg: cfgOf(id), status: st, history: hist.read(id) };
  });
  ipcMain.handle('rpc:save', (e, raw) => {
    const id = idOf(e);
    if (id === undefined) return null;
    // the on/off switch belongs to the account bar: the window (which may be out of date) does not touch it
    save(id, { ...sanitize(raw), on: cfgOf(id).on });
    tick();
    return cfgOf(id);
  });
  // the game page preload asks, synchronously, for the texts in the current language (it runs before the game scripts)
  ipcMain.on('repricer:i18n', (e) => { e.returnValue = frameDict(); });
  setInterval(() => tick(), TICK_MS);

  const feature = {
    id: 'repricer',
    order: 25,
    label: '📉',
    get title() { return t('repricer.feature.title'); }, // evaluated on use, to follow a language change
    isOn: (id) => !!cfgOf(id).on,
    set: (id, on) => {
      save(id, { ...cfgOf(id), on: !!on });
      sendLog({ acc: `conta${id}`, kind: 'load', level: 'info', text: t(on ? 'repricer.log.on' : 'repricer.log.off') });
      tick();
    },
    settings: (id) => openWindow(id),
    badge: (id) => diag(id).badge,
    hint: (id) => diag(id).hint,
  };

  return {
    features: () => [feature],
    // Registers the preload before the account loads the game, so the page has the repricer from the start
    onSlotCreated(_id, view) {
      const ses = view.webContents.session;
      if (typeof ses.registerPreloadScript === 'function') {
        if (!ses.getPreloadScripts().some((p) => p.filePath === framePath)) ses.registerPreloadScript({ type: 'frame', filePath: framePath });
      } else {
        ses.setPreloads([...new Set([...ses.getPreloads(), framePath])]);
      }
    },
    onSlotRemoved(id) {
      status.delete(id);
      pushed.delete(id);
      seen.delete(id);
      wins.get(id)?.close();
      wins.delete(id);
    },
  };
};
