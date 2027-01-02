// Keeps a held run block steady while the simulation itself throws it
// about: spun round, reversed or piled into by the ball carrier. Whatever
// the picture adds to that motion is held where it is meanwhile, and the
// drawn pair turns no faster than two heavy men can. Read off how the
// pair moves, so it holds whatever moved them.
import { B } from "../../skeleton.js";
import { clamp, lerp, sat, ramp, wrap } from "../math.js";
import { DRIVE, DT } from "./read.js";

const hyp = (x, y) => Math.sqrt(x * x + y * y);

// How fast the line from `a` to `b` turns, rad/s, counter-clockwise.
export function spinOf(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, g = Math.max(0.25, dx * dx + dy * dy);
  return (dx * ((b.vy || 0) - (a.vy || 0)) - dy * ((b.vx || 0) - (a.vx || 0))) / g;
}

// 0..1: how surely the ball carrier is about to run into blocker `a`.
// Read off where the two are and how they move.
export function comingAt(s, a) {
  const c = s && s.phase === "yac" && s.carrier && s.byId && s.byId[s.carrier];
  if (!c || c === a || c.id === a.id) return 0;
  const dx = a.x - c.x, dy = a.y - c.y;
  if (dy < 0 || dy > 4 || Math.abs(dx) > 2.5) return 0;
  const vx = (c.vx || 0) - (a.vx || 0), vy = (c.vy || 0) - (a.vy || 0), v = hyp(vx, vy);
  if (v < 2) return 0;
  const along = (dx * vx + dy * vy) / v, off = Math.abs(dx * vy - dy * vx) / v, R = DRIVE.steady.brace;
  if (along <= 0) return 0;
  return (1 - ramp(Math.max(0, along - 0.7) / v, R[1], R[0])) * (1 - ramp(off, R[2], R[3])) * ramp(v, 2, 3);
}

// After `step(A, B, hit)`:
//   w      0..1 how hard the pair is being thrown about
//   keep   share of a step's change in the picture's own motion let through
//   spin   rad/s the simulation turns the pair, eased
export function createSteady() {
  const S = { w: 0, keep: 1, spin: 0, step, rate, turn, shift, hips };
  let t = 0, vx = 0, vy = 0, on = false, held = 0, was = null, side = null, hip = null, top = 0;

  // `hit`: 0..1 a ball carrier's blow under way. `free`: he is getting
  // off it. `soon`: 0..1 such a blow about to land.
  function step(A, B, hit, free, soon = 0) {
    const K = DRIVE.steady;
    const mx = ((A.vx || 0) + (B.vx || 0)) / 2, my = ((A.vy || 0) + (B.vy || 0)) / 2;
    if (!on) { on = true; vx = mx; vy = my; }
    t += DT;
    S.spin += (clamp(spinOf(A, B), -8, 8) - S.spin) * 0.3;
    const jerk = hyp(mx - vx, my - vy);
    vx += (mx - vx) * 0.08; vy += (my - vy) * 0.08;
    // Meeting, the two may close and turn as they like.
    const ripe = ramp(t, 0.35, 0.55);
    const want = K.on ? Math.max(hit, free ? 0 : ripe * Math.max(soon, ramp(Math.abs(S.spin), K.spin[0], K.spin[1]), ramp(jerk, K.jerk[0], K.jerk[1]))) : 0;
    // Less of a turn where the simulation itself turns them little.
    const may = clamp(Math.abs(S.spin) + 0.8, K.least, K.most);
    top = may > top ? may : Math.max(may, top - DT * 2);
    held = want >= held ? want : Math.max(want, held - (DT / K.hold) * (free ? 3 : 1));
    S.w += clamp(held - S.w, -1, DT * 20);
    // Held at once; let go of gently.
    S.keep = K.keep + (1 - K.keep) * (1 - sat(held * 1.5)) ** 3;
    return S;
  }

  // Fastest the pair's line may follow the simulation's, given `most`.
  function rate(most) { return lerp(most, Math.min(most, DRIVE.steady.rate), sat(S.w)); }

  // The turn added to the pair's line `axis`, held so that the two
  // together turn no faster than `most` (`least` when square) while the pair is thrown about.
  function turn(axis, add) {
    if (was === null) { was = axis + add; return add; }
    let d = wrap(axis + add - was);
    if (S.w > 0.001) {
      const lim = (top / Math.max(0.2, S.w)) * DT;
      d = clamp(d, -lim, lim);
    }
    const out = add + clamp(wrap(was + d - axis - add), -0.5, 0.5);
    was = axis + out;
    return out;
  }

  // The same for how far across the defender stands from his blocker.
  function shift(x) {
    if (side === null) return (side = x);
    if (S.w <= 0.001) return (side = x);
    const lim = (DRIVE.steady.across / Math.max(0.2, S.w)) * DT;
    return (side += clamp(x - side, -lim, lim));
  }

  // Radians to turn the line (dx, dy) between the two hips about its
  // middle, so that whatever moves them it turns no faster than `most`.
  function hips(dx, dy) {
    const a = Math.atan2(dy, dx);
    if (hip === null || S.w <= 0.001) { hip = a; return 0; }
    const lim = (top / Math.max(0.25, S.w)) * DT, d = wrap(a - hip);
    const by = clamp(clamp(d, -lim, lim) - d, -0.4, 0.4);
    hip = a + by;
    return by;
  }
  return S;
}

// Where the second blocker of a double team stands, [along, across] from
// the defender's chest, kept on his half of him however his partner is
// thrown about.
export function holdMate(spot, sd, k) {
  const K = DRIVE.steady;
  if (!K.on) return spot;
  let a = spot[0], b = sd * spot[1];
  const wide = K.wide * k, knee = wide - 0.15 * k;
  if (b > knee) b = knee + 0.15 * k * Math.tanh((b - knee) / (0.15 * k));
  const d = hyp(a, b), far = K.far * k, near = far - 0.15 * k;
  // Closer in behind him, keeping clear of his partner.
  if (d > near) { const e = near + 0.15 * k * Math.tanh((d - near) / (0.15 * k)); a = -Math.sqrt(Math.max(0, e * e - b * b)); }
  spot[0] = a; spot[1] = sd * b;
  return spot;
}

// Carries the second blocker's offset (springs ox, oy) along with a goal
// (gx, gy) that runs off from him, so that he stays on his man. `H` is
// his own memory of it. Returns how much quicker to close, 0..1.
export const createHold = () => ({ x: 0, y: 0, vx: 0, vy: 0, on: false, w: 0, sx: 0, sy: 0, cx: 0, cy: 0 });

// How far the held man `q` was drawn off the spot contact gave him, to
// make room for others. Eased into H.sx, H.sy.
const HIP = B.pelvis * 3;
export function movedBy(H, q, dt, on) {
  let x = 0, y = 0;
  const b = on && DRIVE.steady.on && q && q.fk && q.frame && q.owned > 0.9 && !q.over && q.took && q.took.body;
  if (b && b.pelvis) {
    const g = q.fk.gp, f = q.frame, c = Math.cos(f.face) * f.k, n = Math.sin(f.face) * f.k, lx = g[HIP], lz = g[HIP + 2];
    x = f.x + lz * c - lx * n - b.pelvis[0]; y = f.y + lz * n + lx * c - b.pelvis[1];
    const d = hyp(x, y), most = 0.6 * f.k;
    if (d > 1.2 * f.k) x = y = 0; else if (d > most) { x *= most / d; y *= most / d; }
  }
  const e = 1 - Math.exp(-Math.max(0, dt) * 25);
  H.sx += (x - H.sx) * e; H.sy += (y - H.sy) * e;
  return H;
}
export function holdOn(H, ox, oy, gx, gy, dt, k, on) {
  const K = DRIVE.steady;
  H.cx = H.cy = 0;
  if (!on || !K.on || !(dt > 0)) { H.on = false; H.vx = H.vy = 0; H.w = Math.max(0, H.w - dt * 3); return H.w; }
  if (!H.on) { H.on = true; H.x = gx; H.y = gy; H.vx = H.vy = 0; }
  const e = 1 - Math.exp(-dt * 25);
  H.vx += (clamp((gx - H.x) / dt, -6 * k, 6 * k) - H.vx) * e; H.vy += (clamp((gy - H.y) / dt, -6 * k, 6 * k) - H.vy) * e;
  H.x = gx; H.y = gy;
  const ex = gx - ox.x, ey = gy - oy.x, lag = hyp(ex, ey) / k;
  H.w += clamp(ramp(lag, K.lag[0], K.lag[1]) - H.w, -dt * 3, dt * 16);
  if (H.w <= 0) return 0;
  // Only the part that runs away from him.
  const l = lag * k || 1, away = Math.max(0, (H.vx * ex + H.vy * ey) / l);
  const c = Math.min(away, K.carry * k) * H.w;
  // H.cx, H.cy: the pace that carries him at, for his feet.
  H.cx = (ex / l) * c; H.cy = (ey / l) * c;
  ox.x += H.cx * dt; oy.x += H.cy * dt;
  return H.w;
}
