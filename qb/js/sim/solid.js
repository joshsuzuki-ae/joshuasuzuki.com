// Every player has a solid body. After everyone has chosen how to move this
// step and before anyone moves, men steer round each other and those who
// meet trade momentum by mass. Records go to state.bumps and state.swerves
// (readers in solid-read.js).

import { fightStep, endFights } from "./line-fight.js";
import { carryLaneStep } from "./carry-lanes.js";
import { rulesStep, settlePair, rulesNow, createPair, clearPair, noteTies, standing, firmness, isCarrier, bound, goalOf, homes, findsHome, wayShare, keepsShare, holdGap, freshAt, ROLE, RUB, rubs, aheadOn, manOf } from "./solid-rules.js";
import { bulkOf } from "./solid-read.js";
import { cos, sin } from "./math.js";
import { FIELD_WIDTH } from "./field.js";

export const SOLID = {
  on: true,
  // Seeing it coming.
  steer: true,
  look: 0.8, // seconds ahead a crossing is seen
  every: 8, // steps between looks over the whole field, for crossings and for pairs that may meet
  slack: 0.3, // yards allowed for a change of course between two such looks
  pace: 4, // steps between fresh sums of how hard each swerve pushes
  refuse: 40, // steps before a pair that would not steer round each other is asked again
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
  gather: 4, // yd/s under which a man checking his pace still gathers speed
  // Meeting.
  bounce: 0.12, // restitution
  rub: 0.25, // friction
  glance: 0.5, // share of the speed a glancing touch takes that goes on along the other man
  hitFrom: 3, // yd/s of closing speed from which a touch costs speed
  hard: 6.5, // and from which it is a hit
  full: 11, // closing speed of force 1
  cost: 0.3, // share of speed a full hit costs
  knock: 1.6, // yd/s a full hit throws the lighter man off his line
  shove: 2, // most yd/s a touch drives a man back beyond stopping him, where the other can take the rest
  most: 3.5, // most yd/s one touch changes a man's velocity by, unless stopping takes more
  recover: 0.4, // seconds a full hit takes to shake off
  daze: 0.75, // share of his own steering lost at the moment of a full hit
  // Keeping apart.
  push: 8, // yd/s apart per yard of overlap
  pushMost: 2.2,
  nudge: 0.6, // most yd/s of overlap taken out by moving him outright
  passes: 4,
  ask: 32, // steps a pair's rule is kept while nothing about either changes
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
  // `marked`, `bk`, `from`, `bph`, `bhow`, `tied` belong to noteTies.
  const N = (state.solidNow = { n: 0, ways: [], meets: [], live: [], no: [], era: 0, ph: "", how: "", key: 0, marked: [], bk: [], from: 0, bph: "", bhow: "", rad: [], big: 0, watch: [], next: 0, tied: [], line: [], men: [...state.offense, ...state.defense] });
  for (let i = 0; i < N.men.length; i++) {
    const p = N.men[i];
    const r = body(p, i).r;
    N.rad.push(r);
    N.tied.push(-1);
    N.line.push(p.pos === "OL" ? 1 : 0);
    if (r > N.big) N.big = r;
  }
}

// What the solver keeps on each man, and what others may set there. Keys
// copy every snap many times over, so this stays short.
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
    // Read by others.
    ox: 0, oy: 0, // yards off the line he would have run
    sx: 0, sy: 0, // yd/s of that being added now by steering
    dvx: 0, dvy: 0, // yd/s the solver changed his velocity by this step
    of: null, side: 0, // whom he is steering round, and to which side
    shake: 0, // 0..1 how shaken by a hit
    touch: 0, // bodies he touches
    turn: 0, // 0..1 shoulders turned to squeeze by
    tie: null, was: null, seek: null, role: 0,
    // Own, which other parts read or reset too. Keep these here.
    lx: p.vx, ly: p.vy, // velocity left with
    on: false, // in a swerve or coming out of one
    still: false, // stepped aside from a stand
    rest: 0, // seconds since he got past
    lead: false, // being led back to his line
    cap: 0, // yd/s he may run at while shaken
    // The rest, made the first time he swerves or is held up.
    w: null,
  };
  return p.solid;
}

function work(s) {
  return s.w || (s.w = {
    ix: 0, iy: 0, // velocity he means
    hx: 0, hy: 1, rv: 0, // his line while swerving
    keep: 0.5, own: false, rub: false,
    tx: 0, ty: 0, busy: 0, // where his swerves push him
    pin: 0, // seconds he has been pinned
    out: 0, // seconds left of working free
    px: 0, py: 0, pt: -9, // where and when last pinned
    gx: 0, gy: 0, // the way he has been pushing
    ex: 0, ey: 0, // the way out
  });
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
const X = new Float64Array(CAP), Y = new Float64Array(CAP), VX = new Float64Array(CAP), VY = new Float64Array(CAP);
const CX = new Float64Array(CAP), CY = new Float64Array(CAP); // velocity as it stands
const IX = new Float64Array(CAP), IY = new Float64Array(CAP);
const RAD = new Float64Array(CAP);
const ORD = new Int32Array(CAP);
const SX = new Float64Array(CAP), SY = new Float64Array(CAP); // in that order
const TIED = new Int32Array(CAP);
const CAN = new Int32Array(CAP);
const SIG = new Int32Array(CAP).fill(-1);
const IN = new Int32Array(CAP); // 1 once read in, 2 once awake, 3 left out
const GOT = new Int32Array(CAP); // men read in on a step between looks
const FOUND = new Int32Array(CAP * 8), SEEN = new Float64Array(CAP * 8); // pairs a look found
const HITS = [];
let count = 0;
let sorted = 0; // how many ORD holds; only a place to start sorting from
let asks = -1; // rulesNow() for this call
let got = -1; // how many GOT holds; -1 when everyone is in
let MEN = null, RADS = null;

function askFor(state, i, j, how) {
  if (asks < 0) asks = rulesNow(state, how);
  clearPair(PAIR, RAD[i] + RAD[j]);
  return settlePair(state, MEN[i], MEN[j], how, PAIR, asks);
}
function sigOf(state, i) {
  let k = SIG[i];
  if (k < 0) {
    const p = MEN[i];
    k = SIG[i] = standing(state, p, p.solid, state.solidNow.tied[i]);
  }
  return k;
}

const weight = (state, p, s) => (s.fixed ? 0 : 1 / (s.mass * s.firm * firmness(state, p)));

function wake(N, s, i) {
  if (IN[i] === 2) return;
  IN[i] = 2;
  s.lx = VX[i];
  s.ly = VY[i];
  N.live.push(i);
}

// What about the play makes every rule be asked afresh.
function keyOf(state) {
  const q = state.qbBody;
  return (state.tackle ? 1 : 0) + (state.qbRunner ? 2 : 0) + (state.scramble ? 4 : 0) + (q && q.on ? 8 : 0) + (q && q.back ? 16 : 0);
}

function collide(state, dt, how) {
  const N = state.solidNow;
  const n = N.rad.length;
  if (n > CAP) return;
  const now = ++N.n;
  let full = now >= N.next;
  if (!full && (N.ph !== state.phase || N.how !== how)) full = true;
  const L = N.live;
  if (!full && N.watch.length === 0 && L.length === 0 && N.ways.length === 0) return;
  count = n;
  asks = -1;
  MEN = N.men;
  RADS = N.rad;
  if (full) {
    const key = keyOf(state);
    if (N.ph !== state.phase || N.how !== how || N.key !== key) {
      N.ph = state.phase;
      N.how = how;
      N.key = key;
      N.era = now;
    }
    got = -1;
    gather(MEN, RADS, N.tied, n);
  } else {
    got = 0;
    for (let k = 0; k < L.length; k++) fetch(L[k]);
  }
  for (let k = 0; k < L.length; k++) {
    const i = L[k];
    const p = MEN[i];
    const s = p.solid;
    if (IN[i] === 3) {
      lose(state, N, s, i);
      L[k] = L[L.length - 1];
      L.pop();
      k--;
      continue;
    }
    IN[i] = 2;
    if (s.shake > 0) shaken(p, s, dt);
    if (s.on) {
      if (s.w === null) rest(p);
      else intent(p, s, dt);
    }
    if (s.w !== null && s.w.out > 0) workFree(state, p, s, dt, how);
    if (s.touch !== 0) s.touch = 0;
  }

  if (full) {
    order(n);
    if (SOLID.steer) scan(state, N, n, how);
  }
  if (SOLID.steer && (N.ways.length || L.length)) {
    if (N.ways.length && (full || now % SOLID.pace === 0)) swerve(state, N, dt, how, full);
    for (let k = 0; k < L.length; k++) {
      const i = L[k];
      const p = MEN[i];
      const s = p.solid;
      if (s.on) {
        if (s.w.busy === 0 && !s.still && !s.rail && findsHome(state, p)) finish(s);
        else if (s.w.rub) rubDrive(p, s, dt);
        else drive(p, s, dt);
      }
      CX[i] = p.vx;
      CY[i] = p.vy;
    }
  } else {
    for (let k = 0; k < L.length; k++) {
      const i = L[k];
      CX[i] = MEN[i].vx;
      CY[i] = MEN[i].vy;
    }
  }
  if (full) {
    // Looks fall on the same steps whatever came between.
    const left = SOLID.every - ((now - 1) % SOLID.every);
    N.next = now + left;
    if (N.meets.length) forget(state, N.meets);
    survey(state, N, n, left * dt, dt, how);
  }
  if (N.watch.length) meet(state, N, dt, how);
  if (L.length) after(state, L, dt, how);
  if (got < 0) {
    for (let i = 0; i < n; i++) {
      SIG[i] = -1;
      IN[i] = 0;
    }
  } else {
    for (let k = 0; k < got; k++) {
      SIG[GOT[k]] = -1;
      IN[GOT[k]] = 0;
    }
  }
  MEN = RADS = null;
}

function after(state, L, dt, how) {
  for (let k = L.length - 1; k >= 0; k--) {
    const i = L[k];
    const p = MEN[i];
    const s = p.solid;
    const w = s.w;
    const vx = p.vx;
    const vy = p.vy;
    const dvx = vx - VX[i];
    const dvy = vy - VY[i];
    if (s.dvx !== dvx) s.dvx = dvx;
    if (s.dvy !== dvy) s.dvy = dvy;
    s.lx = vx;
    s.ly = vy;
    if (s.on) {
      if (s.turn > 0 && s.touch === 0) s.turn = Math.max(0, s.turn - 2 * dt);
      // A touch moves him, and what he means with it.
      if (w.rub && s.touch !== 0) {
        w.ix = vx - s.sx;
        w.iy = vy - s.sy;
      }
      if (w.pin > 0) pinned(state, p, s, i, dt, how);
      continue;
    }
    if (s.ox !== 0 || s.oy !== 0) s.ox = s.oy = 0;
    const out = w !== null && w.out > 0;
    if (s.turn > 0 && s.touch === 0 && !out) s.turn = Math.max(0, s.turn - 2 * dt);
    if (w !== null && (w.pin > 0 || out)) pinned(state, p, s, i, dt, how);
    if (s.touch === 0 && s.shake <= 0 && s.turn <= 0 && (w === null || (w.pin <= 0 && w.out <= 0)) && dvx === 0 && dvy === 0) {
      L[k] = L[L.length - 1];
      L.pop();
    }
  }
}

// False for NaN and infinities.
const finite = (v) => v - v === 0;

function gather(men, rad, tied, n) {
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const p = men[i];
    const x = p.x;
    const y = p.y;
    const vx = p.vx;
    const vy = p.vy;
    X[i] = x;
    Y[i] = y;
    CX[i] = VX[i] = vx;
    CY[i] = VY[i] = vy;
    RAD[i] = rad[i];
    TIED[i] = tied[i];
    IN[i] = 1;
    sum += x + y + vx + vy;
  }
  if (!finite(sum)) for (let i = 0; i < n; i++) if (!finite(X[i] + Y[i] + VX[i] + VY[i])) aside(i);
}

function fetch(i) {
  if (IN[i] !== 0) return;
  const p = MEN[i];
  GOT[got++] = i;
  IN[i] = 1;
  const x = p.x;
  const y = p.y;
  const vx = p.vx;
  const vy = p.vy;
  X[i] = x;
  Y[i] = y;
  CX[i] = VX[i] = vx;
  CY[i] = VY[i] = vy;
  RAD[i] = RADS[i];
  if (!finite(x + y + vx + vy)) aside(i);
}

// A man whose place or pace is no number is left out of everything, so
// that it spreads to nobody else.
function aside(i) {
  IN[i] = 3;
  X[i] = 1e6 + 100 * i;
  Y[i] = 1e6;
  CX[i] = VX[i] = CY[i] = VY[i] = 0;
}
function lose(state, N, s, i) {
  const W = N.ways;
  for (let k = W.length - 1; k >= 0; k--) {
    if (W[k].i !== i && W[k].j !== i) continue;
    endWay(state, W[k]);
    W.splice(k, 1);
  }
  rest(MEN[i]);
  s.lx = s.ly = 0;
}

// Everyone, for what looks round a man between looks.
function everyone() {
  if (got < 0) return;
  for (let i = 0; i < count; i++) fetch(i);
}

// In order across the field, and by index where level, so that where the
// sorting starts from makes no difference.
function order(n) {
  if (sorted !== n) {
    for (let i = 0; i < n; i++) ORD[i] = i;
    sorted = n;
  }
  for (let i = 1; i < n; i++) {
    const k = ORD[i];
    const x = X[k];
    let j = i - 1;
    while (j >= 0 && (X[ORD[j]] > x || (X[ORD[j]] === x && ORD[j] > k))) {
      ORD[j + 1] = ORD[j];
      j--;
    }
    ORD[j + 1] = k;
  }
  for (let i = 0; i < n; i++) {
    SX[i] = X[ORD[i]];
    SY[i] = Y[ORD[i]];
  }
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
const canLeave = (p, s) => !(s.fixed || s.rail || s.tie !== null || p.down > 0 || s.role === ROLE.held || s.role === ROLE.rail);

// The solver took (ux, uy) out of what he meant to do.
function holdUp(state, p, s, ux, uy) {
  if (!canLeave(p, s)) return;
  work(s);
  if (s.w.pin <= 0) {
    s.w.pin = 1e-3;
    s.w.px = p.x;
    s.w.py = p.y;
    s.w.gx = s.w.gy = 0;
  }
  s.w.pt = state.t;
  s.w.gx = s.w.gx * 0.9 + ux;
  s.w.gy = s.w.gy * 0.9 + uy;
}

function pinned(state, p, s, i, dt, how) {
  if (s.w.out > 0) {
    s.w.out -= dt;
    const dx = p.x - s.w.px;
    const dy = p.y - s.w.py;
    if (s.w.out <= 0 || !canLeave(p, s) || (s.touch === 0 && dx * dx + dy * dy > 1.4)) {
      s.w.out = 0;
      s.w.pin = 0;
    }
    return;
  }
  const dx = p.x - s.w.px;
  const dy = p.y - s.w.py;
  if (dx * dx + dy * dy > SOLID.pinMove * SOLID.pinMove || !canLeave(p, s)) {
    s.w.pin = 0;
    return;
  }
  const idle = state.t - s.w.pt;
  if (idle > SOLID.pinWait) {
    s.w.pin = 0;
    return;
  }
  // Left standing beside a body after a push, with somewhere to be.
  if (idle > 0.1 && !(s.touch > 0 || beside(i))) {
    s.w.pin = Math.max(0, s.w.pin - dt);
    return;
  }
  s.w.pin += dt;
  if (s.w.pin < SOLID.pin) return;
  const goal = goalOf(state, p, how, GOAL);
  if (!goal && idle > 0.1) {
    s.w.pin = 0;
    return;
  }
  let gx = goal ? GOAL.x - p.x : s.w.gx;
  let gy = goal ? GOAL.y - p.y : s.w.gy;
  const g = len(gx, gy);
  if (!(g >= 1e-4) || !finite(g)) {
    s.w.pin = 0;
    return;
  }
  gx /= g;
  gy /= g;
  leave(state, p, s, i, gx, gy);
}

function beside(i) {
  const x = X[i];
  const y = Y[i];
  for (let j = 0; j < count; j++) {
    if (j === i) continue;
    const q = MEN[j];
    const dx = q.x - x;
    if (dx > 1.3 || dx < -1.3) continue;
    const dy = q.y - y;
    if (dx * dx + dy * dy < 1.7) return true;
  }
  return false;
}

// Ways out tried, as turns off the way he wants: cos, sin, cost.
const TRIES = [[1, 0, 0], [0.82, 0.57, 0.25], [0.82, -0.57, 0.25], [0.42, 0.91, 0.6], [0.42, -0.91, 0.6], [-0.17, 0.98, 1.1], [-0.17, -0.98, 1.1]];

function leave(state, p, s, i, gx, gy) {
  everyone();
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
      s.w.ex = ux;
      s.w.ey = uy;
    }
  }
  s.w.out = SOLID.out;
  s.w.px = p.x;
  s.w.py = p.y;
  s.shake = 0;
  if (s.on) finish(s);
}

function workFree(state, p, s, dt, how) {
  if (!canLeave(p, s)) return;
  // Bending back toward where he means to go as he clears.
  if (s.touch === 0 && goalOf(state, p, how, GOAL) && finite(GOAL.x + GOAL.y)) {
    const gx = GOAL.x - p.x;
    const gy = GOAL.y - p.y;
    const g = len(gx, gy) || 1;
    const ex = s.w.ex + (gx / g) * 3 * dt;
    const ey = s.w.ey + (gy / g) * 3 * dt;
    const e = len(ex, ey) || 1;
    s.w.ex = ex / e;
    s.w.ey = ey / e;
  }
  const have = p.vx * s.w.ex + p.vy * s.w.ey;
  const want = Math.max(have, SOLID.outPace);
  let cx = s.w.ex * want - p.vx;
  let cy = s.w.ey * want - p.vy;
  const c = len(cx, cy);
  const lim = SOLID.outAcc * dt;
  if (c > lim) {
    cx *= lim / c;
    cy *= lim / c;
  }
  p.vx += cx;
  p.vy += cy;
  s.turn = Math.min(1, s.turn + 5 * dt);
}

// ------------------------------------------------------------ steering

// The velocity he means to have, without the swerve laid over it.
function intent(p, s, dt) {
  if (s.w.rub) return rubIntent(p, s);
  if (s.rail) {
    s.w.ix = p.vx;
    s.w.iy = p.vy;
    const v = len(p.vx, p.vy);
    if (v > 1) {
      s.w.hx = p.vx / v;
      s.w.hy = p.vy / v;
    }
    s.w.rv = v;
    return;
  }
  if (s.still) {
    s.w.ix = 0;
    s.w.iy = 0;
    return;
  }
  const along = (p.vx - s.lx) * s.w.hx + (p.vy - s.ly) * s.w.hy;
  const f = p.vx * s.w.hx + p.vy * s.w.hy;
  const sf = s.sx * s.w.hx + s.sy * s.w.hy;
  if (sf > -0.05) s.w.rv = Math.max(0, f);
  else if (f > s.w.rv) s.w.rv = f;
  else if (along < 0) s.w.rv = Math.max(0, s.w.rv + along);
  else if (s.w.rv < SOLID.gather && along > 0.5 * dt) s.w.rv = Math.min(SOLID.gather, s.w.rv + along);
  else if (along < 0.5 * dt) s.w.rv = Math.max(f, s.w.rv - 6 * dt); // his legs no longer push on
  s.w.ix = s.w.hx * s.w.rv;
  s.w.iy = s.w.hy * s.w.rv;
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
function refuse(N, key, steps = SOLID.refuse) {
  if (steps <= SOLID.every) return;
  const R = N.no;
  for (let k = R.length - 2; k >= 0; k -= 2) {
    if (R[k] === key || R[k + 1] <= N.n) {
      R[k] = key;
      R[k + 1] = N.n + steps;
      return;
    }
  }
  R.push(key, N.n + steps);
}

// Pairs whose courses cross within `look`, into FOUND. Numbers only, here
// and in nearing(), so that these loops stay quick whatever the men are.
function crossings(n, look, least, see, most) {
  let lo = 1e9;
  for (let k = 0; k < n; k++) if (IX[k] < lo) lo = IX[k];
  const far = 1 + 18 * look;
  let c = 0;
  for (let x = 0; x < n; x++) {
    const i0 = ORD[x];
    const ax = SX[x];
    const ay = SY[x];
    const avx = IX[i0];
    const avy = IY[i0];
    const ca = CAN[i0];
    // Nobody further across can close in time.
    const reach = Math.min(far, most + Math.max(0, avx - lo) * look);
    for (let y = x + 1; y < n; y++) {
      const dx = SX[y] - ax;
      if (dx > reach) break;
      const j0 = ORD[y];
      const wx = IX[j0] - avx;
      if (dx + wx * look > most) continue;
      if (ca !== 2 && CAN[j0] !== 2) continue;
      const dy = SY[y] - ay;
      const wy = IY[j0] - avy;
      if (dy > most ? dy + wy * look > most : dy < -most && dy + wy * look < -most) continue;
      const w2 = wx * wx + wy * wy;
      if (w2 < least) continue;
      const tc = -(dx * wx + dy * wy) / w2;
      if (tc <= 0.08 || tc > look) continue;
      const mx = dx + wx * tc;
      const my = dy + wy * tc;
      const g = RAD[i0] + RAD[j0] + see;
      if (mx * mx + my * my > g * g) continue;
      if (c < FOUND.length) FOUND[c++] = i0 < j0 ? i0 * CAP + j0 : j0 * CAP + i0;
    }
  }
  return c;
}

function scan(state, N, n, how) {
  // Before the catch two men of the trenches never steer round each other.
  const pocket = how === "play" && (N.ph === "live" || N.ph === "air") && N.key === 0 && !state.screen && !state.runFit && !state.solidBare;
  const line = N.line;
  if (N.n === 1) for (let k = 0; k < n; k++) if (MEN[k].rush) line[k] = 2;
  for (let k = 0; k < n; k++) {
    IX[k] = VX[k];
    IY[k] = VY[k];
    if (!pocket) CAN[k] = TIED[k] >= 0 ? 0 : 2;
    else CAN[k] = TIED[k] >= 0 || line[k] === 1 || (line[k] === 2 && inRush(MEN[k])) ? 3 : 2;
  }
  const L = N.live;
  for (let k = 0; k < L.length; k++) {
    const i = L[k];
    const s = MEN[i].solid;
    if (s.on) {
      IX[i] = s.w.ix;
      IY[i] = s.w.iy;
    }
  }
  const see = SOLID.see + (N.ph === "air" ? 0.05 : 0);
  const c = crossings(n, SOLID.look, SOLID.least * SOLID.least, see, 2 * N.big + see);
  for (let k = 0; k < c; k++) {
    const key = FOUND[k];
    const i = key >> 6;
    const j = key & 63;
    if (refused(N, key) || wayOf(N, i, j)) continue;
    if (!plan(state, N, i, j, how, false)) refuse(N, key);
  }
  if (pocket && N.ph === "live" && RUB.on) scanRubs(state, N, how);
}

// ------------------------------------------------------------ rubs

// Where the receiver will be from the defender every STEP_T seconds, and
// when they come nearest. Scratch for one call only.
const TRK = 14;
const STEP_T = 0.1;
const RX = new Float64Array(TRK + 1), RY = new Float64Array(TRK + 1);
let trkN = 0, nearT = 0, nearK = 1;

// Crossings of a man defender with a route that two straight courses miss.
function scanRubs(state, N, how) {
  const C = state.spacing;
  if (!C || C.off || !state.receivers) return;
  const far = 10 * RUB.look;
  for (let k = 0; k < C.men.length; k++) {
    const d = C.men[k];
    const D = d.solid;
    if (!D || C.recs[k].on === null || (D.on && D.of !== null) || IN[D.i] === 3) continue;
    for (let m = 0; m < state.receivers.length; m++) {
      const r = state.receivers[m];
      const dx = r.x - d.x;
      const dy = r.y - d.y;
      if (dx > far || dx < -far || dy > far || dy < -far || !r.solid || IN[r.solid.i] === 3) continue;
      const wx = r.vx - d.vx;
      const wy = r.vy - d.vy;
      const w2 = wx * wx + wy * wy;
      if (w2 < 4) continue;
      const tc = clamp(-(dx * wx + dy * wy) / w2, 0, RUB.look);
      const mx = dx + wx * tc;
      const my = dy + wy * tc;
      if (mx * mx + my * my > RUB.wide * RUB.wide || !rubs(state, d, r)) continue;
      const i = Math.min(D.i, r.solid.i);
      const j = Math.max(D.i, r.solid.i);
      if (refused(N, i * CAP + j) || wayOf(N, i, j)) continue;
      if (!plan(state, N, i, j, how, true)) refuse(N, i * CAP + j);
      if (D.on && D.of !== null) break;
    }
  }
}

// The receiver on his route, the defender on his way and then with his man.
function track(state, d, r, vx, vy, T) {
  trkN = Math.min(TRK, Math.ceil(T / STEP_T));
  const m = RUB.follow > 0 ? manOf(state, d) : null;
  RX[0] = r.x - d.x;
  RY[0] = r.y - d.y;
  let x = d.x, y = d.y, mx = m ? m.x : 0, my = m ? m.y : 0;
  for (let k = 1; k <= trkN; k++) {
    const t = k * STEP_T;
    let ux = vx, uy = vy;
    if (m) {
      const q = aheadOn(state, m, t);
      const f = RUB.follow * Math.min(1, t / 0.5);
      ux += ((q.x - mx) / STEP_T - vx) * f;
      uy += ((q.y - my) / STEP_T - vy) * f;
      mx = q.x;
      my = q.y;
    }
    x += ux * STEP_T;
    y += uy * STEP_T;
    const q = aheadOn(state, r, t);
    RX[k] = q.x - x;
    RY[k] = q.y - y;
  }
}

// Nearest they come when he steps aside along (ex, ey) at u yd/s, from
// u0, for `hold` seconds.
function nearest(ex, ey, u0, u, hold) {
  let best = 1e9, px = RX[0], py = RY[0], o = 0, v = u0;
  const dv = RUB.acc * STEP_T;
  for (let k = 1; k <= trkN; k++) {
    const v1 = v + clamp((k * STEP_T <= hold + STEP_T ? u : 0) - v, -dv, dv);
    o += (v + v1) * 0.5 * STEP_T;
    v = v1;
    const qx = RX[k] - ex * o, qy = RY[k] - ey * o;
    const sx = qx - px, sy = qy - py;
    const s2 = sx * sx + sy * sy;
    const f = s2 > 1e-9 ? clamp(-(px * sx + py * sy) / s2, 0, 1) : 0;
    const cx = px + sx * f, cy = py + sy * f;
    const c2 = cx * cx + cy * cy;
    if (c2 < best) {
      best = c2;
      nearT = (k - 1 + f) * STEP_T;
      nearK = k;
    }
    px = qx;
    py = qy;
  }
  return Math.sqrt(best);
}

// The least step aside that clears `clear`, or -1 when none does.
function least(ex, ey, u0, clear, hold) {
  let lo = 0;
  for (let k = 1; k <= 5; k++) {
    let hi = (RUB.bend * k) / 5;
    if (nearest(ex, ey, u0, hi, hold) >= clear) {
      for (let n = 0; n < 3; n++) {
        const mid = (lo + hi) / 2;
        if (nearest(ex, ey, u0, mid, hold) >= clear) hi = mid;
        else lo = mid;
      }
      return hi;
    }
    lo = hi;
  }
  return -1;
}

// Picks the side of the route that costs d least, and starts him round.
function planRub(state, N, i, j, d, r, gap) {
  const D = d.solid;
  const vx = meanX(d), vy = meanY(d);
  track(state, d, r, vx, vy, RUB.look + 0.3);
  const miss = nearest(0, 0, 0, 0, 0);
  const tc = nearT;
  if (miss > gap + RUB.see || tc > RUB.look || tc < 0.08) return true;
  const clear = gap + RUB.room;
  const hold = tc + 0.1;
  let wx = RX[nearK] - RX[nearK - 1], wy = RY[nearK] - RY[nearK - 1];
  const w = len(wx, wy);
  if (w < 1e-3) return true;
  wx /= w;
  wy /= w;
  const v = len(vx, vy);
  let low = 1e9, bx = 0, by = 0;
  for (let sg = -1; sg <= 1; sg += 2) {
    const ex = -wy * sg, ey = wx * sg;
    let u = least(ex, ey, 0, clear, hold);
    let cost = u;
    if (u < 0) {
      u = RUB.bend;
      cost = u + 2 + (clear - nearest(ex, ey, 0, u, hold)) * RUB.short;
    }
    if (v > 1) cost += RUB.back * Math.max(0, -(ex * vx + ey * vy) / v) * u;
    const o = u * Math.max(0, tc - u / RUB.acc / 2);
    cost += crowd(D.i, r.solid.i, d.x + vx * tc + ex * o, d.y + vy * tc + ey * o, tc);
    if (cost < low) {
      low = cost;
      bx = ex;
      by = ey;
    }
  }
  const first = D.i === i;
  const side = -vx * by + vy * bx > 0 ? -1 : 1;
  N.ways.push({ i, j, nx: first ? -bx : bx, ny: first ? -by : by, g: first ? 1 : 0, clear, t0: state.t, at: state.t + tc, end: state.t + Math.min(RUB.long, tc + 0.3), look: RUB.look, clear0: 0,
    ax: first ? bx : 0, ay: first ? by : 0, ak: 1, sa: first ? side : 0, bx: first ? 0 : bx, by: first ? 0 : by, bk: 1, sb: first ? 0 : side,
    ra: -1, rb: -1, ma: 0, mb: 0, ka: sigOf(state, i), kb: sigOf(state, j), till: N.n + 32, t: state.t, rub: true });
  if (D.on) finish(D);
  begin(N, d, r, side, 1);
  D.still = false;
  D.w.ix = d.vx;
  D.w.iy = d.vy;
  D.w.rub = true;
  return true;
}

// True when the way round is over.
function rubWay(state, E, d, r, dt) {
  const D = d.solid;
  if (!D.on || D.w === null || !rubs(state, d, r)) return true;
  const left = E.at - state.t;
  const first = E.g === 1;
  const ex = first ? E.ax : E.bx, ey = first ? E.ay : E.by;
  track(state, d, r, D.w.ix, D.w.iy, Math.max(0.3, left + 0.3));
  const u0 = Math.max(0, D.sx * ex + D.sy * ey);
  const hold = Math.max(0.1, left + 0.1);
  const miss = nearest(ex, ey, u0, 0, hold);
  if (left < 0.05 && nearT < 0.05) return true;
  let u = 0;
  if (miss < E.clear) {
    u = least(ex, ey, u0, E.clear, hold);
    if (u < 0) u = RUB.bend;
  }
  D.w.tx = ex * u;
  D.w.ty = ey * u;
  D.w.busy++;
  if (first) {
    E.ma += u0 * dt;
    E.ra = noteWay(state, E, E.ra, d, r, E.sa, E.ma, E.ma + u * Math.max(0, left));
  } else {
    E.mb += u0 * dt;
    E.rb = noteWay(state, E, E.rb, d, r, E.sb, E.mb, E.mb + u * Math.max(0, left));
  }
  return false;
}

// His own steering goes on under the step aside.
function rubIntent(p, s) {
  let cx = p.vx - s.lx, cy = p.vy - s.ly;
  const m = len(s.sx, s.sy);
  if (m > 0.05) {
    // What his legs take back out of the step aside is no change of mind.
    const ux = s.sx / m, uy = s.sy / m;
    const c = cx * ux + cy * uy;
    if (c < 0) {
      cx -= ux * c;
      cy -= uy * c;
    }
  }
  s.w.ix += cx;
  s.w.iy += cy;
}

function rubDrive(p, s, dt) {
  const w = s.w;
  // Past him, his legs carry on from where they are.
  if (w.busy === 0) return finish(s);
  toward(s, w.tx, w.ty, RUB.acc * dt);
  let cx = w.ix + s.sx - p.vx;
  let cy = w.iy + s.sy - p.vy;
  const c = len(cx, cy);
  // Enough to build the step and undo what his legs took out of it.
  const lim = RUB.acc * 3 * dt;
  if (c > lim) {
    cx *= lim / c;
    cy *= lim / c;
  }
  p.vx += cx;
  p.vy += cy;
  // No faster than he can run, or than he meant to.
  const v = len(p.vx, p.vy);
  const top = p.attrs ? p.attrs.speed : 0;
  if (top > 0 && v > top) {
    const most = Math.max(top, len(w.ix, w.iy));
    if (v > most) {
      p.vx *= most / v;
      p.vy *= most / v;
    }
  }
  s.ox += s.sx * dt;
  s.oy += s.sy * dt;
}
const inRush = (p) => !!p.rush && p.rush.phase !== "dropped";

const canSteer = (p) => {
  const s = p.solid;
  return !(s.blind || s.fixed || s.tie !== null || p.down > 0 || s.role === ROLE.held || (s.w !== null && s.w.out > 0));
};
const meanX = (p) => (p.solid.on ? p.solid.w.ix : p.vx);
const meanY = (p) => (p.solid.on ? p.solid.w.iy : p.vy);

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
  const hx = s.on ? s.w.hx : ix / v;
  const hy = s.on ? s.w.hy : iy / v;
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

// `onlyRub`: asked only whether a man defender has a route to get round.
function plan(state, N, i, j, how, onlyRub) {
  const a = MEN[i];
  const b = MEN[j];
  const A = a.solid;
  const B = b.solid;
  if (!canSteer(a) && !canSteer(b)) return false;
  // One detour at a time.
  if ((A.on && A.of !== null) || (B.on && B.of !== null)) return true;
  const R = askFor(state, i, j, how);
  if (!(R.gap > 0) || !R.avoid) return false;
  const g0 = shares(state, a, b, R.give);
  if (g0 < 0) return false;
  const g1 = R.give >= 0 ? wayShare(a, b, g0) : g0;
  if (RUB.on && how === "play" && a.side !== b.side && R.look !== 0) {
    if (g1 === 1 && A.look !== 0 && rubs(state, a, b)) return planRub(state, N, i, j, a, b, R.gap);
    if (g1 === 0 && B.look !== 0 && rubs(state, b, a)) return planRub(state, N, i, j, b, a, R.gap);
  }
  if (onlyRub) return true;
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
  // Not asked again before it can be in sight.
  if (tc > look) {
    refuse(N, i * CAP + j, Math.min(20, Math.floor((tc - look) * 50)));
    return true;
  }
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
    let g = g1;
    moveFor(a, -nx, -ny, D * g, tc, MA, keep);
    moveFor(b, nx, ny, D * (1 - g), tc, MB, keep);
    if (g !== g0 && (g === 0 ? MB.can : MA.can) === 0) {
      g = g0;
      moveFor(a, -nx, -ny, D * g, tc, MA, keep);
      moveFor(b, nx, ny, D * (1 - g), tc, MB, keep);
    }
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
        ra: -1, rb: -1, ma: 0, mb: 0, ka: sigOf(state, i), kb: sigOf(state, j), till: N.n + 32, t: state.t };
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
  work(s);
  wake(N, s, i);
  if (!s.on) {
    const v = len(p.vx, p.vy);
    s.on = true;
    s.still = v < 1.5;
    s.w.rv = v;
    s.w.ix = p.vx;
    s.w.iy = p.vy;
    if (!s.still) {
      s.w.hx = p.vx / v;
      s.w.hy = p.vy / v;
    } else {
      const face = finite(p.facing) ? p.facing : 0;
      s.w.hx = cos(face);
      s.w.hy = sin(face);
      s.w.ix = s.w.iy = 0;
    }
    s.sx = s.sy = 0;
    s.ox = s.oy = 0;
    s.lead = false;
    s.w.own = homes(p);
    s.w.rub = false;
  }
  s.w.keep = keep;
  s.w.busy = 0;
  s.rest = 0;
  s.of = o.id;
  s.side = side;
}

function endWay(state, W) {
  if (W.ra >= 0) state.swerves[W.ra].t1 = state.t;
  if (W.rb >= 0) state.swerves[W.rb].t1 = state.t;
}

function swerve(state, N, dt0, how, full) {
  const W = N.ways;
  const L = N.live;
  const t = state.t;
  for (let k = 0; k < L.length; k++) {
    const w = MEN[L[k]].solid.w;
    if (w !== null && w.busy !== 0) {
      w.tx = w.ty = 0;
      w.busy = 0;
    }
  }
  for (let k = W.length - 1; k >= 0; k--) {
    const E = W[k];
    const a = MEN[E.i];
    const b = MEN[E.j];
    const A = a.solid;
    const B = b.solid;
    const dt = Math.max(dt0, t - E.t);
    E.t = t;
    let done = t > E.end || !finite(a.x + a.y + a.vx + a.vy + b.x + b.y + b.vx + b.vy) || (E.g > 0.02 && !canSteer(a)) || (E.g < 0.98 && !canSteer(b)) || (!E.rub && (turned(a) || turned(b)));
    if (!done && full) {
      const ka = sigOf(state, E.i);
      const kb = sigOf(state, E.j);
      if (N.era === N.n || ka !== E.ka || kb !== E.kb || N.n >= E.till) {
        E.till = N.n + 32;
        E.ka = ka;
        E.kb = kb;
        const R = askFor(state, E.i, E.j, how);
        if (!(R.gap > 0) || !R.avoid) done = true;
      }
    }
    if (E.rub) {
      if (done || (E.g === 1 ? rubWay(state, E, a, b, dt) : rubWay(state, E, b, a, dt))) {
        endWay(state, E);
        W.splice(k, 1);
        if (t > E.end) refuse(N, E.i * CAP + E.j);
      }
      continue;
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
    if (E.g > 0.02 && A.w !== null) {
      const v = (rate * E.g) / E.ak;
      A.w.tx += E.ax * v;
      A.w.ty += E.ay * v;
      A.w.busy++;
      E.ma += Math.max(0, A.sx * E.ax + A.sy * E.ay) * dt;
      E.ra = noteWay(state, E, E.ra, a, b, E.sa, E.ma, E.ma + (Math.max(0, left) * E.g) / E.ak);
    }
    if (E.g < 0.98 && B.w !== null) {
      const v = (rate * (1 - E.g)) / E.bk;
      B.w.tx += E.bx * v;
      B.w.ty += E.by * v;
      B.w.busy++;
      E.mb += Math.max(0, B.sx * E.bx + B.sy * E.by) * dt;
      E.rb = noteWay(state, E, E.rb, b, a, E.sb, E.mb, E.mb + (Math.max(0, left) * (1 - E.g)) / E.bk);
    }
  }
}

// He has cut away onto another line.
function turned(p) {
  const s = p.solid;
  if (!s.on || s.rail) return false;
  const v = len(p.vx, p.vy);
  if (s.still) return len(p.vx - s.sx, p.vy - s.sy) > 1.8;
  return v > 2 && (p.vx * s.w.hx + p.vy * s.w.hy) / v < SOLID.turn;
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
  if (sd === 0) sd = -(o.x - p.x) * s.w.hy + (o.y - p.y) * s.w.hx > 0 ? -1 : 1;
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

function drive(p, s, dt) {
  const w = s.w;
  const busy = w.busy > 0;
  const hx = w.hx;
  const hy = w.hy;
  let tx = 0;
  let ty = 0;
  if (busy) {
    tx = w.tx;
    ty = w.ty;
    if (s.still) {
      const v = len(tx, ty);
      if (v > SOLID.step) {
        tx *= SOLID.step / v;
        ty *= SOLID.step / v;
      }
    } else {
      const most = Math.min(SOLID.bend, Math.max(1.2, s.w.rv * SOLID.bendShare));
      const f = clamp(tx * hx + ty * hy, -s.w.rv * (1 - SOLID.check), 0);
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
    if (sf < -0.02 && f > s.w.rv + sf) f = Math.max(s.w.rv + sf, f - Math.max(SOLID.checkAcc, SOLID.acc) * dt);
    // Bending costs a little of the pace ahead.
    const top = Math.sqrt(Math.max(0, s.w.rv * s.w.rv - (1 - s.w.keep) * l * l));
    if (f > top && Math.abs(sl) > 0.05) f = Math.max(top, f - step);
  } else {
    if (turned(p) || s.w.rv < 1 || s.blind) return finish(s);
    // Let the bend out, and lead him home if his own legs don't.
    const home = ol > 0 ? -1 : 1;
    const want = clamp(-ol * SOLID.back, -SOLID.backMost, SOLID.backMost);
    const own = l - (-s.lx * hy + s.ly * hx); // what his legs did this step
    if (s.rest <= dt * 1.01) s.lead = SOLID.back > 0 && !s.w.own;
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
  s.w.busy = 0;
  s.w.tx = s.w.ty = 0;
  s.ox = s.oy = 0;
}

// ------------------------------------------------------------ meeting

// Yards beyond two bodies' gap inside which a pair is looked at (a rule
// may keep them a little further apart).
const NEAR = 0.06;

// The pair's rule, kept on their encounter for a while.
function ask(state, N, E, how) {
  const i = E.i;
  const j = E.j;
  const R = askFor(state, i, j, how);
  const quiet = R.kind === "";
  E.at = N.n;
  // Not every pair on the same step.
  E.till = N.n + SOLID.ask - ((i + j) % 4);
  E.ka = sigOf(state, i);
  E.kb = sigOf(state, j);
  E.gap = R.gap > 0 ? R.gap : 0;
  E.give = giveOf(state, i, j, R.give >= 0 ? clamp(R.give, 0, 1) : -1);
  E.kind = R.kind == null ? null : R.kind;
  E.soft = R.soft >= 0 ? R.soft : quiet ? 0 : 1;
  E.slip = R.slip === -1 || R.slip === undefined ? !quiet : !!R.slip;
  E.free = R.free === -1 || R.free === undefined ? -1 : R.free ? 1 : 0;
  E.fresh = freshAt(state, MEN[i], MEN[j]);
  E.squeeze = R.squeeze >= 0 ? R.squeeze : SOLID.squeeze;
}

// Whether one pinned against the other may work free.
function freeOf(state, E, how) {
  if (E.free < 0) E.free = bound(state, MEN[E.i], MEN[E.j], how) ? 0 : 1;
  return E.free > 0;
}

const leaving = (p) => p.solid.w !== null && p.solid.w.out > 0;

// Share of a correction man i takes.
function giveOf(state, i, j, give) {
  const A = MEN[i].solid;
  const B = MEN[j].solid;
  if (A.fixed) return 0;
  if (B.fixed) return 1;
  if (give >= 0) return give;
  const wa = weight(state, MEN[i], A);
  return wa / (wa + weight(state, MEN[j], B));
}

let hits = 0;
const WATCH = 4; // numbers kept for each pair watched: key, where kept, reach squared, reach squared with a step's closing

// Pairs that may come within `more` of touching in the next T seconds,
// into FOUND, and how near (squared) into SEEN. Two men in one block count
// only within `held`.
function nearing(n, T, more, big, held) {
  let lo = 1e9;
  for (let i = 0; i < n; i++) if (CX[i] < lo) lo = CX[i];
  let c = 0;
  for (let x = 0; x < n; x++) {
    const i0 = ORD[x];
    const ax = SX[x];
    const ay = SY[x];
    const avx = CX[i0];
    const avy = CY[i0];
    const ra = RAD[i0] + more;
    const reach = ra + big + (avx > lo ? (avx - lo) * T : 0);
    const far = ra + big + 24 * T;
    const ta = TIED[i0];
    for (let y = x + 1; y < n; y++) {
      const dx = SX[y] - ax;
      if (dx > reach) break;
      const dy = SY[y] - ay;
      if (dy > far || dy < -far) continue;
      const j0 = ORD[y];
      const lim = ta >= 0 && ta === TIED[j0] ? held : ra + RAD[j0];
      const wx = CX[j0] - avx;
      if (dx > lim && dx + wx * T > lim) continue;
      const wy = CY[j0] - avy;
      if (dy > lim ? dy + wy * T > lim : dy < -lim && dy + wy * T < -lim) continue;
      const bb = dx * wx + dy * wy;
      let mx = dx;
      let my = dy;
      if (bb < 0) {
        const u = Math.min(T, -bb / (wx * wx + wy * wy));
        mx += wx * u;
        my += wy * u;
      }
      const m2 = mx * mx + my * my;
      if (m2 > lim * lim || c >= FOUND.length) continue;
      FOUND[c] = i0 < j0 ? i0 * CAP + j0 : j0 * CAP + i0;
      SEEN[c++] = m2;
    }
  }
  return c;
}

function meetOf(M, i, j) {
  for (let k = 0; k < M.length; k++) if (M[k].i === i && M[k].j === j) return k;
  return -1;
}

// Lists in N.watch the pairs that may touch in the next T seconds. Steps
// until the next such look see only those.
function survey(state, N, n, T, dt, how) {
  const M = N.meets;
  const W = N.watch;
  const slack = SOLID.slack;
  const held = holdGap(state, how);
  const c = nearing(n, T, NEAR + slack, N.big, held + slack);
  let w = 0;
  for (let q = 0; q < c; q++) {
    const key = FOUND[q];
    const i = key >> 6;
    const j = key & 63;
    let at = meetOf(M, i, j);
    let E;
    if (at < 0) {
      if (MEN[i].solid.fixed && MEN[j].solid.fixed) continue;
      E = { i, j, at: -1, till: 0, ka: 0, kb: 0, gap: 0, give: 0.5, kind: null, soft: 1, slip: true, free: -1, fresh: false, squeeze: 1, last: -9, rec: -1, recT: -9, seen: state.t, held: 0, sq: 0, side: 0 };
      ask(state, N, E, how);
      at = M.length;
      M.push(E);
    } else {
      E = M[at];
      if (E.at < N.era || N.n >= E.till || E.ka !== sigOf(state, i) || E.kb !== sigOf(state, j)) ask(state, N, E, how);
      E.seen = state.t;
    }
    const gap = E.gap;
    if (gap <= 0) continue;
    const g = gap + slack;
    if (SEEN[q] > g * g) continue;
    const wx = CX[j] - CX[i];
    const wy = CY[j] - CY[i];
    const o = gap + 0.1 + (Math.abs(wx) + Math.abs(wy)) * dt;
    W[w] = key;
    W[w + 1] = at;
    W[w + 2] = gap * gap;
    W[w + 3] = o * o;
    w += WATCH;
  }
  if (W.length > w) W.length = w;
}

function meet(state, N, dt, how) {
  const W = N.watch;
  hits = 0;
  for (let k = 0; k < W.length; k += WATCH) {
    const c = W[k];
    const i = c >> 6;
    const j = c & 63;
    let dx;
    let dy;
    if (IN[i] !== 0 && IN[j] !== 0) {
      dx = X[j] - X[i];
      dy = Y[j] - Y[i];
    } else {
      const a = MEN[i];
      const b = MEN[j];
      dx = b.x - a.x;
      dy = b.y - a.y;
    }
    if (!(dx * dx + dy * dy <= W[k + 3])) continue;
    fetch(i);
    fetch(j);
    if (IN[i] === 3 || IN[j] === 3) continue;
    const wx = CX[j] - CX[i];
    const wy = CY[j] - CY[i];
    // Nearest they come in this step.
    const bb = dx * wx + dy * wy;
    let mx = dx;
    let my = dy;
    if (bb < 0) {
      const u = Math.min(dt, -bb / (wx * wx + wy * wy));
      mx += wx * u;
      my += wy * u;
    }
    const m2 = mx * mx + my * my;
    if (!(m2 <= W[k + 2])) continue;
    pair(state, N, N.meets[W[k + 1]], i, j, dx, dy, wx, wy, bb, m2, dt, how);
  }
  if (hits > 0) settle(state, dt, how);
}

function addHit(i, j, E, nx, ny, g, gap, d, dx, dy, dt) {
  const H = HITS[hits] || (HITS[hits] = { i: 0, j: 0, E: null, nx: 0, ny: 0, g: 0, gap: 0, d: 0, min: 0, over: 0, took: 0 });
  hits++;
  H.i = i;
  H.j = j;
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
  return H;
}

// The share man i takes of `close` yd/s, moved so that neither is driven
// back harder than SOLID.shove where the other can take it.
function shareOut(i, j, nx, ny, g, close) {
  const ma = (Math.max(0, CX[i] * nx + CY[i] * ny) + SOLID.shove) / close;
  const mb = (Math.max(0, -(CX[j] * nx + CY[j] * ny)) + SOLID.shove) / close;
  const h = ma + mb < 1 ? ma / (ma + mb) : g > ma ? ma : 1 - g > mb ? 1 - mb : g;
  if (h === g) return g;
  return keepsShare(MEN[h > g ? i : j]) ? g : h;
}

// When within the step they come to `gap`, or -1.
function touchAt(d2, gap, bb, w2, dt) {
  if (bb >= 0) return -1;
  const disc = bb * bb - w2 * (d2 - gap * gap);
  if (disc < 0) return -1;
  const toi = (-bb - Math.sqrt(disc)) / w2;
  return toi > dt ? -1 : toi;
}

function pair(state, N, E, i, j, dx, dy, wx, wy, bb, m2, dt, how) {
  const A = MEN[i].solid;
  const B = MEN[j].solid;
  const d2 = dx * dx + dy * dy;
  const w2 = wx * wx + wy * wy;
  const t = state.t;
  // Some rules go by how hard they meet.
  if (E.fresh && E.at !== N.n && t - E.last > SOLID.part) {
    ask(state, N, E, how);
    if (E.gap <= 0) return;
  }
  let gap = E.gap;
  let oa = A.w !== null && A.w.out > 0;
  let ob = B.w !== null && B.w.out > 0;
  if ((oa || ob) && !freeOf(state, E, how)) oa = ob = false;
  if (E.sq > 0) gap *= 1 - (1 - E.squeeze) * E.sq;
  if (oa || ob) gap = Math.min(gap, Math.max(SOLID.outLeast, E.gap * (1 - (1 - SOLID.outGap) * Math.max(oa ? A.turn : 0, ob ? B.turn : 0))));
  if (m2 > gap * gap) return;
  const d = Math.sqrt(d2);
  let nx;
  let ny;
  if (d > gap) {
    const toi = touchAt(d2, gap, bb, w2, dt);
    if (toi < 0) return;
    nx = (dx + wx * toi) / gap;
    ny = (dy + wy * toi) / gap;
  } else if (d > 1e-4) {
    nx = dx / d;
    ny = dy / d;
  } else {
    nx = cos(i * 2.4 + j);
    ny = sin(i * 2.4 + j);
  }
  let g = A.fixed ? 0 : B.fixed ? 1 : E.give;
  if (!A.fixed && !B.fixed) {
    if (oa && !ob && g > 0) g = Math.min(g, SOLID.outGive);
    else if (ob && !oa && g < 1) g = Math.max(g, 1 - SOLID.outGive);
  }
  wake(N, A, i);
  wake(N, B, j);
  const H = addHit(i, j, E, nx, ny, g, gap, d, dx, dy, dt);
  const close = -(wx * nx + wy * ny);
  H.took = H.min + close;
  if (close > SOLID.shove && g > 0 && g < 1) g = H.g = shareOut(i, j, nx, ny, g, close);
  A.touch++;
  B.touch++;
  if (t - E.last > SOLID.part) {
    if (E.rec >= 0) {
      state.bumps[E.rec].t1 = Math.max(state.bumps[E.rec].t0, E.last);
      E.rec = -1;
      E.recT = E.last;
    }
    E.held = E.sq = 0;
    strike(state, H, close, wx, wy, w2, oa || ob, how);
    // A knock sends him where the last look did not expect.
    if (close > SOLID.hitFrom) N.next = 0;
  }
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

function settle(state, dt, how) {
  for (let k = 0; k < (hits > 1 ? SOLID.passes : 1); k++) {
    let any = false;
    for (let q = 0; q < hits; q++) {
      const H = HITS[k & 1 ? hits - 1 - q : q];
      const i = H.i;
      const j = H.j;
      const add = H.min - ((CX[j] - CX[i]) * H.nx + (CY[j] - CY[i]) * H.ny);
      if (add <= 1e-6) continue;
      any = true;
      const ka = add * H.g;
      const kb = add - ka;
      CX[i] -= H.nx * ka;
      CY[i] -= H.ny * ka;
      CX[j] += H.nx * kb;
      CY[j] += H.ny * kb;
    }
    if (!any) break;
  }
  for (let q = 0; q < hits; q++) {
    const H = HITS[q];
    const i = H.i;
    const j = H.j;
    const a = MEN[i];
    const b = MEN[j];
    a.vx = CX[i];
    a.vy = CY[i];
    b.vx = CX[j];
    b.vy = CY[j];
    // What velocity left over in a crowd comes out a little at a time.
    if (H.over > 0.04 || hits > 1) {
      const over = H.gap - ((b.x - a.x + (CX[j] - CX[i]) * dt) * H.nx + (b.y - a.y + (CY[j] - CY[i]) * dt) * H.ny);
      if (over > 0.03) {
        const m = Math.min(over - 0.03, SOLID.nudge * dt);
        a.x -= H.nx * m * H.g;
        a.y -= H.ny * m * H.g;
        b.x += H.nx * m * (1 - H.g);
        b.y += H.ny * m * (1 - H.g);
      }
    }
    if (SOLID.escape && H.E.free !== 0 && H.took > 0.04) {
      // Whoever was pushing into the other and is going nowhere.
      const pa = VX[i] * H.nx + VY[i] * H.ny;
      const pb = -(VX[j] * H.nx + VY[j] * H.ny);
      if (H.g > 0.15 && pa > 0.05 && CX[i] * CX[i] + CY[i] * CY[i] < 4 && !leaving(a) && freeOf(state, H.E, how)) holdUp(state, a, a.solid, H.nx * H.took, H.ny * H.took);
      if (H.g < 0.85 && pb > 0.05 && CX[j] * CX[j] + CY[j] * CY[j] < 4 && !leaving(b) && freeOf(state, H.E, how)) holdUp(state, b, b.solid, -H.nx * H.took, -H.ny * H.took);
    }
    H.E = null;
  }
}

function forget(state, M) {
  const t = state.t;
  for (let k = M.length - 1; k >= 0; k--) {
    const E = M[k];
    const idle = t - E.last;
    if (idle <= SOLID.part) continue;
    if (E.rec >= 0) {
      state.bumps[E.rec].t1 = Math.max(state.bumps[E.rec].t0, E.last);
      E.rec = -1;
      E.recT = E.last;
    }
    if (E.held !== 0 || E.sq !== 0) E.held = E.sq = 0;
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
  const { i, j, nx, ny, g, E } = H;
  const a = MEN[i];
  const b = MEN[j];
  const A = MEN[i].solid;
  const B = MEN[j].solid;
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
  const out = close * SOLID.bounce * soft;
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
  rein(a, A, ax0, ay0, -nx, -ny, close * g);
  rein(b, B, bx0, by0, nx, ny, close * (1 - g));
  CX[i] = a.vx;
  CY[i] = a.vy;
  CX[j] = b.vx;
  CY[j] = b.vy;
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

// Keeps what a touch did to him beyond stopping (`need` along nx, ny)
// within SOLID.most.
function rein(p, s, x0, y0, nx, ny, need) {
  const dx = p.vx - x0;
  const dy = p.vy - y0;
  if (dx * dx + dy * dy <= SOLID.most * SOLID.most) return;
  const bx = nx * need;
  const by = ny * need;
  const ex = dx - bx;
  const ey = dy - by;
  // Largest share k of the extra that stays inside the limit.
  const ee = ex * ex + ey * ey;
  let k = 0;
  if (need < SOLID.most && ee > 1e-9) {
    const be = bx * ex + by * ey;
    k = Math.min(1, (-be + Math.sqrt(Math.max(0, be * be - ee * (need * need - SOLID.most * SOLID.most)))) / ee);
  }
  p.vx = x0 + bx + ex * k;
  p.vy = y0 + by + ey * k;
  if (s.shake > 0) s.cap = Math.max(s.cap, Math.max(1.5, len(p.vx, p.vy)) + 0.5);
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
  const { i, j, nx, ny, g, E } = H;
  const tx = -ny;
  const ty = nx;
  const v0 = (CX[j] - CX[i]) * tx + (CY[j] - CY[i]) * ty;
  if (E.side === 0) {
    const vt = v0;
    E.side = Math.abs(vt) > 0.3 ? (vt < 0 ? -1 : 1) : (E.i * 7 + E.j) & 1 ? 1 : -1;
  }
  const vt = v0 * E.side;
  const want = Math.min(SOLID.slide, 0.5 + Math.max(0, push) * 0.8 + E.held * 3);
  if (vt >= want) return;
  const add = Math.min(want - vt, 16 * dt) * E.side;
  CX[i] -= tx * add * g;
  CY[i] -= ty * add * g;
  CX[j] += tx * add * (1 - g);
  CY[j] += ty * add * (1 - g);
}

// Closes whatever is still open at the whistle.
export function endSolid(state) {
  const N = state.solidNow;
  if (N) {
    for (const E of N.meets) if (E.rec >= 0 && state.bumps[E.rec]) state.bumps[E.rec].t1 = Math.min(state.t, Math.max(E.last, state.bumps[E.rec].t0));
    for (const W of N.ways) endWay(state, W);
    N.meets.length = 0;
    N.ways.length = 0;
    N.watch.length = 0;
    N.next = 0;
    N.live.length = 0;
    N.no.length = 0;
    N.ph = "";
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
  s.of = null;
  s.side = 0;
  s.sx = s.sy = s.dvx = s.dvy = 0;
  s.rest = 0;
  s.still = false;
  s.shake = 0;
  s.touch = 0;
  s.ox = s.oy = 0;
  if (s.w) s.w = null;
  s.lx = p.vx;
  s.ly = p.vy;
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
