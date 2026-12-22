// Editing a Pokémon of your team in the window: the editor opens from its card, the stats before and after, the range checks,
// the fight with and without the change (paired), the Modified mark and the reverts, the team code, a reload (a language change)
// and the range mode, where the comparison is not covered. The tracker is a fake fetch and no game account is open.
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
const TC = require('../src/simulator/web/deck/team-code.js');

// the engine's catalog, passives and stats, for the team code read back in this test (no DOM)
const WEB = path.join(__dirname, '..', 'src', 'simulator', 'web');
const sb = {};
sb.window = sb;
sb.globalThis = sb;
for (const f of ['catalogo/especies.js', 'catalogo/pve-power.js', 'catalogo/passivas.js', 'deck/passives.js', 'deck/units.js']) {
  vm.runInNewContext(fs.readFileSync(path.join(WEB, f), 'utf8'), sb);
}
const SU = sb.SimUnits;
const SPECIES = [...SU.SPECIES.values()];
const PASSIVE_IDS = sb.SimPassives.list.map((p) => p.id);

// a strong rival and a weaker one: the fight of the edited Pokémon has a difference to show
const rival = (id, level, zmove) => ({ especie: id, nivel: level, shiny: true, potencia: 4, qualidade: 1.8, ivs: [28, 28, 28, 28, 28, 28], refino: [0, 0, 0, 0, 0, 0], nota: null, zmove, fisico: false, aoe: false, estimado: true });
const PLAYERS = [
  { posicao: 1, nick: 'Rival', pontos: 9000, time: [rival(3009, 2400, 'WATER'), rival(3006, 2400, 'FIRE'), rival(395, 2400, 'WATER')] },
  { posicao: 2, nick: 'Other', pontos: 8000, time: [rival(3009, 900, 'WATER'), rival(395, 900, 'WATER')] },
];

async function fakeTracker(url) {
  const route = new URL(url).pathname.split('/').pop();
  const ok = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
  if (route === 'partidas') return ok({ partidas: [{ em: '2026-12-19T00:00:00Z' }] });
  if (route === 'partida') return ok({ eu: { pks: [{ id: 3006, nivel: 900, shiny: 0, hp: 150000 }, { id: 3009, nivel: 900, shiny: 0, hp: 150000 }, { id: 395, nivel: 700, shiny: 0, hp: 110000 }] } });
  throw new Error(`the test has no answer for ${url}`);
}

app.whenReady().then(async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = fakeTracker;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pksimedit-'));
  const sim = createSimulator({
    getSlots: () => [],
    store: createProfileStore({ file: path.join(dir, 'profiles.json') }),
    sampleFile: path.join(dir, 'sample.json'),
    opponents: { stale: () => false, body: () => JSON.stringify({ lidoEm: new Date().toISOString(), jogadores: PLAYERS }), refresh: async () => false },
  });
  try {
    await sim.show();
    const win = sim.win();
    const run = (code) => win.webContents.executeJavaScript(code);
    const loaded = () => run('document.readyState === "complete" && !!window.SimTutorial && !!document.getElementById("mine-form") && !!window.SimEdit');
    check(await waitFor(loaded, 8000), 'the page loads with the edit module');
    await run('window.SimTutorial.close()');
    const cards = () => run('document.querySelectorAll("#mine-team .pk:not(.slot)").length');
    const badge = () => run('document.querySelector("#mine-team .teamhead .tag")?.textContent ?? null');
    const open = (id) => run(`document.getElementById(${literal(id)}).open`);
    const setVal = (id, v) => run(`(() => { const x = document.getElementById(${literal(id)}); x.value = ${literal(v)}; x.dispatchEvent(new Event('input')); })()`);
    const click = (id) => run(`document.getElementById(${literal(id)}).click()`);
    const text = (id) => run(`document.getElementById(${literal(id)}).textContent`);
    const msg = () => text('edit-msg');
    const rowDiffs = () => run('[...document.querySelectorAll("#edit-stats tbody tr")].map((tr) => tr.lastElementChild.textContent)');

    // a tracker team (estimated), and an opponent picked from the list
    await run(`(() => { document.getElementById('mine-nick').value = 'Amy'; document.getElementById('mine-form').requestSubmit(); })()`);
    check(await waitFor(async () => (await cards()) === 3 && (await run('!document.getElementById("mine-load").disabled')), 8000), 'a tracker team of three Pokémon is loaded (estimated)');
    await run(`(() => { const s = document.getElementById('opp-search'); s.focus(); s.value = 'riv'; s.dispatchEvent(new Event('input')); })()`);
    await run(`document.querySelector('#opp-list li').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
    check(await waitFor(() => run('document.getElementById("opp-name").textContent.includes("Rival")'), 3000), 'the opponent is the Rival');

    // 1. open the editor from the first card: nothing changed yet, the difference column reads zero
    await run('document.querySelector("#mine-team .pk:not(.slot) .edit-btn").click()');
    check(await waitFor(() => open('edit'), 3000), 'the Edit button of a card opens the editor');
    check((await run('document.querySelectorAll("#edit-stats tbody tr").length')) === 7, 'the stats table has six stats and a total');
    check((await rowDiffs()).every((d) => d === '0'), 'before any change every difference is zero');
    check((await run('!document.getElementById("edit-estimate").hidden')) === true, 'the editor says the starting values are estimates');
    check((await run('document.getElementById("edit-apply").disabled')) === false, 'a form with valid values can be applied (an unchanged one changes nothing)');
    const q0 = await run('document.getElementById("edit-quality").value');

    // 2. a raw level of 9,000 and +3 refine on HP: the stats move, the total is +3 refine
    await setVal('edit-level', '9000');
    check(await waitFor(async () => (await rowDiffs())[0].startsWith('+'), 3000), 'the new level raises the HP before any fight');
    check((await rowDiffs())[6] !== '0' && (await text('edit-battle')).length > 0, 'the total moves and the battle level line is shown');
    await run('(() => { const s = document.getElementById("edit-add-stat"); s.value = "0"; document.getElementById("edit-add-n").value = "3"; })()');
    await click('edit-add');
    check((await text('edit-refsum')).includes('+3'), 'the refine total shows +3 after adding 3 to HP');
    check((await run('document.getElementById("edit-refs").querySelector("input").value')) === '3', 'the three points are on HP');
    check((await run('document.getElementById("edit-ref-5").disabled && document.getElementById("edit-ref-5").value === "0"')) === true, 'the Speed refine is locked at 0, as the game does not refine Speed');
    check((await run('document.getElementById("edit-add-stat").options.length')) === 5, 'the refine can be added to five stats, not to Speed');
    check((await run('document.getElementById("edit-passive") === null')) === true, 'the editor has no passive field, because the passive follows the species');
    // the form: the card is a Mega Charizard Y, so the editor offers Charizard and both Megas, and changing it changes name and stats
    check((await run('(() => { const r = document.getElementById("edit-form-row"); return !r.hidden && [...document.getElementById("edit-form").options].map((o) => o.value).join(",") === "6,3006,9006" && document.getElementById("edit-form").value === "3006"; })()')) === true, 'the editor offers the base and the Megas of the species, on the current one');
    const diffsBefore = JSON.stringify(await rowDiffs());
    await setVal('edit-form', '6');
    check(await waitFor(async () => (await text('edit-name')) === 'Charizard' && (await rowDiffs())[3].startsWith('-'), 3000), 'picking the base form shows its name and lowers the SP.ATK of the Mega');
    await setVal('edit-form', '3006');
    check(await waitFor(async () => JSON.stringify(await rowDiffs()) === diffsBefore && (await text('edit-name')) === 'Mega Charizard Y', 3000), 'picking the first form again brings the name and every difference back to what they were');

    // 3. a value out of range or empty: the field is named and Apply is off
    await setVal('edit-quality', '2');
    check(await waitFor(async () => (await msg()) === PT['sim.edit.err.qualidade'], 3000) && (await run('document.getElementById("edit-apply").disabled')) === true, 'a quality of 2 is refused, Apply is off');
    await setVal('edit-quality', '');
    check(await waitFor(async () => (await msg()) === PT['sim.edit.err.qualidade'], 3000), 'an empty quality is refused too (not read as 0)');
    await setVal('edit-quality', '1.2');
    check(await waitFor(async () => (await msg()) === '', 3000) && (await run('!document.getElementById("edit-apply").disabled')), 'a valid quality clears the message and Apply is on');
    await setVal('edit-quality', q0);

    // 4. the fight: the team as it stands and with this change, the same seeds; the difference has its margin
    await click('edit-compare');
    check(await waitFor(() => run('!document.getElementById("edit-cmp-res").hidden'), 120000), 'the fight comparison finishes with the two win chances');
    const cmp = await run('JSON.stringify({ now: document.getElementById("edit-cmp-now").textContent, after: document.getElementById("edit-cmp-after").textContent, diff: document.getElementById("edit-cmp-diff").textContent, note: document.getElementById("edit-cmp-note").textContent })');
    const c = JSON.parse(cmp);
    check(/%$/.test(c.now) && /%$/.test(c.after) && c.diff.includes(PT['sim.edit.cmp.pts'].replace('{v}', '').trim()), `the two chances and the difference are shown (${c.now} / ${c.after} / ${c.diff})`);
    check(/^\d/.test(c.note) && c.note.includes('±'), 'the note gives the number of fights and the margin of the difference');
    check(!(await run('document.getElementById("edit-compare").disabled')), 'the comparison can run again');

    // 5. reset to the values that were read: the same team on both sides, so the difference is exactly zero
    await click('edit-reset');
    check(await waitFor(async () => (await rowDiffs()).every((d) => d === '0'), 3000), 'Reset to original gives back the values that were read');
    await click('edit-compare');
    check(await waitFor(() => run('!document.getElementById("edit-cmp-res").hidden'), 120000), 'the comparison runs without a change');
    check((await text('edit-cmp-diff')) === PT['sim.edit.cmp.pts'].replace('{v}', '0.0'), 'two identical teams give a difference of exactly 0.0');

    // 6. the real change: level 9,000 and +3 refine on HP, applied; the card and the team are Modified
    await setVal('edit-level', '9000');
    await run('(() => { document.getElementById("edit-add-stat").value = "0"; document.getElementById("edit-add-n").value = "3"; })()');
    await click('edit-add');
    await click('edit-apply');
    check(await waitFor(async () => !(await open('edit')), 3000), 'Apply closes the editor');
    check(await waitFor(async () => (await run('document.querySelector("#mine-team .pk:not(.slot) .tag.mod")')) !== null, 3000), 'the edited card carries the Modified tag, not the Custom one');
    check((await badge()) === PT['sim.ui.modified'], 'the team badge says Modified after the edit');
    check((await run('document.querySelector("#mine-team .pk:not(.slot) .pklvl").textContent')) === new Intl.NumberFormat('pt-BR').format(9000), 'the card shows the new level');
    check((await run('document.getElementById("team-revert").hidden')) === false, 'the revert-all button is shown while a Pokémon is edited');
    check((await run('document.getElementById("mine-msg").textContent')) === PT['sim.edit.applied'].replace('{n}', '1'), 'the team says which Pokémon was edited and that the result is cleared');
    // the focus goes back to the Edit button of the card, unless the page has just moved it on to the next step (Simulate, the opponent field or the range)
    check(await waitFor(async () => (await run('!!document.querySelector("#mine-team .pk:not(.slot) .edit-btn") && (document.activeElement?.classList.contains("edit-btn") || ["simulate", "opp-search", "r-from"].includes(document.activeElement?.id))')) === true, 2000), 'the focus goes back to the Edit button of that card, or on to the next step');

    // 7. the team code carries the edited values and not the original
    await run('(() => { navigator.clipboard.writeText = async (t) => { window.__copied = t; }; })()');
    await click('team-copy');
    check(await waitFor(() => run('typeof window.__copied === "string" && window.__copied.startsWith("PIM1.")'), 3000), 'the team code is copied');
    const code = await run('window.__copied');
    const opts = { species: SPECIES, passives: PASSIVE_IDS, statsOf: (e, level) => SU.statsOf(e, level), passiveOf: (sp) => SU.passiveOf(sp) };
    const back = TC.decodeTeam(code, opts);
    check(back.ok && back.entries[0].nivel === 9000 && back.entries[0].refino.reduce((s, v) => s + v, 0) === 3, 'the code keeps the edited level and refine of the first Pokémon');
    check(back.ok && !code.includes('orig') && back.entries.length === 3, 'the code has the three Pokémon and no copy of the original');

    // 8. a language change (a reload of the page) keeps the edit
    win.webContents.reload();
    check(await waitFor(loaded, 10000), 'the page reloads');
    check(await waitFor(async () => (await cards()) === 3, 6000), 'after the reload the team comes back');
    check(await waitFor(() => run('!!document.querySelector("#mine-team .pk:not(.slot) .tag.mod")'), 3000), 'the Modified mark of the edited Pokémon survives the reload');
    check((await run('document.querySelector("#mine-team .pk:not(.slot) .pklvl").textContent')) === new Intl.NumberFormat('pt-BR').format(9000), 'the edited level survives the reload');

    // 9. the revert of one Pokémon gives back its values and the badge; the team-wide revert does the same for all
    await run('[...document.querySelectorAll("#mine-team .pk:not(.slot) .pkacts button")].find((b) => b.textContent === ' + literal(PT['sim.edit.revert']) + ').click()');
    check(await waitFor(async () => (await run('document.querySelector("#mine-team .pk:not(.slot) .tag.mod")')) === null, 3000), 'the Revert of the card removes the Modified mark');
    check((await badge()) === PT['sim.ui.estimated'], 'the team badge is Estimated again');
    check((await run('document.getElementById("team-revert").hidden')) === true, 'the revert-all button is hidden when nothing is edited');

    // 10. the range mode: the comparison is not covered and says so
    await run('document.querySelector("#mode button[data-mode=range]").click()');
    await run('document.querySelector("#mine-team .pk:not(.slot) .edit-btn").click()');
    check(await waitFor(() => open('edit'), 3000), 'the editor opens in the range mode');
    check((await run('document.getElementById("edit-compare").disabled')) === true && (await text('edit-cmp-msg')) === PT['sim.edit.cmp.range'], 'in the range mode the fight comparison is off and the page says it is not covered');
    await click('edit-cancel');
    check(await waitFor(async () => !(await open('edit')), 3000), 'Cancel closes the editor without a change');
    check((await run('document.querySelector("#mine-team .pk:not(.slot) .tag.mod")')) === null, 'Cancel keeps the team as it was');

    // 11. team-wide revert after two edits: the edit of one card goes away with the other
    await run('document.querySelector("#mode button[data-mode=one]").click()');
    await run('document.querySelector("#mine-team .pk:not(.slot) .edit-btn").click()');
    await waitFor(() => open('edit'), 3000);
    await run('(() => { const s = document.getElementById("edit-shiny"); s.checked = !s.checked; s.dispatchEvent(new Event("input")); })()');
    await waitFor(async () => (await run('!document.getElementById("edit-apply").disabled')) === true, 3000); // Apply is clicked once the form has settled
    await click('edit-apply');
    check(await waitFor(async () => (await run('document.querySelector("#mine-team .pk:not(.slot) .tag.mod")')) !== null, 3000), 'a shiny change is applied and marked');
    await click('team-revert');
    check(await waitFor(async () => (await run('document.querySelector("#mine-team .pk:not(.slot) .tag.mod")')) === null, 3000), 'the revert of all takes the edit back');
    check(await waitFor(async () => (await run('document.getElementById("mine-msg").textContent')) === PT['sim.edit.revertedAll'], 3000), 'and says so');

    // every sim.edit key the page uses exists in the three languages
    const deckDir = path.join(WEB, 'deck');
    const src = fs.readFileSync(path.join(deckDir, 'app.js'), 'utf8') + fs.readFileSync(path.join(deckDir, 'edit.js'), 'utf8');
    const used = new Set([...src.matchAll(/['"`](sim\.edit\.[\w.]+)['"`]/g)].map((m) => m[1]));
    for (const m of fs.readFileSync(path.join(deckDir, 'index.html'), 'utf8').matchAll(/data-i18n(?:-title|-placeholder)?="(sim\.edit\.[\w.]+)"/g)) used.add(m[1]);
    const lost = [];
    for (const k of used) for (const lang of ['en', 'pt-BR', 'es']) if (typeof AREA[lang][k] !== 'string' || !AREA[lang][k]) lost.push(`${lang}:${k}`);
    check(lost.length === 0, `every sim.edit key of the page exists in en, pt-BR and es (${used.size} keys, ${lost.join(', ') || 'none missing'})`);
  } catch (err) {
    console.error(err);
    check(false, `unexpected error: ${err.message}`);
  }
  globalThis.fetch = realFetch;
  sim.close();
  fs.rmSync(dir, { recursive: true, force: true });
  finish();
});
