// Market repricer (📉): the game page changes the price of the chosen listings only when the game's own lock is over,
// never below the target, alternates between target and target + 1 once there, and pays one more day of stay only when
// less than an hour is left. Runs against a fake socket and a local server; the real game is never reached.
const { app, check, finish, waitFor, sleep } = require('./helpers');
require('../src/i18n').setLang('pt-BR');
const { BrowserWindow, session } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');
const repricerPage = require('../src/preload/repricer-frame.js'); // in main `webFrame` does not exist: it only exports the function
const { dicts } = require('../src/i18n');
const I18N = Object.fromEntries(Object.entries(dicts['pt-BR']).filter(([k]) => k.startsWith('repricer.frame.')));

const FAKE_WS = `(() => {
  class FakeWS extends EventTarget {
    constructor(url) { super(); this.url = url; this.readyState = 1; this.enviados = []; window.__sock = this; }
    send(d) { this.enviados.push({ at: Date.now(), msg: JSON.parse(d) }); }
  }
  window.WebSocket = FakeWS;
})()`;

const HOUR = 3600000;
const servidor = () => new Promise((resolve) => {
  const srv = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end('<!doctype html><title>fake game</title><p>fake game</p>');
  });
  srv.listen(0, '127.0.0.1', () => resolve(srv));
});

const welcome = (gold = 5000000) => ({
  t: 'welcome',
  servidorAgora: Date.now(),
  mercado: { taxaDiaria: 100000, diasMax: 30, esperaEditarItemMin: 30, precoMinGold: 2, precoMinOrb: 2, catalogo: [] },
  estado: { cheio: true, nick: 'Teste', gold, servidorAgora: Date.now() },
});

const row = (id, preco, extra = {}) => ({
  id, tipo: 'pokemon', ficha: { nome: 'Armaldo', level: 500, shiny: true }, preco, moeda: 'gold', qtd: 1,
  expiraEm: Date.now() + 48 * HOUR, editavelEm: 0, compravelEm: 0, ...extra,
});

const listing = (target, kind = 'pct', step = 2) => ({ on: true, target, kind, step });

app.whenReady().then(async () => {
  const srv = await servidor();
  const base = `http://127.0.0.1:${srv.address().port}`;
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  const exec = (js) => win.webContents.executeJavaScript(js);
  const emitir = (obj) => exec(`window.__sock.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(JSON.stringify(obj))} })); 0`);
  const rows = (linhas) => emitir({ t: 'market', aba: 'meus', linhas });
  const enviados = () => exec('window.__sock.enviados');
  const do_tipo = async (tipo) => (await enviados()).filter((x) => x.msg.t === tipo);
  const edicoes = () => do_tipo('market.editar');
  const extensoes = () => do_tipo('market.estender');
  const resumo = () => exec('window.__pkRepricer.summary()');
  const configurar = (c) => exec(`window.__pkRepricer.configure(${JSON.stringify(c)}); 0`);
  const nova = async (opts = {}) => {
    await win.loadURL(`${base}/`);
    await exec(FAKE_WS);
    await exec('sessionStorage.clear(); 0');
    await exec(`(${repricerPage})(${JSON.stringify({ i18n: I18N, gapMs: 200, verifyMs: 300, loopMs: 100, refreshMs: 600000, ...opts })}); 0`);
    await exec(`new WebSocket('ws://' + location.host + '/ws'); 0`);
  };
  const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const cfg = (listings, extra = {}) => ({ on: true, extend: true, goldFloor: 0, listings, ...extra });

  try {
    // A: a step down, never below the target; the lock fields come from the server clock
    await nova();
    await configurar(cfg({ 100: listing(900, 'pct', 2) }));
    await emitir(welcome());
    await rows([row(100, 1000)]);
    check(await waitFor(async () => (await edicoes()).length >= 1, 4000), 'A: the price changes as soon as the game allows it');
    let e = await edicoes();
    check(igual(e[0]?.msg, { t: 'market.editar', id: 100, preco: 980, moeda: 'gold' }), `A: first step is 2% down, same currency: ${JSON.stringify(e[0]?.msg)}`);
    await rows([row(100, 980, { editavelEm: Date.now() + 30 * 60000, compravelEm: Date.now() + 120000 })]);
    await sleep(1200);
    check((await edicoes()).length === 1, 'A: while the price is locked nothing more is sent');
    const s = await resumo();
    check(s.listings[0]?.editIn > 25 * 60000 && s.listings[0]?.managed === true, `A: summary shows the wait (${s.listings[0]?.editIn} ms) and the listing as managed`);
    check(s.log.some((l) => l.includes('980')), 'A: the change is logged only after the new price is read back');

    // B: the lock is a server field: a listing locked in the future is not touched
    await nova();
    await configurar(cfg({ 100: listing(900, 'pct', 2) }));
    await emitir(welcome());
    await rows([row(100, 1000, { editavelEm: Date.now() + 2000 })]);
    await sleep(1200);
    check((await edicoes()).length === 0, 'B: before editavelEm nothing is sent');
    check(await waitFor(async () => (await edicoes()).length >= 1, 4000), 'B: right after editavelEm the price is changed');

    // C: the step is capped by the target; D: alternation target <-> target + 1; E: below the target goes back up to it
    const preco = async (atual, l, esperado, nome) => {
      await nova();
      await configurar(cfg({ 100: l }));
      await emitir(welcome());
      await rows([row(100, atual)]);
      if (esperado === null) {
        await sleep(1000);
        check((await edicoes()).length === 0, `${nome}: nothing is sent`);
        return;
      }
      check(await waitFor(async () => (await edicoes()).length >= 1, 4000), `${nome}: a change is sent`);
      check((await edicoes())[0].msg.preco === esperado, `${nome}: new price ${esperado} (got ${(await edicoes())[0]?.msg.preco})`);
    };
    await preco(905, listing(900, 'abs', 10), 900, 'C');
    await preco(900, listing(900, 'abs', 10), 901, 'D1');
    await preco(901, listing(900, 'abs', 10), 900, 'D2');
    await preco(850, listing(900, 'abs', 10), 900, 'E');
    await preco(100000, listing(90000, 'pct', 1), 99000, 'F (1% of 100000)');
    await preco(5, listing(1, 'abs', 1), 4, 'G (target below the market minimum is raised to 2: 5 -> 4)');
    await preco(2, listing(1, 'abs', 1), 3, 'H (at the market minimum only +1 is possible)');

    // I: stay extension: only below 1 hour, one day at a time, and only if gold covers the daily fee
    await nova();
    await configurar(cfg({ 100: listing(900), 101: listing(900) }));
    await emitir(welcome());
    await rows([
      row(100, 1000, { editavelEm: Date.now() + HOUR, expiraEm: Date.now() + 2 * HOUR }),
      row(101, 1000, { editavelEm: Date.now() + HOUR, expiraEm: Date.now() + 30 * 60000 }),
    ]);
    check(await waitFor(async () => (await extensoes()).length >= 1, 4000), 'I: a stay with 30 min left is extended');
    let x = await extensoes();
    check(x.length === 1 && igual(x[0].msg, { t: 'market.estender', id: 101, dias: 1 }), `I: exactly one day, only for the listing about to expire: ${JSON.stringify(x.map((y) => y.msg))}`);
    check((await edicoes()).length === 0, 'I: the price lock does not stop the extension, and the extension does not change the price');
    const exp0 = Date.now() + 30 * 60000;
    await rows([row(100, 1000, { editavelEm: Date.now() + HOUR, expiraEm: Date.now() + 2 * HOUR }), row(101, 1000, { editavelEm: Date.now() + HOUR, expiraEm: exp0 + 24 * HOUR })]);
    await sleep(800);
    check((await extensoes()).length === 1, 'I: once the new expiry is read back it is not extended again');

    await nova();
    await configurar(cfg({ 101: listing(900) }));
    await emitir(welcome(50000)); // gold below the daily fee
    await rows([row(101, 1000, { editavelEm: Date.now() + HOUR, expiraEm: Date.now() + 30 * 60000 })]);
    await sleep(1200);
    check((await extensoes()).length === 0, 'I: without gold for the daily fee the stay is not extended');
    check((await resumo()).log.some((l) => l.includes('ouro insuficiente')), 'I: and the log says why');

    await nova();
    await configurar(cfg({ 101: listing(900) }, { extend: false }));
    await emitir(welcome());
    await rows([row(101, 1000, { editavelEm: Date.now() + HOUR, expiraEm: Date.now() + 30 * 60000 })]);
    await sleep(1000);
    check((await extensoes()).length === 0, 'I: with the extension option off nothing is paid');

    // J: a refusal (or a 2FA request) pauses that listing instead of retrying forever
    await nova({ blockMs: 3000 });
    await configurar(cfg({ 100: listing(900, 'pct', 2) }));
    await emitir(welcome());
    await rows([row(100, 1000)]);
    check(await waitFor(async () => (await edicoes()).length >= 1, 4000), 'J: first attempt');
    await emitir({ t: 'erro', chave: 'tfa.necessario' });
    await rows([row(100, 1000)]);
    await sleep(1000);
    check((await edicoes()).length === 1, 'J: after a refusal the listing waits');
    const j = await resumo();
    check(j.tfa === true && j.listings[0]?.blocked === 'tfa', `J: a 2FA error is flagged (tfa=${j.tfa}, blocked=${j.listings[0]?.blocked})`);

    await nova({ blockMs: 1500 });
    await configurar(cfg({ 100: listing(900, 'pct', 2) }));
    await emitir(welcome());
    await rows([row(100, 1000)]);
    check(await waitFor(async () => (await edicoes()).length >= 1, 4000), 'J2: first attempt');
    await emitir({ t: 'erro', chave: 'market.editarEspera' });
    await rows([row(100, 1000)]);
    await sleep(800);
    check((await edicoes()).length === 1 && (await resumo()).listings[0]?.blocked === 'refused', 'J2: a plain refusal pauses it');
    check(await waitFor(async () => (await edicoes()).length >= 2, 5000), 'J2: and it tries again after the pause');

    // K: no effect on the price: pauses too (does not hammer the server)
    await nova({ blockMs: 60000 });
    await configurar(cfg({ 100: listing(900, 'pct', 2) }));
    await emitir(welcome());
    await rows([row(100, 1000)]);
    check(await waitFor(async () => (await edicoes()).length >= 1, 4000), 'K: first attempt');
    await sleep(500);
    await rows([row(100, 1000)]); // the game did not apply it
    await sleep(800);
    check((await edicoes()).length === 1 && (await resumo()).listings[0]?.blocked === 'noEffect', 'K: unchanged price after the attempt pauses the listing');

    // L: not managed / off / gone
    await nova();
    await configurar(cfg({ 100: { ...listing(900), on: false } }));
    await emitir(welcome());
    await rows([row(100, 1000), row(200, 1000)]);
    await sleep(1000);
    check((await edicoes()).length === 0, 'L: unchecked and unknown listings are left alone');
    await configurar({ ...cfg({ 100: listing(900) }), on: false });
    await sleep(800);
    check((await edicoes()).length === 0 && (await resumo()).on === false, 'L: turned off sends nothing');

    await nova();
    await configurar(cfg({ 100: listing(900), 300: listing(900) }));
    await emitir(welcome());
    await rows([row(100, 1000, { editavelEm: Date.now() + HOUR })]);
    await rows([row(100, 1000, { editavelEm: Date.now() + HOUR })]);
    const g = await resumo();
    check(g.gone.includes(300) && !g.gone.includes(100), `L: a listing missing from two reads is reported as gone (${JSON.stringify(g.gone)})`);

    // P: through the real path: preload registered by the module, config file, features
    const ses = session.fromPartition('persist:test-repricer');
    const slots = [];
    const logs = [];
    const ext = require('../src/repricer.js')({ getSlots: () => slots, sendLog: (l) => logs.push(l) });
    const f = ext.features().find((y) => y.id === 'repricer');
    check(!!f && f.label === '📉' && f.isOn(1) === false && f.badge(1) === '', 'module: 📉 button off and without a warning by default');
    const conta = new BrowserWindow({ show: false, webPreferences: { session: ses, backgroundThrottling: false } });
    ext.onSlotCreated(1, { webContents: { session: ses } });
    slots.push({ id: 1, view: { webContents: conta.webContents } });
    await conta.loadURL(`${base}/`);
    check(await conta.webContents.executeJavaScript('typeof window.__pkRepricer === "object"'), 'preload: the page gets window.__pkRepricer from the module registration');
    f.set(1, true);
    check(await waitFor(async () => (await conta.webContents.executeJavaScript('window.__pkRepricer.summary().on')) === true, 3000), 'module: pushes the config (on) to the page');
    check(await waitFor(() => f.badge(1) === '⚠ sem jogo', 3000), `module: on without a game connection shows a warning (${f.badge(1)})`);
    const arq = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'repricer.json'), 'utf8'));
    check(arq['1'] && arq['1'].on === true, 'module: the config is saved in repricer.json');
    f.set(1, false);
    check(logs.some((l) => /DESLIGADO/.test(l.text)), 'module: turning it off is logged');
  } catch (err) {
    check(false, `unexpected error: ${err && err.stack ? err.stack : err}`);
  }
  finish();
});
