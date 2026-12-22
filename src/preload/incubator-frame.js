// Auto-incubator preload. Runs in every frame before the game scripts and installs `incubatorPage` (below) in the main
// world of the page. It follows the game's own socket (`welcome` and `estado` frames) and, whenever an incubator is
// free and the account holds a Mystery Egg, sends the same request as the game's "hatch here" button
// (`chocadeira.colocar`). The highest potency goes first. It never buys anything: no eggs, slots or bulbs.
//
// The preload is sandboxed (only `require('electron')`), and the function is converted to text and run in the page, so
// it cannot use anything declared outside of itself.
const { webFrame } = require('electron');

function incubatorPage(opts) {
  'use strict';
  if (window.top !== window || window.__pkIncubator) return;
  const o = opts || {};
  const GAP_MS = o.gapMs ?? 2000; // one egg at a time
  const TIMEOUT_MS = o.timeoutMs ?? 15000; // the slot never showed the egg: counts as a failure
  const REFUSAL_MS = o.refusalMs ?? 30000;
  const PAUSE_MS = o.pauseMs ?? 600000; // 3 failures in a row
  const MAX_FAILS = 3;
  // Same ids and limits as the game's shared/chocadeira.mjs, highest priority first
  const EGGS = [{ id: 'p4', itemId: 70093 }, { id: 'p3', itemId: 70092 }, { id: 'p2', itemId: 70091 }];
  const MAX_SLOTS = 6;
  const KEYS = ['items', 'chocadeira'];
  // The pause survives an F5 of the account
  const SS_PAUSE = 'pkIncubator.pauseUntil';

  let socket = null;
  let acc = null; // items and chocadeira, rebuilt from the deltas
  let cfg = null;
  let pending = null; // the egg on its way to a slot
  let nextAt = 0;
  let failures = 0;
  let pauseUntil = 0;
  try { pauseUntil = Number(sessionStorage.getItem(SS_PAUSE)) || 0; } catch { /* no storage */ }
  const events = []; // drained by summary(); the main process writes the texts

  const event = (k, extra) => {
    events.push({ k, ...extra });
    if (events.length > 30) events.shift();
  };

  // The game socket is the one opened to the site itself. The Proxy keeps the class and instanceof as they were.
  const Native = window.WebSocket;
  if (typeof Native === 'function') {
    window.WebSocket = new Proxy(Native, {
      construct(target, args, newTarget) {
        const ws = Reflect.construct(target, args, newTarget);
        try {
          if (new URL(String(args[0]), location.href).host === location.host) attach(ws);
        } catch { /* invalid URL: not the game socket */ }
        return ws;
      },
    });
  }

  function attach(ws) {
    socket = ws;
    acc = null;
    pending = null;
    ws.addEventListener('message', (e) => {
      if (ws === socket) receive(e.data);
    });
  }

  function receive(data) {
    if (typeof data !== 'string') return;
    const head = /^\{"t":"([^"]*)"/.exec(data);
    if (head && !['welcome', 'estado', 'erro'].includes(head[1])) return; // battle frames arrive all the time
    let m;
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    if (m.t === 'welcome') merge(m.estado, true);
    else if (m.t === 'estado') merge(m.estado, false);
    else if (m.t === 'erro' && pending && String(m.chave ?? '').startsWith('chocadeira.')) {
      failed('refused', { reason: m.chave });
      nextAt = Date.now() + REFUSAL_MS;
    }
  }

  // A missing key means "unchanged"; `cheio` (welcome or reconnection) starts over.
  function merge(estado, full) {
    if (!estado || typeof estado !== 'object') return;
    if (full || estado.cheio || !acc) acc = {};
    for (const k of KEYS) if (k in estado) acc[k] = estado[k];
  }

  // Every account starts with 1 incubator; the others are unlocked with diamonds (up to 6)
  function slots() {
    const c = acc?.chocadeira;
    const total = Math.max(1, Math.min(MAX_SLOTS, Math.floor(Number(c?.total)) || 1));
    // an egg stays in its slot until the server hatches it, even past its end time
    const used = new Set((Array.isArray(c?.ovos) ? c.ovos : []).map((x) => Number(x?.slot)));
    return { total, used };
  }

  function freeSlot() {
    const { total, used } = slots();
    for (let s = 0; s < total; s++) if (!used.has(s)) return s;
    return null;
  }

  function failed(k, extra) {
    event(k, { ovo: pending.ovo, slot: pending.slot, ...extra });
    pending = null;
    failures++;
    if (failures >= MAX_FAILS) {
      failures = 0;
      pauseUntil = Date.now() + PAUSE_MS;
      try { sessionStorage.setItem(SS_PAUSE, String(pauseUntil)); } catch { /* valid until the F5 */ }
      event('paused', { min: Math.round(PAUSE_MS / 60000) });
    }
  }

  function tick() {
    if (!cfg?.on || !acc || socket?.readyState !== 1) return;
    const now = Date.now();
    if (pending) {
      if (slots().used.has(pending.slot)) {
        event('placed', { ovo: pending.ovo, slot: pending.slot });
        pending = null;
        failures = 0;
      } else if (now - pending.at < TIMEOUT_MS) return;
      else failed('noResponse');
    }
    if (now < nextAt || now < pauseUntil) return;
    const slot = freeSlot();
    if (slot === null) return;
    const egg = EGGS.find((x) => Number(acc.items?.[x.itemId]) > 0);
    if (!egg) return;
    pending = { slot, ovo: egg.id, at: now };
    nextAt = now + GAP_MS;
    try {
      socket.send(JSON.stringify({ t: 'chocadeira.colocar', slot, ovo: egg.id }));
    } catch {
      failed('sendFail');
    }
  }

  function configure(c) {
    cfg = { on: !!c?.on };
    if (!cfg.on) pending = null;
    return true;
  }

  function summary() {
    const { total, used } = slots();
    return {
      configured: !!cfg,
      connected: socket?.readyState === 1 && !!acc,
      paused: pauseUntil > Date.now(),
      total: acc ? total : null,
      busy: acc ? used.size : null,
      events: events.splice(0),
    };
  }

  Object.defineProperty(window, '__pkIncubator', { value: Object.freeze({ configure, summary }) });
  setInterval(tick, 1000);
}

// Only on the game site: the account session also opens Twitch and Kick pages (lives)
if (webFrame && /(^|\.)pokeidle\.io$|^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
  webFrame.executeJavaScript(`(${incubatorPage})()`).catch(() => {});
}
// For the tests only (in the main process there is no `webFrame`, so the function is exported and injected by the test)
if (typeof module === 'object' && module && module.exports) module.exports = incubatorPage;
