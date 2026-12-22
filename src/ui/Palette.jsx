import { useState, useMemo, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { Icon } from './Icons.jsx';
import { GameArt } from './GameArt.jsx';
import { platformName, playtime } from '../format.js';
import robloxLogo from '../assets/roblox.png';
import { api } from '../api.js';
import { smartFilter, smartStore } from '../search.js';

const PAGES = [['home', 'Accueil', 'home'], ['library', 'Bibliothèque', 'grid'], ['roblox', 'Roblox', 'roblox'], ['store', 'Magasin', 'store'], ['friends', 'Amis', 'users'], ['stats', 'Statistiques', 'stats'], ['settings', 'Réglages', 'settings']].map(([id, label, icon]) => ({ id, label, icon }));
const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Ctrl+K : chercher un jeu ou une page. Entrée ouvre, Ctrl+Entrée lance.
export function Palette({ games, onClose, onOpenGame, onPlay, go, onStore, onRoblox, initial = '' }) {
  const [store, setStore] = useState([]);
  const [rbx, setRbx] = useState([]);
  const [q, setQ] = useState(initial);
  const [sel, setSel] = useState(0);
  const input = useRef(null);
  useEffect(() => { input.current && input.current.focus(); }, []);
  const items = useMemo(() => {
    const t = fold(q.trim());
    const gs = smartFilter(games, q, (g) => g.title, true).slice(0, t ? 7 : 5);
    const pages = PAGES.filter((p) => !t || fold(p.label).includes(t));
    const mineIds = new Set(gs.map((g) => g.key));
    const st = store.filter((s) => !mineIds.has(`steam:${s.appId}`));
    return [...gs.map((g) => ({ type: 'game', g })), ...st.map((s) => ({ type: 'store', s })), ...rbx.filter((r) => !mineIds.has(`roblox:${r.universeId}`)).map((r) => ({ type: 'roblox', r })), ...pages.map((p) => ({ type: 'page', p }))];
  }, [q, games, store, rbx]);
  useEffect(() => setSel(0), [q]);
  // Tout le magasin Steam, en plus de la bibliothèque.
  useEffect(() => {
    if (!api.storeSearch || q.trim().length < 2) { setStore([]); return; }
    let alive = true;
    const t = setTimeout(() => smartStore(q.trim()).then((r) => { if (alive) setStore(r.slice(0, 6)); }).catch(() => { if (alive) setStore([]); }), 280);
    return () => { alive = false; clearTimeout(t); };
  }, [q]);
  // Jeux Roblox, sauf ceux déjà joués (ils sont dans la bibliothèque).
  useEffect(() => {
    if (!api.robloxGames || q.trim().length < 3) { setRbx([]); return; }
    let alive = true;
    const t = setTimeout(() => api.robloxGames(q.trim()).then((r) => { if (alive) setRbx(smartFilter(r || [], q, (g) => g.name, true).slice(0, 4)); }).catch(() => { if (alive) setRbx([]); }), 350);
    return () => { alive = false; clearTimeout(t); };
  }, [q]);
  const run = (it, play) => {
    if (!it) return;
    onClose();
    if (it.type === 'game') (play && it.g.installed ? onPlay(it.g) : onOpenGame(it.g));
    else if (it.type === 'store') onStore(it.s);
    else if (it.type === 'roblox') onRoblox(it.r);
    else go(it.p.id);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') onClose();
    else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === 'Enter') run(items[sel], e.ctrlKey);
  };
  let lastType = null;
  return (
    <motion.div className="palette-wrap" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <motion.div className="palette glass" role="dialog" aria-label="Recherche" initial={{ y: -14, scale: 0.97, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} exit={{ y: -10, scale: 0.98, opacity: 0 }} transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}>
        <div className="palette-input">
          <Icon name="search" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Chercher un jeu, une page…" aria-label="Recherche" />
          <span className="kbd">Échap</span>
        </div>
        <div className="palette-list">
          {items.length === 0 && <div className="empty" style={{ padding: 30 }}>Aucun résultat</div>}
          {items.map((it, i) => {
            const head = it.type !== lastType ? <div className="p-sec">{it.type === 'game' ? 'Ma bibliothèque' : it.type === 'store' ? 'Magasin Steam' : it.type === 'roblox' ? 'Roblox' : 'Pages'}</div> : null;
            lastType = it.type;
            return (
              <div key={it.type === 'game' ? it.g.key : it.type === 'store' ? `s${it.s.appId}` : it.type === 'roblox' ? `r${it.r.universeId}` : it.p.id}>
                {head}
                <div className={`p-item ${i === sel ? 'on' : ''}`} onMouseEnter={() => setSel(i)} onClick={() => run(it)}>
                  {it.type === 'game' ? <div className="p-thumb"><GameArt game={it.g} kind="cover" fontSize={7} /></div>
                    : it.type === 'store' ? <div className="p-thumb wide">{it.s.image && <img src={it.s.image} alt="" />}</div>
                    : it.type === 'roblox' ? <div className="p-thumb wide">{it.r.image && <img src={it.r.image} alt="" />}</div>
                    : <div className="p-icon">{it.p.id === 'roblox' ? <img className="p-rbx" src={robloxLogo} alt="" /> : <Icon name={it.p.icon} size={17} />}</div>}
                  <div>
                    <b>{it.type === 'game' ? it.g.title : it.type === 'store' ? it.s.name : it.type === 'roblox' ? it.r.name : it.p.label}</b>
                    {it.type === 'game' && <small>{platformName(it.g.platform)} · {it.g.installed ? playtime(it.g.playtime) : 'non installé'}</small>}
                    {it.type === 'store' && <small>Magasin Steam · {it.s.price || 'bientôt'}</small>}
                    {it.type === 'roblox' && <small>Roblox · {(it.r.players || 0).toLocaleString('fr-FR')} en jeu</small>}
                  </div>
                  {i === sel && <span className="p-hint">{it.type === 'game' && it.g.installed ? 'Entrée ouvrir · Ctrl+Entrée jouer' : 'Entrée'}</span>}
                </div>
              </div>
            );
          })}
        </div>
      </motion.div>
    </motion.div>
  );
}
