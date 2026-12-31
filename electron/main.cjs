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
    const nextVer = res?.updateInfo?.version || '';
    if (manual) {
      if (!nextVer || nextVer === app.getVersion()) {
        dialog.showMessageBox(win || undefined, {
          type: 'info',
          title: '최신 버전입니다',
          message: `현재 설치된 SideNote v${app.getVersion()}이 최신 버전입니다.`
        });
      } else {
        dialog.showMessageBox(win || undefined, {
          type: 'info',
          title: '새 버전 발견',
          message: `SideNote v${nextVer} 버전을 다운로드 중입니다.\n다운로드가 완료되면 설치 안내 창이 자동으로 뜹니다.`
        });
      }
    }
    return { ok: true, version: nextVer || app.getVersion() };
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
const VZON_INJECT_SCRIPT = "\n(() => {\n  if (window.__snVzonHudInstalled) return;\n  window.__snVzonHudInstalled = true;\n\n  const FORBIDDEN_HDR = /^(host|origin|referer|content-length|user-agent|cookie|connection|accept-encoding|sec-)/i;\n  const savedHeaders = {};\n  let listMeta = null;\n  let running = false;\n\n  // \uc790\ub3d9 \ud559\uc2b5\ub41c \uc0c1\uc138 API \ud15c\ud50c\ub9bf: [{ key, method, urlTpl, bodyTpl }]\n  const learnedDetailSpecs = [];\n  const debugApiLog = [];\n\n  const SIDO_RE = /^(\uc11c\uc6b8|\ubd80\uc0b0|\ub300\uad6c|\uc778\ucc9c|\uad11\uc8fc|\ub300\uc804|\uc6b8\uc0b0|\uc138\uc885|\uacbd\uae30|\uac15\uc6d0|\ucda9\ubd81|\ucda9\ub0a8|\ucda9\uccad|\uc804\ubd81|\uc804\ub0a8|\uc804\ub77c|\uacbd\ubd81|\uacbd\ub0a8|\uacbd\uc0c1|\uc81c\uc8fc)/;\n  const FULL_ADDR_RE = /(\uc11c\uc6b8|\ubd80\uc0b0|\ub300\uad6c|\uc778\ucc9c|\uad11\uc8fc|\ub300\uc804|\uc6b8\uc0b0|\uc138\uc885|\uacbd\uae30|\uac15\uc6d0|\ucda9\ubd81|\ucda9\ub0a8|\ucda9\uccad|\uc804\ubd81|\uc804\ub0a8|\uc804\ub77c|\uacbd\ubd81|\uacbd\ub0a8|\uacbd\uc0c1|\uc81c\uc8fc).{2,}(\ub85c|\uae38|\ub3d9|\uc74d|\uba74|\ub9ac|\uac00)\\s*\\d/;\n  const VAN_TOKEN_RE = /\\b(NICE|KICC|KPN|KIS|KFTC|KSNET|JTNET|KOVAN|DAOU|SMARTRO|FDIK|KOCES)\\b/i;\n\n  function learnFromInterceptedCall(method, rawUrl, rawBody, respText) {\n    try {\n      if (!rawUrl || !/\\/api\\//i.test(rawUrl)) return;\n      const fullUrl = rawUrl.startsWith('http') ? rawUrl : (location.origin + (rawUrl.startsWith('/') ? rawUrl : '/' + rawUrl));\n      if (/\\/api\\/merchant\\/(search|list|find|customer|page|group|stat|count|code)/i.test(fullUrl)) return;\n      if (/(product\\/sumlist|eventlist|history\\/summary|groupv2|file|attach|image|photo)/i.test(fullUrl)) return;\n\n      let json = null;\n      if (respText && (respText.trim().startsWith('{') || respText.trim().startsWith('['))) {\n        try { json = JSON.parse(respText); } catch {}\n      }\n\n      if (debugApiLog.length < 30) {\n        const topKeys = json && typeof json === 'object' && !Array.isArray(json) ? Object.keys(json).slice(0, 15) : [];\n        debugApiLog.push({ method, url: fullUrl, hasBody: Boolean(rawBody), keys: topKeys });\n      }\n\n      // \uc751\ub2f5\uc5d0 \uc8fc\uc18c/\uc804\ud654/\ub300\ud45c\uc790/VAN \uc815\ubcf4\uac00 \ub4e4\uc5b4\uc788\ub294\uc9c0 \ud655\uc778\n      const hasUsefulData = Boolean(\n        respText && (\n          FULL_ADDR_RE.test(respText) ||\n          /01[016789]-?\\d{3,4}-?\\d{4}/.test(respText) ||\n          VAN_TOKEN_RE.test(respText) ||\n          /(rprsntv|owner|repNm|ceoNm|roadNmAddr|rdnmadr|telno|mbtlnum)/i.test(respText)\n        )\n      );\n\n      // URL \uacbd\ub85c \ub610\ub294 \ucffc\ub9ac \ub610\ub294 body\uc5d0\uc11c \uc22b\uc790 ID(5~10\uc790\ub9ac) \uce58\ud658\ud574 \ud15c\ud50c\ub9bf\ud654\n      let urlTpl = fullUrl;\n      let bodyTpl = typeof rawBody === 'string' ? rawBody : '';\n      let matchedId = '';\n\n      const pathIdMatch = fullUrl.match(/\\/(\\d{4,10})(?=\\/|\\?|$)/);\n      if (pathIdMatch) {\n        matchedId = pathIdMatch[1];\n        urlTpl = fullUrl.replace(new RegExp(`/${matchedId}(?=/|\\\\?|$)`), '/{id}');\n      } else {\n        const qsIdMatch = fullUrl.match(/([?&](?:id|mrchId|mrchPartyId|partyId|bizId)=)(\\d{4,10})/i);\n        if (qsIdMatch) {\n          matchedId = qsIdMatch[2];\n          urlTpl = fullUrl.replace(qsIdMatch[0], `${qsIdMatch[1]}{id}`);\n        } else if (bodyTpl) {\n          const bIdMatch = bodyTpl.match(/(\"(?:id|mrchId|mrchPartyId|partyId|bizId)\"\\s*:\\s*\"?)(\\d{4,10})(\"?)/i);\n          if (bIdMatch) {\n            matchedId = bIdMatch[2];\n            bodyTpl = bodyTpl.replace(bIdMatch[0], `${bIdMatch[1]}{id}${bIdMatch[3]}`);\n          }\n        }\n      }\n\n      if (matchedId && (hasUsefulData || /\\/api\\/(merchant|party|customer|biz)/i.test(fullUrl))) {\n        const specKey = `${method.toUpperCase()} ${urlTpl} ${bodyTpl ? 'BODY' : ''}`;\n        if (!learnedDetailSpecs.some((s) => s.key === specKey)) {\n          learnedDetailSpecs.unshift({ key: specKey, method: method.toUpperCase(), urlTpl, bodyTpl, useful: hasUsefulData });\n          if (learnedDetailSpecs.length > 10) learnedDetailSpecs.pop();\n        }\n      }\n    } catch {}\n  }\n\n  const origOpen = XMLHttpRequest.prototype.open;\n  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;\n  const origSend = XMLHttpRequest.prototype.send;\n\n  XMLHttpRequest.prototype.open = function(m, u) {\n    this.__snMethod = String(m || 'GET').toUpperCase();\n    this.__snUrl = String(u || '');\n    this.__snHeaders = {};\n    return origOpen.apply(this, arguments);\n  };\n  XMLHttpRequest.prototype.setRequestHeader = function(k, v) {\n    if (k && !FORBIDDEN_HDR.test(k)) {\n      savedHeaders[k] = v;\n      if (this.__snHeaders) this.__snHeaders[k] = v;\n    }\n    return origSetHeader.apply(this, arguments);\n  };\n  XMLHttpRequest.prototype.send = function(body) {\n    const u = this.__snUrl || '';\n    const m = this.__snMethod || 'GET';\n    if (/\\/api\\/merchant\\/(search|list|find|customer|page)/i.test(u) && !/tid\\/web|groupv2|eventlist|product|history/i.test(u)) {\n      listMeta = {\n        url: u.startsWith('http') ? u : (location.origin + (u.startsWith('/') ? u : '/' + u)),\n        method: m || 'PUT',\n        body: body,\n        headers: { ...savedHeaders, ...(this.__snHeaders || {}) }\n      };\n      enableSyncButtons(true);\n    } else if (/\\/api\\//i.test(u)) {\n      this.addEventListener('load', () => {\n        try {\n          if (this.status >= 200 && this.status < 300) {\n            learnFromInterceptedCall(m, u, body, typeof this.responseText === 'string' ? this.responseText : '');\n          }\n        } catch {}\n      });\n    }\n    return origSend.apply(this, arguments);\n  };\n\n  // Floating HUD\n  const hud = document.createElement('div');\n  hud.id = '__snVzonHud';\n  hud.style.cssText = 'position:fixed;top:10px;right:14px;z-index:2147483647;background:#0f172a;color:#f8fafc;border:1.5px solid #38bdf8;border-radius:12px;padding:10px 12px;box-shadow:0 10px 28px rgba(0,0,0,0.35);font-family:\"Malgun Gothic\",sans-serif;font-size:12px;min-width:325px;max-width:390px;word-break:keep-all;';\n  hud.innerHTML = `\n    <div style=\"display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:6px;\">\n      <strong style=\"color:#38bdf8;font-size:12.5px;white-space:nowrap;\">\u26a1 SideNote \u00b7 V-ZON \ub3d9\uae30\ud654</strong>\n      <div style=\"display:flex;align-items:center;gap:4px;\">\n        <button id=\"__snAutoLoginToggle\" style=\"background:#1e293b;border:1px solid #475569;color:#e2e8f0;border-radius:6px;cursor:pointer;font-size:10.5px;font-weight:700;padding:2px 6px;white-space:nowrap;\">\ud83d\udd11 \uc790\ub3d9\ub85c\uadf8\uc778</button>\n        <button id=\"__snVzonCloseBtn\" style=\"background:transparent;border:none;color:#94a3b8;cursor:pointer;font-size:13px;font-weight:700;padding:0 4px;\">\u2715</button>\n      </div>\n    </div>\n    <div id=\"__snAutoLoginPanel\" style=\"display:none;background:#1e293b;border:1px solid #334155;border-radius:8px;padding:8px;margin-bottom:8px;\">\n      <div style=\"font-size:10.5px;color:#94a3b8;margin-bottom:5px;line-height:1.4;\">\n        \ud83d\udd12 \uc774 PC\uc5d0\ub9cc \uc554\ud638\ud654 \uc800\uc7a5\ub429\ub2c8\ub2e4 (\uc11c\ubc84 \uc804\uc1a1 \uc548 \ud568). \ub2e4\uc74c\ubd80\ud130 \ucc3d\uc744 \uc5f4\uba74 \uc790\ub3d9 \ub85c\uadf8\uc778\ub429\ub2c8\ub2e4.\n      </div>\n      <div style=\"display:flex;flex-direction:column;gap:5px;\">\n        <input id=\"__snVzonId\" type=\"text\" placeholder=\"V-ZON \uc544\uc774\ub514\" style=\"width:100%;box-sizing:border-box;padding:5px 7px;border-radius:6px;border:1px solid #475569;background:#0f172a;color:#f8fafc;font-size:11.5px;\" />\n        <input id=\"__snVzonPw\" type=\"password\" placeholder=\"V-ZON \ube44\ubc00\ubc88\ud638\" style=\"width:100%;box-sizing:border-box;padding:5px 7px;border-radius:6px;border:1px solid #475569;background:#0f172a;color:#f8fafc;font-size:11.5px;\" />\n        <div style=\"display:flex;gap:5px;\">\n          <button id=\"__snSaveCredBtn\" style=\"flex:1;padding:5px 7px;border-radius:6px;border:none;background:#10b981;color:#fff;font-weight:700;font-size:11px;cursor:pointer;\">\uc800\uc7a5 & \ubc14\ub85c \ub85c\uadf8\uc778</button>\n          <button id=\"__snClearCredBtn\" style=\"padding:5px 8px;border-radius:6px;border:1px solid #64748b;background:transparent;color:#cbd5e1;font-size:11px;cursor:pointer;\">\uc0ad\uc81c</button>\n        </div>\n      </div>\n    </div>\n    <div id=\"__snVzonStatus\" style=\"font-size:11px;color:#cbd5e1;line-height:1.45;margin-bottom:8px;\">\n      \ub85c\uadf8\uc778 \ud6c4 \uc67c\ucabd <b>\uac00\ub9f9\uc810 \uac80\uc0c9\ucc3d\uc5d0\uc11c Enter</b>\ub97c \ud55c \ubc88 \ub204\ub974\uba74 \ub3d9\uae30\ud654 \ubc84\ud2bc\uc774 \ucf1c\uc9d1\ub2c8\ub2e4.\n    </div>\n    <div style=\"display:flex;gap:5px;\">\n      <button id=\"__snSyncNewBtn\" disabled style=\"flex:1;padding:7px 8px;border-radius:8px;border:none;background:#0284c7;color:#fff;font-weight:700;font-size:11.5px;cursor:not-allowed;opacity:0.45;white-space:nowrap;\">\u26a1 \uc2e0\uaddc\u00b7\ubcc0\uacbd \ub3d9\uae30\ud654</button>\n      <button id=\"__snSyncAllBtn\" disabled style=\"flex:1;padding:7px 8px;border-radius:8px;border:1px solid #475569;background:#1e293b;color:#e2e8f0;font-weight:700;font-size:11.5px;cursor:not-allowed;opacity:0.45;white-space:nowrap;\">\ud83d\udd04 \uc804\uccb4 \ub3d9\uae30\ud654</button>\n    </div>\n    <div style=\"display:flex;gap:5px;margin-top:5px;\">\n      <button id=\"__snSyncCurrentDomBtn\" style=\"flex:1;padding:5px 7px;border-radius:7px;border:1px solid #0d9488;background:rgba(13,148,136,0.2);color:#5eead4;font-weight:700;font-size:11px;cursor:pointer;white-space:nowrap;\">\ud83d\udccc \ud604\uc7ac \uc5f4\ub9b0 1\uacf3 \uc989\uc2dc \ubc18\uc601</button>\n      <button id=\"__snCopyDiagBtn\" style=\"padding:5px 8px;border-radius:7px;border:1px solid #475569;background:#1e293b;color:#94a3b8;font-weight:700;font-size:10.5px;cursor:pointer;white-space:nowrap;\">\ud83d\udd0d \uc9c4\ub2e8\ubcf5\uc0ac</button>\n    </div>\n  `;\n  document.body.appendChild(hud);\n\n  const statusEl = document.getElementById('__snVzonStatus');\n  const newBtn = document.getElementById('__snSyncNewBtn');\n  const allBtn = document.getElementById('__snSyncAllBtn');\n  const curDomBtn = document.getElementById('__snSyncCurrentDomBtn');\n  const copyDiagBtn = document.getElementById('__snCopyDiagBtn');\n  const autoToggleBtn = document.getElementById('__snAutoLoginToggle');\n  const autoPanel = document.getElementById('__snAutoLoginPanel');\n  const idInputHud = document.getElementById('__snVzonId');\n  const pwInputHud = document.getElementById('__snVzonPw');\n  const saveCredBtn = document.getElementById('__snSaveCredBtn');\n  const clearCredBtn = document.getElementById('__snClearCredBtn');\n\n  document.getElementById('__snVzonCloseBtn').onclick = () => {\n    if (window.__sideNoteVzonBridge && window.__sideNoteVzonBridge.closeWindow) {\n      window.__sideNoteVzonBridge.closeWindow();\n    } else {\n      hud.remove();\n    }\n  };\n\n  autoToggleBtn.onclick = () => {\n    autoPanel.style.display = autoPanel.style.display === 'none' ? 'block' : 'none';\n  };\n\n  function setStatus(html) {\n    if (statusEl) statusEl.innerHTML = html;\n  }\n\n  function enableSyncButtons(updateMsg) {\n    if (running) return;\n    newBtn.disabled = false;\n    allBtn.disabled = false;\n    newBtn.style.opacity = '1';\n    allBtn.style.opacity = '1';\n    newBtn.style.cursor = 'pointer';\n    allBtn.style.cursor = 'pointer';\n    if (updateMsg) {\n      setStatus('\u2705 <b>\ubaa9\ub85d API \uac10\uc9c0 \uc644\ub8cc!</b> \uc2e0\uaddc\u00b7\uc0c1\ud638\ubcc0\uacbd\u00b7\ub204\ub77d \uc815\ubcf4\uae4c\uc9c0 \ud55c \ubc88\uc5d0 \ubc18\uc601\ub429\ub2c8\ub2e4.');\n    }\n  }\n\n  function setNativeValue(el, val) {\n    const proto = Object.getPrototypeOf(el);\n    const desc = Object.getOwnPropertyDescriptor(proto, 'value') || Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');\n    if (desc && desc.set) desc.set.call(el, val);\n    else el.value = val;\n    el.dispatchEvent(new Event('input', { bubbles: true }));\n    el.dispatchEvent(new Event('change', { bubbles: true }));\n  }\n\n  function isVisible(el) {\n    if (!el) return false;\n    const r = el.getBoundingClientRect();\n    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';\n  }\n\n  function fillAndSubmitVzonLogin(id, pw) {\n    const allInputs = Array.from(document.querySelectorAll('input')).filter((el) => !hud.contains(el) && isVisible(el));\n    const pwEl = allInputs.find((el) => el.type === 'password');\n    if (!pwEl) return false;\n    const pwIdx = allInputs.indexOf(pwEl);\n    const idEl = allInputs.slice(0, pwIdx).reverse().find((el) => /^(text|email|tel|search)$/i.test(el.type || 'text'));\n    if (!idEl) return false;\n\n    setNativeValue(idEl, id);\n    setNativeValue(pwEl, pw);\n\n    const form = pwEl.closest('form') || document;\n    const btns = Array.from(form.querySelectorAll('button, input[type=\"submit\"], a')).filter((el) => !hud.contains(el) && isVisible(el));\n    const loginBtn =\n      btns.find((b) => /\ub85c\uadf8\uc778|login|sign\\s*in/i.test((b.innerText || b.value || '').trim())) ||\n      btns.find((b) => b.type === 'submit');\n    if (loginBtn) {\n      setTimeout(() => loginBtn.click(), 180);\n      return true;\n    }\n    pwEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));\n    return true;\n  }\n\n  async function initAutoLogin(forceRun) {\n    const bridge = window.__sideNoteVzonBridge;\n    if (!bridge || !bridge.getSavedCred) return;\n    const cred = await bridge.getSavedCred();\n    if (cred && cred.hasCred) {\n      if (idInputHud && !idInputHud.value) idInputHud.value = cred.id || '';\n      if (pwInputHud && !pwInputHud.value) pwInputHud.value = cred.pw || '';\n      autoToggleBtn.style.borderColor = '#10b981';\n      autoToggleBtn.style.color = '#6ee7b7';\n      autoToggleBtn.textContent = '\ud83d\udd11 \uc790\ub3d9ON';\n\n      const lastTry = Number(sessionStorage.getItem('__snVzonAutoLoginTs') || '0');\n      if (!forceRun && Date.now() - lastTry < 15000) return;\n\n      let tries = 0;\n      const timer = setInterval(() => {\n        tries++;\n        if (listMeta || Object.keys(savedHeaders).length > 0) { clearInterval(timer); return; }\n        const ok = fillAndSubmitVzonLogin(cred.id, cred.pw);\n        if (ok) {\n          sessionStorage.setItem('__snVzonAutoLoginTs', String(Date.now()));\n          setStatus('\ud83d\udd11 \uc800\uc7a5\ub41c \uacc4\uc815\uc73c\ub85c \uc790\ub3d9 \ub85c\uadf8\uc778 \uc911...');\n          clearInterval(timer);\n        } else if (tries >= 10) {\n          clearInterval(timer);\n        }\n      }, 450);\n    }\n  }\n\n  saveCredBtn.onclick = async () => {\n    const id = (idInputHud.value || '').trim();\n    const pw = (pwInputHud.value || '').trim();\n    if (!id || !pw) {\n      setStatus('\u26a0\ufe0f \uc544\uc774\ub514\uc640 \ube44\ubc00\ubc88\ud638\ub97c \ubaa8\ub450 \uc785\ub825\ud574 \uc8fc\uc138\uc694.');\n      return;\n    }\n    const bridge = window.__sideNoteVzonBridge;\n    if (bridge && bridge.saveCred) {\n      await bridge.saveCred({ id, pw, autoLogin: true });\n      autoPanel.style.display = 'none';\n      autoToggleBtn.style.borderColor = '#10b981';\n      autoToggleBtn.style.color = '#6ee7b7';\n      autoToggleBtn.textContent = '\ud83d\udd11 \uc790\ub3d9ON';\n      setStatus('\u2705 \uc790\ub3d9 \ub85c\uadf8\uc778 \uc800\uc7a5 \uc644\ub8cc! \ub85c\uadf8\uc778 \uc2dc\ub3c4 \uc911...');\n      sessionStorage.removeItem('__snVzonAutoLoginTs');\n      initAutoLogin(true);\n    }\n  };\n\n  clearCredBtn.onclick = async () => {\n    const bridge = window.__sideNoteVzonBridge;\n    if (bridge && bridge.clearCred) {\n      await bridge.clearCred();\n      idInputHud.value = '';\n      pwInputHud.value = '';\n      autoToggleBtn.style.borderColor = '#475569';\n      autoToggleBtn.style.color = '#e2e8f0';\n      autoToggleBtn.textContent = '\ud83d\udd11 \uc790\ub3d9\ub85c\uadf8\uc778';\n      setStatus('\ud83d\uddd1\ufe0f \uc800\uc7a5\ub41c \uc790\ub3d9 \ub85c\uadf8\uc778 \uc815\ubcf4\ub97c \uc0ad\uc81c\ud588\uc2b5\ub2c8\ub2e4.');\n    }\n  };\n\n  initAutoLogin(false);\n\n  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));\n  const fmtDate = (ts) => {\n    if (!ts) return '';\n    const s = String(ts).trim();\n    if (/^\\d{4}-\\d{2}-\\d{2}/.test(s)) return s.slice(0, 10);\n    if (/^\\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;\n    const d = new Date(Number(ts));\n    if (isNaN(d.getTime())) return s.slice(0, 10);\n    return new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);\n  };\n\n  function cleanStr(v) {\n    if (v == null) return '';\n    const s = String(v)\n      .replace(/&amp;/g, '&')\n      .replace(/&lt;/g, '<')\n      .replace(/&gt;/g, '>')\n      .replace(/&quot;/g, '\"')\n      .replace(/&#39;|&apos;/g, \"'\")\n      .replace(/&nbsp;/g, ' ')\n      .trim();\n    if (!s || /^[-\u2013\u2014\\s]+$/.test(s) || s.toLowerCase() === 'null' || s.toLowerCase() === 'undefined') return '';\n    return s;\n  }\n\n  function cleanPhone(v) {\n    const s = cleanStr(v);\n    if (!s) return '';\n    const digits = s.replace(/[^0-9]/g, '');\n    if (digits.length < 8 || digits.length > 12) return '';\n    if (!/^0|^1[568]/.test(digits)) return '';\n    if (digits.length === 11) return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;\n    if (digits.length === 10 && digits.startsWith('02')) return `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6)}`;\n    if (digits.length === 9 && digits.startsWith('02')) return `${digits.slice(0, 2)}-${digits.slice(2, 5)}-${digits.slice(5)}`;\n    if (digits.length === 10) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;\n    return s;\n  }\n\n  function flattenEntries(root) {\n    const entries = [];\n    const seen = new Set();\n    const walk = (node, path, depth) => {\n      if (!node || typeof node !== 'object' || depth > 5 || seen.has(node)) return;\n      seen.add(node);\n      if (Array.isArray(node)) {\n        const limit = Math.min(node.length, 6);\n        for (let i = 0; i < limit; i++) {\n          walk(node[i], `${path}[${i}]`, depth + 1);\n        }\n        return;\n      }\n      for (const k of Object.keys(node)) {\n        const v = node[k];\n        const nextPath = path ? `${path}.${k}` : k;\n        if (v == null) continue;\n        if (typeof v === 'string' || typeof v === 'number') {\n          const s = cleanStr(v);\n          if (s) entries.push({ key: k, path: nextPath, val: s });\n        } else if (typeof v === 'object') {\n          walk(v, nextPath, depth + 1);\n        }\n      }\n    };\n    walk(root, '', 0);\n    return entries;\n  }\n\n  async function apiJson(url, opts = {}) {\n    const mergedHeaders = {\n      Accept: 'application/json',\n      ...savedHeaders,\n      ...(listMeta && listMeta.headers ? listMeta.headers : {}),\n      ...(opts.headers || {})\n    };\n    if (opts.body && !mergedHeaders['Content-Type'] && !mergedHeaders['content-type']) {\n      mergedHeaders['Content-Type'] = 'application/json';\n    }\n    const res = await fetch(url, {\n      credentials: 'include',\n      ...opts,\n      headers: mergedHeaders\n    });\n    if (!res.ok) return { __httpError: res.status };\n    try { return await res.json(); } catch { return null; }\n  }\n\n  function extractMerchantFromEntries(root) {\n    const entries = flattenEntries(root);\n    const findExact = (keys) => {\n      for (const k of keys) {\n        const hit = entries.find((e) => e.key === k);\n        if (hit) return hit.val;\n      }\n      return '';\n    };\n\n    const mrchId = findExact(['mrchPartyId', 'mrchId', 'id', 'partyId']);\n    const rawBizId = findExact(['bizId', 'businessId']);\n    const bizNo = findExact(['bizrno', 'bizrNo', 'bizNo', 'businessNo', 'bizRegNo']).replace(/[^0-9]/g, '');\n    const name = findExact(['mrchNm', 'cmpNm', 'mrchName', 'storeNm', 'bizNm', 'name']);\n\n    let ownerName = findExact([\n      'rprsntvNm', 'rprsntvName', 'mrchRprsntvNm', 'mrchRepNm',\n      'repNm', 'repName', 'ownerNm', 'ownerName', 'ceoNm', 'ceoName',\n      'reprNm', 'rprsNm', 'prsntNm', 'rprsntNm', 'custRepNm', 'presNm'\n    ]);\n    if (!ownerName) {\n      const repEntry = entries.find((e) =>\n        /(rprs|rep|owner|ceo|pres|chief)/i.test(e.path) &&\n        /(nm|name)$/i.test(e.key) &&\n        !/mrch|cmp|corp|van|prod|item|sts|type|cd/i.test(e.key) &&\n        e.val.length >= 2 && e.val.length <= 20\n      );\n      if (repEntry) ownerName = repEntry.val;\n    }\n\n    let tel = '';\n    let mobile = '';\n    const phoneKeyCandidates = entries.filter((e) =>\n      /(tel|phone|mbtl|hp|mobile|cell|hndphn|call)/i.test(e.key) &&\n      !/fax|zip|post/i.test(e.key)\n    );\n    for (const e of phoneKeyCandidates) {\n      const p = cleanPhone(e.val);\n      if (!p) continue;\n      const digits = p.replace(/[^0-9]/g, '');\n      if (/^01[016789]/.test(digits)) {\n        if (!mobile) mobile = p;\n      } else {\n        if (!tel) tel = p;\n      }\n    }\n    if (!mobile || !tel) {\n      for (const e of entries) {\n        if (/biz|corp|reg|zip|post|fax|tid|id|dt|date|birth|acct|accnt|card|seq|cnt|amt|price|qty/i.test(e.key)) continue;\n        if (!/^0\\d{1,2}-?\\d{3,4}-?\\d{4}$/.test(e.val)) continue;\n        const p = cleanPhone(e.val);\n        if (!p) continue;\n        const digits = p.replace(/[^0-9]/g, '');\n        if (/^01[016789]/.test(digits) && !mobile) mobile = p;\n        else if (!/^01[016789]/.test(digits) && !tel) tel = p;\n      }\n    }\n    if (!tel && mobile) tel = mobile;\n\n    const addrEntries = entries.filter((e) =>\n      /(addr|adr|juso)/i.test(e.key) &&\n      !/(email|mail|ip|mac|url|home|house|reside|rprs|owner|rep)/i.test(e.path) &&\n      !/^\\d{5,6}$/.test(e.val)\n    );\n    const fullAddrVals = entries\n      .filter((e) => !/(home|house|reside)/i.test(e.path) && FULL_ADDR_RE.test(e.val))\n      .map((e) => e.val);\n    const keyBaseVals = addrEntries\n      .filter((e) => !/(dtl|detail|extra|ref|sub|2)$/i.test(e.key) && SIDO_RE.test(e.val))\n      .map((e) => e.val);\n    const detailVals = addrEntries\n      .filter((e) => /(dtl|detail|extra|ref|sub|2)$/i.test(e.key) && !SIDO_RE.test(e.val))\n      .map((e) => e.val);\n\n    const bestBase = [...fullAddrVals, ...keyBaseVals].sort((a, b) => b.length - a.length)[0] || '';\n    const bestDetail = detailVals.sort((a, b) => b.length - a.length)[0] || '';\n    let address = bestBase;\n    if (bestDetail && address && !address.includes(bestDetail)) {\n      address = `${address} ${bestDetail}`.trim();\n    } else if (!address && addrEntries.length > 0) {\n      const sidoFallback = addrEntries.filter((e) => SIDO_RE.test(e.val)).sort((a, b) => b.val.length - a.val.length)[0];\n      address = sidoFallback ? sidoFallback.val : '';\n    }\n\n    let van = '';\n    const vanEntry = entries.find((e) => /van/i.test(e.key) && VAN_TOKEN_RE.test(e.val));\n    if (vanEntry) {\n      const m = vanEntry.val.match(VAN_TOKEN_RE);\n      van = m ? m[1].toUpperCase() : vanEntry.val;\n    } else {\n      const anyVan = entries.find((e) => /(van|tid|pg)/i.test(e.path) && VAN_TOKEN_RE.test(e.val));\n      if (anyVan) {\n        const m = anyVan.val.match(VAN_TOKEN_RE);\n        van = m ? m[1].toUpperCase() : '';\n      }\n    }\n\n    const bizCategory = findExact(['bizcndNm', 'bizcnd', 'bizCategory', 'uptae', 'condNm']);\n    const bizItem = findExact(['indutyNm', 'induty', 'bizItem', 'jongmok', 'itemNm']);\n    const bizStatus = findExact(['mrchStsNm', 'bizStsNm', 'svcStsNm', 'stsNm', 'statusNm', 'bizStatus']);\n    const openDate = fmtDate(findExact(['openDt', 'opbizDe', 'openDe', 'openDate', 'bizOpenDt', 'startDt']));\n\n    return {\n      mrchPartyId: mrchId,\n      bizId: rawBizId || mrchId,\n      realBizId: rawBizId || '',\n      vzon_id: mrchId,\n      bizNo,\n      name,\n      ownerName,\n      tel,\n      mobile,\n      address,\n      van,\n      bizCategory,\n      bizItem,\n      bizStatus,\n      openDate\n    };\n  }\n\n  function mergeMerchantInfo(base, detail) {\n    if (!detail) return base;\n    const scoreAddr = (s) => {\n      if (!s) return 0;\n      let sc = s.length;\n      if (FULL_ADDR_RE.test(s)) sc += 200;\n      else if (SIDO_RE.test(s)) sc += 50;\n      return sc;\n    };\n    const pickAddr = (a, b) => (scoreAddr(b) >= scoreAddr(a) ? (b || a || '') : (a || b || ''));\n    return {\n      ...base,\n      realBizId: detail.realBizId || base.realBizId || '',\n      bizNo: detail.bizNo || base.bizNo,\n      name: base.name || detail.name,\n      ownerName: detail.ownerName || base.ownerName,\n      tel: detail.tel || base.tel,\n      mobile: detail.mobile || base.mobile,\n      address: pickAddr(base.address, detail.address),\n      van: detail.van || base.van,\n      bizCategory: detail.bizCategory || base.bizCategory,\n      bizItem: detail.bizItem || base.bizItem,\n      bizStatus: detail.bizStatus || base.bizStatus,\n      openDate: detail.openDate || base.openDate\n    };\n  }\n\n  function findBizIdInJson(obj) {\n    if (!obj || typeof obj !== 'object') return '';\n    const direct = obj.bizId || obj.businessId || obj.biz?.bizId || obj.biz?.id || obj.business?.bizId || obj.business?.id;\n    if (direct && /^\\d{4,10}$/.test(String(direct))) return String(direct);\n    const entries = flattenEntries(obj);\n    const hit = entries.find((e) => /^(bizId|businessId)$/i.test(e.key) && /^\\d{4,10}$/.test(e.val));\n    return hit ? hit.val : '';\n  }\n\n  async function fetchMerchantDetail(mrchId, hintBizId) {\n    let merged = null;\n    let resolvedBizId = hintBizId && /^\\d{4,10}$/.test(String(hintBizId)) ? String(hintBizId) : '';\n\n    // 1) \uac00\ub9f9\uc810 \uae30\ubcf8 \uc0c1\uc138 (\uc2e4\uc81c bizId \ucd94\ucd9c \ud3ec\ud568)\n    const detailRes = await apiJson(`https://www.vzon.co.kr/api/merchant/info/detail/${encodeURIComponent(mrchId)}`);\n    if (detailRes && !detailRes.__httpError && typeof detailRes === 'object') {\n      const parsed = extractMerchantFromEntries(detailRes);\n      merged = merged ? mergeMerchantInfo(merged, parsed) : parsed;\n      const foundBizId = findBizIdInJson(detailRes);\n      if (foundBizId) resolvedBizId = foundBizId;\n    }\n\n    // 2) \uc0ac\uc5c5\uc790 + \ub300\ud45c\uc790 \uc0c1\uc138 (headPostalAddress, \ub300\ud45c\uc790\uba85/\uc804\ud654\ubc88\ud638, \uc5c5\ud0dc/\uc885\ubaa9) \u2014 \ubc18\ub4dc\uc2dc bizId \uc0ac\uc6a9!\n    if (resolvedBizId) {\n      const bizRes = await apiJson(`https://www.vzon.co.kr/api/business/andrepresentatives/${encodeURIComponent(resolvedBizId)}`);\n      if (bizRes && !bizRes.__httpError && typeof bizRes === 'object') {\n        const parsed = extractMerchantFromEntries(bizRes);\n        merged = merged ? mergeMerchantInfo(merged, parsed) : parsed;\n      }\n    }\n\n    // 3) VAN / TID \uc870\ud68c (PUT /api/merchant/tid/web/search)\n    const tidSpec = learnedDetailSpecs.find((s) => /\\/api\\/merchant\\/tid\\/web\\/search/i.test(s.urlTpl));\n    const tidBody = (tidSpec && tidSpec.bodyTpl)\n      ? tidSpec.bodyTpl.replace(/\\{id\\}/g, String(mrchId))\n      : JSON.stringify({ mrchPartyId: Number(mrchId) || mrchId, pageNo: 1, pageSize: 20 });\n    const tidRes = await apiJson('https://www.vzon.co.kr/api/merchant/tid/web/search', {\n      method: 'PUT',\n      body: tidBody\n    });\n    if (tidRes && !tidRes.__httpError && typeof tidRes === 'object') {\n      const parsed = extractMerchantFromEntries(tidRes);\n      merged = merged ? mergeMerchantInfo(merged, parsed) : parsed;\n    }\n\n    // 4) \uc5f0\ub77d\ucc98\uac00 \uc544\uc9c1 \uc5c6\uc73c\uba74 \ub2f4\ub2f9\uc790 \ubaa9\ub85d\uc5d0\uc11c \ubcf4\ucda9\n    if (!merged || (!merged.tel && !merged.mobile)) {\n      const chgRes = await apiJson(`https://www.vzon.co.kr/api/merchant/${encodeURIComponent(mrchId)}/chargers`);\n      if (chgRes && !chgRes.__httpError && typeof chgRes === 'object') {\n        const parsed = extractMerchantFromEntries(chgRes);\n        merged = merged ? mergeMerchantInfo(merged, parsed) : parsed;\n      }\n    }\n\n    return merged;\n  }\n\n  async function fetchEquipAndHistory(mrchId, hintBizId) {\n    const detailInfo = await fetchMerchantDetail(mrchId, hintBizId);\n\n    const prodRes = await apiJson(`https://www.vzon.co.kr/api/merchant/${mrchId}/product/sumlist`);\n    const equipOk = Boolean(prodRes && !prodRes.__httpError);\n    const rawProds = equipOk ? (prodRes?._embedded?.products || []) : [];\n    const installedEquipments = rawProds\n      .filter((p) => (Number(p.prodQty || 0) - Number(p.terminatingQty || 0)) > 0 || Number(p.prodQty || 0) > 0)\n      .map((p) => ({\n        name: String(p.prodNm || '').trim(),\n        category: String(p.prodCtgNm || '').trim(),\n        qty: Number(p.prodQty || 1),\n        old: Boolean(p.prodOld),\n        contract: p.cntrctClCd === 'CNTRCT_RENT' ? '\uc784\ub300' : (p.cntrctClCd ? '\ud310\ub9e4/\uae30\ud0c0' : '')\n      }))\n      .filter((p) => p.name);\n\n    const evRes = await apiJson(`https://www.vzon.co.kr/api/merchant/${mrchId}/eventlist`);\n    const histOk = Boolean(evRes && !evRes.__httpError);\n    const rawEvs = histOk ? (evRes?._embedded?.merchantEventDToes || []).slice(0, 12) : [];\n    const supportHistory = [];\n    if (rawEvs.length > 0) {\n      for (let i = 0; i < rawEvs.length; i += 6) {\n        const slice = rawEvs.slice(i, i + 6);\n        const sumRes = await apiJson(`https://www.vzon.co.kr/api/merchant/${mrchId}/history/summary`, {\n          method: 'POST',\n          body: JSON.stringify({\n            events: slice.map((e) => ({ orderTypeRefCd: e.orderTypeRefCd, orderId: e.orderId }))\n          })\n        });\n        const hist = sumRes?._embedded?.merchantHistories || [];\n        if (hist.length > 0) {\n          for (const h of hist) {\n            const d = h.orderDetail || {};\n            const execs = Array.isArray(d.listExecute) ? d.listExecute : [];\n            const execText = execs.map((ex) => String(ex.execCnts || '').trim()).filter(Boolean).join('\\n');\n            const summary = [String(d.reqCnts || '').trim(), String(d.weffCnts || '').trim(), execText].filter(Boolean).join(' / ');\n            supportHistory.push({\n              date: fmtDate(h.creatDt),\n              type: d.weffItemNm2 || d.weffItemNm || h.orderTypeRefCd || '',\n              status: d.stsNm || '',\n              summary: summary.slice(0, 300)\n            });\n          }\n        } else {\n          for (const e of slice) {\n            supportHistory.push({\n              date: fmtDate(e.creatDt),\n              type: e.weffItemTypeNm2 || e.orderTypeRefCd || '',\n              status: e.stsNm || '',\n              summary: String(e.reqCnts || '').trim().slice(0, 300)\n            });\n          }\n        }\n        await sleep(30);\n      }\n    }\n    return { detailInfo, installedEquipments, supportHistory, equipOk, histOk };\n  }\n\n  // \ud604\uc7ac \uc624\ub978\ucabd \uc0c1\uc138 \ud654\uba74 DOM\uc5d0\uc11c \uc9c1\uc811 1\uacf3 \uc815\ubcf4 \uc77d\uae30 (API \uad6c\uc870\uc640 \ubb34\uad00\ud558\uac8c 100% \ub3d9\uc791)\n  function scrapeCurrentDomMerchant() {\n    const text = (document.body.innerText || '').replace(/\\r/g, '');\n    const pickAfter = (labelRe, stopRe) => {\n      const m = text.match(labelRe);\n      if (!m || !m[1]) return '';\n      let v = m[1].trim();\n      if (stopRe) v = v.split(stopRe)[0].trim();\n      return cleanStr(v);\n    };\n    const bizMatch = text.match(/\uc0ac\uc5c5\uc790\ubc88\ud638\\s*([0-9]{3}-[0-9]{2}-[0-9]{5})/);\n    const bizNo = bizMatch ? bizMatch[1].replace(/[^0-9]/g, '') : '';\n    const name = pickAfter(/\uc0c1\ud638\\s+([^\\n]+)/, /\\s+(?:\uac1c\uc5c5\uc77c\uc790|\\d{4}-\\d{2}-\\d{2})/);\n    const address = pickAfter(/\uc0ac\uc5c5\uc7a5\uc8fc\uc18c\\s+([^\\n]+)/, /\\s+\uc0ac\uc5c5\uc7a5\uc804\ud654/);\n    const tel = cleanPhone(pickAfter(/\uc0ac\uc5c5\uc7a5\uc804\ud654\\s+([0-9-]+)/));\n    const repName = pickAfter(/\ub300\ud45c\uc790[\\s\\S]{0,40}?\uc774\ub984\\s+([^\\s\\n]+)/);\n    const repPhone = cleanPhone(pickAfter(/\ub300\ud45c\uc790[\\s\\S]{0,120}?\uc804\ud654\ubc88\ud638\\s+([0-9-]+)/));\n    const vanMatch = text.match(/\ubc34\uc0ac\\(TID\\)\\s*([A-Z]+)/i);\n    const van = vanMatch ? vanMatch[1].toUpperCase() : '';\n    const bizCategory = pickAfter(/\uc5c5\ud0dc\\s+([^\\s\\n]+)/);\n    const bizItem = pickAfter(/\uc885\ubaa9\\s+([^\\s\\n]+)/);\n    if (!bizNo && !name) return null;\n    return {\n      bizNo,\n      name,\n      ownerName: repName,\n      tel: tel || repPhone,\n      mobile: repPhone || tel,\n      address,\n      van,\n      bizCategory,\n      bizItem,\n      equipOk: false,\n      histOk: false\n    };\n  }\n\n  curDomBtn.onclick = async () => {\n    const m = scrapeCurrentDomMerchant();\n    if (!m) {\n      setStatus('\u26a0\ufe0f \uc624\ub978\ucabd\uc5d0 \uac00\ub9f9\uc810 \uc0c1\uc138 \ud654\uba74\uc774 \uc5f4\ub824 \uc788\uc9c0 \uc54a\uc2b5\ub2c8\ub2e4. \uba3c\uc800 \uc5c5\uccb4\ub97c \ud074\ub9ad\ud574 \uc8fc\uc138\uc694.');\n      return;\n    }\n    if (window.__sideNoteVzonBridge && window.__sideNoteVzonBridge.submitSyncData) {\n      await window.__sideNoteVzonBridge.submitSyncData({\n        type: 'vzon_full_sync',\n        mode: 'single_dom',\n        exportedAt: new Date().toISOString(),\n        count: 1,\n        merchants: [m]\n      });\n      setStatus(`\u2705 <b>${m.name}</b> \uc989\uc2dc \ubc18\uc601 \uc644\ub8cc! (\ub300\ud45c:${m.ownerName || '-'} / \uc5f0\ub77d\ucc98:${m.mobile || m.tel || '-'} / \uc8fc\uc18c:${m.address ? 'OK' : '\uc5c6\uc74c'})`);\n    }\n  };\n\n  copyDiagBtn.onclick = async () => {\n    const diag = {\n      listUrl: listMeta ? listMeta.url : null,\n      learnedDetailSpecs: learnedDetailSpecs.map((s) => ({ method: s.method, urlTpl: s.urlTpl, useful: s.useful })),\n      recentApis: debugApiLog\n    };\n    try {\n      await navigator.clipboard.writeText(JSON.stringify(diag, null, 2));\n      setStatus(`\ud83d\udccb \uc9c4\ub2e8\uc815\ubcf4 \ubcf5\uc0ac \uc644\ub8cc! (\uac10\uc9c0 API ${debugApiLog.length}\uac74 \u00b7 \ud559\uc2b5 \uc0c1\uc138 ${learnedDetailSpecs.length}\uac74) \ucc44\ud305\uc5d0 \ubd99\uc5ec\ub123\uc5b4 \uc8fc\uc138\uc694.`);\n    } catch {\n      setStatus(`\ud83d\udd0d \uac10\uc9c0 API ${debugApiLog.length}\uac74 / \ud559\uc2b5 \uc0c1\uc138 ${learnedDetailSpecs.length}\uac74`);\n    }\n  };\n\n  async function startSync(onlyNew) {\n    if (running || !listMeta) return;\n    running = true;\n    newBtn.disabled = true;\n    allBtn.disabled = true;\n    newBtn.style.opacity = '0.5';\n    allBtn.style.opacity = '0.5';\n\n    try {\n      setStatus('\ud83d\udcc4 \uac00\ub9f9\uc810 \uc804\uccb4 \ubaa9\ub85d \ubd88\ub7ec\uc624\ub294 \uc911...');\n      let bodyObj = {};\n      try { bodyObj = listMeta.body ? JSON.parse(listMeta.body) : {}; } catch {}\n\n      const allRaw = [];\n      const seen = new Set();\n      let pageNo = 1, maxPageNo = 1;\n      const pageSize = 100;\n      while (pageNo <= maxPageNo && pageNo <= 200) {\n        const reqBody = { ...bodyObj, pageNo, pageSize };\n        const data = await apiJson(listMeta.url, {\n          method: listMeta.method,\n          body: listMeta.method === 'GET' ? undefined : JSON.stringify(reqBody)\n        });\n        if (!data || data.__httpError) {\n          throw new Error(`\ubaa9\ub85d \uc870\ud68c \uc2e4\ud328 (HTTP ${data ? data.__httpError : '\ub124\ud2b8\uc6cc\ud06c'}) \u2014 \uac80\uc0c9\ucc3d\uc5d0\uc11c Enter\ub97c \ud55c \ubc88 \ub354 \ub20c\ub7ec\uc8fc\uc138\uc694.`);\n        }\n        const list = data.results || data.content || data.list || (data._embedded ? Object.values(data._embedded)[0] : []) || [];\n        if (!Array.isArray(list) || !list.length) break;\n        for (const item of list) {\n          const basic = extractMerchantFromEntries(item);\n          if (!basic.mrchPartyId || seen.has(basic.mrchPartyId)) continue;\n          seen.add(basic.mrchPartyId);\n          allRaw.push(basic);\n        }\n        maxPageNo = Number(data.pagingInfo?.maxPageNo || data.totalPages || (list.length < pageSize ? pageNo : pageNo + 1));\n        setStatus(`\ud83d\udcc4 \ubaa9\ub85d \uc218\uc9d1 \uc911... ${pageNo}/${maxPageNo} \ud398\uc774\uc9c0 (\ub204\uc801 ${allRaw.length}\uacf3)`);\n        pageNo++;\n        await sleep(70);\n      }\n\n      let targets = allRaw;\n      if (onlyNew && window.__sideNoteVzonBridge && window.__sideNoteVzonBridge.getExistingKeys) {\n        const existing = await window.__sideNoteVzonBridge.getExistingKeys();\n        const bizSet = new Set(existing?.bizNos || []);\n        const idSet = new Set(existing?.vzonIds || []);\n        const nameSet = new Set(existing?.names || []);\n        const incBiz = new Set(existing?.incompleteBizNos || []);\n        const incId = new Set(existing?.incompleteVzonIds || []);\n        const incName = new Set(existing?.incompleteNames || []);\n        const bizToName = existing?.bizToName || {};\n        const idToName = existing?.idToName || {};\n        targets = allRaw.filter((m) => {\n          const isIncomplete =\n            (m.bizNo && incBiz.has(m.bizNo)) ||\n            (m.vzon_id && incId.has(m.vzon_id)) ||\n            (m.name && incName.has(m.name.toLowerCase()));\n          if (isIncomplete) return true;\n          const curNameById = m.vzon_id ? idToName[m.vzon_id] : '';\n          const curNameByBiz = m.bizNo ? bizToName[m.bizNo] : '';\n          const existingName = curNameById || curNameByBiz || '';\n          if (existingName && m.name && existingName !== m.name) return true;\n\n          const hasBiz = m.bizNo && bizSet.has(m.bizNo);\n          const hasId = m.vzon_id && idSet.has(m.vzon_id);\n          const hasName = m.name && nameSet.has(m.name.toLowerCase());\n          return !(hasBiz || hasId || hasName);\n        });\n        if (targets.length === 0) {\n          setStatus(`\u2705 \uc774\ubbf8 \ucd5c\uc2e0 \uc0c1\ud0dc\uc785\ub2c8\ub2e4! (\uc804\uccb4 ${allRaw.length}\uacf3 \uc911 \uc2e0\uaddc\u00b7\ubcc0\uacbd\u00b7\ub204\ub77d 0\uacf3)`);\n          return;\n        }\n      }\n\n      setStatus(`\ud83d\udd27 ${onlyNew ? '\uc2e0\uaddc\u00b7\ubcc0\uacbd ' : '\uc804\uccb4 '}<b>${targets.length}\uacf3</b> \uc0c1\uc138\u00b7\uc7a5\ube44\u00b7\uc774\ub825 \uc218\uc9d1 \uc911... (0/${targets.length})`);\n      const results = [];\n      let done = 0;\n      const queue = [...targets];\n      async function worker() {\n        while (queue.length > 0) {\n          const m = queue.shift();\n          const detail = await fetchEquipAndHistory(m.mrchPartyId, m.realBizId);\n          const merged = mergeMerchantInfo(m, detail.detailInfo);\n          results.push({\n            ...merged,\n            installedEquipments: detail.installedEquipments,\n            supportHistory: detail.supportHistory,\n            equipOk: detail.equipOk,\n            histOk: detail.histOk\n          });\n          done++;\n          if (done % 5 === 0 || done === targets.length) {\n            setStatus(`\ud83d\udd27 ${onlyNew ? '\uc2e0\uaddc\u00b7\ubcc0\uacbd ' : '\uc804\uccb4 '}\uc218\uc9d1 \uc911... <b>${done}/${targets.length}\uacf3</b> (${Math.round((done / targets.length) * 100)}%)`);\n          }\n          await sleep(30);\n        }\n      }\n      await Promise.all([worker(), worker(), worker(), worker()]);\n\n      const addrCnt = results.filter((r) => FULL_ADDR_RE.test(r.address || '')).length;\n      const ceoCnt = results.filter((r) => r.ownerName).length;\n      const phoneCnt = results.filter((r) => r.tel || r.mobile).length;\n      const vanCnt = results.filter((r) => r.van).length;\n\n      setStatus(`\ud83d\ude80 SideNote DB\ub85c ${results.length}\uacf3 \uc804\uc1a1 \uc911... (\uc8fc\uc18c ${addrCnt} \u00b7 \ub300\ud45c\uc790 ${ceoCnt} \u00b7 \uc5f0\ub77d\ucc98 ${phoneCnt} \u00b7 VAN ${vanCnt})`);\n      const payload = {\n        type: 'vzon_full_sync',\n        mode: onlyNew ? 'new_only' : 'all',\n        exportedAt: new Date().toISOString(),\n        count: results.length,\n        merchants: results\n      };\n      if (window.__sideNoteVzonBridge && window.__sideNoteVzonBridge.submitSyncData) {\n        await window.__sideNoteVzonBridge.submitSyncData(payload);\n        const hint = (results.length > 0 && (addrCnt === 0 || phoneCnt === 0))\n          ? '<br><span style=\"color:#fbbf24;\">\ud83d\udca1 \ub204\ub77d\uc774 \uc788\uc73c\uba74 \uac00\ub9f9\uc810 1\uacf3 \ud074\ub9ad \ud6c4 \ub2e4\uc2dc \ub204\ub974\uac70\ub098 [\ud83d\udd0d \uc9c4\ub2e8\ubcf5\uc0ac]\ub97c \ub20c\ub7ec \ubd99\uc5ec\uc8fc\uc138\uc694.</span>'\n          : '';\n        setStatus(`\u2705 <b>${results.length}\uacf3 \ub3d9\uae30\ud654 \uc644\ub8cc!</b> (\uc8fc\uc18c ${addrCnt} \u00b7 \ub300\ud45c\uc790 ${ceoCnt} \u00b7 \uc5f0\ub77d\ucc98 ${phoneCnt} \u00b7 VAN ${vanCnt})${hint}`);\n      }\n    } catch (err) {\n      setStatus(`\u26a0\ufe0f \uc624\ub958: ${err && err.message ? err.message : String(err)}`);\n    } finally {\n      running = false;\n      enableSyncButtons(false);\n    }\n  }\n\n  newBtn.onclick = () => startSync(true);\n  allBtn.onclick = () => startSync(false);\n})();\n";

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
