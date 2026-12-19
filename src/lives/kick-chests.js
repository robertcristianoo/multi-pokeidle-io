// Kick reward chests (Christmas case, daily, weekly): tells when one is ready to be claimed. It only READS the account's
// own list (GET https://web.kick.com/api/v1/gamification/challenges, with the account's Kick session, seen in the site's own
// traffic on 2026-12-19). Claiming is never automated: each account opens its chests by hand on Kick.
//
// Shape used: { data: [{ id, name, recurrence: 'daily'|'weekly', status: 'claimable'|'claimed'|..., window: { starts_at, ends_at },
//               condition: { progress, threshold } }] }
const { t, getLang } = require('../i18n');

const ENDPOINT = 'https://web.kick.com/api/v1/gamification/challenges';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const TIMEOUT_MS = 15 * 1000;
const EVERY_MS = 15 * 60 * 1000; // a chest unlocks after the watch time, so a quarter of an hour late at most

// Pure: the chests that can be claimed right now.
function readClaimable(json) {
  const list = Array.isArray(json?.data) ? json.data : [];
  return list
    .filter((c) => c && typeof c === 'object' && c.status === 'claimable' && typeof c.id === 'string')
    .map((c) => ({
      id: c.id,
      name: String(c.name ?? '').slice(0, 60),
      recurrence: c.recurrence === 'weekly' ? 'weekly' : 'daily',
      startsAt: c.window?.starts_at ?? '',
      endsAt: c.window?.ends_at ?? '',
    }));
}

// The text of one alert: { title, text }.
function describe(label, chest) {
  const end = Date.parse(chest.endsAt);
  const time = Number.isFinite(end) ? new Date(end).toLocaleTimeString(getLang(), { hour: '2-digit', minute: '2-digit' }) : '';
  return {
    title: t('notifier.msg.chest.title', { account: label, chest: chest.name || t(`notifier.msg.chest.${chest.recurrence}`) }),
    text: time ? t('notifier.msg.chest.text', { time }) : t('notifier.msg.chest.textNoTime'),
  };
}

// accounts(): [{ acc, fetchFn, token }] of the accounts with a Kick login; onReady(acc, chest) is called ONCE per chest and
// reset window (a restart may repeat it once: that is harmless, the chest is still waiting).
function createChestWatcher({ accounts, onReady, now = () => Date.now() }) {
  const told = new Set();
  let busy = false;
  let last = -Infinity;

  async function ask(a) {
    const r = await a.fetchFn(ENDPOINT, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', 'x-app-platform': 'web', Referer: 'https://kick.com', Authorization: `Bearer ${a.token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return r.ok ? readClaimable(await r.json().catch(() => null)) : [];
  }

  async function check() {
    if (busy) return;
    busy = true;
    last = now();
    try {
      for (const a of await accounts()) {
        if (!a?.token) continue;
        let ready = [];
        try { ready = await ask(a); } catch { continue; } // Kick unreachable or blocked: try again next time
        for (const chest of ready) {
          const key = `${a.acc}:${chest.id}:${chest.startsAt}`;
          if (told.has(key)) continue;
          told.add(key);
          try { onReady(a.acc, chest); } catch { /* an alert must never stop the watch */ }
        }
      }
    } finally { busy = false; }
  }

  // called every second by the lives cycle; asks Kick only when the interval is over
  const tick = async () => { if (now() - last >= EVERY_MS) await check(); };
  return { check, tick };
}

module.exports = { readClaimable, describe, createChestWatcher, ENDPOINT, EVERY_MS };
