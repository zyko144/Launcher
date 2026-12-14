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

export const api = typeof window !== 'undefined' && window.pulse ? window.pulse : web;
export const isDemo = new URLSearchParams(location.search).has('demo') || !api.isElectron;
