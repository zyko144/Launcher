import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, useScroll, useTransform, useMotionValueEvent } from 'framer-motion';
import { Icon } from '../ui/Icons.jsx';
import { PlayButton } from '../ui/Chrome.jsx';
import { HeroTitle } from './Home.jsx';
import { platformName, playtime, relative, size } from '../format.js';
import { api } from '../api.js';

const ease = [0.22, 1, 0.36, 1];
const reveal = {
  initial: { opacity: 0, y: 34, filter: 'blur(6px)' },
  whileInView: { opacity: 1, y: 0, filter: 'blur(0px)' },
  viewport: { once: true, amount: 0.25, root: undefined },
  transition: { duration: 0.7, ease },
};

// Fiche d'un jeu : en haut le jeu en grand ; en faisant défiler, le titre s'efface, le fond se floute
// et la description, les notes et les captures arrivent une à une.
export function Game({ game, state, progress, onPlay, onInstall, onFavorite, back, dim }) {
  const ref = useRef(null);
  const [info, setInfo] = useState(null);
  const [shot, setShot] = useState(null);
  const { scrollY } = useScroll({ container: ref });
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const p = useTransform(scrollY, [0, vh * 0.6], [0, 1], { clamp: true });
  const heroOpacity = useTransform(p, [0, 0.7], [1, 0]);
  const heroY = useTransform(p, [0, 1], [0, -120]);
  const heroBlur = useTransform(p, (v) => `blur(${(v * 10).toFixed(1)}px)`);
  useMotionValueEvent(p, 'change', (v) => dim && dim.set(v * 0.92));
  useLayoutEffect(() => { if (dim) dim.set(0); }, []);

  useEffect(() => {
    if (!game) return;
    let alive = true;
    setInfo(null);
    (api.details ? api.details(game.key) : Promise.resolve({ found: false })).then((d) => { if (alive) setInfo(d || { found: false }); });
    return () => { alive = false; };
  }, [game && game.key]);

  useEffect(() => {
    if (!shot) return;
    const h = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setShot(null); } };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [shot]);

  if (!game) return null;
  const stats = [
    ['Temps de jeu', playtime(game.playtime)],
    ['Dernière session', relative(game.lastPlayed) || '—'],
    ['Plateforme', [game.platform, ...game.alsoOn].map(platformName).join(' · ')],
    ['Taille', game.installed ? size(game.sizeBytes) || '—' : 'Non installé'],
  ];
  const d = info && info.found ? info : null;
  const facts = d ? [
    ['Développeur', d.developers.join(', ')],
    ['Éditeur', d.publishers.join(', ')],
    ['Sortie', d.release],
    ['Genres', d.genres.join(', ')],
  ].filter(([, v]) => v) : [];

  return (
    <>
      <button className="btn-ghost glass back" onClick={back}><Icon name="back" size={16} />Retour</button>
      <div className="gpage" ref={ref}>
        <motion.section className="g-hero" style={{ opacity: heroOpacity, y: heroY, filter: heroBlur }}>
          <div className="game-page">
            <div className="eyebrow">{platformName(game.platform)}{game.installed ? ' · installé' : ''}</div>
            <HeroTitle game={game} />
            {d && d.short && <p className="g-short">{d.short}</p>}
            <div className="stats">
              {stats.map(([k, v], i) => (
                <motion.div key={k} className="stat glass" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 + i * 0.05, duration: 0.45, ease }}>
                  <span>{k}</span><b>{v}</b>
                </motion.div>
              ))}
            </div>
            <div className="hero-actions">
              <PlayButton game={game} state={state} progress={progress} onPlay={() => onPlay(game)} onInstall={() => onInstall(game)} />
              <button className={`btn-round glass ${game.favorite ? 'on' : ''}`} onClick={() => onFavorite(game)} aria-label={game.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}><Icon name={game.favorite ? 'starFill' : 'star'} /></button>
              {game.installDir && <button className="btn-round glass" onClick={() => api.openFolder(game.key)} aria-label="Ouvrir le dossier du jeu"><Icon name="folder" /></button>}
              <button className="btn-round glass" onClick={() => api.refreshArt(game.key)} aria-label="Rechercher de nouvelles images"><Icon name="refresh" /></button>
            </div>
          </div>
          {(d || !info) && <button className="scroll-hint" onClick={() => ref.current.scrollTo({ top: vh * 0.85, behavior: 'smooth' })}><Icon name="down" size={15} />Détails</button>}
        </motion.section>

        {!info && <div className="g-body"><div className="g-loading"><span className="shimmer" /></div></div>}
        {info && !d && <div className="g-body"><motion.p className="g-none" {...reveal}>Pas encore de fiche pour ce jeu.</motion.p></div>}
        {d && (
          <div className="g-body">
            <div className="g-cols">
              <motion.div className="g-about glass" {...reveal}>
                <h2>À propos</h2>
                {d.about.slice(0, 14).map((t, i) => <p key={i} className={t.length < 60 && !t.startsWith('•') ? 'sub' : ''}>{t}</p>)}
                <button className="link" onClick={() => api.openExternal(d.storeUrl)}>Voir sur le magasin Steam ↗</button>
              </motion.div>
              <div className="g-side">
                {d.reviews && (
                  <motion.div className="g-score glass" {...reveal} transition={{ ...reveal.transition, delay: 0.08 }}>
                    <Ring pct={d.reviews.pct} />
                    <div><span>Avis Steam</span><b>{d.reviews.label}</b><small>{d.reviews.pct} % de {d.reviews.total.toLocaleString('fr-FR')} avis positifs</small></div>
                  </motion.div>
                )}
                {d.metacritic && (
                  <motion.div className="g-score glass" {...reveal} transition={{ ...reveal.transition, delay: 0.14 }}>
                    <span className={`meta ${d.metacritic.score >= 75 ? 'good' : d.metacritic.score >= 50 ? 'mid' : 'bad'}`}>{d.metacritic.score}</span>
                    <div><span>Metacritic</span><b>Note de la presse</b></div>
                  </motion.div>
                )}
                {facts.length > 0 && (
                  <motion.div className="g-facts glass" {...reveal} transition={{ ...reveal.transition, delay: 0.2 }}>
                    {facts.map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}
                  </motion.div>
                )}
                {d.features.length > 0 && (
                  <motion.div className="g-tags" {...reveal} transition={{ ...reveal.transition, delay: 0.26 }}>
                    {d.features.map((f) => <span key={f} className="chip">{f}</span>)}
                  </motion.div>
                )}
              </div>
            </div>
            {d.screenshots.length > 0 && (
              <motion.div className="g-shots-wrap" {...reveal}>
                <h2>Captures</h2>
                <div className="g-shots">
                  {d.screenshots.map((s, i) => (
                    <motion.button key={s} className="g-shot" onClick={() => setShot(s)} aria-label={`Capture ${i + 1}`}
                      initial={{ opacity: 0, x: 40 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true, amount: 0.3 }} transition={{ duration: 0.6, delay: Math.min(i, 5) * 0.06, ease }}>
                      <img src={s} alt="" loading="lazy" decoding="async" />
                    </motion.button>
                  ))}
                </div>
              </motion.div>
            )}
          </div>
        )}
      </div>
      {shot && (
        <motion.div className="lightbox" initial={{ opacity: 0 }} animate={{ opacity: 1 }} onClick={() => setShot(null)}>
          <motion.img src={shot} alt="" initial={{ scale: 0.94 }} animate={{ scale: 1 }} transition={{ duration: 0.35, ease }} />
        </motion.div>
      )}
    </>
  );
}

function Ring({ pct }) {
  const r = 26, c = 2 * Math.PI * r;
  const color = pct >= 80 ? '#66c0f4' : pct >= 60 ? '#b9a074' : '#c35c2c';
  return (
    <svg width="64" height="64" viewBox="0 0 64 64" role="img" aria-label={`${pct} % d'avis positifs`}>
      <circle cx="32" cy="32" r={r} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="6" />
      <motion.circle cx="32" cy="32" r={r} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round" transform="rotate(-90 32 32)"
        strokeDasharray={c} initial={{ strokeDashoffset: c }} whileInView={{ strokeDashoffset: c * (1 - pct / 100) }} viewport={{ once: true }} transition={{ duration: 1.2, ease }} />
      <text x="32" y="37" textAnchor="middle" fill="#fff" fontSize="15" fontWeight="700" fontFamily="Space Grotesk">{pct}%</text>
    </svg>
  );
}
