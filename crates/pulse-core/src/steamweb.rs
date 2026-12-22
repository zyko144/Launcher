//! Magasin Steam (tous les jeux : sortis, nouveautés, à venir, promos, recherche) et amis Steam.
use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreItem { pub app_id: String, pub name: String, pub image: Option<String>, pub price: Option<String>, pub discount: u64, pub release: Option<String> }

fn cents(c: u64) -> String { if c == 0 { "Gratuit".to_string() } else { format!("{},{:02} €", c / 100, c % 100) } }

fn item(v: &Value) -> Option<StoreItem> {
    let id = v.get("id")?.as_u64()?.to_string();
    let price = v.get("final_price").and_then(|p| p.as_u64()).map(cents).or_else(|| v.pointer("/price/final").and_then(|p| p.as_u64()).map(cents));
    let image = ["header_image", "large_capsule_image", "tiny_image"].iter().find_map(|k| v.get(*k).and_then(|x| x.as_str()).filter(|s| !s.is_empty()).map(String::from));
    Some(StoreItem { image, app_id: id, name: v.get("name")?.as_str()?.to_string(), price, discount: v.get("discount_percent").and_then(|d| d.as_u64()).unwrap_or(0), release: None })
}

/// Infos officielles d'un jeu Steam (nom, images à jour, prix, sortie) : service IStoreBrowseService, sans clé.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Assets { pub name: Option<String>, pub header: Option<String>, pub capsule: Option<String>, pub library: Option<String>, pub hero: Option<String>, pub logo: Option<String>, pub price: Option<String>, pub discount: u64, pub release: Option<String>, pub kind: Option<i64> }

const ASSET_BASE: &str = "https://shared.akamai.steamstatic.com/store_item_assets/";

pub fn parse_items(v: &Value) -> std::collections::HashMap<String, Assets> {
    let mut out = std::collections::HashMap::new();
    for it in v.pointer("/response/store_items").and_then(|x| x.as_array()).cloned().unwrap_or_default() {
        let Some(id) = it.get("appid").or_else(|| it.get("id")).and_then(|x| x.as_u64()) else { continue };
        if it.get("success").and_then(|s| s.as_i64()).map(|s| s != 1).unwrap_or(false) { continue; }
        let fmt = it.pointer("/assets/asset_url_format").and_then(|x| x.as_str()).unwrap_or("");
        let asset = |k: &str| it.pointer(&format!("/assets/{k}")).and_then(|x| x.as_str()).filter(|_| !fmt.is_empty()).map(|f| format!("{ASSET_BASE}{}", fmt.replace("${FILENAME}", f)));
        let bp = it.get("best_purchase_option");
        let price = bp.and_then(|b| b.get("formatted_final_price")).and_then(|x| x.as_str()).map(String::from)
            .or_else(|| if it.pointer("/is_free").and_then(|x| x.as_bool()).unwrap_or(false) { Some("Gratuit".into()) } else { None });
        let coming = it.pointer("/release/is_coming_soon").and_then(|x| x.as_bool()).unwrap_or(false);
        let release = if coming {
            it.pointer("/release/custom_release_date_message").and_then(|x| x.as_str()).map(String::from)
                .or_else(|| it.pointer("/release/coming_soon_display").and_then(|x| x.as_str()).map(|s| s.to_string()))
                .or_else(|| it.pointer("/release/steam_release_date").and_then(|x| x.as_i64()).map(|ts| { let d = chrono_like(ts); d }))
                .or_else(|| Some("Bientôt".into()))
        } else { None };
        out.insert(id.to_string(), Assets {
            name: it.get("name").and_then(|x| x.as_str()).map(String::from),
            header: asset("header"), capsule: asset("main_capsule"), library: asset("library_capsule_2x").or_else(|| asset("library_capsule")),
            hero: asset("library_hero"), logo: asset("library_logo"),
            price, discount: bp.and_then(|b| b.get("discount_pct")).and_then(|x| x.as_u64()).unwrap_or(0), release,
            kind: it.get("type").and_then(|x| x.as_i64()),
        });
    }
    out
}

fn chrono_like(ts: i64) -> String {
    // Date « 12 mars 2027 » sans dépendance : jours depuis 1970 → date civile.
    let days = ts.div_euclid(86_400);
    let z = days + 719_468; let era = z.div_euclid(146_097); let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365; let y = yoe + era * 400; let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1; let m = if mp < 10 { mp + 3 } else { mp - 9 }; let y = if m <= 2 { y + 1 } else { y };
    const M: [&str; 12] = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
    format!("{d} {} {y}", M[(m - 1) as usize])
}

pub async fn assets(client: &reqwest::Client, ids: &[String]) -> std::collections::HashMap<String, Assets> {
    let mut out = std::collections::HashMap::new();
    for chunk in ids.chunks(50) {
        let list: Vec<Value> = chunk.iter().filter_map(|i| i.parse::<u64>().ok()).map(|i| serde_json::json!({ "appid": i })).collect();
        let input = serde_json::json!({ "ids": list, "context": { "language": "french", "country_code": "FR" }, "data_request": { "include_assets": true, "include_release": true } });
        let url = format!("https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json={}", urlencoding::encode(&input.to_string()));
        if let Ok(r) = client.get(url).send().await { if let Ok(v) = r.json::<Value>().await { out.extend(parse_items(&v)); } }
    }
    out
}

/// Complète les fiches du magasin avec les images officielles à jour et les prix.
pub async fn enrich(client: &reqwest::Client, items: &mut [StoreItem]) {
    let ids: Vec<String> = items.iter().map(|i| i.app_id.clone()).collect();
    let a = assets(client, &ids).await;
    for it in items.iter_mut() {
        if let Some(x) = a.get(&it.app_id) {
            if let Some(h) = x.header.clone().or_else(|| x.capsule.clone()) { it.image = Some(h); }
            if it.name.is_empty() { if let Some(n) = &x.name { it.name = n.clone(); } }
            if it.price.is_none() { it.price = x.price.clone(); }
            if it.discount == 0 { it.discount = x.discount; }
            if x.release.is_some() { it.release = x.release.clone(); }
        }
    }
}

static APP_IN_URL: Lazy<Regex> = Lazy::new(|| Regex::new(r"/apps/(\d+)/").unwrap());

/// Liste de jeux d'une recherche du magasin Steam (plus attendus, indés…), dans l'ordre de Steam.
pub async fn search_list(client: &reqwest::Client, query: &str) -> Vec<StoreItem> {
    let url = format!("https://store.steampowered.com/search/results/?json=1&count=40&cc=FR&l=french&category1=998&{query}");
    let Ok(r) = client.get(url).send().await else { return vec![] };
    let Ok(v) = r.json::<Value>().await else { return vec![] };
    let mut seen = std::collections::HashSet::new();
    v.get("items").and_then(|i| i.as_array()).cloned().unwrap_or_default().iter().filter_map(|it| {
        let logo = it.get("logo")?.as_str()?;
        let id = APP_IN_URL.captures(logo)?.get(1)?.as_str().to_string();
        if !seen.insert(id.clone()) { return None; }
        Some(StoreItem { app_id: id, name: it.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string(), image: None, price: None, discount: 0, release: None })
    }).take(30).collect()
}

/// Rayons du magasin, chacun défilable de côté.
pub async fn featured(client: &reqwest::Client) -> Result<Vec<(String, Vec<StoreItem>)>, String> {
    let v: Value = client.get("https://store.steampowered.com/api/featuredcategories?cc=FR&l=french").send().await.map_err(|_| "network".to_string())?.json().await.map_err(|_| "network".to_string())?;
    let from_featured = |key: &str| -> Vec<StoreItem> {
        let mut seen = std::collections::HashSet::new();
        v.pointer(&format!("/{key}/items")).and_then(|i| i.as_array()).map(|a| a.iter().filter_map(item).filter(|i| seen.insert(i.app_id.clone())).collect()).unwrap_or_default()
    };
    let (top, anticipated, indie, new) = tokio::join!(
        search_list(client, "filter=topsellers"),
        search_list(client, "filter=popularcomingsoon"),
        search_list(client, "tags=492&filter=topsellers&os=win"),
        search_list(client, "filter=popularnew"),
    );
    let pick = |a: Vec<StoreItem>, b: Vec<StoreItem>| if a.len() >= 6 { a } else { b };
    let mut rows = vec![
        ("Meilleures ventes".to_string(), pick(top, from_featured("top_sellers"))),
        ("Les plus attendus".to_string(), pick(anticipated, from_featured("coming_soon"))),
        ("En promotion".to_string(), from_featured("specials")),
        ("Pépites indés".to_string(), indie),
        ("Nouveautés populaires".to_string(), pick(new, from_featured("new_releases"))),
    ];
    rows.retain(|(_, i)| !i.is_empty());
    let mut all: Vec<StoreItem> = rows.iter().flat_map(|(_, i)| i.clone()).collect();
    enrich(client, &mut all).await;
    let by: std::collections::HashMap<String, StoreItem> = all.into_iter().map(|i| (i.app_id.clone(), i)).collect();
    for (_, items) in rows.iter_mut() {
        for it in items.iter_mut() { if let Some(e) = by.get(&it.app_id) { let d = it.discount.max(e.discount); *it = e.clone(); it.discount = d; } }
        items.retain(|i| !i.name.is_empty());
    }
    Ok(rows)
}

/// Recherche dans tout le magasin Steam.
pub async fn search(client: &reqwest::Client, term: &str) -> Result<Vec<StoreItem>, String> {
    let url = format!("https://store.steampowered.com/api/storesearch/?term={}&l=french&cc=FR", urlencoding::encode(term));
    let v: Value = client.get(url).send().await.map_err(|_| "network".to_string())?.json().await.map_err(|_| "network".to_string())?;
    let mut items: Vec<StoreItem> = v.get("items").and_then(|i| i.as_array()).map(|a| a.iter().filter_map(item).collect()).unwrap_or_default();
    enrich(client, &mut items).await;
    Ok(items)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Friend { pub steam_id: String, pub name: String, pub avatar: Option<String>, pub state: String, pub game: Option<String>, pub game_id: Option<String> }

static BLOCK: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?s)<div class="selectable friend_block_v2 persona ([a-z\- ]+?)"[^>]*data-steamid="(\d{17})"(.*?)</div>\s*</div>\s*</div>"#).unwrap());
static IMG: Lazy<Regex> = Lazy::new(|| Regex::new(r#"<img src="([^"]+)""#).unwrap());
static CONTENT: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?s)<div class="friend_block_content">(.*?)<br"#).unwrap());
static SMALL: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?s)<span class="friend_small_text">(.*?)</span>"#).unwrap());
static TAGS: Lazy<Regex> = Lazy::new(|| Regex::new(r"<[^>]+>").unwrap());

fn clean(s: &str) -> String {
    TAGS.replace_all(s, " ").replace("&amp;", "&").replace("&#39;", "'").replace("&quot;", "\"").split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Page publique « Amis » du profil.
pub fn parse_friends_page(html: &str) -> Vec<Friend> {
    BLOCK.captures_iter(html).filter_map(|c| {
        let classes = c[1].to_string();
        let body = &c[3];
        let name = clean(&CONTENT.captures(body)?[1]);
        let small = SMALL.captures(body).map(|m| clean(&m[1])).unwrap_or_default();
        let state = if classes.contains("in-game") { "ingame" } else if classes.contains("online") { "online" } else { "offline" };
        let game = if state == "ingame" { Some(small.trim_start_matches("In-Game").trim_start_matches("En jeu").trim().to_string()).filter(|g| !g.is_empty()) } else { None };
        Some(Friend { steam_id: c[2].to_string(), name, avatar: IMG.captures(body).map(|m| m[1].to_string()), state: state.into(), game, game_id: None })
    }).collect()
}

pub async fn friends(client: &reqwest::Client, steam_id: &str, api_key: &str) -> Result<Vec<Friend>, String> {
    if !api_key.is_empty() {
        let list: Option<Value> = match client.get(format!("https://api.steampowered.com/ISteamUser/GetFriendList/v1/?key={}&steamid={steam_id}&relationship=friend", urlencoding::encode(api_key))).send().await {
            Ok(r) => r.json::<Value>().await.ok(),
            Err(_) => None,
        };
        let ids: Vec<String> = list.as_ref().and_then(|v| v.pointer("/friendslist/friends")).and_then(|f| f.as_array()).map(|a| a.iter().filter_map(|f| f.get("steamid").and_then(|s| s.as_str()).map(String::from)).collect()).unwrap_or_default();
        if !ids.is_empty() {
            let mut out = vec![];
            for chunk in ids.chunks(100) {
                let url = format!("https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key={}&steamids={}", urlencoding::encode(api_key), chunk.join(","));
                let Ok(r) = client.get(url).send().await else { continue };
                let Ok(v) = r.json::<Value>().await else { continue };
                for p in v.pointer("/response/players").and_then(|p| p.as_array()).cloned().unwrap_or_default() {
                    let st = p.get("personastate").and_then(|s| s.as_u64()).unwrap_or(0);
                    let game = p.get("gameextrainfo").and_then(|g| g.as_str()).map(String::from);
                    out.push(Friend {
                        steam_id: p.get("steamid").and_then(|s| s.as_str()).unwrap_or("").to_string(),
                        name: p.get("personaname").and_then(|s| s.as_str()).unwrap_or("").to_string(),
                        avatar: p.get("avatarmedium").and_then(|s| s.as_str()).map(String::from),
                        state: if game.is_some() { "ingame" } else if st > 0 { "online" } else { "offline" }.into(),
                        game, game_id: p.get("gameid").and_then(|g| g.as_str()).map(String::from),
                    });
                }
            }
            return Ok(out);
        }
    }
    let r = client.get(format!("https://steamcommunity.com/profiles/{steam_id}/friends/?l=english")).send().await.map_err(|_| "network".to_string())?;
    let html = r.text().await.map_err(|_| "network".to_string())?;
    let list = parse_friends_page(&html);
    if list.is_empty() { Err("private".into()) } else { Ok(list) }
}


#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn images_officielles() {
        let v: Value = serde_json::from_str(r#"{"response":{"store_items":[{"appid":1145350,"success":1,"name":"Hades II","type":0,"assets":{"asset_url_format":"steam/apps/1145350/abc123/${FILENAME}?t=1","header":"header.jpg","library_capsule":"library_600x900.jpg"},"best_purchase_option":{"formatted_final_price":"28,99€","discount_pct":10},"release":{"is_coming_soon":true,"steam_release_date":1800000000}}]}}"#).unwrap();
        let a = parse_items(&v);
        let h = &a["1145350"];
        assert_eq!(h.header.as_deref(), Some("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1145350/abc123/header.jpg?t=1"));
        assert_eq!(h.price.as_deref(), Some("28,99€"));
        assert_eq!(h.discount, 10);
        assert_eq!(h.release.as_deref(), Some("15 janv. 2027"));
    }
    #[test]
    fn amis_page_publique() {
        let html = r#"<div class="selectable friend_block_v2 persona in-game " data-steamid="76561198000000001" data-search="léo">
<div class="player_avatar friend_block_link_overlay in-game"><img src="https://avatars.steamstatic.com/a.jpg"></div>
<div class="friend_block_content">Léo<br><span class="friend_small_text">In-Game<br><span class="friend_game_link">Rocket League</span></span></div>
</div></div></div>
<div class="selectable friend_block_v2 persona offline " data-steamid="76561198000000002"><div class="player_avatar"><img src="https://avatars.steamstatic.com/b.jpg"></div><div class="friend_block_content">Max<br><span class="friend_small_text">Last Online 2 days ago</span></div></div></div></div>"#;
        let f = parse_friends_page(html);
        assert_eq!(f.len(), 2);
        assert_eq!(f[0].state, "ingame");
        assert_eq!(f[0].game.as_deref(), Some("Rocket League"));
        assert_eq!(f[1].state, "offline");
    }
}
