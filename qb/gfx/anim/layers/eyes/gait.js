// The weight of the ball in a moving quarterback's hands.
//
// His footfalls are counted the way the helmet camera's shake counts them
// (fp/js/camera/shake.js, shake-model.js): the same cadence from speed and
// heading, the same thresholds and the same seeded unevenness of each
// step, so hands and head keep one rhythm. The ball then rides on the
// torso through the arms, a softer spring than the neck, and lags behind
// starts, stops and cuts.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (k) => { const c = clamp(k, 0, 1); return c * c * (3 - 2 * c); };
const H = 1 / 240, TAU = 2 * Math.PI;
const toward = (x, to, rate) => x + (to - x) * (1 - Math.exp(-rate * H));

// Steps a second at `sp` yards a second.
export const cadenceAt = (sp, back = 0, across = 0) => (2.5 + 0.24 * Math.min(sp, 9)) * (1 + 0.08 * back + 0.04 * across);

export function seedOf(s) {
  let h = 2166136261;
  const key = `${s.formation}|${s.concept}|${s.los}|${s.ballX}|${s.down}|${s.togo}`;
  for (let k = 0; k < key.length; k++) h = Math.imul(h ^ key.charCodeAt(k), 16777619);
  return h >>> 0;
}

// How far the head's bob trails the legs through torso and neck.
const trail = (hz0, hz) => { const r = hz / hz0; return Math.atan2(1.3 * r, 1 - r * r); };
const pass = (hz0, hz, z) => { const r = hz / hz0, q = 1 - r * r, d = 2 * z * r; return 1 / Math.sqrt(q * q + d * d); };

// [Hz, damping] of the springs: torso bob, torso sway, arms bob, arms
// sway, and the ball's give across, up and along.
const SPRINGS = [[6, 0.65], [5, 0.65], [4.2, 0.5], [3.2, 0.55], [3.4, 0.45], [3.6, 0.42], [3.4, 0.45]];
const BOB = 0, SWAY = 1, ARMS = 2, ROLL = 3, ACROSS = 4, LIFT = 5, ALONG = 6;

// What the layout reads. bob: +1 as the body sinks onto a foot at a full
// run. sway: +1 over the right foot. lag: [right, up, ahead] the ball has
// been left behind or thrown on, about -1..1. way: [right, ahead] of his
// travel, -1..1. stride: radians, one turn for two steps.
export const createWeight = () => ({ bob: 0, sway: 0, lag: [0, 0, 0], way: [0, 0], load: 0, stride: 0, swing: 0 });

export function createGait() {
  const n = SPRINGS.length, x = new Float64Array(n), v = new Float64Array(n), k = new Float64Array(n), c = new Float64Array(n);
  SPRINGS.forEach(([hz, z], i) => { const w = TAU * hz; k[i] = w * w; c[i] = 2 * z * w; });
  const out = createWeight();
  const m = { of: null, on: false };
  const i = { live: false, drop: false, through: 1, mod: 1, speed: 0, ahead: 0, right: 0, push: 0, pushRight: 0, winding: false };

  const dice = () => {
    m.seed = (m.seed + 0x6d2b79f5) | 0;
    let t = Math.imul(m.seed ^ (m.seed >>> 15), 1 | m.seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
  const spring = (j, goal) => { v[j] += (k[j] * (goal - x[j]) - c[j] * v[j]) * H; x[j] += v[j] * H; };
  // A shove given to the ball.
  const shove = (j, by) => { v[j] += by * Math.sqrt(k[j]) * 1.6; };

  function reset(seed, t = 0) {
    x.fill(0); v.fill(0);
    Object.assign(m, { seed: (seed | 0) ^ 0x2545f491, left: 0, fresh: true, gait: 0, going: false, len: 1, vary: 1, tilt: 1, surge: 0, rate: 3,
      speed: 0, weight: 0, mod: 1, jit: 0, roll: 1, skewTo: 0, skew: 0, va: 0, vr: 0, fa: 0, fr: 0, along: 0, held: 0, even: 1, evenS: 1,
      wa: 0, wr: 0, t });
    m.foot = dice() > 0 ? 1 : -1;
    m.bias = 0.03 * dice();
  }
  reset(1);

  function footfall() {
    m.foot = -m.foot;
    m.jit = 0.14 * dice() - 0.4 * m.jit;
    m.len = 1 + m.jit;
    m.surge = 0.75 * m.surge + 0.08 * dice();
    m.vary = 1 + m.surge + 0.07 * dice() + m.bias * m.foot;
    m.tilt = 1 + 0.15 * dice();
    dice();
    m.even = clamp(1 / (pass(6, m.rate, 0.65) * pass(4.2, m.rate, 0.5)), 0.7, 2.5);
    m.evenS = clamp(1 / (pass(5, m.rate / 2, 0.65) * pass(3.2, m.rate / 2, 0.55)), 0.7, 2.5);
    m.skewTo = (0.5 * (trail(6, m.rate) + trail(4.6, m.rate) - 1.5 * Math.PI) - trail(5, m.rate / 2) - trail(3.8, m.rate / 2)) / Math.PI;
  }

  function tick() {
    const live = i.live, speed = live ? clamp(i.speed, 0, 12) : 0;
    m.speed = toward(m.speed, speed, 20);
    m.fa = toward(m.fa, live ? clamp(i.push, -30, 30) : 0, 40);
    m.fr = toward(m.fr, live ? clamp(i.pushRight, -30, 30) : 0, 40);
    if (speed > 0.3) {
      const va = i.ahead / speed, vr = i.right / speed;
      m.va = toward(m.va, va, 10); m.vr = toward(m.vr, vr, 10);
      m.along = m.fa * va + m.fr * vr;
    } else m.along = toward(m.along, 0, 20);
    const fast = smooth((m.speed - 3.5) / 3), mod = live ? lerp(i.mod, 1, fast) : 0;
    if (m.fresh) { m.mod = mod; m.speed = speed; m.fresh = false; }
    const sp = m.speed, back = smooth(-m.va), across = Math.abs(m.vr);
    m.mod = toward(m.mod, mod, 6);
    m.held = toward(m.held, i.winding ? 1 : 0, 12);

    const cadence = cadenceAt(sp, back, across);
    const felt = Math.max(0, sp + 0.15 * Math.min(0, m.along) * smooth((-m.along - 3) / 5));
    const walk = (0.3 + 0.14 * back) * smooth((felt - 0.3) / 2);
    const run = (0.7 - 0.24 * back) * clamp((felt - 2) / 6, 0, 1) ** 0.85;
    const ending = i.drop && m.along < -2 ? smooth((i.through - 0.88) / 0.12) : 0;
    const w = live ? (walk + run) * m.mod * (1 - 0.35 * m.held) * (1 - 0.7 * ending) : 0;
    m.weight = toward(m.weight, w, !live ? 25 : w > m.weight ? 12 : 14);
    if (sp > 1) m.rate = cadence;
    if (!m.going && live && sp > 0.6) { m.going = true; m.gait = 0; footfall(); m.skew = m.skewTo; m.roll = m.vary * m.tilt; }
    if (m.going) {
      m.gait += (m.rate * H) / m.len;
      if (m.gait >= 1) {
        m.gait -= 1;
        if (sp < 0.5 || !live) m.going = false; else footfall();
      }
    }
    const sink = m.going ? m.weight * m.vary * Math.sin(TAU * m.gait) : 0;
    m.roll = toward(m.roll, m.vary * m.tilt, 12);
    m.skew = toward(m.skew, m.skewTo, 6);
    const side = m.going ? m.foot * m.weight * m.roll * Math.sin(Math.PI * (m.gait - m.skew)) : 0;
    spring(BOB, sink * m.even); spring(ARMS, x[BOB]);
    spring(SWAY, side * m.evenS); spring(ROLL, x[SWAY]);

    // The ball is left behind as he sets off and carried on as he stops.
    const give = 1 - 0.6 * m.held, hard = clamp(-m.along, 0, 20);
    spring(ACROSS, (-Math.tanh(m.fr / 12)) * give);
    spring(ALONG, (-Math.tanh(m.fa / 12)) * give);
    spring(LIFT, (-0.8 * Math.tanh(hard / 12) - 0.3 * Math.tanh(Math.max(0, m.along) / 12)) * give);
    m.wa = toward(m.wa, live ? clamp(i.ahead / 6, -1, 1) : 0, 5);
    m.wr = toward(m.wr, live ? clamp(i.right / 6, -1, 1) : 0, 5);
  }

  function read() {
    out.bob = clamp(x[ARMS], -1.5, 1.5); out.sway = clamp(x[ROLL], -1.5, 1.5);
    out.lag[0] = clamp(x[ACROSS], -1.3, 1.3); out.lag[1] = clamp(x[LIFT], -1.3, 1.3); out.lag[2] = clamp(x[ALONG], -1.3, 1.3);
    out.way[0] = m.wr; out.way[1] = m.wa;
    out.load = m.weight;
    out.stride = (m.foot > 0 ? 0 : Math.PI) + Math.PI * m.gait;
    out.swing = m.foot * Math.sin(Math.PI * m.gait) * (m.going ? 1 : 0);
  }

  function event(kind) {
    if (kind === "set") { shove(LIFT, -0.9); shove(ALONG, -0.5); }
    else if (kind === "hitch") { shove(LIFT, -0.7); shove(ALONG, -0.4); }
    else if (kind === "climb") { shove(LIFT, -0.45); shove(ALONG, -0.4); }
    else if (kind === "scramble") shove(LIFT, -0.8);
    else if (kind === "escape") { shove(LIFT, -0.8); shove(ACROSS, 0.8 * m.foot); }
    else if (kind === "miss" && m.runner) { shove(LIFT, -0.9); shove(ACROSS, -0.9 * m.foot); }
  }

  function begin(s, t) {
    m.of = s.offense || s; m.on = true;
    reset(seedOf(s), t);
    m.seen = s.events ? s.events.length : 0;
    m.simT = s.phase === "presnap" ? 0 : s.t || 0;
    m.vx = s.qb.vx || 0; m.vy = s.qb.vy || 0; m.ax = m.ay = 0;
    m.pre = s.phase === "presnap";
  }

  return {
    out,
    on: () => m.on,
    // Once a frame. `yaw` is the way he looks; `t` the play's clock.
    step(s, yaw, t, dt, cut, winding = false) {
      if (!s || !s.qb) return out;
      const of = s.offense || s, pre = s.phase === "presnap";
      const again = m.on && of === m.of && !s.tape && ((m.pre && !pre) || (Math.abs(t - m.t) < 0.06 && !pre && !m.pre));
      if (!m.on || of !== m.of || (cut && !again) || (pre && !m.pre && !s.tape && m.t > 0.5)) {
        begin(s, t);
        if (cut && !pre) {
          // Joined partway: take up a stride from the clock.
          const sp = Math.hypot(m.vx, m.vy);
          if (sp > 0.6 && s.phase === "live") {
            const cy = Math.cos(yaw), sy = Math.sin(yaw);
            m.wa = clamp((m.vx * cy + m.vy * sy) / 6, -1, 1); m.wr = clamp((m.vx * sy - m.vy * cy) / 6, -1, 1);
            const steps = t * cadenceAt(sp), whole = Math.floor(steps);
            for (let j = 0; j <= Math.min(whole, 60); j++) footfall();
            m.going = true; m.gait = steps - whole; m.skew = m.skewTo;
          }
          read();
          return out;
        }
      }
      m.t = t; m.pre = pre;
      if (!(dt > 0)) { read(); return out; }
      dt = Math.min(dt, 0.1);
      const live = s.phase === "live" && !!s.ball && s.ball.state === "held";
      const vx = s.phase === "dead" || pre ? 0 : s.qb.vx || 0, vy = s.phase === "dead" || pre ? 0 : s.qb.vy || 0;
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      i.live = live; i.speed = Math.hypot(vx, vy);
      i.ahead = vx * cy + vy * sy; i.right = vx * sy - vy * cy;
      const simT = s.t || 0;
      if (pre || s.phase === "dead") {
        m.ax *= Math.exp(-dt * 12); m.ay *= Math.exp(-dt * 12);
        m.vx = vx; m.vy = vy; m.simT = pre ? 0 : simT;
      } else if (simT < m.simT) { m.vx = vx; m.vy = vy; m.simT = simT; }
      else if (simT > m.simT + 1e-6) {
        const span = simT - m.simT, a = 1 - Math.exp(-span * 12);
        m.ax += (clamp((vx - m.vx) / span, -30, 30) - m.ax) * a;
        m.ay += (clamp((vy - m.vy) / span, -30, 30) - m.ay) * a;
        m.vx = vx; m.vy = vy; m.simT = simT;
      }
      i.push = m.ax * cy + m.ay * sy; i.pushRight = m.ax * sy - m.ay * cy;
      const set = s.drop ? s.drop.setTime || 1 : 1;
      const loose = s.scramble || s.tucked || s.escapeDir || s.outsidePocket;
      m.runner = !!s.qbRunner;
      i.drop = live && (s.tape ? simT < set : !s.qbRunner && !loose && !s.qbSet);
      i.mod = i.drop ? 1.08 : loose || s.qbRunner ? 1 : 0.97;
      i.through = clamp(simT / Math.max(0.1, set), 0, 1);
      i.winding = live && !s.qbRunner && (winding || !!s.throwQueue);

      const list = s.events || [];
      if (list.length < m.seen) m.seen = 0;
      for (; m.seen < list.length; m.seen++) {
        const e = list[m.seen];
        if (s.tape && e.t > simT) break;
        if (live) event(e.kind);
      }
      m.left += dt;
      while (m.left >= H - 1e-9) { m.left -= H; tick(); }
      read();
      return out;
    },
  };
}
