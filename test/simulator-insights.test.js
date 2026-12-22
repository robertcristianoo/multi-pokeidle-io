// PvP simulator window: the first-use tour, the weaknesses panel and the best-position search. The tracker is a fake fetch (one
// Pokémon for any nick) and the opponent list a stub with one Rival: no network and no game account.
const { app, check, finish, waitFor, sleep } = require('./helpers');
require('../src/i18n').setLang('pt-BR'); // the texts checked here are in Portuguese
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSimulator } = require('../src/simulator');
const { createProfileStore } = require('../src/simulator/profiles');
const AREA = require('../src/i18n/areas/simulator');
const PT = AREA['pt-BR'];

// strong enough that the squares decide the fight (checked in the engine: the back row loses, the automatic squares win)
const rival = (id, level, zmove) => ({ especie: id, nivel: level, shiny: true, potencia: 4, qualidade: 1.8, ivs: [28, 28, 28, 28, 28, 28], refino: [0, 0, 0, 0, 0, 0], nota: null, zmove, fisico: false, aoe: false, estimado: true });
// the team of the test is level 100, so the rivals are scaled to it: the Rival is a shiny P4 team that beats it in most positions but not all, and the others are weaker
const RIVAL = { posicao: 1, nick: 'Rival', pontos: 9000, time: [rival(3009, 60, 'WATER'), rival(3006, 60, 'FIRE'), rival(395, 60, 'WATER')] };

// 24 more teams, weaker than the Rival, so a range of 25 has blocks of ten positions
const PLAYERS = [RIVAL, ...Array.from({ length: 24 }, (_, i) => ({ posicao: i + 2, nick: `Other${i + 2}`, pontos: 8000 - i, time: [rival(3009, 14 + Math.floor(i / 3), 'WATER'), rival(395, 14, 'WATER')] }))];

async function fakeTracker(url) {
  const route = new URL(url).pathname.split('/').pop();
  const ok = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
  if (route === 'partidas') return ok({ partidas: [{ em: '2026-12-19T00:00:00Z' }] });
  // the match log shows a Z-Move for each slot, as a real match does; without it the team would have none, and its fights run much longer
  if (route === 'partida') {
    return ok({
      // a level 100 team: the fights of the test are short, and the search ends well inside its wait
      eu: { pks: [{ id: 3006, nivel: 100, shiny: 0, hp: 44000 }, { id: 3009, nivel: 100, shiny: 0, hp: 44000 }, { id: 395, nivel: 100, shiny: 0, hp: 44000 }] },
      tabelaGolpes: [{ nome: 'Z-Move FIRE', tipo: 'FIRE' }, { nome: 'Z-Move WATER', tipo: 'WATER' }],
      golpes: [[1000, 0, 0, 1, 0, 5000, 1, 100], [2000, 0, 1, 1, 1, 5000, 1, 100], [3000, 0, 2, 1, 1, 5000, 1, 100]],
    });
  }
  throw new Error(`the test has no answer for ${url}`);
}

app.whenReady().then(async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = fakeTracker;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pksimins-'));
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
    check(await waitFor(() => run('!!document.getElementById("best") && !!window.SimTutorial && !!window.PokeIdleMelhorPosicao && !!window.PokeIdleFraquezas'), 8000), 'the page has the tour, the search and the weaknesses modules');

    // 1. the first-use tour opens by itself, can be skipped with Esc and is not opened again by itself
    check(await waitFor(() => run('window.SimTutorial.isOpen()'), 4000), 'the tour opens by itself on the first visit');
    check((await run('document.querySelector(".tut-card h3").textContent')) === PT['sim.ui.tut.1.title'], 'the first step is in the app language');
    await run('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
    check(!(await run('window.SimTutorial.isOpen()')) && (await run('localStorage.getItem("sim.tutorialSeen")')) === '1', 'Esc closes the tour and remembers that it was seen');
    check(!(await run('window.SimTutorial.seen()')) === false, 'a later visit knows the tour was seen');

    // 2. the help button opens it again, with the seven steps, and the last one finishes it
    await run('document.getElementById("help").click()');
    check(await run('window.SimTutorial.isOpen()'), 'the help button opens the tour again');
    for (let i = 0; i < 6; i++) await run('document.querySelector(".tut-card .primary").click()');
    check((await run('document.querySelector(".tut-count").textContent')) === PT['sim.ui.tut.count'].replace('{n}', '7').replace('{total}', '7'), 'the tour has seven steps');
    check((await run('document.querySelector(".tut-card .primary").textContent')) === PT['sim.ui.tut.done'], 'the last step offers to finish');
    await run('document.querySelector(".tut-card .primary").click()');
    check(!(await run('window.SimTutorial.isOpen()')), 'finishing closes the tour');

    // 3. the weaknesses wait for both teams, then show their three blocks
    check(await run('!document.getElementById("weak-empty").hidden && document.getElementById("weak-body").hidden'), 'with no teams the weaknesses say what is missing');
    // the steps open in order: with nothing loaded the opponent and the result are locked
    check(await run("['step-opp', 'step-result'].every((id) => document.getElementById(id).classList.contains('locked') && document.getElementById(id).inert)"), 'at the start the opponent and the result steps are locked');
    check((await run("document.querySelector('#step-result .lockmsg').textContent")) === PT['sim.ui.lock.result'], 'the locked result step says what comes first');
    check(await run("document.getElementById('step-mine').classList.contains('next') && !document.getElementById('step-opp').classList.contains('next')"), 'at the start the first step is the one highlighted');
    await run(`(() => { document.getElementById('mine-nick').value = 'Amy'; document.getElementById('mine-form').requestSubmit(); })()`);
    check(await waitFor(() => run('document.querySelectorAll("#mine-team .pk:not(.slot)").length === 3'), 8000), 'your team loads');
    check(await run("!document.getElementById('step-opp').inert && document.getElementById('step-result').inert"), 'with your team loaded the opponent step opens and the result step stays locked');
    check(await run("document.getElementById('step-opp').classList.contains('next') && !document.getElementById('step-mine').classList.contains('next') && document.activeElement.id === 'opp-search'"), 'after your team the opponent step is highlighted and takes the cursor');
    // the opponent field lists every known trainer in ranking order on click, and narrows while typing
    await run("document.getElementById('opp-search').click()");
    const all = await run("[...document.querySelectorAll('#opp-list li .pos')].map((e) => e.textContent).join(',')");
    check(all.split(',').length === 25 && all.startsWith('#1,#2,#3,') && all.endsWith(',#25'), 'a click on the field lists all 25 known trainers in ranking order');
    await run(`(() => { const s = document.getElementById('opp-search'); s.value = 'other1'; s.dispatchEvent(new Event('input')); })()`);
    check((await run("document.querySelectorAll('#opp-list li').length")) === 10, 'typing narrows the list (Other1x: 10 trainers)');
    await run(`(() => { const s = document.getElementById('opp-search'); s.value = ''; s.dispatchEvent(new Event('input')); s.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); s.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); })()`);
    check((await run("document.querySelectorAll('#opp-list li.active').length")) === 1, 'the arrow keys move through the list');
    await run(`(() => { const s = document.getElementById('opp-search'); s.focus(); s.value = 'riv'; s.dispatchEvent(new Event('input')); })()`);
    await run(`document.querySelector('#opp-list li').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
    check(await waitFor(() => run('!document.getElementById("weak-body").hidden'), 4000), 'with both teams the weaknesses appear');
    check(await run("!document.getElementById('step-result').inert && !document.getElementById('step-result').classList.contains('locked')"), 'once an opponent is chosen the result step opens');
    check(await run("document.getElementById('step-result').classList.contains('next') && !document.getElementById('step-opp').classList.contains('next') && document.activeElement.id === 'simulate'"), 'after the opponent the result step is highlighted and the cursor goes to Simulate');
    check((await run("document.getElementById('step-result').dataset.next")) === PT['sim.ui.next'], 'the highlighted step carries its badge text');
    // the stepper on top, the opponent strip and the precision cards of the new layout
    check((await run("['st-1', 'st-2', 'st-3'].map((id) => document.getElementById(id).className).join()")) === 'st done,st done,st now', 'the stepper marks your team and the opponent as done and the result as next');
    check((await run("document.querySelector('#st-1 em').textContent")).startsWith('Amy'), 'the first step shows the loaded team');
    check(await run("document.querySelectorAll('#opp-team .pk').length > 0"), 'the chosen opponent has its team listed in its column');
    check(await run("document.querySelectorAll('#opp-team .pk .pktypes .tchip').length > 0 && !!document.querySelector('#opp-team .pk .pklvl')"), 'the team cards show the types and the level');
    check(await run("document.getElementById('cnt-me').textContent === String(document.querySelectorAll('#mine-team .pk:not(.slot)').length) && document.getElementById('cnt-opp').textContent === String(document.querySelectorAll('#opp-team .pk').length)"), 'the board panel counts the Pokémon of each side');
    check(await run("!document.getElementById('opp-change').hidden && !document.getElementById('step-opp').classList.contains('picking')"), 'with an opponent chosen the picker closes and Change trainer is offered');
    await run("document.getElementById('opp-change').click()");
    check(await run("document.getElementById('step-opp').classList.contains('picking') && !document.getElementById('opp-list').hidden && document.querySelectorAll('#opp-list li').length > 0"), 'Change trainer brings back the ranking list as the picker');
    await run("document.getElementById('opp-search').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    check(await run("!document.getElementById('step-opp').classList.contains('picking')"), 'Esc leaves the picker and keeps the chosen opponent');
    const prec = await run("[...document.querySelectorAll('#precision button')].map((b) => b.querySelector('.pn').textContent + '|' + b.querySelector('.pm').textContent).join(';')");
    check(/500/.test(prec) && /5\.?000/.test(prec) && /4\.4/.test(prec) && /3\.1/.test(prec) && /1\.4/.test(prec), `the precision cards state the fights and the margin of error (${prec})`);
    check((await run("document.querySelector('#precision button.on').dataset.n")) === '500', 'Quick is the default precision');
    check(await run("document.getElementById('precision').parentElement.contains(document.getElementById('simulate')) && document.getElementById('precision').parentElement.contains(document.getElementById('best'))"), 'Simulate and Best position sit under the precision cards');
    check((await run("[...document.querySelectorAll('#tabbar button')].map((b) => b.dataset.tab).join()")) === 'weak,res,pos' && (await run("document.querySelector('#tabbar button.on').dataset.tab")) === 'weak', 'the tabs are Weaknesses, Result details, Best position, and Weaknesses opens first');
    check(await run("!document.querySelector('.boardhint') && !document.getElementById('auto-mine') && !document.getElementById('auto-opp')"), 'the board has no explanatory text and no auto-position buttons');
    check(await run("document.getElementById('est-note').hidden && !!document.getElementById('est-note').dataset.tip"), 'the estimated-opponent note is a hint that waits for a result');
    // the tabs under the board switch the panes
    await run("document.querySelector('#tabbar button[data-tab=weak]').click()");
    check(await run("!document.getElementById('weak').hidden && document.getElementById('pane-res').hidden && document.getElementById('pane-pos').hidden && document.querySelector('#tabbar button.on').dataset.tab === 'weak'"), 'the Weaknesses tab shows only its pane');
    await run("document.querySelector('#tabbar button[data-tab=res]').click()");
    check(await run("document.getElementById('weak').hidden && !document.getElementById('pane-res').hidden"), 'the Result details tab brings its pane back');
    await run("document.getElementById('opp-search').click()");
    check(await run("!document.getElementById('opp-list').hidden && document.querySelectorAll('#opp-list li').length === 25"), 'after picking one, a click on the field opens the full list again');
    await run("document.getElementById('opp-search').dispatchEvent(new Event('blur'))");
    const w = await run(`({ threats: document.querySelectorAll('#w-threats .wrow').length, holds: document.querySelectorAll('#w-holds .wrow').length, cover: document.querySelectorAll('#w-cover .wrow').length, chip: document.querySelector('#w-threats .tchip')?.textContent })`);
    check(w.threats >= 1 && w.holds === 3 && w.cover === 3, `the three blocks are filled (${JSON.stringify(w)})`);
    check(Object.values(AREA['pt-BR']).includes(w.chip), 'the type names are translated');

    // 3b. press, drag and drop moves a Pokémon to an empty square and swaps two of them; a drop on the other side does nothing
    const dnd = await run(`(async () => {
      const cells = () => [...document.querySelectorAll('#board .cell.mine')];
      const occ = () => cells().map((b, i) => (b.querySelector('img') ? i : -1)).filter((i) => i >= 0).join(',');
      const drag = (from, to) => { const dt = new DataTransfer(); const f = cells()[from]; f.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt })); const t = typeof to === 'number' ? cells()[to] : to; t.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })); t.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); f.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt })); };
      const start = occ(); const list = occ().split(',').map(Number); const empty = cells().findIndex((b) => !b.querySelector('img'));
      const draggable = cells()[list[0]].draggable;
      drag(list[0], empty); const moved = occ();
      const after = occ().split(',').map(Number); const a = after[0], b = after[1];
      const imgA = cells()[a].querySelector('img').src, imgB = cells()[b].querySelector('img').src;
      drag(a, b); const swapped = cells()[a].querySelector('img').src === imgB && cells()[b].querySelector('img').src === imgA;
      const before = occ(); drag(after[2], [...document.querySelectorAll('#board .cell.opp')][0]); const sameSide = occ() === before;
      return JSON.stringify({ start, draggable, moved, movedOk: moved !== start && moved.split(',').includes(String(empty)), swapped, sameSide });
    })()`);
    const dd = JSON.parse(dnd);
    check(dd.draggable === true, 'the Pokémon on the board can be dragged');
    check(dd.movedOk, `dragging to an empty square moves the Pokémon (${dd.start} -> ${dd.moved})`);
    check(dd.swapped, 'dropping on another Pokémon swaps the two');
    check(dd.sameSide, 'a drop on the opponent side does nothing');

    // 4. with the three of yours scattered over the worst squares, the search finds a better position, applies it and can undo it
    const squares = () => run(`[...document.querySelectorAll('#board .cell.mine')].map((c, i) => c.querySelector('img, .nosprite') ? 'p' + i : 'e' + i).join(',')`);
    const before = await squares();
    for (let k = 0; k < 3; k++) {
      await run(`document.querySelectorAll('#board .cell.mine')[[...document.querySelectorAll('#board .cell.mine')].findIndex((c) => c.querySelector('img, .nosprite'))].click()`);
      await run(`(() => { const cells = [...document.querySelectorAll('#board .cell.mine')]; const spot = cells.map((c, i) => [c, i]).reverse().find(([c, i]) => !c.querySelector('img, .nosprite') && i >= cells.length - 6); spot[0].click(); })()`);
    }
    check((await squares()) !== before, 'your Pokémon were moved to other squares by clicking');
    const scattered = await squares();

    // 5. the best-position search runs, ends with a message and gives the buttons back
    await run('document.getElementById("best").click()');
    check((await run('document.getElementById("best").textContent')) === PT['sim.ui.stop'] && (await run('document.getElementById("simulate").disabled')), 'while it searches, the button becomes Stop and Simulate is locked');
    check(await waitFor(async () => (await run('document.getElementById("best").textContent')) === PT['sim.ui.best'], 120000), 'the search finishes');
    const msg = await run('document.getElementById("best-msg").textContent');
    const head = (k) => PT[k].split('{')[0];
    check(msg === '' || [head('sim.ui.pos.found'), PT['sim.ui.best.same'], PT['sim.ui.best.weak']].some((m) => msg.startsWith(m)), `the search ends with its result message (${msg})`);
    check(msg.startsWith(head('sim.ui.pos.found')), `from the scattered squares the search finds alternatives (${msg})`);
    check(await run("!document.getElementById('pane-pos').hidden && document.querySelector('#tabbar button.on').dataset.tab === 'pos'"), 'when the search ends the Best position tab opens by itself');
    check((await squares()) === scattered, 'nothing changed on the board by itself');
    // the alternatives: your current position first, each card with its statistics, the board changes only on "Use this"
    const cards = await run(`({ shown: !document.getElementById('positions').hidden, n: document.querySelectorAll('#pos-cards .poscard').length, first: document.querySelector('#pos-cards .poscard h4').textContent, nums: document.querySelector('#pos-cards .poscard .posnum').textContent, mini: document.querySelectorAll('#pos-cards .poscard .minitab').length, onBoard: document.querySelector('#pos-cards .poscard button').disabled, label: document.querySelector('#pos-cards .poscard .minitab').getAttribute('aria-label') })`);
    check(cards.shown && cards.n >= 2 && cards.n <= 5 && cards.first === PT['sim.ui.pos.current'] && cards.mini === cards.n, `the current position and up to four alternatives are shown (${cards.n})`);
    check(/%/.test(cards.nums) && cards.onBoard === true && cards.label.startsWith('Posição:'), 'each card has its win statistics, and the current one is marked as on the board');
    await run("document.querySelectorAll('#pos-cards .poscard')[1].querySelector('button').click()");
    check((await squares()) !== scattered && !(await run('document.getElementById("best-undo").hidden')), 'Use this puts the chosen position on the board and offers to undo it');
    await waitFor(async () => (await run('document.getElementById("simulate").textContent')) === PT['sim.ui.simulate'], 60000);
    await run('document.getElementById("best-undo").click()');
    check(await run('document.getElementById("best-undo").hidden') && (await squares()) === scattered, 'undo puts the old position back');

    // 6. a Stop during the search ends it at once
    await run('document.getElementById("best").click()');
    await run('document.getElementById("best").click()');
    check((await run('document.getElementById("best").textContent')) === PT['sim.ui.best'] && (await run('document.getElementById("best-msg").textContent')) === PT['sim.ui.best.stopped'], 'Stop ends the search with its message');

    // 7. ranking range: your team against every team between two positions, with its blocks, its hardest matchups and "open this fight"
    await run('document.querySelector("#mode button[data-mode=range]").click()');
    check(await run('!document.getElementById("range-box").hidden && document.getElementById("one-box").hidden'), 'the range mode shows its controls and hides the single opponent');
    await run(`(() => { document.getElementById('r-from').value = '1'; document.getElementById('r-to').value = '25'; document.getElementById('r-to').dispatchEvent(new Event('change')); })()`);
    check((await run('document.getElementById("r-count").textContent')).startsWith(PT['sim.ui.range.count'].split('{')[0]) && /25/.test(await run('document.getElementById("r-count").textContent')), 'the range says how many teams it has');
    check(await run('document.querySelectorAll("#board .cell.opp img").length') === 0, 'the opponent side of the board is empty in range mode');
    await run('document.getElementById("range-box") && (document.getElementById("r-to").value = "300", document.getElementById("r-to").dispatchEvent(new Event("change")))');
    check((await run('document.getElementById("r-to").value')) === String(PLAYERS.length) && (await run('document.getElementById("r-to").max')) === String(PLAYERS.length), 'a range stops at the end of the list (25 players here)');
    await run(`(() => { document.getElementById('r-from').value = '1'; document.getElementById('r-to').value = '25'; document.getElementById('r-to').dispatchEvent(new Event('change')); })()`);
    await run('document.querySelector("#precision button[data-n=\'500\']").click()');
    await run('document.getElementById("simulate").click()');
    check(await waitFor(() => run('!document.getElementById("range-out").hidden'), 120000), 'the range simulation ends with its result');
    const r = await run(`({ wins: document.getElementById('r-wins').textContent, worst: document.getElementById('r-worst').textContent, blocks: document.querySelectorAll('#r-blocks .block').length, hard: document.querySelectorAll('#r-hard .wrow').length, running: document.getElementById('simulate').textContent, pk: document.querySelectorAll('#per-pk .stat').length })`);
    check(r.wins.startsWith(PT['sim.ui.range.wins'].split('{')[0]) && /de 25 times/.test(r.wins), `the result counts the wins over the 25 teams (${r.wins})`);
    check(r.blocks === 3 && r.hard === 8 && r.pk === 3 && r.running === PT['sim.ui.simulate'], `blocks of ten, the eight hardest and your three Pokémon are shown (${JSON.stringify(r)})`);
    check(await run('document.getElementById("w-cover").parentElement.hidden && document.querySelectorAll("#w-threats .wrow").length >= 1'), 'the weaknesses use the average of the range and hide the per-Pokémon coverage');
    await run('document.querySelector("#r-hard .wrow button").click()');
    check(await run('document.getElementById("one-box").hidden === false && document.getElementById("opp-name").textContent.length > 0 && document.getElementById("range-out").hidden'), 'Open this fight goes back to one opponent with that team');

    // 8. every text key the tour, the search and the weaknesses use exists in the three languages
    const deck = path.join(__dirname, '..', 'src', 'simulator', 'web', 'deck');
    const code = ['app.js', 'tutorial.js', 'index.html'].map((f) => fs.readFileSync(path.join(deck, f), 'utf8')).join('\n');
    const keys = new Set([...code.matchAll(/['"`](sim\.ui\.(?:best|weak|tut|help)[\w.]*)['"`]/g)].map((m) => m[1]), ...[...code.matchAll(/data-i18n(?:-title)?="(sim\.ui\.[^"]+)"/g)].map((m) => m[1]));
    for (const id of ['NORMAL', 'FIRE', 'WATER', 'GRASS', 'ELECTRIC', 'ICE', 'FIGHTING', 'POISON', 'GROUND', 'FLYING', 'PSYCHIC', 'BUG', 'ROCK', 'GHOST', 'DRAGON', 'DARK', 'STEEL', 'FAIRY']) keys.add('sim.type.' + id);
    for (const k of ['sim.ui.tut.count', 'sim.ui.tut.next', 'sim.ui.tut.back', 'sim.ui.tut.skip', 'sim.ui.tut.done', 'sim.ui.best.stopped']) keys.add(k);
    const missing = [];
    for (const k of keys) for (const lang of ['en', 'pt-BR', 'es']) if (typeof AREA[lang][k] !== 'string' || !AREA[lang][k]) missing.push(`${lang}:${k}`);
    check(missing.length === 0, `every text key exists in en, pt-BR and es (${missing.join(', ') || keys.size + ' keys'})`);
  } catch (err) {
    console.error(err);
    check(false, `unexpected error: ${err.message}`);
  }
  globalThis.fetch = realFetch;
  sim.close();
  finish();
});
