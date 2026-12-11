// rotom.sniper - Background Service Worker (Manifest V3)
// Abre o Cockpit do Auto-Snipe em uma janela independente e espaçosa ao clicar no ícone

async function openCockpitWindow() {
  const cockpitUrl = chrome.runtime.getURL('cockpit.html');

  try {
    const allWindows = await chrome.windows.getAll({ populate: true });
    for (const win of allWindows) {
      if (win.tabs) {
        for (const tab of win.tabs) {
          if (tab.url && tab.url.includes('cockpit.html')) {
            await chrome.windows.update(win.id, { focused: true });
            await chrome.tabs.update(tab.id, { active: true });
            return;
          }
        }
      }
    }

    // Se ainda não estiver aberto, cria uma nova janela popup espaçosa
    await chrome.windows.create({
      url: cockpitUrl,
      type: 'popup',
      width: 1160,
      height: 760,
      focused: true
    });
  } catch (err) {
    console.error('[rotom.sniper]: Erro ao abrir janela do cockpit:', err);
    // Fallback: abrir em uma aba
    chrome.tabs.create({ url: cockpitUrl });
  }
}

chrome.action.onClicked.addListener(openCockpitWindow);

// Atualizou: selo "novo" no ícone e aviso no jogo até a pessoa abrir as Novidades no cockpit.
function mostrarSeloNovo() {
  try {
    chrome.action.setBadgeBackgroundColor({ color: '#ba5ad1' });
    chrome.action.setBadgeText({ text: 'novo' });
  } catch (e) {}
}
chrome.runtime.onInstalled.addListener((d) => {
  if (d.reason !== 'update' || !d.previousVersion || d.previousVersion === chrome.runtime.getManifest().version) return;
  chrome.storage.local.get(['rotom_versao_vista'], (res) => {
    const patch = { rotom_novidades_pendente: true };
    if (!res || !res.rotom_versao_vista) patch.rotom_versao_anterior = d.previousVersion;
    chrome.storage.local.set(patch, mostrarSeloNovo);
  });
});
chrome.runtime.onStartup.addListener(() => {
  chrome.storage.local.get(['rotom_novidades_pendente'], (res) => { if (res && res.rotom_novidades_pendente) mostrarSeloNovo(); });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.action === 'OPEN_COCKPIT') {
    openCockpitWindow();
    sendResponse({ ok: true });
    return true;
  }
});

