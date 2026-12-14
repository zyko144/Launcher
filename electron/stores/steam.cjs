'use strict';
// Steam : jeux installés (libraryfolders.vdf + appmanifest_*.acf) et jeux possédés déjà lancés
// (userdata/*/config/localconfig.vdf). Les fichiers de Steam sont seulement lus.
const fs = require('fs');
const path = require('path');
const vdf = require('../vdf.cjs');
const { regValue } = require('../registry.cjs');

const NOT_GAMES = new Set(['228980', '1070560', '1391110', '1628350', '1493710', '1826330', '250820', '1007']);

async function findSteamPath(override) {
  if (override) return override;
  const fromReg = await regValue('HKCU\\Software\\Valve\\Steam', 'SteamPath');
  if (fromReg && fs.existsSync(fromReg)) return path.normalize(fromReg);
  for (const p of ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam']) if (fs.existsSync(p)) return p;
  return null;
}

function readText(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } }

function libraryPaths(steamPath) {
  const paths = [steamPath];
  const text = readText(path.join(steamPath, 'steamapps', 'libraryfolders.vdf'));
  if (text) {
    const root = vdf.get(vdf.parse(text), 'libraryfolders') || {};
    for (const lib of Object.values(root)) {
      if (lib && typeof lib === 'object' && lib.path) paths.push(path.normalize(lib.path));
    }
  }
  const seen = new Set();
  return paths.filter((p) => { const k = p.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

function readManifest(file, steamapps) {
  const text = readText(file);
  if (!text) return null;
  const state = vdf.get(vdf.parse(text), 'AppState');
  if (!state) return null;
  const appId = vdf.get(state, 'appid');
  const name = vdf.get(state, 'name');
  if (!appId || !name || NOT_GAMES.has(appId)) return null;
  if (/^(proton|steamworks|steam linux runtime)/i.test(name)) return null;
  const flags = parseInt(vdf.get(state, 'StateFlags') || '0', 10);
  const installdir = vdf.get(state, 'installdir');
  const lastPlayed = parseInt(vdf.get(state, 'LastPlayed') || '0', 10);
  const size = parseInt(vdf.get(state, 'SizeOnDisk') || '0', 10);
  return {
    key: `steam:${appId}`,
    platform: 'steam',
    storeId: appId,
    title: name,
    installed: (flags & 4) !== 0,
    installing: (flags & 4) === 0 && flags !== 0,
    installDir: installdir ? path.join(steamapps, 'common', installdir) : null,
    sizeBytes: size || null,
    lastPlayedStore: lastPlayed > 0 ? new Date(lastPlayed * 1000).toISOString() : null,
    launch: { type: 'steam', target: `steam://rungameid/${appId}` },
    install: { type: 'steam', target: `steam://install/${appId}` },
  };
}

// Jeux déjà lancés par le compte (même désinstallés) : ce sont des jeux possédés.
function playedAppIds(steamPath) {
  const ids = new Map();
  const userdata = path.join(steamPath, 'userdata');
  let users = [];
  try { users = fs.readdirSync(userdata); } catch { return ids; }
  for (const u of users) {
    const text = readText(path.join(userdata, u, 'config', 'localconfig.vdf'));
    if (!text) continue;
    const apps = vdf.get(vdf.parse(text), 'UserLocalConfigStore', 'Software', 'Valve', 'Steam', 'apps');
    if (!apps || typeof apps !== 'object') continue;
    for (const [id, info] of Object.entries(apps)) {
      if (!/^\d+$/.test(id) || NOT_GAMES.has(id)) continue;
      const lp = parseInt((info && info.LastPlayed) || '0', 10);
      const pt = parseInt((info && info.Playtime) || '0', 10);
      if (lp <= 0 && pt <= 0) continue;
      const prev = ids.get(id);
      ids.set(id, { lastPlayed: Math.max(lp, prev ? prev.lastPlayed : 0), playtime: Math.max(pt, prev ? prev.playtime : 0) });
    }
  }
  return ids;
}

async function scan(opts = {}) {
  const steamPath = await findSteamPath(opts.steamPath);
  if (!steamPath || !fs.existsSync(path.join(steamPath, 'steamapps'))) return { available: false, games: [], steamPath: null };
  const games = new Map();
  for (const lib of libraryPaths(steamPath)) {
    const steamapps = path.join(lib, 'steamapps');
    let files = [];
    try { files = fs.readdirSync(steamapps); } catch { continue; }
    for (const f of files) {
      if (!/^appmanifest_\d+\.acf$/i.test(f)) continue;
      const g = readManifest(path.join(steamapps, f), steamapps);
      if (g) games.set(g.storeId, g);
    }
  }
  const played = playedAppIds(steamPath);
  for (const [id, info] of played) {
    const g = games.get(id);
    if (g) { g.playtimeStoreMinutes = info.playtime || 0; continue; }
    games.set(id, {
      key: `steam:${id}`, platform: 'steam', storeId: id, title: null, needsTitle: true,
      installed: false, installDir: null, sizeBytes: null, playtimeStoreMinutes: info.playtime || 0,
      lastPlayedStore: info.lastPlayed > 0 ? new Date(info.lastPlayed * 1000).toISOString() : null,
      launch: { type: 'steam', target: `steam://rungameid/${id}` },
      install: { type: 'steam', target: `steam://install/${id}` },
    });
  }
  return { available: true, games: [...games.values()], steamPath };
}

module.exports = { scan, findSteamPath, readManifest, libraryPaths, playedAppIds };
