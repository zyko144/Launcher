// Recherche intelligente dans l'appli : la même que « Comparer les prix » (abréviations, fautes, chiffres romains).
import { expand, score, tokens, GOOD } from '../site/api/_recherche.js';
import { api } from './api.js';

const SITE = 'https://pulse-launcher.vercel.app/api/cherche';
const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Garde les éléments qui correspondent. `ranked` : du plus proche au moins proche (sinon l'ordre d'origine reste).
export function smartFilter(list, q, titleOf, ranked = false) {
  const t = fold(q.trim());
  if (!t) return list;
  const want = tokens(q).length ? expand(q) : null;
  const hits = list.map((it) => {
    const title = titleOf(it), at = fold(title).indexOf(t);
    // Le texte tapé tel quel compte toujours (une seule lettre, un bout de mot…).
    return { it, s: Math.max(at < 0 ? 0 : 99 - Math.min(at, 30), want && t.length > 1 ? score(want, title) : 0) };
  }).filter((x) => x.s >= GOOD);
  if (ranked) hits.sort((a, b) => b.s - a.s);
  return hits.map((x) => x.it);
}

// Magasin Steam : essaie l'abréviation développée, et demande le vrai titre au site si Steam ne trouve rien de proche.
export async function smartStore(q) {
  const want = expand(q);
  const found = new Map();
  const ask = async (terms) => {
    const r = await Promise.allSettled(terms.map((x) => api.storeSearch(x)));
    if (r.every((x) => x.status === 'rejected')) throw r[0].reason;
    for (const x of r) for (const it of (x.status === 'fulfilled' && x.value) || []) if (!found.has(it.appId)) found.set(it.appId, it);
  };
  const near = () => smartFilter([...found.values()], q, (x) => x.name, true);
  await ask([...new Set([q, want.join(' ')])]);
  let hits = near();
  if (!hits.length && q.length >= 3) {
    const r = await fetch(`${SITE}?q=${encodeURIComponent(q)}`).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    if (r && r.title) { await ask([r.title]); hits = smartFilter([...found.values()], r.title, (x) => x.name, true); }
  }
  // Les plus proches d'abord, puis le reste de ce que Steam propose.
  const top = new Set(hits);
  return [...hits, ...[...found.values()].filter((x) => !top.has(x))];
}
