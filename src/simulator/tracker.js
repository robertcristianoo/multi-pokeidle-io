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
// `zTypes` is the set of Z-Move types the team used in that match (the tracker lists the moves of a team, not whose they are).
// Ranked teams almost always carry a Z-Move on every Pokémon, so each one gets the type it shares with that list, else its first type;
// it is the physical kind when its attack is higher than its special attack, which is how the game's own Z-Moves split.
function estimateEntry(catalog, pk, { zTypes = null } = {}) {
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
  const entry = { especie: pk.id, nivel, shiny, potencia: power, qualidade: quality, ivs: KEYS.map(() => TYPICAL_IV), refino: KEYS.map(() => 0), nota: null, zmove: null, fisico: false, aoe: false, estimado: true };
  const types = Array.isArray(e.t) ? e.t : [];
  entry.zmove = (zTypes && types.find((x) => zTypes.has(x))) || types[0] || null;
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
const PAGE_SIZE = 100; // the tracker answers at most this many ladder rows per request
const DEFAULT_LIMIT = 1000; // players read by default: the top of the ladder
const MAX_RUN_MS = 15 * 60 * 1000; // a reading starts no new request after this long, and keeps what it has
const RETRY_DELAY_MS = 2000;
const MAX_DELAY_MS = 60000;

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Shared state of one reading: the retry count, the clock and sleep (injectable for tests), and the time until which
// every request waits because the tracker asked for a pause.
function newPolicy({ retries = 3, sleep = realSleep, clock = () => Date.now() } = {}) {
  return { retries, sleep, clock, pausedUntil: 0 };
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
    const wait = policy.pausedUntil - policy.clock();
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

// The team a player used in the latest match, as estimated entries (null when the tracker has no match or no team of theirs).
async function collectPlayer({ fetchFn = fetch, catalog, nick, signal, policy }) {
  const list = await getJson(fetchFn, 'partidas', { nick }, { signal, policy });
  const latest = (Array.isArray(list.partidas) ? list.partidas : [])[0];
  if (!latest || !latest.em) return null;
  const detail = await getJson(fetchFn, 'partida', { nick, em: latest.em }, { signal, policy });
  const zTypes = new Set((detail.eu && Array.isArray(detail.eu.golpes) ? detail.eu.golpes : []).filter((g) => g && /^Z-Move /.test(String(g.nome))).map((g) => String(g.tipo)));
  const team = (detail.eu && Array.isArray(detail.eu.pks) ? detail.eu.pks : []).slice(0, 5).map((pk) => estimateEntry(catalog, pk, { zTypes })).filter(Boolean);
  return team.length ? team : null;
}

// Reads the season ladder in pages of PAGE_SIZE until `limit` players, then the team of each one in the latest match.
// Requests run `concurrency` at a time. A player whose request keeps failing is skipped, so one bad answer never stops the
// reading. When the tracker keeps answering HTTP 429, or the run passes `maxMs`, the reading stops early and is marked
// `parcial` with its `motivo`, keeping the players already read.
async function collectTop({ fetchFn = fetch, catalog, limit = DEFAULT_LIMIT, concurrency = 3, retries = 3, maxMs = MAX_RUN_MS, sleep = realSleep, clock = () => Date.now(), signal, onProgress = () => {}, now = () => new Date() } = {}) {
  const policy = newPolicy({ retries, sleep, clock });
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
  let next = 0;
  let done = 0;
  async function worker() {
    while (next < rows.length && !stop.reason) {
      if (clock() > deadline) {
        stop.reason = 'time';
        break;
      }
      const i = next++;
      const row = rows[i];
      try {
        const team = await collectPlayer({ ...ctx, catalog, nick: row.nick });
        if (team) players[i] = { posicao: Number(row.posicao) || i + 1, nick: String(row.nick), tier: String(row.tierId || row.rotulo || ''), pontos: Number(row.pontos) || 0, time: team };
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
  const out = { lidoEm: now().toISOString(), mes: season.slice(0, 7), semana: season, fonte: 'tracker', jogadores: players.filter(Boolean) };
  if (stop.reason) Object.assign(out, { parcial: true, motivo: stop.reason });
  return out;
}

module.exports = { API, DEFAULT_LIMIT, battleLevel, realLevelOf, loadCatalog, estimateEntry, statsOf, collectPlayer, collectTop, KEYS };
