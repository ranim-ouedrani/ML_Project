/* ============================================================================
   render3d.js — vue 3D de la route (projection en perspective sur canvas 2D, sans bibliothèque).
   Lit l'état du moteur sans le modifier. Repère : u = le long de la route (0..RW), w = en travers
   (0 = côté éloigné, B→A ; RD = côté proche, A→B), z = hauteur.
   ========================================================================== */
const Render3D = (() => {
  const W = 1280, H = 640, RW = 1140, LH = 22, NS = 15, RD = NS * LH;
  const F = 700, HC = 1000, HZ = -420, CU = RW / 2;
  const sc = w => F / (F + RD - w);
  const P = (u, w, z = 0) => { const s = sc(w); return [W / 2 + (u - CU) * s, HZ + HC * s - z * s]; };
  const hex = h => [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16));
  const mix = (a, b, t) => { const A = hex(a), B = hex(b); return "rgb(" + A.map((x, i) => Math.round(x + (B[i] - x) * t)).join(",") + ")"; };
  const shade = (h, f) => "rgb(" + hex(h).map(x => Math.max(0, Math.min(255, Math.round(x * f)))).join(",") + ")";
  let g, night = 0, blink = false;

  function poly(pts, fill) { g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.closePath(); g.fillStyle = fill; g.fill(); }
  function rr(x, y, w, h, r) { g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h); }

  /** Boîte : bout visible, face avant (côté spectateur) et dessus. `top` = couleur du dessus (par défaut celle de la boîte). */
  function box(u0, w0, u1, w1, z0, z1, col, top) {
    const end = u1 < CU ? u1 : u0 > CU ? u0 : null;
    if (end !== null) poly([P(end, w0, z0), P(end, w1, z0), P(end, w1, z1), P(end, w0, z1)], shade(col, .68));
    poly([P(u0, w1, z0), P(u1, w1, z0), P(u1, w1, z1), P(u0, w1, z1)], shade(col, .86));
    poly([P(u0, w0, z1), P(u1, w0, z1), P(u0 === u1 ? u0 : u1, w1, z1), P(u0, w1, z1)], shade(top || col, 1.12));
  }

  function scene(eng) {
    const hr = eng.hour(); night = hr < 6 || hr >= 21 ? 1 : hr < 7 ? 7 - hr : hr >= 20 ? hr - 20 : 0;
    const sky = g.createLinearGradient(0, 0, 0, 260);
    sky.addColorStop(0, mix("#5b9bd5", "#050a1a", night)); sky.addColorStop(1, mix("#cfe6f5", "#1c2b4f", night));
    g.fillStyle = sky; g.fillRect(0, 0, W, H);
    g.fillStyle = night > .5 ? "#e8edf7" : "#fff3b0"; g.beginPath(); g.arc(640, 120, 24, 0, 7); g.fill();       // soleil / lune
    g.fillStyle = mix("#8fbf8a", "#10221a", night); g.beginPath(); g.moveTo(0, 260);
    for (let x = 0; x <= W; x += 40) g.lineTo(x, 215 + Math.sin(x * .011) * 14 + Math.sin(x * .029) * 8);
    g.lineTo(W, 260); g.closePath(); g.fill();                                                                    // collines
    const gr = g.createLinearGradient(0, 240, 0, H); gr.addColorStop(0, mix("#86b874", "#142619", night)); gr.addColorStop(1, mix("#5f9a52", "#0e1c14", night));
    g.fillStyle = gr; g.fillRect(0, 245, W, H - 245);
    poly([P(-20, -14), P(RW + 20, -14), P(RW + 20, RD + 14), P(-20, RD + 14)], mix("#6b7280", "#2d333d", night));  // dalle + accotements
    poly([P(-20, RD + 14), P(RW + 20, RD + 14), P(RW + 20, RD + 14, -12), P(-20, RD + 14, -12)], "#262b33");      // tranche
    poly([P(0, 0), P(RW, 0), P(RW, RD), P(0, RD)], mix("#4a515d", "#272c35", night));
    g.strokeStyle = "rgba(255,255,255,.5)";
    for (let b = 1; b < NS; b++) {                                                                                // lignes de voie
      if (b >= eng.sepVis - 1e-6 && b <= eng.sepVis + 1 + 1e-6) continue;
      const w = (NS - b) * LH; g.lineWidth = Math.max(1, 1.5 * sc(w)); g.beginPath();
      for (let u = 0; u < RW; u += 28) { const a = P(u, w), c = P(u + 14, w); g.moveTo(a[0], a[1]); g.lineTo(c[0], c[1]); }
      g.stroke();
    }
    g.strokeStyle = "#fff"; g.lineWidth = 2;
    for (const w of [0, RD]) { const a = P(0, w), c = P(RW, w); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(c[0], c[1]); g.stroke(); }
    box(-20, -18, RW + 20, -14, 0, 8, "#b8bec9");                                                                  // glissière éloignée
  }

  function vehicle(eng, v, d) {
    const L = eng.cfg.ROAD_LENGTH, sx = RW / L, slot = d === 0 ? v.lat : NS - 1 - v.lat, hh = Math.min(LH - 8, v.w * 4.2);
    const w0 = (NS - 1 - slot) * LH + (LH - hh) / 2, w1 = w0 + hh, len = v.len * sx, u0 = d === 0 ? (v.x - v.len) * sx : (L - v.x) * sx, u1 = u0 + len;
    const c = v.crashed ? (blink ? "#e5484d" : "#ffffff") : v.color;
    if (night > 0 && !v.crashed) poly([P(d === 0 ? u1 : u0 - 30, w0 + 1), P(d === 0 ? u1 + 30 : u0, w0 + 1), P(d === 0 ? u1 + 30 : u0, w1 - 1), P(d === 0 ? u1 : u0 - 30, w1 - 1)], "rgba(255,240,170," + (.2 * night) + ")");
    poly([P(u0 + 3, w0 + 2), P(u1 + 3, w0 + 2), P(u1 + 3, w1 + 2), P(u0 + 3, w1 + 2)], "rgba(0,0,0,.28)");        // ombre
    if (v.type === "truck") {
      const cab = Math.min(len * .28, 9), cu0 = d === 0 ? u1 - cab : u0, cu1 = d === 0 ? u1 : u0 + cab;
      box(d === 0 ? u0 : cu1, w0, d === 0 ? cu0 : u1, w1, 0, 12, "#e4e7ec");                                     // remorque
      box(cu0, w0, cu1, w1, 0, 10, c);                                                                          // cabine
    } else if (v.type === "ambulance") {
      box(u0, w0, u1, w1, 0, 8, "#ffffff");
      const a = P(u0 + len / 2, (w0 + w1) / 2, 9), r = 10 * sc(w1);
      g.fillStyle = blink ? "rgba(47,111,237,.4)" : "rgba(229,72,77,.4)"; g.beginPath(); g.arc(a[0], a[1], r, 0, 7); g.fill();
      box(u0 + len * .4, w0 + 1, u0 + len * .6, w1 - 1, 8, 10, blink ? "#2f6fed" : "#e5484d");                   // gyrophare
    } else {
      box(u0, w0, u1, w1, 0, 4, c);
      box(u0 + len * .22, w0 + 1, u1 - len * .22, w1 - 1, 4, 7.5, "#1b2433", c);                                 // habitacle vitré
    }
  }

  function signal(x, y, r, kind, d) {
    g.fillStyle = "#0b0f16"; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    if (kind === "open") { const s = d === 0 ? 1 : -1; g.fillStyle = "#2ecc71"; g.beginPath(); g.moveTo(x + r * .6 * s, y); g.lineTo(x - r * .4 * s, y - r * .5); g.lineTo(x - r * .4 * s, y + r * .5); g.fill(); }
    else if (kind === "closed") { g.strokeStyle = "#ff5a5f"; g.lineWidth = r * .3; g.beginPath(); g.moveTo(x - r * .5, y - r * .5); g.lineTo(x + r * .5, y + r * .5); g.moveTo(x + r * .5, y - r * .5); g.lineTo(x - r * .5, y + r * .5); g.stroke(); }
    else { g.fillStyle = "#f5a623"; g.font = "800 " + Math.round(r * 1.4) + "px system-ui"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("!", x, y + 1); }
  }

  function gantry(eng, u) {                                                                                       // portique + signaux de voie
    box(u - 3, -20, u + 3, -13, 0, 85, "#9aa3b2"); box(u - 3, RD + 13, u + 3, RD + 20, 0, 85, "#9aa3b2");
    box(u - 3, -20, u + 3, RD + 20, 82, 87, "#b4bcc9");
    for (let s = 0; s < NS; s++) {
      if (s === eng.sepPos) continue;
      const d = s < eng.sepPos ? 0 : 1, k = d === 0 ? s : NS - 1 - s, D = eng.dirs[d], w = (NS - 1 - s) * LH + LH / 2, p = P(u, w, 76);
      signal(p[0], p[1], 7 * sc(w), k >= D.nOpen ? "closed" : D.accident && D.accident.lane === k ? "warn" : "open", d);
    }
  }

  function panel(x, label, D, n, lanes) {                                                                         // panneau à messages variables (écran)
    const c = D.vms.kind === "ambulance" || D.vms.kind === "accident" ? "#ff5a5f" : D.vms.kind === "transfer" ? "#ffb020" : "#ffd166";
    g.fillStyle = "#0e1116"; g.strokeStyle = "#4a5160"; g.lineWidth = 2; rr(x, 16, 430, 34, 8); g.fill(); g.stroke();
    g.fillStyle = c; g.font = "700 13px system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(D.vms.msg, x + 215, 34);
    g.fillStyle = "rgba(14,17,22,.65)"; rr(x, 56, 430, 24, 12); g.fill();
    g.fillStyle = "#fff"; g.font = "600 12px system-ui, sans-serif"; g.fillText("Sens " + label + " · " + lanes + " voies · en attente d’entrer : " + n, x + 215, 68);
  }

  function draw(eng, ctx) {
    g = ctx; blink = Math.floor(performance.now() / 250) % 2 === 0;
    const L = eng.cfg.ROAD_LENGTH, T = eng.transfer;
    scene(eng);
    if (T.state === "drain" || T.state === "move") { const w = (NS - 1 - (T.from === 0 ? T.lane : NS - 1 - T.lane)) * LH; poly([P(0, w), P(RW, w), P(RW, w + LH), P(0, w + LH)], "rgba(229,72,77,.35)"); }
    for (let d = 0; d < 2; d++) { const a = eng.dirs[d].accident; if (!a) continue; const w = (NS - 1 - (d === 0 ? a.lane : NS - 1 - a.lane)) * LH; poly([P(0, w), P(RW, w), P(RW, w + LH), P(0, w + LH)], "rgba(229,72,77,.22)"); }
    const items = [], sw = (NS - 1 - eng.sepVis) * LH;
    for (let d = 0; d < 2; d++) for (const v of eng.dirs[d].veh) {
      const slot = d === 0 ? v.lat : NS - 1 - v.lat; items.push([(NS - 1 - slot) * LH + LH, () => vehicle(eng, v, d)]);
    }
    items.push([sw + LH, () => {                                                                                  // séparateur rouge à rayures
      box(0, sw + 2, RW, sw + LH - 2, 0, 6, "#e5484d");
      g.strokeStyle = "rgba(255,255,255,.75)"; g.lineWidth = Math.max(1.5, 3 * sc(sw)); g.beginPath();
      for (let u = 0; u < RW; u += 28) { const a = P(u, sw + LH - 2, 6), b = P(u + LH - 4, sw + 2, 6); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); }
      g.stroke();
    }]);
    items.sort((a, b) => a[0] - b[0]).forEach(it => it[1]());
    for (let d = 0; d < 2; d++) {                                                                                 // panneau d’avertissement sur l’accident
      const a = eng.dirs[d].accident; if (!a) continue;
      const w = (NS - 1 - (d === 0 ? a.lane : NS - 1 - a.lane)) * LH + LH / 2, u = d === 0 ? a.x * RW / L : (L - a.x) * RW / L, p = P(u, w, 24), s = sc(w) * 11;
      g.fillStyle = blink ? "#e5484d" : "#ffb020"; g.beginPath(); g.moveTo(p[0], p[1] - s); g.lineTo(p[0] + s, p[1] + s * .8); g.lineTo(p[0] - s, p[1] + s * .8); g.closePath(); g.fill();
      g.fillStyle = "#fff"; g.font = "800 " + Math.round(s) + "px system-ui"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("!", p[0], p[1] + s * .2);
    }
    gantry(eng, 260); gantry(eng, 880);
    box(-20, RD + 14, RW + 20, RD + 18, 0, 8, "#b8bec9");                                                         // glissière proche
    for (const [lbl, u] of [["A", -45], ["B", RW + 45]]) { const p = P(u, RD / 2, 0), r = 20 * sc(RD / 2); g.fillStyle = "#1b2431"; g.beginPath(); g.arc(p[0], p[1], r, 0, 7); g.fill(); g.fillStyle = "#fff"; g.font = "700 " + Math.round(r) + "px system-ui"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(lbl, p[0], p[1] + 1); }
    panel(40, "A→B", eng.dirs[0], eng.dirs[0].waiting.length, eng.nOwned(0));
    panel(W - 470, "B→A", eng.dirs[1], eng.dirs[1].waiting.length, eng.nOwned(1));
    g.fillStyle = "rgba(14,17,22,.7)"; rr(W / 2 - 80, 16, 160, 34, 17); g.fill();
    g.fillStyle = "#fff"; g.font = "700 14px system-ui"; g.textAlign = "center"; g.fillText(fmtClock(eng.t) + " · " + periodeAt(eng.hour()), W / 2, 34);
  }
  return { draw };
})();
