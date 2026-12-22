import { useEffect, useMemo, useRef, useState, useCallback, lazy, Suspense } from 'react';
import { AnimatePresence, motion, useMotionValue, animate } from 'framer-motion';
import { api, isDemo } from './api.js';
import { supabase, loadProfile, pullLibrary, pushLibrary, cloudArgs, setPresence, useSteamAvatar, pullSettings, pushSettings } from './cloud.js';
import { accentFor } from './accent.js';
import { simpleError } from './errors.js';
import { Backdrop } from './ui/Backdrop.jsx';
import { GameMenu } from './ui/GameMenu.jsx';
import { TopBar, Rail } from './ui/Chrome.jsx';
import { Palette } from './ui/Palette.jsx';
import { InstallDialog } from './ui/InstallDialog.jsx';
import { Downloads } from './ui/Downloads.jsx';
import { SteamSetup } from './ui/SteamSetup.jsx';
import { Guide } from './ui/Guide.jsx';
import { Feed } from './pages/Feed.jsx';
import { Game } from './pages/Game.jsx';
// Pages chargées après le premier affichage (démarrage plus rapide), puis préchargées.
setTimeout(() => { import('./pages/Settings.jsx'); import('./pages/Store.jsx'); import('./pages/StoreGame.jsx'); import('./pages/Friends.jsx'); import('./pages/Stats.jsx'); import('./pages/Roblox.jsx'); }, 2500);
const Settings = lazy(() => import('./pages/Settings.jsx').then((m) => ({ default: m.Settings })));
const Store = lazy(() => import('./pages/Store.jsx').then((m) => ({ default: m.Store })));
const Roblox = lazy(() => import('./pages/Roblox.jsx').then((m) => ({ default: m.Roblox })));
const RobloxGame = lazy(() => import('./pages/RobloxGame.jsx').then((m) => ({ default: m.RobloxGame })));
const StoreGame = lazy(() => import('./pages/StoreGame.jsx').then((m) => ({ default: m.StoreGame })));
const Stats = lazy(() => import('./pages/Stats.jsx').then((m) => ({ default: m.Stats })));
const Friends = lazy(() => import('./pages/Friends.jsx').then((m) => ({ default: m.Friends })));
import { Login } from './pages/Login.jsx';

const ease = [0.22, 1, 0.36, 1];
const pageMotion = {
  initial: { opacity: 0, scale: 0.985, filter: 'blur(10px)' },
  animate: { opacity: 1, scale: 1, filter: 'blur(0px)', transition: { duration: 0.5, ease } },
  exit: { opacity: 0, scale: 1.01, filter: 'blur(8px)', pointerEvents: 'none', transition: { duration: 0.3, ease } },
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
  const statesRef = useRef({});
  statesRef.current = states;
  const [palette, setPalette] = useState(null);
  const [toast, setToast] = useState(null);
  const [session, setSession] = useState(undefined);
  const [profile, setProfile] = useState(null);
  const [guest, setGuest] = useState(() => localStorage.getItem('pulse-guest') === '1');
  const [showLogin, setShowLogin] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [demoShot, setDemoShot] = useState(null);
  const [progress, setProgress] = useState({});
  const [installFor, setInstallFor] = useState(null);
  const [failures, setFailures] = useState({});
  const [storeItem, setStoreItem] = useState(null);
  const [rbxGame, setRbxGame] = useState(null);
  const [friends, setFriends] = useState({ friends: null, error: null });
  const [epicAccount, setEpicAccount] = useState(null);
  // Compte Epic : relu quand la bibliothèque change, au plus toutes les 10 s (elle se met à jour souvent).
  const epicAsked = useRef(0);
  useEffect(() => {
    if (!api.epicStatus || Date.now() - epicAsked.current < 10000) return;
    epicAsked.current = Date.now();
    api.epicStatus().then((s) => setEpicAccount(s && s.account)).catch(() => {});
  }, [lib]);
  // Amis Steam : au démarrage puis toutes les minutes.
  useEffect(() => {
    if (!api.friends) return;
    const load = () => api.friends().then(setFriends).catch(() => setFriends({ friends: [], error: 'network' }));
    const first = setTimeout(load, 2500);
    const t = setInterval(load, 60000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, []);
  const dlRoom = useRef({});
  const [steamSetup, setSteamSetup] = useState(false);
  const [guide, setGuide] = useState(() => { try { return !localStorage.getItem('pulse-guide-seen'); } catch { return false; } });
  const [settingsTab, setSettingsTab] = useState('stores');
  const closeGuide = () => { try { localStorage.setItem('pulse-guide-seen', '1'); } catch {} setGuide(false); };
  const askSteam = () => { try { if (localStorage.getItem('pulse-steam-asked')) return; localStorage.setItem('pulse-steam-asked', '1'); } catch {} setSteamSetup(true); };
  const [update, setUpdate] = useState(null);
  const [updating, setUpdating] = useState(false);
  // Mises à jour : vérifiées au démarrage puis toutes les 30 min.
  useEffect(() => {
    if (!api.checkUpdate) return;
    const check = () => api.checkUpdate().then(setUpdate).catch(() => {});
    check();
    const t = setInterval(check, 30 * 60000);
    return () => clearInterval(t);
  }, []);
  const [scrollReq, setScrollReq] = useState(null);
  const [section, setSection] = useState('home');
  const dim = useMotionValue(0);
  const feedScroll = useRef(null);
  const gamesRef = useRef([]);
  // Jeux Roblox déjà lancés depuis Pulse : ils comptent comme les autres (recherche, accueil, bibliothèque, statistiques).
  const [rbx, setRbx] = useState([]);
  useEffect(() => {
    const view = (l) => setRbx((l || []).map((g) => ({ ...g, title: g.name, platform: 'roblox', alsoOn: [], variants: [], installed: true, canLaunch: true, owned: null, tracked: 0, art: { cover: null, hero: g.image, logo: null, checked: true } })));
    if (!api.robloxLibrary) return undefined;
    api.robloxLibrary().then(view).catch(() => {});
    return api.onRobloxLibrary(view);
  }, []);
  const games = useMemo(() => (rbx.length ? [...lib.games, ...rbx].sort((a, b) => String(b.lastPlayed || '').localeCompare(String(a.lastPlayed || ''))) : lib.games), [lib.games, rbx]);
  gamesRef.current = games;
  // Chaque copie d'un jeu (Steam, Epic…) mène à la même carte : changer de boutique ne change pas de jeu affiché.
  const byKey = useMemo(() => {
    const m = new Map();
    for (const g of games) for (const v of g.variants || []) m.set(v.key, g);
    for (const g of games) m.set(g.key, g);
    return m;
  }, [games]);
  const focus = byKey.get(focusKey) || null;
  const lastGame = useRef(null);
  const current = byKey.get(gameKey) || games.find((g) => g.variants && g.variants.some((v) => v.key === gameKey)) || (lastGame.current && lastGame.current.key === gameKey ? lastGame.current : null);
  if (current) lastGame.current = current;

  // Bibliothèque
  useEffect(() => {
    api.getLibrary().then((r) => { setLib(r); setLoaded(true); }).catch(() => setLoaded(true));
    // Interface affichée : la nouvelle version de Pulse a bien démarré (sinon l'ancienne revient toute seule).
    const ok = setTimeout(() => api.bootOk && api.bootOk(), 4000);
    const offs = [
      api.onLibrary((r) => setLib((l) => ({ ...l, ...r }))),
      api.onGameState((key, st) => {
        setStates((s) => ({ ...s, [key]: st }));
        if (st === 'failed') {
          const g = gamesRef.current.find((x) => x.key === key);
          const msg = g && g.otherAccount ? `Ce jeu est sur le compte Steam ${g.account || 'd’un autre compte'} : connecte-toi à ce compte dans Steam.` : g && g.owned === false ? "Ce jeu n'est pas dans ta bibliothèque Steam." : "Le jeu ne s'est pas lancé.";
          setFailures((f) => ({ ...f, [key]: msg }));
          flashRef.current(msg);
        }
        if (st === 'running') setFailures((f) => ({ ...f, [key]: null }));
        const g = gamesRef.current.find((x) => x.key === key);
        if (st === 'running' && g) setPresence({ title: g.title, key }).catch(() => {});
        // Statut « en jeu » retiré seulement quand plus aucun jeu ne tourne.
        if (st === 'idle' && !Object.entries(statesRef.current).some(([k, v]) => k !== key && v === 'running')) setPresence(null).catch(() => {});
      }),
      // Partie terminée : sauvegarde envoyée sur le compte Pulse.
      // Mise à jour finie : le jeu demandé se lance tout seul.
      api.onAutolaunch((key) => { const g = gamesRef.current.find((x) => x.key === key); if (g && playRef.current) playRef.current(g); }),
      api.onSavesAuto((key) => { cloudArgs().then((c) => c && api.gameSaves(key, 'backup', c)).catch(() => {}); }),
      api.onSession(() => { setTimeout(() => syncRef.current && syncRef.current(), 800); }),
      api.onProgress((key, pr) => {
        // Jeu tout juste installé : sa sauvegarde en ligne est remise en place.
        // On demande d'abord : une partie plus récente peut déjà être sur ce PC.
        if (pr && pr.done && pr.fresh) cloudArgs().then((c) => c && api.gameSaves(key, 'info', c).then((i) => {
          if (!i || !i.at) return;
          const g = gamesRef.current.find((x) => x.key === key);
          if (!window.confirm(`${g ? g.title : 'Ce jeu'} : une sauvegarde en ligne existe (${new Date(i.at).toLocaleString('fr-FR')}). La remettre sur ce PC ?\n\nChoisis Annuler si tu as déjà une partie plus récente ici.`)) return;
          return api.gameSaves(key, 'restore', c).then(() => flashRef.current('Ta sauvegarde en ligne a été récupérée ✓'));
        })).catch(() => {});
        setProgress((s) => {
        // Vitesse calculée sur les octets reçus entre deux mises à jour.
        const prev = s[key];
        const now = Date.now();
        let speed = prev && prev.speed ? prev.speed : 0;
        if (pr && prev && pr.bytes > prev.bytes && now > prev.t) speed = speed * 0.6 + ((pr.bytes - prev.bytes) / ((now - prev.t) / 1000)) * 0.4;
        if (pr && pr.error) { setFailures((f) => ({ ...f, [key]: pr.error })); return { ...s, [key]: null }; }
        const room = dlRoom.current[key];
        if (pr && !pr.done && room != null && pr.total > 0 && pr.total - (pr.bytes || 0) > room) {
          setFailures((f) => ({ ...f, [key]: 'Plus assez de place sur le disque.' }));
        }
        return { ...s, [key]: pr ? { ...pr, t: now, speed } : null };
      }); }),
    ];
    return () => { clearTimeout(ok); offs.forEach((o) => o && o()); };
  }, []);

  // Réglages gardés dans le compte Pulse : la version la plus récente gagne (ce PC ou le compte),
  // puis chaque changement est envoyé (regroupé sur 2 s).
  useEffect(() => {
    if (!session || !api.settingsExport) return;
    const uid = session.user.id;
    let timer = null;
    let alive = true;
    (async () => {
      try {
        const [remote, local] = await Promise.all([pullSettings(uid), api.settingsExport()]);
        if (!alive) return;
        if (remote && remote.at > local.at) await api.settingsImport(remote);
        else if (local.at > ((remote && remote.at) || 0)) await pushSettings(uid, local);
      } catch {}
    })();
    const off = api.onSettingsChanged(() => {
      clearTimeout(timer);
      timer = setTimeout(() => api.settingsExport().then((v) => pushSettings(uid, v)).catch(() => {}), 2000);
    });
    return () => { alive = false; clearTimeout(timer); off && off(); };
  }, [session && session.user.id]);

  // Compte
  useEffect(() => {
    if (isDemo) { setSession(null); return; }
    supabase.auth.getSession().then(({ data }) => setSession(data.session || null));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s || null));
    return () => data.subscription.unsubscribe();
  }, []);
  // Compte Steam relié et pas encore de photo Pulse : la photo Steam devient celle de Pulse.
  useEffect(() => {
    if (!profile || profile.avatar_url) return;
    api.steamAvatar().then((url) => url && useSteamAvatar(url)).then((p) => p && setProfile(p)).catch(() => {});
  }, [profile && profile.id, profile && profile.avatar_url, steamSetup]);
  // Présence pour les amis Pulse : rafraîchie chaque minute.
  useEffect(() => {
    if (!session) return;
    setPresence().catch(() => {});
    const beat = setInterval(() => setPresence().catch(() => {}), 60000);
    return () => clearInterval(beat);
  }, [session && session.user.id]);

  const sync = useCallback(async () => {
    if (!session) return;
    setSyncing(true);
    try { await pushLibrary(session.user.id, gamesRef.current.filter((g) => g.platform !== 'roblox')); } catch {}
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
    if (!isDemo && !lib.demo) askSteam();
    return () => { cancel = true; };
  }, [session && session.user.id]);

  // Couleur d'accent du jeu affiché
  const inFeed = page === 'home' || page === 'library';
  const rbxShown = page === 'robloxgame' && rbxGame ? { key: `roblox:${rbxGame.universeId}`, art: { hero: rbxGame.image } } : null;
  const shown = rbxShown || page === 'game' ? rbxShown || current : inFeed && section === 'library' ? byKey.get(previewKey) || focus || games[0] : focus || [...games].sort((a, b) => b.playtime - a.playtime).find((g) => g.playtime > 0) || games.find((g) => g.lastPlayed) || games[0];

  // Flou du fond : suit le défilement dans l'accueil, plein dans les réglages, net sur la fiche d'un jeu.
  useEffect(() => {
    if (page === 'settings' || page === 'store' || page === 'roblox' || page === 'friends' || page === 'stats') animate(dim, 1, { duration: 0.5 });
  }, [page]);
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
      else if (e.key === 'Escape' && page === 'robloxgame' && palette == null) backRoblox();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [page, palette]);

  const flash = (t) => { setToast(t); setTimeout(() => setToast((x) => (x === t ? null : x)), t.length > 80 ? 7000 : 3200); };
  const flashRef = useRef(flash);
  flashRef.current = flash;
  const doUpdate = async () => {
    if (!update || !update.url) return;
    setUpdating(true);
    flash('Téléchargement de la mise à jour… Pulse va redémarrer tout seul.');
    try { await api.installUpdate(update.url); } catch (e) { setUpdating(false); flash(simpleError(e)); }
  };
  const updateGame = async (g) => {
    try { const r = await api.gameUpdate(g.key); flash(r === 'steam' ? `Steam met à jour ${g.title} en arrière-plan.` : `Mise à jour de ${g.title}…`); }
    catch (e) { flash(simpleError(e)); }
  };
  const playRef = useRef(null);
  const play = async (g) => {
    setFocusKey(g.key);
    setFailures((f) => ({ ...f, [g.key]: null }));
    try { await (g.platform === 'roblox' ? api.robloxPlay(g.placeId) : api.launch(g.key)); flash(`${g.title} se lance…`); }
    catch (e) {
      // Mise à jour lancée avant le jeu : ce n'est pas une erreur.
      const raw = String((e && e.message) || e || '');
      if (raw.includes('MAJ:')) { setStates((s) => ({ ...s, [g.key]: 'idle' })); flash(raw.slice(raw.indexOf('MAJ:') + 4)); return; }
      const msg = simpleError(e);
      setStates((s) => ({ ...s, [g.key]: 'idle' }));
      setFailures((f) => ({ ...f, [g.key]: msg }));
      flash(msg);
    }
  };
  playRef.current = play;
  const startInstall = async (g, library, free) => {
    if (free != null) dlRoom.current[g.key] = free;
    setFailures((f) => ({ ...f, [g.key]: null }));
    try { await api.install(g.key, library); flash(g.platform === 'steam' || (g.platform === 'epic' && epicAccount) ? `Téléchargement de ${g.title} lancé` : `Installation de ${g.title} demandée à son launcher`); }
    catch (e) { flash(simpleError(e)); }
  };
  // Steam et Epic (connecté à Pulse) : Pulse installe lui-même, on choisit le disque.
  const install = (g) => { if (g.platform === 'steam' || (g.platform === 'epic' && epicAccount)) setInstallFor(g); else startInstall(g); };
  const prefer = async (g, key) => {
    await api.prefer(key);
    if (gameKey === g.key) setGameKey(key);
    if (focusKey === g.key) setFocusKey(key);
    const v = g.variants.find((x) => x.key === key);
    flash(`${g.title} se lancera maintenant via ${v ? ({ steam: 'Steam', epic: 'Epic Games', gog: 'GOG', ea: 'EA', ubisoft: 'Ubisoft', rockstar: 'Rockstar', battlenet: 'Battle.net', riot: 'Riot' })[v.platform] || v.platform : 'cette boutique'}`);
  };
  const buy = (g) => {
    const id = g.key.split(':')[1];
    api.openExternal(g.platform === 'steam' ? `https://store.steampowered.com/app/${id}` : `https://store.epicgames.com/fr/browse?q=${encodeURIComponent(g.title)}`);
  };
  const pauseDl = async (on, g) => {
    // Jeux Epic : chaque téléchargement se met en pause seul. Steam : tous ensemble.
    const epic = g && g.platform === 'epic' && epicAccount;
    const ok = await api.pauseDownloads(on, epic ? g.key : null).catch(() => false);
    if (!ok && on) return flash("Impossible de mettre en pause : Steam n'est pas lancé.");
    setProgress((s) => Object.fromEntries(Object.entries(s).map(([k, v]) => {
      const mine = epic ? k === g.key : !(byKey.get(k) && byKey.get(k).platform === 'epic' && epicAccount);
      return [k, v && !v.done && mine ? { ...v, paused: on } : v];
    })));
  };
  const verifyGame = async (g) => {
    try { await api.verify(g.key); flash(g.platform === 'epic' ? `Vérification de ${g.title} : les fichiers manquants seront retéléchargés` : `Vérification de ${g.title} lancée`); }
    catch (e) { flash(simpleError(e)); }
  };
  const uninstallGame = async (g, confirmed = false) => {
    if (!confirmed && !window.confirm(`Désinstaller ${g.title} ? Les fichiers du jeu seront supprimés de ton disque (ça ne peut pas être annulé).`)) return;
    flash(`Désinstallation de ${g.title}…`);
    try { await api.uninstall(g.key); flash(`${g.title} est désinstallé`); } catch (e) { flash(simpleError(e)); }
  };
  const cancelDl = async (g, confirmed = false) => {
    if (confirmed !== true && !window.confirm(`Arrêter le téléchargement de ${g.title} ? Ce qui a été téléchargé sera supprimé.`)) return;
    setProgress((s) => ({ ...s, [g.key]: null }));
    flash(`Téléchargement de ${g.title} arrêté`);
    try { await api.cancelDownload(g.key); } catch (e) { flash(simpleError(e)); }
  };
  const downloads = Object.entries(progress).filter(([, v]) => v && !v.done).map(([k, v]) => ({ game: byKey.get(k), progress: v })).filter((x) => x.game);
  // Favori : affiché tout de suite, enregistré ensuite.
  const favorite = (g) => {
    const on = !g.favorite;
    const mark = (l) => l.map((x) => (x.key === g.key ? { ...x, favorite: on } : x));
    if (g.platform === 'roblox') setRbx(mark); else setLib((l) => ({ ...l, games: mark(l.games) }));
    api.setFavorite(g.key, on).catch(() => {});
    if (session) setTimeout(() => syncRef.current(), 400);
  };
  // Fiche d'un jeu Roblox ; « Retour » ramène là d'où on vient.
  const rbxFrom = useRef('roblox');
  const openRoblox = (g) => { rbxFrom.current = page === 'robloxgame' ? rbxFrom.current : page; setRbxGame(g); setPage('robloxgame'); };
  const backRoblox = () => setPage(['home', 'library', 'stats', 'store'].includes(rbxFrom.current) ? rbxFrom.current : 'roblox');
  const openGame = (g) => { if (g.platform === 'roblox') { openRoblox({ ...g, name: g.title }); return; } lastGame.current = g; setGameKey(g.key); setPage('game'); };
  const go = (p) => {
    if ((p === 'home' || p === 'library') && inFeed) { setScrollReq({ to: p, t: Date.now() }); setSection(p); return; }
    if (p === 'home' || p === 'library') { feedScroll.current = null; setSection(p); setPage(p); return; }
    setPage(p);
  };
  const logout = async () => { await supabase.auth.signOut(); setGuest(false); localStorage.removeItem('pulse-guest'); };
  const asGuest = () => { setGuest(true); localStorage.setItem('pulse-guest', '1'); askSteam(); };
  const rescan = async () => { const r = await api.rescan(); setLib((l) => ({ ...l, ...r })); };

  const goFeed = (where) => {
    setPage('home');
    setTimeout(() => {
      const el = document.querySelector('.feed');
      if (el) el.scrollTo({ top: where === 'library' ? window.innerHeight : where === 'mid' ? window.innerHeight * 0.35 : 0 });
    }, 60);
  };

  // Mode démo : l'appli se place sur chaque écran pour les captures automatiques.
  useEffect(() => api.onDemo((name) => {
    setPalette(null);
    setDemoShot(name);
    const gs = gamesRef.current;
    const installed = gs.filter((g) => g.installed);
    if (name === 'login') setShowLogin(true);
    else setShowLogin(false);
    if (name === 'home') { setFocusKey(null); goFeed('home'); }
    if (name === 'home-2') { const g = installed[2] || gs[2]; setFocusKey(g && g.key); goFeed('home'); }
    if (name === 'scroll-mid') { setFocusKey(null); goFeed('mid'); }
    if (name === 'library') { setFilter('all'); goFeed('library'); }
    if (name === 'library-epic') { setFilter('epic'); goFeed('library'); }
    if (name === 'game' || name === 'game-details') {
      const g = gs.find((x) => x.title === 'Hades') || gs.find((x) => x.platform === 'epic') || gs[1];
      if (g) openGame(g);
      if (name === 'game-details') setTimeout(() => { const el = document.querySelector('.gpage'); if (el) el.scrollTo({ top: 420 }); }, 2500);
    }
    if (name === 'palette') { goFeed('home'); setTimeout(() => setPalette('r'), 300); }
    if (name === 'settings') setPage('settings');
    setTimeout(() => api.demoReady(name), name === 'game-details' ? 4200 : 900);
  }), []);

  const needLogin = !isDemo && !lib.demo && session === null && !guest;
  const loginOpen = (needLogin || showLogin) && loaded;

  return (
    <div className="app">
      <GameMenu byKey={byKey} onPlay={play} onInstall={install} onFavorite={favorite} onOpen={openGame} onPrefer={prefer} onFolder={(g) => api.openFolder(g.key)} onCancel={cancelDl} onVerify={verifyGame} onUninstall={uninstallGame} progress={progress} />
      <Backdrop game={page === 'store' || page === 'roblox' || page === 'friends' || page === 'stats' ? null : page === 'storegame' ? (storeItem ? { key: `store:${storeItem.appId}`, title: storeItem.name, art: { hero: storeItem.image } } : null) : page === 'robloxgame' && rbxGame ? { key: `roblox:${rbxGame.universeId}`, title: `Roblox ${rbxGame.name}`, art: { hero: rbxGame.image } } : shown} dim={dim} />
      <TopBar profile={profile} email={session && session.user.email} syncing={syncing}
        solid={(inFeed && section === 'library') || page === 'settings' || page === 'game' || page === 'store' || page === 'roblox' || page === 'friends' || page === 'stats' || page === 'storegame' || page === 'robloxgame'} friends={friends.friends} onFriends={() => go('friends')} update={update && update.available ? { onClick: doUpdate, busy: updating } : null} downloads={<Downloads items={downloads} updates={games.filter((g) => g.update && g.installed && !(progress[g.key] && !progress[g.key].done))} onUpdate={updateGame} onFirst={(g) => api.downloadFirst(g.key).then(() => flash(`${g.title} passe en premier.`)).catch((e) => flash(simpleError(e)))} onPause={pauseDl} onCancel={cancelDl} onOpen={openGame} />} onSearch={() => setPalette('')} onLogout={logout} onLogin={() => setShowLogin(true)} onSettings={() => go('settings')} />
      <Rail page={inFeed ? section : page === 'robloxgame' ? 'roblox' : page} go={go} games={games} filter={filter} onPlatform={(p) => { setFilter((f) => (f === p && inFeed && section === 'library' ? 'all' : p)); go('library'); }} />

      <AnimatePresence initial={false}>
        <motion.main key={page === 'game' ? `game-${current ? current.title : gameKey}` : page === 'storegame' ? `sg-${storeItem && storeItem.appId}` : inFeed ? 'feed' : page} className="page" {...pageMotion}>
          {inFeed && (
            <Feed section={section} onSection={setSection} scrollReq={scrollReq} dim={dim}
              initialScroll={feedScroll.current} saveScroll={(v) => { feedScroll.current = v; }}
              homeProps={{ games, focus, setFocus: (g) => setFocusKey(g.key), states, progress, failures, onPlay: play, onInstall: install, onBuy: buy, onPrefer: prefer, onFavorite: favorite, openGame }}
              libraryProps={{ games, platforms: lib.platforms, onOpen: openGame, onPlay: play, setFocusPreview: (g) => setPreviewKey(g.key), filter, setFilter, progress }} />
          )}
          {page === 'game' && <Game game={current} state={states[gameKey]} progress={progress[gameKey]} failure={failures[gameKey]} onBuy={buy} onPause={pauseDl} onCancel={cancelDl} onPrefer={prefer} onPlay={play} onInstall={install} onFavorite={favorite} onVerify={verifyGame} onUninstall={uninstallGame} back={() => setPage(section === 'library' ? 'library' : 'home')} dim={dim} />}
          <Suspense fallback={null}>
          {page === 'store' && <Store games={games} openStoreGame={(it) => { setStoreItem(it); setPage('storegame'); }} />}
          {page === 'storegame' && storeItem && <StoreGame item={storeItem} games={games} dim={dim} back={() => setPage('store')} onOpenGame={openGame} onInstall={install} onStarted={(it) => flash(`${it.name} ajouté à ton compte, téléchargement lancé`)} onError={(m) => flash(simpleError(m))} />}
          {page === 'roblox' && <Roblox flash={flash} openRobloxGame={openRoblox} />}
          {page === 'robloxgame' && rbxGame && <RobloxGame item={rbxGame} mine={byKey.get(`roblox:${rbxGame.universeId}`)} state={states[`roblox:${rbxGame.universeId}`]} dim={dim} flash={flash} back={backRoblox} onFavorite={favorite} />}
          {page === 'stats' && <Stats games={games} openGame={openGame} />}
          {page === 'friends' && <Friends friends={friends.friends} error={friends.error} games={games} onPlay={play} onInstall={install} openGame={openGame} onLink={() => setSteamSetup(true)} />}
          {page === 'settings' && <Settings key={settingsTab} tab={settingsTab} onGuide={() => setGuide(true)} update={update} onUpdate={doUpdate} updating={updating} onCheckUpdate={() => api.checkUpdate && api.checkUpdate().then(setUpdate)} profile={profile} onProfile={setProfile} email={session && session.user.email} platforms={lib.platforms} onLogout={logout} onLogin={() => setShowLogin(true)} onRescan={rescan} />}
          </Suspense>
        </motion.main>
      </AnimatePresence>

      <AnimatePresence>
        {palette != null && <Palette games={games} initial={palette} onClose={() => setPalette(null)} onOpenGame={openGame} onPlay={play} go={go} onRoblox={openRoblox} onStore={(it) => { setStoreItem(it); setPage('storegame'); }} />}
      </AnimatePresence>
      <AnimatePresence>
        {steamSetup && !loginOpen && <SteamSetup key="steam-setup" onDone={() => setSteamSetup(false)} />}
        {guide && !steamSetup && !loginOpen && ((!isDemo && !lib.demo) || location.search.includes('guide')) && <Guide key="guide" signedIn={!!session} onLogin={() => setShowLogin(true)} onSteam={() => setSteamSetup(true)} onSettings={(t) => { setSettingsTab(t); closeGuide(); go('settings'); }} onClose={closeGuide} />}
      </AnimatePresence>
      <AnimatePresence>
        {installFor && <InstallDialog key="install" game={installFor} onClose={() => setInstallFor(null)} onStart={startInstall} />}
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
