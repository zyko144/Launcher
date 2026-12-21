import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Icon } from '../ui/Icons.jsx';
import { api } from '../api.js';
import { simpleError } from '../errors.js';
import robloxLogo from '../assets/roblox.png';

const ease = [0.22, 1, 0.36, 1];
const ago = (iso) => {
  if (!iso) return '';
  const m = Math.max(0, (Date.now() - new Date(/Z|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + 'Z')) / 60000);
  return m < 60 ? `il y a ${Math.max(1, Math.round(m))} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : m < 2880 ? 'hier' : `il y a ${Math.round(m / 1440)} j`;
};
const players = (n) => (n >= 1e6 ? `${(n / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} M` : n >= 1e3 ? `${Math.round(n / 1e3).toLocaleString('fr-FR')} k` : `${n}`);

// Roblox : Pulse installe et met à jour le moteur officiel lui-même, puis lance le jeu choisi.
// Pas de site, pas de launcher Roblox : un clic sur un jeu et la partie démarre.
export function Roblox({ flash }) {
  const [status, setStatus] = useState(null);
  const [games, setGames] = useState(null);
  const [err, setErr] = useState(null);
  const [q, setQ] = useState('');
  const [prog, setProg] = useState(null);
  const [starting, setStarting] = useState(null);
  const [account, setAccount] = useState(undefined);
  const [recent, setRecent] = useState(null);
  const [broken, setBroken] = useState(() => new Set());
  const [connecting, setConnecting] = useState(false);
  const [pseudo, setPseudo] = useState('');
  const timer = useRef(null);
  const seq = useRef(0);

  useEffect(() => { api.robloxStatus().then(setStatus).catch(() => setStatus({ installed: false })); }, []);
  useEffect(() => api.onRobloxProgress((p) => setProg(p.done ? null : p)), []);
  const loadRecent = () => api.robloxRecent().then(setRecent).catch(() => setRecent([]));
  useEffect(() => { api.robloxAccount().then(setAccount).catch(() => setAccount(null)); loadRecent(); }, []);
  const connect = async (e) => {
    e.preventDefault();
    if (pseudo.trim().length < 3) return;
    setConnecting(true);
    try { setAccount(await api.robloxConnect(pseudo.trim())); setPseudo(''); }
    catch (er) { flash(simpleError(er)); }
    finally { setConnecting(false); }
  };
  const disconnect = () => { api.robloxDisconnect(); setAccount(null); };
  useEffect(() => {
    clearTimeout(timer.current);
    const t = q.trim();
    timer.current = setTimeout(() => {
      const n = ++seq.current;
      setErr(null);
      if (t.length >= 2) setGames(null);
      api.robloxGames(t.length >= 2 ? t : null)
        .then((g) => { if (n === seq.current) setGames(g); })
        .catch((e) => { if (n === seq.current) { setGames([]); setErr(simpleError(e)); } });
    }, t ? 300 : 0);
  }, [q]);

  const play = async (g) => {
    if (starting) return;
    setStarting(g ? g.placeId : 'app');
    try {
      await api.robloxPlay(g ? g.placeId : null);
      flash(g ? `${g.name} démarre…` : 'Roblox s’ouvre…');
      setStatus((s) => ({ ...s, installed: true, upToDate: true }));
    } catch (e) { flash(simpleError(e)); }
    finally { setTimeout(() => { setStarting(null); loadRecent(); }, 2500); }
  };

  const card = (g, i, when) => (
    <motion.button key={g.universeId} className={'s-card rbx-card' + (starting === g.placeId ? ' on' : '')} onClick={() => play(g)} disabled={!!prog}
      initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay: Math.min(i, 12) * 0.03, ease }}>
      <div className="s-img">
        {g.image && !broken.has(g.universeId) ? <img src={g.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken((b) => new Set(b).add(g.universeId))} /> : <div className="s-noimg">{g.name}</div>}
        <span className="rbx-play">{starting === g.placeId ? <Icon name="loader" size={18} className="spin" /> : <Icon name="play" size={16} />}</span>
      </div>
      <div className="s-info">
        <b>{g.name}</b>
        <span>{when ? <>Joué {ago(g.lastPlayed)}</> : <><i className="rbx-dot" />{players(g.players)} en jeu{g.creator ? ` · ${g.creator}` : ''}</>}</span>
      </div>
    </motion.button>
  );

  return (
    <div className="page-scroll">
      <div className="lib-head">
        <h1 className="rbx-title"><img src={robloxLogo} alt="" />Roblox</h1>
        <div className="lib-tools">
          <label className="field big"><Icon name="search" size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un jeu Roblox…" aria-label="Chercher un jeu Roblox" /></label>
        </div>
      </div>

      <div className="rbx-bar glass">
        <span className="rbx-mark"><img src={robloxLogo} alt="" /></span>
        <div className="rbx-state">
          {prog ? <>
            <b>{prog.label}</b>
            <div className="rbx-progress"><motion.i animate={{ width: `${prog.pct || 0}%` }} transition={{ duration: 0.4, ease }} /></div>
          </> : <>
            <b>{!status ? 'Vérification…' : status.installed ? (status.upToDate ? 'Roblox est prêt' : 'Mise à jour disponible') : 'Roblox n’est pas encore installé'}</b>
            <span>{status && !status.installed ? 'Pulse l’installe tout seul au premier lancement d’un jeu.' : 'Installé et mis à jour par Pulse, sans le launcher Roblox.'}</span>
          </>}
        </div>
        <button className="btn-ghost" onClick={() => play(null)} disabled={!!starting || !!prog}><Icon name="external" size={15} />Ouvrir Roblox</button>
      </div>

      <div className="rbx-account glass">
        {account === undefined ? <span className="rbx-muted">Compte Roblox…</span> : account ? <>
          {account.avatar ? <img className="rbx-avatar" src={account.avatar} alt="" /> : <span className="rbx-avatar"><Icon name="user" size={18} /></span>}
          <div className="rbx-who"><b>{account.displayName || account.name}</b><span>@{account.name}</span></div>
          <button className="btn-ghost" onClick={disconnect}><Icon name="logout" size={15} />Déconnecter</button>
        </> : <form className="rbx-connect" onSubmit={connect}>
          <span className="rbx-avatar"><Icon name="user" size={18} /></span>
          <div className="rbx-who"><b>Connecte ton compte Roblox</b><span>Ton pseudo suffit : pas de mot de passe, rien n'est envoyé ailleurs que chez Roblox.</span></div>
          <label className="field"><input value={pseudo} onChange={(e) => setPseudo(e.target.value)} placeholder="Ton pseudo Roblox" aria-label="Pseudo Roblox" /></label>
          <button className="btn-play" disabled={connecting || pseudo.trim().length < 3}>{connecting ? <Icon name="loader" size={15} className="spin" /> : <Icon name="check" size={15} />}Connecter</button>
        </form>}
      </div>

      {!q.trim() && recent && recent.length > 0 && (
        <section className="s-row">
          <h2>Tes jeux récents</h2>
          <div className="s-grid rbx-recent">{recent.map((g, i) => card(g, i, true))}</div>
        </section>
      )}

      {err && <div className="fail"><Icon name="info" size={16} />{err}</div>}
      <section className="s-row">
        <h2>{q.trim().length >= 2 ? 'Résultats' : 'Populaires en ce moment'}</h2>
        {!games ? <div className="g-skel"><span className="shimmer" /></div> : !games.length ? <div className="empty">Aucun jeu trouvé.</div> : (
          <div className="s-grid">{games.map((g, i) => card(g, i))}</div>
        )}
      </section>
      <p className="cmp-note">Les parties tournent sur le moteur officiel de Roblox : ton compte ne risque rien. La première fois, connecte-toi dans la fenêtre Roblox, puis Pulse lance directement le jeu choisi.</p>
    </div>
  );
}
