// Comparateur de prix de Pulse : prix actuels d'un jeu dans les boutiques officielles (IsThereAnyDeal, pays FR)
// et sur Instant Gaming. Les réponses sont gardées en cache 30 minutes.
//
// Instant Gaming n'a pas d'API : on lit seulement ce que son robots.txt autorise (son plan du site et les pages
// produit), jamais sa recherche. Le plan du site est relu au plus une fois par jour et gardé en mémoire.

const ITAD = 'https://api.isthereanydeal.com';
const IG = 'https://www.instant-gaming.com';
const UA = 'PulsePrix/1.0 (+https://pulse-launcher.vercel.app)';
const DAY = 24 * 3600 * 1000;

let igIndex = null; // [{ url, slug, words }]
let igIndexAt = 0;
const pageCache = new Map(); // url -> { at, data }

const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const words = (s) => norm(s).split(' ').filter(Boolean);
const NOISE = new Set(['acheter', 'pc', 'mac', 'jeu', 'steam', 'epic', 'games', 'store', 'ubisoft', 'connect', 'origin', 'ea', 'app', 'xbox', 'windows', 'gog', 'com', 'europe', 'eu', 'ww', 'rockstar', 'battle', 'net', 'microsoft', 'cd', 'key']);

async function loadIgIndex() {
  if (igIndex && Date.now() - igIndexAt < DAY) return igIndex;
  const files = ['sitemap_ig_products_fr.xml', 'sitemap_ig_products_fr_2.xml', 'sitemap_ig_products_fr_3.xml', 'sitemap_ig_products_fr_4.xml'];
  const out = [];
  for (const f of files) {
    try {
      const r = await fetch(`${IG}/${f}`, { headers: { 'User-Agent': UA } });
      if (!r.ok) continue;
      const xml = await r.text();
      for (const m of xml.matchAll(/<loc>(https:\/\/www\.instant-gaming\.com\/fr\/(\d+)-acheter-([^<\/]+)\/)<\/loc>/g)) {
        const slug = m[3];
        // On garde les jeux PC (pas les cartes cadeaux, consoles, abonnements).
        if (!/(^|-)pc(-|$)/.test(slug)) continue;
        out.push({ url: m[1], slug, words: slug.split('-').filter((w) => !NOISE.has(w)) });
      }
    } catch {}
  }
  if (out.length) { igIndex = out; igIndexAt = Date.now(); }
  return igIndex || [];
}

// Meilleure fiche Instant Gaming pour un titre : tous les mots du titre présents, le moins de mots en plus
// (le jeu de base plutôt qu'une extension ou une édition spéciale).
function bestIg(index, title) {
  const want = words(title).filter((w) => !NOISE.has(w));
  if (!want.length) return null;
  let best = null;
  for (const it of index) {
    if (!want.every((w) => it.words.includes(w))) continue;
    const extra = it.words.length - want.length;
    const penalty = /(dlc|pack|season|pass|bundle|soundtrack|upgrade|expansion|extension|ost)/.test(it.slug) ? 50 : 0;
    const score = extra + penalty;
    if (!best || score < best.score) best = { ...it, score };
  }
  return best && best.score < 8 ? best : null;
}

const euro = (s) => { const v = parseFloat(String(s).replace(/\s/g, '').replace(',', '.')); return Number.isFinite(v) ? v : null; };

async function igPrice(url) {
  const c = pageCache.get(url);
  if (c && Date.now() - c.at < 30 * 60 * 1000) return c.data;
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'fr-FR,fr;q=0.9' } });
  if (!r.ok) return null;
  const html = await r.text();
  let price = null, regular = null, cut = null, currency = 'EUR', inStock = !/(rupture de stock|out of stock)/i.test(html);
  // 1) Données structurées si présentes.
  const ld = html.match(/"price"\s*:\s*"?([\d.,]+)"?/);
  const cur = html.match(/"priceCurrency"\s*:\s*"([A-Z]{3})"/);
  if (ld) price = euro(ld[1]);
  if (cur) currency = cur[1];
  // 2) Sinon, les blocs de prix de la page.
  if (price == null) { const m = html.match(/class="[^"]*\btotal\b[^"]*"[^>]*>\s*([\d.,]+)\s*€/); if (m) price = euro(m[1]); }
  const ret = html.match(/class="[^"]*\bretail\b[^"]*"[^>]*>[\s\S]{0,120}?([\d.,]+)\s*€/);
  if (ret) regular = euro(ret[1]);
  const disc = html.match(/class="[^"]*\bdiscount(?:ed)?\b[^"]*"[^>]*>\s*-?\s*(\d{1,2})\s*%/);
  if (disc) cut = +disc[1];
  if (cut == null && price != null && regular) cut = Math.max(0, Math.round((1 - price / regular) * 100));
  if (regular == null && cut > 0 && price != null) regular = Math.round((price / (1 - cut / 100)) * 100) / 100;
  const title = (html.match(/<h1[^>]*>([^<]+)<\/h1>/) || [])[1];
  const data = price != null ? { shop: 'Instant Gaming', price, regular, cut, currency, url, inStock, title: title && title.trim(), reseller: true } : null;
  pageCache.set(url, { at: Date.now(), data });
  return data;
}

async function itad(title, key) {
  const s = await fetch(`${ITAD}/games/search/v1?key=${key}&title=${encodeURIComponent(title)}&results=8`);
  if (!s.ok) throw new Error(`itad search ${s.status}`);
  const found = await s.json();
  const t = norm(title);
  const game = found.find((g) => g.type === 'game' && norm(g.title) === t) || found.find((g) => g.type === 'game') || found[0];
  if (!game) return { game: null, deals: [] };
  const p = await fetch(`${ITAD}/games/prices/v3?key=${key}&country=FR&nondeals=true&vouchers=false`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify([game.id]),
  });
  if (!p.ok) throw new Error(`itad prices ${p.status}`);
  const rows = await p.json();
  const deals = ((rows[0] && rows[0].deals) || []).map((d) => ({
    shop: d.shop && d.shop.name, price: d.price && d.price.amount, regular: d.regular && d.regular.amount,
    cut: d.cut, currency: (d.price && d.price.currency) || 'EUR', url: d.url, drm: (d.drm || []).map((x) => x.name),
  })).filter((d) => d.shop && d.price != null);
  return { game: { title: game.title, image: game.assets && (game.assets.banner400 || game.assets.boxart) }, deals };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const q = String((req.query && req.query.q) || '').trim().slice(0, 80);
  if (q.length < 2) { res.setHeader('Cache-Control', 'no-store'); return res.status(400).json({ error: 'Tape au moins 2 lettres.' }); }

  const key = process.env.ITAD_API_KEY;
  const [official, ig] = await Promise.allSettled([
    key ? itad(q, key) : Promise.resolve({ game: null, deals: [], missingKey: true }),
    (async () => { const idx = await loadIgIndex(); const m = bestIg(idx, q); return m ? igPrice(m.url) : null; })(),
  ]);

  const o = official.status === 'fulfilled' ? official.value : { game: null, deals: [], error: true };
  const shops = [...o.deals];
  // Même devise uniquement (sinon la comparaison n'a pas de sens).
  if (ig.status === 'fulfilled' && ig.value && ig.value.currency === 'EUR' && ig.value.inStock) shops.push(ig.value);
  shops.sort((a, b) => a.price - b.price);

  res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=3600');
  return res.status(200).json({
    query: q,
    game: o.game || (ig.status === 'fulfilled' && ig.value ? { title: ig.value.title || q } : null),
    shops,
    cheapest: shops[0] || null,
    sources: { official: key ? (o.error ? 'erreur' : 'ok') : 'clé manquante', instantGaming: ig.status === 'fulfilled' ? (ig.value ? (ig.value.currency === 'EUR' ? 'ok' : `devise ${ig.value.currency}`) : 'introuvable') : 'erreur' },
    at: new Date().toISOString(),
  });
}
