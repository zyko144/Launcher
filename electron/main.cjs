'use strict';
const { app, BrowserWindow, ipcMain, shell, protocol, net } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { LocalStore } = require('./store.cjs');
const { Artwork } = require('./artwork.cjs');
const { Library } = require('./library.cjs');
const { GameRunner } = require('./launcher.cjs');

// --demo <dossier> : fausses boutiques (captures, tests). --captures <dossier> : photos des écrans puis fermeture.
function arg(name) { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; }
const demoDir = arg('--demo') ? path.resolve(arg('--demo')) : null;
const capturesDir = arg('--captures') ? path.resolve(arg('--captures')) : null;

if (demoDir) app.setPath('userData', path.join(demoDir, 'data'));
if (!demoDir && !app.requestSingleInstanceLock()) { app.quit(); }

protocol.registerSchemesAsPrivileged([
  { scheme: 'pulse-art', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const userData = app.getPath('userData');
const errorLog = path.join(userData, 'erreurs.log');
function log(...a) {
  try { fs.mkdirSync(userData, { recursive: true }); fs.appendFileSync(errorLog, `${new Date().toISOString()} ${a.join(' ')}\n`); } catch {}
}

const store = new LocalStore(path.join(userData, 'pulse.json'));
const artDir = path.join(userData, 'art');
const artwork = new Artwork({ dir: artDir, fetchImpl: (u, o) => net.fetch(u, o), getSettings: () => store.data.settings, log });
const library = new Library({ store, artwork, demoDir, log });
let win = null;

function send(channel, ...a) { if (win && !win.isDestroyed()) win.webContents.send(channel, ...a); }

let pushTimer = null;
function pushLibrary() {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => send('library:update', { games: library.view(), platforms: library.platforms }), 250);
}
artwork.onUpdate = pushLibrary;
library.onUpdate = pushLibrary;

const runner = new GameRunner({
  openExternal: (u) => shell.openExternal(u),
  onState: (key, state) => send('game:state', key, state),
  onSession: (key, minutes) => { store.addSession(key, minutes); send('game:session', key, minutes); pushLibrary(); },
  log,
});

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 860, minWidth: 1100, minHeight: 700,
    frame: false, backgroundColor: '#05060a', show: false,
    title: 'Pulse',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('http://localhost:5173') && !url.startsWith('file://')) e.preventDefault(); });
  const q = demoDir ? { demo: '1' } : {};
  if (process.env.PULSE_DEV) win.loadURL('http://localhost:5173/' + (demoDir ? '?demo=1' : ''));
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), { query: q });
  win.on('maximize', () => send('win:state', 'max'));
  if (capturesDir) win.webContents.once('did-finish-load', () => runCaptures().catch((e) => { log('captures', e.stack); app.exit(1); }));
}

async function runCaptures() {
  fs.mkdirSync(capturesDir, { recursive: true });
  win.setSize(1440, 860);
  await library.scan();
  pushLibrary();
  // Attend que les images soient téléchargées (60 s max).
  for (let i = 0; i < 120 && (artwork.active || artwork.queue.length); i++) await new Promise((r) => setTimeout(r, 500));
  pushLibrary();
  await new Promise((r) => setTimeout(r, 1500));
  const shots = ['login', 'home', 'home-2', 'library', 'library-epic', 'game', 'palette', 'settings'];
  for (const name of shots) {
    const ready = new Promise((r) => { const h = (_e, n) => { if (n === name) { ipcMain.removeListener('demo:ready', h); r(); } }; ipcMain.on('demo:ready', h); setTimeout(r, 6000); });
    send('demo:goto', name);
    await ready;
    await new Promise((r) => setTimeout(r, 1600)); // fin des animations
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(capturesDir, `${name}.png`), img.toPNG());
  }
  const report = library.view().map((g) => `${g.platform}\t${g.title}\tcover=${!!g.art.cover}\thero=${!!g.art.hero}\tlogo=${!!g.art.logo}`).join('\n');
  fs.writeFileSync(path.join(capturesDir, 'images.txt'), report);
  app.exit(0);
}

app.whenReady().then(() => {
  protocol.handle('pulse-art', (req) => {
    const u = new URL(req.url);
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    const file = path.normalize(path.join(artDir, rel));
    if (!file.startsWith(artDir + path.sep)) return new Response('', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });

  ipcMain.handle('library:get', async () => {
    if (!library.games.length) await library.scan();
    return { games: library.view(), platforms: library.platforms, demo: !!demoDir };
  });
  ipcMain.handle('library:rescan', async () => { await library.scan(); return { games: library.view(), platforms: library.platforms }; });
  ipcMain.handle('game:launch', async (_e, key) => {
    const g = library.find(key);
    if (!g) throw new Error('Jeu introuvable.');
    if (demoDir) { store.markPlayed(key); pushLibrary(); return true; }
    await runner.launch(g, { steamPath: library.steamPath });
    store.markPlayed(key);
    pushLibrary();
    return true;
  });
  ipcMain.handle('game:install', async (_e, key) => {
    const g = library.find(key);
    if (!g) throw new Error('Jeu introuvable.');
    if (!demoDir) await runner.install(g, { steamPath: library.steamPath });
    return true;
  });
  ipcMain.handle('game:favorite', (_e, key, on) => { store.setFavorite(key, !!on); pushLibrary(); return true; });
  ipcMain.handle('game:folder', (_e, key) => { const g = library.find(key); if (g && g.installDir) shell.openPath(g.installDir); return true; });
  ipcMain.handle('game:refreshArt', (_e, key) => { const g = library.find(key); if (g) artwork.request(g, { force: true }); return true; });
  ipcMain.handle('settings:get', () => ({ ...store.data.settings, version: app.getVersion() }));
  ipcMain.handle('settings:set', (_e, patch) => {
    const before = store.data.settings.steamGridDbKey;
    store.setSettings({ steamGridDbKey: String((patch && patch.steamGridDbKey) || '').trim() });
    if (store.data.settings.steamGridDbKey && store.data.settings.steamGridDbKey !== before) {
      for (const g of library.games) { const k = artwork.known(g.key); if (!k.cover || !k.hero || !k.logo) artwork.request(g, { force: true }); }
    }
    return store.data.settings;
  });
  ipcMain.handle('cloud:merge', (_e, rows) => { store.merge(rows); pushLibrary(); return { playtime: store.data.playtime, lastPlayed: store.data.lastPlayed, favorites: store.data.favorites }; });
  ipcMain.handle('shell:open', (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return true; });
  ipcMain.on('win', (_e, action) => {
    if (!win) return;
    if (action === 'min') win.minimize();
    else if (action === 'max') win.isMaximized() ? win.unmaximize() : win.maximize();
    else if (action === 'close') win.close();
  });
  createWindow();
});

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
