// PvP simulator window. The simulator itself is a static web app written by briaoAle (MIT, see THIRD-PARTY-NOTICES.md)
// and kept untouched under src/simulator/web/. It needs a real origin (fetch of the opponent data, Web Workers), which
// file:// does not give, so this module serves that folder on 127.0.0.1 with an ephemeral port and opens it in a window.
// Nothing here talks to the game or to any account: the page only reads the files served from the app folder.
const fs = require('fs');
const http = require('http');
const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { t, getLang, onChange: onLangChange } = require('./i18n');
const tracker = require('./simulator/tracker');
const profiles = require('./simulator/profiles');
const matchPaste = require('./simulator/match');
const settingsModule = require('./simulator/settings');

const WEB_DIR = path.join(__dirname, 'simulator', 'web');
const START_PAGE = '/deck/';
// the deck's own translation files, shared with the pages in src/ui (only these are reachable from the simulator origin)
const SHARED = { '/shared/i18n/': path.join(__dirname, 'i18n') };
const SHARED_FILES = { '/shared/ui-i18n.js': path.join(__dirname, 'ui', 'i18n.js') };
const OPPONENTS_ROUTE = '/simulador/adversarios.json';
const REFRESH_PASS_MS = 30 * 60 * 1000; // saved teams the tracker shows out of date are read again this often, while an account is open
const MAX_AGE_MS = 60 * 60 * 1000; // the published reading is asked for again when the saved one is older than this (and at most this often)
// The reading the deck downloads: the same file the web page uses (the GitHub workflow publishes it every six hours). About 2 MB for 2000 players.
const PUBLISHED_URL = 'https://robertcristianoo.github.io/multi-pokeidle-io/simulador/adversarios.json';
const PUBLISHED_MAX_BYTES = 8 * 1024 * 1024;
const PUBLISHED_TIMEOUT_MS = 60 * 1000;
const MIN_PLAYERS = 20; // a reading with fewer players is not used

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

// Every file a folder holds, by the URL path it is served at ("/deck/app.js"). A request can only pick from this list: a URL is
// never turned into a file path, so it cannot reach anything outside the folder.
function indexFolder(dir) {
  const files = new Map();
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { recursive: true, withFileTypes: true });
  } catch {
    return files;
  }
  for (const e of entries) {
    if (!e.isFile()) continue;
    const full = path.join(e.parentPath ?? e.path, e.name);
    files.set('/' + path.relative(dir, full).split(path.sep).join('/'), full);
  }
  return files;
}
const INDEX_TTL_MS = 2000; // a path that is not in the list is looked for again in the folder, at most this often
const indexes = new Map(); // folder -> { at, files }

// Maps a request path to a file of the folder (WEB_DIR by default), or null when the folder has no such regular file.
function resolveFile(urlPath, root = WEB_DIR) {
  let rel;
  try {
    rel = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  if (rel.includes('\0')) return null;
  if (rel.endsWith('/')) rel += 'index.html';
  let entry = indexes.get(root);
  if (!entry || (!entry.files.has(rel) && Date.now() - entry.at > INDEX_TTL_MS)) {
    entry = { at: Date.now(), files: indexFolder(root) };
    indexes.set(root, entry);
  }
  return entry.files.get(rel) ?? null;
}

// `overrides` maps a path to a function that returns the body (a Buffer) or null to fall back to the file on disk.
// `shared` maps URL prefixes to folders and `sharedFiles` single paths to files, both read-only and JavaScript only.
function createStaticServer(root = WEB_DIR, overrides = {}, { shared = {}, sharedFiles = {} } = {}) {
  const overrideBodies = new Map(Object.entries(overrides));
  const singleFiles = new Map(Object.entries(sharedFiles));
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    // the body of the route being asked for, if it is one of the overrides (compared one by one: a request never picks a function by name)
    const route = (req.url || '/').split('?')[0];
    let over = null;
    for (const [path_, body] of overrideBodies) if (path_ === route) { over = body(); break; }
    if (over) {
      res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : over);
      return;
    }
    const urlPath = (req.url || '/').split('?')[0];
    let file = null;
    if (singleFiles.has(urlPath)) file = singleFiles.get(urlPath);
    else {
      const prefix = Object.keys(shared).find((p) => urlPath.startsWith(p));
      file = prefix ? resolveFile('/' + urlPath.slice(prefix.length), shared[prefix]) : resolveFile(req.url || '/', root);
      if (prefix && file && path.extname(file) !== '.js') file = null;
    }
    if (!file) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    if (req.method === 'HEAD') res.end();
    else fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
  let starting = null;
  return {
    // resolves with the origin ("http://127.0.0.1:PORT"); starts only once
    start() {
      starting ??= new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
      });
      return starting;
    },
    close() {
      server.close();
      starting = null;
    },
  };
}

// The opponent teams: the reading the GitHub workflow publishes every six hours with the web page (the top 2000 of the ladder, read
// from the tracker once for everybody), kept in the user data folder. The deck downloads that one file instead of reading the tracker
// itself: a full reading is about 4,000 requests, and every deck would repeat it. Without a saved reading (first run, or the site is
// unreachable) the page falls back to the snapshot that ships with the app.
// `fetchFn` and `url` are injectable for tests. A download that is not a reading of at least MIN_PLAYERS players, or that is older than
// the one saved, is ignored.
function createOpponents({ file, fetchFn = fetch, url = PUBLISHED_URL, store = null, now = () => Date.now() }) {
  let cache = null;
  let pending = null;
  let lastTry = 0; // when the deck last asked for the published reading (it asks again after MAX_AGE_MS, whatever the answer)
  const load = () => {
    if (cache) return cache;
    try {
      const raw = fs.readFileSync(file);
      const j = JSON.parse(raw.toString('utf8'));
      if (Array.isArray(j.jogadores) && j.jogadores.length) cache = { body: raw, reading: j, at: Date.parse(j.lidoEm) || 0 };
    } catch { /* no saved reading */ }
    return cache;
  };
  return {
    // the reading with the exact teams laid over it (just the reading when there are none)
    body: () => {
      const c = load();
      if (!c) return null;
      return store && store.size() ? Buffer.from(JSON.stringify(store.merge(c.reading))) : c.body;
    },
    // the players still worth reading from the game, most important first
    wanted: () => (load() && store ? store.needsRead(store.merge(load().reading)) : []),
    // the saved teams to read again in the background (out of date, or older than a week)
    due: () => (load() && store ? store.refreshDue(store.merge(load().reading)) : []),
    stale: () => !load() || now() - Math.max(load().at, lastTry) > MAX_AGE_MS,
    // one download at a time; resolves true when a newer reading was saved
    refresh() {
      lastTry = now();
      pending ??= (async () => {
        try {
          const r = await fetchFn(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(PUBLISHED_TIMEOUT_MS) });
          if (!r.ok) return false;
          const text = await r.text();
          if (text.length > PUBLISHED_MAX_BYTES) return false;
          const reading = JSON.parse(text);
          if (!Array.isArray(reading.jogadores) || reading.jogadores.length < MIN_PLAYERS) return false;
          const at = Date.parse(reading.lidoEm);
          if (!Number.isFinite(at)) return false;
          const current = load();
          if (current && current.at >= at) return false; // the saved reading is as new: nothing to replace
          const raw = Buffer.from(text);
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, raw);
          cache = { body: raw, reading, at };
          return true;
        } catch (err) {
          console.error('simulator: could not download the published reading:', err.message);
          return false;
        } finally {
          pending = null;
        }
      })();
      return pending;
    },
  };
}

// `getSlots` returns the open accounts (their game pages carry the profile reader, src/preload/simulator-frame.js).
function createSimulator({
  mainWin = null,
  getSlots = () => [],
  sendLog = () => {},
  openCafe = () => {},
  setLang = () => {},
  getAccountNick = () => null, // the player name of an open account (src/account-names.js)
  store = profiles.createProfileStore({ file: path.join(app.getPath('userData'), 'simulator-profiles.json') }),
  // the last profile exactly as the game sent it, to check the field names against a real answer
  sampleFile = path.join(app.getPath('userData'), 'simulator-profile-sample.json'),
  opponents = createOpponents({ file: path.join(app.getPath('userData'), 'simulator-opponents.json'), store }),
  settings = settingsModule.createSimSettings({ file: path.join(app.getPath('userData'), 'simulator-settings.json') }),
  pause = (ms) => new Promise((r) => setTimeout(r, ms)), // waits between background reads (injectable for tests)
} = {}) {
  const web = createStaticServer(WEB_DIR, { [OPPONENTS_ROUTE]: () => opponents.body() }, { shared: SHARED, sharedFiles: SHARED_FILES });
  const framePath = path.join(__dirname, 'preload', 'simulator-frame.js');
  let win = null;
  let catalog = null;
  const readers = () => getSlots().filter((s) => s?.view?.webContents && !s.view.webContents.isDestroyed());
  // the open accounts whose player name is known, one per name: what "Myself" in the page offers
  function accountList() {
    const seen = new Set();
    const out = [];
    for (const s of readers()) {
      const nick = getAccountNick(s.id);
      if (typeof nick !== 'string' || !nick || seen.has(nick.toLowerCase())) continue;
      seen.add(nick.toLowerCase());
      out.push({ id: s.id, nick });
    }
    return out;
  }
  const call = (wc, code) => wc.executeJavaScript(code).catch(() => null);

  // Takes the profiles the open accounts have received (the player opening someone in the game, or a request below) into the store.
  async function ingest() {
    let saved = 0;
    for (const s of readers()) {
      const rows = await call(s.view.webContents, 'window.__pkSimProfiles ? window.__pkSimProfiles.drain() : []');
      for (const r of Array.isArray(rows) ? rows : []) {
        const entries = profiles.fromProfile((catalog ??= tracker.loadCatalog()), r.team);
        try { fs.writeFileSync(sampleFile, JSON.stringify({ nick: r.nick, at: r.at, team: r.team })); } catch { /* only a debugging aid */ }
        if (entries.length && store.put(r.nick, entries, r.at)) {
          saved++;
          sendLog({ kind: 'load', level: 'info', text: t('sim.log.profile', { nick: r.nick, n: entries.length }) });
        }
      }
    }
    if (saved) store.flush();
    return saved;
  }

  // Asks the game, through one open account, for the profile of `nick` and waits for the answer. Resolves with the status:
  // 'ok' (stored), 'wait' (asked too soon), 'backoff', 'offline' (no account connected) or 'timeout'.
  async function readExact(nick, { waitMs = 25000, pollMs = 500 } = {}) {
    const before = store.get(nick)?.at ?? 0;
    let status = 'offline';
    for (const s of readers()) {
      status = (await call(s.view.webContents, `window.__pkSimProfiles ? window.__pkSimProfiles.request(${JSON.stringify(String(nick))}) : 'offline'`)) ?? 'offline';
      if (status === 'sent') break;
    }
    if (status !== 'sent') return status;
    for (let waited = 0; waited < waitMs; waited += pollMs) {
      await new Promise((r) => setTimeout(r, pollMs));
      await ingest();
      if ((store.get(nick)?.at ?? 0) > before) return 'ok';
    }
    return 'timeout';
  }

  // The team of any player: the exact one when it was read from the game, else the tracker's estimate of their latest match.
  async function lookup(nick) {
    const n = String(nick ?? '').trim();
    if (!n || n.length > 30) return { ok: false, error: 'nick' };
    const rec = store.get(n);
    const exact = rec && { ok: true, nick: rec.nick, source: 'exact', at: rec.at, entries: rec.entries };
    try {
      const entries = await tracker.collectPlayer({ catalog: (catalog ??= tracker.loadCatalog()), nick: n, signal: AbortSignal.timeout(rec ? 8000 : 20000) });
      // each saved Pokémon stays exact while the tracker shows its species in the same slot (see profiles.mergeTeam): the team is
      // exact only when every slot is, else it is the estimate with the exact Pokémon laid over it
      const laid = entries && rec ? profiles.mergeTeam(rec.entries, entries) : null;
      if (exact && (!entries || laid.matched === entries.length)) return exact;
      return entries ? { ok: true, nick: n, source: 'estimated', at: Date.now(), entries: laid ? laid.time : entries, stale: !!rec } : { ok: false, error: 'notfound' };
    } catch (err) {
      if (exact) return exact; // offline: the saved reading is still the best data there is
      return { ok: false, error: /HTTP 404/.test(err.message) ? 'notfound' : 'network' };
    }
  }

  // a fight pasted from the tracker: both teams of the match; a side with a saved exact reading of the same species uses that reading
  async function pasteMatch(text) {
    const q = matchPaste.parseInput(text);
    if (!q) return { ok: false, error: 'input' };
    try {
      const m = await matchPaste.collectMatch({ catalog: (catalog ??= tracker.loadCatalog()), nick: q.nick, opponent: q.opponent, signal: AbortSignal.timeout(20000) });
      if (!m) return { ok: false, error: 'notfound' };
      const side = (s) => {
        const rec = store.get(s.nick);
        const laid = rec ? profiles.mergeTeam(rec.entries, s.entries) : null;
        return laid && laid.matched === s.entries.length ? { nick: s.nick, source: 'exact', entries: laid.time } : { nick: s.nick, source: 'estimated', entries: laid ? laid.time : s.entries };
      };
      return { ok: true, em: m.em, venci: m.venci, duracaoMs: m.duracaoMs, mine: side(m.mine), opp: side(m.opp) };
    } catch (err) {
      return { ok: false, error: /HTTP 404/.test(err.message) ? 'notfound' : 'network' };
    }
  }

  const fromWindow = (e) => !!win && !win.isDestroyed() && e.sender === win.webContents;
  for (const ch of ['sim:lookup', 'sim:read-exact', 'sim:status', 'sim:paste', 'sim:cafe', 'sim:set-lang', 'sim:accounts', 'sim:settings', 'sim:set-setting']) ipcMain.removeHandler(ch);
  ipcMain.handle('sim:accounts', (e) => (fromWindow(e) ? accountList() : []));
  ipcMain.handle('sim:lookup', (e, nick) => (fromWindow(e) ? lookup(nick) : null));
  ipcMain.handle('sim:read-exact', async (e, nick) => (fromWindow(e) ? { status: await readExact(String(nick ?? '').trim().slice(0, 30)) } : null));
  ipcMain.handle('sim:paste', (e, text) => (fromWindow(e) ? pasteMatch(String(text ?? '')) : null));
  ipcMain.handle('sim:cafe', (e) => { if (fromWindow(e)) openCafe(); });
  ipcMain.handle('sim:set-lang', (e, code) => { if (fromWindow(e) && typeof code === 'string') setLang(code.slice(0, 8)); });
  ipcMain.handle('sim:settings', (e) => (fromWindow(e) ? settings.all() : null));
  ipcMain.handle('sim:set-setting', (e, key, value) => (fromWindow(e) ? settings.set(String(key), value) : false));
  ipcMain.handle('sim:status', (e) => (fromWindow(e) ? { accounts: readers().length, exactPlayers: store.size() } : null));
  const offLang = onLangChange(() => { if (win && !win.isDestroyed()) { win.setTitle(t('sim.win.title')); win.loadURL(pageUrl()).catch(() => {}); } });
  let origin = '';
  const pageUrl = () => `${origin}${START_PAGE}?lang=${getLang()}`;

  const timer = setInterval(() => { ingest().catch(() => {}); }, 4000);
  // Background reads of the saved teams the tracker shows out of date (profiles.runRefreshPass): every REFRESH_PASS_MS, only while an
  // account is open, and one profile at a time through the reader's own rate limit (10 s apart, 2 minutes back-off).
  let passing = false;
  const refreshPass = async () => {
    if (passing || !opponents.due || !readers().length || !settings.get('autoRead')) return;
    passing = true;
    try {
      await profiles.runRefreshPass({ nicks: opponents.due(), readExact, sleep: pause, active: () => settings.get('autoRead') });
    } finally {
      passing = false;
    }
  };
  const passTimer = setInterval(() => { refreshPass().catch(() => {}); }, REFRESH_PASS_MS);
  timer.unref?.();

  async function show() {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
      return;
    }
    origin = await web.start();
    // the window never waits for the tracker: it opens at once with the saved reading, and a stale one is read in the background
    if (opponents.stale()) opponents.refresh();
    win = new BrowserWindow({
      width: 1400,
      height: 900,
      title: t('sim.win.title'),
      autoHideMenuBar: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'preload', 'simulator.js') },
    });
    win.on('closed', () => { win = null; });
    win.on('page-title-updated', (e) => e.preventDefault()); // keep the localized title, not the website's "Simulador · Tools"
    // links to other sites (the page credits PokeAPI) open in the user's browser, never inside the app
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\//.test(url)) require('electron').shell.openExternal(url);
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(origin)) e.preventDefault(); });
    await win.loadURL(pageUrl());
  }

  return {
    show,
    opponents,
    store,
    ingest,
    readExact,
    refreshPass,
    win: () => win,
    lookup,
    close: () => { clearInterval(timer); clearInterval(passTimer); offLang?.(); for (const ch of ['sim:lookup', 'sim:read-exact', 'sim:status', 'sim:paste', 'sim:cafe', 'sim:set-lang', 'sim:accounts', 'sim:settings', 'sim:set-setting']) ipcMain.removeHandler(ch); if (win && !win.isDestroyed()) win.close(); web.close(); },
    mainWin,
    // registers the profile reader before the account loads the game, like the other game-page readers
    onSlotCreated(_id, view) {
      const ses = view.webContents.session;
      if (typeof ses.registerPreloadScript === 'function') {
        if (!ses.getPreloadScripts().some((p) => p.filePath === framePath)) ses.registerPreloadScript({ type: 'frame', filePath: framePath });
      } else {
        ses.setPreloads([...new Set([...ses.getPreloads(), framePath])]);
      }
    },
    onSlotRemoved() {},
    flush: () => store.flush(),
  };
}

module.exports = { createSimulator, createStaticServer, createOpponents, resolveFile, WEB_DIR };
