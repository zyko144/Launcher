import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Icon } from './Icons.jsx';
import { HoldButton } from './HoldButton.jsx';
import { platformName } from '../format.js';

// Clic droit : menu de Pulse sur un jeu (et plus de menu du navigateur nulle part).
export function GameMenu({ byKey, onPlay, onInstall, onFavorite, onOpen, onPrefer, onFolder, onCancel, onVerify, onUninstall, progress }) {
  const [menu, setMenu] = useState(null);
  useEffect(() => {
    const ctx = (e) => {
      const t = e.target;
      if (t.closest && t.closest('input, textarea, [contenteditable="true"]')) return;
      e.preventDefault();
      const el = t.closest && t.closest('[data-game]');
      const g = el && byKey.get(el.getAttribute('data-game'));
      if (!g) { setMenu(null); return; }
      const x = Math.min(e.clientX, window.innerWidth - 250), y = Math.min(e.clientY, window.innerHeight - 320);
      setMenu({ g, x, y });
    };
    const close = (e) => { if (!(e.target.closest && e.target.closest('.ctx-menu'))) setMenu(null); };
    const esc = (e) => { if (e.key === 'Escape') setMenu(null); };
    window.addEventListener('contextmenu', ctx);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    window.addEventListener('blur', () => setMenu(null));
    return () => { window.removeEventListener('contextmenu', ctx); window.removeEventListener('mousedown', close); window.removeEventListener('keydown', esc); };
  }, [byKey]);
  const g = menu && (byKey.get(menu.g.key) || menu.g);
  const run = (fn) => () => { setMenu(null); fn(); };
  const dl = g && progress[g.key] && !progress[g.key].done;
  return (
    <AnimatePresence>
      {menu && g && (
        <motion.div className="ctx-menu glass" style={{ left: menu.x, top: menu.y }} initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }} role="menu">
          <span className="g-label">{g.title}</span>
          {g.installed && <button className="menu-item" onClick={run(() => onPlay(g))}><Icon name="play" size={15} />Jouer</button>}
          {!g.installed && !dl && g.canInstall && g.owned !== false && <button className="menu-item" onClick={run(() => onInstall(g))}><Icon name="download" size={15} />Installer</button>}
          {dl && <button className="menu-item" onClick={run(() => onCancel(g))}><Icon name="close" size={15} />Arrêter le téléchargement</button>}
          <button className="menu-item" onClick={run(() => onFavorite(g))}><Icon name={g.favorite ? 'starFill' : 'star'} size={15} />{g.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}</button>
          <button className="menu-item" onClick={run(() => onOpen(g))}><Icon name="info" size={15} />Voir la fiche</button>
          {g.installed && g.installDir && <button className="menu-item" onClick={run(() => onFolder(g))}><Icon name="folder" size={15} />Ouvrir le dossier</button>}
          {(g.installed || g.installDir) && !dl && (g.platform === 'epic' || g.platform === 'steam') && <button className="menu-item" onClick={run(() => onVerify(g))}><Icon name="shield" size={15} />Vérifier les fichiers</button>}
          {(g.installed || g.installDir) && !dl && (g.platform === 'epic' || g.platform === 'steam') && <HoldButton className="menu-item danger" onConfirm={run(() => onUninstall(g, true))}><Icon name="trash" size={15} />Désinstaller</HoldButton>}
          {g.variants && g.variants.length > 1 && <>
            <span className="g-label">Lancer avec</span>
            {g.variants.map((v) => (
              <button key={v.key} className={`menu-item ${v.key === g.key ? 'on' : ''}`} onClick={run(() => { if (v.key !== g.key) onPrefer(g, v.key); })}>
                {platformName(v.platform)}{v.label ? ` · ${v.label}` : ''}<small>{v.installed ? 'installé' : 'non installé'}</small>{v.key === g.key && <Icon name="check" size={14} />}
              </button>
            ))}
          </>}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
