//! EA, Ubisoft, Rockstar, Battle.net, Riot : lus dans les « Applications installées » de Windows.
use crate::model::{Game, Launch};
use crate::registry::{self, Values};
use once_cell::sync::Lazy;
use regex::Regex;
use std::collections::HashSet;
use std::path::Path;

const ROOTS: &[(&str, &str)] = &[
    ("HKLM", r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
    ("HKLM", r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
    ("HKCU", r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
];

static LAUNCHERS: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(ea app|ea desktop|origin|ubisoft connect|uplay|rockstar games launcher|rockstar games social club|social club|battle\.net|riot client|riot vanguard|epic games launcher|steam|gog galaxy)$").unwrap());
static UPLAY: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^Uplay Install (\d+)$").unwrap());
static STEAM_APP: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^Steam App \d+$").unwrap());

fn val(v: &Values, k: &str) -> String { v.get(k).map(|x| x.s()).unwrap_or_default() }

pub fn clean_exe(icon: &str) -> Option<String> {
    let s = icon.trim().trim_matches('"');
    let s = Regex::new(r",\s*-?\d+$").unwrap().replace(s, "");
    let s = s.trim_matches('"').to_string();
    if s.to_lowercase().ends_with(".exe") { Some(s) } else { None }
}

pub fn classify(key: &str, v: &Values) -> Option<&'static str> {
    let publisher = val(v, "Publisher");
    let loc = val(v, "InstallLocation");
    let low_loc = loc.to_lowercase();
    if STEAM_APP.is_match(key) || low_loc.contains("steamapps") { return None; }
    if low_loc.contains("epic games\\") || low_loc.contains("epicgames") { return None; }
    if UPLAY.is_match(key) { return Some("ubisoft"); }
    let name = val(v, "DisplayName");
    if name.is_empty() || LAUNCHERS.is_match(name.trim()) { return None; }
    if val(v, "SystemComponent") == "1" || !val(v, "ParentKeyName").is_empty() { return None; }
    let p = publisher.to_lowercase();
    if p.contains("electronic arts") || low_loc.contains("\\ea games\\") { return Some("ea"); }
    if p.contains("rockstar games") { return Some("rockstar"); }
    if p.contains("blizzard entertainment") { return Some("battlenet"); }
    if p.contains("riot games") && val(v, "UninstallString").to_lowercase().contains("--uninstall-product=") { return Some("riot"); }
    if p.contains("ubisoft") && low_loc.contains("ubisoft game launcher\\games") { return Some("ubisoft"); }
    None
}

pub fn scan() -> Vec<Game> {
    let mut out = vec![];
    let mut seen = HashSet::new();
    for (root, path) in ROOTS {
        for (key, v) in registry::subkeys(root, path) {
            let Some(platform) = classify(&key, &v) else { continue };
            let title = Regex::new(r"(?i)\s+\(x64\)$").unwrap().replace(&val(&v, "DisplayName"), "").trim().to_string();
            let install_dir = Some(val(&v, "InstallLocation").trim_matches('"').trim_end_matches('\\').to_string()).filter(|s| !s.is_empty());
            let mut store_id = key.clone();
            let mut launch = None;
            match platform {
                "ubisoft" => {
                    if let Some(c) = Regex::new(r"(\d+)$").unwrap().captures(&key) {
                        store_id = c[1].to_string();
                        launch = Some(Launch::new("uri", format!("uplay://launch/{store_id}/0")));
                    }
                }
                "riot" => {
                    let u = val(&v, "UninstallString");
                    let product = Regex::new(r"--uninstall-product=(\S+)").unwrap().captures(&u).map(|c| c[1].to_string());
                    let patch = Regex::new(r"--uninstall-patchline=(\S+)").unwrap().captures(&u).map(|c| c[1].to_string()).unwrap_or_else(|| "live".into());
                    let client = Regex::new(r#"(?i)"([^"]*RiotClientServices\.exe)""#).unwrap().captures(&u).map(|c| c[1].to_string());
                    if let Some(p) = &product { store_id = p.clone(); }
                    if let (Some(c), Some(p)) = (client, product) {
                        launch = Some(Launch { kind: "exe".into(), target: c, args: vec![format!("--launch-product={p}"), format!("--launch-patchline={patch}")], cwd: None });
                    }
                }
                _ => {
                    if let Some(exe) = clean_exe(&val(&v, "DisplayIcon")).filter(|e| Path::new(e).exists()) {
                        let cwd = Path::new(&exe).parent().map(|p| p.to_string_lossy().into_owned());
                        launch = Some(Launch { kind: "exe".into(), target: exe, args: vec![], cwd });
                    } else if let Some(d) = &install_dir {
                        launch = Some(Launch::new("folder-exe", d.clone()));
                    }
                }
            }
            let k = format!("{platform}:{store_id}").to_lowercase();
            if !seen.insert(k) { continue; }
            let size = v.get("EstimatedSize").and_then(|x| if let registry::RegVal::Num(n) = x { Some(*n * 1024) } else { None });
            out.push(Game { key: format!("{platform}:{store_id}"), platform: platform.into(), store_id, title: Some(title), installed: true, install_dir, size_bytes: size, launch, ..Default::default() });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::registry::RegVal;
    fn v(p: &[(&str, &str)]) -> Values { p.iter().map(|(k, x)| (k.to_string(), RegVal::Str(x.to_string()))).collect() }
    #[test]
    fn bon_launcher() {
        assert_eq!(classify("Uplay Install 5266", &v(&[("DisplayName", "Far Cry 6")])), Some("ubisoft"));
        assert_eq!(classify("{a}", &v(&[("DisplayName", "Battlefield 2042"), ("Publisher", "Electronic Arts")])), Some("ea"));
        assert_eq!(classify("{a}", &v(&[("DisplayName", "EA app"), ("Publisher", "Electronic Arts")])), None);
        assert_eq!(classify("Steam App 1", &v(&[("DisplayName", "Apex"), ("Publisher", "Electronic Arts")])), None);
        assert_eq!(classify("Riot Game valorant.live", &v(&[("DisplayName", "VALORANT"), ("Publisher", "Riot Games, Inc"), ("UninstallString", "\"C:\\Riot\\RiotClientServices.exe\" --uninstall-product=valorant --uninstall-patchline=live")])), Some("riot"));
        assert_eq!(clean_exe("\"C:\\Games\\X\\x.exe\",0").as_deref(), Some("C:\\Games\\X\\x.exe"));
    }
}
