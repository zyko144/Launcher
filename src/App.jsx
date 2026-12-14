import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { api, isDemo } from './api.js';
import { supabase, loadProfile, pullLibrary, pushLibrary } from './cloud.js';
import { accentFor } from './accent.js';
import { Backdrop } from './ui/Backdrop.jsx';
import { TopBar, Rail } from './ui/Chrome.jsx';
import { Palette } from './ui/Palette.jsx';
import { Home } from './pages/Home.jsx';
import { Library } from './pages/Library.jsx';
import { Game } from './pages/Game.jsx';
import { Settings } from './pages/Settings.jsx';
import { Login } from './pages/Login.jsx';

const ease = [0.22, 1, 0.36, 1];
const pageMotion = {
  initial: { opacity: 0, scale: 0.985, filter: 'blur(10px)' },
  animate: { opacity: 1, scale: 1, filter: 'blur(0px)', transition: { duration: 0.5, ease } },
  exit: { opacity: 0, scale: 1.01, filter: 'blur(8px)', transition: { duration: 0.28, ease } },
};

export default function App() {
  const [lib, setLib] = useState({ games: [], platforms: null });
  const [loaded, setLoaded] = useState(false);
  const [page, setPage] = useState('home');
  const [focusKey, setFocusKey] = useState(null);
  const [gameKey, setGameKey] = useState(null);
  const [previewKey, setPreviewKey] = useState(null);
  const [filter, setFilter] = useState('all');
  const [states, setStates] = useState({});
  const [palette, setPalette] = useState(null);
  const [toast, setToast] = useState(null);
  const [session, setSession] = useState(undefined);
  const [profile, setProfile] = useState(null);
  const [guest, setGuest] = useState(() => localStorage.getItem('pulse-guest') === '1');
  const [showLogin, setShowLogin] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [demoShot, setDemoShot] = useState(null);
  const gamesRef = useRef([]);
  gamesRef.current = lib.games;

  const games = lib.games;
  const byKey = useMemo(() => new Map(games.map((g) => [g.key, g])), [games]);
  const focus = byKey.get(focusKey) || null;
  const current = byKey.get(gameKey) || null;

  // Bibliothèque
  useEffect(() => {
    api.getLibrary().then((r) => { setLib(r); setLoaded(true); });
    const offs = [
      api.onLibrary((r) => setLib((l) => ({ ...l, ...r }))),
      api.onGameState((key, st) => setStates((s) => ({ ...s, [key]: st }))),
      api.onSession(() => { setTimeout(() => syncRef.current && syncRef.current(), 800); }),
    ];
    return () => offs.forEach((o) => o && o());
  }, []);

  // Compte
  useEffect(() => {
    if (isDemo) { setSession(null); return; }
    supabase.auth.getSession().then(({ data }) => setSession(data.session || null));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s || null));
    return () => data.subscription.unsubscribe();
  }, []);

  const sync = useCallback(async () => {
    if (!session) return;
    setSyncing(true);
    try { await pushLibrary(session.user.id, gamesRef.current); } catch {}
    setSyncing(false);
  }, [session]);
  const syncRef = useRef(sync);
  syncRef.current = sync;

  useEffect(() => {
    if (!session) { setProfile(null); return; }
    let cancel = false;
    (async () => {
      setSyncing(true);
      try {
        const p = await loadProfile(session.user);
        if (!cancel) setProfile(p);
        const rows = await pullLibrary(session.user.id);
        await api.mergeCloud(rows);
        const fresh = await api.rescan();
        if (!cancel) setLib((l) => ({ ...l, ...fresh }));
        await pushLibrary(session.user.id, fresh.games);
      } catch {}
      if (!cancel) setSyncing(false);
    })();
    setShowLogin(false);
    return () => { cancel = true; };
  }, [session && session.user.id]);

  // Couleur d'accent du jeu affiché
  const shown = page === 'game' ? current : page === 'library' ? byKey.get(previewKey) || focus || games[0] : focus || games[0];
  useEffect(() => {
    let alive = true;
    accentFor(shown).then((c) => { if (alive) document.documentElement.style.setProperty('--accent', c); });
    return () => { alive = false; };
  }, [shown && shown.key, shown && (shown.art.hero || shown.art.cover)]);

  // Raccourcis
  useEffect(() => {
    const h = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => (p == null ? '' : null)); }
      else if (e.key === 'Escape' && page === 'game' && palette == null) setPage('library');
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [page, palette]);

  const flash = (t) => { setToast(t); setTimeout(() => setToast((x) => (x === t ? null : x)), 3200); };
  const play = async (g) => {
    setFocusKey(g.key);
    try { await api.launch(g.key); flash(`${g.title} se lance…`); }
    catch (e) { setStates((s) => ({ ...s, [g.key]: 'idle' })); flash(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
  };
  const install = async (g) => {
    try { await api.install(g.key); flash(`Installation de ${g.title} demandée à ${g.platform === 'steam' ? 'Steam' : 'son launcher'}`); }
    catch (e) { flash(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
  };
  const favorite = async (g) => { await api.setFavorite(g.key, !g.favorite); if (session) setTimeout(() => syncRef.current(), 400); };
  const openGame = (g) => { setGameKey(g.key); setPage('game'); };
  const go = (p) => { setPage(p); if (p !== 'library') setPreviewKey(null); };
  const logout = async () => { await supabase.auth.signOut(); setGuest(false); localStorage.removeItem('pulse-guest'); };
  const asGuest = () => { setGuest(true); localStorage.setItem('pulse-guest', '1'); };
  const rescan = async () => { const r = await api.rescan(); setLib((l) => ({ ...l, ...r })); };

  // Mode démo : l'appli se place sur chaque écran pour les captures automatiques.
  useEffect(() => api.onDemo((name) => {
    setPalette(null);
    setDemoShot(name);
    const gs = gamesRef.current;
    const installed = gs.filter((g) => g.installed);
    if (name === 'login') setShowLogin(true);
    else setShowLogin(false);
    if (name === 'home') { setFocusKey(gs[0] && gs[0].key); setPage('home'); }
    if (name === 'home-2') { const g = installed[2] || gs[2]; setFocusKey(g && g.key); setPage('home'); }
    if (name === 'library') { setFilter('all'); setPage('library'); }
    if (name === 'library-epic') { setFilter('epic'); setPage('library'); }
    if (name === 'game') { const g = gs.find((x) => x.platform === 'epic') || gs[1]; if (g) openGame(g); }
    if (name === 'palette') { setPage('home'); setTimeout(() => setPalette('r'), 300); }
    if (name === 'settings') setPage('settings');
    setTimeout(() => api.demoReady(name), 900);
  }), []);

  const needLogin = !isDemo && session === null && !guest;
  const loginOpen = (needLogin || showLogin) && loaded;

  return (
    <div className="app">
      <Backdrop game={shown} dim={page === 'library' || page === 'settings'} />
      <TopBar profile={profile} email={session && session.user.email} syncing={syncing}
        onSearch={() => setPalette('')} onLogout={logout} onLogin={() => setShowLogin(true)} onSettings={() => go('settings')} />
      <Rail page={page} go={go} />

      <AnimatePresence mode="wait">
        <motion.main key={page === 'game' ? `game-${gameKey}` : page} className="page" {...pageMotion}>
          {page === 'home' && <Home games={games} focus={focus} setFocus={(g) => setFocusKey(g.key)} states={states} onPlay={play} onInstall={install} onFavorite={favorite} openGame={openGame} />}
          {page === 'library' && <Library games={games} platforms={lib.platforms} onOpen={openGame} onPlay={play} setFocusPreview={(g) => setPreviewKey(g.key)} filter={filter} setFilter={setFilter} />}
          {page === 'game' && <Game game={current} state={states[gameKey]} onPlay={play} onInstall={install} onFavorite={favorite} back={() => go('library')} />}
          {page === 'settings' && <Settings profile={profile} email={session && session.user.email} platforms={lib.platforms} onLogout={logout} onLogin={() => setShowLogin(true)} onRescan={rescan} />}
        </motion.main>
      </AnimatePresence>

      <AnimatePresence>
        {palette != null && <Palette games={games} initial={palette} onClose={() => setPalette(null)} onOpenGame={openGame} onPlay={play} go={go} />}
      </AnimatePresence>
      <AnimatePresence>
        {loginOpen && <Login games={games} onGuest={asGuest} onClose={needLogin ? null : () => setShowLogin(false)} key="login" />}
      </AnimatePresence>
      <AnimatePresence>
        {toast && <motion.div className="toast glass" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }}>{toast}</motion.div>}
      </AnimatePresence>
      {demoShot && <span data-shot={demoShot} hidden />}
    </div>
  );
}
