// Body motion for the helmet camera (see shake.js), built to the measured
// spectrum of a helmet-mounted view of a runner. Four layers add up:
//   gait     harmonics of the stride, each step a little unlike the last
//   noise    filtered noise that fills what the gait leaves of each band
//   lean     the body leaning into sharp cuts and dipping on starts and stops
//   impacts  envelopes from fitted springs for knocks, plants and the throw
// Speed and acceleration drive all of it; whether he can still throw only
// steadies it. The model runs on a fixed internal clock so every frame
// rate sees the same.
import { DEG, clamp, ease, smooth } from "./track.js";
import { TICK, AXES, CADENCE, GAIT, BANDS, RESIDUAL, STANCE, createDice, gaitAt, createNoise, noiseStep, noiseReset } from "./shake-model-spectrum.js";
import { createImpacts, clearImpacts, strike, stepImpacts } from "./shake-model-impacts.js";

const TAU = Math.PI * 2;
const N = AXES.length;
const [, , UP, YAW, PITCH, ROLL] = AXES.map((_, k) => k);

// The host's limits (SHAKE_LIMITS in shake.js), in the order of AXES.
export const ROOM = Object.freeze({ aim: [0.04, 0.04, 0.06, 0.02, 0.03, 0.035], free: [0.06, 0.06, 0.1, 0.08, 0.09, 0.1] });

export const TUNE = Object.freeze({
  full: 8, // yards a second of a full sprint
  share: 0.64, // of the measured sprint motion, as seen on screen
  curve: 0.55, // how the weight grows with speed
  loose: 1.3, // how much later the loose motion comes on
  aim: 0.8, // weight left while he can still throw
  aimYaw: 0.2, // and of the yaw
  aimLean: 0.6, // and of the lean
  vary: 0.1, // step to step spread of the gait
  wander: 0.04, // spread of the cadence
  hold: 0.5, // left while a throw is wound up
  lean: 1.8 * DEG, // roll in a hard cut at full speed
  nod: 0.4 * DEG, // pitch on a hard start or stop
  brace: 0.3 * DEG, // roll away from a closing rusher
});

// Gentle trims by phase; they fade out toward a full sprint.
const TRIM = { drop: 1.1, pocket: 0.75, scramble: 1, run: 1 };
// What is left of the stance before the snap and once the ball is gone.
const REST = { line: 0.4, watch: 0, over: 0, down: 0 };

// Straight to 70% of the limit, then bending so it never reaches it.
function bound(v, most) {
  const knee = 0.7 * most, a = Math.abs(v);
  if (a <= knee) return v;
  const r = most - knee;
  return Math.sign(v) * (knee + r * Math.tanh((a - knee) / r));
}

const spring = () => ({ x: 0, v: 0 });
function follow(s, goal, w) {
  s.v += (w * w * (goal - s.x) - 2 * w * s.v) * TICK;
  s.x += s.v * TICK;
  return s.x;
}

// Steps a second at effort e.
const cadence = (e) => (e < 0.35 ? CADENCE.walk + (CADENCE.jog - CADENCE.walk) * smooth(e / 0.35) : CADENCE.jog + (CADENCE.sprint - CADENCE.jog) * smooth((e - 0.35) / 0.65));

export function createModel() {
  // Separate streams, so when an event lands never shifts the noise.
  const dice = createDice(), feet = createDice(), luck = createDice();
  const gait = AXES.map((c) => GAIT[c]);
  const resid = AXES.map((c) => RESIDUAL[c]);
  const stance = AXES.map((c) => STANCE[c]);
  const noise = AXES.map((c, k) => BANDS.map((_, b) => (resid[k][b] > 0 || (!b && stance[k] > 0) ? createNoise(b) : null)));
  const drift = createNoise(-1);
  const impacts = createImpacts();
  const lean = spring(), nod = spring(), brace = spring();
  const prev = new Float64Array(N), cur = new Float64Array(N), mix = new Float64Array(N);
  const st = {};
  // Inputs held for the ticks of this frame.
  const inp = { speed: 0, ahead: 0, right: 0, push: 0, pushRight: 0, live: 0, trim: 1, rest: 0, hold: 1, aim: 0, press: 0, pressSide: 0 };

  function reset(seed = 1) {
    dice.seed(seed); feet.seed(seed ^ 0x51ed270b); luck.seed(seed ^ 0x2545f491);
    for (const row of noise) for (const f of row) if (f) noiseReset(f, dice);
    noiseReset(drift, dice);
    clearImpacts(impacts);
    for (const s of [lean, nod, brace]) s.x = s.v = 0;
    prev.fill(0); cur.fill(0);
    Object.assign(st, {
      acc: 0, fresh: true, angle: feet.next() * TAU, speed: 0, ahead: 0, right: 0, recent: 0,
      weight: 0, live: 0, rest: 0, trim: 1, hold: 1, aim: 0, room: 0, ran: 0,
      g0: 1, g1: 1, c0: 0, c1: 0, foot: luck.next() < 0.5 ? -1 : 1,
      duck: 0, ducked: 0, held: 0, braced: 0, braceSide: 0,
    });
  }
  reset(1);

  function onEvent(e, i) {
    const k = e.strength > 0 ? e.strength : 1;
    const from = Number.isFinite(e.from) ? e.from : 0;
    const vary = 1 + 0.1 * luck.signed();
    // Struck from his left (from > 0), he is pushed to his right.
    const across = -Math.sin(from);
    const side = Math.abs(across) < 0.05 ? 0.05 * st.foot : across;
    const fore = Math.cos(from);
    const pace = smooth(((i.effort || 0) - 0.2) / 0.7);
    switch (e.kind) {
      case "plant": st.duck = 1; strike(impacts, "plant", vary * (0.6 + 0.4 * smooth(st.recent / 4)), st.foot, 0); break;
      case "hitch": case "climb": strike(impacts, e.kind, vary, (st.foot = -st.foot), 0); break;
      case "throw": strike(impacts, "throw", vary * (0.5 + 0.5 * k), 1, 0); break;
      case "evade": st.duck = 0.7; strike(impacts, "evade", vary * (i.canThrow ? 0.55 + 0.45 * pace : 1), side, fore); break;
      case "break": case "hit": st.duck = 1; strike(impacts, e.kind, vary, side, fore); break;
      case "tackle": strike(impacts, "tackle", vary * (0.7 + 0.3 * st.ran), side, fore); break;
      default: strike(impacts, e.kind, vary, 0, 0);
    }
  }

  function tick() {
    const a = ease(TICK, 18);
    st.speed += (inp.speed - st.speed) * a;
    st.ahead += (inp.ahead - st.ahead) * a;
    st.right += (inp.right - st.right) * a;
    st.recent = Math.max(st.speed, st.recent - 5 * TICK);
    st.live += (inp.live - st.live) * ease(TICK, inp.live ? 12 : 10);
    st.rest += (inp.rest - st.rest) * ease(TICK, 6);
    st.trim += (inp.trim - st.trim) * ease(TICK, 5);
    st.aim += (inp.aim - st.aim) * ease(TICK, 4);
    st.hold += (inp.hold - st.hold) * ease(TICK, 10);

    const e = clamp(st.speed / TUNE.full, 0, 1.1);
    const inv = st.speed > 0.3 ? 1 / st.speed : 0;
    const back = smooth(-st.ahead * inv * 1.2 - 0.1);
    const trim = st.trim + (1 - st.trim) * smooth((e - 0.5) / 0.4);
    const steady = 1 - (1 - TUNE.aim) * st.aim;
    const want = inp.live ? Math.pow(Math.min(e, 1), TUNE.curve) * smooth(st.speed / 1.5) * trim : 0;
    st.weight += (want - st.weight) * ease(TICK, want > st.weight ? 8 : inp.live ? 9 : 12);

    // The stride. Each step draws its own weight and timing.
    noiseStep(drift, dice);
    const u0 = smooth((st.angle / Math.PI) % 1);
    const steps = cadence(e) + 0.3 * back;
    const strideHz = 0.5 * steps * (1 + TUNE.wander * clamp(0.7 * drift.v + st.c0 + (st.c1 - st.c0) * u0, -2.5, 2.5));
    const before = Math.floor(st.angle / Math.PI);
    st.angle += TAU * strideHz * TICK;
    if (Math.floor(st.angle / Math.PI) !== before) {
      st.g0 = st.g1; st.c0 = st.c1;
      st.g1 = 1 + TUNE.vary * 1.7 * feet.signed();
      st.c1 = 1.5 * feet.signed();
      if (st.angle > TAU * 64) st.angle -= TAU * 64;
    }
    const u = smooth((st.angle / Math.PI) % 1);
    // A knock briefly takes over from the stride.
    st.duck *= Math.exp(-TICK * 5);
    st.ducked += (st.duck - st.ducked) * ease(TICK, 20);
    const free = 1 - 0.5 * st.ducked;
    const size = TUNE.share * steady * free;
    const w = st.weight * size * (st.g0 + (st.g1 - st.g0) * u);
    const loose = Math.pow(st.weight, TUNE.loose) * size;
    const calm = (st.rest + st.live) * (1 - smooth(e * 4));
    const yaw = 1 - (1 - TUNE.aimYaw) * st.aim;

    for (let c = 0; c < N; c++) {
      let v = gaitAt(gait[c], st.angle, strideHz) * w;
      // The animated eye already bobs once he carries the ball.
      if (c === UP) v *= 0.4 + 0.6 * st.aim;
      const row = noise[c];
      for (let b = 0; b < row.length; b++) {
        const f = row[b];
        if (!f) continue;
        v += noiseStep(f, dice) * (resid[c][b] * loose + (b ? 0 : stance[c] * calm));
      }
      mix[c] = c === YAW ? v * yaw : v;
    }

    // Lean into sharp cuts only. A push held long eases off.
    const live = inp.live;
    const pr = live ? inp.pushRight : 0;
    st.held += (pr - st.held) * ease(TICK, 2.5);
    const cut = pr - 0.6 * st.held;
    const hard = Math.sign(cut) * smooth((Math.abs(cut) - 2.5) / 6.5);
    const pace = 0.2 + 0.8 * smooth((e - 0.25) / 0.65);
    const tilt = 1 - (1 - TUNE.aimLean) * st.aim;
    const L = follow(lean, -hard * pace * tilt * free, 13);
    mix[ROLL] += TUNE.lean * L;

    // Dip on a hard start or stop.
    const along = live ? Math.abs(inp.push * st.ahead + inp.pushRight * st.right) / Math.max(st.speed, 1) : 0;
    const D = follow(nod, smooth((along - 3) / 8) * (0.15 + 0.85 * smooth((st.recent / TUNE.full - 0.4) / 0.5)) * steady * free, 12);
    mix[PITCH] -= TUNE.nod * D;

    // One small brace away from a closing rusher, easing to less while he stays near.
    if (inp.press > 0.5 && !st.braced) { st.braced = 1; st.braceSide = -inp.pressSide; }
    else if (inp.press < 0.2) st.braced = 0;
    else if (st.braced) st.braced = Math.max(0.4, st.braced - 1.2 * TICK);
    mix[ROLL] += TUNE.brace * follow(brace, st.braced * st.braceSide * (1 - smooth((e - 0.3) / 0.4)), 10);

    const hit = stepImpacts(impacts);
    for (let c = 0; c < N; c++) {
      prev[c] = cur[c];
      const most = ROOM.aim[c] + (ROOM.free[c] - ROOM.aim[c]) * st.room;
      const base = mix[c] * st.hold;
      // A knock the same way the body already leans adds less on top.
      const same = base * hit[c] > 0 ? Math.abs(base) / (Math.abs(base) + Math.abs(hit[c]) + 1e-9) : 0;
      cur[c] = bound(base + hit[c] * (1 - 0.6 * same), most * 0.97);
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
    if (live) {
      inp.trim = TRIM[i.phase];
      inp.aim = i.canThrow ? 1 : 0;
      st.ran = i.canThrow ? 0.5 * smooth(((i.effort || 0) - 0.4) / 0.6) : 1;
    }
    inp.rest = live ? 0 : REST[i.phase] ?? 0;
    inp.hold = i.holding ? TUNE.hold : 1;
    inp.press = live ? clamp(i.pressure || 0, 0, 1) : 0;
    inp.pressSide = Math.sin(i.pressureFrom || 0);
    // The host's room: open at once when he can no longer throw.
    const aim = i.canThrow || i.phase === "line";
    const room = !aim ? 1 : i.canThrow ? 0.5 * smooth(((i.effort || 0) - 0.5) / 0.5) : 0;
    if (st.fresh) {
      st.fresh = false;
      st.live = inp.live; st.rest = inp.rest; st.trim = inp.trim; st.hold = inp.hold; st.room = room; st.aim = inp.aim;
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
