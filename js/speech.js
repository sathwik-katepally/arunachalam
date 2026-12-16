// Tap-to-listen using the phone's built-in voice (Web Speech API).
// Telugu (te-IN) is preferred; falls back gracefully when a voice is missing.

const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
let voices = [];
let currentBtn = null;
let keepAlive = null;

function loadVoices() {
  if (!synth) return [];
  voices = synth.getVoices() || [];
  return voices;
}
if (synth) {
  loadVoices();
  synth.addEventListener?.('voiceschanged', loadVoices);
}

const LANG_TAG = { te: 'te-IN', en: 'en-IN', ta: 'ta-IN' };

// Where the phone offers several voices, prefer a natural-sounding, calm female one.
const NATURAL = /natural|neural|online|network|enhanced|premium|wavenet/i;
const FEMALE = /female|woman|shruti|lekha|swara|sweta|kalpana|veena|geeta|heera|kajal|neerja|aditi|raveena|priya|pallavi|swati/i;
const MALE = /\bmale\b|mohan|ravi|hemant|prabhat|madhur|rishi|kumar/i;
function score(v) {
  let s = 0;
  if (NATURAL.test(v.name)) s += navigator.onLine === false ? -2 : 4; // network voices need signal
  if (FEMALE.test(v.name)) s += 2;
  if (MALE.test(v.name)) s -= 2;
  if (/google|microsoft/i.test(v.name)) s += 1;
  if (navigator.onLine === false && v.localService) s += 3;
  return s;
}
function pickVoice(lang) {
  if (!voices.length) loadVoices();
  const prefix = lang.toLowerCase();
  const tag = LANG_TAG[lang].toLowerCase();
  const exact = voices.filter(v => v.lang && v.lang.toLowerCase().replace('_', '-') === tag);
  const loose = voices.filter(v => v.lang && v.lang.toLowerCase().startsWith(prefix));
  let pool = exact.length ? exact : loose;
  if (!pool.length && lang === 'en') pool = voices.filter(v => /^en/i.test(v.lang));
  if (!pool.length) return null;
  return [...pool].sort((a, b) => score(b) - score(a))[0];
}

// Text as it should be heard: no emoji or symbols for the voice to stumble on,
// separators and brackets become short pauses, abbreviations are read in full.
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu;
export function forSpeech(text, lang) {
  return String(text)
    .replace(EMOJI, ' ')
    .replace(/[→←▾▴✓✔]/g, ' ')
    .replace(/(\d)\s*[–—-]\s*(\d)/g, lang === 'te' ? '$1 నుంచి $2' : '$1 to $2')
    .replace(/\s*[·•|—–]\s*/g, ', ')
    .replace(/[()]/g, ', ')
    .replace(/["“”«»]/g, ', ')
    .replace(/కి\.మీ\./g, 'కిలోమీటర్లు')
    .replace(/\bkm\b/g, 'kilometres')
    .replace(/\bft\b/g, 'feet')
    .replace(/\s+,/g, ',')
    .replace(/,\s*(?=[,.!?:])/g, '')
    .replace(/([.!?:])\s*,/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/^[\s,]+|[\s,]+$/g, '');
}

export function hasVoice(lang) {
  return !!pickVoice(lang);
}

export function isSupported() {
  return !!synth;
}

// Split into sentence-sized chunks (Android Chrome cuts off long utterances); each chunk
// boundary also gives the voice a natural breath between sentences and paragraphs.
function chunk(text) {
  const parts = text
    .split(/\n+|(?<=[.!?।॥:])\s+/)
    .flatMap(s => (s.length > 180 ? s.split(/(?<=[,;:])\s+/) : [s]))
    .map(s => s.trim())
    .filter(Boolean);
  return parts.length ? parts : [text];
}

function setBtnState(btn, playing) {
  if (!btn) return;
  btn.classList.toggle('playing', playing);
  btn.setAttribute('aria-pressed', playing ? 'true' : 'false');
}

export function stop() {
  if (!synth) return;
  synth.cancel();
  clearInterval(keepAlive);
  setBtnState(currentBtn, false);
  currentBtn = null;
}

/**
 * Speak text. Returns 'ok' | 'novoice' | 'unsupported'. onStart fires when sound really begins,
 * onFail when the phone refuses before saying anything.
 * Toggles: tapping the same button again stops speech.
 */
export function speak(text, lang, btn, { onStart, onFail } = {}) {
  if (!synth) return 'unsupported';
  if (currentBtn && currentBtn === btn && (synth.speaking || synth.pending)) {
    stop();
    return 'ok';
  }
  stop();
  const voice = pickVoice(lang);
  // Even without a listed voice, Android may still speak if the engine has the language.
  const parts = chunk(forSpeech(text, lang));
  let started = false;
  currentBtn = btn || null;
  setBtnState(currentBtn, true);
  parts.forEach((p, i) => {
    const u = new SpeechSynthesisUtterance(p);
    u.lang = LANG_TAG[lang];
    if (voice) u.voice = voice;
    // Normal pace: slowed-down phone voices sound more robotic, not clearer.
    u.rate = 0.95;
    u.pitch = 1;
    if (i === 0) u.onstart = () => { started = true; onStart?.(); };
    if (i === parts.length - 1) {
      u.onend = () => { if (currentBtn === btn) stop(); };
    }
    u.onerror = e => { if (!started && e.error !== 'interrupted' && e.error !== 'canceled') onFail?.(); if (currentBtn === btn) stop(); };
    synth.speak(u);
  });
  // Chrome desktop pauses long queues after ~15s; nudge it.
  clearInterval(keepAlive);
  keepAlive = setInterval(() => {
    if (!synth.speaking) { clearInterval(keepAlive); return; }
    if (!/android/i.test(navigator.userAgent)) { synth.pause(); synth.resume(); }
  }, 10000);
  return voice ? 'ok' : 'novoice';
}
