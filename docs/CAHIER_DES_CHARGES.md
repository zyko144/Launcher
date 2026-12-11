# Cahier des charges — PC Gaming Launcher

## 1. Vision
Créer une application Windows indépendante qui centralise les bibliothèques de jeux PC, facilite leur lancement et leur gestion, et propose un espace avancé de configuration des manettes.

Le nom et le logo sont à définir ultérieurement.

## 2. Identité visuelle
- Palette : noir profond, gris anthracite, gris clair et blanc.
- Style : premium, sobre, épuré.
- Grandes affiches et bannières de jeux.
- Sidebar verticale à gauche.
- Typographie moderne et lisible.
- Coins légèrement arrondis.
- Animations discrètes et transitions fluides.
- Pas de néon excessif ni de dégradés multicolores.
- Interface utilisable sur différentes tailles de fenêtres Windows.

L'image `../assets/design/launcher_concept.png` est la référence visuelle principale.

## 3. Navigation
1. Accueil
2. Bibliothèque
3. Controller Hub
4. Téléchargements
5. Amis
6. Paramètres

## 4. Accueil
- Grande bannière de jeu mise en avant.
- Actions Jouer et Plus d'informations.
- Continuer à jouer.
- Favoris.
- Récemment ajoutés.
- Jeux les plus joués.
- Recherche globale.
- Notifications et profil.
- Sélection des jeux mise en avant à partir de données réelles : favoris, temps de jeu, derniers lancements et nouveautés.

## 5. Bibliothèque universelle
Plateformes ciblées : Steam, Epic Games, Ubisoft Connect, EA App, GOG, Battle.net, Xbox / PC Game Pass, autres boutiques et jeux indépendants.

Fonctions :
- Importation des bibliothèques lorsque possible.
- Détection des jeux locaux et installés.
- Ajout manuel d'un exécutable.
- Détection des doublons.
- Identification de la plateforme.
- Jaquette, bannière, logo, description, éditeur, date de sortie et genre.
- Recherche, filtres, favoris et tri.
- Temps de jeu et dernière utilisation.
- État d'installation.
- Modification manuelle des métadonnées et illustrations.
- Cache local des métadonnées et images.

## 6. Comptes et plateformes
- Privilégier les méthodes d'authentification officielles.
- Ne jamais demander ni stocker les mots de passe des boutiques en clair.
- Respecter les API, autorisations, conditions d'utilisation et limites de chaque fournisseur.
- Lorsque l'installation ou la mise à jour doit être effectuée par le client officiel, le launcher orchestre l'action et présente l'état disponible.
- Ne jamais contourner les licences ou DRM.

## 7. Installations et mises à jour
- Installation, désinstallation et lancement lorsque pris en charge.
- Détection des mises à jour lorsque les interfaces le permettent.
- Progression, vitesse et estimation du temps si disponibles.
- File d'attente.
- Pause/reprise uniquement si la plateforme le permet.
- Historique des opérations.
- Vérification de l'espace disque.
- Gestion des dossiers d'installation.
- Jeux indépendants : gestionnaire autonome possible lorsque la source et les droits le permettent.
- Ne jamais afficher une opération comme terminée sans confirmation réelle.

## 8. Controller Hub
Compatibilité visée : manettes Xbox, PlayStation, Nintendo, USB, Bluetooth et périphériques HID compatibles avec Windows.

Fonctions :
- Détection et identification du contrôleur.
- État de connexion et batterie si exposée.
- Test des boutons et des sticks.
- Calibration.
- Zone morte gauche et droite.
- Formes circulaire, carrée et croix.
- Courbes de réponse et sensibilité.
- Profils globaux et profils par jeu.
- Chargement automatique du profil au lancement.
- Restauration du profil précédent à la fermeture.
- Bouton de désactivation/retour au comportement standard.

Deux approches à étudier :
1. Steam Input, uniquement via les interfaces réellement accessibles et supportées.
2. Moteur indépendant avec traitement des entrées et sortie virtuelle si nécessaire.

Les formes de zones mortes doivent être de vraies transformations mathématiques des entrées analogiques, pas de simples options visuelles.

Avant de choisir un pilote virtuel, vérifier sa maintenance, sa signature, sa licence, sa compatibilité Windows, ses exigences d'installation et les risques anti-triche. Prévoir consentement explicite, installation et désinstallation propres. Ne pas s'appuyer automatiquement sur un pilote ancien ou archivé.

La compatibilité doit être testée dans de vrais jeux. Ne pas promettre une compatibilité universelle avant validation.

## 9. Amis et présence
- Liste d'amis et statuts uniquement lorsque les plateformes donnent accès à ces données.
- Jeu actuellement lancé et plateforme si disponible.
- Liens vers les profils.
- Respect strict des permissions et restrictions des fournisseurs.
- Ne pas promettre une liste d'amis universelle si les API ne le permettent pas.

## 10. Paramètres et automatisations
- Comptes connectés.
- Emplacements d'installation.
- Recherche et synchronisation des bibliothèques.
- Démarrage automatique avec Windows, activable/désactivable.
- Réduction dans la zone de notification si souhaitée.
- Notifications.
- Préférences d'affichage.
- Mises à jour automatiques du launcher, désactivables.
- Sauvegarde et restauration de la configuration.

## 11. Qualité, sécurité et fiabilité
- Aucun bouton fictif.
- Aucune fonctionnalité simulée présentée comme terminée.
- Aucune suppression sans confirmation.
- Ne pas écraser les installations ou fichiers de jeux.
- Secrets et jetons protégés via les mécanismes sécurisés de Windows.
- Architecture modulaire et extensible.
- Logs et gestion centralisée des erreurs.
- Tests unitaires et tests d'intégration.
- Vérification des dépendances et licences.
- Documentation des limites connues.
- Mises à jour du launcher signées et vérifiées si le mécanisme de distribution le permet.

## 12. Critères d'acceptation
Une fonctionnalité est terminée uniquement si :
- son comportement est implémenté ;
- les états de réussite et d'échec sont gérés ;
- les tests correspondants passent ;
- les limites sont documentées ;
- elle a été testée dans l'environnement cible lorsque cela est nécessaire.

Maintenir `PROJECT_STATUS.md` avec les fonctionnalités terminées, en cours, non commencées, bugs connus, tests et prochaines tâches.
