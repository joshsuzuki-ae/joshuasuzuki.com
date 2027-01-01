// A receiver's hands against a corner who contests his release. He stays
// low as he closes; just short of contact the near hand clears the way
// with a chop, a swim, a push or a swipe, rips through past his hip and
// goes back to running. All of it follows from where the two are and how they
// move, and is laid over whatever pose he has, in the get-off and after it.
import { clamp, lerp, smooth, wrap, damp, spring } from "../../locomotion/math.js";
import { v3, vset } from "../react/kin.js";
import { lower, bendTrunk, bendHead, refresh, seat, carryArm, createArm } from "../cover/pose.js";
import { jit } from "./roles.js";

export const WITHIN = 2.2; // seconds after he sets off that a release may last
export const MOVES = ["chop", "swim", "push", "swipe"];
const SPAN = { chop: 0.6, swim: 0.62, push: 0.66, swipe: 0.6 };
// The near wrist from the shoulder through each move: out, up, forward,
// in arm lengths. Each ends ripped back past the hip.
const RIP = [0.16, -0.6, -0.5];
const PATHS = {
  // Both hands up before the face, then straight down through his arms.
  chop: [[0.04, -0.2, 0.45], [-0.1, 0.36, 0.58], [-0.1, 0.34, 0.64], [-0.1, -0.3, 0.86], [-0.04, -0.82, 0.36], RIP],
  // One hand dipped, thrown over the top and pulled down and back.
  swim: [[0.1, -0.5, 0.35], [0.14, -0.56, 0.6], [0.3, 0.66, 0.62], [0.26, 0.12, 0.92], [0.16, -0.72, 0.3], RIP],
  // Loaded at the chest, punched out straight and held on him.
  push: [[0.08, -0.4, 0.4], [0.1, -0.3, 0.4], [0.4, -0.06, 0.92], [0.48, -0.08, 0.9], [0.2, -0.62, 0.3], RIP],
  // Cocked across the chest, then swept flat and wide out to the side.
  swipe: [[-0.3, -0.3, 0.5], [-0.62, -0.12, 0.55], [-0.6, -0.1, 0.6], [0.3, -0.06, 0.92], [0.95, -0.08, 0.3], [0.55, -0.62, 0.1], RIP],
};
const KEYS = { chop: [0, 0.24, 0.35, 0.5, 0.7, 0.92], swim: [0, 0.1, 0.37, 0.55, 0.73, 0.9], push: [0, 0.1, 0.28, 0.66, 0.8, 0.93], swipe: [0, 0.18, 0.3, 0.48, 0.66, 0.82, 0.96] };
// When in each move the hand is on the man.
const ONTO = { chop: [0.3, 0.46, 0.52, 0.66], swim: [0.36, 0.5, 0.56, 0.68], push: [0.12, 0.28, 0.58, 0.8], swipe: [0.3, 0.44, 0.5, 0.64] };
// How far each move is pulled onto him, and how far it turns toward him.
const PULL = { chop: 0.12, swim: 0.4, push: 0.9, swipe: 0.25 };
const AIMS = { chop: 0.4, swim: 0.6, push: 0.9, swipe: 0 };
const ease = (t) => t * t * (3 - 2 * t);
const S = () => ({ x: 0, v: 0 });
const LOG = 7, LOGS = 90; // t, dx, dy, vx, vy, ox, oy

// What others may read on m.release: how much the hands are his (w), the
// move once begun, which arm makes it (+1 left), against whom and since when.
export const createShown = () => ({ w: 0, move: "", side: 0, foe: "", at: -1 });
// What a live release saw, to play it again after a cut.
export const createLog = () => ({ n: 0, a: new Float32Array(LOG * LOGS) });

export const createRelease = () => ({
  on: false, quick: false, foe: "", go: 0, k: 1, move: "chop", wait: 0.4, side: 0, at: -1, done: false, stop: 9, off: 0,
  guard: 0, low: 0, near: 0, far: 0, free: 1, dx: 0, dy: 2, gap: 9, onto: 0, rel: 0, aim: 0, within: 0,
  twist: S(), tip: S(), rise: S(), arms: [createArm(), createArm()], fresh: true, w: 0,
});

// Begins watching `foe` for a receiver who sets off at `go`. `off`: the
// sideways move his path makes, -1..1 in world x. `stop`: when he breaks.
export function beginRelease(R, foe, go, k, seed, off = 0, stop = -1, quick = false) {
  R.on = true; R.quick = quick; R.foe = foe; R.go = go; R.done = false; R.off = off;
  // Enlarged figures reach further, though the gaps between them stay.
  R.k = 1 + (Math.max(1, k) - 1) * 0.6;
  R.move = MOVES[Math.min(3, Math.floor((jit(seed, 310) * 0.5 + 0.5) * 4))];
  // `quick`: the older, faster legs close the gap sooner.
  R.wait = (quick ? 0.25 : 0.45) + jit(seed, 311) * (quick ? 0.05 : 0.08);
  R.stop = stop >= 0 ? clamp(stop - go + 0.35, 0.6, WITHIN) : WITHIN;
  R.side = 0; R.at = -1; R.guard = R.low = R.near = R.far = R.onto = R.rel = R.w = R.aim = R.within = 0; R.free = 1; R.dx = 0; R.dy = 2; R.gap = 9;
  R.twist.x = R.twist.v = R.tip.x = R.tip.v = R.rise.x = R.rise.v = 0;
  R.arms[0].on = R.arms[1].on = false; R.fresh = true;
}
export function endRelease(R, shown) {
  R.on = false; R.w = 0;
  if (shown) { shown.w = 0; shown.move = ""; shown.side = 0; shown.foe = ""; shown.at = -1; }
}

const toward = (v, goal, up, down, dt) => clamp(goal, v - dt / down, v + dt / up);

// One step of the contest. (dx, dy): the corner from him in world yards;
// (vx, vy) his velocity and (ox, oy) the corner's.
export function stepRelease(R, dx, dy, vx, vy, ox, oy, t, dt) {
  const k = R.k, tt = t - R.go;
  R.dx = dx; R.dy = dy;
  dx /= k; dy /= k;
  const gap = (R.gap = Math.sqrt(dx * dx + dy * dy)), v = Math.sqrt(vx * vx + vy * vy);
  // Where the corner will be a moment on.
  const rx = (ox - vx) / k, ry = (oy - vy) / k;
  const sx = dx + rx * 0.3, sy = dy + ry * 0.3, soon = Math.sqrt(sx * sx + sy * sy);
  // And where he will be when a move begun now lands.
  const lead = SPAN[R.move] * ONTO[R.move][1], hx = dx + rx * lead, hy = Math.max(0, dy + ry * lead), then = Math.sqrt(hx * hx + hy * hy);
  const close = (1 - smooth(1.5, 2.0, Math.min(gap, soon))) * smooth(-0.5, -0.1, dy) * (1 - smooth(1.4, 1.9, Math.abs(dx)));
  const window = smooth(0.12, 0.35, tt) * (1 - smooth(R.stop - 0.6, R.stop - 0.3, tt));
  // Facing upfield, his left is -x.
  const ahead = dx + rx * 0.4;
  if (!R.side && close * window > 0.2) R.side = Math.abs(ahead) > 0.15 ? (ahead < 0 ? 1 : -1) : (R.off || vx) > 0 ? 1 : -1;
  // The hands go only when the move will land on him.
  const late = tt > R.wait + 0.6 || tt > R.stop - 0.62, far0 = R.quick ? 9 : 1.65 + 0.06 * Math.max(0, -(dx * rx + dy * ry) / Math.max(gap, 0.1));
  if (R.at < 0 && R.side && R.guard > 0.5 && tt > R.wait && close > 0.5 && window > 0.5 && ((then < 1.12 && gap < far0) || (late && then < 1.6 && gap < far0 + 0.1))) R.at = t;
  let near = 0, far = 0, low = 0;
  if (R.at < 0) {
    low = close * window;
    if (R.side && R.guard <= 0 && R.low <= 0 && low <= 0) R.side = 0;
  } else {
    const u = (t - R.at) / SPAN[R.move], gone = (1 - smooth(2.3, 2.9, gap)) * smooth(-1.5, -1.0, dy);
    // Once begun the move is carried through, unless the man is gone.
    near = (1 - smooth(0.84, 1.1, u)) * gone;
    far = (R.move === "chop" ? 1 - smooth(0.78, 1.05, u) : R.move === "swim" ? 0.7 * (1 - smooth(0.3, 0.6, u)) : 0) * gone;
    low = (1 - smooth(0.75, 1.4, u)) * gone;
    if (u > 1.4 && R.near <= 0 && R.far <= 0 && R.low <= 0) R.done = true;
  }
  if (tt > R.stop && R.at < 0) low = 0;
  R.guard = toward(R.guard, close * window, 0.2, 0.25, dt);
  R.low = toward(R.low, low, 0.25, 0.35, dt);
  R.near = toward(R.near, near, 0.15, 0.2, dt);
  R.far = toward(R.far, far, 0.2, 0.22, dt);
  R.onto += ((1 - smooth(1.0, 1.7, gap)) - R.onto) * damp(0.08, dt);
  R.rel += ((v > 0.5 ? clamp((-vx / v) * 4, -1, 1) : 0) * (1 - smooth(0.8, 1.3, tt)) - R.rel) * damp(0.1, dt);
  if (tt > R.stop && R.near <= 0 && R.far <= 0 && R.low <= 0) R.done = true;
}

export function logRelease(L, t, dx, dy, vx, vy, ox, oy) {
  const a = L.a;
  if (L.n >= LOGS || (L.n && t - a[(L.n - 1) * LOG] < 0.03)) return;
  const o = L.n++ * LOG;
  a[o] = t; a[o + 1] = dx; a[o + 2] = dy; a[o + 3] = vx; a[o + 4] = vy; a[o + 5] = ox; a[o + 6] = oy;
}
// Plays a logged release again up to `t`. False when the log falls short.
export function relive(R, L, t) {
  const a = L.a, h = 1 / 60;
  if (L.n < 2 || a[(L.n - 1) * LOG] < t - 0.1) return false;
  let i = 0;
  for (let u = R.go + h; u < t - 1e-4 && !R.done; u += h) {
    while (i < L.n - 2 && a[(i + 1) * LOG] < u) i++;
    const o = i * LOG, b = o + LOG, f = clamp((u - a[o]) / Math.max(1e-4, a[b] - a[o]), 0, 1);
    stepRelease(R, lerp(a[o + 1], a[b + 1], f), lerp(a[o + 2], a[b + 2], f), lerp(a[o + 3], a[b + 3], f), lerp(a[o + 4], a[b + 4], f), lerp(a[o + 5], a[b + 5], f), lerp(a[o + 6], a[b + 6], f), u, h);
  }
  return true;
}

// How free his arms are of whatever else may have him.
function freedom(m, F) {
  const I = m.intent, H = I.hands, s = F.play;
  if (s.phase !== "live" && s.phase !== "air") return 0;
  if (I.down || I.over || I.ball.on || m.it.v || I.partner || H.meet > 0 || H.world > 0 || H.pin > 0 || H.reach > 0) return 0;
  if (I.kind === "block" || I.why === "contact" || I.why === "catch") return 0;
  if ((m.owned > 0 && !m.over) || m.leaving > 0) return 0;
  let w = 1;
  if (m.owned > 0 && m.took && m.took.kind !== "space" && m.took.kind !== "clear") w = 1 - smooth(0.1, 0.6, m.mix);
  const K = m.catcher, Q = m.reach;
  if (K && K.mode) {
    if (K.mode === "held") return 0;
    w *= 1 - smooth(0, 0.35, Math.max(K.body || 0, K.hands || 0, (K.eyes || 0) * 0.6) * (K.live ?? 1));
    if (K.mode === "go" && !K.lane && K.left >= 0) w *= smooth(0.5, 0.8, K.left);
  }
  if (Q && (Q.on || Q.took >= 0 || Q.w > 0)) w *= Q.on || Q.took >= 0 ? 0 : 1 - smooth(0, 0.3, Q.w);
  const A = m.react;
  if (A && A.mode && A.on) w *= 1 - smooth(0, 0.8, A.w);
  return w;
}

const B = v3(), O = v3(), pole = v3(), fing = v3(), palm = v3(), guide = v3();
// The near wrist `u` of the way through a move, into B. Carried through
// the keys without stopping at each.
function along(move, u) {
  const P = PATHS[move], K = KEYS[move], n = K.length - 1;
  let i = 0;
  while (i < n - 1 && u > K[i + 1]) i++;
  const f = clamp((u - K[i]) / (K[i + 1] - K[i]), 0, 1), f2 = f * f, f3 = f2 * f;
  const a = P[Math.max(0, i - 1)], b = P[i], c = P[i + 1], d = P[Math.min(n, i + 2)];
  for (let j = 0; j < 3; j++) {
    const m0 = i === 0 ? 0 : (c[j] - a[j]) * 0.5, m1 = i + 1 === n ? 0 : (d[j] - b[j]) * 0.5;
    B[j] = (2 * f3 - 3 * f2 + 1) * b[j] + (f3 - 2 * f2 + f) * m0 + (3 * f2 - 2 * f3) * c[j] + (f3 - f2) * m1;
  }
}
const go = (R, s, goal, half, dt) => { if (R.fresh) { s.x = goal; s.v = 0; return goal; } return spring(s, goal, half, dt); };

// The middle of another player's shoulders in this one's rig space.
function chestOf(o, to) {
  const g = o.fk.gp, f = o.frame, x = (g[24] + g[54]) / 2, z = (g[26] + g[56]) / 2, c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k;
  const dx = (f.x + z * c - x * s - to.x) / to.k, dy = (f.y + z * s + x * c - to.y) / to.k, c2 = Math.cos(to.face), s2 = Math.sin(to.face);
  return vset(O, -dx * s2 + dy * c2, (((g[25] + g[55]) / 2) * f.k) / to.k, dx * c2 + dy * s2);
}

// Lays the release over m.base. `own` is how much the get-off still has
// him; it leans him into the release itself.
export function drawRelease(R, m, F, t, dt, own, shown) {
  const free = freedom(m, F);
  R.free = R.fresh ? free : toward(R.free, free, 0.25, 0.15, dt);
  const on = ease(R.free), near = ease(R.near) * on, far = ease(R.far) * on, low = ease(R.low) * on;
  R.w = Math.max(near, far);
  shown.w = R.w; shown.side = R.side; shown.foe = R.foe; shown.at = R.at; shown.move = R.at >= 0 ? R.move : "";
  if (R.w <= 1e-3 && low <= 1e-3 && Math.abs(R.twist.x) + Math.abs(R.tip.x) + Math.abs(R.rise.x) < 4e-3) {
    R.arms[0].on = R.arms[1].on = false; R.fresh = false;
    R.twist.x = R.twist.v = R.tip.x = R.tip.v = R.rise.x = R.rise.v = 0;
    return;
  }
  const sk = m.sk, P = m.base, fk = m.fk, g = fk.gp, f = m.frame, A0 = sk.sides[0].arm, reach = A0.lu + A0.ll;
  const u = R.at < 0 ? 0 : clamp((t - R.at) / SPAN[R.move], 0, 1.5);
  let chest = -Math.atan2(g[26] - g[56], g[24] - g[54]);
  const mx = (g[24] + g[54]) / 2, my = (g[25] + g[55]) / 2, mz = (g[26] + g[56]) / 2;
  // The corner in rig space.
  const o = F.man ? F.man(R.foe) || F.last(R.foe) : null;
  if (o && o !== m && o.fk) chestOf(o, f);
  else { const c = Math.cos(f.face), n = Math.sin(f.face); vset(O, (-R.dx * n + R.dy * c) / f.k, my, (R.dx * c + R.dy * n) / f.k); }
  const ox = O[0] - mx, oz = O[2] - mz, rel = clamp(wrap(Math.atan2(ox, oz) - chest), -1.8, 1.8);

  // ---- Trunk. He stays down over his toes through the move, turns his
  // shoulder through it and away.
  const strike = Math.sin(Math.PI * clamp((u - 0.1) / 0.75, 0, 1)), sg = R.side || 1;
  // A swipe winds in across the chest and opens out through the sweep.
  const turn = R.move === "swim" ? -0.4 * strike : R.move === "swipe" ? lerp(-0.3, 0.3, smooth(0.25, 0.6, u)) * (1 - smooth(0.7, 1, u)) : 0.3 * strike;
  const tw = go(R, R.twist, (clamp(rel * 0.25, -0.2, 0.2) * (1 - smooth(0.1, 0.4, u)) * 0.6 + sg * turn) * near, 0.06, dt);
  const tp = go(R, R.tip, (R.rel * 0.12 * (1 - own) - sg * (R.move === "swim" ? 0.16 : 0.08) * strike) * low, 0.08, dt);
  const fx = Math.sin(chest), fz = Math.cos(chest);
  const now = Math.atan2((mx - g[3]) * fx + (mz - g[5]) * fz, my - g[4]);
  // The spine gives about two thirds of what it is asked.
  const dip = R.move === "chop" ? 0.1 * smooth(0.25, 0.5, u) * (1 - smooth(0.7, 1, u)) : R.move === "swim" ? 0.08 * strike : 0;
  // Followed closely, so he doesn't bob up as the get-off hands him on.
  const down = go(R, R.rise, clamp((0.62 + dip - now) * 1.5, 0, 0.6) * low, 0.03, dt);
  lower(sk, P, fk, 0.035 * (reach / 0.62) * low * (1 - own * 0.5) * (1 - smooth(0.4, 0.65, now)));
  const pitch = Math.max(0, down), lx = fz, lz = -fx;
  bendTrunk(sk, P, fk, lx * pitch - fx * tp, tw, lz * pitch - fz * tp);
  bendHead(sk, P, fk, -lx * pitch * 0.6 + fx * tp * 0.5, -tw * 0.6, -lz * pitch * 0.6 + fz * tp * 0.5);
  refresh(sk, P, fk);
  chest += tw;
  const cx = Math.cos(chest), cz = Math.sin(chest); // left = (cx, -cz), forward = (cz, cx)

  // ---- Arms.
  const aim = clamp(wrap(rel - tw) * sg, -0.3, 1.4); // the corner, round toward the near side
  const want = clamp(aim - 0.35, -0.3, 0.9) * AIMS[R.move];
  R.aim = R.fresh || (!R.arms[0].on && !R.arms[1].on) ? want : R.aim + (want - R.aim) * damp(0.05, dt);
  const T = ONTO[R.move];
  const hit = smooth(T[0], T[1], u) * (1 - smooth(T[2], T[3], u));
  // Past the man the arm comes back in line with the run.
  const back = smooth(T[2], T[3] + 0.18, u), ca = Math.cos(R.aim * (1 - back)), sa = Math.sin(R.aim * (1 - back));
  for (let i = 0; i < 2; i++) {
    const Sd = sk.sides[i], s = Sd.sg, mine = s === sg, w = mine ? near : far, mem = R.arms[i];
    if (w <= 1e-3) { mem.on = false; continue; }
    const sh = Sd.arm.a * 3;
    let out, h, z, open = 0.3;
    if (mine) {
      along(R.move, u);
      // Turned toward the man, and reaching further when he is close.
      const ext = 1 + 0.1 * R.onto * strike;
      out = (B[0] * ca + B[2] * sa) * ext; h = B[1]; z = (B[2] * ca - B[0] * sa) * ext;
      if (R.move === "push") open = 0.1 + 0.5 * back;
      else open = 0.3 + 0.4 * back;
      // Where the man is within reach the hand goes onto him.
      const ex = O[0] - g[sh], ez = O[2] - g[sh + 2], ey = O[1] - (R.move === "push" ? 0.04 : 0.12) * reach - g[sh + 1], l = Math.sqrt(ex * ex + ez * ez) || 1;
      const to = Math.max(0.3 * reach, l - 0.3 * reach), qx = (ex / l) * to, qz = (ez / l) * to, qo0 = ((qx * cx - qz * cz) * s) / reach;
      const within = (1 - smooth(1.1, 1.8, to / reach)) * smooth(-1.1, -0.4, qo0);
      R.within = R.fresh || !mem.on || hit <= 0 ? within : toward(R.within, within, 0.2, 0.3, dt);
      if (hit > 0) {
        const pull = hit * PULL[R.move] * R.within;
        // Never far across his own chest.
        out = lerp(out, Math.max(-0.3, qo0), pull); z = lerp(z, (qx * cz + qz * cx) / reach, pull); h = lerp(h, clamp(ey / reach, -0.6, 0.3), pull);
      }
      // Clear of the chest while the hand is up before it.
      const hz = Math.sqrt(out * out + z * z), keep = 0.35 * smooth(-0.6, -0.3, h) * (1 - back);
      if (hz < keep) z += keep - hz;
    } else if (R.move === "chop") {
      // Both hands chop down together.
      along("chop", u);
      out = B[0] * ca - B[2] * sa; h = B[1] - 0.03; z = B[2] * ca + B[0] * sa; open = 0.3 + 0.4 * back;
    } else {
      // Under a swim the other hand jams the chest.
      out = 0.0; h = -0.3; z = 0.62;
    }
    const x = g[sh] + (cx * out * s + cz * z) * reach, y = g[sh + 1] + h * reach, zz = g[sh + 2] + (-cz * out * s + cx * z) * reach;
    // Elbow under the arm and out; over it as a swim goes by; driven
    // back as the arm rips through.
    const high = R.move === "swim" && mine ? smooth(0.02, 0.36, u) * (1 - smooth(0.42, 0.8, u)) : R.move === "chop" ? 0.3 * strike : 0;
    const po = lerp(lerp(0.55, 1, high), 0.3, back), pu = lerp(lerp(-0.8, 0.05, high), -0.1, back), pf = lerp(lerp(-0.35, -0.2, high), -1, back);
    vset(pole, cx * po * s + cz * pf, pu, -cz * po * s + cx * pf);
    // Fingers up and forward, palm toward the man.
    const fu = lerp(0.75, -0.6, smooth(T[0], T[3], u) * (R.move !== "push" ? 1 : back)), ff = lerp(0.7, 0.2, back);
    vset(fing, -cx * 0.2 * s + cz * ff, fu, cz * 0.2 * s + cx * ff);
    const qo = lerp(R.move === "push" && mine ? 0.5 : R.move === "swipe" && mine ? 0.6 : -0.5, -1, back), qf = 0.8 * (1 - back);
    const qu = R.move === "chop" ? -0.6 * strike : R.move === "swim" && mine ? -0.5 * smooth(0.3, 0.5, u) * (1 - back) : -0.15;
    vset(palm, cx * qo * s + cz * qf, qu, -cz * qo * s + cx * qf);
    vset(guide, cx * 0.5 * s + cz * 0.2, -0.85, -cz * 0.5 * s + cx * 0.2);
    carryArm(sk, P, fk, i, x, y, zz, pole, fing, palm, open, w, mem, guide, dt, 0.8 * (1 - 0.6 * back));
  }
  seat(sk, P, fk);
  R.fresh = false;
}
