// One player's body from the moment he is set through his first steps out
// of the stance. Feet and planted hands are held in world space; the trunk
// is carried in the body's own frame, which turns after the way he faces.
import { clamp, lerp, smooth, wrap, damp, spring } from "../../locomotion/math.js";
import { makeFK, newPose } from "../../skeleton.js";
import { PX, PY, PZ, YAW, TWIST, LEAN, ARCH, SIDE, ROLL, LOOK, NOD, TILT, SHRUG, REACH, SINK, DROP, F0, FN, FX, FZ, LIFT, FYAW, HEEL, TOE, KNEE, DOWN, A0, AN, HX, EX, DX, NX, GRIP, CURL, PIN, newSpec, pose, placeArms, arm, finish } from "./body.js";
import { jit, liven } from "./roles.js";

// How each kind of get-off carries the body. Heights and lengths in yards
// of a standard body, angles in radians, times in seconds.
//   hip, lean, z    where the trunk ends up
//   rise            how long the trunk takes to get there
//   push            how far the hips surge the way he goes
//   wide, stag      half the base and the stagger kept in it
//   swing, lift     one step's time and height
//   stride          how far a foot may trail before it steps
//   arms            "up" hands ready to strike, "pump" driving swing
//   hold, fade      when the handover starts and how long it takes
export const MODES = {
  set: { hip: 0.97, lean: 0.52, z: -0.1, rise: 0.4, push: 0.07, wide: 0.28, stag: 0.14, swing: 0.18, lift: 0.07, stride: 0.2, first: 0.03, arms: "up", hands: 0.28, turn: 7, hold: 0.6, fade: 0.28, toe: 0.25, knee: 0.22, heel: 0.12 },
  fire: { hip: 0.93, lean: 0.74, z: -0.04, rise: 0.5, push: 0.14, wide: 0.23, stag: 0.08, swing: 0.17, lift: 0.08, stride: 0.2, first: 0.03, arms: "up", hands: 0.3, turn: 7, hold: 0.6, fade: 0.3, toe: 0.15, knee: 0.18, heel: 0.3 },
  rush: { hip: 0.9, lean: 0.92, z: 0.0, rise: 0.46, push: 0.16, wide: 0.16, stag: 0, swing: 0.2, lift: 0.16, stride: 0.3, first: 0.04, arms: "pump", hands: 0.26, turn: 10, hold: 0.5, fade: 0.3, toe: 0.08, knee: 0.1, heel: 0.3 },
  burst: { hip: 0.99, lean: 0.7, z: 0.1, rise: 0.3, push: 0.16, wide: 0.13, stag: 0, swing: 0.24, lift: 0.22, stride: 0.36, first: 0.04, arms: "pump", hands: 0.24, turn: 9, hold: 0.1, fade: 0.28, toe: 0.05, knee: 0.05, heel: 0.25 },
  cover: { hip: 0.98, lean: 0.46, z: -0.05, rise: 0.3, push: 0.06, wide: 0.23, stag: 0.06, swing: 0.18, lift: 0.08, stride: 0.24, first: 0.06, arms: "ready", hands: 0.26, turn: 10, hold: 0.08, fade: 0.28, toe: 0.15, knee: 0.18, heel: 0.15 },
};

// Room ahead of a man with nobody in his way, and the least gap kept
// between his chest and the chest of the man he meets.
export const OPEN = 3;
const GAP = 0.64;

const newFoot = () => ({ x: 0, y: 0, yaw: 0, heel: 0, lift: 0, toe: 0, knee: 0, down: 1, hx: 0, hz: 0, hyaw: 0, hheel: 0,
  on: false, t: 0, dur: 0.2, fx: 0, fy: 0, fyaw: 0, fheel: 0, flift: 0, tx: 0, ty: 0, tyaw: 0, theel: 0, up: 0.05, kick: 0, rest: 0, lead: 0, ox: 0, oy: 0, rx: 0, ry: 0, run: false, back: 0, ux: 0, uy: 0, over: 0, trail: 0 });

export function createBody(B, k) {
  return {
    B, k, S: null, out: newPose(B.sk), fk: makeFK(),
    spec: newSpec(), from: newSpec(), to: newSpec(), abs: newSpec(), pins: new Float64Array(6), pinW: new Float64Array(6), pin0: new Float64Array(6),
    feet: [newFoot(), newFoot()],
    x: 0, y: 0, h: 0, hv: 0, h0: 0, x0: 0, y0: 0, // body on the field
    turned: 0, // how far the game has turned him from h0, unwrapped
    vx: 0, vy: 0, v: 0, acc: 0, lx: 0, lz: 0, // velocity, world and body (rig units)
    t: -1, mode: "", M: MODES.cover, delay: 0, steps: 0, last: -1, first: -1,
    go: 0, strike: 0, strikeTo: 0, hit: { x: 0, v: 0 }, room: OPEN, give: { x: 0, v: 0 }, swing: 0, drop: 0, px: 0, pz: 0, look: 0, lookTo: 0, twistTo: 0, twist: 0,
    snap: 0, snapUnder: false, both: false, t0: 0, switched: false, j: new Float64Array(8), inside: 1, edge: false, big: false, aim: 0, idleFor: 0, want: -1, waits: false,
    // timed: the snap times its own start. waitsTo: latest he holds the
    // stance for his first move. strides: he drives out in short running
    // steps. a0: how hard he can push off. pressed: a corner is on him.
    // kind: the block he is on his way to. way: "", "zone", "pull", "climb".
    // flow: which way he opens, +left. side: which side the man he meets is.
    // met: how much a corner still contests his release. pace: seconds a
    // stride, when it is to match the stride underneath.
    timed: false, waitsTo: -1, strides: false, a0: 9, pressed: false, kind: "", way: "", flow: 0, side: 0, open: 0, beat: 0, lands: 0, pace: 0, across: 0, met: 0, metTo: 0,
    // surge: how far his hips drive out ahead. rel: the sideways release
    // against a corner, -1..1, +left. relTo: the move his path will make.
    surge: 0, rel: 0, relTo: 0, keepX: 0, keepZ: 0, clear: 1, pumps: 0,
    // checks: a back held after the snap reads the rush while he waits.
    // loads: one held deep behind the quarterback gathers to go downhill.
    checks: false, loads: false, read: 0,
    // hard: how hard he is driving out, 0..1, read off the acceleration
    // he has. shove: how far that throws his hips ahead.
    hard: 0, shove: 0, top: 0,
    // gone: how far the handover out of his strides has come, 0..1.
    gone: 0,
    // job: how a planned run has him come off the ball. play: the play
    // side, +left. wide: 1 where the whole line stretches wide. mark: the
    // man he is to block. led: the run blocking underneath steers him.
    job: "", play: 0, wide: 0, mark: "", led: false, leads: false, stalks: false, laid: false, slips: false, // slips: runs out sideways on a screen
    // jab: a back's step the wrong way before he goes, in world yards.
    jabX: 0, jabY: 0, jab0: 0, jab1: -1, jabbed: 0, jabW: 0, jabS: 0,
  };
}

// World <-> body frame (rig units about G.x, G.y facing G.h).
const wX = (G, x, z) => G.x + (z * Math.cos(G.h) - x * Math.sin(G.h)) * G.k;
const wY = (G, x, z) => G.y + (z * Math.sin(G.h) + x * Math.cos(G.h)) * G.k;
const bX = (G, x, y) => (-(x - G.x) * Math.sin(G.h) + (y - G.y) * Math.cos(G.h)) / G.k;
const bZ = (G, x, y) => ((x - G.x) * Math.cos(G.h) + (y - G.y) * Math.sin(G.h)) / G.k;

// Sets him down in stance S at (x, y) facing `face`.
export function settle(G, S, x, y, face) {
  const P = S.plan, yaw = P[YAW], c = Math.cos(yaw), n = Math.sin(yaw);
  G.S = S; G.x = G.x0 = x; G.y = G.y0 = y; G.h = G.h0 = face + yaw; G.hv = G.turned = 0;
  G.vx = G.vy = G.v = G.acc = G.lx = G.lz = 0;
  G.t = -1; G.mode = ""; G.steps = 0; G.last = G.first = -1; G.go = G.strike = G.strikeTo = G.swing = G.drop = G.px = G.pz = 0;
  G.hit.x = G.hit.v = 0; G.room = OPEN; G.give.x = G.give.v = 0;
  G.look = G.lookTo = G.twist = G.twistTo = G.idleFor = 0; G.snap = 0; G.t0 = 0; G.switched = false; G.both = !!S.both;
  G.inside = S.inside; G.edge = S.role === "tackle" || S.role === "tight2" || S.role === "tight3" || S.role === "wing";
  G.big = G.B.girth > 0.5;
  for (let i = 0; i < 8; i++) G.j[i] = jit(S.seed, 200 + i);
  for (let i = 0; i < 2; i++) {
    const f = G.feet[i], o = F0 + i * FN, fx = P[o + FX], fz = P[o + FZ];
    f.hx = fx * c - fz * n; f.hz = fz * c + fx * n; f.hyaw = P[o + FYAW] - yaw; f.hheel = P[o + HEEL];
    f.x = wX(G, f.hx, f.hz); f.y = wY(G, f.hx, f.hz); f.yaw = G.h + f.hyaw;
    f.heel = f.hheel; f.lift = 0; f.toe = P[o + TOE]; f.knee = P[o + KNEE]; f.down = 1; f.on = false; f.rest = 1; f.run = false;
  }
  for (let i = 0; i < 2; i++) {
    const px = S.pins[i * 3], pz = S.pins[i * 3 + 2], bx = px * c - pz * n, bz = pz * c + px * n;
    G.pinW[i * 3] = wX(G, bx, bz); G.pinW[i * 3 + 1] = wY(G, bx, bz); G.pinW[i * 3 + 2] = S.pins[i * 3 + 1];
  }
}

// The stance with its life, in the body's frame.
function stanceSpec(G, s, clock) {
  const P = G.S.plan;
  s.set(P);
  liven(G.B, G.S, s, clock);
  const yaw = P[YAW], c = Math.cos(yaw), n = Math.sin(yaw), x = s[PX], z = s[PZ];
  s[PX] = x * c - z * n; s[PZ] = z * c + x * n; s[YAW] = 0;
}

function lift(f, tx, ty, tyaw, theel, dur, up, kick) {
  f.on = true; f.run = false; f.t = 0; f.dur = dur; f.up = up; f.kick = kick;
  f.fx = f.x; f.fy = f.y; f.fyaw = f.yaw; f.fheel = f.heel; f.flift = f.lift;
  f.tx = tx; f.ty = ty; f.tyaw = tyaw; f.theel = theel;
}
function swingFoot(G, f, dt) {
  f.t = Math.min(1, f.t + dt / f.dur);
  const t = f.t, e = t * t * (3 - 2 * t);
  // A driving stride holds the foot back while the heel comes up.
  const g = f.kick > 0 ? lerp(e, t * t * (2.2 - 1.2 * t), f.kick) : e;
  f.x = lerp(f.fx, f.tx, g); f.y = lerp(f.fy, f.ty, g);
  f.yaw = f.fyaw + wrap(f.tyaw - f.fyaw) * e;
  const arc = Math.sin(Math.PI * Math.pow(t, lerp(1, 0.8, f.kick))) * smooth(0, 0.3 + 0.15 * f.kick, t);
  f.lift = f.flift * (1 - e) + f.up * arc;
  f.heel = lerp(f.fheel, f.theel, e) + arc * (0.15 + 0.55 * f.kick);
  f.toe = arc * 0.8;
  f.down = 1 - smooth(0, 0.25, t) * (1 - smooth(0.75, 1, t));
  if (t >= 1) { f.on = false; f.lift = 0; f.toe = 0; f.heel = f.theel; f.down = 1; f.rest = 0; }
}

// ---- Before the snap.
// Follows the spot he is drawn at. Feet stay put and step over when the
// spot moves. (gx, gy): where the move ends, when that is known.
export function wait(G, x, y, face, clock, dt, gx = x, gy = y) {
  const S = G.S, u = G.B.u, s = G.spec, k = G.k;
  const dx = x - G.x, dy = y - G.y;
  if (dt > 0) { const q = damp(0.05, dt); G.vx += (dx / dt - G.vx) * q; G.vy += (dy / dt - G.vy) * q; }
  G.x = x; G.y = y;
  G.h += wrap(face + S.plan[YAW] - G.h) * (dt > 0 ? damp(0.08, dt) : 0);
  const A = G.feet[0], C = G.feet[1];
  const rx = gx - x, ry = gy - y, left = Math.hypot(rx, ry) / k, sp = Math.hypot(G.vx, G.vy) / k;
  G.idleFor = left > 0.01 || sp > 0.1 ? 0 : G.idleFor + dt;
  const quick = left > 0.3 || sp > 1;
  if ((!A.on && !C.on) || (quick && (A.on ? A.t : C.t) > 0.55)) {
    // How far each foot is from where it will stand at the end.
    const mx = left > 0.01 ? rx : G.vx, my = left > 0.01 ? ry : G.vy, ml = Math.hypot(mx, my) || 1;
    let best = -1, be = (G.idleFor > 0.5 ? 0.06 : 0.11) * u, bs = -1e9;
    for (let i = 0; i < 2; i++) {
      const f = G.feet[i];
      if (f.on) continue;
      const ex = wX(G, f.hx, f.hz) + rx - f.x, ey = wY(G, f.hx, f.hz) + ry - f.y;
      const e = Math.hypot(ex, ey) / k + Math.abs(wrap(G.h + f.hyaw - f.yaw)) * 0.2;
      if (e <= be) continue;
      // The foot on the side he goes leads; a foot left behind comes next.
      const sc = e + ((ex * mx + ey * my) / ml / k) * 0.5 + (i === G.last ? -0.15 : 0);
      if (sc > bs) { bs = sc; best = i; }
    }
    if (best >= 0) {
      const f = G.feet[best];
      let tx = rx, ty = ry;
      const most = 0.42 * u;
      if (left > most) { tx *= most / left; ty *= most / left; }
      else if (left <= 0.01) { tx = G.vx * 0.1; ty = G.vy * 0.1; }
      const far = Math.hypot(wX(G, f.hx, f.hz) + tx - f.x, wY(G, f.hx, f.hz) + ty - f.y) / k;
      f.ox = tx - rx; f.oy = ty - ry;
      lift(f, wX(G, f.hx, f.hz) + tx, wY(G, f.hx, f.hz) + ty, G.h + f.hyaw, f.hheel, quick ? 0.15 : 0.24, clamp(0.03 + far * 0.15, 0.04, 0.1) * u, 0);
      G.last = best;
    }
  }
  let moved = 0;
  for (let i = 0; i < 2; i++) {
    const f = G.feet[i];
    if (f.on) {
      // Keep aiming at the spot as it moves.
      const q = damp(0.04, dt) * (1 - smooth(0.6, 0.95, f.t));
      f.tx += (wX(G, f.hx, f.hz) + rx + f.ox - f.tx) * q; f.ty += (wY(G, f.hx, f.hz) + ry + f.oy - f.ty) * q;
      swingFoot(G, f, dt);
    } else {
      // Never left further behind than the leg reaches.
      const ex = f.x - wX(G, f.hx, f.hz), ey = f.y - wY(G, f.hx, f.hz), l = Math.hypot(ex, ey), most = 0.4 * u * k;
      if (l > most) { f.x -= ex * (1 - most / l); f.y -= ey * (1 - most / l); }
    }
    moved = Math.max(moved, f.lift);
  }
  stanceSpec(G, s, clock);
  // The hips ride over the feet.
  const hx = (bX(G, A.x, A.y) - A.hx + bX(G, C.x, C.y) - C.hx) / 2, hz = (bZ(G, A.x, A.y) - A.hz + bZ(G, C.x, C.y) - C.hz) / 2;
  const kq = dt > 0 ? damp(0.06, dt) : 1;
  G.px += (hx * 0.5 - G.px) * kq; G.pz += (hz * 0.5 - G.pz) * kq;
  s[PX] += G.px; s[PZ] += G.pz;
  // Hands on the turf come along, lifting while the feet step.
  for (let i = 0; i < 2; i++) {
    const o = A0 + i * AN;
    if (!s[o + PIN]) continue;
    const P = S.plan, yaw = P[YAW], c = Math.cos(yaw), n = Math.sin(yaw), px = S.pins[i * 3], pz = S.pins[i * 3 + 2];
    const bx = px * c - pz * n, bz = pz * c + px * n, tx = wX(G, bx, bz), ty = wY(G, bx, bz);
    const far = Math.hypot(tx - G.pinW[i * 3], ty - G.pinW[i * 3 + 1]) / G.k;
    if (S.role === "center" || far > 0.03 * u || moved > 0) {
      const k = S.role === "center" ? 1 : damp(0.06, dt);
      G.pinW[i * 3] += (tx - G.pinW[i * 3]) * k; G.pinW[i * 3 + 1] += (ty - G.pinW[i * 3 + 1]) * k;
    }
    const up = S.role === "center" ? 0 : S.pins[i * 3 + 1] + moved * 1.5;
    if (S.role !== "center") G.pinW[i * 3 + 2] += (up - G.pinW[i * 3 + 2]) * damp(0.05, dt);
  }
  s[SINK] = 0.1 * u;
}

// ---- The snap.
// mode: a key of MODES. snap: seconds the center's hand rides the ball.
export function launch(G, mode, delay, snap, under) {
  G.from.set(G.spec);
  G.t = 0; G.mode = mode; G.M = MODES[mode]; G.delay = delay; G.snap = snap; G.snapUnder = under;
  G.x0 = G.x; G.y0 = G.y; G.h0 = G.h; G.vx = G.vy = G.v = G.acc = 0; G.hv = G.turned = 0;
  G.steps = 0; G.last = G.first = -1; G.pin0.set(G.pinW); G.px = G.pz = 0; G.switched = false; G.t0 = 0; G.want = -1; G.waits = false;
  G.timed = G.strides = G.pressed = false; G.waitsTo = -1; G.a0 = 9; G.kind = G.way = ""; G.flow = G.side = G.open = G.beat = G.lands = G.pace = G.across = G.met = G.metTo = G.surge = G.rel = G.relTo = G.keepX = G.keepZ = G.pumps = 0; G.clear = 1; G.checks = G.loads = false; G.read = 0; G.hard = G.shove = G.top = G.gone = 0;
  G.job = G.mark = ""; G.play = G.wide = 0; G.led = G.leads = G.stalks = G.laid = G.slips = false; G.jabX = G.jabY = G.jab0 = G.jabbed = G.jabW = G.jabS = 0; G.jab1 = -1;
  for (const f of G.feet) { f.lead = 0; f.rest = 1; f.run = false; }
}

// Sets what the snap says of his start. Call right after launch().
// `waitsTo` > delay holds the stance until he moves or that time comes.
export function plan(G, timed, waitsTo, strides, a0, pressed) {
  G.timed = timed; G.waitsTo = waitsTo; G.strides = strides && G.mode === "burst"; G.a0 = a0; G.pressed = pressed; G.met = G.metTo = pressed ? 1 : 0;
  G.surge = timed ? 0.52 : 0.1;
  G.hard = G.shove = timed ? hardOf(a0 * G.k * 0.8) : 0.8;
}

// Changes what he is doing partway, easing over from where he is.
export function switchTo(G, mode) {
  if (mode === G.mode) return;
  G.from.set(G.spec);
  G.from[DROP] = 0;
  for (let i = 0; i < 2; i++) G.from[A0 + i * AN + PIN] = 0;
  G.mode = mode; G.M = MODES[mode]; G.t0 = G.t; G.switched = true; G.turned = 0; G.strides = G.slips = false; G.waitsTo = -1;
  for (const f of G.feet) f.run = false;
}

// Off the mark hard, but gathering speed over the first instant.
const burstOut = (x) => {
  x = clamp(x, 0, 1);
  const y = (x * x) / (x + 0.12) * 1.12, r = 1 - y;
  return 1 - r * r * (1 - 0.3 * y);
};

const soft = (v, lim) => { const a = Math.abs(v), k = lim * 0.6; return a <= k ? v : Math.sign(v) * (k + (lim - k) * Math.tanh((a - k) / (lim - k))); };

// Where foot i rests under the moving body, in the body's frame.
function homeOf(G, i, out) {
  const M = G.M, B = G.B, u = B.u, sg = i ? -1 : 1, f = G.feet[i];
  const run = smooth(1.5, 4.5, G.v);
  let w = M.wide * u * (1 + 0.12 * B.girth) * (1 + G.j[0] * 0.06);
  if (M.arms === "pump") w = lerp(Math.max(w, 0.2 * u), w, run);
  // The foot that led in the stance leads in the set.
  const lead = G.S.lead || 1;
  // A tackle keeps his outside foot back all through the slide.
  const slide = G.mode === "set" && G.edge;
  let z = (G.mode === "set" || G.mode === "fire" ? -0.06 : G.mode === "cover" ? 0 : -0.06) * u + sg * lead * (slide ? 0.2 : M.stag) * u * (slide ? 1 : 1 - run * 0.6);
  if (G.mode === "fire") { z -= 0.08 * u; w *= 1 - (G.way === "down" ? 0.15 : 0.3) * G.open; }
  // Early on the base is still partly the stance's.
  const k = smooth(0, 0.5, G.t - G.delay);
  out[0] = lerp(f.hx, sg * w, 0.6 + 0.4 * k); out[1] = lerp(f.hz, z, 0.6 + 0.4 * k);
  return out;
}
const hm = new Float64Array(2);

function stepTarget(G, i, left) {
  const f = G.feet[i], M = G.M, u = G.B.u, sg = i ? -1 : 1;
  homeOf(G, i, hm);
  // How long this foot will stay down after landing.
  const v = G.v, pump = M.arms === "pump" || G.way === "pull" || G.way === "climb", stay = clamp(M.stride * u * 1.6 / Math.max(v, 0.5), 0.1, pump ? 0.26 : G.mode === "set" ? 0.26 : 0.22);
  const ahead = left + stay * (pump ? 0.35 : G.mode === "fire" ? 0.42 : 0.5);
  let ax = G.vx * ahead + (G.v > 0.05 ? (G.vx / (G.v * G.k)) * 0.5 * G.acc * G.k * left * left : 0);
  let ay = G.vy * ahead + (G.v > 0.05 ? (G.vy / (G.v * G.k)) * 0.5 * G.acc * G.k * left * left : 0);
  // The first step reaches further than the slow start of the root asks.
  if (f.lead > 0 && G.flow && G.job && G.way !== "climb") {
    // A planned first step goes the way the scheme has it: flat across
    // on a wide zone, at an angle on an inside one or blocking down.
    const c0 = Math.cos(G.h0), n0 = Math.sin(G.h0), want = f.lead * u * G.k;
    const fw = G.way === "pull" ? 0 : G.way === "down" ? 0.75 : lerp(0.6, 0.25, G.wide), sd = Math.sqrt(1 - fw * fw) * G.flow;
    const wx = (fw * c0 - sd * n0) * want, wy = (fw * n0 + sd * c0) * want;
    if (Math.hypot(ax, ay) < want) { ax = lerp(ax, wx, 0.7); ay = lerp(ay, wy, 0.7); }
  } else if (f.lead > 0 && G.v > 0.02) {
    const sp = G.v * G.k, want = f.lead * u * G.k, have = Math.hypot(ax, ay);
    if (have < want) { ax = (G.vx / sp) * want; ay = (G.vy / sp) * want; }
  }
  if (f.back > 0 && (G.v > 0.02 || G.job)) {
    // A puller's first step drops away from the line.
    ax -= Math.cos(G.h0) * f.back * u * G.k; ay -= Math.sin(G.h0) * f.back * u * G.k;
  }
  const most = (M.stride * 1.5 + (G.job && pump ? 0.45 : G.mode === "set" || G.way ? 0.34 : 0.22)) * u * G.k, l = Math.hypot(ax, ay);
  if (l > most) { ax *= most / l; ay *= most / l; }
  // Feet land under where the body will face.
  const h = G.h + clamp(G.hv * left, -0.5, 0.5), c = Math.cos(h), n = Math.sin(h);
  let x = G.x + (hm[1] * c - hm[0] * n) * G.k + ax, y = G.y + (hm[1] * n + hm[0] * c) * G.k + ay;
  // Never cross the other foot in a shuffle.
  const o = G.feet[1 - i];
  if (!o.on && !pump) {
    // On a zone track the backside foot crosses in front of the other.
    const cross = G.way === "zone" ? G.open * (G.job ? lerp(0.6, 1, G.wide) : 1) : 0;
    const gap = (bX(G, x, y) - bX(G, o.x, o.y)) * sg, least = lerp(0.16, -0.12, cross) * u;
    if (cross > 0 && sg !== G.flow) { const d = 0.14 * u * cross * G.k; x += Math.cos(G.h) * d; y += Math.sin(G.h) * d; }
    if (gap < least) { const d = (least - gap) * sg * G.k; x += -Math.sin(G.h) * d; y += Math.cos(G.h) * d; }
  }
  f.tx = x; f.ty = y; f.tyaw = h + sg * M.toe + (G.way === "zone" ? G.flow * 0.3 * G.open : 0);
}

function startStep(G, i, first) {
  const f = G.feet[i], M = G.M, u = G.B.u, v = G.v;
  const fwd = v > 0.1 ? G.lz / v : 1;
  const runs = M.arms === "pump" || G.way === "pull" || G.way === "climb";
  const drive = runs ? smooth(0.3, 0.8, fwd) : G.way === "zone" ? 0.3 * G.open : 0;
  let dur = M.swing * (1 + G.j[1] * 0.06);
  if (runs) dur = lerp(0.19, Math.max(M.swing, 0.2) + 0.04, smooth(1, 4, v)) * (1 + G.j[1] * 0.05);
  else dur = lerp(dur + 0.02, dur - 0.01, smooth(0.5, 3.5, v));
  f.lead = first ? (G.mode === "set" ? (G.edge ? 0.34 : 0.2) : G.mode === "fire" ? (G.way === "zone" ? 0.3 : 0.22) : G.mode === "cover" ? 0.16 : G.loads ? 0.2 : G.mode === "burst" ? 0.3 : 0.34) : 0;
  f.back = first && G.way === "pull" ? 0.22 : 0;
  if (first && G.mode === "set") dur = G.edge ? 0.2 : 0.16;
  if (first && G.job) {
    if (G.way === "zone") { f.lead = lerp(0.28, 0.38, G.wide); dur = 0.19; }
    else if (G.way === "pull") { f.lead = 0.2; f.back = 0.3; dur = 0.21; }
    else if (G.way === "down") { f.lead = 0.26; dur = 0.17; }
    else if (G.job === "hinge") f.lead = 0.18;
  }
  const up = ((runs ? Math.max(M.lift, 0.16) : M.lift) * lerp(runs ? 0.6 : 0.85, 1.3, smooth(0.5, 5, v)) * (runs ? lerp(0.5, 1, drive) : 1)) * u;
  lift(f, f.x, f.y, f.yaw, M.heel, dur, up, drive * smooth(0.5, 3, v + (first ? 1 : 0)));
  stepTarget(G, i, dur);
  G.steps++; G.last = i;
}

// ---- Short driving steps out of a receiver's stance.
// G.beat counts footfalls: whole at each touchdown, even for the left
// foot and odd for the right, so that half of it is locomotion's phase.
// How hard a start is for an acceleration of `a` yd/s² off the mark. A
// full sprint start on tape is near 10.
const hardOf = (a) => clamp((a - 1.5) / 7.5, 0, 1);
// Time between footfalls and how long each stays down. Early on each foot
// stays down long enough to push the hips well past it.
const beatOf = (G) => (G.pace > 0 ? G.pace : (G.timed ? lerp(0.255, 0.245, smooth(1.5, 5, G.v)) : lerp(0.26, 0.25, smooth(1.5, 5, G.v))) * (1 + G.j[1] * 0.03));
const stayOf = (G, v = G.v) => clamp(lerp(0.25, 0.18, smooth(1.5, 6, v)), 0.16, beatOf(G) * 1.05);
const swingOf = (G) => clamp(2 * beatOf(G) - stayOf(G), 0.2, 0.34);
// How far the hips have driven out ahead of his spot on the field. Thrown
// out over the front foot at once and given back slowly.
const surgeAt = (G, tt) => {
  const x = clamp(tt / 0.42, 0, 1);
  return G.surge * (G.timed ? 0.3 + 0.85 * G.shove : 1) * G.clear * G.B.u * (1 - (1 - x) * (1 - x)) * (1 - smooth(0.5, 1.3, tt));
};
// Reads how hard he drives off the speed he has gained.
function effort(G, tt, dt) {
  if (!G.timed || tt <= 0 || dt <= 0) return;
  // Off the mark the speed gained so far says it soonest. Later the
  // acceleration he still has counts for more, as any sprint tapers off.
  const v = G.v * G.k, a = G.acc * G.k, early = v / Math.max(tt, 0.08);
  const now = lerp(Math.max(a, early), a / Math.max(0.5, 1 - v / 11), smooth(0.15, 0.4, tt));
  G.top = tt < 0.45 ? Math.max(G.top, now) : G.top;
  const want = hardOf(lerp(G.a0 * G.k * 0.8, Math.max(now, G.top * 0.85 * (1 - smooth(0.7, 1.4, tt))), smooth(0.04, 0.2, tt)));
  const aim = G.stalks ? Math.min(want, 0.6) : want;
  G.hard += (aim - G.hard) * damp(aim > G.hard ? 0.06 : 0.15, dt);
  G.shove += (G.hard - G.shove) * damp(0.12, dt);
}

// Gait phase of his strides (0 left touchdown, 0.5 right), or -1.
export const phaseOf = (G) => (G.strides && G.steps > 0 ? G.beat / 2 - Math.floor(G.beat / 2) : -1);

// Draws his strides toward gait phase `ph` at `beat` seconds a stride.
export function follow(G, ph, beat, dt) {
  const mine = phaseOf(G);
  if (mine < 0 || ph < 0) return;
  let e = ph - mine; e -= Math.floor(e + 0.5);
  const base = beat > 0 ? clamp(beat, 0.21, 0.31) : beatOf(G);
  const want = clamp(base * (1 - clamp(e * 3, -0.25, 0.25)), 0.19, 0.35);
  G.pace = G.pace > 0 ? G.pace + (want - G.pace) * damp(0.05, dt) : base;
}

function strideTarget(G, i, left) {
  const f = G.feet[i], u = G.B.u, sg = i ? -1 : 1, k = G.k, sp = G.v * k, tt = G.t - G.delay;
  const ux = sp > 0.05 ? G.vx / sp : Math.cos(G.h), uy = sp > 0.05 ? G.vy / sp : Math.sin(G.h);
  const acc = clamp(tt < 0.2 ? Math.max(G.acc, G.a0 * 0.75) : G.acc, 0, 12);
  // Where the hips will be when it lands; it comes down under them, or
  // a little ahead once he is moving, and leaves well behind them.
  const vl = G.v + acc * left, go = (G.v * left + 0.5 * acc * left * left) * k + surgeAt(G, tt + left) * G.go * k;
  const fore = (G.timed ? clamp((vl - 3.4) * 0.07, -0.1, 0.04) - 0.04 * G.hard : clamp((vl - 3.2) * 0.08, -0.12, 0.06)) * u * k;
  const h = G.h + clamp(G.hv * left, -0.4, 0.4), c = Math.cos(h), n = Math.sin(h);
  // Releasing sideways against a corner he keeps a wider base and the
  // foot on that side reaches out.
  const rel = G.rel * G.met, out = rel * sg > 0 ? Math.abs(rel) : 0;
  const w = (0.1 + 0.05 * Math.abs(rel) + 0.12 * out) * u * sg + rel * 0.16 * u, z = 0.04 * u;
  f.tx = G.x + (z * c - w * n) * k + ux * (go + fore); f.ty = G.y + (z * n + w * c) * k + uy * (go + fore);
  f.tyaw = h + sg * 0.06 + rel * 0.4;
}
function strideStep(G, i, dur) {
  const f = G.feet[i], u = G.B.u;
  const side = 1 - 0.3 * Math.abs(G.rel) * G.met, hard = G.hard;
  const up = (G.timed ? (G.steps ? lerp(0.27, 0.36, smooth(1.5, 5.5, G.v)) : 0.27) * lerp(0.6, 1.1, hard) : G.steps ? lerp(0.24, 0.4, smooth(1.5, 5.5, G.v)) : 0.2) * side;
  lift(f, f.x, f.y, f.yaw, 0.3, dur, up * u, 1);
  f.run = true; f.rx = f.x - G.x; f.ry = f.y - G.y; f.lead = f.back = 0;
  // How far the knee drives past where the foot lands, and how far the
  // leg that pushed carries on behind him.
  f.over = (G.timed ? lerp(0.1, 0.3, hard) * (G.steps ? lerp(1, 0.8, smooth(2.5, 5, G.v)) : 1.1) : lerp(0.18, 0.22, smooth(1.5, 5, G.v))) * u * side;
  f.trail = 0;
  if (G.timed && G.steps > 0 && G.v > 0.3) {
    const back = -((bX(G, f.x, f.y) - G.spec[PX]) * G.lx + (bZ(G, f.x, f.y) - G.spec[PZ]) * G.lz) / G.v;
    f.trail = clamp((0.49 + 0.28 * hard) * u - back + 0.04 * u, 0, 0.28 * u);
  }
  // It leaves the turf still going back under him.
  const go = Math.min(dur * (G.timed && !G.steps ? 0.3 : 0.8), (1.6 * u * G.k) / Math.max(0.1, G.v * G.k));
  f.ux = -G.vx * go; f.uy = -G.vy * go;
  strideTarget(G, i, dur);
  G.steps++; G.last = i;
}
function strideSwing(G, f, dt) {
  f.t = Math.min(1, f.t + dt / f.dur);
  const t = f.t, e = t * t * (3 - 2 * t);
  // Carried along with the body: the heel folds up behind, then the knee
  // drives through past where the foot will land and paws back under him.
  const r = 1 - t, first = G.timed && f.kick < 0.5;
  const g = first ? lerp(e, t * (1.3 - 0.3 * t), 0.6) : lerp(e, t * t * (2.2 - 1.2 * t), f.kick * (G.timed ? 0.9 : 0.6));
  const ex = f.tx - G.x, ey = f.ty - G.y, sp = G.v * G.k;
  let reach = Math.sin(Math.PI * smooth(0.1, 1, t)) * f.over;
  if (G.timed) {
    // The leg stays long behind him a moment, then the knee comes through.
    const q = clamp(t / 0.65, 0, 1), w = Math.sin(Math.PI * (q + 0.6 * q * (1 - q)));
    reach = Math.sin(Math.PI * smooth(first ? 0.2 : 0.25, 1, t)) * f.over - w * w * f.trail;
  }
  const over = sp > 0.2 ? (reach * G.k) / sp : 0;
  // Carried on from how it moved on the turf, and set down moving with it.
  const out = t * r * r, inn = t * t * r * Math.min(f.dur * 0.7, (1.6 * G.B.u * G.k) / Math.max(0.1, sp));
  f.x = G.x + lerp(f.rx, ex, g) + G.vx * (over + inn) + f.ux * out; f.y = G.y + lerp(f.ry, ey, g) + G.vy * (over + inn) + f.uy * out;
  f.yaw = f.fyaw + wrap(f.tyaw - f.fyaw) * e;
  const a = Math.sin(Math.PI * (G.timed ? t - (f.kick < 0.5 ? 0.2 : 0.1) * t * r : t + 0.3 * t * r)), arc = a * a * (1.5 - 0.5 * a);
  f.lift = f.flift * (1 - e) + f.up * arc;
  f.heel = lerp(f.fheel, f.theel, e) + arc * 0.5 * (1 - smooth(0.35, 0.9, t));
  f.toe = arc * 0.8;
  f.down = 1 - smooth(0, first ? 0.06 : 0.2, t) * (1 - smooth(0.8, 1, t));
  if (t >= 1) { f.on = f.run = false; f.lift = 0; f.toe = 0; f.heel = f.theel; f.down = 1; f.rest = 0; }
}
function stride(G, dt, t) {
  const u = G.B.u, v = G.v, A = G.feet[0], C = G.feet[1];
  const going = v > 0.3 || (G.steps > 0 && (A.on || C.on));
  if (G.steps > 0 && going) {
    const f = G.feet[G.last];
    // Early on the count follows the foot in the air, and waits for a
    // foot still pushing.
    if (f.run && G.steps <= 3) G.beat += Math.max(0, G.lands - G.beat) * Math.min(1, dt / Math.max(dt, (1 - f.t) * f.dur));
    else G.beat = Math.min(G.beat + dt / beatOf(G), G.steps <= 3 && !f.on ? G.lands + 0.5 : 1e9);
  }
  for (let i = 0; i < 2; i++) {
    const f = G.feet[i];
    if (!f.on) { f.rest += dt; continue; }
    if (!f.run) { swingFoot(G, f, dt); continue; }
    const ox = f.tx, oy = f.ty;
    strideTarget(G, i, Math.max(0, (1 - f.t) * f.dur - dt));
    const k = (1 - smooth(0.8, 0.98, f.t)) * damp(0.012, dt);
    f.tx = ox + (f.tx - ox) * k; f.ty = oy + (f.ty - oy) * k;
    strideSwing(G, f, dt);
  }
  if (t < 0) return;
  const dx = v > 0.05 ? G.lx / v : 0, dz = v > 0.05 ? G.lz / v : 1;
  if (G.steps === 0) {
    if (t < (G.timed ? 0.07 : 0.04) || v < 0.15 || G.waits || A.on || C.on) return;
    const d = (bX(G, A.x, A.y) - bX(G, C.x, C.y)) * dx + (bZ(G, A.x, A.y) - bZ(G, C.x, C.y)) * dz;
    let i = d < -0.05 ? 0 : d > 0.05 ? 1 : G.j[2] > 0 ? 0 : 1;
    // A sharp sideways release leads with the foot on that side.
    if (G.pressed && Math.abs(dx) > 0.75) i = dx > 0 ? 0 : 1;
    G.first = i; G.beat = i + 1; G.lands = i + 2;
    strideStep(G, i, G.timed ? beatOf(G) * 1.1 : beatOf(G)); G.feet[i].kick = G.timed ? 0.1 : 0.3;
    return;
  }
  const i = 1 - G.last, f = G.feet[i];
  if (!f.on && v > 0.3) {
    const back = -((bX(G, f.x, f.y) - G.spec[PX]) * dx + (bZ(G, f.x, f.y) - G.spec[PZ]) * dz);
    const beat = beatOf(G), left = (G.lands + 1 - G.beat) * beat;
    if (G.steps <= 3) {
      // Each of the first pushes carries on until the hips are well past
      // the foot.
      const o = G.feet[G.last], wait = o.on ? (1 - o.t) * o.dur : 0;
      if (G.timed) {
        const far = lerp(0.4, 0.62, G.hard) * u;
        const spent = back > far + 0.04 * u || (!o.on && (o.rest > 0.02 || (G.steps > 1 && f.rest > 0.26))) || (o.on && o.t > (G.steps === 1 ? 0.62 : 0.72) && back > far * (G.steps === 1 ? 0.72 : 0.9));
        if (spent || (G.steps > 1 && left <= swingOf(G) && back > far * 0.75)) {
          G.lands++;
          strideStep(G, i, clamp(left, wait + beat * 0.92, wait + beat));
        }
      } else {
        const spent = back > 0.66 * u || (!o.on && (f.rest > (G.steps === 1 ? 0 : 0.26) || o.rest > 0.08)) || (G.steps === 1 && o.on && o.t > 0.85 && back > 0.4 * u);
        if (spent || (G.steps > 1 && left <= swingOf(G))) {
          G.lands++;
          strideStep(G, i, clamp(left, wait + beat * 0.9, wait + beat * 1.05));
        }
      }
    } else if (left <= swingOf(G) || back > 0.7 * u) {
      G.lands++;
      strideStep(G, i, clamp(left, 0.16, 0.4));
    }
  }
  for (let j = 0; j < 2; j++) {
    const q = G.feet[j];
    if (q.on) continue;
    const ex = bX(G, q.x, q.y) - G.spec[PX], ez = bZ(G, q.x, q.y) - G.spec[PZ], l = Math.hypot(ex, ez), most = 0.82 * u;
    if (l > most) { const r = (1 - most / l) * G.k, c = Math.cos(G.h), n = Math.sin(G.h); q.x -= (ez * c - ex * n) * r; q.y -= (ez * n + ex * c) * r; }
    const want = clamp(0.28 - ez * 1.5 / u, 0.15, 1.15);
    q.heel += (want - q.heel) * damp(0.04, dt);
    q.knee += (0.04 - q.knee) * damp(0.12, dt);
  }
}

function gait(G, dt) {
  const M = G.M, u = G.B.u, v = G.v, t = G.t - G.delay;
  if (G.strides) { stride(G, dt, t); return; }
  const A = G.feet[0], C = G.feet[1];
  for (let i = 0; i < 2; i++) {
    const f = G.feet[i];
    if (f.on) {
      const ox = f.tx, oy = f.ty;
      stepTarget(G, i, (1 - f.t) * f.dur);
      // Settle on the spot before landing.
      const k = (1 - smooth(0.6, 0.95, f.t)) * damp(0.03, dt);
      f.tx = ox + (f.tx - ox) * k; f.ty = oy + (f.ty - oy) * k;
      swingFoot(G, f, dt);
    } else f.rest += dt;
  }
  if (t < 0) return;
  const dx = v > 0.05 ? G.lx / v : 0, dz = v > 0.05 ? G.lz / v : 1;
  if (G.jab1 > 0 && G.t < G.jab1 - 0.04) { jab(G); return; }
  if (G.jabbed) {
    // Out of the jab he pushes off that foot and the other leads.
    G.jabbed = 0; G.steps = 0; G.last = -1; G.want = G.jabS > 0 ? 1 : 0; G.flow = -G.jabS;
  }
  if (G.steps === 0) {
    if (t < M.first || G.waits) return;
    if (v < 0.12 && t < 0.3) return;
    if (v < 0.12 && G.mode !== "set" && G.mode !== "fire") return;
    let i;
    const ax = bX(G, A.x, A.y), az = bZ(G, A.x, A.y), cx = bX(G, C.x, C.y), cz = bZ(G, C.x, C.y);
    const d = (ax - cx) * dx + (az - cz) * dz; // left foot ahead along travel
    if (G.mode === "set" && dz < 0.2) {
      // Kick-slide: the outside foot goes first going back, the near foot
      // going across.
      if (Math.abs(dx) > 0.6) i = dx > 0 ? 0 : 1;
      else if (G.edge) i = G.inside > 0 ? 1 : 0;
      else i = d > 0 ? 0 : 1;
    } else if (G.flow && G.way !== "climb") i = G.flow > 0 ? 0 : 1;
    else if (G.job === "hinge" && G.play) i = G.play > 0 ? 0 : 1;
    // Crossing in front of the quarterback, the near foot opens first.
    else if ((G.laid || G.slips) && G.jab1 < 0 && Math.abs(dx) > 0.55) i = dx > 0 ? 0 : 1;
    else if (G.mode === "fire" && G.timed && Math.abs(dx) > 0.2) i = dx > 0 ? 0 : 1;
    else if (Math.abs(dx) > 0.7 && M.arms !== "pump") i = dx > 0 ? 0 : 1;
    else if (dz < -0.3) i = d > 0.05 ? 0 : d < -0.05 ? 1 : G.j[2] > 0 ? 0 : 1;
    else if (G.want >= 0 && Math.abs(d) < 0.25 * u) i = G.want;
    else i = d < -0.05 ? 0 : d > 0.05 ? 1 : Math.abs(dx) > 0.25 ? (dx > 0 ? 0 : 1) : G.j[2] > 0 ? 0 : 1;
    G.first = i; startStep(G, i, true);
    return;
  }
  const runs = M.arms === "pump" || G.way === "pull" || G.way === "climb";
  const flying = runs ? v > 2.5 && dz > 0.6 : v > 2.2;
  let best = -1, be = 1;
  for (let i = 0; i < 2; i++) {
    const f = G.feet[i], o = G.feet[1 - i];
    if (f.on) continue;
    homeOf(G, i, hm);
    const ex = bX(G, f.x, f.y) - hm[0], ez = bZ(G, f.x, f.y) - hm[1], far = Math.hypot(ex, ez);
    // A leg near the end of its reach comes up whatever the other does.
    const spent = o.on && o.t > 0.4 && Math.hypot(bX(G, f.x, f.y) - G.spec[PX], bZ(G, f.x, f.y) - G.spec[PZ]) > 0.62 * u;
    if (o.on && !spent && !(flying && o.t > 0.75)) continue;
    if (spent) { best = i; break; }
    const behind = -(ex * dx + ez * dz);
    // Short quick steps off the ball, longer as he gathers speed.
    const reach = (runs ? Math.max(M.stride, 0.3) : M.stride) * u * (G.loads ? 0.75 : G.job === "drive" || G.way === "down" ? 0.85 : 1) * (runs ? lerp(0.55, 1.15, smooth(0.5, 5, v)) : lerp(0.8, G.mode === "set" ? 1.5 : 1.3, smooth(0.5, 3.5, v)));
    let e = Math.max(behind / reach, far / (reach * 1.5 + 0.06 * u), Math.abs(wrap(G.h + (i ? -1 : 1) * M.toe - f.yaw)) / 0.75);
    // Keep alternating.
    if (i === G.last) e *= 0.55; else if (v > 0.4 && f.rest > 0.04) e += 0.25;
    // Kick and replace: the front foot follows each kick at once.
    if (G.mode === "set" && G.edge && G.last >= 0 && i !== G.last && (i ? -1 : 1) === (G.S.lead || 1) && v > 0.5 && !o.on) e += 0.6;
    // Off the ball on a planned run the second step follows the first.
    if (G.job && G.steps < 3 && i !== G.last && !o.on && v > 0.3) e += 0.5;
    if (f.rest < 0.03) e *= 0.5;
    if (e > be) { be = e; best = i; }
  }
  if (best >= 0) startStep(G, best, false);
  for (let i = 0; i < 2; i++) {
    const f = G.feet[i];
    if (f.on) continue;
    const ex = bX(G, f.x, f.y) - G.spec[PX], ez = bZ(G, f.x, f.y) - G.spec[PZ], l = Math.hypot(ex, ez), most = 0.72 * u;
    if (l > most) { const q = (1 - most / l) * G.k, c = Math.cos(G.h), n = Math.sin(G.h); f.x -= (ez * c - ex * n) * q; f.y -= (ez * n + ex * c) * q; }
  }
  // A planted foot rolls up onto its toes as the body passes over it.
  for (let i = 0; i < 2; i++) {
    const f = G.feet[i];
    if (f.on) continue;
    homeOf(G, i, hm);
    const back = hm[1] - bZ(G, f.x, f.y);
    const want = Math.max(M.heel, clamp(M.heel + back * (runs ? 1.6 : 1.0) / u, 0, 0.95));
    f.heel += (want - f.heel) * damp(0.05, dt);
    f.knee += (M.knee - f.knee) * damp(0.12, dt);
  }
}

// A counter's jab: one foot steps out the wrong way, further than the
// body goes, and stays planted there until he pushes back off it.
function jab(G) {
  if (G.jabbed || G.t < G.jab0) return;
  const u = G.B.u, k = G.k, l = Math.hypot(G.jabX, G.jabY) || 1, ux = G.jabX / l, uy = G.jabY / l;
  const c = Math.cos(G.h0), n = Math.sin(G.h0);
  G.jabS = -ux * n + uy * c >= 0 ? 1 : -1; G.jabbed = 1;
  const i = G.jabS > 0 ? 0 : 1, f = G.feet[i], far = Math.max(l, 0.3 * u * k);
  const dur = clamp((G.jab1 - G.jab0) * 0.4, 0.14, 0.24);
  f.lead = f.back = 0;
  lift(f, f.x + ux * far, f.y + uy * far, G.h + G.jabS * 0.35, 0.1, dur, 0.06 * u, 0);
  G.steps = 1; G.last = G.first = i;
}

const spare = newSpec();
function setArm(s, i, x, y, z, ex, ey, ez, A) {
  const o = A0 + i * AN, sg = i ? -1 : 1;
  s[o + HX] = x * sg * A; s[o + HX + 1] = y * A; s[o + HX + 2] = z * A;
  s[o + EX] = ex * sg; s[o + EX + 1] = ey; s[o + EX + 2] = ez;
  s[o + DX] = 0; s[o + DX + 1] = -0.3; s[o + DX + 2] = 1; s[o + NX] = -sg; s[o + NX + 1] = 0; s[o + NX + 2] = 0;
  s[o + GRIP] = 0; s[o + CURL] = 0.7; s[o + PIN] = 0;
}
function guardArm(s, i, x, y, z, A, clear) {
  const o = A0 + i * AN, sg = i ? -1 : 1;
  setArm(s, i, x + clear, y, z, 0.4, -1, -0.4, A);
  // Fingers up and palms out to meet a man; lower hands follow the forearm.
  const low = smooth(-0.25, -0.5, y);
  s[o + DX] = -0.2 * sg; s[o + DX + 1] = lerp(0.85, 0.5, low); s[o + DX + 2] = lerp(0.55, 0.85, low);
  s[o + NX] = -0.45 * sg; s[o + NX + 1] = -0.35; s[o + NX + 2] = 0.85;
  s[o + GRIP] = 0.9; s[o + CURL] = 0.25;
}
function pumpArm(s, i, p, amp, A, clear) {
  // p: +1 hand driven forward and up, -1 elbow driven back.
  const q = p * amp;
  const y = q > 0 ? lerp(-0.7, -0.25, q) : lerp(-0.7, -0.7, -q);
  const z = q > 0 ? lerp(0.12, 0.64, q) : lerp(0.12, -0.4, -q);
  const x = (q > 0 ? lerp(0.1, -0.08, q) : lerp(0.1, 0.18, -q)) + clear;
  setArm(s, i, x, y, z, 0.35, lerp(-1, 0.3, clamp(-q, 0, 1)), -1, A);
  s[A0 + i * AN + CURL] = 0.8;
}
// The long swing of a sprinter's start: front hand to the chin, rear hand
// well behind the hip.
function driveArm(s, i, p, amp, A, clear) {
  const q = p * amp, f = Math.max(0, q), b = Math.max(0, -q);
  const y = -0.66 + 0.66 * f * f * (1.8 - 0.8 * f) + 0.16 * b * b;
  const z = 0.04 + 0.7 * f - 0.84 * b;
  const x = 0.12 - 0.26 * f + 0.08 * b + clear;
  setArm(s, i, x, y, z, 0.3, lerp(-0.8, 0.2, b), -1, A);
  s[A0 + i * AN + CURL] = 0.45;
}

// Which way a run blocker is headed. A pull or a climb is one the play
// names; a zone track is read off his first steps.
function wayOf(G, tt) {
  if (G.way || G.job || G.v < 0.5 || tt > 0.5) return;
  const c = Math.cos(G.h0), n = Math.sin(G.h0), sp = G.v * G.k;
  const l = (-G.vx * n + G.vy * c) / sp, f = (G.vx * c + G.vy * n) / sp, side = l > 0 ? 1 : -1;
  if (G.kind === "pull") { if (Math.abs(l) > 0.3) { G.way = "pull"; G.flow = side; } return; }
  if (G.kind === "climb") { G.way = "climb"; G.flow = Math.abs(l) > 0.25 ? side : 0; return; }
  if (!G.timed) return;
  if (Math.abs(l) > 0.5 && f > -0.3) { G.way = "zone"; G.flow = side; }
}

// How far the left foot is ahead of the right.
export const sepOf = (G) => bZ(G, G.feet[0].x, G.feet[0].y) - bZ(G, G.feet[1].x, G.feet[1].y);

// Where foot f is headed: a swinging foot counts as most of the way there.
const aheadZ = (G, f) => (f.on ? lerp(bZ(G, f.x, f.y), bZ(G, f.tx, f.ty), 0.75) : bZ(G, f.x, f.y));

// One step of the get-off. (x, y): where he is; (vx, vy): how he moves;
// face: the way the game turns him; t: seconds since the snap.
export function drive(G, x, y, vx, vy, face, t, dt) {
  const B = G.B, u = B.u, M = G.M, s = G.spec, to = G.to, from = G.from, A = B.reach;
  G.t = t; G.x = x; G.y = y;
  const v0 = G.v, kv = dt > 0 ? damp(0.02, dt) : 1;
  G.vx += (vx - G.vx) * kv; G.vy += (vy - G.vy) * kv;
  G.v = Math.hypot(G.vx, G.vy) / G.k;
  if (dt > 0) G.acc += (clamp((G.v - v0) / dt, -10, 10) - G.acc) * damp(0.06, dt);
  // Holding the stance until he moves.
  if (G.waitsTo >= 0) {
    if (G.v > 0.15 || t >= G.waitsTo) { G.waitsTo = -1; G.delay = Math.max(G.delay, Math.min(t, t - dt)); }
    else G.delay = t + 1e-3;
  } else if (G.timed && t < G.delay && G.v > 0.4 && !G.snap) G.delay = t;
  const tt = Math.max(0, t - G.delay), late = G.timed ? G.delay : 0, tr = t - late;
  if (G.mode === "fire" && (G.timed || G.kind)) wayOf(G, tt);
  const kq = dt > 0 ? damp(0.08, dt) : 1;
  G.open += ((G.way && (G.waitsTo < 0 || !G.job) ? 1 : 0) - G.open) * kq;
  if (G.jab1 > 0) {
    const q = (t - G.jab0) / (G.jab1 - G.jab0);
    G.jabW += ((q > 0 && q < 1 ? smooth(0, 0.25, q) * (1 - smooth(0.4, 0.8, q)) : 0) - G.jabW) * (dt > 0 ? damp(0.05, dt) : 1);
  }
  // How far across the line he is going.
  const c0 = Math.cos(G.h0), n0 = Math.sin(G.h0), sp0 = G.v * G.k;
  const cross = sp0 > 0.2 ? (-G.vx * n0 + G.vy * c0) / sp0 : 0;
  G.across += (Math.abs(cross) * smooth(0.3, 1.2, G.v) - G.across) * kq;
  G.met += (G.metTo - G.met) * (dt > 0 ? damp(0.1, dt) : 1);
  // With a man in his way the hips stay back over his spot.
  if (G.strides) { G.clear += (smooth(1.2, 2.6, G.room) - G.clear) * (dt > 0 ? damp(0.08, dt) : 1); effort(G, tt, dt); }
  if (G.pressed) {
    // The move his path makes is small; the body shows it plainly and
    // gives it back before he is handed on.
    const seen = clamp(cross * 4, -1, 1), meant = G.relTo ? clamp(G.relTo + seen * 0.3, -1, 1) : seen;
    G.rel += (meant * smooth(0.1, 0.7, G.v) * (1 - smooth(0.4, 0.85, tt)) - G.rel) * kq;
  }

  // Turning. Blockers keep their chest to the line early on.
  let goal = face, turn = M.turn;
  if (G.mode === "set" || G.mode === "fire") {
    const lim = lerp(0.35, 1.3, smooth(0.1, 0.6, tr));
    // Past half a turn he stays on the side he was turning to.
    const r = wrap(face - G.h0);
    G.turned += wrap(r - G.turned);
    goal = G.h0 + clamp(Math.abs(G.turned) > Math.PI ? G.turned : r, -lim, lim);
    if (G.mode === "set" && G.edge) goal += -G.inside * 0.18 * smooth(0, 0.25, tt) * (1 - smooth(0.4, 0.8, tr));
    if (G.way === "pull" && G.job) {
      // Hips open a quarter turn the way he pulls.
      const along = sp0 > 0.5 ? clamp(wrap(Math.atan2(G.vy, G.vx) - G.h0) * G.flow, 1.2, 1.75) : 1.5;
      goal = G.h0 + G.flow * along; turn = 8;
    } else if (G.way === "pull") {
      // Hips open a quarter turn the way he pulls.
      const along = sp0 > 0.3 ? clamp(wrap(Math.atan2(G.vy, G.vx) - G.h0) * G.flow, 0.9, 1.9) : 1.5;
      goal = G.h0 + G.flow * along; turn = 9;
    } else if (G.way === "zone" && G.job) {
      const own = wrap(goal - G.h0) * G.flow;
      goal = G.h0 + G.flow * Math.max(own, lerp(0.5, 0.85, G.wide) * G.open * (1 - 0.4 * G.strike));
    } else if (G.way === "down") {
      // Turned in on the man inside him.
      const own = wrap(goal - G.h0) * G.flow;
      goal = G.h0 + G.flow * Math.max(own, 0.5 * G.open);
    } else if (G.way === "zone") {
      // Partway toward the play side.
      const own = wrap(goal - G.h0) * G.flow;
      goal = G.h0 + G.flow * Math.max(own, (0.35 + 0.45 * G.across) * G.open * (1 - 0.4 * G.strike));
    } else if (G.way === "climb" && sp0 > 0.5) goal = G.h0 + clamp(wrap(Math.atan2(G.vy, G.vx) - G.h0), -1.2, 1.2);
    // Handed on, he comes round to the way he will be shown.
    if (G.job && G.way) {
      const meet = Math.max(G.led ? (G.way === "pull" ? 0.3 : 0.6) : 0, G.gone * (G.led || G.way !== "pull" ? 1 : 0.5));
      if (meet > 0) goal += wrap(face - goal) * meet;
    }
  } else if (G.jab1 > 0 && t < G.jab1) {
    goal = G.h0 + G.jabS * 0.45 * G.jabW; turn = 8;
  } else if (G.loads && G.laid && sp0 > 0.3) {
    // A back crossing over opens his hips the way he goes.
    const r = wrap(face - G.h0), way = clamp(wrap(Math.atan2(G.vy, G.vx) - G.h0), -1.3, 1.3);
    goal = G.h0 + lerp(r, way, 0.6 * smooth(0.3, 1.5, G.v) * (1 - smooth(0.3, 0.7, tt)) * (1 - G.gone));
  } else if (G.slips && sp0 > 0.3) {
    // Slipping out on a screen he opens the way he goes at once.
    const r = wrap(face - G.h0), way = clamp(wrap(Math.atan2(G.vy, G.vx) - G.h0), -2.2, 2.2);
    goal = G.h0 + r + wrap(way - r) * 0.7 * smooth(0.3, 1.5, G.v) * (1 - G.gone);
  } else if (G.strides && G.pressed) {
    // Against a corner the chest stays squarer while the feet go across.
    const r = wrap(face - G.h0);
    goal = G.h0 + r * lerp(1, 0.5, G.met * (1 - smooth(0.3, 0.7, tt))) + G.rel * 0.12 * G.met;
  }
  const err = wrap(goal - G.h), want = clamp(err * 9, -turn, turn) * smooth(0, 0.08, tt + 0.02);
  G.hv += (want - G.hv) * damp(0.04, dt);
  G.h += G.hv * dt;
  const c = Math.cos(G.h), n = Math.sin(G.h);
  G.lx = (-G.vx * n + G.vy * c) / G.k; G.lz = (G.vx * c + G.vy * n) / G.k;
  const v = G.v, dx = v > 0.05 ? G.lx / v : 0, dz = v > 0.05 ? G.lz / v : 0;
  G.go += ((v > 0.08 ? 1 : 0) - G.go) * damp(G.strides && G.timed && v > 0.08 ? 0.025 : 0.05, dt);
  // Hands go out to meet a man and come back without a jolt.
  G.strike = clamp(spring(G.hit, G.strikeTo, G.strikeTo > G.strike ? 0.06 : 0.12, dt), 0, 1);

  gait(G, dt);

  // ---- Trunk.
  const fwd = smooth(-0.2, 0.7, dz), back = smooth(0.1, 0.8, -dz), run = smooth(1, 5, v);
  let hip = M.hip + G.j[3] * 0.02, lean = M.lean + G.j[4] * 0.06, z = M.z;
  const runs = G.way === "pull" || G.way === "climb";
  if (G.mode === "set") {
    // Sit back into the kick, chest over the knees.
    lean += G.j[4] * 0.06 - 0.04 * back; z -= 0.03 * back;
    if (!G.big) { hip += 0.02; lean -= 0.05; }
    else if (!G.edge) { hip += 0.01; lean += 0.04; }
    else { hip += 0.05; lean += 0.02; }
  } else if (G.mode === "fire") {
    // Low off the ball, coming up toward the strike.
    lean += 0.14 * (1 - smooth(0.1, 0.45, tt)) - 0.06 * G.strike;
    // Giving ground on a run he still keeps his pads over his toes.
    lean -= 0.1 * back; hip += 0.03 * back; z += 0.04 * fwd;
    if (runs) { hip = lerp(hip, G.job ? 0.97 : 1.0, G.open * (1 - G.strike)); lean = lerp(lean, G.job ? 0.62 : 0.52, G.open * (1 - G.strike)); z = lerp(z, 0.04, G.open); }
    else if (G.way === "zone") lean -= 0.06 * G.open;
    if (G.way === "down") lean += 0.05 * G.open;
    else if (G.job === "hinge") { lean -= 0.1; hip += 0.03; }
  } else if (G.mode === "rush") {
    hip += 0.05 * run; lean -= 0.12 * smooth(0.3, 0.8, tr); z += 0.04 * run;
    if (!G.big) { hip += 0.04; lean -= 0.12; }
    lean = lerp(0.6, lean, 0.4 + 0.6 * fwd * G.go); hip = lerp(0.9, hip, 0.5 + 0.5 * G.go);
  } else if (G.strides) {
    // The chest drops in over the first steps and is deepest half a second in.
    const deep = (G.timed ? lerp(0.42, 0.76, G.hard) + lerp(-0.08, 0.04, smooth(0.05, 0.35, tt)) : lerp(0.56, 0.72, smooth(0.05, 0.4, tt))) - 0.1 * smooth(0.6, 1.2, tt) + G.j[4] * 0.05;
    hip = 1.07 + 0.03 * run + G.j[3] * 0.015; z = 0.04;
    lean = lerp(Math.max(from[LEAN], 0.36), deep, fwd * G.go);
    // Contested, he stays down and sinks a little into the move.
    if (G.pressed) { lean -= 0.05 * Math.abs(G.rel) * G.met; hip -= (0.03 + 0.02 * Math.abs(G.rel)) * G.met; }
  } else if (G.loads) {
    // Downhill to the handoff: a patient start, pads over the toes.
    hip = 1.04 + 0.03 * run + G.j[3] * 0.015; z = 0.04;
    lean = lerp(Math.max(from[LEAN], 0.4), 0.56 + G.j[4] * 0.05, G.go * (0.4 + 0.6 * fwd));
    hip -= 0.03 * G.jabW;
  } else if (G.slips) {
    hip = 1.03 + 0.03 * run + G.j[3] * 0.015; z = 0.03;
    lean = lerp(0.42, 0.54 + G.j[4] * 0.05, fwd * G.go);
  } else if (G.leads) {
    hip = 1.0 + 0.03 * run + G.j[3] * 0.015; z = 0.04;
    lean = lerp(0.5, 0.68 + G.j[4] * 0.05, fwd * G.go);
  } else if (G.mode === "burst") {
    hip += 0.03 * run; lean -= 0.08 * smooth(0.35, 0.8, tr);
    lean = lerp(0.5, lean, fwd * G.go);
  } else {
    lean += 0.15 * fwd * run - 0.06 * back; z += 0.08 * fwd * run;
    if (G.S.role === "press") lean += 0.04 + 0.2 * G.strike;
    else if (G.S.kind === "lb") { hip -= 0.03; lean += 0.06; }
  }
  // Meeting a man: hips drop and roll through.
  hip -= 0.02 * G.strike; lean += (G.mode === "set" ? 0.12 : 0.04) * G.strike;

  const L = G.feet[0], R = G.feet[1];
  // Stride phase from the feet: +1 with the left foot ahead. The arms
  // drive ahead of the legs, toward where each step will land.
  let sep = clamp((aheadZ(G, L) - aheadZ(G, R)) / (0.45 * u), -1, 1);
  if (G.strides && G.last >= 0) {
    // Arms swing through in step with the footfalls, a little ahead, and
    // hold the split at each end.
    sep = clamp(Math.cos(Math.PI * (G.beat + (G.timed ? lerp(0.28, 0.1, G.gone) : 0.15))) * 1.45, -1, 1);
    // Off the mark the arms go straight into the first split.
    if (G.timed && G.steps === 1) sep = (G.last ? -1 : 1) * smooth(0, 0.45, G.feet[G.last].t);
  } else if ((M.arms === "pump" || runs) && G.last >= 0 && v > 0.6) {
    // Between steps the arms already turn over for the next one.
    const f = G.feet[G.last], sg = G.last ? -1 : 1, go = smooth(0.3, 0.8, dz);
    const ph = f.on ? (G.steps > 1 ? lerp(-1, 1, smooth(0, 0.8, f.t)) : smooth(0, 0.8, f.t)) : lerp(1, 0.4, smooth(0.02, 0.18, f.rest));
    sep = lerp(sep, sg * ph, go);
  }
  if (G.timed && G.strides && G.last < 0) sep = 0;
  G.swing += (sep - G.swing) * (dt > 0 ? damp(G.strides ? 0.022 : 0.045, dt) : 1);
  const sw = G.swing, pump = M.arms === "pump" || runs ? 1 : 0;
  const bob = (L.on ? Math.sin(Math.PI * L.t) : 0) + (R.on ? Math.sin(Math.PI * R.t) : 0);

  // The surge off the ball.
  const surge = G.strides ? surgeAt(G, tt) * G.go : M.push * u * Math.sin(Math.PI * clamp(tt / 0.6, 0, 1)) * G.go;
  let sx = dx * surge * (G.strides ? 1 : 0.6), sz = dz * surge;
  if (G.strides && G.pressed) sx += G.rel * 0.16 * u * G.met;
  if (G.jab1 > 0 && t < G.jab1) { sx = G.jabS * 0.1 * u * G.jabW; sz = 0.03 * u * G.jabW; }
  if (G.mode === "fire") { sz = Math.max(sz, 0) + surge * 0.5 * (1 - fwd); sx *= 0.8; }
  const kp = dt > 0 ? damp(0.05, dt) : 1;
  const ks = G.strides && dt > 0 ? damp(0.02, dt) : kp;
  G.px += (sx - G.px) * ks; G.pz += (sz - G.pz) * ks;

  to[PX] = G.px + (L.on ? -1 : R.on ? 1 : 0) * 0.012 * u * Math.min(1, bob);
  to[PY] = (hip + (G.strides ? 0.015 : pump ? 0.025 : 0.012) * Math.min(1, bob)) * u;
  to[PZ] = z * u + G.pz;
  to[YAW] = 0;
  G.twist += (G.twistTo - G.twist) * kp;
  to[TWIST] = -sw * (pump ? 0.2 : 0.06) + clamp(err, -1, 1) * 0.35 + G.twist;
  // On a zone track the chest stays a little squarer than the hips.
  if (G.way === "zone") to[TWIST] -= G.flow * 0.2 * G.open;
  if (G.jabW > 0) to[TWIST] += G.jabS * 0.2 * G.jabW;
  to[LEAN] = lean;
  to[ARCH] = G.mode === "set" ? 0.02 : 0.05;
  to[SIDE] = clamp(G.lx * 0.05, -0.14, 0.14) + clamp(-G.hv * 0.02, -0.1, 0.1) * run;
  if (G.jabW > 0) to[SIDE] += G.jabS * 0.12 * G.jabW;
  if (G.strides) {
    to[ARCH] = G.timed ? -0.03 : 0.0; to[TWIST] = -sw * 0.3 + clamp(err, -1, 1) * 0.35 + G.twist;
    if (G.pressed) { to[SIDE] += G.rel * 0.22 * G.met; to[TWIST] += G.rel * 0.18 * G.met; }
  }
  to[ROLL] = (L.on ? 0.04 : R.on ? -0.04 : 0) * Math.min(1, bob);
  G.look += (G.lookTo - G.look) * (dt > 0 ? damp(0.08, dt) : 1);
  to[LOOK] = clamp(G.look + clamp(err, -1, 1) * 0.4 - to[TWIST] * 0.7, -1.1, 1.1);
  to[NOD] = 0.1 + lean * (G.strides ? (G.timed ? 0.55 : 0.4) : 0.25);
  to[TILT] = 0;
  to[SHRUG] = 0.04 + 0.04 * G.strike; to[REACH] = 0.08 + 0.14 * G.strike + (M.arms === "up" ? 0.06 : 0);
  to[SINK] = 0; to[DROP] = 0;

  // ---- Arms.
  const clear = 0.04 + 0.08 * B.girth;
  if (runs) G.pumps += (G.open * (1 - smooth(0.3, 0.7, G.strike)) - G.pumps) * (dt > 0 ? damp(0.06, dt) : 1);
  for (let i = 0; i < 2; i++) {
    const p = i ? sw : -sw, o = A0 + i * AN, jit2 = G.j[5 + i] * 0.04;
    if (M.arms === "up") {
      const low = G.mode === "fire";
      const hy = (low ? -0.4 : -0.24) + jit2 + 0.05 * G.strike, hz = (low ? 0.6 : 0.64) + 0.22 * G.strike + p * 0.04;
      guardArm(to, i, -0.08 + (low ? 0.04 : 0), hy, hz, A, clear * 0.6);
      if (G.pumps > 0.01) {
        // Pulling, the play-side elbow throws back to open him up.
        const throws = G.way === "pull" && (i ? -1 : 1) === G.flow ? 1 - smooth(0.15, 0.4, tt) : 0;
        pumpArm(spare, i, lerp(clamp(p, -1, 1), -1, throws), 0.85, A, clear);
        for (let j = HX; j < DX; j++) to[o + j] = lerp(to[o + j], spare[o + j], G.pumps);
        to[o + GRIP] *= 1 - G.pumps; to[o + CURL] = lerp(to[o + CURL], spare[o + CURL], G.pumps);
      }
    } else if (G.strides) {
      driveArm(to, i, clamp(p, -1, 1), lerp(0.7, 1, G.go) * (G.timed ? lerp(0.6, 1.08, G.hard) : 0.9) * (1 - 0.2 * G.met), A, clear);
      // Handed on, the long swing settles into an ordinary one.
      if (G.gone > 0) {
        pumpArm(spare, i, clamp(p, -1, 1), 0.8, A, clear);
        for (let j = HX; j < DX; j++) to[o + j] = lerp(to[o + j], spare[o + j], G.gone);
      }
    } else if (M.arms === "pump") {
      pumpArm(to, i, clamp(p * 1.15, -1, 1), lerp(0.6, 1, G.go) * (G.loads || G.slips ? 0.8 : 1) * (G.jab1 > 0 ? smooth(G.jab1 - 0.1, G.jab1 + 0.2, t) * 0.6 + 0.4 : 1), A, clear);
      const hit = G.mode === "rush" ? G.strike : 0;
      if (G.mode === "rush") {
        const sg = i ? -1 : 1;
        to[o] = lerp(to[o], (-0.08 + clear) * sg * A, hit); to[o + 1] = lerp(to[o + 1], -0.24 * A, hit); to[o + 2] = lerp(to[o + 2], 0.82 * A, hit);
        to[o + EX] = lerp(to[o + EX], 0.35 * sg, hit); to[o + EX + 1] = lerp(to[o + EX + 1], -1, hit); to[o + EX + 2] = lerp(to[o + EX + 2], -0.35, hit);
        to[o + DX] = -0.2 * sg; to[o + DX + 1] = 0.7; to[o + DX + 2] = 0.7; to[o + NX] = -0.45 * sg; to[o + NX + 1] = -0.35; to[o + NX + 2] = 0.85;
        to[o + GRIP] = 0.9 * hit; to[o + CURL] = lerp(0.8, 0.25, hit);
      }
    } else if (G.S.role === "press") {
      // Hands come up before the waist; the near one reaches for him.
      const near = G.side ? ((i ? -1 : 1) === G.side ? 1 : 0.25) : 1, hit = G.strike * near;
      guardArm(to, i, -0.02, -0.56 + jit2 + 0.3 * hit, 0.5 + 0.36 * hit, A, clear * 0.5);
    } else {
      pumpArm(to, i, p, 0.5, A, clear);
      to[o + 1] += 0.06 * A; to[o + 2] += 0.1 * A;
    }
  }

  // ---- Out of the stance.
  const since = G.switched ? t - G.t0 : tt;
  // The center stays down over the ball until it is gone.
  const lag = G.snap > 0 && !G.switched ? G.snap * 0.6 : 0;
  // Out of a hand on the turf a runner comes up more gradually.
  const rise = M.rise * (1 + G.j[7] * 0.1) * (G.S.low ? (G.mode === "burst" ? 1.4 : 1) : 0.85);
  const e = G.strides ? smooth(0, G.timed ? 0.18 : 0.2, since) : burstOut((since - lag) / (G.switched ? 0.3 : rise));
  const eh = G.switched ? smooth(0, 0.3, since) : G.strides ? smooth(0.0, G.timed ? 0.18 : 0.22, since) : burstOut((since - 0.01) / (M.hands + (G.S.low ? 0.06 : 0)));
  const el = smooth(0, 0.3, since);
  for (let i = 0; i < F0; i++) s[i] = from[i] + (to[i] - from[i]) * e;
  let rd = 0, scan = 0;
  if (G.checks && !G.switched) {
    // Held after the snap, a back comes partway up out of his stance with
    // his hands ready and looks across the rush.
    const at = 0.12 + (G.j[2] + 1) * 0.06;
    if (G.waitsTo >= 0) G.read = smooth(at, at + 0.4, t);
    rd = G.read;
    if (rd > 0) {
      const q = rd * (1 - e), way = G.inside || 1, ph = Math.max(0, t - at);
      scan = way * (0.45 * smooth(0.05, 0.35, ph) - 0.8 * smooth(0.4, 0.8, ph)) * q;
      s[PY] += (0.025 - 0.012 * Math.sin(ph * 11)) * u * q;
      s[PX] += way * 0.035 * u * Math.sin(ph * 5) * q; s[PZ] += 0.06 * u * q;
      s[LEAN] += (0.5 + G.j[4] * 0.05 - from[LEAN]) * 0.7 * q;
      s[TWIST] += scan * 0.3; s[REACH] += 0.06 * q;
    }
  } else if (G.loads && !G.switched) {
    // Waiting to go downhill he rocks onto his toes and his hands come
    // off his knees, eyes on the front.
    if (G.waitsTo >= 0) G.read = smooth(0.1, 0.55, t);
    rd = G.read;
    if (rd > 0) {
      const q = rd * (1 - e);
      s[PY] -= 0.015 * u * q; s[PZ] += 0.07 * u * q;
      s[LEAN] += (Math.max(from[LEAN], 0.52) + 0.04 - from[LEAN]) * q;
    }
  }
  if (G.strides) { const es = smooth(0, 0.12, since); s[PX] = lerp(from[PX], to[PX], es); s[PZ] = lerp(from[PZ], to[PZ], es); }
  s[LOOK] = lerp(from[LOOK], to[LOOK], el) + scan; s[NOD] = lerp(from[NOD], to[NOD], el);
  s[SINK] = 0;
  for (let i = 0; i < 2; i++) {
    const o = A0 + i * AN;
    let k = eh;
    const rides = G.snap > 0 && !G.switched && (i === 1 || G.both);
    if (rides) k = smooth(G.snap * 0.8, G.snap + 0.24, t);
    for (let j = 0; j < 14; j++) s[o + j] = from[o + j] + (to[o + j] - from[o + j]) * k;
    // A hand that had no set turn takes the new one at once.
    if (from[o + GRIP] < 0.05) for (let j = DX; j < GRIP; j++) s[o + j] = to[o + j];
    else if (to[o + GRIP] < 0.05) for (let j = DX; j < GRIP; j++) s[o + j] = from[o + j];
    if (rd > 0 && G.loads) {
      pumpArm(spare, i, i ? -0.3 : 0.3, 0.8, A, clear);
      const q = rd * 0.7 * (1 - k);
      for (let j = HX; j < DX; j++) s[o + j] = lerp(s[o + j], spare[o + j], q);
      s[o + GRIP] *= 1 - q; s[o + CURL] = lerp(s[o + CURL], 0.7, q);
    } else if (rd > 0) {
      guardArm(spare, i, 0.02, -0.52 + G.j[5 + i] * 0.04, 0.5, A, clear * 0.6);
      const q = rd * (1 - k);
      for (let j = HX; j < DX; j++) s[o + j] = lerp(s[o + j], spare[o + j], q);
      for (let j = DX; j < GRIP; j++) s[o + j] = from[o + GRIP] < 0.05 ? spare[o + j] : lerp(s[o + j], spare[o + j], q);
      s[o + GRIP] = lerp(s[o + GRIP], 0.6, q); s[o + CURL] = lerp(s[o + CURL], 0.4, q);
    }
    s[o + PIN] = rides ? 1 - k : from[o + PIN] * (1 - k);
    if (rides) {
      // The snapping hand sweeps the ball back between his legs.
      const q = clamp(t / (G.snap * 1.4), 0, 1), w = q * q * (3 - 2 * q), sweep = (G.snapUnder ? 0.3 : 0.6) * u * w;
      const bx = G.pin0[i * 3], by = G.pin0[i * 3 + 1];
      G.pinW[i * 3] = bx - Math.cos(G.h0) * sweep * G.k; G.pinW[i * 3 + 1] = by - Math.sin(G.h0) * sweep * G.k;
      G.pinW[i * 3 + 2] = G.pin0[i * 3 + 2] + (G.snapUnder ? 0.3 : 0.22) * u * w * w;
    }
  }
  // Keep the hips over the feet.
  const mx = (bX(G, L.x, L.y) + bX(G, R.x, R.y)) / 2, mz = (bZ(G, L.x, L.y) + bZ(G, R.x, R.y)) / 2;
  const lim = (G.strides ? 0.6 : pump ? 0.32 : 0.26) * u;
  const ox = s[PX] - mx, oz = s[PZ] - mz;
  const fixX = ox - soft(ox, lim), fixZ = oz - soft(oz, lim);
  s[PX] -= fixX * e; s[PZ] -= fixZ * e;
  // Held in the stance after the snap, the body stays over its feet.
  if (G.timed && !G.switched && e < 1) {
    if (G.steps === 0) {
      G.keepX = soft((bX(G, L.x, L.y) - L.hx + bX(G, R.x, R.y) - R.hx) / 2, 0.2 * u);
      G.keepZ = soft((bZ(G, L.x, L.y) - L.hz + bZ(G, R.x, R.y) - R.hz) / 2, 0.2 * u);
    }
    s[PX] += G.keepX * (1 - e); s[PZ] += G.keepZ * (1 - e);
  }
  makeRoom(G, s, mz, lim, dt);
}

// Two men meeting with their roots a yard apart would drive through each
// other at full lean. Each keeps his chest in his own half of the gap:
// the hips sit back and the trunk comes up, with the knees bent to stay low.
function makeRoom(G, s, mz, lim, dt) {
  const B = G.B, u = B.u, T = B.torso;
  const reach = s[PZ] + T * Math.sin(s[LEAN] + B.rest), most = (G.room - GAP * u) / 2;
  // Eased in from the stance, and held back while the center has the ball.
  const at = G.snap * 0.5 + (G.timed ? G.delay : 0), on = smooth(at, at + 0.12, G.t);
  const want = clamp(reach - most, 0, 0.6 * u) * on;
  const give = Math.max(0, spring(G.give, want, want > G.give.x ? 0.07 : 0.1, dt));
  if (give < 1e-4) return;
  const back = Math.min(give * 0.5, Math.max(0, s[PZ] - (mz - lim * 0.9)), 0.2 * u);
  const left = Math.max(0, give - back), lean0 = s[LEAN];
  const lean = Math.max(Math.min(lean0, 0.3), Math.asin(clamp(Math.sin(lean0 + B.rest) - left / T, -1, 1)) - B.rest);
  s[PZ] -= back; s[LEAN] = lean;
  s[PY] -= Math.min((G.mode === "rush" ? 0.1 : 0.06) * u, T * (Math.cos(lean) - Math.cos(lean0)) * 0.8);
  s[NOD] -= (lean0 - lean) * 0.25;
}

// Lays the body out in rig frame `f` and poses it into G.out and G.fk.
export function draw(G, f, dt, fresh = false) {
  const B = G.B, s = G.spec, c = Math.cos(f.face), n = Math.sin(f.face), k = f.k;
  const turn = wrap(G.h - f.face), tc = Math.cos(turn), tn = Math.sin(turn);
  const ox = f.x - G.x, oy = f.y - G.y;
  // Body origin in rig space.
  const rx = (ox * n - oy * c) / k, rz = -(ox * c + oy * n) / k;
  const px = s[PX], pz = s[PZ];
  s[PX] = rx + px * tc + pz * tn; s[PZ] = rz + pz * tc - px * tn; s[YAW] = turn;
  for (let i = 0; i < 2; i++) {
    const F = G.feet[i], o = F0 + i * FN, dx = F.x - f.x, dy = F.y - f.y;
    s[o + FX] = (-dx * n + dy * c) / k; s[o + FZ] = (dx * c + dy * n) / k;
    s[o + LIFT] = F.lift; s[o + FYAW] = turn + wrap(F.yaw - G.h); s[o + HEEL] = F.heel; s[o + TOE] = F.toe; s[o + KNEE] = F.knee; s[o + DOWN] = F.down;
    const qx = G.pinW[i * 3] - f.x, qy = G.pinW[i * 3 + 1] - f.y;
    G.pins[i * 3] = (-qx * n + qy * c) / k; G.pins[i * 3 + 1] = G.pinW[i * 3 + 2]; G.pins[i * 3 + 2] = (qx * c + qy * n) / k;
  }
  const sink = s[SINK];
  const most = G.t < 0 ? sink : 0.16 * B.u;
  s[SINK] = 0; s[DROP] = G.drop;
  const need = Math.min(pose(B, G.out, G.fk, s), most);
  if (fresh) { if (Math.abs(need - G.drop) > 1e-4) { G.drop = s[DROP] = need; pose(B, G.out, G.fk, s); } }
  else if (dt > 0) G.drop += (need - G.drop) * damp(need > G.drop ? 0.03 : 0.1, dt);
  placeArms(B, G.fk, s, G.abs, G.pins);
  arm(B, G.out, G.fk, G.abs, 0); arm(B, G.out, G.fk, G.abs, 1);
  finish(B, G.out, G.fk);
  // Back to the body's frame.
  s[PX] = px; s[PZ] = pz; s[YAW] = 0; s[SINK] = sink; s[DROP] = 0;
}
