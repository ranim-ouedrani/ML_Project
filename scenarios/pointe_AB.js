/* Scénario « pointe A→B » : forte pointe vers A→B, l’autre sens reste fluide. */
window.SCENARIOS = window.SCENARIOS || {};
window.SCENARIOS.pointe_AB = {
  nom: "Pointe vers A→B",
  demande: {
    AB: [600, 400, 300, 300, 600, 2000, 6000, 12500, 12500, 10000, 7000, 6000,
         6000, 6000, 6500, 8000, 9500, 10000, 8000, 6000, 3500, 2500, 1500, 900],
    BA: [400, 300, 200, 200, 300, 600, 900, 1200, 1300, 1200, 1300, 1500,
         1600, 1500, 1400, 1500, 1800, 1800, 1500, 1200, 900, 700, 500, 400]
  }
};
