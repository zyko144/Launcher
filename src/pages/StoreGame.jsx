import { useEffect, useRef, useState } from 'react';
import { motion, useScroll, useTransform, useMotionValueEvent } from 'framer-motion';
import { Icon } from '../ui/Icons.jsx';
import { Stars } from './Game.jsx';
import { api } from '../api.js';

const ease = [0.22, 1, 0.36, 1];

// Fiche d'un jeu du magasin : affiche en grand, puis description et avis en faisant défiler.
export function StoreGame({ item, games, back, dim, onOpenGame, onInstall, onStarted, onError }) {
  const ref = useRef(null);
  const [d, setD] = useState(null);
  const { scrollY } = useScroll({ container: ref });
  const vh = window.innerHeight;
  const prog = useTransform(scrollY, [0, vh * 0.65], [0, 1], { clamp: true });
  const op = useTransform(prog, [0, 0.6], [1, 0]);
  const y = useTransform(prog, [0, 1], [0, -120]);
  useMotionValueEvent(prog, 'change', (v) => dim && dim.set(0.35 + v * 0.55));
  useEffect(() => { if (dim) dim.set(0.35); api.storeDetails(item.appId).then(setD).catch(() => setD({ found: false })); }, [item.appId]);
  const mine = games.find((g) => g.platform === 'steam' && g.key === `steam:${item.appId}`);
  const bg = (d && d.screenshots && d.screenshots[0]) || item.image;
  const price = (d && d.price) || item.price;
  const coming = d ? !!d.comingSoon : !!item.release;
  const free = !coming && /gratuit|free/i.test(price || '');
  const [getting, setGetting] = useState(false);
  const get = async () => {
    setGetting(true);
    try { const ok = await api.storeGetFree(item.appId, item.name); if (ok && onStarted) onStarted(item); } catch (e) { if (onError) onError(String((e && e.message) || e)); } finally { setGetting(false); }
  };
  return (
    <>
      {bg && <div className="sg-bg" style={{ backgroundImage: `url("${bg}")` }} />}
      <div className="gpage" ref={ref}>
        <button className="btn-ghost glass back" onClick={back}><Icon name="back" size={16} />Retour</button>
        <motion.section className="g-hero" style={{ opacity: op, y }}>
          <div className="g-hero-in">
            <div className="eyebrow">Magasin Steam{coming ? ' · bientôt disponible' : free ? ' · gratuit' : ''}</div>
            {(d && d.header) || item.image ? <img className="sg-header" src={(d && d.header) || item.image} alt={item.name} /> : <h1 className="hero-title long">{item.name}</h1>}
            <div className="hero-meta">
              {d && d.reviews && <span className="chip"><Stars pct={d.reviews.pct} size={13} /><b>{(d.reviews.pct / 20).toFixed(1).replace('.', ',')}</b>{d.reviews.total.toLocaleString('fr-FR')} avis</span>}
              {d && d.genres && d.genres.slice(0, 3).map((g) => <span key={g} className="chip">{g}</span>)}
              {d && d.release && <span className="chip">{d.release}</span>}
            </div>
            <div className="hero-actions">
              {mine ? (mine.installed
                ? <button className="btn-play" onClick={() => onOpenGame(mine)}><Icon name="play" size={15} />Voir dans ma bibliothèque</button>
                : <button className="btn-play" onClick={() => onInstall(mine)}><Icon name="download" size={17} />Installer</button>)
                : free
                  ? <button className="btn-play" disabled={getting} onClick={get}><Icon name="download" size={17} />{getting ? 'Ajout à ton compte…' : 'Obtenir et installer'}</button>
                  : <button className="btn-play buy" onClick={() => api.openExternal(`https://store.steampowered.com/app/${item.appId}`)}><Icon name="cart" size={17} />{coming ? 'Voir sur Steam' : `Acheter${price ? ` · ${price}` : ''}`}</button>}
            </div>
          </div>
          <button className="scroll-hint" onClick={() => ref.current.scrollTo({ top: vh * 0.92, behavior: 'smooth' })}><Icon name="down" size={15} />Description et avis</button>
        </motion.section>
        <div className="g-wrap">
          {!d ? <div className="g-skel"><span className="shimmer" /></div> : (
            <motion.section className="g-card" initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ duration: 0.6, ease }}>
              <span className="g-label">À propos</span>
              {d.short && <p className="lead">{d.short}</p>}
              {(d.about || []).slice(0, 12).map((t, i) => <p key={i}>{t}</p>)}
              {d.developers && <p style={{ color: 'var(--faint)' }}>{d.developers.join(', ')}{d.publishers && d.publishers.length ? ` · ${d.publishers.join(', ')}` : ''}</p>}
            </motion.section>
          )}
        </div>
      </div>
    </>
  );
}
