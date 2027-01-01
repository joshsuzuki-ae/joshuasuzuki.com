// Where the men in a tackle were when they met, and the way the carrier
// is carried from there. Where tacklers drift round the carrier on the way
// down, their places at the end say little about how they met, so the
// meeting is read back from what was recorded.
import { clamp, wrap, lerp } from "../math.js";
import { framesOf } from "../../layers/takedown/frames.js";

const SLOTS = 7, HZ = 60;
const num = (v) => typeof v === "number" && Number.isFinite(v);

// The recorded steps behind a tape, or those the page handed over.
export function recorded(s, tape) {
  const rec = tape && tape.recording;
  return (rec && rec.state && rec.state.offense === s.offense && rec.frames) || framesOf(s);
}

// (id, t) -> { x, y, vx, vy } from recorded steps, lined up on the step
// where the carrier stood at `R.at`. Null when they don't fit.
export function fromFrames(s, fr, R) {
  if (!fr || !fr.length || !s.offense || !s.defense || !R.at) return null;
  const n = s.offense.length;
  if (!fr[0] || fr[0].length !== (n + s.defense.length) * SLOTS + 5) return null;
  const slot = (id) => {
    let i = s.offense.findIndex((p) => p.id === id);
    if (i < 0) { i = s.defense.findIndex((p) => p.id === id); if (i < 0) return -1; i += n; }
    return i * SLOTS;
  };
  const c = slot(R.carrier);
  if (c < 0) return null;
  const off = (i) => Math.hypot(fr[i][c] - R.at[0], fr[i][c + 1] - R.at[1]);
  let i0 = Math.round(R.t0 * HZ) - 1;
  if (!(i0 >= 0 && i0 < fr.length && off(i0) < 0.02)) {
    // Steps counted from somewhere else: look for the meeting.
    let best = 0.05; i0 = -1;
    for (let i = fr.length - 1; i >= Math.max(0, fr.length - 6 * HZ); i--) { const d = off(i); if (d < best) { best = d; i0 = i; } }
    if (i0 < 0) return null;
  }
  return (id, t) => {
    const j = slot(id), i = i0 + Math.round((t - R.t0) * HZ);
    if (j < 0 || i < 0 || i >= fr.length) return null;
    const f = fr[i];
    return { x: f[j], y: f[j + 1], vx: f[j + 3], vy: f[j + 4] };
  };
}

// The same from the short history the simulation keeps of each man. Each
// entry holds where he was one step before its time.
export function fromTrail(s, R) {
  const c = s.byId[R.carrier], tr = c && c.trail;
  if (!Array.isArray(tr) || tr.length < 2 || !R.at) return null;
  const find = (L, t) => {
    if (!Array.isArray(L)) return null;
    const want = t + 1 / HZ;
    for (let i = L.length - 1; i >= 0; i--) {
      const e = L[i];
      if (Math.abs(e.t - want) < 0.5 / HZ) return e;
      if (e.t < want) break;
    }
    return null;
  };
  const e = find(tr, R.t0);
  if (!e || Math.hypot(e.x - R.at[0], e.y - R.at[1]) > 0.05) return null;
  return (id, t) => find(s.byId[id] && s.byId[id].trail, t);
}

// The way the carrier was headed as `R.angle` was measured from it.
export const headingOf = (R, vx, vy) => (Math.hypot(vx, vy) > 0.8 ? Math.atan2(vy, vx) : (R.up * Math.PI) / 2);

// The offset a man met the carrier at, while the simulation still keeps it.
export function heldOffset(s, id) {
  const H = s.struggle && s.struggle.holds;
  if (!Array.isArray(H)) return null;
  const h = H.find((q) => q && q.id === id);
  return h && num(h.ox) && num(h.oy) ? [h.ox, h.oy] : null;
}

// The way from carrier to tackler as the record alone suggests it.
export function guessBearing(R, at, spot) {
  const up = (R.up * Math.PI) / 2, mx = spot[0] - at[0], my = spot[1] - at[1], L = Math.hypot(mx, my), way = Math.atan2(my, mx);
  if (R.kind === "sack") return L > 0.2 ? way + Math.PI : up + R.guess;
  if (R.kind === "hit" || L < 0.3) return up + R.guess;
  return up + clamp(wrap(way - up) * 1.2, -1.8, 1.8) + R.guess;
}

// The way from `at` to `spot` over `span` seconds, setting off at (vx, vy):
// his momentum dies away and the rest is driven. Returns u (0..1) -> [x, y].
const CHECK = 22; // most yd/s² the first instant takes off him
export function coastPath(at, spot, vx, vy, span) {
  const mx = spot[0] - at[0], my = spot[1] - at[1], L = Math.hypot(mx, my);
  const ux = L > 0.05 ? mx / L : 0, uy = L > 0.05 ? my / L : 0;
  const al = vx * ux + vy * uy, r = al > 0.2 && L > 0.05 ? L / (al * span) : 9;
  let a0 = Math.max(0, al), along;
  if (r <= 0.5) {
    const edge = Math.min(at[1] > 0 ? at[1] : 99, at[1] < 100 ? 100 - at[1] : 99);
    const n = edge < 3 ? Math.min(6, 1 / r - 1) : clamp(Math.min(1 / r - 1, (CHECK * span) / al), 1, 5);
    a0 = Math.min(a0, (L * (n + 1)) / span);
    along = (u) => (span * (1 - (1 - u) ** (n + 1))) / (n + 1);
  } else {
    const h = Math.min(r, 0.78), n = h / (1 - h);
    along = (u) => span * (u - u ** (n + 1) / (n + 1));
  }
  let lx = vx - al * ux, ly = vy - al * uy;
  lx += (al - a0) * ux; ly += (al - a0) * uy;
  const ll = Math.hypot(lx, ly);
  let m = Math.max(1, Math.min(clamp((ll * span) / (al < 0 ? 0.5 : 0.6) - 1, 1.5, al < 0 ? 3 : 6), (CHECK * span) / (ll || 1)));
  // No drifting over a goal line.
  const on = a0 * uy * ly > 0 ? a0 * uy : 0, py = at[1] + ((ly + on) * span) / (m + 1);
  if ((ly > 0 && at[1] < 100 && py > 99.95) || (ly < 0 && at[1] > 0 && py < 0.05)) {
    m = Math.max(m, 6);
    const most = (Math.max(0, (ly > 0 ? 99.95 - at[1] : at[1] - 0.05) - (on ? Math.abs(my) : 0)) * (m + 1)) / span;
    ly = clamp(ly, -most, most);
  }
  const across = (u) => (span * (1 - (1 - u) ** (m + 1))) / (m + 1);
  const rx = mx - a0 * ux * along(1) - lx * across(1), ry = my - a0 * uy * along(1) - ly * across(1);
  const eased = (6 * Math.hypot(rx, ry)) / (span * span) + (m * Math.hypot(lx, ly)) / span > CHECK;
  return (u) => {
    if (u >= 1) return [spot[0], spot[1]];
    const a = along(u) * a0, b = across(u), c = eased ? u * u * u * (10 + u * (6 * u - 15)) : u * u * (3 - 2 * u);
    return [at[0] + ux * a + lx * b + rx * c, at[1] + uy * a + ly * b + ry * c];
  };
}

// Without his speed at contact: carried on a while, then slowing.
export const evenPath = (at, spot) => (u) => { const e = 1 - (1 - u) ** 1.5; return [lerp(at[0], spot[0], e), lerp(at[1], spot[1], e)]; };
