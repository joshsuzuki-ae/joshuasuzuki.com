// Posing pieces for a catch: the trunk over planted feet, the head, and
// hands laid on a ball.
import { setQ, place, fkOf, setArm, setLeg } from "../../skeleton.js";
import { mark, release, own3, own4, vec, P, Q, at, handQ, add, sub, mul, mad, mix, len, norm, perp, cross, qi, qm, qv, qa, qs, between, within, angleAbout, UP, LEFT, FWD } from "../borrow.js";
import { clamp, wrap, smooth, qnlerp } from "../../locomotion/math.js";
import { yawOf } from "../../twist.js";
import { hypot2, hypot3 } from "../../locomotion/hypot.js";

export const ARM = [[7, 8, 9, 10, 11, 16], [17, 18, 19, 20, 21, 26]];
export const midOf = (fk) => { const g = fk.gp; return [(g[24] + g[54]) / 2, (g[25] + g[55]) / 2, (g[26] + g[56]) / 2]; };
// Yaw read off the joints, as a viewer sees it.
export const hipYaw = (fk) => { const g = fk.gp; return -Math.atan2(g[38] - g[68], g[36] - g[66]); };
export const chestYaw = (fk) => { const g = fk.gp; return -Math.atan2(g[26] - g[56], g[24] - g[54]); };

const sizes = new WeakMap();
// Measures of one skeleton the catch is laid out in.
export function sizeOf(sk) {
  let z = sizes.get(sk);
  if (z) return z;
  const S = sk.sides[0], arm = S.arm.lu + S.arm.ll;
  z = {
    arm, leg: S.leg.reach, half: sk.shoulder[0],
    usual: sk.shoulder[1] - 0.08 * sk.torso,
    pelvis: sk.rig.world[4],
    // From spine_03's front face to the shoulder line.
    front: sk.chest.front + sk.chestAt[2] - sk.shoulder[2],
    wide: Math.max(sk.chest.half, sk.shoulder[0] * 0.9),
    neck: sk.headAt[1] + sk.head.mid[1] - sk.shoulder[1],
    head: sk.head.radius,
  };
  sizes.set(sk, z);
  return z;
}

// Chest rotation from yaw, forward pitch and roll toward +x.
const trunkQ = (yaw, pitch, roll) => qm(qa(UP, yaw), qm(qa(LEFT, pitch), qa(FWD, -roll)));

// Lays the trunk. o: { w, twist (chest off hips), pitch, roll, shift [x,y,z]
// of the pelvis, lift (feet off the turf), knee (0..1 drive of leg `leg`),
// hips (extra hip turn) }.
const DOWN = [0, -1, 0], was = [null, null, null, null];
const feet = [0, 1].map(() => ({ p: null, q: null, t: null, k: null, h: null }));
export function layTrunk(sk, pose, fk, o) {
  if (o.w <= 1e-3) return;
  const lent = mark();
  trunkNow(sk, pose, fk, o);
  release(lent);
}
function trunkNow(sk, pose, fk, o) {
  const w = o.w;
  for (let i = 0; i < 4; i++) was[i] = Q(fk, i + 1);
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], F = feet[i];
    F.p = P(fk, S.foot); F.q = Q(fk, S.foot); F.t = Q(fk, S.toe); F.k = P(fk, S.leg.b); F.h = P(fk, S.leg.a);
  }
  const h0 = hipYaw(fk), c0 = chestYaw(fk);
  const hips = o.hips * w, lift = o.lift * w;
  const sx = o.shift[0] * w, sy = o.shift[1] * w, sz = o.shift[2] * w;
  const moved = Math.abs(sx) + Math.abs(sy) + Math.abs(sz) + lift + Math.abs(hips) + o.knee > 1e-4;
  const z = sizeOf(sk);
  if (moved) {
    pose.p[0] += sx; pose.p[1] += sy + lift; pose.p[2] += sz;
    // Keep the pelvis where the planted feet can still reach.
    let drop = 0;
    const R = qa(UP, hips), pel = vec(pose.p[0], pose.p[1], pose.p[2]);
    for (let i = 0; i < 2; i++) {
      const S = sk.sides[i], F = feet[i], H = add(pel, qv(R, sub(F.h, vec(pel[0] - sx, pel[1] - sy - lift, pel[2] - sz))));
      const dx = H[0] - F.p[0], dz = H[2] - F.p[2], most = Math.max(S.leg.reach * 0.985, len(sub(F.h, F.p)));
      const room = Math.sqrt(Math.max(0, most * most - dx * dx - dz * dz));
      drop = Math.max(drop, H[1] - (F.p[1] + lift) - room);
    }
    pose.p[1] -= Math.min(drop, 0.2) * (1 - smooth(0, 0.06, lift));
    setQ(sk, pose, fk, 1, qm(R, was[0]));
  }
  const hip = h0 + hips;
  const want = trunkQ(hip + o.twist, o.pitch, o.roll);
  // The joint line may sit a little off the bone's own yaw.
  const fix = wrap(c0 - yawOf(was[3]));
  const chest = qs(was[3], qm(qa(UP, -fix), want), w);
  const d = qm(chest, qi(was[3]));
  const base = qa(UP, hips);
  setQ(sk, pose, fk, 2, qm(qs(base, d, 0.35), was[1]));
  setQ(sk, pose, fk, 3, qm(qs(base, d, 0.7), was[2]));
  setQ(sk, pose, fk, 4, chest);
  fkOf(sk, pose, fk);
  if (!moved) return;
  const fwd = qv(qa(UP, hip), FWD), left = qv(qa(UP, hip), LEFT);
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], F = feet[i], H = P(fk, S.leg.a);
    // A foot kicked up high comes down with the hips, so that leg is
    // folded no tighter.
    const down = Math.min(0, sy) * smooth(0.3, 0.6, F.p[1] - S.ankle);
    let T = vec(F.p[0], F.p[1] + lift + down, F.p[2]), fq = F.q, tq = F.t, knee = F.k;
    if (hips) {
      // A foot in the air comes round with the hips; one on the turf less.
      const k = 0.25 + 0.6 * smooth(0.03, 0.25, F.p[1] - S.ankle), at1 = vec(pose.p[0], 0, pose.p[2]);
      const R1 = qa(UP, hips * k), R2 = qa(UP, hips * (0.35 + k * 0.6));
      T = add(at1, qv(R1, sub(T, at1))); fq = qm(R2, fq); tq = qm(R2, tq);
      knee = add(at1, qv(qa(UP, hips * 0.7), sub(F.k, at1)));
    }
    const air = smooth(0, 0.16, lift);
    if (air > 0 || o.knee > 0) {
      // In the air one knee drives up and the other leg trails.
      const drive = i === o.leg;
      const hang = drive ? add(H, add(mul(fwd, 0.14 * z.leg), vec(left[0] * S.sg * 0.04, -0.6 * z.leg, left[2] * S.sg * 0.04)))
        : add(H, add(mul(fwd, -0.2 * z.leg), vec(left[0] * S.sg * 0.03, -0.95 * z.leg, left[2] * S.sg * 0.03)));
      const k = Math.max(air * (drive ? 0.6 : 0.9), o.knee * w * (drive ? 1 : 0.9));
      T = mix(T, hang, k);
      T[1] = Math.max(T[1], S.ankle);
      const tip = qa(left, (drive ? 0.35 : 0.6) * k);
      fq = qm(tip, qs(F.q, qa(UP, hip), k * 0.7)); tq = qm(tip, qs(F.t, qa(UP, hip), k * 0.7));
    }
    const n = norm(hips ? sub(T, vec(H[0], H[1] + down, H[2])) : sub(F.p, F.h), DOWN);
    // A nearly straight leg says little about where its knee points.
    const bent = perp(sub(knee, hips ? H : F.h), n), sure = smooth(0.03, 0.15, len(bent));
    const ahead = norm(perp(cross(n, left), n), fwd);
    const pole = mad(mad(bent, add(ahead, mul(left, S.sg * 0.15)), 0.04 + 0.3 * (1 - sure)), add(fwd, mul(left, S.sg * 0.15)), 0.5 * Math.max(air, o.knee * w));
    setLeg(sk, pose, fk, i, T, pole, fq, tq, 0.004);
  }
  fkOf(sk, pose, fk);
}

// Turns the head toward a point in rig space. Returns nothing; `st` keeps
// the smoothed { yaw, pitch } off the chest.
// `given`, when set, is the yaw off the chest already worked out; `most`
// caps how far the yaw moves this frame.
export function lookAt(sk, fk, target, st, k, side, over = 2.3, given = NaN, most = Infinity) {
  const lent = mark(), c = chestYaw(fk), eye = at(fk, 6, sk.head.eye), d = sub(target, eye);
  let yaw = given === given ? given : wrap(Math.atan2(d[0], d[2]) - c);
  if (side && yaw * side < -over) yaw += side * 2 * Math.PI;
  yaw = clamp(yaw, -1.25, 1.25);
  const pitch = clamp(-Math.atan2(d[1], Math.max(0.25, hypot2(d[0], d[2]))), -0.6, 0.7);
  st.yaw += clamp((yaw - st.yaw) * k, -most, most); st.pitch += (pitch - st.pitch) * k;
  release(lent);
}
export function layHead(sk, pose, fk, st, w) {
  if (w <= 1e-3) return;
  const lent = mark(), c = chestYaw(fk), q5 = Q(fk, 5), q6 = Q(fk, 6);
  const head = qm(qa(UP, c + st.yaw), qa(LEFT, st.pitch));
  setQ(sk, pose, fk, 5, qs(q5, qs(Q(fk, 4), head, 0.45), w));
  setQ(sk, pose, fk, 6, qs(q6, head, w));
  place(sk, pose, fk, 6);
  release(lent);
}

// Brings the shoulders forward or up after a long reach.
export function layClav(sk, pose, fk, i, fwd, up) {
  if (Math.abs(fwd) + Math.abs(up) < 1e-3) return;
  const lent = mark(), S = sk.sides[i], cq = Q(fk, 4);
  const r = qm(qa(qv(cq, UP), -S.sg * fwd), qa(qv(cq, FWD), S.sg * up));
  setQ(sk, pose, fk, S.clav, qm(r, Q(fk, S.clav)));
  const L = ARM[i];
  for (let j = 0; j < 6; j++) if (L[j] !== S.clav) place(sk, pose, fk, L[j]);
  release(lent);
}

export const fitOf = (size) => Math.max(size, 0.6 * size + 0.12);

// A hand on a ball at `c`: { wrist, q, d, out }.
export function handOn(sk, i, c, out, along, size, spread = 0) {
  const lent = mark(), h = handNow(sk, i, c, out, along, size, spread);
  const r = { wrist: own3(h.wrist), q: own4(h.q), d: own3(h.d), out: own3(h.out) };
  release(lent);
  return r;
}
const hand = { wrist: null, q: null, d: null, out: null };
// handOn() in arrays lent until the caller's release().
export function handNow(sk, i, c, out, along, size, spread = 0) {
  const S = sk.sides[i], fit = fitOf(size), o = norm(out), d = norm(perp(along, o), norm(perp(FWD, o), UP));
  hand.wrist = mad(mad(c, o, 0.265 * fit + spread), d, -0.316 * fit);
  hand.q = handQ(S, d, mul(o, -1)); hand.d = d; hand.out = o;
  return hand;
}

export function poleOf(sk, fk, i) {
  const lent = mark(), r = own3(poleNow(sk, fk, i));
  release(lent);
  return r;
}
function poleNow(sk, fk, i) {
  const S = sk.sides[i], sh = P(fk, S.arm.a), n = norm(sub(P(fk, S.hand), sh), DOWN);
  return norm(mad(perp(sub(P(fk, S.arm.b), sh), n), qv(Q(fk, 4), vec(S.sg * 0.5, -0.7, -0.5)), 0.08));
}

const keep = new Float32Array(24);
export function stash(pose, i, A = keep) { const L = ARM[i]; for (let j = 0; j < 6; j++) for (let c = 0; c < 4; c++) A[j * 4 + c] = pose.q[L[j] * 4 + c]; return A; }

// Moves arm i from where it is toward `wrist`, by way of a point in front
// of the chest so it never swings through the body. `via` in rig space.
// `mem` ({ b: [l, r], dt }), when given, keeps the elbow from swinging round
// the arm faster than an elbow can.
const armOpt = { hand: null, curl: 0.5, soft: 0.012 };
export function layArm(sk, pose, fk, i, wrist, q, pole, curl, w, via = null, mem = null) {
  if (w <= 1e-3) return;
  const lent = mark(), S = sk.sides[i];
  let T = wrist, H = q, E = pole;
  if (w < 1) {
    stash(pose, i);
    const a = P(fk, S.hand);
    if (via) {
      const u = 1 - w;
      T = vec(0, 0, 0);
      for (let c = 0; c < 3; c++) T[c] = u * u * a[c] + 2 * u * w * via[c] + w * w * wrist[c];
    } else T = mix(a, wrist, w);
    H = qs(Q(fk, S.hand), q, smooth(0, 0.8, w));
    E = norm(mix(poleNow(sk, fk, i), norm(pole), smooth(0, 0.7, w)), pole);
  }
  // Where the arm points along the elbow's hint, the hint says little, so
  // lean on a second one square to it, out and down.
  const n = norm(sub(T, P(fk, S.arm.a)), DOWN), e = norm(E);
  let b = perp(e, n);
  const unsure = 1 - smooth(0.15, 0.7, len(b));
  if (unsure > 0) {
    const cq = Q(fk, 4), a1 = perp(qv(cq, vec(S.sg * 0.6, -0.8, 0)), e);
    const alt = norm(mad(a1, perp(qv(cq, vec(S.sg * 0.3, 0, 1)), e), 0.5 * (1 - smooth(0.2, 0.6, len(a1)))), qv(cq, FWD));
    b = mad(b, alt, unsure);
  }
  b = norm(perp(b, n), norm(perp(cross(n, LEFT), n), FWD));
  if (mem) {
    const was = mem.b[i];
    if (was) {
      const o = norm(perp(was, n), b), ang = angleAbout(o, b, n), most = (14 - 8 * unsure) * mem.dt;
      if (Math.abs(ang) > most) b = qv(qa(n, Math.sign(ang) * most), o);
    }
    mem.b[i] = own3(b);
  }
  E = b;
  armOpt.hand = H; armOpt.curl = curl;
  const sol = setArm(sk, pose, fk, i, T, E, armOpt);
  // A wrist bends only so far.
  const fa = norm(sub(sol.end, sol.mid)), d = qv(H, S.fwd), bent = within(fa, d, 1.4);
  if (bent !== d) setQ(sk, pose, fk, S.hand, qm(between(d, bent), H));
  if (w < 0.25) {
    const k = smooth(0, 0.25, w), L = ARM[i];
    for (let j = 1; j < 6; j++) qnlerp(pose.q, L[j] * 4, keep, j * 4, pose.q, L[j] * 4, k);
  }
  const A = ARM[i];
  for (let j = 0; j < 6; j++) place(sk, pose, fk, A[j]);
  release(lent);
}

// Pushes a ball at `c` (chest level frame, from between the shoulders)
// out of the trunk and helmet. `give` 0..1 relaxes the margin.
export function clearBody(sk, c, size, give = 0) {
  const z = sizeOf(sk), r = size * 0.3;
  let x = c[0], y = c[1], f = c[2];
  // Trunk.
  const a = z.wide + r, front = z.front + r * (1.1 - 0.5 * give), back = sk.chest.back + r + 0.05;
  const inY = smooth(-sk.torso * 1.5, -sk.torso * 1.2, y) * (1 - smooth(0.05, 0.2, y));
  if (inY > 0 && Math.abs(x) < a) {
    const e = Math.sqrt(1 - (x / a) ** 2), lim = front * (0.55 + 0.45 * e);
    if (f < lim && f > -back - 0.3) f += (lim - f) * inY;
  }
  // Helmet.
  const hy = z.neck, R = z.head + r * (1 - 0.4 * give) + 0.02;
  const dx = x, dy = y - hy, dz = f - 0.03, n = hypot3(dx, dy, dz);
  if (n < R) {
    // Out the front and to the side it is on.
    const lent = mark(), dir = norm(vec(dx * 1.2, dy * 0.5, Math.max(dz, 0) + R * 0.6), FWD);
    const k = R - n;
    x += dir[0] * k; y += dir[1] * k; f += dir[2] * k;
    release(lent);
  }
  return [x, y, f];
}
