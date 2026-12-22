import { BrandLogo, COLORS } from './PlatformIcon.jsx';
import { PLATFORMS, platformName } from '../format.js';
import robloxLogo from '../assets/roblox.png';
import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence, useMotionValue } from 'framer-motion';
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
  { id: 'roblox', img: robloxLogo, label: 'Roblox' },
  { id: 'store', icon: 'store', label: 'Magasin' },
  { id: 'friends', icon: 'users', label: 'Amis' },
  { id: 'stats', icon: 'stats', label: 'Statistiques' },
];

// Barre de gauche. Clic simple, ou appui maintenu puis glisser : la pastille blanche suit le doigt et on va sur
// l'onglet en relâchant.
// Boutiques où on a des jeux : leurs logos se déplient sous « Bibliothèque » au survol, et restent ouverts sur sa page.
// Un clic ouvre la bibliothèque, déjà triée sur cette boutique.
const shopsOf = (games) => Object.keys(PLATFORMS).filter((p) => games.some((g) => g.platform === p || (g.alsoOn || []).includes(p)));
function Shops({ list, current, onPick, size, max }) {
  return (
    <motion.div className="rail-shops" onPointerDown={(e) => e.stopPropagation()}
      initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}>
      <div style={{ '--shop': `${size}px`, maxHeight: max }}>{list.map((p) => <button key={p} className={current === p ? 'on' : ''} aria-label={`Jeux ${platformName(p)}`} style={{ '--neon': COLORS[p] }} onClick={() => onPick(p)}><BrandLogo platform={p} size={19} /></button>)}</div>
    </motion.div>
  );
}

export function Rail({ page, go, games = [], filter, onPlatform }) {
  const [menu, setMenu] = useState(false);
  const [drag, setDrag] = useState(false);
  const menuTimer = useRef(null);
  const hover = (on) => { clearTimeout(menuTimer.current); menuTimer.current = setTimeout(() => setMenu(on), on ? 140 : 240); };
  const shops = shopsOf(games);
  const stay = page === 'library'; // sur la page Bibliothèque, le menu reste déplié
  const open = (menu || stay) && !drag && shops.length > 0;
  // 371 = hauteur de la barre repliée. Au simple survol elle ne bouge pas (sinon « Bibliothèque » partirait sous la
  // souris) : les logos se serrent. Sur la page Bibliothèque, elle remonte s'il manque de la place.
  const vh = window.innerHeight, base = Math.max(0, (vh - 371) / 2);
  const room = vh - base - 371 - 12, most = stay ? room + Math.max(0, base - 84) : room;
  const size = Math.max(24, Math.min(34, Math.floor((most - 14) / shops.length) - 2));
  const lift = open && stay ? Math.min(Math.max(0, shops.length * (size + 2) + 14 - room), Math.max(0, base - 84)) : 0;
  const closeMenu = () => { clearTimeout(menuTimer.current); setMenu(false); };
  useEffect(() => () => clearTimeout(menuTimer.current), []);
  useEffect(() => {
    if (!menu) return undefined;
    const h = (e) => { if (e.key === 'Escape') closeMenu(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [menu]);
  const active = page === 'game' ? 'library' : page === 'storegame' ? 'store' : page;
  const items = [...NAV, { id: 'settings', icon: 'settings', label: 'Réglages' }];
  const navRef = useRef(null);
  const btnRefs = useRef({});
  const press = useRef(null); // { startY, timer, pointerId }
  const dragged = useRef(false);
  const justDragged = useRef(false); // après un glissé, la pastille se pose sans repartir de l'ancien onglet
  const [over, setOver] = useState(null);
  const y = useMotionValue(0);

  const centers = () => {
    const nav = navRef.current; if (!nav) return [];
    const top = nav.getBoundingClientRect().top;
    return items.map((n) => { const el = btnRefs.current[n.id]; if (!el) return null; const r = el.getBoundingClientRect(); return { id: n.id, c: r.top - top + r.height / 2 }; }).filter(Boolean);
  };
  const nearest = (yy) => centers().reduce((best, it) => (!best || Math.abs(it.c - yy) < Math.abs(best.c - yy) ? it : best), null);
  const localY = (e) => e.clientY - navRef.current.getBoundingClientRect().top;

  const start = (e) => {
    if (e.button !== 0 || !navRef.current) return;
    justDragged.current = false;
    const yy = localY(e);
    press.current = { startY: yy, pointerId: e.pointerId };
    dragged.current = false;
    press.current.timer = setTimeout(() => begin(yy), 120);
  };
  const begin = (yy) => {
    if (!press.current || drag) return;
    try { navRef.current.setPointerCapture(press.current.pointerId); } catch {}
    const n = nearest(yy);
    const cs = centers();
    y.jump(cs.length ? Math.min(Math.max(yy, cs[0].c), cs[cs.length - 1].c) : yy);
    dragged.current = true;
    justDragged.current = true;
    closeMenu();
    setDrag(true); setOver(n && n.id);
  };
  const moveTo = (e) => {
    if (!press.current) return;
    const yy = localY(e);
    if (!dragged.current) { if (Math.abs(yy - press.current.startY) > 4) { clearTimeout(press.current.timer); begin(yy); } return; }
    const cs = centers(); if (!cs.length) return;
    // La pastille reste dans la barre : bloquée pile sur le premier et le dernier onglet.
    const clamped = Math.min(Math.max(yy, cs[0].c), cs[cs.length - 1].c);
    y.set(clamped);
    const n = nearest(clamped); if (n && n.id !== over) setOver(n.id);
  };
  const end = () => {
    if (!press.current) return;
    clearTimeout(press.current.timer);
    press.current = null;
    if (!dragged.current) return;
    const n = nearest(y.get());
    // Tout de suite : la page s'ouvre et la pastille se pose sur l'onglet, sans attendre.
    setDrag(false); setOver(null);
    if (n && n.id !== active) go(n.id);
    setTimeout(() => { justDragged.current = false; }, 60);
  };
  const cancel = () => { if (press.current) clearTimeout(press.current.timer); press.current = null; if (dragged.current) { setDrag(false); setOver(null); } };

  const btn = (n) => (
    <button key={n.id} ref={(el) => { btnRefs.current[n.id] = el; }}
      className={`rail-btn ${active === n.id && !drag ? 'active' : ''} ${drag && over === n.id ? 'over' : ''}`}
      onClick={(e) => { if (dragged.current) { e.preventDefault(); dragged.current = false; return; } closeMenu(); go(n.id); }}
      {...(n.id === 'library' ? { onMouseEnter: () => { if (!press.current) hover(true); }, 'aria-expanded': open } : {})}
      aria-label={n.label} aria-current={active === n.id ? 'page' : undefined}>
      {active === n.id && <motion.span layoutId="rail-pill" className="rail-pill" animate={{ opacity: drag ? 0 : 1 }} transition={justDragged.current ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34, opacity: { duration: 0 } }} />}
      {n.img ? <img className="rail-img" src={n.img} alt="" /> : <Icon name={n.icon} />}
      {!drag && <span className="tip">{n.label}</span>}
    </button>
  );
  return (
    <nav ref={navRef} className={`rail glass ${drag ? 'dragging' : ''}`} aria-label="Navigation" style={{ marginTop: -lift }}
      onMouseEnter={() => { if (menu) hover(true); }} onMouseLeave={() => hover(false)}
      onPointerDown={start} onPointerMove={moveTo} onPointerUp={end} onPointerCancel={cancel} onLostPointerCapture={end}>
      <AnimatePresence>
        {drag && (
          <motion.span className="rail-drop" style={{ y }} initial={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0 } }} />
        )}
      </AnimatePresence>
      {NAV.map((n) => (n.id !== 'library' ? btn(n) : [btn(n), (
        <AnimatePresence key="shops" initial={false}>
          {open && <Shops key="shops" list={shops} current={page === 'library' ? filter : null} size={size} max={most - 6} onPick={(p) => { closeMenu(); onPlatform(p); }} />}
        </AnimatePresence>
      )]))}
      <span className="rail-sep" />
      {btn(items[items.length - 1])}
      {drag && over && <span className="rail-label" style={{ top: (centers().find((c) => c.id === over) || {}).c }}>{items.find((i) => i.id === over).label}</span>}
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
