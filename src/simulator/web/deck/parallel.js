// Parallel fights of the PvP simulator. One matchup is split over several workers: each worker gets a slice of the fight
// numbers, and the engine takes the seed and the side of a fight from its global number, so the merged result does not depend on
// how many workers ran. This module only splits the fights and merges the answers; it never runs a fight.
(function (root) {
  'use strict';

  // fewer fights than this are not worth another worker (a worker has to load the engine first)
  const MIN_PART = 20;
  const MAX_WORKERS = 8;

  // [{ inicio, n }] covering fights 0..n-1 in order, with sizes that differ by at most one fight
  function split(n, cores) {
    const workers = Math.max(1, Math.min(MAX_WORKERS, cores | 0 || 1, Math.floor(n / MIN_PART)));
    const parts = [];
    let start = 0;
    for (let p = 0; p < workers; p++) {
      const size = Math.floor(n / workers) + (p < n % workers ? 1 : 0);
      parts.push({ inicio: start, n: size });
      start += size;
    }
    return parts;
  }

  // the worker answers with per-fight means: a mean over all fights is the mean of the part means weighted by their fights
  function mixMaps(parts, total, get) {
    const out = {};
    for (const r of parts) for (const [k, v] of Object.entries(get(r) || {})) out[k] = (out[k] || 0) + v * r.lutas;
    for (const k of Object.keys(out)) out[k] /= total;
    return out;
  }

  function mixPokemon(parts, total, side, i) {
    const get = (f) => parts.reduce((s, r) => s + r.porPokemon[side][i][f] * r.lutas, 0) / total;
    const tipos = mixMaps(parts, total, (r) => r.porPokemon[side][i].tipos);
    const dano = get('dano');
    const recebido = get('recebido');
    const top = Object.entries(tipos).sort((a, b) => b[1] - a[1])[0];
    return {
      dano,
      recebido,
      abates: get('abates'),
      caiu: get('caiu'),
      tipoRecebido: top ? { tipo: top[0], pct: recebido ? top[1] / recebido : 0 } : null,
      tipos,
      efeitos: mixMaps(parts, total, (r) => r.porPokemon[side][i].efeitos),
      queda: mixMaps(parts, total, (r) => r.porPokemon[side][i].queda),
    };
  }

  // the answers of the workers (the result of the same matchup, one per part, in order) as the answer of a single worker
  function merge(parts) {
    if (parts.length === 1) return parts[0];
    const total = parts.reduce((s, r) => s + r.lutas, 0);
    const wins = parts.reduce((s, r) => s + r.vitoriasA, 0);
    const left = parts.reduce((s, r) => s + r.hpSobraA * r.vitoriasA, 0);
    const first = parts[0];
    const merged = {
      rotulo: first.rotulo,
      lutas: total,
      vitoriasA: wins,
      empates: parts.reduce((s, r) => s + (r.empates || 0), 0),
      duracaoMedia: parts.reduce((s, r) => s + r.duracaoMedia * r.lutas, 0) / total,
      hpSobraA: wins ? left / wins : 0,
      porPokemon: {
        a: first.porPokemon.a.map((_, i) => mixPokemon(parts, total, 'a', i)),
        b: first.porPokemon.b.map((_, i) => mixPokemon(parts, total, 'b', i)),
      },
    };
    if (first.placar) {
      merged.placar = new Uint8Array(total);
      let at = 0;
      for (const r of parts) { merged.placar.set(r.placar, at); at += r.placar.length; }
    }
    return merged;
  }

  const api = { MIN_PART, MAX_WORKERS, split, merge };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SimParallel = api;
})(typeof window !== 'undefined' ? window : globalThis);
