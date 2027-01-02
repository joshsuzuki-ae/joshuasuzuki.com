// A ball carrier looks for an open way through the bodies ahead of him,
// his own blockers among them. Recorded in state.carryLanes. Where there is
// no way through, or a block is worked across into his hole, he runs into
// it: a "pile" bump in state.bumps.

import { clamp, lerp } from "./geom.js";
import { FIELD_WIDTH } from "./field.js";
import { createRng } from "./rng.js";
import { along } from "./mesh.js";
import { bulkOf, gapOf } from "./solid-read.js";
import { atan2, sin, cos } from "./math.js";
import { steer } from "./players.js";

export const LANES = {
  on: true,
  // Reading the front at the handoff.
  back: 2.2, // yards he will bend back from the called hole
  out: 2.4, // and bounce outside it
  open: 0.75, // yards of daylight beside him that make a gap fully open
  stray: 0.16, // what each yard off the called hole costs, in yards of daylight
  // On the way.
  look: 0.15, // seconds between looks
  ahead: 0.85, // seconds ahead he reads
  want: 0.32, // yards of daylight he likes to keep
  clean: 0.02, // and the least he takes as a way through
  most: 2.2, // yards he leaves his track by
  side: 3.2, // yd/s across his track
  turn: 11, // yd/s per second into that
  home: 1.6, // yd/s back to his track
  early: 0.5, // seconds out of the mesh before he can be hit
  // Into the pile.
  crowd: [0.9, 0.05], // chance the hole shuts on him on a short gain, and on a long one
  crowdTo: [4, 9], // the gains between which that falls
  stuck: 0.3, // share of other carries on which, shut in, he runs into it
  shut: 1.8, // yd/s across a block is worked into his hole
  stall: 0.15, // share of its own drift downfield that block keeps while it is
  twoShut: 0.5, // share of that pace across a double team takes
  twoCost: 1.2, // what a double team costs against a single block when one is picked
  twoStall: 0.6, // share of its own drift downfield a double team keeps
  stay: 1.8, // seconds blocks are kept on while a hole shuts
  stayAfter: 0.5, // and at most once he has hit or gone by
  squeeze: 2, // yd/s the blocks beside it close in
  wall: 1.6, // yards off that block they close in to
  tight: 2.4, // most yards between that block and the next body either side for him to run into it
  slack: 0.8, // yards more than that which can still shut before he gets there
  wide: 3, // yards of room beside a block as he reads it beyond which he takes that way
  reach: 1.8, // farthest off the called hole he goes for a block to run into
  square: 0.6, // yards off his track a man may be for him to run into him
  veer: 0.15, // most yards he shifts off his track going into him
  keep: [0.38, 0.55], // share of his pace left after a hard hit, and a soft one
  stop: 14, // yd/s per second the hit takes off him
  hold: 0.2, // seconds he stays checked
  gather: 5, // yd/s per second he gets going again
  knock: 3.2, // yd/s across he is turned off at
  shove: 2.3, // yd/s a hard hit shoves the man he ran into
  touch: 0.08, // yards beyond touching at which the hit begins
  lean: 1.6, // yd/s he goes on closing on the man he hit while square behind him
  leanFor: 0.7, // seconds that holds him up at most
  leanAcc: 45, // yd/s per second he is checked at
  leanDeep: 0.06, // yards into that man at which he gives way himself
  jolt: 26, // yd/s per second his body can drive that man at
  whole: 0.7, // seconds after a hit that the pair he hit moves as one
  wholeK: 8, // yd/s the man held in it makes up for each yard he lags
  wholeMost: 3.5, // yd/s at most
  wholeAcc: 30, // yd/s per second
  least: 1.8, // yd/s a hit never takes him below
  // Getting a tackler to him on time.
  traffic: 1.6, // what each body in a would-be tackler's way costs him
  late: 0.35, // seconds behind at which another man takes the tackle over
  wait: 1.5, // yd/s he keeps working forward at while his man is late
  waitMost: 0.45, // seconds he waits at most before the nearest man has him
  // How much a pair still works its man off his track.
  part: 0.7,
  gap: 1.1, // yards two defenders keep between them unless both are blocked
  // Moves at a man who misses.
  moveAt: 0.32, // seconds before the miss that the move begins
  moveBy: 0.55, // yards he steps away
  passBy: 0.9, // yards between them as the man goes by
};

const dice = (state, what) => createRng(`${state.setup.seed ?? 1}:${state.setup.throwSeed ?? 0}:${what}`);
const len = (x, y) => Math.sqrt(x * x + y * y);
export const lanesOn = (state) => LANES.on && !!state.solid && !!state.carryLanes;

function noteLane(state, id, x, y, kind, closed, more) {
  const r = { id, t0: state.t, x, y, kind, closed: !!closed, ...more };
  state.carryLanes.push(r);
  return r;
}

// ------------------------------------------------------------ called runs

// The bodies in the front as they will stand `t` seconds on.
function front(state, fit, rb, t) {
  const out = [];
  const los = state.los;
  for (const m of fit.men) {
    if (m.unit === "wide") continue;
    const p = state.byId[m.id];
    let x = p.x + p.vx * t * 0.8;
    let y = p.y + p.vy * t * 0.6;
    const q = m.rec < 0 && m.on ? state.byId[m.on] : null;
    if (q && (m.job === "pull" || m.unit === "lead" || len(q.x - p.x, q.y - p.y) < 4)) {
      const u = clamp((t * 3.5) / Math.max(0.5, len(q.x - p.x, q.y - p.y)), 0, 1);
      x = lerp(p.x, q.x + q.vx * t * 0.5, u);
      y = lerp(p.y, q.y - 0.8, u);
    }
    if (y < los - 3 || y > los + 4) continue;
    out.push({ x, y, g: gapOf(rb, p), w: m.rec >= 0 || q ? 1 : 0.7, id: p.id, on: m.on, held: m.rec >= 0 });
  }
  for (const d of fit.foes) {
    if (d.lvl > 1) continue;
    const q = state.byId[d.id];
    const held = d.by.length > 0 || fit.men.some((m) => m.on === d.id);
    const x = q.x + q.vx * t * 0.8;
    const y = d.lvl && !d.by.length ? Math.max(los + 1.2, q.y - 1.5) : q.y + q.vy * t * 0.6;
    if (y > los + 5) continue;
    out.push({ x, y, g: gapOf(rb, q), w: held ? 1 : 0.8 });
  }
  return out;
}

// Daylight beside a back crossing the front at x, coming from (fx, fy).
function daylight(B, los, x, fx, fy) {
  let least = 3;
  for (const b of B) {
    const u = clamp((b.y - fy) / Math.max(0.5, los - fy), 0, 1);
    const at = b.y >= los ? x : lerp(fx, x, u);
    let c = Math.abs(b.x - at) - b.g;
    if (b.y > los + 2) c += (b.y - los - 2) * 0.35;
    if (b.w < 1) c += (1 - b.w) * 1.2;
    if (c < least) least = c;
  }
  return least;
}

// At the handoff: reads the front and moves the lane `lane` ({cut, h, aim,
// dir}, in yards toward the run side) to the best gap near the called one.
export function readFront(state, fit, rb, runType, side, yards, lane, hole, line) {
  if (!lanesOn(state) || yards <= 0) return lane;
  const L = LANES;
  const g = dice(state, `lanes:${yards}`);
  const wide = runType === "wideZone";
  const gapRun = runType === "power" || runType === "counter";
  const t = clamp(line - state.t, 0.6, 2);
  const B = front(state, fit, rb, t);
  const X = (l) => state.ballX + l * side;
  const short = clamp((L.crowdTo[1] - yards) / (L.crowdTo[1] - L.crowdTo[0]), 0, 1);
  let crowded = g.chance(lerp(L.crowd[1], L.crowd[0], short) * (wide ? 0.25 : 1));
  const aim = lane.aim;
  const fy = Math.max(rb.y, state.los - 2.6);
  const fx = X(aim);
  const back = gapRun ? L.back * 0.7 : L.back;
  const out = wide ? L.out * 1.3 : gapRun ? L.out * 0.8 : L.out;
  const lo = Math.max(-3.5 * (fit.wide || 1), hole - back);
  let best = hole;
  let bs = -Infinity;
  for (let d = -back; d <= out + 1e-6; d += 0.2) {
    const h = hole + d;
    if (h < lo && d < 0) continue;
    const x = X(h);
    if (x < 4 || x > FIELD_WIDTH - 4) continue;
    const c = daylight(B, state.los, x, fx, fy);
    const s = Math.min(c, L.open) - Math.abs(d) * L.stray - (d < 0 && gapRun ? 0.1 : 0);
    if (s > bs) {
      bs = s;
      best = h;
    }
  }
  // A hole about to shut: he presses a narrow one near the called hole,
  // beside the block that will shut it.
  let mark = null;
  if (crowded) {
    let bd = Infinity;
    let at = hole;
    const l0 = (rb.x - state.ballX) * side;
    const go = rb.vx * side;
    for (const b of B) {
      if (!b.on || b.y > state.los + 2) continue;
      const p = state.byId[b.id];
      // Where he will be when the back gets to him: a block's drift dies down.
      const l = ((b.held ? p.x + p.vx * Math.min(0.45, t * 0.5) : b.x) - state.ballX) * side;
      if (Math.abs(l - hole) > L.reach + 0.25) continue;
      if (Math.abs(go) > 1 && (l - l0) * Math.sign(go) < 0 && (hole - l0) * Math.sign(go) > -0.5) continue;
      // Not back across the way he is already going.
      const most = b.held ? Math.min(beside(state, NOBODY, p, b.on, p.x, 0), beside(state, NOBODY, p, b.on, p.x + p.vx * 0.3, 0.3)) : L.tight;
      if (most > L.wide) continue;
      const way = Math.abs(hole - l) < 0.15 ? (l > aim ? -1 : 1) : hole > l ? 1 : -1;
      const h = l + way * 0.25;
      const d = Math.abs(h - hole) + Math.max(0, most - 2) * 1.2 + (b.held ? 0 : 1) + (doubled(state, b.on) ? L.twoCost : 0);
      if (d < bd) {
        bd = d;
        mark = b;
        at = h;
      }
    }
    if (mark) best = clamp(at, hole - L.reach, hole + L.reach);
    else crowded = false;
  }
  const moved = crowded ? 0 : best - hole;
  let kind = "press";
  if (moved > 1.1) kind = "bounce";
  else if (moved < -0.9) kind = "bend";
  else if (Math.abs(moved) > 0.35) kind = "cut";
  const cut = kind === "bounce" ? "bounce" : kind === "bend" ? "bend" : "bang";
  let dir = lane.dir;
  if (cut === "bend") dir = -g.range(0.2, 0.6);
  else if (cut === "bounce") dir = g.range(0.4, 0.9);
  else dir = clamp(lane.dir, -0.4, 0.6) * 0.7 + moved * 0.2;
  return { cut, h: best, aim: cut === "bend" ? Math.max(aim, best + 0.8) : cut === "bounce" ? Math.min(aim, best - 1) : lerp(aim, best, crowded ? 0.9 : 0.4), dir, read: { kind, crowded, mark: mark ? mark.id : null, on: mark ? mark.on : null, luck: g.next() / Math.max(0.25, 0.25 + 0.75 * short), keep: g.next(), tie: g.chance(0.5) ? 1 : -1 } };
}

// Sets up the carry's own steering off its track. `o`: { side, td, read }.
export function startWay(state, rb, o) {
  if (!lanesOn(state)) return null;
  const r = o.read;
  const W = {
    id: rb.id, on: !!r, side: o.side, td: o.td, v0: len(rb.vx, rb.vy),
    off: 0, w: 0, to: 0, nx: -1, ny: 0, k: 1, kTo: 1,
    lookT: 0, holdT: 0, told: false, kind: r ? r.kind : "press",
    crowded: r ? r.crowded : false, luck: r ? r.luck : 0, keep: r ? r.keep : 0.5, tie: r ? r.tie : 1,
    mark: r ? r.mark : null, into: null, intoT: 0, intoOff: 0, drive: null, driveT: 0, driveX: 0, tries: 0, hit: -1, hitT: -9, hitId: null, hitWay: 0, hits: 0,
    swerve: -1, shoves: [], whole: null, kept: [], two: false, tx: 0, ty: 0, intoG: null, over: false, ex: 0, ey: 0, seen: false, move: null, last: 0, tackler: null, misser: null, swaps: 0, swapT: 0, waited: 0,
  };
  state.runWay = W;
  return W;
}

// Bodies the back has to reckon with this step (scratch, rebuilt each use).
const NEAR = [];
let nNear = 0;
function near(state, rb, tackler, misser, far) {
  const fit = state.runFit;
  nNear = 0;
  const r = bulkOf(rb).r;
  const M = fit.men;
  for (let i = 0; i < M.length; i++) {
    const m = M[i];
    const p = state.byId[m.id];
    const dx = p.x - rb.x;
    if (dx > far || dx < -far) continue;
    const dy = p.y - rb.y;
    if (dy > far || dy < -2 || p.down > 0) continue;
    const held = m.rec >= 0;
    addNear(p, r, held, held ? 0 : m.job === "pull" || m.job === "lead" || m.job === "climb" ? 0.5 : 1, held ? m.on : m.id);
  }
  const F = fit.foes;
  for (let i = 0; i < F.length; i++) {
    const d = F[i];
    if (!d.by.length || d.id === tackler || d.id === misser) continue;
    const q = state.byId[d.id];
    const dx = q.x - rb.x;
    if (dx > far || dx < -far) continue;
    const dy = q.y - rb.y;
    if (dy > far || dy < -2 || q.down > 0) continue;
    addNear(q, r, true, 0, d.id);
  }
}
function addNear(p, r, held, soft, group) {
  const b = NEAR[nNear] || (NEAR[nNear] = { p: null, g: 0, held: false, soft: 0, group: null });
  nNear++;
  b.p = p;
  b.g = r + bulkOf(p).r;
  b.held = held;
  b.soft = soft;
  b.group = group;
}

const A = { x: 0, y: 0, hx: 0, hy: 1 };
const SAMPLES = 8;
const SX = new Array(SAMPLES).fill(0);
const SY = new Array(SAMPLES).fill(0);
const ST = new Array(SAMPLES).fill(0);
const SNX = new Array(SAMPLES).fill(0);
const SNY = new Array(SAMPLES).fill(0);

// Least daylight on the way to offset `to`.
let worst = null;
function clearTo(W, to, n, reach) {
  let least = 9;
  worst = null;
  for (let i = 0; i < n; i++) {
    const t = ST[i];
    const can = Math.max(0, t - 0.06) * reach;
    const o = W.off + clamp(to - W.off, -can, can);
    const x = SX[i] + SNX[i] * o;
    const y = SY[i] + SNY[i] * o;
    for (let j = 0; j < nNear; j++) {
      const b = NEAR[j];
      const p = b.p;
      const dx = p.x + p.vx * t * 0.8 - x;
      const dy = p.y + p.vy * t * 0.8 - y;
      if (dx > 2 || dx < -2 || dy > 2 || dy < -2) continue;
      const c = len(dx, dy) - b.g + b.soft * 0.25;
      if (c < least) {
        least = c;
        worst = b;
      }
    }
  }
  return least;
}

// Which way (+1 to his left) to go round body b.
function wayRound(W, rb, b, hx, hy) {
  const p = b.p;
  const left = (p.x - rb.x) * W.nx + (p.y - rb.y) * W.ny;
  // Room on either side of him.
  let score = -left * 2 - W.off * 0.3;
  for (let j = 0; j < nNear; j++) {
    const o = NEAR[j];
    if (o === b) continue;
    const s = (o.p.x - p.x) * W.nx + (o.p.y - p.y) * W.ny;
    const f = (o.p.x - p.x) * hx + (o.p.y - p.y) * hy;
    if (f < -1.2 || f > 2 || Math.abs(s) > 2.6) continue;
    const w = (2.6 - Math.abs(s)) * (o.group === b.group ? 1.3 : 1);
    score += s > 0 ? -w : w;
  }
  if (Math.abs(score) < 0.05) return W.tie;
  return score > 0 ? 1 : -1;
}

function kindFor(W, way, by) {
  const out = -way * W.side; // (his left is -x going upfield)
  if (by > 1.1) return out > 0 ? "bounce" : "bend";
  return "cut";
}

function endSwerve(state, W) {
  if (W.swerve >= 0) {
    const s = state.swerves[W.swerve];
    s.t1 = Math.max(s.t0 + 0.1, state.t);
    W.swerve = -1;
  }
}

// Before the carrier moves. `s` his place on track P, `v` the track's pace
// there, `left` seconds to the tackle. Returns the share of that pace he
// runs at.
export function wayStep(state, W, rb, P, s, v, left, tackler, misser, dt) {
  const L = LANES;
  const t = state.t;
  W.tackler = tackler;
  W.misser = misser;
  if (!W.on) return 1;
  along(P, s, A);
  // Whatever moved him off where he meant to be is carried.
  if (W.seen) {
    const ex = rb.x - W.ex;
    const ey = rb.y - W.ey;
    const e = ex * W.nx + ey * W.ny;
    if (Math.abs(e) > 1e-6 && Math.abs(e) < 1) W.off += e;
  }
  const since = t - state.yacStart;
  const pace = Math.max(2.5, v * W.k);
  const ending = W.td ? 9 : left;
  const M = W.move;
  const moving = M && t < M.t1;

  const looking = t >= W.lookT && !moving && t > W.holdT;
  near(state, rb, tackler, misser, looking ? 8 : 1.2);

  if (W.on && !W.told && (since > 0.35 || state.los - rb.y < 3.2)) {
    W.told = true;
    let gx = A.x;
    let gy = state.los;
    for (let d = s; d <= P.len; d += 0.4) {
      along(P, d, A);
      gx = A.x;
      gy = A.y;
      if (A.y >= state.los) break;
    }
    along(P, s, A);
    noteLane(state, rb.id, gx, gy, W.kind, false);
  }

  const canHit = W.hits === 0 && since > L.early && ending > 0.2 && rb.y < state.los + 5;
  const mayHit = W.hits === 0 && ending > 0.3 && rb.y < state.los + 4;

  // A hole shutting: the block beside it is worked across into his track
  // and the blocks either side close in. He runs into it only when that
  // leaves him no open way beside it.
  if (looking && mayHit && W.crowded && W.drive !== "" && !W.into) {
    if (!W.drive) {
      let pick = null;
      let bd = 5;
      for (let j = 0; j < nNear; j++) {
        const b = NEAR[j];
        if (b.p.side !== "O" || !b.held || b.p.pos === "WR" || b.group === tackler || b.group === misser) continue;
        const f = b.p.y - rb.y;
        if (f < 2 || b.p.y < state.los - 2.4 || b.p.y > state.los + 3) continue;
        const tc = (f - 0.6) / Math.max(3, pace);
        if (tc > ending - 0.05) continue;
        const u = Math.min(0.5, tc);
        const x = trackX(P, s, b.p.y - 0.5, W.off);
        const off = Math.abs(b.p.x + b.p.vx * u * 0.3 - x);
        if (off > Math.min(1.5, 0.4 + L.shut * tc)) continue;
        const now = beside(state, W, b.p, b.group, b.p.x, 0);
        if (now > L.wide) continue;
        const most = beside(state, W, b.p, b.group, lerp(b.p.x, x, 0.7), 0.2);
        if (most > L.tight + Math.min(L.slack, tc * 1.8)) continue;
        const d = off * 1.3 + Math.max(0, most - 2) * 1.5 + Math.max(0, now - 2.5) * 0.3 + (b.p.id === W.mark ? -0.4 : 0) + f * 0.08 + (doubled(state, b.group) ? L.twoCost : 0);
        if (d < bd) {
          bd = d;
          pick = b;
        }
      }
      if (pick) {
        W.drive = pick.group;
        W.mark = pick.p.id;
        W.driveT = t;
        W.tries++;
        W.two = doubled(state, pick.group);
        keepOn(state, W, pick.group);
        for (const d of state.runFit.foes) {
          const q = state.byId[d.id];
          if (d.by.length && d.id !== pick.group && d.id !== tackler && Math.abs(q.x - pick.p.x) < 4.5 && Math.abs(q.y - pick.p.y) < 3) keepOn(state, W, d.id);
        }
      } else if (rb.y > state.los - 1.5) W.drive = "";
      along(P, s, A);
    }
    if (W.drive) {
      let b = null;
      for (let j = 0; j < nNear; j++) if (NEAR[j].p.id === W.mark) b = NEAR[j];
      if (!b || !b.held || b.group !== W.drive) giveUp(state, W, rb);
      else {
        const f = b.p.y - rb.y;
        const tc = Math.max(0, (f - 0.6) / Math.max(2, pace - b.p.vy));
        const u = Math.min(0.5, tc);
        const x = trackX(P, s, b.p.y + b.p.vy * u - 0.5, W.off);
        const lat = b.p.x + b.p.vx * u - x;
        const most = Math.max(beside(state, W, b.p, b.group, lerp(b.p.x, x, 0.5), Math.min(u, 0.3)), beside(state, W, b.p, b.group, b.p.x, 0) - 0.15);
        along(P, s, A);
        // And ahead of him the way he is running now.
        const fore = b.p.x + b.p.vx * u - (rb.x + rb.vx * tc);
        if (f < 2.7 && Math.abs(lat) < L.square && Math.abs(fore) < L.square + 0.4 && most < L.tight) commit(state, W, b);
        else if (f < 1.6) giveUp(state, W, rb);
        else if (f < 3.4 && Math.abs(lat) > 0.8 + tc * 2) giveUp(state, W, rb);
        else if (f < 3.6 && most > L.tight + 0.4 + tc * 2.2) giveUp(state, W, rb);
      }
    }
  }
  if (W.kept.length && !W.drive && !W.into) letGo(state, W);
  if (W.drive && W.hits === 0) {
    const m = state.byId[W.mark];
    W.driveX = trackX(P, s, m.y + Math.min(0, m.vy) * 0.3 - 0.5, W.into ? W.intoOff : W.off);
    along(P, s, A);
    if (!mayHit && !W.into) W.drive = "";
  }

  // Looks for a way through.
  if (looking && !nNear && !W.into && Math.abs(W.to) < 0.01 && W.swerve < 0) W.lookT = t + L.look;
  else if (looking) {
    W.lookT = t + L.look;
    const span = Math.min(L.ahead, Math.max(0.2, ending - 0.1));
    let n = 0;
    for (let i = 0; i < SAMPLES; i++) {
      const u = ((i + 1) / SAMPLES) * span;
      along(P, Math.min(P.len, s + pace * u), A);
      SX[n] = A.x;
      SY[n] = A.y;
      ST[n] = u;
      SNX[n] = -1;
      SNY[n] = 0;
      n++;
    }
    along(P, s, A);
    const reach = L.side * 0.8;
    const here = clearTo(W, W.to, n, reach);
    const block = worst;
    if (W.into) {
      const b = state.byId[W.into];
      const f = b.y - rb.y;
      // A way opened beside him after all: he takes it.
      const opened = f > 1.5 && beside(state, W, b, W.intoG, b.x, 0.15) > L.tight + 0.4;
      if ((!mayHit && !canHit) || f < 0.1 || opened || t - W.intoT > 1.3) {
        W.into = null;
        W.drive = "";
      }
    }
    if (W.drive && !W.into) {
      // He presses the hole while it shuts.
      W.to = W.off;
    } else if (!W.into) {
      const want = L.want;
      if (here >= want + 0.1 || ending < 0.35) {
        // Clear: back toward his track when that is clear too.
        if (ending < 0.35) W.to = W.off;
        else if (Math.abs(W.to) > 0.01 && t > W.hitT + 0.7) {
          const back = W.to - clamp(W.to, -0.4, 0.4);
          if (clearTo(W, back, n, L.home) > want + 0.15) W.to = back;
        }
        if (W.swerve >= 0 && t > state.swerves[W.swerve].t0 + 0.3) endSwerve(state, W);
      } else {
        const range = L.most;
        let best = W.to;
        let bs = Math.min(here, want) * 4 + (here < 0 ? here * 6 : 0);
        let bc = here;
        for (let d = 0.3; d <= range + 1e-6; d += 0.3) {
          for (let sg = -1; sg <= 1; sg += 2) {
            const to = W.off + sg * d;
            if (Math.abs(to) > L.most + 0.6) continue;
            const x = SX[n - 1] + SNX[n - 1] * to;
            if (x < 2 || x > FIELD_WIDTH - 2) continue;
            const c = clearTo(W, to, n, reach);
            const sc = Math.min(c, want) * 4 + (c < 0 ? c * 6 : 0) - d * 0.35 - Math.abs(to) * 0.12 - 0.15;
            if (sc > bs) {
              bs = sc;
              best = to;
              bc = c;
            }
          }
        }
        const f = block ? (block.p.x - rb.x) * A.hx + (block.p.y - rb.y) * A.hy : 9;
        const shut = bc < L.clean && here < -0.15;
        if (shut && mayHit && block && block.held && block.p.side === "O" && f < 3 && f > 0.6 && W.luck < L.stuck && Math.abs(block.p.x - rb.x) < 0.8 && beside(state, W, block.p, block.group, block.p.x, 0.2) < L.tight) {
          commit(state, W, block);
        } else if (best !== W.to) {
          const by = best - W.to;
          W.to = best;
          if (Math.abs(by) >= 0.5 && block) {
            const way = by > 0 ? 1 : -1;
            if (W.swerve < 0 || state.swerves[W.swerve].side !== way) {
              endSwerve(state, W);
              W.swerve = state.swerves.length;
              state.swerves.push({ id: rb.id, of: block.p.id, t0: t, t1: t + clamp(f / pace + 0.2, 0.3, 1), side: way, off: Math.abs(by) });
              if (t - W.last > 0.5 && rb.y < state.los + 6) {
                const lastL = state.carryLanes[state.carryLanes.length - 1];
                const gx = block.p.x + W.nx * way * (block.g + 0.3);
                const gy = block.p.y + W.ny * way * (block.g + 0.3);
                if (lastL && lastL.id === rb.id && t - lastL.t0 < 0.2 && !lastL.closed) Object.assign(lastL, { x: gx, y: gy, kind: kindFor(W, way, Math.abs(by)) });
                else noteLane(state, rb.id, gx, gy, kindFor(W, way, Math.abs(by)), false);
                W.last = t;
              }
            }
          }
        }
      }
    }
  }

  if (W.into) {
    // Lowers his pads and keeps coming, hardly off his track.
    const b = state.byId[W.into];
    const f = Math.max(0, b.y - rb.y - 0.5);
    const u = Math.min(0.6, f / pace);
    const lat = (b.x + b.vx * u - trackX(P, s, b.y + b.vy * u - 0.5, 0)) * W.nx;
    W.to = clamp(lat + W.hitWay * 0.2, W.intoOff - L.veer, W.intoOff + L.veer);
    along(P, s, A);
  }

  // Contact.
  for (let j = 0; j < nNear; j++) {
    const b = NEAR[j];
    const p = b.p;
    const dx = p.x - rb.x;
    const dy = p.y - rb.y;
    if (dx > 1 || dx < -1 || dy > 1 || dy < -1) continue;
    const d = len(dx, dy) || 1e-3;
    if (d > b.g + L.touch) continue;
    const ux = dx / d;
    const uy = dy / d;
    const close = (rb.vx - p.vx) * ux + (rb.vy - p.vy) * uy;
    const fore = ux * A.hx + uy * A.hy;
    if (canHit && close > 0.8 && fore > 0.35 && (W.into === p.id || (b.held && W.into && b.group === W.intoG) || (b.held && !W.into && fore > 0.7 && W.luck < L.stuck && beside(state, W, p, b.group, p.x, 0) < L.tight))) {
      pile(state, W, rb, b, ux, uy, close, A.hx, A.hy, v);
      break;
    }
    // Brushing past: he gives a little and the other man the rest.
    if (d < b.g && fore > -0.3 && p.id !== W.hitId && !W.into && t > W.hitT + 0.45) {
      const lat = dx * W.nx + dy * W.ny;
      const way = Math.abs(lat) > 0.05 ? -Math.sign(lat) : W.tie;
      if (ending > 0.2) W.to = W.off + way * Math.max(0.15, b.g - Math.abs(lat)) * 0.8;
      if (t > W.hitT + 0.5 && close > 1.5 && !state.bumps.some((r) => r.b === p.id && t - r.t0 < 1)) {
        const force = clamp(close / 8, 0.1, 0.5);
        state.bumps.push({ a: rb.id, b: p.id, t0: t, t1: t + 0.15, kind: "brush", x: rb.x + ux * d * 0.5, y: rb.y + uy * d * 0.5, nx: ux, ny: uy, close, force, da: { vx: W.nx * way * 0.8, vy: W.ny * way * 0.8 }, db: { vx: -W.nx * way * 1.2, vy: -W.ny * way * 1.2 } });
        shove(state, W, b, -W.nx * way * 1.4, -W.ny * way * 1.4, 0.3);
      }
    }
  }

  if (W.hit >= 0) {
    const r = state.bumps[W.hit];
    const p = state.byId[r.b];
    const d = len(p.x - rb.x, p.y - rb.y);
    if ((d > gapOf(rb, p) + 0.15 && t - r.t0 > 0.12) || t - r.t0 > 0.6) {
      r.t1 = t;
      W.hit = -1;
    }
  }

  // Pace.
  const after = t - W.hitT;
  const ref = Math.max(3, v);
  if (after < L.hold + 0.1 && W.kTo < 1 && ending > 0.15) W.k = Math.max(Math.min(1, Math.max(W.kTo, L.least / Math.max(1, v))), W.k - (L.stop / ref) * dt);
  else {
    W.kTo = 1;
    // Stepping across costs a little of his pace down the track.
    const cap = since > L.early ? 1 - Math.min(0.15, (W.w * W.w) / (2 * ref * ref)) : 1;
    W.k = W.k < cap ? Math.min(cap, W.k + (L.gather / ref) * dt) : Math.max(cap, W.k - (4 / ref) * dt);
  }
  // Square behind the man he hit, he leans on him and works round.
  if (after < L.leanFor && ending > 0.2) {
    const p = state.byId[W.hitId];
    const dx = p.x - rb.x;
    const dy = p.y - rb.y;
    const d = len(dx, dy) || 1e-3;
    const fore = (dx * A.hx + dy * A.hy) / d;
    const room = d - gapOf(rb, p);
    if (fore > 0.3 && room < 0.3) {
      const along = p.vx * A.hx + p.vy * A.hy;
      const may = Math.max(L.least, along + (L.lean + (1 - fore) * 5 + Math.max(0, room - 0.1) * 12) / fore);
      const to = may / ref;
      if (W.k > to) W.k = Math.max(to, W.k - (L.leanAcc / ref) * dt);
    }
  }

  // Across.
  let to = W.to;
  let top = L.side;
  let acc = L.turn;
  if (after < 0.6) {
    top = L.knock;
    acc = 13;
  } else if (moving) {
    to = M.to;
    top = 3;
    acc = 12;
  } else if (W.into) {
    top = 1.2;
  } else if (Math.abs(to) < Math.abs(W.off) && t > W.hitT + 0.7 && W.swerve < 0 && !W.into) {
    top = L.home;
    acc = 6;
  }
  if (ending < 0.25 && after > 0.3) to = W.off;
  // No more across than his pace allows.
  top = Math.min(top, Math.max(1.2, v * W.k * (after < 0.6 ? 1.1 : 0.75)));
  const e = to - W.off;
  let want = Math.sign(e) * Math.min(top, Math.sqrt(2 * acc * 0.6 * Math.abs(e)), Math.abs(e) * 6);
  // Out of the mesh he carries his speed on.
  if (since < L.early + 0.1) {
    const tvx = A.hx * v;
    const tvy = A.hy * v;
    const least = Math.max(0, v - 0.4, W.v0 - 0.65);
    const room = Math.sqrt(Math.max(0, least * least - tvy * tvy));
    // (Across is toward -x.)
    if (want * -tvx < 0) want = Math.sign(want) * Math.min(Math.abs(want), Math.max(0, Math.abs(tvx) - room));
  }
  // Less of it while the track itself is turning hard.
  const tv = v * W.k;
  const tx = A.hx * tv;
  const ty = A.hy * tv;
  if (W.seen) acc = clamp(22 - len(tx - W.tx, ty - W.ty) / dt, 3, acc);
  W.tx = tx;
  W.ty = ty;
  W.w += clamp(want - W.w, -acc * dt, acc * dt);
  W.off += W.w * dt;
  return W.k;
}

// Where across the field track P, shifted by `off`, reaches depth y.
function trackX(P, s, y, off) {
  let d = s;
  for (let i = 0; i < 24; i++) {
    along(P, Math.min(P.len, d), A);
    if (A.y >= y || d >= P.len) break;
    d += Math.max(0.3, (y - A.y) * 0.8);
  }
  return A.x - off;
}

// The wider of the two ways past p, were he at x `u` seconds on: yards
// between middles to the next body either side.
let wider = 1;
const NOBODY = { tackler: null, misser: null };
function beside(state, W, p, group, x, u) {
  const fit = state.runFit;
  const y = p.y + p.vy * u;
  const F = fit.foes;
  const M = fit.men;
  // The man he has on him, behind and a little to one side, narrows that
  // way by half of how far over he stands.
  const q = group && group !== p.id ? state.byId[group] : p;
  const lean = (q.x - p.x) * 0.5;
  let l = 6;
  let r = 6;
  for (let k = 0; k < 2; k++) {
    const n = k ? F.length : M.length;
    for (let i = 0; i < n; i++) {
      const e = k ? F[i] : M[i];
      if (e.id === p.id || (k && (e.id === group || e.id === W.misser))) continue;
      const o = state.byId[e.id];
      const dy = o.y + o.vy * u - y;
      if (dy < -2 || dy > 2.8 || o.down > 0) continue;
      // A partner on the same block moves with him and shuts that side.
      const own = !k && e.rec >= 0 && e.on === group;
      const dx = own ? o.x - p.x : o.x + o.vx * u - x;
      if (Math.abs(dx) < (own ? 0.6 : 0.3)) continue;
      // The man about to tackle him fills a way only when he is in it.
      // Nor does a man running past count for as much.
      const loose = k ? e.id === W.tackler : e.rec < 0 && (e.job === "pull" || e.job === "lead");
      const deep = Math.max(0, dy - 1.1, -1.2 - dy) * 1.3 + (loose ? 0.6 : 0);
      if (dx < 0) l = Math.min(l, Math.max(0, -dx + Math.min(0, lean)) + deep);
      else r = Math.min(r, Math.max(0, dx - Math.max(0, lean)) + deep);
    }
  }
  // +1 when the way to his left (-x) is the wider.
  wider = l > r ? 1 : -1;
  return Math.max(l, r);
}

// That hole won't shut in time: he looks for another while there is room.
function giveUp(state, W, rb) {
  W.drive = W.tries < 2 && rb.y < state.los - 2.5 ? null : "";
}

// Whether two men have, or are going for, defender `id`.
function doubled(state, id) {
  let n = 0;
  for (const m of state.runFit.men) if (m.on === id && (m.rec >= 0 || m.job === "combo" || m.mate)) n++;
  return n > 1;
}

// A pair stays in its block until the back is on it. A beaten block stays
// beaten, and the second man of a double team leaves when he would have.
function keepOn(state, W, id) {
  if (id === state.runFit.tackler) return;
  for (const m of state.runFit.men) {
    if (m.rec < 0 || m.on !== id || m.lost) continue;
    const age = state.t - m.since;
    if (m.until && m.until < age + LANES.stay) {
      W.kept.push({ id: m.id, since: m.since, until: m.until });
      m.until = age + LANES.stay;
    }
    m.cake = 0;
  }
}

// He has hit or gone by: blocks kept on for that end soon after.
function letGo(state, W) {
  for (const K of W.kept) {
    const m = state.runFit.men.find((e) => e.id === K.id);
    if (m && m.rec >= 0 && m.since === K.since) m.until = Math.min(m.until, Math.max(K.until, state.t - m.since + LANES.stayAfter));
  }
  W.kept.length = 0;
}

function commit(state, W, b) {
  const t = state.t;
  W.into = b.p.id;
  W.intoG = b.group;
  W.intoT = t;
  W.intoOff = W.off;
  // Afterwards he comes off it on the side with more room.
  beside(state, W, b.p, b.group, b.p.x, 0.2);
  W.hitWay = wider;
  endSwerve(state, W);
  const lastL = state.carryLanes[state.carryLanes.length - 1];
  if (lastL && lastL.id === W.id && t - lastL.t0 < 0.3) {
    lastL.closed = true;
    lastL.kind = "press";
    lastL.x = b.p.x;
    lastL.y = b.p.y;
  } else if (W.told) noteLane(state, W.id, b.p.x, b.p.y, "press", true);
}

function pile(state, W, rb, b, ux, uy, close, hx, hy, v) {
  const L = LANES;
  const t = state.t;
  const p = b.p;
  const force = clamp((close - 0.5) / 5.5, 0.3, 1);
  const lat = ux * W.nx + uy * W.ny;
  let way = W.into === p.id ? W.hitWay : wayRound(W, rb, b, hx, hy);
  if (Math.abs(lat) > 0.45) way = lat > 0 ? -1 : 1;
  W.hitWay = way;
  const keep = Math.min(0.8, Math.max(lerp(L.keep[1], L.keep[0], force) + (W.keep - 0.5) * 0.08, L.least / Math.max(1, v)));
  const sp = len(rb.vx, rb.vy);
  const lost = sp * (1 - keep);
  const across = L.knock * (0.6 + 0.4 * force);
  const ma = bulkOf(rb).mass;
  const mb = bulkOf(p).mass * (b.held ? 1.5 : 1);
  const push = (L.shove * (0.5 + 0.5 * force) * (2 * ma)) / (ma + mb);
  let bx = ux * 0.45 - W.nx * way * 0.9;
  let by = uy * 0.45 - W.ny * way * 0.9;
  const bl = len(bx, by) || 1;
  bx = (bx / bl) * push;
  by = (by / bl) * push;
  const d = len(p.x - rb.x, p.y - rb.y);
  W.hit = state.bumps.length;
  state.bumps.push({
    a: rb.id, b: p.id, t0: t, t1: null, kind: "pile", x: rb.x + ux * d * 0.5, y: rb.y + uy * d * 0.5, nx: ux, ny: uy, close, force,
    da: { vx: -hx * lost + W.nx * way * across, vy: -hy * lost + W.ny * way * across }, db: { vx: bx, vy: by }, side: way,
  });
  W.hits++;
  W.hitT = t;
  W.hitId = p.id;
  W.kTo = keep;
  W.into = null;
  W.drive = "";
  const off = (p.x - (rb.x - W.nx * W.off)) * W.nx + (p.y - (rb.y - W.ny * W.off)) * W.ny;
  W.to = way > 0 ? Math.max(W.off + 0.8, off + b.g + 0.35) : Math.min(W.off - 0.8, off - b.g - 0.35);
  W.to = clamp(W.to, W.off - 1.5, W.off + 1.5);
  W.holdT = t + 0.45;
  endSwerve(state, W);
  const lastL = state.carryLanes[state.carryLanes.length - 1];
  if (!lastL || !lastL.closed || t - lastL.t0 > 1.2) noteLane(state, rb.id, p.x, p.y, "press", true);
  shove(state, W, b, bx, by, 0.45);
  if (b.held && b.group !== p.id) {
    const q = state.byId[b.group];
    W.whole = { id: p.id, on: q.id, ox: q.x - p.x, oy: q.y - p.y, vx: bx, vy: by, px: p.vx, py: p.vy, t1: t + L.whole };
  }
}

function shove(state, W, b, vx, vy, dur) {
  const fit = state.runFit;
  const add = (id, k) => W.shoves.push({ id, vx: vx * k, vy: vy * k, t0: state.t, t1: state.t + dur });
  add(b.p.id, 1);
  if (!b.held) return;
  const d = fit.foes.find((f) => f.id === b.group);
  if (!d) return;
  if (d.id !== b.p.id) add(d.id, 1);
  for (const id of d.by) if (id !== b.p.id) add(id, 1);
}

// Where the carrier goes this step, from the point `c` on his track.
export function wayAt(W, c, out) {
  out.x = c.x + W.nx * W.off;
  out.y = c.y + W.ny * W.off;
  return out;
}
export function wayWent(W, rb, dt) {
  W.ex = rb.x + rb.vx * dt;
  W.ey = rb.y + rb.vy * dt;
  W.seen = true;
}

// The share of the usual push off the carrier's track a pair takes, and
// what is added to it. For run-block.js pair().
// `own` and `ownY` are the shares of the pair's own drift across and
// downfield that give way to it.
const PART = { x: 0, y: 0, own: 0, ownY: 0 };
export function wayPart(state, W, rb, d, q, c, left) {
  const L = LANES;
  PART.own = PART.ownY = 0;
  let k = L.part;
  if (!W.on || left < 0.45 || (W.hits && state.t - W.hitT > 0.5)) k = 1;
  if (W.into && W.intoG === d.id) k = 0;
  PART.x = c.x * k;
  // Off his track sideways or on downfield, never back into the backfield.
  PART.y = Math.max(0, c.y * k);
  if (W.drive && W.hits === 0 && left > 0.15) {
    const u = clamp((state.t - W.driveT) / 0.2, 0, 1);
    const m = state.byId[W.mark];
    if (W.drive === d.id) {
      // Stalled at the line and worked across into the hole, a little to
      // one side of his track.
      const to = W.driveX + (W.into ? W.hitWay * 0.15 : 0);
      // Two men on one give less of either.
      const most = W.two ? L.shut * L.twoShut : L.shut;
      PART.own = u;
      PART.ownY = u * (1 - (W.two ? L.twoStall : L.stall));
      PART.x = (clamp((to - m.x) * 4, -most, most) * u) / 3;
      PART.y = 0;
    } else if (Math.abs(q.y - m.y) < 3.5 && Math.abs(q.x - W.driveX) < 5.5) {
      // The blocks either side close in on it.
      const way = W.driveX > q.x ? 1 : -1;
      let edge = q.x;
      for (const id of d.by) edge = way > 0 ? Math.max(edge, state.byId[id].x) : Math.min(edge, state.byId[id].x);
      const far = (W.driveX - edge) * way;
      const two = d.by.length > 1;
      PART.own = u;
      PART.ownY = u * (1 - (two ? L.twoStall : L.stall));
      PART.x = (way * clamp((far - L.wall) * 3.5, -0.8, two ? L.squeeze * L.twoShut : L.squeeze) * u) / 3;
      PART.y = (clamp((m.y + 0.9 - q.y) * 2, 0, 1.2) * u) / 3;
    }
  }
  return PART;
}

// Yards a body keeps off the carrier of its own accord; 0 for none.
export function wayRoom(state, W, p, held, foe, room, left) {
  if (!W.on) return room;
  if (foe && !held) return room;
  if (p.id === W.hitId && state.t - W.hitT < 0.5) return 0;
  if (W.into === p.id) return 0;
  if (left < 0.4) return room;
  if (held) return W.drive && !W.hits ? 0 : 0.8;
  return 0.9;
}

// After everyone else has steered: shoves land. solid.js keeps the bodies
// apart.
export function wayAfter(state, W, dt) {
  const t = state.t;
  for (let i = W.shoves.length - 1; i >= 0; i--) {
    const S = W.shoves[i];
    if (t > S.t1) {
      W.shoves.splice(i, 1);
      continue;
    }
    const p = state.byId[S.id];
    const u = 1 - (t - S.t0) / (S.t1 - S.t0);
    const l = len(S.vx, S.vy) || 1;
    const ux = S.vx / l;
    const uy = S.vy / l;
    const has = p.vx * ux + p.vy * uy;
    const want = l * (0.4 + 0.6 * u);
    if (has < want) {
      const add = Math.min(want - has, 30 * dt);
      p.vx += ux * add;
      p.vy += uy * add;
    }
  }
  if (W.whole) holdWhole(state, W, dt);
}

// After solid.js: the man he ran into takes the hit over a few steps, and
// what that leaves of the two in each other the back gives way for.
// Returns the yards he is held back along his track.
export function wayEase(state, W, rb, dt) {
  const H = W.whole;
  const p = state.byId[H.id];
  const dx = p.vx - H.px;
  const dy = p.vy - H.py;
  const e = len(dx, dy);
  const lim = LANES.jolt * dt;
  if (e > lim) {
    p.vx = H.px + (dx * lim) / e;
    p.vy = H.py + (dy * lim) / e;
  }
  const gx = p.x - rb.x + (p.vx - rb.vx) * dt;
  const gy = p.y - rb.y + (p.vy - rb.vy) * dt;
  const g = len(gx, gy) || 1e-3;
  const deep = gapOf(rb, p) - LANES.leanDeep - g;
  if (deep <= 0) return 0;
  const out = Math.min(deep, 3 * dt) / dt;
  const ux = -gx / g;
  const uy = -gy / g;
  rb.vx += ux * out;
  rb.vy += uy * out;
  W.ex += ux * out * dt;
  W.ey += uy * out * dt;
  W.off += (ux * W.nx + uy * W.ny) * out * dt;
  return Math.max(0, -uy) * out * dt;
}

// The man he ran into is shoved on by his body, and takes the defender he
// has with him, so that the pair gives ground together and doesn't spin.
function holdWhole(state, W, dt) {
  const H = W.whole;
  const L = LANES;
  const d = state.runFit.foes.find((f) => f.id === H.on);
  if (state.t > H.t1 || !d || !d.by.includes(H.id)) {
    W.whole = null;
    return;
  }
  const p = state.byId[H.id];
  const q = state.byId[H.on];
  const u = clamp((H.t1 - state.t) / L.whole, 0, 1);
  let vx = H.vx * u + (p.x + H.ox - q.x) * L.wholeK;
  let vy = H.vy * u + (p.y + H.oy - q.y) * L.wholeK;
  const v = len(vx, vy);
  if (v > L.wholeMost) {
    vx *= L.wholeMost / v;
    vy *= L.wholeMost / v;
  }
  const k = clamp((H.t1 - state.t) / 0.25, 0, 1);
  let dx = (vx - q.vx) * k;
  let dy = (vy - q.vy) * k;
  const e = len(dx, dy);
  const lim = L.wholeAcc * dt;
  if (e > lim) {
    dx *= lim / e;
    dy *= lim / e;
  }
  q.vx += dx;
  q.vy += dy;
  H.px = p.vx;
  H.py = p.vy;
  for (const id of d.by) {
    if (id === H.id) continue;
    const o = state.byId[id];
    o.vx += dx;
    o.vy += dy;
    const ov = len(o.vx, o.vy);
    if (ov > L.wholeMost) {
      o.vx *= L.wholeMost / ov;
      o.vy *= L.wholeMost / ov;
    }
  }
}

// Bodies standing in the way from `q` to (x, y).
export function inTheWay(state, q, x, y) {
  const fit = state.runFit;
  const dx = x - q.x;
  const dy = y - q.y;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1) return 0;
  let n = 0;
  const count = (p, w) => {
    const u = ((p.x - q.x) * dx + (p.y - q.y) * dy) / l2;
    if (u <= 0.05 || u > 1.05) return;
    const d = len(p.x - q.x - dx * u, p.y - q.y - dy * u);
    if (d < 1.1) n += w * (1.1 - d);
  };
  for (const m of fit.men) if (m.on !== q.id) count(state.byId[m.id], m.rec >= 0 || m.on ? 1 : 0.5);
  for (const d of fit.foes) if (d.id !== q.id) count(state.byId[d.id], d.by.length ? 1 : 0.4);
  return n;
}

// What choosing `d` to make the tackle costs while he is in the block
// about to be worked across into the carrier.
export function spared(read, d) {
  return read && read.on === d.id ? 8 : 0;
}

// Seconds `q` needs to get within reach of (x, y).
function needs(state, q, x, y, held) {
  const dx = x - q.x;
  const dy = y - q.y;
  const d = len(dx, dy) || 1e-3;
  const v = (q.vx * dx + q.vy * dy) / d;
  const far = Math.max(0, d - 0.9);
  return far / 6 + Math.max(0, 5 - v) * 0.06 + inTheWay(state, q, x, y) * 0.25 + (held ? 0.2 : 0);
}

// When the man meant to make the tackle won't be there in time, the
// defender who will. `c` is where the tackle is due, `left` seconds off.
export function takeOver(state, W, rb, q, c, left) {
  if (state.t < W.swapT || left > 1.3 || W.swaps >= 2) return null;
  W.swapT = state.t + 0.1;
  const fit = state.runFit;
  const x = c.x + W.nx * W.off;
  const y = c.y + W.ny * W.off;
  const me = fit.foes.find((d) => d.id === q.id);
  const mine = needs(state, q, x, y, me && me.by.length) + (q.down > 0 ? q.down : 0);
  if (mine < left + LANES.late) return null;
  let best = null;
  let bt = mine - 0.25;
  for (const d of fit.foes) {
    if (d.id === q.id || d.id === W.misser || d.id === state.conflictId || d.id === W.drive) continue;
    const o = state.byId[d.id];
    if (o.down > 0 || (W.move && W.move.id === d.id)) continue;
    if (Math.abs(o.x - x) > 12 || Math.abs(o.y - y) > 12) continue;
    const t = needs(state, o, x, y, d.by.length) + (d.by.length > 1 ? 0.2 : 0);
    if (t < bt) {
      bt = t;
      best = o;
    }
  }
  if (best) W.swaps++;
  return best;
}

// His pace on past the planned meeting while nobody has him.
export function waitPace(W, pace, room, dt) {
  W.waited += dt;
  const want = Math.min(LANES.wait, Math.max(0, room - 0.15) * 3);
  return pace > want ? Math.max(want, pace - 5 * dt) : Math.min(want, pace + 4 * dt);
}

// Who brings him down when his man is still not there, or null.
export function anyTaker(state, W, rb, q) {
  let best = q;
  let bd = len(q.x - rb.x, q.y - rb.y);
  for (const o of state.defense) {
    if (o.down > 0 || o === q) continue;
    const d = len(o.x - rb.x, o.y - rb.y);
    if (d < bd) {
      bd = d;
      best = o;
    }
  }
  if (bd < 1.1 + W.waited) return best;
  if (W.waited > LANES.waitMost && (bd < 1.8 || W.waited > 0.9)) return best;
  return null;
}

// The move at a man about to miss him. `way` +1 to the carrier's left.
export function wayMove(state, W, rb, q, way, lead) {
  const g = dice(state, `miss:${state.misses.length}`);
  const side = -way; // the carrier goes away from him
  const kind = side < 0 && g.chance(0.36) ? "stiff" : g.pick(["juke", "juke", "spin", "cut"]);
  state.moves.push({ id: rb.id, kind, side, t0: state.t, t1: state.t + lead + 0.35, on: q.id, at: state.t + lead });
  const by = kind === "stiff" ? 0.25 : kind === "spin" ? 0.45 : LANES.moveBy;
  W.move = { kind, side, to: W.off + side * by, t1: state.t + lead + 0.25, id: q.id };
  W.to = W.move.to;
  return kind;
}

export function endWay(state, W) {
  if (!W) return;
  endSwerve(state, W);
  if (W.hit >= 0) {
    state.bumps[W.hit].t1 = state.t;
    W.hit = -1;
  }
  W.shoves.length = 0;
  W.whole = null;
  if (W.kept.length) letGo(state, W);
  W.over = true;
}

// ------------------------------------------------------------ after a catch

// The run after a catch or an interception among solid bodies. The carrier
// picks a lane clear of teammates and blocked pairs and bends round any
// still in his way; pursuers spread into lanes of their own; escorts on a
// return each take a man; a tackler who misses goes by beside the carrier.
// contact.js calls in. Working state is c.carry.thruWay and d.chase.passBy.

export const TRAFFIC = {
  on: true,
  // Choosing a lane.
  look: 1.2, // seconds ahead a lane is judged
  room: 0.55, // yards of daylight beside a body he wants
  cost: 1.6, // seconds of margin each yard short of that costs
  wall: 0.16, // on a return, what each further chaser near the lane costs
  wallWide: 2.6, // yards either side of the lane that count
  // Bending round a body.
  ahead: 0.9, // seconds ahead he sees one
  by: 0.35, // yards of daylight he passes at
  most: 0.8, // most radians he bends off his way
  turn: 1.6, // times his usual turn while he does
  check: 0.7, // share of his pace kept when there is no way round
  every: 3, // steps between looks for a body to bend round, and between spreads
  overrun: 0.3, // yards past a pair making way on a shovel at which it turns back
  backMost: 0.9, // yards such a pair may go back before it stands
  // Pursuit.
  fan: 1.5, // yards beside the first pursuer's line the next ones take
  fanFrom: [3, 9], // yards from the carrier over which that opens up
  space: 1.8, // yards two pursuers keep between them
  spaceNear: 0.8, // and close to the carrier
  spread: 2.4, // most yd/s across a pursuer gives
  spreadAcc: 12,
  // Escorts on a return.
  escortFrom: 3, // least yards from the returner an escort works
  escortRange: 16,
  flank: 3.5, // yards beside him one with nobody to take runs
  // Misses.
  settleAt: 0.65, // seconds before contact an escape is settled
  heldEsc: false, // whether he makes a move on a rusher the line still holds on a shovel
  lead: 0.25, // least seconds the move is under way before the miss
  pass: 0.92, // yards between them as the beaten man goes by
  passArm: 0.82, // and on a stiff arm or a spin
  passAcc: 30,
};

const T = TRAFFIC;
const matesOf = (state, c) => (c.side === "O" ? state.offense : state.defense);
const foesOf = (state, c) => (c.side === "O" ? state.defense : state.offense);

// Whether this carry is one of ours: not the quarterback's, not a screen's.
export const trafficOn = (state, c) => T.on && LANES.on && state.solid === 1 && !!state.carryLanes && !!c && c !== state.qb && !!c.carry && !c.carry.screen;

function wayOf(c) {
  const k = c.carry;
  return k.thruWay || (k.thruWay = { of: null, side: 0, until: 0, bend: 0, want: 0, off: 0, rec: -1, noted: -9, shut: false, tight: false, slow: false, escT: 0 });
}

// Whether a chaser is held in a block after the catch.
export function heldUp(state, d) {
  if (d.blockedUntil > state.t) return true;
  const rs = d.rush;
  if (!rs || rs.phase !== "engaged") return false;
  if (rs.keepTo !== undefined) return state.t < rs.keepTo;
  return !!state.ball && state.ball.releaseT != null && state.t < state.ball.releaseT + 0.7;
}

// Whether a teammate is in a block.
function tying(state, p) {
  if (p.solid && p.solid.tie !== null) return true;
  const b = p.block;
  if (b && b.engaged && b.rusherId) {
    const d = state.byId[b.rusherId];
    if (d && heldUp(state, d)) return true;
  }
  return false;
}

// Bodies in the carrier's way (scratch, filled for one call).
const B = [];
let nB = 0;
function bodies(state, c, far) {
  nB = 0;
  const M = matesOf(state, c);
  const F = foesOf(state, c);
  for (let s = 0; s < 2; s++) {
    const L = s ? F : M;
    for (let i = 0; i < L.length; i++) {
      const p = L[i];
      if (p === c) continue;
      const dx = p.x - c.x;
      if (dx > far || dx < -far) continue;
      const dy = p.y - c.y;
      if (dy > far || dy < -far) continue;
      let w = 1;
      let held = false;
      if (s) {
        if (heldUp(state, p)) held = true;
        else if (p.down > 0 && !(p.chase && p.chase.passBy && state.t - p.chase.passBy.t < 1.2)) w = 0.5;
        else continue;
      } else if (p.down > 0) w = 0.5;
      else if (tying(state, p)) held = true;
      const b = B[nB] || (B[nB] = { p: null, x: 0, y: 0, vx: 0, vy: 0, g: 0, w: 1, held: false });
      nB++;
      b.p = p;
      b.x = dx;
      b.y = dy;
      b.vx = p.vx;
      b.vy = p.vy;
      b.g = gapOf(c, p);
      b.w = w;
      b.held = held;
    }
  }
  return nB;
}

// Least daylight along heading (ux, uy) at speed v. Fills SEEN.
const SEEN = { clear: 9, b: null, t: 0, lat: 0 };
function clearAlong(ux, uy, v, span) {
  SEEN.clear = 9;
  SEEN.b = null;
  for (let i = 0; i < nB; i++) {
    const b = B[i];
    const f = b.x * ux + b.y * uy;
    if (f < -0.2) continue;
    const wx = b.vx - ux * v;
    const wy = b.vy - uy * v;
    const w2 = wx * wx + wy * wy;
    if (w2 < 0.2) continue;
    let t = -(b.x * wx + b.y * wy) / w2;
    if (t < 0 || t > span + 0.3) continue;
    if (t > span) t = span;
    const mx = b.x + wx * t;
    const my = b.y + wy * t;
    // Further off counts for less: he may have moved.
    const cl = len(mx, my) - b.g + Math.max(0, t - 0.6) * 0.4 + (1 - b.w) * 0.5;
    if (cl < SEEN.clear) {
      SEEN.clear = cl;
      SEEN.b = b;
      SEEN.t = t;
      SEEN.lat = -mx * uy + my * ux; // + on his left
    }
  }
  return SEEN;
}

// Before a lane is chosen. Returns whether anything is near enough to count.
let WALL = false;
export function seeTraffic(state, c) {
  if (!trafficOn(state, c)) return false;
  WALL = c.side !== "O" && T.wall > 0;
  return bodies(state, c, 10) > 0 || WALL;
}

// What traffic costs along a lane (radians off upfield, + toward +x), in
// seconds of margin. Call after seeTraffic.
export function trafficCost(c, k, chasers, lane, v) {
  const ux = sin(lane);
  const uy = cos(lane) * k.dir;
  let cost = 0;
  if (nB) {
    const s = clearAlong(ux, uy, v, T.look);
    if (s.clear < T.room) cost += (T.room - Math.max(-0.4, s.clear)) * T.cost * (s.b.held ? 1.2 : 1);
  }
  if (WALL) {
    // A wall of chasers: more than the first of them counts.
    let n = 0;
    for (let i = 0; i < chasers.length; i++) {
      const d = chasers[i];
      if (d.down > 0) continue;
      const dx = d.x + d.vx * 0.5 - c.x;
      const dy = d.y + d.vy * 0.5 - c.y;
      const f = dx * ux + dy * uy;
      if (f < 1 || f > 14) continue;
      const l = Math.abs(dx * uy - dy * ux);
      if (l < T.wallWide) n += 1 - (l / T.wallWide) * 0.6;
    }
    if (n > 1) cost += (n - 1) * T.wall * 2;
  }
  return cost;
}

function note(state, c, W, x, y, kind, closed) {
  if (state.t - W.noted < 0.5 && !(closed && !W.shut)) return;
  W.noted = state.t;
  W.shut = closed;
  state.carryLanes.push({ id: c.id, t0: state.t, x, y, kind, closed });
}

// A new lane was taken for the traffic in the old one.
export function laneTaken(state, c, k, from, to) {
  const W = wayOf(c);
  const d = to - from;
  const kind = Math.abs(d) < 0.15 ? "press" : Math.abs(to) > 0.6 && Math.abs(to) > Math.abs(from) ? "bounce" : Math.abs(d) > 0.4 ? "cut" : "bend";
  note(state, c, W, c.x + sin(to) * 4, c.y + cos(to) * k.dir * 4, kind, false);
}

function endBend(state, W) {
  if (W.rec >= 0) {
    const r = state.swerves[W.rec];
    r.t1 = Math.max(r.t0 + 0.1, state.t);
    r.off = Math.max(0.2, Math.round(W.off * 100) / 100);
    W.rec = -1;
  }
  W.of = null;
  W.side = 0;
}

// Room on side `sd` (+1 left) of body b.
function roomBeside(c, b, ux, uy, sd, t) {
  const o = b.g + T.by + 0.3;
  const x = b.x + b.vx * t - uy * sd * o;
  const y = b.y + b.vy * t + ux * sd * o;
  let r = 3;
  for (let i = 0; i < nB; i++) {
    const q = B[i];
    if (q === b) continue;
    const g = len(q.x + q.vx * t - x, q.y + q.vy * t - y) - q.g;
    if (g < r) r = g;
  }
  const wx = c.x + x;
  return Math.min(r, Math.min(wx, FIELD_WIDTH - wx) - 1.5);
}

// Whether this step is one of those looked on.
const due = (t, dt) => Math.round(t / dt) % T.every === 0;

// The heading a carrier takes round the bodies on his way along (tx, ty).
// Fills `out`: x, y heading, on whether he is bending, pace share kept.
export function bendRound(state, c, k, tx, ty, v, dt, out) {
  const W = wayOf(c);
  const t = state.t;
  const l = len(tx, ty) || 1;
  const ux = tx / l;
  const uy = ty / l;
  out.x = ux;
  out.y = uy;
  out.on = false;
  out.pace = 1;
  if (due(t, dt)) {
    let want = 0;
    W.slow = false;
    if (bodies(state, c, 7)) {
      const sp = Math.max(3.5, v);
      // Judged between where he is going and where he means to.
      let hx = ux;
      let hy = uy;
      if (v > 2) {
        hx = ux + c.vx / v;
        hy = uy + c.vy / v;
        const h = len(hx, hy) || 1;
        hx /= h;
        hy /= h;
      }
      const s = clearAlong(hx, hy, sp, T.ahead);
      let b = s.b;
      if (W.of !== null) {
        // Keep to the side taken round the same man until past him.
        let kept = null;
        for (let i = 0; i < nB; i++) if (B[i].p.id === W.of) kept = B[i];
        if (kept && kept.x * hx + kept.y * hy > -0.3 && t < W.until) b = kept;
        else endBend(state, W);
      }
      if (b && (W.of !== null || s.clear < T.by)) {
        const f = b.x * hx + b.y * hy;
        const closing = Math.max(1.5, sp - (b.vx * hx + b.vy * hy));
        const tc = clamp(f / closing, 0, T.ahead);
        const lat = -(b.x + b.vx * tc) * hy + (b.y + b.vy * tc) * hx;
        if (W.of === null) {
          const left = roomBeside(c, b, hx, hy, 1, tc);
          const right = roomBeside(c, b, hx, hy, -1, tc);
          // Toward upfield when it is even.
          const up = hx * k.dir; // left vector's upfield part
          const score = -lat * 2 + (Math.min(left, 1.5) - Math.min(right, 1.5)) * 1.2 + up * 0.4;
          W.side = score >= 0 ? 1 : -1;
          W.of = b.p.id;
          W.until = t + tc + 0.6;
          W.off = 0;
          const room = W.side > 0 ? left : right;
          const need = Math.max(0.2, b.g + T.by - W.side * -lat);
          const px = c.x + b.x + b.vx * tc - hy * W.side * (b.g + T.by);
          const py = c.y + b.y + b.vy * tc + hx * W.side * (b.g + T.by);
          const shut = room < 0;
          const outward = (c.x < FIELD_WIDTH / 2 ? -1 : 1) * -hy * W.side > 0;
          note(state, c, W, px, py, shut ? "press" : need > 0.8 ? (outward ? "bounce" : "cut") : "bend", shut);
          W.rec = state.swerves.length;
          state.swerves.push({ id: c.id, of: b.p.id, t0: t, t1: t + tc + 0.2, side: W.side, off: Math.round(need * 100) / 100 });
          W.tight = shut;
        }
        // How far across he still has to get.
        const need = b.g + T.by + W.side * lat;
        if (need > 0 && f > 0) {
          want = W.side * Math.min(T.most, atan2(need, Math.max(0.8, f)));
          // Measured off the heading he means to take.
          want += atan2(ux * hy - uy * hx, ux * hx + uy * hy);
          if (want * W.side < 0) want = 0;
          want = clamp(want, -T.most, T.most);
        }
        if (W.tight && f < 2.5) W.slow = true;
      }
    } else if (W.of !== null) endBend(state, W);
    W.want = want;
  }
  if (W.slow) out.pace = T.check;
  const want = W.want;
  W.bend += clamp(want - W.bend, -5 * dt, 5 * dt);
  if (Math.abs(W.bend) < 0.02) return out;
  W.off += Math.abs(sin(W.bend)) * v * dt * 0.6;
  const cs = cos(W.bend);
  const sn = sin(W.bend);
  out.x = ux * cs - uy * sn;
  out.y = ux * sn + uy * cs;
  // Never back toward his own goal, nor out of bounds.
  if (out.y * k.dir < Math.min(0.1, uy * k.dir)) {
    out.y = Math.min(0.1, uy * k.dir) * k.dir;
  }
  const edge = Math.min(c.x, FIELD_WIDTH - c.x);
  const outward = c.x < FIELD_WIDTH / 2 ? -1 : 1;
  if (edge < 3 && out.x * outward > 0) out.x = lerp(out.x, Math.min(out.x * outward, ux * outward) * outward, clamp((3 - edge) / 1.5, 0, 1));
  out.on = true;
  return out;
}

// ------------------------------------------------------------ pursuit

// Where pursuer d aims, given the meeting point (mx, my): the men behind
// the first take a lane beside his.
export function fanAim(state, d, c, k, mx, my, g, out) {
  out.x = mx;
  out.y = my;
  const q = d.chase;
  const open = clamp((g - T.fanFrom[0]) / (T.fanFrom[1] - T.fanFrom[0]), 0, 1);
  if (q.rank === 0 || open <= 0 || T.fan <= 0) return out;
  if (q.fanT === undefined || state.t >= q.fanT) {
    q.fanT = state.t + 0.3;
    q.fan = 0;
    // The nearest pursuer with the better chance.
    const F = foesOf(state, c);
    let lead = null;
    let best = 6;
    for (let i = 0; i < F.length; i++) {
      const o = F[i];
      if (o === d || !o.chase || o.chase.rank >= q.rank || o.down > 0) continue;
      const e = len(o.x - d.x, o.y - d.y);
      if (e < best) {
        best = e;
        lead = o;
      }
    }
    if (lead) {
      const ax = mx - d.x;
      const ay = my - d.y;
      const al = len(ax, ay) || 1;
      const lat = (-(d.x - lead.x) * ay + (d.y - lead.y) * ax) / al;
      let sd = lat >= 0 ? 1 : -1;
      if (Math.abs(lat) < 0.5) sd = q.fanSide || (q.rank % 2 ? 1 : -1);
      q.fanSide = sd;
      q.fan = sd * T.fan * clamp(1.5 - best / 5, 0.4, 1.2) * (q.rank > 2 ? 1.4 : 1);
    }
  }
  if (!q.fan) return out;
  const ax = mx - d.x;
  const ay = my - d.y;
  const al = len(ax, ay) || 1;
  const o = q.fan * open;
  out.x = clamp(mx - (ay / al) * o, 0.5, FIELD_WIDTH - 0.5);
  out.y = my + (ax / al) * o;
  return out;
}

// Pursuers running together bend apart, keeping their pace. The man with
// the better chance holds his line.
function spreadOut(state, c, dt) {
  const F = foesOf(state, c);
  const n = F.length;
  for (let i = 0; i < n; i++) {
    const a = F[i];
    const qa = a.chase;
    if (!qa || a.down > 0 || qa.roll === 2) continue;
    for (let j = i + 1; j < n; j++) {
      const b = F[j];
      let dx = b.x - a.x;
      if (dx > T.space || dx < -T.space) continue;
      let dy = b.y - a.y;
      if (dy > T.space || dy < -T.space) continue;
      const qb = b.chase;
      if (!qb || b.down > 0 || qb.roll === 2) continue;
      const g = len(dx, dy);
      if (g >= T.space) continue;
      if (heldUp(state, a) || heldUp(state, b)) continue;
      const far = len((a.x + b.x) / 2 - c.x, (a.y + b.y) / 2 - c.y);
      const room = lerp(T.spaceNear, T.space, clamp((far - 3) / 4, 0, 1));
      if (g >= room) continue;
      const first = qa.rank <= qb.rank ? a : b;
      const next = first === a ? b : a;
      if (first === b) {
        dx = -dx;
        dy = -dy;
      }
      // Across the way the second man is running.
      const v = len(next.vx, next.vy);
      if (v < 2) continue;
      const hx = next.vx / v;
      const hy = next.vy / v;
      const lat = -dx * hy + dy * hx;
      const qn = next.chase;
      let sd = lat >= 0 ? 1 : -1;
      if (Math.abs(lat) < 0.4 && qn.fanSide) sd = qn.fanSide;
      qn.fanSide = sd;
      const nx = -hy * sd;
      const ny = hx * sd;
      const want = Math.min(T.spread, (room - g) * 3);
      const now = (next.vx - first.vx) * nx + (next.vy - first.vy) * ny;
      if (now >= want) continue;
      const add = Math.min(want - now, T.spreadAcc * dt);
      aside(next, nx * add * 0.8, ny * add * 0.8);
      aside(first, -nx * add * 0.2, -ny * add * 0.2);
    }
  }
}

// Adds (ax, ay) to his velocity and keeps his speed when he is running.
function aside(p, ax, ay) {
  const v = len(p.vx, p.vy);
  p.vx += ax;
  p.vy += ay;
  if (v > 2) {
    const w = len(p.vx, p.vy) || 1;
    p.vx *= v / w;
    p.vy *= v / w;
  }
}

// ------------------------------------------------------------ escorts

const ESC = { speedFrac: 0.85, arrive: true };
const TAKEN = [];
// On a return each teammate near the ball takes a chaser of his own and
// meets him off the returner's line. False leaves it to engine.js.
export function escortReturn(state, c, chasers, dt) {
  if (!trafficOn(state, c)) return false;
  const W = wayOf(c);
  const M = state.defense;
  const v = len(c.vx, c.vy);
  const hx = v > 1.5 ? c.vx / v : 0;
  const hy = v > 1.5 ? c.vy / v : -1;
  if (state.t >= W.escT) {
    W.escT = state.t + 0.3;
    TAKEN.length = 0;
    for (let i = 0; i < M.length; i++) {
      const p = M[i];
      if (p === c) continue;
      const was = p.escortOn;
      p.escortOn = null;
      const g = len(p.x - c.x, p.y - c.y);
      if (g > T.escortRange || p.down > 0) continue;
      let best = 14;
      for (let j = 0; j < chasers.length; j++) {
        const d = chasers[j];
        if (d.down > 0 || TAKEN.includes(d.id)) continue;
        const dc = len(d.x - c.x, d.y - c.y);
        if (dc > 16) continue;
        // Not across the returner's path, nor back behind him.
        const cross = ((p.x - c.x) * hy - (p.y - c.y) * hx) * ((d.x - c.x) * hy - (d.y - c.y) * hx) < 0 ? 3 : 0;
        const back = Math.max(0, -((d.x - c.x) * hx + (d.y - c.y) * hy) - 2) * 0.8;
        const e = len(d.x - p.x, d.y - p.y) * 0.6 + dc * 0.4 + cross + back - (d.id === was ? 2 : 0);
        if (e < best) {
          best = e;
          p.escortOn = d.id;
        }
      }
      if (p.escortOn !== null) TAKEN.push(p.escortOn);
    }
  }
  for (let i = 0; i < M.length; i++) {
    const p = M[i];
    if (p === c) continue;
    let rx = p.x - c.x;
    let ry = p.y - c.y;
    const g = len(rx, ry);
    if (g > T.escortRange + 6 && !p.escortOn) {
      // Too far to matter: he follows the play in his own lane.
      steer(p, lerp(p.x, c.x, 0.5), c.y + hy * 4, dt, ESC);
      continue;
    }
    const lat = -rx * hy + ry * hx;
    const sd = lat >= 0 ? 1 : -1;
    let tx;
    let ty;
    const d = p.escortOn ? state.byId[p.escortOn] : null;
    if (d && !(d.down > 0)) {
      // Between his man and the ball, nearer his man.
      tx = d.x + d.vx * 0.3 + (c.x - d.x) * 0.25;
      ty = d.y + d.vy * 0.3 + (c.y - d.y) * 0.25;
    } else {
      tx = c.x + hx * 3 - hy * sd * (T.flank + (i % 3));
      ty = c.y + hy * 3 + hx * sd * (T.flank + (i % 3));
    }
    // Off the returner's line and out of his way.
    rx = tx - c.x;
    ry = ty - c.y;
    const f = rx * hx + ry * hy;
    const l = -rx * hy + ry * hx;
    const keep = f > -1 && f < 8 ? 2 : 1.2;
    if (f > -3 && Math.abs(l) < keep) {
      const o = (Math.abs(l) < 0.2 ? sd : l > 0 ? 1 : -1) * keep;
      tx = c.x + hx * f - hy * o;
      ty = c.y + hy * f + hx * o;
    }
    const e = len(tx - c.x, ty - c.y);
    if (e < T.escortFrom) {
      const s = T.escortFrom / (e || 1);
      tx = c.x + (tx - c.x) * s;
      ty = c.y + (ty - c.y) * s;
    }
    // Going round him rather than through.
    const mf = ((tx + p.x) / 2 - c.x) * hx + ((ty + p.y) / 2 - c.y) * hy;
    const tl = -(tx - c.x) * hy + (ty - c.y) * hx;
    if (tl * lat < 0 && Math.abs(mf) < 2.5 && g < 6) {
      tx = c.x + hx * 4 - hy * sd * 1.5;
      ty = c.y + hy * 4 + hx * sd * 1.5;
    }
    steer(p, clamp(tx, 0.5, FIELD_WIDTH - 0.5), ty, dt, ESC);
  }
  return true;
}

// ------------------------------------------------------------ misses

// Whether the side a move goes to (+1 left) runs into a body.
export function moveBlocked(state, c, head, side) {
  if (!bodies(state, c, 6)) return false;
  const a = head + side * 0.5;
  return clearAlong(cos(a), sin(a), 5, 0.7).clear < 0.1;
}

// The escape is settled: the beaten man will pass on the side opposite
// the carrier's move.
export function beginPass(state, c, d, head, side, kind) {
  const m = state.moves[c.carry.move];
  m.t1 += 0.15;
  // Whom the move is meant to beat, and about when.
  m.on = d.id;
  const g = len(d.x - c.x, d.y - c.y) || 1e-3;
  const closing = Math.max(3, ((c.vx - d.vx) * (d.x - c.x) + (c.vy - d.vy) * (d.y - c.y)) / g);
  m.at = state.t + clamp((g - 0.8) / closing, T.lead, 0.75);
  d.chase.passBy = { t: state.t, hx: cos(head), hy: sin(head), side: -side, gap: kind === "stiff" || kind === "spin" ? T.passArm : T.pass, done: false };
}

// Whether the miss may be recorded yet.
export function passDue(state, c, d, g, closing) {
  const q = d.chase;
  const P = q.passBy;
  const s = state.t - q.ft;
  if (s < T.lead) return false;
  if (s > 0.75) return true;
  const f = (d.x - c.x) * P.hx + (d.y - c.y) * P.hy;
  // Level with him, or as near as he will come.
  return (g < 1.5 && f < 0.7) || (g < 1.4 && closing < 1) || (closing < 0.3 && g < 2);
}

// Keeps the beaten man on his side of the carrier's line.
function keepBeside(c, d, P, dt, acc) {
  const rx = d.x - c.x;
  const ry = d.y - c.y;
  const f = rx * P.hx + ry * P.hy;
  const nx = -P.hy * P.side;
  const ny = P.hx * P.side;
  const l = rx * nx + ry * ny;
  if (f < -1.2 || f > 5 || l < -3) return;
  const rel = (d.vx - c.vx) * nx + (d.vy - c.vy) * ny;
  const want = Math.min(5, (P.gap - l) * 6);
  if (rel < want) {
    const add = Math.min(want - rel, acc * dt);
    d.vx += nx * add;
    d.vy += ny * add;
  }
}

// One step of a tackler about to miss. False leaves it to contact.js.
export function passStep(state, d, c, dt) {
  const q = d.chase;
  const P = q.passBy;
  if (!P || P.done || !T.on) return false;
  const v = len(c.vx, c.vy);
  if (v > 2) {
    // Follow his line loosely.
    const hx = lerp(P.hx, c.vx / v, Math.min(1, 6 * dt));
    const hy = lerp(P.hy, c.vy / v, Math.min(1, 6 * dt));
    const h = len(hx, hy) || 1;
    P.hx = hx / h;
    P.hy = hy / h;
  }
  const nx = -P.hy * P.side;
  const ny = P.hx * P.side;
  const rx = d.x - c.x;
  const ry = d.y - c.y;
  const g = len(rx, ry) || 1e-3;
  const f = rx * P.hx + ry * P.hy;
  const ahead = clamp(g / 8, 0.05, 0.35);
  const tx = c.x + c.vx * ahead + nx * P.gap - d.x;
  const ty = c.y + c.vy * ahead + ny * P.gap - d.y;
  const tl = len(tx, ty) || 1;
  const sp = clamp(tl * 3 + v * 0.5, 4, 7);
  let wx = (tx / tl) * sp;
  let wy = (ty / tl) * sp;
  // From in front he carries on through the spot.
  if (f > -0.5 && f < 2) {
    const go = (wx - c.vx) * P.hx + (wy - c.vy) * P.hy;
    if (go > -3) {
      wx -= P.hx * (go + 3);
      wy -= P.hy * (go + 3);
    }
  }
  let ex = wx - d.vx;
  let ey = wy - d.vy;
  const e = len(ex, ey);
  const lim = d.attrs.decel * (g < 2.5 ? 2.2 : 1.3) * dt;
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  d.vx += ex;
  d.vy += ey;
  if (d.kin) {
    d.kin.want = sp;
    d.kin.asked = true;
  }
  keepBeside(c, d, P, dt, T.passAcc);
  d.faceTarget = { x: c.x, y: c.y };
  return true;
}

export function endPass(state, d) {
  const P = d.chase && d.chase.passBy;
  if (P && !P.done) {
    P.done = true;
    P.t = state.t;
  }
}

// After the miss he slides on past. False leaves it to contact.js.
export function slideBy(state, d, c, dt) {
  const P = d.chase && d.chase.passBy;
  if (!P || !P.done || !T.on || state.t - P.t > 0.8 || state.struggle) return false;
  const v = len(d.vx, d.vy);
  if (v > 0.01) {
    const s = Math.max(0, v - 7 * dt) / v;
    d.vx *= s;
    d.vy *= s;
  }
  if (d.kin) {
    d.kin.want = 0;
    d.kin.asked = true;
  }
  keepBeside(c, d, P, dt, T.passAcc);
  return true;
}

// Whether a man is one the carrier makes no move on: a rusher the line
// still holds on a shovel, who can't tackle him. Other holds let go before
// he comes near.
export function noEscape(state, c, d) {
  if (T.heldEsc) return false;
  const rs = d.rush;
  if (!rs || rs.keepTo === undefined || rs.phase !== "engaged" || state.t >= rs.keepTo) return false;
  const F = state.rpoRun && state.rpoRun.front;
  return !!F && F.lane != null && trafficOn(state, c);
}

// On a shovel each held pair makes way for the carrier to one side, chosen
// once (aside() in line-engine.js). When he is going to cross beyond it on
// that side, it turns back the other way and doesn't slide along with him.
// It goes back only so far, so it doesn't slide along that way either.
function turnBack(state, c) {
  const P = state.rpoRun;
  const F = P && P.front;
  if (!F || F.lane == null || T.overrun < 0 || c.id !== P.flip) return;
  const up = Math.max(c.vy, 3);
  for (const f of F.foes) {
    if (!f.way || f.turned) continue;
    const d = state.byId[f.id];
    const rs = d.rush;
    if (!rs || rs.keepTo === undefined || rs.phase !== "engaged" || state.t >= rs.keepTo || c.y > d.y + 0.8) continue;
    const b = state.byId[f.by];
    const x1 = c.x + c.vx * clamp((b.y - c.y) / up, 0, 0.6);
    const x2 = c.x + c.vx * clamp((d.y - c.y) / up, 0, 0.8);
    if ((d.x - x2) * f.way < -T.overrun && (b.x - x1) * f.way < 0) {
      f.way = -f.way;
      f.turned = true;
      f.backFrom = d.x;
    }
  }
}

// The most pace across a pair that turned back may take now.
export function backPace(f, d, most) {
  if (f.backFrom === undefined || T.backMost < 0) return most;
  const gone = (d.x - f.backFrom) * f.way;
  // Still carrying on the old way as it pulls up.
  if (gone < 0) f.backFrom = d.x;
  return clamp((T.backMost - Math.max(0, gone)) * 5, 0, most);
}

// ------------------------------------------------------------ each step

export function carryLaneStep(state, dt, how) {
  if (!T.on || !LANES.on) return;
  if (how === "struggle") {
    const c = state.tackle && state.byId[state.tackle.carrier];
    if (c && c.carry && c.carry.thruWay && c.carry.thruWay.of !== null) endBend(state, c.carry.thruWay);
    return;
  }
  if (how !== "play" || state.phase !== "yac" || !due(state.t, dt)) return;
  const c = state.byId[state.carrier];
  if (!trafficOn(state, c) || !c.carry.own) return;
  turnBack(state, c);
  if (T.space > 0) spreadOut(state, c, dt * T.every);
}
