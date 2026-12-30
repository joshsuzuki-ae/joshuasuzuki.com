// The body under the helmet camera (see shake.js). Each footfall, each
// change of pace and each knock drives one set of damped springs for the
// torso, and a softer set for the head and neck rides on it. The eyes then
// take back part of what the head does, most of it while he reads.
// Self-contained, so it can be loaded from anywhere.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (k) => { const c = clamp(k, 0, 1); return c * c * (3 - 2 * c); };
const num = (v) => (Number.isFinite(v) ? v : 0);

const H = 1 / 240; // fixed step, seconds
const R = 0, A = 1, U = 2, Y = 3, P = 4, L = 5; // right, ahead, up, yaw, pitch, roll
const NAMES = ["right", "ahead", "up", "yaw", "pitch", "roll"];
// The host's limits (shake.js); this model bends under them.
const AIM = [0.04, 0.04, 0.06, 0.02, 0.03, 0.035];
const FREE = [0.06, 0.06, 0.1, 0.08, 0.09, 0.1];

// Natural frequency (Hz) and damping ratio of each spring.
const TORSO = [[4.5, 0.6], [5, 0.6], [6.5, 0.55], [4.5, 0.6], [6, 0.55], [4.5, 0.6]];
const NECK = [[3.6, 0.6], [4, 0.6], [5, 0.55], [3.6, 0.55], [4.8, 0.5], [3.6, 0.55]];

// One step at a full run, before the eyes steady it (yards, radians).
const STEP = [0.014, 0.012, 0.05, 0.011, 0.05, 0.017];
// Gentle modifiers by phase: [weight of the steps, share the eyes cancel].
const PHASE = {
  line: [0, 0.8], drop: [1.1, 0.5], pocket: [0.85, 0.65], scramble: [1, 0.5],
  run: [1.1, 0.3], watch: [0, 0.75], down: [0, 0.5], over: [0, 0.7],
};
// Knocks: [right, ahead, up, yaw, pitch, roll] peaks of each event.
const KNOCK = {
  snap: [0, -0.006, -0.012, 0, -0.006, 0],
  plant: [0, -0.008, -0.014, 0.002, -0.008, 0.005],
  hitch: [0, 0.008, -0.008, 0, -0.005, 0.003],
  climb: [0, 0.01, -0.01, 0, -0.006, 0.004],
  go: [0, 0.008, -0.012, 0, -0.007, 0],
  cross: [0, 0.01, -0.014, 0, -0.01, 0],
  throw: [0.004, 0.025, -0.016, 0.01, -0.02, 0.012],
  slide: [0, -0.015, -0.035, 0, 0.018, 0],
  score: [0, 0, 0.02, 0, 0.02, 0],
  out: [0, 0, -0.015, 0, -0.012, 0],
};
const BLOW = { evade: 1.2, break: 1.3, hit: 0.6, tackle: 0.9 };

function bank(spec) {
  const z6 = () => new Float64Array(6);
  const b = { x: z6(), v: z6(), k: z6(), c: z6(), w: z6(), z: z6(), kick: z6() };
  spec.forEach(([hz, z], n) => {
    const w = 2 * Math.PI * hz, d = Math.sqrt(1 - z * z);
    b.w[n] = w; b.z[n] = z; b.k[n] = w * w; b.c[n] = 2 * z * w;
    b.kick[n] = w * Math.exp((z / d) * Math.acos(z)); // speed for a lone peak of 1
  });
  return b;
}
function advance(b, n, goal, damp) {
  b.v[n] += (b.k[n] * (goal - b.x[n]) - b.c[n] * damp * b.v[n]) * H;
  b.x[n] += b.v[n] * H;
}
// How much of a swing at `hz` a spring passes on.
function pass(b, n, hz) {
  const r = (2 * Math.PI * hz) / b.w[n], q = 1 - r * r, d = 2 * b.z[n] * r;
  return 1 / Math.sqrt(q * q + d * d);
}
const toward = (x, to, rate) => x + (to - x) * (1 - Math.exp(-rate * H));
// Straight to 70% of `most`, then bending under it.
function bound(x, most) {
  const m = Math.abs(x), knee = 0.7 * most;
  if (m <= knee) return x;
  return Math.sign(x) * (knee + (most - knee) * Math.tanh((m - knee) / (most - knee)));
}

export function createModel() {
  const torso = bank(TORSO), neck = bank(NECK);
  const [eye, prev, now, goal, step, even, hold, shove] = Array.from({ length: 8 }, () => new Float64Array(6));
  const m = {};

  // -1..1, from the snap's seed alone.
  const dice = () => {
    m.seed = (m.seed + 0x6d2b79f5) | 0;
    let t = Math.imul(m.seed ^ (m.seed >>> 15), 1 | m.seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
  // An impulse into both bodies that peaks near `peak`, let in over a few
  // hundredths of a second so the onset is round.
  const kick = (n, peak) => { shove[n] += peak; };

  function reset(seed = 1) {
    for (const a of [torso.x, torso.v, neck.x, neck.v, eye, prev, now, goal, step, even, hold, shove]) a.fill(0);
    even.fill(1);
    Object.assign(m, {
      seed: (seed | 0) ^ 0x2545f491, left: 0, clock: 0, fresh: true,
      gait: 0, foot: 1, going: false, len: 1, load: 0, twist: 0, tilt: 1, nod: 1, rate: 3, duty: 0.6,
      speed: 0, weight: 0, mod: 1, gaze: 0.6, loose: 0, room: 0, calm: 0, idle: 0, lens: 1, damp: 1,
      va: 0, vr: 0, fa: 0, fr: 0, sa: 0, sr: 0, wx: 0, wy: 0, cy: 1, sy: 0, known: false,
      shift: 0, shiftIn: 0, press: 0, pressSide: 0, held: 0, turn: 0,
    });
    m.foot = dice() > 0 ? 1 : -1;
    m.bias = 0.06 * dice();
    m.clock = 20 + 10 * dice();
    m.shiftIn = 0.5 + 0.3 * dice();
  }
  reset(1);

  function footfall() {
    m.foot = -m.foot;
    m.len = 1 + 0.05 * dice();
    m.load = m.weight * (1 + 0.14 * dice() + m.bias * m.foot);
    m.twist = dice();
    m.tilt = 1 + 0.25 * dice();
    m.nod = 1 + 0.2 * dice();
    // The strike itself, felt at once through the frame.
    kick(U, -0.006 * m.load);
    kick(P, -0.005 * m.load);
    kick(Y, 0.002 * m.twist * m.load);
  }

  // A blow from `from` radians off his look (+ left) throws him away.
  function blow(size, from) {
    let side = Math.sin(from); // + from his left
    const front = Math.cos(from);
    if (Math.abs(side) < 0.4) side = (Math.abs(side) > 0.05 ? Math.sign(side) : m.foot) * 0.4;
    kick(R, 0.03 * size * side);
    kick(A, -0.025 * size * front);
    kick(U, -0.035 * size);
    kick(L, -0.055 * size * side);
    kick(Y, -0.035 * size * side);
    kick(P, -0.04 * size * (0.65 + 0.35 * Math.abs(front)));
    m.loose = Math.max(m.loose, Math.min(1, size));
  }

  function event(e, i) {
    const k = clamp(Number.isFinite(e.strength) ? e.strength : 1, 0, 1.5);
    if (BLOW[e.kind]) return blow(BLOW[e.kind] * k * (i.canThrow ? 0.55 + 0.5 * m.room : 1), num(e.from));
    const K = KNOCK[e.kind];
    if (!K) return;
    const flip = e.kind === "throw" ? 1 : m.foot;
    for (let n = 0; n < 6; n++) if (K[n]) kick(n, K[n] * k * (n === Y || n === L ? flip : 1));
    if (e.kind === "throw") {
      // Over the front foot, the chest turning through.
      hold[A] = 0.015 * k; hold[P] = -0.012 * k; hold[Y] = 0.006 * k;
      m.loose = 1;
    } else m.loose = Math.max(m.loose, 0.5);
  }

  // Change of pace in the frame he looks along. Taken from his velocity
  // over the field where that is known, so a long wait at the line or a
  // turn of the head cannot spoil it.
  function pace(i, live) {
    const qb = i.s && i.s.qb;
    let a = 0, r = 0;
    if (live && qb) {
      const vx = num(qb.vx), vy = num(qb.vy);
      if (Math.abs(Math.hypot(vx, vy) - num(i.speed)) < 0.05) {
        if (i.speed > 0.2) {
          const yaw = Math.atan2(vy, vx) + Math.atan2(i.right, i.ahead);
          m.cy = Math.cos(yaw); m.sy = Math.sin(yaw);
        }
        if (!m.known) { m.wx = vx; m.wy = vy; m.known = true; }
        const dx = vx - m.wx, dy = vy - m.wy, k = 1 - Math.exp(-H * 8);
        m.wx += dx * k; m.wy += dy * k;
        a = 8 * (dx * m.cy + dy * m.sy);
        r = 8 * (dx * m.sy - dy * m.cy);
      } else { a = num(i.push); r = num(i.pushRight); }
    } else if (live) { a = num(i.push); r = num(i.pushRight); }
    else m.known = false;
    m.fa = toward(m.fa, clamp(a, -14, 14), 14); m.fr = toward(m.fr, clamp(r, -14, 14), 14);
    m.sa = toward(m.sa, m.fa, 3); m.sr = toward(m.sr, m.fr, 3);
  }

  function tick(i) {
    const ph = PHASE[i.phase] || PHASE.over;
    const live = !!i.canThrow || i.phase === "run";
    const speed = clamp(num(i.speed), 0, 12), effort = clamp(num(i.effort), 0, 1.25);
    m.clock += H;
    m.speed = toward(m.speed, speed, 18);
    if (speed > 0.3) { m.va = toward(m.va, num(i.ahead) / speed, 10); m.vr = toward(m.vr, num(i.right) / speed, 10); }
    const back = smooth(-m.va), across = Math.abs(m.vr);
    const fast = smooth((effort - 0.4) / 0.55);

    // The phase only nudges, and less the harder he runs.
    const mod = live ? lerp(ph[0], Math.max(ph[0], 1), fast) : ph[0];
    const gaze = i.holding ? 0.85 : live ? lerp(ph[1], Math.min(ph[1], 0.42), fast) : ph[1];
    const room = i.canThrow ? 0.5 * smooth((effort - 0.5) / 0.5) : i.phase === "line" ? 0 : 1;
    const lens = clamp(Math.tan(((num(i.fov) || 66) * Math.PI) / 360) / 0.6494, 0.7, 1.2);
    if (m.fresh) { m.mod = mod; m.gaze = gaze; m.room = room; m.lens = lens; m.fresh = false; }
    m.mod = toward(m.mod, mod, 6);
    m.gaze = toward(m.gaze, gaze, i.holding ? 10 : 5);
    m.room = toward(m.room, room, room < m.room ? 14 : 8);
    m.lens = toward(m.lens, lens, 10);
    m.loose *= Math.exp(-H * 5);
    m.held = toward(m.held, i.holding ? 1 : 0, 10);
    m.damp = toward(m.damp, live ? 1 : 1.4, 8);
    pace(i, live);

    // ---- gait: cadence and stride from speed, shorter steps backward
    const sp = m.speed;
    const cadence = (2.3 + 0.25 * Math.min(sp, 9)) * (1 + 0.1 * back + 0.05 * across);
    const stride = sp / cadence;
    const w = (0.36 * smooth((sp - 0.3) / 2.2) + 0.64 * smooth((sp - 2.5) / 5.3)) * m.mod * (1 - 0.25 * back) * (1 - 0.4 * m.held);
    m.weight = toward(m.weight, w, !live ? 25 : w > m.weight ? 10 : 7);
    if (!m.going && live && sp > 0.8) { m.going = true; m.gait = 0.8; m.load = 0; }
    if (m.going) {
      if (sp > 1) m.rate = Math.max(cadence, 2.7);
      m.duty = lerp(0.8, 0.55, smooth(stride / 1.8));
      m.gait += (m.rate * H) / m.len;
      if (m.gait >= 1) {
        m.gait -= 1;
        if (sp < 0.6 || !live) { m.going = false; m.load = 0; }
        else {
          footfall();
          for (let n = 0; n < 6; n++) {
            const hz = n === A || n === U || n === P ? m.rate : m.rate / 2;
            even[n] = clamp(1 / (pass(torso, n, hz) * pass(neck, n, hz)), 0.6, 2.5);
          }
        }
      }
    }
    if (!live) m.load = Math.min(m.load, m.weight);
    // The leg takes his weight and gives it back; centred, so a steady
    // run neither sinks nor rises on the whole.
    const g = m.gait, load = m.load;
    const stance = g < m.duty ? Math.sin((Math.PI * g) / m.duty) ** 1.5 : 0;
    const bob = stance * load - 0.556 * m.duty * (m.going ? m.weight : 0);
    const sway = m.foot * load * Math.sin(Math.PI * Math.min(g, 1)); // + over the right foot
    step[U] = -bob * STEP[U];
    step[A] = -bob * STEP[A] * m.va;
    step[R] = sway * STEP[R];
    step[P] = -bob * STEP[P] * m.nod;
    step[L] = -sway * STEP[L] * m.tilt;
    step[Y] = (sway + 0.5 * m.twist * Math.abs(sway)) * STEP[Y];

    // ---- changes of pace: the onset kicks, what lasts is held as lean
    const ja = m.fa - m.sa, jr = m.fr - m.sr, push = Math.min(Math.hypot(m.fa, m.fr), 10);
    const onset = Math.min(Math.hypot(ja, 0.5 * jr), 8) * smooth(push / 4);
    m.calm = toward(m.calm, live ? lerp(0.35, 1, fast) * (1 - 0.4 * m.held) : 0, live ? 8 : 20);
    const G = m.calm;
    m.turn = toward(m.turn, live ? clamp(num(i.turn) / 2.5, -1, 1) * (i.byHand ? 0.2 : 1) * smooth(effort * 1.5) : 0, 10);

    // ---- standing: breath, the odd shift of weight, a brace under pressure
    m.idle = toward(m.idle, i.phase === "line" ? 0.3 : live ? (1 - smooth(sp / 1.5)) * (1 - 0.5 * m.held) : i.phase === "watch" ? 0.3 : 0, 4);
    m.shiftIn -= H;
    if (m.shiftIn <= 0) { m.shift = dice(); m.shiftIn = 0.8 + 0.35 * dice(); }
    const t = m.clock, breath = Math.sin(t * 2.6) + 0.45 * Math.sin(t * 4.3 + 1), I = m.idle;
    m.press = toward(m.press, i.canThrow ? clamp(num(i.pressure), 0, 1) : 0, 4);
    if (i.pressure > 0.05) m.pressSide = toward(m.pressSide, Math.sin(num(i.pressureFrom)), 4);

    goal[U] = -0.0015 * G * push - 0.0012 * G * onset + 0.004 * I * breath - 0.006 * m.press;
    goal[R] = 0.001 * G * m.fr + 0.006 * I * m.shift + 0.005 * m.press * m.pressSide;
    goal[A] = 0.0012 * G * m.fa;
    goal[P] = -0.0012 * G * m.fa - 0.0022 * G * onset + 0.008 * I * breath - 0.004 * m.press;
    goal[L] = -0.0028 * G * m.fr - 0.002 * G * jr - 0.001 * G * num(i.right) + 0.01 * m.turn + 0.007 * I * m.shift - 0.005 * m.press * m.pressSide;
    goal[Y] = -0.0008 * G * jr + 0.006 * I * m.shift;

    // ---- torso, then head and neck riding on it, then the eyes
    const steady = m.gaze * (1 - 0.7 * m.loose);
    const fade = Math.exp(-H * 6), part = 1 - Math.exp(-H * 45);
    for (let n = 0; n < 6; n++) {
      hold[n] *= fade;
      const d = shove[n] * part;
      shove[n] -= d;
      torso.v[n] += 1.2 * d * torso.kick[n];
      neck.v[n] += 1.3 * d * neck.kick[n];
      advance(torso, n, goal[n] + hold[n] + step[n] * even[n], m.damp);
      advance(neck, n, torso.x[n], m.damp);
    }
    for (let n = 0; n < 6; n++) {
      const x = n < 3 ? 0.5 * (torso.x[n] + neck.x[n]) : neck.x[n];
      let counter = -(n < 3 ? 0.4 : n === L ? 0.7 : 1) * steady * x;
      // Hold a point 12 yards off as the head moves.
      if (n === P) counter -= (steady * neck.x[U]) / 12;
      if (n === Y) counter -= (steady * neck.x[R]) / 12;
      eye[n] = toward(eye[n], counter, 70);
      prev[n] = now[n];
      now[n] = bound((x + eye[n]) * (n < 3 ? 1 : m.lens), 0.92 * lerp(AIM[n], FREE[n], m.room));
    }
  }

  return {
    reset,
    step(i, out) {
      if (i.events) for (let n = 0; n < i.events.length; n++) event(i.events[n], i);
      m.left += clamp(num(i.dt), 0, 0.1);
      while (m.left >= H - 1e-9) { m.left -= H; tick(i); }
      const k = clamp(m.left / H, 0, 1);
      for (let n = 0; n < 6; n++) out[NAMES[n]] = prev[n] + (now[n] - prev[n]) * k;
      out.fov = 0;
    },
  };
}
