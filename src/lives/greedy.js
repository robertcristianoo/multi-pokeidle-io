// Greedy live order: of the channels that are live, watch first the ones closest to a redeem, so the points of every hour turn into
// a bonus sooner instead of piling up on a channel that has just been redeemed (or never watched) only because it comes first in
// the list. Points only grow while a channel is watched, so the balance last seen of a closed channel is still its balance.
// Pure module (no Electron, no network): the manager hands in what it knows about each channel.
const { baseCost } = require('../points/sites');

const isInt = (v) => Number.isInteger(v);

/**
 * The price of the redeem the account is waiting for on a channel, from a raw read (kickReadAsync / twitchReadAsync JSON): the
 * cheapest enabled price among the chosen bonuses `keys` (all of them added up with `combo`). Null when the read cannot tell
 * (bad JSON) or the channel has none of the chosen bonuses enabled.
 */
function costOf(read, keys, combo = false) {
  let root;
  try { root = JSON.parse(read); } catch { return null; }
  const options = Array.isArray(root?.options) ? root.options : [];
  const prices = [];
  for (const key of keys) {
    const o = options.find((x) => x.key === key);
    const cost = o ? (isInt(o.cheapest) ? o.cheapest : o.cost) : null;
    if (isInt(cost)) prices.push(cost);
  }
  if (!prices.length) return null;
  return combo ? prices.reduce((s, v) => s + v, 0) : Math.min(...prices);
}

/** The standard price when the channel has not been read: the same rule as costOf, on the standard prices of the site. */
function standardCost(keys, site, combo = false) {
  const prices = keys.map((k) => baseCost(k, site)).filter(isInt);
  if (!prices.length) return null;
  return combo ? prices.reduce((s, v) => s + v, 0) : Math.min(...prices);
}

/**
 * Orders `channels` (the user's priority order, subscribed channels already first) for opening: the subscribed channels stay in
 * front, then the channels by how few points are missing to the redeem (fewest first). Channels with no known balance, or whose
 * bonus is paused or disabled, go after the known ones, and every tie keeps the user's priority.
 * `known(channel)` = { points, cost, paused } | null; `fallbackCost` = the price used when a channel has no price of its own.
 */
function order(channels, { subs = [], known = () => null, fallbackCost = null } = {}) {
  const sub = new Set(subs);
  const rows = channels.map((channel, index) => {
    const k = known(channel);
    const cost = isInt(k?.cost) ? k.cost : fallbackCost;
    const usable = k && isInt(k.points) && isInt(cost) && !k.paused;
    return { channel, index, sub: sub.has(channel), missing: usable ? Math.max(0, cost - k.points) : null };
  });
  const rank = (r) => (r.sub ? 0 : r.missing === null ? 2 : 1);
  rows.sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? a.missing - b.missing : 0) || a.index - b.index);
  return rows.map((r) => r.channel);
}

module.exports = { order, costOf, standardCost };
