// =====================================================================
// Activity Lifecycle: kad perbuatan + suara = satu jawapan
// Teras (kandungan, peta, telefon maya, kad, teka-teki) disalin daripada
// prototaip SV (lifecycle-action-cards.html). Tambahan v3:
//   - kod peserta (P01...). Kumpulan ikut pilihan pelajar seperti prototaip SV:
//     ada kad -> "Open camera" (AR); tiada kad -> "Use the screen" (sentuh)
//   - Sesi 1: belajar, contoh, 6 teka-teki (ramal, yakin, perhati, terangkan)
//   - Sesi 2: 6 teka-teki ingatan (tiada peta, tiada hint, tiada maklum balas)
//   - setiap jawapan dihantar ke Google Sheets (js/store.js, ada baris gilir)
//   - speech guna SATU pengecam dikongsi (elak masalah cuba semula di iPhone)
// =====================================================================
import { ART } from './cards-art.js';
import { CONFIG } from './config.js';
import * as Store from './store.js';

// ============================================================ TETAPAN
const SIM_ONLY = false; // true = tiada kamera/mikrofon
const SET = {
  STEP_MS: 1500, // masa setiap callback menyala dalam teka-teki (Perhati)
  LEARN_STEP_MS: 2000, // masa setiap callback menyala semasa Belajar (lebih perlahan)
  HOLD_MS: 600
};
const MARKERS = CONFIG.MARKER_SRC;
const CARDS = ['open', 'share', 'home', 'return', 'rotate', 'close']; // susunan sama seperti dalam fail .mind

// Keadaan peserta dan sesi
const P = {
  pid: null,
  session: 1, // 1 atau 2
  day: 0, // jarak hari sejak Sesi 1 bermula
  sid: null, // id sesi dalam Sheets: P01_s1
  t0: 0, // masa sesi bermula (ms)
  s1Start: null, // masa Sesi 1 bermula (ms), dari rekod peserta
  cameraFailed: false
};
const recall = () => P.session === 2; // Sesi 2: ukur ingatan sahaja


// ============================================================ KANDUNGAN
// path: [callback, rupa skrin, kapsyen]. Inilah satu-satunya sumber urutan callback.
const ACT = {
  open: {
    name: 'Open app',
    you: 'You open the app.',
    start: ['home', 'Not running'],
    count: '0',
    path: [
      ['onCreate', 'blank', 'Being built'],
      ['onStart', 'dim', 'Visible'],
      ['onResume', 'app', 'In use']
    ],
    why: 'Android builds the screen, makes it visible, then lets you use it.'
  },
  home: {
    name: 'Home',
    you: 'You press the Home button.',
    start: ['app', 'In use'],
    path: [
      ['onPause', 'dim', 'Not in use'],
      ['onStop', 'home', 'Hidden']
    ],
    why: 'First you stop using the app, then you cannot see it. It is still alive, so onDestroy does not run.'
  },
  return: {
    name: 'Return',
    you: 'You come back to the hidden app.',
    start: ['home', 'Hidden'],
    path: [
      ['onRestart', 'home', 'Waking up'],
      ['onStart', 'dim', 'Visible'],
      ['onResume', 'app', 'In use']
    ],
    why: 'The app was hidden but still alive, so it restarts. onCreate does not run.'
  },
  share: {
    name: 'Share',
    you: 'You tap Share inside the app.',
    start: ['app', 'In use'],
    path: [
      ['onPause', 'share', 'Partly visible']
    ],
    why: 'The share sheet covers only part of the app. You can still see the app, so onStop does not run.'
  },
  rotate: {
    name: 'Rotate',
    you: 'You turn the phone sideways.',
    start: ['app', 'In use'],
    path: [
      ['onPause', 'dim', 'Not in use'],
      ['onStop', 'blank', 'Hidden'],
      ['onDestroy', 'blank', 'Gone'],
      ['onCreate', 'blank', 'Built again'],
      ['onStart', 'dim', 'Visible'],
      ['onResume', 'app', 'In use']
    ],
    why: 'The screen has a new shape, so Android destroys the activity and builds a new one. The count goes back to 0.'
  },
  close: {
    name: 'Close',
    you: 'The app ends with finish().',
    start: ['app', 'In use'],
    path: [
      ['onPause', 'dim', 'Not in use'],
      ['onStop', 'home', 'Hidden'],
      ['onDestroy', 'home', 'Gone']
    ],
    why: 'The app is finished for good, so it goes all the way to onDestroy.'
  },
};
const LEARN = ['open', 'home', 'return', 'share', 'rotate', 'close'];
const CALLS = ['onCreate', 'onStart', 'onResume', 'onPause', 'onStop', 'onRestart', 'onDestroy'];
// Setiap soalan: kad perbuatan + callback ke-miss yang hilang. before menjadikan jawapannya unik.
const USING = 'Before this, you were using the app.';
const ASK = [{
    card: 'home',
    miss: 1,
    before: USING,
    h1: 'Count the lines: two callbacks ran, then nothing more.',
    h2: 'After onPause, you cannot see the app any more.'
  },
  {
    card: 'open',
    miss: 1,
    before: 'Before this, the app was not running.',
    h1: 'The first line is onCreate. When does Android build the app?',
    h2: 'The app is built. Before you can use it, it must become visible.'
  },
  {
    card: 'share',
    miss: 0,
    before: USING,
    h1: 'Only one callback ran. The app is still partly visible.',
    h2: 'You stop using the app, but you can still see it.'
  },
  {
    card: 'rotate',
    miss: 3,
    before: USING,
    h1: 'The app was destroyed, then it came back at once.',
    h2: 'After onDestroy, Android must build the activity again.'
  },
  {
    card: 'return',
    miss: 0,
    before: 'Before this, the app was hidden, but still alive.',
    h1: 'The app was hidden. At the end it is in use again.',
    h2: 'It was not destroyed, so Android does not build it. It starts again.'
  },
  {
    card: 'close',
    miss: 2,
    before: USING,
    h1: 'Three callbacks ran and nothing came back.',
    h2: 'The app ends. What is the very last step on the map?'
  },
];
const calls = (c) => ACT[c].path.map((p) => p[0]);

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
const data = [];
let mode = null,
  token = 0; // token: batalkan animasi lama bila skrin bertukar

// ============================================================ PETA LIFECYCLE
const NODES = {
  onCreate: [70, 24],
  onStart: [200, 24],
  onResume: [330, 24],
  onPause: [330, 152],
  onStop: [200, 152],
  onDestroy: [70, 152],
  onRestart: [200, 88]
};
const EDGES = ['M122 24H146', 'M252 24H276', 'M330 45V129', 'M278 152H254', 'M148 152H124', 'M200 131V111', 'M200 67V47', 'M70 131V47'];
$('map').innerHTML = '<defs><marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="#8b93a5"/></marker></defs>' +
  EDGES.map((d) => `<path class="e" d="${d}" marker-end="url(#arr)"/>`).join('') +
  Object.entries(NODES).map(([n, [x, y]]) => `<g class="n" data-n="${n}"><rect x="${x - 52}" y="${y - 21}" width="104" height="42" rx="10"/><text x="${x}" y="${y + 5}">${n}</text><circle cx="${x - 48}" cy="${y - 13}" r="11"/><text class="k" x="${x - 48}" y="${y - 8.5}"></text></g>`).join('');
const node = (n) => $('map').querySelector(`[data-n="${n}"]`);

function clearMap() {
  for (const n of $('map').querySelectorAll('.n')) n.setAttribute('class', 'n');
}

function light(n, k) {
  const e = node(n);
  e.classList.add('on');
  e.querySelector('.k').textContent = k;
}

// ============================================================ TELEFON MAYA
const cv = document.createElement('canvas');
cv.width = 360;
cv.height = 640;
const g = cv.getContext('2d');
const view = {
  screen: 'app',
  cap: 'In use',
  count: '5',
  turned: false
};
let onPaint = () => {},
  turnPhone = () => {};

function paint() {
  const F = '"Atkinson Hyperlegible", system-ui, sans-serif',
    t = view.turned,
    W = t ? 608 : 328,
    H = t ? 328 : 608;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#16213a';
  g.fillRect(0, 0, 360, 640);
  g.translate(180, 320);
  if (t) g.rotate(-Math.PI / 2);
  g.fillStyle = {
    home: '#9fd3e6',
    blank: '#39435c'
  } [view.screen] || '#fff';
  g.fillRect(-W / 2, -H / 2, W, H);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const text = (s, x, y, px, c = '#16213a') => {
    g.fillStyle = c;
    g.font = `700 ${px}px ${F}`;
    g.fillText(s, x, y);
  };
  if (view.screen === 'home')['#a3194b', '#16213a', '#0f6e56', '#d7263d', '#5b3fb5', '#e08a00'].forEach((c, i) => {
    g.fillStyle = c;
    g.beginPath();
    g.roundRect(-135 + (i % 3) * 98, -190 + Math.floor(i / 3) * 110, 74, 74, 18);
    g.fill();
  });
  else if (view.screen !== 'blank') {
    cake(t ? -150 : 0, t ? -20 : -120, t ? .95 : 1.25);
    text(view.count, t ? 110 : 0, t ? -24 : 105, t ? 170 : 180);
    if (view.screen !== 'app') {
      g.fillStyle = 'rgba(16,24,42,.5)';
      g.fillRect(-W / 2, -H / 2, W, H);
    }
    if (view.screen === 'share') {
      g.fillStyle = '#fff';
      g.beginPath();
      g.roundRect(-164, 20, 328, 290, 26);
      g.fill();
      text('Share', 0, 70, 44);
      ['#0f6e56', '#e08a00', '#5b3fb5'].forEach((c, i) => {
        g.fillStyle = c;
        g.beginPath();
        g.arc(-95 + i * 95, 150, 34, 0, 7);
        g.fill();
      });
    }
  }
  // kapsyen: apa maksudnya bagi pengguna
  g.fillStyle = '#ffd34d';
  g.fillRect(-W / 2, H / 2 - 84, W, 84);
  text(view.cap, 0, H / 2 - 41, 46);
  onPaint();
}

function cake(x, y, s) {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  g.fillStyle = '#a3194b';
  g.beginPath();
  g.moveTo(-62, 12);
  g.lineTo(62, 12);
  g.lineTo(44, 88);
  g.lineTo(-44, 88);
  g.fill();
  g.strokeStyle = '#d66a8d';
  g.lineWidth = 5;
  for (const k of [-34, -12, 12, 34]) {
    g.beginPath();
    g.moveTo(k * 1.2, 16);
    g.lineTo(k * .9, 84);
    g.stroke();
  }
  g.fillStyle = '#f7b7c5';
  for (const [a, b, r] of [
      [-40, 0, 32],
      [40, 0, 32],
      [0, -6, 42],
      [-18, -36, 30],
      [20, -36, 30],
      [0, -62, 22]
    ]) {
    g.beginPath();
    g.arc(a, b, r, 0, 7);
    g.fill();
  }
  g.fillStyle = '#d7263d';
  g.beginPath();
  g.arc(0, -90, 15, 0, 7);
  g.fill();
  g.restore();
}

function pose0(c) { // rupa telefon sebelum perbuatan
  const a = ACT[c];
  Object.assign(view, {
    screen: a.start[0],
    cap: a.start[1],
    count: a.count || '5',
    turned: false
  });
  setTurn(false);
  paint();
}

function setTurn(on) {
  view.turned = on;
  cv.style.transform = on ? 'rotate(90deg)' : '';
  turnPhone(on);
}

function putCard(c, act) { // kad pada skrin, telefon maya di atasnya
  $('card').replaceChildren(el('img', {
    src: ART[c],
    alt: `${ACT[c].name} card`
  }), cv);
  $('card').className = act ? 'tap' : '';
  $('card').onclick = act || null;
  pose0(c);
}
// Jalankan satu kad: peta menyala, telefon berubah, langkah demi langkah
async function run(c, each, stepMs = SET.STEP_MS) {
  const me = ++token;
  clearMap();
  pose0(c);
  await sleep(350);
  for (const [i, [cb, scr, cap]] of ACT[c].path.entries()) {
    if (me !== token) return false;
    light(cb, i + 1);
    Object.assign(view, {
      screen: scr,
      cap
    });
    if (c === 'rotate' && cb === 'onCreate') {
      view.count = '0';
      setTurn(true);
    }
    paint();
    each?.(cb, cap, i);
    await sleep(stepMs);
  }
  return me === token;
}

// ============================================================ SKRIN
// Setiap skrin: tajuk = matlamat, todo (kuning) = apa yang perlu dibuat sekarang
function show({
  step = '',
  title,
  todo = '',
  info = '',
  tone = '',
  slots,
  logc,
  map = false,
  view: v,
  pick,
  cols = 3,
  btn,
  act,
  alt = [],
  opt
}) {
  document.querySelector('header').className = tone;
  $('note').hidden = true;
  $('step').textContent = step;
  $('title').textContent = title;
  $('todo').textContent = todo;
  $('todo').hidden = !todo;
  $('info').textContent = info;
  $('info').hidden = !info;
  $('slots').hidden = !slots;
  if (slots) {
    const [a, , b] = $('slots').children;
    [
      [a, slots[0]],
      [b, slots[1]]
    ].forEach(([e, [t, cls]]) => {
      e.textContent = t;
      e.className = cls;
    });
  }
  $('log').hidden = !logc;
  if (logc) $('log').replaceChildren(...logc);
  $('map').toggleAttribute('hidden', !map);
  if (v !== undefined)
    for (const id of ['ar', 'card', 'deck', 'list', 'form', 'text']) $(id).hidden = id !== v;
  $('view').className = opt && mode === 'sim' ? 'opt' : '';
  $('view').hidden = v === null ? true : v !== undefined ? false : $('view').hidden;
  document.body.className = $('view').hidden || $('ar').hidden ? '' : slots ? 'ar' : 'ar roomy';
  $('pick').hidden = !pick;
  if (pick) {
    $('pick').style.gridTemplateColumns = `repeat(${cols},minmax(0,1fr))`;
    $('pick').replaceChildren(...pick.map(([t, f]) => el('button', {
      type: 'button',
      textContent: t,
      onclick: f
    })));
  }
  $('main').hidden = !btn;
  $('main').disabled = false;
  $('main').textContent = btn || '';
  $('main').onclick = act || null;
  ['alt1', 'alt2'].forEach((id, i) => {
    const x = alt[i];
    $(id).hidden = !x;
    if (x) {
      $(id).textContent = x[0];
      $(id).onclick = x[1];
    }
  });
  $('stage').scrollTop = 0;
}
const steps = (...t) => ($('list').className = 'list', $('list').replaceChildren(...t.map((x, i) => el('li', {}, el('b', {
  textContent: i + 1
}), el('span', {
  textContent: x
})))));

function deck(choose) {
  $('deck').replaceChildren(...CARDS.map((c) => el('button', {
    type: 'button',
    disabled: !choose,
    onclick: () => choose?.(c)
  }, el('img', {
    src: ART[c],
    alt: `${ACT[c].name} card`
  }))));
}

function logcat(q, filled) {
  const c = calls(q.card);
  return [el('small', {
    textContent: q.before
  }), el('ol', {},
    ...c.map((x, i) => {
      const li = el('li', {}, 'D  ');
      if (i !== q.miss) li.append(x + ' Called');
      else li.append(el('mark', {
        textContent: filled || '   ?   '
      }), filled ? ' Called' : '');
      return li;
    }),
    el('li', {
      className: 'end',
      textContent: '(nothing more)'
    }))];
}

// ============================================================ MULA: kod peserta, persetujuan
const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storan disekat */ } }
};
const event = (type, extra = {}) => Store.addEvent({ pid: P.pid, session: P.session, run_id: P.run || null, type, ...extra });

async function boot() {
  try {
    await Store.init();
  } catch (e) {
    console.error(e);
  }
  $('tag').textContent = `v${CONFIG.APP_VERSION}` + (Store.getMode() === 'local' ? ' · LOCAL MODE: data stays on this phone' : '');
  welcome();
}

function welcome(err = '') {
  token++;
  const inp = $('pidIn');
  if (!inp.value) inp.value = ls.get('lc_last_pid') || '';
  $('formErr').textContent = err;
  show({
    step: 'Activity lifecycle',
    title: 'What does Android run when you use an app?',
    todo: 'Type your matric number, for example A123456. Use the same number in Session 2.',
    view: 'form',
    btn: 'Continue',
    act: login
  });
  inp.onkeydown = (e) => { if (e.key === 'Enter') login(); };
}

async function login() {
  const pid = $('pidIn').value.trim().toUpperCase();
  if (!CONFIG.PID_RE.test(pid)) {
    $('formErr').textContent = 'Enter your matric number, for example A123456.';
    return;
  }
  $('main').disabled = true;
  $('main').textContent = 'Checking…';
  let rec = null;
  try {
    rec = await Store.getParticipant(pid);
  } catch (e) {
    $('main').disabled = false;
    $('main').textContent = 'Continue';
    $('formErr').textContent = e.message;
    return;
  }
  ls.set('lc_last_pid', pid);
  P.pid = pid;
  const done = Number(rec?.sessions_completed) || 0;
  if (done >= CONFIG.SESSIONS) return allDone();
  P.session = done + 1;
  P.s1Start = Number(rec?.s1_start_ms) || null;
  if (P.session === 1) consent();
  else confirmTwo();
}

// Sesi 2: pastikan pelajar sudah mendapat arahan penyelidik (elak masuk awal)
function confirmTwo() {
  token++;
  show({
    step: `${P.pid} · Session 2`,
    title: 'Did the researcher tell you to start Session 2 now?',
    todo: 'Start Session 2 only when the researcher tells you to.',
    view: null,
    btn: 'Yes, start Session 2',
    act: sessionTwo,
    alt: [['No, not yet', () => show({
      step: `${P.pid} · Session 2`,
      title: 'Please wait for the researcher’s instruction',
      todo: 'Nothing was recorded. You can close this page.',
      view: null
    })]]
  });
}

function consent() {
  token++;
  $('text').replaceChildren(
    el('p', { textContent: 'This is a usability test of a learning app about the Android activity lifecycle. There are two short sessions. Session 1 takes about 12 minutes today. Session 2 takes about 3 minutes, on another day.' }),
    el('p', { textContent: 'You will use six printed cards with your phone camera, and say some answers aloud. If you have no cards, you can tap them on the screen instead.' }),
    el('p', { textContent: 'The app records your answers, how long you take, how sure you are, and the text of what you say. Camera video and sound are not stored. Speech recognition uses your browser service (Google or Apple), which may process the sound on their servers.' }),
    el('p', { textContent: 'Your matric number is stored so the researcher can match your two sessions. Your name is not stored. The data is seen only by the research team, and your matric number will not appear in any report or paper. Taking part is voluntary. You may stop at any time, with no effect on your course marks.' })
  );
  show({
    step: `${P.pid} · Before you start`,
    title: 'Do you agree to take part?',
    view: 'text',
    btn: 'I agree',
    act: () => {
      beginSession();
      if (SIM_ONLY) {
        mode = 'sim';
        mapIntro();
      } else choosePlay(mapIntro);
    },
    alt: [['I do not agree', declined]]
  });
}

function declined() {
  event('consent_declined');
  show({ step: P.pid, title: 'Thank you', todo: 'Nothing was recorded about your answers. You can close this page.', view: null });
}

function allDone() {
  show({ step: P.pid, title: 'You have finished both sessions', todo: 'Thank you for taking part. You can close this page.', view: null });
}

function beginSession() {
  P.t0 = Date.now();
  P.run = Math.random().toString(36).slice(2, 10); // asingkan cubaan berulang dengan kod yang sama
  P.pz0 = null;
  P.sid = `${P.pid}_s${P.session}`;
  P.order = ASK.map((_, i) => i);
  if (recall()) { // Sesi 2: susunan soalan dikocok
    for (let i = P.order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [P.order[i], P.order[j]] = [P.order[j], P.order[i]];
    }
  }
  if (P.session === 1) {
    P.s1Start = P.t0;
    P.day = 0;
    Store.saveParticipant(P.pid, {
      pid: P.pid,
      study: CONFIG.STUDY,
      consent_version: CONFIG.CONSENT_VERSION,
      consent_iso: new Date(P.t0).toISOString(),
      s1_start_ms: P.t0,
      sessions_completed: 0
    });
  } else {
    P.day = P.s1Start ? +((P.t0 - P.s1Start) / 86400000).toFixed(2) : null;
  }
  Store.saveSession(P.sid, {
    pid: P.pid,
    session: P.session,
    day: P.day,
    run_id: P.run,
    status: 'started',
    started_iso: new Date(P.t0).toISOString(),
    question_order: P.order.map((i) => ASK[i].card).join(','),
    app_version: CONFIG.APP_VERSION,
    study: CONFIG.STUDY,
    store_mode: Store.getMode(),
    user_agent: navigator.userAgent
  });
  event('session_start');
}

function choosePlay(next) {
  steps('Put the six printed cards on a table.', 'Hold your phone above one card, so you see the whole card.', 'Tap Open camera and allow the camera. Later, allow the microphone too.');
  show({
    step: recall() ? 'Session 2 · Get ready' : 'Get ready',
    title: 'Do you have the six printed cards?',
    todo: 'If yes, do these three things.',
    view: 'list',
    btn: 'Open camera',
    act: () => camera(next),
    alt: [
      ['No cards? Use the screen', () => {
        event('chose_screen');
        mode = 'sim';
        next();
      }]
    ]
  });
}
async function camera(next) {
  $('main').disabled = true;
  $('main').textContent = 'Opening camera…';
  $('alt1').hidden = true;
  try {
    $('ar').hidden = false;
    $('list').hidden = true;
    await openAR();
    mode = 'ar';
    next();
  } catch (e) {
    console.error(e);
    P.cameraFailed = true;
    event('camera_failed', { detail: String(e?.message || e).slice(0, 200) });
    show({
      step: 'Get ready',
      title: 'The camera did not open',
      todo: 'Allow the camera in your browser and reload. Or use the cards on the screen.',
      view: 'list',
      btn: 'Use the screen',
      act: () => {
        mode = 'sim';
        next();
      }
    });
  }
}

function mapIntro() {
  token++;
  clearMap();
  deck(null);
  show({
    step: 'Learn',
    title: 'This map is the life of an app',
    todo: 'Each box is a callback: code that Android runs for you.',
    map: true,
    view: 'deck',
    info: 'Each card is something you do. Every card lights up its own path on the map.',
    btn: 'See the first card',
    act: () => learn(0)
  });
}

// ============================================================ SESI 2 (ingatan)
function sessionTwo() {
  token++;
  steps('Six Logcat puzzles, like last time.', 'No map and no hints this time. Answer from memory.', 'It takes about 3 minutes.');
  show({
    step: `${P.pid} · Session 2`,
    title: 'Welcome to Session 2',
    todo: 'Six short puzzles to check what you still remember.',
    view: 'list',
    btn: 'Start',
    act: () => {
      beginSession();
      if (SIM_ONLY) {
        mode = 'sim';
        puzzle(0);
      } else choosePlay(() => puzzle(0));
    }
  });
}

// ============================================================ BELAJAR
function learn(i) {
  const c = LEARN[i],
    a = ACT[c],
    step = `Learn: card ${i + 1} of 6`;
  token++;
  clearMap();
  const go = async () => {
    // Penerangan penuh dipaparkan sepanjang animasi, supaya pelajar sempat membaca
    const ok = await run(c, (cb, cap, k) => show({
      step: `${step}: ${a.name}`,
      title: `${k + 1}. ${cb}()`,
      todo: `The app is now: ${cap.toLowerCase()}`,
      map: true,
      info: `${a.you} ${a.why}`
    }), SET.LEARN_STEP_MS);
    if (!ok) return;
    show({
      step: `${step}: ${a.name}`,
      title: calls(c).join(' → '),
      todo: a.you,
      map: true,
      info: a.why,
      btn: i < 5 ? 'Next card' : 'I am ready for an example',
      act: () => (i < 5 ? learn(i + 1) : example()),
      alt: [
        ['Play again', go]
      ]
    });
  };
  if (mode === 'sim') {
    putCard(c, () => {
      $('card').className = '';
      $('card').onclick = null;
      go();
    });
    show({
      step,
      title: a.you,
      todo: 'Tap the card to see what Android runs.',
      map: true,
      view: 'card'
    });
    return;
  }
  pose0(c);
  let wrong = null;
  show({
    step,
    title: a.you,
    todo: `Find the ${a.name} card. Hold the phone above it.`,
    map: true,
    view: 'ar'
  });
  watch((seen) => {
    if (seen === c) {
      go();
      return true;
    }
    if (seen && seen !== wrong) {
      wrong = seen;
      $('todo').textContent = `That is the ${ACT[seen].name} card. Find the ${a.name} card.`;
    }
    return false;
  });
}

// ============================================================ CONTOH (bukan salah satu daripada enam soalan)
function example() {
  const q = {
      card: 'home',
      miss: 0,
      before: USING
    },
    step = 'Example',
    none = ['1. Action ?', 'now'],
    none2 = ['2. Callback ?', ''];
  token++;
  clearMap();
  putCard('home');
  const v = mode === 'ar' ? null : 'card';
  show({
    step,
    title: 'Logcat prints each callback as it runs',
    todo: 'One line is missing. You will find two things.',
    slots: [none, none2],
    logc: logcat(q),
    view: null,
    info: 'Which action made this Logcat? And which callback is missing?',
    btn: 'Show me how',
    act: () =>
      show({
        step: 'Example, part 1',
        title: 'Find the action first',
        todo: 'The last line is onStop. Then nothing more. So the app is hidden, but not destroyed.',
        slots: [
          ['Home', 'in'],
          ['2. Callback ?', 'now']
        ],
        logc: logcat(q),
        view: v,
        info: 'That is the Home card.',
        btn: 'Next',
        act: () =>
          show({
            step: 'Example, part 2',
            title: 'Then find the missing callback',
            todo: 'Home runs two callbacks. Which one comes before onStop?',
            slots: [
              ['Home', 'in'],
              ['onPause', 'in']
            ],
            logc: logcat(q, 'onPause'),
            view: v,
            info: 'It is onPause. Home + onPause is the full answer.',
            btn: 'Next',
            act: () => {
              steps('Choose the card for the action.', mode === 'ar' ? 'Say the missing callback.' : 'Choose the missing callback.', 'Say how sure you are. Then see what really runs.');
              show({
                step: 'Your turn',
                title: 'Six puzzles, three steps each',
                todo: 'You need both the card and the callback.',
                view: 'list',
                info: 'Not sure? Tap Hint. A wrong answer is fine: you will see why.',
                btn: 'Start puzzle 1',
                act: () => puzzle(0)
              });
            }
          })
      })
  });
}

// ============================================================ SOALAN
// Sesi 1: seperti prototaip SV (hint, perhati, cuba lagi, terangkan).
// Sesi 2: tiada peta, tiada hint, tiada maklum balas; satu cubaan sahaja.
let r = null; // keadaan soalan semasa
const N = ASK.length;
function puzzle(i, retry) {
  token++;
  if (i === 0 && !retry && !P.pz0) P.pz0 = Date.now(); // masa teka-teki bermula (Puzzle 1 / Question 1 dipaparkan)
  const q = ASK[P.order[i]];
  r = {
    i,
    q,
    t0: performance.now(),
    attempt: retry ? 2 : 1,
    card: retry?.card ?? null,
    word: retry?.word ?? null,
    hints: [],
    shown: [],
    heard: [],
    tries: 0,
    errors: [],
    lost: 0,
    how: retry?.how ?? 'touch',
    sure: null
  };
  r.step = recall() ? `Question ${i + 1} of ${N}` : `Puzzle ${i + 1} of ${N}${retry ? ', second try' : ''}`;
  if (!r.card) askCard();
  else askWord();
}
const slotNow = () => [r.card ? [ACT[r.card].name, 'in'] : ['1. Action ?', 'now'], r.word ? [r.word, 'in'] : ['2. Callback ?', r.card ? 'now' : '']];
const hint = (k) => ['Hint', () => {
  r.hints.push(k === 'h1' ? 'card' : 'word');
  $('info').textContent = 'Hint: ' + r.q[k];
  $('info').hidden = false;
  $('alt1').hidden = true;
}];

// Langkah 1: kad perbuatan
function askCard() {
  const me = r,
    base = {
      step: `${r.step}. Step 1 of 3`,
      title: 'Which action made this Logcat?',
      slots: slotNow(),
      logc: logcat(r.q),
      alt: recall() ? [] : [hint('h1')]
    };
  const choose = (c) => {
    r.card = c;
    r.shown.push(c);
    r.cardMs ??= performance.now() - r.t0;
    if (r.word) askSure();
    else askWord();
  };
  if (mode === 'sim') {
    deck(choose);
    show({
      ...base,
      todo: 'Tap the card that fits.',
      view: 'deck'
    });
    return;
  }
  show({
    ...base,
    todo: 'Hold your phone above the card that fits.',
    view: 'ar'
  });
  let shown = null;
  watch((c) => {
    if (r !== me || r.card) return true;
    if (c !== shown) {
      shown = c;
      if (c) pose0(c);
      $('main').hidden = !c;
      if (c) {
        $('main').textContent = `Use the ${ACT[c].name} card`;
        $('main').disabled = false;
        $('main').onclick = () => choose(c);
      }
      $('todo').textContent = c ? `I see the ${ACT[c].name} card. Use it, or show another card.` : 'Hold your phone above the card that fits.';
    }
    return false;
  });
}

// Langkah 2: callback yang hilang
const SR = SIM_ONLY ? null : (window.SpeechRecognition || window.webkitSpeechRecognition);

function askWord() {
  const v = mode === 'ar' ? 'ar' : 'card',
    change = ['Change card', () => {
      r.card = null;
      askCard();
    }];
  const base = {
    step: `${r.step}. Step 2 of 3`,
    title: 'Which callback is missing?',
    slots: slotNow(),
    logc: logcat(r.q),
    view: v,
    opt: true
  };
  if (mode === 'sim') putCard(r.card);
  const set = (w, how) => {
    r.word = w;
    r.how = how;
    r.wordMs = performance.now() - r.t0;
    askSure();
  };
  if (!SR || r.touch || mode === 'sim') {
    show({
      ...base,
      todo: 'Tap the callback for the yellow line.',
      pick: CALLS.map((c) => [c, () => set(c, 'touch')]),
      cols: 3,
      alt: recall() ? [change] : [hint('h2'), change]
    });
    return;
  }
  const choose = ['Choose instead', () => {
    r.touch = true;
    askWord();
  }];
  show({
    ...base,
    todo: r.note || 'Tap the button. Then say it, for example “on pause”.',
    btn: 'Tap and say it',
    act: () => speak(set),
    alt: recall() ? [choose] : [hint('h2'), choose]
  });
}

function hear(list) { // onRestart disemak sebelum onStart kerana bunyinya hampir sama
  for (const t of list) {
    const s = t.toLowerCase().replace(/[^a-z ]/g, ' ');
    for (const [c, re] of [
        ['onRestart', /re ?start/],
        ['onStart', /start/],
        ['onCreate', /creat/],
        ['onResume', /resum|presum/],
        ['onPause', /paus|\bpose\b|\bpaws\b/],
        ['onStop', /stop/],
        ['onDestroy', /destr/]
      ])
      if (re.test(s)) return c;
  }
  return null;
}

// ---- Pengecam suara DIKONGSI. Safari iPhone hanya membenarkan satu contoh
// yang berfungsi, dan hasil sering sampai selepas stop(). Jadi: satu contoh,
// stop() (bukan abort), tunggu onend sebelum mula semula, dan tempoh tangguh.
let REC = null,
  recBusy = false;
function getRec() {
  if (!REC) {
    REC = new SR();
    REC.lang = 'en-US';
    REC.interimResults = true;
    REC.maxAlternatives = 3;
    REC.continuous = false;
  }
  return REC;
}
async function recIdle() {
  const t = performance.now();
  while (recBusy && performance.now() - t < 3000) await sleep(100);
  recBusy = false;
}
// Dengar sehingga maxMs atau sehingga stop dipanggil. Pulangkan { alts, all, error }.
async function listen(maxMs, giveStop, stopOnFinal = true) {
  await recIdle();
  const rec = getRec();
  return new Promise((resolve) => {
    let finals = [],
      interim = [],
      text = [],
      error = null,
      settled = false,
      stopping = false,
      grace = null;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(cap);
      clearTimeout(grace);
      resolve({ alts: finals.length ? finals : interim, all: text.join(' ').trim(), error });
    };
    const stop = () => {
      if (stopping) return;
      stopping = true;
      try { rec.stop(); } catch { /* sudah berhenti */ }
      grace = setTimeout(() => { recBusy = false; done(); }, 2500);
    };
    rec.onresult = (e) => {
      let fin = false;
      text = Array.from(e.results).map((x) => x[0].transcript.trim());
      for (let k = e.resultIndex; k < e.results.length; k++) {
        const x = e.results[k],
          a = Array.from(x).map((y) => y.transcript.trim()).filter(Boolean);
        if (x.isFinal) { finals = a; fin = true; } else interim = a;
      }
      if (fin && stopOnFinal) stop();
    };
    rec.onerror = (e) => { error = e.error || 'error'; };
    rec.onend = () => { recBusy = false; done(); };
    const cap = setTimeout(stop, maxMs);
    try {
      rec.start();
      recBusy = true;
    } catch (e) {
      error = e.name || 'start';
      recBusy = false;
      done();
      return;
    }
    giveStop?.(stop);
  });
}

async function speak(set) {
  const me = r;
  $('main').textContent = 'Listening… tap here when done';
  $('main').disabled = false;
  $('alt1').hidden = $('alt2').hidden = true;
  const res = await listen(7000, (stop) => { $('main').onclick = () => { $('main').disabled = true; $('main').textContent = 'Checking…'; stop(); }; });
  if (r !== me) return;
  const best = res.alts[0] || null;
  if (best) r.heard.push(best);
  const w = hear(res.alts);
  if (w) return set(w, 'speech');
  if (res.error) r.errors.push(res.error);
  r.tries++;
  r.note = best ? `I heard “${best}”. Please say a callback, like “on stop”.` : `I did not hear you${res.error ? ` (${res.error})` : ''}. Tap the button, then speak.`;
  if (r.tries >= 3) r.note += ' Or tap “Choose instead”.';
  askWord();
}

// Langkah 3: yakin? (juga mengesahkan apa yang didengar)
function askSure() {
  r.ansMs = performance.now() - r.t0; // masa sehingga jawapan lengkap (kad + callback), sebelum butang yakin
  const again = r.how === 'speech' ? ['Not what I said', () => {
    r.word = null;
    r.note = null;
    r.tries++;
    askWord();
  }] : ['Change callback', () => {
    r.word = null;
    askWord();
  }];
  show({
    step: `${r.step}. Step 3 of 3`,
    title: `Your answer: ${ACT[r.card].name} + ${r.word}`,
    todo: 'How sure are you? Tap one.',
    opt: true,
    slots: slotNow(),
    logc: logcat(r.q, r.word),
    view: mode === 'ar' ? 'ar' : 'card',
    pick: [
      ['Not sure', 1],
      ['A little sure', 2],
      ['Very sure', 3]
    ].map(([t, n]) => [t, () => {
      r.sure = n;
      judge();
    }]),
    cols: 3,
    alt: [again, ['Change card', () => {
      r.card = null;
      askCard();
    }]]
  });
}

// ---- Satu baris data = satu jawapan (satu pelajar, satu soalan, satu cubaan, satu sesi)
function record() {
  const q = r.q,
    word = calls(q.card).at(q.miss),
    cardOk = r.card === q.card,
    wordOk = r.word === word,
    ok = cardOk && wordOk,
    ms = (x) => (x === undefined ? null : Math.round(x));
  return {
    pid: P.pid,
    session: P.session,
    day: P.day,
    condition: mode === 'ar' ? 'ar' : 'touch',
    run_id: P.run,
    question: q.card,
    position: r.i + 1,
    attempt: r.attempt,
    card: r.card,
    word: r.word,
    correct_word: word,
    wrong_part: ok ? 'none' : cardOk ? 'word' : wordOk ? 'card' : 'both',
    correct: ok,
    confidence: r.sure,
    rt_ms: ms(r.ansMs),
    word_ms: ms(r.wordMs),
    card_ms: ms(r.cardMs),
    hint_used: r.hints.length > 0,
    hint_parts: r.hints.join(','),
    answer_input: r.how,
    speech_heard: r.heard.join(' | '),
    speech_retries: r.tries,
    speech_errors: r.errors.join(','),
    marker_lost_ms: mode === 'ar' ? ms(r.lost) : null,
    cards_shown: r.shown.join(','),
    why_text: null,
    at: new Date().toISOString()
  };
}
function send(rec) {
  if (rec._sent) return;
  rec._sent = true;
  const { _sent, ...row } = rec;
  data.push(row);
  Store.addItemResponse(row);
}

// KAD + CALLBACK = satu jawapan. Peta menunjukkan laluan kad yang dipilih.
async function judge() {
  if (r.sure === null) {
    askSure();
    return;
  }
  const me = r,
    { q } = r,
    rec = record(),
    cardOk = r.card === q.card,
    word = rec.correct_word,
    wordOk = r.word === word,
    ok = rec.correct;
  if (recall()) { // Sesi 2: simpan, terus ke soalan seterusnya
    send(rec);
    if (r.i < N - 1) puzzle(r.i + 1);
    else finish();
    return;
  }
  if (!ok) send(rec); // jawapan betul dihantar selepas langkah Terangkan (why_text)
  const A = ACT[r.card],
    runs = calls(r.card),
    inPath = runs.includes(r.word);
  if (mode === 'sim') putCard(r.card);
  const v = mode === 'ar' ? 'ar' : 'card';
  const marks = [
    [A.name + (cardOk ? ' ✓' : ' ✗'), 'in ' + (cardOk ? 'yes' : 'no')],
    [r.word + (wordOk ? ' ✓' : ' ✗'), 'in ' + (wordOk ? 'yes' : 'no')]
  ];
  show({
    step: r.step,
    title: `What does ${A.name} really run?`,
    todo: 'Watch the map.',
    map: true,
    view: v
  });
  if (!await run(r.card) || r !== me) {
    if (ok) send(rec);
    return;
  }
  node(r.word).classList.add('said');
  if (ok) {
    explain(rec, marks);
    return;
  }
  // Salah: katakan bahagian mana yang betul, dan sebabnya
  const path = runs.join(' → ');
  const msg = !cardOk && wordOk ? `${r.word} is the missing line. But ${A.name} runs ${path}, and that does not match the Logcat.` :
    cardOk ? (inPath ? `${A.name} is the right action. It does run ${r.word}, but not at the missing line.` : `${A.name} is the right action. But it never runs ${r.word}.`) :
    `${A.name} runs ${path}. That does not match the Logcat.`;
  const title = cardOk ? 'Not yet. Change the callback' : wordOk ? 'Not yet. Change the card' : 'Not yet. Change both';
  if (r.attempt === 1) {
    show({
      step: r.step,
      title,
      todo: msg,
      tone: 'wrong',
      slots: marks,
      map: true,
      info: 'Hint: ' + (cardOk ? q.h2 : q.h1),
      btn: 'Try again',
      act: () => puzzle(r.i, {
        card: cardOk ? r.card : null,
        word: wordOk ? r.word : null,
        how: r.how
      })
    });
    return;
  }
  show({
    step: r.step,
    title: 'Not yet. Let me show you',
    todo: msg,
    tone: 'wrong',
    slots: marks,
    map: true,
    btn: 'Show the answer',
    act: async () => {
      if (mode === 'sim') putCard(q.card);
      const right = [
        [ACT[q.card].name, 'in'],
        [word, 'in']
      ];
      show({
        step: 'The answer',
        title: `${ACT[q.card].name} + ${word}`,
        todo: 'Watch the map.',
        map: true,
        slots: right
      });
      if (!await run(q.card) || r !== me) return;
      node(word).classList.add('said');
      show({
        step: 'The answer',
        title: calls(q.card).join(' → '),
        todo: ACT[q.card].you,
        map: true,
        slots: right,
        info: ACT[q.card].why,
        ...nextBtn()
      });
    }
  });
}
const nextBtn = () => (r.i < N - 1 ? {
  btn: `Go to puzzle ${r.i + 2}`,
  act: () => puzzle(r.i + 1)
} : {
  btn: 'See my result',
  act: finish
});

// TERANGKAN: pelajar sebut sebabnya (pilihan), kemudian penerangan
function explain(rec, marks) {
  const { q } = r,
    base = {
      step: `${r.step}. Correct!`,
      title: calls(q.card).join(' → '),
      tone: 'right',
      slots: marks,
      map: true
    };
  const end = (said) => {
    rec.why_text = said || null;
    send(rec);
    show({
      ...base,
      todo: said ? `You said: “${said}”` : ACT[q.card].you,
      info: ACT[q.card].why,
      ...nextBtn()
    });
  };
  if (!SR || mode === 'sim') {
    end();
    return;
  }
  show({
    ...base,
    todo: 'Why does this happen? Say it in one sentence.',
    btn: 'Tap and say why',
    act: async () => {
      const me = r;
      $('main').textContent = 'Listening… tap here when done';
      $('alt1').hidden = true;
      const res = await listen(15000, (stop) => { $('main').onclick = () => { $('main').disabled = true; stop(); }; }, false);
      if (r !== me) return;
      end(res.all || res.alts[0] || '');
    },
    alt: [
      ['Skip', () => end()]
    ]
  });
}

// ============================================================ TAMAT
async function finish() {
  token++;
  const pzEnd = Date.now(); // masa teka-teki tamat (puzzle terakhir selesai)
  stopAR();
  const rows = data.filter((x) => x.run_id === P.run && x.attempt === 1);
  const first = P.order.map((k) => rows.find((x) => x.question === ASK[k].card));
  const good = (x) => x?.wrong_part === 'none' && !x.hint_used;
  const n = first.filter(good).length;
  $('list').replaceChildren(...P.order.map((k, i) => el('li', {}, el('b', {
    className: good(first[i]) ? 'yes' : 'no',
    textContent: good(first[i]) ? '✓' : '!'
  }), el('span', {
    textContent: `${ACT[ASK[k].card].name}: ${calls(ASK[k].card).join(' → ')}`
  }))));
  const end = Date.now();
  Store.saveSession(P.sid, {
    status: 'completed',
    ended_iso: new Date(end).toISOString(),
    duration_ms: end - P.t0,
    // Masa bahagian teka-teki sahaja: Puzzle 1 dipaparkan -> puzzle terakhir selesai
    puzzles_start_iso: P.pz0 ? new Date(P.pz0).toISOString() : null,
    puzzles_end_iso: new Date(pzEnd).toISOString(),
    puzzles_ms: P.pz0 ? pzEnd - P.pz0 : null,
    // Jumlah masa menjawab sahaja (rt_ms cubaan pertama, tanpa maklum balas/cubaan kedua)
    answer_ms_total: rows.reduce((t, x) => t + (x.rt_ms || 0), 0),
    condition: mode === 'ar' ? 'ar' : 'touch',
    camera_failed: P.cameraFailed,
    n_right_first: n,
    n_hint: rows.filter((x) => x.hint_used).length
  });
  Store.saveParticipant(P.pid, {
    sessions_completed: P.session,
    [`s${P.session}_condition`]: mode === 'ar' ? 'ar' : 'touch',
    [`s${P.session}_end_iso`]: new Date(end).toISOString(),
    ...(P.session === 2 ? { s2_day: P.day } : {})
  });
  event('session_end', { duration_ms: end - P.t0 });
  const last = P.session >= CONFIG.SESSIONS;
  $('list').className = 'list compact';
  const head = {
    step: `${P.pid} · Session ${P.session} finished`,
    title: `Congratulations! You have finished Session ${P.session}.`,
    todo: `You got ${n} of ${N} right${recall() ? '' : ' without help'}.`,
    view: 'list'
  };
  const note = () => {
    $('note').replaceChildren(
      ...(last ? [] : [el('div', { className: 'warn' },
        'Please wait for the researcher’s instruction before you start Session 2. Do not log in again before that. Use the same matric number: ',
        el('b', { textContent: P.pid }), '.')])
    );
    $('note').hidden = false;
    $('view').className = 'done';
  };
  show({ ...head, info: 'Saving your answers… please keep this page open.' });
  note();
  const ok = await Store.drain(30000);
  show({
    ...head,
    info: ok ? 'Saved.' : `${Store.pendingCount()} answers are not sent yet. Connect to the internet, then tap the button.`,
    ...(ok ? { btn: 'Done', act: doneScreen } : { btn: 'Send again', act: finish2 })
  });
  note();
}
async function finish2() {
  $('main').disabled = true;
  $('main').textContent = 'Sending…';
  const ok = await Store.drain(30000);
  $('main').disabled = false;
  $('info').textContent = ok ? 'Saved.' : `${Store.pendingCount()} answers are not sent yet. Connect to the internet, then tap the button.`;
  $('main').textContent = ok ? 'Done' : 'Send again';
  if (ok) $('main').onclick = doneScreen;
}
function doneScreen() {
  token++;
  show({ step: P.pid, title: 'Thank you', todo: 'You can close this tab now.', view: null });
}

// ============================================================ KAMERA (MindAR)
let seenNow = () => null,
  squareUp = () => {};
// fn(kad) dipanggil setiap kali kad yang stabil bertukar; pulangkan true untuk berhenti
function watch(fn) {
  const me = token;
  let last, since = 0,
    told, t = performance.now();
  const tick = () => {
    if (me !== token) return;
    const now = performance.now(),
      c = seenNow();
    if (!c && r) r.lost += now - t;
    t = now;
    if (c !== last) {
      last = c;
      since = now;
    }
    if (told !== c && now - since > (c ? SET.HOLD_MS : 1500)) {
      told = c;
      if (c) squareUp();
      if (fn(c)) return;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
let AR = null; // contoh MindAR, untuk dihentikan pada akhir sesi (kurangkan panas)
function stopAR() {
  try { AR?.renderer.setAnimationLoop(null); AR?.stop(); } catch { /* sudah berhenti */ }
  AR = null;
  seenNow = () => null;
}
async function openAR() {
  if (CONFIG.TEST) { // ujian automatik: kad 'dilihat' melalui window.__seen
    seenNow = () => window.__seen || null;
    return;
  }
  const THREE = await import('three');
  const {
    MindARThree
  } = await import('mindar-image-three');
  const m = new MindARThree({
    container: $('ar'),
    imageTargetSrc: MARKERS,
    uiScanning: 'no',
    uiLoading: 'no',
    uiError: 'no',
    filterMinCF: 0.001,
    filterBeta: 1000
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const side = new THREE.MeshBasicMaterial({
    color: 0x16213a
  });
  const phone = new THREE.Mesh(new THREE.BoxGeometry(.415, .738, .02), [side, side, side, side, new THREE.MeshBasicMaterial({
    map: tex
  }), side]);
  phone.position.set(0, -.161, .02); // tepat di atas telefon yang dilukis pada kad
  let seen = null,
    base = 0,
    turned = false;
  const anchors = CARDS.map((c, i) => {
    const a = m.addAnchor(i);
    a.onTargetFound = () => {
      seen = i;
      a.group.add(phone);
    };
    a.onTargetLost = () => {
      if (seen === i) seen = null;
    };
    return a;
  });
  const place = () => {
    phone.rotation.z = base - (turned ? Math.PI / 2 : 0);
  };
  onPaint = () => {
    tex.needsUpdate = true;
  };
  seenNow = () => (seen === null ? null : CARDS[seen]);
  squareUp = () => {
    if (seen === null) return;
    const e = anchors[seen].group.matrix.elements;
    base = -Math.round(Math.atan2(e[1], e[0]) / (Math.PI / 2)) * Math.PI / 2;
    place();
  };
  turnPhone = (on) => {
    turned = on;
    place();
  };
  m.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
  await m.start();
  AR = m;
  new ResizeObserver(() => {
    if ($('ar').clientHeight) m.resize();
  }).observe($('ar'));
  m.renderer.setAnimationLoop(() => m.renderer.render(m.scene, m.camera));
}

document.fonts?.ready.then(paint);
paint();
boot();
