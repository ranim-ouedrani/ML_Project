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

## Profils (version multi-utilisateurs)
Au lancement, un écran propose trois profils (le dernier choisi est mémorisé ; bouton « Changer de profil » dans la barre du haut).
Les trois profils partagent **la même simulation** : un accident créé côté administrateur apparaît côté ambulancier.

| Profil | Contenu |
|---|---|
| **Administrateur** | Le tableau de bord existant + trois onglets vides `Prédiction 1`, `Prédiction 2`, `Prédiction 3` (conteneurs `#pred1Root`, `#pred2Root`, `#pred3Root` dans `index.html`, prêts à remplir) |
| **Usager** | Choix du sens (A→B / B→A), vitesse maximale, panneau à messages variables, voies ouvertes, état de la circulation, alerte (accident, ambulance, changement de voies) |
| **Ambulancier** | Deux gros boutons **A→B / B→A** pour demander le passage, suivi en 4 étapes (demande, panneaux, en route, terminé), alertes d’accident, position sur la route, bouton « Simuler un accident (démo) » |

**Alerte d’accident** (ambulancier) : envoyée dès que le système *détecte* l’accident par observation (même détection que le tableau de bord).
Elle indique le sens, la voie, la distance depuis l’entrée, l’**heure de l’accident** et le temps écoulé, le nombre de véhicules à l’arrêt,
une **gravité estimée** (faible < 6 arrêtés ≤ moyenne < 15 ≤ élevée) et le **trajet estimé** à 140 km/h. « Accepter et partir » lance l’ambulance ;
le système ajoute alors une voie dans son sens (logique d’urgence inchangée). Son et vibration activables.

Nouveau fichier : `js/roles.js` (lit le moteur, n’appelle que `launchAmbulance` et `triggerAccident`). Modifications minimes ailleurs :
`main.js` expose `window.APP` et ne dessine que l’écran visible ; `render.js` : rendu 2D amélioré (accotements, véhicules vus du dessus avec
pare-brise, phares et feux stop, nuit avec phares). **Moteur, DQN, règle, config et scénarios : inchangés.**

Pistes pour les pages de prédiction : demande de la prochaine heure, risque de congestion par sens, configuration de voies conseillée.

## Authentification et vue 3D (version 3)
**Connexion** : écran en deux volets. On choisit le **type d’utilisateur** (administrateur, usager, ambulancier), puis nom + mot de passe ;
le type choisi doit correspondre à celui du compte. Onglet **Créer un compte** (3 caractères / 6 caractères minimum, confirmation du mot de passe ;
la création d’un compte *administrateur* demande le code `ROUTE2026`, modifiable dans `js/auth.js`). Blocage 30 s après 5 échecs.
Comptes de démonstration : `admin / admin123`, `usager / usager123`, `ambulance / amb123`. La session est mémorisée ; « Se déconnecter » la ferme.
Limite : tout reste dans le navigateur (localStorage, mots de passe hachés SHA-256 + sel). C’est une démonstration ; une vraie sécurité demande un serveur.

**Vue 3D** (`js/render3d.js`) : route en perspective sur canvas, sans bibliothèque : véhicules en volume (ombres, habitacle, cabine/remorque,
gyrophare), portiques avec signaux de voie, séparateur en relief, glissières, ciel jour/nuit avec phares. Bouton **Vue 2D / Vue 3D** sous la route.
Le rendu ne fait que lire l’état du moteur : **moteur, DQN et logique inchangés**.

## Version 4 : pages de prédiction (modèles MLP)
Les modèles Keras tournent **directement dans le navigateur** (couches Dense + ReLU/softmax ; Dropout et L2 n’agissent qu’à l’entraînement) :
`export_models.py` lit les `.keras` et les `.pkl` et écrit `js/models.js` ; `js/predictions.js` contient les deux pages. Aucun serveur ni TensorFlow requis.
Résultats vérifiés identiques à un calcul `numpy` des mêmes poids.

**Prédiction 1 : niveau de trafic** (`trafic_model/`, MLP 64→32→3, classes *Faible / Moyen / Élevé*). Formulaire : Date, Heure (0-23),
Jour férié, Météo (9 choix), Température (−30 → 37 °C), Pluie (0 → 55 mm, pas 0,5), Nuages (0 → 100 %, pas 5), limités aux valeurs vues à l’entraînement.
Affiche la classe, les probabilités et un profil sur 24 h. Variables : `is_weekend`, `is_holiday`, température en kelvin, pluie, nuages (standardisées),
heure / jour de la semaine / mois en sin-cos, météo One-Hot (Squall → Thunderstorm, Smoke → Haze).

**Prédiction 3 : durée d’ouverture d’une voie réversible** (`mlp_regularise_models/`, `total` et `restante`). Branchée sur la simulation : à chaque voie prêtée
(règle, DQN, manuel ou urgence) le modèle *total* prévoit la durée à l’ouverture, le modèle *restante* se recalcule en continu (avec le temps écoulé) ;
à la fermeture, le tableau compare le **prévu au réel**. Sans voie ouverte, la page donne la prévision « si on ouvrait une voie maintenant ».
Durées en secondes simulées (1 s simulée = 1 min de la journée).

**À vérifier** (le code qui a produit vos jeux de données n’était pas dans le projet) : j’ai reconstruit les variables à partir de leur nom et de leurs
statistiques (moyennes du `StandardScaler`) : pression = (arrêtés + en attente) / voies ouvertes, tendance sur 6 mesures (60 s), moyenne sur 30 mesures (300 s),
`rang_voie` = nombre de voies prêtées, `flux_entrant` = demande du scénario (véh/h), `limite_pmv` = limite affichée (km/h). Pour le modèle trafic : jour = jour de la
semaine (période 7, lundi = 0), mois = 1 à 12 (période 12), heure période 24. Si votre notebook a une définition différente, modifiez `engineFeatures()` / `vecTrafic()`
dans `js/predictions.js`.

Commandes : `python app.py` (serveur local) · `python export_models.py` (après ré-entraînement ; `pip install h5py joblib numpy "scikit-learn==1.6.1"`).

## Version 5 : aide à la décision pour l'administration de la route
**Prédiction 1 (niveau de trafic)** : jauge d'indice de charge (0-100), confiance du modèle, **recommandations d'exploitation** (configuration asymétrique,
surveillance, vitesse affichée selon la météo, verglas, jour férié / week-end), **heures de pointe / moyennes / creuses** (créneaux de travaux),
**impact de la météo** (même date et heure), **carte des 7 prochains jours** (cliquez une case pour la sélectionner), préréglages rapides
(Maintenant, Pointe du matin / soir, Nuit, Forte pluie, Neige) et **export CSV**. Les recommandations sont des règles indicatives déduites de la prévision :
elles ne sortent pas du modèle, à adapter à vos procédures (fonction `recoP1()` dans `js/predictions.js`).

**Prédiction 3 (durée d'ouverture d'une voie)** : anneau d'avancement, **décision recommandée** (Ouvrir, Maintenir, Surveiller le sens opposé, Préparer la fermeture,
Attendre, Ne pas ouvrir, Geler les voies) avec ses raisons (pression des deux sens, délai de sécurité, écart minimal, accident ou ambulance, limite de voies prêtées),
**graphique** de la durée restante prévue et des pressions, tableau **« Où ouvrir la prochaine voie ? »** (sens × cause, avec rentabilité = durée prévue ≥ 2 fois le délai de
sécurité + déplacement), bilan **prévu / réel** (nombre d'ouvertures, durée moyenne, erreur moyenne, biais) et export CSV.

**Synthèse croisée Prédiction 1 × Prédiction 3** : la date et la météo du formulaire de la Prédiction 1 donnent la charge attendue aux 6 prochaines heures de la simulation ;
elle est confrontée à la décision de la Prédiction 3 (ex. « charge en hausse : garder la voie ouverte », « charge faible : ouverture à reconsidérer », « météo défavorable :
abaisser la limite avant tout transfert »).

Correction : les badges des pages de prédiction utilisent la classe `.pill` (la classe `.chip` ajoutée en v4 déformait les carrés de voies du tableau de bord).

## Version 6 (finale) : Gravité, console ambulancier synchronisée, habillage 3D
**Onglets de l'administrateur** : *Tableau de bord · Trafic (prédiction 1) · Gravité (prédiction 2) · Durée (prédiction 3)*.

**Gravité** (`gravite_model/`, ANN 21→128→64→4, US Accidents) : bandeau orange (le modèle prédit la gravité d'un accident *déjà survenu*, pas sa probabilité ;
ROC-AUC macro mesuré lu dans `model_metrics.json`), formulaire de 13 champs en 3 blocs avec plages et erreurs en rouge sous le champ, panneau de résultat
(pastille de classe verte / bleue / orange / rouge, probabilités, phrase d'interprétation, note méthodologique), recommandations d'intervention, impact de la météo et de
l'heure, tableau de fiabilité du modèle. Les 4 boutons d'exemples lisent `gravite_model/exemples_classes.json` : le fichier fourni contient des **scénarios types** générés
à partir du modèle ; remplacez-le par de vrais accidents du jeu de test (même format) pour des exemples réels, puis lancez `python export_models.py`.
Le calcul reproduit exactement `features.py` + le préprocesseur + le modèle (vérifié sur 5 cas).

**Alertes d'accident en temps réel entre comptes** : l'administrateur héberge la simulation ; l'ambulancier et l'usager reçoivent une **copie vivante** (route 3D) et
l'ambulancier reçoit une **alerte plein écran** (son, vibration, notification du navigateur, titre de l'onglet qui clignote) ; « Accepter et partir » et « Demander le
passage » lancent l'ambulance dans la simulation de l'administrateur, qui affiche une notification. Une pastille indique « Ambulance en ligne » / « Connecté à l'administrateur ».
- Même navigateur (onglets) : fonctionne directement (BroadcastChannel), y compris en ouvrant `index.html`.
- **Navigateurs ou appareils différents** (ex. administrateur dans Brave, ambulancier dans Chrome ou sur un téléphone) : lancer `python app.py` et ouvrir
  `http://localhost:8000` partout (autre appareil du même Wi-Fi : l'adresse « Réseau » affichée au lancement).
- Sans administrateur en ligne, chaque compte garde sa propre simulation (« Mode autonome »).
- La session est propre à chaque onglet : deux comptes peuvent être ouverts en même temps dans un même navigateur.
Nouveaux fichiers : `js/bus.js` (messagerie), `js/sync.js` (instantanés et commandes), `app.py` (serveur local + relais `/api`).

**Habillage** : cartes en relief, boutons « touches » qui s'enfoncent, survol en perspective, scènes 3D (tableau de bord, usager, ambulancier), thème clair et sombre.
