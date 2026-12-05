# SW Rune Optimizer

Optimiseur de runes Summoners War gratuit, qui tourne entièrement dans le navigateur : ton export n'est envoyé nulle part.

## Utilisation

1. Exporte ton compte avec [SW Exporter](https://github.com/Xzandro/sw-exporter) (fichier `.json`).
2. Ouvre le site, charge le fichier, choisis un monstre.
3. Choisis les sets, les stats principales 2/4/6, les poids et les minimums, puis « Optimiser ».

> Le fichier exporté contient une clé de session du jeu. Ne le publie jamais (il est ignoré par `.gitignore`).

## Comment ça calcule

- **Stats finales** : base + bonus fixes + arrondi supérieur de (base × somme des %), plus les bonus de set et la stat principale des artefacts. PV de base = `con × 15`.
- **Score** : pour chaque stat avec un poids, le nombre de « jets max » de sous-stat 6★ gagnés sur la stat de base, multiplié par le poids. Un jet max vaut 8 % de la base pour PV/ATK/DEF, 6 VIT, 6 taux crit, 7 dégâts crit, 8 RES, 8 PRÉ. Le taux crit, la RES et la PRÉ sont plafonnés à 100.
- **Recherche exacte** (branch and bound) : renvoie toujours le vrai top N, sans approximation. Les combinaisons qui ne peuvent plus battre le top N sont coupées tôt (sets encore complétables, minimums atteignables, plafonds). Le calcul tourne dans un Web Worker.

Pas encore pris en compte : totem, leader skill, sous-stats d'artefacts, gemmes et meules futures.

## Développement

```bash
npm install
npm run dev        # serveur local
npm test           # formule vérifiée à la main + optimiseur comparé à la force brute
npm run build      # site statique dans dist/
```

`node test/engine.test.js chemin/vers/export.json` lance aussi quelques optimisations sur un vrai export.

## Mise en ligne (GitHub Pages)

Pousse le projet sur la branche `main` d'un dépôt GitHub, puis dans *Settings › Pages*, choisis *Source : GitHub Actions*. Le workflow `.github/workflows/deploy.yml` teste, construit et publie le site à chaque push.

## Structure

- `src/engine.js` : tous les calculs (stats, sets, score, recherche). Aucune dépendance au DOM.
- `src/worker.js` : lance la recherche hors du thread de la page.
- `src/main.js`, `index.html`, `src/style.css` : l'interface.
- `src/names.js` : noms des monstres, repris de SW Exporter.

## Contribuer

Les contributions sont les bienvenues : ouvre une issue ou une pull request. En proposant du code, tu acceptes qu'il soit publié sous la même licence que le projet.

## Licence

[PolyForm Noncommercial 1.0.0](LICENSE) : tu peux utiliser, modifier et partager ce code gratuitement pour tout usage non commercial (perso, associatif, recherche…). Toute utilisation commerciale (vente, service payant, intégration dans un produit commercial) est interdite sans l'accord de l'auteur.
