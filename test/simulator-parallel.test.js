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
  } catch (e) {
    check(false, `unexpected error: ${e.message}`);
  } finally {
    try { await sim.close?.(); } catch {}
    finish();
  }
});
