// Drives the corrective shapes that scripts/qb-players-pack/pieces/deform.py
// fits to hips, knees and elbows. The curves come with the pack, so a pack
// built without them keeps squad.js's own drivers.
import { clamp, smooth } from "../util.js";

const v = [0, 0, 0];
function turn(q, o, d) {
  const x = q[o], y = q[o + 1], z = q[o + 2], w = q[o + 3];
  const tx = 2 * (y * d[2] - z * d[1]), ty = 2 * (z * d[0] - x * d[2]), tz = 2 * (x * d[1] - y * d[0]);
  v[0] = d[0] + w * tx + y * tz - z * ty; v[1] = d[1] + w * ty + z * tx - x * tz; v[2] = d[2] + w * tz + x * ty - y * tx;
  return v;
}
const angle = (a) => Math.acos(clamp(v[0] * a[0] + v[1] * a[1] + v[2] * a[2], -1, 1));

export default {
  name: "deform",
  squad(c) {
    const M = c.head && c.head.deform;
    if (!M || !M.bodies) return {};
    const at = (n) => (n in c.D ? c.D[n] : -1);
    const slots = {};
    for (const s of ["l", "r"]) slots[s] = [at(`hip_${s}`), at(`knee_${s}`), at(`deform_elbow_${s}`)];
    const bodies = new Set(M.bodies);
    return {
      make(me) { me.deform = bodies.has(me.look.body); },
      wear(me, man) {
        if (!me.deform) return;
        const q = man.pose.q, W = me.u.uPlDrive.value;
        for (const S of man.sk.sides) {
          const [h, k, e] = slots[S.s];
          if (h >= 0) { turn(q, S.leg.a * 4, S.leg.U); W[h] = smooth(M.hip[0], M.hip[1], Math.atan2(v[2], -v[1])); }
          if (k >= 0) { turn(q, S.leg.b * 4, S.leg.L); W[k] = smooth(M.knee[0], M.knee[1], angle(S.leg.L)); }
          if (e >= 0) { turn(q, S.arm.b * 4, S.arm.L); W[e] = smooth(M.elbow[0], M.elbow[1], angle(S.arm.U)); }
        }
      },
    };
  },
};
