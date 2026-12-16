//! Petits plus : mode jeu, statut Discord, derniers clips Clipz, succès Steam.
use pulse_core::model::Game;
use pulse_core::text::norm_title;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

// ---------- Mode jeu : plan d'alimentation « performances élevées » + jeu prioritaire, puis retour à la normale ----------

#[allow(dead_code)]
static SAVED_PLAN: Mutex<Option<String>> = Mutex::new(None);

#[cfg(windows)]
fn hidden(cmd: &str, args: &[&str]) -> Option<String> {
    use std::os::windows::process::CommandExt;
    std::process::Command::new(cmd).args(args).creation_flags(0x0800_0000).output().ok().map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
}

pub fn game_mode_on(dir: Option<&str>) {
    #[cfg(windows)]
    {
        let mut saved = SAVED_PLAN.lock().unwrap();
        if saved.is_none() {
            // « GUID du mode de gestion de l'alimentation : xxxxxxxx-… »
            let cur = hidden("powercfg", &["/getactivescheme"]).and_then(|o| o.split_whitespace().find(|w| w.len() == 36 && w.matches('-').count() == 4).map(String::from));
            if let Some(cur) = cur {
                // 8c5e7fda… = performances élevées ; e9a42b02… = performances optimales (si présent).
                let list = hidden("powercfg", &["/list"]).unwrap_or_default().to_lowercase();
                let target = ["e9a42b02-d5df-448d-aa00-03f14749eb61", "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c"].into_iter().find(|g| list.contains(g));
                if let Some(t) = target { if t != cur { let _ = hidden("powercfg", &["/setactive", t]); *saved = Some(cur); } }
            }
        }
        drop(saved);
        if let Some(d) = dir { set_priority_in(d); }
    }
    let _ = dir;
}

pub fn game_mode_off() {
    #[cfg(windows)]
    if let Some(p) = SAVED_PLAN.lock().unwrap().take() { let _ = hidden("powercfg", &["/setactive", &p]); }
}

/// Processus du jeu (lancés depuis son dossier) en priorité « au-dessus de la normale ».
#[cfg(windows)]
fn set_priority_in(dir: &str) {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenProcess, SetPriorityClass, ABOVE_NORMAL_PRIORITY_CLASS, PROCESS_SET_INFORMATION};
    let d = dir.to_lowercase().replace('/', "\\");
    let d = if d.ends_with('\\') { d } else { format!("{d}\\") };
    let sys = pulse_core::launcher::processes();
    for (pid, p) in sys.processes() {
        if p.exe().map(|e| e.to_string_lossy().to_lowercase().replace('/', "\\").starts_with(&d)).unwrap_or(false) {
            unsafe { let h = OpenProcess(PROCESS_SET_INFORMATION, 0, pid.as_u32()); if !h.is_null() { SetPriorityClass(h, ABOVE_NORMAL_PRIORITY_CLASS); CloseHandle(h); } }
        }
    }
}

// ---------- Statut Discord : « Joue à <jeu> » avec l'image du jeu et le temps écoulé ----------

static DISCORD: Mutex<Option<discord_rich_presence::DiscordIpcClient>> = Mutex::new(None);

pub fn discord_set(app_id: &str, g: &Game, image: Option<String>) {
    use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};
    if app_id.trim().is_empty() { return; }
    let mut slot = DISCORD.lock().unwrap();
    if slot.is_none() {
        let Ok(mut c) = DiscordIpcClient::new(app_id.trim()) else { return };
        if c.connect().is_err() { return; } // Discord fermé : rien à faire
        *slot = Some(c);
    }
    let Some(c) = slot.as_mut() else { return };
    let title = g.title.clone().unwrap_or_default();
    let start = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let store = match g.platform.as_str() { "steam" => "Steam", "epic" => "Epic Games", "gog" => "GOG", "ea" => "EA", "ubisoft" => "Ubisoft", "rockstar" => "Rockstar", "battlenet" => "Battle.net", "riot" => "Riot", _ => "PC" };
    let state = format!("via Pulse · {store}");
    let mut assets = activity::Assets::new().large_text(&title);
    if let Some(img) = image.as_deref() { assets = assets.large_image(img); }
    let act = activity::Activity::new().details(&title).state(&state).timestamps(activity::Timestamps::new().start(start)).assets(assets);
    if c.set_activity(act).is_err() { let _ = c.close(); *slot = None; }
}

pub fn discord_clear() {
    use discord_rich_presence::DiscordIpc;
    if let Some(mut c) = DISCORD.lock().unwrap().take() { let _ = c.clear_activity(); let _ = c.close(); }
}

/// Image publique du jeu pour Discord (Discord accepte une adresse web).
pub fn public_image(g: &Game) -> Option<String> {
    if g.platform == "steam" { return Some(format!("https://cdn.cloudflare.steamstatic.com/steam/apps/{}/header.jpg", g.store_id)); }
    g.remote_art.as_ref().and_then(|a| a.hero.clone().or_else(|| a.cover.clone()))
}

// ---------- Derniers clips Clipz du jeu (léger : 6 fichiers, miniatures déjà faites par Clipz) ----------

fn clipz_root() -> Option<PathBuf> {
    let appdata = std::env::var_os("APPDATA").map(PathBuf::from)?;
    let set: Value = std::fs::read_to_string(appdata.join("History Clips").join("reglages.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
    if let Some(d) = set.get("dir").and_then(|d| d.as_str()).filter(|d| !d.is_empty()) { return Some(PathBuf::from(d)); }
    let profile = std::env::var_os("USERPROFILE").map(PathBuf::from)?;
    Some(profile.join("Videos").join("History Clips"))
}

pub fn clipz_clips(title: &str) -> Value {
    use base64::Engine;
    let Some(root) = clipz_root().filter(|r| r.exists()) else { return json!({ "installed": false, "clips": [] }) };
    let want = norm_title(title);
    let Some(dir) = std::fs::read_dir(&root).ok().and_then(|rd| rd.flatten().map(|e| e.path()).find(|p| p.is_dir() && norm_title(&p.file_name().unwrap_or_default().to_string_lossy()) == want)) else { return json!({ "installed": true, "clips": [] }) };
    let mut files: Vec<(std::time::SystemTime, PathBuf, u64)> = std::fs::read_dir(&dir).map(|rd| rd.flatten().filter_map(|e| {
        let p = e.path();
        let ext = p.extension()?.to_string_lossy().to_lowercase();
        if ext != "mp4" && ext != "webm" { return None; }
        let m = e.metadata().ok()?;
        Some((m.modified().ok()?, p, m.len()))
    }).collect()).unwrap_or_default();
    files.sort_by(|a, b| b.0.cmp(&a.0));
    let clips: Vec<Value> = files.into_iter().take(6).map(|(t, p, size)| {
        // Miniature de Clipz : .miniatures/<sha1 du chemin, 20 caractères>.jpg
        let key = sha1_smol::Sha1::from(p.to_string_lossy().as_bytes()).digest().to_string();
        let thumb = std::fs::read(root.join(".miniatures").join(format!("{}.jpg", &key[..20]))).ok().map(|b| format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(b)));
        let at = t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        json!({ "path": p.to_string_lossy(), "name": p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(), "at": at, "size": size, "thumb": thumb })
    }).collect();
    json!({ "installed": true, "clips": clips, "folder": dir.to_string_lossy() })
}

/// Seuls les clips de Clipz peuvent être ouverts (protection contre un chemin quelconque).
pub fn clipz_open(path: &str) -> bool {
    let Some(root) = clipz_root() else { return false };
    let p = Path::new(path);
    if !p.starts_with(&root) || p.components().any(|c| matches!(c, std::path::Component::ParentDir)) { return false; }
    open::that_detached(p).is_ok()
}

// ---------- Succès Steam : débloqués, total, rareté ----------

pub async fn steam_achievements(client: &reqwest::Client, key: &str, steam_id: &str, app_id: &str) -> Value {
    if key.is_empty() { return json!({ "available": false, "reason": "key" }); }
    let get = |url: String| async move { client.get(url).send().await.ok()?.json::<Value>().await.ok() };
    let (schema, mine, global) = tokio::join!(
        get(format!("https://api.steampowered.com/ISteamUserStats/GetSchemaForGame/v2/?key={key}&appid={app_id}&l=french")),
        get(format!("https://api.steampowered.com/ISteamUserStats/GetPlayerAchievements/v1/?key={key}&steamid={steam_id}&appid={app_id}&l=french")),
        get(format!("https://api.steampowered.com/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/?gameid={app_id}")),
    );
    let list = schema.as_ref().and_then(|s| s.pointer("/game/availableGameStats/achievements")).and_then(|a| a.as_array()).cloned().unwrap_or_default();
    if list.is_empty() { return json!({ "available": false, "reason": "none" }); }
    let done: std::collections::HashMap<String, i64> = mine.as_ref().and_then(|m| m.pointer("/playerstats/achievements")).and_then(|a| a.as_array()).map(|a| a.iter().filter_map(|x| {
        if x.get("achieved")?.as_i64()? != 1 { return None; }
        Some((x.get("apiname")?.as_str()?.to_string(), x.get("unlocktime").and_then(|u| u.as_i64()).unwrap_or(0)))
    }).collect()).unwrap_or_default();
    let rare: std::collections::HashMap<String, f64> = global.as_ref().and_then(|g| g.pointer("/achievementpercentages/achievements")).and_then(|a| a.as_array()).map(|a| a.iter().filter_map(|x| {
        let pct = x.get("percent").and_then(|p| p.as_f64().or_else(|| p.as_str().and_then(|s| s.parse().ok())))?;
        Some((x.get("name")?.as_str()?.to_string(), pct))
    }).collect()).unwrap_or_default();
    let private = mine.as_ref().and_then(|m| m.pointer("/playerstats/success")).and_then(|s| s.as_bool()) == Some(false);
    let items: Vec<Value> = list.iter().filter_map(|a| {
        let name = a.get("name")?.as_str()?;
        let unlocked = done.get(name);
        Some(json!({
            "name": a.get("displayName").and_then(|x| x.as_str()).unwrap_or(name),
            "desc": a.get("description").and_then(|x| x.as_str()).unwrap_or(if a.get("hidden").and_then(|h| h.as_i64()) == Some(1) { "Succès caché" } else { "" }),
            "icon": if unlocked.is_some() { a.get("icon") } else { a.get("icongray") },
            "unlocked": unlocked.is_some(), "at": unlocked.copied().unwrap_or(0) * 1000,
            "pct": rare.get(name).copied(),
        }))
    }).collect();
    json!({ "available": true, "private": private, "total": items.len(), "done": done.len(), "items": items })
}
