// Every player has a solid body. After everyone has chosen how to move this
// step and before anyone moves, men steer round each other and those who
// meet trade momentum by mass. Records go to state.bumps and state.swerves
// (readers in solid-read.js).

import { fightStep, endFights } from "./line-fight.js";
import { carryLaneStep } from "./carry-lanes.js";
import { rulesStep, pairRule, createPair, noteTies, firmness, isCarrier, ROLE } from "./solid-rules.js";
import { gapOf, bulkOf } from "./solid-read.js";
import { cos, sin } from "./math.js";
import { FIELD_WIDTH } from "./field.js";

export const SOLID = {
  on: true,
  // Seeing it coming.
  steer: true,
  look: 0.9, // seconds ahead a crossing is seen
  every: 3, // steps between looks for new crossings
  room: 0.18, // yards of daylight aimed for beyond touching
  see: 0.08, // a crossing nearer than gap + this starts a swerve
  least: 1.2, // yd/s of relative speed under which nobody plans round anyone
  bend: 2.6, // most yd/s sideways
  bendShare: 0.45, // and as a share of his speed
  step: 1.8, // yd/s a standing man steps aside at
  acc: 11, // yd/s^2 a swerve builds at
  ease: 6, // and lets go at
  check: 0.45, // least share of his speed he checks his pace to
  checkAcc: 8,
  paceCost: 1.3, // how much dearer a yard lost checking is than one gained bending
  back: 2.2, // 1/s at which he is led back to his line
  home: 1.0, // seconds at most spent on that
  backMost: 1.4, // yd/s
  hold: 0.12, // seconds a swerve holds on past the other man
  longest: 1.8, // seconds before a swerve is given up
  turn: 0.5, // cosine of the turn off his line at which a swerve is dropped
  note: 0.3, // yards off his line worth recording
  // Meeting.
  bounce: 0.12, // restitution
  rub: 0.25, // friction
  glance: 0.4, // share of the speed a glancing touch takes that goes on along the other man
  hitFrom: 2.5, // yd/s of closing speed from which a touch costs speed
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
  // Stuck.
  slide: 1.6, // yd/s a man held up works round the other at
  stuck: 0.35, // seconds held up before he turns his shoulders
  squeeze: 0.78, // share of the gap left with shoulders turned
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
  state.solidNow = { n: 0, ways: [], meets: [], order: [] };
  let i = 0;
  for (const p of state.offense) body(p, i++);
  for (const p of state.defense) body(p, i++);
  for (let k = 0; k < i; k++) state.solidNow.order.push(k);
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
    // Read by others.
    ox: 0, oy: 0, // yards off the line he would have run
    sx: 0, sy: 0, // yd/s of that being added now by steering
    dvx: 0, dvy: 0, // yd/s the solver changed his velocity by this step
    of: null, side: 0, // whom he is steering round, and to which side
    shake: 0, // 0..1 how shaken by a hit
    touch: 0, // bodies he touches
    turn: 0, // 0..1 shoulders turned to squeeze by
    tie: null, was: null, seek: null, role: 0,
    // Own.
    lx: p.vx, ly: p.vy, // velocity left with
    ix: p.vx, iy: p.vy, // velocity he means
    hx: 0, hy: 1, rv: 0, // his line while swerving
    on: false, // in a swerve or coming out of one
    still: false, rest: 0, lead: false,
    cap: 0, // yd/s he may run at while shaken
    w: 1,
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

const PAIR = createPair();
// The rule for one pair, with the defaults filled in.
export function ruleFor(state, a, b, how, out = PAIR) {
  out.gap = gapOf(a, b);
  out.give = -1;
  out.avoid = true;
  out.kind = null;
  return pairRule(state, a, b, how, out);
}

// Scratch for one call only.
const MEN = [];
const HITS = [];
const WX = [], WY = [], WN = [];

function collide(state, dt, how) {
  const N = state.solidNow;
  const O = state.offense;
  const D = state.defense;
  const n = O.length + D.length;
  MEN.length = n;
  for (let i = 0; i < O.length; i++) MEN[i] = O[i];
  for (let i = 0; i < D.length; i++) MEN[O.length + i] = D[i];
  N.n++;
  let top = 0;
  for (let i = 0; i < n; i++) {
    const p = MEN[i];
    const s = p.solid || body(p, i);
    s.dvx = p.vx;
    s.dvy = p.vy;
    s.touch = 0;
    s.w = s.fixed ? 0 : 1 / (s.mass * s.firm * firmness(state, p));
    if (s.shake > 0) shaken(p, s, dt);
    intent(p, s, dt);
    const v2 = p.vx * p.vx + p.vy * p.vy;
    if (v2 > top) top = v2;
    WX[i] = 0;
    WY[i] = 0;
    WN[i] = 0;
  }
  top = Math.sqrt(top);

  // Keep the men in order across the field.
  const ord = N.order;
  if (ord.length !== n) {
    ord.length = 0;
    for (let i = 0; i < n; i++) ord.push(i);
  }
  for (let i = 1; i < n; i++) {
    const k = ord[i];
    const x = MEN[k].x;
    let j = i - 1;
    while (j >= 0 && MEN[ord[j]].x > x) {
      ord[j + 1] = ord[j];
      j--;
    }
    ord[j + 1] = k;
  }

  if (SOLID.steer) {
    if (N.n % SOLID.every === 1 % SOLID.every) scan(state, N, n, how, top);
    swerve(state, N, dt, how);
  }
  meet(state, N, n, dt, how, top);

  for (let i = 0; i < n; i++) {
    const p = MEN[i];
    const s = p.solid;
    s.dvx = p.vx - s.dvx;
    s.dvy = p.vy - s.dvy;
    s.lx = p.vx;
    s.ly = p.vy;
    if (!s.on && (s.ox !== 0 || s.oy !== 0)) {
      const k = Math.max(0, 1 - 2.5 * dt);
      s.ox *= k;
      s.oy *= k;
      if (s.ox * s.ox + s.oy * s.oy < 1e-4) s.ox = s.oy = 0;
    }
    if (s.turn > 0 && s.touch === 0) s.turn = Math.max(0, s.turn - 2 * dt);
    MEN[i] = null;
  }
}

// ------------------------------------------------------------ after a hit

// Shaken, he has less say over where he goes and can't yet run flat out.
function shaken(p, s, dt) {
  if (!s.rail) {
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

// ------------------------------------------------------------ steering

// The velocity he means to have, without the swerve laid over it.
function intent(p, s, dt) {
  if (!s.on || s.rail) {
    s.ix = p.vx;
    s.iy = p.vy;
    if (s.on) {
      const v = len(p.vx, p.vy);
      if (v > 1) {
        s.hx = p.vx / v;
        s.hy = p.vy / v;
      }
      s.rv = v;
    }
    return;
  }
  if (s.still) {
    // On his feet: what his legs add beyond our step is his own.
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
  else if (p.kin && p.kin.want < s.rv) s.rv = Math.max(p.kin.want, s.rv - 6 * dt);
  s.ix = s.hx * s.rv;
  s.iy = s.hy * s.rv;
}

function wayOf(N, i, j) {
  const W = N.ways;
  for (let k = 0; k < W.length; k++) if (W[k].i === i && W[k].j === j) return W[k];
  return null;
}

function scan(state, N, n, how, top) {
  const ord = N.order;
  const reach = 1.2 + 2 * top * SOLID.look;
  const least = SOLID.least * SOLID.least;
  for (let x = 0; x < n; x++) {
    const a = MEN[ord[x]];
    const A = a.solid;
    for (let y = x + 1; y < n; y++) {
      const b = MEN[ord[y]];
      const dx = b.x - a.x;
      if (dx > reach) break;
      const dy = b.y - a.y;
      if (dy > reach || dy < -reach) continue;
      const B = b.solid;
      const wx = B.ix - A.ix;
      const wy = B.iy - A.iy;
      const w2 = wx * wx + wy * wy;
      if (w2 < least) continue;
      const tc = -(dx * wx + dy * wy) / w2;
      if (tc <= 0.05 || tc > SOLID.look) continue;
      const mx = dx + wx * tc;
      const my = dy + wy * tc;
      const g = A.r + B.r + SOLID.see;
      if (mx * mx + my * my > g * g) continue;
      if ((A.blind || A.fixed) && (B.blind || B.fixed)) continue;
      const i = A.i < B.i ? A.i : B.i;
      const j = A.i < B.i ? B.i : A.i;
      if (wayOf(N, i, j)) continue;
      plan(state, N, i, j, how);
    }
  }
}

const canSteer = (p) => {
  const s = p.solid;
  return !(s.blind || s.fixed || s.tie !== null || p.down > 0 || s.role === ROLE.held);
};

// Share of a swerve `a` takes, or -1 when neither can.
function shares(a, b, give) {
  const A = a.solid;
  const B = b.solid;
  const ca = canSteer(a);
  const cb = canSteer(b);
  if (!ca && !cb) return -1;
  if (!ca) return give === 1 ? -1 : 0;
  if (!cb) return give === 0 ? -1 : 1;
  if (give >= 0) return give;
  const g = A.w / (A.w + B.w);
  // The man on the move goes round the one standing.
  const ma = clamp(len(A.ix, A.iy) / 4, 0.25, 1);
  const mb = clamp(len(B.ix, B.iy) / 4, 0.25, 1);
  return (g * ma) / (g * ma + (1 - g) * mb);
}

function crowd(k, skip, x, y, t) {
  let c = 0;
  for (let i = 0; i < MEN.length; i++) {
    if (i === k || i === skip) continue;
    const p = MEN[i];
    const dx = p.x + p.vx * t - x;
    if (dx > 1.6 || dx < -1.6) continue;
    const dy = p.y + p.vy * t - y;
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
function moveFor(p, dx, dy, D, tc, M) {
  const s = p.solid;
  const v = len(s.ix, s.iy);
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
  const hx = s.on ? s.hx : s.ix / v;
  const hy = s.on ? s.hy : s.iy / v;
  const f = dx * hx + dy * hy;
  const l = -dx * hy + dy * hx;
  const al = Math.abs(l);
  let bend = 1e9;
  let pace = 1e9;
  const most = Math.min(SOLID.bend, Math.max(1.2, v * SOLID.bendShare)) * tau * 0.8;
  const slow = v * (1 - SOLID.check) * tau * 0.8;
  if (al > 0.35) {
    const d = D / al;
    bend = d + Math.max(0, d - most) * 4;
  }
  if (f < -0.35) {
    const d = D / -f;
    pace = d * SOLID.paceCost + Math.max(0, d - slow) * 4;
  }
  if (bend <= pace && bend < 1e9) {
    M.side = l < 0 ? -1 : 1;
    M.ex = -hy * M.side;
    M.ey = hx * M.side;
    M.k = al;
    M.can = most * al;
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
  const R = ruleFor(state, a, b, how);
  if (!(R.gap > 0) || !R.avoid) return;
  const g0 = shares(a, b, R.give);
  if (g0 < 0) return;
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const wx = B.ix - A.ix;
  const wy = B.iy - A.iy;
  const w2 = wx * wx + wy * wy;
  const tc = -(rx * wx + ry * wy) / w2;
  const look = Math.max(g0 > 0 ? (A.look >= 0 ? A.look : SOLID.look) : 0, g0 < 1 ? (B.look >= 0 ? B.look : SOLID.look) : 0);
  if (tc > look) return;
  const mx = rx + wx * tc;
  const my = ry + wy * tc;
  const see = R.gap + SOLID.see;
  if (mx * mx + my * my > see * see) return;
  const clear = R.gap + SOLID.room;
  const w = Math.sqrt(w2);
  let best = null;
  let low = 1e9;
  for (let sg = -1; sg <= 1; sg += 2) {
    const nx = (-wy / w) * sg;
    const ny = (wx / w) * sg;
    const D = clear - (mx * nx + my * ny);
    let g = g0;
    moveFor(a, -nx, -ny, D * g, tc, MA);
    moveFor(b, nx, ny, D * (1 - g), tc, MB);
    // What one can't do the other takes on.
    if (g > 0 && g < 1) {
      if (MA.can === 0 && MB.can > 0) g = 0;
      else if (MB.can === 0 && MA.can > 0) g = 1;
      else if (D * g > MA.can && MB.can > D * (1 - g)) g = Math.max(0, Math.max(MA.can, D - MB.can) / D);
      else if (D * (1 - g) > MB.can && MA.can > D * g) g = Math.min(1, 1 - Math.max(MB.can, D - MA.can) / D);
      if (g !== g0) {
        moveFor(a, -nx, -ny, D * g, tc, MA);
        moveFor(b, nx, ny, D * (1 - g), tc, MB);
      }
    }
    let cost = (g > 0 ? MA.cost : 0) + (g < 1 ? MB.cost : 0);
    if (g > 0) cost += crowd(i, j, a.x + A.ix * tc + MA.ex * (D * g + 0.4), a.y + A.iy * tc + MA.ey * (D * g + 0.4), tc) * g;
    if (g < 1) cost += crowd(j, i, b.x + B.ix * tc + MB.ex * (D * (1 - g) + 0.4), b.y + B.iy * tc + MB.ey * (D * (1 - g) + 0.4), tc) * (1 - g);
    if (A.on && g > 0) cost -= 0.2 * (A.sx * MA.ex + A.sy * MA.ey);
    if (B.on && g < 1) cost -= 0.2 * (B.sx * MB.ex + B.sy * MB.ey);
    if (cost < low) {
      if ((g === 1 && MA.can === 0) || (g === 0 && MB.can === 0)) continue;
      low = cost;
      best = { i, j, nx, ny, g, gap: R.gap, t0: state.t, at: state.t + tc, clear: 0,
        ax: MA.ex, ay: MA.ey, ak: MA.k, sa: MA.side, bx: MB.ex, by: MB.ey, bk: MB.k, sb: MB.side,
        ra: -1, rb: -1, ma: 0, mb: 0, ha: 0, hb: 0 };
    }
  }
  if (!best) return;
  N.ways.push(best);
  if (best.g > 0.02) begin(a, b, best.sa);
  if (best.g < 0.98) begin(b, a, best.sb);
}

function begin(p, o, side) {
  const s = p.solid;
  if (!s.on) {
    const v = len(p.vx, p.vy);
    s.on = true;
    s.still = v < 1.5;
    s.rv = v;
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
  }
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
    const A = a.solid;
    const B = b.solid;
    let done = t - E.t0 > SOLID.longest;
    if (!done && (N.n + k) % 6 === 0) {
      const R = ruleFor(state, a, b, how);
      if (!(R.gap > 0) || !R.avoid) done = true;
      else E.gap = R.gap;
      if ((E.g > 0.02 && !canSteer(a)) || (E.g < 0.98 && !canSteer(b))) done = true;
    }
    if (!done && (turned(a) || turned(b))) done = true;
    const rx = b.x - a.x;
    const ry = b.y - a.y;
    const wx = B.ix - A.ix;
    const wy = B.iy - A.iy;
    const w2 = wx * wx + wy * wy;
    const tc = w2 > 0.1 ? -(rx * wx + ry * wy) / w2 : 0;
    if (!done && (tc <= 0 || w2 < 0.25)) {
      E.clear += dt;
      if (E.clear > SOLID.hold) done = true;
    } else E.clear = 0;
    if (done) {
      endWay(state, E);
      W.splice(k, 1);
      continue;
    }
    const tt = Math.max(0, tc);
    const miss = (rx + wx * tt) * E.nx + (ry + wy * tt) * E.ny;
    const left = Math.min(2, E.gap + SOLID.room - miss);
    // Arrive a little early, then hold.
    const rate = left > 0 && E.clear === 0 ? left / Math.max(0.2, tt * 0.85) : 0;
    if (E.g > 0.02) {
      const v = (rate * E.g) / E.ak;
      WX[E.i] += E.ax * v;
      WY[E.i] += E.ay * v;
      WN[E.i]++;
      E.ha += Math.max(0, (a.vx - A.ix) * E.ax + (a.vy - A.iy) * E.ay) * dt;
      if (E.ha > E.ma) E.ma = E.ha;
      E.ra = noteWay(state, E, E.ra, a, b, E.sa, E.ma, E.ma + Math.max(0, left) * E.g / E.ak);
    }
    if (E.g < 0.98) {
      const v = (rate * (1 - E.g)) / E.bk;
      WX[E.j] += E.bx * v;
      WY[E.j] += E.by * v;
      WN[E.j]++;
      E.hb += Math.max(0, (b.vx - B.ix) * E.bx + (b.vy - B.iy) * E.by) * dt;
      if (E.hb > E.mb) E.mb = E.hb;
      E.rb = noteWay(state, E, E.rb, b, a, E.sb, E.mb, E.mb + Math.max(0, left) * (1 - E.g) / E.bk);
    }
  }
  for (let i = 0; i < MEN.length; i++) {
    const p = MEN[i];
    const s = p.solid;
    if (s.on) drive(p, s, i, dt);
  }
}

// He has cut away onto another line.
function turned(p) {
  const s = p.solid;
  if (!s.on || s.rail) return false;
  const v = len(p.vx, p.vy);
  if (s.still) return len(p.vx - s.sx, p.vy - s.sy) > 2.5;
  return v > 2 && (p.vx * s.hx + p.vy * s.hy) / v < SOLID.turn;
}

function noteWay(state, E, r, p, o, side, most, planned) {
  if (r >= 0) {
    const rec = state.swerves[r];
    rec.off = r3(Math.min(3, most));
    if (state.t + 0.1 > rec.t1) rec.t1 = r3(state.t + 0.2);
    return r;
  }
  if (most < SOLID.note * 0.6 || planned < SOLID.note) return -1;
  const s = p.solid;
  let sd = side;
  if (sd === 0) sd = -(o.x - p.x) * s.hy + (o.y - p.y) * s.hx > 0 ? -1 : 1;
  state.swerves.push({ id: p.id, of: o.id, t0: r3(E.t0), t1: r3(Math.max(state.t, E.at) + SOLID.hold + 0.05), side: sd, off: r3(most) });
  return state.swerves.length - 1;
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
    const top = Math.sqrt(Math.max(0, s.rv * s.rv - 0.5 * l * l));
    if (f > top && Math.abs(sl) > 0.05) f = Math.max(top, f - step);
  } else {
    if (turned(p) || s.rv < 1) return finish(s);
    // Let the bend out, and lead him home if his own legs don't.
    const home = ol > 0 ? -1 : 1;
    const want = clamp(-ol * SOLID.back, -SOLID.backMost, SOLID.backMost);
    const own = l - (-s.lx * hy + s.ly * hx); // what his legs did this step
    if (s.rest <= dt * 1.01) s.lead = SOLID.back > 0;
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

function meet(state, N, n, dt, how, top) {
  const ord = N.order;
  const reach = 1.3 + 2 * top * dt;
  const t = state.t;
  let hits = 0;
  for (let x = 0; x < n; x++) {
    const a0 = MEN[ord[x]];
    for (let y = x + 1; y < n; y++) {
      const b0 = MEN[ord[y]];
      let dx = b0.x - a0.x;
      if (dx > reach) break;
      let dy = b0.y - a0.y;
      if (dy > reach || dy < -reach) continue;
      let wx = b0.vx - a0.vx;
      let wy = b0.vy - a0.vy;
      // Nearest they come in this step.
      const w2 = wx * wx + wy * wy;
      const u = w2 > 1e-9 ? clamp(-(dx * wx + dy * wy) / w2, 0, dt) : 0;
      const mx = dx + wx * u;
      const my = dy + wy * u;
      const lim = Math.max(a0.solid.r + b0.solid.r, 1.0) + 0.05;
      if (mx * mx + my * my > lim * lim) continue;
      const swap = a0.solid.i > b0.solid.i;
      const a = swap ? b0 : a0;
      const b = swap ? a0 : b0;
      if (swap) {
        dx = -dx;
        dy = -dy;
        wx = -wx;
        wy = -wy;
      }
      const A = a.solid;
      const B = b.solid;
      if (A.w === 0 && B.w === 0) continue;
      const R = ruleFor(state, a, b, how);
      if (!(R.gap > 0)) continue;
      let E = meetOf(N, A.i, B.i);
      let gap = R.gap;
      if (E && E.sq > 0) gap *= 1 - (1 - SOLID.squeeze) * E.sq;
      const d = len(dx, dy);
      let nx;
      let ny;
      let toi = 0;
      if (d > gap) {
        // Time they touch within the step.
        const bb = dx * wx + dy * wy;
        if (bb >= 0) continue;
        const disc = bb * bb - w2 * (d * d - gap * gap);
        if (disc < 0) continue;
        toi = (-bb - Math.sqrt(disc)) / w2;
        if (toi > dt) continue;
        nx = (dx + wx * toi) / gap;
        ny = (dy + wy * toi) / gap;
      } else if (d > 1e-4) {
        nx = dx / d;
        ny = dy / d;
      } else {
        nx = cos(A.i * 2.4 + B.i);
        ny = sin(A.i * 2.4 + B.i);
      }
      let g = R.give >= 0 ? clamp(R.give, 0, 1) : A.w / (A.w + B.w);
      if (A.w === 0) g = 0;
      else if (B.w === 0) g = 1;
      if (!E) {
        E = { i: A.i, j: B.i, t0: t, last: t, rec: -1, recT: -9, held: 0, sq: 0, side: 0, fresh: true };
        N.meets.push(E);
      }
      const H = HITS[hits] || (HITS[hits] = {});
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
      const along = dx * nx + dy * ny;
      const room = along - gap;
      H.min = room >= 0 ? -room / dt : Math.min(SOLID.pushMost, -room * SOLID.push);
      H.over = room < 0 ? -room : 0;
      const close = -(wx * nx + wy * ny);
      A.touch++;
      B.touch++;
      if (E.fresh || (t - E.last > SOLID.part && close > SOLID.felt)) strike(state, H, close, wx, wy, w2, R.kind, how);
      E.fresh = false;
      E.last = t;
      // Held up against him.
      const push = -(wx * nx + wy * ny);
      if (push > 0.6 || E.held > 0) E.held = push > 0.4 ? E.held + dt : Math.max(0, E.held - dt * 0.5);
      if (R.kind !== "" && E.held > 0.05) workRound(H, push, dt);
      if (E.held > SOLID.stuck && R.kind !== "") E.sq = Math.min(1, E.sq + 3 * dt);
      else if (E.sq > 0) E.sq = Math.max(0, E.sq - dt);
      if (E.sq > 0) {
        if (g > 0.3) A.turn = Math.max(A.turn, E.sq);
        if (g < 0.7) B.turn = Math.max(B.turn, E.sq);
      }
    }
  }

  for (let k = 0; k < (hits > 1 ? SOLID.passes : 1); k++) {
    let any = false;
    for (let q = 0; q < hits; q++) {
      const H = HITS[k & 1 ? hits - 1 - q : q];
      const a = H.a;
      const b = H.b;
      const vn = (b.vx - a.vx) * H.nx + (b.vy - a.vy) * H.ny;
      const add = H.min - vn;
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
  // What velocity left over in a crowd comes out a little at a time.
  for (let q = 0; q < hits; q++) {
    const H = HITS[q];
    const a = H.a;
    const b = H.b;
    if (H.over > 0.04 || hits > 1) {
      const ex = b.x - a.x + (b.vx - a.vx) * dt;
      const ey = b.y - a.y + (b.vy - a.vy) * dt;
      const over = H.gap - (ex * H.nx + ey * H.ny);
      if (over > 0.03) {
        const m = Math.min(over - 0.03, SOLID.nudge * dt);
        a.x -= H.nx * m * H.g;
        a.y -= H.ny * m * H.g;
        b.x += H.nx * m * (1 - H.g);
        b.y += H.ny * m * (1 - H.g);
      }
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
    if (idle > SOLID.again) M.splice(k, 1);
  }
}

// The first touch of an encounter.
function strike(state, H, close, wx, wy, w2, kind, how) {
  if (close <= 0.05) return;
  const { a, b, nx, ny, g, E } = H;
  const A = a.solid;
  const B = b.solid;
  const quiet = kind === "";
  const ax0 = a.vx, ay0 = a.vy, bx0 = b.vx, by0 = b.vy;
  const rel = Math.sqrt(w2);
  const square = close / rel; // 1 head on, 0 grazing
  // Along the normal.
  const out = quiet ? 0 : Math.min(SOLID.knockMost, close * SOLID.bounce);
  const jn = close + out;
  // Across it.
  const tx = -ny;
  const ty = nx;
  const vt = wx * tx + wy * ty;
  const jt = quiet ? 0 : Math.min(Math.abs(vt), SOLID.rub * jn) * (vt < 0 ? -1 : 1);
  a.vx -= nx * jn * g - tx * jt * g;
  a.vy -= ny * jn * g - ty * jt * g;
  b.vx += nx * jn * (1 - g) - tx * jt * (1 - g);
  b.vy += ny * jn * (1 - g) - ty * jt * (1 - g);

  const force = clamp((close * (0.6 + 0.4 * square)) / SOLID.full, 0, 1);
  if (!quiet) {
    // Glancing off, each carries on round the other.
    const sg = Math.abs(vt) > 0.2 ? (vt < 0 ? -1 : 1) : (A.i + B.i) & 1 ? 1 : -1;
    E.side = sg;
    const keep = SOLID.glance * (1 - square) * jn;
    a.vx -= tx * sg * keep * g;
    a.vy -= ty * sg * keep * g;
    b.vx += tx * sg * keep * (1 - g);
    b.vy += ty * sg * keep * (1 - g);
    if (close > SOLID.hitFrom) {
      const k = clamp((close - SOLID.hitFrom) / (SOLID.full - SOLID.hitFrom), 0, 1) * (0.5 + 0.5 * square);
      jolt(a, A, k * Math.min(1.4, g * 2), -tx * sg, -ty * sg, -nx, -ny);
      jolt(b, B, k * Math.min(1.4, (1 - g) * 2), tx * sg, ty * sg, nx, ny);
    }
  }
  if (quiet || close < SOLID.felt || E.rec >= 0 || state.t - E.recT < SOLID.again) return;

  const ca = isCarrier(state, a) && how !== "struggle";
  const cb = isCarrier(state, b) && how !== "struggle";
  const ia = ax0 * nx + ay0 * ny;
  const ib = -(bx0 * nx + by0 * ny);
  const flip = cb || (!ca && ib > ia);
  let kd = kind;
  if (kd == null) {
    const o = ca ? b : a;
    const c = ca ? a : b;
    if ((ca || cb) && (o.side === c.side || o.solid.tie !== null) && close > 1.5) kd = "pile";
    else if (a.side !== b.side && state.phase === "live" && !a.rush && !b.rush && how === "play" && (a.side === "O" ? a : b).y - state.los < 5 && (a.side === "O" ? a : b).y - state.los > -0.5 && (a.side === "O" ? a : b).pos !== "OL") kd = "jam";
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

function jolt(p, s, k, tx, ty, nx, ny) {
  if (k <= 0.02 || s.fixed) return;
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
  if (E.side === 0 || E.held < dt * 1.5) {
    const vt = (b.vx - a.vx) * tx + (b.vy - a.vy) * ty;
    if (Math.abs(vt) > 0.3) E.side = vt < 0 ? -1 : 1;
    else if (E.side === 0) E.side = (E.i * 7 + E.j) & 1 ? 1 : -1;
  }
  const vt = ((b.vx - a.vx) * tx + (b.vy - a.vy) * ty) * E.side;
  const want = Math.min(SOLID.slide, 0.4 + Math.max(0, push) * 0.8 + E.held * 2);
  if (vt >= want) return;
  const add = Math.min(want - vt, 14 * dt) * E.side;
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
