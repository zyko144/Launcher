//! Scan complet du PC : cherche sur tous les disques les bibliothèques Steam, les jeux Epic (.egstore)
//! et les jeux GOG (goggame-*.info), même quand un launcher a perdu leur trace.
use crate::model::{Game, Launch};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DiskScan { pub steam_libraries: Vec<PathBuf>, pub epic_dirs: Vec<PathBuf>, pub gog: Vec<Game>, pub at: u64 }

const SKIP: &[&str] = &["windows", "$recycle.bin", "system volume information", "programdata", "appdata", "recovery", "msocache", "perflogs", "$windows.~bt", "$windows.~ws", "windowsapps", "node_modules", ".git", "drivers", "temp", "tmp"];

pub fn drives() -> Vec<PathBuf> {
    if cfg!(windows) { (b'C'..=b'Z').map(|c| PathBuf::from(format!("{}:\\", c as char))).filter(|p| p.exists()).collect() } else { vec![] }
}

pub fn scan(roots: &[PathBuf]) -> DiskScan {
    let mut out = DiskScan { at: crate::model::now_ms(), ..Default::default() };
    let mut budget: u32 = 400_000;
    fn walk(dir: &Path, depth: u8, out: &mut DiskScan, budget: &mut u32) {
        if *budget == 0 { return; }
        let Ok(rd) = fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            if *budget == 0 { return; }
            *budget -= 1;
            let name = e.file_name().to_string_lossy().to_lowercase();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_symlink() { continue; }
            let p = e.path();
            if ft.is_file() {
                if name.starts_with("goggame-") && name.ends_with(".info") { if let Some(g) = gog_info(&p) { out.gog.push(g); } }
                continue;
            }
            if name == "steamapps" {
                if let Some(lib) = p.parent() { if !out.steam_libraries.contains(&lib.to_path_buf()) { out.steam_libraries.push(lib.to_path_buf()); } }
                continue; // pas besoin de descendre dans les jeux Steam
            }
            if name == ".egstore" {
                if let Some(game) = p.parent() { out.epic_dirs.push(game.to_path_buf()); }
                continue;
            }
            if SKIP.contains(&name.as_str()) || name.starts_with('$') { continue; }
            if depth < 4 { walk(&p, depth + 1, out, budget); }
        }
    }
    for r in roots { walk(r, 0, &mut out, &mut budget); }
    out.gog.sort_by(|a, b| a.key.cmp(&b.key));
    out.gog.dedup_by(|a, b| a.key == b.key);
    out
}

fn gog_info(p: &Path) -> Option<Game> {
    let v: serde_json::Value = serde_json::from_str(fs::read_to_string(p).ok()?.trim_start_matches('\u{feff}')).ok()?;
    let id = v.get("gameId").and_then(|x| x.as_str())?.to_string();
    if v.get("rootGameId").and_then(|x| x.as_str()).map(|r| r != id).unwrap_or(false) { return None; } // DLC
    let name = v.get("name").and_then(|x| x.as_str())?.to_string();
    let dir = p.parent()?;
    let task = v.get("playTasks").and_then(|t| t.as_array()).and_then(|a| a.iter().find(|t| t.get("isPrimary").and_then(|b| b.as_bool()) == Some(true)).or(a.first()).cloned());
    let exe = task.as_ref().and_then(|t| t.get("path")).and_then(|x| x.as_str()).map(|e| dir.join(e));
    let args = task.as_ref().and_then(|t| t.get("arguments")).and_then(|x| x.as_str()).map(crate::stores::gog::split_args).unwrap_or_default();
    Some(Game {
        key: format!("gog:{id}"), platform: "gog".into(), store_id: id.clone(), title: Some(name), installed: exe.as_ref().map(|e| e.exists()).unwrap_or(false),
        install_dir: Some(dir.to_string_lossy().into_owned()),
        launch: exe.map(|e| Launch { kind: "exe".into(), target: e.to_string_lossy().into_owned(), args, cwd: Some(dir.to_string_lossy().into_owned()) }),
        install: Some(Launch::new("uri", format!("goggalaxy://openGameView/{id}"))),
        ..Default::default()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn trouve_steam_epic_gog() {
        let root = std::env::temp_dir().join(format!("pulse-disk-{}", std::process::id()));
        fs::create_dir_all(root.join("Jeux/SteamLibrary/steamapps")).unwrap();
        fs::create_dir_all(root.join("Jeux/Epic Games/Fortnite/.egstore")).unwrap();
        fs::create_dir_all(root.join("GOG Games/Witcher")).unwrap();
        fs::write(root.join("GOG Games/Witcher/goggame-1207664663.info"), r#"{"gameId":"1207664663","name":"The Witcher 3","playTasks":[{"isPrimary":true,"path":"bin/witcher3.exe"}]}"#).unwrap();
        let s = scan(&[root.clone()]);
        assert_eq!(s.steam_libraries.len(), 1);
        assert_eq!(s.epic_dirs.len(), 1);
        assert_eq!(s.gog[0].title.as_deref(), Some("The Witcher 3"));
    }
}
