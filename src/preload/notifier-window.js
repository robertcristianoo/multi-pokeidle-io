// Preload of the phone notifications window.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('notifier', {
  get: () => ipcRenderer.invoke('notifier:get'),
  set: (patch) => ipcRenderer.invoke('notifier:set', patch),
  test: (name) => ipcRenderer.invoke('notifier:test', name),
  detect: () => ipcRenderer.invoke('notifier:detect'),
  topic: () => ipcRenderer.invoke('notifier:topic'),
  reset: (name) => ipcRenderer.invoke('notifier:reset', name),
});
