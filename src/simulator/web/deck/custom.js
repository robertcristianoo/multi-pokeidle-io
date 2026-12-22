// Reads a Pokémon sheet copied from the game and turns it into a simulator entry (source 'custom'). Pure: no DOM, no globals
// (the species list and the stats function come in as arguments), so the page, the tests and the web build share one copy.
// The sheet is data, never markup: only known labels and numbers are read. The title and the nickname line are dropped on
// purpose, because the title can carry the player's nickname. Unknown lines are ignored; a missing required field is an error.
(function (root) {
  'use strict';
  const MAX_LENGTH = 20000;
  const KEYS = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'];
  const STAT_ROWS = { HP: 0, ATK: 1, DEF: 2, 'SP.ATK': 3, 'SP.DEF': 4, SPD: 5 };
  const TYPES = ['NORMAL', 'FIRE', 'WATER', 'GRASS', 'ELECTRIC', 'ICE', 'FIGHTING', 'POISON', 'GROUND', 'FLYING', 'PSYCHIC', 'BUG', 'ROCK', 'GHOST', 'DRAGON', 'DARK', 'STEEL', 'FAIRY'];
  // the labels of the three languages, accents and case removed, mapped to the field they fill
  const LABELS = {
    especie: 'species', species: 'species',
    nivel: 'level', level: 'level',
    potencia: 'power', power: 'power', potency: 'power',
    qualidade: 'quality', quality: 'quality', calidad: 'quality',
    shiny: 'shiny',
    'z-move': 'zmove',
    categoria: 'category', category: 'category',
    'tm aoe': 'aoe', 'aoe tm': 'aoe',
  };
  const REQUIRED = ['species', 'level', 'power', 'quality', 'shiny', 'zmove'];

  const fold = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  // The default passive is the species passive of the game's Pokédex (opts.passiveOf returns its id or null).
  const defaultPassive = (opts, sp) => (opts && typeof opts.passiveOf === 'function' && sp ? opts.passiveOf(sp.id) || null : null);
  const alnum = (s) => fold(s).replace(/[^a-z0-9]/g, '');
  // "5,017" and "5.017" are both the integer 5017; anything else is not an integer
  const toInt = (s) => (/^\d{1,3}([.,]\d{3})+$|^\d+$/.test(s) ? Number(s.replace(/[.,]/g, '')) : null);
  const fail = (key, params) => ({ ok: false, error: { key, params: params || {} } });

  // Reads one sheet. `opts.species` is the catalog (id, n, t, b); `opts.statsOf(entry, level)` is the engine's stats
  // function; `opts.speciesId` picks the species when the name is not in the catalog (the user picked it in a list).
  function parseFicha(text, opts) {
    const species = (opts && opts.species) || [];
    if (typeof text !== 'string' || !text.trim()) return fail('sim.custom.err.empty');
    if (text.length > MAX_LENGTH) return fail('sim.custom.err.long');
    const found = {};
    const rows = [];
    for (const raw of text.replace(/\r/g, '').split('\n')) {
      const line = raw.trim();
      if (line.startsWith('|')) { rows.push(line.replace(/^\||\|$/g, '').split('|').map((c) => c.trim())); continue; }
      const m = /^[-*]?\s*([^:]{1,40}):\s*(.*)$/.exec(line);
      if (!m) continue;
      const field = LABELS[fold(m[1])];
      if (field && found[field] === undefined) found[field] = m[2].trim();
    }
    if (!Object.keys(found).length && !rows.length) return fail('sim.custom.err.lang');

    // the species: the name in the Species line, the number is only shown
    const sp = found.species;
    if (sp === undefined) return fail('sim.custom.err.missing', { field: 'species' });
    const name = sp.replace(/\s*\(#\d+\).*$/, '').replace(/\s+[—–-]\s+.*$/, '').trim();
    let entrySpecies = species.find((e) => alnum(e.n) === alnum(name)) || null;
    if (!entrySpecies && opts && opts.speciesId != null) entrySpecies = species.find((e) => e.id === Number(opts.speciesId)) || null;
    if (!entrySpecies) return { ok: false, error: { key: 'sim.custom.err.species', params: { name } }, code: 'species', name };

    // the six stat rows of the table: label, base, refine, IV, current stat (the table reads the same in every language)
    const stat = Array(6).fill(null);
    let ivMissing = false;
    for (const cells of rows) {
      const idx = STAT_ROWS[cells[0].replace(/\s/g, '').toUpperCase()];
      if (idx === undefined || (cells.length !== 5 && cells.length !== 4)) continue;
      // the refine column is there only for the species that have refine; without it every refine is 0
      const withRefine = cells.length === 5;
      const rc = withRefine ? cells[2] : '0';
      const base = toInt(cells[1]);
      const refine = rc === '-' || rc === '—' ? 0 : /^\+?\d{1,4}$/.test(rc) ? Number(rc.replace('+', '')) : null;
      const iv = toInt(withRefine ? cells[3] : cells[2]);
      const current = toInt(withRefine ? cells[4] : cells[3]);
      if (base === null || current === null) continue;
      if (iv === null) { ivMissing = true; continue; }
      stat[idx] = { base, refine, iv, current };
    }
    if (stat.some((s) => s === null)) return fail('sim.custom.err.missing', { field: ivMissing ? 'ivs' : 'stats' });
    for (const s of stat) {
      if (s.refine === null) return fail('sim.custom.err.refine');
      if (s.iv < 1 || s.iv > 32) return fail('sim.custom.err.iv');
      if (s.refine < 0 || s.refine > 9999) return fail('sim.custom.err.refine');
    }

    for (const f of REQUIRED) if (found[f] === undefined) return fail('sim.custom.err.missing', { field: f });

    // level, power, quality, shiny
    const level = toInt((/^\d{1,3}(?:[.,]\d{3})+|^\d+/.exec(found.level) || [''])[0]);
    if (level === null || level < 1 || level > 200000) return fail('sim.custom.err.level');
    const pw = /\bP([1-5])\b/.exec(found.power);
    if (!pw) return fail('sim.custom.err.power');
    const q = /^(\d)[.,](\d{1,3})(?!\d)/.exec(found.quality);
    const quality = q ? Number(`${q[1]}.${q[2]}`) : NaN;
    if (!(quality >= 0.8 && quality <= 1.8)) return fail('sim.custom.err.quality');
    const sh = fold(found.shiny).split(/\s+/)[0];
    let shiny;
    if (['sim', 'yes', 'si'].includes(sh)) shiny = true;
    else if (['nao', 'no'].includes(sh)) shiny = false;
    else return fail('sim.custom.err.missing', { field: 'shiny' });

    // the Z-Move line: none, or a type written in capitals (the Starter TM also says so in the line)
    const zText = found.zmove;
    let zmove = null;
    if (!/^(nenhum|none|ninguno)\b/.test(fold(zText))) {
      const t = /\b([A-Z]{3,})\b/.exec(zText);
      if (!t || !TYPES.includes(t[1])) return fail('sim.custom.err.zmove');
      zmove = t[1];
    }
    const zInicial = zmove !== null && /\b(inicial|starter)\b/.test(fold(zText));
    let fisico = false;
    if (zmove !== null) {
      if (found.category === undefined) return fail('sim.custom.err.missing', { field: 'category' });
      const c = fold(found.category).split(/\s+/)[0];
      if (['fisico', 'physical'].includes(c)) fisico = true;
      else if (['especial', 'special'].includes(c)) fisico = false;
      else return fail('sim.custom.err.missing', { field: 'category' });
    }
    const aoeWord = found.aoe === undefined ? '' : fold(found.aoe).split(/\s+/)[0];
    const aoe = ['sim', 'yes', 'si'].includes(aoeWord);

    const ivs = stat.map((s) => s.iv);
    const refino = stat.map((s) => s.refine);
    const warnings = [];
    if (zmove !== null && !entrySpecies.t.includes(zmove)) warnings.push('zmove-type');
    const entry = {
      source: 'custom', especie: entrySpecies.id, nivel: level, shiny, potencia: Number(pw[1]), qualidade: quality,
      ivs, refino, zmove, fisico, aoe, zInicial, passiva: defaultPassive(opts, entrySpecies), nota: null, estimado: false, check: 'unchecked',
    };
    // self-check: the printed stats are the game's own, at the real level; the same function as the fight computes them
    const computed = opts && typeof opts.statsOf === 'function' ? opts.statsOf(entry, level) : null;
    if (opts && typeof opts.statsOf === 'function' && !computed) return fail('sim.custom.err.invalid');
    const diffs = [];
    if (computed) {
      KEYS.forEach((k, i) => { if (computed[k] !== stat[i].current) diffs.push({ stat: k, printed: stat[i].current, computed: computed[k] }); });
      entry.check = diffs.length ? 'mismatch' : 'match';
    }
    const bases = stat.map((s) => s.base);
    if (bases.some((b, i) => b !== entrySpecies.b[i])) warnings.push('base');
    return {
      ok: true, entry, warnings, diffs,
      sheet: { species: entrySpecies.n, dex: /#(\d+)/.exec(sp) ? Number(/#(\d+)/.exec(sp)[1]) : null, printed: stat.map((s) => s.current) },
    };
  }

  // The range of every field of an entry (the game's limits; the level has a sanity cap). Returns the name of the first field
  // out of range, or null. The editor and the stored entries use the same check, so they can never disagree.
  function badField(e, species, passives) {
    const ints = (a, lo, hi, n) => Array.isArray(a) && a.length === n && a.every((v) => Number.isInteger(v) && v >= lo && v <= hi);
    if (!e || !species.some((x) => x.id === e.especie)) return 'especie';
    if (!Number.isInteger(e.nivel) || e.nivel < 1 || e.nivel > 200000) return 'nivel';
    if (!Number.isInteger(e.potencia) || e.potencia < 1 || e.potencia > 5) return 'potencia';
    if (typeof e.qualidade !== 'number' || !(e.qualidade >= 0.8 && e.qualidade <= 1.8)) return 'qualidade';
    if (!ints(e.ivs, 1, 32, 6)) return 'ivs';
    if (!ints(e.refino, 0, 9999, 6)) return 'refino';
    if (e.zmove !== null && !TYPES.includes(e.zmove)) return 'zmove';
    if (typeof e.shiny !== 'boolean') return 'shiny';
    if (typeof e.fisico !== 'boolean') return 'fisico';
    if (typeof e.zInicial !== 'boolean') return 'zInicial';
    if (e.passiva !== null && !(passives || []).includes(e.passiva)) return 'passiva';
    return null;
  }

  // A stored custom entry is checked again before it is used (the session storage can be edited by hand).
  function validEntry(e, species, passives) {
    return !!e && e.source === 'custom' && badField(e, species, passives) === null && ['match', 'mismatch', 'unchecked'].includes(e.check);
  }

  const api = { parseFicha, validEntry, badField, MAX_LENGTH, TYPES, KEYS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SimCustom = api;
})(typeof window !== 'undefined' ? window : globalThis);
