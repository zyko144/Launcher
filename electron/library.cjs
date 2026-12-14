'use strict';
// Réunit les jeux de toutes les boutiques en une seule bibliothèque.
// Démarrage instantané : la dernière bibliothèque est gardée sur le disque et affichée tout de suite,
// puis chaque boutique est relue en parallèle et ajoutée dès qu'elle répond.
const fs = require('fs');
const path = require('path');
const steam = require('./stores/steam.cjs');
const epic = require('./stores/epic.cjs');
const gog = require('./stores/gog.cjs');
const uninstall = require('./stores/uninstall.cjs');
const { normTitle } = require('./artwork.cjs');

const PLATFORM_ORDER = ['steam', 'epic', 'gog', 'ea', 'ubisoft', 'rockstar', 'battlenet', 'riot'];

class Library {
  constructor({ store, artwork, demoDir, cacheFile, log }) {
    this.store = store;
    this.artwork = artwork;
    this.demoDir = demoDir;
    this.cacheFile = cacheFile;
    this.log = log || (() => {});
    this.byStore = { steam: [], epic: [], gog: [], other: [] };
    this.games = [];
    this.platforms = {};
    this.steamPath = null;
    this.scanning = null;
    this.onUpdate = () => {};
    this.titleQueueRunning = false;
    this.loadCache();
  }

  loadCache() {
    if (!this.cacheFile) return;
    try {
      const c = JSON.parse(fs.readFileSync(this.cacheFile, 'utf8'));
      if (c && c.byStore) { this.byStore = { ...this.byStore, ...c.byStore }; this.steamPath = c.steamPath || null; this.rebuild(); }
    } catch {}
  }

  saveCache() {
    if (!this.cacheFile) return;
    try {
      fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true });
      fs.writeFileSync(this.cacheFile + '.tmp', JSON.stringify({ byStore: this.byStore, steamPath: this.steamPath }));
      fs.renameSync(this.cacheFile + '.tmp', this.cacheFile);
    } catch {}
  }

  rebuild() {
    const owned = (this.store.data.steam && this.store.data.steam.owned) || [];
    const steamGames = new Map(this.byStore.steam.map((g) => [g.storeId, { ...g }]));
    // Jeux possédés du compte Steam connecté : ajoutés (installables) même s'ils n'ont jamais été lancés ici.
    for (const o of owned) {
      const g = steamGames.get(o.id);
      if (g) { if (!g.title) { g.title = o.name; g.needsTitle = false; } g.playtimeStoreMinutes = Math.max(g.playtimeStoreMinutes || 0, o.minutes || 0); continue; }
      steamGames.set(o.id, {
        key: `steam:${o.id}`, platform: 'steam', storeId: o.id, title: o.name, installed: false, installDir: null, sizeBytes: null,
        playtimeStoreMinutes: o.minutes || 0, lastPlayedStore: null,
        launch: { type: 'steam', target: `steam://rungameid/${o.id}` }, install: { type: 'steam', target: `steam://install/${o.id}` },
      });
    }
    const all = [...steamGames.values(), ...this.byStore.epic, ...this.byStore.gog, ...this.byStore.other];
    for (const g of all) if (g.platform === 'steam') g.steamPath = this.steamPath;
    const titles = (this.artwork.titleCache) || {};
    for (const g of all) {
      if (g.needsTitle) {
        const t = titles['t:' + g.storeId];
        if (t) { g.needsTitle = false; if (!t.name || (t.type && t.type !== 'game')) g.hiddenNonGame = true; else g.title = t.name; }
      }
    }
    const platforms = {};
    for (const g of all) if (g.title && !g.hiddenNonGame) platforms[g.platform] = (platforms[g.platform] || 0) + 1;
    this.platforms = { detected: platforms };
    this.games = all;
  }

  scan() {
    if (this.scanning) return this.scanning;
    const d = this.demoDir;
    const jobs = {
      steam: steam.scan(d ? { steamPath: path.join(d, 'Steam') } : {}),
      epic: epic.scan(d ? { epicData: path.join(d, 'Epic') } : {}),
      gog: d ? Promise.resolve({ games: [] }) : gog.scan(),
      other: d ? Promise.resolve(this.demoOthers()) : uninstall.scan(),
    };
    this.scanning = Promise.all(Object.entries(jobs).map(async ([k, p]) => {
      try {
        const r = await p;
        this.byStore[k] = r.games || [];
        if (k === 'steam') this.steamPath = r.steamPath || null;
      } catch (e) { this.log('scan', k, e.message); }
      this.rebuild();
      this.onUpdate();
    })).then(() => {
      this.saveCache();
      this.resolveTitles();
      this.scanning = null;
      return this.view();
    });
    return this.scanning;
  }

  demoOthers() {
    try { return { games: JSON.parse(fs.readFileSync(path.join(this.demoDir, 'others.json'), 'utf8')) }; }
    catch { return { games: [] }; }
  }

  // Jeux Steam désinstallés sans nom connu : demandés au magasin Steam, petit à petit.
  async resolveTitles() {
    if (this.titleQueueRunning) return;
    this.titleQueueRunning = true;
    try {
      for (const g of this.games.filter((x) => x.needsTitle)) {
        const info = await this.artwork.steamTitle(g.storeId);
        if (info === undefined) { await new Promise((r) => setTimeout(r, 30000)); continue; }
        this.rebuild();
        this.onUpdate();
        await new Promise((r) => setTimeout(r, 400));
      }
      this.saveCache();
    } finally { this.titleQueueRunning = false; }
  }

  find(key) { return this.games.find((g) => g.key === key); }

  // Un même jeu sur deux boutiques : une seule carte (la copie installée d'abord).
  merged() {
    const byTitle = new Map();
    for (const g of this.games) {
      if (!g.title || g.hiddenNonGame) continue;
      const t = normTitle(g.title) || g.key;
      const list = byTitle.get(t) || [];
      list.push(g);
      byTitle.set(t, list);
    }
    const rank = (g) => (g.installed ? 0 : 1) * 10 + Math.max(0, PLATFORM_ORDER.indexOf(g.platform));
    return [...byTitle.values()].map((list) => {
      list.sort((a, b) => rank(a) - rank(b));
      const main = list[0];
      main.alsoOn = [...new Set(list.slice(1).map((x) => x.platform).filter((p) => p !== main.platform))];
      main.twins = list.slice(1).map((x) => x.key);
      return main;
    });
  }

  view() {
    const s = this.store.data;
    return this.merged()
      .map((g) => {
        const art = this.artwork.known(g.key);
        if (!art.checked || !art.cover || !art.hero) this.artwork.request(g);
        const keys = [g.key, ...(g.twins || [])];
        const twins = keys.map((k) => this.find(k)).filter(Boolean);
        const playtime = Math.max(...keys.map((k) => s.playtime[k] || 0), ...twins.map((x) => x.playtimeStoreMinutes || 0));
        const lastPlayed = [...keys.map((k) => s.lastPlayed[k]), ...twins.map((x) => x.lastPlayedStore)].filter(Boolean).sort().pop() || null;
        return {
          key: g.key, title: g.title, platform: g.platform, alsoOn: g.alsoOn || [],
          installed: !!g.installed, installing: !!g.installing, canInstall: !!g.install, canLaunch: !!g.launch,
          sizeBytes: g.sizeBytes, installDir: g.installDir, playtime, lastPlayed,
          favorite: keys.some((k) => s.favorites[k]),
          art: { cover: art.cover || null, hero: art.hero || null, logo: art.logo || null, wallpaper: art.wallpaper || null, checked: !!art.checked },
        };
      })
      .sort((a, b) => (b.lastPlayed || '').localeCompare(a.lastPlayed || '') || a.title.localeCompare(b.title, 'fr'));
  }
}

module.exports = { Library, PLATFORM_ORDER };
