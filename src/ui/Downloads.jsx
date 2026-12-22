import { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Icon } from './Icons.jsx';
import { GameArt } from './GameArt.jsx';
import { DownloadBar, DownloadControls } from '../pages/Game.jsx';

// Téléchargements en cours : pastille en haut, liste avec barre, Mo, vitesse, pause et arrêt.
export function Downloads({ items: raw, updates: allUpdates = [], onUpdate, onFirst, onPause, onCancel, onOpen }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [open]);
  // Ordre : celui qui télécharge, puis ceux en attente, puis ceux en pause.
  const rank = (x) => (x.progress.paused ? 2 : x.progress.queued ? 1 : 0);
  const items = [...raw].sort((a, b) => rank(a) - rank(b));
  // Un jeu déjà en train de se mettre à jour n'apparaît pas une 2e fois dans « Mises à jour disponibles ».
  const updates = allUpdates.filter((u) => !raw.some((x) => x.game.key === u.key));
  if (!items.length && !updates.length) return null;
  const avg = items.length ? items.reduce((s, x) => s + (x.progress.pct || 0), 0) / items.length : 0;
  const paused = items.length > 0 && items.every((x) => x.progress.paused);
  return (
    <div className="dl-wrap" ref={ref}>
      <button className="dl-pill glass" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Téléchargements">
        <span className="dl-ring" style={{ '--p': `${avg * 3.6}deg` }}><Icon name={paused ? 'pause' : 'download'} size={13} /></span>
        {!items.length ? `${updates.length} mise${updates.length > 1 ? 's' : ''} à jour` : items.length > 1 ? `${items.length} téléchargements` : items[0].progress.total || !items[0].progress.bytes ? `${Math.round(avg)} %` : `${(items[0].progress.bytes / 1024 ** 3).toFixed(1).replace('.', ',')} Go`}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="dl-menu glass" initial={{ opacity: 0, y: -8, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22 }}>
            {updates.length > 0 && (
              <>
                <div className="row-between"><span className="g-label" style={{ margin: 0 }}>Mises à jour disponibles</span>{updates.length > 1 && <button className="btn-ghost small" onClick={() => updates.forEach((g) => onUpdate(g))}>Tout mettre à jour</button>}</div>
                {updates.map((game) => (
                  <div key={game.key} className="dl-item">
                    <button className="dl-thumb" onClick={() => { setOpen(false); onOpen(game); }} aria-label={game.title}><GameArt game={game} kind="cover" fontSize={7} /></button>
                    <div className="dl-body"><b>{game.title}</b><small className="muted">{game.platform === 'epic' ? 'Epic Games' : 'Steam'} · une nouvelle version est sortie</small></div>
                    <div className="dl-ctl"><button className="btn-ghost small" onClick={() => onUpdate(game)}>Mettre à jour</button></div>
                  </div>
                ))}
              </>
            )}
            {items.length > 0 && <span className="g-label">Téléchargements{items.length > 1 ? ` · ${items.length}` : ''}</span>}
            {items.map(({ game, progress }, i) => (
              <div key={game.key} className="dl-item">
                <button className="dl-thumb" onClick={() => { setOpen(false); onOpen(game); }} aria-label={game.title}><GameArt game={game} kind="cover" fontSize={7} /></button>
                <div className="dl-body">
                  <b>{items.length > 1 && <small className="muted">{i + 1}. </small>}{game.title}{progress.update && <small className="muted"> · mise à jour</small>}{!progress.queued && !progress.paused && items.length > 1 && <small style={{ color: 'var(--accent, #7cf)' }}> · en cours</small>}</b>
                  <DownloadBar progress={progress} />
                  {progress.note && <small className="muted">{progress.note}</small>}
                </div>
                <div className="dl-ctl">
                  {i > 0 && onFirst && <button className="btn-round glass small" title="Mettre en premier" aria-label={`Mettre ${game.title} en premier`} onClick={() => onFirst(game)}><Icon name="arrowUp" size={14} /></button>}
                  <DownloadControls progress={progress} onPause={(on) => onPause(on, game)} onCancel={(c) => onCancel(game, c)} />
                </div>
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
