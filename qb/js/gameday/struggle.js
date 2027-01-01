import { hypot2, unit3, square3 } from "./legacy-math.js";

// The struggle between contact and the whistle (sim/contact.js, s.tackle).
// The simulation carries the man hit and the man on him on together and
// brings both to rest by the whistle, turning the man hit the way he is
// carried. The fall is drawn from the hit itself: how each was going, and
// which way the man hit faced, when they met. All of it is read off the
// finished state, so a replay draws the fall that live play drew.

const UP = Math.PI / 2;

// The tackle on record for this play, once contact is made.
function tackleOf(state) {
  const T = state && state.physics === 2 ? state.tackle : null;
  return T && T.at && T.spot && state.t >= T.t0 - 1e-6 ? T : null;
}

// How a man was going at contact, from the short trail the simulation
// keeps: each entry is how he stood before that step, so the first one
// after `t0` is how he stood when they met.
function metAt(p, t0) {
  const trail = p.trail;
  if (!Array.isArray(trail)) return null;
  let met = null;
  for (let i = trail.length - 1; i >= 0; i--) {
    const q = trail[i];
    if (!q || !Number.isFinite(q.t)) return null;
    if (q.t <= t0 + 1e-6) return met || (q.t > t0 - 1e-6 ? q : null);
    met = q.t < t0 + 0.06 ? q : null;
  }
  return null;
}

// The hit as the simulation recorded it, where it does.
function hitKept(T) {
  const h = T.hit;
  return h && Number.isFinite(h.cvx) && Number.isFinite(h.cvy) && Number.isFinite(h.dvx) && Number.isFinite(h.dvy) && Number.isFinite(h.facing) ? h : null;
}

// Which way a quarterback in the pocket faced when he was hit: his eyes
// (or, scrambling freely, his body) stay as they were.
function pocketFace(state, T) {
  const h = hitKept(T);
  if (h) return h.facing;
  const f = state.free;
  if (f && !f.ride && Number.isFinite(f.face)) return UP + f.face;
  const e = state.qbEyes;
  if (e && Number.isFinite(e.angle)) return e.angle;
  if (e && Number.isFinite(e.x) && Number.isFinite(e.y) && hypot2(e.x - T.at.x, e.y - T.at.y) > 0.5) return Math.atan2(e.y - T.at.y, e.x - T.at.x);
  return UP;
}

// The hit between `c` and `d`: { cvx, cvy, dvx, dvy, facing } as they were
// at contact. Null without a tackle on record for these two.
export function hitOf(state, c, d) {
  const T = tackleOf(state);
  if (!T || T.carrier !== c.id || T.by !== d.id) return null;
  const h = hitKept(T);
  if (h) return { cvx: h.cvx, cvy: h.cvy, dvx: h.dvx, dvy: h.dvy, facing: h.facing };
  const gx = c.x - d.x, gy = c.y - d.y, gap = hypot2(gx, gy);
  const from = gap > 1e-3 ? Math.atan2(gy, gx) : d.facing;
  const fx = Math.cos(from), fy = Math.sin(from);
  const down = c.side === "O" ? UP : -UP;
  // The way he was going when hit (downfield, when he stood).
  const head = Number.isFinite(T.angle) ? from + Math.PI - T.angle : down;
  const sack = T.kind === "sack";
  const cm = metAt(c, T.t0), dm = metAt(d, T.t0);
  let cvx, cvy, dvx, dvy;
  if (cm && dm) {
    [cvx, cvy, dvx, dvy] = [cm.vx || 0, cm.vy || 0, dm.vx || 0, dm.vy || 0];
  } else {
    // (A handed-off run keeps no trail: he was going as fast as the
    // struggle set off, and the tackler came at him at their closing speed.)
    const close = Number.isFinite(T.close) ? T.close : 4;
    const v = sack ? 0 : Math.min(9, (2 * hypot2(T.spot.x - T.at.x, T.spot.y - T.at.y)) / Math.max(0.3, T.t1 - T.t0));
    cvx = Math.cos(head) * v;
    cvy = Math.sin(head) * v;
    dvx = cvx + fx * close;
    dvy = cvy + fy * close;
  }
  return { cvx, cvy, dvx, dvy, facing: sack ? pocketFace(state, T) : head };
}

// Which way a quarterback being sacked faces until the whistle: as he was
// hit, and not the way he is driven. Null for anyone else.
export function struggleFace(state, p) {
  const T = state.tackle;
  if (!T || T.carrier !== p.id || T.kind !== "sack" || state.phase === "dead" || !tackleOf(state)) return null;
  return pocketFace(state, T);
}

const off = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const part = (x) => Math.min(1, Math.max(0, x));
const ease = (x) => {
  const t = part(x);
  return t * t * (3 - 2 * t);
};
const within = (x, most) => Math.max(-most, Math.min(most, x));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// The head of the man the camera sits in, down after a hit from the side
// (most sacks now). Nobody sees it but him. Left as it fell, it has too far
// to come back downfield in the half second he takes to sit up, and a view
// that follows it takes a head more than a quarter turn round for one
// tipped over the top, and spins when that changes. So it is brought round
// while it is tipped past `STEEP`, where a view doesn't turn with it, and
// then comes slowly back toward level, near downfield, before he may first
// get up (3.5 s). On his front it stays down from the landing for that, so
// that no view is led round after it. `u` is seconds since the whistle;
// `lies` is the way his body ends up facing, `len` his neck to his head.
const STEEP = 0.82, REST = 0.48, TURNED = 1.7, SETTLED = 3.4;
// [forward, up, right] of a head `yaw` off downfield and tipped `tip`.
function headAt(yaw, tip) {
  const cy = Math.cos(UP + yaw), sy = Math.sin(UP + yaw), ct = Math.cos(tip), st = Math.sin(tip);
  return [[cy * ct, sy * ct, st], [-st * cy, -st * sy, ct], [sy, -cy, 0]];
}
export function holdHead(J, u, back, lies, len) {
  const from = back ? 1 : 0.2, steep = back ? 1 : 0.5;
  if (u <= from) return J;
  const f = J.headFwd, t = J.headUp;
  // (The way his body faces, as aimHead in captured.js has it. Angles are
  // measured round past it, so that the head never turns the long way or
  // swaps sides.)
  const body = off(lies, UP) + off(Math.atan2(J.right[0] + J.hipRight[0], -(J.right[1] + J.hipRight[1])), lies);
  const yaw0 = back ? body : body + off(Math.atan2(f[1], f[0]), UP + body);
  const tip0 = back ? Math.atan2(f[2], f[0] * Math.cos(UP + body) + f[1] * Math.sin(UP + body)) : Math.atan2(f[2], hypot2(f[0], f[1]));
  // (On his back a view is often left where the fall took it: met partway.)
  const way = back ? 1 : -1;
  const meet = back ? within(yaw0, 0.7) : 0, left = back ? within(meet, 0.3) : 0;
  const on = back ? 1 : ease(Math.abs(yaw0) / 0.6);
  if (on === 0) return J;
  const turn = ease((u - steep) / (TURNED - steep)), settle = part((u - TURNED) / (SETTLED - TURNED));
  const yaw = yaw0 + (meet - yaw0) * turn + (left - meet) * ease((settle - 0.3) / 0.7);
  const deep = way * Math.max(STEEP, way * tip0);
  let tip = tip0 + (deep - tip0) * (back ? 1 : ease((u - from) / (steep - from)));
  tip += (way * STEEP - deep) * turn + way * (REST - STEEP) * settle;
  tip = tip0 + (tip - tip0) * on;
  // From exactly how it lay: what is left over of that fades as it turns.
  const [f0, u0, r0] = headAt(yaw0, tip0);
  const [f1, u1, r1] = headAt(yaw, tip);
  const q = 1 - turn * on;
  const carry = (v, to) => {
    const a = dot(v, f0) * q + to * (1 - q), b = dot(v, u0) * q + (1 - to) * (1 - q), c = dot(v, r0) * q;
    return unit3(f1[0] * a + u1[0] * b + r1[0] * c, f1[1] * a + u1[1] * b + r1[1] * c, f1[2] * a + u1[2] * b + r1[2] * c);
  };
  J.headFwd = carry(f, 1);
  const up = carry(t, 0);
  J.headUp = square3(up[0], up[1], up[2], J.headFwd);
  J.head = [J.neck[0] + J.headUp[0] * len, J.neck[1] + J.headUp[1] * len, J.neck[2] + J.headUp[2] * len];
  return J;
}
