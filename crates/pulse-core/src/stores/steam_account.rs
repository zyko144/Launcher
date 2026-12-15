//! Compte Steam : comptes connectés sur ce PC (config/loginusers.vdf) ou connexion par la page officielle
//! de Steam (OpenID). Tous les jeux possédés viennent du profil Steam (public) ou de l'API Web (clé).
use crate::vdf;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAccount { pub steam_id: String, pub persona: String, #[serde(skip)] pub recent: bool, #[serde(skip)] pub ts: i64 }

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Owned { pub id: String, pub name: String, pub minutes: u64 }

pub fn local_accounts(steam: Option<&Path>) -> Vec<LocalAccount> {
    let Some(steam) = steam else { return vec![] };
    let Ok(text) = fs::read_to_string(steam.join("config").join("loginusers.vdf")) else { return vec![] };
    let root = vdf::parse(&text);
    let Some(users) = root.get("users") else { return vec![] };
    let mut out: Vec<LocalAccount> = users.entries().iter().filter(|(id, _)| id.len() == 17 && id.chars().all(|c| c.is_ascii_digit())).map(|(id, u)| LocalAccount {
        steam_id: id.clone(),
        persona: u.str("PersonaName").or(u.str("AccountName")).unwrap_or(id).to_string(),
        recent: u.str("MostRecent") == Some("1"),
        ts: u.str("Timestamp").and_then(|s| s.parse().ok()).unwrap_or(0),
    }).collect();
    out.sort_by(|a, b| b.recent.cmp(&a.recent).then(b.ts.cmp(&a.ts)));
    out
}

fn field(block: &str, tag: &str) -> Option<String> {
    let re = regex::Regex::new(&format!(r"<{tag}>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?</{tag}>")).ok()?;
    re.captures(block).map(|c| c[1].trim().to_string())
}

pub fn parse_games_xml(xml: &str) -> Option<Vec<Owned>> {
    if xml.contains("<error>") || xml.contains("This profile is private") { return None; }
    let re = regex::Regex::new(r"<game>([\s\S]*?)</game>").unwrap();
    let games: Vec<Owned> = re.captures_iter(xml).filter_map(|c| {
        let b = &c[1];
        let hours = field(b, "hoursOnRecord").and_then(|h| h.replace(',', "").parse::<f64>().ok()).unwrap_or(0.0);
        Some(Owned { id: field(b, "appID")?, name: field(b, "name")?, minutes: (hours * 60.0).round() as u64 })
    }).collect();
    if games.is_empty() { None } else { Some(games) }
}

/// Liste de la page « Jeux » du profil Steam (nouvelle page : JSON dans data-profile-gameslist).
pub fn parse_games_page(html: &str) -> Option<Vec<Owned>> {
    let start = html.find("data-profile-gameslist=\"")? + "data-profile-gameslist=\"".len();
    let end = start + html[start..].find('"')?;
    let raw = html[start..end].replace("&quot;", "\"").replace("&lt;", "<").replace("&gt;", ">").replace("&#39;", "'").replace("&amp;", "&");
    let v: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let list = v.get("rgGames")?.as_array()?;
    Some(list.iter().filter_map(|g| Some(Owned {
        id: g.get("appid")?.as_u64()?.to_string(),
        name: g.get("name")?.as_str()?.to_string(),
        minutes: g.get("playtime_forever").and_then(|m| m.as_u64()).unwrap_or(0),
    })).collect())
}

/// Tous les jeux d'un compte : clé API (si réglée), sinon page publique du profil, sinon ancien format XML.
/// Renvoie (jeux, source) ou une erreur courte : « private », « network ».
pub async fn fetch_owned(client: &reqwest::Client, steam_id: &str, api_key: &str) -> Result<(Vec<Owned>, &'static str), String> {
    if !api_key.is_empty() {
        let url = format!("https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key={}&steamid={steam_id}&include_appinfo=1&include_played_free_games=1&skip_unvetted_apps=0&format=json", urlencoding::encode(api_key));
        if let Ok(r) = client.get(url).send().await {
            if let Ok(v) = r.json::<serde_json::Value>().await {
                if let Some(list) = v.pointer("/response/games").and_then(|g| g.as_array()) {
                    let games: Vec<Owned> = list.iter().filter_map(|g| Some(Owned { id: g.get("appid")?.as_u64()?.to_string(), name: g.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string(), minutes: g.get("playtime_forever").and_then(|m| m.as_u64()).unwrap_or(0) })).collect();
                    if !games.is_empty() { return Ok((games, "api")); }
                }
            }
        }
    }
    let mut network_ok = false;
    if let Ok(r) = client.get(format!("https://steamcommunity.com/profiles/{steam_id}/games/?tab=all&l=english")).header("Cookie", "birthtime=568022401; mature_content=1; Steam_Language=english").send().await {
        network_ok = true;
        if let Ok(html) = r.text().await {
            if let Some(g) = parse_games_page(&html) { if !g.is_empty() { return Ok((g, "profil")); } }
        }
    }
    if let Ok(r) = client.get(format!("https://steamcommunity.com/profiles/{steam_id}/games?tab=all&xml=1&l=english")).send().await {
        network_ok = true;
        if let Ok(text) = r.text().await {
            if let Some(g) = parse_games_xml(&text) { return Ok((g, "profil")); }
        }
    }
    Err(if network_ok { "private".into() } else { "network".into() })
}

/// Identifiant de dossier userdata d'un compte (SteamID64 → AccountID).
pub fn account_id(steam_id: &str) -> Option<String> {
    steam_id.parse::<u64>().ok().and_then(|v| v.checked_sub(76561197960265728)).map(|v| v.to_string())
}

pub const RETURN: &str = "https://pulse.invalid/steam-login";

pub fn openid_url() -> String {
    let q = [
        ("openid.ns", "http://specs.openid.net/auth/2.0"), ("openid.mode", "checkid_setup"), ("openid.return_to", RETURN),
        ("openid.realm", "https://pulse.invalid/"), ("openid.identity", "http://specs.openid.net/auth/2.0/identifier_select"),
        ("openid.claimed_id", "http://specs.openid.net/auth/2.0/identifier_select"),
    ];
    let qs: Vec<String> = q.iter().map(|(k, v)| format!("{}={}", k, urlencoding::encode(v))).collect();
    format!("https://steamcommunity.com/openid/login?{}", qs.join("&"))
}

/// Vérifie la réponse auprès de Steam (check_authentication) avant d'accepter l'identifiant.
pub async fn verify_openid(client: &reqwest::Client, returned: &str) -> Option<String> {
    let u = url::Url::parse(returned).ok()?;
    let mut params: Vec<(String, String)> = u.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
    if params.iter().find(|(k, _)| k == "openid.mode").map(|(_, v)| v.as_str()) != Some("id_res") { return None; }
    let claimed = params.iter().find(|(k, _)| k == "openid.claimed_id")?.1.clone();
    let id = regex::Regex::new(r"/openid/id/(\d{17})$").unwrap().captures(&claimed)?[1].to_string();
    for p in params.iter_mut() { if p.0 == "openid.mode" { p.1 = "check_authentication".into(); } }
    let text = client.post("https://steamcommunity.com/openid/login").form(&params).send().await.ok()?.text().await.ok()?;
    if regex::Regex::new(r"is_valid\s*:\s*true").unwrap().is_match(&text) { Some(id) } else { None }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn jeux_possedes() {
        let xml = "<gamesList><games><game><appID>570</appID><name><![CDATA[Dota 2]]></name><hoursOnRecord>1,204.5</hoursOnRecord></game></games></gamesList>";
        assert_eq!(parse_games_xml(xml), Some(vec![Owned { id: "570".into(), name: "Dota 2".into(), minutes: 72270 }]));
        assert_eq!(parse_games_xml("<response><error>private</error></response>"), None);
        let html = r#"<template id="gameslist_config" data-profile-gameslist="{&quot;rgGames&quot;:[{&quot;appid&quot;:4000,&quot;name&quot;:&quot;Garry&#39;s Mod&quot;,&quot;playtime_forever&quot;:600}]}"></template>"#;
        assert_eq!(parse_games_page(html), Some(vec![Owned { id: "4000".into(), name: "Garry's Mod".into(), minutes: 600 }]));
        assert_eq!(account_id("76561198000000000").as_deref(), Some("39734272"));
    }
}
