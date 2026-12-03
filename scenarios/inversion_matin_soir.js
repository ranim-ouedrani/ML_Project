/* Scénario « inversion matin / soir » : pointe du matin vers A→B (7 h–9 h),
   pointe du soir vers B→A (17 h–19 h). Demande en véhicules par heure et par sens,
   une valeur par heure de 0 h à 23 h (interpolation linéaire entre deux heures). */
window.SCENARIOS = window.SCENARIOS || {};
window.SCENARIOS.inversion_matin_soir = {
  nom: "Inversion matin / soir",
  demande: {
    AB: [600, 400, 300, 300, 500, 1500, 4500, 12000, 12000, 7000, 5000, 5000,
         5500, 5000, 5000, 5500, 7000, 9000, 8000, 6000, 3500, 2500, 1500, 900],
    BA: [600, 400, 300, 300, 400, 1000, 2500, 4000, 4500, 4000, 4500, 5500,
         6000, 5000, 5000, 6000, 10000, 12000, 12000, 7000, 4000, 2800, 1600, 900]
  }
};
