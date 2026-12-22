// Builds the web version of the PvP simulator (the same page the deck shows) into a static folder for GitHub Pages.
//   node tools/build-sim-site.js [--out site/dist] [--data readings.json] [--api https://proxy.example]
// The page comes from src/simulator/web/deck/; only what must differ in a browser is rewritten here (paths, the Electron bridge,
// the language choice), and the build fails if a rewrite finds nothing to change, so a refactor of the page is noticed.
const fs = require('fs');
const path = require('path');
const { brCode } = require('../src/pix');
const { PIX_KEY } = require('../src/pix-key');

const ROOT = path.join(__dirname, '..');
const WEB = path.join(ROOT, 'src', 'simulator', 'web');
const SITE = path.join(ROOT, 'site', 'src');

function must(text, from, to, what) {
  const n = text.split(from).length - 1;
  if (!n) throw new Error(`build-sim-site: nothing to rewrite for ${what} (${from})`);
  return text.split(from).join(to);
}
const copyDir = (from, to) => fs.cpSync(from, to, { recursive: true });
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const write = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); };

// A ranking reading is usable when it lists enough players; otherwise the snapshot bundled with the app is published.
function pickData(dataFile) {
  const bundled = path.join(WEB, 'simulador', 'adversarios.json');
  if (dataFile) {
    try {
      const j = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      if (Array.isArray(j.jogadores) && j.jogadores.length >= 20) return { file: dataFile, source: 'fresh', players: j.jogadores.length };
    } catch { /* fall back to the bundled snapshot */ }
  }
  const j = JSON.parse(fs.readFileSync(bundled, 'utf8'));
  return { file: bundled, source: 'bundled', players: j.jogadores.length };
}

function build({ out = path.join(ROOT, 'site', 'dist'), data = null, api = '' } = {}) {
  fs.rmSync(out, { recursive: true, force: true });
  const sim = path.join(out, 'simulador');

  // the engine, the catalogs and the sprites are used as they are
  for (const d of ['catalogo', 'js', 'sprites']) copyDir(path.join(WEB, d), path.join(sim, d));
  // the page itself
  for (const f of ['deck.css', 'passives.js', 'units.js', 'custom.js', 'edit.js', 'team-code.js', 'parallel.js', 'tutorial.js', 'brand.png']) fs.copyFileSync(path.join(WEB, 'deck', f), path.join(sim, f));
  fs.copyFileSync(path.join(ROOT, 'THIRD-PARTY-NOTICES.md'), path.join(sim, 'THIRD-PARTY-NOTICES.txt')); // the notices stay with the copied code
  // the shared translation files the page loads from /shared/ in the deck
  write(path.join(sim, 'vendor', 'i18n', 'core.js'), read(ROOT, 'src', 'i18n', 'core.js'));
  write(path.join(sim, 'vendor', 'i18n', 'areas', 'simulator.js'), read(ROOT, 'src', 'i18n', 'areas', 'simulator.js'));
  // the language of the page: ?lang=, else the saved choice, else the browser's
  const ui = must(read(ROOT, 'src', 'ui', 'i18n.js'),
    "const asked = new URLSearchParams(location.search).get('lang');",
    "const asked = new URLSearchParams(location.search).get('lang') || (function () { try { const s = localStorage.getItem('sim.lang'); if (s) return s; } catch (e) { /* storage off */ } const n = (navigator.language || 'en').toLowerCase(); return n.indexOf('pt') === 0 ? 'pt-BR' : n.indexOf('es') === 0 ? 'es' : 'en'; })();",
    'the language choice');
  write(path.join(sim, 'vendor', 'ui-i18n.js'), ui);
  // "Buy me a coffee": the deck's PIX key and QR library; the copy-and-paste code is made here, so the page needs no PIX code of its own
  write(path.join(sim, 'vendor', 'qrcode.js'), read(ROOT, 'src', 'ui', 'vendor', 'qrcode.js'));
  write(path.join(sim, 'cafe-data.js'), `window.SIM_CAFE = ${JSON.stringify({ chave: PIX_KEY, payload: brCode({ chave: PIX_KEY }) })};\n`);

  // the page logic: relative paths instead of the deck's server routes
  let app = read(WEB, 'deck', 'app.js');
  app = must(app, '../sprites/', 'sprites/', 'sprite paths');
  app = must(app, "'../js/luta-worker.js'", "'js/luta-worker.js'", 'worker paths');
  app = must(app, "'/simulador/adversarios.json'", "'adversarios.json'", 'the opponents file');
  write(path.join(sim, 'app.js'), app);

  // the HTML
  let html = read(WEB, 'deck', 'index.html');
  html = must(html, '/shared/i18n/core.js', 'vendor/i18n/core.js', 'core i18n');
  html = must(html, '<script src="/shared/i18n/areas/simulator.js"></script>', '<script src="vendor/i18n/areas/simulator.js"></script>\n<script src="web-i18n.js"></script>', 'simulator texts');
  html = must(html, '/shared/ui-i18n.js', 'vendor/ui-i18n.js', 'page i18n');
  html = must(html, '../catalogo/', 'catalogo/', 'catalog paths');
  html = must(html, '../js/', 'js/', 'engine paths');
  html = must(html, '<link rel="stylesheet" href="deck.css">', '<link rel="stylesheet" href="deck.css">\n<link rel="stylesheet" href="web.css">', 'styles');
  html = must(html, '</header>', '</header>\n<p class="webnote" data-i18n-html="sim.web.note"></p>', 'web note');
  html = must(html, '<script src="app.js"></script>', '<script src="config.js"></script>\n<script src="web-sim.js"></script>\n<script src="cafe-data.js"></script>\n<script src="vendor/qrcode.js"></script>\n<script src="web-cafe.js"></script>\n<script src="app.js"></script>\n<script src="lang-switch.js"></script>', 'page scripts');
  if (api) {
    const origin = new URL(api).origin;
    html = must(html, "connect-src 'self';", `connect-src 'self' ${origin};`, 'the proxy origin');
  }
  write(path.join(sim, 'index.html'), html);

  // web-only files
  for (const f of ['web-sim.js', 'web-cafe.js', 'web.css', 'web-i18n.js', 'lang-switch.js']) fs.copyFileSync(path.join(SITE, f), path.join(sim, f));
  write(path.join(sim, 'config.js'), api ? read(SITE, 'config.js').replace("window.SIM_API = '';", `window.SIM_API = ${JSON.stringify(api)};`) : read(SITE, 'config.js'));

  // the ranking reading
  const picked = pickData(data);
  fs.copyFileSync(picked.file, path.join(sim, 'adversarios.json'));

  // the site root sends visitors to the simulator; .nojekyll keeps GitHub Pages from reprocessing the files
  write(path.join(out, 'index.html'), '<!doctype html><meta charset="utf-8"><title>PokeIdle tools</title><link rel="icon" type="image/png" href="simulador/brand.png"><meta http-equiv="refresh" content="0; url=simulador/"><a href="simulador/">Simulator</a>\n');
  write(path.join(out, '.nojekyll'), '');
  return { out, simulator: sim, data: picked };
}

module.exports = { build, pickData };

if (require.main === module) {
  const arg = (name) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : null; };
  const r = build({ out: arg('--out') ? path.resolve(arg('--out')) : undefined, data: arg('--data') ? path.resolve(arg('--data')) : null, api: arg('--api') || '' });
  console.log(`site built in ${r.out} (ranking data: ${r.data.source}, ${r.data.players} players)`);
}
