
# Route intelligente — voies réversibles et apprentissage par renforcement

Projet du cours « Advanced Machine Learning », inspiré de l’article de Huang (2024) sur le contrôle adaptatif du
trafic par apprentissage par renforcement. Application 100 % front-end (HTML, CSS, JavaScript, canvas 2D), sans
bibliothèque et sans serveur.

## Lancer l’application
1. Décompresser l’archive.
2. Double-cliquer sur `index.html` (Chrome, Edge ou Firefox, sur ordinateur).

Aucun `fetch()` n’est utilisé : les scénarios sont chargés par des balises `<script>`.
L’entraînement du DQN tourne dans un Web Worker construit à partir des fonctions déjà chargées (Blob) ; si le
navigateur refuse le Worker, l’entraînement continue sur le fil principal (message affiché dans le panneau).

## Architecture
| Fichier | Rôle |
|---|---|
| `index.html`, `style.css` | Interface, thème clair/sombre (variables CSS) |
| `js/config.js` | **Tous les paramètres** : seuils, durées, MIN_LANES, IDM, DQN, panneaux (MAX_SHIFT = 7 − MIN_LANES) |
| `scenarios/*.js` | Un fichier par scénario (`calme`, `pointe_AB`, `inversion_matin_soir`, `pic_soudain`) : demande en véh/h et par sens, de 0 h à 23 h |
| `js/engine.js` | Moteur : IDM, changements de voie, files d’attente, séparateur à 3 phases, accidents, ambulances, panneaux à messages variables, mesures |
| `js/controllers.js` | Règle à seuils, gestion des urgences, pilotage des 3 modes |
| `js/dqn.js` | Agent DQN en JavaScript pur (port de `dqn_agent.py`) + état, masque d’actions, niveau de congestion |
| `js/trainer.js` | Épisodes d’entraînement, démonstrations, comparaison des modes |
| `js/aiclient.js` | Web Worker (ou repli sur le fil principal) |
| `js/render.js`, `js/charts.js`, `js/main.js` | Dessin de la route, graphiques, tableau de bord et commandes |

Le moteur ne touche pas au DOM : le même code sert à l’affichage, à l’entraînement et à la comparaison.
La graine aléatoire (champ « Graine ») rend les simulations reproductibles. Les arrivées de véhicules utilisent
un flux aléatoire séparé : à graine égale, les trois modes reçoivent exactement la même demande.

## Modèle de la route
15 emplacements : 7 voies A→B, 1 séparateur, 7 voies B→A (14 voies, circulation à droite). Le séparateur se
déplace d’un emplacement à la fois, sans limite haute, tant que l’autre sens garde au moins `MIN_LANES` voies.
Horloge accélérée : 1 s simulée = 1 min de la journée (24 h = 1 440 s). Les demandes en véh/h sont appliquées
en temps simulé (12 000 véh/h = 3,3 véhicules par seconde simulée).

Mesures toutes les 10 s simulées, par sens. **Pression** = (véhicules à l’arrêt + en attente d’entrer) / voies
ouvertes, lissée par moyenne exponentielle (coefficient 0,4).

### Transfert sécurisé d’une voie (3 phases)
1. **Évacuation** : la voie à céder est fermée aux nouveaux véhicules, ceux qui s’y trouvent la quittent ; annulation après 60 s.
2. **Déplacement** : le séparateur glisse en 3 s jusqu’au nouvel emplacement.
3. **Validation** : la voie est ouverte à l’autre sens ; délai de sécurité de 40 s avant le transfert suivant.

### Règle à seuils
Transférer une voie vers un sens si sa pression ≥ 4 et dépasse celle de l’autre sens d’au moins 3, pendant
3 mesures consécutives. Retour au centre quand les deux pressions restent < 1 pendant 6 mesures.

### Urgences
- **Accident** : deux véhicules s’immobilisent et bloquent une voie (~50 s). Le système le **détecte par observation** :
  au moins deux véhicules immobiles depuis plus de 4 s, rapprochés sur une même voie, pendant que les autres voies du sens avancent.
- **Ambulance** : plus rapide, change de voie librement, ignore la limite affichée.
- Dans les deux cas, une voie est ajoutée au sens concerné sans attendre le délai de sécurité, puis une autre toutes
  les 20 s tant que l’urgence dure et que la pression reste ≥ 4. Si l’autre sens est déjà au minimum, le journal l’indique.
  Une fois l’urgence terminée, la règle normale reprend et le séparateur revient au centre quand le trafic est calme.

### Panneaux à messages variables
Un panneau par sens et des indicateurs par voie (flèche verte = ouverte, croix rouge = fermée, « ! » = voie d’accident).
Priorité des messages : ambulance, accident, transfert, vitesse. Vitesse selon la densité (< 10 → 110 km/h,
intermédiaire → 90, ≥ 25 ou véhicules à l’arrêt → 50) avec hystérésis ; 30 km/h en cas d’accident. La vitesse affichée limite
réellement la vitesse souhaitée des véhicules (`VMS_AFFECTS_SPEED` dans `config.js`).

## Agent DQN
**État (15 valeurs normalisées)** : position du séparateur (÷ 7), délai de sécurité restant ; pour chaque sens
(×2) : nombre de voies, densité, arrêtés par voie, en attente par voie, vitesse moyenne ; puis le déséquilibre entre
les deux pressions et la pression lissée de chaque sens.

**Actions (3)** : 0 = ne rien changer, 1 = donner une voie à A→B, 2 = donner une voie à B→A. Les actions interdites
(délai de sécurité, transfert en cours, minimum de voies atteint) sont masquées dans le choix de l’action et dans la cible.

**Décision** toutes les 30 s simulées.

**Récompense** = −0,5 × niveau de congestion + 1,0 × (amélioration depuis la décision précédente) − 0,3 par transfert,
où le niveau de congestion est la somme des deux pressions lissées divisée par 20.

**Réseau** : 15 → 64 → 64 → 3, ReLU, Adam, Double DQN, mémoire de rejeu de 20 000, réseau cible (copie tous les 200 pas),
γ = 0,9, ε-greedy, 8 pas de gradient par décision.

**Entraînement stable** : un tiers des épisodes sont des démonstrations jouées par la règle (15 % d’actions aléatoires),
avec une **perte à grande marge** (marge 0,8) pour imiter la règle ; puis pré-entraînement de 1 500 pas ; puis ε décroît de
0,30 à 0,05. Chaque épisode (8 h simulées) utilise un scénario aléatoire (pointes, hauteurs et sens favorisés tirés au hasard).
L’indicateur **cohérence** est le pourcentage de transferts faits vers le sens le plus chargé.
Le modèle se sauvegarde en JSON téléchargeable et se recharge depuis l’interface.

## Comparaison
Le bouton « Lancer la comparaison » simule la même journée (même scénario, même graine) avec les trois modes et affiche
temps d’attente moyen, vitesse moyenne, transferts et files maximales, avec export CSV (séparateur `;`, virgule décimale).

## Choix et limites à connaître
- Les paramètres IDM (T = 2 s) sont calibrés pour qu’une voie écoule ≈ 1 600 véh/h : sans cela, la route ne sature jamais.
- Un accident est déclaré « dégagé » quand la file qu’il a créée s’est dissipée, pas à l’instant où les véhicules sont retirés.
- Un entraînement court (60 épisodes ≈ 1 min) donne un agent proche de la règle ; les résultats varient avec la graine.
- Application conçue pour ordinateur (grand écran, souris) : pas de version mobile ni tactile.
