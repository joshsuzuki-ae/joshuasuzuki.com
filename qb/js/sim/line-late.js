// Blocks once the ball is out. Pairs still locked up at the throw let go
// one after another, and a lineman with nobody in his hands takes a free
// defender he meets on the way to the ball. Each is a real hold with its
// record in state.blocks, marked `late`: "keep" for one carried on from
// the pocket, "pick" for one taken up since.
//
// state.lateHolds is internal.

import { clamp } from "./geom.js";
import { hypot } from "./math.js";
import { createRng } from "./rng.js";

export const LATE = {
  on: true,
  // Seconds after the throw that pairs let go, from the first to the last.
  near: [0.45, 0.9], // with the ball coming down close by
  far: [0.7, 2.2], // and well away
  farFrom: 8, // yards off the ball between which the one turns into the other
  farTo: 16,
  clear: 3.5, // yards from the ball inside which every hold is let go
  // Taking a man up.
  reach: 1.6, // yards
  hold: [0.7, 1.3], // seconds
  rest: 0.35, // seconds before either man is in another
  most: 2, // such holds at once
  each: 3, // and in one snap
  slip: 5.5, // most yd/s between the two
  pace: 7, // most yd/s the defender may be going at
  pickClear: 5.5, // yards off the ball he must be
  look: 18, // yards from the ball within which a lineman looks for work
  seek: 3.5, // yards from which he turns toward a free defender
  chase: 4.5, // yd/s he goes to cut him off at
  // Moving.
  gap: 0.9,
  drift: 1.2, // yd/s a held pair works toward the ball
  follow: 3, // yd/s a free lineman follows the play at after the catch
};

const dist = (a, b) => hypot(a.x - b.x, a.y - b.y);

function ease(p, wx, wy, acc, dt) {
  let ex = wx - p.vx;
  let ey = wy - p.vy;
  const e = hypot(ex, ey);
  const lim = acc * dt;
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  p.vx += ex;
  p.vy += ey;
  if (p.kin) {
    p.kin.want = hypot(wx, wy);
    p.kin.asked = true;
  }
}

function face(p, x, y) {
  if (p.faceTarget) {
    p.faceTarget.x = x;
    p.faceTarget.y = y;
  } else p.faceTarget = { x, y };
}

// Whether this snap's blocks after the throw are kept here. Screens keep
// their own, and so does the shovel's lane.
function lateOn(state) {
  if (!LATE.on || state.solid !== 1 || !state.blocks || !state.rushers || !state.ball || state.ball.releaseT == null) return false;
  if (state.run || state.runFit || state.runBlocking) return false;
  if (state.screen && (!state.screen.option || state.screen.late)) return false;
  const P = state.rpoRun;
  if (P) return !!P.front && P.front.lane === null;
  return !!state.pocket;
}

const focusOf = (state) => (state.phase === "yac" ? state.byId[state.carrier] || null : state.ball.target || null);

function hold(state, b, d, rec, until, why) {
  const g = dist(b, d) || 1;
  return { by: b.id, on: d.id, rec, t0: state.t, until, why, ox: (b.x - d.x) / g, oy: (b.y - d.y) / g };
}

// Deals each pair held at the throw its turn to let go.
function start(state) {
  const L = (state.lateHolds = { dice: createRng(`${(state.setup && state.setup.seed) ?? 1}:late`), holds: [], rest: {}, done: [], seek: {}, n: 0, took: 0, off: false });
  if (state.rpoRun) return L; // (line-engine.js keeps those)
  const F = focusOf(state);
  const held = [];
  for (const d of state.rushers) {
    const rs = d.rush;
    if (!rs || rs.phase !== "engaged" || !(rs.held >= 0)) continue;
    const rec = state.blocks[rs.held];
    const b = rec && state.byId[rec.by];
    if (!b || !b.block || b.screenBlock) continue;
    // A man about to win gets off first.
    const left = Number.isFinite(rs.winT) ? Math.max(0, rs.winT - rs.engagedT) : 3;
    held.push({ d, b, rec: rs.held, lot: L.dice.next() + Math.min(left, 3) * 0.25 });
  }
  held.sort((x, y) => x.lot - y.lot);
  for (let i = 0; i < held.length; i++) {
    const { d, b, rec } = held[i];
    const u = held.length > 1 ? i / (held.length - 1) : 0.5;
    const k = F ? clamp((dist(d, F) - LATE.farFrom) / (LATE.farTo - LATE.farFrom), 0, 1) : 0;
    const lo = LATE.near[0] + (LATE.far[0] - LATE.near[0]) * k;
    const hi = LATE.near[1] + (LATE.far[1] - LATE.near[1]) * k;
    d.rush.keepTo = state.ball.releaseT + lo + (hi - lo) * u;
    state.blocks[rec].late = "keep";
    L.holds.push(hold(state, b, d, rec, d.rush.keepTo, "keep"));
  }
  return L;
}

// As the ball comes out, before trackBlocks (pocket.js) closes anything.
export function afterThrowOpen(state) {
  if (state.lateHolds || (state.phase !== "air" && state.phase !== "yac") || !lateOn(state)) return;
  start(state);
}

// Whether a rusher is still held after the throw. Null where the engine decides.
export function afterThrowKeeps(state, d) {
  const rs = d.rush;
  if (!rs || rs.keepTo === undefined) return null;
  return rs.phase === "engaged" && state.t < rs.keepTo;
}

function drop(state, L, h) {
  const rec = state.blocks[h.rec];
  if (rec.t1 === null) rec.t1 = state.t;
  const b = state.byId[h.by];
  const d = state.byId[h.on];
  const rs = d.rush;
  if (h.why === "keep") {
    rs.keepTo = Math.min(rs.keepTo, state.t);
    if (rs.phase === "engaged") rs.phase = "free";
    if (rs.held === h.rec) rs.held = -1;
    if (b.block) b.block.engaged = false;
  } else if (d.blockedUntil === h.until) d.blockedUntil = state.t;
  b.faceTarget = null;
  d.faceTarget = null;
  L.rest[b.id] = L.rest[d.id] = state.t + LATE.rest;
  L.done.push(`${b.id}|${d.id}`);
}

// The ball is caught: holds carry on into the run after it.
export function afterThrowCaught(state, caught) {
  const L = state.lateHolds;
  if (!L) return;
  if (!caught) {
    for (const h of L.holds) if (h.why === "pick") drop(state, L, h);
    L.holds.length = 0;
    L.off = true;
    return;
  }
  for (const h of L.holds) {
    const rec = state.blocks[h.rec];
    if (rec.t1 === state.t) rec.t1 = null;
    if (h.why === "keep") state.byId[h.on].rush.held = h.rec;
  }
}

function busy(state, L, id) {
  if (L.rest[id] > state.t) return true;
  const B = state.blocks;
  for (let i = B.length - 1; i >= 0; i--) {
    const r = B[i];
    if (r.by !== id && r.on !== id) continue;
    if (r.t1 === null || state.t - r.t1 < LATE.rest) return true;
  }
  return false;
}

function holds(state, id) {
  const B = state.blocks;
  for (let i = B.length - 1; i >= 0; i--) if (B[i].by === id && B[i].t1 === null) return true;
  return false;
}

function freeFoe(state, d) {
  if (d.down > 0 || d.blockedUntil > state.t || d.heldBy || d.id === state.conflictId || (d.ai && d.ai.optionRead)) return false;
  if (d.rush && d.rush.phase === "engaged") return false;
  // While the ball is in the air only a rusher, who has no play on it.
  return state.phase === "yac" || !!d.rush;
}

// The free defender `b` may take within `reach`. With `ahead` he looks
// for one whose path he can cut off.
function foeFor(state, L, b, F, reach, ahead) {
  let best = null;
  let bg = reach;
  const mine = dist(b, F);
  for (const d of state.defense) {
    const dx = d.x - b.x;
    const dy = d.y - b.y;
    if (dx > bg || dx < -bg || dy > bg || dy < -bg) continue;
    const g = hypot(dx, dy);
    if (g >= bg || dy < -0.4 || !freeFoe(state, d)) continue;
    const his = dist(d, F);
    if (his < LATE.pickClear || mine > his + 1.5) continue;
    if (ahead) {
      // Not one running away from him.
      if (((d.vx - b.vx) * dx + (d.vy - b.vy) * dy) / (g || 1) > 1.5) continue;
      const h = Math.min(0.5, g / LATE.chase);
      if (hypot(dx + d.vx * h, dy + d.vy * h - 0.5) > LATE.chase * h + 1.2) continue;
      if (claimed(L, d.id, b.id)) continue;
    } else if (hypot(d.vx - b.vx, d.vy - b.vy) > LATE.slip || hypot(d.vx, d.vy) > LATE.pace) continue;
    if (L.done.includes(`${b.id}|${d.id}`) || busy(state, L, d.id)) continue;
    best = d;
    bg = g;
  }
  return best;
}

function claimed(L, id, me) {
  for (const k in L.seek) if (L.seek[k] === id && k !== me) return true;
  return false;
}

function holdOf(L, id, side) {
  for (let i = 0; i < L.holds.length; i++) if (L.holds[i][side] === id) return L.holds[i];
  return null;
}

// One step of a defender held here. False leaves him to the engine.
export function afterThrowFoe(state, d, dt) {
  const h = holdOf(state.lateHolds, d.id, "on");
  if (!h || (h.why === "keep" && state.phase === "air")) return false;
  const F = focusOf(state);
  const b = state.byId[h.by];
  if (!F || !b) return false;
  const g = dist(d, F) || 1;
  const v = h.why === "keep" ? LATE.drift * 0.6 : LATE.drift;
  ease(d, ((F.x - d.x) / g) * v, ((F.y - d.y) / g) * v, 12, dt);
  face(d, b.x, b.y);
  return true;
}

// One step of a lineman holding a man he took up. False leaves him be.
export function afterThrowMan(state, b, dt) {
  const h = holdOf(state.lateHolds, b.id, "by");
  if (!h || (h.why === "keep" && state.phase === "air")) return false;
  const d = state.byId[h.on];
  const F = focusOf(state);
  if (F && h.why === "pick") {
    // He works round between his man and the ball, a step at a time.
    const g = dist(d, F) || 1;
    let wx = (F.x - d.x) / g;
    let wy = Math.min(-0.3, (F.y - d.y) / g);
    const wl = hypot(wx, wy) || 1;
    wx /= wl;
    wy /= wl;
    const e = Math.min(1, dt * 2);
    const ox = h.ox + (wx - h.ox) * e;
    const oy = h.oy + (wy - h.oy) * e;
    const l = hypot(ox, oy) || 1;
    h.ox = ox / l;
    h.oy = oy / l;
  }
  let ex = (d.x + h.ox * LATE.gap - b.x) * 5;
  let ey = (d.y + h.oy * LATE.gap - b.y) * 5;
  const m = hypot(ex, ey);
  if (m > 3) {
    ex *= 3 / m;
    ey *= 3 / m;
  }
  ease(b, d.vx + ex, d.vy + ey, 16, dt);
  face(b, d.x, d.y);
  return true;
}

// Once a step after everyone has steered, while the ball is in the air or
// carried after a catch.
export function afterThrowStep(state, dt) {
  const L = state.lateHolds;
  if (!L || L.off || state.struggle || !(dt > 0) || (state.phase !== "air" && state.phase !== "yac")) return;
  const F = focusOf(state);
  if (!F) return;
  const t = state.t;
  const post = state.phase === "yac";
  let n = 0;
  let picks = 0;
  for (const h of L.holds) {
    const b = state.byId[h.by];
    const d = state.byId[h.on];
    const rec = state.blocks[h.rec];
    const lost = rec.t1 !== null || d.down > 0 || b.down > 0 || dist(b, d) > 2 || (h.why === "keep" ? d.rush.phase !== "engaged" : d.blockedUntil !== h.until);
    if (lost || t >= h.until || dist(d, F) < LATE.clear || dist(b, F) < LATE.clear - 1) {
      drop(state, L, h);
      continue;
    }
    L.holds[n++] = h;
    if (h.why === "pick") picks++;
    if (post) afterThrowMan(state, b, dt);
  }
  L.holds.length = n;
  const scan = L.n++ % 4 === 0;
  for (const b of state.offense) {
    if (b.pos !== "OL" || b.screenBlock || holdOf(L, b.id, "by")) continue;
    if (post && b.down > 0) b.down = Math.max(0, b.down - dt);
    if (post && state.rpoRun && holds(state, b.id)) continue; // (line-engine.js has him)
    const g = dist(b, F) || 1;
    const open = picks < LATE.most && L.took < LATE.each && g < LATE.look && g > LATE.clear && !(b.down > 0) && !(L.rest[b.id] > t);
    const goes = post || state.t - state.ball.releaseT > 0.3;
    if (scan) {
      const was = L.seek[b.id] ? state.byId[L.seek[b.id]] : null;
      L.seek[b.id] = null;
      if (open && !busy(state, L, b.id)) {
        const d = foeFor(state, L, b, F, LATE.reach, false);
        if (d) {
          const until = t + L.dice.range(LATE.hold[0], LATE.hold[1]);
          const rec = state.blocks.length;
          state.blocks.push({ by: b.id, on: d.id, t0: t, t1: null, kind: "climb", late: "pick" });
          d.blockedUntil = until;
          L.holds.push(hold(state, b, d, rec, until, "pick"));
          picks++;
          L.took++;
          continue;
        }
        if (goes) {
          const o = was && freeFoe(state, was) && dist(b, was) < LATE.seek + 0.5 && dist(was, F) > LATE.pickClear && ((was.vx - b.vx) * (was.x - b.x) + (was.vy - b.vy) * (was.y - b.y)) / (dist(b, was) || 1) < 2.5 ? was : foeFor(state, L, b, F, LATE.seek, true);
          if (o) L.seek[b.id] = o.id;
        }
      }
    }
    const d = open && L.seek[b.id] ? state.byId[L.seek[b.id]] : null;
    if (d && freeFoe(state, d)) {
      // He cuts off the man's path to the ball.
      const h = Math.min(0.4, dist(b, d) / LATE.chase);
      const tx = d.x + d.vx * h - b.x;
      const ty = d.y + d.vy * h - 0.4 - b.y;
      const l = hypot(tx, ty) || 1;
      ease(b, (tx / l) * LATE.chase, (ty / l) * LATE.chase, 12, dt);
      continue;
    }
    if (!post || t === state.yacStart) continue;
    // After the catch he follows the play.
    const v = Math.min(LATE.follow, Math.max(0, g - LATE.clear - 1) * 1.2);
    ease(b, ((F.x - b.x) / g) * v, ((F.y - b.y) / g) * v, 6, dt);
  }
}
