import { useState } from 'react';
import { motion } from 'framer-motion';
import { LogoMark } from '../ui/Logo.jsx';
import { GameArt } from '../ui/GameArt.jsx';
import { supabase } from '../cloud.js';

export function Login({ games, onGuest, onClose }) {
  const [mode, setMode] = useState('in');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const tiles = games.length ? Array.from({ length: 45 }, (_, i) => games[i % games.length]) : [];

  const submit = async (e) => {
    e.preventDefault();
    setMsg(null);
    if (mode === 'up' && username.trim().length < 2) return setMsg({ err: true, t: 'Choisis un pseudo (2 caractères minimum).' });
    if (password.length < 6) return setMsg({ err: true, t: 'Le mot de passe doit faire au moins 6 caractères.' });
    setBusy(true);
    try {
      if (mode === 'in') {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      } else {
        const { data, error } = await supabase.auth.signUp({ email: email.trim(), password, options: { data: { username: username.trim().slice(0, 24) } } });
        if (error) throw error;
        if (!data.session) { setMsg({ t: 'Compte créé. Confirme ton adresse avec le lien reçu par mail, puis connecte-toi.' }); setMode('in'); }
      }
    } catch (err) {
      const m = String(err.message || err);
      setMsg({ err: true, t: /invalid login/i.test(m) ? 'Email ou mot de passe incorrect.' : /already registered/i.test(m) ? 'Un compte existe déjà avec cet email.' : /email not confirmed/i.test(m) ? "Confirme d'abord ton adresse avec le lien reçu par mail." : m });
    } finally { setBusy(false); }
  };

  return (
    <motion.div className="login" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, filter: 'blur(12px)' }} transition={{ duration: 0.6 }}>
      <div className="backdrop" style={{ background: '#05060a' }}>
        <div className="mosaic" aria-hidden="true">
          {tiles.map((g, i) => <div className="tile" key={i}><GameArt game={g} kind="cover" fontSize={14} eager /></div>)}
        </div>
        <div className="login-shade" />
      </div>
      <motion.form className="login-card glass" onSubmit={submit} initial={{ y: 24, opacity: 0, scale: 0.98 }} animate={{ y: 0, opacity: 1, scale: 1 }} transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1], delay: 0.1 }}>
        <LogoMark size={40} />
        <h1>{mode === 'in' ? 'Bon retour sur Pulse' : 'Crée ton compte Pulse'}</h1>
        <p>Tous tes jeux, un seul launcher. Ton temps de jeu et tes favoris te suivent sur chaque PC.</p>
        {mode === 'up' && <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Pseudo" aria-label="Pseudo" maxLength={24} autoComplete="nickname" />}
        <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" aria-label="Email" required autoComplete="email" />
        <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Mot de passe" aria-label="Mot de passe" required autoComplete={mode === 'in' ? 'current-password' : 'new-password'} />
        {msg && <div className={msg.err ? 'err' : 'ok'}>{msg.t}</div>}
        <button className="btn-play" type="submit" disabled={busy}>{busy ? '…' : mode === 'in' ? 'Se connecter' : "Créer mon compte"}</button>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <button type="button" className="link" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setMsg(null); }}>{mode === 'in' ? 'Pas de compte ? Inscris-toi' : "J'ai déjà un compte"}</button>
          <button type="button" className="link" onClick={onClose || onGuest}>{onClose ? 'Annuler' : 'Continuer sans compte'}</button>
        </div>
      </motion.form>
    </motion.div>
  );
}
