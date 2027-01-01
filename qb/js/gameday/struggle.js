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
const ease = (x) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

// The head of the man the camera sits in, down after a hit from the side
// (most sacks now). Nobody sees it but him. Left as it fell, a view that
// follows it is drawn round past a quarter turn, where it takes the head
// for one tipped over the top, or has too far to come back downfield in
// the half second he takes to sit up. So while he lies, between one second
// after the whistle and when he may first get up (3.5 s), it comes slowly
// round: on his front to within `HELD` radians of downfield, turning about
// the upright through his neck; on his back forward from the sky to `TIP`
// and all the way downfield, so that a view left where the fall took it
// follows it back. The fall itself is left alone. `held` is kept between
// frames; `u` is seconds since the whistle.
const HELD = 0.6, TIP = 0.45;
export function holdHead(J, held, u, back, len) {
  const f = J.headFwd, t = J.headUp;
  // (On his back, the way his body faces, as aimHead in captured.js has it.)
  const yaw = back ? Math.atan2(J.right[0] + J.hipRight[0], -(J.right[1] + J.hipRight[1])) : Math.atan2(f[1], f[0]);
  // (Followed on round, so that it never swaps sides behind him.)
  const was = held.off === undefined ? 0 : held.off;
  held.off = was + off(yaw - UP, was);
  const k = ease((u - 1) / 2.3);
  if (k === 0) return J;
  if (back) {
    const tip0 = Math.atan2(f[2], f[0] * Math.cos(yaw) + f[1] * Math.sin(yaw));
    const to = yaw - off(held.off, 0) * k, tip = tip0 + (Math.min(tip0, TIP) - tip0) * k;
    const cy = Math.cos(to), sy = Math.sin(to), ct = Math.cos(tip), st = Math.sin(tip);
    // (From exactly how it lay.)
    const q = 1 - ease((u - 1) / 0.9), w = 1 - q;
    J.headFwd = unit3(cy * ct * w + f[0] * q, sy * ct * w + f[1] * q, st * w + f[2] * q);
    J.headUp = square3(-st * cy * w + t[0] * q, -st * sy * w + t[1] * q, ct * w + t[2] * q, J.headFwd);
  } else {
    const far = Math.abs(held.off), soft = HELD / 2;
    const kept = far <= soft ? far : soft + soft * Math.tanh((far - soft) / soft);
    const by = -Math.sign(held.off) * (far - kept) * k;
    if (by === 0) return J;
    const c = Math.cos(by), s = Math.sin(by);
    J.headFwd = [f[0] * c - f[1] * s, f[0] * s + f[1] * c, f[2]];
    J.headUp = [t[0] * c - t[1] * s, t[0] * s + t[1] * c, t[2]];
  }
  J.head = [J.neck[0] + J.headUp[0] * len, J.neck[1] + J.headUp[1] * len, J.neck[2] + J.headUp[2] * len];
  return J;
}
