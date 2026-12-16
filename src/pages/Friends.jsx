import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Icon } from '../ui/Icons.jsx';
import { api } from '../api.js';
import { pulseFriends, pulseFriendAdd, pulseFriendRespond } from '../cloud.js';
import { playtime } from '../format.js';
import { hashHue } from '../format.js';

const ease = [0.22, 1, 0.36, 1];
const STATE = { ingame: 'En jeu', online: 'En ligne', offline: 'Hors ligne' };

export function FriendAvatar({ f, size = 34 }) {
  const hue = hashHue(f.name || f.steamId);
  return (
    <span className={`f-av ${f.state}`} style={{ width: size, height: size }}>
      {f.avatar ? <img src={f.avatar} alt="" /> : <span style={{ background: `linear-gradient(140deg, hsl(${hue} 65% 55%), hsl(${(hue + 40) % 360} 55% 25%))`, fontSize: size * 0.42 }}>{(f.name || '?').slice(0, 1).toUpperCase()}</span>}
      <i />
    </span>
  );
}

// Amis Steam : qui joue à quoi, discuter, rejoindre, et les jeux qu'on a en commun pour lancer une partie ensemble.
export function Friends({ friends, error, games, onPlay, onInstall, openGame, onLink }) {
  const [sel, setSel] = useState(null);
  const groups = ['ingame', 'online', 'offline'].map((s) => [s, (friends || []).filter((f) => f.state === s)]).filter(([, l]) => l.length);
  return (
    <div className="page-scroll">
      <div className="lib-head"><h1>Amis</h1><span className="count">{(friends || []).filter((f) => f.state !== 'offline').length} en ligne</span></div>
      {error === 'no_account' && <div className="fail"><Icon name="info" size={16} />Relie ton compte Steam pour voir tes amis. <button className="link" onClick={onLink}>Relier Steam</button></div>}
      {error === 'private' && <div className="fail"><Icon name="info" size={16} />Ta liste d'amis Steam est privée : mets « Liste d'amis » en Public dans Steam, ou crée ta clé Steam dans Réglages › Boutiques.</div>}
      {error === 'network' && <div className="fail"><Icon name="info" size={16} />Erreur de connexion.</div>}
      {!friends && !error && <div className="g-skel"><span className="shimmer" /></div>}
      <div className="f-layout">
        <div className="f-list">
          <FriendRequests />
          <PulseFriends />
          {groups.map(([s, list]) => (
            <section key={s}>
              <span className="g-label">{STATE[s]} · {list.length}</span>
              {list.map((f, i) => (
                <motion.button key={f.steamId} className={`f-row ${sel && sel.steamId === f.steamId ? 'on' : ''}`} onClick={() => setSel(f)} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: Math.min(i, 12) * 0.02, duration: 0.35, ease }}>
                  <FriendAvatar f={f} />
                  <div><b>{f.name}</b><small className={f.state}>{f.state === 'ingame' && f.game ? f.game : STATE[f.state]}</small></div>
                </motion.button>
              ))}
            </section>
          ))}
        </div>
        <AnimatePresence mode="wait">
          {sel && <FriendPanel key={sel.steamId} f={sel} games={games} onPlay={onPlay} onInstall={onInstall} openGame={openGame} />}
        </AnimatePresence>
      </div>
    </div>
  );
}

// Amis Pulse : ceux qui ont Pulse, quel que soit leur launcher, avec ce à quoi ils jouent.
function PulseFriends() {
  const [list, setList] = useState(null);
  const [name, setName] = useState('');
  const [msg, setMsg] = useState(null);
  const load = () => pulseFriends().then(setList).catch(() => setList([]));
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, []);
  const add = async (e) => {
    e.preventDefault();
    try {
      const r = await pulseFriendAdd(name.trim());
      setMsg({ sent: 'Demande envoyée ✓', accepted: 'Vous êtes amis ✓', not_found: 'Aucun joueur Pulse avec ce pseudo.', self: "C'est toi !", auth: 'Connecte-toi à ton compte Pulse.' }[r] || r);
      if (r === 'sent' || r === 'accepted') setName('');
      load();
    } catch { setMsg('Connecte-toi à ton compte Pulse pour ajouter des amis.'); }
  };
  const respond = (id, ok) => pulseFriendRespond(id, ok).then(load).catch(() => {});
  const fresh = (f) => f.seen && Date.now() - new Date(f.seen).getTime() < 3 * 60e3;
  const state = (f) => (fresh(f) ? (f.game ? 'ingame' : 'online') : 'offline');
  const friends = (list || []).filter((f) => f.status === 'accepted').sort((a, b) => ['ingame', 'online', 'offline'].indexOf(state(a)) - ['ingame', 'online', 'offline'].indexOf(state(b)));
  const incoming = (list || []).filter((f) => f.status === 'pending' && f.incoming);
  return (
    <section>
      <span className="g-label">Amis Pulse · {friends.filter((f) => state(f) !== 'offline').length} en ligne</span>
      <form className="row" style={{ gap: 8 }} onSubmit={add}>
        <input className="input" style={{ flex: 1 }} value={name} onChange={(e) => setName(e.target.value)} placeholder="Pseudo Pulse d'un ami" aria-label="Ajouter un ami Pulse" spellCheck={false} />
        <button className="btn-ghost small" disabled={!name.trim()}>Ajouter</button>
      </form>
      {msg && <p className="muted" style={{ fontSize: 12 }}>{msg}</p>}
      {incoming.map((f) => (
        <div key={f.id} className="f-row"><FriendAvatar f={{ name: f.username, state: 'offline' }} /><div><b>{f.username}</b><small>Veut être ton ami sur Pulse</small></div>
          <span className="row" style={{ marginLeft: 'auto', gap: 6 }}><button className="btn-ghost small" onClick={() => respond(f.id, true)}>Accepter</button><button className="btn-ghost small" onClick={() => respond(f.id, false)}>Refuser</button></span></div>
      ))}
      {friends.map((f) => (
        <div key={f.id} className="f-row"><FriendAvatar f={{ name: f.username, state: state(f) }} /><div><b>{f.username}</b><small className={state(f)}>{state(f) === 'ingame' ? f.game : STATE[state(f)]}</small></div></div>
      ))}
    </section>
  );
}

// Ajouter un ami, accepter ou ignorer ses demandes : sans lancer Steam.
function FriendRequests() {
  const [reqs, setReqs] = useState(null);
  const [login, setLogin] = useState(false);
  const [add, setAdd] = useState('');
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const load = (interactive) => api.friendAction('list', null, interactive).then((r) => { setLogin(!!r.login); setReqs(r.requests || []); }).catch((e) => setMsg(String(e)));
  useEffect(() => { load(false); }, []);
  const act = async (action, target, done) => {
    setBusy(target + action); setMsg(null);
    try { await api.friendAction(action, target); setMsg(done); if (action === 'add') setAdd(''); await load(true); } catch (e) { setMsg(String(e)); }
    setBusy(null);
  };
  const incoming = (reqs || []).filter((r) => r.incoming), sent = (reqs || []).filter((r) => !r.incoming);
  const Row = ({ r, children }) => <div className="f-row"><FriendAvatar f={{ ...r, state: 'offline' }} /><div><b>{r.name}</b><small>{r.incoming ? 'Veut être ton ami' : 'Demande envoyée'}</small></div><span className="row" style={{ marginLeft: 'auto', gap: 6 }}>{children}</span></div>;
  return (
    <section>
      <span className="g-label">Ajouter un ami</span>
      <form className="row" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); if (add.trim()) act('add', add.trim(), 'Demande envoyée ✓'); }}>
        <input className="input" style={{ flex: 1 }} value={add} onChange={(e) => setAdd(e.target.value)} placeholder="Lien, code ami ou pseudo Steam" aria-label="Ajouter un ami Steam" spellCheck={false} />
        <button className="btn-ghost small" disabled={!!busy || !add.trim()}>Ajouter</button>
      </form>
      {msg && <p className="muted" style={{ fontSize: 12 }}>{msg}</p>}
      {login && <p className="muted" style={{ fontSize: 12 }}>Connecte-toi une fois à Steam pour voir tes demandes d'amis. <button className="link" onClick={() => load(true)}>Se connecter</button></p>}
      {incoming.length > 0 && <span className="g-label" style={{ marginTop: 12 }}>Demandes reçues · {incoming.length}</span>}
      {incoming.map((r) => <Row key={r.steamId} r={r}><button className="btn-ghost small" disabled={!!busy} onClick={() => act('accept', r.steamId, `${r.name} est ton ami ✓`)}>Accepter</button><button className="btn-ghost small" disabled={!!busy} onClick={() => act('ignore', r.steamId, 'Demande ignorée')}>Ignorer</button></Row>)}
      {sent.length > 0 && <span className="g-label" style={{ marginTop: 12 }}>Demandes envoyées · {sent.length}</span>}
      {sent.map((r) => <Row key={r.steamId} r={r}><button className="btn-ghost small" disabled={!!busy} onClick={() => act('cancel', r.steamId, 'Demande annulée')}>Annuler</button></Row>)}
    </section>
  );
}

function FriendPanel({ f, games, onPlay, onInstall, openGame }) {
  const [common, setCommon] = useState(null);
  useEffect(() => { api.friendCommon(f.steamId).then(setCommon).catch(() => setCommon({ games: [], error: 'network' })); }, [f.steamId]);
  const mine = (appId) => games.find((g) => g.key === `steam:${appId}`);
  return (
    <motion.aside className="f-panel glass" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 10 }} transition={{ duration: 0.35, ease }}>
      <div className="f-head">
        <FriendAvatar f={f} size={64} />
        <div><h2>{f.name}</h2><small className={f.state}>{f.state === 'ingame' && f.game ? `Joue à ${f.game}` : STATE[f.state]}</small></div>
      </div>
      <div className="row">
        <button className="btn-play small-play" onClick={() => api.steamChat()}><Icon name="chat" size={16} />Inviter / discuter</button>
        {f.state === 'ingame' && <button className="btn-ghost" onClick={() => api.steamOpen(`steam://friends/joingame/${f.steamId}`)}><Icon name="join" size={16} />Rejoindre sa partie</button>}
        <button className="btn-ghost" onClick={() => api.steamOpen(`steam://url/SteamIDPage/${f.steamId}`)}>Profil</button>
      </div>
      <span className="g-label" style={{ marginTop: 18 }}>Vos jeux en commun</span>
      {!common && <div className="g-skel" style={{ height: 90 }}><span className="shimmer" /></div>}
      {common && common.error && <p className="muted">{common.error === 'private' ? 'Ses jeux sont privés.' : 'Erreur de connexion.'}</p>}
      {common && !common.error && common.games.length === 0 && <p className="muted">Aucun jeu en commun.</p>}
      <div className="f-common">
        {common && common.games.map((c) => {
          const g = mine(c.appId);
          return (
            <div key={c.appId} className="f-game">
              <img src={`https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${c.appId}/header.jpg`} alt="" loading="lazy" onClick={() => g && openGame(g)} />
              <div><b>{c.name}</b><small>{c.minutes ? `${playtime(c.minutes)} pour ${f.name}` : 'Jamais joué par ton ami'}</small></div>
              {g && (g.installed ? <button className="btn-round glass sm" aria-label={`Jouer à ${c.name}`} onClick={() => onPlay(g)}><Icon name="play" size={13} /></button> : <button className="btn-round glass sm" aria-label={`Installer ${c.name}`} onClick={() => onInstall(g)}><Icon name="download" size={15} /></button>)}
            </div>
          );
        })}
      </div>
    </motion.aside>
  );
}
