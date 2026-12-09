/*
 * app.js — Vision Test: patient details, screen calibration, visual acuity / colour vision / visual field
 * tests, results, PNG report and CSV export. Logic lives in vision.js, drawing in draw.js.
 */
(function () {
  'use strict';
  const V = window.Vision, D = window.VDraw;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fx = (v, d) => (v == null || !isFinite(v)) ? '–' : Number(v).toFixed(d);
  const sgn = v => (v > 0 ? '+' : '') + fx(v, 2);
  const rand = (a, b) => a + Math.random() * (b - a);
  const dpr = () => window.devicePixelRatio || 1;

  const EYE = { R: 'Right eye', L: 'Left eye', B: 'Both eyes' };
  const EYE_SHORT = { R: 'RE', L: 'LE', B: 'BE' };
  const EYE_ORDER = ['R', 'L', 'B'];
  const TEST_NAME = { acuity: 'Visual acuity', colour: 'Colour vision', field: 'Visual field' };

  /* ---------------- device ---------------- */
  const UA = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
  const isMobile = isIOS || /Android|Mobile|Silk|Kindle/.test(UA);
  const isComputer = /[?&]computer=1/.test(location.search) ||
    (!isMobile && matchMedia('(pointer: fine)').matches && Math.min(screen.width, screen.height) >= 600);

  /* ---------------- generic UI helpers ---------------- */
  function show(screen) {
    document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === screen));
    $('btn-home').classList.toggle('hidden', screen === 'screen-patient' || screen === 'screen-menu');
    window.scrollTo(0, 0);
  }
  let toastTimer = null;
  function toast(msg, ms) {
    const t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms || 2800);
  }
  let wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on && navigator.wakeLock && !wakeLock) wakeLock = await navigator.wakeLock.request('screen');
      else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch (e) { /* not supported */ }
  }
  document.querySelectorAll('.seg').forEach(seg => {
    seg.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      seg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      seg.classList.remove('invalid');
      const n = seg.dataset.name;
      if (n === 'ac-dist') { $('ac-dist-other').classList.toggle('hidden', b.dataset.v !== 'other'); if (b.dataset.v === 'other') $('ac-dist-other').focus(); }
      if (n && n.startsWith('ac-')) updateAcRange();
      if (n === 'fd-dist') updateFieldCover();
    });
  });
  const segValue = name => { const b = document.querySelector(`.seg[data-name="${name}"] button.on`); return b ? b.dataset.v : ''; };
  function setSeg(name, v) { document.querySelectorAll(`.seg[data-name="${name}"] button`).forEach(b => b.classList.toggle('on', b.dataset.v === v)); }
  const distText = m => (m < 1 ? Math.round(m * 100) + ' cm' : (Math.round(m * 100) / 100) + ' m');
  const coverText = eye => (eye === 'B' ? 'Keep <b>both eyes open</b>.' : `Cover the <b>${eye === 'R' ? 'LEFT' : 'RIGHT'} eye</b> with the palm or an occluder (do not press on the eye).`);

  /* ---------------- session (kept for this browser tab only) ---------------- */
  const S = { patient: null, acuity: {}, colour: {}, field: {} };
  const SKEY = 'visionTest.session.v1';
  function saveSession() { try { sessionStorage.setItem(SKEY, JSON.stringify(S)); } catch (e) { /* storage full / private */ } }
  try { const s = JSON.parse(sessionStorage.getItem(SKEY) || 'null'); if (s && s.patient) Object.assign(S, s); } catch (e) { /* ignore */ }

  /* ---------------- patient ---------------- */
  function readPatient() {
    const err = [];
    const name = $('p-name').value.trim(), age = $('p-age').value.trim(), hid = $('p-id').value.trim();
    const gender = segValue('gender');
    $('p-name').classList.toggle('invalid', !name); if (!name) err.push('name');
    const ageOk = age !== '' && +age >= 0 && +age <= 120;
    $('p-age').classList.toggle('invalid', !ageOk); if (!ageOk) err.push('age (0–120)');
    $('p-id').classList.toggle('invalid', !hid); if (!hid) err.push('hospital ID');
    document.querySelector('.seg[data-name="gender"]').classList.toggle('invalid', !gender); if (!gender) err.push('gender');
    if (err.length) { $('form-error').textContent = 'Please enter: ' + err.join(', ') + '.'; return null; }
    $('form-error').textContent = '';
    return { name, age: +age, hid, gender, dx: $('p-dx').value.trim(), specs: segValue('specs') || 'None' };
  }
  function fillPatient(p) {
    $('p-name').value = p.name; $('p-age').value = p.age; $('p-id').value = p.hid; $('p-dx').value = p.dx || '';
    setSeg('gender', p.gender); setSeg('specs', p.specs);
  }
  $('patient-form').addEventListener('submit', e => {
    e.preventDefault();
    const p = readPatient(); if (!p) return;
    S.patient = p; saveSession(); renderMenu(); show('screen-menu');
  });
  $('btn-edit-patient').onclick = () => { fillPatient(S.patient); show('screen-patient'); };
  $('btn-new').onclick = () => {
    const any = ['acuity', 'colour', 'field'].some(k => Object.keys(S[k]).length);
    if (any && !confirm('Start a new patient? Results not yet saved or exported will be cleared.')) return;
    S.patient = null; S.acuity = {}; S.colour = {}; S.field = {}; saveSession();
    $('patient-form').reset(); setSeg('gender', ''); setSeg('specs', 'None'); $('save-msg').textContent = '';
    show('screen-patient');
  };
  $('btn-home').onclick = () => { if (S.patient) { renderMenu(); show('screen-menu'); } else show('screen-patient'); };

  /* ---------------- calibration ---------------- */
  const CAL_KEY = 'visionTest.calibration.v1';
  const sig = () => `${screen.width}x${screen.height}@${dpr().toFixed(2)}`;
  function getCal() {
    try { const c = JSON.parse(localStorage.getItem(CAL_KEY) || 'null'); if (c && c.sig === sig() && c.pxPerMm > 1) return c; } catch (e) { /* ignore */ }
    return null;
  }
  let calAfter = null, calPortrait = false;
  function openCal(after) {
    calAfter = after || null;
    const c = getCal(), est = c ? c.pxPerMm : (isMobile ? 160 : 96) / 25.4;
    const w0 = est * V.CARD_MM.w;
    calPortrait = w0 > innerWidth - 48;
    const sl = $('cal-slider');
    sl.min = Math.round(w0 * 0.5); sl.max = Math.round(w0 * 1.6); sl.value = w0.toFixed(1);
    updateCalShape(); show('screen-cal');
  }
  function updateCalShape() {
    const w = +$('cal-slider').value, h = w * V.CARD_MM.h / V.CARD_MM.w, card = $('cal-card');
    card.style.width = (calPortrait ? h : w) + 'px'; card.style.height = (calPortrait ? w : h) + 'px';
    card.classList.toggle('portrait', calPortrait);
    const k = w / V.CARD_MM.w;
    $('cal-info').textContent = `${k.toFixed(2)} px per mm (${(k * 25.4).toFixed(0)} px per inch)` + (calPortrait ? ' – card shown upright on this narrow screen.' : '');
  }
  $('cal-slider').addEventListener('input', updateCalShape);
  $('cal-minus').onclick = () => { $('cal-slider').value = +$('cal-slider').value - 0.5; updateCalShape(); };
  $('cal-plus').onclick = () => { $('cal-slider').value = +$('cal-slider').value + 0.5; updateCalShape(); };
  $('btn-cal').onclick = () => openCal(() => { renderMenu(); show('screen-menu'); });
  $('btn-cal-cancel').onclick = () => { renderMenu(); show('screen-menu'); };
  $('btn-cal-save').onclick = () => {
    const pxPerMm = +$('cal-slider').value / V.CARD_MM.w;
    try { localStorage.setItem(CAL_KEY, JSON.stringify({ pxPerMm, sig: sig(), date: new Date().toISOString() })); } catch (e) { /* ignore */ }
    toast('Screen calibrated');
    const f = calAfter; calAfter = null;
    if (f) f(); else { renderMenu(); show('screen-menu'); }
  };
  const needCal = then => { if (getCal()) return false; toast('First calibrate the screen size'); openCal(then); return true; };

  /* ---------------- menu ---------------- */
  function shortColour(sc) {
    if (!sc) return '';
    if (sc.demoRead === false) return 'invalid';
    if (!sc.redGreen && !sc.blueYellow) return 'normal';
    const a = [];
    if (sc.redGreen) a.push('red–green' + (sc.rgType && sc.rgType !== 'unclassified' ? ' (' + sc.rgType + ')' : ''));
    if (sc.blueYellow) a.push('blue–yellow');
    return a.join(' + ');
  }
  const shortPattern = p => p.replace(/ –.*$/, '').replace(/ \(.*$/, '');
  function renderMenu() {
    const p = S.patient; if (!p) return;
    $('menu-patient').textContent = `${p.name}, ${p.age} y, ${p.gender}`;
    $('menu-patient2').textContent = `ID ${p.hid}` + (p.dx ? ` · ${p.dx}` : '') + (p.specs !== 'None' ? ` · wears ${p.specs.toLowerCase()}` : '');
    const c = getCal();
    $('cal-status').innerHTML = c ? `<span class="cal-ok">Calibrated</span> · ${c.pxPerMm.toFixed(2)} px/mm` : 'Needed once per device (credit-card size).';
    $('btn-cal').textContent = c ? 'Redo' : 'Calibrate';
    const seq = (obj, f) => EYE_ORDER.filter(e => obj[e]).map(e => f(obj[e], e)).join(' · ');
    $('sum-acuity').innerHTML = seq(S.acuity, (r, e) => `${EYE_SHORT[e]} ${r.logMAR != null ? r.snellen.m : 'stopped'}`);
    $('sum-colour').innerHTML = seq(S.colour, (r, e) => { const t = shortColour(r.score); return `${EYE_SHORT[e]} <span class="${t === 'normal' ? '' : 'bad'}">${t}</span>`; });
    $('sum-field').innerHTML = seq(S.field, (r, e) => `${EYE_SHORT[e]} <span class="${/^No /.test(r.summary.pattern) ? '' : 'bad'}">${esc(shortPattern(r.summary.pattern))}</span>`);
    $('field-device-note').classList.toggle('hidden', isComputer);
    $('card-field').classList.toggle('disabled', !isComputer);
  }

  /* ---------------- eye sequence / step screen ---------------- */
  let run = null;          // { test, seq: ['R','L'], i, opts }
  let stepGo = null;
  function stepScreen(title, html, goLabel, onGo) {
    $('step-title').textContent = title;
    $('step-body').innerHTML = html;
    $('step-go').textContent = goLabel;
    $('step-go').classList.toggle('hidden', !onGo);
    stepGo = onGo;
    show('screen-step');
  }
  $('step-go').onclick = () => { if (stepGo) stepGo(); };
  $('step-cancel').onclick = () => { run = null; renderMenu(); show('screen-menu'); };
  function startSequence(test, seqCode, opts) {
    run = { test, seq: seqCode === 'RL' ? ['R', 'L'] : [seqCode], i: 0, opts };
    introEye();
  }
  function introEye() {
    const eye = run.seq[run.i], t = run.test;
    let body = `<p>${coverText(eye)}</p>`;
    if (t === 'acuity') body += `<p>Distance <b>${distText(run.opts.distM)}</b> from the eye to the screen. ${run.opts.distM <= 0.5 ? 'The patient taps the direction.' : 'The patient says the direction; the examiner presses the arrow.'}</p>
      <p class="muted small">Point the arrow the way the ${run.opts.optotype === 'C' ? 'gap of the C' : 'bars of the E'} point. Guess if unsure; use <b>Can't see</b> only when nothing is visible.</p>`;
    if (t === 'colour') body += '<p>Hold the screen at normal reading distance. Type the number on each plate or press <b>Nothing</b>.</p>';
    if (t === 'field') body += `<p>Sit with this eye <b>${run.opts.distMm / 10} cm</b> from the centre of the screen. The test opens full screen.</p>
      <p>Look only at the <b>orange dot</b>. Press <b>SPACE</b> or click whenever you see a flash. <b>Esc</b> pauses.</p>`;
    stepScreen(`${TEST_NAME[t]} – ${EYE[eye]}`, body, 'Start', () => {
      if (t === 'acuity') beginAcuity(eye); else if (t === 'colour') beginColour(eye); else beginField(eye);
    });
  }
  function afterEye(resultHtml) {
    const eye = run.seq[run.i];
    run.i++;
    const more = run.i < run.seq.length;
    let html = resultHtml;
    if (more) html += `<p class="mt"><b>Next: ${EYE[run.seq[run.i]].toLowerCase()}.</b> ${coverText(run.seq[run.i])}</p>`;
    renderMenu(); saveSession();
    stepScreen(`${TEST_NAME[run.test]} – ${EYE[eye]}: result`, html, more ? `Start ${EYE[run.seq[run.i]].toLowerCase()}` : 'Done',
      more ? () => introEye() : () => { run = null; renderMenu(); show('screen-menu'); });
  }
  function overlay(id, on) {
    $(id).classList.toggle('hidden', !on);
    document.body.classList.toggle('running', on);
    keepAwake(on);
  }

  /* ======================================================================
   * Visual acuity
   * ==================================================================== */
  function acuityOpts() {
    const d = segValue('ac-dist');
    const distM = d === 'other' ? parseFloat($('ac-dist-other').value) : parseFloat(d);
    if (!(distM >= 0.25 && distM <= 8)) return null;
    return { distM, corr: segValue('ac-corr'), optotype: segValue('ac-opt') || 'E', crowding: segValue('ac-crowd') !== '0', seq: segValue('ac-eyes') || 'RL' };
  }
  const acAvailEstimate = () => Math.min(innerWidth - 16, innerHeight - 290);
  function updateAcRange() {
    const o = acuityOpts(), cal = getCal(), box = $('ac-range');
    $('ac-error').textContent = '';
    if (!o || !cal) { box.classList.add('hidden'); return; }
    const L = V.acuityLines({ distM: o.distM, pxPerMm: cal.pxPerMm, dpr: dpr(), availPx: acAvailEstimate(), crowding: o.crowding });
    box.classList.remove('hidden', 'warn');
    if (!L.lines.length) {
      box.classList.add('warn');
      box.innerHTML = L.tooSmall != null && L.tooBig == null ? 'At this distance the optotypes are too small for this screen. Choose a shorter distance.'
        : 'At this distance even the largest optotype does not fit on this screen. Choose a shorter distance.';
      return;
    }
    const top = L.lines[0], bot = L.lines[L.lines.length - 1];
    let t = `Chart at ${distText(o.distM)}: <b>${V.snellen(top).m}</b> to <b>${V.snellen(bot).m}</b> (logMAR ${fx(top, 1)} to ${fx(bot, 1)}).`;
    if (L.tooSmall != null) { t += ` Smaller lines cannot be drawn sharply at this distance – for acuity better than ${V.snellen(bot).m} use a longer distance.`; box.classList.add('warn'); }
    else if (top < 1.0) { t += ` Largest line ${V.snellen(top).m}: for poorer vision use a shorter distance.`; }
    box.innerHTML = t;
  }
  $('ac-dist-other').addEventListener('input', updateAcRange);
  $('btn-acuity').onclick = function openAcuity() {
    if (needCal(openAcuity)) return;
    if (!segValue('ac-dist')) setSeg('ac-dist', isMobile ? '0.4' : '3');
    updateAcRange(); show('screen-acuity');
  };
  $('btn-ac-start').onclick = () => {
    const o = acuityOpts();
    if (!o) { $('ac-error').textContent = 'Enter a viewing distance between 0.25 and 8 m.'; return; }
    startSequence('acuity', o.seq, o);
  };

  let ac = null;
  function sizeCanvas(canvas, box) {
    const w = box.clientWidth, h = box.clientHeight, k = dpr();
    canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
    return { w, h, k, ctx: canvas.getContext('2d') };
  }
  function beginAcuity(eye) {
    const o = run.opts, cal = getCal();
    overlay('run-acuity', true);
    const g = sizeCanvas($('ac-canvas'), $('ac-stage'));
    const L = V.acuityLines({ distM: o.distM, pxPerMm: cal.pxPerMm, dpr: g.k, availPx: Math.min(g.w, g.h) - 16, crowding: o.crowding });
    if (!L.lines.length) { overlay('run-acuity', false); toast('The chart does not fit at this distance – change the distance.', 4000); show('screen-acuity'); return; }
    ac = { eye, o, cal, L, g, test: new V.AcuityTest(L.lines), busy: false, start: new Date() };
    acShow();
  }
  function acClear() { const { ctx, w, h, k } = ac.g; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w * k, h * k); }
  function acShow() {
    const t = ac.test.next();
    if (!t) return acFinish();
    acClear();
    const { ctx, w, h, k } = ac.g;
    const hPx = V.optotypeMm(t.logMAR, ac.o.distM) * ac.cal.pxPerMm * k;
    D.drawOptotype(ctx, Math.round(w * k / 2), Math.round(h * k / 2), hPx, t.orient, ac.o.optotype, ac.o.crowding);
    $('ac-info').textContent = `${EYE[ac.eye]} · ${V.snellen(t.logMAR).m} line` + (t.phase === 'full' ? ` · ${t.item}/5` : '');
  }
  function acAnswer(o) {
    if (!ac || ac.busy) return;
    ac.test.respond(o < 0 ? null : o);
    ac.busy = true; acClear();
    setTimeout(() => { if (!ac) return; ac.busy = false; acShow(); }, 180);
  }
  document.querySelectorAll('.ac-pad button').forEach(b => b.addEventListener('click', () => acAnswer(+b.dataset.o)));
  $('ac-stop').onclick = () => { if (!ac) return; ac.test.stop(); acFinish(); };
  function acFinish() {
    const a = ac; ac = null;
    overlay('run-acuity', false);
    const r = a.test.result();
    if (!r) { toast('Stopped before a result was reached', 3500); afterEye('<p class="empty">No result (stopped early).</p>'); return; }
    S.acuity[a.eye] = Object.assign({ eye: a.eye, date: a.start.toISOString(), distM: a.o.distM, corr: a.o.corr, optotype: a.o.optotype,
      crowding: a.o.crowding, pxPerMm: a.cal.pxPerMm, chartTop: a.L.lines[0], chartBottom: a.L.lines[a.L.lines.length - 1], tooSmall: a.L.tooSmall,
      trials: a.test.trials.map(t => ({ phase: t.phase, logMAR: t.logMAR, mm: V.round(V.optotypeMm(t.logMAR, a.o.distM), 2), orient: t.orient, answer: t.answer, correct: t.correct })) }, r);
    afterEye(acuityResultHtml(S.acuity[a.eye]));
  }
  function acuityNotes(r) {
    const n = [];
    if (r.worseThanChart) n.push(`worse than ${V.snellen(r.chartTop).m} – test counting fingers / hand movements`);
    if (r.chartFloor) n.push(`read the smallest line possible at ${distText(r.distM)} – acuity may be better (use a longer distance)`);
    if (r.stopped) n.push('stopped early');
    return n;
  }
  function acuityResultHtml(r) {
    const n = acuityNotes(r);
    return `<div class="tiles"><div class="tile"><div class="v">${r.snellen.m}</div><div class="k">Snellen (metres)</div></div>
      <div class="tile"><div class="v">${r.snellen.ft}</div><div class="k">Snellen (feet)</div></div>
      <div class="tile"><div class="v">${fx(r.logMAR, 2)}</div><div class="k">logMAR (letter score)</div></div>
      <div class="tile"><div class="v">${fx(r.snellen.decimal, 2)}</div><div class="k">Decimal</div></div></div>
      <p class="small muted">Lines read: ${r.lines.map(l => `${V.snellen(l.logMAR).m} ${l.correct}/${l.n}`).join(", ")} · ${distText(r.distM)} · ${r.optotype === 'C' ? 'Landolt C' : 'Tumbling E'}${r.crowding ? ', crowded' : ''} · ${esc(r.corr)}</p>
      ${n.map(x => `<p class="note">${esc(x)}</p>`).join('')}`;
  }

  /* ======================================================================
   * Colour vision
   * ==================================================================== */
  $('btn-colour').onclick = () => show('screen-colour');
  $('btn-cv-start').onclick = () => startSequence('colour', segValue('cv-eyes') || 'RL', {});
  let cv = null;
  function beginColour(eye) {
    overlay('run-colour', true);
    cv = { eye, plates: V.buildPlates(1 + Math.floor(Math.random() * 2147483646)), idx: 0, responses: [], rts: [], answer: '', busy: false, start: new Date() };
    cvShow();
  }
  function cvShow() {
    const p = cv.plates[cv.idx], st = $('cv-stage');
    cv.answer = ''; $('cv-answer').innerHTML = '&nbsp;';
    $('cv-info').textContent = `${EYE[cv.eye]} · plate ${cv.idx + 1} of ${cv.plates.length}`;
    const size = Math.max(160, Math.floor(Math.min(st.clientWidth - 24, st.clientHeight - 12, 480)));
    D.drawPlate($('cv-canvas'), p, size);
    cv.t0 = performance.now(); cv.busy = false;
  }
  function cvKey(k) {
    if (!cv || cv.busy) return;
    if (/^[0-9]$/.test(k)) { if (cv.answer.length < 2) cv.answer += k; }
    else if (k === 'del') cv.answer = cv.answer.slice(0, -1);
    else if (k === 'none') return cvSubmit('');
    else if (k === 'ok') { if (!cv.answer) { toast('Type the number you see, or press Nothing'); return; } return cvSubmit(cv.answer); }
    $('cv-answer').innerHTML = cv.answer ? esc(cv.answer) : '&nbsp;';
  }
  function cvSubmit(ans) {
    cv.responses[cv.idx] = ans; cv.rts[cv.idx] = V.round((performance.now() - cv.t0) / 1000, 2);
    cv.idx++;
    if (cv.idx >= cv.plates.length) return cvFinish(false);
    cv.busy = true;
    const c = $('cv-canvas'); c.getContext('2d').clearRect(0, 0, c.width, c.height);
    $('cv-answer').innerHTML = '&nbsp;';
    setTimeout(() => { if (cv) cvShow(); }, 280);
  }
  document.querySelectorAll('.cv-pad button').forEach(b => b.addEventListener('click', () => cvKey(b.dataset.k)));
  $('cv-stop').onclick = () => { if (cv) cvFinish(true); };
  function cvFinish(stopped) {
    const c = cv; cv = null;
    overlay('run-colour', false);
    if (!c.responses.length) { afterEye('<p class="empty">No result (stopped before the first plate).</p>'); return; }
    const score = V.scoreColour(c.plates, c.responses);
    S.colour[c.eye] = { eye: c.eye, date: c.start.toISOString(), stopped, score, rts: c.rts };
    afterEye(colourResultHtml(S.colour[c.eye]));
  }
  function colourResultHtml(r) {
    const sc = r.score, normal = !sc.redGreen && !sc.blueYellow && sc.demoRead !== false;
    return `<p class="pattern ${normal ? '' : 'bad'}">${esc(sc.text)}</p>
      <p class="small muted">${sc.nCorrect} of ${sc.nPlates} plates correct · errors on red (protan) axis ${sc.errors.protan}/3, green (deutan) axis ${sc.errors.deutan}/3, blue–yellow axis ${sc.errors.tritan}/3${r.stopped ? ' · stopped early' : ''}</p>
      ${plateTable(sc)}`;
  }
  function plateTable(sc) {
    const rows = sc.items.map(x => {
      const p = x.plate;
      const what = p.kind === 'demo' ? 'Demonstration' : p.kind === 'classify' ? 'Classification (protan / deutan digit)' : `${V.AXIS_NAME[p.type]}, ${p.level}`;
      return `<tr><td>${p.n}</td><td>${esc(what)}</td><td class="num">${p.answer}</td><td class="num">${x.response === '' ? '–' : esc(x.response)}</td><td>${x.correct ? '✓' : '<span class="bad">✗</span>'}</td></tr>`;
    }).join('');
    return `<table class="res mt"><tr><th>#</th><th>Plate</th><th>Shown</th><th>Answer</th><th></th></tr>${rows}</table>`;
  }

  /* ======================================================================
   * Visual field (computer only)
   * ==================================================================== */
  const STIM_MS = 200;               // response window: V.PressMonitor (1000–1500 ms, adapts to the patient)
  function fieldOpts() { return { seq: segValue('fd-eyes') || 'RL', strategy: segValue('fd-strat') || 'screen', distMm: 10 * (+segValue('fd-dist') || 30) }; }
  function updateFieldCover() {
    const cal = getCal(), o = fieldOpts(), box = $('fd-cover');
    if (!cal) { box.classList.add('hidden'); return; }
    const lay = V.fieldLayout({ wPx: screen.width, hPx: screen.height, pxPerMm: cal.pxPerMm, distMm: o.distMm, eye: 'R' });
    box.classList.remove('hidden');
    box.classList.toggle('warn', lay.nFit < 46);
    box.innerHTML = `Screen ${fx(screen.width / cal.pxPerMm / 10, 1)} × ${fx(screen.height / cal.pxPerMm / 10, 1)} cm at ${o.distMm / 10} cm covers about
      <b>±${Math.floor(lay.maxH)}°</b> horizontally and <b>±${Math.floor(lay.maxV)}°</b> vertically: <b>${lay.nFit} of 54</b> test points.` +
      (lay.nFit < 54 ? ' Points beyond the screen edge are marked “not tested”; sit closer or use a larger screen to cover them.' : '');
  }
  $('btn-field').onclick = function openField() {
    if (!isComputer) { toast('The visual field test runs on a computer (laptop or desktop).', 4000); return; }
    if (needCal(openField)) return;
    updateFieldCover(); show('screen-field');
  };
  $('btn-fd-start').onclick = () => startSequence('field', fieldOpts().seq, fieldOpts());

  let fd = null;
  const fdCanvas = $('fd-canvas');
  async function beginField(eye) {
    if (!getCal()) { toast('Calibrate the screen first'); openCal(() => { updateFieldCover(); show('screen-field'); }); return; }
    overlay('run-field', true);
    try { if (!document.fullscreenElement && document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); }
    catch (e) { /* fullscreen refused: run in the window */ }
    await new Promise(r => setTimeout(r, 400));
    const cal = getCal();
    fd = { eye, opts: run.opts, cal, state: 'intro', awaiting: false, reminders: 0, lastReminder: -1e12, start: new Date(), activeMs: 0, runSince: null };
    fd.engine = null; fd.levels = {};
    fdLayout(); fdBase();
    fdMsg(fdIntroText() + fdSizeWarning());
  }
  const fdIntroText = () => `<b>${EYE[fd.eye].toUpperCase()}</b> – the ${fd.eye === 'R' ? 'left' : 'right'} eye covered.<br>Keep looking at the <b>orange dot</b>.<br>
      Press <b>SPACE</b> or click whenever you see a flash of light.<br>
      Press <b>only</b> when you see one – presses without a flash are counted.<br><br>Press <b>SPACE</b> to start.`;
  // The test needs enough screen: at least 20 of the 54 points and the blind spot (for fixation monitoring).
  function fdSizeWarning() {
    const lay = fd.layout, ts = V.temporalSign(fd.eye);
    if (lay.nFit >= 20 && lay.fits(ts * 15, -1.5)) return '';
    return `<br><br><b>The window is too small</b> (${lay.nFit} of 54 points fit${lay.fits(ts * 15, -1.5) ? '' : ', blind spot outside'}). Make the browser full screen (F11) or sit closer, then press SPACE.`;
  }
  function fdLayout() {
    const W = innerWidth, H = innerHeight, k = dpr();
    fdCanvas.width = Math.round(W * k); fdCanvas.height = Math.round(H * k);
    fd.ctx = fdCanvas.getContext('2d'); fd.ctx.setTransform(k, 0, 0, k, 0, 0);
    fd.W = W; fd.H = H;
    fd.layout = V.fieldLayout({ wPx: W, hPx: H, pxPerMm: fd.cal.pxPerMm, distMm: fd.opts.distMm, eye: fd.eye });
  }
  function fdMsg(html) { const m = $('fd-msg'); m.innerHTML = html || ''; m.classList.toggle('hidden', !html); }
  function level(db) { return fd.levels[db] || (fd.levels[db] = V.fieldLevel(db)); }
  function fdBase() {
    const { ctx, W, H } = fd, bg = level(0).bg8;
    ctx.fillStyle = `rgb(${bg},${bg},${bg})`; ctx.fillRect(0, 0, W, H);
    const [cx, cy] = fd.layout.toPx(0, 0), k = fd.cal.pxPerMm * fd.opts.distMm * V.DEG;   // px per degree near the centre
    ctx.fillStyle = '#ff9a1f';
    ctx.beginPath(); ctx.arc(cx, cy, Math.max(3, 0.28 * k), 0, 2 * Math.PI); ctx.fill();
    for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      ctx.beginPath(); ctx.arc(cx + dx * 1.3 * k, cy + dy * 1.3 * k, Math.max(1.5, 0.1 * k), 0, 2 * Math.PI); ctx.fill();
    }
    const pct = Math.round(fd.engine ? fd.engine.progress * 100 : 0);
    ctx.fillStyle = `rgb(${bg + 22},${bg + 22},${bg + 22})`; ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText(`${pct}%   Esc = pause`, 12, H - 10);
  }
  function fdStim(t) {
    const [px, py] = fd.layout.toPx(t.x, t.y), r = fd.layout.radiusPx(t.x, t.y), v = level(t.db).v;
    fd.ctx.fillStyle = `rgb(${v},${v},${v})`;
    fd.ctx.beginPath(); fd.ctx.arc(px, py, r, 0, 2 * Math.PI); fd.ctx.fill();
  }
  function fdClearTimers() { clearTimeout(fd.winT); clearTimeout(fd.nextT); cancelAnimationFrame(fd.raf); }
  function fdSchedule(ms) { clearTimeout(fd.nextT); fd.nextAt = performance.now() + ms; fd.nextT = setTimeout(fdPresent, ms); }
  function fdPresent() {
    if (!fd || fd.state !== 'running') return;
    const t = fd.engine.next();
    if (!t) return fdFinish(false);
    fd.cur = t;
    if (t.kind === 'fp') { fd.onset = performance.now(); fd.awaiting = true; fd.winT = setTimeout(fdNoResponse, fd.mon.open(fd.onset, 'fp')); return; }
    fd.raf = requestAnimationFrame(() => {
      if (!fd || fd.state !== 'running' || fd.cur !== t) return;
      fdStim(t);
      fd.onset = performance.now(); fd.awaiting = true;
      const winMs = fd.mon.open(fd.onset, t.kind);
      const off = () => { if (!fd) return; if (performance.now() - fd.onset >= STIM_MS - 8) fdBase(); else fd.raf = requestAnimationFrame(off); };
      fd.raf = requestAnimationFrame(off);
      fd.winT = setTimeout(fdNoResponse, winMs);
    });
  }
  function fdNoResponse() {
    if (!fd || !fd.awaiting) return;
    fd.awaiting = false; fd.mon.close(performance.now()); fd.engine.respond(false);
    fdSchedule(rand(250, 650));
  }
  function fdPress() {
    if (!fd) return;
    if (fd.state === 'intro' || fd.state === 'paused') {
      if (fd.state === 'paused' && performance.now() - fd.pausedAt < 1200) return;   // a stray press must not dismiss the pause message at once
      return fdResume();
    }
    if (fd.state !== 'running') return;
    // every press is classified: response to a flash, too fast, blank catch trial, late, stray, or double click (V.PressMonitor)
    const now = performance.now(), res = fd.mon.press(now);
    switch (res.type) {
      case 'debounce': return;
      case 'late': fd.engine.notePress('late'); return;
      case 'seen': case 'fp':
        fd.awaiting = false; clearTimeout(fd.winT);
        fd.engine.respond(true, Math.round(res.rt));
        fdSchedule(rand(550, 1000));
        if (res.type === 'fp') fdFpCheck(now);
        return;
      case 'anticipation':                       // faster than any real response: false positive, the flash is shown again later
        fd.awaiting = false; clearTimeout(fd.winT);
        fd.engine.notePress('anticipation'); fd.engine.discard();
        fdSchedule(rand(800, 1300)); fdFpCheck(now);
        return;
      default:                                   // stray: no flash on screen
        fd.engine.notePress('stray');
        // keep the next flash away from a random press so it cannot be credited as "seen"
        if (fd.nextAt - now < 800) fdSchedule(rand(800, 1300));
        fdFpCheck(now);
    }
  }
  // Repeated presses without a flash: pause once in a while and remind the patient (counted as reminders).
  function fdFpCheck(now) {
    if (!fd || fd.state !== 'running') return;
    if (fd.mon.recentFp(now, 15000) >= 3 && now - fd.lastReminder > 60000) {
      fd.lastReminder = now; fd.reminders++;
      fdPause('You pressed when there was <b>no flash</b>.<br>Press <b>only</b> when you actually see a light – it is normal to miss many of them.<br><br>Press <b>SPACE</b> to continue.');
    }
  }
  function fdPause(msg) {
    if (!fd || fd.state !== 'running') return;
    fd.state = 'paused'; fd.pausedAt = performance.now(); fdClearTimers();
    if (fd.awaiting) { fd.awaiting = false; fd.mon.abort(); fd.engine.discard(); }   // the interrupted trial is repeated later
    if (fd.runSince) { fd.activeMs += performance.now() - fd.runSince; fd.runSince = null; }
    fdBase();
    fdMsg((typeof msg === 'string' ? msg : 'Paused.<br>Press <b>SPACE</b> to continue') + ' · <b>Q</b> to stop the test.');
  }
  async function fdResume() {
    if (fd.resuming) return;
    fd.resuming = true;
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        try { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); await new Promise(r => setTimeout(r, 350)); } catch (e) { /* stay windowed */ }
      }
    } finally { if (fd) fd.resuming = false; }
    if (!fd) return;
    if (fd.engine && (innerWidth < fd.W0 - 2 || innerHeight < fd.H0 - 2)) {
      // never continue in a smaller window: points near the edge would fall off the screen
      fdMsg(`Paused – the window is smaller than when the test started (${fd.W0} × ${fd.H0}).<br>Make it full screen again (F11), then press <b>SPACE</b> · <b>Q</b> stops the test.`);
      return;
    }
    if (innerWidth !== fd.W || innerHeight !== fd.H) fdLayout();
    if (!fd.engine) {
      const warn = fdSizeWarning();
      if (warn) { fdBase(); fdMsg(fdIntroText() + warn); return; }
      fd.engine = new V.FieldEngine({ points: fd.layout.points, eye: fd.eye, strategy: fd.opts.strategy, fitsFn: fd.layout.fits });
      fd.mon = new V.PressMonitor();
      fd.W0 = fd.W; fd.H0 = fd.H; fd.layout0 = fd.layout;
    }
    fd.state = 'running'; fd.runSince = performance.now();
    fdMsg(''); fdBase(); fdSchedule(900);
  }
  function fdFinish(stopped) {
    const f = fd; if (!f) return;
    fdClearTimers(); fd = null;
    if (f.runSince) f.activeMs += performance.now() - f.runSince;
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    fdMsg(''); overlay('run-field', false);
    if (!f.engine) { afterEye('<p class="empty">No result (stopped before the test started).</p>'); return; }
    const res = f.engine.results();
    if (!res.points.some(p => p.status !== 'untested')) { afterEye('<p class="empty">No result (stopped before any point was tested).</p>'); return; }
    S.field[f.eye] = Object.assign(res, { date: f.start.toISOString(), distMm: f.opts.distMm, stopped, durationS: Math.round(f.activeMs / 1000),
      maxH: V.round(f.layout0.maxH, 1), maxV: V.round(f.layout0.maxV, 1), screenCm: [V.round(f.W0 / f.cal.pxPerMm / 10, 1), V.round(f.H0 / f.cal.pxPerMm / 10, 1)],
      reminders: f.reminders, responseWindowMs: f.mon ? f.mon.windowMs() : null, pxPerMm: f.cal.pxPerMm });
    afterEye(fieldBlockHtml(S.field[f.eye], 'step'));
    drawFieldCanvases();
  }
  fdCanvas.addEventListener('mousedown', e => { if (e.button === 0) { e.preventDefault(); fdPress(); } });
  $('fd-msg').addEventListener('mousedown', e => { if (e.button === 0) { e.preventDefault(); fdPress(); } });
  $('run-field').addEventListener('contextmenu', e => e.preventDefault());
  document.addEventListener('visibilitychange', () => { if (document.hidden) fdPause(); });
  window.addEventListener('blur', () => fdPause());
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) fdPause(); });
  window.addEventListener('resize', () => { if (fd && fd.engine && fd.state === 'running' && (innerWidth < fd.W0 - 2 || innerHeight < fd.H0 - 2)) fdPause(); });

  function relText(r) {
    const a = x => (x[1] ? `${x[0]}/${x[1]}` : '–');
    const fp = r.fpOpp ? `${Math.round(100 * r.fpRate)}% (${r.fpEvents} of ${r.fpOpp}: ${r.fp[0]} on blank trials, ${r.stray} between flashes, ${r.anticipations} too fast)` : a(r.fp);
    return `Fixation losses ${a(r.fl)} · false positives ${fp} · false negatives ${a(r.fn)}`;
  }
  function fieldBlockHtml(r, where) {
    const s = r.summary, good = /^No /.test(s.pattern);
    const q = s.quadrants, qv = g => (g.n ? (r.strategy === 'threshold' && g.meanDev != null ? `${g.defects}/${g.n} (${g.meanDev > 0 ? '+' : ''}${g.meanDev} dB)` : `${g.defects}/${g.n}`) : '–');
    const legend = r.strategy === 'threshold'
      ? '<span><i style="background:#eee"></i>as expected</span><span><i style="background:#8f8f8f"></i>depressed</span><span><i style="background:#191919"></i>not seen at maximum (&lt;0)</span><span>numbers = threshold, dB</span>'
      : '<span><i style="background:#eee"></i>seen</span><span><i style="background:#969696"></i>relative defect</span><span><i style="background:#191919"></i>absolute defect</span><span>× = beyond the screen</span>';
    return `<div class="field-eye">
        <div><canvas data-field="${r.eye}" data-where="${where}"></canvas><div class="legend">${legend}<span><i style="border:1.5px dashed #c0392b"></i>blind spot</span></div></div>
        <div>
          <h3>${EYE[r.eye]}</h3>
          <p class="pattern ${good ? '' : 'bad'}">${esc(s.pattern)}</p>
          <p class="small ${r.reliability.reliable ? 'muted' : 'bad'}">${relText(r.reliability)}${r.reliability.reliable ? ' – reliable' : '<br>Low reliability: ' + esc(r.reliability.flags.join('; '))}</p>
          <table class="res small"><tr><th>Defective points</th><th>Left</th><th>Right</th></tr>
            <tr><td>Superior</td><td class="num">${qv(q.supL)}</td><td class="num">${qv(q.supR)}</td></tr>
            <tr><td>Inferior</td><td class="num">${qv(q.infL)}</td><td class="num">${qv(q.infR)}</td></tr></table>
          <p class="res-meta">${r.strategy === 'threshold' ? 'Threshold (4-2 dB)' : 'Threshold-related screening'} · ${r.distMm / 10} cm · ±${Math.floor(r.maxH)}° × ±${Math.floor(r.maxV)}° · ${r.points.length} points tested${r.notTested.length ? `, ${r.notTested.length} beyond the screen` : ''} · ${Math.floor(r.durationS / 60)} min ${r.durationS % 60} s${r.stopped ? ' · stopped early' : ''}</p>
        </div></div>`;
  }
  function drawFieldCanvases() {
    document.querySelectorAll('canvas[data-field]').forEach(c => {
      const r = S.field[c.dataset.field]; if (!r) return;
      const w = c.clientWidth || 300, k = dpr();
      c.width = c.height = Math.round(w * k);
      const ctx = c.getContext('2d'); ctx.setTransform(k, 0, 0, k, 0, 0);
      D.drawFieldMap(ctx, 0, 0, w, r);
    });
  }

  /* ---------------- keyboard ---------------- */
  document.addEventListener('keydown', e => {
    if (fd) {
      if (e.code === 'Space' || e.key === ' ') { e.preventDefault(); if (!e.repeat) fdPress(); }
      else if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') { e.preventDefault(); fdPause(); }
      else if ((e.key === 'q' || e.key === 'Q') && fd.state !== 'running') fdFinish(true);
      return;
    }
    if (ac) {
      const map = { ArrowRight: 0, ArrowDown: 1, ArrowLeft: 2, ArrowUp: 3, ' ': -1, '?': -1, '/': -1 };
      if (e.key in map) { e.preventDefault(); if (!e.repeat) acAnswer(map[e.key]); }
      else if (e.key === 'Escape') $('ac-stop').click();
      return;
    }
    if (cv) {
      if (/^[0-9]$/.test(e.key)) cvKey(e.key);
      else if (e.key === 'Backspace') { e.preventDefault(); cvKey('del'); }
      else if (e.key === 'Enter') { e.preventDefault(); cvKey('ok'); }
      else if (e.key === 'n' || e.key === 'N') cvKey('none');
      else if (e.key === 'Escape') $('cv-stop').click();
    }
  });

  /* ======================================================================
   * Report, PNG and CSV
   * ==================================================================== */
  function patientLine() {
    const p = S.patient;
    return `${p.name} · ${p.age} y · ${p.gender} · ID ${p.hid}` + (p.dx ? ` · ${p.dx}` : '') + ` · usual correction: ${p.specs}`;
  }
  function renderReport() {
    $('rep-patient').textContent = patientLine() + ' · ' + new Date().toLocaleString();
    const ac = EYE_ORDER.filter(e => S.acuity[e]);
    $('rep-acuity').innerHTML = ac.length ? `<table class="res"><tr><th>Eye</th><th>Snellen</th><th>logMAR</th><th>Decimal</th><th>Conditions</th></tr>` +
      ac.map(e => { const r = S.acuity[e]; const n = acuityNotes(r);
        return `<tr><td>${EYE[e]}</td><td class="num">${r.snellen.m}<br><span class="muted">${r.snellen.ft}</span></td><td class="num">${fx(r.logMAR, 2)}</td><td class="num">${fx(r.snellen.decimal, 2)}</td>
          <td class="small">${distText(r.distM)}, ${r.optotype === 'C' ? 'Landolt C' : 'tumbling E'}${r.crowding ? ' crowded' : ''}, ${esc(r.corr.toLowerCase())}${n.length ? `<br><span class="bad">${esc(n.join('; '))}</span>` : ''}</td></tr>`; }).join('') + '</table>'
      : '<p class="empty">Not tested.</p>';
    const co = EYE_ORDER.filter(e => S.colour[e]);
    $('rep-colour').innerHTML = co.length ? co.map(e => `<h3 class="small">${EYE[e]}</h3>` + colourResultHtml(S.colour[e])).join('<hr>') : '<p class="empty">Not tested.</p>';
    const fi = EYE_ORDER.filter(e => S.field[e]);
    $('rep-field').innerHTML = fi.length ? fi.map(e => fieldBlockHtml(S.field[e], 'report')).join('') : '<p class="empty">Not tested.</p>';
    drawFieldCanvases();
  }
  $('btn-report').onclick = () => { renderReport(); show('screen-report'); };
  $('btn-back-tests').onclick = () => { renderMenu(); show('screen-menu'); };

  function baseName() {
    const p = S.patient, d = new Date(), z = n => String(n).padStart(2, '0');
    const safe = s => String(s).replace(/[^A-Za-z0-9-]+/g, '_').replace(/^_|_$/g, '');
    return `Vision_${safe(p.hid)}_${safe(p.name)}_${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}`;
  }

  function buildReportPng() {
    const W = 1240, pad = 56, c = document.createElement('canvas');
    c.width = W; c.height = 4200;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, c.height);
    let y = 0;
    const text = (t, x, size, opt) => {
      opt = opt || {};
      g.font = `${opt.bold ? '700 ' : opt.semi ? '600 ' : ''}${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
      g.fillStyle = opt.color || '#1d2a31'; g.textAlign = opt.align || 'left'; g.textBaseline = 'top';
      const maxW = opt.maxW || (W - pad - x); const words = String(t).split(' '); let line = '', yy = opt.y != null ? opt.y : y;
      for (const w of words) {
        const test = line ? line + ' ' + w : w;
        if (g.measureText(test).width > maxW && line) { g.fillText(line, x, yy); yy += size * 1.3; line = w; } else line = test;
      }
      if (line) { g.fillText(line, x, yy); yy += size * 1.3; }
      return yy;
    };
    const section = title => { y += 18; g.fillStyle = '#0f7c8c'; g.fillRect(pad, y, W - 2 * pad, 3); y += 12; y = text(title, pad, 24, { bold: true, color: '#0f7c8c' }) + 6; };
    // header
    g.fillStyle = '#0f7c8c'; g.fillRect(0, 0, W, 92);
    text('Vision Test – report', pad, 30, { bold: true, color: '#fff', y: 18 });
    text(new Date().toLocaleString(), W - pad, 18, { color: '#e3f2f4', align: 'right', y: 34, maxW: 500 });
    y = 112;
    y = text(patientLine(), pad, 19, { semi: true });
    const cal = getCal();
    const k = cal ? cal.pxPerMm : (Object.values(S.acuity)[0] || Object.values(S.field)[0] || {}).pxPerMm;
    y = text(`Screen calibration ${k ? k.toFixed(2) + ' px/mm' : '–'} · ${screen.width}×${screen.height} px`, pad, 15, { color: '#5f6d74' });

    section('Visual acuity');
    const ac = EYE_ORDER.filter(e => S.acuity[e]);
    if (!ac.length) y = text('Not tested.', pad, 17, { color: '#5f6d74' });
    else {
      const cols = [pad, pad + 170, pad + 330, pad + 450, pad + 560];
      ['Eye', 'Snellen', 'logMAR', 'Decimal', 'Conditions'].forEach((h, i) => text(h, cols[i], 15, { semi: true, color: '#5f6d74', y }));
      y += 26;
      for (const e of ac) {
        const r = S.acuity[e], n = acuityNotes(r);
        text(EYE[e], cols[0], 18, { semi: true, y });
        text(`${r.snellen.m}  (${r.snellen.ft})`, cols[1], 18, { bold: true, y, maxW: 160 });
        text(fx(r.logMAR, 2), cols[2], 18, { y }); text(fx(r.snellen.decimal, 2), cols[3], 18, { y });
        const yy = text(`${distText(r.distM)}, ${r.optotype === 'C' ? 'Landolt C' : 'tumbling E'}${r.crowding ? ' crowded' : ''}, ${r.corr.toLowerCase()}; ${r.lettersCorrect}/${r.lettersShown} correct` + (n.length ? ` – ${n.join('; ')}` : ''), cols[4], 15, { y, color: '#5f6d74' });
        y = Math.max(y + 30, yy + 6);
      }
    }

    section('Colour vision');
    const co = EYE_ORDER.filter(e => S.colour[e]);
    if (!co.length) y = text('Not tested.', pad, 17, { color: '#5f6d74' });
    for (const e of co) {
      const sc = S.colour[e].score, normal = !sc.redGreen && !sc.blueYellow && sc.demoRead !== false;
      y = text(`${EYE[e]}: ${sc.text}`, pad, 18, { semi: true, color: normal ? '#1d2a31' : '#c0392b' });
      const wrong = sc.items.filter(x => !x.correct).map(x => `#${x.plate.n} ${x.plate.kind === 'classify' ? 'classification' : x.plate.kind === 'demo' ? 'demo' : x.plate.type + ' ' + x.plate.level} (shown ${x.plate.answer}, answered ${x.response || 'nothing'})`);
      y = text(`${sc.nCorrect}/${sc.nPlates} plates correct. Errors – protan axis ${sc.errors.protan}/3, deutan axis ${sc.errors.deutan}/3, tritan axis ${sc.errors.tritan}/3.` + (wrong.length ? ' Missed: ' + wrong.join('; ') + '.' : ''), pad, 15, { color: '#5f6d74' }) + 8;
    }

    section('Visual field');
    const fi = EYE_ORDER.filter(e => S.field[e]);
    if (!fi.length) y = text('Not tested.', pad, 17, { color: '#5f6d74' });
    const mapW = 360;
    for (let i = 0; i < fi.length; i++) {
      const r = S.field[fi[i]], x0 = pad + i * (mapW + 200);
      D.drawFieldMap(g, x0, y + 30, mapW, r, { title: EYE[r.eye] });
    }
    if (fi.length) {
      let yMax = y + 30 + mapW + 10;
      for (let i = 0; i < fi.length; i++) {
        const r = S.field[fi[i]], x0 = pad + i * (mapW + 200);
        let yy = y + 30 + mapW + 10;
        yy = text(r.summary.pattern, x0, 17, { bold: true, color: /^No /.test(r.summary.pattern) ? '#1d2a31' : '#c0392b', maxW: mapW + 170, y: yy });
        yy = text(relText(r.reliability) + (r.reliability.reliable ? ' – reliable' : ' – LOW RELIABILITY: ' + r.reliability.flags.join('; ')), x0, 14,
          { color: r.reliability.reliable ? '#5f6d74' : '#c0392b', maxW: mapW + 170, y: yy });
        const q = r.summary.quadrants, qv = gq => (gq.n ? `${gq.defects}/${gq.n}` : '–');
        yy = text(`Defective points – sup. left ${qv(q.supL)}, sup. right ${qv(q.supR)}, inf. left ${qv(q.infL)}, inf. right ${qv(q.infR)}`, x0, 14, { color: '#5f6d74', maxW: mapW + 170, y: yy });
        yy = text(`${r.strategy === 'threshold' ? 'Threshold 4-2 dB' : 'Threshold-related screening'}, ${r.distMm / 10} cm, ±${Math.floor(r.maxH)}° × ±${Math.floor(r.maxV)}°, ${r.points.length} points (${r.notTested.length} beyond screen), ${Math.floor(r.durationS / 60)}:${String(r.durationS % 60).padStart(2, '0')} min${r.stopped ? ', stopped early' : ''}`, x0, 14, { color: '#5f6d74', maxW: mapW + 170, y: yy });
        yMax = Math.max(yMax, yy);
      }
      y = yMax + 4;
      y = text(r0Legend(fi.map(e => S.field[e])), pad, 13, { color: '#5f6d74' });
    }
    y += 16;
    y = text('Screening / research tool, not a certified medical device. Screen-based results depend on calibration, distance, lighting and display; abnormal results need clinical confirmation.', pad, 13, { color: '#5f6d74' });
    const out = document.createElement('canvas'); out.width = W; out.height = Math.ceil(y + pad / 2);
    out.getContext('2d').drawImage(c, 0, 0);
    return out.toDataURL('image/png').split(',')[1];
  }
  const r0Legend = rs => (rs.some(r => r.strategy === 'threshold') ? 'Threshold maps: numbers = threshold in dB below the brightest screen stimulus; shading = depression relative to this patient\'s expected hill of vision. ' : '') +
    'Screening maps: light = seen, grey = relative defect (seen only at maximum brightness), black = absolute defect; × = beyond the screen; dashed = blind spot. View as seen by the patient (right of map = right visual field).';

  function buildCsv() {
    const p = S.patient, L = [];
    const q = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const row = a => L.push(a.map(q).join(','));
    row(['# Vision Test export']); row(['# Patient', p.name]); row(['# Age', p.age]); row(['# Gender', p.gender]); row(['# Hospital ID', p.hid]);
    row(['# Diagnosis', p.dx]); row(['# Usual correction', p.specs]); row(['# Exported', new Date().toISOString()]);
    const cal = getCal(); row(['# Screen calibration (px/mm)', cal ? cal.pxPerMm.toFixed(3) : '']);
    L.push('');
    row(['[Visual acuity]']);
    row(['eye', 'date', 'distance_m', 'optotype', 'crowding', 'correction', 'logMAR', 'snellen_m', 'snellen_ft', 'decimal', 'letters_correct', 'letters_shown', 'best_line_passed', 'chart_top', 'chart_bottom', 'notes']);
    EYE_ORDER.filter(e => S.acuity[e]).forEach(e => { const r = S.acuity[e];
      row([EYE_SHORT[e], r.date, r.distM, r.optotype, r.crowding ? 1 : 0, r.corr, r.logMAR, r.snellen.m, r.snellen.ft, r.snellen.decimal, r.lettersCorrect, r.lettersShown, r.bestLine, r.chartTop, r.chartBottom, acuityNotes(r).join('; ')]); });
    L.push(''); row(['[Visual acuity trials]']);
    row(['eye', 'trial', 'phase', 'line_logMAR', 'optotype_mm', 'shown_direction', 'answer', 'correct']);
    EYE_ORDER.filter(e => S.acuity[e]).forEach(e => S.acuity[e].trials.forEach((t, i) =>
      row([EYE_SHORT[e], i + 1, t.phase, t.logMAR, t.mm, V.ORIENT_NAMES[t.orient], t.answer == null ? 'cannot see' : V.ORIENT_NAMES[t.answer], t.correct ? 1 : 0])));
    L.push(''); row(['[Colour vision]']);
    row(['eye', 'date', 'plates_correct', 'plates_answered', 'demo_read', 'red_green_deficiency', 'rg_type', 'rg_severity', 'blue_yellow_deficiency', 'by_severity', 'errors_protan_axis', 'errors_deutan_axis', 'errors_tritan_axis', 'interpretation']);
    EYE_ORDER.filter(e => S.colour[e]).forEach(e => { const r = S.colour[e], s = r.score;
      row([EYE_SHORT[e], r.date, s.nCorrect, s.nPlates, s.demoRead ? 1 : 0, s.redGreen ? 1 : 0, s.rgType, s.rgSeverity, s.blueYellow ? 1 : 0, s.bySeverity, s.errors.protan, s.errors.deutan, s.errors.tritan, s.text]); });
    L.push(''); row(['[Colour vision plates]']);
    row(['eye', 'plate', 'kind', 'confusion_axis', 'level', 'delta_uv', 'shown', 'answer', 'correct', 'response_time_s']);
    EYE_ORDER.filter(e => S.colour[e]).forEach(e => S.colour[e].score.items.forEach((x, i) => { const pl = x.plate;
      row([EYE_SHORT[e], pl.n, pl.kind, pl.kind === 'classify' ? `${pl.left}/${pl.right}` : (pl.type || ''), pl.level || '', pl.delta || '', pl.answer, x.response, x.correct ? 1 : 0, S.colour[e].rts[i]]); }));
    L.push(''); row(['[Visual field]']);
    row(['eye', 'date', 'strategy', 'distance_cm', 'extent_h_deg', 'extent_v_deg', 'points_tested', 'points_beyond_screen', 'reference_db', 'blind_spot_x', 'blind_spot_y',
      'fixation_losses', 'fl_trials', 'false_pos', 'fp_trials', 'false_neg', 'fn_trials', 'fp_rate_all', 'fp_events_all', 'fp_opportunities', 'presses_between_flashes', 'presses_too_fast', 'late_presses', 'fp_reminders', 'response_window_ms', 'reliable', 'pattern', 'def_sup_left', 'def_sup_right', 'def_inf_left', 'def_inf_right', 'duration_s', 'stopped']);
    EYE_ORDER.filter(e => S.field[e]).forEach(e => { const r = S.field[e], rl = r.reliability, qd = r.summary.quadrants, f = g => (g.n ? `${g.defects}/${g.n}` : '');
      row([EYE_SHORT[e], r.date, r.strategy, r.distMm / 10, r.maxH, r.maxV, r.points.length, r.notTested.length, r.ref, r.blindSpot ? r.blindSpot.x : '', r.blindSpot ? r.blindSpot.y : '',
        rl.fl[0], rl.fl[1], rl.fp[0], rl.fp[1], rl.fn[0], rl.fn[1], rl.fpRate == null ? '' : V.round(rl.fpRate, 3), rl.fpEvents, rl.fpOpp, rl.stray, rl.anticipations, rl.late, r.reminders, r.responseWindowMs, rl.reliable ? 1 : 0, r.summary.pattern, f(qd.supL), f(qd.supR), f(qd.infL), f(qd.infR), r.durationS, r.stopped ? 1 : 0]); });
    L.push(''); row(['[Visual field points]']);
    row(['eye', 'x_deg', 'y_deg', 'eccentricity_deg', 'status', 'threshold_db', 'expected_db', 'deviation_db', 'screening_db', 'presentations', 'near_blind_spot']);
    EYE_ORDER.filter(e => S.field[e]).forEach(e => {
      S.field[e].points.forEach(pt => row([EYE_SHORT[e], pt.x, pt.y, pt.ecc, pt.status, pt.thr, pt.expected, pt.dev, pt.screenDb, pt.n, pt.nearBS ? 1 : 0]));
      S.field[e].notTested.forEach(pt => row([EYE_SHORT[e], pt.x, pt.y, V.round(Math.hypot(pt.x, pt.y), 1), 'beyond screen', '', '', '', '', 0, 0]));
    });
    return L.join('\r\n') + '\r\n';
  }

  async function saveAndShare(name, data, mime, isText) {
    const blob = isText ? new Blob([data], { type: mime }) : new Blob([Uint8Array.from(atob(data), ch => ch.charCodeAt(0))], { type: mime });
    const file = typeof File === 'function' ? new File([blob], name, { type: mime }) : null;
    if (file && isMobile && navigator.canShare && navigator.share && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); $('save-msg').textContent = `Shared ${name}`; return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    $('save-msg').textContent = `Downloaded ${name}`;
  }
  $('btn-share').onclick = async () => {
    try { await saveAndShare(baseName() + '.png', buildReportPng(), 'image/png', false); } catch (e) { toast('Could not save report: ' + e.message, 4000); }
  };
  $('btn-csv').onclick = async () => {
    try { await saveAndShare(baseName() + '.csv', buildCsv(), 'text/csv', true); } catch (e) { toast('Could not export data: ' + e.message, 4000); }
  };
  window.addEventListener('resize', () => { if (document.querySelector('#screen-report.active') || document.querySelector('#screen-step.active')) drawFieldCanvases(); });

  /* ---------------- installable web app ---------------- */
  (function setupWebApp() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('sw.js').catch(e => console.warn('service worker', e));
    }
    const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
    let dismissed = false;
    try { dismissed = localStorage.getItem('visionTest.installHintHidden') === '1'; } catch (e) { /* private mode */ }
    if ((isIOS || /[?&]installhint=1/.test(location.search)) && !standalone && !dismissed) $('install-hint').classList.remove('hidden');
    $('btn-hint-close').onclick = () => {
      $('install-hint').classList.add('hidden');
      try { localStorage.setItem('visionTest.installHintHidden', '1'); } catch (e) { /* ignore */ }
    };
  })();

  /* ---------------- start ---------------- */
  if (S.patient) { fillPatient(S.patient); renderMenu(); show('screen-menu'); }
  if (/[?&]debug=1/.test(location.search)) window.__vt = { S, buildCsv, buildReportPng, renderReport, getCal, get fd() { return fd; }, get ac() { return ac; }, get cv() { return cv; } };
})();
