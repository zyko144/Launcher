//! Epic Games sans le launcher Epic : Pulse pilote Legendary (client Epic libre, https://legendary.gl).
//! Connexion au compte Epic, liste des jeux possédés, téléchargement, lancement, désinstallation.
//! Legendary est téléchargé une fois depuis son dépôt officiel et rangé dans le dossier de Pulse.
use crate::model::{Game, Launch, RemoteArt};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, BufReader};

/// Version de Legendary fixée, avec son empreinte SHA-256 : un fichier modifié en route n'est jamais lancé.
/// (Pour passer à une version plus récente : changer les deux lignes, vérifiées ensemble.)
pub const DOWNLOAD: &str = "https://github.com/derrod/legendary/releases/download/0.21.1/legendary_windows_x64.exe";
pub const SHA256: &str = "6be77857dc0a6dd33ea7442ce8b5291944ec6da53757f81ca95b57ce794baf5b";
/// Page de connexion Epic ; après connexion, Epic affiche un JSON avec « authorizationCode ».
pub const LOGIN_URL: &str = "https://legendary.gl/epiclogin";

#[derive(Clone)]
pub struct Legendary { pub exe: PathBuf, pub config: PathBuf, /// Une seule commande Legendary à la fois (sinon la session Epic peut sauter).
    lock: std::sync::Arc<tokio::sync::Mutex<()>> }

#[derive(Debug, Clone, Default, PartialEq, serde::Serialize)]
pub struct Progress { pub pct: f64, pub bytes: u64, pub total: u64, pub speed: f64, pub eta: Option<String> }

impl Legendary {
    pub fn new(tools: &Path, config: &Path) -> Self { Legendary { exe: tools.join("legendary.exe"), config: config.to_path_buf(), lock: Default::default() } }

    pub fn available(&self) -> bool { self.exe.exists() }
    /// Une commande Legendary (téléchargement…) est déjà en cours : les autres attendent leur tour.
    pub fn busy(&self) -> bool { self.lock.try_lock().is_err() }

    /// Télécharge legendary.exe s'il manque.
    pub async fn ensure(&self, client: &reqwest::Client) -> Result<(), String> {
        if self.available() { return Ok(()); }
        // Fichier d'environ 40 Mo : pas de limite de temps courte.
        let bytes = match client.get(DOWNLOAD).timeout(std::time::Duration::from_secs(900)).send().await {
            Ok(r) if r.status().is_success() => r.bytes().await.map_err(|e| format!("network {e}"))?,
            Ok(r) => return Err(format!("network http {}", r.status())),
            Err(e) => return Err(format!("network {e}")),
        };
        if bytes.len() < 1_000_000 { return Err("network petit".into()); }
        if crate::sha256_hex(&bytes) != SHA256 { return Err("empreinte : fichier Epic refusé (différent de celui attendu)".into()); }
        if let Some(d) = self.exe.parent() { std::fs::create_dir_all(d).map_err(|e| e.to_string())?; }
        let tmp = self.exe.with_extension("tmp");
        std::fs::write(&tmp, &bytes).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &self.exe).map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(format!("{}:Zone.Identifier", self.exe.display()));
        Ok(())
    }

    pub fn command(&self, args: &[&str]) -> tokio::process::Command {
        let mut c = tokio::process::Command::new(&self.exe);
        c.kill_on_drop(true).args(args).env("LEGENDARY_CONFIG_PATH", &self.config).env("PYTHONIOENCODING", "utf-8").env("PYTHONUNBUFFERED", "1").env("PYTHONUTF8", "1").stdin(Stdio::null());
        #[cfg(windows)]
        c.creation_flags(0x0800_0000); // pas de console
        c
    }

    async fn json(&self, args: &[&str]) -> Option<Value> {
        let _g = self.lock.lock().await;
        let out = self.command(args).output().await.ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        let start = text.find(['[', '{'])?;
        serde_json::from_str(&text[start..]).ok()
    }

    /// Compte connecté : nom affiché, ou None.
    pub async fn account(&self) -> Option<String> {
        if !self.available() { return None; }
        let v = self.json(&["status", "--json", "--offline"]).await?;
        v.get("account").and_then(|a| a.as_str()).filter(|a| !a.is_empty() && *a != "<not logged in>").map(String::from)
    }

    /// Tailles d'un jeu (à télécharger, sur le disque) d'après son manifeste Epic.
    pub async fn sizes(&self, app: &str, log: &Path) -> (u64, u64) {
        let out = { let _g = self.lock.lock().await; self.command(&["info", app, "--json"]).output().await.ok() };
        let Some(out) = out else { return (0, 0) };
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        let v: Option<Value> = text.find('{').and_then(|i| serde_json::from_str(&text[i..]).ok());
        let Some(v) = v else {
            use std::io::Write;
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(log) {
                let _ = writeln!(f, "info illisible : {} | {}", text.chars().take(300).collect::<String>(), String::from_utf8_lossy(&out.stderr).chars().take(600).collect::<String>());
            }
            return (0, 0);
        };
        let g = |k: &str| v.pointer(&format!("/manifest/{k}")).and_then(|x| x.as_u64()).unwrap_or(0);
        (g("download_size"), g("disk_size"))
    }

    /// Arrête les Legendary restés ouverts d'une session précédente de Pulse (ils bloqueraient les suivants).
    pub fn kill_strays(&self) {
        let exe = self.exe.to_string_lossy().to_lowercase();
        let sys = crate::launcher::processes();
        for (pid, pr) in sys.processes() {
            let path = pr.exe().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
            if path == exe { Self::stop(pid.as_u32()); }
        }
    }

    /// Session Epic expirée ? Seulement si Legendary le dit clairement (une coupure réseau ne déconnecte pas).
    /// Legendary renouvelle la session tout seul à chaque utilisation : elle ne devrait pas expirer.
    pub async fn session_expired(&self) -> bool {
        let out = { let _g = self.lock.lock().await; self.command(&["status", "--json"]).output().await.ok() };
        let Some(out) = out else { return false };
        let all = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)).to_lowercase();
        all.contains("<not logged in>") || all.contains("no longer valid") || all.contains("no saved credentials") || all.contains("invalid_grant")
    }

    pub async fn login(&self, code: &str) -> Result<String, String> {
        let out = { let _g = self.lock.lock().await; self.command(&["auth", "--code", code]).output().await.map_err(|e| e.to_string())? };
        let _ = out;
        self.account().await.ok_or_else(|| "login".to_string())
    }

    /// Reprend la connexion du launcher Epic de ce PC (s'il est connecté).
    pub async fn import_epic_login(&self) -> Option<String> {
        if let Some(a) = self.account().await { return Some(a); }
        { let _g = self.lock.lock().await; let _ = self.command(&["-y", "auth", "--import"]).output().await; }
        self.account().await
    }

    /// Le launcher Epic de ce PC a-t-il une session enregistrée ?
    pub fn epic_launcher_logged() -> bool {
        std::env::var_os("LOCALAPPDATA").map(|l| std::path::PathBuf::from(l).join("EpicGamesLauncher").join("Saved").join("Config").join("Windows").join("GameUserSettings.ini"))
            .and_then(|f| std::fs::read_to_string(f).ok()).map(|t| t.contains("[RememberMe]") && t.contains("Data=")).unwrap_or(false)
    }

    /// Jeux installés qui ont une mise à jour chez Epic (noms d'appli Legendary).
    pub async fn check_updates(&self) -> Option<Vec<String>> {
        let _g = self.lock.lock().await;
        let out = tokio::time::timeout(std::time::Duration::from_secs(120), self.command(&["list-installed", "--check-updates"]).output()).await.ok()?.ok()?;
        if !out.status.success() { return None; }
        let text = format!("{}\n{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        let re = regex::Regex::new(r"App name:\s*([^\s|)]+)").unwrap();
        let mut cur: Option<String> = None;
        let mut list = vec![];
        for line in text.lines() {
            if let Some(c) = re.captures(line) { cur = Some(c[1].to_string()); }
            if line.to_lowercase().contains("update available") { if let Some(a) = cur.clone() { if !list.contains(&a) { list.push(a); } } }
        }
        Some(list)
    }

    /// Synchronise les jeux avec le launcher Epic (dans les deux sens) : versions et dossiers identiques,
    /// pour qu'un jeu mis à jour par Pulse ne soit pas re-téléchargé par Epic, et inversement.
    pub async fn egl_sync(&self) {
        let _g = self.lock.lock().await;
        let _ = tokio::time::timeout(std::time::Duration::from_secs(120), self.command(&["-y", "egl-sync", "--one-shot"]).output()).await;
    }

    /// Le jeu est déjà installé par Legendary ?
    pub fn is_installed(&self, app: &str) -> bool {
        std::fs::read_to_string(self.config.join("installed.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).map(|v| v.get(app).is_some()).unwrap_or(false)
    }

    pub async fn logout(&self) { let _ = self.command(&["auth", "--delete"]).output().await; }

    /// Jeux possédés (avec images officielles) et jeux installés par Pulse.
    pub async fn games(&self) -> Vec<Game> {
        let owned = self.json(&["list", "--json"]).await.and_then(|v| v.as_array().cloned()).unwrap_or_default();
        let installed = self.json(&["list-installed", "--json"]).await.and_then(|v| v.as_array().cloned()).unwrap_or_default();
        parse_games(&owned, &installed)
    }

    /// Installe (ou reprend) un jeu ; on_progress reçoit l'avancement. Renvoie l'erreur courte si ça échoue.
    /// pid : rempli avec le numéro du programme, pour pouvoir l'arrêter (pause ou annulation).
    pub async fn install(&self, app: &str, folder: &Path, log: &Path, estimate: u64, force_repair: bool, mut on_progress: impl FnMut(Progress) + Send, pid: &std::sync::Mutex<Option<u32>>) -> Result<(), String> {
        use std::io::Write;
        if let Some(d) = log.parent() { let _ = std::fs::create_dir_all(d); }
        let mut logf = std::fs::OpenOptions::new().create(true).append(true).open(log).ok();
        if let Some(f) = logf.as_mut() { let _ = writeln!(f, "\n=== {} install {app} -> {}", crate::model::now_iso(), folder.display()); }
        if let Some(parent) = folder.parent() { let _ = std::fs::create_dir_all(parent); }
        let folder_s = folder.to_string_lossy().into_owned();
        // Taille du jeu : la progression est mesurée sur le dossier, Legendary n'écrivant pas toujours ses lignes de progression.
        let (dl_total, mut disk_total) = self.sizes(app, log).await;
        if disk_total == 0 { disk_total = estimate; }
        if let Some(f) = logf.as_mut() { let _ = writeln!(f, "taille : {dl_total} à télécharger, {disk_total} sur le disque"); }
        let _g = self.lock.lock().await;
        // Mis de côté pendant son attente (« Mettre en premier » sur un autre jeu) : il ne démarre pas.
        if *pid.lock().unwrap() == Some(0) { return Err("paused".into()); }
        let repair = force_repair || needs_repair(&self.config, app);
        if repair {
            if let Some(f) = logf.as_mut() { let _ = writeln!(f, "installation incomplète : réparation"); }
            // Vérification complète d'abord : sans elle, la réparation se fie à l'ancien état et ne retélécharge rien
            // (ex. RocketLeague.exe resté à l'ancienne version car le jeu tournait pendant la mise à jour → EAC 210).
            let _ = std::fs::remove_file(self.config.join("tmp").join(format!("{app}.repair")));
            if let Ok(child) = self.command(&["-y", "verify", app]).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn() {
                *pid.lock().unwrap() = child.id();
                if let Ok(out) = child.wait_with_output().await {
                    let t = String::from_utf8_lossy(&out.stderr);
                    if let Some(f) = logf.as_mut() { let _ = writeln!(f, "vérification : {}", t.lines().filter(|l| !l.contains("progress")).collect::<Vec<_>>().join("\n")); }
                    // Arrêtée par « Annuler » (tuée avant la fin) : on ne lance pas la suite.
                    if !out.status.success() && !t.contains("Verification f") { return Err("paused".into()); }
                }
                if *pid.lock().unwrap() == Some(0) { return Err("paused".into()); }
            }
        }
        let mut args = vec!["-y", "-v", "install", app, "--game-folder", folder_s.as_str(), "--skip-sdl"];
        // Réparation + mise à jour : un jeu « non reconnu » par l'anti-triche est remis à la dernière version.
        if repair { args.extend(["--repair", "--repair-and-update"]); }
        // Déjà installé : seulement la mise à jour, dans son dossier actuel.
        else if self.is_installed(app) { args.truncate(4); args.extend(["--update-only", "--skip-sdl"]); }
        let mut child = self.command(&args).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
        let stderr = child.stderr.take();
        let stdout = child.stdout.take();
        *pid.lock().unwrap() = child.id();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
        for s in [stderr.map(|e| Box::new(e) as Box<dyn tokio::io::AsyncRead + Unpin + Send>), stdout.map(|o| Box::new(o) as Box<dyn tokio::io::AsyncRead + Unpin + Send>)].into_iter().flatten() {
            let tx = tx.clone();
            // Lecture en octets : une ligne pas en UTF-8 (« ® » en cp1252) ne doit jamais couper la lecture,
            // sinon Legendary ne peut plus écrire et s'arrête (code 120).
            tokio::spawn(async move {
                let mut r = BufReader::new(s);
                let mut buf = Vec::new();
                loop {
                    buf.clear();
                    match r.read_until(b'\n', &mut buf).await {
                        Ok(0) => break,
                        Ok(_) => { for part in String::from_utf8_lossy(&buf).split('\r') { let l = part.trim_end(); if !l.is_empty() { let _ = tx.send(l.to_string()); } } }
                        Err(_) => { tokio::time::sleep(std::time::Duration::from_millis(50)).await; }
                    }
                }
            });
        }
        drop(tx);
        let mut p = Progress { total: disk_total, ..Default::default() };
        let mut error: Option<String> = None;
        let mut finished = false;
        let mut last_err: Option<String> = None;
        let mut from_lines = false;
        let mut last_size: (u64, std::time::Instant) = (dir_size(folder), std::time::Instant::now());
        let start_size = last_size.0;
        loop {
            let line = tokio::select! {
                l = rx.recv() => match l { Some(l) => l, None => break },
                _ = tokio::time::sleep(std::time::Duration::from_secs(2)) => {
                    if !from_lines {
                        let f = folder.to_path_buf();
                        let size = tokio::task::spawn_blocking(move || dir_size(&f)).await.unwrap_or(0);
                        let dt = last_size.1.elapsed().as_secs_f64().max(0.1);
                        let speed = size.saturating_sub(last_size.0) as f64 / dt;
                        p.speed = if p.speed > 0.0 { p.speed * 0.6 + speed * 0.4 } else { speed };
                        last_size = (size, std::time::Instant::now());
                        p.bytes = size;
                        p.total = disk_total;
                        p.pct = if disk_total > 0 { (size as f64 / disk_total as f64 * 100.0).min(99.5) } else { 0.0 };
                        if size > start_size { on_progress(p.clone()); }
                    }
                    continue;
                }
            };
            if let Some(f) = logf.as_mut() { let _ = writeln!(f, "{line}"); }
            let up = line.to_uppercase();
            if up.contains(": ERROR:") || up.contains(": CRITICAL:") || up.contains("! FAILURE") || up.contains("TRACEBACK") || (up.contains("ERROR") && !up.contains("DEBUG")) { last_err = Some(line.trim().to_string()); }
            if parse_line(&line, &mut p) { if line.contains("= Progress:") { from_lines = true; } if from_lines { on_progress(p.clone()); } }
            let low = line.to_lowercase();
            if low.contains("finished installation") { finished = true; }
            if low.contains("not enough available disk space") || low.contains("not enough space") { error = Some("space".into()); }
            if low.contains("game is already installed") || low.contains("up to date") { finished = true; }
            if (low.contains("could not find") || low.contains("does not own") || low.contains("not available")) && error.is_none() { error = Some("not_owned".into()); }
            if low.contains("only one instance of legendary") && error.is_none() { error = Some("busy".into()); }
            if (low.contains("connectionerror") || low.contains("max retries")) && error.is_none() { error = Some("network".into()); }
        }
        let status = child.wait().await.ok();
        *pid.lock().unwrap() = None;
        if finished || status.map(|s| s.success()).unwrap_or(false) { return Ok(()); }
        if let Some(f) = logf.as_mut() { let _ = writeln!(f, "=== fin : {:?}", status); }
        Err(error.or_else(|| last_err.map(|l| format!("other:{l}"))).unwrap_or_else(|| "stopped".into()))
    }

    /// Lance le jeu ; Legendary démarre le jeu puis se ferme. Tout est noté dans le journal ;
    /// en cas d'échec, renvoie la dernière ligne d'erreur de Legendary.
    pub async fn launch(&self, app: &str, log: &Path) -> Result<(), String> {
        use std::io::Write;
        if let Some(d) = log.parent() { let _ = std::fs::create_dir_all(d); }
        let mut logf = std::fs::OpenOptions::new().create(true).append(true).open(log).ok();
        if let Some(f) = logf.as_mut() { let _ = writeln!(f, "\n=== {} launch {app}", crate::model::now_iso()); }
        let mut c = self.command(&["launch", app, "--skip-version-check"]);
        c.kill_on_drop(false).stdout(Stdio::piped()).stderr(Stdio::piped());
        // Legendary rend la main dès que le jeu démarre ; s'il garde ses sorties ouvertes, on n'attend pas plus de 20 s.
        let child = c.spawn().map_err(|e| e.to_string())?;
        let out = tokio::time::timeout(std::time::Duration::from_secs(20), child.wait_with_output()).await;
        let out = match out { Ok(Ok(o)) => o, Ok(Err(e)) => return Err(e.to_string()), Err(_) => { if let Some(f) = logf.as_mut() { let _ = writeln!(f, "(jeu lancé, Legendary toujours ouvert après 20 s)"); } return Ok(()); } };
        let text = format!("{}\n{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        if let Some(f) = logf.as_mut() { let _ = writeln!(f, "{}\n=== fin : {:?}", text.trim(), out.status); }
        if out.status.success() { return Ok(()); }
        let last = text.lines().rev().find(|l| { let u = l.to_uppercase(); u.contains("ERROR") || u.contains("CRITICAL") || u.contains("FATAL") }).map(|l| l.rsplit("] ").next().unwrap_or(l).trim().to_string());
        Err(last.unwrap_or_else(|| format!("code {:?}", out.status.code())))
    }

    /// Prérequis d'un jeu installé (ex. Easy Anti-Cheat) : (exécutable, arguments) s'il faut l'installer.
    /// Version installée du jeu.
    pub fn version(&self, app: &str) -> Option<String> {
        let v: Value = serde_json::from_str(&std::fs::read_to_string(self.config.join("installed.json")).ok()?).ok()?;
        v.get(app)?.get("version")?.as_str().map(String::from)
    }

    pub fn prereq(&self, app: &str) -> Option<(PathBuf, String, Vec<String>)> {
        let v: Value = serde_json::from_str(&std::fs::read_to_string(self.config.join("installed.json")).ok()?).ok()?;
        let g = v.get(app)?;
        let pi = g.get("prereq_info")?;
        let path = pi.get("path")?.as_str()?;
        let dir = g.get("install_path")?.as_str()?;
        let ids: Vec<String> = pi.get("ids").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|i| i.as_str().map(String::from)).collect()).unwrap_or_default();
        Some((PathBuf::from(dir).join(path), pi.get("args").and_then(|x| x.as_str()).unwrap_or("").to_string(), ids))
    }

    /// Arrête un téléchargement (avec les processus qu'il a lancés). Il reprendra où il en était.
    pub fn stop(pid: u32) {
        if pid == 0 { return; }
        let mut c = std::process::Command::new("taskkill");
        c.args(["/PID", &pid.to_string(), "/T", "/F"]);
        #[cfg(windows)]
        { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
        let _ = c.status();
    }

    /// Fichier de reprise d'un téléchargement interrompu.
    pub fn resume_file(&self, app: &str) -> PathBuf { self.config.join("tmp").join(format!("{app}.resume")) }

    /// Désinstalle le jeu (fichiers supprimés).
    pub async fn uninstall(&self, app: &str) -> bool {
        let _g = self.lock.lock().await;
        self.command(&["-y", "uninstall", app]).output().await.map(|o| o.status.success()).unwrap_or(false)
    }

    /// Jeu déjà installé par le launcher Epic : on le confie à Pulse sans rien retélécharger.
    pub async fn import(&self, app: &str, path: &str) -> bool {
        let _g = self.lock.lock().await;
        self.command(&["-y", "import", app, path, "--skip-dlcs"]).output().await.map(|o| o.status.success()).unwrap_or(false)
    }
}

/// Code de connexion Epic dans le texte de la page JSON d'Epic (ou le code seul).
pub fn extract_code(text: &str) -> Option<String> {
    let re = regex::Regex::new(r"(?i)authorizationCode\W{1,6}([0-9a-f]{32})").ok()?;
    if let Some(c) = re.captures(text) { return Some(c[1].to_string()); }
    let t = text.trim().trim_matches('"');
    if t.len() == 32 && t.chars().all(|c| c.is_ascii_hexdigit()) { return Some(t.to_lowercase()); }
    None
}

/// Taille d'un dossier (tous les fichiers dedans).
pub fn dir_size(p: &Path) -> u64 {
    let Ok(rd) = std::fs::read_dir(p) else { return 0 };
    rd.flatten().map(|e| match e.file_type() { Ok(t) if t.is_dir() => dir_size(&e.path()), Ok(_) => e.metadata().map(|m| m.len()).unwrap_or(0), _ => 0 }).sum()
}

fn mib(s: &str) -> Option<u64> { s.trim().split_whitespace().next()?.parse::<f64>().ok().map(|v| (v * 1024.0 * 1024.0) as u64) }

/// Lit une ligne de Legendary ; renvoie true si l'avancement a changé.
pub fn parse_line(line: &str, p: &mut Progress) -> bool {
    if let Some(i) = line.find("Download size:") { if let Some(b) = mib(&line[i + 14..]) { p.total = b; return true; } }
    if let Some(i) = line.find("= Progress:") {
        let rest = &line[i + 11..];
        if let Some(pct) = rest.trim().split('%').next().and_then(|x| x.trim().parse::<f64>().ok()) { p.pct = pct; }
        if let Some(j) = rest.find("ETA:") { p.eta = Some(rest[j + 4..].trim().to_string()); }
        return true;
    }
    if let Some(i) = line.find("- Downloaded:") { if let Some(b) = mib(&line[i + 13..]) { p.bytes = b; return true; } }
    if let Some(i) = line.find("+ Download") {
        let rest = &line[i + 10..];
        let rest = rest.trim_start_matches(|c: char| c == '\t' || c == ' ' || c == '-');
        if let Some(v) = rest.split_whitespace().next().and_then(|x| x.parse::<f64>().ok()) { p.speed = v * 1024.0 * 1024.0; return true; }
    }
    false
}

fn images(meta: &Value) -> RemoteArt {
    let mut by = std::collections::HashMap::new();
    for k in meta.get("keyImages").and_then(|k| k.as_array()).cloned().unwrap_or_default() {
        if let (Some(t), Some(u)) = (k.get("type").and_then(|x| x.as_str()), k.get("url").and_then(|x| x.as_str())) { by.insert(t.to_string(), u.to_string()); }
    }
    let pick = |ks: &[&str]| ks.iter().find_map(|k| by.get(*k).cloned());
    RemoteArt { cover: pick(&["DieselGameBoxTall", "OfferImageTall"]), hero: pick(&["DieselGameBox", "OfferImageWide", "DieselStoreFrontWide"]), logo: pick(&["DieselGameBoxLogo"]) }
}

/// Jeu vraiment installé : son exécutable existe (une installation interrompue n'a pas encore ses binaires).
fn complete(x: &Value) -> bool {
    let (Some(dir), Some(exe)) = (x.get("install_path").and_then(|v| v.as_str()), x.get("executable").and_then(|v| v.as_str())) else { return true };
    if exe.is_empty() || !Path::new(dir).exists() { return Path::new(dir).exists(); }
    Path::new(dir).join(exe.trim_start_matches(['/', '\\'])).exists()
}

/// Installation déjà connue de Legendary mais incomplète : il faut la « réparer » (vérifier et compléter).
pub fn needs_repair(config: &Path, app: &str) -> bool {
    let Some(v) = std::fs::read_to_string(config.join("installed.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) else { return false };
    v.get(app).map(|x| !complete(x)).unwrap_or(false)
}

pub fn parse_games(owned: &[Value], installed: &[Value]) -> Vec<Game> {
    let inst: std::collections::HashMap<String, &Value> = installed.iter().filter_map(|i| Some((i.get("app_name")?.as_str()?.to_string(), i))).collect();
    let mut out = vec![];
    for g in owned {
        let Some(app) = g.get("app_name").and_then(|a| a.as_str()) else { continue };
        let meta = g.get("metadata").cloned().unwrap_or(Value::Null);
        if meta.get("mainGameItem").is_some() { continue; } // DLC
        let title = g.get("app_title").and_then(|t| t.as_str()).unwrap_or(app).to_string();
        let i = inst.get(app);
        out.push(Game {
            key: format!("epic:{app}"), platform: "epic".into(), store_id: app.to_string(), title: Some(title),
            catalog_item_id: meta.get("id").and_then(|x| x.as_str()).map(String::from),
            installed: i.map(|x| complete(x)).unwrap_or(false),
            install_dir: i.and_then(|x| x.get("install_path")).and_then(|p| p.as_str()).map(String::from),
            size_bytes: i.and_then(|x| x.get("install_size")).and_then(|s| s.as_u64()),
            launch: Some(Launch::new("legendary", app)),
            install: Some(Launch::new("legendary", app)),
            remote_art: Some(images(&meta)),
            ..Default::default()
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn code_epic() {
        let j = "{\n  \"warning\": \"x\",\n  \"redirectUrl\": \"https://localhost/launcher/authorized?code=0123456789abcdef0123456789abcdef\",\n  \"authorizationCode\": \"0123456789abcdef0123456789abcdef\",\n  \"exchangeCode\": null\n}";
        assert_eq!(extract_code(j).as_deref(), Some("0123456789abcdef0123456789abcdef"));
        assert_eq!(extract_code("0123456789abcdef0123456789abcdef").as_deref(), Some("0123456789abcdef0123456789abcdef"));
        assert_eq!(extract_code("bonjour"), None);
    }
    #[test]
    fn lignes_de_progression() {
        let mut p = Progress::default();
        assert!(parse_line("[cli] INFO: Download size: 2048.00 MiB (Compression savings: 10.0%)", &mut p));
        assert!(parse_line("[DLManager] INFO: = Progress: 12.34% (123/1000), Running for 00:00:10, ETA: 00:01:20", &mut p));
        assert!(parse_line("[DLManager] INFO:  - Downloaded: 256.50 MiB, Written: 300.00 MiB", &mut p));
        assert!(parse_line("[DLManager] INFO:  + Download\t- 10.00 MiB/s (raw) / 12.00 MiB/s (decompressed)", &mut p));
        assert_eq!(p.total, 2048 * 1024 * 1024);
        assert!((p.pct - 12.34).abs() < 0.01);
        assert_eq!(p.bytes, (256.5 * 1024.0 * 1024.0) as u64);
        assert_eq!(p.speed, 10.0 * 1024.0 * 1024.0);
        assert_eq!(p.eta.as_deref(), Some("00:01:20"));
    }
    #[test]
    fn jeux_possedes_et_installes() {
        let owned: Vec<Value> = serde_json::from_str(r#"[{"app_name":"Fortnite","app_title":"Fortnite","metadata":{"id":"4fe","keyImages":[{"type":"DieselGameBoxTall","url":"https://x/t.jpg"}]}},{"app_name":"Dlc1","app_title":"DLC","metadata":{"mainGameItem":{}}}]"#).unwrap();
        let installed: Vec<Value> = serde_json::from_str(r#"[{"app_name":"Fortnite","install_path":"D:\\Games\\Fortnite","install_size":30000000000}]"#).unwrap();
        let g = parse_games(&owned, &installed);
        assert_eq!(g.len(), 1);
        assert!(g[0].installed);
        assert_eq!(g[0].launch.as_ref().unwrap().kind, "legendary");
        assert_eq!(g[0].remote_art.as_ref().unwrap().cover.as_deref(), Some("https://x/t.jpg"));
    }
}
