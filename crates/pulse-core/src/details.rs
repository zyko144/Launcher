//! Fiche d'un jeu : description, genres, studio, date, avis Steam, captures. Source : le magasin Steam
//! (aussi pour les jeux d'autres boutiques, retrouvés par leur nom). Cache 3 jours.
use crate::artwork::{safe_key, Artwork};
use crate::model::{now_ms, Game};
use crate::text::html_to_paragraphs;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reviews { pub label: String, pub total: u64, pub pct: u64 }

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameDetails {
    pub found: bool,
    pub steam_app_id: String,
    pub short: String,
    pub about: Vec<String>,
    pub genres: Vec<String>,
    pub features: Vec<String>,
    pub developers: Vec<String>,
    pub publishers: Vec<String>,
    pub release: Option<String>,
    pub reviews: Option<Reviews>,
    pub screenshots: Vec<String>,
    pub website: Option<String>,
    pub store_url: String,
    #[serde(default)]
    pub price: Option<String>,
    #[serde(default)]
    pub coming_soon: bool,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub header: Option<String>,
}

pub struct Details { pub dir: PathBuf, pub client: reqwest::Client, pub artwork: Arc<Artwork> }

fn strs(v: Option<&Value>, field: Option<&str>) -> Vec<String> {
    v.and_then(|a| a.as_array()).map(|a| a.iter().filter_map(|x| match field { Some(f) => x.get(f).and_then(|s| s.as_str()), None => x.as_str() }).map(String::from).collect()).unwrap_or_default()
}

impl Details {
    pub async fn get(&self, g: &Game) -> GameDetails {
        let _ = fs::create_dir_all(&self.dir);
        let file = self.dir.join(format!("{}.json", safe_key(&g.key)));
        if let Some(c) = fs::read_to_string(&file).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
            if now_ms().saturating_sub(c.get("at").and_then(|a| a.as_u64()).unwrap_or(0)) < 3 * 86_400_000 {
                if let Some(d) = c.get("data").and_then(|d| serde_json::from_value(d.clone()).ok()) { return d; }
            }
        }
        let app_id = if g.platform == "steam" { Some(g.store_id.clone()) } else { match &g.title { Some(t) => self.artwork.steam_search(t).await, None => None } };
        let Some(app_id) = app_id else { return GameDetails::default() };
        let Some(d) = self.load(&app_id).await else { return GameDetails::default() };
        let _ = fs::write(&file, serde_json::json!({ "at": now_ms(), "data": d }).to_string());
        d
    }

    async fn json(&self, url: String) -> Option<Value> {
        self.client.get(url).header("User-Agent", "Pulse/0.5").header("Accept-Language", "fr-FR,fr;q=0.9").send().await.ok()?.json().await.ok()
    }

    /// Fiche d'un jeu du magasin Steam par son numéro (pour le magasin dans Pulse).
    pub async fn for_app(&self, app_id: &str) -> Option<GameDetails> { self.load(app_id).await }

    async fn load(&self, app_id: &str) -> Option<GameDetails> {
        let (info, rev) = tokio::join!(
            self.json(format!("https://store.steampowered.com/api/appdetails?appids={app_id}&l=french&cc=FR")),
            self.json(format!("https://store.steampowered.com/appreviews/{app_id}?json=1&language=all&purchase_type=all&review_type=all&num_per_page=1")),
        );
        let info = info?;
        let d = info.get(app_id)?;
        if d.get("success").and_then(|s| s.as_bool()) != Some(true) { return None; }
        let d = d.get("data")?;
        let s = |k: &str| d.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
        let reviews = rev.as_ref().and_then(|r| r.get("query_summary")).and_then(|q| {
            let total = q.get("total_reviews")?.as_u64()?;
            if total == 0 { return None; }
            let pos = q.get("total_positive")?.as_u64()?;
            Some(Reviews { label: q.get("review_score_desc").and_then(|v| v.as_str()).unwrap_or("").to_string(), total, pct: ((pos as f64 / total as f64) * 100.0).round() as u64 })
        });
        let about_html = if s("about_the_game").is_empty() { s("detailed_description") } else { s("about_the_game") };
        Some(GameDetails {
            found: true,
            steam_app_id: app_id.to_string(),
            short: html_to_paragraphs(&s("short_description")).join(" "),
            about: html_to_paragraphs(&about_html),
            genres: strs(d.get("genres"), Some("description")),
            features: strs(d.get("categories"), Some("description")).into_iter().take(8).collect(),
            developers: strs(d.get("developers"), None),
            publishers: strs(d.get("publishers"), None),
            release: d.pointer("/release_date/date").and_then(|v| v.as_str()).map(String::from),
            reviews,
            screenshots: d.get("screenshots").and_then(|a| a.as_array()).map(|a| a.iter().take(10).filter_map(|x| x.get("path_full").and_then(|p| p.as_str()).map(String::from)).collect()).unwrap_or_default(),
            website: d.get("website").and_then(|v| v.as_str()).map(String::from),
            store_url: format!("https://store.steampowered.com/app/{app_id}"),
            price: if d.get("is_free").and_then(|v| v.as_bool()) == Some(true) { Some("Gratuit".into()) } else { d.pointer("/price_overview/final_formatted").and_then(|v| v.as_str()).map(String::from) },
            coming_soon: d.pointer("/release_date/coming_soon").and_then(|v| v.as_bool()).unwrap_or(false),
            name: d.get("name").and_then(|v| v.as_str()).map(String::from),
            header: d.get("header_image").and_then(|v| v.as_str()).map(String::from),
        })
    }
}
