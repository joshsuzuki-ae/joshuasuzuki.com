import * as THREE from "./vendor/three.module.min.js";
import { DIM, solve, buildOf, ballInHands } from "./rig.js";
import { SKIN, dressOf, gearOf } from "./looks.js";
import { helmetChinstrap, createGearLayer } from "./gear.js";

export { SKIN };

// Players as continuous swept surfaces: each leg, each arm and the torso is
// one tube that bends smoothly through its joint, with an anatomical radius
// profile (glute, thigh, knee, calf, ankle; deltoid, biceps, forearm; hips,
// waist, chest, shoulder pads, neck). No visible segments and no blocks.
// All 22 bodies share one mesh that is rebuilt on the CPU each frame (about
// 16k vertices), so the whole roster is one draw call plus one in the shadow
// pass. Helmets, facemasks, hands and shoes are rigid instanced parts.

const Z_PANTS = 0;
const Z_SOCK = 1;
const Z_JERSEY = 2;
const Z_SKIN = 3;
const Z_TRIM = 4;

// [fraction along the limb, radius, offset toward the front, color zone]
// Every swept tube closes to r = 0 at both ends so joints never show hollow
// openings through the body from the helmet or broadcast camera.
const LEG = [
  [-0.06, 0, 0, Z_PANTS],
  [-0.036, 0.068, 0, Z_PANTS],
  [-0.01, 0.098, 0, Z_PANTS],
  [0.018, 0.11, -0.002, Z_PANTS],
  [0.06, 0.117, -0.004, Z_PANTS],
  [0.14, 0.121, 0.004, Z_PANTS],
  [0.24, 0.113, 0.008, Z_PANTS],
  [0.34, 0.1, 0.006, Z_PANTS],
  [0.43, 0.085, 0.002, Z_PANTS],
  [0.5, 0.076, 0.006, Z_PANTS],
  [0.555, 0.07, 0, Z_PANTS],
  [0.575, 0.071, -0.004, Z_PANTS],
  [0.58, 0.071, -0.004, Z_SOCK],
  [0.64, 0.08, -0.014, Z_SOCK],
  [0.71, 0.082, -0.017, Z_SOCK],
  [0.79, 0.072, -0.01, Z_SOCK],
  [0.87, 0.064, -0.004, Z_SOCK],
  [0.94, 0.058, 0, Z_SOCK],
  [1.0, 0.055, 0, Z_SOCK],
  [1.01, 0, 0, Z_SOCK],
];
const ARM = [
  [-0.045, 0, 0, Z_JERSEY],
  [-0.02, 0.056, 0, Z_JERSEY],
  [0.0, 0.072, 0, Z_JERSEY],
  [0.08, 0.084, 0, Z_JERSEY],
  [0.18, 0.08, 0, Z_JERSEY],
  [0.255, 0.076, 0, Z_JERSEY],
  [0.26, 0.071, 0, Z_SKIN],
  [0.36, 0.069, 0, Z_SKIN],
  [0.44, 0.058, 0, Z_SKIN],
  [0.51, 0.051, 0, Z_SKIN],
  [0.58, 0.055, 0, Z_SKIN],
  [0.68, 0.057, 0, Z_SKIN],
  [0.8, 0.049, 0, Z_SKIN],
  [0.92, 0.04, 0, Z_SKIN],
  [1.0, 0.036, 0, Z_SKIN],
  [1.01, 0, 0, Z_SKIN],
];
// [yards up the spine from the pelvis, half width, half depth, front offset, zone]
const TORSO = [
  [-0.115, 0, 0, -0.008, Z_PANTS],
  [-0.105, 0.088, 0.078, -0.01, Z_PANTS],
  [-0.078, 0.142, 0.112, -0.014, Z_PANTS],
  [-0.036, 0.16, 0.124, -0.016, Z_PANTS],
  [0.02, 0.16, 0.12, -0.014, Z_PANTS],
  [0.068, 0.152, 0.11, -0.006, Z_PANTS],
  [0.072, 0.154, 0.112, -0.006, Z_JERSEY],
  [0.14, 0.15, 0.106, 0, Z_JERSEY],
  [0.24, 0.166, 0.114, 0.006, Z_JERSEY],
  [0.34, 0.192, 0.128, 0.012, Z_JERSEY],
  [0.42, 0.218, 0.14, 0.016, Z_JERSEY],
  [0.48, 0.252, 0.148, 0.014, Z_JERSEY],
  [0.53, 0.286, 0.152, 0.01, Z_JERSEY],
  [0.565, 0.298, 0.148, 0.006, Z_JERSEY],
  [0.6, 0.272, 0.134, 0.002, Z_JERSEY],
  [0.622, 0.19, 0.108, 0, Z_JERSEY],
  [0.634, 0.105, 0.085, 0, Z_TRIM],
  [0.64, 0.078, 0.074, 0, Z_SKIN],
  [0.72, 0.066, 0.066, 0, Z_SKIN],
  [0.73, 0, 0, 0, Z_SKIN],
];
const SEG_LEG = 10;
const SEG_ARM = 8;
const SEG_TORSO = 16;
export const BODY_LAYOUT = {
  legRings: LEG.length,
  armRings: ARM.length,
  torsoRings: TORSO.length,
  segLeg: SEG_LEG,
  segArm: SEG_ARM,
  segTorso: SEG_TORSO,
};
const VERTS = 2 * LEG.length * SEG_LEG + 2 * ARM.length * SEG_ARM + TORSO.length * SEG_TORSO;
const NUM_U = 7;
const NUM_V = 5;

const trig = (n) => {
  const c = new Float32Array(n);
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    c[i] = Math.cos((i / n) * Math.PI * 2);
    s[i] = Math.sin((i / n) * Math.PI * 2);
  }
  return { c, s };
};
const TRIG = { [SEG_LEG]: trig(SEG_LEG), [SEG_ARM]: trig(SEG_ARM), [SEG_TORSO]: trig(SEG_TORSO) };

function torsoAt(t) {
  for (let i = 1; i < TORSO.length; i++) {
    if (t <= TORSO[i][0]) {
      const a = TORSO[i - 1];
      const b = TORSO[i];
      const k = (t - a[0]) / (b[0] - a[0] || 1);
      return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k];
    }
  }
  const l = TORSO[TORSO.length - 1];
  return [l[1], l[2], l[3]];
}

function tubeIndex(idx, o, base, rings, seg, flip) {
  for (let i = 0; i < rings - 1; i++) {
    for (let j = 0; j < seg; j++) {
      const a = base + i * seg + j;
      const b = base + i * seg + ((j + 1) % seg);
      const c = a + seg;
      const d = b + seg;
      if (flip) {
        idx[o++] = a;
        idx[o++] = b;
        idx[o++] = c;
        idx[o++] = b;
        idx[o++] = d;
        idx[o++] = c;
      } else {
        idx[o++] = a;
        idx[o++] = c;
        idx[o++] = b;
        idx[o++] = b;
        idx[o++] = c;
        idx[o++] = d;
      }
    }
  }
  return o;
}

function mergeGeoms(list) {
  let nv = 0;
  let ni = 0;
  for (const g of list) {
    nv += g.attributes.position.count;
    ni += g.index.count;
  }
  const pos = new Float32Array(nv * 3);
  const nor = new Float32Array(nv * 3);
  const idx = new Uint16Array(ni);
  let vo = 0;
  let io = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, vo * 3);
    nor.set(g.attributes.normal.array, vo * 3);
    for (let i = 0; i < g.index.count; i++) idx[io++] = g.index.array[i] + vo;
    vo += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

// Helmet parts in head space: x right, y up, z forward, unit radius.
// (Right, up and forward are a left-handed three, and the parts are drawn
// many at once, each through its own matrix, where nothing turns a
// mirrored part's faces back round for it. `mirrored` winds a part's
// triangles the other way, so that its outside is its front once it is
// on a head. Wound as it was built, the stripe and the mask showed their
// backs, which are not drawn, and the shell, drawn from both sides, was
// lit as its inside: black from the side the light was on.)
function mirrored(g) {
  const idx = g.index.array;
  for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  return g;
}
// A shell is not a ball: its back comes down over the nape, and stands
// off the neck there instead of curving in under the skull. `shellAt`
// puts a point of the unit ball where the shell has it (from `BACK[0]`
// down, behind the ears, it is no nearer the middle than `BACK[1]`), and
// stretches it front to back as the shell is.
const BACK = [-0.42, 0.86, -0.84];
const SHELL = [0.97, 1.0, 1.1];
function shellAt(x, y, z, out = 1) {
  const low = Math.min(1, Math.max(0, (BACK[0] - y) / 0.3));
  const behind = Math.min(1, Math.max(0, (0.15 - z) / 0.5));
  const r = Math.hypot(x, z);
  const k = r > 1e-6 ? 1 + (Math.max(r, BACK[1]) / r - 1) * low * behind : 1;
  return [x * k * SHELL[0] * out, y * SHELL[1] * out, z * k * SHELL[2] * out];
}
// The shell's lower edge: how high it is (on the unit ball) at `a` radians
// round from straight ahead. Level over the brow, round the corner of the
// eye opening, down the jaw flap and on round the nape.
const EDGE = [[0, 0.25], [0.42, 0.25], [0.62, 0.22], [0.74, 0.13], [0.82, -0.06], [0.88, -0.36], [0.95, -0.62], [1.06, -0.75], [1.3, -0.8], [1.75, -0.84], [Math.PI, BACK[2]]];
function edgeAt(a) {
  const t = Math.min(Math.PI, Math.abs(a));
  for (let i = 1; i < EDGE.length; i++)
    if (t <= EDGE[i][0]) {
      const [a0, y0] = EDGE[i - 1];
      const [a1, y1] = EDGE[i];
      return y0 + ((y1 - y0) * (t - a0)) / (a1 - a0);
    }
  return BACK[2];
}
// The way the shell faces at a point of the unit ball.
function shellNormal(x, y, z) {
  const e = 0.01;
  const l = Math.hypot(x, z);
  const [tx, tz] = l > 1e-4 ? [-z / l, x / l] : [1, 0];
  // (Up the meridian: across x out.)
  const [ux, uy, uz] = [y * tz, z * tx - x * tz, -y * tx];
  const on = (dx, dy, dz) => {
    const q = [x + dx, y + dy, z + dz];
    const n = Math.hypot(...q);
    return shellAt(q[0] / n, q[1] / n, q[2] / n);
  };
  const [p0, p1, p2, p3] = [on(-tx * e, 0, -tz * e), on(tx * e, 0, tz * e), on(-ux * e, -uy * e, -uz * e), on(ux * e, uy * e, uz * e)];
  const u = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  const v = [p3[0] - p2[0], p3[1] - p2[1], p3[2] - p2[2]];
  let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const len = (Math.hypot(...n) || 1) * (n[0] * x + n[1] * y + n[2] * z < 0 ? -1 : 1);
  n = n.map((c) => c / len);
  return n;
}
// Built in meridians from the crown down to the edge itself, so the face
// opening and the rim are one smooth line.
export function helmetShell() {
  const half = [0, 0.42, 0.68, 0.8, 0.88, 0.97, 1.1, 1.35, 1.7, 2.1, 2.6, Math.PI];
  const cols = [...half, ...half.slice(1, -1).reverse().map((a) => -a)];
  const rows = 9;
  const pos = [...shellAt(0, 1, 0)];
  const nor = [0, 1, 0];
  const idx = [];
  const top = 0.3;
  for (const a of cols) {
    const end = Math.acos(edgeAt(a));
    for (let r = 0; r < rows; r++) {
      // (Closer together low down, where the shell turns under.)
      const t = r / (rows - 1);
      const th = top + (end - top) * (1 - (1 - t) ** 1.25);
      const q = [Math.sin(th) * Math.sin(a), Math.cos(th), Math.sin(th) * Math.cos(a)];
      pos.push(...shellAt(...q));
      nor.push(...shellNormal(...q));
    }
  }
  for (let c = 0; c < cols.length; c++) {
    const i = 1 + c * rows;
    const j = 1 + ((c + 1) % cols.length) * rows;
    idx.push(0, i, j);
    for (let r = 0; r < rows - 1; r++) idx.push(i + r, i + r + 1, j + r, j + r, i + r + 1, j + r + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return mirrored(g);
}

// (Three-sided, in `along` lengths: a bar is a few pixels thick, and the
// mask is drawn on every head, in every pass.)
function arcTube(points, r, along = points.length) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
  return new THREE.TubeGeometry(curve, Math.max(2, along), r, 3, false);
}

// The mask: three bars round the face and two down it. The bars come
// back along the jaw to where they are fixed to the shell by the ear, so
// that there is a mask to see from beside him and from behind him to one
// side, with a bar down each end.
export function helmetMask() {
  const bars = [];
  const R = 1.09;
  const at = (a, y, push) => {
    const tuck = Math.max(0, Math.abs(a) - 0.84) * 0.19;
    return [Math.sin(a) * R * (0.91 - tuck), y, Math.cos(a) * R * 1.02 + push * Math.max(0, Math.cos(a))];
  };
  const rows = [[-0.02, 1.32, 0], [-0.34, 1.26, 0.06], [-0.64, 1.02, 0.1]];
  for (const [y, half, push] of rows) {
    const pts = [];
    for (let i = 0; i <= 10; i++) pts.push(at(-half + (2 * half * i) / 10, y, push));
    bars.push(arcTube(pts, 0.055, 8));
  }
  for (const x of [-0.3, 0.3]) bars.push(arcTube([[x, -0.02, 1.06], [x * 1.02, -0.34, 1.12], [x, -0.64, 1.12]], 0.05, 2));
  for (const side of [-1, 1]) bars.push(arcTube(rows.map(([y, half, push]) => at(side * half, y, push)), 0.05, 2));
  return mirrored(mergeGeoms(bars));
}

// A strip of the shell's surface, stood `out` off it: between two angles
// round one of its great circles (`over`: front to back over the top, at
// `half` to each side of the middle; or level: round the back or the
// front between two heights).
function onShell(points, across, out) {
  const pos = [];
  const nor = [];
  const idx = [];
  points.forEach((row, i) => {
    row.forEach((q) => {
      const n = Math.hypot(q[0], q[1], q[2]);
      pos.push(...shellAt(q[0] / n, q[1] / n, q[2] / n, out));
      nor.push(...shellNormal(q[0] / n, q[1] / n, q[2] / n));
    });
    if (i < points.length - 1)
      for (let j = 0; j < across - 1; j++) {
        const b = i * across + j;
        idx.push(b, b + 1, b + across, b + 1, b + across + 1, b + across);
      }
  });
  // (Facing out, whichever way round the points were given.)
  const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((j) => pos[idx[k] * 3 + j]));
  const [u, v] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]];
  const faces = (u[1] * v[2] - u[2] * v[1]) * nor[idx[0] * 3] + (u[2] * v[0] - u[0] * v[2]) * nor[idx[0] * 3 + 1] + (u[0] * v[1] - u[1] * v[0]) * nor[idx[0] * 3 + 2];
  if (faces < 0) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

// The stripe, and the two bumpers in its colour. The stripe runs from the
// brow over the top and all the way down the back to the shell's edge: it
// stopped a little past the top, and a lineman seen from behind, his head
// forward, showed none of it. The back bumper is the pad along the bottom
// edge at the nape; the front one sits over the brow.
export function helmetStripe() {
  const n = 14;
  const half = 0.1;
  const stripe = [];
  for (let i = 0; i <= n; i++) {
    const a = 0.3 + (i / n) * (Math.PI + 0.62);
    stripe.push([-1, 1].map((side) => [side * half, Math.sin(a), Math.cos(a)]));
  }
  const band = (front, y0, y1, wide) => {
    const rows = [];
    for (const y of [y0, y1]) {
      const r = Math.sqrt(1 - y * y);
      const row = [];
      for (let j = 0; j <= 4; j++) {
        const a = -wide + (2 * wide * j) / 4;
        row.push([Math.sin(a) * r * front, y, Math.cos(a) * r * front]);
      }
      rows.push(row);
    }
    return rows;
  };
  const parts = [onShell(stripe, 2, 1.022), onShell(band(-1, -0.72, -0.82, 0.4), 5, 1.03), onShell(band(1, 0.255, 0.33, 0.3), 5, 1.025)];
  const g = mergeGeoms(parts);
  // (Which points are a bumper's: player-shade.js draws them as dark rubber.)
  const pad = new Float32Array(g.attributes.position.count).fill(1, parts[0].attributes.position.count);
  g.setAttribute("aPad", new THREE.BufferAttribute(pad, 1));
  return mirrored(g);
}

// A piece of a rigid part: a sphere stretched to `r` and moved to `at`.
function blob(r, at, wide = 10, high = 8) {
  const g = new THREE.SphereGeometry(1, wide, high);
  g.scale(r[0], r[1], r[2]);
  g.translate(at[0], at[1], at[2]);
  return g;
}

// A hand in wrist space, in yards: x through the palm (`palm` is the side
// the palm faces), y across it with the thumb up, z out along the fingers.
// Fingers are loosely curled, the way a player carries his hands.
function handGeom(palm) {
  const parts = [blob([0.015, 0.044, 0.052], [0, 0, 0.05])];
  const finger = (y, len, r, curl) => {
    const g = new THREE.CapsuleGeometry(r, len, 2, 6);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, len / 2);
    g.rotateY(palm * curl);
    g.translate(palm * 0.004, y, 0.092);
    return g;
  };
  parts.push(finger(0.031, 0.062, 0.0098, 0.3), finger(0.0105, 0.07, 0.0102, 0.36), finger(-0.0105, 0.064, 0.0098, 0.42), finger(-0.031, 0.05, 0.009, 0.5));
  const thumb = new THREE.CapsuleGeometry(0.0115, 0.05, 2, 6);
  thumb.rotateX(Math.PI / 2);
  thumb.translate(0, 0, 0.025);
  thumb.rotateX(-0.75);
  thumb.rotateY(palm * 0.45);
  thumb.translate(palm * 0.008, 0.036, 0.03);
  parts.push(thumb);
  return mergeGeoms(parts);
}

// A cleat in foot space, in yards: x across, y up, z toward the toe; the
// sole sits at y = -0.052.
function shoeGeom() {
  return mergeGeoms([
    blob([0.05, 0.016, 0.142], [0, -0.036, 0.004], 10, 6),
    blob([0.047, 0.036, 0.092], [0, -0.008, 0.052], 10, 6),
    blob([0.043, 0.05, 0.062], [0, 0.006, -0.066], 10, 6),
  ]);
}

const HAIR = ["#15110e", "#241812", "#3a2718", "#0f0f10", "#5a4630"];
const tmpC = new THREE.Color();
const M = new THREE.Matrix4();

export function basis(m, r, u, f, sx, sy, sz, px, py, pz) {
  const e = m.elements;
  e[0] = r[0] * sx;
  e[1] = r[1] * sx;
  e[2] = r[2] * sx;
  e[3] = 0;
  e[4] = u[0] * sy;
  e[5] = u[1] * sy;
  e[6] = u[2] * sy;
  e[7] = 0;
  e[8] = f[0] * sz;
  e[9] = f[1] * sz;
  e[10] = f[2] * sz;
  e[11] = 0;
  e[12] = px;
  e[13] = py;
  e[14] = pz;
  e[15] = 1;
  return m;
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

// opts: { capacity, numbers, ghost, shadows, materials: { body, helmet, stripe, mask, skin, shoe, number } }
export function createBodies(opts) {
  const cap = opts.capacity || 22;
  const group = new THREE.Group();
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(cap * VERTS * 3);
  const nor = new Float32Array(cap * VERTS * 3);
  const col = new Float32Array(cap * VERTS * (opts.ghost ? 4 : 3));
  const tris = 2 * (LEG.length - 1) * SEG_LEG * 2 + 2 * (ARM.length - 1) * SEG_ARM * 2 + (TORSO.length - 1) * SEG_TORSO * 2;
  const idx = new Uint32Array(cap * tris * 3);
  let io = 0;
  for (let n = 0; n < cap; n++) {
    let base = n * VERTS;
    for (let k = 0; k < 2; k++) {
      io = tubeIndex(idx, io, base, LEG.length, SEG_LEG, false);
      base += LEG.length * SEG_LEG;
    }
    for (let k = 0; k < 2; k++) {
      io = tubeIndex(idx, io, base, ARM.length, SEG_ARM, false);
      base += ARM.length * SEG_ARM;
    }
    io = tubeIndex(idx, io, base, TORSO.length, SEG_TORSO, true);
  }
  const aPos = new THREE.BufferAttribute(pos, 3);
  const aNor = new THREE.BufferAttribute(nor, 3);
  const aCol = new THREE.BufferAttribute(col, opts.ghost ? 4 : 3);
  aPos.setUsage(THREE.DynamicDrawUsage);
  aNor.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", aPos);
  geo.setAttribute("normal", aNor);
  geo.setAttribute("color", aCol);
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const bodies = new THREE.Mesh(geo, opts.materials.body);
  bodies.frustumCulled = false;
  bodies.castShadow = !!opts.shadows;
  bodies.receiveShadow = !!opts.shadows;
  group.add(bodies);

  const inst = (g, mat, n, shadow) => {
    const m = new THREE.InstancedMesh(g, mat, n);
    m.frustumCulled = false;
    m.castShadow = !!shadow;
    m.count = 0;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(m);
    return m;
  };
  const shell = inst(helmetShell(), opts.materials.helmet, cap, opts.shadows);
  const face = opts.ghost ? null : inst(new THREE.SphereGeometry(0.76, 10, 8), opts.materials.skin, cap, false);
  const stripe = opts.ghost ? null : inst(helmetStripe(), opts.materials.stripe || opts.materials.helmet, cap, false);
  const chinstrap = opts.ghost ? null : inst(helmetChinstrap(), opts.materials.cloth || opts.materials.stripe || opts.materials.helmet, cap, false);
  const gearLayer = opts.ghost ? null : createGearLayer({ cap, shadows: !!opts.shadows, materials: opts.materials });
  if (gearLayer) group.add(gearLayer.group);
  const shoe = inst(shoeGeom(), opts.materials.shoe, cap * 2, opts.shadows);
  // Left hands and right hands: the palms face each other.
  const hands = [inst(handGeom(1), opts.materials.skin, cap, opts.shadows), inst(handGeom(-1), opts.materials.skin, cap, opts.shadows)];

  let numbers = null;
  let numPos = null;
  let numNor = null;
  let numUv = null;
  if (opts.numbers) {
    const g = new THREE.BufferGeometry();
    const nv = cap * 2 * NUM_U * NUM_V;
    numPos = new Float32Array(nv * 3);
    numNor = new Float32Array(nv * 3);
    numUv = new Float32Array(nv * 2);
    const ni = [];
    for (let n = 0; n < cap * 2; n++) {
      const b = n * NUM_U * NUM_V;
      for (let v = 0; v < NUM_V - 1; v++)
        for (let u = 0; u < NUM_U - 1; u++) {
          const a = b + v * NUM_U + u;
          ni.push(a, a + 1, a + NUM_U, a + 1, a + NUM_U + 1, a + NUM_U);
        }
    }
    const ap = new THREE.BufferAttribute(numPos, 3);
    ap.setUsage(THREE.DynamicDrawUsage);
    const an = new THREE.BufferAttribute(numNor, 3);
    an.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", ap);
    g.setAttribute("normal", an);
    g.setAttribute("uv", new THREE.BufferAttribute(numUv, 2));
    g.setIndex(ni);
    numbers = new THREE.Mesh(g, opts.materials.number);
    numbers.frustumCulled = false;
    group.add(numbers);
  }

  // Seen only by the lights: the head of the player the camera sits in.
  let headShadow = null;
  if (opts.shadows && !opts.ghost) {
    headShadow = new THREE.Mesh(new THREE.SphereGeometry(1.05, 12, 8), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    headShadow.castShadow = true;
    headShadow.visible = false;
    headShadow.frustumCulled = false;
    group.add(headShadow);
  }

  let colorKey = "";
  const info = new Map();

  function paintColors(list) {
    const stride = opts.ghost ? 4 : 3;
    const put = (o, c, a) => {
      col[o] = c.r;
      col[o + 1] = c.g;
      col[o + 2] = c.b;
      if (stride === 4) col[o + 3] = a;
    };
    const zc = [new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color()];
    const cAlt = new THREE.Color();
    const cWhite = new THREE.Color("#f2f1ec");
    const cSlv = new THREE.Color();
    const cSpat = new THREE.Color();
    const cTapeL = new THREE.Color();
    const cTapeR = new THREE.Color();
    list.forEach((it, n) => {
      const u = it.uni;
      const dr = it.dress || (it.dress = dressOf(it.p, u, { cold: it.cold }));
      zc[Z_PANTS].set(u.pants);
      zc[Z_SOCK].set(u.socks);
      zc[Z_JERSEY].set(u.jersey);
      zc[Z_SKIN].set(dr.skin);
      zc[Z_TRIM].set(u.trim || u.jersey);
      cSlv.set(dr.sleeveColor);
      cSpat.set(dr.spatColor);
      if (dr.tapeL) cTapeL.set(dr.tapeL);
      if (dr.tapeR) cTapeR.set(dr.tapeR);
      const sockCut = 0.58 + (1 - 0.58) * dr.sockSplit;
      let o = n * VERTS * stride;
      const a = it.alpha ?? 1;
      for (let k = 0; k < 2; k++)
        for (const r of LEG) {
          let c = zc[r[3]];
          if (r[3] === Z_SOCK) {
            if (dr.spat && r[0] >= 0.90) c = cSpat;
            else if (dr.twoToneSock && r[0] >= sockCut) c = cWhite;
          }
          for (let j = 0; j < SEG_LEG; j++, o += stride) put(o, c, a);
        }
      for (let k = 0; k < 2; k++) {
        const slv = k === 0 ? dr.sleeveL : dr.sleeveR;
        const tape = k === 0 ? (dr.tapeL ? cTapeL : null) : (dr.tapeR ? cTapeR : null);
        for (const r of ARM) {
          let c = zc[r[3]];
          if (r[3] === Z_SKIN) {
            if (r[0] >= 0.90 && tape) c = tape;
            else if (slv === "full") c = cSlv;
            else if (slv === "elbow" && r[0] >= 0.40 && r[0] <= 0.66) c = cSlv;
            else if (slv === "three_quarter" && r[0] <= 0.72) c = cSlv;
            else if (slv === "bicep" && r[0] >= 0.28 && r[0] <= 0.39) c = cSlv;
          } else if (r[3] === Z_JERSEY && r[0] >= 0.24) {
            cAlt.set(u.trim || u.jersey);
            c = cAlt;
          }
          for (let j = 0; j < SEG_ARM; j++, o += stride) put(o, c, a);
        }
      }
      for (const r of TORSO) for (let j = 0; j < SEG_TORSO; j++, o += stride) put(o, zc[r[4]], a);
      if (numbers) {
        const num = Math.max(0, Math.min(99, it.p.num || 0));
        const cu = (num % 10) / 20 + (it.p.side === "D" ? 0.5 : 0);
        const cv = 1 - (Math.floor(num / 10) + 1) / 10;
        for (let f = 0; f < 2; f++) {
          let q = (n * 2 + f) * NUM_U * NUM_V * 2;
          for (let v = 0; v < NUM_V; v++)
            for (let uu = 0; uu < NUM_U; uu++) {
              numUv[q++] = cu + (uu / (NUM_U - 1)) * 0.05;
              numUv[q++] = cv + (v / (NUM_V - 1)) * 0.1;
            }
        }
      }
    });
    aCol.needsUpdate = true;
    if (numbers) numbers.geometry.attributes.uv.needsUpdate = true;
  }

  // Writes one ring of a tube. When rx === 0 && rz === 0 (a closed end cap),
  // uses the outward axial normal `capN` so pole lighting blends cleanly.
  function ring(o, cx, cy, cz, X, Zv, rx, rz, oz, seg, capN = null) {
    const t = TRIG[seg];
    const pole = rx === 0 && rz === 0 && capN;
    for (let j = 0; j < seg; j++) {
      const c = t.c[j];
      const s = t.s[j];
      const a = c * rx;
      const b = s * rz + oz;
      pos[o] = cx + X[0] * a + Zv[0] * b;
      pos[o + 1] = cy + X[1] * a + Zv[1] * b;
      pos[o + 2] = cz + X[2] * a + Zv[2] * b;
      if (pole) {
        nor[o] = capN[0];
        nor[o + 1] = capN[1];
        nor[o + 2] = capN[2];
      } else {
        const na = c * rz;
        const nb = s * rx;
        const nx = X[0] * na + Zv[0] * nb;
        const ny = X[1] * na + Zv[1] * nb;
        const nz = X[2] * na + Zv[2] * nb;
        const l = Math.hypot(nx, ny, nz) || 1;
        nor[o] = nx / l;
        nor[o + 1] = ny / l;
        nor[o + 2] = nz / l;
      }
      o += 3;
    }
    return o;
  }

  // A two-bone limb as one tube: straight along each bone, rounding the
  // joint over `soft` yards so the surface bends instead of creasing.
  function limb(o, A, B, C, table, seg, ref, rs, k, upperScale = rs) {
    const u1 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
    const u2 = [C[0] - B[0], C[1] - B[1], C[2] - B[2]];
    const L1 = Math.hypot(u1[0], u1[1], u1[2]) || 1e-6;
    const L2 = Math.hypot(u2[0], u2[1], u2[2]) || 1e-6;
    for (let i = 0; i < 3; i++) {
      u1[i] /= L1;
      u2[i] /= L2;
    }
    let X = cross(u1, u2);
    const xl = Math.hypot(X[0], X[1], X[2]);
    if (xl < 0.05) {
      const d = ref[0] * u1[0] + ref[1] * u1[1] + ref[2] * u1[2];
      X = norm([ref[0] - u1[0] * d, ref[1] - u1[1] * d, ref[2] - u1[2] * d]);
    } else {
      X = [X[0] / xl, X[1] / xl, X[2] / xl];
      if (X[0] * ref[0] + X[1] * ref[1] + X[2] * ref[2] < 0) X = [-X[0], -X[1], -X[2]];
    }
    const L = L1 + L2;
    const soft = Math.min(L1, L2) * 0.3;
    for (const r of table) {
      const d = r[0] * L;
      let px;
      let py;
      let pz;
      let T;
      if (d < L1 - soft) {
        px = A[0] + u1[0] * d;
        py = A[1] + u1[1] * d;
        pz = A[2] + u1[2] * d;
        T = u1;
      } else if (d > L1 + soft) {
        const e = d - L1;
        px = B[0] + u2[0] * e;
        py = B[1] + u2[1] * e;
        pz = B[2] + u2[2] * e;
        T = u2;
      } else {
        const u = (d - (L1 - soft)) / (2 * soft);
        const a = (1 - u) * (1 - u);
        const c = u * u;
        const b = 2 * u * (1 - u);
        px = a * (B[0] - u1[0] * soft) + b * B[0] + c * (B[0] + u2[0] * soft);
        py = a * (B[1] - u1[1] * soft) + b * B[1] + c * (B[1] + u2[1] * soft);
        pz = a * (B[2] - u1[2] * soft) + b * B[2] + c * (B[2] + u2[2] * soft);
        T = norm([(1 - u) * u1[0] + u * u2[0], (1 - u) * u1[1] + u * u2[1], (1 - u) * u1[2] + u * u2[2]]);
      }
      const Zv = cross(X, T);
      const blend = Math.max(0, Math.min(1, (r[0] - 0.38) / 0.2));
      const rad = r[1] * (upperScale + (rs - upperScale) * blend) * k;
      const capN = r[1] === 0 ? (r[0] <= 0 ? [-u1[0], -u1[1], -u1[2]] : u2) : null;
      o = ring(o, px, py, pz, X, Zv, rad, rad, r[2] * k, seg, capN);
    }
    return o;
  }

  // list: [{ p, uni, pose, build?, alpha?, x?, y?, headless?, J? }]; `scale`
  // oversizes the figures; x and y draw a player away from p.x, p.y; J is
  // his joints already worked out (see captured.js), drawn instead of pose.
  function update(list, scale = 1) {
    const key = list.map((it) => `${it.uni.team || ""}:${it.p.id}:${it.uni.jersey}:${it.uni.pants}:${it.uni.socks}:${it.uni.trim}:${it.cold ? 1 : 0}:${it.alpha ?? 1}:${it.p.num}`).join("|");
    for (const it of list) {
      if (!it.build) it.build = buildOf(it.p, it.uni);
      it.dress = dressOf(it.p, it.uni, { cold: it.cold });
    }
    if (key !== colorKey) {
      colorKey = key;
      paintColors(list);
    }
    info.clear();
    if (gearLayer) gearLayer.begin();
    let o = 0;
    let si = 0;
    let sawHeadless = false;
    list.forEach((it, n) => {
      const p = it.p;
      const b = it.build;
      const spec = it.pose;
      // Joints handed in (captured motion) are drawn as they are.
      const J = it.J || solve(spec, p, b, scale, it.x ?? p.x, it.y ?? p.y);
      const k = J.k;
      const hideBody = !!(it.headless && (it.hideBody || (spec && spec.kind === "down")));
      const bk = hideBody ? 0 : k;
      o = n * VERTS * 3;
      const thigh = b.thigh ?? b.limb;
      const belly = b.belly ?? 0;
      const pad = b.pad ?? 0.6;
      const calfScale = 0.55 * b.limb + 0.45 * thigh;
      const torsoScale = (t) => {
        const wt = Math.max(0, Math.min(1, (t + 0.06) / 0.46));
        const wBell = Math.sin(wt * Math.PI) ** 1.3;
        const pZone = Math.max(0, Math.min(1, (t - 0.36) / 0.22));
        const padW = 1 + (pad - 0.6) * 0.26 * pZone;
        const padD = 1 + (pad - 0.6) * 0.28 * pZone;
        return [b.w * (1 + belly * 0.24 * wBell) * padW, b.d * (1 + belly * 0.28 * wBell) * padD];
      };
      for (let s = 0; s < 2; s++) {
        const L = J.legs[s];
        o = limb(o, L.hip, L.knee, L.ankle, LEG, SEG_LEG, J.hipRight, calfScale, bk, thigh);
      }
      // The arms of the quarterback the camera sits in (helmet-hold.js).
      let hold = null;
      let arms = J.arms;
      if (it.hold && it.headless && !hideBody) {
        const er = 0.15 * k * (0.97 + b.w * 0.03);
        const ef = norm(J.headFwd);
        hold = it.hold.fit({ eye: [J.head[0] + ef[0] * er * 0.55, J.head[1] + ef[1] * er * 0.55, J.head[2] + ef[2] * er * 0.55 + er * 0.1], shoulders: [J.arms[0].sh, J.arms[1].sh], upper: DIM.upperArm * k, fore: DIM.foreArm * k, wrist: 0.1 * k, finger: 0.08 * k, skin: 0.014 * k, fit: 1.25 });
        if (hold) {
          const to = (a, c) => [a[0] + (c[0] - a[0]) * hold.w, a[1] + (c[1] - a[1]) * hold.w, a[2] + (c[2] - a[2]) * hold.w];
          arms = J.arms.map((A, s) => ({ sh: to(A.sh, hold.arms[s].sh), elbow: to(A.elbow, hold.arms[s].elbow), hand: to(A.hand, hold.arms[s].wrist) }));
        }
      }
      const ak = hold ? bk * (1 + (hold.scale - 1) * hold.w) : bk;
      for (let s = 0; s < 2; s++) {
        const A = arms[s];
        o = limb(o, A.sh, A.elbow, A.hand, ARM, SEG_ARM, J.spine, b.limb, ak);
      }
      // Torso: rings up the spine, turning from the hips to the shoulders.
      const T = J.spine;
      const negT = [-T[0], -T[1], -T[2]];
      for (const r of TORSO) {
        const t = r[0];
        const u = Math.max(0, Math.min(1, t / DIM.torso));
        const e = u * u * (3 - 2 * u);
        let X = [J.hipRight[0] + (J.right[0] - J.hipRight[0]) * e, J.hipRight[1] + (J.right[1] - J.hipRight[1]) * e, J.hipRight[2] + (J.right[2] - J.hipRight[2]) * e];
        const d = X[0] * T[0] + X[1] * T[1] + X[2] * T[2];
        X = norm([X[0] - T[0] * d, X[1] - T[1] * d, X[2] - T[2] * d]);
        const Zv = cross(T, X);
        const [tw, td] = torsoScale(t);
        const capN = r[1] === 0 && r[2] === 0 ? (t < 0 ? negT : T) : null;
        o = ring(o, J.pelvis[0] + T[0] * t * bk, J.pelvis[1] + T[1] * t * bk, J.pelvis[2] + T[2] * t * bk, X, Zv, r[1] * tw * bk, r[2] * td * bk, r[3] * bk, SEG_TORSO, capN);
      }
      if (numbers) {
        const X = norm([J.right[0], J.right[1], J.right[2]]);
        const Zv = cross(T, X);
        const nh = b.h || 1;
        const tMid = 0.325;
        const tSpan = 0.27 / nh;
        const halfY = 0.135 / nh;
        for (let f = 0; f < 2; f++) {
          let q = (n * 2 + f) * NUM_U * NUM_V * 3;
          const sign = f === 0 ? -1 : 1;
          for (let v = 0; v < NUM_V; v++) {
            const t = tMid + (v / (NUM_V - 1) - 0.5) * tSpan;
            const [w, d, oz] = torsoAt(t);
            const [tw, td] = torsoScale(t);
            const rx = w * tw;
            const rz = d * td;
            for (let uu = 0; uu < NUM_U; uu++) {
              // Fixed physical width across every build so numbers never
              // stretch or tilt on wide barrel torsos.
              const py = (uu / (NUM_U - 1) - 0.5) * 2 * halfY * -sign;
              const ca = Math.max(-0.92, Math.min(0.92, py / (rx || 1)));
              const sa = sign * Math.sqrt(Math.max(0.05, 1 - ca * ca));
              const pa = ca * rx * bk * 1.015;
              const pb = (sa * rz + oz) * bk * 1.015 + sign * 0.006 * bk;
              numPos[q] = J.pelvis[0] + T[0] * t * bk + X[0] * pa + Zv[0] * pb;
              numPos[q + 1] = J.pelvis[1] + T[1] * t * bk + X[1] * pa + Zv[1] * pb;
              numPos[q + 2] = J.pelvis[2] + T[2] * t * bk + X[2] * pa + Zv[2] * pb;
              const nx = X[0] * ca * rz + Zv[0] * sa * rx;
              const ny = X[1] * ca * rz + Zv[1] * sa * rx;
              const nz = X[2] * ca * rz + Zv[2] * sa * rx;
              const l = Math.hypot(nx, ny, nz) || 1;
              numNor[q] = nx / l;
              numNor[q + 1] = ny / l;
              numNor[q + 2] = nz / l;
              q += 3;
            }
          }
        }
      }
      // Helmet.
      const hr = 0.15 * k * (0.97 + b.w * 0.03);
      const up = J.headUp;
      const fw = norm(J.headFwd);
      const rt = norm(cross(fw, up));
      const u2 = cross(rt, fw);
      // The player the camera sits in has no helmet or face to look through;
      // a stand-in still throws his head's shadow.
      const hs = it.headless ? 0 : hr;
      if (it.headless && headShadow && !it.standIn) {
        headShadow.visible = true;
        headShadow.position.set(J.head[0], J.head[1], J.head[2]);
        headShadow.scale.setScalar(hr);
        sawHeadless = true;
      }
      // A man without a helmet (it.head: "cap" for a coach, "bare" for a
      // player who has taken his off): his head, and on it the helmet's
      // shell pressed down to a cap, or to his hair.
      const bare = it.head === "cap" || it.head === "bare";
      if (bare) {
        const [sx, sy, sz, lift, back] = it.head === "cap" ? [0.8, 0.44, 0.84, 0.44, -0.05] : [0.76, 0.5, 0.74, 0.34, 0.08];
        basis(M, rt, u2, fw, hr * sx, hr * sy, hr * sz, J.head[0] + u2[0] * hr * lift - fw[0] * hr * back, J.head[1] + u2[1] * hr * lift - fw[1] * hr * back, J.head[2] + u2[2] * hr * lift - fw[2] * hr * back);
      } else basis(M, rt, u2, fw, hs, hs, hs, J.head[0], J.head[1], J.head[2]);
      shell.setMatrixAt(n, M);
      shell.setColorAt(n, tmpC.set(it.head === "cap" ? it.uni.cap || it.uni.helmet : it.head === "bare" ? it.uni.hair || HAIR[b.seed % HAIR.length] : it.uni.helmet));
      const dr = it.dress;
      if (face) {
        if (bare) basis(M, rt, u2, fw, hr * 0.98, hr * 1.04, hr * 0.98, J.head[0] - u2[0] * hr * 0.06, J.head[1] - u2[1] * hr * 0.06, J.head[2] - u2[2] * hr * 0.06);
        else basis(M, rt, u2, fw, hs, hs, hs, J.head[0] + fw[0] * hr * 0.12 - u2[0] * hr * 0.14, J.head[1] + fw[1] * hr * 0.12 - u2[1] * hr * 0.14, J.head[2] + fw[2] * hr * 0.12 - u2[2] * hr * 0.14);
        face.setMatrixAt(n, M);
        face.setColorAt(n, tmpC.set(dr.skin).multiplyScalar(bare ? 1 : 0.55));
        const ms = bare ? 0 : hs;
        basis(M, rt, u2, fw, ms, ms, ms, J.head[0], J.head[1], J.head[2]);
        stripe.setMatrixAt(n, M);
        stripe.setColorAt(n, tmpC.set(it.uni.stripe));
        chinstrap.setMatrixAt(n, M);
        chinstrap.setColorAt(n, tmpC.set("#a9a8a2"));
        if (gearLayer && !hideBody) {
          const gear = it.gear || (it.gear = gearOf(p, it.uni, { cold: it.cold }));
          gearLayer.add({
            p,
            b,
            uni: it.uni,
            gear,
            k,
            head: { rt, u2, fw, hc: J.head, hr },
            pelvis: J.pelvis,
            spine: J.spine,
            hipRight: J.hipRight,
            knees: [
              { hip: J.legs[0].hip, knee: J.legs[0].knee, ankle: J.legs[0].ankle },
              { hip: J.legs[1].hip, knee: J.legs[1].knee, ankle: J.legs[1].ankle },
            ],
            leftArm: { elbow: arms[0].elbow, wrist: arms[0].hand },
            headless: !!it.headless,
            bare,
          });
        }
      }
      for (let s = 0; s < 2; s++) {
        const L = J.legs[s];
        const f = norm([L.toe[0] - L.ankle[0], L.toe[1] - L.ankle[1], L.toe[2] - L.ankle[2]]);
        const r = norm(cross(f, [0, 0, 1]));
        const u = cross(r, f);
        const cz = Math.max(0.054 * k, (L.ankle[2] + L.toe[2]) / 2 - 0.02 * k);
        basis(M, r, u, f, k * b.limb, k, k, (L.ankle[0] + L.toe[0]) / 2, (L.ankle[1] + L.toe[1]) / 2, cz);
        shoe.setMatrixAt(si, M);
        shoe.setColorAt(si++, tmpC.set(dr.cleat));
        const A = arms[s];
        let hf = norm([A.hand[0] - A.elbow[0], A.hand[1] - A.elbow[1], A.hand[2] - A.elbow[2]]);
        let hrr = cross(hf, [0, 0, 1]);
        if (Math.hypot(hrr[0], hrr[1], hrr[2]) < 0.1) hrr = cross(hf, [1, 0, 0]);
        hrr = norm(hrr);
        let hk = k;
        if (hold) {
          const G = hold.arms[s], w = hold.w, sg = s === 0 ? 1 : -1;
          hf = norm([hf[0] + (G.along[0] - hf[0]) * w, hf[1] + (G.along[1] - hf[1]) * w, hf[2] + (G.along[2] - hf[2]) * w]);
          const want = [G.face[0] * sg, G.face[1] * sg, G.face[2] * sg];
          const m = [hrr[0] + (want[0] - hrr[0]) * w, hrr[1] + (want[1] - hrr[1]) * w, hrr[2] + (want[2] - hrr[2]) * w];
          hrr = norm(cross(hf, cross(m, hf)));
          hk = ak;
        }
        const hu = cross(hrr, hf);
        basis(M, hrr, hu, hf, hk, hk, hk, A.hand[0] - hf[0] * 0.012 * hk, A.hand[1] - hf[1] * 0.012 * hk, A.hand[2] - hf[2] * 0.012 * hk);
        hands[s].setMatrixAt(n, M);
        const glv = s === 0 ? dr.gloveL : dr.gloveR;
        hands[s].setColorAt(n, tmpC.set(glv || dr.skin));
      }
      info.set(p.id, {
        head: [J.head[0], J.head[1], J.head[2] + hr * 1.25],
        eye: [J.head[0] + fw[0] * hr * 0.55, J.head[1] + fw[1] * hr * 0.55, J.head[2] + fw[2] * hr * 0.55 + hr * 0.1],
        look: fw,
        chest: J.chest,
        hands: [arms[0].hand, arms[1].hand],
        ball: hold ? hold.ball.at : ballInHands(J, spec),
        kind: spec.kind,
      });
    });
    if (headShadow && !sawHeadless) headShadow.visible = false;
    const n = list.length;
    geo.setDrawRange(0, n * tris * 3);
    // (Only the bodies in use are sent to the graphics card; with nobody to
    // draw, nothing is.)
    if (n > 0) {
      const used = Math.min(n, cap) * VERTS * 3;
      for (const a of [aPos, aNor]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, used);
        a.needsUpdate = true;
      }
    }
    for (const m of [shell, face, stripe, chinstrap]) {
      if (!m) continue;
      m.count = n;
      m.instanceMatrix.needsUpdate = n > 0;
      if (m.instanceColor) m.instanceColor.needsUpdate = n > 0;
    }
    if (gearLayer) gearLayer.end();
    shoe.count = n * 2;
    for (const m of [shoe, ...hands]) {
      if (m !== shoe) m.count = n;
      m.instanceMatrix.needsUpdate = n > 0;
      if (m.instanceColor) m.instanceColor.needsUpdate = n > 0;
    }
    if (numbers) {
      numbers.geometry.setDrawRange(0, n * 2 * (NUM_U - 1) * (NUM_V - 1) * 6);
      numbers.geometry.attributes.position.needsUpdate = true;
      numbers.geometry.attributes.normal.needsUpdate = true;
    }
    group.visible = n > 0;
    return info;
  }

  return { group, update, info };
}
