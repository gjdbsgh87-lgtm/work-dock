const { app, BrowserWindow, screen, ipcMain, globalShortcut, Tray, Menu, nativeImage, Notification, shell, dialog, safeStorage } = require('electron');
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
        message: `네트워크 또는 GitHub 릴리스 연결을 확인해 주세요.\n\n원인: ${String(err?.message || err).slice(0, 220)}`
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
ipcMain.handle('dock:get-app-version', () => app.getVersion());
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


let vzonWin = null;
let vzonExistingKeys = { bizNos: [], vzonIds: [], names: [] };
const VZON_INJECT_SCRIPT = "\n(() => {\n  if (window.__snVzonHudInstalled) return;\n  window.__snVzonHudInstalled = true;\n\n  const FORBIDDEN_HDR = /^(host|origin|referer|content-length|user-agent|cookie|connection|accept-encoding|sec-)/i;\n  const savedHeaders = {};\n  let listMeta = null;\n  let running = false;\n\n  const origOpen = XMLHttpRequest.prototype.open;\n  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;\n  const origSend = XMLHttpRequest.prototype.send;\n\n  XMLHttpRequest.prototype.open = function(m, u) {\n    this.__snMethod = m;\n    this.__snUrl = String(u || '');\n    this.__snHeaders = {};\n    return origOpen.apply(this, arguments);\n  };\n  XMLHttpRequest.prototype.setRequestHeader = function(k, v) {\n    if (k && !FORBIDDEN_HDR.test(k)) {\n      savedHeaders[k] = v;\n      if (this.__snHeaders) this.__snHeaders[k] = v;\n    }\n    return origSetHeader.apply(this, arguments);\n  };\n  XMLHttpRequest.prototype.send = function(body) {\n    const u = this.__snUrl || '';\n    if (/\\/api\\/merchant\\/(search|list|find|customer|page)/i.test(u) && !/tid\\/web|groupv2|eventlist|product|history/i.test(u)) {\n      listMeta = {\n        url: u.startsWith('http') ? u : (location.origin + (u.startsWith('/') ? u : '/' + u)),\n        method: this.__snMethod || 'PUT',\n        body: body,\n        headers: { ...savedHeaders, ...(this.__snHeaders || {}) }\n      };\n      updateHudReady();\n    }\n    return origSend.apply(this, arguments);\n  };\n\n  // Floating HUD\n  const hud = document.createElement('div');\n  hud.id = '__snVzonHud';\n  hud.style.cssText = 'position:fixed;top:10px;right:14px;z-index:2147483647;background:#0f172a;color:#f8fafc;border:1.5px solid #38bdf8;border-radius:12px;padding:10px 12px;box-shadow:0 10px 28px rgba(0,0,0,0.35);font-family:\"Malgun Gothic\",sans-serif;font-size:12px;min-width:305px;max-width:365px;word-break:keep-all;';\n  hud.innerHTML = `\n    <div style=\"display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:6px;\">\n      <strong style=\"color:#38bdf8;font-size:12.5px;white-space:nowrap;\">\u26a1 SideNote \u00b7 V-ZON \ub3d9\uae30\ud654</strong>\n      <div style=\"display:flex;align-items:center;gap:4px;\">\n        <button id=\"__snAutoLoginToggle\" style=\"background:#1e293b;border:1px solid #475569;color:#e2e8f0;border-radius:6px;cursor:pointer;font-size:10.5px;font-weight:700;padding:2px 6px;white-space:nowrap;\">\ud83d\udd11 \uc790\ub3d9\ub85c\uadf8\uc778</button>\n        <button id=\"__snVzonCloseBtn\" style=\"background:transparent;border:none;color:#94a3b8;cursor:pointer;font-size:13px;font-weight:700;padding:0 4px;\">\u2715</button>\n      </div>\n    </div>\n    <div id=\"__snAutoLoginPanel\" style=\"display:none;background:#1e293b;border:1px solid #334155;border-radius:8px;padding:8px;margin-bottom:8px;\">\n      <div style=\"font-size:10.5px;color:#94a3b8;margin-bottom:5px;line-height:1.4;\">\n        \ud83d\udd12 \uc774 PC\uc5d0\ub9cc \uc554\ud638\ud654 \uc800\uc7a5\ub429\ub2c8\ub2e4 (\uc11c\ubc84 \uc804\uc1a1 \uc548 \ud568). \ub2e4\uc74c\ubd80\ud130 \ucc3d\uc744 \uc5f4\uba74 \uc790\ub3d9 \ub85c\uadf8\uc778\ub429\ub2c8\ub2e4.\n      </div>\n      <div style=\"display:flex;flex-direction:column;gap:5px;\">\n        <input id=\"__snVzonId\" type=\"text\" placeholder=\"V-ZON \uc544\uc774\ub514\" style=\"width:100%;box-sizing:border-box;padding:5px 7px;border-radius:6px;border:1px solid #475569;background:#0f172a;color:#f8fafc;font-size:11.5px;\" />\n        <input id=\"__snVzonPw\" type=\"password\" placeholder=\"V-ZON \ube44\ubc00\ubc88\ud638\" style=\"width:100%;box-sizing:border-box;padding:5px 7px;border-radius:6px;border:1px solid #475569;background:#0f172a;color:#f8fafc;font-size:11.5px;\" />\n        <div style=\"display:flex;gap:5px;\">\n          <button id=\"__snSaveCredBtn\" style=\"flex:1;padding:5px 7px;border-radius:6px;border:none;background:#10b981;color:#fff;font-weight:700;font-size:11px;cursor:pointer;\">\uc800\uc7a5 & \ubc14\ub85c \ub85c\uadf8\uc778</button>\n          <button id=\"__snClearCredBtn\" style=\"padding:5px 8px;border-radius:6px;border:1px solid #64748b;background:transparent;color:#cbd5e1;font-size:11px;cursor:pointer;\">\uc0ad\uc81c</button>\n        </div>\n      </div>\n    </div>\n    <div id=\"__snVzonStatus\" style=\"font-size:11px;color:#cbd5e1;line-height:1.45;margin-bottom:8px;\">\n      \ub85c\uadf8\uc778 \ud6c4 \uc67c\ucabd <b>\uac00\ub9f9\uc810 \uac80\uc0c9\ucc3d\uc5d0\uc11c Enter</b>\ub97c \ud55c \ubc88 \ub204\ub974\uba74 \ub3d9\uae30\ud654 \ubc84\ud2bc\uc774 \ucf1c\uc9d1\ub2c8\ub2e4.\n    </div>\n    <div style=\"display:flex;gap:6px;\">\n      <button id=\"__snSyncNewBtn\" disabled style=\"flex:1;padding:7px 8px;border-radius:8px;border:none;background:#0284c7;color:#fff;font-weight:700;font-size:11.5px;cursor:not-allowed;opacity:0.45;white-space:nowrap;\">\u26a1 \uc2e0\uaddc\ub9cc \ube60\ub978 \ub3d9\uae30\ud654</button>\n      <button id=\"__snSyncAllBtn\" disabled style=\"flex:1;padding:7px 8px;border-radius:8px;border:1px solid #475569;background:#1e293b;color:#e2e8f0;font-weight:700;font-size:11.5px;cursor:not-allowed;opacity:0.45;white-space:nowrap;\">\ud83d\udd04 \uc804\uccb4 \ub3d9\uae30\ud654</button>\n    </div>\n  `;\n  document.body.appendChild(hud);\n\n  const statusEl = document.getElementById('__snVzonStatus');\n  const newBtn = document.getElementById('__snSyncNewBtn');\n  const allBtn = document.getElementById('__snSyncAllBtn');\n  const autoToggleBtn = document.getElementById('__snAutoLoginToggle');\n  const autoPanel = document.getElementById('__snAutoLoginPanel');\n  const idInputHud = document.getElementById('__snVzonId');\n  const pwInputHud = document.getElementById('__snVzonPw');\n  const saveCredBtn = document.getElementById('__snSaveCredBtn');\n  const clearCredBtn = document.getElementById('__snClearCredBtn');\n\n  document.getElementById('__snVzonCloseBtn').onclick = () => {\n    if (window.__sideNoteVzonBridge && window.__sideNoteVzonBridge.closeWindow) {\n      window.__sideNoteVzonBridge.closeWindow();\n    } else {\n      hud.remove();\n    }\n  };\n\n  autoToggleBtn.onclick = () => {\n    autoPanel.style.display = autoPanel.style.display === 'none' ? 'block' : 'none';\n  };\n\n  function setStatus(html) {\n    if (statusEl) statusEl.innerHTML = html;\n  }\n\n  function setNativeValue(el, val) {\n    const proto = Object.getPrototypeOf(el);\n    const desc = Object.getOwnPropertyDescriptor(proto, 'value') || Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');\n    if (desc && desc.set) desc.set.call(el, val);\n    else el.value = val;\n    el.dispatchEvent(new Event('input', { bubbles: true }));\n    el.dispatchEvent(new Event('change', { bubbles: true }));\n  }\n\n  function isVisible(el) {\n    if (!el) return false;\n    const r = el.getBoundingClientRect();\n    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';\n  }\n\n  function fillAndSubmitVzonLogin(id, pw) {\n    const allInputs = Array.from(document.querySelectorAll('input')).filter((el) => !hud.contains(el) && isVisible(el));\n    const pwEl = allInputs.find((el) => el.type === 'password');\n    if (!pwEl) return false;\n    const pwIdx = allInputs.indexOf(pwEl);\n    const idEl = allInputs.slice(0, pwIdx).reverse().find((el) => /^(text|email|tel|search)$/i.test(el.type || 'text'));\n    if (!idEl) return false;\n\n    setNativeValue(idEl, id);\n    setNativeValue(pwEl, pw);\n\n    const form = pwEl.closest('form') || document;\n    const btns = Array.from(form.querySelectorAll('button, input[type=\"submit\"], a')).filter((el) => !hud.contains(el) && isVisible(el));\n    const loginBtn =\n      btns.find((b) => /\ub85c\uadf8\uc778|login|sign\\s*in/i.test((b.innerText || b.value || '').trim())) ||\n      btns.find((b) => b.type === 'submit');\n    if (loginBtn) {\n      setTimeout(() => loginBtn.click(), 180);\n      return true;\n    }\n    pwEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));\n    return true;\n  }\n\n  async function initAutoLogin(forceRun) {\n    const bridge = window.__sideNoteVzonBridge;\n    if (!bridge || !bridge.getSavedCred) return;\n    const cred = await bridge.getSavedCred();\n    if (cred && cred.hasCred) {\n      if (idInputHud && !idInputHud.value) idInputHud.value = cred.id || '';\n      if (pwInputHud && !pwInputHud.value) pwInputHud.value = cred.pw || '';\n      autoToggleBtn.style.borderColor = '#10b981';\n      autoToggleBtn.style.color = '#6ee7b7';\n      autoToggleBtn.textContent = '\ud83d\udd11 \uc790\ub3d9ON';\n\n      const lastTry = Number(sessionStorage.getItem('__snVzonAutoLoginTs') || '0');\n      if (!forceRun && Date.now() - lastTry < 15000) return;\n\n      let tries = 0;\n      const timer = setInterval(() => {\n        tries++;\n        if (listMeta || Object.keys(savedHeaders).length > 0) { clearInterval(timer); return; }\n        const ok = fillAndSubmitVzonLogin(cred.id, cred.pw);\n        if (ok) {\n          sessionStorage.setItem('__snVzonAutoLoginTs', String(Date.now()));\n          setStatus('\ud83d\udd11 \uc800\uc7a5\ub41c \uacc4\uc815\uc73c\ub85c \uc790\ub3d9 \ub85c\uadf8\uc778 \uc911...');\n          clearInterval(timer);\n        } else if (tries >= 10) {\n          clearInterval(timer);\n        }\n      }, 450);\n    }\n  }\n\n  saveCredBtn.onclick = async () => {\n    const id = (idInputHud.value || '').trim();\n    const pw = (pwInputHud.value || '').trim();\n    if (!id || !pw) {\n      setStatus('\u26a0\ufe0f \uc544\uc774\ub514\uc640 \ube44\ubc00\ubc88\ud638\ub97c \ubaa8\ub450 \uc785\ub825\ud574 \uc8fc\uc138\uc694.');\n      return;\n    }\n    const bridge = window.__sideNoteVzonBridge;\n    if (bridge && bridge.saveCred) {\n      await bridge.saveCred({ id, pw, autoLogin: true });\n      autoPanel.style.display = 'none';\n      autoToggleBtn.style.borderColor = '#10b981';\n      autoToggleBtn.style.color = '#6ee7b7';\n      autoToggleBtn.textContent = '\ud83d\udd11 \uc790\ub3d9ON';\n      setStatus('\u2705 \uc790\ub3d9 \ub85c\uadf8\uc778 \uc800\uc7a5 \uc644\ub8cc! \ub85c\uadf8\uc778 \uc2dc\ub3c4 \uc911...');\n      sessionStorage.removeItem('__snVzonAutoLoginTs');\n      initAutoLogin(true);\n    }\n  };\n\n  clearCredBtn.onclick = async () => {\n    const bridge = window.__sideNoteVzonBridge;\n    if (bridge && bridge.clearCred) {\n      await bridge.clearCred();\n      idInputHud.value = '';\n      pwInputHud.value = '';\n      autoToggleBtn.style.borderColor = '#475569';\n      autoToggleBtn.style.color = '#e2e8f0';\n      autoToggleBtn.textContent = '\ud83d\udd11 \uc790\ub3d9\ub85c\uadf8\uc778';\n      setStatus('\ud83d\uddd1\ufe0f \uc800\uc7a5\ub41c \uc790\ub3d9 \ub85c\uadf8\uc778 \uc815\ubcf4\ub97c \uc0ad\uc81c\ud588\uc2b5\ub2c8\ub2e4.');\n    }\n  };\n\n  initAutoLogin(false);\n\n  function updateHudReady() {\n    if (running) return;\n    newBtn.disabled = false;\n    allBtn.disabled = false;\n    newBtn.style.opacity = '1';\n    allBtn.style.opacity = '1';\n    newBtn.style.cursor = 'pointer';\n    allBtn.style.cursor = 'pointer';\n    setStatus('\u2705 <b>\ubaa9\ub85d API \uac10\uc9c0 \uc644\ub8cc!</b> \uc544\ub798 \ubc84\ud2bc \ud55c \ubc88\ub9cc \ub204\ub974\uba74 SideNote\ub85c \ubc14\ub85c \ubc18\uc601\ub429\ub2c8\ub2e4.');\n  }\n\n  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));\n  const fmtDate = (ts) => {\n    if (!ts) return '';\n    const d = new Date(Number(ts));\n    if (isNaN(d.getTime())) return String(ts).slice(0, 10);\n    return new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);\n  };\n\n  async function apiJson(url, opts = {}) {\n    const mergedHeaders = {\n      Accept: 'application/json',\n      ...savedHeaders,\n      ...(listMeta && listMeta.headers ? listMeta.headers : {}),\n      ...(opts.headers || {})\n    };\n    if (opts.body && !mergedHeaders['Content-Type'] && !mergedHeaders['content-type']) {\n      mergedHeaders['Content-Type'] = 'application/json';\n    }\n    const res = await fetch(url, {\n      credentials: 'include',\n      ...opts,\n      headers: mergedHeaders\n    });\n    if (!res.ok) return { __httpError: res.status };\n    try { return await res.json(); } catch { return null; }\n  }\n\n  function extractMerchantBasic(item) {\n    const mrchId = String(item.id || item.mrchPartyId || item.mrchId || item.partyId || '').trim();\n    const bizNo = String(item.bizrno || item.bizrNo || item.bizNo || '').replace(/[^0-9]/g, '');\n    const name = String(item.mrchNm || item.cmpNm || item.name || '').trim();\n    const ownerName = String(item.rprsntvNm || item.repNm || item.ownerNm || item.ceoNm || '').trim();\n    const tel = String(item.telno || item.telNo || item.mrchTelno || '').trim();\n    const mobile = String(item.mbtlnum || item.hpNo || item.mobile || item.rprsntvMbtlnum || '').trim();\n    const road = String(item.roadNmAddr || item.rdnmadr || item.addr || item.address || '').trim();\n    const detail = String(item.dtlAddr || item.detailAddr || item.addrDtl || '').trim();\n    const address = [road, detail].filter(Boolean).join(' ').trim();\n    const van = String(item.vanNm || item.vanCdNm || item.van || '').trim();\n    const bizCategory = String(item.bizcndNm || item.bizCategory || '').trim();\n    const bizItem = String(item.indutyNm || item.bizItem || '').trim();\n    const bizStatus = String(item.mrchStsNm || item.bizStsNm || item.stsNm || '').trim();\n    const openDate = fmtDate(item.openDt || item.opbizDe || item.creatDt || '');\n    return {\n      mrchPartyId: mrchId,\n      bizId: mrchId,\n      vzon_id: mrchId,\n      bizNo,\n      name,\n      ownerName,\n      tel,\n      mobile,\n      address,\n      van,\n      bizCategory,\n      bizItem,\n      bizStatus,\n      openDate\n    };\n  }\n\n  async function fetchEquipAndHistory(mrchId) {\n    const prodRes = await apiJson(`https://www.vzon.co.kr/api/merchant/${mrchId}/product/sumlist`);\n    const equipOk = Boolean(prodRes && !prodRes.__httpError);\n    const rawProds = equipOk ? (prodRes?._embedded?.products || []) : [];\n    const installedEquipments = rawProds\n      .filter((p) => (Number(p.prodQty || 0) - Number(p.terminatingQty || 0)) > 0 || Number(p.prodQty || 0) > 0)\n      .map((p) => ({\n        name: String(p.prodNm || '').trim(),\n        category: String(p.prodCtgNm || '').trim(),\n        qty: Number(p.prodQty || 1),\n        old: Boolean(p.prodOld),\n        contract: p.cntrctClCd === 'CNTRCT_RENT' ? '\uc784\ub300' : (p.cntrctClCd ? '\ud310\ub9e4/\uae30\ud0c0' : '')\n      }))\n      .filter((p) => p.name);\n\n    const evRes = await apiJson(`https://www.vzon.co.kr/api/merchant/${mrchId}/eventlist`);\n    const histOk = Boolean(evRes && !evRes.__httpError);\n    const rawEvs = histOk ? (evRes?._embedded?.merchantEventDToes || []).slice(0, 12) : [];\n    const supportHistory = [];\n    if (rawEvs.length > 0) {\n      for (let i = 0; i < rawEvs.length; i += 6) {\n        const slice = rawEvs.slice(i, i + 6);\n        const sumRes = await apiJson(`https://www.vzon.co.kr/api/merchant/${mrchId}/history/summary`, {\n          method: 'POST',\n          body: JSON.stringify({\n            events: slice.map((e) => ({ orderTypeRefCd: e.orderTypeRefCd, orderId: e.orderId }))\n          })\n        });\n        const hist = sumRes?._embedded?.merchantHistories || [];\n        if (hist.length > 0) {\n          for (const h of hist) {\n            const d = h.orderDetail || {};\n            const execs = Array.isArray(d.listExecute) ? d.listExecute : [];\n            const execText = execs.map((ex) => String(ex.execCnts || '').trim()).filter(Boolean).join('\\n');\n            const summary = [String(d.reqCnts || '').trim(), String(d.weffCnts || '').trim(), execText].filter(Boolean).join(' / ');\n            supportHistory.push({\n              date: fmtDate(h.creatDt),\n              type: d.weffItemNm2 || d.weffItemNm || h.orderTypeRefCd || '',\n              status: d.stsNm || '',\n              summary: summary.slice(0, 300)\n            });\n          }\n        } else {\n          for (const e of slice) {\n            supportHistory.push({\n              date: fmtDate(e.creatDt),\n              type: e.weffItemTypeNm2 || e.orderTypeRefCd || '',\n              status: e.stsNm || '',\n              summary: String(e.reqCnts || '').trim().slice(0, 300)\n            });\n          }\n        }\n        await sleep(30);\n      }\n    }\n    return { installedEquipments, supportHistory, equipOk, histOk };\n  }\n\n  async function startSync(onlyNew) {\n    if (running || !listMeta) return;\n    running = true;\n    newBtn.disabled = true;\n    allBtn.disabled = true;\n    newBtn.style.opacity = '0.5';\n    allBtn.style.opacity = '0.5';\n\n    try {\n      setStatus('\ud83d\udcc4 \uac00\ub9f9\uc810 \uc804\uccb4 \ubaa9\ub85d \ubd88\ub7ec\uc624\ub294 \uc911...');\n      let bodyObj = {};\n      try { bodyObj = listMeta.body ? JSON.parse(listMeta.body) : {}; } catch {}\n\n      const allRaw = [];\n      const seen = new Set();\n      let pageNo = 1, maxPageNo = 1;\n      const pageSize = 100;\n      while (pageNo <= maxPageNo && pageNo <= 200) {\n        const reqBody = { ...bodyObj, pageNo, pageSize };\n        const data = await apiJson(listMeta.url, {\n          method: listMeta.method,\n          body: listMeta.method === 'GET' ? undefined : JSON.stringify(reqBody)\n        });\n        if (!data || data.__httpError) {\n          throw new Error(`\ubaa9\ub85d \uc870\ud68c \uc2e4\ud328 (HTTP ${data ? data.__httpError : '\ub124\ud2b8\uc6cc\ud06c'}) \u2014 \uac80\uc0c9\ucc3d\uc5d0\uc11c Enter\ub97c \ud55c \ubc88 \ub354 \ub20c\ub7ec\uc8fc\uc138\uc694.`);\n        }\n        const list = data.results || data.content || data.list || (data._embedded ? Object.values(data._embedded)[0] : []) || [];\n        if (!Array.isArray(list) || !list.length) break;\n        for (const item of list) {\n          const basic = extractMerchantBasic(item);\n          if (!basic.mrchPartyId || seen.has(basic.mrchPartyId)) continue;\n          seen.add(basic.mrchPartyId);\n          allRaw.push(basic);\n        }\n        maxPageNo = Number(data.pagingInfo?.maxPageNo || data.totalPages || (list.length < pageSize ? pageNo : pageNo + 1));\n        setStatus(`\ud83d\udcc4 \ubaa9\ub85d \uc218\uc9d1 \uc911... ${pageNo}/${maxPageNo} \ud398\uc774\uc9c0 (\ub204\uc801 ${allRaw.length}\uacf3)`);\n        pageNo++;\n        await sleep(70);\n      }\n\n      let targets = allRaw;\n      if (onlyNew && window.__sideNoteVzonBridge && window.__sideNoteVzonBridge.getExistingKeys) {\n        const existing = await window.__sideNoteVzonBridge.getExistingKeys();\n        const bizSet = new Set(existing?.bizNos || []);\n        const idSet = new Set(existing?.vzonIds || []);\n        const nameSet = new Set(existing?.names || []);\n        targets = allRaw.filter((m) => {\n          const hasBiz = m.bizNo && bizSet.has(m.bizNo);\n          const hasId = m.vzon_id && idSet.has(m.vzon_id);\n          const hasName = m.name && nameSet.has(m.name.toLowerCase());\n          return !(hasBiz || hasId || hasName);\n        });\n        if (targets.length === 0) {\n          setStatus(`\u2705 \uc774\ubbf8 \ucd5c\uc2e0 \uc0c1\ud0dc\uc785\ub2c8\ub2e4! (\uc804\uccb4 ${allRaw.length}\uacf3 \uc911 \uc2e0\uaddc \uc5c5\uccb4 0\uacf3)`);\n          running = false;\n          updateHudReady();\n          return;\n        }\n      }\n\n      setStatus(`\ud83d\udd27 ${onlyNew ? '\uc2e0\uaddc ' : '\uc804\uccb4 '}<b>${targets.length}\uacf3</b> \uc7a5\ube44\u00b7\uc774\ub825 \uc218\uc9d1 \uc911... (0/${targets.length})`);\n      const results = [];\n      let done = 0;\n      const queue = [...targets];\n      async function worker() {\n        while (queue.length > 0) {\n          const m = queue.shift();\n          const detail = await fetchEquipAndHistory(m.mrchPartyId);\n          results.push({ ...m, ...detail });\n          done++;\n          if (done % 5 === 0 || done === targets.length) {\n            setStatus(`\ud83d\udd27 ${onlyNew ? '\uc2e0\uaddc ' : '\uc804\uccb4 '}\uc218\uc9d1 \uc911... <b>${done}/${targets.length}\uacf3</b> (${Math.round((done / targets.length) * 100)}%)`);\n          }\n          await sleep(30);\n        }\n      }\n      await Promise.all([worker(), worker(), worker(), worker()]);\n\n      setStatus(`\ud83d\ude80 SideNote DB\ub85c ${results.length}\uacf3 \uc804\uc1a1 \uc911...`);\n      const payload = {\n        type: 'vzon_full_sync',\n        mode: onlyNew ? 'new_only' : 'all',\n        exportedAt: new Date().toISOString(),\n        count: results.length,\n        merchants: results\n      };\n      if (window.__sideNoteVzonBridge && window.__sideNoteVzonBridge.submitSyncData) {\n        await window.__sideNoteVzonBridge.submitSyncData(payload);\n        setStatus(`\u2705 <b>${results.length}\uacf3 \ub3d9\uae30\ud654 \uc804\uc1a1 \uc644\ub8cc!</b> SideNote \ud654\uba74\uc744 \ud655\uc778\ud558\uc138\uc694.`);\n      }\n    } catch (err) {\n      setStatus(`\u26a0\ufe0f \uc624\ub958: ${err && err.message ? err.message : String(err)}`);\n    } finally {\n      running = false;\n      updateHudReady();\n    }\n  }\n\n  newBtn.onclick = () => startSync(true);\n  allBtn.onclick = () => startSync(false);\n})();\n";

ipcMain.handle('dock:open-vzon-sync', (_event, opts) => {
  if (opts && opts.existingKeys) {
    vzonExistingKeys = opts.existingKeys;
  }
  const appIcon = path.join(__dirname, 'icon.png');
  if (vzonWin && !vzonWin.isDestroyed()) {
    if (vzonWin.isMinimized()) vzonWin.restore();
    vzonWin.show();
    vzonWin.focus();
    vzonWin.webContents.executeJavaScript(VZON_INJECT_SCRIPT).catch(() => {});
    return true;
  }
  vzonWin = new BrowserWindow({
    width: 1240,
    height: 840,
    minWidth: 920,
    minHeight: 620,
    title: 'SideNote · V-ZON 원클릭 동기화',
    icon: fs.existsSync(appIcon) ? appIcon : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      partition: 'persist:vzon',
      preload: path.join(__dirname, 'vzonPreload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  vzonWin.webContents.on('did-finish-load', () => {
    const curUrl = vzonWin && !vzonWin.isDestroyed() ? vzonWin.webContents.getURL() : '';
    if (curUrl.includes('vzon.co.kr')) {
      vzonWin.webContents.executeJavaScript(VZON_INJECT_SCRIPT).catch(() => {});
    }
  });
  vzonWin.on('closed', () => {
    vzonWin = null;
  });
  vzonWin.loadURL('https://www.vzon.co.kr/web/app/index.html');
  return true;
});

ipcMain.handle('dock:vzon-sync-get-keys', () => vzonExistingKeys);

ipcMain.handle('dock:vzon-sync-submit', (_event, payload) => {
  if (win && !win.isDestroyed()) {
    win.webContents.send('dock:vzon-sync-data', payload);
    toggleExpandState(true);
  }
  return true;
});

ipcMain.handle('dock:vzon-sync-close', () => {
  if (vzonWin && !vzonWin.isDestroyed()) vzonWin.close();
  return true;
});

function getVzonCredPath() {
  return path.join(app.getPath('userData'), 'vzon-cred.enc');
}

ipcMain.handle('dock:vzon-get-cred', () => {
  try {
    const p = getVzonCredPath();
    if (!fs.existsSync(p)) return { hasCred: false };
    const raw = fs.readFileSync(p);
    let text = '';
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      text = safeStorage.decryptString(raw);
    } else {
      text = raw.toString('utf8');
    }
    const parsed = JSON.parse(text);
    if (parsed && parsed.id && parsed.pw) {
      return { hasCred: true, id: String(parsed.id), pw: String(parsed.pw), autoLogin: parsed.autoLogin !== false };
    }
  } catch {
    // ignore corrupt/key-changed file
  }
  return { hasCred: false };
});

ipcMain.handle('dock:vzon-save-cred', (_event, cred) => {
  try {
    const p = getVzonCredPath();
    const payload = JSON.stringify({
      id: String(cred?.id || '').trim(),
      pw: String(cred?.pw || '').trim(),
      autoLogin: cred?.autoLogin !== false
    });
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      fs.writeFileSync(p, safeStorage.encryptString(payload));
    } else {
      fs.writeFileSync(p, payload, 'utf8');
    }
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('dock:vzon-clear-cred', () => {
  try {
    const p = getVzonCredPath();
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch {}
  return true;
});

ipcMain.handle('dock:close', () => app.quit());

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});
