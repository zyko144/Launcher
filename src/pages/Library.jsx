import { useMemo, useState } from 'react';
import { motion, LayoutGroup } from 'framer-motion';
import { Icon } from '../ui/Icons.jsx';
import { GameArt } from '../ui/GameArt.jsx';
import { platformName, playtime, PLATFORMS } from '../format.js';

const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function Library({ games, platforms, onOpen, onPlay, setFocusPreview, filter, setFilter, embedded, progress = {} }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('recent');
  const counts = (platforms && platforms.detected) || {};
  const list = useMemo(() => {
    const t = fold(q.trim());
    let l = games.filter((g) => {
      if (filter === 'installed' && !g.installed) return false;
      if (filter === 'favorites' && !g.favorite) return false;
      if (PLATFORMS[filter] && g.platform !== filter && !g.alsoOn.includes(filter)) return false;
      return !t || fold(g.title).includes(t);
    });
    if (sort === 'az') l = [...l].sort((a, b) => a.title.localeCompare(b.title, 'fr'));
    if (sort === 'time') l = [...l].sort((a, b) => b.playtime - a.playtime);
    return l;
  }, [games, q, filter, sort]);

  const chip = (id, label, n) => (
    <button key={id} className={`fchip ${filter === id ? 'on' : ''}`} onClick={() => setFilter(id)}>{label}{n != null && <i>{n}</i>}</button>
  );
  const Wrap = embedded ? 'div' : 'div';
  return (
    <Wrap className={embedded ? 'lib-embedded' : 'page-scroll'}>
      <div className="lib-head">
        <h1>Bibliothèque</h1>
        <span className="count">{list.length} jeu{list.length > 1 ? 'x' : ''}</span>
        <div className="lib-tools">
          <label className="field"><Icon name="search" size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer…" aria-label="Filtrer les jeux" /></label>
          <LayoutGroup id="sort">
            <div className="seg" role="group" aria-label="Trier">
              {[['recent', 'Récents'], ['az', 'A–Z'], ['time', 'Temps de jeu']].map(([id, l]) => (
                <button key={id} className={sort === id ? 'on' : ''} onClick={() => setSort(id)} aria-pressed={sort === id}>
                  {sort === id && <motion.span layoutId="seg-pill" className="seg-pill" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
                  <span>{l}</span>
                </button>
              ))}
            </div>
          </LayoutGroup>
        </div>
      </div>
      <div className="chips">
        {chip('all', 'Tout', games.length)}
        {chip('installed', 'Installés', games.filter((g) => g.installed).length)}
        {chip('favorites', 'Favoris', games.filter((g) => g.favorite).length)}
        {Object.keys(PLATFORMS).filter((p) => counts[p]).map((p) => chip(p, platformName(p), counts[p]))}
      </div>
      {list.length === 0 ? <div className="empty">Aucun jeu ici.</div> : (
        <div className="grid">
          {list.map((g, i) => (
            <motion.div key={g.key} data-game={g.key} className={`card ${g.installed ? '' : 'not-installed'}`}
              initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, delay: Math.min(i, 24) * 0.018, ease: [0.22, 1, 0.36, 1] }}
              onClick={() => onOpen(g)} onMouseEnter={() => setFocusPreview(g)} role="button" tabIndex={0} aria-label={g.title}
              onKeyDown={(e) => { if (e.key === 'Enter') onOpen(g); }}>
              <div className="frame"><GameArt game={g} kind="cover" /></div>
              <span className="badge">{platformName(g.platform)}{g.otherAccount ? ' · autre compte' : ''}{g.update ? ' · mise à jour' : ''}</span>
              {g.favorite && <span className="fav"><Icon name="starFill" size={16} /></span>}
              <div className="overlay"><b>{g.title}</b><small>{g.installed ? playtime(g.playtime) : 'Non installé'}</small></div>
              {progress[g.key] && !progress[g.key].done && <span className="card-progress"><i style={{ width: `${progress[g.key].pct || 2}%` }} /></span>}
              {g.installed && <button className="quick" aria-label={`Jouer à ${g.title}`} onClick={(e) => { e.stopPropagation(); onPlay(g); }}><Icon name="play" size={13} /></button>}
            </motion.div>
          ))}
        </div>
      )}
    </Wrap>
  );
}
