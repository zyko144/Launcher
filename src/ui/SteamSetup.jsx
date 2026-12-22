import { PlatformIcon } from './PlatformIcon.jsx';
import { EpicPaste } from './EpicPaste.jsx';
import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Icon } from './Icons.jsx';
import { api } from '../api.js';

// Juste après la connexion (ou « continuer sans compte ») : relier Steam en un clic.
export function SteamSetup({ onDone }) {
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState('steam');
  useEffect(() => { api.steamStatus().then(setSt).catch(() => setStep('epic')); }, []);
  if (step === 'epic') return <EpicStep onDone={onDone} />;
  if (!st) return null;
  const next = () => setStep('epic');
  const run = async (fn) => { setBusy(true); try { const s = await fn(); setSt(s); } finally { setBusy(false); } };
  const c = st.connected;
  return (
    <motion.div className="modal-wrap" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div className="modal glass setup" initial={{ y: 20, scale: 0.97, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}>
        <span className="steam-badge big"><PlatformIcon platform="steam" size={34} /></span>
        {c && !c.error ? (
          <>
            <span className="step-ok"><Icon name="check" size={14} stroke={2.6} />Compte vérifié</span>
            <h2>C'est bon, {c.persona} !</h2>
            <p>{c.count} jeux Steam ajoutés à ta bibliothèque. Tu peux les installer directement depuis Pulse.</p>
            <button className="btn-play" onClick={next}>Continuer</button>
          </>
        ) : (
          <>
            <h2>Relie ton compte Steam</h2>
            <p>Pour voir tous tes jeux, même ceux jamais installés, et les installer depuis Pulse.</p>
            {c && c.error === 'private' && <p className="warn">Ton profil Steam cache tes jeux : dans Steam, Profil › Modifier › Confidentialité › « Détails des jeux » sur Public, puis réessaie.</p>}
            <div className="setup-choices">
              {st.local.slice(0, 2).map((a) => (
                <button key={a.steamId} className="btn-play" disabled={busy} onClick={() => run(() => api.steamConnect(a.steamId, a.persona))}>
                  <PlatformIcon platform="steam" size={18} />{busy ? 'Connexion…' : `C'est moi : ${a.persona}`}
                </button>
              ))}
              <button className={st.local.length ? 'btn-ghost' : 'btn-play'} disabled={busy} onClick={() => run(api.steamLogin)}>
                <PlatformIcon platform="steam" size={17} />{st.local.length ? 'Un autre compte' : 'Se connecter avec Steam'}
              </button>
            </div>
            <button className="link" onClick={next}>Plus tard</button>
          </>
        )}
      </motion.div>
    </motion.div>
  );
}

// Étape 2 (conseillée) : Epic Games. On connecte le compte Epic à Pulse : Pulse installe et lance
// les jeux Epic lui-même, le launcher Epic n'est plus nécessaire.
function EpicStep({ onDone }) {
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  useEffect(() => { api.epicStatus().then(setSt).catch(() => setSt({})); }, []);
  const login = async () => {
    setBusy(true); setErr(null);
    try { setSt(await api.epicLogin()); } catch (e) { setErr(String(e && e.message || e)); } finally { setBusy(false); }
  };
  return (
    <motion.div className="modal-wrap" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div className="modal glass setup" initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}>
        <span className="steam-badge big epic"><PlatformIcon platform="epic" size={34} /></span>
        <span className="step-tag">Conseillé</span>
        {st && st.account ? (
          <>
            <span className="step-ok"><Icon name="check" size={14} stroke={2.6} />Connecté à Epic</span>
            <h2>{st.account}</h2>
            <p>Tous tes jeux Epic sont dans Pulse. Tu les installes et tu y joues ici, plus besoin du launcher Epic.</p>
            <button className="btn-play" onClick={onDone}>C'est parti</button>
          </>
        ) : (
          <>
            <h2>Connecte ton compte Epic</h2>
            <p>Une fenêtre Epic Games s'ouvre : connecte-toi comme d'habitude. Pulse récupère tous tes jeux et peut les installer lui-même.</p>
            <div className="setup-choices">
              <button className="btn-play" disabled={busy} onClick={login}>{busy ? 'En attente d’Epic…' : 'Se connecter à Epic'}</button>
            </div>
            <EpicPaste onDone={(s) => { setSt(s); setErr(null); }} onError={setErr} />
            {err && <div className="fail" style={{ marginTop: 12 }}><Icon name="info" size={16} />{err}</div>}
            <button className="link" onClick={onDone}>Plus tard</button>
          </>
        )}
      </motion.div>
    </motion.div>
  );
}
