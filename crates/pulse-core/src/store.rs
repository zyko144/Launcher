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
    pub dl_limit: u32,
    /// Mises à jour de Pulse : « stable » (versions testées, par défaut) ou « beta » (chaque nouveauté).
    pub channel: Option<String>,
    /// Dernier changement des réglages (ms) : la version la plus récente gagne entre le PC et le compte Pulse.
    pub changed_at: u64 }

impl Settings {
    /// Clés secrètes (Steam, SteamGridDB) : chiffrées sur le disque, en clair seulement en mémoire.
    pub fn map_secrets(&mut self, f: fn(&str) -> String) {
        self.steam_api_key = f(&self.steam_api_key);
        self.steam_grid_db_key = f(&self.steam_grid_db_key);
        for k in self.steam_api_keys.iter_mut() { *k = f(k); }
        self.steam_api_keys.retain(|k| !k.is_empty());
    }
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
    /// Statistiques : minutes jouées par jour (AAAA-MM-JJ), nombre de sessions et plus longue session par jeu.
    #[serde(default)]
    pub play_days: BTreeMap<String, u64>,
    #[serde(default)]
    pub sessions: BTreeMap<String, u32>,
    #[serde(default)]
    pub longest: BTreeMap<String, u64>,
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
    /// Téléchargements Epic mis en pause : ils restent en pause après un redémarrage.
    pub epic_paused: std::collections::BTreeSet<String>,
    /// Téléchargements du téléchargeur Steam pas finis : repris au lancement de Pulse.
    pub steam_pending: BTreeMap<String, SteamJob>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct SteamJob { pub app_id: String, pub lib: PathBuf, pub folder: String, pub validate: bool, /// Installation neuve (pas une mise à jour) : une annulation efface ses fichiers partiels.
    pub fresh: bool }

#[derive(Debug, Clone, Deserialize)]
pub struct CloudRow { pub game_key: String, #[serde(default)] pub playtime_minutes: u64, #[serde(default)] pub pulse_minutes: u64, pub last_played: Option<String>, #[serde(default)] pub favorite: bool }

pub struct LocalStore { pub file: PathBuf, pub data: StoreData }

impl StoreData {
    pub fn full_scan(&self) -> bool { self.full_scan.unwrap_or(true) }
    pub fn beta(&self) -> bool { self.settings.channel.as_deref() == Some("beta") }

    /// Réglages gardés dans le compte Pulse (rien de propre à ce PC : ni clés, ni comptes, ni dossiers).
    pub fn portable_settings(&self) -> serde_json::Value {
        let s = &self.settings;
        serde_json::json!({ "at": s.changed_at, "data": {
            "gameMode": s.game_mode, "discordStatus": s.discord_status, "discordAppId": s.discord_app_id, "autostart": s.autostart,
            "forceFront": s.force_front, "dlLimit": s.dl_limit, "channel": s.channel, "disabledPlatforms": s.disabled_platforms, "preferred": self.preferred } })
    }

    /// Réglages du compte Pulse appliqués s'ils sont plus récents que ceux du PC. Renvoie true s'ils ont été pris.
    pub fn apply_portable(&mut self, v: &serde_json::Value) -> bool {
        let at = v.get("at").and_then(|x| x.as_u64()).unwrap_or(0);
        let Some(d) = v.get("data") else { return false };
        if at <= self.settings.changed_at { return false; }
        let b = |k: &str| d.get(k).and_then(|x| x.as_bool());
        let s = &mut self.settings;
        if let Some(x) = b("gameMode") { s.game_mode = Some(x); }
        if let Some(x) = b("discordStatus") { s.discord_status = Some(x); }
        if let Some(x) = b("autostart") { s.autostart = Some(x); }
        if let Some(x) = b("forceFront") { s.force_front = Some(x); }
        if let Some(x) = d.get("discordAppId").and_then(|x| x.as_str()) { s.discord_app_id = x.chars().filter(|c| c.is_ascii_digit()).take(24).collect(); }
        if let Some(x) = d.get("dlLimit").and_then(|x| x.as_u64()) { s.dl_limit = x.min(1000) as u32; }
        if let Some(x) = d.get("channel").and_then(|x| x.as_str()) { if x == "beta" || x == "stable" { s.channel = Some(x.into()); } }
        if let Some(x) = d.get("disabledPlatforms").and_then(|x| x.as_array()) { s.disabled_platforms = x.iter().filter_map(|p| p.as_str().map(String::from)).take(20).collect(); }
        s.changed_at = at;
        if let Some(x) = d.get("preferred").and_then(|x| x.as_object()) {
            for (k, v) in x.iter().take(5000) { if let Some(v) = v.as_str() { self.preferred.insert(k.clone(), v.to_string()); } }
        }
        true
    }
    /// Compte principal : celui choisi, sinon le premier relié.
    pub fn primary(&self) -> Option<&SteamLink> {
        self.steam_primary.as_ref().and_then(|p| self.steam_accounts.iter().find(|a| &a.steam_id == p))
            // Sans choix : le compte où il y a le plus d'heures.
            .or_else(|| self.steam_accounts.iter().max_by_key(|a| (a.owned.iter().map(|o| o.minutes).sum::<u64>(), a.owned.len())))
    }
}

impl LocalStore {
    pub fn open(file: PathBuf) -> Self {
        let text = fs::read_to_string(&file).ok();
        let parsed: Option<StoreData> = text.as_deref().and_then(|t| serde_json::from_str(t).ok());
        // Fichier illisible : gardé de côté au lieu d'être écrasé par des données vides à la prochaine sauvegarde.
        if text.as_deref().map(|t| !t.trim().is_empty()).unwrap_or(false) && parsed.is_none() { let _ = fs::copy(&file, file.with_extension("json.illisible")); }
        let mut data: StoreData = parsed.unwrap_or_default();
        // Clés chiffrées sur le disque (anciennes versions : en clair, chiffrées à la prochaine sauvegarde).
        data.settings.map_secrets(crate::secure::reveal);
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
        let mut out = self.data.clone();
        out.settings.map_secrets(crate::secure::protect);
        if fs::write(&tmp, serde_json::to_vec_pretty(&out).unwrap_or_default()).is_ok() { let _ = fs::rename(&tmp, &self.file); }
    }
    pub fn set_favorite(&mut self, key: &str, on: bool) {
        if on { self.data.favorites.insert(key.into(), true); } else { self.data.favorites.remove(key); }
        self.save();
    }
    pub fn add_session(&mut self, key: &str, minutes: u64) {
        *self.data.pulse_minutes.entry(key.into()).or_insert(0) += minutes;
        self.data.last_played.insert(key.into(), crate::model::now_iso());
        *self.data.play_days.entry(chrono::Local::now().format("%Y-%m-%d").to_string()).or_insert(0) += minutes;
        *self.data.sessions.entry(key.into()).or_insert(0) += 1;
        let l = self.data.longest.entry(key.into()).or_insert(0); *l = (*l).max(minutes);
        self.save();
    }
    /// Un réglage a changé sur ce PC (pour la synchronisation avec le compte Pulse).
    pub fn touch_settings(&mut self) { self.data.settings.changed_at = crate::model::now_ms(); }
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reglages_du_compte_plus_recents_seulement() {
        let mut pc = StoreData::default();
        pc.settings.changed_at = 100;
        pc.settings.steam_api_key = "secret".into();
        let mut other = StoreData::default();
        other.settings.changed_at = 200;
        other.settings.dl_limit = 20;
        other.settings.channel = Some("beta".into());
        other.settings.steam_api_key = "autre".into();
        other.preferred.insert("rocketleague".into(), "epic:Sugar".into());
        let v = other.portable_settings();
        assert!(v.to_string().find("autre").is_none(), "jamais de clé dans le compte");
        assert!(pc.apply_portable(&v));
        assert_eq!(pc.settings.dl_limit, 20);
        assert!(pc.beta());
        assert_eq!(pc.settings.steam_api_key, "secret");
        assert_eq!(pc.preferred.get("rocketleague").map(String::as_str), Some("epic:Sugar"));
        // Plus ancien que le PC : ignoré.
        other.settings.changed_at = 150;
        other.settings.dl_limit = 5;
        assert!(!pc.apply_portable(&other.portable_settings()));
        assert_eq!(pc.settings.dl_limit, 20);
    }
}
