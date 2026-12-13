/* ============================================================================
   predictions.js — pages « Trafic » (Prédiction 1), « Gravité » (Prédiction 2) et « Durée » (Prédiction 3 : durée d'ouverture
   d'une voie réversible), avec aide à la décision pour l'administration de la route. Les modèles (js/models.js, généré par export_models.py) tournent dans le
   navigateur : couches Dense + ReLU/softmax, Dropout et L2 sans effet à l'inférence.
   Ne modifie jamais le moteur : il lit seulement APP.engine.
   ========================================================================== */
(() => {
  // ============================================================ noyau (fonctions pures)
  const forward = (m, x) => {
    let a = x;
    for (const L of m.layers) {
      const o = new Array(L.out);
      for (let j = 0; j < L.out; j++) { let s = L.b[j]; for (let i = 0; i < L.in; i++) s += a[i] * L.W[i * L.out + j]; o[j] = L.act === "relu" ? (s > 0 ? s : 0) : s; }
      if (L.act === "softmax") { const mx = Math.max(...o), ex = o.map(v => Math.exp(v - mx)), sm = ex.reduce((p, q) => p + q, 0); a = ex.map(v => v / sm); } else a = o;
    }
    return a;
  };

  /** Modèle « trafic » : f = { dow (0 = lundi), month (1-12), hour, holiday, weather (anglais), tempC, rain, clouds } → 20 entrées. */
  function vecTrafic(m, f) {
    const std = (v, i) => (v - m.mean[i]) / m.scale[i], w = m.regroupement[f.weather] || f.weather, T = 2 * Math.PI;
    const d = { is_weekend: f.dow >= 5 ? 1 : 0, is_holiday: f.holiday ? 1 : 0, temp: std(f.tempC + 273.15, 0), rain_1h: std(f.rain, 1), clouds_all: std(f.clouds, 2),
      hour_sin: Math.sin(T * f.hour / 24), hour_cos: Math.cos(T * f.hour / 24), day_sin: Math.sin(T * f.dow / 7), day_cos: Math.cos(T * f.dow / 7),
      month_sin: Math.sin(T * f.month / 12), month_cos: Math.cos(T * f.month / 12) };
    return m.columns.map(c => c in d ? d[c] : (c.startsWith("weather_main_") && c.slice(13) === w ? 1 : 0));
  }

  /** Modèles « durée » : f = variables numériques + scenario + ouverte_par → 40 (total) ou 41 (restante) entrées. */
  function vecDuree(m, f) {
    const x = m.numeric.map((k, i) => (f[k] - m.mean[i]) / m.scale[i]);
    m.cat_cols.forEach((k, i) => m.categories[i].forEach(c => x.push(f[k] === c ? 1 : 0)));   // One-Hot, valeur inconnue → zéros
    return x;
  }
  const predictDuree = (name, f) => forward(window.MODELS[name], vecDuree(window.MODELS[name], f))[0];
  const predictTrafic = f => forward(window.MODELS.trafic, vecTrafic(window.MODELS.trafic, f));

  /** Variables du modèle « durée » lues sur l'état de la simulation (o : sens bénéficiaire, rang, voies, durée écoulée…). */
  function engineFeatures(eng, o) {
    const s = o.sens, p = 1 - s, c = eng.cfg, ms = eng.metrics(s), mp = eng.metrics(p), T = 2 * Math.PI, hr = eng.hour();
    const series = d => eng.hist.length ? eng.hist.map(h => h.press[d]) : [eng.press[d]];          // une mesure toutes les 10 s
    const back = (d, n) => { const a = series(d); return a[Math.max(0, a.length - 1 - n)]; };
    const ps = eng.press[s], pp = eng.press[p], last30 = series(s).slice(-30);
    return {
      scenario: o.scenario, ouverte_par: o.reason, sens: s, rang_voie: o.rank, heure_sin: Math.sin(T * hr / 24), heure_cos: Math.cos(T * hr / 24),
      voies_extra_sens: o.voies - c.LANES_PER_DIR, voies_sens: o.voies, voies_sens_oppose: o.voiesOpp,
      delai_securite_restant_s: o.delai, transfert_en_cours: eng.transfer.state !== "idle" ? 1 : 0,
      pression_sens: ps, pression_oppose: pp, ecart_pression: ps - pp,
      tendance_pression_60s: ps - back(s, 6), tendance_pression_oppose_60s: pp - back(p, 6), pression_moy_300s: last30.reduce((a, b) => a + b, 0) / last30.length,
      vehicules_sens: ms.onRoad, arretes_sens: ms.stopped, attente_sens: ms.waiting, vitesse_moy_sens: ms.avgSpeed, densite_sens: ms.density,
      vehicules_oppose: mp.onRoad, arretes_oppose: mp.stopped, attente_oppose: mp.waiting, vitesse_moy_oppose: mp.avgSpeed, densite_oppose: mp.density,
      flux_entrant_sens_vph: eng.demandAt(s), flux_entrant_oppose_vph: eng.demandAt(p),
      accident_sens: eng.dirs[s].accident ? 1 : 0, accident_oppose: eng.dirs[p].accident ? 1 : 0,
      ambulance_sens: eng.hasAmbulance(s) ? 1 : 0, ambulance_oppose: eng.hasAmbulance(p) ? 1 : 0,
      limite_pmv_sens_kmh: eng.dirs[s].vms.limit, limite_pmv_oppose_kmh: eng.dirs[p].vms.limit, elapsed_s: o.elapsed
    };
  }
  /** Modèle « gravité » (ANN, US Accidents) : f = champs du formulaire (unités métriques) → 21 entrées → 4 probabilités (classes 1 à 4). */
  function vecGravite(m, f) {
    const T = 2 * Math.PI, raw = { ...f, hour_sin: Math.sin(T * f.hour / 24), hour_cos: Math.cos(T * f.hour / 24) };
    const x = m.numeric.map((k, i) => (+raw[k] - m.mean[i]) / m.scale[i]);
    m.binary.forEach(k => x.push(+f[k]));
    m.cat_cols.forEach((k, i) => m.categories[i].forEach(c => x.push(f[k] === c ? 1 : 0)));
    return x;
  }
  const predictGravite = f => forward(window.MODELS.gravite, vecGravite(window.MODELS.gravite, f));

  window.PredCore = { forward, vecTrafic, vecDuree, vecGravite, predictDuree, predictTrafic, predictGravite, engineFeatures };
  if (typeof document === "undefined" || !document.getElementById("pred1Root")) return;

  // ============================================================ outils communs
  const $ = id => document.getElementById(id), NAME = ["A→B", "B→A"], r1 = v => Math.round(v * 10) / 10, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const CLS = { "Faible": "ok", "Moyen": "mid", "Élevé": "hi" }, DAYS = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];
  const pad = n => String(n).padStart(2, "0"), hh = h => pad(h % 24) + ":00", mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  const hm = s => { s = Math.max(0, Math.round(s)); return "≈ " + Math.floor(s / 60) + " h " + pad(s % 60) + " de journée"; };      // 1 s simulée = 1 min
  const idxOf = q => Math.round(q[1] * 50 + q[2] * 100);                                                                  // indice de charge 0-100
  const clsOf = q => window.MODELS.trafic.classes[q.indexOf(Math.max(...q))];
  const setHTML = (id, h) => { const n = $(id); if (n._h !== h) { n.innerHTML = h; n._h = h; } };                           // évite de reconstruire à l'identique
  function download(name, text) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + text], { type: "text/csv;charset=utf-8" })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
  const ranges = (arr, cls) => { const out = []; let s = -1; arr.forEach((c, h) => { if (c === cls && s < 0) s = h; if (s >= 0 && (c !== cls || h === 23)) { out.push(hh(s) + " – " + hh((c === cls ? h : h - 1) + 1)); s = -1; } }); return out; };
  const chips = (a, c, none) => a.length ? a.map(x => `<span class="tag ${c}">${x}</span>`).join("") : `<span class="muted">${none}</span>`;

  function gauge(v) {                                                                                                     // jauge semi-circulaire 0-100
    const cx = 110, cy = 105, R = 90, pt = (a, r = R) => [cx + r * Math.cos(a * Math.PI / 180), cy - r * Math.sin(a * Math.PI / 180)];
    const arc = (v0, v1, c) => { const a = pt(180 - 1.8 * v0), b = pt(180 - 1.8 * v1); return `<path d="M${a[0]} ${a[1]}A${R} ${R} 0 0 1 ${b[0]} ${b[1]}" stroke="${c}" stroke-width="16" fill="none"/>`; };
    const n = pt(180 - 1.8 * v, R - 22);
    return `<svg viewBox="0 0 220 128" class="gauge" role="img" aria-label="Indice de charge ${v} sur 100">${arc(0, 33, "#1f9d55")}${arc(34, 66, "#d98a0b")}${arc(67, 100, "#e5484d")}
      <line x1="${cx}" y1="${cy}" x2="${n[0]}" y2="${n[1]}" stroke="var(--text)" stroke-width="4" stroke-linecap="round"/><circle cx="${cx}" cy="${cy}" r="7" fill="var(--text)"/>
      <text x="${cx}" y="${cy + 20}" text-anchor="middle" font-size="15" font-weight="700" fill="var(--text)">${v}/100</text></svg>`;
  }

  // ============================================================ Prédiction 1 : niveau de trafic
  const WX = [["Clear", "Dégagé"], ["Clouds", "Nuageux"], ["Rain", "Pluie"], ["Drizzle", "Bruine"], ["Mist", "Brume"], ["Haze", "Brume sèche"], ["Fog", "Brouillard"], ["Snow", "Neige"], ["Thunderstorm", "Orage"]];
  let lastP1 = null, weekData = [];

  function recoP1(f, cls, cls24) {                                                                                         // règles d'aide à la décision
    const R = [], w = f.weather, bad = ["Fog", "Snow", "Thunderstorm"].includes(w), wet = ["Rain", "Drizzle", "Mist", "Haze"].includes(w) || f.rain > 0;
    if (cls === "Élevé") R.push(["hi", "Configuration asymétrique conseillée", "Prévoir 8/6 voies vers le sens dominant (matin A→B, soir B→A) et laisser la règle ou l’agent DQN actif."],
      ["hi", "Renforcer la surveillance", "Ambulance et patrouille en alerte : un incident se propage vite à forte densité."]);
    if (cls === "Moyen") R.push(["mid", "Exploitation normale", "Garder la règle à seuils ; surveiller la pression des deux sens."]);
    if (cls === "Faible") R.push(["ok", "Créneau favorable aux interventions", "Travaux, maintenance des panneaux ou essais possibles sans gêner le trafic."]);
    if (bad) R.push(["hi", "Réduire la vitesse affichée", "Afficher 70 km/h sur les panneaux : visibilité ou adhérence fortement réduite (" + WX.find(x => x[0] === w)[1].toLowerCase() + ")."]);
    else if (wet) R.push(["mid", "Prudence météo", "Afficher 90 km/h et éviter les transferts de voie en période de forte pluie."]);
    if (f.tempC <= 2 && (wet || w === "Snow")) R.push(["hi", "Risque de verglas", "Température ≤ 2 °C avec précipitations : prévenir le service de salage."]);
    if (f.holiday) R.push(["mid", "Jour férié", "Pics de départ et de retour atypiques : anticiper une configuration asymétrique plus tôt."]);
    else if (f.dow >= 5) R.push(["mid", "Week-end", "Profil de trafic différent de la semaine : pas de pointe pendulaire classique."]);
    const peaks = ranges(cls24, "Élevé"); if (peaks.length && cls !== "Élevé") R.push(["mid", "Pointe plus tard dans la journée", "Charge élevée prévue : " + peaks.join(", ") + "."]);
    return R;
  }

  function mountP1() {
    const root = $("pred1Root"), today = new Date(), iso = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
    root.className = "";
    root.innerHTML = `
    <div class="phead"><div><h2>Niveau de trafic prévu</h2><p class="muted">Modèle MLP (64 → 32 → 3) · aide à la planification de l’exploitation</p></div>
      <div class="presets" id="p1Presets"></div></div>
    <div class="pgrid p1grid">
      <section class="card pad a-form"><h3>Paramètres</h3>
        <div class="fields">
          <label>Date<input type="date" id="p1Date" value="${iso(today)}"></label>
          <label>Heure<select id="p1Hour">${Array.from({ length: 24 }, (_, h) => `<option value="${h}"${h === 8 ? " selected" : ""}>${hh(h)}</option>`).join("")}</select></label>
          <label class="chk"><input type="checkbox" id="p1Hol"> Jour férié</label>
          <label>Météo<select id="p1Wx">${WX.map(w => `<option value="${w[0]}"${w[0] === "Clouds" ? " selected" : ""}>${w[1]}</option>`).join("")}</select></label>
          <label>Température <b id="p1TVal">10 °C</b><input type="range" id="p1Temp" min="-30" max="37" step="1" value="10"></label>
          <label>Pluie (mm/h)<input type="number" id="p1Rain" min="0" max="55" step="0.5" value="0"></label>
          <label>Nuages <b id="p1CVal">40 %</b><input type="range" id="p1Cloud" min="0" max="100" step="5" value="40"></label>
        </div><p class="err" id="p1Err"></p>
        <p class="muted tiny">Valeurs limitées à celles vues à l’entraînement : au-delà, les prédictions ne seraient pas fiables.</p></section>
      <section class="card pad a-hero"><div class="herobox"><div id="p1Gauge"></div>
        <div><span class="eyebrow">Niveau de trafic</span><div class="verdict" id="p1Verdict">—</div><p class="muted" id="p1Sum"></p><span class="pill" id="p1Conf"></span></div></div>
        <div id="p1Bars" class="pbars"></div></section>
      <section class="card pad a-reco"><h3>Recommandations pour l’exploitation</h3><div id="p1Reco" class="reco"></div>
        <p class="muted tiny">Règles indicatives déduites de la prévision (pas une sortie du modèle) : à adapter à vos procédures.</p></section>
      <section class="card pad a-win"><h3>Fenêtres de la journée</h3><div id="p1Win" class="wins"></div><h3 class="mt">Profil sur 24 h</h3><div class="hours" id="p1Hours"></div></section>
      <section class="card pad a-wx"><h3>Impact de la météo (même date et heure)</h3><div id="p1Wx2" class="wxlist"></div></section>
      <section class="card pad a-week"><div class="row"><h3>Carte des 7 prochains jours (même météo) · cliquez une case</h3><button class="btn sm" id="p1Csv">Exporter en CSV</button></div>
        <div id="p1Heat" class="heat"></div>
        <div class="legend"><span class="tag ok">Faible</span><span class="tag mid">Moyen</span><span class="tag hi">Élevé</span></div></section>
    </div>
    <details class="card pad"><summary>Entrées envoyées au modèle</summary><pre id="p1Vec" class="vec"></pre></details>`;

    const set = (id, v) => { $(id).value = v; }, weekday = () => { const d = new Date(($("p1Date").value || iso(today)) + "T12:00"); while ((d.getDay() + 6) % 7 >= 5) d.setDate(d.getDate() + 1); set("p1Date", iso(d)); $("p1Hol").checked = false; };
    const calm = () => { set("p1Wx", "Clear"); set("p1Rain", 0); set("p1Cloud", 20); set("p1Temp", 15); };
    const PRESETS = [["Maintenant", () => { const n = new Date(); set("p1Date", iso(n)); set("p1Hour", n.getHours()); }],
      ["Pointe du matin", () => { weekday(); calm(); set("p1Hour", 8); }], ["Pointe du soir", () => { weekday(); calm(); set("p1Hour", 17); }], ["Nuit", () => { calm(); set("p1Hour", 3); }],
      ["Forte pluie", () => { set("p1Wx", "Rain"); set("p1Rain", 10); set("p1Cloud", 90); set("p1Temp", 12); }], ["Neige", () => { set("p1Wx", "Snow"); set("p1Rain", 0); set("p1Cloud", 90); set("p1Temp", -5); }]];
    $("p1Presets").innerHTML = PRESETS.map((p, i) => `<button class="btn sm" data-i="${i}">${p[0]}</button>`).join("");
    $("p1Presets").onclick = e => { const b = e.target.closest("button"); if (b) { PRESETS[+b.dataset.i][1](); upd(); } };

    function upd() {
      const m = window.MODELS.trafic, rainRaw = parseFloat($("p1Rain").value), rain = clamp(isNaN(rainRaw) ? 0 : rainRaw, 0, 55);
      $("p1Err").textContent = isNaN(rainRaw) || rainRaw < 0 || rainRaw > 55 ? "Pluie : valeur entre 0 et 55 mm (valeur utilisée : " + rain + ")." : "";
      const dm = ($("p1Date").value || iso(today)).split("-").map(Number), dt = new Date(dm[0], dm[1] - 1, dm[2]);
      const f = { dow: (dt.getDay() + 6) % 7, month: dm[1], hour: +$("p1Hour").value, holiday: $("p1Hol").checked, weather: $("p1Wx").value, tempC: +$("p1Temp").value, rain, clouds: +$("p1Cloud").value };
      $("p1TVal").textContent = f.tempC + " °C"; $("p1CVal").textContent = f.clouds + " %";
      const p = predictTrafic(f), cls = clsOf(p), idx = idxOf(p), top = Math.max(...p);
      lastP1 = { f, p, cls, idx };
      $("p1Verdict").textContent = cls; $("p1Verdict").className = "verdict " + CLS[cls]; $("p1Gauge").innerHTML = gauge(idx);
      $("p1Sum").textContent = DAYS[f.dow] + " " + dm[2] + "/" + dm[1] + " à " + hh(f.hour) + " · " + WX.find(w => w[0] === f.weather)[1] + ", " + f.tempC + " °C";
      $("p1Conf").textContent = "Confiance " + (top >= .8 ? "élevée" : top >= .6 ? "moyenne" : "faible") + " · " + (top * 100).toFixed(0) + " %"; $("p1Conf").className = "pill " + (top >= .8 ? "live" : "");
      $("p1Bars").innerHTML = m.classes.map((c, i) => `<div class="pbar"><span>${c}</span><div><i class="${CLS[c]}" style="width:${(p[i] * 100).toFixed(1)}%"></i></div><b>${(p[i] * 100).toFixed(1)} %</b></div>`).join("");
      const day = Array.from({ length: 24 }, (_, h) => predictTrafic({ ...f, hour: h })), cls24 = day.map(clsOf);
      $("p1Hours").innerHTML = day.map((q, h) => `<div class="hb${h === f.hour ? " sel" : ""}" title="${hh(h)} · ${cls24[h]} (indice ${idxOf(q)})"><i class="${CLS[cls24[h]]}" style="height:${Math.max(6, idxOf(q))}%"></i><small>${h % 6 === 0 ? h : ""}</small></div>`).join("");
      $("p1Win").innerHTML = `<div><span class="wl">Heures de pointe</span>${chips(ranges(cls24, "Élevé"), "hi", "aucune")}</div><div><span class="wl">Charge moyenne</span>${chips(ranges(cls24, "Moyen"), "mid", "aucune")}</div><div><span class="wl">Heures creuses (travaux possibles)</span>${chips(ranges(cls24, "Faible"), "ok", "aucune")}</div>`;
      $("p1Reco").innerHTML = recoP1(f, cls, cls24).map(r => `<div class="ri ${r[0]}"><b>${r[1]}</b><span>${r[2]}</span></div>`).join("");
      const wx = WX.map(([en, fr]) => ({ fr, en, i: idxOf(predictTrafic({ ...f, weather: en })) })).sort((a, b) => b.i - a.i);
      $("p1Wx2").innerHTML = wx.map(w => `<div class="wxrow${w.en === f.weather ? " sel" : ""}"><span>${w.fr}</span><div><i class="${w.i >= 67 ? "hi" : w.i >= 34 ? "mid" : "ok"}" style="width:${Math.max(3, w.i)}%"></i></div><b>${w.i}</b></div>`).join("");
      weekData = []; let heat = `<div></div>` + Array.from({ length: 24 }, (_, h) => `<small class="hl">${h % 3 === 0 ? h : ""}</small>`).join("");
      for (let d = 0; d < 7; d++) {
        const dd = new Date(dm[0], dm[1] - 1, dm[2] + d), dow = (dd.getDay() + 6) % 7; heat += `<span class="dl">${DAYS[dow]} ${dd.getDate()}/${dd.getMonth() + 1}</span>`;
        for (let h = 0; h < 24; h++) {
          const q = predictTrafic({ ...f, dow, month: dd.getMonth() + 1, hour: h, holiday: d === 0 && f.holiday }), c = clsOf(q), i = idxOf(q);
          weekData.push([iso(dd), hh(h), c, q[0], q[1], q[2]]);
          heat += `<div class="hc ${CLS[c]}${d === 0 && h === f.hour ? " sel" : ""}" style="--a:${(.25 + .75 * i / 100).toFixed(2)}" data-d="${iso(dd)}" data-h="${h}" title="${DAYS[dow]} ${dd.getDate()}/${dd.getMonth() + 1} ${hh(h)} · ${c} (${i}/100)"></div>`;
        }
      }
      $("p1Heat").innerHTML = heat;
      if ($("p1Vec").parentNode.open) { const v = vecTrafic(m, f); $("p1Vec").textContent = m.columns.map((c, i) => c.padEnd(24) + r1(v[i] * 1000) / 1000).join("\n"); }
    }
    root.addEventListener("input", upd); root.addEventListener("change", upd); $("p1Vec").parentNode.addEventListener("toggle", upd);
    $("p1Heat").onclick = e => { const c = e.target.closest(".hc"); if (c) { set("p1Date", c.dataset.d); set("p1Hour", c.dataset.h); upd(); } };
    $("p1Csv").onclick = () => download("prevision_trafic_7_jours.csv", "date;heure;niveau;p_faible;p_moyen;p_eleve\n" + weekData.map(r => r.slice(0, 3).concat(r.slice(3).map(v => v.toFixed(3))).join(";")).join("\n"));
    upd();
  }

  // ============================================================ Prédiction 2 : gravité d'un accident (ANN, US Accidents)
  const GSEV = [["Faible", "Impact minimal sur la circulation"], ["Modérée", "Impact modéré sur la circulation"], ["Élevée", "Impact important sur la circulation"], ["Très élevée", "Impact très important sur la circulation"]];
  const YN = [["1", "Oui"], ["0", "Non"]];
  const GSEC = [
    ["Conditions météorologiques", [["temperature_c", "Température", "°C", -40, 50, .1, 15], ["humidity", "Humidité", "%", 0, 100, 1, 80], ["visibility_km", "Visibilité", "km", 0, 20, .1, 5],
      ["wind_speed_kmh", "Vitesse du vent", "km/h", 0, 150, 1, 25], ["precipitation_mm", "Précipitations", "mm", 0, 100, .1, 2],
      ["weather_group", "Conditions météo", null, null, null, null, "Rain", [["Clear", "Dégagé"], ["Cloudy", "Nuageux"], ["Rain", "Pluie"], ["Thunderstorm", "Orage"], ["Snow", "Neige / verglas"], ["Fog", "Brouillard / brume"], ["Other", "Autre"]]]]],
    ["Infrastructure routière", [["traffic_signal", "Feu de signalisation", null, null, null, null, "1", YN], ["stop", "Panneau stop", null, null, null, null, "0", YN], ["junction", "Carrefour", null, null, null, null, "1", YN]]],
    ["Moment et localisation", [["hour", "Heure", "h", 0, 23, 1, 18, null, true], ["day_night", "Jour ou nuit", null, null, null, null, "Night", [["Day", "Jour"], ["Night", "Nuit"]]],
      ["latitude", "Latitude", "°", 24, 50, .0001, 34.05], ["longitude", "Longitude", "°", -125, -66, .0001, -118.24]]]];
  const GFIELDS = GSEC.flatMap(s => s[1]).map(a => ({ n: a[0], label: a[1], unit: a[2], min: a[3], max: a[4], step: a[5], def: a[6], choices: a[7], int: a[8] }));
  const fr = (v, d = 3) => String(+v.toFixed(d)).replace(".", ",");

  function recoP2(f, k, p) {                                                                                                // règles d'aide à la décision
    const R = [], risk = p[2] + p[3], bad = ["Snow", "Fog", "Thunderstorm"].includes(f.weather_group) || f.visibility_km < 2;
    if (k >= 3) R.push(["hi", "Mobiliser des moyens renforcés", "Impact important attendu : ambulance, dépanneuse lourde, police, et une déviation à préparer."]);
    else if (k === 2) R.push(["mid", "Intervention standard", "Impact modéré : équipe d’intervention et balisage ; surveiller la file qui se forme."]);
    else R.push(["ok", "Intervention légère", "Impact minimal : balisage simple, pas de déviation nécessaire."]);
    if (k < 3 && risk >= .25) R.push(["mid", "Risque d’impact élevé non négligeable", "Probabilité cumulée des classes 3 et 4 : " + fr(risk * 100, 1) + " %. Garder des moyens en réserve."]);
    if (bad) R.push(["hi", "Conditions dégradées", "Réduire la vitesse affichée (70 km/h) et allonger la zone de balisage."]);
    else if (f.weather_group === "Rain" || f.precipitation_mm >= 2) R.push(["mid", "Chaussée mouillée", "Afficher 90 km/h ; prévoir un temps d’intervention plus long."]);
    if (f.day_night === "Night") R.push(["mid", "Intervention de nuit", "Éclairage mobile et vêtements haute visibilité ; vigilance accrue des équipes."]);
    if (+f.junction === 1) R.push(["mid", "Carrefour", "Adapter la régulation (feux, priorités) pour ne pas bloquer le carrefour."]);
    if (p[k - 1] < .6) R.push(["mid", "Confiance limitée", "La classe la plus probable ne dépasse pas 60 % : s’appuyer sur les probabilités plutôt que sur la seule classe."]);
    return R;
  }

  function mountP2() {
    const m = window.MODELS.gravite, root = $("pred2Root"), ex = m.examples || {}, hasEx = [1, 2, 3, 4].every(k => ex[k]), M = m.metrics || {}, real = hasEx && !ex[1]._ville;
    root.className = "";
    const auc = M.macro_roc_auc ? ` ROC-AUC macro mesuré sur le jeu de test : <b>${fr(M.macro_roc_auc)}</b>${M.test_samples ? " (" + M.test_samples.toLocaleString("fr-FR") + " accidents)" : ""}.` : "";
    const field = f => f.choices
      ? `<label>${f.label}<select name="${f.n}">${f.choices.map(c => `<option value="${c[0]}"${c[0] === f.def ? " selected" : ""}>${c[1]}</option>`).join("")}</select><small class="ferr" data-e="${f.n}"></small></label>`
      : `<label>${f.label} (${f.unit})<input name="${f.n}" type="text" inputmode="decimal" value="${String(f.def).replace(".", ",")}"><small class="rng">Entre ${f.min} et ${f.max}</small><small class="ferr" data-e="${f.n}"></small></label>`;
    root.innerHTML = `
    <div class="phead"><div><h2>Gravité d’un accident</h2><p class="muted">Réseau de neurones (21 → 128 → 64 → 4) · classes de gravité 1 à 4 · données US Accidents</p></div>
      <div class="presets" id="p2Ex">${hasEx ? [1, 2, 3, 4].map(k => `<button type="button" class="btn sm gx g${k}" data-k="${k}" title="${real ? "Accident du jeu de test" : "Scénario type : " + ex[k]._ville}">Classe ${k} : ${GSEV[k - 1][0]}</button>`).join("") : ""}</div></div>
    <div class="banner" role="note"><b>Portée du modèle.</b> Il prédit la <u>gravité d’un accident déjà survenu</u>, et non la probabilité qu’un accident se produise. La gravité mesure l’impact sur la circulation (durée du retard), pas la gravité des blessures.${auc}</div>
    <div class="pgrid p2grid">
      <form class="card pad a-form" id="p2Form" novalidate>
        ${GSEC.map(s => `<fieldset class="fset"><legend>${s[0]}</legend><div class="fgrid">${s[1].map(a => field(GFIELDS.find(f => f.n === a[0]))).join("")}</div></fieldset>`).join("")}
        <button class="btn primary wide" id="p2Go">Prédire la gravité</button></form>
      <section class="card pad a-res"><h3>Résultat de la prédiction</h3>
        <div class="gres"><div class="gbadge" id="p2Badge">?</div><div><div class="gtitle" id="p2Title">—</div><p class="muted" id="p2Desc"></p></div></div>
        <p class="muted tiny">Probabilités prédites par classe</p><div id="p2Bars" class="pbars gbars"></div><p class="interp" id="p2Interp"></p>
        <p class="muted tiny note" id="p2Note">Le modèle est un réseau de neurones à 4 sorties (softmax) : la classe affichée est celle de probabilité maximale. La gravité correspond à la variable <code>Severity</code> du dataset.</p></section>
      <section class="card pad a-reco"><h3>Recommandations pour l’intervention</h3><div id="p2Reco" class="reco"></div><p class="muted tiny">Règles indicatives déduites de la prédiction (pas une sortie du modèle).</p></section>
      <section class="card pad a-sens"><h3>Impact des conditions · probabilité de gravité 3 ou 4</h3><div id="p2Wx" class="wxlist"></div><h3 class="mt">Selon l’heure (jour / nuit déduit de l’heure)</h3><div class="hours" id="p2Hours"></div></section>
      <section class="card pad a-perf"><h3>Fiabilité du modèle (jeu de test)</h3><div id="p2Perf"></div></section>
    </div>`;
    const form = $("p2Form"), get = n => form.elements[n].value;

    function read() {                                                                                                     // même contrôle que le serveur d'origine
      const f = {}, err = {};
      for (const d of GFIELDS) {
        const raw = get(d.n);
        if (d.choices) { if (d.choices.some(c => c[0] === raw)) f[d.n] = raw; else err[d.n] = "Choix invalide."; continue; }
        const v = parseFloat(String(raw).replace(",", "."));
        if (raw.trim() === "" || !isFinite(v)) err[d.n] = "Valeur numérique requise.";
        else if (d.int && v !== Math.floor(v)) err[d.n] = "Entier requis.";
        else if (v < d.min || v > d.max) err[d.n] = "Doit être entre " + d.min + " et " + d.max + ".";
        else f[d.n] = v;
      }
      form.querySelectorAll("[data-e]").forEach(e => { e.textContent = err[e.dataset.e] || ""; e.parentNode.classList.toggle("bad", !!err[e.dataset.e]); });
      return Object.keys(err).length ? null : f;
    }

    function run() {
      const f = read(); if (!f) return;
      const p = predictGravite(f), k = p.indexOf(Math.max(...p)) + 1, top = p[k - 1];
      $("p2Badge").textContent = k; $("p2Badge").className = "gbadge g" + k;
      $("p2Title").textContent = "Gravité " + GSEV[k - 1][0].toLowerCase() + " (classe " + k + ")"; $("p2Desc").textContent = GSEV[k - 1][1];
      $("p2Bars").innerHTML = p.map((q, i) => `<div class="pbar g${i + 1}${i + 1 === k ? " best" : ""}"><span>Classe ${i + 1} : ${GSEV[i][0]}</span><div><i style="width:${(q * 100).toFixed(1)}%"></i></div><b>${fr(q * 100, 1)} %</b></div>`).join("");
      $("p2Interp").textContent = "Le modèle estime que ces conditions correspondent le plus probablement à un accident de gravité " + GSEV[k - 1][0].toLowerCase() + " (probabilité " + fr(top * 100, 1) + " %).";
      $("p2Reco").innerHTML = recoP2(f, k, p).map(r => `<div class="ri ${r[0]}"><b>${r[1]}</b><span>${r[2]}</span></div>`).join("");
      const hi = q => q[2] + q[3], WXC = GFIELDS.find(d => d.n === "weather_group").choices;
      $("p2Wx").innerHTML = WXC.map(([en, lab]) => ({ en, lab, v: hi(predictGravite({ ...f, weather_group: en })) })).sort((a, b) => b.v - a.v)
        .map(w => `<div class="wxrow${w.en === f.weather_group ? " sel" : ""}"><span>${w.lab}</span><div><i class="${w.v >= .4 ? "hi" : w.v >= .2 ? "mid" : "ok"}" style="width:${Math.max(3, w.v * 100)}%"></i></div><b>${Math.round(w.v * 100)} %</b></div>`).join("");
      const day = Array.from({ length: 24 }, (_, h) => hi(predictGravite({ ...f, hour: h, day_night: h >= 6 && h < 19 ? "Day" : "Night" }))), mx = Math.max(...day, .01);
      $("p2Hours").innerHTML = day.map((v, h) => `<div class="hb${h === f.hour ? " sel" : ""}" title="${hh(h)} · ${Math.round(v * 100)} % de gravité 3 ou 4"><i class="${v >= .4 ? "hi" : v >= .2 ? "mid" : "ok"}" style="height:${Math.max(6, v / mx * 100)}%"></i><small>${h % 6 === 0 ? h : ""}</small></div>`).join("");
    }

    const pc = M.per_class || {};
    $("p2Perf").innerHTML = M.accuracy ? `<div class="stats s3"><div><b>${fr(M.accuracy * 100, 1)} %</b><span>exactitude (toujours « classe 2 » : ${fr(M.majority_accuracy * 100, 1)} %)</span></div><div><b>${fr(M.macro_f1)}</b><span>F1 macro</span></div><div><b>${fr(M.macro_roc_auc)}</b><span>ROC-AUC macro</span></div></div>
      <table class="tbl"><tr><th>Classe</th><th>Précision</th><th>Rappel</th><th>ROC-AUC</th><th>Effectif</th></tr>${[1, 2, 3, 4].map(k => pc[k] ? `<tr><td><span class="tag g${k}">${k} · ${GSEV[k - 1][0]}</span></td><td>${fr(pc[k].precision * 100, 0)} %</td><td>${fr(pc[k].recall * 100, 0)} %</td><td>${fr(pc[k].roc_auc, 2)}</td><td>${pc[k].support.toLocaleString("fr-FR")}</td></tr>` : "").join("")}</table>
      <p class="muted tiny">Le modèle reconnaît surtout la classe 2 (très majoritaire) et détecte peu les classes 1, 3 et 4 (rappels faibles) : privilégiez les probabilités à la seule classe affichée.${M.baselines_val_roc_auc ? " Référence (validation) : gradient boosting " + fr(M.baselines_val_roc_auc["Gradient boosting"], 2) + " de ROC-AUC contre " + fr(M.macro_roc_auc, 2) + " pour ce réseau." : ""}</p>`
      : '<p class="muted">Fichier de métriques absent (gravite_model/model_metrics.json).</p>';

    form.addEventListener("submit", e => { e.preventDefault(); run(); });
    form.addEventListener("input", run); form.addEventListener("change", run);
    $("p2Ex").onclick = e => { const b = e.target.closest("button"); if (!b) return; const x = ex[b.dataset.k]; GFIELDS.forEach(d => { if (x[d.n] != null) form.elements[d.n].value = String(x[d.n]).replace(".", ","); }); run(); };
    run();
  }

  // ============================================================ Prédiction 3 : durée d'ouverture d'une voie réversible
  let eng = null, lastT = 0, seen = 0, own = [7, 7], active = null, stack = [], done = [], series = [], lastS = -1e9;
  const scen = () => $("scenario").value, kind = r => /^urgence/i.test(r || "") ? "urgence" : "congestion", pos = v => Math.max(0, v);

  function state3() {                                                                                                     // état courant : voie ouverte suivie, sinon hypothèse
    const e = eng, L = e.cfg.LANES_PER_DIR, open = stack[stack.length - 1];
    if (open) {
      const elapsed = e.t - open.t0, f = engineFeatures(e, { sens: open.sens, rank: open.rank, voies: e.nOwned(open.sens), voiesOpp: e.nOwned(1 - open.sens), elapsed, delai: e.cooldownLeft(), reason: open.reason, scenario: scen() });
      return { open, f, elapsed, total: open.pred, rest: pos(predictDuree("restante", f)), sens: open.sens, reason: open.reason };
    }
    const sel = $("p3Sens").value, s = sel === "auto" ? (e.press[0] >= e.press[1] ? 0 : 1) : +sel, reason = $("p3Why").value;
    const f = engineFeatures(e, { sens: s, rank: 1, voies: e.nOwned(s) + 1, voiesOpp: e.nOwned(1 - s) - 1, elapsed: 0, delai: e.cfg.SAFETY_COOLDOWN, reason, scenario: scen() });
    return { open: null, f, elapsed: 0, total: pos(predictDuree("total", f)), rest: pos(predictDuree("restante", f)), sens: s, reason };
  }

  function track() {                                                                                                      // suit les ouvertures et échantillonne la prévision
    const e = APP.engine; if (!e) return; const L = e.cfg.LANES_PER_DIR;
    if (e !== eng || e.t < lastT - 1) { eng = e; stack = []; done = []; series = []; lastS = -1e9; seen = e.transfers; own = [e.nOwned(0), e.nOwned(1)]; active = null; }
    lastT = e.t;
    if (e.transfer.state !== "idle") active = { to: e.transfer.to, reason: e.transfer.reason };
    if (e.transfers > seen) {                                                                                             // un transfert vient d'être validé
      seen = e.transfers; const to = active ? active.to : (e.nOwned(0) > own[0] ? 0 : 1), from = 1 - to, extra = e.nOwned(to) - L;
      if (extra > 0) {
        const reason = kind(active && active.reason), f = engineFeatures(e, { sens: to, rank: extra, voies: e.nOwned(to), voiesOpp: e.nOwned(from), elapsed: 0, delai: e.cooldownLeft(), reason, scenario: scen() });
        stack.push({ sens: to, rank: extra, reason, t0: e.lastTransferT, pred: pos(predictDuree("total", f)) });
      } else if (own[from] > L) {
        for (let i = stack.length - 1; i >= 0; i--) if (stack[i].sens === from) { const o = stack.splice(i, 1)[0]; done.unshift({ ...o, real: e.t - o.t0 }); done.length = Math.min(done.length, 30); break; }
      }
      own = [e.nOwned(0), e.nOwned(1)];
    }
    if (!stack.length && e.nOwned(0) !== L) {                                                                             // page chargée alors qu'une voie était déjà prêtée
      const s = e.nOwned(0) > L ? 0 : 1, t0 = e.lastTransferT > -1e8 ? e.lastTransferT : e.t, reason = kind(active && active.reason);
      const f = engineFeatures(e, { sens: s, rank: e.nOwned(s) - L, voies: e.nOwned(s), voiesOpp: e.nOwned(1 - s), elapsed: e.t - t0, delai: e.cooldownLeft(), reason, scenario: scen() });
      stack.push({ sens: s, rank: e.nOwned(s) - L, reason, t0, pred: pos(predictDuree("total", f)), late: true });
    }
    if (e.t - lastS >= 3) { lastS = e.t; const S = state3(); series.push({ t: e.t, rest: S.rest, open: !!S.open, p0: e.press[0], p1: e.press[1] }); if (series.length > 80) series.shift(); }
  }

  const LV = { open: ["Ouvrir une voie", "ok"], keep: ["Maintenir l’ouverture", "ok"], watch: ["Surveiller le sens opposé", "mid"], close: ["Préparer la fermeture", "mid"],
               wait: ["Attendre", "mid"], skip: ["Ne pas ouvrir", "mid"], hold: ["Geler les voies", "hi"] };
  const rentab = (total, c) => { const r = total / (c.SAFETY_COOLDOWN + c.MOVE_SECONDS); return r >= 2 ? ["ok", "rentable"] : r >= 1 ? ["mid", "limite"] : ["hi", "non rentable"]; };

  function decide(S) {                                                                                                    // décision recommandée (règles lisibles)
    const e = eng, c = e.cfg, R = [], cd = e.cooldownLeft(), acc = e.dirs[0].accident || e.dirs[1].accident, amb = e.hasAmbulance(0) || e.hasAmbulance(1); let lv;
    if (acc || amb) { lv = "hold"; R.push(acc ? "Accident détecté : la gestion d’urgence prime, ne pas modifier les voies à la main." : "Ambulance en route : la voie lui est réservée."); }
    else if (S.open) {
      const po = e.press[1 - S.sens], ps = e.press[S.sens];
      if (S.rest <= 15) { lv = "close"; R.push("Fin d’ouverture prévue dans ≈ " + Math.round(S.rest) + " s : préparer le retour à l’équilibre."); }
      else if (po >= c.P_HIGH) { lv = "watch"; R.push("Pression du sens opposé " + r1(po) + " (seuil " + c.P_HIGH + ") : risque de demande inverse."); }
      else { lv = "keep"; R.push("Encore ≈ " + Math.round(S.rest) + " s prévues ; pression " + r1(ps) + " dans le sens bénéficiaire."); }
      if (e.nOwned(S.sens) - c.LANES_PER_DIR >= c.MAX_SHIFT) R.push("Limite atteinte : " + c.MAX_SHIFT + " voies prêtées au maximum.");
    } else {
      const gap = Math.abs(e.press[0] - e.press[1]), rt = rentab(S.total, c);
      if (cd > 0) { lv = "wait"; R.push("Délai de sécurité : aucun transfert avant " + Math.ceil(cd) + " s."); }
      else if (gap < c.P_MARGIN) { lv = "skip"; R.push("Écart de pression " + r1(gap) + " < " + c.P_MARGIN + " : les deux sens sont équilibrés."); }
      else if (rt[0] === "hi") { lv = "skip"; R.push("Ouverture trop courte (≈ " + Math.round(S.total) + " s) face aux " + (c.SAFETY_COOLDOWN + c.MOVE_SECONDS) + " s de délai et de déplacement."); }
      else { lv = "open"; R.push("Ouvrir vers " + NAME[S.sens] + " : durée prévue ≈ " + Math.round(S.total) + " s (" + rt[1] + "), écart de pression " + r1(gap) + "."); }
    }
    return { lv, R };
  }

  function options() {                                                                                                    // où ouvrir la prochaine voie ?
    const e = eng, c = e.cfg, L = c.LANES_PER_DIR;
    return [0, 1].map(s => {
      if (e.nOwned(s) < L) return { s, note: "retour vers l’équilibre (pas une ouverture)" };
      if (e.nOwned(1 - s) - 1 < c.MIN_LANES) return { s, note: "impossible : minimum de " + c.MIN_LANES + " voies pour " + NAME[1 - s] };
      if (e.nOwned(s) - L >= c.MAX_SHIFT) return { s, note: "limite de " + c.MAX_SHIFT + " voies prêtées atteinte" };
      const t = r => pos(predictDuree("total", engineFeatures(e, { sens: s, rank: e.nOwned(s) + 1 - L, voies: e.nOwned(s) + 1, voiesOpp: e.nOwned(1 - s) - 1, elapsed: 0, delai: c.SAFETY_COOLDOWN, reason: r, scenario: scen() })));
      return { s, cong: t("congestion"), urg: t("urgence") };
    });
  }

  function comboHTML(S, D) {                                                                                              // synthèse croisée Prédiction 1 × Prédiction 3
    const P = lastP1; if (!P) return '<p class="muted">Ouvrez d’abord la Prédiction 1 pour fixer la date et la météo.</p>';
    const h0 = Math.floor(eng.hour()), nx = Array.from({ length: 6 }, (_, i) => { const q = predictTrafic({ ...P.f, hour: (h0 + i) % 24 }); return { h: (h0 + i) % 24, c: clsOf(q), i: idxOf(q) }; });
    const now = nx[0], trend = nx[3].i - nx[0].i, bad = ["Fog", "Snow", "Thunderstorm"].includes(P.f.weather) || P.f.rain > 5, R = [];
    if (D.lv === "open" && now.c === "Élevé") R.push(["ok", "Forte charge attendue et ouverture rentable : la décision est cohérente."]);
    if (D.lv === "open" && now.c === "Faible") R.push(["mid", "Charge faible attendue à cette heure : reconsidérer l’ouverture."]);
    if (S.open && now.c === "Faible" && trend <= 0) R.push(["mid", "Charge faible et en baisse : fermeture possible dès la fin du délai de sécurité."]);
    if (S.open && trend >= 15) R.push(["hi", "Charge en hausse dans les 3 h simulées : garder la voie ouverte ou prévoir une réouverture."]);
    if (D.lv === "skip" && now.c === "Élevé") R.push(["mid", "Forte charge attendue mais ouverture peu rentable : surveiller, la pression peut encore monter."]);
    if (bad) R.push(["hi", "Météo défavorable : abaisser la limite de vitesse avant tout transfert de voie."]);
    if (!R.length) R.push(["ok", "Aucune contradiction entre les deux prévisions."]);
    return `<p class="muted tiny">Contexte (date et météo de la Prédiction 1) · heure de la simulation : ${hh(h0)}</p>
      <div class="nxt">${nx.map(x => `<div class="${CLS[x.c]}"><b>${hh(x.h)}</b><span>${x.c}</span><small>${x.i}</small></div>`).join("")}</div>` + R.map(r => `<div class="ri ${r[0]}"><span>${r[1]}</span></div>`).join("");
  }

  function chart3() {                                                                                                     // durée restante prévue + pression des deux sens
    const cv = $("p3Chart"), g = cv.getContext("2d"), W = cv.width, H = cv.height, cs = getComputedStyle(document.documentElement), col = n => cs.getPropertyValue(n).trim();
    g.clearRect(0, 0, W, H); g.font = "12px system-ui, sans-serif"; g.textBaseline = "middle";
    if (series.length < 2) { g.fillStyle = col("--muted"); g.fillText("En attente de données de simulation…", 20, 30); return; }
    const t0 = series[0].t, t1 = series[series.length - 1].t, X = t => 56 + (W - 76) * (t - t0) / Math.max(1, t1 - t0);
    const panel = (y0, h, title, lines, ymax, thr) => {
      g.strokeStyle = col("--border"); g.fillStyle = col("--muted"); g.lineWidth = 1; g.textAlign = "right";
      for (let k = 0; k <= 2; k++) { const y = y0 + h - h * k / 2; g.beginPath(); g.moveTo(56, y); g.lineTo(W - 20, y); g.stroke(); g.fillText(Math.round(ymax * k / 2), 48, y); }
      g.textAlign = "left"; g.fillText(title, 56, y0 - 8);
      if (thr != null) { g.setLineDash([5, 4]); g.strokeStyle = col("--danger"); const y = y0 + h - h * Math.min(1, thr / ymax); g.beginPath(); g.moveTo(56, y); g.lineTo(W - 20, y); g.stroke(); g.setLineDash([]); }
      for (const [key, color] of lines) { g.strokeStyle = color; g.lineWidth = 2.2; g.beginPath(); series.forEach((p, i) => { const x = X(p.t), y = y0 + h - h * Math.min(1, p[key] / ymax); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke(); }
    };
    let a = 0; series.forEach((p, i) => { if (p.open && !a) a = i + 1; if ((!p.open || i === series.length - 1) && a) { g.fillStyle = "rgba(47,111,237,.10)"; g.fillRect(X(series[a - 1].t), 24, X(p.t) - X(series[a - 1].t), H - 30); a = 0; } });   // bandes « voie ouverte »
    panel(34, 92, "Durée restante prévue (s)", [["rest", col("--accent")]], Math.max(60, Math.ceil(Math.max(...series.map(p => p.rest)) / 60) * 60));
    panel(158, 62, "Pression A→B (bleu) et B→A (orange) · seuil de congestion en pointillés", [["p0", "#2f6fed"], ["p1", "#e08a00"]], Math.max(6, Math.ceil(Math.max(...series.map(p => Math.max(p.p0, p.p1))))), eng.cfg.P_HIGH);
  }

  function mountP3() {
    const root = $("pred3Root"); root.className = "";
    root.innerHTML = `
    <div class="phead"><div><h2>Durée d’ouverture d’une voie réversible</h2><p class="muted">Deux MLP régularisés (L2 + Dropout) branchés sur la simulation en direct</p></div><span class="pill" id="p3Status">—</span></div>
    <div class="pgrid p3grid">
      <section class="card pad a-main"><div class="ringbox">
        <svg viewBox="0 0 160 160" class="ring" role="img" aria-label="Avancement de l’ouverture"><circle cx="80" cy="80" r="66" class="rbg"/><circle cx="80" cy="80" r="66" class="rfg" id="p3Ring" transform="rotate(-90 80 80)"/>
          <text x="80" y="76" text-anchor="middle" class="rnum" id="p3RingNum">—</text><text x="80" y="98" text-anchor="middle" class="rlbl" id="p3RingLbl">—</text></svg>
        <div class="kpis"><div><span>Durée totale prévue</span><b id="p3Total">—</b><small id="p3TotalH">—</small></div><div><span>Écoulé</span><b id="p3Elapsed">—</b><small id="p3ElapsedH">—</small></div><div><span>Restante prévue</span><b id="p3Rest">—</b><small id="p3RestH">—</small></div></div></div>
        <div class="fields inline"><label>Sens bénéficiaire (si aucune voie ouverte)<select id="p3Sens"><option value="auto">Automatique (sens le plus chargé)</option><option value="0">A→B</option><option value="1">B→A</option></select></label>
          <label>Ouverte par<select id="p3Why"><option value="congestion">Congestion</option><option value="urgence">Urgence</option></select></label></div>
        <p class="muted tiny" id="p3Note">—</p></section>
      <section class="card pad a-dec"><h3>Décision recommandée</h3><div class="decision" id="p3Dec">—</div><div id="p3Why2" class="reco"></div></section>
      <section class="card pad a-chart"><h3>Évolution dans le temps (simulation)</h3><canvas id="p3Chart" width="900" height="240"></canvas></section>
      <section class="card pad a-opts"><h3>Où ouvrir la prochaine voie ?</h3><div id="p3Opts"></div><p class="muted tiny">Durée totale prévue si l’on ouvre maintenant. Rentable = au moins 2 fois le délai de sécurité + déplacement.</p></section>
      <section class="card pad a-combo"><h3>Synthèse croisée · Prédiction 1 × Prédiction 3</h3><div id="p3Combo"></div></section>
      <section class="card pad a-hist"><div class="row"><h3>Prévu et réel (ouvertures terminées)</h3><button class="btn sm" id="p3Csv">Exporter en CSV</button></div><div id="p3Stats" class="stats"></div><div id="p3Table"></div></section>
    </div>
    <details class="card pad"><summary>Entrées envoyées au modèle</summary><pre id="p3Vec" class="vec"></pre></details>`;
    $("p3Csv").onclick = () => download("ouvertures_prevu_reel.csv", "sens;rang;cause;prevu_s;reel_s;ecart_s\n" + done.map(d => [NAME[d.sens], d.rank, d.reason, Math.round(d.pred), Math.round(d.real), Math.round(d.real - d.pred)].join(";")).join("\n"));
  }

  function render3() {
    const e = eng; if (!e) return; const S = state3(), D = decide(S), C = 2 * Math.PI * 66, open = S.open;
    $("p3Status").textContent = open ? "Voie ouverte · " + NAME[open.sens] + " (+" + (e.nOwned(open.sens) - e.cfg.LANES_PER_DIR) + ")" : "Hypothèse · ouvrir une voie à " + NAME[S.sens]; $("p3Status").className = "pill" + (open ? " live" : "");
    $("p3Note").textContent = open ? "Ouverte par " + open.reason + (open.late ? " · suivi démarré en cours d’ouverture" : "") + ". La prévision restante est recalculée avec l’état réel de la route."
      : "Aucune voie réversible ouverte : prévision si l’on ouvrait une voie maintenant (cause : " + S.reason + ").";
    $("p3Total").textContent = Math.round(S.total) + " s"; $("p3TotalH").textContent = hm(S.total);
    $("p3Elapsed").textContent = Math.round(S.elapsed) + " s"; $("p3ElapsedH").textContent = open ? "depuis l’ouverture" : "aucune ouverture en cours";
    $("p3Rest").textContent = Math.round(S.rest) + " s"; $("p3RestH").textContent = hm(S.rest);
    const frac = open ? S.elapsed / Math.max(1, S.elapsed + S.rest) : 0;
    $("p3Ring").setAttribute("stroke-dasharray", C); $("p3Ring").setAttribute("stroke-dashoffset", C * (1 - frac));
    $("p3RingNum").textContent = Math.round(open ? S.rest : S.total); $("p3RingLbl").textContent = open ? "s restantes" : "s prévues";
    const lv = LV[D.lv]; $("p3Dec").textContent = lv[0]; $("p3Dec").className = "decision " + lv[1];
    setHTML("p3Why2", D.R.map(r => `<div class="ri ${lv[1]}"><span>${r}</span></div>`).join(""));
    setHTML("p3Opts", `<table class="tbl"><tr><th>Sens</th><th>Pression</th><th>Congestion</th><th>Urgence</th></tr>` + options().map(o => `<tr><td><b>${NAME[o.s]}</b></td><td>${r1(e.press[o.s])}</td>` +
      (o.note ? `<td colspan="2" class="muted">${o.note}</td>` : [o.cong, o.urg].map(v => { const r = rentab(v, e.cfg); return `<td>${Math.round(v)} s <span class="tag ${r[0]}">${r[1]}</span></td>`; }).join("")) + "</tr>").join("") + "</table>");
    setHTML("p3Combo", comboHTML(S, D));
    const n = done.length, err = done.map(d => Math.abs(d.real - d.pred)), bias = mean(done.map(d => d.real - d.pred));
    setHTML("p3Stats", `<div><b>${n}</b><span>ouvertures terminées</span></div><div><b>${n ? Math.round(mean(done.map(d => d.real))) + " s" : "—"}</b><span>durée réelle moyenne</span></div><div><b>${n ? Math.round(mean(err)) + " s" : "—"}</b><span>erreur moyenne</span></div><div><b>${n ? (bias >= 0 ? "+" : "") + Math.round(bias) + " s" : "—"}</b><span>${n ? (bias >= 0 ? "sous-estime" : "sur-estime") : "biais"}</span></div>`);
    setHTML("p3Table", done.length ? `<table class="tbl"><tr><th>Sens</th><th>Rang</th><th>Cause</th><th>Prévu</th><th>Réel</th><th>Écart</th></tr>` +
      done.slice(0, 8).map(d => `<tr><td>${NAME[d.sens]}</td><td>${d.rank}</td><td>${d.reason}</td><td>${Math.round(d.pred)} s</td><td>${Math.round(d.real)} s</td><td>${(d.real - d.pred >= 0 ? "+" : "") + Math.round(d.real - d.pred)} s</td></tr>`).join("") + "</table>" : '<p class="muted">Aucune ouverture terminée pour l’instant.</p>');
    chart3();
    if ($("p3Vec").parentNode.open) $("p3Vec").textContent = Object.entries(S.f).map(([k, v]) => k.padEnd(30) + (typeof v === "number" ? r1(v * 1000) / 1000 : v)).join("\n");
  }

  mountP1(); mountP2(); mountP3();
  setInterval(() => { if (!window.APP) return; track(); if ($("pred3Root").offsetParent !== null) render3(); }, 500);
})();
