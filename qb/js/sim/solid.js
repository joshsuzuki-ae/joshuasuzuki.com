// Every player has a solid body. After everyone has chosen how to move this
// step and before anyone moves, men steer round each other and those who
// meet trade momentum by mass. Records go to state.bumps and state.swerves
// (readers in solid-read.js).

import { fightStep, endFights } from "./line-fight.js";
import { carryLaneStep } from "./carry-lanes.js";
import { rulesStep, settlePair, createPair, clearPair, noteTies, firmness, isCarrier, bound, goalOf, homes, ownStep, ROLE } from "./solid-rules.js";
import { bulkOf } from "./solid-read.js";
import { cos, sin } from "./math.js";
import { FIELD_WIDTH } from "./field.js";

export const SOLID = {
  on: true,
  // Seeing it coming.
  steer: true,
  look: 0.8, // seconds ahead a crossing is seen
  every: 4, // steps between looks for new crossings
  room: 0.12, // yards of daylight aimed for beyond touching
  see: 0.04, // a crossing nearer than gap + this starts a swerve
  least: 1.5, // yd/s of relative speed under which nobody plans round anyone
  bend: 2.6, // most yd/s sideways
  bendShare: 0.45, // and as a share of his speed
  step: 1.6, // yd/s a standing man steps aside at
  acc: 12, // yd/s^2 a swerve builds at
  ease: 7, // and lets go at
  check: 0.6, // least share of his speed he checks his pace to
  checkAcc: 8,
  paceCost: 1.6, // how much dearer a yard lost checking is than one gained bending
  keep: 0.5, // share of his pace kept while bending
  back: 2.2, // 1/s at which he is led back to his line
  home: 0.8, // seconds at most spent on that
  backMost: 1.4, // yd/s
  hold: 0.1, // seconds a swerve holds on past the other man
  longest: 1.1, // seconds before a swerve is given up
  turn: 0.6, // cosine of the turn off his line at which a swerve is dropped
  note: 0.3, // yards off his line worth recording
  own: true, // whether a route runner takes his own swerve in as no shove
  // Meeting.
  bounce: 0.12, // restitution
  rub: 0.25, // friction
  glance: 0.5, // share of the speed a glancing touch takes that goes on along the other man
  hitFrom: 3, // yd/s of closing speed from which a touch costs speed
  hard: 6.5, // and from which it is a hit
  full: 11, // closing speed of force 1
  cost: 0.3, // share of speed a full hit costs
  knock: 1.6, // yd/s a full hit throws the lighter man off his line
  knockMost: 6, // most yd/s one touch changes a man's velocity by, beyond stopping
  recover: 0.4, // seconds a full hit takes to shake off
  daze: 0.75, // share of his own steering lost at the moment of a full hit
  // Keeping apart.
  push: 8, // yd/s apart per yard of overlap
  pushMost: 2.2,
  nudge: 0.6, // most yd/s of overlap taken out by moving him outright
  passes: 4,
  ask: 8, // steps a pair's rule is kept while nothing about either changes
  // Stuck.
  slide: 1.8, // yd/s a man held up works round the other at
  stuck: 0.25, // seconds held up before he turns his shoulders
  squeeze: 0.85, // share of the gap left with shoulders turned
  // Pinned.
  escape: true,
  pin: 0.5, // seconds pinned before he works free
  pinMove: 0.45, // yards from where he was pinned that count as moving on
  pinWait: 0.8, // seconds after the last push that he still counts as pinned
  out: 0.8, // seconds he works free for at most
  outPace: 3.5, // yd/s
  outAcc: 18,
  outGap: 0.72, // share of the gap he slips through at
  outLeast: 0.46, // and never nearer than this
  outGive: 0.25, // most share of a correction he takes then
  // Records.
  felt: 1.5, // least yd/s of closing speed recorded
  part: 0.2, // seconds apart before an encounter is over
  again: 0.6, // seconds before the same two can be recorded again
};

const len = (x, y) => Math.sqrt(x * x + y * y);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const r3 = (v) => Math.round(v * 1000) / 1000;

// At the snap, on the measured bodies.
export function startSolid(state) {
  if (!SOLID.on) return;
  state.solid = 1;
  state.bumps = [];
  state.swerves = [];
  state.fights = [];
  state.reaches = [];
  state.ballTouch = null;
  state.carryLanes = [];
  const N = (state.solidNow = { n: 0, ways: [], meets: [], live: [], sig: [], moved: [], no: [], era: 0, ph: "", how: "", key: 0 });
  let i = 0;
  for (const p of state.offense) body(p, i++);
  for (const p of state.defense) body(p, i++);
  for (let k = 0; k < i; k++) {
    N.sig.push(-1);
    N.moved.push(0);
  }
}

// What the solver keeps on each man, and what others may set there.
function body(p, i) {
  const b = bulkOf(p);
  p.solid = {
    i, mass: b.mass, r: b.r,
    // Set by others (kept until changed).
    firm: 1, // multiple of his mass
    fixed: false, // takes no correction at all
    blind: false, // never steers round anyone
    rail: false, // his mover adds ox, oy to the path it follows
    look: -1, // seconds he looks ahead; -1 the default
    stay: false, // never worked free when pinned
    // Read by others.
    ox: 0, oy: 0, // yards off the line he would have run
    sx: 0, sy: 0, // yd/s of that being added now by steering
    dvx: 0, dvy: 0, // yd/s the solver changed his velocity by this step
    of: null, side: 0, // whom he is steering round, and to which side
    shake: 0, // 0..1 how shaken by a hit
    touch: 0, // bodies he touches
    turn: 0, // 0..1 shoulders turned to squeeze by
    pin: 0, // seconds he has been pinned
    out: 0, // seconds left of working free
    tie: null, was: null, seek: null, role: 0,
    // Own.
    live: false,
    lx: p.vx, ly: p.vy, // velocity left with
    ix: p.vx, iy: p.vy, // velocity he means
    hx: 0, hy: 1, rv: 0, // his line while swerving
    on: false, // in a swerve or coming out of one
    still: false, rest: 0, lead: false, keep: 0.5, own: false,
    cap: 0, // yd/s he may run at while shaken
    px: 0, py: 0, pt: -9, // where and when last pinned
    gx: 0, gy: 0, // the way he has been pushing
    ex: 0, ey: 0, // the way out
  };
  return p.solid;
}

// Once a step, before integrate(). `how`: "play" in step(), "struggle"
// between contact and the whistle, "fit" before a called handoff, "carry"
// in a run's film.
export function solidStep(state, dt, how = "play") {
  if (state.phase === "dead") return endSolid(state);
  if (!state.solidNow) return;
  noteTies(state, how);
  fightStep(state, dt, how);
  carryLaneStep(state, dt, how);
  rulesStep(state, dt, how);
  if (SOLID.on && dt > 0) collide(state, dt, how);
}

// The solver alone, for drills on a bare field.
export function bodiesStep(state, dt, how = "play") {
  if (!state.solidNow) return;
  noteTies(state, how);
  if (SOLID.on && dt > 0) collide(state, dt, how);
}

const PAIR = createPair();
// The rule for one pair, with the defaults filled in.
export function ruleFor(state, a, b, how, out = PAIR) {
  const A = a.solid;
  const B = b.solid;
  clearPair(out, (A ? A.r : bulkOf(a).r) + (B ? B.r : bulkOf(b).r));
  return settlePair(state, a, b, how, out);
}

// Scratch for one call only.
const CAP = 64;
const MEN = new Array(CAP).fill(null);
const X = new Float64Array(CAP), Y = new Float64Array(CAP), VX = new Float64Array(CAP), VY = new Float64Array(CAP);
const IX = new Float64Array(CAP), IY = new Float64Array(CAP);
const RAD = new Float64Array(CAP);
const ORD = new Int32Array(CAP);
const WX = new Float64Array(CAP), WY = new Float64Array(CAP), WN = new Int32Array(CAP);
const HITS = [];
let count = 0;

const weight = (state, p, s) => (s.fixed ? 0 : 1 / (s.mass * s.firm * firmness(state, p)));

function wake(N, p, s, i) {
  if (s.live) return;
  s.live = true;
  s.lx = VX[i];
  s.ly = VY[i];
  N.live.push(i);
}

function collide(state, dt, how) {
  const N = state.solidNow;
  const O = state.offense;
  const D = state.defense;
  const no = O.length;
  const n = no + D.length;
  if (n > CAP || !N.live) return;
  count = n;
  N.n++;
  // A new phase asks every rule afresh.
  const key = (state.tackle ? 1 : 0) + (state.qbRunner ? 2 : 0) + (state.scramble ? 4 : 0) + (state.qbBody && state.qbBody.on ? 8 : 0) + (state.ball && state.ball.meet ? 16 : 0);
  if (N.ph !== state.phase || N.how !== how || N.key !== key) {
    N.ph = state.phase;
    N.how = how;
    N.key = key;
    N.era = N.n;
  }
  for (let i = 0; i < n; i++) {
    const p = i < no ? O[i] : D[i - no];
    MEN[i] = p;
    X[i] = p.x;
    Y[i] = p.y;
    VX[i] = p.vx;
    VY[i] = p.vy;
    RAD[i] = p.solid ? p.solid.r : body(p, i).r;
    ORD[i] = i;
  }
  const L = N.live;
  for (let k = 0; k < L.length; k++) {
    const i = L[k];
    const p = MEN[i];
    const s = p.solid;
    if (s.shake > 0) shaken(p, s, dt);
    if (s.on) intent(p, s, dt);
    if (s.out > 0) workFree(state, p, s, dt, how);
    s.touch = 0;
    WX[i] = 0;
    WY[i] = 0;
    WN[i] = 0;
  }

  // In order across the field.
  for (let i = 1; i < n; i++) {
    const k = ORD[i];
    const x = X[k];
    let j = i - 1;
    while (j >= 0 && X[ORD[j]] > x) {
      ORD[j + 1] = ORD[j];
      j--;
    }
    ORD[j + 1] = k;
  }

  if (SOLID.steer) {
    if (N.n % SOLID.every === 1 % SOLID.every) scan(state, N, n, how);
    if (N.ways.length || L.length) swerve(state, N, dt, how);
  }
  meet(state, N, n, dt, how);

  for (let k = L.length - 1; k >= 0; k--) {
    const i = L[k];
    const p = MEN[i];
    const s = p.solid;
    s.dvx = p.vx - VX[i];
    s.dvy = p.vy - VY[i];
    s.lx = p.vx;
    s.ly = p.vy;
    if (!s.on && (s.ox !== 0 || s.oy !== 0)) {
      const f = Math.max(0, 1 - 2.5 * dt);
      s.ox *= f;
      s.oy *= f;
      if (s.ox * s.ox + s.oy * s.oy < 1e-4) s.ox = s.oy = 0;
    }
    if (s.turn > 0 && s.touch === 0 && s.out <= 0) s.turn = Math.max(0, s.turn - 2 * dt);
    if (s.pin > 0 || s.out > 0) pinned(state, p, s, i, dt, how);
    if (!s.on && s.touch === 0 && s.shake <= 0 && s.turn <= 0 && s.pin <= 0 && s.out <= 0 && s.ox === 0 && s.oy === 0 && s.dvx === 0 && s.dvy === 0) {
      s.live = false;
      L[k] = L[L.length - 1];
      L.pop();
    }
  }
  for (let i = 0; i < n; i++) MEN[i] = null;
}

// ------------------------------------------------------------ after a hit

// Shaken, he has less say over where he goes and can't yet run flat out.
function shaken(p, s, dt) {
  if (!s.rail && !s.fixed) {
    const k = 1 - SOLID.daze * s.shake;
    p.vx = s.lx + (p.vx - s.lx) * k;
    p.vy = s.ly + (p.vy - s.ly) * k;
    const v = len(p.vx, p.vy);
    if (v > s.cap) {
      p.vx *= s.cap / v;
      p.vy *= s.cap / v;
    }
  }
  s.cap += 9 * dt;
  s.shake = Math.max(0, s.shake - dt / SOLID.recover);
}

// ------------------------------------------------------------ pinned

const GOAL = { x: 0, y: 0 };
const canLeave = (p, s) => !(s.fixed || s.stay || s.rail || s.tie !== null || p.down > 0 || s.role === ROLE.held || s.role === ROLE.rail);

// The solver took (ux, uy) out of what he meant to do.
function holdUp(state, p, s, ux, uy) {
  if (!canLeave(p, s)) return;
  if (s.pin <= 0) {
    s.pin = 1e-3;
    s.px = p.x;
    s.py = p.y;
    s.gx = s.gy = 0;
  }
  s.pt = state.t;
  s.gx = s.gx * 0.9 + ux;
  s.gy = s.gy * 0.9 + uy;
}

function pinned(state, p, s, i, dt, how) {
  if (s.out > 0) {
    s.out -= dt;
    const dx = p.x - s.px;
    const dy = p.y - s.py;
    if (s.out <= 0 || !canLeave(p, s) || (s.touch === 0 && dx * dx + dy * dy > 1.4)) {
      s.out = 0;
      s.pin = 0;
    }
    return;
  }
  const dx = p.x - s.px;
  const dy = p.y - s.py;
  if (dx * dx + dy * dy > SOLID.pinMove * SOLID.pinMove || !canLeave(p, s)) {
    s.pin = 0;
    return;
  }
  const idle = state.t - s.pt;
  if (idle > SOLID.pinWait) {
    s.pin = 0;
    return;
  }
  // Left standing beside a body after a push, with somewhere to be.
  if (idle > 0.1 && !(s.touch > 0 || beside(i))) {
    s.pin = Math.max(0, s.pin - dt);
    return;
  }
  s.pin += dt;
  if (s.pin < SOLID.pin) return;
  const goal = goalOf(state, p, how, GOAL);
  if (!goal && idle > 0.1) {
    s.pin = 0;
    return;
  }
  let gx = goal ? GOAL.x - p.x : s.gx;
  let gy = goal ? GOAL.y - p.y : s.gy;
  const g = len(gx, gy);
  if (g < 1e-4) {
    s.pin = 0;
    return;
  }
  gx /= g;
  gy /= g;
  leave(state, p, s, i, gx, gy);
}

function beside(i) {
  for (let j = 0; j < count; j++) {
    if (j === i) continue;
    const dx = X[j] - X[i];
    if (dx > 1.3 || dx < -1.3) continue;
    const dy = Y[j] - Y[i];
    if (dx * dx + dy * dy < 1.7) return true;
  }
  return false;
}

// Ways out tried, as turns off the way he wants: cos, sin, cost.
const TRIES = [[1, 0, 0], [0.82, 0.57, 0.25], [0.82, -0.57, 0.25], [0.42, 0.91, 0.6], [0.42, -0.91, 0.6], [-0.17, 0.98, 1.1], [-0.17, -0.98, 1.1]];

function leave(state, p, s, i, gx, gy) {
  let best = 1e9;
  for (let k = 0; k < TRIES.length; k++) {
    const T = TRIES[k];
    const ux = gx * T[0] - gy * T[1];
    const uy = gx * T[1] + gy * T[0];
    let c = T[2];
    for (let j = 0; j < count; j++) {
      if (j === i) continue;
      const dx = X[j] + VX[j] * 0.2 - p.x;
      const dy = Y[j] + VY[j] * 0.2 - p.y;
      const along = dx * ux + dy * uy;
      if (along < 0.1 || along > 2.4) continue;
      const off = Math.abs(dx * uy - dy * ux);
      const need = RAD[i] + RAD[j];
      if (off < need) c += (need - off) * (MEN[j].solid.tie !== null || MEN[j].solid.fixed ? 5 : 3) * (1.3 - along * 0.3);
    }
    const x = p.x + ux * 1.5;
    if (x < 0.8 || x > FIELD_WIDTH - 0.8) c += 5;
    if (c < best) {
      best = c;
      s.ex = ux;
      s.ey = uy;
    }
  }
  s.out = SOLID.out;
  s.px = p.x;
  s.py = p.y;
  s.shake = 0;
  if (s.on) finish(s);
}

function workFree(state, p, s, dt, how) {
  if (!canLeave(p, s)) return;
  // Bending back toward where he means to go as he clears.
  if (s.touch === 0 && goalOf(state, p, how, GOAL)) {
    const gx = GOAL.x - p.x;
    const gy = GOAL.y - p.y;
    const g = len(gx, gy) || 1;
    const ex = s.ex + (gx / g) * 3 * dt;
    const ey = s.ey + (gy / g) * 3 * dt;
    const e = len(ex, ey) || 1;
    s.ex = ex / e;
    s.ey = ey / e;
  }
  const have = p.vx * s.ex + p.vy * s.ey;
  const want = Math.max(have, SOLID.outPace);
  let cx = s.ex * want - p.vx;
  let cy = s.ey * want - p.vy;
  const c = len(cx, cy);
  const lim = SOLID.outAcc * dt;
  if (c > lim) {
    cx *= lim / c;
    cy *= lim / c;
  }
  p.vx += cx;
  p.vy += cy;
  s.turn = Math.min(1, s.turn + 5 * dt);
  if (SOLID.own) ownStep(state, p, cx, cy);
}

// ------------------------------------------------------------ steering

// The velocity he means to have, without the swerve laid over it.
function intent(p, s, dt) {
  if (s.rail) {
    s.ix = p.vx;
    s.iy = p.vy;
    const v = len(p.vx, p.vy);
    if (v > 1) {
      s.hx = p.vx / v;
      s.hy = p.vy / v;
    }
    s.rv = v;
    return;
  }
  if (s.still) {
    s.ix = 0;
    s.iy = 0;
    return;
  }
  const along = (p.vx - s.lx) * s.hx + (p.vy - s.ly) * s.hy;
  const f = p.vx * s.hx + p.vy * s.hy;
  const sf = s.sx * s.hx + s.sy * s.hy;
  if (sf > -0.05) s.rv = Math.max(0, f);
  else if (f > s.rv) s.rv = f;
  else if (along < 0) s.rv = Math.max(0, s.rv + along);
  else if (along < 0.5 * dt) s.rv = Math.max(f, s.rv - 6 * dt); // his legs no longer push on
  s.ix = s.hx * s.rv;
  s.iy = s.hy * s.rv;
}

function wayOf(N, i, j) {
  const W = N.ways;
  for (let k = 0; k < W.length; k++) if (W[k].i === i && W[k].j === j) return W[k];
  return null;
}

// Pairs lately found not to steer round each other: key, until step.
function refused(N, key) {
  const R = N.no;
  for (let k = 0; k < R.length; k += 2) if (R[k] === key) return R[k + 1] > N.n;
  return false;
}
function refuse(N, key) {
  const R = N.no;
  for (let k = R.length - 2; k >= 0; k -= 2) {
    if (R[k + 1] <= N.n) {
      R[k] = key;
      R[k + 1] = N.n + 15;
      return;
    }
  }
  R.push(key, N.n + 15);
}

function scan(state, N, n, how) {
  for (let k = 0; k < n; k++) {
    IX[k] = VX[k];
    IY[k] = VY[k];
  }
  const L = N.live;
  for (let k = 0; k < L.length; k++) {
    const s = MEN[L[k]].solid;
    if (s.on) {
      IX[L[k]] = s.ix;
      IY[L[k]] = s.iy;
    }
  }
  const look = SOLID.look;
  const reach = 1 + 18 * look;
  const least = SOLID.least * SOLID.least;
  for (let x = 0; x < n; x++) {
    const i0 = ORD[x];
    const ax = X[i0];
    const ay = Y[i0];
    const avx = IX[i0];
    const avy = IY[i0];
    for (let y = x + 1; y < n; y++) {
      const j0 = ORD[y];
      const dx = X[j0] - ax;
      if (dx > reach) break;
      const wx = IX[j0] - avx;
      // Too far across the field to close in time.
      if (dx + wx * look > 1) continue;
      const dy = Y[j0] - ay;
      if (dy > reach || dy < -reach) continue;
      const wy = IY[j0] - avy;
      const w2 = wx * wx + wy * wy;
      if (w2 < least) continue;
      const tc = -(dx * wx + dy * wy) / w2;
      if (tc <= 0.08 || tc > look) continue;
      const mx = dx + wx * tc;
      const my = dy + wy * tc;
      const g = RAD[i0] + RAD[j0] + SOLID.see + 0.05;
      if (mx * mx + my * my > g * g) continue;
      const i = i0 < j0 ? i0 : j0;
      const j = i0 < j0 ? j0 : i0;
      if (wayOf(N, i, j) || refused(N, i * CAP + j)) continue;
      if (!plan(state, N, i, j, how)) refuse(N, i * CAP + j);
    }
  }
}

const canSteer = (p) => {
  const s = p.solid;
  return !(s.blind || s.fixed || s.tie !== null || p.down > 0 || s.role === ROLE.held || s.out > 0);
};
const meanX = (p) => (p.solid.on ? p.solid.ix : p.vx);
const meanY = (p) => (p.solid.on ? p.solid.iy : p.vy);

// Share of a swerve `a` takes, or -1 when neither can.
function shares(state, a, b, give) {
  const ca = canSteer(a);
  const cb = canSteer(b);
  if (!ca && !cb) return -1;
  if (!ca) return give === 1 ? -1 : 0;
  if (!cb) return give === 0 ? -1 : 1;
  if (give >= 0) return give;
  const wa = weight(state, a, a.solid);
  const wb = weight(state, b, b.solid);
  const g = wa / (wa + wb);
  // The man on the move goes round the one standing.
  const va = len(meanX(a), meanY(a));
  const vb = len(meanX(b), meanY(b));
  if (va < 1.5 && vb >= 1.5) return 0;
  if (vb < 1.5 && va >= 1.5) return 1;
  const ma = clamp(va / 4, 0.25, 1);
  const mb = clamp(vb / 4, 0.25, 1);
  return (g * ma) / (g * ma + (1 - g) * mb);
}

function crowd(k, skip, x, y, t) {
  let c = 0;
  for (let i = 0; i < count; i++) {
    if (i === k || i === skip) continue;
    const dx = X[i] + VX[i] * t - x;
    if (dx > 1.6 || dx < -1.6) continue;
    const dy = Y[i] + VY[i] * t - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < 2.5) c += (2.5 - d2) * 0.4;
  }
  if (x < 1.5) c += (1.5 - x) * 2;
  else if (x > FIELD_WIDTH - 1.5) c += (x - FIELD_WIDTH + 1.5) * 2;
  return c;
}

// How one man gets himself `D` yards along (dx, dy) in `tc` seconds: by
// bending across his line or checking his pace. Fills M.
const MA = { ex: 0, ey: 0, k: 1, cost: 0, side: 0, can: 1 };
const MB = { ex: 0, ey: 0, k: 1, cost: 0, side: 0, can: 1 };
function moveFor(p, dx, dy, D, tc, M, keep) {
  const s = p.solid;
  const ix = meanX(p);
  const iy = meanY(p);
  const v = len(ix, iy);
  const tau = Math.max(0.25, tc);
  M.side = 0;
  if (v < 1.5 || (s.on && s.still)) {
    M.ex = dx;
    M.ey = dy;
    M.k = 1;
    M.can = SOLID.step * tau * 0.8;
    M.cost = 1.2 * D + Math.max(0, D - M.can) * 3;
    return M;
  }
  const hx = s.on ? s.hx : ix / v;
  const hy = s.on ? s.hy : iy / v;
  const f = dx * hx + dy * hy;
  const l = -dx * hy + dy * hx;
  const al = Math.abs(l);
  let bend = 1e9;
  let pace = 1e9;
  const most = Math.min(SOLID.bend, Math.max(1.2, v * SOLID.bendShare)) * tau * 0.8;
  const slow = v * (1 - SOLID.check) * tau * 0.8;
  // Keeping his pace, he bends even where checking would be shorter.
  const wide = keep >= 0.8;
  if (al > (wide ? 0.25 : 0.35)) {
    const d = D / al;
    bend = d + Math.max(0, d - most) * 4;
  }
  if (f < -0.35 && keep < 1) {
    const d = D / -f;
    pace = d * SOLID.paceCost * (1 + keep) + Math.max(0, d - slow) * 4;
  }
  if (bend <= pace && bend < 1e9) {
    M.side = l < 0 ? -1 : 1;
    M.ex = -hy * M.side;
    M.ey = hx * M.side;
    M.k = Math.max(al, 0.5);
    M.can = most * M.k;
    M.cost = bend;
  } else if (pace < 1e9) {
    M.ex = -hx;
    M.ey = -hy;
    M.k = -f;
    M.can = slow * -f;
    M.cost = pace;
  } else {
    // Only running faster would do.
    M.ex = dx;
    M.ey = dy;
    M.k = 1;
    M.can = 0;
    M.cost = 5 + D * 5;
  }
  return M;
}

function plan(state, N, i, j, how) {
  const a = MEN[i];
  const b = MEN[j];
  const A = a.solid;
  const B = b.solid;
  if (!canSteer(a) && !canSteer(b)) return false;
  // One detour at a time.
  if ((A.on && A.of !== null) || (B.on && B.of !== null)) return true;
  const R = ruleFor(state, a, b, how);
  if (!(R.gap > 0) || !R.avoid) return false;
  const g0 = shares(state, a, b, R.give);
  if (g0 < 0) return false;
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const aix = meanX(a), aiy = meanY(a), bix = meanX(b), biy = meanY(b);
  const wx = bix - aix;
  const wy = biy - aiy;
  const w2 = wx * wx + wy * wy;
  const tc = -(rx * wx + ry * wy) / w2;
  const base = R.look >= 0 ? R.look : SOLID.look;
  // The pair's own reach caps what either man looks ahead.
  const cap = R.look >= 0 ? R.look : 9;
  const look = Math.max(g0 > 0 ? (A.look >= 0 ? Math.min(A.look, cap) : base) : 0, g0 < 1 ? (B.look >= 0 ? Math.min(B.look, cap) : base) : 0);
  if (look <= 0) return false;
  if (tc > look) return true;
  const mx = rx + wx * tc;
  const my = ry + wy * tc;
  const room = R.room >= 0 ? R.room : SOLID.room;
  const see = R.gap + Math.min(SOLID.see, room);
  if (mx * mx + my * my > see * see) return true;
  const keep = R.keep >= 0 ? R.keep : SOLID.keep;
  const clear = R.gap + room;
  const w = Math.sqrt(w2);
  let best = null;
  let low = 1e9;
  for (let sg = -1; sg <= 1; sg += 2) {
    const nx = (-wy / w) * sg;
    const ny = (wx / w) * sg;
    const D = clear - (mx * nx + my * ny);
    let g = g0;
    moveFor(a, -nx, -ny, D * g, tc, MA, keep);
    moveFor(b, nx, ny, D * (1 - g), tc, MB, keep);
    // What one can't do the other takes on.
    if (g > 0 && g < 1) {
      if (MA.can === 0 && MB.can > 0) g = 0;
      else if (MB.can === 0 && MA.can > 0) g = 1;
      else if (D * g > MA.can && MB.can > D * (1 - g)) g = Math.max(0, Math.max(MA.can, D - MB.can) / D);
      else if (D * (1 - g) > MB.can && MA.can > D * g) g = Math.min(1, 1 - Math.max(MB.can, D - MA.can) / D);
      if (g !== g0) {
        moveFor(a, -nx, -ny, D * g, tc, MA, keep);
        moveFor(b, nx, ny, D * (1 - g), tc, MB, keep);
      }
    }
    if ((g === 1 && MA.can === 0) || (g === 0 && MB.can === 0)) continue;
    let cost = (g > 0 ? MA.cost : 0) + (g < 1 ? MB.cost : 0);
    if (g > 0) cost += crowd(i, j, a.x + aix * tc + MA.ex * (D * g + 0.4), a.y + aiy * tc + MA.ey * (D * g + 0.4), tc) * g;
    if (g < 1) cost += crowd(j, i, b.x + bix * tc + MB.ex * (D * (1 - g) + 0.4), b.y + biy * tc + MB.ey * (D * (1 - g) + 0.4), tc) * (1 - g);
    if (A.on && g > 0) cost -= 0.2 * (A.sx * MA.ex + A.sy * MA.ey);
    if (B.on && g < 1) cost -= 0.2 * (B.sx * MB.ex + B.sy * MB.ey);
    if (cost < low) {
      low = cost;
      const long = R.long >= 0 ? R.long : SOLID.longest;
      best = { i, j, nx, ny, g, clear, t0: state.t, at: state.t + tc, end: state.t + Math.min(long, tc + 0.35), look, clear0: 0,
        ax: MA.ex, ay: MA.ey, ak: MA.k, sa: MA.side, bx: MB.ex, by: MB.ey, bk: MB.k, sb: MB.side,
        ra: -1, rb: -1, ma: 0, mb: 0 };
    }
  }
  if (!best) return false;
  N.ways.push(best);
  if (best.g > 0.02) begin(N, a, b, best.sa, keep);
  if (best.g < 0.98) begin(N, b, a, best.sb, keep);
  return true;
}

function begin(N, p, o, side, keep) {
  const s = p.solid;
  const i = s.i;
  if (!s.live) {
    wake(N, p, s, i);
    WX[i] = WY[i] = 0;
    WN[i] = 0;
  }
  if (!s.on) {
    const v = len(p.vx, p.vy);
    s.on = true;
    s.still = v < 1.5;
    s.rv = v;
    s.ix = p.vx;
    s.iy = p.vy;
    if (!s.still) {
      s.hx = p.vx / v;
      s.hy = p.vy / v;
    } else {
      s.hx = cos(p.facing || 0);
      s.hy = sin(p.facing || 0);
      s.ix = s.iy = 0;
    }
    s.sx = s.sy = 0;
    s.ox = s.oy = 0;
    s.lead = false;
    s.own = homes(p);
  }
  s.keep = keep;
  s.rest = 0;
  s.of = o.id;
  s.side = side;
}

function endWay(state, W) {
  if (W.ra >= 0) state.swerves[W.ra].t1 = state.t;
  if (W.rb >= 0) state.swerves[W.rb].t1 = state.t;
}

function swerve(state, N, dt, how) {
  const W = N.ways;
  const t = state.t;
  for (let k = W.length - 1; k >= 0; k--) {
    const E = W[k];
    const a = MEN[E.i];
    const b = MEN[E.j];
    let done = t > E.end || (E.g > 0.02 && !canSteer(a)) || (E.g < 0.98 && !canSteer(b)) || turned(a) || turned(b);
    if (!done && (N.era === N.n || N.moved[E.i] === N.n || N.moved[E.j] === N.n || (N.n + k) % 8 === 0)) {
      const R = ruleFor(state, a, b, how);
      if (!(R.gap > 0) || !R.avoid) done = true;
    }
    const rx = b.x - a.x;
    const ry = b.y - a.y;
    const wx = meanX(b) - meanX(a);
    const wy = meanY(b) - meanY(a);
    const w2 = wx * wx + wy * wy;
    const tc = w2 > 0.1 ? -(rx * wx + ry * wy) / w2 : 0;
    // Past, or no longer coming together soon.
    if (!done && (tc <= 0 || w2 < 0.5 || tc > E.look + 0.4)) {
      E.clear0 += dt;
      if (E.clear0 > SOLID.hold) done = true;
    } else E.clear0 = 0;
    if (done) {
      endWay(state, E);
      W.splice(k, 1);
      if (t > E.end) refuse(N, E.i * CAP + E.j);
      continue;
    }
    const tt = Math.max(0, tc);
    const miss = (rx + wx * tt) * E.nx + (ry + wy * tt) * E.ny;
    const left = Math.min(1.5, E.clear - miss);
    // Arrive a little early, then hold.
    const rate = left > 0 && E.clear0 === 0 ? left / Math.max(0.2, tt * 0.85) : 0;
    if (E.g > 0.02) {
      const v = (rate * E.g) / E.ak;
      WX[E.i] += E.ax * v;
      WY[E.i] += E.ay * v;
      WN[E.i]++;
      E.ma += Math.max(0, a.solid.sx * E.ax + a.solid.sy * E.ay) * dt;
      E.ra = noteWay(state, E, E.ra, a, b, E.sa, E.ma, E.ma + (Math.max(0, left) * E.g) / E.ak);
    }
    if (E.g < 0.98) {
      const v = (rate * (1 - E.g)) / E.bk;
      WX[E.j] += E.bx * v;
      WY[E.j] += E.by * v;
      WN[E.j]++;
      E.mb += Math.max(0, b.solid.sx * E.bx + b.solid.sy * E.by) * dt;
      E.rb = noteWay(state, E, E.rb, b, a, E.sb, E.mb, E.mb + (Math.max(0, left) * (1 - E.g)) / E.bk);
    }
  }
  const L = N.live;
  for (let k = 0; k < L.length; k++) {
    const i = L[k];
    const p = MEN[i];
    const s = p.solid;
    if (!s.on) continue;
    const x0 = p.vx;
    const y0 = p.vy;
    drive(p, s, i, dt);
    if (s.own && SOLID.own) ownStep(state, p, p.vx - x0, p.vy - y0);
  }
}

// He has cut away onto another line.
function turned(p) {
  const s = p.solid;
  if (!s.on || s.rail) return false;
  const v = len(p.vx, p.vy);
  if (s.still) return len(p.vx - s.sx, p.vy - s.sy) > 1.8;
  return v > 2 && (p.vx * s.hx + p.vy * s.hy) / v < SOLID.turn;
}

function noteWay(state, E, r, p, o, side, most, planned) {
  if (r >= 0) {
    const rec = state.swerves[r];
    rec.off = r3(Math.min(3, most));
    if (state.t + 0.1 > rec.t1) rec.t1 = r3(state.t + 0.2);
    return r;
  }
  if (r === -2 || most < SOLID.note * 0.6 || planned < SOLID.note) return r;
  // One record for one detour, whoever wrote it.
  const S = state.swerves;
  for (let k = S.length - 1; k >= 0 && k >= S.length - 12; k--) {
    const q = S[k];
    if (q.id === p.id && (q.t1 == null || q.t1 > state.t - 0.4) && (q.of === o.id || q.t1 == null || q.t1 > state.t)) return -2;
  }
  const s = p.solid;
  let sd = side;
  if (sd === 0) sd = -(o.x - p.x) * s.hy + (o.y - p.y) * s.hx > 0 ? -1 : 1;
  S.push({ id: p.id, of: o.id, t0: r3(E.t0), t1: r3(Math.max(state.t, E.at) + SOLID.hold + 0.05), side: sd, off: r3(most) });
  return S.length - 1;
}

function toward(s, tx, ty, lim) {
  let ex = tx - s.sx;
  let ey = ty - s.sy;
  const e = len(ex, ey);
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  s.sx += ex;
  s.sy += ey;
}

function drive(p, s, i, dt) {
  const busy = WN[i] > 0;
  const hx = s.hx;
  const hy = s.hy;
  let tx = 0;
  let ty = 0;
  if (busy) {
    tx = WX[i];
    ty = WY[i];
    if (s.still) {
      const v = len(tx, ty);
      if (v > SOLID.step) {
        tx *= SOLID.step / v;
        ty *= SOLID.step / v;
      }
    } else {
      const most = Math.min(SOLID.bend, Math.max(1.2, s.rv * SOLID.bendShare));
      const f = clamp(tx * hx + ty * hy, -s.rv * (1 - SOLID.check), 0);
      const l = clamp(-tx * hy + ty * hx, -most, most);
      tx = hx * f - hy * l;
      ty = hy * f + hx * l;
    }
    toward(s, tx, ty, SOLID.acc * dt);
  } else {
    if (s.rest === 0) {
      s.of = null;
      s.side = 0;
    }
    s.rest += dt;
  }
  const lim = SOLID.ease * dt;

  if (s.rail) {
    if (!busy) {
      tx = -s.ox * SOLID.back * 1.5;
      ty = -s.oy * SOLID.back * 1.5;
      const v = len(tx, ty);
      if (v > SOLID.backMost * 1.5) {
        tx *= (SOLID.backMost * 1.5) / v;
        ty *= (SOLID.backMost * 1.5) / v;
      }
      toward(s, tx, ty, lim * 1.5);
    }
    p.vx += s.sx;
    p.vy += s.sy;
    s.ox += s.sx * dt;
    s.oy += s.sy * dt;
    if (!busy && s.ox * s.ox + s.oy * s.oy < 0.001 && s.sx * s.sx + s.sy * s.sy < 0.04) finish(s);
    return;
  }

  if (s.still) {
    if (!busy) toward(s, 0, 0, lim);
    // Step that way, whatever his legs meant.
    const m = len(s.sx, s.sy);
    if (m > 1e-3) {
      const ux = s.sx / m;
      const uy = s.sy / m;
      const now = p.vx * ux + p.vy * uy;
      if (now < m) {
        p.vx += ux * (m - now);
        p.vy += uy * (m - now);
      }
      s.ox += ux * m * dt;
      s.oy += uy * m * dt;
    } else if (!busy) finish(s);
    return;
  }

  let f = p.vx * hx + p.vy * hy;
  let l = -p.vx * hy + p.vy * hx;
  const ol = -s.ox * hy + s.oy * hx;
  if (busy) {
    const sf = s.sx * hx + s.sy * hy;
    const sl = -s.sx * hy + s.sy * hx;
    const step = SOLID.acc * 1.5 * dt;
    if (sl !== 0 && (l - sl) * (sl < 0 ? -1 : 1) < 0) l += clamp(sl - l, -step, step);
    else if (sl === 0 || Math.abs(sl) < 0.05) {
      // Enough room: hold this far off until past.
      const home = ol > 0 ? -1 : 1;
      if (l * home > 0) l -= home * Math.min(l * home, step);
    }
    if (sf < -0.02 && f > s.rv + sf) f = Math.max(s.rv + sf, f - Math.max(SOLID.checkAcc, SOLID.acc) * dt);
    // Bending costs a little of the pace ahead.
    const top = Math.sqrt(Math.max(0, s.rv * s.rv - (1 - s.keep) * l * l));
    if (f > top && Math.abs(sl) > 0.05) f = Math.max(top, f - step);
  } else {
    if (turned(p) || s.rv < 1 || s.blind) return finish(s);
    // Let the bend out, and lead him home if his own legs don't.
    const home = ol > 0 ? -1 : 1;
    const want = clamp(-ol * SOLID.back, -SOLID.backMost, SOLID.backMost);
    const own = l - (-s.lx * hy + s.ly * hx); // what his legs did this step
    if (s.rest <= dt * 1.01) s.lead = SOLID.back > 0 && !s.own;
    if (s.lead && own * home > 0.5 * dt && l * home > 0.15) s.lead = false; // he is coming back himself
    if (l * home < 0) l += home * Math.min(-l * home, lim);
    else if (s.lead) l += clamp(want - l, -lim, lim);
    s.sx = -hy * l;
    s.sy = hx * l;
    if (s.rest > SOLID.home || (!s.lead && l * home >= 0) || (Math.abs(ol) < 0.05 && Math.abs(l) < 0.2)) {
      p.vx = hx * f - hy * l;
      p.vy = hy * f + hx * l;
      return finish(s);
    }
  }
  p.vx = hx * f - hy * l;
  p.vy = hy * f + hx * l;
  s.ox = -hy * (ol + l * dt);
  s.oy = hx * (ol + l * dt);
}

function finish(s) {
  s.on = false;
  s.still = false;
  s.of = null;
  s.side = 0;
  s.sx = s.sy = 0;
  s.rest = 0;
  if (s.rail) s.ox = s.oy = 0;
}

// ------------------------------------------------------------ meeting

function meetOf(N, i, j) {
  const M = N.meets;
  for (let k = 0; k < M.length; k++) if (M[k].i === i && M[k].j === j) return M[k];
  return null;
}

// The pair's rule, kept on their encounter for a few steps.
function ask(state, N, E, a, b, how) {
  const R = ruleFor(state, a, b, how);
  const quiet = R.kind === "";
  E.at = N.n;
  E.gap = R.gap > 0 ? R.gap : 0;
  E.give = R.give >= 0 ? clamp(R.give, 0, 1) : -1;
  E.kind = R.kind == null ? null : R.kind;
  E.soft = R.soft >= 0 ? R.soft : quiet ? 0 : 1;
  E.slip = R.slip === -1 || R.slip === undefined ? !quiet : !!R.slip;
  E.free = R.free === -1 || R.free === undefined ? !bound(state, a, b, how) : !!R.free;
  E.squeeze = R.squeeze >= 0 ? R.squeeze : SOLID.squeeze;
}

function meet(state, N, n, dt, how) {
  const t = state.t;
  const reach = 1.0 + 24 * dt;
  let hits = 0;
  for (let x = 0; x < n; x++) {
    const i0 = ORD[x];
    const ax = X[i0];
    const ay = Y[i0];
    for (let y = x + 1; y < n; y++) {
      const j0 = ORD[y];
      let dx = X[j0] - ax;
      if (dx > reach) break;
      let dy = Y[j0] - ay;
      const lim = RAD[i0] + RAD[j0] + 0.08;
      const far = lim + 24 * dt;
      if (dy > far || dy < -far || dx > far) continue;
      const i = i0 < j0 ? i0 : j0;
      const j = i0 < j0 ? j0 : i0;
      if (i !== i0) {
        dx = -dx;
        dy = -dy;
      }
      const a = MEN[i];
      const b = MEN[j];
      const wx = b.vx - a.vx;
      const wy = b.vy - a.vy;
      // Nearest they come in this step.
      const w2 = wx * wx + wy * wy;
      const bb = dx * wx + dy * wy;
      const u = bb < 0 ? Math.min(dt, -bb / w2) : 0;
      const mx = dx + wx * u;
      const my = dy + wy * u;
      if (mx * mx + my * my > lim * lim) continue;
      const A = a.solid;
      const B = b.solid;
      if (A.fixed && B.fixed) continue;
      let E = meetOf(N, i, j);
      if (!E) {
        E = { i, j, at: -1, gap: 0, give: -1, kind: null, soft: 1, slip: true, free: true, squeeze: 1, last: -9, rec: -1, recT: -9, seen: t, held: 0, sq: 0, side: 0, fresh: true };
        N.meets.push(E);
      }
      if (E.at < N.era || E.at < N.moved[i] || E.at < N.moved[j] || N.n - E.at >= SOLID.ask) ask(state, N, E, a, b, how);
      E.seen = t;
      if (E.gap <= 0) continue;
      let gap = E.gap;
      const oa = E.free && A.out > 0;
      const ob = E.free && B.out > 0;
      if (E.sq > 0) gap *= 1 - (1 - E.squeeze) * E.sq;
      if (oa || ob) gap = Math.min(gap, Math.max(SOLID.outLeast, E.gap * (1 - (1 - SOLID.outGap) * Math.max(oa ? A.turn : 0, ob ? B.turn : 0))));
      const d = len(dx, dy);
      let nx;
      let ny;
      if (d > gap) {
        // Time they touch within the step.
        if (bb >= 0) continue;
        const disc = bb * bb - w2 * (d * d - gap * gap);
        if (disc < 0) continue;
        const toi = (-bb - Math.sqrt(disc)) / w2;
        if (toi > dt) continue;
        nx = (dx + wx * toi) / gap;
        ny = (dy + wy * toi) / gap;
      } else if (d > 1e-4) {
        nx = dx / d;
        ny = dy / d;
      } else {
        nx = cos(i * 2.4 + j);
        ny = sin(i * 2.4 + j);
      }
      let g = E.give;
      if (A.fixed) g = 0;
      else if (B.fixed) g = 1;
      else {
        if (g < 0) {
          const wa = weight(state, a, A);
          g = wa / (wa + weight(state, b, B));
        }
        if (oa && !ob && g > 0) g = Math.min(g, SOLID.outGive);
        else if (ob && !oa && g < 1) g = Math.max(g, 1 - SOLID.outGive);
      }
      wake(N, a, A, i);
      wake(N, b, B, j);
      const H = HITS[hits] || (HITS[hits] = { a: null, b: null, E: null, nx: 0, ny: 0, g: 0, gap: 0, d: 0, min: 0, over: 0, took: 0 });
      hits++;
      H.a = a;
      H.b = b;
      H.E = E;
      H.nx = nx;
      H.ny = ny;
      H.g = g;
      H.gap = gap;
      H.d = d;
      // Least speed apart that keeps them out of each other.
      const room = dx * nx + dy * ny - gap;
      H.min = room >= 0 ? -room / dt : Math.min(SOLID.pushMost, -room * SOLID.push);
      H.over = room < 0 ? -room : 0;
      const close = -(wx * nx + wy * ny);
      H.took = H.min + close;
      A.touch++;
      B.touch++;
      if (E.fresh || (t - E.last > SOLID.part && close > SOLID.felt)) strike(state, H, close, wx, wy, w2, oa || ob, how);
      E.fresh = false;
      E.last = t;
      // Held up against him.
      if (close > 0.5 || E.held > 0) E.held = close > 0.08 ? E.held + dt : Math.max(0, E.held - dt * 0.5);
      if (E.slip && E.held > 0.03 && !oa && !ob) workRound(H, close, dt);
      if (E.held > SOLID.stuck && E.slip) E.sq = Math.min(1, E.sq + 4 * dt);
      else if (E.sq > 0) E.sq = Math.max(0, E.sq - dt);
      if (E.sq > 0) {
        if (g > 0.3 && E.sq > A.turn) A.turn = E.sq;
        if (g < 0.7 && E.sq > B.turn) B.turn = E.sq;
      }
    }
  }

  for (let k = 0; k < (hits > 1 ? SOLID.passes : 1); k++) {
    let any = false;
    for (let q = 0; q < hits; q++) {
      const H = HITS[k & 1 ? hits - 1 - q : q];
      const a = H.a;
      const b = H.b;
      const add = H.min - ((b.vx - a.vx) * H.nx + (b.vy - a.vy) * H.ny);
      if (add <= 1e-6) continue;
      any = true;
      const ka = add * H.g;
      const kb = add - ka;
      a.vx -= H.nx * ka;
      a.vy -= H.ny * ka;
      b.vx += H.nx * kb;
      b.vy += H.ny * kb;
    }
    if (!any) break;
  }
  for (let q = 0; q < hits; q++) {
    const H = HITS[q];
    const a = H.a;
    const b = H.b;
    // What velocity left over in a crowd comes out a little at a time.
    if (H.over > 0.04 || hits > 1) {
      const over = H.gap - ((b.x - a.x + (b.vx - a.vx) * dt) * H.nx + (b.y - a.y + (b.vy - a.vy) * dt) * H.ny);
      if (over > 0.03) {
        const m = Math.min(over - 0.03, SOLID.nudge * dt);
        a.x -= H.nx * m * H.g;
        a.y -= H.ny * m * H.g;
        b.x += H.nx * m * (1 - H.g);
        b.y += H.ny * m * (1 - H.g);
      }
    }
    if (SOLID.escape && H.E.free && H.took > 0.04) {
      // Whoever was pushing into the other and is going nowhere.
      const ia = H.E.i;
      const ib = H.E.j;
      const pa = VX[ia] * H.nx + VY[ia] * H.ny;
      const pb = -(VX[ib] * H.nx + VY[ib] * H.ny);
      if (H.g > 0.15 && pa > 0.05 && a.vx * a.vx + a.vy * a.vy < 4 && a.solid.out <= 0) holdUp(state, a, a.solid, H.nx * H.took, H.ny * H.took);
      if (H.g < 0.85 && pb > 0.05 && b.vx * b.vx + b.vy * b.vy < 4 && b.solid.out <= 0) holdUp(state, b, b.solid, -H.nx * H.took, -H.ny * H.took);
    }
    H.a = H.b = H.E = null;
  }

  const M = N.meets;
  for (let k = M.length - 1; k >= 0; k--) {
    const E = M[k];
    const idle = t - E.last;
    if (idle <= SOLID.part) continue;
    if (E.rec >= 0) {
      state.bumps[E.rec].t1 = Math.max(state.bumps[E.rec].t0, E.last);
      E.rec = -1;
      E.recT = E.last;
    }
    E.held = 0;
    E.sq = 0;
    E.fresh = true;
    if (idle > SOLID.again && t - E.seen > SOLID.part) {
      M[k] = M[M.length - 1];
      M.pop();
    }
  }
}

// Whether another part has already recorded these two meeting.
function noted(state, a, b) {
  const L = state.bumps;
  for (let k = L.length - 1; k >= 0 && k >= L.length - 16; k--) {
    const r = L[k];
    if (((r.a === a.id && r.b === b.id) || (r.a === b.id && r.b === a.id)) && (r.t1 == null || r.t1 > state.t - SOLID.again)) return true;
  }
  return false;
}

// The first touch of an encounter.
function strike(state, H, close, wx, wy, w2, leaving, how) {
  if (close <= 0.05) return;
  const { a, b, nx, ny, g, E } = H;
  const A = a.solid;
  const B = b.solid;
  const kind = E.kind;
  const soft = leaving ? 0 : E.soft;
  const ax0 = a.vx, ay0 = a.vy, bx0 = b.vx, by0 = b.vy;
  const rel = Math.sqrt(w2);
  const square = close / rel; // 1 head on, 0 grazing
  const tx = -ny;
  const ty = nx;
  const vt = wx * tx + wy * ty;
  const sg = Math.abs(vt) > 0.2 ? (vt < 0 ? -1 : 1) : (A.i + B.i) & 1 ? 1 : -1;
  E.side = sg;
  if (soft <= 0 && (kind === "" || leaving)) return;
  // Along the normal.
  const out = Math.min(SOLID.knockMost, close * SOLID.bounce * soft);
  const jn = close + out;
  // Across it.
  const jt = Math.min(Math.abs(vt), SOLID.rub * jn * soft) * (vt < 0 ? -1 : 1);
  // Glancing off, each carries on round the other.
  const keep = E.slip ? SOLID.glance * (1 - square) * jn : 0;
  const along = sg * keep - jt;
  a.vx -= nx * jn * g + tx * along * g;
  a.vy -= ny * jn * g + ty * along * g;
  b.vx += nx * jn * (1 - g) + tx * along * (1 - g);
  b.vy += ny * jn * (1 - g) + ty * along * (1 - g);

  if (soft > 0 && close > SOLID.hitFrom) {
    const k = soft * clamp((close - SOLID.hitFrom) / (SOLID.full - SOLID.hitFrom), 0, 1) * (0.5 + 0.5 * square);
    jolt(a, A, k * Math.min(1.4, g * 2), -tx * sg, -ty * sg);
    jolt(b, B, k * Math.min(1.4, (1 - g) * 2), tx * sg, ty * sg);
  }
  if (kind === "" || close < SOLID.felt || E.rec >= 0 || state.t - E.recT < SOLID.again) return;
  if (noted(state, a, b)) {
    E.recT = state.t;
    return;
  }
  const force = clamp((close * (0.6 + 0.4 * square)) / SOLID.full, 0, 1);
  const ca = isCarrier(state, a) && how !== "struggle";
  const cb = isCarrier(state, b) && how !== "struggle";
  const ia = ax0 * nx + ay0 * ny;
  const ib = -(bx0 * nx + by0 * ny);
  const flip = cb || (!ca && ib > ia);
  let kd = kind;
  if (kd == null) {
    const o = ca ? b : a;
    const c = ca ? a : b;
    const r = a.side === "O" ? a : b;
    if ((ca || cb) && (o.side === c.side || o.solid.tie !== null) && close > 1.5) kd = "pile";
    else if (a.side !== b.side && state.phase === "live" && !a.rush && !b.rush && how === "play" && r.y - state.los < 5 && r.y - state.los > -0.5 && r.pos !== "OL") kd = "jam";
    else if (close > SOLID.hard && square > 0.6) kd = "hit";
    else if (square < 0.6 || close < 1.8) kd = "brush";
    else kd = "bump";
  }
  const da = { vx: r3(a.vx - ax0), vy: r3(a.vy - ay0) };
  const db = { vx: r3(b.vx - bx0), vy: r3(b.vy - by0) };
  const at = H.d * (A.r / (A.r + B.r));
  E.rec = state.bumps.length;
  state.bumps.push({
    a: flip ? b.id : a.id, b: flip ? a.id : b.id, t0: state.t, t1: null, kind: kd,
    x: r3(a.x + nx * at), y: r3(a.y + ny * at),
    nx: r3(flip ? -nx : nx), ny: r3(flip ? -ny : ny),
    close: r3(close), force: r3(force),
    da: flip ? db : da, db: flip ? da : db,
  });
}

function jolt(p, s, k, tx, ty) {
  if (k <= 0.04 || s.fixed || s.rail) return;
  k = Math.min(1, k);
  const keep = 1 - SOLID.cost * k;
  p.vx = p.vx * keep + tx * SOLID.knock * k;
  p.vy = p.vy * keep + ty * SOLID.knock * k;
  s.shake = Math.max(s.shake, 0.3 + 0.7 * k);
  s.cap = Math.max(1.5, len(p.vx, p.vy)) + 0.5;
}

// Held up against another, a man works round him on the side he chose.
function workRound(H, push, dt) {
  const { a, b, nx, ny, g, E } = H;
  const tx = -ny;
  const ty = nx;
  if (E.side === 0) {
    const vt = (b.vx - a.vx) * tx + (b.vy - a.vy) * ty;
    E.side = Math.abs(vt) > 0.3 ? (vt < 0 ? -1 : 1) : (E.i * 7 + E.j) & 1 ? 1 : -1;
  }
  const vt = ((b.vx - a.vx) * tx + (b.vy - a.vy) * ty) * E.side;
  const want = Math.min(SOLID.slide, 0.5 + Math.max(0, push) * 0.8 + E.held * 3);
  if (vt >= want) return;
  const add = Math.min(want - vt, 16 * dt) * E.side;
  a.vx -= tx * add * g;
  a.vy -= ty * add * g;
  b.vx += tx * add * (1 - g);
  b.vy += ty * add * (1 - g);
}

// Closes whatever is still open at the whistle.
export function endSolid(state) {
  const N = state.solidNow;
  if (N) {
    for (const E of N.meets) if (E.rec >= 0 && state.bumps[E.rec]) state.bumps[E.rec].t1 = Math.min(state.t, Math.max(E.last, state.bumps[E.rec].t0));
    for (const W of N.ways) endWay(state, W);
    N.meets.length = 0;
    N.ways.length = 0;
    if (N.live) {
      N.live.length = 0;
      N.no.length = 0;
      N.ph = "";
    }
    for (const p of state.offense) rest(p);
    for (const p of state.defense) rest(p);
  }
  for (const L of [state.bumps, state.swerves]) for (const r of L) if (r.t1 == null || r.t1 > state.t) r.t1 = state.t;
  endFights(state);
}
function rest(p) {
  const s = p.solid;
  if (!s) return;
  s.on = false;
  s.live = false;
  s.of = null;
  s.side = 0;
  s.sx = s.sy = s.dvx = s.dvy = 0;
  s.rest = 0;
  s.still = false;
  s.shake = 0;
  s.touch = 0;
  s.pin = 0;
  s.out = 0;
  s.lx = s.ix = p.vx;
  s.ly = s.iy = p.vy;
}

// For a mover that sets velocity straight from a planned path: marks `p`
// as following one and returns the offset to add to the path's point.
//   const o = onRail(p); follow(p, x + o.ox, y + o.oy, dt);
export function onRail(p) {
  const s = p.solid;
  if (!s) return NO_SHIFT;
  s.rail = true;
  return s;
}
const NO_SHIFT = { ox: 0, oy: 0 };
