//! Lancement et installation. Steam et Epic doivent tourner pour que leurs jeux démarrent (DRM) :
//! Pulse les démarre en arrière-plan sans fenêtre (Steam -silent, Epic silent=true) puis lance le jeu.
//! Les jeux GOG sont lancés directement par leur exécutable.
use crate::model::Game;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, RefreshKind, System, UpdateKind};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const DETACHED: u32 = 0x0000_0008 | 0x0000_0200; // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP

fn spawn_detached(exe: &Path, args: &[String], cwd: Option<&Path>) -> std::io::Result<()> {
    let mut c = Command::new(exe);
    c.args(args);
    if let Some(d) = cwd { c.current_dir(d); }
    #[cfg(windows)]
    c.creation_flags(DETACHED);
    c.spawn().map(|_| ())
}

pub fn processes() -> System {
    let mut s = System::new_with_specifics(RefreshKind::new().with_processes(ProcessRefreshKind::new().with_exe(UpdateKind::Always)));
    s.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::new().with_exe(UpdateKind::Always));
    s
}

/// Octets écrits sur le disque par certains programmes depuis la dernière mesure (≈ vitesse de téléchargement).
pub struct IoMeter { sys: System }
impl IoMeter {
    pub fn new() -> Self { IoMeter { sys: System::new() } }
    pub fn written(&mut self, images: &[&str]) -> u64 {
        self.sys.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::new().with_disk_usage());
        self.sys.processes().values().filter(|p| { let n = p.name().to_string_lossy().to_lowercase(); images.iter().any(|i| n == *i) }).map(|p| p.disk_usage().written_bytes).sum()
    }
}
impl Default for IoMeter { fn default() -> Self { Self::new() } }

/// Liste des programmes ouverts, sans leur chemin (plus rapide).
pub fn processes_light() -> System {
    let mut s = System::new();
    s.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::new());
    s
}

/// Octets écrits sur le disque depuis son démarrage par un programme (pid, total). Lecture « limitée » seulement.
/// Sert à suivre un téléchargement du client Steam, qui n'écrit sa progression dans ses fichiers que rarement.
#[cfg(windows)]
pub fn io_written(image: &str) -> Option<(u32, u64)> {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{GetProcessIoCounters, OpenProcess, IO_COUNTERS, PROCESS_QUERY_LIMITED_INFORMATION};
    let image = image.to_lowercase();
    let s = processes_light();
    let (pid, _) = s.processes().iter().find(|(_, p)| p.name().to_string_lossy().to_lowercase() == image)?;
    let pid = pid.as_u32();
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() { return None; }
        let mut io: IO_COUNTERS = std::mem::zeroed();
        let ok = GetProcessIoCounters(h, &mut io) != 0;
        CloseHandle(h);
        if ok { Some((pid, io.WriteTransferCount)) } else { None }
    }
}
#[cfg(not(windows))]
pub fn io_written(_image: &str) -> Option<(u32, u64)> { None }

pub fn is_running(image: &str) -> bool {
    let s = processes_light();
    let image = image.to_lowercase();
    s.processes().values().any(|p| p.name().to_string_lossy().to_lowercase() == image)
}

/// Un programme du dossier du jeu est-il ouvert ?
/// Lecture minimale (nom du fichier seulement, droit « limité ») : rien que les anti-triche (Easy Anti-Cheat…)
/// puissent prendre pour une intrusion dans le jeu.
pub fn running_in(dir: &str) -> bool {
    let d = dir.to_lowercase().replace('/', "\\");
    let d = if d.ends_with('\\') { d } else { format!("{d}\\") };
    exe_paths().iter().any(|e| e.to_lowercase().replace('/', "\\").starts_with(&d))
}

/// Le JEU lui-même tourne (pas son lanceur, l'anti-triche ou le rapport de plantage).
pub fn game_running_in(dir: &str) -> bool {
    let d = dir.to_lowercase().replace('/', "\\");
    let d = if d.ends_with('\\') { d } else { format!("{d}\\") };
    exe_paths().iter().map(|e| e.to_lowercase().replace('/', "\\")).filter(|e| e.starts_with(&d)).any(|e| {
        let name = e.rsplit('\\').next().unwrap_or("").to_string();
        !["launcher", "easyanticheat", "start_protected", "crash", "eac", "setup", "redist", "unins", "updater", "helper"].iter().any(|x| name.contains(x))
    })
}

/// Ferme les programmes du jeu (fenêtres fermées proprement, puis arrêt si besoin).
#[cfg(windows)]
pub fn stop_in(dir: &str) {
    use windows_sys::Win32::Foundation::{CloseHandle, BOOL, HWND, LPARAM, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, TerminateProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowThreadProcessId, PostMessageW, WM_CLOSE};
    let d = dir.to_lowercase().replace('/', "\\");
    let d = if d.ends_with('\\') { d } else { format!("{d}\\") };
    // Jamais un dossier trop large (racine d'un disque, « Program Files »…) : seulement le dossier d'un jeu.
    if !safe_game_dir(&d) { return; }
    let me = std::process::id();
    let mut pids: Vec<u32> = vec![];
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE { return; }
        let mut pe: PROCESSENTRY32W = std::mem::zeroed();
        pe.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut ok = Process32FirstW(snap, &mut pe) != 0;
        while ok {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pe.th32ProcessID);
            if !h.is_null() {
                let mut buf = [0u16; 1024];
                let mut len = buf.len() as u32;
                if QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len) != 0 && String::from_utf16_lossy(&buf[..len as usize]).to_lowercase().replace('/', "\\").starts_with(&d) && pe.th32ProcessID != me { pids.push(pe.th32ProcessID); }
                CloseHandle(h);
            }
            ok = Process32NextW(snap, &mut pe) != 0;
        }
        CloseHandle(snap);
        unsafe extern "system" fn each(h: HWND, l: LPARAM) -> BOOL {
            let pids = &*(l as *const Vec<u32>);
            let mut pid = 0u32;
            GetWindowThreadProcessId(h, &mut pid);
            if pids.contains(&pid) { PostMessageW(h, WM_CLOSE, 0, 0); }
            1
        }
        EnumWindows(Some(each), &pids as *const Vec<u32> as LPARAM);
    }
    std::thread::sleep(Duration::from_secs(4));
    unsafe {
        for pid in pids {
            let h = OpenProcess(PROCESS_TERMINATE, 0, pid);
            if !h.is_null() { TerminateProcess(h, 0); CloseHandle(h); }
        }
    }
}
#[cfg(not(windows))]
pub fn stop_in(_dir: &str) {}

/// Dossier assez précis pour ne contenir qu'un jeu : au moins deux niveaux sous la racine du disque,
/// et pas un dossier système.
pub fn safe_game_dir(d: &str) -> bool {
    let d = d.to_lowercase().replace('/', "\\");
    let parts: Vec<&str> = d.trim_end_matches('\\').split('\\').filter(|x| !x.is_empty()).collect();
    if parts.len() < 3 { return false; }
    let sys = ["windows", "program files", "program files (x86)", "programdata", "users"];
    !(parts.len() == 3 && sys.contains(&parts[1]) && !["common", "games"].contains(&parts[2])) && !(parts.len() >= 2 && parts[1] == "windows")
}

#[cfg(test)]
mod safe_tests {
    #[test]
    fn dossiers_de_jeux_seulement() {
        assert!(!super::safe_game_dir("C:\\"));
        assert!(!super::safe_game_dir("C:\\Games"));
        assert!(!super::safe_game_dir("C:\\Program Files\\Epic Games"));
        assert!(!super::safe_game_dir("C:\\Windows\\System32"));
        assert!(super::safe_game_dir("D:\\Pulse Games\\Rocket League"));
        assert!(super::safe_game_dir("C:\\Program Files\\Epic Games\\rocketleague\\"));
        assert!(super::safe_game_dir("C:\\Program Files (x86)\\Steam\\steamapps\\common\\Hades"));
    }
}

#[cfg(windows)]
fn exe_paths() -> Vec<String> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION};
    let mut out = vec![];
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE { return out; }
        let mut pe: PROCESSENTRY32W = std::mem::zeroed();
        pe.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut ok = Process32FirstW(snap, &mut pe) != 0;
        while ok {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pe.th32ProcessID);
            if !h.is_null() {
                let mut buf = [0u16; 1024];
                let mut len = buf.len() as u32;
                if QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len) != 0 { out.push(String::from_utf16_lossy(&buf[..len as usize])); }
                CloseHandle(h);
            }
            ok = Process32NextW(snap, &mut pe) != 0;
        }
        CloseHandle(snap);
    }
    out
}
#[cfg(not(windows))]
fn exe_paths() -> Vec<String> { processes().processes().values().filter_map(|p| p.exe().map(|e| e.to_string_lossy().into_owned())).collect() }

pub async fn ensure_steam_silent(steam: Option<&Path>) {
    if is_running("steam.exe") { return; }
    let Some(exe) = steam.map(|s| s.join("steam.exe")).filter(|e| e.exists()) else { return };
    let _ = spawn_detached(&exe, &["-silent".into()], None);
    for _ in 0..40 { tokio::time::sleep(Duration::from_millis(500)).await; if is_running("steam.exe") { break; } }
    tokio::time::sleep(Duration::from_millis(3500)).await; // laisse Steam se connecter
}

/// Redémarre Steam en arrière-plan (sans fenêtre) pour qu'il prenne en compte un nouveau jeu à télécharger.
/// Steam ouvert par Pulse (lancement d'un jeu, téléchargement…) : seules ces fenêtres-là sont cachées.
/// Si c'est toi qui ouvres Steam, Pulse n'y touche pas.
static STEAM_BY_PULSE: std::sync::Mutex<Option<std::time::Instant>> = std::sync::Mutex::new(None);
pub fn clear_steam_mark() { *STEAM_BY_PULSE.lock().unwrap() = None; }
pub fn mark_steam_by_pulse() { *STEAM_BY_PULSE.lock().unwrap() = Some(std::time::Instant::now()); }
pub fn steam_by_pulse_recently() -> bool { STEAM_BY_PULSE.lock().unwrap().map(|t| t.elapsed().as_secs() < 90).unwrap_or(false) }

pub async fn restart_steam_silent(steam: Option<&Path>) {
    mark_steam_by_pulse();
    let Some(exe) = steam.map(|s| s.join("steam.exe")).filter(|e| e.exists()) else { return };
    if is_running("steam.exe") {
        let _ = spawn_detached(&exe, &["-shutdown".into()], None);
        for _ in 0..60 { tokio::time::sleep(Duration::from_millis(500)).await; if !is_running("steam.exe") { break; } }
        tokio::time::sleep(Duration::from_millis(1500)).await;
    }
    let _ = spawn_detached(&exe, &["-silent".into()], None);
}

/// Met en pause (ou relance) un programme en gelant ses fils d'exécution : sert à mettre en pause
/// le téléchargement de Steam, qui n'a pas de commande pour ça.
#[cfg(windows)]
pub fn set_suspended(image: &str, suspend: bool) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD, THREADENTRY32};
    use windows_sys::Win32::System::Threading::{OpenThread, ResumeThread, SuspendThread, THREAD_SUSPEND_RESUME};
    let image = image.to_lowercase();
    let pids: Vec<u32> = processes_light().processes().iter().filter(|(_, p)| p.name().to_string_lossy().to_lowercase() == image).map(|(pid, _)| pid.as_u32()).collect();
    if pids.is_empty() { return false; }
    let mut count = 0;
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
        if snap == INVALID_HANDLE_VALUE { return false; }
        let mut te: THREADENTRY32 = std::mem::zeroed();
        te.dwSize = std::mem::size_of::<THREADENTRY32>() as u32;
        let mut ok = Thread32First(snap, &mut te) != 0;
        while ok {
            if pids.contains(&te.th32OwnerProcessID) {
                let h = OpenThread(THREAD_SUSPEND_RESUME, 0, te.th32ThreadID);
                if !h.is_null() {
                    // Reprise complète : un programme gelé deux fois (double pause) ne doit jamais rester bloqué.
                    if suspend { SuspendThread(h); } else { for _ in 0..32 { if ResumeThread(h) <= 1 { break; } } }
                    CloseHandle(h);
                    count += 1;
                }
            }
            ok = Thread32Next(snap, &mut te) != 0;
        }
        CloseHandle(snap);
    }
    count > 0
}

#[cfg(not(windows))]
pub fn set_suspended(_image: &str, _suspend: bool) -> bool { false }

/// Désinstalle un jeu Steam sans ouvrir Steam : Steam fermé, manifest et dossier du jeu supprimés, Steam relancé caché.
pub async fn uninstall_steam_game(steam: &Path, app_id: &str) -> bool {
    let exe = steam.join("steam.exe");
    if is_running("steam.exe") && exe.exists() {
        let _ = spawn_detached(&exe, &["-shutdown".into()], None);
        for _ in 0..60 { tokio::time::sleep(Duration::from_millis(500)).await; if !is_running("steam.exe") { break; } }
        tokio::time::sleep(Duration::from_millis(1000)).await;
    }
    let mut removed = false;
    for lib in crate::stores::steam::library_paths(steam) {
        let apps = lib.join("steamapps");
        let manifest = apps.join(format!("appmanifest_{app_id}.acf"));
        let Ok(text) = std::fs::read_to_string(&manifest) else { continue };
        let root = crate::vdf::parse(&text);
        if let Some(dir) = root.get("AppState").and_then(|s| s.str("installdir")).filter(|d| !d.is_empty() && !d.contains("..") && std::path::Path::new(d).components().count() == 1) {
            let _ = std::fs::remove_dir_all(apps.join("common").join(dir));
        }
        let _ = std::fs::remove_dir_all(apps.join("downloading").join(app_id));
        removed = std::fs::remove_file(&manifest).is_ok() || removed;
    }
    if exe.exists() { let _ = spawn_detached(&exe, &["-silent".into()], None); }
    removed
}

/// Arrête un téléchargement Steam : Steam est fermé, le jeu en cours de téléchargement retiré
/// (manifest, dossier downloading et dossier du jeu s'il n'était pas installé), puis Steam relancé en silencieux.
pub async fn cancel_steam_download(steam: &Path, app_id: &str) -> bool {
    set_suspended("steam.exe", false);
    let exe = steam.join("steam.exe");
    if is_running("steam.exe") && exe.exists() {
        let _ = spawn_detached(&exe, &["-shutdown".into()], None);
        for _ in 0..60 { tokio::time::sleep(Duration::from_millis(500)).await; if !is_running("steam.exe") { break; } }
        tokio::time::sleep(Duration::from_millis(1000)).await;
    }
    let mut removed = false;
    for lib in crate::stores::steam::library_paths(steam) {
        let apps = lib.join("steamapps");
        let manifest = apps.join(format!("appmanifest_{app_id}.acf"));
        let Ok(text) = std::fs::read_to_string(&manifest) else { continue };
        let root = crate::vdf::parse(&text);
        let st = root.get("AppState");
        let flags: u64 = st.and_then(|s| s.str("StateFlags")).and_then(|s| s.parse().ok()).unwrap_or(0);
        let fully = flags & 4 != 0 && st.and_then(|s| s.str("SizeOnDisk")).map(|s| s != "0").unwrap_or(false) && st.and_then(|s| s.str("buildid")).map(|s| s != "0").unwrap_or(false);
        let _ = std::fs::remove_dir_all(apps.join("downloading").join(app_id));
        if !fully {
            let _ = std::fs::remove_file(&manifest);
            if let Some(dir) = st.and_then(|s| s.str("installdir")).filter(|d| !d.is_empty() && !d.contains("..") && std::path::Path::new(d).components().count() == 1) {
                let _ = std::fs::remove_dir_all(apps.join("common").join(dir));
            }
        }
        removed = true;
    }
    if exe.exists() { let _ = spawn_detached(&exe, &["-silent".into()], None); }
    removed
}

/// Espace libre et total du disque qui contient ce dossier.
pub fn disk_free(p: &Path) -> (u64, u64) {
    let disks = sysinfo::Disks::new_with_refreshed_list();
    disks.list().iter().filter(|d| p.starts_with(d.mount_point())).max_by_key(|d| d.mount_point().as_os_str().len()).map(|d| (d.available_space(), d.total_space())).unwrap_or((0, 0))
}

/// Bibliothèques Steam avec l'espace libre de leur disque.
pub fn steam_libraries(steam: &Path) -> Vec<(PathBuf, u64, u64)> {
    let disks = sysinfo::Disks::new_with_refreshed_list();
    crate::stores::steam::library_paths(steam).into_iter().filter(|p| p.exists()).map(|p| {
        let d = disks.list().iter().filter(|d| p.starts_with(d.mount_point())).max_by_key(|d| d.mount_point().as_os_str().len());
        let (free, total) = d.map(|d| (d.available_space(), d.total_space())).unwrap_or((0, 0));
        (p, free, total)
    }).collect()
}

pub async fn ensure_epic_silent() {
    if is_running("EpicGamesLauncher.exe") { return; }
    let candidates = [r"C:\Program Files (x86)\Epic Games\Launcher\Portal\Binaries\Win64\EpicGamesLauncher.exe", r"C:\Program Files\Epic Games\Launcher\Portal\Binaries\Win64\EpicGamesLauncher.exe"];
    let Some(exe) = candidates.iter().map(PathBuf::from).find(|p| p.exists()) else { return };
    let _ = spawn_detached(&exe, &["-silent".into()], None);
    for _ in 0..30 { tokio::time::sleep(Duration::from_millis(500)).await; if is_running("EpicGamesLauncher.exe") { break; } }
    tokio::time::sleep(Duration::from_millis(2500)).await;
}

/// Plus gros .exe d'un dossier (hors installateurs) : pour les jeux déclarés sans exécutable.
pub fn biggest_exe(dir: &Path) -> Option<PathBuf> {
    let skip_dir = regex::Regex::new(r"(?i)^(redist|_commonredist|directx|vcredist|__installer|support)$").unwrap();
    let skip_exe = regex::Regex::new(r"(?i)(unins|setup|install|crash|report|redist|helper|launcherpatcher)").unwrap();
    let mut best: Option<(u64, PathBuf)> = None;
    fn walk(d: &Path, lvl: u8, sd: &regex::Regex, se: &regex::Regex, best: &mut Option<(u64, PathBuf)>) {
        let Ok(rd) = std::fs::read_dir(d) else { return };
        for e in rd.flatten() {
            let p = e.path();
            let name = e.file_name().to_string_lossy().into_owned();
            if p.is_dir() { if lvl < 2 && !sd.is_match(&name) { walk(&p, lvl + 1, sd, se, best); } continue; }
            if !name.to_lowercase().ends_with(".exe") || se.is_match(&name) { continue; }
            let size = e.metadata().map(|m| m.len()).unwrap_or(0);
            if best.as_ref().map(|(s, _)| size > *s).unwrap_or(true) { *best = Some((size, p)); }
        }
    }
    walk(dir, 0, &skip_dir, &skip_exe, &mut best);
    best.map(|(_, p)| p)
}

pub type StateCb = Arc<dyn Fn(&str, &str) + Send + Sync>;
pub type SessionCb = Arc<dyn Fn(&str, u64) + Send + Sync>;

pub struct Runner { pub on_state: StateCb, pub on_session: SessionCb, sessions: Mutex<HashSet<String>>, ended: Mutex<HashSet<String>> }

impl Runner {
    pub fn new(on_state: StateCb, on_session: SessionCb) -> Arc<Self> { Arc::new(Runner { on_state, on_session, sessions: Mutex::new(HashSet::new()), ended: Mutex::new(HashSet::new()) }) }

    pub async fn launch(self: &Arc<Self>, g: &Game, steam: Option<&Path>) -> Result<(), String> {
        let l = g.launch.clone().ok_or_else(|| "Ce jeu ne peut pas être lancé depuis Pulse.".to_string())?;
        (self.on_state)(&g.key, "launching");
        match l.kind.as_str() {
            "steam" => { ensure_steam_silent(steam).await; open::that_detached(&l.target).map_err(|e| e.to_string())?; }
            "epic" => { ensure_epic_silent().await; open::that_detached(&l.target).map_err(|e| e.to_string())?; }
            "uri" => { open::that_detached(&l.target).map_err(|e| e.to_string())?; }
            _ => {
                let exe = if l.kind == "exe" { Some(PathBuf::from(&l.target)) } else { biggest_exe(Path::new(&l.target)) };
                let exe = exe.filter(|e| e.exists()).ok_or_else(|| "Jeu introuvable sur le disque : réinstalle-le.".to_string())?;
                let cwd = l.cwd.map(PathBuf::from).or_else(|| exe.parent().map(|p| p.to_path_buf()));
                spawn_detached(&exe, &l.args, cwd.as_deref()).map_err(|e| e.to_string())?;
            }
        }
        self.track(g.clone());
        Ok(())
    }

    pub async fn install(&self, g: &Game, steam: Option<&Path>) -> Result<(), String> {
        let i = g.install.clone().ok_or_else(|| "Ce jeu s'installe depuis son launcher.".to_string())?;
        if i.kind == "steam" { ensure_steam_silent(steam).await; }
        if i.kind == "epic" { ensure_epic_silent().await; }
        open::that_detached(&i.target).map_err(|e| e.to_string())
    }

    /// Le jeu tourne quand un programme de son dossier est ouvert ; le temps est compté jusqu'à sa fermeture.
    pub fn playing(&self, key: &str) -> bool { self.sessions.lock().unwrap().contains(key) }
    pub fn any_running(&self) -> bool { !self.sessions.lock().unwrap().is_empty() }
    /// Le suivi de ce jeu s'arrête (bouton « Arrêter » de Pulse).
    pub fn forget(&self, key: &str) -> bool { self.sessions.lock().unwrap().remove(key) }

    /// Termine le suivi des jeux d'une famille (« roblox: ») en gardant le temps déjà joué : on vient d'en lancer un autre.
    pub fn finish(&self, prefix: &str) {
        let keys: Vec<String> = self.sessions.lock().unwrap().iter().filter(|k| k.starts_with(prefix)).cloned().collect();
        self.ended.lock().unwrap().extend(keys);
    }

    pub fn track(self: &Arc<Self>, g: Game) {
        let me = self.clone();
        let Some(dir) = g.install_dir.clone() else {
            tokio::spawn(async move { tokio::time::sleep(Duration::from_secs(15)).await; (me.on_state)(&g.key, "idle"); });
            return;
        };
        if !me.sessions.lock().unwrap().insert(g.key.clone()) { (me.on_state)(&g.key, "running"); return; }
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(4)).await;
            let mut start: Option<Instant> = None;
            let mut tries = 0;
            let mut gone = 0;
            loop {
                let d = dir.clone();
                // Arrêté depuis Pulse : fin du suivi.
                if !me.sessions.lock().unwrap().contains(&g.key) { return; }
                if me.ended.lock().unwrap().remove(&g.key) {
                    if let Some(s) = start { (me.on_session)(&g.key, ((s.elapsed().as_secs() + 30) / 60).max(1)); }
                    break;
                }
                let running = tokio::task::spawn_blocking(move || game_running_in(&d)).await.unwrap_or(false);
                match (start, running) {
                    (None, true) => { start = Some(Instant::now()); (me.on_state)(&g.key, "running"); }
                    (None, false) => {
                        tries += 1;
                        // Rien n'a démarré au bout de 2 minutes : le lancement a échoué.
                        // (mise à jour de Steam avant le jeu, anti-triche, shaders… : jusqu'à 6 min)
                        if tries > 40 { me.sessions.lock().unwrap().remove(&g.key); (me.on_state)(&g.key, "failed"); return; }
                    }
                    // Fermé pour de vrai (deux relevés de suite : un relais de l'anti-triche ne coupe pas la session).
                    (Some(s), false) => { gone += 1; if gone >= 2 { (me.on_session)(&g.key, ((s.elapsed().as_secs() + 30) / 60).max(1)); break; } }
                    (Some(_), true) => { gone = 0; }
                }
                tokio::time::sleep(Duration::from_secs(3)).await;
            }
            me.sessions.lock().unwrap().remove(&g.key);
            (me.on_state)(&g.key, "idle");
        });
    }
}
