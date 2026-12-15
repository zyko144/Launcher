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

pub async fn fetch_owned(client: &reqwest::Client, steam_id: &str, api_key: &str) -> Result<Vec<Owned>, String> {
    if !api_key.is_empty() {
        let url = format!("https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key={}&steamid={steam_id}&include_appinfo=1&include_played_free_games=1&format=json", urlencoding::encode(api_key));
        if let Ok(r) = client.get(url).send().await {
            if let Ok(v) = r.json::<serde_json::Value>().await {
                if let Some(list) = v.pointer("/response/games").and_then(|g| g.as_array()) {
                    return Ok(list.iter().filter_map(|g| Some(Owned { id: g.get("appid")?.as_u64()?.to_string(), name: g.get("name")?.as_str()?.to_string(), minutes: g.get("playtime_forever").and_then(|m| m.as_u64()).unwrap_or(0) })).collect());
                }
            }
        }
    }
    let r = client.get(format!("https://steamcommunity.com/profiles/{steam_id}/games?tab=all&xml=1&l=english")).send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() { return Err(format!("Steam a répondu {}", r.status().as_u16())); }
    let text = r.text().await.map_err(|e| e.to_string())?;
    parse_games_xml(&text).ok_or_else(|| "private".into())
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
    }
}
