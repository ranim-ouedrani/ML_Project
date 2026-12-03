/* Scénario « pic soudain » : trafic normal, puis augmentation brutale (événement) vers A→B
   pendant 30 minutes de la journée simulée (à 14 h 00). `evenements` s’ajoute à la demande de base. */
window.SCENARIOS = window.SCENARIOS || {};
window.SCENARIOS.pic_soudain = {
  nom: "Pic soudain",
  demande: {
    AB: [500, 300, 300, 300, 500, 1000, 2500, 4000, 4000, 3500, 3500, 3500,
         3800, 3500, 3500, 3800, 4200, 4500, 4000, 3200, 2200, 1500, 1000, 700],
    BA: [500, 300, 300, 300, 500, 1000, 2500, 4000, 4000, 3500, 3500, 3500,
         3800, 3500, 3500, 3800, 4200, 4500, 4000, 3200, 2200, 1500, 1000, 700]
  },
  evenements: [{ sens: "AB", debut: 14 * 60, duree: 30, extra: 14000 }]   // début en minutes depuis 0 h
};
