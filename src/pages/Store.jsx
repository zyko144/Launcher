import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Icon } from '../ui/Icons.jsx';
import { api } from '../api.js';
import { simpleError } from '../errors.js';

const ease = [0.22, 1, 0.36, 1];

// Rayon qui défile de côté (flèches, glisser, ou Maj + molette).
function Strip({ children }) {
  const ref = useRef(null);
  const [edge, setEdge] = useState({ l: true, r: false });
  const upd = () => { const el = ref.current; if (el) setEdge({ l: el.scrollLeft < 8, r: el.scrollLeft + el.clientWidth > el.scrollWidth - 8 }); };
  useEffect(() => { upd(); }, [children]);
  const go = (dir) => { const el = ref.current; if (el) el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: 'smooth' }); };
  return (
    <div className="s-strip-wrap">
      {!edge.l && <button className="s-arrow l glass" onClick={() => go(-1)} aria-label="Précédents"><Icon name="back" size={18} /></button>}
      <div className="s-strip" ref={ref} onScroll={upd}>{children}</div>
      {!edge.r && <button className="s-arrow r glass" onClick={() => go(1)} aria-label="Suivants"><Icon name="back" size={18} /></button>}
    </div>
  );
}

// Magasin : tout le catalogue Steam (meilleures ventes, nouveautés, promos, à venir) + recherche.
export function Store({ games, openStoreGame }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  const timer = useRef(null);
  const owned = new Map(games.filter((g) => g.platform === 'steam').map((g) => [g.key.split(':')[1], g]));
  useEffect(() => { api.storeFeatured().then(setRows).catch((e) => setErr(simpleError(e))); }, []);
  useEffect(() => {
    clearTimeout(timer.current);
    if (q.trim().length < 2) { setResults(null); return; }
    timer.current = setTimeout(() => { api.storeSearch(q.trim()).then(setResults).catch((e) => setErr(simpleError(e))); }, 300);
  }, [q]);

  const card = (it, i) => {
    const mine = owned.get(it.appId);
    return (
      <motion.button key={it.appId} className="s-card" onClick={() => openStoreGame(it)} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay: Math.min(i, 10) * 0.03, ease }}>
        <div className="s-img">{it.image ? <img src={it.image} alt="" loading="lazy" /> : <div className="s-noimg">{it.name}</div>}</div>
        <div className="s-info">
          <b>{it.name}</b>
          <span>{mine ? (mine.installed ? 'Installé' : 'Dans ta bibliothèque') : it.release ? `Sortie : ${it.release}` : it.price || ''}{it.discount && !mine ? <em>-{it.discount} %</em> : null}</span>
        </div>
      </motion.button>
    );
  };

  return (
    <div className="page-scroll">
      <div className="lib-head">
        <h1>Magasin</h1>
        <div className="lib-tools">
          <label className="field big"><Icon name="search" size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher n'importe quel jeu Steam…" aria-label="Chercher dans le magasin" /></label>
        </div>
      </div>
      {err && <div className="fail"><Icon name="info" size={16} />{err}</div>}
      {results ? (
        <div className="s-grid">{results.length ? results.map(card) : <div className="empty">Aucun jeu trouvé.</div>}</div>
      ) : !rows ? <div className="g-skel"><span className="shimmer" /></div> : rows.map((r) => (
        <section key={r.label} className="s-row">
          <h2>{r.label}</h2>
          <Strip>{r.items.map(card)}</Strip>
        </section>
      ))}
    </div>
  );
}
