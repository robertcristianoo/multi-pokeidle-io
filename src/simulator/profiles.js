// Exact opponent teams for the PvP simulator, read from the game's own player profiles (the "PvP team" block of a profile).
// They hold what the public tracker does not show (IVs, quality, power, refinement, Z-Move), so they replace the tracker's
// estimate for the players that have one. IVs, quality and power never change, and the level only grows, so the tracker (read
// for free every hour) is used to keep them up to date: the same species with a new level only updates the level, and a different
// team marks the player to be read again (see `merge` and `needsRead`).
const fs = require('fs');
const path = require('path');
const { battleLevel, realLevelOf, KEYS } = require('./tracker');

const MAX_PLAYERS = 3000;
const IV_MIN = 1;
const IV_MAX = 32;
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);

// every spelling of a stat the game or the deck has used
const ALIASES = { hp: ['hp'], atk: ['atk', 'attack'], def: ['def', 'defense'], spAtk: ['spAtk', 'spatk', 'spa', 'sp_atk'], spDef: ['spDef', 'spdef', 'sp_def'], speed: ['speed', 'spe', 'spd'] };
const pick = (obj, key) => { for (const n of ALIASES[key]) if (num(obj[n]) !== null) return Number(obj[n]); return null; };
const asObject = (v) => {
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return null; } }
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
};

// Without the six IVs, the total is spread evenly (what the game's own calculator does).
function evenSplit(total) {
  const t = clamp(Math.round(total), KEYS.length * IV_MIN, KEYS.length * IV_MAX);
  const base = Math.floor(t / KEYS.length);
  return KEYS.map((_, i) => base + (i < t - base * KEYS.length ? 1 : 0));
}

function speciesOf(catalog, raw) {
  for (const k of ['especieId', 'speciesId', 'pokeId', 'especie']) {
    const id = num(raw[k]);
    if (id !== null && catalog.species.has(id)) return id;
  }
  const name = String(raw.nome ?? raw.name ?? '').trim().toLowerCase();
  if (!name) return null;
  catalog.byName ??= new Map([...catalog.species.values()].map((e) => [String(e.n).toLowerCase(), e.id]));
  return catalog.byName.get(name) ?? null;
}

// One Pokémon of a profile's PvP team -> an entry for the simulator, or null when something essential is missing.
function fromGamePokemon(catalog, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const especie = speciesOf(catalog, raw);
  const nivel = num(raw.level ?? raw.nivel);
  const potencia = num(raw.potencia ?? raw.power);
  const quality = num(raw.quality ?? raw.qualidade);
  if (especie === null || nivel === null || nivel < 1 || potencia === null || quality === null) return null;
  const ivObj = asObject(raw.ivs);
  let ivs = ivObj ? KEYS.map((k) => pick(ivObj, k)) : null;
  if (!ivs || ivs.some((v) => v === null)) {
    const total = num(raw.iv ?? raw.ivTotal) ?? (ivObj ? Object.values(ivObj).reduce((s, v) => s + (Number(v) || 0), 0) : null);
    if (total === null) return null;
    ivs = evenSplit(total);
  }
  const refObj = asObject(raw.refino);
  const tm = raw.tmElemental ?? raw.tm_elemental;
  return {
    especie,
    nivel: Math.round(nivel),
    shiny: raw.shiny === true || raw.shiny === 1,
    potencia: clamp(Math.round(potencia), 1, 5),
    qualidade: Math.round(clamp(quality, 0.8, 1.8) * 1000) / 1000,
    ivs: ivs.map((v) => clamp(Math.round(v), IV_MIN, IV_MAX)),
    refino: KEYS.map((k) => Math.max(0, Math.round(refObj ? pick(refObj, k) ?? 0 : 0))),
    nota: num(raw.nota),
    zmove: tm ? String(tm).toUpperCase() : null,
    fisico: raw.tmFisico === true,
    aoe: [true, 1, 'true'].includes(raw.tmAoe ?? raw.tm_aoe),
    estimado: false,
  };
}

function fromProfile(catalog, team) {
  return (Array.isArray(team) ? team : []).slice(0, 5).map((p) => fromGamePokemon(catalog, p)).filter(Boolean);
}

const sameSpecies = (a, b) => a.length === b.length && [...a].sort((x, y) => x - y).every((v, i) => v === [...b].sort((x, y) => x - y)[i]);

function createProfileStore({ file, now = () => Date.now() }) {
  let data = null;
  const load = () => {
    if (data) return data;
    data = new Map();
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const [k, v] of Object.entries(j.players || {})) if (v && Array.isArray(v.entries) && v.entries.length) data.set(k, v);
    } catch { /* no saved profiles yet */ }
    return data;
  };
  const key = (nick) => String(nick ?? '').trim().toLowerCase();
  let dirty = false;
  return {
    get: (nick) => load().get(key(nick)) ?? null,
    size: () => load().size,
    put(nick, entries, at = now()) {
      if (!entries || !entries.length) return false;
      const m = load();
      m.delete(key(nick)); // re-inserted last, so the oldest are the first to go when the cap is reached
      m.set(key(nick), { nick: String(nick), at, entries });
      while (m.size > MAX_PLAYERS) m.delete(m.keys().next().value);
      dirty = true;
      return true;
    },
    flush() {
      if (!dirty) return;
      const out = { players: Object.fromEntries(load()) };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(out));
      fs.renameSync(tmp, file);
      dirty = false;
    },
    // The tracker reading with the exact teams laid over it. A player with an exact team keeps it while the tracker shows the same
    // species; the level follows the tracker. A different team keeps the tracker's estimate and is flagged `desatualizado`.
    merge(reading) {
      const jogadores = reading.jogadores.map((pl) => {
        const rec = this.get(pl.nick);
        if (!rec) return pl;
        const trackerSpecies = pl.time.map((e) => e.especie);
        if (!sameSpecies(trackerSpecies, rec.entries.map((e) => e.especie))) return { ...pl, desatualizado: true };
        const pool = rec.entries.map((e) => ({ ...e }));
        const time = pl.time.map((est) => {
          const i = pool.findIndex((e) => e.especie === est.especie);
          const exact = pool.splice(i, 1)[0];
          // the tracker level is the compressed one: it only replaces the saved level when they no longer agree
          return battleLevel(exact.nivel) === battleLevel(est.nivel) ? exact : { ...exact, nivel: est.nivel };
        });
        return { ...pl, time, exato: true, lidoExato: rec.at };
      });
      return { ...reading, jogadores };
    },
    // Players (by ladder position) with no exact team, or one the tracker says is out of date, or one older than maxAgeMs.
    needsRead(merged, maxAgeMs = 7 * 24 * 3600 * 1000) {
      return merged.jogadores
        .filter((pl) => !pl.exato || pl.desatualizado || now() - (pl.lidoExato || 0) > maxAgeMs)
        .sort((a, b) => a.posicao - b.posicao)
        .map((pl) => pl.nick);
    },
  };
}

module.exports = { fromGamePokemon, fromProfile, evenSplit, createProfileStore, realLevelOf };
