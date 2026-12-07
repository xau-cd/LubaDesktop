'use strict';
const { app, BrowserWindow, Menu, shell, session, dialog, ipcMain, net } = require('electron');
const path = require('path');
const fs = require('fs');
const setupCodeRunner = require('./code-runner');

/* ---------- Réglages ---------- */
const APP_URL = 'https://luba.web.app/';                                   // l'interface Luba, toujours à jour
const UPDATE_URL = 'https://lubamobile.web.app/version-windows.json';      // règle de mise à jour Windows
const BG = '#050605';
const UPDATE_EVERY_MS = 6 * 60 * 60 * 1000;

const APP_ORIGIN = new URL(APP_URL).origin;
// Fenêtres autorisées à s'ouvrir dans l'application : uniquement la connexion Google / Firebase.
const AUTH_HOST = /^(accounts\.google\.com|apis\.google\.com|accounts\.youtube\.com|luba-ia-636\.firebaseapp\.com)$/;

// Google refuse la connexion dans les navigateurs intégrés qui se présentent comme « Electron ».
// On se présente donc comme un Chrome standard (même moteur).
app.userAgentFallback =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/' + process.versions.chrome + ' Safari/537.36';

app.setAppUserModelId('com.hiklon.luba');

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

// Luba Code : couche « bureau » injectée dans la page (dossiers, onglets, exécution réelle)
const readAsset = (n) => { try { return fs.readFileSync(path.join(__dirname, n), 'utf8'); } catch (e) { return ''; } };
const DESK_JS = readAsset('desktop-code.js');
const DESK_CSS = readAsset('desktop-code.css');

let win = null;
let quitting = false;

/* ---------- Taille et position de la fenêtre ---------- */
const stateFile = () => path.join(app.getPath('userData'), 'window.json');
function loadState() {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch (e) { return {}; }
}
function saveState() {
  if (!win || win.isDestroyed()) return;
  try {
    const b = win.getNormalBounds();
    fs.writeFileSync(stateFile(), JSON.stringify({ ...b, max: win.isMaximized() }));
  } catch (e) { /* sans importance */ }
}

/* ---------- Fenêtre principale ---------- */
function createWindow() {
  const s = loadState();
  win = new BrowserWindow({
    width: s.width || 1200,
    height: s.height || 800,
    x: s.x, y: s.y,
    minWidth: 420,
    minHeight: 640,
    backgroundColor: BG,
    show: false,
    title: 'Luba.ia',
    icon: path.join(__dirname, 'build', 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true
    }
  });
  if (s.max) win.maximize();
  win.once('ready-to-show', () => win.show());   // pas d'éclair blanc au démarrage

  win.on('close', saveState);
  win.on('closed', () => { win = null; });

  const wc = win.webContents;

  // Liens : tout ce qui n'est pas Luba s'ouvre dans le navigateur ; la connexion Google reste dans une fenêtre dédiée.
  wc.setWindowOpenHandler(({ url }) => {
    let u;
    try { u = new URL(url); } catch (e) { return { action: 'deny' }; }
    if (u.protocol === 'https:' && AUTH_HOST.test(u.hostname)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 500, height: 720, autoHideMenuBar: true, backgroundColor: '#ffffff',
          icon: path.join(__dirname, 'build', 'icon.ico'), parent: win
        }
      };
    }
    if (u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:') shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    let u;
    try { u = new URL(url); } catch (err) { e.preventDefault(); return; }
    if (u.protocol === 'file:') return;                       // page « hors connexion »
    if (u.origin === APP_ORIGIN || AUTH_HOST.test(u.hostname)) return;
    e.preventDefault();
    if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(url);
  });

  // Pas de connexion : page de secours avec bouton « Réessayer ».
  wc.on('did-fail-load', (e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || url.startsWith('file:')) return;
    win.loadFile(path.join(__dirname, 'offline.html'));
  });

  // Raccourcis (la barre de menus est masquée).
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const ctrl = input.control || input.meta;
    if (input.key === 'F5' || (ctrl && input.key.toLowerCase() === 'r')) { wc.reload(); e.preventDefault(); }
    else if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    else if (ctrl && (input.key === '+' || input.key === '=')) { wc.setZoomLevel(wc.getZoomLevel() + 0.5); e.preventDefault(); }
    else if (ctrl && input.key === '-') { wc.setZoomLevel(wc.getZoomLevel() - 0.5); e.preventDefault(); }
    else if (ctrl && input.key === '0') { wc.setZoomLevel(0); e.preventDefault(); }
  });

  // Couche Luba Code (uniquement sur la vraie page Luba)
  wc.on('did-finish-load', () => {
    let origin = '';
    try { origin = new URL(wc.getURL()).origin; } catch (e) { /* page de secours */ }
    if (origin !== APP_ORIGIN) return;
    if (DESK_CSS) wc.insertCSS(DESK_CSS).catch(() => {});
    if (DESK_JS) wc.executeJavaScript(DESK_JS).catch(() => {});
  });

  // Fichiers modifiés et non enregistrés : on demande avant de quitter ou de recharger.
  wc.on('will-prevent-unload', (e) => {
    const r = dialog.showMessageBoxSync(win, {
      type: 'warning', title: 'Luba.ia', message: 'Des fichiers ne sont pas enregistrés.',
      detail: 'Si vous continuez, vos modifications seront perdues.',
      buttons: ['Rester', 'Quitter sans enregistrer'], defaultId: 0, cancelId: 0, noLink: true
    });
    if (r === 1) e.preventDefault();       // ignorer l'avertissement et fermer
  });

  win.loadURL(APP_URL);
}

/* ---------- Autorisations (micro, caméra, notifications, presse-papiers) : Luba uniquement ---------- */
function setupPermissions() {
  const ok = new Set(['media', 'audioCapture', 'videoCapture', 'notifications', 'clipboard-sanitized-write', 'fullscreen']);
  const fromLuba = (wcOrigin) => { try { return new URL(wcOrigin).origin === APP_ORIGIN; } catch (e) { return false; } };
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) =>
    cb(ok.has(permission) && fromLuba(details.requestingUrl || wc.getURL())));
  session.defaultSession.setPermissionCheckHandler((wc, permission, origin) =>
    ok.has(permission) && fromLuba(origin));
}

/* ---------- Mises à jour : même principe que sur Android ---------- */
function cmp(a, b) {                                // compare « 1.2.0 » et « 1.10.0 »
  const x = String(a).split('.').map(n => parseInt(n, 10) || 0);
  const y = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}
let promptedThisSession = false;

async function checkForUpdate() {
  try {
    const res = await net.fetch(UPDATE_URL + '?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) return;
    const info = await res.json();
    if (!info || !info.version || !info.url) return;
    if (cmp(app.getVersion(), info.version) >= 0) return;          // déjà à jour
    const mandatory = !!info.minVersion && cmp(app.getVersion(), info.minVersion) < 0;
    if (promptedThisSession && !mandatory) return;
    promptedThisSession = true;
    const r = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
      type: 'info',
      title: 'Luba.ia',
      message: 'Mise à jour disponible',
      detail: 'La version ' + info.version + ' de Luba.ia est disponible.' + (info.notes ? '\n\n' + info.notes : ''),
      buttons: mandatory ? ['Mettre à jour'] : ['Mettre à jour', 'Plus tard'],
      defaultId: 0, cancelId: mandatory ? 0 : 1, noLink: true
    });
    if (r.response === 0) {
      shell.openExternal(info.url);
      if (mandatory) { quitting = true; app.quit(); }
    }
  } catch (e) { /* hors connexion : on réessaiera */ }
}

/* ---------- Démarrage ---------- */
app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

ipcMain.on('luba:retry', () => { if (win && !win.isDestroyed()) win.loadURL(APP_URL); });

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  setupPermissions();
  setupCodeRunner({ appOrigin: APP_ORIGIN });
  createWindow();
  setTimeout(checkForUpdate, 8000);
  setInterval(checkForUpdate, UPDATE_EVERY_MS);
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});

app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
