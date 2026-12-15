import { useState } from 'react';
import { api } from '../api.js';

// Secours : si la fenêtre Epic affiche un texte avec « authorizationCode » sans se fermer, on le colle ici.
export function EpicPaste({ onDone, onError }) {
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try { onDone(await api.epicLoginCode(v)); setV(''); } catch (e) { onError(String((e && e.message) || e)); } finally { setBusy(false); }
  };
  return (
    <div className="epic-paste">
      <small>La fenêtre affiche un texte avec « authorizationCode » ? Copie tout et colle-le ici :</small>
      <div className="row">
        <input className="input" value={v} onChange={(e) => setV(e.target.value)} placeholder="Colle le texte d'Epic ici" aria-label="Texte de connexion Epic" />
        <button className="btn-play small-play" disabled={busy || v.trim().length < 20} onClick={send}>{busy ? 'Connexion…' : 'Valider'}</button>
      </div>
    </div>
  );
}
