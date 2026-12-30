// How ribbon boards and wall padding are laid along the bowl.
import { pieces, runAt } from "./bowl.js";
import { signUV, ribbonRun, aspect } from "./signs.js";

// Team, sponsor and cheer panels take turns.
const RIBBONS = [0, 1, 3, 2, 4, 7, 5, 6, 8, 9];
const PADS = [1, 2, 3, 4, 5, 7, 6, 0, 1, 4, 6, 2, 5, 0, 3, 7];

// Fills padding `k` panels long in whole cushions (four to a panel), so
// words keep their shape. `next` gives the panel to show; `fill` a
// wordless one for what is left over. Returns [{ share, uv }].
export function padRun(k, next, fill, lead) {
  const n = Math.max(1, Math.round(k * 4)), out = [];
  if (k < 0.15) return [{ share: 1, uv: signUV("pad", 0, 0, Math.max(k, 0.01)) }];
  let whole = Math.floor(n / 4);
  if (lead && whole && whole % 2 === 0) whole--; // an odd count centers the lead
  const spare = n - whole * 4;
  const plain = (c) => { for (; c > 0; c -= 4) { const q = Math.min(4, c); out.push({ share: q / n, uv: signUV("pad", fill(), 0, q / 4) }); } };
  const front = Math.floor(spare / 2);
  plain(front);
  for (let j = 0; j < whole; j++) out.push({ share: 4 / n, uv: signUV("pad", lead ? lead(j, whole) : next()) });
  plain(spare - front);
  return out;
}

export function signParts({ arc, ex, signs, live, rnd, seed, M, liveEx }) {
  let ribbonI = seed % 10, turnI = seed, padI = seed, fillI = seed;
  // Lays a run of pieces from b back to a: signs read against t.
  const lay = (run, a, b, d, z0, z1, e) => {
    let end = b;
    run.forEach(({ share, uv }, j) => {
      const s = j === run.length - 1 ? a : Math.max(a, end - share * (b - a));
      arc(signs, s, end, d, z0, z1, uv, e(), s * 2);
      end = s;
    });
  };
  // A ribbon board along the bowl, the only face there.
  const ribbon = (t0, t1, d, z0, z1, { gain = 0.95, pick, game = true } = {}) => {
    const full = (z1 - z0) * 16;
    const run = (a, b) => {
      if (b - a < 0.05) return;
      lay(ribbonRun(runAt(a, b, d) / full, () => (pick ? pick(ribbonI++) : RIBBONS[ribbonI++ % 10]), () => turnI++), a, b, d, z0, z1, () => ex(M.ribbon, gain, rnd()));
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
    const list = !order || order.join() === "0,1,0,3,2,0,4,0,6,5,0,7" ? PADS : order, e = ex(M.print, led ? 0.25 : 0.04);
    const next = () => list[padI++ % list.length], fill = () => [0, 2, 4, 7][fillI++ % 4];
    for (const p of pieces(a, b)) {
      const k = p.len / (padH * aspect("pad")), end = (p.leg === 2 || p.leg === 6) && p.len > 20;
      // Behind the end zone the home name leads, mirrored about the middle.
      const lead = end ? (j, n) => [1, 4, 7][Math.min(2, Math.abs(j - (n - 1) / 2))] : null;
      lay(padRun(k, next, end ? () => 2 : fill, lead), p.a, p.b, 0, 0, padH, () => e);
    }
  };
  return { ribbon, padding };
}
