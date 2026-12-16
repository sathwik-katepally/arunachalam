// Live GPS tracking + "you have arrived" detection.

const R = 6371000;
const toRad = d => (d * Math.PI) / 180;

export function distanceM(a, b) {
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function formatDistance(m, lang) {
  if (m < 1000) {
    const v = Math.max(10, Math.round(m / 10) * 10);
    return lang === 'te' ? `${v} మీటర్లు` : `${v} m`;
  }
  const km = (m / 1000).toFixed(1);
  return lang === 'te' ? `${km} కి.మీ.` : `${km} km`;
}

/**
 * Tracker: wraps watchPosition, smooths noisy fixes and reports
 * arrival at / departure from stops with hysteresis.
 */
export class Tracker {
  constructor({ stops, prefer, onPosition, onArrive, onLeave, onError }) {
    this.stops = stops; // [{id, lat, lng, radius}]
    this.prefer = prefer || (() => null); // id of the stop we expect next (tie-break)
    this.onPosition = onPosition;
    this.onArrive = onArrive;
    this.onLeave = onLeave;
    this.onError = onError;
    this.watchId = null;
    this.current = null; // id of the stop we are "at"
    this.candidate = null;
    this.last = null;
    this.lastGood = null;
    this.rejects = 0;
  }

  get active() { return this.watchId !== null; }

  start() {
    if (!('geolocation' in navigator)) { this.onError?.({ code: 'unsupported' }); return; }
    if (this.active) return;
    this.watchId = navigator.geolocation.watchPosition(
      pos => this._handle(pos),
      err => this.onError?.(err),
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 }
    );
  }

  stop() {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
  }

  _handle(pos) {
    const { latitude, longitude, accuracy } = pos.coords;
    const here = [latitude, longitude];
    const t = pos.timestamp || Date.now();

    // A vague fix (≥100 m) while a good one is fresh adds nothing but jitter: ignore it.
    if (accuracy >= 100 && this.lastGood && t - this.lastGood.t < 30000) return;
    // Drop impossible jumps (> ~120 km/h beyond the fixes' own error), but never get stuck:
    // after 3 rejections in a row, trust the new position.
    if (this.lastGood && accuracy < 100) {
      const dt = Math.max(1, (t - this.lastGood.t) / 1000);
      const allowed = 33 * dt + accuracy + this.lastGood.accuracy;
      if (distanceM(this.lastGood.here, here) > allowed && this.rejects < 3) {
        this.rejects++;
        return;
      }
    }
    this.rejects = 0;
    this.last = { here, accuracy, t };
    if (accuracy < 100) this.lastGood = this.last;
    this.onPosition?.(this.last);

    // Leaving the stop we were at (generous margin so noise doesn't flap).
    if (this.current) {
      const cur = this.stops.find(s => s.id === this.current);
      const dCur = distanceM(here, [cur.lat, cur.lng]);
      if (dCur > Math.max(2 * cur.radius, cur.radius + 60) && accuracy <= 100) {
        const left = this.current;
        this.current = null;
        this.candidate = null;
        this.onLeave?.(left);
      }
    }

    // Arrival: decent fix, inside a stop's radius, confirmed by 2 fixes (or 1 very precise one).
    if (accuracy > 75) return;
    const inside = [];
    for (const s of this.stops) {
      const d = distanceM(here, [s.lat, s.lng]);
      if (d <= s.radius) inside.push({ s, d, r: d / s.radius });
    }
    if (!inside.length) { this.candidate = null; return; }
    const pref = this.prefer();
    inside.sort((a, b) => a.r - b.r);
    const pick = inside.find(c => c.s.id === pref) || inside[0];
    // Sticky: while still inside the stop we are at, only the stop we are heading to can take over.
    if (this.current && pick.s.id !== pref && inside.some(c => c.s.id === this.current)) { this.candidate = null; return; }
    if (pick.s.id === this.current) { this.candidate = null; return; }
    // One very precise fix is enough only for the stop we are heading to; anything else needs 2.
    if (this.candidate === pick.s.id || (accuracy <= 20 && pick.s.id === pref)) {
      if (this.current && this.current !== pick.s.id) this.onLeave?.(this.current);
      this.current = pick.s.id;
      this.candidate = null;
      this.onArrive?.(pick.s.id, pick.d);
    } else {
      this.candidate = pick.s.id;
    }
  }
}
