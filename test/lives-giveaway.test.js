// Giveaway entry flow (src/lives/giveaway.js) with a fake driver: follow before sending, retry while the chat is locked, give up on time.
const { app, check, finish } = require('./helpers');
const g = require('../src/lives/giveaway');

const fake = (o = {}) => {
  const calls = [];
  const sends = [...(o.sends ?? ['sent'])];
  return {
    calls,
    load: async () => { calls.push('load'); return o.load ?? true; },
    status: async () => ({ login: o.login ?? true, following: o.following ?? true, input: true }),
    follow: async () => { calls.push('follow'); return o.follow ?? true; },
    send: async () => { calls.push('send'); return sends.length > 1 ? sends.shift() : sends[0]; },
  };
};
const fast = { retryMs: 10, maxMs: 1000, sleep: async () => {} };

app.whenReady().then(async () => {
  try {
    let d = fake();
    let r = await g.enter(d, '!join', fast);
    check(r.ok && !r.followed && d.calls.join() === 'load,send', 'giveaway: already following goes straight to the message');
    d = fake({ following: false });
    r = await g.enter(d, '!join', fast);
    check(r.ok && r.followed && d.calls.join() === 'load,follow,send', 'giveaway: follows first, then sends');
    d = fake({ following: false, sends: ['locked', 'locked', 'sent'] });
    r = await g.enter(d, '!join', fast);
    check(r.ok && d.calls.filter((c) => c === 'send').length === 3, 'giveaway: retries while the chat is locked after the follow');
    let clock = 0;
    d = fake({ sends: ['locked'] });
    r = await g.enter(d, '!join', { retryMs: 100, maxMs: 350, sleep: async (ms) => { clock += ms; }, now: () => clock });
    check(!r.ok && r.reason === 'timeout', 'giveaway: gives up when the time runs out');
    check((await g.enter(fake({ login: false }), 'x', fast)).reason === 'login', 'giveaway: no login stops the account');
    check((await g.enter(fake({ load: false }), 'x', fast)).reason === 'load', 'giveaway: a page that does not open stops the account');
    check((await g.enter(fake({ following: false, follow: false }), 'x', fast)).reason === 'follow', 'giveaway: a failed follow stops the account');
    check(g.cleanMessage('  !join \n  now ') === '!join now' && g.cleanMessage('   ') === '', 'giveaway: the message is one trimmed line');

    // what the window remembers: Kick is the default site; the last channel and keyword come back per site
    const none = g.normalizeLast(null);
    check(none.site === 'kick' && none.sites.kick.channel === '' && none.sites.twitch.message === '', 'giveaway: with no history the site is Kick and the fields are empty');
    let last = g.remember(null, { site: 'twitch', channel: 'Biscoitao', message: ' !join  now ' });
    check(last.site === 'twitch' && last.sites.twitch.channel === 'biscoitao' && last.sites.twitch.message === '!join now', 'giveaway: remembers the site, channel (lowercase) and keyword');
    last = g.remember(last, { site: 'kick', channel: 'yetz', message: '!sorteio' });
    check(last.site === 'kick' && last.sites.kick.channel === 'yetz' && last.sites.twitch.channel === 'biscoitao', 'giveaway: each site keeps its own last channel and keyword');
    const bad = g.normalizeLast({ site: 'nope', sites: { kick: { channel: 'bad channel!', message: 5 } } });
    check(bad.site === 'kick' && bad.sites.kick.channel === '', 'giveaway: invalid saved values fall back');
  } catch (err) {
    check(false, `unexpected error: ${err.stack || err}`);
  }
  finish();
});
