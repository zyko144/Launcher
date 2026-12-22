//! Roblox dans Pulse : Pulse installe et met à jour lui-même le moteur officiel de Roblox
//! (depuis les serveurs de Roblox, comme le fait l'installateur officiel), puis lance les jeux
//! directement, sans passer par le site ni par le launcher Roblox.
//! Le jeu tourne toujours sur le vrai client Roblox : aucun risque pour le compte.
use md5::{Digest, Md5};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

const VERSION_URL: &str = "https://clientsettingscdn.roblox.com/v2/client-version/WindowsPlayer";
const CDN: &str = "https://setup.rbxcdn.com/channel/common";
const EXE: &str = "RobloxPlayerBeta.exe";
const APP_SETTINGS: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\r\n<Settings>\r\n\t<ContentFolder>content</ContentFolder>\r\n\t<BaseUrl>http://www.roblox.com</BaseUrl>\r\n</Settings>\r\n";

/// Où chaque paquet du moteur doit être extrait (même carte que l'installateur officiel).
fn package_dir(name: &str) -> Option<&'static str> {
    Some(match name {
        "RobloxApp.zip" | "Libraries.zip" | "redist.zip" | "WebView2.zip" => "",
        "shaders.zip" => "shaders",
        "ssl.zip" => "ssl",
        "content-avatar.zip" => "content/avatar",
        "content-configs.zip" => "content/configs",
        "content-fonts.zip" => "content/fonts",
        "content-sky.zip" => "content/sky",
        "content-sounds.zip" => "content/sounds",
        "content-textures2.zip" => "content/textures",
        "content-models.zip" => "content/models",
        "content-textures3.zip" => "PlatformContent/pc/textures",
        "content-terrain.zip" => "PlatformContent/pc/terrain",
        "content-platform-fonts.zip" => "PlatformContent/pc/fonts",
        "content-platform-dictionaries.zip" => "PlatformContent/pc/shared_compression_dictionaries",
        "extracontent-luapackages.zip" => "ExtraContent/LuaPackages",
        "extracontent-translations.zip" => "ExtraContent/translations",
        "extracontent-models.zip" => "ExtraContent/models",
        "extracontent-textures.zip" => "ExtraContent/textures",
        "extracontent-places.zip" => "ExtraContent/places",
        _ => return None,
    })
}

/// Jeux mis en avant quand on n'a rien cherché (identifiants de lieu publics).
const POPULAR: &[u64] = &[
    4924922222, 920587237, 2753915549, 606849621, 142823291, 286090429, 6516141723, 1962086868,
    735030788, 537413528, 189707, 13822889, 370731277, 3956818381,
];

#[derive(Clone, Debug, PartialEq)]
pub struct Package { pub name: String, pub md5: String, pub packed: u64 }

/// Lit `rbxPkgManifest.txt` (v0 : nom, md5, taille compressée, taille, par blocs de 4 lignes).
pub fn parse_manifest(text: &str) -> Result<Vec<Package>, String> {
    let mut lines = text.lines().map(str::trim);
    if lines.next() != Some("v0") { return Err("Manifeste Roblox inconnu".into()); }
    let mut out = Vec::new();
    loop {
        let (Some(name), Some(md5), Some(packed), Some(_size)) = (lines.next(), lines.next(), lines.next(), lines.next()) else { break };
        if name.is_empty() || name == "RobloxPlayerLauncher.exe" { break; }
        out.push(Package { name: name.into(), md5: md5.to_lowercase(), packed: packed.parse().unwrap_or(0) });
    }
    if out.is_empty() { return Err("Manifeste Roblox vide".into()); }
    Ok(out)
}

#[derive(Serialize, Deserialize, Default)]
struct InstallState { version: String }

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RobloxGame { pub place_id: u64, pub universe_id: u64, pub name: String, pub players: u64, pub creator: String, pub image: Option<String> }

pub struct Roblox {
    pub dir: PathBuf,
    client: reqwest::Client,
    busy: tokio::sync::Mutex<()>,
    universes: std::sync::Mutex<HashMap<u64, u64>>,
}

impl Roblox {
    pub fn new(dir: PathBuf) -> Self {
        // Pas de délai total : le plus gros paquet fait ~100 Mo.
        let client = reqwest::Client::builder().user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Pulse").connect_timeout(Duration::from_secs(15)).build().unwrap_or_default();
        Self { dir, client, busy: tokio::sync::Mutex::new(()), universes: Default::default() }
    }

    fn state(&self) -> InstallState { std::fs::read(self.dir.join("state.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default() }
    fn version_dir(&self, v: &str) -> PathBuf { self.dir.join("Versions").join(v) }

    /// Version installée par Pulse, si le moteur est bien là.
    pub fn installed(&self) -> Option<String> {
        let v = self.state().version;
        (!v.is_empty() && self.version_dir(&v).join(EXE).is_file()).then_some(v)
    }

    pub async fn latest(&self) -> Result<String, String> {
        let j: Value = self.client.get(VERSION_URL).timeout(Duration::from_secs(20)).send().await.map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
        j["clientVersionUpload"].as_str().filter(|v| v.starts_with("version-")).map(String::from).ok_or_else(|| "Version Roblox introuvable".into())
    }

    pub async fn status(&self) -> Value {
        let installed = self.installed();
        let latest = self.latest().await.ok();
        json!({ "installed": installed.is_some(), "version": installed, "upToDate": installed.is_some() && (latest.is_none() || latest == installed) })
    }

    /// Installe ou met à jour le moteur si besoin ; renvoie le chemin de l'exécutable.
    pub async fn ensure(&self, progress: &(dyn Fn(f64, &str) + Send + Sync)) -> Result<PathBuf, String> {
        let _lock = self.busy.lock().await;
        let current = self.installed();
        let latest = match self.latest().await {
            Ok(v) => v,
            // Hors ligne : on garde la version installée.
            Err(e) => return current.map(|v| self.version_dir(&v).join(EXE)).ok_or(format!("Impossible de joindre Roblox ({e})")),
        };
        if current.as_deref() == Some(latest.as_str()) { return Ok(self.version_dir(&latest).join(EXE)); }
        progress(0.0, if current.is_some() { "Mise à jour de Roblox…" } else { "Installation de Roblox…" });
        let manifest = self.get_text(&format!("{CDN}/{latest}-rbxPkgManifest.txt")).await?;
        let packages: Vec<Package> = parse_manifest(&manifest)?.into_iter().filter(|p| package_dir(&p.name).is_some()).collect();
        let total: u64 = packages.iter().map(|p| p.packed).sum::<u64>().max(1);
        let part = self.dir.join("Versions").join(format!("{latest}.part"));
        let _ = std::fs::remove_dir_all(&part);
        std::fs::create_dir_all(&part).map_err(|e| e.to_string())?;
        let mut done = 0u64;
        for p in &packages {
            let zip_path = part.join(format!("_{}", p.name));
            self.download(&format!("{CDN}/{latest}-{}", p.name), &zip_path, &p.md5, |n| {
                progress(((done + n) as f64 / total as f64 * 100.0).min(99.0), "Téléchargement de Roblox…");
            }).await?;
            done += p.packed;
            let target = part.join(package_dir(&p.name).unwrap_or(""));
            let zp = zip_path.clone();
            tokio::task::spawn_blocking(move || extract(&zp, &target)).await.map_err(|e| e.to_string())??;
            let _ = std::fs::remove_file(&zip_path);
        }
        std::fs::write(part.join("AppSettings.xml"), APP_SETTINGS).map_err(|e| e.to_string())?;
        if !part.join(EXE).is_file() { return Err("Le moteur Roblox téléchargé est incomplet".into()); }
        let final_dir = self.version_dir(&latest);
        let _ = std::fs::remove_dir_all(&final_dir);
        std::fs::rename(&part, &final_dir).map_err(|e| e.to_string())?;
        std::fs::write(self.dir.join("state.json"), serde_json::to_vec(&InstallState { version: latest.clone() }).unwrap_or_default()).map_err(|e| e.to_string())?;
        // Anciennes versions : supprimées (sauf si Roblox tourne encore dessus, ça échoue sans gêner).
        if let Ok(rd) = std::fs::read_dir(self.dir.join("Versions")) {
            for e in rd.flatten() { if e.file_name().to_string_lossy() != latest { let _ = std::fs::remove_dir_all(e.path()); } }
        }
        progress(100.0, "Roblox est prêt");
        Ok(final_dir.join(EXE))
    }

    async fn get_text(&self, url: &str) -> Result<String, String> {
        let r = self.client.get(url).timeout(Duration::from_secs(30)).send().await.map_err(|e| e.to_string())?;
        if !r.status().is_success() { return Err(format!("Roblox a répondu {}", r.status())); }
        r.text().await.map_err(|e| e.to_string())
    }

    async fn download(&self, url: &str, to: &Path, md5: &str, on: impl Fn(u64)) -> Result<(), String> {
        let mut last = String::new();
        for _ in 0..3 {
            match self.try_download(url, to, md5, &on).await { Ok(()) => return Ok(()), Err(e) => last = e }
        }
        Err(last)
    }

    async fn try_download(&self, url: &str, to: &Path, md5: &str, on: &impl Fn(u64)) -> Result<(), String> {
        let mut r = self.client.get(url).send().await.map_err(|e| e.to_string())?;
        if !r.status().is_success() { return Err(format!("Roblox a répondu {}", r.status())); }
        let mut f = std::fs::File::create(to).map_err(|e| e.to_string())?;
        let mut h = Md5::new();
        let mut n = 0u64;
        while let Some(chunk) = r.chunk().await.map_err(|e| e.to_string())? {
            h.update(&chunk);
            f.write_all(&chunk).map_err(|e| e.to_string())?;
            n += chunk.len() as u64;
            on(n);
        }
        let got = h.finalize().iter().map(|b| format!("{b:02x}")).collect::<String>();
        if got != md5 { return Err("Fichier Roblox corrompu, nouvel essai".into()); }
        Ok(())
    }

    /// Lance Roblox : un jeu précis (lien profond officiel), ou l'appli Roblox seule.
    pub fn launch(&self, exe: &Path, place_id: Option<u64>) -> Result<(), String> {
        let mut c = std::process::Command::new(exe);
        c.current_dir(exe.parent().unwrap_or(&self.dir));
        if let Some(id) = place_id { c.arg(format!("roblox://experiences/start?placeId={id}")); }
        c.spawn().map(|_| ()).map_err(|e| format!("Roblox n'a pas pu démarrer : {e}"))
    }

    // ---- Catalogue (API publiques de Roblox) ----

    async fn get_json(&self, url: &str) -> Result<Value, String> {
        let r = self.client.get(url).timeout(Duration::from_secs(15)).send().await.map_err(|e| e.to_string())?;
        if !r.status().is_success() { return Err(format!("Roblox a répondu {}", r.status())); }
        r.json().await.map_err(|e| e.to_string())
    }

    async fn universe_of(&self, place: u64) -> Option<u64> {
        if let Some(u) = self.universes.lock().unwrap().get(&place) { return Some(*u); }
        let j = self.get_json(&format!("https://apis.roblox.com/universes/v1/places/{place}/universe")).await.ok()?;
        let u = j["universeId"].as_u64()?;
        self.universes.lock().unwrap().insert(place, u);
        Some(u)
    }

    /// Noms, joueurs en ligne et images d'une liste d'univers, dans l'ordre donné.
    async fn describe(&self, universes: &[u64]) -> Result<Vec<RobloxGame>, String> {
        if universes.is_empty() { return Ok(vec![]); }
        let ids = universes.iter().map(u64::to_string).collect::<Vec<_>>().join(",");
        let (info_url, thumb_url) = (
            format!("https://games.roblox.com/v1/games?universeIds={ids}"),
            format!("https://thumbnails.roblox.com/v1/games/multiget/thumbnails?universeIds={ids}&countPerUniverse=1&defaults=true&size=768x432&format=Png&isCircular=false"),
        );
        let (info, thumbs) = tokio::join!(self.get_json(&info_url), self.get_json(&thumb_url));
        let info = info?;
        let mut images: HashMap<u64, String> = HashMap::new();
        let read_thumbs = |t: &Value, images: &mut HashMap<u64, String>| for d in t["data"].as_array().into_iter().flatten() {
            if let (Some(u), Some(url)) = (d["universeId"].as_u64(), d["thumbnails"][0]["imageUrl"].as_str().filter(|x| x.starts_with("https://"))) { images.insert(u, url.to_string()); }
        };
        if let Ok(t) = &thumbs { read_thumbs(t, &mut images); }
        // Roblox prépare parfois l'image à la première demande (« Pending ») : un 2e essai, puis l'icône du jeu.
        if images.len() < universes.len() {
            tokio::time::sleep(Duration::from_millis(1200)).await;
            if let Ok(t) = self.get_json(&thumb_url).await { read_thumbs(&t, &mut images); }
        }
        let missing: Vec<String> = universes.iter().filter(|u| !images.contains_key(u)).map(u64::to_string).collect();
        if !missing.is_empty() {
            let url = format!("https://thumbnails.roblox.com/v1/games/icons?universeIds={}&returnPolicy=PlaceHolder&size=512x512&format=Png&isCircular=false", missing.join(","));
            if let Ok(t) = self.get_json(&url).await {
                for d in t["data"].as_array().into_iter().flatten() {
                    if let (Some(u), Some(url)) = (d["targetId"].as_u64(), d["imageUrl"].as_str().filter(|x| x.starts_with("https://"))) { images.insert(u, url.to_string()); }
                }
            }
        }
        let mut by_id: HashMap<u64, RobloxGame> = HashMap::new();
        for d in info["data"].as_array().into_iter().flatten() {
            let (Some(u), Some(place)) = (d["id"].as_u64(), d["rootPlaceId"].as_u64()) else { continue };
            by_id.insert(u, RobloxGame {
                place_id: place, universe_id: u, name: d["name"].as_str().unwrap_or("").trim().to_string(),
                players: d["playing"].as_u64().unwrap_or(0), creator: d["creator"]["name"].as_str().unwrap_or("").to_string(), image: images.remove(&u),
            });
        }
        Ok(universes.iter().filter_map(|u| by_id.remove(u)).collect())
    }

    /// Fiche complète d'un jeu : description, joueurs, avis, visites, favoris et images.
    pub async fn detail(&self, universe: u64) -> Result<Value, String> {
        let urls = [
            format!("https://games.roblox.com/v1/games?universeIds={universe}"),
            format!("https://games.roblox.com/v1/games/votes?universeIds={universe}"),
            format!("https://thumbnails.roblox.com/v1/games/multiget/thumbnails?universeIds={universe}&countPerUniverse=10&defaults=true&size=768x432&format=Png&isCircular=false"),
        ];
        let (info, votes, thumbs) = tokio::join!(self.get_json(&urls[0]), self.get_json(&urls[1]), self.get_json(&urls[2]));
        // Avis ou images indisponibles : la fiche s'affiche quand même sans eux.
        detail_json(&info?, &votes.unwrap_or_default(), &thumbs.unwrap_or_default()).ok_or_else(|| "Ce jeu Roblox est introuvable.".into())
    }

    pub async fn popular(&self) -> Result<Vec<RobloxGame>, String> {
        let found = futures_util::future::join_all(POPULAR.iter().map(|p| self.universe_of(*p))).await;
        let mut games = self.describe(&found.into_iter().flatten().collect::<Vec<_>>()).await?;
        games.sort_by(|a, b| b.players.cmp(&a.players));
        Ok(games)
    }

    pub async fn search(&self, q: &str) -> Result<Vec<RobloxGame>, String> {
        let session = format!("{:x}", md5::Md5::digest(format!("{q}{:?}", std::time::SystemTime::now()).as_bytes()));
        let j = self.get_json(&format!("https://apis.roblox.com/search-api/omni-search?searchQuery={}&sessionId={session}&pageType=all", urlencoding::encode(q))).await?;
        let mut ids = Vec::new();
        collect_universes(&j, &mut ids);
        ids.dedup();
        ids.truncate(30);
        self.describe(&ids).await
    }
}

// ---- Compte et jeux récents ----
// Aucun mot de passe ni cookie : le compte est public (pseudo → identifiant), et les jeux récents
// viennent des journaux que le client Roblox écrit sur le PC, plus des lancements faits par Pulse.

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Account { pub id: u64, pub name: String, pub display_name: String, #[serde(default)] pub avatar: Option<String> }

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Played { pub place_id: u64, #[serde(default)] pub universe_id: Option<u64>, pub at: String }

/// Parties trouvées dans un journal Roblox (« ! Joining game … place N ») et le joueur connecté.
pub fn parse_log(text: &str, fallback_at: &str) -> (Vec<Played>, Option<u64>) {
    let mut out: Vec<Played> = Vec::new();
    let mut user = None;
    for line in text.lines() {
        let at = line.split(',').next().filter(|t| t.len() >= 19 && t.as_bytes()[4] == b'-' && t.contains('T')).unwrap_or(fallback_at);
        if let Some(i) = line.find("! Joining game '") {
            let rest = &line[i..];
            if let Some(p) = rest.find(" place ") {
                let id: String = rest[p + 7..].chars().take_while(char::is_ascii_digit).collect();
                if let Ok(place) = id.parse() { out.push(Played { place_id: place, universe_id: None, at: at.chars().take(19).collect() }); }
            }
        } else if line.contains("game_join_loadtime:") {
            let num = |key: &str| line.find(key).and_then(|i| line[i + key.len()..].chars().take_while(char::is_ascii_digit).collect::<String>().parse::<u64>().ok());
            if let (Some(last), Some(u)) = (out.last_mut(), num("universeid:")) { if last.universe_id.is_none() { last.universe_id = Some(u); } }
            if let Some(u) = num("userid:").filter(|u| *u > 0) { user = Some(u); }
        }
    }
    (out, user)
}

impl Roblox {
    fn logs_dir() -> Option<PathBuf> { std::env::var_os("LOCALAPPDATA").map(|l| PathBuf::from(l).join("Roblox").join("logs")) }

    /// Parties des journaux Roblox récents (les 40 derniers fichiers) et dernier joueur vu.
    fn from_logs(&self) -> (Vec<Played>, Option<u64>) {
        let Some(dir) = Self::logs_dir() else { return (vec![], None) };
        let mut files: Vec<_> = std::fs::read_dir(dir).into_iter().flatten().flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x == "log"))
            .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path()))).collect();
        files.sort_by(|a, b| b.0.cmp(&a.0));
        let (mut all, mut user) = (Vec::new(), None);
        for (t, path) in files.into_iter().take(40) {
            let Ok(bytes) = std::fs::read(&path) else { continue };
            let at = chrono::DateTime::<chrono::Utc>::from(t).format("%Y-%m-%dT%H:%M:%S").to_string();
            let (games, u) = parse_log(&String::from_utf8_lossy(&bytes), &at);
            if user.is_none() { user = u; }
            all.extend(games);
        }
        (all, user)
    }

    fn history_path(&self) -> PathBuf { self.dir.join("recent.json") }
    fn read_history(&self) -> Vec<Played> { std::fs::read(self.history_path()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default() }

    /// Note un lancement fait depuis Pulse (au cas où les journaux Roblox sont effacés).
    pub fn remember(&self, place_id: u64) {
        let mut h = self.read_history();
        h.retain(|p| p.place_id != place_id);
        h.insert(0, Played { place_id, universe_id: None, at: chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S").to_string() });
        h.truncate(50);
        let _ = std::fs::create_dir_all(&self.dir);
        let _ = std::fs::write(self.history_path(), serde_json::to_vec(&h).unwrap_or_default());
    }

    fn library_path(&self) -> PathBuf { self.dir.join("jeux.json") }
    /// Jeux lancés depuis Pulse (nom et image gardés sur le PC) : ils font partie de la bibliothèque.
    pub fn library(&self) -> Vec<RobloxGame> { std::fs::read(self.library_path()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default() }

    /// Fiche courte du jeu lancé, ajoutée à la bibliothèque.
    pub async fn keep(&self, place_id: u64) -> Option<RobloxGame> {
        let known = |l: &[RobloxGame]| l.iter().find(|g| g.place_id == place_id).cloned();
        let mut list = self.library();
        let fresh = match self.universe_of(place_id).await { Some(u) => self.describe(&[u]).await.ok().and_then(|l| l.into_iter().next()), None => None };
        let g = fresh.or_else(|| known(&list))?;
        list.retain(|x| x.universe_id != g.universe_id);
        list.insert(0, g.clone());
        list.truncate(200);
        let _ = std::fs::create_dir_all(&self.dir);
        let _ = std::fs::write(self.library_path(), serde_json::to_vec(&list).unwrap_or_default());
        Some(g)
    }

    /// Jeux récents, le plus récent en premier, avec l'heure de la dernière partie.
    pub async fn recent(&self) -> Result<Vec<Value>, String> {
        let (mut all, _) = self.from_logs();
        all.extend(self.read_history());
        all.sort_by(|a, b| b.at.cmp(&a.at));
        let mut seen = std::collections::HashSet::new();
        let mut order: Vec<(u64, String)> = Vec::new();
        for p in all {
            let Some(u) = (match p.universe_id { Some(u) => Some(u), None => self.universe_of(p.place_id).await }) else { continue };
            if seen.insert(u) { order.push((u, p.at)); }
            if order.len() >= 10 { break; }
        }
        let games = self.describe(&order.iter().map(|o| o.0).collect::<Vec<_>>()).await?;
        Ok(games.into_iter().map(|g| { let at = order.iter().find(|o| o.0 == g.universe_id).map(|o| o.1.clone()); let mut v = json!(g); v["lastPlayed"] = json!(at); v }).collect())
    }

    fn account_path(&self) -> PathBuf { self.dir.join("account.json") }

    async fn avatar(&self, id: u64) -> Option<String> {
        let j = self.get_json(&format!("https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds={id}&size=150x150&format=Png&isCircular=false")).await.ok()?;
        j["data"][0]["imageUrl"].as_str().map(String::from)
    }

    async fn account_by_id(&self, id: u64) -> Result<Account, String> {
        let j = self.get_json(&format!("https://users.roblox.com/v1/users/{id}")).await?;
        Ok(Account { id, name: j["name"].as_str().unwrap_or("").into(), display_name: j["displayName"].as_str().unwrap_or("").into(), avatar: self.avatar(id).await })
    }

    fn save_account(&self, a: Option<&Account>) {
        let _ = std::fs::create_dir_all(&self.dir);
        // « null » = déconnecté exprès : on ne reprend plus le compte des journaux.
        let _ = std::fs::write(self.account_path(), serde_json::to_vec(&a).unwrap_or_default());
    }

    /// Compte affiché : celui choisi, sinon celui trouvé dans les journaux Roblox.
    pub async fn account(&self) -> Option<Account> {
        match std::fs::read(self.account_path()).ok().map(|b| serde_json::from_slice::<Option<Account>>(&b)) {
            Some(Ok(saved)) => saved,
            _ => {
                let id = self.from_logs().1?;
                let a = self.account_by_id(id).await.ok()?;
                self.save_account(Some(&a));
                Some(a)
            }
        }
    }

    /// Connexion par pseudo Roblox (public, aucun mot de passe).
    pub async fn connect(&self, username: &str) -> Result<Account, String> {
        let r = self.client.post("https://users.roblox.com/v1/usernames/users").timeout(Duration::from_secs(15))
            .json(&json!({ "usernames": [username.trim()], "excludeBannedUsers": true })).send().await.map_err(|e| e.to_string())?;
        let j: Value = r.json().await.map_err(|e| e.to_string())?;
        let id = j["data"][0]["id"].as_u64().ok_or("Ce pseudo Roblox n'existe pas.")?;
        let a = self.account_by_id(id).await?;
        self.save_account(Some(&a));
        Ok(a)
    }

    pub fn disconnect(&self) { self.save_account(None); }
}

/// Assemble les trois réponses de Roblox. Les champs absents restent « null », jamais un faux zéro.
fn detail_json(info: &Value, votes: &Value, thumbs: &Value) -> Option<Value> {
    let g = info["data"].get(0)?;
    let v = &votes["data"][0];
    let images: Vec<&str> = thumbs["data"][0]["thumbnails"].as_array().into_iter().flatten()
        .filter_map(|t| t["imageUrl"].as_str()).filter(|u| u.starts_with("https://")).collect();
    let genre = [&g["genre_l2"], &g["genre_l1"], &g["genre"]].into_iter().filter_map(|x| x.as_str()).find(|x| !x.is_empty() && *x != "All");
    Some(json!({
        "placeId": g["rootPlaceId"], "universeId": g["id"], "name": g["name"], "description": g["description"],
        "creator": g["creator"]["name"], "players": g["playing"], "visits": g["visits"], "favorites": g["favoritedCount"],
        "maxPlayers": g["maxPlayers"], "price": g["price"], "created": g["created"], "updated": g["updated"], "genre": genre,
        "likes": v["upVotes"], "dislikes": v["downVotes"], "images": images,
    }))
}

/// Toutes les valeurs `universeId` d'une réponse de recherche, dans l'ordre.
fn collect_universes(v: &Value, out: &mut Vec<u64>) {
    match v {
        Value::Object(m) => {
            if let Some(u) = m.get("universeId").and_then(Value::as_u64) { if !out.contains(&u) { out.push(u); } }
            for x in m.values() { collect_universes(x, out); }
        }
        Value::Array(a) => for x in a { collect_universes(x, out) },
        _ => {}
    }
}

fn extract(zip_path: &Path, target: &Path) -> Result<(), String> {
    let f = std::fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut z = zip::ZipArchive::new(std::io::BufReader::new(f)).map_err(|e| e.to_string())?;
    for i in 0..z.len() {
        let mut entry = z.by_index(i).map_err(|e| e.to_string())?;
        // Chemins sûrs uniquement (pas de « ../ »).
        let Some(rel) = entry.enclosed_name() else { continue };
        let out = target.join(rel);
        if entry.is_dir() { std::fs::create_dir_all(&out).map_err(|e| e.to_string())?; continue; }
        if let Some(parent) = out.parent() { std::fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
        let mut w = std::fs::File::create(&out).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut w).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manifest_stops_at_launcher_and_maps_packages() {
        let m = "v0\nRobloxApp.zip\nABC\n10\n20\ncontent-sky.zip\ndef\n5\n9\nRobloxPlayerLauncher.exe\n111\n1\n1\nother.zip\n2\n2\n2\n";
        let p = parse_manifest(m).unwrap();
        assert_eq!(p.len(), 2);
        assert_eq!(p[0], Package { name: "RobloxApp.zip".into(), md5: "abc".into(), packed: 10 });
        assert_eq!(package_dir("content-sky.zip"), Some("content/sky"));
        assert_eq!(package_dir("unknown.zip"), None);
        assert!(parse_manifest("v1\n").is_err());
    }

    #[test]
    fn logs_give_places_universes_and_user() {
        let log = "2026-12-20T18:01:02.123Z,1.2,abc,6 [FLog::Output] ! Joining game 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' place 4924922222 at 10.0.0.1\n2026-12-20T18:01:09.000Z,x [FLog::GameJoinLoadTime] Report game_join_loadtime: placeid:4924922222, universeid:1686885941, userid:12345\nnoise\n[FLog::Output] ! Joining game 'x' place 920587237 at 1.2.3.4";
        let (g, u) = parse_log(log, "2026-01-01T00:00:00");
        assert_eq!(u, Some(12345));
        assert_eq!(g[0], Played { place_id: 4924922222, universe_id: Some(1686885941), at: "2026-12-20T18:01:02".into() });
        assert_eq!(g[1].place_id, 920587237);
        assert_eq!(g[1].at, "2026-01-01T00:00:00");
    }

    #[test]
    fn detail_merges_answers_and_keeps_missing_fields_null() {
        let info = json!({ "data": [{ "id": 7, "rootPlaceId": 9, "name": "Jeu", "description": "Salut", "creator": { "name": "Studio" }, "playing": 12, "visits": 3400, "favoritedCount": 5, "maxPlayers": 20, "genre": "All", "genre_l1": "Simulation", "genre_l2": "" }] });
        let votes = json!({ "data": [{ "id": 7, "upVotes": 90, "downVotes": 10 }] });
        let thumbs = json!({ "data": [{ "universeId": 7, "thumbnails": [{ "state": "Completed", "imageUrl": "https://tr.rbxcdn.com/a" }, { "state": "Pending", "imageUrl": null }] }] });
        let d = detail_json(&info, &votes, &thumbs).unwrap();
        assert_eq!((d["likes"].as_u64(), d["dislikes"].as_u64(), d["genre"].as_str()), (Some(90), Some(10), Some("Simulation")));
        assert_eq!(d["images"], json!(["https://tr.rbxcdn.com/a"]));
        let d = detail_json(&info, &Value::Null, &Value::Null).unwrap();
        assert!(d["likes"].is_null() && d["images"].as_array().unwrap().is_empty());
        assert!(detail_json(&json!({ "data": [] }), &votes, &thumbs).is_none());
    }

    #[test]
    fn search_ids_are_found_anywhere_in_order() {
        let j = json!({ "searchResults": [{ "contents": [{ "universeId": 5, "name": "a" }, { "universeId": 3 }] }, { "contents": [{ "universeId": 5 }] }] });
        let mut out = vec![];
        collect_universes(&j, &mut out);
        assert_eq!(out, vec![5, 3]);
    }

    #[test]
    fn extract_refuses_paths_outside_target() {
        let dir = std::env::temp_dir().join(format!("pulse-rbx-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let zp = dir.join("t.zip");
        {
            let mut w = zip::ZipWriter::new(std::fs::File::create(&zp).unwrap());
            let o = zip::write::SimpleFileOptions::default();
            w.start_file("ok/a.txt", o).unwrap(); w.write_all(b"1").unwrap();
            w.start_file("../evil.txt", o).unwrap(); w.write_all(b"2").unwrap();
            w.finish().unwrap();
        }
        extract(&zp, &dir.join("out")).unwrap();
        assert!(dir.join("out/ok/a.txt").is_file());
        assert!(!dir.join("evil.txt").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
