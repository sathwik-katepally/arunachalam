import { t, setLang, getLang, esc } from './i18n.js';
import * as tts from './speech.js';
import { Tracker, distanceM, formatDistance } from './geo.js';
import { DARSHAN, STOPS, ROUTE, KNOW } from '../data/content.js';
import { setRoute, getRoute, project, forward, sliceTo, loopLength } from './route.js';

/* ============================== State ============================== */
const KEY = 'arunGuide.v1';
const DEFAULTS = {
  lang: null, darshanStep: 0, darshanSeen: false, darshanDone: false, visited: {}, giriDone: false,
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
function L2(obj) { return t(obj); }
function list(obj) { const v = obj?.[getLang()] ?? obj?.en ?? []; return Array.isArray(v) ? v : [v]; }
function paras(text) { return String(text || '').split(/\n+/).map(p => `<p>${esc(p)}</p>`).join(''); }

/* One icon set: 24px, stroke = currentColor (see .ic in the stylesheet). */
const ICON = {
  speaker: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>',
  back: '<path d="M19 12H5"/><path d="m11 6-6 6 6 6"/>',
  chevR: '<path d="m9 6 6 6-6 6"/>',
  chevD: '<path d="m6 9 6 6 6-6"/>',
  chevU: '<path d="m6 15 6-6 6 6"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
  locate: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18"/>',
  book: '<path d="M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2z"/><path d="M12 6v14"/>',
  tip: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.3 1 2.1h5c0-.8.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
  gopuram: '<path d="M4 21h16"/><path d="M6 21v-5h12v5"/><path d="M8 16v-4h8v4"/><path d="M10 12V8h4v4"/><path d="M12 8V4"/><path d="M11 21v-2.5h2V21"/>',
  text: '<path d="M2 19 7.5 5 13 19"/><path d="M4 14h7"/><path d="M15 19l3.5-8 3.5 8"/><path d="M16.3 16h4.4"/>',
};
const icon = name => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

// Secondary "listen" button with a label (the round one in card heads is built in head()).
function listenBtn(id, label = '') {
  return `<button class="btn listen" data-action="speak" data-speak="${id}" aria-pressed="false"${label ? ` data-label="${esc(label)}"` : ''}>${icon('speaker')}<span>${esc(label || t('listen'))}</span></button>`;
}
// Registry of speakable texts for the current render.
let speakables = {};
function regSpeak(id, text, lang = getLang()) { speakables[id] = { text, lang }; return id; }

// The voice did not come: say so quietly right under the button (never a pop-up over the text).
const noteHost = btn => btn.closest('.giri-head') || btn;
function speakNote(btn) {
  if (!btn?.isConnected) return;
  const host = noteHost(btn);
  if (host.nextElementSibling?.classList.contains('speak-note')) return;
  host.insertAdjacentHTML('afterend', `<p class="speak-note" role="status">${t('noSpeech')}</p>`);
}
function clearSpeakNote(btn) {
  const n = btn?.isConnected && noteHost(btn).nextElementSibling;
  if (n && n.classList.contains('speak-note')) n.remove();
}

function doSpeak(id, btn) {
  const s = speakables[id];
  if (!s) return;
  if (!tts.isSupported()) { speakNote(btn); return; }
  let started = false;
  const res = tts.speak(s.text, s.lang, btn, {
    onStart: () => { started = true; clearSpeakNote(btn); },
    onFail: () => speakNote(btn),
  });
  // No voice listed for this language: some phones still speak. If nothing comes, say so and reset the button.
  if (res === 'novoice') setTimeout(() => { if (!started && btn?.classList.contains('playing')) { tts.stop(); speakNote(btn); } }, 2500);
  // Label swap while playing.
  if (btn && btn.classList.contains('btn') && !btn._mo) {
    const lbl = btn.querySelector('span:last-child');
    const sync = () => { lbl.textContent = btn.classList.contains('playing') ? t('stopListen') : (btn.dataset.label || t('listen')); };
    btn._mo = new MutationObserver(sync);
    btn._mo.observe(btn, { attributes: true, attributeFilter: ['class'] });
    sync();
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
   the layout: the bottom bar's height, labels that must stay on one line, the scroll cue. */
let uiGen = 0;
function syncActionbar() {
  const ab = view.querySelector('.actionbar');
  document.documentElement.style.setProperty('--ab-h', `${ab ? Math.ceil(ab.getBoundingClientRect().height) : 0}px`);
}
// Shrink a label a little rather than let it wrap; below `min` px it may wrap after all.
function fitOneLine(el, min, mayWrap = true) {
  el.style.fontSize = ''; el.style.whiteSpace = 'nowrap';
  const cs = getComputedStyle(el);
  const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const range = document.createRange(); range.selectNodeContents(el);
  const over = () => range.getBoundingClientRect().width > room + 0.5;
  let fs = parseFloat(cs.fontSize);
  while (over() && fs > min) { fs -= 1; el.style.fontSize = `${fs}px`; }
  if (over()) el.style.whiteSpace = mayWrap ? 'normal' : '';
}
// Titles may wrap between words, but a long word ("అరుణాచలేశ్వరుడు") must not be cut in the middle.
function fitWords(el, min) {
  el.style.fontSize = ''; el.style.overflowWrap = 'normal';
  let fs = parseFloat(getComputedStyle(el).fontSize);
  while (el.scrollWidth > el.clientWidth + 0.5 && fs > min) { fs -= 1; el.style.fontSize = `${fs}px`; }
  el.style.overflowWrap = '';
}
// On the map screen: is there more to read below the fold of the panel?
function syncScrollCue() {
  const more = document.body.classList.contains('screen-giri')
    ? view.scrollTop + view.clientHeight < view.scrollHeight - 4
    : window.scrollY + window.innerHeight < document.documentElement.scrollHeight - 4;
  view.classList.toggle('can-scroll', more);
}
function fit() {
  fitOneLine($('#top-title'), 14, false);
  view.querySelectorAll('.actionbar .btn.primary').forEach(el => fitOneLine(el, 15));
  view.querySelectorAll('.giri-head h2').forEach(el => fitWords(el, 17));
  view.querySelectorAll('.giri-head .dist').forEach(el => fitOneLine(el, 18));
  syncActionbar();
  syncScrollCue();
}
// When the big bottom button turns into a different action (Next → Done → Start…), it ignores taps
// for a moment: a shaky double or triple tap must never press the new button that appears in the same place.
let primaryKey = '', primaryChangedAt = 0;
function notePrimary() {
  const b = view.querySelector('.actionbar .btn.primary');
  const k = b ? `${b.dataset.action}|${b.dataset.id || ''}|${b.dataset.n || ''}|${location.hash}` : '';
  if (k !== primaryKey) { primaryKey = k; primaryChangedAt = Date.now(); }
}
new MutationObserver(() => { uiGen++; fit(); notePrimary(); }).observe(view, { childList: true });
new MutationObserver(() => { uiGen++; }).observe(document.getElementById('sheet'), { childList: true });
new ResizeObserver(fit).observe(view);
window.addEventListener('resize', fit);
view.addEventListener('scroll', syncScrollCue, { passive: true });
window.addEventListener('scroll', syncScrollCue, { passive: true });
document.fonts?.ready?.then(fit);

/* ============================== Router ============================= */
function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const [name, arg] = h.split('/');
  return { name: name || 'home', arg };
}
function go(hash) { if (location.hash !== hash) location.hash = hash; else render(); }
let ui = { more: false, story: false };
// "Read more" never follows you to another screen.
window.addEventListener('hashchange', () => { ui = { more: false, story: false }; closeSheet(true); tts.stop(); render(); window.scrollTo(0, 0); });

function render() {
  applyLang();
  speakables = {};
  const r = state.lang ? route() : { name: 'lang' };
  document.body.className = `screen-${r.name}${ui.more && r.name === 'giri' ? ' sheet-more' : ''}${r.name === 'giri' && giri.mode === 'reached' ? ' giri-reached' : ''}${r.name === 'giri' && giri.mode === 'preview' ? ' giri-preview' : ''}`;
  $('#topbar').hidden = r.name === 'lang';
  $('#map-wrap').hidden = r.name !== 'giri';
  if (r.name !== 'giri') leaveGiri();
  if (r.name === 'lang') renderLang();
  else if (r.name === 'darshan') renderDarshan(parseInt(r.arg || state.darshanStep || 0, 10) || 0);
  else if (r.name === 'giri') renderGiri();
  else renderHome();
}

function setTop(title, sub = '') { $('#top-title').textContent = title; $('#top-sub').textContent = sub; }
// Progress in the top bar: one dot per stop (lit = done, ring = where we are) and "n/total".
function setProgress(total, litFn, cur, done, label) {
  $('#top-sub').innerHTML = `<span class="progress" role="img" aria-label="${esc(label)}"><span class="mini-lamps">${
    Array.from({ length: total }, (_, i) => `<span class="ml${litFn(i) ? ' lit' : ''}${i === cur ? ' cur' : ''}"></span>`).join('')}</span><span class="pl">${done}/${total}</span></span>`;
}
function actionbar(html) { return `<div class="actionbar">${html}</div>`; }

/* ========================== Language screen ======================== */
function renderLang() {
  view.innerHTML = `
    <div class="lang-screen">
      <div class="om" aria-hidden="true">ॐ</div>
      <h1>అరుణాచలం గైడ్<br><span class="muted" style="font-size:.8em">Arunachalam Guide</span></h1>
      <p class="muted">భాష ఎంచుకోండి · Choose language</p>
      <div class="lang-btns">
        <button class="btn lang-btn" data-action="lang" data-lang="te">తెలుగు</button>
        <button class="btn lang-btn" data-action="lang" data-lang="en">English</button>
      </div>
    </div>`;
}

/* ============================== Home =============================== */
function giriCount() { return LINGAMS.filter(s => state.visited[s.id]).length; }

function renderHome() {
  setTop(t('appTitle'), t('om'));
  const dDone = state.darshanDone;
  const gCount = giriCount();
  const gDone = state.giriDone;
  const cur = !dDone ? 1 : !gDone ? 2 : 0;
  const seen = state.darshanSeen && !dDone; // preview read; the real darshan is still to come
  const darshanStarted = state.darshanStep > 0 && !dDone;
  const giriStarted = gCount > 0 && !gDone;
  const primary = cur === 1
    ? (seen
      ? `<p class="ab-hint">${t('afterDarshanHint')}</p><button class="btn primary" data-action="darshan-done">${icon('check')}<span>${t('darshanFinished')}</span></button>`
      : `<button class="btn primary" data-action="go-darshan"><span>${darshanStarted ? t('continue') : t('startDarshan')}</span>${icon('chevR')}</button>`)
    : cur === 2
      ? `<button class="btn primary" data-action="go-giri"><span>${giriStarted ? t('continue') : t('startGiri')}</span>${icon('chevR')}</button>`
      : '';
  const donePill = `<span class="pill">${icon('check')}${t('doneTag')}</span>`;
  view.innerHTML = `
    <div class="greet"><div class="om-small" aria-hidden="true">ॐ</div><h1>${t('om')}</h1></div>
    <p class="intro">${t('homeIntro')}</p>
    <div class="card step-card ${cur === 1 ? 'current' : ''} ${dDone ? 'done' : ''}">
      <button class="lrow step-main" data-action="go-darshan">
        <span class="step-num">${dDone ? icon('check') : '1'}</span>
        <span><h2>${t('darshan')}</h2><p>${t('darshanSub')}</p>${dDone ? donePill : ''}</span>
        ${icon('chevR')}
      </button>
      ${seen ? `<button class="btn" data-action="darshan-again">${t('seeAgain')}</button>` : ''}
    </div>
    <div class="card step-card ${cur === 2 ? 'current' : ''} ${gDone ? 'done' : ''}">
      <button class="lrow step-main" data-action="go-giri">
        <span class="step-num">${gDone ? icon('check') : '2'}</span>
        <span><h2>${t('giri')}</h2><p>${t('giriSub')}</p>
        ${gDone ? donePill : gCount ? `<p><b>${t('countDone', { n: gCount })}</b></p>` : ''}</span>
        ${icon('chevR')}
      </button>
    </div>
    <details class="know card">
      <summary><span>${t('goodToKnow')}</span>${icon('chevD')}</summary>
      <ul>${KNOW.map(k => `<li>${esc(L2(k))}</li>`).join('')}</ul>
    </details>
    ${cur === 0 ? `<p class="all-done">🙏 ${t('allDone')}</p>` : ''}
    ${primary ? actionbar(primary) : ''}`;
}

/* ====================== Card head (darshan + giri) ================== */
// badge 48 / kicker · title · one meta line / round listen button
function head({ badge, title, kicker = '', kickerCls = '', meta = '', dist = '' }) {
  return `<div class="giri-head">${badge}
    <div>${kicker ? `<div class="kicker ${kickerCls}">${kicker}</div>` : ''}<h2 class="${title.length > 22 ? 'long' : ''}">${esc(title)}</h2>${meta ? `<div class="meta">${meta}</div>` : ''}${dist ? `<div class="dist">${esc(dist)}</div>` : ''}</div>
    <button class="icon-btn listen-round" data-action="speak" data-speak="l0" aria-pressed="false" aria-label="${t('listen')}">${icon('speaker')}</button></div>`;
}
const moreBtn = () => `<button class="btn more-btn" data-action="more" aria-expanded="${ui.more}"><span>${ui.more ? t('less') : t('more')}</span>${icon(ui.more ? 'chevU' : 'chevD')}</button>`;

/* ============================== Darshan ============================ */
const DN = DARSHAN.length;

function stepText(s, withL1) {
  const parts = [L2(s.title) + '.', L2(s.l0)];
  if (s.pray) parts.push(L2(s.pray) + '.');
  if (withL1) parts.push(...list(s.l1));
  return parts.join(' ');
}
const backBtn = n => `<button class="icon-btn back" data-action="darshan-step" data-n="${n}" aria-label="${t('back')}">${icon('back')}</button>`;
const prayLine = (s, cap = '') => s.pray ? `<p class="pray">${cap ? `<span class="cap">${cap}</span>` : ''}<span aria-hidden="true">🙏</span> ${esc(L2(s.pray))}</p>` : '';

function renderDarshan(n) {
  n = Math.max(0, Math.min(n, DN + 1));
  state.darshanStep = n;
  save();
  setTop(t('darshan'));
  const shown = Math.min(n, DN);
  setProgress(DN, i => i < n - 1 || state.darshanDone, n - 1, shown, `${t('step')} ${shown} ${t('of')} ${DN}`);

  if (n === 0) {
    regSpeak('all', [t('beforeInText'), ...DARSHAN.map(s => stepText(s, true)), t('prayTitle') + ':', t('pray1'), t('pray2'), t('pray3')].join(' '));
    view.innerHTML = `
      <h2 class="page-h">${t('beforeIn')}</h2>
      <p>${t('beforeInText')}</p>
      ${listenBtn('all', t('listenAll'))}
      <p class="caption">${t('listenTip')}</p>
      <div class="card">
        <h3>${t('whatYouSee')}</h3>
        <ol class="overview">
          ${DARSHAN.map((s, i) => `<li><span class="n">${i + 1}</span><span><div class="t">${esc(L2(s.title))}</div><div class="s">${esc(L2(s.l0))}</div></span></li>`).join('')}
        </ol>
      </div>
      ${actionbar(`<button class="btn primary" data-action="darshan-step" data-n="1"><span>${t('goInside')}</span>${icon('chevR')}</button>`)}`;
    return;
  }

  if (n === DN + 1) {
    regSpeak('fin', [t('readyTitle') + ':', t('pray1'), t('pray2'), t('pray3'), t('readyText')].join(' '));
    // "OK, I'll remember" only goes home. "Darshan done" is pressed there, after the real darshan.
    view.innerHTML = `
      <h1 class="page-h">${t('readyTitle')} 🙏</h1>
      ${listenBtn('fin')}
      <div class="card remember">
        <ol>
          <li>${t('pray1')}</li>
          <li>${t('pray2')}</li>
          <li>${t('pray3')}</li>
        </ol>
      </div>
      <p>${t('readyText')}</p>
      ${actionbar(`${backBtn(DN)}
        <button class="btn primary" data-action="darshan-ready">${t('darshanReady')}</button>`)}`;
    return;
  }

  const s = DARSHAN[n - 1];
  regSpeak('l0', stepText(s, ui.more));
  if (s.l2) regSpeak('l2', L2(s.l2));
  view.innerHTML = `
    <article class="card step-card-d ${ui.more ? 'open' : ''}" aria-live="polite">
      ${head({ badge: `<span class="badge">${n}</span>`, title: L2(s.title) })}
      <p class="l0">${esc(L2(s.l0))}</p>
      ${prayLine(s)}
      ${moreBtn()}
      ${ui.more ? moreBlock(s) : ''}
    </article>
    ${actionbar(`${backBtn(n - 1)}
      <button class="btn primary" data-action="darshan-step" data-n="${n + 1}"><span>${t('next')}</span>${icon('chevR')}</button>`)}`;
}

function moreBlock(s) {
  return `
    <div class="l1 reveal">
      <ul>${list(s.l1).map(p => `<li>${esc(p)}</li>`).join('')}</ul>
    </div>
    ${s.tip ? `<div class="tip reveal">${icon('tip')}<span>${esc(L2(s.tip))}</span></div>` : ''}
    ${s.l2 ? (ui.story
      ? `<div class="l2 reveal"><h3>${icon('book')}${t('story')}</h3>${paras(L2(s.l2))}${listenBtn('l2')}</div>`
      : `<button class="btn" data-action="story">${icon('book')}<span>${t('story')}</span></button>`) : ''}`;
}

/* ============================== Giri =============================== */
let map, layers = {}, tracker = null, wakeLock = null, following = true;
let giri = { focus: null, mode: 'onway', lastFix: null, gpsState: 'off' };

function nextTarget() {
  const l = LINGAMS.find(s => !state.visited[s.id]);
  return l ? l.id : 'temple';
}
function stopNum(s) { return s.kind === 'lingam' ? LINGAMS.indexOf(s) + 1 : null; }

// The 8 lamps live inside the top bar, so nothing sits on or above the map.
function setGiriTop() {
  $('#top-title').textContent = t('giri');
  const cur = LINGAMS.findIndex(s => s.id === nextTarget());
  setProgress(LINGAMS.length, i => !!state.visited[LINGAMS[i].id], cur, giriCount(), t('countDone', { n: giriCount() }));
}

function renderGiri() {
  setGiriTop();
  initMap();
  if (!giri.focus) { giri.focus = nextTarget(); giri.mode = 'onway'; }
  if (state.giriDone && giri.focus === 'temple' && giri.mode === 'done') return renderGiriDone();
  renderCard();
  maybeStartGps();
  map?.invalidateSize(false);
}

function renderGiriDone() {
  document.body.classList.remove('giri-reached', 'giri-preview', 'sheet-more');
  document.body.classList.add('giri-finish');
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

const hasFix = () => !!(giri.lastFix && giri.lastFix.accuracy < 1000);
const freshFix = () => { const f = giri.lastFix; return f && f.accuracy < 100 && Date.now() - f.t < 60000 ? f : null; };
const noGps = () => giri.gpsState === 'off' || giri.gpsState === 'denied';

/* How far is a stop? With GPS: from where we are, along the road. Without GPS the number never
   changes, so it is labelled honestly: "from the last lingam" / "from the temple".
   Returns { txt, from } or null when there is nothing sensible to say. */
function distanceInfo(id) {
  const s = byId[id];
  if (!s) return null;
  if (hasFix()) {
    const here = giri.lastFix.here;
    const pr = project(here);
    let d = pr && pr.off < 400 ? forward(pr.along, s.along) : distanceM(here, [s.lat, s.lng]);
    // "Ahead by more than half the loop" really means just passed it (or GPS noise near it):
    // a straight-line distance is the honest answer, never "14 km".
    if (d > loopLength() / 2) d = distanceM(here, [s.lat, s.lng]);
    return { txt: `${t('about')} ${formatDistance(d, getLang())}`, from: '', ref: null };
  }
  let prev;
  if (id === nextTarget()) {
    const idx = LINGAMS.indexOf(s);
    prev = id === 'temple' ? LINGAMS[LINGAMS.length - 1] : idx > 0 ? LINGAMS[idx - 1] : byId.temple;
  } else {
    prev = [...LINGAMS].reverse().find(l => state.visited[l.id] && l.id !== id) || byId.temple;
  }
  if (prev.id === id) return null;
  const d = forward(prev.along, s.along);
  if (id !== nextTarget() && d > loopLength() / 2) return null; // it is behind us
  return { txt: `${t('about')} ${formatDistance(d, getLang())}`, from: t(prev.id === 'temple' ? 'fromTemple' : 'fromLast'), ref: prev.id };
}
// Distance for the "Next:" row. Without GPS it is only shown when it is measured from this very stop.
function nextDistText(nextId, fromId) {
  const di = distanceInfo(nextId);
  return di && (!di.ref || di.ref === fromId) ? di.txt : '';
}
// Riding with a good fix and still far from the stop: "We are here" stays quiet until we are near.
function farFromStop(s) {
  const f = freshFix();
  return !!(f && s && distanceM(f.here, [s.lat, s.lng]) > 200);
}

function extrasBetween(targetId) {
  const tgt = byId[targetId];
  const idx = LINGAMS.indexOf(tgt);
  const prev = idx > 0 ? LINGAMS[idx - 1] : byId.temple;
  if (!prev || !tgt) return [];
  return STOPS.filter(s => s.kind !== 'lingam' && s.id !== 'temple' && s.order > prev.order && s.order < tgt.order);
}

function renderCard() {
  const s = byId[giri.focus] || byId[nextTarget()];
  const reached = giri.mode === 'reached';
  const preview = giri.mode === 'preview';
  const isLingam = s.kind === 'lingam';
  const nextId = nextTarget();
  const isExtra = s.kind === 'extra';
  const tag = reached ? (isExtra ? t('nearby') : t('reached')) : preview ? t('info') : t('onTheWay');

  const l0 = L2(s.l0);
  const showPray = s.pray && (reached || preview);
  regSpeak('l0', [L2(s.name) + '.', reached && isLingam ? t('arrivedLine') : '', showPray ? L2(s.pray) + '.' : '', l0, ui.more ? list(s.l1).join(' ') : ''].filter(Boolean).join(' '));
  if (s.l2) regSpeak('l2', L2(s.l2));

  // Meta line: on the way = how far (the direction is in "Read more"); at a stop = which direction it guards.
  const di = !reached ? distanceInfo(s.id) : null;
  const optional = isExtra ? t('optional') : '';
  let meta = '', dist = '';
  if (reached) meta = esc([s.dir ? L2(s.dir) : '', optional].filter(Boolean).join(' · '));
  else if (preview) meta = [esc(s.dir ? L2(s.dir) : ''), esc(optional), di ? `<span class="meta-dist">${esc([di.from, di.txt].filter(Boolean).join(' '))}</span>` : ''].filter(Boolean).join(' · ');
  else if (di) { meta = esc(di.from); dist = di.txt; }

  let nextLine = '';
  if (reached || preview) {
    const n = reached && isLingam ? nextTargetAfter(s.id) : nextId;
    if (n && n !== s.id) {
      const ns = byId[n];
      nextLine = `<button class="lrow next-line" data-action="focus" data-id="${n}">
        <span class="nl"><span class="nl-name">${t('nextIs')}: <b>${stopNum(ns) ? stopNum(ns) + '. ' : ''}${esc(L2(ns.name))}</b></span>
        <span class="nl-dist muted" data-from="${s.id}">${esc(nextDistText(n, s.id))}</span></span>${icon('chevR')}</button>`;
    }
  }

  const onwayMode = !reached && !preview;
  const extras = onwayMode ? extrasBetween(s.id) : [];
  const onway = extras.length ? `<div class="onway"><div class="row-cap">${t('alongWay')}</div>${extras.map(e => `<button class="lrow" data-action="focus" data-id="${e.id}" data-mode="preview"><span>${esc(L2(e.name))}</span>${icon('chevR')}</button>`).join('')}</div>` : '';

  let primary;
  if (reached) {
    primary = isLingam
      ? `<button class="btn primary" data-action="giri-done" data-id="${s.id}"><span>${t('doneNext')}</span>${icon('chevR')}</button>`
      : s.id === 'temple'
        ? `<button class="btn primary" data-action="giri-finish">${icon('check')}<span>${t('giriDone')}</span></button>`
        : `<button class="btn primary" data-action="giri-continue"><span>${t('continueRide')}</span>${icon('chevR')}</button>`;
  } else if (preview) {
    primary = `<button class="btn primary" data-action="giri-continue">${icon('back')}<span>${t('backToRoute')}</span></button>`;
  } else {
    // One short line above the button, only while it helps: how to use the guide without GPS
    // (until the first manual arrival), or that the phone is still looking for us.
    const hint = noGps() && !state.hints.manual ? t('locOff') : giri.gpsState === 'waiting' && !hasFix() ? t('locWaiting') : '';
    primary = `${hint ? `<p class="ab-hint">${hint}</p>` : ''}<button class="btn primary ${farFromStop(s) ? 'quiet' : ''}" data-action="giri-here" data-id="${s.id}">${icon('check')}<span>${t('weAreHere')}</span></button>`;
  }
  const near = onwayMode && giri.nearby && byId[giri.nearby]
    ? `<button class="lrow nearby-chip" data-action="focus" data-id="${giri.nearby}" data-mode="preview"><span><span class="row-cap">${t('nearbyNow')}</span><b>${esc(L2(byId[giri.nearby].name))}</b></span>${icon('chevR')}</button>` : '';

  const undo = reached && isLingam && state.visited[s.id] ? `<button class="btn text" data-action="undo" data-id="${s.id}">${t('markUndo')}</button>` : '';
  const num = stopNum(s);

  const keepScroll = giri.resetScroll ? 0 : view.scrollTop;
  giri.resetScroll = false;
  view.innerHTML = `
    <article class="card giri-card ${reached ? 'reached' : ''} ${ui.more ? 'open' : ''}" aria-live="polite">
      ${head({
        badge: num ? `<span class="badge">${num}</span>` : `<span class="badge extra" aria-hidden="true">${s.id === 'temple' ? icon('gopuram') : esc(s.short || '')}</span>`,
        title: L2(s.name), kicker: esc(tag), kickerCls: reached ? 'now' : '', meta, dist,
      })}
      ${showPray ? prayLine(s, reached && isLingam ? t('arrivedLine') : '') : ''}
      ${nextLine}
      ${near}
      <p class="l0">${esc(l0)}</p>
      ${moreBtn()}
      ${ui.more ? moreBlock(s) : ''}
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
  document.body.classList.remove('sheet-more');
  document.body.classList.toggle('giri-reached', mode === 'reached');
  document.body.classList.toggle('giri-preview', mode === 'preview');
  tts.stop();
  renderGiri();
  const s = byId[id];
  // An optional stop is hidden on the far-out map, and on a short map the markers pile up:
  // come close enough to see the one being read about.
  if (map && s && mode !== 'onway' && (s.kind === 'extra' || mapSmall()) && map.getZoom() < 15) map.setView([s.lat, s.lng], 15, { animate: !reducedMotion() });
  else if (map && s && mode !== 'onway') map.panTo([s.lat, s.lng], { animate: !reducedMotion() });
  else if (mode === 'onway' && following) { giri.lastFix ? frameYouAndTarget(true) : fitLoop(); }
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
  // The words to say must be in view without scrolling, whatever the text size.
  requestAnimationFrame(() => {
    const pr = view.querySelector('.pray'), ab = view.querySelector('.actionbar');
    const over = pr && ab ? pr.getBoundingClientRect().bottom + 8 - ab.getBoundingClientRect().top : 0;
    if (over > 0) view.scrollTop += over;
  });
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
  // Our own position is drawn above the stop markers, so the blue dot never hides under one.
  map.createPane('you').style.zIndex = 650;
  map.getPane('you').style.pointerEvents = 'none';
  // The map area changes size when the card grows or shrinks: keep Leaflet in step.
  new ResizeObserver(() => {
    map.invalidateSize(false);
    $('#map-wrap').classList.toggle('tiny', $('#map-wrap').clientHeight < 160); // no room for the locate button
    if (!following) return;
    const s = byId[giri.focus];
    if (giri.mode !== 'onway') { if (s && mapSmall()) map.setView([s.lat, s.lng], Math.max(map.getZoom(), 15), { animate: false }); }
    else if (giri.lastFix) frameYouAndTarget(mapSmall());
    else fitLoop();
  }).observe($('#map-wrap'));
  map.fitBounds(layers.route.getBounds(), { padding: [24, 24] });

  layers.markers = {};
  for (const s of STOPS) {
    const m = L.marker([s.lat, s.lng], { icon: markerIcon(s), keyboard: true, title: s.name.en, zIndexOffset: s.kind === 'lingam' ? 500 : 0 })
      .addTo(map)
      .on('click', () => setFocus(s.id, s.id === giri.focus && giri.mode === 'reached' ? 'reached' : 'preview'));
    layers.markers[s.id] = m;
  }
  map.on('dragstart', () => { following = false; });
  // Zoomed out, the optional stops are hidden and the temple steps aside (see .z-far / .z-mid).
  const syncZoom = () => { const z = map.getZoom(), el = map.getContainer(); el.classList.toggle('z-far', z < 14); el.classList.toggle('z-mid', z < 15); };
  map.on('zoomend', syncZoom); syncZoom();
  paintDone();
}

// The part of the loop already covered, in green: up to where we are (fresh GPS fix on the road),
// otherwise up to the last lingam marked done — so it also works without GPS and after a reload.
function paintDone() {
  if (!layers.done) return;
  let along = null;
  const f = freshFix();
  if (f && giriCount() > 0) { const pr = project(f.here); if (pr && pr.off < 300) along = pr.along; }
  if (along == null) { const v = LINGAMS.filter(s => state.visited[s.id]); if (v.length) along = Math.max(...v.map(s => s.along)); }
  layers.done.setLatLngs(along == null ? [] : sliceTo(along));
}

// Every marker gets a 48px tap area; the visible marker is centred inside it.
function markerIcon(s) {
  const hit = (cls, html) => L.divIcon({ className: `mkw ${cls}`, html, iconSize: [48, 48], iconAnchor: [24, 24] });
  const focus = giri.mode === 'preview' && giri.focus === s.id ? 'focus' : '';
  if (s.id === 'temple') return hit('mkw-t', `<div class="mk mk-t ${focus}">${icon('gopuram')}</div>`);
  if (s.kind === 'lingam') {
    const cls = state.visited[s.id] ? 'visited' : s.id === nextTarget() ? 'target' : '';
    return hit('mkw-l', `<div class="mk mk-l ${cls} ${focus}">${state.visited[s.id] ? icon('check') : stopNum(s)}</div>`);
  }
  return hit('mkw-x', `<div class="mk mk-x ${focus}"><span>${s.short || '•'}</span></div>`);
}

function updateMarkers() {
  if (!layers.markers) return;
  for (const s of STOPS) {
    const m = layers.markers[s.id];
    if (!m) continue;
    m.setIcon(markerIcon(s));
    // the stop being read about comes to the front
    m.setZIndexOffset(giri.mode === 'preview' && giri.focus === s.id ? 1000 : s.kind === 'lingam' ? 500 : 0);
  }
}

// A short map (Read more open, big text, small phone) cannot show the whole loop without the markers piling up.
const mapSmall = () => { const h = $('#map-wrap').clientHeight; return h > 0 && h < 200; };
// Without a position to follow, riding along shows the whole loop — or, on a short map,
// just the stretch from the previous stop to the one we are heading to.
function fitLoop() {
  if (!map || !layers.route || giri.lastFix || !following || giri.mode !== 'onway' || $('#map-wrap').hidden) return;
  const s = byId[giri.focus] || byId[nextTarget()];
  if (mapSmall() && s) {
    const idx = LINGAMS.indexOf(s);
    const prev = s.id === 'temple' ? LINGAMS[LINGAMS.length - 1] : idx > 0 ? LINGAMS[idx - 1] : byId.temple;
    map.fitBounds(L.latLngBounds([[prev.lat, prev.lng], [s.lat, s.lng]]), { padding: [36, 36], maxZoom: 16, animate: false });
  } else map.fitBounds(layers.route.getBounds(), { padding: [24, 24], animate: false });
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
    layers.acc = L.circle(here, { pane: 'you', radius: accuracy, color: '#1A73E8', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(map);
    layers.you = L.circleMarker(here, { pane: 'you', radius: 9, color: '#fff', weight: 3, fillColor: '#1A73E8', fillOpacity: 1, interactive: false }).addTo(map);
    frameYouAndTarget(true);
  } else {
    layers.you.setLatLng(here);
    layers.acc.setLatLng(here).setRadius(Math.min(accuracy, 500));
    if (following) frameYouAndTarget(false);
  }
  paintDone();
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
  const card = view.querySelector('.giri-card');
  if (!card) return;
  const di = distanceInfo(giri.focus);
  const d = card.querySelector('.giri-head .dist');
  if (d && di) { d.textContent = di.txt; fitOneLine(d, 18); }
  const md = card.querySelector('.meta-dist');
  if (md && di) md.textContent = [di.from, di.txt].filter(Boolean).join(' ');
  const nl = card.querySelector('.nl-dist');
  if (nl) nl.textContent = nextDistText(nl.closest('.next-line').dataset.id, nl.dataset.from);
  card.parentNode.querySelector('[data-action=giri-here]')?.classList.toggle('quiet', farFromStop(byId[giri.focus]));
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

function openHelp(note = '') {
  const fam = state.family;
  openSheet(`
    <h2 class="sheet-title">${t('help')}</h2>
    <div class="sheet-list">
      ${fam
        ? `<a class="btn row" href="tel:${esc(fam)}">${icon('phone')}<span>${t('callFamily')}<small>${esc(fam)}</small></span></a>`
        : `<button class="btn row" data-action="set-family">${icon('phone')}<span>${t('callFamily')}<small>${t('callFamilySet')}</small></span></button>`}
      ${note ? `<p class="sheet-note" role="status">${note}</p>` : ''}
      <button class="btn row" data-action="scale">${icon('text')}<span>${t('biggerText')} (${state.scale + 1}/3)</span></button>
      <button class="btn row" data-action="toggle-lang">${icon('globe')}<span>${t('switchLang')}<small>${t('chooseLang')}</small></span></button>
    </div>
    <p class="muted small" style="text-align:center">${t('emergency')}</p>
    <h3 class="sheet-group">${t('organiser')}</h3>
    <div class="sheet-list">
      <button class="btn row" data-action="voice-help">${icon('speaker')}<span>${t('voiceHelp')}<small>${t('voiceHelpSub')}</small></span></button>
      ${fam ? `<button class="btn text" data-action="set-family">${t('changeNumber')}</button>` : ''}
      <button class="btn text" data-action="reset">${t('resetAll')}</button>
    </div>
    <div class="sheet-actions"><button class="btn" data-action="close-sheet">${t('close')}</button></div>`);
}

function openVoiceHelp() {
  regSpeak('sample', t('voiceSample'));
  openSheet(`
    <h2 class="sheet-title">${t('voiceHelp')}</h2>
    ${listenBtn('sample', t('voiceTest'))}
    <ol class="voice-steps">
      <li>${t('voiceStep1')}</li>
      <li>${t('voiceStep2')}</li>
      <li>${t('voiceStep3')}</li>
    </ol>
    <p class="muted small">${t('voiceNote')}</p>
    <div class="sheet-actions"><button class="btn" data-action="help">${icon('back')}<span>${t('backToHelp')}</span></button></div>`);
}

function openLocAsk() {
  giri.askedThisVisit = true;
  const ios = giri.gpsState === 'denied' && /iphone|ipad/i.test(navigator.userAgent);
  openSheet(`
    <h2 class="sheet-title">${t('giriIntroTitle')}</h2>
    <p>${t('giriIntro')}</p>
    <p class="tinted">${t('locAsk')} ${t('vibrateNote')}</p>
    ${ios ? `<p class="muted small">${t('locIosHint')}</p>` : ''}
    <div class="sheet-actions">
      <button class="btn primary" data-action="gps-yes">${t('locOk')}</button>
      <button class="btn text" data-action="gps-no">${t('locSkip')}</button>
    </div>`);
}

// In-app question instead of the browser's own "site says… OK / Cancel" box.
function openConfirm(msg, yes, no) {
  openSheet(`
    <p class="sheet-title" role="alert">${esc(msg)}</p>
    <div class="sheet-actions">
      <button class="btn primary" data-action="${yes.action}"${yes.id ? ` data-id="${yes.id}"` : ''}>${yes.label}</button>
      <button class="btn" data-action="${no.action}">${no.label}</button>
    </div>`);
}

function openFamily(value = state.family || '', err = '') {
  openSheet(`
    <h2 class="sheet-title">${t('callFamily')}</h2>
    <label class="field"><span>${t('enterNumber')}</span>
      <input id="fam-in" type="tel" inputmode="tel" autocomplete="tel" enterkeyhint="done" maxlength="16" placeholder="98xxxxxxxx" value="${esc(value)}"></label>
    ${err ? `<p class="sheet-note bad" role="alert">${err}</p>` : ''}
    <div class="sheet-actions">
      <button class="btn primary" data-action="save-family">${t('saveNumber')}</button>
      <button class="btn" data-action="help">${icon('back')}<span>${t('backToHelp')}</span></button>
    </div>`);
}
function saveFamily() {
  const v = $('#fam-in')?.value || '';
  const num = v.replace(/[^\d+]/g, '');
  if (num.replace(/\D/g, '').length < 10) { openFamily(v, t('badNumber')); $('#fam-in')?.focus(); return; }
  state.family = num; save(); openHelp(t('saved'));
}
document.getElementById('sheet').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'fam-in') { e.preventDefault(); saveFamily(); } });

// Bring a newly opened block to the top of the reading area — just below the sticky card head, never under it.
function scrollUnderHead(el) {
  if (!el) return;
  const hd = view.querySelector('.giri-head');
  const top = document.body.classList.contains('screen-giri') ? 0 : $('#topbar').offsetHeight;
  el.style.scrollMarginTop = `${top + (hd ? hd.offsetHeight : 0) + 8}px`;
  el.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
}

function markHere(id) {
  if (noGps() && !state.hints.manual) { state.hints.manual = 1; save(); } // she knows the button now
  arrive(id, true);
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
  if (sinceLast < (window.__tapGuardMs ?? 450) && uiGen !== uiGenAtAction) return;
  const armMs = window.__armMs ?? (window.__tapGuardMs === 0 ? 0 : 800);
  if (el.matches('.actionbar .btn.primary') && now - primaryChangedAt < armMs) {
    primaryChangedAt = Math.max(primaryChangedAt, now - armMs + 700); // a burst stays blocked; a calm tap 0.7 s later works
    return;
  }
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
    case 'go-darshan': ui = { more: false, story: false }; go(`#/darshan/${state.darshanDone || state.darshanSeen ? 0 : state.darshanStep}`); break;
    case 'darshan-again': ui = { more: false, story: false }; go('#/darshan/0'); break;
    // End of the preview: remember it was seen and go home. Nothing is marked done here.
    case 'darshan-ready': state.darshanSeen = true; save(); tts.stop(); go('#/'); break;
    // Pressed on the home screen after the real darshan; the day then moves on to the pradakshina.
    case 'darshan-done':
      if (!state.darshanDone) { state.darshanDone = true; state.darshanSeen = true; state.darshanStep = DN + 1; save(); }
      tts.stop(); ui = { more: false, story: false }; go('#/');
      break;
    case 'darshan-step': ui = { more: false, story: false }; tts.stop(); go(`#/darshan/${el.dataset.n}`); window.scrollTo(0, 0); break;
    case 'go-giri': ui = { more: false, story: false }; go('#/giri'); break;
    case 'speak': doSpeak(el.dataset.speak, el); break;
    case 'more':
      ui.more = !ui.more; ui.story = false; tts.stop();
      document.body.classList.toggle('sheet-more', ui.more && route().name === 'giri');
      route().name === 'giri' ? renderCard() : render();
      map?.invalidateSize(false);
      if (ui.more) requestAnimationFrame(() => scrollUnderHead($('.l1')));
      break;
    case 'story':
      ui.story = true; route().name === 'giri' ? renderCard() : render();
      requestAnimationFrame(() => scrollUnderHead($('.l2')));
      break;
    case 'focus': setFocus(el.dataset.id, el.dataset.mode || (el.dataset.id === nextTarget() ? 'onway' : 'preview')); break;
    case 'giri-here': {
      const id = el.dataset.id, s = byId[id];
      if (giri.mode === 'reached' && giri.focus === id) break; // already here
      const fx = giri.lastFix;
      if (s && fx && fx.accuracy < 100 && Date.now() - fx.t < 60000) {
        const d = distanceM(fx.here, [s.lat, s.lng]);
        if (d > Math.max(150, (s.radius || 90) + fx.accuracy + 40)) {
          openConfirm(t('farConfirm', { d: distanceInfo(id)?.txt || `${t('about')} ${formatDistance(d, getLang())}`, place: L2(s.name) }),
            { action: 'giri-here-yes', id, label: t('farYes') }, { action: 'close-sheet', label: t('farNo') });
          break;
        }
      }
      markHere(id); break;
    }
    case 'giri-here-yes': closeSheet(); markHere(el.dataset.id); break;
    case 'giri-done': {
      const id = el.dataset.id;
      if (giri.mode !== 'reached' || giri.focus !== id) break;
      if (!state.visited[id]) { state.visited[id] = Date.now(); save(); }
      if (tracker) tracker.current = id; // don't re-trigger while still standing here
      setFocus(nextTarget(), 'onway');
      paintDone();
      break;
    }
    case 'giri-continue': setFocus(nextTarget(), 'onway'); break;
    case 'giri-finish': state.giriDone = true; save(); giri.mode = 'done'; giri.focus = 'temple'; chime(); renderGiriDone(); break;
    case 'undo': delete state.visited[el.dataset.id]; save(); setFocus(el.dataset.id, 'onway'); paintDone(); break;
    case 'recenter':
      following = true;
      if (giri.lastFix) map.setView(giri.lastFix.here, Math.max(map.getZoom(), 16));
      else if (state.gps !== 'on') openLocAsk();
      else if (layers.route) map.fitBounds(layers.route.getBounds(), { padding: [24, 24] });
      break;
    case 'gps-yes': state.hints.locAsked = 1; save(); closeSheet(); startGps(); break;
    case 'gps-no': state.hints.locAsked = 1; state.gps = 'off'; save(); giri.gpsState = 'off'; closeSheet(); renderCardSoft(); fitLoop(); break;
    case 'scale': state.scale = (state.scale + 1) % 3; save(); applyScale(); fit(); openHelp(); setTimeout(() => map?.invalidateSize(), 100); break;
    case 'set-family': openFamily(); break;
    case 'save-family': saveFamily(); break;
    case 'reset':
      openConfirm(t('resetConfirm'), { action: 'reset-yes', label: t('resetYes') }, { action: 'help', label: t('resetNo') });
      break;
    case 'reset-yes': {
      const keep = { lang: state.lang, family: state.family, scale: state.scale, gps: state.gps, tilesDone: state.tilesDone };
      Object.assign(state, DEFAULTS, keep, { visited: {}, hints: { locAsked: 1 } }); save();
      giri = { focus: null, mode: 'onway', lastFix: giri.lastFix, gpsState: giri.gpsState };
      ui = { more: false, story: false };
      closeSheet(true);
      history.replaceState(null, '', location.pathname + location.search + '#/');
      render(); updateMarkers(); paintDone();
      break;
    }
  }
});

/* ============================== Boot =============================== */
if (!RESETTING) { applyScale(); render(); }
if (!RESETTING && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
