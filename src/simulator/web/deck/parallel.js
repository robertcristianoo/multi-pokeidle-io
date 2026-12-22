// Parallel fights of the PvP simulator. One matchup is split over several workers: each worker gets a slice of the fight
// numbers, and the engine takes the seed and the side of a fight from its global number, so the merged result does not depend on
// how many workers ran. This module splits the fights, merges the answers and decides when a matchup can stop early; the fights
// themselves run in the engine's worker.
//
// Stopping early: the quick and the normal precision (up to 1,000 fights) run the first 200 fights and then 50 at a time. After each
// round the 95% Wilson interval of the win rate is compared with the margin of the card (the worst case of that many fights); as
// soon as it is narrower, the matchup stops. The fights are the same sequence a fixed run would play, so stopping only reads fewer
// of them. Measured on one real player against 97 teams of ranks 700 to 800: about half of the fights saved at the quick precision
// and about two thirds at the normal one, for a mean change of 0.3 percentage points in the win rate.
(function (root) {
  'use strict';

  // fewer fights than this are not worth another worker (a worker has to load the engine first)
  const MIN_PART = 20;
  const MAX_WORKERS = 8;
  // the precisions that may stop early, and the rounds they follow
  const EARLY_MAX_N = 1000;
  const EARLY_FIRST = 200;
  const EARLY_STEP = 50;

  // [{ inicio, n }] covering fights 0..n-1 in order, with sizes that differ by at most one fight; minPart is the fewest fights worth
  // a worker (a worker that is already running can take fewer than one that has still to start)
  function split(n, cores, minPart = MIN_PART) {
    const workers = Math.max(1, Math.min(MAX_WORKERS, cores | 0 || 1, Math.floor(n / minPart)));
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

  // the margin of the card: the worst case (a win rate of one half) of n fights, in percentage points, at 95%
  const marginTarget = (n) => 196 * Math.sqrt(0.25 / n);

  // the 95% Wilson interval of a win rate after n fights with the given wins (a draw counts one half); half is its half width in
  // percentage points. Unlike the plain normal margin it is not zero when every fight was won or lost.
  function wilson(wins, n) {
    const z = 1.96;
    const p = wins / n;
    const den = 1 + (z * z) / n;
    const centre = (p + (z * z) / (2 * n)) / den;
    const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
    return { lo: centre - half, hi: centre + half, half: half * 100 };
  }

  // the rounds of a run of N fights
  function plan(N) {
    if (N > EARLY_FIRST && N <= EARLY_MAX_N) return { N, first: EARLY_FIRST, step: EARLY_STEP, early: true };
    return { N, first: N, step: N, early: false };
  }

  // true when a run that has played n fights with these wins is done: every fight played, or the interval already inside the margin
  function stopCheck(wins, n, pl) {
    if (n >= pl.N) return true;
    return pl.early && wilson(wins, n).half <= marginTarget(pl.N);
  }

  // one message to a worker, answered by its 'fim' (or an error)
  function ask(worker, msg) {
    return new Promise((ok, bad) => {
      const onMessage = (ev) => {
        const m = ev.data || {};
        if (m.id !== msg.id) return;
        if (m.t === 'fim') { done(); ok(m.resultados[0]); } else if (m.t === 'erro') { done(); bad(new Error(m.msg || 'engine error')); }
      };
      const onError = (ev) => { done(); bad(ev instanceof Error ? ev : new Error('worker error')); };
      const done = () => { worker.removeEventListener('message', onMessage); worker.removeEventListener('error', onError); };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.postMessage(msg);
    });
  }

  // Plays one matchup in rounds on a pool of workers. The workers stay in opts.pool, so the caller can end them; between the rounds
  // they are already running. Resolves with { result, fights, early } where result has the shape of one worker's answer.
  // opts: { plan, cores, spawn() -> Worker, pool: [], sid, a, b, onProgress(fraction) }
  async function run(opts) {
    const pl = opts.plan;
    let acc = null;
    let done = 0;
    for (let round = 0; ; round++) {
      const n = Math.min(done === 0 ? pl.first : pl.step, pl.N - done);
      const parts = split(n, opts.cores, round === 0 ? MIN_PART : 5);
      while (opts.pool.length < parts.length) opts.pool.push(opts.spawn());
      const answers = await Promise.all(parts.map((p, w) => ask(opts.pool[w], {
        t: 'simular', id: opts.sid * 100000 + round * 100 + w, sid: opts.sid, inicio: done + p.inicio, n: p.n,
        confrontos: [{ rotulo: 'duel', a: opts.a, b: opts.b }],
      })));
      const part = merge(answers);
      acc = acc ? merge([acc, part]) : part;
      done += n;
      if (opts.onProgress) opts.onProgress(done / pl.N);
      if (stopCheck(acc.vitoriasA, done, pl)) return { result: acc, fights: done, early: done < pl.N };
    }
  }

  const api = { MIN_PART, MAX_WORKERS, EARLY_MAX_N, EARLY_FIRST, EARLY_STEP, split, merge, marginTarget, wilson, plan, stopCheck, run };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SimParallel = api;
})(typeof window !== 'undefined' ? window : globalThis);
