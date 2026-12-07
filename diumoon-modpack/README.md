# Diumoon - depot du modpack

Tout ce qui est dans `files/` est telecharge chez les joueurs par le launcher.
`manifest.json` (la liste des fichiers) est genere AUTOMATIQUEMENT par GitHub a chaque push.

## Mettre a jour le jeu
1. Modifie `files/` : ajoute, remplace ou supprime des .jar dans `files/mods/`.
2. Push (ou envoie les fichiers sur GitHub depuis le site).
3. Attends 1 minute : l'action "Generer le manifest" cree le nouveau manifest.json.
4. Les joueurs cliquent sur JOUER : le launcher installe ce qui manque, remplace ce qui a change,
   supprime ce qui n'existe plus.

Limite GitHub : 100 Mo maximum par fichier.
