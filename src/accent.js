// Couleur d'accent tirée de l'image du jeu : la teinte vive la plus présente.
import { hashHue } from './format.js';

const cache = new Map();

export function fallbackAccent(key) {
  return `hsl(${hashHue(key)}, 62%, 62%)`;
}

export function accentFor(game) {
  if (!game) return Promise.resolve('hsl(172, 55%, 66%)');
  const src = game.art.hero || game.art.cover;
  if (!src) return Promise.resolve(fallbackAccent(game.key));
  if (cache.has(src)) return Promise.resolve(cache.get(src));
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      try {
        const w = 32, h = 32;
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        const buckets = new Array(24).fill(0).map(() => ({ n: 0, s: 0, l: 0 }));
        for (let i = 0; i < data.length; i += 4) {
          const [hh, ss, ll] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
          if (ss < 0.25 || ll < 0.18 || ll > 0.85) continue;
          const b = buckets[Math.floor(hh / 15) % 24];
          const weight = ss * (1 - Math.abs(ll - 0.5));
          b.n += weight; b.s += ss * weight; b.l += ll * weight;
        }
        let best = -1, bi = 0;
        buckets.forEach((b, i) => { if (b.n > best) { best = b.n; bi = i; } });
        const color = best > 0.5 ? `hsl(${bi * 15 + 7}, ${Math.min(80, Math.max(45, (buckets[bi].s / buckets[bi].n) * 100))}%, 64%)` : fallbackAccent(game.key);
        cache.set(src, color);
        resolve(color);
      } catch { resolve(fallbackAccent(game.key)); }
    };
    img.onerror = () => resolve(fallbackAccent(game.key));
    img.src = src;
  });
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}
