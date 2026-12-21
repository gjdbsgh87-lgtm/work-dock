const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('__sideNoteVzonBridge', {
  getExistingKeys: () => ipcRenderer.invoke('dock:vzon-sync-get-keys'),
  submitSyncData: (payload) => ipcRenderer.invoke('dock:vzon-sync-submit', payload),
  closeWindow: () => ipcRenderer.invoke('dock:vzon-sync-close'),
  getSavedCred: () => ipcRenderer.invoke('dock:vzon-get-cred'),
  saveCred: (cred) => ipcRenderer.invoke('dock:vzon-save-cred', cred),
  clearCred: () => ipcRenderer.invoke('dock:vzon-clear-cred')
});
