// The rhythm of a double team, shared by the pair solver and the second
// blocker in layers/runblock.js. It is read off the game clock and the
// defender's id alone, so both agree and replays match.
//
// The two blockers take turns shoving. Now and then the other joins in
// for a drive together, or the defender digs back between turns.
import { hash, smooth, clamp, wrap } from "../../math.js";

export const TANDEM = {
  beat: 0.34, // seconds a turn lasts
  // How far the group is turned off the quarterback's line of sight.
  open: 0.4,
  // Shoulders of the two blockers apart, and how far the second stands
  // round the defender, and how far his hips stay from the defender's chest.
  apart: 0.92, round: 0.5, room: 1.08,
};

export const createTandem = () => ({ lead: 0, mate: 0, both: 0, back: 0, n: 0, u: 0, kind: 0 });
export const tandemSeed = (id) => (hash(`tandem|${id}`) % 997) / 997;

// One shove: thrown in quickly, held, and let down.
const shove = (u) => (u <= 0 || u >= 1.3 ? 0 : u < 0.4 ? smooth(u / 0.4) : 1 - smooth((u - 0.6) / 0.7));
const lot = (n, seed) => { const v = Math.sin(n * 12.9898 + seed * 78.233) * 43758.5453; return v - Math.floor(v); };

// Fills `T` for game time `t`. `lead`, `mate`: how hard each blocker is
// shoving, 0..1. `both`: the two driving together. `back`: the defender
// fighting back.
export function tandemAt(T, t, seed) {
  const c = Math.max(0, t) / TANDEM.beat + seed * 4 + 2, n = Math.floor(c), u = c - n;
  T.n = n; T.u = u; T.kind = n & 1; T.lead = T.mate = T.both = T.back = 0;
  for (let j = n - 1; j <= n; j++) {
    const w = shove(c - j) * (0.85 + 0.3 * lot(j, seed)), r = j % 5;
    if (j & 1) T.mate += w; else T.lead += w;
    if (r === 2) { T.both += w; if (j & 1) T.lead += 0.6 * w; else T.mate += 0.6 * w; }
    if (r === 4) T.back += w;
  }
  return T;
}

// The turn that opens a double team at (x, y) to an eye at (ex, ey).
// `side` is +1 when the second blocker stands to the left of the first.
// The group turns so that the defender shows past the first blocker.
export function tandemTurn(ex, ey, x, y, side) {
  const dx = x - ex, dy = y - ey, d = Math.sqrt(dx * dx + dy * dy);
  if (d < 1.5 || !side) return 0;
  const off = wrap(Math.PI / 2 - Math.atan2(dy, dx));
  const far = 1 - smooth((d - 14) / 10), on = 1 - smooth((Math.abs(off) - 0.7) / 0.6);
  return clamp(side * TANDEM.open - off, -0.55, 0.55) * far * on;
}
