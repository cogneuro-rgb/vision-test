/*
 * vision.js — test logic for the Vision Test app. No DOM: also runs in Node (tests/test_vision.cjs).
 *
 *   Acuity : optotype size from the 5-arcmin rule, ETDRS-style line procedure (single-optotype fast descent,
 *            then 5 per line, line passed with >= 3 correct), letter-by-letter logMAR score.
 *   Colour : pseudo-isochromatic plates whose figure and background colours lie on protan, deutan or tritan
 *            confusion lines (CIE 1976 u'v'), with random dot lightness so only colour separates them.
 *   Field  : 24-2 test grid on a flat screen, blind-spot (Heijl-Krakau) fixation monitoring, false-positive and
 *            false-negative catch trials, threshold-related screening or a 4-2 dB staircase.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Vision = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEG = Math.PI / 180;
  const round = (v, d) => { const k = Math.pow(10, d || 0); return Math.round(v * k) / k; };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /* Small seeded random generator (mulberry32) so plates and tests are reproducible in tests */
  function rng(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(a, r) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  /* ======================================================================
   * Screen calibration
   * ==================================================================== */
  const CARD_MM = { w: 85.6, h: 53.98 };          // ISO/IEC 7810 ID-1 (bank / ID card)

  /* ======================================================================
   * Visual acuity
   * ==================================================================== */
  // Optotype height (mm): the whole optotype subtends 5 x MAR, MAR = 10^logMAR arcmin.
  function optotypeMm(logMAR, distM) {
    const arcmin = 5 * Math.pow(10, logMAR);
    return 2 * distM * 1000 * Math.tan((arcmin / 60) * DEG / 2);
  }

  const SN6 = { '1.3': '120', '1.2': '95', '1.1': '76', '1.0': '60', '0.9': '48', '0.8': '38', '0.7': '30', '0.6': '24',
    '0.5': '19', '0.4': '15', '0.3': '12', '0.2': '9.5', '0.1': '7.5', '0.0': '6', '-0.1': '4.8', '-0.2': '3.8', '-0.3': '3' };
  const SN20 = { '1.3': '400', '1.2': '320', '1.1': '250', '1.0': '200', '0.9': '160', '0.8': '125', '0.7': '100', '0.6': '80',
    '0.5': '63', '0.4': '50', '0.3': '40', '0.2': '32', '0.1': '25', '0.0': '20', '-0.1': '16', '-0.2': '12.5', '-0.3': '10' };
  const lineKey = l => { const k = (Math.round(l * 10) / 10).toFixed(1); return k === '-0.0' ? '0.0' : k; };
  const fmtDen = v => (v < 10 ? (Math.round(v * 10) / 10) : Math.round(v)).toString();

  // Snellen equivalents of a logMAR value (standard chart notation for whole lines)
  function snellen(logMAR) {
    const k = lineKey(logMAR), exact = Math.abs(logMAR - Number(k)) < 1e-6, mar = Math.pow(10, logMAR);
    return {
      m: '6/' + (exact && SN6[k] ? SN6[k] : fmtDen(6 * mar)),
      ft: '20/' + (exact && SN20[k] ? SN20[k] : fmtDen(20 * mar)),
      decimal: round(1 / mar, 2)
    };
  }

  // Chart lines (logMAR, 0.1 steps) that can be shown at this distance on this screen.
  //  availPx: free height/width for the optotype (CSS px); optotypes smaller than 5 device pixels are not drawn.
  const MIN_OPTOTYPE_DEVPX = 8;
  function acuityLines(o) {
    const top = o.top != null ? o.top : 1.3, bottom = o.bottom != null ? o.bottom : -0.3;
    const lines = []; let tooBig = null, tooSmall = null;
    for (let i = Math.round(top * 10); i >= Math.round(bottom * 10); i--) {
      const l = i / 10;
      const hPx = optotypeMm(l, o.distM) * o.pxPerMm;
      if (hPx * (o.crowding ? 12 / 5 : 1) > o.availPx) { tooBig = l; continue; }
      if (hPx * (o.dpr || 1) < MIN_OPTOTYPE_DEVPX) { tooSmall = l; break; }
      lines.push(l);
    }
    return { lines, tooBig, tooSmall };
  }

  // Orientation codes: 0 = right, 1 = down, 2 = left, 3 = up (direction of the E's bars / the C's gap)
  const ORIENT_NAMES = ['right', 'down', 'left', 'up'];

  class AcuityTest {
    constructor(lines, opts) {
      opts = opts || {};
      this.lines = lines.slice();
      this.perLine = opts.perLine || 5;
      this.passMin = opts.passMin || 3;
      this.rand = opts.rand || Math.random;
      this.trials = []; this.full = {}; this.fullTop = null;
      this.cur = null; this.prevOrient = -1; this.done = false; this.stopped = false;
      if (!this.lines.length) { this.done = true; return; }
      if (opts.noDescent || this.lines.length <= 3) this._startFull(0);
      else { this.phase = 'descent'; this.idx = 0; }
    }
    _startFull(i) {
      this.phase = 'full'; this.idx = i;
      if (this.fullTop == null || i < this.fullTop) this.fullTop = i;
      this.full[i] = { n: 0, correct: 0, passed: null };
    }
    next() {
      if (this.done) return null;
      if (!this.cur) {
        let o; do { o = Math.floor(this.rand() * 4); } while (o === this.prevOrient);
        this.prevOrient = o;
        this.cur = { phase: this.phase, lineIndex: this.idx, logMAR: this.lines[this.idx], orient: o,
          item: this.phase === 'full' ? this.full[this.idx].n + 1 : 1 };
      }
      return this.cur;
    }
    // answer: orientation code 0-3, or null for "cannot see"
    respond(answer) {
      const c = this.cur; if (!c || this.done) return;
      this.cur = null;
      const ok = answer === c.orient;
      this.trials.push(Object.assign({}, c, { answer: answer == null ? null : answer, correct: ok }));
      if (c.phase === 'descent') {
        if (ok && this.idx < this.lines.length - 1) { this.idx++; return; }
        this._startFull(Math.max(0, this.idx - 2));        // full lines from two lines above the first miss
        return;
      }
      const L = this.full[this.idx]; L.n++; if (ok) L.correct++;
      if (L.n < this.perLine) return;
      L.passed = L.correct >= this.passMin;
      if (L.passed) {
        const below = this.idx + 1;
        if (below < this.lines.length && !this.full[below]) { this.idx = below; this.full[below] = { n: 0, correct: 0, passed: null }; }
        else this.done = true;
      } else if (this.idx === this.fullTop && this.idx > 0) {
        this._startFull(this.idx - 1);                     // top line failed: go up until a line is passed
      } else this.done = true;
    }
    stop() { this.stopped = !this.done; this.done = true; this.cur = null; }
    get progress() { return this.trials.length; }
    result() {
      if (this.fullTop == null) return null;
      const idx = Object.keys(this.full).map(Number).sort((a, b) => a - b);
      let correct = 0, shown = 0, best = null;
      idx.forEach(i => { const L = this.full[i]; correct += L.correct; shown += L.n; if (L.passed) best = this.lines[i]; });
      const top = this.lines[this.fullTop];
      const logMAR = round(top + 0.1 - (0.1 / this.perLine) * correct, 2);
      const last = this.lines.length - 1;
      return {
        logMAR, snellen: snellen(logMAR), bestLine: best, lettersCorrect: correct, lettersShown: shown, topLine: top,
        worseThanChart: best == null && this.fullTop === 0,
        chartFloor: !!(this.full[last] && this.full[last].passed),   // read the smallest line shown: acuity may be better
        stopped: this.stopped,
        lines: idx.map(i => ({ logMAR: this.lines[i], n: this.full[i].n, correct: this.full[i].correct, passed: this.full[i].passed }))
      };
    }
  }

  /* ======================================================================
   * Colour vision — pseudo-isochromatic plates
   * ==================================================================== */
  const M_RGB2XYZ = [[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]];
  const M_XYZ2RGB = [[3.2404542, -1.5371385, -0.4985314], [-0.9692660, 1.8760108, 0.0415560], [0.0556434, -0.2040259, 1.0572252]];
  const mul = (M, v) => M.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
  const srgbEncode = c => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
  const srgbDecode = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));

  function uvY2lin(u, v, Y) {
    const X = Y * 9 * u / (4 * v), Z = Y * (12 - 3 * u - 20 * v) / (4 * v);
    return mul(M_XYZ2RGB, [X, Y, Z]);
  }
  function lin2uvY(rgb) {
    const [X, Y, Z] = mul(M_RGB2XYZ, rgb), d = X + 15 * Y + 3 * Z;
    return [4 * X / d, 9 * Y / d, Y];
  }
  const inGamut = lin => lin.every(c => c >= -1e-4 && c <= 1 + 1e-4);
  const lin2rgb8 = lin => lin.map(c => Math.round(clamp(srgbEncode(clamp(c, 0, 1)), 0, 1) * 255));

  // Copunctal points (u'v'): every colour on a line through one of these is confused by that dichromat
  const COPUNCTAL = { protan: [0.678, 0.501], deutan: [-1.217, 0.782], tritan: [0.257, 0.0] };
  function confusionDir(type, c) {
    const p = COPUNCTAL[type], dx = c[0] - p[0], dy = c[1] - p[1], n = Math.hypot(dx, dy);
    return [dx / n, dy / n];
  }

  const PLATE_LEVELS = [{ level: 'strong', delta: 0.08 }, { level: 'medium', delta: 0.045 }, { level: 'mild', delta: 0.025 }];
  const PLATE_CENTRE = { rg: [0.212, 0.474], tritan: [0.200, 0.455] };
  const PLATE = { Y: 0.30, lumNoise: 0.22, demoFigY: 0.42, classifyDelta: 0.07 };
  const DIGITS = [2, 3, 4, 5, 6, 7, 8, 9];
  const AXIS_NAME = { protan: 'red (protan) axis', deutan: 'green (deutan) axis', tritan: 'blue–yellow (tritan) axis' };

  // 12 plates: 1 demonstration (lightness only), 6 red-green (protan / deutan lines x 3 strengths),
  // 2 classification (two digits, one on each red-green line), 3 blue-yellow (tritan line x 3 strengths).
  function buildPlates(seed) {
    const r = rng(seed);
    const plates = [];
    for (const type of ['protan', 'deutan']) for (const L of PLATE_LEVELS) plates.push({ kind: 'screen', type, level: L.level, delta: L.delta });
    plates.push({ kind: 'classify', left: 'protan', right: 'deutan', level: 'strong', delta: PLATE.classifyDelta });
    plates.push({ kind: 'classify', left: 'deutan', right: 'protan', level: 'strong', delta: PLATE.classifyDelta });
    for (const L of PLATE_LEVELS) plates.push({ kind: 'screen', type: 'tritan', level: L.level, delta: L.delta });
    shuffle(plates, r);
    plates.unshift({ kind: 'demo' });
    const pick = () => DIGITS[Math.floor(r() * DIGITS.length)];
    let prev = null;
    plates.forEach((p, i) => {
      p.n = i + 1;
      p.seed = 1 + Math.floor(r() * 2147483646);
      if (p.kind === 'classify') {
        let a, b; do { a = pick(); b = pick(); } while (a === b || a === prev);
        p.digits = [a, b]; prev = b;
      } else {
        let d; do { d = pick(); } while (d === prev);
        p.digits = [d]; prev = d;
      }
      p.answer = p.digits.join('');
      const c = p.type === 'tritan' ? PLATE_CENTRE.tritan : PLATE_CENTRE.rg;
      p.Y = PLATE.Y; p.lumNoise = PLATE.lumNoise; p.figY = 1;
      if (p.kind === 'demo') { p.bg = c.slice(); p.fig = [c.slice()]; p.figY = PLATE.demoFigY; }
      else if (p.kind === 'screen') {
        const e = confusionDir(p.type, c), h = (r() < 0.5 ? 1 : -1) * p.delta / 2;
        p.bg = [c[0] - h * e[0], c[1] - h * e[1]];
        p.fig = [[c[0] + h * e[0], c[1] + h * e[1]]];
      } else {
        p.bg = c.slice();
        p.fig = [p.left, p.right].map(t => { const e = confusionDir(t, c); return [c[0] - p.delta * e[0], c[1] - p.delta * e[1]]; });
      }
    });
    return plates;
  }

  function scorePlate(p, resp) {
    resp = String(resp == null ? '' : resp).trim();
    if (p.kind !== 'classify') return { correct: resp === p.answer };
    const a = String(p.digits[0]), b = String(p.digits[1]);
    let readL = false, readR = false;
    if (resp.length === 2) { readL = resp[0] === a; readR = resp[1] === b; }
    else if (resp.length === 1) { readL = resp === a; readR = resp === b; }
    const read = {}; read[p.left] = readL; read[p.right] = readR;
    return { correct: readL && readR, readProtanDigit: read.protan, readDeutanDigit: read.deutan };
  }

  const SEV = { strong: 3, medium: 2, mild: 1 };
  const SEV_NAME = ['', 'mild', 'moderate', 'severe'];

  function scoreColour(plates, responses) {
    const items = plates.map((p, i) => Object.assign({ plate: p, response: responses[i] == null ? '' : String(responses[i]) }, scorePlate(p, responses[i])));
    const answered = items.filter((x, i) => responses[i] != null);
    const demo = items.find(x => x.plate.kind === 'demo');
    const failed = t => items.filter((x, i) => responses[i] != null && x.plate.kind === 'screen' && x.plate.type === t && !x.correct);
    const sev = t => failed(t).reduce((m, x) => Math.max(m, SEV[x.plate.level]), 0);
    const pS = sev('protan'), dS = sev('deutan'), tS = sev('tritan');
    const nP = failed('protan').length, nD = failed('deutan').length, nT = failed('tritan').length;
    const rgAbn = Math.max(pS, dS) >= 2 || nP + nD >= 2;
    const byAbn = tS >= 2 || nT >= 2;
    let votesP = 0, votesD = 0;
    items.forEach((x, i) => {
      if (responses[i] == null || x.plate.kind !== 'classify') return;
      if (x.readDeutanDigit && !x.readProtanDigit) votesP++;           // protans miss the protan-line digit
      else if (x.readProtanDigit && !x.readDeutanDigit) votesD++;
    });
    let rgType = null;
    if (rgAbn) {
      if (votesP !== votesD) rgType = votesP > votesD ? 'protan' : 'deutan';
      else if (pS !== dS) rgType = pS > dS ? 'protan' : 'deutan';
      else if (nP !== nD) rgType = nP > nD ? 'protan' : 'deutan';
      else rgType = 'unclassified';
    }
    const rgSeverity = rgAbn ? SEV_NAME[Math.max(pS, dS, 1)] : null;
    const bySeverity = byAbn ? SEV_NAME[Math.max(tS, 1)] : null;
    const demoRead = demo ? demo.correct : null;
    const typeName = { protan: 'protan (red) type', deutan: 'deutan (green) type', unclassified: 'type not determined' };
    let text;
    if (demoRead === false) text = 'Demonstration plate not read – result not valid (check acuity / understanding of the task).';
    else if (!rgAbn && !byAbn) text = 'Normal colour vision – no red–green or blue–yellow deficiency detected.';
    else if (rgAbn && byAbn) text = `Combined red–green (${rgSeverity}) and blue–yellow (${bySeverity}) deficiency – pattern suggests an acquired defect (optic nerve / retina).`;
    else if (rgAbn) text = `Red–green colour deficiency, ${typeName[rgType]}, ${rgSeverity}.`;
    else text = `Blue–yellow (tritan-type) deficiency, ${bySeverity} – often acquired (optic nerve, retina, lens, medication).`;
    return {
      nCorrect: answered.filter(x => x.correct).length, nPlates: answered.length, demoRead,
      redGreen: rgAbn, rgType, rgSeverity, blueYellow: byAbn, bySeverity,
      errors: { protan: nP, deutan: nD, tritan: nT }, votes: { protan: votesP, deutan: votesD },
      text, items
    };
  }

  /* ======================================================================
   * Visual field
   * ==================================================================== */
  // 24-2 grid (54 points, 6° apart, 3° off the meridians). x > 0 = right side of the field as the patient sees it.
  // The nasal step (27° points) is on the nasal side: left for the right eye, right for the left eye.
  function grid242(eye) {
    const rows = [[21, [-9, -3, 3, 9]], [15, [-15, -9, -3, 3, 9, 15]], [9, [-21, -15, -9, -3, 3, 9, 15, 21]],
      [3, [-27, -21, -15, -9, -3, 3, 9, 15, 21]]];
    const pts = [];
    for (const [y, xs0] of rows) for (const sy of [1, -1]) {
      const xs = (y === 3 && eye === 'L') ? xs0.map(x => -x) : xs0;
      for (const x of xs) pts.push({ x, y: sy * y });
    }
    return pts;
  }
  const temporalSign = eye => (eye === 'L' ? -1 : 1);
  const BLIND_SPOT = { x: 15, y: -1.5 };                // typical centre, temporal side
  const GOLDMANN_III = 0.43;                            // stimulus diameter (deg)

  // Flat screen: horizontal angle x -> X = d tan x; vertical angle y measured from the eye-to-column line.
  function degToMm(x, y, distMm) {
    const X = distMm * Math.tan(x * DEG);
    return [X, Math.hypot(distMm, X) * Math.tan(y * DEG)];
  }
  function stimRadiusMm(x, y, distMm, sizeDeg) {
    const [X, Y] = degToMm(x, y, distMm);
    return Math.hypot(distMm, X, Y) * Math.tan(((sizeDeg || GOLDMANN_III) / 2) * DEG);
  }
  function fieldLayout(o) {
    const fx = o.fixPx ? o.fixPx[0] : o.wPx / 2, fy = o.fixPx ? o.fixPx[1] : o.hPx / 2, k = o.pxPerMm, d = o.distMm;
    const margin = o.marginPx != null ? o.marginPx : 4;
    const toPx = (x, y) => { const [X, Y] = degToMm(x, y, d); return [fx + X * k, fy - Y * k]; };
    const radiusPx = (x, y) => stimRadiusMm(x, y, d, o.sizeDeg) * k;
    const fits = (x, y) => {
      const [px, py] = toPx(x, y), r = radiusPx(x, y) + margin;
      return px - r >= 0 && px + r <= o.wPx && py - r >= 0 && py + r <= o.hPx;
    };
    const points = grid242(o.eye).map(p => Object.assign(p, { fits: fits(p.x, p.y) }));
    const maxH = Math.atan(Math.min(fx, o.wPx - fx) / k / d) / DEG;
    const maxV = Math.atan(Math.min(fy, o.hPx - fy) / k / d) / DEG;
    return { points, toPx, radiusPx, fits, maxH, maxV, nFit: points.filter(p => p.fits).length };
  }

  // Stimulus levels in dB below the brightest screen stimulus: dL = dLmax * 10^(-dB/10) on a grey background.
  const FIELD_BG_LIN = 0.08;
  function fieldLevel(db, bgLin) {
    const Lb = bgLin != null ? bgLin : FIELD_BG_LIN, dLmax = 1 - Lb;
    const bg8 = Math.round(srgbEncode(Lb) * 255);
    let v = Math.round(srgbEncode(Lb + dLmax * Math.pow(10, -db / 10)) * 255);
    if (v <= bg8) v = bg8 + 1;
    const dL = srgbDecode(v / 255) - srgbDecode(bg8 / 255);
    return { v, bg8, actualDb: round(10 * Math.log10(dLmax / dL), 1), weber: round(dL / srgbDecode(bg8 / 255), 3) };
  }

  // 4-2 dB staircase: 4-dB steps to the first reversal, then 2 dB; threshold = last seen level after 2 reversals.
  class Staircase {
    constructor(start, maxDb) {
      this.maxDb = maxDb; this.level = clamp(Math.round(start), 0, maxDb); this.step = 4;
      this.rev = 0; this.last = null; this.lastSeen = null; this.zeroMiss = 0; this.n = 0; this.done = false; this.thr = null;
    }
    respond(seen) {
      const L = this.level; this.n++;
      if (seen) this.lastSeen = L;
      if (this.last !== null && seen !== this.last) { this.rev++; this.step = 2; }
      this.last = seen;
      if (this.rev >= 2) return this._end(seen ? L : this.lastSeen);
      if (this.n >= 12) return this._end(this.lastSeen);
      if (seen) {
        if (L >= this.maxDb) return this._end(this.maxDb);
        this.level = Math.min(this.maxDb, L + this.step);
      } else if (L <= 0) {
        if (++this.zeroMiss >= 2) return this._end(-1);
      } else this.level = Math.max(0, L - this.step);
    }
    _end(t) { this.done = true; this.thr = t == null ? -1 : t; }
  }

  class FieldEngine {
    // o: { points (with .fits), eye, strategy 'screen'|'threshold', rand, fitsFn(x,y) }
    constructor(o) {
      this.o = Object.assign({ strategy: 'screen', maxDb: 24, slope: 0.2, screenOffset: 5, startDb: 12,
        catchFL: 10, catchFP: 9, catchFN: 14, defectDev: -6 }, o);
      this.r = o.rand || Math.random;
      const ts = temporalSign(o.eye);
      this.points = o.points.filter(p => p.fits !== false)
        .map((p, i) => ({ id: i, x: p.x, y: p.y, ecc: Math.hypot(p.x, p.y), state: 'todo', n: 0, maxSeenDb: null }));
      this.notTested = o.points.filter(p => p.fits === false).map(p => ({ x: p.x, y: p.y }));
      const cands = [[15, -1.5], [13, -1.5], [17, -1.5], [15, -3.5], [15, 0.5], [13, -3.5], [17, -3.5], [13, 0.5], [17, 0.5]]
        .map(([x, y]) => ({ x: ts * x, y }));
      this.bsCands = o.fitsFn ? cands.filter(c => o.fitsFn(c.x, c.y)) : cands;
      this.bs = { cand: 0, seen: 0, shown: 0, found: null, done: this.bsCands.length === 0 };
      this.primary = this.points.filter(p => Math.abs(p.x) === 9 && Math.abs(p.y) === 9);
      this.primary.forEach(p => { p.sc = new Staircase(this.o.startDb, this.o.maxDb); p.isPrimary = true; p.state = 'active'; });
      this.phase = 'primary'; this.ref = null;
      this.catch = { fl: [0, 0], fp: [0, 0], fn: [0, 0] };          // [errors, trials]
      this.press = { stray: 0, anticipation: 0, late: 0 };            // presses not caused by a flash (see PressMonitor)
      this.discarded = 0;                                             // trials thrown away because of an anticipatory press
      this.since = { fl: 0, fp: 0, fn: 0 };
      this.nextAt = { fl: this._interval(this.o.catchFL), fp: this._interval(this.o.catchFP), fn: this._interval(this.o.catchFN) };
      this.trials = []; this.cur = null; this.lastPoint = -1;
    }
    _interval(n) { return n - 3 + Math.floor(this.r() * 7); }
    _pick(list) {
      const pool = list.length > 1 ? list.filter(p => p.id !== this.lastPoint) : list;
      const p = pool[Math.floor(this.r() * pool.length)];
      this.lastPoint = p.id; return p;
    }
    _startMain() {
      const thr = this.primary.map(p => Math.max(0, p.sc.thr)).sort((a, b) => b - a);
      this.ref = thr.length >= 2 ? thr[1] : thr.length ? thr[0] : this.o.startDb;      // second-highest primary point
      const bs = this.bs.found || { x: temporalSign(this.o.eye) * BLIND_SPOT.x, y: BLIND_SPOT.y };
      const e0 = Math.hypot(9, 9);
      this.points.forEach(p => {
        p.expected = this.ref - this.o.slope * (p.ecc - e0);
        p.screenDb = clamp(Math.round(p.expected - this.o.screenOffset), 0, this.o.maxDb);
        p.nearBS = Math.hypot(p.x - bs.x, p.y - bs.y) < 4.5;
        if (p.isPrimary) { p.thr = p.sc.thr; p.state = 'done'; }
        else if (this.o.strategy === 'threshold') { p.sc = new Staircase(clamp(Math.round(p.expected), 0, this.o.maxDb), this.o.maxDb); p.state = 'active'; }
        else { p.stage = 'screen'; p.misses = 0; p.state = 'active'; }
      });
      this.phase = 'main';
    }
    _catch() {
      if (this.bs.found && this.since.fl >= this.nextAt.fl) {
        this.since.fl = 0; this.nextAt.fl = this._interval(this.o.catchFL);
        return { kind: 'fl', x: this.bs.found.x, y: this.bs.found.y, db: 0 };
      }
      if (this.since.fp >= this.nextAt.fp) {
        this.since.fp = 0; this.nextAt.fp = this._interval(this.o.catchFP);
        return { kind: 'fp', x: null, y: null, db: null };
      }
      if (this.since.fn >= this.nextAt.fn) {
        this.since.fn = 0; this.nextAt.fn = this._interval(this.o.catchFN);
        const c = this.points.filter(p => p.maxSeenDb != null && p.maxSeenDb >= 9 && !p.nearBS);
        if (c.length) { const p = c[Math.floor(this.r() * c.length)]; return { kind: 'fn', point: p.id, x: p.x, y: p.y, db: p.maxSeenDb - 9 }; }
      }
      return null;
    }
    next() {
      if (this.cur) return this.cur;
      if (this.phase === 'done') return null;
      if (this.phase === 'primary') {
        const open = this.primary.filter(p => !p.sc.done);
        const tasks = [];
        if (!this.bs.done) tasks.push('bs');
        if (open.length) tasks.push('primary');
        if (!tasks.length) { this._startMain(); return this.next(); }
        if (tasks[Math.floor(this.r() * tasks.length)] === 'bs') {
          const c = this.bsCands[this.bs.cand];
          return (this.cur = { kind: 'bs', x: c.x, y: c.y, db: 0 });
        }
        const p = this._pick(open);
        return (this.cur = { kind: 'stim', point: p.id, x: p.x, y: p.y, db: p.sc.level });
      }
      const c = this._catch(); if (c) return (this.cur = c);
      const open = this.points.filter(p => p.state !== 'done');
      if (!open.length) { this.phase = 'done'; return null; }
      const p = this._pick(open);
      const db = p.sc ? p.sc.level : (p.stage === 'screen' ? p.screenDb : 0);
      return (this.cur = { kind: 'stim', point: p.id, x: p.x, y: p.y, db });
    }
    /** Record a press that was not a response to a flash: 'stray' (no flash on screen), 'anticipation' (< 150 ms after onset), 'late'. */
    notePress(type) { if (type in this.press) this.press[type]++; }
    /** Throw away the current trial (anticipatory press): the point is simply presented again later. */
    discard() { if (this.cur) { this.cur = null; this.discarded++; } }
    respond(seen, rt) {
      const c = this.cur; if (!c) return;
      this.cur = null; seen = !!seen;
      this.trials.push(Object.assign({}, c, { seen, rt: rt == null ? null : rt, phase: this.phase }));
      if (c.kind === 'bs') {
        this.bs.shown++; if (seen) this.bs.seen++;
        if (this.bs.seen >= 1) {
          this.bs.cand++; this.bs.seen = this.bs.shown = 0;
          if (this.bs.cand >= this.bsCands.length) this.bs.done = true;
        } else if (this.bs.shown >= 2) { this.bs.found = this.bsCands[this.bs.cand]; this.bs.done = true; }
        return;
      }
      if (c.kind === 'fl') { this.catch.fl[1]++; if (seen) this.catch.fl[0]++; return; }
      if (c.kind === 'fp') { this.catch.fp[1]++; if (seen) this.catch.fp[0]++; return; }
      if (c.kind === 'fn') { this.catch.fn[1]++; if (!seen) this.catch.fn[0]++; return; }
      const p = this.points[c.point]; p.n++;
      if (seen) p.maxSeenDb = Math.max(p.maxSeenDb == null ? -1 : p.maxSeenDb, c.db);
      if (this.phase === 'main') { this.since.fl++; this.since.fp++; this.since.fn++; }
      if (p.sc && !p.sc.done) { p.sc.respond(seen); if (p.sc.done) { p.thr = p.sc.thr; p.state = 'done'; } }
      else if (p.stage === 'screen') {
        if (seen) { p.result = 'seen'; p.state = 'done'; }
        else if (++p.misses >= 2) p.stage = 'max';
      } else if (p.stage === 'max') { p.result = seen ? 'relative' : 'absolute'; p.state = 'done'; }
    }
    get progress() {
      const n = this.points.length; if (!n) return 1;
      return this.points.filter(p => p.state === 'done').length / n;
    }
    results() {
      const o = this.o;
      const pts = this.points.map(p => {
        let status = 'untested', dev = null;
        const thr = p.thr != null ? p.thr : null;
        if (p.state === 'done') {
          if (thr != null) {
            dev = p.expected != null ? round(Math.max(thr, 0) - p.expected, 1) : null;
            if (o.strategy === 'threshold') status = thr < 0 ? 'absolute' : (dev != null && dev <= o.defectDev ? 'relative' : 'seen');
            else status = thr < 0 ? 'absolute' : (thr >= p.screenDb ? 'seen' : 'relative');
          } else status = p.result;
        }
        return { x: p.x, y: p.y, ecc: round(p.ecc, 1), status, thr, expected: p.expected != null ? round(p.expected, 1) : null,
          dev, screenDb: p.screenDb != null ? p.screenDb : null, n: p.n, nearBS: !!p.nearBS, primary: !!p.isPrimary };
      });
      const rate = a => (a[1] ? a[0] / a[1] : null);
      const rel = { fl: this.catch.fl, fp: this.catch.fp, fn: this.catch.fn, flRate: rate(this.catch.fl), fpCatchRate: rate(this.catch.fp), fnRate: rate(this.catch.fn) };
      // False positives: presses on blank catch trials + presses with no flash on screen + presses too fast to be a response.
      // Every trial is followed by a pause in which a press is a false positive, so opportunities = trials + discarded + catch trials.
      rel.stray = this.press.stray; rel.anticipations = this.press.anticipation; rel.late = this.press.late;
      rel.fpEvents = this.catch.fp[0] + this.press.stray + this.press.anticipation;
      rel.fpOpp = this.catch.fp[1] + this.trials.length + this.discarded;
      rel.fpRate = rel.fpOpp ? rel.fpEvents / rel.fpOpp : null;
      rel.flags = [];
      if (!this.bs.found) rel.flags.push('blind spot not found – fixation not monitored');
      if (rel.flRate != null && rel.flRate > 0.2 && rel.fl[0] >= 2) rel.flags.push('fixation losses > 20%');
      if ((rel.fpRate != null && rel.fpRate > 0.15 && rel.fpEvents >= 3) || (rel.fpCatchRate != null && rel.fpCatchRate > 0.33 && rel.fp[0] >= 2))
        rel.flags.push(`false positives ${Math.round(100 * rel.fpRate)}% (presses without a flash; limit 15%)`);
      if (rel.fnRate != null && rel.fnRate > 0.33 && rel.fn[0] >= 2) rel.flags.push('false negatives > 33%');
      rel.reliable = rel.flags.length === 0;
      const summary = summariseField(pts, o.eye);
      return { eye: o.eye, strategy: o.strategy, ref: this.ref, blindSpot: this.bs.found, points: pts, notTested: this.notTested,
        reliability: rel, summary, complete: this.phase === 'done', nTrials: this.trials.length };
    }
  }

  /**
   * Classifies every press during the field test (times in ms, any clock):
   *   seen         – inside a flash's response window, at least minRt after onset
   *   anticipation – inside a window but faster than minRt (150 ms): too fast to be a response to the flash → false positive, trial discarded
   *   fp           – inside the window of a blank catch trial → false positive
   *   late         – within lateMs after a window closed with no response: a slow genuine response, ignored (not counted twice)
   *   stray        – any other press (no flash on screen) → false positive
   *   debounce     – within debounceMs of the previous press (double click, key bounce) → ignored
   * The response window adapts to the patient: 1500 ms at first; after 6 responses mean + 3 SD + 200 ms, kept within 1000–1500 ms.
   */
  class PressMonitor {
    constructor(o) {
      this.o = Object.assign({ minRt: 150, debounceMs: 120, lateMs: 350, maxWin: 1500, minWin: 1000 }, o);
      this.rts = []; this.win = null; this.lastPress = -1e12; this.lastMiss = null;
      this.counts = { seen: 0, anticipation: 0, fp: 0, late: 0, stray: 0, debounce: 0 };
      this.fpTimes = [];
    }
    windowMs() {
      const r = this.rts; if (r.length < 6) return this.o.maxWin;
      const m = r.reduce((s, v) => s + v, 0) / r.length;
      const sd = Math.sqrt(r.reduce((s, v) => s + (v - m) * (v - m), 0) / (r.length - 1));
      return clamp(Math.round(m + 3 * sd + 200), this.o.minWin, this.o.maxWin);
    }
    open(t, kind) { this.win = { onset: t, kind, len: this.windowMs() }; this.lastMiss = null; return this.win.len; }
    /** Abandon the open window without scoring it (test paused). */
    abort() { this.win = null; this.lastMiss = null; }
    /** The window ended without a response. */
    close(t) { if (this.win) { this.win = null; this.lastMiss = t; } }
    press(t) {
      const gap = t - this.lastPress; this.lastPress = t;
      if (gap < this.o.debounceMs) { this.counts.debounce++; return { type: 'debounce' }; }
      const w = this.win;
      if (w && t - w.onset > w.len) { this.win = null; this.lastMiss = w.onset + w.len; }
      if (w && t - w.onset <= w.len) {
        const rt = t - w.onset; this.win = null;
        if (w.kind === 'fp') return this._fp('fp', t, rt);
        if (rt < this.o.minRt) return this._fp('anticipation', t, rt);
        if (w.kind === 'stim' || w.kind === 'fn') { this.rts.push(rt); if (this.rts.length > 40) this.rts.shift(); }
        this.counts.seen++; return { type: 'seen', rt };
      }
      if (this.lastMiss != null && t - this.lastMiss <= this.o.lateMs) { this.lastMiss = null; this.counts.late++; return { type: 'late' }; }
      return this._fp('stray', t);
    }
    _fp(type, t, rt) { this.counts[type]++; this.fpTimes.push(t); return { type, rt }; }
    /** Number of false-positive presses in the last spanMs. */
    recentFp(t, spanMs) { return this.fpTimes.filter(x => t - x <= spanMs).length; }
  }

  function summariseField(pts, eye) {
    const valid = pts.filter(p => p.status !== 'untested' && !p.nearBS);
    const isDef = p => p.status === 'relative' || p.status === 'absolute';
    const grp = f => {
      const s = valid.filter(f), d = s.filter(isDef);
      const devs = s.map(p => p.dev).filter(v => v != null);
      return { n: s.length, defects: d.length, absolute: d.filter(p => p.status === 'absolute').length,
        frac: s.length ? d.length / s.length : null, meanDev: devs.length ? round(devs.reduce((a, b) => a + b, 0) / devs.length, 1) : null };
    };
    const ts = temporalSign(eye);
    const q = {
      supL: grp(p => p.y > 0 && p.x < 0), supR: grp(p => p.y > 0 && p.x > 0),
      infL: grp(p => p.y < 0 && p.x < 0), infR: grp(p => p.y < 0 && p.x > 0)
    };
    const h = { left: grp(p => p.x < 0), right: grp(p => p.x > 0), sup: grp(p => p.y > 0), inf: grp(p => p.y < 0),
      central: grp(p => p.ecc < 12), peripheral: grp(p => p.ecc >= 20) };
    const all = grp(() => true);
    const F = g => (g.frac == null ? 0 : g.frac);
    const side = x => (x < 0 ? 'left' : 'right');
    const nasTemp = s => ((s === 'right') === (ts > 0) ? 'temporal' : 'nasal');
    let pattern;
    if (!valid.length) pattern = 'Not enough points tested';
    else if (all.defects === 0) pattern = 'No field defect detected';
    else if (F(all) < 0.08 && all.absolute <= 1) pattern = `No significant field defect (${all.defects} isolated point${all.defects > 1 ? 's' : ''})`;
    else if (F(h.left) >= 0.6 && F(h.right) <= 0.15) pattern = `Left hemianopic defect (${nasTemp('left')} hemifield) – respects the vertical meridian`;
    else if (F(h.right) >= 0.6 && F(h.left) <= 0.15) pattern = `Right hemianopic defect (${nasTemp('right')} hemifield) – respects the vertical meridian`;
    else if (F(h.sup) >= 0.6 && F(h.inf) <= 0.15) pattern = 'Superior altitudinal defect – respects the horizontal meridian';
    else if (F(h.inf) >= 0.6 && F(h.sup) <= 0.15) pattern = 'Inferior altitudinal defect – respects the horizontal meridian';
    else {
      const qs = Object.entries(q).filter(([, g]) => F(g) >= 0.6);
      const others = Object.entries(q).filter(([, g]) => F(g) < 0.6);
      const name = { supL: 'Superior left', supR: 'Superior right', infL: 'Inferior left', infR: 'Inferior right' };
      if (qs.length === 1 && others.every(([, g]) => F(g) <= 0.2)) {
        const k = qs[0][0];
        pattern = `${name[k]} quadrantic defect (${nasTemp(side(k.endsWith('L') ? -1 : 1))})`;
      } else if (F(h.peripheral) >= 0.5 && F(h.central) <= 0.15) pattern = 'Peripheral constriction (central field spared)';
      else if (F(all) >= 0.6) pattern = 'Generalised depression of the field';
      else pattern = `Localised / scattered defects (${all.defects} of ${all.n} points)`;
    }
    return { quadrants: q, hemifields: h, all, pattern };
  }

  return {
    DEG, round, clamp, rng, shuffle, CARD_MM,
    optotypeMm, snellen, acuityLines, AcuityTest, ORIENT_NAMES,
    srgbEncode, srgbDecode, uvY2lin, lin2uvY, inGamut, lin2rgb8, COPUNCTAL, confusionDir,
    PLATE_LEVELS, PLATE, buildPlates, scorePlate, scoreColour, AXIS_NAME,
    grid242, temporalSign, degToMm, stimRadiusMm, fieldLayout, fieldLevel, FIELD_BG_LIN, Staircase, FieldEngine, PressMonitor,
    summariseField, GOLDMANN_III
  };
});
