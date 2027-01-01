// One body in a tackle, posed from a handful of controls.
import { upright, finish, SIDES, setLimb, handFrame, BONES } from "../rig.js";
import { setTrunk, moveTrunk, ANKLE } from "../poser.js";
import { SHAPES } from "../body.js";
import { add, sub, mul, madd, mix, norm, cross, dot, len, clamp, sat, lerp, qm, qi, qa, qn, qrot, slerp, reject, qrv, rv, qbetween } from "../math.js";

const Z = [0, 0, 1], X1 = [1, 0, 0], Y1 = [0, 1, 0], Z1 = [0, 0, 1];

// An upright body facing `yaw`, tipped `tilt` radians toward the world
// direction `toward`. Tipped flat toward its facing it lies face down.
export function leaned(yaw, toward, tilt) {
  const q = upright(yaw);
  return tilt ? qm(qa([-Math.sin(toward), Math.cos(toward), 0], tilt), q) : q;
}
// Turned in its own frame: bend forward, lean to its left, twist left.
export function bent(q, pitch = 0, roll = 0, twist = 0) {
  let o = q;
  if (twist) o = qm(o, qa(Y1, twist));
  if (pitch) o = qm(o, qa(X1, pitch));
  if (roll) o = qm(o, qa(Z1, -roll));
  return o;
}
// A vector in a frame's axes (left, up, forward).
export const axes = (q, x, y, z) => qrot(q, [x, y, z]);
export const flatDir = (a, r = 1) => [Math.cos(a) * r, Math.sin(a) * r, 0];

// How the ball sits in the right hand, and that hand on the chest.
const grip = (hand, q, sock) => ({ hand, q: qn(q), socket: { p: sock.slice(0, 3), q: qn(sock.slice(3)) } });
export const TUCK = grip([-0.2863, 0.0401, 0.2674], [-0.3766, 0.3234, 0.7168, 0.4897], [0.02626, -0.10859, 0.06971, -0.3736, -0.1454, 0.8364, -0.3738]);
export const CRADLE = grip([-0.1616, 0.1523, 0.2691], [-0.69, 0.2591, 0.1128, 0.6663], [0.01779, -0.10168, 0.06994, -0.1639, -0.1109, 0.88469, -0.42209]);

// Lowest a trunk may lie: the lift that keeps hips, chest and head above ground.
const LIFT = [0, 0, 0];
export function liftFor(P, give = 0.02) {
  const S = SHAPES[P.build];
  let low = Infinity;
  for (let i = 0; i < 5; i++) {
    const c = S[i], a = P.atTo(LIFT, c.bone, c.a)[2], b = P.atTo(LIFT, c.bone, c.b)[2];
    low = Math.min(low, Math.min(a, b) - c.r * P.k);
  }
  return Math.max(0, -give * P.k - low);
}

// Sets the trunk and keeps it out of the ground.
export function trunk(P, f) {
  setTrunk(P, f);
  if (f.pos[2] < 0.75 * P.k) {
    const up = liftFor(P);
    if (up > 1e-4) { f.pos = [f.pos[0], f.pos[1], f.pos[2] + up]; moveTrunk(P, f); }
  }
  return P;
}

// A point on the trunk's axis, `h` rest units above the hips.
export function spine(P, h) {
  const a = P.at(1, [0, h, 0.02]);
  if (h <= 0.05) return a;
  const b = P.at(4, [0, h - 0.25, 0.06]);
  return h >= 0.25 ? b : mix(a, b, (h - 0.05) / 0.2);
}

// A direction square to `n`, as near `v` as it goes, leaning on `alt`
// where `v` runs along `n`.
export function square(v, n, alt) {
  const lv = len(v) || 1, a = mul(reject(v, n), 1 / lv);
  const b = reject(alt, n), lb = len(b);
  const w = sat(1 - len(a) / 0.7);
  const o = lb > 1e-4 ? madd(a, b, (w * 0.5) / lb) : a;
  if (len(o) > 1e-5) return norm(o);
  return norm(cross(n, Math.abs(n[2]) < 0.9 ? Z : X1));
}

// Each limb's usual reach and bend in its parent frame. The bend is swung
// from there to wherever the limb reaches, so it has nowhere to flip.
const bendOf = (n, b) => { n = norm(n); return { n, b: norm(reject(b, n)) }; };
const BEND = [1, -1].map((sg) => ({
  leg: bendOf([0.05 * sg, -1, 0.15], [0.12 * sg, 0, 1]),
  arm: bendOf([0.55 * sg, -0.35, 0.75], [0.45 * sg, -0.9, -0.5]),
}));

// Eases `n` back inside the cone a limb can reach.
function within(n, n0, lim) {
  const c = dot(n, n0), soft = lim + 0.3;
  if (c >= soft) return n;
  const cc = lim + (soft - lim) * Math.exp((-(soft - c)) / (soft - lim));
  const side = norm(reject(n, n0));
  return norm(add(mul(n0, cc), mul(side, Math.sqrt(Math.max(0, 1 - cc * cc)))));
}
function bendFor(R, q, n, twist) {
  const pv = qrot(qbetween(qrot(q, R.n), n), qrot(q, R.b));
  return twist ? qrot(qa(n, twist), pv) : pv;
}
const LIM = { leg: -0.4, arm: -0.75 };

// While a plan is laid out, each limb's reach is noted here and the limb
// itself is left unset. `kept`: a limb that is set all the same, for
// what is read off it.
let noted = null, kept = null;
export const noteLimbs = (list, keep = null) => { noted = list; kept = keep; };

// The twist that lifts a noted limb's middle joint clear of the turf.
export function clearTwist(N, was) {
  const { n, pv, bz, h, floor } = N;
  const up = reject(Z, n), ul = len(up);
  if (ul < 0.15 || h < 0.02 || bz + pv[2] * h >= floor + 0.04) return 0;
  const u = mul(up, 1 / ul);
  const want = clamp((floor + 0.04 - bz) / (h * ul), -1, 0.95);
  const top = Math.atan2(dot(cross(pv, u), n), dot(pv, u)); // twist that points straight up
  const room = Math.acos(want);
  // The nearer edge of the clear arc, preferring the side already taken.
  let a = top - room, b = top + room;
  const near = (x) => was + Math.atan2(Math.sin(x - was), Math.cos(x - was));
  a = near(a); b = near(b);
  return Math.abs(a - was) + 0.15 * Math.abs(a) < Math.abs(b - was) + 0.15 * Math.abs(b) ? a : b;
}

const softMax = (a, b, z) => { const d = a - b; return d > z ? a : d < -z ? b : b + ((d + z) * (d + z)) / (4 * z); };

// Where an arm's wrist goes from its shoulder, and which way the elbow
// bends, with both kept above the turf, over a run of noted reaches. The
// drawing follows the smoothed result.
export function armTrack(list, pace = 0.14) {
  const out = [];
  let was = null;
  for (const N of list) {
    const { n, r, oz, A, C, k } = N;
    let d = mul(n, r);
    d[2] = Math.max(d[2], 0.07 * k - oz);
    if (was) {
      const step = sub(d, was.d), l = len(step), most = pace * k;
      if (l > most) d = madd(was.d, step, most / l);
      d[2] = Math.max(d[2], 0.07 * k - oz);
    }
    const m = norm(d, n);
    const rr = clamp(len(d), 0.32 * k, A + C - 0.01 * k), x = (A * A - C * C + rr * rr) / (2 * rr), h = Math.sqrt(Math.max(0, A * A - x * x));
    const up = reject(Z, m), ul = len(up);
    const want = h > 1e-3 && ul > 0.2 ? clamp((0.1 * k - (oz + m[2] * x)) / (h * ul), -1, 0.9) : -1;
    const u = want > -1 ? mul(up, 1 / ul) : null;
    let b = norm(reject(N.pv, m), N.pv);
    const p = was ? norm(reject(was.b, m), b) : b;
    if (u && dot(b, u) < want) {
      // Clear on the side the elbow is already on.
      const side = norm(add(reject(p, u), mul(reject(b, u), 0.3)), cross(m, u));
      b = add(mul(u, want), mul(side, Math.sqrt(1 - want * want)));
    }
    if (was) b = turnTo(p, b, m, u);
    out.push((was = { d: mul(m, rr), b, m, u, want }));
  }
  // Looking back from the end, so an elbow sets off early enough to clear.
  for (let i = out.length - 2; i >= 0; i--) {
    const o = out[i], next = norm(reject(out[i + 1].b, o.m), o.b);
    let b = turnTo(next, o.b, o.m, o.u);
    if (o.u && dot(b, o.u) < o.want - 0.2) b = turnTo(next, b, o.m, o.u, 0.15);
    o.b = b;
  }
  return out;
}
function turnTo(p, b, m, u, most = 0.35) {
  let ang = Math.atan2(dot(cross(p, b), m), dot(p, b));
  // Round over the top rather than under.
  if (u && Math.abs(ang) > 1.6 && qrot(qa(m, ang / 2), p)[2] < 0) ang -= Math.sign(ang) * 2 * Math.PI;
  return Math.abs(ang) > most ? qrot(qa(m, clamp(ang, -most, most)), p) : b;
}

// An arm along a laid-out track, `o` into `T`.
function follow(P, L, T, o) {
  const k = P.k, A = L.lu * k, C = L.ll * k, s = P.p[L.a];
  const d = [T[o], T[o + 1], softMax(s[2] + T[o + 2], 0.06 * k, 0.03 * k) - s[2]];
  const n = norm(d, Z), max = A + C - 1e-4;
  const r = clamp(len(d), 0.2 * k, max);
  const x = (A * A - C * C + r * r) / (2 * r), h = Math.sqrt(Math.max(0, A * A - x * x));
  const pv = norm(reject([T[o + 3], T[o + 4], T[o + 5]], n), norm(cross(n, Math.abs(n[2]) < 0.9 ? Z : X1)));
  setLimb(P, L, madd(madd(s, n, x), pv, h), madd(s, n, r), cross(pv, n));
}

// Two-bone reach. Whatever of the middle joint would still go under
// `floor` is taken up by straightening the limb.
function reach(P, L, kind, S, q, at, twist, floor, soft, least) {
  const k = P.k, A = L.lu * k, C = L.ll * k, o = P.p[L.a], R = BEND[S.i][kind];
  const n0 = qrot(q, R.n);
  const d = sub(at, o), r0 = len(d);
  const n = within(r0 > 1e-6 ? mul(d, 1 / r0) : n0, n0, LIM[kind]);
  const max = A + C - 1e-4, z = soft * k;
  let r = r0;
  if (r > max - z) r = max - z + z * (1 - Math.exp(-(r - (max - z)) / z));
  const lo = Math.abs(A - C) + least * k, zl = 0.08 * k;
  if (r < lo + zl) r = lo + zl - zl * (1 - Math.exp(-(lo + zl - r) / zl));
  r = Math.min(r, max);
  let x = (A * A - C * C + r * r) / (2 * r), h = Math.sqrt(Math.max(0, A * A - x * x));
  const pv = bendFor(R, q, n, twist);
  if (noted) noted.push({ n, pv, bz: o[2] + n[2] * x, h, floor, r, oz: o[2], A, C, k, slot: (kind === "leg" ? 0 : 2) + S.i });
  else if (pv[2] < -0.05 && o[2] + n[2] * x + pv[2] * h < floor) {
    const bz = o[2] + n[2] * x, h2 = lerp(h, Math.max(0.4 * h, (floor - bz) / pv[2]), sat((-pv[2] - 0.05) / 0.3));
    if (h2 < h) {
      const r2 = Math.min(max, Math.sqrt(A * A - h2 * h2) + Math.sqrt(C * C - h2 * h2));
      if (r2 > r) { r = r2; x = (A * A - C * C + r * r) / (2 * r); h = Math.sqrt(Math.max(0, A * A - x * x)); }
    }
  }
  if (noted && L !== kept) return;
  setLimb(P, L, madd(madd(o, n, x), pv, h), madd(o, n, r), cross(pv, n));
}

const above = (p, z, s = 0.03) => [p[0], p[1], softMax(p[2], z, s)];

// A leg. `at` is where the ankle stands with the foot flat; `pitch` lifts
// the heel about the toes. `free` 0..1 takes the foot from flat on the
// ground to hanging off the shin. `twist` turns the knee about the leg.
export function leg(P, S, at, twist, yaw, pitch, free, point = 0.5) {
  const k = P.k, toeAt = BONES[S.ball].at;
  at = above(at, lerp(ANKLE, 0.09, free) * k, 0.01);
  let g = null;
  if (free < 1 && (pitch || !noted)) {
    const flatQ = upright(yaw);
    g = pitch ? qm(flatQ, qa(X1, pitch)) : flatQ;
    if (pitch) at = madd(at, sub(qrot(flatQ, toeAt), qrot(g, toeAt)), k * (1 - sat(free)));
  }
  reach(P, S.leg, "leg", S, P.q[1], at, twist, 0.05 * k, 0.03, 0.42);
  if (noted) return;
  const hang = qm(P.q[S.leg.b], qa(X1, point));
  let q = hang;
  if (g) {
    const r = rv(qm(qi(P.q[S.leg.b]), g)), l = len(r);
    // Past what an ankle allows the foot goes with the shin.
    const keep = 1 - sat((l - 1.5) / 1.0);
    q = keep <= 0 ? hang : slerp(hang, g, (1 - sat(free)) * keep);
  }
  // Toes stay out of the turf.
  const toe = mul(qrot(q, toeAt), k), tl = len(toe), low = P.p[S.foot][2] + toe[2];
  if (low < 0.045 * k) {
    const dz = clamp((softMax(low, 0.03 * k, 0.015 * k) - P.p[S.foot][2]) / tl, -1, 1);
    const td = mul(toe, 1 / tl);
    const side = add([td[0], td[1], 0], mul(qrot(q, Y1), 0.3));
    const fl = norm([side[0], side[1], 0], X1), hz = Math.sqrt(1 - dz * dz);
    const want = [fl[0] * hz, fl[1] * hz, dz];
    q = qm(qbetween(td, want), q);
  }
  P.q[S.foot] = q;
  P.place(S.ball);
  P.q[S.ball] = pitch > 0 && free < 1 ? qm(q, qa(X1, -pitch * 0.8 * (1 - free))) : q;
}

// An arm reaching its palm to `h.at`, fingers along `h.f`, palm facing `h.n`.
export function arm(P, S, h) {
  const k = P.k;
  if (h.track) follow(P, S.arm, h.track, S.i * 6);
  else aim(P, S, h);
  if (!noted) hand(P, S, h, k);
}

function aim(P, S, h) {
  const k = P.k, ch = P.q[4], sh = P.p[S.arm.a], R = BEND[S.i].arm;
  // Hands keep to the front and outside of the shoulder.
  const v = qrot(qi(ch), mul(sub(h.at, sh), 1 / k));
  v[0] = S.sg * softMax(v[0] * S.sg, -0.3, 0.1);
  v[2] = softMax(v[2], 0.06 - 0.5 * Math.max(0, v[0] * S.sg), 0.1);
  let g = mul(qrot(ch, v), k);
  g[2] = softMax(sh[2] + g[2], 0.08 * k, 0.04 * k) - sh[2];
  // Too close to the shoulder, the hand is carried out the usual way, or
  // along the turf when the shoulder is down on it.
  const gl = len(g), room = 0.5 * k;
  if (gl < room) {
    const w0 = qrot(ch, R.n), lowS = 1 - sat((sh[2] / k - 0.15) / 0.4);
    const out = qrot(ch, [S.sg, 0.3, 0.3]);
    const way = [lerp(w0[0], out[0], lowS), lerp(w0[1], out[1], lowS), w0[2] * (1 - lowS)];
    const push = ((room - gl) * (room - gl)) / room;
    g = madd(g, way, push * 1.6);
    g[2] = softMax(sh[2] + g[2], 0.08 * k, 0.04 * k) - sh[2];
  }
  const at = add(sh, g);
  const to = norm(g, qrot(ch, R.n));
  const wrist = madd(at, to, -Math.min(0.09 * k, 0.25 * len(g)));
  reach(P, S.arm, "arm", S, ch, wrist, h.twist || 0, 0.04 * k, 0.04, 0.2);
}

function hand(P, S, h, k) {
  const L = norm(sub(P.p[S.hand], P.p[S.arm.b]));
  const base = P.q[S.arm.b];
  let q = base;
  if (h.f || h.n) {
    const fd0 = qrot(base, S.handDir);
    // Fingers bend a little off the forearm; the palm turns part way.
    const fd = h.f ? norm(mix(fd0, h.f, 0.4), fd0) : fd0;
    q = qm(qbetween(fd0, fd), base);
    if (h.n) {
      const o2 = qrot(q, S.palm), w2 = reject(h.n, fd);
      const tw = Math.atan2(dot(cross(o2, w2), fd), dot(o2, w2));
      const g = sat(len(w2) * 1.5);
      // Eased off toward half a turn so the wrist cannot flip.
      const a = Math.sin(tw) * 0.9 * g;
      P.q[S.arm.b] = qm(qa(L, a * 0.5), base);
      q = qm(qa(fd, a), q);
    }
  }
  const tip = qrot(q, BONES[S.fingers].at), tz = P.p[S.hand][2] + tip[2] * k;
  if (tz < 0.05 * k) {
    const tl = len(tip) * k, td = norm(tip), dz = clamp((softMax(tz, 0.03 * k, 0.02 * k) - P.p[S.hand][2]) / tl, -1, 1);
    const side = add([td[0], td[1], 0], [L[0] * 0.3, L[1] * 0.3, 0]);
    const fl = norm(side, X1), hz = Math.sqrt(1 - dz * dz);
    q = qm(qbetween(td, [fl[0] * hz, fl[1] * hz, dz]), q);
  }
  P.q[S.hand] = q;
  P.curl[S.i] = h.curl ?? 0.4;
}

// The ball arm, with the ball `off` from its usual place on the chest.
export function holdBall(P, G, off = null, twist = 0) {
  const S = SIDES[1], q = P.q[4], k = P.k, hq = qm(q, G.q);
  let at = P.at(4, off ? add(G.hand, off) : G.hand);
  const ball = mul(qrot(hq, G.socket.p), k);
  const low = Math.min(at[2] - 0.06 * k, at[2] + ball[2] - 0.12 * k);
  at = [at[0], at[1], at[2] + softMax(-low, 0, 0.03)];
  reach(P, S.arm, "arm", S, q, at, twist, 0.04 * k, 0.03, 0.16);
  P.q[S.hand] = hq;
  P.curl[1] = 0.2;
  P.socket = G.socket;
}

export function done(P) { if (!noted) finish(P); return P; }
