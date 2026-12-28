# Revue du site par un collectionneur — 28 décembre 2026

But : visiter tout le site comme quelqu'un qui cherche une carte où investir, noter ce qui
cloche, corriger.

## Ce qui est bon
- Design sombre propre, cohérent d'une page à l'autre, gratuit et sans compte.
- Deal Finder riche : photo, prix, port, lien eBay, liens pour vérifier les ventes.
- Le site dit ses limites (prix demandés, bêta) au lieu de promettre des gains.
- Recrues à jour, enchères prudentes (« À surveiller »), menu cellulaire pratique.

## Corrigé dans cette passe
### Prix et rendements
- [x] Des cartes différentes étaient comparées ensemble (couleur, numéro) → faux gros rabais.
      `priceKeyForTitle` + mode strict : sans carte identique, pas de prix de référence.
- [x] Annonces « Complete your set » (carte au choix, prix d'appel) écartées.
- [x] Opportunités : l'IA inventait des cartes et des rendements. Maintenant : vraies cartes en
      vente avec leur prix demandé médian ; l'IA ne fait que commenter les chiffres.
- [x] Presque toutes les annonces affichaient « 6,9 » : « — » quand le prix n'est pas vérifiable.
- [x] « Carte rare » → « pas assez de comparables ».

### Classements
- [x] Minimum 10 matchs cette saison pour être classé (Opportunités, Pulse, Picks).
- [x] Joueurs : pas de score sous 10 matchs, couleurs de score visibles, Arizona et gardiens retirés.
- [x] Pulse : un joueur dans une seule section, vraie date de calcul.
- [x] « Joueur du jour » : top 15 à tour de rôle, au lieu du dernier score recalculé.
- [x] Nouvelles NHL mieux classées (contrat, blessure, repêchage).

### Textes et affichage
- [x] Faux « temps réel », « LIVE », « chaque jour » retirés ; anglais et jargon traduits.
- [x] Deal Finder : 24 annonces puis « Voir plus » ; carte qui dépassait l'écran ; prix coupés.
- [x] Accueil lisible en ~1 s ; l'invitation ne couvre plus les boutons sur cellulaire.
- [x] Vault déconnecté : bouton pour se connecter. Titre de Recrues à la bonne taille.
- [x] Message clair quand eBay refuse nos recherches.

## Reste à faire
- [ ] Ventes réelles (`sold_listings`) à la place des prix demandés : le plus gros manque.
- [ ] Revoir le score : le Backtest ne montre pas qu'il prédit les prix.
- [ ] Quota eBay (5000/jour) : 655 recherches en 7 h le 23 novembre et 123 en 2 h le 26 décembre,
      surtout sur des joueurs peu connus. Origine à trouver (robot ?), puis limiter.
- [ ] Nouvelles NHL en anglais (Sportsnet).
- [ ] Encan « plusieurs joueurs » encore possible dans Enchères.
