// Footwork laid out for a carrier's moves. Plants hold their spot on the
// ground; between them the feet swing. Everything is worked out from the
// time into the move, so a scrub lands mid-stride.
import { clamp, lerp, smooth, wrap } from "../../locomotion/math.js";
import { pathAt } from "./path.js";
import { spinBy } from "./moves.js";

const foot = () => ({ x: 0, y: 0, z: 0, yaw: 0, yaw0: 0, pitch: 0, down: 0, toe: 0 });
const plant = () => ({ t0: 0, t1: 0, fwd: 0, lat: 0, yaw: 0, x: 0, y: 0, set: false, off: false, ox: 0, oy: 0, gx: 0, gy: 0 });

export const createSteps = () => ({
  on: false, t0: 0, tIn: 0, tOut: 0, end: 0, rate: 1, k: 1, z: 1, side: 1, h0: 0, h1: 0, v: 5, kind: "",
  path: null, ox: 0, oy: 0, rx: 0, ry: 0, now: 0,
  plan: [0, 1].map(() => [plant(), plant(), plant()]), n: [0, 0],
  out: [foot(), foot()], w: 0, lift: 0.2, ease: 0.12, lastLeg: 0, lastT: 0, back: 0, backAt: 0.3, quick: false, vx: 0, vy: 0, live: false, until: Infinity, arc: 2 * Math.PI, from: 0,
});

const R = { x: 0, y: 0, h: 0, v: 0 }, R2 = { x: 0, y: 0, h: 0, v: 0 };

// Where the root is at move time `u` (table seconds).
function rootAt(S, u, o) {
  if (S.path) {
    pathAt(S.path, S.t0 + u / S.rate, o);
    o.x += S.ox; o.y += S.oy;
    return o;
  }
  // Unrecorded: along the way in before the plant and the way out after.
  ahead(S, u, A); ahead(S, S.now, B);
  let dx = A.x - B.x, dy = A.y - B.y;
  if (S.live) {
    // The next moments go on as he is moving now.
    const d = (u - S.now) / S.rate, k = 0.85 - 0.5 * smooth(0.05, 0.3, Math.abs(d));
    dx = lerp(dx, S.vx * d, k); dy = lerp(dy, S.vy * d, k);
  }
  o.x = S.rx + dx; o.y = S.ry + dy;
  return o;
}
const A = { x: 0, y: 0 }, B = { x: 0, y: 0 };
function ahead(S, w, acc) {
  const a = Math.min(w, 0), b = Math.max(w, 0), hm = S.h0 + wrap(S.h1 - S.h0) * 0.6;
  if (S.back) {
    const c = Math.max(0, b - S.backAt), h2 = S.h1 + S.back, d = b - c;
    acc.x = ((Math.cos(S.h0) * a + Math.cos(hm) * d + Math.cos(h2) * c) * S.v) / S.rate;
    acc.y = ((Math.sin(S.h0) * a + Math.sin(hm) * d + Math.sin(h2) * c) * S.v) / S.rate;
    return;
  }
  acc.x = ((Math.cos(S.h0) * a + Math.cos(hm) * b) * S.v) / S.rate;
  acc.y = ((Math.sin(S.h0) * a + Math.sin(hm) * b) * S.v) / S.rate;
}
// How the ground passes under the root at `u`, per table second.
function under(S, u, o) {
  rootAt(S, u - 0.03, R2); const x = R2.x, y = R2.y;
  rootAt(S, u + 0.03, R2);
  o.x = (x - R2.x) / 0.06; o.y = (y - R2.y) / 0.06;
  return o;
}
// Scales a tangent so a swing overshoots its ends by little.
function tame(v, len, S) {
  const d = Math.hypot(v.x, v.y) * len * 0.148, most = (S.kind === "spin" ? 0.3 : 0.2) * S.z * S.k;
  return len * (d > most ? most / d : 1);
}
const VA = { x: 0, y: 0 }, VB = { x: 0, y: 0 };

function add(S, leg, t0, t1, fwd, lat, yaw) {
  const P = S.plan[leg][S.n[leg]++];
  P.t0 = t0; P.t1 = t1; P.fwd = fwd; P.lat = lat; P.yaw = yaw; P.set = P.off = false;
  S.lastLeg = leg; S.lastT = t0;
}

// Lays out the plants of a move. `lead` is how long before the plant the
// feet are taken; `v` world yd/s; `z` rig leg length; `k` world per rig;
// `tight` 0..1 how close a tackler is on the plant side. `back` radians
// his way comes back from h1 from `backAt` on; `quick` for a sharp turn.
export function planSteps(S, kind, side, t0, rate, h0, h1, v, k, z, lead, gain, tight = 0, back = 0, backAt = 0.3, quick = false) {
  S.back = back; S.backAt = backAt; S.quick = quick; S.live = false; S.until = Infinity; S.arc = 2 * Math.PI; S.from = 0;
  const blind = !S.path;
  S.on = true; S.kind = kind; S.side = side; S.t0 = t0; S.rate = rate; S.h0 = h0; S.h1 = h1; S.v = Math.max(v, 1.5); S.k = k; S.z = z;
  S.n[0] = S.n[1] = 0; S.w = 0;
  const out = side > 0 ? 1 : 0, inn = 1 - out, turn = wrap(h1 - h0) * side;
  // Seconds a planted foot can stay down at this speed.
  const rv = (S.v / k) / rate; // rig yd per table second
  const C = clamp(((blind ? 0.65 : 0.8) * z) / rv, 0.1, blind ? 0.17 : 0.2), C2 = clamp((0.65 * z) / rv, 0.09, 0.17);
  const wide = (kind === "cut" ? lerp(0.24, blind ? 0.42 : 0.5, gain) : lerp(0.38, 0.5, gain)) * z;
  S.tIn = -lead; S.lift = 0.2 * z; S.ease = clamp(lead + 0.02, 0.18, 0.26);
  if (kind === "spin") {
    // Short quick steps round with the hips.
    const c = clamp(((blind ? 0.5 : 0.6) * z) / rv, 0.08, blind ? 0.11 : 0.13), gap = 0.165;
    for (let i = 0; i < 4; i++) {
      const mid = 0.05 + i * gap;
      add(S, i % 2 ? inn : out, mid - c / 2, mid + c / 2, 0.03 * z, (i % 2 ? 0.2 : -0.2) * z, 0);
    }
    S.tOut = 0.05 + 3 * gap + c / 2; S.end = S.tOut + 0.26; S.lift = 0.16 * z; S.ease = clamp(lead + 0.04, 0.18, 0.22);
    return S;
  }
  if (kind === "jump") {
    const c = Math.max(C, 0.12);
    add(S, out, 0, c, 0, -wide, turn * 0.3);
    add(S, inn, 0, 0.1, 0.02 * z, 0.4 * z, turn * 0.5);
    const t2 = c + 0.14;
    add(S, inn, t2, t2 + C2, 0, 0.2 * z, turn);
    S.tOut = t2 + C2 * 0.5; S.end = S.tOut + 0.28; S.lift = 0.16 * z;
    return S;
  }
  const juke = kind === "juke";
  if (juke) {
    // One hard push, then straight back into a running stride.
    const c = clamp((0.6 * z) / rv, 0.1, 0.12), c2 = clamp((0.6 * z) / rv, 0.09, 0.12);
    if (lead >= 0.36) { add(S, inn, -0.2, -0.2 + Math.min(c2, 0.1), 0, 0.14 * z, 0); S.ease = 0.2; }
    // With a tackler at his hip the plant stays nearer under him.
    add(S, out, 0, c, -0.02 * z, -wide * lerp(0.9, 0.7, tight) * (quick ? lerp(1, 0.8, smooth(0.4, 0.9, turn)) : 1), turn * 0.5);
    const t2 = Math.max(c + 0.06, 0.18);
    add(S, inn, t2, t2 + c2, 0.06 * z, 0.16 * z, turn);
    S.tOut = t2 + c2; S.end = S.tOut + 0.24;
    return S;
  }
  // A short gather step on the inside foot when there is time for it.
  if (lead >= 0.36) { add(S, inn, -0.2, -0.2 + Math.min(C2, 0.11), 0, 0.14 * z, 0); S.ease = 0.2; }
  add(S, out, 0, C, -0.04 * z, -wide, turn * 0.3);
  const t2 = Math.max(C + 0.07, 0.2);
  add(S, inn, t2, t2 + C2, 0.04 * z, 0.22 * z * lerp(0.5, 1.1, gain), turn * 0.85);
  S.tOut = t2 + C2 * 0.85; S.end = S.tOut + 0.26;
  return S;
}

// Turns a laid-out spin into one of `arc` radians begun at `from`. A
// long one keeps the feet nearer under him and down for less time.
export function rollSteps(S, arc, from) {
  S.arc = arc; S.from = from;
  const long = smooth(6.3, 9, arc);
  if (long <= 0) return;
  for (let i = 0; i < 2; i++) for (let j = 0; j < S.n[i]; j++) {
    const P = S.plan[i][j], mid = (P.t0 + P.t1) / 2, c = ((P.t1 - P.t0) / 2) * lerp(1, 0.7, long);
    P.t0 = mid - c; P.t1 = mid + c; P.lat *= lerp(1, 0.75, long);
  }
  S.lastT = S.plan[S.lastLeg][S.n[S.lastLeg] - 1].t0;
}

// Keeps the plants of a wide, fast cut shorter and nearer under him.
export function tightSteps(S) {
  for (let i = 0; i < 2; i++) for (let j = 0; j < S.n[i]; j++) {
    const P = S.plan[i][j];
    if (P.t0 < 0) continue;
    P.t1 = P.t0 + (P.t1 - P.t0) * 0.8; P.lat *= 0.8;
  }
}

// The heading the feet are laid out along at `u`.
function along(S, u) {
  if (S.kind === "spin") return S.h0 + spinBy(u, S.arc, S.from) * S.side;
  const h = S.h0 + wrap(S.h1 - S.h0) * (S.kind === "juke" || S.quick ? smooth(-0.05, S.quick ? 0.22 : 0.25, u) : smooth(-0.05, 0.4, u));
  return S.back ? h + S.back * smooth(S.backAt, S.backAt + 0.2, u) : h;
}

// When in a plant the body's shift is read for it.
const shiftT = (S, P) => (S.kind === "juke" ? (P.t0 + P.t1) / 2 : P.t0);

function place(S, P, shift) {
  if (P.set) return P;
  const mid = (P.t0 + P.t1) / 2, h = along(S, mid), c = Math.cos(h), s = Math.sin(h);
  rootAt(S, mid, R);
  const spin = S.kind === "spin", f = P.fwd * S.k, l = (spin ? P.lat : P.lat + shift) * S.side * S.k;
  P.x = R.x + c * f - s * l; P.y = R.y + s * f + c * l;
  if (spin) {
    // Laid out round him, but kept under him along the way he travels.
    const d = shift * S.side * S.k;
    under(S, mid, VB);
    const sp = Math.hypot(VB.x, VB.y) || 1, ux = VB.x / sp, uy = VB.y / sp;
    const on = ((P.x - R.x) * ux + (P.y - R.y) * uy) * 0.7 + 0.08 * S.z * S.k;
    P.x += -Math.sin(S.h0) * d - ux * on; P.y += Math.cos(S.h0) * d - uy * on;
  }
  if (S.path || S.now >= P.t0) P.set = true;
  return P;
}

// Fills S.out for move time `u`. (rx, ry) is the root now. `shiftAt(u)`
// gives the body's sideways shift, in rig yd toward the cut.
export function stepFeet(S, u, rx, ry, shiftAt) {
  S.now = u; S.rx = rx; S.ry = ry;
  if (S.path) { pathAt(S.path, S.t0 + u / S.rate, R); S.ox = rx - R.x; S.oy = ry - R.y; }
  const into = clamp((u - S.tIn) / S.ease, 0, 1);
  S.w = into * into * (3 - 2 * into) * (1 - smooth(S.tOut, S.end, u));
  if (S.until < S.end) S.w *= 1 - smooth(S.until - 0.2, S.until, u);
  const spin = S.kind === "spin";
  for (let i = 0; i < 2; i++) {
    const L = S.plan[i], n = S.n[i], o = S.out[i], sg = (i ? -1 : 1) * S.side; // +1 for the inside foot
    let prev = null, next = null;
    for (let j = 0; j < n; j++) {
      if (u > L[j].t1) prev = L[j]; else { next = L[j]; break; }
    }
    if (next && u >= next.t0) {
      place(S, next, shiftAt(shiftT(S, next)));
      const q = (u - next.t0) / (next.t1 - next.t0);
      o.x = next.x; o.y = next.y; o.z = 0; o.down = 1;
      // In a spin he pivots on the ball of the foot.
      o.yaw = spin ? along(S, u) : S.h0 + next.yaw * S.side;
      o.yaw0 = spin ? along(S, next.t0) : o.yaw;
      // Heel comes up as he drives off.
      o.pitch = spin ? lerp(0.25, 0.6, q) : 0.6 * smooth(0.3, 1, q); o.toe = o.pitch * 0.8;
      continue;
    }
    // A swing is carried along with the body. It leaves and meets the
    // ground moving with it.
    let ax, ay, az, ayaw, ap, ta;
    VA.x = VA.y = VB.x = VB.y = 0;
    if (prev) {
      place(S, prev, shiftAt(shiftT(S, prev)));
      ta = prev.t1;
      if (S.live) {
        // Leaves from where he really was as the foot came up.
        if (!prev.off) {
          rootAt(S, ta, R2); prev.ox = prev.x - R2.x; prev.oy = prev.y - R2.y;
          under(S, ta, VA); prev.gx = VA.x; prev.gy = VA.y; prev.off = true;
        }
        ax = prev.ox; ay = prev.oy; VA.x = prev.gx; VA.y = prev.gy;
      } else { rootAt(S, ta, R2); ax = prev.x - R2.x; ay = prev.y - R2.y; under(S, ta, VA); }
      az = 0; ayaw = S.h0 + prev.yaw * S.side; ap = 0.6;
    } else { ax = ay = 0; az = 0.1 * S.z; ayaw = S.h0; ap = 0.3; ta = S.tIn; }
    let bx, by, bz, byaw, bp, tb;
    if (next) {
      place(S, next, shiftAt(shiftT(S, next))); rootAt(S, next.t0, R2);
      bx = next.x - R2.x; by = next.y - R2.y; bz = 0; byaw = S.h0 + next.yaw * S.side; bp = spin ? 0.25 : 0; tb = next.t0;
      under(S, tb, VB);
    } else {
      // Recovery: the foot comes through under the hip.
      const juke = S.kind === "juke";
      tb = ta + (juke ? (sg < 0 ? 0.28 : 0.3) : 0.3);
      const h = along(S, tb), c = Math.cos(h), s = Math.sin(h), l = (sg * (juke ? 0.07 : 0.1) * S.z + (spin ? 0 : shiftAt(juke ? u : tb))) * S.side * S.k, f = (juke ? (sg < 0 ? 0.3 : 0.1) : sg < 0 && S.kind !== "jump" && !spin ? 0.05 : spin ? 0.08 : 0.2) * S.z * S.k;
      bx = c * f - s * l; by = s * f + c * l; bz = (juke && sg < 0 ? 0.12 : 0.2) * S.z; byaw = h; bp = juke && sg < 0 ? 0.15 : 0.5;
      if (spin) { const d = shiftAt(tb) * S.side * S.k; bx -= Math.sin(S.h0) * d; by += Math.cos(S.h0) * d; }
    }
    let calm = 1;
    if (!prev && next) {
      // The first swing comes straight out of the stride beneath.
      const l = sg * 0.12 * S.z * S.k, f = -0.15 * S.z * S.k, h = S.from ? along(S, ta) : S.h0, c = Math.cos(h), s = Math.sin(h);
      ax = c * f - s * l * S.side; ay = s * f + c * l * S.side;
      if (tb - ta > 0.3) ta = tb - 0.3;
      // Given little time, it comes in low and from nearer the plant.
      calm = smooth(0.06, 0.3, tb - ta);
      if (calm < 1 && S.kind !== "jump") {
        const near = 0.6 * (1 - calm);
        ax = lerp(ax, bx, near); ay = lerp(ay, by, near); az *= lerp(0.5, 1, calm);
      } else calm = 1;
    }
    const len = Math.max(0.05, tb - ta), q = clamp((u - ta) / len, 0, 1);
    // A long swing holds back under the body before reaching.
    const hold = next && prev && !spin ? clamp((len - 0.24) / len, 0, 0.4) : 0, qq = hold ? q * (1 - hold) + hold * q * q : q;
    const e = qq * qq * (3 - 2 * qq), q1 = 1 - q, ka = q * q1 * q1 * tame(VA, len, S), kb = -q * q * q1 * tame(VB, len, S);
    const across = S.kind !== "jump" && !spin && sg > 0 && !!next && next.t0 > 0;
    const arc = Math.sin(Math.PI * q);
    let mx = lerp(ax, bx, e), my = lerp(ay, by, e);
    if (spin) {
      // Carried round the body between plants.
      const h = along(S, u), c = Math.cos(h), s = Math.sin(h), l = sg * 0.2 * S.z * S.k, f = 0.03 * S.z * S.k, d = shiftAt(u) * S.side * S.k;
      const ox = c * f - s * l - Math.sin(S.h0) * d, oy = s * f + c * l + Math.cos(S.h0) * d;
      mx = lerp(mx, ox, 0.6 * arc); my = lerp(my, oy, 0.6 * arc);
    } else if (across) {
      // The inside foot stays under him through the plant, then reaches.
      const c = Math.cos(S.h0), s = Math.sin(S.h0), la = -ax * s + ay * c, lb = -bx * s + by * c;
      const late = smooth(0.3, 1, q), fa = ax * c + ay * s, fb = bx * c + by * s, ff = lerp(fa, fb, e), ll = lerp(la, lb, late);
      mx = c * ff - s * ll; my = s * ff + c * ll;
    }
    // The plant leg trails behind him a moment after the push.
    const trail = S.kind !== "jump" && !spin && sg < 0 && !!prev && !next;
    if (trail && S.kind === "juke") {
      // Out of a juke it comes in under him first, then through.
      const h = along(S, tb), c = Math.cos(h), s = Math.sin(h);
      const ff = lerp(ax * c + ay * s, bx * c + by * s, e), ll = lerp(-ax * s + ay * c, -bx * s + by * c, 1 - (1 - smooth(0, 0.8, q)) ** 2);
      mx = c * ff - s * ll; my = s * ff + c * ll;
    } else if (trail) { const d = 0.7 * e + 0.3 * q * q; mx = lerp(ax, bx, d); my = lerp(ay, by, d); }
    o.x = rx + mx + VA.x * ka + VB.x * kb;
    o.y = ry + my + VA.y * ka + VB.y * kb;
    // Off the turf promptly and down onto it, so a swinging foot never skims.
    const through = trail && S.kind === "juke";
    const up = Math.pow(next || through ? Math.sin(Math.PI * Math.pow(q, 0.85)) : Math.sin(Math.PI * q * 0.75), spin || through ? 0.8 : lerp(1, 0.6, calm));
    const hop = S.kind === "jump" && !prev;
    o.z = lerp(az, bz, next ? e : Math.sqrt(e)) + S.lift * (across ? 0.9 : trail ? (through ? 1.1 : 0.7) : 1) * up * (prev ? 1 : hop ? 1.3 : 0.7 * lerp(0.25, 1, calm));
    o.yaw = spin ? along(S, u) : ayaw + wrap(byaw - ayaw) * e;
    // The heel swings back under the ankle once the foot is off.
    o.yaw0 = !spin ? o.yaw : prev ? o.yaw + wrap(along(S, prev.t0) - o.yaw) * (1 - smooth(0, 0.6, q)) : o.yaw;
    o.pitch = lerp(ap, bp, e) + 0.25 * arc;
    o.down = 0; o.toe = prev ? 0.48 * (1 - smooth(0, 0.5, q)) : spin && next ? 0.2 * smooth(0.6, 1, q) : 0;
  }
  return S;
}
