// Footwork of the second man of a double team: short planted steps on the
// beat his partner keeps, whatever stride locomotion has underneath.
// Works in world yards; `u` is world yards per body unit.
import { clamp, lerp, smooth, wrap } from "../../locomotion/math.js";

const hyp = (x, y) => Math.sqrt(x * x + y * y);
const foot = () => ({ x: 0, y: 0, fx: 0, fy: 0, tx: 0, ty: 0, t: 1, dur: 0.2, z: 0, z0: 0, bias: 0, yaw: 0, y0: 0 });

export const createSteps = () => ({ feet: [foot(), foot()], last: 1, beat: -1, live: false, sway: 0 });

// Takes the feet up where they are. `at` holds [x, y, lift] of each.
export function startSteps(S, at, yaw) {
  for (let i = 0; i < 2; i++) {
    const f = S.feet[i];
    f.x = f.tx = at[i * 3]; f.y = f.ty = at[i * 3 + 1]; f.z = f.z0 = at[i * 3 + 2];
    f.t = 1; f.bias = 0; f.yaw = yaw;
  }
  S.live = true; S.beat = -1; S.sway = 0; S.last = 1;
}

let hx = 0, hy = 0;
// Where foot i belongs under hips at (x, y) facing `yaw`.
function home(f, i, x, y, yaw, u) {
  const c = Math.cos(yaw), s = Math.sin(yaw), sg = i ? -1 : 1, a = (-0.1 + f.bias) * u, l = sg * 0.2 * u;
  hx = x + c * a - s * l; hy = y + s * a + c * l;
}

// Advances the feet under hips at (x, y) moving at (vx, vy). `beat`
// counts steps.
export function stepSteps(S, x, y, vx, vy, yaw, u, beat, dt) {
  const sp = hyp(vx, vy) / u, fast = smooth(1.2, 3.5, sp), F = S.feet;
  let err0 = 0, err1 = 0;
  for (let i = 0; i < 2; i++) {
    const f = F[i];
    home(f, i, x + vx * 0.05, y + vy * 0.05, yaw, u);
    const e = f.t < 1 ? -1 : hyp(hx - f.x, hy - f.y) / u;
    if (i) err1 = e; else err0 = e;
  }
  const gate = lerp(0.9, 0.5, Math.max(fast, smooth(0.3, 0.55, Math.max(err0, err1))));
  if (F[0].t >= gate && F[1].t >= gate) {
    const b = Math.floor(beat);
    let i = S.last ^ 1;
    const ei = i ? err1 : err0, eo = i ? err0 : err1;
    if (ei < 0 || eo > ei + 0.18) i ^= 1;
    const f = F[i], e = i ? err1 : err0;
    if (e >= 0 && (b !== S.beat || e > 0.2)) {
      S.beat = b; S.last = i;
      f.bias = (f.bias > 0 ? -1 : 1) * 0.07 * (1 - fast);
      f.fx = f.x; f.fy = f.y; f.y0 = f.yaw; f.t = 0; f.z0 = f.z;
      f.dur = lerp(0.19, 0.23, fast);
      home(f, i, x + vx * (f.dur + 0.1), y + vy * (f.dur + 0.1), yaw, u);
      // Neither foot crosses the other.
      const g = F[i ^ 1], c = Math.cos(yaw), s = Math.sin(yaw), sg = i ? -1 : 1;
      const gx = g.t < 1 ? g.tx : g.x, gy = g.t < 1 ? g.ty : g.y;
      const across = (-(hx - gx) * s + (hy - gy) * c) * sg, least = 0.22 * u;
      if (across < least) { hx -= s * sg * (least - across); hy += c * sg * (least - across); }
      f.tx = hx; f.ty = hy;
    }
  }
  S.sway = 0;
  for (let i = 0; i < 2; i++) {
    const f = F[i];
    if (f.t < 1) {
      f.t = Math.min(1, f.t + dt / f.dur);
      const left = f.dur * (1 - f.t) + 0.1;
      home(f, i, x + vx * left, y + vy * left, yaw, u);
      const g = F[i ^ 1], c = Math.cos(yaw), s = Math.sin(yaw), sg = i ? -1 : 1;
      const across = (-(hx - (g.t < 1 ? g.tx : g.x)) * s + (hy - (g.t < 1 ? g.ty : g.y)) * c) * sg, least = 0.22 * u;
      if (across < least) { hx -= s * sg * (least - across); hy += c * sg * (least - across); }
      const adj = Math.min(1, (1 - f.t) * dt * 14);
      f.tx += (hx - f.tx) * adj; f.ty += (hy - f.ty) * adj;
      const e = smooth(0.05, 0.95, f.t), a = Math.sin(Math.PI * f.t);
      f.x = lerp(f.fx, f.tx, e); f.y = lerp(f.fy, f.ty, e);
      f.z = (0.13 + 0.08 * fast) * u * a * a + f.z0 * (1 - e);
      f.yaw = f.y0 + wrap(yaw - f.y0) * e;
      S.sway += (i ? 1 : -1) * a * a;
      if (f.t >= 1) f.z = f.z0 = 0;
    } else if (f.z > 0) f.z = Math.max(0, f.z - dt * 1.5 * u);
    // Never left further off than a leg reaches.
    const lim = (0.55 + 0.25 * fast) * u, dx = f.x - x, dy = f.y - y, d = hyp(dx, dy);
    if (d > lim) { f.x = x + (dx / d) * lim; f.y = y + (dy / d) * lim; }
    f.yaw = yaw + clamp(wrap(f.yaw - yaw), -0.7, 0.7);
  }
}
