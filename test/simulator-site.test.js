// Web version of the PvP simulator: the build output (no deck paths left, every file it points to exists) and the real page
// running in a window, served under a sub-path like GitHub Pages does.
const { app, check, finish, waitFor, literal } = require('./helpers');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { build, pickData } = require('../tools/build-sim-site');
const { brCode } = require('../src/pix');
const { PIX_KEY } = require('../src/pix-key');

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp' };
const PREFIX = '/multi-pokeidle-io';

function serve(root) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split('?')[0]);
      if (!p.startsWith(PREFIX)) { res.writeHead(404); return res.end(); }
      p = p.slice(PREFIX.length) || '/';
      if (p.endsWith('/')) p += 'index.html';
      const file = path.join(root, p);
      if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
      fs.readFile(file, (err, body) => {
        if (err) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
        res.end(body);
      });
    }).listen(0, '127.0.0.1', () => resolve(server));
  });
}

app.whenReady().then(async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-site-'));
  const result = build({ out });
  const sim = result.simulator;

  // ---- the build output ----
  const html = fs.readFileSync(path.join(sim, 'index.html'), 'utf8');
  const app_ = fs.readFileSync(path.join(sim, 'app.js'), 'utf8');
  check(!/(src|href)="\//.test(html) && !html.includes('../'), 'the page has no absolute or parent paths (it must work under /multi-pokeidle-io/simulador/)');
  const code = app_.replace(/^\s*\/\/.*$/gm, ''); // the header comment still names the deck's route
  check(!code.includes('/simulador/adversarios.json') && !code.includes('../sprites/') && !code.includes('../js/') && code.includes("fetch('adversarios.json'"), 'the page logic uses relative paths for data, sprites and workers');
  const refs = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map((m) => m[1]).filter((r) => !r.startsWith('http'));
  check(refs.length > 10 && refs.every((r) => fs.existsSync(path.join(sim, r))), `every file the page loads exists (${refs.length} references)`);
  check(fs.existsSync(path.join(sim, 'custom.js')) && html.includes('src="custom.js"'), 'the web build ships the custom Pokémon sheet reader and the page loads it');
  check(fs.existsSync(path.join(sim, 'team-code.js')) && html.includes('src="team-code.js"'), 'the web build ships the team code reader and the page loads it');
  check(fs.existsSync(path.join(sim, 'refresh.js')) && html.includes('src="refresh.js"'), 'the web build ships the update-time module');
  check(fs.existsSync(path.join(sim, 'edit.js')) && html.includes('src="edit.js"') && html.indexOf('src="edit.js"') < html.indexOf('src="app.js"'), 'the web build ships the edit module, and the page loads it before its logic');
  check(fs.existsSync(path.join(sim, 'parallel.js')) && html.includes('src="parallel.js"'), 'the web build ships the parallel fights module and the page loads it');
  check(html.indexOf('web-sim.js') < html.indexOf('src="app.js"'), 'the browser bridge loads before the page logic');
  check(/<span class="beta"/.test(html) && /<title[^>]*>[^<]*BETA/.test(html), 'the web page is marked as beta in its header and its tab title');
  check(/MIT License/.test(fs.readFileSync(path.join(out, 'simulador', 'THIRD-PARTY-NOTICES.txt'), 'utf8')) && fs.existsSync(path.join(out, 'simulador', 'brand.png')), 'the published page carries the MIT notice of the copied code and the project brand');
  check(/<link rel="icon"[^>]*href="brand\.png"/.test(html) && /<link rel="icon"[^>]*href="simulador\/brand\.png"/.test(fs.readFileSync(path.join(out, 'index.html'), 'utf8')), 'the page and the site root declare the tab icon');
  check(fs.existsSync(path.join(out, '.nojekyll')) && fs.readFileSync(path.join(out, 'index.html'), 'utf8').includes('simulador/'), 'the site root sends visitors to the simulator');
  check(result.data.source === 'bundled' && result.data.players >= 20, 'without fresh data the bundled snapshot is published');

  // fresh data is used only when it lists enough players
  const fresh = path.join(out, 'fresh.json');
  fs.writeFileSync(fresh, JSON.stringify({ lidoEm: new Date().toISOString(), jogadores: Array.from({ length: 30 }, (_, i) => ({ posicao: i + 1, nick: 'P' + i, pontos: 1, time: [] })) }));
  check(pickData(fresh).source === 'fresh', 'a reading with enough players is published');
  fs.writeFileSync(fresh, JSON.stringify({ jogadores: [{ nick: 'x' }] }));
  check(pickData(fresh).source === 'bundled', 'a reading with almost nothing is ignored');
  check(pickData(path.join(out, 'missing.json')).source === 'bundled', 'a missing reading falls back to the snapshot');
  const withApi = build({ out: path.join(out, 'api'), api: 'https://proxy.example.com/x' });
  check(fs.readFileSync(path.join(withApi.simulator, 'index.html'), 'utf8').match(/connect-src 'self' https:\/\/proxy\.example\.com;/) !== null && /proxy\.example\.com/.test(fs.readFileSync(path.join(withApi.simulator, 'config.js'), 'utf8')), 'an API proxy is allowed by the page policy and set in config.js');

  // ---- the page running ----
  const server = await serve(out);
  const { BrowserWindow } = require('electron');
  const win = new BrowserWindow({ show: false, width: 1400, height: 900 });
  const errors = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 3) errors.push(e.message); });
  const ev = (code) => win.webContents.executeJavaScript(code);
  // Electron's network service sometimes crashes while the first page of a run loads (ERR_FAILED); a second try is enough
  const pageUrl = `http://127.0.0.1:${server.address().port}${PREFIX}/simulador/`;
  for (let attempt = 1; ; attempt++) {
    try { await win.loadURL(pageUrl); break; } catch (err) { if (attempt >= 3) throw err; await new Promise((r) => setTimeout(r, 800)); }
  }
  check(await waitFor(() => ev('!!window.sim && document.querySelectorAll("#board .cell").length > 20'), 10000), 'the page loads under the sub-path with the board drawn');
  check((await ev('document.querySelectorAll("#langs button[data-lang]").length')) === 3, 'the three language flags are there');
  check((await ev('document.getElementById("cafe-btn").hidden')) === false, 'the Cafézin button is shown on the web page');
  await ev('document.getElementById("cafe-btn").click()');
  check(await waitFor(() => ev('!!document.querySelector("dialog.cafedlg[open]")'), 4000), 'the Cafézin button opens the PIX dialog');
  check((await ev('document.querySelector(".cafedlg .cafe-qr img").src.startsWith("data:image/")')) === true, 'the dialog draws the PIX QR code');
  check((await ev('document.querySelector(".cafedlg .cafe-key").textContent')) === PIX_KEY && (await ev('window.SIM_CAFE.payload')) === brCode({ chave: PIX_KEY }), 'the dialog shows the same PIX key and copy-and-paste code as the deck');
  check((await ev('document.querySelector(".cafedlg h2").textContent')).length > 3, 'the dialog has its translated title');
  await ev('document.querySelector(".cafedlg .cafe-close").click()');
  check((await ev('!document.querySelector("dialog.cafedlg[open]")')) === true, 'the dialog closes');
  check(await ev('getComputedStyle(document.getElementById("opp-read")).display === "none" && getComputedStyle(document.getElementById("paste-btn")).display === "none"'), 'the controls that need the game (exact reading, paste a fight) are hidden');
  check(await ev('window.sim.readExact("x").then((r) => r.status === "offline")'), 'an exact reading is never available in a browser');
  check(await ev('window.sim.lookup("zzz-not-a-player").then((r) => !r.ok && r.error === "outside")'), 'a player outside the published reading is reported as outside the top 1000, not as unknown');
  check(await ev('window.sim.canReadExact === false'), 'the web bridge says it cannot read exact teams');
  await ev('document.getElementById("mine-nick").value = "zzz-not-a-player"; document.getElementById("mine-form").requestSubmit()');
  check(await waitFor(() => ev('fetch("adversarios.json").then((r) => r.json()).then((j) => document.getElementById("mine-msg").textContent === t("sim.ui.outside", { n: j.jogadores.length.toLocaleString(window.lang) }) && !/\{n\}/.test(document.getElementById("mine-msg").textContent))'), 4000), 'the page explains that only the top of the list is available instead of saying the tracker has no match');
  check(await ev('window.sim.lookup("").then((r) => !r.ok && r.error === "nick")'), 'an empty nick is rejected');
  const first = await ev('fetch("adversarios.json").then((r) => r.json()).then((j) => j.jogadores[0].nick)');
  check(await ev(`window.sim.lookup(${literal(first.toLowerCase())}).then((r) => r.ok && r.source === "estimated" && r.entries.length > 0 && r.nick === ${literal(first)})`), 'a player of the reading is found whatever the letter case');

  // the whole flow: load a team, pick an opponent, simulate
  await ev(`document.getElementById("mine-nick").value = ${literal(first)}; document.getElementById("mine-form").requestSubmit()`);
  check(await waitFor(() => ev('document.querySelectorAll("#mine-team .pk, #mine-team > *").length >= 3'), 8000), 'a team loads from the published reading');
  check(await ev('!document.getElementById("step-opp").classList.contains("locked") && document.getElementById("step-result").classList.contains("locked")'), 'the steps open in order');
  await ev('document.getElementById("opp-search").click()');
  await ev('document.querySelectorAll("#opp-list li")[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
  check(await waitFor(() => ev('!document.getElementById("step-result").classList.contains("locked")'), 5000), 'picking an opponent opens the result');
  await ev('document.getElementById("simulate").click()');
  check(await waitFor(() => ev('!document.getElementById("out").hidden'), 60000), 'the simulation runs in the browser worker and shows a result');
  check(await ev('[...document.querySelectorAll("#mine-team img")].every((i) => i.complete && i.naturalWidth > 0)'), 'the sprites load from the site');
  check(errors.length === 0, `no console errors (${errors.slice(0, 2).join(' | ')})`);

  server.close();
  win.destroy();
  fs.rmSync(out, { recursive: true, force: true });
  finish();
});
