import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useScroll, useTransform, useMotionValueEvent } from 'framer-motion';
import { HeroTitle } from './Home.jsx';
import { Icon } from '../ui/Icons.jsx';
import { HoldButton } from '../ui/HoldButton.jsx';
import { PlayButton } from '../ui/Chrome.jsx';
import { Variants } from '../ui/Variants.jsx';
import { GameClips, GameAchievements, GameSaves } from '../ui/GameExtras.jsx';
import { platformName, playtime, relative, size } from '../format.js';
import { api } from '../api.js';

const ease = [0.22, 1, 0.36, 1];
const reveal = (delay = 0) => ({
  initial: { opacity: 0, y: 28 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, amount: 0.2 },
  transition: { duration: 0.65, ease, delay },
});

// Page du magasin de chaque boutique (recherche par nom quand on n'a pas l'adresse exacte).
function storeLinks(game, d) {
  const q = encodeURIComponent(game.title);
  const by = {
    epic: `https://store.epicgames.com/fr/browse?q=${q}`,
    gog: `https://www.gog.com/fr/games?query=${q}`,
    ea: `https://www.ea.com/fr/search?q=${q}`,
    ubisoft: `https://store.ubisoft.com/fr/search?q=${q}`,
    rockstar: `https://www.rockstargames.com/fr/search?q=${q}`,
    battlenet: `https://shop.battle.net/fr-fr/search?q=${q}`,
    riot: 'https://www.riotgames.com/fr',
  };
  const links = [];
  if (d && d.storeUrl) links.push({ key: 'steam', label: 'Steam', url: d.storeUrl });
  for (const p of [game.platform, ...game.alsoOn]) if (by[p] && !links.some((l) => l.key === p)) links.push({ key: p, label: platformName(p), url: by[p] });
  return links;
}

export function DownloadBar({ progress }) {
  const pct = Math.max(0, Math.min(100, progress.pct || 0));
  const mo = (b) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2).replace('.', ',')} Go` : `${Math.round(b / 1024 ** 2)} Mo`);
  const left = progress.speed > 0 && progress.total > progress.bytes ? Math.round((progress.total - progress.bytes) / progress.speed) : null;
  const eta = left == null ? null : left > 3600 ? `${Math.floor(left / 3600)} h ${Math.round((left % 3600) / 60)} min` : left > 60 ? `${Math.round(left / 60)} min` : `${left} s`;
  return (
    <div className={`dl ${progress.paused ? 'paused' : ''}`}>
      <div className="dl-top">
        <b>{progress.paused ? 'En pause' : pct > 0 || progress.bytes > 0 ? 'Téléchargement' : 'Préparation…'}</b>
        <span>{progress.total ? `${mo(progress.bytes || 0)} / ${mo(progress.total)}` : progress.bytes > 0 ? `${mo(progress.bytes)} téléchargés` : ''}{!progress.paused && progress.speed > 0 ? ` · ${(progress.speed / 1024 ** 2).toFixed(1).replace('.', ',')} Mo/s` : ''}{!progress.paused && eta ? ` · ${eta} restantes` : ''}</span>
        <b className="dl-pct">{progress.total ? `${Math.round(pct)} %` : ''}</b>
      </div>
      <div className={`dl-bar ${!progress.total && progress.bytes > 0 ? 'indet' : ''}`}><motion.i animate={{ width: `${!progress.total && progress.bytes > 0 ? 30 : pct}%` }} transition={{ duration: 0.8, ease }} /></div>
    </div>
  );
}

export function DownloadControls({ progress, onPause, onCancel }) {
  return (
    <>
      <button className="btn-round glass" onClick={() => onPause(!progress.paused)} aria-label={progress.paused ? 'Reprendre le téléchargement' : 'Mettre en pause'}><Icon name={progress.paused ? 'play' : 'pause'} size={progress.paused ? 15 : 18} /></button>
      <HoldButton className="btn-round glass" holdLabel={<Icon name="close" size={17} />} title="Maintenir pour arrêter" aria-label="Arrêter le téléchargement (maintenir)" onConfirm={() => onCancel(true)}><Icon name="close" size={17} /></HoldButton>
    </>
  );
}

const tone = (pct) => (pct >= 80 ? 'good' : pct >= 60 ? 'mid' : 'bad');

export function Stars({ pct, size = 18 }) {
  const row = (cls) => (
    <span className={cls}>
      {[0, 1, 2, 3, 4].map((i) => (
        <svg key={i} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.9 5.9 6.5.9-4.7 4.6 1.1 6.4L12 17.6l-5.8 3 1.1-6.4-4.7-4.6 6.5-.9z" fill="currentColor" /></svg>
      ))}
    </span>
  );
  return (
    <span className="stars" role="img" aria-label={`${(pct / 20).toFixed(1).replace('.', ',')} sur 5`}>
      {row('stars-bg')}
      <motion.span className="stars-fg-wrap" initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 1.1, ease, delay: 0.2 }}>{row('stars-fg')}</motion.span>
    </span>
  );
}

// Fiche d'un jeu : bannière en haut (effet de profondeur au défilement), puis description, infos, notes
// et choix du fond d'écran du jeu.
// Gérer le jeu : vérifier les fichiers, désinstaller.
function Manage({ game, onVerify, onUninstall }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [open]);
  return (
    <div className="var-wrap" ref={ref}>
      <button className="btn-round glass" onClick={() => setOpen(!open)} aria-label="Gérer le jeu" aria-expanded={open}><Icon name="more" /></button>
      <AnimatePresence>
        {open && (
          <motion.div className="var-menu glass" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} transition={{ duration: 0.18 }}>
            <span className="g-label">Gérer</span>
            <button className="menu-item left" onClick={() => { setOpen(false); onVerify(game); }}><Icon name="shield" size={15} />Vérifier les fichiers</button>
            <HoldButton className="menu-item left danger" onConfirm={() => { setOpen(false); onUninstall(game, true); }}><Icon name="trash" size={15} />Désinstaller</HoldButton>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function Game({ game, state, progress, onPlay, onInstall, onFavorite, back, dim, failure, onBuy, onPause, onCancel, onPrefer, onVerify, onUninstall }) {
  const ref = useRef(null);
  const [info, setInfo] = useState(null);
  const [more, setMore] = useState(false);
  const [busyWp, setBusyWp] = useState(null);
  const { scrollY } = useScroll({ container: ref });
  const vh = window.innerHeight;
  const prog = useTransform(scrollY, [0, vh * 0.65], [0, 1], { clamp: true });
  const heroOpacity = useTransform(prog, [0, 0.6], [1, 0]);
  const heroY = useTransform(prog, [0, 1], [0, -120]);
  const heroBlur = useTransform(prog, (v) => `blur(${(v * 10).toFixed(1)}px)`);
  useMotionValueEvent(prog, 'change', (v) => { if (dim) dim.set(v * 0.9); });
  useLayoutEffect(() => { if (dim) dim.set(0); }, []);
  useEffect(() => {
    if (!game) return;
    let alive = true;
    setInfo(null); setMore(false);
    (api.details ? api.details(game.key) : Promise.resolve({ found: false })).then((d) => { if (alive) setInfo(d || { found: false }); }).catch(() => { if (alive) setInfo({ found: false }); });
    return () => { alive = false; };
  }, [game && game.key]);

  if (!game) return null;
  const d = info && info.found ? info : null;
  const banner = game.art.wallpaper || game.art.hero || game.art.cover;
  const about = d ? d.about : [];
  const shown = more ? about : about.slice(0, 5);
  const facts = [
    ['Développeur', d && d.developers.join(', ')],
    ['Éditeur', d && d.publishers.join(', ')],
    ['Temps de jeu', playtime(game.playtime)],
    ['Dernière session', relative(game.lastPlayed) || 'Jamais'],
    ['Sortie', d && d.release],
    ['Taille', game.installed ? size(game.sizeBytes) : 'Non installé'],
  ].filter(([, v]) => v);
  const links = storeLinks(game, d);
  const wallpapers = [
    { id: 'default', src: game.art.hero || game.art.cover, label: 'Par défaut' },
    ...((d && d.screenshots) || []).map((s) => ({ id: s, src: s })),
  ].filter((w) => w.src);
  const currentWp = game.art.wallpaper ? 'custom' : 'default';
  const pickWp = async (w) => {
    setBusyWp(w.id);
    try { await api.setWallpaper(game.key, w.id === 'default' ? null : w.id); } catch {}
    setBusyWp(null);
  };

  return (
    <>
      <div className="gpage" ref={ref}>
        <button className="btn-ghost glass back" onClick={back}><Icon name="back" size={16} />Retour</button>
        <motion.section className="g-hero" style={{ opacity: heroOpacity, y: heroY, filter: heroBlur }}>
          <div className="g-hero-in">
            <div className="eyebrow">{platformName(game.platform)}{game.installed ? ' · installé' : ''}{game.alsoOn.length ? ` · aussi sur ${game.alsoOn.map(platformName).join(', ')}` : ''}</div>
            <HeroTitle game={game} />
            <div className="hero-meta">
              {game.playtime > 0 && <span className="chip"><b>{playtime(game.playtime)}</b>de jeu</span>}
              {game.lastPlayed && <span className="chip">Dernière session <b>{relative(game.lastPlayed)}</b></span>}
              {d && d.reviews && <span className={`chip tone-${tone(d.reviews.pct)}`}><Stars pct={d.reviews.pct} size={13} /><b>{(d.reviews.pct / 20).toFixed(1).replace('.', ',')}</b></span>}
              {game.otherAccount && <span className="chip warn-chip">Compte Steam : {game.account || 'autre compte'}</span>}
              {!game.otherAccount && game.account && game.platform === 'steam' && <span className="chip">Compte Steam : <b>{game.account}</b></span>}
              {game.owned === false && <span className="chip warn-chip">Pas dans ta bibliothèque Steam</span>}
              {game.update && !(progress && !progress.done) && <span className="chip warn-chip">Mise à jour disponible : elle se fait toute seule quand tu cliques sur Jouer</span>}
            </div>
            <div className="hero-actions">
              <PlayButton game={game} state={state} progress={progress} onPlay={() => onPlay(game)} onInstall={() => onInstall(game)} onBuy={() => onBuy(game, d)} />
              <Variants game={game} onPrefer={onPrefer} />
              {progress && !progress.done && <DownloadControls progress={progress} onPause={(on) => onPause(on, game)} onCancel={(c) => onCancel(game, c)} />}
              <button className={`btn-round glass ${game.favorite ? 'on' : ''}`} onClick={() => onFavorite(game)} aria-label={game.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}><Icon name={game.favorite ? 'starFill' : 'star'} /></button>
              {game.installDir && <button className="btn-round glass" onClick={() => api.openFolder(game.key)} aria-label="Ouvrir le dossier du jeu"><Icon name="folder" /></button>}
              {(game.installed || game.installDir) && !(progress && !progress.done) && (game.platform === 'epic' || game.platform === 'steam') && <Manage game={game} onVerify={onVerify} onUninstall={onUninstall} />}
            </div>
            {progress && !progress.done && <DownloadBar progress={progress} />}
            {failure && <div className="fail"><Icon name="info" size={16} />{failure}</div>}
          </div>
          <button className="scroll-hint" onClick={() => ref.current.scrollTo({ top: vh * 0.92, behavior: 'smooth' })}><Icon name="down" size={15} />Description, avis et infos</button>
        </motion.section>

        <div className="g-wrap">
          {(d || links.length > 0) && (
            <motion.div className="g-scorebar" {...reveal(0)}>
              {d && d.reviews && (
                <div className={`g-score-block tone-${tone(d.reviews.pct)}`}>
                  <Stars pct={d.reviews.pct} size={20} />
                  <b className="g-score-num">{(d.reviews.pct / 20).toFixed(1).replace('.', ',')}<small>/5</small></b>
                  <div className="g-score-txt">
                    <b>{d.reviews.label}</b>
                    <span>{d.reviews.total.toLocaleString('fr-FR')} évaluations · {d.reviews.pct} % positives</span>
                  </div>
                </div>
              )}
              {links.length > 0 && (
                <div className="g-links">
                  {links.map((l) => <button key={l.label} className={`g-link store-${l.key}`} onClick={() => api.openExternal(l.url)}>Voir sur {l.label}<Icon name="external" size={13} /></button>)}
                </div>
              )}
            </motion.div>
          )}

          <div className="g-grid">
            <motion.section className="g-card" {...reveal(0.05)}>
              <span className="g-label">À propos</span>
              {!info && <div className="g-skel"><span className="shimmer" /></div>}
              {info && !d && <p>Pas encore de description pour ce jeu.</p>}
              {d && (d.short ? <p className="lead">{d.short}</p> : null)}
              {shown.map((t, i) => <p key={i} className={(t.length < 60 && !t.startsWith('•')) || (t.length < 90 && t === t.toUpperCase() && /[A-Z]/.test(t)) ? 'sub' : ''}>{t}</p>)}
              {about.length > 5 && <button className="link more" onClick={() => setMore(!more)}>{more ? 'Réduire' : 'Lire la suite'}</button>}
            </motion.section>
            <motion.section className="g-card g-facts2" {...reveal(0.12)}>
              {facts.map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}
            </motion.section>
          </div>

          <GameClips game={game} />
          <GameAchievements game={game} />

          {wallpapers.length > 0 && (
            <motion.section className="g-wp" {...reveal(0.05)}>
              <div className="g-wp-head">
                <span className="g-label" style={{ margin: 0 }}><Icon name="image" size={15} />Fond d'écran</span>
                <button className="btn-ghost small" onClick={() => api.setWallpaper(game.key, 'local')}><Icon name="upload" size={15} />Image de mon PC</button>
              </div>
              <div className="g-wp-row">
                {wallpapers.map((w, i) => {
                  const on = (w.id === 'default' && currentWp === 'default');
                  return (
                    <motion.button key={w.id} className={`g-wp-item ${on ? 'on' : ''}`} onClick={() => pickWp(w)} aria-pressed={on} aria-label={w.label || `Capture ${i}`}
                      initial={{ opacity: 0, x: 30 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }} transition={{ duration: 0.5, ease, delay: Math.min(i, 6) * 0.05 }}>
                      <img src={w.src} alt="" loading="lazy" decoding="async" />
                      {on && <span className="g-wp-check"><Icon name="check" size={14} stroke={2.6} /></span>}
                      {busyWp === w.id && <span className="g-wp-busy"><Icon name="loader" size={18} className="spin" /></span>}
                      {w.label && <span className="g-wp-label">{w.label}</span>}
                    </motion.button>
                  );
                })}
                {game.art.wallpaper && (
                  <div className="g-wp-item on" aria-label="Fond actuel"><img src={game.art.wallpaper} alt="" /><span className="g-wp-check"><Icon name="check" size={14} stroke={2.6} /></span><span className="g-wp-label">Actuel</span></div>
                )}
              </div>
            </motion.section>
          )}
          <GameSaves game={game} />
        </div>
      </div>
    </>
  );
}
