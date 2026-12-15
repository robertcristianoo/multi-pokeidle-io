// Preload of the repricer settings window: only carries the configuration and the summary between the window and main.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rpc', {
  get: () => ipcRenderer.invoke('rpc:get'),
  save: (cfg) => ipcRenderer.invoke('rpc:save', cfg),
});
