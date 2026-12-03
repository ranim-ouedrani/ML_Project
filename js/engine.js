/* ============================================================================
   engine.js — moteur de circulation (aucun accès au DOM : il tourne aussi dans
   un Web Worker pour l’entraînement et la comparaison).

   Convention : sens 0 = A→B, sens 1 = B→A. Dans chaque sens, la voie 0 est la
   voie de droite, les numéros croissent vers le séparateur.
   Emplacements (de bas en haut) : 0..6 = A→B, 7 = séparateur, 8..14 = B→A.
   Séparateur à l’emplacement `sepPos` : A→B a `sepPos` voies, B→A en a 14 − sepPos.
   ========================================================================== */

/** Générateur pseudo-aléatoire à graine (mulberry32). */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Accélération du modèle IDM. gap = Infinity s’il n’y a pas de meneur. */
function idm(v, v0, p, gap, dv) {
  let a = p.A * (1 - Math.pow(v / v0, 4));
  if (gap !== Infinity) {
    const sStar = p.s0 + Math.max(0, v * p.T + (v * dv) / (2 * Math.sqrt(p.A * p.B)));
    a -= p.A * Math.pow(sStar / Math.max(gap, 0.1), 2);
  }
  return Math.max(a, -9);
}

function fmtClock(t) {
  const m = Math.floor(t) % 1440;
  return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
}

class Engine {
  constructor(cfg, scenario, seed) {
    this.cfg = cfg; this.scenario = scenario;
    this.onEvent = null; this.onSample = null; this.onSecond = null;   // rappels (journal, contrôleurs)
    this.reset(seed);
  }

  reset(seed) {
    const c = this.cfg;
    this.seed = seed; this.rng = mulberry32(seed);
    this.rngArr = mulberry32((seed ^ 0x9e3779b9) >>> 0);   // flux séparé : mêmes arrivées quel que soit le mode
    this.t = 0; this.nextId = 1; this.stepN = 0;
    this.nSlots = 2 * c.LANES_PER_DIR + 1;
    this.maxLanes = this.nSlots - 1 - c.MIN_LANES;
    this.sepPos = c.LANES_PER_DIR; this.sepVis = this.sepPos;
    this.dirs = [0, 1].map(() => ({
      veh: [], lanes: Array.from({ length: this.maxLanes }, () => []),
      nOpen: c.LANES_PER_DIR, waiting: [], acc: 0, speedLimit: c.SPEED_LIMIT_DEFAULT,
      entered: 0, waitSum: 0, exited: 0, dropped: 0,
      accident: null, accMiss: 0,                                   // accident DÉTECTÉ par observation
      vmsSpeed: 110, vmsT: -1e9, vms: { kind: "speed", msg: "Vitesse maximale 110 km/h", limit: 110 }
    }));
    this.transfer = { state: "idle" };
    this.lastTransferT = -1e9; this.transfers = 0; this.events = []; this.accidents = [];
    this.press = [0, 0]; this.maxWaiting = [0, 0]; this.spSum = 0; this.spN = 0;
    this.hist = []; this.nextSample = c.SAMPLE_EVERY;
  }

  /** Saute à un instant donné (curseur de l’interface, début des épisodes d’entraînement). */
  jump(t) {
    this.t = t; this.nextSample = Math.ceil(t / this.cfg.SAMPLE_EVERY) * this.cfg.SAMPLE_EVERY;
    this.hist = this.hist.filter(h => h.t < t);
  }

  log(msg, kind) {
    const e = { t: this.t, kind: kind || "info", msg: fmtClock(this.t) + " – " + msg };
    this.events.push(e); if (this.events.length > 200) this.events.shift();
    if (this.onEvent) this.onEvent(e);
  }

  hour() { return (this.t / 60) % 24; }
  nOwned(d) { return d === 0 ? this.sepPos : this.nSlots - 1 - this.sepPos; }

  /** Demande (véh/h) du sens d à la minute m : interpolation linéaire entre deux heures + événements du scénario. */
  demandAtMinute(d, m) {
    const key = d === 0 ? "AB" : "BA", arr = this.scenario.demande[key];
    const h = (m / 60) % 24, i = Math.floor(h), f = h - i;
    let q = arr[i] * (1 - f) + arr[(i + 1) % 24] * f;
    for (const ev of this.scenario.evenements || []) {
      const mm = m % 1440;
      if (ev.sens === key && mm >= ev.debut && mm < ev.debut + ev.duree) q += ev.extra;
    }
    return q;
  }
  demandAt(d) { return this.demandAtMinute(d, this.t); }   // 1 s simulée = 1 min de la journée

  // ---------------------------------------------------------------- véhicules
  _pick(list, idx) {
    let r = this.rngArr(), s = 0;
    for (const it of list) { s += it[idx]; if (r <= s) return it; }
    return list[list.length - 1];
  }

  makeVehicle(d, forceCar) {
    const c = this.cfg, r = this.rngArr;
    const truck = !forceCar && r() < c.TRUCK_SHARE;
    const m = truck ? this._pick(c.TRUCK_MODELS, 3) : this._pick(c.CAR_MODELS, 3);
    const [lo, hi] = truck ? c.TRUCK_SPEED_KMH : c.CAR_SPEED_KMH;
    const base = truck ? c.IDM.truck : c.IDM.car;
    return {
      id: this.nextId++, dir: d, type: truck ? "truck" : "car", len: m[1], w: m[2],
      color: (truck ? this._pick(c.TRUCK_COLORS, 1) : this._pick(c.CAR_COLORS, 1))[0],
      v0: (lo + (hi - lo) * r()) / 3.6,
      p: { A: base.A, B: base.B, T: base.T * (0.9 + 0.2 * r()), s0: base.s0 },
      x: 0, v: 0, lane: 0, lat: 0, cd: r() * 2, tCreate: this.t, stopT: 0, crashed: false
    };
  }

  makeAmbulance(d) {
    return { id: this.nextId++, dir: d, type: "ambulance", len: 6, w: 2.1, color: "#ffffff",
      v0: this.cfg.AMBULANCE_SPEED_KMH / 3.6, p: { A: 2.2, B: 2.5, T: 1.0, s0: 2 },
      x: 0, v: 0, lane: 0, lat: 0, cd: 0, tCreate: this.t, stopT: 0, crashed: false };
  }

  _v0eff(D, v) {
    if (v.type === "ambulance") return v.v0;                  // ignore la limite affichée
    let v0 = Math.min(v.v0, D.speedLimit);
    if (v.lane >= D.nOpen) v0 = Math.min(v0, this.cfg.CLOSING_LANE_SPEED);
    return v0;
  }

  // ------------------------------------------------------------ pas de temps
  step() {
    const dt = this.cfg.DT;
    this._updateAccidents();
    for (let d = 0; d < 2; d++) {
      const D = this.dirs[d];
      this._rebuild(D);
      this._spawn(d, dt);
      this._enter(d);
      if (this._laneChanges(D, dt, d)) this._rebuild(D);
      this._integrate(D, dt, d);
    }
    this._updateTransfer(dt);
    this.t += dt; this.stepN++;
    if (this.t >= this.nextSample) {
      this._sample(); this.nextSample += this.cfg.SAMPLE_EVERY;
      if (this.onSample) this.onSample(this);
    }
    if (this.stepN % 10 === 0) {                              // une fois par seconde simulée
      for (let d = 0; d < 2; d++) { this._detect(d); this._updateVms(d); }
      if (this.onSecond) this.onSecond(this);
    }
  }

  _rebuild(D) {
    for (const l of D.lanes) l.length = 0;
    for (const v of D.veh) D.lanes[v.lane].push(v);
    for (const l of D.lanes) l.sort((a, b) => b.x - a.x);
  }

  _spawn(d, dt) {
    const D = this.dirs[d];
    D.acc += (this.demandAt(d) / 3600) * dt;
    while (D.acc >= 1) {
      D.acc -= 1;
      if (D.waiting.length < this.cfg.MAX_WAITING) D.waiting.push(this.makeVehicle(d));
      else D.dropped++;
    }
  }

  _enter(d) {
    const D = this.dirs[d];
    for (let guard = 0; guard < 4 && D.waiting.length; guard++) {
      const veh = D.waiting[0];
      let best = -1, bestScore = -1;
      for (let k = 0; k < D.nOpen; k++) {
        const arr = D.lanes[k], last = arr.length ? arr[arr.length - 1] : null;
        const gap = last ? last.x - last.len : 1e9;
        const ve = Math.min(this._v0eff(D, veh), last ? last.v : 1e9, 25);
        if (gap >= veh.p.s0 + ve * veh.p.T * 0.8) {
          const score = Math.min(gap, 300) * (0.8 + 0.4 * this.rng());
          if (score > bestScore) { bestScore = score; best = k; }
        }
      }
      if (best < 0) break;
      D.waiting.shift();
      const last = D.lanes[best].length ? D.lanes[best][D.lanes[best].length - 1] : null;
      veh.lane = best; veh.lat = best; veh.x = 0;
      veh.v = Math.min(this._v0eff(D, veh), last ? last.v : 1e9, 25);
      D.waitSum += this.t - veh.tCreate; D.entered++;
      D.veh.push(veh); D.lanes[best].push(veh);
    }
  }

  _neighbors(D, k, x, self) {
    const arr = D.lanes[k]; let lead = null, foll = null;
    for (let i = arr.length - 1; i >= 0; i--) {
      const o = arr[i]; if (o === self) continue;
      if (o.x > x) { lead = o; break; }
      foll = o;
    }
    return { lead, foll };
  }

  /** Changement de voie : forcé (voie fermée) ou volontaire (véhicule gêné). Les ambulances changent librement. */
  _laneChanges(D, dt) {
    let changed = false;
    for (const v of D.veh) {
      if (v.crashed) continue;
      v.cd -= dt; if (v.cd > 0) continue;
      const amb = v.type === "ambulance", forced = v.lane >= D.nOpen;
      const own = this._neighbors(D, v.lane, v.x, v);
      const ownGap = own.lead ? own.lead.x - own.lead.len - v.x : 1e9;
      if (!forced) {
        const blocked = own.lead && ownGap < (amb ? 60 : 25) + v.v * 1.5 && own.lead.v < this._v0eff(D, v) - (amb ? 1 : 1.5);
        if (!blocked) { v.cd = 0.5 + this.rng() * 0.5; continue; }
      }
      const cands = forced ? [v.lane - 1] : [v.lane + 1, v.lane - 1];
      let best = -1, bestScore = -1;
      for (const k of cands) {
        if (k < 0 || k >= D.nOpen) continue;
        const nb = this._neighbors(D, k, v.x, v);
        const front = nb.lead ? nb.lead.x - nb.lead.len - v.x : 1e9;
        const rear = nb.foll ? v.x - v.len - nb.foll.x : 1e9;
        if (front < (forced || amb ? 3 : v.p.s0 + 0.5 * v.v)) continue;
        if (!forced && front < ownGap + (amb ? 5 : 10)) continue;
        if (rear < (forced ? 3 : amb ? 2 : 4)) continue;
        if (nb.foll) {
          const a = idm(nb.foll.v, this._v0eff(D, nb.foll), nb.foll.p, rear, nb.foll.v - v.v);
          if (a < (forced || amb ? -6 : -3.5)) continue;
        }
        const score = Math.min(front, 200);
        if (score > bestScore) { bestScore = score; best = k; }
      }
      if (best >= 0) {
        const old = D.lanes[v.lane]; old.splice(old.indexOf(v), 1);
        v.lane = best; v.cd = forced ? 1 : amb ? 0.5 : 3 + this.rng() * 2;
        const arr = D.lanes[best]; let i = 0;
        while (i < arr.length && arr[i].x > v.x) i++;
        arr.splice(i, 0, v); changed = true;
      } else v.cd = 0.5;
    }
    return changed;
  }

  _integrate(D, dt, d) {
    for (const arr of D.lanes) {
      for (let i = 0; i < arr.length; i++) {
        const v = arr[i], ld = i > 0 ? arr[i - 1] : null;
        v.a = v.crashed ? 0 : idm(v.v, this._v0eff(D, v), v.p, ld ? ld.x - ld.len - v.x : Infinity, ld ? v.v - ld.v : 0);
      }
    }
    const L = this.cfg.ROAD_LENGTH;
    for (const arr of D.lanes) {
      for (let i = 0; i < arr.length; i++) {
        const v = arr[i];
        if (v.crashed) v.v = 0;
        else {
          v.v = Math.max(0, v.v + v.a * dt); v.x += v.v * dt;
          if (i > 0) {
            const ld = arr[i - 1], mx = ld.x - ld.len - 0.3;
            if (v.x > mx) { v.x = mx; v.v = Math.min(v.v, ld.v); }
          }
        }
        v.stopT = v.v < 0.5 ? v.stopT + dt : 0;
      }
    }
    let n = 0;                                                // les véhicules sortis sont supprimés (pas de fuite mémoire)
    for (const v of D.veh) {
      v.lat += (v.lane - v.lat) * Math.min(1, dt * 2.5);
      if (v.x - v.len > L) {
        D.exited++;
        if (v.type === "ambulance") this.log("Ambulance sortie (sens " + (d === 0 ? "A→B" : "B→A") + ")", "ambulance");
        continue;
      }
      D.veh[n++] = v;
    }
    D.veh.length = n;
  }

  // ------------------------------------------------- accidents et ambulances
  /** Provoque un accident : deux véhicules s’immobilisent sur une voie et la bloquent. */
  triggerAccident(d) {
    const D = this.dirs[d], name = d === 0 ? "A→B" : "B→A";
    if (this.accidents.some(a => a.dir === d)) return { ok: false, reason: "un accident est déjà en cours dans ce sens" };
    this._rebuild(D);
    const lanes = [...Array(D.nOpen).keys()].sort(() => this.rng() - 0.5);
    let pair = null, lane = -1;
    for (const k of lanes) {                                  // 1) deux véhicules consécutifs au milieu de la route
      const arr = D.lanes[k];
      for (let i = 0; i + 1 < arr.length && !pair; i++) {
        const a = arr[i], b = arr[i + 1];
        if (a.x > 100 && a.x < 300 && a.type !== "ambulance" && b.type !== "ambulance" && a.x - a.len - b.x < 40) { pair = [a, b]; lane = k; }
      }
      if (pair) break;
    }
    if (!pair) {                                              // 2) sinon, deux voitures arrêtées sur une portion libre
      for (const k of lanes) {
        const xf = 200;
        if (D.lanes[k].every(v => v.x < xf - 30 || v.x - v.len > xf + 10)) {
          const a = this.makeVehicle(d, true), b = this.makeVehicle(d, true);
          a.x = xf; b.x = xf - a.len - 1.5;
          for (const v of [a, b]) { v.lane = k; v.lat = k; D.veh.push(v); }
          pair = [a, b]; lane = k; break;
        }
      }
    }
    if (!pair) return { ok: false, reason: "aucune voie libre pour placer l’accident" };
    for (const v of pair) { v.crashed = true; v.v = 0; }
    this.accidents.push({ dir: d, lane, x: pair[0].x, t0: this.t, tEnd: this.t + this.cfg.ACCIDENT_DURATION, ids: pair.map(v => v.id) });
    this.log("Accident provoqué dans le sens " + name + " (voie " + (lane + 1) + ")", "accident");
    return { ok: true };
  }

  _updateAccidents() {
    for (let i = this.accidents.length - 1; i >= 0; i--) {
      const a = this.accidents[i];
      if (this.t < a.tEnd) continue;
      const D = this.dirs[a.dir]; D.veh = D.veh.filter(v => !a.ids.includes(v.id));   // accident dégagé
      this.accidents.splice(i, 1);
    }
  }

  launchAmbulance(d) {
    if (this.hasAmbulance(d)) return { ok: false, reason: "une ambulance est déjà dans ce sens" };
    this.dirs[d].waiting.unshift(this.makeAmbulance(d));      // elle passe devant la file d’attente
    this.log("Ambulance lancée dans le sens " + (d === 0 ? "A→B" : "B→A"), "ambulance");
    return { ok: true };
  }
  hasAmbulance(d) { const D = this.dirs[d]; return D.veh.some(v => v.type === "ambulance") || D.waiting.some(v => v.type === "ambulance"); }
  /** Urgence dans le sens d : ambulance présente, ou accident DÉTECTÉ par observation. */
  emergencyActive(d) { return !!this.dirs[d].accident || this.hasAmbulance(d); }

  /** Détection d’accident par observation : ≥ 2 véhicules immobiles depuis plus de 4 s, rapprochés sur
   *  une même voie, pendant que les autres voies du sens avancent. N’utilise pas la liste des accidents. */
  _detect(d) {
    const D = this.dirs[d], name = d === 0 ? "A→B" : "B→A", lim = this.cfg.ACCIDENT_DETECT_STOP;
    let found = null;
    for (let k = 0; k < D.lanes.length && !found; k++) {
      let prev = null;
      for (const v of D.lanes[k]) {                           // du plus avancé au moins avancé
        const st = v.stopT > lim;
        if (st && prev && prev.x - prev.len - v.x < 15) { found = { lane: k, x: prev.x }; break; }
        prev = st ? v : null;
      }
    }
    if (found) {
      const others = D.veh.filter(v => v.lane !== found.lane);
      if (others.length && others.filter(v => v.v >= 3).length < 0.5 * others.length) found = null;   // embouteillage général
    }
    if (found) {
      D.accMiss = 0;
      if (!D.accident) { D.accident = { lane: found.lane, x: found.x, t: this.t }; this.log("Accident détecté dans le sens " + name + " (voie " + (found.lane + 1) + ")", "accident"); }
      else { D.accident.lane = found.lane; D.accident.x = found.x; }
    } else if (D.accident && ++D.accMiss >= 3) {
      this.log("Accident dégagé dans le sens " + name, "accident"); D.accident = null; D.accMiss = 0;
    }
  }

  // ------------------------------------- panneaux à messages variables (PMV)
  /** Priorité : ambulance, accident, transfert, vitesse. Hystérésis sur la vitesse affichée. */
  _updateVms(d) {
    const D = this.dirs[d], L = this.cfg.ROAD_LENGTH;
    const dens = D.veh.length / (L / 1000) / Math.max(1, D.nOpen);
    let stopped = 0; for (const v of D.veh) if (v.v < 1) stopped++;
    if (this.t - D.vmsT >= this.cfg.VMS_DWELL) {
      let s = D.vmsSpeed;
      if (s === 110) { if (dens >= 25 || stopped >= 3) s = 50; else if (dens >= 10) s = 90; }
      else if (s === 90) { if (dens >= 25 || stopped >= 3) s = 50; else if (dens < 8) s = 110; }
      else if (dens < 20 && stopped < 2) s = dens < 8 ? 110 : 90;
      if (s !== D.vmsSpeed) { D.vmsSpeed = s; D.vmsT = this.t; }
    }
    let kind = "speed", msg = "Vitesse maximale " + D.vmsSpeed + " km/h", limit = D.vmsSpeed;
    if (D.accident) limit = this.cfg.VMS_ACCIDENT_KMH;
    if (this.hasAmbulance(d)) { kind = "ambulance"; msg = "AMBULANCE : libérez la voie de gauche"; }
    else if (D.accident) { kind = "accident"; msg = "ACCIDENT devant : " + limit + " km/h, changez de voie"; }
    else if (this.transfer.state !== "idle") { kind = "transfer"; msg = "Changement de voies en cours"; }
    D.vms = { kind, msg, limit };
    if (this.cfg.VMS_AFFECTS_SPEED) D.speedLimit = limit / 3.6;
  }

  // ------------------------------------------------- transfert d’une voie
  cooldownLeft() { return Math.max(0, this.cfg.SAFETY_COOLDOWN - (this.t - this.lastTransferT)); }
  canGive(to) { return this.transfer.state === "idle" && this.nOwned(1 - to) - 1 >= this.cfg.MIN_LANES; }

  /** Donne une voie au sens `to` (0 = A→B, 1 = B→A). Procédure en 3 phases. */
  requestGive(to, force = false, reason = "Transfert") {
    const from = 1 - to, name = ["A→B", "B→A"];
    if (this.transfer.state !== "idle") return { ok: false, reason: "transfert déjà en cours" };
    if (!force && this.cooldownLeft() > 0) return { ok: false, reason: "délai de sécurité (" + Math.ceil(this.cooldownLeft()) + " s)" };
    if (this.nOwned(from) - 1 < this.cfg.MIN_LANES)
      return { ok: false, reason: "minimum de " + this.cfg.MIN_LANES + " voies atteint pour " + name[from] };
    const lane = this.nOwned(from) - 1;
    this.dirs[from].nOpen = lane;                             // phase 1 : voie fermée aux nouveaux véhicules
    this.transfer = { state: "drain", to, from, lane, t0: this.t, p: 0, reason };
    this.log("Évacuation d’une voie " + name[from] + " (cession à " + name[to] + ")");
    return { ok: true };
  }

  _updateTransfer(dt) {
    const T = this.transfer, name = ["A→B", "B→A"];
    if (T.state === "drain") {
      if (this.dirs[T.from].lanes[T.lane].length === 0) { T.state = "move"; T.p = 0; }
      else if (this.t - T.t0 > this.cfg.DRAIN_TIMEOUT) {
        this.dirs[T.from].nOpen = this.nOwned(T.from);
        this.log("Transfert annulé : la voie n’a pas pu être évacuée");
        this.transfer = { state: "idle" };
      }
    } else if (T.state === "move") {
      T.p = Math.min(1, T.p + dt / this.cfg.MOVE_SECONDS);
      const e = T.p < .5 ? 2 * T.p * T.p : 1 - Math.pow(-2 * T.p + 2, 2) / 2;
      const sign = T.to === 0 ? 1 : -1;
      this.sepVis = this.sepPos + sign * e;
      if (T.p >= 1) {                                         // phase 3 : validation
        this.sepPos += sign; this.sepVis = this.sepPos;
        this.dirs[T.to].nOpen = this.nOwned(T.to);
        this.lastTransferT = this.t; this.transfers++;
        this.log(T.reason + " → passage " + this.nOwned(0) + "/" + this.nOwned(1) + " (voie donnée à " + name[T.to] + ")", "transfer");
        this.transfer = { state: "idle" };
      }
    }
  }

  // ------------------------------------------------------------- mesures
  metrics(d) {
    const D = this.dirs[d]; let stopped = 0, sv = 0;
    for (const v of D.veh) { if (v.v < 1) stopped++; sv += v.v; }
    const n = D.veh.length, open = Math.max(1, D.nOpen);
    return {
      onRoad: n, stopped, waiting: D.waiting.length, lanes: this.nOwned(d), open: D.nOpen,
      avgSpeed: n ? (sv / n) * 3.6 : 0,
      density: n / (this.cfg.ROAD_LENGTH / 1000) / open,
      avgWait: D.entered ? D.waitSum / D.entered : 0
    };
  }

  /** Mesure périodique : pression = (arrêtés + en attente) / voies ouvertes, lissée (EMA). */
  _sample() {
    const c = this.cfg, m = [this.metrics(0), this.metrics(1)];
    for (let d = 0; d < 2; d++) {
      const raw = (m[d].stopped + m[d].waiting) / Math.max(1, m[d].open);
      this.press[d] = this.hist.length ? c.EMA_ALPHA * raw + (1 - c.EMA_ALPHA) * this.press[d] : raw;
      this.maxWaiting[d] = Math.max(this.maxWaiting[d], m[d].waiting);
      this.spSum += m[d].avgSpeed * m[d].onRoad; this.spN += m[d].onRoad;
    }
    this.hist.push({ t: this.t, lanes: [m[0].lanes, m[1].lanes], press: this.press.slice(),
                     wait: [m[0].waiting, m[1].waiting], speed: [m[0].avgSpeed, m[1].avgSpeed] });
    if (this.hist.length > c.HIST_MAX) this.hist.shift();
  }
}
if (typeof module !== "undefined") module.exports = { Engine, mulberry32, idm, fmtClock };
