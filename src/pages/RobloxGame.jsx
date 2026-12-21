import { useEffect, useRef, useState } from 'react';
import { motion, useScroll, useTransform, useMotionValueEvent } from 'framer-motion';
import { Icon } from '../ui/Icons.jsx';
import { api } from '../api.js';
import { playtime } from '../format.js';
import { simpleError } from '../errors.js';

const ease = [0.22, 1, 0.36, 1];
// Un nombre que Roblox n'a pas donné n'est pas affiché (jamais un faux zéro).
const num = (n) => (n == null ? null : n.toLocaleString('fr-FR', { notation: n >= 1e5 ? 'compact' : 'standard', maximumFractionDigits: 1 }));
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : null);

// Fiche d'un jeu Roblox : image en grand et bouton Jouer, puis description, avis et chiffres en défilant.
export function RobloxGame({ item, mine, state, dim, back, flash, onFavorite }) {
  const ref = useRef(null);
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [prog, setProg] = useState(null);
  const [starting, setStarting] = useState(false);
  const { scrollY } = useScroll({ container: ref });
  const vh = window.innerHeight;
  const pos = useTransform(scrollY, [0, vh * 0.65], [0, 1], { clamp: true });
  const opacity = useTransform(pos, [0, 0.6], [1, 0]);
  const y = useTransform(pos, [0, 1], [0, -120]);
  useMotionValueEvent(pos, 'change', (v) => dim && dim.set(v * 0.9));
  useEffect(() => {
    let alive = true;
    if (dim) dim.set(0);
    api.robloxDetail(item.universeId).then((r) => { if (alive) setD(r); }).catch((e) => { if (alive) setErr(simpleError(e)); });
    return () => { alive = false; };
  }, [item.universeId]);
  useEffect(() => api.onRobloxProgress((p) => setProg(p.done ? null : p)), []);

  const play = async () => {
    setStarting(true);
    try { await api.robloxPlay(item.placeId); flash(`${item.name} démarre…`); } catch (e) { flash(simpleError(e)); }
    finally { setTimeout(() => setStarting(false), 2500); }
  };

  const g = d || item;
  const votes = d && d.likes != null && d.dislikes != null ? d.likes + d.dislikes : 0;
  const pct = votes ? Math.round((d.likes / votes) * 100) : null;
  const facts = d ? [['En jeu', num(d.players)], ['Visites', num(d.visits)], ['Favoris', num(d.favorites)], ['Joueurs par serveur', num(d.maxPlayers)], ['Genre', d.genre], ['Créateur', d.creator], ['Mis à jour', day(d.updated)], ['Créé le', day(d.created)]].filter(([, v]) => v) : [];

  return (
    <div className="gpage" ref={ref}>
      <button className="btn-ghost glass back" onClick={back}><Icon name="back" size={16} />Retour</button>
      <motion.section className="g-hero" style={{ opacity, y }}>
        <div className="g-hero-in">
          <div className="eyebrow">Roblox{g.creator ? ` · ${g.creator}` : ''}</div>
          <h1 className="hero-title long rbx-name">{g.name}</h1>
          <div className="hero-meta">
            {mine && mine.playtime > 0 && <span className="chip"><b>{playtime(mine.playtime)}</b>de jeu</span>}
            {g.players != null && <span className="chip"><i className="rbx-dot" style={{ margin: 0 }} /><b>{num(g.players)}</b>en jeu</span>}
            {pct != null && <span className="chip"><b>{pct} %</b>de likes</span>}
            {d && d.visits != null && <span className="chip"><b>{num(d.visits)}</b>visites</span>}
            {d && d.genre && <span className="chip">{d.genre}</span>}
            {d && d.price > 0 && <span className="chip">Payant · {num(d.price)} Robux</span>}
          </div>
          <div className="hero-actions">
            <button className="btn-play" onClick={play} disabled={starting || !!prog || state === 'running'}><Icon name={starting || prog ? 'loader' : state === 'running' ? 'check' : 'play'} size={15} className={starting || prog ? 'spin' : undefined} />{prog ? 'Préparation…' : starting ? 'Lancement…' : state === 'running' ? 'En jeu' : 'Jouer'}</button>
            {state === 'running' && <button className="btn-round glass" title="Fermer le jeu" aria-label="Fermer le jeu" onClick={() => api.gameStop(`roblox:${item.universeId}`)}><Icon name="close" size={16} /></button>}
            {mine && <button className={`btn-round glass ${mine.favorite ? 'on' : ''}`} onClick={() => onFavorite(mine)} aria-label={mine.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}><Icon name={mine.favorite ? 'starFill' : 'star'} /></button>}
          </div>
          {prog && <div className="rbx-dl">{prog.label}<div className="rbx-progress"><motion.i animate={{ width: `${prog.pct || 0}%` }} transition={{ duration: 0.4, ease }} /></div></div>}
        </div>
        <button className="scroll-hint" onClick={() => ref.current.scrollTo({ top: vh * 0.92, behavior: 'smooth' })}><Icon name="down" size={15} />Description et avis</button>
      </motion.section>
      <div className="g-wrap">
        {err && <div className="fail"><Icon name="info" size={16} />{err}</div>}
        {!d && !err && <div className="g-skel"><span className="shimmer" /></div>}
        {d && <>
          <motion.div className="g-grid" initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ duration: 0.6, ease }}>
            <section className="g-card">
              <span className="g-label">Description</span>
              <p className="rbx-desc">{(d.description || '').trim() || 'Le créateur n’a pas écrit de description.'}</p>
            </section>
            <section className="g-card">
              <span className="g-label">Avis et chiffres</span>
              <div className="g-facts2">
                {pct != null && <div className="rbx-likes">
                  <span>Avis des joueurs</span>
                  <div className="rbx-likebar"><i style={{ width: `${pct}%` }} /></div>
                  <b>{num(d.likes)} j’aime · {num(d.dislikes)} je n’aime pas</b>
                </div>}
                {facts.map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}
              </div>
            </section>
          </motion.div>
          {d.images.length > 1 && <section className="g-wp">
            <span className="g-label">Images</span>
            <div className="g-wp-row">{d.images.map((u, i) => <div key={i} className="g-wp-item rbx-shot"><img src={u} alt="" loading="lazy" referrerPolicy="no-referrer" /></div>)}</div>
          </section>}
        </>}
      </div>
    </div>
  );
}
