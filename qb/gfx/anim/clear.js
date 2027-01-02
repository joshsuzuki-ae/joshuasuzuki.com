// After the whistle, steps men on their feet off those lying on the turf
// sooner and further than the game's own spacing does. Each such man keeps
// an offset from where the game has him, and walks it back slowly once he
// is clear.
import { clamp, damp } from "./locomotion/math.js";
import { ROOM as TRIM, noteSpots, walkRound, dropSpots } from "./solid-room.js";

const ROOM = 1; // yards from a body's line to a standing man's middle, as his feet stand wide
const FAR = 1.8; // furthest a man is moved
const PACE = 1.8; // yards a second he gives way
const BACK = 0.6; // and comes back once clear

export const createClear = () => ({ men: new Map(), bodies: [] });

const O = [0, 0], Q = [0, 0], W = [0, 0];
// Distance from (x, y) to the lines from a body's hips to its head, feet
// and hands; `o` gets the way out.
export function offBody(x, y, b, o = Q) {
  let best = Infinity;
  const { x: cx, y: cy, ends } = b;
  for (let i = 0; i < ends.length; i += 2) {
    const sx = ends[i] - cx, sy = ends[i + 1] - cy, l = sx * sx + sy * sy, t = l > 1e-6 ? clamp(((x - cx) * sx + (y - cy) * sy) / l, 0, 1) : 0;
    const dx = x - cx - sx * t, dy = y - cy - sy * t, d = Math.hypot(dx, dy);
    if (d < best) { best = d; o[0] = dx; o[1] = dy; }
  }
  return best;
}

// Moves the items of a loose post-whistle frame.
export function clearOut(C, list, { fallers, down, scale, dt, deadFor, holder, solid = false }) {
  if (!C.bodies.length && !C.men.size) return;
  const room = ROOM * scale;
  if (solid) noteSpots(list, C.men, (it) => it.pose.kind === "down" || down(it.p.id) || (fallers && fallers.has(it.p.id)));
  for (const it of list) {
    const id = it.p.id;
    let o = C.men.get(id);
    const busy = it.fixed || it.pose.kind === "down" || down(id) || C.bodies.some((b) => b.id === id) || (fallers && fallers.has(id)) || (holder && holder.id === id);
    let gx = 0, gy = 0;
    if (!busy && dt > 0) {
      const x = it.x + (o ? o.x : 0), y = it.y + (o ? o.y : 0);
      let px = 0, py = 0, deep = 0, cx = 0, cy = 0, n = 0, free = true;
      for (const b of C.bodies) {
        if (Math.abs(b.x - x) > 4 * scale || Math.abs(b.y - y) > 4 * scale) continue;
        const d = offBody(x, y, b, O);
        if (d < room * 1.5) free = false;
        if (d < 2.5 * scale) { cx += b.x; cy += b.y; n++; }
        if (d >= room) continue;
        deep = Math.max(deep, room - d);
        if (d > 1e-3) { px += (O[0] / d) * (room - d); py += (O[1] / d) * (room - d); }
      }
      if (deep > 0 && deep < 0.03 && !o) continue;
      if (deep > 0) {
        if (!o) C.men.set(id, (o = { x: 0, y: 0, vx: 0, vy: 0, wx: 0, wy: 0 }));
        // Lean away from the middle of the pile, and hold to the way out
        // first chosen so he does not dither between two bodies.
        cx = x - cx / n; cy = y - cy / n;
        const cl = Math.hypot(cx, cy) || 1;
        let ux = px + (cx / cl) * deep * 0.6 + o.wx * deep * 0.8, uy = py + (cy / cl) * deep * 0.6 + o.wy * deep * 0.8;
        const ul = Math.hypot(ux, uy) || 1;
        ux /= ul; uy /= ul;
        if (!(ux || uy)) ux = 1;
        o.wx = ux; o.wy = uy;
        const sp = Math.min(PACE * scale, deep * 6 + 0.5);
        gx = ux * sp; gy = uy * sp;
      } else if (o && free) {
        o.wx = o.wy = 0;
        const l = Math.hypot(o.x, o.y), sp = Math.min(BACK * scale, l * 2 + 0.05);
        if (l > 1e-4) { gx = (-o.x / l) * sp; gy = (-o.y / l) * sp; }
      }
    } else if (o && busy && dt > 0 && !down(id) && it.pose.kind !== "down") {
      const l = Math.hypot(o.x, o.y);
      if (l > 1e-4) { gx = (-o.x / l) * BACK; gy = (-o.y / l) * BACK; }
    }
    if (!o) continue;
    if (solid && (gx || gy)) [gx, gy] = walkRound(it, it.x + o.x, it.y + o.y, gx, gy, scale, W);
    if (dt > 0) {
      const k = damp(0.12, dt);
      o.vx += (gx - o.vx) * k; o.vy += (gy - o.vy) * k;
      o.x += o.vx * dt; o.y += o.vy * dt;
      const l = Math.hypot(o.x, o.y), far = (solid ? TRIM.far : FAR) * scale;
      if (l > far) { o.x *= far / l; o.y *= far / l; o.vx *= 1 - k; o.vy *= 1 - k; }
      if (!gx && !gy && l < 0.01) { C.men.delete(id); continue; }
    }
    it.x += o.x; it.y += o.y;
    // He steps the way over.
    const slow = Math.max(0, 1 - deadFor * 2.2), v = it.v || it.joltV || [(it.p.vx || 0) * slow, (it.p.vy || 0) * slow];
    it.v = [v[0] + o.vx, v[1] + o.vy];
  }
  if (solid) dropSpots();
}

// Notes a body coming down, for the next frame. Joints in world space.
export function noteBody(C, J, id) {
  const k = J.k;
  if (J.pelvis[2] / k > 0.8 && J.head[2] / k > 1.3) return;
  const e = [J.head[0] + (J.head[0] - J.pelvis[0]) * 0.25, J.head[1] + (J.head[1] - J.pelvis[1]) * 0.25];
  for (const l of J.legs) e.push(l.ankle[0], l.ankle[1]);
  for (const a of J.arms) e.push(a.hand[0], a.hand[1]);
  C.bodies.push({ id, x: J.pelvis[0], y: J.pelvis[1], ends: e });
}
