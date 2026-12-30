// How ribbon boards and wall padding are laid along the bowl.
import { bays, pieces, runAt } from "./bowl.js";
import { signUV, ribbonRun, aspect } from "./signs.js";

export function signParts({ arc, ex, signs, live, rnd, seed, M, liveEx }) {
  let ribbonI = seed % 10, padI = seed;
  // A ribbon board along the bowl, the only face there.
  const ribbon = (t0, t1, d, z0, z1, { gain = 0.95, pick, game = true } = {}) => {
    const h = z1 - z0, full = h * 16;
    const run = (a, b) => {
      if (b - a < 0.05) return;
      // Ribbons read against the direction of t.
      let e = b;
      for (const { share, uv } of ribbonRun(runAt(a, b, d) / full, () => (pick ? pick(ribbonI++) : ribbonI++), () => ribbonI++)) {
        const s = Math.max(a, e - share * (b - a));
        arc(signs, s, e, d, z0, z1, uv, ex(M.ribbon, gain, rnd()), s * 2);
        e = s;
      }
    };
    for (const p of pieces(t0, t1)) {
      // The middle of each straight run shows the score.
      if (game && !p.curved && p.len > full * 1.5) {
        const m = (p.a + p.b) / 2;
        arc(live, m - full / 2, m + full / 2, d, z0, z1, [0, 0, 1, 1], liveEx("ribbon"));
        run(p.a, m - full / 2); run(m + full / 2, p.b);
      } else run(p.a, p.b);
    }
  };
  // Cushions along the foot of the field wall.
  const padding = (a, b, padH, order, led) => {
  for (const s of bays(a, b, 0, padH * aspect("pad"))) {
    const k = s.w / (padH * aspect("pad")), end = s.leg === 2 || s.leg === 6;
    let i = order[padI++ % order.length];
    if (end && s.n > 1) i = s.k === 0 ? 1 : s.k === 1 ? 4 : 2;
    arc(signs, s.a, s.b, 0, 0, padH, k < 0.7 ? signUV("pad", 0, 0, k) : signUV("pad", i), ex(M.print, led ? 0.25 : 0.04));
  }
  };
  return { ribbon, padding };
}
