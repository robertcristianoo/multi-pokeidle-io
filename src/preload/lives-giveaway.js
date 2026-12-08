// Preload of the giveaway window: reads the channels and accounts, starts a run and receives its progress.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lg', {
  info: () => ipcRenderer.invoke('lives:giveaway-info'),
  start: (req) => ipcRenderer.invoke('lives:giveaway-start', req),
  onProgress: (fn) => ipcRenderer.on('lives:giveaway-progress', (_e, p) => fn(p)),
});
