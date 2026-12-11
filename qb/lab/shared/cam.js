import { FIELD_WIDTH } from "../../js/sim/field.js";
import { createCamera, updateBasis, project, unproject } from "../../js/render/camera.js";
import { predictRoute } from "../../js/sim/engine.js";

// Framing shared by the looks: what has to be in the shot at each moment of
// the play, and the closest camera at a given pitch that keeps it all inside
// the part of the screen the HUD leaves free.

const near = (list, x, y, r) => list.filter((p) => Math.hypot(p.x - x, p.y - y) < r);
const at = (list) => list.map((p) => [p.x, p.y]);
const held = new WeakMap();

export function framePoints(view) {
  const s = view.state;
  const all = [...s.offense, ...s.defense];
  if (view.huddle) {
    const hx = s.ballX;
    const hy = s.los - 9;
    return [[hx - 3.6, hy - 2.6], [hx + 3.6, hy + 2.6], ...at(s.defense)];
  }
  if (s.phase === "presnap") {
    let f = held.get(s.byId);
    if (!f || f.kind !== "line") {
      const pts = at(all);
      const xs = pts.map((p) => p[0]);
      const xa = Math.min(...xs) - 2;
      const xb = Math.max(...xs) + 2;
      pts.push([xa, s.los], [xb, s.los]);
      // Room for the route art: the first breaks, not the whole field.
      if (view.routes && view.W >= 600) for (const r of view.routes) if (!r.block && r.readNum) for (const q of r.pts.slice(0, 4)) pts.push([Math.max(xa - 1, Math.min(xb + 1, q.x)), Math.min(q.y, s.los + 13)]);
      f = { kind: "line", pts };
      held.set(s.byId, f);
    }
    return f.pts;
  }
  const b = s.ball;
  if (s.carrier && (s.phase === "yac" || s.phase === "dead")) {
    const c = s.byId[s.carrier];
    return at(near(all, c.x, c.y, 9)).concat([[c.x, c.y + 5]]);
  }
  if ((s.phase === "air" || s.phase === "dead") && b && b.target && s.throwInfo && !s.throwInfo.throwaway) {
    const t = b.target;
    const pts = at(near(all, t.x, t.y, 7.5)).concat([[t.x, t.y], [t.x - 3, t.y - 2], [t.x + 3, t.y + 2]]);
    if (s.phase === "air" && b.x !== undefined) pts.push([b.x, b.y], [b.x, b.y - 1.5]);
    return pts;
  }
  if (s.phase === "live" || s.phase === "air") {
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

const shot = createCamera();

// opts: aspect, fov (vertical degrees), elev (radians above the turf),
// headZ, minD, maxD, safe {left,right,top,bottom} as fractions of the screen,
// lead (how far past the points' center to aim, in yards).
export function fitShot(pts, opts) {
  const { aspect, fov, elev, headZ = 2.2, minD = 14, maxD = 160, safe } = opts;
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
    shot.x = cx;
    shot.lx = cx;
    shot.y = ly - D * cosE;
    shot.z = D * sinE;
    shot.ly = ly;
    shot.lz = 0;
    shot.fov = fov;
    updateBasis(shot, aspect, 1);
  };
  const extent = () => {
    let a = Infinity;
    let b = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (const [x, y] of pts) {
      const g = project(shot, x, y, 0);
      const t = project(shot, x, y, headZ);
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
  for (let pass = 0; pass < 4; pass++) {
    let lo = minD;
    let hi = maxD;
    if (fits(lo)) hi = lo;
    else
      for (let i = 0; i < 16; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) hi = mid;
        else lo = mid;
      }
    D = hi;
    place(D);
    const e = extent();
    if (!e) break;
    // Center the group in the free part of the screen, then fit again.
    const offY = (e.top + e.bottom) / 2 - (safe.top + safe.bottom) / 2;
    const offX = (e.a + e.b) / 2 - ((safe.left + safe.right) / 2) * aspect;
    if (Math.abs(offY) < 0.008 && Math.abs(offX) < 0.008 * aspect) break;
    const g = unproject(shot, aspect / 2 + offX, 0.5 + offY);
    if (!g) break;
    ly = g.y;
    cx = g.x;
  }
  place(D);
  return { x: shot.x, y: shot.y, z: shot.z, lx: shot.lx, ly: shot.ly, lz: 0, fov, dist: D };
}

export function easeCam(cam, goal, dt, snap) {
  const k = snap ? 1 : 1 - Math.exp(-dt * 3.4);
  for (const key of ["x", "y", "z", "lx", "ly", "lz", "fov"]) cam[key] = cam[key] === undefined ? goal[key] : cam[key] + (goal[key] - cam[key]) * k;
  return cam;
}

export function safeArea(view, pad = {}) {
  const { W, H, insets } = view;
  const p = { top: 14, bottom: 14, left: 18, right: 18, ...pad };
  return {
    left: (insets.left + p.left) / W,
    right: 1 - (insets.right + p.right) / W,
    top: (insets.top + p.top) / H,
    bottom: 1 - (insets.bottom + p.bottom) / H,
  };
}
