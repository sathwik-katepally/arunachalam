import { t, setLang, getLang, esc } from './i18n.js';
import * as tts from './speech.js';
import { Tracker, distanceM, formatDistance } from './geo.js';
import { DARSHAN, STOPS, ROUTE, KNOW } from '../data/content.js';
import { setRoute, getRoute, project, forward, sliceTo, loopLength } from './route.js';

/* ============================== State ============================== */
const KEY = 'arunGuide.v1';
const DEFAULTS = {
  lang: null, darshanStep: 0, darshanDone: false, visited: {}, giriDone: false,
  scale: 0, family: '', hints: {}, gps: null, tilesDone: false,
};
const state = load();
function load() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
  catch { return { ...DEFAULTS }; }
}
function save() {
  if (RESETTING) return; // the page is about to reload clean; never write the old state back
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode */ }
}

const params = new URLSearchParams(location.search);
const RESETTING = params.has('reset');
if (RESETTING) {
  try { localStorage.removeItem(KEY); } catch {}
  navigator.serviceWorker?.getRegistrations?.().then(rs => rs.forEach(r => r.unregister()));
  if (window.caches) caches.keys().then(ks => ks.forEach(k => caches.delete(k)));
  const lang = params.get('lang');
  location.replace(location.pathname + (lang ? `?lang=${encodeURIComponent(lang)}` : '') + location.hash);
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
// Arrival radius: never overlapping the nearest stop of its own rank. Lingams only make room
// for each other (an optional ashram next door must not shrink a lingam's circle); where an
// extra overlaps a lingam, the tracker prefers the lingam we are heading to.
for (const s of STOPS) {
  const peers = s.kind === 'extra' ? STOPS : STOPS.filter(o => o.kind !== 'extra');
  let nn = Infinity;
  for (const o of peers) if (o !== s) nn = Math.min(nn, distanceM([s.lat, s.lng], [o.lat, o.lng]));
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
let pendingToast = null;
function toastAfterRender(msg, ms) { pendingToast = [msg, ms]; }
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

function listenBtn(id, extraClass = '', label = '') {
  return `<button class="btn listen ${extraClass}" data-action="speak" data-speak="${id}" aria-pressed="false"${label ? ` data-label="${esc(label)}"` : ''}><span aria-hidden="true">🔊</span> <span>${esc(label || t('listen'))}</span></button>`;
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
      const sync = () => { lbl.textContent = btn.classList.contains('playing') ? t('stopListen') : (btn.dataset.label || t('listen')); };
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

/* Every replacement of the screen or sheet bumps uiGen (used by the tap guard) and re-measures
   the bottom bar so content can always scroll clear of it. */
let uiGen = 0;
function syncActionbar() {
  const ab = view.querySelector('.actionbar');
  document.documentElement.style.setProperty('--ab-h', `${ab ? ab.offsetHeight : 0}px`);
}
new MutationObserver(() => { uiGen++; syncActionbar(); }).observe(view, { childList: true });
new MutationObserver(() => { uiGen++; }).observe(document.getElementById('sheet'), { childList: true });
window.addEventListener('resize', syncActionbar);

/* ============================== Router ============================= */
function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const [name, arg] = h.split('/');
  return { name: name || 'home', arg };
}
function go(hash) { if (location.hash !== hash) location.hash = hash; else render(); }
window.addEventListener('hashchange', () => { closeSheet(true); tts.stop(); hideToast(); render(); window.scrollTo(0, 0); });

let ui = { more: false, story: false };

function render() {
  applyLang();
  speakables = {};
  const r = state.lang ? route() : { name: 'lang' };
  document.body.className = `screen-${r.name}${ui.more ? ' sheet-more' : ''}${r.name === 'giri' && giri.mode === 'reached' ? ' giri-reached' : ''}${r.name === 'giri' && giri.mode === 'preview' ? ' giri-preview' : ''}`;
  $('#topbar').hidden = r.name === 'lang';
  $('#map-wrap').hidden = r.name !== 'giri';
  if (r.name !== 'giri') leaveGiri();
  if (r.name === 'lang') renderLang();
  else if (r.name === 'darshan') renderDarshan(parseInt(r.arg || state.darshanStep || 0, 10) || 0);
  else if (r.name === 'giri') renderGiri();
  else renderHome();
  if (pendingToast) { const [m, ms] = pendingToast; pendingToast = null; toast(m, ms); }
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
      : '';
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
    ${cur === 0 ? `<p class="all-done">🙏 ${t('allDone')}</p>` : ''}
    <button class="lang-pill" data-action="toggle-lang">${t('switchLang')}</button>
    ${primary ? actionbar(primary) : ''}`;
}

/* ============================== Darshan ============================ */
const DN = DARSHAN.length;

function stepText(s, withL1) {
  const parts = [L2(s.title) + '.', L2(s.l0)];
  if (s.pray) parts.push(L2(s.pray) + '.');
  if (withL1) parts.push(...list(s.l1));
  return parts.join(' ');
}
// Names with a very long single word (e.g. "Arunachaleswarar") get a smaller size instead of breaking mid-word.
const longName = name => name.split(/\s+/).some(w => w.length > 13) || name.length > 22 ? 'long' : '';
const backBtn = n => `<button class="btn back" data-action="darshan-step" data-n="${n}" aria-label="${t('back')}"><span aria-hidden="true">←</span></button>`;
const prayLine = (s, cap = '') => s.pray ? `<p class="pray">${cap ? `<span class="cap">${cap}</span>` : ''}<span aria-hidden="true">🙏</span> ${esc(L2(s.pray))}</p>` : '';

function renderDarshan(n) {
  n = Math.max(0, Math.min(n, DN + 1));
  state.darshanStep = n;
  save();
  setTop(t('darshan'), n >= 1 && n <= DN ? `${t('step')} ${n} ${t('of')} ${DN}` : '');
  setLamps(DN, i => i < n - 1 || state.darshanDone, n - 1);

  if (n === 0) {
    regSpeak('all', [t('beforeInText'), ...DARSHAN.map(s => stepText(s, true)), t('prayTitle') + ':', t('pray1'), t('pray2'), t('pray3')].join(' '));
    view.innerHTML = `
      <h2 style="font-size:1.4rem;margin-top:4px">${t('beforeIn')}</h2>
      <p>${t('beforeInText')}</p>
      ${listenBtn('all', 'block', t('listenAll'))}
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
    regSpeak('fin', [t('readyTitle') + ':', t('pray1'), t('pray2'), t('pray3'), t('readyText')].join(' '));
    view.innerHTML = `
      <h1 class="ready-h">${t('readyTitle')} 🙏</h1>
      <div class="card remember">
        <ol>
          <li>${t('pray1')}</li>
          <li>${t('pray2')}</li>
          <li>${t('pray3')}</li>
        </ol>
      </div>
      <p>${t('readyText')}</p>
      ${listenBtn('fin')}
      ${actionbar(`${backBtn(DN)}
        <button class="btn primary" data-action="darshan-done">${t('darshanFinished')}</button>`)}`;
    return;
  }

  const s = DARSHAN[n - 1];
  regSpeak('l0', stepText(s, ui.more));
  if (s.l2) regSpeak('l2', L2(s.l2));
  view.innerHTML = `
    <article class="card step-card-d" aria-live="polite">
      <div class="giri-head ${longName(L2(s.title)) ? 'wrap' : ''}"><span class="badge extra" aria-hidden="true">${s.icon}</span>
        <div style="flex:1;min-width:0"><h2 class="${longName(L2(s.title))}">${esc(L2(s.title))}</h2></div>
        <button class="icon-btn listen-round" data-action="speak" data-speak="l0" aria-label="${t('listen')}">🔊</button></div>
      <p class="l0">${esc(L2(s.l0))}</p>
      ${prayLine(s)}
      <button class="btn block more-btn" data-action="more" aria-expanded="${ui.more}">${ui.more ? t('less') + ' ▴' : t('more') + ' ▾'}</button>
      ${ui.more ? moreBlock(s) : ''}
    </article>
    ${actionbar(`${backBtn(n - 1)}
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

// On the map screen the 8 lamps live inside the top bar, so nothing sits on or above the map.
function setGiriTop() {
  $('#top-title').textContent = t('giri');
  const cur = LINGAMS.findIndex(s => s.id === nextTarget());
  $('#top-sub').innerHTML = `<span class="mini-lamps" role="img" aria-label="${esc(t('countDone', { n: giriCount() }))}">${
    LINGAMS.map((s, i) => `<span class="ml${state.visited[s.id] ? ' lit' : ''}${i === cur ? ' cur' : ''}">${i + 1}</span>`).join('')}</span>`;
}

function renderGiri() {
  setGiriTop();
  setLamps(0);
  initMap();
  if (!giri.focus) { giri.focus = nextTarget(); giri.mode = 'onway'; }
  if (state.giriDone && giri.focus === 'temple' && giri.mode === 'done') return renderGiriDone();
  renderCard();
  maybeStartGps();
  map?.invalidateSize(false);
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
    // "Ahead by more than half the loop" really means just passed it (or GPS noise near it):
    // a straight-line distance is the honest answer, never "14 km".
    if (d > loopLength() / 2) d = distanceM(here, [s.lat, s.lng]);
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

function cardHead(s, kicker = '', dist = '', kickerCls = '') {
  const num = stopNum(s);
  const badge = num ? `<span class="badge">${num}</span>` : `<span class="badge extra" aria-hidden="true">${s.icon}</span>`;
  const meta = [s.dir && kickerCls !== 'now' ? L2(s.dir) : '', s.kind !== 'lingam' && s.id !== 'temple' ? t('optional') : ''].filter(Boolean).join(' · ');
  return `<div class="giri-head ${longName(L2(s.name)) ? 'wrap' : ''}">${badge}<div style="flex:1;min-width:0">${kicker ? `<div class="kicker ${kickerCls}">${kicker}</div>` : ''}<h2 class="${longName(L2(s.name))}">${esc(L2(s.name))}</h2>${meta ? `<div class="meta">${esc(meta)}</div>` : ''}${dist ? `<div class="dist">📏 ${esc(dist)}</div>` : ''}</div>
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
  const showPray = s.pray && (reached || giri.mode === 'preview');
  regSpeak('l0', [L2(s.name) + '.', reached && s.kind === 'lingam' ? t('arrivedLine') : '', showPray ? L2(s.pray) + '.' : '', l0, ui.more ? list(s.l1).join(' ') : ''].filter(Boolean).join(' '));
  if (s.l2) regSpeak('l2', L2(s.l2));

  let nextLine = '', dist = '';
  if (reached || giri.mode === 'preview') {
    const n = reached && isLingam ? nextTargetAfter(s.id) : nextId;
    if (n && n !== s.id) {
      const ns = byId[n];
      nextLine = `<button class="next-line" data-action="focus" data-id="${n}">
        <span>${t('nextIs')}: <b>${stopNum(ns) ? stopNum(ns) + '. ' : ''}${esc(L2(ns.name))}</b></span>
        <span class="muted">${distanceToText(n)}</span></button>`;
    }
  } else {
    dist = distanceToText(s.id);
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
  } else if (giri.mode === 'preview') {
    primary = `<button class="btn primary" data-action="giri-continue">← ${t('backToRoute')}</button>`;
  } else {
    primary = `<button class="btn primary" data-action="giri-here" data-id="${s.id}">${t('weAreHere')}</button>`;
  }
  const near = !reached && giri.mode === 'onway' && giri.nearby && byId[giri.nearby]
    ? `<button class="nearby-chip" data-action="focus" data-id="${giri.nearby}" data-mode="preview">📍 ${t('nearbyNow')}: <b>${esc(L2(byId[giri.nearby].name))}</b> →</button>` : '';

  const undo = reached && isLingam && state.visited[s.id] ? `<button class="btn ghost block small" data-action="undo" data-id="${s.id}">${t('markUndo')}</button>` : '';

  const keepScroll = giri.resetScroll ? 0 : view.scrollTop;
  giri.resetScroll = false;
  view.innerHTML = `
    <article class="card giri-card ${reached ? 'reached' : ''}" aria-live="polite">
      ${cardHead(s, esc(tag), dist, reached ? 'now' : '')}
      ${showPray ? prayLine(s, reached && isLingam ? t('arrivedLine') : '') : ''}
      ${near}
      <p class="l0">${esc(l0)}</p>
      ${nextLine}
      <button class="btn more-btn" data-action="more" aria-expanded="${ui.more}">${ui.more ? t('less') + ' ▴' : t('more') + ' ▾'}</button>
      ${ui.more ? moreBlock(s) : ''}
      ${gpsBanner()}
      ${near ? '' : onway}
      ${undo}
    </article>
    ${actionbar(primary)}`;
  view.scrollTop = keepScroll;
  updateMarkers();
}

function nextTargetAfter(id) {
  const l = LINGAMS.find(s => !state.visited[s.id] && s.id !== id);
  return l ? l.id : 'temple';
}

function setFocus(id, mode) {
  giri.focus = id; giri.mode = mode; ui.more = false; ui.story = false; giri.resetScroll = true;
  hideToast();
  document.body.classList.remove('sheet-more');
  document.body.classList.toggle('giri-reached', mode === 'reached');
  document.body.classList.toggle('giri-preview', mode === 'preview');
  tts.stop();
  renderGiri();
  const s = byId[id];
  if (map && s && mode !== 'onway') map.panTo([s.lat, s.lng], { animate: !reducedMotion() });
  else if (mode === 'onway' && following) frameYouAndTarget(true);
}

function arrive(id, manual = false) {
  const s = byId[id];
  if (!s) return;
  if (id === 'temple' && giriCount() < 8 && !manual) return; // passing the temple at the start: ignore
  // GPS coming back to a lingam already done (parked next door, reload nearby): no buzz, no card change.
  if (!manual && s.kind === 'lingam' && state.visited[id]) return;
  // Passing an optional ashram/temple: show a small "nearby" chip, keep the card on the next lingam.
  if (!manual && s.kind === 'extra') {
    if (giri.mode === 'reached' && byId[giri.focus]?.kind !== 'extra') return;
    giri.nearby = id; renderCardSoft(); return;
  }
  if (s.kind === 'lingam' && !state.visited[id]) { state.visited[id] = Date.now(); save(); }
  if (s.kind !== 'extra') {
    if (navigator.vibrate) navigator.vibrate(200);
    chime();
  }
  setFocus(id, 'reached');
  const btn = document.querySelector('.listen-round');
  if (btn) { btn.classList.add('pulse'); setTimeout(() => btn.classList.remove('pulse'), 5000); }
}

function leave(id) {
  if (giri.nearby === id) { giri.nearby = null; renderCardSoft(); }
  if (giri.focus === id && (giri.mode === 'reached' || byId[id]?.kind === 'extra')) setFocus(nextTarget(), 'onway');
}

/* ---------- Map ---------- */
function reducedMotion() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
// OpenStreetMap's own tiles: free, no key; light personal use with attribution (no bulk prefetch).
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

function initMap() {
  if (map || !window.L) return;
  map = L.map('map', { zoomControl: false, attributionControl: false, tap: true, preferCanvas: false });
  L.control.attribution({ position: 'bottomleft', prefix: false }).addTo(map);
  L.tileLayer(TILE_URL, {
    maxZoom: 19, crossOrigin: true,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  const r0 = getRoute(), loop = [...r0, r0[0]];
  // The road we still have to go: dark red on a white edge. The part already covered: green, like a done lingam.
  L.polyline(loop, { color: '#fff', weight: 10, opacity: 0.9, lineJoin: 'round', interactive: false }).addTo(map);
  layers.route = L.polyline(loop, { color: '#5C1A1B', weight: 5, opacity: 0.85, lineJoin: 'round', interactive: false }).addTo(map);
  layers.done = L.polyline([], { color: '#2E6B3A', weight: 6, opacity: 0.95, lineJoin: 'round', interactive: false }).addTo(map);
  // The map area changes size when the card grows or shrinks: keep Leaflet in step.
  new ResizeObserver(() => map.invalidateSize(false)).observe($('#map-wrap'));
  map.fitBounds(layers.route.getBounds(), { padding: [16, 16] });

  layers.markers = {};
  for (const s of STOPS) {
    const m = L.marker([s.lat, s.lng], { icon: markerIcon(s), keyboard: true, title: s.name.en, zIndexOffset: s.kind === 'lingam' ? 500 : 0 })
      .addTo(map)
      .on('click', () => setFocus(s.id, s.id === giri.focus && giri.mode === 'reached' ? 'reached' : 'preview'));
    layers.markers[s.id] = m;
  }
  map.on('dragstart', () => { following = false; });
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

// Keep the blue dot and the stop we are heading to on screen; only move the map when one leaves it.
function frameYouAndTarget(force) {
  if (!map || !giri.lastFix) return;
  const s = byId[giri.focus] || byId[nextTarget()];
  const b = L.latLngBounds([giri.lastFix.here, [s.lat, s.lng]]);
  if (force || !map.getBounds().pad(-0.08).contains(b)) map.fitBounds(b, { padding: [36, 36], maxZoom: 16, animate: !reducedMotion() });
}
function updateYou(fix) {
  if (!map) return;
  const { here, accuracy } = fix;
  if (!layers.you) {
    layers.acc = L.circle(here, { radius: accuracy, color: '#1A73E8', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(map);
    layers.you = L.circleMarker(here, { radius: 9, color: '#fff', weight: 3, fillColor: '#1A73E8', fillOpacity: 1, interactive: false }).addTo(map);
    frameYouAndTarget(true);
  } else {
    layers.you.setLatLng(here);
    layers.acc.setLatLng(here).setRadius(Math.min(accuracy, 500));
    if (following) frameYouAndTarget(false);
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
  if (!state.hints.locAsked && !giri.askedThisVisit) openLocAsk();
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
        renderCardSoft();
      } else if (giri.gpsState !== 'on' && giri.gpsState !== 'waiting') { giri.gpsState = 'waiting'; renderCardSoft(); }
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
  const el = document.querySelector('.next-line .muted') || document.querySelector('.giri-card .dist');
  if (!el) return;
  const id = el.closest('.next-line')?.dataset.id || giri.focus;
  const txt = distanceToText(id);
  if (txt) el.textContent = el.classList.contains('dist') ? `📏 ${txt}` : txt;
}

function leaveGiri() {
  giri.askedThisVisit = false;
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
      <button class="btn" data-action="voice-help"><span class="ico">🔊</span><span>${t('voiceHelp')}<small>${t('voiceHelpSub')}</small></span></button>
      <button class="btn" data-action="scale"><span class="ico">A+</span><span>${t('biggerText')} (${state.scale + 1}/3)</span></button>
      <button class="btn" data-action="toggle-lang"><span class="ico">🌐</span><span>${t('switchLang')}</span></button>
      <p class="muted small" style="text-align:center;margin:6px 0 0">${t('emergency')}</p>
      ${fam ? `<button class="btn ghost small" data-action="set-family">${t('callFamilySet')}</button>` : ''}
      <button class="btn ghost small" data-action="reset">${t('resetAll')}</button>
    </div>`);
}

function openVoiceHelp() {
  regSpeak('sample', t('voiceSample'));
  openSheet(`
    <h2 class="sheet-title">🔊 ${t('voiceHelp')}</h2>
    <button class="btn listen block" data-action="speak" data-speak="sample" aria-pressed="false"><span aria-hidden="true">🔊</span> <span>${t('voiceTest')}</span></button>
    <ol class="voice-steps">
      <li>${t('voiceStep1')}</li>
      <li>${t('voiceStep2')}</li>
      <li>${t('voiceStep3')}</li>
    </ol>
    <p class="muted small">${t('voiceNote')}</p>
    <button class="btn block" data-action="help">← ${t('help')}</button>`);
}

function openLocAsk() {
  giri.askedThisVisit = true;
  openSheet(`
    <h2 class="sheet-title">📍 ${t('giriIntroTitle')}</h2>
    <p>${t('giriIntro')}</p>
    <p class="card" style="background:var(--now)">${t('locAsk')} ${t('vibrateNote')}</p>
    <div class="sheet-list sheet-actions">
      <button class="btn primary" data-action="gps-yes">${t('locOk')}</button>
      <button class="btn ghost" data-action="gps-no">${t('locSkip')}</button>
    </div>`);
}

/* ============================== Events ============================= */
let lastActionAt = 0, uiGenAtAction = -1;
document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  // A shaky double tap must not also press the button that appears in the same place next.
  const now = Date.now();
  const sinceLast = now - lastActionAt;
  lastActionAt = now; // a burst of taps stays blocked until the finger pauses
  if (sinceLast < (window.__tapGuardMs ?? 650) && uiGen !== uiGenAtAction) return;
  unlockAudio();
  uiGenAtAction = uiGen; // if the screen changes after this tap, a quick second tap is a ghost
  const a = el.dataset.action;
  switch (a) {
    case 'lang': state.lang = el.dataset.lang; save(); go('#/'); render(); break;
    case 'toggle-lang': state.lang = getLang() === 'te' ? 'en' : 'te'; save(); tts.stop(); closeSheet(); render(); break;
    case 'home': closeSheet(); go('#/'); break;
    case 'help': openHelp(); break;
    case 'voice-help': openVoiceHelp(); break;
    case 'close-sheet': closeSheet(); break;
    case 'go-darshan': ui = { more: false, story: false }; go(`#/darshan/${state.darshanDone ? 0 : state.darshanStep}`); break;
    case 'darshan-done':
      if (state.darshanDone) { go('#/'); break; }
      state.darshanDone = true; state.darshanStep = DN + 1; save(); tts.stop();
      ui = { more: false, story: false }; toastAfterRender(t('darshanDone'), 4000); go('#/');
      break;
    case 'darshan-step': ui = { more: false, story: false }; tts.stop(); go(`#/darshan/${el.dataset.n}`); window.scrollTo(0, 0); break;
    case 'go-giri': ui = { more: false, story: false }; go('#/giri'); break;
    case 'speak': doSpeak(el.dataset.speak, el); break;
    case 'more':
      ui.more = !ui.more; ui.story = false; tts.stop();
      document.body.classList.toggle('sheet-more', ui.more && route().name === 'giri');
      route().name === 'giri' ? renderCard() : render();
      map?.invalidateSize(false);
      if (ui.more) requestAnimationFrame(() => $('.l1')?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'nearest' }));
      break;
    case 'story':
      ui.story = true; route().name === 'giri' ? renderCard() : render();
      requestAnimationFrame(() => $('.l2')?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }));
      break;
    case 'focus': setFocus(el.dataset.id, el.dataset.mode || (el.dataset.id === nextTarget() ? 'onway' : 'preview')); break;
    case 'giri-here': {
      const id = el.dataset.id, s = byId[id];
      if (giri.mode === 'reached' && giri.focus === id) break; // already here
      const fx = giri.lastFix;
      if (s && fx && fx.accuracy < 100 && Date.now() - fx.t < 60000) {
        const d = distanceM(fx.here, [s.lat, s.lng]);
        if (d > Math.max(150, (s.radius || 90) + fx.accuracy + 40) && !confirm(t('farConfirm', { d: formatDistance(d, getLang()), place: L2(s.name) }))) break;
      }
      arrive(id, true); break;
    }
    case 'giri-done': {
      const id = el.dataset.id;
      if (giri.mode !== 'reached' || giri.focus !== id) break;
      if (!state.visited[id]) { state.visited[id] = Date.now(); save(); }
      if (tracker) tracker.current = id; // don't re-trigger while still standing here
      setFocus(nextTarget(), 'onway');
      if (giriCount() === 8) toast(t('countDone', { n: 8 }), 5000);
      break;
    }
    case 'giri-continue': setFocus(nextTarget(), 'onway'); break;
    case 'giri-finish': state.giriDone = true; save(); giri.mode = 'done'; giri.focus = 'temple'; chime(); renderGiriDone(); break;
    case 'undo': delete state.visited[el.dataset.id]; save(); setFocus(el.dataset.id, 'onway'); break;
    case 'recenter':
      following = true;
      if (giri.lastFix) map.setView(giri.lastFix.here, Math.max(map.getZoom(), 16));
      else if (state.gps !== 'on') openLocAsk();
      else if (layers.route) map.fitBounds(layers.route.getBounds());
      break;
    case 'gps-yes': state.hints.locAsked = 1; save(); closeSheet(); startGps(); break;
    case 'gps-no': state.hints.locAsked = 1; state.gps = 'off'; save(); giri.gpsState = 'off'; closeSheet(); renderCardSoft(); break;
    case 'scale': state.scale = (state.scale + 1) % 3; save(); applyScale(); syncActionbar(); openHelp(); setTimeout(() => map?.invalidateSize(), 100); break;
    case 'set-family': {
      const v = prompt(t('enterNumber'), state.family || '');
      if (v !== null) {
        const num = v.replace(/[^\d+]/g, '');
        if (num.replace(/\D/g, '').length < 10) { openHelp(); toast(t('badNumber'), 4000); break; }
        state.family = num; save(); openHelp(); toast(t('saved'), 2500);
      }
      break;
    }
    case 'reset':
      if (confirm(t('resetConfirm'))) {
        const keep = { lang: state.lang, family: state.family, scale: state.scale, gps: state.gps, tilesDone: state.tilesDone };
        Object.assign(state, DEFAULTS, keep, { visited: {}, hints: { locAsked: 1 } }); save();
        giri = { focus: null, mode: 'onway', lastFix: giri.lastFix, gpsState: giri.gpsState };
        closeSheet(true);
        history.replaceState(null, '', location.pathname + location.search + '#/');
        render();
      }
      break;
  }
});

/* ============================== Boot =============================== */
if (!RESETTING) { applyScale(); render(); }
if (!RESETTING && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
