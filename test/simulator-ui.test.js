// PvP simulator window, "Your team" column: the tracker's estimate when no account is open, the exact team read from the game when
// one is (automatically on load, or with the retry button), a nick with no match, and two loads at once. The tracker is a fake
// fetch and the game account a fake socket reader: no network and no real account.
const { app, check, finish, waitFor, sleep, literal } = require('./helpers');
require('../src/i18n').setLang('pt-BR'); // the texts checked here are in Portuguese
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSimulator } = require('../src/simulator');
const { createProfileStore } = require('../src/simulator/profiles');
const AREA = require('../src/i18n/areas/simulator');
const PT = AREA['pt-BR'];

// one Pokémon of a game profile, as the game sends it (the same shape the profile reader is tested with)
const RAW = { id: 777, nome: 'Mega Charizard Y', level: 11060, shiny: true, potencia: 2, quality: 1.726, ivs: { hp: 25, atk: 20, def: 22, spAtk: 26, spDef: 21, speed: 19 }, refino: { hp: 3, atk: 4, def: 0, spAtk: 9, spDef: 0, speed: 0 }, tmElemental: 'flying', tmFisico: false, tmAoe: true, nota: 7.796 };

// the tracker: the latest match of any nick has one estimated Pokémon; 'Ghost' has no match; 'Slow' answers late
const fetchedRoutes = [];
async function fakeTracker(url) {
  const u = new URL(url);
  const route = u.pathname.split('/').pop();
  const nick = u.searchParams.get('nick');
  fetchedRoutes.push(`${route}:${nick}`);
  const ok = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
  if (route === 'partidas') {
    if (nick === 'Ghost') return ok({ partidas: [] });
    if (nick === 'Slow') await sleep(600);
    return ok({ partidas: [{ em: '2026-12-19T00:00:00Z' }] });
  }
  if (route === 'partida') return ok({ eu: { pks: [{ id: 3006, nivel: 700, shiny: 0, hp: 40000 }] } });
  throw new Error(`the test has no answer for ${url}`);
}

// the game account: a page of the deck with its profile reader open. Each request is answered at once with the same team.
const account = { requests: [], queue: [] };
const slot = { view: { webContents: { isDestroyed: () => false, executeJavaScript: async (code) => {
  if (code.includes('drain')) return account.queue.splice(0);
  const m = /request\(("(?:[^"\\]|\\.)*")\)/.exec(code);
  if (m) {
    const nick = JSON.parse(m[1]);
    account.requests.push(nick);
    account.queue.push({ nick, at: Date.now(), team: [RAW] });
    return 'sent';
  }
  return null;
} } } };

app.whenReady().then(async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = fakeTracker; // the tracker module reads the global fetch when it is called
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pksimui-'));
  const slots = []; // no account open at first
  const sim = createSimulator({
    getSlots: () => slots,
    store: createProfileStore({ file: path.join(dir, 'profiles.json') }),
    sampleFile: path.join(dir, 'sample.json'),
    opponents: { stale: () => false, body: () => null, refresh: async () => false },
  });
  try {
    await sim.show();
    const win = sim.win();
    const run = (code) => win.webContents.executeJavaScript(code);
    check(await waitFor(() => run('!!document.getElementById("mine-form") && !!window.sim && !!window.SimUnits'), 8000), 'the page is loaded with its bridge');

    const send = (nick) => run(`(() => { document.getElementById('mine-nick').value = ${literal(nick)}; document.getElementById('mine-form').requestSubmit(); })()`);
    const retry = () => run('document.getElementById("mine-read").click()');
    const state = () => run(`(() => ({
      nick: document.querySelector('#mine-team .teamhead b')?.textContent ?? null,
      tag: document.querySelector('#mine-team .tag')?.className ?? null,
      msg: document.getElementById('mine-msg').textContent,
      readHidden: document.getElementById('mine-read').hidden,
      busy: document.getElementById('mine-load').disabled,
      cards: document.querySelectorAll('#mine-team .pk:not(.slot)').length,
    }))()`);
    const settled = (nick, tag) => waitFor(async () => { const s = await state(); return s.nick === nick && s.tag === tag && !s.busy; }, 8000);

    // 1. no account open: the estimate, the offline message and the retry button
    await send('Amy');
    check(await settled('Amy', 'tag warn'), 'with no account open the nick loads the tracker estimate');
    let s = await state();
    check(s.msg === PT['sim.ui.read.offline'] && s.readHidden === false, 'the estimate says that an account is needed, and the retry button is shown');
    check(s.cards === 1, 'the estimated team has its Pokémon on the screen');

    // 2. the retry button, with an account open: the real team replaces the estimate and the button goes away
    slots.push(slot);
    await retry();
    check(await settled('Amy', 'tag ok'), 'the retry button asks the open account and the team becomes exact');
    s = await state();
    check(s.readHidden === true && s.msg === PT['sim.ui.read.ok'] && s.cards === 1, 'after the exact read the retry button is hidden and the team has one Pokémon');
    const exact = await run('window.sim.lookup("Amy")');
    const pk = exact.entries && exact.entries[0];
    check(exact.source === 'exact' && pk && pk.qualidade === 1.726 && pk.potencia === 2 && pk.nivel === 11060 && pk.shiny === true, 'the exact team has the profile quality, power, level and shiny flag');
    check(pk && pk.ivs.join() === [25, 20, 22, 26, 21, 19].join(), 'the exact team has the six IVs of the profile');
    const card = await run("(() => { const c = document.querySelector('#mine-team .pk'); const r = c && c.querySelector('.rng'); return c && r ? [c.querySelector('.pkname').textContent, r.textContent, r.title] : null; })()");
    check(card && card[0] === '✨ ' + PT['sim.ui.shiny'] + ' Mega Charizard Y +16', 'a shiny shows the sparkle, the word Shiny and the total refine like the game writes it');
    check(card && card[1] === PT['sim.ui.ranged'].replace('{n}', '4') && card[2] === PT['sim.ui.ranged.tip'].replace('{n}', '4'), 'the card says whether the Pokémon is melee or ranged, with the range');
    check(account.requests.join() === 'Amy', 'the retry asked the game for exactly that nick');

    // 3. a new nick with an account open: the exact read happens on load, without the button
    await send('Bo');
    check(await settled('Bo', 'tag ok'), 'with an account open a new nick is read exactly on load');
    s = await state();
    check(s.readHidden === true && account.requests.join() === 'Amy,Bo', 'the automatic read sent one request for the new nick and hid the button');

    // 4. a nick with no match clears the team that was on the screen
    await send('Ghost');
    check(await waitFor(async () => (await state()).msg === PT['sim.ui.notFound'], 8000), 'a nick with no match shows the not-found message');
    s = await state();
    check(s.nick === null && s.cards === 0 && s.readHidden === true, 'the team of the previous nick is gone, not left under the new message');

    // 5. two loads at once: the late answer of the first one must not replace the second
    await send('Slow');
    await send('Bo');
    check(await settled('Bo', 'tag ok'), 'the second load shows its team');
    await sleep(1200); // the late 'Slow' answer arrives meanwhile
    s = await state();
    check(s.nick === 'Bo' && s.tag === 'tag ok' && s.busy === false, 'the late answer of the first load is dropped and the loading buttons are free again');

    // 6. the accessible names of the controls come from the translations
    const names = await run(`({
      nick: document.getElementById('mine-nick').getAttribute('aria-label'),
      opp: document.getElementById('opp-search').getAttribute('aria-label'),
      board: document.getElementById('board').getAttribute('aria-label'),
      precision: document.getElementById('precision').getAttribute('aria-label'),
    })`);
    check(names.nick === PT['sim.ui.nickPh'] && names.opp === PT['sim.ui.opp'] && names.board === PT['sim.ui.board'] && names.precision === PT['sim.ui.precision'], 'the aria labels of the inputs, board and precision come from the translations');

    // 7. every text key the deck uses exists in the three languages
    const deck = path.join(__dirname, '..', 'src', 'simulator', 'web', 'deck');
    const code = fs.readFileSync(path.join(deck, 'app.js'), 'utf8');
    const html = fs.readFileSync(path.join(deck, 'index.html'), 'utf8');
    const keys = new Set([
      ...[...code.matchAll(/['"`](sim\.ui\.[\w.]+)['"`]/g)].map((m) => m[1]),
      ...[...html.matchAll(/data-i18n(?:-title|-placeholder|-html)?="([^"]+)"/g)].map((m) => m[1]),
      'sim.ui.read.offline', 'sim.ui.read.wait', 'sim.ui.read.backoff', 'sim.ui.read.timeout', // built from a template in app.js
    ]);
    const missing = [];
    for (const k of keys) for (const lang of ['en', 'pt-BR', 'es']) if (typeof AREA[lang][k] !== 'string' || !AREA[lang][k]) missing.push(`${lang}:${k}`);
    check(missing.length === 0, `every text key of the deck exists in en, pt-BR and es (${missing.join(', ') || 'all found'})`);
  } catch (err) {
    console.error(err);
    check(false, `unexpected error: ${err.message}`);
  }
  globalThis.fetch = realFetch;
  sim.close();
  fs.rmSync(dir, { recursive: true, force: true });
  finish();
});
