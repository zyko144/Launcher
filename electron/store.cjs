'use strict';
// Données de Pulse sur le PC : favoris, temps de jeu, réglages. Écriture atomique.
const fs = require('fs');
const path = require('path');

class LocalStore {
  constructor(file) {
    this.file = file;
    this.data = { favorites: {}, playtime: {}, lastPlayed: {}, settings: { steamGridDbKey: '', steamApiKey: '' }, hidden: {}, steam: null };
    try { Object.assign(this.data, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch {}
    this.data.settings = { steamGridDbKey: '', steamApiKey: '', ...(this.data.settings || {}) };
  }
  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.data, null, 1));
    fs.renameSync(this.file + '.tmp', this.file);
  }
  setFavorite(key, on) { if (on) this.data.favorites[key] = true; else delete this.data.favorites[key]; this.save(); }
  addSession(key, minutes) {
    this.data.playtime[key] = (this.data.playtime[key] || 0) + minutes;
    this.data.lastPlayed[key] = new Date().toISOString();
    this.save();
  }
  markPlayed(key) { this.data.lastPlayed[key] = new Date().toISOString(); this.save(); }
  setSettings(patch) { this.data.settings = { ...this.data.settings, ...patch }; this.save(); }
  // Données du compte (Supabase) fusionnées : on garde le max du temps de jeu et la date la plus récente.
  merge(rows) {
    for (const r of rows || []) {
      if (!r || !r.game_key) continue;
      this.data.playtime[r.game_key] = Math.max(this.data.playtime[r.game_key] || 0, r.playtime_minutes || 0);
      if (r.last_played && (!this.data.lastPlayed[r.game_key] || r.last_played > this.data.lastPlayed[r.game_key])) this.data.lastPlayed[r.game_key] = r.last_played;
      if (r.favorite) this.data.favorites[r.game_key] = true;
    }
    this.save();
  }
}

module.exports = { LocalStore };
