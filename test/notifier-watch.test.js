// Account and routine watchers of the phone notifier: offline (with grace), balls, problems of the helpers, level goal,
// energy limit, daily report and the persisted state. No network, no windows, no real clock.
const { app, check, finish, sleep } = require('./helpers');
require('../src/i18n').setLang('pt-BR');
const W = require('../src/notifier-watch');

const estado = (t, balls, extra = {}) => JSON.stringify({ t, estado: { balls, ...extra } });
const at = (h, m = 0, d = 17) => new Date(2026, 11, d, h, m, 0).getTime(); // local time on 2026-12-<d>

app.whenReady().then(async () => {
  try {
    // ---- pure helpers ----
    check(W.parseLevel('1.137') === 1137 && W.parseLevel('1137') === 1137 && W.parseLevel('1,137') === 1137, 'the level is read with or without thousands separators');
    check(W.parseLevel('abc') === null && W.parseLevel('0') === null && W.parseLevel(null) === null && W.parseLevel('99999999') === null, 'non-levels give null');
    check(W.ballsTotal({ 1: 5, 4: 3 }) === 8 && W.ballsTotal({}) === 0 && W.ballsTotal(null) === null && W.ballsTotal({ 1: -4, 4: 'x' }) === 0, 'balls total');
    const sample = 'DarkHorse Nv 1137 24.118.574 / 64.468.100 xp 613.209.879 0 121 Indique & Ganhe';
    const re = /Nv\s*([\d.,]+)\s+[\d.,]+\s*\/\s*[\d.,]+\s*xp/i.exec(sample);
    check(re && W.parseLevel(re[1]) === 1137 && /Nv\\s\*/.test(W.LEVEL_SCRIPT), 'the page text of the real game bar yields the level (1137)');

    const mk = (over = {}) => {
      const sent = [];
      let clock = at(10);
      let cfg = { levelGoal: 0, ballsLowAt: 0, energyLimit: 0, dailyHour: 21 };
      let on = { offline: true, supplies: true, level: true, energy: true, daily: true };
      let live = true;
      let en = null;
      let saved = {};
      const w = W.createWatch({
        emit: (e) => sent.push(e), wants: (t) => !!on[t], settings: () => cfg, label: (id) => `Conta ${id}`, isLive: () => live,
        energy: () => en, state: { get: () => saved, set: (v) => { saved = JSON.parse(JSON.stringify(v)); } }, now: () => clock, timers: false, graceMs: 30, ...over,
      });
      return { w, sent, set: { cfg: (c) => { cfg = { ...cfg, ...c }; }, on: (o) => { on = { ...on, ...o }; }, live: (v) => { live = v; }, en: (e) => { en = e; }, clock: (c) => { clock = c; } }, saved: () => saved };
    };

    // ---- offline ----
    let t = mk();
    t.w.onSocketOpen(1);
    t.w.onSocketClose(1);
    t.w.onSocketOpen(1);
    await sleep(80);
    check(t.sent.length === 0, 'a connection that comes back inside the grace period says nothing');
    t.w.onSocketClose(1);
    await sleep(80);
    check(t.sent.length === 1 && t.sent[0].type === 'offline' && t.sent[0].acc === 1 && /perdeu a conexão/.test(t.sent[0].title) && /Conta 1/.test(t.sent[0].title), 'still offline after the grace period: one message');
    t.w.onSocketOpen(1);
    check(t.sent.length === 2 && /voltou/.test(t.sent[1].title), 'and one when it comes back');
    t.w.onSocketOpen(1);
    check(t.sent.length === 2, 'a normal reconnect later says nothing');
    t = mk();
    t.set.live(false);
    t.w.onSocketClose(2);
    await sleep(80);
    check(t.sent.length === 0, 'an account the player turned off is not "offline"');
    t = mk();
    t.set.on({ offline: false });
    t.w.onSocketClose(2);
    await sleep(80);
    check(t.sent.length === 0, 'offline switched off: nothing');

    // ---- balls ----
    t = mk();
    t.w.onFrame(1, null, estado('welcome', { 4: 10 }, { cheio: true }));
    t.w.onFrame(1, null, estado('estado', { 4: 3 }));
    check(t.sent.length === 0, 'balls above the threshold: silent');
    t.w.onFrame(1, null, estado('estado', { 4: 0 }));
    check(t.sent.length === 1 && t.sent[0].type === 'supplies' && /ficou sem bolas/.test(t.sent[0].title), 'balls ran out: one message');
    t.w.onFrame(1, null, estado('estado', { 4: 0 }));
    check(t.sent.length === 1, 'no repeat while still out');
    t.w.onFrame(1, null, estado('welcome', { 4: 0 }, { cheio: true }));
    check(t.sent.length === 1, 'nor after a reconnect with the same empty bag');
    t.w.onFrame(1, null, estado('estado', { 4: 50 }));
    t.w.onFrame(1, null, estado('estado', { 4: 0 }));
    check(t.sent.length === 2, 'it re-arms once the balls are back');
    t = mk();
    t.set.cfg({ ballsLowAt: 5 });
    t.w.onFrame(1, null, estado('estado', { 4: 9 }));
    t.w.onFrame(1, null, estado('estado', { 4: 5 }));
    check(t.sent.length === 1 && /restam só 5 bolas/.test(t.sent[0].title), 'a threshold warns before they run out');
    t = mk();
    t.w.onFrame(1, null, JSON.stringify({ t: 'estado', estado: { gold: 5 } }));
    t.w.onFrame(1, null, 'garbage "balls"');
    t.set.on({ supplies: false });
    t.w.onFrame(1, null, estado('estado', { 4: 0 }));
    check(t.sent.length === 0, 'other frames, garbage and a switched-off event do nothing');

    // ---- problems of the restock and the repricer ----
    t = mk();
    t.w.problem({ source: 'restock', acc: 1, text: 'Compra recusada: sem coins' });
    t.w.problem({ source: 'restock', acc: 1, text: 'Compra recusada: outra vez' });
    t.w.problem({ source: 'repricer', acc: 1, text: 'Falhou ao mudar o preço' });
    check(t.sent.length === 2 && /auto-reposição/.test(t.sent[0].title) && /repricer/.test(t.sent[1].title) && t.sent[0].text.includes('sem coins'), 'a problem is sent with its text, at most once per source and account in 10 minutes');
    t.set.clock(at(10, 11));
    t.w.problem({ source: 'restock', acc: 1, text: 'de novo' });
    check(t.sent.length === 3, 'and again after the throttle time');

    // ---- level goal ----
    const page = (lv) => ({ executeJavaScript: async () => lv });
    t = mk();
    t.set.cfg({ levelGoal: 1140 });
    await t.w.onTick({ id: 1 }, page('1.139'));
    check(t.sent.length === 0, 'below the goal: silent');
    t.set.clock(at(10, 5));
    await t.w.onTick({ id: 1 }, page('1.140'));
    await sleep(10);
    check(t.sent.length === 1 && t.sent[0].type === 'level' && /nível 1140/.test(t.sent[0].title) && /meta era o nível 1140/.test(t.sent[0].text), 'goal reached: one message');
    t.set.clock(at(10, 10));
    await t.w.onTick({ id: 1 }, page('1.141'));
    await sleep(10);
    check(t.sent.length === 1, 'never repeated for the same goal');
    t.set.cfg({ levelGoal: 1200 });
    t.set.clock(at(10, 15));
    await t.w.onTick({ id: 1 }, page('1.200'));
    await sleep(10);
    check(t.sent.length === 2, 'a new goal works again');
    t = mk();
    t.set.cfg({ levelGoal: 1 });
    await t.w.onTick({ id: 1 }, { executeJavaScript: async () => { throw new Error('gone'); } });
    await t.w.onTick({ id: 2 }, page('no level here'));
    check(t.sent.length === 0, 'a page that fails or has no level never throws');
    t = mk();
    t.set.on({ level: false, daily: false });
    let reads = 0;
    await t.w.onTick({ id: 1 }, { executeJavaScript: async () => { reads++; return '5'; } });
    check(reads === 0, 'the page is not even read while level and daily are off');

    // ---- energy limit ----
    t = mk();
    t.set.cfg({ energyLimit: 50 });
    t.set.en({ month: '2026-12', monthCost: 40, priced: true, todayKwh: 3, todayCost: 2.5, currency: 'BRL' });
    t.w.tick();
    check(t.sent.length === 0, 'under the limit: silent');
    t.set.en({ month: '2026-12', monthCost: 51.2, priced: true, todayKwh: 3, todayCost: 2.5, currency: 'BRL' });
    t.w.tick();
    check(t.sent.length === 1 && t.sent[0].type === 'energy' && /limite de energia/i.test(t.sent[0].title) && /51/.test(t.sent[0].text) && /50/.test(t.sent[0].text), 'limit reached: one message with the cost and the limit');
    t.w.tick();
    check(t.sent.length === 1, 'once per month');
    t.set.en({ month: '2027-01', monthCost: 60, priced: true, todayKwh: 1, todayCost: 1, currency: 'BRL' });
    t.w.tick();
    check(t.sent.length === 2, 'and again next month');
    t = mk();
    t.set.cfg({ energyLimit: 10 });
    t.set.en({ month: '2026-12', monthCost: 0, priced: false, todayKwh: 3, todayCost: 0, currency: 'BRL' });
    t.w.tick();
    check(t.sent.length === 0, 'without a registered price there is no cost to compare');

    // ---- daily report ----
    t = mk();
    t.w.record(1, { captured: 40, shinyCaught: 1 });
    t.w.record(1, { captured: 2, shinyCaught: 0 });
    const wallet = (id, e) => t.w.onFrame(id, null, JSON.stringify({ t: 'estado', estado: e }));
    wallet(1, { gold: 1000000 });
    wallet(1, { gold: 1250500, orb: 40 });
    wallet(1, { orb: 25 });
    wallet(2, { gold: 500 });
    wallet(2, { gold: 300 });
    t.w.record(2, { captured: 7 });
    await t.w.onTick({ id: 1 }, page('1.100'));
    t.set.clock(at(10, 40));
    await t.w.onTick({ id: 1 }, page('1.103'));
    t.set.en({ month: '2026-12', monthCost: 5, priced: true, todayKwh: 4.26, todayCost: 3.1, currency: 'BRL' });
    t.set.clock(at(20, 59));
    t.w.tick();
    check(t.sent.length === 0, 'before the hour: nothing');
    t.set.clock(at(21, 0));
    t.w.tick();
    const rep = t.sent[0];
    check(t.sent.length === 1 && rep.type === 'daily' && rep.acc === undefined, 'at the hour: one daily report');
    check(/Conta 1: 42 capturados · ✨ 1 · Nv 1100 → 1103 \(\+3\) · Coins \+250[.,]500 · Gemas -15/.test(rep.text) && /Conta 2: 7 capturados · Coins -200/.test(rep.text) && !/Conta 2:.*Gemas/.test(rep.text) && /Energia: 4\.3 kWh/.test(rep.text) && /Resumo do dia · 17\/12/.test(rep.title), `the report lists captures, shinies, levels and energy:\n${rep.text}`);
    t.w.tick();
    check(t.sent.length === 1, 'sent once a day');
    t.set.clock(at(0, 5, 18));
    t.w.tick();
    check(t.sent.length === 1 && t.w._state().day.date === '2026-12-18' && t.w._state().day.accounts[1].captured === 0 && t.w._state().day.accounts[1].shinyCaught === 0 && t.w._state().day.accounts[1].levelStart === 1103, 'a new day starts with clean counters, from where the last one ended');
    // a report at midnight describes the day that just ended, not the one that has only started
    t = mk();
    t.set.cfg({ dailyHour: 0 });
    t.set.clock(at(15, 0));
    t.w.record(1, { captured: 12, shinyCaught: 2 });
    t.w.onFrame(1, null, JSON.stringify({ t: 'estado', estado: { gold: 1000 } }));
    t.w.onFrame(1, null, JSON.stringify({ t: 'estado', estado: { gold: 4000 } }));
    t.set.en({ month: '2026-12', monthCost: 5, priced: true, todayKwh: 2.5, todayCost: 1.5, currency: 'BRL' });
    t.set.clock(at(23, 58));
    t.w.tick();
    check(t.sent.length === 0, 'the midnight report waits for midnight');
    t.set.en({ month: '2026-12', monthCost: 6, priced: true, todayKwh: 0.1, todayCost: 0.05, currency: 'BRL' }); // the new day's electricity must not leak in
    t.set.clock(at(0, 1, 18));
    t.w.onFrame(1, null, JSON.stringify({ t: 'estado', estado: { gold: 4500 } }));
    t.w.tick();
    const mid = t.sent[0];
    check(t.sent.length === 1 && /17\/12/.test(mid.title) && /Conta 1: 12 capturados · ✨ 2 · Coins \+3[.,]000/.test(mid.text) && /Energia: 2\.5 kWh/.test(mid.text), `00:00 sends the day that ended (17/12), with its own numbers:\n${mid.title}\n${mid.text}`);
    check(t.w._state().day.accounts[1].coinsStart === 4000 && t.w._state().day.accounts[1].coinsNow === 4500, 'the new day starts from the closing balance of the last one');
    t = mk();
    t.set.cfg({ dailyHour: 10 });
    t.set.clock(at(13, 0));
    t.w.tick();
    check(t.sent.length === 0, 'more than 2 hours past the chosen hour: skipped for today (never a surprise report at night)');
    t.set.clock(at(12, 59));
    t.w.tick();
    check(t.sent.length === 1, 'but still sent within the 2 hours');
    t = mk();
    t.set.clock(at(22, 30));
    t.w.tick();
    check(t.sent.length === 1 && /Nada a relatar/.test(t.sent[0].text), 'a late start still sends it, and says so when there is nothing');
    t = mk();
    t.set.on({ daily: false });
    t.set.clock(at(21, 5));
    t.w.tick();
    check(t.sent.length === 0, 'daily off: nothing');

    // ---- state survives a restart ----
    t = mk();
    t.set.cfg({ levelGoal: 100 });
    await t.w.onTick({ id: 1 }, page('150'));
    await sleep(10);
    t.w.record(1, { captured: 5 });
    t.w.save();
    check(t.sent.length === 1 && t.saved().levelDone['1:100'] === true && t.saved().day.accounts[1].captured === 5, 'the state is saved (what was announced, and the day)');
    const sent2 = [];
    const w2 = W.createWatch({ emit: (e) => sent2.push(e), wants: () => true, settings: () => ({ levelGoal: 100 }), now: () => at(10, 30), timers: false, state: { get: () => t.saved(), set: () => {} } });
    await w2.onTick({ id: 1 }, page('151'));
    await sleep(10);
    check(sent2.length === 0 && w2._state().day.accounts[1].captured === 5, 'after a restart the goal is not announced again and the day is kept');
  } catch (err) {
    console.error(err);
    check(false, `unexpected error: ${err.message}`);
  }
  finish();
});
