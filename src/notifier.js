// Phone notifications: sends the app's events to a channel that the player sets up on their own (ntfy, Telegram or
// Discord). There is no server in the middle: every installation posts straight from this PC to the destination the
// player registered, so nobody ever receives another player's events and every player chooses their own services.
//
// Layers:
//   - pure helpers (sanitizeConfig, build*Request, classifyStatus...): exported for the tests;
//   - createNotifier(): the config store, the filters (master switch, event types, muted accounts), the anti-spam
//     (duplicates, queue size), the delivery with retries and the settings window.
// Secrets (the Telegram token and the Discord webhook) are sealed with the OS keystore when a codec is provided.
const crypto = require('crypto');
const path = require('path');
const { t, loadPage, onChange } = require('./i18n');

// Event types the app (or an add-on module) can emit. `sale` has no source yet (the game has no reliable "sold" message):
// it is reserved for modules that call `emit()` through the host.
const UI_EVENTS = ['shiny', 'capture', 'offline', 'supplies', 'level', 'energy', 'daily', 'stall', 'chest'];
const EVENT_TYPES = [...UI_EVENTS, 'sale'];
// Off until the player opts in: captures are the noisy one (sent as a summary every N minutes); the level goal, the energy
// limit and the daily report need a value or a choice from the player first.
const OFF_BY_DEFAULT = ['capture', 'level', 'energy', 'daily'];
const DIGEST_SUGGESTED = [60, 120, 180, 360, 720, 1440]; // offered as suggestions; any value from DIGEST_MIN to a day is accepted
const DIGEST_MIN = 10;
const DIGEST_MAX = 1440;
const DEFAULT_DIGEST = 60;
const DEFAULT_DAILY_HOUR = 21;
const PROVIDERS = ['ntfy', 'telegram', 'discord'];
// Optional events are registered at run time by modules that may or may not be installed (see registerEvent). Their names are
// plain identifiers, so a saved switch for one can be kept even while its module is absent.
const OPTIONAL_TYPE_RE = /^[a-z][a-z0-9-]{0,31}$/;
const MAX_EVENT_KEYS = 40;

const DEFAULT_NTFY_SERVER = 'https://ntfy.sh';
const TIMEOUT_MS = 10000;
const RETRY_DELAYS_MS = [1500, 5000];
const DEDUPE_MS = 60 * 1000;
const MAX_QUEUE = 50; // pending messages per service; the oldest are dropped first
const MAX_TEXT = 1800; // below every service's limit (Discord: 2000, Telegram: 4096)

const TOPIC_RE = /^[A-Za-z0-9_-]{6,64}$/;
const TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{20,60}$/;
const CHAT_RE = /^(-?\d{3,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/;
const WEBHOOK_RE = /^https:\/\/(?:(?:canary|ptb)\.)?(?:discord|discordapp)\.com\/api\/webhooks\/\d{5,25}\/[A-Za-z0-9._-]{10,200}$/;

const intIn = (x, min, max, def) => {
  if (x === undefined || x === null || String(x).trim() === '') return def; // nothing typed: the default, not 0
  let text = String(x).trim();
  if (/^\d{1,3}([.,\s]\d{3})+$/.test(text)) text = text.replace(/[.,\s]/g, ''); // "1.200" and "1,200" are twelve hundred, as players write levels
  const n = Math.floor(Number(text.replace(',', '.')));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const moneyIn = (x, max) => {
  const n = Number(String(x ?? '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(Math.min(max, Math.max(0, n)) * 100) / 100 : 0;
};
const clip = (s, n) => String(s ?? '').slice(0, n);
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x) => (typeof x === 'string' ? x.trim() : '');

function cleanServer(x) {
  try {
    const u = new URL(str(x));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return DEFAULT_NTFY_SERVER;
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return DEFAULT_NTFY_SERVER;
  }
}

const defaults = () => ({
  enabled: false,
  ntfy: { on: false, server: DEFAULT_NTFY_SERVER, topic: '' },
  telegram: { on: false, token: '', chatId: '' },
  discord: { on: false, webhook: '' },
  events: Object.fromEntries(EVENT_TYPES.map((e) => [e, !OFF_BY_DEFAULT.includes(e)])),
  captureDigestMin: DEFAULT_DIGEST,
  levelGoal: 0, // trainer level that triggers a message (0 = no goal)
  ballsLowAt: 0, // warn when the balls drop to this number (0 = only when they run out)
  energyLimit: 0, // monthly electricity cost that triggers a message (0 = no limit)
  dailyHour: DEFAULT_DAILY_HOUR, // local hour of the daily report
  mutedAccounts: [],
});

// Anything that makes no sense falls back to its default; secrets that do not match their format are dropped.
function sanitizeConfig(raw) {
  const r = isObj(raw) ? raw : {};
  const d = defaults();
  const nt = isObj(r.ntfy) ? r.ntfy : {};
  const tg = isObj(r.telegram) ? r.telegram : {};
  const dc = isObj(r.discord) ? r.discord : {};
  const events = { ...d.events };
  if (isObj(r.events)) {
    for (const e of EVENT_TYPES) if (typeof r.events[e] === 'boolean') events[e] = r.events[e];
    // the switch of an optional event is kept even while its module is not loaded
    for (const [k, v] of Object.entries(r.events)) {
      if (typeof v === 'boolean' && !(k in events) && OPTIONAL_TYPE_RE.test(k) && Object.keys(events).length < MAX_EVENT_KEYS) events[k] = v;
    }
  }
  const muted = Array.isArray(r.mutedAccounts) ? r.mutedAccounts.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 1000) : [];
  return {
    enabled: r.enabled === true,
    ntfy: { on: nt.on === true, server: cleanServer(nt.server), topic: TOPIC_RE.test(str(nt.topic)) ? str(nt.topic) : '' },
    telegram: { on: tg.on === true, token: TOKEN_RE.test(str(tg.token)) ? str(tg.token) : '', chatId: CHAT_RE.test(str(tg.chatId)) ? str(tg.chatId) : '' },
    discord: { on: dc.on === true, webhook: WEBHOOK_RE.test(str(dc.webhook)) ? str(dc.webhook) : '' },
    events,
    captureDigestMin: intIn(r.captureDigestMin, DIGEST_MIN, DIGEST_MAX, DEFAULT_DIGEST),
    levelGoal: intIn(r.levelGoal, 0, 10000000, 0),
    ballsLowAt: intIn(r.ballsLowAt, 0, 1000000, 0),
    energyLimit: moneyIn(r.energyLimit, 1000000),
    dailyHour: intIn(r.dailyHour, 0, 23, DEFAULT_DAILY_HOUR),
    mutedAccounts: [...new Set(muted)].sort((a, b) => a - b),
  };
}

// A service can send only when everything it needs is filled in and valid.
const isReady = (name, cfg) => {
  if (name === 'ntfy') return !!cfg.ntfy.topic;
  if (name === 'telegram') return !!cfg.telegram.token && !!cfg.telegram.chatId;
  if (name === 'discord') return !!cfg.discord.webhook;
  return false;
};

// ---- Requests (one per service). Every body is JSON, so accents and emoji need no header encoding. ----
const textOf = (msg) => clip(msg.text ? `${msg.title}\n${msg.text}` : msg.title, MAX_TEXT);

function buildNtfyRequest(cfg, msg) {
  return {
    url: cfg.ntfy.server,
    json: { topic: cfg.ntfy.topic, title: clip(msg.title, 250), message: clip(msg.text || msg.title, MAX_TEXT), priority: msg.priority ?? 3, tags: msg.tags ?? [] },
  };
}

function buildTelegramRequest(cfg, msg) {
  return {
    url: `https://api.telegram.org/bot${cfg.telegram.token}/sendMessage`,
    json: { chat_id: cfg.telegram.chatId, text: textOf(msg), disable_web_page_preview: true },
  };
}

function buildDiscordRequest(cfg, msg) {
  // allowed_mentions empty: text that came from the game can never ping @everyone or a role
  return {
    url: cfg.discord.webhook,
    json: { username: 'PokeIdle Multi', content: clip(msg.text ? `**${msg.title}**\n${msg.text}` : `**${msg.title}**`, MAX_TEXT), allowed_mentions: { parse: [] } },
  };
}

const BUILDERS = { ntfy: buildNtfyRequest, telegram: buildTelegramRequest, discord: buildDiscordRequest };

// HTTP status -> a reason the window can explain: bad (wrong data), rate (too fast), server (their problem)
function classifyStatus(status) {
  if (status === 429) return 'rate';
  if (status >= 500) return 'server';
  return 'bad';
}
const isTransient = (reason) => reason === 'network' || reason === 'rate' || reason === 'server';

const hex = (n) => crypto.randomBytes(n).toString('hex');
// The ntfy topic works as a password: long and random, so nobody can guess it.
const generateTopic = () => `pokeidle-${hex(10)}`;

// ---- Controller ----
// store: { get(), set(obj) }; codec: { enc(str)->str, dec(str)->str } (optional); fetchImpl/sleep/now: injected by the tests.
function createNotifier({
  mainWin = null,
  store,
  codec = null,
  getAccounts = () => [],
  fetchImpl = (...a) => globalThis.fetch(...a),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = () => Date.now(),
  retryDelays = RETRY_DELAYS_MS,
  ipc = null,
} = {}) {
  let win = null;

  const seal = (v) => (v && codec ? `enc:${codec.enc(v)}` : v);
  const unseal = (v) => {
    if (typeof v !== 'string' || !v.startsWith('enc:')) return v;
    try { return codec ? codec.dec(v.slice(4)) : ''; } catch { return ''; }
  };

  function load() {
    let raw = null;
    try { raw = store.get(); } catch { raw = null; }
    const r = isObj(raw) ? raw : {};
    // secrets are stored sealed: open them before validating
    const open = {
      ...r,
      telegram: isObj(r.telegram) ? { ...r.telegram, token: unseal(r.telegram.token) } : r.telegram,
      discord: isObj(r.discord) ? { ...r.discord, webhook: unseal(r.discord.webhook) } : r.discord,
    };
    return sanitizeConfig(open);
  }

  function save(cfg) {
    try {
      store.set({ ...cfg, telegram: { ...cfg.telegram, token: seal(cfg.telegram.token) }, discord: { ...cfg.discord, webhook: seal(cfg.discord.webhook) } });
    } catch (err) {
      console.error('could not save the notifier settings:', err);
    }
  }

  // Optional events: a module that is installed registers its own event (type, and functions that give its name and
  // description in the current language). The window lists it after the built-in ones; without the module nothing shows.
  const optional = new Map();
  function registerEvent(type, { name, desc } = {}) {
    if (typeof type !== 'string' || !OPTIONAL_TYPE_RE.test(type) || EVENT_TYPES.includes(type) || typeof name !== 'function' || typeof desc !== 'function') return false;
    optional.set(type, { name, desc });
    return true;
  }
  const known = (type) => EVENT_TYPES.includes(type) || optional.has(type);

  // True when a message of this type could go out right now: lets the app skip all parsing while it cannot.
  function wants(type) {
    const c = load();
    return known(type) && c.enabled && c.events[type] !== false && PROVIDERS.some((p) => c[p].on && isReady(p, c));
  }
  const digestMinutes = () => load().captureDigestMin;
  const settings = () => { const c = load(); return { levelGoal: c.levelGoal, ballsLowAt: c.ballsLowAt, energyLimit: c.energyLimit, dailyHour: c.dailyHour }; };

  // ---- Delivery ----
  async function post(name, cfg, msg) {
    const req = BUILDERS[name](cfg, msg);
    let last = { ok: false, error: 'network' };
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      try {
        const res = await fetchImpl(req.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(req.json),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.ok) return { ok: true };
        last = { ok: false, error: classifyStatus(res.status), status: res.status };
      } catch {
        last = { ok: false, error: 'network' };
      }
      if (!isTransient(last.error) || attempt === retryDelays.length) break;
      await sleep(retryDelays[attempt]);
    }
    return last;
  }

  // One queue per service, so a slow or failing service never delays the others and messages keep their order.
  const queues = new Map(); // name -> { chain: Promise, pending: number }
  function enqueue(name, cfg, msg) {
    const q = queues.get(name) ?? { chain: Promise.resolve(), pending: 0 };
    queues.set(name, q);
    if (q.pending >= MAX_QUEUE) return Promise.resolve({ ok: false, error: 'queue' });
    q.pending++;
    const run = q.chain.then(() => post(name, cfg, msg)).finally(() => { q.pending--; });
    q.chain = run.catch(() => {});
    return run;
  }

  const recent = new Map(); // message key -> time of the last delivery
  function isDuplicate(key) {
    const t0 = now();
    for (const [k, at] of recent) if (t0 - at > DEDUPE_MS) recent.delete(k);
    if (recent.has(key)) return true;
    recent.set(key, t0);
    return false;
  }

  // ev = { type, acc?, title, text? }. Resolves with the services it was queued to (the app never waits on it).
  async function emit(ev) {
    try {
      const cfg = load();
      if (!cfg.enabled || !isObj(ev) || !known(ev.type) || cfg.events[ev.type] === false) return [];
      const acc = Number(ev.acc);
      if (Number.isInteger(acc) && cfg.mutedAccounts.includes(acc)) return [];
      const msg = { title: clip(ev.title, 250), text: clip(ev.text, MAX_TEXT) };
      if (!msg.title && !msg.text) return [];
      if (!msg.title) msg.title = 'PokeIdle Multi';
      if (isDuplicate(`${ev.type}|${msg.title}|${msg.text}`)) return [];
      const to = PROVIDERS.filter((p) => cfg[p].on && isReady(p, cfg));
      await Promise.all(to.map((p) => enqueue(p, cfg, msg)));
      return to;
    } catch (err) {
      console.error('notifier: could not send the event:', err?.message ?? err);
      return [];
    }
  }

  // "Send test": ignores the master switch and the filters, but uses the saved data of that service.
  async function test(name) {
    if (!PROVIDERS.includes(name)) return { ok: false, error: 'invalid' };
    const cfg = load();
    if (!isReady(name, cfg)) return { ok: false, error: 'invalid' };
    return post(name, cfg, { title: t('notifier.test.title'), text: t('notifier.test.text'), tags: ['tada'] });
  }

  // Telegram: finds the chat id by reading the messages sent to the player's own bot, so nobody has to look it up by hand.
  async function detectTelegramChat() {
    const cfg = load();
    if (!cfg.telegram.token) return { ok: false, error: 'invalid' };
    try {
      const res = await fetchImpl(`https://api.telegram.org/bot${cfg.telegram.token}/getUpdates?limit=20&timeout=0`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) return { ok: false, error: classifyStatus(res.status) };
      const body = await res.json();
      const list = Array.isArray(body?.result) ? body.result : [];
      for (let i = list.length - 1; i >= 0; i--) {
        const chat = (list[i].message ?? list[i].channel_post ?? list[i].my_chat_member)?.chat;
        if (chat && CHAT_RE.test(String(chat.id))) {
          const name = clip(chat.first_name || chat.title || chat.username || '', 60);
          save({ ...cfg, telegram: { ...cfg.telegram, chatId: String(chat.id) } });
          return { ok: true, chatId: String(chat.id), name };
        }
      }
      return { ok: false, error: 'empty' };
    } catch {
      return { ok: false, error: 'network' };
    }
  }

  // ---- What the window sees: secrets never leave the main process (only "is it set"). ----
  const safeText = (fn) => { try { return String(fn() ?? ''); } catch { return ''; } };
  function model() {
    const c = load();
    return {
      enabled: c.enabled,
      ntfy: { ...c.ntfy },
      telegram: { on: c.telegram.on, chatId: c.telegram.chatId, tokenSet: !!c.telegram.token },
      discord: { on: c.discord.on, webhookSet: !!c.discord.webhook },
      events: { ...c.events },
      captureDigestMin: c.captureDigestMin,
      digestOptions: DIGEST_SUGGESTED,
      levelGoal: c.levelGoal,
      ballsLowAt: c.ballsLowAt,
      energyLimit: c.energyLimit,
      dailyHour: c.dailyHour,
      mutedAccounts: [...c.mutedAccounts],
      accounts: getAccounts().map((a) => ({ id: a.id, label: String(a.label ?? '') })),
      eventTypes: [...UI_EVENTS, ...optional.keys()],
      // texts of the optional events (the built-in ones are translated by the window itself)
      eventLabels: Object.fromEntries([...optional].map(([type, e]) => [type, { name: clip(safeText(e.name), 80), desc: clip(safeText(e.desc), 300) }])),
    };
  }

  // patch: the same shape as the config. A secret that comes empty keeps the saved one; reset(name) clears a service.
  function update(patch) {
    const c = load();
    const p = isObj(patch) ? patch : {};
    const merged = {
      ...c,
      enabled: typeof p.enabled === 'boolean' ? p.enabled : c.enabled,
      ntfy: { ...c.ntfy, ...(isObj(p.ntfy) ? p.ntfy : {}) },
      telegram: { ...c.telegram, ...(isObj(p.telegram) ? p.telegram : {}) },
      discord: { ...c.discord, ...(isObj(p.discord) ? p.discord : {}) },
      events: { ...c.events, ...(isObj(p.events) ? p.events : {}) },
      captureDigestMin: p.captureDigestMin ?? c.captureDigestMin,
      levelGoal: p.levelGoal ?? c.levelGoal,
      ballsLowAt: p.ballsLowAt ?? c.ballsLowAt,
      energyLimit: p.energyLimit ?? c.energyLimit,
      dailyHour: p.dailyHour ?? c.dailyHour,
      mutedAccounts: Array.isArray(p.mutedAccounts) ? p.mutedAccounts : c.mutedAccounts,
    };
    if (!str(p.telegram?.token)) merged.telegram.token = c.telegram.token;
    if (!str(p.discord?.webhook)) merged.discord.webhook = c.discord.webhook;
    const next = sanitizeConfig(merged);
    // Typed data that fails its format check is reported back (so the window can say what is wrong) and never replaces
    // what was saved: a typo must not erase a working token.
    const rejected = [];
    const keep = (key, typed, value, saved, set) => {
      if (!typed || value === typed) return;
      rejected.push(key);
      set(saved);
    };
    keep('ntfy.topic', str(p.ntfy?.topic), next.ntfy.topic, c.ntfy.topic, (v) => { next.ntfy.topic = v; });
    keep('telegram.token', str(p.telegram?.token), next.telegram.token, c.telegram.token, (v) => { next.telegram.token = v; });
    keep('telegram.chatId', str(p.telegram?.chatId), next.telegram.chatId, c.telegram.chatId, (v) => { next.telegram.chatId = v; });
    keep('discord.webhook', str(p.discord?.webhook), next.discord.webhook, c.discord.webhook, (v) => { next.discord.webhook = v; });
    // a service cannot be on while incomplete
    for (const name of PROVIDERS) if (next[name].on && !isReady(name, next)) next[name].on = false;
    save(next);
    return { model: model(), rejected };
  }

  function reset(name) {
    if (!PROVIDERS.includes(name)) return model();
    const c = load();
    save({ ...c, [name]: defaults()[name] });
    return model();
  }

  // ---- Window ----
  const fromWin = (e) => !!win && !win.isDestroyed() && e.sender === win.webContents;
  if (ipc) {
    for (const ch of ['notifier:get', 'notifier:set', 'notifier:test', 'notifier:detect', 'notifier:topic', 'notifier:reset']) ipc.removeHandler(ch);
    ipc.handle('notifier:get', (e) => (fromWin(e) ? model() : null));
    ipc.handle('notifier:set', (e, patch) => (fromWin(e) ? update(patch) : null));
    ipc.handle('notifier:test', (e, name) => (fromWin(e) ? test(String(name)) : null));
    ipc.handle('notifier:detect', (e) => (fromWin(e) ? detectTelegramChat() : null));
    ipc.handle('notifier:topic', (e) => (fromWin(e) ? update({ ntfy: { topic: generateTopic() } }) : null));
    ipc.handle('notifier:reset', (e, name) => (fromWin(e) ? reset(String(name)) : null));
  }

  function show() {
    const { BrowserWindow } = require('electron');
    if (win && !win.isDestroyed()) { win.focus(); return; }
    win = new BrowserWindow({
      width: 720,
      height: 800,
      minWidth: 560,
      minHeight: 480,
      title: t('notifier.window'),
      autoHideMenuBar: true,
      backgroundColor: '#161118',
      webPreferences: { preload: path.join(__dirname, 'preload', 'notifier-window.js') },
    });
    win.on('closed', () => { win = null; });
    loadPage(win.webContents, path.join(__dirname, 'ui', 'notifier.html'));
  }
  onChange(() => { if (win && !win.isDestroyed()) win.setTitle(t('notifier.window')); });

  return { emit, wants, registerEvent, digestMinutes, settings, test, detectTelegramChat, model, update, reset, show };
}

module.exports = {
  createNotifier, sanitizeConfig, isReady, generateTopic, classifyStatus,
  buildNtfyRequest, buildTelegramRequest, buildDiscordRequest,
  EVENT_TYPES, UI_EVENTS, PROVIDERS, DIGEST_SUGGESTED, DIGEST_MIN, DIGEST_MAX, TOPIC_RE, TOKEN_RE, CHAT_RE, WEBHOOK_RE,
};
