//! Cœur de Pulse, sans interface : boutiques, bibliothèque, images, fiches, lancement.
pub mod artwork;
pub mod details;
pub mod launcher;
pub mod library;
pub mod model;
pub mod registry;
pub mod roblox;
pub mod secure;
pub mod store;
pub mod steamweb;
pub mod stores;
pub mod text;
pub mod vdf;

/// Empreinte SHA-256 (hexadécimal minuscule) : vérifie qu'un fichier téléchargé est bien celui publié.
pub fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use crate::artwork::Artwork;
    use crate::library::Library;
    use crate::store::LocalStore;
    use crate::stores::{epic, steam, steam_account::Owned};
    use crate::text::norm_title;
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex};

    #[test]
    fn empreinte_sha256() {
        assert_eq!(crate::sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    fn demo() -> PathBuf { PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../demo") }

    #[test]
    fn steam_installes_possedes_outils_ecartes() {
        let r = steam::scan(Some(&demo().join("Steam")), &[], &[]);
        assert!(r.available);
        let ids: Vec<&str> = r.games.iter().map(|g| g.store_id.as_str()).collect();
        assert!(ids.contains(&"252950"));
        assert!(!ids.contains(&"228980"));
        let owned = r.games.iter().find(|g| g.store_id == "1091500").unwrap();
        assert!(!owned.installed && owned.needs_title);
        assert_eq!(r.games.iter().find(|g| g.store_id == "252950").unwrap().launch.as_ref().unwrap().target, "steam://rungameid/252950");
    }

    #[test]
    fn epic_manifests_lancement_silencieux() {
        let g = epic::scan(Some(&demo().join("Epic")), &[]);
        assert!(g.len() >= 4);
        for x in g { assert!(x.launch.unwrap().target.ends_with("action=launch&silent=true")); }
    }

    #[test]
    fn epic_catcache() {
        let dir = std::env::temp_dir().join(format!("pulse-epic-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("Catalog")).unwrap();
        let items = serde_json::json!([
            { "id": "it1", "namespace": "ns1", "title": "Jeu Possédé", "categories": [{ "path": "games" }], "releaseInfo": [{ "appId": "AppOne" }], "keyImages": [{ "type": "DieselGameBoxTall", "url": "https://x/tall.jpg" }] },
            { "id": "it2", "namespace": "ns1", "title": "Un DLC", "mainGameItem": { "id": "it1" }, "categories": [{ "path": "addons" }], "releaseInfo": [{ "appId": "Dlc" }] }
        ]);
        use base64::Engine;
        std::fs::write(dir.join("Catalog").join("catcache.bin"), base64::engine::general_purpose::STANDARD.encode(items.to_string())).unwrap();
        let g = epic::scan(Some(&dir), &[]);
        assert_eq!(g.len(), 1);
        assert_eq!(g[0].remote_art.as_ref().unwrap().cover.as_deref(), Some("https://x/tall.jpg"));
        assert!(g[0].install.as_ref().unwrap().target.contains("ns1%3Ait1%3AAppOne?action=install"));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn bibliotheque_une_carte_par_jeu_et_jeux_possedes() {
        let tmp = std::env::temp_dir().join(format!("pulse-lib-{}", std::process::id()));
        let store = Arc::new(Mutex::new(LocalStore::open(tmp.join("p.json"))));
        let art = Artwork::new(tmp.join("art"), "pulse-art://img/".into(), reqwest::Client::new(), Arc::new(String::new), tokio::runtime::Handle::current(), Arc::new(|_| {}));
        let lib = Library::new(store.clone(), art, Some(demo()), tmp.join("cache.json"));
        lib.scan().await;
        let v = lib.view();
        let rl: Vec<_> = v.games.iter().filter(|g| norm_title(&g.title) == norm_title("Rocket League")).collect();
        assert_eq!(rl.len(), 1);
        assert_eq!(rl[0].also_on.len(), 1);
        assert!(v.games.iter().any(|g| g.platform == "riot"));
        store.lock().unwrap().data.steam_accounts = vec![crate::store::SteamLink { steam_id: "76561198000000000".into(), owned: vec![Owned { id: "570".into(), name: "Dota 2".into(), minutes: 10 }], ..Default::default() }];
        lib.rebuild();
        let dota = lib.view().games.into_iter().find(|g| g.title == "Dota 2").unwrap();
        assert!(!dota.installed && dota.can_install);
    }
}
