// Where the quarterback's hands and the back's meet on the ball in a
// shotgun exchange seen from the eyes. The back's layer (back.js) leaves
// one of these on the back it poses. The quarterback's hands
// (layers/eyes.js, eyes/give.js) read it: they put the ball a little
// further out toward him and stay on it while he draws it in, so that it
// never crosses the gap between them alone.
import { clamp, smooth } from "../locomotion/math.js";

export const MEET = Object.freeze({
  out: 0.3, low: 0.18, // furthest the quarterback puts the ball out beyond his usual reach, in his arm lengths
  share: 0.5, // share of the way to the back's pocket he covers
  carry: 0.22, // seconds the back takes to draw the ball in
  stay: 0.08, // seconds the quarterback's hands stay on it
  follow: 0.6, // furthest they follow it, in arm lengths
});

// `at`: where the back would take the ball, in the world. `w`: how far
// the quarterback reaches toward it. `takes`: the back's hands are on the
// ball. `held`: he has it from the very spot it was let go.
export const createMeet = () => ({ on: false, takes: false, held: false, w: 0, at: [0, 0, 0], d: [0, 0, 0], fresh: true });

export const meetOf = (man) => (man && man.meet && man.meet.on ? man.meet : null);
// Whether the back takes the ball from where it was let go.
export const takes = (man) => !!meetOf(man) && man.meet.takes;

// Moves the held ball `lay.c` toward the back. `to` is M.at in view space.
export function reachOut(M, lay, to, L, dt) {
  let x = 0, y = 0, z = 0;
  const w = M.on ? M.w : 0;
  if (w > 0 && to[2] > 0.1) {
    x = (to[0] - lay.c[0]) * MEET.share; y = 0; z = Math.max(0, (to[2] - lay.c[2]) * MEET.share);
    const n = Math.hypot(x, y, z), cap = MEET.out * L;
    if (n > cap) { x *= cap / n; y *= cap / n; z *= cap / n; }
    // Down toward his belly, so his arms need not come up to his chest.
    y = clamp(to[1] - lay.c[1], -MEET.low * L, 0.03 * L);
    x *= w; y *= w; z *= w;
  }
  const d = M.d;
  if (M.fresh) { d[0] = x; d[1] = y; d[2] = z; M.fresh = false; }
  else {
    const most = 3 * L * dt;
    d[0] += clamp(x - d[0], -most, most); d[1] += clamp(y - d[1], -most, most); d[2] += clamp(z - d[2], -most, most);
  }
  lay.c[0] += d[0]; lay.c[1] += d[1]; lay.c[2] += d[2];
  // The shoulders come along under the picture.
  lay.body[0] += (d[0] / L) * 0.8; lay.body[1] += (d[1] / L) * 0.5; lay.body[2] += (d[2] / L) * 0.9;
}

// The same push, kept on the layout the ball left.
export function keptOut(M, lay, L) {
  const d = M.d;
  lay.c[0] += d[0]; lay.c[1] += d[1]; lay.c[2] += d[2];
  lay.body[0] += (d[0] / L) * 0.8; lay.body[1] += (d[1] / L) * 0.5; lay.body[2] += (d[2] / L) * 0.9;
}

// After the exchange the hands go with the ball for a moment. `p`, `from`
// in view space; `chase` is what they have moved.
export function stayOn(chase, p, from, L, since, dt, begun) {
  const hold = begun ? 1 - smooth(MEET.stay, MEET.stay + 0.05, since) : 1;
  if (hold <= 0) return chase;
  let x = p[0] - from[0], y = p[1] - from[1], z = p[2] - from[2];
  const n = Math.hypot(x, y, z), cap = MEET.follow * L;
  if (n > cap) { x *= cap / n; y *= cap / n; z *= cap / n; }
  const most = 12 * L * dt * hold;
  if (!begun) chase[0] = chase[1] = chase[2] = 0;
  chase[0] += clamp(x - chase[0], -most, most); chase[1] += clamp(y - chase[1], -most, most); chase[2] += clamp(z - chase[2], -most, most);
  return chase;
}

// The shoulders go after the hands that stay on the ball.
export function leanAfter(lay, chase, L, since) {
  const k = 1 - smooth(0.15, 0.35, since);
  lay.body[0] += (chase[0] / L) * 0.2 * k; lay.body[2] += (Math.max(0, chase[2]) / L) * 0.6 * k;
}
