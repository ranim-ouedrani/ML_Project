/* ============================================================================
   config.js — tous les paramètres de l’application (modifiables ici)
   Les durées sont en secondes SIMULÉES. L’horloge de la journée va 60 fois plus
   vite : 1 s simulée = 1 min de la journée (24 h = 1 440 s simulées).
   Les demandes (véhicules/heure) sont appliquées en temps simulé : 12 000 véh/h
   = 3,33 véhicules par seconde simulée.
   ========================================================================== */
const CONFIG = {
  SEED: 42,                    // graine aléatoire (reproductibilité)
  DEFAULT_SCENARIO: "inversion_matin_soir",

  // --- Géométrie : 15 emplacements = 7 voies A→B + séparateur + 7 voies B→A
  LANES_PER_DIR: 7,
  MIN_LANES: 2,
  get MAX_SHIFT() { return this.LANES_PER_DIR - this.MIN_LANES; },   // décalage maximal du séparateur (5 → 12/2)                // minimum de voies par sens (le séparateur ne va pas plus loin)
  LANE_W: 3.2,                 // largeur d’une voie (m)
  ROAD_LENGTH: 400,            // longueur de la route simulée (m)
  SPEED_LIMIT_DEFAULT: 110 / 3.6,   // limite affichée par défaut (m/s)

  // --- Mesures (toutes les 10 s simulées)
  SAMPLE_EVERY: 10,
  EMA_ALPHA: 0.4,              // lissage exponentiel de la pression
  HIST_MAX: 432,               // nombre de mesures conservées pour les graphiques

  // --- Règle à seuils et urgences
  P_HIGH: 4, P_LOW: 1, P_MARGIN: 3,   // pression « congestionné » / « calme » / écart minimal entre les deux sens
  HOLD_SAMPLES: 3,             // mesures consécutives avant un transfert (3 × 10 s)
  CALM_SAMPLES: 6,             // mesures calmes avant le retour à la position neutre
  EMERGENCY_ADD_EVERY: 20,     // urgence : une voie de plus toutes les 20 s si la pression reste ≥ P_HIGH
  ACCIDENT_DURATION: 50,       // durée avant dégagement d’un accident (s simulées)
  AMBULANCE_SPEED_KMH: 140,
  ACCIDENT_DETECT_STOP: 4,     // immobiles depuis plus de 4 s pour déclarer un accident

  // --- Panneaux à messages variables (vitesse affichée = vitesse maximale réelle)
  VMS_AFFECTS_SPEED: true,
  VMS_DWELL: 5,                // durée minimale d’un affichage (hystérésis temporelle)
  VMS_ACCIDENT_KMH: 30,

  // --- Agent DQN (voir README) : état 15 valeurs, 3 actions, décision toutes les 30 s
  N_STATE: 15, N_ACTIONS: 3, DECISION_EVERY: 30,
  HIDDEN: [64, 64], GAMMA: 0.9, LR: 1e-3, BATCH: 64, BUFFER: 20000, TARGET_EVERY: 200,
  MARGIN: 0.8, MARGIN_WEIGHT: 1.0,
  REWARD_SCALE: 20, LEVEL_W: 0.5, DIFF_W: 1.0, CHANGE_PENALTY: 0.3,
  UPDATES_PER_DECISION: 8, PRETRAIN_STEPS: 1500,
  EPS_DEMO: 0.15, EPS_AFTER_DEMO: 0.30, EPS_END: 0.05,
  TRAIN_EPISODES: 60, TRAIN_HORIZON: 480,   // épisodes d’entraînement, durée d’un épisode (s simulées)

  // --- Simulation
  DT: 0.1,                     // pas de temps physique (s simulées)
  MAX_WAITING: 3000,           // taille maximale de la file « en attente d’entrer » par sens
  TRUCK_SHARE: 0.12,           // part de camions (≈ 12 %)

  // --- Modèle IDM (accélération a, freinage confortable b, temps inter-véhicules T, distance d’arrêt s0).
  //     T est calibré pour qu’une voie écoule ≈ 1 600 véh/h : 7 voies saturent vers 11 000 véh/h, 8 voies tiennent 12 000.
  IDM: {
    car:   { A: 1.4, B: 2.0, T: 2.0, s0: 2.0 },
    truck: { A: 0.9, B: 1.8, T: 2.3, s0: 3.0 }
  },
  CAR_SPEED_KMH:   [100, 120], // vitesse souhaitée en circulation libre
  TRUCK_SPEED_KMH: [70, 85],
  CLOSING_LANE_SPEED: 12,      // vitesse (m/s) des véhicules sur une voie en cours de fermeture

  // --- Transfert d’une voie (procédure sécurisée en 3 phases)
  DRAIN_TIMEOUT: 60,           // 1. évacuation : annulation si la voie n’est pas vide après ce délai
  MOVE_SECONDS: 3,             // 2. déplacement : durée de l’animation du séparateur
  SAFETY_COOLDOWN: 40,         // délai minimal entre deux transferts

  // --- Apparence des véhicules : [nom, longueur (m), largeur (m), part]
  CAR_MODELS: [["berline", 4.8, 1.85, .40], ["citadine", 4.0, 1.75, .30],
               ["break", 4.9, 1.85, .18], ["monospace", 4.7, 1.90, .12]],
  TRUCK_MODELS: [["camion", 9.0, 2.5, .60], ["semi", 16.5, 2.55, .40]],
  CAR_COLORS: [["#f5f5f5", .22], ["#19191c", .16], ["#787d82", .16], ["#bec3c8", .14],
               ["#1e50aa", .10], ["#be2328", .09], ["#236e46", .04], ["#cdb996", .05], ["#eb7d1e", .04]],
  TRUCK_COLORS: [["#ebebeb", .4], ["#283c78", .2], ["#aa2828", .2], ["#5a5f64", .2]]
};

/* Périodes de la journée (heure de début incluse, heure de fin exclue) */
const PERIODES = [
  [0, 6, "Nuit"], [6, 7, "Début de matinée"], [7, 9, "Pointe du matin"],
  [9, 12, "Matinée"], [12, 14, "Déjeuner"], [14, 17, "Après-midi"],
  [17, 19, "Pointe du soir"], [19, 22, "Soirée"], [22, 24, "Nuit"]
];
function periodeAt(hour) {
  for (const [a, b, nom] of PERIODES) if (hour >= a && hour < b) return nom;
  return "Nuit";
}
