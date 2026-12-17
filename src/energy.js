// Power usage monitor: estimates how much electricity the whole PC draws while the app is open and keeps a daily,
// weekly and monthly history with the cost at the tariff the player registers.
//
// A PC cannot meter itself, so this is an ESTIMATE anchored on the one real sensor most gaming PCs have:
//   - GPU: measured, through one long-lived `nvidia-smi -lms` process (absent on AMD/Intel: a fixed value is used).
//   - CPU: estimated as idle W + (full-load W - idle W) x utilization (utilization comes from os.cpus() deltas).
//   - Rest of the machine (board, RAM, disks, fans): a fixed baseline, plus an optional "extra" (monitor, speakers).
//   - The DC total is divided by the PSU efficiency to get the power at the wall.
// A smart plug or wall meter is the only way to get the true number: its reading can be used to calibrate the fields.
// The app's own share is the dynamic CPU power of the app's processes (the idle baseline is not charged to the app).
//
// Sampling runs in the main process on a plain timer, so it keeps counting while the window is minimized. Gaps (sleep,
// hibernation, a frozen event loop) are not integrated. History is kept per local day in energy.json (userData); the
// price per kWh is registered PER MONTH: the whole month is charged at that month's price, and changing the price of one
// month never touches the others. A month with no price yet inherits (and keeps) the previous month's price.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { app, BrowserWindow, ipcMain, powerMonitor } = require('electron');
const { t, loadPage, onChange } = require('./i18n');

const POLL_MS = 5000;
const MAX_GAP_MS = POLL_MS * 3; // a longer gap between samples is a sleep/freeze: it is skipped, not integrated
const FLUSH_MS = 60 * 1000;
const GPU_STALE_MS = 20 * 1000;
const GPU_RETRY_MS = 5 * 60 * 1000;
const KEEP_DAYS = 400;
const FILE = 'energy.json';

const CURRENCIES = ['BRL', 'USD', 'EUR'];
const DEFAULTS = {
  prices: {}, // 'YYYY-MM' -> currency per kWh, taxes included (as printed on the bill); missing/0 = not registered
  currency: 'BRL',
  uf: '', // state, only a reference label
  utility: '', // utility company, only a reference label
  cpuIdleW: 15,
  cpuMaxW: 90,
  gpuFallbackW: 15, // used only when no GPU sensor is available
  baseW: 40,
  extraW: 0,
  psuEff: 87, // percent
};

const num = (x, min, max, def, decimals = 2) => {
  const n = Number(String(x ?? '').replace(',', '.'));
  if (!Number.isFinite(n)) return def;
  const k = 10 ** decimals;
  return Math.round(Math.min(max, Math.max(min, n)) * k) / k;
};

// Values from the window or the file: anything that makes no sense falls back to its default or to its limit.
function sanitizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const cpuIdleW = num(s.cpuIdleW, 0, 500, DEFAULTS.cpuIdleW, 1);
  const cpuMaxW = Math.max(cpuIdleW, num(s.cpuMaxW, 0, 1000, DEFAULTS.cpuMaxW, 1));
  const prices = {};
  if (s.prices && typeof s.prices === 'object') {
    for (const [k, v] of Object.entries(s.prices)) if (/^\d{4}-(0[1-9]|1[0-2])$/.test(k)) prices[k] = num(v, 0, 100, 0, 5);
  }
  return {
    prices,
    currency: CURRENCIES.includes(s.currency) ? s.currency : DEFAULTS.currency,
    uf: typeof s.uf === 'string' && /^[A-Z]{2}$/.test(s.uf) ? s.uf : '',
    utility: typeof s.utility === 'string' ? s.utility.trim().slice(0, 60) : '',
    cpuIdleW,
    cpuMaxW,
    gpuFallbackW: num(s.gpuFallbackW, 0, 1000, DEFAULTS.gpuFallbackW, 1),
    baseW: num(s.baseW, 0, 1000, DEFAULTS.baseW, 1),
    extraW: num(s.extraW, 0, 2000, DEFAULTS.extraW, 1),
    psuEff: num(s.psuEff, 50, 100, DEFAULTS.psuEff, 1),
  };
}

// ---- Pure helpers (exported for the tests) ----

// One line of `nvidia-smi --query-gpu=index,power.draw --format=csv,noheader,nounits`: "0, 35.90" -> { index, watts }.
// "[N/A]" and anything else that is not a number gives null.
function parseGpuLine(line) {
  const m = /^\s*(\d+)\s*,\s*([0-9]+(?:[.,][0-9]+)?)\s*$/.exec(String(line));
  return m ? { index: Number(m[1]), watts: Number(m[2].replace(',', '.')) } : null;
}

// Fraction (0..1) of CPU capacity used between two os.cpus() snapshots, all logical cores together.
function cpuUtilization(prev, next) {
  if (!prev || !next || prev.length !== next.length) return 0;
  let busy = 0;
  let total = 0;
  for (let i = 0; i < next.length; i++) {
    const a = prev[i].times;
    const b = next[i].times;
    const idle = b.idle - a.idle;
    const all = b.user - a.user + (b.nice - a.nice) + (b.sys - a.sys) + (b.irq - a.irq) + idle;
    if (all > 0) { busy += all - idle; total += all; }
  }
  return total > 0 ? Math.min(1, Math.max(0, busy / total)) : 0;
}

// Watts at the wall. `gpuW` null = no sensor (the fallback value is used and `gpuMeasured` is false).
function estimateWatts({ util, gpuW, appUtil = 0 }, s) {
  const cpu = s.cpuIdleW + (s.cpuMaxW - s.cpuIdleW) * util;
  const gpuMeasured = Number.isFinite(gpuW);
  const gpu = gpuMeasured ? gpuW : s.gpuFallbackW;
  const eff = s.psuEff / 100;
  const wall = (cpu + gpu + s.baseW) / eff + s.extraW;
  const app = ((s.cpuMaxW - s.cpuIdleW) * Math.min(1, Math.max(0, appUtil))) / eff;
  return { cpu, gpu, gpuMeasured, base: s.baseW, extra: s.extraW, wall, app, util, appUtil };
}

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const monthKey = (key) => key.slice(0, 7);
// Monday of the week of a local day key ("2026-12-16" -> "2026-12-14")
function weekKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return dayKey(date.getTime());
}
const daysInMonth = (ms) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); };

// Adds one sample to the per-day table (energy only: the cost is derived from the month's price when summarizing).
function addSample(days, nowMs, dtSec, wallW, appW) {
  const k = dayKey(nowMs);
  const day = days[k] || (days[k] = { wh: 0, appWh: 0, sec: 0 });
  day.wh += (wallW * dtSec) / 3600;
  day.appWh += (appW * dtSec) / 3600;
  day.sec += dtSec;
  return day;
}

function prune(days, nowMs) {
  const limit = dayKey(nowMs - KEEP_DAYS * 86400000);
  for (const k of Object.keys(days)) if (k < limit) delete days[k];
}

const sum = (list) => list.reduce((a, d) => ({ wh: a.wh + d.wh, appWh: a.appWh + d.appWh, sec: a.sec + d.sec, cost: a.cost + d.cost, priced: a.priced + (d.price > 0 ? 1 : 0) }), { wh: 0, appWh: 0, sec: 0, cost: 0, priced: 0 });
const view = (a, extra = {}) => ({ kwh: a.wh / 1000, appKwh: a.appWh / 1000, hours: a.sec / 3600, cost: a.cost, priced: a.priced > 0, ...extra });

// Today / week / month totals, the last 30 days, 12 weeks and 12 months, and a month projection.
// Every day is charged at the price of ITS month (`prices`), so weeks that span two months are split correctly.
function summarize(days, nowMs, prices = {}) {
  const today = dayKey(nowMs);
  const keys = Object.keys(days).sort();
  const priced = {};
  for (const k of keys) {
    const price = prices[monthKey(k)] || 0;
    priced[k] = { ...days[k], price, cost: (days[k].wh / 1000) * price };
  }
  days = priced;
  const groupBy = (fn) => {
    const g = new Map();
    for (const k of keys) { const id = fn(k); (g.get(id) || g.set(id, []).get(id)).push(days[k]); }
    return g;
  };
  const weeks = groupBy(weekKey);
  const months = groupBy(monthKey);
  const tail = (map, n) => [...map.entries()].slice(-n).map(([key, list]) => view(sum(list), { key, price: map === months ? prices[key] || 0 : undefined }));
  const month = months.get(monthKey(today)) || [];
  // projection: average of the last 7 recorded days x days in this month (needs at least one recorded day)
  const recent = keys.slice(-7).map((k) => days[k]);
  const avgDayKwh = recent.length ? sum(recent).wh / 1000 / recent.length : 0;
  const monthPrice = prices[monthKey(today)] || 0;
  return {
    today: view(sum(days[today] ? [days[today]] : [])),
    week: view(sum(weeks.get(weekKey(today)) || [])),
    month: view(sum(month)),
    daily: keys.slice(-30).map((key) => view(sum([days[key]]), { key })),
    weekly: tail(weeks, 12),
    monthly: tail(months, 12),
    projection: recent.length ? { kwh: avgDayKwh * daysInMonth(nowMs), cost: avgDayKwh * daysInMonth(nowMs) * monthPrice, priced: monthPrice > 0 } : null,
  };
}

// ---- GPU sensor: one long-lived nvidia-smi process (no spawn per sample) ----
function createGpuReader({ command = 'nvidia-smi', now = Date.now } = {}) {
  let proc = null;
  let buf = '';
  let missing = false; // the executable does not exist: never retried
  let lastTry = 0;
  const readings = new Map(); // gpu index -> { watts, at }

  function start() {
    if (proc || missing) return;
    lastTry = now();
    try {
      proc = spawn(command, ['--query-gpu=index,power.draw', '--format=csv,noheader,nounits', '-lms', String(POLL_MS)], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      missing = true;
      return;
    }
    proc.on('error', (err) => { if (err.code === 'ENOENT') missing = true; proc = null; });
    proc.on('exit', () => { proc = null; buf = ''; });
    proc.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      for (const line of lines) {
        const r = parseGpuLine(line);
        if (r) readings.set(r.index, { watts: r.watts, at: now() });
      }
    });
  }

  return {
    // Total GPU watts from the fresh readings, or null when there is no sensor/data (the caller falls back).
    read() {
      if (!proc && !missing && now() - lastTry >= GPU_RETRY_MS) start();
      const fresh = [...readings.values()].filter((r) => now() - r.at <= GPU_STALE_MS);
      return fresh.length ? fresh.reduce((a, r) => a + r.watts, 0) : null;
    },
    start,
    stop() { try { proc?.kill(); } catch { /* already gone */ } proc = null; },
  };
}

// ---- Controller ----
// deps (all optional, for the tests): now, readCpus, readMetrics, gpu, pollMs
function createEnergy({ dataDir, now = Date.now, readCpus = os.cpus, readMetrics = () => app.getAppMetrics(), gpu = createGpuReader(), pollMs = POLL_MS } = {}) {
  const file = path.join(dataDir, FILE);
  let settings = sanitizeSettings({});
  let days = {};
  let live = null;
  let prevCpus = null;
  let lastAt = 0;
  let dirty = false;
  let timer = null;
  let flushTimer = null;
  let win = null;

  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    settings = sanitizeSettings(saved.settings);
    for (const [k, d] of Object.entries(saved.days || {})) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && d && Number.isFinite(d.wh) && Number.isFinite(d.sec)) {
        days[k] = { wh: d.wh, appWh: Number(d.appWh) || 0, sec: d.sec };
      }
    }
    // first version kept a single price: it becomes the price of every month already recorded (and of this one)
    const legacy = Number(String(saved.settings?.price ?? 0).replace(',', '.'));
    if (!saved.settings?.prices && legacy > 0) {
      const months = new Set([...Object.keys(days).map(monthKey), monthKey(dayKey(now()))]);
      settings = sanitizeSettings({ ...settings, prices: Object.fromEntries([...months].map((m) => [m, legacy])) });
    }
  } catch { /* first run or unreadable file: starts empty */ }

  // tmp + rename: a crash in the middle of the write never leaves a corrupted history
  function flush() {
    if (!dirty) return;
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, settings, days }));
      fs.renameSync(tmp, file);
      dirty = false;
    } catch (err) {
      console.error('energy: could not save the history:', err);
    }
  }

  // A month that has no price yet inherits the previous registered month's price and keeps it (later edits to the
  // earlier month do not leak forward).
  function ensureMonthPrice(ms) {
    const m = monthKey(dayKey(ms));
    if (settings.prices[m] !== undefined) return;
    const prev = Object.keys(settings.prices).filter((k) => k < m).sort().pop();
    if (prev === undefined) return;
    settings.prices[m] = settings.prices[prev];
    dirty = true;
  }

  function appUtilization(cores) {
    try {
      const pct = readMetrics().reduce((a, m) => a + (m?.cpu?.percentCPUUsage || 0), 0); // 100 = one full core
      return Math.min(1, pct / 100 / Math.max(1, cores));
    } catch {
      return 0;
    }
  }

  // One sample: updates the live reading and adds the elapsed time to today's total.
  function tick() {
    const at = now();
    const cpus = readCpus();
    const gap = at - lastAt;
    const util = cpuUtilization(prevCpus, cpus);
    prevCpus = cpus;
    const est = estimateWatts({ util, gpuW: gpu.read(), appUtil: appUtilization(cpus.length) }, settings);
    live = { ...est, at };
    if (lastAt && gap > 0 && gap <= MAX_GAP_MS) {
      ensureMonthPrice(at);
      addSample(days, at, gap / 1000, est.wall, est.app);
      prune(days, at);
      dirty = true;
    }
    lastAt = at;
    return live;
  }

  // After a sleep or a long pause the first interval is dropped and the CPU snapshot is taken again
  function resetClock() { lastAt = 0; prevCpus = null; }

  function model() {
    ensureMonthPrice(now());
    return {
      settings,
      live,
      currentMonth: monthKey(dayKey(now())),
      totals: summarize(days, now(), settings.prices),
      pollMs,
      trackedDays: Object.keys(days).length,
    };
  }

  // `price` (with `priceMonth`, default: this month) sets the price of THAT month only; the other fields are global.
  function setSettings(raw) {
    const { price, priceMonth, ...rest } = raw && typeof raw === 'object' ? raw : {};
    const next = { ...settings, ...rest, prices: { ...settings.prices } };
    if (price !== undefined) {
      const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(priceMonth) ? priceMonth : monthKey(dayKey(now()));
      next.prices[month] = price;
    }
    settings = sanitizeSettings(next);
    dirty = true;
    flush();
    return settings;
  }

  function start() {
    if (timer) return;
    gpu.start();
    prevCpus = readCpus();
    lastAt = now();
    timer = setInterval(tick, pollMs);
    flushTimer = setInterval(flush, FLUSH_MS);
    timer.unref?.();
    flushTimer.unref?.();
    try {
      powerMonitor.on('suspend', resetClock);
      powerMonitor.on('resume', resetClock);
    } catch { /* powerMonitor is only usable after ready */ }
  }

  function stop() {
    clearInterval(timer);
    clearInterval(flushTimer);
    timer = flushTimer = null;
    gpu.stop();
    flush();
    try {
      powerMonitor.removeListener('suspend', resetClock);
      powerMonitor.removeListener('resume', resetClock);
    } catch { /* ignore */ }
  }

  const fromWin = (e) => !!win && !win.isDestroyed() && e.sender === win.webContents;
  ipcMain.removeHandler('energy:get'); // a second controller (tests) takes over the channel
  ipcMain.removeHandler('energy:set');
  ipcMain.handle('energy:get', (e) => (fromWin(e) ? model() : null));
  ipcMain.handle('energy:set', (e, raw) => {
    if (!fromWin(e)) return null;
    setSettings(raw);
    return model();
  });

  function show() {
    if (win && !win.isDestroyed()) { win.focus(); return; }
    win = new BrowserWindow({
      width: 780,
      height: 760,
      minWidth: 640,
      minHeight: 520,
      title: t('energy.window'),
      autoHideMenuBar: true,
      backgroundColor: '#161118',
      webPreferences: { preload: path.join(__dirname, 'preload', 'energy-window.js') },
    });
    win.on('closed', () => { win = null; });
    loadPage(win.webContents, path.join(__dirname, 'ui', 'energy.html'));
  }
  onChange(() => { if (win && !win.isDestroyed()) win.setTitle(t('energy.window')); });

  return { start, stop, tick, flush, show, model, setSettings, resetClock };
}

module.exports = {
  createEnergy, createGpuReader, sanitizeSettings, parseGpuLine, cpuUtilization, estimateWatts, addSample, summarize, prune,
  dayKey, weekKey, DEFAULTS, POLL_MS, MAX_GAP_MS,
};
