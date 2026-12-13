/* ============================================================================
   roles.js — profils : administrateur (tableau de bord + prédictions), usager et ambulancier.
   Les vues usager et ambulancier lisent APP.view : la copie vivante envoyée par l'administrateur si
   elle est en ligne (voir sync.js), sinon la simulation locale. N'appellent que launchAmbulance /
   triggerAccident ; l'accident utilisé pour les alertes est celui DÉTECTÉ (dirs[d].accident).
   ========================================================================== */
(() => {
  const $ = id => document.getElementById(id), NAME = ["A→B", "B→A"], ENTRY = ["A", "B"], BASE_TITLE = document.title;
  const VIEW = { admin: "view-admin", user: "view-driver", amb: "view-amb" };
  const ROLE_LABEL = { admin: "Administrateur", user: "Usager", amb: "Ambulancier" };
  let role = null, eng = null, drvDir = 0, sent = null, nid = 1, notifs = [], cur = [null, null], sig = "", flash = null;

  // ------------------------------------------------------------ profils et onglets
  function setRole(r) {
    role = r; $("login").hidden = !!r; $("app").hidden = !r; stopFlash();
    for (const k in VIEW) $(VIEW[k]).hidden = k !== r;
    $("tabs").hidden = r !== "admin"; $("roleBadge").textContent = r ? ROLE_LABEL[r] : "";
    if (window.Sync) Sync.setRole(r);
    if (r === "admin") setTab(document.querySelector("#tabs .on").dataset.tab);
    if (r === "amb") notifButton();
  }
  function setTab(t) {
    document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
    document.querySelectorAll(".tabpanel").forEach(p => p.hidden = p.id !== "tab-" + t);
  }
  $("tabs").onclick = e => { const b = e.target.closest("button"); if (b) setTab(b.dataset.tab); };

  // ------------------------------------------------------------ signalement d'une alerte (son, vibration, notification, titre)
  function beep() {
    if (!$("ambSound").checked) return;
    try {
      const c = beep.c || (beep.c = new (window.AudioContext || window.webkitAudioContext)());
      [880, 660, 880, 660].forEach((f, i) => {
        const o = c.createOscillator(), g = c.createGain(); o.type = "square"; o.frequency.value = f; g.gain.value = .06;
        o.connect(g); g.connect(c.destination); o.start(c.currentTime + i * .24); o.stop(c.currentTime + i * .24 + .16);
      });
      if (navigator.vibrate) navigator.vibrate([250, 100, 250, 100, 250]);
    } catch (e) { /* son refusé par le navigateur */ }
  }
  function stopFlash() { if (flash) clearInterval(flash); flash = null; document.title = BASE_TITLE; }
  function ring(n) {
    if (role !== "amb") return;
    beep();
    const txt = "Accident · sens " + NAME[n.d] + " · voie " + (n.lane + 1);
    try { if ("Notification" in window && Notification.permission === "granted") new Notification("🚨 Accident détecté", { body: txt + " · entrer par " + ENTRY[n.d], tag: "acc" + n.id, requireInteraction: true }); } catch (e) { /* non disponible */ }
    stopFlash(); let on = false; flash = setInterval(() => { document.title = (on = !on) ? "🚨 " + txt : BASE_TITLE; }, 900);   // visible même onglet en arrière-plan
  }
  function notifButton() {
    const b = $("ambNotif"); if (!("Notification" in window)) { b.hidden = true; return; }
    b.textContent = Notification.permission === "granted" ? "Notifications du navigateur activées" : "Activer les notifications du navigateur"; b.disabled = Notification.permission === "granted";
  }
  $("ambNotif").onclick = () => Notification.requestPermission().then(notifButton);

  // ------------------------------------------------------------ alertes d'accident
  function watch() {                                                    // une alerte par accident détecté
    for (let d = 0; d < 2; d++) {
      const a = eng.dirs[d].accident;
      if (a && !cur[d]) { cur[d] = { id: nid++, d, t: a.t, lane: a.lane, x: a.x, state: "new", msg: "" }; notifs.unshift(cur[d]); notifs.length = Math.min(notifs.length, 20); ring(cur[d]); }
      else if (a) { cur[d].lane = a.lane; cur[d].x = a.x; }
      else if (cur[d]) { cur[d].state = "cleared"; cur[d] = null; }
    }
  }
  const sev = s => s >= 15 ? "élevée" : s >= 6 ? "moyenne" : "faible";
  const ambVeh = d => eng.dirs[d].veh.find(v => v.type === "ambulance");

  function live(n) {                                                    // texte mis à jour chaque seconde
    const m = eng.metrics(n.d), eta = n.x / (eng.cfg.AMBULANCE_SPEED_KMH / 3.6);
    return "Détecté à " + fmtClock(n.t) + " (il y a " + Math.max(0, Math.floor(eng.t - n.t)) + " min) · " + m.stopped + " véhicules à l’arrêt · gravité estimée " + sev(m.stopped) + (n.state === "cleared" ? "" : " · trajet ≈ " + Math.round(eta) + " s");
  }
  function accept(id) {
    const n = notifs.find(x => x.id === id); if (!n) return;
    const r = eng.launchAmbulance(n.d);
    if (r.ok || eng.hasAmbulance(n.d)) { n.state = "accepted"; sent = { d: n.d, seen: false }; n.msg = ""; stopFlash(); } else n.msg = "Refusé : " + r.reason;
  }

  function renderAlerts() {
    const act = notifs.filter(n => n.state !== "cleared"), hero = act[0], s = notifs.map(n => n.id + n.state + n.msg + n.lane).join("|");
    if (s !== sig) {                                                    // reconstruction seulement si la structure change (clics fiables)
      sig = s; $("ambCount").textContent = act.length; $("ambAlert").hidden = !hero;
      if (hero) $("ambAlert").innerHTML = `<div class="hero-alert ${hero.state}"><div class="siren"><i></i></div><div class="ha-body">
        <span class="eyebrow">${hero.state === "new" ? "Nouvel accident détecté" : "Mission en cours"}</span><h2>Sens ${NAME[hero.d]} · voie ${hero.lane + 1}</h2>
        <p>À ${Math.round(hero.x)} m de l’entrée ${ENTRY[hero.d]} · entrez par ${ENTRY[hero.d]}</p><p class="muted" data-el="${hero.id}"></p>${hero.msg ? `<p class="err">${hero.msg}</p>` : ""}</div>
        <div class="ha-act">${hero.state === "new" ? `<button class="btn danger xl" data-accept="${hero.id}">Accepter et partir</button>` : '<span class="pill live">En route</span>'}</div></div>`;
      if (!act.some(n => n.state === "new")) stopFlash();
      $("ambList").innerHTML = notifs.length ? notifs.map(n => `<div class="hist ${n.state}"><span class="tag ${n.state === "cleared" ? "ok" : n.state === "accepted" ? "mid" : "hi"}">${{ new: "Nouveau", accepted: "En route", cleared: "Dégagé" }[n.state]}</span>
        <b>Sens ${NAME[n.d]} · voie ${n.lane + 1}</b><span class="muted">à ${Math.round(n.x)} m de ${ENTRY[n.d]} · ${fmtClock(n.t)}</span></div>`).join("") : '<p class="muted">Aucune alerte pour l’instant. Vous serez prévenu dès qu’un accident est détecté.</p>';
    }
    for (const n of notifs) document.querySelectorAll('[data-el="' + n.id + '"]').forEach(el => { el.textContent = live(n); });
  }

  function renderSteps() {
    const lis = $("ambSteps").children; let k = 0, txt = "Aucune demande en cours.", pct = null;
    if (sent) {
      const d = sent.d, v = ambVeh(d); if (v) sent.seen = true;
      const done = sent.seen && !eng.hasAmbulance(d);
      k = done ? 4 : v ? 3 : eng.dirs[d].vms.kind === "ambulance" ? 2 : 1;
      if (v) { pct = 100 * v.x / eng.cfg.ROAD_LENGTH; txt = "Sens " + NAME[d] + " · " + Math.round(v.v * 3.6) + " km/h · " + Math.round(v.x) + " m sur " + eng.cfg.ROAD_LENGTH + " m"; }
      else txt = done ? "Passage terminé." : "Sens " + NAME[d] + " : entrée sur la route…";
    }
    for (let i = 0; i < lis.length; i++) lis[i].className = i < k ? "done" : i === k ? "now" : "";
    $("ambLive").textContent = txt; $("ambProg").hidden = pct === null; if (pct !== null) $("ambBar").style.width = pct + "%";
  }

  $("view-amb").addEventListener("click", e => {
    const bb = e.target.closest(".bigbtn"), ac = e.target.closest("[data-accept]");
    if (bb) { const d = +bb.dataset.d, r = eng.launchAmbulance(d); if (r.ok) { sent = { d, seen: false }; $("ambMsg").textContent = ""; } else $("ambMsg").textContent = "Refusé : " + r.reason; }
    if (ac) accept(+ac.dataset.accept);
  });
  $("ambDemo").onclick = () => { const r = eng.triggerAccident(Math.random() < .5 ? 0 : 1); $("ambMsg").textContent = r.ok ? "Accident créé : l’alerte arrive dès sa détection (quelques secondes)." : "Refusé : " + r.reason; };

  // ------------------------------------------------------------ vue usager
  $("drvDir").onclick = e => { const b = e.target.closest("button"); if (!b) return; drvDir = +b.dataset.d; document.querySelectorAll("#drvDir button").forEach(x => x.classList.toggle("on", x === b)); };
  function renderDriver() {
    const d = drvDir, D = eng.dirs[d], m = eng.metrics(d), a = D.accident, chips = [];
    $("drvLimit").textContent = Math.round(D.vms.limit);
    for (let k = 0; k < eng.nOwned(d); k++)
      chips.push(k >= D.nOpen ? '<span class="chip x">✕</span>' : a && a.lane === k ? '<span class="chip w">!</span>' : '<span class="chip ok">' + (d === 0 ? "▶" : "◀") + "</span>");
    $("drvPmv").innerHTML = '<div class="pmv k-' + D.vms.kind + '">' + D.vms.msg + '</div><div class="chips">' + chips.join("") + "</div>";
    $("drvLanes").textContent = D.nOpen; $("drvConf").textContent = "sur " + eng.nOwned(d) + " voies dans le sens " + NAME[d] + " (configuration " + eng.nOwned(0) + "/" + eng.nOwned(1) + ")";
    const p = eng.press[d]; $("drvState").textContent = p < 1 ? "Fluide" : p < 4 ? "Dense" : "Saturé";
    $("drvInfo").textContent = "Vitesse moyenne " + Math.round(m.avgSpeed) + " km/h · " + m.waiting + " véhicules en attente d’entrer";
    const al = $("drvAlert"); al.hidden = false; al.className = "alertbar";
    if (eng.hasAmbulance(d)) { al.textContent = "Ambulance en approche : serrez à droite et libérez la voie de gauche."; al.classList.add("red"); }
    else if (a) { al.textContent = "Accident à " + Math.round(a.x) + " m sur la voie " + (a.lane + 1) + " : ralentissez à " + Math.round(D.vms.limit) + " km/h et changez de voie."; al.classList.add("red"); }
    else if (eng.transfer.state !== "idle") { al.textContent = "Changement de voies en cours : suivez les indicateurs au-dessus de chaque voie."; al.classList.add("amber"); }
    else if (eng.dirs[1 - d].accident) { al.textContent = "Accident dans le sens opposé : un ralentissement est possible."; al.classList.add("amber"); }
    else al.hidden = true;
  }

  // ------------------------------------------------------------ boucles de mise à jour
  setInterval(() => {
    if (!window.APP) return;
    const v = APP.view;
    if (v !== eng) { eng = v; notifs = []; cur = [null, null]; sent = null; sig = ""; stopFlash(); }          // changement de source (admin en ligne / mode autonome)
    watch();
    if (role === "amb") { renderAlerts(); renderSteps(); }
    else if (role === "user") renderDriver();
  }, 250);
  setInterval(() => {                                                   // scène 3D vivante pour l'usager et l'ambulancier
    if (!window.APP || !eng) return;
    const id = role === "amb" ? "ambScene" : role === "user" ? "drvScene" : null; if (id) Render3D.draw(APP.view, $(id).getContext("2d"));
  }, 90);

  $("view3d").onclick = () => {                                         // bascule vue 3D / vue 2D du tableau de bord
    const to2d = Render.mode === "3d"; Render.setMode(to2d ? "2d" : "3d"); $("view3d").textContent = to2d ? "Vue 3D" : "Vue 2D";
  };
  window.Roles = { setRole };
})();
