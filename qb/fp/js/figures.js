// Low-poly players for the 3D view: each one is about eighteen instances of
// the unit meshes (a helmet sphere, a tapered torso, cylinder limbs), posed
// from the same stance and gait rules as the 2D broadcast figures in
// ../../js/render/figures.js. No DOM or WebGL here: it writes instance
// matrices into plain Float32Arrays, so it runs under node for tests.
import { GOAL_OPP } from "../../js/sim/field.js";
import { INSTANCE_FLOATS } from "./gl.js";

export const PARTS_PER_FIGURE = { box: 5, taper: 1, sphere: 4, cyl: 8 };

const SKIN = [
  [0.87, 0.69, 0.56],
  [0.74, 0.55, 0.42],
  [0.55, 0.38, 0.28],
  [0.36, 0.25, 0.19],
];
const SHOE = [0.1, 0.1, 0.12];
const BALL = [0.56, 0.31, 0.16];

function hashId(id) {
  let n = 0;
  for (let i = 0; i < id.length; i++) n = (n * 31 + id.charCodeAt(i)) >>> 0;
  return n;
}

// ---------------------------------------------------------------- instances

// The current orientation: unit x, y and z axes that put() scales.
const B = new Float64Array(9);

function setBasis(xx, xy, xz, yx, yy, yz, zx, zy, zz) {
  B[0] = xx;
  B[1] = xy;
  B[2] = xz;
  B[3] = yx;
  B[4] = yy;
  B[5] = yz;
  B[6] = zx;
  B[7] = zy;
  B[8] = zz;
}

// Point the z axis from a to b, with x as close to `ref` as it can be.
// Returns the distance between them.
function aim(ax, ay, az, bx, by, bz, rx, ry, rz) {
  let zx = bx - ax;
  let zy = by - ay;
  let zz = bz - az;
  const len = Math.hypot(zx, zy, zz) || 1e-6;
  zx /= len;
  zy /= len;
  zz /= len;
  let d = rx * zx + ry * zy + rz * zz;
  let xx = rx - zx * d;
  let xy = ry - zy * d;
  let xz = rz - zz * d;
  let xl = Math.hypot(xx, xy, xz);
  if (xl < 1e-3) {
    // The reference runs along the bone: any perpendicular will do.
    const ux = Math.abs(zz) < 0.9 ? 0 : 1;
    const uz = Math.abs(zz) < 0.9 ? 1 : 0;
    d = ux * zx + uz * zz;
    xx = ux - zx * d;
    xy = -zy * d;
    xz = uz - zz * d;
    xl = Math.hypot(xx, xy, xz);
  }
  xx /= xl;
  xy /= xl;
  xz /= xl;
  setBasis(xx, xy, xz, zy * xz - zz * xy, zz * xx - zx * xz, zx * xy - zy * xx, zx, zy, zz);
  return len;
}

export function put(batch, cx, cy, cz, sx, sy, sz, col, material = 0) {
  if (batch.n >= batch.capacity) return;
  const d = batch.data;
  const o = batch.n * INSTANCE_FLOATS;
  batch.n += 1;
  d[o] = B[0] * sx;
  d[o + 1] = B[1] * sx;
  d[o + 2] = B[2] * sx;
  d[o + 3] = 0;
  d[o + 4] = B[3] * sy;
  d[o + 5] = B[4] * sy;
  d[o + 6] = B[5] * sy;
  d[o + 7] = 0;
  d[o + 8] = B[6] * sz;
  d[o + 9] = B[7] * sz;
  d[o + 10] = B[8] * sz;
  d[o + 11] = 0;
  d[o + 12] = cx;
  d[o + 13] = cy;
  d[o + 14] = cz;
  d[o + 15] = 1;
  d[o + 16] = col[0];
  d[o + 17] = col[1];
  d[o + 18] = col[2];
  d[o + 19] = material;
}

// An axis-aligned box (stadium parts): center and full size.
export function putBox(batch, cx, cy, cz, sx, sy, sz, col, material = 0) {
  setBasis(1, 0, 0, 0, 1, 0, 0, 0, 1);
  put(batch, cx, cy, cz, sx, sy, sz, col, material);
}

// A bar from a to b, `wx` by `wy` thick.
export function putBar(batch, ax, ay, az, bx, by, bz, wx, wy, col, material = 0) {
  const len = aim(ax, ay, az, bx, by, bz, 1, 0, 0);
  put(batch, (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, wx, wy, len, col, material);
}

// ---------------------------------------------------------------- pose

const anim = new WeakMap();

// Step the gait by distance actually covered, so a player who stops plants
// his feet.
function gait(p, x, y) {
  let a = anim.get(p);
  if (!a) {
    a = { ph: hashId(p.id) % 7, x, y };
    anim.set(p, a);
  }
  const d = Math.hypot(x - a.x, y - a.y);
  const sp = Math.hypot(p.vx, p.vy);
  if (d < 1.2) a.ph += (d * Math.PI * 2) / (1.3 + sp * 0.1);
  a.x = x;
  a.y = y;
  return a.ph;
}

const o = { F0: 0, F1: 1, R0: 1, R1: 0, hipZ: 0, lean: 0, shZ: 0, headF: 0, stagger: 0, width: 0, fall: 0, ph: 0, amp: 0, sF: 1, sR: 0, hands: false, h: new Float64Array(6), one: false };

function hands(lf, lr, lz, rf, rr, rz) {
  o.hands = true;
  o.one = false;
  o.h[0] = lf;
  o.h[1] = lr;
  o.h[2] = lz;
  o.h[3] = rf;
  o.h[4] = rr;
  o.h[5] = rz;
}

// The pose, in body space (forward, right, up): the same stances as the
// broadcast figures. `info` is { state, huddle, deadFor, fallers }.
function pose(p, info, ph) {
  const { state, deadFor, fallers } = info;
  const phase = state.phase;
  let sp = Math.hypot(p.vx, p.vy);
  const presnap = phase === "presnap";
  if (phase === "dead") sp *= Math.max(0, 1 - deadFor * 2.5);
  o.F0 = Math.cos(p.facing);
  o.F1 = Math.sin(p.facing);
  o.R0 = o.F1;
  o.R1 = -o.F0;
  o.sF = 1;
  o.sR = 0;
  if (sp > 0.3) {
    const v = Math.hypot(p.vx, p.vy);
    o.sF = (p.vx * o.F0 + p.vy * o.F1) / v;
    o.sR = (p.vx * o.R0 + p.vy * o.R1) / v;
  }
  const amp = Math.min(0.44, sp * 0.058);
  o.amp = amp;
  o.ph = ph;
  o.hipZ = 0.98 - amp * 0.18;
  o.lean = Math.min(0.24, sp * 0.026) * o.sF;
  o.shZ = 1.6 - amp * 0.16;
  o.headF = 0;
  o.stagger = 0;
  o.width = 0.13;
  o.hands = false;
  o.one = false;
  o.fall = 0;
  const ball = state.ball;
  const isQb = p === state.qb;
  const carrying = state.carrier === p.id || (isQb && !state.carrier && ball.state === "held");
  if (p.down > 0) o.fall = 1.45;
  else if (fallers && fallers.has(p.id)) o.fall = Math.min(1.45, Math.max(0, deadFor - 0.05) * 4.2);

  if (presnap && info.huddle && p.side === "O" && sp < 0.6) {
    o.hipZ = 0.86;
    o.shZ = 1.32;
    o.lean = 0.3;
    hands(0.24, -0.15, 0.62, 0.24, 0.15, 0.62);
  } else if (presnap && sp < 0.6) {
    const uc = isQb && p.y > state.los - 2.2;
    if (p.pos === "OL" || p.pos === "DL" || (p.pos === "EDGE" && p.y - state.los < 1.4)) {
      // Three-point stance.
      o.hipZ = 0.66;
      o.shZ = 0.92;
      o.lean = 0.42;
      o.headF = 0.1;
      o.width = 0.22;
      o.stagger = 0.18;
      hands(0.2, -0.2, 0.55, 0.62, 0.16, 0.03);
    } else if (isQb) {
      o.hipZ = uc ? 0.8 : 0.9;
      o.shZ = uc ? 1.38 : 1.5;
      o.lean = uc ? 0.26 : 0.1;
      o.width = uc ? 0.17 : 0.15;
      if (uc) hands(0.55, -0.03, 0.78, 0.55, 0.03, 0.8);
      else hands(0.3, -0.12, 1.0, 0.3, 0.12, 1.0);
    } else if (p.pos === "RB" || p.pos === "FB") {
      o.hipZ = 0.82;
      o.shZ = 1.38;
      o.lean = 0.26;
      o.width = 0.16;
      hands(0.22, -0.15, 0.64, 0.22, 0.15, 0.64);
    } else {
      // Two-point stance: skill players, linebackers and defensive backs.
      o.hipZ = 0.84;
      o.shZ = 1.42;
      o.lean = 0.2;
      o.stagger = p.side === "O" ? 0.32 : 0.2;
      o.width = 0.15;
      if (p.pos === "LB") hands(0.3, -0.16, 1.15, 0.3, 0.16, 1.15);
      else hands(0.12, -0.24, 0.82, 0.12, 0.24, 0.82);
    }
  } else if (!presnap) {
    const ti = state.throwInfo;
    const since = ti && isQb ? state.t - ti.t : 99;
    if (isQb && since >= 0 && since < 0.45 && !ti.throwaway) {
      // Release and follow-through with the right arm.
      const k = Math.min(1, since / 0.12);
      const f = Math.max(0, (since - 0.12) / 0.33);
      if (since < 0.12) hands(0.22, -0.2, 1.2, -0.18 + k * 0.62, 0.26 - k * 0.1, 1.98 - k * 0.2);
      else hands(0.22, -0.2, 1.2 - f * 0.2, 0.44 - f * 0.1, 0.16 - f * 0.34, 1.78 - f * 0.8);
      o.lean = 0.12 + k * 0.12;
    } else if (carrying) {
      if (isQb && !state.carrier && !state.qbRunner && sp < 4) hands(0.22, -0.06, 1.34, 0.22, 0.06, 1.36);
      else {
        hands(0, 0, 0, 0.16, 0.2, 1.16);
        o.one = true;
      }
    } else if (ball.state === "air" && ti && ti.targetId === p.id && Math.hypot(ball.x - p.x, ball.y - p.y) < 4.5) {
      const up = 1.75 + Math.min(0.5, (ball.z || 1.5) - 1.5) * 0.5;
      hands(0.32, -0.1, up, 0.32, 0.1, up);
    } else if (p.status === "blocking" || (p.pos === "OL" && phase === "live")) {
      o.hipZ = 0.84;
      o.shZ = 1.42;
      o.lean = 0.24;
      o.width = 0.2;
      hands(0.55, -0.14, 1.22, 0.55, 0.14, 1.22);
    } else if ((p.pos === "DL" || p.pos === "EDGE") && phase === "live" && p.rush) {
      o.hipZ = 0.82;
      o.shZ = 1.38;
      o.lean = Math.max(o.lean, 0.3);
      hands(0.52, -0.16, 1.22, 0.5, 0.16, 1.28);
    }
  }
  return o;
}

// Joints in world space: three floats each.
const J = new Float64Array(3 * 18);
let ox = 0;
let oy = 0;
let cf = 1;
let sf = 0;

// Body space to world, with a fall rotating the body forward about the feet.
function joint(i, f, r, z) {
  let ff = f;
  let zz = z;
  if (sf) {
    ff = f * cf + z * sf;
    zz = Math.max(0.05, -f * sf + z * cf);
  }
  J[i * 3] = ox + ff * o.F0 + r * o.R0;
  J[i * 3 + 1] = oy + ff * o.F1 + r * o.R1;
  J[i * 3 + 2] = zz;
}

function bone(batch, a, b, w, col, material = 0) {
  const len = aim(J[a * 3], J[a * 3 + 1], J[a * 3 + 2], J[b * 3], J[b * 3 + 1], J[b * 3 + 2], o.R0, o.R1, 0);
  put(batch, (J[a * 3] + J[b * 3]) / 2, (J[a * 3 + 1] + J[b * 3 + 1]) / 2, (J[a * 3 + 2] + J[b * 3 + 2]) / 2, w, w, len, col, material);
}

const HIP = 0;
const SHOULDER = 1;
const HEAD = 2;
const FACE = 3;

// One figure at (x, y). `kit` is a uniform's colors as rgb triples (see
// kitFor). `batches` is { box, taper, sphere, cyl }. Returns the height of
// the top of his helmet.
export function emitFigure(batches, p, x, y, kit, info) {
  pose(p, info, gait(p, x, y));
  ox = x;
  oy = y;
  cf = Math.cos(o.fall);
  sf = o.fall ? Math.sin(o.fall) : 0;
  const { lean, hipZ, shZ } = o;
  const skin = kit.coach ? SKIN[1] : SKIN[hashId(p.id) % SKIN.length];
  joint(HIP, lean * 0.2, 0, hipZ + 0.06);
  joint(SHOULDER, lean, 0, shZ - 0.04);
  joint(HEAD, lean * 1.08 + o.headF, 0, shZ + 0.27);
  joint(FACE, lean * 1.08 + o.headF + 0.12, 0, shZ + 0.22);

  // Torso, shoulder pads and hips share the spine's orientation.
  const spine = aim(J[0], J[1], J[2], J[3], J[4], J[5], o.R0, o.R1, 0);
  const mx = (J[0] + J[3]) / 2;
  const my = (J[1] + J[4]) / 2;
  const mz = (J[2] + J[5]) / 2;
  put(batches.taper, mx, my, mz, 0.56, 0.3, spine + 0.08, kit.jersey);
  put(batches.sphere, J[3], J[4], J[5] + 0.01, kit.coach ? 0.56 : 0.74, 0.36, 0.26, kit.jersey);
  put(batches.sphere, J[0] - B[6] * 0.05, J[1] - B[7] * 0.05, J[2] - B[8] * 0.05, 0.44, 0.33, 0.34, kit.pants);
  if (kit.coach) {
    put(batches.sphere, J[6], J[7], J[8], 0.25, 0.27, 0.29, skin);
    put(batches.sphere, J[6], J[7], J[8] + 0.07, 0.27, 0.29, 0.17, kit.helmet);
  } else {
    put(batches.sphere, J[6], J[7], J[8], 0.34, 0.37, 0.34, kit.helmet, -0.7);
    put(batches.sphere, J[6], J[7], J[8], 0.07, 0.385, 0.355, kit.stripe, -0.4);
    put(batches.box, J[9], J[10], J[11], 0.2, 0.14, 0.17, kit.mask);
  }

  for (let s = 0; s < 2; s++) {
    const side = s ? 1 : -1;
    const base = 4 + s * 7;
    const phs = o.ph + (s ? Math.PI : 0);
    const swing = Math.sin(phs) * o.amp;
    const lift = Math.max(0, Math.cos(phs)) * o.amp * 0.55;
    const stag = o.stagger * (s ? -1 : 0.6);
    const af = o.sF * swing + stag;
    const ar = side * o.width + o.sR * swing;
    joint(base, lean * 0.15, side * 0.12, hipZ);
    joint(base + 1, af * 0.5 + 0.1 + lift * 0.5 + (0.98 - hipZ) * 0.6, ar * 0.8 + side * 0.02, 0.07 + (hipZ - 0.07) * 0.5 + lift * 0.6);
    joint(base + 2, af, ar, 0.09 + lift);
    joint(base + 3, af + 0.15, ar, 0.05 + lift * 0.8);
    bone(batches.cyl, base, base + 1, 0.19, kit.pants);
    bone(batches.cyl, base + 1, base + 2, 0.13, kit.socks);
    const foot = aim(J[(base + 2) * 3], J[(base + 2) * 3 + 1], J[(base + 2) * 3 + 2], J[(base + 3) * 3], J[(base + 3) * 3 + 1], J[(base + 3) * 3 + 2], o.R0, o.R1, 0);
    put(batches.box, (J[(base + 2) * 3] + J[(base + 3) * 3]) / 2, (J[(base + 2) * 3 + 1] + J[(base + 3) * 3 + 1]) / 2, (J[(base + 2) * 3 + 2] + J[(base + 3) * 3 + 2]) / 2 - 0.01, 0.11, 0.09, foot + 0.1, SHOE);

    joint(base + 4, lean, side * 0.3, shZ - 0.03);
    const set = o.hands && !(o.one && !s);
    if (set) {
      const hf = o.h[s * 3];
      const hr = o.h[s * 3 + 1];
      const hz = o.h[s * 3 + 2];
      joint(base + 5, (lean + hf) * 0.5 - 0.04, side * 0.32 + hr * 0.3, (shZ + hz) * 0.5 - 0.06);
      joint(base + 6, hf, hr, hz);
    } else {
      const sw = -Math.sin(phs) * (0.08 + o.amp * 0.7);
      joint(base + 5, lean - 0.04 + sw * 0.5, side * 0.34, shZ - 0.3);
      joint(base + 6, lean + 0.08 + sw, side * 0.32, shZ - 0.54 + Math.abs(sw) * 0.3);
    }
    bone(batches.cyl, base + 4, base + 5, 0.135, kit.jersey);
    bone(batches.cyl, base + 5, base + 6, 0.105, skin);
    put(batches.box, J[(base + 6) * 3], J[(base + 6) * 3 + 1], J[(base + 6) * 3 + 2], 0.1, 0.1, 0.1, kit.glove || skin);
  }
  return J[8] + 0.2;
}

// Where a ball carrier holds the ball (the broadcast view's holdPoint).
export function holdPoint(p, state, x = p.x, y = p.y) {
  const F0 = Math.cos(p.facing);
  const F1 = Math.sin(p.facing);
  const qbHolding = p === state.qb && !state.carrier && !state.qbRunner && Math.hypot(p.vx, p.vy) < 4;
  if (qbHolding) return [x + F0 * 0.27, y + F1 * 0.27, 1.36];
  return [x + F0 * 0.16 + F1 * 0.19, y + F1 * 0.16 - F0 * 0.19, 1.2];
}

// The football, nose along (dx, dy, dz).
export function emitBall(batch, x, y, z, dx, dy, dz, scale = 1) {
  aim(0, 0, 0, dx, dy, dz, 0, 0, 1);
  put(batch, x, y, z, 0.19 * scale, 0.19 * scale, 0.31 * scale, BALL, -0.25);
}

// Who goes to the ground when the whistle blows (the broadcast view's rule).
export function whoFalls(state) {
  const r = state.result;
  const out = new Set();
  if (!r || r.oob || !["sack", "complete", "scramble", "run"].includes(r.kind)) return out;
  const c = r.kind === "sack" ? state.qb : state.carrier ? state.byId[state.carrier] : null;
  if (!c || c.y >= GOAL_OPP) return out;
  out.add(c.id);
  let best = null;
  let bd = 1.6;
  for (const d of c.side === "O" ? state.defense : state.offense) {
    const dd = Math.hypot(d.x - c.x, d.y - c.y);
    if (dd < bd) {
      bd = dd;
      best = d;
    }
  }
  if (r.by && state.byId[r.by]) out.add(r.by);
  else if (best) out.add(best.id);
  return out;
}
