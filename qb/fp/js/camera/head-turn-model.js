// How the head turns through a play-action fake (see head-turn.js). It
// follows the footwork. On an under-center boot he pivots all the way
// round: opens toward the run fake, away from the side he will boot to,
// shows his back to the defense and keeps turning the same way, so he
// comes out facing the boot side. On every other fake he opens toward the
// back and unwinds.
import { DEG, clamp, lerp, smooth } from "./track.js";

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
    boot: Object.freeze({ round: true, far: 120, calm: 45, from: 0, out: 0.62, hold: 0.05, due: 0.66, top: 360, dip: 6 }),
    // On a dropback shot the safety's deciding move can start 1 s before
    // he is set, so he is back well ahead of the first throw.
    deep: Object.freeze({ far: 140, calm: 42, from: 0.02, out: 0.8, hold: 0.05, due: 0.85, top: 290, dip: 6 }),
    long: Object.freeze({ far: 145, calm: 45, from: 0.03, out: 0.84, hold: -0.08, due: 0.86, top: 300, dip: 7 }),
    quick: Object.freeze({ far: 60, calm: 30, from: 0.01, out: 0.4, hold: -0.04, due: 0.7, top: 280, dip: 4 }),
  }),
  // In the gun the back is beside him and goes straight upfield, about 20
  // degrees off downfield by 0.5 s: a glance that meets him and follows
  // him back to the middle.
  gun: Object.freeze({
    boot: Object.freeze({ stay: 0.8, far: 34, calm: 16, from: 0.02, out: 0.36, hold: -0.37, due: 1.2, top: 200, dip: 4 }),
    deep: Object.freeze({ stay: 0.8, far: 34, calm: 16, from: 0.02, out: 0.36, hold: -0.37, due: 1.6, top: 200, dip: 4 }),
    long: Object.freeze({ stay: 1.05, far: 42, calm: 20, from: 0.04, out: 0.42, hold: -0.5, due: 1.2, top: 200, dip: 4 }),
    quick: Object.freeze({ stay: 0.5, far: 34, calm: 16, from: 0.02, out: 0.36, hold: -0.12, due: 0.62, top: 190, dip: 3 }),
  }),
});

// What changes under center on an upright phone, where the frame is 54
// degrees across. The boot keeps its full turn. A dropback would have to
// reach about 160 degrees to show the back, too fast for so common a
// fake, so it glances aside and comes straight back.
export const UPRIGHT = Object.freeze({
  boot: Object.freeze({ far: 60, calm: 28, due: 0.72, top: 300 }),
  deep: Object.freeze({ far: 55, calm: 26, out: 0.58, hold: -0.1, due: 1.1, top: 190 }),
  long: Object.freeze({ far: 60, calm: 28, out: 0.65, hold: -0.25, due: 1.05, top: 190 }),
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
  mesh: 0.55, // speed through the mesh of a full turn, as a share of its cruise
  meet: 168, // degrees into a full turn where he slows for the mesh
  commit: 165, // degrees into a full turn after which an early throw carries on round
  wide: 0.08, // share added to the lens through a full turn
  late: 0.06, // seconds a full turn may run past `due` to stay under `top`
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

function roundPlan(K, play, l0, top, up) {
  const t0 = K.from;
  const mid = FEEL.meet * DEG + FEEL.keep * l0;
  const d1 = mid - l0, d2 = TAU - d1;
  // An upright screen gets an evener pace, since the game may add to it.
  const A_ = [lerp(0.4, 0.3, up), 0.45], B_ = [0.4, lerp(0.45, 0.4, up)];
  const build = (due) => {
    // Share the time by distance, with a little more for the way home.
    const w1 = d1 / (1 - A_[0] / 2), w2 = (d2 * 1.04) / (1 - B_[1] / 2);
    const split = w1 / (w1 + w2);
    let T = (due - t0) / 0.85, A, B;
    for (let k = 0; k < 4; k++) {
      const T1 = T * split, T2 = T - T1;
      const cruise = Math.min(d1 / T1 / (1 - A_[0] / 2), d2 / T2 / (1 - B_[1] / 2));
      const v = lerp(FEEL.mesh, 0.9, up) * cruise;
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
    let T1 = Math.max(K.out * stretch, legTop(leg(0, 1, 0, d, 0, 0, ...O)) / top);
    const B0 = leg(0, 1, 0, d, 0, 0, ...H);
    const u = legLeft(B0, Math.min(30 * DEG, d * 0.4));
    const least = Math.max(0.35, legTop(B0) / top);
    const most = Math.max(least, Math.min(1.05, 0.4 + 0.27 * d));
    // Too little time: give up the hold first.
    const leave = Math.max(t0 + T1, Math.min(Math.min(play.fake, K.stay ?? Infinity) + K.hold, due - least * u));
    // A later fake is met with a longer way out, not a wait at the end of it.
    if (play.later > 0) T1 += Math.min(play.later, leave - t0 - T1);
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
  const round = !!K.round && !!play.boot && play.gain >= 0.99;
  if (up > 0) {
    const U = under ? UPRIGHT[play.kind] : { far: K.far * FEEL.narrow, calm: K.calm * FEEL.narrow };
    K = { ...K };
    for (const k in U) K[k] = lerp(K[k], U[k], up);
  }
  if (play.later > 0 && K.stay !== undefined) K = { ...K, stay: K.stay + play.later };
  // A boot that only goes part way opens the same way, toward where the
  // deep cross comes from. On an upright screen, where the game itself
  // turns to the boot side, it goes that way instead.
  let way;
  if (round) way = -play.boot;
  else if (play.kind === "boot" && play.boot) way = !under && back && play.side ? play.side : up > 0.5 ? play.boot : -play.boot;
  else way = play.side || (play.read ? Math.sign(play.read) : 1);
  const l0 = way * clamp(play.look || 0, -1.4, 1.4);
  let p, size = 1;
  if (round) p = roundPlan(K, play, l0, K.top * DEG, up);
  else {
    const far = lerp(K.calm, K.far, full) * Math.min(1, play.gain * 2) * DEG * (back ? 1 : FEEL.empty);
    const top = lerp(Math.min(FEEL.calmTop, K.top), K.top, full) * DEG;
    p = backPlan(K, play, l0, far, top, lerp(0.6, FEEL.keep, full));
    size = clamp(p.A.far / (K.far * DEG), 0, 1);
  }
  // An upright lens barely narrows, so there widening would be a pulse.
  const wide = (1 - up) * (round ? FEEL.wide : under && full > 0 ? FEEL.wide * 0.75 * size : 0);
  return Object.assign(p, { way, l0, up, dip: K.dip * DEG * size, wide, look: lerp(FEEL.calmLook, FEEL.look, full) });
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
      if (t >= P.end) { out.yaw = out.home = way * P.home; out.done = true; return; }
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
      // and is taken up along the way. When it adds to a full turn more
      // of it comes later; out and back, most comes on the leg it shortens.
      let taken;
      if (P.round) {
        const early = lerp(0.5, 0.35, smooth((way * soft) / (20 * DEG)));
        taken = early * ga + (1 - early) * gb;
      } else {
        const early = 0.8 - 0.6 * smooth(0.5 + (way * soft) / (20 * DEG));
        taken = early * ga + (1 - early) * gb;
      }
      const held = on * (1 - P.look);
      const drawn = way * x + hand * (1 - held) + soft * taken;

      out.on = on;
      out.look = P.look;
      out.home = P.round && x - P.l0 < FEEL.commit * DEG ? 0 : way * P.home;
      out.yaw = drawn - (1 - held) * i.look;
      // Eyes drop to the mesh and are level again before the receivers show.
      const low = P.round ? smooth(ga * 1.1) * (1 - smooth(gb * 1.8)) : smooth(ga) * (1 - smooth(gb * 1.6));
      out.pitch = -P.dip * low;
      // The game narrows its lens over the second after an under-center
      // snap; hold some of that width back while he is turned.
      if (P.wide) out.fov = P.wide * smooth((t - 0.25) / 0.6) * (1 - smooth(ub));
    },
  };
}
