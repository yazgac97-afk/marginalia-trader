const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('snipAPI', {
  getShot: () => ipcRenderer.invoke('snip-get-shot'),
  done: rect => ipcRenderer.send('snip-done', rect),
  cancel: () => ipcRenderer.send('snip-cancel'),
})
