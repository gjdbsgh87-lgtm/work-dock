const { app, BrowserWindow, screen, ipcMain, globalShortcut, Tray, Menu, nativeImage, Notification, shell, dialog } = require('electron');
let autoUpdater = null;
try { ({ autoUpdater } = require('electron-updater')); } catch {}
const path = require('path');
const fs = require('fs');

if (process.platform === 'win32') {
  app.setAppUserModelId('com.sidenote.app');
}

const PROD_URL = 'https://work-dock-phi.vercel.app/';
const COLLAPSED_W = 72;
const EXPANDED_W = 476;
const MARGIN = 8;

let win = null;
let tray = null;
let isExpanded = false;

function getStateFilePath() {
  return path.join(app.getPath('userData'), 'dock-state.json');
}

function getOfflineFilePath(name) {
  return path.join(app.getPath('userData'), name);
}

function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonSafe(filePath, data) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data), 'utf8');
  } catch {
    // ignore
  }
}

function loadDockState() {
  const parsed = readJsonSafe(getStateFilePath(), {});
  return {
    pinned: typeof parsed.pinned === 'boolean' ? parsed.pinned : true,
    autoStart: typeof parsed.autoStart === 'boolean' ? parsed.autoStart : false,
    displayId: typeof parsed.displayId === 'number' ? parsed.displayId : null,
    side: parsed.side === 'left' ? 'left' : 'right',
    hadLogin: Boolean(parsed.hadLogin)
  };
}

function saveDockState(patch) {
  const next = { ...loadDockState(), ...patch };
  writeJsonSafe(getStateFilePath(), next);
  return next;
}

function getTargetDisplay() {
  const state = loadDockState();
  const displays = screen.getAllDisplays();
  if (state.displayId !== null) {
    const found = displays.find((d) => d.id === state.displayId);
    if (found) return found;
  }
  return screen.getPrimaryDisplay();
}

function getDockBounds(expanded) {
  const state = loadDockState();
  const display = getTargetDisplay();
  const { workArea } = display;
  const width = expanded ? EXPANDED_W : COLLAPSED_W;
  const height = Math.min(860, workArea.height - MARGIN * 2);
  const x =
    state.side === 'left'
      ? workArea.x + MARGIN
      : workArea.x + workArea.width - width - MARGIN;
  const y = workArea.y + Math.round((workArea.height - height) / 2);
  return { x, y, width, height };
}

function getStartupVbsPath() {
  const appData = process.env.APPDATA || path.join(app.getPath('home'), 'AppData', 'Roaming');
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'SideNote.vbs');
}

function applyAutoStartToOS(enable) {
  if (process.platform !== 'win32') return false;
  const vbsPath = getStartupVbsPath();
  const oldVbs = path.join(path.dirname(vbsPath), 'WorkDock.vbs');
  if (fs.existsSync(oldVbs)) {
    try { fs.unlinkSync(oldVbs); } catch {}
  }
  const q = String.fromCharCode(34);

  if (enable) {
    let targetCmd;
    let workDir;
    if (app.isPackaged) {
      const exePath = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
      workDir = path.dirname(exePath);
      targetCmd = `${q}${q}${q}${exePath}${q}${q}${q}`;
    } else {
      workDir = path.resolve(__dirname, '..');
      targetCmd = `${q}${q}${q}${process.execPath}${q}${q} ${q}${q}${workDir}${q}${q}${q}`;
    }
    const vbs = `Set WshShell = CreateObject(${q}WScript.Shell${q})\r\nWshShell.CurrentDirectory = ${q}${workDir}${q}\r\nWshShell.Run ${targetCmd}, 0, False\r\n`;
    fs.mkdirSync(path.dirname(vbsPath), { recursive: true });
    fs.writeFileSync(vbsPath, vbs, 'utf8');
    app.setLoginItemSettings({ openAtLogin: false });
  } else {
    if (fs.existsSync(vbsPath)) fs.unlinkSync(vbsPath);
    app.setLoginItemSettings({ openAtLogin: false });
  }
  return enable;
}

function isAutoStartEnabled() {
  if (process.platform !== 'win32') return false;
  const state = loadDockState();
  return state.autoStart || fs.existsSync(getStartupVbsPath());
}

function setAutoStart(enable) {
  const next = Boolean(enable);
  saveDockState({ autoStart: next });
  applyAutoStartToOS(next);
  return next;
}

function getBackupDir() {
  return path.join(app.getPath('documents'), 'SideNote-Backups');
}

function saveDailyBackup(payload, _retentionDays) {
  const dir = getBackupDir();
  fs.mkdirSync(dir, { recursive: true });
  const today = new Date();
  const stamp = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const filePath = path.join(dir, `sidenote-backup-${stamp}.json`);
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');

  // 자동 삭제 안 함 — 모든 로컬 백업 파일을 영구 보관합니다.
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith('sidenote-backup-') && f.endsWith('.json'));
  return { filePath, dir, deleted: 0, totalFiles: files.length };
}

function toggleExpandState(force) {
  if (!win) return false;
  isExpanded = typeof force === 'boolean' ? force : !isExpanded;
  win.show();
  win.setBounds(getDockBounds(isExpanded), true);
  win.webContents.send('dock:expanded-changed', isExpanded);
  return isExpanded;
}

function createTray() {
  const iconPath = path.join(__dirname, 'tray-icon.png');
  const icon = fs.existsSync(iconPath)
    ? nativeImage.createFromPath(iconPath)
    : nativeImage.createEmpty();

  tray = new Tray(icon);
  tray.setToolTip('SideNote · Ctrl+Shift+Space');

  const buildMenu = () =>
    Menu.buildFromTemplate([
      { label: isExpanded ? 'SideNote 접기' : 'SideNote 펼치기', click: () => toggleExpandState() },
      { label: '새로고침 (온라인 연결)', click: () => loadOnlineOrFallback() },
      { label: 'PC 앱 업데이트 확인', click: () => checkForDesktopUpdates(true) },
      { label: win?.isVisible() ? '화면에서 숨기기' : '화면에 보이기', click: () => (win?.isVisible() ? win.hide() : win?.show()) },
      { type: 'separator' },
      { label: '종료', click: () => app.quit() }
    ]);

  tray.setContextMenu(buildMenu());
  tray.on('click', () => {
    toggleExpandState();
    tray.setContextMenu(buildMenu());
  });
  tray.on('right-click', () => {
    tray.setContextMenu(buildMenu());
  });
}

function loadOnlineOrFallback() {
  if (!win) return;
  const distIndex = path.join(__dirname, '../dist/index.html');
  const targetUrl = process.env.VITE_DEV_URL || PROD_URL;
  win.loadURL(targetUrl).catch(() => {
    if (fs.existsSync(distIndex)) win.loadFile(distIndex);
  });
}

function createDockWindow() {
  const initialState = loadDockState();
  if (initialState.autoStart) applyAutoStartToOS(true);

  const distIndex = path.join(__dirname, '../dist/index.html');
  const appIcon = path.join(__dirname, 'icon.png');

  win = new BrowserWindow({
    ...getDockBounds(false),
    icon: fs.existsSync(appIcon) ? appIcon : undefined,
    frame: false,
    transparent: true,
    alwaysOnTop: initialState.pinned,
    resizable: false,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  // 오프라인 시 인터넷 로드 실패 -> 즉시 로컬 dist/index.html로 실행!
  win.webContents.on('did-fail-load', (_event, _code, _desc, validatedURL) => {
    if (validatedURL && !validatedURL.startsWith('file://') && fs.existsSync(distIndex)) {
      win.loadFile(distIndex);
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  loadOnlineOrFallback();
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      toggleExpandState(true);
    }
  });
}


function setupAutoUpdater() {
  if (!app.isPackaged || !autoUpdater) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('update-available', (info) => {
    if (Notification.isSupported()) {
      new Notification({
        title: 'SideNote 새 버전 발견',
        body: `v${info.version} 다운로드를 시작합니다...`
      }).show();
    }
  });

  autoUpdater.on('update-downloaded', (info) => {
    dialog
      .showMessageBox(win || undefined, {
        type: 'info',
        title: 'SideNote 업데이트 준비 완료',
        message: `새 버전(v${info.version})이 다운로드되었습니다.`,
        detail: '지금 재시작해서 최신 버전으로 업데이트할까요?',
        buttons: ['지금 재시작', '나중에'],
        defaultId: 0
      })
      .then(({ response }) => {
        if (response === 0) {
          autoUpdater.quitAndInstall(false, true);
        }
      })
      .catch(() => {});
  });

  autoUpdater.on('error', (err) => {
    console.warn('AutoUpdater error:', err?.message || err);
  });

  setTimeout(() => {
    autoUpdater.checkForUpdates().catch(() => {});
  }, 5000);
  setInterval(() => {
    autoUpdater.checkForUpdates().catch(() => {});
  }, 4 * 60 * 60 * 1000);
}

async function checkForDesktopUpdates(manual = false) {
  if (!app.isPackaged || !autoUpdater) {
    if (manual) {
      dialog.showMessageBox(win || undefined, {
        type: 'info',
        title: '업데이트 확인',
        message: '설치된 .exe 앱에서만 자동 업데이트가 동작합니다.'
      });
    }
    return { ok: false, reason: 'not_packaged' };
  }
  try {
    const res = await autoUpdater.checkForUpdates();
    if (manual && (!res || !res.updateInfo || res.updateInfo.version === app.getVersion())) {
      dialog.showMessageBox(win || undefined, {
        type: 'info',
        title: '최신 버전입니다',
        message: `현재 설치된 SideNote v${app.getVersion()}이 최신 버전입니다.`
      });
    }
    return { ok: true, version: res?.updateInfo?.version || app.getVersion() };
  } catch (err) {
    if (manual) {
      dialog.showMessageBox(win || undefined, {
        type: 'warning',
        title: '업데이트 확인 실패',
        message: '네트워크 또는 GitHub 릴리스 연결을 확인해 주세요.'
      });
    }
    return { ok: false, reason: String(err?.message || err) };
  }
}

app.whenReady().then(() => {
  createDockWindow();
  createTray();
  setupAutoUpdater();

  globalShortcut.register('CommandOrControl+Shift+Space', () => {
    toggleExpandState();
  });

  const syncDockToCurrentDisplay = () => {
    if (win && !win.isDestroyed()) {
      win.setBounds(getDockBounds(isExpanded), true);
    }
  };
  screen.on('display-removed', syncDockToCurrentDisplay);
  screen.on('display-added', syncDockToCurrentDisplay);
  screen.on('display-metrics-changed', syncDockToCurrentDisplay);
});

ipcMain.handle('dock:set-expanded', (_event, expanded) => toggleExpandState(Boolean(expanded)));
ipcMain.handle('dock:get-pin', () => loadDockState().pinned);
ipcMain.handle('dock:set-pin', (_event, pinned) => {
  const next = Boolean(pinned);
  saveDockState({ pinned: next });
  win?.setAlwaysOnTop(next);
  return next;
});
ipcMain.handle('dock:get-autostart', () => isAutoStartEnabled());
ipcMain.handle('dock:set-autostart', (_event, enable) => setAutoStart(Boolean(enable)));

ipcMain.handle('dock:get-displays', () => {
  const primaryId = screen.getPrimaryDisplay().id;
  const state = loadDockState();
  return {
    currentDisplayId: state.displayId ?? primaryId,
    side: state.side,
    displays: screen.getAllDisplays().map((d, idx) => ({
      id: d.id,
      label: `모니터 ${idx + 1}${d.id === primaryId ? ' (주 모니터)' : ''} · ${d.bounds.width}×${d.bounds.height}`
    }))
  };
});

ipcMain.handle('dock:set-placement', (_event, { displayId, side }) => {
  const next = saveDockState({
    ...(typeof displayId === 'number' ? { displayId } : {}),
    ...(side === 'left' || side === 'right' ? { side } : {})
  });
  win?.setBounds(getDockBounds(isExpanded), true);
  return next;
});

// 오프라인 공용 저장소 (file:// 와 https:// 간 큐/캐시/로그인상태 공유)
ipcMain.handle('dock:get-had-login', () => loadDockState().hadLogin);
ipcMain.handle('dock:set-had-login', (_event, val) => saveDockState({ hadLogin: Boolean(val) }).hadLogin);
ipcMain.handle('dock:read-offline', (_event, key) => readJsonSafe(getOfflineFilePath(`offline-${key}.json`), null));
ipcMain.handle('dock:write-offline', (_event, { key, data }) => {
  writeJsonSafe(getOfflineFilePath(`offline-${key}.json`), data);
  return true;
});

ipcMain.handle('dock:save-backup', (_event, { payload, retentionDays }) => saveDailyBackup(payload, retentionDays));
ipcMain.handle('dock:open-backup-dir', () => {
  const dir = getBackupDir();
  fs.mkdirSync(dir, { recursive: true });
  shell.openPath(dir);
  return dir;
});

ipcMain.handle('dock:reload', () => loadOnlineOrFallback());
ipcMain.handle('dock:check-updates', () => checkForDesktopUpdates(true));

ipcMain.handle('dock:notify', (_event, { title, body }) => {
  if (Notification.isSupported()) {
    const n = new Notification({ title: title || 'SideNote 알림', body: body || '' });
    n.on('click', () => toggleExpandState(true));
    n.show();
  }
});
let mapWin = null;
ipcMain.handle('dock:open-map-window', (_event, targetUrl) => {
  const url = String(targetUrl || 'https://work-dock-phi.vercel.app/map.html');
  const appIcon = path.join(__dirname, 'icon.png');
  if (mapWin && !mapWin.isDestroyed()) {
    if (mapWin.isMinimized()) mapWin.restore();
    mapWin.loadURL(url);
    mapWin.show();
    mapWin.focus();
    return true;
  }
  mapWin = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 620,
    title: 'SideNote 업체지도',
    icon: fs.existsSync(appIcon) ? appIcon : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mapWin.webContents.setWindowOpenHandler(({ url: childUrl }) => {
    if (childUrl.startsWith('http://') || childUrl.startsWith('https://')) {
      shell.openExternal(childUrl);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });
  mapWin.on('closed', () => {
    mapWin = null;
  });
  mapWin.loadURL(url);
  return true;
});

ipcMain.handle('dock:open-external', (_event, targetUrl) => {
  const url = String(targetUrl || 'https://work-dock-phi.vercel.app');
  if (url.startsWith('http://') || url.startsWith('https://')) {
    shell.openExternal(url);
  }
  return true;
});

ipcMain.handle('dock:close', () => app.quit());

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});
