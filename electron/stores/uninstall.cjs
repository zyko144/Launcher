'use strict';
// EA, Ubisoft, Rockstar, Battle.net, Riot : lus dans la liste « Applications installées » de Windows
// (clés Uninstall du registre), là où ces launchers déclarent leurs jeux.
const fs = require('fs');
const path = require('path');
const { regQuery } = require('../registry.cjs');
const { splitArgs } = require('./gog.cjs');

const ROOTS = [
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
];

const LAUNCHER_APPS = /^(ea app|ea desktop|origin|ubisoft connect|uplay|rockstar games launcher|rockstar games social club|social club|battle\.net|riot client|riot vanguard|epic games launcher|steam|gog galaxy)$/i;

function cleanExe(icon) {
  if (!icon) return null;
  let s = String(icon).trim().replace(/^"|"$/g, '');
  s = s.replace(/,\s*-?\d+$/, '').replace(/^"|"$/g, '');
  return /\.exe$/i.test(s) ? s : null;
}

function classify(keyName, v) {
  const pub = String(v.Publisher || '');
  const loc = String(v.InstallLocation || '');
  if (/^Steam App \d+$/i.test(keyName) || /steamapps/i.test(loc)) return null;
  if (/Epic Games\\|EpicGames/i.test(loc)) return null;
  if (/^Uplay Install \d+$/i.test(keyName)) return 'ubisoft';
  const name = String(v.DisplayName || '');
  if (!name || LAUNCHER_APPS.test(name.trim())) return null;
  if (v.SystemComponent === 1 || v.ParentKeyName) return null;
  if (/Electronic Arts/i.test(pub) || /\\EA Games\\/i.test(loc)) return 'ea';
  if (/Rockstar Games/i.test(pub)) return 'rockstar';
  if (/Blizzard Entertainment/i.test(pub)) return 'battlenet';
  if (/Riot Games/i.test(pub) && /--uninstall-product=/i.test(String(v.UninstallString || ''))) return 'riot';
  if (/Ubisoft/i.test(pub) && /Ubisoft Game Launcher\\games/i.test(loc)) return 'ubisoft';
  return null;
}

async function scan() {
  const games = [];
  const seen = new Set();
  for (const root of ROOTS) {
    const r = await regQuery(root, true);
    for (const [key, v] of Object.entries(r)) {
      const keyName = key.split('\\').pop();
      const platform = classify(keyName, v);
      if (!platform) continue;
      const title = String(v.DisplayName).replace(/\s+\(x64\)$/i, '').trim();
      const installDir = v.InstallLocation ? String(v.InstallLocation).replace(/^"|"$/g, '').replace(/\\$/, '') : null;
      const exe = cleanExe(v.DisplayIcon);
      let launch = null;
      let storeId = keyName;
      if (platform === 'ubisoft') {
        const id = (keyName.match(/(\d+)$/) || [])[1];
        storeId = id || keyName;
        launch = id ? { type: 'uri', target: `uplay://launch/${id}/0` } : null;
      } else if (platform === 'riot') {
        const product = (String(v.UninstallString).match(/--uninstall-product=(\S+)/) || [])[1];
        const patch = (String(v.UninstallString).match(/--uninstall-patchline=(\S+)/) || [])[1] || 'live';
        const client = (String(v.UninstallString).match(/"([^"]*RiotClientServices\.exe)"/i) || [])[1];
        storeId = product || keyName;
        if (client && product) launch = { type: 'exe', target: client, args: [`--launch-product=${product}`, `--launch-patchline=${patch}`] };
      } else if (exe && fs.existsSync(exe)) {
        launch = { type: 'exe', target: exe, args: [], cwd: path.dirname(exe) };
      } else if (installDir) {
        launch = { type: 'folder-exe', target: installDir };
      }
      const k = `${platform}:${storeId}`.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      games.push({
        key: `${platform}:${storeId}`, platform, storeId: String(storeId), title,
        installed: true, installDir, sizeBytes: v.EstimatedSize ? Number(v.EstimatedSize) * 1024 : null,
        launch, install: null,
      });
    }
  }
  return { available: games.length > 0, games };
}

module.exports = { scan, classify, cleanExe };
