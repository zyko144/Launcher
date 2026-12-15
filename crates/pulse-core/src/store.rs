//! Données de Pulse sur le PC : favoris, temps de jeu, réglages, compte Steam. Écriture atomique.
use crate::stores::steam_account::Owned;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings { pub steam_grid_db_key: String, pub steam_api_key: String, pub disabled_platforms: Vec<String> }

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SteamLink { pub steam_id: String, pub persona: String, pub owned: Vec<Owned>, pub error: Option<String>, pub fetched_at: Option<String>, pub source: Option<String> }

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StoreData {
    pub favorites: BTreeMap<String, bool>,
    pub playtime: BTreeMap<String, u64>,
    pub last_played: BTreeMap<String, String>,
    pub settings: Settings,
    /// Ancien format (un seul compte) : repris dans steam_accounts au chargement.
    pub steam: Option<SteamLink>,
    pub steam_accounts: Vec<SteamLink>,
    pub full_scan: Option<bool>,
    /// Compte Epic relié à Pulse (Pulse installe et lance les jeux Epic lui-même).
    pub epic_account: Option<String>,
    /// Dossier où Pulse installe les jeux Epic.
    pub epic_folder: Option<String>,
    /// Boutique choisie pour lancer un jeu présent sur plusieurs boutiques : titre réduit → clé du jeu.
    pub preferred: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CloudRow { pub game_key: String, #[serde(default)] pub playtime_minutes: u64, pub last_played: Option<String>, #[serde(default)] pub favorite: bool }

pub struct LocalStore { pub file: PathBuf, pub data: StoreData }

impl StoreData {
    pub fn full_scan(&self) -> bool { self.full_scan.unwrap_or(true) }
}

impl LocalStore {
    pub fn open(file: PathBuf) -> Self {
        let mut data: StoreData = fs::read_to_string(&file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        if let Some(old) = data.steam.take() { if data.steam_accounts.iter().all(|a| a.steam_id != old.steam_id) { data.steam_accounts.push(old); } }
        LocalStore { file, data }
    }
    pub fn save(&self) {
        if let Some(d) = self.file.parent() { let _ = fs::create_dir_all(d); }
        let tmp = self.file.with_extension("json.tmp");
        if fs::write(&tmp, serde_json::to_vec_pretty(&self.data).unwrap_or_default()).is_ok() { let _ = fs::rename(&tmp, &self.file); }
    }
    pub fn set_favorite(&mut self, key: &str, on: bool) {
        if on { self.data.favorites.insert(key.into(), true); } else { self.data.favorites.remove(key); }
        self.save();
    }
    pub fn add_session(&mut self, key: &str, minutes: u64) {
        *self.data.playtime.entry(key.into()).or_insert(0) += minutes;
        self.data.last_played.insert(key.into(), crate::model::now_iso());
        self.save();
    }
    pub fn mark_played(&mut self, key: &str) { self.data.last_played.insert(key.into(), crate::model::now_iso()); self.save(); }
    /// Données du compte Pulse : on garde le plus grand temps de jeu et la date la plus récente.
    pub fn merge(&mut self, rows: &[CloudRow]) {
        for r in rows {
            let p = self.data.playtime.entry(r.game_key.clone()).or_insert(0);
            *p = (*p).max(r.playtime_minutes);
            if let Some(lp) = &r.last_played {
                let cur = self.data.last_played.get(&r.game_key);
                if cur.map(|c| lp > c).unwrap_or(true) { self.data.last_played.insert(r.game_key.clone(), lp.clone()); }
            }
            if r.favorite { self.data.favorites.insert(r.game_key.clone(), true); }
        }
        self.save();
    }
}
