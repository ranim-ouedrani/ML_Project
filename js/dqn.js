/* ============================================================================
   dqn.js — agent DQN en JavaScript pur (port fidèle de dqn_agent.py) :
   réseau de neurones 15 → 64 → 64 → 3 (ReLU), rétropropagation, optimiseur Adam,
   mémoire de rejeu, réseau cible, Double DQN, masque d’actions interdites,
   perte « à grande marge » sur les démonstrations (principe de DQfD).
   ========================================================================== */

function gauss(rng) { return Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng()); }

class MLP {
  constructor(sizes, rng) {
    this.sizes = sizes.slice(); const n = sizes.length - 1;
    this.W = []; this.b = []; this.mW = []; this.vW = []; this.mb = []; this.vb = [];
    for (let k = 0; k < n; k++) {
      const i = sizes[k], o = sizes[k + 1], w = new Float64Array(i * o), s = Math.sqrt(2 / i);
      for (let j = 0; j < w.length; j++) w[j] = gauss(rng) * s;          // initialisation de He
      this.W.push(w); this.b.push(new Float64Array(o));
      this.mW.push(new Float64Array(i * o)); this.vW.push(new Float64Array(i * o));
      this.mb.push(new Float64Array(o)); this.vb.push(new Float64Array(o));
    }
    this.t = 0; this._acts = []; this._zs = [];
  }

  /** Propagation avant sur un mini-lot x (B × entrée, à plat). `keep` mémorise les activations. */
  forward(x, B, keep) {
    const acts = [x], zs = [], L = this.W.length; let a = x;
    for (let k = 0; k < L; k++) {
      const I = this.sizes[k], O = this.sizes[k + 1], W = this.W[k], b = this.b[k], z = new Float64Array(B * O);
      for (let r = 0; r < B; r++) {
        const zr = r * O, ar = r * I;
        for (let j = 0; j < O; j++) z[zr + j] = b[j];
        for (let i = 0; i < I; i++) {
          const ai = a[ar + i]; if (ai === 0) continue;
          const wi = i * O; for (let j = 0; j < O; j++) z[zr + j] += ai * W[wi + j];
        }
      }
      zs.push(z);
      if (k < L - 1) { a = new Float64Array(z.length); for (let j = 0; j < z.length; j++) a[j] = z[j] > 0 ? z[j] : 0; } else a = z;
      acts.push(a);
    }
    if (keep) { this._acts = acts; this._zs = zs; }
    return a;
  }

  /** Rétropropagation à partir de dL/dsortie, puis mise à jour Adam (avec écrêtage du gradient). */
  backwardStep(g, B, lr, clip = 5, b1 = 0.9, b2 = 0.999, eps = 1e-8) {
    const L = this.W.length, gW = new Array(L), gb = new Array(L);
    for (let k = L - 1; k >= 0; k--) {
      const I = this.sizes[k], O = this.sizes[k + 1], ap = this._acts[k], W = this.W[k];
      const gw = new Float64Array(I * O), gbk = new Float64Array(O);
      for (let r = 0; r < B; r++) {
        for (let j = 0; j < O; j++) gbk[j] += g[r * O + j];
        for (let i = 0; i < I; i++) {
          const ai = ap[r * I + i]; if (ai === 0) continue;
          for (let j = 0; j < O; j++) gw[i * O + j] += ai * g[r * O + j];
        }
      }
      gW[k] = gw; gb[k] = gbk;
      if (k > 0) {
        const gn = new Float64Array(B * I), z = this._zs[k - 1];
        for (let r = 0; r < B; r++) for (let j = 0; j < O; j++) {
          const gj = g[r * O + j]; if (gj === 0) continue;
          for (let i = 0; i < I; i++) gn[r * I + i] += gj * W[i * O + j];
        }
        for (let q = 0; q < gn.length; q++) if (!(z[q] > 0)) gn[q] = 0;
        g = gn;
      }
    }
    let nrm = 0; for (let k = 0; k < L; k++) { for (const x of gW[k]) nrm += x * x; for (const x of gb[k]) nrm += x * x; }
    nrm = Math.sqrt(nrm); const scale = nrm > clip ? clip / nrm : 1;
    this.t++; const c1 = 1 - Math.pow(b1, this.t), c2 = 1 - Math.pow(b2, this.t);
    for (let k = 0; k < L; k++) {
      for (const [p, gr, m, v] of [[this.W[k], gW[k], this.mW[k], this.vW[k]], [this.b[k], gb[k], this.mb[k], this.vb[k]]]) {
        for (let q = 0; q < p.length; q++) {
          const gk = gr[q] * scale;
          m[q] = b1 * m[q] + (1 - b1) * gk; v[q] = b2 * v[q] + (1 - b2) * gk * gk;
          p[q] -= lr * (m[q] / c1) / (Math.sqrt(v[q] / c2) + eps);
        }
      }
    }
  }

  copyFrom(o) { this.W = o.W.map(w => w.slice()); this.b = o.b.map(b => b.slice()); }
}

class ReplayBuffer {
  constructor(cap, nS, nA) {
    this.cap = cap; this.nS = nS; this.nA = nA; this.n = 0; this.i = 0;
    this.s = new Float64Array(cap * nS); this.s2 = new Float64Array(cap * nS);
    this.a = new Int32Array(cap); this.r = new Float64Array(cap); this.d = new Float64Array(cap);
    this.m1 = new Uint8Array(cap * nA); this.m2 = new Uint8Array(cap * nA); this.demo = new Uint8Array(cap);
  }
  add(s, a, r, s2, m2, done, m1, demo) {
    const i = this.i, S = this.nS, A = this.nA;
    this.s.set(s, i * S); this.s2.set(s2, i * S); this.a[i] = a; this.r[i] = r; this.d[i] = done ? 1 : 0;
    for (let j = 0; j < A; j++) { this.m2[i * A + j] = m2[j] ? 1 : 0; this.m1[i * A + j] = m1 ? (m1[j] ? 1 : 0) : 1; }
    this.demo[i] = demo ? 1 : 0;
    this.i = (i + 1) % this.cap; this.n = Math.min(this.n + 1, this.cap);
  }
}

class DQNAgent {
  constructor(cfg, seed = 0) {
    this.cfg = cfg; this.nS = cfg.N_STATE; this.nA = cfg.N_ACTIONS;
    this.rng = mulberry32(seed + 12345);
    const sizes = [this.nS, ...cfg.HIDDEN, this.nA];
    this.q = new MLP(sizes, this.rng); this.target = new MLP(sizes, this.rng); this.target.copyFrom(this.q);
    this.buffer = new ReplayBuffer(cfg.BUFFER, this.nS, this.nA); this.learnSteps = 0;
  }

  qValues(s) { return this.q.forward(Float64Array.from(s), 1); }

  /** Choisit une action parmi les actions autorisées (mask[a] = true) ; epsilon-greedy. */
  act(s, mask, eps = 0) {
    const valid = []; for (let a = 0; a < this.nA; a++) if (mask[a]) valid.push(a);
    if (!valid.length) return 0;
    if (this.rng() < eps) return valid[Math.floor(this.rng() * valid.length)];
    const q = this.qValues(s); let best = valid[0];
    for (const a of valid) if (q[a] > q[best]) best = a;
    return best;
  }

  remember(s, a, r, s2, m2, done, m1, demo) { this.buffer.add(s, a, r, s2, m2, done, m1, demo); }

  /** Une étape de descente de gradient sur un mini-lot. Renvoie la perte de Huber (ou null). */
  learn() {
    const c = this.cfg, buf = this.buffer, B = c.BATCH, S = this.nS, A = this.nA;
    if (buf.n < Math.max(B, 100)) return null;
    const s = new Float64Array(B * S), s2 = new Float64Array(B * S), a = new Int32Array(B), r = new Float64Array(B),
          d = new Float64Array(B), m1 = new Uint8Array(B * A), m2 = new Uint8Array(B * A), demo = new Uint8Array(B);
    for (let k = 0; k < B; k++) {
      const i = Math.floor(this.rng() * buf.n);
      s.set(buf.s.subarray(i * S, (i + 1) * S), k * S); s2.set(buf.s2.subarray(i * S, (i + 1) * S), k * S);
      a[k] = buf.a[i]; r[k] = buf.r[i]; d[k] = buf.d[i]; demo[k] = buf.demo[i];
      for (let j = 0; j < A; j++) { m1[k * A + j] = buf.m1[i * A + j]; m2[k * A + j] = buf.m2[i * A + j]; }
    }
    const qt = this.target.forward(s2, B), qo = c.DOUBLE === false ? null : this.q.forward(s2, B), y = new Float64Array(B);
    for (let k = 0; k < B; k++) {
      let best = -1, bv = -Infinity;
      const src = qo || qt;                                        // Double DQN : a' choisi par Q, évalué par la cible
      for (let j = 0; j < A; j++) if (m2[k * A + j] && src[k * A + j] > bv) { bv = src[k * A + j]; best = j; }
      y[k] = r[k] + c.GAMMA * (1 - d[k]) * (best >= 0 ? qt[k * A + best] : 0);
    }
    const q = this.q.forward(s, B, true), grad = new Float64Array(B * A); let loss = 0;
    for (let k = 0; k < B; k++) {
      const td = q[k * A + a[k]] - y[k];
      grad[k * A + a[k]] = Math.max(-1, Math.min(1, td)) / B;      // gradient de la perte de Huber
      loss += Math.abs(td) <= 1 ? 0.5 * td * td : Math.abs(td) - 0.5;
      if (c.MARGIN > 0 && demo[k]) {                               // perte à grande marge (démonstrations)
        let bs = -1, bv = -Infinity;
        for (let j = 0; j < A; j++) {
          if (!m1[k * A + j]) continue;
          const v = q[k * A + j] + (j !== a[k] ? c.MARGIN : 0);
          if (v > bv) { bv = v; bs = j; }
        }
        if (bs >= 0 && bs !== a[k]) { grad[k * A + bs] += c.MARGIN_WEIGHT / B; grad[k * A + a[k]] -= c.MARGIN_WEIGHT / B; }
      }
    }
    this.q.backwardStep(grad, B, c.LR);
    this.learnSteps++;
    if (this.learnSteps % c.TARGET_EVERY === 0) this.target.copyFrom(this.q);
    return loss / B;
  }

  /** Modèle sérialisable (JSON). */
  save() { return { format: "dqn-route-intelligente", sizes: this.q.sizes, W: this.q.W.map(w => Array.from(w)), b: this.q.b.map(b => Array.from(b)) }; }
  load(m) {
    if (!m || !m.sizes || JSON.stringify(m.sizes) !== JSON.stringify(this.q.sizes))
      throw new Error("Modèle incompatible : " + (m && m.sizes) + " au lieu de " + this.q.sizes);
    this.q.W = m.W.map(w => Float64Array.from(w)); this.q.b = m.b.map(b => Float64Array.from(b)); this.target.copyFrom(this.q);
  }
}

/* ---- Interface agent ↔ simulation : état (15 valeurs), masque d’actions, niveau de congestion ---- */

/** Vecteur d’état normalisé : séparateur, délai de sécurité, 5 mesures par sens, déséquilibre, 2 pressions. */
function dqnState(e) {
  const c = e.cfg, s = [e.sepPos / c.LANES_PER_DIR, e.cooldownLeft() / c.SAFETY_COOLDOWN];
  for (let d = 0; d < 2; d++) {
    const m = e.metrics(d), n = Math.max(1, m.open);
    s.push(m.lanes / c.LANES_PER_DIR, Math.min(2, m.density / 50), Math.min(2, m.stopped / n / 10),
           Math.min(2, m.waiting / n / 20), Math.min(2, m.avgSpeed / 120));
  }
  s.push(Math.max(-1, Math.min(1, (e.press[0] - e.press[1]) / 10)), Math.min(2, e.press[0] / 10), Math.min(2, e.press[1] / 10));
  return s;
}

/** Masque des actions autorisées : 0 = ne rien changer, 1 = voie à A→B, 2 = voie à B→A. */
function dqnMask(e) {
  const ok = e.transfer.state === "idle" && e.cooldownLeft() <= 0;
  return [true, ok && e.canGive(0), ok && e.canGive(1)];
}

/** Niveau de congestion normalisé (pressions lissées des deux sens). */
function congestionLevel(e) { return (e.press[0] + e.press[1]) / e.cfg.REWARD_SCALE; }
