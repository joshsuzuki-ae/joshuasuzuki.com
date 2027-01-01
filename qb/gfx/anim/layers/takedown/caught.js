// A man hit as he catches the ball. The tackle has all of his body from
// its first frame, but the catch's hold (catch/catcher.js) expects to be
// told of it gradually: told at once, his hands jump. So that hold alone
// is shown the share coming on over a moment.
import { holdCatch } from "../catch/catcher.js";

const RAMP = 0.25; // seconds

export function createCaught() {
  let who = null, t = RAMP, whole = 1, share = 0, under = null;
  const below = () => {
    who.owned = whole;
    try { under(); } finally { who.owned = share; }
  };
  return {
    reset() { who = null; t = RAMP; },
    // Whether the catch's hold was run here.
    hold(m, F, dt, size, usual) {
      const C = m.catcher;
      if (!C || C.mode !== "held" || !m.intent.ball.on) return false;
      if (m.cut || F.cut || F.rewound) { who = m; t = RAMP; return false; }
      if (m !== who) { who = m; t = 0; }
      if (t >= RAMP) return false;
      const u = t / RAMP;
      whole = m.owned; share = whole * u * u * (3 - 2 * u); under = usual;
      t += dt;
      C.into = null; // the tuck ends in the tackle's own hold
      m.owned = share;
      try { return !!holdCatch(C, m, F, dt, size, below); } finally { m.owned = whole; under = null; }
    },
    // Nobody is in a tackle now.
    idle(m) { if (m === who && !(m.owned > 0)) { who = null; t = RAMP; } },
  };
}
