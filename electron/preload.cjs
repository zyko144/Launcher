'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => {
  const h = (_e, ...a) => cb(...a);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
};

contextBridge.exposeInMainWorld('pulse', {
  isElectron: true,
  getLibrary: () => ipcRenderer.invoke('library:get'),
  rescan: () => ipcRenderer.invoke('library:rescan'),
  launch: (key) => ipcRenderer.invoke('game:launch', key),
  install: (key) => ipcRenderer.invoke('game:install', key),
  setFavorite: (key, on) => ipcRenderer.invoke('game:favorite', key, on),
  openFolder: (key) => ipcRenderer.invoke('game:folder', key),
  setWallpaper: (key, source) => ipcRenderer.invoke('game:wallpaper', key, source),
  details: (key) => ipcRenderer.invoke('game:details', key),
  refreshArt: (key) => ipcRenderer.invoke('game:refreshArt', key),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  mergeCloud: (rows) => ipcRenderer.invoke('cloud:merge', rows),
  openExternal: (url) => ipcRenderer.invoke('shell:open', url),
  win: (action) => ipcRenderer.send('win', action),
  logError: (text) => ipcRenderer.send('log:error', text),
  steamStatus: () => ipcRenderer.invoke('steam:status'),
  steamConnect: (id, persona) => ipcRenderer.invoke('steam:connect', id, persona),
  steamLogin: () => ipcRenderer.invoke('steam:login'),
  steamDisconnect: () => ipcRenderer.invoke('steam:disconnect'),
  steamApiKey: (k) => ipcRenderer.invoke('steam:apikey', k),
  onProgress: on('game:progress'),
  onLibrary: on('library:update'),
  onGameState: on('game:state'),
  onSession: on('game:session'),
  onDemo: on('demo:goto'),
  demoReady: (name) => ipcRenderer.send('demo:ready', name),
});
