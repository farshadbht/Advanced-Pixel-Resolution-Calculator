const { app, BrowserWindow, ipcMain, nativeTheme, shell } = require('electron');
const fs = require('fs');
const path = require('path');

app.setAppUserModelId('com.graphictoolbox.app');
app.setName('Graphic Toolbox');

const BASE_WIDTH = 1380;
const BASE_HEIGHT = 840;

let mainWindow = null;
let splashWindow = null;
let isMainShown = false;

function getScaleConfigPath() {
  return path.join(app.getPath('userData'), 'ui-scale.json');
}

function clampScalePercent(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 100;
  return Math.max(50, Math.min(300, num));
}

function loadSavedScalePercent() {
  try {
    const raw = fs.readFileSync(getScaleConfigPath(), 'utf8');
    const parsed = JSON.parse(raw);
    return clampScalePercent(parsed?.scale);
  } catch {
    return 100;
  }
}

function saveScalePercent(scale) {
  try {
    fs.writeFileSync(getScaleConfigPath(), JSON.stringify({ scale }), 'utf8');
  } catch {
    // Ignore persistence errors
  }
}

function getScaledContentBounds(scalePercent) {
  const factor = clampScalePercent(scalePercent) / 100;
  return {
    width: Math.round(BASE_WIDTH * factor),
    height: Math.round(BASE_HEIGHT * factor),
    factor,
  };
}

function applyScaleToMainWindow(scalePercent) {
  const clamped = clampScalePercent(scalePercent);
  saveScalePercent(clamped);
  if (!mainWindow || mainWindow.isDestroyed()) return;

  const { width, height, factor } = getScaledContentBounds(clamped);
  mainWindow.webContents.setZoomFactor(factor);
  const [curW, curH] = mainWindow.getContentSize();
  if (Math.abs(curW - width) > 1 || Math.abs(curH - height) > 1) {
    mainWindow.setContentSize(width, height);
  }
}

function revealMainWindow() {
  if (isMainShown) return;
  isMainShown = true;

  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.destroy();
    splashWindow = null;
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
  }
}

function createWindows() {
  const iconPath = path.join(
    __dirname,
    '..',
    'assets',
    process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  );

  const initialScale = loadSavedScalePercent();
  const bounds = getScaledContentBounds(initialScale);

  mainWindow = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    useContentSize: true,
    minWidth: 200,
    minHeight: 150,
    enableLargerThanScreen: true,
    center: true,
    show: false,
    frame: false,
    title: 'Graphic Toolbox',
    icon: iconPath,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#020617' : '#f8fafc',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

  mainWindow.webContents.once('did-finish-load', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.setZoomFactor(bounds.factor);
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  splashWindow = new BrowserWindow({
    width: 440,
    height: 204,
    center: true,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    show: false,
    title: 'Graphic Toolbox',
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, 'splashPreload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  splashWindow.loadFile(path.join(__dirname, 'splash.html'));
  splashWindow.once('ready-to-show', () => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.show();
    }
  });

  let splashCompleted = false;
  let mainReady = false;

  const tryReveal = () => {
    if (splashCompleted && mainReady) {
      revealMainWindow();
    }
  };

  ipcMain.once('splash:done', () => {
    splashCompleted = true;
    tryReveal();
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.webContents.setZoomFactor(bounds.factor);
    mainReady = true;
    tryReveal();
  });

  // Safety timeout if ready-to-show or splash IPC lags
  setTimeout(() => {
    revealMainWindow();
  }, 4200);
}

ipcMain.on('window:minimize', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.minimize();
  }
});

ipcMain.on('window:close', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.close();
  }
});

ipcMain.on('window:set-scale', (_event, scalePercent) => {
  applyScaleToMainWindow(scalePercent);
});

ipcMain.on('app:set-theme', (_event, theme) => {
  if (theme === 'dark' || theme === 'light') {
    nativeTheme.themeSource = theme;
  }
});

app.whenReady().then(() => {
  createWindows();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      isMainShown = false;
      createWindows();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
