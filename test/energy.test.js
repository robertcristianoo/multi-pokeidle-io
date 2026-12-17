// Power usage monitor: GPU line parsing, CPU utilization, the watt model, per-day integration and aggregation,
// gap handling, persistence and the tariff behavior (one price per month: the whole month is charged at it, other months are untouched).
const { app, check, finish, waitFor, sleep } = require('./helpers');
require('../src/i18n').setLang('pt-BR');
const fs = require('fs');
const path = require('path');
const E = require('../src/energy');

const cpus = (...cores) => cores.map(([user, idle]) => ({ times: { user, nice: 0, sys: 0, irq: 0, idle } }));
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

app.whenReady().then(async () => {
  try {
    // GPU line parsing
    const g = E.parseGpuLine('0, 35.90');
    check(g && g.index === 0 && g.watts === 35.9, 'nvidia-smi line: index and watts');
    check(E.parseGpuLine('1, [N/A]') === null && E.parseGpuLine('') === null && E.parseGpuLine('garbage') === null, 'N/A and garbage lines give null');
    check(E.parseGpuLine('0, 12,5').watts === 12.5, 'decimal comma is accepted');

    // CPU utilization from two snapshots
    check(approx(E.cpuUtilization(cpus([0, 0], [0, 0]), cpus([50, 50], [10, 90])), 0.3), 'utilization = busy / total over all cores (0.3)');
    check(E.cpuUtilization(null, cpus([1, 1])) === 0 && E.cpuUtilization(cpus([1, 1]), cpus([1, 1], [2, 2])) === 0, 'no baseline or core count change: 0');

    // watt model
    const s = E.sanitizeSettings({ cpuIdleW: 20, cpuMaxW: 100, baseW: 40, psuEff: 80, extraW: 30 });
    const idle = E.estimateWatts({ util: 0, gpuW: 20, appUtil: 0 }, s);
    check(approx(idle.wall, (20 + 20 + 40) / 0.8 + 30) && idle.gpuMeasured, `idle at the wall: ${idle.wall} W`);
    const full = E.estimateWatts({ util: 1, gpuW: null, appUtil: 0.5 }, s);
    check(approx(full.cpu, 100) && !full.gpuMeasured && approx(full.gpu, s.gpuFallbackW), 'full load uses the CPU max and the GPU fallback when there is no sensor');
    check(approx(full.app, (80 * 0.5) / 0.8), `app share = dynamic CPU power only: ${full.app} W`);

    // settings are sanitized
    const bad = E.sanitizeSettings({ prices: { '2026-12': '0,85432', bad: 1, '2026-13': 2 }, currency: 'XXX', uf: 'sp', cpuIdleW: 'abc', cpuMaxW: -5, psuEff: 5, utility: 'x'.repeat(200) });
    check(bad.prices['2026-12'] === 0.85432 && Object.keys(bad.prices).length === 1 && bad.currency === 'BRL' && bad.uf === '' && bad.psuEff === 50 && bad.utility.length === 60, 'price accepts a comma with 5 decimals; invalid values fall back');
    check(bad.cpuMaxW >= bad.cpuIdleW, 'full load is never below idle');
    check(E.sanitizeSettings({ uf: 'SP' }).uf === 'SP', 'state code kept');

    // day / week / month keys and integration
    check(E.weekKey('2026-12-16') === '2026-12-14' && E.weekKey('2026-12-14') === '2026-12-14' && E.weekKey('2026-12-20') === '2026-12-14', 'weeks start on Monday');
    check(E.weekKey('2027-01-01') === '2026-12-28', 'a week can span two years');
    const days = {};
    const noon = new Date(2026, 11, 16, 12, 0, 0).getTime();
    E.addSample(days, noon, 3600, 200, 20); // 200 W for one hour
    const day = days['2026-12-16'];
    check(approx(day.wh, 200) && approx(day.appWh, 20) && day.sec === 3600, '200 W for 1 h = 200 Wh');

    // aggregation over days
    const many = {};
    for (let i = 0; i < 10; i++) E.addSample(many, new Date(2026, 11, 7 + i, 12).getTime(), 3600, 100, 10); // 7..16 December, 0.1 kWh each
    E.addSample(many, new Date(2026, 10, 30, 12).getTime(), 3600, 100, 10); // 30 November
    const sum = E.summarize(many, noon, { '2026-12': 0.5, '2026-11': 2 });
    check(approx(sum.today.kwh, 0.1) && approx(sum.today.cost, 0.05), 'today');
    check(approx(sum.month.cost, 0.5) && approx(sum.monthly[0].cost, 0.2) && sum.monthly[0].price === 2, `each month is charged at its own price (Dec ${sum.month.cost}, Nov ${sum.monthly[0].cost})`);
    check(sum.projection.priced && approx(sum.projection.cost, 0.1 * 31 * 0.5), 'projection uses the current month price');
    check(!E.summarize(many, noon, {}).month.priced, 'no price registered: not priced');
    check(approx(sum.week.kwh, 0.3), `this week (Mon 14..Wed 16) = 0.3 kWh: ${sum.week.kwh}`);
    check(approx(sum.month.kwh, 1.0), `this month = 1.0 kWh (the November day is not in it): ${sum.month.kwh}`);
    check(sum.monthly.length === 2 && sum.weekly.length === 3 && sum.daily.length === 11, `history groups: ${sum.monthly.length} months, ${sum.weekly.length} weeks, ${sum.daily.length} days`);
    check(approx(sum.projection.kwh, 0.1 * 31), `projection = daily average x 31 days: ${sum.projection.kwh}`);
    check(E.summarize({}, noon).projection === null, 'no history: no projection');
    const old = { '2024-01-01': { wh: 1, appWh: 0, sec: 1, cost: 0 }, '2026-12-16': { wh: 1, appWh: 0, sec: 1, cost: 0 } };
    E.prune(old, noon);
    check(!old['2024-01-01'] && old['2026-12-16'], 'old days are pruned');

    // controller with a fake clock, CPU, process metrics and GPU sensor
    const dir = path.join(process.env.PKMULTI_TEST_DATA, 'energy');
    let clock = noon;
    let snap = cpus([0, 0], [0, 0]);
    let gpuW = 30;
    const gpu = { read: () => gpuW, start() {}, stop() {} };
    const mk = () => E.createEnergy({ dataDir: dir, now: () => clock, readCpus: () => snap, readMetrics: () => [{ cpu: { percentCPUUsage: 20 } }], gpu });
    const ctl = mk();
    ctl.start();
    ctl.setSettings({ price: '1', cpuIdleW: 10, cpuMaxW: 110, baseW: 30, psuEff: 100, extraW: 0 });
    clock += 5000;
    snap = cpus([50, 50], [50, 50]); // 50% busy
    const live = ctl.tick();
    check(approx(live.wall, 10 + 100 * 0.5 + 30 + 30), `live reading: 10 + 50 + 30 GPU + 30 base = 120 W (${live.wall})`);
    check(approx(live.appUtil, 0.1), 'app utilization = 20% of one core over 2 cores = 0.1');
    const first = ctl.model().totals.today;
    check(approx(first.kwh, (120 * 5) / 3600 / 1000), 'five seconds are integrated');

    clock += 60 * 60 * 1000; // a one-hour gap (sleep): not counted
    snap = cpus([100, 100], [100, 100]);
    ctl.tick();
    check(approx(ctl.model().totals.today.kwh, first.kwh), 'a sleep gap is not integrated');
    clock += 5000;
    snap = cpus([150, 150], [150, 150]);
    ctl.tick();
    check(ctl.model().totals.today.kwh > first.kwh, 'counting resumes after the gap');

    // the price belongs to the month: changing it re-prices the WHOLE month (past readings included)
    const kwhNow = ctl.model().totals.month.kwh;
    check(approx(ctl.model().totals.month.cost, kwhNow * 1), 'month charged at its registered price');
    ctl.setSettings({ price: '5' });
    check(approx(ctl.model().totals.month.cost, kwhNow * 5), 'editing the month price re-prices that whole month');
    ctl.setSettings({ price: '3', priceMonth: '2026-11' });
    check(ctl.model().settings.prices['2026-11'] === 3 && approx(ctl.model().totals.month.cost, kwhNow * 5), 'editing another month leaves this one untouched');

    // a new month inherits the previous price and keeps it when the old month is edited later
    clock = new Date(2027, 0, 2, 12).getTime();
    snap = cpus([300, 300], [300, 300]);
    ctl.tick(); // first reading after a long gap: not integrated
    clock += 5000;
    snap = cpus([350, 350], [350, 350]);
    ctl.tick();
    check(ctl.model().settings.prices['2027-01'] === 5 && ctl.model().currentMonth === '2027-01', 'new month inherits the previous month price');
    check(ctl.model().totals.today.kwh > 0 && approx(ctl.model().totals.today.cost, ctl.model().totals.today.kwh * 5), 'new month readings use the inherited price');
    ctl.setSettings({ price: '9', priceMonth: '2026-12' });
    check(ctl.model().settings.prices['2027-01'] === 5 && ctl.model().settings.prices['2026-12'] === 9, 'editing December does not leak into January');

    // persistence
    ctl.stop();
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'energy.json'), 'utf8'));
    check(saved.settings.prices['2027-01'] === 5 && saved.settings.prices['2026-12'] === 9 && saved.days['2026-12-16'] && !fs.existsSync(path.join(dir, 'energy.json.tmp')), 'history and settings written atomically');
    const again = mk();
    check(approx(again.model().totals.today.kwh, ctl.model().totals.today.kwh) && again.model().settings.prices['2026-12'] === 9, 'history and monthly prices survive a restart');
    fs.writeFileSync(path.join(dir, 'energy.json'), JSON.stringify({ settings: { price: 0.7 }, days: { '2026-11-10': { wh: 1000, sec: 3600, cost: 99 } } }));
    const mig = mk().model();
    check(mig.settings.prices['2026-11'] === 0.7 && mig.settings.prices[mig.currentMonth] === 0.7, 'the single price of the first version becomes the price of the recorded months');
    fs.writeFileSync(path.join(dir, 'energy.json'), '{ not json');
    check(mk().model().trackedDays === 0, 'a corrupted file starts empty without crashing');

    // the window: opens, renders the live reading and saves the tariff typed with a comma
    const { BrowserWindow } = require('electron');
    const wctl = mk();
    wctl.setSettings({ price: 0, priceMonth: wctl.model().currentMonth });
    clock += 5000;
    snap = cpus([0, 0], [0, 0]);
    wctl.start();
    clock += 5000;
    snap = cpus([10, 90], [10, 90]);
    wctl.tick();
    wctl.show();
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
    await waitFor(() => !win.webContents.isLoading(), 8000);
    await sleep(600);
    const run = (js) => win.webContents.executeJavaScript(js);
    check(win.getTitle() === 'Consumo de energia', `window title in the current language: ${win.getTitle()}`);
    check(/\d+\s*W/.test(await run("document.getElementById('wall').textContent")), 'live watts are shown');
    check((await run("document.querySelectorAll('#cards .card').length")) === 4, 'four period cards');
    check((await run("document.getElementById('cards').textContent")).includes('informe o preço'), 'cost asks for the price while it is not set');
    await run("document.getElementById('price').value = '0,85432'; document.getElementById('uf').value = 'SP'; document.getElementById('save').click();");
    await sleep(500);
    const m = wctl.model().settings;
    const cur = wctl.model().currentMonth;
    check(m.prices[cur] === 0.85432 && m.uf === 'SP', `tariff saved from the window for the selected month: ${m.prices[cur]} / ${m.uf}`);
    check(!(await run("document.getElementById('cards').textContent")).includes('informe o preço'), 'cost shows once the price is set');
    wctl.stop();
    win.destroy();
  } catch (err) {
    check(false, `exception: ${err.stack || err}`);
  }
  finish();
});
