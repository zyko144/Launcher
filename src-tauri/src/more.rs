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
    // Steam ne s'ouvre plus tout seul avec Windows (Pulse le lance quand un jeu en a besoin). Epic n'est pas touché.
    if force_front { let _ = run.delete_value("Steam"); }
}
#[cfg(not(windows))]
pub fn apply_startup(_: bool, _: bool) {}

/// Le launcher Epic est fermé (Pulse installe et lance les jeux Epic lui-même) ; quand c'est Pulse qui a
/// ouvert Steam (pour un jeu), ses fenêtres sont fermées et il reste en arrière-plan.
#[cfg(windows)]
pub fn keep_front() {
    use windows_sys::Win32::Foundation::{CloseHandle, BOOL, HWND, LPARAM};
    use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible, PostMessageW, WM_CLOSE};
    // Epic n'est plus jamais fermé de force : son launcher sert aussi à la connexion des jeux Epic (RL…).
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
        // Une seule fois : la fenêtre principale ouverte par Pulse. Ensuite Pulse ne touche plus à Steam.
        if title == "Steam" { PostMessageW(h, WM_CLOSE, 0, 0); pulse_core::launcher::clear_steam_mark(); return 0; }
        1
    }
    // Steam ouvert par toi (pas par Pulse) : on ne touche à rien.
    if !pulse_core::launcher::steam_by_pulse_recently() { return; }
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

/// Chemin entre guillemets simples pour PowerShell (une apostrophe dans un nom de dossier ne casse rien).
fn q(p: &Path) -> String { format!("'{}'", p.display().to_string().replace('\'', "''")) }

async fn unzip(zip: &Path, to: &Path) -> bool {
    let cmd = format!("Expand-Archive -LiteralPath {} -DestinationPath {} -Force", q(zip), q(to));
    ps(&cmd).await
}
async fn zip_dir(dir: &Path, zip: &Path) -> bool {
    let _ = std::fs::remove_file(zip);
    ps(&format!("Compress-Archive -Path {} -DestinationPath {} -Force", q(&dir.join("*")), q(zip))).await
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
    // Sécurité : SteamCMD doit être signé par Valve (signature Windows valide), sinon il est supprimé et jamais lancé.
    if !signed_by(&exe, "Valve").await {
        let _ = std::fs::remove_dir_all(&dir);
        log_to(&p.data_dir, "steamcmd refusé : signature Valve absente ou invalide");
        return Err("Téléchargeur Steam refusé par sécurité (signature Valve invalide). Réessaie plus tard.".into());
    }
    Ok(exe)
}

/// Le programme porte une signature Windows valide de cet éditeur.
async fn signed_by(exe: &Path, publisher: &str) -> bool {
    if !cfg!(windows) { return true; }
    ps(&format!("$s = Get-AuthenticodeSignature -LiteralPath {}; if ($s.Status -eq 'Valid' -and $s.SignerCertificate.Subject -match '{}') {{ exit 0 }} else {{ exit 1 }}", q(exe), publisher)).await
}

/// Comptes Steam de ce PC (nom de connexion, SteamID, pseudo), le principal d'abord.
pub fn accounts(p: &Pulse) -> Vec<steam_account::LocalAccount> {
    let sp = p.library.steam_path.lock().unwrap().clone();
    let me = p.store.lock().unwrap().data.primary().map(|a| a.steam_id.clone());
    let mut accs: Vec<_> = steam_account::local_accounts(sp.as_deref()).into_iter().filter(|a| !a.account_name.is_empty()).collect();
    accs.sort_by_key(|a| Some(&a.steam_id) != me.as_ref());
    accs
}

/// Compte qui possède le jeu (sinon le principal) : c'est lui qui le télécharge.
pub fn owner_account(p: &Pulse, app_id: &str) -> Option<String> {
    let accs = accounts(p);
    let owners: Vec<String> = p.store.lock().unwrap().data.steam_accounts.iter().filter(|a| a.owned.iter().any(|o| o.id == app_id)).map(|a| a.steam_id.clone()).collect();
    accs.iter().find(|a| owners.contains(&a.steam_id)).or(accs.first()).map(|a| a.account_name.clone())
}

/// Connexion d'un compte au téléchargeur Steam, entièrement dans Pulse (pas de console) :
/// SteamCMD tourne caché, Pulse lui transmet ce que l'utilisateur tape (mot de passe, code Steam Guard)
/// sans jamais l'enregistrer. Ensuite SteamCMD se souvient de la connexion tout seul.
struct LoginSession { child: tokio::process::Child, stdin: tokio::process::ChildStdin, out: std::sync::Arc<std::sync::Mutex<String>>, seen: usize, acc: String }
static LOGIN: tokio::sync::Mutex<Option<LoginSession>> = tokio::sync::Mutex::const_new(None);

async fn login_pump(p: &Pulse, slot: &mut Option<LoginSession>, secs: u64) -> Result<Value, String> {
    use tokio::io::AsyncWriteExt;
    let start = std::time::Instant::now();
    loop {
        let Some(sess) = slot.as_mut() else { return Err("Connexion interrompue : recommence.".into()) };
        let (text, len) = { let o = sess.out.lock().unwrap(); (o[sess.seen.min(o.len())..].to_string(), o.len()) };
        let low = text.to_lowercase();
        let need = |k: &str| Ok(json!({ "need": k }));
        if low.contains("logged in ok") || low.contains("waiting for user info...ok") {
            let _ = sess.stdin.write_all(b"quit\n").await;
            let _ = tokio::time::timeout(Duration::from_secs(20), sess.child.wait()).await;
            let acc = sess.acc.clone();
            *slot = None;
            let mut s = p.store.lock().unwrap();
            if !s.data.settings.steamcmd_accounts.contains(&acc) { s.data.settings.steamcmd_accounts.push(acc); }
            s.save();
            return Ok(json!({ "ok": true }));
        }
        if low.contains("failed (") || low.contains("login failure") || low.contains("mismatch") || low.contains("login denied") {
            let msg = if low.contains("invalid password") { "Mot de passe incorrect." }
                else if low.contains("rate limit") { "Trop d'essais : attends quelques minutes et réessaie." }
                else if low.contains("auth code") || low.contains("mismatch") || low.contains("two-factor") { "Code Steam Guard incorrect." }
                else { "Steam a refusé la connexion. Réessaie." };
            let _ = sess.child.kill().await;
            *slot = None;
            return Err(msg.into());
        }
        let ask = if low.contains("password:") { Some("password") }
            else if low.contains("two-factor code:") { Some("app") }
            else if low.contains("steam guard code:") { Some("email") }
            else if low.contains("confirm the login") { Some("confirm") }
            else { None };
        if let Some(k) = ask { sess.seen = len; return need(k); }
        if start.elapsed() > Duration::from_secs(secs) {
            let _ = sess.child.kill().await;
            *slot = None;
            return Err("Steam ne répond pas : vérifie ta connexion internet et réessaie.".into());
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
}

/// Démarre la connexion. Réponse : { ok } si la connexion est déjà mémorisée, sinon { need: "password" | "email" | "app" | "confirm" }.
pub async fn steamcmd_login(p: &Pulse, acc: &str) -> Result<Value, String> {
    if !accounts(p).iter().any(|a| a.account_name == acc) { return Err("Compte Steam inconnu sur ce PC.".into()); }
    let exe = ensure_steamcmd(p).await?;
    let mut slot = LOGIN.lock().await;
    if let Some(mut old) = slot.take() { let _ = old.child.kill().await; }
    let _run = RUN.lock().await;
    let mut c = tokio::process::Command::new(&exe);
    c.args(["+login", acc]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    c.creation_flags(NO_WINDOW);
    let mut child = c.spawn().map_err(err)?;
    let stdin = child.stdin.take().ok_or("SteamCMD indisponible.")?;
    let mut stdout = child.stdout.take().ok_or("SteamCMD indisponible.")?;
    let out = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
    let o2 = out.clone();
    tokio::spawn(async move {
        use tokio::io::AsyncReadExt;
        let mut buf = [0u8; 4096];
        while let Ok(n) = stdout.read(&mut buf).await { if n == 0 { break; } o2.lock().unwrap().push_str(&String::from_utf8_lossy(&buf[..n])); }
    });
    *slot = Some(LoginSession { child, stdin, out, seen: 0, acc: acc.to_string() });
    // La première fois, SteamCMD se met à jour (environ une minute).
    login_pump(p, &mut slot, 300).await
}

/// Suite de la connexion : transmet le mot de passe ou le code tapé (rien si on attend la confirmation sur le téléphone).
pub async fn steamcmd_login_continue(p: &Pulse, text: Option<String>) -> Result<Value, String> {
    use tokio::io::AsyncWriteExt;
    let mut slot = LOGIN.lock().await;
    {
        let Some(sess) = slot.as_mut() else { return Err("Connexion interrompue : recommence.".into()) };
        if let Some(t) = text {
            let t = t.trim().replace(['\r', '\n'], "");
            if t.is_empty() { return Ok(json!({ "need": "password" })); }
            sess.stdin.write_all(format!("{t}\n").as_bytes()).await.map_err(err)?;
            let _ = sess.stdin.flush().await;
        }
    }
    login_pump(p, &mut slot, 150).await
}

/// Connexion abandonnée (fenêtre fermée).
pub async fn steamcmd_login_cancel() {
    if let Some(mut s) = LOGIN.lock().await.take() { let _ = s.child.kill().await; }
}

pub fn ready_for(p: &Pulse, acc: &str) -> bool { steamcmd_exe(p).exists() && p.store.lock().unwrap().data.settings.steamcmd_accounts.iter().any(|a| a == acc) }
pub fn steamcmd_ready(p: &Pulse) -> bool { steamcmd_exe(p).exists() && !p.store.lock().unwrap().data.settings.steamcmd_accounts.is_empty() }

/// Un seul SteamCMD à la fois (un compte ne peut pas être connecté deux fois).
static RUN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
/// Jeu en cours de téléchargement par SteamCMD.
static CURRENT: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);
/// SteamCMD arrêté pour laisser jouer : à reprendre quand le jeu est fermé.
static INTERRUPTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
struct Job { key: String, app_id: String, lib: PathBuf, folder: String, validate: bool }
static PENDING: std::sync::Mutex<Vec<Job>> = std::sync::Mutex::new(Vec::new());
static RESUME: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static UPDATES_PENDING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Lance SteamCMD sans fenêtre : connexion mémorisée + commandes. Err("login") s'il faut se reconnecter.
/// À appeler en tenant le verrou RUN.
async fn steamcmd_run(p: &Pulse, acc: &str, cmds: &[String], mut on_line: impl FnMut(&str)) -> Result<(), String> {
    let exe = ensure_steamcmd(p).await?;
    let mut args = vec!["+@NoPromptForPassword".to_string(), "1".into(), "+login".into(), acc.to_string()];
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
        if line.to_lowercase().contains("error!") { failed = Some(line.trim().to_string()); }
        on_line(&line);
    }
    let _ = child.wait().await;
    if INTERRUPTED.swap(false, std::sync::atomic::Ordering::SeqCst) { RESUME.store(true, std::sync::atomic::Ordering::SeqCst); return Err("interrupted".into()); }
    if login_fail {
        { let mut s = p.store.lock().unwrap(); s.data.settings.steamcmd_accounts.retain(|a| a != acc); s.save(); }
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

/// Ferme Steam proprement. Ok(true) s'il tournait (à rouvrir après), Err s'il refuse de se fermer.
async fn close_steam(p: &Pulse) -> Result<bool, String> {
    if !pulse_core::launcher::is_running("steam.exe") { return Ok(false); }
    let sp = p.library.steam_path.lock().unwrap().clone();
    if let Some(exe) = sp.map(|s| s.join("steam.exe")) { let _ = std::process::Command::new(exe).arg("-shutdown").spawn(); }
    for _ in 0..60 { tokio::time::sleep(Duration::from_millis(500)).await; if !pulse_core::launcher::is_running("steam.exe") { return Ok(true); } }
    Err("Steam ne s'est pas fermé : réessaie dans un instant.".into())
}

/// Steam rouvert en arrière-plan s'il tournait avant le téléchargement.
fn reopen_steam(p: &Pulse, was: bool) {
    if !was { return; }
    let sp = p.library.steam_path.lock().unwrap().clone();
    if let Some(exe) = sp.map(|s| s.join("steam.exe")).filter(|e| e.exists()) { pulse_core::launcher::mark_steam_by_pulse(); let _ = std::process::Command::new(exe).arg("-silent").spawn(); }
}

/// Fichiers de SteamCMD retirés du dossier du jeu : seulement son manifeste (et le dossier s'il est vide).
fn tidy(dir: &Path, app_id: &str) {
    let sa = dir.join("steamapps");
    let _ = std::fs::remove_file(sa.join(format!("appmanifest_{app_id}.acf")));
    let _ = std::fs::remove_dir(sa.join("common"));
    let _ = std::fs::remove_dir(&sa);
}

pub fn current() -> Option<String> { CURRENT.lock().unwrap().clone() }
/// Retire un téléchargement en attente de reprise.
pub fn drop_pending(key: &str) -> bool { let mut q = PENDING.lock().unwrap(); let n = q.len(); q.retain(|j| j.key != key); q.len() != n }

/// Installe, vérifie ou met à jour un jeu Steam par SteamCMD, avec la progression envoyée à l'interface.
/// Steam est fermé pendant ce temps (un même compte ne peut pas être connecté deux fois).
pub async fn steamcmd_install(p: &Pulse, key: &str, app_id: &str, lib: &Path, folder: &str, validate: bool) -> Result<(), String> {
    let acc = owner_account(p, app_id).ok_or("Aucun compte Steam trouvé sur ce PC.")?;
    if !ready_for(p, &acc) { return Err(format!("compte {acc} non connecté")); }
    // Jamais pendant une partie (fermer Steam couperait le jeu), ni pendant une connexion du téléchargeur.
    if p.runner.any_running() { return Err("Ferme ton jeu en cours : Steam doit être fermé pour cette mise à jour.".into()); }
    if LOGIN.lock().await.is_some() { return Err("Connexion du téléchargeur Steam en cours.".into()); }
    let _run = RUN.lock().await;
    let dir = lib.join("steamapps").join("common").join(folder);
    // Gardé sur le disque : si Pulse ou le PC s'arrête en route, le téléchargement reprend au prochain démarrage.
    // Une installation neuve reprise reste « neuve » (son dossier existe déjà, à moitié rempli).
    let fresh = {
        let mut s = p.store.lock().unwrap();
        let fresh = s.data.steam_pending.get(key).map(|j| j.fresh).unwrap_or(false) || !dir.exists();
        s.data.steam_pending.insert(key.to_string(), pulse_core::store::SteamJob { app_id: app_id.into(), lib: lib.into(), folder: folder.into(), validate, fresh });
        s.save();
        fresh
    };
    let was = match close_steam(p).await { Ok(w) => w, Err(e) => { forget_saved(p, key); return Err(e); } };
    if let Err(e) = std::fs::create_dir_all(&dir) { forget_saved(p, key); reopen_steam(p, was); return Err(err(e)); }
    seed_manifest(lib, &dir, app_id);
    let re = Regex::new(r"progress: ([\d.]+) \((\d+) / (\d+)\)").unwrap();
    let mut cmds = vec!["+force_install_dir".to_string(), dir.display().to_string(), "+app_update".into(), app_id.to_string()];
    if validate { cmds.push("validate".into()); }
    let app = p.app.clone();
    let k = key.to_string();
    let mut success = false;
    let _ = app.emit("game:progress", json!({ "key": k, "progress": { "done": false, "pct": 0, "bytes": 0, "total": 0, "update": !fresh } }));
    *CURRENT.lock().unwrap() = Some(key.to_string());
    let r = steamcmd_run(p, &acc, &cmds, |line| {
        if line.contains("Success! App") || line.contains("fully installed") { success = true; }
        if let Some(c) = re.captures(line) {
            let pct: f64 = c[1].parse().unwrap_or(0.0);
            let _ = app.emit("game:progress", json!({ "key": k, "progress": { "done": false, "pct": pct, "bytes": c[2].parse::<u64>().unwrap_or(0), "total": c[3].parse::<u64>().unwrap_or(0), "update": !fresh } }));
        }
    }).await;
    *CURRENT.lock().unwrap() = None;
    // Fini (réussi, annulé ou échoué) : plus rien à reprendre. Seul un arrêt pour laisser jouer reste noté.
    if r.as_ref().err().map(String::as_str) != Some("interrupted") { forget_saved(p, key); }
    if success { adopt_manifest(lib, &dir, app_id, folder); }
    tidy(&dir, app_id);
    reopen_steam(p, was);
    // Terminé avec succès : une annulation arrivée trop tard n'efface rien.
    if success { p.cancelled.lock().unwrap().remove(key); }
    // Arrêté pour laisser jouer : reprendra à la fermeture du jeu.
    if r.as_ref().err().map(String::as_str) == Some("interrupted") {
        PENDING.lock().unwrap().push(Job { key: key.into(), app_id: app_id.into(), lib: lib.into(), folder: folder.into(), validate });
        let _ = p.app.emit("game:progress", json!({ "key": key, "progress": { "done": false, "pct": 0, "bytes": 0, "total": 0, "paused": true, "note": "Reprend quand tu quittes ton jeu" } }));
        return r;
    }
    // Annulé depuis la liste des téléchargements.
    if p.cancelled.lock().unwrap().remove(key) {
        if fresh { let _ = std::fs::remove_dir_all(&dir); }
        let _ = p.app.emit("game:progress", json!({ "key": key, "progress": null }));
        return Err("cancelled".into());
    }
    match r {
        Ok(()) if success => {
            let _ = p.app.emit("game:progress", json!({ "key": key, "progress": { "done": true, "fresh": fresh } }));
            p.library.scan().await;
            p.update.notify_one();
            Ok(())
        }
        Err(e) if e == "login" => {
            let _ = p.app.emit("game:progress", json!({ "key": key, "progress": { "error": "Reconnecte le téléchargeur Steam dans Réglages › En jeu." } }));
            Err(e)
        }
        other => {
            // Installation neuve : le client Steam caché prend le relais. Mise à jour / vérification : message clair.
            if fresh && !success { let _ = std::fs::remove_dir_all(&dir); }
            else { let _ = p.app.emit("game:progress", json!({ "key": key, "progress": { "error": "La mise à jour par le téléchargeur Steam a échoué : Steam la fera au lancement du jeu." } })); }
            Err(other.err().unwrap_or_else(|| "incomplet".into()))
        }
    }
}

fn forget_saved(p: &Pulse, key: &str) {
    let mut s = p.store.lock().unwrap();
    if s.data.steam_pending.remove(key).is_some() { s.save(); }
}

/// Au démarrage de Pulse : les téléchargements du téléchargeur Steam qui n'étaient pas finis reprennent, un par un.
/// SteamCMD reprend là où il en était (il garde les morceaux déjà téléchargés).
pub async fn resume_saved(p: &Pulse) {
    tokio::time::sleep(Duration::from_secs(15)).await;
    let jobs: Vec<(String, pulse_core::store::SteamJob)> = p.store.lock().unwrap().data.steam_pending.clone().into_iter().collect();
    for (key, j) in jobs {
        // Compte du téléchargeur plus connecté, jeu supprimé de la bibliothèque… : oublié.
        let ok = owner_account(p, &j.app_id).map(|a| ready_for(p, &a)).unwrap_or(false) && j.lib.join("steamapps").exists();
        if !ok { forget_saved(p, &key); continue; }
        // Une partie est en cours : il reprendra à la fermeture du jeu.
        if p.runner.any_running() {
            PENDING.lock().unwrap().push(Job { key: key.clone(), app_id: j.app_id, lib: j.lib, folder: j.folder, validate: j.validate });
            RESUME.store(true, std::sync::atomic::Ordering::SeqCst);
            continue;
        }
        let _ = p.app.emit("game:progress", json!({ "key": key, "progress": { "done": false, "pct": 0, "bytes": 0, "total": 0, "note": "Reprise du téléchargement" } }));
        let _ = steamcmd_install(p, &key, &j.app_id, &j.lib, &j.folder, j.validate).await;
    }
}

/// Téléchargement SteamCMD en cours : pause (gel) ou arrêt.
pub fn steamcmd_busy() -> bool { pulse_core::launcher::is_running("steamcmd.exe") }
pub fn steamcmd_stop() {
    for pr in pulse_core::launcher::processes_light().processes().values() {
        if pr.name().to_string_lossy().eq_ignore_ascii_case("steamcmd.exe") { pr.kill(); }
    }
}

/// Un jeu Steam va se lancer : Steam va se connecter, ce qui couperait SteamCMD. Si ce jeu même se met
/// à jour, on refuse ; sinon SteamCMD est arrêté proprement et reprendra à la fermeture du jeu.
pub fn before_steam_launch(key: &str) -> Result<(), String> {
    if !steamcmd_busy() { return Ok(()); }
    let cur = CURRENT.lock().unwrap().clone();
    if cur.as_deref() == Some(key) { return Err("Ce jeu est en train de se télécharger : il sera jouable à la fin (progression dans Téléchargements).".into()); }
    // Seulement un vrai téléchargement (pas la connexion du téléchargeur) est arrêté puis repris.
    if cur.is_none() { return Ok(()); }
    INTERRUPTED.store(true, std::sync::atomic::Ordering::SeqCst);
    pulse_core::launcher::set_suspended("steamcmd.exe", false);
    steamcmd_stop();
    Ok(())
}

/// Le téléchargement en cours est arrêté proprement (il reprendra) pour laisser passer un autre jeu.
pub fn interrupt_for(_key: &str) {
    if CURRENT.lock().unwrap().is_none() { return; }
    INTERRUPTED.store(true, std::sync::atomic::Ordering::SeqCst);
    pulse_core::launcher::set_suspended("steamcmd.exe", false);
    steamcmd_stop();
}

/// Plus aucun jeu ne tourne : les téléchargements arrêtés reprennent.
pub async fn resume_after_play(p: &Pulse) {
    if !RESUME.swap(false, std::sync::atomic::Ordering::SeqCst) { return; }
    tokio::time::sleep(Duration::from_secs(5)).await;
    let jobs: Vec<Job> = std::mem::take(&mut *PENDING.lock().unwrap());
    for j in jobs { let _ = steamcmd_install(p, &j.key, &j.app_id, &j.lib, &j.folder, j.validate).await; }
    if UPDATES_PENDING.swap(false, std::sync::atomic::Ordering::SeqCst) { steamcmd_update_all(p).await; }
}

/// Mises à jour des jeux Steam installés (une connexion par compte), quand Steam est fermé et qu'aucun jeu ne tourne.
/// La progression du jeu en cours s'affiche dans Téléchargements.
pub async fn steamcmd_update_all(p: &Pulse) {
    if !steamcmd_ready(p) || pulse_core::launcher::is_running("steam.exe") || p.runner.any_running() || steamcmd_busy() { return; }
    let Ok(_run) = RUN.try_lock() else { return };
    let games: Vec<_> = p.library.games.lock().unwrap().iter().filter(|g| g.platform == "steam" && g.installed).cloned().collect();
    let mut by_acc: std::collections::BTreeMap<String, Vec<(String, PathBuf, PathBuf, String, String)>> = Default::default();
    for g in games {
        let Some(dir) = g.install_dir.clone().map(PathBuf::from).filter(|d| d.is_dir()) else { continue };
        let (Some(common), Some(folder)) = (dir.parent(), dir.file_name().map(|f| f.to_string_lossy().to_string())) else { continue };
        let Some(lib) = common.parent().and_then(|s| s.parent()).map(Path::to_path_buf) else { continue };
        // Sans manifeste, SteamCMD revérifierait tout le jeu : on ne touche qu'aux jeux que Steam connaît.
        if !lib.join("steamapps").join(format!("appmanifest_{}.acf", g.store_id)).exists() { continue; }
        let Some(acc) = owner_account(p, &g.store_id).filter(|a| ready_for(p, a)) else { continue };
        by_acc.entry(acc).or_default().push((g.key.clone(), lib, dir, g.store_id.clone(), folder));
    }
    let re = Regex::new(r"progress: ([\d.]+) \((\d+) / (\d+)\)").unwrap();
    let done_re = Regex::new(r"(?i)(success! app|error! .*app) '(\d+)'").unwrap();
    for (acc, todo) in by_acc {
        let mut cmds = vec![];
        for (_, lib, dir, id, _) in &todo {
            seed_manifest(lib, dir, id);
            cmds.extend(["+force_install_dir".to_string(), dir.display().to_string(), "+app_update".into(), id.clone()]);
        }
        let app = p.app.clone();
        let keys: Vec<(String, String)> = todo.iter().map(|t| (t.3.clone(), t.0.clone())).collect();
        let mut i = 0usize;
        let mut moved = false;
        let mut ok_ids: Vec<String> = vec![];
        let r = steamcmd_run(p, &acc, &cmds, |line| {
            let Some((_, key)) = keys.get(i) else { return };
            if let Some(c) = re.captures(line) {
                // Le jeu n'est « en cours de téléchargement » que s'il télécharge vraiment.
                if !moved { *CURRENT.lock().unwrap() = Some(key.clone()); }
                moved = true;
                let pct: f64 = c[1].parse().unwrap_or(0.0);
                let _ = app.emit("game:progress", json!({ "key": key, "progress": { "done": false, "pct": pct, "bytes": c[2].parse::<u64>().unwrap_or(0), "total": c[3].parse::<u64>().unwrap_or(0), "update": true } }));
            }
            if let Some(c) = done_re.captures(line) {
                if let Some(j) = keys.iter().position(|k| k.0 == c[2]) {
                    let success = c[1].to_lowercase().starts_with("success");
                    if success { ok_ids.push(c[2].to_string()); }
                    let _ = app.emit("game:progress", json!({ "key": keys[j].1, "progress": if moved && success { json!({ "done": true, "update": true }) } else { Value::Null } }));
                    i = j + 1;
                    moved = false;
                    *CURRENT.lock().unwrap() = None;
                }
            }
        }).await;
        *CURRENT.lock().unwrap() = None;
        // Seuls les jeux réellement mis à jour reprennent le manifeste de SteamCMD.
        for (key, lib, dir, id, folder) in &todo {
            if ok_ids.contains(id) { adopt_manifest(lib, dir, id, folder); }
            tidy(dir, id);
            if !ok_ids.contains(id) { let _ = p.app.emit("game:progress", json!({ "key": key, "progress": Value::Null })); }
        }
        if r.as_ref().err().map(String::as_str) == Some("interrupted") { UPDATES_PENDING.store(true, std::sync::atomic::Ordering::SeqCst); break; }
    }
    p.library.scan().await;
    p.update.notify_one();
}

/// Place nécessaire d'un jeu Steam, lue dans sa configuration requise (« Storage: 50 GB »).
pub async fn steam_size(p: &Pulse, app_id: &str) -> u64 {
    let url = format!("https://store.steampowered.com/api/appdetails?appids={app_id}&l=english&filters=pc_requirements");
    let Ok(r) = p.client.get(url).send().await else { return 0 };
    let v: Value = r.json().await.unwrap_or(Value::Null);
    let req = v.pointer(&format!("/{app_id}/data/pc_requirements")).map(|x| x.to_string()).unwrap_or_default();
    let re = Regex::new(r"(?i)(?:storage|hard (?:disk|drive)(?: space)?)\W*(?:</strong>)?\s*:?\s*(?:</strong>)?\s*([\d.,]+)\s*(TB|GB|MB)").unwrap();
    re.captures_iter(&req).filter_map(|c| {
        let n: f64 = c[1].replace(',', ".").parse().ok()?;
        let unit = match &c[2].to_uppercase()[..] { "TB" => 1e12, "GB" => 1e9, _ => 1e6 };
        Some((n * unit) as u64)
    }).max().unwrap_or(0)
}

// ---------- discussion Steam ----------

/// Discussion Steam officielle (version web) dans une fenêtre de Pulse.
pub fn open_chat(p: &Pulse) -> Result<(), String> {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
    if let Some(w) = p.app.get_webview_window("steam-chat") { let _ = w.unminimize(); let _ = w.show(); let _ = w.set_focus(); return Ok(()); }
    let url = url::Url::parse("https://steamcommunity.com/chat/").map_err(err)?;
    // Seuls les sites de Steam s'ouvrent ici ; tout autre lien part dans le navigateur.
    WebviewWindowBuilder::new(&p.app, "steam-chat", WebviewUrl::External(url)).title("Pulse — Discussion Steam").inner_size(1100.0, 760.0).center()
        .on_navigation(|u| {
            let ok = u.scheme() == "https" && u.host_str().map(|h| ["steamcommunity.com", "steampowered.com", "steamstatic.com", "steamcontent.com", "steamserver.net"].iter().any(|d| h == *d || h.ends_with(&format!(".{d}")))).unwrap_or(false);
            if !ok && matches!(u.scheme(), "http" | "https") { let _ = open::that_detached(u.as_str()); }
            ok || u.scheme() == "about"
        })
        .build().map_err(err)?;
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
    let asset = rel.get("assets").and_then(|a| a.as_array()).and_then(|a| a.iter().find(|x| x.get("name").and_then(|n| n.as_str()).map(|n| n.contains("win64") && n.ends_with(".zip")).unwrap_or(false))).cloned().ok_or("Outil de sauvegarde introuvable.")?;
    let url = asset.get("browser_download_url").and_then(|u| u.as_str()).ok_or("Outil de sauvegarde introuvable.")?.to_string();
    // Empreinte publiée par GitHub pour ce fichier : vérifiée avant de l'ouvrir.
    let digest = asset.get("digest").and_then(|d| d.as_str()).and_then(|d| d.strip_prefix("sha256:")).map(str::to_lowercase).ok_or("Outil de sauvegarde impossible à vérifier pour l'instant.")?;
    let bytes = p.client.get(url).timeout(Duration::from_secs(300)).send().await.map_err(err)?.bytes().await.map_err(err)?;
    if pulse_core::sha256_hex(&bytes) != digest { log_to(&p.data_dir, "ludusavi refusé : empreinte différente"); return Err("Outil de sauvegarde refusé par sécurité (fichier modifié). Réessaie plus tard.".into()); }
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
impl Cloud {
    /// Le jeton du compte ne part que vers le serveur Pulse (Supabase), jamais ailleurs.
    pub fn check(&self) -> Result<(), String> {
        let ok = url::Url::parse(&self.url).ok().filter(|u| u.scheme() == "https" && u.host_str().map(|h| h.ends_with(".supabase.co")).unwrap_or(false)).is_some()
            && self.uid.len() == 36 && self.uid.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
        if ok { Ok(()) } else { Err("Compte Pulse invalide.".into()) }
    }
}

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
    if size > 45 * 1024 * 1024 { return Err(format!("Sauvegarde trop lourde pour l'envoi en ligne ({} Mo, 45 Mo max).", size / 1024 / 1024)); }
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
    // Sécurité : on regarde d'abord où les fichiers iraient. Que des fichiers de sauvegarde, dans ton dossier
    // utilisateur ou celui du jeu ; jamais de programme ni de script.
    let preview = ludusavi(&exe, &["restore", "--preview", "--api", "--no-cloud-sync", "--path", &path, &name]).await;
    if !safe_restore(&preview, g, p.library.steam_path.lock().unwrap().clone()) { log_to(&p.data_dir, &format!("restauration refusée {} : fichiers hors des dossiers de sauvegarde", g.key)); return Err("Sauvegarde refusée par sécurité : elle contient des fichiers inattendus.".into()); }
    let v = ludusavi(&exe, &["restore", "--force", "--api", "--no-cloud-sync", "--path", &path, &name]).await;
    if !done(&v) { return Err("La sauvegarde n'a pas pu être remise en place.".into()); }
    Ok(json!({ "ok": true }))
}

fn safe_restore(v: &Option<Value>, g: &pulse_core::model::Game, steam: Option<PathBuf>) -> bool {
    let Some(games) = v.as_ref().and_then(|v| v.get("games")).and_then(|x| x.as_object()) else { return false };
    let norm = |s: &str| s.replace('/', "\\").to_lowercase();
    let mut roots: Vec<String> = vec![];
    for k in ["USERPROFILE", "PUBLIC", "PROGRAMDATA"] { if let Some(h) = std::env::var_os(k) { roots.push(norm(&format!("{}\\", h.to_string_lossy().trim_end_matches('\\')))); } }
    if let Some(s) = steam { roots.push(norm(&format!("{}\\userdata\\", s.display()))); }
    if let Some(d) = &g.install_dir { roots.push(norm(&format!("{}\\", d.trim_end_matches(['\\', '/'])))); }
    const BAD: [&str; 22] = [".exe", ".dll", ".bat", ".cmd", ".ps1", ".psm1", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".lnk", ".url", ".scr", ".pif", ".cpl", ".msc", ".msi", ".com", ".hta", ".jar", ".reg"];
    let mut n = 0;
    for game in games.values() {
        if game.get("registry").and_then(|r| r.as_object()).map(|o| !o.is_empty()).unwrap_or(false) { return false; }
        for f in game.get("files").and_then(|x| x.as_object()).map(|o| o.keys().cloned().collect::<Vec<_>>()).unwrap_or_default() {
            let f = norm(&f);
            if f.contains("..") || f.contains("\\start menu\\") || BAD.iter().any(|b| f.ends_with(b)) || !roots.iter().any(|r| f.starts_with(r)) { return false; }
            n += 1;
        }
    }
    n > 0
}

/// Date de la dernière sauvegarde en ligne du jeu.
pub async fn saves_info(p: &Pulse, g: &pulse_core::model::Game, c: &Cloud) -> Value {
    let url = format!("{}/storage/v1/object/info/pulse-saves/{}", c.url.trim_end_matches('/'), object_url(c, g).split("/pulse-saves/").nth(1).unwrap_or(""));
    let Ok(r) = p.client.get(url).bearer_auth(&c.token).header("apikey", &c.key).send().await else { return json!({ "at": null }) };
    let v: Value = r.json().await.unwrap_or(Value::Null);
    json!({ "at": v.get("last_modified").or_else(|| v.get("updated_at")).or_else(|| v.get("created_at")).cloned().unwrap_or(Value::Null), "bytes": v.get("size").cloned().unwrap_or(Value::Null) })
}
