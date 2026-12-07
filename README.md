# Luba.ia pour Windows

Application de bureau (Electron) qui affiche Luba (https://luba.web.app/) dans sa propre fenêtre.
L'interface se met donc à jour toute seule : seul le « shell » est dans l'installateur.

## Compiler (sans rien installer sur ton PC)
1. Mets ce dossier à la racine d'un dépôt GitHub (par ex. xau-cd/Lubadesktop).
2. Onglet Actions > « Compiler Luba pour Windows » > Run workflow. Récupère Luba-Setup.exe dans Artifacts.
3. Pour publier : pousse un tag `v1.0.0`. Le fichier est alors joint à une Release et le lien
   https://github.com/xau-cd/Lubadesktop/releases/latest/download/Luba-Setup.exe fonctionne.

## Nouvelle version
1. Change "version" dans package.json (ex. 1.1.0), commit, puis tag `v1.1.0`.
2. Mets à jour version-windows.json sur le site (version, url, notes) et déploie le site.
   Les utilisateurs voient « Mise à jour disponible » (une fois par session, au bout de 8 s).
   "minVersion" : en dessous, la mise à jour devient obligatoire.

## Raccourcis
F5 / Ctrl+R recharger · F11 plein écran · Ctrl + / Ctrl - / Ctrl 0 zoom

## Luba Code sur Windows
Dans l'onglet « Code » des résultats, chaque bloc de code renvoyé par Luba reçoit une barre d'outils :
- **Exécuter sur cet ordinateur** : Node.js (intégré, rien à installer), Python et PowerShell (s'ils sont installés).
  Sortie en direct, saisie pour le programme, bouton Arrêter, limite de 30 s et de 2 Mo de sortie.
- **Enregistrer…** : écrit le code dans le dossier de votre choix.
Sécurité : seule la page Luba peut appeler ces fonctions ; les fichiers restent dans le dossier choisi.
Fichiers : code-runner.js (moteur), desktop-code.js / desktop-code.css (interface injectée dans la page).
