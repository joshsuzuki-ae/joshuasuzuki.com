// A defender's own footwork and carriage in coverage: the backpedal, the
// shuffle, the side-on crossover of a bail, the hip turn, the plant and
// the first strides out of it. Feet are planted on the turf and carried
// from one plant to the next on a shared stride clock (phase 0 is the
// left foot landing, as in locomotion), so any mix of backward, sideways
// and forward travel, and any turn of the hips, comes out as one gait.
import { clamp, lerp, wrap, smooth, damp, spring } from "../../locomotion/math.js";
import { newPose, makeFK } from "../../skeleton.js";
import { bodyOf, newSpec, pose, placeArms, arm, finish, PX, PY, PZ, YAW, TWIST, LEAN, ARCH, SIDE, ROLL, LOOK, NOD, TILT, SHRUG, REACH, SINK, DROP,
  F0, FN, FX, FZ, LIFT, FYAW, HEEL, TOE, KNEE, DOWN, A0, AN, EX, DX, NX, GRIP, CURL } from "../stance/body.js";

const TAU = 2 * Math.PI;
const sp = () => ({ x: 0, v: 0 });
const ph01 = (x) => x - Math.floor(x);
const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const foot = () => ({ x: 0, y: 0, yaw: 0, down: true, t: 0, u: 0, dur: 0.25, ox: 0, oy: 0, mx: 0, my: 0, tx: 0, ty: 0, yaw0: 0, yaw1: 0, lift: 0, lift0: 0, h: 0.1, heel: 0.15, heel0: 0.15, w: 1, c: 0.2, bow: 0, role: 0, kick: 0, soft: 0, plants: false, hold: 0, splay: 0 });
const SPRINGS = ["hip", "lean", "wide", "twist", "look", "side", "px", "pz", "back", "lat", "fwd", "move", "cross", "run", "brake", "drive", "guard", "low", "turn", "stag", "sway", "pull", "fore", "burst", "side0", "arms", "push", "sit", "fire", "set", "beat", "hard", "fit"];

export function createSteps(sk, seed) {
  const j = (k) => { const x = Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; };
  const G = {
    B: bodyOf(sk), spec: newSpec(), abs: newSpec(), out: newPose(sk), fk: makeFK(), feet: [foot(), foot()],
    live: false, fresh: true, x: 0, y: 0, h: 0, k: 1, vx: 0, vy: 0, v: 0, lx: 0, lz: 0,
    going: false, phase: 0, freq: 2, duty: 0.4, stride: 0.5, lead: 0.5, rest: 0, last: 1, clock: 0, drop: 0,
    flip: 0, flipT: 9, seen: 9, lastFlip: 1, height: 0.1, seedFk: null, seedF: null, lookSide: 0, swing: 0, aim: 0, lead0: 0, top: 0, keep: 0, wasOpen: false, burstT: 9, burstN: 0, eager: -1, goal: 0, brk: false, brkT: 9, way: 0, bailT: 9, first: -1, shoves: -1, brkK: 0, round: 0, end: 0,
    // His own way of carrying himself.
    j: [j(11), j(12), j(13), j(14), j(15), j(16)], front: j(17) > 0 ? 1 : -1,
  };
  for (const k of SPRINGS) G[k] = sp();
  return G;
}
// A spring whose push is bounded, so the arms never jerk.
function swingTo(s, goal, half, most, fast, dt) {
  if (!(dt > 0)) return s.x;
  const y = 1.386 / half, n = Math.min(12, Math.max(1, Math.ceil(dt * 240 - 1e-6))), h = dt / n;
  for (let i = 0; i < n; i++) {
    const e = goal - s.x, top = Math.min(fast, Math.sqrt(1.6 * most * Math.abs(e)));
    const want = clamp(e * y * 0.6, -top, top);
    s.v += clamp((want - s.v) * Math.min(1, y * 1.5 * h), -most * h, most * h);
    s.x += s.v * h;
  }
  return s.x;
}
const go = (G, s, goal, half, dt) => { if (G.fresh) { s.x = goal; s.v = 0; return goal; } return spring(s, goal, half, dt); };

// Body frame (x left, z forward, rig units) at heading h to a world offset.
let WX = 0, WY = 0;
function out(G, h, x, z) { const c = Math.cos(h) * G.k, s = Math.sin(h) * G.k; WX = z * c - x * s; WY = z * s + x * c; }
const bx = (G, dx, dy) => (-dx * Math.sin(G.h) + dy * Math.cos(G.h)) / G.k;
const bz = (G, dx, dy) => (dx * Math.cos(G.h) + dy * Math.sin(G.h)) / G.k;

// Where foot i's ball rests under him, in the body frame.
let HX = 0, HZ = 0;
function home(G, i) {
  const u = G.B.u, sg = i ? -1 : 1, toe = G.B.sk.sides[i].toeOff[2];
  HX = sg * G.wide.x;
  // Pedaling, his weight stays over his toes.
  HZ = toe * 0.6 + sg * G.front * G.stag.x - 0.03 * u * G.back.x;
  // Crossing over, the trailing foot passes in front of the leading one.
  const cr = G.cross.x;
  if (cr > 0) HZ -= G.lx * sg * 0.07 * u * cr * G.lat.x;
}

// Where foot i lands, as a world offset from where he will be then.
function target(G, i, h) {
  const u = G.B.u, sg = i ? -1 : 1, role = G.feet[i].role;
  const toe = G.B.sk.sides[i].toeOff[2] * 0.6;
  // Out of a hip turn the feet are set for the way he will face, the
  // plant for part of the way round.
  if ((role === 1 || role === 2 || role === 3) && G.v > 0.05) {
    const H = role === 1 ? G.h + (G.goal - G.h) * 0.45 : role === 3 ? G.h + (G.goal - G.h) * 0.85 : G.goal;
    const c = Math.cos(H), s = Math.sin(H), inv = 1 / (G.v * G.k);
    const dx = (-G.vx * s + G.vy * c) * inv, dz = (G.vx * c + G.vy * s) * inv;
    // The plant lands a little ahead, so he can stay on it; the opening
    // leg reaches out wide on its own side.
    const L = (role === 1 ? clamp(0.08 * G.v, 0.14, 0.34) : role === 3 ? 0.2 + 0.025 * Math.min(G.v, 6) : 0.25 + 0.022 * Math.min(G.v, 6)) * u * smooth(0.3, 2, G.v);
    const w = (role === 1 ? 0.2 : role === 3 ? 0.18 - 0.02 * ask.press : 0.15) * u;
    let x = sg * w + dx * L;
    if (role !== 2) x = sg * Math.max(x * sg, 0.14 * u);
    if (role === 1) {
      // The plant stays out on its own side of where his hips are now.
      const q = (G.h - H) * 0.67, qc = Math.cos(q), qs = Math.sin(q), z = toe + dz * L;
      out(G, H + q, sg * Math.max((x * qc - z * qs) * sg, 0.18 * u), z * qc + x * qs);
      return H + sg * 0.1;
    }
    out(G, H, x, toe + dz * L);
    return H + sg * (role === 3 ? 0.15 : 0.1);
  }
  // Breaking: the back foot plants behind his hips and the first stride
  // reaches out the way he drives.
  if ((role === 4 || role === 5) && G.round) {
    // Coming round out of a run, both feet are set for where he ends up:
    // the outside one behind him, the inside one out ahead on its own side.
    const H = G.end;
    if (role === 4) {
      out(G, H, sg * 0.1 * u, -0.3 * u);
      return G.h + clamp(H - G.h, -3.6, 3.6) * 0.3 + sg * 0.1;
    }
    const first = i === G.first && G.burstT < 0.45;
    const L = (first ? 0.36 : 0.3 + 0.02 * Math.min(G.v, 5)) * u;
    // Carried across that way, each foot lands ahead of the drift.
    const c = Math.cos(H), s = Math.sin(H), drift = clamp((-G.vx * s + G.vy * c) / G.k * 0.1, -0.2 * u, 0.2 * u);
    out(G, H, sg * Math.max((first ? 0.18 : 0.14) * u + sg * drift, 0.06 * u), toe + L);
    return H + sg * (first ? 0.25 : 0.12);
  }
  if (role === 4 || role === 5 || role === 6) {
    const H = role === 6 ? G.h + (G.goal - G.h) * 0.6 : G.h + clamp(G.goal - G.h, -1.2, 1.2) * 0.7;
    const c = Math.cos(H), s = Math.sin(H), wx = Math.cos(G.way), wy = Math.sin(G.way);
    const dx = -wx * s + wy * c, dz = wx * c + wy * s;
    const L = (role === 4 ? -0.4 : role === 5 ? lerp(0.4, 0.3, smooth(0.25, 0.45, G.burstT)) + 0.02 * Math.min(G.v, 5) : 0.3) * u;
    const w = (role === 6 ? 0.3 : 0.15) * u;
    const x = sg * Math.max(w + sg * dx * L, (role === 6 ? 0.1 : 0.12) * u);
    out(G, H, x, toe + dz * L);
    return H + sg * (role === 6 ? 0.35 : 0.12);
  }
  home(G, i);
  let x = HX, z = HZ;
  if (G.v > 0.05) {
    const c = Math.cos(h), s = Math.sin(h), inv = 1 / (G.v * G.k);
    const dx = (-G.vx * s + G.vy * c) * inv, dz = (G.vx * c + G.vy * s) * inv;
    // The first pushes of a bail reach well out.
    const L = Math.max(G.stride * G.lead * (1 - 0.25 * G.turn.x * (1 - G.keep)), 0.3 * u * G.push.x) * (1 - 0.15 * G.push.x * smooth(3, 4.5, G.v));
    let ax = dx * L;
    // A shuffle keeps each foot on its own side and a gap between them:
    // the trailing foot lands no nearer than that, the leading one pushes
    // off before it gets there.
    const room = Math.max(0, G.wide.x - (0.13 + 0.14 * G.push.x) * u), side = Math.max(0.05, Math.abs(dx));
    const keep = Math.min(1, room / (side * G.stride * (ax * sg < 0 ? G.lead : 1 - G.lead) + 1e-3));
    ax *= lerp(keep, 1, G.cross.x);
    x += ax; z += dz * L;
    // Pushing out of a bail, no foot reaches past a wide stride.
    if (G.push.x > 0 && x * sg > 0.5 * u) x = lerp(x, sg * (0.5 * u + (x * sg - 0.5 * u) * 0.3), G.push.x);
  }
  // Gathering to break, the last step back reaches behind his hips, to
  // plant on.
  if (ask.round && G.sit.x > 0.05 && G.going && G.burstT > 1 && G.lz > 0.3) {
    // Pulling up out of a run, the outside foot reaches on to plant.
    const k = Math.min(1, G.sit.x * 1.3);
    if (sg !== ask.round) { z = lerp(z, Math.max(z, toe + 0.3 * u), k); x = lerp(x, sg * 0.06 * u, k); }
    else { z = lerp(z, Math.min(z, toe), k); x = lerp(x, sg * 0.18 * u, k); }
  }
  if (G.sit.x > 0.05 && G.going && G.burstT > 1 && G.lz < 0.2) {
    const o = G.feet[1 - i], free = smooth(-0.25 * u, -0.1 * u, bz(G, o.x - G.x, o.y - G.y));
    z = lerp(z, Math.min(z, toe - 0.4 * u), Math.min(1, G.sit.x * 1.3) * (1 - G.run.x) * free);
  }
  out(G, h, x, z);
  return h + sg * (0.16 - 0.1 * G.run.x) + footTurn(G, h);
}
// Feet turn part of the way along the path when he crosses over.
function footTurn(G, h) {
  if (G.v < 0.3) return 0;
  const rel = wrap(Math.atan2(G.vy, G.vx) - h);
  return clamp(rel, -1.6, 1.6) * 0.5 * G.cross.x * (1 - smooth(1.7, 2.4, Math.abs(rel)));
}

function lift(G, i, dur, h) {
  const f = G.feet[i];
  f.down = false; f.u = 0; f.dur = Math.max(0.1, dur); f.t = 0;
  f.ox = f.x - G.x; f.oy = f.y - G.y; f.yaw0 = f.yaw; f.lift0 = f.lift; f.heel0 = f.heel;
  const m = tangent(G, f);
  f.mx = -G.vx * m; f.my = -G.vy * m;
  f.h = h; G.last = i; G.eager = -1; f.role = 0; f.kick = 0; f.soft = 0; f.plants = false; f.hold = 0; f.splay = 0;
  if (G.burstN > 0 && G.burstT < 0.7) {
    if (G.brk) { f.role = 5; f.kick = G.burstN > 1 ? 1.1 : 0.8; f.h = 0.12 * G.B.u; if (G.round && G.burstN > 1) f.splay = 0.05 * G.B.u; }
    else if (G.burstN > 1) { f.role = 3; f.kick = 0.9 - 0.2 * ask.press; f.splay = (0.07 - 0.02 * ask.press) * G.B.u; f.h = 0.12 * G.B.u; }
    else { f.role = 2; f.kick = 0.8; f.h = Math.min(h, 0.13 * G.B.u); }
    G.burstN--;
  }
  f.yaw0 = G.h + clamp(wrap(f.yaw - G.h), -1.3, 1.3); f.yaw = f.yaw0;
  f.yaw1 = G.h + clamp(wrap(target(G, i, G.aim) - G.h), -1.3, 1.3);
  f.tx = WX; f.ty = WY;
  // Crossing in front.
  const sg = i ? -1 : 1;
  f.bow = f.role ? 0 : G.cross.x * G.lat.x * (G.lx * sg < 0 ? 0.1 : -0.06) * G.B.u;
}
// Carries a swinging foot on from where it is, to land in `dur`.
function again(G, i, dur) {
  const f = G.feet[i], x = f.x - G.x, y = f.y - G.y, l = f.lift, yaw = f.yaw, heel = f.heel, e = f.u > 0.98 ? -0.02 : Math.min(0.05, 1 - f.u);
  // It keeps the speed it had, so the change of course is no jolt.
  f.u += e; swingFoot(G, i, 1e-9);
  let k = (dur / (e * f.dur)) * 0.8;
  const mx = f.x - G.x - x, my = f.y - G.y - y, most = (e < 0.05 ? 5 : 10) * dur * G.k, sp0 = Math.sqrt(mx * mx + my * my) * Math.abs(k);
  if (sp0 > most) k *= most / sp0;
  f.mx = mx * k; f.my = my * k;
  f.ox = x; f.oy = y; f.x = G.x + x; f.y = G.y + y; f.u = 0; f.dur = dur; f.lift = l; f.lift0 = Math.max(1e-3, l);
  f.yaw = f.yaw0 = yaw; f.heel = f.heel0 = heel; f.bow = 0; f.soft = 1;
}
// How far he has yet to turn, the way he is turning.
function ahead0(G, A) {
  let d = wrap(A.goal - G.h);
  if (A.flip && d * A.flip < 0 && Math.abs(d) > 2.2) d += A.flip * TAU;
  return d;
}
const leftOf = (f) => (1 - f.u) * f.dur;
// Brings a swinging foot down under him soon, to plant on.
function plantSoon(G, i, role = 1) {
  const f = G.feet[i];
  if (leftOf(f) > 0.1 || role === 4) {
    let d = role === 4 ? clamp(leftOf(f), 0.13, 0.16) : clamp(leftOf(f), 0.08, 0.1);
    // A foot with far to come is given the time to.
    const was = f.role; f.role = role; target(G, i, G.aim); f.role = was;
    d = Math.max(d, Math.min(0.17, Math.hypot(WX - (f.x - G.x), WY - (f.y - G.y)) / (G.k * G.B.u) * 0.3));
    again(G, i, d); f.role = role; f.kick = 0; f.splay = 0; f.h = 0.07 * G.B.u;
  }
  f.plants = true;
  return leftOf(f);
}
// Sends a swinging foot on out into the first stride.
function strideOn(G, i, d) {
  const f = G.feet[i], u = G.B.u;
  again(G, i, d); f.plants = false; f.h = 0.1 * u; G.burstN = 1; G.first = i;
  if (G.brk) { f.role = 5; f.kick = 1.1; f.splay = G.round ? 0.05 * u : 0; } else { f.role = 3; f.kick = 0.9 - 0.2 * ask.press; f.splay = (0.07 - 0.02 * ask.press) * u; }
  G.phase = ph01(1 - d * G.freq + i * 0.5);
}
// Foot `p` takes his weight and foot `o` goes out into the first stride
// once it has.
function launch(G, p, o, role) {
  const u = G.B.u, F = G.feet[p], N = G.feet[o];
  G.burstT = 0; G.burstN = 2; G.eager = -1; G.first = o; N.hold = 0; N.plants = false;
  if (F.down) { F.hold = G.brk ? 0.4 : 0.3; F.c = Math.max(F.c, F.t + 0.2); }
  else plantSoon(G, p, role);
  if (!N.down && (leftOf(N) > 0.07 || !F.down)) strideOn(G, o, F.down ? 0.28 : 0.32);
  else if (N.down && F.down) { lift(G, o, 0.28, 0.12 * u); G.phase = ph01(1 - 0.28 * G.freq + o * 0.5); }
  else G.eager = o; // it goes as soon as the other is down
}
// Opening out of a pedal or a shuffle: the foot away from the turn plants
// under him and the one on the side he opens to swings open.
function openStep(G, dir) {
  const near = dir > 0 ? 0 : 1, far = 1 - near;
  G.brk = false; G.round = 0;
  if (!G.going) { G.burstT = 0; G.burstN = 2; G.eager = -1; G.first = near; return; }
  launch(G, far, near, 1);
}
// Breaking out of a stop: he plants the foot furthest back and drives
// the other forward.
function breakStep(G, way) {
  const wx = Math.cos(way), wy = Math.sin(way), L = G.feet[0], R = G.feet[1], k = G.k * G.B.u;
  const at = (f) => (f.down ? (f.x - G.x) * wx + (f.y - G.y) * wy : f.tx * wx + f.ty * wy);
  let d = wrap(way - G.h), round = Math.abs(d) > 1.3 ? ask.flip || ask.round || Math.sign(d) : 0;
  if (round && d * round < 0) { if (Math.abs(d) > (ask.flip ? 1.8 : 2.5)) d += round * TAU; else round = Math.sign(d); }
  G.round = round; G.end = G.h + d;
  let p = at(L) < at(R) ? 0 : 1;
  if (round) {
    // Coming round, the outside foot plants and the inside one drives.
    p = round > 0 ? 1 : 0;
    const F = G.feet[p], N = G.feet[1 - p];
    G.brk = true; G.way = way; G.brkT = 0; G.going = true;
    if (F.down && at(F) > -0.12 * k) {
      G.burstN = 0; lift(G, p, 0.16, 0.07 * G.B.u); F.role = 4; F.plants = true; F.bow = 0;
      target(G, p, G.h); F.tx = WX; F.ty = WY;
      if (!N.down && leftOf(N) > 0.1) { again(G, 1 - p, 0.1); N.role = 0; N.kick = 0; N.plants = false; N.h = 0.05 * G.B.u; }
    }
    launch(G, p, 1 - p, 4);
    return;
  }
  // A foot already down behind him serves at once.
  if (!G.feet[p].down && G.feet[1 - p].down && at(G.feet[1 - p]) < 0.02 * G.k && leftOf(G.feet[p]) > 0.06) p = 1 - p;
  const F = G.feet[p];
  G.brk = true; G.way = way; G.brkT = 0; G.going = true;
  // How far back it is, seen from his hips, whichever way he means to go.
  const deep = Math.min(at(F), bz(G, F.x - G.x, F.y - G.y) * G.k);
  if (F.down && deep > -0.14 * k && G.feet[1 - p].down) {
    // Both feet under him: set one back first.
    G.burstN = 0; lift(G, p, 0.14, 0.07 * G.B.u); F.role = 4; F.plants = true; F.bow = 0;
    target(G, p, G.h); F.tx = WX; F.ty = WY;
  }
  launch(G, p, 1 - p, 4);
}
// How far a swinging foot carries on with the turf at either end.
const tangent = (G, f) => f.dur * Math.min(1, 6 / Math.max(1, G.v));
function land(G, i) {
  const f = G.feet[i];
  f.down = true; f.t = 0; f.u = 0; f.lift = 0; f.heel0 = f.heel; f.c = G.duty / G.freq;
  f.hold = 0;
  if (f.plants) { f.c = 0.2; f.hold = f.role === 4 || G.brk ? 0.4 : 0.3; G.phase = ph01(G.duty + 0.5 * (1 - i)); }
  else if (f.role === 3 || f.role === 5 || f.role === 6) { f.c = Math.max(f.c, f.role === 5 ? 0.26 : 0.14); G.phase = ph01(0.5 * i); if (f.role === 5 && G.burstT < 0.5) f.hold = 0.3; }
  f.role = 0; f.kick = 0; f.soft = 0; f.plants = false; f.splay = 0;
}

// Steps a second at `v` rig yards a second.
export function cadence(v, back, lat, run, brake) {
  const pedal = clamp(3.6 + 0.2 * v, 3.6, 4.6);
  const shuffle = clamp(3.5 + 0.28 * v, 3.4, 4.8);
  const fwd = clamp(2.6 + 0.3 * v, 2.6, 4.4) + 0.5 * (1 - smooth(3, 7, v));
  let c = lerp(fwd, pedal, back);
  c = lerp(c, shuffle, lat);
  c = lerp(c, clamp(3.3 + 0.16 * v, 3.3, 4.4), run);
  return c + 0.3 * brake;
}

// Sets the feet down where `fk` (in frame f) has them, or under him.
export function seedSteps(G, a, fk, f, phase) {
  G.x = a.x; G.y = a.y; G.h = G.aim = a.heading; G.k = a.scale; G.vx = a.vx; G.vy = a.vy; G.v = Math.hypot(a.vx, a.vy) / a.scale;
  G.fresh = true; G.live = true; G.drop = 0; G.flip = 0; G.flipT = 9; G.seen = 9; G.lookSide = 0; G.rest = 0; G.swing = 0; G.top = G.v * G.k; G.lead0 = 0; G.keep = 0; G.burstT = 9; G.burstN = 0; G.eager = -1; G.brk = false; G.brkT = 9; G.bailT = 9; G.first = -1; G.shoves = -1; G.brkK = 0; G.round = 0; G.feet[0].hold = G.feet[1].hold = G.feet[0].splay = G.feet[1].splay = 0; G.goal = a.heading; G.feet[0].role = G.feet[1].role = 0; G.feet[0].kick = G.feet[1].kick = G.feet[0].soft = G.feet[1].soft = 0; G.feet[0].plants = G.feet[1].plants = false; G.turn.x = G.turn.v = 0;
  G.going = G.v > 0.5;
  G.phase = Number.isFinite(phase) ? ph01(phase) : ph01(0.37 + G.j[0]);
  G.seedFk = fk; G.seedF = f;
}
function place(G) {
  const fk = G.seedFk, f = G.seedF, u = G.B.u;
  for (let i = 0; i < 2; i++) {
    const F = G.feet[i], S = G.B.sk.sides[i];
    const q = ph01(G.phase - i * 0.5);
    F.yaw = target(G, i, G.h); F.lift = 0; F.heel = 0.2; F.down = true; F.t = 0.2; F.u = 0; F.c = G.duty / G.freq; F.w = 1; F.heel0 = 0.2;
    F.x = G.x + WX; F.y = G.y + WY;
    if (G.going) {
      if (q < G.duty) { F.x -= G.vx * (q / G.freq); F.y -= G.vy * (q / G.freq); F.t = q / G.freq; }
      else {
        F.x -= G.vx * F.c; F.y -= G.vy * F.c;
        lift(G, i, (1 - G.duty) / G.freq, G.height);
        F.u = (q - G.duty) / (1 - G.duty);
        F.ox += G.vx * F.u * F.dur; F.oy += G.vy * F.u * F.dur;
        swingFoot(G, i, 0);
      }
    } else { home(G, i); out(G, G.h, HX, HZ); F.x = G.x + WX; F.y = G.y + WY; }
    if (fk && f) {
      const b = S.toe * 3, an = S.foot * 3, g = fk.gp, c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k;
      const x = f.x + g[b + 2] * c - g[b] * s, y = f.y + g[b + 2] * s + g[b] * c;
      const up = Math.max(0, g[b + 1] - S.ball);
      const yaw = f.face + Math.atan2(g[b] - g[an], g[b + 2] - g[an + 2]);
      if (Math.hypot(x - G.x, y - G.y) < 1.1 * G.k * u) {
        F.x = x; F.y = y; F.yaw = yaw;
        if (up > 0.04 * u || !F.down) {
          const left = F.down ? 0.16 : Math.max(0.1, (1 - F.u) * F.dur);
          F.lift = up; lift(G, i, left, Math.max(G.height, up));
          F.mx = F.my = 0;
        }
      }
    }
  }
  G.seedFk = G.seedF = null;
}

function swingFoot(G, i, dt) {
  const f = G.feet[i], left = (1 - f.u) * f.dur;
  const yaw = target(G, i, G.h + G.lead0 * Math.min(1, 0.3 + left * 4));
  // The spot he aims at settles as the foot comes down.
  const e = dt > 0 ? damp(0.04 + 0.2 * smooth(0.5, 1, f.u), dt) : 1;
  f.tx += (WX - f.tx) * e; f.ty += (WY - f.ty) * e;
  // Both ends are kept within reach of the hips, so the foot turns the
  // same way round all through its swing.
  f.yaw0 = G.h + clamp(f.yaw0 - G.h, -1.5, 1.5);
  f.yaw1 += (G.h + clamp(wrap(yaw - G.h), -1.3, 1.3) - f.yaw1) * e;
  // Leaves and meets the turf at the turf's own speed.
  const u = f.u, u2 = u * u, u3 = u2 * u;
  // A driven knee comes through early and the foot reaches down from there.
  const e1 = f.role === 5 || f.role === 6 ? u + 0.4 * u * (1 - u) : u, e2 = e1 * e1, e3 = e2 * e1;
  const h01 = 3 * e2 - 2 * e3, h00 = 1 - h01, h10 = u - 2 * u2 + u3, h11 = u3 - u2;
  const m = tangent(G, f);
  let ox = h00 * f.ox + h10 * f.mx + h01 * f.tx - h11 * G.vx * m, oy = h00 * f.oy + h10 * f.my + h01 * f.ty - h11 * G.vy * m;
  const arc = Math.sin(Math.PI * u);
  if (f.role === 3 || (f.role === 5 && f.splay > 0)) {
    // The opening leg swings out round its own side.
    const sg = i ? -1 : 1, k = ease(u * 2.6) * (1 - ease((u - 0.6) / 0.4));
    const x = bx(G, ox, oy) * sg, want = Math.max(x, 0.16 * G.B.u) + f.splay * Math.sin(Math.PI * (u + 0.6 * u * (1 - u)));
    out(G, G.h, sg * (want - x) * k, 0); ox += WX; oy += WY;
  }
  if (f.role === 2 || f.role === 3 || (f.role === 5 && f.splay > 0)) {
    // No leg is flung past its reach.
    const d = Math.sqrt(ox * ox + oy * oy) / G.k, cap = (f.role === 3 ? 0.54 : 0.52) * G.B.u;
    if (d > cap) { const q = 1 - (1 - cap / d) * 0.6 * ease(u * 3) * (1 - ease((u - 0.55) / 0.45)); ox *= q; oy *= q; }
  }
  if (f.bow) { out(G, G.h, 0, f.bow * arc); ox += WX; oy += WY; }
  f.x = G.x + ox; f.y = G.y + oy;
  f.yaw = f.yaw0 + (f.yaw1 - f.yaw0) * ease(u * 1.1);
  // Pedaling, the foot skims; running, it peaks early behind him.
  // It clears the turf early and comes down onto its spot.
  const w = Math.sin(Math.PI * (u + 0.5 * G.run.x * (f.role ? 0.4 : 1) * u * (1 - u)));
  if (f.soft) {
    // Sent elsewhere midway, it stays clear of the turf until it lands.
    const k = Math.sin(Math.PI * u);
    f.lift = f.lift0 * (1 - ease(u)) + f.h * Math.sqrt(Math.max(0, k)) * ease(u * 4);
  } else f.lift = f.lift0 * (1 - ease(u)) + f.h * w * (1.35 - 0.35 * w) * (f.lift0 > 0 ? 0.6 : 1);
  if (f.kick > 0) {
    // Driving out, the knee comes through high.
    const k = Math.sin(Math.PI * (f.role === 3 || f.role === 5 ? u + 0.15 * u * (1 - u) : u - 0.3 * u * (1 - u)));
    f.lift += 0.17 * G.B.u * f.kick * k * k;
  }
  const land0 = 0.18 + 0.2 * G.back.x;
  f.heel = lerp(f.heel0, land0, ease(u)) + (0.12 + 0.3 * G.run.x) * arc * arc;
}

// What the body is asked this frame, filled by the caller.
export const ask = { look: 0, chest: 0, kind: 0, press: 0, jam: 0, wait: 0, drive: 0, brake: 0, bail: 0, open: false, flip: 0, flipT: 9, goal: 0, sync: NaN, pull: 0, stag: 0.5, bailT: 9, brkT: 9, brkWay: 0, gather: 0, round: 0, fit: 0 };

export function stepSteps(G, a, dt) {
  const B = G.B, u = B.u, A = ask;
  G.keep = A.bail; G.wasOpen = A.open;
  // A jump of the root carries the feet along.
  const jx = a.x - G.x - a.vx * dt, jy = a.y - G.y - a.vy * dt;
  if (!G.fresh && jx * jx + jy * jy > 0.09 * G.k * G.k) for (let i = 0; i < 2; i++) { G.feet[i].x += jx; G.feet[i].y += jy; }
  G.x = a.x; G.y = a.y; G.h = a.heading; G.k = a.scale; G.clock += dt;
  const kv = G.fresh ? 1 : damp(0.03, dt);
  G.vx += (a.vx - G.vx) * kv; G.vy += (a.vy - G.vy) * kv;
  const v = (G.v = Math.hypot(G.vx, G.vy) / G.k);
  G.top = Math.max(v * G.k, G.top - dt * 5);
  // Larger figures step a little quicker than their size alone would have.
  const pace = v * Math.sqrt(Math.max(1, G.k));
  if (v > 0.15) { G.lx = bx(G, G.vx, G.vy) / v; G.lz = bz(G, G.vx, G.vy) / v; }
  let ahead = wrap(A.goal - G.h);
  if (A.flip && ahead * A.flip < 0 && Math.abs(ahead) > 2.2) ahead += A.flip * TAU;
  ahead = clamp(ahead, -1.2, 1.2);
  G.lead0 = G.fresh ? ahead : G.lead0 + (ahead - G.lead0) * damp(0.05, dt);
  G.aim = G.h + G.lead0;

  // ---- The mix of gaits.
  const move = go(G, G.move, smooth(0.3, 1.6, v), 0.06, dt);
  const back = go(G, G.back, smooth(0.25, 0.75, -G.lz) * smooth(0.2, 0.8, v), 0.07, dt);
  const fwd = go(G, G.fwd, smooth(0.3, 0.8, G.lz) * smooth(0.2, 0.8, v), 0.07, dt);
  const lat = go(G, G.lat, smooth(0.45, 0.9, Math.abs(G.lx)) * smooth(0.2, 0.8, v), 0.07, dt);
  // Any travel across his hips widens his base.
  const across = go(G, G.side0, smooth(0.3, 0.8, Math.abs(G.lx)) * smooth(0.3, 1.2, v), 0.06, dt);
  // A bail opens out of its crouch over a quarter second, on wide pushes
  // before it crosses over.
  G.bailT = A.bailT;
  const shove = go(G, G.push, A.bail * (1 - smooth(0.6, 1.0, A.bailT)), 0.06, dt);
  const up0 = A.bail * smooth(0.12, 0.5, A.bailT), crouch = A.bail * (1 - smooth(0.1, 0.48, A.bailT));
  // Gathering to break, and driving out of the break.
  // Mid hip turn the turn keeps his feet.
  const breaks = A.brkT < (G.fresh ? 0.25 : 0.15) && A.brkT < G.brkT && A.bail < 0.5 && (G.brk || G.burstT > 0.3);
  G.brkT = A.brkT;
  if (breaks && !G.fresh) { G.goal = G.h + ahead0(G, A); breakStep(G, A.brkWay); }
  if (G.brk && G.burstT < 0.8 && A.brkT < 1) { G.way += wrap(A.brkWay - G.way) * damp(0.05, dt); if (G.round) G.end += wrap(G.way - G.end); }
  const sit = go(G, G.sit, A.gather, A.gather > G.sit.x ? 0.045 : 0.1, dt);
  const fire = go(G, G.fire, A.brkT < 0.8 ? (1 - smooth(0.5, 0.8, A.brkT)) * lerp(1, smooth(0.5, 1.6, v), smooth(0.3, 0.45, A.brkT)) : 0, A.brkT < 0.5 ? 0.04 : 0.12, dt);
  // Out of a pedal he stays in his crouch for the first half of the turn.
  const rise = G.burstT < 0.5 && !G.brk ? smooth(0.05, 0.3, G.burstT) : 1;
  const fit = go(G, G.fit, A.fit, 0.08, dt);
  const run = go(G, G.run, Math.max(up0, (A.open && A.bail < 0.5 ? smooth(1, 2.6, v) : 0) * rise * (1 - fit), fwd * smooth(2.5, 4.5, v), fire), G.burstT < 0.5 ? 0.06 : 0.08, dt);
  const cross = go(G, G.cross, Math.max(A.bail * (1 - shove), A.open && A.bail < 0.5 ? 1 : 0, smooth(4.2, 5.8, pace) * lat, fire), 0.08, dt);
  // He stays sunk over the plant until he is going again.
  const brake = go(G, G.brake, A.brake * (1 - fire) * (G.burstT < 0.4 && !G.brk ? 0.4 : 1), A.brake > G.brake.x ? 0.05 : v < 1.5 && !A.open ? 0.22 : 0.14, dt);
  const drive = go(G, G.drive, A.drive, 0.07, dt);
  if (A.flip && A.flipT < 0.2 && (A.flipT < G.seen || G.flipT > 0.3) && !G.fresh) {
    G.flip = G.lastFlip = A.flip; G.flipT = 0;
    // The foot on the side he opens to swings round; the other plants.
    const i = A.flip > 0 ? 0 : 1, o = G.feet[1 - i];
    if (G.brk && G.burstT < 0.8) { /* the break has his feet */ }
    else if (A.open && A.bail < 0.05 && v > 1.2) { G.goal = G.h + ahead0(G, A); openStep(G, A.flip); }
    else if (A.bailT < 0.3) G.shoves = i;
    else if (G.feet[i].down && o.down) {
      lift(G, i, 0.2, 0.12 * u);
      if (G.going) G.phase = ph01(G.duty + i * 0.5);
    }
  }
  else if (G.fresh && A.flip) { G.flip = G.lastFlip = A.flip; G.flipT = A.flipT; if (A.bailT < 0.2 && A.flipT < 0.2) G.shoves = A.flip > 0 ? 0 : 1; }
  if (!A.flip) G.flip = 0;
  G.seen = A.flipT; G.flipT += dt; G.burstT += dt;
  if (!A.open && !G.brk) { G.burstN = 0; G.eager = -1; G.burstT = Math.max(G.burstT, 0.7); }
  G.goal = G.h + ahead0(G, A);
  const bursts = G.burstT < (G.brk ? 0.75 : 0.5);
  const burst = go(G, G.burst, bursts ? 1 : 0, bursts ? 0.05 : 0.15, dt);
  G.brkK = G.fresh ? +G.brk : G.brkK + (+G.brk - G.brkK) * damp(0.05, dt);
  const turn = go(G, G.turn, G.flipT < 0.3 ? 1 : 0, G.flipT < 0.3 ? 0.04 : 0.12, dt);
  // Which arm leads, eased should he turn back the other way.
  const lead1 = go(G, G.set, G.brk && G.burstT < 1 ? 0 : G.burstT < 0.7 ? 1 - smooth(0.16, 0.34, G.burstT) : 0.6, 0.04, dt);
  const pull = go(G, G.pull, G.lastFlip, turn < 0.05 ? 0.001 : 0.06, dt) * turn * (1 - A.bail) * lead1;
  // The arms take up their pump as the turn begins.
  const arms = go(G, G.arms, Math.max(run, G.burstT < 0.6 ? 1 : 0, fire, A.bail * smooth(0, 0.25, A.bailT)), G.burstT < 0.6 ? (G.brk ? 0.035 : 0.04) : 0.07, dt);

  // ---- Carriage.
  const lb = A.kind === 2 ? 1 : 0, sf = A.kind === 1 ? 1 : 0;
  // Hip height as a share of standing, and lean in radians.
  let hip = 0.885 + 0.012 * G.j[0] - 0.02 * lb + 0.01 * sf;
  let lean = 0.44 + 0.04 * G.j[1] + 0.04 * lb;
  hip = lerp(hip, 0.915 + 0.01 * G.j[0] - 0.015 * lb, back);
  lean = lerp(lean, 0.43 + 0.04 * G.j[1] + 0.03 * lb, back);
  const base = across * (1 - cross) * (1 - run) * (1 - A.bail);
  hip = lerp(hip, 0.87 - 0.01 * lb, base); lean = lerp(lean, 0.45, base);
  hip = lerp(hip, 0.89, fwd * (1 - run));
  hip = lerp(hip, 0.865, A.press * (1 - run)); lean = lerp(lean, 0.47 + 0.05 * A.jam, A.press * (1 - run));
  hip -= 0.025 * A.wait; lean += 0.06 * A.wait;
  hip = lerp(hip, 0.925 - 0.015 * lat, run); lean = lerp(lean, lerp(0.3, 0.24, A.bail), run);
  hip = lerp(hip, 0.88, shove); lean = lerp(lean, 0.38, shove * 0.8);
  hip = lerp(hip, 0.86, crouch); lean = lerp(lean, 0.62, crouch);
  hip -= 0.06 * brake * (1 - 0.5 * run); lean += (0.22 * (1 - fwd) - 0.1 * fwd) * brake;
  const push0 = Math.max(fwd, burst);
  hip -= 0.03 * drive * push0; lean += 0.13 * drive * push0;
  hip -= 0.035 * turn * (1 - 0.5 * A.bail); lean += 0.06 * turn;
  // Sunk over the plant, then thrown forward out of it.
  // Settled in his fit on a fake, low and ready to take on a block.
  if (fit > 1e-3) { hip = lerp(hip, 0.81, fit); lean = lerp(lean, 0.6, fit); }
  hip = lerp(hip, 0.82, sit); lean = lerp(lean, 0.4, sit);
  hip = lerp(hip, 0.84 + 0.06 * smooth(0.15, 0.6, A.brkT), fire); lean = lerp(lean, 0.78 - 0.22 * smooth(0.25, 0.75, A.brkT), fire);
  hip = go(G, G.hip, hip, fire > 0.1 ? 0.05 : 0.07, dt); lean = go(G, G.lean, lean, fire > 0.1 ? 0.05 : 0.08, dt);

  let wide = 0.25 + 0.03 * lb + 0.03 * A.press + 0.02 * A.wait;
  wide = lerp(wide, 0.17, back); wide = lerp(wide, 0.16, fwd); wide = lerp(wide, 0.37, base);
  wide = lerp(wide, 0.11, run);
  if (fit > 1e-3) wide = lerp(wide, 0.34, fit);
  wide = lerp(wide, 0.4, shove);
  go(G, G.wide, (wide + 0.03 * brake) * u * Math.sqrt(B.w), 0.06, dt);
  go(G, G.stag, 0.13 * u * A.stag * (1 - move) * (1 - A.press), 0.1, dt);

  // ---- Stride.
  const cad = lerp(cadence(pace, back, lat * (1 - cross), run, brake) * (1 + 0.03 * G.j[2] - 0.12 * A.bail), 4.6, shove);
  let freq = cad / 2;
  if (Number.isFinite(A.sync) && A.pull > 0) freq *= 1 + clamp((ph01(A.sync - G.phase + 0.5) - 0.5) * 2.5, -0.35, 0.35) * A.pull;
  G.freq = freq;
  // Ground covered on one foot.
  let C = lerp(0.3 + 0.09 * v, 0.3 + 0.08 * v, back);
  C = Math.min(C, lerp(0.8, 0.6, back));
  C = lerp(C, Math.min(0.4, 0.25 + 0.05 * v), lat * (1 - cross));
  C = lerp(C, Math.min(C, 0.55), smooth(0.2, 0.6, Math.abs(G.lx)) * (1 - cross));
  C = lerp(C, Math.min(lerp(0.8, 0.66 + 0.2 * A.bail, lat), 0.4 + 0.08 * v + 0.1 * A.bail), run);
  C *= u * (1 - 0.2 * brake);
  C = lerp(C, 0.42 * u, shove);
  G.duty = clamp((C * freq) / Math.max(0.3, v), 0.2, lerp(0.62, 0.5, shove));
  G.stride = (v * G.duty) / freq;
  // Pedaling he reaches back under himself; driving he pushes from behind.
  G.lead = clamp(0.5 + 0.14 * back + 0.1 * brake * back - 0.2 * drive * fwd - 0.08 * run * fwd, 0.2, 0.75);
  G.height = (lerp(0.085 + 0.012 * Math.min(v, 6), 0.075, lat * (1 - cross)) + (0.17 - 0.07 * lat * (1 - A.bail)) * run * smooth(2, 7, v)) * u * (1 - 0.3 * brake) + 0.03 * u * shove;

  if (G.fresh) { place(G); if (breaks) breakStep(G, A.brkWay); }
  if (G.shoves >= 0) {
    // Bailing, the foot on the side he opens to steps out wide.
    const i = G.shoves, f = G.feet[i], o = G.feet[1 - i];
    G.shoves = -1;
    if (o.down) {
      G.going = true; G.way = G.goal + G.lastFlip * 1.15;
      if (f.down) lift(G, i, 0.26, 0.1 * u); else again(G, i, 0.25);
      f.role = 6; f.bow = 0;
      target(G, i, G.h); f.tx = WX; f.ty = WY;
      o.t = 0; o.c = 0.28; o.hold = 0.28; o.heel0 = o.heel;
      G.phase = ph01(1 - f.dur * G.freq + i * 0.5);
    }
  }

  // ---- Feet.
  const L = G.feet[0], R = G.feet[1];
  if (!G.going && v > 0.55) {
    G.going = true;
    let i;
    if (!L.down || !R.down) { i = L.down ? 1 : 0; G.phase = ph01(G.duty + G.feet[i].u * (1 - G.duty) + i * 0.5); }
    else {
      // Sideways the leading foot goes first; otherwise the one left behind.
      const dl = (L.x - G.x) * G.vx + (L.y - G.y) * G.vy, dr = (R.x - G.x) * G.vx + (R.y - G.y) * G.vy;
      i = Math.abs(G.lx) > 0.7 ? (G.lx > 0 ? 0 : 1) : dl < dr ? 0 : 1;
      G.phase = ph01(G.duty + i * 0.5);
      lift(G, i, Math.min(0.3, (1 - G.duty) / freq), G.height);
      G.feet[1 - i].t = 0; G.feet[1 - i].c = G.duty / freq; G.feet[1 - i].heel0 = G.feet[1 - i].heel;
    }
  } else if (G.going && v < 0.3 && G.burstT > 0.6 && !(shove > 0.5 && A.bailT < 0.5)) { G.going = false; G.rest = 0; G.eager = -1; }
  if (G.going) G.phase = ph01(G.phase + freq * dt);
  else G.rest += dt;

  for (let i = 0; i < 2; i++) {
    const f = G.feet[i], o = G.feet[1 - i];
    f.t += dt;
    if (f.hold > 0) f.hold -= dt;
    if (!f.down) {
      f.u += dt / f.dur;
      if (f.u >= 1) {
        const late = Math.min(dt, (f.u - 1) * f.dur);
        f.u = 1; swingFoot(G, i, dt); land(G, i);
        f.x -= G.vx * late; f.y -= G.vy * late; f.t = late;
      }
      else swingFoot(G, i, dt);
      continue;
    }
    home(G, i);
    const dx = bx(G, f.x - G.x, f.y - G.y) - HX, dz = bz(G, f.x - G.x, f.y - G.y) - HZ, far = Math.hypot(dx, dz);
    const twist = Math.abs(wrap(f.yaw - G.h));
    // A planted foot pivots on its ball rather than wind the knee up.
    const wind = G.burstT < 0.5 || shove > 0.3 ? 0.9 - 0.3 * smooth(0, 0.15, Math.min(G.burstT, A.bailT)) : 0.9;
    if (twist > wind) f.yaw = G.h + clamp(wrap(f.yaw - G.h), -wind, wind);
    const reach = Math.max(0.5 * u, G.stride * (1 - G.lead) + 0.18 * u);
    const held0 = G.going && f.hold > 0;
    if (G.going) {
      const q = ph01(G.phase - i * 0.5);
      const due = q >= G.duty && q < 0.92 && f.t > Math.min(0.06, f.c * 0.5);
      // The foot he plants on stays down while the other drives out.
      const off = Math.hypot(f.x - G.x, f.y - G.y) / G.k;
      // The opening leg goes as the plant comes down, sooner if it is being carried under him.
      const mine = bx(G, f.x - G.x, f.y - G.y) * (i ? -1 : 1);
      const goes = G.eager === i && (o.down || (!G.brk && leftOf(o) <= (mine < 0.14 * u ? 0.07 : 0.03)));
      const held = (f.hold > 0 && off < 0.72 * u && !(G.round && mine < -0.12 * u && !o.down && o.u > 0.6) && (o.down ? G.eager === 1 - i : o.u < (G.brk ? 0.95 : 0.8))) || (G.eager === i && !goes && off < 0.6 * u) || (sit > 0.6 && G.burstT > 1 && v < 1.2 && far < 0.6 * u);
      const free = o.down || o.u > (o.role >= 2 ? 0.6 : 0.45) || far > reach * 1.3;
      const close = shove > 0.5 && f.t > 0.06 && (((o.down || o.u > 0.6) && mine < 0.26 * u) || ((o.down || o.u > 0.45) && mine > 0.6 * u));
      if (!held && ((due && free) || close || (goes && f.t > 0.02) || (far > reach && (o.down || o.u > 0.3)) || (twist > 0.85 && o.down && f.t > 0.08))) {
        const late = due ? Math.min(dt, (q - G.duty) / freq) : dt * 0.5;
        let left = due ? (1 - q) / freq + late : (1 - G.duty) / freq;
        // Out of the turn no stride is cut short.
        const out0 = G.burstT < 1 && left < 0.24;
        if (G.burstN > 0 && G.burstT < 0.7) left = clamp(Math.max(left, 0.22 + 0.14 * (off / u)), 0.27, 0.34);
        else if (out0) left = 0.26;
        else if (shove > 0.5) left = clamp(left, 0.22, 0.27);
        if (!due || out0 || G.burstN > 0 || shove > 0.5) G.phase = ph01(G.duty + late * freq + i * 0.5);
        lift(G, i, clamp(left, 0.14, 0.4), G.height);
        f.ox += G.vx * late; f.oy += G.vy * late; f.u = late / f.dur; f.t = late;
        swingFoot(G, i, dt);
        continue;
      }
      const s = clamp(f.t / Math.max(0.05, f.c), 0, 1);
      f.heel = lerp(f.heel0, 0.12 + 0.16 * back, ease(s * 2.5)) + (0.3 + 0.15 * run) * smooth(0.35, 1.05, s);
    } else {
      f.heel += (0.12 - f.heel) * damp(0.08, dt);
      if (o.down && G.rest > 0.05) {
        home(G, 1 - i);
        const ofar = Math.hypot(bx(G, o.x - G.x, o.y - G.y) - HX, bz(G, o.x - G.x, o.y - G.y) - HZ);
        const tol = (G.last === i ? 0.26 : 0.2) * u;
        if ((far > tol && (far >= ofar || G.last !== i)) || twist > 0.6 || far > 0.4 * u) { lift(G, i, 0.2, 0.07 * u); G.rest = -0.2; continue; }
      }
    }
    // Never dragged past what the leg reaches.
    const most = Math.max(reach * 1.5, held0 ? 0.9 * u : 0);
    if (far > most) { const k = (far - most) / far; out(G, G.h, dx * k, dz * k); f.x -= WX; f.y -= WY; }
  }
  for (let i = 0; i < 2; i++) { const f = G.feet[i]; f.w = G.fresh ? +f.down : clamp(f.w + (f.down ? dt / 0.05 : -dt / 0.08), 0, 1); }

  // ---- Trunk.
  const s = G.spec;
  // +1 with the left foot ahead.
  const cyc = Math.cos(TAU * (G.phase - G.duty * 0.3));
  const sep = clamp((bz(G, L.x - G.x, L.y - G.y) - bz(G, R.x - G.x, R.y - G.y)) / (0.5 * u), -1, 1);
  // Which way the arms swing against the stride, eased where he goes square across.
  const fore = go(G, G.fore, A.bail > 0.5 || G.burstT < (G.brk ? 0.9 : 0.6) || G.lz >= 0 ? 1 : -1, G.burstT < 0.6 ? 0.05 : 0.1, dt);
  let stroke = 0;
  if (burst > 0.01) for (let i = 0; i < 2; i++) {
    const f = G.feet[i], o = G.feet[1 - i], sg = i ? -1 : 1;
    // The arms lead the first stride a little.
    const lead = G.brk ? 0.6 : 0.3 * (1 - smooth(0.25, 0.45, G.burstT));
    if (f.down) stroke += sg * (G.eager === i ? (G.brk ? 0.1 : -0.8) : f.hold > 0 ? (G.brk && !o.down && o.role === 5 ? 0.8 - 1.6 * ease(o.u * 1.2 + lead * (1 - o.u)) : -0.8) : 0.8 - 1.6 * ease(f.t / Math.max(0.16, f.c)));
    else stroke += sg * (f.plants ? -0.8 : 1.6 * ease(f.u * (G.brk ? 1.2 : 1.15) + lead * (1 - f.u)) - 0.8);
  }
  // Out of the turn the arms pump against the feet themselves.
  const pump = G.going ? lerp(sep, cyc * fore * Math.max(0.5 + 0.5 * Math.max(A.bail, burst), Math.abs(G.lz)), 0.6 + 0.3 * Math.max(A.bail, burst)) : 0;
  const aimB = lerp(pump, clamp(stroke, -1, 1), burst) * Math.max(move, burst), halfB = lerp(0.035, 0.05, smooth(0, 0.5, burst)), big0 = smooth(0, 0.5, Math.max(burst, fire));
  const sw = (G.swing = G.fresh ? go(G, G.beat, aimB, halfB, dt) : swingTo(G.beat, aimB, halfB, lerp(500, 170, big0), lerp(40, G.brk ? lerp(14, 10.5, smooth(0.2, 0.35, G.burstT)) : 14, big0), dt));
  const bob = G.going ? Math.cos(2 * TAU * (G.phase - G.duty * 0.5)) : 0;
  const breathe = Math.sin(G.clock * 5.5 + G.j[3] * 3) * (1 - move);

  // Chest and head.
  let tw = clamp(A.chest, -0.75, 0.75);
  const err = wrap(A.goal - G.h);
  // Hips and shoulders go round together.
  if (G.flip) tw = lerp(tw, clamp((err * G.flip < 0 && Math.abs(err) > 2.2 ? err + G.flip * TAU : err) * 0.15, -0.25, 0.25), 0.8 * turn);
  tw = go(G, G.twist, tw, 0.08, dt);
  let lk = wrap(A.look - G.h - tw);
  if (G.lookSide && lk * G.lookSide < -2.3) lk += G.lookSide * TAU;
  else if (Math.abs(lk) > 0.4) G.lookSide = Math.sign(lk);
  lk = go(G, G.look, clamp(lk, -1.15, 1.15), G.flipT < 0.5 ? 0.1 : 0.07, dt);

  // Weight into the way he is pushed.
  const ax = bx(G, a.ax, a.ay), az = bz(G, a.ax, a.ay);
  const side = go(G, G.side, clamp(ax * 0.022, -0.2, 0.2) + G.lx * 0.06 * lat, 0.08, dt);
  const push = go(G, G.sway, clamp(az * 0.012, -0.08, 0.12) * (1 - back * 0.6), 0.08, dt);
  // Hips stay over the feet.
  const mx = (bx(G, L.x - G.x, L.y - G.y) + bx(G, R.x - G.x, R.y - G.y)) / 2, mz = (bz(G, L.x - G.x, L.y - G.y) + bz(G, R.x - G.x, R.y - G.y)) / 2 - B.sk.sides[0].toeOff[2] * 0.6;
  const px = go(G, G.px, clamp(mx * 0.5, -0.12 * u, 0.12 * u) * (1 - 0.7 * move), 0.08, dt);
  const pz = go(G, G.pz, clamp(mz * 0.5, -0.12 * u, 0.12 * u) * (1 - 0.7 * move) * (1 - fire) - 0.05 * u * lean + 0.05 * u * back * (1 - run) - 0.06 * u * sit * (1 - fire), 0.08, dt);

  const amp = (0.008 + 0.022 * run) * u * move;
  s[PX] = px + 0.012 * u * sw * move; s[PY] = hip * B.stand - amp * bob + 0.006 * u * breathe; s[PZ] = pz;
  s[YAW] = 0.07 * sw * (0.5 + run); s[TWIST] = tw - (0.14 * (0.5 + run) + 0.08 * fire) * sw;
  s[LEAN] = lean + push * (1 - fire); s[ARCH] = 0.06 + 0.06 * brake - 0.06 * back * (1 - run) - 0.06 * fire; s[SIDE] = side; s[ROLL] = 0.03 * sw;
  s[LOOK] = lk; s[NOD] = 0.06 + lean * 0.22 - 0.1 * fire; s[TILT] = 0;
  const guard = go(G, G.guard, Math.max(A.press * 0.8, A.jam, A.wait * 0.8, fit, lat * (1 - cross) * 0.7, (1 - move) * 0.55) * (1 - arms), 0.08, dt);
  const low = go(G, G.low, Math.max(brake * (1 - fit), sit) * (1 - arms), G.brk && G.burstT < 0.3 ? 0.035 : 0.06, dt);
  s[SHRUG] = 0.03; s[REACH] = 0.06 + 0.1 * guard;

  for (let i = 0; i < 2; i++) {
    const f = G.feet[i], o = F0 + i * FN, S = B.sk.sides[i], fy = wrap(f.yaw - G.h);
    const x = bx(G, f.x - G.x, f.y - G.y), z = bz(G, f.x - G.x, f.y - G.y), c = Math.cos(fy), n = Math.sin(fy);
    s[o + FX] = x - (S.toeOff[0] * c + S.toeOff[2] * n); s[o + FZ] = z - (S.toeOff[2] * c - S.toeOff[0] * n);
    s[o + LIFT] = f.lift; s[o + FYAW] = fy; s[o + HEEL] = Math.max(0.01, f.heel); s[o + TOE] = f.down ? 0.1 : 0.1 + 0.6 * Math.sin(Math.PI * f.u);
    // The opening knee turns out with the hips.
    const opens = f.role === 3 || f.role === 6 || (f.role === 5 && f.splay > 0) ? Math.sin(Math.PI * f.u) : 0;
    s[o + KNEE] = 0.08 + 0.14 * (1 - move) + 0.16 * base + 0.3 * shove + 0.08 * sit + (f.role === 6 ? 0.4 : f.role === 5 ? 0.25 : 0.15) * opens; s[o + DOWN] = f.w;
  }

  // ---- Arms: a short swing by the ribs, hands up in front, or a full pump.
  const R0 = B.reach, clear = 0.03 + 0.08 * B.girth;
  const hard = go(G, G.hard, Math.max(fire, G.brk ? 0 : burst * 0.5), 0.05, dt);
  for (let i = 0; i < 2; i++) {
    const o = A0 + i * AN, sg = i ? -1 : 1, p = (i ? sw : -sw), jit = G.j[4 + i] * 0.03;
    // Pedal: low and loose beside the hips.
    let x = 0.13, y = -0.86 + 0.07 * p * p + 0.03 * p + jit, z = -0.02 + 0.22 * p;
    let ex = 0.35, ey = -0.7, ez = -1;
    // Run.
    let q = p * (0.85 + 0.3 * drive + 0.35 * A.bail + 0.2 * burst + 0.35 * fire);
    const aq = Math.abs(q);
    if (aq > 0.95) q = Math.sign(q) * (0.95 + 0.3 * (1 - Math.exp((0.95 - aq) / 0.3)));
    // Leaning hard, the back hand still passes the hip.
    const over = lerp(0.9, 0.6, G.brkK) * Math.max(0, lean - 0.35) * Math.max(fire, burst);
    // Rounded through the middle of the swing.
    const bend = Math.sqrt(q * q + 0.09) - 0.3, qf = (bend + q) * 0.5, qb = (bend - q) * 0.5;
    const ry = -0.62 + (0.36 + 0.2 * hard) * qf + (0.02 + 0.2 * hard) * qb, rz = 0.16 + (0.46 - 0.16 * hard) * qf - (0.56 + 0.04 * hard + over) * qb, rx = 0.1 - 0.16 * qf + (0.1 + 0.12 * A.bail + 0.06 * hard) * qb;
    x = lerp(x, rx, arms); y = lerp(y, ry, arms); z = lerp(z, rz, arms); ey = lerp(ey, lerp(-1, 0.2 + 0.3 * hard, lerp(clamp(-q, 0, 1), smooth(-0.3, 1, -q), hard)), arms); ex = lerp(ex, 0.3 + 0.3 * A.bail + 0.15 * hard, arms);
    // Ready: hands hang before the thighs and come up to strike.
    // In press they stay in close until the one hand goes out to strike.
    const up = Math.max(A.jam * lerp(0.8, 0.5, A.press), A.wait * 0.6, 0.9 * fit);
    const gx = 0.1 + 0.08 * lat * (1 - up) - 0.1 * up, gy = lerp(-0.76, -0.46, up) + jit + 0.015 * breathe, gz = lerp(0.28, 0.66, up) - 0.1 * A.press + 0.06 * p;
    x = lerp(x, gx, guard); y = lerp(y, gy, guard); z = lerp(z, gz, guard);
    ex = lerp(ex, 0.5, guard); ey = lerp(ey, -1, guard); ez = lerp(ez, -0.4, guard);
    // Braking: hands drop in front of the knees.
    x = lerp(x, 0.14 + 0.08 * sit, low); y = lerp(y, -0.78, low); z = lerp(z, 0.42 - 0.2 * sit, low);
    // Through a hip turn the leading elbow pulls back and the other hand
    // drives across.
    if (turn > 0.01) {
      const k = Math.min(1, Math.abs(pull));
      if (pull * sg > 0) { x = lerp(x, 0.36, k); y = lerp(y, -0.42, k); z = lerp(z, -0.5 - 1.2 * Math.max(0, lean - 0.35), k); ex = lerp(ex, 0.9, k); ey = lerp(ey, 0.4, k); ez = lerp(ez, -1, k); }
      else { x = lerp(x, -0.3, k); y = lerp(y, -0.24, k); z = lerp(z, 0.62, k); ex = lerp(ex, 0.6, k); ey = lerp(ey, -0.8, k); ez = lerp(ez, -0.3, k); }
    }
    // Driving, the hand stays inside the arm's reach, so it never locks straight.
    const far0 = Math.sqrt(x * x + y * y + z * z);
    if (hard > 0.01 && far0 > 0.8) { const k = lerp(1, (0.8 + 0.15 * (1 - Math.exp((0.8 - far0) / 0.15))) / far0, Math.min(1, hard * 2)); x *= k; y *= k; z *= k; }
    s[o] = (x + clear) * sg * R0; s[o + 1] = y * R0; s[o + 2] = z * R0;
    s[o + EX] = ex * sg; s[o + EX + 1] = ey; s[o + EX + 2] = ez;
    s[o + DX] = -0.2 * sg; s[o + DX + 1] = lerp(0.1, 0.75, A.jam); s[o + DX + 2] = 0.9;
    s[o + NX] = -0.7 * sg; s[o + NX + 1] = -0.5 + 0.2 * A.jam; s[o + NX + 2] = 0.4 + 0.5 * A.jam;
    // A hand drawn back behind him hangs loose.
    s[o + GRIP] = 0.75 * guard * (1 - low) * smooth(-0.15, 0.2, z); s[o + CURL] = lerp(0.7, 0.3, guard);
  }
}

// Lays the body out in rig frame f.
export function drawSteps(G, f, dt) {
  const B = G.B, s = G.spec, c = Math.cos(f.face), n = Math.sin(f.face), k = f.k;
  const turn = wrap(G.h - f.face), tc = Math.cos(turn), tn = Math.sin(turn);
  const ox = G.x - f.x, oy = G.y - f.y, rx = (-ox * n + oy * c) / k, rz = (ox * c + oy * n) / k;
  const px = s[PX], pz = s[PZ], yaw = s[YAW];
  s[PX] = rx + px * tc + pz * tn; s[PZ] = rz + pz * tc - px * tn; s[YAW] = turn + yaw;
  for (let i = 0; i < 2; i++) {
    const o = F0 + i * FN, x = s[o + FX], z = s[o + FZ];
    keep[i * 3] = x; keep[i * 3 + 1] = z; keep[i * 3 + 2] = s[o + FYAW];
    s[o + FX] = rx + x * tc + z * tn; s[o + FZ] = rz + z * tc - x * tn; s[o + FYAW] = turn + s[o + FYAW];
  }
  s[SINK] = 0; s[DROP] = G.drop;
  const need = Math.min(pose(B, G.out, G.fk, s), 0.14 * B.u);
  if (G.fresh) { if (Math.abs(need - G.drop) > 1e-4) { G.drop = s[DROP] = need; pose(B, G.out, G.fk, s); } }
  else if (dt > 0) G.drop += (need - G.drop) * damp(need > G.drop ? 0.025 : 0.1, dt);
  placeArms(B, G.fk, s, G.abs);
  arm(B, G.out, G.fk, G.abs, 0); arm(B, G.out, G.fk, G.abs, 1);
  finish(B, G.out, G.fk);
  s[PX] = px; s[PZ] = pz; s[YAW] = yaw;
  for (let i = 0; i < 2; i++) { const o = F0 + i * FN; s[o + FX] = keep[i * 3]; s[o + FZ] = keep[i * 3 + 1]; s[o + FYAW] = keep[i * 3 + 2]; }
  G.fresh = false;
}
const keep = new Float64Array(6);
