// Reads contact from simulation state. Nothing here writes to it.
// In every pair `a` is the blocker or the ball carrier and `b` is the
// defender or tackler.

import { hypot2 } from "../../../js/gameday/hypot.js";
import { asPlayed } from "../../../js/gameday/screen-picture.js";
export const buildOf = (p) => (p.pos === "QB" ? "quarterback" : p.pos === "OL" || p.pos === "DL" || p.pos === "EDGE" ? "lineman" : "receiver");

// Pairs locked in a block right now.
export function findBlocks(s) {
  const out = [], used = new Set();
  if (s.phase !== "live" && s.phase !== "air" && s.phase !== "yac") return out;
  const add = (a, b) => {
    // A defender knocked down is out of the block.
    if (!a || !b || used.has(a.id) || used.has(b.id) || b.down > 0) return;
    used.add(a.id); used.add(b.id);
    out.push({ a, b });
  };
  for (const b of s.defense) {
    const r = b.rush;
    if (r && r.phase === "engaged" && r.blockerId) {
      const a = s.byId[r.blockerId];
      // After the catch the simulation leaves these marks on men who have
      // parted (changed for the animation layer).
      if (a && a.block && a.block.engaged && !(s.phase === "yac" && hypot2(a.x - b.x, a.y - b.y) > 1.4)) add(a, b);
    }
  }
  for (const a of s.offense) if (a.screenBlock && a.screenBlock.engaged) add(a, s.byId[a.screenBlock.engaged]);
  return out;
}

// Whether a block that just ended was won by the rusher.
export function blockOutcome(s, a, b) {
  const r = b.rush;
  return s.phase === "live" && r && r.phase === "free" && r.blockerId === a.id && (a.down > 0 || r.engagedT >= r.winT) ? "shed" : "release";
}

// The tackle or sack that ended the play, if one did.
export function findTackle(s) {
  const r = asPlayed(s.result);
  if (s.phase !== "dead" || !r || r.oob || r.td) return null;
  if (!["sack", "complete", "scramble", "run"].includes(r.kind)) return null;
  const a = r.kind === "sack" || r.kind === "scramble" ? s.qb : s.byId[s.carrier];
  if (!a || a.y >= 100) return null;
  let b = r.by ? s.byId[r.by] : null;
  if (!b && r.kind !== "scramble") {
    let best = 1.6;
    for (const d of a.side === "O" ? s.defense : s.offense) {
      const g = hypot2(d.x - a.x, d.y - a.y);
      if (g < best) { best = g; b = d; }
    }
  }
  return b ? { a, b, kind: r.kind === "sack" ? "sack" : "tackle" } : null;
}

// Something that differs from snap to snap and holds for the length of one.
export const snapSeed = (s) => `${s.setup ? s.setup.seed : ""}|${s.los}|${s.togo}`;

// The man carrying the ball into contact, if anyone is.
export function carrierOf(s) {
  if (s.phase === "yac") { const c = s.byId[s.carrier]; return c && c.side === "O" ? c : null; }
  return s.phase === "live" && s.t > 0.6 && s.ball && s.ball.state === "held" ? s.qb : null;
}

// Whether a defender is coming for the carrier.
export const chasing = (s, d) => !(d.down > 0) && (running(s) || !!(d.rush && d.rush.phase === "free"));
// Whether the ball carrier is out in the open, where anyone may tackle him.
export const running = (s) => s.phase === "yac" || (s.phase === "live" && !!s.qbRunner);

// The world direction in which the game's own drawing sends a rusher
// round the man he has beaten: [x, y] across his way to the quarterback.
export function byWay(s, b) {
  const q = s.qb, a = b.rush && s.byId[b.rush.blockerId];
  if (!q || !a) return null;
  const d = hypot2(q.x - b.x, q.y - b.y) || 1, lx = -(q.y - b.y) / d, ly = (q.x - b.x) / d;
  let side = lx * (Math.sign(b.x - (s.ballX ?? 26.65)) || 1) > 0 ? 1 : -1;
  if (!b.rush.edge) {
    let near = 2.5, across = 0;
    for (const o of s.offense) { const far = hypot2(o.x - b.x, o.y - b.y); if (o !== a && o.block && far < near) { near = far; across = (o.x - b.x) * lx + (o.y - b.y) * ly; } }
    let h = 0; for (const ch of String(b.id + a.id)) h = (h * 31 + ch.charCodeAt(0)) | 0;
    side = across ? -Math.sign(across) : Math.abs(h) % 2 ? 1 : -1;
  }
  return [lx * side, ly * side];
}

const LINERS = { OL: 1, TE: 1, FB: 1 };
// Whether this is a handed-off run.
export const runPlay = (s) => !!s.run && s.phase === "yac" && !!s.byId[s.carrier];
// Who blocks whom on a run, where the simulation keeps no such record:
// each free lineman takes the nearest free defender ahead of him. `held`
// lists the pairs already made, which are kept a little longer. `skip`
// rules a man out.
export function findRunBlocks(s, locked, held, skip = () => false) {
  if (!runPlay(s)) return [];
  const c = s.byId[s.carrier], used = new Set(), out = [];
  for (const { a, b } of locked) { used.add(a.id); used.add(b.id); }
  const gap = (p, q) => hypot2(p.x - q.x, p.y - q.y);
  // A defender bearing down on the ball is no blocker's man.
  const bearing = (d, r) => { const g = gap(d, c); return g < r || (g < r + 1 && ((c.x - d.x) * ((d.vx || 0) - (c.vx || 0)) + (c.y - d.y) * ((d.vy || 0) - (c.vy || 0))) / g > 3); };
  const ok = (a, b) => a !== c && !used.has(a.id) && !used.has(b.id) && !(a.down > 0) && !(b.down > 0);
  const take = (a, b) => { used.add(a.id); used.add(b.id); out.push({ a, b, run: true }); };
  for (const { a, b, age } of held) if (ok(a, b) && gap(a, b) < (age < 0.4 ? 2.2 : 1.8) && b.y > a.y - 0.9 && !bearing(b, 1.5)) take(a, b);
  const cands = [];
  for (const a of s.offense) {
    if (!LINERS[a.pos] || a === c || used.has(a.id) || skip(a.id)) continue;
    for (const b of s.defense) {
      if (used.has(b.id) || b.y < a.y - 0.3) continue;
      const g = gap(a, b);
      if (g > 1.55 || skip(b.id)) continue;
      // Not while one runs past the other.
      if (hypot2((a.vx || 0) - (b.vx || 0), (a.vy || 0) - (b.vy || 0)) > 5.5) continue;
      if (ok(a, b) && !bearing(b, 2)) cands.push({ a, b, g });
    }
  }
  cands.sort((p, q) => p.g - q.g);
  for (const { a, b } of cands) if (ok(a, b)) take(a, b);
  return out;
}

// Seconds before an engaged rusher is due to win.
export function shedIn(s, b) {
  const r = b.rush;
  if (s.phase !== "live" || !r || r.phase !== "engaged" || !Number.isFinite(r.winT)) return Infinity;
  return (r.winT - r.engagedT) / (1 + (s.pocketCollapse || 0) * 0.8 + (s.qbDrift || 0) * 0.6 * (r.edge ? 1 : 0.2));
}

// Which of the blocker's sides is outside, +1 for his left.
export function outsideOf(s, a, b) {
  const side = (b.rush && b.rush.side) || (a.x < (s.ballX ?? 26.65) ? -1 : 1);
  // The blocker's left is the line to the rusher turned a quarter left.
  return -(b.y - a.y) * side > 0 ? 1 : -1;
}

// A spare blocker standing free beside an engaged rusher.
export const isSpare = (s, p) => p.side === "O" && !!p.block && !p.block.engaged && !(p.down > 0) && s.phase === "live" && !(p.screenBlock && p.screenBlock.released) && !p.block.rusherId;

// The stretch of the field (in y) that the ball must stay in to agree
// with the result.
export function boundsOf(s) {
  const r = asPlayed(s.result);
  if (!r || !Number.isFinite(s.los)) return null;
  const spot = s.los + (r.yards || 0), line = s.los + s.togo;
  let lo = spot > 0 ? 0 : -Infinity, hi = spot < 100 ? 100 : Infinity;
  if (lo === -Infinity) hi = Math.min(hi, 0);
  if (Number.isFinite(line) && line < 100) { if ((r.yards || 0) >= s.togo) lo = Math.max(lo, line); else hi = Math.min(hi, line); }
  return { lo, hi };
}

// How far an engaged rusher is winning his rep, 0..1: a quick win shows
// from the start, and any win shows as it comes due.
export function oddsOf(s, b) {
  const r = b.rush;
  if (!r || r.phase !== "engaged") return 0.5;
  if (!Number.isFinite(r.winT)) return 0.15;
  const base = Math.min(0.8, Math.max(0.15, 0.5 + (2.9 - r.winT) * 0.35)), due = shedIn(s, b);
  const near = Math.min(1, Math.max(0, 1 - (due - 0.4) / 1.6));
  return base + (1 - base) * near;
}
