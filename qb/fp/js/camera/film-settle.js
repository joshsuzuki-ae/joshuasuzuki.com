// Shaping for the All-22 replay's baked path: a steady line across the
// field, and a stop on the last frame.
import { clamp, smooth, blur, sampleAt } from "./replay-tape.js";

// The nearest path to a[i0..] that goes only one way between its two ends,
// which stay where they are.
function oneWay(a, i0) {
  const n = a.length - 1;
  const s = a[n] >= a[i0] ? 1 : -1;
  const lo = s * a[i0];
  const hi = s * a[n];
  const sum = [];
  const len = [];
  for (let i = i0; i <= n; i++) {
    let v = s * a[i];
    let c = 1;
    while (sum.length && sum[sum.length - 1] / len[len.length - 1] > v / c) {
      v += sum.pop();
      c += len.pop();
    }
    sum.push(v);
    len.push(c);
  }
  const out = Float64Array.from(a);
  let i = i0;
  for (let b = 0; b < sum.length; b++) for (let j = 0; j < len[b]; j++) out[i++] = s * clamp(sum[b] / len[b], lo, hi);
  return out;
}

// Takes the doubling back out of the sideways path `a` from sample `i0` on.
// The whole run is known, so where the man with the ball cuts one way and
// comes back the path holds its line and lets him move inside the picture.
// `slack[i]` is how many yards it may leave him off his usual place; a cut
// wider than that is followed part of the way. The end stays put.
export function steady(a, i0, slack, hz) {
  const n = a.length - 1;
  if (i0 < 0 || n - i0 < 4) return a;
  const flat = oneWay(a, i0);
  const off = new Float64Array(a.length);
  let most = 0;
  for (let i = i0; i <= n; i++) {
    off[i] = flat[i] - a[i];
    most = Math.max(most, Math.abs(off[i]) / Math.max(0.1, slack[i]));
  }
  if (most < 1e-3) return a;
  const k = Math.min(1, 1 / most);
  const soft = blur(off, 0.3 * hz);
  const out = Float64Array.from(a);
  for (let i = 0; i < n; i++) out[i] = a[i] + k * soft[i] * smooth((n - i) / (0.5 * hz));
  return out;
}

// Brings paths that move together to rest on their last sample, where they
// ended before. Over the last `time` seconds they gain a little ground
// early and give it back as they slow, by the gentlest correction that
// ends still. The ground gained stays within `most`; what a fast finish
// needs beyond that is left untravelled.
export function settle(paths, hz, time = 4, most = 4) {
  const n = paths[0].length - 1;
  let w = Math.min(n, Math.round(time * hz));
  if (w < 6) return paths;
  const speed = paths.map((a) => (3 * a[n] - 4 * a[n - 1] + a[n - 2]) / 2);
  const pace = Math.hypot(...speed);
  if (pace < 1e-9) return paths;
  // Only over the stretch in which the path has been heading this way.
  let run = 0;
  while (run < w) {
    const i = n - run;
    let along = 0;
    for (let q = 0; q < paths.length; q++) along += (paths[q][i] - paths[q][i - 1]) * speed[q];
    if (along <= 0) break;
    run++;
  }
  w = clamp(run, Math.min(w, Math.round(2.5 * hz)), w);
  // The correction peaks near 0.186 of the ground covered at full pace.
  const keep = Math.min(1, most / (0.186 * pace * w));
  return paths.map((a, q) => {
    const v = speed[q] * w;
    const short = 0.2 * (1 - keep) * v;
    const out = Float64Array.from(a);
    for (let j = 1; j <= w; j++) {
      const u = j / w;
      const c = u * u * u;
      out[n - w + j] = a[n - w + j] + v * c * (1 - u) * (4 - 3 * u) - short * c * (10 - 15 * u + 6 * u * u);
    }
    return out;
  });
}

// sampleAt(), except that the curve into the last sample arrives level.
export function sampleTo(a, x) {
  const n = a.length - 1;
  if (n < 2 || x <= n - 1) return sampleAt(a, x);
  const k = clamp(x - (n - 1), 0, 1);
  const p1 = a[n - 1];
  const p2 = a[n];
  const m = (p2 - a[n - 2]) / 2;
  return p1 + (p2 - p1) * k * k * (3 - 2 * k) + m * k * (1 - k) * (1 - k);
}
