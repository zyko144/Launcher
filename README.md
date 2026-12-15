# Pulse

Un seul launcher pour tous tes jeux PC : Steam, Epic Games, GOG, EA, Ubisoft, Rockstar, Battle.net et Riot.
Rust (Tauri 2) + React (Vite), comptes Supabase, interface sombre en verre dépoli avec transitions fluides. Léger : ~10 Mo, peu de mémoire.

## Télécharger
Chaque commit construit Pulse sur Windows : **Releases › dernier** → `Pulse-Setup-x.y.z.exe` (installateur) ou `Pulse-portable-x.y.z.exe` (sans installation).
Les captures d'écran de chaque build sont sur la branche `captures`.

## Ce que fait Pulse
- **Bibliothèque unique** : jeux installés de chaque boutique, plus les jeux Steam déjà joués et les jeux Epic possédés (installables d'un clic). Un jeu présent sur deux boutiques n'apparaît qu'une fois.
- **Lancement discret** : Steam et Epic doivent tourner pour que leurs jeux démarrent (DRM). Pulse les démarre en arrière-plan, sans fenêtre (`steam -silent`, `silent=true` pour Epic), puis lance le jeu. Les jeux GOG démarrent directement, sans launcher.
- **Une image pour chaque jeu** : cache local de Steam → CDN Steam → images officielles Epic → même jeu trouvé sur le magasin Steam → SteamGridDB (clé gratuite, dans Réglages). Si rien n'existe, Pulse dessine une couverture. Images centrées et recadrées automatiquement.
- **Temps de jeu** mesuré (programme du dossier du jeu en cours), favoris, recherche `Ctrl K`.
- **Compte Pulse** : inscription / connexion, temps de jeu et favoris synchronisés entre PC. Utilisable aussi sans compte.

## Où sont les jeux lus
| Boutique | Source |
| --- | --- |
| Steam | `steamapps/libraryfolders.vdf`, `appmanifest_*.acf`, `userdata/*/config/localconfig.vdf` |
| Epic | `C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests\*.item` et `Catalog\catcache.bin` |
| GOG | registre `HKLM\SOFTWARE\WOW6432Node\GOG.com\Games` |
| EA, Ubisoft, Rockstar, Battle.net, Riot | « Applications installées » de Windows (clés Uninstall du registre) |

Les fichiers des boutiques sont seulement lus, jamais modifiés. Données de Pulse : `%APPDATA%\com.ath.pulse\` (`pulse.json`, `art\`, `details\`, `erreurs.log`).

## Commandes
```powershell
npm install
npm run dev        # Pulse en direct (Rust + interface)
npm test           # tests du cœur Rust (boutiques, fusion, textes)
npm run dist       # installateur dans src-tauri/target/release/bundle/nsis/
```

## Organisation
| Dossier | Contenu |
| --- | --- |
| `crates/pulse-core/` | Cœur en Rust : lecture des boutiques, images, fiches, lancement, temps de jeu |
| `src-tauri/` | Appli Tauri : fenêtre, commandes appelées par l'interface, images servies en local |
| `src/` | Interface React (pages Accueil, Bibliothèque, Fiche jeu, Réglages, Connexion) |
| `demo/` | Fausses boutiques pour les captures et les tests |
| `controller/` | Moteur manette C# (zones mortes façon Steam, ViGEmBus), gardé pour le Controller Hub |
