import { useState } from 'react';
import { api } from '../api.js';

// Secours : si la fenêtre Epic affiche un texte avec « authorizationCode » sans se fermer, on le colle ici.
export function EpicPaste({ onDone, onError }) {
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const send = async () => {
    setBusy(true);
    try { onDone(await api.epicLoginCode(v)); setV(''); } catch (e) { onError(String((e && e.message) || e)); } finally { setBusy(false); }
  };
  if (!open) return <button className="link" style={{ marginTop: 10 }} onClick={() => setOpen(true)}>La fenêtre Epic ne s'est pas fermée toute seule ?</button>;
  return (
    <div className="epic-paste">
      <small>Copie tout le texte affiché par Epic (Ctrl+A puis Ctrl+C) et colle-le ici :</small>
      <div className="row">
        <input className="input" value={v} onChange={(e) => setV(e.target.value)} placeholder="Colle le texte d'Epic ici" aria-label="Texte de connexion Epic" />
        <button className="btn-play small-play" disabled={busy || v.trim().length < 20} onClick={send}>{busy ? 'Connexion…' : 'Valider'}</button>
      </div>
    </div>
  );
}
