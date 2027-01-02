// What First Person's broadcast replay asks of a shot beyond the
// director's own scoring: a clear view as the shot opens, the two men at
// a catch seen side by side, and a lens that stays calm.
import { clamp, lerp, smooth, wrap, tanHalf, basis, project } from "./geom.js";

const APART = 0.62; // yards the picture keeps two bodies apart

// Everyone at tape second t, read once per tape.
const seen = new WeakMap();
export function everyoneAt(tape, t) {
  let m = seen.get(tape);
  if (!m) seen.set(tape, (m = new Map()));
  const k = Math.round(t * 60);
  let all = m.get(k);
  if (!all) m.set(k, (all = tape.everyone(k / 60)));
  return all;
}

// The men about `id` at each of `times` ([t, weight]), parted from him as
// the picture parts two bodies on one spot. Each sample is
// { t, w, p, near: [{ dx, dy, down }] }.
export function company(tape, id, times, reach = 5) {
  const me = tape.idx.get(id);
  // Two men on nearly one spot keep the side they came together from.
  const came = new Map();
  const sideOf = (j, t) => {
    if (came.has(j)) return came.get(j);
    let dir = null;
    for (let k = 1; k <= 8 && !dir; k++) {
      const all = everyoneAt(tape, Math.max(tape.t0, t - k * 0.15)), dx = all[j].x - all[me].x, dy = all[j].y - all[me].y, d = Math.hypot(dx, dy);
      if (d > 0.25) dir = [dx / d, dy / d];
    }
    came.set(j, dir);
    return dir;
  };
  return times.map(([t, w]) => {
    const all = everyoneAt(tape, t), p = all[me], near = [];
    for (let j = 0; j < all.length; j++) {
      if (j === me) continue;
      const q = all[j];
      let dx = q.x - p.x, dy = q.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d > reach) continue;
      if (d < APART && !(q.down > 0)) {
        // On exactly one spot they part across the field, the later man to +x.
        let ux = d > 1e-3 ? dx / d : j > me ? 1 : -1, uy = d > 1e-3 ? dy / d : 0;
        const was = d < 0.25 ? sideOf(j, t) : null;
        if (was) { ux = was[0]; uy = was[1]; }
        dx = ux * APART; dy = uy * APART;
      }
      near.push({ dx, dy, down: q.down > 0 });
    }
    return { t, w, p, near };
  });
}

// How far the men about him overlap him on screen, seen from an eye at
// (ex, ey, ez): 0 side by side, 1 one behind the other. A man in front
// counts in full, one behind for less.
export function overlap(C, ex, ey, ez, behind = 0.75) {
  let sum = 0, ws = 0;
  for (const { w, p, near } of C) {
    const vx = p.x - ex, vy = p.y - ey, len = Math.hypot(vx, vy) || 1, ux = vx / len, uy = vy / len;
    let most = 0;
    for (const q of near) {
      const along = q.dx * ux + q.dy * uy, off = Math.abs(q.dx * uy - q.dy * ux) * (len / Math.max(1, len + along));
      if (off > 0.8) continue;
      // Seen from above, a man some way behind stands clear over his head.
      const rise = (Math.abs(along) * Math.max(0, ez - 1)) / len;
      const c = (1 - smooth((off - 0.15) / 0.5)) * (1 - smooth((rise - 0.5) / 1.0)) * (along < 0 ? 1 : behind) * (q.down ? 0.4 : 1);
      if (c > most) most = c;
    }
    sum += w * most; ws += w;
  }
  return ws ? sum / ws : 0;
}

// How buried a man at p looks from the eye: bodies across him, wider than
// the director counts them, and bodies crowding him on screen.
export function buried(all, p, ex, ey, ez, skip = null) {
  const vx = p.x - ex, vy = p.y - ey, len = Math.hypot(vx, vy) || 1, ux = vx / len, uy = vy / len;
  let hid = 0, crowd = 0;
  for (let i = 0; i < all.length; i++) {
    const q = all[i];
    if (q === p || q.id === p.id) continue;
    const qx = q.x - ex, qy = q.y - ey, along = qx * ux + qy * uy;
    if (along < 0.5 || along > len + 3) continue;
    const k = len / along, off = Math.abs(qx * uy - qy * ux) * k;
    if (off > 2.2) continue;
    const top = ez + ((q.down > 0 ? 0.6 : 2.0) - ez) * k, foot = ez - ez * k;
    const tall = clamp((Math.min(2, top) - Math.max(0, foot)) / 2, 0, 1);
    if (tall <= 0) continue;
    const soft = q.id === skip ? 0.5 : 1;
    if (along < len - 0.15) hid = Math.max(hid, (1 - smooth((off - 0.25) / 0.6)) * tall * soft);
    crowd += (1 - smooth((off - 0.5) / 1.6)) * tall * soft * (along < len ? 1 : 0.4);
  }
  return hid + 0.12 * Math.min(3, crowd);
}

// Of the angles about a man from a0 to a1, the one that sees him clearest.
export function clearest(C, a0, a1, d, z, like = (a0 + a1) / 2, pull = 0.25, steps = 9) {
  const p = C[C.length >> 1].p;
  let best = like, least = Infinity;
  for (let i = 0; i < steps; i++) {
    const a = lerp(a0, a1, i / (steps - 1));
    const c = overlap(C, p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, z) + pull * Math.abs(a - like);
    if (c < least - 1e-9) { least = c; best = a; }
  }
  return best;
}

// Yards within which a man crowds a low lens.
export const CROWD = 2.6;

// What a shot played at full speed asks beyond the director's own scoring:
// nobody walking through the lens, no whipping pan, a steady lens, a clear
// opening, and the ball in the picture on its way in.
export function lean(shot, beat, tape) {
  const e = {}, b = {}, q = {};
  const aspect = beat.aspect || 16 / 9, wide = beat.type === "wide";
  let cost = 0, near = 0, whip = 0, rush = 0, was = null, wasP = 0, lo = Infinity, hi = 0;
  const dur = Math.max(0.1, Math.min(shot.dur, beat.t1 - beat.t0));
  const M = clamp(Math.ceil(dur * 6), 6, 30), du = dur / M;
  for (let m = 0; m <= M; m++) {
    const u = m * du;
    shot.poseAt(u, e);
    const yaw = Math.atan2(e.ly - e.y, e.lx - e.x), pit = Math.atan2(e.lz - e.z, Math.hypot(e.lx - e.x, e.ly - e.y));
    const tv = tanHalf(e.fov);
    if (was !== null) {
      const r = Math.abs(wrap(yaw - was)) / du;
      whip = Math.max(whip, r);
      rush = Math.max(rush, Math.hypot(r * Math.cos(pit), (pit - wasP) / du) / tv);
    }
    was = yaw; wasP = pit;
    lo = Math.min(lo, tv); hi = Math.max(hi, tv);
    if (e.z > 4.5 || m % 2) continue;
    basis(e, 16 / 9, b);
    const t = shot.t0 + u, all = everyoneAt(tape, t), p = all[tape.idx.get(beat.subject)], far = Math.hypot(p.x - e.x, p.y - e.y);
    for (const o of all) {
      if (o === p) continue;
      const d = Math.hypot(o.x - e.x, o.y - e.y);
      if (d < CROWD) near = 1;
      else if (d < Math.min(7, far * 0.4) || d < far * 0.6) {
        project(b, o.x, o.y, 1.23, q);
        if (q.d > 0 && q.u > -0.1 && q.u < 1.1 && q.v > -0.2 && q.v < 1.3) near = Math.max(near, d < Math.min(7, far * 0.4) ? 0.5 : 0.3);
      }
    }
  }
  cost += near * 1.6;
  cost += Math.max(0, whip - 0.9) * 1.5;
  if (beat.calm) return -cost;
  // A long lens swung fast smears the picture.
  if (beat.carry) cost += Math.min(0.5, Math.max(0, rush - 3.5) * 0.2);
  const tall = Math.max(1, 1.6 / aspect);
  cost += Math.max(0, Math.log(hi / (tanHalf(wide ? 45 : 40) * tall))) * 3;
  cost += Math.max(0, Math.log(hi / lo) - 0.4) * (wide ? 1 : 1.5);
  const me = tape.idx.get(beat.subject);
  const open = clamp((shot.held ?? beat.seenFrom ?? 0) - shot.t0, 0, dur);
  if (!wide) {
    // A shot that opens on a hidden man is hard to pick up.
    let hid = 0;
    const n = 4;
    for (let m = 0; m < n; m++) {
      const u = Math.min(dur, open + 0.03 + m * 0.17), all = everyoneAt(tape, shot.t0 + u);
      shot.poseAt(u, e);
      hid += buried(all, all[me], e.x, e.y, e.z, beat.type === "catch" ? beat.other : null) / n;
    }
    cost += hid * (beat.type === "run" ? 3 : 2);
  }
  let apart = 0;
  if (beat.company) {
    shot.poseAt(clamp(beat.key - shot.t0, 0, dur), e);
    const lap = overlap(beat.company, e.x, e.y, e.z);
    apart = Math.min(0.6, lap * 0.9); cost += lap * 0.9;
    if (shot.j) cost += Math.min(0.5, Math.max(0, shot.j.covered - 0.1) * 1.5);
  }
  if (beat.carry) {
    const C = beat.carry;
    // The sooner the man is in the picture with the ball the better.
    const start = Math.max(beat.t0, C.air), span = Math.max(0.2, Math.min(beat.t1, C.key) - start);
    cost += clamp(((shot.held ?? start) - start) / span, 0, 1) * (C.miss ?? 0.8);
    // And the larger he is when it arrives.
    if (C.size) {
      const u = clamp(C.key - shot.t0, 0, dur), p = tape.P(beat.subject, shot.t0 + u);
      shot.poseAt(u, e);
      const s = 1 / (Math.hypot(p.x - e.x, p.y - e.y, e.z - 1) * tanHalf(e.fov));
      cost += Math.min(1, Math.max(0, Math.log(C.size / Math.max(0.02, s))) * 2);
    }
    // A ball lost against the stands or the sky is hard to follow.
    if (C.sky) {
      let sky = 0;
      for (let m = 0; m < 4; m++) {
        const t = lerp(start, Math.min(beat.t1, C.key), (m + 0.5) / 4), B = tape.B(t);
        shot.poseAt(clamp(t - shot.t0, 0, dur), e);
        const down = Math.atan2(e.z - B.z, Math.hypot(B.x - e.x, B.y - e.y));
        sky += (1 - smooth((down - 0.02) / 0.16)) / 4;
      }
      cost += sky * C.sky;
    }
  }
  // A catch shot that must whip across the field to follow the ball gives
  // way to a calmer one. Kept small enough to seldom cross the line.
  // One judged on its view of the catch starts paying sooner.
  const hurry = beat.sight ? Math.max(0, rush - 3.4) * 0.8 : 0;
  const swept = beat.carry && beat.type === "catch" ? Math.min(2, Math.max(hurry, Math.max(0, rush - 5) * 1.5)) : 0;
  // Large costs are pressed together so they seldom send a cut across the
  // line. Part of an overlap at the catch stands outside that.
  const seen = beat.sight ? beat.sight(shot, beat) : 0;
  return seen - (apart + swept + (cost < 1 ? cost : 1 + (cost - 1) * 0.45));
}
