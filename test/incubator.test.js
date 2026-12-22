// Auto-incubator (🥚) and egg restocking: what the game page sends, checked against a fake socket and a local server.
// The real game is never reached.
const { app, check, finish, waitFor, sleep } = require('./helpers');
require('../src/i18n').setLang('pt-BR');
const { BrowserWindow, session } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');
const incubatorPage = require('../src/preload/incubator-frame.js');
const restockPage = require('../src/preload/restock-frame.js');

const FAKE_WS = `(() => {
  class FakeWS extends EventTarget {
    constructor(url) { super(); this.url = url; this.readyState = 1; this.enviados = []; window.__sock = this; }
    send(d) { this.enviados.push({ at: Date.now(), msg: JSON.parse(d) }); }
  }
  window.WebSocket = FakeWS;
})()`;

const server = () => new Promise((resolve) => {
  const srv = http.createServer((req, res) => {
    res.setHeader('content-type', req.url.startsWith('/assets/') ? 'application/json' : 'text/html');
    res.end(req.url.startsWith('/assets/') ? '{"items":[]}' : '<!doctype html><title>game</title>');
  });
  srv.listen(0, '127.0.0.1', () => resolve(srv));
});

const welcome = (estado = {}, extra = {}) => ({ t: 'welcome', ...extra, estado: { cheio: true, nick: 'Test', gold: 1000000000, items: {}, balls: {}, ...estado } });
const egg = (slot, ovo) => ({ slot, ovo, inicio: 1, fim: 2 }); // already past its end: the slot is still taken

app.whenReady().then(async () => {
  const srv = await server();
  const base = `http://127.0.0.1:${srv.address().port}`;
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  const exec = (js) => win.webContents.executeJavaScript(js);
  const emit = (obj) => exec(`window.__sock.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(JSON.stringify(obj))} })); 0`);
  const sent = async () => (await exec('window.__sock.enviados')).map((x) => x.msg);
  const summary = () => exec('window.__pkIncubator.summary()');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const open = async (fn, opts, name, cfg) => {
    await win.loadURL(`${base}/`);
    await exec(FAKE_WS);
    await exec('sessionStorage.clear(); 0');
    await exec(`(${fn})(${JSON.stringify(opts)}); window.${name}.configure(${JSON.stringify(cfg)}); new WebSocket('ws://' + location.host + '/ws'); 0`);
  };
  const place = (slot, ovo) => ({ t: 'chocadeira.colocar', slot, ovo });

  try {
    // A: highest potency first, one free slot at a time, locked slots ignored
    await open(incubatorPage, { gapMs: 100 }, '__pkIncubator', { on: true });
    await emit(welcome({ items: { 70091: 2, 70092: 1, 70093: 1 }, chocadeira: { total: 2, ovos: [] } }));
    check(await waitFor(async () => (await sent()).length >= 1, 4000), 'A: places an egg by itself');
    await sleep(1500);
    check(same(await sent(), [place(0, 'p4')]), `A: P4 first, and nothing else while the slot is not confirmed: ${JSON.stringify(await sent())}`);
    await emit({ t: 'estado', estado: { items: { 70091: 2, 70092: 1 }, chocadeira: { total: 2, ovos: [egg(0, 'p4')] } } });
    check(await waitFor(async () => (await sent()).length >= 2, 4000), 'A: fills the second slot');
    check(same((await sent())[1], place(1, 'p3')), `A: then P3 in the next slot: ${JSON.stringify((await sent())[1])}`);
    await emit({ t: 'estado', estado: { items: { 70091: 2 }, chocadeira: { total: 2, ovos: [egg(0, 'p4'), egg(1, 'p3')] } } });
    await sleep(2500);
    check((await sent()).length === 2, 'A: no free slot (the locked ones do not count): nothing is sent');
    const a = await summary();
    check(a.total === 2 && a.busy === 2 && same(a.events.map((e) => e.k), ['placed', 'placed']), `A: summary with slots and events: ${JSON.stringify(a)}`);
    await emit({ t: 'estado', estado: { chocadeira: { total: 2, ovos: [egg(1, 'p3')] } } });
    check(await waitFor(async () => (await sent()).length >= 3, 4000), 'A: a hatched egg frees the slot');
    check(same((await sent())[2], place(0, 'p2')), `A: only P2 left: ${JSON.stringify((await sent())[2])}`);

    // B: an account that never used it has 1 incubator; no egg or switched off sends nothing
    await open(incubatorPage, { gapMs: 100 }, '__pkIncubator', { on: true });
    await emit(welcome());
    await sleep(2000);
    check((await sent()).length === 0, 'B: no egg, nothing sent');
    await emit({ t: 'estado', estado: { items: { 70091: 3 } } });
    check(await waitFor(async () => same(await sent(), [place(0, 'p2')]), 4000), 'B: the first egg goes to the only incubator');
    await open(incubatorPage, { gapMs: 100 }, '__pkIncubator', { on: false });
    await emit(welcome({ items: { 70093: 1 } }));
    await sleep(2000);
    check((await sent()).length === 0, 'B: switched off, nothing sent');

    // C: no answer and refusals back off; errors of other features are not counted
    await open(incubatorPage, { gapMs: 100, timeoutMs: 2500, refusalMs: 100, pauseMs: 60000 }, '__pkIncubator', { on: true });
    await emit(welcome({ items: { 70091: 1 } }));
    check(await waitFor(async () => (await sent()).length === 1, 4000), 'C: first attempt');
    await emit({ t: 'erro', chave: 'sem_estoque' });
    check((await summary()).events.length === 0, 'C: an unrelated error is ignored');
    await emit({ t: 'erro', chave: 'chocadeira.slotOcupado' });
    check(same((await summary()).events.map((e) => e.k), ['refused']), 'C: a refusal of the incubator is reported');
    check(await waitFor(async () => (await summary()).paused === true, 12000), 'C: 3 failures in a row pause it');
    await sleep(2000);
    check((await sent()).length === 3, `C: nothing more during the pause (${(await sent()).length})`);

    // D: egg restocking is opt-in, buys what is missing and is confirmed by the gold spent
    const off = { on: false };
    const restock = (eggs) => ({ on: true, balls: off, revives: off, potions: off, eggs, goldFloor: 1000000 });
    await open(restockPage, { gapMs: 200, timeoutMs: 1500, eggRetryMs: 60000 }, '__pkRestock', restock(undefined));
    await emit(welcome());
    await sleep(2000);
    check((await sent()).length === 0, 'D: restock on without the egg option buys no egg');
    await exec(`window.__pkRestock.configure(${JSON.stringify(restock({ on: true, id: 70093, keep: 2 }))}); 0`);
    check(await waitFor(async () => (await sent()).length === 1, 4000), 'D: buys the missing eggs');
    check(same((await sent())[0], { t: 'shop.buy', kind: 'item', id: 70093, qty: 2 }), `D: the same request as the Market: ${JSON.stringify((await sent())[0])}`);
    // the incubator takes both eggs before the stock is seen: only the gold tells the purchase happened
    await emit({ t: 'estado', estado: { gold: 500000000, items: {} } });
    check(await waitFor(async () => (await sent()).length === 2, 4000), 'D: confirmed by the gold spent, then buys again');
    check((await sent())[1].qty === 1, 'D: never goes below the minimum gold (only 1 egg fits)');
    await sleep(2500);
    check((await sent()).length === 2, 'D: an egg order with no answer is not repeated right away');
    check((await exec('window.__pkRestock.summary()')).paused === false, 'D: a failed egg order does not pause the other supplies');

    // E: the real path, through the registered preload; on by default and the switch is saved
    const ses = session.fromPartition('persist:test-incubator');
    const slots = [];
    const logs = [];
    const ext = require('../src/incubator.js')({ getSlots: () => slots, sendLog: (e) => logs.push(e) });
    const f = ext.features()[0];
    check(f.label === '🥚' && f.isOn(1) && f.isOn(4), 'E: on by default in every account');
    const account = new BrowserWindow({ show: false, webPreferences: { session: ses, backgroundThrottling: false } });
    ext.onSlotCreated(1, { webContents: { session: ses } });
    slots.push({ id: 1, view: { webContents: account.webContents } });
    await account.loadURL(`${base}/`);
    check(await account.webContents.executeJavaScript('typeof window.__pkIncubator === "object"'), 'E: the preload is installed in the page');
    check(await waitFor(async () => (await account.webContents.executeJavaScript('window.__pkIncubator.summary().configured')) === true, 4000), 'E: the choice reaches the page');
    f.set(1, false);
    const saved = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'incubator.json'), 'utf8'));
    check(saved['1'] === false && !f.isOn(1) && f.isOn(2), 'E: turning one account off is saved and does not change the others');
  } catch (err) {
    check(false, `unexpected error: ${err.stack || err}`);
  }
  srv.close();
  finish();
});
