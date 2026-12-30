// A defender getting back up after a missed tackle. The simulation has him
// running again 0.55 s after he went down, and captured.js stands him up in
// 0.45 s, back the way he fell. Here the poses he fell through are kept and
// played backwards over twice that time, so he comes up through his knees
// into his stride.
import { clamp, smooth, wrap, damp } from "../../locomotion/math.js";
import { newPose, copy, blend, fkOf, rebase } from "../../skeleton.js";
import { FREE } from "../../intent.js";

export const RISE = 0.9; // seconds he takes to get up
const FELL = 0.32; // seconds captured.js takes to bring him down
const QUIT = 0.2; // seconds to let go when something else takes him
const MOST = 48; // poses kept of one fall

const ease = (u) => u * u * (3 - 2 * u);

export function createRise() {
  const men = new WeakMap(), from = { x: 0, y: 0, face: 0, k: 1 };
  let step = 0, scrub = false;
  const fresh = (m) => ({ down: false, on: false, quit: false, whole: false, t: 0, fell: 0, turn: 0, face: 0, left: 1, n: 0, kept: [], a: newPose(m.sk), b: newPose(m.sk), now: newPose(m.sk), nowFace: 0, again: 0 });

  // The kept pose `at` seconds into his fall, carried along with him.
  function pose(R, m, at) {
    const K = R.kept;
    let i = 0;
    while (i < R.n - 1 && K[i + 1].t < at) i++;
    const a = K[i], b = K[Math.min(R.n - 1, i + 1)], u = b.t > a.t ? clamp((at - a.t) / (b.t - a.t), 0, 1) : 0;
    from.x = m.frame.x; from.y = m.frame.y; from.k = m.frame.k;
    from.face = a.face - R.turn;
    rebase(copy(R.a, a.pose), from, m.frame);
    if (u <= 0) return R.a;
    from.face = b.face - R.turn;
    rebase(copy(R.b, b.pose), from, m.frame);
    return blend(R.a, R.a, R.b, u);
  }

  return {
    frame(F, dt) {
      const tape = F.tape;
      step = dt || (tape ? clamp(F.shift || 0, 0, 0.25) : 0);
      scrub = !!F.rewound || !!(F.frame && F.frame.seek) || !!(tape && F.shift && (tape.paused || F.shift < 0));
    },
    intent(m, F, cut) {
      let R = men.get(m);
      const I = m.intent;
      if (cut || scrub || I.eyes || !m.anim) {
        if (R) { R.down = I.floored; R.on = false; R.n = 0; R.whole = false; R.again = 0; }
        else if (I.floored && !I.eyes && m.anim) men.set(m, Object.assign(fresh(m), { down: true }));
        m.getUp = 0;
        return;
      }
      if (!R) {
        if (!I.floored) return;
        men.set(m, (R = fresh(m)));
      }
      if (R.down && !I.floored && I.why === "rising" && R.n > 2 && F.play.phase !== "dead" && FREE.has(I.kind) && !I.partner) {
        R.on = true; R.quit = false; R.t = 0; R.left = 1; R.turn = 0; R.face = R.kept[R.n - 1].face;
      } else if (I.floored && !R.down) {
        // Down again before he was up: he falls from where he is.
        R.again = R.on ? R.left * (1 - m.wL) : 0;
        // Only a fall seen from his feet can be played back.
        R.on = false; R.n = 0; R.fell = 0; R.whole = true;
      }
      R.down = I.floored;
      if (R.down) R.fell += step;
      if (!R.on) { m.getUp = 0; return; }
      R.t += step;
      // Down again, into a block or after the ball: what comes next has him.
      if (!FREE.has(I.kind) || I.partner || I.ball.on || I.hands.pin > 0 || (I.why && I.why !== "rising")) R.quit = true;
      if (R.quit) R.left = Math.max(0, R.left - step / QUIT);
      if (R.t >= RISE || R.left <= 0) { R.on = false; m.getUp = 0; return; }
      if (!R.quit) {
        I.why = ""; I.source = "locomotion"; I.legs = true;
        // Locomotion waits until he is well up, then takes his stride over.
        I.fade = R.t < 0.3 * RISE ? 1e3 : 0.65 * RISE;
      }
      // Reaching for the next hit waits until he is nearly up.
      m.getUp = (1 - smooth(0.6, 0.9, R.t / RISE)) * R.left;
    },
    src(m) {
      const R = men.get(m);
      if (!R) return;
      if (R.down) {
        if (R.again > 0) {
          from.x = m.frame.x; from.y = m.frame.y; from.k = m.frame.k; from.face = R.nowFace;
          rebase(R.now, from, m.frame); R.nowFace = m.frame.face;
          blend(m.src, m.src, R.now, ease(R.again));
          fkOf(m.sk, m.src, m.srcFk);
          R.again = Math.max(0, R.again - step / QUIT);
        }
        if (!R.whole) return;
        const last = R.n ? R.kept[R.n - 1] : null;
        if (last && (R.n >= MOST || (R.fell > FELL && last.t > FELL))) { copy(last.pose, m.src); last.face = m.frame.face; return; }
        if (last && R.fell - last.t < 1 / 70) return;
        const k = R.kept[R.n] || (R.kept[R.n] = { t: 0, face: 0, pose: newPose(m.sk) });
        k.t = R.fell; k.face = m.frame.face; copy(k.pose, m.src); R.n++;
        return;
      }
      if (!R.on) return;
      R.turn -= wrap(m.frame.face - (R.face - R.turn)) * damp(0.2, step);
      const end = Math.min(R.kept[R.n - 1].t, FELL), u = clamp(R.t / RISE, 0, 1);
      // captured.js falls along a smoothstep; this undoes it evenly.
      const s = 1 - (0.7 * u + 0.3 * ease(u));
      const at = end * (0.5 - Math.sin(Math.asin(1 - 2 * s) / 3));
      blend(m.src, m.src, pose(R, m, at), ease(R.left));
      copy(R.now, m.src); R.nowFace = m.frame.face;
      fkOf(m.sk, m.src, m.srcFk);
    },
  };
}
