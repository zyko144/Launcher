# Architecture proposée et feuille de route

## Architecture de départ
Architecture à confirmer après l'analyse technique de Claude Code.

- C# / .NET LTS compatible avec les dépendances retenues.
- WPF pour l'application Windows.
- MVVM pour séparer interface et logique.
- SQLite pour les données locales.
- Services et adaptateurs indépendants par plateforme.
- Couche d'abstraction pour les contrôleurs.
- Logs, gestion d'erreurs et tests automatisés.
- Installateur Windows et mécanisme de mise à jour contrôlé.

Ne pas figer les choix de bibliothèques ou pilotes avant vérification de leur maintenance, licence, sécurité et compatibilité.

## Modules logiques
- Launcher.App : démarrage, fenêtres, navigation et composition.
- Launcher.Core : modèles, contrats et règles métier.
- Launcher.Data : SQLite, cache et persistance.
- Launcher.Integrations : adaptateurs des boutiques.
- Launcher.Controller : détection, calibration, profils et traitement.
- Launcher.Services : métadonnées, notifications, mises à jour et tâches système.

## Arborescence indicative
```text
PC-Gaming-Launcher/
├── docs/
│   ├── CAHIER_DES_CHARGES.md
│   ├── ARCHITECTURE_ET_ROADMAP.md
│   ├── DESIGN_SYSTEM.md
│   └── PROJECT_STATUS.md
├── prompts/
├── src/
│   ├── Launcher.App/
│   ├── Launcher.Core/
│   ├── Launcher.Data/
│   ├── Launcher.Integrations/
│   ├── Launcher.Controller/
│   └── Launcher.Services/
├── tests/
│   ├── UnitTests/
│   └── IntegrationTests/
├── assets/
│   └── design/
└── installer/
```

## Feuille de route
1. Analyse de faisabilité et architecture.
2. Design system et maquettes de toutes les pages.
3. Socle WPF/MVVM, navigation, base de données, logs et paramètres.
4. Bibliothèque locale et première intégration Steam.
5. Intégration Epic et autres plateformes selon faisabilité.
6. Controller Hub : détection, calibration et preuve de concept du traitement.
7. Téléchargements, mises à jour et jeux indépendants.
8. Amis et présence lorsque les API le permettent.
9. Démarrage Windows, notifications et mise à jour du launcher.
10. Tests de bout en bout, sécurité, optimisation et installateur.

## Règle de progression
Ne pas commencer plusieurs modules complexes en parallèle. Compiler, tester et valider chaque étape avant de poursuivre.
