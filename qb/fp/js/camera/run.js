// The weight of the quarterback's own body in the helmet camera, and the
// view when he carries the ball himself (see feel.js).
import { followTo, spring } from "../../../js/gameday/interpolate.js";
import { tackling } from "./measured.js";
import { clamp, lerp, smooth, ease, wrap, trackSet, trackPlan, trackTo } from "./track.js";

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

// ------------------------------------------------------------ brought down on the run

// Tackled on a scramble, he has under half a second before the replay. The
// view takes the hit at once and is nearly settled by the cut: one move of
// `time` seconds that turns `turn`, tips down `tip` and leans `lean` radians
// away from the man who hit him. Slides and runs out of bounds stay with
// view.js.
export const FALL = Object.freeze({ time: 0.55, turn: 0.14, tip: 0.17, lean: 0.12, lowest: 0.45 });

export function fall(f, view, s, ctx, g, dt, cut, kit) {
  const hit = tackling(s);
  const r = hit || s.result;
  if (!hit && (s.phase !== "dead" || !r || r.kind !== "scramble" || r.td || r.oob || !r.by)) return false;
  const begin = !f.free || f.what !== "fall" || cut;
  const ez = ctx.eye ? Math.max(FALL.lowest, ctx.eye[2]) : begin ? g.z : f.high.raw;
  if (begin) {
    const calm = ctx.calm ? 0.4 : 1;
    const by = s.byId ? s.byId[r.by] : null;
    const yaw = cut ? g.yaw : view.yaw;
    const tip = cut ? g.pitch : view.pitch;
    // 1 for a tackler on his right, -1 on his left. Hit square on, he goes
    // toward the middle of the field.
    const off = by ? wrap(Math.atan2(by.y - g.y, by.x - g.x) - yaw) : 0;
    const side = Math.abs(off) < 0.15 ? (g.x > 80 / 3 ? 1 : -1) : off < 0 ? 1 : -1;
    // (A positive roll leans him to his left.)
    // (Through a struggle the move lasts until he is down.)
    const time = hit ? clamp(r.t1 - s.t, FALL.time, 1.2) : FALL.time;
    f.fall = { time, roll: cut ? 0 : view.roll, toYaw: yaw + side * FALL.turn * calm, toTip: Math.max(-0.6, tip - FALL.tip * calm), toRoll: side * FALL.lean * calm };
    f.since = cut ? time : 0;
    trackSet(f.yaw, cut ? f.fall.toYaw : yaw, cut ? 0 : clamp(kit.yawRate, -2, 2));
    trackSet(f.tip, cut ? f.fall.toTip : tip);
    trackSet(f.high, cut ? ez : view.z);
    trackSet(f.lens, cut ? g.fov : view.fov);
    if (!cut) {
      const T2 = time * time;
      f.yaw.a = ((f.fall.toYaw - yaw) * 12) / T2;
      f.tip.a = ((f.fall.toTip - tip) * 12) / T2;
      trackPlan(f.yaw, f.fall.toYaw, 0, time, 2);
      trackPlan(f.tip, f.fall.toTip, 0, time, 1);
      trackPlan(f.high, ez, 0, 0.3, 4);
      trackPlan(f.lens, g.fov, 0, time, 10);
    }
  }
  const F = f.fall;
  if (!cut) {
    f.since += dt;
    trackTo(f.yaw, F.toYaw, 0, 9, dt, 1);
    trackTo(f.tip, F.toTip, 0, 9, dt, 1);
    trackTo(f.high, ez, 0, 22, dt, 5);
    trackTo(f.lens, g.fov, 0, 6, dt, 10);
  }
  f.free = true;
  f.what = "fall";
  const was = view.yaw;
  view.x = g.x;
  view.y = g.y;
  view.z = f.high.x;
  view.yaw = f.yaw.x;
  view.pitch = f.tip.x;
  view.fov = f.lens.x;
  view.roll = lerp(F.roll, F.toRoll, smooth(f.since / (F.time * 0.8)));
  view.yawRate = cut || !(dt > 0) ? 0 : (view.yaw - was) / dt;
  return true;
}
