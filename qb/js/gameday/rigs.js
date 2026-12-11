import { FIELD_WIDTH, CENTER_X } from "../sim/field.js";
import { createCamera, updateBasis, project, unproject } from "../render/camera.js";
import { predictRoute } from "../sim/engine.js";

// Camera rigs. A rig answers one question: for this moment of the play, where
// is the camera and what is it looking at? It returns a pose
// { x, y, z, lx, ly, lz, fov } in field yards and knows nothing about the
// scene. The broadcast rig is the low SkyCam behind the offense; All-22 is
// the high end-zone film angle. A first-person rig would return the
// quarterback's eye point and a look target from his eyes' angle; nothing
// else would need to change, because hover and click go through whatever
// camera is live (index.js project and unproject).

const near = (list, x, y, r) => list.filter((p) => Math.hypot(p.x - x, p.y - y) < r);
const at = (list) => list.map((p) => [p.x, p.y]);
const held = new WeakMap();

// What has to be in the shot.
export function framePoints(state, shot) {
  const s = state;
  const all = [...s.offense, ...s.defense];
  if (shot.huddle) {
    const hx = s.ballX;
    const hy = s.los - 9;
    return [[hx - 3.6, hy - 2.6], [hx + 3.6, hy + 2.6], ...at(s.defense)];
  }
  if (s.phase === "presnap") {
    // Framed from the alignment and the routes' first breaks, and held, so
    // shifts and motion don't keep nudging the shot.
    let f = held.get(s.byId);
    if (!f || f.kind !== "line" || f.routes !== shot.routes) {
      const pts = at(all);
      const xs = pts.map((p) => p[0]);
      const xa = Math.min(...xs) - 2;
      const xb = Math.max(...xs) + 2;
      pts.push([xa, s.los], [xb, s.los]);
      if (shot.routes && !shot.narrow) for (const r of shot.routes) if (!r.block && r.readNum) for (const q of r.pts.slice(0, 4)) pts.push([Math.max(xa - 1, Math.min(xb + 1, q.x)), Math.min(q.y, s.los + 13)]);
      f = { kind: "line", routes: shot.routes, pts };
      held.set(s.byId, f);
    }
    return f.pts;
  }
  const b = s.ball;
  if (s.qbRunner && s.phase !== "dead") return at(near(all, s.qb.x, s.qb.y, 9)).concat([[s.qb.x, s.qb.y + 6]]);
  if (s.carrier && (s.phase === "yac" || s.phase === "dead")) {
    const c = s.byId[s.carrier];
    return at(near(all, c.x, c.y, 9)).concat([[c.x, c.y + 5]]);
  }
  if ((s.phase === "air" || s.phase === "dead") && b && b.target && s.throwInfo && !s.throwInfo.throwaway) {
    // Follow the ball to the catch: the ball, the target and whoever is there.
    const t = b.target;
    const pts = at(near(all, t.x, t.y, 7.5)).concat([[t.x, t.y], [t.x - 3, t.y - 2], [t.x + 3, t.y + 2]]);
    if (s.phase === "air" && b.x !== undefined) pts.push([b.x, b.y], [b.x, b.y - 1.5]);
    return pts;
  }
  if (s.phase === "live" || s.phase === "air") {
    // As far as the routes reach in the next couple of seconds, the defense
    // and the drop; held for the play so the shot is calm.
    let f = held.get(s.byId);
    if (!f || f.kind !== "live") {
      const dropY = s.los - (s.drop ? s.drop.setDepth : 7);
      const pts = [[s.qb.x, dropY - 1], ...at(s.defense)];
      for (const r of s.receivers.length ? s.receivers : s.offense.filter((o) => o.readNum)) {
        const q = predictRoute(r, 2.2, s);
        pts.push([r.x, r.y], [q.x, q.y]);
      }
      f = { kind: "live", pts };
      held.set(s.byId, f);
    }
    return f.pts;
  }
  return at(all);
}

const probe = createCamera();

// How far behind the near goal line the camera may back up: over the first
// rows of the stands, where it is still above the seats. Past that it would
// be inside them, so the only other place for it is above the rim.
const BACK = 32;
const RIM = 48;

// The closest camera at pitch `elev` (radians above the turf) and vertical
// `fov` that keeps every point, feet on the turf and helmet `headZ` above,
// inside `safe` (fractions of the screen left clear of the graphics).
// `ok` is false when nothing inside the stadium does; the pose is then the
// farthest one allowed.
export function fitShot(pts, { aspect, fov, elev, headZ = 2.2, minD = 14, maxD = 170, safe }) {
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
  let cx = Math.max(2, Math.min(FIELD_WIDTH - 2, (x0 + x1) / 2));
  let ly = (y0 + y1) / 2;
  const cosE = Math.cos(elev);
  const sinE = Math.sin(elev);
  const place = (D) => {
    probe.x = cx;
    probe.lx = cx;
    probe.y = ly - D * cosE;
    probe.z = D * sinE;
    probe.ly = ly;
    probe.lz = 0;
    probe.fov = fov;
    updateBasis(probe, aspect, 1);
  };
  const extent = () => {
    let a = Infinity;
    let b = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (const [x, y] of pts) {
      const g = project(probe, x, y, 0);
      const t = project(probe, x, y, headZ);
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
    return e && e.a >= safe.left * aspect && e.b <= safe.right * aspect && e.top >= safe.top && e.bottom <= safe.bottom;
  };
  let D = maxD;
  let ok = false;
  for (let pass = 0; pass < 4; pass++) {
    // On the field side of the stands; failing that, up above the rim.
    let lo = minD;
    let hi = Math.min(maxD, Math.max(minD, (ly + BACK) / cosE));
    ok = fits(hi);
    if (!ok && RIM / sinE < maxD && fits(maxD)) {
      lo = Math.max(hi, RIM / sinE);
      hi = maxD;
      ok = true;
    }
    if (ok) {
      if (fits(lo)) hi = lo;
      else
        for (let i = 0; i < 16; i++) {
          const mid = (lo + hi) / 2;
          if (fits(mid)) hi = mid;
          else lo = mid;
        }
    }
    D = hi;
    place(D);
    const e = extent();
    if (!e) break;
    // Center the group in the clear part of the screen, then fit again.
    const offY = (e.top + e.bottom) / 2 - (safe.top + safe.bottom) / 2;
    const offX = (e.a + e.b) / 2 - ((safe.left + safe.right) / 2) * aspect;
    if (Math.abs(offY) < 0.008 && Math.abs(offX) < 0.008 * aspect) break;
    const g = unproject(probe, aspect / 2 + offX, 0.5 + offY);
    if (!g) break;
    ly = g.y;
    cx = g.x;
  }
  place(D);
  return { x: probe.x, y: probe.y, z: probe.z, lx: probe.lx, ly: probe.ly, lz: 0, fov, ok };
}

// The shot as asked; when it can't be had (a short, wide screen with panels
// open, a formation backed up on its own goal line), a steeper one, and then
// one that lets the play run under the side panels rather than shrink it.
function fitWithin(pts, o) {
  let best = null;
  for (const safe of [o.safe, { ...o.safe, left: 0.03, right: 0.97 }]) {
    for (const k of [1, 1.35, 1.8, 2.4]) {
      const g = fitShot(pts, { ...o, safe, elev: Math.min(1.1, o.elev * k) });
      if (g.ok) return g;
      best = best || g;
    }
  }
  return best;
}

// shot: { aspect, huddle, replay, routes, safe, figScale }
function broadcast(state, shot) {
  const narrow = shot.aspect < 1;
  const air = state.phase === "air" || (state.phase === "dead" && !state.carrier);
  const safe = { ...shot.safe };
  // Leave the top of the picture to the stadium. A tall screen looks down
  // more steeply: the formation's width sets how close the camera can come,
  // so the height goes to seeing the routes downfield.
  safe.top = Math.max(safe.top, narrow ? 0.27 : 0.3);
  let elev = narrow ? (shot.huddle ? 0.5 : 0.62) : shot.huddle ? 0.28 : air ? 0.34 : 0.31;
  let fov = narrow ? 40 : 42;
  let minD = narrow ? 22 : air ? 16 : 13;
  if (shot.replay) {
    // The replay angle: lower and tighter.
    elev *= 0.8;
    fov -= 4;
    minD = Math.max(11, minD - 3);
  }
  return fitWithin(framePoints(state, { ...shot, narrow }), { aspect: shot.aspect, fov, elev, headZ: 2.2 * shot.figScale, minD, safe });
}

// Film view: high in the end zone, the whole play in the frame.
function all22(state, shot) {
  const narrow = shot.aspect < 1;
  const pts = at([...state.offense, ...state.defense]).concat([[CENTER_X, state.los + 26], [1, state.los], [FIELD_WIDTH - 1, state.los]]);
  if (shot.huddle) pts.push([state.ballX, state.los - 11]);
  return fitWithin(pts, { aspect: shot.aspect, fov: narrow ? 34 : 26, elev: narrow ? 1.0 : 0.82, headZ: 2.2 * shot.figScale, minD: 30, safe: shot.safe });
}

export const RIGS = { broadcast, all22 };
const POSE = ["x", "y", "z", "lx", "ly", "lz", "fov"];

export function cameraGoal(mode, state, shot) {
  return (RIGS[mode] || broadcast)(state, shot);
}

export function easePose(cam, goal, dt, snap) {
  const k = snap ? 1 : 1 - Math.exp(-dt * 3.4);
  for (const key of POSE) cam[key] = cam[key] === undefined || Number.isNaN(cam[key]) ? goal[key] : cam[key] + (goal[key] - cam[key]) * k;
  return cam;
}
