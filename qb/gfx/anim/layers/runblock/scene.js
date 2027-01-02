// What each free run blocker is doing, read from the men drawn this frame
// and from the records the simulation keeps. Nothing here writes to
// simulation state, and nobody outside F.items is looked at.
import { LINERS, FRONT, blocksOf, under, runRecord, recorded, detailed, runBlocking, exchanging, calledRun, callOf, meshTime, firstOn, partnerOf, tackling, tackleAt, fitOf, jobOf, mateOf, tracked, selling, fromBack, lastOf, sinceOf, cameOff, optionOf, keepsIt, lateOf, readMan } from "../../pairs/runblock/read.js";
import { meshOf } from "../../sim-read.js";
import { coverOf, coverScene, covers, chip, convoyFoe } from "./cover.js";
import { firesOut } from "../../pairs/cover/read.js";

export const NONE = "", FIRE = "fire", ZONE = "zone", DOWN = "down", PULL = "pull", CLIMB = "climb", DOUBLE = "double", STALK = "stalk", CONVOY = "convoy", EASE = "ease";
const hyp = (x, y) => Math.sqrt(x * x + y * y);
const gap = (a, b) => hyp(a.x - b.x, a.y - b.y);
const vxOf = (it) => (it.v ? it.v[0] : it.p.vx || 0) + (it.swayV ? it.swayV[0] : 0), vyOf = (it) => (it.v ? it.v[1] : it.p.vy || 0) + (it.swayV ? it.swayV[1] : 0);
const down = (it) => it.pose.kind === "down";

export const createScene = () => ({
  s: null, on: false, runs: false, called: false, kept: false, fine: false, fit: null, sure: false, tape: false, given: false, over: false, between: false,
  t: 0, late: 0, opt: "", keeps: false, read: null, mesh: 0.7, los: 0, bx: 26.65, call: { type: "", scheme: "inside", side: 1 },
  foes: [], mates: [], byId: new Map(), held: new Map(), mine: new Map(), doubles: new Map(),
  car: null, cx: 0, cy: 0, cvx: 0, cvy: 0, seen: false, back: null,
  loose: "", cover: false, out: false, k: 1, taken: new Map(),
});

// What one blocker is about.
export const createRead = () => ({ mode: NONE, kind: "", foe: null, mate: null, eye: null, d: 9, soon: 9, since: 0, way: 1, spare: false, gone: 0, sure: false, idle: false, left: null, firm: 1, chip: 0, brush: 0, loose: false });

const homeX = (p) => (p.home && Number.isFinite(p.home.x) ? p.home.x : p.x);
const homeY = (p) => (p.home && Number.isFinite(p.home.y) ? p.home.y : p.y);
// Jobs of a planned block that are known here. Any other is read as before.
const JOBS = { kick: 1, wrap: 1, reach: 1, down: 1, hinge: 1, base: 1, combo: 1, climb: 1, lead: 1, stalk: 1 };
const blocks = (p) => !!p.block || !!(p.route && (p.route.block || p.route.stalk));

// Whether `p` is a man who may be run blocking on this snap.
export function blocker(W, p) {
  if (p.side !== "O" || p.pos === "QB" || p.id === W.back || p.id === W.s.carrier) return false;
  if (W.loose && covers(W, p)) return true;
  const r = W.mine.get(p.id);
  if (r && r.kind !== "run") return true;
  // On a line that fires out for an RPO only the line blocks before the throw is caught.
  if (W.out && !r && p.pos !== "OL" && !W.fit && !(p.block && p.status === "blocking")) return false;
  if (!W.runs || p.screenBlock) return false;
  if (p.routeKey === "mesh") return false;
  // The man a shovel is meant for blocks too once the ball is given.
  if (p.routeKey === "shovel" && !(W.late && jobOf(W.fit, p.id))) return false;
  if (r) return true;
  if (W.fit) { const j = jobOf(W.fit, p.id); if (j && JOBS[j.job]) return true; }
  // Before the exchange only men with a block to make.
  if (!W.given && !blocks(p) && p.pos !== "OL") return false;
  if (LINERS[p.pos] || p.pos === "WR") return true;
  return blocks(p);
}

export function readScene(W, F) {
  const s = F.play, ph = (W.between = exchanging(s)) ? "yac" : s && s.phase;
  W.s = s; W.on = false;
  if (!s || F.ctx.huddle || (ph !== "live" && ph !== "air" && ph !== "yac")) return false;
  W.called = calledRun(s);
  W.runs = runBlocking(s) || (ph === "yac" && !!s.run && W.called);
  W.kept = recorded(s);
  W.fit = W.runs ? fitOf(s) : null;
  W.out = firesOut(s); W.loose = W.out ? "" : coverOf(s); W.k = Math.sqrt(F.scale || 1);
  if (!W.runs && !W.kept && !W.loose) return false;
  W.t = s.t || 0; W.tape = !!F.tape || !!s.tape; W.given = ph === "yac";
  callOf(s, W.call);
  W.mesh = meshTime(s);
  // A draw shows pass protection until the exchange, or where the
  // blocking is planned until the line turns upfield.
  if (W.runs && !W.given && W.call.scheme === "draw" && (!W.fit || selling(s))) W.runs = false;
  W.sure = W.runs && tracked(s);
  const O = W.sure ? optionOf(s) : null;
  W.late = lateOf(W.fit); W.opt = O && !W.fit ? O.fam : ""; W.keeps = !!W.opt && keepsIt(s, W.t); W.read = O ? readMan(s) : null;
  W.fine = W.sure || (W.kept && detailed(s));
  W.los = Number.isFinite(s.los) ? s.los : 0; W.bx = Number.isFinite(s.ballX) ? s.ballX : 26.65;
  W.over = !!tackleAt(s, W.t);
  const M = meshOf(s);
  W.back = M ? M.rb : null;
  W.foes.length = W.mates.length = 0; W.byId.clear(); W.held.clear(); W.mine.clear(); W.doubles.clear();
  W.car = null; W.seen = false;
  const items = F.items, cid = W.given ? s.carrier : W.keeps && s.qb ? s.qb.id : W.back;
  for (let i = 0; i < items.length; i++) {
    const it = items[i], p = it.p;
    W.byId.set(p.id, it);
    if (p.side === "D") { if (!down(it)) W.foes.push(it); continue; }
    if (cid ? p.id === cid : p.routeKey === "mesh") { W.car = it; if (!cid) W.back = p.id; }
  }
  if (W.car && W.car.p.side !== "O") { W.runs = false; W.car = null; }
  if (W.car) { W.cx = W.car.x; W.cy = W.car.y; W.cvx = vxOf(W.car); W.cvy = vyOf(W.car); W.seen = true; }
  else if (F.eye && (W.given || W.keeps) && s.qb && cid === s.qb.id) { W.cx = F.eye[0]; W.cy = F.eye[1]; W.cvx = W.cvy = 0; W.seen = true; }

  // Who has whom, by the records.
  const L = blocksOf(s);
  let any = false;
  for (let i = 0; i < L.length; i++) {
    const r = L[i];
    if (!r || !under(r, W.t) || !runRecord(s, r)) continue;
    W.mine.set(r.by, r); any = true;
    if (!W.held.has(r.on)) { const f = firstOn(s, r.on, W.t); if (f) W.held.set(r.on, f.by); }
  }
  if (!W.runs && !any && !W.loose) return false;
  if (W.out && !s.run) { W.opt = "rpo"; W.read = W.given ? null : s.conflictId ?? null; }
  coverScene(W, F);
  for (let i = 0; i < items.length; i++) {
    const it = items[i], p = it.p;
    if (p.side !== "O" || !LINERS[p.pos] || down(it) || p.id === W.back) continue;
    W.mates.push(it);
    // Without records, the man assigned to a defender and on him has him.
    const id = !W.kept && !W.opt && p.block && p.block.rusherId, f = id && W.byId.get(id);
    if (f && !W.held.has(id) && gap(it, f) < 1.5 && f.y > it.y - 0.5) W.held.set(id, p.id);
  }
  if (W.runs && !W.fine) guessDoubles(W);
  W.on = true;
  return true;
}

// Whether a lineman has nobody of his own.
function spare(W, it) {
  const p = it.p, r = W.mine.get(p.id);
  if (p.screenBlock) return false;
  if (r) { const f = W.byId.get(r.on); return r.kind === "run" && !!f && gap(it, f) > 2.6; }
  return !(p.block && p.block.rusherId && !W.given);
}

const sat = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
// Doubles are made at the line and given up as the back gets there.
const doublesEnd = (W) => W.mesh + 0.6;
// How firmly `h` stands as the second man on `f` beside `a`, 0..1. Read
// from this moment alone, so that a scrub lands on the same answer.
function joins(h, a, f) {
  const g = gap(h, f);
  if (g > 1.8) return 0;
  return Math.min(sat((1.8 - g) / 0.4), sat((2.2 - gap(h, a)) / 0.4), sat((f.y - h.y - 0.1) / 0.4), sat((Math.abs(h.x - a.x) - 0.3) / 0.3), sat((4.2 - hyp(vxOf(h) - vxOf(f), vyOf(h) - vyOf(f))) / 1));
}
// One free lineman at most joins each held defender, the firmest.
function guessDoubles(W) {
  if (W.t < 0.3 || W.over || W.t > doublesEnd(W)) return;
  for (let i = 0; i < W.foes.length; i++) {
    const f = W.foes[i], id = W.held.get(f.p.id), a = id && W.byId.get(id);
    if (!a || !LINERS[a.p.pos] || gap(a, f) > 1.8 || f.y < a.y) continue;
    let best = null, bg = 0.05;
    for (let j = 0; j < W.mates.length; j++) {
      const h = W.mates[j];
      if (h === a || W.doubles.has(h.p.id)) continue;
      const g = joins(h, a, f);
      if (g <= 0 || !spare(W, h)) continue;
      const c = g + 0.3 * (1.8 - gap(h, f));
      if (c > bg) { best = h; bg = c; }
    }
    if (best) W.doubles.set(best.p.id, f.p.id);
  }
}
// The held defender a free lineman has just come off, by where they stand.
function leftBehind(W, it) {
  for (let i = 0; i < W.foes.length; i++) {
    const f = W.foes[i], id = W.held.get(f.p.id);
    if (id && id !== it.p.id && FRONT[f.p.pos] && Math.abs(f.x - it.x) < 1.8 && f.y - it.y < 0.8 && f.y - it.y > -2.5) return f.p.id;
  }
  return null;
}

// The second-level defender ahead of him.
function backer(W, it, most, was) {
  let best = null, bg = most;
  for (let i = 0; i < W.foes.length; i++) {
    const f = W.foes[i], q = f.p;
    if (FRONT[q.pos] || q.pos === "CB" || f.y < it.y + 0.6 || W.held.has(q.id) || q.id === W.read) continue;
    const dx = f.x - it.x - 0.6 * W.call.side, dy = f.y - it.y;
    const g = hyp(dx * 1.4, dy) - (q.id === was ? 0.4 : 0) + (q.pos === "LB" ? 0 : 1.5);
    if (g < bg) { best = f; bg = g; }
  }
  return best;
}

// Whether a free defensive lineman stands in his path.
function inWay(W, it, most) {
  for (let i = 0; i < W.foes.length; i++) {
    const f = W.foes[i], q = f.p;
    if (FRONT[q.pos] && f.y > it.y && Math.abs(f.x - it.x) < 1.1 && gap(f, it) < most && !W.held.has(q.id)) return true;
  }
  return false;
}

// The defender he is most likely working on. `wide`: a receiver in space.
function pick(W, it, vx, vy, most, was, wide) {
  const v = hyp(vx, vy), own = it.p.block && it.p.block.rusherId;
  let best = null, bg = most;
  for (let i = 0; i < W.foes.length; i++) {
    const f = W.foes[i], q = f.p, dx = f.x - it.x, dy = f.y - it.y, g = hyp(dx, dy);
    if (g > most + 2 || (dy < -1 && !(W.given && g < 2.5))) continue;
    // The man an option reads is left alone.
    if (q.id === W.read) continue;
    if (FRONT[q.pos] && wide && g > 3) continue;
    let c = g;
    // One closing on the ball is less and less his.
    if (W.given && W.seen) c += 4 * sat((2.5 - hyp(f.x - W.cx, f.y - W.cy)) / 1.5);
    if (dy < 0) { if (!wide && dy < -0.8) continue; c += 1 - dy * 1.5; }
    if (v > 0.6 && g > 0.3) c += 1.6 * sat((v - 0.6) / 1.2) * (1 - (dx * vx + dy * vy) / (g * v));
    if (W.held.has(q.id) && W.held.get(q.id) !== it.p.id) c += 2.2;
    if (wide) { if (FRONT[q.pos]) c += 3; c += Math.abs(dx) * 0.25; }
    if (q.id === own) c -= 1.5;
    if (q.id === was) c -= 0.4;
    if (c < bg) { best = f; bg = c; }
  }
  return best;
}

// Fills `R` for the blocker `it`, moving at (vx, vy). `was` is the man he
// had a moment ago, or null.
export function readBlocker(W, R, it, vx, vy, was, mode0) {
  const p = it.p, s = W.s, r = W.mine.get(p.id) || null, kind = (R.kind = r ? r.kind : "");
  const C = W.call, v = hyp(vx, vy), wide = p.pos === "WR" || (!LINERS[p.pos] && p.pos !== "RB");
  R.foe = R.mate = R.eye = null; R.mode = NONE; R.d = R.soon = 9; R.since = r ? W.t - r.t0 : W.t; R.way = C.side; R.gone = 0;
  R.spare = !wide && spare(W, it); R.sure = R.idle = false; R.left = null; R.firm = 1; R.chip = R.brush = 0; R.loose = false;
  if (W.loose && covers(W, p)) {
    R.loose = true; R.mode = CONVOY;
    const f = (r && r.on != null && W.byId.get(r.on)) || convoyFoe(W, it, vx, vy, was);
    if (f) { R.d = gap(it, f); R.soon = Math.min(R.d, hyp(f.x - it.x + (vxOf(f) - vx) * 0.35, f.y - it.y + (vyOf(f) - vy) * 0.35)); }
    R.foe = f;
    if (!r) chip(W, R, it, vx, vy, was);
    if (W.given && W.seen && !R.chip) {
      const far = hyp(W.cx - it.x, W.cy - it.y), since = W.t - (Number.isFinite(s.yacStart) ? s.yacStart : W.t);
      R.gone = Math.max(sat((far - 14) / 8), sat((W.cy - it.y - 6) / 6)) * sat((since - 0.8) / 1);
      if (W.over) R.gone = Math.max(R.gone, 0.7);
      if (R.gone > 0.85) R.mode = EASE;
    }
    return R;
  }
  let f = r && r.on != null ? W.byId.get(r.on) || null : null;
  if (f && down(f)) f = null;
  const g0 = f ? gap(it, f) : 99;
  const depth = it.y - W.los, across = (it.x - homeX(p)) * C.side, flow = vx * C.side;

  // A second man on a held defender.
  let dbl = null;
  if (r && f) {
    const q = partnerOf(s, r, W.t), first = W.held.get(r.on);
    if (q && first !== p.id && g0 < 3) { dbl = f; R.mate = W.byId.get(first) || W.byId.get(q.by) || null; }
    else if (q && first === p.id) R.mate = W.byId.get(q.by) || null;
  } else if (W.doubles.has(p.id)) {
    const o = W.byId.get(W.doubles.get(p.id)), a = W.byId.get(W.held.get(o.p.id)) || null;
    const firm = a ? joins(it, a, o) : 0;
    // Held a little past where it was taken up.
    if (firm > (mode0 === DOUBLE && was === o.p.id ? 0.1 : 0.3)) {
      dbl = o; R.mate = a;
      R.firm = firm * sat((W.t - 0.3) / 0.25) * sat((doublesEnd(W) - W.t) / 0.3);
    }
  }

  const job = W.fit ? jobOf(W.fit, p.id) : null, J = job && JOBS[job.job] ? job : null;
  if (W.sure && r) R.since = W.t - sinceOf(s, r);
  let planned = false;
  if (W.sure && !dbl && kind !== "screen") {
    R.sure = true;
    if (J) { planned = true; f = byJob(W, R, J, it, r, f, vx, vy, was, mode0); }
    else if (W.opt && !r) { planned = true; f = unplanned(W, R, it, vx, vy, was, mode0, wide); }
    else if (!r) {
      const L = lastOf(s, p.id, W.t);
      if (L && !wide) { planned = true; f = after(W, R, null, L, it, vx, vy, was, mode0); }
    }
  }
  if (!planned && dbl) {
    R.mode = DOUBLE; f = dbl;
    if (J) { R.sure = true; R.eye = J.next != null ? W.byId.get(J.next) || null : null; }
    else if (!r || R.since > 0.5) R.eye = backer(W, it, 7, null);
  } else if (planned) {
    // `byJob` or `after` has settled it.
  } else if (kind === "pull") {
    R.mode = PULL;
    if (Math.abs(vx) > 1) R.way = Math.sign(vx); else if (f) R.way = Math.sign(f.x - it.x) || C.side;
  } else if (kind === "climb") R.mode = CLIMB;
  else if (kind === "stalk") R.mode = STALK;
  else if (kind === "screen") R.mode = wide ? STALK : CONVOY;
  else if (kind === "double") R.mode = FIRE;
  else if (!W.runs) R.mode = wide ? STALK : CONVOY;
  else if (wide) R.mode = STALK;
  else if (!r && !W.fine && !W.over && R.spare && W.t > 0.6 && W.t < W.mesh + 1.8 && vy > (mode0 === CLIMB || mode0 === DOUBLE ? 0.2 : 0.5) && (R.left = leftBehind(W, it)) && (f = backer(W, it, 8, was))) {
    // Coming off a double team, he goes on up to the next level.
    R.mode = CLIMB;
  } else {
    R.left = null;
    if (g0 > 2.6) f = null;
    const flat = Math.abs(vx) > 2.2 && Math.abs(vx) > 1.6 * Math.abs(vy) && depth < 0.2;
    const pulled = (mode0 === PULL || (across > 1.5 && flow > 0)) && Math.abs(vx) > 1.2 && depth < 1;
    const back = (homeX(p) - W.bx) * C.side < -0.5;
    // Pulls and climbs are recorded only once he gets there, so the way
    // there is always read from how he moves.
    if (C.scheme === "gap" && back && ((flat && flow > 0 && across > 0.4) || pulled)) R.mode = PULL;
    else if (p.pos === "FB" && homeY(p) < W.los - 2 && v > 1.5) R.mode = (vy > (mode0 === CLIMB ? 0.3 : 0.5)) && !W.over && W.t < W.mesh + 1.5 ? CLIMB : FIRE;
    else {
      const was1 = mode0 === CLIMB, up = vy > (was1 ? 0.6 : 0.9) || (depth > (was1 ? 1 : 1.2) && v > 0.6);
      const b = !f && R.spare && up && W.t > 0.25 && !W.over && W.t < W.mesh + (was1 ? 1.4 : 1.2) && (depth > 1 || !inWay(W, it, was1 ? 1.5 : 1.8)) ? backer(W, it, was1 ? 7.5 : 7, was) : null;
      if (b) { R.mode = CLIMB; f = b; }
      else if (f && !FRONT[f.p.pos] && f.y - W.los > 1.8 && !W.over) R.mode = CLIMB;
      else if (C.scheme === "wide" || C.scheme === "inside") R.mode = ZONE;
      else if (C.scheme === "gap" && !back) R.mode = DOWN;
      else R.mode = FIRE;
    }
  }
  if (!f && !planned && !(r && kind !== "run" && r.on != null)) f = pick(W, it, vx, vy, R.mode === STALK ? 11 : R.mode === PULL ? 6 : 5, was, R.mode === STALK);
  if (f && tackling(s, f.p.id, W.t) && R.mode !== DOUBLE) f = null;
  R.foe = f;
  if (f) {
    const dx = f.x - it.x, dy = f.y - it.y;
    R.d = hyp(dx, dy);
    R.soon = Math.min(R.d, hyp(dx + (vxOf(f) - vx) * 0.35, dy + (vyOf(f) - vy) * 0.35));
  }
  // The play has gone by him.
  if ((W.given || W.keeps) && W.seen && R.mode !== DOUBLE && !(r && (kind !== "run" || W.sure))) {
    const past = W.cy - it.y, far = hyp(W.cx - it.x, W.cy - it.y), since = W.t - W.mesh;
    let gone = Math.min(1, Math.max(0, (past - 3) / 5));
    if (R.mode === STALK) gone = Math.max(gone, Math.min(1, Math.max(0, (far - 14) / 8)) * Math.min(1, Math.max(0, (since - 1.2) / 1)));
    else if (!f || R.d > 3.5) gone = Math.max(gone, Math.min(1, Math.max(0, (since - 2.5) / 1.5)) * Math.min(1, Math.max(0, (far - 5) / 4)));
    if (R.idle) gone = Math.max(gone, Math.min(1, Math.max(0, (R.since - 0.8) / 1.2)));
    if (W.over) gone = Math.max(gone, 0.7);
    R.gone = gone;
    if (gone > 0.85 && (!f || R.d > 2.5)) R.mode = EASE;
  }
  if (W.cover && !r) { chip(W, R, it, vx, vy, was); if (R.chip) R.gone *= 1 - R.chip; }
  return R;
}

// ---- Before the exchange of a zone read or shovel, and on a keep.
// The free defender in front whom he is most likely going to meet. Read
// from where men stand, since a tape does not keep who was given whom.
function assigned(W, it, was) {
  if (W.t > 0.9 && !was) return null;
  let best = null, bg = 2.6;
  for (let i = 0; i < W.foes.length; i++) {
    const f = W.foes[i], q = f.p;
    if (f.y < it.y - 0.2 || f.y - W.los > 2.5 || W.held.has(q.id) || q.id === W.read || !(q.rush || FRONT[q.pos])) continue;
    if (W.t > 0.9 && q.id !== was) continue;
    let g = gap(it, f) - (q.id === was ? 0.4 : 0);
    // Another free lineman nearer him has him.
    for (let j = 0; j < W.mates.length; j++) { const o = W.mates[j]; if (o !== it && !W.mine.has(o.p.id) && gap(o, f) < g - 0.2) { g = 9; break; } }
    if (g < bg) { best = f; bg = g; }
  }
  return best;
}
function unplanned(W, R, it, vx, vy, was, mode0, wide) {
  const p = it.p, s = W.s, C = W.call;
  if (wide || (p.pos !== "OL" && p.route && p.route.stalk)) {
    // Nobody is held out here, so he only shows the block.
    R.mode = STALK;
    return pick(W, it, vx, vy, 11, was, true);
  }
  const L = W.kept ? lastOf(s, p.id, W.t) : null;
  if (W.opt !== "option" && !W.out) {
    // On a shovel the line sets as in protection until the exchange.
    if (L) return after(W, R, null, L, it, vx, vy, was, mode0);
    R.mode = schemeMode(C); R.sure = false;
    return pick(W, it, vx, vy, 5, was, false);
  }
  const f = L ? null : assigned(W, it, was);
  if (f) { R.mode = schemeMode(C); return f; }
  // After the throw on an RPO he stays square and looks for work.
  if (W.out && W.s.phase !== "live") { R.mode = FIRE; return pick(W, it, vx, vy, 6, was, false); }
  // A spare lineman on a zone read steps with the run and climbs.
  if (L) { R.since = W.t - L.t1; R.left = L.on; }
  R.mode = W.t < 0.45 ? schemeMode(C) : CLIMB;
  return R.mode === CLIMB ? backer(W, it, mode0 === CLIMB ? 7.5 : 7, was) : null;
}

// ---- Planned blocking.
const up = (W, id) => { const f = id != null ? W.byId.get(id) : null; return f && !down(f) ? f : null; };
const schemeMode = (C) => (C.scheme === "wide" || C.scheme === "inside" ? ZONE : C.scheme === "gap" ? DOWN : FIRE);

// Whether he is still going for `f`, whom his job names.
function seeking(W, it, f, vx, vy, was) {
  if (!f || tackling(W.s, f.p.id, W.t)) return false;
  const dx = f.x - it.x, dy = f.y - it.y, g = hyp(dx, dy), v = hyp(vx, vy);
  if (g > 12) return false;
  if (dy < -1.2 && g > 2) return false;
  // Once the ball is out he may have been called off. How he moves tells.
  if (!W.given || g < 2) return true;
  // Given his man at the handoff, he needs a moment to come round.
  if (W.late && W.t - W.late < 0.6) return true;
  if (v < 1.2) return W.t - W.mesh < 1.2 || g < 3;
  return (dx * vx + dy * vy) / (g * v) > (f.p.id === was ? 0 : 0.2);
}

// A free defender he is running at, for a man who has picked up another.
function sought(W, it, vx, vy, was, not) {
  const v = hyp(vx, vy);
  if (v < 1.5 || W.over) return null;
  let best = null, bg = 4.5;
  for (let i = 0; i < W.foes.length; i++) {
    const f = W.foes[i], q = f.p, dx = f.x - it.x, dy = f.y - it.y, g = hyp(dx, dy) - (q.id === was ? 0.4 : 0);
    if (g >= bg || q.id === not || dy < -0.3 || W.held.has(q.id) || q.id === W.read) continue;
    const e = hyp(dx, dy) || 1;
    if ((dx * vx + dy * vy) / (e * v) > 0.8 && !tackling(W.s, q.id, W.t)) { best = f; bg = g; }
  }
  return best;
}

// What a man whose last block has ended does next.
function after(W, R, J, L, it, vx, vy, was, mode0) {
  const C = W.call, age = (R.since = W.t - L.t1);
  if (cameOff(W.s, L) && age < 2.5 && !W.over) {
    // Off a double team and up to the next level.
    R.mode = CLIMB; R.left = L.on;
    let f = J && J.next != null ? up(W, J.next) : null;
    if (f && (W.held.has(f.p.id) || !seeking(W, it, f, vx, vy, was))) f = null;
    return f || sought(W, it, vx, vy, was, L.on) || (J ? null : backer(W, it, 7, was));
  }
  const f = up(W, L.on), near = f && gap(it, f) < 3 && f.y > it.y - 0.5;
  R.idle = true;
  R.mode = L.kind === "stalk" ? STALK : L.kind === "climb" || L.kind === "pull" || it.y - W.los > 1.8 ? CLIMB : J && J.job === "hinge" ? FIRE : schemeMode(C);
  if (L.kind === "double") R.mode = CLIMB;
  return near ? f : null;
}

// Fills `R` from the job he was given and returns the man he works on.
function byJob(W, R, J, it, r, f, vx, vy, was, mode0) {
  const C = W.call, s = W.s, p = it.p, job = J.job, own = J.on != null;
  const zone = C.scheme === "wide" || C.scheme === "inside";
  const deep = fromBack(s, p);
  if (r) {
    const mine = r.on === J.on, k = r.kind;
    R.mode = k === "stalk" || job === "stalk" ? STALK : k === "climb" || job === "climb" || job === "lead" || job === "wrap" ? CLIMB
      : k === "pull" || job === "kick" ? PULL : !mine && J.next != null && r.on === J.next ? CLIMB
      : job === "down" ? DOWN : job === "reach" ? ZONE : job === "combo" ? schemeMode(C) : FIRE;
    if (Math.abs(vx) > 1 && R.mode === PULL && !own) R.way = Math.sign(vx);
    return f;
  }
  // A block from before a plan made at the handoff is over and done.
  const L = W.kept ? lastOf(s, p.id, W.t, W.late || -Infinity) : null;
  if (L) {
    if (job !== "stalk") return after(W, R, J, L, it, vx, vy, was, mode0);
    R.mode = STALK; R.since = W.t - L.t1; R.idle = true;
    const o = up(W, L.on);
    return o && gap(it, o) < 4 ? o : null;
  }
  R.since = W.t - (W.fit.t0 || 0);
  // The line's first steps are counted from the snap, whenever the plan began.
  const age = W.late ? W.t : R.since;
  f = up(W, J.on);
  const mate = mateOf(W.fit, J), holder = f ? W.held.get(f.p.id) : null;
  if (f && ((holder && !(mate && mate.id === holder)) || (job !== "stalk" && !seeking(W, it, f, vx, vy, was)) || (job === "stalk" && tackling(s, f.p.id, W.t)))) f = null;
  const flow = vx * C.side, depth = it.y - W.los;
  switch (job) {
    case "stalk":
      R.mode = STALK;
      return f;
    case "kick": case "wrap":
      if (deep) { R.mode = CLIMB; return f || sought(W, it, vx, vy, was, null); }
      // Flat down the line, then up through the hole.
      if (job === "wrap" && R.since > 0.5 && (depth > 0 || (vy > 1.2 && vy > flow) || (mode0 === CLIMB && vy > 0.3))) { R.mode = CLIMB; return f || sought(W, it, vx, vy, was, null); }
      R.mode = PULL;
      return f;
    case "lead":
      R.mode = CLIMB;
      return f || sought(W, it, vx, vy, was, null);
    case "climb":
      // On zone the first step goes with the rest of the line.
      R.mode = zone && age < 0.45 ? ZONE : CLIMB;
      return f || sought(W, it, vx, vy, was, null);
    default: {
      R.mode = job === "reach" ? ZONE : job === "down" ? DOWN : job === "combo" ? schemeMode(C) : FIRE;
      if (f) { if (mate) R.mate = W.byId.get(mate.id) || null; return f; }
      if (age < 0.8) return null;
      f = sought(W, it, vx, vy, was, null);
      if (depth > 0.8 || (f && !FRONT[f.p.pos])) R.mode = CLIMB;
      return f;
    }
  }
}
