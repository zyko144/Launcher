//! GOG : jeux sans DRM, lancés directement par leur exécutable.
use crate::model::{Game, Launch};
use crate::registry;
use std::path::Path;

pub fn split_args(s: &str) -> Vec<String> {
    let re = regex::Regex::new(r#""[^"]*"|\S+"#).unwrap();
    re.find_iter(s).map(|m| m.as_str().trim_matches('"').to_string()).collect()
}

pub fn scan() -> Vec<Game> {
    let mut out = vec![];
    for (name, v) in registry::subkeys("HKLM", r"SOFTWARE\WOW6432Node\GOG.com\Games") {
        let get = |k: &str| v.get(k).map(|x| x.s()).filter(|s| !s.trim().is_empty());
        let id = get("gameID").unwrap_or(name);
        let Some(title) = get("gameName") else { continue };
        if !id.chars().all(|c| c.is_ascii_digit()) || get("dependsOn").is_some() { continue; }
        let exe = get("exe").or_else(|| match (get("path"), get("exeFile")) { (Some(p), Some(e)) => Some(Path::new(&p).join(e).to_string_lossy().into_owned()), _ => None });
        let installed = exe.as_ref().map(|e| Path::new(e).exists()).unwrap_or(false);
        out.push(Game {
            key: format!("gog:{id}"), platform: "gog".into(), store_id: id.clone(), title: Some(title), installed,
            install_dir: get("path"),
            launch: exe.map(|e| Launch { kind: "exe".into(), target: e, args: get("launchParam").map(|p| split_args(&p)).unwrap_or_default(), cwd: get("workingDir").or_else(|| get("path")) }),
            install: Some(Launch::new("uri", format!("goggalaxy://openGameView/{id}"))),
            ..Default::default()
        });
    }
    out
}
