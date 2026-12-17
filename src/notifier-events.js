// Game events for the phone notifier: shiny and captures. It only READS what the game's own socket already delivers to the
// account (the same frames the capture watch sees): nothing is injected into the game and nothing is sent to its server.
//
// Frames used (`{"t":"batalha","ev":[...]}`, seen in the game's own traffic):
//   - `bola`      { ballId, slot, sucesso, chance, shiny }   one per throw; the shiny is rolled AT the throw
//   - `capturado` { pokemon?: { id, nome, shiny }, nome?, shiny? }   the capture was confirmed
//   - `fugiu`     { nome, level, shiny }                     the Pokémon escaped
// A shiny is announced once per batch: "caught" when the batch has a `capturado`/successful `bola`, otherwise "escaped"
// (a shiny that got away is still worth knowing).
// Captures are not sent one by one (a busy hunt catches many per minute): they are counted per account and sent as one
// summary every N minutes, N chosen by the player. A summary is sent only when something was caught.
const { t } = require('./i18n');

const flag = (e) => Boolean(e && (e.shiny === true || e.isShiny === true || e.lookShiny === true || e.pokemon?.shiny === true || e.pokemon?.isShiny === true));
const nameOf = (e) => String(e?.pokemon?.nome ?? e?.nome ?? '').trim().slice(0, 60);

// Pure: what one `batalha` message says. Returns { captured, shiny: null | { caught, name } }.
function readBattle(m) {
  const out = { captured: 0, shiny: null };
  if (!m || m.t !== 'batalha' || !Array.isArray(m.ev)) return out;
  let rolledShiny = false;
  let caught = false;
  let name = '';
  for (const e of m.ev) {
    if (!e || typeof e !== 'object') continue;
    if (e.k === 'capturado') {
      out.captured++;
      caught = true;
      if (flag(e)) rolledShiny = true;
      name = nameOf(e) || name;
    } else if (e.k === 'bola') {
      if (e.shiny === true) rolledShiny = true;
      if (e.sucesso === true) caught = true;
    } else if (e.k === 'fugiu') {
      if (flag(e)) rolledShiny = true;
      name = nameOf(e) || name;
    }
  }
  if (rolledShiny) out.shiny = { caught, name };
  return out;
}

// emit(ev): the notifier's emit; wants(type): true when a message of that type could go out right now (so the app does
// no parsing at all while the player has these events off); digestMinutes(): the player's summary interval;
// record(id, { captured, shinyCaught, shinyEscaped }): feeds the daily report (counts even when the live events are off).
function createGameEvents({ emit, wants = () => true, record = () => {}, digestMinutes = () => 30, label = (id) => `#${id}`, now = () => Date.now(), timers = true }) {
  const counts = new Map(); // account id -> captures since the last summary
  let since = now();

  function flush() {
    const minutes = Math.max(1, Math.round((now() - since) / 60000));
    since = now();
    for (const [id, n] of counts) {
      if (n > 0) emit({ type: 'capture', acc: id, title: t('notifier.msg.capture.title', { account: label(id), n }), text: t('notifier.msg.capture.text', { min: minutes }) });
    }
    counts.clear();
  }

  // called every minute: sends the summary when the interval is over
  function tick() {
    if (now() - since >= Math.max(1, Number(digestMinutes()) || 30) * 60000) flush();
  }
  if (timers) setInterval(tick, 60 * 1000).unref?.();

  function onFrame(id, _wc, data) {
    if (typeof data !== 'string' || !data.startsWith('{"t":"batalha"')) return;
    const interesting = data.includes('"k":"capturado"') || data.includes('"shiny":true') || data.includes('"k":"bola"');
    if (!interesting) return;
    const wantShiny = wants('shiny');
    const wantCapture = wants('capture');
    const wantDaily = wants('daily');
    if (!wantShiny && !wantCapture && !wantDaily) { counts.clear(); return; }
    let m;
    try { m = JSON.parse(data); } catch { return; }
    const r = readBattle(m);
    if (wantDaily && (r.captured || r.shiny)) record(id, { captured: r.captured, shinyCaught: r.shiny?.caught ? 1 : 0, shinyEscaped: r.shiny && !r.shiny.caught ? 1 : 0 });
    if (wantCapture && r.captured) counts.set(id, (counts.get(id) ?? 0) + r.captured);
    if (wantShiny && r.shiny) {
      const name = r.shiny.name || t('notifier.msg.pokemon');
      emit({ type: 'shiny', acc: id, title: t(r.shiny.caught ? 'notifier.msg.shiny.caught' : 'notifier.msg.shiny.escaped', { name }), text: label(id) });
    }
  }

  return { onFrame, tick, flush };
}

module.exports = { createGameEvents, readBattle };
