// Legs and trunk for a freely scrambled quarterback in the Gameday figures.
// His feet are stepped on the field itself, so one gait serves every
// direction and a planted foot stays where it came down through starts,
// cuts, stops and throws. See free-animation.js.
import { DIM } from "./rig.js";

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrap = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
const hyp = Math.hypot;
const LEG = DIM.thigh + DIM.shin;
const UPPER = [1, 2, 3, 4, 5, 14, 15, 16, 17, 18, 19, 20, 21];
const TOE = 0.32;

const foot = (i) => ({ i, x: 0, y: 0, z: 0, yaw: 0, pitch: TOE, heel: 0, sw: null, down: 0, pole: null });
export const createFreeSteps = () => ({ feet: [foot(0), foot(1)], on: false, z: 0.95, last: 1, rest: 0, v: 0, vx: 0, vy: 0, twist: 0, throwing: false, off: new Float32Array(66), fade: 1, over: 0.2, kind: "", was: new Float32Array(66), has: false, face: 0, hip: 0, hipV: 0, gap: 1, aim: 0, turned: false, look: null, stride: 0, ox: 0, oy: 0, settle: 1 });

// Where foot `i` belongs under a man at (x, y) facing `face`.
function home(i, x, y, face, k, run, out) {
  const side = i ? -1 : 1; // left is +
  const wide = (0.16 - 0.06 * run) * k, stag = (i ? -0.1 : 0.1) * (1 - run) * k;
  const c = Math.cos(face), s = Math.sin(face);
  out[0] = x + c * stag - s * side * wide;
  out[1] = y + s * stag + c * side * wide;
  return out;
}
const H = [0, 0];

const cadence = (v) => clamp(3 + 0.28 * v, 3, 5.1); // steps a second

function lift(F, S, dur, h, mx = 0, my = 0) {
  F.sw = { x: F.x, y: F.y, z: F.z, yaw: F.yaw, pitch: F.pitch, heel: F.heel, u: 0, dur, h, tx: F.x, ty: F.y, set: false, mx, my };
  S.last = F.i; S.gap = 0;
}

// Steps his feet. (x, y) is where he stands, (vx, vy) in yards a second,
// `k` his size. `J` is how he was drawn, for taking over.
// `was`: each ankle's velocity over the ground as he was drawn.
export function stepFree(S, J, x, y, vx, vy, face, k, dt, cut, was = null) {
  const v = hyp(vx, vy) / k;
  if (cut || !S.on) {
    S.on = true; S.v = v; S.vx = vx; S.vy = vy; S.rest = 0; S.gap = 1;
    S.ox = cut ? 0 : J.pelvis[0] - x; S.oy = cut ? 0 : J.pelvis[1] - y; S.settle = cut ? 1 : 0;
    S.z = J.pelvis[2] / k;
    S.hip = cut ? face : Math.atan2(J.hipRight[0], -J.hipRight[1]); S.hipV = 0;
    const run = smooth(2, 4.5, v);
    for (const F of S.feet) { F.sw = null; F.down = 0.1; F.heel = 0; F.pole = null; }
    if (cut) {
      for (const F of S.feet) {
        home(F.i, x, y, face, k, run, H);
        F.x = H[0]; F.y = H[1]; F.z = 0; F.yaw = face; F.pitch = TOE;
      }
      if (v > 1.5) {
        const F = S.feet[1];
        F.x -= (vx / k / v) * 0.3 * k; F.y -= (vy / k / v) * 0.3 * k;
        lift(F, S, 0.3, 0.2); F.sw.u = 0.3; S.gap = 0.09;
      }
    } else {
      for (const F of S.feet) {
        const L = J.legs[F.i];
        F.x = L.ankle[0]; F.y = L.ankle[1]; F.z = Math.max(0, L.ankle[2] / k - DIM.ankleZ);
        F.yaw = Math.atan2(L.toe[1] - L.ankle[1], L.toe[0] - L.ankle[0]);
        F.pitch = Math.asin(clamp((L.ankle[2] - L.toe[2]) / (0.16 * k), -0.9, 0.9));
        F.pole = [L.knee[0] - (L.hip[0] + L.ankle[0]) / 2, L.knee[1] - (L.hip[1] + L.ankle[1]) / 2, L.knee[2] - (L.hip[2] + L.ankle[2]) / 2];
        const n = hyp(...F.pole) || 1;
        F.pole = F.pole.map((q) => q / n);
      }
      const sp = (F) => (was ? hyp(was[F.i][0], was[F.i][1]) : 0);
      // A foot taken over in mid-stride keeps going as it went.
      const go = (F, dur, h) => { const m = was ? was[F.i] : [0, 0], q = Math.min(1, (14 * k) / (sp(F) || 1)); lift(F, S, dur, h, m[0] * q * dur, m[1] * q * dur); };
      const [A, B] = S.feet, score = (F) => F.z + sp(F) * 0.02;
      const up = score(A) > score(B) ? A : B, low = S.feet[1 - up.i];
      if (up.z > 0.03 || (v > 1.5 && sp(up) > 2)) go(up, v > 3 ? 0.26 : 0.22, 0.05 + 0.08 * run);
      else S.last = -1;
      if (low.z > 0.03 || (v > 3 && sp(low) > 3)) {
        // The other comes down close by, and the first takes the stride.
        const g = S.gap; go(low, 0.12, v > 3 ? 0.05 : 0.01); S.last = up.i; S.gap = g;
        low.sw.short = true;
        if (up.sw) { const q = (0.12 + 1 / cadence(v)) / up.sw.dur; up.sw.dur *= q; up.sw.mx *= q; up.sw.my *= q; }
      }
      return S;
    }
  }
  S.settle = Math.min(1, S.settle + dt / 0.3);
  const e = 1 - Math.exp(-dt * 22);
  S.v += (v - S.v) * e; S.vx += (vx - S.vx) * e; S.vy += (vy - S.vy) * e;
  const run = smooth(2, 4.5, S.v), moving = v > 0.7;
  // Sideways or backward to his hips he takes shorter, quicker steps.
  const side = run * (1 - smooth(0.3, 0.85, S.v > 0.5 ? (S.vx * Math.cos(S.hip) + S.vy * Math.sin(S.hip)) / (S.v * k) : 1));
  const per = 1 / (cadence(S.v) + 0.9 * side);
  const stance = clamp((0.62 - 0.12 * side) / Math.max(S.v, 0.5), 0.085, per * 1.15);
  const swing = clamp(2 * per - stance, 0.2, 0.34);
  const high = 0.11 + 0.2 * smooth(1.5, 7, S.v) - 0.07 * side;
  // The hips follow `face`, taking up any turn the drop had left in them.
  if (cut) { S.hip = face; S.hipV = 0; }
  else if (dt > 0) {
    const err = wrap(face - S.hip);
    S.hipV += clamp(clamp(err * 20, -14, 14) - S.hipV, -160 * dt, 160 * dt);
    S.hip += S.hipV * dt;
  }
  face = S.hip;

  if (dt > 0) {
    const [A, B] = S.feet;
    S.gap += dt;
    for (const F of S.feet) if (!F.sw) F.down += dt;
    if (moving) {
      const ux = vx / (v * k), uy = vy / (v * k);
      let pick = null, most = 0;
      for (const F of S.feet) {
        if (F.sw) continue;
        const O = F.i ? A : B;
        home(F.i, x, y, face, k, run, H);
        const dx = (F.x - H[0]) / k, dy = (F.y - H[1]) / k, along = dx * ux + dy * uy, far = hyp(dx, dy);
        const reach = Math.max(0.12, (S.v * stance) / 2 + 0.03);
        const turn = S.last !== F.i || S.gap > per * 2;
        const need = Math.max(-along - reach, far - reach - 0.15, F.down > stance ? 0.005 : -1);
        let score = 0;
        if (turn && need > 0 && S.gap >= per * (far > 0.42 ? 0.55 : 0.85) && (!O.sw || O.sw.u > 0.3)) score = 1 + need + 0.1 * -along;
        else if (far > 0.55 && (!O.sw || O.sw.u > 0.2)) score = 5 + far;
        else if (far > 0.62) score = 5 + far;
        if (score > most) { most = score; pick = F; }
      }
      if (pick) {
        const O = pick.i ? A : B;
        // Keep the two feet half a cycle apart.
        const dur = O.sw ? clamp((1 - O.sw.u) * O.sw.dur + per, 0.2 - 0.02 * side, 0.36) : swing;
        lift(pick, S, dur, high);
      }
    } else if (!A.sw && !B.sw) {
      S.rest -= dt;
      let pick = null, worst = 0.16;
      for (const F of S.feet) {
        home(F.i, x, y, face, k, run, H);
        const err = hyp(F.x - H[0], F.y - H[1]) / k + Math.abs(wrap(F.yaw - face)) * 0.15;
        if (err > worst) { worst = err; pick = F; }
      }
      if (pick && (S.rest <= 0 || worst > 0.4)) { lift(pick, S, 0.22, 0.08); S.rest = 0.05; }
    }
  }

  const fwd = S.v > 0.5 ? (S.vx * Math.cos(face) + S.vy * Math.sin(face)) / (S.v * k) : 0;
  const kick = run * smooth(0.2, 0.8, fwd);
  for (const F of S.feet) {
    const W = F.sw;
    if (W) {
      W.u = Math.min(1, W.u + dt / W.dur);
      const u = W.u, left = (1 - u) * W.dur;
      if (u < 0.72 || !W.set) {
        // Lands ahead of where he will be.
        const lead = left + (W.short ? 0 : stance * 0.55 * smooth(0.3, 1.5, v));
        home(F.i, x + S.vx * lead, y + S.vy * lead, face, k, run, H);
        // Never past what the leg reaches when it lands.
        const lx = x + S.vx * left, ly = y + S.vy * left;
        let dx = H[0] - lx, dy = H[1] - ly;
        const d = hyp(dx, dy), most = (0.38 - 0.06 * side) * k;
        if (d > most) { dx *= most / d; dy *= most / d; }
        const g = W.set ? 1 - Math.exp(-dt * 25) : 1;
        W.set = true;
        let mx = (lx + dx - W.tx) * g, my = (ly + dy - W.ty) * g;
        // Never so fast that the foot jumps after it.
        const n = hyp(mx, my), cap = (8 * k * dt) / Math.max(0.2, u * u * (3 - 2 * u));
        if (g < 1 && n > cap) { mx *= cap / n; my *= cap / n; }
        W.tx += mx; W.ty += my;
      }
      // Off the turf and back onto it with no speed over the ground. At a
      // run the heel comes up behind before the foot swings through.
      const going = W.mx || W.my ? 1 : 0, lead0 = (0.03 + 0.07 * kick) * (1 - going);
      const w = clamp((u - lead0) / (0.92 - lead0), 0, 1);
      const t = w * w * (3 - 2 * w), t0 = u * u * (3 - 2 * u), m = w * (1 - w) * (1 - w);
      F.x = W.x + (W.tx - W.x) * t + W.mx * m; F.y = W.y + (W.ty - W.y) * t + W.my * m;
      const arc = Math.sin(Math.PI * (u + 0.4 * kick * u * (1 - u)));
      F.z = W.z * (1 - t0) + W.h * arc * (0.8 + 0.2 * arc);
      F.heel = W.heel * (1 - t0);
      F.yaw = W.yaw + wrap(face - W.yaw) * t0;
      F.pitch = W.pitch + (TOE - W.pitch) * t0 + 0.55 * kick * arc * arc;
      if (u >= 1) { F.x = W.tx; F.y = W.ty; F.z = 0; F.heel = 0; F.sw = null; F.down = 0; F.pitch = TOE; }
    } else {
      // The heel rises as he passes over the foot.
      const along = S.v > 0.5 ? ((F.x - x) * S.vx + (F.y - y) * S.vy) / (S.v * k) / k : 0;
      const want = 0.45 * smooth(-0.05, -0.35, along) * smooth(1, 4, S.v);
      const g = 1 - Math.exp(-dt * 20);
      F.heel += (want - F.heel) * g;
      F.pitch += (TOE + F.heel - F.pitch) * g;
    }
  }
  // Hips ride lower at a run, and dip over each planted foot.
  let z = 0.94 - 0.08 * run;
  for (const F of S.feet) if (!F.sw && moving) z -= 0.02 * run * Math.sin(Math.PI * clamp(F.down / stance, 0, 1));
  S.z = cut ? z : S.z + (z - S.z) * (1 - Math.exp(-dt * 12 * (0.3 + 0.7 * S.settle)));
  return S;
}

const shift = (a, d) => { a[2] += d; };

// Puts the stepped legs under J.
export function legsFree(S, J) {
  const k = J.k, c = Math.cos(S.hip), s = Math.sin(S.hip);
  J.hipRight = [s, -c, 0];
  const d = S.z * k - J.pelvis[2];
  // Wherever the drop had his hips, they come over the spot he is on.
  const left = 1 - smooth(0, 1, S.settle), ox = S.ox * left, oy = S.oy * left;
  const move = (a) => { a[0] += ox; a[1] += oy; shift(a, d); };
  for (const a of [J.pelvis, J.chest, J.neck, J.head]) move(a);
  for (const A of J.arms) { move(A.sh); move(A.elbow); move(A.hand); }
  const l1 = DIM.thigh * k, l2 = DIM.shin * k;
  for (const F of S.feet) {
    const L = J.legs[F.i], side = F.i ? -1 : 1;
    const hw = hyp(L.hip[0] - J.pelvis[0], L.hip[1] - J.pelvis[1]);
    L.hip = [J.pelvis[0] - s * side * hw, J.pelvis[1] + c * side * hw, J.pelvis[2] - 0.02 * k];
    // A rising heel lifts the ankle about the toe.
    const heel = 0.16 * (Math.sin(TOE + F.heel) - Math.sin(TOE));
    const tc = Math.cos(F.yaw), ts = Math.sin(F.yaw);
    const fwd = 0.16 * (Math.cos(TOE) - Math.cos(TOE + F.heel));
    const ax = L.hip[0], ay = L.hip[1], az = L.hip[2];
    let dx = F.x + tc * fwd * k - ax, dy = F.y + ts * fwd * k - ay, dz = (DIM.ankleZ + F.z + heel) * k - az;
    const far = hyp(dx, dy, dz) || 1e-6;
    // Eased into full stretch, so the knee does not snap straight.
    const soft = 0.93 * LEG * k, top = 0.995 * LEG * k;
    const n = Math.max(0.25 * k, far < soft ? far : soft + (top - soft) * (1 - Math.exp((soft - far) / (top - soft))));
    dx /= far; dy /= far; dz /= far;
    const on = (l1 * l1 - l2 * l2 + n * n) / (2 * n), out = Math.sqrt(Math.max(0, l1 * l1 - on * on));
    // The knee bends the way the hips and the toe point.
    let qx = c + tc - s * side * 0.3, qy = s + ts + c * side * 0.3, qz = 0.2;
    if (F.pole && left > 0) {
      const n0 = hyp(qx, qy, qz) || 1;
      qx = (qx / n0) * (1 - left) + F.pole[0] * left; qy = (qy / n0) * (1 - left) + F.pole[1] * left; qz = (qz / n0) * (1 - left) + F.pole[2] * left;
    }
    const dot = qx * dx + qy * dy + qz * dz;
    qx -= dx * dot; qy -= dy * dot; qz -= dz * dot;
    const ql = hyp(qx, qy, qz) || 1;
    qx /= ql; qy /= ql; qz /= ql;
    const X = ax + dx * n, Y = ay + dy * n, Z = az + dz * n;
    L.knee = [ax + dx * on + qx * out, ay + dy * on + qy * out, Math.max(0.05 * k, az + dz * on + qz * out)];
    L.ankle = [X, Y, Z];
    const tl = Math.cos(F.pitch) * 0.16 * k;
    L.toe = [X + tc * tl, Y + ts * tl, Math.max(0.03 * k, Z - Math.sin(F.pitch) * 0.16 * k)];
  }
  return J;
}

// ---- Trunk, in captured.js's points: [forward, right, up].

const yawOf = (P, l, r) => Math.atan2(P[r * 3] - P[l * 3], P[r * 3 + 1] - P[l * 3 + 1]);
function turnUpper(P, a) {
  const c = Math.cos(a), s = Math.sin(a), f0 = P[0], r0 = P[1];
  for (const i of UPPER) {
    const f = P[i * 3] - f0, r = P[i * 3 + 1] - r0;
    P[i * 3] = f0 + f * c + r * s; P[i * 3 + 1] = r0 - f * s + r * c;
  }
}
function turnHead(P, a) {
  const c = Math.cos(a), s = Math.sin(a);
  for (const i of [4, 5]) {
    const f = P[i * 3] - P[9], r = P[i * 3 + 1] - P[10];
    P[i * 3] = P[9] + f * c + r * s; P[i * 3 + 1] = P[10] - f * s + r * c;
  }
}
const headYaw = (P) => Math.atan2(-(P[16] - P[10]), P[15] - P[9]);
// Tips the trunk `f` radians forward and `r` to the right about the hips.
function tip(P, f, r) {
  const a = hyp(f, r);
  if (a < 1e-4) return;
  const uf = f / a, ur = r / a, c = Math.cos(a), s = Math.sin(a);
  for (const i of UPPER) {
    const df = P[i * 3] - P[0], dr = P[i * 3 + 1] - P[1], dz = P[i * 3 + 2] - P[2];
    const al = df * uf + dr * ur, m = al * c + dz * s - al;
    P[i * 3] += uf * m; P[i * 3 + 1] += ur * m; P[i * 3 + 2] = P[2] + dz * c - al * s;
  }
}
// Sets the trunk over the spot he stands on, hips square to `face`.
function center(P, build) {
  const f0 = P[0], r0 = P[1], dz = 0.93 - P[2];
  P[0] = 0; P[1] = 0; P[2] = 0.93;
  for (const i of UPPER) { P[i * 3] -= f0; P[i * 3 + 1] -= r0; P[i * 3 + 2] += dz; }
  const w = DIM.hipHalf * (0.9 + build.w * 0.1);
  for (let i = 0; i < 2; i++) {
    const b = (i ? 10 : 6) * 3, r = i ? w : -w;
    P.set([0, r, 0.91, 0.15, r, 0.5, 0, r, DIM.ankleZ, 0.15, r, 0.035], b);
  }
}

const put = (P, i, f, r, z) => { P[i * 3] = f; P[i * 3 + 1] = r; P[i * 3 + 2] = z; };

// An arm from shoulder `a` to a hand at (f, r, z), its elbow bent toward
// (hf, hr, hz).
function arm(P, a, f, r, z, hf, hr, hz) {
  const l1 = DIM.upperArm, l2 = DIM.foreArm, o = a * 3;
  let dx = f - P[o], dy = r - P[o + 1], dz = z - P[o + 2];
  const far = hyp(dx, dy, dz) || 1e-6;
  dx /= far; dy /= far; dz /= far;
  const n = clamp(far, 0.2, (l1 + l2) * 0.97);
  const on = (l1 * l1 - l2 * l2 + n * n) / (2 * n), out = Math.sqrt(Math.max(0, l1 * l1 - on * on));
  const dot = hf * dx + hr * dy + hz * dz;
  hf -= dx * dot; hr -= dy * dot; hz -= dz * dot;
  const hl = hyp(hf, hr, hz) || 1;
  put(P, a + 1, P[o] + dx * on + (hf / hl) * out, P[o + 1] + dy * on + (hr / hl) * out, P[o + 2] + dz * on + (hz / hl) * out);
  put(P, a + 2, P[o] + dx * n, P[o + 1] + dy * n, P[o + 2] + dz * n);
  put(P, a + 3, P[o + 6] + (P[o + 6] - P[o + 3]) * 0.3, P[o + 7] + (P[o + 7] - P[o + 4]) * 0.3, P[o + 8] + (P[o + 8] - P[o + 5]) * 0.3);
}

// Keeps the turn of his chest from his hips `want` radians, no faster than
// a trunk turns.
function turnChest(S, want, dt, cut, gain, most) {
  S.twist = cut || !S.turned ? want : S.twist + clamp((want - S.twist) * (1 - Math.exp(-dt * gain)), -most * dt, most * dt);
  S.turned = true;
  return S.twist;
}
function turnLook(S, want, dt, cut) {
  S.look = cut || S.look === null ? want : S.look + clamp((want - S.look) * (1 - Math.exp(-dt * 18)), -14 * dt, 14 * dt);
  return S.look;
}

// Builds the trunk and arms of a man with the ball: up in both hands while
// he looks to throw, tucked with the other arm pumping once he runs.
// `carry` is motion.js's CARRY. (x, y) is where he stands.
export function trunkFree(S, P, B, face, build, carry, x, y, dt, cut) {
  center(P, build);
  const tuck = smooth(0, 1, B.carry), run = B.run * (1 - tuck);
  const look = clamp(wrap(B.look - face), -2.2, 2.2);
  // How far the right foot is ahead of the left, for the swing of his arms.
  const c = Math.cos(face), s = Math.sin(face), [L, R] = S.feet;
  const stride = S.on ? clamp(((R.x - L.x) * c + (R.y - L.y) * s) / 0.9, -1, 1) * smooth(1, 4, S.v) : 0;
  S.stride = cut ? stride : S.stride + (stride - S.stride) * (1 - Math.exp(-dt * 18));
  const u = S.stride;
  const twist = turnChest(S, clamp(look * 0.55, -0.85, 0.85) + carry.twist * (1 - 0.7 * B.run) * (1 - tuck) + 0.08 * u * (0.4 + 0.6 * tuck), dt, cut, 14, 12);
  const z = 0.93 + DIM.torso, w = DIM.shHalf * build.w;
  put(P, 1, 0, 0, z); put(P, 2, 0, 0, z + DIM.neck);
  put(P, 3, 0, 0, z + DIM.neck + DIM.head); put(P, 4, 0, 0, z + DIM.neck + DIM.head + 0.15); put(P, 5, 0.1, 0, z + DIM.neck + DIM.head);
  put(P, 14, 0, -w, z - 0.03); put(P, 18, 0, w, z - 0.03);
  // The ball rides a little nearer his middle at a run.
  const [cf, cr, cz] = carry.at, [af, ar, az] = carry.across, nf = 0.72 * carry.along;
  const bf = cf + 0.07 + 0.03 * run, br = cr - 0.12 * run, bz = cz - 0.02 - 0.05 * run + 0.012 * Math.abs(u);
  const mix = (p, q) => p + (q - p) * tuck;
  arm(P, 14, mix(bf + af - nf, 0.1 + 0.27 * u), mix(br - ar, -0.27 + 0.06 * Math.max(0, u)), mix(bz - az - nf, 1.12 + 0.2 * u), mix(0.1, -0.6), mix(-0.6, -0.5), -1);
  arm(P, 18, mix(bf - af + nf, 0.2), mix(br + ar, 0.17), mix(bz + az + nf, 1.2 + 0.015 * u), mix(0.05, -0.3), mix(0.7, 0.8), -1);
  turnUpper(P, twist);
  const lf = B.lean[0] * c + B.lean[1] * s, lr = B.lean[0] * s - B.lean[1] * c;
  tip(P, 0.1 + lf * 0.8, lr * 0.8);
  // His head stays nearer level than his trunk.
  for (const i of [3, 4, 5]) { P[i * 3] -= (P[6] * 0.25) * (i === 4 ? 1.6 : 1); P[i * 3 + 1] -= (P[7] * 0.25) * (i === 4 ? 1.6 : 1); }
  const head = turnLook(S, twist + clamp(look - twist, -1.25, 1.25), dt, cut);
  turnHead(P, wrap(head - headYaw(P)));
  return P;
}

// Shapes the recorded throw `P` for a man whose hips point `face`.
// `t` is seconds from the release.
export function throwFree(S, P, B, face, build, t, dt, cut) {
  center(P, build);
  const T = B.shape, c = Math.cos(face), s = Math.sin(face);
  const body = (x, y) => [x * c + y * s, x * s - y * c];
  // The take turns well past the target at the release; bring it back.
  const trim = -0.3 * smooth(-0.12, 0.02, t) - 0.35 * smooth(0.05, 0.3, t) * (T ? T.k : 0);
  const want = clamp(wrap(B.aim - face), -1.15, 1.15);
  S.aim = cut || !S.throwing ? want : S.aim + clamp((want - S.aim) * (1 - Math.exp(-dt * 40)), -22 * dt, 22 * dt);
  S.throwing = true;
  const own = yawOf(P, 14, 18);
  // No trunk twists much past a quarter turn.
  const raw = own + S.aim + trim, held = clamp(raw, -1.2, 1.1);
  turnUpper(P, held - own);
  S.twist = held; S.turned = true;
  const [lf, lr] = body(B.lean[0] * 0.7, B.lean[1] * 0.7);
  let f = lf, r = lr;
  if (T) {
    const post = smooth(-0.1, 0.2, t);
    const [af, ar] = body(Math.cos(B.aim), Math.sin(B.aim));
    // With the flow he drives through; across his body he falls away to
    // his left; drifting back he throws off his back foot.
    const drive = (0.12 * T.flow - 0.04 * T.across - 0.2 * T.back) * (0.4 + 0.6 * post);
    const away = 0.16 * T.across * (0.5 + 0.5 * post);
    f += af * drive + ar * away; r += ar * drive - af * away;
  }
  tip(P, f, r);
  const chest = yawOf(P, 14, 18);
  const look = turnLook(S, chest + clamp(wrap(B.aim - face - chest), -1.25, 1.25), dt, cut);
  turnHead(P, wrap(look - headYaw(P)));
  return P;
}

// Eases from one trunk to the next when what he does changes. The
// difference is kept in the field's frame, so turning hips do not drag it.
export function easeFree(S, P, kind, face, dt, cut, over) {
  const c = Math.cos(face), s = Math.sin(face);
  if (cut) S.fade = 1;
  else if (S.has && kind !== S.kind) {
    for (const i of UPPER) {
      const o = i * 3, f = P[o], r = P[o + 1];
      S.off[o] = S.was[o] - (f * c + r * s); S.off[o + 1] = S.was[o + 1] - (f * s - r * c); S.off[o + 2] = S.was[o + 2] - P[o + 2];
    }
    // Arms are eased from their shoulders, bone by bone.
    for (const a of [14, 18]) for (let j = 3; j >= 1; j--) for (let q = 0; q < 3; q++) S.off[(a + j) * 3 + q] -= S.off[(a + j - 1) * 3 + q];
    S.fade = 0; S.over = over;
  }
  S.kind = kind;
  if (S.fade < 1) {
    S.fade = Math.min(1, S.fade + dt / S.over);
    const k = 1 - smooth(0, 1, S.fade);
    let x = 0, y = 0, z = 0;
    for (const i of UPPER) {
      const o = i * 3;
      if (!((i > 14 && i < 18) || i > 18)) x = y = z = 0;
      x += S.off[o] * k; y += S.off[o + 1] * k; z += S.off[o + 2] * k;
      if (i === 15 || i === 16 || i === 19 || i === 20) {
        // A bone swings round from where it pointed.
        const b = o - 3, ox = S.off[o] * k, oy = S.off[o + 1] * k;
        let f = P[o] - (P[b] - (x - ox) * c - (y - oy) * s), r = P[o + 1] - (P[b + 1] - (x - ox) * s + (y - oy) * c), h = P[o + 2] - (P[b + 2] - (z - S.off[o + 2] * k));
        const len = hyp(f, r, h);
        f += ox * c + oy * s; r += ox * s - oy * c; h += S.off[o + 2] * k;
        const n = len / (hyp(f, r, h) || 1);
        P[o] = P[b] + f * n; P[o + 1] = P[b + 1] + r * n; P[o + 2] = P[b + 2] + h * n;
        continue;
      }
      P[o] += x * c + y * s; P[o + 1] += x * s - y * c; P[o + 2] += z;
    }
  }
  for (const i of UPPER) { const o = i * 3, f = P[o], r = P[o + 1]; S.was[o] = f * c + r * s; S.was[o + 1] = f * s - r * c; S.was[o + 2] = P[o + 2]; }
  S.has = true;
  return P;
}

// Takes up the trunk as it was last drawn in `face`'s frame.
export function seedFree(S, P, face) {
  const c = Math.cos(face), s = Math.sin(face);
  for (const i of UPPER) {
    const f = P[i * 3] - P[0], r = P[i * 3 + 1] - P[1];
    S.was[i * 3] = f * c + r * s; S.was[i * 3 + 1] = f * s - r * c; S.was[i * 3 + 2] = P[i * 3 + 2] - P[2] + 0.93;
  }
  S.twist = yawOf(P, 14, 18); S.turned = true; S.look = headYaw(P);
  S.has = true; S.kind = "seed"; S.fade = 1;
}

// Writes the legs J was drawn with back into the points, so that whatever
// follows eases on from them.
export function keepFree(S, P, J, x, y, face) {
  const k = J.k, c = Math.cos(face), s = Math.sin(face);
  const put = (i, a) => { const dx = (a[0] - x) / k, dy = (a[1] - y) / k; P[i * 3] = dx * c + dy * s; P[i * 3 + 1] = dx * s - dy * c; P[i * 3 + 2] = a[2] / k; };
  const dz = J.pelvis[2] / k - P[2];
  P[2] += dz;
  for (const i of UPPER) P[i * 3 + 2] += dz;
  J.legs.forEach((L, i) => { const b = i ? 10 : 6; put(b, L.hip); put(b + 1, L.knee); put(b + 2, L.ankle); put(b + 3, L.toe); });
  S.face = face;
}

// Seen from his own helmet, a change of gait under him (from dropping back
// to going across) threw his whole body up and down, and the ball with it.
// While `on`, his hips keep to `level` (in his own size) and come to it
// gently from `was`, where they were drawn. Leaving, what is left of that
// dies away. `H` is kept from frame to frame, or null to begin.
// `jointed(a, b, m, l1, l2)` bends a leg. Returns H, or null once done.
export function levelFree(H, J, on, level, was, dt, jointed) {
  const k = J.k, z = J.pelvis[2] / k;
  if (!H) { if (!on) return null; H = { z: was ?? z, d: 0 }; }
  if (on) H.z += clamp((level - H.z) * (1 - Math.exp(-dt * 6)), -0.3 * dt, 0.3 * dt);
  H.d = on ? H.z - z : H.d * Math.exp(-dt * 10);
  if (!on) { H.z = z + H.d; if (Math.abs(H.d) < 1e-3) return null; }
  const d = H.d * k;
  for (const a of [J.pelvis, J.chest, J.neck, J.head]) shift(a, d);
  for (const A of J.arms) { shift(A.sh, d); shift(A.elbow, d); shift(A.hand, d); }
  for (const L of J.legs) {
    shift(L.hip, d);
    const a = L.ankle, [knee, got] = jointed(L.hip, a, L.knee, DIM.thigh * k, DIM.shin * k);
    L.toe = [L.toe[0] + got[0] - a[0], L.toe[1] + got[1] - a[1], Math.max(0.03 * k, L.toe[2] + got[2] - a[2])];
    L.knee = knee; L.ankle = got;
  }
  return H;
}
