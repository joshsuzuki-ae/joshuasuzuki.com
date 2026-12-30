// Body motion for the helmet camera (see shake.js), built to the measured
// spectrum of a helmet-mounted view of a runner. Four layers add up:
//   gait     harmonics of the stride, each step a little unlike the last
//   noise    filtered noise in four bands, sized to what the gait leaves
//   lean     the body leaning into cuts and giving on starts and stops
//   impacts  authored envelopes for knocks, plants and the throw
// Speed and acceleration drive all of it; the phase only trims it. The
// model runs on a fixed internal clock so every frame rate sees the same.
import { clamp, ease, smooth } from "./track.js";
import { TICK, AXES, CADENCE, GAIT, BANDS, RESIDUAL, STANCE, createDice, gaitAt, createNoise, noiseStep, noiseReset } from "./shake-model-spectrum.js";
import { createImpacts, clearImpacts, strike, stepImpacts } from "./shake-model-impacts.js";

const TAU = Math.PI * 2;
const N = AXES.length;
const [RIGHT, AHEAD, UP, YAW, PITCH, ROLL] = AXES.map((_, k) => k);

// The host's limits (SHAKE_LIMITS in shake.js), in the order of AXES.
export const ROOM = Object.freeze({ aim: [0.04, 0.04, 0.06, 0.02, 0.03, 0.035], free: [0.06, 0.06, 0.1, 0.08, 0.09, 0.1] });

export const TUNE = Object.freeze({
  full: 8, // yards a second of a full sprint
  share: 0.85, // of the measured sprint motion a quarterback carries
  curve: 0.95, // how the weight grows with speed
  loose: 1.8, // how much later the loose motion comes on
  back: 0.9, // weight left moving backward
  vary: 0.08, // step to step spread of the gait
  wander: 0.03, // spread of the cadence
  hold: 0.45, // left while a throw is wound up
  lean: 0.03, // radians of roll in a hard cut at full speed
  nod: 0.011, // radians of pitch on a hard start or stop
  give: 0.016, // yards the knees give
});

// Gentle trims while he has the ball; they fade out toward a full sprint.
const TRIM = { drop: 0.95, pocket: 0.85, scramble: 0.95, run: 1 };
// What is left of everything once the ball is gone or before the snap.
const REST = { line: 0.3, watch: 0.2, over: 0.2, down: 0 };

// Straight to 70% of the limit, then bending so it never reaches it.
function bound(v, most) {
  const knee = 0.7 * most, a = Math.abs(v);
  if (a <= knee) return v;
  const r = most - knee;
  return Math.sign(v) * (knee + r * Math.tanh((a - knee) / r));
}

const spring = () => ({ x: 0, v: 0 });
function follow(s, goal, w, z) {
  s.v += (w * w * (goal - s.x) - 2 * z * w * s.v) * TICK;
  s.x += s.v * TICK;
  return s.x;
}

export function createModel() {
  // Separate streams, so when an event lands never shifts the noise.
  const dice = createDice(), feet = createDice(), luck = createDice();
  const gait = AXES.map((c) => GAIT[c]);
  const resid = AXES.map((c) => RESIDUAL[c]);
  const stance = AXES.map((c) => STANCE[c]);
  const noise = AXES.map((c, k) => BANDS.map((_, b) => (resid[k][b] > 0 || stance[k][b] > 0 ? createNoise(b) : null)));
  const drift = createNoise(-1);
  const impacts = createImpacts();
  const lean = spring(), nod = spring(), give = spring(), surge = spring();
  const prev = new Float64Array(N), cur = new Float64Array(N), mix = new Float64Array(N);
  const st = {};
  // Inputs held for the ticks of this frame.
  const inp = { speed: 0, ahead: 0, right: 0, push: 0, pushRight: 0, turn: 0, live: 0, trim: 1, rest: 0, hold: 1, press: 0, pressSide: 0 };

  function reset(seed = 1) {
    dice.seed(seed); feet.seed(seed ^ 0x51ed270b); luck.seed(seed ^ 0x2545f491);
    for (const row of noise) for (const f of row) if (f) noiseReset(f, dice);
    noiseReset(drift, dice);
    clearImpacts(impacts);
    for (const s of [lean, nod, give, surge]) s.x = s.v = 0;
    prev.fill(0); cur.fill(0);
    Object.assign(st, {
      acc: 0, fresh: true, angle: feet.next() * TAU, speed: 0, ahead: 0, right: 0,
      weight: 0, live: 0, rest: 0, trim: 1, hold: 1, press: 0, room: 0,
      g0: 1, g1: 1, c0: 0, c1: 0, foot: luck.next() < 0.5 ? -1 : 1, recent: 0, duck: 0, ducked: 0,
    });
  }
  reset(1);

  function onEvent(e, i) {
    const k = e.strength > 0 ? e.strength : 1;
    const from = Number.isFinite(e.from) ? e.from : 0;
    const vary = 1 + 0.12 * luck.signed();
    // Struck from his left (from > 0), he is pushed to his right.
    let side = -Math.sin(from);
    const fore = Math.cos(from);
    if (Math.abs(side) < 0.35) side = (Math.abs(from) < 1e-3 || Math.abs(side) < 0.05 ? st.foot : Math.sign(side)) * 0.45;
    const aim = i.canThrow ? 0.6 + 0.4 * smooth((i.effort - 0.5) / 0.5) : 1;
    switch (e.kind) {
      case "plant": strike(impacts, "plant", vary * (0.5 + 0.5 * smooth(st.recent / 4)), st.foot, 0); break;
      case "hitch": case "climb": strike(impacts, e.kind, vary, (st.foot = -st.foot), 0); break;
      case "throw": strike(impacts, "throw", vary * k, 0, 0); break;
      case "evade": st.duck = 0.7; strike(impacts, "evade", vary * (0.6 + 0.6 * k) * aim, side, fore); break;
      case "break": case "hit": st.duck = 1; strike(impacts, e.kind, vary * (0.5 + 0.6 * k) * aim, side, fore); break;
      case "tackle": strike(impacts, "tackle", vary * k, side, fore); break;
      default: strike(impacts, e.kind, vary * k, 0, 0);
    }
  }

  function tick() {
    const a = ease(TICK, 18);
    st.speed += (inp.speed - st.speed) * a;
    st.ahead += (inp.ahead - st.ahead) * a;
    st.right += (inp.right - st.right) * a;
    st.recent = Math.max(st.speed, st.recent - 4 * TICK);
    st.live += (inp.live - st.live) * ease(TICK, inp.live ? 12 : 9);
    st.rest += (inp.rest - st.rest) * ease(TICK, 5);
    st.trim += (inp.trim - st.trim) * ease(TICK, 4);
    st.hold += (inp.hold - st.hold) * ease(TICK, 10);
    st.press += (inp.press - st.press) * ease(TICK, 4);

    const e = clamp(st.speed / TUNE.full, 0, 1.2);
    const inv = st.speed > 0.3 ? 1 / st.speed : 0;
    const back = smooth(-st.ahead * inv * 1.2 - 0.1);
    const across = smooth(Math.abs(st.right) * inv);
    const trim = st.trim + (1 - st.trim) * smooth((e - 0.6) / 0.35);
    const want = inp.live ? TUNE.share * trim * Math.pow(e, TUNE.curve) * smooth(st.speed / 1.2) * (1 - (1 - TUNE.back) * back) : 0;
    st.weight += (want - st.weight) * ease(TICK, want > st.weight ? 9 : inp.live ? 6 : 10);

    // The stride. Each step draws its own weight and timing.
    const steps = CADENCE.walk + (CADENCE.sprint - CADENCE.walk) * smooth(e * 1.05) + 0.3 * back * smooth(e * 2);
    noiseStep(drift, dice);
    const u0 = smooth((st.angle / Math.PI) % 1);
    const strideHz = 0.5 * steps * (1 + TUNE.wander * clamp(drift.v + st.c0 + (st.c1 - st.c0) * u0, -2.5, 2.5));
    const before = Math.floor(st.angle / Math.PI);
    st.angle += TAU * strideHz * TICK;
    if (Math.floor(st.angle / Math.PI) !== before) {
      st.g0 = st.g1; st.c0 = st.c1;
      st.g1 = 1 + TUNE.vary * 1.7 * feet.signed();
      st.c1 = feet.signed() * 0.8;
      if (st.angle > TAU * 64) st.angle -= TAU * 64;
    }
    const u = smooth((st.angle / Math.PI) % 1);
    // A knock briefly takes over from the stride.
    st.duck *= Math.exp(-TICK * 4);
    st.ducked += (st.duck - st.ducked) * ease(TICK, 20);
    const w = st.weight * (st.g0 + (st.g1 - st.g0) * u) * (1 - 0.5 * st.ducked);
    const loose = st.weight * Math.pow(Math.min(1, st.weight / TUNE.share), TUNE.loose / TUNE.curve - 1);
    const calm = (st.rest + st.live * (1 + 0.3 * st.press)) * (1 - 0.6 * smooth(e * 2));

    for (let c = 0; c < N; c++) {
      let g = gaitAt(gait[c], st.angle, strideHz) * w;
      // Running across his look, some of the nod shows as roll.
      if (c === PITCH) g *= 1 - 0.25 * across;
      let n = 0;
      const row = noise[c];
      for (let b = 0; b < row.length; b++) {
        const f = row[b];
        if (!f) continue;
        const v = noiseStep(f, dice);
        n += v * (resid[c][b] * loose + (b < 2 ? stance[c][b] * calm * (b ? 1 + 0.5 * st.press : 1) : 0));
      }
      mix[c] = g + n;
    }
    mix[ROLL] += gaitAt(gait[PITCH], st.angle, strideHz) * w * 0.3 * across * clamp(st.right / 3, -1, 1);

    // Lean, nod and give.
    const live = inp.live;
    const pace = 0.25 + 0.75 * smooth(e * 1.2);
    const pr = live ? Math.tanh(inp.pushRight / 9) : 0;
    const pf = live ? Math.tanh(inp.push / 10) : 0;
    const bank = live ? clamp(inp.turn / 1.5, -1, 1) : 0;
    const L = follow(lean, (-pr * 0.85 - 0.2 * Math.tanh(st.right / 6) + 0.25 * bank) * pace * live * (1 - 0.5 * st.ducked) - 0.08 * inp.pressSide * st.press, 11, 0.75);
    const along = live ? Math.hypot(inp.push, inp.pushRight) : 0;
    const G = follow(give, Math.tanh(along / 12) * (0.3 + 0.7 * smooth(st.recent / 7)), 12, 0.7);
    // Setting off forward tips him down; pulling up carries his head on.
    const D = follow(nod, (-0.6 * pf * (1 - 0.5 * back) - 0.5 * Math.tanh(Math.abs(inp.push) / 12) * live) * pace, 11, 0.7);
    const S = follow(surge, pf * pace, 10, 0.8);
    mix[ROLL] += TUNE.lean * L;
    mix[YAW] += 0.15 * TUNE.lean * L;
    mix[RIGHT] -= 0.012 * L;
    mix[PITCH] += TUNE.nod * D;
    mix[UP] -= TUNE.give * G;
    mix[AHEAD] -= 0.006 * S;

    const hit = stepImpacts(impacts, TICK);
    const scale = 1 - (1 - st.hold) * (1 - 0.5 * smooth(e * 1.5));
    for (let c = 0; c < N; c++) {
      prev[c] = cur[c];
      const most = ROOM.aim[c] + (ROOM.free[c] - ROOM.aim[c]) * st.room;
      cur[c] = bound(mix[c] * scale + hit[c], most * 0.97);
    }
  }

  function step(i, out) {
    const dt = i.dt;
    if (!(dt > 0)) { for (let c = 0; c < N; c++) out[AXES[c]] = prev[c]; return; }
    const live = Object.hasOwn(TRIM, i.phase);
    inp.live = live ? 1 : 0;
    inp.speed = live ? Math.min(i.speed || 0, 12) : 0;
    inp.ahead = live ? i.ahead || 0 : 0;
    inp.right = live ? i.right || 0 : 0;
    inp.push = i.push || 0;
    inp.pushRight = i.pushRight || 0;
    inp.turn = i.byHand ? 0 : i.turn || 0;
    if (live) inp.trim = TRIM[i.phase];
    inp.rest = live ? 0 : REST[i.phase] ?? 0.3;
    inp.hold = i.holding ? TUNE.hold : 1;
    inp.press = live ? clamp(i.pressure || 0, 0, 1) : 0;
    inp.pressSide = Math.sin(i.pressureFrom || 0);
    const aim = i.canThrow || i.phase === "line";
    const room = !aim ? 1 : i.canThrow ? 0.5 * smooth(((i.effort || 0) - 0.5) / 0.5) : 0;
    if (st.fresh) {
      st.fresh = false;
      st.live = inp.live; st.rest = inp.rest; st.trim = inp.trim; st.hold = inp.hold; st.room = room;
      st.speed = st.recent = inp.speed; st.ahead = inp.ahead; st.right = inp.right;
    }
    const real = i.real > 0 ? i.real : dt;
    st.room = room > st.room ? (aim ? st.room + (room - st.room) * ease(real, 10) : room) : Math.max(room, st.room - real / 0.2);

    const ev = i.events;
    if (ev) for (let k = 0; k < ev.length; k++) onEvent(ev[k], i);

    st.acc += Math.min(dt, 0.25);
    while (st.acc >= TICK - 1e-9) { st.acc -= TICK; tick(); }
    const f = clamp(st.acc / TICK, 0, 1);
    for (let c = 0; c < N; c++) out[AXES[c]] = prev[c] + (cur[c] - prev[c]) * f;
    out.fov = 0;
  }

  return { reset, step };
}
