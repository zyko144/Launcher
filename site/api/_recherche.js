// Recherche intelligente de jeux, partagée par le site (comparateur de prix) et par l'appli (Ctrl+K, bibliothèque, magasin).

export const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[™®©'’`]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

// ---- Recherche intelligente ----
// Un titre devient une liste de mots comparables : « GTA5 », « gta v » et « Grand Theft Auto V » se rejoignent.
export const ROMAN = { __proto__: null, i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10', xi: '11', xii: '12', xiii: '13', xiv: '14', xv: '15', xvi: '16' };
const STOP = new Set(['the', 'of', 'a', 'an', 'and', 'le', 'la', 'les', 'l', 'de', 'du', 'des', 'et', 'jeu', 'pc', 'prix', 'version']);
// Mots d'édition : ils ne changent pas le jeu, seulement la version.
export const EDITION = new Set('edition enhanced definitive standard deluxe premium gold ultimate complete goty year remastered remaster special anniversary legendary directors cut digital launch online'.split(' '));
// Un même mot d'édition, en français ou en anglais.
const SAME_WORD = { __proto__: null, amelioree: 'enhanced', amelioré: 'enhanced', definitif: 'definitive', definitives: 'definitive', remasterise: 'remastered', remasterisee: 'remastered' };
export const DLC = /\b(dlc|season pass|pass|pack|soundtrack|ost|upgrade|expansion|extension|bundle|artbook|art book|cash card|shark|credits|points|vip|skin|demo|benchmark|dedicated server|supporter|bonus|editor|trainer|currency|coins)\b/;

export function tokens(s) {
  const t = norm(s)
    .replace(/\b(?:[a-z] ){2,}[a-z]\b/g, (m) => m.replace(/ /g, '')) // « s t a l k e r » → stalker
    .replace(/([a-z]) s\b/g, '$1s') // « assassin s » → assassins
    .replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2');
  return t.split(' ').filter(Boolean).map((w) => ROMAN[w] || SAME_WORD[w] || w);
}
export const meaning = (t) => { const k = t.filter((w) => !STOP.has(w)); return k.length ? k : t; };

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
export function same(q, t, short) { // 1 = identique, 0 = rien à voir
  if (q === t) return 1;
  if (/\d/.test(q) || /\d/.test(t)) return 0; // « 5 » n'est jamais « 4 »
  if (q.length >= 3 && t.startsWith(q)) return 0.9;
  const k = slack(q);
  if (k) return dist(q, t, k) <= k ? 0.8 : 0;
  // Mot de 3 lettres (« red ded ») : une faute, seulement au milieu d'autres mots et avec la même première lettre.
  return short && q.length === 3 && q[0] === t[0] && dist(q, t, 1) <= 1 ? 0.7 : 0;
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
    t.forEach((x, i) => { if (!used.has(i)) { const v = same(w, x, q.length > 1); if (v > b) { b = v; bi = i; } } });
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
export const GOOD = 55;
export const best = (list, want, titleOf) => list.map((it, i) => ({ it, s: score(want, titleOf(it)) - i * 0.15 })).filter((x) => x.s >= GOOD).sort((a, b) => b.s - a.s);
export const coreOf = (title) => { const t = tokens(title), k = t.filter((w) => !EDITION.has(w)); return k.length ? k : t; };
// Le même jeu dans une autre boutique : aucun mot en plus, à part l'édition (« Hades » n'est pas « Hades' Star »).
export function sameGame(core, title) {
  const q = meaning(core), t = meaning(Array.isArray(title) ? title : tokens(title));
  return t.every((w) => EDITION.has(w) || /^(19|20)\d\d$/.test(w) || q.some((x) => same(x, w) || same(w, x))) || dist(q.join(''), t.join(''), 1) <= 1;
}
export const toRoman = (t) => { const r = Object.assign(Object.create(null), Object.fromEntries(Object.entries(ROMAN).map(([a, b]) => [b, a]))); return t.map((w, i) => (i && r[w]) || w); };
