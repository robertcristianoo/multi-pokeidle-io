// Preload of the PvP simulator window: the page asks main for a player's team and for an exact reading from the game.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sim', {
  lookup: (nick) => ipcRenderer.invoke('sim:lookup', String(nick ?? '')),
  readExact: (nick) => ipcRenderer.invoke('sim:read-exact', String(nick ?? '')),
  paste: (text) => ipcRenderer.invoke('sim:paste', String(text ?? '').slice(0, 20000)),
  status: () => ipcRenderer.invoke('sim:status'),
  cafe: () => ipcRenderer.invoke('sim:cafe'),
  setLang: (code) => ipcRenderer.invoke('sim:set-lang', String(code ?? '')),
  accounts: () => ipcRenderer.invoke('sim:accounts'),
  settings: () => ipcRenderer.invoke('sim:settings'),
  setSetting: (key, value) => ipcRenderer.invoke('sim:set-setting', String(key ?? ''), value),
});
