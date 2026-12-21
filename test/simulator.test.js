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

    // the opponent teams: the reading the web page publishes is downloaded once (one request), a saved one replaces the bundled snapshot,
    // a download that is too small, too large, failed or older than the saved one is ignored
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pksim-')), 'opp.json');
    const PUBLISHED = 'https://robertcristianoo.github.io/multi-pokeidle-io/simulador/adversarios.json';
    const reading = (n, lidoEm = new Date().toISOString()) => ({ lidoEm, fonte: 'tracker', jogadores: Array.from({ length: n }, (_, i) => ({ posicao: i + 1, nick: 'p' + i, pontos: 1000 - i, time: [] })) });
    const fakeDownload = (body, { status = 200, raw = null } = {}) => {
      const calls = [];
      const fn = async (url) => { calls.push(url); return { ok: status === 200, status, text: async () => raw ?? JSON.stringify(body) }; };
      fn.calls = calls;
      return fn;
    };
    const poor = createOpponents({ file, fetchFn: fakeDownload(reading(5)) });
    check(poor.stale() && poor.body() === null, 'with no saved reading the teams come from the bundled snapshot');
    check((await poor.refresh()) === false && !fs.existsSync(file), 'a download with only a few players is not saved');
    const fetchGood = fakeDownload(reading(30));
    const opp = createOpponents({ file, fetchFn: fetchGood });
    check((await opp.refresh()) === true && !opp.stale() && JSON.parse(opp.body()).jogadores.length === 30, 'a good download is saved and no longer stale');
    check(fetchGood.calls.length === 1 && fetchGood.calls[0] === PUBLISHED, 'the deck asks for the published file once, not the tracker ladder');
    check(createOpponents({ file, fetchFn: fakeDownload(reading(30)), now: () => Date.now() + 2 * 3600 * 1000 }).stale(), 'a reading older than an hour is stale');
    check((await createOpponents({ file, fetchFn: fakeDownload(reading(40, new Date(Date.now() - 3600e3).toISOString())) }).refresh()) === false && JSON.parse(opp.body()).jogadores.length === 30, 'a download older than the saved reading does not replace it');
    const newer = createOpponents({ file, fetchFn: fakeDownload(reading(40, new Date(Date.now() + 3600e3).toISOString())) });
    check((await newer.refresh()) === true && JSON.parse(newer.body()).jogadores.length === 40, 'a newer download replaces the saved one');
    check((await createOpponents({ file, fetchFn: fakeDownload(null, { status: 503 }) }).refresh()) === false, 'a failed download is ignored');
    check((await createOpponents({ file, fetchFn: fakeDownload(null, { raw: 'x'.repeat(9 * 1024 * 1024) }) }).refresh()) === false, 'a download over the size limit is ignored');
    check((await createOpponents({ file, fetchFn: fakeDownload(null, { raw: 'not json' }) }).refresh()) === false, 'a download that is not JSON is ignored');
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
