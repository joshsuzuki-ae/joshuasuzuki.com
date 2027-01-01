// The live film camera once the ball is gone (see feel.js).
import { arcAt } from "../../../js/gameday/interpolate.js";
import { rideOn } from "./free-scramble.js";
import { struggleOf } from "./measured.js";
import { DOWNFIELD, DEG, clamp, lerp, smooth, ease, tanOf, fovOf, who, trackSet, trackPlan, trackTo, trackStop } from "./track.js";

const ARC = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };

// Once the ball is gone the film camera goes with it: `along` of the way
// downfield past `from` yards beyond the line, `across` of the way toward
// its side (at most `most` yards), and in by `push` of its lens. An upright
// screen, where the men are specks, comes in further and follows closer.
// At the whistle it pulls up over `stop` seconds.
export const CHASE = Object.freeze({ along: 0.72, across: 0.4, push: 0.18, from: 8, most: 11, w: 4.6, stop: 0.9 });

export function chase(f, view, s, ctx, dt, cut, kit) {
  const b = s.ball || {};
  const c = who(s);
  const runner = s.qbRunner && s.phase === "live" ? s.qb : null;
  const hit = struggleOf(s);
  const dead = s.phase === "dead" || !!hit;
  const tail = s.incompleteTail && (s.incompleteTail.active || dead);
  const lead = ctx.lead || 0;
  let x;
  let y;
  let vx = 0;
  let vy = 0;
  if (s.phase === "air" && b.target) {
    // Toward where it comes down, a little behind the ball's own progress.
    const u = b.T > 0 && Number.isFinite(b.releaseT) ? clamp((s.t + lead - b.releaseT) / b.T, 0, 1) : 1;
    const from = b.from || s.qb;
    const k = 0.45 + 0.55 * u;
    x = lerp(from.x, b.target.x, k);
    y = lerp(from.y, b.target.y, k);
  } else if (c || runner) {
    const p = hit && hit.carrier === (c || runner).id ? hit.spot : c || runner;
    x = p.x;
    y = p.y;
    if (!dead) {
      vx = p.vx || 0;
      vy = p.vy || 0;
      x += vx * lead;
      y += vy * lead;
    }
  } else if ((tail || (dead && s.throwInfo)) && b.target) {
    x = b.target.x;
    y = b.target.y;
  } else if (f.free) {
    x = f.hx;
    y = f.hy;
  } else return false;
  f.hx = x;
  f.hy = y;

  const base = kit.base;
  const begin = !f.free || cut;
  if (begin) {
    f.rest = null;
    f.since = cut ? 9 : 0;
    f.cvx = vx;
    f.cvy = vy;
  } else {
    f.since += dt;
    const k = ease(dt, 3);
    f.cvx += (vx - f.cvx) * k;
    f.cvy += (vy - f.cvy) * k;
  }

  const calm = ctx.calm ? 0.5 : 1;
  const tall = smooth((kit.wider - 1) / 1.6); // 0 on a wide window, 1 on an upright phone
  const share = lerp(CHASE.across, 0.75, tall) * calm;
  const most = lerp(CHASE.most, 16, tall);
  const knee = y - (s.los + CHASE.from);
  // (Soft at the knee, so crossing it is not felt.)
  const on = knee > 6 ? knee : knee < -6 ? 0 : ((knee + 6) * (knee + 6)) / 24;
  const room = Math.max(0, 108 - (s.los + CHASE.from));
  const along = Math.min(on, room) * CHASE.along * calm;
  const want = (x - base.x) * share;
  const side = most * Math.tanh(want / most);
  const inn = smooth(f.since / lerp(1.6, 2.2, tall)) * lerp(CHASE.push, 0.45, tall) * calm * (runner ? 0.6 : 1);
  const fov = fovOf(tanOf(base.fov) * (1 - inn));
  // Keep the man a little over the middle as the camera comes in.
  const gy = base.y + along;
  const seen = gy + base.z / Math.tan(-base.pitch);
  const aimAt = lerp(seen, y + 2, lerp(0.35, 0.8, tall) * smooth(f.since / 1.4));
  let tip = clamp(Math.atan2(-base.z, Math.max(14, aimAt - gy)), Math.min(base.pitch, -0.95), Math.max(base.pitch, -0.4));
  // A very high throw lifts the top of the picture after it.
  if (begin) f.over = 0;
  let lift = 0;
  if (s.phase === "air" && b.T > 0 && Number.isFinite(b.releaseT) && arcAt(b, s.t + lead + 0.35, ARC)) {
    lift = Math.max(0, Math.atan2(ARC.z - base.z, Math.max(10, ARC.y - gy)) - 0.85 * (fov * DEG) / 2 - tip);
  }
  f.over = cut ? lift : f.over + (lift - f.over) * ease(dt, 4);
  tip = Math.min(-0.2, tip + f.over);

  const sx = f.cvx * share * (1 - (side / most) ** 2);
  const sy = on < room ? f.cvy * CHASE.along * calm * clamp((knee + 6) / 12, 0, 1) : 0;
  if (cut) {
    // Cut in on a runner, it is already going with him.
    trackSet(f.fx, base.x + side, sx);
    trackSet(f.fy, gy, sy);
    f.fx.gv = sx;
    f.fy.gv = sy;
    trackSet(f.tip, tip);
    trackSet(f.lens, fov);
  } else {
    if (begin) {
      trackSet(f.fx, view.x);
      trackSet(f.fy, view.y);
      if (s.free) rideOn(f, view, s, ctx, dt);
      trackSet(f.tip, view.pitch);
      trackSet(f.lens, view.fov);
      trackPlan(f.fx, base.x + side, sx, 1.3, 20);
      trackPlan(f.fy, gy, sy, 1.3, 30);
      trackPlan(f.tip, tip, 0, 1.3, 1);
      trackPlan(f.lens, fov, 0, 0.6, 20);
    }
    if ((dead || tail) && !f.rest && !begin) {
      // The play is over: pull up where the move was going.
      const T = CHASE.stop;
      f.rest = { x: trackStop(f.fx, base.x + side, T, 0.5), y: trackStop(f.fy, gy, T, 0.5), tip: trackStop(f.tip, tip, T, 0.01), fov: trackStop(f.lens, f.lens.x, T * 0.6, 0.5) };
    }
    if (f.rest) {
      trackTo(f.fx, f.rest.x, 0, CHASE.w, dt);
      trackTo(f.fy, f.rest.y, 0, CHASE.w, dt);
      trackTo(f.tip, f.rest.tip, 0, CHASE.w, dt);
      trackTo(f.lens, f.rest.fov, 0, 5, dt);
    } else {
      trackTo(f.fx, base.x + side, sx, CHASE.w, dt, 16);
      trackTo(f.fy, gy, sy, CHASE.w, dt, 26);
      trackTo(f.tip, tip, 0, CHASE.w, dt, 0.4);
      trackTo(f.lens, fov, 0, 5, dt, 30);
    }
  }
  f.free = true;
  f.what = "chase";
  f.at = s.t;
  view.x = f.fx.x;
  view.y = f.fy.x;
  view.z = base.z;
  view.yaw = DOWNFIELD;
  view.pitch = f.tip.x;
  view.roll = 0;
  view.fov = f.lens.x;
  view.yawRate = 0;
  return true;
}
