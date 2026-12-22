// Editing a Pokémon of your team, the pure part: the draft and the entry it makes, the passive kept by default, the ranges, the
// form's numbers, the revert, and the stats before and after. The numbers are the game's formula (checked by hand below with the
// Bastiodon sheet of the fixtures: level 5,367 and 7,235, quality 1.344, shiny, +15 refine in total). No window, no network.
const { app, check, finish } = require('./helpers');
require('../src/i18n').setLang('pt-BR');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const E = require('../src/simulator/web/deck/edit.js');
const C = require('../src/simulator/web/deck/custom.js');

// the engine's catalog and stats, loaded the way the page loads them (no DOM needed)
const WEB = path.join(__dirname, '..', 'src', 'simulator', 'web');
const sb = {};
sb.window = sb;
sb.globalThis = sb;
for (const f of ['catalogo/especies.js', 'catalogo/pve-power.js', 'catalogo/passivas.js', 'deck/units.js']) {
  vm.runInNewContext(fs.readFileSync(path.join(WEB, f), 'utf8'), sb);
}
const SU = sb.SimUnits;
const SPECIES = [...SU.SPECIES.values()];
const PASSIVES = Object.keys(sb.PI_PASSIVAS || {});
const statsOf = (e, level) => SU.statsOf(e, level);
const passiveOf = (e) => SU.passiveIdOf(e);
const bad = (e) => C.badField(e, SPECIES, PASSIVES);

// the Bastiodon sheet (fixtures): read from the game, so the entry is an exact one with no custom fields
const BAST = { especie: 411, nivel: 5367, shiny: true, potencia: 1, qualidade: 1.344, ivs: [7, 32, 28, 16, 11, 24], refino: [2, 3, 3, 2, 2, 0], zmove: 'ROCK', fisico: true, aoe: true, nota: null, estimado: false };
const BAST_BASE = [60, 52, 168, 47, 138, 30];

app.whenReady().then(() => {
  // ---- the species and the stats of the fixture ----
  check(JSON.stringify(SU.baseStats(BAST)) === JSON.stringify(BAST_BASE), 'the Bastiodon base stats are the sheet ones (60/52/168/47/138/30)');

  // ---- the formula by hand: (base + refine + 2 x IV) x level/100 x quality^exp x potency x shiny ----
  const hand = (i, level, refine) => (BAST_BASE[i] + refine + 2 * BAST.ivs[i]) * (level / 100) * Math.pow(1.344, i === 0 || i === 5 ? 0.95 : 0.8) * 1 * 3;
  const KEYS = SU.KEYS;
  const at = (e, level) => statsOf(e, level);
  const r5367 = at(BAST, 5367);
  check(KEYS.every((k, i) => Math.abs(r5367[k] - hand(i, 5367, BAST.refino[i])) < 1.5), 'at level 5,367 every stat is the formula by hand (within the rounding of the game)');
  check(Math.abs(r5367.hp - 16205) <= 4 && Math.abs(r5367.def - 46302) <= 4, 'the same numbers as the sheet print (HP 16,205 and DEF 46,302, within rounding)');

  // +15 refine in total: the fixture's +12 gets three more points, all on HP (the editor adds them to one stat, the total shows +15)
  const refine15 = E.addRefine(BAST.refino, 0, 3);
  check(E.refineTotal(BAST.refino) === 12 && E.refineTotal(refine15) === 15, 'the total refine goes from +12 to +15');
  const e7235 = { ...BAST, nivel: 7235, refino: refine15 };
  const r7235 = at(e7235, 7235);
  check(KEYS.every((k, i) => Math.abs(r7235[k] - hand(i, 7235, refine15[i])) < 1.5), 'at level 7,235 with +15 refine every stat is the formula by hand');
  check(Math.abs(r7235.hp - hand(0, 7235, 5)) < 1.5 && r7235.atk === at(BAST, 7235).atk, 'the three extra refine points move HP only, and the other stats do not change');

  // ---- the stats before and after: the table and the total ----
  const rows = E.statRows(BAST, e7235, statsOf);
  check(rows.length === 7 && rows[6].key === 'total' && rows[6].diff === rows.slice(0, 6).reduce((s, r) => s + r.diff, 0), 'the table has six stats and a total, and the total is the sum of the differences');
  const rowsRefine = E.statRows(BAST, { ...BAST, refino: refine15 }, statsOf);
  check(rowsRefine[0].diff > 0 && rowsRefine[1].diff === 0 && rowsRefine[6].diff === rowsRefine[0].diff, 'at the same level the table shows the HP change and no change on ATK');
  const same = E.statRows(BAST, BAST, statsOf);
  check(same.every((r) => r.diff === 0), 'two identical entries give a difference of exactly 0 on every stat');

  // ---- the draft and the entry it makes ----
  const passive = passiveOf(BAST);
  const d0 = E.draftOf(BAST, passive);
  check(JSON.stringify(E.applyDraft(BAST, d0, passiveOf)) === JSON.stringify(E.origOf(BAST)) && !E.isEdited(E.applyDraft(BAST, d0, passiveOf)), 'an unchanged draft gives back the original, not an edited entry');
  const edited = E.applyDraft(BAST, { ...d0, nivel: 7235, refino: refine15 }, passiveOf);
  check(E.isEdited(edited) && edited.source === 'custom' && edited.check === 'unchecked', 'an edited entry is a custom one with an unchecked sheet');
  check(edited.orig && edited.orig.nivel === 5367 && edited.orig.refino.join() === BAST.refino.join() && edited.orig.source === undefined, 'the entry keeps the read values in orig (no edit fields inside it)');
  check(edited.passiva === passive, 'the passive of the species is kept by default (the custom entry would otherwise lose it)');
  check(bad(edited) === null && C.validEntry(edited, SPECIES, PASSIVES), 'the edited entry passes the same checks as a stored custom entry');

  // a second edit keeps the first original, and an edit back to the original gives the original again
  const again = E.applyDraft(edited, { ...E.draftOf(edited, passive), shiny: false }, passiveOf);
  check(again.orig.nivel === 5367 && again.orig.shiny === true && again.shiny === false, 'a second edit keeps the first original');
  const back = E.applyDraft(edited, E.draftOf(E.origOf(edited), passive), passiveOf);
  check(!E.isEdited(back) && back.nivel === 5367 && back.refino.join() === BAST.refino.join(), 'editing back to the read values un-marks the Pokémon');
  check(E.origOf(edited).nivel === 5367 && !('orig' in E.origOf(edited)), 'the revert gives the read Pokémon without an orig field');

  // without a Z-Move the category and the Starter flag do not count as a change
  const noZ = { ...BAST, zmove: null, fisico: false, zInicial: false };
  const dNoZ = { ...E.draftOf(noZ, passiveOf(noZ)), fisico: true, zInicial: true };
  check(!E.isEdited(E.applyDraft(noZ, dNoZ, passiveOf)), 'with no Z-Move the category and the Starter flag are not a change');

  // the species passive of a species without one stays null
  const noPassive = SPECIES.find((s) => !passiveOf({ especie: s.id, source: 'exact' }));
  if (noPassive) {
    const p = { especie: noPassive.id, nivel: 900, shiny: false, potencia: 2, qualidade: 1.1, ivs: [20, 20, 20, 20, 20, 20], refino: [0, 0, 0, 0, 0, 0], zmove: null, fisico: false, nota: null, estimado: false };
    check(E.applyDraft(p, { ...E.draftOf(p, null), nivel: 901 }, passiveOf).passiva === null, 'a species with no passive keeps none');
  }

  // ---- the ranges (the editor shows the field that is out of range) ----
  const cases = [
    [{ nivel: 0 }, 'nivel'], [{ nivel: 200001 }, 'nivel'], [{ potencia: 6 }, 'potencia'], [{ qualidade: 0.79 }, 'qualidade'], [{ qualidade: 1.81 }, 'qualidade'],
    [{ ivs: [0, 32, 28, 16, 11, 24] }, 'ivs'], [{ ivs: [7, 33, 28, 16, 11, 24] }, 'ivs'], [{ refino: [10000, 3, 3, 2, 2, 0] }, 'refino'],
    [{ refino: [2, 3, 3, 2, 2, -1] }, 'refino'], [{ zmove: 'XYZ' }, 'zmove'], [{ passiva: 'bogus' }, 'passiva'], [{ shiny: 'yes' }, 'shiny'], [{ especie: 99999 }, 'especie'],
  ];
  // a read Pokémon has no passive or Starter field in its data: the check reads them as the engine does (species passive, no Starter)
  const SHEET = { ...BAST, passiva: passive, zInicial: false };
  check(bad(SHEET) === null, 'the Bastiodon sheet is in range');
  check(cases.every(([patch, field]) => bad({ ...SHEET, ...patch }) === field), 'each out-of-range field is named (level, power, quality, IV, refine, Z-Move, passive, shiny, species)');
  check(bad({ ...SHEET, nivel: 200000 }) === null && bad({ ...SHEET, refino: [9999, 9999, 9999, 9999, 9999, 9999] }) === null, 'the limits themselves are accepted (level 200,000 and refine 9,999)');

  // ---- the forms of a species: the base and its Megas, as the Pokédex of the simulator links them ----
  const SAME = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check(SAME(E.formsOf(445, SPECIES), [445, 3445, 9445]), 'Garchomp has two forms besides itself: Mega Garchomp and Mega Garchomp Z');
  check(SAME(E.formsOf(3445, SPECIES), [445, 3445, 9445]) && SAME(E.formsOf(9445, SPECIES), [445, 3445, 9445]), 'a Mega lists the same forms as its base');
  check(SAME(E.formsOf(6, SPECIES), [6, 3006, 9006]), 'Charizard has Mega Charizard Y and Mega Charizard X');
  check(E.formsOf(411, SPECIES).length === 0 && E.formsOf(999999, SPECIES).length === 0, 'a species without a Mega, or one the catalog does not know, has no choice of form');
  const GAR = { ...BAST, especie: 445, shiny: false, zmove: null, fisico: true, aoe: false };
  const toMega = { ...E.draftOf(GAR, passiveOf(GAR)), especie: 3445, passiva: SU.passiveOf(3445) || null };
  const mega = E.applyDraft(GAR, toMega, passiveOf);
  check(mega.especie === 3445 && E.isEdited(mega) && mega.orig.especie === 445, 'the Mega form is an edit that remembers the Pokémon it came from');
  check(statsOf(mega, 100).atk > statsOf(GAR, 100).atk && statsOf(mega, 100).spAtk > statsOf(GAR, 100).spAtk, 'the stats are the ones of the Mega (Mega Garchomp has more ATK and SP.ATK)');
  check(bad(mega) === null, 'the Mega form passes the same checks of the stored entries');
  check(E.origOf(mega).especie === 445 && E.applyDraft(mega, E.draftOf(GAR, passiveOf(GAR)), passiveOf).especie === 445 && !E.isEdited(E.applyDraft(mega, E.draftOf(GAR, passiveOf(GAR)), passiveOf)), 'going back to the first form gives the original entry, not marked as edited');
  check(SAME(E.draftOf(mega, passiveOf(mega)).especie, 3445), 'the draft of an edited entry starts at its current form');

  // ---- what the form gives ----
  check(E.parseWhole('5,367') === 5367 && E.parseWhole('5.367') === 5367 && E.parseWhole('5367') === 5367 && E.parseWhole(' 7235 ') === 7235, 'a whole number with or without the thousands separator');
  check(E.parseWhole('') === null && E.parseWhole('   ') === null && E.parseWhole('5.3') === null && E.parseWhole('12a') === null && E.parseWhole('-4') === null, 'an empty box, decimals, letters and minus are not numbers (empty is not 0)');
  check(E.parseQuality('1.344') === 1.344 && E.parseQuality('1,344') === 1.344 && E.parseQuality('2') === 2, 'the quality reads with a dot or a comma');
  check(E.parseQuality('') === null && E.parseQuality('1.3444') === null && E.parseQuality('x') === null, 'an empty or long quality is not a number');

  // ---- a stored edit is checked again: a bad original is detected, a good one is not ----
  check(E.validOrig(BAST, SPECIES, PASSIVES) && !E.validOrig({ ...BAST, ivs: [0, 1, 1, 1, 1, 1] }, SPECIES, PASSIVES), 'a stored original is checked with the same ranges');
  check(!E.validOrig(null, SPECIES, PASSIVES) && !E.validOrig('x', SPECIES, PASSIVES), 'a missing or text original is not valid');

  finish();
});
