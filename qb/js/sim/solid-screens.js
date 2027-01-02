// Pair rules for called and option screens. See solid-rules.js.
//
// A screen blocker and the man he holds (b.screenBlock.engaged, while
// d.blockedUntil lasts) keep a block's distance. A blocker closing on the
// man he is after, and the pairs a late option throw plans, come together
// without steering round each other, so blocks and the contact the screen
// rules judge still happen.

import { clamp } from "./geom.js";
import { hypot } from "./math.js";
import { gapOf } from "./solid-read.js";

export const SCREENS_RULES = {
  on: true,
  hold: 0.6, // yards a screen blocker and his man keep at least
  close: 0.55, // and while he closes on him
  closeFrom: 4, // yards from which closing counts
  manGive: 0.15, // share of a correction the screen man takes from a teammate
  heldGive: 0.8, // share a held defender takes from the carrier

  // Giving way ahead of time.
  steer: true,
  ahead: 0.7, // seconds looked ahead
  room: 0.3, // yards beyond touching that they pass at
  most: 3.2, // yd/s sideways at most
  rate: 9, // yd/s per second
  chase: 0.6, // share of that a pursuer gives
  chaseRoom: 0.05, // yards beyond touching that a pursuer passes at
  chaseAhead: 0.45,
  chaseFrom: 3, // yards from the carrier within which a pursuer goes straight in
  split: 2.4, // yd/s a beaten blocker and his man part sideways at
  idle: 2.5, // yd/s a lineman left in protection follows the play at
  idleRate: 4,
};

const R = SCREENS_RULES;

const holds = (state, b, d) => !!b.screenBlock && b.screenBlock.engaged === d.id && d.blockedUntil > state.t;
const tied = (state, p) => (p.side === "O" ? !!p.screenBlock && !!p.screenBlock.engaged : p.blockedUntil > state.t);

// The planned late pairs of an option throw, if any.
function latePairs(state) {
  const sc = state.screen;
  if (!sc.men) return null;
  const plan = state.phase === "air" ? sc.late : state.phase === "live" && state.throwQueue ? state.throwQueue.late : null;
  return plan ? plan.blocks : null;
}

// Whether `b` is going for `d`.
function goingFor(state, b, d) {
  const sb = b.screenBlock;
  if (!sb || sb.engaged || !sb.released) return false;
  if (state.screen.kind) return sb.after === d.id;
  // On an option the engine keeps no note of whom he is after.
  return d.pos !== "DL" && d.pos !== "EDGE" && !(d.blockedUntil > state.t);
}

// Once a step, before any pair is looked at.
export function screensStep(state, dt, how) {
  const sc = state.screen;
  if (!R.on || !R.steer || !sc || !sc.space || how !== "play" || state.qbRunner || state.scramble) return;
  const post = state.phase === "yac";
  const man = post ? state.byId[state.carrier] : state.byId[sc.targetId];
  if (!man || man.side !== "O") return;
  // (A late screen's blockers run into defenders as the foul expects.)
  if (!post && sc.rules && sc.rules.turned) return;
  const O = state.offense;
  for (let i = 0; i < O.length; i++) {
    const b = O[i];
    if (b === man || b.down > 0 || b === state.qb) continue;
    const sb = b.screenBlock;
    if (sb) {
      if (!sb.released || sb.engaged || (b.pos !== "OL" && state.t < 0.3)) continue;
      giveWay(state, b, man, sb.after || null, 1, dt);
      const m = sb.missed && sb.missedAt > state.t - 0.6 ? sb.missed : sb.last && sb.offAt > state.t - 0.6 ? sb.last : null;
      if (m) splitBy(state, b, state.byId[m], dt);
    } else if (post && b.pos === "OL") {
      // Left in protection, he pulls up and follows in his own lane.
      const r = b.block && b.block.rusherId ? state.byId[b.block.rusherId] : null;
      if (r && r.rush && r.rush.phase === "engaged" && state.t < state.ball.releaseT + 0.7) continue;
      const wx = clamp((man.x - b.x) * 0.15, -1.2, 1.2);
      const wy = R.idle;
      const ex = wx - b.vx;
      const ey = wy - b.vy;
      const e = hypot(ex, ey);
      const lim = R.idleRate * dt;
      const k = e > lim ? lim / e : 1;
      b.vx += ex * k;
      b.vy += ey * k;
      giveWay(state, b, man, null, 1, dt);
    } else if (post) giveWay(state, b, man, null, 1, dt);
  }
  if (!post) return;
  const D = state.defense;
  for (let i = 0; i < D.length; i++) {
    const d = D[i];
    if (d.down > 0 || d.blockedUntil > state.t) continue;
    const g = hypot(d.x - man.x, d.y - man.y);
    if (g < R.chaseFrom || g > 16) continue;
    giveWay(state, d, man, man.id, R.chase, dt, true);
  }
}

// Bends `p`'s run round whoever he is about to meet, `skip` aside.
function giveWay(state, p, man, skip, share, dt, chasing = false) {
  const ahead = chasing ? R.chaseAhead : R.ahead;
  const v = hypot(p.vx, p.vy);
  let px = 0;
  let py = 0;
  let hit = null;
  let hitWay = 0;
  let worst = 0;
  const O = state.offense;
  const D = state.defense;
  const n = O.length + D.length;
  for (let i = 0; i < n; i++) {
    const q = i < O.length ? O[i] : D[i - O.length];
    if (q === p) continue;
    const dx = q.x - p.x;
    if (dx > 5 || dx < -5) continue;
    const dy = q.y - p.y;
    if (dy > 5 || dy < -5) continue;
    if (q.id === skip) continue;
    if (p.screenBlock && q.id === p.screenBlock.missed && p.screenBlock.missedAt > state.t - 0.6) continue;
    // A pursuer leaves a blocker coming for him to make his block.
    if (chasing && q.screenBlock && q.screenBlock.after === p.id) continue;
    const want = gapOf(p, q) + (chasing ? R.chaseRoom : R.room) + (q === man ? 0.25 : 0);
    const rx = q.vx - p.vx;
    const ry = q.vy - p.vy;
    const r2 = rx * rx + ry * ry;
    const tc = r2 > 0.05 ? clamp(-(dx * rx + dy * ry) / r2, 0, ahead) : 0;
    const cx = dx + rx * tc;
    const cy = dy + ry * tc;
    const miss = hypot(cx, cy);
    if (miss >= want) continue;
    // Sideways to his own run, or straight off when he stands.
    let nx;
    let ny;
    let way = 0;
    if (v > 1) {
      const ux = p.vx / v;
      const uy = p.vy / v;
      const along = dx * ux + dy * uy;
      if (along < -0.4) continue;
      const off = cx * -uy + cy * ux;
      if (p.giveOf === q.id && p.giveAt > state.t - 0.3) way = p.giveWay;
      else {
        const now = dx * -uy + dy * ux;
        const s = Math.abs(off) > 0.1 ? off : now;
        way = Math.abs(s) > 0.05 ? (s > 0 ? -1 : 1) : i % 2 ? 1 : -1;
      }
      nx = -uy * way;
      ny = ux * way;
      const need = Math.min(R.most, (want + way * off) / Math.max(tc, 0.3));
      const w = (1 - tc / (ahead * 1.3)) * (q === man ? 1.5 : 1);
      // Two free men share it.
      const part = q === man || q === state.qb || tied(state, q) || q.down > 0 || (state.phase !== "yac" && !q.screenBlock) ? 1 : 0.6;
      px += nx * need * w * part;
      py += ny * need * w * part;
      // Running up the back of someone slower, he eases off.
      if (!chasing && along > 0 && Math.abs(off) < want * 0.7) {
        const gain = -(rx * ux + ry * uy);
        if (gain > 0 && q.vx * ux + q.vy * uy > 0.5) {
          const slow = Math.min(gain, need * 0.6) * w;
          px -= ux * slow;
          py -= uy * slow;
        }
      }
      if (need * w > worst) {
        worst = need * w;
        hit = q;
        hitWay = way;
      }
    } else {
      const g = hypot(dx, dy);
      if (g >= want || g < 1e-3) continue;
      const need = Math.min(R.most, (want - g) * 5);
      px -= (dx / g) * need;
      py -= (dy / g) * need;
    }
  }
  if (hit) {
    p.giveOf = hit.id;
    p.giveWay = hitWay;
    p.giveAt = state.t;
  }
  const l = hypot(px, py);
  if (l < 1e-4) return;
  const k = Math.min(R.rate * dt, l) * share / l;
  p.vx += px * k;
  p.vy += py * k;
  if (chasing && v > 1) {
    // He bends round without pulling up.
    const now = hypot(p.vx, p.vy) || 1;
    p.vx *= v / now;
    p.vy *= v / now;
  }
}

// A beaten blocker and the man who got by him each take a shoulder.
function splitBy(state, b, d, dt) {
  if (!d || d.down > 0 || d.blockedUntil > state.t) return;
  const dx = b.x - d.x;
  const dy = b.y - d.y;
  const g = hypot(dx, dy);
  if (g > 2.2) return;
  const v = hypot(d.vx, d.vy);
  const ux = v > 0.8 ? d.vx / v : -dx / (g || 1);
  const uy = v > 0.8 ? d.vy / v : -dy / (g || 1);
  if (dx * ux + dy * uy < -0.5) return;
  const off = dx * -uy + dy * ux;
  const want = gapOf(b, d) + 0.2;
  const sb = b.screenBlock;
  if (sb.splitOf !== d.id || !(sb.splitAt > state.t - 0.3)) {
    sb.splitOf = d.id;
    sb.splitWay = off >= 0 ? 1 : -1;
  }
  sb.splitAt = state.t;
  const way = sb.splitWay;
  const need = clamp((want - way * off) * 4, 0, R.split) - way * ((b.vx - d.vx) * -uy + (b.vy - d.vy) * ux);
  if (need <= 0) return;
  const k = Math.min(R.rate * dt, need) * way;
  b.vx += -uy * k;
  b.vy += ux * k;
  d.vx -= -uy * k * 0.5;
  d.vy -= ux * k * 0.5;
}

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function screensRule(state, a, b, how, out) {
  const sc = state.screen;
  if (!R.on || !sc || how === "fit" || how === "carry") return false;
  if (a.side === b.side) {
    if (a.side !== "O" || how !== "play") return false;
    const id = state.phase === "yac" ? state.carrier : sc.targetId;
    if (a.id !== id && b.id !== id) return false;
    const o = a.id === id ? b : a;
    if (o === state.qb || !o.screenBlock) return false;
    // A blocker gets out of the screen man's way.
    out.give = o === b ? R.manGive : 1 - R.manGive;
    return true;
  }
  const o = a.side === "O" ? a : b;
  const d = o === a ? b : a;
  if (holds(state, o, d)) {
    out.gap = Math.min(out.gap, R.hold);
    out.avoid = false;
    out.kind = "";
    return true;
  }
  const late = sc.men ? latePairs(state) : null;
  if (late) {
    for (const c of late) {
      if (c.by === o.id && c.on === d.id) {
        out.gap = Math.min(out.gap, R.close);
        out.avoid = false;
        out.kind = "";
        return true;
      }
    }
  }
  if (how !== "play") return false;
  const g = hypot(o.x - d.x, o.y - d.y);
  if (g < R.closeFrom && goingFor(state, o, d)) {
    out.gap = Math.min(out.gap, R.close);
    out.avoid = false;
    out.kind = "";
    return true;
  }
  if (d.blockedUntil > state.t && state.phase === "yac") {
    // A block made in passing by someone escorting the ball.
    if (!d.heldBy && !o.screenBlock && o.id !== state.carrier && o !== state.qb && g < 1.5) {
      out.gap = Math.min(out.gap, R.hold);
      out.avoid = false;
      out.kind = "";
      return true;
    }
    if (o.id === state.carrier) {
      out.give = o === a ? 1 - R.heldGive : R.heldGive;
      return true;
    }
  }
  // A receiver working downfield on a late screen runs into defenders.
  if (sc.rules && sc.rules.turned && state.phase !== "yac" && o.screenBlock && o.pos !== "OL" && !d.rush) {
    out.avoid = false;
    return true;
  }
  return false;
}
