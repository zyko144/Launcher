import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { platformName } from '../format.js';
import steamLogo from '../assets/steam.png';
import epicLogo from '../assets/epic.png';
// Logos des boutiques (Simple Icons, CC0), d'une seule couleur.
const BRANDS = Object.fromEntries(Object.entries(import.meta.glob('../assets/brands/*.svg', { eager: true, query: '?url', import: 'default' })).map(([k, v]) => [k.match(/([a-z]+)\.svg$/)[1], v]));

// Logos officiels fournis pour Steam et Epic (blancs, fond transparent).
const OFFICIAL = { steam: steamLogo, epic: epicLogo };

// Icône officielle de chaque launcher, prise dans le programme installé sur le PC.
// Sans launcher installé : son logo d'une seule couleur.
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
  if (BRANDS[platform]) return <BrandLogo platform={platform} size={size} />;
  return <span className="pf-icon pf-fallback" style={{ width: size, height: size, fontSize: size * 0.5 }} aria-label={platformName(platform)}>{platformName(platform).slice(0, 1)}</span>;
}

// Couleur de chaque marque, éclaircie quand elle est trop sombre pour notre fond noir.
export const COLORS = { steam: '#66c0f4', epic: '#ffffff', gog: '#c06bf2', ea: '#ff4747', ubisoft: '#4a8dff', rockstar: '#fcaf17', battlenet: '#20b4ff', riot: '#ff3b52' };

// Logo d'une boutique, dans sa couleur.
export function BrandLogo({ platform, size = 20 }) {
  const m = `url("${BRANDS[platform]}") center / contain no-repeat`;
  return <span className="brand-logo" role="img" aria-label={platformName(platform)} style={{ width: size, height: size, background: COLORS[platform], mask: m, WebkitMask: m }} />;
}
