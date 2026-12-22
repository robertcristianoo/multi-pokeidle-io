// Opponent data for the PvP simulator, built only from the game's public tracker (pokeidle.io/tracker).
// The tracker shows each team as species, battle level, shiny flag and the exact PvP hit points of every Pokémon, but not
// the IVs, quality, power or refinement. Those are estimated here: the PvP hit points follow the stat formula of the game
//   hp = round((base + refine + 2 * IV) * battleLevel / 100 * quality^0.95 * power * shiny * legendary)   (x12, x1.5 on the board)
// so, assuming a typical IV and no refinement, the quality and power that reproduce the real hit points are fixed, and the other
// stats follow from them. Against the 496 Pokémon of the top 100 read by briaoAle on 17/12/2026 (real IVs known), this gives a
// median error near zero and about 14% of mean absolute error on attack and defense (about 20% on speed); see
// test/simulator-tracker.test.js. The output has the same shape as the file the simulator page already reads.
// Pure functions and an injectable fetch, so the same module can later run on a server.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const API = 'https://pokeidle.io/tracker/api/';
const TYPICAL_IV = 28;
const POWER_MULT = [1, 1.05, 1.1, 1.25, 2];
const QUALITY_MIN = 0.8;
const QUALITY_MAX = 1.8;
const KEYS = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'];

// the game compresses the level inside PvP; the tracker shows the compressed one
const battleLevel = (level) => (level <= 150 ? level : Math.round(150 * Math.pow(level / 150, 0.45)));
const realLevelOf = (battle) => (battle <= 150 ? battle : Math.round(150 * Math.pow(battle / 150, 1 / 0.45)));

// Species list and stat formula of the vendored simulator, loaded the way the page loads them.
function loadCatalog(webDir = path.join(__dirname, 'web')) {
  const ctx = { window: {} };
  ctx.self = ctx.window;
  vm.createContext(ctx);
  for (const f of ['catalogo/especies.js', 'catalogo/pve-power.js']) vm.runInContext(fs.readFileSync(path.join(webDir, f), 'utf8'), ctx, { filename: f });
  const species = new Map(ctx.window.PI_ESPECIES.map((e) => [e.id, e]));
  const probe = Object.fromEntries(KEYS.map((k) => [k, 10]));
  // 1 for a regular species, 4 for a legendary or mythical one (the game multiplies every stat)
  const legendaryMult = (e) => {
    const r = ctx.window.PokeIdlePvePower.calcular({ level: 100, potencia: 1, quality: 1, shiny: false, ivs: probe, refino: {} }, e);
    return r ? Math.round(r.stats.hp / (e.b[0] + 20)) : 1;
  };
  return { species, legendaryMult, calc: ctx.window.PokeIdlePvePower.calcular };
}

// One tracker Pokémon ({id, nivel, shiny, hp}) -> an entry for the simulator, or null when the species is unknown.
// `hp` is the PvP hit points (combat HP x1.5) from the match detail.
// `zmove` is the Z-Move type of this Pokémon in the match, read from the turn-by-turn log (see zMovesOf). It is null when the match
// shows none: the Z-Move stays unknown instead of being guessed from the species. The physical kind is set when its attack is higher
// than its special attack, which is how the game's own Z-Moves split.
function estimateEntry(catalog, pk, { zmove = null } = {}) {
  const e = catalog.species.get(pk.id);
  if (!e || !(pk.nivel > 0) || !(pk.hp > 0)) return null;
  const nivel = realLevelOf(pk.nivel);
  const B = battleLevel(nivel);
  const shiny = !!pk.shiny;
  const fixed = (B / 100) * (shiny ? 3 : 1) * catalog.legendaryMult(e);
  const k = pk.hp / 18 / ((e.b[0] + 2 * TYPICAL_IV) * fixed); // quality^0.95 * power multiplier
  // the smallest power whose quality fits the game's range (keeps the quality as high as it can be)
  let power = 1;
  let quality = Math.pow(k, 1 / 0.95);
  for (let i = 1; i < POWER_MULT.length && quality > QUALITY_MAX; i++) {
    power = i + 1;
    quality = Math.pow(k / POWER_MULT[i], 1 / 0.95);
  }
  quality = Math.round(Math.min(QUALITY_MAX, Math.max(QUALITY_MIN, quality)) * 1000) / 1000;
  const entry = { especie: pk.id, nivel, shiny, potencia: power, qualidade: quality, ivs: KEYS.map(() => TYPICAL_IV), refino: KEYS.map(() => 0), nota: null, zmove, fisico: false, aoe: false, estimado: true };
  const st = statsOf(catalog, entry);
  entry.fisico = !!st && st.atk > st.spAtk;
  return entry;
}

// Stats the engine will use for an entry, with the game's formula (used by the tests and by quality checks).
function statsOf(catalog, entry) {
  const e = catalog.species.get(entry.especie);
  if (!e) return null;
  const r = catalog.calc({
    level: battleLevel(entry.nivel), potencia: entry.potencia, quality: entry.qualidade, shiny: entry.shiny,
    ivs: Object.fromEntries(KEYS.map((k, i) => [k, entry.ivs[i]])), refino: Object.fromEntries(KEYS.map((k, i) => [k, entry.refino[i]])),
  }, e);
  return r && r.stats;
}

// Limits of a reading. HTTP 429 and 5xx answers are retried after a wait that doubles from RETRY_DELAY_MS (or Retry-After).
const PAGE_SIZE = 100; // the tracker answers at most 100 ladder rows per request, whatever `limite` asks for (measured)
const DEFAULT_LIMIT = 2000; // players read by default: the top 2000 of the ladder (the ladder has about 24,000 players)
const MAX_LIMIT = 2000;
// At most four requests per second to the tracker: one request every 250 ms, shared by all the workers of a reading.
const MIN_GAP_MS = 250;
// Worst case for 2000 players: 20 ladder pages, 2000 match lists, 2000 latest matches and 2000 second matches (only when a Z-Move is
// unknown) = 8,020 requests, about 33 minutes at four per second. The run starts no new request after 60 minutes, which leaves room for
// the pauses the tracker may ask for.
const MAX_RUN_MS = 60 * 60 * 1000; // a reading starts no new request after this long, and keeps what it has
// Incremental reading: a player whose ladder points have not changed since the previous reading has played no new ranked match, so
// their team is carried over instead of being read again. Raise READING_VERSION whenever the estimate of a team changes, so a new
// version never reuses teams estimated by the old one. A carried team older than REUSE_MAX_AGE_MS is read again, at most
// AGE_REFRESH_MAX players per reading (the oldest first), so the refreshes spread over many readings instead of all coming due at once.
const READING_VERSION = 1;
const REUSE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const AGE_REFRESH_MAX = 300;
const RETRY_DELAY_MS = 2000;
const MAX_DELAY_MS = 60000;

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Shared state of one reading: the retry count, the clock and sleep (injectable for tests), the time until which every request
// waits because the tracker asked for a pause, and the time the next request may leave (one request every gapMs at most).
function newPolicy({ retries = 3, sleep = realSleep, clock = () => Date.now(), gapMs = MIN_GAP_MS } = {}) {
  return { retries, sleep, clock, gapMs, pausedUntil: 0, nextAt: 0 };
}

// Reserves the moment of the next request. Workers call this in turn, so concurrent requests queue up instead of leaving together.
function reserveSlot(policy) {
  const now = policy.clock();
  const at = Math.max(now, policy.pausedUntil, policy.nextAt);
  policy.nextAt = at + policy.gapMs;
  return at - now;
}

// Milliseconds to wait before the next try: the Retry-After header when the tracker sends one, else a doubling wait.
function retryDelay(r, attempt) {
  const header = r.headers && typeof r.headers.get === 'function' ? Number(r.headers.get('retry-after')) : NaN;
  const ms = Number.isFinite(header) && header > 0 ? header * 1000 : RETRY_DELAY_MS * Math.pow(2, attempt);
  return Math.min(MAX_DELAY_MS, ms);
}

// One GET on the tracker. HTTP 429 and 5xx are retried with a pause shared by all requests; when the retries run out the
// error carries `throttled` (true for 429) so the reading can stop early instead of failing.
async function getJson(fetchFn, route, params, { signal, policy = newPolicy() } = {}) {
  const url = API + route + '?' + new URLSearchParams(params).toString();
  for (let attempt = 0; ; attempt++) {
    const wait = reserveSlot(policy);
    if (wait > 0) await policy.sleep(wait);
    const r = await fetchFn(url, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal });
    if (r.ok) {
      const text = await r.text();
      if (text.length > 3 * 1024 * 1024) throw new Error(`tracker ${route}: response too large`);
      return JSON.parse(text);
    }
    if (!(r.status === 429 || r.status >= 500)) throw new Error(`tracker ${route}: HTTP ${r.status}`);
    if (attempt >= policy.retries) {
      const err = new Error(`tracker ${route}: HTTP ${r.status}`);
      err.status = r.status;
      err.throttled = r.status === 429;
      throw err;
    }
    policy.pausedUntil = Math.max(policy.pausedUntil, policy.clock() + retryDelay(r, attempt));
  }
}

// The Z-Move type each team slot used in a match, from its turn-by-turn log. A hit of the player's own side (lado 0) whose move is
// named "Z-Move <TYPE>" and whose attacker is that slot gives the slot's Z-Move. A slot with no such hit is absent from the map:
// the match does not show its Z-Move, which is not the same as having none.
function zMovesOf(detail) {
  const moves = Array.isArray(detail.tabelaGolpes) ? detail.tabelaGolpes : [];
  const zmoves = new Map();
  for (const hit of Array.isArray(detail.golpes) ? detail.golpes : []) {
    const [, side, slot, , move] = hit;
    const m = moves[move];
    if (side === 0 && m && !m.passiva && /^Z-Move /.test(String(m.nome)) && !zmoves.has(slot)) zmoves.set(slot, String(m.tipo).toUpperCase());
  }
  return zmoves;
}

// A match is valid when its turn-by-turn log has hits (older matches predate the log).
const hasLog = (d) => !!d && Array.isArray(d.golpes) && d.golpes.length > 0;
// The team a player used in their latest valid match, as estimated entries (null when the tracker has no match or no team of theirs).
// A slot whose Z-Move the latest match does not show is read again from the match before it, but only when such a slot exists, and only
// when that match has the same Pokémon in the same slot: a Pokémon that used no Z-Move stays unknown (null), never the first type.
// At most MATCH_TRIES match details are read for a player, so a stretch of matches without a log is skipped.
const MATCH_TRIES = 3;
async function collectPlayer({ fetchFn = fetch, catalog, nick, signal, policy }) {
  const list = await getJson(fetchFn, 'partidas', { nick }, { signal, policy });
  const matches = (Array.isArray(list.partidas) ? list.partidas : []).filter((m) => m && m.em);
  let tries = 0;
  let next = 0;
  let fallback = null; // the latest match, when no valid one is found
  const nextValid = async () => {
    while (next < matches.length && tries < MATCH_TRIES) {
      const d = await getJson(fetchFn, 'partida', { nick, em: matches[next++].em }, { signal, policy });
      tries++;
      if (hasLog(d)) return d;
      fallback ??= d;
    }
    return null;
  };
  const first = (await nextValid()) || fallback;
  if (!first || !first.eu || !Array.isArray(first.eu.pks)) return null;
  const zmoves = zMovesOf(first);
  const slots = first.eu.pks.slice(0, 5).map((pk, slot) => ({ slot, pk, entry: estimateEntry(catalog, pk, { zmove: zmoves.get(slot) ?? null }) }));
  const unknown = slots.filter((s) => s.entry && !s.entry.zmove && hasLog(first));
  if (unknown.length && hasLog(first)) {
    const second = await nextValid();
    if (second && second.eu && Array.isArray(second.eu.pks)) {
      const zmoves2 = zMovesOf(second);
      for (const s of unknown) {
        const same = second.eu.pks[s.slot] && second.eu.pks[s.slot].id === s.pk.id;
        const z = same ? zmoves2.get(s.slot) : undefined;
        if (z) s.entry.zmove = z;
      }
    }
  }
  const team = slots.map((s) => s.entry).filter(Boolean);
  return team.length ? team : null;
}

// The previous reading as a nick → player map, or an empty map when it cannot be reused: a different version, another season (the
// points restart) or a different source. A reading made before versions existed counts as version 1.
function reusablePlayers(previous, season) {
  const map = new Map();
  if (!previous || !Array.isArray(previous.jogadores) || previous.fonte !== 'tracker') return map;
  if ((previous.versao ?? 1) !== READING_VERSION || String(previous.semana || '') !== season) return map;
  for (const p of previous.jogadores) {
    if (p && p.nick && Array.isArray(p.time) && p.time.length) map.set(String(p.nick), { ...p, lidoEm: p.lidoEm || previous.lidoEm });
  }
  return map;
}

// Reads the season ladder in pages of PAGE_SIZE until `limit` players, then the team of each one in the latest match.
// With `previous` (an earlier reading), a player whose points are unchanged keeps the team read before (see READING_VERSION).
// Requests run `concurrency` at a time. A player whose request keeps failing is skipped, so one bad answer never stops the
// reading. When the tracker keeps answering HTTP 429, or the run passes `maxMs`, the reading stops early and is marked
// `parcial` with its `motivo`, keeping the players already read.
async function collectTop({ fetchFn = fetch, catalog, limit = DEFAULT_LIMIT, concurrency = 3, retries = 3, maxMs = MAX_RUN_MS, gapMs = MIN_GAP_MS, sleep = realSleep, clock = () => Date.now(), signal, onProgress = () => {}, now = () => new Date(), previous = null } = {}) {
  const policy = newPolicy({ retries, sleep, clock, gapMs });
  const ctx = { fetchFn, signal, policy };
  const stop = { reason: null };
  const deadline = clock() + maxMs;

  const rows = [];
  let season = '';
  for (let pagina = 0; rows.length < limit; pagina++) {
    let page;
    try {
      page = await getJson(fetchFn, 'ladder', { pagina, limite: PAGE_SIZE }, ctx);
    } catch (err) {
      if (pagina === 0 || (signal && signal.aborted)) throw err;
      stop.reason = err.throttled ? 'throttled' : 'ladder';
      break;
    }
    if (!season) season = String(page.temporada || '');
    const list = Array.isArray(page.linhas) ? page.linhas : [];
    rows.push(...list.slice(0, limit - rows.length));
    if (list.length < PAGE_SIZE) break;
  }

  const players = new Array(rows.length).fill(null);
  const carried = reusablePlayers(previous, season);
  const rowOf = (row, i, team, lidoEm) => ({ posicao: Number(row.posicao) || i + 1, nick: String(row.nick), tier: String(row.tierId || row.rotulo || ''), pontos: Number(row.pontos) || 0, time: team, lidoEm });
  // Players with unchanged points keep their team, except the oldest ones past the age limit, which are read again.
  const reused = [];
  rows.forEach((row, i) => {
    const old = carried.get(String(row.nick));
    if (old && Number(old.pontos) === Number(row.pontos)) reused.push({ i, old, age: now().getTime() - (Date.parse(old.lidoEm) || 0) });
  });
  const expired = reused.filter((r) => r.age >= REUSE_MAX_AGE_MS).sort((a, b) => b.age - a.age).slice(0, AGE_REFRESH_MAX);
  const refresh = new Set(expired.map((r) => r.i));
  let kept = 0;
  for (const r of reused) {
    if (refresh.has(r.i)) continue;
    players[r.i] = rowOf(rows[r.i], r.i, r.old.time, r.old.lidoEm);
    kept++;
  }
  const todo = rows.map((_, i) => i).filter((i) => !players[i]);
  let next = 0;
  let done = kept;
  let read = 0;
  async function worker() {
    while (next < todo.length && !stop.reason) {
      if (clock() > deadline) {
        stop.reason = 'time';
        break;
      }
      const i = todo[next++];
      const row = rows[i];
      try {
        const team = await collectPlayer({ ...ctx, catalog, nick: row.nick });
        if (team) {
          players[i] = rowOf(row, i, team, now().toISOString());
          read++;
        }
      } catch (err) {
        if (signal && signal.aborted) throw err;
        if (err.throttled) {
          stop.reason = 'throttled';
          break;
        }
      }
      onProgress(++done, rows.length);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  // A player the reading could not refresh (a failed request, or the run stopped early) keeps the earlier team rather than vanishing.
  let stale = 0;
  rows.forEach((row, i) => {
    const old = carried.get(String(row.nick));
    if (!players[i] && old) {
      players[i] = rowOf(row, i, old.time, old.lidoEm);
      stale++;
    }
  });
  const out = { lidoEm: now().toISOString(), versao: READING_VERSION, mes: season.slice(0, 7), semana: season, fonte: 'tracker', lidos: read, reaproveitados: kept, jogadores: players.filter(Boolean) };
  if (stale) out.desatualizados = stale;
  if (stop.reason) Object.assign(out, { parcial: true, motivo: stop.reason });
  return out;
}

module.exports = { API, DEFAULT_LIMIT, MAX_LIMIT, MIN_GAP_MS, READING_VERSION, REUSE_MAX_AGE_MS, AGE_REFRESH_MAX, battleLevel, realLevelOf, loadCatalog, estimateEntry, statsOf, zMovesOf, collectPlayer, collectTop, KEYS };
