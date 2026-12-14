import { useState, useEffect } from 'react';
import { hashHue } from '../format.js';
import { LogoMark } from './Logo.jsx';

// Image d'un jeu. kind : cover (portrait), hero (paysage). Sans image : une couverture générée
// (couleurs tirées du nom, titre en grand) — aucun jeu n'est jamais affiché sans image.
export function GameArt({ game, kind = 'cover', fontSize, eager = false }) {
  // Pas de couverture portrait ? On recadre le fond du jeu : une vraie image vaut mieux qu'une générée.
  const pick = kind === 'hero' || kind === 'bare' ? game.art.hero || game.art.cover : game.art.cover || game.art.hero || null;
  const [failed, setFailed] = useState(null);
  useEffect(() => setFailed(null), [pick]);
  const src = pick && failed !== pick ? pick : null;
  if (src) {
    return (
      <img
        className={`art ${kind !== 'cover' ? 'hero-pos' : ''}`}
        src={src}
        alt=""
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        draggable={false}
        onError={() => setFailed(src)}
      />
    );
  }
  if (!game.art.checked && !failed) return <div className="shimmer" />;
  return <Generated game={game} kind={kind} fontSize={fontSize} />;
}

export function Generated({ game, kind, fontSize }) {
  const h = hashHue(game.key + game.title);
  const h2 = (h + 48) % 360;
  const bg = `radial-gradient(120% 80% at 85% 0%, hsl(${h} 70% 52%) 0%, transparent 58%), radial-gradient(90% 70% at 0% 100%, hsl(${h2} 65% 30%) 0%, transparent 70%), linear-gradient(160deg, hsl(${h} 45% 16%), #07080b)`;
  const fs = fontSize || (kind === 'hero' ? 64 : 19);
  return (
    <div className="gen" style={{ background: bg, fontSize: fs }}>
      {kind === 'cover' && <div className="gen-mark"><LogoMark size="100%" /></div>}
      {kind !== 'bare' && <div className="gen-title">{game.title}</div>}
    </div>
  );
}
