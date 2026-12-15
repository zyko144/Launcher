'use strict';
const { app, BrowserWindow, ipcMain, shell, protocol, net, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { LocalStore } = require('./store.cjs');
const { Artwork } = require('./artwork.cjs');
const { Library } = require('./library.cjs');
const { GameRunner } = require('./launcher.cjs');
const steamAccount = require('./stores/steamAccount.cjs');
const { Details } = require('./details.cjs');
const steamStore = require('./stores/steam.cjs');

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
const library = new Library({ store, artwork, demoDir, cacheFile: path.join(userData, 'library-cache.json'), log });
const details = new Details({ dir: path.join(userData, 'details'), fetchImpl: (u, o) => net.fetch(u, o), artwork, log });
let win = null;

function send(channel, ...a) { if (win && !win.isDestroyed()) win.webContents.send(channel, ...a); }

let pushTimer = null;
function pushLibrary() {
  if (pushTimer) return; // au plus une mise à jour toutes les 0,9 s
  pushTimer = setTimeout(() => { pushTimer = null; send('library:update', { games: library.view(), platforms: library.platforms }); }, 900);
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
  const shots = ['login', 'home', 'home-2', 'scroll-mid', 'library', 'library-epic', 'game', 'game-details', 'palette', 'settings'];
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
    else library.scan(); // la liste gardée s'affiche tout de suite, la mise à jour arrive ensuite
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
    if (g.platform === 'steam') watchInstall(g);
    return true;
  });

  // Compte Steam
  const steamStatus = () => ({
    connected: store.data.steam ? { steamId: store.data.steam.steamId, persona: store.data.steam.persona, count: (store.data.steam.owned || []).length, error: store.data.steam.error || null, fetchedAt: store.data.steam.fetchedAt } : null,
    local: steamAccount.localAccounts(library.steamPath),
    hasApiKey: !!store.data.settings.steamApiKey,
  });
  ipcMain.handle('steam:status', () => steamStatus());
  ipcMain.handle('steam:connect', async (_e, steamId, persona) => { await connectSteam(steamId, persona); return steamStatus(); });
  ipcMain.handle('steam:login', async () => {
    const id = await steamLoginWindow();
    if (id) await connectSteam(id, null);
    return steamStatus();
  });
  ipcMain.handle('steam:disconnect', () => { store.data.steam = null; store.save(); library.rebuild(); pushLibrary(); return steamStatus(); });
  ipcMain.handle('steam:apikey', async (_e, k) => {
    store.setSettings({ steamApiKey: String(k || '').trim() });
    if (store.data.steam) await connectSteam(store.data.steam.steamId, store.data.steam.persona);
    return steamStatus();
  });
  ipcMain.handle('game:details', async (_e, key) => {
    const g = library.find(key);
    if (!g) return { found: false };
    try { return await details.get(g); } catch (e) { log('details', e.message); return { found: false }; }
  });
  ipcMain.handle('game:wallpaper', async (_e, key, source) => {
    let src = source;
    if (source === 'local') {
      const r = await dialog.showOpenDialog(win, { title: "Choisir une image de fond", properties: ['openFile'], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] });
      if (r.canceled || !r.filePaths[0]) return false;
      src = r.filePaths[0];
    }
    const ok = await artwork.setWallpaper(key, src);
    pushLibrary();
    return ok;
  });
  ipcMain.handle('game:favorite', (_e, key, on) => { store.setFavorite(key, !!on); pushLibrary(); return true; });
  ipcMain.handle('game:folder', (_e, key) => { const g = library.find(key); if (g && g.installDir) shell.openPath(g.installDir); return true; });
  ipcMain.handle('game:refreshArt', (_e, key) => { const g = library.find(key); if (g) artwork.request(g, { force: true }); return true; });
  ipcMain.handle('settings:get', () => ({ steamGridDbKey: store.data.settings.steamGridDbKey, version: app.getVersion() }));
  ipcMain.handle('settings:set', (_e, patch) => {
    const before = store.data.settings.steamGridDbKey;
    store.setSettings({ steamGridDbKey: String((patch && patch.steamGridDbKey) || '').trim() });
    if (store.data.settings.steamGridDbKey && store.data.settings.steamGridDbKey !== before) refreshMissingArt();
    return { steamGridDbKey: store.data.settings.steamGridDbKey };
  });
  ipcMain.handle('cloud:merge', (_e, rows) => { store.merge(rows); pushLibrary(); return { playtime: store.data.playtime, lastPlayed: store.data.lastPlayed, favorites: store.data.favorites }; });
  ipcMain.handle('shell:open', (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return true; });
  ipcMain.on('log:error', (_e, text) => log('interface', String(text).slice(0, 4000)));
  ipcMain.on('win', (_e, action) => {
    if (!win) return;
    if (action === 'min') win.minimize();
    else if (action === 'max') win.isMaximized() ? win.unmaximize() : win.maximize();
    else if (action === 'close') win.close();
  });
  createWindow();
  if (!demoDir) {
    // Compte Steam de ce PC connecté tout seul ; liste des jeux possédés rafraîchie à chaque démarrage.
    library.scan().then(() => {
      // Clé SteamGridDB réglée : on recherche tout de suite les images qui manquent encore.
      refreshMissingArt();
      const acc = store.data.steam || steamAccount.localAccounts(library.steamPath)[0];
      if (acc) connectSteam(acc.steamId, acc.persona).then(() => library.resolveTitles());
    });
  }
});

function refreshMissingArt() {
  for (const g of library.games) {
    if (!g.title || g.hiddenNonGame) continue;
    const k = artwork.known(g.key);
    if (!k.cover || !k.hero || !k.logo) artwork.request(g, { force: true });
  }
}

async function connectSteam(steamId, persona) {
  const name = persona || (steamAccount.localAccounts(library.steamPath).find((a) => a.steamId === steamId) || {}).persona || steamId;
  let r;
  try { r = await steamAccount.fetchOwned((u, o) => net.fetch(u, o), steamId, store.data.settings.steamApiKey); }
  catch (e) { r = { ok: false, reason: e.message }; }
  const prev = store.data.steam && store.data.steam.steamId === steamId ? store.data.steam : null;
  store.data.steam = {
    steamId, persona: name,
    owned: r.ok ? r.games : (prev ? prev.owned : []),
    error: r.ok ? null : r.reason,
    fetchedAt: r.ok ? new Date().toISOString() : (prev && prev.fetchedAt) || null,
  };
  store.save();
  library.rebuild();
  pushLibrary();
}

// Connexion à un compte Steam par la page officielle de Steam (Pulse ne voit pas le mot de passe).
function steamLoginWindow() {
  return new Promise((resolve) => {
    const w = new BrowserWindow({ width: 820, height: 760, parent: win, modal: true, title: 'Connexion à Steam', backgroundColor: '#171a21', autoHideMenuBar: true, webPreferences: { partition: 'persist:steam-login', sandbox: true } });
    let done = false;
    const finish = async (url) => {
      if (done) return;
      done = true;
      let id = null;
      try { id = await steamAccount.verifyOpenId((u, o) => net.fetch(u, o), url); } catch {}
      w.destroy();
      resolve(id);
    };
    const check = (e, url) => { if (url.startsWith(steamAccount.RETURN)) { e.preventDefault(); finish(url); } };
    w.webContents.on('will-redirect', check);
    w.webContents.on('will-navigate', check);
    w.on('closed', () => { if (!done) { done = true; resolve(null); } });
    w.loadURL(steamAccount.openIdUrl());
  });
}

// Installation Steam : progression lue dans appmanifest_<id>.acf (octets téléchargés / à télécharger).
const watching = new Map();
function watchInstall(g) {
  if (watching.has(g.key) || !library.steamPath) return;
  const started = Date.now();
  const tick = () => {
    let found = null;
    for (const lib of steamStore.libraryPaths(library.steamPath)) {
      const f = path.join(lib, 'steamapps', `appmanifest_${g.storeId}.acf`);
      if (fs.existsSync(f)) { found = f; break; }
    }
    if (found) {
      try {
        const st = require('./vdf.cjs').get(require('./vdf.cjs').parse(fs.readFileSync(found, 'utf8')), 'AppState') || {};
        const flags = parseInt(st.StateFlags || '0', 10);
        const done = parseInt(st.BytesDownloaded || '0', 10);
        const total = parseInt(st.BytesToDownload || '0', 10);
        if (flags & 4 && !(flags & 1024)) {
          watching.delete(g.key);
          send('game:progress', g.key, { done: true });
          library.scan();
          return;
        }
        send('game:progress', g.key, { pct: total ? Math.min(100, (done / total) * 100) : 0, done: false, bytes: done, total });
      } catch {}
    } else if (Date.now() - started > 15 * 60000) { watching.delete(g.key); send('game:progress', g.key, null); return; }
    if (Date.now() - started > 6 * 3600000) { watching.delete(g.key); return; }
    watching.set(g.key, setTimeout(tick, 2000));
  };
  watching.set(g.key, setTimeout(tick, 2500));
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
