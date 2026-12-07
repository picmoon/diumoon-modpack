const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('api', {
  getState: () => ipcRenderer.invoke('get-state'),
  login: force => ipcRenderer.invoke('login', force),
  play: () => ipcRenderer.invoke('play'),
  setRam: n => ipcRenderer.invoke('set-ram', n),
  openFolder: () => ipcRenderer.invoke('open-folder'),
  serverStatus: () => ipcRenderer.invoke('server-status'),
  onStatus: cb => ipcRenderer.on('status', (_, m) => cb(m)),
  onProgress: cb => ipcRenderer.on('progress', (_, p) => cb(p)),
  onGameClosed: cb => ipcRenderer.on('game-closed', () => cb())
})
