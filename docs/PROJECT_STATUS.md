# Project Status

Mis à jour le 11 décembre 2026.

## État
- [x] Concept et périmètre initial définis
- [x] Direction artistique de référence créée
- [x] Cahier des charges initial rédigé
- [x] Analyse de faisabilité technique (doc « PC Gaming Launcher — Analyse technique »)
- [ ] **En cours — Preuve de concept manette (go / no-go)**
  - [x] Moteur : zones mortes intérieure et extérieure, formes cercle / carré / croix, anti-zone morte + buffer, courbes (5 prédéfinies + personnalisée), sensibilité, inversion, calibration, gâchettes
  - [x] 45 tests unitaires (dont : sortie identique en profil neutre, aucune allocation)
  - [x] Mesure du coût : 1 à 83 ns par état complet de manette, 0 octet alloué
  - [x] Appli console Windows : lecture XInput + traitement + temps en direct
  - [x] Choix du pilote : ViGEmBus 1.22 (gratuit, signé, archivé) en attendant un pilote maison
  - [x] Sortie virtuelle codée (`Launcher.Controller.ViGEm`), compilée contre le code du client ViGEm v1.21.256
  - [x] Valeurs au format Steam : zones mortes 0 à 32767, défaut 8192, modes Aucune / Par défaut / Personnalisée
  - [x] Mesure intégrée : traitement + envoi, envoi → visible en XInput, écart entre lectures
  - [x] Import des réglages Steam : lecture des fichiers .vdf de Steam, zone morte intérieure traduite, autres réglages listés tels quels
  - [x] Import Steam validé sur les vraies configs Rocket League d'Ath (PS5), vérifié à l'écran dans Steam : stick gauche = source Personnalisée, curseur 0 à 88, croix, linéaire, sensibilités 100 %
  - [x] Logique Steam reprise : source Aucune / Par défaut / Personnalisée, curseur 0 à 100 à deux poignées, sensibilité horizontale et verticale
  - [x] Section Sortie de Steam : axe de sortie, rotation de la sortie, choix du stick envoyé au jeu (coût mesuré : < 100 ns par état, 0 allocation)
  - [ ] Import Steam : confirmer les autres valeurs (deadzone_shape 1 et 2, deadzone_enable_type 0 et 1 (2 = Personnalisée)) et les clés zone extérieure, anti-zone morte, courbe quand une config les contiendra
  - [ ] Test sur PC Windows avec une vraie manette (guide : docs/TESTER_LA_MANETTE.md)
  - [ ] Réglages ressentis dans un jeu Steam et un jeu Epic
  - [ ] Capture des sorties de Steam Input et test de parité point par point
  - [ ] Latence ajoutée totale mesurée (< 1 ms)
- [x] Maquettes des 7 écrans (lien : PC Gaming Launcher — Maquettes), en attente de validation
- [ ] Maquettes validées par Ath
- [ ] **En cours — Launcher (appli WPF)**
  - [x] Bibliothèque locale : fusion des boutiques (un jeu présent sur deux boutiques s'affiche une fois, copie installée en priorité), favoris, temps de jeu, jeux ajoutés à la main, sauvegarde sûre, dernière liste affichée au démarrage, une boutique en panne ne bloque pas les autres
  - [x] Steam : jeux installés lus dans libraryfolders.vdf + appmanifest_*.acf (format vérifié sur les fichiers d'Ath), outils Steam écartés, installation en cours repérée, lancement steam://rungameid
  - [x] Images Steam reprises du cache local (format récent vu chez Ath + ancien format), rien à télécharger
  - [x] Epic : jeux installés lus dans les manifests .item, DLC écartés, lancement par le launcher Epic
  - [x] Temps de jeu mesuré au lancement (programme du dossier du jeu, marche aussi via Steam / Epic)
  - [x] Manette dans l'appli : activation, profil par défaut + profil par jeu appliqué au lancement, changement à chaud, aperçu en direct
  - [x] Écrans écrits : Accueil, Bibliothèque, Controller Hub (réglages et noms de Steam, détails en bleu)
  - [x] Logique des écrans vérifiée hors Windows (22 vérifications) ; 54 tests au total
  - [ ] Première compilation et lancement sur Windows (le XAML ne peut pas être compilé ici)
  - [x] Optimisé (400 jeux, mesuré sur Windows) : bibliothèque 5,2 s → 0,1 s, retour sur la page 1,8 s → 4 ms, recherche 1,5 s → 45 ms, mémoire 400 → 80 Mo
  - [x] Manettes PS5 / PS4 en direct (USB, Bluetooth), batterie affichée (PS5, PS4, Xbox sans fil)
  - [x] Config manette Steam reprise toute seule au 1er lancement d'un jeu Steam (une seule fois ; « Réinitialiser » l'empêche)
  - [x] En fond : icône près de l'horloge, fermer = cacher, lancement avec Windows (réduit), une seule instance, manette virtuelle activée dès qu'une manette est branchée (option)
  - [ ] Fiche jeu, Paramètres
- [ ] Autres intégrations
- [ ] Autres intégrations
- [ ] Controller Hub complet (restauration, coupure d'urgence, liste anti-triche, vibrations PS5)
- [ ] Téléchargements et mises à jour
- [ ] Amis et présence
- [ ] Démarrage Windows
- [ ] Mise à jour du launcher
- [ ] Tests de bout en bout
- [ ] Installateur Windows

## Limites connues
- Formules des courbes : exposants provisoires (Agressive 0,6 · Relax 1,5 · Large 2 · Très large 3). Valve ne publie pas les siennes ; elles seront recalées sur des sorties de Steam capturées.
- Définition des formes carré et croix : déduite du comportement observé de Steam (diagonales à (1, 1)). À confirmer par la capture.
- Lecture XInput uniquement (manettes Xbox et compatibles). GameInput (PlayStation, Switch, HID) viendra après la preuve de concept.
- Sortie via ViGEmBus : pilote archivé, plus de mises à jour. À remplacer par un pilote maison (certificat EV ~300 $/an) quand le projet aura des revenus.
- Lecture XInput par interrogation toutes les ~1 ms : peut ajouter jusqu'à 1 ms. GameInput (lecture par notification) réglera ce point.
- HidHide doit être réglé à la main pour masquer la vraie manette au jeu.

## Bugs connus
Aucun.

## Limites du launcher
- Seuls les jeux installés sont vus (Epic n'a pas d'API publique pour la bibliothèque complète).
- Manettes PlayStation (PS5 DualSense, DualSense Edge, PS4) lues en direct par HID, USB et Bluetooth : décodage testé sur des rapports construits d'après la documentation, **pas encore essayé sur une vraie manette**. Pas encore de vibrations, gâchettes adaptatives, lumière ni pavé tactile (clic = Back).
- Avec HidHide, le launcher doit être dans les applications autorisées pour voir la manette.
- Curseur « Aucune sortie / Sortie max » : deux curseurs au lieu d'un curseur à deux poignées pour l'instant.

## Prochaine tâche
Ath : `dotnet run -c Release --project src/Launcher.App` sur Windows et renvoyer les erreurs de compilation ou une capture. Puis le test manette (docs/TESTER_LA_MANETTE.md).

## Règle
Ne cocher une fonctionnalité que lorsque son implémentation et ses tests ont été vérifiés.
