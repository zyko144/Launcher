import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Icon } from './Icons.jsx';
import { api } from '../api.js';

// Guide de démarrage : ce qui est prêt, et un bouton pour régler le reste en un clic.
export function Guide({ signedIn, onLogin, onSteam, onSettings, onClose }) {
  const [st, setSt] = useState(null);
  const load = () => Promise.all([api.steamStatus().catch(() => null), api.epicStatus().catch(() => null), api.getSettings().catch(() => ({}))])
    .then(([steam, epic, s]) => setSt({ steam, epic, s }));
  useEffect(() => { load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, []);
  const s = st ? st.s : {};
  const steps = st ? [
    { done: signedIn, title: 'Ton compte Pulse', text: 'Pour retrouver tes heures, tes sauvegardes et tes amis Pulse sur tous tes PC.', action: 'Se connecter', run: onLogin },
    { done: !!(st.steam && st.steam.accounts && st.steam.accounts.length), title: 'Relier Steam', text: 'Tes jeux Steam et ton temps de jeu arrivent dans Pulse.', action: 'Relier Steam', run: onSteam },
    { done: !!(st.epic && st.epic.account), title: 'Connecter Epic Games', text: 'Pulse installe et lance tes jeux Epic sans le launcher Epic.', action: 'Connecter', run: () => onSettings('stores') },
    { done: (s.steamcmdAccounts || []).some((a) => a.ready), title: 'Téléchargeur Steam', text: 'Tes jeux Steam s’installent et se mettent à jour sans ouvrir Steam.', action: 'Connecter', run: () => onSettings('play') },
    { done: !!s.autostart && !!s.forceFront, title: 'Pulse au démarrage', text: 'Pulse s’ouvre avec ton PC ; Steam et Epic restent en arrière-plan.', action: 'Activer', run: async () => { await api.setSettings({ autostart: true, forceFront: true }); load(); } },
  ] : [];
  const left = steps.filter((x) => !x.done).length;
  return (
    <motion.div className="modal-wrap" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <motion.div className="modal glass" role="dialog" aria-label="Guide de démarrage" initial={{ y: 20, scale: 0.97, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} exit={{ y: 10, opacity: 0 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}>
        <div>
          <span className="g-label" style={{ margin: 0 }}>Guide de démarrage</span>
          <h2 style={{ margin: '4px 0 6px', font: '700 26px/1.1 var(--display)' }}>{!st ? 'Bienvenue dans Pulse' : left ? `Encore ${left} étape${left > 1 ? 's' : ''}` : 'Tout est prêt ✓'}</h2>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>Chaque étape prend moins d’une minute. Tu peux revenir ici depuis Réglages.</p>
        </div>
        {!st && <div className="g-skel" style={{ height: 200 }}><span className="shimmer" /></div>}
        {steps.map((x, i) => (
          <div key={x.title} className="row-between" style={{ gap: 14, padding: '10px 0', borderTop: i ? '1px solid var(--line)' : 0 }}>
            <span style={{ width: 28, height: 28, borderRadius: 99, flexShrink: 0, display: 'grid', placeItems: 'center', background: x.done ? 'rgba(80,200,120,0.25)' : 'rgba(255,255,255,0.08)' }}>{x.done ? <Icon name="check" size={14} stroke={2.6} /> : i + 1}</span>
            <div style={{ flex: 1 }}><b>{x.title}</b><p className="muted" style={{ margin: '2px 0 0', fontSize: 12.5 }}>{x.text}</p></div>
            {x.done ? <span className="muted" style={{ fontSize: 12 }}>Prêt</span> : <button className="btn-ghost small" onClick={x.run}>{x.action}</button>}
          </div>
        ))}
        <div className="modal-actions"><button className="btn-play" style={{ height: 44 }} onClick={onClose}>{left ? 'Plus tard' : 'C’est parti'}</button></div>
      </motion.div>
    </motion.div>
  );
}
