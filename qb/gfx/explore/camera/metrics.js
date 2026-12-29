// Measurements of a camera over a play, shared by the scoring scripts and
// the replay shot selector.
import { BODY, basis, project, occlusion, blocked, clamp } from "./geom.js";

const a = {}, c = {};
// Height of a standing body as a share of the frame height.
export function sizeOf(b, x, y, h = BODY) {
  project(b, x, y, 0, a); project(b, x, y, h, c);
  return a.d < 0.5 ? 0 : Math.abs(a.v - c.v);
}
// Whole body inside the rectangle r.
export const SCREEN = { left: 0, right: 1, top: 0, bottom: 1 };
export function inFrame(b, x, y, r = SCREEN, h = BODY) {
  project(b, x, y, 0.1, a); project(b, x, y, h * 0.95, c);
  return a.d > 0.5 && a.u >= r.left && a.u <= r.right && c.u >= r.left && c.u <= r.right && a.v <= r.bottom && c.v >= r.top;
}
export function pointIn(b, x, y, z, r = SCREEN) {
  project(b, x, y, z, a);
  return a.d > 0.3 && a.u >= r.left && a.u <= r.right && a.v >= r.top && a.v <= r.bottom;
}

// Camera-induced image motion, in pixels of a 900 px tall frame per 1/60 s.
// The same five fixed points of the scene are projected through the last
// three cameras; jerk is the change in their velocity, as in the
// smoothness study.
export function createJerk(aspect, H = 900) {
  const W = H * aspect;
  let p1 = null, p2 = null, dt1 = 1 / 60;
  const nx = [0, -0.5, 0.5, 0, 0], ny = [0, 0, 0, -0.4, 0.4];
  return (pose, cut, dt = 1 / 60) => {
    const b = basis(pose, aspect, {});
    let out = null;
    if (cut) p1 = p2 = null;
    if (p1 && p2) {
      let j = 0, v = 0, n = 0;
      for (let i = 0; i < 5; i++) {
        let dx = p1.fx + p1.rx * nx[i] * p1.th + p1.ux * ny[i] * p1.tv;
        let dy = p1.fy + p1.ry * nx[i] * p1.th + p1.uy * ny[i] * p1.tv;
        let dz = p1.fz + p1.rz * nx[i] * p1.th + p1.uz * ny[i] * p1.tv;
        const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
        const t = clamp(dz < -0.02 ? -p1.z / dz : 60, 4, 90);
        const x = p1.x + dx * t, y = p1.y + dy * t, z = p1.z + dz * t;
        const A = project(p2, x, y, z, {}), B = project(p1, x, y, z, {}), C = project(b, x, y, z, {});
        if (A.d < 1 || C.d < 1) continue;
        const k = 1 / 60 / dt, k1 = 1 / 60 / dt1, ka = 1 / 30 / (dt + dt1);
        const vx = (C.u - B.u) * W * k, vy = (C.v - B.v) * H * k;
        j += ((vx - (B.u - A.u) * W * k1) ** 2 + (vy - (B.v - A.v) * H * k1) ** 2) * ka * ka;
        v += Math.hypot(vx, vy); n++;
      }
      if (n) out = { sq: j / n, speed: v / n };
    }
    p2 = p1; p1 = b; dt1 = dt;
    return out;
  };
}
export { occlusion, blocked };
