// Données d'exemple pour l'aperçu web (hors Electron). Les images sont générées.
const LIST = [
  ['steam', 'PEAK', true, 216], ['steam', 'Rocket League', true, 18240], ['steam', 'ELDEN RING', true, 6120], ['epic', 'Fortnite', true, 3300],
  ['steam', 'Hollow Knight', true, 2400], ['gog', 'Cyberpunk 2077', true, 4200], ['rockstar', 'Grand Theft Auto V', true, 9000], ['ea', 'EA SPORTS FC 25', true, 5100],
  ['ubisoft', "Assassin's Creed Valhalla", true, 2900], ['epic', 'Alan Wake 2', true, 840], ['steam', 'Stardew Valley', true, 7000], ['steam', 'Celeste', true, 600],
  ['battlenet', 'Diablo IV', true, 1500], ['riot', 'VALORANT', true, 12000], ['steam', "Baldur's Gate 3", false, 9600], ['steam', 'Helldivers 2', false, 1300],
  ['ea', 'It Takes Two', true, 700], ['ubisoft', 'Far Cry 6', false, 450], ['steam', 'Red Dead Redemption 2', false, 5400], ['epic', 'Hogwarts Legacy', true, 2100],
  ['steam', 'Hades', false, 1900], ['steam', 'Sekiro', false, 2600], ['gog', 'The Witcher 3: Wild Hunt', true, 8800], ['steam', 'Lethal Company', false, 640],
  ['battlenet', 'Overwatch 2', true, 3600], ['ea', 'Battlefield 2042', false, 1100], ['steam', 'Valheim', false, 2300], ['steam', 'Black Myth: Wukong', false, 900],
  ['ubisoft', "Tom Clancy's Rainbow Six Siege", true, 4400], ['steam', 'God of War', false, 1700], ['steam', 'Resident Evil 4', false, 1200], ['steam', 'Monster Hunter Wilds', false, 3100],
];

export function mockLibrary() {
  const now = Date.now();
  const games = LIST.map(([platform, title, installed, pt], i) => ({
    key: `${platform}:${i}`, title, platform, alsoOn: i === 1 ? ['epic'] : [], installed, installing: false,
    canInstall: !installed, canLaunch: installed, sizeBytes: installed ? (5 + (i * 7) % 90) * 1024 ** 3 : null, installDir: null,
    playtime: pt, lastPlayed: new Date(now - i * 86400000 * (i < 6 ? 1 : 3)).toISOString(), favorite: i % 5 === 0,
    owned: platform === 'steam' ? !(i === 18) : null,
    variants: i === 1 ? [{ key: `steam:${i}`, platform: 'steam', installed: true }, { key: 'epic:rl', platform: 'epic', installed: true }] : [],
    art: { cover: null, hero: null, logo: null, checked: true },
  }));
  const detected = {};
  for (const g of games) detected[g.platform] = (detected[g.platform] || 0) + 1;
  return { games, platforms: { detected, steam: true, epic: true }, demo: true };
}
