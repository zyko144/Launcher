import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { platformName } from '../format.js';
import steamLogo from '../assets/steam.png';
import epicLogo from '../assets/epic.png';

// Logos officiels fournis pour Steam et Epic (blancs, fond transparent).
const OFFICIAL = { steam: steamLogo, epic: epicLogo };

// Icône officielle de chaque launcher, prise dans le programme installé sur le PC.
// Sans launcher installé : simple pastille avec l'initiale.
let cache = null;
let pending = null;
const subs = new Set();
function load() {
  if (cache || pending || !api.platformIcons) return;
  pending = api.platformIcons().then((m) => { cache = m || {}; subs.forEach((f) => f(cache)); }).catch(() => { cache = {}; });
}

export function usePlatformIcons() {
  const [icons, setIcons] = useState(cache || {});
  useEffect(() => { subs.add(setIcons); load(); return () => subs.delete(setIcons); }, []);
  return icons;
}

export function PlatformIcon({ platform, size = 18 }) {
  const icons = usePlatformIcons();
  const src = OFFICIAL[platform] || icons[platform];
  if (src) return <img className="pf-icon" src={src} alt={platformName(platform)} width={size} height={size} />;
  return <span className="pf-icon pf-fallback" style={{ width: size, height: size, fontSize: size * 0.5 }} aria-label={platformName(platform)}>{platformName(platform).slice(0, 1)}</span>;
}
