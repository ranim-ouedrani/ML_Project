/* ============================================================================
   charts.js — petits graphiques en direct dessinés sur canvas (sans bibliothèque).
   ========================================================================== */
const Charts = (() => {
  const W = 620, H = 210, M = { l: 40, r: 12, t: 12, b: 26 };
  const cache = new Map();

  function ctxOf(canvas) {
    if (!cache.has(canvas)) {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = W * dpr; canvas.height = H * dpr;
      const c = canvas.getContext("2d"); c.scale(dpr, dpr); cache.set(canvas, c);
    }
    return cache.get(canvas);
  }
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  /** opts : { series:[{pts:[[min,val]], color, dash, step}], ymin, ymax, yint, cursor, marks:[min] } ; x en minutes (0..1440) */
  function draw(canvas, opts) {
    const c = ctxOf(canvas), pw = W - M.l - M.r, ph = H - M.t - M.b;
    let ymax = opts.ymax;
    if (ymax == null) {
      ymax = 1; for (const s of opts.series) for (const p of s.pts) ymax = Math.max(ymax, p[1]);
      ymax = Math.max(opts.ymaxMin || 1, Math.ceil(ymax * 1.1));
    }
    let ymin = opts.ymin || 0;
    if (opts.yneg) { ymin = 0; for (const s of opts.series) for (const p of s.pts) ymin = Math.min(ymin, p[1]); ymin = Math.floor(ymin * 1.1); if (opts.ymax == null) ymax = Math.max(1, ymax); }
    const xmax = opts.xmax || 1440, X = m => M.l + (m / xmax) * pw, Y = v => M.t + ph - ((v - ymin) / (ymax - ymin)) * ph;
    c.clearRect(0, 0, W, H);
    c.font = "11px system-ui, sans-serif"; c.fillStyle = css("--muted"); c.strokeStyle = css("--border"); c.lineWidth = 1;
    c.textAlign = "right"; c.textBaseline = "middle";
    for (let i = 0; i <= 4; i++) {               // grille horizontale
      const v = ymin + (ymax - ymin) * i / 4, y = Y(v);
      c.beginPath(); c.moveTo(M.l, y); c.lineTo(W - M.r, y); c.stroke();
      c.fillText(opts.yint ? Math.round(v) : (v >= 100 ? Math.round(v) : +v.toFixed(1)), M.l - 6, y);
    }
    c.textAlign = "center"; c.textBaseline = "top";
    if (!opts.xmax) for (let h = 0; h <= 24; h += 3) c.fillText(h + " h", X(h * 60), H - M.b + 8);
    else for (let i = 0; i <= 5; i++) c.fillText(Math.round(xmax * i / 5), X(xmax * i / 5), H - M.b + 8);
    for (const mk of opts.marks || []) {            // marques d’événements (transferts)
      c.strokeStyle = css("--danger"); c.globalAlpha = .55; c.setLineDash([3, 3]);
      c.beginPath(); c.moveTo(X(mk), M.t); c.lineTo(X(mk), M.t + ph); c.stroke();
      c.setLineDash([]); c.globalAlpha = 1;
    }
    for (const s of opts.series) {
      if (!s.pts.length) continue;
      c.strokeStyle = css(s.color); c.lineWidth = 2; c.setLineDash(s.dash || []); c.beginPath();
      s.pts.forEach((p, i) => {
        const x = X(p[0]), y = Y(p[1]);
        if (i === 0) c.moveTo(x, y);
        else if (s.step) { c.lineTo(x, Y(s.pts[i - 1][1])); c.lineTo(x, y); } else c.lineTo(x, y);
      });
      c.stroke(); c.setLineDash([]);
    }
    if (opts.cursor != null) {                      // curseur sur l’heure actuelle
      c.strokeStyle = css("--text"); c.globalAlpha = .7; c.lineWidth = 1.2;
      c.beginPath(); c.moveTo(X(opts.cursor), M.t); c.lineTo(X(opts.cursor), M.t + ph); c.stroke(); c.globalAlpha = 1;
    }
  }
  return { draw };
})();
