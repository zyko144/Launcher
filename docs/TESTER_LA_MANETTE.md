# Tester la manette dans un vrai jeu

Tout est gratuit. Compte 15 minutes la première fois.

## 1. Installer (une seule fois)
1. **SDK .NET 10** : https://dotnet.microsoft.com/download/dotnet/10.0
2. **ViGEmBus 1.22** (pilote de manette virtuelle, signé) :
   https://github.com/nefarius/ViGEmBus/releases → `ViGEmBus_1.22.0_x64_x86_arm64.exe`. Redémarre après.
3. **HidHide** (cache la vraie manette au jeu, sinon il en voit deux) :
   https://github.com/nefarius/HidHide/releases → dernier `HidHide_x.x.xxx_x64.exe`. Redémarre après.

## 2. Régler HidHide (une seule fois)
1. Compile la démo une fois : `dotnet build -c Release poc/ControllerPoc`
2. Ouvre **HidHide Configuration Client**.
3. Onglet **Applications** : ajoute `poc\ControllerPoc\bin\Release\net10.0-windows\ControllerPoc.exe`.
4. Onglet **Devices** : coche ta vraie manette, puis coche **Enable device hiding**.
5. Pour arrêter le masquage plus tard : décoche **Enable device hiding**.

## 3. Lancer
```powershell
dotnet run -c Release --project poc/ControllerPoc -- --steam 252950 --sortie --latence
```
- `--steam 252950` reprend ta config manette Steam de Rocket League. Recopie-moi la liste des réglages affichée au début.
- Sans `--steam` : `croix 8192` = forme et zone morte (0 à 32767) au choix.
- **Espace** coupe ou rétablit les réglages en direct : compare dans le jeu.
- **Échap** quitte et débranche la manette virtuelle.

## 4. Dans Steam
Garde ta config manette Rocket League telle quelle (le launcher la lit), puis pour le test : Propriétés → Manette → **Désactiver Steam Input**. Sinon Steam retraite la manette virtuelle par-dessus nos réglages.

## 4 bis. Rocket League
1. Entraînement libre, **sans Easy Anti-Cheat** (Steam propose le choix au lancement).
2. Match privé **avec** Easy Anti-Cheat : le jeu se lance-t-il, la manette répond-elle ?
3. **Pas de classé** avant validation des deux étapes.

## 5. Ce qu'il faut me renvoyer
- Une capture de la console après 1 minute de jeu (les 3 lignes de temps).
- Si les réglages se sentent dans le jeu, avec Espace : oui / non.
- Le jeu testé (un jeu Steam, puis un jeu Epic).

## Attention
- **Pas de jeu en ligne avec anti-triche** pendant les tests (Battlefield, FC, Apex, Call of Duty, Valorant…) : risque de ban. Jeux solo uniquement.
- ViGEmBus n'est plus mis à jour par son auteur. Il marche sur Windows 10/11 aujourd'hui ; on le remplacera par notre propre pilote quand le projet rapportera.
