// Corrige une recherche de jeu (abréviation, faute de frappe) : renvoie le vrai titre et les jeux proches, sans les prix.
import { resolve, loadIgIndex } from './prix.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const q = String((req.query && req.query.q) || '').trim().slice(0, 80);
  if (q.length < 3) { res.setHeader('Cache-Control', 'no-store'); return res.status(400).json({ error: 'Tape au moins 3 lettres.' }); }
  const g = await resolve(q, loadIgIndex());
  res.setHeader('Cache-Control', g.up ? 'public, s-maxage=86400, stale-while-revalidate=604800' : 'no-store');
  return res.status(200).json({ query: q, title: g.title, suggestions: g.suggestions.map((x) => x.title) });
}
