// Vitrine (vidéo de présentation) : vraies images et vraies descriptions des jeux, téléchargées une fois dans public/showcase.
import { mkdir, writeFile } from 'node:fs/promises';
const OUT = 'public/showcase';
// [titre, appid Steam, boutique affichée, installé, minutes jouées]
const LIST = [
  ['ELDEN RING', 1245620, 'steam', true, 21240], ['Rocket League', 252950, 'steam', true, 18240], ['Black Myth: Wukong', 2358720, 'steam', true, 3900],
  ['Hades', 1145360, 'epic', true, 3100], ['Cyberpunk 2077', 1091500, 'gog', true, 4200], ['Grand Theft Auto V', 271590, 'rockstar', true, 9000],
  ['Hollow Knight', 367520, 'steam', true, 2400], ['EA SPORTS FC 25', 2669320, 'ea', true, 5100], ["Assassin's Creed Valhalla", 2208920, 'ubisoft', true, 2900],
  ['Stardew Valley', 413150, 'steam', true, 7000], ['Diablo IV', 2344520, 'battlenet', true, 1500], ["Baldur's Gate 3", 1086940, 'steam', false, 0],
  ['Helldivers 2', 553850, 'steam', true, 1300], ['It Takes Two', 1426210, 'ea', true, 700], ['Red Dead Redemption 2', 1174180, 'rockstar', false, 5400],
  ['Hogwarts Legacy', 990080, 'epic', true, 2100], ['Sekiro', 814380, 'steam', false, 2600], ['The Witcher 3: Wild Hunt', 292030, 'gog', true, 8800],
  ['Lethal Company', 1966720, 'steam', true, 640], ['Overwatch 2', 2357570, 'battlenet', true, 3600], ['God of War', 1593500, 'steam', false, 1700],
  ['Valheim', 892970, 'steam', false, 2300], ["Tom Clancy's Rainbow Six Siege", 359550, 'ubisoft', true, 4400], ['Resident Evil 4', 2050650, 'steam', false, 1200],
  ['Monster Hunter Wilds', 2246340, 'steam', false, 3100], ['Celeste', 504230, 'steam', true, 600], ['Hades II', 1145350, 'steam', false, 0], ['PEAK', 3527290, 'steam', true, 216],
  ['Far Cry 6', 2369390, 'ubisoft', false, 450], ['Battlefield 2042', 1517290, 'ea', false, 1100], ['Lies of P', 1627720, 'steam', true, 900], ['Sea of Thieves', 1172620, 'steam', true, 1800],
];
const BASE = 'https://shared.akamai.steamstatic.com/store_item_assets/';
const get = async (u) => { const r = await fetch(u); if (!r.ok) throw Error(`${r.status} ${u}`); return r; };
await mkdir(OUT, { recursive: true });
const input = { ids: LIST.map(([, id]) => ({ appid: id })), context: { language: 'french', country_code: 'FR' }, data_request: { include_assets: true } };
const items = (await (await get(`https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`)).json()).response.store_items;
const games = [];
for (const [i, [title, id, platform, installed, playtime]] of LIST.entries()) {
  const it = items.find((x) => x.appid === id); const as = it?.assets ?? {};
  const url = (f) => (f && as.asset_url_format ? BASE + as.asset_url_format.replace('${FILENAME}', f) : null);
  const art = { checked: true };
  for (const [k, f] of [['cover', as.library_capsule_2x ?? as.library_capsule], ['hero', as.library_hero_2x ?? as.library_hero], ['logo', as.library_logo]]) {
    const u = url(f); if (!u) continue;
    try { const b = Buffer.from(await (await get(u)).arrayBuffer()); const name = `${id}_${k}${u.includes('.png') ? '.png' : '.jpg'}`; await writeFile(`${OUT}/${name}`, b); art[k] = `/showcase/${name}`; } catch (e) { console.log('image manquante', title, k, e.message); }
  }
  games.push({ title, id, platform, installed, playtime, art });
}
// Descriptions et avis en français pour les jeux montrés de près
const details = {};
const LIST_EXTRA = [];
async function fillDetails(id) {
  try {
    const res = await get(`https://store.steampowered.com/api/appdetails?appids=${id}&l=french&cc=FR`);
    const raw = await res.text();
    if (!raw.startsWith('{')) { console.log('appdetails non JSON', id); return; }
    const d = JSON.parse(raw)[id].data;
    const rv = await get(`https://store.steampowered.com/appreviews/${id}?json=1&language=all&purchase_type=all&num_per_page=0&filter=summary`).then((r) => r.json()).then((j) => j.query_summary).catch(() => null) ?? { review_score_desc: '', total_positive: 0, total_reviews: 0 };
    const shots = [];
    for (const [n, s] of (d.screenshots ?? []).slice(0, 4).entries()) { const b = Buffer.from(await (await get(s.path_full)).arrayBuffer()); await writeFile(`${OUT}/${id}_shot${n}.jpg`, b); shots.push(`/showcase/${id}_shot${n}.jpg`); }
    let header = null;
    try { const b = Buffer.from(await (await get(d.header_image)).arrayBuffer()); await writeFile(`${OUT}/${id}_header.jpg`, b); header = `/showcase/${id}_header.jpg`; } catch { /* */ }
    const text = (h) => String(h ?? '').replace(/<br\s*\/?>/g, '\n').replace(/<\/(p|h\d|li)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').split('\n').map((s) => s.trim()).filter(Boolean);
    details[id] = { found: true, steamAppId: String(id), name: d.name, header, storeUrl: `https://store.steampowered.com/app/${id}`, short: text(d.short_description).join(' '), about: text(d.about_the_game).slice(0, 8),
      genres: (d.genres ?? []).map((g) => g.description), features: (d.categories ?? []).slice(0, 4).map((c) => c.description), developers: d.developers, publishers: d.publishers,
      release: d.release_date?.date, comingSoon: !!d.release_date?.coming_soon, price: d.is_free ? 'Gratuit' : d.price_overview?.final_formatted ?? null,
      reviews: rv.total_reviews ? { label: rv.review_score_desc, pct: Math.round((rv.total_positive / Math.max(1, rv.total_reviews)) * 100), total: rv.total_reviews } : null, screenshots: shots };
  } catch (e) { console.log('détails manquants', id, e.message); }
}
for (const id of [1145360, 252950, 1245620, 1086940]) await fillDetails(id);

// Magasin : vrais rayons Steam (meilleures ventes, promos, à venir) avec leurs images.
const store = [];
try {
  const fc = await (await get('https://store.steampowered.com/api/featuredcategories?cc=FR&l=french')).json();
  const rows = [['Meilleures ventes', fc.top_sellers?.items], ['En promotion', fc.specials?.items], ['Les plus attendus', fc.coming_soon?.items], ['Nouveautés', fc.new_releases?.items]];
  const seen = new Set();
  for (const [label, list] of rows) {
    const items = [];
    for (const x of (list ?? []).filter((x) => x.id && !seen.has(x.id)).slice(0, 10)) {
      seen.add(x.id);
      try { const b = Buffer.from(await (await get(x.header_image ?? x.large_capsule_image)).arrayBuffer()); await writeFile(`${OUT}/s${x.id}.jpg`, b);
        const c = x.final_price; items.push({ appId: String(x.id), name: x.name, image: `/showcase/s${x.id}.jpg`, price: c === 0 ? 'Gratuit' : c ? `${Math.floor(c / 100)},${String(c % 100).padStart(2, '0')} €` : null, discount: x.discount_percent || 0, release: label === 'Les plus attendus' ? 'Bientôt' : null });
      } catch { /* image absente */ }
    }
    if (items.length) store.push({ label, items });
  }
} catch (e) { console.log('magasin indisponible', e.message); }
// Fiche du premier jeu du magasin
const firstStore = store[0]?.items?.[0]?.appId;
if (firstStore && !details[firstStore]) LIST_EXTRA.push(Number(firstStore));
for (const id of LIST_EXTRA) await fillDetails(id);
await writeFile(`${OUT}/data.json`, JSON.stringify({ games, details, store }));
console.log(`vitrine : ${games.length} jeux, ${games.filter((g) => g.art.cover).length} couvertures`);
