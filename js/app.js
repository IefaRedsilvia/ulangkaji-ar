// =====================================================================
// PENGAWAL SESI
// Aliran setiap hari: Log masuk → (Hari 0: persetujuan + latihan) →
// Uji 15 soalan → Ulang Kaji subtopik yang belum 5/5 → jawab semula
// sehingga 5/5 → Paas → (Hari 7: NASA-TLX) → tamat.
// =====================================================================
import { CONFIG } from './config.js';
import * as Store from './store.js';
import * as AR from './ar.js';
import { ITEMS, TRAINING_ITEMS, SUBTOPICS } from './questions.js';
import { runItem, SUB_COLORS } from './items.js';
import { showContent } from './content.js';
import * as Hand from './hand.js';
import { ActiveTimer, onVisibilityChange } from './timer.js';
import { el, shuffle, deviceInfo, nowStamp, formatDate, sleep } from './util.js';

const DAY_MS = 86400000;
const ui = () => document.getElementById('ui');

const S = {            // keadaan sesi semasa
  pid: null,
  participant: null,
  sessionNo: null,
  attempt: 1,
  sessionId: null,
  responses: [],
};

function appbar() {
  return el('div', { class: 'appbar' }, [
    el('span', { class: 'logo', text: 'AR' }), 'AR Review Study',
    el('span', { class: 'logo-sub', text: S.pid ? S.pid : 'Mobile Programming' }),
  ]);
}
function screen(children, cls = '') {
  AR.releaseCamera();   // skrin biasa tidak perlukan kamera
  document.body.classList.add('screen-mode');
  document.body.dataset.sub = 'none';
  ui().replaceChildren(el('section', { class: 'screen ' + cls }, [appbar(), ...children]));
}
function dayPills(current = -1) {
  return el('div', { class: 'days' }, CONFIG.SESSION_DAYS.map((d, i) =>
    el('span', { class: 'day' + (i === current ? ' now' : i < current ? ' done' : ''), text: `Day ${d}` })));
}
function overlayMode() { document.body.classList.remove('screen-mode'); }

function waitClick(btn) { return new Promise((r) => btn.addEventListener('click', r, { once: true })); }

function logEvent(data) {
  if (!S.sessionId) return;
  Store.addEvent({ pid: S.pid, session_id: S.sessionId, session_no: S.sessionNo, ...data });
}

onVisibilityChange((hidden) => logEvent({ type: hidden ? 'app_hidden' : 'app_visible' }));

// ------------------------------------------------------------- MULA
async function boot() {
  const banner = document.getElementById('mode-banner');
  screen([el('p', { text: 'Loading…' })]);
  try {
    await Store.init();
  } catch (e) {
    console.error(e);
    screen([el('h1', { text: 'Cannot connect' }), el('p', { text: 'Check your internet connection and reload the page.' }),
      el('pre', { class: 'small', text: String(e.message || e) })]);
    return;
  }
  const flags = [];
  if (CONFIG.DEV) flags.push('DEV MODE');
  if (Store.getMode() === 'local') flags.push('LOCAL MODE: data stays on this phone');
  if (flags.length) { banner.textContent = flags.join(' · '); banner.hidden = false; }
  loginScreen();
}

function loginScreen(msg = '') {
  const input = el('input', { type: 'text', id: 'pid', placeholder: 'Example: A123456', autocomplete: 'off', autocapitalize: 'characters', inputmode: 'text' });
  const btn = el('button', { class: 'btn primary', type: 'button', text: 'Continue' });
  const err = el('p', { class: 'error', text: msg });
  screen([
    el('h1', { text: 'Activity lifecycle, in AR' }),
    el('p', { class: 'lead', text: 'TK2323/TM2213 Mobile Programming · one session, about 30 to 40 minutes' }),
    el('label', { for: 'pid', text: 'Your matric number' }),
    input, err, btn,
  ]);
  btn.onclick = async () => {
    const pid = input.value.trim().toUpperCase();
    if (!/^[A-Z]{1,3}\d{4,8}$/.test(pid)) { err.textContent = 'Enter your matric number, for example A123456.'; return; }
    btn.disabled = true;
    try { await enter(pid); } catch (e) { console.error(e); loginScreen('Error: ' + (e.message || e)); }
  };
}

async function enter(pid) {
  S.pid = pid;
  let p = await Store.getParticipant(pid);
  if (!p) {
    const ok = await consentScreen();
    if (!ok) { loginScreen(); return; }
    const dev = deviceInfo();
    p = {
      pid, consent_version: CONFIG.CONSENT_VERSION, consent_ts: nowStamp().client_iso,
      sessions_completed: 0, attempts: {}, day0_user_agent: dev.user_agent,
      device_model: dev.device_model, os: dev.os, browser: dev.browser, app_version: CONFIG.APP_VERSION,
    };
    await Store.saveParticipant(pid, p, false);
  }
  S.participant = p;
  S.sessionNo = p.sessions_completed || 0;

  if (S.sessionNo >= CONFIG.SESSION_DAYS.length) {
    screen([el('h1', { text: 'Session already completed' }), el('p', { text: 'You have already completed the study session with this matric number. Thank you for taking part.' })]);
    return;
  }
  // Sekatan jarak minimum antara sesi
  const gap = CONFIG.MIN_GAP_DAYS[S.sessionNo];
  if (gap && p.last_completed_start_ms) {
    const opensAt = p.last_completed_start_ms + gap * DAY_MS;
    if (Date.now() < opensAt) {
      screen([
        el('h1', { text: 'Your next session is not open yet' }),
        el('p', { text: `The Day ${CONFIG.SESSION_DAYS[S.sessionNo]} session opens on ${formatDate(opensAt)}, ${new Date(opensAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.` }),
      ]);
      return;
    }
  }
  await sessionIntro();
}

function consentScreen() {
  return new Promise((resolve) => {
    const box = el('input', { type: 'checkbox', id: 'agree' });
    const btn = el('button', { class: 'btn primary', type: 'button', text: 'Agree and continue', disabled: true });
    box.onchange = () => { btn.disabled = !box.checked; };
    screen([
      el('h1', { text: 'Participant consent' }),
      el('div', { class: 'consent' }, [
        el('p', { text: 'This study looks at how students learn using AR on a phone. You will answer questions about the Activity Lifecycle and review the topic in AR in one session of about 30 to 40 minutes.' }),
        el('p', { text: 'The app records your answers, response times, camera direction (gaze), touches and spoken answers. Camera video is not stored. Speech recognition uses your browser service (Google or Apple), which may process the audio on their servers. Only the text of your answer is stored.' }),
        el('p', { text: 'Your matric number is stored with your data so the researcher can manage participation. Data is kept confidential, is seen only by the research team, and is reported only in summary form without names or matric numbers. Taking part is voluntary, and you may withdraw at any time with no effect on your course marks.' }),
        el('p', { class: 'small', text: '[Researcher: replace this text with the consent text approved by the UKM ethics committee.]' }),
      ]),
      el('label', { class: 'check' }, [box, ' I understand and agree to take part in this study.']),
      btn,
      el('button', { class: 'btn', type: 'button', text: 'Back', onclick: () => resolve(false) }),
    ]);
    btn.onclick = () => resolve(true);
  });
}

async function sessionIntro() {
  const day = CONFIG.SESSION_DAYS[S.sessionNo];
  const btn = el('button', { class: 'btn primary', type: 'button', text: 'Open camera and start' });
  const err = el('p', { class: 'error' });
  const step = (n, t) => el('li', {}, [el('span', { class: 'n', text: n }), el('span', { text: t })]);
  screen([
    el('h1', { text: 'Your session' }),
    el('ul', { class: 'steps' }, [
      step(1, 'Place the printed marker card flat on the table.'),
      step(2, 'Make sure the room is well lit and your battery is charged.'),
      step(3, 'Do not open notes or other apps during the session.'),
      step(4, 'Allow camera and microphone access when asked.'),
    ]),
    err, btn,
  ]);
  await waitClick(btn);
  btn.disabled = true;
  btn.textContent = 'Opening camera…';
  try {
    await AR.start();
    // Muat model tangan awal (kecuali iPhone: dimuat hanya bila soalan gesture pertama muncul, untuk jimat memori)
    if (AR.mode() === 'ar' && !Hand.IS_IOS) Hand.load();
    await AR.releaseCamera();   // kebenaran kamera sudah diberi; hidupkan semula hanya bila diperlukan
  } catch (e) {
    console.error(e);
    err.textContent = 'The camera could not be opened. Allow camera access in your browser settings, then reload the page.';
    btn.hidden = true;
    return;
  }
  await runSession();
}

// ------------------------------------------------------------ SESI
async function runSession() {
  const p = S.participant;
  const attempts = { ...(p.attempts || {}) };
  S.attempt = (attempts[S.sessionNo] || 0) + 1;
  attempts[S.sessionNo] = S.attempt;
  S.sessionId = `${S.pid}_s${S.sessionNo}_a${S.attempt}`;
  const start = nowStamp();
  const dev = deviceInfo();
  await Store.saveParticipant(S.pid, { attempts });
  await Store.saveSession(S.sessionId, {
    pid: S.pid, session_no: S.sessionNo, day: CONFIG.SESSION_DAYS[S.sessionNo], attempt: S.attempt,
    start_ms: start.client_ms, start_iso: start.client_iso, complete: false,
    device_model: dev.device_model, os: dev.os, browser: dev.browser, user_agent: dev.user_agent,
    device_match: S.sessionNo === 0 ? true : dev.user_agent === p.day0_user_agent,
    ar_mode: AR.mode(), store_mode: Store.getMode(), app_version: CONFIG.APP_VERSION,
    gaze_dwell_threshold_ms: CONFIG.GAZE_DWELL_MS,
  }, false);
  logEvent({ type: 'session_start' });

  if (S.sessionNo === 0) await training();

  // ---------------- UJI ----------------
  await message(S.sessionNo === 0 ? 'The test begins' : 'Test your memory',
    S.sessionNo === 0
      ? ['Answer 15 questions without looking at any notes. You may not know some of the answers yet, and that is normal. Give your best answer.', 'No score is shown after each question.']
      : ['Answer 15 questions without looking at any notes. Give your best answer.', 'No score is shown after each question.'],
    'Start');
  overlayMode();
  // Had masa sesi: masa aktif dari mula Uji hingga akhir Ulang Kaji
  // (masa membuka kamera dan masa apps ditinggalkan tidak dikira)
  const cap = new ActiveTimer();
  cap.start();
  S.cap = cap;
  const ujiResults = await runRound(blockOrder(ITEMS), 0, null);

  // Paas 1: beban semasa menjawab Uji
  const paasUji = await paasScreen('How much mental effort did you invest in answering these 15 questions?');
  await Store.saveSession(S.sessionId, { paas_uji: paasUji });

  const bySub = {};
  for (const sub of Object.keys(SUBTOPICS)) {
    const rs = ujiResults.filter((r) => r.item.subtopic === sub);
    const score = rs.filter((r) => r.result.correct).length;
    bySub[sub] = { score, wrong: rs.filter((r) => !r.result.correct) };
    await Store.saveSubtopicResult(`${S.sessionId}_${sub}`, {
      pid: S.pid, session_id: S.sessionId, session_no: S.sessionNo, attempt: S.attempt, subtopic: sub,
      uji_score: score,
      uji_mean_rt_ms: Math.round(rs.reduce((a, r) => a + r.result.rt_ms, 0) / rs.length),
      passed_at_uji: score >= CONFIG.CRITERION,
      relearn_active_s: score >= CONFIG.CRITERION ? 0 : null,
      rounds_to_criterion: score >= CONFIG.CRITERION ? 0 : null,
      criterion_met: score >= CONFIG.CRITERION,
      timed_out: false,
    }, false);
  }

  // ---------------- ULANG KAJI ----------------
  const toReview = Object.keys(SUBTOPICS).filter((s) => bySub[s].score < CONFIG.CRITERION);
  if (toReview.length) {
    await message('Review', [
      `For each part below, study the content in AR. When you are ready, answer its 5 questions again. Repeat until at least ${CONFIG.CRITERION} of 5 are correct. Take as much time as you need.`,
      el('div', { class: 'sub-list' }, Object.keys(SUBTOPICS).map((s) => el('div', { class: 'sub-row', style: `--c:${SUB_COLORS[s]}` }, [
        `${s} · ${SUBTOPICS[s]}`, el('small', { text: toReview.includes(s) ? 'Review' : 'Done' }),
      ]))),
    ], 'Start review');
    for (const sub of toReview) {
      if (capReached()) { await markTimedOut(sub, 0, null); continue; }
      await relearn(sub, bySub[sub].wrong);
    }
    if (S.timedOut) {
      logEvent({ type: 'session_time_cap', active_ms: Math.round(cap.ms) });
      await message('Time is up for the review', ['Thank you for your effort. Two short questions about your experience remain.'], 'Continue');
    }
  }
  const sessionActiveMs = Math.round(cap.stop());

  // ---------------- PAAS / NASA-TLX ----------------
  AR.showDiagram(false);
  // Paas 2: beban semasa Ulang Kaji (hanya jika ada ulang kaji)
  const paasReview = toReview.length ? await paasScreen('How much mental effort did you invest in the review part (studying in AR and answering again)?') : null;
  // Soalan kawalan (hanya reka bentuk berbilang sesi)
  const studiedOutside = S.sessionNo > 0 ? await studiedOutsideScreen() : null;
  const end = nowStamp();
  const sessionUpdate = {
    paas_uji: paasUji, paas_review: paasReview, studied_outside: studiedOutside,
    session_active_ms: sessionActiveMs, session_cap_min: CONFIG.SESSION_CAP_MIN, timed_out: !!S.timedOut,
    end_ms: end.client_ms, end_iso: end.client_iso,
  };
  sessionUpdate.modality_effort = await modalityEffortScreen();
  if (S.sessionNo === CONFIG.SESSION_DAYS.length - 1) sessionUpdate.nasa_tlx = await tlxScreen();
  sessionUpdate.complete = true;
  sessionUpdate.write_errors = Store.getWriteErrors();
  await Store.saveSession(S.sessionId, sessionUpdate);
  logEvent({ type: 'session_end' });

  const pUpdate = { sessions_completed: S.sessionNo + 1, last_completed_start_ms: start.client_ms };
  if (S.sessionNo === 0) pUpdate.day0_start_ms = start.client_ms;
  await Store.saveParticipant(S.pid, pUpdate);
  await AR.stop();
  if (Store.getMode() === 'sheets') {
    const status = el('p', { text: 'Sending data…' });
    screen([el('h1', { text: 'Saving' }), status, el('p', { class: 'small', text: 'Do not close this page.' })]);
    await Store.drain(45000, (n) => { status.textContent = `Sending data… (${n} records left)`; });
  }
  finishScreen(S.sessionNo === 0 ? start.client_ms : (p.day0_start_ms || start.client_ms));
}

async function training() {
  await message('Practice', [
    'Before you start, try the five question types: pointing the phone (gaze), arranging cards, choosing an answer, saying an answer and placing cards in boxes.',
    'Practice is not timed or marked. Repeat it until you feel comfortable.',
  ], 'Start practice');
  overlayMode();
  let again = true;
  while (again) {
    for (const item of [...TRAINING_ITEMS].sort((a, b) => AR.needsCamera(b) - AR.needsCamera(a))) {
      await runItem(item, { versionIndex: 0, position: 0, total: 0, training: true });
    }
    AR.showDiagram(false);
    const choice = await choose('Practice complete', ['Are you comfortable with how to answer?'], ['Yes, continue', 'Repeat practice']);
    overlayMode();
    again = choice === 1;
  }
  logEvent({ type: 'training_done' });
  await Store.saveSession(S.sessionId, { training_done: true });
}

// Susunan soalan: dikocok dalam dua blok (perlu kamera / tidak perlu kamera),
// dan susunan blok dirawakkan. Ini mengelakkan kamera dihidupkan dan dimatikan
// berulang kali (punca haba), sambil kekal rawak dalam setiap blok.
function blockOrder(items) {
  const cam = shuffle(items.filter((it) => AR.needsCamera(it)));
  const other = shuffle(items.filter((it) => !AR.needsCamera(it)));
  return Math.random() < 0.5 ? [...cam, ...other] : [...other, ...cam];
}

async function runRound(items, round, timers = null) {
  const list = timers ? [].concat(timers).filter(Boolean) : (S.cap ? [S.cap] : []);
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const versionIndex = Math.floor(Math.random() * item.versions.length);
    // Masa menunggu kamera dibuka tidak dikira dalam tempoh belajar semula
    const onCameraWait = list.length ? (w) => list.forEach((t) => (w ? t.pause() : t.resume())) : null;
    const result = await runItem(item, { versionIndex, position: i + 1, total: items.length, round, onCameraWait });
    out.push({ item, versionIndex, result });
    // Pilihan A: Paas selepas setiap soalan Uji (round 0). Masa menilai tidak
    // dikira dalam had 40 minit dan tidak termasuk dalam rt_ms soalan.
    let paasItem = null, paasItemMs = null;
    if (round === 0) {
      list.forEach((t) => t.pause());
      const t0 = performance.now();
      paasItem = await itemPaasScreen();
      paasItemMs = Math.round(performance.now() - t0);
      list.forEach((t) => t.resume());
    }
    Store.addItemResponse({
      pid: S.pid, session_id: S.sessionId, session_no: S.sessionNo, attempt: S.attempt,
      item_id: item.id, subtopic: item.subtopic, version_id: versionIndex, modality: item.modality, form: item.form,
      round, position: i + 1, answer: result.answer, correct: result.correct, rt_ms: result.rt_ms,
      input_mode: result.input_mode, block: AR.needsCamera(item) ? 'camera' : 'no_camera',
      paas_item: paasItem, paas_item_ms: paasItemMs, ...result.metrics,
    });
    if (round !== 0) await interstitial();
  }
  return out;
}

// Paas pantas selepas setiap soalan: satu sentuhan, tiada butang Submit.
// Tidak memanggil screen() supaya kamera tidak dimatikan di antara soalan.
function itemPaasScreen() {
  return new Promise((resolve) => {
    AR.showDiagram(false);
    AR.setCrosshair(false);
    let done = false;
    const row = el('div', { class: 'paas-row' }, Array.from({ length: 9 }, (_, i) => el('button', {
      class: 'paas-btn', type: 'button', text: String(i + 1), 'aria-label': PAAS_LABELS.at(i),
      onclick: (e) => {
        if (done) return;
        done = true;
        e.currentTarget.classList.add('selected');
        setTimeout(() => resolve(i + 1), 180);
      },
    })));
    ui().replaceChildren(el('section', { class: 'panel panel-full panel-paas' }, [
      el('p', { class: 'q-meta', text: 'Answer recorded' }),
      el('p', { class: 'q-text', text: 'How much mental effort did you invest in this question?' }),
      row,
      el('div', { class: 'paas-ends' }, [el('span', { text: '1 = Very, very low' }), el('span', { text: '5 = Neither' }), el('span', { text: '9 = Very, very high' })]),
    ]));
  });
}

// Pilihan B: usaha mental bagi setiap modaliti (Paas diadaptasi), pada akhir sesi
const MODALITY_QS = [
  ['gaze', 'pointing your phone at the 3D diagram (gaze)', 'Gaze'],
  ['touch', 'dragging the 3D cards with your finger (touch)', 'Touch'],
  ['gesture', 'pinching the cards with your hand in front of the camera (gesture)', 'Gesture'],
  ['speech', 'saying your answer aloud (speech)', 'Speech'],
];
function modalityEffortScreen() {
  return new Promise((resolve) => {
    const vals = {};
    const btn = el('button', { class: 'btn primary', type: 'button', text: 'Submit', disabled: true });
    const cards = MODALITY_QS.map(([key, text, tag]) => {
      const row = el('div', { class: 'paas-row' });
      const render = () => row.replaceChildren(...Array.from({ length: 9 }, (_, i) => el('button', {
        class: 'paas-btn' + (vals[key] === i + 1 ? ' selected' : ''), type: 'button', text: String(i + 1), 'aria-label': PAAS_LABELS.at(i),
        onclick: () => { vals[key] = i + 1; render(); btn.disabled = Object.keys(vals).length < MODALITY_QS.length; },
      })));
      render();
      return el('div', { class: 'tlx' }, [el('span', { class: 'sub-pill', text: tag }), el('p', { class: 'q-text small-q', text: `…${text}?` }), row]);
    });
    screen([
      el('h1', { text: 'Effort for each way of answering' }),
      el('p', { text: 'How much mental effort did it take you to answer by…' }),
      el('div', { class: 'paas-ends' }, [el('span', { text: '1 = Very, very low' }), el('span', { text: '9 = Very, very high' })]),
      ...cards, btn,
    ]);
    btn.onclick = () => resolve(vals);
  });
}

async function interstitial() {
  AR.showDiagram(false);
  ui().replaceChildren(el('section', { class: 'panel panel-tiny' }, [el('p', { text: 'Answer recorded.' })]));
  await sleep(350);
}

function capReached() {
  if (S.cap && S.cap.ms >= CONFIG.SESSION_CAP_MIN * 60000) S.timedOut = true;
  return !!S.timedOut;
}

async function markTimedOut(sub, rounds, activeMs) {
  await Store.saveSubtopicResult(`${S.sessionId}_${sub}`, {
    relearn_active_s: activeMs === null ? null : Math.round(activeMs / 100) / 10,
    rounds_done: rounds, rounds_to_criterion: null, criterion_met: false, timed_out: true,
  });
}

async function relearn(sub, wrongFromUji) {
  const timer = new ActiveTimer();
  timer.start();
  const both = [timer, S.cap];
  const pauseAll = () => both.forEach((t) => t && t.pause());
  const resumeAll = () => both.forEach((t) => t && t.resume());
  logEvent({ type: 'relearn_start', section: sub });
  let round = 0;
  let wrong = wrongFromUji;
  for (;;) {
    if (capReached()) {
      const ms = timer.stop();
      logEvent({ type: 'relearn_timed_out', section: sub, rounds: round, active_ms: Math.round(ms) });
      await markTimedOut(sub, round, ms);
      return;
    }
    overlayMode();
    pauseAll(); await AR.ensureCamera(); resumeAll();   // masa membuka kamera tidak dikira
    await showContent(sub, {
      wrongItems: wrong.map((w) => w.item.versions[w.versionIndex]),
      round, logEvent,
    });
    round++;
    const results = await runRound(blockOrder(ITEMS.filter((it) => it.subtopic === sub)), round, both);
    const score = results.filter((r) => r.result.correct).length;
    if (score >= CONFIG.CRITERION) break;
    wrong = results.filter((r) => !r.result.correct);
    if (capReached()) continue;   // terus ke rekod "timed out" di atas
    await message('Try again', [`${wrong.length} question(s) not yet correct. Review the content again, then try once more.`], 'Review');
  }
  const ms = timer.stop();
  logEvent({ type: 'relearn_end', section: sub, rounds: round, active_ms: Math.round(ms) });
  await Store.saveSubtopicResult(`${S.sessionId}_${sub}`, {
    relearn_active_s: Math.round(ms / 100) / 10,
    rounds_to_criterion: round, rounds_done: round,
    criterion_met: true, timed_out: false,
  });
  await message('Part complete', [`You reached the target for ${SUBTOPICS[sub]}.`], 'Continue');
}

// ------------------------------------------------------ PAPARAN UMUM
function message(title, paras, btnText) {
  AR.showDiagram(false);
  const btn = el('button', { class: 'btn primary', type: 'button', text: btnText });
  screen([el('h1', { text: title }), ...paras.map((t) => (t instanceof Node ? t : el('p', { text: t }))), btn]);
  return waitClick(btn);
}

function choose(title, paras, options) {
  return new Promise((resolve) => {
    screen([el('h1', { text: title }), ...paras.map((t) => el('p', { text: t })),
      ...options.map((o, i) => el('button', { class: 'btn' + (i === 0 ? ' primary' : ''), type: 'button', text: o, onclick: () => resolve(i) }))]);
  });
}

// Skala Paas (1992), 9 mata
const PAAS_LABELS = ['Very, very low mental effort', 'Very low mental effort', 'Low mental effort', 'Rather low mental effort', 'Neither low nor high mental effort', 'Rather high mental effort', 'High mental effort', 'Very high mental effort', 'Very, very high mental effort'];

function paasScreen(question = 'How much mental effort did you invest in this session?') {
  return new Promise((resolve) => {
    let val = null;
    const btn = el('button', { class: 'btn primary', type: 'button', text: 'Submit', disabled: true });
    const list = el('div', { class: 'scale' });
    const render = () => list.replaceChildren(...PAAS_LABELS.map((l, i) => el('button', {
      class: 'option' + (val === i + 1 ? ' selected' : ''), type: 'button', text: `${i + 1}. ${l}`,
      onclick: () => { val = i + 1; btn.disabled = false; render(); },
    })));
    render();
    screen([el('h1', { text: 'Mental effort' }), el('p', { text: question }), list, btn]);
    btn.onclick = () => resolve(val);
  });
}

function studiedOutsideScreen() {
  return new Promise((resolve) => {
    const opts = [['no', 'No'], ['yes', 'Yes'], ['not_sure', 'Not sure']];
    let val = null;
    const btn = el('button', { class: 'btn primary', type: 'button', text: 'Submit', disabled: true });
    const list = el('div', { class: 'options' });
    const render = () => list.replaceChildren(...opts.map(([k, l]) => el('button', {
      class: 'option' + (val === k ? ' selected' : ''), type: 'button', text: l,
      onclick: () => { val = k; btn.disabled = false; render(); },
    })));
    render();
    screen([
      el('h1', { text: 'One quick question' }),
      el('p', { text: 'Since your last session, have you studied the Activity Lifecycle outside this app (for example notes, slides, videos or lab work)?' }),
      el('p', { class: 'small', text: 'Please answer honestly. Your answer does not affect your course marks.' }),
      list, btn,
    ]);
    btn.onclick = () => resolve(val);
  });
}

const TLX = [
  // Teks rasmi NASA-TLX (Hart & Staveland, 1988)
  ['mental', 'Mental Demand', 'How mentally demanding was the task?', 'Very low', 'Very high'],
  ['physical', 'Physical Demand', 'How physically demanding was the task?', 'Very low', 'Very high'],
  ['temporal', 'Temporal Demand', 'How hurried or rushed was the pace of the task?', 'Very low', 'Very high'],
  ['performance', 'Performance', 'How successful were you in accomplishing what you were asked to do?', 'Perfect', 'Failure'],
  ['effort', 'Effort', 'How hard did you have to work to accomplish your level of performance?', 'Very low', 'Very high'],
  ['frustration', 'Frustration', 'How insecure, discouraged, irritated, stressed, and annoyed were you?', 'Very low', 'Very high'],
];

function tlxScreen() {
  return new Promise((resolve) => {
    const vals = {};
    const btn = el('button', { class: 'btn primary', type: 'button', text: 'Submit', disabled: true });
    const rows = TLX.map(([key, name, q, lo, hi]) => {
      const out = el('span', { class: 'tlx-val', text: '–' });
      const range = el('input', { type: 'range', min: 0, max: 100, step: 5, value: 50, 'aria-label': name });
      range.addEventListener('input', () => {
        vals[key] = Number(range.value); out.textContent = range.value;
        btn.disabled = Object.keys(vals).length < TLX.length;
      });
      return el('div', { class: 'tlx' }, [el('strong', { text: name }), out, el('p', { class: 'small', text: q }), range,
        el('div', { class: 'tlx-ends' }, [el('span', { text: lo }), el('span', { text: hi })])]);
    });
    screen([el('h1', { text: 'Workload (NASA-TLX)' }), el('p', { text: "Move each slider to rate today's whole session." }), ...rows, btn]);
    btn.onclick = () => resolve(vals);
  });
}

function finishScreen(day0Ms) {
  const next = S.sessionNo + 1;
  const parts = [el('h1', { text: 'Session complete. Thank you!' })];
  if (next < CONFIG.SESSION_DAYS.length) {
    const due = day0Ms + CONFIG.SESSION_DAYS[next] * DAY_MS;
    parts.push(el('p', { text: `Next session: Day ${CONFIG.SESSION_DAYS[next]}, ${formatDate(due)}. You will receive a reminder.` }));
  } else {
    parts.push(el('p', { text: 'You have completed the study session. You may close this page.' }));
  }
  const pending = Store.getMode() === 'sheets' ? Store.pendingCount() : 0;
  const fbErrors = Store.getMode() === 'firebase' && Store.getWriteErrors() > 0;
  if (Store.getMode() === 'local' || pending > 0 || fbErrors) {
    parts.push(el('p', { class: 'small', text: Store.getMode() === 'local'
      ? 'Local mode: download your data and give it to the researcher.'
      : `Some data has not been sent yet${pending ? ` (${pending} records)` : ''}. It will be sent automatically the next time you open this app with internet. To be safe, download a backup and give it to the researcher.` }));
    parts.push(el('button', { class: 'btn', type: 'button', text: 'Download data (JSON)', onclick: Store.exportBackup }));
  }
  screen(parts);
}

window.addEventListener('error', (e) => logEvent({ type: 'js_error', message: String(e.message).slice(0, 300) }));
boot();
