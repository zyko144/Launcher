import { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Icon } from './Icons.jsx';
import { GameArt } from './GameArt.jsx';
import { DownloadBar, DownloadControls } from '../pages/Game.jsx';

// Téléchargements en cours : pastille en haut, liste avec barre, Mo, vitesse, pause et arrêt.
export function Downloads({ items, onPause, onCancel, onOpen }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [open]);
  if (!items.length) return null;
  const avg = items.reduce((s, x) => s + (x.progress.pct || 0), 0) / items.length;
  const paused = items.every((x) => x.progress.paused);
  return (
    <div className="dl-wrap" ref={ref}>
      <button className="dl-pill glass" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Téléchargements">
        <span className="dl-ring" style={{ '--p': `${avg * 3.6}deg` }}><Icon name={paused ? 'pause' : 'download'} size={13} /></span>
        {items.length > 1 ? `${items.length} téléchargements` : items[0].progress.total || !items[0].progress.bytes ? `${Math.round(avg)} %` : `${(items[0].progress.bytes / 1024 ** 3).toFixed(1).replace('.', ',')} Go`}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="dl-menu glass" initial={{ opacity: 0, y: -8, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22 }}>
            <span className="g-label">Téléchargements</span>
            {items.map(({ game, progress }) => (
              <div key={game.key} className="dl-item">
                <button className="dl-thumb" onClick={() => { setOpen(false); onOpen(game); }} aria-label={game.title}><GameArt game={game} kind="cover" fontSize={7} /></button>
                <div className="dl-body">
                  <b>{game.title}{progress.update && <small className="muted"> · mise à jour</small>}</b>
                  <DownloadBar progress={progress} />
                  {progress.note && <small className="muted">{progress.note}</small>}
                </div>
                <div className="dl-ctl"><DownloadControls progress={progress} onPause={(on) => onPause(on, game)} onCancel={() => onCancel(game)} /></div>
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
