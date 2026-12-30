// createRoundQb (motion.js) with the memory of tape-kept.js: how far each
// teammate had bent round the quarterback is put back on a seek. Call
// `frame` before `update`.
import { createTapeMemory, mix } from "./tape-kept.js";

export function rememberRoundQb(round) {
  let C = null, list = null, play = null, opts = null;
  const mem = createTapeMemory({
    keep(s) {
      s.lanes = [];
      for (const [id, L] of C.lanes) s.lanes.push([id, { ...L }]);
    },
    recall(a, b, k) {
      C.take(play.offense);
      const near = k < 0.5 ? a : b, far = near === a ? b : a, w = near === a ? k : 1 - k;
      for (const [id, L] of near.lanes) {
        const o = { ...L };
        if (w > 0) {
          const f = far.lanes.find((r) => r[0] === id), F = f ? f[1] : { dx: 0, dy: 0, v: 0, turn: 0 };
          o.dx = mix(L.dx, F.dx, w); o.dy = mix(L.dy, F.dy, w);
          o.v = mix(L.v, F.v, w); o.turn = mix(L.turn, F.turn, w);
        }
        C.lanes.set(id, o);
      }
    },
  });
  const ease = (cut, still) => round.update(list, play, { ...opts, cut, dt: still ? 0 : opts.dt });
  return {
    ...round,
    frame(state, lead, eyes, scale, dt) {
      mem.frame(state, lead, eyes, scale, dt);
      if (mem.on && !C) C = round.carried();
    },
    reset() { mem.lost(); round.reset(); },
    update(men, state, o = {}) {
      if (!mem.on) return round.update(men, state, o);
      list = men; play = state; opts = o;
      mem.step(!!o.cut, ease);
      list = play = opts = null;
    },
  };
}
