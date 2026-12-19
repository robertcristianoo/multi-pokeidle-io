// Preload of the PvP simulator's data reader. It runs in every frame, before the game scripts, and installs
// `__pkSimProfiles` (below) in the page's main world. The function:
//   1. reads every player profile the game receives (`{ t: 'perfil', perfil: { nick, pvpTime: [...] } }`), whoever asked for it
//      (the player opening someone in the game, or this reader), and keeps the PvP team of each nick for `drain()`;
//   2. on `request(nick)`, asks the game for that one profile with the same message the game sends (`ranking.perfil`), at most
//      one every MIN_GAP_MS, and keeps the answer from the game's own screen (without that, the game would open the profile
//      window on the account);
//   3. backs off for BACKOFF_MS when the game answers an error right after one of its requests.
// It never changes anything in the game: the profile is a public page of any player. The preload runs sandboxed, so all the
// logic lives inside the function (turned into text).
const { webFrame } = require('electron');

function simulatorProfilesPage(opts) {
  'use strict';
  if (window.top !== window || window.__pkSimProfiles) return;
  const o = opts || {};
  const MIN_GAP_MS = o.minGapMs ?? 10000; // at least this long between two requests sent by the reader
  const WAIT_MS = 20000; // how long an asked profile may take before it is given up
  const BACKOFF_MS = 120000;
  const ERROR_WINDOW_MS = 6000;
  const MAX_QUEUE = 200;

  let socket = null;
  let lastSendAt = 0;
  let backoffUntil = 0;
  let asked = null; // { nick, at } while an answer is awaited
  const queue = new Map(); // lower-cased nick -> { nick, at, team }
  const lower = (s) => String(s ?? '').trim().toLowerCase();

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
    asked = null;
    // registered at construction, so it runs before the game's own handler and can keep an answer away from it
    ws.addEventListener('message', (e) => {
      if (ws === socket) receive(e);
    });
  }

  function receive(e) {
    const data = e.data;
    if (typeof data !== 'string') return;
    if (data.startsWith('{"t":"erro"')) {
      if (asked && Date.now() - asked.at < ERROR_WINDOW_MS) {
        backoffUntil = Date.now() + BACKOFF_MS;
        asked = null;
      }
      return;
    }
    if (!data.startsWith('{"t":"perfil"') || data.startsWith('{"t":"perfil.')) return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    const p = m && m.perfil;
    if (!p || typeof p.nick !== 'string' || !Array.isArray(p.pvpTime)) return;
    queue.set(lower(p.nick), { nick: p.nick, at: Date.now(), team: p.pvpTime });
    if (queue.size > MAX_QUEUE) queue.delete(queue.keys().next().value);
    if (asked && lower(asked.nick) === lower(p.nick)) {
      asked = null;
      e.stopImmediatePropagation(); // our own request: the game must not open the profile window
    }
  }

  // 'sent' | 'wait' (too soon, or an answer is awaited) | 'backoff' | 'offline'
  function request(nick) {
    const n = String(nick ?? '').trim();
    if (!n || n.length > 30) return 'offline';
    const now = Date.now();
    if (!socket || socket.readyState !== 1) return 'offline';
    if (now < backoffUntil) return 'backoff';
    if (asked && now - asked.at < WAIT_MS) return 'wait';
    if (now - lastSendAt < MIN_GAP_MS) return 'wait';
    lastSendAt = now;
    asked = { nick: n, at: now };
    try {
      socket.send(JSON.stringify({ t: 'ranking.perfil', nick: n }));
    } catch {
      asked = null;
      return 'offline';
    }
    return 'sent';
  }

  const drain = () => {
    const rows = [...queue.values()];
    queue.clear();
    return rows;
  };
  const status = () => ({ connected: !!socket && socket.readyState === 1, waiting: asked ? asked.nick : null, backoff: Math.max(0, backoffUntil - Date.now()), queued: queue.size });

  Object.defineProperty(window, '__pkSimProfiles', { value: Object.freeze({ request, drain, status }) });
}

if (webFrame && /(^|\.)pokeidle\.io$|^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
  webFrame.executeJavaScript(`(${simulatorProfilesPage})(${JSON.stringify({})})`).catch(() => {});
}
// Only for the tests (in main `webFrame` does not exist, so the function is exported and injected by the test)
if (typeof module !== 'undefined') module.exports = { simulatorProfilesPage };
