// Account and routine watchers for the phone notifier. Like notifier-events.js it only READS: the game socket frames the
// capture watch already delivers, the text the page itself shows, the power monitor and the logs of the app's own helpers.
//
//   offline   the game connection of an account dropped and did not come back within a grace period (and when it is back)
//   supplies  the account ran out of balls (or dropped to the player's threshold), or the auto-restock / market repricer
//             reported a problem (refused, paused, below the minimum...). One event, because the answer is the same: go look.
//   level     the account reached the trainer level the player set as a goal
//   energy    the month's electricity cost reached the limit the player set
//   daily     one summary per day, at the hour the player chose
//
// Per-day numbers and what was already announced live in `state` (a { get, set } store, saved in config.json), so a restart
// never repeats a message nor loses the day.
const { t } = require('./i18n');

const GRACE_MS = 90 * 1000; // a dropped connection that comes back inside this time is not worth a message
const LEVEL_EVERY_MS = 30 * 1000; // the page text is read at most this often per account
const PROBLEM_EVERY_MS = 10 * 60 * 1000; // at most one routine problem per account and source in this time
const REPORT_WINDOW_H = 2; // the daily report is still sent up to this many hours late (the PC was busy or just started)

// The top bar of the game page reads "<nick> Nv 1137 24.118.574 / 64.468.100 xp ..." (seen in the page's own text).
const LEVEL_SCRIPT = `(() => {
  const s = (document.body && document.body.innerText || '').slice(0, 1200);
  const m = /Nv\\s*([\\d.,]+)\\s+[\\d.,]+\\s*\\/\\s*[\\d.,]+\\s*xp/i.exec(s);
  return m ? m[1] : null;
})()`;

// "1.137" or "1137" or "1,137" -> 1137; anything that is not a sane level -> null
function parseLevel(text) {
  const n = Number(String(text ?? '').replace(/[.,\s]/g, ''));
  return Number.isInteger(n) && n >= 1 && n <= 10000000 ? n : null;
}

const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// The day before `ms`, as a day key (built from the calendar, so a daylight-saving change cannot skip or repeat a day)
const dayBefore = (ms) => { const d = new Date(ms); return dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1).getTime()); };
// A report sent before this hour describes the day that just ended (a 00:00 report of a day that has only just begun is empty);
// from this hour on it describes the current day.
const PREVIOUS_DAY_BEFORE_H = 12;
const isObj = (x) => !!x && typeof x === 'object';

// Total of the balls an account holds, from the `balls` map of the state ({ "4": 12, "5": 3 }).
function ballsTotal(balls) {
  if (!isObj(balls)) return null;
  return Object.values(balls).reduce((s, v) => s + (Number(v) > 0 ? Number(v) : 0), 0);
}

// deps:
//   emit(ev), wants(type), settings() -> { levelGoal, ballsLowAt, energyLimit, dailyHour }
//   label(id), isLive(id): is the account turned on (a powered-off account is not "offline")
//   energy() -> { month, monthCost, priced, todayKwh, todayCost, currency } | null
//   state: { get(), set(obj) }; now(); timers: false in tests; graceMs
function createWatch({ emit, wants = () => true, settings = () => ({}), label = (id) => `#${id}`, isLive = () => true, energy = () => null, state = null, now = () => Date.now(), timers = true, graceMs = GRACE_MS }) {
  let st = { levelDone: {}, day: null, dailySent: '', energyMonth: '' };
  try { const raw = state?.get(); if (isObj(raw)) st = { ...st, ...raw }; } catch { /* first run */ }
  let dirty = false;
  const touch = () => { dirty = true; };
  function save() {
    if (!dirty || !state) return;
    dirty = false;
    try { state.set(st); } catch (err) { console.error('notifier: could not save its state:', err); }
  }

  // ---- the day's numbers (daily report) ----
  function today() {
    const key = dayOf(now());
    if (!st.day || st.day.date !== key) {
      const prev = st.day;
      st.prev = prev ?? null; // kept so a report sent after midnight can still describe the day that ended
      st.day = { date: key, accounts: {} };
      // the new day starts from where the last one ended, so what changed overnight is not lost
      for (const [id, a] of Object.entries(prev?.accounts ?? {})) {
        st.day.accounts[id] = { captured: 0, shinyCaught: 0, levelStart: a.levelNow, levelNow: a.levelNow, coinsStart: a.coinsNow, coinsNow: a.coinsNow, gemsStart: a.gemsNow, gemsNow: a.gemsNow };
      }
      touch();
    }
    return st.day;
  }
  const acct = (id) => today().accounts[id] ?? (today().accounts[id] = { captured: 0, shinyCaught: 0, levelStart: null, levelNow: null, coinsStart: null, coinsNow: null, gemsStart: null, gemsNow: null });
  function record(id, r) {
    const a = acct(id);
    a.captured += r.captured || 0;
    a.shinyCaught += r.shinyCaught || 0;
    touch();
  }

  // The wallet comes in the game's state as `gold` (Coins, the field the restock and the repricer already read) and `orb`
  // (Gems, the name the market uses for that currency). The day's difference is the balance now minus the first balance
  // seen today; a field the game never sends simply leaves that line out of the report.
  function wallet(id, e) {
    const a = acct(id);
    for (const [key, start, now_] of [['gold', 'coinsStart', 'coinsNow'], ['orb', 'gemsStart', 'gemsNow']]) {
      if (!(key in e)) continue;
      const v = Number(e[key]);
      if (!Number.isFinite(v)) continue;
      if (a[start] === null) a[start] = v;
      if (a[now_] !== v) { a[now_] = v; touch(); }
    }
  }

  // ---- offline ----
  const links = new Map(); // id -> { open, timer, alerted }
  const link = (id) => links.get(id) ?? links.set(id, { open: false, timer: null, alerted: false }).get(id);
  function onSocketOpen(id) {
    const l = link(id);
    l.open = true;
    clearTimeout(l.timer);
    if (l.alerted) {
      l.alerted = false;
      emit({ type: 'offline', acc: id, title: t('notifier.msg.online.title', { account: label(id) }), text: t('notifier.msg.online.text') });
    }
  }
  function onSocketClose(id) {
    const l = link(id);
    l.open = false;
    clearTimeout(l.timer);
    if (!wants('offline')) return;
    l.timer = setTimeout(() => {
      if (l.open || l.alerted || !isLive(id) || !wants('offline')) return;
      l.alerted = true;
      emit({ type: 'offline', acc: id, title: t('notifier.msg.offline.title', { account: label(id) }), text: t('notifier.msg.offline.text') });
    }, graceMs);
    l.timer.unref?.();
  }

  // ---- balls (from the state the game sends; same rebuild rule as the capture watch) ----
  const balls = new Map(); // id -> { map, low }
  function onState(id, m, { forBalls = true, forWallet = false } = {}) {
    const e = m.estado;
    if (!isObj(e)) return;
    if (forWallet) wallet(id, e);
    if (!forBalls) return;
    const b = balls.get(id) ?? balls.set(id, { map: null, low: false }).get(id);
    if (m.t === 'welcome' || e.cheio) b.map = null;
    if (!('balls' in e)) return;
    b.map = e.balls;
    const total = ballsTotal(b.map);
    if (total === null) return;
    const at = Math.max(0, Number(settings().ballsLowAt) || 0);
    if (total > at) { b.low = false; return; }
    if (b.low) return;
    b.low = true;
    emit({
      type: 'supplies',
      acc: id,
      title: t(at === 0 || total === 0 ? 'notifier.msg.balls.out.title' : 'notifier.msg.balls.low.title', { account: label(id), n: total }),
      text: t('notifier.msg.balls.text'),
    });
  }

  // ---- problems reported by the auto-restock and the repricer ----
  const problemAt = new Map();
  function problem({ source, acc, text }) {
    if (!wants('supplies')) return;
    const key = `${source}:${acc}`;
    if (now() - (problemAt.get(key) ?? -Infinity) < PROBLEM_EVERY_MS) return;
    problemAt.set(key, now());
    emit({ type: 'supplies', acc, title: t(source === 'repricer' ? 'notifier.msg.repricer.title' : 'notifier.msg.restock.title', { account: label(acc) }), text: String(text ?? '').slice(0, 300) });
  }

  // ---- trainer level (read from the page text, a few times a minute) ----
  const levelAt = new Map();
  async function readLevel(id, wc) {
    if (now() - (levelAt.get(id) ?? -Infinity) < LEVEL_EVERY_MS) return;
    levelAt.set(id, now());
    let level = null;
    try { level = parseLevel(await wc.executeJavaScript(LEVEL_SCRIPT, false)); } catch { return; }
    if (level === null) return;
    const a = acct(id);
    if (a.levelStart === null) a.levelStart = level;
    if (a.levelNow !== level) { a.levelNow = level; touch(); }
    const goal = Number(settings().levelGoal) || 0;
    if (goal > 0 && level >= goal && wants('level') && !st.levelDone[`${id}:${goal}`]) {
      st.levelDone[`${id}:${goal}`] = true;
      touch();
      emit({ type: 'level', acc: id, title: t('notifier.msg.level.title', { account: label(id), level }), text: t('notifier.msg.level.text', { goal }) });
    }
  }
  function onTick(slot, wc) {
    if (!wants('level') && !wants('daily')) return;
    readLevel(slot.id, wc);
  }

  // ---- frames ----
  function onFrame(id, _wc, data) {
    if (typeof data !== 'string' || data.charCodeAt(0) !== 123 || !/^\{"t":"(welcome|estado)"/.test(data)) return;
    const forBalls = data.includes('"balls"') && wants('supplies');
    const forWallet = (data.includes('"gold"') || data.includes('"orb"')) && wants('daily');
    if (!forBalls && !forWallet) return;
    try { onState(id, JSON.parse(data), { forBalls, forWallet }); } catch { /* not the shape expected */ }
  }

  // ---- energy limit and the daily report (checked every minute) ----
  function checkEnergy() {
    const limit = Number(settings().energyLimit) || 0;
    if (!(limit > 0) || !wants('energy')) return;
    const e = energy();
    if (!e || !e.priced || st.energyMonth === e.month || !(e.monthCost >= limit)) return;
    st.energyMonth = e.month;
    touch();
    emit({ type: 'energy', title: t('notifier.msg.energy.title'), text: t('notifier.msg.energy.text', { cost: money(e.monthCost, e.currency), limit: money(limit, e.currency) }) });
  }

  function money(v, currency) {
    try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'BRL' }).format(v); } catch { return v.toFixed(2); }
  }

  const signed = (n) => `${n > 0 ? '+' : n < 0 ? '-' : ''}${Math.abs(Math.round(n)).toLocaleString(t('notifier.locale'))}`;

  // The electricity of the day is only known live, so it is copied into the day (and a finished day keeps its last value)
  function snapEnergy() {
    const e = energy();
    if (!e || !Number.isFinite(e.todayKwh)) return;
    const day = today();
    day.energy = { kwh: e.todayKwh, cost: e.priced ? e.todayCost : null, currency: e.currency };
    touch();
  }

  function composeReport(day = today()) {
    const lines = Object.keys(day.accounts).map(Number).sort((a, b) => a - b).map((id) => {
      const a = day.accounts[id];
      const lv = a.levelStart !== null && a.levelNow !== null ? ` · ${t('notifier.msg.daily.level', { from: a.levelStart, to: a.levelNow, gain: a.levelNow - a.levelStart })}` : '';
      const sh = a.shinyCaught ? ` · ✨ ${a.shinyCaught}` : '';
      const coins = a.coinsStart !== null && a.coinsNow !== null ? ` · ${t('notifier.msg.daily.coins', { diff: signed(a.coinsNow - a.coinsStart) })}` : '';
      const gems = a.gemsStart !== null && a.gemsNow !== null ? ` · ${t('notifier.msg.daily.gems', { diff: signed(a.gemsNow - a.gemsStart) })}` : '';
      return `${label(id)}: ${t('notifier.msg.daily.captured', { n: a.captured })}${sh}${lv}${coins}${gems}`;
    });
    const e = day.energy;
    if (e && Number.isFinite(e.kwh)) lines.push(t('notifier.msg.daily.energy', { kwh: e.kwh.toFixed(1), cost: e.cost !== null && e.cost !== undefined ? ` · ${money(e.cost, e.currency)}` : '' }));
    return lines.length ? lines.join('\n') : t('notifier.msg.daily.empty');
  }

  function checkDaily() {
    if (!wants('daily')) return;
    const d = new Date(now());
    const key = dayOf(now());
    const hour = Math.max(0, Math.min(23, Number(settings().dailyHour) || 0));
    const late = d.getHours() - hour;
    if (st.dailySent === key || late < 0 || late > REPORT_WINDOW_H) return;
    st.dailySent = key;
    touch();
    snapEnergy();
    const previous = hour < PREVIOUS_DAY_BEFORE_H;
    const day = previous ? (st.prev && st.prev.date === dayBefore(now()) ? st.prev : { date: dayBefore(now()), accounts: {} }) : today();
    const [y, m, dd] = day.date.split('-').map(Number);
    const when = new Date(y, m - 1, dd).toLocaleDateString(t('notifier.locale'), { day: '2-digit', month: '2-digit' });
    emit({ type: 'daily', title: `${t('notifier.msg.daily.title')} · ${when}`, text: composeReport(day) });
  }

  function tick() {
    try { today(); snapEnergy(); checkEnergy(); checkDaily(); } catch (err) { console.error('notifier: watch tick failed:', err?.message ?? err); }
    save();
  }
  if (timers) setInterval(tick, 60 * 1000).unref?.();

  return { onSocketOpen, onSocketClose, onFrame, onTick, record, problem, tick, save, composeReport, _state: () => st };
}

module.exports = { createWatch, parseLevel, ballsTotal, LEVEL_SCRIPT, dayOf };
