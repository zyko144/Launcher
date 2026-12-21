// Dernière version de Pulse (stable, sinon bêta), lue sur GitHub côté serveur et gardée en cache 5 minutes.
// Les visiteurs ne dépendent plus de la limite de GitHub (60 demandes par heure et par adresse),
// et pendant une publication (quelques secondes sans version), l'ancienne réponse reste servie.
const REPO = 'zyko144/launcher';

export default async function handler(req, res) {
  for (const tag of ['stable', 'dernier']) {
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases/tags/${tag}`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'pulse-site' },
      });
      if (r.status === 404) continue;
      if (!r.ok) break;
      const rel = await r.json();
      res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=86400, stale-if-error=86400');
      return res.status(200).json({
        name: rel.name, html_url: rel.html_url, published_at: rel.published_at, created_at: rel.created_at, body: rel.body,
        assets: (rel.assets || []).map((a) => ({ name: a.name, size: a.size, browser_download_url: a.browser_download_url, digest: a.digest })),
      });
    } catch {
      break;
    }
  }
  res.setHeader('Cache-Control', 'no-store');
  return res.status(502).json({ error: 'indisponible' });
}
