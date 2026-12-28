import { DIM } from "./rig.js";

// Footwork made in code, for what the recorded takes were only walked at:
// a defender's backpedal and shuffle and a quarterback's drop. The foot on
// the turf goes back under him exactly as fast as he covers ground, along
// the way he is actually going, so it stays where it was put. Also the
// quarterback's base through a throw, and a short hold on a runner's
// planted foot.
//
// Points are captured.js's 22, in his own space: [forward, right, up].

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const LEG = DIM.thigh + DIM.shin;
const UPPER = [1, 2, 3, 4, 5, 14, 15, 16, 17, 18, 19, 20, 21];
const set = (P, i, f, r, z) => {
  P[i * 3] = f;
  P[i * 3 + 1] = r;
  P[i * 3 + 2] = z;
};

// hips: how high his hips ride. wide: half the width of his base. cycle:
// ground a cycle covers at a walk, and per yard a second more. down: the
// share of a cycle a foot is on the turf, slow and fast. most: the farthest
// a planted foot travels under him. lift: how high a stepping foot comes.
const STYLES = {
  pedal: { hips: 0.85, wide: 0.15, cycle: [0.85, 0.3], down: [0.55, 0.36], most: 0.62, lift: [0.08, 0.15], bob: 0.018, ahead: 0.06 },
  back: { hips: 0.95, wide: 0.13, cycle: [1.0, 0.32], down: [0.58, 0.36], most: 0.66, lift: [0.08, 0.16], bob: 0.02, ahead: 0.03 },
  side: { hips: 0.92, wide: 0.27, cycle: [0.75, 0.14], down: [0.5, 0.46], most: 0.56, lift: [0.13, 0.19], bob: 0.02, ahead: 0.02 },
  drop: { hips: 0.955, wide: 0.15, cycle: [1.05, 0.3], down: [0.55, 0.36], most: 0.62, lift: [0.09, 0.15], bob: 0.012, ahead: 0 },
};

// How a style is stepped at `sp` yards a second (of his size).
export function stepsAt(style, sp) {
  const S = STYLES[style];
  const q = smooth(1, 4.5, sp);
  const cycle = Math.min(2.8, S.cycle[0] + S.cycle[1] * sp);
  const down = Math.min(S.down[0] + (S.down[1] - S.down[0]) * q, S.most / cycle);
  return { cycle, down, lift: S.lift[0] + (S.lift[1] - S.lift[0]) * q };
}

// One leg of the points: hip, ankle and the way the knee bends.
function legTo(P, i, hip, ankle, pole, toeYaw, pitch) {
  const b = i ? 10 : 6;
  let dx = ankle[0] - hip[0];
  let dy = ankle[1] - hip[1];
  let dz = ankle[2] - hip[2];
  const far = Math.hypot(dx, dy, dz) || 1e-6;
  const d = clamp(far, 0.2, LEG - 0.004);
  dx /= far;
  dy /= far;
  dz /= far;
  const on = (DIM.thigh * DIM.thigh - DIM.shin * DIM.shin + d * d) / (2 * d);
  const out = Math.sqrt(Math.max(0, DIM.thigh * DIM.thigh - on * on));
  const dot = pole[0] * dx + pole[1] * dy + pole[2] * dz;
  let px = pole[0] - dx * dot;
  let py = pole[1] - dy * dot;
  let pz = pole[2] - dz * dot;
  const pl = Math.hypot(px, py, pz) || 1;
  px /= pl;
  py /= pl;
  pz /= pl;
  const a = [hip[0] + dx * d, hip[1] + dy * d, hip[2] + dz * d];
  set(P, b, hip[0], hip[1], hip[2]);
  set(P, b + 1, hip[0] + dx * on + px * out, hip[1] + dy * on + py * out, hip[2] + dz * on + pz * out);
  set(P, b + 2, a[0], a[1], a[2]);
  // (toeYaw: radians to his left.)
  const c = Math.cos(pitch) * 0.16;
  set(P, b + 3, a[0] + Math.cos(toeYaw) * c, a[1] - Math.sin(toeYaw) * c, a[2] - Math.sin(pitch) * 0.16);
}

// Moves the trunk so that the hips are drawn at height `z` (place() hangs
// them just under the pelvis point).
function seat(P, z) {
  const dz = z - P[2];
  P[2] = z;
  for (const i of UPPER) P[i * 3 + 2] += dz;
}

// Puts stepping legs under the trunk of P. ph: cycles gone. way: [forward,
// right] unit direction of travel. open: radians his hips are turned to his
// left.
export function stepLegs(P, style, ph, sp, way, build, open = 0) {
  const S = STYLES[style];
  const c = Math.cos(open);
  const s = Math.sin(open);
  const hipW = DIM.hipHalf * (0.9 + build.w * 0.1);
  // (Going across his hips a foot travels less, and his base is never so
  // narrow that the feet meet.)
  const lateral = Math.abs(way[0] * s + way[1] * c);
  const at = stepsAt(style, sp);
  const { cycle, lift } = at;
  const down = Math.min(at.down, 0.56 / Math.max(1e-3, cycle * lateral));
  const half = (cycle * down) / 2;
  const wide = Math.max(S.wide, half * lateral + 0.07);
  const feet = [];
  for (let i = 0; i < 2; i++) {
    const side = i ? 1 : -1;
    const u = (((ph + i * 0.5) % 1) + 1) % 1;
    let along;
    let up = 0;
    let pitch = 0.32;
    if (u < down) {
      along = half - (2 * half * u) / down;
      pitch += 0.25 * smooth(0.7, 1, u / down);
    } else {
      const t = (u - down) / (1 - down);
      // (Leaving and meeting the turf at the speed it stood at, so it
      // travels only once it is up.)
      const m = -0.6 * cycle * (1 - down);
      const e = t * t * (3 - 2 * t);
      along = -half + 2 * half * e + m * t * (1 - t) * (1 - 2 * t);
      up = lift * Math.pow(Math.sin(Math.PI * t), 0.7);
      pitch += 0.25 * (1 - t) + 0.3 * Math.sin(Math.PI * t);
    }
    const bf = S.ahead;
    const br = side * wide;
    feet.push({ f: bf * c + br * s + way[0] * along, r: -bf * s + br * c + way[1] * along, z: DIM.ankleZ + up, pitch, side });
  }
  let z = S.hips + S.bob * Math.cos(4 * Math.PI * (ph - down - (1 - down) / 2));
  const hipAt = (side) => [P[0] + side * hipW * s, P[1] + side * hipW * c];
  for (const F of feet) {
    const [hf, hr] = hipAt(F.side);
    const flat = Math.hypot(F.f - hf, F.r - hr);
    const reach = LEG * 0.985;
    z = Math.min(z, F.z + 0.02 + Math.sqrt(Math.max(0.2, reach * reach - flat * flat)));
  }
  seat(P, z);
  feet.forEach((F, i) => {
    const [hf, hr] = hipAt(F.side);
    const out = F.side * (style === "side" ? 0.35 : 0.18);
    legTo(P, i, [hf, hr, z - 0.02], [F.f, F.r, F.z], [c + out * s, -s + out * c, 0.15], open - F.side * 0.15, F.pitch);
  });
  return P;
}

// Turns the swing of a forward stride `a` radians to his left, toward the
// way he is going.
export function turnStride(P, a) {
  if (Math.abs(a) < 1e-3) return P;
  const c = Math.cos(a);
  const s = Math.sin(a);
  for (const b of [6, 10]) {
    const tf = P[(b + 3) * 3] - P[(b + 2) * 3];
    const tr = P[(b + 3) * 3 + 1] - P[(b + 2) * 3 + 1];
    for (const i of [b + 1, b + 2]) {
      const f = P[i * 3] - P[b * 3];
      const r = P[i * 3 + 1] - P[b * 3 + 1];
      P[i * 3] = P[b * 3] + f * c + r * s;
      P[i * 3 + 1] = P[b * 3 + 1] - f * s + r * c;
    }
    P[(b + 3) * 3] = P[(b + 2) * 3] + tf;
    P[(b + 3) * 3 + 1] = P[(b + 2) * 3 + 1] + tr;
  }
  return P;
}

// The quarterback's base through a throw. `t` is seconds from the ball
// leaving his hand. The front foot strides at the target as the arm comes
// through, the hips open ahead of the shoulders, his weight goes over the
// front knee and the back foot comes through after.
export function throwBase(P, t, build) {
  const stride = smooth(-0.1, 0.04, t);
  const shift = smooth(-0.04, 0.3, t);
  const through = smooth(0.14, 0.42, t);
  const open = -0.75 + 1.25 * smooth(-0.1, 0.16, t);
  // (How high the take's hips are drawn, before they are replaced.)
  const low = Math.min(P[8 * 3 + 2], P[12 * 3 + 2]);
  let drop = Infinity;
  for (const b of [6, 10]) {
    const l1 = Math.hypot(P[(b + 1) * 3] - P[b * 3], P[(b + 1) * 3 + 1] - P[b * 3 + 1], P[(b + 1) * 3 + 2] - P[b * 3 + 2]) || 1;
    const l2 = Math.hypot(P[(b + 2) * 3] - P[(b + 1) * 3], P[(b + 2) * 3 + 1] - P[(b + 1) * 3 + 1], P[(b + 2) * 3 + 2] - P[(b + 1) * 3 + 2]) || 1;
    const z = P[2] - 0.02 + ((P[(b + 1) * 3 + 2] - P[b * 3 + 2]) / l1) * DIM.thigh + ((P[(b + 2) * 3 + 2] - P[(b + 1) * 3 + 2]) / l2) * DIM.shin;
    drop = Math.min(drop, z);
  }
  const drawn = P[2] + low - drop;
  const z = Math.min(drawn, 0.95 - 0.035 * stride + 0.02 * through);
  seat(P, z);
  const f0 = -0.06 + 0.2 * shift;
  const move = f0 - P[0];
  P[0] = f0;
  for (const i of UPPER) P[i * 3] += move;
  const c = Math.cos(open);
  const s = Math.sin(open);
  const hipW = DIM.hipHalf * (0.9 + build.w * 0.1);
  const A = DIM.ankleZ;
  const front = [0.02 + 0.4 * stride, -0.14, A + 0.07 * Math.sin(Math.PI * stride)];
  const back = [-0.24 + 0.5 * through, 0.17 - 0.03 * through, A + 0.05 * shift * (1 - through) + 0.1 * Math.sin(Math.PI * through)];
  [front, back].forEach((F, i) => {
    const side = i ? 1 : -1;
    const yaw = i ? -1.0 + 0.9 * through : -0.15;
    legTo(P, i, [P[0] + side * hipW * s, P[1] + side * hipW * c, z - 0.02], F, [c, -s + side * 0.15, 0.15], yaw, i ? 0.32 + 0.55 * shift * (1 - 0.6 * through) : 0.32);
  });
  return P;
}

// A runner's foot that is down stays where it came down, for as long as
// that is near where his stride has it. `st` is kept per man; `solve(hip,
// ankle, knee, l1, l2)` bends the leg.
const PLANT = { on: 0.1, off: 0.125, most: 0.22, lets: 14 };
export function plantFeet(J, st, on, dt, solve) {
  const k = J.k;
  for (let i = 0; i < 2; i++) {
    const L = J.legs[i];
    const F = st[i] || (st[i] = { held: false, x: 0, y: 0, ox: 0, oy: 0 });
    const z = L.ankle[2] / k;
    if (F.held) {
      const ox = F.x - L.ankle[0];
      const oy = F.y - L.ankle[1];
      const far = Math.hypot(L.hip[0] - F.x, L.hip[1] - F.y, L.hip[2] - L.ankle[2]);
      if (!on || z > PLANT.off || Math.hypot(ox, oy) > PLANT.most * k || far > (LEG - 0.005) * k) F.held = false;
      else [F.ox, F.oy] = [ox, oy];
    } else {
      const keep = Math.exp(-dt * PLANT.lets);
      F.ox *= keep;
      F.oy *= keep;
      if (on && dt > 0 && z < PLANT.on) {
        F.held = true;
        F.x = L.ankle[0] + F.ox;
        F.y = L.ankle[1] + F.oy;
      }
    }
    if (Math.abs(F.ox) + Math.abs(F.oy) < 1e-4) continue;
    const [mid, got] = solve(L.hip, [L.ankle[0] + F.ox, L.ankle[1] + F.oy, L.ankle[2]], L.knee, DIM.thigh * k, DIM.shin * k);
    L.toe = [L.toe[0] + got[0] - L.ankle[0], L.toe[1] + got[1] - L.ankle[1], Math.max(0.03 * k, L.toe[2] + got[2] - L.ankle[2])];
    [L.knee, L.ankle] = [mid, got];
  }
}
