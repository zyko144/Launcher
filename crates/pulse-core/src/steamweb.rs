//! Magasin Steam (tous les jeux : sortis, nouveautés, à venir, promos, recherche) et amis Steam.
use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreItem { pub app_id: String, pub name: String, pub image: Option<String>, pub price: Option<String>, pub discount: u64, pub release: Option<String> }

fn item(v: &Value) -> Option<StoreItem> {
    let id = v.get("id")?.as_u64()?.to_string();
    let price = v.get("final_price").and_then(|p| p.as_u64()).map(|c| if c == 0 { "Gratuit".to_string() } else { format!("{},{:02} €", c / 100, c % 100) })
        .or_else(|| v.pointer("/price/final").and_then(|p| p.as_u64()).map(|c| format!("{},{:02} €", c / 100, c % 100)));
    Some(StoreItem {
        image: Some(format!("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{id}/header.jpg")),
        app_id: id,
        name: v.get("name")?.as_str()?.to_string(),
        price,
        discount: v.get("discount_percent").and_then(|d| d.as_u64()).unwrap_or(0),
        release: None,
    })
}

/// Rayons du magasin : meilleures ventes, nouveautés, à venir, promotions.
pub async fn featured(client: &reqwest::Client) -> Result<Vec<(String, Vec<StoreItem>)>, String> {
    let v: Value = client.get("https://store.steampowered.com/api/featuredcategories?cc=FR&l=french").send().await.map_err(|_| "network".to_string())?.json().await.map_err(|_| "network".to_string())?;
    let mut out = vec![];
    for (key, label) in [("top_sellers", "Meilleures ventes"), ("new_releases", "Nouveautés"), ("specials", "En promotion"), ("coming_soon", "Bientôt disponibles")] {
        let items: Vec<StoreItem> = v.pointer(&format!("/{key}/items")).and_then(|i| i.as_array()).map(|a| a.iter().filter_map(item).collect()).unwrap_or_default();
        let mut seen = std::collections::HashSet::new();
        let items: Vec<StoreItem> = items.into_iter().filter(|i| seen.insert(i.app_id.clone())).collect();
        if !items.is_empty() { out.push((label.to_string(), items)); }
    }
    Ok(out)
}

/// Recherche dans tout le magasin Steam.
pub async fn search(client: &reqwest::Client, term: &str) -> Result<Vec<StoreItem>, String> {
    let url = format!("https://store.steampowered.com/api/storesearch/?term={}&l=french&cc=FR", urlencoding::encode(term));
    let v: Value = client.get(url).send().await.map_err(|_| "network".to_string())?.json().await.map_err(|_| "network".to_string())?;
    Ok(v.get("items").and_then(|i| i.as_array()).map(|a| a.iter().filter_map(item).collect()).unwrap_or_default())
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
