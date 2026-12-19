// Loads a fight from the public tracker for the simulator: the pasted text is a tracker link to a player (…/tracker/j/<nick>), a
// nick, or text copied from a fight on the tracker. The fight is the one of that player against the opponent named in the text,
// or their latest one, and both teams come out as estimated entries (species, level, shiny and HP are all the tracker has).
const tracker = require('./tracker');

const MAX_TEXT = 20000;
const RX_LINK = /\/tracker\/j\/([^/?#\s]+)/i;
// the summary of each team starts with its player's name before the column titles ("APZE DANO RECEBIDO ABATES")
const RX_HEADER = /^(.+?)\s+(?:DANO|DAMAGE|DA[ÑN]O)\s+(?:RECEBIDO|TAKEN|RECIBIDO)\b/i;
// and the turn-by-turn log says "Apze entra no tabuleiro com …"
const RX_ENTERS = /(\S+)\s+(?:entra no tabuleiro com|enters the board with|entra al tablero con)\s/gi;

// text -> { nick, opponent } or null. `opponent` is only set when the text names two players.
function parseInput(text) {
  const raw = String(text ?? '').slice(0, MAX_TEXT).trim();
  if (!raw) return null;
  const link = RX_LINK.exec(raw);
  if (link) {
    try { return { nick: decodeURIComponent(link[1]).slice(0, 30), opponent: null }; } catch { return null; }
  }
  const names = [];
  const add = (n) => { const v = String(n).trim().slice(0, 30); if (v && !names.some((x) => x.toLowerCase() === v.toLowerCase())) names.push(v); };
  for (const line of raw.replace(/\r/g, '').split('\n')) {
    const m = RX_HEADER.exec(line.replace(/\t/g, ' ').trim());
    if (m) add(m[1]);
  }
  if (names.length < 2) {
    RX_ENTERS.lastIndex = 0;
    const flat = raw.replace(/\s+/g, ' ');
    let m;
    while ((m = RX_ENTERS.exec(flat)) && names.length < 2) add(m[1]);
  }
  if (names.length) return { nick: names[0], opponent: names[1] || null };
  // nothing in the tracker's format: a single word is a nick
  if (!/[\s]/.test(raw) && raw.length <= 30) return { nick: raw, opponent: null };
  return null;
}

async function getJson(fetchFn, route, params, signal) {
  const r = await fetchFn(`${tracker.API}${route}?${new URLSearchParams(params)}`, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal });
  if (!r.ok) throw new Error(`tracker ${route}: HTTP ${r.status}`);
  const text = await r.text();
  if (text.length > 3 * 1024 * 1024) throw new Error(`tracker ${route}: response too large`);
  return JSON.parse(text);
}

// the Z-Move type each Pokémon of a side used, from the move log: rows are [ms, side (0 = the player, 1 = the opponent), pokemon, …, move, …]
function zMoves(detail, flag) {
  const out = new Map();
  const table = Array.isArray(detail.tabelaGolpes) ? detail.tabelaGolpes : [];
  for (const row of Array.isArray(detail.golpes) ? detail.golpes : []) {
    const mv = table[row[4]];
    if (mv && /^Z-Move /.test(String(mv.nome)) && row[1] === flag) out.set(row[2], String(mv.tipo));
  }
  return out;
}

function teamOf(catalog, detail, side, flag) {
  const z = zMoves(detail, flag);
  const types = new Set(z.values());
  const pks = detail[side] && Array.isArray(detail[side].pks) ? detail[side].pks : [];
  return pks.slice(0, 5).map((pk, i) => {
    const e = tracker.estimateEntry(catalog, pk, { zTypes: types });
    if (e && z.has(i)) {
      e.zmove = z.get(i);
      const st = tracker.statsOf(catalog, e);
      e.fisico = !!st && st.atk > st.spAtk;
    }
    return e;
  }).filter(Boolean);
}

// { nick, opponent? } -> { em, venci, duracaoMs, mine: { nick, entries }, opp: { nick, entries } } or null when no match is found
async function collectMatch({ fetchFn = fetch, catalog, nick, opponent = null, signal }) {
  const list = await getJson(fetchFn, 'partidas', { nick }, signal);
  const matches = Array.isArray(list.partidas) ? list.partidas : [];
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const pick = (opponent && matches.find((m) => m && m.oponente && same(m.oponente.nick, opponent))) || matches[0];
  if (!pick || !pick.em) return null;
  const detail = await getJson(fetchFn, 'partida', { nick, em: pick.em }, signal);
  const mine = teamOf(catalog, detail, 'eu', 0);
  const opp = teamOf(catalog, detail, 'ele', 1);
  if (!mine.length || !opp.length) return null;
  return {
    em: pick.em, venci: detail.venci === true, duracaoMs: Number(detail.duracaoMs) || 0,
    mine: { nick: String((detail.eu && detail.eu.nick) || nick), entries: mine },
    opp: { nick: String((detail.ele && detail.ele.nick) || (pick.oponente && pick.oponente.nick) || ''), entries: opp },
  };
}

module.exports = { parseInput, collectMatch };
