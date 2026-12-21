// Custom Pokémon, pure part: the two real game sheets (fixtures), the default passive, the Starter Z-Move through the
// engine, our team code (round trip, checksum, bad input) and the import of a briaoAle simulator link.
const { check, finish } = require('./helpers');
require('../src/i18n').setLang('pt-BR');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const C = require('../src/simulator/web/deck/custom.js');
const TC = require('../src/simulator/web/deck/team-code.js');

const WEB = path.join(__dirname, '..', 'src', 'simulator', 'web');
const FIX = path.join(__dirname, 'fixtures');
const sb = {};
sb.window = sb;
sb.self = sb;
for (const f of ['catalogo/especies.js', 'catalogo/pve-power.js', 'catalogo/passivas.js', 'js/tabuleiro.js', 'deck/units.js', 'js/motor.js']) {
  vm.runInNewContext(fs.readFileSync(path.join(WEB, f), 'utf8'), sb, { filename: f });
}
const SU = sb.SimUnits;
const MOTOR = sb.PokeIdleMotor;
const SPECIES = [...SU.SPECIES.values()];
const statsOf = (e, level) => SU.statsOf(e, level);
const PASSIVES = ['rocky_helmet', 'rain_dance', 'swarm', 'intimidate', 'iron_defense', 'burn', 'poison', 'freeze', 'paralyze',
  'leech_seed', 'dig', 'confusion', 'fear', 'rock_smash', 'whirlwind', 'assurance', 'charm', 'recover'];
const OPTS = { species: SPECIES, passives: PASSIVES, statsOf, passiveOf: (sp) => SU.passiveOf(sp) };
const readFix = (name) => fs.readFileSync(path.join(FIX, name), 'utf8');
const KEYS = SU.KEYS;

// ---- the two real sheets ----
const bast = C.parseFicha(readFix('custom-ficha-bastiodon-pt.md'), OPTS);
const char = C.parseFicha(readFix('custom-ficha-charizard-starter-pt.md'), OPTS);
check(bast.ok && bast.entry.check === 'match' && bast.diffs.length === 0, 'the Bastiodon sheet is read and its six printed stats match (no difference)');
check(char.ok && char.entry.check === 'match' && char.diffs.length === 0, 'the Charizard sheet is read and its six printed stats match (no difference)');
check(bast.entry.especie === 411 && bast.entry.nivel === 5367 && bast.entry.qualidade === 1.344 && bast.entry.potencia === 1, 'Bastiodon: species 411, level 5,367 (comma thousands), quality 1.344 (dot decimal), P1');
check(bast.entry.shiny === true && bast.entry.zmove === 'ROCK' && bast.entry.fisico === true && bast.entry.aoe === true, 'Bastiodon: shiny sim, Z-Move ROCK, physical, TM AoE sim');
check(JSON.stringify(bast.entry.refino) === '[2,3,3,2,2,0]' && JSON.stringify(bast.entry.ivs) === '[7,32,28,16,11,24]', 'Bastiodon: the Refino column is read (2,3,3,2,2,0) and the IVs (7,32,28,16,11,24)');
check(bast.entry.zInicial === false, 'Bastiodon: the disc Z-Move is not the Starter TM');
check(char.entry.especie === 6 && char.entry.nivel === 2570 && char.entry.qualidade === 1.6 && char.entry.potencia === 2, 'Charizard: species 6, level 2,570, quality 1.6, P2');
check(char.entry.shiny === false && char.entry.zmove === 'FIRE' && char.entry.fisico === false && char.entry.aoe === false, 'Charizard: shiny não, Z-Move FIRE, special, TM AoE não');
check(JSON.stringify(char.entry.refino) === '[0,0,0,0,0,0]', 'Charizard: no Refino column, so every refine is 0');
check(char.entry.zInicial === true, 'Charizard: the "TM do Inicial" marker is detected (Starter TM)');

// ---- the default passive: the species passive of the game's Pokédex, none when the species has none ----
check(bast.entry.passiva === 'rocky_helmet', 'the default passive of Bastiodon is its species passive (rocky_helmet)');
check(char.entry.passiva === null, 'the default passive of Charizard is none (the species has none)');

// ---- the Starter TM reaches the engine at half power (900 instead of 1,800) ----
{
  const a = [SU.toUnit(char.entry, 0)];
  const b = [SU.toUnit(bast.entry, 0)];
  const r = MOTOR.lutar(a, b, 1);
  const zs = r.unidades[0].golpes.filter((g) => g.z);
  check(zs.length === 1 && zs[0].nome === 'TM FIRE' && zs[0].power === 900, `the engine gives Charizard the Starter TM at power 900 (${zs.map((g) => g.nome + ' ' + g.power).join(', ')})`);
  const disc = { ...char.entry, zInicial: false };
  const zs2 = MOTOR.lutar([SU.toUnit(disc, 0)], b, 1).unidades[0].golpes.filter((g) => g.z);
  check(zs2.length === 1 && zs2[0].nome === 'Z-Move FIRE' && zs2[0].power === 1800, 'without the Starter flag the same Z-Move is a disc Z-Move at power 1,800');
}

// ---- our team code: round trip ----
const team = [bast.entry, char.entry];
const code = TC.encodeTeam(team, [4, 12]);
check(/^PIM1\.[0-9A-Za-z_.~-]+\.[0-9a-z]{4}$/.test(code) && code.split('.').length === 3, `our code has the visible prefix and a four-character checksum (${code.length} characters)`);
const withNames = [{ ...bast.entry, nick: 'Fake Nick Zed', dono: 'Fake Owner Zed' }, { ...char.entry, nick: 'Fake Nick Zed' }];
check(!/Fake|Zed|Nick|Owner/.test(TC.encodeTeam(withNames, [4, 12])), 'a nickname or trainer name on the entries never reaches the code');
const back = TC.decodeTeam(code, OPTS);
check(back.ok && back.entries.length === 2, 'our code decodes back to two Pokémon');
if (back.ok) {
  const [b1, c1] = back.entries;
  const same = (x, y) => x.especie === y.especie && x.nivel === y.nivel && x.potencia === y.potencia && x.qualidade === y.qualidade
    && x.shiny === y.shiny && x.zmove === y.zmove && x.fisico === y.fisico && x.zInicial === y.zInicial && x.passiva === y.passiva
    && JSON.stringify(x.ivs) === JSON.stringify(y.ivs) && JSON.stringify(x.refino) === JSON.stringify(y.refino);
  check(same(b1, bast.entry), 'Bastiodon survives the round trip (species, level, power, quality, shiny, IVs, refines, Z-Move, category, passive)');
  check(same(c1, char.entry), 'Charizard survives the round trip, Starter flag included');
  check(JSON.stringify(back.casas) === '[4,12]', 'the board places survive the round trip');
  check(TC.encodeTeam(back.entries, back.casas) === code, 'encoding the decoded team gives the same code (the format is stable)');
}

// ---- our team code: checksum and bad input ----
{
  const body = code.split('.')[1];
  const flipped = code.replace(body.slice(0, 4), body.slice(0, 3) + (body[3] === '9' ? '8' : '9'));
  const r = TC.decodeTeam(flipped, OPTS);
  check(!r.ok && r.error.key === 'sim.custom.code.err.checksum', 'a changed digit in the body is caught by the checksum');
  check(!TC.decodeTeam(code.slice(0, -1) + (code.slice(-1) === '0' ? '1' : '0'), OPTS).ok, 'a changed checksum character is caught');
  check(TC.decodeTeam('', OPTS).error.key === 'sim.custom.code.err.empty', 'an empty code is refused with its own message');
  check(TC.decodeTeam('hello world', OPTS).error.key === 'sim.custom.code.err.format', 'garbage text is refused as not a team code');
  check(TC.decodeTeam('PIM2.411-1-1-1000-0-1_1_1_1_1_1-0_0_0_0_0_0--0.' + 'abcd', OPTS).error.key === 'sim.custom.code.err.version', 'a code of another version is refused');
  check(TC.decodeTeam('PIM1.' + 'a'.repeat(3100) + '.0000', OPTS).error.key === 'sim.custom.code.err.long', 'an oversized code (3,000 characters or more) is refused before any parsing');
  const big = 'x'.repeat(10000);
  check(TC.readBriao(big, OPTS).error.key === 'sim.custom.code.err.long', 'an oversized link (4,000 characters or more) is refused');
  // a body with a valid checksum but a wrong field: the checksum passes, the field check must catch it
  const crafted = (poke) => { const b = poke; return `PIM1.${b}.${TC.checksum(b)}`; };
  // one Pokémon with its twelve fields; the defaults are a valid Bastiodon on place 1
  const pk = (f) => { const d = { species: 411, level: 5000, power: 1, quality: 1000, shiny: 0, ivs: '1_1_1_1_1_1', refino: '0_0_0_0_0_0', zmove: '', fisico: 0, starter: 0, passive: '', place: 1, ...f }; return [d.species, d.level, d.power, d.quality, d.shiny, d.ivs, d.refino, d.zmove, d.fisico, d.starter, d.passive, d.place].join('-'); };
  const badLevel = TC.decodeTeam(crafted(pk({ level: 0 })), OPTS);
  check(!badLevel.ok && badLevel.error.key === 'sim.custom.code.err.field' && badLevel.error.params.field === 'level', 'a valid checksum does not hide a level of 0');
  const badPower = TC.decodeTeam(crafted(pk({ power: 9 })), OPTS);
  check(!badPower.ok && badPower.error.params.field === 'power', 'a power outside P1–P5 is refused');
  const badIv = TC.decodeTeam(crafted(pk({ ivs: '1_1_1_1_1_40' })), OPTS);
  check(!badIv.ok && badIv.error.params.field === 'ivs', 'an IV of 40 is refused (valid range 1 to 32)');
  const badSpecies = TC.decodeTeam(crafted(pk({ species: 999999 })), OPTS);
  check(!badSpecies.ok && badSpecies.error.params.field === 'species', 'an unknown species id is refused');
  const six = Array.from({ length: 6 }, (_, i) => pk({ place: i })).join('~');
  check(TC.decodeTeam(crafted(six), OPTS).error.key === 'sim.custom.code.err.size', 'a team of six Pokémon is refused (the limit is five)');
  const twice = [pk({ place: 3 }), pk({ place: 3 })].join('~');
  check(TC.decodeTeam(crafted(twice), OPTS).error.key === 'sim.custom.code.err.place', 'two Pokémon on the same board place are refused');
  check(TC.decodeTeam(crafted('411-5000-1-1000-0-1_1_1_1_1_1-0_0_0_0_0_0--0'), OPTS).error.key === 'sim.custom.code.err.format', 'a Pokémon with too few fields is refused as a format error');
}

// ---- the briaoAle link: import only ----
const LINK = 'https://briaoale.github.io/tools/simulador/#a=2%7E411-5017-1-1.344-1-7_32_28_16_11_24-2_3_3_1_2_0-ROCK-1-LittleT0M%7E%211%7E445-2832-4-1.795-0-32_20_13_12_28_32-1_1_1_0_1_0--0-LittleT0M%7E%2124%7E609-1435-3-1.8-0-7_23_18_30_32_23-0_0_0_0_0_0--0-LittleT0M%7E%2123%7E2014-1320-4-1.59-0-18_21_18_31_24_15-0_0_0_0_0_0--0-LittleT0M%7E%2117%7E3009-4241-2-1.6-0-27_27_27_27_27_27-0_0_0_1_0_0--0-LittleT0M%7E&f=601-700';
{
  const r = TC.readBriao(LINK, OPTS);
  check(r.ok && r.entries.length === 5 && r.skipped === 0, `the briaoAle example link imports five Pokémon, none skipped (${r.ok ? r.entries.length : r.error.key})`);
  if (r.ok) {
    const b1 = r.entries[0];
    check(b1.especie === 411 && b1.nivel === 5017 && b1.potencia === 1 && b1.qualidade === 1.344 && b1.shiny === true, 'the Bastiodon of the link reads as species 411, level 5,017, P1, quality 1.344, shiny');
    check(JSON.stringify(b1.ivs) === '[7,32,28,16,11,24]' && JSON.stringify(b1.refino) === '[2,3,3,1,2,0]', 'the IVs follow HP, ATK, DEF, SP.ATK, SP.DEF, SPD and the refines are read in the same order');
    check(b1.zmove === 'ROCK' && b1.zInicial === false && b1.fisico === true, 'the Z-Move ROCK of the link is a disc Z-Move, physical');
    check(b1.passiva === 'rocky_helmet', 'the imported Bastiodon gets its species passive as the default');
    check(!('dono' in b1) && !JSON.stringify(r.entries).includes('LittleT0M'), 'the trainer name of the link is dropped');
    check(JSON.stringify(r.casas) === '[2,1,24,23,17]', 'the board places of the link are kept (2, 1, 24, 23, 17)');
    check(r.entries.every((e) => e.source === 'custom' && e.check === 'unchecked'), 'every imported Pokémon is marked custom (never Exact) and has no printed stats to compare');
  }
  check(TC.readBriao(LINK.split('#')[1], OPTS).ok, 'the bare hash of the link (the part after "#") is accepted');
  check(TC.readBriao(decodeURIComponent(LINK.split('#a=')[1].split('&')[0]), OPTS).ok, 'the bare team text, with no name of the parameter, is accepted');
  check(TC.readBriao('#a=' + LINK.split('#a=')[1].split('&')[0], OPTS).ok, 'a hash with the parameter a is accepted without the page address');
  check(!TC.readBriao(LINK.replace('2%7E411', '2%7E999999'), OPTS).ok, 'a link with an unknown species is refused');
  check(TC.readBriao('nope', OPTS).error.key === 'sim.custom.code.err.format', 'text that is not a link is refused as a format error');
  check(TC.readBriao('https://briaoale.github.io/tools/simulador/#f=1-10', OPTS).error.key === 'sim.custom.code.err.format', 'a link with no team (only the ranking range) is refused');
  const noPlace = LINK.replace('2%7E411', '%7E411');
  const rp = TC.readBriao(noPlace, OPTS);
  check(rp.ok && rp.skipped === 1 && rp.entries.length === 4, 'a Pokémon without a board place is left out and counted (skipped 1)');
}

// the Starter TM of a link (the "TM" prefix of the Z-Move field) is read as the Starter flag
{
  const r = TC.readBriao('https://briaoale.github.io/tools/simulador/#a=3%7E6-2570-2-1.6-0-27_27_27_27_27_27-0_0_0_0_0_0-TMFIRE-0-LittleT0M', OPTS);
  check(r.ok && r.entries[0].zmove === 'FIRE' && r.entries[0].zInicial === true, 'the TM FIRE of a link is the Starter TM (zInicial)');
}

// ---- the same two Pokémon in Portuguese, English and Spanish: each sheet reproduces its six printed stats, and the three
// languages of a Pokémon give the identical entry ----
const PRINTED = { bastiodon: [16205, 24273, 46302, 16522, 33044, 16631], charizard: [5567, 5424, 5188, 6406, 5463, 6495] };
const LANGS = ['pt', 'en', 'es'];
const SHEET = {};
for (const lang of LANGS) {
  SHEET[lang] = {
    bastiodon: parse2(`custom-ficha-bastiodon-${lang}.md`),
    charizard: parse2(`custom-ficha-charizard-starter-${lang}.md`),
  };
}
function parse2(name) { return C.parseFicha(readFix(name), OPTS); }
for (const lang of LANGS) {
  for (const who of ['bastiodon', 'charizard']) {
    const r = SHEET[lang][who];
    const printed = PRINTED[who];
    const computed = r.ok ? statsOf(r.entry, r.entry.nivel) : null;
    const keys = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'];
    const same = computed && keys.every((k, i) => computed[k] === printed[i]);
    check(r.ok && r.entry.check === 'match' && same, `the ${lang} sheet of ${who} reproduces its six printed stats (${printed.join(', ')})`);
  }
}
for (const who of ['bastiodon', 'charizard']) {
  const a = JSON.stringify(SHEET.pt[who].entry);
  check(SHEET.en[who].ok && SHEET.es[who].ok && JSON.stringify(SHEET.en[who].entry) === a && JSON.stringify(SHEET.es[who].entry) === a,
    `the pt, en and es sheets of ${who} give the identical entry`);
}
check(SHEET.en.charizard.entry.zInicial === true && SHEET.es.charizard.entry.zInicial === true, 'the Starter marker is detected in English and Spanish too');
check(SHEET.en.bastiodon.entry.aoe === true && SHEET.es.bastiodon.entry.aoe === true, 'the AoE TM line is read in English ("AoE TM: yes") and Spanish ("TM AoE: sí")');
check(SHEET.en.charizard.entry.fisico === false && SHEET.es.bastiodon.entry.fisico === true, 'the category is read as Physical/Special and Físico/Especial');

finish();
