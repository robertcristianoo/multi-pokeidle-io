// Phone notifications: config validation, the request of each service (ntfy, Telegram, Discord), the filters (master switch,
// event types, muted accounts), anti-spam, retries, error classes, secret sealing and the Telegram chat detection.
// No network: `fetchImpl` is a fake that records the calls.
const { app, check, finish } = require('./helpers');
require('../src/i18n').setLang('pt-BR');
const N = require('../src/notifier');

const TOKEN = '123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ-_0123456';
const HOOK = 'https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz-_0123456789';
const TOPIC = 'pokeidle-0123456789abcdef0123';

function memStore(initial = {}) {
  let data = initial;
  return { get: () => data, set: (v) => { data = JSON.parse(JSON.stringify(v)); }, peek: () => data };
}

// Fake network: responds with the next status in `statuses` (or 200); records every call.
function fakeNet(statuses = [], body = null) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, json: init?.body ? JSON.parse(init.body) : null });
    const next = statuses.length ? statuses.shift() : 200;
    if (next === 'throw') throw new Error('offline');
    return { ok: next >= 200 && next < 300, status: next, json: async () => body };
  };
  return { calls, fetchImpl };
}

const full = () => ({
  enabled: true,
  ntfy: { on: true, topic: TOPIC },
  telegram: { on: true, token: TOKEN, chatId: '987654321' },
  discord: { on: true, webhook: HOOK },
});
const make = (initial, net, extra = {}) => N.createNotifier({ store: memStore(initial), fetchImpl: net.fetchImpl, sleep: async () => {}, retryDelays: [0, 0], ...extra });

app.whenReady().then(async () => {
  try {
    // ---- validation ----
    const d = N.sanitizeConfig(null);
    check(d.enabled === false && !d.ntfy.on && !d.telegram.on && !d.discord.on, 'default: everything off');
    check(d.ntfy.server === 'https://ntfy.sh' && d.events.stall === true && d.events.shiny === true, 'default server is ntfy.sh and the events start on');
    check(d.events.capture === false && d.captureDigestMin === 60, 'the capture summary starts off, every hour (captures are the noisy event)');
    check(d.dailyHour === 21 && N.sanitizeConfig({ dailyHour: '' }).dailyHour === 21 && N.sanitizeConfig({ dailyHour: 0 }).dailyHour === 0 && N.sanitizeConfig({ dailyHour: 99 }).dailyHour === 23, 'daily report hour: 21h by default, 0 is a real choice, clamped to 0-23');
    check(d.levelGoal === 0 && N.sanitizeConfig({ levelGoal: '1.200' }).levelGoal === 1200 && N.sanitizeConfig({ levelGoal: '1,200' }).levelGoal === 1200 && N.sanitizeConfig({ levelGoal: '1200' }).levelGoal === 1200 && N.sanitizeConfig({ energyLimit: '49,90' }).energyLimit === 49.9 && N.sanitizeConfig({ ballsLowAt: -5 }).ballsLowAt === 0, 'goal, threshold and limit: numbers only, never negative, comma decimals accepted');
    check(N.sanitizeConfig({ captureDigestMin: 90 }).captureDigestMin === 90 && N.sanitizeConfig({ captureDigestMin: 7 }).captureDigestMin === 10 && N.sanitizeConfig({ captureDigestMin: 'abc' }).captureDigestMin === 60, 'the summary interval is a free value in minutes, kept between 10 and a day');
    const bad = N.sanitizeConfig({ ntfy: { topic: 'a b!' }, telegram: { token: 'abc', chatId: 'x' }, discord: { webhook: 'https://evil.example/api/webhooks/1/2' } });
    check(bad.ntfy.topic === '' && bad.telegram.token === '' && bad.telegram.chatId === '' && bad.discord.webhook === '', 'malformed topic, token, chat and webhook are dropped');
    check(N.sanitizeConfig({ ntfy: { server: 'ftp://x' } }).ntfy.server === 'https://ntfy.sh', 'non-http server falls back to the default');
    check(N.sanitizeConfig({ ntfy: { server: 'https://ntfy.my.org/base/' } }).ntfy.server === 'https://ntfy.my.org/base', 'custom server keeps the path without the trailing slash');
    check(N.sanitizeConfig({ discord: { webhook: HOOK.replace('discord.com', 'discordapp.com') } }).discord.webhook !== '', 'discordapp.com webhook is accepted');
    check(N.sanitizeConfig({ telegram: { chatId: '@my_channel' } }).telegram.chatId === '@my_channel', 'a @channel chat is accepted');
    check(N.sanitizeConfig({ mutedAccounts: [2, '3', 2, -1, 'x', 5000] }).mutedAccounts.join() === '2,3', 'muted accounts: integers only, unique, sorted');
    check(/^pokeidle-[0-9a-f]{20}$/.test(N.generateTopic()) && N.TOPIC_RE.test(N.generateTopic()) && N.generateTopic() !== N.generateTopic(), 'generated topics are long, random and valid');

    // ---- the request of each service ----
    const cfg = N.sanitizeConfig(full());
    const ntfy = N.buildNtfyRequest(cfg, { title: 'Shiny ✨', text: 'Charizard' });
    check(ntfy.url === 'https://ntfy.sh' && ntfy.json.topic === TOPIC && ntfy.json.title === 'Shiny ✨', 'ntfy: JSON publish with the topic in the body (UTF-8 safe)');
    const tg = N.buildTelegramRequest(cfg, { title: 'A', text: 'B' });
    check(tg.url === `https://api.telegram.org/bot${TOKEN}/sendMessage` && tg.json.chat_id === '987654321' && tg.json.text === 'A\nB', 'telegram: sendMessage with the chat id and "title\\ntext"');
    const dc = N.buildDiscordRequest(cfg, { title: 'A', text: 'B @everyone' });
    check(dc.url === HOOK && dc.json.content === '**A**\nB @everyone' && dc.json.allowed_mentions.parse.length === 0, 'discord: webhook with mentions disabled (no @everyone from game text)');
    check(N.buildDiscordRequest(cfg, { title: 'x'.repeat(5000), text: '' }).json.content.length <= 2000, 'long text is clipped under the Discord limit');
    check(!N.isReady('telegram', N.sanitizeConfig({ telegram: { token: TOKEN } })) && N.isReady('telegram', cfg), 'telegram needs the token and the chat');

    // ---- emit: filters ----
    let net = fakeNet();
    let n = make(full(), net);
    let to = await n.emit({ type: 'stall', title: 'Stalled', text: 'Account 1' });
    check(to.join() === 'ntfy,telegram,discord' && net.calls.length === 3, 'an event goes to every service that is on and ready');

    net = fakeNet();
    n = make({ ...full(), enabled: false }, net);
    check((await n.emit({ type: 'stall', title: 'x' })).length === 0 && net.calls.length === 0, 'master switch off: nothing is sent');

    net = fakeNet();
    n = make({ ...full(), events: { stall: false } }, net);
    check((await n.emit({ type: 'stall', title: 'x' })).length === 0 && (await n.emit({ type: 'supplies', title: 'y' })).length === 3, 'a disabled event type is skipped, the others still go');

    // ---- optional events (registered by a module that may or may not be installed) ----
    net = fakeNet();
    n = make({ ...full() }, net);
    check((await n.emit({ type: 'extra-thing', title: 'z' })).length === 0 && !n.wants('extra-thing') && !n.model().eventTypes.includes('extra-thing'), 'an event nobody registered is ignored and not listed');
    check(n.registerEvent('extra-thing', { name: () => 'Extra thing', desc: () => 'Something optional' }) === true, 'a module can register its event');
    check(n.registerEvent('Bad Name!', { name: () => 'x', desc: () => 'x' }) === false && n.registerEvent('shiny', { name: () => 'x', desc: () => 'x' }) === false && n.registerEvent('ok-type', { name: 'x' }) === false, 'a bad name, a built-in name or missing texts are refused');
    check(n.model().eventTypes.at(-1) === 'extra-thing' && n.model().eventLabels['extra-thing'].name === 'Extra thing' && n.model().eventLabels['extra-thing'].desc === 'Something optional', 'it is listed after the built-in ones, with its own texts');
    check(n.wants('extra-thing') && (await n.emit({ type: 'extra-thing', title: 'z' })).length === 3, 'and it is sent once registered');
    n.update({ events: { 'extra-thing': false } });
    check(!n.wants('extra-thing') && (await n.emit({ type: 'extra-thing', title: 'z' })).length === 0 && n.model().events['extra-thing'] === false, 'it has its own switch');
    check(N.sanitizeConfig({ events: { 'extra-thing': false, 'Not Valid': false, shiny: 'x' } }).events['extra-thing'] === false && !('Not Valid' in N.sanitizeConfig({ events: { 'Not Valid': false } }).events), 'a saved switch survives while the module is absent, a malformed key does not');

    net = fakeNet();
    n = make({ ...full(), mutedAccounts: [2] }, net);
    check((await n.emit({ type: 'stall', acc: 2, title: 'm' })).length === 0 && (await n.emit({ type: 'stall', acc: 3, title: 'm' })).length === 3, 'muted account is skipped, others go');
    check((await n.emit({ type: 'stall', title: 'no account' })).length === 3, 'an event without an account is never muted');

    net = fakeNet();
    n = make({ ...full(), telegram: { on: false, token: TOKEN, chatId: '987654321' } }, net);
    check((await n.emit({ type: 'stall', title: 'z' })).join() === 'ntfy,discord', 'a service that is off is skipped');
    net = fakeNet();
    n = make({ enabled: true, ntfy: { on: true, topic: '' } }, net);
    check((await n.emit({ type: 'stall', title: 'z' })).length === 0 && net.calls.length === 0, 'an incomplete service never sends');
    check((await n.emit({ type: 'bogus', title: 'z' })).length === 0 && (await n.emit(null)).length === 0 && (await n.emit({ type: 'stall' })).length === 0, 'unknown type, null and empty events are ignored');

    // ---- anti-spam ----
    net = fakeNet();
    let clock = 1000;
    n = make({ enabled: true, ntfy: { on: true, topic: TOPIC } }, net, { now: () => clock });
    await n.emit({ type: 'stall', title: 'same', text: 't' });
    await n.emit({ type: 'stall', title: 'same', text: 't' });
    check(net.calls.length === 1, 'the same message within a minute is sent once');
    clock += 61000;
    await n.emit({ type: 'stall', title: 'same', text: 't' });
    check(net.calls.length === 2, 'and again after the minute');

    // ---- retries and error classes ----
    net = fakeNet(['throw', 503, 200]);
    n = make({ enabled: true, ntfy: { on: true, topic: TOPIC } }, net);
    await n.emit({ type: 'stall', title: 'retry' });
    check(net.calls.length === 3, 'network error and 5xx are retried until it works');
    net = fakeNet([401]);
    n = make(full(), net);
    check((await n.test('telegram')).error === 'bad' && net.calls.length === 1, '4xx (wrong data) is reported as "bad" with no retry');
    net = fakeNet([429, 429, 429]);
    n = make(full(), net);
    check((await n.test('ntfy')).error === 'rate' && net.calls.length === 3, '429 is retried and then reported as "rate"');
    net = fakeNet(['throw', 'throw', 'throw']);
    n = make(full(), net);
    check((await n.test('discord')).error === 'network', 'no connection is reported as "network"');
    check(N.classifyStatus(500) === 'server' && N.classifyStatus(404) === 'bad' && N.classifyStatus(429) === 'rate', 'status classes');

    // ---- test button ----
    net = fakeNet();
    n = make({ enabled: false, ntfy: { on: false, topic: TOPIC } }, net);
    const tr = await n.test('ntfy');
    check(tr.ok && net.calls.length === 1 && /teste/.test(net.calls[0].json.title), 'the test ignores the master switch and the filters, in the app language');
    check((await n.test('telegram')).error === 'invalid' && (await n.test('nope')).error === 'invalid', 'the test of an incomplete or unknown service is "invalid"');

    // ---- the window model, updates and secrets ----
    const store = memStore();
    const codec = { enc: (v) => Buffer.from(v).toString('base64'), dec: (v) => Buffer.from(v, 'base64').toString() };
    n = N.createNotifier({ store, codec, fetchImpl: fakeNet().fetchImpl, getAccounts: () => [{ id: 1, label: 'Main' }, { id: 2, label: 'Alt' }] });
    let r = n.update({ enabled: true, telegram: { on: true, token: TOKEN, chatId: '987654321' }, discord: { webhook: HOOK, on: true } });
    check(r.rejected.length === 0 && r.model.telegram.tokenSet && r.model.discord.webhookSet, 'saving valid data');
    check(!JSON.stringify(r.model).includes(TOKEN) && !JSON.stringify(r.model).includes('webhooks/'), 'the model for the window never carries a secret');
    check(store.peek().telegram.token.startsWith('enc:') && JSON.stringify(store.peek()).split(TOKEN).length === 1 && JSON.stringify(store.peek()).split(HOOK).length === 1, 'secrets are sealed in the stored config');
    check(r.model.accounts.length === 2 && r.model.eventTypes.join() === 'shiny,capture,offline,supplies,level,energy,daily,stall,chest', 'the model lists the accounts and the events that have a source');
    r = n.update({ telegram: { token: '', chatId: '987654321' } });
    check(r.model.telegram.tokenSet && r.model.telegram.on, 'an empty secret keeps the saved one');
    r = n.update({ telegram: { token: 'not-a-token' }, ntfy: { topic: 'a b' } });
    check(r.rejected.includes('telegram.token') && r.rejected.includes('ntfy.topic') && r.model.telegram.tokenSet, 'a malformed value is rejected and reported, the saved one stays');
    r = n.update({ ntfy: { on: true } });
    check(r.model.ntfy.on === false, 'a service cannot be turned on while incomplete');
    r = n.update({ ntfy: { topic: TOPIC }, mutedAccounts: [2], events: { energy: false } });
    check(r.model.ntfy.topic === TOPIC && r.model.mutedAccounts.join() === '2' && r.model.events.energy === false, 'topic, muted accounts and events are saved');
    r = n.update({ ntfy: { on: true } });
    check(r.model.ntfy.on === true, 'and then the service can be turned on');
    check(n.reset('telegram').telegram.tokenSet === false && n.model().discord.webhookSet, 'reset clears one service and leaves the others');
    const n2 = N.createNotifier({ store, codec: null, fetchImpl: fakeNet().fetchImpl });
    check(n2.model().telegram.tokenSet === false && n2.model().discord.webhookSet === false, 'sealed data without the keystore is not readable, and never crashes');

    // ---- per-event switches, wants() and the summary interval ----
    net = fakeNet();
    n = make({ ...full(), events: { shiny: true, capture: false } }, net);
    check(n.wants('shiny') && !n.wants('capture') && n.wants('stall'), 'wants(): true only for events that are on');
    check(!make({ ...full(), enabled: false }, net).wants('shiny') && !make({ enabled: true, ntfy: { on: false, topic: TOPIC } }, net).wants('shiny'), 'wants(): false with the master switch off or no service ready');
    check((await n.emit({ type: 'capture', title: 'x' })).length === 0 && (await n.emit({ type: 'shiny', title: 'x' })).length === 3, 'each event is switched on and off on its own');
    r = n.update({ captureDigestMin: 45, events: { capture: true } });
    check(r.model.captureDigestMin === 45, 'any free value in minutes is accepted');
    r = n.update({ captureDigestMin: 1 });
    check(r.model.captureDigestMin === 10, 'a too small interval is raised to the minimum');
    r = n.update({ captureDigestMin: 99999 });
    check(r.model.captureDigestMin === 1440, 'and a huge one is capped at a day');
    r = n.update({ captureDigestMin: 60, events: { capture: true } });
    check(r.model.captureDigestMin === 60 && n.digestMinutes() === 60 && r.model.events.capture === true && r.model.digestOptions.join() === '60,120,180,360,720,1440', 'the summary interval and the capture switch are saved');
    check(n.update({ captureDigestMin: 'abc' }).model.captureDigestMin === 60, 'an invalid interval falls back to the default');

    // ---- Telegram chat detection ----
    net = fakeNet([200], { ok: true, result: [{ update_id: 1, message: { chat: { id: 111222333, first_name: 'Ash' } } }] });
    n = make({ enabled: true, telegram: { on: false, token: TOKEN } }, net);
    const det = await n.detectTelegramChat();
    check(det.ok && det.chatId === '111222333' && det.name === 'Ash' && n.model().telegram.chatId === '111222333', 'detects the chat from the bot messages and saves it');
    check(net.calls[0].url.includes(`/bot${TOKEN}/getUpdates`), 'it reads getUpdates of the player\'s own bot');
    net = fakeNet([200], { ok: true, result: [] });
    n = make({ telegram: { token: TOKEN } }, net);
    check((await n.detectTelegramChat()).error === 'empty', 'no message yet: "empty" (the window tells the player to press Start)');
    n = make({}, fakeNet());
    check((await n.detectTelegramChat()).error === 'invalid', 'no token: "invalid"');
  } catch (err) {
    console.error(err);
    check(false, `unexpected error: ${err.message}`);
  }
  finish();
});
