// The deck's PvP simulator page: loads a team for each side, shows the board, runs the battle engine in a Web Worker and
// shows the result. Texts come from the deck's translation files (t()), the data from the main process (window.sim) and from
// /simulador/adversarios.json (the tracker reading with the exact teams laid over it).
(() => {
  'use strict';
  const T = window.PokeIdleTabuleiro;
  const U = window.SimUnits;
  const E = window.SimEdit;
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const nf = new Intl.NumberFormat(window.lang || 'en');
  const compact = new Intl.NumberFormat(window.lang || 'en', { notation: 'compact', maximumFractionDigits: 1 });

  // team: { nick, source: 'exact' | 'estimated', entries: [...], casas: [...], posicao?, pontos?, stale? }
  const S = { mine: null, opp: null, players: [], sel: null, n: 500, worker: null, runId: 0, running: false, mineSeq: 0, search: null, undo: null, positions: null, mode: 'one', range: { de: 1, ate: 100 }, rangeCache: null, pool: null, lastRun: null, step: 0, restoring: false, meKey: null, customUndo: null };

  const spriteOf = (id, shiny) => {
    const pair = window.PI_SPRITES && window.PI_SPRITES[id];
    const look = pair && pair[shiny ? 1 : 0];
    return look ? `../sprites/${look}.webp` : null;
  };
  function sprite(entry, cls) {
    const src = spriteOf(entry.especie, entry.shiny);
    if (!src) return el('span', cls + ' nosprite', (U.SPECIES.get(entry.especie)?.n || '?').slice(0, 2));
    const img = el('img', cls);
    img.src = src;
    img.alt = '';
    img.draggable = false;
    return img;
  }
  const nameOf = (entry) => U.SPECIES.get(entry.especie)?.n || String(entry.especie);
  // the name as the game writes it on its cards: a sparkle and "Shiny" for a shiny, and the total refine as "+N"
  function fullName(entry) {
    const refine = (entry.refino || []).reduce((sum, n) => sum + (n > 0 ? n : 0), 0);
    return (entry.shiny ? '✨ ' + t('sim.ui.shiny') + ' ' : '') + nameOf(entry) + (refine > 0 ? ' +' + refine : '');
  }
  // attack range in squares, from the base stats: 1 is melee, 2 to 4 is ranged
  function rangeOf(entry) {
    const sp = U.SPECIES.get(entry.especie);
    return sp && window.PokeIdleTabuleiro ? window.PokeIdleTabuleiro.alcance(sp.b) : 0;
  }

  // ---------- teams ----------
  function autoPlace(team) {
    team.casas = T.posicionar(team.entries.map(() => null), team.entries.map((e) => U.baseStats(e)));
  }
  function makeTeam(nick, source, entries, extra = {}) {
    const team = { nick, source, entries, casas: [], ...extra };
    autoPlace(team);
    return team;
  }
  const sideTeam = (side) => (side === 0 ? S.mine : S.mode === 'one' ? S.opp : null);

  function tag(source) {
    const kind = { exact: ['ok', 'sim.ui.exact', 'sim.ui.exactTip'], modified: ['mod', 'sim.ui.modified', 'sim.ui.modifiedTip'] }[source]
      || ['warn', 'sim.ui.estimated', 'sim.ui.estimatedTip'];
    const n = el('span', 'tag ' + kind[0], t(kind[1]));
    n.title = t(kind[2]);
    return n;
  }

  function renderMine() {
    const box = $('#mine-team');
    box.replaceChildren();
    $('#custom-note').hidden = !hasCustom(S.mine);
    $('#team-undo').hidden = !(S.customUndo && S.mine && S.customUndo.from === S.mine);
    $('#team-revert').hidden = !S.mine || E.editedCount(S.mine.entries) === 0;
    if (!S.mine) {
      box.append(el('p', 'empty', t('sim.ui.empty')));
      for (let i = 0; i < 5; i++) box.append(emptySlot());
      markMe();
      return;
    }
    $('#mine-read').hidden = S.mine.source === 'exact' || hasCustom(S.mine);
    const head = el('div', 'teamhead');
    head.append(el('b', '', S.mine.nick), tag(badgeOf(S.mine)));
    box.append(head);
    S.mine.entries.forEach((e, i) => box.append(mineCard(e, i)));
    for (let i = S.mine.entries.length; i < TEAM_MAX; i++) box.append(emptySlot());
    markMe();
  }
  // a free place of your team: a click adds a Pokémon from a sheet
  function emptySlot() {
    const s = el('div', 'pk slot');
    s.setAttribute('aria-hidden', 'true');
    s.addEventListener('click', () => openCustom(null));
    return s;
  }
  // a Pokémon of your team with its actions: replace it, remove it and, for a custom one, pick its passive
  function mineCard(e, idx) {
    const card = pkCard(e);
    card.dataset.idx = String(idx);
    const acts = el('div', 'pkacts');
    if (e.source === 'custom') {
      const sel = el('select');
      sel.setAttribute('aria-label', t('sim.custom.passive'));
      sel.append(new Option(t('sim.custom.passive.none'), ''));
      for (const p of window.SimPassives.list) sel.append(new Option(p.name, p.id));
      sel.value = e.passiva || '';
      sel.addEventListener('change', () => setPassive(idx, sel.value));
      acts.append(sel);
    }
    const rep = el('button', '', t('sim.custom.replaceBtn'));
    rep.type = 'button';
    rep.addEventListener('click', () => openCustom(idx));
    const rem = el('button', '', t('sim.custom.remove'));
    rem.type = 'button';
    rem.addEventListener('click', () => removeAt(idx));
    acts.append(rep, rem);
    const edit = el('button', 'edit-btn', t('sim.edit.btn'));
    edit.type = 'button';
    edit.addEventListener('click', () => openEdit(idx));
    acts.append(edit);
    if (E.isEdited(e)) {
      const back = el('button', '', t('sim.edit.revert'));
      back.type = 'button';
      back.addEventListener('click', () => revertAt(idx));
      acts.append(back);
    }
    card.querySelector('.pkinfo').append(acts);
    return card;
  }
  function pkCard(e) {
    const card = el('div', 'pk');
    if (e.source === 'custom') card.classList.add('custom');
    card.append(sprite(e, 'pkimg'));
    const info = el('div', 'pkinfo');
    info.append(el('div', 'pkname', fullName(e)));
    const types = el('div', 'pktypes');
    for (const id of U.SPECIES.get(e.especie)?.t || []) types.append(typeChip(id));
    if (types.children.length) info.append(types);
    const meta = el('div', 'pkmeta');
    meta.append(el('span', '', `P${e.potencia}`), el('span', '', `Q ${e.qualidade.toFixed(3)}`));
    const range = rangeOf(e);
    if (range) {
      const chip = el('span', 'rng', range === 1 ? t('sim.ui.melee') : t('sim.ui.ranged', { n: range }));
      chip.title = range === 1 ? t('sim.ui.melee.tip') : t('sim.ui.ranged.tip', { n: range });
      meta.append(chip);
    }
    if (e.source === 'custom') {
      // an edited Pokémon says it was changed in this page; one entered from a pasted sheet says so
      const edited = E.isEdited(e);
      const ct = edited ? el('span', 'tag mod', t('sim.ui.modified')) : el('span', 'tag custom' + (e.check === 'mismatch' ? ' mismatch' : ''), t('sim.custom.tag'));
      ct.title = t(edited ? 'sim.edit.tag.tip' : 'sim.custom.tag.tip');
      meta.append(ct);
    }
    info.append(meta);
    const passive = passiveChip(e);
    if (passive) info.append(passive);
    card.append(info);
    const lvl = el('div', 'pklvl', nf.format(e.nivel));
    lvl.title = t('sim.ui.level', { n: nf.format(e.nivel) });
    card.append(lvl);
    return card;
  }

  // the passive of a species as a small chip in the color of its type; the tooltip says what it does
  function passiveOfEntry(e) {
    const id = U.passiveIdOf(e);
    return id ? window.SimPassives.get(id) : null;
  }
  function passiveText(p) {
    return t('sim.passive.tip', { name: p.name, effect: t('sim.passive.' + p.id) });
  }
  function passiveChip(e) {
    const p = passiveOfEntry(e);
    if (!p) return null;
    const c = el('span', 'pchip', p.name);
    c.style.background = TYPE_COLOR[p.type] || '#666';
    c.title = passiveText(p);
    return c;
  }

  // ---------- custom Pokémon: a sheet copied from the game, put into your team (custom.js reads and checks it) ----------
  const TEAM_MAX = 5;
  const STAT_NAMES = ['HP', 'ATK', 'DEF', 'SP.ATK', 'SP.DEF', 'SPD'];
  const speciesList = () => [...U.SPECIES.values()];
  const passiveIds = () => window.SimPassives.list.map((p) => p.id);
  let customFor = null; // the slot a read sheet replaces, or null for a new Pokémon in the first free place
  let customParsed = null; // the last sheet that was read without errors

  const hasCustom = (team) => !!team && team.entries.some((e) => e.source === 'custom');
  const badgeOf = (team) => (hasCustom(team) ? 'modified' : team.source);
  // a stored team keeps only the custom entries that still pass the checks (the session storage can be edited by hand)
  function cleanTeam(team) {
    const ok = (i) => team.entries[i].source !== 'custom' || window.SimCustom.validEntry(team.entries[i], speciesList(), passiveIds());
    const keep = team.entries.map((_, i) => i).filter(ok);
    // an edit keeps its original only while the original is in range; a bad one is dropped and the edited values stay
    const entries = keep.map((i) => {
      const e = team.entries[i];
      if (e.orig === undefined || E.validOrig(e.orig, speciesList(), passiveIds())) return e;
      const c = { ...e };
      delete c.orig;
      return c;
    });
    return { ...team, entries, casas: keep.map((i) => team.casas[i]) };
  }
  // every change makes a new team object: the best-position cache and the undo are keyed by that object
  function setMine(next) {
    S.customUndo = { from: next, team: S.mine };
    S.mine = next;
    S.sel = null;
    resetResult();
    renderMine();
    renderBoard();
  }
  function firstFreeCasa(casas) {
    for (let c = 0; c < 30; c++) if (!casas.includes(c)) return c;
    return 0;
  }
  function putCustom(entry, idx) {
    const team = S.mine;
    if (!team) return false;
    const replace = idx !== null && idx < team.entries.length;
    if (!replace && team.entries.length >= TEAM_MAX) { $('#mine-msg').textContent = t('sim.custom.err.full'); return false; }
    const entries = team.entries.slice();
    const casas = team.casas.slice();
    if (replace) entries[idx] = entry;
    else { entries.push(entry); casas.push(firstFreeCasa(casas)); }
    setMine({ ...team, entries, casas });
    $('#mine-msg').textContent = t(replace ? 'sim.custom.replaced' : 'sim.custom.added', { n: (replace ? idx : entries.length - 1) + 1 });
    return true;
  }
  function removeAt(idx) {
    const team = S.mine;
    if (!team || idx >= team.entries.length) return;
    setMine({ ...team, entries: team.entries.filter((_, i) => i !== idx), casas: team.casas.filter((_, i) => i !== idx) });
    $('#mine-msg').textContent = t('sim.custom.removed');
  }
  function setPassive(idx, id) {
    const team = S.mine;
    if (!team || !team.entries[idx] || team.entries[idx].source !== 'custom') return;
    const entries = team.entries.slice();
    entries[idx] = { ...entries[idx], passiva: id || null };
    setMine({ ...team, entries });
  }
  function undoCustom() {
    const u = S.customUndo;
    if (!u || S.mine !== u.from) return;
    S.mine = u.team;
    S.customUndo = null;
    S.sel = null;
    resetResult();
    renderMine();
    renderBoard();
    $('#mine-msg').textContent = t('sim.custom.undone');
  }

  // the dialog "Add from sheet"
  function errorText(err) {
    const params = { ...(err.params || {}) };
    if (params.field) params.field = t('sim.custom.field.' + params.field);
    return t(err.key, params);
  }
  function setConfirm(on) {
    $('#custom-fill').hidden = !(on && customFor === null);
    $('#custom-replace').hidden = !(on && customFor !== null);
  }
  function customReset() {
    customParsed = null;
    $('#custom-preview').hidden = true;
    $('#custom-species-row').hidden = true;
    $('#custom-species').value = '';
    $('#custom-msg').textContent = '';
    $('#custom-warn').textContent = '';
    setConfirm(false);
  }
  function openCustom(idx) {
    if (!S.mine) { $('#mine-msg').textContent = t('sim.custom.needTeam'); return; }
    if (idx === null && S.mine.entries.length >= TEAM_MAX) { $('#mine-msg').textContent = t('sim.custom.err.full'); return; }
    customFor = idx;
    $('#custom-text').value = '';
    customReset();
    if (idx !== null) $('#custom-replace').textContent = t('sim.custom.replace', { n: idx + 1 });
    openDialog('#custom');
    $('#custom-text').focus();
  }
  function closeCustom() { $('#custom').close(); }
  function fillSpeciesPick(species) {
    const sel = $('#custom-species');
    if (sel.options.length > 1) return;
    sel.replaceChildren(new Option('—', ''));
    for (const e of species.slice().sort((a, b) => a.n.localeCompare(b.n))) sel.append(new Option(e.n, String(e.id)));
  }
  function readCustom() {
    const species = speciesList();
    const pick = $('#custom-species-row').hidden ? '' : $('#custom-species').value;
    const r = window.SimCustom.parseFicha($('#custom-text').value, { species, speciesId: pick || undefined, statsOf: (e, level) => U.statsOf(e, level), passiveOf: (sp) => U.passiveOf(sp) });
    customParsed = null;
    setConfirm(false);
    $('#custom-preview').hidden = true;
    $('#custom-warn').textContent = '';
    if (!r.ok) {
      $('#custom-species-row').hidden = r.code !== 'species';
      if (r.code === 'species') fillSpeciesPick(species);
      $('#custom-msg').textContent = errorText(r.error);
      return;
    }
    customParsed = r;
    $('#custom-species-row').hidden = true;
    $('#custom-msg').textContent = '';
    showPreview(r);
    setConfirm(true);
  }
  function showPreview(r) {
    const e = r.entry;
    $('#custom-sprite').replaceChildren(sprite(e, 'pkimg'));
    const dl = $('#custom-fields');
    dl.replaceChildren();
    const row = (label, value) => dl.append(el('dt', '', label), el('dd', '', value));
    row(t('sim.custom.field.species'), nameOf(e));
    row(t('sim.custom.field.level'), nf.format(e.nivel));
    row(t('sim.custom.field.power'), `P${e.potencia}`);
    row(t('sim.custom.field.quality'), e.qualidade.toFixed(3));
    row(t('sim.custom.field.shiny'), t(e.shiny ? 'sim.custom.yes' : 'sim.custom.no'));
    row(t('sim.custom.field.ivs'), e.ivs.map((v, i) => `${STAT_NAMES[i]} ${v}`).join(' · '));
    row(t('sim.custom.field.refine'), e.refino.map((v, i) => `${STAT_NAMES[i]} ${v}`).join(' · '));
    row(t('sim.custom.field.zmove'), e.zmove ? `${typeName(e.zmove)} · ${t(e.fisico ? 'sim.custom.physical' : 'sim.custom.special')}` : t('sim.custom.noZ'));
    const notes = [];
    if (e.check === 'mismatch') {
      const stats = r.diffs.map((d) => `${STAT_NAMES[U.KEYS.indexOf(d.stat)]} ${nf.format(d.printed)} / ${nf.format(d.computed)}`).join(', ');
      notes.push(t('sim.custom.check.bad', { stats }));
    } else notes.push(t('sim.custom.check.ok'));
    for (const w of r.warnings) notes.push(t(w === 'zmove-type' ? 'sim.custom.warn.zmove' : 'sim.custom.warn.base'));
    const warn = $('#custom-warn');
    warn.textContent = notes.join(' ');
    warn.className = e.check === 'mismatch' || r.warnings.length ? 'msg' : 'msg dim';
    const sel = $('#custom-passive');
    sel.replaceChildren(new Option(t('sim.custom.passive.none'), ''));
    for (const p of window.SimPassives.list) sel.append(new Option(p.name, p.id));
    sel.value = e.passiva || '';
    $('#custom-zinicial').checked = e.zInicial === true;
    $('#custom-z-row').hidden = !e.zmove;
    $('#custom-preview').hidden = false;
  }
  function confirmCustom() {
    if (!customParsed) return;
    const passiva = $('#custom-passive').value || null;
    const zInicial = customParsed.entry.zmove !== null && $('#custom-zinicial').checked;
    if (putCustom({ ...customParsed.entry, passiva, zInicial }, customFor)) closeCustom();
  }

  // ---------- team code ----------
  let codeParsed = null; // the last team code that was read without errors
  const codeOpts = () => ({ species: speciesList(), passives: passiveIds(), statsOf: (e, level) => U.statsOf(e, level), passiveOf: (sp) => U.passiveOf(sp) });
  // what a team code keeps of an entry: its numbers and its passive, never the nickname
  function exportEntry(e) {
    return { especie: U.currentId(e.especie), nivel: e.nivel, potencia: e.potencia, qualidade: e.qualidade, ivs: e.ivs, refino: e.refino,
      zmove: e.zmove, fisico: e.fisico, shiny: e.shiny, zInicial: e.zInicial === true, passiva: U.passiveIdOf(e) };
  }
  function copyTeamCode() {
    if (!S.mine || !S.mine.entries.length) { $('#mine-msg').textContent = t('sim.code.none'); return; }
    const code = window.SimTeamCode.encodeTeam(S.mine.entries.map(exportEntry), S.mine.casas);
    const failed = () => { $('#code-text').value = code; codeReset(); $('#code-msg').textContent = t('sim.code.copyFailed'); openDialog('#code'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(() => { $('#mine-msg').textContent = t('sim.code.copied'); }, failed);
    else failed();
  }
  function openCode() {
    if (!S.mine) { $('#mine-msg').textContent = t('sim.custom.needTeam'); return; }
    $('#code-text').value = '';
    codeReset();
    openDialog('#code');
    $('#code-text').focus();
  }
  function closeCode() { $('#code').close(); }
  function codeReset() {
    codeParsed = null;
    $('#code-preview').hidden = true;
    $('#code-list').replaceChildren();
    $('#code-msg').textContent = '';
    $('#code-note').textContent = '';
    $('#code-import').hidden = true;
  }
  function readTeamCode() {
    const text = $('#code-text').value.trim();
    const ours = text.startsWith(window.SimTeamCode.PREFIX + '.');
    const r = ours ? window.SimTeamCode.decodeTeam(text, codeOpts()) : window.SimTeamCode.readBriao(text, codeOpts());
    codeReset();
    if (!r.ok) { $('#code-msg').textContent = errorText(r.error); return; }
    codeParsed = { ...r };
    const list = $('#code-list');
    for (const e of r.entries) {
      const zText = e.zmove ? typeName(e.zmove) + (e.zInicial ? ' · ' + t('sim.custom.field.starter') : '') : t('sim.custom.noZ');
      const passText = e.passiva ? (window.SimPassives.list.find((p) => p.id === e.passiva) || { name: e.passiva }).name : t('sim.custom.passive.none');
      list.append(el('li', '', `${nameOf(e)} · ${nf.format(e.nivel)} · P${e.potencia} · ${e.qualidade.toFixed(3)} · ${zText} · ${passText}`));
    }
    $('#code-note').textContent = t(ours ? 'sim.code.noteOwn' : 'sim.code.noteBriao') + (r.skipped ? ' ' + t('sim.code.skipped', { n: r.skipped }) : '');
    $('#code-preview').hidden = false;
    $('#code-import').hidden = false;
  }
  // The code replaces the whole team: undo brings the previous team back. Places that the code leaves out are filled in order.
  function importTeamCode() {
    if (!codeParsed || !S.mine) return;
    const used = new Set(codeParsed.casas.filter((c) => c !== null));
    let next = 0;
    const casas = codeParsed.casas.map((c) => { if (c !== null) return c; while (used.has(next)) next++; used.add(next); return next; });
    setMine({ ...S.mine, entries: codeParsed.entries, casas });
    $('#mine-msg').textContent = t('sim.code.imported', { n: codeParsed.entries.length });
    closeCode();
  }

  // ---------- edit a Pokémon of your team: the form in a dialog, the stats before and after, and the fight with and without the change ----------
  // The edit is a draft until Apply. The stats table and the fight use the entry the draft makes (edit.js); a fight runs the team as
  // it stands and the team with this change, in one worker message with the same seeds, so the difference is the change alone.
  const STAT_LABELS = ['HP', 'ATK', 'DEF', 'SP.ATK', 'SP.DEF', 'SPD'];
  const EDIT = { idx: null, cmp: null, cmpId: 0 };
  // the passive of the species, as the engine can use it: one it does not model counts as none (as the old selector did)
  const passiveOf = (e) => { const p = U.passiveIdOf(e); return p && passiveIds().includes(p) ? p : null; };
  // the passive of the form the editor picked: the one of the entry when the species is the same, else the species passive (as the Pokédex has it)
  const passiveOfForm = (cur, especie) => {
    if (especie === cur.especie) return passiveOf(cur);
    const p = U.passiveOf(especie);
    return p && passiveIds().includes(p) ? p : null;
  };
  const statsOfEntry = (e, level) => U.statsOf(e, level);
  const ivInputs = () => [...$('#edit-ivs').querySelectorAll('input')];
  const refInputs = () => [...$('#edit-refs').querySelectorAll('input')];
  const EDIT_ERR = { nivel: 'sim.edit.err.nivel', qualidade: 'sim.edit.err.qualidade', ivs: 'sim.edit.err.ivs', refino: 'sim.edit.err.refino' };

  // the inputs are built once: six IVs, six refines, the Z-Move types, the categories, the passives and the potencies
  function buildEditInputs() {
    const grid = (id, prefix) => {
      STAT_LABELS.forEach((name, i) => {
        const inp = el('input');
        inp.type = 'text';
        inp.inputMode = 'numeric';
        inp.autocomplete = 'off';
        inp.id = `${prefix}-${i}`;
        inp.addEventListener('input', refreshEdit);
        const lab = el('label', 'statin');
        lab.append(el('span', '', name), inp);
        $(id).append(lab);
      });
    };
    grid('#edit-ivs', 'edit-iv');
    grid('#edit-refs', 'edit-ref');
    const speedRef = refInputs()[5];
    speedRef.value = '0';
    speedRef.disabled = true; // the game does not refine Speed
    $('#edit-add-stat').replaceChildren(...STAT_LABELS.slice(0, 5).map((n, i) => new Option(n, String(i))));
    $('#edit-zmove').replaceChildren(new Option(t('sim.custom.noZ'), ''), ...window.SimCustom.TYPES.map((id) => new Option(typeName(id), id)));
    $('#edit-cat').replaceChildren(new Option(t('sim.custom.physical'), 'physical'), new Option(t('sim.custom.special'), 'special'));
    $('#edit-potency').replaceChildren(...[1, 2, 3, 4, 5].map((n) => new Option(`P${n}`, String(n))));
  }

  // the draft the form holds: { ok, draft, cand } (cand is the entry it makes) or { ok: false, field } for the first bad field
  function readEdit() {
    const cur = S.mine && EDIT.idx !== null ? S.mine.entries[EDIT.idx] : null;
    if (!cur) return { ok: false, field: null };
    const nivel = E.parseWhole($('#edit-level').value);
    if (nivel === null) return { ok: false, field: 'nivel' };
    const qualidade = E.parseQuality($('#edit-quality').value);
    if (qualidade === null) return { ok: false, field: 'qualidade' };
    const ivs = ivInputs().map((x) => E.parseWhole(x.value));
    if (ivs.some((v) => v === null)) return { ok: false, field: 'ivs' };
    const refino = refInputs().map((x) => E.parseWhole(x.value));
    if (refino.some((v) => v === null)) return { ok: false, field: 'refino' };
    refino[5] = 0;
    const form = $('#edit-form-row').hidden ? cur.especie : Number($('#edit-form').value);
    const draft = {
      especie: form, nivel, shiny: $('#edit-shiny').checked, potencia: Number($('#edit-potency').value), qualidade, ivs, refino,
      zmove: $('#edit-zmove').value || null, fisico: $('#edit-cat').value === 'physical', zInicial: $('#edit-zinicial').checked,
      passiva: passiveOfForm(cur, form), // the passive follows the species, as in the game
    };
    const cand = E.applyDraft(cur, draft, passiveOf);
    const field = E.badFieldOf(cand, speciesList(), passiveIds());
    return field ? { ok: false, field } : { ok: true, draft, cand };
  }

  // the form select: the species and its Megas, hidden when the species has none
  function fillForm(d) {
    const forms = E.formsOf(d.especie, speciesList());
    $('#edit-form-row').hidden = forms.length < 2;
    $('#edit-form').replaceChildren(...forms.map((id) => new Option(U.SPECIES.get(id)?.n || String(id), String(id))));
    if (forms.length) $('#edit-form').value = String(d.especie);
  }
  function fillEdit(d) {
    fillForm(d);
    $('#edit-level').value = nf.format(d.nivel);
    $('#edit-quality').value = d.qualidade.toFixed(3);
    $('#edit-shiny').checked = d.shiny;
    $('#edit-potency').value = String(d.potencia);
    ivInputs().forEach((x, i) => { x.value = String(d.ivs[i]); });
    refInputs().forEach((x, i) => { x.value = String(i === 5 ? 0 : d.refino[i]); });
    $('#edit-zmove').value = d.zmove || '';
    $('#edit-cat').value = d.fisico ? 'physical' : 'special';
    $('#edit-zinicial').checked = d.zInicial;
  }

  // the comparison needs one opponent (a range is not covered yet): the reason is the text shown, '' when it can run
  function compareBlock() {
    if (S.mode !== 'one') return t('sim.edit.cmp.range');
    if (!S.opp) return t('sim.edit.cmp.noOpp');
    return '';
  }
  function gateCompare() {
    const block = compareBlock();
    $('#edit-compare').disabled = !readEdit().ok || !!block || !!EDIT.cmp;
    $('#edit-cmp-msg').textContent = block;
  }
  function clearCompare() {
    $('#edit-cmp-res').hidden = true;
    $('#edit-cmp-note').textContent = '';
  }
  function cancelCompare() {
    if (EDIT.cmp) { EDIT.cmp.terminate(); EDIT.cmp = null; }
    $('#edit-cmp-stop').hidden = true;
    $('#edit-progress').hidden = true;
    gateCompare();
  }

  // the stats table, the battle level and the refine total for the draft; a form that is not valid says which field
  function refreshEdit() {
    if (EDIT.idx === null || !S.mine || !S.mine.entries[EDIT.idx]) return;
    const cur = S.mine.entries[EDIT.idx];
    const r = readEdit();
    cancelCompare();
    clearCompare();
    $('#edit-refsum').textContent = t('sim.edit.refTotal', { n: E.refineTotal(refInputs().map((x) => E.parseWhole(x.value) ?? 0)) });
    $('#edit-msg').textContent = r.ok ? '' : t(EDIT_ERR[r.field] || 'sim.edit.err.other');
    $('#edit-apply').disabled = !r.ok;
    if (r.ok) {
      $('#edit-sprite').replaceChildren(sprite(r.cand, 'pkimg'));
      $('#edit-name').textContent = nameOf(r.cand);
    }
    const rows = r.ok ? E.statRows(cur, r.cand, statsOfEntry) : null;
    const body = $('#edit-stats tbody');
    body.replaceChildren();
    for (const row of rows || []) {
      const tr = el('tr', row.key === 'total' ? 'total' : '');
      const cls = row.diff > 0 ? 'up' : row.diff < 0 ? 'down' : '';
      tr.append(
        el('th', '', row.key === 'total' ? t('sim.edit.total') : STAT_LABELS[U.KEYS.indexOf(row.key)]),
        el('td', '', nf.format(row.before)), el('td', '', nf.format(row.after)),
        el('td', cls, row.diff ? `${row.diff > 0 ? '+' : ''}${nf.format(row.diff)}` : '0'),
      );
      body.append(tr);
    }
    $('#edit-battle').textContent = r.ok ? t('sim.edit.battle', { now: nf.format(U.battleLevel(cur.nivel)), edited: nf.format(U.battleLevel(r.cand.nivel)) }) : '';
  }

  // the fight: the team as it stands (A) and with this change (B), the same opponent, board, precision and seeds
  function compareEdit() {
    const r = readEdit();
    const team = S.mine;
    const opp = S.opp;
    if (!r.ok || !team || !opp || compareBlock() || EDIT.cmp) return;
    const a = unitsOf(team);
    const next = team.entries.slice();
    next[EDIT.idx] = r.cand;
    const a2 = next.map((e, i) => U.toUnit(e, team.casas[i]));
    const b = unitsOf(opp);
    const id = ++EDIT.cmpId;
    const worker = new Worker('../js/luta-worker.js');
    EDIT.cmp = worker;
    $('#edit-compare').disabled = true;
    $('#edit-cmp-stop').hidden = false;
    $('#edit-progress').hidden = false;
    $('#edit-progress i').style.width = '0%';
    $('#edit-cmp-msg').textContent = t('sim.edit.cmp.running');
    worker.onerror = () => { if (EDIT.cmp === worker) { cancelCompare(); $('#edit-cmp-msg').textContent = t('sim.ui.simError'); } };
    worker.onmessage = (ev) => {
      const m = ev.data || {};
      if (m.id !== id || EDIT.cmp !== worker) return;
      if (m.t === 'progresso') $('#edit-progress i').style.width = `${Math.round((100 * m.feitas) / m.total)}%`;
      else if (m.t === 'erro') { cancelCompare(); $('#edit-cmp-msg').textContent = t('sim.ui.simError'); }
      else if (m.t === 'fim') { cancelCompare(); showCompare(m.resultados); }
    };
    worker.postMessage({ t: 'simular', id, n: S.n, confrontos: [{ rotulo: 'now', a, b, semente: 0, placar: true }, { rotulo: 'edit', a: a2, b, semente: 0, placar: true }] });
  }

  // The two win chances and their difference. The fights are paired (same seed, same side), so the difference of each fight is
  // -1, -0.5, 0, 0.5 or 1 point; its margin is the 95% margin of the mean of those differences.
  function showCompare([now, aft]) {
    const n = now.lutas;
    const d = Array.from(aft.placar, (v, i) => (v - now.placar[i]) / 2);
    const mean = d.reduce((s, x) => s + x, 0) / n;
    const sd = Math.sqrt(d.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, n - 1));
    const margin = (196 * sd) / Math.sqrt(n);
    const diff = Math.round(mean * 1000) / 10;
    $('#edit-cmp-now').textContent = `${((100 * now.vitoriasA) / n).toFixed(1)}%`;
    $('#edit-cmp-after').textContent = `${((100 * aft.vitoriasA) / n).toFixed(1)}%`;
    const out = $('#edit-cmp-diff');
    out.textContent = t('sim.edit.cmp.pts', { v: `${diff > 0 ? '+' : ''}${diff.toFixed(1)}` });
    out.className = diff > 0 ? 'up' : diff < 0 ? 'down' : '';
    $('#edit-cmp-res').hidden = false;
    $('#edit-cmp-note').textContent = t('sim.edit.cmp.note', { n: nf.format(n), m: (100 * margin).toFixed(1) });
  }

  function openEdit(idx) {
    const team = S.mine;
    if (!team || !team.entries[idx]) return;
    EDIT.idx = idx;
    const e = team.entries[idx];
    $('#edit-sprite').replaceChildren(sprite(e, 'pkimg'));
    $('#edit-name').textContent = nameOf(e);
    $('#edit-tag').replaceChildren(...(E.isEdited(e) ? [tag('modified')] : []));
    $('#edit-estimate').hidden = E.origOf(e).estimado !== true;
    fillEdit(E.draftOf(e, passiveOf(e)));
    $('#edit-msg').textContent = '';
    refreshEdit();
    openDialog('#edit');
    $('#edit-level').focus();
  }
  function closeEdit() { $('#edit').close(); }
  // any way of closing (Apply, Cancel, Close, Escape) stops a running comparison; the focus goes back to the card's Edit button
  function onEditClose() {
    if ($('#edit').open) return; // a late close event of an earlier opening must not clear the edit of the dialog that is open now
    cancelCompare();
    const idx = EDIT.idx;
    EDIT.idx = null;
    if (idx !== null) document.querySelector(`#mine-team .pk[data-idx="${idx}"] .edit-btn`)?.focus();
  }
  function applyEdit() {
    const r = readEdit();
    const team = S.mine;
    if (!r.ok || !team || EDIT.idx === null) return;
    const idx = EDIT.idx;
    stop();
    cancelCompare();
    const entries = team.entries.slice();
    entries[idx] = r.cand;
    setMine({ ...team, entries, casas: team.casas.slice() });
    $('#mine-msg').textContent = t('sim.edit.applied', { n: idx + 1 });
    closeEdit();
  }
  function resetEdit() {
    const cur = S.mine && EDIT.idx !== null ? S.mine.entries[EDIT.idx] : null;
    if (!cur) return;
    const orig = E.origOf(cur);
    fillEdit(E.draftOf(orig, passiveOf(orig)));
    refreshEdit();
  }
  // "Add refine to": the amount goes on one stat of the form, and the total shows the sum
  function addRefineClick() {
    const n = E.parseWhole($('#edit-add-n').value);
    const x = refInputs()[Number($('#edit-add-stat').value)];
    const now = E.parseWhole(x.value);
    if (n === null || n < 1 || now === null) { $('#edit-msg').textContent = t('sim.edit.err.add'); return; }
    x.value = String(now + n);
    refreshEdit();
  }
  // a card's Revert gives back the values that were read; the whole team can go back at once (undo brings the edits back)
  function revertAt(idx) {
    const team = S.mine;
    if (!team || !team.entries[idx] || !E.isEdited(team.entries[idx])) return;
    const entries = team.entries.slice();
    entries[idx] = E.origOf(team.entries[idx]);
    stop();
    cancelCompare();
    setMine({ ...team, entries, casas: team.casas.slice() });
    $('#mine-msg').textContent = t('sim.edit.reverted', { n: idx + 1 });
  }
  function revertAll() {
    const team = S.mine;
    if (!team || !E.editedCount(team.entries)) return;
    stop();
    cancelCompare();
    setMine({ ...team, entries: team.entries.map((e) => E.origOf(e)), casas: team.casas.slice() });
    $('#mine-msg').textContent = t('sim.edit.revertedAll');
  }

  // ---------- opponent ----------
  function syncPicker() {
    const on = !!S.mine && S.mode === 'one' && (!S.opp || S.changing);
    const was = $('#step-opp').classList.contains('picking');
    $('#step-opp').classList.toggle('picking', on);
    if (on) { if (!was || !$('#opp-list').children.length) renderList($('#opp-search').value); }
    else { $('#opp-list').hidden = true; $('#opp-search').setAttribute('aria-expanded', 'false'); }
    $('#opp-change').hidden = !S.opp || on || S.mode !== 'one';
  }
  function renderOpp() {
    $('#opp-bar').hidden = !S.opp;
    $('#opp-msg').textContent = '';
    $('#opp-team').replaceChildren();
    syncPicker();
    if (!S.opp) return;
    S.opp.entries.forEach((e) => $('#opp-team').append(pkCard(e)));
    const label = S.opp.posicao ? `${S.opp.nick} · ${t('sim.ui.rank', { pos: S.opp.posicao, pts: nf.format(S.opp.pontos) })}` : S.opp.nick;
    $('#opp-name').textContent = label;
    const tg = $('#opp-tag');
    tg.replaceChildren(tag(S.opp.source));
    $('#opp-read').hidden = S.opp.source === 'exact';
    if (S.opp.stale) $('#opp-msg').textContent = t('sim.ui.stale');
  }

  function renderList(filter) {
    const list = $('#opp-list');
    list.replaceChildren();
    const q = filter.trim().toLowerCase();
    // every known trainer in ranking order (the list scrolls), narrowed while typing
    const shown = S.players.filter((p) => !q || p.nick.toLowerCase().includes(q)).sort((x, y) => x.posicao - y.posicao);
    S.listShown = shown;
    S.listIdx = -1;
    for (const p of shown) {
      const li = el('li');
      li.setAttribute('role', 'option');
      li.append(el('span', 'pos', `#${p.posicao}`), el('span', 'nm', p.nick), el('span', 'pts', nf.format(p.pontos)));
      if (p.exato) li.append(tag('exact'));
      li.onmousedown = (ev) => { ev.preventDefault(); pickOpponent(p); };
      list.append(li);
    }
    list.hidden = !shown.length;
    $('#opp-search').setAttribute('aria-expanded', String(!list.hidden));
  }

  // keyboard: arrows move through the list, Enter picks, Esc closes
  function moveInList(d) {
    const items = [...$('#opp-list').children];
    if (!items.length) return;
    S.listIdx = Math.max(0, Math.min(items.length - 1, (S.listIdx ?? -1) + d));
    items.forEach((li, i) => li.classList.toggle('active', i === S.listIdx));
    items[S.listIdx].scrollIntoView({ block: 'nearest' });
  }

  function pickOpponent(p) {
    S.opp = makeTeam(p.nick, p.exato ? 'exact' : 'estimated', p.time, { posicao: p.posicao, pontos: p.pontos, stale: !!p.desatualizado });
    S.sel = null;
    S.changing = false;
    $('#opp-search').value = '';
    $('#opp-list').hidden = true;
    renderOpp();
    renderBoard();
    resetResult();
  }

  const readMsg = (status) => t(`sim.ui.read.${['offline', 'wait', 'backoff', 'timeout'].includes(status) ? status : 'timeout'}`);

  // Asks the game for the exact team of `nick` and looks the player up again. Resolves with { status, result }: 'ok' with the
  // exact lookup result, or the failure status (an 'ok' answer whose lookup is not exact counts as a timeout).
  async function exactFor(nick) {
    const { status } = (await window.sim.readExact(nick)) || {};
    if (status !== 'ok') return { status };
    const result = await window.sim.lookup(nick);
    return result && result.ok && result.source === 'exact' ? { status, result } : { status: 'timeout' };
  }

  // The opponent's exact read. The team it was read for is kept only if that opponent is still the one picked.
  async function readExact() {
    const opp = S.opp;
    const btn = $('#opp-read');
    if (!opp || !window.sim || btn.disabled) return;
    btn.disabled = true;
    btn.textContent = t('sim.ui.reading');
    const msg = $('#opp-msg');
    try {
      const ex = await exactFor(opp.nick);
      if (S.opp !== opp) return;
      if (ex.result) {
        S.opp = makeTeam(ex.result.nick, 'exact', ex.result.entries, { posicao: opp.posicao, pontos: opp.pontos });
        renderOpp();
        renderBoard();
        resetResult();
        msg.textContent = t('sim.ui.read.ok');
      } else {
        msg.textContent = readMsg(ex.status);
      }
    } finally {
      btn.disabled = false;
      btn.textContent = t('sim.ui.readExact');
    }
  }

  // ---------- your team ----------
  // S.mineSeq counts the loads of "Your team": a read that finishes after a newer load started is dropped.
  function mineBusy(on) {
    $('#mine-load').disabled = on;
    $('#mine-read').disabled = on;
  }
  function clearMine() {
    S.mine = null;
    S.sel = null;
    $('#mine-read').hidden = true;
    renderMine();
    renderBoard();
    resetResult();
  }
  async function loadMine(nick) {
    const msg = $('#mine-msg');
    if (!nick.trim() || !window.sim) return;
    const seq = ++S.mineSeq;
    mineBusy(true);
    msg.textContent = t('sim.ui.loading');
    try {
      let r = await window.sim.lookup(nick);
      if (seq !== S.mineSeq) return;
      let note = '';
      if (r && r.ok && r.source !== 'exact') {
        // the tracker only knows species, level and HP: ask the game for the real team when an account is open
        msg.textContent = t('sim.ui.reading');
        const ex = await exactFor(r.nick);
        if (seq !== S.mineSeq) return;
        if (ex.result) r = ex.result;
        else note = readMsg(ex.status);
      }
      if (r && r.ok) {
        S.mine = makeTeam(r.nick, r.source, r.entries);
        try { localStorage.setItem('sim.mineNick', r.nick); } catch { /* storage off */ }
        msg.textContent = note;
        $('#mine-read').hidden = r.source === 'exact';
        S.sel = null;
        renderMine();
        renderBoard();
        resetResult();
      } else {
        // the team on screen belongs to the previous nick: it goes away with the message
        clearMine();
        msg.textContent = t(r && r.error === 'notfound' ? 'sim.ui.notFound' : r && r.error === 'outside' ? 'sim.ui.outside' : 'sim.ui.netError', { n: sizeText() });
      }
    } finally {
      if (seq === S.mineSeq) mineBusy(false);
    }
  }

  // ---------- board ----------
  function renderBoard() {
    gate();
    $('#cnt-me').textContent = S.mine ? S.mine.entries.length : 0;
    $('#cnt-opp').textContent = S.mode === 'one' && S.opp ? S.opp.entries.length : 0;
    const selTeam = S.sel ? sideTeam(S.sel.side) : null;
    const selEntry = selTeam && selTeam.entries[S.sel.idx];
    $('#sel-name').textContent = selEntry ? fullName(selEntry) : t('sim.ui.sel.none');
    const board = $('#board');
    board.replaceChildren();
    const [c0, c1] = T.colunas;
    const [r0, r1] = T.linhas;
    board.style.gridTemplateColumns = `repeat(${c1 - c0 + 1}, 1fr)`;
    for (let cy = r0; cy <= r1; cy++) {
      for (let cx = c0; cx <= c1; cx++) {
        const side = cy >= 13 ? 0 : 1;
        const casa = T.casaDaTile(cx, cy, side);
        if (casa === null) { board.append(el('span', 'cell void')); continue; }
        const team = sideTeam(side);
        const idx = team ? team.casas.indexOf(casa) : -1;
        const btn = el('button', `cell ${side === 0 ? 'mine' : 'opp'}`);
        btn.type = 'button';
        if (idx >= 0) {
          btn.append(sprite(team.entries[idx], 'cellimg'));
          const pas = passiveOfEntry(team.entries[idx]);
          btn.title = pas ? `${fullName(team.entries[idx])} · ${pas.name}` : fullName(team.entries[idx]);
          if (S.sel && S.sel.side === side && S.sel.idx === idx) btn.classList.add('sel');
        }
        btn.onclick = () => onCell(side, casa, idx);
        // press, drag and drop: a Pokémon goes to a square of its own side, or swaps with who stands there
        if (idx >= 0) {
          btn.draggable = true;
          btn.addEventListener('dragstart', (ev) => {
            S.drag = { side, idx };
            ev.dataTransfer.effectAllowed = 'move';
            ev.dataTransfer.setData('text/plain', String(idx));
            btn.classList.add('dragging');
          });
          btn.addEventListener('dragend', () => { S.drag = null; board.querySelectorAll('.over, .dragging').forEach((n) => n.classList.remove('over', 'dragging')); });
        }
        btn.addEventListener('dragover', (ev) => {
          if (!S.drag || S.drag.side !== side) return;
          ev.preventDefault();
          ev.dataTransfer.dropEffect = 'move';
          btn.classList.add('over');
        });
        btn.addEventListener('dragleave', () => btn.classList.remove('over'));
        btn.addEventListener('drop', (ev) => {
          if (!S.drag || S.drag.side !== side) return;
          ev.preventDefault();
          const from = S.drag;
          S.drag = null;
          if (from.idx === idx) return; // dropped where it started
          S.sel = { side, idx: from.idx };
          onCell(side, casa, idx);
        });
        board.append(btn);
      }
    }
  }
  function onCell(side, casa, idx) {
    const team = sideTeam(side);
    if (!team) return;
    if (S.sel && S.sel.side === side) {
      const from = S.sel.idx;
      if (idx === from) S.sel = null;
      else {
        if (idx >= 0) team.casas[idx] = team.casas[from]; // swap with who is standing there
        team.casas[from] = casa;
        S.sel = null;
        resetResult();
      }
    } else if (idx >= 0) S.sel = { side, idx };
    renderBoard();
  }

  // ---------- the opponents: one picked team, or every team of a ranking range ----------
  const RANGE_MAX = 100; // teams in one range
  const rangeSize = () => S.range.ate - S.range.de + 1;

  // the teams of the range, placed automatically (the tracker hides the real squares); cached until the range or the reading changes
  function rangeTeams() {
    const key = `${S.range.de}-${S.range.ate}|${S.players.length}|${S.players[0]?.nick ?? ''}|${S.players.filter((p) => p.exato).length}`;
    if (!S.rangeCache || S.rangeCache.key !== key) {
      const teams = S.players.filter((p) => p.posicao >= S.range.de && p.posicao <= S.range.ate && Array.isArray(p.time) && p.time.length)
        .map((p) => makeTeam(p.nick, p.exato ? 'exact' : 'estimated', p.time, { posicao: p.posicao, pontos: p.pontos }));
      S.rangeCache = { key, teams };
    }
    return S.rangeCache.teams;
  }
  const oppTeams = () => (S.mode === 'one' ? (S.opp ? [S.opp] : []) : rangeTeams());
  // something that changes when the opponents of the fight change (compared with ===)
  const oppKey = () => (S.mode === 'one' ? S.opp : S.rangeCache && S.rangeCache.key);
  const unitsOf = (team) => team.entries.map((e, i) => U.toUnit(e, team.casas[i]));
  const ready = () => !!S.mine && oppTeams().length > 0;

  // the three steps open in order: 1 your team, 2 the opponent, 3 the result
  function setGate(sel, open, key) {
    const card = $(sel);
    const msg = card.querySelector('.lockmsg');
    card.classList.toggle('locked', !open);
    card.inert = !open; // no mouse, no keyboard, no focus while it is locked
    if (msg) { msg.hidden = open; msg.textContent = open ? '' : t(key); }
  }
  function gate() {
    setGate('#step-opp', !!S.mine, 'sim.ui.lock.opp');
    setGate('#step-board', !!S.mine, 'sim.ui.lock.opp');
    setGate('#step-result', ready(), 'sim.ui.lock.result');
    setGate('#tabs', ready(), 'sim.ui.lock.result');
    syncPicker();
    stepper();
  }
  // the stepper on top says what was chosen in each step; a click takes you to the field of that step
  function stepper() {
    const mine = !!S.mine;
    const rdy = ready();
    const shown = !$('#out').hidden && !!S.lastWin;
    const set = (id, state, text) => {
      const b = $(id);
      b.className = 'st ' + state;
      b.disabled = state === 'locked';
      b.querySelector('em').textContent = text;
    };
    let oppText = t('sim.ui.step.todo');
    if (S.mode === 'range') { if (oppTeams().length) oppText = t('sim.ui.step.range', { from: S.range.de, to: S.range.ate }); }
    else if (S.opp) oppText = S.opp.posicao ? `${S.opp.nick} · #${S.opp.posicao}` : S.opp.nick;
    set('#st-1', mine ? 'done' : 'now', mine ? `${S.mine.nick} · ${t('sim.ui.step.pk', { n: S.mine.entries.length })}` : t('sim.ui.step.todo'));
    set('#st-2', !mine ? 'locked' : rdy ? 'done' : 'now', mine ? oppText : t('sim.ui.step.locked'));
    set('#st-3', !rdy ? 'locked' : shown ? 'done' : 'now', shown ? t('sim.ui.step.chance', { pct: pctText(S.lastWin.p) }) : rdy ? t('sim.ui.step.ready') : t('sim.ui.step.locked'));
    // the step to fill next is highlighted, and the cursor moves to it when the previous step has just been completed
    const cur = !mine ? 1 : !rdy ? 2 : !shown ? 3 : 0;
    for (const [n, id] of [[1, '#step-mine'], [2, '#step-opp'], [3, '#step-result']]) {
      const card = $(id);
      card.classList.toggle('next', cur === n);
      card.dataset.next = t(n === 1 ? 'sim.ui.here' : 'sim.ui.next');
    }
    if (cur > S.step && S.step > 0 && !S.restoring) focusStep(cur);
    S.step = cur;
  }
  function focusStep(n) {
    const target = n === 2 ? (S.mode === 'one' ? $('#opp-search') : $('#r-from')) : n === 3 ? $('#simulate') : null;
    if (target && !target.disabled) target.focus();
  }

  // what is shown for the last result: the big number (hero) and the details (tab)
  function setOut(hidden) {
    $('#out').hidden = hidden;
    $('#hero-empty').hidden = !hidden;
    if (hidden) { $('#est-note').hidden = true; S.lastRun = null; }
    $('#out-detail').hidden = hidden;
    $('#res-empty').hidden = !hidden;
    stepper();
  }
  function setTab(name) {
    for (const b of $('#tabbar').children) { const on = b.dataset.tab === name; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); }
    $('#pane-res').hidden = name !== 'res';
    $('#pane-pos').hidden = name !== 'pos';
    $('#weak').hidden = name !== 'weak';
  }

  // precision cards: fights, margin of error (worst case, 95%) and the time it took the last time on this machine
  const MARGIN = (n) => 196 * Math.sqrt(0.25 / n);
  const speedKey = (mode) => 'sim.speed.' + mode;
  function readSpeed(mode) { try { const v = Number(localStorage.getItem(speedKey(mode))); return v > 0 ? v : 0; } catch { return 0; } }
  function saveSpeed(mode, startedAt, fights) {
    const s = (performance.now() - startedAt) / 1000;
    if (fights > 0 && s > 0) { try { localStorage.setItem(speedKey(mode), String(s / fights)); } catch { /* no storage */ } }
    renderPrecision();
  }
  function renderPrecision() {
    const range = S.mode === 'range';
    const teams = range ? oppTeams().length : 0;
    const perFight = readSpeed(range ? 'range' : 'one');
    for (const b of $('#precision').children) {
      const n = Number(b.dataset.n);
      const fights = range ? (RANGE_FIGHTS[n] || 100) * Math.max(teams, 1) : n;
      b.querySelector('.pn').textContent = range ? t('sim.ui.p.perTeam', { n: RANGE_FIGHTS[n] || 100 }) : t(n <= window.SimParallel.EARLY_MAX_N ? 'sim.ui.p.fightsUpTo' : 'sim.ui.p.fights', { n: nf.format(n) });
      b.querySelector('.pm').textContent = range ? (teams ? t('sim.ui.p.total', { n: nf.format(fights) }) : '') : t('sim.ui.p.margin', { m: (Math.round(MARGIN(n) * 10) / 10).toFixed(1) });
      b.querySelector('.pt').textContent = perFight ? t('sim.ui.p.time', { s: Math.max(1, Math.round(perFight * fights)) }) : '';
    }
    $('#prec-note').textContent = range ? t('sim.ui.p.rangeNote') : '';
  }

  function renderRange() {
    gate();
    renderPrecision();
    const teams = S.mode === 'range' ? rangeTeams() : [];
    const msg = $('#r-count');
    if (S.mode !== 'range') { msg.textContent = ''; return; }
    msg.textContent = teams.length ? t('sim.ui.range.count', { n: teams.length, k: teams.filter((x) => x.source === 'exact').length }) : t('sim.ui.range.none');
  }

  function readRange(changed) {
    const top = listSize() || Infinity; // a range does not run past the end of the list
    let de = Math.min(top, Math.max(1, Math.floor(Number($('#r-from').value) || 1)));
    let ate = Math.min(top, Math.max(de, Math.floor(Number($('#r-to').value) || de)));
    let clamped = false;
    if (ate - de + 1 > RANGE_MAX) {
      if (changed === 'to') de = ate - RANGE_MAX + 1; else ate = de + RANGE_MAX - 1;
      clamped = true;
    }
    S.range = { de, ate };
    $('#r-from').value = de;
    $('#r-to').value = ate;
    renderRange();
    if (clamped) $('#r-count').textContent += ' · ' + t('sim.ui.range.clamped');
    resetResult();
  }

  function setMode(mode) {
    if (S.mode === mode) return;
    stop();
    S.mode = mode;
    S.sel = null;
    for (const b of $('#mode').children) b.classList.toggle('on', b.dataset.mode === mode);
    $('#one-box').hidden = mode !== 'one';
    $('#range-box').hidden = mode !== 'range';
    syncPicker();
    renderRange();
    renderBoard();
    resetResult();
  }

  // ---------- simulation ----------
  function resetResult() {
    cancelSearch();
    clearCompare();
    S.undo = null;
    S.positions = null;
    renderPositions();
    $('#best-undo').hidden = true;
    $('#best-msg').textContent = '';
    setOut(true);
    $('#range-out').hidden = true;
    $('#sim-msg').textContent = ready() ? '' : t('sim.ui.needTeams');
    renderWeak();
  }

  function stop() {
    if (S.worker) { S.worker.terminate(); S.worker = null; }
    if (S.pool) { S.pool.forEach((w) => w.terminate()); S.pool = null; }
    S.running = false;
    $('#progress').hidden = true;
    $('#simulate').textContent = t('sim.ui.simulate');
  }

  function simulate() {
    if (S.running) return stop();
    if (S.mode === 'range') return simulateRange();
    if (!S.mine || !S.opp) { $('#sim-msg').textContent = t('sim.ui.needTeams'); return; }
    // the teams as they are now: the result is shown for these, even if the user changes a side while the run goes on
    const mine = S.mine;
    const opp = S.opp;
    const a = mine.entries.map((e, i) => U.toUnit(e, mine.casas[i]));
    const b = opp.entries.map((e, i) => U.toUnit(e, opp.casas[i]));
    S.running = true;
    const id = ++S.runId;
    const startedAt = performance.now();
    $('#simulate').textContent = t('sim.ui.stop');
    $('#progress').hidden = false;
    $('#progress i').style.width = '0%';
    $('#sim-msg').textContent = '';
    // the fights of this matchup are shared by several workers, in rounds that stop early once the margin of the precision is reached
    const pool = [];
    S.pool = pool;
    const fail = () => { if (S.pool === pool) { stop(); $('#sim-msg').textContent = t('sim.ui.simError'); } };
    window.SimParallel.run({
      plan: window.SimParallel.plan(S.n),
      cores: (navigator.hardwareConcurrency || 2) - 1,
      pool,
      sid: id,
      a,
      b,
      spawn: () => {
        const worker = new Worker('../js/luta-worker.js');
        worker.onerror = fail;
        return worker;
      },
      onProgress: (f) => { if (S.pool === pool) $('#progress i').style.width = `${Math.round(f * 100)}%`; },
    }).then((out) => {
      if (S.pool !== pool) return;
      stop();
      saveSpeed('one', startedAt, out.result.lutas);
      showResult(out.result, mine, opp);
    }).catch(fail);
  }

  function showResult(r, mine, opp) {
    const p = r.vitoriasA / r.lutas;
    S.lastWin = { mine, opp, p, casas: mine.casas.join() };
    const pct = Math.round(p * 1000) / 10;
    const margin = window.SimParallel.wilson(r.vitoriasA, r.lutas).half;
    setOut(false);
    S.lastRun = { kind: 'one', r };
    $('#win-pct').textContent = pct.toFixed(1);
    const bar = $('#win-bar');
    bar.style.width = `${pct}%`;
    bar.className = pct >= 55 ? 'good' : pct >= 45 ? 'mid' : 'bad';
    $('#win-margin').textContent = t('sim.ui.margin', { m: (Math.round(margin * 10) / 10).toFixed(1), n: nf.format(r.lutas) });
    $('#win-time').textContent = t('sim.ui.avgTime', { s: r.duracaoMedia.toFixed(1) });
    $('#range-out').hidden = true;
    $('#est-note').hidden = opp.source === 'exact';
    const box = $('#per-pk');
    box.replaceChildren();
    mine.entries.forEach((e, i) => {
      const st = r.porPokemon.a[i];
      const row = el('div', 'stat');
      row.append(sprite(e, 'pkimg small'));
      const info = el('div', 'statinfo');
      info.append(el('b', '', fullName(e)));
      const nums = el('div', 'nums');
      nums.append(el('span', '', `${t('sim.ui.dmg')} ${compact.format(st.dano)}`), el('span', '', `${t('sim.ui.kos')} ${st.abates.toFixed(1)}`), el('span', '', `${t('sim.ui.fall')} ${Math.round(st.caiu * 100)}%`));
      info.append(nums);
      row.append(info);
      box.append(row);
    });
  }

  // ---------- ranking range ----------
  // Your team against every team of the range, on a pool of workers (one share of the teams each). Fights per team follow the
  // precision buttons: the range already adds up many fights.
  const RANGE_FIGHTS = { 500: 50, 1000: 100, 5000: 300 };

  function paintGauge(p, marginPts, fights, seconds) {
    const pct = Math.round(p * 1000) / 10;
    setOut(false);
    $('#win-pct').textContent = pct.toFixed(1);
    const bar = $('#win-bar');
    bar.style.width = `${pct}%`;
    bar.className = pct >= 55 ? 'good' : pct >= 45 ? 'mid' : 'bad';
    $('#win-margin').textContent = t('sim.ui.margin', { m: (Math.round(marginPts * 10) / 10).toFixed(1), n: nf.format(fights) });
    $('#win-time').textContent = t('sim.ui.avgTime', { s: seconds.toFixed(1) });
  }

  function simulateRange() {
    const mine = S.mine;
    const teams = rangeTeams();
    if (!mine || !teams.length) { $('#sim-msg').textContent = t(mine ? 'sim.ui.range.none' : 'sim.ui.needTeams'); return; }
    const key = oppKey();
    const nPer = RANGE_FIGHTS[S.n] || 100;
    const a = unitsOf(mine);
    const units = teams.map(unitsOf);
    const cores = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 2) - 1));
    const jobs = Array.from({ length: Math.min(cores, units.length) }, () => []);
    units.forEach((_, i) => jobs[i % jobs.length].push(i));
    const results = new Array(units.length);
    const frac = jobs.map(() => 0);
    let pending = jobs.length;
    const id = ++S.runId;
    const pool = [];
    S.pool = pool;
    S.running = true;
    const startedAt = performance.now();
    $('#simulate').textContent = t('sim.ui.stop');
    $('#progress').hidden = false;
    $('#progress i').style.width = '0%';
    $('#sim-msg').textContent = '';
    const fail = () => { if (S.pool === pool) { stop(); $('#sim-msg').textContent = t('sim.ui.simError'); } };
    jobs.forEach((idxs, w) => {
      const worker = new Worker('../js/luta-worker.js');
      pool.push(worker);
      worker.onerror = fail;
      worker.onmessage = (ev) => {
        const m = ev.data || {};
        if (m.id !== id * 1000 + w || S.pool !== pool) return;
        if (m.t === 'progresso') {
          frac[w] = m.feitas / m.total;
          const done = frac.reduce((s, f, k) => s + f * jobs[k].length, 0) / units.length;
          $('#progress i').style.width = `${Math.round(done * 100)}%`;
        } else if (m.t === 'erro') fail();
        else if (m.t === 'fim') {
          m.resultados.forEach((r, k) => { results[idxs[k]] = r; });
          if (--pending === 0) {
            stop();
            if (S.mine === mine && oppKey() === key) { saveSpeed('range', startedAt, results.reduce((s, r) => s + r.lutas, 0)); showRange(results, teams, mine); }
          }
        }
      };
      worker.postMessage({ t: 'simular', id: id * 1000 + w, n: nPer, confrontos: idxs.map((i) => ({ rotulo: String(i), a, b: units[i], semente: i })) });
    });
  }

  function openFight(team) {
    setMode('one');
    S.opp = makeTeam(team.nick, team.source, team.entries, { posicao: team.posicao, pontos: team.pontos });
    S.sel = null;
    renderOpp();
    renderBoard();
    resetResult();
  }

  function showRange(results, teams, mine) {
    const n = results.length;
    const rows = results.map((r, i) => ({ r, team: teams[i], p: r.vitoriasA / r.lutas }));
    const mean = rows.reduce((s, x) => s + x.p, 0) / n;
    const fights = rows.reduce((s, x) => s + x.r.lutas, 0);
    const marginPts = (196 * Math.sqrt(rows.reduce((s, x) => s + (x.p * (1 - x.p)) / x.r.lutas, 0))) / n;
    S.lastWin = { mine, opp: oppKey(), p: mean, casas: mine.casas.join() };
    S.lastRun = { kind: 'range', results, teams };
    paintGauge(mean, marginPts, fights, rows.reduce((s, x) => s + x.r.duracaoMedia, 0) / n);
    $('#range-out').hidden = false;
    $('#est-note').hidden = teams.every((x) => x.source === 'exact');

    const sorted = rows.slice().sort((x, y) => x.p - y.p);
    const k = Math.max(1, Math.ceil(n * 0.1));
    $('#r-wins').textContent = t('sim.ui.range.wins', { w: rows.filter((x) => x.p > 0.5).length, n });
    $('#r-worst').textContent = t('sim.ui.range.worst10', { pct: pctText(sorted.slice(0, k).reduce((s, x) => s + x.p, 0) / k) });

    // above 20 teams, blocks of ten positions: where you lose most
    const byPos = rows.slice().sort((x, y) => x.team.posicao - y.team.posicao);
    const blocks = [];
    if (n > 20) for (let i = 0; i < byPos.length; i += 10) {
      const part = byPos.slice(i, i + 10);
      blocks.push({ label: `${part[0].team.posicao}–${part[part.length - 1].team.posicao}`, p: part.reduce((s, x) => s + x.p, 0) / part.length });
    }
    const box = $('#r-blocks');
    box.replaceChildren();
    $('#r-blocks-wrap').hidden = !blocks.length;
    const low = blocks.reduce((m, b) => (b.p < m.p ? b : m), blocks[0] || { p: 1 });
    const worstBlock = blocks.length && blocks.some((b) => Math.round(b.p * 100) > Math.round(low.p * 100)) ? low : null; // all equal: none marked
    for (const b of blocks) {
      const c = el('div', 'block' + (b === worstBlock ? ' worst' : ''));
      c.append(el('span', '', b.label), el('b', '', `${pctText(b.p)}%`));
      if (b === worstBlock) c.append(el('small', '', t('sim.ui.range.blockWorst')));
      box.append(c);
    }

    const hard = $('#r-hard');
    hard.replaceChildren();
    for (const x of sorted.slice(0, 8)) {
      const row = el('div', 'wrow');
      const head = el('div', 'whead');
      head.append(el('b', '', `#${x.team.posicao} ${x.team.nick}`), tag(x.team.source), el('span', x.p < 0.5 ? 'wbad' : 'wok', `${pctText(x.p)}%`));
      row.append(head);
      const open = el('button', '', t('sim.ui.range.open'));
      open.type = 'button';
      open.addEventListener('click', () => openFight(x.team));
      row.append(open);
      hard.append(row);
    }

    // your Pokémon, averaged over the range
    const per = $('#per-pk');
    per.replaceChildren();
    mine.entries.forEach((e, i) => {
      const avg = (f) => rows.reduce((s, x) => s + f(x.r.porPokemon.a[i]), 0) / n;
      const row = el('div', 'stat');
      row.append(sprite(e, 'pkimg small'));
      const info = el('div', 'statinfo');
      info.append(el('b', '', fullName(e)));
      const nums = el('div', 'nums');
      nums.append(el('span', '', `${t('sim.ui.dmg')} ${compact.format(avg((s) => s.dano))}`), el('span', '', `${t('sim.ui.kos')} ${avg((s) => s.abates).toFixed(1)}`), el('span', '', `${t('sim.ui.fall')} ${Math.round(avg((s) => s.caiu) * 100)}%`));
      info.append(nums);
      row.append(info);
      per.append(row);
    });
  }

  // ---------- best position ----------
  // Runs the original search (js/melhor-posicao.js) on a pool of workers: only the squares of your five change, the opponent stays
  // as it is. The result is applied to the board and the fight is simulated again; "undo" puts your old squares back.
  function pctText(x) { return String(Math.round(x * 1000) / 10); }

  function searchUi(on) {
    $('#best').textContent = t(on ? 'sim.ui.stop' : 'sim.ui.best');
    $('#simulate').disabled = on;
    $('#progress').hidden = !on;
    if (on) $('#progress i').style.width = '0%';
  }

  function cancelSearch() {
    const b = S.search;
    if (!b) return;
    b.parado = true;
    b.ws.forEach((w) => w.terminate());
    S.search = null;
    searchUi(false);
  }

  // evaluates a list of candidate squares on the workers, one candidate at a time per worker
  function evaluator(b) {
    let seq = 0;
    return (cands, n, inicio, placar) => new Promise((ok, fail) => {
      const res = new Array(cands.length);
      let next = 0;
      let done = 0;
      const send = (w) => {
        if (b.parado) return fail(new Error('stopped'));
        if (next >= cands.length) return;
        const i = next++;
        const id = ++seq;
        w.onmessage = (ev) => {
          const m = ev.data || {};
          if (m.id !== id) return;
          if (m.t !== 'avaliado') return fail(new Error(m.msg || 'error'));
          res[i] = m.r[0];
          if (++done === cands.length) ok(res); else send(w);
        };
        w.postMessage({ t: 'avaliar', id, cands: [cands[i]], n, inicio, placar });
      };
      b.ws.forEach(send);
    });
  }

  // ---------- best position: alternatives to compare ----------
  // The search (js/melhor-posicao.js) runs from a few starting points; its finalists are measured against every opponent, up to
  // four are picked by different criteria and shown next to your current position, each with its win statistics. The board only
  // changes when you press "Use this" (and "Undo" brings the old squares back).
  const ORDERS = [
    (x, y) => y.media - x.media,
    (x, y) => y.vence - x.vence || y.media - x.media,
    (x, y) => y.pior - x.pior || y.piorMetade - x.piorMetade || y.media - x.media,
    (x, y) => y.piorMetade - x.piorMetade || y.media - x.media,
  ];
  const MIN_DIFF = 0.1; // a position must change at least one matchup by 10 points to count as different
  const sameResult = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < MIN_DIFF);
  const joinSquares = (k) => k.join(',');

  // win rate against each opponent, from the fight-by-fight points (fight i played against (inicio + i) % nB)
  function perOpponent(pl, inicio, nB) {
    const v = new Float64Array(nB);
    const q = new Uint32Array(nB);
    for (let i = 0; i < pl.length; i++) { const a = (inicio + i) % nB; v[a] += pl[i]; q[a]++; }
    return Array.from(v, (x, a) => (q[a] ? x / q[a] : 0));
  }
  // average, opponents beaten (more than 50%), average of the hardest 10% and of the hardest half
  function measures(rates) {
    const o = [...rates].sort((a, b) => a - b);
    const k = Math.max(1, Math.ceil(rates.length * 0.1));
    const m = Math.max(1, Math.ceil(rates.length * 0.5));
    const avg = (l) => l.reduce((s, x) => s + x, 0) / l.length;
    return { media: avg(rates), vence: rates.filter((x) => x > 0.5).length, pior: avg(o.slice(0, k)), piorMetade: avg(o.slice(0, m)) };
  }

  // where the search starts: the current squares, the simulator's automatic ones, the game's, and the current ones mirrored
  function startPoints(mine, current) {
    const bases = mine.entries.map((e) => U.baseStats(e));
    const none = mine.entries.map(() => null);
    const list = [current];
    const add = (k) => {
      if (Array.isArray(k) && k.length === current.length && k.every(Number.isInteger) && new Set(k).size === k.length && !list.some((x) => joinSquares(x) === joinSquares(k))) list.push(k);
    };
    try { add(T.posicionar(none, bases)); } catch { /* no automatic squares */ }
    try { add(T.automaticas(none, bases.map(T.alcance))); } catch { /* no automatic squares */ }
    add(current.map((k) => { const q = T.CASAS[k]; const f = T.FILEIRAS[q.fileira]; return T.CASAS.findIndex((x) => x.fileira === q.fileira && x.cx === f.de + f.ate - q.cx); }));
    return list;
  }

  // candidates: each search's start, the position it confirmed and its best finalist for each criterion
  function candidatesOf(runs, current, nB) {
    const list = [];
    const add = (k) => { if (k && joinSquares(k) !== joinSquares(current) && !list.some((x) => joinSquares(x.casas) === joinSquares(k))) list.push({ casas: k }); };
    for (const { start, r } of runs) {
      add(start);
      if (r.melhorou) add(r.casas);
      const fin = (r.finalistas || []).map((f) => ({ casas: f.casas, ...measures(perOpponent(f.pl, f.inicio, nB)) }));
      for (const order of ORDERS.slice(0, 3)) add([...fin].sort(order)[0]?.casas);
    }
    return list;
  }

  // up to four positions, one per criterion, none equivalent to the current one or to one already chosen
  function pickPositions(cands, current) {
    const rest = cands.map((x) => ({ ...x, ...measures(x.taxas) }));
    const out = [];
    const fixed = [current];
    for (const order of ORDERS) {
      rest.sort(order);
      const i = rest.findIndex((x) => !fixed.some((f) => sameResult(x.taxas, f)));
      if (i < 0) continue;
      const [p] = rest.splice(i, 1);
      out.push(p);
      fixed.push(p.taxas);
    }
    return out;
  }

  // every position plays N fights against each opponent, all with the same draws, shared between the workers
  function measurePositions(b, list, nB, N, onProgress) {
    const parts = Math.min(N, Math.max(1, b.ws.length * 2));
    const per = Math.ceil(N / parts);
    const tasks = [];
    list.forEach((p, i) => { for (let k = 0, done = 0; done < N; k++, done += per) tasks.push({ i, inicio: 5e8 + k * per * nB, n: Math.min(per, N - done) * nB }); });
    const sum = list.map(() => ({ v: new Float64Array(nB), q: new Uint32Array(nB) }));
    let next = 0;
    let finished = 0;
    let seq = 5e6;
    return new Promise((ok, fail) => {
      const send = (w) => {
        if (b.parado || S.search !== b) return fail(new Error('stopped'));
        if (next >= tasks.length) return;
        const task = tasks[next++];
        const id = ++seq;
        w.onmessage = (ev) => {
          const d = ev.data || {};
          if (d.id !== id) return;
          if (d.t !== 'avaliado') return fail(new Error(d.msg || 'error'));
          const pl = d.r[0].pl;
          const s = sum[task.i];
          for (let k = 0; k < pl.length; k++) { const a = (task.inicio + k) % nB; s.v[a] += pl[k]; s.q[a]++; }
          onProgress(++finished / tasks.length);
          if (finished === tasks.length) ok(sum.map((x) => Array.from(x.v, (y, a) => (x.q[a] ? y / x.q[a] : 0)))); else send(w);
        };
        w.postMessage({ t: 'avaliar', id, cands: [list[task.i].casas], n: task.n, inicio: task.inicio, placar: true });
      };
      b.ws.forEach(send);
    });
  }

  async function bestPosition() {
    const msg = $('#best-msg');
    if (S.search) { cancelSearch(); msg.textContent = t('sim.ui.best.stopped'); return; }
    if (S.running) return;
    const mine = S.mine;
    if (!ready()) { $('#sim-msg').textContent = t('sim.ui.needTeams'); return; }
    const teams = oppTeams();
    const opp = oppKey();
    const current = mine.casas.slice();
    const base = mine.entries.map((e) => U.toUnit(e, null));
    const bs = teams.map(unitsOf);
    const nB = bs.length;
    const mode = nB > 1 ? 'top' : 'adv';
    // fights per opponent in the final measurement: many for one opponent, fewer when the range already adds up
    const N = nB === 1 ? 1000 : Math.max(100, Math.min(1000, Math.floor(20000 / nB)));
    const N1 = Math.min(N, 100);
    const b = { parado: false, ws: [] };
    S.search = b;
    S.undo = null;
    S.positions = null;
    renderPositions();
    $('#best-undo').hidden = true;
    msg.textContent = '';
    searchUi(true);
    const failed = () => { if (S.search === b) { cancelSearch(); msg.textContent = t('sim.ui.best.fail'); } };
    const cores = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 2) - 1));
    for (let k = 0; k < cores; k++) {
      const w = new Worker('../js/luta-worker.js');
      w.onerror = failed;
      w.postMessage({ t: 'preparar', base, bs });
      b.ws.push(w);
    }
    let seen = 0; // the bar only moves forward: a search stops early when it finds nothing more
    const show = (f, key) => {
      if (S.search !== b) return;
      seen = Math.max(seen, f);
      $('#progress i').style.width = `${Math.round(seen * 100)}%`;
      msg.textContent = t(key, { pct: Math.round(seen * 100) });
    };
    try {
      const starts = startPoints(mine, current);
      const runs = [];
      for (let i = 0; i < starts.length; i++) {
        const from = (i / starts.length) * 0.6;
        const span = 0.6 / starts.length;
        const r = await window.PokeIdleMelhorPosicao.buscar({
          inicial: starts[i], modo: mode, longe: i === 0, parar: () => b.parado, avaliar: evaluator(b),
          aoProgresso: ({ fase, rodada, rodadas, feitas, total, feitos, de }) => {
            if (fase === 'confere') show(from + 0.95 * span, 'sim.ui.best.check');
            else if (fase === 'longe') show(from + (0.9 + 0.05 * (feitos / de)) * span, 'sim.ui.best.far');
            else show(from + Math.min(0.9, 0.9 * ((rodada - 1 + (feitas / total || 0)) / rodadas)) * span, 'sim.ui.best.searching');
          },
        });
        if (S.search !== b || !r) return; // stopped
        runs.push({ start: starts[i], r });
      }
      const cands = candidatesOf(runs, current, nB);
      let list = [{ casas: current }];
      if (cands.length) {
        const t1 = await measurePositions(b, [{ casas: current }, ...cands], nB, N1, (f) => show(0.6 + 0.1 * f, 'sim.ui.pos.choosing'));
        const picks = pickPositions(cands.map((x, i) => ({ casas: x.casas, taxas: t1[i + 1] })), t1[0]);
        list = list.concat(picks.map((x) => ({ casas: x.casas })));
      }
      const rates = await measurePositions(b, list, nB, N, (f) => show(0.7 + 0.3 * f, 'sim.ui.pos.measuring'));
      if (S.search !== b) return;
      // the new ones in order of average (measured now)
      const rows = list.map((p, i) => ({ casas: p.casas, taxas: rates[i].map((x) => Math.round(x * 1000) / 1000), ...measures(rates[i]) }));
      const alts = rows.slice(1).sort((x, y) => y.media - x.media);
      S.search = null;
      b.ws.forEach((w) => w.terminate());
      searchUi(false);
      if (S.mine !== mine || oppKey() !== opp) return;
      S.positions = { mine, key: opp, lutas: N, advs: teams.map((x) => ({ nick: x.nick, posicao: x.posicao })), pos: [rows[0], ...alts], hopeless: !alts.length && rows[0].media < 0.01 };
      if (!alts.length) {
        // with almost no wins the problem is the team, not the position
        const v = rows[0].media;
        msg.textContent = v < 0.01 ? '' : t(v < 0.2 ? 'sim.ui.best.weak' : 'sim.ui.best.same'); // with no chance at all the tab says it
      } else msg.textContent = t('sim.ui.pos.found', { n: alts.length });
      renderPositions();
      setTab('pos');
    } catch { failed(); }
  }

  // the half board of a position: the same squares as the big board, with your Pokémon
  function miniBoard(squares) {
    const g = el('div', 'minitab');
    const byCell = new Map(squares.map((k, i) => [k, S.mine.entries[i]]));
    for (let f = 0; f < 5; f++) {
      for (let col = 0; col < 8; col++) {
        const k = T.CASAS.findIndex((x) => x.fileira === f && x.cx - T.colunas[0] === col);
        if (k < 0) { g.append(el('span', 'mt gone')); continue; }
        const c = el('span', 'mt' + (f === 0 ? ' front' : ''));
        const e = byCell.get(k);
        if (e) { c.classList.add('has'); c.append(sprite(e, 'mtimg')); c.title = fullName(e); }
        g.append(c);
      }
    }
    g.setAttribute('role', 'img');
    g.setAttribute('aria-label', t('sim.ui.pos.aria', { list: squares.map((k, i) => t('sim.ui.pos.row', { name: nameOf(S.mine.entries[i]), n: (T.CASAS[k]?.fileira ?? 0) + 1 })).join(', ') }));
    return g;
  }

  function renderPositions() {
    const box = $('#positions');
    const P = S.positions;
    const valid = !!P && P.mine === S.mine && P.key === oppKey();
    const hopeless = valid && !!P.hopeless;
    box.hidden = !valid || hopeless;
    $('#pos-hopeless').hidden = !hopeless;
    $('#pos-empty').hidden = valid;
    $('#pos-cards').replaceChildren();
    if (!valid || hopeless) return;
    const many = P.advs.length > 1;
    const onBoard = joinSquares(S.mine.casas);
    const keys = many ? ['media', 'vence', 'pior'] : ['media'];
    // the best of each number among the positions is highlighted (unless they are all equal)
    const top = Object.fromEntries(keys.map((k) => { const v = P.pos.map((p) => p[k]); const mx = Math.max(...v); return [k, v.every((x) => x === mx) ? null : mx]; }));
    $('#pos-sub').textContent = t('sim.ui.pos.sub', { n: nf.format(P.lutas) });
    P.pos.forEach((p, i) => {
      const card = el('div', 'poscard');
      card.append(el('h4', '', i === 0 ? t('sim.ui.pos.current') : t('sim.ui.pos.n', { n: i })), miniBoard(p.casas));
      const nums = el('div', 'posnum');
      const line = (k, text) => { const s = el('span', 'num' + (top[k] !== null && p[k] === top[k] ? ' bestnum' : ''), text); if (top[k] !== null && p[k] === top[k]) s.title = t('sim.ui.pos.bestTip'); nums.append(s); };
      if (many) { line('media', t('sim.ui.pos.avg', { pct: pctText(p.media) })); line('vence', t('sim.ui.pos.wins', { v: p.vence, n: P.advs.length })); line('pior', t('sim.ui.pos.worst', { pct: pctText(p.pior) })); }
      else line('media', t('sim.ui.pos.chance', { pct: pctText(p.media) }));
      card.append(nums);
      if (many) {
        card.append(el('p', 'muted small', t('sim.ui.range.hardest')));
        const ol = el('ol', 'posadv');
        P.advs.map((a, k) => ({ a, x: p.taxas[k] })).sort((x, y) => x.x - y.x).slice(0, 5).forEach((o) => {
          const li = el('li');
          li.append(el('span', 'pname', `#${o.a.posicao} ${o.a.nick}`), el('span', o.x < 0.5 ? 'wbad' : 'wok', `${pctText(o.x)}%`));
          ol.append(li);
        });
        card.append(ol);
      }
      const here = joinSquares(p.casas) === onBoard;
      const use = el('button', here ? 'here' : 'primary', t(here ? 'sim.ui.pos.onBoard' : 'sim.ui.pos.use'));
      use.type = 'button';
      use.disabled = here;
      if (!here) use.addEventListener('click', () => usePosition(i));
      card.append(use);
      $('#pos-cards').append(card);
    });
  }

  function usePosition(i) {
    const P = S.positions;
    if (!P || P.mine !== S.mine || P.key !== oppKey() || S.running || S.search) return;
    const mine = S.mine;
    S.undo = { mine, casas: mine.casas.slice() };
    mine.casas = P.pos[i].casas.slice();
    S.sel = null;
    renderBoard();
    $('#best-undo').hidden = false;
    $('#best-msg').textContent = '';
    renderPositions();
    simulate();
  }

  function undoBest() {
    const u = S.undo;
    if (!u || S.mine !== u.mine || S.running || S.search) return;
    u.mine.casas = u.casas.slice();
    S.undo = null;
    S.sel = null;
    renderBoard();
    $('#best-undo').hidden = true;
    $('#best-msg').textContent = '';
    setOut(true);
    renderPositions();
  }

  // ---------- weaknesses ----------
  const TYPE_COLOR = { NORMAL: '#a8a77a', FIRE: '#ee8130', WATER: '#6390f0', GRASS: '#7ac74c', ELECTRIC: '#f7d02c', ICE: '#96d9d6', FIGHTING: '#c22e28', POISON: '#a33ea1', GROUND: '#e2bf65', FLYING: '#a98ff3', PSYCHIC: '#f95587', BUG: '#a6b91a', ROCK: '#b6a136', GHOST: '#735797', DRAGON: '#6f35fc', DARK: '#705746', STEEL: '#b7b7ce', FAIRY: '#d685ad' };
  const typeName = (id) => t('sim.type.' + id);
  function typeChip(id) {
    const c = el('span', 'tchip', typeName(id));
    c.style.background = TYPE_COLOR[id] || '#666';
    return c;
  }
  const names = (list) => list.join(', ');

  function renderWeak() {
    const F = window.PokeIdleFraquezas;
    const go = !!(F && ready());
    $('#weak-empty').hidden = go;
    $('#weak-body').hidden = !go;
    if (!go) return;
    const mine = unitsOf(S.mine);
    const teamsU = oppTeams().map(unitsOf);
    const adv = teamsU.flat(); // for several teams the sums are relative: the bars are normalized
    const many = teamsU.length > 1;
    $('#w-cover').parentElement.hidden = many; // a move against each Pokémon only makes sense for one opponent

    // 1. the move types that hurt most, with who is weak to each
    const threats = $('#w-threats');
    threats.replaceChildren();
    const list = F.fraquezas(mine, many ? F.pressaoMedia(teamsU) : F.pressao(adv)).slice(0, 4);
    list.forEach((c, k) => {
      const row = el('div', 'wrow');
      const head = el('div', 'whead');
      head.append(typeChip(c.tipo), el('span', 'muted', t('sim.ui.weak.share', { pct: Math.round(c.pct * 100) })));
      row.append(head);
      const weak = c.quem.filter((q) => typeof q.d === 'number' && q.d >= 1).map((q) => q.nome + (q.d === 2 ? ' ×2' : ''));
      const res = c.quem.filter((q) => typeof q.d === 'number' && q.d <= -1).map((q) => q.nome);
      const imm = c.quem.filter((q) => q.d === 'imune').map((q) => q.nome);
      row.append(el('div', weak.length ? 'wbad' : 'wok', weak.length ? t('sim.ui.weak.weakTo', { names: names(weak) }) : t('sim.ui.weak.noneWeak')));
      if (res.length) row.append(el('div', 'muted', t('sim.ui.weak.resists', { names: names(res) })));
      if (imm.length) row.append(el('div', 'muted', t('sim.ui.weak.immune', { names: names(imm) })));
      if (k === 0 && weak.length && c.protegem.length) {
        row.append(el('div', 'whint', t('sim.ui.weak.fix', { type: typeName(c.tipo), types: c.protegem.slice(0, 5).map(typeName).join(' / ') })));
      }
      threats.append(row);
    });

    // 2. how each of yours holds up: durability against their whole team, and physical against special
    const holds = $('#w-holds');
    holds.replaceChildren();
    const res = F.resistencia(mine, adv);
    const best = Math.max(...res.map((r) => r.vida), 1e-9);
    res.forEach((r, i) => {
      const row = el('div', 'wrow');
      const head = el('div', 'whead');
      head.append(sprite(S.mine.entries[i], 'pkimg small'), el('b', '', r.nome));
      row.append(head);
      const bar = el('div', 'wbar');
      bar.title = t('sim.ui.weak.durab');
      const fill = el('i');
      fill.style.width = `${Math.max(4, Math.round((100 * r.vida) / best))}%`;
      bar.append(fill);
      row.append(bar);
      row.append(el('div', 'muted', t('sim.ui.weak.phys', { pct: Math.round(r.fisico * 100) })));
      if (r.pior) {
        const w = el('div', 'muted');
        w.append(document.createTextNode(`${t('sim.ui.weak.worst', { type: typeName(r.pior.tipo), kind: t(r.pior.fisico ? 'sim.ui.weak.physical' : 'sim.ui.weak.special') })}`));
        row.append(w);
      }
      holds.append(row);
    });

    // 3. can you hurt each of theirs: the best move of your team against each of them
    const cover = $('#w-cover');
    cover.replaceChildren();
    if (!many) F.cobertura(mine, adv).forEach((c, idx) => {
      const row = el('div', 'wrow');
      const head = el('div', 'whead');
      head.append(sprite(S.opp.entries[idx], 'pkimg small'), el('b', '', c.nome));
      row.append(head);
      const m = c.melhor;
      if (!m) row.append(el('div', 'wbad', t('sim.ui.weak.coverNone')));
      else {
        const key = m.d >= 1 ? 'sim.ui.weak.coverSuper' : m.d === 0 ? 'sim.ui.weak.coverNeutral' : 'sim.ui.weak.coverResisted';
        row.append(el('div', m.d >= 1 ? 'wok' : m.d === 0 ? 'muted' : 'wbad', t(key, { move: m.golpe, type: typeName(m.tipo), who: m.de })));
      }
      cover.append(row);
    });
  }

  // ---------- rules ----------
  const RULE_SECTIONS = ['board', 'range', 'clock', 'target', 'move', 'damage', 'level', 'end', 'passives', 'data'];
  function renderRules() {
    const box = $('#rules-body');
    if (box.childElementCount) return;
    for (const k of RULE_SECTIONS) {
      const sec = el('section', 'rule');
      sec.append(el('h3', '', t(`sim.rules.${k}.t`)), el('p', '', t(`sim.rules.${k}.b`)));
      if (k === 'passives') {
        for (const when of window.SimPassives.WHEN) {
          sec.append(el('h4', '', t(`sim.passive.when.${when}`)));
          for (const p of window.SimPassives.list.filter((x) => x.when === when)) {
            const row = el('div', 'prow');
            const chip = el('span', 'pchip', p.name);
            chip.style.background = TYPE_COLOR[p.type] || '#666';
            row.append(chip, el('span', '', t('sim.passive.' + p.id)));
            sec.append(row);
          }
        }
      }
      box.append(sec);
    }
  }
  function openDialog(id) {
    const d = $(id);
    if (typeof d.showModal === 'function' && !d.open) d.showModal();
  }

  // ---------- paste a fight from the tracker ----------
  const clock = (ms) => {
    const total = Math.round(ms / 1000); // rounded first, so 119.6 s reads 2m00s and never 1m60s
    return `${Math.floor(total / 60)}m${String(total % 60).padStart(2, '0')}s`;
  };
  async function pasteFight() {
    const msg = $('#paste-msg');
    const text = $('#paste-text').value;
    if (!text.trim()) { msg.textContent = t('sim.paste.empty'); return; }
    const btn = $('#paste-load');
    btn.disabled = true;
    msg.textContent = t('sim.paste.loading');
    try {
      const r = await window.sim.paste(text);
      if (!r || !r.ok) {
        msg.textContent = t(r && r.error === 'notfound' ? 'sim.paste.notFound' : r && r.error === 'input' ? 'sim.paste.empty' : 'sim.paste.net');
        return;
      }
      S.mineSeq++; // a load of "Your team" that is still running must not replace these teams
      S.mine = makeTeam(r.mine.nick, r.mine.source, r.mine.entries);
      S.opp = makeTeam(r.opp.nick, r.opp.source, r.opp.entries);
      S.sel = null;
      $('#mine-nick').value = r.mine.nick;
      $('#mine-msg').textContent = '';
      $('#mine-read').hidden = r.mine.source === 'exact';
      renderMine();
      renderOpp();
      renderBoard();
      resetResult();
      $('#sim-msg').textContent = t('sim.paste.ok', { a: r.mine.nick, b: r.opp.nick, winner: r.venci ? r.mine.nick : r.opp.nick, time: clock(r.duracaoMs) });
      $('#paste').close();
    } finally {
      btn.disabled = false;
    }
  }

  function startTutorial() {
    window.SimTutorial.start([
      { sel: '#mine-form', title: 'sim.ui.tut.1.title', body: 'sim.ui.tut.1.body' },
      { sel: '.combo', title: 'sim.ui.tut.2.title', body: 'sim.ui.tut.2.body', params: () => ({ n: sizeText() }) },
      { sel: '#mode', title: 'sim.ui.tut.range.title', body: 'sim.ui.tut.range.body' },
      { sel: '#board', title: 'sim.ui.tut.3.title', body: 'sim.ui.tut.3.body' },
      { sel: '#simulate', title: 'sim.ui.tut.4.title', body: 'sim.ui.tut.4.body' },
      { sel: '#best', title: 'sim.ui.tut.5.title', body: 'sim.ui.tut.5.body' },
      { sel: '#tabs', title: 'sim.ui.tut.6.title', body: 'sim.ui.tut.6.body' },
    ]);
  }

  // ---------- myself (inside the deck) ----------
  // the open accounts whose player name is known: "Myself" loads that player's team (and reads it exactly from the game)
  async function refreshMe() {
    if (!window.sim || !window.sim.accounts) return;
    let list = [];
    try { list = await window.sim.accounts(); } catch { return; }
    list = Array.isArray(list) ? list.filter((a) => a && typeof a.nick === 'string' && a.nick) : [];
    const key = list.map((a) => a.nick).join('|');
    if (key !== S.meKey) {
      S.meKey = key;
      const box = $('#me-chips');
      box.replaceChildren();
      $('#me-row').hidden = !list.length;
      $('#me-label').textContent = t(list.length > 1 ? 'sim.ui.me.pick' : 'sim.ui.me');
      for (const a of list) {
        const b = el('button', 'mechip', a.nick);
        b.type = 'button';
        b.dataset.nick = a.nick;
        b.title = t('sim.ui.me.tip', { nick: a.nick });
        b.addEventListener('click', () => { $('#mine-nick').value = a.nick; loadMine(a.nick); });
        box.append(b);
      }
    }
    markMe();
  }
  function markMe() {
    for (const b of $('#me-chips').children) b.classList.toggle('on', !!S.mine && S.mine.nick.toLowerCase() === b.dataset.nick.toLowerCase());
  }

  // ---------- keep the work across a reload (a language change) ----------
  const SESSION_KEY = 'sim.session';
  const currentTab = () => { const b = $('#tabbar').querySelector('.on'); return b ? b.dataset.tab : 'weak'; };
  function saveSession() {
    try {
      if (!S.mine) { sessionStorage.removeItem(SESSION_KEY); return; }
      const P = S.positions;
      const posOk = !!P && P.mine === S.mine && P.key === oppKey();
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({
        v: 1, mine: S.mine, opp: S.opp, mode: S.mode, range: S.range, n: S.n, tab: currentTab(), nick: $('#mine-nick').value,
        lastRun: S.lastRun, positions: posOk ? { lutas: P.lutas, advs: P.advs, pos: P.pos, hopeless: !!P.hopeless } : null,
        undo: S.undo && S.undo.mine === S.mine ? { casas: S.undo.casas } : null,
        customUndo: S.customUndo && S.customUndo.from === S.mine ? { team: S.customUndo.team } : null,
      }));
    } catch { /* storage off or full: the page just starts clean */ }
  }
  function restoreSession() {
    let snap = null;
    try { snap = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch { snap = null; }
    const okTeam = (x) => x && Array.isArray(x.entries) && Array.isArray(x.casas) && typeof x.nick === 'string';
    if (!snap || snap.v !== 1 || !okTeam(snap.mine)) return false;
    S.restoring = true;
    S.mine = cleanTeam(snap.mine);
    S.customUndo = okTeam(snap.customUndo && snap.customUndo.team) ? { from: S.mine, team: cleanTeam(snap.customUndo.team) } : null;
    S.opp = okTeam(snap.opp) ? snap.opp : null;
    S.mode = snap.mode === 'range' ? 'range' : 'one';
    if (snap.range && Number.isInteger(snap.range.de) && Number.isInteger(snap.range.ate)) S.range = { de: snap.range.de, ate: snap.range.ate };
    S.n = [500, 1000, 5000].includes(snap.n) ? snap.n : 500;
    for (const b of $('#precision').children) b.classList.toggle('on', Number(b.dataset.n) === S.n);
    for (const b of $('#mode').children) b.classList.toggle('on', b.dataset.mode === S.mode);
    $('#one-box').hidden = S.mode !== 'one';
    $('#range-box').hidden = S.mode !== 'range';
    $('#r-from').value = S.range.de;
    $('#r-to').value = S.range.ate;
    $('#mine-nick').value = typeof snap.nick === 'string' && snap.nick ? snap.nick : S.mine.nick;
    $('#mine-read').hidden = S.mine.source === 'exact';
    renderMine();
    renderOpp();
    renderBoard();
    renderRange();
    resetResult();
    if (ready()) {
      const run = snap.lastRun;
      if (run && run.kind === 'one' && S.mode === 'one' && run.r && Array.isArray(run.r.porPokemon && run.r.porPokemon.a)) showResult(run.r, S.mine, S.opp);
      else if (run && run.kind === 'range' && S.mode === 'range' && Array.isArray(run.results) && Array.isArray(run.teams) && run.results.length === run.teams.length) showRange(run.results, run.teams, S.mine);
      const p = snap.positions;
      if (p && Array.isArray(p.pos) && p.pos.length && Array.isArray(p.advs)) {
        S.positions = { mine: S.mine, key: oppKey(), lutas: p.lutas, advs: p.advs, pos: p.pos, hopeless: !!p.hopeless };
        renderPositions();
      }
      if (snap.undo && Array.isArray(snap.undo.casas)) { S.undo = { mine: S.mine, casas: snap.undo.casas }; $('#best-undo').hidden = false; }
    }
    setTab(['weak', 'res', 'pos'].includes(snap.tab) ? snap.tab : 'weak');
    S.restoring = false;
    stepper();
    return true;
  }

  // ---------- start ----------
  function bind() {
    buildEditInputs();
    $('#best').addEventListener('click', bestPosition);
    $('#team-revert').addEventListener('click', revertAll);
    $('#edit-close').addEventListener('click', closeEdit);
    $('#edit-cancel').addEventListener('click', closeEdit);
    $('#edit-apply').addEventListener('click', applyEdit);
    $('#edit-reset').addEventListener('click', resetEdit);
    $('#edit-add').addEventListener('click', addRefineClick);
    $('#edit-compare').addEventListener('click', compareEdit);
    $('#edit-cmp-stop').addEventListener('click', () => { cancelCompare(); $('#edit-cmp-msg').textContent = ''; });
    $('#edit').addEventListener('close', onEditClose);
    for (const id of ['#edit-form', '#edit-level', '#edit-quality', '#edit-potency', '#edit-shiny', '#edit-zmove', '#edit-cat', '#edit-zinicial']) $(id).addEventListener('input', refreshEdit);
    $('#custom-add').addEventListener('click', () => openCustom(null));
    $('#custom-read').addEventListener('click', readCustom);
    $('#custom-text').addEventListener('input', customReset);
    $('#custom-species').addEventListener('change', readCustom);
    $('#custom-fill').addEventListener('click', confirmCustom);
    $('#custom-replace').addEventListener('click', confirmCustom);
    $('#custom-cancel').addEventListener('click', closeCustom);
    $('#custom-close').addEventListener('click', closeCustom);
    $('#custom').addEventListener('close', () => { $('#custom-text').value = ''; customReset(); });
    $('#team-undo').addEventListener('click', undoCustom);
    $('#team-copy').addEventListener('click', copyTeamCode);
    $('#team-paste').addEventListener('click', openCode);
    $('#code-read').addEventListener('click', readTeamCode);
    $('#code-text').addEventListener('input', codeReset);
    $('#code-import').addEventListener('click', importTeamCode);
    $('#code-cancel').addEventListener('click', closeCode);
    $('#code-close').addEventListener('click', closeCode);
    $('#code').addEventListener('close', () => { $('#code-text').value = ''; codeReset(); });
    $('#mode').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-mode]'); if (b) setMode(b.dataset.mode); });
    $('#r-from').addEventListener('change', () => readRange('from'));
    $('#r-to').addEventListener('change', () => readRange('to'));
    $('#best-undo').addEventListener('click', undoBest);
    $('#pos-to-weak').addEventListener('click', () => setTab('weak'));
    $('#help').addEventListener('click', startTutorial);
    $('#rules-btn').addEventListener('click', () => { renderRules(); openDialog('#rules'); });
    $('#rules-close').addEventListener('click', () => $('#rules').close());
    $('#paste-btn').addEventListener('click', () => { $('#paste-msg').textContent = ''; openDialog('#paste'); $('#paste-text').focus(); });
    $('#paste-close').addEventListener('click', () => $('#paste').close());
    $('#paste-load').addEventListener('click', pasteFight);
    $('#paste-text').addEventListener('paste', () => setTimeout(() => { if ($('#paste-text').value.trim() && !$('#paste-load').disabled) pasteFight(); }, 50));
    // accessible names come from the translation files too (ui/i18n.js only translates text and title/placeholder)
    $('#mine-nick').setAttribute('aria-label', t('sim.ui.nickPh'));
    $('#opp-search').setAttribute('aria-label', t('sim.ui.opp'));
    $('#board').setAttribute('aria-label', t('sim.ui.board'));
    $('#precision').setAttribute('aria-label', t('sim.ui.precision'));
    for (const [id, key] of [['#paste-btn', 'sim.paste.btn'], ['#rules-btn', 'sim.rules.btn'], ['#help', 'sim.ui.help']]) $(id).setAttribute('aria-label', t(key));
    const note = $('#est-note');
    note.textContent = '\u24d8 ' + t('sim.ui.estimated');
    const noteKey = window.sim.canReadExact === false ? 'sim.ui.estNote.web' : 'sim.ui.estNote'; // the web page cannot read exact teams
    note.dataset.tip = t(noteKey);
    note.setAttribute('aria-label', t(noteKey));
    // language flags: inside the deck the app changes its language; on the web page lang-switch.js reloads it
    for (const b of $('#langs').children) {
      b.setAttribute('aria-pressed', String(b.dataset.lang === window.lang));
      b.addEventListener('click', () => { saveSession(); if (window.sim && window.sim.setLang) window.sim.setLang(b.dataset.lang); });
    }
    // background reads of the saved teams: only inside the deck, where the game account is (the web page has none)
    if (window.sim && window.sim.settings && window.sim.canReadExact !== false) {
      const box = $('#auto-read');
      $('#auto-read-row').hidden = false;
      window.sim.settings().then((s) => { box.checked = !!s.autoRead; }).catch(() => {});
      box.addEventListener('change', () => window.sim.setSetting('autoRead', box.checked));
    }
    // the Cafézin window only exists inside the deck
    if (window.sim && window.sim.cafe) {
      $('#cafe-btn').hidden = false;
      $('#cafe-btn').addEventListener('click', () => window.sim.cafe());
    }
    $('#st-1').addEventListener('click', () => $('#mine-nick').focus());
    $('#st-2').addEventListener('click', () => { if (S.mode === 'one') $('#opp-search').focus(); else $('#r-from').focus(); });
    $('#st-3').addEventListener('click', () => $('#simulate').focus());
    $('#tabbar').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-tab]'); if (b) setTab(b.dataset.tab); });
    $('#mine-form').addEventListener('submit', (ev) => { ev.preventDefault(); loadMine($('#mine-nick').value); });
    const search = $('#opp-search');
    search.addEventListener('input', () => renderList(search.value));
    search.addEventListener('focus', () => renderList(search.value));
    search.addEventListener('click', () => { if ($('#opp-list').hidden) renderList(search.value); }); // the field keeps focus after a pick
    search.addEventListener('blur', () => { if ($('#step-opp').classList.contains('picking')) return; $('#opp-list').hidden = true; search.setAttribute('aria-expanded', 'false'); });
    $('#opp-change').addEventListener('click', () => { S.changing = true; syncPicker(); search.focus(); });
    search.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); if ($('#opp-list').hidden) renderList(search.value); moveInList(1); }
      else if (ev.key === 'ArrowUp') { ev.preventDefault(); moveInList(-1); }
      else if (ev.key === 'Escape') { if (S.changing) { S.changing = false; syncPicker(); } else if (!$('#step-opp').classList.contains('picking')) { $('#opp-list').hidden = true; search.setAttribute('aria-expanded', 'false'); } }
      else if (ev.key === 'Enter') { const p = (S.listShown || [])[S.listIdx >= 0 ? S.listIdx : 0]; if (p) pickOpponent(p); }
    });
    $('#opp-read').addEventListener('click', readExact);    $('#mine-read').addEventListener('click', async () => {
      const mine = S.mine;
      if (!mine || !window.sim) return;
      const seq = ++S.mineSeq; // a load started meanwhile wins over this read
      const msg = $('#mine-msg');
      mineBusy(true);
      msg.textContent = t('sim.ui.reading');
      try {
        const ex = await exactFor(mine.nick);
        if (seq !== S.mineSeq || S.mine !== mine) return;
        if (ex.result) {
          S.mine = makeTeam(ex.result.nick, 'exact', ex.result.entries);
          $('#mine-read').hidden = true;
          msg.textContent = t('sim.ui.read.ok');
          renderMine();
          renderBoard();
          resetResult();
        } else msg.textContent = readMsg(ex.status);
      } finally {
        if (seq === S.mineSeq) mineBusy(false);
      }
    });
    $('#simulate').addEventListener('click', () => { if (!S.running) setTab('res'); simulate(); });
    $('#precision').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-n]');
      if (!b) return;
      S.n = Number(b.dataset.n);
      for (const x of $('#precision').children) x.classList.toggle('on', x === b);
    });
  }

  // The size of the ranking list appears in the texts that name it ("top {n}"): always the real length of the reading.
  const listSize = () => S.players.length;
  const sizeText = () => listSize().toLocaleString(window.lang || 'en');
  function applyListSize() {
    const n = listSize();
    if (!n) return;
    $('#opp-search').placeholder = t('sim.ui.oppSearch', { n: sizeText() });
    $('#r-from').max = n;
    $('#r-to').max = n;
    const note = document.querySelector('.webnote');
    if (note) note.innerHTML = t('sim.web.note', { n: sizeText() });
  }

  // Beside the list of players: when the ranking was read and from when the next reading is expected (see refresh.js).
  function renderDataInfo() {
    const box = $('#data-info');
    const st = window.SimRefresh.status(S.readAt, Date.now());
    if (!st) {
      box.hidden = true;
      return;
    }
    const fmt = (ms) => new Date(ms).toLocaleString(window.lang, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    box.textContent = t('sim.ui.dataAt', { time: fmt(st.readAt) }) + '\n' + t(st.late ? 'sim.ui.dataLate' : 'sim.ui.dataNext', { time: fmt(st.nextAt) });
    box.hidden = false;
  }

  async function loadPlayers() {
    try {
      const r = await fetch('/simulador/adversarios.json', { cache: 'no-cache' });
      const data = await r.json();
      const list = Array.isArray(data.jogadores) ? data.jogadores : [];
      if (!list.length) return;
      S.players = list;
      S.rangeCache = null;
      syncPicker();
      renderRange();
      applyListSize();
      S.readAt = data.lidoEm;
      renderDataInfo();
    } catch { /* the page still works with a nick typed on the left */ }
  }

  async function start() {
    bind();
    renderMine();
    renderOpp();
    renderBoard();
    resetResult();
    window.addEventListener('pagehide', saveSession);
    window.addEventListener('beforeunload', saveSession);
    await loadPlayers();
    refreshMe();
    setInterval(refreshMe, 10000);
    // the background reading can finish while the window is open: pick up the new list without a reload
    setInterval(loadPlayers, 60000);
    if (restoreSession()) markMe();
    else {
      let saved = '';
      try { saved = localStorage.getItem('sim.mineNick') || ''; } catch { /* storage off */ }
      if (saved) { $('#mine-nick').value = saved; loadMine(saved); }
    }
    if (!window.SimTutorial.seen()) setTimeout(startTutorial, 700);
  }
  start();
})();
