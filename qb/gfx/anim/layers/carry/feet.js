// Footwork laid out for a carrier's moves. Plants hold their spot on the
// ground; between them the feet swing. Everything is worked out from the
// time into the move, so a scrub lands mid-stride.
import { clamp, lerp, smooth, wrap } from "../../locomotion/math.js";
import { pathAt } from "./path.js";
import { spinAt } from "./moves.js";

const foot = () => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, down: 0, toe: 0 });
const plant = () => ({ t0: 0, t1: 0, fwd: 0, lat: 0, yaw: 0, x: 0, y: 0, set: false });

export const createSteps = () => ({
  on: false, t0: 0, tIn: 0, tOut: 0, end: 0, rate: 1, k: 1, z: 1, side: 1, h0: 0, h1: 0, v: 5, kind: "",
  path: null, ox: 0, oy: 0, rx: 0, ry: 0, now: 0,
  plan: [0, 1].map(() => [plant(), plant(), plant()]), n: [0, 0],
  out: [foot(), foot()], w: 0, lift: 0.2, ease: 0.12, lastLeg: 0, lastT: 0,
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
  o.x = S.rx + A.x - B.x; o.y = S.ry + A.y - B.y;
  return o;
}
const A = { x: 0, y: 0 }, B = { x: 0, y: 0 };
function ahead(S, w, acc) {
  const a = Math.min(w, 0), b = Math.max(w, 0), hm = S.h0 + wrap(S.h1 - S.h0) * 0.6;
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
  const d = Math.hypot(v.x, v.y) * len * 0.148, most = 0.13 * S.z * S.k;
  return len * (d > most ? most / d : 1);
}
const VA = { x: 0, y: 0 }, VB = { x: 0, y: 0 };

function add(S, leg, t0, t1, fwd, lat, yaw) {
  const P = S.plan[leg][S.n[leg]++];
  P.t0 = t0; P.t1 = t1; P.fwd = fwd; P.lat = lat; P.yaw = yaw; P.set = false;
  S.lastLeg = leg; S.lastT = t0;
}

// Lays out the plants of a move. `lead` is how long before the plant the
// feet are taken; `v` world yd/s; `z` rig leg length; `k` world per rig.
export function planSteps(S, kind, side, t0, rate, h0, h1, v, k, z, lead, gain) {
  S.on = true; S.kind = kind; S.side = side; S.t0 = t0; S.rate = rate; S.h0 = h0; S.h1 = h1; S.v = Math.max(v, 1.5); S.k = k; S.z = z;
  S.n[0] = S.n[1] = 0; S.w = 0;
  const out = side > 0 ? 1 : 0, inn = 1 - out, turn = wrap(h1 - h0) * side;
  // Seconds a planted foot can stay down at this speed.
  const rv = (S.v / k) / rate; // rig yd per table second
  const C = clamp((0.8 * z) / rv, 0.1, 0.2), C2 = clamp((0.65 * z) / rv, 0.09, 0.17);
  const wide = lerp(0.38, 0.5, gain) * z;
  S.tIn = -lead; S.lift = 0.2 * z; S.ease = clamp(lead + 0.02, 0.18, 0.26);
  if (kind === "spin") {
    S.lastLeg = out; S.lastT = 0.42;
    S.tOut = 0.55; S.end = 0.85; S.lift = 0.14 * z; S.ease = 0.22;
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
  // A short gather step on the inside foot when there is time for it.
  if (lead >= 0.36) { add(S, inn, -0.2, -0.2 + Math.min(C2, 0.11), 0, 0.14 * z, 0); S.ease = 0.2; }
  add(S, out, 0, C, -0.04 * z, -(juke ? wide * 1.08 : wide), turn * 0.3);
  const t2 = Math.max(C + 0.07, 0.2);
  add(S, inn, t2, t2 + C2, 0.04 * z, (juke ? 0.26 : 0.22) * z * lerp(0.75, 1.1, gain), turn * 0.85);
  S.tOut = t2 + C2 * 0.6; S.end = S.tOut + 0.28;
  return S;
}

// The heading the feet are laid out along at `u`.
function along(S, u) {
  return S.h0 + wrap(S.h1 - S.h0) * smooth(-0.05, 0.4, u);
}

function place(S, P, shift) {
  if (P.set) return P;
  const mid = (P.t0 + P.t1) / 2, h = along(S, mid), c = Math.cos(h), s = Math.sin(h);
  rootAt(S, mid, R);
  const f = P.fwd * S.k, l = (P.lat + shift) * S.side * S.k;
  P.x = R.x + c * f - s * l; P.y = R.y + s * f + c * l;
  if (S.path || S.now >= P.t0) P.set = true;
  return P;
}

// A spin's feet go round with the hips in short quick steps, giving a
// little ground while down so they stay under him at speed.
function spinFeet(S, u, rx, ry, shift) {
  const h = S.h0, c = Math.cos(h), s = Math.sin(h), turn = spinAt(u) * S.side;
  const tc = Math.cos(h + turn), ts = Math.sin(h + turn), k = S.k, z = S.z;
  const reach = clamp(((S.v / k) / S.rate) * 0.035, 0.08, 0.2) * z;
  const out = S.side > 0 ? 1 : 0, l0 = shift * S.side * z;
  for (let i = 0; i < 2; i++) {
    const o = S.out[i], sg = i ? -1 : 1;
    // Each cycle is 0.4 s; the outside foot is mid-stance at 0.1, the inside at 0.3.
    let ph = (u - (i === out ? 0 : 0.1)) / 0.4; ph -= Math.floor(ph);
    const a = 2 * Math.PI * ph, down = Math.cos(a), lift = Math.max(0, -Math.sin(a));
    const f = reach * down * (0.35 + 0.65 * Math.abs(Math.cos(turn))), side = sg * 0.2 * z, fore = 0.04 * z;
    const x = (c * f - s * l0 + tc * fore - ts * side) * k, y = (s * f + c * l0 + ts * fore + tc * side) * k;
    o.x = rx + x; o.y = ry + y;
    o.z = S.lift * lift * lift * (3 - 2 * lift);
    o.yaw = h + turn; o.pitch = 0.45 * lift + 0.3 * smooth(0, 0.8, -down);
    o.down = lift <= 0 ? 1 : 0; o.toe = 0.18 * smooth(0, 0.8, -down) * (1 - lift);
  }
  return S;
}

// Fills S.out for move time `u`. (rx, ry) is the root now. `shiftAt(u)`
// gives the body's sideways shift, in rig yd toward the cut.
export function stepFeet(S, u, rx, ry, shiftAt) {
  S.now = u; S.rx = rx; S.ry = ry;
  if (S.path) { pathAt(S.path, S.t0 + u / S.rate, R); S.ox = rx - R.x; S.oy = ry - R.y; }
  const into = clamp((u - S.tIn) / S.ease, 0, 1);
  S.w = into * into * (3 - 2 * into) * (1 - smooth(S.tOut, S.end, u));
  if (S.kind === "spin") return spinFeet(S, u, rx, ry, shiftAt(u) / S.z);
  for (let i = 0; i < 2; i++) {
    const L = S.plan[i], n = S.n[i], o = S.out[i], sg = (i ? -1 : 1) * S.side; // +1 for the inside foot
    let prev = null, next = null;
    for (let j = 0; j < n; j++) {
      if (u > L[j].t1) prev = L[j]; else { next = L[j]; break; }
    }
    if (next && u >= next.t0) {
      place(S, next, shiftAt(next.t0));
      const q = (u - next.t0) / (next.t1 - next.t0);
      o.x = next.x; o.y = next.y; o.z = 0; o.down = 1; o.yaw = S.h0 + next.yaw * S.side;
      // Heel comes up as he drives off.
      o.pitch = 0.6 * smooth(0.3, 1, q); o.toe = o.pitch * 0.8;
      continue;
    }
    // A swing is carried along with the body. It leaves and meets the
    // ground moving with it.
    let ax, ay, az, ayaw, ap, ta;
    VA.x = VA.y = VB.x = VB.y = 0;
    if (prev) {
      place(S, prev, shiftAt(prev.t0)); rootAt(S, prev.t1, R2);
      ax = prev.x - R2.x; ay = prev.y - R2.y; az = 0; ayaw = S.h0 + prev.yaw * S.side; ap = 0.6; ta = prev.t1;
      under(S, ta, VA);
    } else { ax = ay = 0; az = 0.1 * S.z; ayaw = S.h0; ap = 0.3; ta = S.tIn; }
    let bx, by, bz, byaw, bp, tb;
    if (next) {
      place(S, next, shiftAt(next.t0)); rootAt(S, next.t0, R2);
      bx = next.x - R2.x; by = next.y - R2.y; bz = 0; byaw = S.h0 + next.yaw * S.side; bp = 0; tb = next.t0;
      under(S, tb, VB);
    } else {
      // Recovery: the foot comes through under the hip.
      tb = ta + 0.3;
      const h = along(S, tb), c = Math.cos(h), s = Math.sin(h), l = (sg * 0.1 * S.z + shiftAt(tb)) * S.side * S.k, f = (sg < 0 && S.kind !== "jump" ? 0.05 : 0.2) * S.z * S.k;
      bx = c * f - s * l; by = s * f + c * l; bz = 0.2 * S.z; byaw = h; bp = 0.5;
    }
    if (!prev && next) {
      // The first swing comes straight out of the stride beneath.
      const l = sg * 0.12 * S.z * S.k, f = -0.15 * S.z * S.k, c = Math.cos(S.h0), s = Math.sin(S.h0);
      ax = c * f - s * l * S.side; ay = s * f + c * l * S.side;
      if (tb - ta > 0.3) ta = tb - 0.3;
    }
    const len = Math.max(0.05, tb - ta), q = clamp((u - ta) / len, 0, 1);
    // A long swing holds back under the body before reaching.
    const hold = next && prev ? clamp((len - 0.24) / len, 0, 0.4) : 0, qq = hold ? q * (1 - hold) + hold * q * q : q;
    const e = qq * qq * (3 - 2 * qq), q1 = 1 - q, ka = q * q1 * q1 * tame(VA, len, S), kb = -q * q * q1 * tame(VB, len, S);
    const across = S.kind !== "jump" && sg > 0 && !!next && next.t0 > 0;
    const arc = Math.sin(Math.PI * q);
    let mx = lerp(ax, bx, e), my = lerp(ay, by, e);
    if (across) {
      // The inside foot stays under him through the plant, then reaches.
      const c = Math.cos(S.h0), s = Math.sin(S.h0), la = -ax * s + ay * c, lb = -bx * s + by * c;
      const late = smooth(0.3, 1, q), fa = ax * c + ay * s, fb = bx * c + by * s, ff = lerp(fa, fb, e), ll = lerp(la, lb, late);
      mx = c * ff - s * ll; my = s * ff + c * ll;
    }
    // The plant leg trails behind him a moment after the push.
    const trail = S.kind !== "jump" && sg < 0 && !!prev && !next;
    if (trail) { const d = 0.7 * e + 0.3 * q * q; mx = lerp(ax, bx, d); my = lerp(ay, by, d); }
    o.x = rx + mx + VA.x * ka + VB.x * kb;
    o.y = ry + my + VA.y * ka + VB.y * kb;
    const up = next ? Math.sin(Math.PI * Math.pow(q, 0.8)) : Math.sin(Math.PI * q * 0.75);
    const hop = S.kind === "jump" && !prev;
    o.z = lerp(az, bz, e) + S.lift * (across ? 0.85 : trail ? 0.6 : 1) * up * (0.5 + 0.5 * up) * (prev ? 1 : hop ? 1.3 : 0.6);
    o.yaw = ayaw + wrap(byaw - ayaw) * e;
    o.pitch = lerp(ap, bp, e) + 0.25 * arc;
    o.down = 0; o.toe = prev ? 0.48 * (1 - smooth(0, 0.5, q)) : 0;
  }
  return S;
}
