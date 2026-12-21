const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isDesktop: true,
  setExpanded: (expanded) => ipcRenderer.invoke('dock:set-expanded', expanded),
  getPin: () => ipcRenderer.invoke('dock:get-pin'),
  setPin: (pinned) => ipcRenderer.invoke('dock:set-pin', pinned),
  getAutoStart: () => ipcRenderer.invoke('dock:get-autostart'),
  setAutoStart: (enable) => ipcRenderer.invoke('dock:set-autostart', enable),
  getDisplays: () => ipcRenderer.invoke('dock:get-displays'),
  setPlacement: (opts) => ipcRenderer.invoke('dock:set-placement', opts),
  getHadLogin: () => ipcRenderer.invoke('dock:get-had-login'),
  setHadLogin: (val) => ipcRenderer.invoke('dock:set-had-login', val),
  readOffline: (key) => ipcRenderer.invoke('dock:read-offline', key),
  writeOffline: (key, data) => ipcRenderer.invoke('dock:write-offline', { key, data }),
  saveBackup: (payload, retentionDays) => ipcRenderer.invoke('dock:save-backup', { payload, retentionDays }),
  openBackupDir: () => ipcRenderer.invoke('dock:open-backup-dir'),
  reloadApp: () => ipcRenderer.invoke('dock:reload'),
  getAppVersion: () => ipcRenderer.invoke('dock:get-app-version'),
  checkForUpdates: () => ipcRenderer.invoke('dock:check-updates'),
  notify: (title, body) => ipcRenderer.invoke('dock:notify', { title, body }),
  openMapWindow: (url) => ipcRenderer.invoke('dock:open-map-window', url),
  openVzonSync: (opts) => ipcRenderer.invoke('dock:open-vzon-sync', opts),
  onVzonSyncData: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('dock:vzon-sync-data', handler);
    return () => ipcRenderer.removeListener('dock:vzon-sync-data', handler);
  },
  openExternal: (url) => ipcRenderer.invoke('dock:open-external', url),
  closeApp: () => ipcRenderer.invoke('dock:close'),
  onExpandedChanged: (cb) => {
    const handler = (_e, val) => cb(val);
    ipcRenderer.on('dock:expanded-changed', handler);
    return () => ipcRenderer.removeListener('dock:expanded-changed', handler);
  }
});
