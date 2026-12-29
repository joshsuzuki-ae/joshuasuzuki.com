// Camera geometry for the director. Field yards: x across (0..53.33),
// y downfield (goal lines 0 and 100), z up. A pose is
// { x, y, z, lx, ly, lz, fov } with fov vertical in degrees, the same shape
// js/gameday/rigs.js returns. Screen points are fractions: u left to right,
// v top to bottom, as the `safe` rectangles are.

export const FIELD_W = 160 / 3;
export const MID_X = FIELD_W / 2;
export const BODY = 2.05; // helmet top of a true-size player, yards
export const DEG = Math.PI / 180;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, k) => a + (b - a) * k;
export const smooth = (k) => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
export const smoother = (k) => { k = clamp(k, 0, 1); return k * k * k * (k * (k * 6 - 15) + 10); };
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
export const tanHalf = (fov) => Math.tan(fov * DEG * 0.5);
export const fovOf = (t) => (2 * Math.atan(t)) / DEG;

// Orientation as a basis. yaw is the compass heading of the view (0 = +x,
// PI/2 = downfield) and pitch is how far it looks down (positive down).
export function orient(yaw, pitch, out = {}) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  out.fx = cy * cp; out.fy = sy * cp; out.fz = -sp;
  out.rx = sy; out.ry = -cy; out.rz = 0;
  out.ux = cy * sp; out.uy = sy * sp; out.uz = cp;
  return out;
}

export function basis(pose, aspect, out = {}) {
  let fx = pose.lx - pose.x, fy = pose.ly - pose.y, fz = pose.lz - pose.z;
  const l = Math.hypot(fx, fy, fz) || 1;
  fx /= l; fy /= l; fz /= l;
  let rx = fy, ry = -fx;
  const h = Math.hypot(rx, ry) || 1;
  rx /= h; ry /= h;
  let ux = ry * fz, uy = -rx * fz, uz = rx * fy - ry * fx;
  if (pose.roll) {
    const c = Math.cos(pose.roll), s = Math.sin(pose.roll);
    const nx = rx * c + ux * s, ny = ry * c + uy * s, nz = uz * s;
    ux = ux * c - rx * s; uy = uy * c - ry * s; uz *= c;
    rx = nx; ry = ny; out.rz = nz;
  } else out.rz = 0;
  out.x = pose.x; out.y = pose.y; out.z = pose.z;
  out.fx = fx; out.fy = fy; out.fz = fz;
  out.rx = rx; out.ry = ry; out.ux = ux; out.uy = uy; out.uz = uz;
  out.tv = tanHalf(pose.fov); out.th = out.tv * aspect;
  return out;
}

export function project(b, x, y, z, out = {}) {
  const dx = x - b.x, dy = y - b.y, dz = z - b.z;
  const d = dx * b.fx + dy * b.fy + dz * b.fz;
  out.d = d;
  const k = 1 / (d > 1e-3 ? d : 1e-3);
  out.u = 0.5 + (0.5 * (dx * b.rx + dy * b.ry + dz * b.rz) * k) / b.th;
  out.v = 0.5 - (0.5 * (dx * b.ux + dy * b.uy + dz * b.uz) * k) / b.tv;
  return out;
}

// Put a pose on a three.js PerspectiveCamera.
export function applyPose(camera, pose) {
  camera.up.set(0, 0, 1);
  camera.position.set(pose.x, pose.y, pose.z);
  camera.lookAt(pose.lx, pose.ly, pose.lz);
  if (pose.roll) camera.rotateZ(pose.roll);
  if (camera.fov !== pose.fov) {
    camera.fov = pose.fov;
    camera.updateProjectionMatrix();
  }
  return camera;
}

// Screen rectangle (fractions) to slopes in view space.
export function slopes(safe, tv, aspect) {
  const th = tv * aspect;
  return { L: (safe.left * 2 - 1) * th, R: (safe.right * 2 - 1) * th, B: (1 - safe.bottom * 2) * tv, T: (1 - safe.top * 2) * tv };
}

// Extents of a point list for one orientation and one rectangle. The
// closest camera that holds every point follows in closed form, with no
// search, so a point moving a little moves the answer a little.
export function extents(pts, o, k, near = 1) {
  let rLo = -Infinity, rHi = Infinity, uLo = -Infinity, uHi = Infinity, fMax = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const r = p[0] * o.rx + p[1] * o.ry;
    const u = p[0] * o.ux + p[1] * o.uy + p[2] * o.uz;
    const f = p[0] * o.fx + p[1] * o.fy + p[2] * o.fz;
    rLo = Math.max(rLo, r - k.R * f);
    rHi = Math.min(rHi, r - k.L * f);
    uLo = Math.max(uLo, u - k.T * f);
    uHi = Math.min(uHi, u - k.B * f);
    fMax = Math.min(fMax, f - near);
  }
  return { rLo, rHi, uLo, uHi, fMax, k };
}
export function closest(e) {
  const k = e.k;
  return Math.min(e.fMax, (e.rHi - e.rLo) / (k.R - k.L), (e.uHi - e.uLo) / (k.T - k.B));
}
// The range the camera's view-space (r, u) may take at depth f.
export function room(e, f) {
  const k = e.k;
  return { r0: e.rLo + k.R * f, r1: e.rHi + k.L * f, u0: e.uLo + k.T * f, u1: e.uHi + k.B * f };
}
export const toView = (o, x, y, z) => [x * o.rx + y * o.ry, x * o.ux + y * o.uy + z * o.uz, x * o.fx + y * o.fy + z * o.fz];
export const fromView = (o, r, u, f) => [r * o.rx + u * o.ux + f * o.fx, r * o.ry + u * o.uy + f * o.fy, u * o.uz + f * o.fz];

// Adds a player's body to a point list: feet, head and a little width.
export function addBody(pts, x, y, h = BODY, pad = 0.6, o = null) {
  pts.push([x, y, 0], [x, y, h]);
  if (pad > 0) {
    const rx = o ? o.rx : 1, ry = o ? o.ry : 0;
    pts.push([x - rx * pad, y - ry * pad, h * 0.5], [x + rx * pad, y + ry * pad, h * 0.5]);
  }
  return pts;
}

// Pose from a rig: a pivot on the field, an orientation, a distance back
// along the view and a lens.
export function rigPose(g, out = {}) {
  const cp = Math.cos(g.pitch), fx = Math.cos(g.yaw) * cp, fy = Math.sin(g.yaw) * cp, fz = -Math.sin(g.pitch);
  out.lx = g.px; out.ly = g.py; out.lz = g.pz;
  out.x = g.px - fx * g.d; out.y = g.py - fy * g.d; out.z = g.pz - fz * g.d;
  out.fov = g.fov;
  return out;
}

// Merge extents taken with the same orientation and rectangle.
export function mergeExtents(a, e) {
  if (!a) return { ...e };
  a.rLo = Math.max(a.rLo, e.rLo); a.rHi = Math.min(a.rHi, e.rHi);
  a.uLo = Math.max(a.uLo, e.uLo); a.uHi = Math.min(a.uHi, e.uHi);
  a.fMax = Math.min(a.fMax, e.fMax);
  return a;
}
// The rig for extents `e` seen with orientation fixed by yaw and pitch.
export function solveRig(e, { yaw = Math.PI / 2, pitch, fov, aspect, minHalf = 0, anchorU = 0.5, anchorV = 0.5, pz = 0, want = null }) {
  const o = orient(yaw, pitch), tv = tanHalf(fov);
  const f = Math.min(closest(e), e.fMax - minHalf / tv);
  const m = room(e, f);
  // Moving the camera up moves the picture down.
  let r = lerp(m.r1, m.r0, anchorU), u = lerp(m.u0, m.u1, anchorV);
  if (want) {
    const w = toView(o, want[0], want[1], want[2]);
    const depth = w[2] - f;
    r = clamp(w[0] - (want[3] * 2 - 1) * tv * aspect * depth, m.r0, m.r1);
    u = clamp(w[1] - (1 - want[4] * 2) * tv * depth, m.u0, m.u1);
  }
  const [x, y, z] = fromView(o, r, u, f);
  const d = (pz - z) / o.fz;
  return { px: x + o.fx * d, py: y + o.fy * d, pz, d, yaw, pitch, fov };
}
// The closest rig at this orientation holding `pts`.
//   minHalf   least distance from the nearest point, as half the view height
//   anchorV   0 seats the group at the top of the slack, 1 at the bottom
//   want      [x, y, z, u, v] puts that point near (u, v) within the slack
export function fitRig(pts, opts) {
  const o = orient(opts.yaw ?? Math.PI / 2, opts.pitch);
  return solveRig(extents(pts, o, slopes(opts.safe, tanHalf(opts.fov), opts.aspect), 3), opts);
}

// How much of a player at (x, y) is hidden from the eye by the others:
// the share of five body samples whose sight line passes through a body.
const SAMPLES = [[0, 1.85], [-0.22, 1.4], [0.22, 1.4], [0, 1.05], [0, 0.5]];
export function occlusion(ex, ey, ez, x, y, others, self = null, scale = 1, skip = null) {
  let dx = x - ex, dy = y - ey;
  const flat = Math.hypot(dx, dy) || 1;
  const sx = -dy / flat, sy = dx / flat;
  let hit = 0;
  for (const [side, h] of SAMPLES) {
    if (blocked(ex, ey, ez, x + sx * side * scale, y + sy * side * scale, h * scale, others, self, scale, skip)) hit++;
  }
  return hit / SAMPLES.length;
}
export function blocked(ex, ey, ez, x, y, z, others, self = null, scale = 1, skip = null, gap = 0.5) {
  const dx = x - ex, dy = y - ey, len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return false;
  const len = Math.sqrt(len2), rad = 0.3 * scale, top = 2.0 * scale;
  for (let i = 0; i < others.length; i++) {
    const q = others[i];
    if (q === self || (self !== null && q.id === self) || (skip && skip.has(q.id))) continue;
    const ox = q.x - ex, oy = q.y - ey, t = (ox * dx + oy * dy) / len2;
    if (t <= 0 || t * len > len - gap) continue;
    const off2 = (ox - dx * t) ** 2 + (oy - dy * t) ** 2;
    if (off2 > rad * rad) continue;
    const hh = ez + (z - ez) * t;
    const down = q.down > 0 || (q.player && q.player.down > 0);
    if (hh < (down ? 0.6 : top)) return true;
  }
  return false;
}

// Where a camera may stand: a conservative envelope common to both
// stadiums. Returns how far (yards) the point is outside the inner wall.
export function outsideWall(x, y) {
  const hw = MID_X + 13, hl = 73.5, r = 24;
  const qx = Math.abs(x - MID_X) - (hw - r), qy = Math.abs(y - 50) - (hl - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
// Lowest height that keeps a margin over the seats.
export function floorAt(x, y) {
  const d = outsideWall(x, y);
  if (d < -6) return 0.4;
  if (d < 0) return lerp(0.4, 7, smooth((d + 6) / 6));
  if (d < 22) return 7 + d * 0.55;
  return lerp(19.1, 36, smooth((d - 22) / 8)) + Math.max(0, d - 30) * 0.8;
}

// Goal posts stand on the end lines. True when a post part crosses the line.
export function postBlocks(ex, ey, ez, x, y, z) {
  for (const py of [-10, 110]) {
    if ((ey - py) * (y - py) >= 0) continue;
    const t = (py - ey) / (y - ey), cx = ex + (x - ex) * t - MID_X, cz = ez + (z - ez) * t;
    if (Math.abs(Math.abs(cx) - 3.08) < 0.45 && cz > 3.2 && cz < 15) return true;
    if (Math.abs(cx) < 3.2 && Math.abs(cz - 3.33) < 0.4) return true;
    if (Math.abs(cx) < 0.6 && cz < 3.33) return true;
  }
  return false;
}

// Quintic move from (p0, v0, a0) to (p1, v1, 0) over T seconds.
export function quintic(p0, v0, a0, p1, v1, T) {
  const D = p1 - p0, T2 = T * T, T3 = T2 * T;
  const c3 = (20 * D - (8 * v1 + 12 * v0) * T - 3 * a0 * T2) / (2 * T3);
  const c4 = (-30 * D + (14 * v1 + 16 * v0) * T + 3 * a0 * T2) / (2 * T3 * T);
  const c5 = (12 * D - 6 * (v1 + v0) * T - a0 * T2) / (2 * T3 * T2);
  return {
    T,
    at: (t) => p0 + t * (v0 + t * (a0 / 2 + t * (c3 + t * (c4 + t * c5)))),
    vel: (t) => v0 + t * (a0 + t * (3 * c3 + t * (4 * c4 + t * 5 * c5))),
  };
}

// Zero-phase Gaussian smoothing of a sampled series (sigma in samples).
export function blur(a, sigma) {
  const n = a.length, out = new Float64Array(n);
  if (sigma < 0.3 || n < 2) { out.set(a); return out; }
  const R = Math.ceil(sigma * 3), w = [];
  let sum = 0;
  for (let i = -R; i <= R; i++) { const v = Math.exp((-i * i) / (2 * sigma * sigma)); w.push(v); sum += v; }
  // Reflect about the ends so a steady move keeps its trend.
  const at = (i) => (i < 0 ? 2 * a[0] - a[Math.min(n - 1, -i)] : i >= n ? 2 * a[n - 1] - a[Math.max(0, 2 * (n - 1) - i)] : a[i]);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = -R; j <= R; j++) s += w[j + R] * at(i + j);
    out[i] = s / sum;
  }
  return out;
}
// Lower envelope: each sample at most the minimum of its neighbourhood,
// then smoothed, so the result stays under `a` almost everywhere.
export function minBlur(a, sigma, sign = 1) {
  const n = a.length, R = Math.ceil(sigma * 1.6), m = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let v = Infinity;
    for (let j = Math.max(0, i - R); j <= Math.min(n - 1, i + R); j++) v = Math.min(v, a[j] * sign);
    m[i] = v * sign;
  }
  return blur(m, sigma);
}
