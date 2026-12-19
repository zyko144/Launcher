use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Launch {
    /// steam | epic | uri | exe | folder-exe
    pub kind: String,
    pub target: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub cwd: Option<String>,
}

impl Launch {
    pub fn new(kind: &str, target: impl Into<String>) -> Self {
        Launch { kind: kind.into(), target: target.into(), args: vec![], cwd: None }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteArt {
    pub cover: Option<String>,
    pub hero: Option<String>,
    pub logo: Option<String>,
}

/// Un jeu tel que lu dans une boutique.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    pub key: String,
    pub platform: String,
    pub store_id: String,
    pub title: Option<String>,
    #[serde(default)]
    pub needs_title: bool,
    #[serde(default)]
    pub hidden_non_game: bool,
    pub installed: bool,
    #[serde(default)]
    pub installing: bool,
    pub install_dir: Option<String>,
    pub size_bytes: Option<u64>,
    #[serde(default)]
    pub playtime_store_minutes: u64,
    pub last_played_store: Option<String>,
    pub launch: Option<Launch>,
    pub install: Option<Launch>,
    #[serde(default)]
    pub remote_art: Option<RemoteArt>,
    #[serde(default)]
    pub catalog_item_id: Option<String>,
    /// Steam : compte (SteamID64) qui a installé le jeu (champ LastOwner du manifest).
    #[serde(default)]
    pub owner: Option<String>,
    /// Une mise à jour attend (Steam : manifest ; Epic : vérifiée auprès d'Epic).
    #[serde(default)]
    pub update: bool,
}

/// Ce que voit l'interface.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameView {
    pub key: String,
    pub title: String,
    pub platform: String,
    pub also_on: Vec<String>,
    pub installed: bool,
    pub installing: bool,
    pub can_install: bool,
    pub can_launch: bool,
    pub size_bytes: Option<u64>,
    pub install_dir: Option<String>,
    pub playtime: u64,
    /// Minutes comptées par Pulse (envoyées au compte Pulse).
    pub tracked: u64,
    pub last_played: Option<String>,
    pub favorite: bool,
    /// Jeu Steam présent sur le compte Steam connecté ? (None = on ne sait pas)
    pub owned: Option<bool>,
    /// Compte Steam qui possède le jeu (pseudo), et s'il n'est pas relié à Pulse.
    pub account: Option<String>,
    pub other_account: bool,
    /// Copies du même jeu sur d'autres boutiques (pour choisir « via Steam / via Epic »).
    pub variants: Vec<Variant>,
    /// Mise à jour disponible : à faire dans Pulse (le jeu ne se lance pas en version périmée).
    pub update: bool,
    pub art: ArtView,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Variant {
    pub label: Option<String>,
    pub account: Option<String>, pub key: String, pub platform: String, pub installed: bool }

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtView {
    pub cover: Option<String>,
    pub hero: Option<String>,
    pub logo: Option<String>,
    pub wallpaper: Option<String>,
    pub checked: bool,
    #[serde(skip)]
    pub at: u64,
}

pub fn unix_to_iso(secs: i64) -> Option<String> {
    if secs <= 0 { return None; }
    chrono::DateTime::from_timestamp(secs, 0).map(|d| d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
}

pub fn now_iso() -> String {
    chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}
