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

import { clamp, rotateToward } from "./geom.js";
import { hypot, atan2 } from "./math.js";
import { createRng } from "./rng.js";
import { bulkOf } from "./solid-read.js";
import { studiedUntil } from "./unseen.js";

export const FIGHT = {
  on: true,
  dt: 0.1, // seconds between samples of a track
  // Bodies.
  drive: 9, // force a man drives with per kg (kg yd/s²)
  vary: 0.04, // share his mass differs from his position's
  help: 0.55, // share of his drive and mass a second blocker puts in
  massLean: 1, // how much of a difference in mass tells
  pad: 0.5, // leverage per unit of pad level
  angle: 0.7, // leverage a rusher gains off his blocker's chest
  // Motion about the intended path.
  stiff: 55, // 1/s² the pair is held to that path
  damp: 9, // 1/s
  gain: 4.4, // scale on the net force
  most: 0.3, // yards off the path at most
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
  settle: 0.35, // seconds before shedAt over which the offset comes off
  out: 7, // 1/s an offset left over comes off after the hold
  // Where the offset is kept small.
  near: 2.6, // yards from the ball carrier
  nearMost: 0.35,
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
    S = state.fightSim = { dice: createRng(`${(state.setup && state.setup.seed) ?? 1}:fight`), live: [], men: [], lifted: false, from: 0, quiet: false };
  }
  return S;
}

// ------------------------------------------------------------ offsets

function manOf(S, id) {
  const M = S.men;
  for (let i = 0; i < M.length; i++) if (M[i].id === id) return M[i];
  const m = { id, x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, on: false, bx: 0, by: 0, bvx: 0, bvy: 0, lx: 0, ly: 0, lvx: 0, lvy: 0, bf: 0, lf: 0 };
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
    if (p.facing === m.lf) p.facing = m.bf;
  }
}

// The way integrate() (players.js) turns a man this step.
function turned(p, dt) {
  let to;
  if (p.legs && p.legs.face != null) return p.legs.face;
  if (p.faceTarget) to = atan2(p.faceTarget.y - (p.y + p.vy * dt), p.faceTarget.x - (p.x + p.vx * dt));
  else if (hypot(p.vx, p.vy) > 0.6) to = atan2(p.vy, p.vx);
  else return p.facing;
  return rotateToward(p.facing, to, (p.side === "D" ? 7.5 : 11) * dt);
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
    if (!m.on) {
      const k = Math.max(0, 1 - FIGHT.out * dt);
      m.tx = m.x * k;
      m.ty = m.y * k;
      if (Math.abs(m.tx) + Math.abs(m.ty) < 0.004) m.tx = m.ty = 0;
    }
    // No faster than a body is shoved.
    let ex = m.tx - m.x;
    let ey = m.ty - m.y;
    const e = hypot(ex, ey);
    const lim = 3 * dt;
    if (e > lim) {
      ex *= lim / e;
      ey *= lim / e;
    }
    // Back on his path.
    if (!m.on && m.tx === 0 && m.ty === 0 && e <= lim) continue;
    m.bf = turned(p, dt);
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
    m.lf = turned(p, dt);
    m.x += ex;
    m.y += ey;
    m.on = false;
    M[n++] = m;
  }
  M.length = n;
  S.lifted = false;
}

// ------------------------------------------------------------ the hold

const isRun = (kind) => kind === "run" || kind === "climb" || kind === "pull";

function massOf(S, p) {
  return bulkOf(p).mass * (1 + S.dice.range(-1, 1) * FIGHT.vary);
}

// Seconds until the defender is due off this block.
function leftOf(state, b, d, how) {
  const t = state.t;
  const fit = state.runFit;
  if (fit) {
    for (const m of fit.men) {
      if (m.id !== b.id) continue;
      if (!m.until || (!fit.live && !m.lost)) return 9;
      return m.since + m.until - t;
    }
    return 9;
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
  const gap = hypot(ux, uy) || 1;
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
    padB: g.range(-0.25, 0.25), padD: g.range(-0.25, 0.25),
    lb: 0, ld: 0, // pad level now, + lower
    eb: 0, ed: 0, es: 0, // effort now
    push: 0, lev: 0, side: 0, gap,
    k: 1, seen: true,
    bt: state.t, bd: 0, who: 0, bk: "", bdir: 0, bf: 0, n: 0, won: false, last: 0,
    next: 0, held: undefined,
  };
  // The first exchange is the meeting itself.
  const who = run ? (both > -0.3 ? 1 : -1) : both < 0.6 ? -1 : 1;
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
  let odds = 0.5 + (f.who > 0 ? -1 : 1) * (F.trade - 0.5) + clamp((f.mb + f.mh * F.help - f.md) / 200, -0.15, 0.2) - build * 0.5;
  if (f.run) odds += clamp(go * 0.1, -0.1, 0.15);
  const who = g.next() < odds ? 1 : -1;
  const force = g.range(0.55, 0.95);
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
    const l = hypot(qx, qy) || 1;
    qx /= l;
    qy /= l;
  }
  return clamp(1 - (qx * f.ux + qy * f.uy), 0, 1.5);
}

function shareOf(state, f, b, d, how) {
  const F = FIGHT;
  let k = 1;
  if (f.kind === "screen" || (f.kind === "stalk" && !state.runFit)) k = F.screen;
  else if (state.rpoRun && !state.runFit) k = F.rpo;
  // Near the man with the ball, or the one it is going to.
  let c = null;
  if (state.phase === "yac" && state.carrier) c = state.byId[state.carrier];
  else if (state.phase === "air" && state.ball && state.ball.targetId) c = state.byId[state.ball.targetId];
  else if (how === "fit" || state.rpoRun || state.playAction) c = state.byRole && state.byRole.rb;
  if (c && c !== b) {
    const g = Math.min(hypot(c.x - b.x, c.y - b.y), hypot(c.x - d.x, c.y - d.y));
    k *= F.nearMost + (1 - F.nearMost) * smooth((g - 1) / F.near);
  }
  if (state.phase === "live" && !state.runFit) {
    const g = hypot(state.qb.x - d.x, state.qb.y - d.y);
    k *= smooth((g - 1.3) / 1.2);
  }
  return k;
}

function work(state, S, f, b, d, h, dt, how) {
  const F = FIGHT;
  const t = state.t;
  let ux = d.x - b.x;
  let uy = d.y - b.y;
  const gap = hypot(ux, uy);
  if (gap > 0.2) {
    // The axis follows slowly, so a quick turn doesn't fling the offset.
    const e = Math.min(1, dt * 6);
    ux = f.ux + (ux / gap - f.ux) * e;
    uy = f.uy + (uy / gap - f.uy) * e;
    const l = hypot(ux, uy) || 1;
    f.ux = ux / l;
    f.uy = uy / l;
  }
  ux = f.ux;
  uy = f.uy;
  const lx = -uy;
  const ly = ux;
  const go = ((b.vx + d.vx) * ux + (b.vy + d.vy) * uy) * 0.5;
  const across = ((b.vx + d.vx) * lx + (b.vy + d.vy) * ly) * 0.5;

  const left = how === "struggle" ? 9 : leftOf(state, b, d, how);
  const live = state.phase === "live" || !!state.runFit || f.kind === "screen" || f.kind === "stalk";
  const build = live && !h ? smooth(1 - left / F.build) : 0;
  if (t >= f.bt + f.bd - 1e-6 || (!f.won && build > 0 && left < 0.55 && t - f.bt > 0.25)) nextBeat(state, S, f, b, d, live && !h ? left : 9, build, go);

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
  const off = h ? 0 : offSquare(state, f, b, d, how);
  const hip = d.rush && d.rush.hip && state.phase === "live" ? d.rush.hip : 0;
  let lev = F.pad * (f.padB + f.lb - f.padD - f.ld) * 0.6 - F.angle * Math.max(0, off - 0.25) * 0.6 - 0.3 * hip;
  lev += (f.run ? 0.12 : 0.05) + (h ? 0.2 : 0);
  lev = lev * (1 - 0.6 * build) - F.win * build * 1.3;
  lev = clamp(lev, -1, 1);

  // Forces. An even pair is matched; mass and leverage tip it.
  const mb = f.mb + f.mh * F.help;
  const mean = (f.mb + f.md) / 2;
  const wb = mean + (mb - mean) * F.massLean * (h ? 0.3 : 0.7);
  const wd = mean + (f.md - mean) * F.massLean * 0.7;
  const fb = F.drive * wb * (1 + 0.35 * lev) * (1 + F.surge * f.eb);
  const fd = F.drive * wd * (1 - 0.35 * lev) * (1 + F.surge * f.ed);
  const M = f.mb + f.md + f.mh * F.help;
  const net = ((fb - fd) / M) * F.gain;
  f.v += (net - F.stiff * f.x - F.damp * f.v) * dt;
  f.x += f.v * dt;
  if (f.x > F.most || f.x < -F.most) {
    f.x = clamp(f.x, -F.most, F.most);
    f.v *= 0.5;
  }
  // Sideways: the man driving it, and a winner working to his side.
  let side = f.es * F.sway;
  if (build > 0) side += winDir(f, d, state) * build * 0.3;
  if (h) {
    // A second blocker turns the pair away from his own side.
    const hs = (h.x - b.x) * lx + (h.y - b.y) * ly;
    side -= clamp(hs, -1, 1) * 0.12;
  }
  const fs = ((F.drive * (f.who > 0 ? f.mb : f.md) * side) / M) * F.gain * 1.6;
  f.vs += (fs - F.stiff * f.s - F.damp * f.vs) * dt;
  f.s += f.vs * dt;
  if (f.s > F.sideMost || f.s < -F.sideMost) {
    f.s = clamp(f.s, -F.sideMost, F.sideMost);
    f.vs *= 0.5;
  }
  // The gap between them gives under load.
  const want = mv.open * env * F.squeeze;
  f.vc += ((want - f.c) * 120 - f.vc * 16) * dt;
  f.c = clamp(f.c + f.vc * dt, -0.1, 0.1);

  // What is read of it.
  const scale = (F.drive * mean * 0.5) / M * F.gain;
  let push = net / scale;
  push += f.run ? clamp(go * 0.25, -0.35, 0.4) : clamp((go + 1.6) * 0.15, -0.2, 0.25);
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
  let k = shareOf(state, f, b, d, how);
  if (left < F.settle && how !== "struggle") k *= 0.25 + 0.75 * smooth(left / F.settle);
  if (how === "struggle") k *= 0.5;
  f.k += (k - f.k) * Math.min(1, dt * 8);
  const x = f.x * f.k;
  const s = f.s * f.k;
  // The lighter man gives more of the gap.
  const c = f.c * f.k;
  const cb = (c * f.md) / (f.mb + f.md);
  const cd = c - cb;
  const sb = s * (1 - F.twist * 0.5);
  const sd = s * (1 + F.twist * 0.5);
  const A = manOf(S, b.id);
  A.tx = ux * (x - cb) + lx * sb;
  A.ty = uy * (x - cb) + ly * sb;
  A.on = true;
  const B = manOf(S, d.id);
  B.tx = ux * (x + cd) + lx * sd;
  B.ty = uy * (x + cd) + ly * sd;
  B.on = true;
  if (h) {
    const C = manOf(S, h.id);
    C.tx = ux * x + lx * s;
    C.ty = uy * x + ly * s;
    C.on = true;
  }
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

export function fightStep(state, dt, how) {
  if (!FIGHT.on || !(dt > 0)) {
    if (state.fightSim && state.fightSim.lifted && dt > 0) layFights(state, state.fightSim, dt);
    return;
  }
  const L = state.blocks;
  if (!L) return;
  const S = simOf(state);
  if (!S.lifted) liftFights(state);
  S.quiet = studiedUntil(state) !== undefined;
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
      n++;
    } else if (r.by !== firsts[j].by) {
      const d = state.byId[r.on];
      // The man the rusher names holds him; the other helps.
      if (firsts[j].kind === "double" && r.kind !== "double") {
        seconds[j] = firsts[j];
        firsts[j] = r;
      } else if (d && d.rush && d.rush.blockerId === r.by && r.kind === "double" && firsts[j].kind === "double" && !state.runFit) {
        seconds[j] = firsts[j];
        firsts[j] = r;
      } else if (!seconds[j]) seconds[j] = r;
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
    if (!f) f = begin(state, S, b, d, r, how);
    else if (f.held !== undefined) {
      f.held = undefined;
      if (f.i >= 0) {
        const rec = state.fights[f.i];
        rec.t1 = null;
        if (f.help) rec.helpT1 = null;
      }
    }
    f.seen = true;
    const h = o ? state.byId[o.by] : null;
    const hid = h ? h.id : null;
    if (hid !== f.help) {
      f.help = hid;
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
    work(state, S, f, b, d, h, dt, how);
  }
  let m = 0;
  for (let i = 0; i < live.length; i++) {
    if (live[i].seen) live[m++] = live[i];
    else if (live[i].held === undefined) end(state, live[i]);
  }
  live.length = m;
  layFights(state, S, dt);
}

function end(state, f) {
  f.seen = false;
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
      m.bf = m.lf = p.facing;
    }
    S.lifted = false;
  }
  if (state.handoffT === state.t && state.run) {
    for (const f of S.live) f.held = state.t;
    return;
  }
  S.live.length = 0;
}
