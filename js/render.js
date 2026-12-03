/* ============================================================================
   render.js — dessin de la route sur le canvas 2D.
   Circulation à droite : A→B roule vers la droite sur la moitié basse, B→A vers la gauche sur la
   moitié haute. Séparateur rouge, panneaux à messages variables (PMV) et indicateurs de voie
   (flèche verte = ouverte, croix rouge = fermée, « ! » orange = voie d’accident).
   ========================================================================== */
const Render = (() => {
  const W = 1280, H = 520, X0 = 70, RW = 1140, TOP = 88, LH = 22, NS = 15;
  let ctx, col = {}, dpr = 1;

  function readTheme() {
    const cs = getComputedStyle(document.documentElement), g = n => cs.getPropertyValue(n).trim();
    col = { road: g("--road"), line: g("--lane-line"), card: g("--card"), text: g("--text"),
            muted: g("--muted"), danger: g("--danger") };
  }
  function init(canvas) {
    dpr = window.devicePixelRatio || 1;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx = canvas.getContext("2d"); ctx.scale(dpr, dpr); readTheme();
  }

  const slotTop = s => TOP + (NS - 1 - s) * LH;
  function rrect(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }
  function pill(text, x, y) {
    ctx.font = "600 12px system-ui, sans-serif";
    const w = ctx.measureText(text).width + 16, px = x - w;
    ctx.fillStyle = col.card; ctx.strokeStyle = col.muted; ctx.lineWidth = 1;
    rrect(px, y - 11, w, 22, 11); ctx.fill(); ctx.stroke();
    ctx.fillStyle = col.text; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(text, px + 8, y + 1);
  }

  /** Panneau lumineux : rouge pour ambulance/accident, ambre pour un transfert, jaune pour la vitesse. */
  function panel(x, y, vms) {
    const w = 430, h = 32, c = vms.kind === "ambulance" || vms.kind === "accident" ? "#ff5a5f" : vms.kind === "transfer" ? "#ffb020" : "#ffd166";
    ctx.fillStyle = "#0e1116"; ctx.strokeStyle = "#4a5160"; ctx.lineWidth = 2; rrect(x, y, w, h, 6); ctx.fill(); ctx.stroke();
    ctx.fillStyle = c; ctx.font = "700 13px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(vms.msg, x + w / 2, y + h / 2 + 1);
  }

  function indicator(x, y, kind, dir) {
    ctx.fillStyle = "rgba(0,0,0,.55)"; ctx.beginPath(); ctx.arc(x, y, 9, 0, 7); ctx.fill();
    ctx.lineWidth = 2.4; ctx.lineCap = "round";
    if (kind === "open") {                       // flèche verte
      const s = dir === 0 ? 1 : -1; ctx.fillStyle = "#2ecc71"; ctx.beginPath();
      ctx.moveTo(x + 5 * s, y); ctx.lineTo(x - 3 * s, y - 5); ctx.lineTo(x - 3 * s, y + 5); ctx.closePath(); ctx.fill();
    } else if (kind === "closed") {              // croix rouge
      ctx.strokeStyle = "#ff5a5f"; ctx.beginPath(); ctx.moveTo(x - 4, y - 4); ctx.lineTo(x + 4, y + 4); ctx.moveTo(x + 4, y - 4); ctx.lineTo(x - 4, y + 4); ctx.stroke();
    } else {                                     // voie d’accident : attention
      ctx.fillStyle = "#f5a623"; ctx.font = "800 13px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("!", x, y + 1);
    }
  }

  function draw(eng) {
    const L = eng.cfg.ROAD_LENGTH, sx = RW / L, T = eng.transfer, now = performance.now();
    const blink = Math.floor(now / 250) % 2 === 0;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = col.card; ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = col.road; rrect(X0, TOP, RW, NS * LH, 8); ctx.fill();
    ctx.strokeStyle = col.line; ctx.lineWidth = 1.2; ctx.setLineDash([14, 14]);
    for (let b = 1; b < NS; b++) {
      if (b >= eng.sepVis - 1e-6 && b <= eng.sepVis + 1 + 1e-6) continue;
      const y = TOP + (NS - b) * LH; ctx.beginPath(); ctx.moveTo(X0, y); ctx.lineTo(X0 + RW, y); ctx.stroke();
    }
    ctx.setLineDash([]);

    if (T.state === "drain" || T.state === "move") {          // voie en cours d’évacuation
      const slot = T.from === 0 ? T.lane : NS - 1 - T.lane;
      ctx.fillStyle = "rgba(229,72,77,.28)"; ctx.fillRect(X0, slotTop(slot), RW, LH);
    }
    for (let d = 0; d < 2; d++) {                              // voie d’urgence signalée (accident détecté)
      const a = eng.dirs[d].accident; if (!a) continue;
      const slot = d === 0 ? a.lane : NS - 1 - a.lane;
      ctx.fillStyle = "rgba(229,72,77,.20)"; ctx.fillRect(X0, slotTop(slot), RW, LH);
    }

    for (let d = 0; d < 2; d++) {                              // véhicules
      for (const v of eng.dirs[d].veh) {
        const slot = d === 0 ? v.lat : NS - 1 - v.lat;
        const w = v.len * sx, h = Math.min(LH - 6, v.w * 6.4);
        const left = d === 0 ? X0 + (v.x - v.len) * sx : X0 + (L - v.x) * sx;
        const top = slotTop(slot) + (LH - h) / 2;
        ctx.fillStyle = v.crashed ? (blink ? "#e5484d" : "#ffffff") : v.color;   // accident : rouge clignotant
        rrect(left, top, w, h, 3); ctx.fill();
        ctx.fillStyle = "rgba(0,0,0,.35)"; const gw = Math.min(4, w * .22);
        ctx.fillRect(d === 0 ? left + w - gw - 1.5 : left + 1.5, top + 2, gw, h - 4);
        if (v.type === "ambulance") {                          // croix rouge + gyrophare bleu/rouge
          ctx.fillStyle = "#e5484d"; ctx.fillRect(left + w / 2 - 1, top + 3, 2, h - 6); ctx.fillRect(left + w / 2 - 4, top + h / 2 - 1, 8, 2);
          ctx.fillStyle = blink ? "#2f6fed" : "#e5484d"; ctx.beginPath(); ctx.arc(left + w / 2 - 6, top + h / 2, 2.6, 0, 7); ctx.fill();
          ctx.fillStyle = blink ? "#e5484d" : "#2f6fed"; ctx.beginPath(); ctx.arc(left + w / 2 + 6, top + h / 2, 2.6, 0, 7); ctx.fill();
        }
      }
      const a = eng.dirs[d].accident;                          // triangle d’avertissement sur l’accident
      if (a) {
        const slot = d === 0 ? a.lane : NS - 1 - a.lane, ax = d === 0 ? X0 + a.x * sx : X0 + (L - a.x) * sx, ay = slotTop(slot) - 4;
        ctx.fillStyle = blink ? "#e5484d" : "#ffb020"; ctx.beginPath(); ctx.moveTo(ax, ay - 14); ctx.lineTo(ax + 9, ay + 2); ctx.lineTo(ax - 9, ay + 2); ctx.closePath(); ctx.fill();
        ctx.fillStyle = "#fff"; ctx.font = "800 10px system-ui"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("!", ax, ay - 4);
      }
    }

    ctx.strokeStyle = "#fff"; ctx.lineWidth = 2;               // bords de chaussée
    ctx.beginPath(); ctx.moveTo(X0, TOP); ctx.lineTo(X0 + RW, TOP);
    ctx.moveTo(X0, TOP + NS * LH); ctx.lineTo(X0 + RW, TOP + NS * LH); ctx.stroke();

    for (let d = 0; d < 2; d++) {                              // indicateurs au-dessus de chaque voie
      const D = eng.dirs[d], x = d === 0 ? X0 + 18 : X0 + RW - 18;
      for (let k = 0; k < eng.nOwned(d); k++) {
        const slot = d === 0 ? k : NS - 1 - k, y = slotTop(slot) + LH / 2;
        indicator(x, y, k >= D.nOpen ? "closed" : (D.accident && D.accident.lane === k ? "warn" : "open"), d);
      }
    }

    const by = slotTop(eng.sepVis), moving = T.state === "move";   // séparateur rouge
    ctx.save(); rrect(X0, by + 1, RW, LH - 2, 4); ctx.clip();
    ctx.fillStyle = col.danger; ctx.fillRect(X0, by, RW, LH);
    ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.lineWidth = 5;
    const off = moving ? (eng.t * 40) % 28 : 0;
    for (let x = X0 - 40 + off; x < X0 + RW + 40; x += 28) { ctx.beginPath(); ctx.moveTo(x, by + LH); ctx.lineTo(x + LH, by); ctx.stroke(); }
    ctx.restore();

    ctx.font = "700 15px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (const [lbl, x] of [["A", 28], ["B", W - 28]]) {
      ctx.fillStyle = col.text; ctx.beginPath(); ctx.arc(x, TOP + NS * LH / 2, 15, 0, 7); ctx.fill();
      ctx.fillStyle = col.card; ctx.fillText(lbl, x, TOP + NS * LH / 2 + 1);
    }
    ctx.fillStyle = col.muted; ctx.font = "600 13px system-ui, sans-serif"; ctx.textAlign = "left";
    ctx.fillText("Sens B→A  ←  " + eng.nOwned(1) + " voies", X0, TOP - 22);
    ctx.fillText("Sens A→B  →  " + eng.nOwned(0) + " voies", X0, TOP + NS * LH + 22);
    pill("En attente d’entrer : " + eng.dirs[1].waiting.length, X0 + RW, TOP - 22);
    pill("En attente d’entrer : " + eng.dirs[0].waiting.length, X0 + RW, TOP + NS * LH + 22);
    panel(X0 + RW - 430, 10, eng.dirs[1].vms);                 // PMV du sens B→A (entrée à droite)
    panel(X0, TOP + NS * LH + 40, eng.dirs[0].vms);            // PMV du sens A→B (entrée à gauche)
  }
  return { init, draw, readTheme };
})();
