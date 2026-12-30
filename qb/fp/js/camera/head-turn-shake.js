// Camera shake while the head turns on a play fake (head-turn.js).
//
// The shake feel.js keeps goes on as if the head had not turned. The unseen
// tag board is laid out with it (head-turn-tags.js), so the controls decide
// as they would with the turn off, and it is what is drawn once the head is
// home. Meanwhile a second shake feels his motion the way the head is drawn.
// The drawn camera takes that one as the head leaves and gives it back over
// the last stretch home, so nothing jumps at either end.
import { CHANNELS, createShake, stepShake } from "./shake.js";
import { DEG, smooth, wrap } from "./track.js";

const FROM = 4 * DEG; // off home, where the second shake starts to show
const FULL = 45 * DEG; // and where it alone is drawn

// Starts `twin` where `body` stands before the snap's first step.
function start(twin, body, view, s, ctx) {
  stepShake(twin, view, s, ctx, 0, true);
  if (!twin.live) return;
  for (const k of ["on", "gain", "room", "pace", "was", "wasSim", "seen", "yaw", "pitch", "want", "ax", "ay", "vx", "vy", "simT"]) twin[k] = body[k];
  for (const k of ["since", "turn", "tip", "effort"]) twin.i[k] = body.i[k];
  for (const c of CHANNELS) twin.out[c] = body.out[c];
}

// Steps `body` in place of stepShake while a turn is under way.
export function stepTurnedShake(f, view, s, ctx, dt, cut) {
  const body = f.body, h = f.turn;
  const T = (f.twin ||= { of: null, body: createShake(), drawn: { live: true, out: {} }, k: 0 });
  if (T.of !== h.play) {
    T.of = h.play;
    if (body.live && body.of === (s.offense || s) && !cut) start(T.body, body, view, s, ctx);
    else T.body.live = false;
  }
  stepShake(body, view, s, ctx, dt, cut);
  stepShake(T.body, view, s, ctx, dt, cut, h.off);
  const k = (T.k = body.live && T.body.live ? smooth((Math.abs(wrap(h.off)) - FROM) / (FULL - FROM)) : 0);
  if (k > 0) for (const c of CHANNELS) T.drawn.out[c] = body.out[c] + (T.body.out[c] - body.out[c]) * k;
}

// The shake to draw.
export function drawnShake(f) {
  const T = f.twin;
  return T && T.k > 0 && f.turn.live && T.of === f.turn.play && f.body.live ? T.drawn : f.body;
}
