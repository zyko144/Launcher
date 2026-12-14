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
  getSettings: async () => ({ steamGridDbKey: '', version: 'aperçu' }),
  setSettings: async (p) => p,
  mergeCloud: async () => ({}),
  openExternal: async (u) => { window.open(u, '_blank'); },
  win: () => {},
  onLibrary: noop, onGameState: noop, onSession: noop, onDemo: noop, demoReady: () => {},
};

export const api = typeof window !== 'undefined' && window.pulse ? window.pulse : web;
export const isDemo = new URLSearchParams(location.search).has('demo') || !api.isElectron;
