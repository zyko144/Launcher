//! Images de chaque jeu : couverture (portrait), fond (hero), logo, et fond choisi par le joueur.
//! Ordre : cache local de Steam → CDN Steam → images Epic → même jeu sur le magasin Steam → SteamGridDB.
//! Tout est téléchargé une fois dans le dossier de Pulse. Sans rien trouvé, l'interface dessine une couverture.
use crate::model::{now_ms, ArtView, Game};
use crate::text::norm_title;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub const KINDS: [&str; 3] = ["cover", "hero", "logo"];

pub fn safe_key(key: &str) -> String {
    key.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-' { c.to_ascii_lowercase() } else { '_' }).collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TitleInfo { pub name: Option<String>, #[serde(rename = "type")] pub kind: Option<String> }

pub type OnUpdate = Arc<dyn Fn(&str) + Send + Sync>;

pub struct Artwork {
    pub dir: PathBuf,
    /// Début des adresses servies à l'interface (ex. http://pulse-art.localhost/img/).
    pub url_base: String,
    pub client: reqwest::Client,
    pub sgdb_key: Arc<dyn Fn() -> String + Send + Sync>,
    pub on_update: Mutex<Option<OnUpdate>>,
    queue: Mutex<VecDeque<Game>>,
    pending: Mutex<HashSet<String>>,
    /// Images connues de chaque jeu, gardées en mémoire : la bibliothèque est réaffichée souvent,
    /// sans relire le disque pour chaque jeu à chaque fois.
    seen: Mutex<HashMap<String, ArtView>>,
    active: Mutex<usize>,
    titles: Mutex<HashMap<String, Value>>,
    rt: tokio::runtime::Handle,
    pub log: Arc<dyn Fn(String) + Send + Sync>,
    pub steam_path: Mutex<Option<PathBuf>>,
}

impl Artwork {
    pub fn new(dir: PathBuf, url_base: String, client: reqwest::Client, sgdb_key: Arc<dyn Fn() -> String + Send + Sync>, rt: tokio::runtime::Handle, log: Arc<dyn Fn(String) + Send + Sync>) -> Arc<Self> {
        let _ = fs::create_dir_all(&dir);
        let titles = fs::read_to_string(dir.join("titles.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        Arc::new(Artwork { dir, url_base, client, sgdb_key, on_update: Mutex::new(None), queue: Mutex::new(VecDeque::new()), pending: Mutex::new(HashSet::new()), seen: Mutex::new(HashMap::new()), active: Mutex::new(0), titles: Mutex::new(titles), rt, log, steam_path: Mutex::new(None) })
    }

    fn game_dir(&self, key: &str) -> PathBuf { self.dir.join(safe_key(key)) }

    pub fn busy(&self) -> bool { *self.active.lock().unwrap() > 0 || !self.queue.lock().unwrap().is_empty() }

    /// Images d'un jeu changées sur le disque : relues au prochain affichage.
    fn forget(&self, key: &str) { self.seen.lock().unwrap().remove(key); }

    pub fn known(&self, key: &str) -> ArtView {
        if let Some(v) = self.seen.lock().unwrap().get(key) { return v.clone(); }
        let v = self.read_known(key);
        self.seen.lock().unwrap().insert(key.to_string(), v.clone());
        v
    }

    fn read_known(&self, key: &str) -> ArtView {
        let d = self.game_dir(key);
        let mut out = ArtView::default();
        let Ok(rd) = fs::read_dir(&d) else { return out };
        let files: Vec<String> = rd.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        for k in ["cover", "hero", "logo", "wallpaper"] {
            if let Some(f) = files.iter().find(|f| f.starts_with(&format!("{k}.")) && !f.ends_with(".tmp")) {
                let v = fs::metadata(d.join(f)).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
                let url = Some(format!("{}{}/{}?v={}", self.url_base, safe_key(key), f, v));
                match k { "cover" => out.cover = url, "hero" => out.hero = url, "logo" => out.logo = url, _ => out.wallpaper = url }
            }
        }
        if files.iter().any(|f| f == "done.json") {
            out.checked = true;
            out.at = fs::read_to_string(d.join("done.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v.get("at").and_then(|a| a.as_u64())).unwrap_or(0);
        }
        out
    }

    pub fn request(self: &Arc<Self>, game: &Game, force: bool) {
        if self.pending.lock().unwrap().contains(&game.key) { return; }
        let k = self.known(&game.key);
        if !force && k.checked && k.cover.is_some() && k.hero.is_some() { return; }
        // Recherche déjà faite sans tout trouver : on réessaie au plus une fois par jour.
        if !force && k.checked && now_ms().saturating_sub(k.at) < 86_400_000 { return; }
        self.pending.lock().unwrap().insert(game.key.clone());
        self.queue.lock().unwrap().push_back(game.clone());
        self.pump();
    }

    fn pump(self: &Arc<Self>) {
        loop {
            let g = {
                let mut active = self.active.lock().unwrap();
                if *active >= 6 { return; }
                let Some(g) = self.queue.lock().unwrap().pop_front() else { return };
                *active += 1;
                g
            };
            let me = self.clone();
            self.rt.spawn(async move {
                let key = g.key.clone();
                me.resolve(&g).await;
                *me.active.lock().unwrap() -= 1;
                me.pending.lock().unwrap().remove(&key);
                if let Some(cb) = me.on_update.lock().unwrap().clone() { cb(&key); }
                me.pump();
            });
        }
    }

    fn clear_kind(&self, key: &str, kind: &str) {
        if let Ok(rd) = fs::read_dir(self.game_dir(key)) {
            for e in rd.flatten() { if e.file_name().to_string_lossy().starts_with(&format!("{kind}.")) { let _ = fs::remove_file(e.path()); } }
        }
        self.forget(key);
    }

    pub async fn download(&self, url: &str, key: &str, kind: &str, auth: Option<&str>) -> bool {
        let mut req = self.client.get(url).header("User-Agent", "Pulse/0.5");
        if let Some(a) = auth { req = req.bearer_auth(a); }
        let Ok(res) = req.send().await else { return false };
        if !res.status().is_success() { return false; }
        let ctype = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
        if !ctype.starts_with("image/") { return false; }
        let Ok(bytes) = res.bytes().await else { return false };
        if bytes.len() < 2048 { return false; }
        let ext = if ctype.contains("png") { "png" } else if ctype.contains("webp") { "webp" } else { "jpg" };
        let d = self.game_dir(key);
        let _ = fs::create_dir_all(&d);
        self.clear_kind(key, kind);
        let file = d.join(format!("{kind}.{ext}"));
        let tmp = d.join(format!("{kind}.{ext}.tmp"));
        let ok = fs::write(&tmp, &bytes).is_ok() && fs::rename(&tmp, &file).is_ok();
        self.forget(key);
        ok
    }

    pub fn copy_local(&self, src: &Path, key: &str, kind: &str) -> bool {
        let d = self.game_dir(key);
        let _ = fs::create_dir_all(&d);
        let ext = src.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_else(|| "jpg".into());
        self.clear_kind(key, kind);
        let ok = fs::copy(src, d.join(format!("{kind}.{ext}"))).is_ok();
        self.forget(key);
        ok
    }

    /// Cache de Steam : ancien format <id>_library_600x900.jpg, nouveau <id>/<empreinte>/library_capsule.jpg.
    pub fn steam_local(steam: &Path, app_id: &str) -> HashMap<&'static str, PathBuf> {
        let base = steam.join("appcache").join("librarycache");
        let mut found: HashMap<&'static str, PathBuf> = HashMap::new();
        let want = |name: &str| -> Option<&'static str> {
            let n = name.to_lowercase();
            if n.starts_with("library_capsule") || n.starts_with("library_600x900") { Some("cover") }
            else if n.starts_with("library_hero") && !n.contains("blur") { Some("hero") }
            else if n.starts_with("logo") && n.ends_with(".png") { Some("logo") }
            else { None }
        };
        fn walk(dir: &Path, depth: u8, f: &mut dyn FnMut(&Path)) {
            let Ok(rd) = fs::read_dir(dir) else { return };
            for e in rd.flatten() {
                let p = e.path();
                if p.is_dir() { if depth < 2 { walk(&p, depth + 1, f); } } else { f(&p); }
            }
        }
        walk(&base.join(app_id), 0, &mut |p: &Path| {
            if let Some(k) = want(&p.file_name().unwrap_or_default().to_string_lossy()) { found.entry(k).or_insert(p.to_path_buf()); }
        });
        for (k, name) in [("cover", format!("{app_id}_library_600x900.jpg")), ("hero", format!("{app_id}_library_hero.jpg")), ("logo", format!("{app_id}_logo.png"))] {
            let p = base.join(&name);
            if !found.contains_key(k) && p.exists() { found.insert(k, p); }
        }
        found
    }

    async fn steam_cdn(&self, app_id: &str, key: &str, have: &mut HashMap<&'static str, bool>) {
        // Adresses officielles à jour (les nouveaux jeux ont des images dans des dossiers à part).
        if let Some(a) = crate::steamweb::assets(&self.client, &[app_id.to_string()]).await.remove(app_id) {
            for (kind, url) in [("cover", a.library.clone()), ("hero", a.hero.clone()), ("logo", a.logo.clone())] {
                if *have.get(kind).unwrap_or(&false) { continue; }
                if let Some(u) = url { if self.download(&u, key, kind, None).await { have.insert(kind, true); } }
            }
            if !have["hero"] && !have["cover"] { if let Some(u) = a.header.clone() { if self.download(&u, key, "hero", None).await { have.insert("hero", true); } } }
        }
        let files: [(&'static str, &[&str]); 3] = [("cover", &["library_600x900_2x.jpg", "library_600x900.jpg"]), ("hero", &["library_hero.jpg"]), ("logo", &["logo.png"])];
        let cdns = ["https://shared.akamai.steamstatic.com/store_item_assets/steam/apps", "https://cdn.cloudflare.steamstatic.com/steam/apps"];
        for (kind, names) in files {
            if *have.get(kind).unwrap_or(&false) { continue; }
            'outer: for n in names { for c in cdns { if self.download(&format!("{c}/{app_id}/{n}"), key, kind, None).await { have.insert(kind, true); break 'outer; } } }
        }
        if !have["hero"] && !have["cover"] {
            for c in cdns { if self.download(&format!("{c}/{app_id}/header.jpg"), key, "hero", None).await { have.insert("hero", true); break; } }
        }
    }

    fn save_titles(&self) {
        let t = self.titles.lock().unwrap();
        let _ = fs::write(self.dir.join("titles.json"), serde_json::to_vec(&*t).unwrap_or_default());
    }

    /// Même jeu trouvé sur le magasin Steam (pour les jeux des autres boutiques).
    pub async fn steam_search(&self, title: &str) -> Option<String> {
        let n = norm_title(title);
        if n.is_empty() { return None; }
        let ck = format!("s:{n}");
        if let Some(v) = self.titles.lock().unwrap().get(&ck) { return v.as_str().map(String::from); }
        let url = format!("https://store.steampowered.com/api/storesearch/?term={}&l=english&cc=FR", urlencoding::encode(title));
        let data: Value = self.client.get(url).send().await.ok()?.json().await.ok()?;
        let items = data.get("items").and_then(|i| i.as_array()).cloned().unwrap_or_default();
        let name_of = |it: &Value| norm_title(it.get("name").and_then(|n| n.as_str()).unwrap_or(""));
        let hit = items.iter().find(|it| name_of(it) == n).or_else(|| items.iter().find(|it| { let m = name_of(it); m.len() > 3 && (m.starts_with(&n) || n.starts_with(&m)) }));
        let id = hit.and_then(|h| h.get("id")).and_then(|i| i.as_u64()).map(|i| i.to_string());
        self.titles.lock().unwrap().insert(ck, id.clone().map(Value::String).unwrap_or(Value::Null));
        self.save_titles();
        id
    }

    async fn steam_grid_db(&self, g: &Game, key: &str, have: &mut HashMap<&'static str, bool>) {
        let api_key = (self.sgdb_key)();
        if api_key.is_empty() { return; }
        let api = |p: String| {
            let c = self.client.clone();
            let k = api_key.clone();
            let log = self.log.clone();
            async move {
                let r = c.get(format!("https://www.steamgriddb.com/api/v2/{p}")).bearer_auth(k).send().await.ok()?;
                if !r.status().is_success() { log(format!("steamgriddb {} {p}", r.status())); return None; }
                r.json::<Value>().await.ok()?.get("data").cloned()
            }
        };
        let reference = if g.platform == "steam" { format!("steam/{}", g.store_id) } else {
            let title = g.title.clone().unwrap_or_default();
            let Some(list) = api(format!("search/autocomplete/{}", urlencoding::encode(&title))).await.and_then(|v| v.as_array().cloned()) else { return };
            if list.is_empty() { return; }
            let n = norm_title(&title);
            let nm = |x: &Value| norm_title(x.get("name").and_then(|s| s.as_str()).unwrap_or(""));
            let pick = list.iter().find(|x| nm(x) == n).or_else(|| list.iter().find(|x| nm(x).starts_with(&n))).unwrap_or(&list[0]);
            format!("game/{}", pick.get("id").and_then(|i| i.as_u64()).unwrap_or(0))
        };
        for (kind, path) in [("cover", format!("grids/{reference}?dimensions=600x900,342x482,660x930&types=static")), ("hero", format!("heroes/{reference}?types=static")), ("logo", format!("logos/{reference}?types=static"))] {
            if have[kind] { continue; }
            let Some(list) = api(path).await.and_then(|v| v.as_array().cloned()) else { continue };
            if let Some(u) = list.iter().find_map(|x| x.get("url").and_then(|u| u.as_str())) {
                if self.download(u, key, kind, None).await { have.insert(kind, true); }
            }
        }
    }

    pub async fn resolve(&self, g: &Game) {
        let key = g.key.as_str();
        let k = self.known(key);
        let mut have: HashMap<&'static str, bool> = HashMap::from([("cover", k.cover.is_some()), ("hero", k.hero.is_some()), ("logo", k.logo.is_some())]);
        if g.platform == "steam" {
            let sp = self.steam_path.lock().unwrap().clone();
            if let Some(sp) = sp {
                for (kind, p) in Self::steam_local(&sp, &g.store_id) { if !have[kind] { have.insert(kind, self.copy_local(&p, key, kind)); } }
            }
            if have.values().any(|v| !v) { self.steam_cdn(&g.store_id, key, &mut have).await; }
        }
        if let Some(ra) = &g.remote_art {
            for (kind, u) in [("cover", &ra.cover), ("hero", &ra.hero), ("logo", &ra.logo)] {
                if let Some(u) = u { if !have[kind] && self.download(u, key, kind, None).await { have.insert(kind, true); } }
            }
        }
        if (!have["cover"] || !have["hero"]) && g.platform != "steam" {
            if let Some(t) = &g.title { if let Some(id) = self.steam_search(t).await { self.steam_cdn(&id, key, &mut have).await; } }
        }
        if have.values().any(|v| !v) { self.steam_grid_db(g, key, &mut have).await; }
        let d = self.game_dir(key);
        let _ = fs::create_dir_all(&d);
        let _ = fs::write(d.join("done.json"), serde_json::json!({ "at": now_ms() }).to_string());
        self.forget(key);
    }

    /// Fond choisi : capture (https), image de Pulse, ou fichier du PC. None = fond par défaut.
    pub async fn set_wallpaper(&self, key: &str, source: Option<&str>) -> bool {
        let Some(src) = source else { self.clear_kind(key, "wallpaper"); return true };
        if src.starts_with("https://") { return self.download(src, key, "wallpaper", None).await; }
        if let Some(rest) = src.strip_prefix(&self.url_base) {
            let rel = rest.split('?').next().unwrap_or("");
            let p = self.dir.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
            if !p.starts_with(&self.dir) || rel.contains("..") { return false; }
            return self.copy_local(&p, key, "wallpaper");
        }
        let p = Path::new(src);
        let ok_ext = p.extension().map(|e| matches!(e.to_string_lossy().to_lowercase().as_str(), "jpg" | "jpeg" | "png" | "webp")).unwrap_or(false);
        p.exists() && ok_ext && self.copy_local(p, key, "wallpaper")
    }

    /// Nom et type d'un jeu Steam (le client ne garde pas le nom des jeux désinstallés en clair).
    /// None = réessayer plus tard (Steam limite les demandes).
    pub async fn steam_title(&self, app_id: &str) -> Option<TitleInfo> {
        let ck = format!("t:{app_id}");
        if let Some(v) = self.titles.lock().unwrap().get(&ck).cloned() { return serde_json::from_value(v).ok(); }
        let res = self.client.get(format!("https://store.steampowered.com/api/appdetails?appids={app_id}&filters=basic&l=english")).send().await.ok()?;
        if res.status().as_u16() == 429 || !res.status().is_success() { return None; }
        let data: Value = res.json().await.ok()?;
        let d = data.get(app_id)?;
        let info = if d.get("success").and_then(|s| s.as_bool()) == Some(true) {
            TitleInfo { name: d.pointer("/data/name").and_then(|v| v.as_str()).map(String::from), kind: d.pointer("/data/type").and_then(|v| v.as_str()).map(String::from) }
        } else { TitleInfo { name: None, kind: Some("unknown".into()) } };
        self.titles.lock().unwrap().insert(ck, serde_json::to_value(&info).unwrap());
        self.save_titles();
        Some(info)
    }

    /// Noms de plusieurs jeux d'un coup (service du magasin Steam, sans limite serrée).
    pub async fn steam_titles(&self, ids: &[String]) -> usize {
        let got = crate::steamweb::assets(&self.client, ids).await;
        let n = got.len();
        {
            let mut t = self.titles.lock().unwrap();
            for (id, a) in got {
                let kind = match a.kind { Some(0) | None => "game", _ => "other" };
                t.insert(format!("t:{id}"), serde_json::to_value(TitleInfo { name: a.name, kind: Some(kind.into()) }).unwrap());
            }
        }
        if n > 0 { self.save_titles(); }
        n
    }

    pub fn cached_title(&self, app_id: &str) -> Option<TitleInfo> {
        self.titles.lock().unwrap().get(&format!("t:{app_id}")).cloned().and_then(|v| serde_json::from_value(v).ok())
    }
}
