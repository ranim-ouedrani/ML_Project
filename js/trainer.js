/* ============================================================================
   trainer.js — entraînement du DQN et comparaison des modes.
   Ces fonctions tournent dans un Web Worker (voir aiclient.js) ou, à défaut, sur le
   fil principal. Elles n’utilisent ni le DOM ni fetch.
   ========================================================================== */

const aiYield = () => new Promise(r => setTimeout(r, 0));          // laisse passer les messages (« Arrêter »)
function aiScenarios() { return typeof window !== "undefined" ? window.SCENARIOS : self.SCENARIOS; }

/** Scénario aléatoire d’entraînement : pointes de hauteur, de durée et de sens favorisé tirés au hasard. */
function randomScenario(rng, start, hh) {
  const base = 1800 + 2600 * rng(), AB = [], BA = [];
  for (let h = 0; h < 24; h++) { AB.push(base * (0.7 + 0.6 * rng())); BA.push(base * (0.7 + 0.6 * rng())); }
  const nPeaks = 1 + (rng() < 0.5 ? 1 : 0);
  for (let k = 0; k < nPeaks; k++) {
    const fav = rng() < 0.5 ? AB : BA, oth = fav === AB ? BA : AB;
    const h0 = start + 1 + Math.floor(rng() * Math.max(1, hh - 4)), dur = 2 + Math.floor(rng() * 2), H = 10500 + 4500 * rng();
    for (let h = h0; h < h0 + dur && h < 24; h++) { fav[h] = H; oth[h] = Math.min(oth[h], base * 0.6); }
  }
  return { nom: "aléatoire", demande: { AB, BA } };
}

/** Un épisode d’entraînement. o = { demo, eps, seed, learn }. Renvoie les statistiques de l’épisode. */
function aiEpisode(cfg, agent, o) {
  const rng = mulberry32(o.seed * 7919 + 1), hh = cfg.TRAIN_HORIZON / 60;
  const start = Math.floor(rng() * Math.max(1, 24 - hh - 1));
  const e = new Engine(cfg, randomScenario(rng, start, hh), o.seed); e.jump(start * 60);
  const rule = new RuleController(cfg); let pSum = 0, pN = 0;
  e.onSample = () => { rule.update(e); pSum += (e.press[0] + e.press[1]) / 2; pN++; };
  const tEnd = e.t + cfg.TRAIN_HORIZON; let nextDec = e.t + cfg.DECISION_EVERY, prev = null, reward = 0, coh = 0, incoh = 0;

  const decide = final => {
    const s2 = dqnState(e), m2 = dqnMask(e), lvl = congestionLevel(e);
    if (prev) {                                              // récompense = −0,5·niveau + 1,0·amélioration − 0,3·transfert
      const r = -cfg.LEVEL_W * lvl + cfg.DIFF_W * (prev.lvl - lvl) - cfg.CHANGE_PENALTY * prev.transfer;
      agent.remember(prev.s, prev.a, r, s2, m2, final, prev.m1, prev.demo); reward += r;
      if (o.learn && !final) for (let u = 0; u < cfg.UPDATES_PER_DECISION; u++) agent.learn();
    }
    if (final) return;
    let a, demoFlag = false;
    if (o.demo) {                                            // démonstration : la règle joue (un peu d’aléatoire)
      if (rng() < cfg.EPS_DEMO) { const v = [0, 1, 2].filter(j => m2[j]); a = v[Math.floor(rng() * v.length)]; }
      else { const d = rule.decide(e, false); a = d ? d.to + 1 : 0; demoFlag = true; }
    } else a = agent.act(s2, m2, o.eps);
    let transfer = 0;
    if (a > 0 && m2[a]) {
      const to = a - 1, ok = e.press[to] >= e.press[1 - to];  // cohérent = voie donnée au sens le plus chargé
      if (e.requestGive(to, false, o.demo ? "Démonstration" : "Agent DQN").ok) { transfer = 1; if (ok) coh++; else incoh++; if (o.demo) rule.applied(); }
    }
    prev = { s: s2, a, m1: m2, demo: demoFlag, lvl, transfer };
  };

  while (e.t < tEnd) { e.step(); if (e.t >= nextDec) { nextDec += cfg.DECISION_EVERY; decide(false); } }
  decide(true);
  return { reward, press: pN ? pSum / pN : 0, transfers: e.transfers, coh: coh + incoh ? Math.round(100 * coh / (coh + incoh)) : null, cohN: coh + incoh, cohOk: coh };
}

/** Entraînement : épisodes de démonstration (un tiers), pré-entraînement, puis exploration décroissante. */
async function aiTrain(msg, post, S) {
  const cfg = CONFIG, N = msg.episodes, agent = new DQNAgent(cfg, msg.seed);
  if (msg.model) agent.load(msg.model);
  S.stop = false;
  const nDemo = msg.model ? 0 : Math.floor(N / 3), rest = Math.max(1, N - nDemo), decay = Math.max(1, Math.floor(rest * 0.7));
  const start = nDemo > 0 || msg.model ? cfg.EPS_AFTER_DEMO : 1.0;
  for (let ep = 0; ep < N; ep++) {
    if (S.stop) { post({ type: "stopped", ep }); return; }
    const demo = ep < nDemo, eps = demo ? cfg.EPS_DEMO : Math.max(cfg.EPS_END, start - (start - cfg.EPS_END) * (ep - nDemo) / decay);
    const r = aiEpisode(cfg, agent, { demo, eps, seed: msg.seed * 1000 + ep, learn: true });
    if (demo && ep === nDemo - 1) {                          // fin des démonstrations : pré-entraînement
      post({ type: "pretrain", steps: cfg.PRETRAIN_STEPS });
      for (let i = 0; i < cfg.PRETRAIN_STEPS; i++) agent.learn();
    }
    post(Object.assign({ type: "episode", ep: ep + 1, total: N, demo, eps, nDemo }, r));
    post({ type: "model", model: agent.save() });
    await aiYield();
  }
  post({ type: "done" });
}

/** Comparaison : la même journée (même scénario, même graine) avec les trois modes. */
async function aiCompare(msg, post, S) {
  const cfg = CONFIG, scen = aiScenarios()[msg.scenario], results = [], steps = Math.round(1440 / cfg.DT);
  S.stop = false;
  for (const mode of ["fixe", "regle", "dqn"]) {
    post({ type: "compare-progress", mode });
    if (mode === "dqn" && !msg.model) { results.push({ mode, error: "aucun modèle entraîné ou chargé" }); continue; }
    const e = new Engine(cfg, scen, msg.seed), sup = new Supervisor(e, cfg);
    sup.setMode(mode);
    if (mode === "dqn") { const ag = new DQNAgent(cfg, 0); ag.load(msg.model); sup.agent = ag; }
    for (let i = 0; i < steps; i++) { e.step(); if (i % 2500 === 0) await aiYield(); if (S.stop) { post({ type: "stopped" }); return; } }
    const n = e.dirs[0].entered + e.dirs[1].entered, w = e.dirs[0].waitSum + e.dirs[1].waitSum;
    results.push({ mode, avgWait: n ? w / n : 0, avgSpeed: e.spN ? e.spSum / e.spN : 0, transfers: e.transfers,
                   maxQueue: [e.maxWaiting[0], e.maxWaiting[1]] });
  }
  post({ type: "compare-result", results });
}

/** Point d’entrée des messages (Worker ou fil principal). */
function aiHandle(msg, post, S) {
  try {
    if (msg.cmd === "stop") S.stop = true;
    else if (msg.cmd === "train") aiTrain(msg, post, S).catch(err => post({ type: "error", text: String(err) }));
    else if (msg.cmd === "compare") aiCompare(msg, post, S).catch(err => post({ type: "error", text: String(err) }));
  } catch (err) { post({ type: "error", text: String(err) }); }
}
