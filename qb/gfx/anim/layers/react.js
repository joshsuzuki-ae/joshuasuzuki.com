// The huddle, standing about and reactions after the whistle.
// See index.js for the hooks a layer may have.
import { heldLength } from "../../football/ball-size.js";
import { clearActor, drawBall } from "./react/actor.js";
import { createAfter, stepAfter, intentAfter, poseAfter } from "./react/after.js";
import { createHuddle, stepHuddle, intentHuddle, locoHuddle, poseHuddle } from "./react/huddle.js";
import { createIdle, stepIdle, intentIdle, poseIdle } from "./react/idle.js";

export default function create() {
  const W = createAfter(), H = createHuddle(), L = createIdle();
  let mode = "";
  return {
    frame(F, dt, cut) {
      const s = F.play;
      mode = "";
      if (!s || F.tape || s.tape || F.ctx.replay || F.rewound) { W.sc = null; H.on = false; return; }
      if (s.phase === "dead" && s.result) { mode = "after"; H.on = false; stepAfter(W, F, dt, cut); return; }
      W.sc = null;
      if (stepHuddle(H, F, dt, cut)) mode = "huddle";
      else if (s.phase === "live" || s.phase === "air" || s.phase === "yac") { mode = "live"; stepIdle(L, F); }
    },
    intent(m, F, dt, cut) {
      const A = m.react;
      if (A && A.mode && (cut || !mode)) clearActor(A);
      if (!mode || m.intent.eyes || !m.anim) return;
      if (mode === "after") intentAfter(W, m, F, dt, cut);
      else if (mode === "huddle") intentHuddle(H, m, F, dt, cut);
      else intentIdle(L, m, F, dt, cut);
    },
    loco(m, inp, F, dt) {
      if (mode === "huddle") locoHuddle(H, m, inp, dt);
    },
    base(m, F, dt) {
      const A = m.react;
      if (!mode || !A || !A.mode) return;
      if (mode === "huddle") { poseHuddle(H, m, F, dt, m.base); return; }
      if (mode === "live") { poseIdle(L, m, F, dt, m.base); return; }
      // Over the passer's own pose only after the hold.
      A.post = !!(m.qb && (m.qb.on || A.late));
      if (!A.post) poseAfter(W, m, F, dt, m.base);
    },
    post(m, F, dt) {
      const A = m.react;
      if (mode !== "after" || !A || !A.mode) return;
      if (A.post) { poseAfter(W, m, F, dt, m.pose); return; }
      if (A.ball) drawBall(A, m, dt, heldLength(F.ballK, F.scale) / m.frame.k, m.owned > 0 && m.mix > 0.3 ? 0 : 1);
    },
  };
}
