// PvP simulator: passive chips, the rules dialog and loading a fight pasted from the tracker. The tracker is a fake fetch.
const { app, check, finish, waitFor } = require('./helpers');
require('../src/i18n').setLang('pt-BR'); // the texts checked here are in Portuguese
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSimulator } = require('../src/simulator');
const { createProfileStore } = require('../src/simulator/profiles');
const match = require('../src/simulator/match');
const tracker = require('../src/simulator/tracker');
const AREA = require('../src/i18n/areas/simulator');
const PT = AREA['pt-BR'];

// ---- pure parts: what the pasted text means
check(JSON.stringify(match.parseInput('https://pokeidle.io/tracker/j/Apze%20X?x=1')) === '{"nick":"Apze X","opponent":null}', 'a tracker link gives the player nick');
check(JSON.stringify(match.parseInput('Apze')) === '{"nick":"Apze","opponent":null}', 'a single word is a nick');
check(JSON.stringify(match.parseInput('APZE DANO RECEBIDO ABATES\n1\nBENZAQUEN DAMAGE TAKEN KOS')) === '{"nick":"APZE","opponent":"BENZAQUEN"}', 'the two team headers of a fight give both players');
check(JSON.stringify(match.parseInput('Apze entra no tabuleiro com ✨Mega Charizard Y 0:01 Rival enters the board with Empoleon')) === '{"nick":"Apze","opponent":"Rival"}', 'the turn-by-turn log gives both players');
check(match.parseInput('texto qualquer com espaços') === null && match.parseInput('   ') === null && match.parseInput(null) === null, 'text that is no link, nick or fight gives nothing');

const detail = (nick, other) => ({
  em: '2026-12-19T00:00:00Z', venci: true, duracaoMs: 63000,
  eu: { nick, pks: [{ id: 76, nivel: 900, shiny: 0, hp: 90000 }] },
  ele: { nick: other, pks: [{ id: 3009, nivel: 1000, shiny: 1, hp: 140000 }] },
  tabelaGolpes: [{ nome: 'Z-Move WATER', tipo: 'WATER' }],
  golpes: [[1000, 1, 0, 0, 0, 100, 100, 100]], // the opponent's first Pokémon used its Z-Move
});
const asked = [];
async function fakeTracker(url) {
  const u = new URL(url);
  const route = u.pathname.split('/').pop();
  const nick = u.searchParams.get('nick');
  asked.push(`${route}:${nick}`);
  const ok = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
  if (route === 'partidas') {
    if (nick === 'Ghost') return ok({ partidas: [] });
    return ok({ partidas: [{ em: '2026-12-19T00:10:00Z', oponente: { nick: 'Other' } }, { em: '2026-12-19T00:00:00Z', oponente: { nick: 'Rival' } }] });
  }
  if (route === 'partida') return ok(detail('Amy', u.searchParams.get('em').includes('00:10') ? 'Other' : 'Rival'));
  throw new Error(`the test has no answer for ${url}`);
}

app.whenReady().then(async () => {
  const catalog = tracker.loadCatalog();
  const m = await match.collectMatch({ fetchFn: fakeTracker, catalog, nick: 'Amy', opponent: 'rival' });
  check(m && m.opp.nick === 'Rival' && m.em === '2026-12-19T00:00:00Z', 'the opponent named in the text picks that match, case apart');
  check(m.mine.entries[0].zmove === null && m.opp.entries[0].zmove === 'WATER', 'each side keeps the Z-Move type it used in the fight, and a Pokémon that used none stays unknown (null)');
  check((await match.collectMatch({ fetchFn: fakeTracker, catalog, nick: 'Amy' })).opp.nick === 'Other', 'with no opponent named the latest match is used');
  check((await match.collectMatch({ fetchFn: fakeTracker, catalog, nick: 'Ghost' })) === null, 'a player with no match gives nothing');

  const realFetch = globalThis.fetch;
  globalThis.fetch = fakeTracker;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pksimx-'));
  const calls = [];
  const sim = createSimulator({
    openCafe: () => calls.push('cafe'),
    setLang: (code) => calls.push('lang:' + code),
    getSlots: () => [],
    store: createProfileStore({ file: path.join(dir, 'profiles.json') }),
    sampleFile: path.join(dir, 'sample.json'),
    opponents: { stale: () => false, body: () => null, refresh: async () => false },
  });
  try {
    await sim.show();
    const win = sim.win();
    const run = (code) => win.webContents.executeJavaScript(code);
    check(await waitFor(() => run('!!window.SimPassives && !!document.getElementById("rules")'), 8000), 'the page has the passives and the two dialogs');
    await run('window.SimTutorial.close()'); // the first-visit tour is not what is tested here

    // the language flags and the Cafézin button of the header
    check((await run('document.querySelectorAll("#langs button[data-lang]").length')) === 3, 'the header has the three language flags');
    check((await run('document.querySelector("#langs button[aria-pressed=true]").dataset.lang')) === (await run('window.lang')), 'the flag of the current language is marked as pressed');
    await run('document.querySelector("#langs button[data-lang=es]").click()');
    check(await waitFor(() => calls.includes('lang:es'), 4000), 'a flag asks the app to change its language');
    check((await run('document.getElementById("cafe-btn").hidden')) === false, 'inside the deck the Cafézin button is shown');
    await run('document.getElementById("cafe-btn").click()');
    check(await waitFor(() => calls.includes('cafe'), 4000), 'the Cafézin button opens the PIX window of the deck');

    // rules: ten sections and the 18 passives, then closed again
    await run('document.getElementById("rules-btn").click()');
    check(await run('document.getElementById("rules").open'), 'the rules button opens the dialog');
    const r = await run('({ sections: document.querySelectorAll("#rules-body .rule").length, passives: document.querySelectorAll("#rules-body .prow").length, first: document.querySelector("#rules-body h3").textContent })');
    check(r.sections === 10 && r.passives === 18 && r.first === PT['sim.rules.board.t'], `the rules have 10 sections and the 18 passives (${JSON.stringify(r)})`);
    await run('document.getElementById("rules-close").click()');
    check(!(await run('document.getElementById("rules").open')), 'the close button closes the rules');

    // paste a fight: both teams, the passive chip of the Golem, the winner message
    await run('document.getElementById("paste-btn").click()');
    check(await run('document.getElementById("paste").open'), 'the paste button opens the dialog');
    await run('document.getElementById("paste-load").click()');
    check((await run('document.getElementById("paste-msg").textContent')) === PT['sim.paste.empty'], 'loading with nothing pasted asks for something');
    await run('(() => { document.getElementById("paste-text").value = "AMY DANO RECEBIDO ABATES\\n1\\nRIVAL DANO RECEBIDO ABATES"; document.getElementById("paste-load").click(); })()');
    check(await waitFor(() => run('!document.getElementById("paste").open'), 8000), 'a good paste closes the dialog');
    const s = await run(`({ mine: document.querySelector('#mine-team .teamhead b')?.textContent, opp: document.getElementById('opp-name').textContent, board: document.querySelectorAll('#board img').length, chip: document.querySelector('#mine-team .pchip')?.textContent, tip: document.querySelector('#mine-team .pchip')?.title, msg: document.getElementById('sim-msg').textContent })`);
    check(s.mine === 'Amy' && s.opp.startsWith('Rival') && s.board === 2, `both teams are loaded on the board (${JSON.stringify([s.mine, s.opp, s.board])})`);
    check(s.chip === 'Rocky Helmet' && s.tip.includes(PT['rocky_helmet'] || PT['sim.passive.rocky_helmet']), 'the Golem shows its passive with what it does');
    check(s.msg === PT['sim.paste.ok'].replace('{a}', 'Amy').replace('{b}', 'Rival').replace('{winner}', 'Amy').replace('{time}', '1m03s'), `the message says who won and how long it took (${s.msg})`);
    await run('document.getElementById("paste-btn").click()');
    await run('(() => { document.getElementById("paste-text").value = "Ghost"; document.getElementById("paste-load").click(); })()');
    check(await waitFor(async () => (await run('document.getElementById("paste-msg").textContent')) === PT['sim.paste.notFound'], 8000), 'a player with no match shows the not-found message');

    // every key the new parts use exists in the three languages
    const deck = path.join(__dirname, '..', 'src', 'simulator', 'web', 'deck');
    const code = ['app.js', 'index.html'].map((f) => fs.readFileSync(path.join(deck, f), 'utf8')).join('\n');
    const keys = new Set([...code.matchAll(/['"`](sim\.(?:rules|paste|passive)\.[\w.]+)['"`]/g)].map((x) => x[1]), ...[...code.matchAll(/data-i18n(?:-title|-placeholder)?="(sim\.(?:rules|paste)[^"]+)"/g)].map((x) => x[1]));
    for (const k of ['board', 'range', 'clock', 'target', 'move', 'damage', 'level', 'end', 'passives', 'data']) { keys.add(`sim.rules.${k}.t`); keys.add(`sim.rules.${k}.b`); }
    for (const p of ['rocky_helmet', 'rain_dance', 'swarm', 'intimidate', 'iron_defense', 'burn', 'poison', 'freeze', 'paralyze', 'leech_seed', 'dig', 'confusion', 'fear', 'rock_smash', 'whirlwind', 'assurance', 'charm', 'recover']) keys.add('sim.passive.' + p);
    for (const w of ['start', 'cycle', 'heal']) keys.add('sim.passive.when.' + w);
    for (const k of ['empty', 'notFound', 'net', 'ok', 'loading']) keys.add('sim.paste.' + k);
    const missing = [];
    for (const k of keys) for (const lang of ['en', 'pt-BR', 'es']) if (typeof AREA[lang][k] !== 'string' || !AREA[lang][k]) missing.push(`${lang}:${k}`);
    check(missing.length === 0, `every text key exists in en, pt-BR and es (${missing.join(', ') || keys.size + ' keys'})`);
  } catch (err) {
    console.error(err);
    check(false, `unexpected error: ${err.message}`);
  }
  globalThis.fetch = realFetch;
  sim.close();
  finish();
});
