/* ============================================================================
   aiclient.js — lance l’entraînement dans un Web Worker.
   Les navigateurs interdisent de créer un Worker à partir d’un fichier local ; on construit donc
   le code du Worker à partir des fonctions déjà chargées (Blob). Si cela échoue, repli automatique
   sur le fil principal (la page reste utilisable : l’entraînement est découpé en épisodes).
   ========================================================================== */
class AIClient {
  constructor(onMessage) {
    this.onMessage = onMessage; this.worker = null; this.S = { stop: false }; this.last = null; this.local = false;
    try {
      const url = URL.createObjectURL(new Blob([AIClient.source()], { type: "text/javascript" }));
      this.worker = new Worker(url);
      this.worker.onmessage = e => onMessage(e.data);
      this.worker.onerror = ev => { ev.preventDefault && ev.preventDefault(); this._fallback(); };
    } catch (err) { this._fallback(); }
  }

  static source() {
    const fns = [mulberry32, idm, fmtClock, gauss, Engine, MLP, ReplayBuffer, DQNAgent, dqnState, dqnMask, congestionLevel,
                 RuleController, Supervisor, randomScenario, aiScenarios, aiYield, aiEpisode, aiTrain, aiCompare, aiHandle];
    return "const CONFIG=" + JSON.stringify(CONFIG) + ";\nself.SCENARIOS=" + JSON.stringify(window.SCENARIOS) + ";\n" +
      fns.map(f => f.toString()).join("\n") +
      "\nconst S={stop:false};\nself.onmessage=e=>aiHandle(e.data,m=>self.postMessage(m),S);";
  }

  _fallback() {
    if (this.local) return;
    this.local = true; this.worker = null;
    this.onMessage({ type: "info", text: "Web Worker indisponible : entraînement sur le fil principal." });
    if (this.last) this.send(this.last);
  }

  send(msg) {
    this.last = msg.cmd === "stop" ? this.last : msg;
    if (this.worker) this.worker.postMessage(msg);
    else aiHandle(msg, m => this.onMessage(m), this.S);
  }
}
