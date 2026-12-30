// How the head turns through a play-action fake (see head-turn.js).
import { DEG, clamp, smooth, smoother } from "./track.js";

// Degrees off downfield, and seconds: after the snap to start, to get
// round, before the fake ends to start back, and to come back.
export const TURNS = Object.freeze({
  center: Object.freeze({
    boot: { far: 150, from: 0.06, out: 0.5, early: 0.1, back: 0.75 },
    deep: { far: 140, from: 0.06, out: 0.5, early: 0.1, back: 0.75 },
    long: { far: 150, from: 0.08, out: 0.55, early: 0.15, back: 0.75 },
    quick: { far: 100, from: 0.04, out: 0.4, early: 0.1, back: 0.6 },
  }),
  gun: Object.freeze({
    boot: { far: 110, from: 0.15, out: 0.45, early: 0.1, back: 0.65 },
    deep: { far: 90, from: 0.15, out: 0.45, early: 0.1, back: 0.65 },
    long: { far: 100, from: 0.15, out: 0.5, early: 0.15, back: 0.7 },
    quick: { far: 60, from: 0.1, out: 0.35, early: 0.05, back: 0.5 },
  }),
});

export function createModel() {
  let T = null, way = 1, far = 0, leave = 0;
  return {
    begin(play) {
      T = TURNS[play.stance][play.kind];
      if (!T) return false;
      way = play.boot || play.side;
      far = T.far * DEG * play.gain;
      leave = Math.max(T.from + T.out * 0.8, play.fake - T.early);
      return true;
    },
    step(i, out) {
      if (i.t >= leave + T.back) { out.done = true; return; }
      const k = smoother((i.t - T.from) / T.out) * (1 - smoother((i.t - leave) / T.back));
      out.yaw = way * far * k;
      out.on = clamp(k, 0, 1);
      out.look = 0.5;
      out.pitch = -6 * DEG * smooth(k);
    },
  };
}
