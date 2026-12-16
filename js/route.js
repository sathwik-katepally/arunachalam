// The Girivalam loop as a polyline: projection, distance-along-road,
// and a one-time fetch of the real road shape (validated, cached).
import { distanceM } from './geo.js';

const ROAD_KEY = 'arunGuide.road.v1';
let pts = [];
let cum = [];
let segLen = [];
let LOOP = 0;
let lat0 = 12.24;

export function setRoute(points) {
  pts = points.slice();
  // Drop a duplicated closing point; the loop closes itself.
  if (pts.length > 2 && distanceM(pts[0], pts[pts.length - 1]) < 5) pts.pop();
  lat0 = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  cum = []; segLen = [];
  let acc = 0;
  for (let i = 0; i < pts.length; i++) {
    const d = distanceM(pts[i], pts[(i + 1) % pts.length]);
    cum.push(acc); segLen.push(d); acc += d;
  }
  LOOP = acc;
}
export function getRoute() { return pts; }
export function loopLength() { return LOOP; }

// Local flat projection (fine for a 5 km area).
const K = Math.PI / 180;
function xy(p) { return [p[1] * Math.cos(lat0 * K) * 111320, p[0] * 110540]; }

/** Project a point onto the loop. Returns {along, off, seg, t}. */
export function project(p) {
  if (!pts.length) return null;
  const P = xy(p);
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    const A = xy(pts[i]); const B = xy(pts[(i + 1) % pts.length]);
    const dx = B[0] - A[0], dy = B[1] - A[1];
    const L2 = dx * dx + dy * dy || 1;
    let t = ((P[0] - A[0]) * dx + (P[1] - A[1]) * dy) / L2;
    t = Math.max(0, Math.min(1, t));
    const qx = A[0] + t * dx, qy = A[1] + t * dy;
    const off = Math.hypot(P[0] - qx, P[1] - qy);
    if (!best || off < best.off) best = { off, seg: i, t, along: cum[i] + t * segLen[i] };
  }
  return best;
}

/** Forward (clockwise) distance along the loop from a to b (both "along" values). */
export function forward(a, b) {
  let d = b - a;
  if (d < -30) d += LOOP; // small negatives = same spot, not a full lap
  return Math.max(0, d);
}

/** Points of the loop from the start up to an "along" value (for the covered part). */
export function sliceTo(along) {
  const out = [pts[0]];
  for (let i = 0; i < pts.length; i++) {
    if (cum[i] + segLen[i] <= along) out.push(pts[(i + 1) % pts.length]);
    else {
      const t = (along - cum[i]) / (segLen[i] || 1);
      const A = pts[i], B = pts[(i + 1) % pts.length];
      out.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]);
      break;
    }
  }
  return out;
}

/**
 * Try to load the real road shape (OSRM demo server, once per phone, cached).
 * Accepted only if it is a sensible loop: 11.5–17.5 km and passes within 150 m of every lingam.
 */
export async function loadRoad(waypoints, lingams) {
  try {
    const cached = JSON.parse(localStorage.getItem(ROAD_KEY) || 'null');
    if (cached?.pts?.length > 20) return cached.pts;
  } catch { /* ignore */ }
  if (!navigator.onLine) return null;
  try {
    const coords = waypoints.map(p => `${p[1].toFixed(5)},${p[0].toFixed(5)}`).join(';');
    const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson&continue_straight=false`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    const line = data?.routes?.[0]?.geometry?.coordinates;
    const dist = data?.routes?.[0]?.distance;
    if (!line || line.length < 20 || !(dist > 11500 && dist < 17500)) return null;
    const road = simplify(line.map(c => [c[1], c[0]]), 6);
    // Validate: every lingam must be on (near) this road.
    const saved = { pts, cum, segLen, LOOP, lat0 };
    setRoute(road);
    const ok = lingams.every(s => (project([s.lat, s.lng])?.off ?? 1e9) < 150);
    ({ pts, cum, segLen, LOOP, lat0 } = saved);
    if (!ok) return null;
    try { localStorage.setItem(ROAD_KEY, JSON.stringify({ pts: road, t: Date.now() })); } catch { /* full */ }
    return road;
  } catch {
    return null;
  }
}

// Douglas–Peucker in metres (keeps the line light).
function simplify(points, tol) {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  const lat = points[0][0];
  const X = p => [p[1] * Math.cos(lat * K) * 111320, p[0] * 110540];
  while (stack.length) {
    const [a, b] = stack.pop();
    const A = X(points[a]), B = X(points[b]);
    let maxD = 0, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const P = X(points[i]);
      const dx = B[0] - A[0], dy = B[1] - A[1];
      const L = Math.hypot(dx, dy) || 1;
      const d = Math.abs(dy * P[0] - dx * P[1] + B[0] * A[1] - B[1] * A[0]) / L;
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > tol && idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return points.filter((_, i) => keep[i]);
}
