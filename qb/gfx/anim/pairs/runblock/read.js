// What a snap says about its run blocking. Everything here only reads,
// and judges records at the moment being drawn so that replays agree
// with live play.
import { recordAt, tackleAt, meshOf, measured } from "../../sim-read.js";
import { firesOut } from "../cover/read.js";

// Kinds of `s.blocks` records that are blocks for a ball carrier.
export const KINDS = { run: 1, double: 1, pull: 1, climb: 1, stalk: 1, screen: 1 };
export const LINERS = { OL: 1, TE: 1, FB: 1 };
export const FRONT = { DL: 1, EDGE: 1 };

const NONE = Object.freeze([]);
// The run each option play hands off (run-game.js).
const GIVES = { rpoSlants: "wideZone", rpoStick: "insideZone", shovel: "insideZone", zoneRead: "insideZone" };
// How each run is blocked: "wide" and "inside" zone, "man" drives, "gap"
// blocks down with pullers, "draw" shows pass first.
const SCHEMES = { insideZone: "inside", wideZone: "wide", outsideZone: "wide", duo: "man", power: "gap", counter: "gap", trap: "gap", draw: "draw" };

export const isRunKind = (k) => KINDS[k] === 1;
export const blocksOf = (s) => (s && Array.isArray(s.blocks) ? s.blocks : NONE);
export const under = (r, t) => t >= r.t0 && (r.t1 == null || t <= r.t1);

// Whether the line run blocks from the snap on.
export function calledRun(s) {
  if (!s) return false;
  const d = s.drop;
  if (d && (d.run || d.option || d.shovel)) return true;
  if (firesOut(s)) return true;
  const M = meshOf(s);
  return !!M && (M.kind === "handoff" || M.kind === "option");
}
// The run inside an RPO, zone read or shovel whose blocking is recorded
// from contact: { fam: "rpo" | "option" | "shovel", side, runType, rb,
// decided }. Else null.
export function optionOf(s) {
  const O = s && s.rpoRun;
  return O && typeof O === "object" && s.phase !== "presnap" ? O : null;
}
// Whether the quarterback has kept the ball on a zone read by `t`.
export function keepsIt(s, t = s.t || 0) {
  const O = optionOf(s);
  return !!O && O.fam === "option" && Number.isFinite(O.decided) && t >= O.decided && !(s.mesh && s.mesh.given === true) && !s.run;
}
// Whether the ball has been handed off by now.
export const handedOff = (s) => !!s && !!s.run && s.phase === "yac" && !s.throwInfo;
// The moment at the exchange when the simulation has stopped and the run
// has yet to be played out. The play reads as over then, for an instant.
export const exchanging = (s) => !!s && s.phase === "dead" && !!s.run && !s.throwInfo && (!!s.runAwaitingFilm || Math.abs((s.t || 0) - meshTime(s)) < 0.06);
// Whether the line is run blocking now.
export const runBlocking = (s) => !!s && (s.phase === "live" ? calledRun(s) : handedOff(s) || exchanging(s) || thrownOn(s));
// The ball has been thrown on a snap whose line fired out.
export const thrownOn = (s) => !!s && (s.phase === "air" || s.phase === "yac") && firesOut(s);

// The run being blocked: { type, scheme, side }. `side` is +1 toward +x.
// The call comes first, since a tape holds `s.run` before the handoff.
export function callOf(s, o = { type: "", scheme: "inside", side: 1 }) {
  const r = s.run, set = s.setup, F = fitOf(s), M = meshOf(s), P = F || (M && M.kind === "handoff" ? M : optionOf(s) || (M && (M.kind === "option" || M.kind === "rpo") ? M : null));
  let type = (P && SCHEMES[P.runType] && P.runType) || (set && set.runType) || (s.book && s.book.runType) || GIVES[s.concept] || (r && r.runType) || "insideZone";
  if (!SCHEMES[type]) type = "insideZone";
  o.type = type; o.scheme = SCHEMES[type];
  o.side = Math.sign((P && Number.isFinite(P.side) && P.side) || (set && set.runSide) || s.dir || (r && r.side) || 1) || 1;
  return o;
}
// Whether a free lineman is run blocking, so that no pass set takes him.
// A draw shows pass protection until the handoff, or until the line
// turns upfield where the blocking is planned.
export function offTheBall(s) {
  if (!calledRun(s)) return false;
  const F = fitOf(s), set = s.setup;
  if (((F && F.runType) || (set && set.runType) || (s.book && s.book.runType)) !== "draw") return true;
  return !!F && !selling(s);
}
// How long into a draw with planned blocking the line shows pass.
const SELL = 0.8;
export const selling = (s) => s.phase === "live" && (s.t || 0) < SELL && !recorded(s);

// When the exchange is due, or was made.
export function meshTime(s) {
  const M = meshOf(s);
  if (M) return M.t;
  if (Number.isFinite(s.handoffT) && s.phase !== "live") return s.handoffT;
  return (s.drop && (s.drop.shovel || s.drop.mesh)) || 0.7;
}

// Whether record `r` is a block for a ball carrier. A double team may be
// pass protection too, so it counts only on a run.
export function runRecord(s, r) {
  if (!r || (KINDS[r.kind] !== 1 && !(r.kind === "pass" && firesOut(s)))) return false;
  // Whatever the line holds before the ball is out on such a snap is a run block.
  if (r.kind === "pass") return firesOut(s);
  if (r.kind !== "double") return true;
  if (firesOut(s)) return true;
  if (!calledRun(s) && !((s.phase === "yac" || s.phase === "dead") && s.run)) return false;
  // In protection the helper joins a man who keeps his "pass" record.
  const L = blocksOf(s);
  for (let i = 0; i < L.length; i++) {
    const q = L[i];
    if (q && q.kind === "pass" && q.on === r.on && q.by !== r.by && q.t0 <= r.t0 + 0.05 && (q.t1 == null || q.t1 > r.t0 + 0.02)) return false;
  }
  return true;
}
// Whether the simulation has recorded any run block by now. What lies
// ahead on a tape is not known yet.
export function recorded(s) {
  const L = blocksOf(s), t = s.t || 0;
  for (let i = L.length - 1; i >= 0; i--) if (L[i] && L[i].t0 <= t && runRecord(s, L[i])) return true;
  return false;
}
// Whether the simulation names the finer kinds of block on this snap.
export function detailed(s) {
  const L = blocksOf(s), t = s.t || 0;
  for (let i = L.length - 1; i >= 0; i--) { const r = L[i]; if (r && r.t0 <= t && r.kind !== "run" && r.kind !== "screen" && runRecord(s, r)) return true; }
  return false;
}

// ---- Planned blocking.
// The plan of a snap whose blocking is played by scheme: { runType, side,
// t0, jobs: [{ id, job, on, next }] }, fixed when it is made. Only these
// fields are read, so replays agree. Null without one, or before it.
export function fitOf(s, t = s ? s.t || 0 : 0) {
  const F = s && s.runFit;
  if (!F || typeof F !== "object" || !Array.isArray(F.jobs) || s.phase === "presnap") return null;
  return Number.isFinite(F.t0) && F.t0 > 0 && (t < F.t0 || s.phase === "live") ? null : F;
}
// When a plan made at the handoff began, or 0.
export const lateOf = (F) => (F && Number.isFinite(F.t0) && F.t0 > 0 ? F.t0 : 0);
// The defender an option leaves unblocked, or null.
export function readMan(s) {
  const O = optionOf(s);
  return O && O.fam !== "rpo" && s.conflictId != null ? s.conflictId : null;
}
// The block `by` had on `on` up to a plan made at `t0`, for the instant
// before that plan's own records begin.
export function carried(s, by, on, t0, t) {
  if (!t0 || t - t0 > 0.04) return null;
  const L = blocksOf(s);
  for (let i = L.length - 1; i >= 0; i--) {
    const q = L[i];
    if (q && q.by === by && q.on === on && q.t1 != null && q.t0 < t0 && Math.abs(q.t1 - t0) < 0.01) return q;
  }
  return null;
}
// The job blocker `id` was given.
export function jobOf(F, id) {
  const J = F ? F.jobs : NONE;
  for (let i = 0; i < J.length; i++) if (J[i] && J[i].id === id) return J[i];
  return null;
}
// The other blocker given the same defender.
export function mateOf(F, j) {
  const J = F && j && j.on != null ? F.jobs : NONE;
  for (let i = 0; i < J.length; i++) if (J[i] && J[i] !== j && J[i].on === j.on) return J[i];
  return null;
}
// Whether the records on this snap are the whole truth about who blocks
// whom: each begins at contact and ends when the block does. Known from
// the plan, from a zone read or shovel that records them, or from any
// finer kind of block recorded on a run.
export function tracked(s) {
  if (fitOf(s)) return true;
  if (optionOf(s) && s.phase === "live" && calledRun(s)) return true;
  if (thrownOn(s)) return true;
  return (calledRun(s) || (!!s.run && s.phase !== "live")) && detailed(s);
}
// Whether `p` lined up behind the line, as a lead blocker does.
export const fromBack = (s, p) => !!p.home && Number.isFinite(p.home.y) && p.home.y < (s.los || 0) - 2.6;
// The latest run block of `by` that has ended by `t`, of those begun at
// `from` or later.
export function lastOf(s, by, t = s.t, from = -Infinity) {
  const L = blocksOf(s);
  for (let i = L.length - 1; i >= 0; i--) {
    const r = L[i];
    if (r && r.by === by && r.t0 >= from && r.t1 != null && r.t1 <= t && runRecord(s, r)) return r;
  }
  return null;
}
// When the unbroken hold that record `r` belongs to began. A hold is
// written anew each time a second man joins or leaves it.
export function sinceOf(s, r) {
  const L = blocksOf(s);
  let t0 = r.t0;
  for (let i = L.length - 1; i >= 0; i--) {
    const q = L[i];
    if (q && q.by === r.by && q.on === r.on && q.t1 != null && q.t0 < t0 && Math.abs(q.t1 - t0) < 0.05) t0 = q.t0;
  }
  return t0;
}
// Whether `by` came off a double team when his record `r` ended.
export function cameOff(s, r) {
  if (!r || r.t1 == null) return false;
  const L = blocksOf(s);
  for (let i = 0; i < L.length; i++) {
    const q = L[i];
    if (q && q.on === r.on && q.by !== r.by && q.t0 <= r.t1 + 0.05 && (q.t1 == null || q.t1 > r.t1 + 0.05) && runRecord(s, q)) return true;
  }
  return false;
}

// The run-block record of blocker `by` (on `on`, if given) at `t`.
export function recordOf(s, by, on = null, t = s.t) {
  const L = blocksOf(s);
  for (let i = L.length - 1; i >= 0; i--) {
    const r = L[i];
    if (r && r.by === by && (on === null || r.on === on) && under(r, t) && runRecord(s, r)) return r;
  }
  return null;
}
// Any record of this pair at `t`, pass protection included.
export function anyRecord(s, by, on, t = s.t) {
  const L = blocksOf(s);
  for (let i = L.length - 1; i >= 0; i--) { const r = L[i]; if (r && r.by === by && r.on === on && under(r, t)) return r; }
  return null;
}
// The first man on a defender holds him; a later one doubles.
export function firstOn(s, on, t = s.t) {
  const L = blocksOf(s);
  let best = null;
  for (let i = 0; i < L.length; i++) {
    const r = L[i];
    if (r && r.on === on && under(r, t) && (!best || r.t0 < best.t0) && runRecord(s, r)) best = r;
  }
  return best;
}
// Another blocker on the same defender as record `r`.
export function partnerOf(s, r, t = s.t) {
  const L = blocksOf(s);
  for (let i = 0; i < L.length; i++) {
    const q = L[i];
    if (q && q !== r && q.on === r.on && q.by !== r.by && under(q, t) && runRecord(s, q)) return q;
  }
  return null;
}

// Whether defender `id` is gathering for, in, or just past a tackle.
export function tackling(s, id, t = s.t) {
  if (s.breakdowns && recordAt(s.breakdowns, t, id)) return true;
  if (s.misses && recordAt(s.misses, t, id)) return true;
  const T = tackleAt(s, t);
  if (!T) return false;
  if (T.by === id) return true;
  const H = T.helpers || NONE;
  for (let i = 0; i < H.length; i++) if (H[i] && H[i].id === id && !(H[i].t > t + 0.4)) return true;
  return false;
}

// Whether a blocker's screen block has this defender.
export const screening = (a, b) => !!(a && a.screenBlock && a.screenBlock.engaged && (!b || a.screenBlock.engaged === b.id));
// A called screen whose blockers are held between their men and the ball:
// { kind, side, targetId, ... }. Else null.
export function screenOf(s) {
  const S = s && s.screen;
  return S && S.kind && !S.option && s.phase !== "presnap" ? S : null;
}
// How much wider the line stands than the 1.3 yd splits that distances
// across the front were laid out for.
export function frontOf(s) {
  const l = s && s.byId && s.byId.o_LT, r = l && s.byId.o_RT;
  if (!r || !l.home || !r.home) return 1;
  const w = Math.abs(l.home.x - r.home.x) / 5.2;
  return w > 1 ? Math.min(w, 1.4) : 1;
}

// The back who is to take the handoff, or has it.
export function carrierOf(s) {
  if (!s.byId) return null;
  if (s.carrier && s.byId[s.carrier]) return s.byId[s.carrier];
  const M = meshOf(s), S = screenOf(s);
  if (S && s.byId[S.targetId]) return s.byId[S.targetId];
  if (s.qb && keepsIt(s)) return s.qb;
  return (M && s.byId[M.rb]) || (s.byRole && s.byRole.rb) || null;
}

export { measured, tackleAt, firesOut };

// ---- Read from where men stand, where the records say no more.
const far = (p, q) => { const x = p.x - q.x, y = p.y - q.y; return Math.sqrt(x * x + y * y); };
const rel = (p, q) => { const x = (p.vx || 0) - (q.vx || 0), y = (p.vy || 0) - (q.vy || 0); return Math.sqrt(x * x + y * y); };

// Whether lineman `h` has no man of his own.
export function spare(s, h, t = s.t) {
  if (!LINERS[h.pos] || h.down > 0 || h.id === s.carrier || h.screenBlock) return false;
  const r = recordOf(s, h.id, null, t);
  if (r) { const d = s.byId[r.on]; return r.kind === "run" && !!d && far(h, d) > 2.6; }
  return !(h.block && (h.block.rusherId || h.block.engaged) && s.phase === "live");
}
// Whether `h` stands where a second blocker on `d`, beside `a`, would.
export function beside(h, a, d, more = 0) {
  const g = far(h, d);
  if (g > 1.55 + more || far(h, a) > 2 + more) return false;
  const up = d.y - h.y;
  if (up < 0.3 - more || d.y < a.y + 0.2 - more) return false;
  // Not from behind his partner.
  const side = Math.abs(h.x - a.x);
  return side > 0.3 - more * 0.5 && rel(h, d) < 3.5 + more * 3;
}
// The free lineman doubling on defender `d` beside blocker `a`, or null.
export function doublerOf(s, a, d, t = s.t) {
  const O = s.offense;
  if (!O || !s.byId || !LINERS[a.pos]) return null;
  let best = null, bg = 9;
  for (let i = 0; i < O.length; i++) {
    const h = O[i];
    if (h === a || !LINERS[h.pos]) continue;
    const g = far(h, d);
    if (g < bg && g < 1.55 && spare(s, h, t) && beside(h, a, d)) { best = h; bg = g; }
  }
  return best;
}
// The linebacker a lineman at the line would come off onto.
export function backerAhead(s, a, most = 7, ok = null) {
  const D = s.defense;
  let best = null, bg = most;
  for (let i = 0; D && i < D.length; i++) {
    const d = D[i];
    if (d.pos !== "LB" || d.down > 0 || d.y < a.y + 0.8 || (ok && !ok(d))) continue;
    const dx = d.x - a.x, g = Math.sqrt(dx * dx * 2 + (d.y - a.y) * (d.y - a.y));
    if (g < bg && !firstOn(s, d.id, s.t || 0)) { best = d; bg = g; }
  }
  return best;
}
