import { motion } from 'framer-motion';
import { Icon } from '../ui/Icons.jsx';
import { PlayButton } from '../ui/Chrome.jsx';
import { HeroTitle } from './Home.jsx';
import { platformName, playtime, relative, size } from '../format.js';
import { api } from '../api.js';

export function Game({ game, state, progress, onPlay, onInstall, onFavorite, back }) {
  if (!game) return null;
  const stats = [
    ['Temps de jeu', playtime(game.playtime)],
    ['Dernière session', relative(game.lastPlayed) || '—'],
    ['Plateforme', [game.platform, ...game.alsoOn].map(platformName).join(' · ')],
    ['Taille', game.installed ? size(game.sizeBytes) || '—' : 'Non installé'],
  ];
  return (
    <>
      <button className="btn-ghost glass back" onClick={back}><Icon name="back" size={16} />Retour</button>
      <div className="game-page">
        <div className="eyebrow">{platformName(game.platform)}{game.installed ? ' · installé' : ''}</div>
        <HeroTitle game={game} />
        <div className="stats">
          {stats.map(([k, v], i) => (
            <motion.div key={k} className="stat glass" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 + i * 0.05, duration: 0.45, ease: [0.22, 1, 0.36, 1] }}>
              <span>{k}</span><b>{v}</b>
            </motion.div>
          ))}
        </div>
        <div className="hero-actions">
          <PlayButton game={game} state={state} progress={progress} onPlay={() => onPlay(game)} onInstall={() => onInstall(game)} />
          <button className={`btn-round glass ${game.favorite ? 'on' : ''}`} onClick={() => onFavorite(game)} aria-label={game.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}><Icon name={game.favorite ? 'starFill' : 'star'} /></button>
          {game.installDir && <button className="btn-round glass" onClick={() => api.openFolder(game.key)} aria-label="Ouvrir le dossier du jeu"><Icon name="folder" /></button>}
          <button className="btn-round glass" onClick={() => api.refreshArt(game.key)} aria-label="Rechercher de nouvelles images"><Icon name="refresh" /></button>
        </div>
      </div>
    </>
  );
}
