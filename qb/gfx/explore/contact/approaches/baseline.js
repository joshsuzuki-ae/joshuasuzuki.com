// Baseline: each man plays his own clip on the simulation's spot, with no
// knowledge of the other. Stands in for unpaired animation.
import { Pose, clipPose, tipped } from "../rig.js";
import { add, sub, qm, qrot, qi, ramp, lerp } from "../math.js";

export function baseline({ kind, builds, clips, a, b, seed }) {
  const poses = builds.map((x) => new Pose(x));
  const way = Math.atan2(a.y - b.y, a.x - b.x);
  let t = 0;
  return {
    poses,
    step(A, Bm) {
      [A, Bm].forEach((m, k) => {
        const P = poses[k], o = k ? A : Bm;
        if (kind === "block") { clipPose(P, clips.block, t + k * 0.7 + (seed % 10) * 0.1, [m.x, m.y, 0], Math.atan2(o.y - m.y, o.x - m.x)); return; }
        // Independent fall: tip the whole body over.
        const yaw = k ? way : m.yaw;
        clipPose(P, !k && kind === "sack" ? clips.qb_set : clips.ready, 0, [0, 0, 0], yaw);
        const f = ramp(t, 0.15, 0.85), ahead = Math.cos(way - yaw) < 0 ? -1 : 1;
        const pivot = [0, 0, 0.2], spin = qm(tipped(yaw, ahead * lerp(0, 1.45, f)), qi(tipped(yaw)));
        const go = [m.x + Math.cos(way) * 0.6 * ramp(t, 0, 0.6), m.y + Math.sin(way) * 0.6 * ramp(t, 0, 0.6), 0];
        for (let i = 1; i < P.p.length; i++) { P.p[i] = add(add(qrot(spin, sub(P.p[i], pivot)), pivot), go); P.q[i] = qm(spin, P.q[i]); }
        P.root = go; P.p[0] = go;
      });
      t += 1 / 60;
    },
  };
}
