import { useEffect, useState } from 'react';
import { EpicPaste } from '../ui/EpicPaste.jsx';
import { motion, AnimatePresence, LayoutGroup } from 'framer-motion';
import { Icon } from '../ui/Icons.jsx';
import { Avatar } from '../ui/Chrome.jsx';
import { PlatformIcon } from '../ui/PlatformIcon.jsx';
import { api } from '../api.js';
import { platformName, relative } from '../format.js';
import { simpleError } from '../errors.js';
import { setAvatar, clearAvatar, useSteamAvatar } from '../cloud.js';
import { HoldButton } from '../ui/HoldButton.jsx';

const ease = [0.22, 1, 0.36, 1];
const TABS = [
  { id: 'stores', label: 'Boutiques' },
  { id: 'account', label: 'Compte Pulse' },
  { id: 'library', label: 'Bibliothèque' },
  { id: 'images', label: 'Images' },
  { id: 'play', label: 'En jeu' },
  { id: 'updates', label: 'Mises à jour' },
];

export function Settings(props) {
  const [tab, setTab] = useState(props.tab || 'stores');
  return (
    <div className="page-scroll">
      <div className="lib-head"><h1>Réglages</h1>{props.onGuide && <button className="btn-ghost small" style={{ marginLeft: 'auto' }} onClick={props.onGuide}><Icon name="info" size={14} />Guide de démarrage</button>}</div>
      <LayoutGroup id="settings-tabs">
        <div className="tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      </LayoutGroup>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div key={tab} className="settings" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.35, ease }}>
          {tab === 'stores' && <Stores onRescan={props.onRescan} />}
          {tab === 'account' && <Account {...props} />}
          {tab === 'library' && <LibrarySettings onRescan={props.onRescan} />}
          {tab === 'images' && <Images />}
          {tab === 'play' && <PlaySettings />}
          {tab === 'updates' && <Updates {...props} />}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function Panel({ children, i = 0 }) {
  return <motion.section className="panel glass" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05, duration: 0.45, ease }}>{children}</motion.section>;
}

function Steps({ items }) {
  return <ol className="steps">{items.map((s, i) => <li key={i} className={s.done ? 'done' : ''}><span>{s.done ? <Icon name="check" size={13} stroke={2.8} /> : i + 1}</span><div>{s.text}</div></li>)}</ol>;
}

// ---------- Boutiques ----------
function Stores({ onRescan }) {
  const [st, setSt] = useState(null);
  const [plats, setPlats] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState(null);
  const [epicSt, setEpicSt] = useState(null);
  const reload = async () => { setSt(await api.steamStatus()); setPlats(await api.platformsStatus()); api.epicStatus().then(setEpicSt).catch(() => {}); };
  useEffect(() => { reload(); }, []);
  const run = async (name, fn) => {
    setBusy(name); setErr(null);
    try { const r = await fn(); if (r && r.accounts) setSt(r); setPlats(await api.platformsStatus()); }
    catch (e) { setErr(simpleError(e)); }
    finally { setBusy(''); }
  };
  if (!st || !plats) return <Panel><div className="g-skel"><span className="shimmer" /></div></Panel>;
  const epic = plats.find((p) => p.platform === 'epic') || { count: 0 };
  const others = plats.filter((p) => p.platform !== 'steam' && p.platform !== 'epic');
  const anyPrivate = st.accounts.some((a) => a.error === 'private' || a.partial);
  return (
    <>
      <Panel i={0}>
        <div className="store-head"><PlatformIcon platform="steam" size={30} /><div><h2>Steam</h2><p>Tous les jeux de tes comptes. Les heures affichées sont celles du compte <b>principal</b>. Un jeu d'un autre compte se lance quand même : Pulse connecte Steam au bon compte tout seul.</p></div></div>
        {st.accounts.length === 0 && (
          <Steps items={[
            { text: <>Choisis ton compte ci-dessous (Pulse voit les comptes déjà connectés dans Steam sur ce PC).</> },
            { text: <>Dans Steam, mets <b>Détails des jeux</b> en <b>Public</b> : Profil › Modifier le profil › Paramètres de confidentialité.</> },
            { text: <>Clique sur <b>Actualiser</b> : tes jeux et tes heures arrivent.</> },
          ]} />
        )}
        <div className="acc-list">
          {st.accounts.map((a) => (
            <div key={a.steamId} className={`acc ${a.error ? 'bad' : ''}`}>
              <span className="acc-dot" />
              <div className="acc-info">
                <b>{a.persona}{a.primary && <span className="step-tag">principal</span>}{a.active && <span className="step-tag soft">connecté dans Steam</span>}</b>
                <small>
                  {a.error === 'private' ? 'Profil privé : jeux non visibles' : a.error === 'network' ? 'Erreur de connexion' : a.partial ? `Seulement ${a.count} jeu${a.count > 1 ? 'x' : ''} visible${a.count > 1 ? 's' : ''} : profil privé, crée une clé avec ce compte` : `${a.count} jeux · ${a.hours.toLocaleString('fr-FR')} h${a.primary ? '' : ' (non comptées)'}`}
                  {a.fetchedAt && !a.error ? ` · mis à jour ${relative(a.fetchedAt)}` : ''}
                </small>
              </div>
              {!a.primary && st.accounts.length > 1 && <button className="btn-ghost small" disabled={!!busy} onClick={() => run('p' + a.steamId, () => api.steamSetPrimary(a.steamId))}><Icon name="star" size={14} />Principal</button>}
              <button className="btn-ghost small" disabled={!!busy} onClick={() => run('r' + a.steamId, () => api.steamConnect(a.steamId, a.persona))}><Icon name="refresh" size={14} className={busy === 'r' + a.steamId ? 'spin' : ''} />Actualiser</button>
              <button className="btn-ghost small" disabled={!!busy} onClick={() => run('d' + a.steamId, () => api.steamDisconnect(a.steamId))}>Retirer</button>
            </div>
          ))}
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          {st.local.map((a) => (
            <button key={a.steamId} className="btn-play small-play" disabled={!!busy} onClick={() => run('a' + a.steamId, () => api.steamConnect(a.steamId, a.persona))}>
              <Icon name="plus" size={16} />{busy === 'a' + a.steamId ? 'Ajout…' : `Ajouter ${a.persona}`}
            </button>
          ))}
          <button className="btn-ghost" disabled={!!busy} onClick={() => run('login', api.steamLogin)}><Icon name="user" size={15} />Ajouter un autre compte</button>
        </div>
        {(anyPrivate || st.hasApiKey) && (
          <div className="key-box">
            <b>{st.hasApiKey ? 'Clé Steam active' : 'Ton profil doit rester privé ?'}</b>
            <p>Une clé Steam voit tous les jeux du compte qui l’a créée, même en privé. {st.keys ? `${st.keys} clé${st.keys > 1 ? 's' : ''} enregistrée${st.keys > 1 ? 's' : ''}. ` : ''}Pour un compte dont les jeux n’apparaissent pas : clique ci-dessous, connecte-toi <b>avec ce compte</b> dans la fenêtre, puis « Register ». Pulse récupère la clé tout seul.</p>
            <button className="btn-ghost" disabled={!!busy} onClick={() => run('key', api.steamKeyWizard)}><Icon name="key" size={15} />{busy === 'key' ? 'En attente de Steam…' : st.hasApiKey ? 'Ajouter la clé d’un autre compte' : 'Créer ma clé automatiquement'}</button>
          </div>
        )}
        {err && <div className="fail" style={{ marginTop: 12 }}><Icon name="info" size={16} />{err}</div>}
      </Panel>

      <Panel i={1}>
        <div className="store-head"><PlatformIcon platform="epic" size={30} /><div><h2>Epic Games <span className="step-tag">conseillé</span></h2><p>{epicSt && epicSt.account ? `Connecté : ${epicSt.account} · ${epic.count} jeux` : epic.count ? `${epic.count} jeux trouvés sur ce PC` : 'Pas encore connecté.'}</p></div></div>
        {!(epicSt && epicSt.account) && <Steps items={[
          { text: <>Clique sur <b>Se connecter à Epic</b> : la page officielle d’Epic s’ouvre, connecte-toi.</>, done: !!(epicSt && epicSt.account) },
          { text: <>Pulse récupère tous tes jeux Epic, même ceux pas installés.</>, done: !!(epicSt && epicSt.account) && epic.count > 0 },
          { text: <>Installe et lance-les depuis Pulse. Tu peux désinstaller le launcher Epic.</>, done: false },
        ]} />}
        <div className="row">
          {epicSt && epicSt.account
            ? <button className="btn-ghost" disabled={!!busy} onClick={() => run('epic', async () => setEpicSt(await api.epicLogout()))}>Déconnecter</button>
            : <button className="btn-play small-play" disabled={!!busy} onClick={() => run('epic', async () => { setEpicSt(await api.epicLogin()); })}>{busy === 'epic' ? 'En attente d’Epic…' : 'Se connecter à Epic'}</button>}
          <button className="btn-ghost" disabled={!!busy} onClick={() => run('epicscan', async () => { await onRescan(); })}><Icon name="refresh" size={15} className={busy === 'epicscan' ? 'spin' : ''} />Actualiser</button>
        </div>
        {!(epicSt && epicSt.account) && <EpicPaste onDone={(s) => { setEpicSt(s); onRescan(); }} onError={setErr} />}
      </Panel>

      <Panel i={2}>
        <h2>Autres boutiques</h2>
        <p>Les jeux installés sont trouvés tout seuls. Choisis ceux que tu veux voir.</p>
        <div className="plat-list">
          {others.map((p) => (
            <div key={p.platform} className={`plat ${p.enabled ? '' : 'off'}`}>
              <div className="plat-top">
                <span className="row" style={{ gap: 8 }}><PlatformIcon platform={p.platform} size={20} /><b>{platformName(p.platform)}</b></span>
                <button className={`switch ${p.enabled ? 'on' : ''}`} role="switch" aria-checked={p.enabled} aria-label={`Afficher ${platformName(p.platform)}`} onClick={async () => setPlats(await api.platformsSet(p.platform, !p.enabled))}><i /></button>
              </div>
              <small>{p.count ? `${p.count} jeu${p.count > 1 ? 'x' : ''}` : 'Aucun jeu trouvé'}</small>
              <button className="link plat-open" onClick={() => api.openLauncher(p.platform)}>Ouvrir le launcher ↗</button>
            </div>
          ))}
        </div>
      </Panel>
    </>
  );
}

// ---------- Compte Pulse ----------
function Account({ profile, email, onLogout, onLogin, onProfile }) {
  return (
    <>
    <Panel>
      <h2>Compte Pulse</h2>
      {profile ? (
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="row"><Avatar profile={profile} size={48} /><div><b style={{ display: 'block', fontSize: 16 }}>{profile.username}</b><small style={{ color: 'var(--faint)' }}>{email} · favoris et temps mesuré par Pulse synchronisés</small></div></div>
          <button className="btn-ghost" onClick={onLogout}><Icon name="logout" size={16} />Se déconnecter</button>
        </div>
      ) : (
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <p style={{ margin: 0 }}>Sans compte, rien n’est sauvegardé en ligne.</p>
          <button className="btn-ghost" onClick={onLogin}><Icon name="user" size={16} />Se connecter</button>
        </div>
      )}
    </Panel>
    {profile && <AvatarPicker profile={profile} onProfile={onProfile} />}
    </>
  );
}

// ---------- Bibliothèque ----------
function LibrarySettings({ onRescan }) {
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.diskStatus().then(setD); }, []);
  const scan = async () => { setBusy(true); try { setD(await api.diskScan()); } finally { setBusy(false); } };
  return (
    <>
      <Panel>
        <h2>Scan complet du PC</h2>
        <p>Pulse fouille tous tes disques pour retrouver les jeux que les launchers ont oubliés : bibliothèques Steam, jeux Epic, jeux GOG. Fait tout seul une fois par jour.</p>
        {d && (
          <div className="scan-stats">
            <div><b>{d.steamLibraries}</b><span>bibliothèques Steam</span></div>
            <div><b>{d.epic}</b><span>jeux Epic</span></div>
            <div><b>{d.gog}</b><span>jeux GOG</span></div>
            <div><b>{d.at ? relative(new Date(d.at).toISOString()) : 'jamais'}</b><span>dernier scan</span></div>
          </div>
        )}
        <div className="row">
          <button className="btn-play small-play" disabled={busy} onClick={scan}><Icon name="search" size={15} />{busy ? 'Scan en cours…' : 'Scanner tout le PC'}</button>
          {d && <label className="row check"><button className={`switch ${d.enabled ? 'on' : ''}`} role="switch" aria-checked={d.enabled} onClick={async () => setD(await api.diskScanEnable(!d.enabled))}><i /></button>Scan automatique</label>}
        </div>
      </Panel>
      <Panel i={1}>
        <h2>Relire les boutiques</h2>
        <p>Après une installation faite en dehors de Pulse.</p>
        <button className="btn-ghost" onClick={onRescan}><Icon name="refresh" size={16} />Rechercher à nouveau</button>
      </Panel>
    </>
  );
}

// ---------- Images ----------
function Images() {
  const [key, setKey] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => { api.getSettings().then((s) => setKey(s.steamGridDbKey || '')); }, []);
  return (
    <Panel>
      <h2>Images des jeux</h2>
      <p>Pulse prend les images officielles (Steam, Epic). Pour les jeux qui n’en ont pas, ajoute une clé SteamGridDB (gratuite) : crée un compte sur le site, puis Préférences › API.</p>
      <div className="row">
        <input className="input" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Clé SteamGridDB" aria-label="Clé SteamGridDB" spellCheck={false} />
        <button className="btn-ghost" onClick={async () => { await api.setSettings({ steamGridDbKey: key }); setSaved(true); setTimeout(() => setSaved(false), 2500); }}>Enregistrer</button>
        <button className="link" onClick={() => api.openExternal('https://www.steamgriddb.com/profile/preferences/api')}>Obtenir une clé ↗</button>
        {saved && <span className="ok">Enregistrée</span>}
      </div>
    </Panel>
  );
}

// ---------- En jeu : mode jeu, statut Discord ----------
function PlaySettings() {
  const [s, setS] = useState(null);
  const [id, setId] = useState('');
  const [cmd, setCmd] = useState('');
  const loginCmd = (name) => setCmd(name);
  useEffect(() => { api.getSettings().then((x) => { setS(x); setId(x.discordAppId || ''); }); }, []);
  const set = async (patch) => setS(await api.setSettings(patch));
  if (!s) return <Panel><div className="g-skel"><span className="shimmer" /></div></Panel>;
  return (
    <>
      <Panel i={0}>
        <div className="row-between"><div><h2>Lancer Pulse au démarrage du PC</h2><p>Pulse s'ouvre tout seul (réduit) quand tu allumes ton PC.</p></div>
          <button className={`switch ${s.autostart ? 'on' : ''}`} role="switch" aria-checked={s.autostart} onClick={() => set({ autostart: !s.autostart })}><i /></button></div>
      </Panel>
      <Panel i={0}>
        <div className="row-between"><div><h2>Pulse au premier plan</h2><p>Steam ne se lance plus avec Windows. Quand Pulse lance un jeu Steam, Steam reste caché en arrière-plan ; si c'est toi qui ouvres Steam ou Epic, Pulse n'y touche pas.</p></div>
          <button className={`switch ${s.forceFront ? 'on' : ''}`} role="switch" aria-checked={s.forceFront} onClick={() => set({ forceFront: !s.forceFront })}><i /></button></div>
      </Panel>
      <Panel i={0}>
        <h2>Téléchargeur Steam de Pulse</h2>
        <p>Installe et met à jour tes jeux Steam sans le client Steam (outil officiel SteamCMD de Valve). Connecte chaque compte une seule fois ; ton mot de passe est envoyé directement à Steam et n'est jamais enregistré par Pulse.</p>
        {(s.steamcmdAccounts || []).length === 0 && <p className="fine">Aucun compte Steam trouvé sur ce PC : connecte-toi une fois dans Steam.</p>}
        {(s.steamcmdAccounts || []).map((a) => (
          <div key={a.name} className="row-between" style={{ marginTop: 10 }}>
            <span><b>{a.persona}</b> <small className="muted">({a.name})</small></span>
            {a.ready ? <span className="muted">Connecté ✓</span> : <button className="btn-play small-play" onClick={() => loginCmd(a.name)}>Connecter</button>}
          </div>
        ))}
      </Panel>
      {cmd && <SteamCmdLogin account={(s.steamcmdAccounts || []).find((a) => a.name === cmd) || { name: cmd, persona: cmd }} onClose={async () => { setCmd(''); setS(await api.getSettings()); }} />}
      <Panel i={0}>
        <div className="row-between"><div><h2>Vitesse de téléchargement</h2><p>Limite les téléchargements de Pulse (Steam et Epic) pour garder du débit pour le reste.</p></div>
          <select className="input" style={{ width: 160 }} value={s.dlLimit || 0} onChange={(e) => set({ dlLimit: Number(e.target.value) })} aria-label="Vitesse maximale">
            {[0, 2, 5, 10, 20, 50].map((v) => <option key={v} value={v}>{v ? `${v} Mo/s max` : 'Sans limite'}</option>)}
          </select></div>
      </Panel>
      <Panel i={0}>
        <div className="row-between"><div><h2>Mode jeu</h2><p>Au lancement d'un jeu : Windows passe en performances maximales et le jeu devient prioritaire. Tout revient comme avant quand tu quittes.</p></div>
          <button className={`switch ${s.gameMode ? 'on' : ''}`} role="switch" aria-checked={s.gameMode} onClick={() => set({ gameMode: !s.gameMode })}><i /></button></div>
      </Panel>
      <Panel i={1}>
        <div className="row-between"><div><h2>Statut Discord</h2><p>Tes amis voient « Joue à » avec le jeu, son image, la boutique et le temps de jeu.</p></div>
          <button className={`switch ${s.discordStatus ? 'on' : ''}`} role="switch" aria-checked={s.discordStatus} onClick={() => set({ discordStatus: !s.discordStatus })}><i /></button></div>
        <Steps items={[
          { text: <>Va sur <button className="link" onClick={() => api.openExternal('https://discord.com/developers/applications')}>discord.com/developers/applications</button> et clique sur <b>New Application</b>, nomme-la <b>Pulse</b>.</>, done: !!s.discordAppId },
          { text: <>Copie l'<b>Application ID</b> (page General Information) et colle-le ici.</>, done: !!s.discordAppId },
        ]} />
        <div className="row">
          <input className="input" value={id} onChange={(e) => setId(e.target.value)} placeholder="Application ID (ex. 1234567890123456789)" aria-label="Application ID Discord" />
          <button className="btn-play small-play" disabled={id === (s.discordAppId || '')} onClick={() => set({ discordAppId: id })}>Enregistrer</button>
        </div>
      </Panel>
    </>
  );
}

// ---------- Mises à jour ----------
function Updates({ update, onUpdate, updating, onCheckUpdate }) {
  const [v, setV] = useState('');
  const [channel, setChannel] = useState('stable');
  useEffect(() => { api.getSettings().then((s) => { setV(s.version || ''); setChannel(s.channel || 'stable'); }).catch(() => {}); }, []);
  const pickChannel = async (c) => { setChannel(c); await api.setSettings({ channel: c }).catch(() => {}); onCheckUpdate(); };
  return (
    <Panel>
      <h2>Mises à jour</h2>
      <p>Pulse {v}{update && update.current ? ` (${update.current})` : ''} · vérifie tout seul au démarrage et toutes les 30 minutes. Si une nouvelle version ne démarre pas, l'ancienne revient toute seule.</p>
      <div className="chan" role="radiogroup" aria-label="Canal des mises à jour">
        <button role="radio" aria-checked={channel === 'stable'} className={channel === 'stable' ? 'on' : ''} onClick={() => pickChannel('stable')}>Stable<small>versions testées</small></button>
        <button role="radio" aria-checked={channel === 'beta'} className={channel === 'beta' ? 'on' : ''} onClick={() => pickChannel('beta')}>Bêta<small>chaque nouveauté en premier</small></button>
      </div>
      {update && update.failed && <p className="fine">La dernière version n'a pas démarré sur ce PC : Pulse est revenu à la précédente et attend la suivante.</p>}
      <div className="row">
        {update && update.available
          ? <button className="btn-play small-play" onClick={onUpdate} disabled={updating}><Icon name="download" size={16} />{updating ? 'Mise à jour…' : 'Installer la mise à jour'}</button>
          : <span className="ok">{update ? 'Pulse est à jour' : 'Vérification…'}</span>}
        <button className="btn-ghost" onClick={onCheckUpdate}><Icon name="refresh" size={16} />Vérifier</button>
      </div>
    </Panel>
  );
}

// Connexion du téléchargeur Steam dans Pulse : mot de passe puis code Steam Guard (ou validation sur le téléphone).
function SteamCmdLogin({ account, onClose }) {
  const [step, setStep] = useState('wait');
  const [text, setText] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(true);
  const handle = (p) => p.then((r) => {
    setBusy(false); setText('');
    if (r && r.ok) { setStep('ok'); return; }
    setStep(r.need);
    if (r.need === 'confirm') { setBusy(true); handle(api.steamcmdLoginContinue(null)); }
  }).catch((e) => { setBusy(false); setErr(String(e)); setStep((x) => (x === 'wait' ? 'fail' : x)); });
  useEffect(() => { handle(api.steamcmdLogin(account.name)); }, []);
  const send = (e) => { e.preventDefault(); if (!text.trim()) return; setErr(null); setBusy(true); handle(api.steamcmdLoginContinue(text)); };
  const close = () => { if (step !== 'ok') api.steamcmdLoginCancel().catch(() => {}); onClose(); };
  const info = {
    wait: ['Préparation…', 'La première fois, Pulse prépare le téléchargeur Steam (environ une minute).'],
    password: ['Mot de passe Steam', `Tape le mot de passe du compte ${account.name}. Il part directement chez Steam.`],
    email: ['Code Steam Guard', 'Steam vient de t’envoyer un code par e-mail : tape-le ici.'],
    app: ['Code Steam Guard', 'Ouvre l’appli Steam sur ton téléphone › Steam Guard, et tape le code affiché.'],
    confirm: ['Confirme sur ton téléphone', 'Ouvre l’appli Steam sur ton téléphone et accepte la connexion.'],
    fail: ['Connexion impossible', ''],
    ok: ['Connecté ✓', `Le compte ${account.persona} télécharge maintenant tes jeux sans ouvrir Steam.`],
  }[step] || ['Connexion', ''];
  const input = step === 'password' || step === 'email' || step === 'app';
  return (
    <motion.div className="modal-wrap" style={{ position: 'fixed' }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) close(); }}>
      <motion.form className="modal glass" onSubmit={send} initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.3 }} style={{ width: 440 }}>
        <span className="g-label" style={{ margin: 0 }}>Téléchargeur Steam · {account.persona}</span>
        <h2 style={{ margin: 0, font: '700 24px var(--display)' }}>{info[0]}</h2>
        <p className="muted" style={{ margin: 0 }}>{info[1]}</p>
        {(busy && !input) && <div className="g-skel" style={{ height: 6 }}><span className="shimmer" /></div>}
        {input && <input className="input" autoFocus type={step === 'password' ? 'password' : 'text'} value={text} onChange={(e) => setText(step === 'password' ? e.target.value : e.target.value.toUpperCase())} placeholder={step === 'password' ? 'Mot de passe' : 'Code (5 caractères)'} maxLength={step === 'password' ? 128 : 8} autoComplete="off" spellCheck={false} aria-label={info[0]} />}
        {err && <p className="fine" style={{ color: '#ffb4ae' }}>{err}</p>}
        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={close}>{step === 'ok' ? 'Fermer' : 'Annuler'}</button>
          {input && <button className="btn-play" style={{ height: 44 }} disabled={busy || !text.trim()}>{busy ? 'Vérification…' : 'Valider'}</button>}
        </div>
      </motion.form>
    </motion.div>
  );
}

// Photo de profil : visible par tous les joueurs Pulse, et en option sur ton compte Steam.
function AvatarPicker({ profile, onProfile }) {
  const [steam, setSteam] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const pick = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true); setMsg(null);
    try {
      const r = await setAvatar(file);
      if (onProfile && r.profile) onProfile(r.profile);
      if (steam) {
        setMsg('Photo enregistrée ✓ · envoi sur Steam…');
        const s = await api.friendAction('avatar', r.jpeg, true).catch((x) => ({ error: String(x) }));
        setMsg(s && s.ok ? 'Photo enregistrée sur Pulse et sur Steam ✓' : `Photo enregistrée sur Pulse ✓ · Steam : ${(s && s.error) || 'connecte-toi à Steam puis réessaie.'}`);
      } else setMsg('Photo enregistrée ✓');
    } catch (x) { setMsg(x.message || String(x)); }
    setBusy(false);
  };
  return (
    <Panel>
      <h2>Photo de profil</h2>
      <p>Tes amis Pulse la voient partout : liste d’amis, messages, « en jeu ». Les GIF restent animés dans Pulse.</p>
      <div className="row" style={{ gap: 16, marginTop: 12, flexWrap: 'wrap' }}>
        <Avatar profile={profile} size={72} />
        <label className="btn-play small-play" style={{ cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 }}>
          {busy ? 'Envoi…' : 'Choisir une image'}
          <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={pick} disabled={busy} hidden />
        </label>
        <button className="btn-ghost small" disabled={busy} onClick={async () => { const url = await api.steamAvatar().catch(() => null); if (!url) { setMsg('Relie ton compte Steam pour reprendre sa photo.'); return; } const p = await useSteamAvatar(url, true); if (p && onProfile) { onProfile(p); setMsg('Photo Steam reprise ✓'); } }}>Reprendre ma photo Steam</button>
        {profile.avatar_url && <HoldButton className="btn-ghost small" holdLabel="Maintiens…" onConfirm={async () => { const p = await clearAvatar(); if (p && onProfile) onProfile(p); }}>Retirer</HoldButton>}
        <label className="row" style={{ gap: 8, fontSize: 13, cursor: 'pointer' }}>
          <input type="checkbox" checked={steam} onChange={(e) => setSteam(e.target.checked)} /> Mettre aussi sur mon compte Steam
        </label>
      </div>
      {msg && <p className="fine">{msg}</p>}
    </Panel>
  );
}
