import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
// Pont vers Electron (window.pulse). Dans un navigateur : données d'exemple.
import { mockLibrary } from './mock.js';

const noop = () => () => {};
let mock = null;

const web = {
  isElectron: false,
  getLibrary: async () => (mock = mock || mockLibrary()),
  rescan: async () => mock,
  launch: async () => true,
  install: async () => true,
  checkUpdate: async () => ({ available: false, current: 'aperçu' }),
  pauseDownloads: async () => true,
  prefer: async () => true,
  platformsStatus: async () => ['steam', 'epic', 'gog', 'ea', 'ubisoft', 'rockstar', 'battlenet', 'riot'].map((p, i) => ({ platform: p, count: [17, 3, 2, 3, 3, 1, 2, 1][i], enabled: true })),
  platformsSet: async () => web.platformsStatus(),
  openLauncher: async () => true,
  cancelDownload: async () => true,
  installUpdate: async () => true,
  steamLibraries: async () => [{ path: 'C:\\Program Files (x86)\\Steam', free: 182 * 1024 ** 3, total: 476 * 1024 ** 3 }, { path: 'D:\\SteamLibrary', free: 734 * 1024 ** 3, total: 931 * 1024 ** 3 }],
  setFavorite: async (key, on) => { const g = mock.games.find((x) => x.key === key); if (g) g.favorite = on; return true; },
  openFolder: async () => true,
  refreshArt: async () => true,
  setWallpaper: async () => true,
  details: async (key) => {
    const g = mock && mock.games.find((x) => x.key === key);
    return {
      found: true, steamAppId: '0', storeUrl: 'https://store.steampowered.com',
      short: `${g ? g.title : 'Ce jeu'} t'emmène dans une aventure en coopération où chaque partie est différente. (Texte d'exemple : dans l'appli, la vraie description vient du magasin Steam.)`,
      about: ['Une aventure à vivre seul ou entre amis', "Explore des zones générées à chaque partie, récupère du matériel et aide tes coéquipiers à progresser jusqu'au sommet.", 'Fonctionnalités', '• Coopération jusqu\'à 4 joueurs', '• Monde différent à chaque partie', '• Plus de 100 objets à découvrir'],
      genres: ['Action', 'Aventure', 'Indépendant'], features: ['Multijoueur', 'Coopération en ligne', 'Succès Steam', 'Compatibilité manette complète'],
      developers: ['Studio Exemple'], publishers: ['Éditeur Exemple'], release: '20 juin 2025',
      metacritic: { score: 86 }, reviews: { label: 'Très positives', pct: 94, total: 120534 }, screenshots: [],
    };
  },
  getSettings: async () => ({ steamGridDbKey: '', version: 'aperçu' }),
  setSettings: async (p) => p,
  mergeCloud: async () => ({}),
  openExternal: async (u) => { window.open(u, '_blank'); },
  win: () => {},
  steamStatus: async () => ({ connected: { steamId: '7656119', persona: 'Ath', count: 214, error: null }, local: [{ steamId: '7656119', persona: 'Ath' }], hasApiKey: false }),
  steamConnect: async () => web.steamStatus(),
  steamLogin: async () => web.steamStatus(),
  steamDisconnect: async () => ({ connected: null, local: [{ steamId: '7656119', persona: 'Ath' }], hasApiKey: false }),
  steamApiKey: async () => web.steamStatus(),
  onLibrary: noop, onGameState: noop, onSession: noop, onDemo: noop, onProgress: noop, demoReady: () => {},
};

// Pulse en Rust (Tauri) : mêmes fonctions, appelées par invoke ; événements écoutés par listen.
function tauriApi() {
  const call = (cmd, args) => invoke(cmd, args);
  const on = (name, map) => (cb) => {
    let off = null;
    let dead = false;
    listen(name, (e) => cb(...map(e.payload))).then((u) => { if (dead) u(); else off = u; });
    return () => { dead = true; if (off) off(); };
  };
  return {
    isElectron: true,
    getLibrary: () => call('library_get'),
    rescan: () => call('library_rescan'),
    launch: (key) => call('game_launch', { key }),
    install: (key, library) => call('game_install', { key, library: library || null }),
    steamLibraries: () => call('steam_libraries'),
    pauseDownloads: (on) => call('download_pause', { on: !!on }),
    prefer: (key) => call('game_prefer', { key }),
    platformsStatus: () => call('platforms_status'),
    platformsSet: (platform, enabled) => call('platforms_set', { platform, enabled: !!enabled }),
    openLauncher: (platform) => call('open_launcher', { platform }),
    cancelDownload: (key) => call('download_cancel', { key }),
    checkUpdate: () => call('update_check'),
    installUpdate: (url) => call('update_install', { url }),
    setFavorite: (key, on) => call('game_favorite', { key, on: !!on }),
    openFolder: (key) => call('game_folder', { key }),
    refreshArt: (key) => call('game_refresh_art', { key }),
    details: (key) => call('game_details', { key }),
    setWallpaper: (key, source) => call('game_wallpaper', { key, source: source ?? null }),
    getSettings: () => call('settings_get'),
    setSettings: (patch) => call('settings_set', { patch }),
    mergeCloud: (rows) => call('cloud_merge', { rows: (rows || []).map((r) => ({ game_key: r.game_key, playtime_minutes: r.playtime_minutes || 0, last_played: r.last_played || null, favorite: !!r.favorite })) }),
    openExternal: (url) => call('open_url', { url }),
    win: (action) => { call('win', { action }); },
    logError: (text) => { call('log_error', { text: String(text) }); },
    steamStatus: () => call('steam_status'),
    steamConnect: (steamId, persona) => call('steam_connect', { steamId, persona: persona || null }),
    steamLogin: () => call('steam_login'),
    steamDisconnect: () => call('steam_disconnect'),
    steamApiKey: (key) => call('steam_api_key', { key }),
    onLibrary: on('library:update', (p) => [p]),
    onGameState: on('game:state', (p) => [p.key, p.state]),
    onSession: on('game:session', (p) => [p.key, p.minutes]),
    onProgress: on('game:progress', (p) => [p.key, p.progress]),
    onDemo: on('demo:goto', (p) => [p]),
    demoReady: (name) => { call('demo_ready', { name }); },
  };
}

const isTauri = typeof window !== 'undefined' && !!window.__TAURI_INTERNALS__;
export const api = isTauri ? tauriApi() : typeof window !== 'undefined' && window.pulse ? window.pulse : web;
export const isDemo = new URLSearchParams(location.search).has('demo') || !api.isElectron;
