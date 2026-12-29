// Foot placement for a man on his feet: each foot stays planted on the turf
// until its home spot has moved away, then swings to a new one.
import { upright } from "../../rig.js";
import { qa, qm, qrot, lerp, lerpA, clamp, smooth } from "../../math.js";

// Ankle position for a foot whose ball point is planted at (x, y).
export function ankleFor(x, y, yaw, pitch, k, lift = 0) {
  const o = qrot(qm(upright(yaw), qa([1, 0, 0], pitch)), [0, -0.0756 * k, 0.1513 * k]);
  return [x - o[0], y - o[1], 0.0294 * k - o[2] + lift];
}

export function createGait(M, E) {
  const feet = [15, 25].map((b, i) => {
    const p = E.p[b], yaw = M.yaw, z = Math.max(0, p[2] - 0.03 * M.s);
    return { x: p[0], y: p[1], z, yaw, phase: z > 0.06 * M.s ? 0.3 : -1, from: [p[0], p[1]], fromZ: z, fromYaw: yaw, dur: 0.16, i, pitch: 0.2 };
  });
  if (feet[0].phase >= 0 && feet[1].phase >= 0) { const lo = feet[0].z < feet[1].z ? feet[0] : feet[1]; lo.phase = -1; }
  for (const f of feet) if (f.phase < 0) f.z = 0;
  return {
    feet,
    // home(i) -> [x, y]; vel of the body; opts { reach, dur, lift, yaw:[a,b], pitch:[a,b] }
    update(dt, home, vel, o) {
      const sp = Math.hypot(vel[0], vel[1]);
      const dur = o.dur ?? clamp(0.24 - sp * 0.035, 0.13, 0.24);
      const reach = o.reach ?? 0.13;
      let pick = null, worst = reach;
      const moving = feet.some((f) => f.phase >= 0);
      const homes = [home(0), home(1)];
      for (const f of feet) {
        if (f.phase >= 0) continue;
        const h = homes[f.i], d = Math.hypot(h[0] - f.x, h[1] - f.y);
        if (d > worst) { worst = d; pick = f; }
      }
      const lead = dur + (o.lead ?? clamp(0.13 - sp * 0.01, 0.07, 0.13));
      if (pick && (!moving || worst > (o.urgent ?? 0.55))) Object.assign(pick, { phase: 0, from: [pick.x, pick.y], fromZ: 0, fromYaw: pick.yaw, dur });
      for (const f of feet) {
        f.pitch += (o.pitch[f.i] - f.pitch) * Math.min(1, dt * 8);
        if (f.phase >= 0) {
          f.phase = Math.min(1, f.phase + dt / f.dur);
          const u = smooth(f.phase), a = [homes[f.i][0] + vel[0] * (lead - f.dur * f.phase), homes[f.i][1] + vel[1] * (lead - f.dur * f.phase)];
          f.x = lerp(f.from[0], a[0], u); f.y = lerp(f.from[1], a[1], u);
          f.z = f.fromZ * (1 - u) + (o.lift ?? 0.09) * M.s * Math.sin(Math.PI * f.phase);
          f.yaw = lerpA(f.fromYaw, o.yaw[f.i], u);
          if (f.phase >= 1) { f.phase = -1; f.z = 0; }
        }
        f.at = ankleFor(f.x, f.y, f.yaw, f.pitch + (f.phase >= 0 ? 0.25 * Math.sin(Math.PI * f.phase) : 0), M.s, f.z);
        f.planted = f.phase < 0;
      }
    },
  };
}
