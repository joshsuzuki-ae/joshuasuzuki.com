// How the head turns through a play-action fake (see head-turn.js). It
// follows the footwork. On an under-center boot he pivots all the way
// round: opens toward the run fake, away from the side he will boot to,
// shows his back to the defense and keeps turning the same way, so he
// comes out facing the boot side. On every other fake he opens toward the
// back and unwinds.
import { DEG, clamp, lerp, smooth, settleFrom } from "./track.js";

const TAU = Math.PI * 2;

// Per kind. `far` degrees off downfield at the mesh; `calm` the same at
// reduced strength; `from` seconds after the snap he starts; `out` seconds
// to get round; `hold` seconds past the end of the fake he stays; `due`
// seconds before he is set that he is back within 30 degrees; `top` the
// fastest he turns, degrees a second; `dip` degrees he looks down at the
// mesh; `stay` the latest the fake counts as ending for `hold`.
// The earliest sound throw in the answer keys comes 0.18 s before setTime
// on every kind, and credit for it opens 0.4 s before that.
export const TURNS = Object.freeze({
  center: Object.freeze({
    // `far` is used only when a boot has no side to boot to.
    boot: Object.freeze({ round: true, far: 120, calm: 45, from: 0.02, out: 0.62, hold: 0.05, due: 0.6, top: 360, dip: 6 }),
    // On a dropback shot the safety's deciding move can start 1 s before
    // he is set, so he is back well ahead of the first throw.
    deep: Object.freeze({ far: 130, calm: 42, from: 0.02, out: 0.76, hold: 0.05, due: 0.9, top: 285, dip: 6 }),
    long: Object.freeze({ far: 145, calm: 45, from: 0.03, out: 0.84, hold: -0.03, due: 0.8, top: 300, dip: 7 }),
    quick: Object.freeze({ far: 60, calm: 30, from: 0.01, out: 0.4, hold: -0.04, due: 0.7, top: 280, dip: 4 }),
  }),
  // In the gun the back is beside him and goes straight upfield, about 20
  // degrees off downfield by 0.5 s: a glance that meets him and follows
  // him back to the middle.
  gun: Object.freeze({
    boot: Object.freeze({ stay: 0.8, far: 42, calm: 18, from: 0.06, out: 0.4, hold: -0.25, due: 1.1, top: 200, dip: 4 }),
    deep: Object.freeze({ stay: 0.8, far: 42, calm: 18, from: 0.06, out: 0.4, hold: -0.25, due: 1.4, top: 200, dip: 4 }),
    long: Object.freeze({ stay: 1.05, far: 45, calm: 20, from: 0.06, out: 0.44, hold: -0.35, due: 1.2, top: 200, dip: 4 }),
    quick: Object.freeze({ stay: 0.5, far: 30, calm: 14, from: 0.05, out: 0.34, hold: -0.05, due: 0.62, top: 180, dip: 3 }),
  }),
});

// What changes under center on an upright phone, where the frame is 54
// degrees across.
export const UPRIGHT = Object.freeze({
  boot: Object.freeze({ far: 60, calm: 28, due: 0.64, top: 300 }),
  deep: Object.freeze({ far: 60, calm: 26, out: 0.6, top: 200 }),
  long: Object.freeze({ far: 65, calm: 28, out: 0.7, top: 200 }),
  quick: Object.freeze({ far: 40, calm: 20, top: 200 }),
});

export const FEEL = Object.freeze({
  look: 0.6, // share of the player's own looking that moves the head mid-turn
  calmLook: 0.75, // the same at reduced strength
  calmTop: 130, // fastest a reduced turn goes, degrees a second
  keep: 0.25, // share of the look held at the snap that the mesh point keeps
  least: 0.5, // share of `far` he still turns when already looking that way
  more: 0.2, // share past `far` he may travel when looking the other way
  most: 175, // degrees off downfield an out-and-back never passes
  narrow: 0.8, // share of `far` in the gun on an upright phone
  empty: 0.6, // share of `far` with no back in the backfield
  mesh: 0.75, // speed through the mesh of a full turn, as a share of its cruise
  meet: 168, // degrees into a full turn where he slows for the mesh
  commit: 135, // degrees into a full turn after which an early throw carries on round
  wide: 0.08, // share added to the lens through a full turn
  late: 0.06, // seconds a full turn may run past `due` to stay under `top`
  phoneRound: true,
});

// Coming home early: the fastest (degrees a second) and the most seconds.
export const HURRIES = Object.freeze({
  throw: Object.freeze({ top: 600, most: 0.62, pace: 1 }),
  move: Object.freeze({ top: 500, most: 0.72, pace: 1.15 }),
  choose: Object.freeze({ top: 520, most: 0.7, pace: 1.1 }),
  down: Object.freeze({ top: 450, most: 0.8, pace: 1.3 }),
  off: Object.freeze({ top: 480, most: 0.75, pace: 1.2 }),
});

// ------------------------------------------------------------ legs

const ramp = (x) => (x <= 0 ? 0 : x >= 1 ? x - 0.5 : x * x * x * (1 - x / 2)); // integral of smooth()

// One leg of `far` radians in T seconds, entering at speed v0 or leaving
// at v1 (one of them 0). Its speed gathers over the share `a` of it and
// settles over `b`.
function leg(t0, T, x0, far, v0, v1, a, b) {
  const area = 1 - (a + b) / 2;
  const held = v1 * (1 - a / 2) + v0 * (1 - b / 2);
  const c = (far / T - held) / area;
  return { t0, T, x0, far, v0, v1, a, b, c, area };
}
function legAt(L, u) {
  if (u <= 0) return 0;
  if (u >= 1) return L.far;
  const up = L.a * ramp(u / L.a), down = L.b * ramp((u - 1 + L.b) / L.b);
  return L.T * (L.v1 * up + L.v0 * (u - down) + L.c * (up - down));
}
function legTop(L) {
  let top = 0;
  for (let k = 0; k <= 40; k++) {
    const u = k / 40, up = smooth(u / L.a), down = smooth((u - 1 + L.b) / L.b);
    top = Math.max(top, L.v1 * up + L.v0 * (1 - down) + L.c * (up - down));
  }
  return top;
}
// The share of a leg after which `left` radians remain.
function legLeft(L, left) {
  let lo = 0, hi = 1;
  for (let k = 0; k < 24; k++) {
    const m = (lo + hi) / 2;
    if (L.far - legAt(L, m) > left) lo = m; else hi = m;
  }
  return (lo + hi) / 2;
}

// ------------------------------------------------------------ plans
// Plans are in the frame of the turn: + is the way he opens.

function roundPlan(K, play, l0, top) {
  const t0 = K.from;
  const mid = FEEL.meet * DEG + FEEL.keep * l0;
  const d1 = mid - l0, d2 = TAU - d1;
  const A_ = [0.4, 0.45], B_ = [0.4, 0.45];
  const build = (due) => {
    // Share the time by distance, with a little more for the way home.
    const w1 = d1 / (1 - A_[0] / 2), w2 = (d2 * 1.04) / (1 - B_[1] / 2);
    const split = w1 / (w1 + w2);
    let T = (due - t0) / 0.85, A, B;
    for (let k = 0; k < 4; k++) {
      const T1 = T * split, T2 = T - T1;
      const cruise = Math.min(d1 / T1 / (1 - A_[0] / 2), d2 / T2 / (1 - B_[1] / 2));
      const v = FEEL.mesh * cruise;
      A = leg(t0, T1, l0, d1, 0, v, ...A_);
      B = leg(t0 + T1, T2, mid, d2, v, 0, ...B_);
      T = (due - t0) / (split + (1 - split) * legLeft(B, 30 * DEG));
    }
    return { A, B, top: Math.max(legTop(A), legTop(B)) };
  };
  let due = play.setTime - K.due;
  let p = build(due);
  if (p.top > top) {
    due = Math.min(due + FEEL.late, t0 + ((due - t0) * p.top) / top);
    p = build(due);
  }
  return { round: true, A: p.A, B: p.B, home: TAU, end: p.B.t0 + p.B.T, top: p.top };
}

const OUT = [0.38, 0.5], BACK = [0.4, 0.52];
const SOFT_OUT = [0.45, 0.55], SOFT_BACK = [0.42, 0.58];

function backPlan(K, play, l0, far, top, keep) {
  const t0 = K.from;
  // Where the head is at the mesh.
  let peak = far + keep * l0;
  peak = Math.max(peak, l0 + FEEL.least * far);
  peak = Math.min(peak, l0 + far * (1 + FEEL.more), Math.max(FEEL.most * DEG, l0 + 10 * DEG));
  let d = Math.max(1e-3, peak - l0);
  // Short turns gather and settle over more of their length.
  const [O, H] = far < 90 * DEG ? [SOFT_OUT, SOFT_BACK] : [OUT, BACK];
  const due = play.setTime - K.due;
  const make = (d) => {
    const stretch = clamp(Math.sqrt(d / Math.max(far, 1e-3)), 0.9, 1.25);
    const T1 = Math.max(K.out * stretch, legTop(leg(0, 1, 0, d, 0, 0, ...O)) / top);
    const B0 = leg(0, 1, 0, d, 0, 0, ...H);
    const u = legLeft(B0, Math.min(30 * DEG, d * 0.4));
    const least = Math.max(0.35, legTop(B0) / top);
    const most = Math.max(least, Math.min(1.05, 0.4 + 0.27 * d));
    // Too little time: give up the hold first.
    const leave = Math.max(t0 + T1, Math.min(Math.min(play.fake, K.stay ?? Infinity) + K.hold, due - least * u));
    const T2 = clamp((due - leave) / u, least, most);
    return { A: leg(t0, T1, l0, d, 0, 0, ...O), B: leg(leave, T2, l0 + d, d, 0, 0, ...H), at: leave + T2 * u };
  };
  let p = make(d);
  // Still too late for the first throw: turn less far.
  for (let k = 0; k < 14 && p.at > due + 0.03; k++) p = make((d *= 0.94));
  return { round: false, A: p.A, B: p.B, home: 0, end: p.B.t0 + p.B.T, top: Math.max(legTop(p.A), legTop(p.B)) };
}

// As uprightness() in view.js.
const upright = (aspect) => clamp((0.95 - aspect) / 0.4, 0, 1);

function hasBack(play) {
  const rb = play.rb, s = play.s;
  if (!rb) return false;
  const q = s && (s.qbStart || s.qb);
  if (!q) return true;
  const h = rb.home || rb;
  return Math.abs(h.x - q.x) < 4.5;
}

// The plan for a play, or null.
export function planTurn(play) {
  // From the pistol the back is behind him too.
  const pistol = !!(play.s && play.s.formDef && play.s.formDef.qb === "pistol");
  const under = play.stance === "center" || pistol;
  let K = TURNS[under ? "center" : play.stance] && TURNS[under ? "center" : play.stance][play.kind];
  if (!K || !(play.gain > 0)) return null;
  const up = upright(play.aspect);
  const back = hasBack(play);
  const full = clamp((play.gain - 0.5) * 2, 0, 1); // 0 reduced, 1 full
  const round = !!K.round && !!play.boot && play.gain >= 0.99 && (FEEL.phoneRound || up < 0.5);
  if (up > 0) {
    const U = under ? UPRIGHT[play.kind] : { far: K.far * FEEL.narrow, calm: K.calm * FEEL.narrow };
    K = { ...K };
    for (const k in U) K[k] = lerp(K[k], U[k], up);
  }
  // A boot that only goes part way opens the same way, toward where the
  // deep cross comes from. On an upright screen, where the game itself
  // turns to the boot side, it goes that way instead.
  let way;
  if (round) way = -play.boot;
  else if (play.kind === "boot" && play.boot) way = !under && back && play.side ? play.side : up > 0.5 ? play.boot : -play.boot;
  else way = play.side || (play.read ? Math.sign(play.read) : 1);
  const l0 = way * clamp(play.look || 0, -1.4, 1.4);
  let p, size = 1;
  if (round) p = roundPlan(K, play, l0, K.top * DEG);
  else {
    const far = lerp(K.calm, K.far, full) * Math.min(1, play.gain * 2) * DEG * (back ? 1 : FEEL.empty);
    const top = lerp(Math.min(FEEL.calmTop, K.top), K.top, full) * DEG;
    p = backPlan(K, play, l0, far, top, lerp(0.6, FEEL.keep, full));
    size = clamp(p.A.far / (K.far * DEG), 0, 1);
  }
  const wide = round ? lerp(FEEL.wide, 0.12, up) : under && full > 0 ? FEEL.wide * 0.75 * size : 0;
  return Object.assign(p, { way, l0, up, dip: K.dip * DEG * size, wide, look: lerp(FEEL.calmLook, FEEL.look, full) });
}

// ------------------------------------------------------------ hurry

// Seconds for the host's minimum-jerk return from `left` at `speed`.
export function hurryTime(why, left, speed) {
  const H = HURRIES[why] || HURRIES.move;
  const d = Math.abs(left);
  const v = clamp(speed, -12, 12) * (left < 0 ? 1 : -1); // + toward home
  const top = Math.max(H.top * DEG, Math.abs(v) * 1.1);
  // A short way home is taken gently too.
  let T = (0.14 + 0.22 * Math.sqrt(d)) * H.pace;
  const peakAt = (T) => {
    const m = settleFrom(-d, v, 0, T);
    let peak = 0;
    for (let k = 1; k < 24; k++) {
      const t = (T * k) / 24;
      peak = Math.max(peak, Math.abs(m.v + t * t * (3 * m.c3 + t * (4 * m.c4 + t * 5 * m.c5))));
    }
    return peak;
  };
  // Already on the way, a return slower than this runs past home.
  const most = v > 0.1 ? Math.min(H.most, Math.max(0.1, (2.3 * d) / v)) : H.most;
  T = Math.min(T, most);
  while (T < most && peakAt(T) > top) T = Math.min(most, T + 0.02);
  return T;
}

// ------------------------------------------------------------ model

export function createModel() {
  let P = null, was = 0, hand = 0, soft = 0;
  return {
    begin(play) {
      P = planTurn(play);
      if (!P) return false;
      was = play.look || 0;
      hand = soft = 0;
      return true;
    },
    step(i, out) {
      const { A, B, way } = P;
      const t = i.t;
      if (t >= P.end) { out.done = true; return; }
      const ua = clamp((t - A.t0) / A.T, 0, 1), ub = clamp((t - B.t0) / B.T, 0, 1);
      const ga = A.far > 0 ? legAt(A, ua) / A.far : smooth(ua);
      const gb = B.far > 0 ? legAt(B, ub) / B.far : smooth(ub);
      const x = P.l0 + A.far * ga + (P.round ? 1 : -1) * B.far * gb;
      const on = ga * (1 - gb);

      // What has moved the look since the snap.
      const moved = i.look - was;
      was = i.look;
      if (!i.byHand && P.up > 0.5) soft += moved; else hand += moved;
      // The game's own turn toward the reads on an upright screen waits
      // and is taken up on the way: over the whole of a full turn, and
      // otherwise mostly over the leg it shortens.
      let taken;
      if (P.round) taken = (A.far * ga + B.far * gb) / (A.far + B.far);
      else {
        const early = 0.8 - 0.6 * smooth(0.5 + (way * soft) / (20 * DEG));
        taken = early * ga + (1 - early) * gb;
      }
      const held = on * (1 - P.look);
      const drawn = way * x + hand * (1 - held) + soft * taken;

      out.on = on;
      out.look = P.look;
      out.home = P.round && x < FEEL.commit * DEG ? 0 : way * P.home;
      out.yaw = drawn - (1 - held) * i.look;
      // Eyes drop to the mesh and are level again before the receivers show.
      const low = P.round ? smooth(ga * 1.1) * (1 - smooth(gb * 1.8)) : smooth(ga) * (1 - smooth(gb * 1.6));
      out.pitch = -P.dip * low;
      // The game narrows its lens over the second after an under-center
      // snap; hold some of that width back while he is turned.
      if (P.wide) out.fov = P.wide * smooth((t - 0.25) / 0.6) * (1 - smooth(ub));
    },
    hurry: hurryTime,
  };
}
