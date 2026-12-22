// PvP simulator window: "Myself" (the open accounts of the deck) and keeping the work across a reload (a language change).
// The tracker is a fake fetch and the accounts are fake slots whose pages answer nothing: no network and no game account.
const { app, check, finish, waitFor, sleep } = require('./helpers');
require('../src/i18n').setLang('pt-BR');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSimulator } = require('../src/simulator');
const { createProfileStore } = require('../src/simulator/profiles');
const AREA = require('../src/i18n/areas/simulator');
const PT = AREA['pt-BR'];

// strong enough that the squares decide the fight (checked in the engine: the back row loses, the automatic squares win)
const rival = (id, level, zmove) => ({ especie: id, nivel: level, shiny: true, potencia: 4, qualidade: 1.8, ivs: [28, 28, 28, 28, 28, 28], refino: [0, 0, 0, 0, 0, 0], nota: null, zmove, fisico: false, aoe: false, estimado: true });
const RIVAL = { posicao: 1, nick: 'Rival', pontos: 9000, time: [rival(3009, 2400, 'WATER'), rival(3006, 2400, 'FIRE'), rival(395, 2400, 'WATER')] };

// 24 more teams, weaker than the Rival, so a range of 25 has blocks of ten positions
const PLAYERS = [RIVAL, ...Array.from({ length: 24 }, (_, i) => ({ posicao: i + 2, nick: `Other${i + 2}`, pontos: 8000 - i, time: [rival(3009, 600 + 10 * i, 'WATER'), rival(395, 600, 'WATER')] }))];

async function fakeTracker(url) {
  const route = new URL(url).pathname.split('/').pop();
  const ok = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
  if (route === 'partidas') return ok({ partidas: [{ em: '2026-12-19T00:00:00Z' }] });
  if (route === 'partida') return ok({ eu: { pks: [{ id: 3006, nivel: 900, shiny: 0, hp: 150000 }, { id: 3009, nivel: 900, shiny: 0, hp: 150000 }, { id: 395, nivel: 700, shiny: 0, hp: 110000 }] } });
  throw new Error(`the test has no answer for ${url}`);
}

// far stronger than any team the fake tracker gives: no position can win against it
PLAYERS.push({ posicao: 26, nick: 'Titan', pontos: 99999, time: [rival(3009, 40000, 'WATER'), rival(3006, 40000, 'FIRE'), rival(395, 40000, 'WATER')] });
const slot = (id) => ({ id, view: { webContents: { isDestroyed: () => false, executeJavaScript: async () => [] } } });
const NICKS = { 1: 'Mia', 2: 'Zed', 3: 'mia', 4: null }; // one duplicate (other case) and one account whose name is not known yet

app.whenReady().then(async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = fakeTracker;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pksimses-'));
  const sim = createSimulator({
    getSlots: () => [slot(1), slot(2), slot(3), slot(4)],
    getAccountNick: (id) => NICKS[id] ?? null,
    store: createProfileStore({ file: path.join(dir, 'profiles.json') }),
    sampleFile: path.join(dir, 'sample.json'),
    opponents: { stale: () => false, body: () => JSON.stringify({ lidoEm: new Date().toISOString(), jogadores: PLAYERS }), refresh: async () => false },
  });
  try {
    await sim.show();
    const win = sim.win();
    const run = (code) => win.webContents.executeJavaScript(code);
    const loaded = () => run('document.readyState === "complete" && !!window.SimTutorial && !!document.getElementById("me-chips")');
    check(await waitFor(loaded, 8000), 'the page loads');
    await run('window.SimTutorial.close()');

    // 1. Myself: one chip per known player name among the open accounts
    check(await waitFor(() => run('!document.getElementById("me-row").hidden'), 6000), 'inside the deck the Myself row appears when an account has a known name');
    const chips = await run('[...document.querySelectorAll("#me-chips .mechip")].map((b) => b.textContent).join()');
    check(chips === 'Mia,Zed', `one chip per distinct player name, none for an unknown one (${chips})`);
    check((await run('document.getElementById("me-label").textContent')) === PT['sim.ui.me.pick'], 'with several accounts the row asks to pick the account');
    await run('document.querySelector("#me-chips .mechip").click()');
    check(await waitFor(() => run('document.querySelectorAll("#mine-team .pk:not(.slot)").length === 3'), 8000), 'a chip loads that player\'s team');
    check((await run('document.getElementById("mine-nick").value')) === 'Mia' && (await run('document.querySelector("#me-chips .mechip.on").textContent')) === 'Mia', 'the field shows the name and the chip is marked');

    // 2. a simulation, then a language change keeps everything
    await run(`(() => { const s = document.getElementById('opp-search'); s.focus(); s.value = 'riv'; s.dispatchEvent(new Event('input')); })()`);
    await run(`document.querySelector('#opp-list li').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
    await run('document.getElementById("simulate").click()');
    check(await waitFor(() => run('!document.getElementById("out").hidden'), 60000), 'the simulation shows its result');
    const before = await run('JSON.stringify({ pct: document.getElementById("win-pct").textContent, mine: document.querySelectorAll("#mine-team .pk").length, opp: document.getElementById("opp-name").textContent, tab: document.querySelector("#tabbar button.on").dataset.tab, perPk: document.querySelectorAll("#per-pk .stat").length })');
    await run('document.querySelector("#tabbar button[data-tab=res]").click()');
    const url = win.webContents.getURL();
    await win.webContents.loadURL(url.replace(/lang=[^&]+/, 'lang=es')); // what the app does when the language changes
    check(await waitFor(() => run('window.lang === "es" && !document.getElementById("out").hidden'), 12000), 'after the language change the page is in Spanish and the result is still there');
    const after = JSON.parse(await run('JSON.stringify({ pct: document.getElementById("win-pct").textContent, mine: document.querySelectorAll("#mine-team .pk").length, opp: document.getElementById("opp-name").textContent, tab: document.querySelector("#tabbar button.on").dataset.tab, perPk: document.querySelectorAll("#per-pk .stat").length })'));
    const b = JSON.parse(before);
    check(after.pct === b.pct && after.mine === b.mine && after.opp.split(' ')[0] === b.opp.split(' ')[0] && after.perPk === b.perPk, `the teams, the opponent and the numbers are the same (${JSON.stringify(after)})`);
    check(after.tab === 'res', 'the tab that was open stays open');
    check((await run('document.getElementById("sim-msg").textContent')) === '' && (await run('document.querySelector("#st-3 em").textContent')).length > 0, 'the stepper still shows the three steps');
    check((await run('document.getElementById("simulate").textContent')) === AREA.es['sim.ui.simulate'], 'the texts follow the new language');
    check((await run('document.querySelectorAll("#me-chips .mechip").length')) === 2, 'the Myself row is back after the reload');
    // 3. nothing can win: the Best position tab says so instead of repeating the current formation
    await win.webContents.loadURL(url.replace(/lang=[^&]+/, 'lang=pt-BR'));
    check(await waitFor(() => run('window.lang === "pt-BR" && !!document.getElementById("pos-hopeless")'), 8000), 'back in Portuguese');
    // the players come from the main process after the reload: type again until the list has the match
    await waitFor(() => run(`(() => { const s = document.getElementById('opp-search'); s.click(); s.value = 'titan'; s.dispatchEvent(new Event('input')); return !!document.querySelector('#opp-list li'); })()`), 8000);
    await run(`document.querySelector('#opp-list li').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
    check((await run('document.getElementById("opp-name").textContent')).startsWith('Titan'), 'the very strong opponent is chosen');
    await run('document.getElementById("best").click()');
    check(await waitFor(async () => (await run('document.getElementById("best").textContent')) === PT['sim.ui.best'] && (await run('!document.getElementById("pos-hopeless").hidden')), 240000), 'the search ends and the tab shows the "nothing wins" message');
    check(await run('document.getElementById("positions").hidden && document.querySelectorAll("#pos-cards .poscard").length === 0 && !document.getElementById("pane-pos").hidden'), 'the current formation is not repeated as a card');
    check((await run('document.querySelector("#pos-hopeless b").textContent')) === PT['sim.ui.pos.hopeless.title'] && (await run('document.getElementById("best-msg").textContent')) === '', 'the message is the one of the tab and the line under the buttons is empty');
    await run('document.getElementById("pos-to-weak").click()');
    check((await run('document.querySelector("#tabbar button.on").dataset.tab')) === 'weak' && !(await run('document.getElementById("weak").hidden')), 'See the weaknesses takes you to the Weaknesses tab');
    await win.webContents.loadURL(url.replace(/lang=[^&]+/, 'lang=es'));
    check(await waitFor(() => run('window.lang === "es" && !!document.getElementById("pos-hopeless")'), 8000), 'in Spanish');
    await run('document.querySelector("#tabbar button[data-tab=pos]").click()');
    check((await run('document.querySelector("#pos-hopeless b").textContent')) === AREA.es['sim.ui.pos.hopeless.title'], 'the "nothing wins" message survives the language change, in the new language');
    // a window that starts clean (not a reload) does not inherit the work
    await run('sessionStorage.clear()');
    await win.webContents.loadURL(url);
    check(await waitFor(() => run('window.lang === "pt-BR" && document.getElementById("out").hidden && document.querySelectorAll("#mine-team .pk:not(.slot)").length >= 0'), 8000), 'without a saved session the page starts without a result');
  } catch (err) {
    console.error(err);
    check(false, `unexpected error: ${err.message}`);
  }
  globalThis.fetch = realFetch;
  try { await sim.win().webContents.loadURL('about:blank'); } catch { /* the page is gone: nothing polls the main process any more */ }
  sim.close();
  finish();
});
