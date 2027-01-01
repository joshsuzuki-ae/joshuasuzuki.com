// What a snap says about pass protection and the rush. Read only, and
// judged at the moment drawn wherever the snap keeps a record of it.
import { blockAt, recordAt, replayed } from "../../sim-read.js";

// Whether this snap is a called screen. A dropback with a screen among
// its options keeps its line in and is none.
export function isScreen(s) {
  if (!s) return false;
  if (s.screen && !s.screen.option) return true;
  return s.dropKey === "screenDrift" || (!!s.playDef && s.playDef.family === "screen");
}

// Whether the line plays an ordinary dropback, whichever movement the
// snap runs on: no run, option, run-pass option, shovel or screen.
export function isDropback(s) {
  if (!s) return false;
  const d = s.drop, m = s.mesh, f = s.playDef && s.playDef.family;
  if (d && (d.run || d.rpo || d.option || d.shovel)) return false;
  if (m && (m.kind === "handoff" || m.kind === "rpo" || m.kind === "option")) return false;
  if (f === "run" || f === "rpo") return false;
  return !isScreen(s);
}

// Whether `p` is the back of a laid-out option mesh and still running
// through it at `t`, also when he was kept in to block. After a pull he
// goes back to his protection, sooner with a man to pick up.
export function throughMesh(s, p, t = s.t) {
  const m = s && s.mesh;
  if (!m || !p || m.rb !== p.id || (m.kind !== "rpo" && m.kind !== "option") || !Number.isFinite(m.at)) return false;
  if (t >= m.at + 1.5) return false;
  const R = s.rpoRun, D = R && Number.isFinite(R.decided) ? R.decided : m.given != null ? m.t : -1;
  if (D < 0 || t < D - 1e-6) return t < m.at + 0.6;
  if (m.given) return false;
  if (p.screenBlock && releasedAt(s, p, t)) return false;
  if (m.kind === "option" && s.optionKeep) return t < Math.max(D, m.at) + 1;
  return t < m.at + (p.block && p.block.rusherId ? 0.2 : 0.8);
}

// Whether `p` is the back of a play-action fake and still selling it at
// `t`. A blocker among them goes to his protection once it is over.
export function throughFake(s, p, t = s.t) {
  const F = s && s.playAction;
  if (!F || !p || F.rb == null || F.rb !== p.id || !Number.isFinite(F.out)) return false;
  return t < (Number.isFinite(F.off) ? Math.min(F.off, F.out) : F.out) - 1e-6;
}

// What the end a boot leaves alone is playing: "contain" when he stays
// home, "chase" when he bites on the fake, "" for anyone else.
export function bootEndOf(s, d) {
  const F = s && s.playAction, r = d && d.rush;
  if (!F || !r || F.kind !== "boot") return "";
  if (r.contain || s.containId === d.id) return Number.isFinite(F.come) ? "contain" : "";
  return r.chaseFake && Number.isFinite(F.t) ? "chase" : "";
}

// When that end comes for the quarterback. A contain end comes sooner
// when the quarterback leaves his roll.
export function comesAt(s, d, ctx = null) {
  const F = s.playAction;
  if (bootEndOf(s, d) === "chase") return F.t + 0.35;
  let at = F.come;
  const sc = s.scramble, f = s.free, st = s.steered;
  if (sc && Number.isFinite(sc.t0)) at = Math.min(at, sc.t0);
  if (s.tucked > 0) at = Math.min(at, s.tucked);
  if (f) {
    // Steered along the roll he may still be riding it.
    const b = Number.isFinite(f.firstBroke) ? f.firstBroke : f.broke;
    if (Number.isFinite(b)) at = Math.min(at, b);
  } else if (st && Number.isFinite(st.since)) at = Math.min(at, st.since);
  // Planting his feet leaves no time behind for a replay.
  if (s.bootPlanted && !replayed(s, ctx)) at = Math.min(at, s.t);
  return at;
}

// Whether the snap plays the shaped pocket, where rushers round their
// blocker's hip and beaten blockers chase.
export const shaped = (s) => !!s && !!s.pocket;

// When rusher `d` first met a blocker, as of `t`; -1 when he has not.
export function metAt(s, d, t = s.t) {
  const r = d && d.rush;
  if (!r) return -1;
  if (r.onT !== undefined) return Number.isFinite(r.onT) && r.onT <= t + 1e-6 ? r.onT : -1;
  const L = s.blocks;
  if (L) for (let i = 0; i < L.length; i++) if (L[i] && L[i].on === d.id && L[i].t0 <= t + 1e-6) return L[i].t0;
  return -1;
}

// How far onto his blocker's hip rusher `d` has worked at `t`, 0..1. It
// rises over the last half second or so of a block he is about to win.
// A replay keeps only when he came free.
export function hipAt(s, d, t = s.t, ctx = null) {
  const r = d && d.rush;
  if (!r || !s.pocket) return 0;
  if (!replayed(s, ctx)) return r.phase === "engaged" && r.hip > 0 ? Math.min(1, r.hip) : 0;
  const at = r.shedAt;
  if (!Number.isFinite(at) || at < t || at - t > 0.6 || !heldAt(s, d, t)) return 0;
  const u = 1 - (at - t) / 0.6;
  return u * u * (3 - 2 * u);
}

// How near held rusher `d` is to winning at `t`, 0..1. It rises over the
// last second or so before the win, ahead of his hip. A replay works it
// out from when he came free.
export function threatAt(s, d, t = s.t, ctx = null) {
  const r = d && d.rush;
  if (!r || !s.pocket) return 0;
  if (!replayed(s, ctx)) return r.phase === "engaged" && r.threat > 0 ? Math.min(1, r.threat) : 0;
  const at = r.shedAt;
  if (r.threat === undefined || !Number.isFinite(at) || at < t || at - t > 1.3 || !heldAt(s, d, t)) return 0;
  const u = 1 - (at - t) / 1.3;
  return u * u * (3 - 2 * u);
}

// The rusher blocker `a` is helping to double at `t`, or null.
export function doublesAt(s, a, t = s.t) {
  if (!s || !s.blocks || !a) return null;
  const b = recordAt(s.blocks, t, a.id, "by");
  return b && b.kind === "double" && protects(s, b, t) ? b.on : null;
}

// Whether blocker `p` has left pass protection to block for a screen at `t`.
export function releasedAt(s, p, t = s.t) {
  const sb = p && p.screenBlock;
  if (!sb || !sb.released) return false;
  if (Number.isFinite(sb.from)) return t >= sb.from;
  const sc = s.screen;
  return !(p.pos === "OL" && sc && Number.isFinite(sc.releasedAt) && t < sc.releasedAt);
}

// Whether rusher `d` has read a screen and left the quarterback for it.
export function readsScreen(s, d, t = s.t) {
  const sc = s.screen, r = d.rush;
  return !!sc && !!r && !!r.readsScreen && Number.isFinite(sc.releasedAt) && t > sc.releasedAt + 0.3;
}

// The last block `id` was in that ended at or before `t`, or null. A
// rusher's own blocker counts over a second man who doubled him.
export function lastBlock(s, id, t = s.t) {
  const L = s && s.blocks;
  if (!L || !L.length) return null;
  let best = null;
  for (let i = L.length - 1; i >= 0; i--) {
    const r = L[i];
    if (!r || (r.by !== id && r.on !== id) || !Number.isFinite(r.t1) || r.t1 > t + 1e-6 || r.t0 > t) continue;
    if (!best) { best = r; if (r.kind !== "double" || r.on !== id) return r; continue; }
    if (r.kind !== "double") return r.t1 >= best.t1 - 0.1 ? r : best;
  }
  return best;
}

// Whether record `b` is of pass protection. Run blocks double too, so a
// double counts only beside a pass block on the same man.
function protects(s, b, until = b.t1) {
  if (b.kind === "pass" || !b.kind) return true;
  if (b.kind !== "double") return false;
  const L = s.blocks;
  for (let i = 0; i < L.length; i++) {
    const r = L[i];
    if (r && r.on === b.on && r.kind === "pass" && r.t0 <= until + 1e-6 && (r.t1 == null || r.t1 >= b.t0 - 1e-6)) return true;
  }
  return false;
}

// Whether a block that ended at `at` ended with the tackle: the men in it
// come off their blocks then.
const atTackle = (s, at) => !!s.tackle && Number.isFinite(s.tackle.t0) && at >= s.tackle.t0 - 1e-6;

// Whether block `b` on rusher `d` ended because the blocker let him go.
function letGo(s, d, b) {
  const r = d.rush, a = s.byId ? s.byId[b.by] : null;
  if (a && a.screenBlock && a.screenBlock.released && releasedAt(s, a, b.t1 + 0.1)) return true;
  if (isDropback(s)) return false;
  // On screens and options only a block he outlasted was won.
  if (Number.isFinite(r.winT) && Number.isFinite(r.engagedT) && r.engagedT < r.winT - 1e-6) return true;
  return !Number.isFinite(r.winT) && r.winT !== undefined;
}

// When rusher `d` came free of a block, as of `t`; -1 when unknown or not yet.
export function wonAt(s, d, t = s.t) {
  const r = d && d.rush;
  if (!r) return -1;
  const at = r.shedAt, said = Number.isFinite(at) && at <= t + 1e-6;
  if (s.blocks) {
    // The record of his blocks says when he really came free. One that
    // ended with the ball still in hand was won.
    if (!s.blocks.length || blockAt(s, d.id, t)) return -1;
    const b = lastBlock(s, d.id, t);
    if (!b || b.on !== d.id || !protects(s, b)) return -1;
    const ti = s.throwInfo;
    if (ti && Number.isFinite(ti.t) && b.t1 > ti.t + 1e-6) return -1;
    if (atTackle(s, b.t1)) return -1;
    // In the shaped pocket every win is stamped, and only after contact.
    // (A replay may hold the stamp of a later win.)
    if (s.pocket && r.onT !== undefined) {
      if (metAt(s, d, t) < 0) return -1;
      if (!(Number.isFinite(at) && (Math.abs(at - b.t1) < 0.1 || (s.tape && at > b.t1)))) return -1;
    }
    if (s.phase !== "live" && !(ti && Number.isFinite(ti.t))) return said && Math.abs(at - b.t1) < 0.1 && !letGo(s, d, b) ? b.t1 : -1;
    return letGo(s, d, b) ? -1 : b.t1;
  }
  if (said && (s.tape || r.phase !== "engaged")) return at;
  return -1;
}

// Whether a block holds rusher `d` at `t`, also on a replay.
export function heldAt(s, d, t = s.t) {
  if (s.blocks) return !!blockAt(s, d.id, t);
  return !!d.rush && d.rush.phase === "engaged";
}

// Whether rusher `d` has nobody assigned to meet him at `t`.
export function looseAt(s, d, t = s.t) {
  const r = d.rush;
  if (!r) return true;
  if (!s.tape || !s.blocks) return r.phase === "free" || (r.phase === "approach" && r.blockerId === null);
  const L = s.blocks;
  for (let i = 0; i < L.length; i++) {
    const b = L[i];
    if (b.on === d.id && (b.t1 == null || b.t1 > t)) return false;
  }
  return r.phase === "free" || r.blockerId === null || !!lastBlock(s, d.id, t);
}

// The blocker rusher `d` came free of, or null.
export function beatenOf(s, d, t = s.t) {
  const b = lastBlock(s, d.id, t);
  return b && b.on === d.id ? b.by : (d.rush && d.rush.blockerId) || null;
}

// Whether rusher `d`, just out of a block on `a`, beat him.
export function beat(s, a, d, outcome) {
  // A man gone to block for a screen has let his rusher by.
  if (a && a.screenBlock && a.screenBlock.released) return false;
  if (outcome === "shed") return true;
  const r = d && d.rush;
  if (!r || s.phase !== "live" || d.down > 0 || heldAt(s, d) || r.phase === "dropped") return false;
  const at = wonAt(s, d);
  if (at >= 0 && s.t - at < 2.5) return true;
  if (s.blocks) {
    // No record of his blocks: the time he came free and the man still
    // assigned to him say so.
    const w = r.shedAt;
    return !!a && !!a.block && a.block.rusherId === d.id && (!r.blockerId || r.blockerId === a.id) && r.phase !== "engaged" && !lastBlock(s, d.id) &&
      Number.isFinite(w) && w <= s.t + 1e-6 && s.t - w < 2.5 && (isDropback(s) || r.engagedT >= r.winT);
  }
  return r.phase === "free" && (r.blockerId === a.id || (a.block && a.block.rusherId === d.id)) && (a.down > 0 || r.engagedT >= r.winT);
}

// Who beat blocker `a` in the `most` seconds before `t`, or null: the
// record of his blocks says, and without one the rusher he is still
// assigned to. `at` is filled with when.
export function beatenBy(s, a, most = 2.5, t = s.t, at = null) {
  if (!s || !a || !s.byId || (a.block && a.block.engaged && !s.tape)) return null;
  if (a.screenBlock && a.screenBlock.released && releasedAt(s, a, t)) return null;
  let d = null, when = -1;
  const b = s.blocks ? lastBlock(s, a.id, t) : null;
  if (b && b.by === a.id && t - b.t1 < most && protects(s, b) && !blockAt(s, a.id, t)) {
    d = s.byId[b.on] || null;
    when = d ? wonAt(s, d, t) : -1;
    if (when >= 0 && Math.abs(when - b.t1) > 0.1) when = -1;
  }
  if (when < 0 && a.block && a.block.rusherId) {
    d = s.byId[a.block.rusherId] || null;
    const r = d && d.rush;
    // A record that says otherwise stands.
    const said = !!r && !!s.blocks && !!lastBlock(s, d.id, t);
    if (r && !said && !heldAt(s, d, t) && (s.tape || (r.phase !== "dropped" && r.phase !== "engaged")) && (!r.blockerId || r.blockerId === a.id)) {
      const w = Number.isFinite(r.shedAt) && r.shedAt <= t + 1e-6 ? r.shedAt : -1;
      const ti = s.throwInfo;
      if (w >= 0 && !(ti && Number.isFinite(ti.t) && w > ti.t + 1e-6) && !atTackle(s, w) && (isDropback(s) || r.engagedT >= r.winT)) when = w;
    }
  }
  if (when < 0 || t - when >= most) return null;
  if (at) at.t = when;
  return d;
}

// The way a rusher comes: "speed", "power", "inside" or "swim".
export function moveOf(d) {
  const r = d && d.rush, mv = r && r.move;
  if (mv === "speed" || mv === "power" || mv === "inside" || mv === "swim") return mv;
  return "";
}

// Whether he rushes from the edge.
export function isEdge(d, s) {
  const r = d.rush;
  if (r && r.edge !== undefined) return !!r.edge;
  if (d.pos === "EDGE") return true;
  if (d.pos === "DL") return false;
  return Math.abs(d.x - (s.ballX ?? 26.65)) > 4;
}

// Which of a blocker's sides is outside, +1 for his left as he faces downfield.
export function outOf(p, s) {
  if (p.label === "LT" || p.label === "LG") return 1;
  if (p.label === "RT" || p.label === "RG") return -1;
  const dx = p.x - (s.ballX ?? 26.65);
  return Math.abs(dx) < 0.4 ? 0 : dx < 0 ? 1 : -1;
}

// How a blocker sets: "tackle", "guard" or "back".
export function setOf(p, s) {
  if (p.pos === "TE") return "tackle";
  if (p.pos !== "OL") return "back";
  const l = p.label;
  if (l === "LT" || l === "RT") return "tackle";
  if (l === "LG" || l === "RG" || l === "C") return "guard";
  // Between a guard and a tackle, at either width of the splits.
  return Math.abs(p.x - (s.ballX ?? 26.65)) > 2.3 ? "tackle" : "guard";
}
