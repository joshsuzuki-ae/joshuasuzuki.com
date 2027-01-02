// The fight inside every held block (state.blocks): two bodies, or three,
// of known mass pushing on each other, trading leverage and ground.
// Recorded in state.fights.
//
// Each man drives with a force that goes with his mass and with the
// leverage his pad level and his angle give him. The net force moves the
// pair, and a spring holds that motion about the path the pair's own code
// means it to take. Who wins and when stays with that code.
//
// The motion is carried as an offset on each man. liftFights() takes it
// off before anyone steers and fightStep() lays it on again, so whatever
// drives the pair, by velocity or straight from a path, carries it and
// reads the path it meant.
//
// state.fightSim is internal.

import { clamp } from "./geom.js";
import { createRng } from "./rng.js";
import { bulkOf } from "./solid-read.js";
import { studiedUntil } from "./unseen.js";

export const FIGHT = {
  on: true,
  dt: 0.1, // seconds between samples of a track
  every: 3, // steps between workings of a fight; bodies glide between
  // Bodies.
  drive: 9, // force a man drives with per kg (kg yd/s²)
  vary: 0.08, // share his mass differs from his position's
  help: 0.55, // share of his drive and mass a second blocker puts in
  massLean: 1.6, // how much of a difference in mass tells in an exchange
  // Ground one side wins over the hold and keeps.
  ground: 0.26, // yards a clear advantage in mass and leverage wins
  groundRate: 1.6, // 1/s it is won at
  massFull: 0.22, // share heavier that is a full advantage
  rushLean: 0.06, // share of mass a rusher's run at the blocker is worth
  levFull: 0.5, // leverage that is a full advantage
  massShare: 0.75, // weight of mass in it, against leverage's 0.5
  padVary: 0.4, // how far each man's pad level differs from hold to hold
  edgeOdds: 0.16, // how much likelier the man with the advantage takes an exchange
  pad: 0.5, // leverage per unit of pad level
  angle: 0.7, // leverage a rusher gains off his blocker's chest
  // Motion about the intended path.
  stiff: 55, // 1/s² the pair is held to that path
  damp: 9, // 1/s
  gain: 4.4, // scale on the net force
  most: 0.24, // yards off the path at most in an exchange
  all: 0.42, // and with the ground won
  sideMost: 0.26,
  twist: 0.45, // share of a sideways push the rusher takes alone
  squeeze: 0.07, // yards the gap closes under full load
  // Impact.
  carry: 0.45, // share of the momentum at contact carried on
  joltFull: 420, // kg yd/s of a full jolt
  // Exchanges.
  beat: [0.42, 0.78], // seconds one lasts
  surge: 0.55, // extra drive in one
  sway: 0.5, // sideways drive in one
  trade: 0.72, // how often the other man answers
  // The win.
  build: 1.0, // seconds before shedAt that leverage turns
  win: 0.6, // leverage it turns by
  settle: 0.4, // seconds before shedAt over which the offset comes off
  out: 7, // 1/s an offset left over comes off after the hold
  // Where the offset comes off altogether, so that what the engine judges
  // and what is seen agree: [yards with none, yards with all of it].
  qb: [1.5, 2.6], // a held rusher off the quarterback
  qbMate: [1.0, 1.8], // and his blocker
  afoot: [2.0, 3.6], // either off a quarterback on the move
  carrier: [2.0, 3.8], // either off the ball carrier
  runCarrier: [1.5, 3.2], // and off the back on a called run
  target: [2.2, 4.0], // and off the man the ball is thrown to
  ahead: 0.25, // seconds ahead that man is looked for
  shoved: 0.8, // seconds the offset stays off after a pile
  screen: 0.6, // share on screen blocks
  rpo: 0.7, // and on RPOs
};

const smooth = (u) => {
  const k = clamp(u, 0, 1);
  return k * k * (3 - 2 * k);
};
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;

function simOf(state) {
  let S = state.fightSim;
  if (!S) {
    S = state.fightSim = { dice: createRng(`${(state.setup && state.setup.seed) ?? 1}:fight`), live: [], men: [], lifted: false, from: 0, quiet: false, how: "play", bumps: 0, n: 0, read: -1 };
  }
  return S;
}

// ------------------------------------------------------------ offsets

const len = (x, y) => Math.sqrt(x * x + y * y);

function manOf(S, id) {
  const M = S.men;
  for (let i = 0; i < M.length; i++) if (M[i].id === id) return M[i];
  const m = { id, x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, gx: 0, gy: 0, on: 0, of: null, bx: 0, by: 0, bvx: 0, bvy: 0, lx: 0, ly: 0, lvx: 0, lvy: 0, svx: 0, svy: 0, qvx: 0, qvy: 0 };
  M.push(m);
  return m;
}

// Before anyone steers: each man back on the path his own code gave him.
export function liftFights(state) {
  const S = state.fightSim;
  if (!S || S.lifted) return;
  S.lifted = true;
  const M = S.men;
  for (let i = 0; i < M.length; i++) {
    const m = M[i];
    const p = state.byId[m.id];
    if (!p) continue;
    p.x = p.x === m.lx ? m.bx : p.x - m.x;
    p.y = p.y === m.ly ? m.by : p.y - m.y;
    p.vx = p.vx === m.lvx ? m.bvx : p.vx - m.vx;
    p.vy = p.vy === m.lvy ? m.bvy : p.vy - m.vy;
  }
}

// Where `p` is seen to be, whether or not the offsets are off just now.
// vx, vy stay the pace of the pair's path, which is what carries on past
// the next exchange. Fills and returns `out`.
export function truePos(state, p, out = { x: 0, y: 0, vx: 0, vy: 0 }) {
  out.x = p.x;
  out.y = p.y;
  out.vx = p.vx;
  out.vy = p.vy;
  const S = state.fightSim;
  if (!S) return out;
  const M = S.men;
  for (let i = 0; i < M.length; i++) {
    const m = M[i];
    if (m.id !== p.id) continue;
    if (S.lifted) {
      out.x += m.x;
      out.y += m.y;
    } else {
      out.vx -= m.vx;
      out.vy -= m.vy;
    }
    break;
  }
  return out;
}

// Runs `test(state, arg, more)` with every man where he is seen to be, at
// the pace of his path. Whatever `test` adds to a man's place or pace is kept.
export function asSeen(state, test, arg, more) {
  const S = state.fightSim;
  if (!S || !S.men.length) return test(state, arg, more);
  const M = S.men;
  if (!S.lifted) {
    // Between steps: only the pace of the swing comes off.
    for (let i = 0; i < M.length; i++) {
      const m = M[i];
      const p = state.byId[m.id];
      if (!p) continue;
      m.svx = p.vx;
      m.svy = p.vy;
      p.vx = m.qvx = p.vx === m.lvx ? m.bvx : p.vx - m.vx;
      p.vy = m.qvy = p.vy === m.lvy ? m.bvy : p.vy - m.vy;
    }
    const res = test(state, arg, more);
    for (let i = 0; i < M.length; i++) {
      const m = M[i];
      const p = state.byId[m.id];
      if (!p) continue;
      p.vx = p.vx === m.qvx ? m.svx : p.vx + m.vx;
      p.vy = p.vy === m.qvy ? m.svy : p.vy + m.vy;
    }
    return res;
  }
  for (let i = 0; i < M.length; i++) {
    const m = M[i];
    const p = state.byId[m.id];
    if (!p) continue;
    m.bx = p.x;
    m.by = p.y;
    p.x = m.lx = m.bx + m.x;
    p.y = m.ly = m.by + m.y;
  }
  S.lifted = false;
  const res = test(state, arg, more);
  S.lifted = true;
  for (let i = 0; i < M.length; i++) {
    const m = M[i];
    const p = state.byId[m.id];
    if (!p) continue;
    p.x = p.x === m.lx ? m.bx : p.x - m.x;
    p.y = p.y === m.ly ? m.by : p.y - m.y;
  }
  return res;
}

// Lays the offsets on again. The step's share of the motion goes in as
// velocity, so that what is read of his pace agrees with where he goes.
function layFights(state, S, dt) {
  const M = S.men;
  let n = 0;
  for (let i = 0; i < M.length; i++) {
    const m = M[i];
    const p = state.byId[m.id];
    if (!p) continue;
    let ex;
    let ey;
    if (m.on > 0) {
      // Gliding to where the fight last put him.
      ex = m.gx;
      ey = m.gy;
      m.on--;
    } else {
      let lim = 3 * dt;
      const k = Math.max(0, 1 - FIGHT.out * dt);
      m.tx = m.x * k;
      m.ty = m.y * k;
      // Off the hold and closing on the ball: back where he is judged.
      const room = roomAt(state, p, p, null, S.how) * FIGHT.all;
      const l = len(m.tx, m.ty);
      if (l > room) {
        m.tx *= room / l;
        m.ty *= room / l;
        lim = 4 * dt;
      }
      if (Math.abs(m.tx) + Math.abs(m.ty) < 0.004) m.tx = m.ty = 0;
      // No faster than a body is shoved.
      ex = m.tx - m.x;
      ey = m.ty - m.y;
      const e = len(ex, ey);
      if (e > lim) {
        ex *= lim / e;
        ey *= lim / e;
      } else if (m.tx === 0 && m.ty === 0) continue; // back on his path
    }
    m.bx = p.x;
    m.by = p.y;
    m.bvx = p.vx;
    m.bvy = p.vy;
    m.vx = ex / dt;
    m.vy = ey / dt;
    p.x = m.bx + m.x;
    p.y = m.by + m.y;
    p.vx = m.lvx = m.bvx + m.vx;
    p.vy = m.lvy = m.bvy + m.vy;
    m.bx += m.bvx * dt;
    m.by += m.bvy * dt;
    m.lx = p.x + p.vx * dt;
    m.ly = p.y + p.vy * dt;
    m.x += ex;
    m.y += ey;
    M[n++] = m;
  }
  if (M.length !== n) M.length = n;
  S.lifted = false;
}

// ------------------------------------------------------------ the hold

const isRun = (kind) => kind === "run" || kind === "climb" || kind === "pull";

function massOf(S, p) {
  return bulkOf(p).mass * (1 + S.dice.range(-1, 1) * FIGHT.vary);
}

// Seconds until the defender is due off this block.
function leftOf(state, f, b, d) {
  const t = state.t;
  const fit = state.runFit;
  if (fit) {
    let m = f.man >= 0 ? fit.men[f.man] : null;
    if (!m || m.id !== b.id) {
      f.man = -1;
      m = null;
      for (let i = 0; i < fit.men.length; i++) if (fit.men[i].id === b.id) {
        f.man = i;
        m = fit.men[i];
        break;
      }
    }
    if (!m || !m.until || (!fit.live && !m.lost)) return 9;
    return m.since + m.until - t;
  }
  const rs = d.rush;
  if (rs && rs.phase === "engaged" && rs.blockerId === b.id) {
    if (state.phase === "live") return rs.shedAt != null ? rs.shedAt - t : 9;
    return rs.keepTo !== undefined ? rs.keepTo - t : 9;
  }
  if (d.blockedUntil > t && d.blockedUntil - t < 20) return d.blockedUntil - t;
  return 9;
}

function begin(state, S, b, d, rec, how) {
  const F = FIGHT;
  const g = S.dice;
  let ux = d.x - b.x;
  let uy = d.y - b.y;
  const gap = len(ux, uy) || 1;
  ux /= gap;
  uy /= gap;
  const mb = massOf(S, b);
  const md = massOf(S, d);
  const vb = b.vx * ux + b.vy * uy;
  const vd = d.vx * ux + d.vy * uy;
  const close = Math.max(0, vb - vd);
  // Two bodies that meet and go on together.
  const both = (mb * vb + md * vd) / (mb + md);
  const blow = ((mb * md) / (mb + md)) * (close + 0.6) * g.range(0.85, 1.15);
  const jolt = clamp(0.12 + (0.88 * blow) / (blow + F.joltFull * 0.6), 0.15, 1);
  const run = isRun(rec.kind) || (rec.kind === "double" && (!!state.runFit || !!(state.rpoRun && state.rpoRun.line) || !!state.runBlocking));
  const f = {
    i: -1, by: b.id, on: d.id, help: null, t0: state.t, kind: rec.kind, run,
    mb, md, mh: 0, ux, uy,
    x: 0, v: clamp(both * F.carry, -1.6, 1.6), // along the axis, + the blocker's way
    s: 0, vs: 0, // across it, + to the blocker's left
    c: 0, vc: -close * 0.25, // change of gap
    padB: g.range(-1, 1) * F.padVary, padD: g.range(-1, 1) * F.padVary,
    gr: 0, gv: 0, // ground won over the hold
    edge: 0, // -1..1 whose advantage in mass and leverage it is
    hit: -9, // when the pair was last shoved from outside
    lb: 0, ld: 0, // pad level now, + lower
    eb: 0, ed: 0, es: 0, // effort now
    push: 0, lev: 0, side: 0, gap,
    k: 1, seen: true,
    bt: state.t, bd: 0, who: 0, bk: "", bdir: 0, bf: 0, n: 0, won: false, last: 0,
    next: 0, held: undefined,
    r1: -1, r2: -1, man: -1, wait: 0, glide: 1, worked: state.t, // steps until worked again
  };
  // The first exchange is the meeting itself.
  const who = run ? (both > -0.3 ? 1 : -1) : both < 0.6 ? -1 : 1;
  // A hold that will be lost early starts with the blocker's pads a little high.
  if (d.rush && state.phase === "live" && !state.runFit && d.rush.winT < 1.6) f.padB -= 0.12;
  if (!S.quiet) {
    f.i = state.fights.length;
    state.fights.push({ by: b.id, on: d.id, help: null, t0: state.t, t1: null, kind: rec.kind, jolt: r2(jolt), beats: [], dt: F.dt, track: [] });
  }
  S.live.push(f);
  start(state, S, f, b, d, who, "drive", 0, clamp(0.45 + 0.5 * jolt, 0, 1));
  return f;
}

function start(state, S, f, b, d, who, kind, dir, force, dur) {
  const F = FIGHT;
  f.bt = state.t;
  f.bd = dur || S.dice.range(F.beat[0], F.beat[1]);
  f.who = who;
  f.bk = kind;
  f.bdir = dir;
  f.bf = force;
  f.n++;
  if (dir) f.last = dir;
  if (f.i >= 0) {
    const by = who < 0 ? d.id : f.help && kind === "drive" && f.n % 3 === 0 ? f.help : b.id;
    state.fights[f.i].beats.push({ t: r3(state.t), dur: r3(f.bd), by, kind, dir, force: r2(force) });
  }
}

// The side, in the blocker's frame, a rusher comes out on.
function winDir(f, d, state) {
  const w = (d.rush && d.rush.winSide) || 0;
  const lx = -f.uy;
  if (w) return (w * lx >= 0 ? 1 : -1) * (Math.abs(lx) < 0.2 ? (f.ux * w > 0 ? 1 : -1) : 1);
  const c = state.carrier ? state.byId[state.carrier] : state.qb;
  return (c.x - d.x) * lx + (c.y - d.y) * f.ux >= 0 ? 1 : -1;
}

const WIN_MOVE = { speed: "rip", power: "drive", inside: "club", swim: "swim" };

function nextBeat(state, S, f, b, d, left, build, go) {
  const F = FIGHT;
  const g = S.dice;
  const move = d.rush && d.rush.move;
  const flip = f.last ? -f.last : g.chance(0.5) ? 1 : -1;
  if (left < 0.75 && !f.won) {
    f.won = true;
    const kind = f.run ? g.pick(["rip", "club", "swim"]) : WIN_MOVE[move] || "rip";
    return start(state, S, f, b, d, -1, kind, winDir(f, d, state), 0.95, clamp(left, 0.4, 0.8));
  }
  if (left > 1.2) f.won = false;
  // Who takes the next one: mostly the man who just gave ground.
  let odds = 0.5 + (f.who > 0 ? -1 : 1) * (F.trade - 0.5) + f.edge * F.edgeOdds - build * 0.5;
  if (f.run) odds += clamp(go * 0.08, -0.08, 0.1);
  const who = g.next() < odds ? 1 : -1;
  const force = clamp(g.range(0.55, 0.9) + 0.15 * f.edge * who, 0.4, 1);
  const u = g.next();
  if (who > 0) {
    if (f.who < 0 && (f.bk === "drive" || f.bk === "pull") && u < (f.run ? 0.35 : 0.6)) return start(state, S, f, b, d, 1, "anchor", 0, force);
    if (u < (f.run ? 0.6 : 0.4)) return start(state, S, f, b, d, 1, "drive", 0, force);
    if (u < 0.78) return start(state, S, f, b, d, 1, "reset", flip, force * 0.85);
    return start(state, S, f, b, d, 1, "lean", flip, force);
  }
  const dir = build > 0.3 ? winDir(f, d, state) : flip;
  let kind;
  if (f.bk === "anchor" && u < 0.4) kind = "pull";
  else if (move === "power" && !f.run) kind = u < 0.55 ? "drive" : u < 0.8 ? "club" : "pull";
  else if (move === "speed" && !f.run) kind = u < 0.3 ? "drive" : u < 0.65 ? "rip" : u < 0.85 ? "lean" : "club";
  else if (move === "swim") kind = u < 0.35 ? "drive" : u < 0.65 ? "club" : "swim";
  else kind = u < 0.4 ? "drive" : u < 0.58 ? "club" : u < 0.72 ? "rip" : u < 0.86 ? "pull" : "lean";
  return start(state, S, f, b, d, -1, kind, kind === "drive" || kind === "pull" ? 0 : dir, force);
}

// What each exchange asks of the man driving it: drive along, sideways,
// how much lower his pads go, and how the gap opens.
const MOVES = {
  drive: { go: 1, across: 0, low: 0.6, open: -1 },
  anchor: { go: 0.9, across: 0, low: 1, open: -0.4 },
  club: { go: 0.7, across: 0.8, low: 0.3, open: -0.6 },
  swim: { go: 0.6, across: 1, low: -0.2, open: 0.2 },
  rip: { go: 0.75, across: 0.9, low: 0.9, open: -0.3 },
  pull: { go: -0.8, across: 0.3, low: -0.3, open: 1 },
  reset: { go: 0.6, across: 0.6, low: 0.5, open: 0.8 },
  lean: { go: 0.3, across: 1.1, low: 0.4, open: 0 },
};

// The way the blocker means to keep his man: away from the ball.
function offSquare(state, f, b, d, how) {
  let qx;
  let qy;
  if (f.run || how === "fit") {
    qx = 0;
    qy = 1;
  } else {
    const c = state.phase === "yac" && state.carrier ? state.byId[state.carrier] : state.qb;
    qx = d.x - c.x;
    qy = d.y - c.y;
    const l = len(qx, qy) || 1;
    qx /= l;
    qy /= l;
  }
  return clamp(1 - (qx * f.ux + qy * f.uy), 0, 1.5);
}

const ramp = (g, r) => (g >= r[1] ? 1 : g <= r[0] ? 0 : smooth((g - r[0]) / (r[1] - r[0])));
// Yards between `p` and `c`, now or a moment on, whichever is less.
function closing(p, c) {
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  const ex = dx + (p.vx - c.vx) * FIGHT.ahead;
  const ey = dy + (p.vy - c.vy) * FIGHT.ahead;
  return Math.sqrt(Math.min(dx * dx + dy * dy, ex * ex + ey * ey));
}

// The share of an offset `b`, `d` and `h` may show where they stand.
function roomAt(state, b, d, h, how) {
  const F = FIGHT;
  let c = null;
  let r = F.carrier;
  let rb = r;
  if (state.tackle && state.tackle.carrier) c = state.byId[state.tackle.carrier];
  else if (state.phase === "yac") c = state.carrier ? state.byId[state.carrier] : null;
  else if (state.phase === "air") {
    const ball = state.ball;
    c = ball && ball.targetId ? state.byId[ball.targetId] : null;
    r = rb = F.target;
  } else if (state.phase === "live") {
    if (how === "fit" || state.runFit) {
      c = state.byRole && state.byRole.rb;
      r = rb = F.runCarrier;
    } else {
      c = state.qb;
      const afoot = !!state.qbRunner || !!state.scramble || !!(state.qbBody && state.qbBody.on);
      r = afoot ? F.afoot : F.qb;
      rb = afoot ? F.afoot : F.qbMate;
      if (state.rpoRun && state.byRole && state.byRole.rb && state.byRole.rb !== b && !state.qbPulled) {
        const o = state.byRole.rb;
        const k = Math.min(ramp(closing(d, o), F.runCarrier), b !== d ? ramp(closing(b, o), F.runCarrier) : 1);
        return Math.min(k, ramp(closing(d, c), r), b !== d ? ramp(closing(b, c), rb) : 1);
      }
    }
  }
  if (how === "carry") r = rb = F.runCarrier;
  if (!c || c === b) return 1;
  let k = ramp(closing(d, c), r);
  if (k > 0 && b !== d) k = Math.min(k, ramp(closing(b, c), rb));
  if (k > 0 && h) k = Math.min(k, ramp(closing(h, c), rb));
  return k;
}

function shareOf(state, f) {
  const F = FIGHT;
  let k = 1;
  if (f.kind === "screen" || (f.kind === "stalk" && !state.runFit)) k = F.screen;
  else if (state.rpoRun && !state.runFit) k = F.rpo;
  const since = state.t - f.hit;
  if (since < F.shoved) k *= smooth((since - F.shoved * 0.6) / (F.shoved * 0.4));
  return k;
}

// A shove from outside (a pile) goes on to the hold's own path, and the
// offset gives way to it.
function noteShoves(state, S) {
  const B = state.bumps;
  if (!B || S.bumps === B.length) return;
  if (S.bumps > B.length) S.bumps = 0;
  for (; S.bumps < B.length; S.bumps++) {
    const u = B[S.bumps];
    if (u.kind !== "pile" && u.kind !== "hit") continue;
    for (const f of S.live) {
      if (f.on === u.a || f.on === u.b || f.by === u.a || f.by === u.b || (f.help && (f.help === u.a || f.help === u.b))) {
        f.hit = state.t;
        f.wait = 0;
      }
    }
  }
}

// Sends `id` gliding to the offset (x, y) over the next `n` steps.
function lay(S, id, of, x, y, hurry, n, dt) {
  const m = manOf(S, id);
  let ex = x - m.x;
  let ey = y - m.y;
  const lim = (hurry ? 4 : 3) * dt * n;
  const e = len(ex, ey);
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  m.gx = ex / n;
  m.gy = ey / n;
  m.on = n;
  m.of = of;
}

// Stops whoever was gliding with the fight on `of` (or only `id`).
function halt(S, of, id) {
  const M = S.men;
  for (let i = 0; i < M.length; i++) if (M[i].of === of && (id === null || M[i].id === id)) M[i].on = 0;
}

// Works the fight on over the `dt` seconds since it last was, and sends
// the bodies gliding there over the next `n` steps of `step` seconds.
function work(state, S, f, b, d, h, dt, how, n, step) {
  const F = FIGHT;
  const t = state.t;
  let ux = d.x - b.x;
  let uy = d.y - b.y;
  const gap = len(ux, uy);
  if (gap > 0.2) {
    // The axis follows slowly, so a quick turn doesn't fling the offset.
    const e = Math.min(1, dt * 6);
    ux = f.ux + (ux / gap - f.ux) * e;
    uy = f.uy + (uy / gap - f.uy) * e;
    const l = len(ux, uy) || 1;
    f.ux = ux / l;
    f.uy = uy / l;
  }
  ux = f.ux;
  uy = f.uy;
  const lx = -uy;
  const ly = ux;
  const go = ((b.vx + d.vx) * ux + (b.vy + d.vy) * uy) * 0.5;
  const across = ((b.vx + d.vx) * lx + (b.vy + d.vy) * ly) * 0.5;

  const left = how === "struggle" ? 9 : leftOf(state, f, b, d);
  const live = state.phase === "live" || !!state.runFit || f.kind === "screen" || f.kind === "stalk";
  // (In the pocket a second blocker only puts the win off.)
  const due = live && (!h || (!!state.pocket && !state.runFit));
  const build = due ? smooth(1 - left / F.build) : 0;
  // Whose advantage it is: the heavier side, and the one lower and squarer.
  const off = h ? 0 : offSquare(state, f, b, d, how);
  const hip = d.rush && d.rush.hip && state.phase === "live" ? d.rush.hip : 0;
  const mean = (f.mb + f.md) / 2;
  const heavy = clamp(((f.mb + f.mh * F.help * 0.5 - f.md) / mean - (f.run ? 0.03 : F.rushLean)) / F.massFull, -1, 1);
  const low = F.pad * (f.padB - f.padD) - F.angle * Math.max(0, off - 0.25) * 0.6 - 0.3 * hip + 0.05;
  f.edge = clamp(heavy * F.massShare + (low / F.levFull) * 0.6, -1, 1);

  if (t >= f.bt + f.bd - 1e-6 || (!f.won && build > 0 && left < 0.55 && t - f.bt > 0.25)) nextBeat(state, S, f, b, d, due ? left : 9, build, go);

  // Effort through the exchange: quick on, easing off.
  const mv = MOVES[f.bk];
  const u = clamp((t - f.bt) / f.bd, 0, 1);
  const env = smooth(u / 0.25) * (1 - 0.75 * smooth((u - 0.45) / 0.55)) * f.bf;
  const e = Math.min(1, dt * 14);
  f.eb += ((f.who > 0 ? env * mv.go : 0) - f.eb) * e;
  f.ed += ((f.who < 0 ? env * mv.go : 0) - f.ed) * e;
  f.es += (env * mv.across * f.bdir - f.es) * e;
  f.lb += ((f.who > 0 ? mv.low * f.bf : -0.2) - f.lb) * Math.min(1, dt * 8);
  f.ld += ((f.who < 0 ? mv.low * f.bf : -0.2) - f.ld) * Math.min(1, dt * 8);

  // Leverage: the lower pads, the squarer man.
  let lev = F.pad * (f.padB - f.padD) + F.pad * (f.lb - f.ld) * 0.6 - F.angle * Math.max(0, off - 0.25) * 0.6 - 0.3 * hip;
  lev += (f.run ? 0.12 : 0.05) + (h ? 0.2 : 0);
  lev = lev * (1 - 0.6 * build) - F.win * build * 1.3;
  lev = clamp(lev, -1, 1);

  // Forces. An even pair is matched; mass and leverage tip it.
  const mb = f.mb + f.mh * F.help;
  const wb = mean + (mb - mean) * F.massLean * (h ? 0.2 : 0.5);
  const wd = mean + (f.md - mean) * F.massLean * 0.5;
  const fb = F.drive * wb * (1 + 0.35 * lev) * (1 + F.surge * f.eb);
  const fd = F.drive * wd * (1 - 0.35 * lev) * (1 + F.surge * f.ed);
  const M = f.mb + f.md + f.mh * F.help;
  const net = ((fb - fd) / M) * F.gain;
  // Ground the side with the advantage wins slowly and keeps.
  const gw = f.edge * F.ground;
  f.gv += ((gw - f.gr) * F.groundRate * 4 - f.gv * 4) * dt;
  f.gr += f.gv * dt;
  // Sideways: the man driving it, and a winner working to his side.
  let side = f.es * F.sway;
  if (build > 0) side += winDir(f, d, state) * build * 0.3;
  if (h) {
    // A second blocker turns the pair away from his own side.
    const hs = (h.x - b.x) * lx + (h.y - b.y) * ly;
    side -= clamp(hs, -1, 1) * 0.12;
  }
  const fs = ((F.drive * (f.who > 0 ? f.mb : f.md) * side) / M) * F.gain * 1.6;
  // The gap between them gives under load.
  const want = mv.open * env * F.squeeze;
  const parts = dt > 0.02 ? 2 : 1;
  const w = dt / parts;
  for (let i = 0; i < parts; i++) {
    f.v += (net - F.stiff * f.x - F.damp * f.v) * w;
    f.x += f.v * w;
    if (f.x > F.most || f.x < -F.most) {
      f.x = clamp(f.x, -F.most, F.most);
      f.v *= 0.5;
    }
    f.vs += (fs - F.stiff * f.s - F.damp * f.vs) * w;
    f.s += f.vs * w;
    if (f.s > F.sideMost || f.s < -F.sideMost) {
      f.s = clamp(f.s, -F.sideMost, F.sideMost);
      f.vs *= 0.5;
    }
    f.vc += ((want - f.c) * 120 - f.vc * 16) * w;
    f.c = clamp(f.c + f.vc * w, -0.1, 0.1);
  }

  // What is read of it.
  const scale = (F.drive * mean * 0.5) / M * F.gain;
  let push = net / scale + f.edge * 0.2;
  push += f.run ? clamp(go * 0.25, -0.35, 0.4) : clamp((go + 1.2) * 0.15, -0.2, 0.25);
  push = push * (1 - 0.5 * build) - 0.55 * build;
  const q = Math.min(1, dt * 12);
  if (f.n === 1 && t === f.t0) {
    f.push = clamp(f.who * 0.5 + f.v * 0.3, -1, 1);
    f.lev = lev;
  }
  f.push += (clamp(push, -1, 1) - f.push) * q;
  f.lev += (lev - f.lev) * q;
  f.side += (clamp(side * 2.2 + (f.run ? clamp(across * 0.15, -0.3, 0.3) : 0), -1, 1) - f.side) * q;

  // Laid on the bodies.
  let k = shareOf(state, f);
  if (left < F.settle && how !== "struggle") k *= smooth(left / F.settle);
  if (how === "struggle") k *= 0.5;
  const room = roomAt(state, b, d, h, how);
  k *= room;
  // Off quickly, on gently.
  f.k += (k - f.k) * Math.min(1, dt * (k < f.k ? 14 : 5));
  const x = clamp(f.x + f.gr, -F.all, F.all) * f.k;
  const s = f.s * f.k;
  // The lighter man gives more of the gap.
  const c = f.c * f.k;
  const cb = (c * f.md) / (f.mb + f.md);
  const cd = c - cb;
  const sb = s * (1 - F.twist * 0.5);
  const sd = s * (1 + F.twist * 0.5);
  const hurry = room < 0.5 || t - f.hit < F.shoved;
  lay(S, b.id, f.on, ux * (x - cb) + lx * sb, uy * (x - cb) + ly * sb, hurry, n, step);
  lay(S, d.id, f.on, ux * (x + cd) + lx * sd, uy * (x + cd) + ly * sd, hurry, n, step);
  if (h) lay(S, h.id, f.on, ux * x + lx * s, uy * x + ly * s, hurry, n, step);
  f.gap = gap + c;
  if (f.i >= 0) {
    const K = state.fights[f.i].track;
    while (t >= f.t0 + f.next * F.dt - 1e-6) {
      K.push(r2(f.push), r2(f.lev), r2(f.side), r2(f.gap));
      f.next++;
    }
  }
}

// ------------------------------------------------------------ each step

const foes = [];
const firsts = [];
const seconds = [];
const at1 = [];
const at2 = [];

// Whether every fight still stands on the records it was read from.
function unchanged(S, L) {
  if (S.read !== L.length) return false;
  const live = S.live;
  for (let i = 0; i < live.length; i++) {
    const f = live[i];
    const r = L[f.r1];
    if (!r || (r.t1 !== null && r.t1 !== undefined)) return false;
    if (f.r2 >= 0) {
      const o = L[f.r2];
      if (!o || (o.t1 !== null && o.t1 !== undefined)) return false;
    }
  }
  return true;
}

function advance(state, S, f, b, d, h, dt, how) {
  if (f.wait > 0) {
    f.wait--;
    return;
  }
  const span = clamp(state.t - f.worked, dt, 0.1);
  f.worked = state.t;
  f.wait = f.glide - 1;
  work(state, S, f, b || state.byId[f.by], d || state.byId[f.on], h || (f.help ? state.byId[f.help] : null), span, how, f.glide, dt);
  f.glide = FIGHT.every;
}

export function fightStep(state, dt, how) {
  if (!FIGHT.on || !(dt > 0)) {
    if (state.fightSim && state.fightSim.lifted && dt > 0) layFights(state, state.fightSim, dt);
    return;
  }
  const L = state.blocks;
  if (!L) return;
  if (!L.length && !state.fightSim) return;
  const S = simOf(state);
  if (!S.lifted) liftFights(state);
  S.quiet = studiedUntil(state) !== undefined;
  if (S.how !== how) {
    S.how = how;
    S.read = -1;
  }
  noteShoves(state, S);
  if (unchanged(S, L)) {
    const live = S.live;
    for (let i = 0; i < live.length; i++) {
      const f = live[i];
      if (f.wait > 0) f.wait--;
      else advance(state, S, f, null, null, null, dt, how);
    }
    layFights(state, S, dt);
    return;
  }
  S.read = L.length;
  // Who holds whom now.
  let n = 0;
  let from = L.length;
  for (let i = S.from; i < L.length; i++) {
    const r = L[i];
    if (r.t1 !== null && r.t1 !== undefined) continue;
    if (i < from) from = i;
    let j = 0;
    while (j < n && foes[j] !== r.on) j++;
    if (j === n) {
      foes[n] = r.on;
      firsts[n] = r;
      seconds[n] = null;
      at1[n] = i;
      at2[n] = -1;
      n++;
    } else if (r.by !== firsts[j].by) {
      const d = state.byId[r.on];
      // The man the rusher names holds him; the other helps.
      if ((firsts[j].kind === "double" && r.kind !== "double") || (d && d.rush && d.rush.blockerId === r.by && r.kind === "double" && firsts[j].kind === "double" && !state.runFit)) {
        seconds[j] = firsts[j];
        firsts[j] = r;
        at2[j] = at1[j];
        at1[j] = i;
      } else if (!seconds[j]) {
        seconds[j] = r;
        at2[j] = i;
      }
    }
  }
  // (A record closed this step may be opened again.)
  S.from = Math.min(from, Math.max(0, L.length - 12));
  const live = S.live;
  for (let i = 0; i < live.length; i++) live[i].seen = false;
  for (let j = 0; j < n; j++) {
    const r = firsts[j];
    const o = seconds[j];
    firsts[j] = seconds[j] = null;
    const b = state.byId[r.by];
    const d = state.byId[r.on];
    if (!b || !d) continue;
    let f = null;
    for (let i = 0; i < live.length; i++) if (live[i].on === r.on) f = live[i];
    if (f && f.by !== r.by) {
      end(state, f);
      f = null;
    }
    if (!f) {
      f = begin(state, S, b, d, r, how);
      // Fights take turns, so that no one step works them all.
      f.glide = 1 + (S.n++ % FIGHT.every);
      f.worked = state.t - dt;
    } else if (f.held !== undefined) {
      f.held = undefined;
      f.wait = 0;
      f.worked = state.t - dt;
      if (f.i >= 0) {
        const rec = state.fights[f.i];
        rec.t1 = null;
        if (f.help) rec.helpT1 = null;
      }
    }
    f.seen = true;
    f.r1 = at1[j];
    f.r2 = at2[j];
    const h = o ? state.byId[o.by] : null;
    const hid = h ? h.id : null;
    if (hid !== f.help) {
      if (f.help) halt(S, f.on, f.help);
      f.help = hid;
      f.wait = 0;
      f.mh = h ? massOf(S, h) : 0;
      if (f.i >= 0) {
        const rec = state.fights[f.i];
        if (h) {
          rec.help = hid;
          rec.helpT0 = r3(state.t);
          rec.helpT1 = null;
        } else rec.helpT1 = r3(state.t);
      }
      if (h) f.v += 0.5;
    }
    advance(state, S, f, b, d, h, dt, how);
  }
  let m = 0;
  for (let i = 0; i < live.length; i++) {
    if (live[i].seen) live[m++] = live[i];
    else if (live[i].held === undefined) end(state, live[i]);
  }
  if (live.length !== m) live.length = m;
  layFights(state, S, dt);
}

function end(state, f) {
  f.seen = false;
  halt(state.fightSim, f.on, null);
  if (f.i < 0) return;
  const rec = state.fights[f.i];
  if (rec.t1 === null) rec.t1 = state.t;
  if (rec.help && rec.helpT1 === null) rec.helpT1 = r3(state.t);
}

// At the whistle. A hold closed by a handoff may carry on into the run.
export function endFights(state) {
  for (const f of state.fights) {
    if (f.t1 == null) f.t1 = state.t;
    if (f.help && f.helpT1 == null) f.helpT1 = r3(state.t);
  }
  const S = state.fightSim;
  if (!S) return;
  S.read = -1;
  if (S.lifted) {
    // Ended mid-step: leave each man where he was seen.
    for (const m of S.men) {
      const p = state.byId[m.id];
      if (!p) continue;
      m.bx = p.x;
      m.by = p.y;
      m.bvx = p.vx;
      m.bvy = p.vy;
      p.x = m.lx = p.x + m.x;
      p.y = m.ly = p.y + m.y;
      p.vx = m.lvx = p.vx + m.vx;
      p.vy = m.lvy = p.vy + m.vy;
    }
    S.lifted = false;
  }
  if (state.handoffT === state.t && state.run) {
    // The carry is planned from where the men are seen: they stand there.
    S.men.length = 0;
    for (const f of S.live) {
      f.held = state.t;
      f.x = f.v = f.s = f.vs = f.c = f.vc = f.gr = f.gv = f.k = 0;
    }
    return;
  }
  S.live.length = 0;
}
