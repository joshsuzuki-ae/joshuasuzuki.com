import { FIELD_WIDTH, CENTER_X } from "../sim/field.js";
import { createCamera, updateBasis, project, unproject } from "../render/camera.js";
import { predictRoute } from "../sim/engine.js";
import { createFollow, followSet, followTo } from "./interpolate.js";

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
// With shot.soft a man coming within reach is drawn into the shot over the
// last `FEATHER` yards, so the camera's goal doesn't jump when he crosses.
const FEATHER = 4;
function around(list, x, y, r, shot) {
  if (!shot.soft) return at(near(list, x, y, r));
  const pts = [];
  const core = r - 1.5;
  for (const p of list) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d >= core + FEATHER) continue;
    const u = Math.max(0, (d - core) / FEATHER);
    const k = 1 - u * u * (3 - 2 * u);
    pts.push([x + (p.x - x) * k, y + (p.y - y) * k]);
  }
  return pts;
}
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
    if (!f || f.kind !== "line" || f.routes !== shot.routes || !!f.holdBottom !== !!shot.holdBottom) {
      const pts = at(all);
      const xs = pts.map((p) => p[0]);
      const xa = Math.min(...xs) - 2;
      const xb = Math.max(...xs) + 2;
      pts.push([xa, s.los], [xb, s.los]);
      if (shot.routes && !shot.narrow) for (const r of shot.routes) if (!r.block && (r.readNum || shot.holdBottom)) for (const q of r.pts.slice(0, 4)) pts.push([Math.max(xa - 1, Math.min(xb + 1, q.x)), Math.min(q.y, s.los + 13)]);
      if (shot.holdBottom && (!shot.routes || !shot.routes.length) && !s.defense.length) pts.push([s.ballX, s.los + 7]);
      f = { kind: "line", routes: shot.routes, holdBottom: !!shot.holdBottom, pts };
      held.set(s.byId, f);
    }
    return f.pts;
  }
  const b = s.ball;
  if (s.qbRunner && s.phase !== "dead") return around(all, s.qb.x, s.qb.y, 9, shot).concat([[s.qb.x, s.qb.y + 6]]);
  if (s.carrier && (s.phase === "yac" || s.phase === "dead")) {
    const c = s.byId[s.carrier];
    return around(all, c.x, c.y, 9, shot).concat([[c.x, c.y + 5]]);
  }
  if ((s.phase === "air" || s.phase === "dead") && b && b.target && s.throwInfo && !s.throwInfo.throwaway) {
    // Follow the ball to the catch: the ball, the target and whoever is there.
    const t = b.target;
    const pts = around(all, t.x, t.y, 7.5, shot).concat([[t.x, t.y], [t.x - 3, t.y - 2], [t.x + 3, t.y + 2]]);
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

// Where a camera behind the near goal line may be: on the field side of the
// wall, or over the stands with the seats well below it, and never behind
// the rim (from out there the bowl itself is in the way). The stands are
// stadium.js's: a wall 25 yards behind the goal line, a lower bowl rising
// 28 yards back to 15 up, an upper one from there to the rim 52 back and 38
// up.
const WALL = -25;
const RIM_BACK = 52;
const CLEAR = 3;
const seatsAt = (d) => (d <= 28 ? 1.7 + (Math.max(0, d - 0.4) * 13.3) / 27.6 : Math.max(18.2, 18.2 + ((d - 26.5) * 19.8) / 25.5));
export function inStadium(y, z) {
  const d = WALL - y;
  if (d <= 0) return z > 2;
  return d <= RIM_BACK && z >= seatsAt(d) + CLEAR;
}

// The closest camera at pitch `elev` (radians above the turf) and vertical
// `fov` that keeps every point, feet on the turf and helmet `headZ` above,
// inside `safe` (fractions of the screen left clear of the graphics).
// `ok` is false when nothing inside the stadium does; the pose is then the
// nearest one to it that is.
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
  // The camera `D` back is somewhere it may be.
  const allowed = (D) => inStadium(ly - D * cosE, D * sinE);
  let D = maxD;
  let ok = false;
  for (let pass = 0; pass < 4; pass++) {
    // The nearest distance that fits everything, wherever that puts it.
    let lo = minD;
    let hi = maxD;
    const fit = fits(hi);
    if (fit) {
      if (fits(lo)) hi = lo;
      else
        for (let i = 0; i < 16; i++) {
          const mid = (lo + hi) / 2;
          if (fits(mid)) hi = mid;
          else lo = mid;
        }
    }
    // From there, the nearest place the camera may be: farther back if
    // there is one (it still fits), else as far back as it may go.
    D = hi;
    ok = fit && allowed(D);
    if (!ok) {
      let far = -1;
      if (fit) for (let d = D; d <= maxD && far < 0; d += 1) if (allowed(d)) far = d;
      if (far >= 0) {
        D = far;
        ok = true;
      } else {
        while (D > minD && !allowed(D)) D -= 1;
        D = Math.max(minD, D);
      }
    }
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

// The shot as asked. When it can't be had from anywhere in the stadium (a
// short, wide screen with panels open, a formation backed up on its own
// goal line), in this order: a steeper one; one that lets the play run
// under the side panels rather than shrink it; one that uses the top of the
// picture the stadium was left (o.top is how far down the graphics really
// come); and one that lets the play run under the graphics along the bottom.
// Variant of fitShot for a tall bottom sheet (holdBottom): keeps the
// formation centered inside an off-center safe band at every candidate
// distance D, so the binary search stays monotonic even when safe.bottom is
// above the screen midline.
function fitBand(pts, { aspect, fov, elev, headZ = 2.2, minD = 14, maxD = 170, safe }) {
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
  const baseX = Math.max(2, Math.min(FIELD_WIDTH - 2, (x0 + x1) / 2));
  const baseY = (y0 + y1) / 2;
  const cosE = Math.cos(elev);
  const sinE = Math.sin(elev);
  const tanH = Math.tan((fov * Math.PI) / 360);
  const midX = (safe.left + safe.right) / 2;
  const midY = (safe.top + safe.bottom) / 2;
  let kx = (0.5 - midX) * 2 * tanH * aspect;
  let ky = ((midY - 0.5) * 2 * tanH) / Math.max(0.25, sinE);
  const place = (D) => {
    const cx = baseX + kx * D;
    const ly = baseY + ky * D;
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
  const allowed = (D) => inStadium(baseY + ky * D - D * cosE, D * sinE);
  let D = maxD;
  let ok = false;
  for (let pass = 0; pass < 4; pass++) {
    let lo = minD;
    let hi = maxD;
    const fit = fits(hi);
    if (fit) {
      if (fits(lo)) hi = lo;
      else
        for (let i = 0; i < 16; i++) {
          const mid = (lo + hi) / 2;
          if (fits(mid)) hi = mid;
          else lo = mid;
        }
    }
    D = hi;
    ok = fit && allowed(D);
    if (!ok) {
      let far = -1;
      if (fit) for (let d = D; d <= maxD && far < 0; d += 1) if (allowed(d)) far = d;
      if (far >= 0) {
        D = far;
        ok = true;
      } else {
        while (D > minD && !allowed(D)) D -= 1;
        D = Math.max(minD, D);
      }
    }
    place(D);
    const e = extent();
    if (!e) break;
    const offY = (e.top + e.bottom) / 2 - midY;
    const offX = (e.a + e.b) / 2 - midX * aspect;
    if (Math.abs(offY) < 0.008 && Math.abs(offX) < 0.008 * aspect) break;
    const g = unproject(probe, aspect / 2 + offX, 0.5 + offY);
    if (!g) break;
    kx = (g.x - baseX) / D;
    ky = (g.y - baseY) / D;
  }
  place(D);
  return { x: probe.x, y: probe.y, z: probe.z, lx: probe.lx, ly: probe.ly, lz: 0, fov, ok };
}

function fitWithin(pts, o) {
  const wide = { ...o.safe, left: 0.03, right: 0.97 };
  const tall = { ...wide, top: Math.min(o.safe.top, o.top ?? o.safe.top) };
  if (o.holdBottom) {
    // Keep the play above a bottom sheet (e.g. HC1's play sheet): reclaim top
    // headroom and allow a steeper overhead angle before widening across side
    // panels, and never relax safe.bottom under the sheet.
    const high = { ...o.safe, top: Math.min(o.safe.top, o.top ?? o.safe.top) };
    let best = null;
    for (const safe of [o.safe, high, wide, tall]) {
      for (const k of [1, 1.35, 1.8, 2.4, 3.2, 4.2]) {
        const g = fitBand(pts, { ...o, safe, elev: Math.min(1.38, o.elev * k) });
        if (g.ok) return g;
        best = best || g;
      }
    }
    return best;
  }
  const full = { ...tall, bottom: Math.max(tall.bottom, 0.84) };
  let best = null;
  for (const safe of [o.safe, wide, tall, full]) {
    for (const k of [1, 1.35, 1.8, 2.4]) {
      const g = fitShot(pts, { ...o, safe, elev: Math.min(1.1, o.elev * k) });
      if (g.ok) return g;
      best = best || g;
    }
  }
  return best;
}

// shot: { aspect, huddle, replay, routes, safe, figScale, holdBottom }
function broadcast(state, shot) {
  const narrow = shot.aspect < 1;
  const air = state.phase === "air" || (state.phase === "dead" && !state.carrier);
  const safe = { ...shot.safe };
  // Leave the top of the picture to the stadium. A tall screen looks down
  // more steeply: the formation's width sets how close the camera can come,
  // so the height goes to seeing the routes downfield.
  const top = safe.top;
  safe.top = Math.max(safe.top, narrow ? 0.27 : 0.3);
  // On a short screen with tall graphics along the bottom that leaves a
  // thin band, and a thin band is a far camera: the play gets the top of
  // the picture back, as far as it takes.
  const ROOM = 0.36;
  if (safe.bottom - safe.top < ROOM) safe.top = Math.max(top, safe.bottom - ROOM);
  let elev = narrow ? (shot.huddle ? 0.5 : 0.62) : shot.huddle ? 0.28 : air ? 0.34 : 0.31;
  let fov = narrow ? 40 : 42;
  let minD = narrow ? 22 : air ? 16 : 13;
  if (shot.replay) {
    // The replay angle: lower and tighter.
    elev *= 0.8;
    fov -= 4;
    minD = Math.max(11, minD - 3);
  }
  return fitWithin(framePoints(state, { ...shot, narrow }), { aspect: shot.aspect, fov, elev, headZ: 2.2 * shot.figScale, minD, safe, top, holdBottom: !!shot.holdBottom });
}

// Film view: high in the end zone, the whole play in the frame.
function all22(state, shot) {
  const narrow = shot.aspect < 1;
  const down = shot.holdBottom ? 20 : 26;
  const pts = at([...state.offense, ...state.defense]).concat([[CENTER_X, state.los + down], [1, state.los], [FIELD_WIDTH - 1, state.los]]);
  if (shot.huddle) pts.push([state.ballX, state.los - 11]);
  const fov = shot.holdBottom ? (narrow ? 40 : 42) : narrow ? 34 : 26;
  return fitWithin(pts, { aspect: shot.aspect, fov, elev: narrow ? 1.0 : 0.82, headZ: 2.2 * shot.figScale, minD: 30, safe: shot.safe, holdBottom: !!shot.holdBottom });
}

export const RIGS = { broadcast, all22 };
const POSE = ["x", "y", "z", "lx", "ly", "lz", "fov"];

export function cameraGoal(mode, state, shot) {
  return (RIGS[mode] || broadcast)(state, shot);
}

// The camera gathers speed into a move and sheds it coming out, and arrives
// in about the time a plain ease of 3.4 a second would.
const GLIDE = 11.5;
const glides = new WeakMap();
export function easePose(cam, goal, dt, snap) {
  let g = glides.get(cam);
  if (!g) {
    g = POSE.map(() => createFollow());
    glides.set(cam, g);
  }
  for (let i = 0; i < POSE.length; i++) {
    const key = POSE[i];
    const f = g[i];
    if (snap || cam[key] === undefined || Number.isNaN(cam[key])) cam[key] = followSet(f, goal[key]);
    else {
      if (f.out.x !== cam[key]) followSet(f, cam[key]);
      cam[key] = followTo(f, goal[key], GLIDE, dt);
    }
  }
  return cam;
}
