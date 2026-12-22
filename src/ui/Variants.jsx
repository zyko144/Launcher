import { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Icon } from './Icons.jsx';
import { platformName } from '../format.js';

// Jeu présent sur plusieurs boutiques : choisir laquelle le lance (et donc quel compte est utilisé).
export function Variants({ game, onPrefer }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [open]);
  if (!game.variants || game.variants.length < 2) return null;
  return (
    <div className="var-wrap" ref={ref}>
      <button className="var-pill glass" onClick={() => setOpen(!open)} aria-expanded={open}>
        via {platformName(game.platform)}<Icon name="down" size={14} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="var-menu glass" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} transition={{ duration: 0.18 }}>
            <span className="g-label">Lancer avec</span>
            {game.variants.map((v) => (
              <button key={v.key} className={`menu-item ${v.key === game.key ? 'on' : ''}`} onClick={() => { setOpen(false); if (v.key !== game.key) onPrefer(game, v.key); }}>
                {platformName(v.platform)}{v.label ? ` · ${v.label}` : ''}
                <small>{v.account ? `${v.account} · ` : ''}{v.installed ? 'installé' : 'non installé'}</small>
                {v.key === game.key && <Icon name="check" size={15} />}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
