// Where the helmet camera stands once he has handed the ball off (see
// watch.js). It lets go of his carry-out, comes to rest near where the
// exchange was, rises a little and drifts after the runner, stepping to
// the side that keeps him in sight.
import { RUN_TYPES } from "../../../js/sim/run-game.js";
import { clamp, smooth, ease, wrap } from "./track.js";
import { hidden } from "./watch-sight.js";

// `coast` seconds of the pace he had are carried on. `lift` yards up over
// `rise` seconds. The camera takes `follow` of the ground the runner gains
// past `behind` yards and `across` of his way sideways, no faster than
// `pace` yards a second, and steps up to `step` yards aside for a clear look.
export const RUN = Object.freeze({ coast: 0.12, lift: 1.0, rise: 1.3, wait: 0.15, behind: 7, follow: 0.45, most: 8, across: 0.4, pace: 4, step: 1.5, weight: 2.2 });
// A back breaking outside from an RPO exchange: the head sets off after
// him at once, aiming `lead` seconds up his way for the first `time`.
// `gap` is how far outside the hole is and `off` how near the edge of the
// picture it lies, as a share of the half width.
export const OUTSIDE = Object.freeze({ gap: 4, off: 0.5, lead: 0.25, time: 1.1, turn: 0.75, push: 6 });

export function createRun() {
  return { on: false, x: 0, y: 0, ax: 0, ay: 0, vx: 0, vy: 0, cx: 0, cy: 0, t: 0, side: 0, wait: 0, gx: 0, gy: 0, wide: 0 };
}

// Whether this is a handoff being run.
export const handedOff = (s, c) => !!c && !s.throwInfo && c.side !== "D" && (!!s.run || !!s.carryOut || s.handoffT != null || !!(s.drop && (s.drop.run || s.drop.rpo || s.drop.option)));

export function startRun(r, s, x, y, cut) {
  r.on = true;
  r.x = r.ax = r.gx = x;
  r.y = r.ay = r.gy = y;
  r.vx = r.vy = 0;
  // Only the way forward is carried on; going back stops short.
  r.cx = cut ? 0 : clamp(s.qb.vx || 0, -6, 6) * 0.5;
  r.cy = cut ? 0 : clamp(s.qb.vy || 0, -3, 6) * 0.5;
  r.t = cut ? RUN.rise + RUN.wait : 0;
  r.side = r.wait = r.wide = 0;
}

// How much of an outside break this is, 0..1, judged at the exchange from
// a view looking along `yaw`.
export function breakOut(r, s, yaw, room) {
  const P = s.rpoRun;
  const gap = P && P.fam === "rpo" && RUN_TYPES[P.runType] ? RUN_TYPES[P.runType].gap : 0;
  if (!(gap >= OUTSIDE.gap)) return (r.wide = 0);
  const off = Math.abs(wrap(Math.atan2(s.los - r.y, s.ballX + P.side * gap - r.x) - yaw)) / room;
  return (r.wide = smooth((off - OUTSIDE.off) / 0.4));
}

// How far up his way to aim just after such an exchange, in seconds.
export const leadOut = (r) => (r.wide > 0 ? OUTSIDE.lead * r.wide * (1 - smooth((r.t - OUTSIDE.time * 0.4) / (OUTSIDE.time * 0.6))) : 0);

// Moves the camera on one frame. `c` is the runner; `still` holds it.
export function stepRun(r, s, c, ez, dt, still, calm) {
  if (!(dt > 0)) return;
  r.t += dt;
  const fade = Math.exp(-dt / RUN.coast);
  r.ax += r.cx * RUN.coast * (1 - fade);
  r.ay += r.cy * RUN.coast * (1 - fade);
  r.x += r.cx * RUN.coast * (1 - fade);
  r.y += r.cy * RUN.coast * (1 - fade);
  r.cx *= fade;
  r.cy *= fade;
  if (!still && c) {
    const k = calm ? 0.5 : 1;
    const gain = c.y - r.ay - RUN.behind;
    // (Rounded off where the follow begins.)
    const on = gain <= -2 ? 0 : gain >= 2 ? gain : ((gain + 2) * (gain + 2)) / 8;
    const gy = r.ay + Math.min(RUN.most, on * RUN.follow) * k;
    const gx = r.ax + (c.x - r.ax) * RUN.across * k * smooth(r.t / 0.8);
    r.wait -= dt;
    if (r.wait <= 0 && r.t > 0.3) {
      r.wait = 0.25;
      const z = ez + RUN.lift;
      const tx = c.x + (c.vx || 0) * 0.5;
      const ty = c.y + (c.vy || 0) * 0.5;
      const at = (l) => hidden(s, gx + l, gy, z, tx, ty, c.id, 0.4);
      let low = at(r.side);
      if (low > 0.15) {
        let best = r.side;
        for (let i = -3; i <= 3; i++) {
          const l = (i / 3) * RUN.step * k;
          const cost = at(l) + 0.12 * Math.abs(l - r.side);
          if (cost < low - 0.05) {
            low = cost;
            best = l;
          }
        }
        r.side = best;
      }
    }
    r.gx = gx + r.side;
    // Never back the way it came.
    r.gy = Math.max(r.gy, gy);
  }
  const n = Math.max(1, Math.ceil(dt * 60 - 1e-6));
  const h = dt / n;
  const w = RUN.weight;
  for (let i = 0; i < n; i++) {
    r.vx += ((r.gx - r.x) * w * w - 2 * w * r.vx) * h;
    r.vy += ((r.gy - r.y) * w * w - 2 * w * r.vy) * h;
    const sp = Math.hypot(r.vx, r.vy);
    if (sp > RUN.pace) {
      const m = ease(h, 10);
      const to = 1 + (RUN.pace / sp - 1) * m;
      r.vx *= to;
      r.vy *= to;
    }
    r.x += r.vx * h;
    r.y += r.vy * h;
  }
}
