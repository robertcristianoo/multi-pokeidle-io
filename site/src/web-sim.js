// Browser stand-in for the Electron bridge (src/preload/simulator.js). The simulator page talks to `window.sim`; in the deck that is
// the main process, on the web it is this file: it answers from the ranking reading published next to the page (adversarios.json).
// There is no game session in a browser, so exact readings are never available here: the page falls back to the tracker's teams.
// `window.SIM_API` (config.js) may point at an optional proxy for players outside the published reading; without it they are "not found".
(function () {
  'use strict';
  let reading = null; // Promise of { at, byNick }

  function load() {
    reading ??= fetch('adversarios.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
      .then((j) => {
        const byNick = new Map();
        for (const p of Array.isArray(j.jogadores) ? j.jogadores : []) byNick.set(String(p.nick).toLowerCase(), p);
        return { at: Date.parse(j.lidoEm) || Date.now(), byNick };
      })
      .catch((err) => { reading = null; throw err; });
    return reading;
  }

  async function viaProxy(nick) {
    const api = String(window.SIM_API || '').replace(/\/+$/, '');
    if (!api) return { ok: false, error: 'outside' }; // no proxy: only the players of the published reading exist here
    try {
      const res = await fetch(`${api}/player?nick=${encodeURIComponent(nick)}`, { signal: AbortSignal.timeout(15000) });
      if (res.status === 404) return { ok: false, error: 'notfound' };
      if (!res.ok) return { ok: false, error: 'network' };
      const j = await res.json();
      return j && j.ok && Array.isArray(j.entries) ? { ok: true, nick: String(j.nick || nick), source: 'estimated', at: Date.now(), entries: j.entries } : { ok: false, error: 'notfound' };
    } catch {
      return { ok: false, error: 'network' };
    }
  }

  window.sim = {
    canReadExact: false, // the page uses this to leave out advice that needs the game
    async lookup(nick) {
      const n = String(nick ?? '').trim();
      if (!n || n.length > 30) return { ok: false, error: 'nick' };
      let data;
      try { data = await load(); } catch { return { ok: false, error: 'network' }; }
      const p = data.byNick.get(n.toLowerCase());
      if (p && Array.isArray(p.time) && p.time.length) return { ok: true, nick: p.nick, source: p.exato ? 'exact' : 'estimated', at: data.at, entries: p.time };
      return viaProxy(n);
    },
    // exact teams come from the game, which only the deck can read
    async readExact() { return { status: 'offline' }; },
    async paste() { return { ok: false, error: 'network' }; },
    async status() { return { accounts: 0, exactPlayers: 0 }; },
    // no game account in a browser, so there is no background reading to switch
    async settings() { return { autoRead: false }; },
    async setSetting() { return false; },
  };
})();
