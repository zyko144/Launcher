'use strict';
// Réunit les jeux de toutes les boutiques en une seule bibliothèque.
const fs = require('fs');
const path = require('path');
const steam = require('./stores/steam.cjs');
const epic = require('./stores/epic.cjs');
const gog = require('./stores/gog.cjs');
const uninstall = require('./stores/uninstall.cjs');
const { normTitle } = require('./artwork.cjs');

const PLATFORM_ORDER = ['steam', 'epic', 'gog', 'ea', 'ubisoft', 'rockstar', 'battlenet', 'riot'];

class Library {
  constructor({ store, artwork, demoDir, log }) {
    this.store = store;
    this.artwork = artwork;
    this.demoDir = demoDir;
    this.log = log || (() => {});
    this.games = [];
    this.platforms = {};
    this.steamPath = null;
    this.onUpdate = () => {};
    this.titleQueueRunning = false;
  }

  async scan() {
    const d = this.demoDir;
    const jobs = {
      steam: steam.scan(d ? { steamPath: path.join(d, 'Steam') } : {}),
      epic: epic.scan(d ? { epicData: path.join(d, 'Epic') } : {}),
      gog: d ? Promise.resolve({ available: false, games: [] }) : gog.scan(),
      other: d ? Promise.resolve(this.demoOthers()) : uninstall.scan(),
    };
    const results = {};
    await Promise.all(Object.entries(jobs).map(async ([k, p]) => {
      try { results[k] = await p; } catch (e) { this.log('scan', k, e.message); results[k] = { available: false, games: [] }; }
    }));
    this.steamPath = results.steam.steamPath || null;
    let all = [...results.steam.games, ...results.epic.games, ...results.gog.games, ...results.other.games];
    for (const g of all) if (g.platform === 'steam') g.steamPath = this.steamPath;

    const platforms = {};
    for (const g of all) platforms[g.platform] = (platforms[g.platform] || 0) + 1;
    this.platforms = { detected: platforms, steam: results.steam.available, epic: results.epic.available };
    this.games = all;
    this.resolveTitles();
    return this.view();
  }

  demoOthers() {
    try { return { available: true, games: JSON.parse(fs.readFileSync(path.join(this.demoDir, 'others.json'), 'utf8')) }; }
    catch { return { available: false, games: [] }; }
  }

  // Jeux Steam désinstallés : nom et type demandés au magasin Steam, petit à petit (limite de Steam).
  async resolveTitles() {
    if (this.titleQueueRunning) return;
    this.titleQueueRunning = true;
    try {
      for (const g of this.games.filter((x) => x.needsTitle)) {
        const info = await this.artwork.steamTitle(g.storeId);
        if (info === undefined) { await new Promise((r) => setTimeout(r, 60000)); continue; }
        g.needsTitle = false;
        if (!info || !info.name || (info.type && info.type !== 'game')) g.hiddenNonGame = true;
        else g.title = info.name;
        this.onUpdate();
        await new Promise((r) => setTimeout(r, 1300));
      }
    } finally { this.titleQueueRunning = false; }
  }

  find(key) { return this.games.find((g) => g.key === key); }

  // Un même jeu sur deux boutiques : une seule carte (la copie installée d'abord), les autres notées dans alsoOn.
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
      main.alsoOn = list.slice(1).map((x) => x.platform);
      main.twins = list.slice(1).map((x) => x.key);
      return main;
    });
  }

  view() {
    const s = this.store.data;
    const sum = (g, field) => [g.key, ...(g.twins || [])];
    return this.merged()
      .map((g) => {
        const art = this.artwork.known(g.key);
        if (!art.checked || !art.cover || !art.hero) this.artwork.request(g);
        const keys = sum(g);
        const twins = keys.map((k) => this.find(k)).filter(Boolean);
        const playtime = Math.max(...keys.map((k) => s.playtime[k] || 0), ...twins.map((x) => x.playtimeStoreMinutes || 0));
        const lastPlayed = [...keys.map((k) => s.lastPlayed[k]), ...twins.map((x) => x.lastPlayedStore)].filter(Boolean).sort().pop() || null;
        return {
          key: g.key, title: g.title, platform: g.platform, alsoOn: g.alsoOn || [],
          installed: !!g.installed, installing: !!g.installing, canInstall: !!g.install, canLaunch: !!g.launch,
          sizeBytes: g.sizeBytes, installDir: g.installDir, playtime, lastPlayed,
          favorite: keys.some((k) => s.favorites[k]),
          art: { cover: art.cover || null, hero: art.hero || null, logo: art.logo || null, checked: !!art.checked },
        };
      })
      .sort((a, b) => (b.lastPlayed || '').localeCompare(a.lastPlayed || '') || a.title.localeCompare(b.title, 'fr'));
  }
}

module.exports = { Library, PLATFORM_ORDER };
