/*
 * draw.js — canvas drawing for the Vision Test app: optotypes, colour plates, visual field maps.
 */
(function (root) {
  'use strict';
  const V = root.Vision;

  /* ---------------- optotypes ----------------
   * Tumbling E and Landolt C on a 5 x 5 stroke grid (stroke = gap = 1/5 of the height).
   * orient: 0 right, 1 down, 2 left, 3 up. Optional crowding bars half a letter away.        */
  function drawOptotype(ctx, cx, cy, h, orient, type, crowding, ink) {
    const u = h / 5;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = ink || '#000';
    if (crowding) {
      const a = 6 * u, b = 5 * u;                       // outer / inner half-size of the frame
      ctx.fillRect(-a, -a, 2 * a, u); ctx.fillRect(-a, b, 2 * a, u);
      ctx.fillRect(-a, -b, u, 2 * b); ctx.fillRect(b, -b, u, 2 * b);
    }
    ctx.rotate(orient * Math.PI / 2);
    if (type === 'C') {
      ctx.beginPath();
      ctx.arc(0, 0, 2.5 * u, 0, 2 * Math.PI);
      ctx.arc(0, 0, 1.5 * u, 0, 2 * Math.PI, true);
      ctx.fill('evenodd');
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillRect(0, -0.5 * u, 2.6 * u, u);            // the gap
    } else {
      ctx.fillRect(-2.5 * u, -2.5 * u, u, 5 * u);       // spine
      ctx.fillRect(-2.5 * u, -2.5 * u, 5 * u, u);
      ctx.fillRect(-2.5 * u, -0.5 * u, 5 * u, u);
      ctx.fillRect(-2.5 * u, 1.5 * u, 5 * u, u);
    }
    ctx.restore();
  }

  /* ---------------- colour plates ----------------
   * Non-overlapping dots (large first, then smaller ones fill the gaps) inside a circle. A dot belongs to a
   * digit when most of it lies inside that digit's mask. Every dot gets its own random lightness.          */
  // Digit style: plain bold sans-serif (no extra outline) so 6/0/8/9 and 2/3 keep open, distinct shapes.
  const PLATE_STYLE = { weight: 700, stroke: 0, rMax: 0.017, rMin: 0.0055 };
  function digitMasks(M, digits, st) {
    const masks = [];
    const fs = digits.length > 1 ? M * 0.54 : M * 0.66;
    const xs = digits.length > 1 ? [M * 0.33, M * 0.67] : [M / 2];
    digits.forEach((d, i) => {
      const c = document.createElement('canvas'); c.width = c.height = M;
      const g = c.getContext('2d');
      g.font = `${st.weight} ${fs}px Arial, "Helvetica Neue", Helvetica, Roboto, sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'alphabetic';
      const m = g.measureText(String(d));
      const asc = m.actualBoundingBoxAscent || fs * 0.72, desc = m.actualBoundingBoxDescent || 0;
      g.fillStyle = g.strokeStyle = '#000'; g.lineJoin = 'round';
      const y = M / 2 + (asc - desc) / 2;
      g.fillText(String(d), xs[i], y);
      if (st.stroke > 0) { g.lineWidth = fs * st.stroke; g.strokeText(String(d), xs[i], y); }
      masks.push(g.getImageData(0, 0, M, M).data);
    });
    return masks;
  }

  function drawPlate(canvas, plate, cssSize, styleOverride) {
    const st = Object.assign({}, PLATE_STYLE, styleOverride);
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const S = Math.round(cssSize * dpr);
    canvas.width = canvas.height = S;
    canvas.style.width = canvas.style.height = cssSize + 'px';
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, S, S);
    const r = V.rng(plate.seed);
    const M = 400, masks = digitMasks(M, plate.digits, st);
    const inMask = (k, x, y) => {
      const mx = Math.floor(x / S * M), my = Math.floor(y / S * M);
      if (mx < 0 || my < 0 || mx >= M || my >= M) return false;
      return masks[k][(my * M + mx) * 4 + 3] > 100;
    };
    const R = S * 0.48, cx = S / 2, cy = S / 2;
    const rMax = S * st.rMax, rMin = S * st.rMin, gap = S * 0.0026;
    const cell = 2 * rMax + gap, nCell = Math.ceil(S / cell);
    const grid = new Map(), dots = [];
    const attempts = Math.round(16000 * Math.pow(0.021 / st.rMax, 2));
    for (let a = 0; a < attempts; a++) {
      const t = a / attempts;
      const rad = rMin + (rMax - rMin) * Math.pow(1 - t, 1.6) * (0.55 + 0.45 * r());
      const ang = r() * 2 * Math.PI, dist = Math.sqrt(r()) * (R - rad);
      const x = cx + Math.cos(ang) * dist, y = cy + Math.sin(ang) * dist;
      const gx = Math.floor(x / cell), gy = Math.floor(y / cell);
      let free = true;
      for (let ix = gx - 1; ix <= gx + 1 && free; ix++) for (let iy = gy - 1; iy <= gy + 1 && free; iy++) {
        const list = grid.get(ix * nCell + iy); if (!list) continue;
        for (const d of list) if (Math.hypot(d.x - x, d.y - y) < d.r + rad + gap) { free = false; break; }
      }
      if (!free) continue;
      const d = { x, y, r: rad };
      dots.push(d);
      const key = gx * nCell + gy; if (!grid.has(key)) grid.set(key, []); grid.get(key).push(d);
    }
    const samples = [[0, 0]];
    for (let k = 0; k < 8; k++) samples.push([Math.cos(k * Math.PI / 4) * 0.65, Math.sin(k * Math.PI / 4) * 0.65]);
    for (const d of dots) {
      let fig = -1;
      for (let k = 0; k < masks.length && fig < 0; k++) {
        let n = 0; for (const [sx, sy] of samples) if (inMask(k, d.x + sx * d.r, d.y + sy * d.r)) n++;
        if (n >= 5) fig = k;
      }
      const c = fig >= 0 ? plate.fig[fig] : plate.bg;
      const Y = plate.Y * (1 + plate.lumNoise * (2 * r() - 1)) * (fig >= 0 ? plate.figY : 1);
      const [R8, G8, B8] = V.lin2rgb8(V.uvY2lin(c[0], c[1], Y));
      ctx.fillStyle = `rgb(${R8},${G8},${B8})`;
      ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, 2 * Math.PI); ctx.fill();
    }
    return dots.length;
  }

  /* ---------------- visual field map ----------------
   * Square map, +/-30 deg; x > 0 = right side of the field as the patient sees it (standard perimetry view).
   * Screening: light = seen, grey = relative defect, black = absolute defect.
   * Threshold: cell shade by deviation from the patient's expected value, number = threshold (dB).       */
  function drawFieldMap(ctx, x0, y0, W, res, opts) {
    opts = opts || {};
    const span = 30, s = W / (2 * span);
    const X = x => x0 + W / 2 + x * s, Y = y => y0 + W / 2 - y * s;
    ctx.save();
    ctx.fillStyle = '#fff'; ctx.fillRect(x0, y0, W, W);
    ctx.strokeStyle = '#dde4e7'; ctx.lineWidth = 1;
    for (const rr of [10, 20, 30]) { ctx.beginPath(); ctx.arc(X(0), Y(0), rr * s, 0, 2 * Math.PI); ctx.stroke(); }
    ctx.strokeStyle = '#9aa7ad';
    ctx.beginPath(); ctx.moveTo(x0, Y(0)); ctx.lineTo(x0 + W, Y(0)); ctx.moveTo(X(0), y0); ctx.lineTo(X(0), y0 + W); ctx.stroke();
    ctx.fillStyle = '#9aa7ad'; ctx.font = `${Math.max(9, s * 1.6)}px system-ui, sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    for (const rr of [10, 20, 30]) ctx.fillText(rr + '°', X(rr * 0.71) + 2, Y(-rr * 0.71) + 1);
    const cellPx = 6 * s - 2;
    const thrMode = res.strategy === 'threshold';
    for (const p of res.points) {
      if (p.status === 'untested') continue;
      let shade;
      if (p.status === 'absolute') shade = 25;
      else if (thrMode) {
        const t = Math.min(1, Math.max(0, -((p.dev == null ? 0 : p.dev) + 2) / 10));
        shade = Math.round(238 - t * 190);
      } else shade = p.status === 'relative' ? 150 : 238;
      ctx.globalAlpha = p.nearBS ? 0.35 : 1;          // next to the blind spot: expected to be missed, not analysed
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
      ctx.fillRect(X(p.x) - cellPx / 2, Y(p.y) - cellPx / 2, cellPx, cellPx);
      ctx.fillStyle = shade < 120 ? '#fff' : '#1d2a31';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      if (thrMode) {
        ctx.font = `600 ${Math.max(9, s * 2.1)}px system-ui, sans-serif`;
        ctx.fillText(p.thr < 0 ? '<0' : String(p.thr), X(p.x), Y(p.y));
      } else if (p.status === 'seen') {
        ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), Math.max(2, s * 0.6), 0, 2 * Math.PI); ctx.fillStyle = '#0f7c8c'; ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    // points outside the screen (not tested)
    ctx.strokeStyle = '#b9c3c8';
    for (const p of res.notTested || []) {
      const d = Math.max(2, s * 0.6);
      ctx.beginPath(); ctx.moveTo(X(p.x) - d, Y(p.y) - d); ctx.lineTo(X(p.x) + d, Y(p.y) + d);
      ctx.moveTo(X(p.x) + d, Y(p.y) - d); ctx.lineTo(X(p.x) - d, Y(p.y) + d); ctx.stroke();
    }
    // blind spot
    const bs = res.blindSpot || { x: V.temporalSign(res.eye) * 15, y: -1.5 };
    ctx.setLineDash([3, 3]); ctx.strokeStyle = '#c0392b'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.ellipse(X(bs.x), Y(bs.y), 2.75 * s, 3.75 * s, 0, 0, 2 * Math.PI); ctx.stroke(); ctx.setLineDash([]);
    // fixation
    ctx.strokeStyle = '#e67e22'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(X(-1.2), Y(0)); ctx.lineTo(X(1.2), Y(0)); ctx.moveTo(X(0), Y(-1.2)); ctx.lineTo(X(0), Y(1.2)); ctx.stroke();
    // side labels
    ctx.fillStyle = '#5f6d74'; ctx.font = `600 ${Math.max(10, s * 1.9)}px system-ui, sans-serif`; ctx.textBaseline = 'top';
    const ts = V.temporalSign(res.eye);
    ctx.textAlign = 'left'; ctx.fillText(ts < 0 ? 'temporal' : 'nasal', x0 + 4, y0 + 4);
    ctx.textAlign = 'right'; ctx.fillText(ts > 0 ? 'temporal' : 'nasal', x0 + W - 4, y0 + 4);
    ctx.strokeStyle = '#c9d3d7'; ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, y0 + 0.5, W - 1, W - 1);
    if (opts.title) {
      ctx.fillStyle = '#1d2a31'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.font = `700 ${Math.max(12, s * 2.4)}px system-ui, sans-serif`; ctx.fillText(opts.title, x0 + W / 2, y0 - 4);
    }
    ctx.restore();
  }

  root.VDraw = { drawOptotype, drawPlate, drawFieldMap };
})(typeof self !== 'undefined' ? self : this);
