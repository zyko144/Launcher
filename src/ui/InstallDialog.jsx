import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Icon } from './Icons.jsx';
import { GameArt } from './GameArt.jsx';
import { api } from '../api.js';
import { size } from '../format.js';

// Installateur de Pulse : choix du disque. Jeux Epic : Pulse télécharge lui-même. Jeux Steam : Steam caché.
export function InstallDialog({ game, onClose, onStart }) {
  const [libs, setLibs] = useState(null);
  const [pick, setPick] = useState(null);
  const [busy, setBusy] = useState(false);
  const [need, setNeed] = useState(null);
  useEffect(() => {
    (api.installLocations ? api.installLocations(game.key) : api.steamLibraries()).then((l) => {
      setLibs(l || []);
      const best = [...(l || [])].sort((a, b) => b.free - a.free)[0];  // le plus libre d'abord
      setPick(best ? best.path : null);
    });
    (api.gameSize ? api.gameSize(game.key) : Promise.resolve(0)).then((n) => setNeed(n || 0)).catch(() => setNeed(0));
  }, []);
  // Place : la taille du jeu + 10 % de marge.
  const fits = (l) => !need || l.free >= need * 1.1;
  const chosen = (libs || []).find((x) => x.path === pick);
  const go = async () => { setBusy(true); try { const l = (libs || []).find((x) => x.path === pick); await onStart(game, pick, l ? l.free : null); onClose(); } finally { setBusy(false); } };
  return (
    <motion.div className="modal-wrap" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <motion.div className="modal glass" role="dialog" aria-label={`Installer ${game.title}`} initial={{ y: 20, scale: 0.97, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} exit={{ y: 10, opacity: 0 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}>
        <div className="modal-head">
          <div className="modal-thumb"><GameArt game={game} kind="cover" fontSize={9} eager /></div>
          <div>
            <span className="g-label" style={{ margin: 0 }}>Installer</span>
            <h2>{game.title}</h2>
            <p>{game.platform === 'epic' ? 'Pulse télécharge le jeu lui-même, sans le launcher Epic. Tu suis la progression ici.' : 'Le téléchargement se fait en arrière-plan, sans ouvrir Steam. Tu suis la progression ici.'}</p>
          </div>
        </div>
        <span className="g-label">Emplacement{need ? ` · le jeu prend environ ${size(need)}` : ''}</span>
        <div className="libs">
          {!libs && <div className="lib-row"><span className="shimmer" /></div>}
          {libs && libs.length === 0 && <p className="warn">{game.platform === 'epic' ? 'Aucun disque trouvé.' : 'Aucune bibliothèque Steam trouvée sur ce PC.'}</p>}
          {libs && libs.map((l) => {
            const used = l.total ? 1 - l.free / l.total : 0;
            return (
              <button key={l.path} className={`lib-row ${pick === l.path ? 'on' : ''}`} onClick={() => setPick(l.path)} aria-pressed={pick === l.path}>
                <Icon name="folder" size={18} />
                <div className="lib-info">
                  <b>{l.path}</b>
                  <span className="bar"><i style={{ width: `${Math.round(used * 100)}%` }} /></span>
                  <small>{size(l.free) || '?'} libres sur {size(l.total) || '?'}{!fits(l) && <b className="warn"> · pas assez de place</b>}</small>
                </div>
                {pick === l.path && <span className="g-wp-check" style={{ position: 'static' }}><Icon name="check" size={14} stroke={2.6} /></span>}
              </button>
            );
          })}
        </div>
        <div className="modal-actions">
          <button className="btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn-play" style={{ height: 48 }} disabled={busy || !libs || libs.length === 0 || (chosen && !fits(chosen))} onClick={go}><Icon name="download" size={17} />{busy ? 'Préparation…' : 'Installer'}</button>
        </div>
      </motion.div>
    </motion.div>
  );
}
