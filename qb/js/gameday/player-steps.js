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
  // (A quarterback's drop: short quick steps under hips that stay level.)
  drop: { hips: 0.945, wide: 0.13, cycle: [0.9, 0.17], down: [0.58, 0.46], most: 0.58, lift: [0.06, 0.1], bob: 0.008, ahead: 0, cap: 1.5 },
};

// Ground a cycle of a style covers at `sp` yards a second (of his size).
export function cycleAt(style, sp) {
  const S = STYLES[style];
  return Math.min(S.cap || 2.8, S.cycle[0] + S.cycle[1] * sp);
}

// One leg of the points: hip (hf, hr, hz), ankle (af, ar, az) and the way
// the knee bends (qf, qr, qz).
function legTo(P, i, hf, hr, hz, af, ar, az, qf, qr, qz, toeYaw, pitch) {
  const b = i ? 10 : 6;
  let dx = af - hf;
  let dy = ar - hr;
  let dz = az - hz;
  const far = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
  const d = clamp(far, 0.2, LEG - 0.004);
  dx /= far;
  dy /= far;
  dz /= far;
  const on = (DIM.thigh * DIM.thigh - DIM.shin * DIM.shin + d * d) / (2 * d);
  const out = Math.sqrt(Math.max(0, DIM.thigh * DIM.thigh - on * on));
  const dot = qf * dx + qr * dy + qz * dz;
  let px = qf - dx * dot;
  let py = qr - dy * dot;
  let pz = qz - dz * dot;
  const pl = Math.sqrt(px * px + py * py + pz * pz) || 1;
  px /= pl;
  py /= pl;
  pz /= pl;
  const f = hf + dx * d;
  const r = hr + dy * d;
  const z = hz + dz * d;
  set(P, b, hf, hr, hz);
  set(P, b + 1, hf + dx * on + px * out, hr + dy * on + py * out, hz + dz * on + pz * out);
  set(P, b + 2, f, r, z);
  // (toeYaw: radians to his left.)
  const c = Math.cos(pitch) * 0.16;
  set(P, b + 3, f + Math.cos(toeYaw) * c, r - Math.sin(toeYaw) * c, z - Math.sin(pitch) * 0.16);
}

// Moves the trunk so that the hips are drawn at height `z` (place() hangs
// them just under the pelvis point).
function seat(P, z) {
  const dz = z - P[2];
  P[2] = z;
  for (let n = 0; n < UPPER.length; n++) P[UPPER[n] * 3 + 2] += dz;
}

const FEET = [new Float64Array(4), new Float64Array(4)];

// Puts stepping legs under the trunk of P. ph: cycles gone. way: radians
// to his left that he travels. open: radians his hips are turned to his
// left.
export function stepLegs(P, style, ph, sp, way, build, open = 0) {
  if (style === "drop") return dropLegs(P, ph, sp, way, build, open);
  const S = STYLES[style];
  const wf = Math.cos(way);
  const wr = -Math.sin(way);
  const c = Math.cos(open);
  const s = Math.sin(open);
  const hipW = DIM.hipHalf * (0.9 + build.w * 0.1);
  const q = smooth(1, 4.5, sp);
  const cycle = cycleAt(style, sp);
  const lift = S.lift[0] + (S.lift[1] - S.lift[0]) * q;
  // (Going across his hips a foot travels less, and his base is never so
  // narrow that the feet meet.)
  const lateral = Math.abs(wf * s + wr * c);
  const down = Math.min(S.down[0] + (S.down[1] - S.down[0]) * q, S.most / cycle, 0.56 / Math.max(1e-3, cycle * lateral));
  const half = (cycle * down) / 2;
  const wide = Math.max(S.wide, half * lateral + 0.07);
  let z = S.hips + S.bob * Math.cos(4 * Math.PI * (ph - down - (1 - down) / 2));
  const reach = LEG * 0.985;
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
      const arc = Math.sin(Math.PI * t);
      along = -half + 2 * half * e + m * t * (1 - t) * (1 - 2 * t);
      up = lift * Math.pow(arc, 0.7);
      pitch += 0.25 * (1 - t) + 0.3 * arc;
    }
    const F = FEET[i];
    const br = side * wide;
    F[0] = S.ahead * c + br * s + wf * along;
    F[1] = -S.ahead * s + br * c + wr * along;
    F[2] = DIM.ankleZ + up;
    F[3] = pitch;
    const df = F[0] - (P[0] + side * hipW * s);
    const dr = F[1] - (P[1] + side * hipW * c);
    z = Math.min(z, F[2] + 0.02 + Math.sqrt(Math.max(0.2, reach * reach - (df * df + dr * dr))));
  }
  seat(P, z);
  for (let i = 0; i < 2; i++) {
    const F = FEET[i];
    const side = i ? 1 : -1;
    const out = side * (style === "side" ? 0.35 : 0.18);
    legTo(P, i, P[0] + side * hipW * s, P[1] + side * hipW * c, z - 0.02, F[0], F[1], F[2], c + out * s, -s + out * c, 0.15, open - side * 0.15, F[3]);
  }
  return P;
}

// How far a quarterback's hips turn under him in the drop (radians to his
// left): toward the line he travels, opening to his throwing side.
export function dropOpen(way) {
  // (The turn that would put his back to the way he goes.)
  const line = Math.atan2(Math.sin(way - Math.PI), Math.cos(way - Math.PI));
  return clamp(line * 0.7 - 0.2, -0.6, 0.35);
}

// The drop. One gait backward and sideways: the feet stay inside what the
// legs reach from one hip height, the swinging foot never goes past where
// it lands, and across his hips one foot passes in front of the other.
function dropLegs(P, ph, sp, way, build, open) {
  const S = STYLES.drop;
  const wf = Math.cos(way);
  const wr = -Math.sin(way);
  const c = Math.cos(open);
  const s = Math.sin(open);
  const hipW = DIM.hipHalf * (0.9 + build.w * 0.1);
  const q = smooth(1, 4.5, sp);
  const cycle = cycleAt("drop", sp);
  const down = S.down[0] + (S.down[1] - S.down[0]) * q;
  // (At speed a planted foot gives a little ground, so that one foot is
  // nearly always down.)
  // How far his way lies across his hips: there the foot that leads goes
  // behind and the other passes in front of it, in shorter steps.
  const lat = wf * s + wr * c;
  const half = (Math.min(S.most, cycle * down) / 2) * (0.5 + 0.5 * smooth(0.2, 1.2, sp)) * (1 - 0.3 * lat * lat);
  const lift = (S.lift[0] + (S.lift[1] - S.lift[0]) * q) * smooth(0.2, 1.2, sp);
  const stagger = 0.15 * lat;
  const wide = S.wide - 0.03 * lat * lat;
  const z = S.hips + S.bob * Math.cos(4 * Math.PI * (ph - down - (1 - down) / 2)) * q;
  const reach = LEG * 0.985;
  const f0 = P[0];
  const r0 = P[1];
  seat(P, z);
  for (let i = 0; i < 2; i++) {
    const side = i ? 1 : -1;
    const u = (((ph + i * 0.5) % 1) + 1) % 1;
    let along;
    let up = 0;
    let pitch = 0.32;
    if (u < down) {
      along = half - (2 * half * u) / down;
      pitch += 0.2 * smooth(0.7, 1, u / down);
    } else {
      const t = (u - down) / (1 - down);
      const arc = Math.sin(Math.PI * t);
      along = -half + 2 * half * (t * t * (3 - 2 * t));
      up = lift * Math.pow(arc, 0.8);
      pitch += 0.2 * (1 - t) + 0.25 * arc;
    }
    const hf = f0 + side * hipW * s;
    const hr = r0 + side * hipW * c;
    const af = -side * stagger;
    const ar = side * (wide - hipW);
    let df = af * c + ar * s + wf * along;
    let dr = -af * s + ar * c + wr * along;
    const hz = z - 0.02;
    let az = DIM.ankleZ + up;
    let far = Math.sqrt(df * df + dr * dr);
    if (far > 0.4) {
      df *= 0.4 / far;
      dr *= 0.4 / far;
      far = 0.4;
    }
    // (Past what a leg reaches, the heel comes up; the hips stay.)
    const floorZ = hz - Math.sqrt(Math.max(0.2, reach * reach - far * far));
    if (floorZ > az) {
      pitch += Math.min(0.5, (floorZ - az) * 8);
      az = floorZ;
    }
    const out = side * 0.18;
    legTo(P, i, hf, hr, hz, hf + df, hr + dr, az, c + out * s, -s + out * c, 0.15, open - side * 0.15, pitch);
  }
  return P;
}

// Turns the swing of a forward stride `a` radians to his left, toward the
// way he is going.
export function turnStride(P, a) {
  if (Math.abs(a) < 1e-3) return P;
  const c = Math.cos(a);
  const s = Math.sin(a);
  for (let b = 18; b <= 30; b += 12) {
    const tf = P[b + 9] - P[b + 6];
    const tr = P[b + 10] - P[b + 7];
    for (let i = b + 3; i <= b + 6; i += 3) {
      const f = P[i] - P[b];
      const r = P[i + 1] - P[b + 1];
      P[i] = P[b] + f * c + r * s;
      P[i + 1] = P[b + 1] - f * s + r * c;
    }
    P[b + 9] = P[b + 6] + tf;
    P[b + 10] = P[b + 7] + tr;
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
    legTo(P, i, P[0] + side * hipW * s, P[1] + side * hipW * c, z - 0.02, F[0], F[1], F[2], c, -s + side * 0.15, 0.15, yaw, i ? 0.32 + 0.55 * shift * (1 - 0.6 * through) : 0.32);
  });
  return P;
}

// A runner's foot that is down stays where it came down, for as long as
// that is near where his stride has it. `st` is kept per man.
// `drags`: a foot that has gone as far as it can while still down is
// dragged at that limit and stays held, so it never stops and goes and
// stops again in one step.
const PLANT = { on: 0.1, off: 0.125, most: 0.22, lets: 14 };
export function plantFeet(J, st, on, dt, drags = false) {
  const k = J.k;
  const l1 = DIM.thigh * k;
  const l2 = DIM.shin * k;
  for (let i = 0; i < 2; i++) {
    const L = J.legs[i];
    const A = L.ankle, H = L.hip, K = L.knee;
    const F = st[i] || (st[i] = { held: false, x: 0, y: 0, ox: 0, oy: 0 });
    const z = A[2] / k;
    if (drags && F.held && on && z <= PLANT.off) {
      let ox = F.x - A[0];
      let oy = F.y - A[1];
      const most = PLANT.most * k;
      const o = Math.hypot(ox, oy);
      if (o > most) {
        ox *= most / o;
        oy *= most / o;
      }
      const hz = H[2] - A[2];
      const far = (LEG - 0.01) * k;
      const flat = Math.sqrt(Math.max(0, far * far - hz * hz));
      // (Never nearer his hip than the stride itself has the foot.)
      const lim = Math.max(flat, Math.hypot(A[0] - H[0], A[1] - H[1]));
      const hx = A[0] + ox - H[0];
      const hy = A[1] + oy - H[1];
      const h = Math.hypot(hx, hy);
      if (h > lim) {
        ox = H[0] + (hx * lim) / h - A[0];
        oy = H[1] + (hy * lim) / h - A[1];
      }
      [F.x, F.y, F.ox, F.oy] = [A[0] + ox, A[1] + oy, ox, oy];
    } else if (F.held) {
      const ox = F.x - A[0];
      const oy = F.y - A[1];
      const hx = H[0] - F.x, hy = H[1] - F.y, hz = H[2] - A[2];
      const most = PLANT.most * k, far = (LEG - 0.005) * k;
      if (!on || z > PLANT.off || ox * ox + oy * oy > most * most || hx * hx + hy * hy + hz * hz > far * far) F.held = false;
      else {
        F.ox = ox;
        F.oy = oy;
      }
    } else {
      if (F.ox !== 0 || F.oy !== 0) {
        const keep = Math.exp(-dt * PLANT.lets);
        F.ox *= keep;
        F.oy *= keep;
      }
      if (on && dt > 0 && z < PLANT.on) {
        F.held = true;
        F.x = A[0] + F.ox;
        F.y = A[1] + F.oy;
      }
    }
    if (Math.abs(F.ox) + Math.abs(F.oy) < 1e-4) continue;
    // The leg bent to the held spot, the knee on the side it was.
    let ux = A[0] + F.ox - H[0], uy = A[1] + F.oy - H[1], uz = A[2] - H[2];
    const far = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1e-6;
    const d = clamp(far, Math.abs(l1 - l2) + 1e-4, l1 + l2 - 1e-4);
    ux /= far;
    uy /= far;
    uz /= far;
    const mx = K[0] - H[0], my = K[1] - H[1], mz = K[2] - H[2];
    const dot = mx * ux + my * uy + mz * uz;
    const nx = mx - ux * dot, ny = my - uy * dot, nz = mz - uz * dot;
    const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (nl < 1e-5) continue;
    const mid = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const out = Math.sqrt(Math.max(0, l1 * l1 - mid * mid)) / nl;
    const gx = H[0] + ux * d, gy = H[1] + uy * d, gz = H[2] + uz * d;
    L.toe = [L.toe[0] + gx - A[0], L.toe[1] + gy - A[1], Math.max(0.03 * k, L.toe[2] + gz - A[2])];
    L.knee = [H[0] + ux * mid + nx * out, H[1] + uy * mid + ny * out, H[2] + uz * mid + nz * out];
    L.ankle = [gx, gy, gz];
  }
}
