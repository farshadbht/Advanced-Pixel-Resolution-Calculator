const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('graphicToolboxDesktop', {
  isDesktop: true,
  minimize: () => ipcRenderer.send('window:minimize'),
  close: () => ipcRenderer.send('window:close'),
  setThemePreference: (theme) => ipcRenderer.send('app:set-theme', theme),
  getZoomFactor: () => webFrame.getZoomFactor(),
  setZoomFactor: (factor) => {
    const clamped = Math.max(0.5, Math.min(3.0, Number(factor) || 1));
    webFrame.setZoomFactor(clamped);
  },
});
