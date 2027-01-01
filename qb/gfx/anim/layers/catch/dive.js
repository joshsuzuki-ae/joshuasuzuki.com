// Going to the ground after a pass that got away ahead of him. A ball
// just beyond him at a run takes his body after the reach and onto his
// front; one that slips through his hands in stride folds him over and
// down after it. He lies a moment, pushes up
// through hands and knees and stands. Whole-body poses are keyed along
// the dive (+z along it, +x toward the side the ball was on).
import { newPose, makeFK, fkOf, blend, copy, toLocal } from "../../skeleton.js";
import { clamp, lerp, smooth, wrap, damp } from "../../locomotion/math.js";
import { q4, v3, qypr, qframe, qmul, qaxis, qrot, qfromto, qmix, setG, getG, getP, fk1, limb, solved, vnorm, vset, vperp } from "../react/kin.js";
import { deadBall } from "../../../../js/gameday/motion.js";
import { sizeOf } from "./body.js";
import { looseOf, looseAt } from "./drawn.js";
import { screenMan } from "./flight.js";

// Body: y hip height and z hips forward in leg lengths, pitch of the
// trunk, curl of the spine, roll onto the ball's side, twist toward it,
// nod of the head. Feet from the root in leg lengths, x outward. Hands
// from the shoulder in arm lengths, x outward; `down` plants them.
const BODY = ["y", "z", "pitch", "curl", "roll", "twist", "nod"];
const NF = 7, NH = 8, NB = BODY.length, F0 = NB, H0 = NB + 2 * NF, NCH = H0 + 2 * NH;
const foot = (x, y, z, toe = 0, kx = 0.2, ky = 0, kz = 1) => [x, y, z, kx, ky, kz, toe];
const hand = (x, y, z, down = 0, grip = 0.2, ex = 0.6, ey = -0.6, ez = -0.3) => [x, y, z, down, ex, ey, ez, grip];
function key(b, f0, f1, h0, h1) {
  const o = new Float64Array(NCH);
  BODY.forEach((n, i) => (o[i] = b[n] || 0));
  o.set(f0, F0); o.set(f1, F0 + NF); o.set(h0, H0); o.set(h1, H0 + NH);
  return o;
}

// ---- a layout after a ball beyond him
// The near arm at full stretch, the body following it off the back foot.
const REACH = key({ y: 0.9, z: 0.04, pitch: 0.55, curl: 0.05, roll: 0.15, twist: 0.25, nod: -0.45 },
  foot(0.2, 0.2, 0.05, 0.5), foot(0.18, 0.1, -0.55, 0.8),
  hand(0.05, 0.45, 0.88, 0, -0.1), hand(-0.15, 0.15, 0.9, 0, -0.1));
const STRETCH = key({ y: 0.9, z: 0.1, pitch: 0.88, curl: 0.0, roll: 0.25, twist: 0.25, nod: -0.6 },
  foot(0.2, 0.12, -0.25, 0.8, 0.3, -0.2, 1), foot(0.18, 0.3, -0.8, 1.0, 0.2, -0.5, 0.8),
  hand(0.0, 0.4, 0.92, 0, -0.1), hand(-0.25, 0.25, 0.92, 0, -0.1));
const LAID = key({ y: 0.72, z: 0.15, pitch: 1.3, curl: 0.0, roll: 0.3, twist: 0.15, nod: -0.65 },
  foot(0.2, 0.22, -0.55, 1.2, 0.3, -0.8, 0.5), foot(0.18, 0.62, -0.85, 1.3, 0.2, -0.9, 0.4),
  hand(0.0, 0.12, 0.98, 0, -0.1), hand(-0.2, -0.1, 0.96, 0, -0.1));
// Forearms and chest meet the turf, heels kick up.
const HIT = key({ y: 0.3, z: 0.2, pitch: 1.58, curl: -0.14, roll: 0.25, twist: 0.1, nod: -0.65 },
  foot(0.24, 0.55, -0.4, 1.3, 0.4, -0.9, 0.4), foot(0.2, 0.3, -0.7, 1.4, 0.3, -0.9, 0.3),
  hand(0.1, -0.6, 0.75, 1, 0.1, 0.9, 0.1, -0.3), hand(0.05, -0.6, 0.7, 1, 0.1, 0.9, 0.1, -0.3));
const LIE = key({ y: 0.22, z: 0.2, pitch: 1.52, curl: -0.06, roll: 0.3, twist: 0.1, nod: -0.5 },
  foot(0.36, 0.02, -0.45, 1.15, 1, -0.2, 0.6), foot(0.2, 0.03, -0.75, 1.4, 0.4, -0.9, 0.3),
  hand(0.3, -0.6, 0.6, 1, 0.4, 1, 0.3, -0.2), hand(0.25, -0.6, 0.6, 1, 0.4, 0.8, 0.4, -0.4));

// ---- folding over a dropped ball and going down after it
const FOLD = key({ y: 0.82, z: 0.02, pitch: 0.85, curl: 0.3, roll: 0.05, twist: 0.1, nod: -0.2 },
  foot(0.2, 0.16, 0.12, 0.4), foot(0.2, 0.24, -0.5, 0.8),
  hand(-0.15, -0.75, 0.55, 0, 0.1), hand(-0.15, -0.7, 0.6, 0, 0.1));
const FALL = key({ y: 0.56, z: 0.1, pitch: 1.2, curl: 0.15, roll: 0.15, twist: 0.1, nod: -0.5 },
  foot(0.22, 0.12, -0.3, 1.0, 0.3, -0.7, 0.6), foot(0.2, 0.15, -0.65, 1.2, 0.2, -0.8, 0.5),
  hand(0.0, -0.7, 0.7, 0.4, 0.0), hand(-0.05, -0.65, 0.72, 0.4, 0.0));
const SKID = key({ y: 0.32, z: 0.15, pitch: 1.45, curl: 0.0, roll: 0.25, twist: 0.1, nod: -0.6 },
  foot(0.3, 0.0, -0.48, 1.2, 0.7, -0.6, 0.6), foot(0.2, 0.06, -0.7, 1.3, 0.3, -0.9, 0.4),
  hand(0.25, -0.8, 0.6, 1, 0.1, 0.8, 0.2, -0.5), hand(0.2, -0.8, 0.55, 1, 0.1, 0.7, 0.2, -0.6));

// ---- back up
const PRESS = key({ y: 0.3, z: 0.15, pitch: 1.22, curl: -0.2, roll: 0.12, twist: 0, nod: -0.6 },
  foot(0.3, 0.0, -0.45, 1.2, 0.6, -0.7, 0.5), foot(0.22, 0.02, -0.65, 1.3, 0.3, -0.9, 0.4),
  hand(0.2, -0.9, 0.15, 1, 0.05, 0.6, 0.3, -0.8), hand(0.2, -0.9, 0.15, 1, 0.05, 0.6, 0.3, -0.8));
const FOURS = key({ y: 0.54, z: 0.08, pitch: 1.42, curl: 0.05, roll: 0.05, twist: 0, nod: -0.7 },
  foot(0.2, 0.0, -0.42, 1.2, 0.15, -0.8, 0.6), foot(0.2, 0.0, -0.44, 1.2, 0.15, -0.8, 0.6),
  hand(0.12, -0.95, 0.15, 1, 0.05, 0.5, 0.1, -0.9), hand(0.12, -0.95, 0.15, 1, 0.05, 0.5, 0.1, -0.9));
const KNEE = key({ y: 0.56, z: 0.04, pitch: 1.0, curl: 0.2, roll: 0.05, twist: 0.1, nod: -0.55 },
  foot(0.26, 0.0, 0.3, 0, 0.4, 0.5, 1), foot(0.2, 0.02, -0.5, 1.1, 0.15, -0.7, 0.7),
  hand(0.25, -0.75, 0.4, 0, 0.3, 0.6, -0.2, -0.7), hand(0.15, -0.95, 0.3, 0.8, 0.05, 0.5, 0, -0.9));
const CROUCH = key({ y: 0.72, z: 0.0, pitch: 0.7, curl: 0.2, roll: 0, twist: 0.05, nod: -0.45 },
  foot(0.24, 0.0, 0.22, 0, 0.3, 0.2, 1), foot(0.22, 0.04, -0.25, 0.5, 0.2, -0.2, 1),
  hand(0.2, -0.8, 0.1, 0, 0.4), hand(0.15, -0.75, 0.3, 0, 0.4));
const UP = key({ y: 0.98, z: 0.0, pitch: 0.25, curl: 0.1, roll: 0, twist: 0, nod: -0.1 },
  foot(0.2, 0.0, 0.1), foot(0.2, 0.02, -0.12, 0.2),
  hand(0.12, -0.9, 0.05, 0, 0.4), hand(0.1, -0.88, 0.15, 0, 0.4));

// Keys by seconds after the miss.
const RISE = [[1.12, PRESS], [1.32, FOURS], [1.54, KNEE], [1.76, CROUCH], [2.02, UP]];
const SEQ = {
  layout: { keys: [[0.06, REACH], [0.2, STRETCH], [0.4, LAID], [0.58, HIT], [0.84, LIE], [0.94, LIE], ...RISE], into: 0.2 },
  after: { keys: [[0.2, FOLD], [0.4, FALL], [0.58, SKID], [0.8, LIE], [0.94, LIE], ...RISE], into: 0.26 },
};
export const DIVE_END = 2.12;

function along(o, L, t) {
  let i = 0;
  while (i < L.length - 2 && t > L[i + 1][0]) i++;
  const a = L[i], b = L[i + 1], u = clamp((t - a[0]) / (b[0] - a[0]), 0, 1), e = 0.5 * u + 0.5 * u * u * (3 - 2 * u);
  for (let k = 0; k < NCH; k++) o[k] = a[1][k] + (b[1][k] - a[1][k]) * e;
  for (let f = 0; f < 2; f++) {
    const j = F0 + f * NF;
    if (a[1][j + 1] > 0.1 || b[1][j + 1] > 0.1 || a[1][j + 6] > 0.9) continue;
    const d = Math.hypot(b[1][j] - a[1][j], b[1][j + 2] - a[1][j + 2]);
    o[j + 1] += Math.sin(Math.PI * u) * Math.min(0.14, d * 0.4);
  }
  return o;
}

export function createDive() {
  return { on: false, kind: "", w: 0, dir: 0, side: 1, look: 0, out: 0, quit: false, ch: null, pose: null, fk: null };
}
export function resetDive(D) { D.on = false; D.kind = ""; D.w = D.out = D.look = 0; D.quit = false; }

// How the incompletion tail slows a runner (fp/js/incompletion-tail.js).
const slowed = (t) => 3 * Math.min(t, 0.22) + 7.2 * Math.max(0, t - 0.22);
function covered(v0, t) {
  const a = Math.min(t, 0.22), ra = Math.min(a, v0 / 3);
  let d = v0 * ra - 1.5 * ra * ra;
  const v = v0 - 0.66, b = Math.max(0, Math.min(t - 0.22, v / 7.2));
  if (v > 0) d += v * b - 3.6 * b * b;
  return d;
}

// Which fall, if any, a miss calls for. `far` yards from the ball, `v`
// his speed, `ahead` the cosine between his run and the ball, `room`
// yards to the nearest defender. `dice` 0..1 is fixed for the throw.
export function diveFor(why, far, v, ahead, room, dice) {
  if (v < 4.2 || room < 1.2) return "";
  // (A throw off its aim that he has run under gets away as a drop does.)
  const under = why === "off target" && far < 0.6;
  if (!under && (why === "off target" || why === "overthrown" || why === "uncatchable")) {
    if (far < 0.6 || far > 3.4 || ahead < -0.1) return "";
    return dice < (far > 0.9 ? 0.95 : 0.75) ? "layout" : "";
  }
  if ((why === "dropped" || under) && v > 5.5 && dice < 0.8) return "after";
  return "";
}

const at = [0, 0, 0];
// Where he was and how he ran as the pass came down, from the history the
// simulation keeps of him. It stops there, so live play and a tape agree.
function atMiss(p, t) {
  const tr = p.trail;
  if (!Array.isArray(tr) || !Number.isFinite(t)) return null;
  for (let i = tr.length - 1; i >= 0; i--) {
    const e = tr[i];
    if (e && e.t <= t + 1e-4) return t - e.t < 0.05 && Number.isFinite(e.x + e.y + e.vx + e.vy) ? e : null;
  }
  return null;
}

// Settled from what a tape still holds later on, so a cut into the fall
// finds the same one. `t` seconds since the miss.
export function beginDive(C, m, F, f, t = 0) {
  const D = C.dive, s = F.play, p = m.it.p, tail = s.incompleteTail, ci = s.catchInfo;
  resetDive(D);
  if (C.def || C.lane || f.id !== m.id || f.flip || !f.loose || !tail || f.T < 0.5 || m.it.v || p === s.qb || p.pos === "OL") return false;
  if (ci && ci.rec && (ci.rec.id || ci.rec) !== m.id) return false;
  // Behind the line on a screen, only a ball truly out of reach.
  if (screenMan(s, p) && !(ci && ci.dr > 0.9)) return false;
  const was = atMiss(p, tail.missT), el = was ? 0 : Math.min(t, tail.duration || 1.15), q = was || p;
  const vx = q.vx || 0, vy = q.vy || 0, sp = Math.hypot(vx, vy);
  if (sp < 0.3) return false;
  const v0 = sp + slowed(el), ux = vx / sp, uy = vy / sp, back = covered(v0, el);
  const x0 = q.x - ux * back, y0 = q.y - uy * back, dx = f.tx - x0, dy = f.ty - y0, d = Math.hypot(dx, dy);
  let far = ci && Number.isFinite(ci.dr) ? ci.dr : d, ahead = d > 0.05 ? (dx * ux + dy * uy) / d : 1;
  let lx = dx, ly = dy;
  if (f.own && f.why === "off target" && far < 0.6) {
    // He runs under nearly every ball here, and how far the throw missed
    // its aim is what makes it hard. One that carried well past him is
    // stretched for.
    const ex = f.along * f.ux - f.across * f.uy, ey = f.along * f.uy + f.across * f.ux, e = Math.hypot(ex, ey);
    const on = ex * ux + ey * uy;
    if (e > 0.9 && on > 0.6) { far = Math.min(e, 3); ahead = on / e; lx = ex; ly = ey; }
  }
  // Room only from the defenders in view.
  let room = 99;
  const foe = ci && ci.def && typeof ci.dd === "number" && ci.dd === ci.dd ? ci.def.id || ci.def : "";
  for (const it of F.items) {
    if (it.p.side !== "D") continue;
    if (foe) { if (it.p.id === foe) { room = ci.dd; break; } continue; }
    const o = was && atMiss(it.p, tail.missT);
    room = Math.min(room, o ? Math.hypot(o.x - x0, o.y - y0) : Math.hypot(it.x - m.it.x, it.y - m.it.y));
  }
  const kind = diveFor(f.why, far, v0, ahead, room, (f.dice * 3.7 + f.dice2) % 1);
  if (!kind) return false;
  const run = Math.atan2(uy, ux);
  let to = wrap(Math.atan2(ly, lx) - run);
  // Only after a ball that is still ahead of him as he goes down. One
  // that flies off across his path, or drops behind him, is watched.
  const path = f.run || looseOf(F), b = path ? looseAt(path, 0.3, at) : null, d0 = b ? null : deadBall(f.wrap, 0.3);
  const on = covered(v0, 0.3), bx = (b ? b[0] : d0.x) - x0 - ux * on, by = (b ? b[1] : d0.y) - y0 - uy * on;
  const gone = wrap(Math.atan2(by, bx) - run);
  if (!(bx * ux + by * uy > 0.3) || Math.abs(gone) > 0.65) return false;
  if (kind === "after" || Math.abs(to) > 1.2) to = gone;
  D.on = true; D.kind = kind;
  D.dir = run + clamp(lerp(to, gone, 0.6) * 0.75, -0.45, 0.45);
  D.side = Math.abs(to) > 0.08 ? Math.sign(to) : f.dice2 < 0.5 ? 1 : -1;
  if (!D.pose) { D.ch = new Float64Array(NCH); D.pose = newPose(m.sk); D.fk = makeFK(); }
  return true;
}

// Moves the fall on. `ok` whether nothing else has him.
export function stepDive(C, m, I, dt, ok) {
  const D = C.dive;
  if (!D.on) return;
  if (!ok || (m.owned > 0.5 && !m.over && m.took && m.took.kind !== "space")) D.quit = true;
  if (D.quit) D.out = Math.min(1, D.out + dt / 0.25);
  const t = C.t, S = SEQ[D.kind];
  D.w = smooth(0, S.into, t) * (1 - smooth(DIVE_END - 0.35, DIVE_END, t)) * (1 - D.out);
  if (t >= DIVE_END || D.out >= 1) { resetDive(D); return; }
  // His heading comes round along the dive and stays there until he is up.
  const goal = t < 1.45 ? D.dir : D.dir + wrap(I.face - D.dir) * smooth(1.45, DIVE_END - 0.1, t);
  const most = lerp(3, 7, smooth(0, 0.12, t)) * dt;
  C.face = wrap(C.face + clamp(wrap(goal - C.face) * damp(0.04, dt), -most, most));
  C.turned = wrap(C.face - I.face);
}

// ---- posing
const Q0 = q4(), Q1 = q4(), Q2 = q4(), Q3 = q4(), Q4 = q4(), ID = q4(), V0 = v3(), V1 = v3(), V2 = v3(), V3 = v3(), V4 = v3();
const Q5 = q4();
const frameQ = (o, yaw, pitch, roll) => qmul(o, qypr(o, yaw, pitch, 0), qaxis(Q5, 0, 1, 0, roll));
const SHARE = [0, 0, 0.35, 0.7, 1];
const qput = (q, b, v) => { q[b * 4] = v[0]; q[b * 4 + 1] = v[1]; q[b * 4 + 2] = v[2]; q[b * 4 + 3] = v[3]; };

function lay(sk, pose, fk, ch, yaw, side, look) {
  const z = sizeOf(sk), L = z.leg, A = z.arm, g = fk.gp, q = pose.q;
  for (let i = 0; i < 28; i++) { q[i * 4] = q[i * 4 + 1] = q[i * 4 + 2] = 0; q[i * 4 + 3] = 1; }
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const fz = ch[1] * L, pitch = ch[2], curl = ch[3], roll = ch[4] * side, twist = ch[5] * side, nod = ch[6];
  // Lying flat, the chest's depth holds him off the turf.
  const floor = (sk.chest.front * 0.75 + 0.04) * smooth(1.0, 1.5, pitch);
  pose.p[0] = s * fz; pose.p[1] = Math.max(ch[0] * L, floor); pose.p[2] = c * fz;
  pose.c[0] = pose.c[1] = 0;
  const p0 = pitch - curl * 0.6;
  setG(sk, pose, fk, 1, frameQ(Q0, yaw, p0, roll));
  for (let b = 2; b <= 4; b++) setG(sk, pose, fk, b, frameQ(Q0, yaw, p0 + curl * 1.1 * SHARE[b], roll + twist * SHARE[b]));
  getG(Q1, fk, 4);
  frameQ(Q2, yaw + look, pitch + curl * 0.5 + nod, roll * 0.6 + twist);
  qmix(Q4, Q1, Q2, 0.5); setG(sk, pose, fk, 5, Q4);
  setG(sk, pose, fk, 6, Q2);
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], sg = S.sg, lead = sg === side ? 0 : 1;
    fk1(sk, pose, fk, S.clav); fk1(sk, pose, fk, S.arm.a); fk1(sk, pose, fk, S.leg.a);
    let o = F0 + lead * NF;
    const toe = ch[o + 6];
    let lx = ch[o] * sg * L, ly = S.ankle + ch[o + 1] * L + 0.06 * L * smooth(0.6, 1.3, toe), lz = ch[o + 2] * L;
    vset(V0, ch[o + 3] * sg * c + ch[o + 5] * s, ch[o + 4], -ch[o + 3] * sg * s + ch[o + 5] * c);
    const tx = lx * c + lz * s, tz = -lx * s + lz * c;
    limb(sk, pose, fk, S.leg, tx, ly, tz, V0, 0.03, 0.3 * L);
    if (keepKneeUp(g, S.leg.a * 3, 0.08 * L, sg * c, -sg * s)) limb(sk, pose, fk, S.leg, tx, ly, tz, V0, 0.03, 0.3 * L);
    qypr(Q0, yaw + sg * 0.15, toe, 0);
    getG(Q3, fk, S.leg.b);
    qmul(Q4, Q3, qaxis(Q2, 1, 0, 0, 0.5));
    qmix(Q0, Q0, Q4, smooth(0.7, 1.3, toe));
    setG(sk, pose, fk, S.foot, Q0);
    qput(q, S.toe, qaxis(Q2, 1, 0, 0, -0.6 * smooth(0.3, 0.8, toe) * (1 - smooth(1.0, 1.3, toe))));
    fk1(sk, pose, fk, S.toe);

    o = H0 + lead * NH;
    const a = S.arm.a * 3, down = ch[o + 3], turf = 0.07 * L;
    lx = ch[o] * sg * A; ly = ch[o + 1] * A; lz = ch[o + 2] * A;
    vset(V0, ch[o + 4] * sg * c + ch[o + 6] * s, ch[o + 5], -ch[o + 4] * sg * s + ch[o + 6] * c);
    arm(sk, pose, fk, S, g[a] + lx * c + lz * s, Math.max(turf, lerp(g[a + 1] + ly, turf, down)), g[a + 2] - lx * s + lz * c, V0, down, ch[o + 7], s, c);
  }
  fkOf(sk, pose, fk);
}

// A knee never goes through the turf: the bend of the leg just solved is
// swung round its line, outward when it points straight down, only as
// far as lifts the knee clear. Leaves the new pole in V0.
function keepKneeUp(g, a, floor, ox, oz) {
  const n = solved.n, b = solved.bend, M = solved.mid;
  if (M[1] >= floor) return false;
  const along = (M[0] - g[a]) * n[0] + (M[1] - g[a + 1]) * n[1] + (M[2] - g[a + 2]) * n[2];
  const cy = g[a + 1] + n[1] * along, h = Math.hypot(M[0] - g[a] - n[0] * along, M[1] - cy, M[2] - g[a + 2] - n[2] * along);
  vperp(vset(V1, 0, 1, 0), n);
  const top = Math.hypot(V1[0], V1[1], V1[2]);
  if (h < 1e-4 || top < 0.05) return false;
  vnorm(V1);
  vset(V2, n[1] * V1[2] - n[2] * V1[1], n[2] * V1[0] - n[0] * V1[2], n[0] * V1[1] - n[1] * V1[0]);
  const cu = b[0] * V1[0] + b[1] * V1[1] + b[2] * V1[2], cs = b[0] * V2[0] + b[2] * V2[2];
  const need = clamp((floor - cy) / (h * top), -1, 1);
  if (cu >= need) return false;
  const way = cs + 0.35 * (ox * V2[0] + oz * V2[2]) >= 0 ? 1 : -1, w = way * Math.sqrt(1 - need * need);
  vset(V0, V1[0] * need + V2[0] * w, V1[1] * need, V1[2] * need + V2[2] * w);
  return true;
}

function arm(sk, pose, fk, S, tx, ty, tz, pole, down, grip, fx, fz) {
  const A = S.arm.lu + S.arm.ll, q = pose.q, sg = S.sg;
  limb(sk, pose, fk, S.arm, tx, ty, tz, pole, 0.03, 0.3 * A);
  const fa = solved.dir;
  vnorm(vset(V1, fa[0] + (fx - fa[0]) * down, fa[1] * (1 - down) - 0.05 * down, fa[2] + (fz - fa[2]) * down));
  // Palm inward and down; flat on the turf.
  const ix = -fz * sg, iz = fx * sg;
  vnorm(vset(V2, ix * 0.8 * (1 - down), -0.6 - down, iz * 0.8 * (1 - down)));
  qmul(Q0, qframe(Q0, V1[0], V1[1], V1[2], V2[0], V2[1], V2[2]), S.invHand);
  getG(Q3, fk, S.arm.b);
  qrot(V4, Q3, S.fwd[0], S.fwd[1], S.fwd[2]);
  qmul(Q4, qfromto(Q4, V4[0], V4[1], V4[2], V1[0], V1[1], V1[2]), Q3);
  qmix(Q0, Q4, Q0, 0.75);
  qrot(V4, Q3, S.palm[0], S.palm[1], S.palm[2]); qrot(V3, Q0, S.palm[0], S.palm[1], S.palm[2]);
  vperp(V4, fa); vperp(V3, fa); vnorm(V4); vnorm(V3);
  const cr = (V4[1] * V3[2] - V4[2] * V3[1]) * fa[0] + (V4[2] * V3[0] - V4[0] * V3[2]) * fa[1] + (V4[0] * V3[1] - V4[1] * V3[0]) * fa[2];
  const ang = Math.atan2(cr, V4[0] * V3[0] + V4[1] * V3[1] + V4[2] * V3[2]);
  setG(sk, pose, fk, S.arm.b, qmul(Q3, qaxis(Q4, fa[0], fa[1], fa[2], clamp(ang, -1.8, 1.8) * 0.5), Q3));
  setG(sk, pose, fk, S.hand, Q0);
  qput(q, S.fingers, qaxis(Q2, S.curl[0], S.curl[1], S.curl[2], grip));
  fk1(sk, pose, fk, S.fingers);
  const U = S.arm.U, j = S.arm.a * 4;
  Q3[0] = q[j]; Q3[1] = q[j + 1]; Q3[2] = q[j + 2]; Q3[3] = q[j + 3];
  qrot(V3, Q3, U[0], U[1], U[2]);
  qmix(Q4, ID, qfromto(Q4, U[0], U[1], U[2], V3[0], V3[1], V3[2]), 0.45);
  qput(q, S.pad, Q4);
}

// Lays the fall over m.base.
export function layDive(C, m, f, dt) {
  const D = C.dive;
  if (!D.on || D.w <= 1e-3) return;
  const t = C.t, ch = along(D.ch, SEQ[D.kind].keys, t);
  // The head follows the loose ball.
  const b = toLocal(m.frame, f.fall), yaw = wrap(D.dir - m.frame.face);
  const off = wrap(Math.atan2(b[0], b[2]) - yaw);
  const want = clamp(off, -0.9, 0.9) * (1 - smooth(2.0, 2.8, Math.abs(off))) * (0.4 + 0.6 * smooth(0.4, 0.9, t));
  D.look = m.cut ? want : D.look + clamp((want - D.look) * damp(0.08, dt), -5 * dt, 5 * dt);
  // Breathing on the turf.
  ch[3] += 0.03 * Math.sin(t * 6) * smooth(0.7, 0.85, t) * (1 - smooth(0.95, 1.12, t));
  lay(m.sk, D.pose, D.fk, ch, yaw, D.side, D.look);
  if (D.w >= 1) copy(m.base, D.pose); else blend(m.base, m.base, D.pose, D.w);
  fkOf(m.sk, m.base, m.fk);
  if (D.w < 1) for (let i = 0; i < 2; i++) keepFootUp(m.sk, m.base, m.fk, m.sk.sides[i]);
}

// Between the stride and the fall a leg can swing its foot under the
// turf. It is lifted back onto it, bent the way it was.
function keepFootUp(sk, pose, fk, S) {
  const g = fk.gp, a = S.foot * 3, up = Math.max(S.ball - g[S.toe * 3 + 1], S.ankle * 0.75 - g[a + 1]);
  if (up <= 1e-4) return;
  const h = S.leg.a * 3, k = S.leg.b * 3;
  vnorm(vset(V1, g[a] - g[h], g[a + 1] - g[h + 1], g[a + 2] - g[h + 2]));
  vperp(vset(V0, g[k] - g[h], g[k + 1] - g[h + 1], g[k + 2] - g[h + 2]), V1);
  vnorm(V0, 0, 0, 1);
  getG(Q0, fk, S.foot); getP(V2, fk, S.foot);
  limb(sk, pose, fk, S.leg, V2[0], V2[1] + up, V2[2], V0, 0.01, 0.2);
  setG(sk, pose, fk, S.foot, Q0);
  fk1(sk, pose, fk, S.toe);
}
