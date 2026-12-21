// Exact opponent teams from the game's profiles: reading a profile Pokémon, the store, the merge with the tracker reading, and the
// page reader (passive capture, one request at a time, the game's own screen kept out of it) against a fake socket.
const { app, check, finish } = require('./helpers');
const fs = require('fs');
const os = require('os');
const path = require('path');
const T = require('../src/simulator/tracker');
const P = require('../src/simulator/profiles');
const { simulatorProfilesPage } = require('../src/preload/simulator-frame');

const cat = T.loadCatalog();
const raw = (over = {}) => ({ id: 777, nome: 'Mega Charizard Y', level: 11060, shiny: true, potencia: 2, quality: 1.726, ivs: { hp: 25, atk: 20, def: 22, spAtk: 26, spDef: 21, speed: 19 }, refino: { hp: 3, atk: 4, def: 0, spAtk: 9, spDef: 0, speed: 0 }, tmElemental: 'flying', tmFisico: false, tmAoe: true, nota: 7.796, ...over });

app.whenReady().then(async () => {
  try {
    const e = P.fromGamePokemon(cat, raw());
    check(e && e.especie === 3006 && e.nivel === 11060 && e.shiny && e.potencia === 2 && e.qualidade === 1.726, 'a profile Pokémon is read (species by name, level, shiny, power, quality)');
    check(e.ivs.join() === [25, 20, 22, 26, 21, 19].join() && e.refino.join() === [3, 4, 0, 9, 0, 0].join(), 'the six IVs and the refinement follow the engine order (hp, atk, def, spAtk, spDef, speed)');
    check(e.zmove === 'FLYING' && e.aoe === true && e.fisico === false && e.estimado === false && e.nota === 7.796, 'Z-Move type, AoE, category and note are kept, and the entry is marked exact');
    check(e.uid === 777, 'the game id of the Pokémon (its instance) is kept with the entry');
    const total = P.fromGamePokemon(cat, raw({ ivs: undefined, iv: 119 }));
    check(total.ivs.reduce((a, b) => a + b, 0) === 119 && Math.max(...total.ivs) - Math.min(...total.ivs) <= 1, 'with only the IV total, it is spread evenly');
    check(P.fromGamePokemon(cat, raw({ nome: 'Nope', especieId: undefined })) === null && P.fromGamePokemon(cat, raw({ quality: undefined })) === null && P.fromGamePokemon(cat, null) === null, 'a Pokémon with an unknown species or a missing field is dropped');
    const clamped = P.fromGamePokemon(cat, raw({ quality: 3, potencia: 9, ivs: { hp: 99, atk: 0, def: 5, spAtk: 5, spDef: 5, speed: 5 } }));
    check(clamped.qualidade === 1.8 && clamped.potencia === 5 && clamped.ivs[0] === 32 && clamped.ivs[1] === 1, 'quality, power and IVs are kept inside the game ranges');
    check(P.fromProfile(cat, Array.from({ length: 8 }, () => raw())).length === 5, 'a team has at most five Pokémon');
    check(T.statsOf(cat, e).hp > 0, 'an exact entry works with the engine stat formula');

    // the store and the merge with a tracker reading
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pksimp-'));
    const file = path.join(dir, 'profiles.json');
    let clock = 1_000_000;
    const store = P.createProfileStore({ file, now: () => clock });
    check(store.put('JoaoGotty', [e], 500) && !store.put('x', [], 1), 'a team is stored, an empty one is not');
    store.flush();
    check(P.createProfileStore({ file }).get('joaogotty')?.nick === 'JoaoGotty', 'stored teams survive a restart and the nick is case-insensitive');

    const est = (id, battle) => ({ especie: id, nivel: T.realLevelOf(battle), shiny: true, potencia: 1, qualidade: 1.5, ivs: [28, 28, 28, 28, 28, 28], refino: [0, 0, 0, 0, 0, 0], nota: null, zmove: null, fisico: false, aoe: false, estimado: true });
    const reading = { lidoEm: 'x', jogadores: [
      { posicao: 1, nick: 'joaogotty', pontos: 1, time: [est(3006, T.battleLevel(11060))] },
      { posicao: 2, nick: 'joaogotty2', pontos: 1, time: [est(6, 800)] },
      { posicao: 3, nick: 'other', pontos: 1, time: [est(6, 800)] },
    ] };
    store.put('joaogotty2', [{ ...e, especie: 3003 }], 600); // saved team has a different species than the tracker shows
    let merged = store.merge(reading);
    check(merged.jogadores[0].exato === true && merged.jogadores[0].time[0].estimado === false && merged.jogadores[0].time[0].ivs[1] === 20, 'the same species keeps the exact team');
    check(merged.jogadores[0].time[0].nivel === 11060, 'an unchanged battle level keeps the saved real level');
    check(merged.jogadores[1].exato !== true && merged.jogadores[1].desatualizado === true && merged.jogadores[1].time[0].estimado === true, 'a different team falls back to the tracker estimate and is flagged out of date');
    check(merged.jogadores[2].exato === undefined && merged.jogadores[2].desatualizado === undefined, 'a player never read is left as the tracker shows');
    const grown = store.merge({ jogadores: [{ posicao: 1, nick: 'joaogotty', pontos: 1, time: [est(3006, T.battleLevel(11060) + 30)] }] });
    check(grown.jogadores[0].time[0].nivel > 11060 && grown.jogadores[0].time[0].ivs[1] === 20 && grown.jogadores[0].time[0].qualidade === 1.726, 'a higher tracker level updates only the level');
    check(store.needsRead(merged).join() === 'joaogotty2,other', 'the players to read are the unread and the out of date ones, by position');

    // one Pokémon swapped: the four others stay exact, and only the swapped slot is an estimate
    const saved5 = [3006, 6, 3003, 445, 3149].map((id, i) => ({ ...e, uid: 900 + i, especie: id, nivel: 11060 }));
    store.put('swapper', saved5, 700);
    const swapped = (ids) => ids.map((id) => est(id, T.battleLevel(11060)));
    const sw = store.merge({ lidoEm: 'x', jogadores: [{ posicao: 4, nick: 'swapper', pontos: 1, time: swapped([3006, 6, 3003, 445, 3248]) }] }).jogadores[0];
    check(sw.time.slice(0, 4).every((x) => x.estimado === false) && sw.time[4].estimado === true && sw.exato !== true && sw.desatualizado === true, 'a team with one Pokémon swapped keeps the four others exact and is not called exact');
    check(store.merge({ lidoEm: 'x', jogadores: [{ posicao: 4, nick: 'swapper', pontos: 1, time: swapped([3006, 6, 3003, 445, 3149]) }] }).jogadores[0].exato === true, 'the same team of five is exact');

    // two Pokémon of one species: the same shiny flag is preferred; a saved level above the tracker's is another Pokémon
    store.put('twins', [{ ...e, uid: 1, especie: 6, shiny: false, nivel: 800 }, { ...e, uid: 2, especie: 6, shiny: true, nivel: 1000 }], 700);
    const twins = store.merge({ lidoEm: 'x', jogadores: [{ posicao: 5, nick: 'twins', pontos: 1, time: [{ ...est(6, 1000), shiny: true }, { ...est(6, 800), shiny: false }] }] }).jogadores[0];
    check(twins.time[0].uid === 2 && twins.time[1].uid === 1 && twins.exato === true, 'of two of one species, the shiny one takes the shiny slot and the other takes the other');
    store.put('higher', [{ ...e, especie: 6, nivel: 3000 }], 700);
    const higher = store.merge({ lidoEm: 'x', jogadores: [{ posicao: 6, nick: 'higher', pontos: 1, time: [est(6, 500)] }] }).jogadores[0];
    check(higher.exato === true && higher.time[0].nivel === T.realLevelOf(500) && higher.time[0].uid === e.uid, 'a saved level above the tracker level is still the same Pokémon, and the level follows the tracker');

    // the refresh rules: out of date or older than a week, and not again within six hours
    check(store.refreshDue(merged).length === 0 && store.refreshDue(store.merge({ lidoEm: 'x', jogadores: [{ posicao: 4, nick: 'swapper', pontos: 1, time: swapped([3006, 6, 3003, 445, 3248]) }] })).length === 0, 'a team read a few minutes ago is not read again, even if out of date');
    clock += 6 * 3600 * 1000 + 1000;
    check(store.refreshDue(store.merge({ lidoEm: 'x', jogadores: [{ posicao: 4, nick: 'swapper', pontos: 1, time: swapped([3006, 6, 3003, 445, 3248]) }] })).join() === 'swapper', 'an out-of-date team is read again once six hours have passed');
    check(store.refreshDue(merged).join() === 'joaogotty2', 'the refresh list has the out-of-date team, and not the exact one that is still fresh');
    clock += 8 * 24 * 3600 * 1000;
    check(store.refreshDue(store.merge({ lidoEm: 'x', jogadores: [{ posicao: 1, nick: 'joaogotty', pontos: 1, time: [est(3006, T.battleLevel(11060))] }] })).join() === 'joaogotty', 'an exact team older than a week is read again');

    // the background pass: one profile at a time, 10 s apart, 2 minutes back-off, stops when no account is open or at its limit
    const asked = [];
    const slept = [];
    const seq = ['wait', 'ok', 'backoff', 'ok', 'offline'];
    const pass = await P.runRefreshPass({ nicks: ['a', 'b', 'c'], readExact: async (n) => { asked.push(n); return seq.shift(); }, sleep: async (ms) => { slept.push(ms); } });
    check(asked.join() === 'a,a,b,b,c' && slept.join() === '10000,10000,120000,10000' && pass.reads === 2 && pass.stopped === 'offline', `the pass waits 10 s between reads and 2 minutes after a back-off (${slept.join(', ')})`);
    const capped = [];
    const cap = await P.runRefreshPass({ nicks: ['x', 'y', 'z'], maxReads: 2, readExact: async (n) => { capped.push(n); return 'ok'; }, sleep: async () => {} });
    check(capped.join() === 'x,y' && cap.reads === 2 && cap.stopped === 'limit', 'a pass reads at most its limit of players');
    clock += 8 * 24 * 3600 * 1000;
    check(store.needsRead(merged).join() === 'joaogotty,joaogotty2,other', 'a team read more than a week ago is read again');

    // the page reader, with a fake socket
    const sent = [];
    class FakeSocket {
      constructor(url) { this.url = url; this.readyState = 1; this.listeners = []; FakeSocket.last = this; }
      addEventListener(t, f) { if (t === 'message') this.listeners.push(f); }
      send(d) { sent.push(d); }
      emit(obj) {
        let stopped = false;
        const ev = { data: typeof obj === 'string' ? obj : JSON.stringify(obj), stopImmediatePropagation() { stopped = true; } };
        for (const f of this.listeners) { if (stopped) break; f(ev); }
        return stopped;
      }
    }
    const win = { top: null, WebSocket: FakeSocket };
    win.top = win;
    global.window = win;
    global.location = { href: 'https://pokeidle.io/', host: 'pokeidle.io', hostname: 'pokeidle.io' };
    simulatorProfilesPage({ minGapMs: 0 });
    const R = win.__pkSimProfiles;
    new win.WebSocket('wss://pokeidle.io/ws');
    const sock = FakeSocket.last;
    check(!!R && R.status().connected, 'the reader installs itself and sees the game socket');
    check(sock.emit({ t: 'perfil', perfil: { nick: 'Zed', pvpTime: [raw()] } }) === false && R.drain().length === 1 && R.drain().length === 0, 'a profile the player opens is captured and left to the game; draining empties the queue');
    check(sock.emit({ t: 'perfil', perfil: { nick: 'NoTeam', vitrine: [] } }) === false && R.drain().length === 0, 'a profile without a PvP team is ignored');
    check(sock.emit({ t: 'perfil.sobre', nick: 'Zed' }) === false && R.drain().length === 0, 'other profile messages are ignored');
    check(R.request('Zed') === 'sent' && sent.at(-1) === '{"t":"ranking.perfil","nick":"Zed"}', 'a request sends the same message the game sends');
    check(R.request('Other') === 'wait', 'a second request waits for the answer to the first');
    check(sock.emit({ t: 'perfil', perfil: { nick: 'zed', pvpTime: [raw()] } }) === true && R.drain()[0].nick === 'zed', 'the answer to our own request is kept away from the game screen');
    check(R.request('Other') === 'sent', 'after the answer the next request goes out');
    sock.emit('{"t":"erro","msg":"x"}');
    check(R.request('Third') === 'backoff' && R.status().backoff > 0, 'an error right after a request makes the reader back off');
    check(R.request('') === 'offline' && R.request('x'.repeat(40)) === 'offline', 'an empty or very long nick is refused');
    sock.readyState = 3;
    check(R.status().connected === false, 'a closed socket is reported');
  } catch (err) {
    console.error(err);
    check(false, `unexpected error: ${err.message}`);
  }
  finish();
});
