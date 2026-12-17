// Giveaway entry: opens one channel in every selected account, follows it when the account does not follow yet and sends the
// giveaway keyword in the chat. Channels often hold the first message back for some minutes after a follow (followers-only
// chat), so the send is retried until it goes through or the time runs out.
// This module has no Electron code: the page-side scripts are strings and the flow talks to a `driver` (see `enter`), so it is
// testable with a fake driver. The manager (index.js) builds the real driver on top of a hidden window per account.

const DEFAULT_RETRY_MS = 30 * 1000; // wait between two send attempts while the chat is locked
const DEFAULT_MAX_MS = 15 * 60 * 1000; // give up after this long without being able to send
const MAX_MESSAGE = 400; // Twitch allows 500 and Kick 500; stay below

const CHANNEL_URLS = {
  twitch: (ch) => `https://www.twitch.tv/${encodeURIComponent(ch)}`,
  kick: (ch) => `https://kick.com/${encodeURIComponent(ch)}`,
};

// Selectors of the chat box per site, tried in order (the sites change their markup now and then; the last one is a generic fallback).
const INPUT = {
  twitch: ['[data-a-target="chat-input"]', '[data-test-selector="chat-input"]', '[role="textbox"]'],
  kick: ['[data-testid="chat-input"]', '.editor-input[contenteditable]', '#chat-input', '[role="textbox"]', 'div[contenteditable="true"]'],
};

const sel = (site) => JSON.stringify(INPUT[site]);

// Reads the page: { login, following, input } where following is true | false | null (not rendered yet).
function statusScript(site) {
  return `(() => {
    const q = (s) => document.querySelector(s);
    const text = (b) => (b.textContent || '').trim();
    const buttons = [...document.querySelectorAll('button, a[role="button"]')];
    const byText = (re) => buttons.find((b) => re.test(text(b)));
    const site = ${JSON.stringify(site)};
    let login = true, following = null;
    if (site === 'twitch') {
      if (q('[data-a-target="login-button"]')) login = false;
      if (q('[data-a-target="unfollow-button"]')) following = true;
      else if (q('[data-a-target="follow-button"]')) following = false;
    } else {
      if (byText(/^(log ?in|entrar|iniciar sesi[oó]n)$/i)) login = false;
      if (byText(/^(following|seguindo|siguiendo|unfollow|deixar de seguir)$/i)) following = true;
      else if (byText(/^(follow|seguir)$/i)) following = false;
    }
    const input = ${sel(site)}.some((s) => q(s));
    return JSON.stringify({ login, following, input });
  })()`;
}

// Clicks the follow button ('clicked' | 'none').
function followScript(site) {
  return `(() => {
    const site = ${JSON.stringify(site)};
    let b = site === 'twitch' ? document.querySelector('[data-a-target="follow-button"]') : null;
    if (!b) b = [...document.querySelectorAll('button')].find((x) => /^(follow|seguir)$/i.test((x.textContent || '').trim()));
    if (!b) return 'none';
    b.click();
    return 'clicked';
  })()`;
}

// Focuses the chat box and clears it ('ok' | 'none' | 'disabled').
function focusScript(site) {
  return `(() => {
    let el = null;
    for (const s of ${sel(site)}) { el = document.querySelector(s); if (el) break; }
    if (!el) return 'none';
    if (el.disabled || el.getAttribute('contenteditable') === 'false' || el.getAttribute('aria-disabled') === 'true') return 'disabled';
    el.focus();
    if ('value' in el) { el.select(); } else { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    return 'ok';
  })()`;
}

// After typing and Enter: 'sent' when the chat box is empty again and the message shows up in the page, 'stuck' otherwise.
function checkScript(site, message) {
  return `(() => {
    let el = null;
    for (const s of ${sel(site)}) { el = document.querySelector(s); if (el) break; }
    const left = el ? ('value' in el ? el.value : el.textContent) : '';
    if ((left || '').trim()) return 'stuck';
    return document.body.innerText.includes(${JSON.stringify(message)}) ? 'sent' : 'stuck';
  })()`;
}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs the entry of ONE account. `driver` = { load(), status() -> { login, following, input }, follow() -> bool,
 * send(message) -> 'sent' | 'locked' | 'stuck' }. `report(step, extra)` receives the progress ('loading', 'following', 'followed',
 * 'waiting', 'sending'). Returns { ok: true, followed } or { ok: false, reason: 'login' | 'load' | 'follow' | 'timeout', followed }.
 */
async function enter(driver, message, { retryMs = DEFAULT_RETRY_MS, maxMs = DEFAULT_MAX_MS, sleep = sleepMs, now = Date.now, report = () => {} } = {}) {
  report('loading');
  if (!(await driver.load())) return { ok: false, reason: 'load', followed: false };
  const st = await driver.status();
  if (!st?.login) return { ok: false, reason: 'login', followed: false };
  let followed = false;
  if (st.following === false) {
    report('following');
    if (!(await driver.follow())) return { ok: false, reason: 'follow', followed };
    followed = true;
    report('followed');
  }
  const deadline = now() + maxMs;
  for (let attempt = 1; ; attempt++) {
    report('sending', { attempt });
    const res = await driver.send(message);
    if (res === 'sent') return { ok: true, followed };
    if (now() + retryMs > deadline) return { ok: false, reason: 'timeout', followed };
    report('waiting', { attempt, locked: res === 'locked' });
    await sleep(retryMs);
  }
}

// Cleans what the window sends: one line, trimmed, within the limit. Empty means invalid.
const cleanMessage = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_MESSAGE);

// What the window remembers between runs: the site used last and, per site, the last channel and keyword. Kick is the default site.
const SITES = ['kick', 'twitch'];
const DEFAULT_SITE = 'kick';

function normalizeLast(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const sites = {};
  for (const site of SITES) {
    const s = r.sites && typeof r.sites === 'object' ? r.sites[site] : null;
    const channel = String(s?.channel ?? '').trim().toLowerCase();
    sites[site] = { channel: /^[a-z0-9_]{1,40}$/.test(channel) ? channel : '', message: cleanMessage(s?.message) };
  }
  return { site: SITES.includes(r.site) ? r.site : DEFAULT_SITE, sites };
}

// Records a run's site, channel and keyword on top of what was saved. Other sites keep their own last values.
const remember = (last, { site, channel, message }) => {
  const prev = normalizeLast(last);
  return normalizeLast({ site, sites: { ...prev.sites, [site]: { channel, message } } });
};

module.exports = { enter, cleanMessage, normalizeLast, remember, DEFAULT_SITE, statusScript, followScript, focusScript, checkScript, CHANNEL_URLS, DEFAULT_RETRY_MS, DEFAULT_MAX_MS, MAX_MESSAGE };
