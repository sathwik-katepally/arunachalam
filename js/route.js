// The Girivalam loop as a polyline: projection and distance along the road.
import { distanceM } from './geo.js';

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
