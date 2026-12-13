const { app, BrowserWindow, ipcMain, nativeTheme, screen, shell } = require('electron');
const path = require('path');

app.setAppUserModelId('com.graphictoolbox.app');
app.setName('Graphic Toolbox');

let mainWindow = null;
let splashWindow = null;
let isMainShown = false;

function getResponsiveMainBounds() {
  const { workArea } = screen.getPrimaryDisplay();
  const width =
    workArea.width >= 1560
      ? 1440
      : Math.max(760, Math.min(1440, Math.floor(workArea.width * 0.92)));
  const height =
    workArea.height >= 940
      ? 860
      : Math.max(540, Math.min(860, Math.floor(workArea.height * 0.9)));
  return { width, height };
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

  const bounds = getResponsiveMainBounds();

  mainWindow = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    minWidth: 720,
    minHeight: 520,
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
