// The rhythm of his steps, for the hands to move in time with the camera.
// It keeps the same step the helmet camera's body motion keeps
// (fp/js/camera/shake-model.js): the same cadence from speed, the same
// start and stop, and the same unevenness from one step to the next, drawn
// from the same seed. Only his own speed and heading are read.

const H = 1 / 240, TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (k) => { const c = clamp(k, 0, 1); return c * c * (3 - 2 * c); };
const toward = (x, to, rate) => x + (to - x) * (1 - Math.exp(-rate * H));
const trail = (hz0, hz) => { const r = hz / hz0; return Math.atan2(1.3 * r, 1 - r * r); };

// Steps a second at `sp` yards a second, quicker going back or across.
export const cadence = (sp, back = 0, across = 0) => (2.5 + 0.24 * Math.min(sp, 9)) * (1 + 0.08 * back + 0.04 * across);

export function seedOf(s) {
  let h = 2166136261;
  const key = `${s.formation}|${s.concept}|${s.los}|${s.ballX}|${s.down}|${s.togo}`;
  for (let k = 0; k < key.length; k++) h = Math.imul(h ^ key.charCodeAt(k), 16777619);
  return h >>> 0;
}

export const createGait = () => resetGait({ of: null }, 1);

function dice(g) {
  g.seed = (g.seed + 0x6d2b79f5) | 0;
  let t = Math.imul(g.seed ^ (g.seed >>> 15), 1 | g.seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
}

export function resetGait(g, seed) {
  Object.assign(g, { seed: (seed | 0) ^ 0x2545f491, left: 0, fresh: true, at: 0, foot: 1, going: false, len: 1, jit: 0, rate: 3, speed: 0, weight: 0, held: 0, va: 0, vr: 0, stride: 0, load: 0, live: false });
  g.foot = dice(g) > 0 ? 1 : -1;
  dice(g);
  return g;
}

function footfall(g) {
  g.foot = -g.foot;
  g.jit = 0.14 * dice(g) - 0.4 * g.jit;
  g.len = 1 + g.jit;
  for (let k = 0; k < 4; k++) dice(g); // the camera's other draws
}

function tick(g, live, speed, ahead, right, winding) {
  g.speed = toward(g.speed, speed, 20);
  if (speed > 0.3) { g.va = toward(g.va, ahead / speed, 10); g.vr = toward(g.vr, right / speed, 10); }
  if (g.fresh) { g.speed = speed; g.fresh = false; }
  const sp = g.speed, back = smooth(-g.va), across = Math.abs(g.vr);
  g.held = toward(g.held, winding ? 1 : 0, 12);
  const walk = (0.3 + 0.14 * back) * smooth((sp - 0.3) / 2);
  const run = (0.7 - 0.24 * back) * clamp((sp - 2) / 6, 0, 1) ** 0.85;
  const w = live ? (walk + run) * (1 - 0.35 * g.held) : 0;
  g.weight = toward(g.weight, w, !live ? 25 : w > g.weight ? 12 : 14);
  g.load = toward(g.load, g.going ? g.weight : 0, 20);
  if (sp > 1) g.rate = cadence(sp, back, across);
  if (!g.going && live && sp > 0.6) { g.going = true; g.at = 0; footfall(g); }
  if (g.going) {
    g.at += (g.rate * H) / g.len;
    if (g.at >= 1) {
      g.at -= 1;
      if (sp < 0.5 || !live) g.going = false; else footfall(g);
    }
  }
}

// Moves the gait on by dt. `yaw` is the way he looks. `taped`: on a
// replay, where the camera keeps no step of its own.
export function stepGait(g, s, yaw, dt, cut, winding = false, taped = false) {
  if (!s || !s.qb) return g;
  const of = s.offense || s, again = cut || g.of !== of;
  if (again || (s.phase === "presnap" && g.live)) { resetGait(g, seedOf(s)); g.of = of; }
  const live = s.phase === "live" && !!s.ball && s.ball.state === "held";
  g.live = live;
  const vx = live ? s.qb.vx || 0 : 0, vy = live ? s.qb.vy || 0 : 0, c = Math.cos(yaw), n = Math.sin(yaw);
  const speed = clamp(Math.hypot(vx, vy), 0, 12), ahead = vx * c + vy * n, right = vx * n - vy * c;
  if (again && taped) {
    // Joined partway, the step is read off the clock.
    g.fresh = false; g.speed = speed; g.va = speed > 0.3 ? ahead / speed : 0; g.vr = speed > 0.3 ? right / speed : 0;
    g.rate = cadence(speed, smooth(-g.va), Math.abs(g.vr));
    if (live && speed > 0.6) {
      const k = (s.t || 0) * g.rate;
      g.going = true; g.at = k % 1; g.foot = Math.floor(k) % 2 ? 1 : -1;
      g.weight = (0.3 + 0.14 * smooth(-g.va)) * smooth((speed - 0.3) / 2) + (0.7 - 0.24 * smooth(-g.va)) * clamp((speed - 2) / 6, 0, 1) ** 0.85;
      g.load = g.weight;
    }
  }
  if (again && !taped) return g;
  g.left += clamp(dt || 0, 0, 0.1);
  while (g.left >= H - 1e-9) { g.left -= H; tick(g, live, speed, ahead, right, winding); }
  // One turn of `stride` is two steps. The hands trail the footfall a
  // little, as the head does.
  const lag = (trail(6, g.rate) + trail(4.6, g.rate)) / TAU;
  g.stride = Math.PI * ((g.foot > 0 ? 0 : 1) + g.at - lag);
  return g;
}
