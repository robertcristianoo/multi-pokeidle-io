// Shiny and capture events of the phone notifier: what a `batalha` message means, one message per shiny, and the capture
// summary (counted per account, sent every N minutes, only when something was caught). No network, no windows.
const { app, check, finish } = require('./helpers');
require('../src/i18n').setLang('pt-BR');
const { createGameEvents, readBattle } = require('../src/notifier-events');

const frame = (...ev) => JSON.stringify({ t: 'batalha', ev });
const bola = (extra = {}) => ({ k: 'bola', ballId: 4, slot: 7, sucesso: false, chance: 0.009, shiny: false, ...extra });

app.whenReady().then(async () => {
  try {
    // ---- reading one message ----
    check(readBattle({ t: 'batalha', ev: [bola()] }).shiny === null && readBattle({ t: 'batalha', ev: [bola()] }).captured === 0, 'a normal throw: no shiny, no capture');
    let r = readBattle({ t: 'batalha', ev: [bola({ shiny: true }), { k: 'fugiu', nome: 'Heavy Piloswine', level: 150, shiny: true }] });
    check(r.shiny === null, 'a shiny that escaped is not reported (real frame shape)');
    r = readBattle({ t: 'batalha', ev: [bola({ shiny: true })] });
    check(r.shiny === null, 'a shiny only seen at a throw (not caught) is not reported');
    r = readBattle({ t: 'batalha', ev: [bola({ shiny: true, sucesso: true }), { k: 'capturado', pokemon: { id: 9, nome: 'Charizard', shiny: true } }] });
    check(r.shiny && r.shiny.name === 'Charizard' && r.captured === 1, 'a shiny that was caught: one shiny, one capture');
    r = readBattle({ t: 'batalha', ev: [{ k: 'capturado', nome: 'Pikachu', shiny: true }] });
    check(r.shiny?.name === 'Pikachu', 'the shiny flag on the capture itself also counts');
    r = readBattle({ t: 'batalha', ev: [{ k: 'capturado', nome: 'Pikachu' }, { k: 'capturado', nome: 'Eevee' }] });
    check(r.captured === 2 && r.shiny === null, 'two plain captures in one message');
    check(readBattle(null).captured === 0 && readBattle({ t: 'estado' }).shiny === null && readBattle({ t: 'batalha', ev: [null, 5, {}] }).captured === 0, 'garbage never throws');

    // ---- the listener ----
    const sent = [];
    let clock = 0;
    let on = { shiny: true, capture: true };
    let minutes = 30;
    const g = createGameEvents({ emit: (e) => sent.push(e), wants: (type) => !!on[type], digestMinutes: () => minutes, label: (id) => `Conta ${id}`, now: () => clock, timers: false });

    g.onFrame(2, null, frame(bola({ shiny: true, sucesso: true }), { k: 'capturado', pokemon: { nome: 'Charizard', shiny: true } }));
    check(sent.length === 1 && sent[0].type === 'shiny' && sent[0].acc === 2 && /Charizard/.test(sent[0].title) && /capturado/i.test(sent[0].title) && sent[0].text === 'Conta 2', 'a caught shiny: ONE message with the name and the account');
    g.onFrame(3, null, frame(bola({ shiny: true }), { k: 'fugiu', nome: 'Gengar', shiny: true }));
    check(sent.length === 1, 'a shiny that escaped sends nothing');
    g.onFrame(1, null, frame({ k: 'capturado', shiny: true }));
    check(sent.length === 2 && sent[1].title.includes('um Pokémon'), 'with no name it falls back to a generic word');
    check(!g.onFrame(1, null, 'not json') && !g.onFrame(1, null, JSON.stringify({ t: 'estado' })) && sent.length === 2, 'other messages are ignored');

    // ---- the capture summary ----
    g.flush(); // the shiny captures above were counted too (a caught shiny is a capture): start this part clean
    sent.length = 0;
    g.onFrame(1, null, frame({ k: 'capturado', nome: 'A' }));
    g.onFrame(1, null, frame({ k: 'capturado', nome: 'B' }, { k: 'capturado', nome: 'C' }));
    g.onFrame(2, null, frame({ k: 'capturado', nome: 'D' }));
    check(sent.length === 0, 'captures are never sent one by one');
    clock = 10 * 60000; g.tick();
    check(sent.length === 0, 'and not before the interval is over');
    clock = 30 * 60000; g.tick();
    const byAcc = Object.fromEntries(sent.map((e) => [e.acc, e]));
    check(sent.length === 2 && sent.every((e) => e.type === 'capture') && /3 capturados/.test(byAcc[1].title) && /1 capturados/.test(byAcc[2].title) && /30 min/.test(byAcc[1].text), 'one summary per account at the interval, with the count');
    sent.length = 0;
    clock = 60 * 60000; g.tick();
    check(sent.length === 0, 'a period with no captures sends nothing');
    minutes = 10;
    g.onFrame(1, null, frame({ k: 'capturado', nome: 'E' }));
    clock = 69 * 60000; g.tick();
    check(sent.length === 0, 'the interval chosen by the player is respected');
    clock = 70 * 60000; g.tick();
    check(sent.length === 1 && /1 capturados/.test(sent[0].title) && /10 min/.test(sent[0].text), 'and a shorter one sends sooner');

    // ---- each event on its own, and nothing parsed while both are off ----
    sent.length = 0;
    on = { shiny: false, capture: true };
    g.onFrame(1, null, frame(bola({ shiny: true, sucesso: true }), { k: 'capturado', nome: 'X', shiny: true }));
    check(sent.length === 0, 'shiny off: no shiny message');
    clock = 100 * 60000; g.tick();
    check(sent.length === 1 && sent[0].type === 'capture', 'but the capture was still counted');
    sent.length = 0;
    on = { shiny: true, capture: false };
    g.onFrame(1, null, frame({ k: 'capturado', nome: 'Y' }));
    clock = 200 * 60000; g.tick();
    check(sent.length === 0, 'capture summary off: nothing is counted or sent');
    on = { shiny: false, capture: false };
    g.onFrame(1, null, frame(bola({ shiny: true }), { k: 'fugiu', shiny: true }));
    check(sent.length === 0, 'both off: nothing is sent');
  } catch (err) {
    console.error(err);
    check(false, `unexpected error: ${err.message}`);
  }
  finish();
});
