// The rhythm of his steps, for the hands to ride on. It is worked out
// from the same speed and heading, at the same cadence and with the same
// unevenness from step to step, as the body under the helmet camera
// (fp/js/camera/shake-model.js), so hands and head keep time.
import { clamp } from "../../locomotion/math.js";

const H = 1 / 240, TAU = 2 * Math.PI, ZETA = 0.65;
const ease = (k) => { const c = clamp(k, 0, 1); return c * c * (3 - 2 * c); };
const toward = (x, to, rate) => x + (to - x) * (1 - Math.exp(-rate * H));
// How far a swing at `hz` trails through the torso and the neck.
const trail = (hz0, hz) => { const r = hz / hz0; return Math.atan2(2 * ZETA * r, 1 - r * r); };

// Steps a second at `sp` yards a second.
export const cadence = (sp, back = 0, across = 0) => (2.5 + 0.24 * Math.min(sp, 9)) * (1 + 0.08 * back + 0.04 * across);

export function seedOf(s) {
  let h = 2166136261;
  const key = `${s.formation}|${s.concept}|${s.los}|${s.ballX}|${s.down}|${s.togo}`;
  for (let k = 0; k < key.length; k++) h = Math.imul(h ^ key.charCodeAt(k), 16777619);
  return h >>> 0;
}

// bob: +1 as the body sinks onto a foot. side: +1 over the right foot.
// weight: how hard he is stepping, 0 standing to about 1 at a sprint.
// stride: radians round a full stride of both feet.
export function createSteps() {
  const G = { bob: 0, side: 0, weight: 0, stride: 0, rate: 3, of: null };
  resetSteps(G, 1);
  return G;
}
export function resetSteps(G, seed) {
  Object.assign(G, { seed: (seed | 0) ^ 0x2545f491, left: 0, fresh: true, gait: 0, going: false, len: 1, jit: 0, vary: 1, surge: 0, rate: 3,
    speed: 0, va: 0, vr: 0, w: 0, held: 0, skew: 0, skewTo: 0, bob: 0, side: 0, weight: 0, stride: 0 });
  G.foot = dice(G) > 0 ? 1 : -1;
  G.bias = 0.03 * dice(G);
}
function dice(G) {
  G.seed = (G.seed + 0x6d2b79f5) | 0;
  let t = Math.imul(G.seed ^ (G.seed >>> 15), 1 | G.seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
}
function footfall(G) {
  G.foot = -G.foot;
  G.jit = 0.14 * dice(G) - 0.4 * G.jit;
  G.len = 1 + G.jit;
  G.surge = 0.75 * G.surge + 0.08 * dice(G);
  G.vary = 1 + G.surge + 0.07 * dice(G) + G.bias * G.foot;
  dice(G); dice(G);
  G.skewTo = (0.5 * (trail(6, G.rate) + trail(4.6, G.rate) - 1.5 * Math.PI) - trail(5, G.rate / 2) - trail(3.8, G.rate / 2)) / Math.PI;
}

// `speed`, `ahead` and `right` in yards a second against his look.
// `winding`: a throw is being wound up.
export function stepSteps(G, speed, ahead, right, winding, dt) {
  speed = clamp(speed || 0, 0, 12);
  G.left += clamp(dt, 0, 0.1);
  while (G.left >= H - 1e-9) {
    G.left -= H;
    if (G.fresh) { G.speed = speed; G.fresh = false; }
    G.speed = toward(G.speed, speed, 20);
    if (speed > 0.3) { G.va = toward(G.va, ahead / speed, 10); G.vr = toward(G.vr, right / speed, 10); }
    const sp = G.speed, back = ease(-G.va);
    G.held = toward(G.held, winding ? 1 : 0, 12);
    const w = ((0.3 + 0.14 * back) * ease((sp - 0.3) / 2) + (0.7 - 0.24 * back) * clamp((sp - 2) / 6, 0, 1) ** 0.85) * (1 - 0.35 * G.held);
    G.w = toward(G.w, w, w > G.w ? 12 : 14);
    if (sp > 1) G.rate = cadence(sp, back, Math.abs(G.vr));
    if (!G.going && sp > 0.6) { G.going = true; G.gait = 0; footfall(G); G.skew = G.skewTo; }
    if (G.going) {
      G.gait += (G.rate * H) / G.len;
      if (G.gait >= 1) { G.gait -= 1; if (sp < 0.5) G.going = false; else footfall(G); }
    }
    G.skew = toward(G.skew, G.skewTo, 6);
    // The hands trail the feet as the head does.
    const lag = trail(6, G.rate) + trail(4.6, G.rate);
    const bob = G.going ? Math.sin(TAU * G.gait - lag) * G.w * G.vary : 0;
    const side = G.going ? G.foot * G.w * Math.sin(Math.PI * ((G.gait - G.skew) - (trail(5, G.rate / 2) + trail(3.8, G.rate / 2)) / Math.PI)) : 0;
    G.bob = toward(G.bob, bob, 60); G.side = toward(G.side, side, 60);
  }
  G.weight = G.w < 1e-3 ? 0 : G.w;
  if (!G.weight) G.bob = G.side = 0;
  G.stride = Math.PI * (G.gait + (G.foot > 0 ? 0 : 1) - G.skew);
  return G;
}

// On a tape, where any moment may be jumped to, the rhythm follows from
// the clock alone.
// `rate`: steps a second of this snap's drop, when told.
export function stepsAt(G, t, speed, ahead, rate = 0) {
  const sp = clamp(speed || 0, 0, 12), back = sp > 0.3 ? ease(-ahead / sp) : 0;
  const w = (0.3 + 0.14 * back) * ease((sp - 0.3) / 2) + (0.7 - 0.24 * back) * clamp((sp - 2) / 6, 0, 1) ** 0.85;
  // One middling cadence, since a phase read off the clock would race
  // whenever the speed changed.
  const k = t * (rate > 0 ? rate : cadence(4.5));
  G.weight = w; G.bob = w * Math.sin(TAU * k); G.side = w * Math.sin(Math.PI * k); G.stride = Math.PI * k;
  return G;
}
