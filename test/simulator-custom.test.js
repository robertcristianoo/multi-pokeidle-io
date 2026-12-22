// Custom Pokémon from a pasted sheet: the parser and self-check (pure), the team flow in the window (add, replace, remove, undo,
// passive, badge, the note of the result) and the session (a language change keeps it; a stored entry is checked again).
// The sheets are synthetic: they follow the format described for the game's "copy sheet" text, built from the stats of a
// profile sample with the nickname and the owner removed. The labels of the real game are not verified (see the report).
const { app, check, finish, waitFor, literal } = require('./helpers');
require('../src/i18n').setLang('pt-BR');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createSimulator } = require('../src/simulator');
const { createProfileStore } = require('../src/simulator/profiles');
const AREA = require('../src/i18n/areas/simulator');
const PT = AREA['pt-BR'];
const C = require('../src/simulator/web/deck/custom.js');

// the engine's own functions, loaded the way the page loads them (no DOM needed)
const WEB = path.join(__dirname, '..', 'src', 'simulator', 'web');
const sb = {};
sb.window = sb;
sb.globalThis = sb;
for (const f of ['catalogo/especies.js', 'catalogo/pve-power.js', 'catalogo/passivas.js', 'deck/units.js']) {
  vm.runInNewContext(fs.readFileSync(path.join(WEB, f), 'utf8'), sb);
}
const SU = sb.SimUnits;
const SPECIES = [...SU.SPECIES.values()];
const statsOf = (e, level) => SU.statsOf(e, level);
const parse = (text, extra = {}) => C.parseFicha(text, { species: SPECIES, statsOf, passiveOf: (sp) => SU.passiveOf(sp), ...extra });

// five Pokémon of a profile sample: the game's own stats at the real level (levels up to 11,113), no owner or nickname
const SAMPLE = [
  { speciesId: 76, level: 9927, potencia: 2, quality: 1.768, shiny: true, ivs: [17, 7, 29, 26, 25, 16], refino: [4, 3, 4, 1, 4, 0], stats: [63404, 67583, 94714, 53277, 58703, 41374], tm: 'ROCK' },
  { speciesId: 141, level: 9244, potencia: 1, quality: 1.74, shiny: true, ivs: [32, 24, 31, 21, 2, 11], refino: [1, 3, 2, 1, 0, 0], stats: [58670, 71702, 72997, 46649, 31963, 47874], tm: 'WATER' },
  { speciesId: 464, level: 9872, potencia: 2, quality: 1.571, shiny: true, ivs: [3, 19, 29, 12, 26, 23], refino: [3, 3, 3, 0, 3, 0], stats: [59225, 80786, 85249, 35260, 49096, 41075], tm: 'GROUND' },
  { speciesId: 3006, level: 10015, potencia: 3, quality: 1.486, shiny: true, ivs: [19, 18, 30, 29, 31, 13], refino: [5, 1, 5, 11, 4, 0], stats: [58260, 63973, 64881, 103446, 82122, 60667], tm: 'FIRE' },
  { speciesId: 3248, level: 11113, potencia: 1, quality: 1.775, shiny: true, ivs: [19, 14, 27, 9, 14, 30], refino: [5, 10, 6, 3, 5, 0], stats: [82229, 106577, 110798, 61203, 80724, 75329], tm: 'ROCK' },
];
// the two real sheets (fixtures) and the briaoAle example link, for the window checks of the team code
const CHAR_SHEET = fs.readFileSync(path.join(__dirname, 'fixtures', 'custom-ficha-charizard-starter-pt.md'), 'utf8');
const BAST_SHEET = fs.readFileSync(path.join(__dirname, 'fixtures', 'custom-ficha-bastiodon-pt.md'), 'utf8');
const BRIAO_LINK = 'https://briaoale.github.io/tools/simulador/#a=2%7E411-5017-1-1.344-1-7_32_28_16_11_24-2_3_3_1_2_0-ROCK-1-LittleT0M%7E%211%7E445-2832-4-1.795-0-32_20_13_12_28_32-1_1_1_0_1_0--0-LittleT0M%7E%2124%7E609-1435-3-1.8-0-7_23_18_30_32_23-0_0_0_0_0_0--0-LittleT0M%7E%2123%7E2014-1320-4-1.59-0-18_21_18_31_24_15-0_0_0_0_0_0--0-LittleT0M%7E%2117%7E3009-4241-2-1.6-0-27_27_27_27_27_27-0_0_0_1_0_0--0-LittleT0M%7E&f=601-700';
const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const WORDS = {
  pt: { title: (n) => `# ${n} — ficha do PokeIdle`, nick: 'Apelido', species: 'Espécie', shiny: 'Shiny', yes: 'sim', no: 'não', level: 'Nível', power: 'Potência', quality: 'Qualidade', zmove: 'Z-Move', none: 'nenhum', cat: 'Categoria', phys: 'Físico', spec: 'Especial', aoe: 'TM AoE', tm: (t) => `${t} (o TM elemental de ${t})`, starter: (t) => `${t} (é o TM do Inicial)`, head: (l) => `| Stat | Base da espécie | Refino | IV (1–32) | Stat atual (nível ${l}) |` },
  en: { title: (n) => `# ${n} — PokeIdle sheet`, nick: 'Nickname', species: 'Species', shiny: 'Shiny', yes: 'yes', no: 'no', level: 'Level', power: 'Power', quality: 'Quality', zmove: 'Z-Move', none: 'none', cat: 'Category', phys: 'Physical', spec: 'Special', aoe: 'TM AoE', tm: (t) => `${t} (the elemental TM of ${t})`, starter: (t) => `${t} (it is the Starter TM)`, head: (l) => `| Stat | Base | Refine | IV (1–32) | Current stat (level ${l}) |` },
  es: { title: (n) => `# ${n} — ficha de PokeIdle`, nick: 'Apodo', species: 'Especie', shiny: 'Shiny', yes: 'sí', no: 'no', level: 'Nivel', power: 'Potencia', quality: 'Calidad', zmove: 'Z-Move', none: 'ninguno', cat: 'Categoría', phys: 'Físico', spec: 'Especial', aoe: 'TM AoE', tm: (t) => `${t} (el TM elemental de ${t})`, starter: (t) => `${t} (es el TM del Inicial)`, head: (l) => `| Stat | Base | Refino | IV (1–32) | Stat actual (nivel ${l}) |` },
};
const LABELS = ['HP', 'ATK', 'DEF', 'SP.ATK', 'SP.DEF', 'SPD'];
// a sheet in one language; opts: zmove (a type or null), starter, printed (override of the printed stats), noIvs, noTable, nick
function sheet(lang, p, opts = {}) {
  const w = WORDS[lang];
  const sp = SPECIES.find((e) => e.id === p.speciesId);
  const L = []; // the lines of the sheet
  L.push(w.title(sp.n));
  L.push(`${w.nick}: ${opts.nick || 'Jogador Teste'}`);
  L.push('## O pokemon');
  L.push(`- ${w.species}: ${sp.n} (#${sp.id}) — ${sp.t.join(' / ')}`);
  L.push(`- ${w.shiny}: ${p.shiny ? w.yes : w.no}`);
  L.push(`- ${w.level}: ${fmt(p.level)}`);
  L.push(`- ${w.power}: P${p.potencia}`);
  L.push(`- ${w.quality}: ${p.quality.toFixed(3)}`);
  const z = opts.zmove === undefined ? p.tm : opts.zmove;
  L.push(`- ${w.zmove}: ${z === null ? w.none : opts.starter ? w.starter(z) : w.tm(z)}`);
  if (z !== null) L.push(`- ${w.cat}: ${p.fisico === false ? w.spec : w.phys}`);
  L.push(`- ${w.aoe}: ${w.no}`);
  L.push('## Stats');
  if (!opts.noTable) {
    L.push(w.head(p.level));
    L.push('|---|---|---|---|---|');
    LABELS.forEach((label, i) => {
      const iv = opts.noIvs ? 'desconhecido' : String(p.ivs[i]);
      const r = p.refino[i];
      const cur = opts.printed ? opts.printed[i] : p.stats[i];
      L.push(`| ${label} | ${sp.b[i]} | ${r ? '+' + r : '0'} | ${iv} | ${fmt(cur)} |`);
    });
    L.push('| Total | 0 | 0 | 0 | 0 |');
  }
  return L.join('\n');
}
const KEYS = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'];

app.whenReady().then(async () => {
  // ---- 1. parser and self-check (no window) ----
  let fine = 0;
  for (const lang of ['pt', 'en', 'es']) {
    for (const p of SAMPLE) {
      const r = parse(sheet(lang, p));
      const e = r.entry;
      const same = r.ok && e.especie === p.speciesId && e.nivel === p.level && e.potencia === p.potencia && e.qualidade === p.quality
        && e.shiny === p.shiny && e.ivs.join() === p.ivs.join() && e.refino.join() === p.refino.join();
      if (same && e.check === 'match' && r.diffs.length === 0) fine++;
      else console.log('   not read:', lang, p.speciesId, JSON.stringify(r.error || r.diffs));
    }
  }
  check(fine === 15, `15 synthetic sheets (5 Pokémon in pt, en, es) are read and match the game's printed stats (${fine}/15)`);

  const r0 = parse(sheet('pt', SAMPLE[0]));
  check(r0.entry.source === 'custom' && r0.entry.passiva === SU.passiveOf(r0.entry.especie) && r0.entry.estimado === false && r0.entry.aoe === false, 'a custom entry has source custom, the species passive by default and is not an estimate');
  check(!JSON.stringify(r0).includes('Jogador Teste') && !('nick' in r0.entry) && !JSON.stringify(r0.entry).includes('Apelido'), 'the nickname line is never kept in the result');
  check(r0.entry.zmove === 'ROCK' && r0.entry.fisico === true && r0.entry.zInicial === false, 'the Z-Move type and category are read (physical)');

  // the self-check uses the real level: Mega Tyranitar is at level 11,113, far above the battle level of 150
  check(SU.battleLevel(11113) !== 11113 && parse(sheet('pt', SAMPLE[4])).entry.check === 'match', 'the check compares the printed stats at the real level (above the battle level)');

  const bad = parse(sheet('pt', SAMPLE[0], { printed: [63404, 67583 + 100, 94714, 53277, 58703, 41374] }));
  check(bad.ok && bad.entry.check === 'mismatch' && bad.diffs.length === 1 && bad.diffs[0].stat === 'atk', 'a changed printed stat is a mismatch that names the stat, and the entry is marked');
  check(bad.diffs[0].printed === 67683 && bad.diffs[0].computed === 67583, 'the mismatch keeps both numbers for the warning');
  const noCheck = C.parseFicha(sheet('pt', SAMPLE[1]), { species: SPECIES });
  check(noCheck.ok && noCheck.entry.check === 'unchecked', 'without a stats function the entry is unchecked, not claimed as a match');

  check(parse(sheet('pt', SAMPLE[0], { zmove: 'WATER' })).warnings.includes('zmove-type') && parse(sheet('pt', SAMPLE[0], { zmove: 'WATER' })).ok, 'a Z-Move type the species does not have is kept with a warning, not refused');
  const starter = ['pt', 'en', 'es'].map((l) => parse(sheet(l, SAMPLE[2], { zmove: 'GROUND', starter: true })).entry.zInicial);
  check(starter.every((x) => x === true), 'the Starter TM is read in pt, en and es (zInicial)');
  check(parse(sheet('es', SAMPLE[3], { zmove: null })).entry.zmove === null && parse(sheet('en', SAMPLE[3], { zmove: null })).entry.zmove === null, 'a Z-Move line saying none, ninguno, nenhum gives no Z-Move');
  check(parse(sheet('pt', SAMPLE[1])).entry.aoe === false, 'the AoE line is read and has no effect on the entry');

  // the error cases: each one names the field or the rule, and nothing is kept
  const errOf = (text, extra) => { const r = parse(text, extra); return r.ok ? 'ok' : r.error.key + (r.error.params.field ? ':' + r.error.params.field : '') + (r.code ? ':' + r.code : ''); };
  const good = sheet('pt', SAMPLE[0]);
  check(errOf('') === 'sim.custom.err.empty' && errOf('   \n  ') === 'sim.custom.err.empty', 'an empty text is refused');
  check(errOf('x'.repeat(C.MAX_LENGTH + 1)) === 'sim.custom.err.long', 'a text over the limit is refused before it is read');
  check(errOf('hello world\nthis is not a sheet') === 'sim.custom.err.lang', 'a text with no known label is refused as not a supported sheet');
  check(errOf(good.replace(/- Qualidade: .*\n/, '')) === 'sim.custom.err.missing:quality', 'a sheet with no quality line is refused and names the field');
  check(errOf(sheet('pt', SAMPLE[0], { noIvs: true })) === 'sim.custom.err.missing:ivs', 'an old sheet with no per-stat IVs is refused (the IVs are not invented)');
  check(errOf(sheet('pt', SAMPLE[0], { noTable: true })) === 'sim.custom.err.missing:stats', 'a sheet with no stat table is refused');
  check(errOf(good.replace('Nível: 9,927', 'Nível: 0')) === 'sim.custom.err.level', 'a level of 0 is refused');
  check(errOf(good.replace('Nível: 9,927', 'Nível: 200,001')) === 'sim.custom.err.level', 'a level above 200000 is refused');
  check(errOf(good.replace('Potência: P2', 'Potência: P6')) === 'sim.custom.err.power', 'a power of P6 is refused');
  check(errOf(good.replace('Qualidade: 1.768', 'Qualidade: 2.000')) === 'sim.custom.err.quality', 'a quality of 2.000 is refused');
  check(errOf(good.replace('| 17 |', '| 33 |')) === 'sim.custom.err.iv', 'an IV of 33 is refused');
  check(errOf(good.replace('| +4 |', '| +10000 |')) === 'sim.custom.err.refine', 'a refine of 10000 is refused');
  check(errOf(good.replace('Z-Move: ROCK (o TM elemental de ROCK)', 'Z-Move: XYZWV')) === 'sim.custom.err.zmove', 'a Z-Move that is not a known type is refused');
  check(errOf(good.replace('Espécie: Golem', 'Espécie: Golemzao')) === 'sim.custom.err.species:species', 'a species name not in the catalog asks the user to pick it');
  const pick = parse(good.replace('Espécie: Golem', 'Espécie: Golemzao'), { speciesId: 76 });
  check(pick.ok && pick.entry.especie === 76, 'the species the user picks from the list is used');
  check(errOf(good.replace('Golem (#76)', '<b>Golem</b> (#76)')) === 'sim.custom.err.species:species', 'markup in the species name is not read as the name');
  const injected = sheet('pt', SAMPLE[1], { nick: '<img src=x onerror=alert(1)>' });
  const ri = parse(injected);
  check(ri.ok && !JSON.stringify(ri).includes('onerror') && !JSON.stringify(ri).includes('<img'), 'markup in the nickname line is dropped, not kept in the entry');

  const validOk = C.validEntry(r0.entry, SPECIES, ['burn', 'rock_smash', SU.passiveOf(r0.entry.especie)]);
  check(validOk, 'a freshly read entry passes the stored-entry check');
  const tamper = (f) => C.validEntry({ ...r0.entry, ...f }, SPECIES, ['burn', 'rock_smash']);
  check(!tamper({ ivs: [33, 7, 29, 26, 25, 16] }) && !tamper({ source: 'x' }) && !tamper({ passiva: 'bogus' }) && !tamper({ especie: 99999 }) && !tamper({ zmove: 'XYZ' }) && !tamper({ check: 'nope' }), 'a stored entry with a bad IV, source, passive, species, Z-Move or check is dropped');
  check(tamper({ passiva: 'burn' }) && tamper({ passiva: null }), 'a stored entry with a known passive or none is kept');

  const src = fs.readFileSync(path.join(WEB, 'deck', 'custom.js'), 'utf8');
  check(!/\beval\(|new Function|innerHTML|outerHTML|insertAdjacentHTML/.test(src), 'the parser never builds markup or runs text as code');

  // ---- 2. the team in the window ----
  const fakeTracker = async (url) => {
    const route = new URL(url).pathname.split('/').pop();
    const ok = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
    if (route === 'partidas') return ok({ partidas: [{ em: '2026-12-19T00:00:00Z' }] });
    if (route === 'partida') return ok({ eu: { pks: [{ id: 3006, nivel: 900, shiny: 0, hp: 150000 }, { id: 3009, nivel: 900, shiny: 0, hp: 150000 }, { id: 395, nivel: 700, shiny: 0, hp: 110000 }] } });
    throw new Error(`the test has no answer for ${url}`);
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = fakeTracker;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pkcustom-'));
  const sim = createSimulator({
    getSlots: () => [],
    store: createProfileStore({ file: path.join(dir, 'profiles.json') }),
    sampleFile: path.join(dir, 'sample.json'),
    opponents: { stale: () => false, body: () => null, refresh: async () => false },
  });
  try {
    await sim.show();
    const win = sim.win();
    const run = (code) => win.webContents.executeJavaScript(code);
    const loaded = () => run('document.readyState === "complete" && !!window.SimTutorial && !!document.getElementById("custom-add")');
    check(await waitFor(loaded, 8000), 'the page loads with the add-from-sheet control');
    await run('window.SimTutorial.close()');
    const cards = () => run('document.querySelectorAll("#mine-team .pk:not(.slot)").length');
    const badge = () => run('document.querySelector("#mine-team .teamhead .tag")?.textContent ?? null');
    const fill = (text) => run(`(() => { const x = document.getElementById('custom-text'); x.value = ${literal(text)}; x.dispatchEvent(new Event('input')); })()`);
    const read = () => run('document.getElementById("custom-read").click()');
    const msg = () => run('document.getElementById("custom-msg").textContent');
    const visible = (id) => run(`!document.getElementById(${literal(id)}).hidden`);

    await run(`(() => { document.getElementById('mine-nick').value = 'Amy'; document.getElementById('mine-form').requestSubmit(); })()`);
    check(await waitFor(async () => (await cards()) === 3 && (await run('!document.getElementById("mine-load").disabled')), 8000), 'a tracker team of three Pokémon is loaded');
    check((await badge()) === PT['sim.ui.estimated'] && (await run('document.querySelectorAll("#mine-team .pk.slot").length')) === 2, 'the team is estimated and shows two free places');

    // add a sheet from the header button
    await run('document.getElementById("custom-add").click()');
    check(await waitFor(() => run('document.getElementById("custom").open'), 3000), 'the add-from-sheet button opens the dialog');
    check((await run('document.getElementById("custom-fill").hidden')) === true, 'before a sheet is read there is nothing to confirm');
    await fill('texto sem ficha');
    await read();
    check((await msg()) === PT['sim.custom.err.lang'], 'a text that is not a sheet shows the matching message');
    check((await visible('custom-preview')) === false, 'a refused sheet shows no preview');
    await fill(sheet('pt', SAMPLE[0]));
    await read();
    check(await waitFor(() => visible('custom-preview'), 3000), 'a sheet that reads shows the preview');
    check((await run('document.getElementById("custom-fields").textContent')).includes(new Intl.NumberFormat('pt-BR').format(9927)), 'the preview shows the level as the sheet has it');
    check((await run('!!document.querySelector("#custom-sprite img, #custom-sprite .nosprite")')) === true, 'the preview shows the species sprite (or its placeholder)');
    check((await run('document.getElementById("custom-warn").textContent')) === PT['sim.custom.check.ok'], 'the preview says the printed stats match the simulator');
    check((await visible('custom-fill')) === true, 'a read sheet can be added to the team');
    await run(`(() => { const s = document.getElementById('custom-passive'); s.value = 'burn'; })()`);
    await run('document.getElementById("custom-fill").click()');
    check(await waitFor(() => run('!document.getElementById("custom").open'), 4000), 'adding closes the dialog');
    check(await waitFor(async () => (await cards()) === 4, 4000), 'the sheet is added to the team as a fourth Pokémon');
    check((await run('document.querySelectorAll("#mine-team .tag.custom").length')) === 1, 'the new Pokémon carries the Custom tag');
    check((await badge()) === PT['sim.ui.modified'], 'the team badge says Modified, not Exact or Estimated');
    check((await run('document.getElementById("mine-read").hidden')) === true, 'a team with a custom Pokémon hides the read-exact button');
    check((await visible('custom-note')) === true, 'the result says that the fight includes a custom Pokémon');
    check((await run('document.querySelector("#mine-team .pk .pkacts select")?.value')) === 'burn', 'the passive picked in the preview is the one of the card');
    check((await run('document.querySelector("#mine-team .pk.custom .pchip")?.textContent')) === 'Burn', 'the custom card shows its passive chip');
    check((await visible('team-undo')) === true, 'the team change can be undone');

    // replace the first Pokémon with another sheet (a mismatch is a warning, not a refusal)
    await run('[...document.querySelectorAll("#mine-team .pkacts button")][0].click()');
    check(await waitFor(() => run('document.getElementById("custom").open'), 3000), 'replace opens the dialog for that slot');
    check((await run('document.getElementById("custom-replace").textContent')) === PT['sim.custom.replace'].replace('{n}', '1'), 'the replace button names the slot');
    await fill(sheet('pt', SAMPLE[3], { printed: [58260, 63973 + 50, 64881, 103446, 82122, 60667] }));
    await read();
    check(await waitFor(() => visible('custom-replace'), 3000), 'the mismatched sheet still reads');
    check((await run('document.getElementById("custom-warn").textContent')).includes('ATK'), 'the mismatch warning names the stat');
    await run('document.getElementById("custom-replace").click()');
    check(await waitFor(() => run('!document.getElementById("custom").open'), 4000), 'replacing closes the dialog');
    check(await waitFor(async () => (await cards()) === 4 && (await run('document.querySelectorAll("#mine-team .tag.custom.mismatch").length')) === 1, 4000), 'the slot holds the new Pokémon, marked as a mismatch, and the team still has four');

    // undo is one step: it takes back the replacement, and the sheet added before it stays
    await run('document.getElementById("team-undo").click()');
    check(await waitFor(async () => (await cards()) === 4 && (await run('document.querySelectorAll("#mine-team .tag.custom.mismatch").length')) === 0, 4000), 'undo takes back the replacement and keeps the sheet added before it');
    check((await visible('team-undo')) === false, 'after the undo there is nothing left to undo');

    // a new custom Pokémon into a free place, then removing one
    await run('document.querySelector("#mine-team .pk.slot").click()');
    check(await waitFor(() => run('document.getElementById("custom").open'), 3000), 'a free place opens the dialog to fill it');
    await fill(sheet('en', SAMPLE[1]));
    await read();
    check(await waitFor(() => visible('custom-fill'), 3000), 'the English sheet reads');
    await run('document.getElementById("custom-fill").click()');
    check(await waitFor(async () => (await cards()) === 5, 4000), 'the free place takes the new Pokémon');
    await run('[...document.querySelectorAll("#mine-team .pkacts button")].find((b) => b.textContent === ' + literal(PT['sim.custom.remove']) + ').click()');
    check(await waitFor(async () => (await cards()) === 4, 4000), 'remove takes one Pokémon off the team');

    // a species the list does not know: the user picks it, then the sheet reads
    await run('document.getElementById("custom-add").click()');
    await waitFor(() => run('document.getElementById("custom").open'), 3000);
    await fill(sheet('pt', SAMPLE[0]).replace('Golem (#76)', 'Golemzao (#76)'));
    await read();
    check(await waitFor(() => visible('custom-species-row'), 3000), 'an unknown species name shows the species list');
    check((await msg()) === PT['sim.custom.err.species'].replace('{name}', 'Golemzao'), 'the message names the species that was not found');
    await run(`(() => { const s = document.getElementById('custom-species'); s.value = [...s.options].find((o) => o.textContent === 'Golem').value; s.dispatchEvent(new Event('change')); })()`);
    check(await waitFor(() => visible('custom-preview'), 4000), 'the picked species reads the sheet');
    await run('document.getElementById("custom-cancel").click()');
    check(await waitFor(() => run('!document.getElementById("custom").open'), 3000), 'cancel closes the dialog without adding');
    check((await cards()) === 4, 'cancel adds nothing');

    // a language change (a reload of the page) keeps the custom Pokémon
    await run('document.getElementById("custom-add").click()');
    await waitFor(() => run('document.getElementById("custom").open'), 3000);
    await fill(sheet('es', SAMPLE[2]));
    await read();
    await waitFor(() => visible('custom-fill'), 3000);
    await run('document.getElementById("custom-fill").click()');
    await waitFor(async () => (await cards()) === 5, 4000);
    await run('window.dispatchEvent(new Event("pagehide"))'); // the session is written when the page is left or the language changes
    const stored = await run('sessionStorage.getItem("sim.session")');
    check(stored && stored.includes('"source":"custom"'), 'the session keeps the custom Pokémon');
    // the stored copy is altered on the way out: the page checks it again and drops it
    await run(`(() => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) {
      if (k === 'sim.session') { const s = JSON.parse(v); for (const e of s.mine.entries) if (e.source === 'custom') e.ivs[0] = 99; v = JSON.stringify(s); }
      return set.call(this, k, v); }; })()`);
    win.webContents.reload();
    check(await waitFor(loaded, 10000), 'the page reloads');
    await run('window.SimTutorial && window.SimTutorial.close()');
    check(await waitFor(async () => (await cards()) === 2, 6000), 'after a reload the team comes back with its tracker Pokémon, and the altered custom ones are dropped');
    check((await run('document.querySelectorAll("#mine-team .tag.custom").length')) === 0, 'no custom tag is left for the dropped Pokémon');
    check((await badge()) === PT['sim.ui.modified'] || (await badge()) === PT['sim.ui.estimated'], 'the badge of the restored team is one of the known ones');
    // the team code and the Starter box, in the window: copy (the clipboard is stubbed to keep the text), the paste dialog,
    // the Starter TM box, the species passive as the default, a bad checksum, and a briaoAle link that replaces the team
    await run('(() => { navigator.clipboard.writeText = async (text) => { window.__copied = text; }; return true; })()');
    await run('document.getElementById("team-copy").click()');
    check(await waitFor(() => run('typeof window.__copied === "string" && window.__copied.startsWith("PIM1.")'), 3000), 'the copy button puts a PIM1 team code on the clipboard');
    const code = await run('window.__copied');
    const teamSize = await cards();
    check(!code.includes('Amy') && !/apelido|nick/i.test(code), 'the copied code holds no nickname');
    await run('document.getElementById("team-paste").click()');
    check(await waitFor(() => run('document.getElementById("code").open'), 3000), 'the paste button opens the team-code dialog');
    const codeText = (text) => run(`(() => { const x = document.getElementById('code-text'); x.value = ${literal(text)}; x.dispatchEvent(new Event('input')); })()`);
    const codeRead = () => run('document.getElementById("code-read").click()');
    const codeMsg = () => run('document.getElementById("code-msg").textContent');
    await codeText(code);
    await codeRead();
    check(await waitFor(() => run('!document.getElementById("code-import").hidden'), 3000), 'the code reads and shows the replace button');
    check((await run('document.querySelectorAll("#code-list li").length')) === teamSize, `the preview lists the ${teamSize} Pokémon of the code`);
    await run('document.getElementById("code-import").click()');
    check(await waitFor(async () => (await cards()) === teamSize && !(await run('document.getElementById("code").open')), 4000), 'importing our code keeps the team size');
    check((await run('document.querySelectorAll("#mine-team .tag.custom").length')) === teamSize, 'every Pokémon of an imported code is marked custom');
    check((await badge()) === PT['sim.ui.modified'], 'the badge says Modified after a code import, never Exact');
    await run('document.getElementById("team-undo").click()');
    check(await waitFor(async () => (await run('document.querySelectorAll("#mine-team .tag.custom").length')) === 0, 4000), 'undo brings the tracker team back after the code import');

    // a code with a changed checksum character is refused and imports nothing
    await run('document.getElementById("team-paste").click()');
    await waitFor(() => run('document.getElementById("code").open'), 3000);
    await codeText(code.slice(0, -1) + (code.slice(-1) === '0' ? '1' : '0'));
    await codeRead();
    check(await waitFor(async () => (await codeMsg()) === PT['sim.custom.code.err.checksum'], 3000), 'a code with a wrong checksum shows its message');
    check(await run('document.getElementById("code-import").hidden'), 'no replace button is shown for a refused code');
    await run('document.getElementById("code-cancel").click()');
    check(await waitFor(() => run('!document.getElementById("code").open'), 3000), 'cancel closes the team-code dialog');

    // the Starter TM box: detected from the Charizard sheet, can be changed, and kept in the team
    await run('document.getElementById("custom-add").click()');
    await waitFor(() => run('document.getElementById("custom").open'), 3000);
    await fill(CHAR_SHEET);
    await read();
    check(await waitFor(() => visible('custom-preview'), 4000), 'the Charizard sheet reads');
    check((await run('document.getElementById("custom-zinicial").checked')) === true && (await run('!document.getElementById("custom-z-row").hidden')), 'the Starter TM box is checked for the Charizard sheet');
    check((await run('document.getElementById("custom-passive").value')) === '', 'Charizard has no species passive, so the passive is none');
    await run('document.getElementById("custom-zinicial").click()');
    check((await run('document.getElementById("custom-zinicial").checked')) === false, 'the Starter TM box can be unchecked');
    await run('document.getElementById("custom-zinicial").click()');
    await run('document.getElementById("custom-fill").click()');
    check(await waitFor(async () => (await cards()) === teamSize + 1, 4000), 'the Charizard sheet is added to a free place');
    await run('window.dispatchEvent(new Event("pagehide"))');
    const kept = JSON.parse(await run('sessionStorage.getItem("sim.session")'));
    check(kept.mine.entries.some((e) => e.source === 'custom' && e.zmove === 'FIRE' && e.zInicial === true), 'the Starter flag is kept in the session');

    // the Bastiodon sheet: its species passive (rocky_helmet) is the default in the preview
    await run('document.getElementById("custom-add").click()');
    await waitFor(() => run('document.getElementById("custom").open'), 3000);
    await fill(BAST_SHEET);
    await read();
    check(await waitFor(() => visible('custom-preview'), 4000), 'the Bastiodon sheet reads');
    check((await run('document.getElementById("custom-passive").value')) === 'rocky_helmet', 'the passive select of Bastiodon is pre-set to its species passive');
    check((await run('document.getElementById("custom-zinicial").checked')) === false && (await run('document.getElementById("custom-z-row").hidden')) === false, 'the disc Z-Move of Bastiodon leaves the Starter box unchecked');
    await run('document.getElementById("custom-cancel").click()');
    check(await waitFor(() => run('!document.getElementById("custom").open'), 3000), 'cancel closes the sheet dialog');

    // a briaoAle link replaces the team with its five Pokémon, marked custom
    await run('document.getElementById("team-paste").click()');
    await waitFor(() => run('document.getElementById("code").open'), 3000);
    await codeText(BRIAO_LINK);
    await codeRead();
    check(await waitFor(() => run('document.querySelectorAll("#code-list li").length === 5'), 3000), 'a briaoAle link lists its five Pokémon');
    check((await run('document.getElementById("code-note").textContent')).includes(PT['sim.code.noteBriao']), 'the preview says the link keeps no trainer name');
    await run('document.getElementById("code-import").click()');
    check(await waitFor(async () => (await cards()) === 5, 4000), 'the link replaces the team with five Pokémon');
    check((await badge()) === PT['sim.ui.modified'], 'an imported link is Modified, never Exact');
    // every sim.custom key the page and the parser use exists in the three languages
    const deckDir = path.join(WEB, 'deck');
    const used = new Set([...(fs.readFileSync(path.join(deckDir, 'app.js'), 'utf8') + src + fs.readFileSync(path.join(deckDir, 'team-code.js'), 'utf8')).matchAll(/['"`](sim\.(?:custom|code)\.[\w.]+)['"`]/g)].map((m) => m[1]).filter((k) => !k.endsWith('.')));
    for (const f of ['species', 'level', 'power', 'quality', 'shiny', 'ivs', 'stats', 'zmove', 'category', 'refine', 'passive', 'starter', 'place']) used.add('sim.custom.field.' + f);
    for (const m of fs.readFileSync(path.join(deckDir, 'index.html'), 'utf8').matchAll(/data-i18n(?:-title|-placeholder)?="(sim\.(?:custom|code)\.[\w.]+)"/g)) used.add(m[1]);
    const lost = [];
    for (const k of used) for (const lang of ['en', 'pt-BR', 'es']) if (typeof AREA[lang][k] !== 'string' || !AREA[lang][k]) lost.push(`${lang}:${k}`);
    check(lost.length === 0, `every sim.custom key of the page exists in en, pt-BR and es (${used.size} keys, ${lost.join(', ') || 'none missing'})`);
  } catch (err) {
    console.error(err);
    check(false, `unexpected error: ${err.message}`);
  }
  globalThis.fetch = realFetch;
  sim.close();
  fs.rmSync(dir, { recursive: true, force: true });
  finish();
});
