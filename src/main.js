const fs = require('fs');
const path = require('path');
const { createLives } = require('./lives');
const { createToolbars } = require('./toolbar');
const { createToasts } = require('./toasts');
const { createIdleHub } = require('./idlehub');
const { createGoogleLogin, sites: GOOGLE_SITES } = require('./google-login');
const googleLogin = createGoogleLogin();
const { createUpdater } = require('./updates');
const { createReduceMotion } = require('./reduce-motion');
const { createUltra } = require('./ultra');
const { createRamBar } = require('./ram');
const { createPower } = require('./power');
const { createCaptureWatch } = require('./capture-watch');
const { createSettings } = require('./settings');
const { createCafe } = require('./cafe'); // "pague-me um café" (PIX)
const { createSimulator } = require('./simulator'); // PvP simulator window
const { createEnergy } = require('./energy'); // power usage estimate and history
const { createNotifier } = require('./notifier'); // phone notifications (ntfy, Telegram, Discord)
const { createGameEvents } = require('./notifier-events'); // shiny and capture events for the notifier
const { createWatch } = require('./notifier-watch'); // account, supplies, level, energy and daily report for the notifier
const { createDiscord } = require('./discord'); // Discord de cada conta (login, convite e tag IDLE)
const { createConvite } = require('./convite'); // convite do Discord do jogo + tag IDLE
const { createChromeExt } = require('./chrome-ext');
const { createGamePatch } = require('./game-patch');
const { createMapRecovery } = require('./map-recovery'); // reloads an account whose map files failed to load
const { createMemoryLog } = require('./memory-log'); // memory history per account
const { createLicense } = require('./license'); // licença por máquina (src/license.js)
const { carregarExtras } = require('./extras'); // módulos adicionais, opcionais (src/extras.js)
const { app, BaseWindow, BrowserWindow, WebContentsView, dialog, ipcMain, nativeImage, safeStorage, screen, session, shell } = require('electron');
const { createPoints } = require('./points');
const i18n = require('./i18n');
const { t } = i18n;
const accountNames = require('./account-names');

// Evita o Chromium tratar views como "ocultas/oclusas" (afeta captcha e timers do jogo)
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

const MAX_ACCOUNTS = 4;
const DEFAULT_ACCOUNTS = 2; // quantas contas abrem por padrão (alterne com Ctrl+Shift+0)
const MAX_COLS = 2;

// Remove "Electron/x" e o nome do app do User-Agent: sites com captcha/anti-bot
// costumam recusar clientes que se identificam como Electron.
app.userAgentFallback = app.userAgentFallback
  .replace(/\s*Electron\/\S+/, '')
  .replace(/\s*multi-pokeidle-io\/\S+/, '');

let logWin = null;
const logBuffer = [];

function sendLog(entry) {
  const m = /^conta(d+)$/.exec(entry.acc ?? ''); // o registro mostra o nome da conta (o campo acc continua com o id)
  if (m && !entry.accLabel) entry = { ...entry, accLabel: accountNames.label(Number(m[1])) };
  entry.t = new Date().toLocaleTimeString(i18n.getLang());
  logBuffer.push(entry);
  if (logBuffer.length > 2000) logBuffer.shift();
  if (logWin && !logWin.isDestroyed()) logWin.webContents.send('log', entry);
}

// Shows the toast and also sends the same event to the player's phone (when they set that up)
const notifyAs = (type, accept = () => true) => (n) => {
  toastsCtl?.show(n);
  if (accept(n)) notifierCtl?.emit({ type, title: n.title, text: n.text });
};

const mapRecovery = createMapRecovery({ sendLog, notify: (n) => toastsCtl?.show(n) });

function toggleLogWindow() {
  if (logWin && !logWin.isDestroyed()) {
    if (logWin.isVisible()) logWin.hide();
    else logWin.show();
    return;
  }
  logWin = new BrowserWindow({
    width: 1100,
    height: 600,
    title: t('app.log.time'),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload', 'logs.js') },
  });
  i18n.loadPage(logWin.webContents, path.join(__dirname, 'ui', 'logs.html'));
  logWin.webContents.on('did-finish-load', () => {
    logBuffer.forEach((e) => logWin.webContents.send('log', e));
  });
}

function attachLogging(id, view) {
  const acc = `conta${id}`;
  const wc = view.webContents;

  wc.on('console-message', (_e, level, message, line, sourceId) => {
    const lv = ['verbose', 'info', 'warn', 'error'][level] || 'info';
    sendLog({ acc, kind: 'console', level: lv, text: `${message}  (${sourceId}:${line})` });
  });
  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    sendLog({ acc, kind: 'load', level: 'error', text: t('app.log.load.fail', { what: isMainFrame ? t('app.log.load.page') : t('app.log.load.frame'), desc, code, url }) });
  });
  wc.on('render-process-gone', (_e, d) => {
    sendLog({ acc, kind: 'load', level: 'error', text: t('app.log.gone', { reason: d.reason }) });
  });
  wc.on('did-navigate', (_e, url, code) => {
    sendLog({ acc, kind: 'load', level: 'info', text: t('app.log.nav', { url, code }) });
  });

  mapRecovery.attach(id, wc);

  const ses = wc.session;
  // a sessão da conta também abre páginas da Twitch/Kick (lives): só entram no log os pedidos da página do jogo
  ses.webRequest.onCompleted((d) => {
    if (d.webContentsId !== wc.id) return;
    mapRecovery.onCompleted(id, d);
    const bad = d.statusCode >= 400;
    sendLog({ acc, kind: 'net', level: bad ? 'error' : 'info', text: `${d.method} ${d.statusCode} [${d.resourceType}] ${d.url}` });
  });
  ses.webRequest.onErrorOccurred((d) => {
    if (d.webContentsId !== wc.id) return;
    mapRecovery.onError(id, d);
    sendLog({ acc, kind: 'net', level: 'error', text: `${d.method} FALHOU: ${d.error} [${d.resourceType}] ${d.url}` });
  });
}

// ---- Ordem das contas na grade (persistida) ----
// Cada conta tem um id fixo (1..N) que define sua sessão/cookies. A posição na grade pode mudar.
const orderFile = () => path.join(app.getPath('userData'), 'order.json');
const configFile = () => path.join(app.getPath('userData'), 'config.json');

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(configFile(), 'utf8')) || {};
  } catch {
    return {};
  }
}

function saveConfig(patch) {
  try {
    fs.writeFileSync(configFile(), JSON.stringify({ ...loadConfig(), ...patch }, null, 2));
  } catch (err) {
    console.error('não foi possível salvar a configuração:', err);
  }
}

function loadAccountCount() {
  const n = loadConfig().accounts;
  return Number.isInteger(n) && n >= 1 && n <= MAX_ACCOUNTS ? n : DEFAULT_ACCOUNTS;
}

function saveAccountCount(n) {
  saveConfig({ accounts: n });
}

// Reduzir animações (ligado por padrão; alternado pelo botão da barra do app)
const motion = createReduceMotion({
  read: () => loadConfig().reduceMotion,
  write: (on) => saveConfig({ reduceMotion: on }),
});

// Zoom e som por conta (persistidos): { [id]: { zooms: { [modo]: fator }, muted } }.
// O zoom vale por modo de exibição: em foco volta a 100%; na grade de 4 contas o padrão é 60%.
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 3;
const ZOOM_STEP = 0.1;
const ZOOM_DEFAULTS = { focus: 1, grid4: 0.6, grid: 1 };
const viewMode = () => (focused !== null ? 'focus' : slots.length >= MAX_ACCOUNTS ? 'grid4' : 'grid');
const slotPrefs = (id) => ({ muted: false, ...(loadConfig().view?.[id] ?? {}) });
const slotZoom = (id) => slotPrefs(id).zooms?.[viewMode()] ?? ZOOM_DEFAULTS[viewMode()];
function saveSlotPrefs(id, patch) {
  const view = loadConfig().view ?? {};
  saveConfig({ view: { ...view, [id]: { ...slotPrefs(id), ...patch } } });
}
function setSlotZoom(id, factor) {
  const slot = slots.find((s) => s.id === id);
  if (!slot) return;
  const z = Math.round(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, factor)) * 100) / 100;
  slot.view.webContents.setZoomFactor(z);
  saveSlotPrefs(id, { zooms: { ...slotPrefs(id).zooms, [viewMode()]: z } });
}
function applyZooms() {
  for (const { id, view } of liveSlots()) if (!view.webContents.isDestroyed()) view.webContents.setZoomFactor(slotZoom(id));
}
function setSlotMuted(id, muted) {
  const slot = slots.find((s) => s.id === id);
  if (!slot) return;
  slot.view.webContents.setAudioMuted(muted);
  saveSlotPrefs(id, { muted });
}

// Ids das contas ativas (1..count) na ordem salva; ids sem posição salva vão para o fim.
function loadOrder(count) {
  let saved = [];
  try {
    const raw = JSON.parse(fs.readFileSync(orderFile(), 'utf8'));
    if (Array.isArray(raw)) saved = raw;
  } catch {}
  const ids = saved.filter((id, i) => Number.isInteger(id) && id >= 1 && id <= count && saved.indexOf(id) === i);
  for (let id = 1; id <= count; id++) if (!ids.includes(id)) ids.push(id);
  return ids;
}

function saveOrder() {
  try {
    fs.writeFileSync(orderFile(), JSON.stringify(slots.map((s) => s.id)));
  } catch (err) {
    console.error('não foi possível salvar a ordem:', err);
  }
}

// null = grade com todas; 0..N-1 = só a conta dessa posição, em tela cheia
let focused = null;
let mainWin = null;
const slots = []; // [{ id, view }] na ordem da grade; view = a do jogo (ligada) ou a página de desligada
// Contas ligadas (com o jogo carregado): para o que mexe no jogo (zoom, F5, extensões, lives)
const liveSlots = () => slots.filter((s) => !power.isOff(s.id));
// Liga/desliga por conta (src/power.js); a troca de view é feita em setAccountPower
const power = createPower({
  loadConfig,
  saveConfig,
  shortcut: (id) => makeShortcutHandler(id),
  setPower: (id, on) => setAccountPower(id, on),
});

// ---- Ajuda (sobreposição) ----
// View própria, por cima das contas e isolada das páginas do jogo (o site não enxerga nem altera).
let livesCtl = null; // gerenciador de lives: resgate automático dos pontos por conta (src/lives)
let idlehub = null; // voto no IdleHub (botão 🗳 de cada conta)
let pointsCtl = null; // painel de pontos Twitch/Kick, para resgatar à mão (src/points)
let toastsCtl = null; // avisos no canto superior direito
let updater = null; // aviso de versão nova (só em pacote de Release)
let ultraCtl = null; // Modo ULTRA do jogo em todas as contas (ver src/ultra.js)
let ramCtl = null; // barra de RAM no rodapé (src/ram.js)
let gamePatch = null; // marca a arte dos pokémon para o atalho da /hunt (src/game-patch.js)
let license = null; // licença por máquina (src/license.js), lida antes de carregar os módulos
let chromeExt = null; // extensões do Chromium por conta (src/chrome-ext.js)
let cafeCtl = null; // janela do PIX (src/cafe.js)
let simulatorCtl = null; // PvP simulator window (src/simulator.js)
let energyCtl = null; // power usage monitor (src/energy.js)
let notifierCtl = null; // phone notifications (src/notifier.js)
let notifierWatch = null; // its account and routine watchers (src/notifier-watch.js)
let discordCtl = null; // Discord por conta (src/discord.js)
let conviteCtl = null; // janela de convite do Discord (src/convite.js)
let settingsCtl = null; // modal de Configurações (src/settings.js)
let captureCtl = null; // vigia de captura (src/capture-watch.js)

// Ganchos para os módulos adicionais (ver montarHost). Ficam aqui porque o carregamento acontece antes da janela.
const extrasRows = []; // linhas de Configurações deles
const extrasToggles = {}; // alternâncias dessas linhas (nome -> função)
const pageHooks = []; // (contaId, view) no dom-ready de cada conta
const capturePendentes = []; // ganchos do vigia, entregues quando ele for criado (em createWindow)

// Versão do Release que gerou este pacote (o workflow grava release-info.json); nula em desenvolvimento/build local
// Pacote sem release-info.json (build local de `npm run dist`) usa a versão do package.json, para o aviso também funcionar nele.
function releaseVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'release-info.json'), 'utf8')).version ?? null;
  } catch {
    return app.isPackaged && !process.env.PKMULTI_TEST ? app.getVersion() : null;
  }
}
let tbs = null; // barras de botões (uma por conta + a do app)
let helpView = null;
let helpOpen = false;

function createHelpView() {
  helpView = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, 'preload', 'help.js') },
  });
  helpView.setBackgroundColor('#00000000');
  helpView.setVisible(false);
  mainWin.contentView.addChildView(helpView);
  i18n.loadPage(helpView.webContents, path.join(__dirname, 'ui', 'help.html'));
  helpView.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && (input.code === 'F1' || input.code === 'Escape')) {
      event.preventDefault();
      toggleHelp(false);
    }
  });
  ipcMain.on('help:close', () => toggleHelp(false));
}

function toggleHelp(show = !helpOpen) {
  helpOpen = show;
  if (show) {
    mainWin.contentView.addChildView(helpView); // re-adicionar move para o topo
    helpView.setVisible(true);
    layout();
    helpView.webContents.focus();
  } else {
    helpView.setVisible(false);
    const target = slots[focused ?? 0];
    if (target) target.view.webContents.focus();
  }
}

let lastMode = null;
function layout() {
  if (!mainWin) return;
  if (lastMode !== viewMode()) {
    lastMode = viewMode();
    applyZooms();
  }
  const { width, height: fullH } = mainWin.getContentBounds();
  const top = tbs ? tbs.appBarH : 0;
  const ramH = ramCtl ? ramCtl.height() : 0; // o rodapé da barra de RAM sai da área das contas
  const panelH = pointsCtl?.panelHeight(fullH - ramH) ?? 0; // painel de pontos aberto ocupa a parte de baixo, acima da barra de RAM
  const height = fullH - top - ramH - panelH;
  if (helpView) helpView.setBounds({ x: 0, y: 0, width, height: fullH });
  tbs?.placeApp(width);
  toastsCtl?.place(width, fullH);
  ramCtl?.place(width, fullH);
  pointsCtl?.place(width, fullH - ramH);
  const barH = tbs ? tbs.slotBarH : 0;
  // cada conta ganha uma barra de botões no topo do quadrante; a página do jogo ocupa o resto
  const put = ({ id, view }, x, y, w, h, visible) => {
    view.setVisible(visible);
    tbs?.placeSlot(id, { x, y, width: w }, visible);
    if (visible) view.setBounds({ x, y: y + barH, width: w, height: Math.max(0, h - barH) });
  };
  const COLS = Math.max(1, Math.min(MAX_COLS, slots.length));
  const ROWS = Math.max(1, Math.ceil(slots.length / COLS));
  const w = Math.floor(width / COLS);
  const h = Math.floor(height / ROWS);
  slots.forEach((slot, i) => {
    if (focused !== null) {
      put(slot, 0, top, width, height, i === focused);
      return;
    }
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    // a última coluna/linha absorve o resto dos pixels
    put(slot, col * w, top + row * h, col === COLS - 1 ? width - col * w : w, row === ROWS - 1 ? height - row * h : h, true);
  });
}

// Ícone da janela (barra de tarefas): o Charizard shiny ocioso, em pixel art. O executável e o instalador usam o
// mesmo desenho (assets/icon.ico).
const appIcon = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'icons', 'app.png'));

function updateTitle() {
  mainWin.setTitle(
    focused === null ? t('app.title') : t('app.title.focus', { account: accountNames.label(slots[focused].id), pos: focused + 1 })
  );
}

function setFocus(index) {
  focused = index;
  saveConfig({ focusedId: index === null ? null : slots[index].id });
  layout();
  if (index !== null) slots[index].view.webContents.focus();
  updateTitle();
}

// Move a conta da posição `from` para a vizinha (dir = -1 esquerda/antes, +1 direita/depois)
function moveSlot(from, dir) {
  const to = from + dir;
  if (to < 0 || to >= slots.length) return;
  [slots[from], slots[to]] = [slots[to], slots[from]];
  if (focused === from) focused = to;
  else if (focused === to) focused = from;
  saveOrder();
  layout();
  slots[to].view.webContents.focus();
  updateTitle();
}

async function resetAccount(index) {
  const { id, view } = slots[index];
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    buttons: [t('app.reset.cancel'), t('app.reset.ok')],
    defaultId: 0,
    cancelId: 0,
    title: t('app.reset.title'),
    message: t('app.reset.message', { account: accountNames.label(id), pos: index + 1 }),
    detail: t('app.reset.detail'),
  });
  if (response !== 1) return;
  // a sessão é a da partição da conta (a página de desligada não tem uma própria)
  const ses = session.fromPartition(`persist:conta${id}`);
  await ses.clearStorageData();
  await ses.clearCache();
  await ses.clearAuthCache();
  if (!power.isOff(id) && !view.webContents.isDestroyed()) view.webContents.loadURL(URL);
}

const URL = ['https://pokeidle.io/', '?r', 'ef=', 'Z5TU3', 'TS'].join('');

// ---- Módulos de função do app ----
// Os módulos listados abaixo (src/) são carregados com
// acesso às contas abertas. Contrato:
//   `module.exports = ({ getSlots, sendLog, notify }) => ({ onShortcut?, onSlotCreated?, onSlotRemoved?, features?, ready? })`
// `features()` devolve [{ id, label, title, isOn(contaId), set(contaId, on), settings?() }]: viram botões
// liga/desliga na barra de cada conta (ver toolbar.js).
// `onSlotCreated(id, view)` roda antes de a conta carregar a página (dá para registrar preloads).
const APP_EXTENSIONS = ['./sniper.js', './autocatch.js'];
const exts = [];
function loadExtensions() {
  chromeExt = createChromeExt({
    maxAccounts: MAX_ACCOUNTS,
    config: { get: () => loadConfig().chromeExtOff, set: (v) => saveConfig({ chromeExtOff: v }) },
    getSlots: () => liveSlots(),
    sendLog,
  });
  gamePatch = createGamePatch({ isWanted: (id) => chromeExt.isEnabled('hunt', id), sendLog });
  for (const file of APP_EXTENSIONS) {
    try {
      const ext = require(file)({
        getSlots: () => liveSlots(),
        sendLog,
        notify: (n) => toastsCtl?.show(n),
        chromeExt,
      });
      exts.push(ext);
    } catch (err) {
      if (err.code !== 'MODULE_NOT_FOUND' || !String(err.message).includes(file.slice(3))) console.error(`falha ao carregar ${file}:`, err);
    }
  }
  // Auto-reposição (🛒): à parte, para um erro nela não derrubar as demais extensões
  try {
    exts.push(require('./restock')({ getSlots: () => slots, sendLog, onProblem: (p) => notifierWatch?.problem(p) }));
  } catch (err) {
    console.error('falha ao carregar a auto-reposição:', err);
  }
  // Auto-incubator (🥚), on by default: also separate, for the same reason
  try {
    exts.push(require('./incubator')({ getSlots: () => slots, sendLog }));
  } catch (err) {
    console.error('failed to load the auto-incubator:', err);
  }
  // Market repricer (📉): also separate, so an error in it cannot bring down the other extensions
  try {
    exts.push(require('./repricer')({ getSlots: () => slots, sendLog, onProblem: (p) => notifierWatch?.problem(p) }));
  } catch (err) {
    console.error('failed to load the market repricer:', err);
  }
  // PvP simulator (⚔): also separate; it keeps the exact opponent teams read from the game's profiles
  try {
    simulatorCtl = createSimulator({ getSlots: () => liveSlots(), sendLog, openCafe: () => cafeCtl?.show(), setLang: (code) => setLanguage(code), getAccountNick: (id) => accountNames.get(id) });
    exts.push(simulatorCtl);
  } catch (err) {
    console.error('failed to load the PvP simulator:', err);
  }
  // Módulos adicionais (pasta ignorada pelo git; sem ela, nada é carregado)
  exts.push(...carregarExtras(montarHost()));
}

// O que os módulos adicionais recebem (contrato em src/_x/index.js). Não dá acesso a nada além disso.
function montarHost() {
  return {
    license,
    getSlots: () => liveSlots(),
    allSlots: () => slots,
    sendLog,
    notify: (n) => toastsCtl?.show(n),
    label: (id) => accountNames.label(id),
    timers: !process.env.PKMULTI_TEST,
    mainWin: () => mainWin,
    config: { get: (chave) => loadConfig()[chave], set: (chave, valor) => saveConfig({ [chave]: valor }) },
    chromeExt,
    notifier: { emit: (ev) => notifierCtl?.emit(ev) }, // phone notifications: { type: 'shiny' | 'capture' | 'sale' | ..., acc, title, text }
    capture: { add: (l) => (captureCtl ? captureCtl.addListener(l) : capturePendentes.push(l)) },
    gamePatch: { addPatch: (fn) => gamePatch?.addPatch(fn) },
    pageHooks: { add: (fn) => pageHooks.push(fn) },
    settings: {
      addRow(row) {
        extrasRows.push(row);
        extrasToggles[row.id] = row.toggle;
      },
    },
  };
}

// Atalhos locais (só valem com o app em foco). Usa input.code para independer do layout/Shift.
//   Ctrl+1..4          foca a conta da posição
//   Ctrl+0             volta à grade
//   Ctrl+L             mostra/esconde logs
//   Ctrl+T             abre a configuração das lives (o mesmo que o botão Lives da barra superior)
//   F5 / Ctrl+F5 / Ctrl+Shift+F5   recarrega / ignora o cache / todas as contas
//   Ctrl+Shift+1..4    reseta a sessão da conta da posição (com confirmação)
//   Ctrl+Alt+←/→       move a conta atual na grade (a em foco, ou a que tem o teclado)
//   Ctrl+Shift+0 ou Ctrl+Alt+Shift+0   alterna entre 2 e 4 contas na janela
//   Ctrl+M             mostra/esconde a barra de RAM do rodapé
function makeShortcutHandler(id) {
  return (event, input) => {
    if (input.type === 'keyDown' && input.code === 'F1') {
      event.preventDefault();
      toggleHelp();
      return;
    }
    if (input.type === 'keyDown' && input.code === 'F11') {
      event.preventDefault();
      mainWin.setFullScreen(!mainWin.isFullScreen());
      return;
    }
    if (input.type === 'keyDown' && input.code === 'F5') {
      // F5 não recarrega sozinho (não há menu). F5 = recarrega a conta com o teclado;
      // Ctrl+F5 = ignora o cache; Ctrl+Shift+F5 = todas as contas, ignorando o cache.
      event.preventDefault();
      // contas desligadas não recarregam (não têm jogo); só a de foco do teclado conta, se estiver ligada
      const targets = input.control && input.shift ? liveSlots().map((s) => s.view) : power.isOff(id) ? [] : [slots.find((s) => s.id === id).view];
      for (const v of targets) {
        if (input.control) v.webContents.session.clearCache().then(() => v.webContents.reloadIgnoringCache());
        else v.webContents.reload();
      }
      return;
    }
    if (input.type !== 'keyDown' || !input.control) return;
    if (exts.some((x) => x.onShortcut?.(event, input))) return;
    if (ultraCtl?.onKey(event, input)) return; // Ctrl+U
    const digit = /^Digit([0-9])$/.exec(input.code);
    const n = digit ? Number(digit[1]) : null;
    const pos = slots.findIndex((s) => s.id === id);
    const total = slots.length;

    // Ctrl+Shift+0 pode ser capturado pelo Windows (troca de idioma); Ctrl+Alt+Shift+0 é o reserva
    if (input.shift && n === 0) {
      event.preventDefault();
      setAccountCount(total >= MAX_ACCOUNTS ? 2 : MAX_ACCOUNTS);
    } else if (input.alt && !input.shift && (input.code === 'ArrowLeft' || input.code === 'ArrowRight')) {
      event.preventDefault();
      moveSlot(pos, input.code === 'ArrowLeft' ? -1 : 1);
    } else if (!input.alt && input.shift && n >= 1 && n <= total) {
      event.preventDefault();
      resetAccount(n - 1);
    } else if (!input.alt && !input.shift && n >= 1 && n <= total) {
      event.preventDefault();
      // mesmo atalho de novo (já em foco nessa conta) volta à grade
      setFocus(focused === n - 1 ? null : n - 1);
    } else if (!input.alt && !input.shift && n === 0) {
      event.preventDefault();
      setFocus(null);
    } else if (!input.alt && !input.shift && input.code === 'KeyL') {
      event.preventDefault();
      toggleLogWindow();
    } else if (!input.alt && !input.shift && input.code === 'KeyT') {
      event.preventDefault();
      livesCtl?.showConfig();
    } else if (!input.alt && !input.shift && input.code === 'KeyM') {
      event.preventDefault();
      ramCtl?.toggle();
    }
  };
}

// Endereços de login de vincular a Kick/Twitch (OAuth) que o jogo abre
const isLinkLogin = (url) => /^https:\/\/(id\.kick\.com|kick\.com\/(oauth|auth)|id\.twitch\.tv|(www\.)?twitch\.tv\/(login|oauth))/i.test(String(url));

// View do jogo de uma conta (ainda não adicionada à janela nem carregada)
function buildGameView(id) {
  // "persist:" mantém cookies/localStorage em disco, separados por conta
  const view = new WebContentsView({
    webPreferences: {
      partition: `persist:conta${id}`,
      preload: path.join(__dirname, 'preload', 'lives.js'), // só lê as lives que o jogo já informa
      backgroundThrottling: false, // idle game: não pausar views sem foco
    },
  });
  const google = googleLogin.attach(view.webContents, GOOGLE_SITES.game); // login com Google pelo Chrome/Edge instalado
  view.webContents.setWindowOpenHandler(({ url }) => {
    if (google.intercept(url)) return { action: 'deny' };
    if (idlehub?.handleLink(id, url)) return { action: 'deny' }; // o "votar" do jogo abre a janela de voto
    // Vincular a Kick/Twitch no jogo: o login tem que ser o da sessão desta conta. No navegador padrão entraria o login de
    // outra conta (o que esse navegador já tem aberto), então abre numa janela do app, na sessão da conta.
    if (isLinkLogin(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520, height: 760, autoHideMenuBar: true, title: t('app.link.title', { account: accountNames.label(id) }),
          webPreferences: { partition: `persist:conta${id}` },
        },
      };
    }
    // links/popups abrem no navegador padrão do sistema (nova aba)
    if (/^(https?|mailto):/i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  view.webContents.on('did-create-window', (popup) => {
    // Voltou ao jogo (a vinculação terminou): fecha a janela e recarrega o jogo para ele ler o vínculo novo.
    popup.webContents.on('did-navigate', (_e, u) => {
      if (!/^https:\/\/([a-z0-9-]+\.)*pokeidle\.io(\/|$)/i.test(u)) return;
      setTimeout(() => { if (!popup.isDestroyed()) popup.close(); if (!view.webContents.isDestroyed()) view.webContents.reload(); }, 1500);
    });
  });
  attachLogging(id, view);
  accountNames.attach(id, view); // lê o nome do jogador ao carregar a conta
  gamePatch?.attach(id, view); // antes de carregar: serve o app.js do jogo com a marcação da arte
  ultraCtl?.attach(id, view);
  captureCtl?.attach(id, view); // antes de carregar: pega o `welcome` do jogo (contagem de captura)
  view.webContents.on('dom-ready', () => pageHooks.forEach((f) => { try { f(id, view); } catch (err) { console.error('gancho de página falhou:', err); } }));
  // o zoom é reaplicado a cada carga (a navegação pode zerá-lo)
  view.webContents.setAudioMuted(slotPrefs(id).muted);
  view.webContents.on('did-finish-load', () => view.webContents.setZoomFactor(slotZoom(id)));
  view.webContents.on('before-input-event', makeShortcutHandler(id));
  exts.forEach((x) => x.onSlotCreated?.(id, view));
  motion.attach(view);
  return view;
}

function createSlot(id) {
  const off = power.isOff(id);
  const view = off ? power.placeholder(id) : buildGameView(id);
  mainWin.contentView.addChildView(view);
  tbs?.addSlot(id);
  if (!off) {
    power.markRunning(id);
    view.webContents.loadURL(URL);
  }
  slots.push({ id, view });
}

// Liga ou desliga uma conta. Desligar destrói o jogo dela (libera CPU e memória); ligar cria o jogo de novo e
// recarrega a página. A entrada em `slots` continua a mesma, então grade, ordem e foco não mudam.
function setAccountPower(id, on) {
  const idx = slots.findIndex((s) => s.id === id);
  if (idx < 0 || power.isOff(id) === !on) return; // já está nesse estado
  const slot = slots[idx];
  if (!on) exts.forEach((x) => x.onSlotRemoved?.(id));
  mainWin.contentView.removeChildView(slot.view);
  slot.view.webContents.close();
  power.setOff(id, !on);
  slot.view = on ? buildGameView(id) : power.placeholder(id);
  mainWin.contentView.addChildView(slot.view);
  if (on) {
    power.markRunning(id);
    slot.view.webContents.loadURL(URL);
  }
  // o avisos e a ajuda continuam por cima, como em setAccountCount
  toastsCtl?.raise();
  if (helpOpen) mainWin.contentView.addChildView(helpView);
  if (focused === idx) slot.view.webContents.focus();
  layout();
  tbs?.push();
}

// Ajusta quantas contas ficam abertas (1..MAX). Remover uma conta só fecha o quadrante:
// a sessão (cookies/login) fica salva e volta ao reabrir.
function setAccountCount(count) {
  count = Math.max(1, Math.min(MAX_ACCOUNTS, count));
  for (let i = slots.length - 1; i >= 0; i--) {
    if (slots[i].id > count) {
      const { id, view } = slots[i];
      if (!power.isOff(id)) exts.forEach((x) => x.onSlotRemoved?.(id));
      tbs?.removeSlot(id);
      mainWin.contentView.removeChildView(view);
      view.webContents.close();
      slots.splice(i, 1);
    }
  }
  for (let id = 1; id <= count; id++) {
    if (!slots.some((s) => s.id === id)) createSlot(id);
  }
  if (focused !== null && focused >= slots.length) focused = null;
  saveAccountCount(count);
  saveOrder();
  toastsCtl?.raise(); // contas novas entram por cima: os avisos voltam ao topo
  if (helpOpen) mainWin.contentView.addChildView(helpView); // mantém a ajuda por cima
  layout();
  updateTitle();
}

// ---- Estado da janela (persistido) ----
// Abre do jeito que foi deixado: tela cheia, maximizada ou normal (com posição e tamanho). Sem estado salvo, abre maximizada.
function loadWindowState() {
  const w = loadConfig().window ?? {};
  const b = w.bounds;
  const ok = b && [b.x, b.y, b.width, b.height].every(Number.isFinite) && b.width >= 400 && b.height >= 300 &&
    screen.getAllDisplays().some((d) => { // a janela precisa cair em alguma tela atual (monitor pode ter sido removido)
      const a = d.workArea;
      return b.x < a.x + a.width - 50 && b.x + b.width > a.x + 50 && b.y < a.y + a.height - 50 && b.y + b.height > a.y + 50;
    });
  return { bounds: ok ? b : null, maximized: w.maximized ?? true, fullscreen: !!w.fullscreen };
}

let saveWindowTimer = null;
function saveWindowState() {
  if (process.env.PKMULTI_TEST || !mainWin || mainWin.isDestroyed()) return;
  const prev = loadConfig().window ?? {};
  const fullscreen = mainWin.isFullScreen();
  saveConfig({ window: {
    fullscreen,
    maximized: fullscreen ? prev.maximized ?? true : mainWin.isMaximized(), // em tela cheia mantém o estado de antes
    bounds: fullscreen ? prev.bounds ?? mainWin.getNormalBounds() : mainWin.getNormalBounds(),
  } });
}
const scheduleSaveWindow = () => {
  clearTimeout(saveWindowTimer);
  saveWindowTimer = setTimeout(saveWindowState, 400);
};

function createWindow() {
  const st = loadWindowState();
  mainWin = new BaseWindow({
    width: 1600,
    height: 900,
    ...(st.bounds ?? {}),
    autoHideMenuBar: true,
    title: t('app.title'),
    icon: appIcon,
    fullscreen: st.fullscreen && !process.env.PKMULTI_TEST,
    show: !process.env.PKMULTI_TEST, // os testes (test/) rodam com a janela escondida
  });
  const win = mainWin;
  // nomes dos jogadores: salvos em config.json (userData, por instalação), lidos para a janela aparecer já com eles
  accountNames.configure({
    store: { get: () => loadConfig().accountNames ?? {}, set: (v) => saveConfig({ accountNames: v }) },
    getSlots: () => slots,
  });
  accountNames.start();
  accountNames.onChange(() => { updateTitle(); tbs?.push(); });
  if (st.maximized && !process.env.PKMULTI_TEST) win.maximize();

  tbs = createToolbars({
    mainWin,
    getSlots: () => slots,
    getFeatures: () => exts.flatMap((x) => x.features?.() ?? []),
    getAccountInfo: () => ({ count: slots.length, max: MAX_ACCOUNTS, focused, lives: livesCtl?.state() ?? { kind: 'none', text: '' }, ultra: !!ultraCtl?.isOn(),
      version: releaseVersion(), update: updater?.state() ?? null, reduceMotion: motion.isOn(), votes: idlehub?.summary() ?? null, points: pointsCtl?.state() ?? { open: null },
      capture: captureCtl?.state() ?? { watch: true } }),
    getSlotState: (id) => ({ focused: focused !== null && slots[focused]?.id === id, label: accountNames.label(id), zoom: slotZoom(id), muted: slotPrefs(id).muted, ...power.stateOf(id), vote: idlehub?.info(id) ?? null, discord: discordCtl?.info(id) ?? null, lives: livesCtl?.stateOf(id) ?? null }),
    actions: {
      accounts: () => setAccountCount(slots.length >= MAX_ACCOUNTS ? 2 : MAX_ACCOUNTS),
      grid: () => setFocus(null),
      focus: (id) => {
        const pos = slots.findIndex((s) => s.id === id);
        if (pos >= 0) setFocus(focused === pos ? null : pos);
      },
      focusPrev: (id) => { const pos = slots.findIndex((s) => s.id === id); if (focused !== null && pos > 0) setFocus(pos - 1); },
      focusNext: (id) => { const pos = slots.findIndex((s) => s.id === id); if (focused !== null && pos >= 0 && pos < slots.length - 1) setFocus(pos + 1); },
      logs: toggleLogWindow,
      lives: () => livesCtl?.showConfig(),
      vote: (id) => idlehub?.open(id),
      discord: (id) => discordCtl?.open(id),
      pointsAll: () => pointsCtl?.showAccounts(null),
      redeemConfig: () => livesCtl?.showConfig(),
      redeemLog: () => livesCtl?.showLog(),
      update: async () => {
        // reconsulta antes de abrir: o botão pode estar mostrando uma versão já superada por outra
        const u = (await updater?.check()) ?? updater?.state();
        if (u?.kind === 'available') shell.openExternal(u.url); // página do Release: de lá se baixa o instalador
      },
      help: () => toggleHelp(),
      settings: () => settingsCtl?.show(),
      cafe: () => cafeCtl?.show(),
      simulator: () => simulatorCtl?.show().catch((err) => console.error('failed to open the PvP simulator:', err)),
      convite: () => conviteCtl?.show(),
      ultra: () => ultraCtl?.toggle(),
      zoomIn: (id) => setSlotZoom(id, slotZoom(id) + ZOOM_STEP),
      zoomOut: (id) => setSlotZoom(id, slotZoom(id) - ZOOM_STEP),
      zoomReset: (id) => setSlotZoom(id, ZOOM_DEFAULTS[viewMode()]),
      mute: (id) => setSlotMuted(id, !slotPrefs(id).muted),
      reload: (id) => { if (!power.isOff(id)) slots.find((s) => s.id === id)?.view.webContents.reload(); },
      power: (id) => setAccountPower(id, power.isOff(id)),
      refocus: (id) => slots.find((s) => s.id === id)?.view.webContents.focus(),
    },
    // Menus nativos da barra de cada conta (botões Lives e Pontos): só mexem na conta da barra
    appMenus: {
      // Lives (geral): configurar as lives de todas as contas e o painel de Pontos, no mesmo botão
      lives: () => [
        { label: t('toolbar.menu.configLives'), click: () => livesCtl?.showConfig() },
        ...(livesCtl?.allChatsMenu() ?? []),
        { label: t('toolbar.menu.points'), click: () => pointsCtl?.showAccounts(null) },
      ],
    },
    menus: {
      // Lives e Pontos da conta no mesmo menu: os pontos ficam num submenu
      lives: (id) => {
        const pontos = pointsCtl?.menu(id) ?? [];
        return [...(livesCtl?.accountMenu(id) ?? []), ...(pontos.length ? [{ type: 'separator' }, { label: 'Pontos', submenu: pontos }] : [])];
      },
    },
  });
  ultraCtl = createUltra({
    getSlots: () => slots,
    sendLog,
    notify: (n) => toastsCtl?.show(n),
    store: { get: () => loadConfig().ultra === true, set: (on) => saveConfig({ ultra: on }) },
  });
  captureCtl = createCaptureWatch({
    mainWin,
    getSlots: () => liveSlots(),
    sendLog,
    notify: notifyAs('stall'),
    store: { get: () => loadConfig().captureWatch !== false, set: (on) => saveConfig({ captureWatch: on }) },
  });
  capturePendentes.splice(0).forEach((l) => captureCtl.addListener(l));
  cafeCtl = createCafe({ mainWin });
  notifierCtl = createNotifier({
    mainWin,
    store: { get: () => loadConfig().notifier ?? {}, set: (v) => saveConfig({ notifier: v }) },
    // secrets are sealed with the OS keystore (Windows DPAPI) when it is available
    codec: safeStorage.isEncryptionAvailable() ? { enc: (v) => safeStorage.encryptString(v).toString('base64'), dec: (v) => safeStorage.decryptString(Buffer.from(v, 'base64')) } : null,
    getAccounts: () => slots.map((s) => ({ id: s.id, label: accountNames.label(s.id) })),
    ipc: ipcMain,
  });
  // shiny and captures, read from the socket of each account (the same frames the capture watch already sees)
  notifierWatch = createWatch({
    emit: (ev) => notifierCtl.emit(ev),
    wants: (type) => notifierCtl.wants(type),
    settings: () => notifierCtl.settings(),
    label: (id) => accountNames.label(id),
    isLive: (id) => liveSlots().some((s) => s.id === id), // a turned-off account is not "offline"
    energy: () => {
      const m = energyCtl?.model();
      return m ? { month: m.currentMonth, monthCost: m.totals.month.cost, priced: m.totals.month.priced, todayKwh: m.totals.today.kwh, todayCost: m.totals.today.cost, currency: m.settings.currency } : null;
    },
    state: { get: () => loadConfig().notifierState ?? {}, set: (v) => saveConfig({ notifierState: v }) }, // what was announced and the day's numbers, only on this PC
    timers: !process.env.PKMULTI_TEST,
  });
  captureCtl.addListener(notifierWatch);
  app.on('before-quit', () => notifierWatch?.save());
  captureCtl.addListener(createGameEvents({
    emit: (ev) => notifierCtl.emit(ev),
    wants: (type) => notifierCtl.wants(type),
    record: (id, r) => notifierWatch.record(id, r),
    digestMinutes: () => notifierCtl.digestMinutes(),
    label: (id) => accountNames.label(id),
    timers: !process.env.PKMULTI_TEST,
  }));
  energyCtl = createEnergy({ dataDir: app.getPath('userData') });
  if (!process.env.PKMULTI_TEST) energyCtl.start(); // keeps counting while the window is minimized
  app.on('before-quit', () => energyCtl?.stop());
  conviteCtl = createConvite({ mainWin });
  settingsCtl = createSettings({
    mainWin,
    getState: () => ({
      lang: i18n.getLang(),
      extensions: chromeExt.state(),
      accountLabels: accountNames.labels(slots.map((s) => s.id)),
      reduceMotion: motion.isOn(),
      ...(captureCtl?.state() ?? { watch: true }),
      rows: extrasRows.map((r) => ({ id: r.id, label: r.label, desc: r.desc, on: !!r.on() })),
    }),
    license,
    setLang: (code) => setLanguage(code),
    toggles: {
      reduceMotion: () => motion.toggle(),
      vigia: () => captureCtl?.toggleWatch(),
      ...extrasToggles,
    },
    extensions: { state: () => chromeExt.state(), set: (ext, acc, on) => chromeExt.setEnabled(ext, acc, on) },
    open: { redeemConfig: () => livesCtl?.showConfig(), redeemLog: () => livesCtl?.showLog(), logs: () => toggleLogWindow(), energy: () => energyCtl?.show(), notifier: () => notifierCtl?.show() },
  });
  for (const id of loadOrder(loadAccountCount())) createSlot(id);
  const lastFocus = slots.findIndex((x) => x.id === loadConfig().focusedId); // volta ao quadrante que estava em foco
  if (lastFocus >= 0) focused = lastFocus;
  livesCtl = createLives({
    mainWin,
    getSlots: () => liveSlots(),
    config: { get: () => loadConfig().lives ?? {}, set: (cfg) => saveConfig({ lives: cfg }) },
    getLegacyAuto: () => loadConfig().points?.auto ?? null, // o resgate automático da versão anterior (migração única)
    userDataDir: app.getPath('userData'),
    notify: (n) => toastsCtl?.show(n),
    notifyChest: (acc, m) => notifierCtl?.emit({ type: 'chest', acc, title: m.title, text: m.text }),
    maxAccounts: MAX_ACCOUNTS,
    timers: !process.env.PKMULTI_TEST,
  });
  idlehub = createIdleHub({
    getSlots: () => liveSlots(),
    notify: (n) => toastsCtl?.show(n),
    store: { get: () => loadConfig().idlehubVotes ?? {}, set: (v) => saveConfig({ idlehubVotes: v }) }, // horários de liberação, só neste computador
    timers: !process.env.PKMULTI_TEST,
  });
  discordCtl = createDiscord({
    getSlots: () => liveSlots(),
    notify: (n) => toastsCtl?.show(n),
    store: { get: () => loadConfig().discord ?? {}, set: (v) => saveConfig({ discord: v }) }, // login e tag por conta, só neste computador
    timers: !process.env.PKMULTI_TEST,
  });
  toastsCtl = createToasts({ mainWin, getTop: () => tbs.appBarH });
  ramCtl = createRamBar({
    mainWin,
    getSlots: () => slots,
    visible: loadConfig().ramBar !== false, // ligada por padrão; a escolha de ocultar fica salva em config.json
    onToggle: (shown) => {
      saveConfig({ ramBar: shown });
      layout();
    },
  });
  const memoryLog = createMemoryLog({
    file: path.join(app.getPath('userData'), 'memory-log.jsonl'),
    getSlots: () => liveSlots(),
    features: (id) => [
      ...exts.flatMap((x) => x.features?.() ?? []).filter((f) => f.isOn(id)).map((f) => f.id),
      ...['rotom', 'hunt'].filter((ext) => chromeExt.isEnabled(ext, id)),
    ],
  });
  if (!process.env.PKMULTI_TEST) memoryLog.start();
  updater = createUpdater({
    currentVersion: releaseVersion(),
    onAvailable: (u) => toastsCtl?.show({ kind: 'info', title: t('app.update.title', { version: u.latest }), text: t('app.update.text'), ms: 10000 }),
  });
  createHelpView();
  pointsCtl = createPoints({
    mainWin,
    getAccounts: () => livesCtl?.accounts() ?? [],
    config: {
      get: () => loadConfig().points ?? {},
      set: (patch) => saveConfig({ points: { ...(loadConfig().points ?? {}), ...patch } }),
    },
    raise: () => { toastsCtl?.raise(); if (helpOpen) mainWin.contentView.addChildView(helpView); },
    relayout: () => layout(),
    getStatus: (acc, site, channel) => {
      const r = livesCtl?.redeemerOf(site, acc);
      return { text: r?.text(channel) ?? '', stopped: r?.stopped ?? null };
    },
    onConfig: () => livesCtl?.showConfig(),
    onLog: () => livesCtl?.showLog(),
    // a janela "Pontos das contas" lê as linhas do gerenciador de lives e age sempre na conta da linha
    getRows: () => livesCtl?.pointsRows() ?? [],
    onAccount: (acc, site, action) => (action === 'login' ? livesCtl?.showLogin(acc, site) : livesCtl?.logout(acc, site)),
    maxAccounts: MAX_ACCOUNTS,
  });
  win.on('focus', () => updater?.check({ force: false })); // voltou à janela: confere se saiu versão nova

  layout();
  ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen'].forEach((ev) =>
    win.on(ev, layout)
  );
  ['resize', 'move', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen'].forEach((ev) => win.on(ev, scheduleSaveWindow));
  win.on('close', saveWindowState);
  updateTitle();
}

// ---- Language ----
// Initial language: the one saved in config.json; else the one the installer wrote (install-lang.txt, next to the
// executable); else the system language; else English. It is only saved when the user picks one in Settings.
function installLang() {
  try {
    return fs.readFileSync(path.join(path.dirname(process.execPath), 'install-lang.txt'), 'utf8').trim();
  } catch {
    return null;
  }
}

function setLanguage(code) {
  if (!i18n.isLang(code) || code === i18n.getLang()) return;
  saveConfig({ lang: code });
  i18n.setLang(code); // reloads the interface pages that are already open
  if (mainWin && !mainWin.isDestroyed()) updateTitle();
  tbs?.push();
}

app.whenReady().then(async () => {
  i18n.init({ saved: loadConfig().lang, installLang: installLang(), locale: app.getLocale() });
  license = createLicense({ dataDir: app.getPath('userData'), storage: safeStorage });
  await license.prepare();
  loadExtensions();
  // extensões que precisam estar prontas antes de as contas abrirem o jogo (ex.: as que carregam extensão do Chromium)
  await Promise.all([chromeExt.ready(), ...exts.map((x) => x.ready?.())]);
  createWindow();
  app.on('activate', () => {
    if (BaseWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => app.quit());
