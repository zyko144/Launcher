import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Icon } from '../ui/Icons.jsx';
import { api } from '../api.js';
import { simpleError } from '../errors.js';
import { pulseFriends, pulseFriendAdd, pulseFriendRespond, pulseMessages, pulseSend } from '../cloud.js';
import { GameArt } from '../ui/GameArt.jsx';
import { playtime, hashHue } from '../format.js';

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

// Amis Steam et Pulse : qui joue à quoi en premier, discuter, rejoindre, et les jeux en commun pour lancer une partie ensemble.
export function Friends({ friends, error, games, onPlay, onInstall, openGame, onLink }) {
  const [open, setOpen] = useState(null); // { steam } ou { pulse }
  const pulse = usePulseFriends();
  const all = [
    ...(friends || []).map((f) => ({ id: `s${f.steamId}`, f, via: 'Steam', open: { steam: f } })),
    ...pulse.friends.map((p) => ({ id: `p${p.id}`, f: { name: p.username, avatar: p.avatar_url, state: pulseState(p), game: p.game }, via: 'Pulse', unread: p.unread, open: { pulse: p } })),
  ];
  const online = all.filter((x) => x.f.state !== 'offline').length;
  const artOf = (name) => name && games.find((g) => g.title.toLowerCase() === name.toLowerCase());
  const isOpen = (x) => open && (x.open.steam ? open.steam?.steamId === x.f.steamId : open.pulse?.id === x.open.pulse.id);
  return (
    <div className="page-scroll">
      <div className="lib-head"><h1>Amis</h1><span className="count">{online ? `${online} en ligne` : 'Personne en ligne'}</span></div>
      {error === 'no_account' && <div className="fail"><Icon name="info" size={16} />Relie ton compte Steam pour voir tes amis. <button className="link" onClick={onLink}>Relier Steam</button></div>}
      {error === 'private' && <div className="fail"><Icon name="info" size={16} />Ta liste d'amis Steam est privée : mets « Liste d'amis » en Public dans Steam, ou crée ta clé Steam dans Réglages › Boutiques.</div>}
      {error === 'network' && <div className="fail"><Icon name="info" size={16} />Erreur de connexion.</div>}
      <div className="f-layout">
        <div className="f-main">
          {!friends && !error && <div className="g-skel"><span className="shimmer" /></div>}
          {friends && !all.length && <div className="f-none"><b>Pas encore d'amis ici</b><span>Ajoute quelqu'un à droite avec son pseudo Steam ou Pulse.</span></div>}
          {['ingame', 'online', 'offline'].map((st) => {
            const list = all.filter((x) => x.f.state === st);
            return list.length > 0 && (
              <section key={st}>
                <h2 className="f-title">{STATE[st]}<span>{list.length}</span></h2>
                <div className={`f-grid ${st}`}>
                  {list.map((x) => {
                    const g = st === 'ingame' && artOf(x.f.game);
                    return (
                      <button key={x.id} className={`f-card ${isOpen(x) ? 'on' : ''}`} aria-pressed={!!isOpen(x)} onClick={() => setOpen(isOpen(x) ? null : x.open)}>
                        {st === 'ingame' && <div className="f-art">{g ? <GameArt game={g} kind="bare" /> : null}</div>}
                        <div className="f-who"><FriendAvatar f={x.f} size={st === 'ingame' ? 40 : 34} /><div><b>{x.f.name}</b><small className={st}>{st === 'ingame' && x.f.game ? x.f.game : x.via}</small></div>{x.unread > 0 && <span className="badge">{x.unread}</span>}</div>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
        <div className="f-side">
          <AnimatePresence mode="wait">
            {open?.pulse && <PulseChat key={open.pulse.id} f={open.pulse} onClose={() => setOpen(null)} />}
            {open?.steam && <FriendPanel key={open.steam.steamId} f={open.steam} games={games} onPlay={onPlay} onInstall={onInstall} openGame={openGame} onClose={() => setOpen(null)} />}
          </AnimatePresence>
          <AddFriends pulse={pulse} />
        </div>
      </div>
    </div>
  );
}

const pulseState = (f) => (f.seen && Date.now() - new Date(f.seen).getTime() < 3 * 60e3 ? (f.game ? 'ingame' : 'online') : 'offline');
// Amis Pulse : ceux qui ont Pulse, quel que soit leur launcher, avec ce à quoi ils jouent.
function usePulseFriends() {
  const [list, setList] = useState([]);
  const load = () => pulseFriends().then((l) => setList(l || [])).catch(() => setList([]));
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, []);
  return { load, friends: list.filter((f) => f.status === 'accepted'), incoming: list.filter((f) => f.status === 'pending' && f.incoming) };
}

// Ajouter un ami, accepter ou ignorer ses demandes : Steam (sans le lancer) et Pulse au même endroit.
function AddFriends({ pulse }) {
  const [via, setVia] = useState('Steam');
  const [reqs, setReqs] = useState([]);
  const [login, setLogin] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const load = (interactive) => api.friendAction('list', null, interactive).then((r) => { setLogin(!!r.login); setReqs(r.requests || []); }).catch((e) => setMsg(simpleError(e)));
  useEffect(() => { load(false); }, []);
  const act = async (action, target, done) => {
    setBusy(target + action); setMsg(null);
    try { await api.friendAction(action, target); setMsg(done); if (action === 'add') setName(''); await load(true); } catch (e) { setMsg(simpleError(e)); }
    setBusy(null);
  };
  const add = async (e) => {
    e.preventDefault();
    const who = name.trim();
    if (!who) return;
    if (via === 'Steam') { act('add', who, 'Demande envoyée'); return; }
    try {
      const r = await pulseFriendAdd(who);
      setMsg({ sent: 'Demande envoyée', accepted: 'Vous êtes amis', not_found: 'Aucun joueur Pulse avec ce pseudo.', self: "C'est toi !", auth: 'Connecte-toi à ton compte Pulse.' }[r] || r);
      if (r === 'sent' || r === 'accepted') setName('');
      pulse.load();
    } catch { setMsg('Connecte-toi à ton compte Pulse pour ajouter des amis.'); }
  };
  const respond = (id, ok) => pulseFriendRespond(id, ok).then(pulse.load).catch(() => setMsg('Erreur de connexion, réessaie.'));
  const incoming = reqs.filter((r) => r.incoming), sent = reqs.filter((r) => !r.incoming);
  const Row = ({ f, note, children }) => <div className="f-row"><FriendAvatar f={{ ...f, state: 'offline' }} /><div><b>{f.name}</b><small>{note}</small></div><span className="row f-act">{children}</span></div>;
  return (
    <aside className="f-panel glass">
      {(incoming.length > 0 || pulse.incoming.length > 0) && <h2 className="f-title">Demandes reçues<span>{incoming.length + pulse.incoming.length}</span></h2>}
      {incoming.map((r) => <Row key={r.steamId} f={r} note="Steam"><button className="btn-ghost small" disabled={!!busy} onClick={() => act('accept', r.steamId, `${r.name} est ton ami`)}>Accepter</button><button className="btn-ghost small" disabled={!!busy} onClick={() => act('ignore', r.steamId, 'Demande ignorée')}>Ignorer</button></Row>)}
      {pulse.incoming.map((f) => <Row key={f.id} f={{ name: f.username, avatar: f.avatar_url }} note="Pulse"><button className="btn-ghost small" onClick={() => respond(f.id, true)}>Accepter</button><button className="btn-ghost small" onClick={() => respond(f.id, false)}>Refuser</button></Row>)}
      <div className="f-addhead"><h2 className="f-title">Ajouter un ami</h2>
        <div className="seg">{['Steam', 'Pulse'].map((v) => <button key={v} type="button" className={via === v ? 'on' : ''} aria-pressed={via === v} onClick={() => { setVia(v); setMsg(null); }}>{v}</button>)}</div>
      </div>
      <form className="row f-add" onSubmit={add}>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={via === 'Steam' ? 'Pseudo, lien ou code ami' : 'Pseudo Pulse'} aria-label={`Ajouter un ami ${via}`} spellCheck={false} />
        <button className="btn-ghost" disabled={!!busy || !name.trim()}>Ajouter</button>
      </form>
      {msg && <p className="fine" role="status">{msg}</p>}
      {via === 'Steam' && login && <p className="fine">Connecte-toi une fois à Steam pour voir tes demandes d'amis. <button className="link" onClick={() => load(true)}>Se connecter</button></p>}
      {sent.length > 0 && <h2 className="f-title">Demandes envoyées<span>{sent.length}</span></h2>}
      {sent.map((r) => <Row key={r.steamId} f={r} note="En attente"><button className="btn-ghost small" disabled={!!busy} onClick={() => act('cancel', r.steamId, 'Demande annulée')}>Annuler</button></Row>)}
    </aside>
  );
}

// Discussion entre amis Pulse : rafraîchie toutes les 4 s tant qu'elle est ouverte.
function PulseChat({ f, onClose }) {
  const [msgs, setMsgs] = useState(null);
  const [text, setText] = useState('');
  const [err, setErr] = useState(null);
  const end = useRef(null);
  const load = () => pulseMessages(f.id).then(setMsgs).catch(() => setErr('Messages indisponibles.'));
  useEffect(() => { load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, [f.id]);
  useEffect(() => { end.current && end.current.scrollIntoView({ block: 'end' }); }, [msgs && msgs.length]);
  const send = async (e) => {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    setText('');
    try { await pulseSend(f.id, body); load(); } catch { setErr("Message non envoyé : vous devez être amis sur Pulse."); setText(body); }
  };
  return (
    <motion.aside className="f-panel glass" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 10 }} transition={{ duration: 0.35, ease }} style={{ display: 'flex', flexDirection: 'column' }}>
      <div className="f-head"><FriendAvatar f={{ name: f.username, avatar: f.avatar_url, state: 'online' }} size={48} /><div><h2>{f.username}</h2><small>{f.game ? `Joue à ${f.game}` : 'Ami Pulse'}</small></div><button className="btn-round glass sm f-close" aria-label="Fermer" onClick={onClose}><Icon name="close" size={14} /></button></div>
      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, padding: '12px 0', minHeight: 240, maxHeight: '55vh' }}>
        {msgs && msgs.length === 0 && <p className="muted">Pas encore de message. Dis bonjour !</p>}
        {(msgs || []).map((m) => (
          <div key={m.id} style={{ alignSelf: m.mine ? 'flex-end' : 'flex-start', maxWidth: '78%', padding: '8px 12px', borderRadius: 14, background: m.mine ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.06)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.body}</div>
        ))}
        <span ref={end} />
      </div>
      {err && <p className="fine">{err}</p>}
      <form className="row" style={{ gap: 8 }} onSubmit={send}>
        <input className="input" style={{ flex: 1 }} value={text} onChange={(e) => setText(e.target.value)} placeholder={`Message à ${f.username}`} aria-label="Message" maxLength={2000} />
        <button className="btn-play small-play" disabled={!text.trim()}>Envoyer</button>
      </form>
    </motion.aside>
  );
}

function FriendPanel({ f, games, onPlay, onInstall, openGame, onClose }) {
  const [common, setCommon] = useState(null);
  useEffect(() => { api.friendCommon(f.steamId).then(setCommon).catch(() => setCommon({ games: [], error: 'network' })); }, [f.steamId]);
  const mine = (appId) => games.find((g) => g.key === `steam:${appId}`);
  return (
    <motion.aside className="f-panel glass" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 10 }} transition={{ duration: 0.35, ease }}>
      <div className="f-head">
        <FriendAvatar f={f} size={64} />
        <div><h2>{f.name}</h2><small className={f.state}>{f.state === 'ingame' && f.game ? `Joue à ${f.game}` : STATE[f.state]}</small></div>
        <button className="btn-round glass sm f-close" aria-label="Fermer" onClick={onClose}><Icon name="close" size={14} /></button>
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
              <img src={`https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${c.appId}/header.jpg`} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} onClick={() => g && openGame(g)} />
              <div><b>{c.name}</b><small>{c.minutes ? `${playtime(c.minutes)} pour ${f.name}` : 'Jamais joué par ton ami'}</small></div>
              {g && (g.installed ? <button className="btn-round glass sm" aria-label={`Jouer à ${c.name}`} onClick={() => onPlay(g)}><Icon name="play" size={13} /></button> : <button className="btn-round glass sm" aria-label={`Installer ${c.name}`} onClick={() => onInstall(g)}><Icon name="download" size={15} /></button>)}
            </div>
          );
        })}
      </div>
    </motion.aside>
  );
}
