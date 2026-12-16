//! Pulse au premier plan : démarrage avec Windows, Steam/Epic tenus en arrière-plan,
//! téléchargements Steam par SteamCMD (sans le client Steam), liste de souhaits, sauvegardes en ligne.
use crate::{err, log_to, Pulse};
use pulse_core::stores::steam_account;
use regex::Regex;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tauri::Emitter;
use tokio::io::{AsyncBufReadExt, BufReader};

#[cfg(windows)]
const NO_WINDOW: u32 = 0x0800_0000;

// ---------- démarrage et premier plan ----------

/// Pulse au démarrage de Windows (réduit), Steam et Epic retirés du démarrage.
#[cfg(windows)]
pub fn apply_startup(autostart: bool, force_front: bool) {
    use winreg::{enums::*, RegKey};
    let Ok(run) = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(r"Software\Microsoft\Windows\CurrentVersion\Run", KEY_READ | KEY_WRITE) else { return };
    if autostart {
        if let Ok(exe) = std::env::current_exe() { let _ = run.set_value("Pulse", &format!("\"{}\" --autostart", exe.display())); }
    } else { let _ = run.delete_value("Pulse"); }
    if force_front {
        for name in ["Steam", "EpicGamesLauncher"] { let _ = run.delete_value(name); }
    }
}
#[cfg(not(windows))]
pub fn apply_startup(_: bool, _: bool) {}

/// Le launcher Epic est fermé (Pulse installe et lance les jeux Epic lui-même) ; Steam reste
/// en arrière-plan pour faire tourner ses jeux, mais ses fenêtres sont fermées.
#[cfg(windows)]
pub fn keep_front() {
    use windows_sys::Win32::Foundation::{CloseHandle, BOOL, HWND, LPARAM};
    use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible, PostMessageW, WM_CLOSE};
    let sys = pulse_core::launcher::processes();
    for pr in sys.processes().values() {
        let n = pr.name().to_string_lossy().to_lowercase();
        if n == "epicgameslauncher.exe" || n == "epicwebhelper.exe" { pr.kill(); }
    }
    unsafe extern "system" fn each(h: HWND, _: LPARAM) -> BOOL {
        if IsWindowVisible(h) == 0 { return 1; }
        let mut pid = 0u32;
        GetWindowThreadProcessId(h, &mut pid);
        let ph = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if ph.is_null() { return 1; }
        let mut buf = [0u16; 520];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(ph, 0, buf.as_mut_ptr(), &mut len);
        CloseHandle(ph);
        if ok == 0 { return 1; }
        let exe = String::from_utf16_lossy(&buf[..len as usize]).to_lowercase();
        if !(exe.ends_with("\\steamwebhelper.exe") || exe.ends_with("\\steam.exe")) { return 1; }
        let mut t = [0u16; 256];
        let tl = GetWindowTextW(h, t.as_mut_ptr(), t.len() as i32);
        let title = String::from_utf16_lossy(&t[..tl.max(0) as usize]);
        // Fenêtre principale et liste d'amis : fermées (Steam reste dans la zone de notification).
        // Connexion, Steam Guard, mises à jour : laissées ouvertes.
        if title == "Steam" || title.starts_with("Liste d'amis") || title.starts_with("Friends List") { PostMessageW(h, WM_CLOSE, 0, 0); }
        1
    }
    // Steam pas connecté (fenêtre de connexion ouverte) : on ne touche à rien.
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let user: u32 = RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Software\Valve\Steam\ActiveProcess").and_then(|k| k.get_value("ActiveUser")).unwrap_or(0);
    if user == 0 { return; }
    unsafe { EnumWindows(Some(each), 0); }
}
#[cfg(not(windows))]
pub fn keep_front() {}

// ---------- SteamCMD : télécharger et mettre à jour les jeux Steam sans le client ----------

fn steamcmd_exe(p: &Pulse) -> PathBuf { p.data_dir.join("tools").join("steamcmd").join("steamcmd.exe") }

async fn unzip(zip: &Path, to: &Path) -> bool {
    let cmd = format!("Expand-Archive -LiteralPath '{}' -DestinationPath '{}' -Force", zip.display(), to.display());
    ps(&cmd).await
}
async fn zip_dir(dir: &Path, zip: &Path) -> bool {
    let _ = std::fs::remove_file(zip);
    ps(&format!("Compress-Archive -Path '{}\\*' -DestinationPath '{}' -Force", dir.display(), zip.display())).await
}
async fn ps(cmd: &str) -> bool {
    let mut c = tokio::process::Command::new("powershell");
    c.args(["-NoProfile", "-NonInteractive", "-Command", cmd]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    c.creation_flags(NO_WINDOW);
    c.status().await.map(|s| s.success()).unwrap_or(false)
}

async fn ensure_steamcmd(p: &Pulse) -> Result<PathBuf, String> {
    let exe = steamcmd_exe(p);
    if exe.exists() { return Ok(exe); }
    let dir = exe.parent().unwrap().to_path_buf();
    std::fs::create_dir_all(&dir).map_err(err)?;
    let bytes = p.client.get("https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip").timeout(Duration::from_secs(300)).send().await.map_err(err)?.bytes().await.map_err(err)?;
    let zip = dir.join("steamcmd.zip");
    std::fs::write(&zip, &bytes).map_err(err)?;
    if !unzip(&zip, &dir).await || !exe.exists() { return Err("Impossible de préparer le téléchargeur Steam.".into()); }
    let _ = std::fs::remove_file(zip);
    Ok(exe)
}

/// Compte Steam (nom de connexion) du compte principal relié à Pulse.
pub fn account_name(p: &Pulse) -> Option<String> {
    let sp = p.library.steam_path.lock().unwrap().clone();
    let me = p.store.lock().unwrap().data.primary().map(|a| a.steam_id.clone());
    let accs = steam_account::local_accounts(sp.as_deref());
    accs.iter().find(|a| Some(&a.steam_id) == me.as_ref()).or(accs.first()).map(|a| a.account_name.clone()).filter(|n| !n.is_empty())
}

/// Première connexion du téléchargeur Steam : une console s'ouvre, l'utilisateur y tape lui-même
/// son mot de passe et son code Steam Guard. Ensuite SteamCMD se souvient de la connexion.
pub async fn steamcmd_login(p: &Pulse) -> Result<bool, String> {
    let exe = ensure_steamcmd(p).await?;
    let acc = account_name(p).ok_or("Aucun compte Steam trouvé sur ce PC.")?;
    let mut c = tokio::process::Command::new(&exe);
    c.args(["+login", &acc, "+quit"]);
    #[cfg(windows)]
    c.creation_flags(0x0000_0010); // nouvelle console visible
    // Le code de sortie de SteamCMD n'est pas fiable (7 après sa mise à jour) : la connexion est vérifiée à part.
    let _ = c.status().await;
    let ready = steamcmd_run(p, &[], |_| {}).await.is_ok();
    if ready { p.store.lock().unwrap().data.settings.steamcmd_account = acc; p.store.lock().unwrap().save(); }
    Ok(ready)
}

pub fn steamcmd_ready(p: &Pulse) -> bool { !p.store.lock().unwrap().data.settings.steamcmd_account.is_empty() && steamcmd_exe(p).exists() }

/// Un seul SteamCMD à la fois (un compte ne peut pas être connecté deux fois).
static RUN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Lance SteamCMD sans fenêtre : connexion mémorisée + commandes. Err("login") s'il faut se reconnecter.
async fn steamcmd_run(p: &Pulse, cmds: &[String], mut on_line: impl FnMut(&str)) -> Result<(), String> {
    let _lock = RUN.lock().await;
    let exe = ensure_steamcmd(p).await?;
    let acc = account_name(p).ok_or("Aucun compte Steam trouvé sur ce PC.")?;
    let mut args = vec!["+@NoPromptForPassword".to_string(), "1".into(), "+login".into(), acc];
    args.extend(cmds.iter().cloned());
    args.push("+quit".into());
    let mut c = tokio::process::Command::new(&exe);
    c.args(&args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    c.creation_flags(NO_WINDOW);
    let mut child = c.spawn().map_err(err)?;
    let mut out = BufReader::new(child.stdout.take().unwrap());
    let mut buf = Vec::new();
    let mut login_fail = false;
    let mut failed = None;
    loop {
        buf.clear();
        match out.read_until(b'\n', &mut buf).await { Ok(0) | Err(_) => break, _ => {} }
        let line = String::from_utf8_lossy(&buf).to_string();
        if line.contains("Cached credentials not found") || line.contains("No cached credentials") || line.contains("password:") || line.contains("Login Failure") || line.contains("Invalid Password") || (line.contains("Logging in user") && line.contains("FAILED")) { login_fail = true; }
        if line.contains("ERROR!") { failed = Some(line.trim().to_string()); }
        on_line(&line);
    }
    let _ = child.wait().await;
    if login_fail {
        p.store.lock().unwrap().data.settings.steamcmd_account.clear();
        return Err("login".into());
    }
    match failed { Some(f) => { log_to(&p.data_dir, &format!("steamcmd : {f}")); Err(f) } None => Ok(()) }
}

/// Manifeste de Steam copié dans le dossier du jeu : SteamCMD sait alors ce qui est déjà installé
/// et ne revérifie pas tous les fichiers.
fn seed_manifest(lib: &Path, dir: &Path, app_id: &str) {
    let src = lib.join("steamapps").join(format!("appmanifest_{app_id}.acf"));
    if src.exists() { let _ = std::fs::create_dir_all(dir.join("steamapps")); let _ = std::fs::copy(&src, dir.join("steamapps").join(format!("appmanifest_{app_id}.acf"))); }
}

/// Manifeste écrit par SteamCMD dans le dossier du jeu → déplacé dans la bibliothèque Steam,
/// pour que Steam voie le jeu installé et à jour.
fn adopt_manifest(lib: &Path, dir: &Path, app_id: &str, folder: &str) {
    let src = dir.join("steamapps").join(format!("appmanifest_{app_id}.acf"));
    let Ok(text) = std::fs::read_to_string(&src) else { return };
    let re = Regex::new(r#"("installdir"\s+)"[^"]*""#).unwrap();
    let text = re.replace(&text, |c: &regex::Captures| format!("{}\"{}\"", &c[1], folder.replace('\\', "\\\\"))).to_string();
    let dst = lib.join("steamapps").join(format!("appmanifest_{app_id}.acf"));
    let _ = std::fs::write(&dst, text);
}

/// Installe ou met à jour un jeu Steam par SteamCMD, avec la progression envoyée à l'interface.
/// Steam est fermé pendant ce temps (un même compte ne peut pas être connecté deux fois).
pub async fn steamcmd_install(p: &Pulse, key: &str, app_id: &str, lib: &Path, folder: &str, validate: bool) -> Result<(), String> {
    if pulse_core::launcher::is_running("steam.exe") {
        let sp = p.library.steam_path.lock().unwrap().clone();
        if let Some(exe) = sp.map(|s| s.join("steam.exe")) { let _ = std::process::Command::new(exe).arg("-shutdown").spawn(); }
        for _ in 0..60 { tokio::time::sleep(Duration::from_millis(500)).await; if !pulse_core::launcher::is_running("steam.exe") { break; } }
    }
    let dir = lib.join("steamapps").join("common").join(folder);
    let fresh = !dir.exists();
    std::fs::create_dir_all(&dir).map_err(err)?;
    seed_manifest(lib, &dir, app_id);
    let re = Regex::new(r"progress: ([\d.]+) \((\d+) / (\d+)\)").unwrap();
    let mut cmds = vec!["+force_install_dir".to_string(), dir.display().to_string(), "+app_update".into(), app_id.to_string()];
    if validate { cmds.push("validate".into()); }
    let app = p.app.clone();
    let k = key.to_string();
    let mut success = false;
    let _ = app.emit("game:progress", json!({ "key": k, "progress": { "done": false, "pct": 0, "bytes": 0, "total": 0 } }));
    let r = steamcmd_run(p, &cmds, |line| {
        if line.contains("Success! App") || line.contains("fully installed") { success = true; }
        if let Some(c) = re.captures(line) {
            let pct: f64 = c[1].parse().unwrap_or(0.0);
            let _ = app.emit("game:progress", json!({ "key": k, "progress": { "done": false, "pct": pct, "bytes": c[2].parse::<u64>().unwrap_or(0), "total": c[3].parse::<u64>().unwrap_or(0) } }));
        }
    }).await;
    if success { adopt_manifest(lib, &dir, app_id, folder); }
    let _ = std::fs::remove_dir_all(dir.join("steamapps"));
    // Annulé depuis la liste des téléchargements.
    if p.cancelled.lock().unwrap().remove(key) {
        if fresh { let _ = std::fs::remove_dir_all(&dir); }
        let _ = p.app.emit("game:progress", json!({ "key": key, "progress": null }));
        return Err("cancelled".into());
    }
    match r {
        Ok(()) if success => {
            let _ = p.app.emit("game:progress", json!({ "key": key, "progress": { "done": true } }));
            p.library.scan().await;
            p.update.notify_one();
            Ok(())
        }
        Err(e) if e == "login" => {
            let _ = p.app.emit("game:progress", json!({ "key": key, "progress": { "error": "Reconnecte le téléchargeur Steam dans Réglages › En jeu." } }));
            Err(e)
        }
        other => {
            // Pas sur ce compte, coupure… : le client Steam caché prend le relais (pas d'erreur affichée ici).
            if fresh && !success { let _ = std::fs::remove_dir_all(&dir); }
            Err(other.err().unwrap_or_else(|| "incomplet".into()))
        }
    }
}

/// Téléchargement SteamCMD en cours : pause (gel) ou arrêt.
pub fn steamcmd_busy() -> bool { pulse_core::launcher::is_running("steamcmd.exe") }
pub fn steamcmd_stop() {
    for pr in pulse_core::launcher::processes().processes().values() {
        if pr.name().to_string_lossy().eq_ignore_ascii_case("steamcmd.exe") { pr.kill(); }
    }
}

/// Mises à jour des jeux Steam installés, en une seule connexion, quand Steam est fermé et qu'aucun jeu ne tourne.
pub async fn steamcmd_update_all(p: &Pulse) {
    if !steamcmd_ready(p) || pulse_core::launcher::is_running("steam.exe") || p.runner.any_running() || steamcmd_busy() { return; }
    let games: Vec<_> = p.library.games.lock().unwrap().iter().filter(|g| g.platform == "steam" && g.installed).cloned().collect();
    let mut todo = vec![];
    let mut cmds = vec![];
    for g in games {
        let Some(dir) = g.install_dir.clone().map(PathBuf::from).filter(|d| d.is_dir()) else { continue };
        let (Some(common), Some(folder)) = (dir.parent(), dir.file_name().map(|f| f.to_string_lossy().to_string())) else { continue };
        let Some(lib) = common.parent().and_then(|s| s.parent()).map(Path::to_path_buf) else { continue };
        // Sans manifeste, SteamCMD revérifierait tout le jeu : on ne touche qu'aux jeux que Steam connaît.
        if !lib.join("steamapps").join(format!("appmanifest_{}.acf", g.store_id)).exists() { continue; }
        seed_manifest(&lib, &dir, &g.store_id);
        cmds.extend(["+force_install_dir".to_string(), dir.display().to_string(), "+app_update".into(), g.store_id.clone()]);
        todo.push((lib, dir.clone(), g.store_id.clone(), folder));
    }
    if todo.is_empty() { return; }
    // Les jeux d'un autre compte échouent sans bloquer les autres ; chaque jeu mis à jour a son manifeste à jour.
    let r = steamcmd_run(p, &cmds, |_| {}).await;
    for (lib, dir, id, folder) in todo {
        if r.as_ref().err().map(String::as_str) != Some("login") { adopt_manifest(&lib, &dir, &id, &folder); }
        let _ = std::fs::remove_dir_all(dir.join("steamapps"));
    }
    p.library.scan().await;
    p.update.notify_one();
}

// ---------- discussion Steam ----------

/// Discussion Steam officielle (version web) dans une fenêtre de Pulse.
pub fn open_chat(p: &Pulse) -> Result<(), String> {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
    if let Some(w) = p.app.get_webview_window("steam-chat") { let _ = w.unminimize(); let _ = w.show(); let _ = w.set_focus(); return Ok(()); }
    let url = url::Url::parse("https://steamcommunity.com/chat/").map_err(err)?;
    WebviewWindowBuilder::new(&p.app, "steam-chat", WebviewUrl::External(url)).title("Pulse — Discussion Steam").inner_size(1100.0, 760.0).center().build().map_err(err)?;
    Ok(())
}

// ---------- liste de souhaits ----------

pub async fn wishlist(p: &Pulse) -> Vec<pulse_core::steamweb::StoreItem> {
    let (me, key) = { let s = p.store.lock().unwrap(); (s.data.primary().map(|a| a.steam_id.clone()), s.data.settings.all_keys().into_iter().next().unwrap_or_default()) };
    let Some(me) = me else { return vec![] };
    let mut q = vec![("steamid", me)];
    if !key.is_empty() { q.push(("key", key)); }
    let Ok(r) = p.client.get("https://api.steampowered.com/IWishlistService/GetWishlist/v1/").query(&q).send().await else { return vec![] };
    let v: Value = r.json().await.unwrap_or(Value::Null);
    let mut items: Vec<pulse_core::steamweb::StoreItem> = v.pointer("/response/items").and_then(|x| x.as_array()).map(|a| {
        let mut a = a.clone();
        a.sort_by_key(|i| i.get("priority").and_then(|x| x.as_u64()).unwrap_or(u64::MAX));
        a.iter().filter_map(|i| i.get("appid").and_then(|x| x.as_u64())).map(|id| pulse_core::steamweb::StoreItem { app_id: id.to_string(), ..Default::default() }).collect()
    }).unwrap_or_default();
    pulse_core::steamweb::enrich(&p.client, &mut items).await;
    items.retain(|i| !i.name.is_empty());
    items
}

/// Prévient quand un jeu de la liste de souhaits sort.
pub async fn wishlist_watch(p: &Pulse) {
    use tauri_plugin_notification::NotificationExt;
    let items = wishlist(p).await;
    if items.is_empty() { return; }
    let coming: Vec<String> = items.iter().filter(|i| i.release.is_some()).map(|i| i.app_id.clone()).collect();
    let before = std::mem::replace(&mut p.store.lock().unwrap().data.wish_coming, coming.clone());
    for i in items.iter().filter(|i| before.contains(&i.app_id) && !coming.contains(&i.app_id)) {
        let _ = p.app.notification().builder().title(format!("{} est sorti !", i.name)).body("Il était dans ta liste de souhaits. Ouvre Pulse pour l'avoir.").show();
    }
    p.store.lock().unwrap().save();
}

// ---------- sauvegardes en ligne (Ludusavi + stockage du compte Pulse) ----------

async fn ensure_ludusavi(p: &Pulse) -> Result<PathBuf, String> {
    let dir = p.data_dir.join("tools").join("ludusavi");
    let exe = dir.join("ludusavi.exe");
    if exe.exists() { return Ok(exe); }
    std::fs::create_dir_all(&dir).map_err(err)?;
    let rel: Value = p.client.get("https://api.github.com/repos/mtkennerly/ludusavi/releases/latest").send().await.map_err(err)?.json().await.map_err(err)?;
    let url = rel.get("assets").and_then(|a| a.as_array()).and_then(|a| a.iter().find(|x| x.get("name").and_then(|n| n.as_str()).map(|n| n.contains("win64") && n.ends_with(".zip")).unwrap_or(false)))
        .and_then(|x| x.get("browser_download_url")).and_then(|u| u.as_str()).ok_or("Outil de sauvegarde introuvable.")?.to_string();
    let bytes = p.client.get(url).timeout(Duration::from_secs(300)).send().await.map_err(err)?.bytes().await.map_err(err)?;
    let zip = dir.join("ludusavi.zip");
    std::fs::write(&zip, &bytes).map_err(err)?;
    if !unzip(&zip, &dir).await || !exe.exists() { return Err("Outil de sauvegarde introuvable.".into()); }
    let _ = std::fs::remove_file(zip);
    Ok(exe)
}

async fn ludusavi(exe: &Path, args: &[&str]) -> Option<Value> {
    let mut c = tokio::process::Command::new(exe);
    c.args(args).stdin(Stdio::null());
    #[cfg(windows)]
    c.creation_flags(NO_WINDOW);
    let out = c.output().await.ok()?;
    serde_json::from_slice(&out.stdout).ok()
}

/// Nom du jeu pour Ludusavi (par l'identifiant Steam si possible, sinon par le titre).
async fn save_name(exe: &Path, g: &pulse_core::model::Game) -> Option<String> {
    let title = g.title.clone().unwrap_or_default();
    let v = if g.platform == "steam" { ludusavi(exe, &["find", "--api", "--steam-id", &g.store_id]).await } else { None };
    let v = match v.filter(|v| v.get("games").and_then(|x| x.as_object()).map(|o| !o.is_empty()).unwrap_or(false)) { Some(v) => v, None => ludusavi(exe, &["find", "--api", "--normalized", &title]).await? };
    v.get("games")?.as_object()?.keys().next().cloned()
}

/// Ludusavi a traité le jeu (sauvegarde trouvée) ?
fn done(v: &Option<Value>) -> bool {
    let Some(v) = v else { return false };
    v.pointer("/overall/processedGames").and_then(|x| x.as_u64()).map(|n| n > 0)
        .unwrap_or_else(|| v.get("games").and_then(|g| g.as_object()).map(|o| !o.is_empty()).unwrap_or(false))
}

pub struct Cloud { pub url: String, pub key: String, pub token: String, pub uid: String }

fn object_url(c: &Cloud, g: &pulse_core::model::Game) -> String {
    let name: String = g.key.chars().map(|ch| if ch.is_ascii_alphanumeric() { ch } else { '_' }).collect();
    format!("{}/storage/v1/object/pulse-saves/{}/{name}.zip", c.url.trim_end_matches('/'), c.uid)
}

/// Sauvegarde les parties du jeu et les envoie sur le compte Pulse.
pub async fn saves_backup(p: &Pulse, g: &pulse_core::model::Game, c: &Cloud) -> Result<Value, String> {
    let exe = ensure_ludusavi(p).await?;
    let name = save_name(&exe, g).await.ok_or("Pulse ne sait pas encore où ce jeu range ses sauvegardes.")?;
    let work = p.data_dir.join("saves").join(g.key.replace(':', "_"));
    let _ = std::fs::remove_dir_all(&work);
    let dir = work.join("backup");
    let path = dir.display().to_string();
    let v = ludusavi(&exe, &["backup", "--force", "--api", "--no-cloud-sync", "--full-limit", "1", "--differential-limit", "0", "--path", &path, &name]).await;
    if !done(&v) || !dir.exists() { return Err("Aucune sauvegarde trouvée pour ce jeu sur ce PC.".into()); }
    let zip = work.join("saves.zip");
    if !zip_dir(&dir, &zip).await { return Err("Impossible de préparer la sauvegarde.".into()); }
    let body = std::fs::read(&zip).map_err(err)?;
    let size = body.len();
    let r = p.client.post(object_url(c, g)).bearer_auth(&c.token).header("apikey", &c.key).header("x-upsert", "true").header("content-type", "application/zip").timeout(Duration::from_secs(600)).body(body).send().await.map_err(err)?;
    if !r.status().is_success() { log_to(&p.data_dir, &format!("sauvegarde {} : {}", g.key, r.status())); return Err("L'envoi de la sauvegarde a échoué.".into()); }
    Ok(json!({ "ok": true, "bytes": size }))
}

/// Récupère la sauvegarde en ligne et la remet en place.
pub async fn saves_restore(p: &Pulse, g: &pulse_core::model::Game, c: &Cloud) -> Result<Value, String> {
    let exe = ensure_ludusavi(p).await?;
    let name = save_name(&exe, g).await.ok_or("Pulse ne sait pas où ce jeu range ses sauvegardes.")?;
    let r = p.client.get(object_url(c, g)).bearer_auth(&c.token).header("apikey", &c.key).timeout(Duration::from_secs(600)).send().await.map_err(err)?;
    if r.status().as_u16() == 404 || r.status().as_u16() == 400 { return Err("Aucune sauvegarde en ligne pour ce jeu.".into()); }
    if !r.status().is_success() { return Err("Impossible de récupérer la sauvegarde.".into()); }
    let bytes = r.bytes().await.map_err(err)?;
    let work = p.data_dir.join("saves").join(g.key.replace(':', "_"));
    let _ = std::fs::remove_dir_all(&work);
    std::fs::create_dir_all(&work).map_err(err)?;
    let zip = work.join("saves.zip");
    std::fs::write(&zip, &bytes).map_err(err)?;
    let dir = work.join("backup");
    if !unzip(&zip, &dir).await { return Err("Sauvegarde illisible.".into()); }
    let path = dir.display().to_string();
    let v = ludusavi(&exe, &["restore", "--force", "--api", "--no-cloud-sync", "--path", &path, &name]).await;
    if !done(&v) { return Err("La sauvegarde n'a pas pu être remise en place.".into()); }
    Ok(json!({ "ok": true }))
}

/// Date de la dernière sauvegarde en ligne du jeu.
pub async fn saves_info(p: &Pulse, g: &pulse_core::model::Game, c: &Cloud) -> Value {
    let url = format!("{}/storage/v1/object/info/pulse-saves/{}", c.url.trim_end_matches('/'), object_url(c, g).split("/pulse-saves/").nth(1).unwrap_or(""));
    let Ok(r) = p.client.get(url).bearer_auth(&c.token).header("apikey", &c.key).send().await else { return json!({ "at": null }) };
    let v: Value = r.json().await.unwrap_or(Value::Null);
    json!({ "at": v.get("last_modified").or_else(|| v.get("updated_at")).or_else(|| v.get("created_at")).cloned().unwrap_or(Value::Null), "bytes": v.get("size").cloned().unwrap_or(Value::Null) })
}
