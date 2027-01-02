// The weight of the quarterback's own body in the helmet camera, and the
// view when he carries the ball himself (see feel.js).
import { followTo, spring } from "../../../js/gameday/interpolate.js";
import { FALL, goDown, runOut } from "./down-fall.js";
import { clamp, smooth, ease } from "./track.js";

// ------------------------------------------------------------ weight

// `step` yards a footfall, `bob` yards up and down at a full stride, `lean`
// radians into a hard slide, `nod` radians as he sets off or pulls up.
export const WEIGHT = Object.freeze({ step: 1.55, bob: 0.017, sway: 0.0045, lean: 0.009, nod: 0.006, dip: 0.03, full: 6 });

export function weigh(f, view, s, ctx, dt, live) {
  const dx = view.x - f.px;
  const dy = view.y - f.py;
  f.px = view.x;
  f.py = view.y;
  const moved = Math.hypot(dx, dy);
  const calm = !!ctx.calm || !live || moved > 1.5;
  // His body's speed, from the simulation where it has one: the drawn eye
  // carries the sway of his head.
  const qb = s.qb || {};
  const sim = s.phase !== "presnap" && s.phase !== "dead";
  const vx = calm ? 0 : sim ? qb.vx || 0 : clamp(dx / dt, -9, 9);
  const vy = calm ? 0 : sim ? qb.vy || 0 : clamp(dy / dt, -9, 9);
  const k = ease(dt, 14);
  f.vx += (vx - f.vx) * k;
  f.vy += (vy - f.vy) * k;
  const slow = ease(dt, 3.2);
  f.svx += (f.vx - f.svx) * slow;
  f.svy += (f.vy - f.svy) * slow;
  const speed = Math.hypot(f.vx, f.vy);
  const want = calm ? 0 : clamp(speed / WEIGHT.full, 0, 1.15);
  f.stride += (want - f.stride) * ease(dt, want > f.stride ? 7 : 5);
  if (f.stride < 1e-4 && !want) f.stride = 0;
  // Longer steps the faster he goes.
  f.gait += ((Math.PI * speed) / (WEIGHT.step * (0.75 + 0.07 * speed))) * dt;

  const cy = Math.cos(view.yaw);
  const sy = Math.sin(view.yaw);
  const side = f.vx * sy - f.vy * cy; // to his right
  const push = (f.vx - f.svx) * cy + (f.vy - f.svy) * sy; // gathering speed ahead
  const brake = Math.hypot(f.vx - f.svx, f.vy - f.svy);
  followTo(f.lean, clamp(-side / 5, -1, 1) * WEIGHT.lean, 12, dt);
  followTo(f.nod, clamp(-push / 4, -1, 1) * WEIGHT.nod, 12, dt);
  // Knees give as he sets off and as he plants.
  f.knock *= Math.exp(-dt * 9);
  spring(f.dip, -WEIGHT.dip * smooth(brake / 4.5) - f.knock, 13, dt);

  const g = f.gait;
  // Each footfall: a soft low point and a rounder top.
  const fall = Math.cos(2 * g) * 0.85 + Math.cos(4 * g) * 0.15;
  const b = f.stride;
  f.z = fall * WEIGHT.bob * b + f.dip.x;
  f.roll = f.lean.out.x + Math.sin(g) * WEIGHT.sway * b;
  f.pitch = f.nod.out.x + Math.cos(2 * g + 0.9) * 0.0016 * b;
}

// ------------------------------------------------------------ brought down, or out of bounds

export { FALL };

export function fall(f, view, s, ctx, g, dt, cut) {
  return goDown(f, view, s, ctx, g, dt, cut) || runOut(f, view, s, ctx, g, dt, cut);
}
