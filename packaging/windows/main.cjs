'use strict';
// Deep Tutor Pro desktop shell.
//
// The bundled web app (copied into ./web by scripts/prepare-native.mjs) is
// served from the privileged custom scheme app://tutor-pro/ instead of file://
// so it gets a stable, secure origin: the database persists, fetch/CORS work
// against the DeepTutor server (which allows the app://tutor-pro origin), and
// the microphone can be requested.
const { app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { recognise } = require('./ocr.cjs');
const { fetchDocument } = require('./download.cjs');
const { saveBackup, readFolder, writeFolder } = require('./backup.cjs');

const APP_ID = 'com.deejaykyle.deeptutorpro';
const APP_TITLE = 'Deep Tutor Pro';
const SCHEME = 'app';
const HOST = 'tutor-pro';
const APP_ORIGIN = `${SCHEME}://${HOST}`;
const START_URL = `${APP_ORIGIN}/index.html`;
const WEB_ROOT = path.join(__dirname, 'web');

// Only these permissions are ever granted: microphone (voice notes),
// sanitized clipboard writes and notifications (lesson reminders). Everything else is denied.
const ALLOWED_PERMISSIONS = new Set(['media', 'clipboard-sanitized-write', 'notifications']);

// Must run before the app is ready.
protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

function isAppUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === `${SCHEME}:` && url.host === HOST;
  } catch {
    return false;
  }
}

function openExternal(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'http:') void shell.openExternal(url.href);
  } catch {
    /* Ignore malformed external links. */
  }
}

/** Map an app:// URL to a file inside WEB_ROOT, or null if it escapes it. */
function resolveWebFile(requestUrl) {
  let url;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }
  if (url.host !== HOST) return null;
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (pathname.includes('\0')) return null;
  if (pathname === '' || pathname.endsWith('/')) pathname += 'index.html';
  const filePath = path.resolve(WEB_ROOT, `.${pathname}`);
  const relative = path.relative(WEB_ROOT, filePath);
  if (relative === '' || relative.split(path.sep)[0] === '..' || path.isAbsolute(relative)) return null;
  return filePath;
}

function notFound() {
  return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
}

function registerAppProtocol() {
  protocol.handle(SCHEME, async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405, headers: { 'content-type': 'text/plain' } });
    }
    const filePath = resolveWebFile(request.url);
    if (!filePath) return notFound();
    try {
      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile()) return notFound();
    } catch {
      return notFound();
    }
    return net.fetch(pathToFileURL(filePath).href);
  });
}

function configureSession(ses) {
  ses.setPermissionRequestHandler((_contents, permission, callback, details) => {
    if (!ALLOWED_PERMISSIONS.has(permission) || !isAppUrl(details.requestingUrl)) return callback(false);
    if (permission === 'media') {
      // Microphone only; never the camera or screen capture.
      const types = details.mediaTypes || [];
      return callback(types.length > 0 && types.every((type) => type === 'audio'));
    }
    return callback(true);
  });
  ses.setPermissionCheckHandler((_contents, permission, requestingOrigin, details) => {
    if (!ALLOWED_PERMISSIONS.has(permission)) return false;
    if (requestingOrigin !== APP_ORIGIN && !isAppUrl(requestingOrigin)) return false;
    if (permission === 'media') return !details || details.mediaType !== 'video';
    return true;
  });
  // Downloads use Electron's default behaviour: a native Save dialog.
}

let mainWindow = null;

// Updates come from the GitHub releases of DeeJayKyle/Deep-Tutor-Pro
// (latest.yml, checked by its SHA-512 over HTTPS). They download in the
// background and install when the app closes, or straight away if the tutor
// chooses "Restart now".
const UPDATE_CHECK_MS = 6 * 60 * 60 * 1000;

let updates = null;
/** Asked by the page: look now, or fetch new versions by itself or not. */
async function handleUpdates(action) {
  if (!updates) return 'This copy does not update itself.';
  if (action === 'on' || action === 'off') {
    updates.setAuto(action === 'on');
    return '';
  }
  return action === 'check' ? updates.look() : '';
}

function startAutoUpdates() {
  if (!app.isPackaged) return;
  let autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (err) {
    console.error('Automatic updates are unavailable: electron-updater is missing from this build.', err);
    return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('error', (err) => console.warn('Update check failed:', err && err.message));
  let prompting = false;
  let promptedFor = '';
  autoUpdater.on('update-downloaded', async (info) => {
    // Ask once per version; a newer download asks again even after "Later".
    if (prompting || promptedFor === info.version || !mainWindow) return;
    prompting = true;
    promptedFor = info.version;
    try {
      await offerRestart(autoUpdater, info.version);
    } finally {
      prompting = false;
    }
  });
  let auto = true;
  const check = () => auto && autoUpdater.checkForUpdates().catch(() => undefined);
  updates = {
    setAuto(on) {
      auto = on;
      autoUpdater.autoDownload = on;
      autoUpdater.autoInstallOnAppQuit = on;
    },
    async look() {
      try {
        const found = await autoUpdater.checkForUpdates();
        const version = found && found.updateInfo && found.updateInfo.version;
        if (!found || !found.isUpdateAvailable) return 'You have the newest version.';
        // Asked for by hand: fetched also when that is not done by itself.
        if (!auto) {
          autoUpdater.autoInstallOnAppQuit = true;
          autoUpdater.downloadUpdate().catch(() => undefined);
        }
        return `Version ${version} is being fetched. It is installed when you close the app.`;
      } catch {
        return 'The new versions could not be reached. Check the connection and try again.';
      }
    },
  };
  // The page says first whether the tutor wants this.
  setTimeout(check, 30 * 1000);
  setInterval(check, UPDATE_CHECK_MS);
}

/** Ask the page to save pending edits; reports whether AI work is still running. */
async function prepareRenderer() {
  if (!mainWindow) return { busy: false };
  try {
    const state = await mainWindow.webContents.executeJavaScript('window.__dtpPrepareForUpdate ? window.__dtpPrepareForUpdate() : { busy: false }', true);
    return { busy: Boolean(state && state.busy) };
  } catch {
    return { busy: false };
  }
}

async function offerRestart(autoUpdater, version) {
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: APP_TITLE,
    message: `Deep Tutor Pro ${version} is ready to install.`,
    detail: 'Restart now to finish updating, or keep working: it installs the next time you close the app. Your work is saved first.',
    buttons: ['Restart now', 'Later'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) return;
  const { busy } = await prepareRenderer();
  if (busy) {
    const wait = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: APP_TITLE,
      message: 'A task is still working.',
      detail: 'Restarting now would stop it. Wait for it to finish, or restart anyway. The update also installs the next time you close the app.',
      buttons: ['Wait', 'Restart anyway'],
      defaultId: 0,
      cancelId: 0,
    });
    if (wait.response !== 1) return;
  }
  setImmediate(() => autoUpdater.quitAndInstall(true, true));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    title: APP_TITLE,
    width: 1440,
    height: 960,
    minWidth: 400,
    minHeight: 600,
    backgroundColor: '#090d16',
    autoHideMenuBar: true,
    // Covers the taskbar; it is back when the window is minimised or leaves full screen.
    fullscreen: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });
  // Keep the window title fixed regardless of document.title changes.
  mainWindow.on('page-title-updated', (event) => event.preventDefault());
  // Keep the page's button in step, however full screen was changed.
  const tell = () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.send('dtp:full-screen', mainWindow.isFullScreen());
  mainWindow.on('enter-full-screen', tell);
  mainWindow.on('leave-full-screen', () => {
    tell();
    if (mainWindow && !mainWindow.isMinimized()) mainWindow.maximize();
  });
  // F11 in every state, also while a dialog of the page has the keyboard.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'F11' || input.isAutoRepeat) return;
    event.preventDefault();
    mainWindow.setFullScreen(!mainWindow.isFullScreen());
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  void mainWindow.loadURL(START_URL);
}

function start() {
  app.setAppUserModelId(APP_ID);

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  // Apply navigation rules to every web contents, including any created later.
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (!isAppUrl(url)) openExternal(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      if (isAppUrl(url)) return;
      event.preventDefault();
      openExternal(url);
    });
    contents.on('will-redirect', (event, url) => {
      if (!isAppUrl(url)) event.preventDefault();
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });

  app.whenReady().then(() => {
    registerAppProtocol();
    configureSession(session.defaultSession);
    // Text recognition for the app's own page only.
    ipcMain.handle('dtp:ocr', (event, image) => {
      if (!event.senderFrame || !isAppUrl(event.senderFrame.url)) throw new Error('Not allowed.');
      return recognise(image);
    });
    // Open books and shared documents, for the app's own page only.
    ipcMain.handle('dtp:download', (event, url) => {
      if (!event.senderFrame || !isAppUrl(event.senderFrame.url)) throw new Error('Not allowed.');
      return fetchDocument(url, (address, options) => net.fetch(address, options));
    });
    // Automatic backups into a folder the tutor chose in Windows' own dialog, for the app's own page only.
    ipcMain.handle('dtp:backup', async (event, action, name, text) => {
      if (!event.senderFrame || !isAppUrl(event.senderFrame.url)) throw new Error('Not allowed.');
      const remembered = path.join(app.getPath('userData'), 'backup-folder.json');
      if (action === 'choose') {
        const picked = await dialog.showOpenDialog(mainWindow, { title: 'Folder for automatic backups', properties: ['openDirectory', 'createDirectory'] });
        if (picked.canceled || !picked.filePaths[0]) return readFolder(remembered);
        await writeFolder(remembered, picked.filePaths[0]);
        return picked.filePaths[0];
      }
      const folder = await readFolder(remembered);
      if (action !== 'save') return folder;
      if (!folder) throw new Error('No backup folder was chosen.');
      return saveBackup(folder, name, text);
    });
    ipcMain.handle('dtp:updates', (event, action) => {
      if (!event.senderFrame || !isAppUrl(event.senderFrame.url)) throw new Error('Not allowed.');
      return handleUpdates(action);
    });
    // Without a title bar the page has the window's buttons, for the app's own page only.
    ipcMain.handle('dtp:window', (event, action) => {
      if (!event.senderFrame || !isAppUrl(event.senderFrame.url)) throw new Error('Not allowed.');
      if (!mainWindow) return false;
      if (action === 'minimise') mainWindow.minimize();
      else if (action === 'full-screen') mainWindow.setFullScreen(!mainWindow.isFullScreen());
      else if (action === 'close') mainWindow.close();
      return mainWindow ? mainWindow.isFullScreen() : false;
    });
    createWindow();
    startAutoUpdates();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
