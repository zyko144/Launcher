'use strict';
// Images de chaque jeu : couverture (portrait 600x900), fond (hero), logo.
// Ordre : cache local de Steam → CDN Steam → images Epic → même jeu trouvé sur le magasin Steam
// → SteamGridDB (si une clé est réglée). Tout est téléchargé une fois dans le dossier de Pulse.
// Si rien n'est trouvé, l'interface dessine une couverture générée : aucun jeu n'est sans image.
const fs = require('fs');
const path = require('path');

const KINDS = ['cover', 'hero', 'logo'];
// Clé SteamGridDB par défaut, ajoutée au moment de la compilation (secret GitHub), jamais dans le code.
let DEFAULT_SGDB_KEY = '';
try { DEFAULT_SGDB_KEY = (require('./defaults.json').steamGridDbKey || '').trim(); } catch {}
const STEAM_CDNS = [
  (id, f) => `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${id}/${f}`,
  (id, f) => `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/${f}`,
];
const STEAM_FILES = {
  cover: ['library_600x900_2x.jpg', 'library_600x900.jpg'],
  hero: ['library_hero.jpg', 'page_bg_generated_v6b.jpg'],
  logo: ['logo.png'],
  header: ['header.jpg'],
};

function safeKey(key) { return key.replace(/[^a-z0-9_.-]/gi, '_').toLowerCase(); }

function normTitle(s) {
  return String(s || '').toLowerCase()
    .replace(/[™®©]/g, '').replace(/&/g, 'and')
    .replace(/\b(the|edition|game of the year|goty|definitive|deluxe|standard|remastered|complete|ultimate|legacy|enhanced|version originale)\b/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

class Artwork {
  constructor({ dir, fetchImpl, getSettings, log }) {
    this.dir = dir;
    this.fetch = fetchImpl;
    this.getSettings = getSettings;
    this.log = log || (() => {});
    this.queue = [];
    this.active = 0;
    this.max = 6;
    this.pending = new Set();
    this.onUpdate = () => {};
    this.titleCache = this.readJson('titles.json', {});
    fs.mkdirSync(dir, { recursive: true });
  }

  readJson(name, def) { try { return JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8')); } catch { return def; } }
  writeJson(name, data) {
    const file = path.join(this.dir, name);
    fs.writeFileSync(file + '.tmp', JSON.stringify(data));
    fs.renameSync(file + '.tmp', file);
  }

  gameDir(key) { return path.join(this.dir, safeKey(key)); }

  // Ce qui est déjà sur le disque : { cover: 'pulse-art://...', ... } ; checked = recherche faite.
  known(key) {
    const d = this.gameDir(key);
    const out = { checked: false };
    let files = [];
    try { files = fs.readdirSync(d); } catch { return out; }
    for (const k of [...KINDS, 'wallpaper']) {
      const f = files.find((x) => x.startsWith(k + '.') && !x.endsWith('.tmp'));
      if (f) {
        const v = fs.statSync(path.join(d, f)).mtimeMs | 0;
        out[k] = `pulse-art://img/${safeKey(key)}/${f}?v=${v}`;
      }
    }
    if (files.includes('done.json')) {
      out.checked = true;
      try { out.at = JSON.parse(fs.readFileSync(path.join(d, 'done.json'), 'utf8')).at || 0; } catch { out.at = 0; }
    }
    return out;
  }

  request(game, { force = false } = {}) {
    if (this.pending.has(game.key)) return;
    const k = this.known(game.key);
    if (!force && k.checked && k.cover && k.hero) return;
    // Recherche déjà faite sans tout trouver : on réessaie au plus une fois par jour (clé SteamGridDB ajoutée, réseau revenu…).
    if (!force && k.checked && Date.now() - (k.at || 0) < 864e5) return;
    this.pending.add(game.key);
    this.queue.push(game);
    this.pump();
  }

  pump() {
    while (this.active < this.max && this.queue.length) {
      const g = this.queue.shift();
      this.active++;
      this.resolve(g).catch((e) => this.log('art', g.key, e.message)).finally(() => {
        this.active--;
        this.pending.delete(g.key);
        this.onUpdate(g.key, this.known(g.key));
        this.pump();
      });
    }
  }

  async download(url, key, kind, headers) {
    try {
      const res = await this.fetch(url, { headers: { 'User-Agent': 'Pulse/0.2', ...(headers || {}) } });
      if (!res.ok) return false;
      const type = res.headers.get('content-type') || '';
      if (!/^image\//.test(type)) return false;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 2048) return false;
      const ext = /png/.test(type) ? 'png' : /webp/.test(type) ? 'webp' : 'jpg';
      const d = this.gameDir(key);
      fs.mkdirSync(d, { recursive: true });
      for (const f of fs.readdirSync(d)) if (f.startsWith(kind + '.')) fs.rmSync(path.join(d, f), { force: true });
      const file = path.join(d, `${kind}.${ext}`);
      fs.writeFileSync(file + '.tmp', buf);
      fs.renameSync(file + '.tmp', file);
      return true;
    } catch { return false; }
  }

  copyLocal(src, key, kind) {
    try {
      const d = this.gameDir(key);
      fs.mkdirSync(d, { recursive: true });
      const ext = path.extname(src).slice(1).toLowerCase() || 'jpg';
      for (const f of fs.readdirSync(d)) if (f.startsWith(kind + '.')) fs.rmSync(path.join(d, f), { force: true });
      fs.copyFileSync(src, path.join(d, `${kind}.${ext}`));
      return true;
    } catch { return false; }
  }

  // Cache de Steam : ancien format <id>_library_600x900.jpg, nouveau format <id>/<hash>/library_600x900.jpg
  steamLocal(steamPath, appId) {
    if (!steamPath) return {};
    const base = path.join(steamPath, 'appcache', 'librarycache');
    const found = {};
    const want = { cover: /^library_(capsule|600x900)(_2x)?\.jpg$/i, hero: /^library_hero(_2x)?\.jpg$/i, logo: /^logo(_2x)?\.png$/i };
    const look = (dir, prefix) => {
      let files = [];
      try { files = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const f of files) {
        if (f.isDirectory()) { if (!prefix) look(path.join(dir, f.name), ''); continue; }
        const name = prefix ? (f.name.startsWith(prefix) ? f.name.slice(prefix.length) : null) : f.name;
        if (!name) continue;
        for (const [k, re] of Object.entries(want)) if (!found[k] && re.test(name)) found[k] = path.join(dir, f.name);
      }
    };
    look(path.join(base, String(appId)), '');
    for (const k of Object.keys(want)) {
      if (found[k]) continue;
      const old = path.join(base, `${appId}_${k === 'cover' ? 'library_600x900' : k === 'hero' ? 'library_hero' : 'logo'}.${k === 'logo' ? 'png' : 'jpg'}`);
      if (fs.existsSync(old)) found[k] = old;
    }
    return found;
  }

  async steamCdn(appId, key, have) {
    for (const kind of ['cover', 'hero', 'logo']) {
      if (have[kind]) continue;
      outer: for (const f of STEAM_FILES[kind]) {
        for (const cdn of STEAM_CDNS) {
          if (await this.download(cdn(appId, f), key, kind)) { have[kind] = true; break outer; }
        }
      }
    }
    if (!have.hero && !have.cover) {
      for (const cdn of STEAM_CDNS) if (await this.download(cdn(appId, 'header.jpg'), key, 'hero')) { have.hero = true; break; }
    }
  }

  async steamSearch(title) {
    const n = normTitle(title);
    if (!n) return null;
    if (this.titleCache['s:' + n] !== undefined) return this.titleCache['s:' + n];
    let id = null;
    try {
      const res = await this.fetch(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&l=english&cc=FR`);
      if (res.ok) {
        const data = await res.json();
        const items = (data && data.items) || [];
        const hit = items.find((it) => normTitle(it.name) === n) || items.find((it) => { const m = normTitle(it.name); return m.length > 3 && (m.startsWith(n) || n.startsWith(m)); });
        id = hit ? String(hit.id) : null;
      }
    } catch { return null; }
    this.titleCache['s:' + n] = id;
    this.writeJson('titles.json', this.titleCache);
    return id;
  }

  async steamGridDb(g, key, have) {
    const apiKey = (this.getSettings().steamGridDbKey || '').trim() || DEFAULT_SGDB_KEY;
    if (!apiKey) return;
    const h = { Authorization: `Bearer ${apiKey}` };
    const api = async (p) => {
      try {
        const r = await this.fetch(`https://www.steamgriddb.com/api/v2/${p}`, { headers: h });
        if (!r.ok) { this.log('steamgriddb', r.status, p); return null; }
        return (await r.json()).data;
      } catch (e) { this.log('steamgriddb', e.message); return null; }
    };
    // Identifiant direct pour Steam, sinon recherche par nom.
    let ref = null;
    if (g.platform === 'steam') ref = `steam/${g.storeId}`;
    if (!ref) {
      const results = await api(`search/autocomplete/${encodeURIComponent(g.title || '')}`);
      if (!results || !results.length) return;
      const n = normTitle(g.title);
      const game = results.find((r) => normTitle(r.name) === n) || results.find((r) => normTitle(r.name).startsWith(n)) || results[0];
      ref = `game/${game.id}`;
    }
    const tasks = { cover: `grids/${ref}?dimensions=600x900,342x482,660x930&types=static`, hero: `heroes/${ref}?types=static`, logo: `logos/${ref}?types=static` };
    for (const [kind, p] of Object.entries(tasks)) {
      if (have[kind]) continue;
      const list = await api(p);
      const pick = list && list.find((x) => x.url);
      if (pick && await this.download(pick.url, key, kind)) have[kind] = true;
    }
  }

  async resolve(g) {
    const key = g.key;
    const k = this.known(key);
    const have = { cover: !!k.cover, hero: !!k.hero, logo: !!k.logo };
    if (g.platform === 'steam') {
      const local = this.steamLocal(g.steamPath, g.storeId);
      for (const kind of KINDS) if (!have[kind] && local[kind]) have[kind] = this.copyLocal(local[kind], key, kind);
      if (!have.cover || !have.hero || !have.logo) await this.steamCdn(g.storeId, key, have);
    }
    if (g.remoteArt) {
      for (const kind of KINDS) if (!have[kind] && g.remoteArt[kind]) have[kind] = await this.download(g.remoteArt[kind], key, kind);
    }
    if ((!have.cover || !have.hero) && g.title && g.platform !== 'steam') {
      const id = await this.steamSearch(g.title);
      if (id) await this.steamCdn(id, key, have);
    }
    if (!have.cover || !have.hero || !have.logo) await this.steamGridDb(g, key, have);
    const d = this.gameDir(key);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'done.json'), JSON.stringify({ at: Date.now(), have }));
  }

  // Fond choisi par le joueur (capture, image du jeu ou image de son PC). null = fond par défaut.
  async setWallpaper(key, source) {
    const d = this.gameDir(key);
    fs.mkdirSync(d, { recursive: true });
    if (!source) { for (const f of fs.readdirSync(d)) if (f.startsWith('wallpaper.')) fs.rmSync(path.join(d, f), { force: true }); return true; }
    if (/^https:\/\//.test(source)) return this.download(source, key, 'wallpaper');
    if (source.startsWith('pulse-art://')) {
      const rel = decodeURIComponent(new URL(source).pathname).replace(/^\/+/, '');
      const file = path.normalize(path.join(this.dir, rel));
      if (!file.startsWith(this.dir + path.sep)) return false;
      return this.copyLocal(file, key, 'wallpaper');
    }
    if (fs.existsSync(source) && /\.(jpe?g|png|webp)$/i.test(source)) return this.copyLocal(source, key, 'wallpaper');
    return false;
  }

  // Nom des jeux Steam désinstallés (le client ne le garde pas en clair).
  async steamTitle(appId) {
    const c = this.titleCache['t:' + appId];
    if (c !== undefined) return c;
    let out = null;
    try {
      const res = await this.fetch(`https://store.steampowered.com/api/appdetails?appids=${appId}&filters=basic&l=english`);
      if (res.status === 429) return undefined;
      if (res.ok) {
        const data = await res.json();
        const d = data && data[appId];
        if (d && d.success && d.data) out = { name: d.data.name, type: d.data.type };
        else out = { name: null, type: 'unknown' };
      }
    } catch { return undefined; }
    if (out) { this.titleCache['t:' + appId] = out; this.writeJson('titles.json', this.titleCache); }
    return out || undefined;
  }
}

module.exports = { Artwork, normTitle, safeKey };
