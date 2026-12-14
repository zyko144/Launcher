'use strict';
// Epic : jeux installés (Manifests/*.item) + jeux possédés vus par le launcher (Catalog/catcache.bin),
// avec leurs images officielles (keyImages).
const fs = require('fs');
const path = require('path');

const DATA = 'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data';

function readManifest(json) {
  let m;
  try { m = JSON.parse(json); } catch { return null; }
  const appName = m.AppName;
  const title = m.DisplayName;
  if (!appName || !title) return null;
  if (m.MainGameAppName && m.MainGameAppName.toLowerCase() !== appName.toLowerCase()) return null; // DLC
  const ns = m.CatalogNamespace;
  const item = m.CatalogItemId;
  const launchId = ns && item ? `${ns}%3A${item}%3A${appName}` : appName;
  return {
    key: `epic:${appName}`,
    platform: 'epic',
    storeId: appName,
    catalogItemId: item || null,
    namespace: ns || null,
    title,
    installed: !m.bIsIncompleteInstall,
    installDir: m.InstallLocation || null,
    sizeBytes: Number(m.InstallSize) || null,
    launch: { type: 'epic', target: `com.epicgames.launcher://apps/${launchId}?action=launch&silent=true` },
    install: { type: 'epic', target: `com.epicgames.launcher://apps/${launchId}?action=install` },
  };
}

function images(keyImages) {
  const by = {};
  for (const k of keyImages || []) if (k && k.type && k.url) by[k.type] = k.url;
  return {
    cover: by.DieselGameBoxTall || by.OfferImageTall || by.Thumbnail || null,
    hero: by.DieselGameBox || by.OfferImageWide || by.DieselStoreFrontWide || null,
    logo: by.DieselGameBoxLogo || null,
  };
}

function readCatalog(dataDir) {
  try {
    const raw = fs.readFileSync(path.join(dataDir, 'Catalog', 'catcache.bin'), 'utf8');
    const items = JSON.parse(Buffer.from(raw.trim(), 'base64').toString('utf8'));
    return Array.isArray(items) ? items : [];
  } catch { return []; }
}

async function scan(opts = {}) {
  const dataDir = opts.epicData || DATA;
  const manifests = path.join(dataDir, 'Manifests');
  const available = fs.existsSync(manifests) || fs.existsSync(path.join(dataDir, 'Catalog'));
  if (!available) return { available: false, games: [] };
  const games = new Map();
  let files = [];
  try { files = fs.readdirSync(manifests); } catch {}
  for (const f of files) {
    if (!f.toLowerCase().endsWith('.item')) continue;
    let text; try { text = fs.readFileSync(path.join(manifests, f), 'utf8'); } catch { continue; }
    const g = readManifest(text);
    if (g) games.set(g.storeId.toLowerCase(), g);
  }
  const byItem = new Map([...games.values()].filter((g) => g.catalogItemId).map((g) => [g.catalogItemId, g]));
  for (const it of readCatalog(dataDir)) {
    if (!it || !it.title || it.mainGameItem) continue;
    const cats = (it.categories || []).map((c) => c.path);
    if (cats.includes('addons') || cats.includes('digitalextras')) continue;
    if (cats.length && !cats.includes('games')) continue;
    const art = images(it.keyImages);
    const installedGame = byItem.get(it.id);
    if (installedGame) { installedGame.remoteArt = art; continue; }
    const rel = (it.releaseInfo || []).find((r) => r.appId) || {};
    const appName = rel.appId;
    if (!appName || games.has(appName.toLowerCase())) continue;
    const launchId = `${it.namespace}%3A${it.id}%3A${appName}`;
    games.set(appName.toLowerCase(), {
      key: `epic:${appName}`, platform: 'epic', storeId: appName, catalogItemId: it.id, namespace: it.namespace,
      title: it.title, installed: false, installDir: null, sizeBytes: null, remoteArt: art,
      launch: { type: 'epic', target: `com.epicgames.launcher://apps/${launchId}?action=launch&silent=true` },
      install: { type: 'epic', target: `com.epicgames.launcher://apps/${launchId}?action=install` },
    });
  }
  return { available: true, games: [...games.values()] };
}

module.exports = { scan, readManifest, images };
