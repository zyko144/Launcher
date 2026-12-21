// Ordre d'affichage : les plus connues en premier.
export const PLATFORMS = {
  steam: 'Steam', epic: 'Epic Games', ea: 'EA', rockstar: 'Rockstar', ubisoft: 'Ubisoft', riot: 'Riot', battlenet: 'Battle.net', gog: 'GOG',
};
export const platformName = (p) => (p === 'roblox' ? 'Roblox' : PLATFORMS[p] || p);

export function hashHue(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 360;
}

export function playtime(min) {
  if (!min) return 'Jamais joué';
  if (min < 60) return `${min} min`;
  const h = min / 60;
  return `${h < 10 ? h.toFixed(1).replace('.', ',') : Math.round(h)} h`;
}

export function relative(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  const days = Math.floor((startOfDay(new Date()) - startOfDay(d)) / 864e5);
  if (days <= 0) return "aujourd'hui";
  if (days === 1) return 'hier';
  if (days < 7) return `il y a ${days} jours`;
  if (days < 31) return `il y a ${Math.round(days / 7)} sem.`;
  if (days < 365) return `il y a ${Math.round(days / 30)} mois`;
  return `il y a ${Math.round(days / 365)} an${days >= 730 ? 's' : ''}`;
}
function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }

export function size(bytes) {
  if (!bytes) return null;
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1).replace('.', ',')} Go` : `${Math.round(bytes / 1024 ** 2)} Mo`;
}
