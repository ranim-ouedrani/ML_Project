/* ============================================================================
   controllers.js — règle à seuils, gestion des urgences et pilotage des 3 modes
   (voies fixes 7/7, règle à seuils, agent DQN).
   ========================================================================== */

/** Règle à seuils : transfère une voie vers un sens si sa pression ≥ P_HIGH ET dépasse celle de l’autre
 *  d’au moins P_MARGIN pendant HOLD_SAMPLES mesures consécutives ; retour au centre quand le trafic est calme. */
class RuleController {
  constructor(cfg) { this.cfg = cfg; this.reset(); }
  reset() { this.hold = [0, 0]; this.calm = 0; }

  /** À appeler à chaque mesure (toutes les 10 s simulées). */
  update(e) {
    const c = this.cfg, p = e.press;
    for (let d = 0; d < 2; d++) this.hold[d] = (p[d] >= c.P_HIGH && p[d] - p[1 - d] >= c.P_MARGIN) ? this.hold[d] + 1 : 0;
    this.calm = (p[0] < c.P_LOW && p[1] < c.P_LOW) ? this.calm + 1 : 0;
  }

  /** Décision de la règle : {to, reason} ou null. `urgent` bloque le retour au centre. */
  decide(e, urgent) {
    const c = this.cfg, name = ["A→B", "B→A"];
    if (e.transfer.state !== "idle" || e.cooldownLeft() > 0) return null;
    for (let d = 0; d < 2; d++)
      if (this.hold[d] >= c.HOLD_SAMPLES && e.canGive(d)) return { to: d, reason: "Congestion " + name[d] };
    if (!urgent && this.calm >= c.CALM_SAMPLES && e.sepPos !== c.LANES_PER_DIR) {
      const to = e.sepPos > c.LANES_PER_DIR ? 1 : 0;          // rend une voie au sens qui en a perdu
      if (e.canGive(to)) return { to, reason: "Trafic calme" };
    }
    return null;
  }
  applied() { this.hold = [0, 0]; this.calm = 0; }
}

/** Supervise un moteur : mode de gestion + urgences (ambulance, accident détecté). */
class Supervisor {
  constructor(engine, cfg) {
    this.e = engine; this.cfg = cfg; this.mode = "fixe"; this.agent = null;
    this.rule = new RuleController(cfg);
    this.lastAdd = [-1e9, -1e9]; this.wasEm = [false, false]; this.pending = [false, false]; this.warned = [false, false];
    this.nextDecision = cfg.DECISION_EVERY;
    engine.onSample = () => this.onSample();
    engine.onSecond = () => this.onSecond();
  }
  setMode(m) { this.mode = m; this.rule.reset(); this.nextDecision = Math.ceil(this.e.t / this.cfg.DECISION_EVERY) * this.cfg.DECISION_EVERY; }
  urgent() { return this.e.emergencyActive(0) || this.e.emergencyActive(1); }

  onSample() {                                                // toutes les 10 s simulées
    this.rule.update(this.e);
    if (this.mode !== "regle") return;
    const a = this.rule.decide(this.e, this.urgent());
    if (a && this.e.requestGive(a.to, false, a.reason).ok) this.rule.applied();
  }

  onSecond() {                                                // chaque seconde simulée
    const e = this.e, c = this.cfg, name = ["A→B", "B→A"];
    if (this.mode === "fixe") return;                         // référence : aucune adaptation
    for (let d = 0; d < 2; d++) {
      if (e.emergencyActive(d)) {                             // urgence : une voie de plus, sans attendre le délai de sécurité
        const first = !this.wasEm[d];
        if (first) { this.pending[d] = true; if (!e.dirs[d].accident) e.log("Urgence détectée : ambulance dans le sens " + name[d]); }
        else if (e.t - this.lastAdd[d] >= c.EMERGENCY_ADD_EVERY && e.press[d] >= c.P_HIGH) this.pending[d] = true;
        if (this.pending[d] && e.transfer.state === "idle") {
          if (e.nOwned(1 - d) - 1 < c.MIN_LANES) {
            if (!this.warned[d]) { e.log("Urgence " + name[d] + " : limite atteinte (" + c.MIN_LANES + " voies minimum de l’autre côté), aucune voie ajoutée"); this.warned[d] = true; }
            this.pending[d] = false;
          } else if (e.requestGive(d, true, "Urgence " + name[d]).ok) { this.lastAdd[d] = e.t; this.pending[d] = false; }
        }
        this.wasEm[d] = true;
      } else {
        if (this.wasEm[d]) e.log("Fin de l’urgence " + name[d] + " : retour progressif au centre quand le trafic sera calme");
        this.wasEm[d] = false; this.pending[d] = false; this.warned[d] = false;
      }
    }
    if (this.mode === "dqn" && this.agent && e.t >= this.nextDecision) {   // décision de l’agent toutes les 30 s
      this.nextDecision += c.DECISION_EVERY;
      const a = this.agent.act(dqnState(e), dqnMask(e), 0);
      if (a > 0) e.requestGive(a - 1, false, "Agent DQN");
    }
  }
}
