// Parallel fights of the PvP simulator: splitting and merging in plain Node, then the real engine in the real window, checking that
// one matchup split over several workers gives the result of a single worker (same seeds and sides, merged means).
const { app, check, finish, waitFor } = require('./helpers');
require('../src/i18n').setLang('pt-BR');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSimulator } = require('../src/simulator');
const { createProfileStore } = require('../src/simulator/profiles');
const P = require('../src/simulator/web/deck/parallel');

// 1. the split covers every fight exactly once, in order, with parts that differ by at most one fight
{
  for (const [n, cores] of [[500, 7], [500, 1], [1000, 16], [100, 5], [30, 7], [19, 7], [7, 3], [1, 4], [5000, 7]]) {
    const parts = P.split(n, cores);
    let next = 0;
    let contiguous = true;
    for (const p of parts) { if (p.inicio !== next) contiguous = false; next += p.n; }
    const sizes = parts.map((p) => p.n);
    check(contiguous && next === n, `${n} fights over ${cores} cores: the parts follow each other and cover every fight`);
    check(Math.max(...sizes) - Math.min(...sizes) <= 1, `${n} fights over ${cores} cores: the parts differ by at most one fight (${sizes.join(',')})`);
    check(parts.length <= P.MAX_WORKERS && parts.length <= Math.max(1, cores), `${n} fights over ${cores} cores: no more workers than the cap or the cores (${parts.length})`);
    check(parts.length === 1 || Math.min(...sizes) >= P.MIN_PART, `${n} fights over ${cores} cores: a part is never smaller than ${P.MIN_PART} fights unless it is the only one`);
  }
  check(P.split(500, 0).length === 1 && P.split(500, undefined).length === 1, 'with an unknown core count the fights stay on one worker');
}

// 2. merging parts weighs each by its fights
{
  const pk = (dano, tipos) => ({ dano, recebido: dano * 2, abates: 1, caiu: 0.5, tipoRecebido: null, tipos, efeitos: { burn: dano }, queda: {} });
  const part = (lutas, vit, dur, sobra, dano, tipos) => ({ rotulo: 'duel', lutas, vitoriasA: vit, empates: 1, duracaoMedia: dur, hpSobraA: sobra, porPokemon: { a: [pk(dano, tipos)], b: [pk(dano, tipos)] } });
  const m = P.merge([part(100, 60, 10, 0.5, 10, { fire: 4 }), part(300, 90, 20, 0.2, 30, { water: 9, fire: 1 })]);
  check(m.lutas === 400 && m.vitoriasA === 150 && m.empates === 2, 'the merged result adds the fights, the wins and the draws');
  check(Math.abs(m.duracaoMedia - 17.5) < 1e-9, `the mean duration is weighted by the fights (${m.duracaoMedia})`);
  check(Math.abs(m.hpSobraA - (60 * 0.5 + 90 * 0.2) / 150) < 1e-9, 'the mean life left is weighted by the wins');
  check(Math.abs(m.porPokemon.a[0].dano - 25) < 1e-9 && Math.abs(m.porPokemon.a[0].efeitos.burn - 25) < 1e-9, 'the per-Pokémon means are weighted by the fights');
  check(m.porPokemon.a[0].tipoRecebido.tipo === 'water' && Math.abs(m.porPokemon.a[0].tipoRecebido.pct - (9 * 300 / 400) / 50) < 1e-9, `the main type received comes from the merged types (${JSON.stringify(m.porPokemon.a[0].tipoRecebido)})`);
  const one = part(10, 5, 1, 0.1, 1, {});
  check(P.merge([one]) === one, 'a single part is returned as it is');
}

// 2b. the stopping rule
{
  const q = P.plan(500), n = P.plan(1000), p = P.plan(5000);
  check(q.early && q.first === 200 && q.step === 50 && n.early && !p.early && p.first === 5000, 'the quick and the normal precision stop early, the precise one plays every fight');
  check(Math.abs(P.marginTarget(500) - 4.38) < 0.01 && Math.abs(P.marginTarget(1000) - 3.10) < 0.01, 'the target margin is the worst case of the card (4.4 and 3.1 points)');
  check(P.wilson(0, 200).half > 0 && P.wilson(0, 200).half < 1.1 && P.wilson(200, 200).half < 1.1, 'the Wilson interval is not zero when every fight is lost or won');
  const w = P.wilson(100, 200);
  check(w.lo < 0.5 && w.hi > 0.5 && w.half > 6 && w.half < 7.5, `an even matchup after 200 fights is still wide (${w.half.toFixed(2)} points)`);
  check(P.stopCheck(0, 200, q) && P.stopCheck(200, 200, q), 'a lopsided matchup stops after the first round');
  check(!P.stopCheck(100, 200, q) && !P.stopCheck(125, 250, q), 'an even matchup keeps going');
  check(P.stopCheck(250, 500, q) && P.stopCheck(500, 500, P.plan(500)), 'after every fight a run is done');
  check(!P.stopCheck(0, 200, p) && !P.stopCheck(0, 4999, p) && P.stopCheck(0, 5000, p), 'the precise precision never stops before every fight');
  check(P.split(50, 8, 5).length === 8 && P.split(50, 8).length === 2, 'a worker that is already running takes smaller slices than one that still has to start');
}

// 3. the real engine: one worker against several workers on the same matchup
const entry = (id, level, zmove) => ({ especie: id, nivel: level, shiny: false, potencia: 3, qualidade: 1.5, ivs: [20, 20, 20, 20, 20, 20], refino: [0, 0, 0, 0, 0, 0], zmove, fisico: false });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pksimpar-'));
app.whenReady().then(async () => {
  const sim = createSimulator({
    getSlots: () => [],
    getAccountNick: () => null,
    store: createProfileStore({ file: path.join(dir, 'profiles.json') }),
    sampleFile: path.join(dir, 'sample.json'),
    opponents: { stale: () => false, body: () => JSON.stringify({ lidoEm: new Date().toISOString(), jogadores: [] }), refresh: async () => false },
  });
  try {
    await sim.show();
    const win = sim.win();
    const run = (code) => win.webContents.executeJavaScript(code);
    check(await waitFor(() => run('document.readyState === "complete" && !!window.SimParallel && !!window.SimUnits'), 8000), 'the page loads the parallel module');
    const out = await run(`(async () => {
      const U = window.SimUnits, P = window.SimParallel;
      const e = (id, lvl, z) => (${entry.toString()})(id, lvl, z);
      const a = [e(3009, 1500, 'WATER'), e(3006, 1500, 'FIRE'), e(395, 1500, 'WATER')].map((x, i) => U.toUnit(x, [0, 6, 12][i]));
      const b = [e(3009, 1300, 'WATER'), e(3006, 1700, 'FIRE'), e(395, 1400, 'WATER')].map((x, i) => U.toUnit(x, [0, 6, 12][i]));
      const ask = (msg) => new Promise((ok, bad) => {
        const w = new Worker('../js/luta-worker.js');
        w.onerror = bad;
        w.onmessage = (ev) => { if (ev.data.t === 'fim') { w.terminate(); ok(ev.data.resultados[0]); } else if (ev.data.t === 'erro') bad(new Error(ev.data.msg)); };
        w.postMessage(msg);
      });
      const N = 120, id = 7;
      const serial = await ask({ t: 'simular', id, n: N, confrontos: [{ rotulo: 'duel', a, b }] });
      const parts = P.split(N, 5);
      const answers = await Promise.all(parts.map((p, w) => ask({ t: 'simular', id: id * 1000 + w, sid: id, inicio: p.inicio, n: p.n, confrontos: [{ rotulo: 'duel', a, b }] })));
      const merged = P.merge(answers);
      const close = (x, y) => Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y));
      const mapClose = (x, y) => { const ks = new Set([...Object.keys(x), ...Object.keys(y)]); return [...ks].every((k) => close(x[k] || 0, y[k] || 0)); };
      let pk = true;
      for (const side of ['a', 'b']) serial.porPokemon[side].forEach((s, i) => {
        const m = merged.porPokemon[side][i];
        pk = pk && close(s.dano, m.dano) && close(s.recebido, m.recebido) && close(s.abates, m.abates) && close(s.caiu, m.caiu) && mapClose(s.tipos, m.tipos) && mapClose(s.efeitos, m.efeitos) && mapClose(s.queda, m.queda) && (s.tipoRecebido && m.tipoRecebido ? s.tipoRecebido.tipo === m.tipoRecebido.tipo && close(s.tipoRecebido.pct, m.tipoRecebido.pct) : s.tipoRecebido === m.tipoRecebido);
      });
      return { workers: parts.length, wins: serial.vitoriasA, serial: [serial.lutas, serial.vitoriasA, serial.empates], merged: [merged.lutas, merged.vitoriasA, merged.empates], dur: close(serial.duracaoMedia, merged.duracaoMedia), sobra: close(serial.hpSobraA, merged.hpSobraA), pk, dmg: serial.porPokemon.a[0].dano };
    })()`);
    check(out.workers === 5, `the matchup was split over ${out.workers} workers`);
    check(out.serial.join() === out.merged.join(), `the fights, wins and draws match a single worker (${out.serial.join()} against ${out.merged.join()})`);
    check(out.wins > 0 && out.wins < 120 && out.dmg > 0, `the matchup is not one-sided, so the comparison means something (${out.wins} wins of 120)`);
    check(out.dur && out.sobra, 'the mean duration and the mean life left match a single worker');
    check(out.pk, 'the means per Pokémon, the damage by type and the effects match a single worker');

    // 4. the rounds: the run is the first fights of the sequence a single worker plays, and it stops where the rule says
    const rounds = await run(`(async () => {
      const U = window.SimUnits, P = window.SimParallel;
      const e = (id, lvl, z) => (${entry.toString()})(id, lvl, z);
      const team = (levels) => [e(3009, levels[0], 'WATER'), e(3006, levels[1], 'FIRE'), e(395, levels[2], 'WATER')].map((x, i) => U.toUnit(x, [0, 6, 12][i]));
      const mine = team([1500, 1500, 1500]);
      const ask = (msg) => new Promise((ok, bad) => {
        const w = new Worker('../js/luta-worker.js');
        w.onerror = bad;
        w.onmessage = (ev) => { if (ev.data.t === 'fim') { w.terminate(); ok(ev.data.resultados[0]); } else if (ev.data.t === 'erro') bad(new Error(ev.data.msg)); };
        w.postMessage(msg);
      });
      const out = [];
      for (const [label, theirs] of [['lopsided', team([300, 300, 300])], ['even', team([1300, 1700, 1400])]]) {
        const serial = await ask({ t: 'simular', id: 7, n: 500, confrontos: [{ rotulo: 'duel', a: mine, b: theirs, placar: true }] });
        const winsAt = (n) => { let s = 0; for (let i = 0; i < n; i++) s += serial.placar[i] / 2; return s; };
        const pl = P.plan(500);
        let k = 500;
        for (let m = 200; m < 500; m += 50) if (P.stopCheck(winsAt(m), m, pl)) { k = m; break; }
        const pool = [];
        const progress = [];
        const r = await P.run({ plan: pl, cores: 5, pool, sid: 7, a: mine, b: theirs, spawn: () => new Worker('../js/luta-worker.js'), onProgress: (f) => progress.push(f) });
        pool.forEach((w) => w.terminate());
        out.push({ label, k, fights: r.fights, lutas: r.result.lutas, wins: r.result.vitoriasA, expectedWins: winsAt(k), early: r.early, workers: pool.length, progressOk: progress.length > 0 && progress[progress.length - 1] === k / 500 && progress.every((x, i) => i === 0 || x > progress[i - 1]) });
      }
      // a run that does not stop early plays every fight and gives what one worker gives
      const theirs = team([1300, 1700, 1400]);
      const serial = await ask({ t: 'simular', id: 7, n: 120, confrontos: [{ rotulo: 'duel', a: mine, b: theirs }] });
      const pool = [];
      const fixed = await P.run({ plan: { N: 120, first: 120, step: 120, early: false }, cores: 5, pool, sid: 7, a: mine, b: theirs, spawn: () => new Worker('../js/luta-worker.js') });
      pool.forEach((w) => w.terminate());
      out.push({ label: 'fixed', fights: fixed.fights, lutas: fixed.result.lutas, wins: fixed.result.vitoriasA, expectedWins: serial.vitoriasA, early: fixed.early, workers: pool.length });
      return out;
    })()`);
    const lop = rounds.find((x) => x.label === 'lopsided'), even = rounds.find((x) => x.label === 'even'), fixed = rounds.find((x) => x.label === 'fixed');
    check(lop.fights === lop.k && lop.lutas === lop.k && lop.wins === lop.expectedWins && lop.early, `a lopsided matchup stops where the rule says and plays the first fights of the sequence (${lop.k} fights, ${lop.wins} wins)`);
    check(lop.k === 200, `a lopsided matchup needs only the first round (${lop.k})`);
    check(even.fights === even.k && even.lutas === even.k && even.wins === even.expectedWins, `an even matchup stops where the rule says and plays the first fights of the sequence (${even.k} fights, ${even.wins} wins)`);
    check(even.k > 200, `an even matchup needs more than the first round (${even.k})`);
    check(lop.progressOk && even.progressOk, 'the progress grows with every round and ends at the fights played');
    check(lop.workers > 1 && even.workers > 1, `the rounds use several workers (${lop.workers})`);
    check(fixed.fights === 120 && fixed.lutas === 120 && fixed.wins === fixed.expectedWins && !fixed.early, 'a run that does not stop early plays every fight and gives what one worker gives');
  } catch (e) {
    check(false, `unexpected error: ${e.message}`);
  } finally {
    try { await sim.close?.(); } catch {}
    finish();
  }
});
