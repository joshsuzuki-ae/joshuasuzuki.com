// The blend that eases the ball carrier into a recorded tackle. blend() in
// skeleton.js takes the shorter way round afresh each frame, so a joint
// that drifts past half a turn between the two poses flips in mid-blend.
// Here each bone keeps the way it began with for the length of the blend.
// While that is still the shorter way the result is blend()'s, bit for bit.
import { NB, blend } from "./skeleton.js";

// Angles between rotations are compared as the cosine of half the angle.
const EVEN = 0.25; // how far past half a turn the turn has become even
// The held way is given up for the short one past this: 240 degrees with
// the whole blend still ahead, 310 degrees with most of it done.
const FAR_EARLY = -0.5, FAR_LATE = -0.9;
const JOLT = 0.75; // an input that turned 83 degrees in one 60th of a second jumped
const GIVE = 0.1; // seconds over which a way given up is worked off
const LAST = NB - 1; // the ball's socket is left to blend()

export function createContactBlend() {
  return {
    on: false, tick: -1, w: 0, out: false, kind: null, role: null, partner: null, clip: null, mask: null,
    a: new Float32Array(NB * 4), b: new Float32Array(NB * 4),
    off: new Float32Array(NB * 4), left: new Float32Array(NB),
  };
}

export function resetContactBlend(m) {
  if (m.heldWay) m.heldWay.on = false;
}

const dot = (A, B, j) => A[j] * B[j] + A[j + 1] * B[j + 1] + A[j + 2] * B[j + 2] + A[j + 3] * B[j + 3];
const put = (O, A, j, s) => { O[j] = s * A[j]; O[j + 1] = s * A[j + 1]; O[j + 2] = s * A[j + 2]; O[j + 3] = s * A[j + 3]; };
const ease = (x) => { const u = x < 0 ? 0 : x > 1 ? 1 : x; return u * u * (3 - 2 * u); };

// The held way round, more than half a turn. It starts as the mix blend()
// makes at half a turn and evens out as the way grows longer.
function longWay(O, A, B, j, d, t) {
  const th = Math.acos(d < -1 ? -1 : d), sn = Math.sin(th);
  const mixed = Math.atan2(t * sn, 1 - t + t * d);
  const at = mixed + (t * th - mixed) * ease(-d / EVEN);
  const u = Math.sin(th - at) / sn, v = Math.sin(at) / sn;
  O[j] = u * A[j] + v * B[j]; O[j + 1] = u * A[j + 1] + v * B[j + 1]; O[j + 2] = u * A[j + 2] + v * B[j + 2]; O[j + 3] = u * A[j + 3] + v * B[j + 3];
}

// Turns O[j] by the share `k` of the offset F[j].
function offset(O, F, j, k) {
  const s = F[j + 3] < 0 ? -k : k;
  let x = F[j] * s, y = F[j + 1] * s, z = F[j + 2] * s, w = 1 - k + F[j + 3] * s;
  const l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
  x *= l; y *= l; z *= l; w *= l;
  const a = O[j], b = O[j + 1], c = O[j + 2], e = O[j + 3];
  O[j] = w * a + x * e + y * c - z * b; O[j + 1] = w * b - x * c + y * e + z * a; O[j + 2] = w * c + x * b - y * a + z * e; O[j + 3] = w * e - x * a - y * b - z * c;
}

// blend(m.pose, m.base, m.other, w, c.mask) for contact `c` on man `m`,
// called before m.owned takes `w`. `F` carries the frame's clock.
export function contactBlend(m, c, w, F) {
  const O = m.pose.q, A = m.base.q, B = m.other.q, mask = c.mask;
  blend(m.pose, m.base, m.other, w, mask);
  if (!c.keepBall || !(w > 0) || w >= 1) { resetContactBlend(m); return m.pose; }
  const W = m.heldWay || (m.heldWay = createContactBlend());
  // Scrubbing pauses the tape and moves it; a long seek is a cut already.
  const tape = F.tape, scrub = F.rewound || (F.frame && F.frame.seek) || (tape && F.shift && (tape.paused || F.shift < 0 || !F.dt));
  const fresh = !W.on || m.cut || scrub || W.tick !== m.tick - 1 || !(m.owned > 0) || m.owned >= 1 ||
    W.kind !== c.kind || W.role !== c.role || W.partner !== c.partner || W.clip !== c.clip || W.mask !== mask || Math.abs(w - W.w) > 0.5;
  if (fresh) W.out = w > 0.5; else if (w !== W.w) W.out = w < W.w;
  W.on = true; W.tick = m.tick; W.w = w; W.kind = c.kind; W.role = c.role; W.partner = c.partner; W.clip = c.clip; W.mask = mask;
  const dt = m.dt > 0 ? m.dt : 1 / 60;
  const jolt = dt > 1 / 50 ? Math.cos(Math.min(1.2, Math.acos(JOLT) * dt * 60)) : JOLT;
  const far = FAR_EARLY + (FAR_LATE - FAR_EARLY) * ease((W.out ? 1 - w : w) / 0.5);
  for (let i = 1; i < LAST; i++) {
    const j = i * 4, t = mask ? w * mask[i] : w;
    const da = fresh ? 1 : dot(A, W.a, j), db = fresh ? 1 : dot(B, W.b, j);
    if (fresh || !(t > 0) || Math.abs(da) < jolt || Math.abs(db) < jolt) {
      put(W.a, A, j, 1); put(W.b, B, j, dot(A, B, j) < 0 ? -1 : 1); W.left[i] = 0;
      continue;
    }
    put(W.a, A, j, da < 0 ? -1 : 1); put(W.b, B, j, db < 0 ? -1 : 1);
    const d = dot(W.a, W.b, j);
    if (d < far) {
      // Too far round to hold. Take the short way and work off the
      // difference over the next few frames.
      const x = O[j], y = O[j + 1], z = O[j + 2], e = O[j + 3];
      longWay(O, W.a, W.b, j, d, t);
      const a = O[j], b = O[j + 1], q = O[j + 2], r = O[j + 3], G = W.off;
      G[j] = a * e - r * x - b * z + q * y; G[j + 1] = b * e - r * y - q * x + a * z;
      G[j + 2] = q * e - r * z - a * y + b * x; G[j + 3] = r * e + a * x + b * y + q * z;
      O[j] = x; O[j + 1] = y; O[j + 2] = z; O[j + 3] = e;
      put(W.b, W.b, j, -1);
      W.left[i] = 1;
    } else if (d < 0) longWay(O, W.a, W.b, j, d, t);
    if (W.left[i] > 0) {
      W.left[i] = Math.max(0, W.left[i] - dt / GIVE);
      // Nothing is left of it by either end of the blend.
      const k = ease(W.left[i]) * Math.min(1, Math.min(t, 1 - t) / 0.15);
      if (k > 0) offset(O, W.off, j, k);
    }
  }
  return m.pose;
}
