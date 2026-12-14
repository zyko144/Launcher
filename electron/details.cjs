'use strict';
// Fiche d'un jeu : description, genres, studio, date, notes (avis Steam, Metacritic), captures.
// Source : le magasin Steam (aussi pour les jeux d'autres boutiques, retrouvés par leur nom). Cache 3 jours.
const fs = require('fs');
const path = require('path');
const { safeKey } = require('./artwork.cjs');

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', mdash: '—', ndash: '–', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç', ecirc: 'ê', ocirc: 'ô', icirc: 'î', ucirc: 'û' };

function htmlToParagraphs(html) {
  if (!html) return [];
  const text = String(html)
    .replace(/<\s*(br|\/?p|\/?h\d|\/li|\/?div|\/?ul)[^>]*>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
  const out = [];
  let total = 0;
  for (const line of text.split(/\n+/).map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s.length > 1)) {
    if (total > 3500) break;
    out.push(line);
    total += line.length;
  }
  return out;
}

class Details {
  constructor({ dir, fetchImpl, artwork, log }) {
    this.dir = dir;
    this.fetch = fetchImpl;
    this.artwork = artwork;
    this.log = log || (() => {});
    fs.mkdirSync(dir, { recursive: true });
  }

  async get(g) {
    const file = path.join(this.dir, safeKey(g.key) + '.json');
    try {
      const c = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Date.now() - c.at < 3 * 864e5) return c.data;
    } catch {}
    const appId = g.platform === 'steam' ? g.storeId : await this.artwork.steamSearch(g.title);
    if (!appId) return { found: false };
    const data = await this.load(appId);
    if (data) fs.writeFileSync(file, JSON.stringify({ at: Date.now(), data }));
    return data || { found: false };
  }

  async json(url) {
    try { const r = await this.fetch(url); return r.ok ? await r.json() : null; } catch (e) { this.log('details', e.message); return null; }
  }

  async load(appId) {
    const [info, rev] = await Promise.all([
      this.json(`https://store.steampowered.com/api/appdetails?appids=${appId}&l=french&cc=FR`),
      this.json(`https://store.steampowered.com/appreviews/${appId}?json=1&language=all&purchase_type=all&review_type=all&num_per_page=1`),
    ]);
    const d = info && info[appId] && info[appId].success ? info[appId].data : null;
    if (!d) return null;
    const q = rev && rev.query_summary;
    return {
      found: true,
      steamAppId: String(appId),
      short: htmlToParagraphs(d.short_description).join(' '),
      about: htmlToParagraphs(d.about_the_game || d.detailed_description),
      genres: (d.genres || []).map((x) => x.description),
      features: (d.categories || []).map((x) => x.description).slice(0, 8),
      developers: d.developers || [],
      publishers: d.publishers || [],
      release: d.release_date ? d.release_date.date : null,
      metacritic: d.metacritic ? { score: d.metacritic.score } : null,
      reviews: q && q.total_reviews ? { label: q.review_score_desc, total: q.total_reviews, pct: Math.round((q.total_positive / q.total_reviews) * 100) } : null,
      screenshots: (d.screenshots || []).slice(0, 10).map((s) => s.path_full),
      website: d.website || null,
      storeUrl: `https://store.steampowered.com/app/${appId}`,
    };
  }
}

module.exports = { Details, htmlToParagraphs };
