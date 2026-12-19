// Kick chest alerts: reads only the claimable chests, tells each one once per window, never claims anything.
require('../src/i18n').setLang('pt-BR');
const { app, check, finish } = require('./helpers');
const K = require('../src/lives/kick-chests');

const chest = (over) => ({ id: 'c1', name: 'Daily Reward', recurrence: 'daily', status: 'claimable', window: { starts_at: '2026-12-19T00:00:00Z', ends_at: '2026-12-20T00:00:00Z' }, condition: { progress: 60, threshold: 60 }, ...over });

app.whenReady().then(async () => {
  try {
    const r = K.readClaimable({ data: [chest(), chest({ id: 'c2', status: 'claimed' }), chest({ id: 'c3', recurrence: 'weekly', name: 'Weekly Reward' }), null, { status: 'claimable' }] });
    check(r.length === 2 && r[0].id === 'c1' && r[1].recurrence === 'weekly', 'only claimable chests with an id are read');
    check(K.readClaimable(null).length === 0 && K.readClaimable({ data: 'x' }).length === 0, 'an unexpected answer gives nothing');

    const m = K.describe('Conta A', r[0]);
    check(m.title.includes('Conta A') && m.title.includes('Daily Reward') && /\d{2}:\d{2}/.test(m.text), 'the alert names the account, the chest and the deadline');
    check(K.describe('A', { ...r[0], name: '' }).title.includes('diário'), 'a chest with no name falls back to its kind');

    let clock = 0;
    const calls = [];
    const answers = { 1: [chest()], 2: [] };
    const fetchFn = (acc) => async (url, init) => { calls.push({ acc, url, method: init.method, auth: init.headers.Authorization }); return { ok: true, json: async () => ({ data: answers[acc] }) }; };
    const told = [];
    const w = K.createChestWatcher({ now: () => clock, onReady: (acc, c) => told.push(`${acc}:${c.id}`), accounts: () => [{ acc: 1, fetchFn: fetchFn(1), token: 'T1' }, { acc: 2, fetchFn: fetchFn(2), token: 'T2' }, { acc: 3, fetchFn: fetchFn(3), token: null }] });
    await w.check();
    check(told.join() === '1:c1' && calls.length === 2, 'tells the ready chest and skips accounts without a Kick login');
    check(calls.every((c) => c.url === K.ENDPOINT && !c.method), 'only GET of the challenges list');
    await w.check();
    check(told.length === 1, 'the same chest in the same window is told once');
    answers[1] = [chest({ window: { starts_at: '2026-12-20T00:00:00Z', ends_at: '2026-12-21T00:00:00Z' } })];
    await w.check();
    check(told.length === 2, 'the next day the chest is told again');

    calls.length = 0; clock = 1000;
    check(typeof w.tick().then === 'function', 'tick always returns a promise (the lives cycle calls .catch on it)');
    await w.tick();
    check(calls.length === 0, 'tick does not ask before the interval');
    clock += K.EVERY_MS; await w.tick();
    check(calls.length === 2, 'tick asks once the interval is over');

    const bad = K.createChestWatcher({ onReady: () => { throw new Error('x'); }, accounts: () => [{ acc: 1, fetchFn: async () => { throw new Error('net'); }, token: 'T' }, { acc: 2, fetchFn: fetchFn(1), token: 'T' }] });
    await bad.check();
    check(true, 'a failing account or alert does not break the watch');
    finish();
  } catch (err) { console.error(err); process.exitCode = 1; app.quit(); }
});
