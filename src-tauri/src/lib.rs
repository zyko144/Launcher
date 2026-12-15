//! Pulse (Tauri) : fenêtre, commandes appelées par l'interface, protocole des images, mode captures.
use pulse_core::artwork::Artwork;
use pulse_core::details::{Details, GameDetails};
use pulse_core::launcher::Runner;
use pulse_core::library::{Library, LibraryView};
use pulse_core::model::Game;
use pulse_core::store::{CloudRow, LocalStore, SteamLink};
use pulse_core::stores::{steam, steam_account};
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
}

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

fn find(p: &Pulse, key: &str) -> Result<Game, String> { p.library.find(key).ok_or_else(|| "Jeu introuvable.".to_string()) }

#[tauri::command]
async fn game_launch(p: S<'_>, key: String) -> Result<bool, String> {
    let g = find(&p, &key)?;
    if !p.demo {
        if std::mem::take(&mut *p.paused.lock().unwrap()) { pulse_core::launcher::set_suspended("steam.exe", false); }
        let sp = p.library.steam_path.lock().unwrap().clone();
        p.runner.launch(&g, sp.as_deref()).await?;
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
        let owner = p.store.lock().unwrap().data.steam.as_ref().map(|s| s.steam_id.clone());
        steam::write_install_manifest(&lib, &g.store_id, g.title.as_deref().unwrap_or("Game"), owner.as_deref()).map_err(|_| "Impossible d'installer sur ce disque : choisis-en un autre.".to_string())?;
        let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": { "done": false, "pct": 0, "bytes": 0, "total": 0 } }));
        pulse_core::launcher::restart_steam_silent(Some(&steam_dir)).await;
        watch_install(p.inner().clone(), g);
        return Ok(true);
    }
    p.runner.install(&g, sp.as_deref()).await?;
    Ok(true)
}

#[tauri::command]
fn download_pause(p: S<'_>, on: bool) -> bool {
    let ok = pulse_core::launcher::set_suspended("steam.exe", on);
    *p.paused.lock().unwrap() = on && ok;
    ok
}

#[tauri::command]
async fn download_cancel(p: S<'_>, key: String) -> Result<bool, String> {
    let g = find(&p, &key)?;
    *p.paused.lock().unwrap() = false;
    let sp = p.library.steam_path.lock().unwrap().clone();
    let Some(sp) = sp else { return Ok(false) };
    p.cancelled.lock().unwrap().insert(key.clone());
    let ok = pulse_core::launcher::cancel_steam_download(&sp, &g.store_id).await;
    p.library.scan().await;
    Ok(ok)
}

#[tauri::command]
fn game_prefer(p: S<'_>, key: String) -> bool { p.library.prefer(&key); p.update.notify_one(); true }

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
        s.save();
    }
    p.update.notify_one();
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
fn watch_install(p: Arc<Pulse>, g: Game) {
    if !p.watching.lock().unwrap().insert(g.key.clone()) { return; }
    tokio::spawn(async move {
        let start = std::time::Instant::now();
        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;
            if p.cancelled.lock().unwrap().remove(&g.key) {
                let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": null }));
                break;
            }
            let paused = *p.paused.lock().unwrap();
            let sp = p.library.steam_path.lock().unwrap().clone();
            let Some(sp) = sp else { break };
            match steam::install_state(&sp, &g.store_id) {
                Some((true, _, _)) => {
                    let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": { "done": true } }));
                    p.library.scan().await;
                    break;
                }
                Some((false, done, total)) => {
                    let pct = if total > 0 { (done as f64 / total as f64 * 100.0).min(100.0) } else { 0.0 };
                    let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": { "done": false, "pct": pct, "bytes": done, "total": total, "paused": paused } }));
                }
                None if start.elapsed() > Duration::from_secs(900) => { let _ = p.app.emit("game:progress", json!({ "key": g.key, "progress": { "error": "Le téléchargement n'a pas démarré : vérifie ta connexion." } })); break; }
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
    json!({ "steamGridDbKey": p.store.lock().unwrap().data.settings.steam_grid_db_key, "version": p.app.package_info().version.to_string() })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SettingsPatch { steam_grid_db_key: Option<String> }

#[tauri::command]
fn settings_set(p: S<'_>, patch: SettingsPatch) -> Value {
    let key = patch.steam_grid_db_key.unwrap_or_default().trim().to_string();
    let changed = {
        let mut s = p.store.lock().unwrap();
        let changed = s.data.settings.steam_grid_db_key != key;
        s.data.settings.steam_grid_db_key = key.clone();
        s.save();
        changed
    };
    if changed && !key.is_empty() { p.library.missing_art(); }
    json!({ "steamGridDbKey": key })
}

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
    json!({
        "connected": st.steam.as_ref().map(|s| json!({ "steamId": s.steam_id, "persona": s.persona, "count": s.owned.len(), "error": s.error, "fetchedAt": s.fetched_at })),
        "local": steam_account::local_accounts(sp.as_deref()),
        "hasApiKey": !st.settings.steam_api_key.is_empty(),
    })
}

async fn connect_steam(p: &Pulse, steam_id: String, persona: Option<String>) {
    let sp = p.library.steam_path.lock().unwrap().clone();
    let name = persona.filter(|x| !x.is_empty()).or_else(|| steam_account::local_accounts(sp.as_deref()).into_iter().find(|a| a.steam_id == steam_id).map(|a| a.persona)).unwrap_or_else(|| steam_id.clone());
    let api_key = p.store.lock().unwrap().data.settings.steam_api_key.clone();
    let r = steam_account::fetch_owned(&p.client, &steam_id, &api_key).await;
    {
        let mut s = p.store.lock().unwrap();
        let prev = s.data.steam.clone().filter(|x| x.steam_id == steam_id);
        s.data.steam = Some(match r {
            Ok(owned) => SteamLink { steam_id, persona: name, owned, error: None, fetched_at: Some(pulse_core::model::now_iso()) },
            Err(e) => SteamLink { steam_id, persona: name, owned: prev.as_ref().map(|x| x.owned.clone()).unwrap_or_default(), error: Some(e), fetched_at: prev.and_then(|x| x.fetched_at) },
        });
        s.save();
    }
    p.library.rebuild();
    p.update.notify_one();
}

#[tauri::command]
fn steam_status(p: S<'_>) -> Value { steam_status_of(&p) }

#[tauri::command]
async fn steam_connect(p: S<'_>, steam_id: String, persona: Option<String>) -> Result<Value, String> {
    connect_steam(&p, steam_id, persona).await;
    Ok(steam_status_of(&p))
}

#[tauri::command]
fn steam_disconnect(p: S<'_>) -> Value {
    { let mut s = p.store.lock().unwrap(); s.data.steam = None; s.save(); }
    p.library.rebuild();
    p.update.notify_one();
    steam_status_of(&p)
}

#[tauri::command]
async fn steam_api_key(p: S<'_>, key: String) -> Result<Value, String> {
    let current = { let mut s = p.store.lock().unwrap(); s.data.settings.steam_api_key = key.trim().to_string(); s.save(); s.data.steam.clone() };
    if let Some(c) = current { connect_steam(&p, c.steam_id, Some(c.persona)).await; }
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

// ---------- mises à jour ----------

/// Commit de cette version (ajouté à la compilation par la CI).
const BUILD_SHA: Option<&str> = option_env!("PULSE_BUILD_SHA");
const RELEASE_API: &str = "https://api.github.com/repos/zyko144/launcher/releases/tags/dernier";

/// Compare cette version à la dernière publiée sur GitHub (Release « dernier »).
#[tauri::command]
async fn update_check(p: S<'_>) -> Result<Value, String> {
    let current = BUILD_SHA.unwrap_or("").to_string();
    let r: Value = p.client.get(RELEASE_API).header("Accept", "application/vnd.github+json").send().await.map_err(err)?.json().await.map_err(err)?;
    // Le nom de la Release contient le commit : « Pulse 0.5.0 (abc1234) ».
    let name = r.get("name").and_then(|v| v.as_str()).unwrap_or("");
    let target = name.rsplit_once('(').and_then(|(_, s)| s.strip_suffix(')')).unwrap_or("").trim().to_string();
    let current: String = current.chars().take(7).collect();
    let setup = r.get("assets").and_then(|a| a.as_array()).and_then(|a| a.iter().find(|x| x.get("name").and_then(|n| n.as_str()).map(|n| n.starts_with("Pulse-Setup")).unwrap_or(false))).and_then(|x| x.get("browser_download_url")).and_then(|u| u.as_str()).map(String::from);
    let available = current.len() == 7 && target.len() >= 7 && !target.starts_with(&current) && setup.is_some();
    Ok(json!({
        "available": available,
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
    let bytes = p.client.get(&url).timeout(Duration::from_secs(600)).send().await.map_err(err)?.bytes().await.map_err(err)?;
    if bytes.len() < 1_000_000 { return Err("Téléchargement incomplet, réessaie.".into()); }
    let dir = std::env::temp_dir().join("pulse-update");
    fs::create_dir_all(&dir).map_err(err)?;
    let setup = dir.join("Pulse-Setup.exe");
    fs::write(&setup, &bytes).map_err(err)?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let script = dir.join("maj.cmd");
        let body = format!(
            "@echo off\r\ntimeout /t 2 /nobreak >nul\r\nstart \"\" /wait \"{}\" /P\r\nif exist \"%LOCALAPPDATA%\\Pulse\\Pulse.exe\" (start \"\" \"%LOCALAPPDATA%\\Pulse\\Pulse.exe\") else if exist \"%LOCALAPPDATA%\\Pulse\\pulse.exe\" (start \"\" \"%LOCALAPPDATA%\\Pulse\\pulse.exe\")\r\n",
            setup.display()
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
            let update = Arc::new(Notify::new());
            let h1 = handle.clone();
            let h2 = handle.clone();
            let store_s = store.clone();
            let upd_s = update.clone();
            let runner = Runner::new(
                Arc::new(move |key, state| { let _ = h1.emit("game:state", json!({ "key": key, "state": state })); }),
                Arc::new(move |key, minutes| {
                    store_s.lock().unwrap().add_session(key, minutes);
                    let _ = h2.emit("game:session", json!({ "key": key, "minutes": minutes }));
                    upd_s.notify_one();
                }),
            );
            let details = Details { dir: data_dir.join("details"), client: client.clone(), artwork: artwork.clone() };
            let pulse = Arc::new(Pulse { app: handle.clone(), data_dir: data_dir.clone(), store, artwork: artwork.clone(), library: library.clone(), details, runner, client, demo: demo_dir.is_some(), watching: Mutex::new(HashSet::new()), paused: Mutex::new(false), cancelled: Mutex::new(HashSet::new()), demo_ready: Mutex::new(None), update: update.clone() });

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
            if let Some(w) = app.get_webview_window("main") { let _ = w.show(); }

            if let Some(dir) = captures.clone() {
                let p = pulse.clone();
                tauri::async_runtime::spawn(async move { tokio::time::sleep(Duration::from_secs(2)).await; run_captures(p, dir).await; });
            } else if demo_dir.is_none() {
                // Compte Steam de ce PC connecté tout seul ; images manquantes recherchées au démarrage.
                let p = pulse.clone();
                tauri::async_runtime::spawn(async move {
                    p.library.scan().await;
                    p.library.missing_art();
                    let sp = p.library.steam_path.lock().unwrap().clone();
                    let acc = p.store.lock().unwrap().data.steam.clone().map(|s| (s.steam_id, Some(s.persona)))
                        .or_else(|| steam_account::local_accounts(sp.as_deref()).into_iter().next().map(|a| (a.steam_id, Some(a.persona))));
                    if let Some((id, persona)) = acc { connect_steam(&p, id, persona).await; p.library.resolve_titles().await; }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            library_get, library_rescan, game_launch, game_install, steam_libraries, game_prefer, platforms_status, platforms_set, open_launcher, download_pause, download_cancel, game_favorite, game_folder, game_refresh_art, game_details, game_wallpaper,
            settings_get, settings_set, cloud_merge, open_url, log_error, demo_ready,
            steam_status, steam_connect, steam_disconnect, steam_api_key, steam_login, win, update_check, update_install
        ])
        .run(tauri::generate_context!())
        .expect("Pulse n'a pas pu démarrer");
}
