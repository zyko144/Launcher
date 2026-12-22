//! Epic : jeux installés (Manifests/*.item) + jeux possédés vus par le launcher (Catalog/catcache.bin),
//! avec leurs images officielles.
use crate::model::{Game, Launch, RemoteArt};
use base64::Engine;
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

pub const DATA: &str = r"C:\ProgramData\Epic\EpicGamesLauncher\Data";

fn s(v: &Value, k: &str) -> Option<String> { v.get(k).and_then(|x| x.as_str()).filter(|x| !x.is_empty()).map(String::from) }

fn launches(ns: &str, item: &str, app: &str) -> (Option<Launch>, Option<Launch>) {
    let id = if !ns.is_empty() && !item.is_empty() { format!("{ns}%3A{item}%3A{app}") } else { app.to_string() };
    (
        Some(Launch::new("epic", format!("com.epicgames.launcher://apps/{id}?action=launch&silent=true"))),
        Some(Launch::new("epic", format!("com.epicgames.launcher://apps/{id}?action=install"))),
    )
}

fn parse_json(text: &str) -> Option<Value> { serde_json::from_str(text.trim_start_matches('\u{feff}')).ok() }

/// Dossier de données du launcher Epic (registre, sinon emplacement par défaut).
pub fn data_dir() -> std::path::PathBuf {
    crate::registry::value("HKLM", r"SOFTWARE\WOW6432Node\Epic Games\EpicGamesLauncher", "AppDataPath")
        .map(|p| std::path::PathBuf::from(p.trim_end_matches('\\')))
        .filter(|p| p.exists())
        .unwrap_or_else(|| Path::new(DATA).to_path_buf())
}

pub fn read_manifest(json: &str) -> Option<Game> {
    let m: Value = parse_json(json)?;
    let app = s(&m, "AppName")?;
    let title = s(&m, "DisplayName")?;
    if let Some(main) = s(&m, "MainGameAppName") { if !main.eq_ignore_ascii_case(&app) { return None; } }
    let ns = s(&m, "CatalogNamespace").unwrap_or_default();
    let item = s(&m, "CatalogItemId").unwrap_or_default();
    let (l, i) = launches(&ns, &item, &app);
    Some(Game {
        key: format!("epic:{app}"), platform: "epic".into(), store_id: app,
        catalog_item_id: if item.is_empty() { None } else { Some(item) },
        title: Some(title),
        installed: !m.get("bIsIncompleteInstall").and_then(|v| v.as_bool()).unwrap_or(false),
        install_dir: s(&m, "InstallLocation"),
        size_bytes: m.get("InstallSize").and_then(|v| v.as_u64()),
        launch: l, install: i, ..Default::default()
    })
}

pub fn images(key_images: Option<&Value>) -> RemoteArt {
    let mut by = BTreeMap::new();
    if let Some(arr) = key_images.and_then(|v| v.as_array()) {
        for k in arr { if let (Some(t), Some(u)) = (s(k, "type"), s(k, "url")) { by.insert(t, u); } }
    }
    let pick = |ks: &[&str]| ks.iter().find_map(|k| by.get(*k).cloned());
    RemoteArt {
        cover: pick(&["DieselGameBoxTall", "OfferImageTall", "Thumbnail"]),
        hero: pick(&["DieselGameBox", "OfferImageWide", "DieselStoreFrontWide"]),
        logo: pick(&["DieselGameBoxLogo"]),
    }
}

pub fn read_catalog(data: &Path) -> Vec<Value> {
    let Ok(raw) = fs::read_to_string(data.join("Catalog").join("catcache.bin")) else { return vec![] };
    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(raw.trim()) else { return vec![] };
    parse_json(&String::from_utf8_lossy(&bytes)).and_then(|v| v.as_array().cloned()).unwrap_or_default()
}

/// egstore : dossiers de jeux Epic trouvés sur les disques (chaque jeu a un dossier .egstore avec un .mancpn).
pub fn scan(data_over: Option<&Path>, egstore: &[std::path::PathBuf]) -> Vec<Game> {
    let data = data_over.map(|p| p.to_path_buf()).unwrap_or_else(data_dir);
    let mut games: BTreeMap<String, Game> = BTreeMap::new();
    if let Ok(rd) = fs::read_dir(data.join("Manifests")) {
        for f in rd.flatten() {
            if !f.file_name().to_string_lossy().to_lowercase().ends_with(".item") { continue; }
            if let Some(g) = fs::read_to_string(f.path()).ok().and_then(|t| read_manifest(&t)) { games.insert(g.store_id.to_lowercase(), g); }
        }
    }
    let catalog = read_catalog(&data);
    let title_of = |item: &str| catalog.iter().find(|c| s(c, "id").as_deref() == Some(item)).and_then(|c| s(c, "title"));
    // Jeux installés listés par le launcher (LauncherInstalled.dat), au cas où un manifest manque.
    let installed_dat = data.parent().and_then(|p| p.parent()).map(|p| p.join("UnrealEngineLauncher").join("LauncherInstalled.dat")).unwrap_or_default();
    let mut extra: Vec<(String, String, String, String)> = vec![]; // (app, namespace, item, dossier)
    if let Some(v) = fs::read_to_string(&installed_dat).ok().and_then(|t| parse_json(&t)) {
        for it in v.get("InstallationList").and_then(|l| l.as_array()).cloned().unwrap_or_default() {
            if let (Some(app), Some(loc)) = (s(&it, "AppName"), s(&it, "InstallLocation")) {
                extra.push((app, s(&it, "NamespaceId").unwrap_or_default(), s(&it, "ItemId").unwrap_or_default(), loc));
            }
        }
    }
    for dir in egstore {
        let Ok(rd) = fs::read_dir(dir.join(".egstore")) else { continue };
        for f in rd.flatten() {
            if !f.file_name().to_string_lossy().to_lowercase().ends_with(".mancpn") { continue; }
            if let Some(v) = fs::read_to_string(f.path()).ok().and_then(|t| parse_json(&t)) {
                if let Some(app) = s(&v, "AppName") { extra.push((app, s(&v, "CatalogNamespace").unwrap_or_default(), s(&v, "CatalogItemId").unwrap_or_default(), dir.to_string_lossy().into_owned())); }
            }
        }
    }
    for (app, ns, item, loc) in extra {
        if games.contains_key(&app.to_lowercase()) || app.to_lowercase().starts_with("ue_") { continue; }
        let title = title_of(&item).unwrap_or_else(|| Path::new(&loc).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or(app.clone()));
        let (l, i) = launches(&ns, &item, &app);
        games.insert(app.to_lowercase(), Game {
            key: format!("epic:{app}"), platform: "epic".into(), store_id: app, catalog_item_id: if item.is_empty() { None } else { Some(item) },
            title: Some(title), installed: Path::new(&loc).exists(), install_dir: Some(loc), launch: l, install: i, ..Default::default()
        });
    }
    for it in catalog {
        let Some(title) = s(&it, "title") else { continue };
        if it.get("mainGameItem").map(|v| !v.is_null()).unwrap_or(false) { continue; }
        let cats: Vec<String> = it.get("categories").and_then(|c| c.as_array()).map(|a| a.iter().filter_map(|c| s(c, "path")).collect()).unwrap_or_default();
        if cats.iter().any(|c| c == "addons" || c == "digitalextras") { continue; }
        if !cats.is_empty() && !cats.iter().any(|c| c == "games") { continue; }
        let art = images(it.get("keyImages"));
        let id = s(&it, "id").unwrap_or_default();
        if let Some(g) = games.values_mut().find(|g| g.catalog_item_id.as_deref() == Some(id.as_str())) { g.remote_art = Some(art); continue; }
        let app = it.get("releaseInfo").and_then(|r| r.as_array()).and_then(|a| a.iter().find_map(|r| s(r, "appId")));
        let Some(app) = app else { continue };
        if games.contains_key(&app.to_lowercase()) { continue; }
        let ns = s(&it, "namespace").unwrap_or_default();
        let (l, i) = launches(&ns, &id, &app);
        games.insert(app.to_lowercase(), Game {
            key: format!("epic:{app}"), platform: "epic".into(), store_id: app, catalog_item_id: Some(id),
            title: Some(title), installed: false, remote_art: Some(art), launch: l, install: i, ..Default::default()
        });
    }
    games.into_values().collect()
}
