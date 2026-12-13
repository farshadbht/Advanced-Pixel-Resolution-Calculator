const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('splashBridge', {
  notifyComplete: () => ipcRenderer.send('splash:done'),
});
