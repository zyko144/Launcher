import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Icon } from '../ui/Icons.jsx';
import { api } from '../api.js';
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
        <button className="btn-play small-play" onClick={() => api.steamOpen(`steam://friends/message/${f.steamId}`)}><Icon name="chat" size={16} />Inviter / discuter</button>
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
