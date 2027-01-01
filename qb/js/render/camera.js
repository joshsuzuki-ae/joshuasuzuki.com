import { CENTER_X, FIELD_WIDTH } from "../sim/field.js";
import { predictRoute } from "../sim/engine.js";
import { later } from "../app/play-moment.js";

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
//
// The camera frames the action, not the field: the huddle and the defense,
// then the formation and the defense, then as far as the routes reach, the
// ball's flight and the catch, then the ball carrier. It comes as close as it
// can while every player in the shot (feet and helmet) stays inside the safe
// area of the screen. `replay` is the lower SkyCam used for replays;
// `opts.huddle` frames the huddle; `opts.figScale` is how much the figures
// are drawn beyond true size.
export function cameraGoal(cam, state, aspect, replay = false, opts = {}) {
  const los = state.los;
  const narrow = aspect < 1.1;
  if (cam.mode === "all22") {
    // Film view: high above, looking nearly straight down at the whole play.
    return { x: CENTER_X, y: los - (narrow ? 22 : 16), z: narrow ? 88 : 66, lx: CENTER_X, ly: los + 10, lz: 0, fov: narrow ? 50 : 46 };
  }
  const fov = narrow ? 58 : 44;
  const elev = replay ? (narrow ? 0.66 : 0.42) : narrow ? 0.78 : 0.56;
  const pts = framePoints(state, !!opts.huddle);
  // The caption card covers the bottom of the screen during the huddle:
  // `opts.cardTop` is its top edge as a fraction of the screen height.
  const safe = opts.safe
    ? { ...SAFE, ...opts.safe }
    : opts.huddle
      ? { ...SAFE, bottom: Math.max(0.45, Math.min(SAFE.bottom, Math.floor(((opts.cardTop ?? 1) - 0.05) * 20) / 20)) }
      : SAFE;
  // Most shots hold still (huddle, line, the pocket): solve only when what
  // has to be in the shot, or the screen, changes.
  let key = `${aspect.toFixed(3)}|${fov}|${elev}|${opts.figScale}|${safe.left.toFixed(3)}|${safe.right.toFixed(3)}|${safe.top.toFixed(3)}|${safe.bottom.toFixed(3)}`;
  for (const [x, y, z] of pts) key += `|${Math.round(x * 4)},${Math.round(y * 4)},${Math.round((z || 0) * 4)}`;
  if (key !== solved.key) {
    solved.key = key;
    solved.goal = fitShot(pts, aspect, fov, elev, (opts.figScale || 1) * 2.1, narrow ? 22 : 18, safe);
  }
  return solved.goal;
}

const solved = { key: "", goal: null };

const frames = new WeakMap();
const lines = new WeakMap();
const near = (list, x, y, r) => list.filter((p) => Math.hypot(p.x - x, p.y - y) < r);

// What has to be in the shot.
function framePoints(state, huddle) {
  const all = [...state.offense, ...state.defense];
  const at = (list) => list.map((p) => [p.x, p.y]);
  if (huddle) {
    const hx = state.ballX;
    const hy = state.los - 9;
    return [[hx - 3.5, hy - 2.5], [hx + 3.5, hy + 2.5], ...at(state.defense)];
  }
  if (state.phase === "presnap") {
    // Framed from the alignment, with room for shifts and motion, and held
    // so pre-snap movement doesn't keep nudging the shot.
    let f = lines.get(state.byId);
    if (!f) {
      f = at(all);
      const xs = f.map((p) => p[0]);
      const y = state.los;
      f.push([Math.min(...xs) - 2, y], [Math.max(...xs) + 2, y]);
      lines.set(state.byId, f);
    }
    return f;
  }
  const b = state.ball;
  // From contact on, hold the shot on where he goes down.
  const T = state.tackle;
  if (T && T.spot && state.phase !== "live" && (state.carrier || state.qbRunner)) {
    const c = state.byId[T.carrier] || state.qb;
    return at(near(all, T.spot.x, T.spot.y, 9)).concat([[c.x, c.y], [T.spot.x, T.spot.y + 5]]);
  }
  if (state.qbRunner && state.phase !== "dead") return at(near(all, state.qb.x, state.qb.y, 9)).concat([[state.qb.x, state.qb.y + 6]]);
  if (state.carrier && (state.phase === "yac" || state.phase === "dead")) {
    const c = state.byId[state.carrier];
    return at(near(all, c.x, c.y, 9)).concat([[c.x, c.y + 5]]);
  }
  if ((state.phase === "air" || state.phase === "dead") && b && b.target && state.throwInfo && !state.throwInfo.throwaway) {
    // Follow the ball to the catch point: the ball, the target and whoever
    // is around him.
    const t = b.target;
    const pts = at(near(all, t.x, t.y, 7)).concat([[t.x, t.y]]);
    // The ball keeps its height, so a lob's apex stays in the shot too.
    if (state.phase === "air" && b.x !== undefined) pts.push([b.x, b.y, (b.z || 0) + 0.8]);
    return pts;
  }
  if (state.phase === "live" || state.phase === "air") {
    // As far as the routes reach in the next couple of seconds, plus the
    // defense and the QB's drop; held steady for the play so the shot is calm.
    let f = frames.get(state.byId);
    if (!f) {
      const dropY = state.los - (state.drop ? state.drop.setDepth : 7);
      f = [[state.qb.x, dropY - 1], ...at(state.defense)];
      for (const r of state.receivers.length ? state.receivers : state.offense.filter((o) => o.readNum)) {
        const q = predictRoute(r, later(state, 2.2), state);
        f.push([r.x, r.y], [q.x, q.y]);
      }
      f.box = bounds(f);
      frames.set(state.byId, f);
    }
    // Grow the held shot when a defender or receiver leaves it (a corner
    // carrying his man wide), led a little along his path; never shrink it.
    const bx = f.box;
    for (const p of state.receivers.length ? [...state.receivers, ...state.defense] : state.defense) {
      if (p.x >= bx.x0 - 0.5 && p.x <= bx.x1 + 0.5 && p.y >= bx.y0 - 0.5 && p.y <= bx.y1 + 0.5) continue;
      f.push([p.x + p.vx * 0.6 + Math.sign(p.x - (bx.x0 + bx.x1) / 2) * 1.5, p.y + p.vy * 0.6]);
      f.box = bounds(f);
    }
    return f;
  }
  return at(all);
}

function bounds(pts) {
  const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (const [x, y] of pts) {
    b.x0 = Math.min(b.x0, x);
    b.x1 = Math.max(b.x1, x);
    b.y0 = Math.min(b.y0, y);
    b.y1 = Math.max(b.y1, y);
  }
  return b;
}

const shot = createCamera();
const SAFE = { left: 0.05, right: 0.95, top: 0.19, bottom: 0.87 };

// The closest camera, at this pitch, that keeps every point (feet on the
// turf, helmet `headZ` above) inside the safe area.
function fitShot(pts, aspect, fov, elev, headZ, minD, SAFE) {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  let cx = Math.max(4, Math.min(FIELD_WIDTH - 4, (x0 + x1) / 2));
  let ly = (y0 + y1) / 2;
  const asymmetricX = Math.abs(SAFE.left + SAFE.right - 1) > 0.01;
  const cosE = Math.cos(elev);
  const sinE = Math.sin(elev);
  const place = (D) => {
    shot.x = cx;
    shot.lx = cx;
    shot.y = ly - D * cosE;
    shot.z = D * sinE;
    shot.ly = ly;
    shot.lz = 0;
    shot.fov = fov;
    updateBasis(shot, aspect, 1);
  };
  // Extents of the points on screen, or null if any falls behind the camera.
  const extent = () => {
    let a = Infinity;
    let b = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (const [x, y, z] of pts) {
      const g = project(shot, x, y, 0);
      const t = project(shot, x, y, Math.max(headZ, z || 0));
      if (!g || !t) return null;
      a = Math.min(a, g.x, t.x);
      b = Math.max(b, g.x, t.x);
      top = Math.min(top, t.y);
      bottom = Math.max(bottom, g.y);
    }
    return { a, b, top, bottom };
  };
  const fits = (D) => {
    place(D);
    const e = extent();
    return e && e.a >= SAFE.left * aspect && e.b <= SAFE.right * aspect && e.top >= SAFE.top && e.bottom <= SAFE.bottom;
  };
  let D = 110;
  for (let pass = 0; pass < 4; pass++) {
    let lo = minD;
    let hi = 110;
    if (fits(lo)) hi = lo;
    else
      for (let i = 0; i < 14; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) hi = mid;
        else lo = mid;
      }
    D = hi;
    // Center the shot in the safe area, then fit again.
    place(D);
    const e = extent();
    if (!e) break;
    const offX = asymmetricX ? (e.a + e.b) / 2 - ((SAFE.left + SAFE.right) / 2) * aspect : 0;
    const off = (e.top + e.bottom) / 2 - (SAFE.top + SAFE.bottom) / 2;
    if (Math.abs(off) < 0.01 && Math.abs(offX) < 0.01) break;
    const g = unproject(shot, aspect / 2 + offX, 0.5 + off);
    if (!g) break;
    if (asymmetricX) cx = g.x;
    ly = g.y;
  }
  place(D);
  return { x: shot.x, y: shot.y, z: shot.z, lx: shot.lx, ly: shot.ly, lz: 0, fov };
}

export function easeCamera(cam, goal, dt, snap = false) {
  const k = snap ? 1 : 1 - Math.exp(-dt * 3.2);
  for (const key of ["x", "y", "z", "ly", "lz", "fov"]) cam[key] += (goal[key] - cam[key]) * k;
  cam.lx = cam.x;
}
