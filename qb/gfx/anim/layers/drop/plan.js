// A drop laid out before it is taken: when each foot lands and where, and
// how the body turns, rises and settles over those steps. Pure functions of
// what read.js knows, so a cut into the middle finds the same drop.
//
// Lengths inside are in body units (`u` yards each). `a` runs along the
// drop, backward; `c` runs across it toward the side his chest opens to.
import { clamp, lerp, smooth } from "../../locomotion/math.js";
import { alongAt, speedAt, timeAt, chance, vary } from "./read.js";

const DOWNFIELD = Math.PI / 2;
const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

export const CADENCE = { gun: 3.7, under: 3.65 };
// The set he finishes in: back foot behind his spot, front foot ahead,
// with room left to stride into a throw.
export const BASE = { back: 0.31, front: 0.27, wide: 0.11, hip: 1.05, chest: 0.8 };

// Where foot i stands in the set about (x, y) on `line`: [x, y, yaw].
export function setSpot(i, x, y, line, u, o = [0, 0, 0], wide = 1) {
  const c = Math.cos(line), s = Math.sin(line), f = (i ? -BASE.back : BASE.front) * wide * u, l = (i ? -BASE.wide : BASE.wide) * u;
  o[0] = x + f * c - l * s; o[1] = y + f * s + l * c; o[2] = line - BASE.hip + (i ? -0.22 : 0.62);
  return o;
}
// Where foot i stands before the snap.
export function stanceSpot(i, x, y, under, k, o = [0, 0, 0]) {
  const sg = i ? -1 : 1;
  o[0] = x - sg * (under ? 0.22 : 0.23) * k; o[1] = y + sg * (under ? 0.04 : 0.08) * k; o[2] = DOWNFIELD + sg * 0.2;
  return o;
}

// ---- How many steps, and when.
function pace(R, B, V, n, I0, W) {
  // Best first and last plant for n plants.
  let best = null;
  const m = n - 1;
  for (let li = -2; li <= 4; li++) {
    const L = W.L + li * 0.04;
    for (let fi = 0; fi <= 12; fi++) {
      const F = lerp(W.Flo, W.Fhi, fi / 12), I = (L - F) / m;
      if (I < 0.19 || I > 0.42) continue;
      const stride = (B(L) - B(F)) / m;
      let cost = 40 * Math.log(I / I0) ** 2 + 6 * (F - W.F) ** 2 + 14 * (L - W.L) ** 2;
      cost += 20 * Math.max(0, stride - W.long) ** 2 + 20 * Math.max(0, W.short - stride) ** 2;
      // The front foot's last plant should reach about where it will stand.
      if (n % 2 === 1) cost += 5 * Math.min(0.4, Math.max(0, W.D - BASE.front - B(L - I) - W.reach)) ** 2;
      // Nor does the last plant land further out than the leg reaches.
      cost += 12 * Math.min(0.3, Math.max(0, W.D + BASE.back - B(L) - 0.6)) ** 2;
      if (!best || cost < best.cost) best = { n, F, L, I, stride, cost };
    }
  }
  return best;
}

function choose(R, B, V, u) {
  const P = R.path, D = P.D / u, peak = P.peak / u, seed = R.seed;
  const I0 = (1 / (R.under ? CADENCE.under : CADENCE.gun)) * (1 + vary(seed, 1, 0.03));
  const go = R.start;
  // The last plant lands with a little drift still to come.
  const drift = clamp((R.under ? 0.09 : 0.07) * peak, 0.08, 0.4);
  let L = timeAt(P, (D - drift) * u);
  L = clamp(L, Math.min(R.end - 0.25, P.stop - 0.3), Math.max(R.end + 0.12, go + 0.3));
  L = Math.min(L, P.stop);
  L += vary(seed, 2, 0.02);
  // The first plant: soon after he sets off, before the standing foot is spent.
  const Flo = Math.max(go + 0.17, R.from ? go + 0.2 : 0.2);
  const spent = timeAt(P, (R.from ? 0.75 : 0.95) * u);
  const Fhi = Math.max(Flo + 0.02, Math.min(spent, go + 0.5, L - 0.2));
  let F = R.from ? go + 0.26 : R.under ? go + 0.36 : Math.max(go + 0.26, Math.min(R.snap + 0.28, go + 0.4));
  F = clamp(F + vary(seed, 3, 0.03), Flo, Fhi);
  const W = { L, F, Flo, Fhi, D, long: R.under || R.from ? 1.45 : 1.05, short: 0.3, reach: 0.5 };

  let want = R.steps;
  if (!want) {
    const byTime = Math.round((L - F) / I0) + 1, byLen = Math.round(D / (R.under || R.from ? 1.05 : 0.62));
    want = clamp(Math.round(lerp(byTime, byLen, 0.4)), 1, 9);
    if (want > 2 && want % 2 === 0) want += (L - F) / I0 + 1 > want ? 1 : -1;
  }
  // One step back, and the front foot comes after it.
  const short = () => {
    const F1 = clamp(Math.max(timeAt(P, (D - 0.2) * u), Flo + 0.05), Flo, Math.max(Flo, R.end + 0.05));
    return { n: D < 0.4 ? 1 : 2, want, F: F1, L: D < 0.4 ? F1 : F1 + I0, I: I0, I0, W };
  };
  if (want <= 2 && D < 1.7) return short();
  // An even count ends on a settling step of the front foot.
  const odd = want % 2 ? want : want - 1, tail = want % 2 ? 0 : 1;
  if (tail) W.L -= I0 * 0.6;
  let best = null;
  for (const dn of [0, -2, 2, -4, 4]) {
    const n = odd + dn;
    if (n < 3 || n > 11) continue;
    const r = pace(R, B, V, n, I0, W);
    if (!r) continue;
    r.cost += Math.abs(dn) * 0.6;
    if (!best || r.cost < best.cost) best = r;
  }
  if (!best) {
    if (L - Flo < 0.4) return short();
    const n = clamp(2 * Math.round((L - F) / I0 / 2) + 1, 3, 11);
    best = { n, F, L, I: (L - F) / (n - 1), stride: (B(L) - B(F)) / (n - 1) };
  }
  return { ...best, want, tail, I0, W };
}

function styleOf(R, T, D) {
  if (R.style) return R.style;
  const r = chance(R.seed, 7);
  if (R.from || R.fake) return "crossover";
  if (T.n < 3) return "shuffle";
  // Feet cannot meet and part over ground covered this fast.
  if (T.stride > 0.95) return "crossover";
  if (R.under) return r < (T.n >= 5 ? 0.85 : 0.5) ? "crossover" : "shuffle";
  return T.n >= 5 && r < 0.4 ? "crossover" : "shuffle";
}

// ---- The plan.
// R from readDrop(); k the figure's scale; size the leg length over 1.03.
export function planDrop(R, k, size = 1) {
  const P = R.path, u = k * size, seed = R.seed;
  const B = (t) => alongAt(P, t) / u, V = (t) => Math.max(0, speedAt(P, t) / u);
  const D = P.D / u, peak = P.peak / u;
  const T = choose(R, B, V, u), n = T.n, style = styleOf(R, T, D);
  const cross = style === "crossover", pedal = style === "backpedal";

  // Which front-foot steps cross. From shotgun usually the last one,
  // sometimes the one before as well.
  const crosses = new Array(n).fill(false);
  if (cross) {
    const both = R.under || R.from || n < 5 || chance(seed, 8) < 0.4 || T.stride > 0.85;
    for (let i = 1; i < n; i += 2) crosses[i] = both || i === n - 2;
  }

  // Times of the plants.
  const t = new Array(n);
  if (n === 1) t[0] = T.L;
  else {
    const w = [];
    for (let i = 1; i < n; i++) {
      let x = 1 + vary(seed, 20 + i, 0.04);
      // A shuffle gathers quickly and reaches a little longer.
      if (!cross && !pedal && n > 2) x *= i % 2 ? 0.95 : 1.05;
      // The last gather comes late and the last reach soon after it.
      if (i === n - 2 && n > 2 && !crosses[i] && !pedal) x *= 1.1;
      if (i === n - 1 && n > 2) x *= crosses[i - 1] || pedal ? 0.96 : 0.88;
      w.push(x);
    }
    const sum = w.reduce((p, q) => p + q, 0);
    t[0] = T.F;
    for (let i = 1; i < n; i++) t[i] = t[i - 1] + ((T.L - T.F) * w[i - 1]) / sum;
  }
  const foot = (i) => (i % 2 ? 0 : 1);

  // How far open the hips go.
  const deep = smooth(1, 5, D);
  const open = pedal ? 0.55 : cross ? lerp(1.55, 1.8, deep) : lerp(1.25, 1.42, deep);
  const hipOpen = open + vary(seed, 4, 0.06);
  const chestOpen = pedal ? 0.4 : clamp(hipOpen - (cross ? 0.5 : 0.22), 1.0, 1.3) + vary(seed, 5, 0.05);

  // Reach of each foot ahead of and behind the hips along the drop.
  const ahead = (f, x) => (f ? 0.58 : x ? 0.52 : 0.42), behind = (f, x) => (f ? (x ? 0.5 : 0.4) : x ? 0.58 : 0.62);
  const wide = 1 + vary(seed, 6, 0.06);
  let endR = D + BASE.back * wide, endL = D - BASE.front * wide;

  // Contact time and place of each plant.
  const g = new Array(n).fill(0), a = new Array(n).fill(0), c = new Array(n).fill(0);
  const gap = 0.14 + vary(seed, 9, 0.03);
  const lastR = n % 2 ? n - 1 : n - 2, lastL = n % 2 ? n - 2 : n - 1;
  const contact = (i, budget) => clamp(budget / Math.max(V(t[i] + 0.06), 0.3), 0.1, Math.min(0.34, (i < n - 1 ? t[i + 1] - t[i] : T.I) * 1.15));
  const gathers = (i) => i > 0 && !foot(i) && !crosses[i] && !pedal;
  // A gather that would leave the foot out of reach has to cross.
  if (!pedal) for (let i = 1; i < n - 1; i += 2) if (!crosses[i] && B(t[i + 1]) - B(t[i - 1]) > 1.6) crosses[i] = true;

  for (let i = 0; i < n; i++) {
    const f = foot(i), b = B(t[i]), x = f ? cross || crosses[i - 1] || crosses[i + 1] : crosses[i];
    g[i] = contact(i, x ? 0.74 : f ? 0.7 : 0.55);
    const mid = B(t[i] + g[i] / 2);
    if (i === lastR) { a[i] = clamp(endR, b - 0.1, b + 0.62); endR = a[i]; endL = Math.min(endL, endR - 0.5); continue; }
    if (i === lastL) {
      if (n === 2) { a[i] = endL; continue; }
      let want = endL;
      // The last gather takes the spot the back foot has just left.
      if (gathers(i)) want = Math.min(want, a[i - 1] + 0.18);
      else if (x) want = Math.max(want, Math.min(a[i - 1] + 0.15, b + 0.4));
      a[i] = clamp(want, b - 0.4, b + (gathers(i) ? 0.45 : ahead(0, x)));
      continue;
    }
    let p;
    if (pedal) p = mid + 0.05;
    else if (!f ? x : crosses[i + 1]) p = mid + (f ? 0.05 : 0.02);
    else p = f ? Math.max(mid + 0.25, b + 0.45) : b - 0.02;
    p += vary(seed, 40 + i, 0.03);
    // The reach before the last gather goes long, so the gather lands near home.
    const far = f && i === lastL - 1 && gathers(lastL);
    if (far) p = Math.max(p, endL - 0.18);
    if (f && i > 0) p = Math.max(p, a[i - 1] + 0.3);
    if (!f && i > 0 && !pedal) p = x ? Math.max(p, a[i - 1] + 0.22) : Math.min(p, a[i - 1] - gap * 0.5);
    a[i] = clamp(p, b - (f ? 0.2 : 0.4), b + ahead(f, x) + (far ? 0.04 : 0));
  }
  // Left a little long, the front foot stays and the base is a little wide.
  if (lastL >= 0 && n > 2 && !T.tail) {
    const miss = endL - a[lastL];
    if (miss > 0) { endR -= Math.min(0.06, miss * 0.4); a[lastR] = endR; }
  }
  // No plant stands on past what the leg can hold.
  for (let i = 0; i < n; i++) {
    const f = foot(i), lim = a[i] + behind(f, f ? cross : crosses[i]);
    if (B(t[i] + g[i]) > lim) g[i] = Math.max(0.08, timeAt(P, lim * u) - t[i]);
  }

  // Across the drop.
  for (let i = 0; i < n; i++) {
    const f = foot(i);
    if (pedal) c[i] = f ? 0.16 : -0.16;
    else if (f) c[i] = crosses[i + 1] || crosses[i - 1] ? -0.1 : 0.1;
    else c[i] = crosses[i] ? 0.15 : -0.13;
    c[i] += vary(seed, 60 + i, 0.025);
  }
  // After a crossover the feet finish nearer in line, so the legs need
  // not unwind through each other.
  const crossedEnd = lastL >= 0 && crosses[lastL];
  c[lastR] = crossedEnd ? 0.04 : BASE.wide;
  if (lastL >= 0) c[lastL] = crossedEnd ? -0.02 : -BASE.wide;

  // ---- Body turn over time.
  const t0 = R.from ? R.start - 0.2 : R.under ? Math.max(0.04, R.start - 0.12) : Math.max(R.start - 0.06, Math.min(R.snap - 0.12, R.start + 0.05));
  const build = clamp((t[n - 1] - t0) * 0.5, 0.3, R.under ? 0.7 : 0.5);
  const tEnd = t[n - 1];
  const closeFrom = tEnd - Math.min(0.4, T.I * 1.4), closeTo = tEnd + 0.4;
  const hipAt = (tt) => {
    const o = ease((tt - t0) / build) * 0.75 + 0.25 * ease((tt - t0) / (build * 0.5));
    return lerp(o * hipOpen, BASE.hip, ease((tt - closeFrom) / (closeTo - closeFrom)));
  };
  const chestAt = (tt) => {
    const lag = 0.05, s0 = R.under || R.from ? t0 + lag : Math.max(t0 + lag, R.snap - 0.06);
    const o = ease((tt - s0) / build);
    return lerp(o * chestOpen, BASE.chest, ease((tt - closeFrom) / (closeTo - closeFrom)));
  };

  // ---- Into the world.
  const cx = -P.uy, cy = P.ux; // across, toward the chest
  const skew = Math.atan2(P.uy, P.ux) + DOWNFIELD; // how far the drop leans off straight back
  const world = (aa, cc) => [P.x0 + (P.ux * aa + cx * cc) * u, P.y0 + (P.uy * aa + cy * cc) * u];

  const from = [stanceSpot(0, P.x0, P.y0, R.under, k), stanceSpot(1, P.x0, P.y0, R.under, k)];
  if (R.from) for (const i of [0, 1]) { const w = world(i ? 0.15 : -0.15, i ? -0.1 : 0.1); from[i] = [w[0], w[1], DOWNFIELD - hipAt(R.start)]; }
  const alongOf = (p) => ((p[0] - P.x0) * P.ux + (p[1] - P.y0) * P.uy) / u;

  const steps = [], prev = [from[0], from[1]], prevI = [-1, -1];
  const fast = smooth(2, 4.8, peak);
  for (let i = 0; i < n; i++) {
    const f = foot(i), x = !f && crosses[i], last = i === lastR, j = prevI[f];
    const w = world(a[i], c[i]);
    const len = hyp2(w, prev[f]) / u;
    let up;
    if (j < 0) {
      const dur = clamp(0.2 + 0.1 * len, 0.22, 0.36);
      up = t[i] - dur;
      // Off the ground before the leg runs out.
      const lim = alongOf(prev[f]) + (f ? 0.4 : 0.5);
      if (B(up) > lim) up = Math.min(up, timeAt(P, lim * u));
      up = Math.max(up, R.from ? R.start : R.under ? 0.06 : 0.08, t[i] - 0.5);
      if (i === 1) up = Math.max(up, Math.min(steps[0].t0 + 0.1, t[i] - 0.18));
      up = Math.min(up, t[i] - 0.16);
    } else {
      up = t[j] + g[j];
      up = clamp(up, t[i] - 0.5, t[i] - 0.17);
      up = Math.max(up, t[j] + 0.07);
    }
    const hip = DOWNFIELD - hipAt(t[i] + 0.05) + skew * 0.5;
    let yaw = f ? hip - 0.18 : x ? hip - 0.25 : hip + 0.3;
    if (last) yaw = DOWNFIELD - BASE.hip - 0.22;
    if (i === lastL) yaw = DOWNFIELD - BASE.hip + (x ? 0.35 : 0.55);
    const kind = last ? "plant" : x ? "cross" : f ? "reach" : pedal ? "reach" : "gather";
    let h = x ? lerp(0.12, 0.17, fast) : f ? lerp(0.09, 0.14, fast) : lerp(0.075, 0.11, fast);
    if (last) h = lerp(0.1, 0.15, fast);
    h = Math.max(0.07, h * clamp(0.6 + len * 0.5, 0.75, 1.1)) * size;
    // The crossing foot swings round in front; the back foot comes through behind.
    let bow = 0;
    if (x) bow = 0.1; else if (f && crosses[i - 1]) bow = -0.1;
    const st = { i, f, t0: up, t1: t[i], to: [w[0], w[1], yaw], h, kind, a: a[i], c: c[i], bx: cx * bow * u, by: cy * bow * u, g: g[i] };
    steps.push(st); prev[f] = st.to; prevI[f] = i;
  }

  // Left long at the stop, the front foot draws in under him as the
  // weight settles. Sooner when it would be left out of reach.
  let settle = null;
  const leftA = lastL >= 0 ? a[lastL] : alongOf(from[0]);
  const miss = endL - leftA;
  if (T.tail || miss > 0.18 || (lastL < 0 && miss > 0.1)) {
    const aa = endL - (T.tail ? 0 : clamp(miss - 0.3, 0.04, 0.1)), w = world(aa, -BASE.wide);
    const dur = T.tail ? 0.24 : clamp(0.2 + miss * 0.15, 0.22, 0.3);
    let up = T.tail ? tEnd + T.I - 0.24 : tEnd + 0.12 + vary(seed, 11, 0.03);
    const lim = leftA + 0.72;
    if (B(up) > lim) up = Math.min(up, timeAt(P, lim * u));
    up = Math.max(up, T.tail ? tEnd - 0.04 : tEnd + 0.03);
    settle = { i: n, f: 0, t0: up, t1: up + dur, to: [w[0], w[1], DOWNFIELD - BASE.hip + 0.62], h: 0.06 * size, kind: "settle", a: aa, c: -BASE.wide, bx: 0, by: 0, g: 0 };
    steps.push(settle);
  }

  const end = world(D, 0);
  return {
    R, P, u, k, size, n, want: T.want, style, steps, from, I: n > 1 ? (t[n - 1] - t[0]) / (n - 1) : T.I, D, peak,
    first: t[0], last: tEnd, done: steps[steps.length - 1].t1, t0, hipOpen, chestOpen, hipAt, chestAt, skew,
    end, times: t, cx, cy, fast, crossed: crosses.filter(Boolean).length,
  };
}
const hyp2 = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

// ---- The body over the steps.
// Fills o: hip, chest (radians off downfield, opening right), h (share of
// standing height), back (body units along the drop), side, lean (toward
// the line), twist, go (0..1 how much he is under way).
export function bodyAt(G, t, o) {
  const { steps, n, times, last, fast } = G;
  o.hip = G.hipAt(t); o.chest = G.chestAt(t);
  const go = smooth(G.t0 - 0.05, G.first, t) * (1 - smooth(last - 0.1, last + 0.3, t));
  o.go = go;
  // Low over each plant, light between them.
  let dip = 0, tw = 0;
  for (let i = 0; i < n - 1; i++) {
    const d = (t - times[i] - 0.05) / (G.I * 0.5);
    if (d > -1.5 && d < 1.5) dip += Math.exp(-d * d * 1.6);
    const e = (t - times[i]) / G.I;
    if (e > -1 && e < 1) tw += (steps[i].f ? -1 : 1) * 0.5 * (1 + Math.cos(Math.PI * e));
  }
  // Weight carries onto the back leg, sinks, and comes back to the middle.
  const s = t - last;
  const sink = smooth(-0.12, 0.14, s) * (1 - smooth(0.2, 0.85, s));
  const rock = smooth(-0.15, 0.16, s) * (1 - smooth(0.25, 0.95, s));
  const amp = lerp(0.016, 0.026, fast);
  o.h = lerp(0.955, lerp(0.97, 0.985, fast), go) + go * amp * (0.45 - dip) - 0.04 * sink;
  o.back = 0.13 * rock * lerp(0.7, 1.1, fast) - 0.03 * smooth(0.5, 1.2, s);
  o.side = 0.018 * tw * go;
  o.twist = (G.style === "crossover" ? 0.1 : 0.05) * tw * go;
  // Nearly upright, a few degrees toward the line; more as he brakes.
  o.lean = 0.045 + 0.1 * sink;
  o.sink = sink;
  return o;
}

// ---- One foot through a step. `A` where it left [x, y, yaw, lift, heel].
export function swingAt(st, A, tx, ty, x, o) {
  const arc = Math.sin(Math.PI * x), soft = arc * arc;
  let e, up, heel;
  switch (st.kind) {
    case "cross":
      // Heel comes up behind, knee drives through, foot reaches down late.
      e = ease((x - 0.03) / 0.95);
      up = Math.sin(Math.PI * Math.pow(x, 0.72)); up = up * 0.55 + up * up * 0.45;
      heel = 0.55 * Math.sin(Math.PI * Math.min(1, x * 1.25)) ** 2;
      break;
    case "plant":
      // Reaches out long and is set down under control.
      e = lerp(ease(x), ease(1 - (1 - x) ** 1.6), 0.6);
      up = Math.sin(Math.PI * Math.pow(x, 0.8)); up *= up * 0.6 + 0.4;
      heel = 0.25 * Math.sin(Math.PI * Math.min(1, x * 1.5)) ** 2;
      break;
    case "settle":
      e = ease(x); up = soft; heel = 0.15 * soft;
      break;
    default:
      e = ease((x - 0.02) / 0.96);
      up = Math.sin(Math.PI * Math.pow(x, 0.85)); up = up * 0.5 + up * up * 0.5;
      heel = 0.35 * Math.sin(Math.PI * Math.min(1, x * 1.3)) ** 2;
  }
  o.x = A[0] + (tx - A[0]) * e + st.bx * soft; o.y = A[1] + (ty - A[1]) * e + st.by * soft;
  let d = st.to[2] - A[2]; d = Math.atan2(Math.sin(d), Math.cos(d));
  o.yaw = A[2] + d * ease(x);
  o.lift = A[3] * (1 - ease(x)) + st.h * up;
  o.heel = lerp(A[4], 0.08, ease(x)) + heel;
  return o;
}
