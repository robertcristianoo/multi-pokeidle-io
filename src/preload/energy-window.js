// Preload of the power usage window.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('energy', {
  get: () => ipcRenderer.invoke('energy:get'),
  set: (settings) => ipcRenderer.invoke('energy:set', settings),
});
