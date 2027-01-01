// Quicker, shorter steps for a man breaking down. Where locomotion takes
// a cadence (`inp.gait.cadence`, a multiplier) it is asked there. Without
// one this sits between the animator and its gait chooser and asks for
// more steps a second; the chooser shortens the stride to match. Without
// the parts it expects, the stride is left as it is.
import { clamp } from "../../locomotion/math.js";

export const createSteps = () => ({ rate: 1, hold: false, on: false, own: false });

// Asks for `rate` times his usual cadence this frame. `hold` keeps him
// stepping through a slowdown.
export function askSteps(a, inp, S, rate, hold) {
  S.rate = rate; S.hold = hold;
  const G = inp.gait;
  S.own = !!G && Number.isFinite(G.cadence);
  if (S.own && rate > 1.005) G.cadence *= rate;
  if (rate > 1.005 || hold) hookSteps(a, S);
}

function hookSteps(a, S) {
  if (S.on || !a) return;
  const sel = a.sel, E = a.effort;
  if (!sel || typeof sel.update !== "function" || !sel.st || !E || !a.ctl) return;
  S.on = true;
  const inner = sel.update;
  sel.update = function (dt) {
    const rate = S.rate;
    if (!(rate > 1.005) || (S.own && !S.hold)) return inner.call(sel, dt);
    const st = sel.st;
    // Breaking down is no stop: keep him on his steps.
    if (S.hold && st.mode === "loco" && st.cool < 0.1) st.cool = 0.1;
    if (S.hold && st.mode === "stop" && a.speed > 1.2 && st.end > st.t) st.end = st.t;
    if (S.own) return inner.call(sel, dt);
    const live = E.live, was = E.cadence;
    if (live) {
      E.cadence = was * rate;
      try { return inner.call(sel, dt); } finally { E.cadence = was; }
    }
    // No effort layer to carry it: move the cycle on ahead of the chooser
    // and shorten the stride after it.
    const cyc = st.mode === "loco" && dt > 0 && st.freq > 0;
    if (cyc) { const ph = st.phase + st.freq * (rate - 1) * dt; st.phase = ph - Math.floor(ph); }
    const r = inner.call(sel, dt);
    if (cyc && st.mode === "loco") a.ctl.stride = clamp(a.ctl.stride / rate, 0.5, 1.3);
    return r;
  };
}
