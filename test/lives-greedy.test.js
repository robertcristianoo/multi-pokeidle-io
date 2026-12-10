// Greedy live order (src/lives/greedy.js): subscribed first, then the fewest points missing to the redeem, unknown balances last.
const { app, check, finish } = require('./helpers');
const { order, costOf, standardCost } = require('../src/lives/greedy');

const J = JSON.stringify;
const mem = (o) => (ch) => o[ch] ?? null;

app.whenReady().then(() => {
  try {
    const chans = ['a', 'b', 'c', 'd', 'e'];
    const known = mem({ a: { points: 0, cost: 200 }, b: { points: 150, cost: 200 }, c: { points: 190, cost: 200 }, d: { points: 150, cost: 200 } });
    check(order(chans, { known }).join() === 'c,b,d,a,e', 'greedy: fewest points missing first, ties keep the user priority, unknown balance last');
    check(order(chans, { known, subs: ['e'] }).join() === 'e,c,b,d,a', 'greedy: subscribed channels stay in front');
    // a channel that just redeemed (balance back near zero) falls back to the user priority
    check(order(['x', 'y'], { known: mem({ x: { points: 5, cost: 200 }, y: { points: 5, cost: 200 } }) }).join() === 'x,y', 'greedy: equal balances keep the user priority');
    check(order(['p', 'q'], { known: mem({ p: { points: 500, cost: 200, paused: true }, q: { points: 10, cost: 200 } }) }).join() === 'q,p', 'greedy: a paused bonus does not hog the slot');
    check(order(['p', 'q'], { known: mem({ p: { points: 10 }, q: { points: 150 } }), fallbackCost: 200 }).join() === 'q,p', 'greedy: the standard price is used when the channel has none');
    check(order(['p', 'q'], {}).join() === 'p,q', 'greedy: nothing known keeps the user order');

    const read = J({ points: 10, options: [{ key: 'xp', cost: 300, cheapest: 250 }, { key: 'captura', cost: 500, cheapest: 500 }] });
    check(costOf(read, ['xp', 'captura']) === 250 && costOf(read, ['xp', 'captura'], true) === 750 && costOf(read, ['shiny']) === null && costOf('x', ['xp']) === null, 'costOf: cheapest enabled price, summed for the combo, null when unknown');
    check(standardCost(['xp'], 'kick') === 200 && standardCost(['xp'], 'twitch') === 300, 'standardCost: per site');
  } catch (err) {
    check(false, `unexpected error: ${err.stack || err}`);
  }
  finish();
});
