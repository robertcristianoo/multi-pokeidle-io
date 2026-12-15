// Preload of the listing repricer (Community Market bot). It runs in every frame, before the game scripts, and installs
// `repricerPage` (below) in the page's main world. The function follows the game's own socket, reads the player's
// listings (`market.meus`) and keeps the chosen ones at the top of the showcase by changing their price every time the
// game allows it (the price lock is 30 min), lowering it a little at a time down to a target price. It also pays one more
// day of stay when a Pokémon listing is about to expire. Config and summary travel through main (src/repricer.js).
//
// Messages used, the same ones the game's own "Edit listing" sheet sends:
//   { t: 'market.meus' }                        -> { t: 'market', aba: 'meus', linhas: [...] }
//   { t: 'market.editar', id, preco, moeda }    (price change; sends the listing back to the top, with the usual hold)
//   { t: 'market.estender', id, dias }          (more days at the fair; paid in gold, works even while the price is locked)
//
// The preload runs sandboxed, so the whole logic lives inside the function: it is turned into text and run in the page.
const { webFrame, ipcRenderer } = require('electron');

function repricerPage(opts) {
  'use strict';
  if (window.top !== window || window.__pkRepricer) return;
  const o = opts || {};
  const DAY_MS = 86400000;
  const GAP_MS = o.gapMs ?? 2500; // at least this long between two messages sent by the bot
  const REFRESH_MS = o.refreshMs ?? 60000; // how often the listing list is read again
  const VERIFY_MS = o.verifyMs ?? 2500; // wait before reading the listings again after an action
  const STALE_MS = o.staleMs ?? 10000; // no answer to a read for this long: ask again
  const BLOCK_MS = o.blockMs ?? 600000; // a refused or ineffective action pauses that listing for 10 min
  const TFA_BLOCK_MS = o.tfaBlockMs ?? 3600000;
  const EXTEND_BELOW_MS = o.extendBelowMs ?? 3600000; // extend when less than 1 hour is left
  const EDIT_MARGIN_MS = o.editMarginMs ?? 5000; // local safety margin over the game's price lock
  const ERROR_WINDOW_MS = 6000; // an `erro` this soon after an action refers to it
  const WANTED = new Set(['welcome', 'estado', 'erro', 'market']);
  const SS = 'pkRepricer.state'; // per-listing timers survive an F5

  let T = o.i18n && typeof o.i18n === 'object' ? o.i18n : {};
  const tr = (k, p) => String(T[k] ?? k).replace(/\{(\w+)\}/g, (m, n) => (p && n in p ? String(p[n]) : m));
  const fmt = (n) => Math.round(Number(n) || 0).toLocaleString(T['repricer.frame.locale'] || 'en-US');

  // Persisted: id -> { lastEdit }
  let saved = {};
  try { saved = JSON.parse(sessionStorage.getItem(SS) || '{}') || {}; } catch { saved = {}; }
  const persist = () => { try { sessionStorage.setItem(SS, JSON.stringify(saved)); } catch { /* storage unavailable: valid until F5 */ } };

  let socket = null;
  let gold = 0;
  let nick = null;
  let skew = null; // Date.now() - serverNow
  let market = { taxaDiaria: 100000, diasMax: 30, esperaEditarItemMin: 30, precoMinGold: 2, precoMinOrb: 2 };
  let names = new Map(); // item id -> name (welcome.mercado.catalogo)
  let cfg = null;
  let rows = null; // last `meus` lines
  let rowsAt = 0;
  let askedAt = 0; // when the last read was sent
  let stale = false; // an action is in flight: the rows no longer reflect the listing
  let lastSendAt = 0;
  let expect = null; // what the last action should produce
  let lastError = null; // { at, chave }
  let tfaSeen = false;
  const blocked = new Map(); // `${kind}:${id}` (kind: edit | extend) -> { until, reason }
  const missing = new Map(); // id -> consecutive reads without it
  const extendFails = new Map(); // id -> consecutive extensions with no effect
  const gone = new Set(); // ids to hand back to main
  const log = [];

  const note = (text) => {
    log.push(`${new Date().toLocaleTimeString(T['repricer.frame.locale'] || 'en-US')} ${text}`);
    if (log.length > 60) log.shift();
  };
  const serverNow = () => (skew === null ? null : Date.now() - skew);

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
    rows = null;
    stale = false;
    expect = null;
    askedAt = 0;
    ws.addEventListener('message', (e) => {
      if (ws === socket) receive(e.data);
    });
  }

  function receive(data) {
    if (typeof data !== 'string') return;
    const head = /^\{"t":"([^"]*)"/.exec(data);
    if (head && !WANTED.has(head[1])) return;
    if (head && head[1] === 'market' && !/"aba":\s*"meus"/.test(data)) return; // only our own listings matter
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.t === 'welcome') {
      if (m.mercado && typeof m.mercado === 'object') {
        for (const k of Object.keys(market)) if (Number.isFinite(Number(m.mercado[k])) && Number(m.mercado[k]) > 0) market[k] = Number(m.mercado[k]);
        names = new Map((Array.isArray(m.mercado.catalogo) ? m.mercado.catalogo : []).filter((c) => c && c.id).map((c) => [Number(c.id), String(c.nome || c.name || '')]));
      }
      clock(m.servidorAgora ?? m.estado?.servidorAgora);
      merge(m.estado);
    } else if (m.t === 'estado') {
      clock(m.estado?.servidorAgora);
      merge(m.estado);
    } else if (m.t === 'market') {
      if (m.aba === 'meus') gotRows(Array.isArray(m.linhas) ? m.linhas : []);
    } else if (m.t === 'erro') {
      lastError = { at: Date.now(), chave: String(m.chave ?? m.msg ?? '') };
      if (/^tfa\./.test(lastError.chave)) tfaSeen = true;
      refused();
    }
  }

  function clock(servidorAgora) {
    const s = Number(servidorAgora);
    if (s > 0) skew = Date.now() - s;
  }
  function merge(estado) {
    if (!estado || typeof estado !== 'object') return;
    if ('gold' in estado) gold = Number(estado.gold) || 0;
    if ('nick' in estado) nick = estado.nick ?? nick;
  }

  const send = (msg) => {
    if (socket?.readyState !== 1) return false;
    try { socket.send(JSON.stringify(msg)); lastSendAt = Date.now(); return true; } catch { return false; }
  };
  function ask() {
    if (send({ t: 'market.meus' })) askedAt = Date.now();
  }

  const nameOf = (r) => {
    if (r.tipo === 'pokemon') return String(r.ficha?.nome ?? `#${r.id}`);
    return String(r.nome ?? names.get(Number(r.itemId)) ?? (r.itemId ? `#${r.itemId}` : `#${r.id}`));
  };
  const minPrice = (moeda) => (moeda === 'orb' ? market.precoMinOrb : market.precoMinGold);

  // The next price of a listing. Stateless: where the price stands decides the move.
  //  - above target + 1: step down (never below the target);
  //  - at target + 1: down to the target; at the target: up to target + 1 (so it keeps refreshing without ever going
  //    below the price the owner accepts); below the target: back up to it.
  function nextPrice(cur, l, moeda) {
    const target = Math.max(minPrice(moeda), l.target);
    if (cur > target + 1) {
      const step = l.kind === 'pct' ? Math.max(1, Math.floor((cur * l.step) / 100)) : Math.max(1, Math.floor(l.step));
      return Math.max(target, cur - step);
    }
    if (cur === target + 1) return target;
    return cur === target ? target + 1 : target;
  }

  function editable(r, now) {
    const sn = serverNow();
    if (sn === null) return { ok: false, in: null };
    const lock = Math.max(Number(r.editavelEm) || 0, Number(r.compravelEm) || 0);
    const local = (saved[r.id]?.lastEdit || 0) + market.esperaEditarItemMin * 60000 + EDIT_MARGIN_MS;
    const wait = Math.max(lock - sn, local - now, 0);
    return { ok: wait === 0, in: wait };
  }

  function extendInfo(r) {
    if (r.tipo !== 'pokemon' || !r.expiraEm) return null;
    const sn = serverNow();
    if (sn === null) return null;
    const left = Number(r.expiraEm) - sn;
    if (left <= 0) return null;
    const fits = Math.max(0, Math.floor((market.diasMax * DAY_MS - left - 60000) / DAY_MS));
    return { left, fits };
  }

  function gotRows(list) {
    rows = list.filter((r) => r && r.id != null);
    rowsAt = Date.now();
    stale = false;
    const ids = new Set(rows.map((r) => Number(r.id)));
    for (const id of Object.keys(cfg?.listings ?? {}).map(Number)) {
      if (ids.has(id)) { missing.delete(id); continue; }
      const n = (missing.get(id) ?? 0) + 1;
      missing.set(id, n);
      if (n >= 2) { gone.add(id); note(tr('repricer.frame.gone', { name: `#${id}` })); missing.delete(id); }
    }
    if (!expect) return;
    const e = expect;
    expect = null;
    const r = rows.find((x) => Number(x.id) === e.id);
    if (!r) return; // sold or removed while the action was in flight
    if (e.kind === 'edit') {
      if (r.preco === e.to) {
        saved[e.id] = { ...saved[e.id], lastEdit: e.at };
        persist();
        note(tr('repricer.frame.priceSet', { name: e.name, from: fmt(e.from), to: fmt(e.to), coin: tr(r.moeda === 'orb' ? 'repricer.frame.gems' : 'repricer.frame.coins') }));
      } else if (!blocked.has(`edit:${e.id}`)) {
        blocked.set(`edit:${e.id}`, { until: Date.now() + BLOCK_MS, reason: 'noEffect' });
        note(tr('repricer.frame.priceFail', { name: e.name, min: Math.round(BLOCK_MS / 60000) }));
      }
    } else if (Number(r.expiraEm) > e.ref) {
      extendFails.delete(e.id);
      note(tr('repricer.frame.extended', { name: e.name, when: new Date(Number(r.expiraEm) + (skew ?? 0)).toLocaleString(T['repricer.frame.locale'] || 'en-US', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) }));
    } else {
      const n = (extendFails.get(e.id) ?? 0) + 1;
      extendFails.set(e.id, n);
      note(tr('repricer.frame.extendFail', { name: e.name }));
      if (n >= 2) { extendFails.delete(e.id); blocked.set(`extend:${e.id}`, { until: Date.now() + BLOCK_MS, reason: 'noEffect' }); }
    }
  }

  // The game answered with an error right after an action: that listing waits.
  function refused() {
    if (!expect || !lastError || lastError.at - expect.at > ERROR_WINDOW_MS) return;
    const e = expect;
    expect = null;
    const tfa = /^tfa\./.test(lastError.chave);
    const ms = tfa ? TFA_BLOCK_MS : BLOCK_MS;
    blocked.set(`${e.kind}:${e.id}`, { until: Date.now() + ms, reason: tfa ? 'tfa' : 'refused' });
    note(tr(tfa ? 'repricer.frame.tfa' : 'repricer.frame.refused', { name: e.name, reason: lastError.chave || tr('repricer.frame.noReason'), min: Math.round(ms / 60000) }));
    stale = false;
    setTimeout(ask, VERIFY_MS);
  }

  function act(msg, e) {
    if (!send(msg)) return false;
    expect = { ...e, at: Date.now() };
    stale = true;
    askedAt = Date.now();
    setTimeout(ask, VERIFY_MS);
    return true;
  }

  function tick() {
    if (!cfg || socket?.readyState !== 1 || skew === null) return;
    const now = Date.now();
    if (stale && now - askedAt > STALE_MS + VERIFY_MS) { stale = false; expect = null; } // no answer: read again below
    const wantList = cfg.on || cfg.watch;
    if (wantList && !stale && now - askedAt >= REFRESH_MS && now - lastSendAt >= GAP_MS) ask();
    if (!cfg.on || !rows || stale || now - lastSendAt < GAP_MS) return;

    for (const r of rows) {
      const l = cfg.listings[r.id];
      if (!l || !l.on) continue;
      const name = nameOf(r);
      const id = Number(r.id);
      const open = (kind) => {
        const b = blocked.get(`${kind}:${id}`);
        if (b && b.until > now) return false;
        if (b) blocked.delete(`${kind}:${id}`);
        return true;
      };

      // 1. Stay: one more day when less than an hour is left (works while the price is locked).
      const ext = cfg.extend && open('extend') ? extendInfo(r) : null;
      if (ext && ext.left < EXTEND_BELOW_MS && ext.fits >= 1) {
        if (gold - market.taxaDiaria < cfg.goldFloor) {
          blocked.set(`extend:${id}`, { until: now + 300000, reason: 'gold' });
          note(tr('repricer.frame.extendGold', { name, cost: fmt(market.taxaDiaria) }));
        } else if (act({ t: 'market.estender', id: r.id, dias: 1 }, { kind: 'extend', id, name, ref: Number(r.expiraEm) })) return;
      }

      // 2. Price: only when the game's lock is over.
      if (!open('edit') || !editable(r, now).ok) continue;
      const to = nextPrice(Number(r.preco), l, r.moeda);
      if (to === Number(r.preco)) continue;
      if (act({ t: 'market.editar', id: r.id, preco: to, moeda: r.moeda }, { kind: 'edit', id, name, from: Number(r.preco), to })) return;
    }
  }

  const int = (x, min, max, def) => {
    const n = Number(x);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : def;
  };

  function configure(c) {
    if (!c || typeof c !== 'object') return false;
    if (c.i18n && typeof c.i18n === 'object') T = c.i18n;
    if (!!c.on !== !!cfg?.on) note(tr(c.on ? 'repricer.frame.on' : 'repricer.frame.off'));
    const listings = {};
    for (const [id, l] of Object.entries(c.listings && typeof c.listings === 'object' ? c.listings : {})) {
      const n = Number(id);
      if (!Number.isInteger(n) || n <= 0 || !l) continue;
      listings[n] = {
        on: l.on !== false,
        target: int(l.target, 1, 1e12, 1),
        kind: l.kind === 'abs' ? 'abs' : 'pct',
        step: l.kind === 'abs' ? int(l.step, 1, 1e12, 1) : Math.min(90, Math.max(0.1, Number(l.step) || 1)),
      };
    }
    const wasWatching = !!cfg?.watch;
    cfg = { on: !!c.on, watch: !!c.watch, extend: c.extend !== false, goldFloor: int(c.goldFloor, 0, 1e12, 0), listings };
    for (const k of [...blocked.keys()]) if (!listings[k.split(':')[1]]) blocked.delete(k);
    if (cfg.watch && !wasWatching) askedAt = 0; // the settings window opened: read the list now
    return true;
  }

  function summary() {
    const now = Date.now();
    const s = {
      configured: !!cfg,
      on: !!cfg?.on,
      connected: socket?.readyState === 1 && skew !== null,
      tfa: tfaSeen,
      log: log.slice(-40),
      gone: [...gone],
      gold,
      nick,
      market: { taxaDiaria: market.taxaDiaria, esperaMin: market.esperaEditarItemMin },
    };
    gone.clear();
    s.listings = (rows ?? []).map((r) => {
      const l = cfg?.listings?.[r.id];
      const ed = editable(r, now);
      const ext = extendInfo(r);
      const id = Number(r.id);
      const bs = ['edit', 'extend'].map((k) => blocked.get(`${k}:${id}`)).find((x) => x && x.until > now);
      return {
        id: Number(r.id),
        name: nameOf(r),
        type: r.tipo ?? null,
        level: r.ficha?.level ?? null,
        shiny: !!r.ficha?.shiny,
        qty: Number(r.qtd) || 1,
        coin: r.moeda === 'orb' ? 'orb' : 'gold',
        price: Number(r.preco) || 0,
        editIn: ed.in,
        expiresIn: ext ? ext.left : null,
        managed: !!l?.on,
        blocked: bs ? bs.reason : null,
        next: l?.on ? nextPrice(Number(r.preco), l, r.moeda) : null,
      };
    });
    return s;
  }

  Object.defineProperty(window, '__pkRepricer', { value: Object.freeze({ configure, summary }) });
  setInterval(tick, o.loopMs ?? 1000);
}

// Only on the game site: the account session also opens Twitch and Kick pages (lives), where this must not run
if (webFrame && /(^|\.)pokeidle\.io$|^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
  let i18n = {};
  try { i18n = ipcRenderer.sendSync('repricer:i18n') || {}; } catch { /* continue without texts */ }
  webFrame.executeJavaScript(`(${repricerPage})(${JSON.stringify({ i18n })})`).catch(() => {});
}
// Only for the tests (in main `webFrame` does not exist, so the function is exported and injected by the test)
if (typeof module === 'object' && module && module.exports) module.exports = repricerPage;
