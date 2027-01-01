// A free rusher's steps: quicker and shorter as he gathers to hit, and a
// wider base under him.
//
// Locomotion that takes `inp.gait.cadence` is asked through it. Without
// that input this sits between the animator and its gait chooser and asks
// for more steps a second, which the chooser answers with a shorter stride.
import { clamp, damp } from "../../locomotion/math.js";

export const createSteps = () => ({ rate: 1, hold: false, own: false, on: null, off: new Float64Array(4) });

function hook(a, S) {
  const sel = a.sel, E = a.effort;
  if (S.on === sel || !sel || typeof sel.update !== "function" || !sel.st || !E || !a.ctl) return;
  S.on = sel;
  const inner = sel.update;
  sel.update = function (dt) {
    const rate = S.rate;
    if (!(rate > 1.005) && !S.hold) return inner.call(sel, dt);
    const st = sel.st;
    // Gathering is no stop: he stays on his steps.
    if (S.hold && st.mode === "loco" && st.cool < 0.1) st.cool = 0.1;
    if (S.hold && st.mode === "stop" && a.speed > 1.5 && st.end > st.t) st.end = st.t;
    if (S.own || !(rate > 1.005)) return inner.call(sel, dt);
    if (E.live) {
      const was = E.cadence;
      E.cadence = was * rate;
      try { return inner.call(sel, dt); } finally { E.cadence = was; }
    }
    const cyc = st.mode === "loco" && dt > 0 && st.freq > 0;
    if (cyc) { const ph = st.phase + st.freq * (rate - 1) * dt; st.phase = ph - Math.floor(ph); }
    const r = inner.call(sel, dt);
    if (cyc && st.mode === "loco") a.ctl.stride = clamp(a.ctl.stride / rate, 0.5, 1.3);
    return r;
  };
}

// Before locomotion steps. `rate` multiplies his steps a second.
export function paceSteps(S, a, inp, rate, hold) {
  const G = inp.gait;
  S.hold = hold; S.rate = rate;
  S.own = !!G && Number.isFinite(G.cadence);
  if (S.own && rate > 1.005) G.cadence = Math.min(1.5, G.cadence * rate);
  if (hold || (rate > 1.005 && !S.own)) hook(a, S);
}

// Sets each foot `wide` rig units further out along the chest's left
// (lx, ly on the field). A foot moves over only while it is off the turf,
// so planted feet stay put. Writes rig-space offsets to `out`.
export function spreadSteps(S, a, frame, lx, ly, wide, dt, fresh, out) {
  const F = a && a.body && a.body.feet, O = S.off;
  if (!F || !F[0] || !F[1]) { out[0] = out[1] = out[2] = out[3] = 0; return; }
  const c = Math.cos(frame.face), s = Math.sin(frame.face);
  for (let i = 0; i < 2; i++) {
    const f = F[i], g = (i ? -1 : 1) * wide, n = i * 2;
    const gx = lx * g, gy = ly * g;
    if (fresh) { O[n] = gx; O[n + 1] = gy; }
    else if (!f.on && dt > 0) {
      // Near the turf it moves slowly, in the air quickly.
      const k = damp(0.025, dt * (0.25 + 0.75 * clamp((f.qh || 0) / 0.06, 0, 1)));
      O[n] += (gx - O[n]) * k; O[n + 1] += (gy - O[n + 1]) * k;
    }
    out[n] = -O[n] * s + O[n + 1] * c; out[n + 1] = O[n] * c + O[n + 1] * s;
  }
}
