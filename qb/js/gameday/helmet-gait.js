// The rhythm of his steps, so the hands he sees from his helmet move in
// time with the camera. It keeps the step the helmet camera's body motion
// keeps (fp/js/camera/shake-model.js): the same cadence from speed, the
// same start and stop, and the same unevenness from one step to the next,
// drawn from the same seed. Only his own speed and heading are read.

const H = 1 / 240, TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (k) => { const c = clamp(k, 0, 1); return c * c * (3 - 2 * c); };
const toward = (x, to, rate) => x + (to - x) * (1 - Math.exp(-rate * H));
const trail = (hz0, hz) => { const r = hz / hz0; return Math.atan2(1.3 * r, 1 - r * r); };

// Steps a second at `sp` yards a second, quicker going back or across.
export const cadence = (sp, back = 0, across = 0) => (2.5 + 0.24 * Math.min(sp, 9)) * (1 + 0.08 * back + 0.04 * across);
// How heavily he steps.
export const weight = (sp, back = 0) => (0.3 + 0.14 * back) * smooth((sp - 0.3) / 2) + (0.7 - 0.24 * back) * clamp((sp - 2) / 6, 0, 1) ** 0.85;

export function seedOf(s) {
  let h = 2166136261;
  const key = `${s.formation}|${s.concept}|${s.los}|${s.ballX}|${s.down}|${s.togo}`;
  for (let k = 0; k < key.length; k++) h = Math.imul(h ^ key.charCodeAt(k), 16777619);
  return h >>> 0;
}

function dice(g) {
  g.seed = (g.seed + 0x6d2b79f5) | 0;
  let t = Math.imul(g.seed ^ (g.seed >>> 15), 1 | g.seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
}

export const createGait = () => resetGait({ of: null, t: 0 }, 1);

function resetGait(g, seed) {
  Object.assign(g, { seed: (seed | 0) ^ 0x2545f491, left: 0, fresh: true, at: 0, foot: 1, going: false, len: 1, jit: 0, rate: 3, speed: 0, weight: 0, held: 0, va: 0, vr: 0, steps: 0, load: 0, begun: false });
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
  const w = live ? weight(sp, back) * (1 - 0.35 * g.held) : 0;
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

// Moves the gait on to `t`, the play's clock. `yaw` is the way he looks.
// g.steps counts steps, an even one on the right foot; g.load is how
// heavily he steps.
export function stepGait(g, s, yaw, t, winding = false) {
  const of = s.offense || s;
  if (s.phase === "presnap") {
    if (g.of !== of || g.begun) { resetGait(g, seedOf(s)); g.of = of; }
    g.fresh = false; // the camera has its bearings before the snap
    g.t = 0;
    return g;
  }
  const live = s.phase === "live" && !!s.ball && s.ball.state === "held";
  const vx = live ? s.qb.vx || 0 : 0, vy = live ? s.qb.vy || 0 : 0, c = Math.cos(yaw), n = Math.sin(yaw);
  const speed = clamp(Math.hypot(vx, vy), 0, 12), ahead = vx * c + vy * n, right = vx * n - vy * c;
  if (g.of !== of || t < g.t - 0.05) {
    resetGait(g, seedOf(s));
    g.of = of;
    // First seen just after the snap, it counts from the snap.
    g.t = t < 0.1 ? 0 : t;
    if (t < 0.1) g.fresh = false;
    else if (live && speed > 0.6) {
      g.fresh = false; g.speed = speed; g.va = ahead / speed; g.vr = right / speed;
      g.weight = g.load = weight(speed, smooth(-g.va));
    }
  }
  g.begun = true;
  g.left += clamp(t - g.t, 0, 0.5);
  g.t = Math.max(g.t, t);
  const wind = live && !s.qbRunner && (!!winding || !!s.throwQueue);
  while (g.left >= H - 1e-9) { g.left -= H; tick(g, live, speed, ahead, right, wind); }
  // The hands trail the footfall a little, as the head does.
  const lag = (trail(6, g.rate) + trail(4.6, g.rate)) / TAU;
  g.steps = (g.foot > 0 ? 0 : 1) + g.at + (g.going ? (g.left * g.rate) / g.len : 0) - lag;
  return g;
}
