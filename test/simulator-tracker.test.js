// Simulator opponent data built from the public tracker: level compression, the stat estimate checked against the real
// stats of the 496 Pokémon read by briaoAle on 17/12/2026, and the collector with a fake tracker (no network).
const { app, check, finish } = require('./helpers');
const fs = require('fs');
const path = require('path');
const T = require('../src/simulator/tracker');

app.whenReady().then(async () => {
  try {
    check(T.battleLevel(1076) === 364 && T.battleLevel(3000) === 578 && T.battleLevel(100) === 100, 'the level compression matches the game table');
    check(T.battleLevel(T.realLevelOf(1039)) === 1039 && T.battleLevel(T.realLevelOf(700)) === 700, 'the real level that is recovered compresses back to the tracker level');

    const cat = T.loadCatalog();
    check(cat.species.size > 1000 && cat.legendaryMult(cat.species.get(150)) === 4 && cat.legendaryMult(cat.species.get(6)) === 1, 'the species catalog loads and tells legendary from regular');

    // the estimate against real data: HP is reproduced and the other stats are close on average
    const snap = JSON.parse(fs.readFileSync(path.join(path.join(__dirname, '..', 'src', 'simulator', 'web'), 'simulador', 'adversarios.json'), 'utf8'));
    const err = Object.fromEntries(T.KEYS.map((k) => [k, []]));
    let n = 0;
    for (const pl of snap.jogadores) {
      for (const real of pl.time) {
        const st = T.statsOf(cat, real);
        if (!st) continue;
        const est = T.estimateEntry(cat, { id: real.especie, nivel: T.battleLevel(real.nivel), shiny: real.shiny, hp: st.hp * 18 });
        if (!est) continue;
        const es = T.statsOf(cat, est);
        n++;
        T.KEYS.forEach((k) => err[k].push(Math.abs(Math.log(es[k] / st[k]))));
      }
    }
    const mean = (a) => Math.exp(a.reduce((x, y) => x + y, 0) / a.length) - 1;
    check(n > 450, `the snapshot gives enough Pokémon to compare (${n})`);
    check(mean(err.hp) < 0.03, `the estimated HP is reproduced (mean error ${(mean(err.hp) * 100).toFixed(1)}%)`);
    check(['atk', 'def', 'spAtk', 'spDef'].every((k) => mean(err[k]) < 0.2), `attack and defense stay within 20% on average (${['atk', 'def', 'spAtk', 'spDef'].map((k) => (mean(err[k]) * 100).toFixed(0) + '%').join(' ')})`);
    check(mean(err.speed) < 0.3, `speed stays within 30% on average (${(mean(err.speed) * 100).toFixed(0)}%)`);

    const e = T.estimateEntry(cat, { id: 6, nivel: 700, shiny: false, hp: 90000 });
    check(e.qualidade >= 0.8 && e.qualidade <= 1.8 && e.potencia >= 1 && e.potencia <= 5 && e.ivs.every((v) => v >= 1 && v <= 32) && Number.isInteger(e.nivel), 'an estimate always fits the ranges the simulator accepts');
    const z = T.estimateEntry(cat, { id: 6, nivel: 700, shiny: false, hp: 90000 }, { zmove: 'FLYING' });
    check(z.zmove === 'FLYING' && T.estimateEntry(cat, { id: 6, nivel: 700, shiny: false, hp: 90000 }).zmove === null, 'the Z-Move is the type read from the match, and stays unknown (null) when the match shows none');

    // the Z-Move of each slot comes from its own hits in the turn-by-turn log (side 0 is the player; a passive hit is not a Z-Move)
    const log = {
      tabelaGolpes: [{ nome: 'Alloy Breaker', tipo: 'STEEL' }, { nome: 'Z-Move ROCK', tipo: 'ROCK' }, { nome: 'Burn', tipo: 'FIRE', passiva: 'burn' }],
      golpes: [[1000, 0, 0, 1, 0, 5000, 1, 100], [2000, 0, 0, 1, 1, 9000, 1, 100], [3000, 1, 0, 0, 1, 9000, 1, 100], [4000, 0, 1, 0, 2, 100, 1, 100]],
    };
    check([...T.zMovesOf(log)].join() === '0,ROCK' && T.zMovesOf({}).size === 0, 'a slot gets the Z-Move of its own hit on the player side; the opponent side and the passive hits give none');
    check(typeof z.fisico === 'boolean', 'the Z-Move category is set from attack against special attack');
    check(T.estimateEntry(cat, { id: 999999, nivel: 700, shiny: false, hp: 90000 }) === null && T.estimateEntry(cat, { id: 6, nivel: 700, shiny: false, hp: 0 }) === null, 'an unknown species or a missing HP gives nothing');

    // a match without a log is skipped for the next one, and the Z-Move comes from the match that has one
    const logCalls = [];
    const fakeLog = async (url) => {
      const u = new URL(url);
      const route = u.pathname.split('/').pop();
      const em = u.searchParams.get('em');
      logCalls.push(route + (em ? ':' + em : ''));
      const ok = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
      if (route === 'partidas') return ok({ partidas: [{ em: 'A' }, { em: 'B' }] });
      if (em === 'A') return ok({ eu: { pks: [{ id: 411, nivel: 750, shiny: 0, hp: 40000 }, { id: 445, nivel: 578, shiny: 0, hp: 30000 }] } });
      return ok({ eu: { pks: [{ id: 411, nivel: 750, shiny: 0, hp: 40000 }, { id: 445, nivel: 578, shiny: 0, hp: 30000 }] }, ...log });
    };
    const withLog = await T.collectPlayer({ fetchFn: fakeLog, catalog: cat, nick: 'x' });
    check(withLog.map((p) => p.especie + ':' + p.zmove).join() === '411:ROCK,445:null' && logCalls.join() === 'partidas,partida:A,partida:B', 'the team takes its Z-Move from the first match with a log; a slot with no Z-Move in that match is unknown');

    // a slot the latest match leaves without a Z-Move is read from the match before, the same Pokémon in the same slot only; the
    // match before is not read at all when every slot is already known
    const twoLogs = (hits) => ({ eu: { pks: [{ id: 411, nivel: 750, shiny: 0, hp: 40000 }, { id: 445, nivel: 578, shiny: 0, hp: 30000 }] }, tabelaGolpes: [{ nome: 'Z-Move ROCK', tipo: 'ROCK' }, { nome: 'Z-Move FIRE', tipo: 'FIRE' }], golpes: hits.map((slot, k) => [1000 + k, 0, slot, 0, slot === 0 ? 0 : 1, 100, 1, 100]) });
    const pairCalls = [];
    const pairs = (details) => async (url) => {
      const u = new URL(url);
      const route = u.pathname.split('/').pop();
      const em = u.searchParams.get('em');
      pairCalls.push(route + (em ? ':' + em : ''));
      const ok = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
      if (route === 'partidas') return ok({ partidas: [{ em: 'A' }, { em: 'B' }, { em: 'C' }] });
      return ok(details[em]);
    };
    const onlyA = await T.collectPlayer({ fetchFn: pairs({ A: twoLogs([0]), B: twoLogs([1]) }), catalog: cat, nick: 'x' });
    check(onlyA.map((p) => p.zmove).join() === 'ROCK,FIRE' && pairCalls.join() === 'partidas,partida:A,partida:B', 'a slot the latest match does not show takes its Z-Move from the match before, and the match after it is not read');
    pairCalls.length = 0;
    const done = await T.collectPlayer({ fetchFn: pairs({ A: twoLogs([0, 1]), B: twoLogs([1]) }), catalog: cat, nick: 'x' });
    check(done.map((p) => p.zmove).join() === 'ROCK,FIRE' && pairCalls.join() === 'partidas,partida:A', 'a team whose Z-Moves are all in the latest match reads no other match');
    pairCalls.length = 0;
    const other = await T.collectPlayer({ fetchFn: pairs({ A: twoLogs([0]), B: { eu: { pks: [{ id: 3006, nivel: 600, shiny: 0, hp: 40000 }, { id: 445, nivel: 578, shiny: 0, hp: 30000 }] }, tabelaGolpes: [{ nome: 'Z-Move FIRE', tipo: 'FIRE' }], golpes: [[1000, 0, 0, 0, 0, 100, 1, 100]] } }), catalog: cat, nick: 'x' });
    check(other[1].zmove === null, 'a slot whose Pokémon changed in the match before is not filled from it (it stays unknown)');

    // the collector, with a fake tracker
    const calls = [];
    const fake = async (url) => {
      calls.push(url);
      const u = new URL(url);
      const route = u.pathname.split('/').pop();
      const nick = u.searchParams.get('nick');
      const ok = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
      if (route === 'ladder') return ok({ temporada: '2026-12-13', linhas: [{ posicao: 1, nick: 'A', pontos: 8000, tierId: 'challenger' }, { posicao: 2, nick: 'B', pontos: 7900, tierId: 'challenger' }, { posicao: 3, nick: 'C', pontos: 7800, tierId: 'challenger' }] });
      if (nick === 'B') return { ok: false, status: 500, text: async () => '' };
      if (route === 'partidas') return ok({ partidas: nick === 'C' ? [] : [{ em: '2026-12-19T00:00:00Z' }] });
      return ok({ eu: { pks: [{ id: 6, nivel: 700, shiny: 1, hp: 120000 }, { id: 999999, nivel: 700, shiny: 0, hp: 5 }] } });
    };
    const out = await T.collectTop({ fetchFn: fake, catalog: cat, limit: 3, concurrency: 2, sleep: async () => {}, now: () => new Date('2026-12-19T12:00:00Z') });
    check(out.jogadores.length === 1 && out.jogadores[0].nick === 'A' && out.jogadores[0].posicao === 1, 'a player whose request fails, or who has no match, is skipped without stopping the reading');
    check(out.jogadores[0].time.length === 1 && out.jogadores[0].time[0].especie === 6, 'a species the catalog does not know is dropped from the team');
    check(out.mes === '2026-12' && out.semana === '2026-12-13' && out.lidoEm === '2026-12-19T12:00:00.000Z' && out.fonte === 'tracker', 'the reading carries the season and the time');
    check(calls.every((u) => u.startsWith(T.API)), 'only the tracker is contacted');
    check(out.parcial === undefined && out.motivo === undefined, 'a reading that ends with the ladder is not marked partial');

    // paging: the default limit is 2000 players, read as 20 ladder pages of 100; a shorter ladder ends the reading
    const ok = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
    const param = (u, k) => new URL(u).searchParams.get(k);
    const world = (ladderCalls, { total = 1000, failPlayer = null, throttleFrom = null, throttleAlways = false, retryAfterOnce = null, tooMany = null } = {}) => {
      const sleeps = [];
      let t = 0;
      const seen429 = new Map();
      const fetchFn = async (url) => {
        const route = new URL(url).pathname.split('/').pop();
        const nick = param(url, 'nick');
        if (route === 'ladder') {
          const p = Number(param(url, 'pagina'));
          const lim = Math.min(100, Number(param(url, 'limite')));
          ladderCalls.push({ p, lim });
          const from = p * lim;
          return ok({ temporada: '2026-12-13', linhas: Array.from({ length: Math.max(0, Math.min(lim, total - from)) }, (_, i) => ({ posicao: from + i + 1, nick: 'p' + (from + i), pontos: 9000 - from - i })) });
        }
        const idx = Number(String(nick).slice(1));
        if (throttleFrom !== null && idx >= throttleFrom) return { ok: false, status: 429, headers: { get: () => null }, text: async () => '' };
        if (nick === failPlayer) return { ok: false, status: 500, headers: { get: () => null }, text: async () => '' };
        if (nick === retryAfterOnce && route === 'partidas') {
          const n = (seen429.get(nick) || 0) + 1;
          seen429.set(nick, n);
          if (n === 1) return { ok: false, status: 429, headers: { get: (h) => (h === 'retry-after' ? '3' : null) }, text: async () => '' };
          if (n === 2) return { ok: false, status: 429, headers: { get: () => null }, text: async () => '' };
        }
        if (route === 'partidas') return ok({ partidas: [{ em: '2026-12-19T00:00:00Z' }] });
        return ok({ eu: { pks: [{ id: 6, nivel: 700, shiny: 0, hp: 40000 }] } });
      };
      return { fetchFn, sleeps, sleep: async (ms) => { sleeps.push(ms); t += ms; }, clock: () => t };
    };

    const pages = [];
    const w1 = world(pages);
    const full = await T.collectTop({ fetchFn: w1.fetchFn, catalog: cat, limit: 1000, sleep: w1.sleep, clock: w1.clock, now: () => new Date('2026-12-19T12:00:00Z') });
    check(pages.length === 10 && pages.every((c, i) => c.p === i && c.lim === 100), 'a limit of 1000 reads the ladder in 10 pages of 100 rows, in order');
    check(full.jogadores.length === 1000 && full.jogadores[0].posicao === 1 && full.jogadores[999].posicao === 1000 && !full.parcial, 'the top 1000 come back with their positions');
    const wide = [];
    const w4 = world(wide, { total: 2500 });
    const top2k = await T.collectTop({ fetchFn: w4.fetchFn, catalog: cat, sleep: w4.sleep, clock: w4.clock });
    check(T.DEFAULT_LIMIT === 2000 && wide.length === 20 && top2k.jogadores.length === 2000 && top2k.jogadores[1999].posicao === 2000 && !top2k.parcial, 'the default reading is the top 2000, in 20 pages');
    let pace = 0;
    const w5 = world([]);
    await T.collectTop({ fetchFn: (...a) => { pace++; return w5.fetchFn(...a); }, catalog: cat, limit: 20, sleep: w5.sleep, clock: w5.clock });
    check(T.MIN_GAP_MS === 250 && w5.clock() >= (pace - 1) * 250, `requests leave at most four per second (${pace} requests take at least ${(pace - 1) * 250} ms)`);
    const short = [];
    const w2 = world(short);
    const part = await T.collectTop({ fetchFn: w2.fetchFn, catalog: cat, limit: 250, sleep: w2.sleep, clock: w2.clock });
    check(short.length === 3 && part.jogadores.length === 250, 'a limit of 250 stops the ladder paging at the third page');
    const thin = [];
    const w3 = world(thin, { total: 130 });
    const shortLadder = await T.collectTop({ fetchFn: w3.fetchFn, catalog: cat, sleep: w3.sleep, clock: w3.clock });
    check(thin.length === 2 && shortLadder.jogadores.length === 130, 'a ladder shorter than the limit stops at its last page');

    // HTTP 429 and 5xx: retried with waits (Retry-After first, then doubling), and a player who keeps failing is skipped
    const wr = world([], { retryAfterOnce: 'p5', failPlayer: 'p7' });
    const retried = await T.collectTop({ fetchFn: wr.fetchFn, catalog: cat, limit: 10, sleep: wr.sleep, clock: wr.clock });
    check(retried.jogadores.some((p) => p.nick === 'p5') && !retried.jogadores.some((p) => p.nick === 'p7') && !retried.parcial, 'a player who is throttled then answered is read; one who keeps failing with 500 is skipped');
    check(wr.sleeps.includes(3000) && wr.sleeps.includes(4000), `the waits follow Retry-After, then double (${wr.sleeps.join(', ')})`);

    // a tracker that keeps answering 429 stops the reading early and keeps what was read
    const wt = world([], { throttleFrom: 20 });
    const throttled = await T.collectTop({ fetchFn: wt.fetchFn, catalog: cat, sleep: wt.sleep, clock: wt.clock });
    check(throttled.parcial === true && throttled.motivo === 'throttled' && throttled.jogadores.length >= 20 && throttled.jogadores.length < 1000, `persistent 429 stops the reading and keeps the ${throttled.jogadores.length} players read`);

    // a run past its time limit stops starting new players
    let ticks = 0;
    const wd = world([]);
    const timed = await T.collectTop({ fetchFn: wd.fetchFn, catalog: cat, maxMs: 1000, sleep: wd.sleep, clock: () => (++ticks > 300 ? 1e12 : 0) });
    check(timed.parcial === true && timed.motivo === 'time' && timed.jogadores.length > 0 && timed.jogadores.length < 1000, 'a reading past its time limit is partial and keeps the players already read');

    // incremental reading: a player whose points are unchanged keeps the team read before; nobody else is spared
    const tally = (w, t) => async (url, ...a) => { const r = new URL(url).pathname.split('/').pop(); t[r] = (t[r] || 0) + 1; return w.fetchFn(url, ...a); };
    const at = () => new Date('2026-12-19T13:00:00Z');
    const base = world([], {});
    const first = await T.collectTop({ fetchFn: base.fetchFn, catalog: cat, limit: 30, sleep: base.sleep, clock: base.clock, now: () => new Date('2026-12-19T12:00:00Z') });
    check(first.versao === T.READING_VERSION && first.lidos === 30 && first.reaproveitados === 0 && first.jogadores.every((p) => p.lidoEm === '2026-12-19T12:00:00.000Z'), 'a full reading counts what it read and stamps each player with the time it was read');
    const t1 = {};
    const w6 = world([]);
    const again = await T.collectTop({ fetchFn: tally(w6, t1), catalog: cat, limit: 30, previous: first, sleep: w6.sleep, clock: w6.clock, now: at });
    check(t1.ladder === 1 && !t1.partidas && !t1.partida, `a reading with nothing changed asks only for the ladder (${JSON.stringify(t1)})`);
    check(again.lidos === 0 && again.reaproveitados === 30 && again.jogadores.length === 30 && JSON.stringify(again.jogadores.map((p) => p.time)) === JSON.stringify(first.jogadores.map((p) => p.time)), 'every team is carried over unchanged');
    check(again.jogadores[4].lidoEm === '2026-12-19T12:00:00.000Z' && again.lidoEm === '2026-12-19T13:00:00.000Z', 'a carried player keeps the time of the reading that produced the team, and the reading has its own time');
    const moved = JSON.parse(JSON.stringify(first));
    moved.jogadores[3].pontos += 5;
    const t2 = {};
    const w7 = world([]);
    const one = await T.collectTop({ fetchFn: tally(w7, t2), catalog: cat, limit: 30, previous: moved, sleep: w7.sleep, clock: w7.clock, now: at });
    check(one.lidos === 1 && one.reaproveitados === 29 && t2.partidas === 1 && one.jogadores[3].lidoEm === '2026-12-19T13:00:00.000Z' && one.jogadores[3].pontos === first.jogadores[3].pontos, 'only the player whose points changed is read again, and the points come from the ladder');
    const oldSeason = JSON.parse(JSON.stringify(first));
    oldSeason.semana = '2026-12-06';
    const w8 = world([]);
    check((await T.collectTop({ fetchFn: w8.fetchFn, catalog: cat, limit: 30, previous: oldSeason, sleep: w8.sleep, clock: w8.clock, now: at })).lidos === 30, 'a reading from another season is not reused');
    const newer = JSON.parse(JSON.stringify(first));
    newer.versao = T.READING_VERSION + 1;
    const w9 = world([]);
    check((await T.collectTop({ fetchFn: w9.fetchFn, catalog: cat, limit: 30, previous: newer, sleep: w9.sleep, clock: w9.clock, now: at })).lidos === 30, 'a reading of another version is not reused');
    const old = JSON.parse(JSON.stringify(first));
    delete old.versao;
    delete old.jogadores.forEach((p) => delete p.lidoEm);
    const w10 = world([]);
    const legacy = await T.collectTop({ fetchFn: w10.fetchFn, catalog: cat, limit: 30, previous: old, sleep: w10.sleep, clock: w10.clock, now: at });
    check(legacy.reaproveitados === 30 && legacy.jogadores[0].lidoEm === '2026-12-19T12:00:00.000Z', 'a reading made before versions and per-player times is reused, with the time of the whole reading');
    const web = JSON.parse(JSON.stringify(first));
    web.fonte = 'app';
    const w11 = world([]);
    check((await T.collectTop({ fetchFn: w11.fetchFn, catalog: cat, limit: 30, previous: web, sleep: w11.sleep, clock: w11.clock, now: at })).lidos === 30, 'a reading from another source is not reused');
    for (const bad of [null, {}, { jogadores: 'x' }, { fonte: 'tracker', jogadores: [null, { nick: 'p1' }] }]) {
      const wb = world([]);
      check((await T.collectTop({ fetchFn: wb.fetchFn, catalog: cat, limit: 10, previous: bad, sleep: wb.sleep, clock: wb.clock })).lidos === 10, 'a previous reading that is empty or malformed only means a full reading');
    }

    // a team carried for more than a week is read again, but only the oldest AGE_REFRESH_MAX players per reading
    const wbig = world([], { total: 1000 });
    const big = await T.collectTop({ fetchFn: wbig.fetchFn, catalog: cat, limit: 400, sleep: wbig.sleep, clock: wbig.clock, now: () => new Date('2026-12-01T00:00:00Z') });
    big.jogadores.forEach((p, i) => { p.lidoEm = new Date(Date.UTC(2026, 11, 1) - i * 1000).toISOString(); });
    const t3 = {};
    const wb2 = world([], { total: 1000 });
    const aged = await T.collectTop({ fetchFn: tally(wb2, t3), catalog: cat, limit: 400, previous: big, sleep: wb2.sleep, clock: wb2.clock, now: () => new Date('2026-12-19T00:00:00Z') });
    check(aged.lidos === T.AGE_REFRESH_MAX && aged.reaproveitados === 400 - T.AGE_REFRESH_MAX && t3.partidas === T.AGE_REFRESH_MAX, `expired teams are refreshed ${T.AGE_REFRESH_MAX} at a time (${aged.lidos} read)`);
    check(aged.jogadores[399].lidoEm === '2026-12-19T00:00:00.000Z' && aged.jogadores[0].lidoEm !== '2026-12-19T00:00:00.000Z', 'the oldest teams are the ones refreshed');
    const fresh = JSON.parse(JSON.stringify(first));
    const w12 = world([]);
    check((await T.collectTop({ fetchFn: w12.fetchFn, catalog: cat, limit: 30, previous: fresh, sleep: w12.sleep, clock: w12.clock, now: () => new Date(Date.parse('2026-12-19T12:00:00Z') + T.REUSE_MAX_AGE_MS - 1000) })).lidos === 0, 'a team just under a week old is still carried over');

    // a player the reading cannot refresh keeps the earlier team instead of vanishing
    const failing = JSON.parse(JSON.stringify(first));
    failing.jogadores[7].pontos += 1;
    const wf = world([], { failPlayer: 'p7' });
    const kept = await T.collectTop({ fetchFn: wf.fetchFn, catalog: cat, limit: 30, previous: failing, sleep: wf.sleep, clock: wf.clock, now: at });
    check(kept.jogadores.length === 30 && kept.desatualizados === 1 && kept.jogadores[7].nick === 'p7' && kept.jogadores[7].lidoEm === '2026-12-19T12:00:00.000Z' && kept.lidos === 0, 'a player whose request keeps failing keeps the team read before');
    const stalled = JSON.parse(JSON.stringify(first));
    stalled.jogadores.forEach((p) => { p.pontos += 1; });
    const wst = world([], { throttleFrom: 10 });
    const cut = await T.collectTop({ fetchFn: wst.fetchFn, catalog: cat, limit: 30, previous: stalled, sleep: wst.sleep, clock: wst.clock, now: at });
    check(cut.parcial === true && cut.jogadores.length === 30 && cut.desatualizados > 0 && cut.lidos < 30, `when the tracker throttles, the players not read keep their earlier team (${cut.desatualizados} kept)`);
  } catch (err) {
    console.error(err);
    check(false, `unexpected error: ${err.message}`);
  }
  finish();
});
