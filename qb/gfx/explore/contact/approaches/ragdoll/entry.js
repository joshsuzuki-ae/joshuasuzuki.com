// Estimates how fast each limb was swinging when the exchange began, by
// finding the closest frame among the movement clips. Without a close
// match the limbs just carry the body's velocity.
import { BONES, Pose, clipPose } from "../../rig.js";
import { qm, qi, clamp, sub, mul, add, clampLen } from "../../math.js";

const KEYS = ["thigh_l", "calf_l", "thigh_r", "calf_r", "upperarm_l", "upperarm_r"].map((n) => BONES.findIndex((b) => b.name === n));
const MOVES = ["walk", "jog", "run", "sprint", "jog_carry", "run_carry", "sprint_carry", "jog_hold", "backpedal", "kick_slide", "strafe_left", "strafe_right"];
const scratch = new Pose();

function err(tr, f, q) {
  const v = tr.values, i = Math.min(f, tr.times.length - 1) * 4;
  return 1 - Math.min(1, Math.abs(v[i] * q[0] + v[i + 1] * q[1] + v[i + 2] * q[2] + v[i + 3] * q[3]));
}

// Returns (bone) => world velocity, or null.
export function limbVelocity(spec, k, P) {
  const m = k ? spec.b : spec.a, sp = Math.hypot(m.vx, m.vy), clips = spec.clips;
  if (!clips || sp < 0.5 || !spec.enter) return null;
  const loc = KEYS.map((b) => qm(qi(P.q[BONES[b].parent]), P.q[b]));
  let best = null, bestErr = 0.02;
  for (const name of MOVES) {
    const c = clips[name];
    if (!c || !(c.speed > 0) || sp < c.speed * 0.5 || sp > c.speed * 1.7) continue;
    const trs = KEYS.map((b) => c.rot[b]);
    if (trs.some((t) => !t)) continue;
    const N = trs[0].times.length;
    for (let f = 0; f < N; f++) {
      let e = 0;
      for (let j = 0; j < 6 && e < bestErr; j++) e += err(trs[j], f, loc[j]);
      if (e < bestErr) { bestErr = e; best = { c, t: trs[0].times[f] }; }
    }
  }
  if (!best) return null;
  const dt = (1 / 60) * clamp(sp / (best.c.speed * P.k), 0.55, 1.5);
  clipPose(scratch, best.c, best.t, [0, 0, 0], P.yaw);
  const now = scratch.p.map((p) => p.slice());
  clipPose(scratch, best.c, best.t + dt, [0, 0, 0], P.yaw);
  const root = [m.vx, m.vy, 0], drift = sub(scratch.p[1], now[1]);
  const vel = scratch.p.map((p, b) => add(root, clampLen(mul(sub(sub(p, now[b]), drift), 60), 10)));
  return (b) => vel[b];
}
