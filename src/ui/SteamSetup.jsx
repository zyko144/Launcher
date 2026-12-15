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
        <span className="steam-badge big"><Icon name="steam" size={30} /></span>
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
                  <Icon name="steam" size={18} />{busy ? 'Connexion…' : `C'est moi : ${a.persona}`}
                </button>
              ))}
              <button className={st.local.length ? 'btn-ghost' : 'btn-play'} disabled={busy} onClick={() => run(api.steamLogin)}>
                <Icon name="steam" size={17} />{st.local.length ? 'Un autre compte' : 'Se connecter avec Steam'}
              </button>
            </div>
            <button className="link" onClick={next}>Plus tard</button>
          </>
        )}
      </motion.div>
    </motion.div>
  );
}

// Étape 2 (conseillée) : Epic Games. Pulse lit le compte connecté dans le launcher Epic de ce PC.
function EpicStep({ onDone }) {
  const [count, setCount] = useState(null);
  const [busy, setBusy] = useState(false);
  const check = async (rescan) => {
    setBusy(true);
    try {
      if (rescan) await api.rescan();
      const list = await api.platformsStatus();
      setCount((list.find((x) => x.platform === 'epic') || {}).count || 0);
    } finally { setBusy(false); }
  };
  useEffect(() => { check(false); }, []);
  return (
    <motion.div className="modal-wrap" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div className="modal glass setup" initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}>
        <span className="steam-badge big epic"><b>E</b></span>
        <span className="step-tag">Conseillé</span>
        {count > 0 ? (
          <>
            <span className="step-ok"><Icon name="check" size={14} stroke={2.6} />Epic Games détecté</span>
            <h2>{count} jeux Epic trouvés</h2>
            <p>Ils sont dans ta bibliothèque et se lancent avec ton compte Epic.</p>
            <button className="btn-play" onClick={onDone}>C'est parti</button>
          </>
        ) : (
          <>
            <h2>Ajoute Epic Games</h2>
            <p>Ouvre Epic Games et connecte-toi : Pulse récupère tes jeux tout seul. Ensuite, clique sur Vérifier.</p>
            <div className="setup-choices">
              <button className="btn-play" onClick={() => api.openLauncher('epic')}>Ouvrir Epic Games</button>
              <button className="btn-ghost" disabled={busy} onClick={() => check(true)}><Icon name="refresh" size={16} className={busy ? 'spin' : ''} />Vérifier</button>
            </div>
            <button className="link" onClick={onDone}>Plus tard</button>
          </>
        )}
      </motion.div>
    </motion.div>
  );
}
