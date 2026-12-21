//! Pulse (Tauri) : fenêtre, commandes appelées par l'interface, protocole des images, mode captures.
mod extras;
mod more;
use pulse_core::artwork::Artwork;
use pulse_core::details::{Details, GameDetails};
use pulse_core::launcher::Runner;
use pulse_core::library::{Library, LibraryView};
use pulse_core::model::Game;
use pulse_core::store::{CloudRow, LocalStore, SteamLink};
use pulse_core::stores::{legendary::Legendary, steam, steam_account};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tokio::sync::{oneshot, Notify};

struct Pulse {
    app: AppHandle,
    data_dir: PathBuf,
    store: Arc<Mutex<LocalStore>>,
    artwork: Arc<Artwork>,
    library: Arc<Library>,
    details: Details,
    runner: Arc<Runner>,
    client: reqwest::Client,
    demo: bool,
    watching: Mutex<HashSet<String>>,
    /// Téléchargements Steam en pause (Steam gelé).
    paused: Mutex<bool>,
    cancelled: Mutex<HashSet<String>>,
    demo_ready: Mutex<Option<oneshot::Sender<String>>>,
    update: Arc<Notify>,
    legendary: Legendary,
    /// Téléchargements Epic en cours : jeu → (pid de Legendary, dossier, en pause).
    epic_jobs: Mutex<std::collections::HashMap<String, EpicJob>>,
}

#[derive(Clone)]
/// fresh : installation neuve (le dossier peut être supprimé à l'annulation). Jamais pour une mise à jour ou une vérification.
struct EpicJob { pid: Arc<Mutex<Option<u32>>>, folder: PathBuf, paused: bool, fresh: bool, verify: bool, bumped: bool }

type S<'a> = State<'a, Arc<Pulse>>;

fn log_to(dir: &PathBuf, text: &str) {
    let _ = fs::create_dir_all(dir);
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(dir.join("erreurs.log")) {
        let _ = writeln!(f, "{} {}", pulse_core::model::now_iso(), text);
    }
}

fn arg(name: &str) -> Option<String> {
    let a: Vec<String> = std::env::args().collect();
    a.iter().position(|x| x == name).and_then(|i| a.get(i + 1).cloned())
}

/// Clé SteamGridDB par défaut, ajoutée à la compilation (secret du dépôt), jamais dans le code.
const DEFAULT_SGDB: Option<&str> = option_env!("PULSE_SGDB_KEY");

fn err<E: ToString>(e: E) -> String { e.to_string() }

// ---------- bibliothèque ----------

#[tauri::command]
async fn library_get(p: S<'_>) -> Result<LibraryView, String> {
    let lib = p.library.clone();
    if lib.games.lock().unwrap().is_empty() { lib.scan().await; } else { tokio::spawn(async move { lib.scan().await }); }
    Ok(p.library.view())
}

#[tauri::command]
async fn library_rescan(p: S<'_>) -> Result<LibraryView, String> {
    p.library.scan().await;
    Ok(p.library.view())
}

/// Jeux Roblox en cours (ils ne viennent d'aucune boutique du PC).
static RBX: Mutex<Vec<Game>> = Mutex::new(Vec::new());
fn find_any(p: &Pulse, key: &str) -> Option<Game> { p.library.find(key).or_else(|| RBX.lock().unwrap().iter().find(|g| g.key == key).cloned()) }
fn find(p: &Pulse, key: &str) -> Result<Game, String> { find_any(p, key).ok_or_else(|| "Jeu introuvable.".to_string()) }

#[tauri::command]
async fn game_launch(p: S<'_>, key: String) -> Result<bool, String> {
    let g = find(&p, &key)?;
    // Un seul lancement à la fois par jeu (double clic, changement de compte Steam qui prend du temps…).
    if !p.demo && !LAUNCHING.lock().unwrap().insert(key.clone()) { return Ok(true); }
    struct Done(String);
    impl Drop for Done { fn drop(&mut self) { LAUNCHING.lock().unwrap().remove(&self.0); } }
    let _done = Done(key.clone());
    if !p.demo {
        let _ = p.app.emit("game:state", json!({ "key": g.key, "state": "launching" }));
        if std::mem::take(&mut *p.paused.lock().unwrap()) { pulse_core::launcher::set_suspended("steam.exe", false); }
        // Fortnite n'est pas géré par Legendary : il passe toujours par le launcher Epic.
        if g.platform == "epic" && g.store_id.eq_ignore_ascii_case("Fortnite") {
            launch_via_egl(&p, &g);
            p.store.lock().unwrap().mark_played(&key);
            return Ok(true);
        }
        if g.launch.as_ref().map(|l| l.kind == "legendary").unwrap_or(false) {
            // Jamais de jeu lancé pendant qu'on écrit ses fichiers : l'exe resterait à l'ancienne version (anti-triche 210).
            if p.epic_jobs.lock().unwrap().contains_key(&g.key) {
                let _ = p.app.emit("game:state", json!({ "key": g.key, "state": "idle" }));
                LAUNCH_AFTER.lock().unwrap().insert(g.key.clone());
                return Err(format!("MAJ:Mise à jour de {} en cours : le jeu se lance tout seul à la fin.", g.title.as_deref().unwrap_or("ce jeu")));
            }
            // Installation interrompue (fichiers manquants) : Pulse la termine au lieu de lancer.
            if pulse_core::stores::legendary::needs_repair(&p.legendary.config, &g.store_id) {
                let _ = p.app.emit("game:state", json!({ "key": g.key, "state": "idle" }));
                let folder = g.install_dir.clone().map(PathBuf::from).unwrap_or_else(|| default_games_dir().join(steam::folder_name(g.title.as_deref().unwrap_or(&g.store_id))));
                start_epic_install(p.inner().clone(), g.clone(), folder);
                return Err("L'installation n'était pas finie : Pulse la termine, le jeu sera prêt à la fin du téléchargement.".into());
            }
            // Pas encore vérifié depuis l'ouverture de Pulse : on regarde maintenant (une seule fois, 15 s au plus).
            if !EPIC_CHECKED.swap(true, std::sync::atomic::Ordering::SeqCst) {
                if let Ok(Some(list)) = tokio::time::timeout(Duration::from_secs(15), p.legendary.check_updates()).await { set_epic_updates(&p, list); p.update.notify_one(); }
            }
            // Mise à jour Epic en attente : un jeu périmé ne se connecte pas aux serveurs (RL…). Pulse la fait, puis lance le jeu.
            // Si elle a déjà échoué, on lance quand même (le jeu ne doit jamais rester bloqué).
            if p.library.updates.lock().unwrap().contains(&g.key) && !UPDATE_FAILED.lock().unwrap().contains(&g.key) {
                if let Some(dir) = g.install_dir.clone().map(PathBuf::from) {
                    let _ = p.app.emit("game:state", json!({ "key": g.key, "state": "idle" }));
                    LAUNCH_AFTER.lock().unwrap().insert(g.key.clone());
                    if !p.epic_jobs.lock().unwrap().contains_key(&g.key) { start_epic_job(p.inner().clone(), g.clone(), dir, false); }
                    return Err(format!("MAJ:Mise à jour de {} en cours : le jeu se lance tout seul à la fin.", g.title.as_deref().unwrap_or("ce jeu")));
                }
            }
            epic_prereqs(&p, &g).await;
            let log = p.data_dir.join("logs").join("epic-launch.log");
            let _ = p.legendary.ensure(&p.client).await;
            if let Err(e) = p.legendary.launch(&g.store_id, &log).await {
                // Legendary en échec (session, antivirus…) : le launcher Epic lance le jeu à sa place.
                log_to(&p.data_dir, &format!("epic launch {} : {e} → launcher Epic", g.store_id));
                launch_via_egl(&p, &g);
            } else {
                p.runner.track(g.clone());
                watch_eac(p.inner().clone(), g.clone());
            }
        } else {
            // Mise à jour Steam en attente et téléchargeur Steam connecté : Pulse la fait, puis lance le jeu.
            // Réussie ou non, le jeu se lance ensuite (Steam finit la mise à jour lui-même si besoin).
            if g.platform == "steam" && g.update && !p.runner.any_running() && !more::steamcmd_busy() && !UPDATE_FAILED.lock().unwrap().contains(&g.key) && more::owner_account(&p, &g.store_id).map(|a| more::ready_for(&p, &a)).unwrap_or(false) {
                if let Some((lib, folder)) = steam_place(&g) {
                    let p2 = p.inner().clone();
                    let g2 = g.clone();
                    let _ = p.app.emit("game:state", json!({ "key": g.key, "state": "idle" }));
                    tokio::spawn(async move {
                        if more::steamcmd_install(&p2, &g2.key, &g2.store_id, &lib, &folder, false).await.is_err() { UPDATE_FAILED.lock().unwrap().insert(g2.key.clone()); }
                        let _ = p2.app.emit("game:autolaunch", json!({ "key": g2.key }));
                    });
                    return Err(format!("MAJ:Mise à jour de {} en cours : le jeu se lance tout seul à la fin.", g.title.as_deref().unwrap_or("ce jeu")));
                }
            }
            let r = async {
                if g.platform == "steam" { more::before_steam_launch(&g.key)?; if !pulse_core::launcher::is_running("steam.exe") { pulse_core::launcher::mark_steam_by_pulse(); } }
                if g.platform == "steam" && g.installed { ensure_steam_owner(&p, &g).await?; }
                let sp = p.library.steam_path.lock().unwrap().clone();
                p.runner.launch(&g, sp.as_deref()).await
            }.await;
            if let Err(e) = r { log_to(&p.data_dir, &format!("lancement {} : {e}", g.key)); let _ = p.app.emit("game:state", json!({ "key": g.key, "state": "idle" })); return Err(e); }
            // Steam met à jour le jeu ou télécharge ses addons Workshop avant de le lancer : on le montre.
            if g.platform == "steam" { watch_launch_download(p.inner().clone(), g.clone()); }
        }
    }
    p.store.lock().unwrap().mark_played(&key);
    p.update.notify_one();
    Ok(true)
}

/// Installation : pour Steam, Pulse écrit lui-même le jeu « à télécharger » dans la bibliothèque choisie et
/// relance Steam en arrière-plan ; Steam télécharge sans rien afficher et Pulse montre la progression.
#[tauri::command]
async fn game_install(p: S<'_>, key: String, library: Option<String>) -> Result<bool, String> {
    let g = find(&p, &key)?;
    if p.demo { return Ok(true); }
    let sp = p.library.steam_path.lock().unwrap().clone();
    if g.platform == "steam" {
        let Some(steam_dir) = sp.clone() else { return Err("Steam n'est pas installé.".into()) };
        let lib = library.map(PathBuf::from).unwrap_or_else(|| steam_dir.clone());
        // Téléchargeur Steam de Pulse (SteamCMD) : sans le client Steam. En cas d'échec, Steam caché prend le relais.
        if more::owner_account(&p, &g.store_id).map(|a| more::ready_for(&p, &a)).unwrap_or(false) && !p.runner.any_running() {
            let p2 = p.inner().clone();
            tokio::spawn(async move {
                let folder = steam::folder_name(g.title.as_deref().unwrap_or("Game"));
                if let Err(e) = more::steamcmd_install(&p2, &g.key, &g.store_id, &lib, &folder, false).await {
                    if e != "login" && e != "cancelled" && e != "interrupted" {
                        if let Err(m) = steam_client_install(&p2, g.clone(), lib, steam_dir).await { let _ = p2.app.emit("game:progress", json!({ "key": g.key, "progress": { "error": m } })); }
                    }
                }
            });
            return Ok(true);
        }
        steam_client_install(&p, g, lib, steam_dir).await?;
        return Ok(true);
    }
    if g.platform == "epic" && p.store.lock().unwrap().data.epic_account.is_some() {
        let base = library.map(PathBuf::from).unwrap_or_else(default_games_dir);
        let folder = base.join(steam::folder_name(g.title.as_deref().unwrap_or(&g.store_id)));
        start_epic_install(p.inner().clone(), g, folder);
        return Ok(true);
    }
    p.runner.install(&g, sp.as_deref()).await?;
    Ok(true)
}

/// Téléchargement par le client Steam relancé en arrière-plan.
async fn steam_client_install(p: &Arc<Pulse>, g: Game, lib: PathBuf, steam_dir: PathBuf) -> Result<(), String> {
    {
        ensure_steam_owner(p, &g).await?;
        let owner = steam_account::current_steam_id(Some(&steam_dir));
        steam::write_install_manifest(&lib, &g.store_id, g.title.as_deref().unwrap_or("Game"), owner.as_deref()).map_err(|_| "Impossible d'installer sur ce disque : choisis-en un autre.".to_string())?;
        let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": { "done": false, "pct": 0, "bytes": 0, "total": 0 } }));
        pulse_core::launcher::restart_steam_silent(Some(&steam_dir)).await;
        watch_install(p.clone(), g);
    }
    Ok(())
}

fn default_games_dir() -> PathBuf {
    let drives = pulse_core::stores::disk::drives();
    let d = drives.into_iter().max_by_key(|d| sysinfo_free(d)).unwrap_or_else(|| PathBuf::from("C:\\"));
    d.join("Pulse Games")
}

fn sysinfo_free(p: &std::path::Path) -> u64 {
    pulse_core::launcher::disk_free(p).0
}

/// Téléchargements Epic pas finis à la fermeture de Pulse : repris au démarrage, là où ils en étaient.
/// Une installation mise en pause reste en pause. Une mise à jour en pause est oubliée : elle se refait au lancement du jeu,
/// pour que le jeu reste toujours jouable.
fn resume_epic_downloads(p: &Arc<Pulse>) {
    let (pending, paused): (Vec<(String, String)>, HashSet<String>) = { let s = p.store.lock().unwrap(); (s.data.epic_pending.clone().into_iter().collect(), s.data.epic_paused.iter().cloned().collect()) };
    for (key, folder) in pending {
        let folder = PathBuf::from(folder);
        match p.library.find(&key) {
            Some(g) if !g.installed => {
                // Installation neuve : marquée « neuve » pour qu'une annulation efface bien les fichiers partiels.
                let job = EpicJob { pid: Arc::new(Mutex::new(None)), folder: folder.clone(), paused: paused.contains(&key), fresh: true, verify: false, bumped: false };
                p.epic_jobs.lock().unwrap().insert(key.clone(), job);
                if paused.contains(&key) {
                    let _ = p.app.emit("game:progress", json!({ "key": key, "progress": { "done": false, "pct": 0, "bytes": 0, "total": 0, "paused": true, "via": "epic", "note": "En pause" } }));
                } else { start_epic_install(p.clone(), g, folder); }
            }
            Some(g) if g.installed && !paused.contains(&key) && g.install_dir.is_some() => start_epic_job(p.clone(), g, folder, false),
            _ => { let mut s = p.store.lock().unwrap(); s.data.epic_pending.remove(&key); s.data.epic_paused.remove(&key); s.save(); }
        }
    }
}

/// Téléchargement Epic par Pulse (Legendary) avec progression, pause (arrêt) et reprise.
fn start_epic_install(p: Arc<Pulse>, g: Game, folder: PathBuf) { start_epic_job(p, g, folder, false) }

/// Mise à jour Epic ratée : on ne bloque plus le jeu, il se lance s'il était demandé.
fn epic_update_failed(p: &Pulse, key: &str) {
    if !p.library.updates.lock().unwrap().contains(key) { return; }
    UPDATE_FAILED.lock().unwrap().insert(key.to_string());
    if LAUNCH_AFTER.lock().unwrap().remove(key) { let _ = p.app.emit("game:autolaunch", json!({ "key": key })); }
}

/// Lancements en cours (un seul par jeu).
static LAUNCHING: Mutex<std::collections::BTreeSet<String>> = Mutex::new(std::collections::BTreeSet::new());
/// Mises à jour qui ont échoué pendant cette session : on n'insiste plus, le jeu se lance.
static UPDATE_FAILED: Mutex<std::collections::BTreeSet<String>> = Mutex::new(std::collections::BTreeSet::new());

/// Arrêter un jeu (ou un lancement qui traîne) depuis Pulse.
#[tauri::command]
async fn game_stop(p: S<'_>, key: String) -> Result<bool, String> {
    let g = find(&p, &key)?;
    p.runner.forget(&key);
    LAUNCHING.lock().unwrap().remove(&key);
    if let Some(dir) = g.install_dir.clone() { let _ = tokio::task::spawn_blocking(move || pulse_core::launcher::stop_in(&dir)).await; }
    // Par le suivi des jeux : le mode jeu, le statut Discord et la sauvegarde de fin de partie suivent aussi.
    (p.runner.on_state)(&key, "idle");
    Ok(true)
}

/// Anti-triche qui refuse le jeu (« client de jeu non reconnu ») : le jeu n'est pas à la bonne version ou
/// ses fichiers sont abîmés. Pulse le répare et le met à jour tout seul, puis le relance.
fn watch_eac(p: Arc<Pulse>, g: Game) {
    let Some(product) = p.legendary.prereq(&g.store_id).and_then(|(_, args, _)| args.split_whitespace().nth(1).map(String::from)) else { return };
    let Some(base) = std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join("EasyAntiCheat").join(&product)) else { return };
    let since = std::time::SystemTime::now();
    tokio::spawn(async move {
        for _ in 0..30 {
            tokio::time::sleep(Duration::from_secs(2)).await;
            let Ok(dirs) = std::fs::read_dir(&base) else { continue };
            for d in dirs.flatten() {
                let log = d.path().join("anticheatlauncher.log");
                let fresh = std::fs::metadata(&log).and_then(|m| m.modified()).map(|t| t > since).unwrap_or(false);
                if !fresh { continue; }
                let text = std::fs::read_to_string(&log).unwrap_or_default();
                if text.contains("Launcher finished with: 301") { return; }
                if text.contains("Launcher finished with: 210") || text.contains("finished with: 2") && text.contains("Terminating with: 2") {
                    log_to(&p.data_dir, &format!("anti-triche {} : jeu non reconnu → réparation", g.store_id));
                    if p.runner.forget(&g.key) { (p.runner.on_state)(&g.key, "idle"); }
                    if UPDATE_FAILED.lock().unwrap().contains(&g.key) { return; }
                    UPDATE_FAILED.lock().unwrap().insert(g.key.clone());
                    if let Some(dir) = g.install_dir.clone().map(PathBuf::from) {
                        LAUNCH_AFTER.lock().unwrap().insert(g.key.clone());
                        p.library.updates.lock().unwrap().insert(g.key.clone());
                        let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": { "done": false, "pct": 0, "bytes": 0, "total": 0, "update": true, "via": "epic", "note": "L'anti-triche ne reconnaît pas cette version : Pulse répare et met à jour le jeu, puis le relance" } }));
                        if !p.epic_jobs.lock().unwrap().contains_key(&g.key) { start_epic_job(p.clone(), g.clone(), dir, true); }
                    }
                    return;
                }
            }
        }
    });
}

/// Lancement par le launcher Epic (Fortnite, ou si Legendary échoue).
fn launch_via_egl(p: &Pulse, g: &Game) {
    let _ = open::that_detached(format!("com.epicgames.launcher://apps/{}?action=launch&silent=true", g.store_id));
    p.runner.track(g.clone());
}

/// Liste des mises à jour Epic remplacée par la nouvelle, sans effacer les jeux Steam ni un jeu Epic
/// en cours de mise à jour ou de réparation (sinon il ne se relancerait plus tout seul à la fin).
fn set_epic_updates(p: &Pulse, list: impl IntoIterator<Item = String>) {
    let busy: HashSet<String> = p.epic_jobs.lock().unwrap().keys().cloned().collect();
    let mut u = p.library.updates.lock().unwrap();
    u.retain(|k| !k.starts_with("epic:") || busy.contains(k));
    u.extend(list.into_iter().map(|a| format!("epic:{a}")));
}

static EPIC_CHECKED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Jeux à lancer dès que leur mise à jour est finie.
static LAUNCH_AFTER: Mutex<std::collections::BTreeSet<String>> = Mutex::new(std::collections::BTreeSet::new());

/// Bibliothèque Steam et dossier d'un jeu Steam installé.
fn steam_place(g: &Game) -> Option<(PathBuf, String)> {
    let dir = PathBuf::from(g.install_dir.clone()?);
    let folder = dir.file_name()?.to_string_lossy().to_string();
    let lib = dir.parent()?.parent()?.parent()?.to_path_buf();
    Some((lib, folder))
}

/// Mettre à jour un jeu depuis Pulse (Epic par Legendary, Steam par le téléchargeur Steam ou Steam en arrière-plan).
#[tauri::command]
async fn game_update(p: S<'_>, key: String) -> Result<String, String> {
    let g = find(&p, &key)?;
    match g.platform.as_str() {
        "epic" if p.store.lock().unwrap().data.epic_account.is_some() => {
            let folder = g.install_dir.clone().map(PathBuf::from).ok_or("Dossier du jeu introuvable.")?;
            UPDATE_FAILED.lock().unwrap().remove(&g.key);
            if !p.epic_jobs.lock().unwrap().contains_key(&g.key) { start_epic_job(p.inner().clone(), g, folder, false); }
            Ok("started".into())
        }
        "steam" => {
            if p.runner.any_running() { return Err("Ferme ton jeu Steam en cours avant de lancer une mise à jour.".into()); }
            if more::owner_account(&p, &g.store_id).map(|a| more::ready_for(&p, &a)).unwrap_or(false) {
                let (lib, folder) = steam_place(&g).ok_or("Dossier du jeu introuvable.")?;
                let p2 = p.inner().clone();
                tokio::spawn(async move { let _ = more::steamcmd_install(&p2, &g.key, &g.store_id, &lib, &folder, false).await; });
                Ok("started".into())
            } else {
                // Sans téléchargeur connecté : Steam (caché) fait ses mises à jour tout seul.
                let sp = p.library.steam_path.lock().unwrap().clone();
                if !pulse_core::launcher::is_running("steam.exe") { pulse_core::launcher::restart_steam_silent(sp.as_deref()).await; }
                Ok("steam".into())
            }
        }
        _ => Err("Les mises à jour de ce jeu se font dans sa propre boutique.".into()),
    }
}

fn start_epic_job(p: Arc<Pulse>, g: Game, folder: PathBuf, verify: bool) {
    { let mut s = p.store.lock().unwrap(); s.data.epic_pending.insert(g.key.clone(), folder.to_string_lossy().into_owned()); s.data.epic_paused.remove(&g.key); s.save(); }
    let pid = Arc::new(Mutex::new(None));
    let was_fresh = p.epic_jobs.lock().unwrap().get(&g.key).map(|j| j.fresh).unwrap_or(false);
    let fresh = !verify && (was_fresh || !folder.exists()) && !p.legendary.is_installed(&g.store_id);
    p.epic_jobs.lock().unwrap().insert(g.key.clone(), EpicJob { pid: pid.clone(), folder: folder.clone(), paused: false, fresh, verify, bumped: false });
    tokio::spawn(async move {
        let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": { "done": false, "pct": 0, "bytes": 0, "total": 0 } }));
        // Le jeu tourne encore (lancé avant la mise à jour) : on le ferme, sinon ses fichiers ne peuvent pas être remplacés.
        let dir = folder.to_string_lossy().into_owned();
        if folder.exists() { let _ = tokio::task::spawn_blocking(move || if pulse_core::launcher::game_running_in(&dir) { pulse_core::launcher::stop_in(&dir) }).await; }
        if let Err(e) = p.legendary.ensure(&p.client).await {
            let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": { "error": if e.starts_with("network") { "Erreur de connexion." } else { "Impossible de préparer le téléchargement." } } }));
            p.epic_jobs.lock().unwrap().remove(&g.key);
            epic_update_failed(&p, &g.key);
            return;
        }
        let app = p.app.clone();
        let key = g.key.clone();
        let mut last = std::time::Instant::now() - Duration::from_secs(5);
        let log = p.data_dir.join("logs").join("epic-install.log");
        p.library.epic_busy.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        // Session Epic encore valide ? Sinon on le dit clairement.
        if p.legendary.session_expired().await {
            p.library.epic_busy.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
            p.epic_jobs.lock().unwrap().remove(&g.key);
            { let mut s = p.store.lock().unwrap(); s.data.epic_account = None; s.save(); }
            log_to(&p.data_dir, "epic : session refusée avant installation");
            let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": { "error": "Ta connexion Epic a expiré : reconnecte-toi dans Réglages › Boutiques › Epic." } }));
            epic_update_failed(&p, &g.key);
            p.update.notify_one();
            return;
        }
        // Estimation de la taille : même jeu déjà installé ailleurs (Steam…), si Epic ne la donne pas.
        let estimate = g.title.as_deref().map(pulse_core::text::norm_title).and_then(|n| p.library.games.lock().unwrap().iter().filter(|x| x.key != g.key && x.title.as_deref().map(pulse_core::text::norm_title).as_deref() == Some(n.as_str())).filter_map(|x| x.size_bytes).max()).unwrap_or(0);
        // Un autre téléchargement Epic passe d'abord : affiché « en attente ».
        if p.legendary.busy() { let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": { "done": false, "pct": 0, "bytes": 0, "total": 0, "queued": true, "via": "epic", "note": "En attente : un autre jeu Epic se télécharge" } })); }
        let r = p.legendary.install(&g.store_id, &folder, &log, estimate, verify, move |pr| {
            if last.elapsed() < Duration::from_millis(700) { return; }
            last = std::time::Instant::now();
            let _ = app.emit("game:progress", json!({ "key": key, "progress": { "done": false, "pct": pr.pct, "bytes": pr.bytes, "total": pr.total, "speed": pr.speed, "paused": false, "via": "epic" } }));
        }, &pid).await;
        p.library.epic_busy.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
        // Téléchargements mis de côté pour celui-ci (« Mettre en premier ») : ils reprennent.
        let bumped: Vec<(String, PathBuf, bool)> = p.epic_jobs.lock().unwrap().iter_mut().filter(|(k, j)| **k != g.key && j.bumped).map(|(k, j)| { j.bumped = false; (k.clone(), j.folder.clone(), j.verify) }).collect();
        for (k, folder, v) in bumped { if let Some(x) = p.library.find(&k) { start_epic_job(p.clone(), x, folder, v); } }
        let (paused, cancelled) = { let j = p.epic_jobs.lock().unwrap(); (j.get(&g.key).map(|j| j.paused).unwrap_or(false), !j.contains_key(&g.key)) };
        match r {
            Ok(()) => {
                let was_fresh = p.epic_jobs.lock().unwrap().remove(&g.key).map(|j| j.fresh).unwrap_or(false);
                { let mut s = p.store.lock().unwrap(); s.data.epic_pending.remove(&g.key); s.save(); }
                let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": { "done": true, "fresh": was_fresh } }));
                p.library.updates.lock().unwrap().remove(&g.key);
                // Même version vue par le launcher Epic : pas de re-téléchargement de son côté.
                p.legendary.egl_sync().await;
                // Anti-triche du jeu enregistré dès la fin du téléchargement (pas au moment de jouer).
                epic_prereqs(&p, &g).await;
                p.library.scan().await;
                p.update.notify_one();
                if LAUNCH_AFTER.lock().unwrap().remove(&g.key) { let _ = p.app.emit("game:autolaunch", json!({ "key": g.key })); }
            }
            Err(_) if paused || cancelled => {}
            Err(e) => {
                p.epic_jobs.lock().unwrap().remove(&g.key);
                { let mut s = p.store.lock().unwrap(); s.data.epic_pending.remove(&g.key); s.save(); }
                log_to(&p.data_dir, &format!("epic install {} : {e}", g.store_id));
                let msg = match e.as_str() {
                    "space" => "Plus assez de place sur le disque.".to_string(),
                    "network" => "Erreur de connexion.".to_string(),
                    "not_owned" => "Ce jeu n'est pas dans ta bibliothèque Epic.".to_string(),
                    "busy" => "Un autre téléchargement Epic est en cours : attends qu'il finisse.".to_string(),
                    other => match other.strip_prefix("other:") {
                        Some(l) => format!("Epic a refusé l'installation : {}", l.rsplit("] ").next().unwrap_or(l).chars().take(160).collect::<String>()),
                        None => "Le téléchargement s'est arrêté sans raison connue. Réessaie.".to_string(),
                    },
                };
                let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": { "error": msg } }));
                epic_update_failed(&p, &g.key);
            }
        }
    });
}

#[tauri::command]
fn download_pause(p: S<'_>, key: Option<String>, on: bool) -> bool {
    // Epic (Pulse) : pause = on arrête Legendary ; reprise = on relance, il continue où il en était.
    if let Some(k) = key.clone() {
        let job = p.epic_jobs.lock().unwrap().get(&k).cloned();
        if let Some(job) = job {
            if on {
                if let Some(id) = *job.pid.lock().unwrap() { Legendary::stop(id); }
                if let Some(j) = p.epic_jobs.lock().unwrap().get_mut(&k) { j.paused = true; }
                // Reste en pause même si Pulse ou le PC redémarre.
                { let mut s = p.store.lock().unwrap(); s.data.epic_paused.insert(k.clone()); s.save(); }
            } else if let Some(g) = p.library.find(&k) {
                start_epic_job(p.inner().clone(), g, job.folder, job.verify);
            }
            return true;
        }
    }
    // Jamais geler le client Steam pendant une partie (le jeu perdrait Steam).
    if on && !more::steamcmd_busy() && p.runner.any_running() { return false; }
    let ok = pulse_core::launcher::set_suspended(if more::steamcmd_busy() { "steamcmd.exe" } else { "steam.exe" }, on);
    *p.paused.lock().unwrap() = on && ok;
    ok
}

/// « Mettre en premier » : ce téléchargement passe devant les autres, qui reprennent après lui.
#[tauri::command]
async fn download_first(p: S<'_>, key: String) -> Result<bool, String> {
    if p.epic_jobs.lock().unwrap().contains_key(&key) {
        let others: Vec<(String, Option<u32>)> = p.epic_jobs.lock().unwrap().iter().filter(|(k, j)| **k != key && !j.paused).map(|(k, j)| (k.clone(), *j.pid.lock().unwrap())).collect();
        for (k, pid) in others {
            match pid { Some(id) if id != 0 => Legendary::stop(id), _ => { if let Some(j) = p.epic_jobs.lock().unwrap().get(&k) { *j.pid.lock().unwrap() = Some(0); } } }
            if let Some(j) = p.epic_jobs.lock().unwrap().get_mut(&k) { j.paused = true; j.bumped = true; }
            let _ = p.app.emit("game:progress", json!({ "key": k, "progress": { "done": false, "pct": 0, "paused": true, "queued": true, "via": "epic", "note": "Reprend après le jeu passé en premier" } }));
        }
        return Ok(true);
    }
    if more::steamcmd_busy() && more::current().map(|c| c != key).unwrap_or(false) {
        more::interrupt_for(&key);
        let p2 = p.inner().clone();
        tokio::spawn(async move {
            // Attend que ce jeu ait fini, puis relance ceux mis de côté.
            for _ in 0..7200 { tokio::time::sleep(Duration::from_secs(3)).await; if more::current().as_deref() == Some(key.as_str()) { break; } }
            for _ in 0..7200 { tokio::time::sleep(Duration::from_secs(3)).await; if more::current().as_deref() != Some(key.as_str()) { break; } }
            more::resume_after_play(&p2).await;
        });
        return Ok(true);
    }
    Err("Steam choisit lui-même l'ordre de ses téléchargements. Pour le choisir dans Pulse, connecte le téléchargeur Steam (Réglages › En jeu).".into())
}

#[tauri::command]
async fn download_cancel(p: S<'_>, key: String) -> Result<bool, String> {
    let g = find(&p, &key)?;
    let job = p.epic_jobs.lock().unwrap().remove(&key);
    if let Some(job) = job {
        { let mut s = p.store.lock().unwrap(); s.data.epic_pending.remove(&key); s.data.epic_paused.remove(&key); s.save(); }
        if let Some(id) = *job.pid.lock().unwrap() { Legendary::stop(id); }
        tokio::time::sleep(Duration::from_millis(800)).await;
        // Seulement un jeu neuf jamais fini : une mise à jour ou une vérification annulée garde le jeu.
        if job.fresh && !p.legendary.is_installed(&g.store_id) && job.folder.parent().is_some() { let _ = fs::remove_dir_all(&job.folder); }
        let _ = fs::remove_file(p.legendary.resume_file(&g.store_id));
        epic_update_failed(&p, &key);
        let _ = p.app.emit("game:progress", json!({ "key": key, "progress": null }));
        return Ok(true);
    }
    *p.paused.lock().unwrap() = false;
    if more::current().as_deref() == Some(key.as_str()) {
        // Téléchargement par SteamCMD de CE jeu : arrêté, dossier nettoyé par steamcmd_install.
        pulse_core::launcher::set_suspended("steamcmd.exe", false);
        p.cancelled.lock().unwrap().insert(key.clone());
        more::steamcmd_stop();
        return Ok(true);
    }
    if more::drop_pending(&key) { let _ = p.app.emit("game:progress", json!({ "key": key, "progress": null })); return Ok(true); }
    let sp = p.library.steam_path.lock().unwrap().clone();
    let Some(sp) = sp else { return Ok(false) };
    p.cancelled.lock().unwrap().insert(key.clone());
    let ok = pulse_core::launcher::cancel_steam_download(&sp, &g.store_id).await;
    p.library.scan().await;
    Ok(ok)
}

/// Vérifier les fichiers : Epic → Legendary vérifie tout et retélécharge ce qui manque ; Steam → vérification de Steam.
#[tauri::command]
async fn game_verify(p: S<'_>, key: String) -> Result<bool, String> {
    let g = find(&p, &key)?;
    match g.platform.as_str() {
        "epic" if p.store.lock().unwrap().data.epic_account.is_some() => {
            let folder = g.install_dir.clone().map(PathBuf::from).ok_or("Dossier du jeu introuvable.")?;
            // La vérification réenregistre aussi l'anti-triche du jeu.
            { let mut s = p.store.lock().unwrap(); s.data.epic_prereqs.retain(|k| !k.starts_with(&format!("eac:{}:", g.store_id))); s.save(); }
            start_epic_job(p.inner().clone(), g, folder, true);
            Ok(true)
        }
        "steam" if more::owner_account(&p, &g.store_id).map(|a| more::ready_for(&p, &a)).unwrap_or(false) && g.install_dir.is_some() => {
            let dir = PathBuf::from(g.install_dir.clone().unwrap());
            let folder = dir.file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default();
            let lib = dir.parent().and_then(|c| c.parent()).and_then(|s| s.parent()).map(PathBuf::from).ok_or("Dossier du jeu introuvable.")?;
            let p2 = p.inner().clone();
            tokio::spawn(async move {
                match more::steamcmd_install(&p2, &g.key, &g.store_id, &lib, &folder, true).await {
                    Err(e) if e != "login" && e != "cancelled" && e != "interrupted" => { let _ = p2.app.emit("game:progress", json!({ "key": g.key, "progress": null })); let _ = open::that_detached(format!("steam://validate/{}", g.store_id)); }
                    _ => {}
                }
            });
            Ok(true)
        }
        "steam" => { let _ = open::that_detached(format!("steam://validate/{}", g.store_id)); Ok(true) }
        _ => Err("Vérifie ce jeu depuis son launcher.".into()),
    }
}

/// Désinstaller (fichiers supprimés). Epic : par Legendary. Steam : Steam fermé, jeu retiré, Steam relancé caché.
#[tauri::command]
async fn game_uninstall(p: S<'_>, key: String) -> Result<bool, String> {
    let g = find(&p, &key)?;
    if !g.installed && g.install_dir.is_none() { return Ok(false); }
    if g.install_dir.as_deref().map(pulse_core::launcher::running_in).unwrap_or(false) { return Err("Ferme le jeu avant de le désinstaller.".into()); }
    if p.epic_jobs.lock().unwrap().contains_key(&key) || more::current().as_deref() == Some(key.as_str()) { return Err("Le jeu est en train de se télécharger : annule d'abord le téléchargement.".into()); }
    if g.platform == "steam" && p.runner.any_running() { return Err("Ferme ton jeu Steam en cours : Steam doit être fermé pour désinstaller.".into()); }
    let ok = match g.platform.as_str() {
        "epic" if g.launch.as_ref().map(|l| l.kind == "legendary").unwrap_or(false) || p.store.lock().unwrap().data.epic_account.is_some() => {
            let ok = p.legendary.uninstall(&g.store_id).await;
            if let Some(d) = g.install_dir.as_ref().filter(|d| d.to_lowercase().contains("pulse games")) { let _ = fs::remove_dir_all(d); }
            ok
        }
        "steam" => {
            let sp = p.library.steam_path.lock().unwrap().clone();
            let Some(sp) = sp else { return Err("Steam n'est pas installé.".into()) };
            pulse_core::launcher::uninstall_steam_game(&sp, &g.store_id).await
        }
        _ => return Err("Désinstalle ce jeu depuis son launcher.".into()),
    };
    log_to(&p.data_dir, &format!("désinstallation {} : {ok}", g.key));
    p.library.scan().await;
    p.update.notify_one();
    if ok { Ok(true) } else { Err("La désinstallation a échoué.".into()) }
}

/// Derniers clips Clipz de ce jeu (lus seulement à l'ouverture de la page du jeu).
#[tauri::command]
async fn game_clips(p: S<'_>, key: String) -> Result<Value, String> {
    let g = find(&p, &key)?;
    let title = g.title.unwrap_or_default();
    Ok(tokio::task::spawn_blocking(move || extras::clipz_clips(&title)).await.unwrap_or(Value::Null))
}

#[tauri::command]
fn clip_open(path: String) -> bool { extras::clipz_open(&path) }

/// Succès Steam du jeu (compte qui le possède, sinon le compte principal).
#[tauri::command]
async fn game_achievements(p: S<'_>, key: String) -> Result<Value, String> {
    let g = find(&p, &key)?;
    if g.platform != "steam" { return Ok(json!({ "available": false, "reason": "store" })); }
    let (keys, who) = {
        let s = p.store.lock().unwrap();
        let who = s.data.steam_accounts.iter().find(|a| a.owned.iter().any(|o| o.id == g.store_id)).map(|a| a.steam_id.clone())
            .or_else(|| g.owner.clone()).or_else(|| s.data.primary().map(|a| a.steam_id.clone()));
        (s.data.settings.all_keys(), who)
    };
    let Some(who) = who else { return Ok(json!({ "available": false, "reason": "account" })) };
    // Chaque clé voit toujours son propre compte : on garde la réponse la plus complète.
    let mut best = json!({ "available": false, "reason": "key" });
    for k in keys {
        let r = extras::steam_achievements(&p.client, &k, &who, &g.store_id).await;
        if r["available"] == true && (best["available"] != true || r["private"] == false) { best = r; if best["private"] == false { break; } }
        else if best["available"] != true { best = r; }
    }
    Ok(best)
}

#[tauri::command]
fn game_prefer(p: S<'_>, key: String) -> bool {
    p.library.prefer(&key);
    { let mut s = p.store.lock().unwrap(); s.touch_settings(); s.save(); }
    p.update.notify_one();
    let _ = p.app.emit("settings:changed", ());
    true
}

/// Plateformes : jeux trouvés et affichage activé ou non dans la bibliothèque.
#[tauri::command]
fn platforms_status(p: S<'_>) -> Value {
    let detected = p.library.view().platforms.detected;
    let disabled = p.store.lock().unwrap().data.settings.disabled_platforms.clone();
    json!(pulse_core::library::PLATFORM_ORDER.iter().map(|pl| json!({ "platform": pl, "count": detected.get(*pl).copied().unwrap_or(0), "enabled": !disabled.iter().any(|d| d == pl) })).collect::<Vec<_>>())
}

#[tauri::command]
fn platforms_set(p: S<'_>, platform: String, enabled: bool) -> Value {
    {
        let mut s = p.store.lock().unwrap();
        s.data.settings.disabled_platforms.retain(|d| d != &platform);
        if !enabled { s.data.settings.disabled_platforms.push(platform); }
        s.touch_settings();
        s.save();
    }
    p.update.notify_one();
    let _ = p.app.emit("settings:changed", ());
    platforms_status(p)
}

/// Ouvre le launcher d'une boutique (pour s'y connecter).
#[tauri::command]
fn open_launcher(platform: String) -> bool {
    let uri = match platform.as_str() {
        "steam" => "steam://open/main",
        "epic" => "com.epicgames.launcher://store",
        "ubisoft" => "uplay://",
        "ea" => "origin2://library/open",
        "gog" => "goggalaxy://openGalaxyClient",
        "battlenet" => "battlenet://",
        "rockstar" => "rockstar://",
        "riot" => "riotclient://",
        _ => return false,
    };
    open::that_detached(uri).is_ok()
}

#[tauri::command]
fn steam_libraries(p: S<'_>) -> Value {
    let sp = p.library.steam_path.lock().unwrap().clone();
    let list = sp.map(|s| pulse_core::launcher::steam_libraries(&s)).unwrap_or_default();
    json!(list.into_iter().map(|(path, free, total)| json!({ "path": path.to_string_lossy(), "free": free, "total": total })).collect::<Vec<_>>())
}

/// Installation Steam : progression lue dans appmanifest_<id>.acf.
fn watch_launch_download(p: Arc<Pulse>, g: Game) {
    tokio::spawn(async move {
        let Some(sp) = p.library.steam_path.lock().unwrap().clone() else { return };
        let mut shown = false;
        let mut last: Option<(u32, u64)> = None;
        let mut est = 0u64;
        for i in 0..900 {
            tokio::time::sleep(Duration::from_secs(2)).await;
            match steam::launch_download(&sp, &g.store_id) {
                Some((workshop, stage)) => {
                    if let Some((pid, w)) = pulse_core::launcher::io_written("steam.exe") { if let Some((lp, lw)) = last { if lp == pid && w >= lw { est += w - lw; } } last = Some((pid, w)); }
                    let pct = if stage > 0 { (est as f64 / stage as f64 * 100.0).min(99.0) } else { 0.0 };
                    let note = if workshop { "Steam télécharge tes addons Workshop avant de lancer le jeu" } else { "Steam met le jeu à jour avant de le lancer" };
                    let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": { "done": false, "pct": pct, "bytes": est.min(stage), "total": stage, "update": true, "note": note, "via": "steam" } }));
                    shown = true;
                }
                None if shown => { let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": null })); break; }
                None if i > 30 => break,
                None => {}
            }
        }
    });
}

fn watch_install(p: Arc<Pulse>, g: Game) {
    if !p.watching.lock().unwrap().insert(g.key.clone()) { return; }
    tokio::spawn(async move {
        let start = std::time::Instant::now();
        // Steam n'écrit la progression dans son manifest que rarement : on compte ce qu'il écrit sur le disque.
        let mut io_last: Option<(u32, u64)> = None;
        let mut io_est: u64 = 0;
        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;
            if let Some((pid, w)) = pulse_core::launcher::io_written("steam.exe") {
                if let Some((lp, lw)) = io_last { if lp == pid && w >= lw { io_est += w - lw; } }
                io_last = Some((pid, w));
            }
            if p.cancelled.lock().unwrap().remove(&g.key) {
                let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": null }));
                break;
            }
            let paused = *p.paused.lock().unwrap();
            let sp = p.library.steam_path.lock().unwrap().clone();
            let Some(sp) = sp else { break };
            match steam::install_state(&sp, &g.store_id) {
                Some((true, ..)) => {
                    let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": { "done": true, "fresh": true } }));
                    p.library.scan().await;
                    break;
                }
                // Rien téléchargé : seulement si Steam tourne et ne télécharge aucun autre jeu (sinon : en file d'attente).
                Some((false, 0, 0, _, _)) if io_est < 50_000_000 && steam::active_download(&sp).is_none() && !paused && start.elapsed() > Duration::from_secs(300) && pulse_core::launcher::is_running("steam.exe") && !p.library.games.lock().unwrap().iter().any(|x| x.platform == "steam" && x.installing && x.key != g.key) => {
                    // Steam n'a jamais commencé : jeu absent du compte connecté. On nettoie pour ne pas rester bloqué.
                    let _ = pulse_core::launcher::cancel_steam_download(&sp, &g.store_id).await;
                    let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": { "error": "Steam ne télécharge pas ce jeu : il n'est pas dans la bibliothèque du compte connecté." } }));
                    p.library.scan().await;
                    break;
                }
                Some((false, done, total, stage, staged)) => {
                    // Steam télécharge un autre jeu d'abord : en attente (le compteur d'écriture n'est pas à lui).
                    let active = steam::active_download(&sp);
                    let queued = active.as_ref().map(|a| a != &g.store_id).unwrap_or(false);
                    if queued { io_est = 0; }
                    // Sur le disque (décompressé) : ce que Steam a écrit, rapporté à la taille finale du jeu.
                    let (bytes, all) = if stage > 0 { (staged.max(io_est).min(stage * 99 / 100), stage) } else { (done, total) };
                    let pct = if all > 0 { (bytes as f64 / all as f64 * 100.0).min(100.0) } else { 0.0 };
                    let other = active.filter(|_| queued).and_then(|a| p.library.find(&format!("steam:{a}"))).and_then(|x| x.title);
                    let note = if queued { Some(format!("En attente : Steam télécharge d'abord {}", other.unwrap_or_else(|| "un autre jeu".into()))) } else { None };
                    let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": { "done": false, "pct": pct, "bytes": bytes, "total": all, "paused": paused, "queued": queued, "note": note, "via": "steam" } }));
                }
                None if start.elapsed() > Duration::from_secs(300) => { let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": { "error": "Le téléchargement n'a pas démarré : vérifie ta connexion." } })); break; }
                None => {}
            }
            if start.elapsed() > Duration::from_secs(6 * 3600) { break; }
        }
        p.watching.lock().unwrap().remove(&g.key);
    });
}

#[tauri::command]
fn game_favorite(p: S<'_>, key: String, on: bool) -> bool { p.store.lock().unwrap().set_favorite(&key, on); p.update.notify_one(); true }

#[tauri::command]
fn game_folder(p: S<'_>, key: String) -> bool {
    if let Some(d) = p.library.find(&key).and_then(|g| g.install_dir) { let _ = open::that_detached(d); }
    true
}

#[tauri::command]
fn game_refresh_art(p: S<'_>, key: String) -> bool {
    if let Some(g) = p.library.find(&key) { p.artwork.request(&g, true); }
    true
}

#[tauri::command]
async fn game_details(p: S<'_>, key: String) -> Result<GameDetails, String> {
    let Some(g) = p.library.find(&key) else { return Ok(GameDetails::default()) };
    Ok(p.details.get(&g).await)
}

#[tauri::command]
async fn game_wallpaper(p: S<'_>, key: String, source: Option<String>) -> Result<bool, String> {
    let src = match source.as_deref() {
        Some("local") => {
            use tauri_plugin_dialog::DialogExt;
            let (tx, rx) = oneshot::channel();
            p.app.dialog().file().set_title("Choisir une image de fond").add_filter("Images", &["jpg", "jpeg", "png", "webp"]).pick_file(move |f| { let _ = tx.send(f); });
            match rx.await.ok().flatten().and_then(|f| f.into_path().ok()) { Some(path) => Some(path.to_string_lossy().into_owned()), None => return Ok(false) }
        }
        other => other.map(String::from),
    };
    let ok = p.artwork.set_wallpaper(&key, src.as_deref()).await;
    p.update.notify_one();
    Ok(ok)
}

// ---------- réglages, compte ----------

#[tauri::command]
fn settings_get(p: S<'_>) -> Value {
    let s = p.store.lock().unwrap().data.settings.clone();
    json!({ "steamGridDbKey": s.steam_grid_db_key, "version": p.app.package_info().version.to_string(), "gameMode": s.game_mode.unwrap_or(true), "discordAppId": s.discord_app_id, "discordStatus": s.discord_status.unwrap_or(true), "autostart": s.autostart.unwrap_or(true), "forceFront": s.force_front.unwrap_or(true), "dlLimit": s.dl_limit, "channel": s.channel.clone().unwrap_or_else(|| "stable".into()),
        "steamcmdAccounts": more::accounts(&p).into_iter().map(|a| json!({ "name": a.account_name, "persona": a.persona, "ready": more::ready_for(&p, &a.account_name) })).collect::<Vec<_>>() })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SettingsPatch { steam_grid_db_key: Option<String>, game_mode: Option<bool>, discord_app_id: Option<String>, discord_status: Option<bool>, autostart: Option<bool>, force_front: Option<bool>, dl_limit: Option<u32>, channel: Option<String> }

#[tauri::command]
fn settings_set(p: S<'_>, patch: SettingsPatch) -> Value {
    let mut art = false;
    {
        let mut s = p.store.lock().unwrap();
        if let Some(k) = patch.steam_grid_db_key { let k = k.trim().to_string(); art = s.data.settings.steam_grid_db_key != k && !k.is_empty(); s.data.settings.steam_grid_db_key = k; }
        if let Some(v) = patch.game_mode { s.data.settings.game_mode = Some(v); }
        if let Some(v) = patch.discord_app_id { s.data.settings.discord_app_id = v.trim().chars().filter(|c| c.is_ascii_digit()).collect(); }
        if let Some(v) = patch.discord_status { s.data.settings.discord_status = Some(v); if !v { extras::discord_clear(); } }
        if let Some(v) = patch.autostart { s.data.settings.autostart = Some(v); }
        if let Some(v) = patch.force_front { s.data.settings.force_front = Some(v); }
        if let Some(v) = patch.dl_limit { s.data.settings.dl_limit = v.min(1000); }
        if let Some(v) = patch.channel.filter(|v| v == "beta" || v == "stable") { s.data.settings.channel = Some(v); }
        s.touch_settings();
        if !p.demo { more::apply_startup(s.data.settings.autostart.unwrap_or(true), s.data.settings.force_front.unwrap_or(true)); }
        s.save();
    }
    if art { p.library.missing_art(); }
    let _ = p.app.emit("settings:changed", ());
    settings_get(p)
}

/// Réglages à garder dans le compte Pulse (pour les retrouver sur un autre PC).
#[tauri::command]
fn settings_export(p: S<'_>) -> Value { p.store.lock().unwrap().data.portable_settings() }

/// Réglages venus du compte Pulse : pris seulement s'ils sont plus récents que ceux de ce PC.
#[tauri::command]
fn settings_import(p: S<'_>, value: Value) -> bool {
    let ok = {
        let mut s = p.store.lock().unwrap();
        let ok = s.data.apply_portable(&value);
        if ok { s.save(); if !p.demo { more::apply_startup(s.data.settings.autostart.unwrap_or(true), s.data.settings.force_front.unwrap_or(true)); } }
        ok
    };
    if ok { p.update.notify_one(); }
    ok
}

/// La nouvelle version de Pulse a bien démarré (interface affichée) : pas de retour à l'ancienne.
#[tauri::command]
fn boot_ok(p: S<'_>) { let _ = fs::write(p.data_dir.join("boot-ok.txt"), BUILD_SHA.unwrap_or("dev")); }

#[tauri::command]
fn cloud_merge(p: S<'_>, rows: Vec<CloudRow>) -> bool { p.store.lock().unwrap().merge(&rows); p.update.notify_one(); true }

#[tauri::command]
fn open_url(url: String) -> bool {
    if url.starts_with("https://") { let _ = open::that_detached(url); }
    true
}

#[tauri::command]
fn log_error(p: S<'_>, text: String) { log_to(&p.data_dir, &format!("interface {}", text.chars().take(4000).collect::<String>())); }

#[tauri::command]
fn demo_ready(p: S<'_>, name: String) { if let Some(tx) = p.demo_ready.lock().unwrap().take() { let _ = tx.send(name); } }

fn steam_status_of(p: &Pulse) -> Value {
    let st = p.store.lock().unwrap().data.clone();
    let sp = p.library.steam_path.lock().unwrap().clone();
    let linked: Vec<String> = st.steam_accounts.iter().map(|a| a.steam_id.clone()).collect();
    let primary = st.primary().map(|a| a.steam_id.clone());
    let active = steam_account::current_steam_id(sp.as_deref());
    let mut accs: Vec<&SteamLink> = st.steam_accounts.iter().collect();
    accs.sort_by_key(|a| Some(&a.steam_id) != primary.as_ref());
    json!({
        "accounts": accs.iter().map(|s| json!({ "steamId": s.steam_id, "persona": s.persona, "count": s.owned.len(), "hours": s.owned.iter().map(|o| o.minutes).sum::<u64>() / 60, "error": s.error, "fetchedAt": s.fetched_at, "source": s.source, "primary": Some(&s.steam_id) == primary.as_ref(), "active": Some(&s.steam_id) == active.as_ref(), "partial": s.owned.len() <= 3 })).collect::<Vec<_>>(),
        "connected": st.primary().map(|s| json!({ "steamId": s.steam_id, "persona": s.persona, "count": s.owned.len(), "error": s.error })),
        "local": steam_account::local_accounts(sp.as_deref()).into_iter().filter(|a| !linked.contains(&a.steam_id)).collect::<Vec<_>>(),
        "hasApiKey": !st.settings.all_keys().is_empty(),
        "keys": st.settings.all_keys().len(),
        "steamInstalled": sp.is_some(),
    })
}

/// Relie (ou rafraîchit) un compte Steam : lit tous ses jeux et ses heures.
async fn connect_steam(p: &Pulse, steam_id: String, persona: Option<String>) {
    let sp = p.library.steam_path.lock().unwrap().clone();
    let name = persona.filter(|x| !x.is_empty()).or_else(|| steam_account::local_accounts(sp.as_deref()).into_iter().find(|a| a.steam_id == steam_id).map(|a| a.persona)).unwrap_or_else(|| steam_id.clone());
    let keys = p.store.lock().unwrap().data.settings.all_keys();
    let r = steam_account::fetch_owned(&p.client, &steam_id, &keys).await;
    {
        let mut s = p.store.lock().unwrap();
        let prev = s.data.steam_accounts.iter().find(|x| x.steam_id == steam_id).cloned();
        let link = match r {
            Ok((owned, source)) => SteamLink { steam_id: steam_id.clone(), persona: name, owned, error: None, fetched_at: Some(pulse_core::model::now_iso()), source: Some(source.into()) },
            Err(e) => SteamLink { steam_id: steam_id.clone(), persona: name, owned: prev.as_ref().map(|x| x.owned.clone()).unwrap_or_default(), error: Some(e), fetched_at: prev.as_ref().and_then(|x| x.fetched_at.clone()), source: prev.and_then(|x| x.source) },
        };
        match s.data.steam_accounts.iter_mut().find(|x| x.steam_id == steam_id) { Some(x) => *x = link, None => s.data.steam_accounts.push(link) }
        s.save();
    }
    p.library.scan().await;
    p.update.notify_one();
}

#[tauri::command]
fn steam_status(p: S<'_>) -> Value { steam_status_of(&p) }

#[tauri::command]
async fn steam_connect(p: S<'_>, steam_id: String, persona: Option<String>) -> Result<Value, String> {
    connect_steam(&p, steam_id, persona).await;
    Ok(steam_status_of(&p))
}

/// Compte principal : ses heures sont celles affichées partout.
#[tauri::command]
async fn steam_set_primary(p: S<'_>, steam_id: String) -> Result<Value, String> {
    { let mut s = p.store.lock().unwrap(); s.data.steam_primary = Some(steam_id); s.save(); }
    p.library.scan().await;
    p.update.notify_one();
    Ok(steam_status_of(&p))
}

/// Jeu Steam d'un autre compte : Pulse connecte Steam au bon compte (en arrière-plan) avant d'installer ou de lancer.
async fn ensure_steam_owner(p: &Pulse, g: &Game) -> Result<(), String> {
    let sp = p.library.steam_path.lock().unwrap().clone();
    let Some(sp) = sp else { return Ok(()) };
    let owners: Vec<(String, String)> = {
        let s = p.store.lock().unwrap();
        let mut o: Vec<(String, String)> = s.data.steam_accounts.iter().filter(|a| a.owned.iter().any(|x| x.id == g.store_id)).map(|a| (a.steam_id.clone(), a.persona.clone())).collect();
        if let Some(own) = &g.owner { if !o.iter().any(|x| &x.0 == own) { let name = s.data.steam_accounts.iter().find(|a| &a.steam_id == own).map(|a| a.persona.clone()).unwrap_or_else(|| own.clone()); o.push((own.clone(), name)); } }
        o
    };
    if owners.is_empty() || p.runner.any_running() { return Ok(()); }
    let active = steam_account::current_steam_id(Some(&sp));
    // Liste des jeux du compte actif inconnue (profil privé…) : on ne change pas de compte sur une simple supposition.
    if let Some(a) = &active { if p.store.lock().unwrap().data.steam_accounts.iter().any(|x| &x.steam_id == a && x.owned.is_empty()) { return Ok(()); } }
    if active.as_ref().map(|a| owners.iter().any(|o| &o.0 == a)).unwrap_or(false) { return Ok(()); }
    for (id, _) in &owners {
        if steam_account::switch_account(&sp, id) {
            pulse_core::launcher::restart_steam_silent(Some(&sp)).await;
            // Steam a besoin de quelques secondes pour se connecter au compte.
            for _ in 0..40 { tokio::time::sleep(Duration::from_millis(500)).await; if steam_account::active_steam_id().as_ref() == Some(id) { break; } }
            return Ok(());
        }
    }
    // Propriétaire pas relié à Pulse (ou mot de passe pas retenu par Steam) : nom lisible pour le message.
    let name = steam_account::local_accounts(Some(&sp)).into_iter().find(|a| a.steam_id == owners[0].0).map(|a| a.persona).unwrap_or_else(|| owners[0].1.clone());
    let name = if name.chars().all(|c| c.is_ascii_digit()) { "un autre compte".to_string() } else { format!("le compte « {name} »") };
    let other = p.library.games.lock().unwrap().iter().any(|x| x.platform != "steam" && x.title.as_deref().map(pulse_core::text::norm_title) == g.title.as_deref().map(pulse_core::text::norm_title));
    Err(format!("Ce jeu Steam est sur {name}, pas sur ton compte connecté dans Steam.{}", if other { " Lance-le via Epic Games (menu « via »)." } else { " Connecte-toi à ce compte dans Steam en cochant « Se souvenir de moi », Pulse changera de compte tout seul ensuite." }))
}

#[tauri::command]
async fn steam_disconnect(p: S<'_>, steam_id: Option<String>) -> Result<Value, String> {
    {
        let mut s = p.store.lock().unwrap();
        match steam_id { Some(id) => s.data.steam_accounts.retain(|a| a.steam_id != id), None => s.data.steam_accounts.clear() }
        s.save();
    }
    p.library.scan().await;
    p.update.notify_one();
    Ok(steam_status_of(&p))
}

#[tauri::command]
async fn steam_api_key(p: S<'_>, key: String) -> Result<Value, String> {
    let accounts = { let mut s = p.store.lock().unwrap(); s.data.settings.add_key(&key); s.save(); s.data.steam_accounts.clone() };
    for a in accounts { connect_steam(&p, a.steam_id, Some(a.persona)).await; }
    Ok(steam_status_of(&p))
}

/// Clé Steam en un clic : ouvre la page officielle, remplit le formulaire (domaine « localhost »,
/// conditions cochées) ; dès que Steam affiche la clé, Pulse la récupère et ferme la fenêtre.
#[tauri::command]
async fn steam_key_wizard(p: S<'_>) -> Result<Value, String> {
    let url = url::Url::parse("https://steamcommunity.com/dev/apikey").map_err(err)?;
    if let Some(w) = p.app.get_webview_window("steam-key") { let _ = w.destroy(); }
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    let w = WebviewWindowBuilder::new(&p.app, "steam-key", WebviewUrl::External(url)).title("Clé Steam — connecte-toi puis clique sur « Register »").inner_size(900.0, 780.0).center()
        .on_navigation(move |u| {
            if u.host_str() == Some("pulse.invalid") {
                if let Some((_, c)) = u.query_pairs().find(|(k, _)| k == "c") { let _ = tx.send(c.into_owned()); }
                return false;
            }
            true
        })
        .build().map_err(err)?;
    const JS: &str = r#"(function(){try{if(window.__pulseSent)return;var d=document.getElementById('domain');if(d&&!d.value){d.value='localhost';}var a=document.getElementById('agreeToTerms');if(a&&!a.checked){a.checked=true;}var m=((document.documentElement&&document.documentElement.textContent)||'').match(/Key:\s*([0-9A-F]{32})/);if(m){window.__pulseSent=1;location.href='https://pulse.invalid/key?c='+m[1];}}catch(e){}})();"#;
    let mut key = None;
    for _ in 0..600 {
        if let Ok(k) = rx.try_recv() { key = Some(k); break; }
        tokio::time::sleep(Duration::from_millis(800)).await;
        let Some(w) = p.app.get_webview_window("steam-key") else { break };
        let _ = w.eval(JS);
    }
    if key.is_none() { if let Ok(k) = rx.try_recv() { key = Some(k); } }
    let _ = w.destroy();
    if let Some(k) = key {
        let accounts = { let mut s = p.store.lock().unwrap(); s.data.settings.add_key(&k); s.save(); s.data.steam_accounts.clone() };
        for a in accounts { connect_steam(&p, a.steam_id, Some(a.persona)).await; }
    }
    Ok(steam_status_of(&p))
}

/// Connexion par la page officielle de Steam : Pulse ne voit jamais le mot de passe.
#[tauri::command]
async fn steam_login(p: S<'_>) -> Result<Value, String> {
    let (tx, rx) = oneshot::channel::<String>();
    let tx = Arc::new(Mutex::new(Some(tx)));
    let tx_nav = tx.clone();
    let url = url::Url::parse(&steam_account::openid_url()).map_err(err)?;
    if let Some(w) = p.app.get_webview_window("steam-login") { let _ = w.destroy(); }
    let w = WebviewWindowBuilder::new(&p.app, "steam-login", WebviewUrl::External(url))
        .title("Connexion à Steam")
        .inner_size(820.0, 760.0)
        .center()
        .on_navigation(move |u| {
            if u.as_str().starts_with(steam_account::RETURN) {
                if let Some(t) = tx_nav.lock().unwrap().take() { let _ = t.send(u.to_string()); }
                return false;
            }
            true
        })
        .build()
        .map_err(err)?;
    let tx_close = tx.clone();
    w.on_window_event(move |e| {
        if let tauri::WindowEvent::Destroyed = e { if let Some(t) = tx_close.lock().unwrap().take() { let _ = t.send(String::new()); } }
    });
    let returned = rx.await.unwrap_or_default();
    let _ = w.destroy();
    if !returned.is_empty() {
        if let Some(id) = steam_account::verify_openid(&p.client, &returned).await { connect_steam(&p, id, None).await; }
    }
    Ok(steam_status_of(&p))
}

// ---------- Epic Games par Pulse ----------

#[tauri::command]
async fn epic_status(p: S<'_>) -> Result<Value, String> {
    // Connexion Epic détectée toute seule (session de Pulse ou launcher Epic connecté sur le PC).
    if p.store.lock().unwrap().data.epic_account.is_none() && epic_auto(&p).await { p.library.scan().await; p.update.notify_one(); }
    Ok(epic_status_of(&p))
}

fn epic_status_of(p: &Pulse) -> Value {
    let s = p.store.lock().unwrap().data.clone();
    json!({ "account": s.epic_account, "folder": s.epic_folder, "ready": p.legendary.available() })
}

/// Jeu Steam gratuit : Pulse l'ajoute au compte Steam (fenêtre cachée sur le magasin Steam) puis
/// le télécharge en arrière-plan avec Steam caché. Une seule connexion au magasin Steam est demandée, la première fois.
#[tauri::command]
async fn store_get_free(p: S<'_>, app_id: String, title: String) -> Result<bool, String> {
    if !app_id.chars().all(|c| c.is_ascii_digit()) { return Err("Jeu inconnu.".into()); }
    // Paquet gratuit du jeu.
    let v: Value = p.client.get(format!("https://store.steampowered.com/api/appdetails?appids={app_id}&cc=FR&filters=packages,basic"))
        .send().await.map_err(err)?.json().await.map_err(err)?;
    let d = v.pointer(&format!("/{app_id}/data")).cloned().unwrap_or(Value::Null);
    let free = d.get("is_free").and_then(|x| x.as_bool()).unwrap_or(false);
    let sub = d.get("packages").and_then(|x| x.as_array()).and_then(|a| a.first()).and_then(|x| x.as_u64());
    let key = format!("steam:{app_id}");
    let _ = p.app.emit("game:progress", json!({ "key": key, "progress": { "done": false, "pct": 0, "bytes": 0, "total": 0 } }));
    if let (true, Some(sub)) = (free, sub) {
        // Magasin Steam dans une fenêtre cachée ; elle ne s'affiche que s'il faut se connecter.
        let url = url::Url::parse("https://store.steampowered.com/account/").map_err(err)?;
        if let Some(w) = p.app.get_webview_window("steam-store") { let _ = w.destroy(); }
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
        let w = WebviewWindowBuilder::new(&p.app, "steam-store", WebviewUrl::External(url)).title("Steam — connecte-toi une fois pour que Pulse récupère tes jeux").inner_size(900.0, 760.0).center().visible(false)
            .on_navigation(move |u| {
                if u.host_str() == Some("pulse.invalid") {
                    if let Some((_, c)) = u.query_pairs().find(|(k, _)| k == "c") { let _ = tx.send(c.into_owned()); }
                    return false;
                }
                true
            })
            .build().map_err(err)?;
        let js = format!(r#"(function(){{try{{if(window.__pulse)return;if(typeof g_AccountID==='undefined'||!window.g_sessionID)return;if(!g_AccountID){{location.href='https://pulse.invalid/s?c=login';return;}}window.__pulse=1;fetch('/checkout/addfreelicense/{sub}',{{method:'POST',credentials:'include',headers:{{'Content-Type':'application/x-www-form-urlencoded'}},body:'ajax=true&sessionid='+encodeURIComponent(g_sessionID)}}).then(function(r){{location.href='https://pulse.invalid/s?c='+(r.ok?'ok':'http'+r.status);}}).catch(function(){{location.href='https://pulse.invalid/s?c=net';}});}}catch(e){{}}}})();"#);
        let mut shown = false;
        let mut result = None;
        for _ in 0..600 {
            tokio::time::sleep(Duration::from_millis(700)).await;
            while let Ok(c) = rx.try_recv() {
                if c == "login" {
                    if !shown { shown = true; let _ = w.show(); let _ = w.set_focus(); }
                    // Une fois connecté, le magasin revient sur la page du compte.
                    if let Ok(u) = url::Url::parse("https://store.steampowered.com/account/") { let _ = w.navigate(u); }
                } else { result = Some(c); }
            }
            if result.is_some() { break; }
            let Some(w) = p.app.get_webview_window("steam-store") else { break };
            let _ = w.eval(&js);
        }
        let _ = w.destroy();
        match result.as_deref() {
            Some("ok") => {}
            None => { let _ = p.app.emit("game:progress", json!({ "key": key, "progress": null })); return Ok(false); }
            Some(other) => {
                log_to(&p.data_dir, &format!("licence gratuite {app_id} : {other}"));
                let _ = p.app.emit("game:progress", json!({ "key": key, "progress": { "error": "Steam n'a pas voulu ajouter ce jeu à ton compte. Réessaie." } }));
                return Ok(false);
            }
        }
    }
    // Téléchargement caché comme pour un jeu possédé.
    let sp = p.library.steam_path.lock().unwrap().clone();
    let Some(steam_dir) = sp else { return Err("Steam n'est pas installé.".into()) };
    let owner = steam_account::current_steam_id(Some(&steam_dir));
    steam::write_install_manifest(&steam_dir, &app_id, &title, owner.as_deref()).map_err(|_| "Impossible d'installer ce jeu.".to_string())?;
    pulse_core::launcher::restart_steam_silent(Some(&steam_dir)).await;
    let g = Game { key: key.clone(), platform: "steam".into(), store_id: app_id.clone(), title: Some(title), ..Default::default() };
    watch_install(p.inner().clone(), g);
    // Le jeu entre dans la bibliothèque tout de suite.
    let accs: Vec<(String, String)> = p.store.lock().unwrap().data.steam_accounts.iter().map(|a| (a.steam_id.clone(), a.persona.clone())).collect();
    for (id, persona) in accs { if Some(&id) == owner.as_ref() { connect_steam(&p, id, Some(persona)).await; } }
    p.library.scan().await;
    p.update.notify_one();
    Ok(true)
}

/// Prérequis d'un jeu Epic (Easy Anti-Cheat…) : installés une fois avant le premier lancement.
/// Windows demande l'autorisation administrateur une seule fois pour ça.
async fn epic_prereqs(p: &Pulse, g: &Game) {
    let Some((exe, args, ids)) = p.legendary.prereq(&g.store_id) else { return };
    let _ = &args;
    // Une fois par jeu ET par version : Easy Anti-Cheat s'enregistre pour chaque jeu (sinon « client de jeu
    // non reconnu »), même si son service est déjà sur le PC grâce à un autre jeu.
    let version = p.legendary.version(&g.store_id).unwrap_or_default();
    let done_key = format!("eac:{}:{version}", g.store_id);
    if p.store.lock().unwrap().data.epic_prereqs.contains(&done_key) { return; }
    let _ = &ids;
    if !exe.exists() { return; }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Marqué fait seulement si l'installateur a réussi (UAC refusé ou échec : on réessaiera au prochain lancement).
        let ps = format!("try {{ $p = Start-Process -FilePath '{}' -ArgumentList '{}' -Verb RunAs -Wait -PassThru; exit $p.ExitCode }} catch {{ exit 1 }}", exe.display().to_string().replace('\'', "''"), args.replace('\'', "''"));
        let ok = tokio::process::Command::new("powershell").args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &ps]).creation_flags(0x0800_0000).status().await.map(|s| s.success()).unwrap_or(false);
        if ok { mark_prereq(p, &done_key); } else { log_to(&p.data_dir, &format!("anti-triche {} : installation non faite", g.store_id)); }
    }
}

#[cfg_attr(not(windows), allow(dead_code))]
fn mark_prereq(p: &Pulse, key: &str) { let mut s = p.store.lock().unwrap(); s.data.epic_prereqs.insert(key.to_string()); s.save(); }

/// Si le launcher Epic est déjà connecté sur ce PC, Pulse reprend la connexion tout seul.
async fn epic_auto(p: &Pulse) -> bool {
    if p.store.lock().unwrap().data.epic_account.is_some() { return true; }
    // Au plus une vérification toutes les 5 min (Legendary est lent à démarrer).
    static LAST: Mutex<Option<std::time::Instant>> = Mutex::new(None);
    { let mut l = LAST.lock().unwrap(); if l.map(|t| t.elapsed() < Duration::from_secs(300)).unwrap_or(false) { return false; } *l = Some(std::time::Instant::now()); }
    // Pulse est encore connecté à Epic (session gardée par Legendary) : on la reprend sans rien demander.
    if p.legendary.available() {
        if let Some(name) = p.legendary.account().await {
            { let mut s = p.store.lock().unwrap(); s.data.epic_account = Some(name); s.save(); }
            return true;
        }
    }
    // On ne reprend JAMAIS la connexion du launcher Epic automatiquement : l'importer le déconnecte.
    false
}

async fn import_epic_installs(p: &Pulse) {
    let installed: Vec<Game> = p.library.games.lock().unwrap().iter().filter(|g| g.platform == "epic" && g.installed && g.install_dir.is_some() && g.launch.as_ref().map(|l| l.kind != "legendary").unwrap_or(true)).cloned().collect();
    for g in installed.into_iter().filter(|g| !g.store_id.eq_ignore_ascii_case("Fortnite")) { let _ = p.legendary.import(&g.store_id, g.install_dir.as_deref().unwrap_or("")).await; }
}

/// Connexion au compte Epic par la page officielle d'Epic (Pulse ne voit pas le mot de passe), puis
/// les jeux déjà installés par le launcher Epic sont confiés à Pulse : plus besoin du launcher Epic.
#[tauri::command]
async fn epic_login(p: S<'_>) -> Result<Value, String> {
    if let Err(e) = p.legendary.ensure(&p.client).await { log_to(&p.data_dir, &format!("legendary {e}")); return Err(if e.starts_with("network") { "Erreur de connexion : impossible de télécharger l'outil Epic, réessaie.".into() } else { "Impossible de préparer la connexion Epic.".into() }); }
    // Launcher Epic déjà connecté sur le PC : rien à faire.
    if epic_auto(&p).await { p.library.scan().await; p.update.notify_one(); return Ok(epic_status_of(&p)); }
    let url = url::Url::parse(pulse_core::stores::legendary::LOGIN_URL).map_err(err)?;
    if let Some(w) = p.app.get_webview_window("epic-login") { let _ = w.destroy(); }
    // Dès qu'Epic affiche le code, la page est redirigée vers une adresse que Pulse intercepte.
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    let w = WebviewWindowBuilder::new(&p.app, "epic-login", WebviewUrl::External(url)).title("Connexion à Epic Games").inner_size(900.0, 780.0).center()
        .on_navigation(move |u| {
            if u.host_str() == Some("pulse.invalid") {
                if let Some((_, c)) = u.query_pairs().find(|(k, _)| k == "c") { let _ = tx.send(c.into_owned()); }
                return false;
            }
            true
        })
        .build().map_err(err)?;
    const JS: &str = r#"(function(){try{if(window.__pulseSent)return;var d=document.documentElement;var t=((d&&d.textContent)||'')+' '+((document.body&&document.body.innerText)||'');var m=t.match(/authorizationCode\W{1,6}([0-9a-f]{32})/i);if(m){window.__pulseSent=1;try{document.title='Pulse';document.body.innerHTML='<div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:#0b0b10;color:#fff;font:600 22px system-ui">Connecté à Epic ✓ — retour dans Pulse…</div>';}catch(e){}setTimeout(function(){location.href='https://pulse.invalid/epic?c='+m[1];},900);}}catch(e){}})();"#;
    let mut code = None;
    for _ in 0..900 {
        if let Ok(c) = rx.try_recv() { code = Some(c); break; }
        tokio::time::sleep(Duration::from_millis(600)).await;
        let Some(w) = p.app.get_webview_window("epic-login") else { break };
        let _ = w.eval(JS);
    }
    if code.is_none() { if let Ok(c) = rx.try_recv() { code = Some(c); } }
    let _ = w.destroy();
    let Some(code) = code else { return Ok(epic_status_of(&p)) };
    epic_finish(&p, &code).await
}

/// Code collé à la main (page JSON d'Epic) : le texte entier ou juste le code.
#[tauri::command]
async fn epic_login_code(p: S<'_>, text: String) -> Result<Value, String> {
    let code = pulse_core::stores::legendary::extract_code(&text).ok_or_else(|| "Code Epic introuvable : colle tout le texte affiché par Epic.".to_string())?;
    if let Err(e) = p.legendary.ensure(&p.client).await { log_to(&p.data_dir, &format!("legendary {e}")); return Err("Erreur de connexion : impossible de télécharger l'outil Epic, réessaie.".into()); }
    epic_finish(&p, &code).await
}

async fn epic_finish(p: &Pulse, code: &str) -> Result<Value, String> {
    let name = p.legendary.login(code).await.map_err(|_| "Code Epic refusé (il ne sert qu'une fois et expire vite) : reconnecte-toi.".to_string())?;
    { let mut s = p.store.lock().unwrap(); s.data.epic_account = Some(name); s.save(); }
    // Jeux déjà installés avec le launcher Epic : repris par Pulse sans rien retélécharger.
    import_epic_installs(p).await;
    p.library.scan().await;
    p.update.notify_one();
    Ok(epic_status_of(p))
}

#[tauri::command]
async fn epic_logout(p: S<'_>) -> Result<Value, String> {
    p.legendary.logout().await;
    { let mut s = p.store.lock().unwrap(); s.data.epic_account = None; s.save(); }
    p.library.scan().await;
    p.update.notify_one();
    Ok(epic_status_of(&p))
}

/// Emplacements possibles pour installer un jeu : bibliothèques Steam, ou disques pour les jeux Epic.
#[tauri::command]
fn install_locations(p: S<'_>, key: String) -> Value {
    let g = p.library.find(&key);
    if g.as_ref().map(|g| g.platform == "epic").unwrap_or(false) {
        let chosen = p.store.lock().unwrap().data.epic_folder.clone();
        let mut list: Vec<PathBuf> = pulse_core::stores::disk::drives().into_iter().map(|d| d.join("Pulse Games")).collect();
        if let Some(c) = chosen { let c = PathBuf::from(c); if !list.contains(&c) { list.insert(0, c); } }
        return json!(list.into_iter().map(|path| { let (free, total) = pulse_core::launcher::disk_free(&path); json!({ "path": path.to_string_lossy(), "free": free, "total": total }) }).collect::<Vec<_>>());
    }
    let sp = p.library.steam_path.lock().unwrap().clone();
    let list = sp.map(|s| pulse_core::launcher::steam_libraries(&s)).unwrap_or_default();
    json!(list.into_iter().map(|(path, free, total)| json!({ "path": path.to_string_lossy(), "free": free, "total": total })).collect::<Vec<_>>())
}

// ---------- magasin, amis, scan, icônes ----------

#[tauri::command]
async fn store_featured(p: S<'_>) -> Result<Value, String> {
    let (rows, wish) = tokio::join!(pulse_core::steamweb::featured(&p.client), more::wishlist(&p));
    let mut rows = rows?;
    if !wish.is_empty() { rows.insert(0, ("Ta liste de souhaits".to_string(), wish)); }
    Ok(json!(rows.into_iter().map(|(label, items)| json!({ "label": label, "items": items })).collect::<Vec<_>>()))
}

// ---- Roblox : Pulse installe le moteur officiel et lance les jeux lui-même ----
fn roblox(p: &Pulse) -> Arc<pulse_core::roblox::Roblox> {
    static R: std::sync::OnceLock<Arc<pulse_core::roblox::Roblox>> = std::sync::OnceLock::new();
    R.get_or_init(|| {
        let dir = std::env::var_os("LOCALAPPDATA").map(|l| PathBuf::from(l).join("Pulse").join("Roblox")).unwrap_or_else(|| p.data_dir.join("roblox"));
        Arc::new(pulse_core::roblox::Roblox::new(dir))
    }).clone()
}

#[tauri::command]
async fn roblox_status(p: S<'_>) -> Result<Value, String> {
    Ok(roblox(&p).status().await)
}

#[tauri::command]
async fn roblox_games(p: S<'_>, query: Option<String>) -> Result<Value, String> {
    let r = roblox(&p);
    let q = query.unwrap_or_default();
    let q = q.trim();
    Ok(json!(if q.chars().count() >= 2 { r.search(q).await? } else { r.popular().await? }))
}

#[tauri::command]
async fn roblox_play(p: S<'_>, place_id: Option<u64>) -> Result<bool, String> {
    let r = roblox(&p);
    let app = p.app.clone();
    let exe = r.ensure(&move |pct, label| { let _ = app.emit("roblox:progress", json!({ "pct": pct, "label": label })); }).await;
    let _ = p.app.emit("roblox:progress", json!({ "done": true }));
    let exe = exe?;
    r.launch(&exe, place_id)?;
    if let Some(id) = place_id {
        r.remember(id);
        // Suivi comme les autres jeux : temps de jeu, statistiques, mode jeu et statut Discord.
        let p = p.inner().clone();
        tokio::spawn(async move {
            let Some(j) = r.keep(id).await else { return };
            let g = Game {
                key: format!("roblox:{}", j.universe_id), platform: "roblox".into(), store_id: j.place_id.to_string(), title: Some(j.name.clone()), installed: true,
                install_dir: exe.parent().map(|d| d.to_string_lossy().into_owned()),
                remote_art: Some(pulse_core::model::RemoteArt { hero: j.image.clone(), ..Default::default() }), ..Default::default()
            };
            { let mut l = RBX.lock().unwrap(); l.retain(|x| x.key != g.key); l.push(g.clone()); }
            if !p.runner.playing(&g.key) { p.runner.finish("roblox:"); }
            p.store.lock().unwrap().mark_played(&g.key);
            let _ = p.app.emit("roblox:library", json!(roblox_view(&p)));
            p.runner.track(g);
        });
    }
    Ok(true)
}

/// Jeux Roblox joués depuis Pulse, avec leur temps de jeu.
fn roblox_view(p: &Pulse) -> Vec<Value> {
    let list = roblox(p).library();
    let s = p.store.lock().unwrap();
    list.into_iter().map(|g| {
        let key = format!("roblox:{}", g.universe_id);
        json!({ "placeId": g.place_id, "universeId": g.universe_id, "name": g.name, "image": g.image, "creator": g.creator,
            "playtime": s.data.pulse_minutes.get(&key).copied().unwrap_or(0), "lastPlayed": s.data.last_played.get(&key), "favorite": s.data.favorites.contains_key(&key), "key": key })
    }).collect()
}

#[tauri::command]
fn roblox_library(p: S<'_>) -> Vec<Value> { roblox_view(&p) }

#[tauri::command]
async fn roblox_detail(p: S<'_>, universe_id: u64) -> Result<Value, String> {
    roblox(&p).detail(universe_id).await
}

#[tauri::command]
async fn roblox_recent(p: S<'_>) -> Result<Value, String> {
    Ok(json!(roblox(&p).recent().await?))
}

#[tauri::command]
async fn roblox_account(p: S<'_>) -> Result<Value, String> {
    Ok(json!(roblox(&p).account().await))
}

#[tauri::command]
async fn roblox_connect(p: S<'_>, username: String) -> Result<Value, String> {
    Ok(json!(roblox(&p).connect(&username).await?))
}

#[tauri::command]
fn roblox_disconnect(p: S<'_>) {
    roblox(&p).disconnect();
}

#[tauri::command]
async fn store_search(p: S<'_>, term: String) -> Result<Value, String> {
    Ok(json!(pulse_core::steamweb::search(&p.client, &term).await?))
}

#[tauri::command]
async fn store_details(p: S<'_>, app_id: String) -> Result<Value, String> {
    Ok(json!(p.details.for_app(&app_id).await.unwrap_or_default()))
}

#[tauri::command]
async fn friends_list(p: S<'_>) -> Result<Value, String> {
    let (me, key) = { let s = p.store.lock().unwrap(); (s.data.primary().cloned(), s.data.settings.all_keys().into_iter().next().unwrap_or_default()) };
    let Some(me) = me else { return Ok(json!({ "friends": [], "error": "no_account" })) };
    match pulse_core::steamweb::friends(&p.client, &me.steam_id, &key).await {
        Ok(f) => Ok(json!({ "friends": f, "error": null })),
        Err(e) => Ok(json!({ "friends": [], "error": e })),
    }
}

#[tauri::command]
async fn steamcmd_login(p: S<'_>, account: String) -> Result<Value, String> { more::steamcmd_login(&p, &account).await }

#[tauri::command]
async fn steamcmd_login_continue(p: S<'_>, text: Option<String>) -> Result<Value, String> { more::steamcmd_login_continue(&p, text).await }

#[tauri::command]
async fn steamcmd_login_cancel() -> bool { more::steamcmd_login_cancel().await; true }

/// Place nécessaire pour installer le jeu (octets, 0 si inconnue).
#[tauri::command]
async fn game_size(p: S<'_>, key: String) -> Result<u64, String> {
    let g = find(&p, &key)?;
    Ok(match g.platform.as_str() {
        "epic" if p.legendary.available() => { let (dl, disk) = p.legendary.sizes(&g.store_id, &p.data_dir.join("logs").join("epic-install.log")).await; disk.max(dl) }
        "steam" => more::steam_size(&p, &g.store_id).await,
        _ => 0,
    })
}

#[tauri::command]
fn steam_chat(p: S<'_>) -> Result<bool, String> { more::open_chat(&p).map(|_| true) }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CloudArgs { url: String, key: String, token: String, uid: String }
impl CloudArgs { fn get(self) -> more::Cloud { more::Cloud { url: self.url, key: self.key, token: self.token, uid: self.uid } } }

/// Sauvegardes en ligne : « backup » (envoyer), « restore » (récupérer), « info » (date de la dernière).
#[tauri::command]
fn play_stats(p: S<'_>) -> Value {
    let s = p.store.lock().unwrap();
    json!({ "days": s.data.play_days, "sessions": s.data.sessions, "longest": s.data.longest })
}

#[tauri::command]
async fn game_saves(p: S<'_>, key: String, action: String, cloud: CloudArgs) -> Result<Value, String> {
    let g = find(&p, &key)?;
    let c = cloud.get();
    c.check()?;
    match action.as_str() {
        "backup" => more::saves_backup(&p, &g, &c).await,
        "restore" => more::saves_restore(&p, &g, &c).await,
        _ => Ok(more::saves_info(&p, &g, &c).await),
    }
}

/// Photo de profil Steam du compte principal (grande taille), pour la reprendre dans Pulse.
#[tauri::command]
async fn steam_avatar(p: S<'_>) -> Result<Option<String>, String> {
    let Some(id) = p.store.lock().unwrap().data.primary().map(|a| a.steam_id.clone()) else { return Ok(None) };
    let Ok(r) = p.client.get(format!("https://steamcommunity.com/profiles/{id}/?xml=1")).timeout(Duration::from_secs(15)).send().await else { return Ok(None) };
    let text = r.text().await.unwrap_or_default();
    let re = regex::Regex::new(r"<avatarFull><!\[CDATA\[(https://avatars[a-z.]*\.steamstatic\.com/[0-9a-f]{40}_full\.jpg)\]\]></avatarFull>").unwrap();
    Ok(re.captures(&text).map(|c| c[1].to_string()).filter(|u| !u.contains("fef49e7fa7e1997310d705b2a6158ff8dc1cdfeb")))
}

/// Lien, code ami, SteamID ou pseudo personnalisé → SteamID64.
async fn resolve_steam_id(p: &Pulse, input: &str) -> Option<String> {
    let t = input.trim().trim_end_matches('/');
    let last = t.rsplit('/').next().unwrap_or(t);
    if last.len() == 17 && last.starts_with("7656") && last.chars().all(|c| c.is_ascii_digit()) { return Some(last.into()); }
    if !last.is_empty() && last.len() <= 10 && last.chars().all(|c| c.is_ascii_digit()) { return last.parse::<u64>().ok().map(|n| (76561197960265728u64 + n).to_string()); }
    let key = p.store.lock().unwrap().data.settings.all_keys().into_iter().next()?;
    let v: Value = p.client.get("https://api.steampowered.com/ISteamUser/ResolveVanityURL/v1/").query(&[("key", key.as_str()), ("vanityurl", last)]).send().await.ok()?.json().await.ok()?;
    v.pointer("/response/steamid").and_then(|x| x.as_str()).map(String::from)
}

/// Demandes d'amis Steam sans lancer Steam : liste, ajouter, accepter, ignorer, annuler.
/// Passe par la page Steam de la communauté dans une fenêtre cachée (connexion demandée une seule fois).
#[tauri::command]
async fn steam_friend_action(p: S<'_>, action: String, target: Option<String>, interactive: bool) -> Result<Value, String> {
    if !["list", "add", "accept", "ignore", "cancel", "avatar"].contains(&action.as_str()) { return Err("Action inconnue.".into()); }
    let sid = match (&action[..], target) {
        ("list", _) => String::new(),
        // Photo de profil Steam : image JPEG en base64 (jamais de code, seulement ces caractères).
        ("avatar", Some(t)) if t.len() < 1_500_000 && !t.is_empty() && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/' || b == b'=') => t,
        ("avatar", _) => return Err("Image invalide (1 Mo maximum).".into()),
        (_, Some(t)) => resolve_steam_id(&p, &t).await.ok_or("Joueur Steam introuvable : colle le lien de son profil ou son code ami.")?,
        _ => return Err("Joueur Steam manquant.".into()),
    };
    let js = r#"(function(){try{if(window.__pulse||document.readyState!=='complete')return;
var go=function(c,d){location.href='https://pulse.invalid/s?c='+c+'&d='+encodeURIComponent(d||'');};
if(location.pathname.indexOf('/login')===0){window.__pulse=1;go('login');return;}
if(!window.g_sessionID)return;window.__pulse=1;var A='__A__',S='__S__';
if(A==='avatar'){var b=atob(S),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);var f=new FormData();f.append('MAX_FILE_SIZE',String(u.length));f.append('type','player_avatar_image');f.append('sId',String(window.g_steamID||''));f.append('sessionid',g_sessionID);f.append('doSub','1');f.append('json','1');f.append('avatar',new Blob([u],{type:'image/jpeg'}),'avatar.jpg');fetch('/actions/FileUploader/',{method:'POST',credentials:'include',body:f}).then(function(r){return r.text().then(function(t){go(r.ok&&/"success"\s*:\s*true/.test(t)?'ok':'http'+r.status,t.slice(0,300));});}).catch(function(){go('net');});return;}
if(A==='list'){var out=[];document.querySelectorAll('[data-steamid]').forEach(function(r){var id=r.getAttribute('data-steamid');if(!/^7656\d{13}$/.test(id)||out.some(function(o){return o.steamId===id}))return;var h=r.innerHTML;if(!/accept|cancel|ignore|annuler|ignorer/i.test(h))return;var n=r.querySelector('.friend_block_content,.invite_block_name,a');var im=r.querySelector('img');out.push({steamId:id,name:n?n.textContent.trim().split('\n')[0].trim():id,avatar:im?im.src:null,incoming:/accept/i.test(h)&&!/cancel|annuler/i.test(h)});});go('ok',JSON.stringify(out.slice(0,40)));return;}
var url=A==='ignore'?'/actions/IgnoreFriendInviteAjax':A==='cancel'?'/actions/RemoveFriendAjax':'/actions/AddFriendAjax';
var b='sessionID='+encodeURIComponent(g_sessionID)+'&steamid='+S+(A==='accept'?'&accept_invite=1':A==='add'?'&accept_invite=0':'');
fetch(url,{method:'POST',credentials:'include',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:b}).then(function(r){return r.text().then(function(t){go(r.ok?'ok':'http'+r.status,t.slice(0,300));});}).catch(function(){go('net');});
}catch(e){}})();"#.replace("__A__", &action).replace("__S__", &sid);
    let url = url::Url::parse("https://steamcommunity.com/my/friends/pending").map_err(err)?;
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let label = format!("steam-community-{}", N.fetch_add(1, std::sync::atomic::Ordering::SeqCst));
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<(String, String)>();
    let w = WebviewWindowBuilder::new(&p.app, &label, WebviewUrl::External(url)).title("Steam — connecte-toi une fois pour gérer tes amis depuis Pulse").inner_size(900.0, 760.0).center().visible(false)
        .on_navigation(move |u| {
            if u.host_str() == Some("pulse.invalid") {
                let get = |k: &str| u.query_pairs().find(|(q, _)| q == k).map(|(_, v)| v.into_owned()).unwrap_or_default();
                let _ = tx.send((get("c"), get("d")));
                return false;
            }
            true
        })
        .build().map_err(err)?;
    let mut result = None;
    for _ in 0..400 {
        tokio::time::sleep(Duration::from_millis(600)).await;
        while let Ok((c, d)) = rx.try_recv() {
            if c == "login" {
                if !interactive { let _ = w.destroy(); return Ok(json!({ "login": true })); }
                let _ = w.show(); let _ = w.set_focus();
            } else { result = Some((c, d)); }
        }
        if result.is_some() { break; }
        let Some(w) = p.app.get_webview_window(&label) else { break };
        let _ = w.eval(&js);
    }
    let _ = w.destroy();
    match result {
        Some((c, d)) if c == "ok" && action == "list" => Ok(json!({ "requests": serde_json::from_str::<Value>(&d).unwrap_or(json!([])) })),
        Some((c, _)) if c == "ok" => Ok(json!({ "ok": true })),
        Some((c, d)) => { log_to(&p.data_dir, &format!("amis steam {action} : {c} {d}")); Err("Steam a refusé. Réessaie dans un instant.".into()) }
        None => Err("Connexion à Steam annulée.".into()),
    }
}

/// Jeux en commun avec un ami (ceux qu'il a, et que j'ai aussi), du plus joué par lui au moins joué.
#[tauri::command]
async fn friend_common(p: S<'_>, steam_id: String) -> Result<Value, String> {
    let (mine, key): (std::collections::HashSet<String>, String) = { let s = p.store.lock().unwrap(); (s.data.steam_accounts.iter().flat_map(|a| a.owned.iter().map(|o| o.id.clone())).collect(), s.data.settings.all_keys().into_iter().next().unwrap_or_default()) };
    match steam_account::fetch_owned(&p.client, &steam_id, &[key]).await {
        Ok((mut games, _)) => {
            games.retain(|g| mine.contains(&g.id));
            games.sort_by(|a, b| b.minutes.cmp(&a.minutes));
            Ok(json!({ "games": games.into_iter().take(12).map(|g| json!({ "appId": g.id, "name": g.name, "minutes": g.minutes })).collect::<Vec<_>>(), "error": null }))
        }
        Err(e) => Ok(json!({ "games": [], "error": e })),
    }
}

/// Actions Steam autorisées depuis l'interface : discuter, rejoindre une partie, voir un profil ou un jeu.
#[tauri::command]
fn steam_open(uri: String) -> bool {
    let ok = ["steam://friends/message/", "steam://friends/joingame/", "steam://url/SteamIDPage/", "steam://store/", "steam://open/friends", "steam://install/"].iter().any(|p| uri.starts_with(p));
    if ok { let _ = open::that_detached(uri); }
    ok
}

#[tauri::command]
fn disk_status(p: S<'_>) -> Value {
    let (running, at, steam_libs, epic, gog) = p.library.disk_status();
    json!({ "running": running, "at": at, "steamLibraries": steam_libs, "epic": epic, "gog": gog, "enabled": p.store.lock().unwrap().data.full_scan() })
}

#[tauri::command]
async fn disk_scan(p: S<'_>) -> Result<Value, String> {
    p.library.scan_disks().await;
    p.update.notify_one();
    Ok(disk_status(p))
}

#[tauri::command]
fn disk_scan_enable(p: S<'_>, on: bool) -> Value {
    { let mut s = p.store.lock().unwrap(); s.data.full_scan = Some(on); s.save(); }
    disk_status(p)
}

/// Icône officielle de chaque launcher, tirée du programme installé sur ce PC (pas redessinée).
#[tauri::command]
async fn platform_icons(p: S<'_>) -> Result<Value, String> {
    let dir = p.data_dir.join("art").join("_platforms");
    let _ = fs::create_dir_all(&dir);
    let sp = p.library.steam_path.lock().unwrap().clone();
    let pf86 = std::env::var("ProgramFiles(x86)").unwrap_or_else(|_| r"C:\Program Files (x86)".into());
    let pf = std::env::var("ProgramFiles").unwrap_or_else(|_| r"C:\Program Files".into());
    let ubi = pulse_core::registry::value("HKLM", r"SOFTWARE\WOW6432Node\Ubisoft\Launcher", "InstallDir");
    let candidates: Vec<(&str, Vec<PathBuf>)> = vec![
        ("steam", sp.iter().map(|s| s.join("steam.exe")).collect()),
        ("epic", vec![PathBuf::from(&pf86).join(r"Epic Games\Launcher\Portal\Binaries\Win64\EpicGamesLauncher.exe"), PathBuf::from(&pf).join(r"Epic Games\Launcher\Portal\Binaries\Win64\EpicGamesLauncher.exe")]),
        ("ubisoft", ubi.iter().map(|u| PathBuf::from(u).join("UbisoftConnect.exe")).chain([PathBuf::from(&pf86).join(r"Ubisoft\Ubisoft Game Launcher\UbisoftConnect.exe")]).collect()),
        ("ea", vec![PathBuf::from(&pf).join(r"Electronic Arts\EA Desktop\EA Desktop\EADesktop.exe")]),
        ("gog", vec![PathBuf::from(&pf86).join(r"GOG Galaxy\GalaxyClient.exe")]),
        ("battlenet", vec![PathBuf::from(&pf86).join(r"Battle.net\Battle.net Launcher.exe"), PathBuf::from(&pf86).join(r"Battle.net\Battle.net.exe")]),
        ("rockstar", vec![PathBuf::from(&pf).join(r"Rockstar Games\Launcher\Launcher.exe")]),
        ("riot", vec![PathBuf::from(r"C:\Riot Games\Riot Client\RiotClientServices.exe")]),
    ];
    let mut out = serde_json::Map::new();
    for (name, paths) in candidates {
        let png = dir.join(format!("{name}.png"));
        if !png.exists() {
            if let Some(exe) = paths.into_iter().find(|x| x.exists()) {
                #[cfg(windows)]
                {
                    use std::os::windows::process::CommandExt;
                    let script = format!("Add-Type -AssemblyName System.Drawing; $i=[System.Drawing.Icon]::ExtractAssociatedIcon('{}'); if($i){{ $i.ToBitmap().Save('{}', [System.Drawing.Imaging.ImageFormat]::Png) }}", exe.display().to_string().replace('\'', "''"), png.display().to_string().replace('\'', "''"));
                    let _ = std::process::Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", &script]).creation_flags(0x0800_0000).status();
                }
                #[cfg(not(windows))]
                let _ = exe;
            }
        }
        if png.exists() {
            let base = if cfg!(windows) { "http://pulse-art.localhost/img/" } else { "pulse-art://localhost/img/" };
            out.insert(name.into(), json!(format!("{base}_platforms/{name}.png")));
        }
    }
    Ok(Value::Object(out))
}

// ---------- mises à jour ----------

/// Commit de cette version (ajouté à la compilation par la CI).
const BUILD_SHA: Option<&str> = option_env!("PULSE_BUILD_SHA");
const RELEASES: &str = "https://api.github.com/repos/zyko144/launcher/releases/tags/";

/// Dernière version publiée pour le canal choisi : « stable » (testée) ou « dernier » (bêta, chaque nouveauté).
/// Tant qu'aucune version stable n'existe, la bêta sert de stable.
async fn latest_release(p: &Pulse) -> Result<Value, String> {
    let beta = p.store.lock().unwrap().data.beta();
    for tag in if beta { vec!["dernier"] } else { vec!["stable", "dernier"] } {
        let r = p.client.get(format!("{RELEASES}{tag}")).header("Accept", "application/vnd.github+json").send().await.map_err(err)?;
        if r.status().as_u16() == 404 { continue; }
        if !r.status().is_success() { return Err(format!("github {}", r.status())); }
        return r.json().await.map_err(err);
    }
    Err("aucune version publiée".into())
}

/// Commit d'une version, lu dans son nom : « Pulse 0.5.0 (abc1234) ».
fn release_sha(r: &Value) -> String {
    let name = r.get("name").and_then(|v| v.as_str()).unwrap_or("");
    name.rsplit_once('(').and_then(|(_, s)| s.strip_suffix(')')).unwrap_or("").trim().to_string()
}

/// Compare cette version à la dernière publiée sur GitHub (Release « dernier »).
#[tauri::command]
async fn update_check(p: S<'_>) -> Result<Value, String> {
    let current = BUILD_SHA.unwrap_or("").to_string();
    let r = latest_release(&p).await?;
    let target = release_sha(&r);
    let current: String = current.chars().take(7).collect();
    // Version qui n'a pas réussi à démarrer sur ce PC (Pulse est revenu tout seul à l'ancienne) : plus proposée.
    let failed = fs::read_to_string(p.data_dir.join("update-failed.txt")).unwrap_or_default().trim().chars().take(7).collect::<String>();
    let failed_here = failed.len() == 7 && target.starts_with(&failed);
    let setup = r.get("assets").and_then(|a| a.as_array()).and_then(|a| a.iter().find(|x| x.get("name").and_then(|n| n.as_str()).map(|n| n.starts_with("Pulse-Setup")).unwrap_or(false))).and_then(|x| x.get("browser_download_url")).and_then(|u| u.as_str()).map(String::from);
    let available = current.len() == 7 && target.len() >= 7 && !target.starts_with(&current) && setup.is_some() && !failed_here;
    Ok(json!({
        "available": available,
        "failed": failed_here,
        "channel": if p.store.lock().unwrap().data.beta() { "beta" } else { "stable" },
        "current": current.chars().take(7).collect::<String>(),
        "latest": target.chars().take(7).collect::<String>(),
        "name": r.get("name").and_then(|v| v.as_str()),
        "notes": r.get("body").and_then(|v| v.as_str()),
        "url": setup,
    }))
}

/// Télécharge l'installateur, ferme Pulse, installe sans question puis relance Pulse.
#[tauri::command]
async fn update_install(p: S<'_>, url: String) -> Result<bool, String> {
    if !url.starts_with("https://github.com/zyko144/") { return Err("Adresse de mise à jour refusée.".into()); }
    // Empreinte publiée par GitHub pour ce fichier : un fichier modifié en route n'est jamais lancé.
    let rel = latest_release(&p).await?;
    let target_sha = release_sha(&rel);
    let expected = rel.get("assets").and_then(|a| a.as_array()).and_then(|a| a.iter().find(|x| x.get("browser_download_url").and_then(|u| u.as_str()) == Some(url.as_str())))
        .and_then(|x| x.get("digest")).and_then(|d| d.as_str()).and_then(|d| d.strip_prefix("sha256:")).map(|d| d.to_lowercase());
    let bytes = p.client.get(&url).timeout(Duration::from_secs(600)).send().await.map_err(err)?.bytes().await.map_err(err)?;
    if bytes.len() < 1_000_000 { return Err("Téléchargement incomplet, réessaie.".into()); }
    match expected {
        Some(e) if pulse_core::sha256_hex(&bytes) == e => {}
        Some(_) => { log_to(&p.data_dir, "mise à jour refusée : empreinte SHA-256 différente"); return Err("Mise à jour refusée : le fichier téléchargé n'est pas celui publié. Réessaie.".into()); }
        None => { log_to(&p.data_dir, "mise à jour refusée : pas d'empreinte publiée"); return Err("Mise à jour impossible à vérifier pour l'instant. Réessaie plus tard.".into()); }
    }
    let dir = std::env::temp_dir().join("pulse-update");
    fs::create_dir_all(&dir).map_err(err)?;
    let setup = dir.join("Pulse-Setup.exe");
    fs::write(&setup, &bytes).map_err(err)?;
    // Pas de marque « téléchargé depuis Internet » : Windows ne demande pas « Voulez-vous exécuter ce fichier ? ».
    let _ = fs::remove_file(format!("{}:Zone.Identifier", setup.display()));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Copie de la version actuelle : si la nouvelle ne démarre pas en 90 s, elle est remise en place toute seule.
        let current = std::env::current_exe().map_err(err)?;
        let backup = dir.join("pulse-precedent.exe");
        fs::copy(&current, &backup).map_err(|_| "Impossible de préparer la mise à jour.".to_string())?;
        let installed = std::env::var_os("LOCALAPPDATA").map(|l| PathBuf::from(l).join("Pulse").join("pulse.exe")).filter(|x| x.exists()).unwrap_or_else(|| current.clone());
        let ok_file = p.data_dir.join("boot-ok.txt");
        let _ = fs::remove_file(&ok_file);
        let _ = fs::remove_file(p.data_dir.join("update-failed.txt"));
        let script = dir.join("maj.cmd");
        // « ping » pour attendre : « timeout » ne marche pas sans fenêtre de console.
        let body = format!(
            "@echo off\r\nping -n 3 127.0.0.1 >nul\r\nstart \"\" /wait \"{setup}\" /P\r\nif exist \"{installed}\" (set \"T={installed}\") else (set \"T={current}\")\r\nstart \"\" \"%T%\"\r\nping -n 91 127.0.0.1 >nul\r\nif exist \"{ok}\" goto fin\r\ntaskkill /IM pulse.exe /F >nul 2>&1\r\nping -n 3 127.0.0.1 >nul\r\ncopy /Y \"{backup}\" \"%T%\" >nul\r\n>\"{failed}\" echo {sha}\r\nstart \"\" \"%T%\"\r\n:fin\r\n",
            setup = setup.display(), installed = installed.display(), current = current.display(), ok = ok_file.display(), backup = backup.display(),
            failed = p.data_dir.join("update-failed.txt").display(), sha = target_sha.chars().filter(|c| c.is_ascii_alphanumeric()).take(40).collect::<String>()
        );
        fs::write(&script, body).map_err(err)?;
        std::process::Command::new("cmd").args(["/c", &script.to_string_lossy()]).creation_flags(0x0800_0000).spawn().map_err(err)?;
    }
    p.app.exit(0);
    Ok(true)
}

// ---------- fenêtre ----------

#[tauri::command]
fn win(app: AppHandle, action: String) {
    let Some(w) = app.get_webview_window("main") else { return };
    match action.as_str() {
        "min" => { let _ = w.minimize(); }
        "max" => { if w.is_maximized().unwrap_or(false) { let _ = w.unmaximize(); } else { let _ = w.maximize(); } }
        "close" => { let _ = w.close(); }
        _ => {}
    }
}

/// Images servies à l'interface : http://pulse-art.localhost/img/<jeu>/<fichier> (dossier art de Pulse).
fn serve_art(art_dir: &PathBuf, path: &str) -> tauri::http::Response<Vec<u8>> {
    let rel = urlencoding_decode(path.trim_start_matches('/').trim_start_matches("img/"));
    let builder = tauri::http::Response::builder().header("Access-Control-Allow-Origin", "*");
    if rel.contains("..") || rel.contains('\\') { return builder.status(403).body(vec![]).unwrap(); }
    let file = art_dir.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
    match fs::read(&file) {
        Ok(bytes) => {
            let ext = file.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
            let ct = match ext.as_str() { "png" => "image/png", "webp" => "image/webp", _ => "image/jpeg" };
            builder.header("Content-Type", ct).header("Cache-Control", "max-age=31536000").body(bytes).unwrap()
        }
        Err(_) => builder.status(404).body(vec![]).unwrap(),
    }
}

fn urlencoding_decode(s: &str) -> String { urlencoding::decode(s).map(|c| c.into_owned()).unwrap_or_else(|_| s.to_string()) }

// ---------- captures (CI) ----------

async fn run_captures(p: Arc<Pulse>, dir: PathBuf) {
    let _ = fs::create_dir_all(&dir);
    if let Some(w) = p.app.get_webview_window("main") {
        let _ = w.set_size(tauri::LogicalSize::new(1440.0, 860.0));
        let _ = w.set_position(tauri::LogicalPosition::new(0.0, 0.0));
        let _ = w.set_always_on_top(true);
    }
    p.library.scan().await;
    p.update.notify_one();
    for _ in 0..120 { if !p.artwork.busy() { break; } tokio::time::sleep(Duration::from_millis(500)).await; }
    p.update.notify_one();
    tokio::time::sleep(Duration::from_millis(2500)).await;
    let shots = ["login", "home", "home-2", "scroll-mid", "library", "library-epic", "game", "game-details", "palette", "settings"];
    for name in shots {
        let (tx, rx) = oneshot::channel();
        *p.demo_ready.lock().unwrap() = Some(tx);
        let _ = p.app.emit("demo:goto", name);
        let _ = tokio::time::timeout(Duration::from_secs(8), rx).await;
        tokio::time::sleep(Duration::from_millis(1600)).await;
        // L'étape est prête : le script de la CI prend la photo de la fenêtre puis crée <nom>.png.
        let _ = fs::write(dir.join("step.txt"), name);
        for _ in 0..60 { if dir.join(format!("{name}.png")).exists() { break; } tokio::time::sleep(Duration::from_millis(250)).await; }
    }
    let report: Vec<String> = p.library.view().games.iter().map(|g| format!("{}\t{}\tcover={}\thero={}\tlogo={}", g.platform, g.title, g.art.cover.is_some(), g.art.hero.is_some(), g.art.logo.is_some())).collect();
    let _ = fs::write(dir.join("images.txt"), report.join("\n"));
    let _ = fs::write(dir.join("done.txt"), "ok");
    p.app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let demo_dir = arg("--demo").map(|d| std::fs::canonicalize(&d).unwrap_or_else(|_| PathBuf::from(d)));
    let captures = arg("--captures").map(PathBuf::from);
    let art_holder: Arc<Mutex<PathBuf>> = Arc::new(Mutex::new(PathBuf::new()));
    let art_for_proto = art_holder.clone();

    let mut builder = tauri::Builder::default();
    if demo_dir.is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") { let _ = w.unminimize(); let _ = w.show(); let _ = w.set_focus(); }
        }));
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .register_asynchronous_uri_scheme_protocol("pulse-art", move |_ctx, request, responder| {
            let dir = art_for_proto.lock().unwrap().clone();
            let path = request.uri().path().to_string();
            std::thread::spawn(move || responder.respond(serve_art(&dir, &path)));
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            let data_dir = match &demo_dir { Some(d) => d.join("data"), None => app.path().app_data_dir()? };
            fs::create_dir_all(&data_dir)?;
            let art_dir = data_dir.join("art");
            *art_holder.lock().unwrap() = art_dir.clone();
            let client = reqwest::Client::builder().user_agent("Pulse/0.5").timeout(Duration::from_secs(25)).build()?;
            let store = Arc::new(Mutex::new(LocalStore::open(data_dir.join("pulse.json"))));
            let store_k = store.clone();
            let sgdb = Arc::new(move || { let k = store_k.lock().unwrap().data.settings.steam_grid_db_key.trim().to_string(); if k.is_empty() { DEFAULT_SGDB.unwrap_or("").to_string() } else { k } });
            let log_dir = data_dir.clone();
            let log = Arc::new(move |t: String| log_to(&log_dir, &t));
            let url_base = if cfg!(windows) { "http://pulse-art.localhost/img/".to_string() } else { "pulse-art://localhost/img/".to_string() };
            let rt = tauri::async_runtime::handle().inner().clone();
            let artwork = Artwork::new(art_dir, url_base, client.clone(), sgdb, rt, log);
            let library = Library::new(store.clone(), artwork.clone(), demo_dir.clone(), data_dir.join("library-cache.json"));
            let legendary = Legendary::new(&data_dir.join("tools"), &data_dir.join("legendary"));
            *library.legendary.lock().unwrap() = Some(legendary.clone());
            let update = Arc::new(Notify::new());
            let h1 = handle.clone();
            let h2 = handle.clone();
            let store_s = store.clone();
            let upd_s = update.clone();
            // États des jeux : envoyés à l'interface, et au mode jeu / statut Discord.
            let (state_tx, mut state_rx) = tokio::sync::mpsc::unbounded_channel::<(String, String)>();
            let runner = Runner::new(
                Arc::new(move |key, state| { let _ = h1.emit("game:state", json!({ "key": key, "state": state })); let _ = state_tx.send((key.to_string(), state.to_string())); }),
                Arc::new(move |key, minutes| {
                    store_s.lock().unwrap().add_session(key, minutes);
                    let _ = h2.emit("game:session", json!({ "key": key, "minutes": minutes }));
                    if key.starts_with("roblox:") { if let Some(p) = h2.try_state::<Arc<Pulse>>() { let _ = h2.emit("roblox:library", json!(roblox_view(&p))); } }
                    upd_s.notify_one();
                }),
            );
            let details = Details { dir: data_dir.join("details"), client: client.clone(), artwork: artwork.clone() };
            let pulse = Arc::new(Pulse { app: handle.clone(), data_dir: data_dir.clone(), store, artwork: artwork.clone(), library: library.clone(), details, runner, client, demo: demo_dir.is_some(), watching: Mutex::new(HashSet::new()), paused: Mutex::new(false), cancelled: Mutex::new(HashSet::new()), demo_ready: Mutex::new(None), update: update.clone(), legendary: legendary.clone(), epic_jobs: Mutex::new(Default::default()) });

            {
                let p = pulse.clone();
                tauri::async_runtime::spawn(async move {
                    let mut playing: HashSet<String> = HashSet::new();
                    while let Some((key, state)) = state_rx.recv().await {
                        let g = find_any(&p, &key);
                        let s = p.store.lock().unwrap().data.settings.clone();
                        match state.as_str() {
                            "running" => {
                                playing.insert(key.clone());
                                if s.game_mode.unwrap_or(true) { let dir = g.as_ref().and_then(|g| g.install_dir.clone()); tokio::task::spawn_blocking(move || extras::game_mode_on(dir.as_deref())); }
                                if let (Some(g), true) = (g, s.discord_status.unwrap_or(true)) { let img = extras::public_image(&g); let id = s.discord_app_id.clone(); tokio::task::spawn_blocking(move || extras::discord_set(&id, &g, img)); }
                            }
                            "idle" | "failed" => {
                                if playing.contains(&key) && state == "idle" { let _ = p.app.emit("saves:auto", json!({ "key": key })); }
                                if playing.remove(&key) && playing.is_empty() {
                                    tokio::task::spawn_blocking(|| { extras::game_mode_off(); extras::discord_clear(); });
                                    let p2 = p.clone();
                                    tauri::async_runtime::spawn(async move { more::resume_after_play(&p2).await; });
                                }
                            }
                            _ => {}
                        }
                    }
                });
            }

            // Mise à jour de l'interface : au plus une fois toutes les 0,9 s.
            { let u = update.clone(); *artwork.on_update.lock().unwrap() = Some(Arc::new(move |_k: &str| u.notify_one())); }
            { let u = update.clone(); *library.on_update.lock().unwrap() = Some(Arc::new(move || u.notify_one())); }
            {
                let p = pulse.clone();
                tauri::async_runtime::spawn(async move {
                    loop {
                        p.update.notified().await;
                        tokio::time::sleep(Duration::from_millis(900)).await;
                        let _ = p.app.emit("library:update", p.library.view());
                    }
                });
            }
            app.manage(pulse.clone());
            if let Some(w) = app.get_webview_window("main") { let _ = w.show(); if std::env::args().any(|a| a == "--autostart") { let _ = w.minimize(); } }
            if demo_dir.is_none() && captures.is_none() {
                // Filet de sécurité : rien ne reste gelé d'une session précédente (pause, limite de vitesse).
                for i in ["steam.exe", "steamcmd.exe", "legendary.exe"] { pulse_core::launcher::set_suspended(i, false); }
                let s = pulse.store.lock().unwrap().data.settings.clone();
                more::apply_startup(s.autostart.unwrap_or(true), s.force_front.unwrap_or(true));
                // Steam et Epic gardés en arrière-plan.
                let p = pulse.clone();
                tauri::async_runtime::spawn(async move {
                    let mut n = 0u32;
                    loop {
                        let s = p.store.lock().unwrap().data.settings.clone();
                        if s.force_front.unwrap_or(true) { let _ = tokio::task::spawn_blocking(more::keep_front).await; }
                        // Steam se remet dans le démarrage de Windows à chaque lancement : retiré de nouveau.
                        n = n.wrapping_add(1);
                        tokio::time::sleep(Duration::from_secs(3)).await;
                    }
                });
                // Vitesse de téléchargement limitée (Réglages) : SteamCMD et Legendary gelés par instants.
                let p2 = pulse.clone();
                std::thread::spawn(move || {
                    let mut io = pulse_core::launcher::IoMeter::new();
                    loop {
                        std::thread::sleep(Duration::from_millis(500));
                        let limit = p2.store.lock().unwrap().data.settings.dl_limit as u64 * 1_000_000;
                        // Sans limite, aucune mesure (rien ne lit les autres programmes, jeux compris).
                        if limit == 0 || *p2.paused.lock().unwrap() || !(more::steamcmd_busy() || pulse_core::launcher::is_running("legendary.exe")) { continue; }
                        let written = io.written(&["steamcmd.exe", "legendary.exe"]);
                        let rate = written * 2;
                        if rate > limit {
                            let ms = ((rate as f64 / limit as f64 - 1.0) * 500.0).min(3000.0) as u64;
                            for i in ["steamcmd.exe", "legendary.exe"] { pulse_core::launcher::set_suspended(i, true); }
                            std::thread::sleep(Duration::from_millis(ms));
                            pulse_core::launcher::set_suspended("legendary.exe", false);
                            if !*p2.paused.lock().unwrap() { pulse_core::launcher::set_suspended("steamcmd.exe", false); }
                        }
                    }
                });
                // Mises à jour Epic : synchronisées avec le launcher Epic, vérifiées au démarrage puis toutes les 30 min.
                let p2 = pulse.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(20)).await;
                    let mut first = true;
                    loop {
                        let logged = p2.store.lock().unwrap().data.epic_account.is_some();
                        if logged && p2.legendary.available() && p2.library.epic_busy.load(std::sync::atomic::Ordering::SeqCst) == 0 {
                            // Synchronisé avec le launcher Epic avant chaque vérification : ses mises à jour sont vues par Pulse.
                            p2.legendary.egl_sync().await;
                            let _ = &mut first;
                            if let Some(list) = p2.legendary.check_updates().await {
                                set_epic_updates(&p2, list);
                                EPIC_CHECKED.store(true, std::sync::atomic::Ordering::SeqCst);
                                p2.update.notify_one();
                            }
                        }
                        tokio::time::sleep(Duration::from_secs(30 * 60)).await;
                    }
                });
                // Liste de souhaits surveillée et jeux Steam mis à jour sans Steam : au démarrage puis toutes les 6 h.
                let p = pulse.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(60)).await;
                    loop {
                        more::wishlist_watch(&p).await;
                        more::steamcmd_update_all(&p).await;
                        tokio::time::sleep(Duration::from_secs(6 * 3600)).await;
                    }
                });
            }

            if let Some(dir) = captures.clone() {
                let p = pulse.clone();
                tauri::async_runtime::spawn(async move { tokio::time::sleep(Duration::from_secs(2)).await; run_captures(p, dir).await; });
            } else if demo_dir.is_none() {
                // Compte Steam de ce PC connecté tout seul ; images manquantes recherchées au démarrage.
                let p = pulse.clone();
                tauri::async_runtime::spawn(async move {
                    // Legendary restés ouverts d'une ancienne session : arrêtés avant toute autre commande Epic.
                    p.legendary.kill_strays();
                    p.library.scan().await;
                    // L'interface d'abord : comptes, Epic et images manquantes juste après.
                    tokio::time::sleep(Duration::from_secs(3)).await;
                    p.library.missing_art();
                    let sp = p.library.steam_path.lock().unwrap().clone();
                    let mut accs: Vec<(String, Option<String>)> = p.store.lock().unwrap().data.steam_accounts.iter().map(|s| (s.steam_id.clone(), Some(s.persona.clone()))).collect();
                    if accs.is_empty() { accs = steam_account::local_accounts(sp.as_deref()).into_iter().take(1).map(|a| (a.steam_id, Some(a.persona))).collect(); }
                    for (id, persona) in accs { connect_steam(&p, id, persona).await; }
                    // Téléchargements Epic repris.
                    if epic_auto(&p).await { p.library.scan().await; p.update.notify_one(); }
                    resume_epic_downloads(&p);
                    // Téléchargements du téléchargeur Steam interrompus (Pulse fermé, PC éteint) : repris.
                    let p2 = p.clone();
                    tauri::async_runtime::spawn(async move { more::resume_saved(&p2).await; });
                    // Installations Steam en cours (ou restées bloquées) : suivies, et arrêtées proprement si Steam ne fait rien.
                    let pending: Vec<Game> = p.library.games.lock().unwrap().iter().filter(|g| g.platform == "steam" && g.installing).cloned().collect();
                    for g in pending { watch_install(p.clone(), g); }
                    {
                        // Nouveaux jeux installés ou désinstallés (dans Steam, Epic…) : vus en 10 s.
                        let p = p.clone();
                        tauri::async_runtime::spawn(async move {
                            let mut last = p.library.fingerprint();
                            loop {
                                tokio::time::sleep(Duration::from_secs(10)).await;
                                let now = p.library.fingerprint();
                                if now != last { last = now; p.library.scan().await; p.update.notify_one(); p.library.resolve_titles().await; }
                            }
                        });
                    }
                    p.library.resolve_titles().await;
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            library_get, library_rescan, game_launch, game_install, steam_libraries, game_prefer, game_verify, game_uninstall, game_clips, clip_open, game_achievements, platforms_status, platforms_set, open_launcher, download_pause, download_first, download_cancel, game_favorite, game_folder, game_refresh_art, game_details, game_wallpaper,
            settings_get, settings_set, settings_export, settings_import, boot_ok, cloud_merge, open_url, log_error, demo_ready,
            steam_status, steam_connect, steam_disconnect, steam_set_primary, steam_api_key, steam_login, win, update_check, update_install, epic_status, epic_login, epic_login_code, epic_logout, install_locations, store_featured, store_get_free, store_search, store_details, roblox_status, roblox_games, roblox_play, roblox_detail, roblox_library, roblox_recent, roblox_account, roblox_connect, roblox_disconnect, friends_list, friend_common, steam_friend_action, steam_avatar, game_update, game_stop, steamcmd_login, steamcmd_login_continue, steamcmd_login_cancel, game_size, steam_chat, game_saves, play_stats, steam_open, disk_status, disk_scan, disk_scan_enable, platform_icons, steam_key_wizard
        ])
        .build(tauri::generate_context!())
        .expect("Pulse n'a pas pu démarrer")
        .run(|_, e| {
            // Fermeture de Pulse : rien ne reste gelé, plan d'alimentation remis.
            if let tauri::RunEvent::Exit = e {
                for i in ["steam.exe", "steamcmd.exe", "legendary.exe"] { pulse_core::launcher::set_suspended(i, false); }
                extras::game_mode_off();
            }
        });
}
