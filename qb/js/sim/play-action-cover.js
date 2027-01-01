// How coverage plays two looks that come off a play fake.
//
// The two-man shot (a post and a deep cross from opposite sides, everyone
// else kept in) against a single high safety. Up to the first beat everyone
// plays his coverage as coverage.js has it. From there the safety who stayed
// home goes to meet the post where a ball to it would come down and stays
// over it, the far corner comes over it too, and once the first window has
// gone by the men underneath close on the cross and the corner tightens on
// the post. A safety who jumped the cross stays with it.
//
// The back's wheel out of the fake. A half safety with no other vertical in
// his half stays over it, and when nobody has the back in man coverage a
// spare man picks him up.
//
// state.playAction.cover holds the plan; d.ai.pc is each man's part in it
// and how he plays a ball in the air (cover-move.js reads `wait` and `off`).

import { clamp, lerp } from "./geom.js";
import { hypot } from "./math.js";
import { createRng } from "./rng.js";
import { FIELD_WIDTH, END_LINE_OPP } from "./field.js";
import { closeTime } from "./players.js";
import { routeAhead } from "./route-run.js";
import { coverSteer, biteStep, deepStep, COVER } from "./cover-move.js";
import { fitTime } from "./ball.js";

export const PACOVER = {
  on: true,
  pace: 0.9, // share of top speed
  gain: 2.4,
  reread: 0.2, // seconds between looks down a route
  vary: 0.08, // seconds either way on when each man closes
  slack: 0.3, turnIn: 0.3, roll: 0.6, push: 4.5,
  // The two-man shot. Times are seconds from the first beat.
  shot: {
    on: true,
    shut: 0.55, // when the window starts to close
    shutPost: 0.5,
    over: 0.35, // and how long that takes
    // Ball play once it has closed: seconds off his delay, and yards off a
    // ball taken in stride (cover-move.js COVER.strideOff).
    wait: 0,
    off: 0.75,
    offCross: 0.7,
    // The safety who stays.
    cap: 0.1, // when he leaves his drop for the post
    capBy: 0.5,
    capLead: 0.6, // share of a ball's flight he leads it by
    capOver: 1.0, // yards past that he plays
    capOff: 1.2, // yards off a ball on time
    named: 0.6, // when the deep men's plan names him on it
    // The safety who jumps.
    jumpWait: 0.1, // seconds more before he turns for a ball over him
    jumpRide: -0.9, jumpLead: 0.9, jumpOver: 0.4, jumpOff: 0.9, jumpLess: 1, offTwo: 0.95,
    // The corner over the post.
    give: 0, // seconds more on time
    giveOff: 1.1,
    giveJump: 0,
    giveJumpOff: 1.15,
    ride: false, // whether he is moved onto the post once it closes
    // The far corner.
    far: 0.1,
    farLead: 0.7,
    // The man on the cross.
    trail: true, trailWait: 0, trailOff: 1.1,
    // Underneath.
    under: -0.6, // when they are chosen and go
    underMost: 3,
    underLead: 0.5,
    underSpread: 0.25, // seconds along the route between them
    underLow: 4.2, underHigh: 0,
    underBy: 0.4, // yards under the cross
    close: -0.2, closeOver: 0.5,
    underTop: 0.85,
    underWait: 0.08, underOff: 1.3,
  },
  // The wheel.
  wheel: {
    on: true,
    read: 0.6, // seconds past the fake a deep man sees it coming
    over: 2.0, // yards over it he plays
    hip: 0.8, // yards inside it
    floor: 1.5, // yards under his landmark he comes down to
    lead: 0.4,
    off: 0.8,
    wait: 0,
    lone: false, // whether a lone safety takes an uncovered wheel
    spareRead: 0.6,
    spareOver: 1.0,
    spareOff: 0.9,
  },
  // The dig off a long fake against zone coverage. Pairs are for a fake
  // nobody bought and for one that was bought.
  dig: {
    on: true,
    drops: { paLong: true },
    routes: { dig: true, daggerDig: true, basic: true },
    spare: 3, // cover men more than routes it takes
    // The chance it is bought rises from run credibility `lo` to `hi`, moved
    // by the share of linebackers who stepped up.
    lo: 0.32, hi: 0.78,
    bit: 0.1,
    along: 8, // yards past the break the men are chosen for
    // Once bought, the window lasts until `until` past the last beat and
    // shuts over `shut`. Coverage has everyone again `after` past it.
    until: 0.1, shut: 0.7, after: 1.2,
    // Underneath.
    most: 2, // men who rob it
    go: [-0.6, 0.1], // seconds past the fake they leave their drops
    later: 0.4, // seconds later the second robber goes
    under: 4, // yards short of the dig they sit when bought
    drift: 0.25, // share of the way from his landmark toward it
    flat: 4, // the same for a cloud corner
    flatIn: 1.5, // and yards inside the stem he keeps
    clear: 2, // yards to the side of the throwing lane
    holdTop: 0.6,
    wait: [0.05, 0], // seconds on his delay breaking on the ball
    // Over the top.
    topBy: -0.3, // seconds from the break he takes it
    over: 3.8, // yards over it he keeps when bought
    topLead: 0.3,
    topWait: [0.1, 0],
    jumpKeep: 0.08, // share of snaps a fooled middle safety still jumps it
  },
};


const sm = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
const seedOf = (state) => (state.setup && state.setup.seed) ?? 1;
const zoneOf = (state, d) => (d.ai.assign.t === "zone" ? state.zones[d.ai.assign.zone] || null : null);
const manOf = (state, d) => (d.ai.assign.t === "man" ? state.byId[d.ai.assign.targetId] || null : null);
const runs = (r) => !!r && !!r.route && !r.route.block && !!r.route.run && r.status !== "blocking";
const outlet = (r) => !!r.route.check || r.route.key === "checkdown" || r.route.key === "flat" || r.route.key === "swing" || r.route.key === "arrow";
const covers = (d) => !d.rush && !!d.legs && d.attrs.body === 2 && !!d.ai.assign && (d.ai.assign.t === "zone" || d.ai.assign.t === "man");
const isMiddle = (d) => d.ai.assign.t === "zone" && (d.ai.assign.zone === "thirdM" || d.ai.assign.zone === "deepMiddle");
const isDeep = (state, d) => !!zoneOf(state, d) && zoneOf(state, d).kind === "deep";
const freed = (state, d) => {
  const r = manOf(state, d);
  return !!r && r.status === "blocking" && !(r.route && r.route.check);
};

// ---------------------------------------------------------------- planning

export function planFakeCover(state) {
  const F = state.playAction;
  if (!F || !PACOVER.on || F.kind !== "drop" || !state.beats || state.screen) return;
  if (state.playDef && state.playDef.runAction) return;
  const men = state.defense.filter(covers);
  if (PACOVER.shot.on && planShot(state, F, men)) return;
  if (PACOVER.dig.on && planDig(state, F, men)) return;
  if (PACOVER.wheel.on) planWheel(state, F, men);
}

// `on` is the receiver whose throws `wait` and `off` are for.
function part(state, d, role, on) {
  const g = createRng(`${seedOf(state)}:pc:${d.id}`);
  d.ai.pc = { role, on, jit: g.range(-1, 1), wait: 0, waitElse: 0, off: null, k: 0, meet: null, met: 0, away: 0 };
  return d.ai.pc;
}

function planShot(state, F, men) {
  const out = state.receivers.filter((r) => r.route && !r.route.block && !outlet(r));
  if (out.length !== 2 || !out.every(runs)) return false;
  const post = out.find((r) => r.route.key === "post");
  const cross = out.find((r) => r.route.key === "deepCross");
  if (!post || !cross || !post.breaks || !post.breaks[0] || !cross.breaks || !cross.breaks[0]) return false;
  if (post.breaks[0].covert || cross.breaks[0].covert) return false;
  const side = post.x < state.ballX ? -1 : 1; // the post's side
  if ((cross.x - state.ballX) * side >= 0) return false;
  const mid = men.find(isMiddle);
  if (!mid) return false;
  const C = { kind: "shot", post: post.id, cross: cross.id, mid: mid.id, side, b0: state.beats[0], chosen: false, paths: {}, t: -1 };
  part(state, mid, "mid", post.id);
  for (const d of men) {
    if (d === mid) continue;
    const z = zoneOf(state, d);
    const r = manOf(state, d);
    if (z && z.kind === "deep") part(state, d, (z.lx - state.ballX) * side > 0 ? "corner" : "far", post.id);
    else if (r === post) part(state, d, "corner", post.id);
    else if (r === cross) part(state, d, "trail", cross.id);
    else if (z || freed(state, d)) part(state, d, "spare", cross.id);
  }
  F.cover = C;
  return true;
}

// Where a route is when it reaches `depth` yards downfield, or its end.
function xAt(state, r, depth) {
  let a = r;
  for (const p of r.route.pts) {
    if (p.y - state.los >= depth) return lerp(a.x, p.x, clamp((state.los + depth - a.y) / Math.max(0.1, p.y - a.y), 0, 1));
    a = p;
  }
  return a.x;
}
const deepest = (state, r) => r.route.pts.reduce((m, p) => Math.max(m, p.y - state.los), 0);

function planWheel(state, F, men) {
  const rb = F.rb && state.byId[F.rb];
  if (!rb || F.then !== "route" || !runs(rb) || rb.route.key !== "wheel" || F.cross) return;
  const side = F.side;
  const wx = xAt(state, rb, 20);
  const own = men.find((d) => manOf(state, d) === rb);
  const deep = men.filter((d) => isDeep(state, d));
  const halves = deep.filter((d) => !zoneOf(state, d).quarter && zoneOf(state, d).x1 - zoneOf(state, d).x0 > 24);
  let any = false;
  if (halves.length === 2) {
    const cap = halves.find((d) => (zoneOf(state, d).lx - state.ballX) * side > 1);
    const other = state.receivers.some((r) => r !== rb && runs(r) && r.route.key !== "deepCross" && deepest(state, r) >= 20 && (xAt(state, r, 22) - state.ballX) * side > 0);
    if (cap && !other) {
      part(state, cap, "cap", rb.id);
      any = true;
    }
  } else if (!own && (deep.length === 0 || (deep.length === 1 && isMiddle(deep[0])))) {
    if (deep.length && PACOVER.wheel.lone) {
      part(state, deep[0], "cap", rb.id);
      any = true;
    } else {
      let best = null;
      for (const d of men) if (freed(state, d) && (!best || Math.abs(d.x - wx) < Math.abs(best.x - wx))) best = d;
      if (best) {
        part(state, best, "spare", rb.id);
        best.ai.assign.addOn = false;
        any = true;
      }
    }
  }
  if (any) F.cover = { kind: "wheel", rb: rb.id, side, paths: {} };
}

function planDig(state, F, men) {
  const K = PACOVER.dig;
  if (K.drops[state.dropKey] !== true) return false;
  if (state.down >= 3 && state.togo <= 4) return false;
  const out = state.receivers.filter((r) => r.route && !r.route.block);
  const threats = out.filter((r) => !outlet(r));
  const digs = threats.filter((r) => K.routes[r.route.key] === true);
  if (digs.length !== 1 || out.length > 3) return false;
  const dig = digs[0];
  const b = dig.breaks && dig.breaks[0];
  if (!runs(dig) || !b || b.covert || men.some((d) => manOf(state, d) === dig)) return false;
  if (threats.some((r) => r !== dig && deepest(state, r) < 20)) return false;
  const cover = state.defense.filter((d) => !d.rush && d.ai.assign && d.ai.assign.t !== "rush").length;
  if (cover - threats.length < K.spare) return false;
  const side = b.x < state.ballX ? -1 : 1;
  // Where it is some way past the break.
  const pts = dig.route.pts;
  const end = pts[pts.length - 1];
  const run = (b.x - end.x) * side;
  if (run < 8) return false;
  const u = clamp(K.along / run, 0, 1);
  const q = { x: lerp(b.x, end.x, u), y: lerp(b.y, end.y, u) };
  const under = men.filter((d) => zoneOf(state, d) && zoneOf(state, d).kind !== "deep" && !zoneOf(state, d).robber);
  if (under.length < 2) return false;

  // Whether it was bought.
  let cred = clamp(state.runCred ?? 0.6, 0, 1);
  let biters = 0;
  let bit = 0;
  for (const d of state.defense) {
    if (d.ai.paBite > cred) cred = d.ai.paBite;
    if (!d.ai.bite || Math.abs(d.x - state.ballX) > 9) continue;
    biters++;
    if (d.ai.bite.on) bit++;
  }
  const g = createRng(`${seedOf(state)}:pc:dig`);
  const read = cred + (biters ? (bit / biters - 0.5) * K.bit : 0);
  const sold = sm((read - K.lo) / (K.hi - K.lo));
  const C = { kind: "dig", dig: dig.id, side, sold, bought: g.next() < sold, brk: b.t, bx: b.x, y: q.y, paths: {} };

  // The men underneath best placed to rob it. One is left to each outlet.
  const cost = (d) => hypot(d.x - q.x, d.y - q.y) + (zoneOf(state, d).flat ? 6 : 0) + (d.pos === "EDGE" || d.pos === "DL" ? 8 : 0);
  const pool = under.slice().sort((m, n) => cost(m) - cost(n));
  for (const o of out.filter(outlet)) {
    const to = o.route.pts[o.route.pts.length - 1];
    const rest = pool.slice(1);
    if (!rest.length) break;
    rest.sort((m, n) => Math.abs(zoneOf(state, m).lx - to.x) - Math.abs(zoneOf(state, n).lx - to.x));
    pool.splice(pool.indexOf(rest[0]), 1);
  }
  const took = pool.filter((d, i) => i < K.most && (i === 0 || (zoneOf(state, d).lx - state.ballX) * side > -6));
  took.forEach((d, i) => (part(state, d, "rob", dig.id).k = i));
  if (C.bought) for (const d of pool) if (!d.ai.pc && (zoneOf(state, d).lx - state.ballX) * side > -8) part(state, d, "hold", dig.id);
  // Over the top: the deep men whose ground the dig climbs into.
  for (const d of men) {
    const z = zoneOf(state, d);
    if (z && isMiddle(d)) {
      if (C.bought) part(state, d, "mid", dig.id);
      continue;
    }
    if (!z || z.kind !== "deep" || d.ai.assign.zone === "pole") continue;
    if ((z.lx - state.ballX) * side <= 0) continue;
    if (threats.some((r) => r !== dig && (r.x - state.ballX) * side > 0)) continue;
    part(state, d, "top", dig.id);
  }
  F.cover = C;
  return true;
}

const STEP = 0.1;
const N = 34;
function pathOf(state, C, r) {
  let P = C.paths[r.id];
  if (P && state.t - P.t < PACOVER.reread && state.t >= P.t) return P;
  const xs = [];
  const ys = [];
  const live = r.route.run && !r.route.run.left && r.status === "route";
  for (let i = 0; i <= N; i++) {
    const T = i * STEP;
    const q = live ? routeAhead(state, r, T) : { x: r.x + r.vx * T, y: r.y + r.vy * T };
    xs.push(q.x);
    ys.push(q.y);
  }
  P = C.paths[r.id] = { t: state.t, xs, ys };
  return P;
}

function at(P, t) {
  const f = (t - P.t) / STEP;
  const i = clamp(Math.floor(f), 0, N - 1);
  const u = f - i;
  const dx = P.xs[i + 1] - P.xs[i];
  const dy = P.ys[i + 1] - P.ys[i];
  return { x: P.xs[i] + dx * u, y: P.ys[i] + dy * u, vx: dx / STEP, vy: dy / STEP };
}

function airTo(state, P) {
  let T = 1;
  for (let i = 0; i < 2; i++) {
    const q = at(P, state.t + T);
    T = fitTime(hypot(q.x - state.qb.x, q.y - state.qb.y)) / (state.knobs.arm || 1);
  }
  return T;
}

// ---------------------------------------------------------------- moving

const GO = { speedFrac: 1, arrive: true };

// Asks for velocity (wx, wy) through the coverage legs.
function move(state, d, wx, wy, top, dt, look) {
  const L = d.legs;
  let w = hypot(wx, wy);
  if (w > top) {
    wx *= top / w;
    wy *= top / w;
    w = top;
  }
  L.sq = false;
  L.bail = false;
  if (L.at > state.t) L.at = state.t;
  d.faceTarget = look ? { x: state.qb.x, y: state.qb.y } : null;
  L.t = state.t - dt;
  L.x = d.x - wx * dt;
  L.y = d.y - wy * dt;
  L.vx = wx;
  L.vy = wy;
  GO.speedFrac = Math.max(0.3, (top / d.attrs.speed) / COVER.pace);
  coverSteer(state, d, d.x, d.y, dt, GO);
}

// Runs with the spot (x, y) moving at (vx, vy).
function ride(state, d, x, y, vx, vy, top, dt, look) {
  x = clamp(x, 1.2, FIELD_WIDTH - 1.2);
  y = Math.min(y, END_LINE_OPP - 1.5);
  const ex = x - d.x;
  const ey = y - d.y;
  const e = hypot(ex, ey);
  const c = Math.min(e * PACOVER.gain, Math.sqrt(2 * d.attrs.decel * 0.8 * e) + 0.5);
  let wx = vx + (e > 1e-6 ? (ex / e) * c : 0);
  let wy = vy + (e > 1e-6 ? (ey / e) * c : 0);
  // Behind and to the side: hold the line first.
  const w = hypot(wx, wy);
  const sp = hypot(vx, vy);
  if (w > top && sp > 2) {
    const ux = vx / sp;
    const uy = vy / sp;
    const al = wx * ux + wy * uy;
    let px = wx - ux * al;
    let py = wy - uy * al;
    const pl = hypot(px, py);
    const most = top * 0.6;
    if (pl > most) {
      px *= most / pl;
      py *= most / pl;
    }
    const a2 = Math.min(al, Math.sqrt(Math.max(0, top * top - px * px - py * py)));
    wx = ux * a2 + px;
    wy = uy * a2 + py;
  }
  move(state, d, wx, wy, top, dt, look);
}

function dirOf(q) {
  const sp = hypot(q.vx, q.vy);
  return sp > 1 ? { ux: q.vx / sp, uy: q.vy / sp, sp } : { ux: 0, uy: 1, sp };
}

// Meets the route at the first place from `lead` seconds on that he can
// reach, `along` yards past it and `up` yards deeper, and runs with it.
// `from` is the earliest time on the clock he means to be there.
function meet(state, d, p, P, lead, from, along, up, top, dt) {
  const t = state.t;
  const soon = t + lead;
  if (p.meet === null || t - p.met > 0.4) {
    let m = Math.max(soon, from);
    for (let i = 0; i < 14; i++) {
      const q = at(P, m);
      const u = dirOf(q);
      const dx = q.x + u.ux * along - d.x;
      const dy = q.y + u.uy * along + up - d.y;
      const D = hypot(dx, dy);
      if (D < 1) break;
      const v = (d.vx * dx + d.vy * dy) / D;
      // Coming at him, he needs time to turn and go with it.
      const into = -(dx * u.ux + dy * u.uy) / D;
      if (closeTime(d, D, v, top) + PACOVER.slack + Math.max(0, into) * PACOVER.turnIn <= m - t) break;
      m += 0.15;
    }
    p.meet = p.meet === null ? m : Math.max(p.meet, Math.min(m, p.meet + 0.3));
    p.met = t;
  }
  const q = at(P, Math.max(soon, p.meet));
  const u = dirOf(q);
  const early = Math.max(0, p.meet - soon);
  const roll = Math.min(PACOVER.roll, u.sp / PACOVER.push);
  const going = roll - early;
  const lag = early <= 0 ? 0 : 0.5 * PACOVER.push * (roll * roll - (going > 0 ? going * going : 0));
  const x = clamp(q.x + u.ux * (along - lag), 1.5, FIELD_WIDTH - 1.5);
  const y = Math.min(END_LINE_OPP - 1.5, Math.max(state.los + 5, q.y + u.uy * (along - lag) + up));
  const ex = x - d.x;
  const ey = y - d.y;
  const e = hypot(ex, ey) || 1e-6;
  if (going <= 0) {
    const need = clamp((e / Math.max(0.3, -going)) * 1.5, 0, top);
    const c = Math.min(need, e * 2);
    move(state, d, (ex / e) * c, (ey / e) * c, top, dt, c < 3.5);
    return;
  }
  const k = early > 0 ? clamp((PACOVER.push * going) / (u.sp || 1), 0, 1) : 1;
  const past = -(ex * u.ux + ey * u.uy);
  let wx;
  let wy;
  if (past > 0.5 && u.sp > 2) {
    const a = Math.max(0, u.sp * k - past * 1.5);
    wx = u.ux * a + (ex + u.ux * past) * PACOVER.gain;
    wy = u.uy * a + (ey + u.uy * past) * PACOVER.gain;
  } else {
    const c = Math.min(e * PACOVER.gain, Math.sqrt(2 * d.attrs.decel * e) + 1);
    wx = q.vx * k + (ex / e) * c;
    wy = q.vy * k + (ey / e) * c;
  }
  move(state, d, wx, wy, top, dt, false);
}
// ---------------------------------------------------------------- the shot

const paceOf = (d, q) => Math.max(d.attrs.speed * PACOVER.pace, Math.min(d.attrs.speed * COVER.most, hypot(q.vx, q.vy) + COVER.spare));
const free = (state, d) => !d.rush && !(d.down > 0) && (d.ai.assign.t === "zone" || (d.ai.assign.addOn === false && freed(state, d)));

// The spare men best placed to run with the cross take it.
function choose(state, C) {
  const K = PACOVER.shot;
  const cross = state.byId[C.cross];
  const P = pathOf(state, C, cross);
  const q = at(P, C.b0 + K.shut + 0.6);
  const u = dirOf(q);
  const spare = state.defense.filter((d) => d.ai.pc && d.ai.pc.role === "spare" && free(state, d));
  const trailed = state.defense.some((d) => d.ai.pc && d.ai.pc.role === "trail");
  const out = state.receivers.find((r) => r.route && !r.route.block && outlet(r));
  const cost = (d) => {
    const busy = d.ai.bite && d.ai.bite.on ? Math.max(0, d.ai.bite.t1 - state.t) : 0;
    return hypot(d.x - q.x, d.y - q.y) + busy * 4 + (d.pos === "EDGE" || d.pos === "DL" ? 8 : 0);
  };
  spare.sort((a, b) => cost(a) - cost(b));
  const n = Math.min(K.underMost - (trailed ? 1 : 0) - (state.byId[C.mid].ai.jumped ? K.jumpLess : 0), out ? spare.length - 1 : spare.length);
  const took = spare.slice(0, Math.max(0, n));
  took.sort((a, b) => (a.x - b.x) * u.ux);
  took.forEach((d, i) => {
    d.ai.pc.role = "under";
    d.ai.pc.k = i - (took.length - 1) / 2;
  });
  // One man is left to an outlet.
  if (out && spare.length > took.length) {
    const rest = spare.slice(took.length);
    const x = xAt(state, out, 3);
    rest.sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x));
    rest[0].ai.pc.role = "out";
  }
  C.chosen = true;
}

function shotTick(state, C, kit) {
  if (C.t === state.t) return;
  C.t = state.t;
  const K = PACOVER.shot;
  const mid = state.byId[C.mid];
  const post = state.byId[C.post];
  if (!C.chosen && state.t >= C.b0 + K.under) choose(state, C);
  if (state.t < C.b0 + K.cap) return;
  if (state.ball.state === "held" && !mid.ai.jumped && kit.jumps(state, mid) && kit.biteOn(state, mid)) mid.ai.jumped = state.byId[state.qbEyes.id];
  const plan = kit.plan(state);
  if (mid.ai.jumped) plan.set(mid.id, mid.ai.jumped);
  else if (state.t >= C.b0 + K.named) plan.set(mid.id, post);
  else plan.delete(mid.id);
  for (const d of state.defense) {
    const p = d.ai.pc;
    if (!p || d.ai.assign.t !== "zone") continue;
    if (p.role === "corner" || (p.role === "far" && state.t >= C.b0 + K.far)) plan.set(d.id, post);
  }
}

// Runs with the route `lead` seconds ahead of it, `up` yards deeper.
function withRoute(state, d, P, lead, up, top, dt, look) {
  const q = at(P, state.t + lead);
  const floor = state.los + 4;
  const y = Math.max(floor, q.y + up);
  ride(state, d, q.x, y, q.vx, q.y + up > floor ? q.vy : 0, top, dt, look);
}

function shotStep(state, C, d, p, dt, kit) {
  shotTick(state, C, kit);
  const K = PACOVER.shot;
  const t = state.t;
  const a = d.ai;
  if ((a.runFit && t < a.runFit.until) || (a.held && t < a.held.until) || t < (a.rotateDelay || 0)) return false;
  const held = state.ball.state === "held";
  const shut = C.b0 + K.shut + p.jit * PACOVER.vary;
  const k = sm((t - shut) / K.over);
  const set = (wait, off, other = 0) => {
    if (!held) return;
    p.wait = wait;
    p.off = off;
    p.waitElse = other;
  };
  const r = state.byId[p.on];

  if (p.role === "mid") {
    if (a.jumped) {
      if (held) p.on = a.jumped.id;
      set(lerp(0, K.wait, k), lerp(K.jumpOff, K.offCross, k), K.jumpWait);
      if (t >= C.b0 + K.jumpRide) withRoute(state, d, pathOf(state, C, a.jumped), K.jumpLead, K.jumpOver, paceOf(d, a.jumped), dt, false);
      else biteStep(state, d, a.jumped, dt);
      return true;
    }
    if (t < C.b0 + K.cap) return false;
    const P = pathOf(state, C, r);
    set(lerp(0, K.wait, k), lerp(K.capOff, K.offTwo, k));
    meet(state, d, p, P, airTo(state, P) * K.capLead, C.b0 + K.capBy, K.capOver, 0, paceOf(d, r), dt);
    return true;
  }
  if (p.role === "corner") {
    if (t < r.breaks[0].t - 0.5) return false;
    const kc = sm((t - C.b0 - K.shutPost - p.jit * PACOVER.vary) / K.over);
    const jumped = !!state.byId[C.mid].ai.jumped;
    set(lerp(jumped ? K.giveJump : K.give, K.wait, kc), lerp(jumped ? K.giveJumpOff : K.giveOff, jumped ? K.off : K.offTwo, kc));
    if (!K.ride || kc <= 0) return false;
    const q = at(pathOf(state, C, r), t + 0.1);
    ride(state, d, q.x + C.side * 0.6, q.y + 0.8, q.vx, q.vy, paceOf(d, q), dt, false);
    return true;
  }
  if (p.role === "far") {
    if (t < C.b0 + K.far) return false;
    const P = pathOf(state, C, r);
    set(lerp(0, K.wait, k), lerp(COVER.strideOff, K.offTwo, k));
    meet(state, d, p, P, airTo(state, P) * K.farLead, C.b0 + K.capBy, 0.5, 0, paceOf(d, r), dt);
    return true;
  }
  if (p.role === "trail") {
    if (t < r.breaks[0].t) return false;
    set(lerp(K.trailWait, K.wait, k), lerp(K.trailOff, K.offCross, k));
    if (!K.trail || k <= 0) return false;
    withRoute(state, d, pathOf(state, C, r), 0.25, d.y > r.y ? 0.7 : -0.7, paceOf(d, r), dt, false);
    return true;
  }
  if (p.role === "under") {
    const P = pathOf(state, C, r);
    set(lerp(K.underWait, K.wait, k), lerp(K.underOff, K.offCross, k));
    const lead = Math.max(0, airTo(state, P) * K.underLead + p.k * K.underSpread);
    const g = sm((t - shut - K.close) / K.closeOver);
    const high = p.k < 0 && K.underHigh > 0;
    const up = high ? lerp(K.underHigh, K.underBy, g) : -lerp(K.underLow, K.underBy, g);
    withRoute(state, d, P, lead, up, lerp(d.attrs.speed * K.underTop, paceOf(d, r), g), dt, false);
    return true;
  }
  if (p.role === "spare" && k > 0 && free(state, d)) set(lerp(0, K.wait, k), lerp(COVER.strideMid, K.offCross, k));
  return false;
}

// ---------------------------------------------------------------- the wheel

function wheelStep(state, C, d, p, dt) {
  const K = PACOVER.wheel;
  const F = state.playAction;
  const t = state.t;
  const rb = state.byId[C.rb];
  const a = d.ai;
  if (F.off !== null || !runs(rb)) return false;
  if ((a.runFit && t < a.runFit.until) || (a.held && t < a.held.until) || t < (a.rotateDelay || 0) || a.jumped) return false;
  const top = paceOf(d, rb);
  const held = state.ball.state === "held";
  if (p.role === "cap") {
    if (t < F.t + K.read + p.jit * PACOVER.vary) return false;
    const z = zoneOf(state, d);
    if (held) {
      p.wait = K.wait;
      p.off = K.off;
    }
    const q = at(pathOf(state, C, rb), t + K.lead);
    const floor = state.los + z.ld - K.floor;
    const rising = q.y + K.over > floor;
    ride(state, d, q.x - C.side * K.hip, Math.max(floor, q.y + K.over), q.vx * 0.7, rising ? q.vy : 0, top, dt, !rising);
    return true;
  }
  if (t < F.t + K.spareRead) return false;
  if (held) p.off = K.spareOff;
  const q = at(pathOf(state, C, rb), t + 0.3);
  const floor = state.los + 3.5;
  ride(state, d, q.x - C.side * 0.8, Math.max(floor, q.y + K.spareOver), q.vx, q.y + K.spareOver > floor ? q.vy : 0, top, dt, false);
  return true;
}

// ---------------------------------------------------------------- the dig

// Where the lane from the passer to `q` crosses depth `y`.
function laneX(state, q, y) {
  const qb = state.qb;
  return qb.x + (q.x - qb.x) * clamp((y - qb.y) / Math.max(1, q.y - qb.y), 0, 1);
}

function digStep(state, C, d, p, dt, kit) {
  const K = PACOVER.dig;
  const t = state.t;
  const a = d.ai;
  const r = state.byId[C.dig];
  if ((a.runFit && t < a.runFit.until) || (a.held && t < a.held.until) || t < (a.rotateDelay || 0) || a.jumped) return false;
  if (r.status !== "route" || t > state.lastBeat + K.after) return false;
  const held = state.ball.state === "held";
  const z = zoneOf(state, d);
  const jit = p.jit * PACOVER.vary;
  const i = C.bought ? 1 : 0;
  const shut = C.bought ? sm((t - state.lastBeat - K.until - jit) / K.shut) : 0;
  if (p.role === "mid") {
    // Fooled, a safety who reads the eyes stays home over the middle.
    if (!C.bought || !kit.jumps(state, d) || a.expand < K.jumpKeep) return false;
    const q = at(pathOf(state, C, r), t + 0.5);
    const x = clamp(lerp(z.lx, q.x, 0.4), z.lx - 8, z.lx + 8);
    ride(state, d, x, Math.max(state.los + z.ld + 2, C.y + K.over + 1), 0, 0, d.attrs.speed * 0.7, dt, true);
    return true;
  }
  if (p.role === "top") {
    if (t < C.brk + K.topBy + jit) return false;
    if (held) p.wait = K.topWait[i] * (1 - shut);
    if (!C.bought) {
      biteStep(state, d, r, dt);
      return true;
    }
    const q = at(pathOf(state, C, r), t + K.topLead);
    const over = lerp(K.over, COVER.deep.over, shut);
    const x = clamp(q.x, Math.max(1.5, z.x0 - 6), Math.min(FIELD_WIDTH - 1.5, z.x1 + 6));
    deepStep(state, d, r, x, C.y + over, over, dt);
    return true;
  }
  if (!C.bought) {
    if (p.role !== "rob" || t < state.playAction.t + K.go[0] + p.k * K.later + jit) return false;
    if (held) p.wait = K.wait[0];
    biteStep(state, d, r, dt);
    return true;
  }
  if (t < state.playAction.t + K.go[1] + jit) return false;
  if (held) p.wait = K.wait[1] * (1 - shut);
  // Bought: he sits in his own zone, short of the dig and beside its lane.
  const P = pathOf(state, C, r);
  const q = at(P, Math.max(t + airTo(state, P) + 0.15, C.brk + 1));
  let x = z.flat ? C.bx - C.side * K.flatIn : lerp(z.lx, q.x, K.drift);
  let y = Math.max(state.los + 4, z.flat ? C.y - K.flat : Math.min(state.los + z.ld, C.y - K.under));
  const lx = laneX(state, q, y);
  if (!p.away) p.away = x < lx ? -1 : 1;
  if ((x - lx) * p.away < K.clear) x = lx + p.away * K.clear;
  if (shut > 0) {
    x = lerp(x, q.x, shut);
    y = lerp(y, q.y - 1, shut);
  }
  ride(state, d, x, y, q.vx * shut, q.vy * shut, lerp(d.attrs.speed * K.holdTop, paceOf(d, r), shut), dt, shut < 0.5 || hypot(x - d.x, y - d.y) < 4);
  return true;
}

// One tick of a defender with a part in the plan. False leaves him to
// coverage.js. `kit`: jumps(state, d), biteOn(state, d), plan(state).
export function fakeCover(state, d, dt, kit) {
  const C = state.playAction.cover;
  const p = d.ai.pc;
  if (state.scramble || state.qbRunner || state.tucked || d.down > 0 || d.rush) {
    if (state.ball.state === "held") {
      p.wait = p.waitElse = 0;
      p.off = null;
    }
    return false;
  }
  if (C.kind === "dig") return digStep(state, C, d, p, dt, kit);
  return C.kind === "shot" ? shotStep(state, C, d, p, dt, kit) : wheelStep(state, C, d, p, dt);
}
