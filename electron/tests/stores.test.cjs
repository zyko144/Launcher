'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const vdf = require('../vdf.cjs');
const steam = require('../stores/steam.cjs');
const epic = require('../stores/epic.cjs');
const { parseRegOutput } = require('../registry.cjs');
const { classify, cleanExe } = require('../stores/uninstall.cjs');
const { normTitle, Artwork } = require('../artwork.cjs');
const { Library } = require('../library.cjs');
const { LocalStore } = require('../store.cjs');

const demo = path.join(__dirname, '..', '..', 'demo');

test('vdf : blocs, chaînes, commentaires, casse', () => {
  const o = vdf.parse('// c\n"A"\n{\n "b" "1"\n "C" { "d" "x\\"y" }\n}');
  assert.strictEqual(vdf.get(o, 'a', 'B'), '1');
  assert.strictEqual(vdf.get(o, 'a', 'c', 'D'), 'x"y');
});

test('steam : jeux installés + possédés, outils écartés', async () => {
  const r = await steam.scan({ steamPath: path.join(demo, 'Steam') });
  assert.ok(r.available);
  const ids = r.games.map((g) => g.storeId);
  assert.ok(ids.includes('252950'));
  assert.ok(!ids.includes('228980'));
  const owned = r.games.find((g) => g.storeId === '1091500');
  assert.ok(owned && !owned.installed && owned.needsTitle);
  assert.strictEqual(r.games.find((g) => g.storeId === '252950').launch.target, 'steam://rungameid/252950');
});

test('epic : manifests, DLC écartés, lancement silencieux', async () => {
  const r = await epic.scan({ epicData: path.join(demo, 'Epic') });
  assert.ok(r.games.length >= 4);
  for (const g of r.games) assert.match(g.launch.target, /action=launch&silent=true$/);
});

test('epic : catcache.bin donne les jeux possédés et leurs images', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epic-'));
  fs.mkdirSync(path.join(dir, 'Catalog'));
  const items = [
    { id: 'it1', namespace: 'ns1', title: 'Jeu Possédé', categories: [{ path: 'games' }], releaseInfo: [{ appId: 'AppOne' }], keyImages: [{ type: 'DieselGameBoxTall', url: 'https://x/tall.jpg' }, { type: 'DieselGameBox', url: 'https://x/wide.jpg' }] },
    { id: 'it2', namespace: 'ns1', title: 'Un DLC', mainGameItem: { id: 'it1' }, categories: [{ path: 'addons' }], releaseInfo: [{ appId: 'Dlc' }] },
  ];
  fs.writeFileSync(path.join(dir, 'Catalog', 'catcache.bin'), Buffer.from(JSON.stringify(items)).toString('base64'));
  const r = await epic.scan({ epicData: dir });
  assert.strictEqual(r.games.length, 1);
  assert.strictEqual(r.games[0].remoteArt.cover, 'https://x/tall.jpg');
  assert.match(r.games[0].install.target, /ns1%3Ait1%3AAppOne\?action=install/);
});

test('registre : lecture de la sortie de reg.exe', () => {
  const out = 'HKEY_LOCAL_MACHINE\\X\\Uplay Install 5266\n    DisplayName    REG_SZ    Far Cry 6\n    EstimatedSize    REG_DWORD    0x10\n\n';
  const r = parseRegOutput(out);
  const v = r['HKEY_LOCAL_MACHINE\\X\\Uplay Install 5266'];
  assert.strictEqual(v.DisplayName, 'Far Cry 6');
  assert.strictEqual(v.EstimatedSize, 16);
});

test('applications installées : bon launcher reconnu', () => {
  assert.strictEqual(classify('Uplay Install 5266', { DisplayName: 'Far Cry 6' }), 'ubisoft');
  assert.strictEqual(classify('{abc}', { DisplayName: 'Battlefield 2042', Publisher: 'Electronic Arts' }), 'ea');
  assert.strictEqual(classify('{abc}', { DisplayName: 'EA app', Publisher: 'Electronic Arts' }), null);
  assert.strictEqual(classify('Steam App 1', { DisplayName: 'Apex', Publisher: 'Electronic Arts' }), null);
  assert.strictEqual(classify('Riot Game valorant.live', { DisplayName: 'VALORANT', Publisher: 'Riot Games, Inc', UninstallString: '"C:\\Riot\\RiotClientServices.exe" --uninstall-product=valorant --uninstall-patchline=live' }), 'riot');
  assert.strictEqual(cleanExe('"C:\\Games\\X\\x.exe",0'), 'C:\\Games\\X\\x.exe');
});

test('titres : même jeu reconnu malgré ® et éditions', () => {
  assert.strictEqual(normTitle('Rocket League®'), normTitle('Rocket League'));
  assert.strictEqual(normTitle('The Witcher 3: Wild Hunt'), normTitle('Witcher 3 Wild Hunt'));
  assert.strictEqual(normTitle('Grand Theft Auto V Version originale'), normTitle('Grand Theft Auto V'));
  assert.strictEqual(normTitle('Grand Theft Auto V Legacy'), normTitle('Grand Theft Auto V'));
});

test('bibliothèque : un jeu sur deux boutiques = une carte, copie installée d\'abord', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-'));
  const store = new LocalStore(path.join(tmp, 'p.json'));
  const artwork = new Artwork({ dir: path.join(tmp, 'art'), fetchImpl: async () => ({ ok: false }), getSettings: () => ({}) });
  artwork.request = () => {};
  const lib = new Library({ store, artwork, demoDir: demo });
  lib.resolveTitles = async () => {};
  const games = await lib.scan();
  const { parseGamesXml } = require('../stores/steamAccount.cjs');
  const xml = '<gamesList><games><game><appID>570</appID><name><![CDATA[Dota 2]]></name><hoursOnRecord>1,204.5</hoursOnRecord></game></games></gamesList>';
  const owned = parseGamesXml(xml);
  assert.deepStrictEqual(owned, [{ id: '570', name: 'Dota 2', minutes: 72270 }]);
  store.data.steam = { owned };
  lib.rebuild();
  const dota = lib.view().find((g) => g.title === 'Dota 2');
  assert.ok(dota && !dota.installed && dota.canInstall);
  const rl = games.filter((g) => normTitle(g.title) === normTitle('Rocket League'));
  assert.strictEqual(rl.length, 1);
  assert.ok(rl[0].alsoOn.length === 1);
  assert.ok(games.some((g) => g.platform === 'riot'));
});

test('fiche : description HTML de Steam lue en paragraphes propres', () => {
  const { htmlToParagraphs } = require('../details.cjs');
  const p = htmlToParagraphs('<h2>Jeu</h2><p>Un &amp; deux&nbsp;!<br>Trois</p><ul><li>A</li></ul><img src="x">');
  assert.deepStrictEqual(p, ['Jeu', 'Un & deux !', 'Trois', '• A']);
});
