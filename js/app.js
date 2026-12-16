import { t, setLang, getLang, esc } from './i18n.js';
import * as tts from './speech.js';
import { Tracker, distanceM, formatDistance } from './geo.js';
import { DARSHAN, STOPS, ROUTE, PHRASES, KNOW } from '../data/content.js';
import { setRoute, getRoute, project, forward, sliceTo, loadRoad } from './route.js';

/* ============================== State ============================== */
const KEY = 'arunGuide.v1';
const DEFAULTS = {
  lang: null, darshanStep: 0, darshanDone: false, visited: {}, giriDone: false,
  scale: 0, family: '', meet: '', hints: {}, gps: null, tilesDone: false,
};
const state = load();
function load() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
  catch { return { ...DEFAULTS }; }
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode */ } }

const params = new URLSearchParams(location.search);
if (params.has('reset')) {
  try { localStorage.removeItem(KEY); } catch {}
  navigator.serviceWorker?.getRegistrations?.().then(rs => rs.forEach(r => r.unregister()));
  if (window.caches) caches.keys().then(ks => ks.forEach(k => caches.delete(k)));
  location.replace(location.pathname);
}
if (params.get('lang') === 'te' || params.get('lang') === 'en') { state.lang = params.get('lang'); save(); }

const LINGAMS = STOPS.filter(s => s.kind === 'lingam');
const byId = Object.fromEntries(STOPS.map(s => [s.id, s]));
const $ = sel => document.querySelector(sel);
const view = $('#view');

/* ======================= Geometry prep (route) ===================== */
setRoute(ROUTE);
function computeStopAlong() { for (const s of STOPS) s.along = project([s.lat, s.lng]).along; }
computeStopAlong();
// Arrival radius: never overlapping with the nearest other stop.
for (const s of STOPS) {
  let nn = Infinity;
  for (const o of STOPS) if (o !== s) nn = Math.min(nn, distanceM([s.lat, s.lng], [o.lat, o.lng]));
  s.radius = Math.max(40, Math.min(90, Math.round(nn * 0.45)));
}

/* ============================== Helpers ============================ */
function applyLang() {
  setLang(state.lang || 'te');
  document.documentElement.lang = getLang();
  document.querySelectorAll('[data-t]').forEach(el => { el.textContent = t(el.dataset.t); });
  document.title = `${t('appTitle')} · ${getLang() === 'te' ? 'Arunachalam Guide' : 'అరుణాచలం గైడ్'}`;
}
function applyScale() {
  document.documentElement.classList.remove('scale-1', 'scale-2');
  if (state.scale) document.documentElement.classList.add(`scale-${state.scale}`);
}
let toastTimer;
function hideToast() { clearTimeout(toastTimer); $('#toast').classList.remove('show'); }
function toast(msg, ms = 6000) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}
function L2(obj) { return t(obj); }
function list(obj) { const v = obj?.[getLang()] ?? obj?.en ?? []; return Array.isArray(v) ? v : [v]; }
function paras(text) { return String(text || '').split(/\n+/).map(p => `<p>${esc(p)}</p>`).join(''); }

function listenBtn(id, extraClass = '') {
  return `<button class="btn listen ${extraClass}" data-action="speak" data-speak="${id}" aria-pressed="false"><span aria-hidden="true">🔊</span> <span>${t('listen')}</span></button>`;
}
// Registry of speakable texts for the current render.
let speakables = {};
function regSpeak(id, text, lang = getLang()) { speakables[id] = { text, lang }; return id; }

function doSpeak(id, btn) {
  const s = speakables[id];
  if (!s) return;
  if (!tts.isSupported()) { toast(t('noSpeech')); return; }
  const res = tts.speak(s.text, s.lang, btn);
  if (res === 'novoice' && !state.hints[`voice-${s.lang}`]) {
    state.hints[`voice-${s.lang}`] = 1; save();
    toast(t('noVoice'), 9000);
  }
  // Label swap while playing.
  if (btn) {
    const lbl = btn.querySelector('span:last-child');
    if (lbl && btn.classList.contains('btn')) {
      const sync = () => { lbl.textContent = btn.classList.contains('playing') ? t('stopListen') : t('listen'); };
      sync();
      const mo = new MutationObserver(sync);
      mo.observe(btn, { attributes: true, attributeFilter: ['class'] });
    }
  }
}

/* Soft temple-bell chime (no audio files). */
let actx;
function chime() {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const now = actx.currentTime;
    [[880, 0.12], [1320, 0.06], [1760, 0.03]].forEach(([f, g]) => {
      const o = actx.createOscillator(); const v = actx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      v.gain.setValueAtTime(0.0001, now);
      v.gain.exponentialRampToValueAtTime(g, now + 0.02);
      v.gain.exponentialRampToValueAtTime(0.0001, now + 2.2);
      o.connect(v).connect(actx.destination); o.start(now); o.stop(now + 2.3);
    });
  } catch { /* no audio */ }
}
function unlockAudio() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume?.(); } catch {} }

/* ============================== Router ============================= */
function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const [name, arg] = h.split('/');
  return { name: name || 'home', arg };
}
function go(hash) { if (location.hash !== hash) location.hash = hash; else render(); }
window.addEventListener('hashchange', () => { closeSheet(true); tts.stop(); hideToast(); render(); });

let ui = { more: false, story: false };

function render() {
  applyLang();
  speakables = {};
  const r = state.lang ? route() : { name: 'lang' };
  document.body.className = `screen-${r.name}${ui.more ? ' sheet-more' : ''}${r.name === 'giri' && giri.mode === 'reached' ? ' giri-reached' : ''}`;
  $('#topbar').hidden = r.name === 'lang';
  $('#map-wrap').hidden = r.name !== 'giri';
  if (r.name !== 'giri') leaveGiri();
  if (r.name === 'lang') renderLang();
  else if (r.name === 'darshan') renderDarshan(parseInt(r.arg || state.darshanStep || 0, 10) || 0);
  else if (r.name === 'giri') renderGiri();
  else renderHome();
}

function setTop(title, sub = '') { $('#top-title').textContent = title; $('#top-sub').textContent = sub; }
function setLamps(n, litFn, curIdx = -1, labels = null) {
  const el = $('#lamps');
  if (!n) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = Array.from({ length: n }, (_, i) =>
    `<span class="lamp ${litFn(i) ? 'lit' : ''} ${i === curIdx ? 'cur' : ''}">${litFn(i) ? '🪔' : (labels ? labels[i] : i + 1)}</span>`).join('');
}
function actionbar(html) { return `<div class="actionbar">${html}</div>`; }

/* ========================== Language screen ======================== */
function renderLang() {
  setLamps(0);
  view.innerHTML = `
    <div class="lang-screen">
      <div class="om" aria-hidden="true">ॐ</div>
      <h1>అరుణాచలం గైడ్<br><span class="muted" style="font-size:.8em">Arunachalam Guide</span></h1>
      <p class="muted">భాష ఎంచుకోండి · Choose language</p>
      <button class="btn primary lang-btn" data-action="lang" data-lang="te">తెలుగు</button>
      <button class="btn lang-btn" data-action="lang" data-lang="en">English</button>
    </div>`;
}

/* ============================== Home =============================== */
function giriCount() { return LINGAMS.filter(s => state.visited[s.id]).length; }

function renderHome() {
  setTop(t('appTitle'), t('om'));
  setLamps(0);
  const dDone = state.darshanDone;
  const gCount = giriCount();
  const gDone = state.giriDone;
  const cur = !dDone ? 1 : !gDone ? 2 : 0;
  const darshanStarted = state.darshanStep > 0 && !dDone;
  const giriStarted = gCount > 0 && !gDone;
  const primary = cur === 1
    ? `<button class="btn primary" data-action="go-darshan">${darshanStarted ? t('continue') : t('startDarshan')} →</button>`
    : cur === 2
      ? `<button class="btn primary" data-action="go-giri">${giriStarted ? t('continue') : t('startGiri')} →</button>`
      : `<button class="btn primary" data-action="go-giri">${t('giri')} 🪔</button>`;
  view.innerHTML = `
    <div class="greet"><div class="om-small" aria-hidden="true">ॐ</div><h1>${t('om')}</h1></div>
    <p class="intro">${t('homeIntro')}</p>
    <button class="card step-card ${cur === 1 ? 'current' : ''} ${dDone ? 'done' : ''}" data-action="go-darshan">
      <span class="step-num">${dDone ? '✓' : '1'}</span>
      <span><h2>${t('darshan')}</h2><p>${t('darshanSub')}</p>${dDone ? `<span class="pill">${t('doneTag')}</span>` : ''}</span>
    </button>
    <button class="card step-card ${cur === 2 ? 'current' : ''} ${gDone ? 'done' : ''}" data-action="go-giri">
      <span class="step-num">${gDone ? '✓' : '2'}</span>
      <span><h2>${t('giri')}</h2><p>${t('giriSub')}</p>
      ${gDone ? `<span class="pill">${t('doneTag')}</span>` : gCount ? `<p><b>${t('countDone', { n: gCount })}</b></p>` : ''}</span>
    </button>
    <details class="know card">
      <summary>${t('goodToKnow')}</summary>
      <ul>${KNOW.map(k => `<li>${esc(L2(k))}</li>`).join('')}</ul>
    </details>
    <button class="lang-pill" data-action="toggle-lang">${t('switchLang')}</button>
    ${actionbar(primary)}`;
}

/* ============================== Darshan ============================ */
const DN = DARSHAN.length;

function stepText(s, withL1) {
  const parts = [L2(s.title) + '.', L2(s.l0)];
  if (withL1) parts.push(...list(s.l1));
  return parts.join(' ');
}

function renderDarshan(n) {
  n = Math.max(0, Math.min(n, DN + 1));
  state.darshanStep = n;
  if (n === DN + 1) state.darshanDone = true;
  save();
  setTop(t('darshan'), n >= 1 && n <= DN ? `${t('step')} ${n} ${t('of')} ${DN}` : '');
  setLamps(DN, i => i < n - 1 || state.darshanDone, n - 1);

  if (n === 0) {
    const meet = state.meet || t('meetDefault');
    regSpeak('all', [t('beforeInText'), t('remember3') + ':', t('rem1'), t('rem2', { place: meet }), t('rem3'),
      ...DARSHAN.map((s, i) => `${i + 1}. ${stepText(s, true)}`)].join(' '));
    view.innerHTML = `
      <h2 style="font-size:1.4rem;margin-top:4px">${t('beforeIn')}</h2>
      <p>${t('beforeInText')}</p>
      ${listenBtn('all', 'block')}
      <div class="card remember">
        <h3>${t('remember3')}</h3>
        <ol>
          <li>${t('rem1')}</li>
          <li>${esc(t('rem2', { place: meet }))}</li>
          <li>${t('rem3')}</li>
        </ol>
      </div>
      <div class="card">
        <h3>${t('whatYouSee')}</h3>
        <ol class="overview">
          ${DARSHAN.map((s, i) => `<li><span class="n">${i + 1}</span><span><div class="t">${s.icon} ${esc(L2(s.title))}</div><div class="s">${esc(L2(s.l0))}</div></span></li>`).join('')}
        </ol>
      </div>
      ${actionbar(`<button class="btn primary" data-action="darshan-step" data-n="1">${t('goInside')}</button>`)}`;
    return;
  }

  if (n === DN + 1) {
    regSpeak('fin', `${t('darshanDone')} ${t('darshanDoneText')}`);
    view.innerHTML = `
      <div class="finish">
        <div class="big-lamp" aria-hidden="true">🪔</div>
        <h1>${t('darshanDone')}</h1>
        <p>${t('darshanDoneText')}</p>
        ${listenBtn('fin')}
      </div>
      ${actionbar(`<button class="btn ghost" data-action="darshan-step" data-n="${DN}">← ${t('back')}</button>
        <button class="btn primary" data-action="go-giri">${t('goGiri')}</button>`)}`;
    return;
  }

  const s = DARSHAN[n - 1];
  regSpeak('l0', stepText(s, ui.more));
  if (s.l2) regSpeak('l2', L2(s.l2));
  view.innerHTML = `
    <article class="card" aria-live="polite">
      <div class="place-icon" aria-hidden="true">${s.icon}</div>
      <h2 class="place-name">${esc(L2(s.title))}</h2>
      <p class="l0">${esc(L2(s.l0))}</p>
      <div class="row">
        ${listenBtn('l0')}
        <button class="btn" data-action="more" aria-expanded="${ui.more}">${ui.more ? t('less') + ' ▴' : t('more') + ' ▾'}</button>
      </div>
      ${ui.more ? moreBlock(s) : ''}
    </article>
    ${actionbar(`<button class="btn ghost" data-action="darshan-step" data-n="${n - 1}">← ${t('back')}</button>
      <button class="btn primary" data-action="darshan-step" data-n="${n + 1}">${t('next')} →</button>`)}`;
  if (!state.hints.listenTip) { state.hints.listenTip = 1; save(); toast(t('listenTip'), 6000); }
}

function moreBlock(s, extra = '') {
  return `
    <div class="l1 reveal">
      <ul>${list(s.l1).map(p => `<li>${esc(p)}</li>`).join('')}</ul>
    </div>
    ${s.tip ? `<div class="tip reveal">💡 ${esc(L2(s.tip))}</div>` : ''}
    ${extra}
    ${s.l2 ? (ui.story
      ? `<div class="l2 reveal"><h3 style="margin-bottom:6px">📖 ${t('story')}</h3>${paras(L2(s.l2))}${listenBtn('l2')}</div>`
      : `<button class="btn block" style="margin-top:12px" data-action="story">📖 ${t('story')}</button>`) : ''}`;
}

/* ============================== Giri =============================== */
let map, layers = {}, tracker = null, wakeLock = null, following = true;
let giri = { focus: null, mode: 'onway', lastFix: null, gpsState: 'off' };

function nextTarget() {
  const l = LINGAMS.find(s => !state.visited[s.id]);
  return l ? l.id : 'temple';
}
function stopNum(s) { return s.kind === 'lingam' ? LINGAMS.indexOf(s) + 1 : null; }

function renderGiri() {
  setTop(t('giri'), t('countDone', { n: giriCount() }));
  setLamps(8, i => !!state.visited[LINGAMS[i].id], LINGAMS.findIndex(s => s.id === nextTarget()), LINGAMS.map((_, i) => i + 1));
  initMap();
  if (!giri.focus) { giri.focus = nextTarget(); giri.mode = 'onway'; }
  if (state.giriDone && giri.focus === 'temple' && giri.mode === 'done') return renderGiriDone();
  renderCard();
  maybeStartGps();
  requestAnimationFrame(() => map && map.invalidateSize());
}

function renderGiriDone() {
  regSpeak('fin', `${t('giriDone')}. ${t('giriDoneText')}`);
  view.innerHTML = `
    <div class="finish">
      <div class="big-lamp" aria-hidden="true">🪔</div>
      <h1>${t('giriDone')}</h1>
      <p>${t('giriDoneText')}</p>
      ${listenBtn('fin')}
    </div>
    ${actionbar(`<button class="btn primary" data-action="home">${t('home')}</button>`)}`;
}

function distanceToText(id) {
  const s = byId[id];
  if (!s) return '';
  let d;
  if (giri.lastFix && giri.lastFix.accuracy < 1000) {
    const here = giri.lastFix.here;
    const pr = project(here);
    d = pr && pr.off < 400 ? forward(pr.along, s.along) : distanceM(here, [s.lat, s.lng]);
  } else {
    // No GPS: distance from the previous lingam (or the temple) along the road.
    const idx = LINGAMS.indexOf(s);
    const prev = id === 'temple' ? LINGAMS[LINGAMS.length - 1] : idx > 0 ? LINGAMS[idx - 1] : byId.temple;
    d = forward(prev.along, s.along);
  }
  return `${t('about')} ${formatDistance(d, getLang())}`;
}

function extrasBetween(targetId) {
  const tgt = byId[targetId];
  const idx = LINGAMS.indexOf(tgt);
  const prev = idx > 0 ? LINGAMS[idx - 1] : byId.temple;
  if (!prev || !tgt) return [];
  return STOPS.filter(s => s.kind !== 'lingam' && s.id !== 'temple' && s.order > prev.order && s.order < tgt.order);
}

function cardHead(s) {
  const num = stopNum(s);
  const badge = num ? `<span class="badge">${num}</span>` : `<span class="badge extra" aria-hidden="true">${s.icon}</span>`;
  const meta = [s.dir ? L2(s.dir) : '', s.kind !== 'lingam' && s.id !== 'temple' ? t('optional') : ''].filter(Boolean).join(' · ');
  return `<div class="giri-head">${badge}<div style="flex:1;min-width:0"><h2>${esc(L2(s.name))}</h2>${meta ? `<div class="meta">${esc(meta)}</div>` : ''}</div>
    <button class="icon-btn listen-round" data-action="speak" data-speak="l0" aria-label="${t('listen')}">🔊</button></div>`;
}

function gpsBanner() {
  if (giri.gpsState === 'denied' || giri.gpsState === 'off') return `<div class="banner">📍 ${t('locOff')}</div>`;
  if (giri.gpsState === 'waiting') return `<div class="banner">📡 ${t('locWaiting')}</div>`;
  if (giri.gpsState === 'weak') return `<div class="banner">📡 ${t('locWeak')}</div>`;
  return '';
}

function renderCard() {
  const s = byId[giri.focus] || byId[nextTarget()];
  const reached = giri.mode === 'reached';
  const isLingam = s.kind === 'lingam';
  const nextId = nextTarget();
  const isExtra = s.kind === 'extra';
  const tag = reached ? (isExtra ? `📍 ${t('nearby')}` : `${t('reached')} 🙏`) : giri.mode === 'preview' ? `ℹ️ ${t('info')}` : `${t('onTheWay')} →`;

  const l0 = reached && s.id !== 'temple' ? `${L2(s.l0)}` : L2(s.l0);
  regSpeak('l0', [L2(s.name) + '.', reached && s.kind === 'lingam' ? t('arrivedLine') : '', l0, ui.more ? list(s.l1).join(' ') : ''].filter(Boolean).join(' '));
  if (s.l2) regSpeak('l2', L2(s.l2));

  let nextLine = '';
  if (reached || giri.mode === 'preview') {
    const n = reached && isLingam ? nextTargetAfter(s.id) : nextId;
    if (n && n !== s.id) {
      const ns = byId[n];
      nextLine = `<button class="next-line" data-action="focus" data-id="${n}">
        <span>${t('nextIs')}: <b>${stopNum(ns) ? stopNum(ns) + '. ' : ''}${esc(L2(ns.name))}</b></span>
        <span class="muted">${distanceToText(n)}</span></button>`;
    }
  } else {
    const dist = distanceToText(s.id);
    if (dist) nextLine = `<div class="muted small" style="margin-top:4px">📏 ${dist}</div>`;
  }

  const extras = !reached && giri.mode === 'onway' ? extrasBetween(s.id) : [];
  const onway = extras.length ? `<div class="onway">${t('alongWay')} ${extras.map(e => `<button data-action="focus" data-id="${e.id}" data-mode="preview">${e.icon} ${esc(L2(e.name))}</button>`).join(', ')}</div>` : '';

  let primary;
  if (reached) {
    primary = isLingam
      ? `<button class="btn primary" data-action="giri-done" data-id="${s.id}">${t('doneNext')}</button>`
      : s.id === 'temple'
        ? `<button class="btn primary" data-action="giri-finish">${t('giriDone')} 🙏</button>`
        : `<button class="btn primary" data-action="giri-continue">${t('continueRide')}</button>`;
  } else {
    primary = `<button class="btn primary" data-action="giri-here" data-id="${s.id}">${t('weAreHere')}</button>`;
  }
  const back = giri.mode === 'preview' ? `<button class="btn ghost" data-action="giri-continue">← ${t('back')}</button>` : '';

  const driverBtn = `<button class="btn block" style="margin-top:12px" data-action="driver" data-id="${s.id}">🚕 ${t('showDriver')}</button>`;
  const undo = reached && isLingam && state.visited[s.id] ? `<button class="btn ghost block small" data-action="undo" data-id="${s.id}">${t('markUndo')}</button>` : '';

  view.innerHTML = `
    <article class="card giri-card ${reached ? 'reached' : ''}" aria-live="polite">
      <span class="state-tag">${tag}</span>
      ${cardHead(s)}
      ${reached && isLingam ? `<p class="arrived">🙏 ${t('arrivedLine')}</p>` : ''}
      <p class="l0">${esc(l0)}</p>
      <button class="btn block more-btn" data-action="more" aria-expanded="${ui.more}">${ui.more ? t('less') + ' ▴' : t('more') + ' ▾'}</button>
      ${ui.more ? moreBlock(s, driverBtn) : ''}
      ${nextLine}
      ${onway}
      ${gpsBanner()}
      ${undo}
    </article>
    ${actionbar(`${back}${primary}`)}`;
  updateMarkers();
}

function nextTargetAfter(id) {
  const l = LINGAMS.find(s => !state.visited[s.id] && s.id !== id);
  return l ? l.id : 'temple';
}

function setFocus(id, mode) {
  giri.focus = id; giri.mode = mode; ui.more = false; ui.story = false;
  document.body.classList.remove('sheet-more');
  document.body.classList.toggle('giri-reached', mode === 'reached');
  setTimeout(() => map?.invalidateSize(), 300);
  tts.stop();
  renderGiri();
  const s = byId[id];
  if (map && s && mode !== 'onway') map.panTo([s.lat, s.lng], { animate: !reducedMotion() });
}

function arrive(id, manual = false) {
  const s = byId[id];
  if (!s) return;
  if (id === 'temple' && giriCount() < 8 && !manual) return; // passing the temple at the start: ignore
  if (s.kind === 'lingam' && !state.visited[id]) { state.visited[id] = Date.now(); save(); }
  if (s.kind !== 'extra') {
    if (navigator.vibrate) navigator.vibrate(200);
    chime();
  }
  setFocus(id, 'reached');
  toast(`${L2(s.name)} — ${s.kind === 'extra' ? t('nearbyToast') : t('reachedToast')}`, 6000);
  const btn = document.querySelector('.listen-round');
  if (btn) { btn.classList.add('pulse'); setTimeout(() => btn.classList.remove('pulse'), 5000); }
}

function leave(id) {
  if (giri.focus === id && giri.mode === 'reached') setFocus(nextTarget(), 'onway');
}

/* ---------- Map ---------- */
function reducedMotion() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
const TILE_URL = 'https://a.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';

function initMap() {
  if (map || !window.L) return;
  map = L.map('map', { zoomControl: false, attributionControl: true, tap: true, preferCanvas: false });
  L.tileLayer(TILE_URL, {
    maxZoom: 19, crossOrigin: true, subdomains: 'a',
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> © <a href="https://carto.com/attributions">CARTO</a>',
  }).addTo(map);
  L.control.zoom({ position: 'topright' }).addTo(map);
  const r0 = getRoute();
  layers.route = L.polyline([...r0, r0[0]], { color: '#5C1A1B', weight: 5, opacity: 0.55, lineJoin: 'round' }).addTo(map);
  layers.done = L.polyline([], { color: '#B34A00', weight: 6, opacity: 0.9 }).addTo(map);
  map.fitBounds(layers.route.getBounds(), { padding: [16, 16] });
  // Real road shape (once per phone, validated) replaces the straight outline.
  const wp = ['temple', 'indra', 'agni', 'ramana', 'yama', 'niruthi', 'varuna', 'vayu', 'kubera', 'isanya', 'temple']
    .map(id => [byId[id].lat, byId[id].lng]);
  loadRoad(wp, LINGAMS).then(road => {
    if (!road) return;
    setRoute(road);
    computeStopAlong();
    layers.route.setLatLngs([...road, road[0]]);
    if (giri.lastFix) updateYou(giri.lastFix);
    if (route().name === 'giri') updateDistanceOnly();
  });
  layers.markers = {};
  for (const s of STOPS) {
    const m = L.marker([s.lat, s.lng], { icon: markerIcon(s), keyboard: true, title: s.name.en, zIndexOffset: s.kind === 'lingam' ? 500 : 0 })
      .addTo(map)
      .on('click', () => setFocus(s.id, s.id === giri.focus && giri.mode === 'reached' ? 'reached' : 'preview'));
    layers.markers[s.id] = m;
  }
  map.on('dragstart', () => { following = false; });
  prefetchTiles();
}

function markerIcon(s) {
  if (s.id === 'temple') return L.divIcon({ className: '', html: `<div class="mk mk-t">🛕</div>`, iconSize: [42, 42], iconAnchor: [21, 21] });
  if (s.kind === 'lingam') {
    const n = stopNum(s);
    const cls = state.visited[s.id] ? 'visited' : s.id === nextTarget() ? 'target' : '';
    const size = cls === 'target' ? 40 : 34;
    return L.divIcon({ className: '', html: `<div class="mk mk-l ${cls}">${state.visited[s.id] ? '✓' : n}</div>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
  }
  return L.divIcon({ className: '', html: `<div class="mk mk-x"><span>${s.short || '•'}</span></div>`, iconSize: [24, 24], iconAnchor: [12, 12] });
}

function updateMarkers() {
  if (!layers.markers) return;
  for (const s of STOPS) layers.markers[s.id]?.setIcon(markerIcon(s));
}

function updateYou(fix) {
  if (!map) return;
  const { here, accuracy } = fix;
  if (!layers.you) {
    layers.acc = L.circle(here, { radius: accuracy, color: '#1A73E8', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(map);
    layers.you = L.circleMarker(here, { radius: 9, color: '#fff', weight: 3, fillColor: '#1A73E8', fillOpacity: 1, interactive: false }).addTo(map);
    map.setView(here, Math.max(map.getZoom(), 16), { animate: !reducedMotion() });
  } else {
    layers.you.setLatLng(here);
    layers.acc.setLatLng(here).setRadius(Math.min(accuracy, 500));
    if (following) map.panTo(here, { animate: !reducedMotion() });
  }
  // Colour the part of the loop already covered (from the temple to here).
  if (layers.done && giriCount() > 0) {
    const pr = project(here);
    if (pr && pr.off < 300) layers.done.setLatLngs(sliceTo(pr.along));
  }
}

/* ---------- GPS ---------- */
async function maybeStartGps() {
  if (tracker?.active) return;
  if (state.gps === 'off') { giri.gpsState = 'off'; return; }
  let perm = null;
  try { perm = (await navigator.permissions?.query({ name: 'geolocation' }))?.state; } catch {}
  if (perm === 'granted' || state.gps === 'on') { startGps(); return; }
  if (perm === 'denied') { giri.gpsState = 'denied'; renderCardSoft(); return; }
  if (!state.hints.locAsked) openLocAsk();
}

function startGps() {
  if (!('geolocation' in navigator)) { giri.gpsState = 'denied'; renderCardSoft(); return; }
  giri.gpsState = 'waiting';
  tracker = tracker || new Tracker({
    stops: STOPS,
    prefer: () => giri.mode === 'reached' ? null : nextTarget(),
    onPosition: fix => {
      const prev = giri.gpsState;
      giri.lastFix = fix;
      giri.gpsState = fix.accuracy > 100 ? 'weak' : 'on';
      updateYou(fix);
      if (prev !== giri.gpsState) renderCardSoft();
      else updateDistanceOnly();
    },
    onArrive: id => arrive(id),
    onLeave: id => leave(id),
    onError: err => {
      if (err.code === 1 || err.code === 'unsupported') {
        giri.gpsState = 'denied'; state.gps = 'off'; save(); tracker?.stop();
        if (/iphone|ipad/i.test(navigator.userAgent)) toast(t('locIosHint'), 10000);
      } else if (giri.gpsState !== 'on') giri.gpsState = 'waiting';
      renderCardSoft();
    },
  });
  tracker.start();
  state.gps = 'on'; save();
  requestWakeLock();
  renderCardSoft();
}

// Re-render the card only if we're on the giri screen and no sheet text is being read.
function renderCardSoft() { if (route().name === 'giri' && !(state.giriDone && giri.mode === 'done')) renderCard(); }
function updateDistanceOnly() {
  const el = document.querySelector('.next-line .muted') || document.querySelector('.giri-card .small');
  if (!el) return;
  const id = el.closest('.next-line')?.dataset.id || giri.focus;
  const txt = distanceToText(id);
  if (txt) el.textContent = el.classList.contains('small') ? `📏 ${txt}` : txt;
}

function leaveGiri() {
  if (tracker?.active) tracker.stop();
  releaseWakeLock();
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && !wakeLock && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch { /* not allowed */ }
}
function releaseWakeLock() { try { wakeLock?.release(); } catch {} wakeLock = null; }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && route().name === 'giri') {
    if (state.gps === 'on' && !tracker?.active) tracker?.start();
    if (tracker?.active) requestWakeLock();
  }
});

/* ---------- Offline map tiles ---------- */
function lon2tile(lon, z) { return Math.floor(((lon + 180) / 360) * 2 ** z); }
function lat2tile(lat, z) { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z); }
async function prefetchTiles() {
  if (state.tilesDone || !navigator.onLine) return;
  if (navigator.connection?.saveData) return;
  const r = L.Browser.retina ? '@2x' : '';
  const urls = new Set();
  const R = getRoute();
  const lats = R.map(p => p[0]), lngs = R.map(p => p[1]);
  const [s, n, w, e] = [Math.min(...lats) - 0.003, Math.max(...lats) + 0.003, Math.min(...lngs) - 0.003, Math.max(...lngs) + 0.003];
  for (let z = 13; z <= 16; z++) {
    for (let x = lon2tile(w, z); x <= lon2tile(e, z); x++)
      for (let y = lat2tile(n, z); y <= lat2tile(s, z); y++) urls.add(tileUrl(z, x, y, r));
  }
  // Zoom 17 only along the loop (sample every ~60 m) and around stops.
  const dense = [];
  for (let i = 0; i < R.length; i++) {
    const A = R[i], B = R[(i + 1) % R.length];
    const n = Math.max(1, Math.ceil(distanceM(A, B) / 60));
    for (let k = 0; k < n; k++) dense.push([A[0] + (B[0] - A[0]) * k / n, A[1] + (B[1] - A[1]) * k / n]);
  }
  for (const p of [...dense, ...STOPS.map(st => [st.lat, st.lng])]) urls.add(tileUrl(17, lon2tile(p[1], 17), lat2tile(p[0], 17), r));
  const queue = [...urls];
  let ok = 0;
  const worker = async () => {
    while (queue.length) {
      const u = queue.shift();
      try { const res = await fetch(u, { mode: 'cors' }); if (res.ok) ok++; } catch {}
    }
  };
  await new Promise(res => setTimeout(res, 4000)); // let the visible map load first
  await Promise.all([worker(), worker(), worker()]);
  if (ok > urls.size * 0.8) { state.tilesDone = true; save(); toast(t('mapSaved'), 3000); }
}
function tileUrl(z, x, y, r) { return TILE_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y).replace('{r}', r); }

/* ============================== Sheets ============================= */
let sheetOpen = false;
function openSheet(html) {
  hideToast();
  $('#sheet').innerHTML = `<div class="grabber"></div>${html}`;
  $('#sheet').hidden = false; $('#sheet-backdrop').hidden = false;
  if (!sheetOpen) history.pushState({ sheet: 1 }, '');
  sheetOpen = true;
  $('#sheet').scrollTop = 0;
}
function closeSheet(fromNav = false) {
  if (!sheetOpen) return;
  sheetOpen = false;
  $('#sheet').hidden = true; $('#sheet-backdrop').hidden = true;
  tts.stop();
  if (!fromNav && history.state?.sheet) history.back();
}
window.addEventListener('popstate', () => { if (sheetOpen) closeSheet(true); });

function openHelp() {
  const fam = state.family;
  openSheet(`
    <h2 class="sheet-title">${t('help')}</h2>
    <div class="sheet-list">
      ${fam
        ? `<a class="btn" href="tel:${esc(fam)}"><span class="ico">📞</span><span>${t('callFamily')}<small>${esc(fam)}</small></span></a>`
        : `<button class="btn" data-action="set-family"><span class="ico">📞</span><span>${t('callFamily')}<small>${t('callFamilySet')}</small></span></button>`}
      <button class="btn" data-action="lost"><span class="ico">📍</span><span>${t('lost')}<small>${t('lostSub')}</small></span></button>
      <button class="btn" data-action="phrases"><span class="ico">🗣️</span><span>${t('tamilWords')}<small>${t('tamilWordsSub')}</small></span></button>
      <div class="row">
        <button class="btn" data-action="scale"><span class="ico">A+</span> ${t('biggerText')}</button>
        <button class="btn" data-action="toggle-lang">${t('switchLang')}</button>
      </div>
      <p class="muted small" style="text-align:center;margin:6px 0 0">${t('emergency')}</p>
      ${fam ? `<button class="btn ghost small" data-action="set-family">${t('callFamilySet')}</button>` : ''}
      <button class="btn ghost small" data-action="reset">${t('resetAll')}</button>
    </div>`);
}

function openLost() {
  const meet = state.meet || t('meetDefault');
  regSpeak('meet', `${t('meetAt')}: ${meet}`);
  openSheet(`
    <h2 class="sheet-title">📍 ${t('lost')}</h2>
    <div class="card" style="text-align:center">
      <div class="muted small">${t('meetAt')}</div>
      <div style="font-size:1.4rem;font-weight:800;color:var(--head);margin:6px 0">${esc(meet)}</div>
      ${listenBtn('meet')}
    </div>
    <div class="sheet-list" style="margin-top:12px">
      <button class="btn primary" data-action="share-loc">📤 ${t('shareLoc')}</button>
      ${state.family ? `<a class="btn" href="tel:${esc(state.family)}">📞 ${t('callFamily')}</a>` : ''}
      <button class="btn ghost small" data-action="set-meet">${t('changeMeet')}</button>
      <p class="muted small" style="text-align:center">${t('emergency')}</p>
    </div>`);
}

function openPhrases() {
  PHRASES.forEach((p, i) => regSpeak(`ph${i}`, p.ta, 'ta'));
  openSheet(`
    <h2 class="sheet-title">🗣️ ${t('tamilWords')}</h2>
    <div class="sheet-list">
      ${PHRASES.map((p, i) => `
        <div class="phrase-row">
          <div class="phrase">
            <div class="ta" lang="ta">${esc(p.ta)}</div>
            <div class="say">🗣️ ${esc(p.say)}</div>
            <div class="mean">${esc(L2(p.mean))}</div>
          </div>
          <button class="icon-btn" data-action="speak" data-speak="ph${i}" aria-label="${t('listen')}">🔊</button>
        </div>`).join('')}
    </div>`);
}

function openDriver(id) {
  const s = byId[id];
  regSpeak('drv', `${s.ta} போகணும்.`, 'ta');
  openSheet(`
    <div class="driver-card">
      <div class="muted small">${t('driverSay')}</div>
      <div class="ta" lang="ta" style="margin-top:14px">${esc(s.ta)}</div>
      <div class="ta2" lang="ta">போகணும் 🙏</div>
      <div class="tr">(${esc(L2(s.name))} — ${t('goThere')})</div>
      <div style="margin-top:16px"><button class="icon-btn" style="width:72px;height:72px;font-size:1.8rem" data-action="speak" data-speak="drv" aria-label="${t('listen')}">🔊</button></div>
    </div>
    <button class="btn block" data-action="close-sheet">${t('close')}</button>`);
}

function openLocAsk() {
  state.hints.locAsked = 1; save();
  openSheet(`
    <div style="text-align:center;font-size:3rem" aria-hidden="true">📍</div>
    <h2 class="sheet-title" style="text-align:center">${t('giriIntroTitle')}</h2>
    <p>${t('giriIntro')}</p>
    <p class="card" style="background:var(--now)">${t('locAsk')}</p>
    <p class="muted small">${t('vibrateNote')}</p>
    <div class="sheet-list">
      <button class="btn primary" data-action="gps-yes">${t('locOk')}</button>
      <button class="btn ghost" data-action="gps-no">${t('locSkip')}</button>
    </div>`);
}

async function shareLocation() {
  const send = (txt) => {
    if (navigator.share) navigator.share({ text: txt }).catch(() => {});
    else location.href = `https://wa.me/?text=${encodeURIComponent(txt)}`;
  };
  const viaFix = fix => send(`${t('shareText')}: https://maps.google.com/?q=${fix[0].toFixed(6)},${fix[1].toFixed(6)}`);
  if (giri.lastFix) return viaFix(giri.lastFix.here);
  if (!navigator.geolocation) return send(t('shareText'));
  toast(t('locWaiting'), 4000);
  navigator.geolocation.getCurrentPosition(
    p => viaFix([p.coords.latitude, p.coords.longitude]),
    () => send(`${t('shareText')}: ${state.meet || t('meetDefault')}`),
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
}

/* ============================== Events ============================= */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  unlockAudio();
  const a = el.dataset.action;
  switch (a) {
    case 'lang': state.lang = el.dataset.lang; save(); go('#/'); render(); break;
    case 'toggle-lang': state.lang = getLang() === 'te' ? 'en' : 'te'; save(); tts.stop(); closeSheet(); render(); break;
    case 'home': closeSheet(); go('#/'); break;
    case 'help': openHelp(); break;
    case 'close-sheet': closeSheet(); break;
    case 'go-darshan': ui = { more: false, story: false }; go(`#/darshan/${state.darshanDone ? 0 : state.darshanStep}`); break;
    case 'darshan-step': ui = { more: false, story: false }; tts.stop(); go(`#/darshan/${el.dataset.n}`); window.scrollTo(0, 0); break;
    case 'go-giri': ui = { more: false, story: false }; go('#/giri'); break;
    case 'speak': doSpeak(el.dataset.speak, el); break;
    case 'more':
      ui.more = !ui.more; ui.story = false; tts.stop();
      document.body.classList.toggle('sheet-more', ui.more && route().name === 'giri');
      route().name === 'giri' ? renderCard() : render();
      setTimeout(() => map?.invalidateSize(), 300);
      break;
    case 'story': ui.story = true; route().name === 'giri' ? renderCard() : render(); break;
    case 'focus': setFocus(el.dataset.id, el.dataset.mode || (el.dataset.id === nextTarget() ? 'onway' : 'preview')); break;
    case 'giri-here': arrive(el.dataset.id, true); break;
    case 'giri-done': {
      const id = el.dataset.id;
      if (!state.visited[id]) { state.visited[id] = Date.now(); save(); }
      if (tracker) tracker.current = id; // don't re-trigger while still standing here
      setFocus(nextTarget(), 'onway');
      if (giriCount() === 8) toast(t('countDone', { n: 8 }), 5000);
      break;
    }
    case 'giri-continue': setFocus(nextTarget(), 'onway'); break;
    case 'giri-finish': state.giriDone = true; save(); giri.mode = 'done'; giri.focus = 'temple'; chime(); renderGiriDone(); break;
    case 'undo': delete state.visited[el.dataset.id]; save(); setFocus(el.dataset.id, 'onway'); break;
    case 'driver': openDriver(el.dataset.id); break;
    case 'recenter':
      following = true;
      if (giri.lastFix) map.setView(giri.lastFix.here, Math.max(map.getZoom(), 16));
      else if (state.gps !== 'on') openLocAsk();
      else if (layers.route) map.fitBounds(layers.route.getBounds());
      break;
    case 'gps-yes': closeSheet(); startGps(); break;
    case 'gps-no': state.gps = 'off'; save(); giri.gpsState = 'off'; closeSheet(); renderCardSoft(); break;
    case 'lost': openLost(); break;
    case 'phrases': openPhrases(); break;
    case 'share-loc': shareLocation(); break;
    case 'scale': state.scale = (state.scale + 1) % 3; save(); applyScale(); setTimeout(() => map?.invalidateSize(), 100); break;
    case 'set-family': {
      const v = prompt(t('enterNumber'), state.family || '');
      if (v !== null) { state.family = v.replace(/[^\d+]/g, ''); save(); toast(t('saved'), 2500); openHelp(); }
      break;
    }
    case 'set-meet': {
      const v = prompt(t('meetAt'), state.meet || t('meetDefault'));
      if (v !== null) { state.meet = v.trim(); save(); toast(t('saved'), 2500); openLost(); }
      break;
    }
    case 'reset':
      if (confirm(t('resetConfirm'))) {
        const keep = { lang: state.lang, family: state.family, meet: state.meet, scale: state.scale, gps: state.gps, tilesDone: state.tilesDone };
        Object.assign(state, DEFAULTS, keep, { visited: {}, hints: { locAsked: 1 } }); save();
        giri = { focus: null, mode: 'onway', lastFix: giri.lastFix, gpsState: giri.gpsState };
        closeSheet(); go('#/');
      }
      break;
  }
});

/* ============================== Boot =============================== */
applyScale();
render();
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
