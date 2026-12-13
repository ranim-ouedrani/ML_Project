/* ============================================================================
   sync.js — l'ADMINISTRATEUR héberge la simulation ; les autres comptes (ambulancier, usager) reçoivent
   une copie vivante (instantané 2 fois par seconde + extrapolation des positions) et lui envoient leurs
   commandes (demande de passage, accident de démonstration). Sans administrateur en ligne, chaque compte
   garde sa propre simulation (mode autonome).
   ========================================================================== */
(() => {
  const NAME = ["A→B", "B→A"], ROLE_NAME = { admin: "Administrateur", user: "Usager", amb: "Ambulancier" };
  let role = null, who = "";
  const seenAt = { admin: 0, user: 0, amb: 0 };                         // dernière présence vue pour chaque profil

  // ------------------------------------------------------------ hôte (administrateur)
  function snapshot() {
    const e = APP.engine, T = e.transfer;
    return { t: e.t, hr: e.hour(), sp: e.sepPos, sv: e.sepVis, tr: [T.state, T.from, T.to, T.lane], press: e.press.slice(), cd: e.cooldownLeft(), n: e.transfers,
      d: [0, 1].map(d => { const D = e.dirs[d], m = e.metrics(d); return { no: e.nOwned(d), op: D.nOpen, lim: D.vms.limit, msg: D.vms.msg, kd: D.vms.kind, w: D.waiting.length, am: e.hasAmbulance(d) ? 1 : 0,
        ac: D.accident ? [D.accident.lane, D.accident.x, D.accident.t] : null, m: [m.onRoad, m.stopped, m.waiting, m.avgSpeed, m.density],
        v: D.veh.map(v => [+v.x.toFixed(1), v.lat, +v.v.toFixed(1), v.type, v.color, +v.len.toFixed(1), +v.w.toFixed(2), v.crashed ? 1 : 0]) }; }) };
  }
  function toast(txt) {
    let box = document.getElementById("toasts"); if (!box) { box = document.createElement("div"); box.id = "toasts"; document.body.appendChild(box); }
    const t = document.createElement("div"); t.className = "toast"; t.textContent = txt; box.appendChild(t); setTimeout(() => t.remove(), 6000);
  }
  function onCmd(c) {                                                   // commande d'un autre compte : exécutée par la simulation de l'administrateur
    const e = APP.engine; if (!e) return;
    const r = c.cmd === "amb" ? e.launchAmbulance(c.d) : c.cmd === "acc" ? e.triggerAccident(c.d) : null; if (!r) return;
    toast((c.cmd === "amb" ? "Ambulancier : demande de passage " : "Ambulancier : accident de démonstration ") + NAME[c.d] + (r.ok ? "" : " (refusé : " + r.reason + ")"));
    Bus.publish("ack", { cmd: c.cmd, d: c.d, ok: !!r.ok, reason: r.reason || "" });
  }

  // ------------------------------------------------------------ client (copie vivante)
  const mk = () => ({ veh: [], accident: null, vms: { limit: 110, msg: "", kind: "normal" }, nOpen: 7, waiting: [] });
  const P = { mirror: true, cfg: null, t: 0, press: [0, 0], transfers: 0, sepPos: 7, sepVis: 7, transfer: { state: "idle", from: 0, to: 0, lane: 0 }, dirs: [mk(), mk()], hist: [],
    _hr: 0, _no: [7, 7], _am: [0, 0], _m: [{}, {}], _cd: 0,
    hour() { return this._hr; }, nOwned(d) { return this._no[d]; }, hasAmbulance(d) { return !!this._am[d]; }, metrics(d) { return this._m[d]; }, cooldownLeft() { return this._cd; },
    launchAmbulance(d) { Bus.publish("cmd", { cmd: "amb", d }); return { ok: true }; }, triggerAccident(d) { Bus.publish("cmd", { cmd: "acc", d }); return { ok: true }; } };
  let snap = null, at = 0, prev = null, rate = 1;

  Bus.subscribe(m => {
    if (m.topic === "presence") { seenAt[m.data.role] = Date.now(); }
    else if (m.topic === "snap" && role !== "admin") { prev = snap ? { t: snap.t, at } : null; snap = m.data; at = performance.now(); seenAt.admin = Date.now();
      if (prev && at > prev.at) rate = Math.min(12, Math.max(0, (snap.t - prev.t) / ((at - prev.at) / 1000))); }
    else if (m.topic === "cmd" && role === "admin") onCmd(m.data);
    else if (m.topic === "ack" && role !== "admin" && !m.data.ok) { const n = document.getElementById("ambMsg"); if (n) n.textContent = "Refusé : " + m.data.reason; }
  });

  function update() {                                                   // copie le dernier instantané dans l'objet « moteur » et fait avancer les véhicules
    if (!snap) return; const s = snap, dt = (performance.now() - at) / 1000 * rate, L = APP.engine.cfg.ROAD_LENGTH;
    P.cfg = APP.engine.cfg; P.t = s.t + dt; P._hr = (s.hr + dt / 60) % 24; P.press = s.press; P.transfers = s.n; P.sepPos = s.sp; P.sepVis = s.sv; P._cd = Math.max(0, s.cd - dt);
    P.transfer = { state: s.tr[0], from: s.tr[1], to: s.tr[2], lane: s.tr[3] };
    s.d.forEach((x, d) => {
      const D = P.dirs[d]; P._no[d] = x.no; P._am[d] = x.am; P._m[d] = { onRoad: x.m[0], stopped: x.m[1], waiting: x.m[2], avgSpeed: x.m[3], density: x.m[4] };
      D.nOpen = x.op; D.vms = { limit: x.lim, msg: x.msg, kind: x.kd }; D.waiting = new Array(x.w); D.accident = x.ac ? { lane: x.ac[0], x: x.ac[1], t: x.ac[2] } : null;
      D.veh = x.v.map(a => ({ x: a[7] ? a[0] : Math.min(L, a[0] + a[2] * dt), lat: a[1], v: a[2], a: 0, type: a[3], color: a[4], len: a[5], w: a[6], crashed: !!a[7] }));
    });
  }
  setInterval(() => { if (role && role !== "admin" && Date.now() - seenAt.admin < 2500) update(); }, 60);

  window.Sync = {
    get active() { return role !== null && role !== "admin" && Date.now() - seenAt.admin < 2500 && !!snap; },
    proxy: P,
    setRole(r, name) { role = r; who = name || ""; if (r !== "admin") { snap = null; } }
  };
  Object.defineProperty(window.APP, "view", { get: () => { if (!Sync.active) return APP.engine; if (!P.cfg) update(); return P; } });

  // ------------------------------------------------------------ présence et publication
  setInterval(() => { if (role === "admin" && window.APP && APP.engine) Bus.publish("snap", snapshot()); }, 500);
  setInterval(() => { if (role) Bus.publish("presence", { role, who }); }, 2000);
  setInterval(() => {                                                   // pastille « en ligne » dans la barre du haut
    const b = document.getElementById("linkBadge"); if (!b) return; const on = k => Date.now() - seenAt[k] < 5000; let txt = "", cls = "pill";
    if (role === "admin") { txt = on("amb") ? "Ambulance en ligne" : "Ambulance hors ligne"; if (on("amb")) cls += " live"; }
    else if (role) { txt = on("admin") ? "Connecté à l’administrateur" : "Mode autonome"; if (on("admin")) cls += " live"; }
    b.textContent = txt; b.className = cls; b.hidden = !role;
  }, 1000);
})();
