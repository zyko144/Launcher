'use strict';
// GOG : jeux sans DRM, lancés directement par leur exécutable (aucun launcher derrière).
const fs = require('fs');
const path = require('path');
const { regQuery } = require('../registry.cjs');

async function scan() {
  const r = await regQuery('HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games', true);
  const games = [];
  for (const [key, v] of Object.entries(r)) {
    const id = v.gameID || key.split('\\').pop();
    if (!v.gameName || !/^\d+$/.test(String(id))) continue;
    if (v.dependsOn && String(v.dependsOn).trim()) continue; // DLC
    const exe = v.exe || (v.path && v.exeFile ? path.join(v.path, v.exeFile) : null);
    games.push({
      key: `gog:${id}`, platform: 'gog', storeId: String(id), title: v.gameName,
      installed: !!(exe && fs.existsSync(exe)), installDir: v.path || null, sizeBytes: null,
      launch: exe ? { type: 'exe', target: exe, args: v.launchParam ? splitArgs(v.launchParam) : [], cwd: v.workingDir || v.path } : null,
      install: { type: 'uri', target: `goggalaxy://openGameView/${id}` },
    });
  }
  return { available: games.length > 0, games };
}

function splitArgs(s) { return (String(s).match(/"[^"]*"|\S+/g) || []).map((a) => a.replace(/^"|"$/g, '')); }

module.exports = { scan, splitArgs };
