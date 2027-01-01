// What a snap says about its run blocking. Everything here only reads,
// and judges records at the moment being drawn so that replays agree
// with live play.
import { recordAt, tackleAt, meshOf, measured, shiftOf } from "../../sim-read.js";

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
  const M = meshOf(s);
  return !!M && (M.kind === "handoff" || M.kind === "option");
}
// Whether the ball has been handed off by now.
export const handedOff = (s) => !!s && !!s.run && s.phase === "yac" && !s.throwInfo;

// The run being blocked: { type, scheme, side }. `side` is +1 toward +x.
export function callOf(s, o = { type: "", scheme: "inside", side: 1 }) {
  const r = s.run, set = s.setup;
  const type = (r && r.runType) || (set && set.runType) || (s.book && s.book.runType) || GIVES[s.concept] || "insideZone";
  o.type = type; o.scheme = SCHEMES[type] || "inside";
  o.side = Math.sign((r && r.side) || (set && set.runSide) || s.dir || 1) || 1;
  return o;
}

// When the exchange is due, or was made.
export function meshTime(s) {
  const M = meshOf(s);
  if (M) return M.t;
  if (Number.isFinite(s.handoffT)) return s.handoffT;
  return ((s.drop && s.drop.mesh) || 0.7) + shiftOf(s);
}

// Whether the simulation keeps its own record of run blocks on this snap.
// A record still to come counts: it only says that records are kept.
export function recorded(s) {
  const L = blocksOf(s);
  for (let i = L.length - 1; i >= 0; i--) if (L[i] && isRunKind(L[i].kind)) return true;
  return false;
}

// The run-block record of blocker `by` (on `on`, if given) at `t`.
export function recordOf(s, by, on = null, t = s.t) {
  const L = blocksOf(s);
  for (let i = L.length - 1; i >= 0; i--) {
    const r = L[i];
    if (r && r.by === by && (on === null || r.on === on) && isRunKind(r.kind) && under(r, t)) return r;
  }
  return null;
}
// Any record of this pair at `t`, pass protection included.
export function anyRecord(s, by, on, t = s.t) {
  const L = blocksOf(s);
  for (let i = L.length - 1; i >= 0; i--) { const r = L[i]; if (r && r.by === by && r.on === on && under(r, t)) return r; }
  return null;
}
// The blocker's next record, begun within `ahead` seconds.
export function nextRecord(s, by, ahead, t = s.t) {
  const L = blocksOf(s);
  let best = null;
  for (let i = 0; i < L.length; i++) {
    const r = L[i];
    if (r && r.by === by && isRunKind(r.kind) && r.t0 > t && r.t0 - t <= ahead && (!best || r.t0 < best.t0)) best = r;
  }
  return best;
}
// The first man on a defender holds him; a later one doubles.
export function firstOn(s, on, t = s.t) {
  const L = blocksOf(s);
  let best = null;
  for (let i = 0; i < L.length; i++) {
    const r = L[i];
    if (r && r.on === on && isRunKind(r.kind) && under(r, t) && (!best || r.t0 < best.t0)) best = r;
  }
  return best;
}
// Another blocker on the same defender as record `r`.
export function partnerOf(s, r, t = s.t) {
  const L = blocksOf(s);
  for (let i = 0; i < L.length; i++) {
    const q = L[i];
    if (q && q !== r && q.on === r.on && q.by !== r.by && isRunKind(q.kind) && under(q, t)) return q;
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

// The back who is to take the handoff, or has it.
export function carrierOf(s) {
  if (!s.byId) return null;
  if (s.carrier && s.byId[s.carrier]) return s.byId[s.carrier];
  const M = meshOf(s);
  return (M && s.byId[M.rb]) || (s.byRole && s.byRole.rb) || null;
}

export { measured };
