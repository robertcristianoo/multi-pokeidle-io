// Team codes of the PvP simulator. Our own format is versioned and starts with a visible prefix: "PIM1.<body>.<checksum>".
// The body lists the Pokémon in order, separated by "~". The fields of one Pokémon are separated by "-", in this order:
//   species id, raw level, power (1-5), quality x1000, shiny (1/0), six IVs ("_"), six refines ("_"), Z-Move type or empty,
//   physical (1/0), Starter TM flag (1/0), passive id or empty, place on the board (0-29).
// The checksum is the last four base-36 digits of FNV-1a 32 over the body: it catches a mistyped code. No trainer name is written.
//
// The team of briaoAle's simulator link ("#a=...") can be read too. Its fields are the ones of his serializer (comparador.js):
// the Pokémon are separated by "!", and each one is "place~pokémon~candidates"; the pokémon is "species-level-power-quality-
// shiny-IVs-refines-Z-Move-physical-trainer", with "TM" + type for the Starter TM. Only the team is kept: the trainer name, the
// candidates, the opponent, the ranking range and the other parameters of the link are dropped.
(function (root) {
  'use strict';
  const C = typeof module !== 'undefined' && module.exports ? require('./custom.js') : root.SimCustom;
  const PREFIX = 'PIM1';
  const MAX_CODE = 3000;
  const MAX_LINK = 4000;
  const MAX_TEAM = 5;
  const LEVEL_MAX = 200000;

  const fnv1a = (s) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
  };
  const checksum = (body) => fnv1a(body).toString(36).padStart(4, '0').slice(-4);
  const fail = (key, params) => ({ ok: false, error: { key, params: params || {} } });
  const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  const intList = (s, lo, hi) => {
    const a = String(s).split('_');
    return a.length === 6 && a.every((x) => /^\d+$/.test(x)) && a.map(Number).every((v) => isInt(v, lo, hi)) ? a.map(Number) : null;
  };

  // The team as a code: entries are simulator entries, casas the board place of each (0-29).
  function encodeTeam(entries, casas) {
    const pokes = entries.map((e, i) => [
      e.especie, e.nivel, e.potencia, Math.round(e.qualidade * 1000), e.shiny ? 1 : 0,
      e.ivs.join('_'), e.refino.join('_'), e.zmove || '', e.fisico ? 1 : 0, e.zmove && e.zInicial ? 1 : 0,
      e.passiva || '', casas[i] ?? '',
    ].join('-'));
    const body = pokes.join('~');
    return `${PREFIX}.${body}.${checksum(body)}`;
  }

  // Reads a team code. Returns { ok, entries, casas } or { ok: false, error: { key, params } }.
  function decodeTeam(text, opts) {
    const species = (opts && opts.species) || [];
    const passives = (opts && opts.passives) || [];
    const statsOf = opts && opts.statsOf;
    const s = typeof text === 'string' ? text.trim() : '';
    if (!s) return fail('sim.custom.code.err.empty');
    if (s.length > MAX_CODE) return fail('sim.custom.code.err.long');
    const parts = s.split('.');
    if (parts.length !== 3 || !parts[0].startsWith('PIM')) return fail('sim.custom.code.err.format');
    if (parts[0] !== PREFIX) return fail('sim.custom.code.err.version');
    const [, body, sum] = parts;
    if (sum !== checksum(body)) return fail('sim.custom.code.err.checksum');
    const items = body.split('~').map(codeItem);
    if (items.some((x) => x === null)) return fail('sim.custom.code.err.format');
    return readPokes(items, { species, passives, statsOf });
  }

  // Reads the pokémon of a team (code or link) into custom entries. Each item is an array of fields, see the header.
  function readPokes(items, o) {
    if (!items.length || items.length > MAX_TEAM) return fail('sim.custom.code.err.size');
    const entries = [];
    const casas = [];
    for (let i = 0; i < items.length; i++) {
      const f = items[i];
      const n = i + 1;
      const bad = (field) => fail('sim.custom.code.err.field', { n, field });
      const sp = Number(f.species);
      const e0 = o.species.find((x) => x.id === sp);
      if (!e0 || !/^\d+$/.test(f.species)) return bad('species');
      if (!/^\d+$/.test(f.level) || !isInt(Number(f.level), 1, LEVEL_MAX)) return bad('level');
      if (!/^\d+$/.test(f.power) || !isInt(Number(f.power), 1, 5)) return bad('power');
      if (!/^\d+$/.test(f.quality) || !isInt(Number(f.quality), 800, 1800)) return bad('quality');
      if (f.shiny !== '0' && f.shiny !== '1') return bad('shiny');
      const ivs = intList(f.ivs, 1, 32);
      if (!ivs) return bad('ivs');
      const refino = intList(f.refino, 0, 9999);
      if (!refino) return bad('refine');
      let zmove = null;
      if (f.zmove !== '') {
        if (!C.TYPES.includes(f.zmove)) return bad('zmove');
        zmove = f.zmove;
      }
      if (f.starter !== '0' && f.starter !== '1') return bad('starter');
      const zInicial = zmove !== null && f.starter === '1';
      if (f.fisico !== '0' && f.fisico !== '1') return bad('category');
      const passiva = f.passive === '' ? null : f.passive;
      if (passiva !== null && !o.passives.includes(passiva)) return bad('passive');
      const casa = f.place === '' || f.place === undefined ? null : Number(f.place);
      if (casa !== null && !isInt(casa, 0, 29)) return bad('place');
      const entry = {
        source: 'custom', especie: sp, nivel: Number(f.level), shiny: f.shiny === '1', potencia: Number(f.power),
        qualidade: Number(f.quality) / 1000, ivs, refino, zmove, fisico: f.fisico === '1', aoe: false, zInicial,
        passiva, nota: null, estimado: false, check: 'unchecked',
      };
      if (typeof o.statsOf === 'function' && !o.statsOf(entry, entry.nivel)) return bad('level');
      entries.push(entry);
      casas.push(casa);
    }
    const placed = casas.filter((c) => c !== null);
    if (new Set(placed).size !== placed.length) return fail('sim.custom.code.err.place');
    return { ok: true, entries, casas, skipped: 0 };
  }

  // The fields of a team code item, from a Pokémon of the code.
  function codeItem(poke) {
    const f = poke.split('-');
    if (f.length !== 12) return null;
    return { species: f[0], level: f[1], power: f[2], quality: f[3], shiny: f[4], ivs: f[5], refino: f[6], zmove: f[7], fisico: f[8], starter: f[9], passive: f[10], place: f[11] };
  }

  // The team of a briaoAle link or of its "#" part. Only the team is read; a Pokémon with no place on the board is not in
  // the fight of his simulator, so it is skipped and counted.
  function readBriao(text, opts) {
    const s = typeof text === 'string' ? text.trim() : '';
    if (!s) return fail('sim.custom.code.err.empty');
    if (s.length > MAX_LINK) return fail('sim.custom.code.err.long');
    const i = s.search(/[#?]/);
    const hash = i >= 0 ? s.slice(i + 1) : s;
    let a = null;
    if (/(^|&)a=/.test(hash)) a = new URLSearchParams(hash).get('a');
    else if (!s.includes('=')) { try { a = decodeURIComponent(s); } catch { return fail('sim.custom.code.err.format'); } }
    if (!a || !a.includes('~')) return fail('sim.custom.code.err.format');
    const all = a.split('!').filter(Boolean);
    const onBoard = [];
    let skipped = 0;
    for (const item of all) {
      const [place, poke] = item.split('~');
      const f = (poke || '').split('-');
      if (f.length < 9) return fail('sim.custom.code.err.format');
      if (place === '' || place === undefined) { skipped++; continue; }
      const zm = /^(TM)?([A-Z]{3,10})?$/.exec(f[7] || '');
      onBoard.push({
        species: f[0], level: f[1], power: f[2], quality: f[3], shiny: f[4], ivs: f[5], refino: f[6],
        zmove: zm && zm[2] ? zm[2] : '', starter: zm && zm[1] ? '1' : '0', fisico: f[8], place,
        passive: '',
      });
    }
    if (!onBoard.length) return fail('sim.custom.code.err.size');
    const pokes = onBoard.map((x) => {
      // his decoder reads the quality as a decimal and the level as an integer: the same rules, with the passive of the species
      const q = Number(x.quality);
      return { ...x, quality: Number.isFinite(q) ? String(Math.round(q * 1000)) : 'x' };
    });
    const read = readPokes(pokes.map((x) => ({ ...x, passive: '' })), { species: opts.species, passives: opts.passives, statsOf: opts.statsOf });
    if (!read.ok) return read;
    // the species passive is the default, as in a fresh custom sheet
    read.entries.forEach((e) => { e.passiva = opts.passiveOf ? opts.passiveOf(e.especie) : null; });
    read.skipped = skipped;
    return read;
  }

  const api = { PREFIX, MAX_CODE, MAX_LINK, MAX_TEAM, checksum, encodeTeam, decodeTeam, readBriao, codeItem, fnv1a };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SimTeamCode = api;
})(typeof window !== 'undefined' ? window : globalThis);
