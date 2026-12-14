'use strict';
// Compte Steam : le compte connecté sur ce PC (config/loginusers.vdf) ou un autre compte connecté
// via la page de connexion officielle de Steam (OpenID). La liste de TOUS les jeux possédés vient du
// profil Steam (public) ou de l'API Web Steam si une clé est réglée.
const fs = require('fs');
const path = require('path');
const vdf = require('../vdf.cjs');

function localAccounts(steamPath) {
  if (!steamPath) return [];
  let text;
  try { text = fs.readFileSync(path.join(steamPath, 'config', 'loginusers.vdf'), 'utf8'); } catch { return []; }
  const users = vdf.get(vdf.parse(text), 'users') || {};
  return Object.entries(users)
    .filter(([id]) => /^\d{17}$/.test(id))
    .map(([id, u]) => ({ steamId: id, persona: u.PersonaName || u.AccountName || id, recent: u.MostRecent === '1' || u.mostrecent === '1', ts: parseInt(u.Timestamp || '0', 10) }))
    .sort((a, b) => (b.recent - a.recent) || (b.ts - a.ts));
}

function parseHours(s) {
  if (!s) return 0;
  const n = parseFloat(String(s).replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n * 60) : 0;
}

function parseGamesXml(xml) {
  if (/<error>/i.test(xml) || /This profile is private/i.test(xml)) return null;
  const games = [];
  const re = /<game>([\s\S]*?)<\/game>/g;
  let m;
  const field = (block, tag) => {
    const r = block.match(new RegExp(`<${tag}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${tag}>`));
    return r ? r[1].trim() : null;
  };
  while ((m = re.exec(xml))) {
    const id = field(m[1], 'appID');
    const name = field(m[1], 'name');
    if (id && name) games.push({ id, name, minutes: parseHours(field(m[1], 'hoursOnRecord')) });
  }
  return games;
}

async function fetchOwned(fetch, steamId, apiKey) {
  if (apiKey) {
    const url = `https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=${encodeURIComponent(apiKey)}&steamid=${steamId}&include_appinfo=1&include_played_free_games=1&format=json`;
    const r = await fetch(url);
    if (r.ok) {
      const data = await r.json();
      const list = (data && data.response && data.response.games) || null;
      if (list) return { ok: true, games: list.map((g) => ({ id: String(g.appid), name: g.name, minutes: g.playtime_forever || 0 })) };
    }
  }
  const r = await fetch(`https://steamcommunity.com/profiles/${steamId}/games?tab=all&xml=1&l=english`);
  if (!r.ok) return { ok: false, reason: `Steam a répondu ${r.status}` };
  const games = parseGamesXml(await r.text());
  if (!games) return { ok: false, reason: 'private' };
  if (!games.length) return { ok: false, reason: 'private' };
  return { ok: true, games };
}

// Page de connexion officielle de Steam : Pulse ne voit jamais le mot de passe.
const RETURN = 'https://pulse.invalid/steam-login';
function openIdUrl() {
  const q = new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'checkid_setup',
    'openid.return_to': RETURN,
    'openid.realm': 'https://pulse.invalid/',
    'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
    'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
  });
  return `https://steamcommunity.com/openid/login?${q}`;
}

// Vérifie la réponse auprès de Steam (check_authentication) avant d'accepter l'identifiant.
async function verifyOpenId(fetch, returnedUrl) {
  const u = new URL(returnedUrl);
  const params = new URLSearchParams(u.search);
  if (params.get('openid.mode') !== 'id_res') return null;
  const claimed = params.get('openid.claimed_id') || '';
  const id = (claimed.match(/\/openid\/id\/(\d{17})$/) || [])[1];
  if (!id) return null;
  params.set('openid.mode', 'check_authentication');
  const r = await fetch('https://steamcommunity.com/openid/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: params.toString() });
  const text = r.ok ? await r.text() : '';
  return /is_valid\s*:\s*true/.test(text) ? id : null;
}

module.exports = { localAccounts, fetchOwned, parseGamesXml, openIdUrl, verifyOpenId, RETURN };
