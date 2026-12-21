// Comparateur de prix de Pulse : prix actuels d'un jeu, en euros, lus directement chez Steam, GOG, Epic Games et
// Instant Gaming (sans clé). Si une clé IsThereAnyDeal est ajoutée plus tard, d'autres boutiques s'ajoutent. Les réponses sont gardées en cache 30 minutes.
//
// Instant Gaming n'a pas d'API : on lit seulement ce que son robots.txt autorise (son plan du site et les pages
// produit), jamais sa recherche. Le plan du site est relu au plus une fois par jour et gardé en mémoire.

const ITAD = 'https://api.isthereanydeal.com';
const IG = 'https://www.instant-gaming.com';
const UA = 'PulsePrix/1.0 (+https://pulse-launcher.vercel.app)';
const DAY = 24 * 3600 * 1000;

let igIndex = null; // [{ url, title, t }]
let igIndexAt = 0;
const pageCache = new Map(); // url -> { at, data }

const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[™®©'’`]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

// ---- Recherche intelligente ----
// Un titre devient une liste de mots comparables : « GTA5 », « gta v » et « Grand Theft Auto V » se rejoignent.
const ROMAN = { __proto__: null, i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10', xi: '11', xii: '12', xiii: '13', xiv: '14', xv: '15', xvi: '16' };
const STOP = new Set(['the', 'of', 'a', 'an', 'and', 'le', 'la', 'les', 'l', 'de', 'du', 'des', 'et', 'jeu', 'pc', 'prix']);
// Mots d'édition : ils ne changent pas le jeu, seulement la version.
const EDITION = new Set('edition version amelioree enhanced definitive standard deluxe premium gold ultimate complete goty year remastered remaster special anniversary legendary directors cut digital launch online'.split(' '));
const DLC = /\b(dlc|season pass|pass|pack|soundtrack|ost|upgrade|expansion|extension|bundle|artbook|art book|cash card|shark|credits|points|vip|skin|demo|benchmark|dedicated server|supporter|bonus|editor|trainer|currency|coins)\b/;

export function tokens(s) {
  const t = norm(s)
    .replace(/\b(?:[a-z] ){2,}[a-z]\b/g, (m) => m.replace(/ /g, '')) // « s t a l k e r » → stalker
    .replace(/([a-z]) s\b/g, '$1s') // « assassin s » → assassins
    .replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2');
  return t.split(' ').filter(Boolean).map((w) => ROMAN[w] || w);
}
const meaning = (t) => { const k = t.filter((w) => !STOP.has(w)); return k.length ? k : t; };

// Abréviations de joueurs. « n » : seulement suivi d'un numéro (« re 4 » mais pas « re »).
const ALIAS = [
  ['gta sa', 'grand theft auto san andreas'], ['gta vc', 'grand theft auto vice city'], ['gta', 'grand theft auto'], ['rdr', 'red dead redemption'], ['rdo', 'red dead online'],
  ['cod mw', 'call of duty modern warfare'], ['cod bo', 'call of duty black ops'], ['cod ww', 'call of duty wwii'], ['cod', 'call of duty'], ['bo n', 'call of duty black ops'], ['mw n', 'call of duty modern warfare'],
  ['bf', 'battlefield'], ['ac', 'assassins creed'], ['csgo', 'counter strike 2'], ['cs go', 'counter strike 2'], ['cs', 'counter strike'], ['tlou', 'the last of us part'], ['gow', 'god of war'],
  ['hzd', 'horizon zero dawn'], ['hfw', 'horizon forbidden west'], ['ff', 'final fantasy'], ['re n', 'resident evil'], ['dmc', 'devil may cry'], ['mgs', 'metal gear solid'], ['mhw', 'monster hunter wilds'], ['mh', 'monster hunter'],
  ['poe', 'path of exile'], ['bg n', 'baldurs gate'], ['kcd', 'kingdom come deliverance'], ['ds n', 'dark souls'], ['dbd', 'dead by daylight'], ['r 6', 'rainbow six siege'], ['rainbow 6', 'rainbow six'], ['tw 3', 'the witcher 3'], ['cp 2077', 'cyberpunk 2077'],
  ['l 4 d', 'left 4 dead'], ['tf n', 'team fortress'], ['rl', 'rocket league'], ['fm', 'football manager'], ['ets', 'euro truck simulator'], ['fs', 'farming simulator'], ['msfs', 'microsoft flight simulator'], ['ksp', 'kerbal space program'],
  ['nfs', 'need for speed'], ['nms', 'no mans sky'], ['hl n', 'half life'], ['mk', 'mortal kombat'], ['sf n', 'street fighter'], ['fifa n', 'ea sports fc'], ['fifa', 'ea sports fc'], ['fc n', 'ea sports fc'], ['tes', 'the elder scrolls'],
  ['sot', 'sea of thieves'], ['got', 'ghost of tsushima'], ['pz', 'project zomboid'], ['fnaf', 'five nights at freddys'], ['gmod', 'garrys mod'], ['lis', 'life is strange'], ['dl n', 'dying light'], ['dd n', 'dragons dogma'], ['er', 'elden ring'],
  ['hsr', 'honkai star rail'], ['bl n', 'borderlands'], ['ow n', 'overwatch'], ['d n', 'diablo'], ['swbf', 'star wars battlefront'], ['dbz', 'dragon ball z'], ['db', 'dragon ball'], ['rust', 'rust'], ['wz', 'call of duty warzone'], ['pubg', 'pubg battlegrounds'], ['mc', 'minecraft'],
].map(([a, b]) => ({ n: / n$/.test(a), a: a.replace(/ n$/, '').split(' '), b: b.split(' ') }));

export function expand(q) {
  const t = tokens(q);
  for (const { n, a, b } of ALIAS) {
    for (let i = 0; i + a.length <= t.length; i++) {
      if (!a.every((w, k) => t[i + k] === w)) continue;
      if (n && !/^\d+$/.test(t[i + a.length] || '')) continue;
      return [...t.slice(0, i), ...b, ...t.slice(i + a.length)].filter((w, k, all) => w !== all[k - 1]);
    }
  }
  return t;
}

// Distance entre deux mots (fautes de frappe : lettre en trop, manquante, changée ou inversée).
export function dist(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let p2 = [], p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const c = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) c[j] = Math.min(c[j], p2[j - 2] + 1);
      if (c[j] < low) low = c[j];
    }
    if (low > max) return max + 1;
    p2 = p; p = c;
  }
  return p[b.length];
}
const slack = (w) => (w.length >= 8 ? 2 : w.length >= 4 ? 1 : 0);
function same(q, t) { // 1 = identique, 0 = rien à voir
  if (q === t) return 1;
  if (/\d/.test(q) || /\d/.test(t)) return 0; // « 5 » n'est jamais « 4 »
  if (q.length >= 3 && t.startsWith(q)) return 0.9;
  const k = slack(q);
  return k && dist(q, t, k) <= k ? 0.8 : 0;
}

// Note de 0 à 100 : à quel point un titre correspond à la recherche (jeu de base avant DLC, numéro toujours respecté).
export function score(want, title) {
  const all = Array.isArray(title) ? title : tokens(title);
  const q = meaning(want), t = meaning(all);
  if (!q.length || !t.length) return 0;
  const used = new Set();
  let sum = 0, miss = 0;
  for (const w of q) {
    let bi = -1, b = 0;
    t.forEach((x, i) => { if (!used.has(i)) { const v = same(w, x); if (v > b) { b = v; bi = i; } } });
    if (b) { used.add(bi); sum += b; } else if (/^\d+$/.test(w)) { if (w !== '1') return 0; miss += 0.3; } else if (!EDITION.has(w)) miss++;
  }
  let pts = (sum / q.length) * 100;
  if (miss >= 1) {
    // Mots collés (« rocketleague ») ou sigle du titre (« dbd »).
    const jq = q.join(''), jt = t.join('');
    const k = jq.length >= 5 ? slack(jq) : 0;
    const initials = all.map((w) => w[0]).join(''), short = t.map((w) => w[0]).join('');
    if (k && (dist(jq, jt, k) <= k || (jq.length >= 6 && jt.startsWith(jq)))) { pts = jq === jt ? 98 : 88; used.clear(); t.forEach((_, i) => used.add(i)); }
    else if (q.length === 1 && jq.length >= 3 && (initials === jq || short === jq)) { pts = 80; t.forEach((_, i) => used.add(i)); }
    else if (q.length >= 3 && miss < 2 && sum >= q.length - 1.4) pts -= 12;
    else return 0;
  }
  let extra = 0;
  t.forEach((w, i) => { if (!used.has(i)) extra += EDITION.has(w) ? 0.8 : /^\d+$/.test(w) ? 4 : 2.5; });
  if (t[0] && same(q[0], t[0]) === 0) extra += 2;
  const text = all.join(' ');
  if (DLC.test(text) && !DLC.test(want.join(' '))) extra += 45;
  return Math.max(0, Math.min(100, pts - Math.min(extra, 30) - (extra > 40 ? 40 : 0)));
}
const GOOD = 55;
const best = (list, want, titleOf) => list.map((it, i) => ({ it, s: score(want, titleOf(it)) - i * 0.15 })).filter((x) => x.s >= GOOD).sort((a, b) => b.s - a.s);
const coreOf = (title) => { const t = tokens(title), k = t.filter((w) => !EDITION.has(w)); return k.length ? k : t; };
// Le même jeu dans une autre boutique : aucun mot en plus, à part l'édition (« Hades » n'est pas « Hades' Star »).
export function sameGame(core, title) {
  const q = meaning(core), t = meaning(Array.isArray(title) ? title : tokens(title));
  return t.every((w) => EDITION.has(w) || /^(19|20)\d\d$/.test(w) || q.some((x) => same(x, w) || same(w, x))) || dist(q.join(''), t.join(''), 1) <= 1;
}
// Titre propre à afficher : sans ™ ni ®.
const clean = (s) => String(s).replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim();
const toRoman = (t) => { const r = Object.assign(Object.create(null), Object.fromEntries(Object.entries(ROMAN).map(([a, b]) => [b, a]))); return t.map((w, i) => (i && r[w]) || w); };

// Jeux très joués absents de Steam ou d'Instant Gaming : seulement pour corriger les fautes de frappe.
const KNOWN = ['Rocket League', 'Fortnite', 'Minecraft', 'Valorant', 'League of Legends', 'Roblox', 'Genshin Impact', 'Fall Guys', 'World of Warcraft', 'Hearthstone', 'Honkai Star Rail', 'Zenless Zone Zero', 'Escape from Tarkov', 'Teamfight Tactics', 'Alan Wake 2', 'Kingdom Hearts III', 'Trackmania', 'StarCraft II', 'Heroes of the Storm', 'Diablo II Resurrected', 'Warcraft III Reforged'].map((title) => ({ title, t: tokens(title) }));

// Jeux gratuits connus, hors Steam : la page officielle où les prendre.
const FREE = {
  'Rocket League': ['Epic Games', 'https://store.epicgames.com/fr/p/rocket-league'], Fortnite: ['Epic Games', 'https://store.epicgames.com/fr/p/fortnite'], 'Fall Guys': ['Epic Games', 'https://store.epicgames.com/fr/p/fall-guys'],
  Valorant: ['Riot Games', 'https://playvalorant.com/fr-fr/'], 'League of Legends': ['Riot Games', 'https://www.leagueoflegends.com/fr-fr/'], Roblox: ['Roblox', 'https://www.roblox.com/'], 'Genshin Impact': ['HoYoverse', 'https://genshin.hoyoverse.com/fr/'],
};

let igLoading = null;
async function loadIgIndex() {
  if (igIndex && Date.now() - igIndexAt < DAY) return igIndex;
  igLoading = igLoading || (async () => {
    const files = ['sitemap_ig_products_fr.xml', 'sitemap_ig_products_fr_2.xml', 'sitemap_ig_products_fr_3.xml', 'sitemap_ig_products_fr_4.xml'];
    const xmls = await Promise.all(files.map((f) => fetch(`${IG}/${f}`, { headers: { 'User-Agent': UA } }).then((r) => (r.ok ? r.text() : '')).catch(() => '')));
    const out = [];
    for (const m of xmls.join('\n').matchAll(/<loc>(https:\/\/www\.instant-gaming\.com\/fr\/(\d+)-acheter-([^<\/]+)\/)<\/loc>/g)) {
      const slug = m[3];
      // On garde les jeux PC (pas les cartes cadeaux, consoles, abonnements).
      if (!/(^|-)pc(-|$)/.test(slug)) continue;
      const name = slug.split(/-(?:pc|xbox|windows)(?=-|$)/)[0].replace(/^jeu-/, '');
      out.push({ url: m[1], t: tokens(name), abroad: /(turquie|turkey|north-america|etats-unis|united-states|asia|asie|latam|bresil|royaume-uni|-uk$|-us$)/.test(slug) });
    }
    if (out.length) { igIndex = out; igIndexAt = Date.now(); }
    igLoading = null;
    return igIndex || [];
  })();
  return igLoading;
}
const igBest = (index, want) => index.map((it) => ({ it, s: score(want, it.t) - (it.abroad ? 6 : 0) })).filter((x) => x.s >= GOOD).sort((a, b) => b.s - a.s);

const euro = (s) => { const v = parseFloat(String(s).replace(/\s/g, '').replace(',', '.')); return Number.isFinite(v) ? v : null; };

async function igPrice(url) {
  const c = pageCache.get(url);
  if (c && Date.now() - c.at < 30 * 60 * 1000) return c.data;
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'fr-FR,fr;q=0.9' } });
  if (!r.ok) return null;
  const html = await r.text();
  let price = null, regular = null, cut = null, currency = 'EUR', inStock = !/(rupture de stock|out of stock)/i.test(html);
  // Le prix du produit affiché, dans les données de suivi de la page ("detail":{"products":[{... "id":<n>,"price":"14.49"}]}).
  const pid = (url.match(/\/fr\/(\d+)-/) || [])[1];
  const u = html.replace(/\\"/g, '"');
  const own = pid && (u.match(new RegExp(`"detail":\\{"products":\\[\\{[^}]*?"id":${pid},"price":"([\\d.]+)"`)) || u.match(new RegExp(`"item_id":${pid},"price":"([\\d.]+)"`)));
  if (own) price = euro(own[1]);
  if (/"currencyCode":"([A-Z]{3})"/.test(u)) currency = u.match(/"currencyCode":"([A-Z]{3})"/)[1];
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
  const [hit] = best(found.filter((g) => g.type === 'game'), tokens(title), (g) => g.title);
  const game = hit && hit.it;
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

const cutOf = (price, regular) => (regular && regular > price ? Math.round((1 - price / regular) * 100) : 0);

async function steamSearch(term) {
  const r = await fetch(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&cc=fr&l=french`, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`steam ${r.status}`);
  return ((await r.json()).items || []).filter((x) => (x.type === 'app' || !x.type) && !/hentai|nsfw|\bsex|porn|18\+/i.test(x.name)); // rien pour adultes
}
async function steamPrice(it) {
  const row = (price, regular, free) => ({ shop: 'Steam', title: clean(it.name), price, regular, cut: cutOf(price, regular), currency: 'EUR', url: `https://store.steampowered.com/app/${it.id}/`, ...(free ? { free: true } : {}) });
  if (it.price) return it.price.currency === 'EUR' ? row(it.price.final / 100, it.price.initial / 100) : null;
  // Pas de prix : jeu gratuit, ou pas encore en vente.
  const r = await fetch(`https://store.steampowered.com/api/appdetails?appids=${it.id}&cc=fr&l=french&filters=basic`, { headers: { 'User-Agent': UA } });
  const d = r.ok && ((await r.json()) || {})[it.id];
  return d && d.success && d.data.is_free ? row(0, 0, true) : null;
}

async function gog(q, want, strict) {
  const r = await fetch(`https://catalog.gog.com/v1/catalog?limit=10&query=like:${encodeURIComponent(q)}&order=desc:score&productType=in:game,pack&countryCode=FR&locale=fr-FR&currencyCode=EUR`, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`gog ${r.status}`);
  const j = await r.json();
  const [hit] = best((j.products || []).filter((x) => x.price && x.price.finalMoney), want, (x) => x.title).filter((x) => !strict || sameGame(want, x.it.title));
  if (!hit) return null;
  const { it } = hit;
  const price = +it.price.finalMoney.amount, regular = +(it.price.baseMoney || it.price.finalMoney).amount;
  return { shop: 'GOG', title: it.title, price, regular, cut: cutOf(price, regular), currency: it.price.finalMoney.currency || 'EUR', url: it.storeLink || `https://www.gog.com/fr/game/${it.slug}` };
}

const EPIC_Q = `query s($k:String,$c:String!){Catalog{searchStore(keywords:$k,country:$c,locale:"fr",category:"games/edition/base|games/edition",count:10){elements{title productSlug urlSlug offerMappings{pageSlug pageType} catalogNs{mappings(pageType:"productHome"){pageSlug}} price(country:$c){totalPrice{discountPrice originalPrice currencyCode currencyInfo{decimals}}}}}}}`;
async function epic(q, want, strict) {
  const r = await fetch('https://store.epicgames.com/graphql', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
    body: JSON.stringify({ query: EPIC_Q, variables: { k: q, c: 'FR' } }),
  });
  if (!r.ok) throw new Error(`epic ${r.status}`);
  const j = await r.json();
  const els = (((j.data || {}).Catalog || {}).searchStore || {}).elements || [];
  const [hit] = best(els.filter((x) => x.price && x.price.totalPrice), want, (x) => x.title).filter((x) => !strict || sameGame(want, x.it.title));
  if (!hit) return null;
  const { it } = hit;
  const tp = it.price.totalPrice, d = 10 ** ((tp.currencyInfo && tp.currencyInfo.decimals) || 2);
  const price = tp.discountPrice / d, regular = tp.originalPrice / d;
  const slug = (it.catalogNs && it.catalogNs.mappings && it.catalogNs.mappings[0] && it.catalogNs.mappings[0].pageSlug)
    || (it.offerMappings && it.offerMappings[0] && it.offerMappings[0].pageSlug) || it.productSlug || it.urlSlug;
  if (!slug || tp.currencyCode !== 'EUR') return null;
  return { shop: 'Epic Games', title: it.title, price, regular, cut: cutOf(price, regular), currency: 'EUR', url: `https://store.epicgames.com/fr/p/${slug}` };
}

// Comprend la recherche : trouve le vrai titre du jeu, même avec une abréviation, un chiffre romain ou une faute.
async function resolve(q, igJob) {
  const raw = tokens(q), full = expand(q);
  const terms = [...new Set([q, full.join(' '), toRoman(full).join(' ')])];
  const found = new Map(); // id Steam -> fiche
  const ask = async (list) => {
    const r = await Promise.allSettled(list.map((x) => within(steamSearch(x), 6000)));
    for (const x of r) if (x.status === 'fulfilled') for (const it of x.value) if (!found.has(it.id)) found.set(it.id, it);
    return r.some((x) => x.status === 'fulfilled');
  };
  const rank = (want) => best([...found.values()], want, (x) => x.name);
  let [up, index] = await Promise.all([ask(terms), within(igJob, 9000).catch(() => [])]);
  let want = full, top = rank(full);
  if (!top.length && full.join() !== raw.join() && !igBest([...index, ...KNOWN], full).length) { const r = rank(raw); if (r.length) { want = raw; top = r; } }
  const ig = igBest([...index, ...KNOWN], want);
  // Faute de frappe : Steam ne trouve rien, le catalogue d'Instant Gaming corrige le titre et on redemande à Steam.
  const weak = !top.length || top[0].s < 75;
  if (weak && ig.length && (!top.length || ig[0].s > top[0].s)) {
    const fixed = ig.slice(0, 3).map((x) => x.it.t.filter((w) => !EDITION.has(w)).join(' '));
    up = (await ask([...new Set(fixed)])) || up;
    top = rank(want);
  } else if (!top.length && meaning(full).length) {
    // Dernier essai : le mot le plus long, puis les premiers mots.
    const m = meaning(full), long = [...m].sort((a, b) => b.length - a.length)[0];
    await ask([...new Set([long, m.slice(0, -1).join(' '), long.slice(0, Math.max(4, long.length - 2))])].filter((x) => x.length > 2));
    top = rank(want);
  }
  const hit = top[0] && (!ig[0] || top[0].s >= ig[0].s - 12) ? top[0] : null;
  const title = hit ? clean(hit.it.name) : ig[0] ? ig[0].it.title || toRoman(ig[0].it.t.filter((w) => !EDITION.has(w))).map((w) => (ROMAN[w] ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(' ') : null;
  const core = title ? coreOf(title) : want;
  const seen = new Set([core.join(' ')]);
  const suggestions = [];
  const sequel = (x) => /\d/.test(coreOf(x.it.name).join(' ').replace(core.join(' '), '')); // les suites d'abord
  for (const x of [...top.filter(sequel), ...top.filter((y) => !sequel(y))]) {
    const k = coreOf(x.it.name).join(' ');
    if (seen.has(k) || DLC.test(k) || !same(meaning(want)[0], meaning(tokens(x.it.name))[0])) continue; // même début de titre : pas de jeux sans rapport
    seen.add(k);
    suggestions.push({ title: clean(x.it.name), image: x.it.tiny_image || null });
    if (suggestions.length === 6) break;
  }
  return { up, title, core, steam: hit && hit.it, index, suggestions };
}
const within = (pr, ms) => Promise.race([pr, new Promise((_, no) => setTimeout(() => no(new Error('délai')), ms))]);

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const q = String((req.query && req.query.q) || '').trim().slice(0, 80);
  if (q.length < 2 || !tokens(q).length) { res.setHeader('Cache-Control', 'no-store'); return res.status(400).json({ error: 'Tape au moins 2 lettres.' }); }

  const key = process.env.ITAD_API_KEY;
  const g = await resolve(q, loadIgIndex());
  const text = g.core.join(' ');
  const [ig] = igBest(g.index, g.core).filter((x) => !g.title || sameGame(g.core, x.it.t));
  // Certaines boutiques n'écrivent que « V », d'autres que « 5 » : on essaie les deux.
  const both = async (shop) => {
    const forms = [...new Set([toRoman(g.core).join(' '), text])];
    const r = await Promise.allSettled(forms.map((f) => shop(f, g.core, !!g.title)));
    const ok = r.find((x) => x.status === 'fulfilled' && x.value);
    if (ok) return ok.value;
    if (r.every((x) => x.status === 'rejected')) throw r[0].reason;
    return null;
  };
  // Epic : une seule demande, avec le titre tel qu'il est écrit (« Grand Theft Auto V »).
  const spelled = g.title ? norm(g.title).split(' ').filter((w) => !EDITION.has(w)).join(' ') || text : text;
  const jobs = {
    steam: g.steam ? steamPrice(g.steam) : g.up ? Promise.resolve(null) : Promise.reject(new Error('steam')),
    gog: both(gog), epic: epic(spelled, g.core, !!g.title), instantGaming: ig ? igPrice(ig.it.url) : Promise.resolve(null), autres: key ? itad(g.title || text, key) : Promise.resolve(null),
  };
  const names = Object.keys(jobs);
  const done = await Promise.allSettled(names.map((n) => within(jobs[n], 12000)));
  const sources = {};
  const byShop = new Map();
  let title = g.title;
  done.forEach((d, i) => {
    const n = names[i];
    if (d.status === 'rejected') { sources[n] = 'indisponible'; console.error(n, d.reason && d.reason.message); return; }
    const v = d.value;
    if (!v) { sources[n] = n === 'autres' ? 'désactivé' : 'introuvable'; return; }
    sources[n] = 'ok';
    const rows = n === 'autres' ? v.deals : [v];
    if (!title && v.title) title = clean(v.title);
    for (const row of rows) {
      if (row.currency !== 'EUR' || row.inStock === false || row.price == null || (row.price <= 0 && !row.free)) continue;
      const k = norm(row.shop).replace(/ store$/, '').replace(/ game$/, ' games');
      if (!byShop.has(k) || n !== 'autres') byShop.set(k, row); // la boutique elle-même prime
    }
  });
  const gift = title && FREE[title];
  if (gift && ![...byShop.values()].some((x) => x.free)) byShop.set('gratuit', { shop: gift[0], title, price: 0, regular: 0, cut: 0, currency: 'EUR', url: gift[1], free: true });
  const shops = [...byShop.values()].sort((a, b) => a.price - b.price);

  const down = Object.values(sources).includes('indisponible');
  res.setHeader('Cache-Control', down ? 'public, s-maxage=60' : 'public, s-maxage=1800, stale-while-revalidate=3600');
  return res.status(200).json({ query: q, game: title ? { title } : null, shops, cheapest: shops[0] || null, suggestions: g.suggestions, sources, at: new Date().toISOString() });
}
