import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Icon } from '../ui/Icons.jsx';
import { Avatar } from '../ui/Chrome.jsx';
import { api } from '../api.js';
import { platformName, PLATFORMS } from '../format.js';

const ease = [0.22, 1, 0.36, 1];

export function Settings({ profile, email, platforms, onLogout, onLogin, onRescan }) {
  const [s, setS] = useState(null);
  const [key, setKey] = useState('');
  const [saved, setSaved] = useState(false);
  const [scanning, setScanning] = useState(false);
  useEffect(() => { api.getSettings().then((x) => { setS(x); setKey(x.steamGridDbKey || ''); }); }, []);
  const detected = (platforms && platforms.detected) || {};
  const save = async () => { await api.setSettings({ steamGridDbKey: key }); setSaved(true); setTimeout(() => setSaved(false), 2500); };
  const rescan = async () => { setScanning(true); await onRescan(); setScanning(false); };
  const panel = (i, children) => (
    <motion.section className="panel glass" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06, duration: 0.5, ease }}>{children}</motion.section>
  );
  return (
    <div className="page-scroll">
      <div className="lib-head"><h1>Réglages</h1></div>
      <div className="settings">
        {panel(0, <>
          <h2>Compte</h2>
          {profile ? (
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="row"><Avatar profile={profile} size={48} /><div><b style={{ display: 'block', fontSize: 16 }}>{profile.username}</b><small style={{ color: 'var(--faint)' }}>{email} · temps de jeu et favoris synchronisés</small></div></div>
              <button className="btn-ghost" onClick={onLogout}><Icon name="logout" size={16} />Se déconnecter</button>
            </div>
          ) : (
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <p style={{ margin: 0 }}>Tu utilises Pulse sans compte : rien n'est sauvegardé en ligne.</p>
              <button className="btn-ghost" onClick={onLogin}><Icon name="user" size={16} />Se connecter</button>
            </div>
          )}
        </>)}
        {panel(1, <>
          <h2>Plateformes détectées</h2>
          <p>Pulse lit les jeux installés par chaque launcher, sans rien modifier. Steam et Epic sont démarrés en arrière-plan, sans fenêtre, quand un de leurs jeux est lancé. Les jeux GOG démarrent directement.</p>
          <div className="plat-list">
            {Object.keys(PLATFORMS).map((p) => (
              <div key={p} className={`plat ${detected[p] ? '' : 'off'}`}><b>{platformName(p)}</b><small>{detected[p] ? `${detected[p]} jeu${detected[p] > 1 ? 'x' : ''}` : 'Non trouvé'}</small></div>
            ))}
          </div>
          <div className="row" style={{ marginTop: 14 }}>
            <button className="btn-ghost" onClick={rescan} disabled={scanning}><Icon name="refresh" size={16} className={scanning ? 'spin' : ''} />{scanning ? 'Recherche…' : 'Rechercher à nouveau'}</button>
          </div>
        </>)}
        {panel(2, <>
          <h2>Images des jeux</h2>
          <p>Pulse prend les images officielles (Steam, Epic) puis cherche le même jeu sur le magasin Steam. Pour les jeux qui n'y sont pas, ajoute une clé SteamGridDB, la base d'images de jeux gratuite : <a onClick={() => api.openExternal('https://www.steamgriddb.com/profile/preferences/api')}>créer ma clé</a>.</p>
          <div className="row">
            <input className="input" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Clé API SteamGridDB" aria-label="Clé API SteamGridDB" spellCheck={false} />
            <button className="btn-ghost" onClick={save}>Enregistrer</button>
            {saved && <span className="ok">Enregistrée · images en cours de recherche</span>}
          </div>
        </>)}
        {panel(3, <>
          <h2>À propos</h2>
          <p style={{ margin: 0 }}>Pulse {s ? s.version : ''} · un seul launcher pour tous tes jeux.</p>
        </>)}
      </div>
    </div>
  );
}
