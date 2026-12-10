import { CENTER_X, FIELD_WIDTH } from "../sim/field.js";

const FIELD_HALF = FIELD_WIDTH / 2;

// A pinhole camera over the field. World: x across, y downfield, z up (yards).
export function createCamera() {
  return { x: CENTER_X, y: 0, z: 12, lx: CENTER_X, ly: 20, lz: 0, fov: 50, mode: "broadcast", basis: null, W: 1, H: 1 };
}

function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function normalize(a) {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

export function updateBasis(cam, W, H) {
  const pos = [cam.x, cam.y, cam.z];
  const f = normalize(sub([cam.lx, cam.ly, cam.lz], pos));
  const r = normalize(cross(f, [0, 0, 1]));
  const u = cross(r, f);
  const focal = H / 2 / Math.tan((cam.fov * Math.PI) / 360);
  cam.basis = { pos, f, r, u, focal };
  cam.W = W;
  cam.H = H;
}

export function project(cam, x, y, z = 0) {
  const { pos, f, r, u, focal } = cam.basis;
  const d = [x - pos[0], y - pos[1], z - pos[2]];
  const zc = dot(d, f);
  if (zc < 0.4) return null;
  return { x: cam.W / 2 + (focal * dot(d, r)) / zc, y: cam.H / 2 - (focal * dot(d, u)) / zc, depth: zc, scale: focal / zc };
}

// Screen point → point on the turf (z = 0).
export function unproject(cam, sx, sy) {
  const { pos, f, r, u, focal } = cam.basis;
  const px = (sx - cam.W / 2) / focal;
  const py = -(sy - cam.H / 2) / focal;
  const dir = [f[0] + r[0] * px + u[0] * py, f[1] + r[1] * px + u[1] * py, f[2] + r[2] * px + u[2] * py];
  if (dir[2] >= -1e-4) return null;
  const t = -pos[2] / dir[2];
  return { x: pos[0] + dir[0] * t, y: pos[1] + dir[1] * t };
}

// Where the camera wants to be for this moment of the play. Every angle looks
// straight downfield (no yaw), like a broadcast camera behind the offense; the
// field renderer depends on that to draw the turf in horizontal strips.
// `replay` is the lower, tighter SkyCam used for replays.
export function cameraGoal(cam, state, aspect, replay = false) {
  const los = state.los;
  const narrow = aspect < 1.1;
  if (cam.mode === "all22") {
    // Film view: high above, looking nearly straight down at the whole play.
    return { x: CENTER_X, y: los - (narrow ? 22 : 16), z: narrow ? 88 : 66, lx: CENTER_X, ly: los + 10, lz: 0, fov: narrow ? 50 : 46 };
  }
  // Back the camera off until both sidelines at the line are in frame (with a
  // little margin), so the corners are always readable.
  const fov = narrow ? 62 : 46;
  const tanH = Math.tan((fov * Math.PI) / 360) * aspect;
  const need = (FIELD_HALF + 2) / tanH;
  // Portrait screens can't fit the width from behind, so go higher and steeper.
  const elev = replay ? (narrow ? 0.78 : 0.44) : narrow ? 0.95 : 0.58;
  const reach = replay ? (narrow ? 0.7 : 0.8) : narrow ? 0.78 : 0.92;
  let back = need * Math.cos(elev) * reach;
  let height = need * Math.sin(elev) * reach;
  let fx = CENTER_X + (state.ballX - CENTER_X) * 0.25;
  let look = los + (narrow ? 12 : 13);
  if (state.phase === "air" && state.ball && state.ball.target) {
    const deep = state.ball.target.y - los;
    if (deep > 18) {
      look = los + 13 + (deep - 18) * 0.7;
      back -= Math.min(6, (deep - 18) * 0.3);
    }
    fx = CENTER_X + (state.ball.target.x - CENTER_X) * 0.4;
  }
  if ((state.phase === "yac" || state.phase === "dead") && state.carrier) {
    const c = state.byId[state.carrier];
    const ahead = c.y - los;
    if (ahead > 8) {
      look = c.y + 8;
      const cx = CENTER_X + (c.x - CENTER_X) * 0.45;
      return { x: cx, y: c.y - back * 0.8, z: height * 0.85, lx: cx, ly: look, lz: 0, fov };
    }
  }
  if (state.qbRunner) {
    const q = state.qb;
    const qx = CENTER_X + (q.x - CENTER_X) * 0.5;
    return { x: qx, y: q.y - back * 0.85, z: height * 0.9, lx: qx, ly: q.y + 12, lz: 0, fov };
  }
  return { x: fx, y: los - back, z: height, lx: fx, ly: look, lz: 0, fov };
}

export function easeCamera(cam, goal, dt, snap = false) {
  const k = snap ? 1 : 1 - Math.exp(-dt * 3.2);
  for (const key of ["x", "y", "z", "ly", "lz", "fov"]) cam[key] += (goal[key] - cam[key]) * k;
  cam.lx = cam.x;
}
