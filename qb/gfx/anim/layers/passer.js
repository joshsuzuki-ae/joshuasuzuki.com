// The quarterback seen from outside. His own motion is built in ../qb.js;
// this layer notes his path for replays and eases his hands wherever that
// hands him to another source.
// See index.js for the hooks a layer may have.
import { createCalm, calmHands } from "./passer/hands.js";
import { noteTrack } from "./passer/plan.js";

export default function create() {
  return {
    frame(F) { noteTrack(F.play, F.ctx); },
    base(m) {
      const C = m.qb;
      if (C && C.on && C.w > 0.5 && !m.intent.eyes) m.layer = "passer";
    },
    post(m, F, dt) {
      const C = m.qb;
      if (!C || m.intent.eyes || m.it.p !== F.play.qb) return;
      const K = (m.calm ||= createCalm()), I = m.intent, s = F.play;
      if (m.owned > 0.05 || m.leaving > 0 || I.down || (m.pass && m.pass.on && C.w >= 1 && !(C.took && C.took.calm))) { K.seen = K.live = 0; return; }
      const fading = C.on && C.w < 1;
      // The mesh, the handoff and the flip are other sources' work.
      const theirs = !C.on && (s.phase === "live" || s.phase === "air" || s.phase === "yac") && !s.qbRunner && s.carrier !== m.id;
      calmHands(K, m, fading || theirs || (C.on && !!C.took), dt);
    },
  };
}
