//! Données de Pulse sur le PC : favoris, temps de jeu, réglages, compte Steam. Écriture atomique.
use crate::stores::steam_account::Owned;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings { pub steam_grid_db_key: String, pub steam_api_key: String, pub disabled_platforms: Vec<String>, /// Clés API Steam en plus (une par compte, pour lire les comptes privés).
    pub steam_api_keys: Vec<String>,
    /// Mode jeu au lancement (performances max, jeu prioritaire) : activé si absent.
    pub game_mode: Option<bool>,
    /// Statut Discord « Joue à … » : identifiant de l'application Discord « Pulse ».
    pub discord_app_id: String,
    /// Statut Discord affiché (activé si absent).
    pub discord_status: Option<bool>,
    /// Pulse au démarrage de Windows (activé si absent).
    pub autostart: Option<bool>,
    /// Steam et Epic tenus en arrière-plan : Pulse reste au premier plan (activé si absent).
    pub force_front: Option<bool>,
    /// Comptes Steam connectés au téléchargeur Steam (SteamCMD).
    pub steamcmd_accounts: Vec<String>,
    /// Vitesse de téléchargement maximale en Mo/s (0 = sans limite).
    pub dl_limit: u32 }

impl Settings {
    pub fn all_keys(&self) -> Vec<String> {
        let mut k: Vec<String> = std::iter::once(self.steam_api_key.clone()).chain(self.steam_api_keys.iter().cloned()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
        k.dedup();
        k
    }
    pub fn add_key(&mut self, key: &str) {
        let key = key.trim().to_string();
        if key.is_empty() || self.all_keys().contains(&key) { return; }
        if self.steam_api_key.trim().is_empty() { self.steam_api_key = key; } else { self.steam_api_keys.push(key); }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SteamLink { pub steam_id: String, pub persona: String, pub owned: Vec<Owned>, pub error: Option<String>, pub fetched_at: Option<String>, pub source: Option<String> }

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StoreData {
    pub favorites: BTreeMap<String, bool>,
    /// Ancien champ (mélangeait les heures de plusieurs comptes) : plus utilisé.
    #[serde(skip_serializing)]
    pub playtime: BTreeMap<String, u64>,
    /// Minutes de jeu comptées par Pulse lui-même (jeux sans heures officielles).
    pub pulse_minutes: BTreeMap<String, u64>,
    pub last_played: BTreeMap<String, String>,
    /// Compte Steam principal : ses heures sont celles affichées.
    pub steam_primary: Option<String>,
    pub version: u32,
    pub settings: Settings,
    /// Ancien format (un seul compte) : repris dans steam_accounts au chargement.
    pub steam: Option<SteamLink>,
    pub steam_accounts: Vec<SteamLink>,
    pub full_scan: Option<bool>,
    /// Compte Epic relié à Pulse (Pulse installe et lance les jeux Epic lui-même).
    pub epic_account: Option<String>,
    /// Dossier où Pulse installe les jeux Epic.
    pub epic_folder: Option<String>,
    /// Téléchargements Epic pas finis (jeu → dossier) : repris au lancement de Pulse.
    pub epic_pending: BTreeMap<String, String>,
    /// Prérequis Epic déjà installés (Easy Anti-Cheat…).
    pub epic_prereqs: std::collections::BTreeSet<String>,
    /// Jeux de la liste de souhaits pas encore sortis (pour prévenir à leur sortie).
    pub wish_coming: Vec<String>,
    /// Boutique choisie pour lancer un jeu présent sur plusieurs boutiques : titre réduit → clé du jeu.
    pub preferred: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CloudRow { pub game_key: String, #[serde(default)] pub playtime_minutes: u64, #[serde(default)] pub pulse_minutes: u64, pub last_played: Option<String>, #[serde(default)] pub favorite: bool }

pub struct LocalStore { pub file: PathBuf, pub data: StoreData }

impl StoreData {
    pub fn full_scan(&self) -> bool { self.full_scan.unwrap_or(true) }
    /// Compte principal : celui choisi, sinon le premier relié.
    pub fn primary(&self) -> Option<&SteamLink> {
        self.steam_primary.as_ref().and_then(|p| self.steam_accounts.iter().find(|a| &a.steam_id == p))
            // Sans choix : le compte où il y a le plus d'heures.
            .or_else(|| self.steam_accounts.iter().max_by_key(|a| (a.owned.iter().map(|o| o.minutes).sum::<u64>(), a.owned.len())))
    }
}

impl LocalStore {
    pub fn open(file: PathBuf) -> Self {
        let mut data: StoreData = fs::read_to_string(&file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        if let Some(old) = data.steam.take() { if data.steam_accounts.iter().all(|a| a.steam_id != old.steam_id) { data.steam_accounts.push(old); } }
        if data.version < 2 {
            // Les anciennes versions ont mélangé les heures de tous les comptes du PC : on repart propre.
            data.playtime.clear();
            data.last_played.retain(|k, _| !k.starts_with("steam:"));
            data.version = 2;
        }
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
        *self.data.pulse_minutes.entry(key.into()).or_insert(0) += minutes;
        self.data.last_played.insert(key.into(), crate::model::now_iso());
        self.save();
    }
    pub fn mark_played(&mut self, key: &str) { self.data.last_played.insert(key.into(), crate::model::now_iso()); self.save(); }
    /// Données du compte Pulse : on garde le plus grand temps de jeu et la date la plus récente.
    pub fn merge(&mut self, rows: &[CloudRow]) {
        for r in rows {
            if r.favorite { self.data.favorites.insert(r.game_key.clone(), true); }
            // Steam a ses propres heures : le cloud ne sert que pour les jeux suivis par Pulse.
            if r.game_key.starts_with("steam:") { continue; }
            let p = self.data.pulse_minutes.entry(r.game_key.clone()).or_insert(0);
            *p = (*p).max(r.pulse_minutes);
            if let Some(lp) = &r.last_played {
                let cur = self.data.last_played.get(&r.game_key);
                if cur.map(|c| lp > c).unwrap_or(true) { self.data.last_played.insert(r.game_key.clone(), lp.clone()); }
            }
        }
        self.save();
    }
}
