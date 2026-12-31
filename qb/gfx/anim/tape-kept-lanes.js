// createLanes (lanes.js) with the memory of gameday/tape-kept.js: how far
// each back had bent round the camera is put back on a seek. Call `frame`
// before `update`.
import { createTapeMemory, mix } from "../../js/gameday/tape-kept.js";

const NONE = { off: 0, v: 0, turn: 0 };

export function rememberLanes(lanes) {
  let C = null, list = null, play = null, opts = null;
  const mem = createTapeMemory({
    keep(s) {
      const tick = C.tick();
      s.off = [C.off[0], C.off[1]];
      s.lanes = [];
      for (const [id, L] of C.lanes) s.lanes.push([id, { ...L, gone: L.tick < tick }]);
    },
    recall(a, b, k) {
      const tick = C.take(play.offense);
      C.off[0] = mix(a.off[0], b.off[0], k); C.off[1] = mix(a.off[1], b.off[1], k);
      const near = k < 0.5 ? a : b, far = near === a ? b : a, w = near === a ? k : 1 - k;
      for (const [id, N] of near.lanes) {
        const f = w > 0 ? far.lanes.find((r) => r[0] === id) : null;
        // Between a frame that showed him and one that hid him there is
        // nothing to blend: a hidden man's offset is stale. Shown now, he
        // is as the frame that showed him had him.
        const edge = !!f && f[1].gone !== N.gone && list.some((it) => it.p.id === id && !it.fixed);
        const L = edge && N.gone ? f[1] : N;
        const o = { nx: L.nx, off: L.off, v: L.v, turn: L.turn, took: L.took, tick: L.gone ? tick - 2 : tick };
        if (w > 0 && !edge) {
          const F = f && f[1].nx === L.nx ? f[1] : NONE;
          o.off = mix(L.off, F.off, w); o.v = mix(L.v, F.v, w); o.turn = mix(L.turn, F.turn, w);
        }
        C.lanes.set(id, o);
      }
    },
  });
  const ease = (cut, still) => lanes.update(list, play, { ...opts, cut, dt: still ? 0 : opts.dt });
  return {
    ...lanes,
    frame(state, lead, eyes, scale, dt) {
      mem.frame(state, lead, eyes, scale, dt);
      if (mem.on && !C) C = lanes.carried();
    },
    reset() { mem.lost(); lanes.reset(); },
    update(men, state, o) {
      if (!mem.on) return lanes.update(men, state, o);
      list = men; play = state; opts = o;
      mem.step(!!o.cut, ease);
      list = play = opts = null;
    },
  };
}
