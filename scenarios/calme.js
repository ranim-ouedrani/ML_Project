/* Scénario « calme » : trafic faible et équilibré toute la journée (véhicules par heure et par sens). */
window.SCENARIOS = window.SCENARIOS || {};
window.SCENARIOS.calme = {
  nom: "Calme",
  demande: {
    AB: [300, 200, 200, 200, 300, 600, 1200, 1800, 1800, 1500, 1400, 1500,
         1600, 1500, 1400, 1500, 1800, 1900, 1700, 1300, 900, 700, 500, 400],
    BA: [300, 200, 200, 200, 300, 600, 1200, 1700, 1800, 1500, 1400, 1500,
         1600, 1500, 1400, 1500, 1800, 1900, 1700, 1300, 900, 700, 500, 400]
  }
};
