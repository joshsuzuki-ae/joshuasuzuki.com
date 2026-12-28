import { FIELD_WIDTH, CENTER_X } from "../sim/field.js";
import { createCamera, updateBasis, project, unproject } from "../render/camera.js";
import { predictRoute } from "../sim/engine.js";
import { ballHeightAt } from "../sim/ball.js";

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
const spread = new WeakMap();

// Around the man with the ball: a box centered on him, as wide as the men
// near him reach, eased so one stepping in or out doesn't pump the shot.
function aroundCarrier(s, c, all, lead) {
  let rx = 4;
  let back = 3;
  for (const p of all) {
    const d = Math.hypot(p.x - c.x, p.y - c.y);
    if (d >= 11) continue;
    // Men fade out of the frame between 7 and 11 yards off.
    const w = d <= 7 ? 1 : (11 - d) / 4;
    rx = Math.max(rx, Math.abs(p.x - c.x) * w);
    back = Math.max(back, (c.y - p.y) * w);
  }
  let m = spread.get(s.byId);
  if (!m || m.id !== c.id || s.t < m.t) m = { id: c.id, rx, back, t: s.t };
  else {
    const k = 1 - Math.exp(-Math.max(0, s.t - m.t) * 1.5);
    m.rx += (rx - m.rx) * k;
    m.back += (back - m.back) * k;
    m.t = s.t;
  }
  spread.set(s.byId, m);
  return [[c.x - m.rx, c.y - m.back], [c.x + m.rx, c.y - m.back], [c.x - m.rx, c.y + lead], [c.x + m.rx, c.y + lead], [c.x, c.y + lead]];
}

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
  if (shot.follow) {
    if (s.qbRunner && (s.phase !== "dead" || !s.carrier)) return aroundCarrier(s, s.qb, all, 6);
    if (s.carrier && (s.phase === "yac" || s.phase === "dead") && s.byId[s.carrier]) return aroundCarrier(s, s.byId[s.carrier], all, 5);
  }
  if (s.qbRunner && s.phase !== "dead") return at(near(all, s.qb.x, s.qb.y, 9)).concat([[s.qb.x, s.qb.y + 6]]);
  if (s.carrier && (s.phase === "yac" || s.phase === "dead")) {
    const c = s.byId[s.carrier];
    return at(near(all, c.x, c.y, 9)).concat([[c.x, c.y + 5]]);
  }
  if ((s.phase === "air" || s.phase === "dead") && b && b.target && s.throwInfo && !s.throwInfo.throwaway) {
    // Follow the ball to the catch: the ball, the target and whoever is there.
    const t = b.target;
    const pts = at(near(all, t.x, t.y, 7.5)).concat([[t.x, t.y], [t.x - 3, t.y - 2], [t.x + 3, t.y + 2]]);
    if (s.phase === "air" && b.x !== undefined) {
      if (shot.follow) {
        // The ball at its own height, and a little of the way on.
        const z = Math.max(0, b.z || 0) + 0.8;
        pts.push([b.x, b.y, z], [b.x, b.y - 1.5, z]);
        if (b.from && b.T && Number.isFinite(b.vz0)) {
          const now = Math.max(0, s.t - b.releaseT);
          for (const ahead of [0.3, 0.6, 0.9]) {
            const u = Math.min(b.T, now + ahead);
            const k = u / b.T;
            pts.push([b.from.x + (t.x - b.from.x) * k, b.from.y + (t.y - b.from.y) * k, ballHeightAt(b, u) + 0.8]);
          }
        }
      } else pts.push([b.x, b.y], [b.x, b.y - 1.5]);
    }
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
    if (shot.follow && s.phase === "air" && b && b.x !== undefined) return [...f.pts, [b.x, b.y, Math.max(0, b.z || 0) + 0.8]];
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
export function fitShot(pts, { aspect, fov, elev, headZ = 2.2, minD = 14, maxD = 170, safe, sky = null }) {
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
    for (const [x, y, z] of pts) {
      const g = project(probe, x, y, 0);
      const t = project(probe, x, y, z > headZ ? z : headZ);
      if (!g || !t) return null;
      a = Math.min(a, g.x, t.x);
      b = Math.max(b, g.x, t.x);
      if (sky !== null && z > headZ) {
        // A ball above the players may use the sky over them.
        const h = project(probe, x, y, headZ);
        top = Math.min(top, h.y, t.y + (safe.top - Math.min(sky, safe.top)));
      } else top = Math.min(top, t.y);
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
    for (const [x, y, z] of pts) {
      const g = project(probe, x, y, 0);
      const t = project(probe, x, y, z > headZ ? z : headZ);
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
  const pts = framePoints(state, { ...shot, narrow });
  const o = { aspect: shot.aspect, fov, elev, headZ: 2.2 * shot.figScale, minD, safe, top, holdBottom: !!shot.holdBottom };
  if (shot.follow && state.phase === "air") {
    // A high ball may use the sky over the play before the camera backs off.
    o.sky = Math.max(top, Math.min(safe.top, 0.1));
  }
  return fitWithin(pts, o);
}

// Film view: high in the end zone, the whole play in the frame.
function all22(state, shot) {
  const narrow = shot.aspect < 1;
  if (shot.follow && shot.short && !shot.holdBottom) {
    // A phone on its side: the formation, not both sidelines.
    const all = [...state.offense, ...state.defense];
    const pts = at(all);
    const xs = pts.map((p) => p[0]);
    pts.push([Math.min(...xs) - 2, state.los], [Math.max(...xs) + 2, state.los], [state.ballX, state.los + 14]);
    if (shot.huddle) pts.push([state.ballX, state.los - 11]);
    if (state.phase === "air" && state.ball && state.ball.x !== undefined) pts.push([state.ball.x, state.ball.y, (state.ball.z || 0) + 0.8]);
    return fitWithin(pts, { aspect: shot.aspect, fov: 30, elev: 0.9, headZ: 2.2 * shot.figScale, minD: 20, safe: shot.safe, top: shot.safe.top });
  }
  const down = shot.holdBottom ? 20 : 26;
  const pts = at([...state.offense, ...state.defense]).concat([[CENTER_X, state.los + down], [1, state.los], [FIELD_WIDTH - 1, state.los]]);
  if (shot.huddle) pts.push([state.ballX, state.los - 11]);
  const fov = shot.holdBottom ? (narrow ? 40 : 42) : narrow ? 34 : 26;
  return fitWithin(pts, { aspect: shot.aspect, fov, elev: narrow ? 1.0 : 0.82, headZ: 2.2 * shot.figScale, minD: 30, safe: shot.safe, holdBottom: !!shot.holdBottom });
}

export const RIGS = { broadcast, all22 };
const POSE = ["x", "y", "z", "lx", "ly", "lz", "fov"];

export function cameraGoal(mode, state, shot) {
  const goal = (RIGS[mode] || broadcast)(state, shot);
  if (shot.follow) goal.spring = true;
  return goal;
}

// A critically damped spring with a speed cap: the camera gathers pace and
// settles, and never lunges.
const springs = new WeakMap();
const SPRING = 4.2;
const TOP_SPEED = 40;
function springPose(cam, goal, dt) {
  let v = springs.get(cam);
  if (!v) springs.set(cam, (v = {}));
  const step = Math.min(dt, 0.1);
  const n = Math.max(1, Math.ceil(step / (1 / 120)));
  const h = step / n;
  for (const key of POSE) {
    if (cam[key] === undefined || Number.isNaN(cam[key])) {
      cam[key] = goal[key];
      v[key] = 0;
    }
    v[key] ||= 0;
  }
  for (let i = 0; i < n; i++) {
    for (const key of POSE) v[key] += (SPRING * SPRING * (goal[key] - cam[key]) - 2 * SPRING * v[key]) * h;
    const speed = Math.max(Math.hypot(v.x, v.y, v.z), Math.hypot(v.lx, v.ly, v.lz));
    if (speed > TOP_SPEED) for (const key of POSE) if (key !== "fov") v[key] *= TOP_SPEED / speed;
    for (const key of POSE) cam[key] += v[key] * h;
  }
  return cam;
}

export function easePose(cam, goal, dt, snap) {
  if (goal.spring && !snap) return springPose(cam, goal, dt);
  if (snap) springs.delete(cam);
  const k = snap ? 1 : 1 - Math.exp(-dt * 3.4);
  for (const key of POSE) cam[key] = cam[key] === undefined || Number.isNaN(cam[key]) ? goal[key] : cam[key] + (goal[key] - cam[key]) * k;
  return cam;
}
