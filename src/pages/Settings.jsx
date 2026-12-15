import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Icon } from '../ui/Icons.jsx';
import { Avatar } from '../ui/Chrome.jsx';
import { api } from '../api.js';
import { platformName, PLATFORMS } from '../format.js';

const ease = [0.22, 1, 0.36, 1];

export function Settings({ profile, email, platforms, onLogout, onLogin, onRescan, update, onUpdate, updating, onCheckUpdate }) {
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
        {panel(1, <SteamPanel />)}
        {panel(2, <>
          <h2>Plateformes</h2>
          <p>Active les boutiques dont tu veux voir les jeux. Pour en ajouter une, ouvre son launcher, connecte-toi, puis « Rechercher à nouveau ».</p>
          <PlatformList />
          <div className="row" style={{ marginTop: 14 }}>
            <button className="btn-ghost" onClick={rescan} disabled={scanning}><Icon name="refresh" size={16} className={scanning ? 'spin' : ''} />{scanning ? 'Recherche…' : 'Rechercher à nouveau'}</button>
          </div>
        </>)}
        {panel(3, <>
          <h2>Images des jeux</h2>
          <p>Pulse prend les images officielles (Steam, Epic) puis cherche le même jeu sur le magasin Steam. Pour les jeux qui n'y sont pas, ajoute une clé SteamGridDB, la base d'images de jeux gratuite : <a onClick={() => api.openExternal('https://www.steamgriddb.com/profile/preferences/api')}>créer ma clé</a>.</p>
          <div className="row">
            <input className="input" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Clé API SteamGridDB" aria-label="Clé API SteamGridDB" spellCheck={false} />
            <button className="btn-ghost" onClick={save}>Enregistrer</button>
            {saved && <span className="ok">Enregistrée · images en cours de recherche</span>}
          </div>
        </>)}
        {panel(4, <>
          <h2>Mises à jour</h2>
          <p>Pulse {s ? s.version : ''}{update && update.current ? ` (${update.current})` : ''} · vérifie tout seul au démarrage et toutes les 30 minutes, puis s'installe et redémarre en un clic.</p>
          <div className="row">
            {update && update.available
              ? <button className="btn-play" style={{ height: 44, padding: '0 22px', fontSize: 14 }} onClick={onUpdate} disabled={updating}><Icon name="download" size={16} />{updating ? 'Mise à jour…' : `Installer la mise à jour (${update.latest})`}</button>
              : <span className="ok">{update ? 'Pulse est à jour' : 'Vérification…'}</span>}
            <button className="btn-ghost" onClick={onCheckUpdate}><Icon name="refresh" size={16} />Vérifier</button>
          </div>
        </>)}
      </div>
    </div>
  );
}

function SteamPanel() {
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState('');
  useEffect(() => { api.steamStatus().then(setSt); }, []);
  const run = async (fn) => { setBusy(true); try { setSt(await fn()); } finally { setBusy(false); } };
  if (!st) return <h2>Compte Steam</h2>;
  const c = st.connected;
  return (
    <>
      <h2>Compte Steam</h2>
      <p>Connecte ton compte Steam pour voir <b>tous</b> tes jeux, même ceux jamais installés sur ce PC, et les installer depuis Pulse. Steam télécharge le jeu en arrière-plan ; la progression s'affiche ici.</p>
      {c ? (
        <>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div className="steam-acc">
              <span className="steam-badge"><Icon name="steam" size={24} /></span>
              <div><b style={{ display: 'block', fontSize: 16 }}>{c.persona}</b><small style={{ color: 'var(--faint)' }}>{c.error ? 'Liste des jeux non récupérée' : `${c.count} jeux possédés`}</small></div>
            </div>
            <div className="row">
              <button className="btn-ghost" disabled={busy} onClick={() => run(() => api.steamConnect(c.steamId, c.persona))}><Icon name="refresh" size={16} className={busy ? 'spin' : ''} />Actualiser</button>
              <button className="btn-ghost" disabled={busy} onClick={() => run(api.steamLogin)}>Changer de compte</button>
              <button className="btn-ghost" disabled={busy} onClick={() => run(api.steamDisconnect)}>Déconnecter</button>
            </div>
          </div>
          {c.error === 'private' && <div className="warn">Ton profil Steam cache tes jeux. Dans Steam : Profil › Modifier le profil › Paramètres de confidentialité › « Détails des jeux » sur Public. Ou ajoute une clé API Steam ci-dessous.</div>}
          {c.error && c.error !== 'private' && <div className="warn">Steam ne répond pas pour l'instant ({c.error}). Réessaie avec Actualiser.</div>}
        </>
      ) : (
        <div className="row">
          {st.local.slice(0, 3).map((a) => (
            <button key={a.steamId} className="btn-ghost" disabled={busy} onClick={() => run(() => api.steamConnect(a.steamId, a.persona))}><Icon name="steam" size={16} />Utiliser {a.persona}</button>
          ))}
          <button className="btn-play" style={{ height: 44, padding: '0 22px', fontSize: 14 }} disabled={busy} onClick={() => run(api.steamLogin)}><Icon name="steam" size={17} />Se connecter avec Steam</button>
        </div>
      )}
      <details className="adv">
        <summary>Clé API Steam (si ton profil doit rester privé)</summary>
        <p style={{ marginTop: 10 }}>Crée une clé gratuite sur <a onClick={() => api.openExternal('https://steamcommunity.com/dev/apikey')}>steamcommunity.com/dev/apikey</a> (domaine : localhost). Elle reste sur ce PC.</p>
        <div className="row">
          <input className="input" value={key} onChange={(e) => setKey(e.target.value)} placeholder={st.hasApiKey ? 'Clé enregistrée' : 'Clé API Steam'} aria-label="Clé API Steam" spellCheck={false} />
          <button className="btn-ghost" disabled={busy} onClick={() => run(() => api.steamApiKey(key))}>Enregistrer</button>
        </div>
      </details>
    </>
  );
}

function PlatformList() {
  const [list, setList] = useState(null);
  useEffect(() => { api.platformsStatus().then(setList); }, []);
  if (!list) return null;
  return (
    <div className="plat-list">
      {list.map((p) => (
        <div key={p.platform} className={`plat ${p.enabled ? '' : 'off'}`}>
          <div className="plat-top">
            <b>{platformName(p.platform)}</b>
            <button className={`switch ${p.enabled ? 'on' : ''}`} role="switch" aria-checked={p.enabled} aria-label={`Afficher ${platformName(p.platform)}`} onClick={async () => setList(await api.platformsSet(p.platform, !p.enabled))}><i /></button>
          </div>
          <small>{p.count ? `${p.count} jeu${p.count > 1 ? 'x' : ''}` : 'Aucun jeu trouvé'}</small>
          <button className="link plat-open" onClick={() => api.openLauncher(p.platform)}>Ouvrir le launcher ↗</button>
        </div>
      ))}
    </div>
  );
}
