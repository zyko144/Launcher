import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Icon } from './Icons.jsx';
import { LogoMark } from './Logo.jsx';
import { api } from '../api.js';
import { FriendAvatar } from '../pages/Friends.jsx';

export function Avatar({ profile, size = 36 }) {
  const name = (profile && profile.username) || 'Invité';
  const hue = profile ? profile.avatar_hue : 225;
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.42, overflow: 'hidden', background: `linear-gradient(140deg, hsl(${hue} 70% 58%), hsl(${(hue + 40) % 360} 60% 22%))` }}>
      {profile && profile.avatar_url ? <img src={profile.avatar_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : profile ? name.slice(0, 1).toUpperCase() : <Icon name="user" size={size * 0.5} />}
    </span>
  );
}

export function TopBar({ profile, email, onSearch, onLogout, onLogin, onSettings, syncing, solid, update, downloads, friends, onFriends }) {
  const online = (friends || []).filter((f) => f.state !== 'offline').sort((a, b) => (a.state === 'ingame' ? -1 : 0) - (b.state === 'ingame' ? -1 : 0));
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [open]);
  return (
    <header className={`topbar ${solid ? 'solid' : ''}`} data-tauri-drag-region>
      <div className="brand" data-tauri-drag-region><LogoMark size={30} /></div>
      <button className="search-pill glass" onClick={onSearch} aria-label="Rechercher (Ctrl+K)">
        <Icon name="search" size={16} />
        <span>Rechercher un jeu</span>
        <span className="kbd">Ctrl K</span>
      </button>
      <div className="top-right" ref={ref}>
        {downloads}
        {update && (
          <motion.button className="update-pill" onClick={update.onClick} disabled={update.busy} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }}>
            <Icon name={update.busy ? 'loader' : 'download'} size={15} className={update.busy ? 'spin' : ''} />{update.busy ? 'Mise à jour…' : 'Mise à jour'}
          </motion.button>
        )}
        {friends && (
          <button className="friends-pill glass" onClick={onFriends} aria-label="Amis">
            <span className="f-stack">{online.slice(0, 4).map((f) => <FriendAvatar key={f.steamId} f={f} size={26} />)}</span>
            <Icon name="users" size={16} />
            <b>{online.length}</b>
          </button>
        )}
        <button className="avatar-btn" onClick={() => setOpen((o) => !o)} aria-label="Mon compte" aria-expanded={open}>
          <Avatar profile={profile} size={38} />
        </button>
        <div className="winctl">
          <button aria-label="Réduire" onClick={() => api.win('min')}><Icon name="min" size={16} /></button>
          <button aria-label="Agrandir" onClick={() => api.win('max')}><Icon name="max" size={13} /></button>
          <button className="close" aria-label="Fermer" onClick={() => api.win('close')}><Icon name="close" size={15} /></button>
        </div>
        <AnimatePresence>
          {open && (
            <motion.div className="menu glass" initial={{ opacity: 0, y: -8, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}>
              <div className="menu-head">
                <Avatar profile={profile} size={42} />
                <div style={{ minWidth: 0 }}>
                  <b style={{ display: 'block' }}>{profile ? profile.username : 'Invité'}</b>
                  <small style={{ color: 'var(--faint)', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {profile ? (syncing ? 'Synchronisation…' : email || 'Connecté') : 'Hors ligne · non synchronisé'}
                  </small>
                </div>
              </div>
              <button className="menu-item" onClick={() => { setOpen(false); onSettings(); }}><Icon name="settings" size={17} />Réglages</button>
              {profile
                ? <button className="menu-item" onClick={() => { setOpen(false); onLogout(); }}><Icon name="logout" size={17} />Se déconnecter</button>
                : <button className="menu-item" onClick={() => { setOpen(false); onLogin(); }}><Icon name="user" size={17} />Se connecter</button>}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </header>
  );
}

const NAV = [
  { id: 'home', icon: 'home', label: 'Accueil' },
  { id: 'library', icon: 'grid', label: 'Bibliothèque' },
  { id: 'store', icon: 'store', label: 'Magasin' },
  { id: 'friends', icon: 'users', label: 'Amis' },
  { id: 'stats', icon: 'stats', label: 'Statistiques' },
];

export function Rail({ page, go }) {
  const active = page === 'game' ? 'library' : page === 'storegame' ? 'store' : page;
  const btn = (n) => (
    <button key={n.id} className={`rail-btn ${active === n.id ? 'active' : ''}`} onClick={() => go(n.id)} aria-label={n.label} aria-current={active === n.id ? 'page' : undefined}>
      {active === n.id && <motion.span layoutId="rail-pill" className="rail-pill" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
      <Icon name={n.icon} />
      <span className="tip">{n.label}</span>
    </button>
  );
  return (
    <nav className="rail glass" aria-label="Navigation">
      {NAV.map(btn)}
      <span className="rail-sep" />
      {btn({ id: 'settings', icon: 'settings', label: 'Réglages' })}
    </nav>
  );
}

export function PlayButton({ game, state, progress, onPlay, onInstall, onBuy }) {
  if (progress && !progress.done) {
    const pct = Math.round(progress.pct || 0);
    return (
      <button className="btn-play installing" disabled>
        <span className="fill" style={{ width: `${Math.max(4, pct)}%` }} />
        <Icon name="download" size={16} /><span>{pct > 0 ? `${pct} %${progress.speed > 0 ? ` · ${(progress.speed / 1024 ** 2).toFixed(1).replace('.', ',')} Mo/s` : ''}` : progress.bytes > 0 ? `${(progress.bytes / 1024 ** 3).toFixed(1).replace('.', ',')} Go${progress.speed > 0 ? ` · ${(progress.speed / 1024 ** 2).toFixed(0)} Mo/s` : ''}` : 'Préparation…'}</span>
      </button>
    );
  }
  // Lancement ou partie en cours : un bouton pour arrêter tout de suite (lancement qui traîne, jeu bloqué).
  const stop = (e) => { e.stopPropagation(); api.gameStop(game.key).catch(() => {}); };
  if (state === 'launching') return <span className="row" style={{ gap: 8 }}><button className="btn-play" disabled><Icon name="loader" size={16} className="spin" />Lancement…</button><button className="btn-round glass" title="Annuler le lancement" aria-label="Annuler le lancement" onClick={stop}><Icon name="close" size={16} /></button></span>;
  if (state === 'running') return <span className="row" style={{ gap: 8 }}><button className="btn-play" disabled><Icon name="check" size={16} />En jeu</button><button className="btn-round glass" title="Fermer le jeu" aria-label="Fermer le jeu" onClick={stop}><Icon name="close" size={16} /></button></span>;
  if (!game.installed && game.installing) return <button className="btn-play" disabled><Icon name="loader" size={16} className="spin" />Installation…</button>;
  if (!game.installed && game.owned === false) return <button className="btn-play buy" onClick={onBuy}><Icon name="cart" size={17} />Acheter</button>;
  if (!game.installed) return <button className="btn-play" onClick={onInstall} disabled={!game.canInstall}><Icon name="download" size={17} />Installer</button>;
  return <button className="btn-play" onClick={onPlay}><Icon name="play" size={15} />Jouer</button>;
}
