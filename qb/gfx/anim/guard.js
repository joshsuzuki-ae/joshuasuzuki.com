// Keeps other bodies out of the first-person eye once they are posed. The
// game's own guard runs again on the drawn head, trunk and limbs, and
// whoever still crowds the eye is moved off as a whole.
import { createEyeGuard } from "../../js/gameday/captured.js";
import { P, Q, at, toWorld, toLocal, dirWorld } from "./skeleton.js";
import { mix, mul, mad, qv, UP } from "./vec.js";

const NEAR = 4; // yards; the guard looks at no one further off

export function createDrawnGuard() {
  const guard = createEyeGuard(), moved = new Set();
  return function keepOut(men, me, now, eye, cut) {
    if (!me || !eye) { moved.clear(); guard.clear([], undefined, now, null); return; }
    const list = [{ p: me.p }];
    for (const m of men) {
      if (m.it === me) continue;
      const W = (b) => toWorld(m.frame, P(m.fk, b)), pelvis = W(1);
      if (Math.hypot(pelvis[0] - eye[0], pelvis[1] - eye[1]) > NEAR && !moved.has(m.id)) continue;
      const hq = Q(m.fk, 6), mid = toWorld(m.frame, at(m.fk, 6, m.sk.head.mid)), up = dirWorld(m.frame, qv(hq, UP)), k = m.it.J.k;
      const J = {
        // The guard places the helmet's middle a little above this point.
        k, pelvis, chest: mix(W(8), W(18), 0.5), neck: W(5), head: mad(mid, up, -0.017 * k), headFwd: [0, 0, 0], headUp: up,
        arms: m.sk.sides.map((S) => ({ sh: W(S.arm.a), elbow: W(S.arm.b), hand: toWorld(m.frame, at(m.fk, S.hand, mul(S.fwd, S.palmLen * 1.5))) })),
        legs: m.sk.sides.map((S) => ({ hip: W(S.leg.a), knee: W(S.leg.b), ankle: W(S.foot), toe: W(S.toe) })),
      };
      list.push({ m, p: m.it.p, build: m.it.build, x: 0, y: 0, J });
    }
    guard.clear(list, me.p.id, now, eye, cut);
    moved.clear();
    for (let i = 1; i < list.length; i++) {
      const { m, x, y } = list[i];
      if (!x && !y) continue;
      moved.add(m.id);
      const o = toLocal({ x: 0, y: 0, face: m.frame.face, k: m.frame.k }, [x, y, 0]);
      m.pose.p[0] += o[0]; m.pose.p[2] += o[2];
      for (let j = 3; j < m.fk.gp.length; j += 3) { m.fk.gp[j] += o[0]; m.fk.gp[j + 2] += o[2]; }
    }
  };
}
