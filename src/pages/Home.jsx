import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Icon } from '../ui/Icons.jsx';
import { GameArt } from '../ui/GameArt.jsx';
import { PlayButton } from '../ui/Chrome.jsx';
import { Variants } from '../ui/Variants.jsx';
import { platformName, playtime, relative } from '../format.js';

const ease = [0.22, 1, 0.36, 1];

export function HeroTitle({ game }) {
  const [logoOk, setLogoOk] = useState(true);
  useEffect(() => setLogoOk(true), [game.art.logo]);
  if (game.art.logo && logoOk) return <img className="hero-logo" src={game.art.logo} alt={game.title} onError={() => setLogoOk(false)} />;
  return <h1 className={`hero-title ${game.title.length > 14 ? 'long' : ''}`}>{game.title}</h1>;
}

export function Home({ games, focus, setFocus, states, progress = {}, failures = {}, onPlay, onInstall, onBuy, onPrefer, onFavorite, openGame, active = true }) {
  // Les plus joués, toutes plateformes confondues ; complétés par les derniers lancés.
  const played = [...games].filter((g) => g.playtime > 0).sort((a, b) => b.playtime - a.playtime);
  const recents = [...played, ...games.filter((g) => !played.includes(g) && (g.lastPlayed || g.installed))].slice(0, 6);
  const game = focus || played[0] || games.find((g) => g.lastPlayed) || recents[0] || games[0];
  const idx = recents.findIndex((g) => g.key === game?.key);

  useEffect(() => {
    const h = (e) => {
      if (!active || e.target.tagName === 'INPUT' || !recents.length) return;
      if (e.key === 'ArrowRight') setFocus(recents[(Math.max(0, idx) + 1) % recents.length]);
      if (e.key === 'ArrowLeft') setFocus(recents[(Math.max(0, idx) - 1 + recents.length) % recents.length]);
      if (e.key === 'Enter' && game && game.installed) onPlay(game);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [idx, recents, game, active]);

  if (!game) {
    return <div className="home-hero"><h1 className="hero-title long">Aucun jeu trouvé</h1><p style={{ color: 'var(--muted)' }}>Installe Steam, Epic, EA, Ubisoft, GOG… Pulse les détecte tout seul.</p></div>;
  }
  const label = played[0] && game.key === played[0].key ? 'Ton jeu le plus joué' : game.lastPlayed ? 'Continuer' : game.installed ? 'Prêt à jouer' : 'Dans ta collection';
  return (
    <>
      <AnimatePresence mode="wait">
        <motion.div key={game.key} className="home-hero"
          initial={{ opacity: 0, y: 18, filter: 'blur(10px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -10, filter: 'blur(8px)' }}
          transition={{ duration: 0.55, ease }}>
          <div className="eyebrow">{label} · {platformName(game.platform)}</div>
          <HeroTitle game={game} />
          <div className="hero-meta">
            {game.playtime > 0 && <span className="chip"><b>{playtime(game.playtime)}</b>de jeu</span>}
            {game.lastPlayed && <span className="chip">Dernière session <b>{relative(game.lastPlayed)}</b></span>}
            {!game.installed && <span className="chip">Non installé</span>}
          </div>
          <div className="hero-actions">
            <PlayButton game={game} state={states[game.key]} progress={progress[game.key]} onPlay={() => onPlay(game)} onInstall={() => onInstall(game)} onBuy={() => onBuy(game)} />
            <Variants game={game} onPrefer={onPrefer} />
            <button className={`btn-round glass ${game.favorite ? 'on' : ''}`} onClick={() => onFavorite(game)} aria-label={game.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}>
              <Icon name={game.favorite ? 'starFill' : 'star'} />
            </button>
            <button className="btn-round glass" onClick={() => openGame(game)} aria-label="Détails du jeu"><Icon name="info" /></button>
          </div>
          {failures[game.key] && <div className="fail"><Icon name="info" size={16} />{failures[game.key]}</div>}
        </motion.div>
      </AnimatePresence>

      {recents.length > 1 && (
        <motion.div className="recents" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, delay: 0.15, ease }}>
          <span className="recents-label">{played.length ? 'Les plus joués' : 'Récents'}</span>
          <div className="recents-row">
            {recents.map((g) => {
              const on = g.key === game.key;
              return (
                <button key={g.key} data-game={g.key} className={`recent ${on ? 'active' : ''}`} style={{ width: on ? 232 : 124, height: on ? 130 : 70 }} onClick={() => setFocus(g)} aria-label={g.title} aria-pressed={on}>
                  <div className="frame"><GameArt game={g} kind="bare" eager /><div className="shade" /></div>
                  <span className="name">{g.title}</span>
                  {g.playtime > 0 && <span className="hours">{playtime(g.playtime)}</span>}
                </button>
              );
            })}
          </div>
        </motion.div>
      )}
    </>
  );
}
