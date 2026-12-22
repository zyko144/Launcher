import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Icon } from './Icons.jsx';
import { api } from '../api.js';
import { cloudArgs } from '../cloud.js';
import { relative, size } from '../format.js';

const ease = [0.22, 1, 0.36, 1];
const reveal = { initial: { opacity: 0, y: 24 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: '-40px' }, transition: { duration: 0.6, ease } };

// Derniers clips Clipz du jeu : 6 miniatures, lues seulement à l'ouverture de la page.
export function GameClips({ game }) {
  const [c, setC] = useState(null);
  useEffect(() => { let on = true; api.gameClips(game.key).then((r) => on && setC(r)).catch(() => {}); return () => { on = false; }; }, [game.key]);
  if (!c || !c.clips || !c.clips.length) return null;
  return (
    <motion.section className="g-card g-clips" {...reveal}>
      <span className="g-label"><Icon name="play" size={13} />Tes derniers clips</span>
      <div className="g-clips-row">
        {c.clips.map((x) => (
          <button key={x.path} className="g-clip" onClick={() => api.clipOpen(x.path)} title={x.name}>
            <span className="g-clip-img">{x.thumb ? <img src={x.thumb} alt="" /> : <Icon name="play" size={22} />}</span>
            <b>{x.name}</b>
            <small>{relative(new Date(x.at).toISOString())} · {size(x.size)}</small>
          </button>
        ))}
      </div>
    </motion.section>
  );
}

// Succès Steam : progression, puis les plus rares débloqués d'abord.
export function GameAchievements({ game }) {
  const [a, setA] = useState(null);
  const [all, setAll] = useState(false);
  useEffect(() => { let on = true; setA(null); if (game.platform === 'steam') api.achievements(game.key).then((r) => on && setA(r)).catch(() => {}); return () => { on = false; }; }, [game.key]);
  if (game.platform !== 'steam' || !a || !a.available) return null;
  const pct = a.total ? Math.round((a.done / a.total) * 100) : 0;
  const items = [...a.items].sort((x, y) => (y.unlocked - x.unlocked) || ((x.pct ?? 100) - (y.pct ?? 100)));
  const shown = all ? items : items.slice(0, 18);
  return (
    <motion.section className="g-card g-ach" {...reveal}>
      <div className="g-ach-head">
        <span className="g-label" style={{ margin: 0 }}><Icon name="starFill" size={13} />Succès</span>
        <b>{a.done} / {a.total}</b>
        <div className="g-ach-bar"><motion.i initial={{ width: 0 }} whileInView={{ width: `${pct}%` }} viewport={{ once: true }} transition={{ duration: 1, ease }} /></div>
        <span className="g-ach-pct">{pct} %</span>
      </div>
      {a.private && <p className="fine">Tes succès sont privés sur Steam : ajoute la clé Steam de ce compte dans Réglages › Boutiques pour les voir.</p>}
      <div className="g-ach-grid">
        {shown.map((x, i) => (
          <div key={i} className={`g-ach-item ${x.unlocked ? 'on' : ''}`} title={`${x.name}${x.desc ? ` — ${x.desc}` : ''}${x.pct != null ? ` · ${x.pct.toFixed(1).replace('.', ',')} % des joueurs` : ''}`}>
            {x.icon ? <img src={x.icon} alt="" loading="lazy" /> : <span className="g-ach-ph" />}
            <div><b>{x.name}</b><small>{x.unlocked ? (x.pct != null && x.pct < 10 ? `Rare · ${x.pct.toFixed(1).replace('.', ',')} %` : 'Débloqué') : x.desc || 'À débloquer'}</small></div>
          </div>
        ))}
      </div>
      {items.length > 18 && <button className="link more" onClick={() => setAll(!all)}>{all ? 'Réduire' : `Voir les ${items.length} succès`}</button>}
    </motion.section>
  );
}

// Sauvegardes en ligne : envoyées à la fin de chaque partie, récupérables sur un autre PC.
export function GameSaves({ game }) {
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const run = async (action) => {
    const c = await cloudArgs().catch(() => null);
    if (!c) { if (action !== 'info') setMsg('Connecte-toi à ton compte Pulse pour sauvegarder en ligne.'); return null; }
    return api.gameSaves(game.key, action, c);
  };
  useEffect(() => { setInfo(null); setMsg(null); run('info').then((r) => r && setInfo(r)).catch(() => {}); }, [game.key]);
  if (!game.installed) return null;
  const go = async (action, ok) => {
    if (action === 'restore' && !window.confirm('Remplacer ta partie sur ce PC par la sauvegarde en ligne ?')) return;
    setBusy(action); setMsg(null);
    try { const r = await run(action); if (r) { setMsg(ok); setInfo(await run('info')); } } catch (e) { setMsg(String(e)); }
    setBusy('');
  };
  return (
    <motion.section className="g-card g-saves" {...reveal}>
      <span className="g-label"><Icon name="download" size={13} />Sauvegardes en ligne</span>
      <p className="fine">{info && info.at ? `Dernière sauvegarde en ligne : ${relative(info.at)}${info.bytes ? ` · ${size(info.bytes)}` : ''}` : 'Envoyée sur ton compte Pulse à la fin de chaque partie.'}</p>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn-ghost small" disabled={!!busy} onClick={() => go('backup', 'Sauvegarde envoyée ✓')}>{busy === 'backup' ? 'Envoi…' : 'Sauvegarder maintenant'}</button>
        <button className="btn-ghost small" disabled={!!busy || !(info && info.at)} onClick={() => go('restore', 'Sauvegarde remise en place ✓')}>{busy === 'restore' ? 'Récupération…' : 'Récupérer la sauvegarde'}</button>
      </div>
      {msg && <p className="fine">{msg}</p>}
    </motion.section>
  );
}
