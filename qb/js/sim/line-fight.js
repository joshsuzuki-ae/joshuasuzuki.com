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
// The motion is kept on the record (f.sway) and added where the men are
// drawn (fightSway in solid-read.js). Nothing here moves a man or changes
// what the engine judges, so snaps nobody watches skip it.
//
// state.fightSim is internal.

import { clamp } from "./geom.js";
import { createRng } from "./rng.js";
import { bulkOf } from "./solid-read.js";
import { unwatched } from "./unseen.js";
import { PICK } from "./line-engine.js";

export const FIGHT = {
  on: true,
  dt: 0.1, // seconds between samples of a track
  every: 4, // steps between workings of the fights
  // Bodies.
  drive: 9, // force a man drives with per kg (kg yd/s²)
  vary: 0.08, // share his mass differs from his position's
  help: 0.55, // share of his drive and mass a second blocker puts in
  massLean: 1.6, // how much of a difference in mass tells in an exchange
  // Ground one side wins over the hold and keeps.
  ground: 0.2, // yards a clear advantage in mass and leverage wins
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
  stroke: 0.14, // yards an exchange carries the pair off where it rests
  least: 0.09, // and at least, when the same man drives again
  most: 0.2, // yards off that spot at most
  reach: 0.32, // yards one exchange carries it at most
  all: 0.28, // and off the path with the ground won
  sway: 0.1, // yards an exchange carries it sideways
  sideMost: 0.12,
  twist: 0.3, // share of a sideways push the rusher takes alone
  squeeze: 0.04, // yards the gap closes under full load
  // Third men: the pair sways only into room it has.
  clear: 1, // share of the free gap kept off a man outside the fight
  bite: 0.03, // yards it may still take from one standing at that gap
  look: 0.2, // seconds ahead he is looked for
  // How the bodies follow: eased in and out.
  follow: 8, // 1/s
  top: 0.9, // yd/s at most
  ease: 6, // yd/s per second
  hurryTop: 1.6, // the same when the ball or a third man is close
  hurryEase: 12,
  close: 1.5, // yards from the ball inside which it comes off that fast
  calm: 0.6, // seconds after a man turns back before the fight turns him again
  creep: 0.2, // yd/s he may still drift back meanwhile
  // Impact.
  carry: 0.05, // yards more the first exchange goes per yd/s carried in
  joltFull: 420, // kg yd/s of a full jolt
  // Exchanges.
  beat: [0.5, 0.8], // seconds one lasts
  surge: 0.55, // extra drive in one
  trade: 0.72, // how often the other man answers
  // The win.
  build: 1.0, // seconds before shedAt that leverage turns
  win: 0.6, // leverage it turns by
  settle: 0.35, // seconds over which the offset eases down before a foreseen end
  home: 0.35, // and the last seconds, over which what is left goes to nothing
  hitAt: 1.1, // yards off the man with the ball at which a free defender has him
  out: 0.3, // seconds an offset takes to come off after an end nobody foresaw
  outPer: 1, // and more per yard of it
  // Room taken away comes back slowly.
  wait: 0.6, // seconds before it starts to
  rise: 1.2, // share a second
  // Where the offset comes off altogether, so that what the engine judges
  // and what is seen agree: [yards with none, yards with all of it].
  qb: [1.6, 2.9], // a held rusher off the quarterback
  qbMate: [1.1, 2.1], // and his blocker
  afoot: [2.2, 4], // either off a quarterback on the move
  carrier: [2.2, 4], // either off the ball carrier
  runCarrier: [1.3, 2.8], // and off the back on a called run
  target: [2.3, 4], // and off the man the ball is thrown to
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
const r4 = (v) => Math.round(v * 10000) / 10000 + 0;

function simOf(state) {
  let S = state.fightSim;
  if (!S) {
    S = state.fightSim = { dice: createRng(`${(state.setup && state.setup.seed) ?? 1}:fight`), live: [], men: [], from: 0, how: "play", bumps: 0, read: -1, at: state.t, dt: 0.05, soon: 9 };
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

// The same for `p`, whose place among the bodies is `k` (-1 unknown).
function manOf(S, p, k) {
  if (k >= 0 && indexed) return MAN[k];
  return findMan(S, p.id);
}

// How hard an offset has to come off, 0..1, after roomAt().
function urgency(room) {
  const F = FIGHT;
  return room >= 1 ? 0 : clamp((F.close + 1.2 - near) / 1.2, 0, 1);
}

const stretchOf = (state, m) => state.fights[m.i].sway[m.j];
const endOf = (W) => W.t0 + (W.path.length / 4 - 1) * W.dt;

// Brings a man's offset to nothing over `span` seconds from his last
// sample, and closes his stretch there.
function release(state, m, span) {
  const W = stretchOf(state, m);
  const K = W.path;
  const n = Math.max(1, Math.floor(span / W.dt + 1e-6));
  const T = n * W.dt;
  const x0 = m.x;
  const y0 = m.y;
  // (No more pace carried in than the way home can take.)
  const v = len(m.vx, m.vy);
  const most = (1.5 * len(x0, y0)) / T + 0.1;
  const q = v > most ? most / v : 1;
  const vx = m.vx * q;
  const vy = m.vy * q;
  for (let i = 1; i < n; i++) {
    const u = i / n;
    const a = 1 - u * u * (3 - 2 * u);
    const b = u * (1 - u) * (1 - u) * T;
    const da = (-6 * u * (1 - u)) / T;
    const db = (1 - u) * (1 - 3 * u);
    K.push(r4(a * x0 + b * vx), r4(a * y0 + b * vy), r4(da * x0 + db * vx), r4(da * y0 + db * vy));
  }
  K.push(0, 0, 0, 0);
  W.t1 = endOf(W);
}

const outFor = (m) => FIGHT.out + FIGHT.outPer * len(m.x, m.y);

// Works each man's offset on over the next `dt` seconds and records it.
function follow(state, S, dt) {
  const F = FIGHT;
  const M = S.men;
  const t = state.t;
  const steps = Math.max(1, Math.round(dt * 40));
  const h = dt / steps;
  const q = Math.min(1, dt * 12);
  const home = F.home + 1e-6;
  const creep = F.creep;
  let n = 0;
  for (let i = 0; i < M.length; i++) {
    const m = M[i];
    const left = m.due - t;
    if (left <= home) {
      // Due home: the rest of the way is laid down now.
      const e = len(m.x, m.y);
      const need = Math.min(outFor(m), 0.1 + (1.5 * e) / F.hurryTop);
      release(state, m, Math.max(left, need));
      continue;
    }
    const at = m.k;
    let bvx;
    let bvy;
    if (at >= 0 && at < bodies && MAN[at] === m && indexed) {
      bvx = WHO[at].vx;
      bvy = WHO[at].vy;
    } else {
      const p = state.byId[m.id];
      bvx = p.vx;
      bvy = p.vy;
    }
    let x = m.x;
    let y = m.y;
    let vx = m.vx;
    let vy = m.vy;
    const tx = m.tx;
    const ty = m.ty;
    let top = F.top;
    let acc = F.ease;
    let rate = F.follow;
    const hu = m.hurry;
    if (hu > 0) {
      top += (F.hurryTop - top) * hu;
      acc += (F.hurryEase - acc) * hu;
      rate += (10 - rate) * hu;
    }
    const calm = hu < 0.5 && t - m.turn < F.calm;
    const hx = m.hx;
    const hy = m.hy;
    const lim = acc * h;
    for (let k = 0; k < steps; k++) {
      // Toward the spot, no faster than he can still stop from.
      const dx = tx - x;
      const dy = ty - y;
      const e = len(dx, dy);
      let wx = 0;
      let wy = 0;
      if (e > 1e-5) {
        const sp = Math.min(top, e * rate, Math.sqrt(1.4 * acc * e)) / e;
        wx = dx * sp;
        wy = dy * sp;
      }
      // Having just turned back, he doesn't turn back again for the fight.
      if (calm) {
        const along = (bvx + wx) * hx + (bvy + wy) * hy;
        if (along < -creep) {
          const mine = wx * hx + wy * hy;
          if (mine < 0) {
            const cut = Math.min(-mine, -creep - along);
            wx += hx * cut;
            wy += hy * cut;
          }
        }
      }
      let ax = wx - vx;
      let ay = wy - vy;
      const a = len(ax, ay);
      if (a > lim) {
        ax *= lim / a;
        ay *= lim / a;
      }
      vx += ax;
      vy += ay;
      x += vx * h;
      y += vy * h;
    }
    m.x = x;
    m.y = y;
    m.vx = vx;
    m.vy = vy;
    // Which way he has been going, and when he last turned back.
    const rx = (m.rx += (bvx + vx - m.rx) * q);
    const ry = (m.ry += (bvy + vy - m.ry) * q);
    const r = len(rx, ry);
    if (r > 0.3) {
      const ux = rx / r;
      const uy = ry / r;
      if (ux * hx + uy * hy < 0) m.turn = t;
      m.hx = ux;
      m.hy = uy;
    }
    state.fights[m.i].sway[m.j].path.push(r4(x), r4(y), r4(vx), r4(vy));
    if (n !== i) M[n] = m;
    n++;
  }
  if (M.length !== n) M.length = n;
}

// ------------------------------------------------------------ the hold

const isRun = (kind) => kind === "run" || kind === "climb" || kind === "pull";

function massOf(S, p) {
  return bulkOf(p).mass * (1 + S.dice.range(-1, 1) * FIGHT.vary);
}

// Seconds until the defender is due off this block.
function leftOf(state, f, b, d, h, rs) {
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
    if (!m || h) return 9;
    if (m.cake) return m.since + m.cake - t;
    if (!m.until || (!fit.live && !m.lost)) return 9;
    let left = m.since + m.until - t;
    // Let go once the carrier is well past (run-block.js).
    const c = left < 8 && fit.live && state.carrier ? state.byId[state.carrier] : null;
    if (c && c.vy > 1) {
      const by = (4 + m.luck * 6 + (m.unit === "line" ? PICK.past : 0) - (c.y - d.y)) / c.vy;
      if (by < left) for (const o of fit.foes) if (o.id === d.id) {
        if (o.lvl === 0) left = Math.max(m.since + 1.2 - t, by);
        break;
      }
    }
    return left;
  }
  if (rs && rs.phase === "engaged" && rs.blockerId === b.id) {
    if (state.phase === "live") {
      const left = rs.shedAt != null ? rs.shedAt - t : 9;
      // A screen's line lets its men through.
      const sc = state.screen;
      if (sc && b.screenBlock && !b.screenBlock.released && b.pos === "OL") return Math.min(left, (sc.kind ? sc.releaseAt : 1) - t);
      return left;
    }
    if (rs.keepTo !== undefined) return rs.keepTo - t;
    return state.ball && state.ball.releaseT != null ? state.ball.releaseT + 0.7 - t : 9;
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
    i: state.fights.length, by: b.id, on: d.id, help: null, t0: state.t, kind: rec.kind, run,
    mb, md, mh: 0, ux, uy,
    x: 0, s: 0, // where the exchange carries the pair, along and across the axis
    wx: 0, wy: 0, // the same on the field
    c: 0, // change of gap
    into: clamp(both * F.carry, -0.1, 0.1), // carried in from the meeting
    fresh: true, // an exchange has begun and has no spot yet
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
    r1: -1, r2: -1, man: -1, worked: state.t,
  };
  // The first exchange is the meeting itself.
  const who = run ? (both > -0.3 ? 1 : -1) : both < 0.6 ? -1 : 1;
  // A hold that will be lost early starts with the blocker's pads a little high.
  if (d.rush && state.phase === "live" && !state.runFit && d.rush.winT < 1.6) f.padB -= 0.12;
  if (h) {
    f.help = h.id;
    f.mh = massOf(S, h);
  }
  const out = { by: b.id, on: d.id, help: f.help, t0: state.t, t1: null, kind: rec.kind, jolt: r2(jolt), beats: [], dt: F.dt, track: [], sway: [] };
  if (h) {
    out.helpT0 = r3(state.t);
    out.helpT1 = null;
  }
  state.fights.push(out);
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
  const by = who < 0 ? d.id : f.help && kind === "drive" && f.n % 3 === 0 ? f.help : b.id;
  state.fights[f.i].beats.push({ t: r3(state.t), dur: r3(f.bd), by, kind, dir, force: r2(force) });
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
const RUN_WINS = ["rip", "club", "swim"];

function nextBeat(state, S, f, b, d, left, build, go) {
  const F = FIGHT;
  const g = S.dice;
  const move = d.rush && d.rush.move;
  const flip = f.last ? -f.last : g.chance(0.5) ? 1 : -1;
  if (left < 0.75 && !f.won) {
    f.won = true;
    const kind = f.run ? g.pick(RUN_WINS) : WIN_MOVE[move] || "rip";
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
    const c = NOW.ball || (NOW.ball = state.phase === "yac" && state.carrier ? state.byId[state.carrier] : NOW.qb);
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

// Scratch for one working: what every fight asks of the play, read once.
const NOW = {
  t: 0.5, live: false, fit: null, pocket: false, rpo: false, up: false, hands: false, qb: null,
  ball: null, // whom offSquare() measures from
  c: null, r: null, rb: null, // whom roomAt() measures from, and the ranges
  cx: 0.5, cy: 0.5, cvx: 0.5, cvy: 0.5,
  far2: 0.5, // squared yards beyond which every fight has all its room
  fl: null, o: null, // the shovel's man and the back on an RPO
  odd: false, // whether either may count
};

function survey(state, how) {
  const F = FIGHT;
  const N = NOW;
  const phase = state.phase;
  const fit = state.runFit;
  const P = state.rpoRun;
  N.t = state.t;
  N.live = phase === "live";
  N.fit = fit || null;
  N.pocket = !!state.pocket;
  N.rpo = !!P;
  N.qb = state.qb;
  N.up = afoot(state);
  N.hands = phase === "air" || !!state.throwQueue;
  N.ball = null;
  N.fl = N.o = null;
  N.odd = false;
  let c = null;
  let r = F.carrier;
  let rb = r;
  if (state.tackle && state.tackle.carrier) c = state.byId[state.tackle.carrier];
  else if (phase === "yac") c = state.carrier ? state.byId[state.carrier] : null;
  else if (phase === "air") {
    const ball = state.ball;
    c = ball && ball.targetId ? state.byId[ball.targetId] : null;
    r = rb = F.target;
  } else if (phase === "live") {
    if (how === "fit" || fit) {
      c = state.byRole && state.byRole.rb;
      r = rb = F.runCarrier;
    } else {
      c = state.qb;
      const up = N.up;
      r = up ? F.afoot : F.qb;
      rb = up ? F.afoot : F.qbMate;
      if (P) {
        N.fl = P.front && P.front.lane !== null && P.flip && !up ? state.byId[P.flip] || null : null;
        N.o = state.byRole && state.byRole.rb && !state.qbPulled ? state.byRole.rb : null;
        N.odd = !!(N.fl || N.o);
      }
    }
  }
  if (how === "carry") r = rb = F.runCarrier;
  N.c = c || null;
  N.r = r;
  N.rb = rb;
  if (c) {
    N.cx = c.x;
    N.cy = c.y;
    N.cvx = c.vx;
    N.cvy = c.vy;
    const far = Math.max(r[1], rb[1]) * 1.0001 + 1e-6;
    N.far2 = far * far;
  }
}

// closing() squared, from the man survey() found.
function closing2(p) {
  const N = NOW;
  const dx = p.x - N.cx;
  const dy = p.y - N.cy;
  const ex = dx + (p.vx - N.cvx) * FIGHT.ahead;
  const ey = dy + (p.vy - N.cvy) * FIGHT.ahead;
  return Math.min(dx * dx + dy * dy, ex * ex + ey * ey);
}

// The share of an offset `b`, `d` and `h` may show where they stand.
function roomAt(b, d, h) {
  const F = FIGHT;
  const N = NOW;
  near = 99;
  const c = N.c;
  const r = N.r;
  const rb = N.rb;
  if (N.odd) {
    const fl = N.fl;
    if (fl && fl !== b) {
      // The shovel's man comes across behind the line before the flip.
      let g = closing(d, fl);
      if (b !== d) g = Math.min(g, closing(b, fl));
      if (h) g = Math.min(g, closing(h, fl));
      near = g;
      return Math.min(ramp(g, F.target), ramp(closing(d, c), r), b !== d ? ramp(closing(b, c), rb) : 1);
    }
    const o = N.o;
    if (o && o !== b) {
      const k = Math.min(ramp(closing(d, o), F.runCarrier), b !== d ? ramp(closing(b, o), F.runCarrier) : 1);
      return Math.min(k, ramp(closing(d, c), r), b !== d ? ramp(closing(b, c), rb) : 1);
    }
  }
  if (!c || c === b) return 1;
  const d2 = closing2(d);
  const b2 = b !== d ? closing2(b) : d2;
  const h2 = h ? closing2(h) : d2;
  // Well clear of the ball: all of it, and `near` goes unread.
  if (d2 > N.far2 && b2 > N.far2 && h2 > N.far2) return 1;
  const gd = Math.sqrt(d2);
  near = gd;
  let k = ramp(gd, r);
  if (b !== d) {
    const gb = Math.sqrt(b2);
    // (A blocker may stand nearer than his man.)
    near = Math.min(near, gb + r[0] - rb[0]);
    if (k > 0) k = Math.min(k, ramp(gb, rb));
  }
  if (h) {
    const gh = Math.sqrt(h2);
    near = Math.min(near, gh + r[0] - rb[0]);
    if (k > 0) k = Math.min(k, ramp(gh, rb));
  }
  return k;
}

function shareOf(f) {
  const F = FIGHT;
  let k = 1;
  if (f.kind === "screen" || (f.kind === "stalk" && !NOW.fit)) k = F.screen;
  else if (NOW.rpo && !NOW.fit) k = F.rpo;
  const since = NOW.t - f.hit;
  if (since < F.shoved) k *= smooth((since - F.shoved * 0.6) / (F.shoved * 0.4));
  return k;
}

// A shove from outside (a pile) is in the hold's own path, and the offset
// gives way to it.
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
      }
    }
  }
}

// Sends `p` toward the offset (x, y) in fight `f`, home by `due`.
function lay(state, S, f, p, at, m, x, y, hurry, due) {
  if (p === NOW.qb) return;
  if (m && m.i !== f.i) {
    drop(state, S, m);
    m = null;
  }
  if (!m) {
    // Too near the end, or nothing to show: he stays on his path.
    if (due - NOW.t < FIGHT.home + 0.15 || (x === 0 && y === 0)) return;
    const v = len(p.vx, p.vy);
    const L = state.fights[f.i].sway;
    m = { id: p.id, i: f.i, j: L.length, x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, hurry: 0, due, hx: 0, hy: 0, rx: p.vx, ry: p.vy, turn: -9, k: -1 };
    if (v > 0.3) {
      m.hx = p.vx / v;
      m.hy = p.vy / v;
    }
    L.push({ id: p.id, t0: state.t, t1: null, dt: S.dt, path: [0, 0, 0, 0] });
    S.men.push(m);
    if (at >= 0) {
      m.k = at;
      MAN[at] = m;
    } else indexed = false;
  }
  m.tx = x;
  m.ty = y;
  m.hurry = hurry;
  m.due = due;
}

function drop(state, S, m) {
  release(state, m, outFor(m));
  if (m.k >= 0 && MAN[m.k] === m) MAN[m.k] = null;
  S.men.splice(S.men.indexOf(m), 1);
}

// Lets go of whoever was moving with fight `i` (or only `id`).
function halt(state, S, i, id) {
  const M = S.men;
  for (let k = M.length - 1; k >= 0; k--) if (M[k].i === i && (id === null || M[k].id === id)) drop(state, S, M[k]);
}

// ------------------------------------------------------------ third men

// Scratch for one working: where everyone stands, read once. How they
// move and how big they are is read when a fight first comes near.
const WHO = new Array(64).fill(null);
const X = new Float64Array(64), Y = new Float64Array(64);
const VX = new Float64Array(64), VY = new Float64Array(64), RAD = new Float64Array(64);
const HELD = new Int8Array(64); // -1 until read
const MAN = new Array(64).fill(null); // each one's offset, or null
let bodies = 0;
let indexed = false; // whether MAN holds every offset there is

function muster(state, S) {
  let n = 0;
  for (let side = 0; side < 2; side++) {
    const L = side ? state.defense : state.offense;
    for (let i = 0; i < L.length && n < 64; i++) {
      const q = L[i];
      WHO[n] = q;
      MAN[n] = null;
      X[n] = q.x;
      Y[n] = q.y;
      HELD[n] = -1;
      n++;
    }
  }
  bodies = n;
  indexed = true;
  const M = S.men;
  for (let i = 0; i < M.length; i++) {
    const m = M[i];
    let k = m.k;
    if (k < 0 || k >= n || WHO[k].id !== m.id) {
      k = 0;
      while (k < n && WHO[k].id !== m.id) k++;
      m.k = k;
    }
    if (k < n) MAN[k] = m;
    else indexed = false;
  }
}

// Where `p` stands among the bodies, or -1.
function placeOf(p) {
  const O = p.solid;
  if (O) {
    const k = O.i;
    if (k < bodies && WHO[k] === p) return k;
  }
  for (let k = 0; k < bodies; k++) if (WHO[k] === p) return k;
  return -1;
}

function fill(k) {
  const q = WHO[k];
  VX[k] = q.vx;
  VY[k] = q.vy;
  const O = q.solid;
  RAD[k] = O ? O.r : bulkOf(q).r;
  HELD[k] = O && O.tie !== null ? 1 : 0;
}

const radOf = (p, k) => {
  if (k < 0) return p.solid ? p.solid.r : bulkOf(p).r;
  if (HELD[k] < 0) fill(k);
  return RAD[k];
};

// Scratch for one fight: the way to each man outside it and how far the
// pair may sway that way.
const WALL = new Float64Array(64 * 9);
let walls = 0;
let free2 = 0.5; // squared length under which no wall cuts anything

function wall(k, px, py, pvx, pvy, rp) {
  const F = FIGHT;
  if (HELD[k] < 0) fill(k);
  const dx = X[k] - px;
  const dy = Y[k] - py;
  const keep = (rp + RAD[k]) * F.clear;
  let ex = dx + (VX[k] - pvx) * F.look;
  let ey = dy + (VY[k] - pvy) * F.look;
  let g2 = ex * ex + ey * ey;
  const n2 = dx * dx + dy * dy;
  if (n2 < g2) {
    ex = dx;
    ey = dy;
    g2 = n2;
  }
  const far = keep + F.all * 2;
  if (g2 > far * far || g2 < 1e-6) return;
  const g = Math.sqrt(g2);
  const nx = ex / g;
  const ny = ey / g;
  let room = g - keep;
  const o = MAN[k];
  if (o !== null) {
    // Another pair: half the room each, less what it has taken.
    const took = Math.max(0, -(o.x * nx + o.y * ny), -(o.tx * nx + o.ty * ny));
    room = Math.min(room * 0.5, room - took);
  } else if (HELD[k] === 1) room *= 0.5;
  const most = F.bite + Math.max(0, room);
  WALL[walls++] = nx;
  WALL[walls++] = ny;
  WALL[walls++] = most;
  const f2 = most > 0 ? most * most * 0.9999 : 0;
  if (f2 < free2) free2 = f2;
}

function wallsOf(b, d, h, kb, kd, kh) {
  const R = 0.8 + FIGHT.all * 2 + 0.6;
  const bx = b.x, by = b.y, dx = d.x, dy = d.y;
  let x0 = bx < dx ? bx : dx, x1 = bx < dx ? dx : bx, y0 = by < dy ? by : dy, y1 = by < dy ? dy : by;
  let hx = 0, hy = 0;
  if (h) {
    hx = h.x;
    hy = h.y;
    x0 = Math.min(x0, hx);
    x1 = Math.max(x1, hx);
    y0 = Math.min(y0, hy);
    y1 = Math.max(y1, hy);
  }
  x0 -= R;
  x1 += R;
  y0 -= R;
  y1 += R;
  free2 = Infinity;
  let got = false;
  let bvx = 0, bvy = 0, rb = 0, dvx = 0, dvy = 0, rd = 0, rh = 0;
  for (let k = 0; k < bodies; k++) {
    const x = X[k];
    if (x < x0 || x > x1) continue;
    const y = Y[k];
    if (y < y0 || y > y1) continue;
    const q = WHO[k];
    if (q === b || q === d || q === h) continue;
    if (!got) {
      got = true;
      bvx = b.vx;
      bvy = b.vy;
      rb = radOf(b, kb);
      dvx = d.vx;
      dvy = d.vy;
      rd = radOf(d, kd);
      if (h) rh = radOf(h, kh);
    }
    if (Math.abs(x - bx) <= R && Math.abs(y - by) <= R) wall(k, bx, by, bvx, bvy, rb);
    if (Math.abs(x - dx) <= R && Math.abs(y - dy) <= R) wall(k, dx, dy, dvx, dvy, rd);
    if (h && Math.abs(x - hx) <= R && Math.abs(y - hy) <= R) wall(k, hx, hy, h.vx, h.vy, rh);
  }
}

const CUT = { x: 0.5, y: 0.5 };
// (x, y) cut back to the room the pair has. Returns how much came off.
function within(x, y) {
  let cut = 0;
  if (walls && !(x * x + y * y < free2)) for (let pass = 0; pass < 2; pass++) {
    let any = false;
    for (let i = 0; i < walls; i += 3) {
      const over = x * WALL[i] + y * WALL[i + 1] - WALL[i + 2];
      if (over <= 1e-4) continue;
      x -= WALL[i] * over;
      y -= WALL[i + 1] * over;
      cut += over;
      any = true;
    }
    if (!any) break;
  }
  CUT.x = x;
  CUT.y = y;
  return cut;
}

// Seconds until the holds may all end at once, where that can be told:
// the man with the ball is about to be hit, or the ball is coming down.
function whistleIn(state, how) {
  const t = state.t;
  const T = state.tackle;
  if (T && T.t1 > 0) return T.t1 - t;
  if (how === "struggle") return 0.4;
  if (state.phase === "air") {
    const B = state.ball;
    return B && B.T > 0 && B.releaseT != null ? B.releaseT + B.T - t : 9;
  }
  const fit = state.runFit;
  if (fit) return how === "carry" && fit.meetT > 0 ? fit.meetT - 0.1 - t : 9;
  const c = state.phase === "yac" ? state.byId[state.carrier] : state.qb;
  if (!c) return 9;
  let soon = 9;
  const L = c.side === "O" ? state.defense : state.offense;
  const cx = c.x;
  const cy = c.y;
  const hit = FIGHT.hitAt;
  for (let i = 0; i < L.length; i++) {
    const r = L[i];
    const dx = cx - r.x;
    if (dx > 7 || dx < -7) continue;
    const dy = cy - r.y;
    if (dy > 7 || dy < -7) continue;
    const rs = r.rush;
    if (rs && rs.phase !== "free") continue;
    const g = len(dx, dy) || 1;
    const v = ((r.vx - c.vx) * dx + (r.vy - c.vy) * dy) / g;
    if (v < 1 && g > 2) continue;
    const s = Math.max(0, g - hit) / Math.max(v, 3);
    if (!(s < soon)) continue;
    if (r.down > 0 || r.blockedUntil > t || (r.solid && r.solid.tie !== null)) continue;
    soon = s;
  }
  return soon;
}

// Whether a man of this fight has his hands up for the ball.
function reaching(state, f) {
  const K = state.reaches;
  if (!K) return false;
  for (let i = K.length - 1; i >= 0; i--) {
    const r = K[i];
    if ((r.t1 == null || r.t1 > NOW.t) && (r.id === f.on || r.id === f.by || r.id === f.help)) return true;
  }
  return false;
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
  const home = f.edge * F.ground * k * Math.min(1, (t - f.t0 + f.bd * 0.8) / F.groundIn);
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
  // No room that way: the other way, where there is.
  if (walls && ac !== 0 && !h && !f.won && within(lx * ac, ly * ac) > Math.abs(ac) * 0.5 && within(-lx * ac, -ly * ac) < Math.abs(ac) * 0.3) ac = -ac;
  const cap = F.all * k;
  let na = clamp(home + to, -cap, cap);
  na = a + clamp(na - a, -F.reach, F.reach);
  if (left < F.settle + F.home) {
    // About to come off: only what brings the pair back toward its path.
    na = Math.abs(na) < Math.abs(a) && na * a >= 0 ? na : na * a < 0 ? a * 0.3 : a;
    ac = Math.abs(ac) < Math.abs(c) && ac * c >= 0 ? ac : c * 0.6;
  }
  f.wx = ux * na + lx * ac;
  f.wy = uy * na + ly * ac;
}

// Works the fight on over the `dt` seconds since it last was.
function work(state, S, f, b, d, h, dt, how, only = false) {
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
    f.ux = ux = ux / l;
    f.uy = uy = uy / l;
  } else {
    ux = f.ux;
    uy = f.uy;
  }
  const lx = -uy;
  const ly = ux;
  const svx = b.vx + d.vx;
  const svy = b.vy + d.vy;
  const go = (svx * ux + svy * uy) * 0.5;

  const rs = d.rush;
  const run = f.run;
  const left = how === "struggle" ? 9 : leftOf(state, f, b, d, h, rs);
  const live = NOW.live || !!NOW.fit || f.kind === "screen" || f.kind === "stalk";
  // (In the pocket a second blocker only puts the win off.)
  const due = live && (!h || (NOW.pocket && !NOW.fit));
  const build = due ? smooth(1 - left / F.build) : 0;
  // Whose advantage it is: the heavier side, and the one lower and squarer.
  const off = h ? 0 : offSquare(state, f, b, d, how);
  const hip = rs && rs.hip && NOW.live ? rs.hip : 0;
  const fmb = f.mb;
  const fmd = f.md;
  const fmh = f.mh;
  const mean = (fmb + fmd) / 2;
  const heavy = clamp(((fmb + fmh * F.help * 0.5 - fmd) / mean - (run ? 0.03 : F.rushLean)) / F.massFull, -1, 1);
  const pads = F.pad * (f.padB - f.padD);
  const turned = F.angle * Math.max(0, off - 0.25) * 0.6;
  const low = pads - turned - 0.3 * hip + 0.05;
  const edge = (f.edge = clamp(heavy * F.massShare + (low / F.levFull) * 0.8 + (h ? 0.2 : 0), -1, 1));

  if (t >= f.bt + f.bd - 1e-6 || (!f.won && build > 0 && left < 0.55 && t - f.bt > 0.35)) nextBeat(state, S, f, b, d, due ? left : 9, build, go);

  const mv = MOVES[f.bk];
  const who = f.who;
  const bf = f.bf;
  // A second blocker turns the pair away from his own side.
  const hs = h ? clamp((h.x - b.x) * lx + (h.y - b.y) * ly, -1, 1) : 0;
  if (h) f.lean = hs * 0.05;
  // The gap between them gives under load.
  const fc = (f.c += (mv.open * bf * F.squeeze - f.c) * Math.min(1, dt * 5));

  // Effort through the exchange: quick on, easing off.
  const u = clamp((t - f.bt) / f.bd, 0, 1);
  const env = smooth(u / 0.25) * (1 - 0.75 * smooth((u - 0.45) / 0.55)) * bf;
  const e = Math.min(1, dt * 14);
  const eb = (f.eb += ((who > 0 ? env * mv.go : 0) - f.eb) * e);
  const ed = (f.ed += ((who < 0 ? env * mv.go : 0) - f.ed) * e);
  const es = (f.es += (env * mv.across * f.bdir - f.es) * e);
  const e8 = Math.min(1, dt * 8);
  const lb = (f.lb += ((who > 0 ? mv.low * bf : -0.2) - f.lb) * e8);
  const ld = (f.ld += ((who < 0 ? mv.low * bf : -0.2) - f.ld) * e8);

  // Leverage: the lower pads, the squarer man.
  let lev = pads + F.pad * (lb - ld) * 0.6 - turned - 0.3 * hip;
  lev += (run ? 0.12 : 0.05) + (h ? 0.2 : 0);
  lev = lev * (1 - 0.6 * build) - F.win * build * 1.3;
  lev = clamp(lev, -1, 1);

  // Forces. An even pair is matched; mass and leverage tip it.
  const mb = fmb + fmh * F.help;
  const wb = mean + (mb - mean) * F.massLean * (h ? 0.2 : 0.5);
  const wd = mean + (fmd - mean) * F.massLean * 0.5;
  const fb = F.drive * wb * (1 + 0.35 * lev) * (1 + F.surge * eb);
  const fd = F.drive * wd * (1 - 0.35 * lev) * (1 + F.surge * ed);
  const M = fmb + fmd + fmh * F.help;
  const net = ((fb - fd) / M) * F.gain;
  // Sideways: the man driving it, and a winner working to his side.
  let side = es * 0.5 - hs * 0.12;
  if (build > 0) side += winDir(f, d, state) * build * 0.3;

  // What is read of it.
  const scale = (F.drive * mean * 0.5) / M * F.gain;
  let push = net / scale + edge * 0.2;
  push += run ? clamp(go * 0.25, -0.35, 0.4) : clamp((go + 1.2) * 0.15, -0.2, 0.25);
  push = push * (1 - 0.5 * build) - 0.55 * build;
  const q = Math.min(1, dt * 12);
  if (f.n === 1 && t === f.t0) {
    f.push = clamp(who * 0.5 + f.into * 2, -1, 1);
    f.lev = lev;
  }
  const fp = (f.push += (clamp(push, -1, 1) - f.push) * q);
  const fl = (f.lev += (lev - f.lev) * q);
  const fs = (f.side += (clamp(side * 2.2 + (run ? clamp(((svx * lx + svy * ly) * 0.5) * 0.15, -0.3, 0.3) : 0), -1, 1) - f.side) * q);
  const fg = (f.gap = gap + fc * Math.max(0, f.k));
  if (t >= f.t0 + f.next * F.dt - 1e-6) {
    const K = state.fights[f.i].track;
    do {
      K.push(r2(fp), r2(fl), r2(fs), r2(fg));
      f.next++;
    } while (t >= f.t0 + f.next * F.dt - 1e-6);
  }

  if (only) return;

  // What is shown of it.
  const late = !live;
  let k = shareOf(f);
  // Home by the end, where the end can be told.
  const ends = Math.min(left > -0.5 ? left : 9, S.soon);
  const home = t + ends - 0.02;
  if (ends < F.settle + F.home) k *= 0.25 + 0.75 * smooth((ends - F.home) / F.settle);
  const room = roomAt(b, d, h);
  k *= room;
  const hands = NOW.hands ? reaching(state, f) : false;
  if (hands) k = 0;
  // Off at once; back on only after a while, and slowly.
  let fk = f.k;
  if (fk < 0) f.k = fk = k;
  else if (k < fk) {
    if (k < fk - 0.005) f.low = t;
    f.k = fk = k;
  } else if (t - f.low > F.wait && !late && !NOW.up) f.k = fk = Math.min(k, fk + F.rise * dt);

  // The lighter man gives more of the gap.
  const c = fc * fk;
  const cb = (c * fmd) / (fmb + fmd);
  const cd = c - cb;
  const kb = placeOf(b);
  const kd = placeOf(d);
  const kh = h ? placeOf(h) : -1;
  const md = manOf(S, d, kd);
  let hurry = hands || t - f.hit < F.shoved * 0.6 ? 1 : urgency(room);
  const cap = F.all * fk;
  walls = 0;
  if (fk > 0 || f.wx !== 0 || f.wy !== 0) {
    // An offset shorter than every wall allows goes uncut, whoever stands by.
    let look = f.fresh;
    if (!look) {
      const most = Math.abs(cb) + Math.abs(cd) + (Math.abs(f.wx) + Math.abs(f.wy)) * (1 + Math.abs(F.twist));
      const bite = F.bite * 0.999;
      look = !(most < bite) || (md !== null && hurry < 1 && !(md.x * md.x + md.y * md.y < bite * bite));
    }
    if (look) wallsOf(b, d, h, kb, kd, kh);
  }
  if (f.fresh) {
    f.fresh = false;
    stroke(f, h, mv, fk, late || NOW.up, ends, t);
  }
  let wx = f.wx;
  let wy = f.wy;
  const w = len(wx, wy);
  if (w > cap) {
    f.wx = wx = wx * (cap / w);
    f.wy = wy = wy * (cap / w);
  }
  if (walls) {
    within(wx, wy);
    f.wx = wx = CUT.x;
    f.wy = wy = CUT.y;
  }
  const x = wx * ux + wy * uy;
  const s = wx * lx + wy * ly;
  f.x = x;
  f.s = s;
  const sb = -s * F.twist * 0.5;
  const sd = s * F.twist * 0.5;
  if (walls && hurry < 1 && md) hurry = Math.max(hurry, clamp((within(md.x, md.y) - 0.02) / 0.08, 0, 1));
  let ox = wx - ux * cb + lx * sb;
  let oy = wy - uy * cb + ly * sb;
  if (walls) {
    within(ox, oy);
    ox = CUT.x;
    oy = CUT.y;
  }
  lay(state, S, f, b, kb, manOf(S, b, kb), ox, oy, hurry, home);
  ox = wx + ux * cd + lx * sd;
  oy = wy + uy * cd + ly * sd;
  if (walls) {
    within(ox, oy);
    ox = CUT.x;
    oy = CUT.y;
  }
  lay(state, S, f, d, kd, manOf(S, d, kd), ox, oy, hurry, home);
  if (h) lay(state, S, f, h, kh, manOf(S, h, kh), wx, wy, hurry, home);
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
    if (!r || r.t1 != null) return false;
    if (f.r2 >= 0) {
      const o = L[f.r2];
      if (!o || o.t1 != null) return false;
    }
  }
  return true;
}

// Reads the records every step, so that each fight begins and ends with
// its hold. The fights themselves are worked every FIGHT.every steps, each
// time for the stretch up to the next.
export function fightStep(state, dt, how) {
  if (!FIGHT.on || !(dt > 0)) return;
  const L = state.blocks;
  if (!L) return;
  let S = state.fightSim;
  if (!S && !L.length) return;
  if (unwatched(state)) return;
  if (!S) S = simOf(state);
  if (S.how !== how) {
    S.how = how;
    S.read = -1;
  }
  if (!unchanged(S, L)) read(state, S, L, dt, how);
  if (state.t < S.at - 1e-6) return;
  tick(state, S, dt, how);
}

function tick(state, S, dt, how) {
  const t = state.t;
  S.dt = dt * FIGHT.every;
  S.at = t + S.dt;
  noteShoves(state, S);
  const live = S.live;
  if (live.length) {
    S.soon = whistleIn(state, how);
    muster(state, S);
    survey(state, how);
    for (let i = 0; i < live.length; i++) {
      const f = live[i];
      if (f.held) continue;
      const span = clamp(t - f.worked, dt, 0.1);
      f.worked = t;
      work(state, S, f, state.byId[f.by], state.byId[f.on], f.help ? state.byId[f.help] : null, span, how);
    }
    NOW.c = NOW.ball = NOW.fl = NOW.o = NOW.qb = NOW.fit = null;
  }
  if (S.men.length) follow(state, S, S.dt);
  bodies = 0;
}

function read(state, S, L, dt, how) {
  S.read = L.length;
  // Who holds whom now.
  let n = 0;
  let from = L.length;
  for (let i = S.from; i < L.length; i++) {
    const r = L[i];
    if (r.t1 != null) continue;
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
      end(state, S, f);
      f = null;
    }
    if (!f) {
      f = begin(state, S, b, d, h, r);
      f.worked = state.t - dt;
      // (Its first sample now; the bodies follow with the rest.)
      survey(state, how);
      work(state, S, f, b, d, h, dt, how, true);
    } else if (f.held) {
      f.held = false;
      f.worked = state.t - dt;
      const rec = state.fights[f.i];
      rec.t1 = null;
      if (f.help) rec.helpT1 = null;
    }
    f.seen = true;
    f.r1 = at1[j];
    f.r2 = at2[j];
    const hid = h ? h.id : null;
    if (hid !== f.help) {
      if (f.help) halt(state, S, f.i, f.help);
      f.help = hid;
      f.mh = h ? massOf(S, h) : 0;
      // A second man arriving turns it the blockers' way.
      if (h && f.who < 0 && !f.won) {
        f.bd = Math.min(f.bd, Math.max(0.45, state.t - f.bt + 0.15));
        state.fights[f.i].beats[f.n - 1].dur = r3(f.bd);
      }
      const rec = state.fights[f.i];
      if (h) {
        rec.help = hid;
        rec.helpT0 = r3(state.t);
        rec.helpT1 = null;
      } else rec.helpT1 = r3(state.t);
    }
  }
  let m = 0;
  for (let i = 0; i < live.length; i++) {
    if (live[i].seen) live[m++] = live[i];
    else end(state, S, live[i]);
  }
  if (live.length !== m) live.length = m;
}

function end(state, S, f) {
  f.seen = false;
  halt(state, S, f.i, null);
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
  if (state.handoffT === state.t && state.run) {
    for (const f of S.live) f.held = true;
    return;
  }
  for (const m of S.men) release(state, m, outFor(m));
  S.men.length = 0;
  S.live.length = 0;
}
