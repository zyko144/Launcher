const mockSettings = { steamGridDbKey: '', version: 'aperçu', gameMode: true, discordStatus: true, discordAppId: '', autostart: true, forceFront: true, dlLimit: 0, steamcmdAccounts: [{ name: 'ath', persona: 'Ath', ready: true }, { name: 'ath2', persona: 'Ath (2)', ready: false }] };
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
// Pont vers Electron (window.pulse). Dans un navigateur : données d'exemple.
import { mockLibrary } from './mock.js';

const noop = () => () => {};
const SHOWCASE = typeof location !== 'undefined' && location.search.includes('vitrine');
let showcaseData = null;
const progressCbs = new Set();
async function showcaseLibrary() {
  showcaseData = await (await fetch('/showcase/data.json')).json();
  const now = Date.now();
  const games = showcaseData.games.map((s, i) => ({
    key: `${s.platform}:${s.id}`, steamId: s.id, title: s.title, platform: s.platform, alsoOn: s.title === 'Rocket League' ? ['epic'] : [], installed: s.installed, installing: false,
    canInstall: !s.installed, canLaunch: s.installed, sizeBytes: (8 + (i * 13) % 90) * 1024 ** 3, installDir: null, playtime: s.playtime, tracked: 0,
    lastPlayed: new Date(now - i * 86400000 * (i < 6 ? 1 : 3)).toISOString(), favorite: i % 6 === 0, owned: s.installed ? true : null,
    variants: s.title === 'Rocket League' ? [{ key: `steam:${s.id}`, platform: 'steam', installed: true }, { key: 'epic:Sugar', platform: 'epic', installed: true }] : [],
    art: s.art,
  }));
  const detected = {};
  for (const g of games) detected[g.platform] = (detected[g.platform] || 0) + 1;
  return { games, platforms: { detected }, demo: false };
}
let mock = null;

const web = {
  isElectron: false,
  // ?vitrine : vraies images (public/showcase, préparé par tools/showcase/fetch.mjs) pour la vidéo de présentation.
  getLibrary: async () => (mock = mock || (SHOWCASE ? await showcaseLibrary() : mockLibrary())),
  rescan: async () => mock,
  launch: async () => true,
  install: async (key) => {
    if (!SHOWCASE) return true;
    // Vitrine : téléchargement simulé (60 Go à ~90 Mo/s) pour montrer la progression.
    const total = 60 * 1024 ** 3; let bytes = 0;
    const id = setInterval(() => { bytes = Math.min(total, bytes + 92 * 1024 ** 2 * 0.5 * (0.85 + Math.random() * 0.3)); progressCbs.forEach((cb) => cb(key, { done: false, pct: (bytes / total) * 100, bytes, total })); if (bytes >= total) clearInterval(id); }, 500);
    return true;
  },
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
    if (SHOWCASE) return (g && showcaseData.details[g.steamId]) || { found: false };
    return {
      found: true, steamAppId: '0', storeUrl: 'https://store.steampowered.com',
      short: `${g ? g.title : 'Ce jeu'} t'emmène dans une aventure en coopération où chaque partie est différente. (Texte d'exemple : dans l'appli, la vraie description vient du magasin Steam.)`,
      about: ['Une aventure à vivre seul ou entre amis', "Explore des zones générées à chaque partie, récupère du matériel et aide tes coéquipiers à progresser jusqu'au sommet.", 'Fonctionnalités', '• Coopération jusqu\'à 4 joueurs', '• Monde différent à chaque partie', '• Plus de 100 objets à découvrir'],
      genres: ['Action', 'Aventure', 'Indépendant'], features: ['Multijoueur', 'Coopération en ligne', 'Succès Steam', 'Compatibilité manette complète'],
      developers: ['Studio Exemple'], publishers: ['Éditeur Exemple'], release: '20 juin 2025',
      metacritic: { score: 86 }, reviews: { label: 'Très positives', pct: 94, total: 120534 }, screenshots: [],
    };
  },
  getSettings: async () => ({ ...mockSettings }),
  setSettings: async (p) => Object.assign(mockSettings, p),
  mergeCloud: async () => ({}),
  openExternal: async (u) => { window.open(u, '_blank'); },
  win: () => {},
  steamStatus: async () => ({ accounts: [{ steamId: '7656119', persona: 'Ath', count: 214, hours: 2140, primary: true, active: true, error: null, source: 'api', fetchedAt: new Date().toISOString() }, { steamId: '7656120', persona: 'Ath2', count: 1, hours: 0, partial: true, error: null, source: 'api', fetchedAt: new Date().toISOString() }], connected: { steamId: '7656119', persona: 'Ath', count: 214, error: null }, local: [{ steamId: '7656120', persona: 'Ath2' }], hasApiKey: false, steamInstalled: true }),
  steamKeyWizard: async () => web.steamStatus(),
  epicStatus: async () => ({ account: 'Ath', folder: null, ready: true }),
  epicLogin: async () => ({ account: 'Ath', folder: null, ready: true }),
  epicLoginCode: async () => ({ account: 'Ath', folder: null, ready: true }),
  epicLogout: async () => ({ account: null, folder: null, ready: true }),
  installLocations: async (key) => (key && key.startsWith('epic:') ? [{ path: 'D:\\Pulse Games', free: 734 * 1024 ** 3, total: 931 * 1024 ** 3 }, { path: 'C:\\Pulse Games', free: 182 * 1024 ** 3, total: 476 * 1024 ** 3 }] : web.steamLibraries()),
  storeFeatured: async () => (SHOWCASE && showcaseData?.store?.length ? showcaseData.store : [
    { label: 'Meilleures ventes', items: ['Counter-Strike 2', 'Marvel Rivals', 'Monster Hunter Wilds', 'Elden Ring', 'Helldivers 2', 'Baldur’s Gate 3', 'Cyberpunk 2077', 'PEAK'].map((n, i) => ({ appId: String(100 + i), name: n, image: null, price: i === 0 ? 'Gratuit' : `${19 + i * 5},99 €`, discount: i === 3 ? 40 : 0 })) },
    { label: 'Bientôt disponibles', items: ['Hollow Knight: Silksong', 'Hades II', 'Subnautica 2', 'The Witcher 4', 'GTA VI', 'Slay the Spire 2'].map((n, i) => ({ appId: String(200 + i), name: n, image: null, price: null, discount: 0 })) },
  ]),
  storeSearch: async (term) => [{ appId: '1145360', name: `${term} (exemple)`, image: null, price: '24,50 €', discount: 0 }],
  // Roblox (aperçu) : images générées, lancement simulé.
  robloxStatus: async () => ({ installed: true, version: 'version-aperçu', upToDate: true }),
  robloxGames: async (q) => [['Brookhaven RP', 612000], ['Adopt Me!', 154000], ['Blox Fruits', 398000], ['Grow a Garden', 1210000], ['Murder Mystery 2', 96000], ['Jailbreak', 41000], ['Tower of Hell', 38000], ['DOORS', 27000], ['Arsenal', 19000], ['Natural Disaster Survival', 12000], ['Royale High', 22000], ['Build A Boat', 15000]]
    .filter(([n]) => !q || n.toLowerCase().includes(q.toLowerCase())).map(([name, players], i) => ({ placeId: 1000 + i, universeId: 2000 + i, name, players, creator: 'Studio', image: null })),
  robloxPlay: async () => true,
  robloxDetail: async (id) => {
    const g = (await web.robloxGames()).find((x) => x.universeId === id) || {};
    return { ...g, description: "Bienvenue ! (Texte d'exemple : dans l'appli, la vraie description vient de Roblox.)\n\nConstruis ta maison, choisis un métier et joue avec tes amis.\n\n- Nouvelles voitures\n- Nouveaux quartiers", visits: 74200000000, favorites: 25300000, likes: 6900000, dislikes: 1100000, maxPlayers: 18, price: null, genre: 'Roleplay', created: '2020-04-21T00:00:00Z', updated: new Date(Date.now() - 2 * 86400000).toISOString(), images: [g.image, g.image, g.image].filter(Boolean) };
  },
  robloxRecent: async () => (await web.robloxGames()).slice(0, 10).map((g, i) => ({ ...g, lastPlayed: new Date(Date.now() - (i * 7 + 1) * 3600000).toISOString() })),
  robloxLibrary: async () => (await web.robloxGames()).slice(0, 3).map((g, i) => ({ ...g, key: `roblox:${g.universeId}`, playtime: [2840, 610, 95][i], lastPlayed: new Date(Date.now() - (i * 20 + 2) * 3600000).toISOString(), favorite: i === 0 })),
  onRobloxLibrary: noop,
  robloxAccount: async () => web._rbx || null,
  robloxConnect: async (name) => (web._rbx = { id: 1, name, displayName: name, avatar: null }),
  robloxDisconnect: async () => { web._rbx = null; },
  onRobloxProgress: noop,
  storeDetails: async (appId) => (SHOWCASE && showcaseData?.details?.[appId]) || ({ found: true, steamAppId: appId, name: 'Jeu du magasin', short: "Description d'exemple : dans l'appli, la vraie vient du magasin Steam.", about: ['Un jeu d’exemple.'], genres: ['Action'], features: [], developers: ['Studio'], publishers: ['Éditeur'], release: '2026', reviews: { label: 'Très positives', total: 52000, pct: 93 }, screenshots: [], storeUrl: 'https://store.steampowered.com', price: '24,50 €', comingSoon: false }),
  friends: async () => ({ friends: [
    { steamId: '1', name: 'Léo', avatar: null, state: 'ingame', game: 'Rocket League' }, { steamId: '2', name: 'Maxime', avatar: null, state: 'ingame', game: 'PEAK' },
    { steamId: '3', name: 'Sarah', avatar: null, state: 'online', game: null }, { steamId: '4', name: 'Nico', avatar: null, state: 'online', game: null },
    { steamId: '5', name: 'Kenzo', avatar: null, state: 'offline', game: null }, { steamId: '6', name: 'Inès', avatar: null, state: 'offline', game: null },
  ], error: null }),
  friendCommon: async () => ({ games: [{ appId: '252950', name: 'Rocket League', minutes: 52000 }, { appId: '3527290', name: 'PEAK', minutes: 900 }], error: null }),
  steamOpen: async () => true,
  steamChat: async () => true,
  gameUpdate: async () => 'started',
  downloadFirst: async () => true,
  gameStop: async () => true,
  steamAvatar: async () => null,
  onAutolaunch: () => () => {},
  steamcmdLogin: async () => ({ need: 'password' }),
  steamcmdLoginContinue: async (t) => (t && t.length > 5 ? { need: 'app' } : { ok: true }),
  steamcmdLoginCancel: async () => true,
  gameSize: async () => 52e9,
  playStats: async () => { const d = {}; for (let i = 0; i < 60; i++) { if (i % 3 !== 1) d[new Date(Date.now() - i * 864e5).toISOString().slice(0, 10)] = 20 + ((i * 37) % 200); } return { days: d, sessions: {}, longest: {} }; },
  gameSaves: async (key, action) => (action === 'info' ? { at: new Date(Date.now() - 3600e3).toISOString(), bytes: 2.4e6 } : { ok: true }),
  onSavesAuto: () => () => {},
  friendAction: async (action) => (action === 'avatar' ? { ok: true } : action === 'list' ? { requests: [{ steamId: '7', name: 'Yanis', avatar: null, incoming: true }] } : { ok: true }),
  verify: async () => true,
  gameClips: async () => (SHOWCASE ? { clips: [] } : { installed: true, clips: [1, 2, 3, 4].map((i) => ({ path: `C:/clips/${i}.mp4`, name: `Rocket League ${i}`, at: Date.now() - i * 3600e3, size: 42e6, thumb: null })) }),
  clipOpen: async () => true,
  achievements: async () => (SHOWCASE ? { available: false } : { available: true, private: false, total: 88, done: 31, items: Array.from({ length: 24 }, (_, i) => ({ name: `Succès ${i + 1}`, desc: 'Marque un but en l’air', icon: null, unlocked: i < 9, pct: 3 + i * 4 })) }),
  uninstall: async () => true,
  storeGetFree: async () => true,
  diskStatus: async () => ({ running: false, at: Date.now() - 3600000, steamLibraries: 2, epic: 4, gog: 1, enabled: true }),
  diskScan: async () => web.diskStatus(),
  diskScanEnable: async () => web.diskStatus(),
  platformIcons: async () => ({}),
  steamConnect: async () => web.steamStatus(),
  steamSetPrimary: async () => web.steamStatus(),
  steamLogin: async () => web.steamStatus(),
  steamDisconnect: async () => ({ connected: null, local: [{ steamId: '7656119', persona: 'Ath' }], hasApiKey: false }),
  steamApiKey: async () => web.steamStatus(),
  settingsExport: async () => ({ at: 0, data: {} }),
  settingsImport: async () => false,
  bootOk: () => {},
  onSettingsChanged: noop,
  onLibrary: noop, onGameState: noop, onSession: noop, onDemo: noop, demoReady: () => {},
  onProgress: (cb) => { progressCbs.add(cb); return () => progressCbs.delete(cb); },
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
    installLocations: (key) => call('install_locations', { key }),
    pauseDownloads: (on, key) => call('download_pause', { on: !!on, key: key || null }),
    epicStatus: () => call('epic_status'),
    epicLogin: () => call('epic_login'),
    epicLoginCode: (text) => call('epic_login_code', { text }),
    epicLogout: () => call('epic_logout'),
    prefer: (key) => call('game_prefer', { key }),
    verify: (key) => call('game_verify', { key }),
    gameClips: (key) => call('game_clips', { key }),
    clipOpen: (path) => call('clip_open', { path }),
    achievements: (key) => call('game_achievements', { key }),
    uninstall: (key) => call('game_uninstall', { key }),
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
    settingsExport: () => call('settings_export'),
    settingsImport: (value) => call('settings_import', { value }),
    bootOk: () => { call('boot_ok').catch(() => {}); },
    onSettingsChanged: on('settings:changed', () => []),
    setSettings: (patch) => call('settings_set', { patch }),
    mergeCloud: (rows) => call('cloud_merge', { rows: (rows || []).map((r) => ({ game_key: r.game_key, playtime_minutes: r.playtime_minutes || 0, last_played: r.last_played || null, favorite: !!r.favorite })) }),
    openExternal: (url) => call('open_url', { url }),
    win: (action) => { call('win', { action }); },
    logError: (text) => { call('log_error', { text: String(text) }); },
    steamStatus: () => call('steam_status'),
    steamConnect: (steamId, persona) => call('steam_connect', { steamId, persona: persona || null }),
    steamLogin: () => call('steam_login'),
    steamDisconnect: (steamId) => call('steam_disconnect', { steamId: steamId || null }),
    steamSetPrimary: (steamId) => call('steam_set_primary', { steamId }),
    steamKeyWizard: () => call('steam_key_wizard'),
    storeFeatured: () => call('store_featured'),
    storeSearch: (term) => call('store_search', { term }),
    robloxStatus: () => call('roblox_status'),
    robloxGames: (query) => call('roblox_games', { query }),
    robloxPlay: (placeId) => call('roblox_play', { placeId: placeId ?? null }),
    robloxDetail: (universeId) => call('roblox_detail', { universeId }),
    robloxRecent: () => call('roblox_recent'),
    robloxLibrary: () => call('roblox_library'),
    onRobloxLibrary: on('roblox:library', (p) => [p]),
    robloxAccount: () => call('roblox_account'),
    robloxConnect: (username) => call('roblox_connect', { username }),
    robloxDisconnect: () => call('roblox_disconnect'),
    onRobloxProgress: on('roblox:progress', (p) => [p]),
    storeDetails: (appId) => call('store_details', { appId: String(appId) }),
    friends: () => call('friends_list'),
    friendCommon: (steamId) => call('friend_common', { steamId }),
    steamOpen: (uri) => call('steam_open', { uri }),
    steamChat: () => call('steam_chat'),
    gameUpdate: (key) => call('game_update', { key }),
    downloadFirst: (key) => call('download_first', { key }),
    gameStop: (key) => call('game_stop', { key }),
    steamAvatar: () => call('steam_avatar'),
    onAutolaunch: on('game:autolaunch', (p) => [p.key]),
    steamcmdLogin: (account) => call('steamcmd_login', { account }),
    steamcmdLoginContinue: (text) => call('steamcmd_login_continue', { text: text == null ? null : text }),
    steamcmdLoginCancel: () => call('steamcmd_login_cancel'),
    gameSize: (key) => call('game_size', { key }),
    playStats: () => call('play_stats'),
    gameSaves: (key, action, cloud) => call('game_saves', { key, action, cloud }),
    onSavesAuto: on('saves:auto', (p) => [p.key]),
    friendAction: (action, target, interactive = true) => call('steam_friend_action', { action, target: target || null, interactive }),
    storeGetFree: (appId, title) => call('store_get_free', { appId: String(appId), title }),
    diskStatus: () => call('disk_status'),
    diskScan: () => call('disk_scan'),
    diskScanEnable: (on) => call('disk_scan_enable', { on: !!on }),
    platformIcons: () => call('platform_icons'),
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
