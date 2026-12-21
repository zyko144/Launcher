import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Icon } from '../ui/Icons.jsx';
import { api } from '../api.js';
import { smartStore } from '../search.js';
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

const PRIX = 'https://pulse-launcher.vercel.app/api/prix';
const eur = (v) => (v == null ? '' : v === 0 ? 'Gratuit' : v.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' }));

// Comparateur : prix actuel d'un jeu sur les boutiques fiables, le moins cher en premier.
function Compare() {
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const timer = useRef(null);
  const seq = useRef(0);
  useEffect(() => {
    clearTimeout(timer.current);
    const t = q.trim();
    if (t.length < 2) { setData(null); setErr(null); return; }
    timer.current = setTimeout(async () => {
      const n = ++seq.current;
      setBusy(true); setErr(null);
      try {
        const r = await fetch(`${PRIX}?q=${encodeURIComponent(t)}`);
        const j = await r.json();
        if (n !== seq.current) return;
        if (!r.ok) throw new Error(j.error || 'Prix indisponibles pour le moment.');
        setData(j);
      } catch (e) { if (n === seq.current) setErr(e.message && !/fetch/i.test(e.message) ? e.message : 'Pas de connexion au comparateur. Réessaie dans un instant.'); }
      finally { if (n === seq.current) setBusy(false); }
    }, 450);
  }, [q]);

  const shops = data ? data.shops : [];
  const max = Math.max(...shops.map((s) => s.regular || s.price), 1);
  return (
    <div className="cmp">
      <label className="field big cmp-search"><Icon name="search" size={16} /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom du jeu ou abréviation, par ex. GTA 5" aria-label="Comparer les prix d'un jeu" /></label>
      {err && <div className="fail"><Icon name="info" size={16} />{err}</div>}
      {!data && !busy && !err && <p className="cmp-hint">Tape un jeu, même en abrégé ou avec une faute (gta 5, rdr2, elden rign) : Pulse compare son prix sur Steam, Epic, GOG, Instant Gaming et d'autres boutiques fiables.</p>}
      {busy && !data && <div className="g-skel"><span className="shimmer" /></div>}
      {data && (
        <>
          <div className="cmp-head">
            <h2>{data.game ? data.game.title : data.query}</h2>
            {data.cheapest && <span>Le moins cher : <b>{eur(data.cheapest.price)}</b> sur {data.cheapest.shop}</span>}
          </div>
          {!shops.length ? <div className="empty">{data.game ? 'Ce jeu n’est en vente sur aucune des boutiques comparées pour le moment.' : 'Aucun jeu trouvé. Essaie avec un autre mot du titre.'}</div> : (
            <div className="cmp-list">
              {shops.map((s, i) => (
                <motion.button key={s.shop + s.url} className={'cmp-row' + (i === 0 ? ' best' : '')} onClick={() => api.openExternal(s.url)}
                  initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, delay: Math.min(i, 12) * 0.03, ease }}>
                  <div className="cmp-shop"><b>{s.shop}</b><span className="cmp-host">{(() => { try { return new URL(s.url).hostname.replace(/^www\./, ''); } catch { return ''; } })()}</span>{i === 0 ? <small>Meilleur prix</small> : s.reseller ? <small>Revendeur de clés</small> : null}{(data.mixed || s.activation) && <span className="cmp-tags">{data.mixed && <i>{s.edition || 'Édition de base'}</i>}{s.activation && <i>Clé {s.activation}</i>}</span>}</div>
                  <div className="cmp-bar"><motion.i initial={{ width: 0 }} animate={{ width: `${(s.price / max) * 100}%` }} transition={{ duration: 0.7, delay: 0.1 + Math.min(i, 12) * 0.03, ease }} /></div>
                  <div className="cmp-price">
                    {s.cut > 0 && <em>-{s.cut} %</em>}
                    {s.cut > 0 && s.regular ? <s>{eur(s.regular)}</s> : null}
                    <b>{eur(s.price)}</b>
                    <span className="cmp-buy"><Icon name="cart" size={14} />Acheter<Icon name="external" size={12} /></span>
                  </div>
                </motion.button>
              ))}
            </div>
          )}
          {data.suggestions && data.suggestions.length > 0 && (
            <div className="cmp-sugg">
              <span>Tu cherches peut-être</span>
              <div>{data.suggestions.map((g) => <button key={g.title} onClick={() => setQ(g.title)}>{g.image && <img src={g.image} alt="" loading="lazy" />}{g.title}</button>)}</div>
            </div>
          )}
          {data.mixed && <p className="cmp-warn"><Icon name="info" size={15} />Les boutiques ne vendent pas toutes la même édition : regarde l'étiquette avant d'acheter.</p>}
          <p className="cmp-note">Prix en euros, mis à jour toutes les 30 minutes. « Acheter » ouvre la page du jeu sur la boutique. Une clé achetée ailleurs s'active sur la boutique indiquée (Steam, Epic…), puis le jeu apparaît dans Pulse.</p>
        </>
      )}
    </div>
  );
}

// Magasin : tout le catalogue Steam (meilleures ventes, nouveautés, promos, à venir) + recherche.
export function Store({ games, openStoreGame }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  const [tab, setTab] = useState('shop');
  const timer = useRef(null);
  const seq = useRef(0);
  const owned = new Map(games.filter((g) => g.platform === 'steam').map((g) => [g.key.split(':')[1], g]));
  useEffect(() => { api.storeFeatured().then(setRows).catch((e) => setErr(simpleError(e))); }, []);
  useEffect(() => {
    clearTimeout(timer.current);
    const n = ++seq.current;
    if (q.trim().length < 2) { setResults(null); return; }
    timer.current = setTimeout(() => { smartStore(q.trim()).then((r) => { if (n === seq.current) { setErr(null); setResults(r); } }).catch((e) => { if (n === seq.current) setErr(simpleError(e)); }); }, 300);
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
          <div className="s-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'shop'} className={tab === 'shop' ? 'on' : ''} onClick={() => setTab('shop')}>Catalogue</button>
            <button role="tab" aria-selected={tab === 'cmp'} className={tab === 'cmp' ? 'on' : ''} onClick={() => setTab('cmp')}>Comparer les prix</button>
          </div>
          {tab === 'shop' && <label className="field big"><Icon name="search" size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher n'importe quel jeu Steam…" aria-label="Chercher dans le magasin" /></label>}
        </div>
      </div>
      {tab === 'cmp' ? <Compare /> : <>
      {err && <div className="fail"><Icon name="info" size={16} />{err}</div>}
      {results ? (
        <div className="s-grid">{results.length ? results.map(card) : <div className="empty">Aucun jeu trouvé.</div>}</div>
      ) : !rows ? <div className="g-skel"><span className="shimmer" /></div> : rows.map((r) => (
        <section key={r.label} className="s-row">
          <h2>{r.label}</h2>
          <Strip>{r.items.map(card)}</Strip>
        </section>
      ))}
      </>}
    </div>
  );
}
