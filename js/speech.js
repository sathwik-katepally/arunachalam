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

function pickVoice(lang) {
  if (!voices.length) loadVoices();
  const prefix = lang.toLowerCase();
  const tag = LANG_TAG[lang].toLowerCase();
  const exact = voices.filter(v => v.lang && v.lang.toLowerCase().replace('_', '-') === tag);
  const loose = voices.filter(v => v.lang && v.lang.toLowerCase().startsWith(prefix));
  const pool = exact.length ? exact : loose;
  if (!pool.length && lang === 'en') {
    return voices.find(v => /^en/i.test(v.lang)) || null;
  }
  // Prefer Google / local voices (usually the better-sounding ones on Android).
  return pool.find(v => /google/i.test(v.name)) || pool.find(v => v.localService) || pool[0] || null;
}

export function hasVoice(lang) {
  return !!pickVoice(lang);
}

export function isSupported() {
  return !!synth;
}

// Split long text into sentence-sized chunks: Android Chrome cuts off long utterances.
function chunk(text) {
  const parts = text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?।॥])\s+/)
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
 * Speak text. Returns 'ok' | 'novoice' | 'unsupported'.
 * Toggles: tapping the same button again stops speech.
 */
export function speak(text, lang, btn) {
  if (!synth) return 'unsupported';
  if (currentBtn && currentBtn === btn && (synth.speaking || synth.pending)) {
    stop();
    return 'ok';
  }
  stop();
  const voice = pickVoice(lang);
  // Even without a listed voice, Android may still speak if the engine has the language.
  const parts = chunk(text);
  currentBtn = btn || null;
  setBtnState(currentBtn, true);
  parts.forEach((p, i) => {
    const u = new SpeechSynthesisUtterance(p);
    u.lang = LANG_TAG[lang];
    if (voice) u.voice = voice;
    u.rate = lang === 'en' ? 0.92 : 0.88;
    u.pitch = 1;
    if (i === parts.length - 1) {
      u.onend = () => { if (currentBtn === btn) stop(); };
    }
    u.onerror = () => { if (currentBtn === btn) stop(); };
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
