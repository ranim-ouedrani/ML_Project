/* ============================================================================
   main.js — boucle d’animation, commandes, tableau de bord, entraînement et comparaison.
   ========================================================================== */
(() => {
  const $ = id => document.getElementById(id);
  const NAMES = { fixe: "Voies fixes 7/7", regle: "Règle à seuils", dqn: "Agent DQN" };
  let engine, sup, speed = 1, accum = 0, last = performance.now(), hudTimer = 0, dragging = false;
  let ai = null, model = null, localAgent = null, rewards = [], nDemo = 0, cohOk = 0, cohN = 0, cmp = null;

  // --- liste déroulante des scénarios (un fichier .js par scénario dans scenarios/)
  for (const k of ["calme", "pointe_AB", "inversion_matin_soir", "pic_soudain"].filter(k => window.SCENARIOS[k])) {
    const o = document.createElement("option"); o.value = k; o.textContent = window.SCENARIOS[k].nom; $("scenario").appendChild(o);
  }
  $("scenario").value = CONFIG.DEFAULT_SCENARIO;

  function newEngine(seed) {
    engine = new Engine(CONFIG, window.SCENARIOS[$("scenario").value], seed);
    sup = new Supervisor(engine, CONFIG);
    sup.setMode($("mode").value); sup.agent = localAgent;
    $("log").innerHTML = "";
    engine.onEvent = e => {
      const li = document.createElement("li"); li.textContent = e.msg; $("log").prepend(li);
      while ($("log").children.length > 60) $("log").lastChild.remove();
    };
    accum = 0;
  }

  window.APP = { get engine() { return engine; }, get sup() { return sup; } };   // lecture par les autres profils

  // --- tableau de bord
  const fmtSec = x => (x < 10 ? x.toFixed(1) : Math.round(x)) + " s";
  function pmvHtml(d) {
    const D = engine.dirs[d], chips = [];
    for (let k = 0; k < engine.nOwned(d); k++)
      chips.push(k >= D.nOpen ? '<span class="chip x">✕</span>' : D.accident && D.accident.lane === k ? '<span class="chip w">!</span>'
        : '<span class="chip ok">' + (d === 0 ? "▶" : "◀") + "</span>");
    return '<div class="pmv k-' + D.vms.kind + '">' + D.vms.msg + '</div><div class="chips">' + chips.join("") + "</div>";
  }
  function hud() {
    const h = engine.hour();
    $("kHeure").textContent = fmtClock(engine.t); $("kPeriode").textContent = periodeAt(h);
    $("kConfig").textContent = engine.nOwned(0) + "/" + engine.nOwned(1);
    const st = engine.transfer.state, urg = sup.urgent();
    $("kEtat").textContent = urg ? "Urgence" : st === "drain" ? "Évacuation" : st === "move" ? "Transfert" : "Stable";
    $("kEtatD").textContent = urg ? (engine.hasAmbulance(0) || engine.hasAmbulance(1) ? "ambulance" : "accident détecté")
      : st !== "idle" ? "séparateur en mouvement" : engine.cooldownLeft() > 0 ? "délai de sécurité : " + Math.ceil(engine.cooldownLeft()) + " s" : "prêt à transférer";
    $("kTransferts").textContent = engine.transfers;
    const m = [engine.metrics(0), engine.metrics(1)];
    [["AB", 0], ["BA", 1]].forEach(([k, d]) => {
      $("v" + k).textContent = m[d].onRoad; $("s" + k).textContent = Math.round(m[d].avgSpeed);
      $("q" + k).textContent = m[d].stopped + " / " + m[d].waiting; $("w" + k).textContent = fmtSec(m[d].avgWait);
      $("pmv" + k).innerHTML = pmvHtml(d);
    });
    if (!dragging) $("clock").value = Math.floor(engine.t) % 1440;
    $("clockOut").textContent = fmtClock(+$("clock").value);
    $("giveAB").disabled = $("giveBA").disabled = st !== "idle";
  }

  function charts() {
    const day0 = Math.floor(engine.t / 1440) * 1440, cur = engine.t - day0;
    const hist = engine.hist.filter(p => p.t >= day0 && p.t < day0 + 1440);
    const ser = (f, d, color, extra) => Object.assign({ pts: hist.map(p => [p.t - day0, f(p)[d]]), color }, extra);
    const dem = d => { const pts = []; for (let m = 0; m <= 1440; m += 10) pts.push([m, engine.demandAtMinute(d, m)]); return pts; };
    Charts.draw($("chDemande"), { series: [{ pts: dem(0), color: "--ab" }, { pts: dem(1), color: "--ba" }], cursor: cur, ymaxMin: 1000 });
    Charts.draw($("chVoies"), { series: [ser(p => p.lanes, 0, "--ab", { step: true }), ser(p => p.lanes, 1, "--ba", { step: true })],
      ymin: 0, ymax: engine.maxLanes, yint: true, cursor: cur,
      marks: engine.events.filter(e => e.kind === "transfer" && e.t >= day0).map(e => e.t - day0) });
    Charts.draw($("chPression"), { series: [ser(p => p.press, 0, "--ab"), ser(p => p.press, 1, "--ba")], ymaxMin: 6, cursor: cur });
    Charts.draw($("chFiles"), { series: [ser(p => p.wait, 0, "--ab"), ser(p => p.wait, 1, "--ba")], ymaxMin: 10, yint: true, cursor: cur });
  }

  function frame(now) {
    const dtReal = Math.min(0.1, (now - last) / 1000); last = now;
    accum += dtReal * speed;
    let steps = Math.min(200, Math.floor(accum / CONFIG.DT));
    accum -= steps * CONFIG.DT;
    while (steps-- > 0) engine.step();
    const visible = $("road").offsetParent !== null;   // tableau de bord affiché ?
    if (visible) Render.draw(engine);
    hudTimer += dtReal; if (hudTimer > 0.25) { hudTimer = 0; if (visible) { hud(); charts(); } }
    requestAnimationFrame(frame);
  }

  // --- commandes de simulation
  $("speeds").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    speed = +b.dataset.speed;
    document.querySelectorAll("#speeds button").forEach(x => x.classList.toggle("on", x === b));
  });
  $("clock").addEventListener("input", e => { dragging = true; engine.jump(+e.target.value); sup.setMode($("mode").value); hud(); charts(); });
  $("clock").addEventListener("change", () => { dragging = false; });
  $("restart").addEventListener("click", () => newEngine(+$("seed").value || 0));
  $("scenario").addEventListener("change", () => newEngine(+$("seed").value || 0));   // relance proprement
  $("mode").addEventListener("change", () => {
    sup.setMode($("mode").value);
    engine.log("Mode : " + NAMES[$("mode").value] + ($("mode").value === "dqn" && !localAgent ? " (aucun modèle : entraîne ou charge un agent)" : ""));
  });
  $("theme").addEventListener("click", () => {
    const dark = document.documentElement.dataset.theme !== "dark";
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    $("theme").textContent = dark ? "Thème clair" : "Thème sombre"; Render.readTheme();
  });
  const act = (r, what) => { if (!r.ok) engine.log(what + " refusé : " + r.reason); };
  $("accAB").onclick = () => act(engine.triggerAccident(0), "Accident"); $("accBA").onclick = () => act(engine.triggerAccident(1), "Accident");
  $("ambAB").onclick = () => act(engine.launchAmbulance(0), "Ambulance"); $("ambBA").onclick = () => act(engine.launchAmbulance(1), "Ambulance");
  $("giveAB").onclick = () => act(engine.requestGive(0, false, "Transfert manuel"), "Transfert");
  $("giveBA").onclick = () => act(engine.requestGive(1, false, "Transfert manuel"), "Transfert");

  // --- entraînement du DQN (Web Worker)
  const download = (name, text, type) => {
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  function setModel(m, label) {
    model = m; localAgent = new DQNAgent(CONFIG, 0); localAgent.load(m); if (sup) sup.agent = localAgent;
    $("aiSave").disabled = false; $("aiModel").textContent = label;
  }
  function onAI(m) {
    if (m.type === "info") $("aiStatus").textContent = m.text;
    else if (m.type === "pretrain") $("aiStatus").textContent = "Pré-entraînement sur les démonstrations (" + m.steps + " pas)…";
    else if (m.type === "episode") {
      nDemo = m.nDemo; rewards.push([m.ep, m.reward]);
      if (!m.demo) { cohOk += m.cohOk; cohN += m.cohN; }
      $("aiBar").style.width = (100 * m.ep / m.total) + "%";
      $("aiStatus").textContent = "Épisode " + m.ep + "/" + m.total + " · " + (m.demo ? "démonstration (règle)" : "agent") +
        " · récompense " + m.reward.toFixed(2) + " · ε = " + m.eps.toFixed(2) + " · " + m.transfers + " transferts";
      $("aiCoh").textContent = cohN ? Math.round(100 * cohOk / cohN) + " %" : "—";
      Charts.draw($("chReward"), { series: [{ pts: rewards, color: "--accent" }], xmax: m.total, ymin: undefined, ymaxMin: 1,
        marks: nDemo ? [nDemo] : [], yneg: true });
    } else if (m.type === "model") setModel(m.model, "Modèle entraîné (épisode " + rewards.length + ")");
    else if (m.type === "done" || m.type === "stopped") {
      $("aiTrain").disabled = false; $("aiStop").disabled = true; $("aiStatus").textContent += m.type === "done" ? " — terminé." : " — arrêté.";
    } else if (m.type === "compare-progress") $("cmpStatus").textContent = "Simulation : " + NAMES[m.mode] + "…";
    else if (m.type === "compare-result") showCompare(m.results);
    else if (m.type === "error") { $("aiStatus").textContent = "Erreur : " + m.text; $("cmpStatus").textContent = "Erreur : " + m.text; $("aiTrain").disabled = false; $("aiStop").disabled = true; $("cmpRun").disabled = false; }
  }
  const client = () => ai || (ai = new AIClient(onAI));

  $("aiTrain").onclick = () => {
    rewards = []; cohOk = cohN = 0; $("aiBar").style.width = "0"; $("aiCoh").textContent = "—";
    $("aiTrain").disabled = true; $("aiStop").disabled = false; $("aiStatus").textContent = "Démarrage…";
    client().send({ cmd: "train", episodes: Math.max(3, +$("aiEpisodes").value || CONFIG.TRAIN_EPISODES), seed: +$("seed").value || 1,
      model: $("aiResume").checked ? model : null });
  };
  $("aiStop").onclick = () => client().send({ cmd: "stop" });
  $("aiSave").onclick = () => download("dqn_modele.json", JSON.stringify(model), "application/json");
  $("aiLoadBtn").onclick = () => $("aiLoad").click();
  $("aiLoad").onchange = e => {
    const f = e.target.files[0]; if (!f) return;
    const rd = new FileReader();
    rd.onload = () => { try { setModel(JSON.parse(rd.result), "Modèle chargé : " + f.name); $("aiStatus").textContent = "Modèle chargé."; }
                        catch (err) { $("aiStatus").textContent = "Fichier refusé : " + err.message; } };
    rd.readAsText(f); e.target.value = "";
  };

  // --- comparaison des trois modes
  function showCompare(results) {
    cmp = results; $("cmpStatus").textContent = "Terminé."; $("cmpRun").disabled = false;
    const ok = results.filter(r => !r.error), best = k => Math.min(...ok.map(r => r[k]));
    const tb = $("cmpTable").querySelector("tbody"); tb.innerHTML = "";
    for (const r of results) {
      const tr = document.createElement("tr");
      if (r.error) tr.innerHTML = "<td>" + NAMES[r.mode] + '</td><td colspan="5" style="text-align:left">' + r.error + "</td>";
      else tr.innerHTML = "<td>" + NAMES[r.mode] + "</td><td" + (r.avgWait === best("avgWait") ? ' class="best"' : "") + ">" + r.avgWait.toFixed(1) +
        "</td><td" + (r.avgSpeed === Math.max(...ok.map(x => x.avgSpeed)) ? ' class="best"' : "") + ">" + r.avgSpeed.toFixed(0) + "</td><td>" + r.transfers +
        "</td><td>" + r.maxQueue[0] + "</td><td>" + r.maxQueue[1] + "</td>";
      tb.appendChild(tr);
    }
    $("cmpTable").hidden = false; $("cmpCsv").disabled = !ok.length;
  }
  $("cmpRun").onclick = () => {
    $("cmpRun").disabled = true; $("cmpCsv").disabled = true; $("cmpStatus").textContent = "Démarrage…";
    client().send({ cmd: "compare", scenario: $("scenario").value, seed: +$("seed").value || 0, model });
  };
  $("cmpCsv").onclick = () => {
    const n = x => String(x).replace(".", ",");   // virgule décimale (Excel français)
    const rows = [["Mode", "Temps d’attente moyen (s)", "Vitesse moyenne (km/h)", "Transferts", "File max A→B", "File max B→A"]];
    for (const r of cmp.filter(r => !r.error)) rows.push([NAMES[r.mode], n(r.avgWait.toFixed(2)), n(r.avgSpeed.toFixed(1)), r.transfers, r.maxQueue[0], r.maxQueue[1]]);
    download("comparaison_" + $("scenario").value + ".csv", "\ufeff" + rows.map(r => r.join(";")).join("\n"), "text/csv");
  };

  Render.init($("road"));
  $("seed").value = CONFIG.SEED;
  newEngine(CONFIG.SEED);
  hud(); charts();
  requestAnimationFrame(frame);
})();
