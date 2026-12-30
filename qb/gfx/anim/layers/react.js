// The huddle, standing about and reactions after the whistle.
// See index.js for the hooks a layer may have.
import { BALL } from "../grip.js";
import { clearActor, drawBall } from "./react/actor.js";
import { createAfter, stepAfter, intentAfter, poseAfter } from "./react/after.js";

export default function create() {
  const W = createAfter();
  let mode = "";
  return {
    frame(F, dt, cut) {
      const s = F.play;
      mode = "";
      if (!s || F.tape || s.tape || F.ctx.replay || F.rewound) { W.sc = null; return; }
      if (s.phase === "dead" && s.result) { mode = "after"; stepAfter(W, F, dt, cut); }
      else W.sc = null;
    },
    intent(m, F, dt, cut) {
      const A = m.react;
      if (A && A.mode && (cut || !mode)) clearActor(A);
      if (!mode || m.intent.eyes || !m.anim) return;
      if (mode === "after") intentAfter(W, m, F, dt, cut);
    },
    base(m, F, dt) {
      const A = m.react;
      if (!mode || !A || !A.mode) return;
      // Over the passer's own pose only after the hold.
      A.post = !!(m.qb && (m.qb.on || A.late));
      if (!A.post) poseAfter(W, m, F, dt, m.base);
    },
    post(m, F, dt) {
      const A = m.react;
      if (!mode || !A || !A.mode) return;
      if (A.post) { poseAfter(W, m, F, dt, m.pose); return; }
      if (A.ball) drawBall(A, m, dt, (BALL * F.ballK * 0.72) / m.frame.k, m.owned > 0 && m.mix > 0.3 ? 0 : 1);
    },
  };
}
