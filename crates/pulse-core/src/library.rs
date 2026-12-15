//! Réunit les jeux de toutes les boutiques. Démarrage instantané : la dernière liste est gardée sur le disque
//! et affichée tout de suite, puis chaque boutique est relue en parallèle et ajoutée dès qu'elle répond.
use crate::artwork::Artwork;
use crate::model::{Game, GameView, Launch, Variant};
use crate::store::LocalStore;
use crate::stores::{disk, epic, gog, steam, steam_account, uninstall};
use crate::text::norm_title;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub const PLATFORM_ORDER: [&str; 8] = ["steam", "epic", "gog", "ea", "ubisoft", "rockstar", "battlenet", "riot"];

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Cache { by_store: BTreeMap<String, Vec<Game>>, steam_path: Option<PathBuf>, disk: disk::DiskScan }

pub struct Library {
    pub store: Arc<Mutex<LocalStore>>,
    pub artwork: Arc<Artwork>,
    pub demo_dir: Option<PathBuf>,
    cache_file: PathBuf,
    by_store: Mutex<BTreeMap<String, Vec<Game>>>,
    pub games: Mutex<Vec<Game>>,
    pub steam_path: Mutex<Option<PathBuf>>,
    pub disk: Mutex<disk::DiskScan>,
    disk_running: Mutex<bool>,
    scanning: tokio::sync::Mutex<()>,
    titles_running: Mutex<bool>,
    pub on_update: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
    pub legendary: Mutex<Option<crate::stores::legendary::Legendary>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryView { pub games: Vec<GameView>, pub platforms: Platforms, pub demo: bool }

#[derive(Debug, Clone, Serialize)]
pub struct Platforms { pub detected: BTreeMap<String, usize> }

impl Library {
    pub fn new(store: Arc<Mutex<LocalStore>>, artwork: Arc<Artwork>, demo_dir: Option<PathBuf>, cache_file: PathBuf) -> Arc<Self> {
        let lib = Arc::new(Library { store, artwork, demo_dir, cache_file, by_store: Mutex::new(BTreeMap::new()), games: Mutex::new(vec![]), steam_path: Mutex::new(None), disk: Mutex::new(disk::DiskScan::default()), disk_running: Mutex::new(false), scanning: tokio::sync::Mutex::new(()), titles_running: Mutex::new(false), on_update: Mutex::new(None), legendary: Mutex::new(None) });
        if let Some(c) = fs::read_to_string(&lib.cache_file).ok().and_then(|t| serde_json::from_str::<Cache>(&t).ok()) {
            *lib.by_store.lock().unwrap() = c.by_store;
            *lib.disk.lock().unwrap() = c.disk;
            *lib.steam_path.lock().unwrap() = c.steam_path.clone();
            *lib.artwork.steam_path.lock().unwrap() = c.steam_path;
            lib.rebuild();
        }
        lib
    }

    fn notify(&self) { if let Some(cb) = self.on_update.lock().unwrap().clone() { cb(); } }

    fn save_cache(&self) {
        let c = Cache { by_store: self.by_store.lock().unwrap().clone(), steam_path: self.steam_path.lock().unwrap().clone(), disk: self.disk.lock().unwrap().clone() };
        let tmp = self.cache_file.with_extension("json.tmp");
        if let Some(d) = self.cache_file.parent() { let _ = fs::create_dir_all(d); }
        if fs::write(&tmp, serde_json::to_vec(&c).unwrap_or_default()).is_ok() { let _ = fs::rename(&tmp, &self.cache_file); }
    }

    pub fn rebuild(&self) {
        let by = self.by_store.lock().unwrap().clone();
        let accounts = self.store.lock().unwrap().data.steam_accounts.clone();
        let mut steam_games: BTreeMap<String, Game> = by.get("steam").cloned().unwrap_or_default().into_iter().map(|g| (g.store_id.clone(), g)).collect();
        // Jeux de tous les comptes Steam reliés : ajoutés (installables) même s'ils n'ont jamais été lancés ici.
        let mut minutes: HashMap<String, u64> = HashMap::new();
        for a in &accounts {
            for o in &a.owned {
                *minutes.entry(o.id.clone()).or_insert(0) += o.minutes;
                if let Some(g) = steam_games.get_mut(&o.id) {
                    if g.title.is_none() && !o.name.is_empty() { g.title = Some(o.name.clone()); g.needs_title = false; }
                    continue;
                }
                steam_games.insert(o.id.clone(), Game {
                    key: format!("steam:{}", o.id), platform: "steam".into(), store_id: o.id.clone(),
                    title: if o.name.is_empty() { None } else { Some(o.name.clone()) }, needs_title: o.name.is_empty(), installed: false,
                    launch: Some(Launch::new("steam", format!("steam://rungameid/{}", o.id))), install: Some(Launch::new("steam", format!("steam://install/{}", o.id))),
                    ..Default::default()
                });
            }
        }
        // Heures officielles de Steam quand on les a (somme des comptes), sinon celles du PC.
        for (id, m) in minutes { if let Some(g) = steam_games.get_mut(&id) { if m > 0 { g.playtime_store_minutes = m; } } }
        let mut all: Vec<Game> = steam_games.into_values().collect();
        // Epic : la liste du compte relié à Pulse d'abord, complétée par ce que le launcher Epic a installé.
        let mut epic: BTreeMap<String, Game> = by.get("legendary").cloned().unwrap_or_default().into_iter().map(|g| (g.store_id.to_lowercase(), g)).collect();
        for g in by.get("epic").cloned().unwrap_or_default() {
            match epic.get_mut(&g.store_id.to_lowercase()) {
                Some(l) => {
                    if !l.installed && g.installed { l.installed = true; l.install_dir = g.install_dir.clone(); l.size_bytes = g.size_bytes; l.launch = g.launch.clone(); }
                    if l.remote_art.is_none() { l.remote_art = g.remote_art.clone(); }
                }
                None => { epic.insert(g.store_id.to_lowercase(), g); }
            }
        }
        all.extend(epic.into_values());
        for k in ["gog", "other"] { all.extend(by.get(k).cloned().unwrap_or_default()); }
        for g in all.iter_mut() {
            if g.needs_title {
                if let Some(t) = self.artwork.cached_title(&g.store_id) {
                    g.needs_title = false;
                    match (t.name, t.kind.as_deref()) { (Some(n), Some("game")) | (Some(n), None) => g.title = Some(n), _ => g.hidden_non_game = true }
                }
            }
        }
        *self.games.lock().unwrap() = all;
    }

    pub async fn scan(self: &Arc<Self>) {
        self.scan_inner().await;
        // Scan complet des disques : une fois par jour en arrière-plan (ou sur demande).
        let stale = crate::model::now_ms().saturating_sub(self.disk.lock().unwrap().at) > 86_400_000;
        if self.demo_dir.is_none() && stale && self.store.lock().unwrap().data.full_scan() { let me = self.clone(); tokio::spawn(async move { me.scan_disks().await; }); }
    }

    async fn scan_inner(self: &Arc<Self>) {
        let Ok(_guard) = self.scanning.try_lock() else {
            // Une lecture est déjà en cours : on attend sa fin.
            let _g = self.scanning.lock().await;
            return;
        };
        let demo = self.demo_dir.clone();
        let account_dirs: Vec<String> = self.store.lock().unwrap().data.steam_accounts.iter().filter_map(|a| steam_account::account_id(&a.steam_id)).collect();
        let found = self.disk.lock().unwrap().clone();
        let mut tasks = vec![];
        for k in ["steam", "epic", "gog", "other"] {
            let me = self.clone();
            let demo = demo.clone();
            let account_dirs = account_dirs.clone();
            let found = found.clone();
            tasks.push(tokio::task::spawn_blocking(move || {
                let (games, sp): (Vec<Game>, Option<Option<PathBuf>>) = match (k, &demo) {
                    ("steam", d) => { let r = steam::scan(d.as_ref().map(|d| d.join("Steam")).as_deref(), &account_dirs, &found.steam_libraries); (r.games, Some(r.steam_path)) }
                    ("epic", d) => (epic::scan(d.as_ref().map(|d| d.join("Epic")).as_deref(), &found.epic_dirs), None),
                    ("gog", None) => {
                        let mut g = gog::scan();
                        for x in &found.gog { if !g.iter().any(|y| y.key == x.key) { g.push(x.clone()); } }
                        (g, None)
                    }
                    ("other", None) => (uninstall::scan(), None),
                    ("other", Some(d)) => (demo_others(d), None),
                    _ => (vec![], None),
                };
                me.by_store.lock().unwrap().insert(k.to_string(), games);
                if let Some(sp) = sp { *me.steam_path.lock().unwrap() = sp.clone(); *me.artwork.steam_path.lock().unwrap() = sp; }
                me.rebuild();
                me.notify();
            }));
        }
        for t in tasks { let _ = t.await; }
        // Compte Epic relié à Pulse : jeux possédés et installés par Pulse.
        let leg = self.legendary.lock().unwrap().clone();
        let linked = self.store.lock().unwrap().data.epic_account.is_some();
        if let (Some(l), true, None) = (leg, linked, &self.demo_dir) {
            let games = l.games().await;
            if !games.is_empty() { self.by_store.lock().unwrap().insert("legendary".into(), games); }
        } else if !linked { self.by_store.lock().unwrap().remove("legendary"); }
        self.rebuild();
        self.notify();
        self.save_cache();
        let me = self.clone();
        tokio::spawn(async move { me.resolve_titles().await });
    }

    /// Parcourt tous les disques puis relit les boutiques avec ce qui a été trouvé.
    pub async fn scan_disks(self: &Arc<Self>) {
        { let mut r = self.disk_running.lock().unwrap(); if *r { return; } *r = true; }
        let found = tokio::task::spawn_blocking(|| disk::scan(&disk::drives())).await.unwrap_or_default();
        *self.disk.lock().unwrap() = found;
        *self.disk_running.lock().unwrap() = false;
        self.save_cache();
        self.scan_inner().await;
    }

    pub fn disk_status(&self) -> (bool, u64, usize, usize, usize) {
        let d = self.disk.lock().unwrap();
        (*self.disk_running.lock().unwrap(), d.at, d.steam_libraries.len(), d.epic_dirs.len(), d.gog.len())
    }

    /// Jeux Steam désinstallés sans nom connu : demandés au magasin Steam, petit à petit.
    pub async fn resolve_titles(self: &Arc<Self>) {
        { let mut r = self.titles_running.lock().unwrap(); if *r { return; } *r = true; }
        let ids: Vec<String> = self.games.lock().unwrap().iter().filter(|g| g.needs_title).map(|g| g.store_id.clone()).collect();
        for id in ids {
            match self.artwork.steam_title(&id).await {
                None => tokio::time::sleep(std::time::Duration::from_secs(30)).await,
                Some(_) => { self.rebuild(); self.notify(); tokio::time::sleep(std::time::Duration::from_millis(400)).await; }
            }
        }
        self.save_cache();
        *self.titles_running.lock().unwrap() = false;
    }

    pub fn find(&self, key: &str) -> Option<Game> { self.games.lock().unwrap().iter().find(|g| g.key == key).cloned() }

    /// Un même jeu sur deux boutiques : une seule carte (la copie installée d'abord).
    fn merged(&self) -> Vec<(Game, Vec<Game>)> {
        let disabled = self.store.lock().unwrap().data.settings.disabled_platforms.clone();
        let games: Vec<Game> = self.games.lock().unwrap().iter().filter(|g| !disabled.contains(&g.platform)).cloned().collect();
        let mut by: HashMap<String, Vec<Game>> = HashMap::new();
        let mut order: Vec<String> = vec![];
        for g in games {
            let Some(t) = &g.title else { continue };
            if g.hidden_non_game { continue; }
            let n = { let n = norm_title(t); if n.is_empty() { g.key.clone() } else { n } };
            if !by.contains_key(&n) { order.push(n.clone()); }
            by.entry(n).or_default().push(g);
        }
        // Copie lancée par défaut : celle choisie par le joueur, sinon la copie installée où il a le plus joué.
        let data = self.store.lock().unwrap().data.clone();
        let hours = |g: &Game| g.playtime_store_minutes.max(*data.playtime.get(&g.key).unwrap_or(&0));
        let rank = |g: &Game| ((if g.installed { 0u64 } else { 1 }), u64::MAX - hours(g), PLATFORM_ORDER.iter().position(|p| *p == g.platform).unwrap_or(0));
        order.into_iter().filter_map(|n| {
            let mut list = by.remove(&n)?;
            list.sort_by_key(|g| rank(g));
            if let Some(pref) = data.preferred.get(&n) {
                if let Some(i) = list.iter().position(|g| &g.key == pref) { let g = list.remove(i); list.insert(0, g); }
            }
            let main = list.remove(0);
            Some((main, list))
        }).collect()
    }

    pub fn view(&self) -> LibraryView {
        let s = self.store.lock().unwrap().data.clone();
        let linked: Vec<String> = s.steam_accounts.iter().map(|a| a.steam_id.clone()).collect();
        let owned_ids: std::collections::HashMap<String, String> = s.steam_accounts.iter().flat_map(|a| a.owned.iter().map(move |o| (o.id.clone(), a.persona.clone()))).collect();
        // On ne dit « pas à toi » que si la liste complète de chaque compte relié a bien été lue.
        let lists_complete = !s.steam_accounts.is_empty() && s.steam_accounts.iter().all(|a| a.error.is_none() && !a.owned.is_empty());
        let sp = self.steam_path.lock().unwrap().clone();
        let personas: std::collections::HashMap<String, String> = steam_account::local_accounts(sp.as_deref()).into_iter().map(|a| (a.steam_id, a.persona)).collect();
        let mut detected: BTreeMap<String, usize> = BTreeMap::new();
        let mut out: Vec<GameView> = self.merged().into_iter().map(|(g, twins)| {
            let art = self.artwork.known(&g.key);
            if !art.checked || art.cover.is_none() || art.hero.is_none() { self.artwork.request(&g, false); }
            let mut keys = vec![g.key.clone()];
            keys.extend(twins.iter().map(|t| t.key.clone()));
            let all: Vec<&Game> = std::iter::once(&g).chain(twins.iter()).collect();
            let playtime = keys.iter().map(|k| *s.playtime.get(k).unwrap_or(&0)).chain(all.iter().map(|x| x.playtime_store_minutes)).max().unwrap_or(0);
            let last_played = keys.iter().filter_map(|k| s.last_played.get(k).cloned()).chain(all.iter().filter_map(|x| x.last_played_store.clone())).max();
            let mut also: Vec<String> = twins.iter().map(|t| t.platform.clone()).filter(|p| *p != g.platform).collect();
            also.dedup();
            GameView {
                key: g.key.clone(), title: g.title.clone().unwrap_or_default(), platform: g.platform.clone(), also_on: also,
                installed: g.installed, installing: g.installing, can_install: g.install.is_some(), can_launch: g.launch.is_some(),
                size_bytes: g.size_bytes, install_dir: g.install_dir.clone(), playtime, last_played,
                favorite: keys.iter().any(|k| s.favorites.contains_key(k)),
                owned: if g.platform != "steam" { None } else if owned_ids.contains_key(&g.store_id) || g.owner.as_ref().map(|o| linked.contains(o)).unwrap_or(false) || g.playtime_store_minutes > 0 { Some(true) } else if lists_complete && !g.installed { Some(false) } else { None },
                account: if g.platform != "steam" { None } else { owned_ids.get(&g.store_id).cloned().or_else(|| g.owner.as_ref().and_then(|o| personas.get(o).cloned())) },
                other_account: g.platform == "steam" && g.installed && !owned_ids.contains_key(&g.store_id) && g.owner.as_ref().map(|o| !linked.is_empty() && !linked.contains(o)).unwrap_or(false),
                variants: if twins.is_empty() { vec![] } else { std::iter::once(&g).chain(twins.iter()).map(|x| Variant { key: x.key.clone(), platform: x.platform.clone(), installed: x.installed }).collect() },
                art,
            }
        }).collect();
        for g in self.games.lock().unwrap().iter().filter(|g| g.title.is_some() && !g.hidden_non_game) { *detected.entry(g.platform.clone()).or_insert(0) += 1; }
        out.sort_by(|a, b| b.last_played.cmp(&a.last_played).then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase())));
        LibraryView { games: out, platforms: Platforms { detected }, demo: self.demo_dir.is_some() }
    }

    /// Le joueur choisit la boutique qui lance ce jeu.
    pub fn prefer(&self, key: &str) {
        let Some(g) = self.find(key) else { return };
        let Some(t) = g.title.as_deref() else { return };
        let mut s = self.store.lock().unwrap();
        s.data.preferred.insert(norm_title(t), key.to_string());
        s.save();
    }

    pub fn missing_art(self: &Arc<Self>) {
        let games = self.games.lock().unwrap().clone();
        for g in games.iter().filter(|g| g.title.is_some() && !g.hidden_non_game) {
            let k = self.artwork.known(&g.key);
            if k.cover.is_none() || k.hero.is_none() || k.logo.is_none() { self.artwork.request(g, true); }
        }
    }
}

fn demo_others(d: &Path) -> Vec<Game> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct D { key: String, platform: String, store_id: String, title: String, installed: bool }
    let list: Vec<D> = fs::read_to_string(d.join("others.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    list.into_iter().map(|x| Game { key: x.key, platform: x.platform, store_id: x.store_id, title: Some(x.title), installed: x.installed, launch: Some(Launch::new("uri", "about:blank")), ..Default::default() }).collect()
}
