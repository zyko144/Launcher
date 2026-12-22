// Tests de la recherche du comparateur de prix : node tools/test-prix.mjs
import assert from 'node:assert/strict';
import { expand, score, sameGame, tokens } from '../site/api/_recherche.js';
import { editionOf, activationOf } from '../site/api/prix.js';
const LIST = ['Grand Theft Auto IV: The Complete Edition', 'Grand Theft Auto V Version améliorée', 'Grand Theft Auto V - Megalodon Shark Cash Card', 'Grand Theft Auto: San Andreas – The Definitive Edition', 'Hades', 'Hades II', 'Rocket League', 'Red Dead Redemption', 'Red Dead Redemption 2', "Assassin's Creed® Valhalla", 'Call of Duty®: Black Ops 6', 'Call of Duty®: Modern Warfare® III', 'EA SPORTS FC™ 26', "Baldur's Gate 3", "Baldur's Gate II: Enhanced Edition", 'Dead by Daylight', 'The Last of Us™ Part I', 'The Last of Us™ Part II Remastered', 'ELDEN RING', 'ELDEN RING Shadow of the Erdtree Expansion', 'S.T.A.L.K.E.R. 2: Heart of Chornobyl', 'Resident Evil 4', 'Resident Evil 2', 'Counter-Strike 2', 'The Witcher® 3: Wild Hunt', 'Cyberpunk 2077', 'NBA 2K26', 'Tom Clancy’s Rainbow Six® Siege X', 'Minecraft Dungeons', 'Stardew Valley', 'Kingdom Come: Deliverance II', 'FINAL FANTASY VII REMAKE INTERGRADE', 'Left 4 Dead 2', 'Hollow Knight', 'Hollow Knight: Silksong'];
const find = (q) => LIST.map((t) => [score(expand(q), t), t]).filter((x) => x[0] >= 55).sort((a, b) => b[0] - a[0])[0]?.[1];
const cases = { 'GTA 5': 1, gta5: 1, 'gta v': 1, 'grand theft auto 5': 1, 'gta 4': 0, 'gta san andreas': 3, 'gta sa': 3, hades: 4, 'hades 2': 5, 'rocket leage': 6, rocketleague: 6, rl: 6, rdr2: 8, 'red dead 2': 8, 'assassins creed valhala': 9, 'ac valhalla': 9, bo6: 10, 'cod mw3': 11, 'fifa 26': 12, fc26: 12, 'baldurs gate 3': 13, bg3: 13, baldursgate3: 13, dbd: 15, tlou: 16, 'tlou 2': 17, 'elden ring': 18, 'red ded 2': 8, 'eldenring': 18, 'elden rign': 18, 'stalker 2': 20, re4: 21, 'cs2': 23, csgo: 23, 'witcher 3': 24, 'the witcher 3': 24, 'cyber punk 2077': 25, cyberpunk: 25, '2k26': 26, r6: 27, 'stardew valey': 29, kcd2: 30, 'ff7': 31, l4d2: 32, 'hollow night': 33, silksong: 34 };
let bad = 0;
for (const [q, i] of Object.entries(cases)) { const got = find(q); if (got !== LIST[i]) { bad++; console.log('✗', q, '→', got, '| attendu', LIST[i]); } }
for (const q of ['gta 9', 'xyzzyq', 'zelda']) { const got = find(q); if (got) { bad++; console.log('✗', q, 'ne devrait rien donner →', got); } }
assert.deepEqual(['Celeste Blue Wizard Luna', 'Celeste', 'Celeste - Deluxe Edition'].map((t) => sameGame(tokens('Celeste'), t)), [false, true, true]);
assert.ok(sameGame(tokens('grand theft auto v'), 'Grand Theft Auto V: Premium Edition') && !sameGame(tokens('ELDEN RING'), 'ELDEN RING NIGHTREIGN'));
assert.deepEqual(['Grand Theft Auto V Version améliorée', 'Grand Theft Auto V Enhanced', 'Grand Theft Auto V'].map(editionOf), ['Améliorée', 'Améliorée', null]);
assert.deepEqual(['Celeste - PC & Mac (Steam)', 'GTA V - PC (Rockstar)', 'Alan Wake 2 - PC'].map(activationOf), ['Steam', 'Rockstar', null]);
assert.ok(score(expand('constructor'), 'Constructor') > 90); // mot réservé de JavaScript
assert.equal(bad, 0);
console.log(`${Object.keys(cases).length + 3} recherches OK`);
