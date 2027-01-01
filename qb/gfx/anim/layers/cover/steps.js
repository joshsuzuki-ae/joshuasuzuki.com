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
const foot = () => ({ x: 0, y: 0, yaw: 0, down: true, t: 0, u: 0, dur: 0.25, ox: 0, oy: 0, mx: 0, my: 0, tx: 0, ty: 0, yaw0: 0, yaw1: 0, lift: 0, lift0: 0, h: 0.1, heel: 0.15, heel0: 0.15, w: 1, c: 0.2, bow: 0 });
const SPRINGS = ["hip", "lean", "wide", "twist", "look", "side", "px", "pz", "back", "lat", "fwd", "move", "cross", "run", "brake", "drive", "guard", "low", "turn", "stag", "sway", "pull", "fore", "reach", "reachTo"];

export function createSteps(sk, seed) {
  const j = (k) => { const x = Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; };
  const G = {
    B: bodyOf(sk), spec: newSpec(), abs: newSpec(), out: newPose(sk), fk: makeFK(), feet: [foot(), foot()],
    live: false, fresh: true, x: 0, y: 0, h: 0, k: 1, vx: 0, vy: 0, v: 0, lx: 0, lz: 0,
    going: false, phase: 0, freq: 2, duty: 0.4, stride: 0.5, lead: 0.5, rest: 0, last: 1, clock: 0, drop: 0,
    flip: 0, flipT: 9, seen: 9, lastFlip: 1, height: 0.1, seedFk: null, seedF: null, lookSide: 0, swing: 0, aim: 0, lead0: 0, top: 0, keep: 0,
    // His own way of carrying himself.
    j: [j(11), j(12), j(13), j(14), j(15), j(16)], front: j(17) > 0 ? 1 : -1,
  };
  for (const k of SPRINGS) G[k] = sp();
  return G;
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
  HZ = toe * 0.6 + sg * G.front * G.stag.x + 0.04 * u * G.back.x;
  // Crossing over, the trailing foot passes in front of the leading one.
  const cr = G.cross.x;
  if (cr > 0) HZ -= G.lx * sg * 0.07 * u * cr * G.lat.x;
}

// Where foot i lands, as a world offset from where he will be then.
function target(G, i, h) {
  const u = G.B.u, sg = i ? -1 : 1;
  home(G, i);
  let x = HX, z = HZ;
  if (G.v > 0.05) {
    const c = Math.cos(h), s = Math.sin(h), inv = 1 / (G.v * G.k);
    const dx = (-G.vx * s + G.vy * c) * inv, dz = (G.vx * c + G.vy * s) * inv;
    const L = G.stride * G.lead * (1 - 0.35 * G.turn.x * (1 - G.keep));
    let ax = dx * L;
    // A shuffle keeps each foot on its own side.
    const keep = Math.max(0, (G.wide.x - 0.07 * u) / Math.max(0.05, Math.abs(dx) * G.stride * 0.5));
    ax *= lerp(Math.min(1, keep), 1, G.cross.x);
    x += ax; z += dz * L;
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
  f.h = h; G.last = i;
  f.yaw0 = G.h + clamp(wrap(f.yaw - G.h), -1.3, 1.3); f.yaw = f.yaw0;
  f.yaw1 = G.h + clamp(wrap(target(G, i, G.aim) - G.h), -1.3, 1.3);
  f.tx = WX; f.ty = WY;
  // Crossing in front.
  const sg = i ? -1 : 1;
  f.bow = G.cross.x * G.lat.x * (G.lx * sg < 0 ? 0.1 : -0.06) * G.B.u;
}
// How far a swinging foot carries on with the turf at either end.
const tangent = (G, f) => f.dur * Math.min(1, 6 / Math.max(1, G.v));
function land(G, i) {
  const f = G.feet[i];
  f.down = true; f.t = 0; f.u = 0; f.lift = 0; f.heel0 = f.heel; f.c = G.duty / G.freq;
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
  G.fresh = true; G.live = true; G.drop = 0; G.flip = 0; G.flipT = 9; G.seen = 9; G.lookSide = 0; G.rest = 0; G.swing = 0; G.top = G.v * G.k; G.lead0 = 0; G.keep = 0; G.turn.x = G.turn.v = 0;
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
  const h01 = 3 * u2 - 2 * u3, h00 = 1 - h01, h10 = u - 2 * u2 + u3, h11 = u3 - u2;
  const m = tangent(G, f);
  let ox = h00 * f.ox + h10 * f.mx + h01 * f.tx - h11 * G.vx * m, oy = h00 * f.oy + h10 * f.my + h01 * f.ty - h11 * G.vy * m;
  const arc = Math.sin(Math.PI * u);
  if (f.bow) { out(G, G.h, 0, f.bow * arc); ox += WX; oy += WY; }
  f.x = G.x + ox; f.y = G.y + oy;
  f.yaw = f.yaw0 + (f.yaw1 - f.yaw0) * ease(u * 1.1);
  // Pedaling, the foot skims; running, it peaks early behind him.
  // It clears the turf early and comes down onto its spot.
  const w = Math.sin(Math.PI * (u + 0.5 * G.run.x * u * (1 - u)));
  f.lift = f.lift0 * (1 - ease(u)) + f.h * w * (1.35 - 0.35 * w) * (f.lift0 > 0 ? 0.6 : 1);
  const land0 = 0.18 + 0.12 * G.back.x;
  f.heel = lerp(f.heel0, land0, ease(u)) + (0.12 + 0.3 * G.run.x) * arc * arc;
}

// What the body is asked this frame, filled by the caller.
export const ask = { look: 0, chest: 0, kind: 0, press: 0, jam: 0, wait: 0, drive: 0, brake: 0, bail: 0, open: false, flip: 0, flipT: 9, goal: 0, sync: NaN, pull: 0, stag: 0.5, reach: 0, reachAt: 0 };

export function stepSteps(G, a, dt) {
  const B = G.B, u = B.u, A = ask;
  G.keep = A.bail;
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
  const run = go(G, G.run, Math.max(A.bail, A.open ? smooth(1, 3, v) : 0, fwd * smooth(2.5, 4.5, v)), 0.08, dt);
  const cross = go(G, G.cross, Math.max(A.bail, A.open ? 1 : 0, smooth(3.6, 5.2, pace) * lat), 0.08, dt);
  const brake = go(G, G.brake, A.brake, A.brake > G.brake.x ? 0.05 : 0.14, dt);
  const drive = go(G, G.drive, A.drive, 0.07, dt);
  if (A.flip && A.flipT < 0.2 && (A.flipT < G.seen || G.flipT > 0.3) && !G.fresh) {
    G.flip = G.lastFlip = A.flip; G.flipT = 0;
    // The foot on the side he opens to swings round; the other plants.
    const i = A.flip > 0 ? 0 : 1, o = G.feet[1 - i];
    if (G.feet[i].down && o.down) {
      lift(G, i, 0.2, 0.12 * u);
      if (G.going) G.phase = ph01(G.duty + i * 0.5);
    }
  }
  if (!A.flip) G.flip = 0;
  G.seen = A.flipT; G.flipT += dt;
  const turn = go(G, G.turn, G.flipT < 0.3 ? 1 : 0, G.flipT < 0.3 ? 0.04 : 0.12, dt);
  // Which arm leads, eased should he turn back the other way.
  const pull = go(G, G.pull, G.lastFlip, turn < 0.05 ? 0.001 : 0.06, dt) * turn * 0.7 * (1 - A.bail);

  // ---- Carriage.
  const lb = A.kind === 2 ? 1 : 0, sf = A.kind === 1 ? 1 : 0;
  // Hip height as a share of standing, and lean in radians.
  let hip = 0.885 + 0.012 * G.j[0] - 0.02 * lb + 0.01 * sf;
  let lean = 0.44 + 0.04 * G.j[1] + 0.04 * lb;
  hip = lerp(hip, 0.915 + 0.01 * G.j[0] - 0.015 * lb, back);
  lean = lerp(lean, 0.4 + 0.04 * G.j[1] + 0.03 * lb, back);
  hip = lerp(hip, 0.885 - 0.01 * lb, lat * (1 - cross)); lean = lerp(lean, 0.4, lat * (1 - cross));
  hip = lerp(hip, 0.89, fwd * (1 - run));
  hip = lerp(hip, 0.865, A.press * (1 - run)); lean = lerp(lean, 0.47 + 0.05 * A.jam, A.press * (1 - run));
  hip -= 0.025 * A.wait; lean += 0.06 * A.wait;
  hip = lerp(hip, 0.925 - 0.015 * lat, run); lean = lerp(lean, lerp(0.3, 0.24, A.bail), run);
  hip -= 0.06 * brake * (1 - 0.5 * run); lean += (0.22 * (1 - fwd) - 0.1 * fwd) * brake;
  hip -= 0.03 * drive * fwd; lean += 0.16 * drive * fwd;
  hip -= 0.035 * turn * (1 - 0.5 * A.bail); lean += 0.06 * turn;
  hip = go(G, G.hip, hip, 0.07, dt); lean = go(G, G.lean, lean, 0.08, dt);

  let wide = 0.25 + 0.03 * lb + 0.03 * A.press + 0.02 * A.wait;
  wide = lerp(wide, 0.15, back); wide = lerp(wide, 0.31, lat * (1 - cross)); wide = lerp(wide, 0.16, fwd);
  wide = lerp(wide, 0.11, run);
  go(G, G.wide, (wide + 0.03 * brake) * u * Math.sqrt(B.w), 0.08, dt);
  go(G, G.stag, 0.13 * u * A.stag * (1 - move) * (1 - A.press), 0.1, dt);

  // ---- Stride.
  const cad = cadence(pace, back, lat * (1 - cross), run, brake) * (1 + 0.03 * G.j[2] - 0.12 * A.bail);
  let freq = cad / 2;
  if (Number.isFinite(A.sync) && A.pull > 0) freq *= 1 + clamp((ph01(A.sync - G.phase + 0.5) - 0.5) * 2.5, -0.35, 0.35) * A.pull;
  G.freq = freq;
  // Ground covered on one foot.
  let C = lerp(0.3 + 0.09 * v, 0.3 + 0.08 * v, back);
  C = Math.min(C, lerp(0.8, 0.6, back));
  C = lerp(C, Math.min(0.42, 0.25 + 0.06 * v), lat * (1 - cross));
  C = lerp(C, Math.min(C, 0.62), smooth(0.2, 0.6, Math.abs(G.lx)) * (1 - cross));
  C = lerp(C, Math.min(lerp(0.8, 0.66 + 0.2 * A.bail, lat), 0.4 + 0.08 * v + 0.1 * A.bail), run);
  C *= u * (1 - 0.2 * brake);
  G.duty = clamp((C * freq) / Math.max(0.3, v), 0.2, 0.62);
  G.stride = (v * G.duty) / freq;
  // Pedaling he reaches back under himself; driving he pushes from behind.
  G.lead = clamp(0.5 + 0.08 * back + 0.14 * brake * back - 0.2 * drive * fwd - 0.08 * run * fwd, 0.2, 0.75);
  G.height = (lerp(0.085 + 0.012 * Math.min(v, 6), 0.075, lat * (1 - cross)) + (0.17 - 0.07 * lat * (1 - A.bail)) * run * smooth(2, 7, v)) * u * (1 - 0.3 * brake);

  if (G.fresh) place(G);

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
  } else if (G.going && v < 0.3) { G.going = false; G.rest = 0; }
  if (G.going) G.phase = ph01(G.phase + freq * dt);
  else G.rest += dt;

  for (let i = 0; i < 2; i++) {
    const f = G.feet[i], o = G.feet[1 - i];
    f.t += dt;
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
    if (twist > 0.9) f.yaw = G.h + clamp(wrap(f.yaw - G.h), -0.9, 0.9);
    const reach = Math.max(0.5 * u, G.stride * (1 - G.lead) + 0.18 * u);
    if (G.going) {
      const q = ph01(G.phase - i * 0.5);
      const due = q >= G.duty && q < 0.92 && f.t > Math.min(0.06, f.c * 0.5);
      const free = o.down || o.u > 0.45 || far > reach * 1.3;
      if ((due && free) || (far > reach && (o.down || o.u > 0.3)) || (twist > 0.85 && o.down && f.t > 0.08)) {
        const late = due ? Math.min(dt, (q - G.duty) / freq) : dt * 0.5;
        const left = due ? (1 - q) / freq + late : (1 - G.duty) / freq;
        if (!due) G.phase = ph01(G.duty + late * freq + i * 0.5);
        lift(G, i, clamp(left, 0.14, 0.4), G.height);
        f.ox += G.vx * late; f.oy += G.vy * late; f.u = late / f.dur; f.t = late;
        swingFoot(G, i, dt);
        continue;
      }
      const s = clamp(f.t / Math.max(0.05, f.c), 0, 1);
      f.heel = lerp(f.heel0, 0.12 + 0.05 * back, ease(s * 2.5)) + (0.3 + 0.15 * run) * smooth(0.35, 1.05, s);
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
    const most = reach * 1.5;
    if (far > most) { const k = (far - most) / far; out(G, G.h, dx * k, dz * k); f.x -= WX; f.y -= WY; }
  }
  for (let i = 0; i < 2; i++) { const f = G.feet[i]; f.w = G.fresh ? +f.down : clamp(f.w + (f.down ? dt / 0.05 : -dt / 0.08), 0, 1); }

  // ---- Trunk.
  const s = G.spec;
  // +1 with the left foot ahead.
  const cyc = Math.cos(TAU * (G.phase - G.duty * 0.3));
  const sep = clamp((bz(G, L.x - G.x, L.y - G.y) - bz(G, R.x - G.x, R.y - G.y)) / (0.5 * u), -1, 1);
  // Which way the arms swing against the stride, eased where he goes square across.
  const fore = go(G, G.fore, A.bail > 0.5 || G.lz >= 0 ? 1 : -1, 0.1, dt);
  const sw = (G.swing += ((G.going ? lerp(sep, cyc * fore * Math.max(0.5 + 0.5 * A.bail, Math.abs(G.lz)), 0.6 + 0.3 * A.bail) : 0) * move - G.swing) * (G.fresh ? 1 : damp(0.035, dt)));
  const bob = G.going ? Math.cos(2 * TAU * (G.phase - G.duty * 0.5)) : 0;
  const breathe = Math.sin(G.clock * 5.5 + G.j[3] * 3) * (1 - move);

  // Chest and head.
  let tw = clamp(A.chest, -0.75, 0.75);
  const err = wrap(A.goal - G.h);
  if (G.flip) tw = lerp(tw, clamp((err * G.flip < 0 && Math.abs(err) > 2.2 ? err + G.flip * TAU : err) * 0.35, -0.5, 0.5), 0.7 * turn);
  tw = go(G, G.twist, tw, G.flip ? 0.05 : 0.08, dt);
  let lk = wrap(A.look - G.h - tw);
  if (G.lookSide && lk * G.lookSide < -2.3) lk += G.lookSide * TAU;
  else if (Math.abs(lk) > 0.4) G.lookSide = Math.sign(lk);
  lk = go(G, G.look, clamp(lk, -1.15, 1.15), 0.07, dt);

  // Weight into the way he is pushed.
  const ax = bx(G, a.ax, a.ay), az = bz(G, a.ax, a.ay);
  const side = go(G, G.side, clamp(ax * 0.022, -0.2, 0.2) + G.lx * 0.06 * lat, 0.08, dt);
  const push = go(G, G.sway, clamp(az * 0.012, -0.08, 0.12) * (1 - back * 0.6), 0.08, dt);
  // Hips stay over the feet.
  const mx = (bx(G, L.x - G.x, L.y - G.y) + bx(G, R.x - G.x, R.y - G.y)) / 2, mz = (bz(G, L.x - G.x, L.y - G.y) + bz(G, R.x - G.x, R.y - G.y)) / 2 - B.sk.sides[0].toeOff[2] * 0.6;
  const px = go(G, G.px, clamp(mx * 0.5, -0.12 * u, 0.12 * u) * (1 - 0.7 * move), 0.08, dt);
  const pz = go(G, G.pz, clamp(mz * 0.5, -0.12 * u, 0.12 * u) * (1 - 0.7 * move) - 0.05 * u * lean, 0.08, dt);

  const amp = (0.008 + 0.022 * run) * u * move;
  s[PX] = px + 0.012 * u * sw * move; s[PY] = hip * B.stand - amp * bob + 0.006 * u * breathe; s[PZ] = pz;
  s[YAW] = 0.07 * sw * (0.5 + run); s[TWIST] = tw - 0.14 * sw * (0.5 + run);
  s[LEAN] = lean + push; s[ARCH] = 0.06 + 0.06 * brake; s[SIDE] = side; s[ROLL] = 0.03 * sw;
  s[LOOK] = lk; s[NOD] = 0.06 + lean * 0.22; s[TILT] = 0;
  const guard = go(G, G.guard, Math.max(A.press * 0.8, A.jam, A.wait * 0.8, lat * (1 - cross) * 0.7, (1 - move) * 0.55) * (1 - run), 0.08, dt);
  const low = go(G, G.low, brake * (1 - run), 0.06, dt);
  s[SHRUG] = 0.03; s[REACH] = 0.06 + 0.1 * guard;

  for (let i = 0; i < 2; i++) {
    const f = G.feet[i], o = F0 + i * FN, S = B.sk.sides[i], fy = wrap(f.yaw - G.h);
    const x = bx(G, f.x - G.x, f.y - G.y), z = bz(G, f.x - G.x, f.y - G.y), c = Math.cos(fy), n = Math.sin(fy);
    s[o + FX] = x - (S.toeOff[0] * c + S.toeOff[2] * n); s[o + FZ] = z - (S.toeOff[2] * c - S.toeOff[0] * n);
    s[o + LIFT] = f.lift; s[o + FYAW] = fy; s[o + HEEL] = Math.max(0.01, f.heel); s[o + TOE] = f.down ? 0.1 : 0.1 + 0.6 * Math.sin(Math.PI * f.u);
    s[o + KNEE] = 0.08 + 0.14 * (1 - move) + 0.1 * lat * (1 - cross); s[o + DOWN] = f.w;
  }

  // ---- Arms: a short swing by the ribs, hands up in front, or a full pump.
  const R0 = B.reach, clear = 0.03 + 0.08 * B.girth;
  // In press the near arm reaches out to meet his man.
  const at = wrap(A.reachAt - G.h - tw);
  if (G.fresh || G.reach.x < 0.02) { G.reachTo.x = clamp(at, -2, 2); G.reachTo.v = 0; }
  const to = go(G, G.reachTo, A.reach > 0 ? clamp(at, -2, 2) : G.reachTo.x, 0.06, dt);
  const reach = go(G, G.reach, A.reach * (1 - smooth(1.8, 2.4, Math.abs(at))), 0.07, dt);
  for (let i = 0; i < 2; i++) {
    const o = A0 + i * AN, sg = i ? -1 : 1, p = (i ? sw : -sw), jit = G.j[4 + i] * 0.03;
    // Pedal: elbows bent, hands by the belt.
    let x = 0.12, y = -0.7 + 0.1 * p + jit, z = 0.12 + 0.24 * p;
    let ex = 0.3, ey = -0.8, ez = -1;
    // Run.
    const q = p * (0.85 + 0.3 * drive + 0.35 * A.bail);
    const ry = q > 0 ? lerp(-0.62, -0.26, q) : lerp(-0.62, -0.6, -q), rz = q > 0 ? lerp(0.16, 0.62, q) : lerp(0.16, -0.4, -q), rx = q > 0 ? lerp(0.1, -0.06, q) : lerp(0.1, 0.2 + 0.12 * A.bail, -q);
    x = lerp(x, rx, run); y = lerp(y, ry, run); z = lerp(z, rz, run); ey = lerp(ey, lerp(-1, 0.2, clamp(-q, 0, 1)), run); ex = lerp(ex, 0.3 + 0.3 * A.bail, run);
    // Ready: hands hang before the thighs and come up to strike.
    const up = Math.max(A.jam, A.wait * 0.6);
    const gx = 0.1 + 0.08 * lat * (1 - up) - 0.1 * up, gy = lerp(-0.76, -0.46, up) + jit + 0.015 * breathe, gz = lerp(0.28, 0.66, up) + 0.06 * p;
    x = lerp(x, gx, guard); y = lerp(y, gy, guard); z = lerp(z, gz, guard);
    ex = lerp(ex, 0.5, guard); ey = lerp(ey, -1, guard); ez = lerp(ez, -0.4, guard);
    // Braking: hands drop in front of the knees.
    x = lerp(x, 0.14, low); y = lerp(y, -0.78, low); z = lerp(z, 0.42, low);
    // Through a hip turn the leading arm pulls across.
    if (turn > 0.01) {
      const k = Math.abs(pull);
      if (pull * sg > 0) { x = lerp(x, 0.3, k); y = lerp(y, -0.5, k); z = lerp(z, -0.15, k); }
      else { x = lerp(x, -0.25, k); y = lerp(y, -0.42, k); z = lerp(z, 0.55, k); }
    }
    if (reach > 0.01) {
      const k = reach * smooth(-0.35, 0.25, to * sg), az = clamp(to * sg, -0.1, 1.6);
      x = lerp(x, Math.sin(az) * 0.9, k); y = lerp(y, -0.25, k); z = lerp(z, Math.cos(az) * 0.9, k);
      ex = lerp(ex, 0.6, k); ey = lerp(ey, -1, k); ez = lerp(ez, -0.3, k);
    }
    s[o] = (x + clear) * sg * R0; s[o + 1] = y * R0; s[o + 2] = z * R0;
    s[o + EX] = ex * sg; s[o + EX + 1] = ey; s[o + EX + 2] = ez;
    s[o + DX] = -0.2 * sg; s[o + DX + 1] = lerp(0.1, 0.75, A.jam); s[o + DX + 2] = 0.9;
    s[o + NX] = -0.7 * sg; s[o + NX + 1] = -0.5 + 0.2 * A.jam; s[o + NX + 2] = 0.4 + 0.5 * A.jam;
    s[o + GRIP] = 0.75 * guard * (1 - low); s[o + CURL] = lerp(0.7, 0.3, guard);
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
