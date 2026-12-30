// The body under the helmet camera (see shake.js). Each footfall, each
// change of pace and each knock drives one set of damped springs for the
// torso, and a softer set for the head and neck rides on it. The eyes then
// take back part of what the head does, most of it while he reads.
// Self-contained, so it can be loaded from anywhere.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (k) => { const c = clamp(k, 0, 1); return c * c * (3 - 2 * c); };
const num = (v) => (Number.isFinite(v) ? v : 0);
const six = () => new Float64Array(6);

const H = 1 / 240; // fixed step, seconds
const TAU = 2 * Math.PI;
const R = 0, A = 1, U = 2, Y = 3, P = 4, L = 5; // right, ahead, up, yaw, pitch, roll
const NAMES = ["right", "ahead", "up", "yaw", "pitch", "roll"];
// The host's limits (shake.js); this model bends under them.
const AIM = [0.04, 0.04, 0.06, 0.02, 0.03, 0.035];
const FREE = [0.06, 0.06, 0.1, 0.08, 0.09, 0.1];

// Natural frequency (Hz) of each spring; the neck is the softer.
const TORSO = [5, 5, 6, 5, 6, 5];
const NECK = [3.8, 3.8, 4.6, 3.8, 4.6, 3.8];
const ZETA = 0.65;
// How fully the eyes steady each channel.
const STEADY = [0.3, 0.3, 0.3, 1.15, 1, 0.8];

// Swing of the head in one step at a full run, before the eyes steady it.
const STEP = [0.004, 0.002, 0.01, 0.005, 0.0185, 0.012];
// Gentle modifiers by phase: [weight of the steps, share the eyes cancel].
const PHASE = {
  line: [0, 0.7], drop: [1.15, 0.5], pocket: [0.85, 0.62], scramble: [1.05, 0.55],
  run: [1, 0.32], watch: [0, 0.6], down: [0, 0.5], over: [0, 0.6],
};
// Moves he makes himself, as seen at their peak: [right, ahead, up, yaw, pitch, roll].
const MOVE = {
  snap: [0, 0, -0.006, 0, -0.009, 0],
  plant: [0, 0, -0.008, 0, -0.0085, 0.0025],
  hitch: [0, 0.004, -0.006, 0, -0.006, 0.002],
  climb: [0, 0.005, -0.006, 0, -0.006, 0.002],
  go: [0, 0, -0.008, 0, -0.011, 0],
  cross: [0, 0, -0.008, 0, -0.009, 0],
  throw: [0, 0.012, -0.008, 0.005, -0.015, 0.006],
  slide: [0, -0.008, -0.035, 0, -0.036, 0],
  score: [0, 0, 0.015, 0, 0.025, 0],
  out: [0, 0, -0.012, 0, -0.015, 0],
};
const DIP = [0, 0, -0.007, 0, -0.011, 0]; // a hard start or stop
// Contact of size 1, struck from his left (sideways channels) or in front.
const STRUCK = [0.014, -0.012, -0.02, -0.026, 0.04, -0.052];
// [size per unit of the host's strength, whether the head snaps back].
const BLOW = { evade: [0.9, false], break: [1.15, false], hit: [0.9, true], tackle: [0.9, true] };

const REACH = 14; // steps from a blow to its peak
const BRACE = 1.25; // extra damping while a blow dies away, so it won't ring
const LET_IN = 1 - Math.exp(-H * 80); // a blow's momentum arrives over ~12 ms
const TAIL = 0.5, TAIL_FADE = Math.exp(-H * 11); // what lingers of a blow
const RISE = 1 - Math.exp(-H * 20), FALL = Math.exp(-H * 13); // shape of a move

function bank(spec) {
  const b = { x: six(), v: six(), k: six(), c: six(), w: six() };
  spec.forEach((hz, n) => { const w = TAU * hz; b.w[n] = w; b.k[n] = w * w; b.c[n] = 2 * ZETA * w; });
  return b;
}
function advance(b, n, goal, damp) {
  b.v[n] += (b.k[n] * (goal - b.x[n]) - b.c[n] * damp * b.v[n]) * H;
  b.x[n] += b.v[n] * H;
}
// How much of a swing at `hz` a spring of `hz0` passes on.
function pass(hz0, hz) {
  const r = hz / hz0, q = 1 - r * r, d = 2 * ZETA * r;
  return 1 / Math.sqrt(q * q + d * d);
}
const toward = (x, to, rate) => x + (to - x) * (1 - Math.exp(-rate * H));
// Straight to 70% of `most`, then bending under it.
function bound(x, most) {
  const m = Math.abs(x), knee = 0.7 * most;
  if (m <= knee) return x;
  return Math.sign(x) * (knee + (most - knee) * Math.tanh((m - knee) / (most - knee)));
}

// Measured once from the springs themselves. `reach`: where torso and head
// are REACH steps on per unit of [torso x, v, head x, v, torso impulse,
// head impulse, tail]. `swell`: what a unit move peaks at.
const REACHES = [], SWELL = six();
NAMES.forEach((_, n) => {
  const t = bank(TORSO), h = bank(NECK), map = new Float64Array(14);
  for (let j = 0; j < 7; j++) {
    const s = [0, 0, 0, 0, 0, 0, 0]; s[j] = 1;
    [t.x[n], t.v[n], h.x[n], h.v[n]] = s;
    for (let k = 0; k < REACH; k++) {
      t.v[n] += s[4] * LET_IN; h.v[n] += s[5] * LET_IN;
      s[4] *= 1 - LET_IN; s[5] *= 1 - LET_IN; s[6] *= TAIL_FADE;
      advance(t, n, s[6], BRACE); advance(h, n, t.x[n], BRACE);
    }
    map[j] = t.x[n]; map[7 + j] = h.x[n];
  }
  REACHES.push(map);
  t.x[n] = t.v[n] = h.x[n] = h.v[n] = 0;
  for (let k = 0, a = 1, b = 0; k < 240; k++) {
    b += (a - b) * RISE; a *= FALL;
    advance(t, n, b, 1); advance(h, n, t.x[n], 1);
    SWELL[n] = Math.max(SWELL[n], h.x[n]);
  }
});

export function createModel() {
  const torso = bank(TORSO), neck = bank(NECK);
  const [prev, now, goal, step, even, tail, moveIn, move, hitT, hitN] = Array.from({ length: 10 }, six);
  const m = {};

  // -1..1, from the snap's seed alone.
  const dice = () => {
    m.seed = (m.seed + 0x6d2b79f5) | 0;
    let t = Math.imul(m.seed ^ (m.seed >>> 15), 1 | m.seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
  // Gaze: the share of the head's motion the eyes turn back against.
  const counter = (n) => Math.min(0.85, STEADY[n] * m.gaze);
  // What is seen per unit of head motion, the lens allowed for.
  const shown = (n) => (1 - counter(n)) * (n < 3 ? 1 : m.lens);

  // An impulse into both bodies, sized to throw the head to `peak` from
  // wherever the stride has left it, so every blow lands alike.
  function strike(n, peak) {
    const M = REACHES[n], to = peak / shown(n);
    tail[n] = TAIL * to;
    const ft = M[0] * torso.x[n] + M[1] * torso.v[n] + M[4] * hitT[n] + M[6] * tail[n];
    const fn = M[7] * torso.x[n] + M[8] * torso.v[n] + M[9] * neck.x[n] + M[10] * neck.v[n] + M[11] * hitT[n] + M[12] * hitN[n] + M[13] * tail[n];
    const a = (to - ft) / M[4];
    hitT[n] += a;
    hitN[n] += (to - fn - M[11] * a) / M[12];
  }
  // A slower push of his own weight through the torso. Two at once make
  // one, the larger.
  function sway(K, size, flip) {
    for (let n = 0; n < 6; n++) {
      const v = (K[n] * size * (n === L ? flip : 1)) / SWELL[n];
      if (v * moveIn[n] <= 0) moveIn[n] += v;
      else if (Math.abs(v) > Math.abs(moveIn[n])) moveIn[n] = v;
    }
  }

  function reset(seed = 1) {
    for (const a of [torso.x, torso.v, neck.x, neck.v, prev, now, goal, step, tail, moveIn, move, hitT, hitN]) a.fill(0);
    even.fill(1);
    Object.assign(m, {
      seed: (seed | 0) ^ 0x2545f491, left: 0, clock: 0, fresh: true,
      gait: 0, foot: 1, going: false, len: 1, vary: 1, twist: 1, tilt: 1, nod: 1, surge: 0, rate: 3,
      speed: 0, top: 0, weight: 0, mod: 1, gaze: 0.6, room: 0, gain: 0, idle: 0, lens: 1, damp: 1, open: 0,
      va: 0, vr: 0, fa: 0, fr: 0, sr: 0, lean: 0, dipped: 9,
      brace: 0, since: 9, plant: 0, settle: 0, press: 0, pressSide: 0, held: 0,
    });
    m.foot = m.lead = dice() > 0 ? 1 : -1;
    m.bias = 0.04 * dice();
    m.clock = 20 + 10 * dice();
  }
  reset(1);

  function footfall() {
    m.foot = -m.foot;
    m.len = 1 + 0.03 * dice();
    // Effort wanders over a few steps; each step differs a little more.
    m.surge = 0.6 * m.surge + 0.08 * dice();
    m.vary = 1 + m.surge + 0.08 * dice() + m.bias * m.foot;
    m.twist = 1 + 0.4 * dice();
    m.tilt = 1 + 0.15 * dice();
    m.nod = 1 + 0.08 * dice();
    for (let n = 0; n < 6; n++) {
      const hz = n === A || n === U || n === P ? m.rate : m.rate / 2;
      even[n] = clamp(1 / (pass(TORSO[n], hz) * pass(NECK[n], hz)), 0.7, 2.5);
    }
  }

  // A blow from `from` radians off his look (+ left) throws him away.
  function blow(size, snaps, from) {
    const front = Math.cos(from), off = Math.sin(from);
    // Struck square on, he still gives a little to one side.
    const side = clamp(1.6 * off, -1, 1) + 0.4 * m.lead * (1 - smooth(Math.abs(off) / 0.5));
    // Hit from in front the head snaps back; otherwise it dips.
    const nod = snaps ? (front < -0.3 ? -0.8 : 0.8) : -1;
    moveIn.fill(0); move.fill(0); goal.fill(0);
    m.weight = 0; m.gain = 0; m.lean = 0;
    strike(R, STRUCK[R] * size * side);
    strike(A, STRUCK[A] * size * front);
    strike(U, STRUCK[U] * size);
    strike(Y, STRUCK[Y] * size * side);
    strike(P, STRUCK[P] * size * nod * (0.7 + 0.3 * Math.abs(front)));
    strike(L, STRUCK[L] * size * side);
    m.brace = 1; m.since = 0; m.plant = 0;
  }

  function event(e, i) {
    const k = clamp(Number.isFinite(e.strength) ? e.strength : 1, 0, 1.5);
    const B = BLOW[e.kind];
    // While he can still throw there is less room for it.
    if (B) return blow(B[0] * k * (i.canThrow ? 0.75 + 0.7 * m.room : 1), B[1], num(e.from));
    if (e.kind === "plant") m.plant = k; // settles once his weight is down
    else if (MOVE[e.kind]) { sway(MOVE[e.kind], e.kind === "throw" ? 0.4 + 0.6 * k : k, m.lead); m.dipped = 0; }
  }

  function tick(i) {
    const ph = PHASE[i.phase] || PHASE.over;
    const live = !!i.canThrow || i.phase === "run";
    const speed = live ? clamp(num(i.speed), 0, 12) : 0, effort = clamp(num(i.effort), 0, 1.25);
    m.clock += H;
    m.since += H;
    m.speed = toward(m.speed, speed, 20);
    if (speed > 0.3) { m.va = toward(m.va, num(i.ahead) / speed, 10); m.vr = toward(m.vr, num(i.right) / speed, 10); }
    const sp = m.speed, back = smooth(-m.va), across = Math.abs(m.vr);
    // Fast backpedalling is lighter on the feet than running forward.
    const going = sp - 0.35 * back * Math.max(0, sp - 2.5);
    const fast = smooth((going - 3) / 4.5);
    m.top = toward(m.top, going, going > m.top ? 20 : 2.5);

    // The phase only nudges, and less the harder he runs.
    const mod = live ? lerp(ph[0], clamp(ph[0], 1, 1.1), fast) : ph[0];
    const gaze = i.holding ? 0.8 : live ? lerp(ph[1], Math.min(ph[1], 0.46), fast) : ph[1];
    const room = i.canThrow ? 0.5 * smooth((effort - 0.5) / 0.5) : i.phase === "line" ? 0 : 1;
    const lens = clamp(Math.tan(((num(i.fov) || 66) * Math.PI) / 360) / 0.6494, 0.8, 1.15);
    const open = i.phase === "run" ? 1 : 0;
    if (m.fresh) { m.mod = mod; m.gaze = gaze; m.room = room; m.lens = lens; m.open = open; m.fresh = false; }
    m.mod = toward(m.mod, mod, 6);
    // Held through a blow.
    if (m.since > 0.25) { m.gaze = toward(m.gaze, gaze, i.holding ? 10 : 5); m.lens = toward(m.lens, lens, 10); }
    m.room = room === 1 ? 1 : toward(m.room, room, room < m.room ? 14 : 8);
    m.open = toward(m.open, open, 4);
    m.held = toward(m.held, i.holding ? 1 : 0, 10);
    if (m.since > 0.12) m.brace *= Math.exp(-H * 6);

    // ---- gait: cadence and stride from speed, shorter steps backward;
    // a longer stride carries more weight
    const cadence = (2.5 + 0.24 * Math.min(sp, 9)) * (1 + 0.08 * back + 0.04 * across);
    const stride = going / cadence;
    const w = live ? ((0.5 + 0.12 * back) * smooth((stride - 0.05) / 0.7) + (0.5 - 0.12 * back) * smooth((stride - 0.75) / 1.05)) * m.mod * (1 - 0.35 * m.held) : 0;
    m.weight = toward(m.weight, w * (1 - m.brace) * (1 - 0.8 * m.settle), !live || m.settle > 0.5 ? 25 : w > m.weight ? 12 : 10);
    if (sp > 1) m.rate = cadence;
    if (!m.going && live && sp > 0.6) { m.going = true; m.gait = 0; footfall(); }
    if (m.going) {
      m.gait += (m.rate * H) / m.len;
      if (m.gait >= 1) {
        m.gait -= 1;
        if (sp < 0.5 || !live) m.going = false; else footfall();
      }
    }
    // The leg takes his weight and gives it back. Every swing crosses
    // zero as the feet change.
    const load = m.going ? m.weight * m.vary : 0;
    const sink = load * Math.sin(TAU * m.gait);
    const side = m.foot * load * Math.sin(Math.PI * m.gait); // + over the right foot
    step[U] = -sink * STEP[U];
    step[A] = -sink * STEP[A] * Math.max(0, m.va);
    step[R] = side * STEP[R];
    step[P] = -sink * STEP[P] * m.nod;
    step[L] = -side * STEP[L] * m.tilt;
    step[Y] = side * STEP[Y] * m.twist * lerp(0.5, 1, m.open);

    // The plant ends the stride and takes his weight in one settle.
    if (m.plant) {
      if (!live) m.plant = 0;
      else if (sp < 3.2) {
        sway(MOVE.plant, m.plant * lerp(0.75, 1.1, smooth((m.top - 1.5) / 3)), m.lead);
        m.plant = 0; m.settle = 1; m.dipped = 0;
      }
    }
    m.settle *= Math.exp(-H * (m.fa * m.va + m.fr * m.vr > 2 ? 15 : 5)); // off again at once if he drives out

    // ---- changes of pace: a dip as he starts or stops, a lean into cuts
    m.fa = toward(m.fa, live ? clamp(num(i.push), -14, 14) : 0, 16);
    m.fr = toward(m.fr, live ? clamp(num(i.pushRight), -14, 14) : 0, 16);
    m.sr = toward(m.sr, m.fr, 3.5);
    m.gain = toward(m.gain, live ? lerp(0.2, 1, smooth((m.top - 2.5) / 4.5)) * (1 - 0.4 * m.held) * (1 - m.brace) : 0, live ? 10 : 25);
    const G = m.gain * lerp(0.7, 1, m.open);
    // One dip for each hard start or stop; a long push holds nothing down.
    const along = m.fa * m.va + m.fr * m.vr;
    m.dipped += H;
    if (live && m.dipped > 0.7 && m.since > 0.4 && (along < -4.5 || (along > 7 && sp < 5))) {
      sway(DIP, G * clamp(Math.abs(along) / 7, 0.6, 1.2), 1);
      m.dipped = 0;
    }
    // Gentle curves stay nearly level; a sharp cut leans and lets go.
    const cut = Math.sign(m.fr) * smooth((Math.abs(m.fr) - 4) / 9);
    const lean = clamp(0.01 * cut + 0.004 * (m.fr - m.sr) * smooth((Math.abs(m.fr) - 1) / 7), -0.036, 0.036);
    m.lean = toward(m.lean, lean * G, 14);

    // ---- set in the pocket: the faintest breath, a brace under pressure
    m.idle = toward(m.idle, live ? (1 - smooth(sp / 1.5)) * (1 - 0.6 * m.held) : 0, 4);
    const t = m.clock, breath = m.idle * (Math.sin(t * 2.6) + 0.4 * Math.sin(t * 4.3 + 1));
    const drift = m.idle * (Math.sin(t * 1.9 + 2) + 0.5 * Math.sin(t * 3.1));
    m.press = toward(m.press, i.canThrow ? clamp(num(i.pressure), 0, 1) : 0, 4);
    if (i.pressure > 0.05) m.pressSide = toward(m.pressSide, Math.sin(num(i.pressureFrom)), 4);

    goal[U] = 0.0012 * breath;
    goal[R] = 0.003 * m.press * m.pressSide;
    goal[P] = 0.003 * breath;
    goal[L] = -m.lean / shown(L) + 0.0022 * drift - 0.006 * m.press * m.pressSide;

    // ---- torso, then head and neck riding on it, then the eyes
    m.damp = m.since < 0.4 ? BRACE : toward(m.damp, live ? 1 : BRACE, 8);
    for (let n = 0; n < 6; n++) {
      tail[n] *= TAIL_FADE;
      move[n] += (moveIn[n] - move[n]) * RISE; moveIn[n] *= FALL;
      torso.v[n] += hitT[n] * LET_IN; neck.v[n] += hitN[n] * LET_IN;
      hitT[n] *= 1 - LET_IN; hitN[n] *= 1 - LET_IN;
      advance(torso, n, goal[n] + move[n] / shown(n) + tail[n] + step[n] * even[n], m.damp);
      advance(neck, n, torso.x[n], m.damp);
      const x = neck.x[n], seen = x - counter(n) * x;
      prev[n] = now[n];
      now[n] = bound(n < 3 ? seen : seen * m.lens, 0.92 * lerp(AIM[n], FREE[n], m.room));
    }
  }

  return {
    reset,
    step(i, out) {
      m.left += clamp(num(i.dt), 0, 0.1);
      if (i.events && i.events.length) {
        if (m.fresh) tick(i); // take his bearings first
        for (let n = 0; n < i.events.length; n++) event(i.events[n], i);
      }
      while (m.left >= H - 1e-9) { m.left -= H; tick(i); }
      const k = clamp(m.left / H, 0, 1);
      for (let n = 0; n < 6; n++) out[NAMES[n]] = prev[n] + (now[n] - prev[n]) * k;
      out.fov = 0;
    },
  };
}
