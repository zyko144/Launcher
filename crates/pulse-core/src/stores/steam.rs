//! Steam : jeux installés (libraryfolders.vdf + appmanifest_*.acf) et jeux déjà lancés
//! (userdata/*/config/localconfig.vdf). Les fichiers de Steam sont seulement lus.
use crate::model::{unix_to_iso, Game, Launch};
use crate::{registry, vdf};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

const NOT_GAMES: &[&str] = &["228980", "1070560", "1391110", "1628350", "1493710", "1826330", "250820", "1007"];

pub fn find_steam_path(over: Option<&Path>) -> Option<PathBuf> {
    if let Some(p) = over { return Some(p.to_path_buf()); }
    if let Some(p) = registry::value("HKCU", r"Software\Valve\Steam", "SteamPath") {
        let pb = PathBuf::from(p.replace('/', "\\"));
        if pb.exists() { return Some(pb); }
    }
    [r"C:\Program Files (x86)\Steam", r"C:\Program Files\Steam"].iter().map(PathBuf::from).find(|p| p.exists())
}

pub fn library_paths(steam: &Path) -> Vec<PathBuf> {
    let mut paths = vec![steam.to_path_buf()];
    if let Ok(text) = fs::read_to_string(steam.join("steamapps").join("libraryfolders.vdf")) {
        let root = vdf::parse(&text);
        if let Some(libs) = root.get("libraryfolders") {
            for (_, lib) in libs.entries() {
                if let Some(p) = lib.str("path") { paths.push(PathBuf::from(p.replace("\\\\", "\\"))); }
            }
        }
    }
    let mut seen = HashSet::new();
    paths.retain(|p| seen.insert(p.to_string_lossy().to_lowercase()));
    paths
}

fn launch(id: &str) -> (Option<Launch>, Option<Launch>) {
    (Some(Launch::new("steam", format!("steam://rungameid/{id}"))), Some(Launch::new("steam", format!("steam://install/{id}"))))
}

pub fn read_manifest(file: &Path, steamapps: &Path) -> Option<Game> {
    let text = fs::read_to_string(file).ok()?;
    let root = vdf::parse(&text);
    let st = root.get("AppState")?;
    let id = st.str("appid")?.to_string();
    let name = st.str("name")?.to_string();
    if NOT_GAMES.contains(&id.as_str()) { return None; }
    let low = name.to_lowercase();
    if low.starts_with("proton") || low.starts_with("steamworks") || low.starts_with("steam linux runtime") { return None; }
    let flags: u64 = st.str("StateFlags").and_then(|s| s.parse().ok()).unwrap_or(0);
    let last: i64 = st.str("LastPlayed").and_then(|s| s.parse().ok()).unwrap_or(0);
    let size: u64 = st.str("SizeOnDisk").and_then(|s| s.parse().ok()).unwrap_or(0);
    let (l, i) = launch(&id);
    Some(Game {
        key: format!("steam:{id}"),
        platform: "steam".into(),
        store_id: id,
        title: Some(name),
        installed: flags & 4 != 0,
        installing: flags & 4 == 0 && flags != 0,
        install_dir: st.str("installdir").map(|d| steamapps.join("common").join(d).to_string_lossy().into_owned()),
        owner: st.str("LastOwner").filter(|o| o.len() == 17).map(String::from),
        update: flags & 4 != 0 && flags & 2 != 0,
        size_bytes: if size > 0 { Some(size) } else { None },
        last_played_store: unix_to_iso(last),
        launch: l,
        install: i,
        ..Default::default()
    })
}

/// Jeux déjà lancés par les comptes donnés (dossiers userdata/<AccountID>), même désinstallés.
pub fn played(steam: &Path, accounts: &[String]) -> BTreeMap<String, (i64, u64)> {
    let mut ids: BTreeMap<String, (i64, u64)> = BTreeMap::new();
    let Ok(users) = fs::read_dir(steam.join("userdata")) else { return ids };
    for u in users.flatten() {
        if !accounts.iter().any(|a| a == "*" || *a == u.file_name().to_string_lossy()) { continue; }
        let Ok(text) = fs::read_to_string(u.path().join("config").join("localconfig.vdf")) else { continue };
        let root = vdf::parse(&text);
        let Some(apps) = root.path(&["UserLocalConfigStore", "Software", "Valve", "Steam", "apps"]) else { continue };
        for (id, info) in apps.entries() {
            if !id.chars().all(|c| c.is_ascii_digit()) || NOT_GAMES.contains(&id.as_str()) { continue; }
            let lp: i64 = info.str("LastPlayed").and_then(|s| s.parse().ok()).unwrap_or(0);
            let pt: u64 = info.str("Playtime").and_then(|s| s.parse().ok()).unwrap_or(0);
            if lp <= 0 && pt == 0 { continue; }
            let e = ids.entry(id.clone()).or_insert((0, 0));
            e.0 = e.0.max(lp);
            e.1 = e.1.max(pt);
        }
    }
    ids
}

pub struct SteamScan { pub available: bool, pub games: Vec<Game>, pub steam_path: Option<PathBuf> }

/// accounts : dossiers userdata des comptes reliés (vide = le dernier compte connecté sur ce PC).
pub fn scan(over: Option<&Path>, accounts: &[String], extra_libraries: &[PathBuf]) -> SteamScan {
    let Some(steam) = find_steam_path(over) else { return SteamScan { available: false, games: vec![], steam_path: None } };
    if !steam.join("steamapps").exists() { return SteamScan { available: false, games: vec![], steam_path: None }; }
    let mut games: BTreeMap<String, Game> = BTreeMap::new();
    let mut libs = library_paths(&steam);
    for e in extra_libraries { if !libs.iter().any(|l| l.to_string_lossy().eq_ignore_ascii_case(&e.to_string_lossy())) { libs.push(e.clone()); } }
    for lib in libs {
        let steamapps = lib.join("steamapps");
        let Ok(rd) = fs::read_dir(&steamapps) else { continue };
        for f in rd.flatten() {
            let name = f.file_name().to_string_lossy().to_lowercase();
            if !(name.starts_with("appmanifest_") && name.ends_with(".acf")) { continue; }
            if let Some(g) = read_manifest(&f.path(), &steamapps) { games.insert(g.store_id.clone(), g); }
        }
    }
    // Le premier compte est le principal : ses heures sont les seules affichées.
    // Les autres comptes ajoutent leurs jeux (jouables) sans compter leurs heures.
    let accounts: Vec<String> = if accounts.is_empty() {
        let local: Vec<String> = crate::stores::steam_account::local_accounts(Some(&steam)).into_iter().take(1).filter_map(|a| crate::stores::steam_account::account_id(&a.steam_id)).collect();
        if !local.is_empty() { local } else {
            // Pas de liste des comptes : le seul dossier de compte présent.
            let dirs: Vec<String> = fs::read_dir(steam.join("userdata")).map(|r| r.flatten().map(|d| d.file_name().to_string_lossy().into_owned()).filter(|n| n != "0" && n.chars().all(|c| c.is_ascii_digit())).collect()).unwrap_or_default();
            if dirs.len() == 1 { dirs } else { vec![] }
        }
    } else { accounts.to_vec() };
    for (n, acc) in accounts.iter().enumerate() {
        let primary = n == 0;
        let owner = acc.parse::<u64>().ok().map(|v| (v + 76561197960265728).to_string());
        for (id, (lp, pt)) in played(&steam, std::slice::from_ref(acc)) {
            if let Some(g) = games.get_mut(&id) {
                if primary { g.playtime_store_minutes = pt; if lp > 0 { g.last_played_store = unix_to_iso(lp); } }
                continue;
            }
            let (l, i) = launch(&id);
            games.insert(id.clone(), Game {
                key: format!("steam:{id}"), platform: "steam".into(), store_id: id, title: None, needs_title: true, installed: false,
                playtime_store_minutes: if primary { pt } else { 0 }, last_played_store: if primary { unix_to_iso(lp) } else { None },
                owner: if primary { None } else { owner.clone() }, launch: l, install: i, ..Default::default()
            });
        }
    }
    SteamScan { available: true, games: games.into_values().collect(), steam_path: Some(steam) }
}

/// Progression d'une installation lue dans appmanifest_<id>.acf : (terminé, octets reçus, octets à recevoir).
/// Téléchargement en cours pour ce jeu au lancement (mise à jour ou addons Workshop) : (addons ?, octets à écrire).
pub fn launch_download(steam: &Path, app_id: &str) -> Option<(bool, u64)> {
    use std::io::{Read, Seek, SeekFrom};
    if active_download(steam).as_deref() != Some(app_id) { return None; }
    let mut f = fs::File::open(steam.join("logs").join("content_log.txt")).ok()?;
    let len = f.metadata().ok()?.len();
    let _ = f.seek(SeekFrom::Start(len.saturating_sub(96 * 1024)));
    let mut buf = Vec::new();
    f.read_to_end(&mut buf).ok()?;
    let text = String::from_utf8_lossy(&buf);
    let tag = format!("AppID {app_id} ");
    let mut workshop = false;
    let mut stage = 0u64;
    for line in text.lines().filter(|l| l.contains(&tag)) {
        if line.contains("Workshop update changed") { workshop = true; }
        else if line.contains(" App update changed") { workshop = false; }
        if let Some(st) = line.split("stage ").nth(1) { stage = st.split('/').nth(1).and_then(|x| x.trim().split(|c: char| !c.is_ascii_digit()).next()).and_then(|x| x.parse().ok()).unwrap_or(stage); }
    }
    Some((workshop, stage))
}

/// Jeu que le client Steam télécharge en ce moment (lu dans son journal content_log), s'il y en a un.
pub fn active_download(steam: &Path) -> Option<String> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = fs::File::open(steam.join("logs").join("content_log.txt")).ok()?;
    let len = f.metadata().ok()?.len();
    let _ = f.seek(SeekFrom::Start(len.saturating_sub(96 * 1024)));
    let mut buf = Vec::new();
    f.read_to_end(&mut buf).ok()?;
    let text = String::from_utf8_lossy(&buf);
    let mut active: Option<String> = None;
    for line in text.lines() {
        let Some(rest) = line.split("AppID ").nth(1) else { continue };
        let id: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
        if id.is_empty() { continue; }
        if let Some(state) = rest.split("App update changed : ").nth(1).or_else(|| rest.split("Workshop update changed : ").nth(1)) {
            if state.contains("Downloading") || state.contains("Staging") || state.contains("Preallocating") || state.contains("Reconfiguring") || state.contains("Verifying") { active = Some(id); }
            else if state.trim().starts_with("None") && active.as_deref() == Some(id.as_str()) { active = None; }
        }
    }
    active
}

/// (installé, téléchargé, à télécharger, à écrire sur le disque, écrit) d'après le manifest de Steam.
pub fn install_state(steam: &Path, app_id: &str) -> Option<(bool, u64, u64, u64, u64)> {
    for lib in library_paths(steam) {
        let f = lib.join("steamapps").join(format!("appmanifest_{app_id}.acf"));
        let Ok(text) = fs::read_to_string(&f) else { continue };
        let root = vdf::parse(&text);
        let st = root.get("AppState")?;
        let flags: u64 = st.str("StateFlags").and_then(|s| s.parse().ok()).unwrap_or(0);
        let done: u64 = st.str("BytesDownloaded").and_then(|s| s.parse().ok()).unwrap_or(0);
        let total: u64 = st.str("BytesToDownload").and_then(|s| s.parse().ok()).unwrap_or(0);
        let stage: u64 = st.str("BytesToStage").and_then(|s| s.parse().ok()).unwrap_or(0);
        let staged: u64 = st.str("BytesStaged").and_then(|s| s.parse().ok()).unwrap_or(0);
        return Some((flags & 4 != 0 && flags & 1024 == 0, done, total, stage, staged));
    }
    None
}

/// Dossier de jeu propre (sans caractères interdits par Windows).
pub fn folder_name(title: &str) -> String {
    let s: String = title.chars().filter(|c| !matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' | '™' | '®' | '©')).collect();
    let s = s.trim().trim_end_matches('.').to_string();
    if s.is_empty() { "Game".into() } else { s }
}

/// Installation sans fenêtre : on écrit nous-mêmes le manifest « à télécharger » (StateFlags 1026) dans la
/// bibliothèque choisie. Au prochain démarrage, Steam le voit et télécharge le jeu tout seul, sans rien afficher.
pub fn write_install_manifest(library: &Path, app_id: &str, title: &str, owner: Option<&str>) -> std::io::Result<PathBuf> {
    let steamapps = library.join("steamapps");
    fs::create_dir_all(steamapps.join("common"))?;
    let file = steamapps.join(format!("appmanifest_{app_id}.acf"));
    let esc = |s: &str| s.replace('\\', "\\\\").replace('"', "\\\"");
    let text = format!(
        "\"AppState\"\n{{\n\t\"appid\"\t\t\"{app_id}\"\n\t\"Universe\"\t\t\"1\"\n\t\"name\"\t\t\"{name}\"\n\t\"StateFlags\"\t\t\"1026\"\n\t\"installdir\"\t\t\"{dir}\"\n\t\"LastUpdated\"\t\t\"0\"\n\t\"UpdateResult\"\t\t\"0\"\n\t\"SizeOnDisk\"\t\t\"0\"\n\t\"buildid\"\t\t\"0\"\n\t\"LastOwner\"\t\t\"{owner}\"\n\t\"BytesToDownload\"\t\t\"0\"\n\t\"BytesDownloaded\"\t\t\"0\"\n\t\"AutoUpdateBehavior\"\t\t\"0\"\n\t\"AllowOtherDownloadsWhileRunning\"\t\t\"0\"\n\t\"ScheduledAutoUpdate\"\t\t\"0\"\n\t\"UserConfig\"\n\t{{\n\t\t\"language\"\t\t\"french\"\n\t}}\n\t\"MountedConfig\"\n\t{{\n\t\t\"language\"\t\t\"french\"\n\t}}\n}}\n",
        name = esc(title), dir = esc(&folder_name(title)), owner = owner.unwrap_or("0"),
    );
    if !file.exists() { fs::write(&file, text)?; }
    Ok(file)
}

#[cfg(test)]
mod install_tests {
    use super::*;
    #[test]
    fn manifest_lisible_par_steam() {
        let dir = std::env::temp_dir().join(format!("pulse-acf-{}", std::process::id()));
        let f = write_install_manifest(&dir, "570", "Dota 2: Test™", Some("765")).unwrap();
        let g = read_manifest(&f, &dir.join("steamapps")).unwrap();
        assert_eq!(g.store_id, "570");
        assert!(!g.installed && g.installing);
        assert!(g.install_dir.unwrap().ends_with("Dota 2 Test"));
    }
}
