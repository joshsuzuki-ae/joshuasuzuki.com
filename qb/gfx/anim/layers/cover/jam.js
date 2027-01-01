// The press jam: one arm shot out to the receiver's chest as he comes
// within reach, and kept there while the hips open. Everything here is in
// the defender's rig space (x left, y up, z forward).
import { clamp, wrap, smooth, damp } from "../../locomotion/math.js";
import { q4, v3, vset, vnorm, qrot, qunrot, getG, atG } from "../react/kin.js";

const Q = q4(), C0 = v3(), D = v3(), N = v3(), SH = v3();

export const createJam = () => ({
  on: false, live: false, set: false, arm: 0, t: 0, rest: 0, turn: 0, twist: 0, lean: 0, way: 0,
  // The wrist from the shoulder and the way into the chest, in the world's
  // turn (x, up, z as at heading 0), and in the chest's (left, up, forward).
  w: v3(), n: v3(), at: v3(), into: v3(), far: 9, az: 0, spin: 0,
});
export function resetJam(J) { J.on = J.live = false; J.t = J.rest = J.turn = J.twist = J.lean = 0; J.far = 9; J.spin = 0; }

// A point of o's rig in frame `to`.
function into(out, o, to) {
  const f = o.frame, x = out[0], z = out[2], c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k;
  const dx = (f.x + z * c - x * s - to.x) / to.k, dy = (f.y + z * s + x * c - to.y) / to.k, c2 = Math.cos(to.face), s2 = Math.sin(to.face);
  return vset(out, -dx * s2 + dy * c2, (out[1] * f.k) / to.k, dx * c2 + dy * s2);
}
// A direction of frame `to` in o's rig.
function back(out, o, to, x, y, z) {
  const c2 = Math.cos(to.face), s2 = Math.sin(to.face), dx = z * c2 - x * s2, dy = z * s2 + x * c2, c = Math.cos(o.frame.face), s = Math.sin(o.frame.face);
  return vset(out, -dx * s + dy * c, y, dx * c + dy * s);
}
function fore(out, o, to) {
  const c = Math.cos(o.frame.face), s = Math.sin(o.frame.face), x = out[0], z = out[2], dx = z * c - x * s, dy = z * s + x * c, c2 = Math.cos(to.face), s2 = Math.sin(to.face);
  return vset(out, -dx * s2 + dy * c2, out[1], dx * c2 + dy * s2);
}

// The middle of o's upper chest, in o's rig.
function middle(out, o) {
  const sk = o.sk, ch = sk.chest;
  atG(out, o.fk, 4, 0, (sk.shoulder[1] - sk.chestAt[1]) * 1.05, (ch.front - ch.back) / 2);
  // Leaning over, the front of his pads still sits up by his shoulders.
  const g = o.fk.gp;
  out[1] = Math.max(out[1], (g[25] + g[55]) / 2 - 0.02 * sk.torso);
  return out;
}

// The spot on o's chest or shoulder that faces (x, y, z), left in P with
// the way into him in N. `ax`, `az` shift o.
const P = v3();
function surface(m, o, x, y, z, ax, az) {
  const sk = o.sk, ch = sk.chest, sc = o.frame.k / m.frame.k;
  into(middle(C0, o), o, m.frame);
  C0[0] += ax; C0[2] += az;
  getG(Q, o.fk, 4);
  back(D, o, m.frame, x - C0[0], (y - C0[1]) * 0.5, z - C0[2]);
  qunrot(D, Q, D[0], D[1], D[2]);
  const deep = (ch.front + ch.back) / 2, wide = ch.half * 0.95;
  // Round the front and sides of the pads; never up on the collar.
  D[1] = clamp(D[1], -0.1, 0.3) * 0.4;
  const h = Math.sqrt(D[0] * D[0] + D[2] * D[2]) || 1e-3;
  D[0] /= h; D[2] /= h;
  const ea = D[2] / deep, ec = D[0] / wide, r = 1 / Math.sqrt(ea * ea + ec * ec) + 0.015;
  fore(qrot(N, Q, D[0], D[1], D[2]), o, m.frame);
  vnorm(N, 0, 0, -1);
  vset(P, C0[0] + N[0] * r * sc, C0[1] + clamp(N[1] * r, -0.03, 0.06) * sc, C0[2] + N[2] * r * sc);
  vset(N, -N[0], -N[1], -N[2]);
  return P;
}

// How far the chest turns to bring arm sg's shoulder in behind the hand,
// for a man `r` round toward that arm's side.
const twistFor = (r, sg) => sg * clamp((r - 0.1) * 0.7, -0.4, 0) + sg * clamp((r - 1.5) * 0.6, 0, 0.4);
// How far the arm may swing round the shoulder in a second.
const SWING = 16;
// How far he leans in for a spot `d` arm lengths off.
const leanFor = (d) => 0.16 * smooth(0.85, 1.25, d);

// Where arm i's shoulder comes to with the chest turned and leant in.
function shoulder(m, i, twist, lean, way) {
  const g = m.fk.gp, sh = m.sk.sides[i].arm.a * 3, mx = (g[24] + g[54]) / 2, mz = (g[26] + g[56]) / 2;
  const x = g[sh] - mx, z = g[sh + 2] - mz, c = Math.cos(twist), s = Math.sin(twist), l = lean * m.sk.torso * 0.7;
  return vset(SH, mx + x * c + z * s + Math.sin(way) * l, g[sh + 1] - l * 0.3, mz + z * c - x * s + Math.cos(way) * l);
}

// How far arm i must reach for o's chest, in arm lengths to the wrist,
// with the trunk helping. Leaves the angle round to that side in A.az.
const A = { az: 0, twist: 0, lean: 0, way: 0, raw: 0 };
function measure(m, o, i, chest, reach, ax, az) {
  const g = m.fk.gp, S = m.sk.sides[i], mx = (g[24] + g[54]) / 2, mz = (g[26] + g[56]) / 2;
  into(middle(C0, o), o, m.frame);
  const way = Math.atan2(C0[0] + ax - mx, C0[2] + az - mz);
  let r = wrap(way - chest) * S.sg;
  if (r < -2.4) r += 2 * Math.PI;
  A.raw = r; A.way = way; A.twist = twistFor(r, S.sg); A.az = r - A.twist * S.sg;
  shoulder(m, i, A.twist, 0, way);
  surface(m, o, SH[0], SH[1], SH[2], ax, az);
  const give = S.palmLen * 0.6;
  A.lean = leanFor((Math.hypot(P[0] - SH[0], P[1] - SH[1], P[2] - SH[2]) - give) / reach);
  shoulder(m, i, A.twist, A.lean, way);
  return (Math.hypot(P[0] - SH[0], P[1] - SH[1], P[2] - SH[2]) - give) / reach;
}

// The way round his hips will open, or are opening: +1 left, -1 right.
export function turnOf(J, m, K) {
  const a = m.anim, S = a.steer, I = m.intent;
  if (S.flip) return (J.turn = S.flip);
  if (S.opened) return S.flipT < 0.8 ? J.turn : 0;
  J.turn = 0;
  const face = m.it.p.facing;
  if (K.led && Number.isFinite(face) && I.speed > 0.6) {
    const d = wrap(Math.atan2(I.vy, I.vx) - face);
    if (Math.abs(d) > 1.5 && Math.abs(d) < 3.1) return d > 0 ? 1 : -1;
  }
  return K.open || 0;
}

// Decides whether the hand goes out. `may`: he is in press and free to
// strike. `soon`: his hips are about to open or opening. (ax, az): how o
// moves against him in the next moment. Returns the arm, or -1.
export function judgeJam(J, m, o, chest, reach, may, soon, turn, ax, az, dt) {
  J.t += dt; J.rest -= dt;
  if (J.live) {
    let keep = may;
    if (keep) {
      const d = measure(m, o, J.arm, chest, reach, 0, 0);
      J.far = d; J.az = A.az; J.twist = A.twist; J.lean = A.lean; J.way = A.way;
      // Swinging round fast, he lets go before the arm is carried behind him.
      const next = A.az + Math.max(0, J.spin * (J.arm ? -1 : 1)) * 0.05;
      keep = d < (J.t < 0.12 ? 1.4 : 1.28) && d > 0.1 && A.az > -0.85 && next < 2.4;
      // Opened the other way than he expected, he lets go before the arm crosses.
      if (keep && soon && turn && J.arm !== (turn > 0 ? 1 : 0) && A.raw < 0.15) keep = false;
    }
    if (!keep) { J.live = false; J.rest = 0.4; }
    return J.arm;
  }
  if (J.on || !may || J.rest > 0) return -1;
  // Cheap refusal.
  into(middle(C0, o), o, m.frame);
  const g = m.fk.gp, mx = (g[24] + g[54]) / 2, mz = (g[26] + g[56]) / 2;
  if (Math.hypot(C0[0] - mx, C0[2] - mz) > reach * 2.6) return -1;
  const near = wrap(Math.atan2(C0[0] + ax - mx, C0[2] + az - mz) - chest) >= 0 ? 0 : 1;
  // Turning left carries the man round to his right: that arm can stay on.
  const hold = soon && turn ? (turn > 0 ? 1 : 0) : near;
  let arm = -1, d = measure(m, o, hold, chest, reach, ax, az);
  if (d < 0.98 && d > 0.35 && A.az > -0.7 && A.az < 1.9) arm = hold;
  else if (hold !== near && !(d < 1.6 && A.az > -0.9)) {
    // The other hand could never get there: strike with the near one.
    d = measure(m, o, near, chest, reach, ax, az);
    if (d < 1.0 && d > 0.35 && A.az > -0.3 && A.az < 1.9) arm = near;
  }
  if (arm < 0) return -1;
  J.twist = A.twist; J.lean = A.lean; J.way = A.way; J.az = A.az;
  if (measure(m, o, arm, chest, reach, 0, 0) > 1.12) return -1;
  J.on = J.live = true; J.t = 0; J.arm = arm; J.far = d; J.set = false;
  return arm;
}

// Lays the wrist on o from where the shoulder is now. While the hand
// holds, the spot stays put in the world as the chest turns under it;
// letting go, it comes round with the chest.
export function aimJam(J, m, o, chest, reach, dt) {
  const S = m.sk.sides[J.arm], g = m.fk.gp, sh = S.arm.a * 3, sg = S.sg;
  const c = Math.cos(chest), s = Math.sin(chest);
  if (J.live && o) {
    surface(m, o, g[sh], g[sh + 1], g[sh + 2], 0, 0);
    let x = P[0] - g[sh], y = P[1] - g[sh + 1], z = P[2] - g[sh + 2];
    let out = (x * c - z * s) * sg, fw = x * s + z * c;
    const hz0 = Math.sqrt(out * out + fw * fw);
    // Crowded, the hand goes on toward the middle of him, so it cannot
    // swing about the shoulder.
    const lean = Math.max(0, 0.75 * reach - hz0) + 0.02 * reach;
    const mx = C0[0] - g[sh], mz = C0[2] - g[sh + 2], ml = Math.sqrt(mx * mx + mz * mz) || 1e-3;
    let az = Math.atan2(out + ((mx * c - mz * s) * sg / ml + 0.25) * lean, fw + ((mx * s + mz * c) / ml + 0.1) * lean), hz = hz0;
    if (az < -2.2) az += 2 * Math.PI;
    az = clamp(az, -0.85, 2.5);
    hz = Math.max(hz, 0.55 * reach);
    y = clamp(y, -0.7 * hz, 0.7 * hz);
    const r = Math.sqrt(hz * hz + y * y), hi = 1.25 * reach;
    if (r > hi) { hz *= hi / r; y *= hi / r; }
    out = Math.sin(az) * hz * sg; fw = Math.cos(az) * hz;
    x = out * c + fw * s; z = -out * s + fw * c;
    // Into the world's turn.
    const h = chest + m.frame.face, was = Math.atan2(J.at[0], J.at[2]), wc = Math.cos(m.frame.face), ws = Math.sin(m.frame.face);
    const e = J.set ? damp(0.015, dt) : 1;
    const wx = x * wc + z * ws, wz = z * wc - x * ws, nx = N[0] * wc + N[2] * ws, nz = N[2] * wc - N[0] * ws;
    if (J.set) {
      // Round the shoulder at a pace an arm can follow.
      const a0 = Math.atan2(J.w[0], J.w[2]), r0 = Math.sqrt(J.w[0] * J.w[0] + J.w[2] * J.w[2]), r1 = Math.sqrt(wx * wx + wz * wz);
      const a1 = a0 + clamp(wrap(Math.atan2(wx, wz) - a0) * e, -SWING * dt, SWING * dt), rr = r0 + clamp((r1 - r0) * e, -8 * reach * dt, 8 * reach * dt);
      vset(J.w, Math.sin(a1) * rr, J.w[1] + clamp((y - J.w[1]) * e, -8 * reach * dt, 8 * reach * dt), Math.cos(a1) * rr);
    } else vset(J.w, wx, y, wz);
    J.n[0] += (nx - J.n[0]) * e; J.n[1] += (N[1] - J.n[1]) * e; J.n[2] += (nz - J.n[2]) * e;
    vnorm(J.n, 0, 0, 1);
    const hc = Math.cos(h), hs = Math.sin(h);
    vset(J.at, J.w[0] * hc - J.w[2] * hs, J.w[1], J.w[0] * hs + J.w[2] * hc);
    vset(J.into, J.n[0] * hc - J.n[2] * hs, J.n[1], J.n[0] * hs + J.n[2] * hc);
    if (J.set && dt > 1e-4) J.spin += (clamp(wrap(Math.atan2(J.at[0], J.at[2]) - was) / dt, -14, 14) - J.spin) * damp(0.02, dt);
    else if (!J.set) J.spin = 0;
    J.set = true;
  } else if (J.set && dt > 0) {
    // Let go mid-turn, it carries on round a moment before it comes with him.
    const az = Math.atan2(J.at[0] * sg, J.at[2]), hz = Math.sqrt(J.at[0] * J.at[0] + J.at[2] * J.at[2]);
    // From across his chest it draws back out in front of its own shoulder.
    const home = Math.max(az, 0.1), to = clamp(az + J.spin * sg * dt * (1 - smooth(2.2, 2.8, az)), -0.85, 2.8) + (home - az) * damp(0.06, dt), d = (to - az) * sg, dc = Math.cos(d), ds = Math.sin(d);
    vset(J.at, Math.sin(to) * hz * sg, J.at[1], Math.cos(to) * hz);
    vset(J.into, J.into[0] * dc + J.into[2] * ds, J.into[1], J.into[2] * dc - J.into[0] * ds);
    J.spin *= 1 - damp(0.07, dt);
  }
  return J;
}
