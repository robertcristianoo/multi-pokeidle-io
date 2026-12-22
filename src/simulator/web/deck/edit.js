// Edits of a Pokémon of your team ("what if" the level, refine, IVs... were other): the draft the editor changes, the entry with the
// draft applied, the revert and the stats before and after. Pure (no DOM, no engine): the page, the tests and the web build share
// this copy. An edited entry is a custom entry with an unchecked sheet, and it keeps the entry it came from in `orig`, so the revert
// and the comparison read the same numbers. Ranges are the ones of custom.js (badField), so a stored edit is checked the same way.
(function (root) {
  'use strict';
  const C = typeof module !== 'undefined' && module.exports ? require('./custom.js') : root.SimCustom;
  const KEYS = C.KEYS;

  // entries hold only numbers, strings, booleans, nulls and arrays, so a JSON copy is a deep copy
  const copy = (e) => JSON.parse(JSON.stringify(e));
  // the entry as it was read: the original when it is edited, else a copy of the entry without the edit fields
  const origOf = (e) => {
    if (e.orig) return copy(e.orig);
    const c = copy(e);
    delete c.orig;
    return c;
  };
  const isEdited = (e) => !!e && !!e.orig;
  const editedCount = (entries) => entries.filter(isEdited).length;

  // the values the editor shows and changes; `passiva` is the passive the entry has now (the engine's rule, see units.js)
  function draftOf(e, passiva) {
    return {
      especie: e.especie, nivel: e.nivel, shiny: e.shiny === true, potencia: e.potencia, qualidade: e.qualidade, ivs: e.ivs.slice(), refino: e.refino.slice(),
      zmove: e.zmove || null, fisico: e.fisico === true, zInicial: e.zInicial === true, passiva: passiva || null,
    };
  }
  // the fields that decide how an entry plays; without a Z-Move the category and the Starter flag do not count
  function playOf(e, passiva) {
    const z = e.zmove || null;
    return {
      especie: e.especie, nivel: e.nivel, shiny: e.shiny === true, potencia: e.potencia, qualidade: e.qualidade, ivs: e.ivs, refino: e.refino, zmove: z,
      fisico: z !== null && e.fisico === true, zInicial: z !== null && e.zInicial === true, passiva: passiva || null,
    };
  }

  // The entry with the draft applied. `passiveOf(entry)` is the passive an entry has (SimUnits.passiveIdOf). When the draft plays
  // the same as the original, the original comes back: an unchanged Pokémon is not marked as edited.
  function applyDraft(entry, d, passiveOf) {
    const orig = origOf(entry);
    if (JSON.stringify(playOf(orig, passiveOf(orig))) === JSON.stringify(playOf(d, d.passiva))) return orig;
    const z = d.zmove || null;
    return {
      ...orig, source: 'custom', check: 'unchecked',
      especie: d.especie, nivel: d.nivel, shiny: d.shiny === true, potencia: d.potencia, qualidade: d.qualidade, ivs: d.ivs.slice(), refino: d.refino.slice(),
      zmove: z, fisico: z !== null && d.fisico === true, zInicial: z !== null && d.zInicial === true, passiva: d.passiva || null,
      orig,
    };
  }

  // The first field out of range of an entry, read as the editor and the stored originals read it. A read Pokémon has no Starter
  // flag or passive in its data, so the missing ones count as no Starter and the species passive (the engine's rule). Returns null when all is in range.
  function badFieldOf(o, species, passives) {
    if (!o || typeof o !== 'object') return 'especie';
    return C.badField({
      ...o, zmove: o.zmove ?? null, shiny: o.shiny === true, fisico: o.fisico === true, zInicial: o.zInicial === true,
      passiva: o.passiva === undefined ? null : o.passiva,
    }, species, passives);
  }
  const validOrig = (o, species, passives) => badFieldOf(o, species, passives) === null;

  // The forms an entry can take in the editor, as the Pokédex of the simulator links them: the base species and each Mega that points
  // to it by `megaBase` (Garchomp, Mega Garchomp and Mega Garchomp Z). `species` is the catalog list. An empty list means there is
  // no choice: the species has no Mega, or it is not in the catalog.
  function formsOf(especie, species) {
    const own = species.find((x) => x.id === especie);
    if (!own) return [];
    const base = own.megaBase || own.id;
    const ids = [base, ...species.filter((x) => x.megaBase === base).map((x) => x.id)].filter((id, i, a) => a.indexOf(id) === i && species.some((x) => x.id === id));
    return ids.length > 1 ? ids : [];
  }

  const refineTotal = (r) => r.reduce((s, v) => s + v, 0);
  const addRefine = (r, i, n) => r.map((v, k) => (k === i ? v + n : v));

  // The six stats and their total, before and after, at the game's own level of the entry (the numbers its sheet prints).
  // `statsOf(entry, level)` is the engine's function (SimUnits.statsOf). Returns null when the species has no stats.
  function statRows(before, after, statsOf) {
    const a = statsOf(before, before.nivel);
    const b = statsOf(after, after.nivel);
    if (!a || !b) return null;
    const rows = KEYS.map((k) => ({ key: k, before: a[k], after: b[k], diff: b[k] - a[k] }));
    const sum = (f) => rows.reduce((s, r) => s + r[f], 0);
    rows.push({ key: 'total', before: sum('before'), after: sum('after'), diff: sum('after') - sum('before') });
    return rows;
  }

  // what the form gives: "5,367", "5.367" and "5367" are the whole number 5367; empty text, decimals and letters are null
  const parseWhole = (s) => {
    const t = String(s).trim();
    return /^\d{1,3}([.,]\d{3})+$|^\d+$/.test(t) ? Number(t.replace(/[.,]/g, '')) : null;
  };
  // a quality with up to three decimals, "1.344" or "1,344"; anything else is null
  const parseQuality = (s) => {
    const t = String(s).trim();
    return /^\d(?:[.,]\d{1,3})?$/.test(t) ? Number(t.replace(',', '.')) : null;
  };

  const api = { draftOf, applyDraft, formsOf, badFieldOf, validOrig, isEdited, editedCount, origOf, refineTotal, addRefine, statRows, parseWhole, parseQuality };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SimEdit = api;
})(typeof window !== 'undefined' ? window : globalThis);
