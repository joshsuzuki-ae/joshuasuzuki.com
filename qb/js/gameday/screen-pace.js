// Screens on the measured bodies and clock (state.screen.kind). Everyone
// on them moves at a lower pace than before, so the pace from which a man
// counts as running comes down with it.

// Whether this snap's screen is run on the measured bodies.
export const measuredScreen = (state) => state.physics === 2 && !!state.screen && !!state.screen.kind;

// Yards a second from which a back going to his block is drawn running.
// (He tops out near 5 there, where he used to near 7.)
export const SCREEN_WAY = 3.5;

const diff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const DOWNFIELD = Math.PI / 2;

// The way a released lineman with nobody to block turns on such a screen,
// or null to stay as he was. He carries the drift of his set for half a
// second and turns at a lineman's rate, so while he drifts he opens toward
// the side the screen goes to, and he comes right round by way of
// downfield. `was`: how he faces now.
export function convoyFace(p, state, was) {
  const sc = state.screen;
  const since = sc.releasedAt != null ? state.t - sc.releasedAt : Infinity;
  const vx = p.vx || 0, vy = p.vy || 0;
  const sp = Math.hypot(vx, vy);
  let to;
  if (since < 0.8 && (sp < 1.5 || vy < 0)) to = DOWNFIELD - sc.side * 1.3;
  else if (sp > 0.8) to = Math.atan2(vy, vx);
  else return null;
  const round = Math.abs(diff(to, was)) > 2.2 && Math.abs(diff(DOWNFIELD, was)) > 0.6 && Math.abs(diff(DOWNFIELD, to)) > 0.6;
  return round ? DOWNFIELD : to;
}
