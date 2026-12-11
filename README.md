# PC Gaming Launcher

Launcher Windows (C#, .NET 10, WPF) avec un Controller Hub dont les zones mortes reproduisent celles de Steam Input.

État : premier launcher utilisable (accueil, bibliothèque Steam + Epic, Controller Hub). Voir `docs/PROJECT_STATUS.md`.

## Prérequis
- Windows 10 ou 11
- SDK .NET 10 : https://dotnet.microsoft.com/download/dotnet/10.0
- Une manette Xbox (ou compatible XInput) pour la démo

## Commandes
```powershell
dotnet run -c Release --project src/Launcher.App           # lance le launcher
dotnet test                                                # tests (moteur manette + bibliothèque)
dotnet run -c Release --project tools/Launcher.Controller.Bench   # coût par état de manette
dotnet run -c Release --project poc/ControllerPoc -- croix 8192 --sortie --latence   # démo dans un vrai jeu
dotnet run -c Release --project poc/ControllerPoc -- --steam 252950 --sortie       # reprend tes réglages Steam de Rocket League
```
Formes acceptées par la démo : `cercle`, `carre`, `croix`. Installation du pilote et réglages : `docs/TESTER_LA_MANETTE.md`.

## Organisation
| Dossier | Contenu |
| --- | --- |
| `src/Launcher.App` | Appli WPF : accueil, bibliothèque, Controller Hub |
| `src/Launcher.Core` | Bibliothèque de jeux (fusion des boutiques, favoris, temps de jeu, jeux ajoutés à la main), lecteur .vdf |
| `src/Launcher.Integrations` | Lecture des jeux Steam et Epic installés, images Steam, lancement, mesure du temps de jeu |
| `src/Launcher.Controller/Runtime` | Manette en marche dans l'appli, profils par jeu enregistrés |
| `src/Launcher.Controller/Engine` | Moteur : zones mortes, formes, anti-zone morte, courbes, calibration, gâchettes |
| `src/Launcher.Controller/Input` | Lecture XInput (GameInput plus tard) |
| `src/Launcher.Controller/Output` | Contrat de la manette virtuelle |
| `src/Launcher.Controller.ViGEm` | Sortie via le pilote ViGEmBus (Xbox 360 virtuelle) |
| `tests/Launcher.Controller.Tests`, `tests/Launcher.Core.Tests` | Tests xUnit |
| `tools/Launcher.Controller.Bench` | Mesure de performance et export des courbes |
| `poc/ControllerPoc` | Démo console Windows |
| `docs/` | Cahier des charges, architecture, design system, état du projet |

## Où l'appli range ses données
`%LOCALAPPDATA%\PCGamingLauncher\` : `library.json` (favoris, temps de jeu, jeux ajoutés), `controller.json` (profils manette), `erreurs.log`.
Les fichiers de Steam et d'Epic sont seulement lus, jamais modifiés.

## Règles de performance du moteur
- Paramètres précalculés à la création du profil ; `Process` ne fait que des calculs flottants.
- Aucune allocation pendant le traitement (vérifié par les tests).
- Profil neutre = passage direct, l'entrée ressort identique.
