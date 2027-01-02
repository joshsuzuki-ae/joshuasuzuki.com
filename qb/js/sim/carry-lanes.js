// A ball carrier looks for an open way through the bodies ahead of him,
// his own blockers among them. Recorded in state.carryLanes. Where there is
// no way through, or a block is driven back into him, he runs into it: a
// "pile" bump in state.bumps.

import { clamp, lerp } from "./geom.js";
import { FIELD_WIDTH } from "./field.js";
import { createRng } from "./rng.js";
import { along } from "./mesh.js";
import { bulkOf, gapOf } from "./solid-read.js";

export const LANES = {
  on: true,
  // Reading the front at the handoff.
  back: 2.2, // yards he will bend back from the called hole
  out: 2.4, // and bounce outside it
  open: 0.75, // yards of daylight beside him that make a gap fully open
  stray: 0.16, // what each yard off the called hole costs, in yards of daylight
  // On the way.
  look: 0.1, // seconds between looks
  ahead: 0.85, // seconds ahead he reads
  want: 0.32, // yards of daylight he likes to keep
  clean: 0.02, // and the least he takes as a way through
  most: 2.2, // yards he leaves his track by
  side: 3.2, // yd/s across his track
  turn: 11, // yd/s per second into that
  home: 1.6, // yd/s back to his track
  early: 0.5, // seconds out of the mesh before he can be hit
  // Into the pile.
  crowd: [0.5, 0.04], // chance the front is crowded on a short gain, and on a long one
  crowdTo: [2, 9], // the gains between which that falls
  tight: 0.7, // yards he looks either way when it is crowded
  stuck: 0.2, // share of other carries on which, shut in, he runs into it
  drive: 2.2, // yd/s a block is driven back into him
  keep: [0.38, 0.55], // share of his pace left after a hard hit, and a soft one
  stop: 14, // yd/s per second the hit takes off him
  hold: 0.2, // seconds he stays checked
  gather: 5, // yd/s per second he gets going again
  knock: 3.2, // yd/s across he is turned off at
  shove: 2.6, // yd/s a hard hit shoves the man he ran into
  touch: 0.08, // yards beyond touching at which the hit begins
  // How much a pair still works its man off his track.
  part: 0.7,
  partCrowded: 0,
  // Moves at a man who misses.
  moveAt: 0.32, // seconds before the miss that the move begins
  moveBy: 0.55, // yards he steps away
  passBy: 1.0, // yards between them as the man goes by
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
    out.push({ x, y, g: gapOf(rb, p), w: m.rec >= 0 || q ? 1 : 0.7, foe: false, id: p.id, on: m.on, held: m.rec >= 0, line: m.unit === "line" && m.job !== "pull" });
  }
  for (const d of fit.foes) {
    if (d.lvl > 1) continue;
    const q = state.byId[d.id];
    const held = d.by.length > 0 || fit.men.some((m) => m.on === d.id);
    const x = q.x + q.vx * t * 0.8;
    const y = d.lvl && !d.by.length ? Math.max(los + 1.2, q.y - 1.5) : q.y + q.vy * t * 0.6;
    if (y > los + 5) continue;
    out.push({ x, y, g: gapOf(rb, q), w: held ? 1 : 0.8, foe: !held });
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
  let crowded = g.chance(lerp(L.crowd[1], L.crowd[0], short) * (wide ? 0.4 : 1));
  const aim = lane.aim;
  const fy = Math.max(rb.y, state.los - 2.6);
  const fx = X(aim);
  const back = gapRun ? L.back * 0.7 : L.back;
  const out = wide ? L.out * 1.3 : gapRun ? L.out * 0.8 : L.out;
  const lo = Math.max(-3.5 * (fit.wide || 1), hole - back);
  let best = hole;
  let bs = -Infinity;
  let room = 0;
  const called = daylight(B, state.los, X(hole), fx, fy);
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
      room = c;
    }
  }
  // A crowded front: he stays on the called track, on the heels of the
  // block in front of it.
  let mark = null;
  if (crowded) {
    let bd = 2.4;
    for (const b of B) {
      if (!b.line || !b.on || b.y > state.los + 2.5) continue;
      const l = (b.x - state.ballX) * side;
      const d = Math.abs(l - hole) + (b.held ? 0 : 0.6);
      if (d < bd) {
        bd = d;
        mark = b;
      }
    }
    if (mark) {
      const l = (mark.x - state.ballX) * side;
      best = l + (hole >= l ? 0.45 : -0.45);
      room = -0.2;
    } else crowded = false;
  }
  const moved = crowded ? 0 : best - hole;
  let kind = "press";
  if (moved > 1.1) kind = "bounce";
  else if (moved < -0.9) kind = "bend";
  else if (Math.abs(moved) > 0.35) kind = "cut";
  const closed = !!mark;
  const cut = kind === "bounce" ? "bounce" : kind === "bend" ? "bend" : "bang";
  let dir = lane.dir;
  if (cut === "bend") dir = -g.range(0.2, 0.6);
  else if (cut === "bounce") dir = g.range(0.4, 0.9);
  else dir = clamp(lane.dir, -0.4, 0.6) * 0.7 + moved * 0.2;
  return { cut, h: best, aim: cut === "bend" ? Math.max(aim, best + 0.8) : cut === "bounce" ? Math.min(aim, best - 1) : lerp(aim, best, 0.4), dir, read: { kind, closed, crowded, called, room, mark: mark ? mark.id : null, luck: g.next(), keep: g.next(), tie: g.chance(0.5) ? 1 : -1 } };
}

// Sets up the carry's own steering off its track. `o`: { P, sEnd, yards,
// side, td, read, tMiss }.
export function startWay(state, rb, o) {
  if (!lanesOn(state)) return null;
  const r = o.read;
  const W = {
    id: rb.id, on: !!r, side: o.side, yards: o.yards, td: o.td, sEnd: o.sEnd,
    off: 0, w: 0, to: 0, nx: -1, ny: 0, k: 1, kTo: 1,
    lookT: 0, holdT: 0, told: false, kind: r ? r.kind : "press", closed: r ? r.closed : false,
    crowded: r ? r.crowded : false, luck: r ? r.luck : 0, keep: r ? r.keep : 0.5, tie: r ? r.tie : 1,
    mark: r ? r.mark : null, into: null, intoT: 0, drive: null, driveT: 0, hit: -1, hitT: -9, hitId: null, hitWay: 0, hits: 0,
    swerve: -1, shoves: [], tx: 0, ty: 0, intoG: null, over: false, ex: 0, ey: 0, seen: false, move: null, last: 0,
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
  const add = (p, held, soft, group) => {
    const dx = p.x - rb.x;
    const dy = p.y - rb.y;
    if (dx > far || dx < -far || dy > far || dy < -2.5) return;
    const b = NEAR[nNear] || (NEAR[nNear] = {});
    nNear++;
    b.p = p;
    b.g = gapOf(rb, p);
    b.held = held;
    b.soft = soft;
    b.group = group;
  };
  for (const m of fit.men) {
    const p = state.byId[m.id];
    if (p.down > 0) continue;
    const held = m.rec >= 0;
    add(p, held, held ? 0 : m.job === "pull" || m.job === "lead" || m.job === "climb" ? 0.5 : 1, held ? m.on : m.id);
  }
  for (const d of fit.foes) {
    if (!d.by.length || d.id === tackler || d.id === misser) continue;
    const q = state.byId[d.id];
    if (q.down > 0) continue;
    add(q, true, 0, d.id);
  }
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

  near(state, rb, tackler, misser, 8);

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
    noteLane(state, rb.id, gx, gy, W.kind, W.closed);
  }

  const canHit = W.on && W.hits === 0 && since > L.early && ending > 0.22 && rb.y < state.los + 5;
  const mayHit = W.on && W.hits === 0 && ending > 0.4 && rb.y < state.los + 4;

  // A crowded front: the block in front of him is driven back into him.
  if (mayHit && W.crowded && W.drive !== "" && !W.into) {
    let pick = null;
    let bd = 3;
    for (let j = 0; j < nNear; j++) {
      const b = NEAR[j];
      if (b.p.side !== "O" || b.soft >= 1) continue;
      const f = b.p.y - rb.y;
      if (f < 0.9) continue;
      along(P, Math.min(P.len, s + f * 1.1), A);
      const d = Math.abs(b.p.x + b.p.vx * 0.3 - (A.x + W.nx * W.off)) + (b.p.id === W.mark ? -0.5 : 0) + (b.held ? 0 : 0.8) + f * 0.1;
      if (d < bd) {
        bd = d;
        pick = b;
      }
    }
    along(P, s, A);
    if (pick) {
      if (pick.held && W.drive !== pick.group) {
        W.drive = pick.group;
        W.driveT = t;
      }
      const f = pick.p.y - rb.y;
      if (f < 3.4 && Math.abs(pick.p.x - rb.x) < 0.6 + f * 0.7) commit(state, W, rb, pick, A.hx, A.hy);
    }
  }

  // Looks for a way through.
  if (W.on && t >= W.lookT && !moving && t > W.holdT) {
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
      if ((!mayHit && !canHit) || f < 0.1 || t - W.intoT > 1.3) {
        W.into = null;
        W.drive = "";
      }
    }
    if (!W.into) {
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
        const crowded = W.crowded && mayHit && W.drive !== "";
        const range = crowded ? L.tight : L.most;
        let best = W.to;
        let bs = Math.min(here, want) * 4 + (here < 0 ? here * 6 : 0);
        let bc = here;
        for (let d = 0.25; d <= range + 1e-6; d += 0.25) {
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
        const shut = bc < (crowded ? L.clean + 0.2 : L.clean);
        if (shut && mayHit && block && block.held && block.p.side === "O" && f < 3 && f > 0.6 && (crowded || W.luck < L.stuck)) {
          commit(state, W, rb, block, A.hx, A.hy);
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
    // Lowers his pads and takes the near half of him.
    const b = state.byId[W.into];
    const f = Math.max(0, b.y - rb.y - 0.5);
    const u = Math.min(0.6, f / pace);
    let d = s;
    for (let i = 0; i < 12; i++) {
      along(P, Math.min(P.len, d), A);
      if (A.y >= b.y + b.vy * u - 0.5) break;
      d += 0.4;
    }
    const lat = (b.x + b.vx * u - A.x) * W.nx;
    W.to = clamp(lat + W.hitWay * 0.28, -2.4, 2.4);
    along(P, s, A);
  }

  // Contact.
  if (W.on) {
    for (let j = 0; j < nNear; j++) {
      const b = NEAR[j];
      const p = b.p;
      const dx = p.x - rb.x;
      const dy = p.y - rb.y;
      const d = len(dx, dy) || 1e-3;
      if (d > b.g + L.touch) continue;
      const ux = dx / d;
      const uy = dy / d;
      const close = (rb.vx - p.vx) * ux + (rb.vy - p.vy) * uy;
      const fore = ux * A.hx + uy * A.hy;
      if (canHit && close > 0.8 && fore > 0.35 && (W.into === p.id || (b.held && W.into && b.group === W.intoG) || (b.held && fore > 0.7 && W.luck < L.stuck))) {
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
  if (after < L.hold + 0.1 && W.kTo < 1) W.k = Math.max(W.kTo, W.k - (L.stop / ref) * dt);
  else {
    W.kTo = 1;
    // Stepping across costs a little of his pace down the track.
    const cap = since > L.early ? 1 - Math.min(0.15, (W.w * W.w) / (2 * ref * ref)) : 1;
    W.k = W.k < cap ? Math.min(cap, W.k + (L.gather / ref) * dt) : Math.max(cap, W.k - (4 / ref) * dt);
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
    top = 3.4;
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
    const least = Math.max(0, v - 0.4);
    const room = Math.sqrt(Math.max(0, least * least - tvy * tvy));
    // (Across is toward -x.)
    if (want * -tvx < 0) want = Math.sign(want) * Math.min(Math.abs(want), Math.max(0, Math.abs(tvx) - room) + 0.3);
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

function commit(state, W, rb, b, hx, hy) {
  const t = state.t;
  W.into = b.p.id;
  W.intoG = b.group;
  W.intoT = t;
  W.hitWay = wayRound(W, rb, b, hx, hy);
  endSwerve(state, W);
  const lastL = state.carryLanes[state.carryLanes.length - 1];
  if (lastL && lastL.id === rb.id && t - lastL.t0 < 0.3) {
    lastL.closed = true;
    lastL.kind = "press";
    lastL.x = b.p.x;
    lastL.y = b.p.y;
  } else if (W.told) noteLane(state, rb.id, b.p.x, b.p.y, "press", true);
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
  const keep = lerp(L.keep[1], L.keep[0], force) + (W.keep - 0.5) * 0.08;
  const sp = len(rb.vx, rb.vy);
  const lost = sp * (1 - keep);
  const across = L.knock * (0.6 + 0.4 * force);
  const ma = bulkOf(rb).mass;
  const mb = bulkOf(p).mass * (b.held ? 1.5 : 1);
  const push = (L.shove * (0.5 + 0.5 * force) * (2 * ma)) / (ma + mb);
  let bx = ux * 0.6 - W.nx * way * 0.8;
  let by = uy * 0.6 - W.ny * way * 0.8;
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
}

function shove(state, W, b, vx, vy, dur) {
  const fit = state.runFit;
  const add = (id, k) => W.shoves.push({ id, vx: vx * k, vy: vy * k, t0: state.t, t1: state.t + dur });
  add(b.p.id, 1);
  if (!b.held) return;
  const d = fit.foes.find((f) => f.id === b.group);
  if (!d) return;
  if (d.id !== b.p.id) add(d.id, 0.8);
  for (const id of d.by) if (id !== b.p.id) add(id, 0.7);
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
const PART = { x: 0, y: 0 };
export function wayPart(state, W, rb, d, q, c, left) {
  const L = LANES;
  let k = W.crowded && W.hits === 0 && W.drive !== "" ? L.partCrowded : L.part;
  if (!W.on || left < 0.45 || (W.hits && state.t - W.hitT > 0.5)) k = 1;
  if (W.into && W.intoG === d.id) k = 0;
  PART.x = c.x * k;
  PART.y = c.y * k;
  if (W.drive === d.id && W.hits === 0 && left > 0.2) {
    // Driven back toward where the back is going.
    const m = state.byId[W.into && d.by.includes(W.into) ? W.into : d.by[0]];
    const tx = rb.x + rb.vx * 0.3 - m.x;
    const ty = rb.y + rb.vy * 0.3 - m.y;
    const l = len(tx, ty) || 1;
    const u = clamp((state.t - W.driveT) / 0.3, 0, 1) * (L.drive / 3);
    PART.x = (clamp(tx / l, -0.7, 0.7)) * u;
    PART.y = -1.2 * u;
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
  if (held) return W.crowded && !W.hits && W.drive !== "" ? 0 : 0.8;
  return 0.9;
}

// After everyone else has steered: shoves land and bodies stay out of him.
export function wayAfter(state, W, rb, tackler, misser, dt) {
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
  if (!W.on) return;
  near(state, rb, tackler, misser, 2);
  for (let j = 0; j < nNear; j++) {
    const b = NEAR[j];
    const p = b.p;
    const dx = p.x - rb.x;
    const dy = p.y - rb.y;
    const d = len(dx, dy) || 1e-3;
    if (d > b.g + 0.1) continue;
    const ux = dx / d;
    const uy = dy / d;
    const out = (p.vx - rb.vx) * ux + (p.vy - rb.vy) * uy;
    const want = (b.g - d) * 8;
    if (out < want) {
      const add = Math.min(want - out, (d < b.g * 0.85 ? 60 : 30) * dt);
      p.vx += ux * add;
      p.vy += uy * add;
    }
  }
}

// The move at a man about to miss him. `way` +1 to the carrier's left.
export function wayMove(state, W, rb, q, way, lead) {
  const g = dice(state, `miss:${state.misses.length}`);
  const side = -way; // the carrier goes away from him
  const kind = side < 0 && g.chance(0.36) ? "stiff" : g.pick(["juke", "juke", "spin", "cut"]);
  state.moves.push({ id: rb.id, kind, side, t0: state.t, t1: state.t + lead + 0.35 });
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
  W.over = true;
}

export function carryLaneStep(state, dt, how) {}
