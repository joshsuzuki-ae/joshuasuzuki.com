// Who blocks whom on a run. Nothing here writes to simulation state.
import { hypot2 } from "../../../../js/gameday/hypot.js";
import { LINERS, FRONT, blocksOf, under, recorded, runRecord, detailed, tracked, recordOf, calledRun, tackling, firstOn, carrierOf, tackleAt, meshTime, fitOf, lateOf, carried, thrownOn } from "./read.js";

// Whether blockers may be paired here: on a handed-off run, before the
// handoff of a called one, and wherever the simulation records run blocks.
export function runPlay(s) {
  if (!s || !s.byId) return false;
  if (thrownOn(s)) return true;
  if (s.phase === "yac") return (!!s.run && !!s.byId[s.carrier]) || recorded(s);
  if (s.phase !== "live" && s.phase !== "air") return false;
  return (s.phase === "live" && calledRun(s)) || recorded(s);
}

const gap = (p, q) => hypot2(p.x - q.x, p.y - q.y);
const slip = (p, q) => hypot2((p.vx || 0) - (q.vx || 0), (p.vy || 0) - (q.vy || 0));
// How far apart they will be a moment from now.
const soon = (p, q, h) => hypot2(q.x - p.x + ((q.vx || 0) - (p.vx || 0)) * h, q.y - p.y + ((q.vy || 0) - (p.vy || 0)) * h);
// Whether one is going through the other or round behind him.
const crosses = (p, q) => q.y + ((q.vy || 0) - (p.vy || 0)) * 0.3 < p.y - 0.8 || (slip(p, q) > 2.5 && soon(p, q, 0.2) < 0.45);
// Whether one is walking through the other, or has come round level
// with him, once the ball is out. Held on, the two would have to swing
// far off their spots.
function beaten(p, q) {
  const back = q.y - p.y, g = gap(p, q), closing = (p.vy || 0) - (q.vy || 0);
  if (back < 0.1 || g < 0.5) return true;
  return closing > 0.4 && (back - closing * 0.35 < 0 || soon(p, q, 0.3) < 0.4);
}
// Whether the rush holds this pair itself.
const rushed = (a, b) => !!(a.block && a.block.rusherId === b.id) || !!(b.rush && b.rush.blockerId === a.id);

// Pairs of the rush's that came apart after the handoff, by snap.
const parted = new WeakMap();

// Who blocks whom. `held` lists the pairs already made, which are kept a
// little longer. `skip` rules a man out.
// Pairs of a snap whose records are the whole truth. Each is taken up as
// its record begins and let go when it ends. Of two men on one defender
// the first holds him, and the second takes over when the first leaves.
function trackedBlocks(s, locked, held, skip) {
  const t = s.t || 0, L = blocksOf(s), out = [], used = new Set(), late = lateOf(fitOf(s));
  const holds = (a, b) => recordOf(s, a.id, b.id, t) || carried(s, a.id, b.id, late, t);
  // A pair begun in protection before the plan is taken up anew as a run block.
  const turns = (a, b) => late > 0 && t - late < 0.5 && !calledRun(s) && !a.screenBlock && !!recordOf(s, a.id, b.id, t);
  const ok = (a, b) => !!a && !!b && a.id !== s.carrier && a !== s.qb && b.side !== "O" && !used.has(a.id) && !used.has(b.id) && !(a.down > 0) && !(b.down > 0) && !tackling(s, b.id, t);
  // Whatever the rush marked that the records don't bear out is dropped.
  for (let i = locked.length - 1; i >= 0; i--) {
    const { a, b } = locked[i];
    if (a.screenBlock) continue;
    let other = false;
    for (const h of held) if (h.b === b && h.a !== a && recordOf(s, h.a.id, b.id, t)) other = true;
    if (other || !holds(a, b) || !ok(a, b) || gap(a, b) > 2.2) locked.splice(i, 1);
    else if (turns(a, b)) locked[i].turn = true;
  }
  for (const { a, b } of locked) { used.add(a.id); used.add(b.id); }
  const take = (a, b) => { used.add(a.id); used.add(b.id); out.push(turns(a, b) ? { a, b, run: true, turn: true } : { a, b, run: true }); };
  for (const { a, b } of held) if (ok(a, b) && holds(a, b) && gap(a, b) < 2.2) take(a, b);
  for (let i = 0; i < L.length; i++) {
    const r = L[i];
    if (!r || !under(r, t) || !runRecord(s, r) || used.has(r.by) || used.has(r.on)) continue;
    const a = s.byId[r.by], b = s.byId[r.on];
    if (!ok(a, b) || a.screenBlock || (r.kind === "screen" && s.screen)) continue;
    // One recorded from afar is met when he gets there.
    if (gap(a, b) > (r.kind === "run" ? 1.6 : 1.7)) continue;
    // Handed over at once from his partner; anyone else waits his turn.
    if (skip(a.id) || (skip(b.id) && !handed(s, r, t))) continue;
    take(a, b);
  }
  return out;
}
// Whether record `r` carries on a block his partner has just left.
function handed(s, r, t) {
  if (r.kind === "double") return false;
  const L = blocksOf(s);
  for (let i = L.length - 1; i >= 0; i--) {
    const q = L[i];
    if (q && q !== r && q.by === r.by && q.on === r.on && q.t1 != null && Math.abs(q.t1 - r.t0) < 0.05 && q.t0 < r.t0) return t - r.t0 < 0.6;
  }
  return false;
}
export function findRunBlocks(s, locked, held, skip = () => false) {
  if (!runPlay(s)) return [];
  if (tracked(s)) return trackedBlocks(s, locked, held, skip);
  const c = s.phase === "yac" ? s.byId[s.carrier] || null : null, used = new Set(), out = [], t = s.t || 0;
  const down = !!tackleAt(s, t);
  // A defender bearing down on the ball is no blocker's man.
  const bearing = (d, r) => {
    if (tackling(s, d.id, t)) return true;
    if (!c) return false;
    const g = gap(d, c);
    return g < r || soon(d, c, 0.3) < r * 0.8 || (g < r + 1.2 && ((c.x - d.x) * ((d.vx || 0) - (c.vx || 0)) + (c.y - d.y) * ((d.vy || 0) - (c.vy || 0))) / g > 3);
  };
  // After the handoff the rush's marks stay on men who have come apart.
  // Such pairs are taken out of `locked`, which the caller made for this,
  // and stay out for the rest of the snap.
  let gone = null;
  if (c && s.run) {
    let M = parted.get(s.offense);
    if (!M || t < M.t - 0.05) parted.set(s.offense, (M = { t, ids: new Set() }));
    M.t = t;
    const old = t - meshTime(s) > 2;
    for (let i = locked.length - 1; i >= 0; i--) {
      const { a, b } = locked[i];
      if (a.screenBlock) continue;
      const key = a.id + "|" + b.id;
      if (M.ids.has(key) || old || bearing(b, 1.3) || slip(a, b) > 7 || soon(a, b, 0.2) > 2.3 || beaten(a, b)) { M.ids.add(key); (gone ||= []).push(a.id); locked.splice(i, 1); }
    }
  }
  for (const { a, b } of locked) { used.add(a.id); used.add(b.id); }
  const ok = (a, b) => a !== c && a !== s.qb && b.side !== "O" && !used.has(a.id) && !(gone && gone.includes(a.id)) && !used.has(b.id) && !(a.down > 0) && !(b.down > 0);
  const take = (a, b) => { used.add(a.id); used.add(b.id); out.push({ a, b, run: true }); };

  // What the simulation records comes first.
  const kept = recorded(s), fine = kept && detailed(s);
  if (kept) {
    const L = blocksOf(s);
    // A plain record may outlast the block it names, so the two must
    // still stand as a pair. Finer kinds are trusted further.
    const fits = (r, a, b, age) => {
      const g = gap(a, b);
      // One recorded from the snap on is met when he gets there.
      if (r.kind !== "run") return age < 0 ? g < 1.5 || (g < 1.9 && t - r.t0 < 0.15) : g < 2.5;
      const back = b.y - a.y;
      // A block that has come apart once is seldom taken up again.
      if (age < 0) return !(c && (t - r.t0 > 0.6 || beaten(a, b))) && g < 1.5 && back > -0.1 && slip(a, b) < 3.5 && soon(a, b, 0.5) < 1.7 && b.y + ((b.vy || 0) - (a.vy || 0)) * 0.5 > a.y - 0.4;
      return g < (age < 0.5 ? 1.95 : 1.7) && back > -0.8 && soon(a, b, 0.2) < 2.1 && !crosses(a, b) && !(c && beaten(a, b));
    };
    for (const { a, b, age } of held) {
      const r = recordOf(s, a.id, b.id, t);
      if (r && ok(a, b) && fits(r, a, b, age) && !bearing(b, 1.4)) take(a, b);
    }
    for (let i = 0; i < L.length; i++) {
      const r = L[i];
      if (!r || !under(r, t) || !runRecord(s, r) || used.has(r.by) || used.has(r.on)) continue;
      const a = s.byId[r.by], b = s.byId[r.on];
      // Screen blocks are the screen's own to make, and the rush's the rush's.
      if (!a || !b || a.screenBlock || (r.kind === "screen" && s.screen) || !ok(a, b)) continue;
      if (!c && r.kind === "run" && rushed(a, b)) continue;
      if (skip(a.id) || skip(b.id) || !fits(r, a, b, -1) || bearing(b, 1.8)) continue;
      if (down && r.kind === "run" && t - r.t0 > 0.3) continue;
      const F = firstOn(s, r.on, t), f = F && F !== r ? s.byId[F.by] : null;
      if (f && ok(f, b) && !skip(f.id) && fits(F, f, b, -1)) continue;
      take(a, b);
    }
  }
  // Men the records speak for are left to them.
  const spoken = (a) => kept && (fine || !!recordOf(s, a.id, null, t));

  if (!c) {
    // Before the handoff the rush makes the pairs. Only a tight end or
    // fullback it has left out takes the man he runs into.
    if (s.phase !== "live" || !calledRun(s) || t < Math.min(0.5, meshTime(s) * 0.6)) return out;
    for (const { a, b } of held) if (ok(a, b) && !spoken(a) && gap(a, b) < 1.8 && b.y > a.y - 0.8 && !tackling(s, b.id, t)) take(a, b);
    const back = carrierOf(s);
    for (const a of s.offense) {
      if (!LINERS[a.pos] || a.pos === "OL" || a === back || (a.block && a.block.rusherId) || a.screenBlock || a.routeKey === "mesh" || used.has(a.id) || skip(a.id) || spoken(a)) continue;
      for (const b of s.defense) {
        if (used.has(b.id) || FRONT[b.pos] || b.id === s.conflictId || (b.rush && b.rush.blockerId) || b.y < a.y - 0.1 || gap(a, b) > 1.4 || skip(b.id)) continue;
        if (slip(a, b) < 3.5 && soon(a, b, 0.5) < 1.7 && ok(a, b) && !tackling(s, b.id, t)) { take(a, b); break; }
      }
    }
    return out;
  }
  if (!s.run) return out;

  for (const { a, b, age } of held) {
    if (!ok(a, b) || bearing(b, 1.5)) continue;
    const r = kept ? recordOf(s, a.id, null, t) : null;
    if (fine || (r && (r.on === b.id || r.kind !== "run" || (s.byId[r.on] && gap(a, s.byId[r.on]) < 2.2)))) continue;
    const wide = a.pos === "WR", young = age < 0.6, g = gap(a, b);
    if (wide ? g < 1.6 && b.y > a.y - 0.6 : g < (young ? 1.95 : 1.7) && b.y > a.y - 0.8 && soon(a, b, 0.2) < 2.1 && !crosses(a, b) && !beaten(a, b)) take(a, b);
  }
  if (down || fine) return out;
  // No new block is begun long after the exchange.
  if (t - meshTime(s) > 1.6) return out;
  const cands = [];
  for (const a of s.offense) {
    const wide = a.pos === "WR";
    if ((!LINERS[a.pos] && !wide) || a === c || a.screenBlock || used.has(a.id) || skip(a.id)) continue;
    const r = kept ? recordOf(s, a.id, null, t) : null;
    // A man whose own block has come apart may still pick up another.
    if (r && s.byId[r.on] && (r.kind !== "run" || gap(a, s.byId[r.on]) < 2.4)) continue;
    for (const b of s.defense) {
      if (used.has(b.id) || b.y < a.y - 0.3) continue;
      const g = gap(a, b);
      if (g > (wide ? 1.3 : 1.5) || skip(b.id)) continue;
      // Not while one runs past the other.
      if (slip(a, b) > 3.5 || soon(a, b, 0.45) > (wide ? 1.6 : 1.8) || crosses(a, b) || (!wide && beaten(a, b))) continue;
      if (ok(a, b) && !bearing(b, wide ? 4 : 2.2)) {
        // His own man first.
        const own = a.block && a.block.rusherId === b.id ? 0.4 : 0;
        cands.push({ a, b, g: g - own });
      }
    }
  }
  cands.sort((p, q) => p.g - q.g);
  for (const { a, b } of cands) if (ok(a, b)) take(a, b);
  return out;
}
