// The quarterback's feet through an exchange: each stays planted until the
// body has moved or turned off it, then steps to where it will be needed.
// World yards and world headings throughout.
import { clamp, lerp, smooth, wrap } from "../../locomotion/math.js";

const foot = (i) => ({ i, sg: i ? -1 : 1, x: 0, y: 0, yaw: 0, lift: 0, heel: 0, up: false, u: 0, dur: 0.2, fx: 0, fy: 0, fyaw: 0, tx: 0, ty: 0, tyaw: 0, high: 0.06, down: 1, fl: 0, fh: 0.1 });
// G: { x, y, vx, vy, yaw, spin, k, wide, deep, lead }
export const createFeet = () => ({ f: [foot(0), foot(1)], last: 1, since: 1, phase: 0, run: 0 });

const H = { x: 0, y: 0 };
// Where foot i stands under a body at (x, y) facing `yaw`.
function home(G, i, x, y, yaw) {
  const sg = i ? -1 : 1, c = Math.cos(yaw), s = Math.sin(yaw);
  const l = sg * G.wide * G.k, f = ((i ? -G.deep : G.deep) + G.toe) * G.k;
  H.x = x + f * c - l * s; H.y = y + f * s + l * c;
  return H;
}

// How much of a run his steps are. Carrying out, even a jog is one.
const runOf = (G, v) => Math.max(smooth(1.3, 3.4, v), (G.drive || 0) * smooth(0.6, 1.8, v));

export function seedFeet(S, G, from) {
  const v = Math.hypot(G.vx, G.vy) / G.k;
  S.run = runOf(G, v); S.since = 1; S.phase = 0;
  for (let i = 0; i < 2; i++) {
    const F = S.f[i], h = home(G, i, G.x, G.y, G.yaw);
    F.x = h.x; F.y = h.y; F.yaw = G.yaw + F.sg * 0.12; F.lift = 0; F.heel = 0.1; F.up = false; F.u = 0; F.down = 1;
    if (from && from[i]) {
      F.x = from[i][0]; F.y = from[i][1]; F.yaw = from[i][2]; F.err = 0; F.tw = 0;
      if (from[i][3] > 0.06) { F.lift = from[i][3]; begin(S, G, F, v); }
    }
    else if (v > 1) {
      const a = (i ? -0.07 : 0.07) * Math.min(1, 5 / v);
      F.x += G.vx * a; F.y += G.vy * a;
      if (i) { begin(S, G, F, v); F.u = 0.4; F.fx = F.x - G.vx * 0.05; F.fy = F.y - G.vy * 0.05; swing(F, S.run); }
    }
  }
}

function aim(G, F, left, v, run) {
  // Lands ahead of the body by about half the time it will stand.
  const stand = lerp(0.16, 0.08, run), ahead = left + stand * smooth(0.3, 1.5, v);
  const yaw = G.yaw + clamp(G.spin, -7, 7) * (left + 0.06);
  let ax = G.vx * ahead, ay = G.vy * ahead;
  const h = home(G, F.i, G.x + ax, G.y + ay, yaw);
  let tx = h.x, ty = h.y;
  // Running, the feet come in under him.
  const n = Math.hypot(G.vx, G.vy) || 1, ux = G.vx / n, uy = G.vy / n;
  const lx = -Math.sin(yaw), ly = Math.cos(yaw), side = Math.abs(ux * lx + uy * ly);
  const tuck = 0.6 * run * (1 - side);
  tx = lerp(tx, G.x + ax, tuck); ty = lerp(ty, G.y + ay, tuck);
  // No further than a leg reaches.
  const cx = G.x + G.vx * left, cy = G.y + G.vy * left, dx = tx - cx, dy = ty - cy, d = Math.hypot(dx, dy), most = 0.62 * G.k;
  if (d > most) { tx = cx + (dx * most) / d; ty = cy + (dy * most) / d; }
  F.tx = tx; F.ty = ty;
  // Toes turn part way toward where he runs.
  let fy = yaw + F.sg * 0.14 * (1 - run);
  if (v > 1.5) { const m = wrap(Math.atan2(G.vy, G.vx) - yaw); if (Math.abs(m) < 1.6) fy += clamp(m, -0.7, 0.7) * 0.5 * run; }
  F.tyaw = fy;
}

function begin(S, G, F, v) {
  const run = S.run, spin = smooth(2, 6, Math.abs(G.spin));
  F.dur = lerp(lerp(0.22, 0.18, spin), lerp(0.32, 0.28, smooth(3.5, 7, v)), run);
  F.up = true; F.u = 0; F.fx = F.x; F.fy = F.y; F.fyaw = F.yaw; F.fl = F.lift; F.fh = F.heel;
  aim(G, F, F.dur, v, run);
  const d = Math.hypot(F.tx - F.x, F.ty - F.y) / G.k;
  if (run < 0.5) F.dur = clamp(F.dur * (0.75 + d * 0.7), 0.15, 0.26);
  // A long stride takes its time.
  F.dur = Math.max(F.dur, Math.min(0.36, d / 5.5));
  F.high = lerp(clamp(0.04 + d * 0.12, 0.05, 0.1), lerp(0.18, 0.28, smooth(3, 7, v)), run);
  S.last = F.i; S.since = 0;
}

function swing(F, run) {
  const u = F.u, e = u * u * (3 - 2 * u), e2 = lerp(e, u, 0.1);
  F.x = lerp(F.fx, F.tx, e2); F.y = lerp(F.fy, F.ty, e2);
  F.yaw = F.fyaw + wrap(F.tyaw - F.fyaw) * e;
  // Off the turf early and down late, so it never drags.
  const rise = Math.max(0, Math.sin(Math.PI * Math.pow(u, lerp(0.95, 0.85, run))));
  F.lift = Math.max(F.high * rise * (1.1 - 0.1 * rise), F.fl * (1 - u));
  const heel = lerp(0.15 + 0.3 * rise, 0.25 + 0.55 * Math.sin(Math.PI * Math.min(1, u * 1.2)) - 0.15 * smooth(0.7, 1, u), run);
  F.heel = lerp(F.fh, heel, smooth(0, 0.4, u));
}

function one(S, G, dt) {
  const v = Math.hypot(G.vx, G.vy) / G.k;
  S.run += (runOf(G, v) - S.run) * (1 - Math.exp(-dt * 10));
  S.since += dt;
  const run = S.run;
  for (const F of S.f) {
    if (F.up) {
      F.u = Math.min(1, F.u + dt / F.dur);
      if (F.u < 0.7) {
        const px = F.tx, py = F.ty, pw = F.tyaw;
        aim(G, F, (1 - F.u) * F.dur, v, run);
        const a = (1 - Math.exp(-dt * 20)) * (1 - smooth(0.4, 0.7, F.u));
        F.tx = lerp(px, F.tx, a); F.ty = lerp(py, F.ty, a); F.tyaw = pw + wrap(F.tyaw - pw) * a;
      }
      swing(F, run);
      if (F.u >= 1) { F.up = false; F.lift = 0; F.down = 0; }
      continue;
    }
    F.down += dt;
    const h = home(G, F.i, G.x, G.y, G.yaw);
    const ex = h.x - F.x, ey = h.y - F.y, err = Math.hypot(ex, ey) / G.k;
    // The heel comes up as the body passes over.
    const n = Math.hypot(G.vx, G.vy) || 1, behind = (ex * G.vx + ey * G.vy) / n / G.k;
    const heel = 0.08 + 0.5 * smooth(0.05, 0.45, behind) * smooth(0.5, 2.5, v);
    F.heel += (heel - F.heel) * (1 - Math.exp(-dt * 14));
    // A planted foot pivots on its ball when the hips turn far off it.
    const tw = wrap(G.yaw - F.yaw);
    if (Math.abs(tw) > 0.7) F.yaw += (tw - Math.sign(tw) * 0.7) * (1 - Math.exp(-dt * 14));
    F.err = err; F.tw = Math.abs(tw);
  }
  S.phase += dt * lerp(5, 9, smooth(1, 6, v));

  // Which foot goes next.
  let pick = null, best = 0;
  for (const F of S.f) {
    if (F.up) continue;
    const O = S.f[1 - F.i];
    // Walking keeps one foot down; running lets both fly.
    if (O.up && O.u < lerp(0.85, 0.42, run)) continue;
    if (F.down < lerp(0.06, 0.07, run)) continue;
    const lim = lerp(0.13, 0.3, run) + (G.loose || 0);
    let need = Math.max(F.err / lim, F.tw / (0.75 + 2 * (G.loose || 0)));
    // At a run each foot leaves on the beat.
    if (run > 0.5 && F.down > lerp(0.2, 0.12, smooth(3, 7, v)) && F.err > 0.12) need = Math.max(need, 1.05);
    if (Math.hypot(F.x - G.x, F.y - G.y) / G.k > 0.62) need = Math.max(need, 2);
    if (need < 1) continue;
    if (F.i !== S.last) need += 0.25;
    if (need > best) { best = need; pick = F; }
  }
  if (pick) begin(S, G, pick, v);
  // Never left behind.
  for (const F of S.f) {
    const dx = F.x - G.x, dy = F.y - G.y, d = Math.hypot(dx, dy) / G.k;
    if (d > 0.72 && !F.up) begin(S, G, F, v);
    if (d > 1.1) { F.x = G.x + (dx / d) * 1.1; F.y = G.y + (dy / d) * 1.1; }
  }
}

export function stepFeet(S, G, dt) {
  if (dt <= 0) return;
  const n = Math.min(8, Math.ceil(dt / 0.017 - 1e-6)), h = dt / n, x = G.x, y = G.y, yaw = G.yaw;
  for (let i = n - 1; i >= 0; i--) {
    G.x = x - G.vx * h * i; G.y = y - G.vy * h * i; G.yaw = yaw - G.spin * h * i;
    one(S, G, h);
  }
  G.x = x; G.y = y; G.yaw = yaw;
}
