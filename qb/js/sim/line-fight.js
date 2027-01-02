// The fight inside every held block (state.blocks): two bodies, or three,
// of known mass pushing on each other, trading leverage and ground.
// Recorded in state.fights.
//
// Each man drives with a force that goes with his mass and with the
// leverage his pad level and his angle give him. Each exchange carries the
// pair one way, to a spot about the path the pair's own code means it to
// take, and holds it there until the next. Who wins and when stays with
// that code.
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
  every: 3, // steps between workings of a fight; bodies follow every step
  // Bodies.
  drive: 9, // force a man drives with per kg (kg yd/s²)
  vary: 0.08, // share his mass differs from his position's
  help: 0.55, // share of his drive and mass a second blocker puts in
  massLean: 1.6, // how much of a difference in mass tells in an exchange
  // Ground one side wins over the hold and keeps.
  ground: 0.3, // yards a clear advantage in mass and leverage wins
  groundIn: 0.8, // seconds that takes
  massFull: 0.22, // share heavier that is a full advantage
  rushLean: 0.04, // share of mass a rusher's run at the blocker is worth
  levFull: 0.5, // leverage that is a full advantage
  massShare: 0.75, // weight of mass in it, against leverage's 0.8
  padVary: 0.4, // how far each man's pad level differs from hold to hold
  edgeOdds: 0.16, // how much likelier the man with the advantage takes an exchange
  pad: 0.5, // leverage per unit of pad level
  angle: 0.7, // leverage a rusher gains off his blocker's chest
  // Motion about the intended path.
  gain: 4.4, // scale on the net force
  stroke: 0.17, // yards an exchange carries the pair off where it rests
  least: 0.1, // and at least, when the same man drives again
  most: 0.26, // yards off that spot at most
  reach: 0.42, // yards one exchange carries it at most
  all: 0.4, // and off the path with the ground won
  sway: 0.13, // yards an exchange carries it sideways
  sideMost: 0.18,
  twist: 0.4, // share of a sideways push the rusher takes alone
  squeeze: 0.05, // yards the gap closes under full load
  // How the bodies follow: eased in and out.
  follow: 8, // 1/s
  top: 1.0, // yd/s at most
  ease: 6, // yd/s per second
  hurryTop: 1.9, // the same when the ball is close
  hurryEase: 12,
  close: 1.5, // yards from the ball inside which it comes off that fast
  calm: 0.6, // seconds after a man turns back before the fight turns him again
  creep: 0.2, // yd/s he may still drift back meanwhile
  // Impact.
  carry: 0.06, // yards more the first exchange goes per yd/s carried in
  joltFull: 420, // kg yd/s of a full jolt
  // Exchanges.
  beat: [0.5, 0.8], // seconds one lasts
  surge: 0.55, // extra drive in one
  trade: 0.72, // how often the other man answers
  // The win.
  build: 1.0, // seconds before shedAt that leverage turns
  win: 0.6, // leverage it turns by
  settle: 0.7, // seconds before shedAt over which the offset eases off
  keep: 0.35, // share of it still there when he comes off
  out: 0.5, // yd/s an offset left over comes off after the hold
  outRun: 0.25, // and more per yd/s he runs
  // Room taken away comes back slowly.
  wait: 0.6, // seconds before it starts to
  rise: 1.2, // share a second
  // Where the offset comes off altogether, so that what the engine judges
  // and what is seen agree: [yards with none, yards with all of it].
  qb: [1.6, 2.9], // a held rusher off the quarterback
  qbMate: [1.1, 2.1], // and his blocker
  afoot: [2.4, 4.4], // either off a quarterback on the move
  carrier: [2.2, 4.2], // either off the ball carrier
  runCarrier: [1.7, 3.6], // and off the back on a called run
  target: [2.3, 4.3], // and off the man the ball is thrown to
  ahead: 0.3, // seconds ahead that man is looked for
  after: 0.6, // share of a stroke after the throw or with the quarterback moving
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
    S = state.fightSim = { dice: createRng(`${(state.setup && state.setup.seed) ?? 1}:fight`), live: [], men: [], lifted: false, from: 0, quiet: false, how: "play", bumps: 0, n: 0, read: -1, up: false, ph: "live" };
  }
  return S;
}

// ------------------------------------------------------------ offsets

const len = (x, y) => Math.sqrt(x * x + y * y);

function findMan(S, id) {
  const M = S.men;
  for (let i = 0; i < M.length; i++) if (M[i].id === id) return M[i];
  return null;
}

function manOf(S, id) {
  const M = S.men;
  for (let i = 0; i < M.length; i++) if (M[i].id === id) return M[i];
  const m = { id, x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, on: false, of: null, hurry: 0, hx: 0, hy: 0, rx: 0, ry: 0, turn: -9, look: 0, bx: 0, by: 0, bvx: 0, bvy: 0, lx: 0, ly: 0, lvx: 0, lvy: 0, svx: 0, svy: 0, qvx: 0, qvy: 0 };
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

// How hard an offset has to come off, 0..1, after roomAt().
function urgency(room) {
  const F = FIGHT;
  return room >= 1 ? 0 : clamp((F.close + 1.2 - near) / 1.2, 0, 1);
}

// Lays the offsets on again. The step's share of the motion goes in as
// velocity, so that what is read of his pace agrees with where he goes.
function layFights(state, S, dt) {
  const F = FIGHT;
  const M = S.men;
  const t = state.t;
  let n = 0;
  for (let i = 0; i < M.length; i++) {
    const m = M[i];
    const p = state.byId[m.id];
    if (!p) continue;
    const bvx = p.vx;
    const bvy = p.vy;
    let top = F.top;
    let acc = F.ease;
    let rate = F.follow;
    if (!m.on) {
      m.tx = m.ty = 0;
      if (m.look-- <= 0) {
        m.look = 3;
        // Off the hold and closing on the ball: back where he is judged.
        const room = roomAt(state, p, p, null, S.how);
        m.hurry = len(m.x, m.y) > room * F.all + 0.02 ? urgency(room) : 0;
      }
      top = F.out + F.outRun * Math.min(6, len(bvx, bvy));
      rate = 3;
    }
    const hu = m.hurry;
    if (hu > 0) {
      top += (F.hurryTop - top) * hu;
      acc += (F.hurryEase - acc) * hu;
      rate += (10 - rate) * hu;
    }
    // Toward the spot, no faster than he can still stop from.
    const dx = m.tx - m.x;
    const dy = m.ty - m.y;
    const e = len(dx, dy);
    let wx = 0;
    let wy = 0;
    if (e > 1e-5) {
      const sp = Math.min(top, e * rate, Math.sqrt(1.4 * acc * e)) / e;
      wx = dx * sp;
      wy = dy * sp;
    }
    // Having just turned back, he doesn't turn back again for the fight.
    if (hu < 0.5 && t - m.turn < F.calm) {
      const rx = bvx + wx;
      const ry = bvy + wy;
      const along = rx * m.hx + ry * m.hy;
      if (along < -F.creep) {
        const mine = wx * m.hx + wy * m.hy;
        if (mine < 0) {
          const cut = Math.min(-mine, -F.creep - along);
          wx += m.hx * cut;
          wy += m.hy * cut;
        }
      }
    }
    let ax = wx - m.vx;
    let ay = wy - m.vy;
    const a = len(ax, ay);
    const lim = acc * dt;
    if (a > lim) {
      ax *= lim / a;
      ay *= lim / a;
    }
    m.vx += ax;
    m.vy += ay;
    if (!m.on && e < 0.01 && Math.abs(m.vx) + Math.abs(m.vy) < 0.1) continue; // back on his path
    // Which way he has been going, and when he last turned back.
    const q = Math.min(1, dt * 15);
    m.rx += (bvx + m.vx - m.rx) * q;
    m.ry += (bvy + m.vy - m.ry) * q;
    const r = len(m.rx, m.ry);
    if (r > 0.3) {
      const ux = m.rx / r;
      const uy = m.ry / r;
      if (ux * m.hx + uy * m.hy < 0) m.turn = t;
      m.hx = ux;
      m.hy = uy;
    }
    const ex = m.vx * dt;
    const ey = m.vy * dt;
    m.bx = p.x;
    m.by = p.y;
    m.bvx = bvx;
    m.bvy = bvy;
    p.x = m.bx + m.x;
    p.y = m.by + m.y;
    p.vx = m.lvx = bvx + m.vx;
    p.vy = m.lvy = bvy + m.vy;
    m.bx += bvx * dt;
    m.by += bvy * dt;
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

function begin(state, S, b, d, h, rec) {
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
    x: 0, s: 0, // where the exchange carries the pair, along and across the axis
    wx: 0, wy: 0, // the same on the field
    c: 0, // change of gap
    into: clamp(both * F.carry, -0.1, 0.1), // carried in from the meeting
    fresh: true, // an exchange has begun and has no spot yet
    stood: false, // the ground won is in the path itself
    low: -9, // when room was last taken away
    lean: 0,
    padB: g.range(-1, 1) * F.padVary, padD: g.range(-1, 1) * F.padVary,
    edge: 0, // -1..1 whose advantage in mass and leverage it is
    hit: -9, // when the pair was last shoved from outside
    lb: 0, ld: 0, // pad level now, + lower
    eb: 0, ed: 0, es: 0, // effort now
    push: 0, lev: 0, side: 0, gap,
    k: -1, seen: true,
    bt: state.t, bd: 0, who: 0, bk: "", bdir: 0, bf: 0, n: 0, won: false, last: 0,
    next: 0, held: false,
    r1: -1, r2: -1, man: -1, wait: 0, glide: 1, worked: state.t, // steps until worked again
  };
  // Taken over from another hold: carry on from where he stands.
  const was = findMan(S, d.id);
  if (was) {
    f.wx = was.x;
    f.wy = was.y;
  }
  // The first exchange is the meeting itself.
  const who = run ? (both > -0.3 ? 1 : -1) : both < 0.6 ? -1 : 1;
  // A hold that will be lost early starts with the blocker's pads a little high.
  if (d.rush && state.phase === "live" && !state.runFit && d.rush.winT < 1.6) f.padB -= 0.12;
  if (h) {
    f.help = h.id;
    f.mh = massOf(S, h);
  }
  if (!S.quiet) {
    f.i = state.fights.length;
    const out = { by: b.id, on: d.id, help: f.help, t0: state.t, t1: null, kind: rec.kind, jolt: r2(jolt), beats: [], dt: F.dt, track: [] };
    if (h) {
      out.helpT0 = r3(state.t);
      out.helpT1 = null;
    }
    state.fights.push(out);
  }
  S.live.push(f);
  // Against two men the first shove is short.
  start(state, S, f, b, d, who, "drive", 0, clamp(0.45 + 0.5 * jolt, 0, 1), h && who < 0 ? g.range(0.4, 0.5) : 0);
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
  f.fresh = true;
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
    return start(state, S, f, b, d, -1, kind, winDir(f, d, state), 0.95, clamp(left, 0.5, 0.8));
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

// Whether the quarterback has left his spot with the ball.
const afoot = (state) => state.phase === "live" && !state.runFit && (!!state.qbRunner || !!state.scramble || !!(state.qbBody && state.qbBody.on));

let near = 99; // yards to the ball, from the last roomAt()

// The share of an offset `b`, `d` and `h` may show where they stand.
function roomAt(state, b, d, h, how) {
  const F = FIGHT;
  near = 99;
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
      const up = afoot(state);
      r = up ? F.afoot : F.qb;
      rb = up ? F.afoot : F.qbMate;
      if (state.rpoRun && state.byRole && state.byRole.rb && state.byRole.rb !== b && !state.qbPulled) {
        const o = state.byRole.rb;
        const k = Math.min(ramp(closing(d, o), F.runCarrier), b !== d ? ramp(closing(b, o), F.runCarrier) : 1);
        return Math.min(k, ramp(closing(d, c), r), b !== d ? ramp(closing(b, c), rb) : 1);
      }
    }
  }
  if (how === "carry") r = rb = F.runCarrier;
  if (!c || c === b) return 1;
  const gd = closing(d, c);
  near = gd;
  let k = ramp(gd, r);
  if (b !== d) {
    const gb = closing(b, c);
    // (A blocker may stand nearer than his man.)
    near = Math.min(near, gb + r[0] - rb[0]);
    if (k > 0) k = Math.min(k, ramp(gb, rb));
  }
  if (h) {
    const gh = closing(h, c);
    near = Math.min(near, gh + r[0] - rb[0]);
    if (k > 0) k = Math.min(k, ramp(gh, rb));
  }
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

// Sends `id` toward the offset (x, y).
function lay(S, p, of, x, y, hurry) {
  let m = findMan(S, p.id);
  if (!m) {
    m = manOf(S, p.id);
    const v = len(p.vx, p.vy);
    m.rx = p.vx;
    m.ry = p.vy;
    if (v > 0.3) {
      m.hx = p.vx / v;
      m.hy = p.vy / v;
    }
  }
  m.tx = x;
  m.ty = y;
  m.on = true;
  m.of = of;
  m.hurry = hurry;
}

// Lets go of whoever was moving with the fight on `of` (or only `id`).
function halt(S, of, id) {
  const M = S.men;
  for (let i = 0; i < M.length; i++) if (M[i].of === of && (id === null || M[i].id === id)) {
    M[i].on = false;
    M[i].hurry = 0;
    M[i].look = 0;
  }
}

// Where the exchange just begun carries the pair.
function stroke(f, h, mv, k, late, left, t) {
  const F = FIGHT;
  const ux = f.ux;
  const uy = f.uy;
  const lx = -uy;
  const ly = ux;
  const a = f.wx * ux + f.wy * uy;
  const c = f.wx * lx + f.wy * ly;
  const home = f.stood ? 0 : f.edge * F.ground * k * Math.min(1, (t - f.t0 + f.bd * 0.8) / F.groundIn);
  const way = mv.go < 0 ? -f.who : f.who;
  // The heavier man and the one with the advantage carry it further.
  const mb = f.mb + f.mh * F.help;
  const heft = clamp(f.who > 0 ? mb / f.md : f.md / mb, 0.7, 1.4);
  const size = (late ? F.after : 1) * Math.min(1, k * 1.5);
  const amp = F.stroke * Math.abs(mv.go) * (0.5 + 0.7 * f.bf) * heft * (1 + 0.6 * f.edge * way) * size;
  let to = way * amp;
  if (f.n === 1) to += f.into * size;
  else {
    // The same way again: a little further on.
    const now = a - home;
    if ((to - now) * way < F.least * size) to = now + way * F.least * size * Math.abs(mv.go);
  }
  to = clamp(to, -F.most, F.most);
  let ac = f.bdir ? f.bdir * F.sway * mv.across * (0.5 + 0.7 * f.bf) * size : c * 0.5;
  if (h) ac -= f.lean * size;
  ac = clamp(ac, -F.sideMost, F.sideMost);
  const cap = F.all * k;
  let na = clamp(home + to, -cap, cap);
  na = a + clamp(na - a, -F.reach, F.reach);
  if (left < F.settle + 0.2 && left > -0.3) {
    // About to come off: only what brings the pair back toward its path.
    na = Math.abs(na) < Math.abs(a) && na * a >= 0 ? na : na * a < 0 ? a * 0.3 : a;
    ac = Math.abs(ac) < Math.abs(c) && ac * c >= 0 ? ac : c * 0.6;
  }
  f.wx = ux * na + lx * ac;
  f.wy = uy * na + ly * ac;
}

// Works the fight on over the `dt` seconds since it last was.
function work(state, S, f, b, d, h, dt, how) {
  const F = FIGHT;
  const t = state.t;
  let ux = d.x - b.x;
  let uy = d.y - b.y;
  const gap = len(ux, uy);
  if (gap > 0.2) {
    // The axis follows slowly, so a quick turn doesn't fling the offset.
    const e = Math.min(1, dt * 3);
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
  f.edge = clamp(heavy * F.massShare + (low / F.levFull) * 0.8 + (h ? 0.2 : 0), -1, 1);

  if (t >= f.bt + f.bd - 1e-6 || (!f.won && build > 0 && left < 0.55 && t - f.bt > 0.35)) nextBeat(state, S, f, b, d, due ? left : 9, build, go);

  const mv = MOVES[f.bk];
  // A second blocker turns the pair away from his own side.
  const hs = h ? clamp((h.x - b.x) * lx + (h.y - b.y) * ly, -1, 1) : 0;
  if (h) f.lean = hs * 0.05;
  // The gap between them gives under load.
  f.c += (mv.open * f.bf * F.squeeze - f.c) * Math.min(1, dt * 5);

  if (f.i >= 0) {
    const across = ((b.vx + d.vx) * lx + (b.vy + d.vy) * ly) * 0.5;
    // Effort through the exchange: quick on, easing off.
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
    // Sideways: the man driving it, and a winner working to his side.
    let side = f.es * 0.5 - hs * 0.12;
    if (build > 0) side += winDir(f, d, state) * build * 0.3;

    // What is read of it.
    const scale = (F.drive * mean * 0.5) / M * F.gain;
    let push = net / scale + f.edge * 0.2;
    push += f.run ? clamp(go * 0.25, -0.35, 0.4) : clamp((go + 1.2) * 0.15, -0.2, 0.25);
    push = push * (1 - 0.5 * build) - 0.55 * build;
    const q = Math.min(1, dt * 12);
    if (f.n === 1 && t === f.t0) {
      f.push = clamp(f.who * 0.5 + f.into * 2, -1, 1);
      f.lev = lev;
    }
    f.push += (clamp(push, -1, 1) - f.push) * q;
    f.lev += (lev - f.lev) * q;
    f.side += (clamp(side * 2.2 + (f.run ? clamp(across * 0.15, -0.3, 0.3) : 0), -1, 1) - f.side) * q;
    f.gap = gap + f.c * Math.max(0, f.k);
    const K = state.fights[f.i].track;
    while (t >= f.t0 + f.next * F.dt - 1e-6) {
      K.push(r2(f.push), r2(f.lev), r2(f.side), r2(f.gap));
      f.next++;
    }
  }

  // Laid on the bodies.
  const late = !live;
  let k = shareOf(state, f);
  if (how === "struggle") k *= 0.5;
  else if (left < F.settle && left > -0.3 && !(h && state.runFit)) k *= F.keep + (1 - F.keep) * smooth(left / F.settle);
  const room = roomAt(state, b, d, h, how);
  k *= room;
  // Off at once; back on only after a while, and slowly.
  if (f.k < 0) f.k = k;
  else if (k < f.k) {
    if (k < f.k - 0.005) f.low = t;
    f.k = k;
  } else if (t - f.low > F.wait && !late && !afoot(state)) f.k = Math.min(k, f.k + F.rise * dt);
  if (f.fresh) {
    f.fresh = false;
    stroke(f, h, mv, f.k, late || afoot(state), how === "struggle" || (h && state.runFit) ? 9 : left, t);
  }
  const cap = F.all * f.k;
  const w = len(f.wx, f.wy);
  if (w > cap) {
    f.wx *= cap / w;
    f.wy *= cap / w;
  }
  const x = f.wx * ux + f.wy * uy;
  const s = f.wx * lx + f.wy * ly;
  f.x = x;
  f.s = s;
  // The lighter man gives more of the gap.
  const c = f.c * f.k;
  const cb = (c * f.md) / (f.mb + f.md);
  const cd = c - cb;
  const sb = -s * F.twist * 0.5;
  const sd = s * F.twist * 0.5;
  const hurry = t - f.hit < F.shoved * 0.6 ? 1 : urgency(room);
  lay(S, b, f.on, f.wx - ux * cb + lx * sb, f.wy - uy * cb + ly * sb, hurry);
  lay(S, d, f.on, f.wx + ux * cd + lx * sd, f.wy + uy * cd + ly * sd, hurry);
  if (h) lay(S, h, f.on, f.wx, f.wy, hurry);
}

const railed = (p) => !!p.screenBlock || (!!p.solid && (p.solid.fixed || p.solid.rail || p.solid.role === 5));

// The quarterback has taken off, or the ball is out: a pair that now has
// less room keeps the ground it is seen on, so that it isn't pulled back
// to its path.
function stand(state, S) {
  const M = S.men;
  for (const f of S.live) {
    f.wait = 0;
    const m = findMan(S, f.on);
    if (!m) continue;
    const b = state.byId[f.by];
    const d = state.byId[f.on];
    const h = f.help ? state.byId[f.help] : null;
    if (railed(b) || railed(d) || (h && railed(h))) continue;
    if (roomAt(state, b, d, h, "play") > 0.7) continue;
    const x = m.x;
    const y = m.y;
    for (let i = 0; i < M.length; i++) if (M[i].on && M[i].of === f.on) shift(state, M[i], x, y);
    f.wx = f.wy = f.x = f.s = f.c = 0;
    f.fresh = false;
    f.stood = true;
  }
  for (let i = 0; i < M.length; i++) {
    const o = M[i];
    if (o.on) continue;
    const p = state.byId[o.id];
    if (p && !railed(p) && roomAt(state, p, p, null, "play") < 0.7) shift(state, o, o.x, o.y);
  }
}

function shift(state, m, x, y) {
  const p = state.byId[m.id];
  p.x += x;
  p.y += y;
  m.x -= x;
  m.y -= y;
  m.tx -= x;
  m.ty -= y;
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
  work(state, S, f, b || state.byId[f.by], d || state.byId[f.on], h || (f.help ? state.byId[f.help] : null), span, how);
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
  if (how === "play") {
    const up = afoot(state);
    if ((up && !S.up) || (state.phase === "air" && S.ph === "live")) stand(state, S);
    S.up = up;
    S.ph = state.phase;
  }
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
    const h = o ? state.byId[o.by] || null : null;
    let f = null;
    for (let i = 0; i < live.length; i++) if (live[i].on === r.on) f = live[i];
    if (f && f.by !== r.by) {
      end(state, f);
      f = null;
    }
    if (!f) {
      f = begin(state, S, b, d, h, r);
      // Fights take turns, so that no one step works them all.
      f.glide = 1 + (S.n++ % FIGHT.every);
      f.worked = state.t - dt;
    } else if (f.held) {
      f.held = false;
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
    const hid = h ? h.id : null;
    if (hid !== f.help) {
      if (f.help) halt(S, f.on, f.help);
      f.help = hid;
      f.wait = 0;
      f.mh = h ? massOf(S, h) : 0;
      // A second man arriving turns it the blockers' way.
      if (h && f.who < 0 && !f.won) {
        f.bd = Math.min(f.bd, Math.max(0.45, state.t - f.bt + 0.15));
        if (f.i >= 0) state.fights[f.i].beats[f.n - 1].dur = r3(f.bd);
      }
      if (f.i >= 0) {
        const rec = state.fights[f.i];
        if (h) {
          rec.help = hid;
          rec.helpT0 = r3(state.t);
          rec.helpT1 = null;
        } else rec.helpT1 = r3(state.t);
      }
    }
    advance(state, S, f, b, d, h, dt, how);
  }
  let m = 0;
  for (let i = 0; i < live.length; i++) {
    if (live[i].seen) live[m++] = live[i];
    else if (!live[i].held) end(state, live[i]);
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
      f.held = true;
      f.x = f.s = f.wx = f.wy = f.c = f.into = 0;
      f.k = -1;
      f.low = -9;
      f.fresh = true;
    }
    return;
  }
  S.live.length = 0;
}
