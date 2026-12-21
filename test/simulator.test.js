// PvP simulator window: the static server (paths, traversal guard) and the real page running inside the window.
const { app, check, finish, waitFor } = require('./helpers');
require('../src/i18n').setLang('pt-BR'); // the window title checked here is in Portuguese
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { createSimulator, createStaticServer, createOpponents, resolveFile, WEB_DIR } = require('../src/simulator');

const get = (url) => new Promise((resolve, reject) => {
  http.get(url, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body: Buffer.concat(chunks).toString('utf8') }));
  }).on('error', reject);
});

app.whenReady().then(async () => {
  const server = createStaticServer();
  let sim = null;
  try {
    // the toolbar page loads only the app and common i18n areas, so its button texts must live in the app area
  const toolbarTexts = require('../src/i18n/areas/app');
  check(['en', 'pt-BR', 'es'].every((l) => toolbarTexts[l]['toolbar.simulator'] && toolbarTexts[l]['toolbar.simulator.tip']), 'the toolbar button texts exist in the app area in the three languages');
  check(resolveFile('/deck/')?.endsWith(path.join('deck', 'index.html')), 'a folder path serves its index.html');
    check(resolveFile('/../main.js') === null && resolveFile('/%2e%2e/main.js') === null && resolveFile('/..%2f..%2fpackage.json') === null, 'paths that leave the simulator folder are refused');
    check(resolveFile('/simulador/x\0.html') === null && resolveFile('/%E0%A4%A') === null, 'a NUL byte and a broken escape are refused');
    check(resolveFile('/js/') === null && resolveFile('/nao-existe.js') === null, 'folders without an index and missing files give nothing');
    check(resolveFile('/', path.join(WEB_DIR, 'js')) === null, 'a root without an index.html gives nothing');

    const origin = await server.start();
    check(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin), 'the server listens on the loopback address only');
    const page = await get(`${origin}/deck/`);
    check(page.status === 200 && page.type.startsWith('text/html') && page.body.includes('id="simulate"'), 'the simulator page is served as HTML');
    const motor = await get(`${origin}/js/motor.js`);
    check(motor.status === 200 && motor.type.startsWith('text/javascript'), 'scripts are served as JavaScript');
    const data = await get(`${origin}/simulador/adversarios.json`);
    check(data.status === 200 && Array.isArray(JSON.parse(data.body).jogadores), 'the opponent data is served as JSON');
    check((await get(`${origin}/..%2fmain.js`)).status === 404, 'a traversal request over HTTP gets 404');
    check(!/novidades|apoio\.js|livepix/.test(page.body), 'the original site changelog and donation scripts are not loaded');
    check(page.body.includes('sim.ui.brand') && page.body.includes('brand.png'), 'the page footer carries the project brand');
    const notices = fs.readFileSync(path.join(__dirname, '..', 'THIRD-PARTY-NOTICES.md'), 'utf8');
    check(/MIT License/.test(notices) && /Copyright \(c\) 2026 briaoAle/.test(notices) && /included in all\s+copies/.test(notices) && /Renat3x/.test(notices), 'the notices file carries the MIT text of the copied code and credits both authors');
    server.close();

    // the opponent teams: a saved tracker reading replaces the bundled snapshot, and a poor reading is not saved
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pksim-')), 'opp.json');
    const catalog = require('../src/simulator/tracker').loadCatalog();
    const fakeTracker = (n) => async (url) => {
      const u = new URL(url);
      const route = u.pathname.split('/').pop();
      const ok = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
      if (route === 'ladder') return ok({ temporada: '2026-12-13', linhas: Array.from({ length: n }, (_, i) => ({ posicao: i + 1, nick: 'p' + i, pontos: 1000 - i })) });
      if (route === 'partidas') return ok({ partidas: [{ em: '2026-12-19T00:00:00Z' }] });
      return ok({ eu: { pks: [{ id: 6, nivel: 700, shiny: 0, hp: 40000 }] } });
    };
    const poor = createOpponents({ file, fetchFn: fakeTracker(5), catalog });
    check(poor.stale() && poor.body() === null, 'with no saved reading the teams come from the bundled snapshot');
    check((await poor.refresh()) === false && !fs.existsSync(file), 'a reading with only a few players is not saved');
    const opp = createOpponents({ file, fetchFn: fakeTracker(30), catalog });
    check((await opp.refresh()) === true && !opp.stale() && JSON.parse(opp.body()).jogadores.length === 30, 'a good reading is saved and no longer stale');
    check(createOpponents({ file, fetchFn: fakeTracker(30), catalog, now: () => Date.now() + 2 * 3600 * 1000 }).stale(), 'a reading older than an hour is stale');
    let asked = null;
    const probe = createOpponents({ file, catalog, collect: async (o) => { asked = o; return { jogadores: [], lidoEm: new Date().toISOString() }; } });
    await probe.refresh();
    check(asked.limit === 1000 && asked.signal instanceof AbortSignal, 'the reading asks for the top 1000 by default');
    const shorter = createOpponents({ file, catalog, collect: async () => ({ jogadores: Array.from({ length: 25 }, (_, i) => ({ posicao: i + 1, nick: 'q' + i, pontos: 1, time: [] })), parcial: true, motivo: 'throttled', lidoEm: new Date().toISOString() }) });
    check((await shorter.refresh()) === false && JSON.parse(shorter.body()).jogadores.length === 30, 'a reading cut short does not replace a longer saved one');
    const longer = createOpponents({ file, catalog, collect: async () => ({ jogadores: Array.from({ length: 40 }, (_, i) => ({ posicao: i + 1, nick: 'r' + i, pontos: 1, time: [] })), parcial: true, motivo: 'time', lidoEm: new Date().toISOString() }) });
    check((await longer.refresh()) === true && JSON.parse(longer.body()).jogadores.length === 40, 'a cut-short reading that is longer than the saved one is kept');
    const srv = createStaticServer(WEB_DIR, { '/simulador/adversarios.json': () => opp.body() });
    const served = await get((await srv.start()) + '/simulador/adversarios.json?x=1');
    check(JSON.parse(served.body).fonte === 'tracker', 'the server serves the saved reading in place of the snapshot file');
    srv.close();

    // exact teams: profiles read by an open account are stored, and a request waits for the answer
    const { createProfileStore } = require('../src/simulator/profiles');
    const store = createProfileStore({ file: path.join(path.dirname(file), 'profiles.json') });
    const queue = [];
    const logs = [];
    const slot = { view: { webContents: { isDestroyed: () => false, executeJavaScript: async (code) => {
      if (code.includes('drain')) return queue.splice(0);
      if (code.includes('request')) { queue.push({ nick: 'Zed', at: Date.now(), team: [{ nome: 'Mega Charizard Y', level: 11060, shiny: true, potencia: 2, quality: 1.7, iv: 119 }] }); return 'sent'; }
      return null;
    } } } };
    const sampleFile = path.join(path.dirname(file), 'sample.json');
    const exact = createSimulator({ getSlots: () => [slot], store, sampleFile, sendLog: (l) => logs.push(l), opponents: { stale: () => false, body: () => null, refresh: async () => false } });
    queue.push({ nick: 'Amy', at: 5, team: [{ nome: 'Mega Charizard Y', level: 9000, potencia: 1, quality: 1.5, iv: 100 }] });
    check((await exact.ingest()) === 1 && store.get('amy')?.entries.length === 1 && logs.length === 1, 'a profile captured on an open account is stored and logged');
    check(JSON.parse(fs.readFileSync(sampleFile, 'utf8')).nick === 'Amy', 'the raw profile is kept as a sample');
    check((await exact.readExact('Zed', { waitMs: 2000, pollMs: 50 })) === 'ok' && store.get('zed')?.entries[0].especie === 3006, 'an on-demand request waits for the profile and stores it');
    const offline = createSimulator({ getSlots: () => [], store, opponents: { stale: () => false, body: () => null, refresh: async () => false } });
    check((await offline.readExact('Zed')) === 'offline', 'with no open account the request reports offline');
    check(typeof exact.onSlotCreated === 'function', 'the simulator registers like the other game-page readers');
    exact.close();
    offline.close();

    // a reading in progress never holds the window back: it opens with the saved list while the refresh runs
    let refreshing = 0;
    const slow = createSimulator({ getSlots: () => [], store, opponents: { stale: () => true, body: () => null, refresh: () => { refreshing++; return new Promise(() => {}); } } });
    const t0 = Date.now();
    await slow.show();
    check(Date.now() - t0 < 10000 && refreshing === 1 && !!slow.win(), 'the window opens at once while a stale reading refreshes in the background');
    slow.close();

    sim = createSimulator({ opponents: { stale: () => false, body: () => null, refresh: async () => false } });
    await sim.show();
    const win = sim.win();
    check(!!win && !win.isDestroyed() && win.getTitle() === 'Simulador de PvP BETA', 'the window opens with the localized title, marked as beta');
    const errors = [];
    win.webContents.on('console-message', (e) => { if ((e.level ?? e) === 'error' || e.level === 3) errors.push(e.message); });
    check(await waitFor(() => win.webContents.executeJavaScript('!!document.getElementById("simulate") && document.querySelectorAll("#board .cell").length === 80'), 8000), 'the new simulator interface is drawn with its 8 x 10 board');
    check(await win.webContents.executeJavaScript('document.querySelector("h1").textContent') === 'Simulador de PvP' && (await win.webContents.executeJavaScript('document.querySelector("#simulate").textContent')) === 'Simular', 'the page texts follow the app language');
    check(await win.webContents.executeJavaScript('(() => { const b = document.querySelector(".titlerow .beta"); return !!b && b.textContent === "BETA" && b.title.length > 20 && b.previousElementSibling.tagName === "H1"; })()'), 'the BETA badge sits next to the title and explains itself');
    check(await win.webContents.executeJavaScript('document.getElementById("est-note").dataset.tip.includes("Leia o time exato")'), 'in the deck the estimate note advises reading the exact team');
    check(await waitFor(() => win.webContents.executeJavaScript('window.SimUnits && typeof window.sim.lookup === "function"'), 4000), 'the page has the engine units and the preload bridge');
    check(await waitFor(() => win.webContents.executeJavaScript('Array.isArray(window.PI_ESPECIES) && window.PI_ESPECIES.length > 500'), 8000), 'the species catalog scripts ran');
    check(await waitFor(() => win.webContents.executeJavaScript('document.querySelectorAll("#opp-list li").length === 0 && !!document.getElementById("opp-search")'), 4000), 'the opponent search starts closed');
    await sim.show();
    check(BrowserWindowCount() === 1, 'asking again focuses the same window');
    check(errors.length === 0, `no console errors while loading (${errors.join(' | ').slice(0, 200)})`);
  } catch (err) {
    console.error(err);
    check(false, `unexpected error: ${err.message}`);
  }
  sim?.close();
  finish();
});

function BrowserWindowCount() {
  return require('electron').BrowserWindow.getAllWindows().length;
}
