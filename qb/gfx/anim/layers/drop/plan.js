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
const sq = (x) => x * x, over = (x) => (x > 0 ? x : 0);

export const CADENCE = { gun: 3.7, under: 3.65 };
// The set he finishes in: back foot behind his spot, front foot ahead,
// with room left to stride into a throw. `rest`: how far back his hips sit.
export const BASE = { back: 0.5, front: 0.2, wide: 0.12, hip: 1.25, chest: 1.06, rest: 0.11 };
// At the stop the front foot is left `LONG` further forward, and may be
// left as far as `LONGEST`. The hips sit `SIT` of the way to the back foot.
const LONG = 0.29, LONGEST = 0.4, SIT = 0.7;
// Widest a shuffle's feet part, and the least gap left as they gather.
const WIDE = 1.08, GAP = 0.14;

// Where foot i stands in the set about (x, y) on `line`: [x, y, yaw].
export function setSpot(i, x, y, line, u, o = [0, 0, 0], wide = 1) {
  const c = Math.cos(line), s = Math.sin(line), f = (i ? -BASE.back : BASE.front) * wide * u, l = (i ? -BASE.wide : BASE.wide) * u;
  o[0] = x + f * c - l * s; o[1] = y + f * s + l * c; o[2] = line - BASE.hip + (i ? -0.1 : 0.7);
  return o;
}
// Where foot i stands before the snap.
export function stanceSpot(i, x, y, under, k, o = [0, 0, 0]) {
  const sg = i ? -1 : 1;
  o[0] = x - sg * (under ? 0.22 : 0.23) * k; o[1] = y + sg * (under ? 0.04 : 0.08) * k; o[2] = DOWNFIELD + sg * 0.2;
  return o;
}

// How far each foot reaches ahead of the hips along the drop, and holds
// behind them. r: back foot in a shuffle; g: front foot gathering to it;
// c, x: back and front foot crossing over; p, q: back and front foot
// backpedalling, each on its own track.
const REACH = {
  r: { ahead: 0.66, behind: 0.42 }, g: { ahead: 0.3, behind: 0.6 },
  c: { ahead: 0.58, behind: 0.5 }, x: { ahead: 0.42, behind: 0.62 },
  p: { ahead: 0.6, behind: 0.48 }, q: { ahead: 0.42, behind: 0.62 },
};
const STOP = 0.71; // the last reach of the back foot
// How far one plant may lie beyond the one before.
const SPAN = { rg: [-0.7, -GAP], gr: [0.4, 1.6], cx: [0.12, 1.6], xc: [0.2, 1.6], rx: [0.12, 1.6], cg: [-0.7, -GAP], gc: [0.3, 1.55], xr: [0.2, 1.6], pq: [-0.1, 1.4], qp: [0.25, 1.6] };
const spanOf = (p, q) => SPAN[p + q] || [0.1, 1.5];

// A called screen's clock names a count its path was not fitted to. The
// count it keeps is the one the ground and the time ask for, in body units.
function screenSteps(R, D, T) {
  if (R.steps && R.steps <= 2 && D < 1.6) return R.steps;
  const byTime = (T - (R.under ? 0.4 : 0.35)) * CADENCE.gun + 1, byGround = D / (R.under ? 0.95 : 0.7);
  return clamp(2 * Math.round((lerp(byTime, byGround, 0.6) - 1) / 2) + 1, 3, 9);
}

// ---- Which footwork.
function styleOf(R, D, peak, n, free = false) {
  if (R.style && !free) return { style: R.style, sure: true };
  const r = chance(R.seed, 7);
  if (n < 3) return { style: "shuffle", sure: true };
  if (R.from || R.fake) return { style: D > 2.2 || peak > 2.8 ? "crossover" : "shuffle", sure: false };
  if (R.under) return { style: r < (n >= 5 ? 0.8 : 0.4) ? "crossover" : "backpedal", sure: false };
  if (n < 5) return { style: "shuffle", sure: true };
  return { style: r < 0.4 ? "crossover" : "shuffle", sure: false };
}

// ---- One way of stepping it out.
// m plants from F to E; the back foot's stop is plant `s`. `gv`: how far
// the hips hang back at first and carry on at the end.
function shiftOf(Q, F, L, gv, hold = 0) {
  const go = Q.go;
  return (t) => {
    if (t <= go - 0.1 && !Q.joined) return 0;
    const inn = Q.joined ? smooth(go, go + 0.3, t) : smooth(go - 0.1, Math.max(F, go + 0.2), t);
    const w = gv * lerp(-0.8, 0.6, smooth(F, Math.max(L, F + 0.2), t)) * inn - hold * smooth(L - 0.3, L, t);
    return lerp(w, BASE.rest, smooth(L - 0.05, L + 0.45, t));
  };
}
// The same once the stop is known: the weight is held over the front leg
// as the back leg reaches, goes onto the back leg, and settles.
function stopShift(Q, F, L, gv, hold, sit, up, down) {
  const go = Q.go;
  return (t) => {
    if (t <= go - 0.1 && !Q.joined) return 0;
    const inn = Q.joined ? smooth(go, go + 0.3, t) : smooth(go - 0.1, Math.max(F, go + 0.2), t);
    const w = gv * lerp(-0.8, 0.6, smooth(F, Math.max(L, F + 0.2), t)) * inn - hold * smooth(L - 0.3, L, t);
    return lerp(lerp(w, sit, smooth(L - 0.06, L + 0.2, t)), BASE.rest, smooth(up, down, t));
  };
}

function lay(Q, K, F, E, gv, keep) {
  const { m, s, kinds, feet, wts, sum } = K, { B, V, D } = Q;
  const t = new Array(m), a = new Array(m), g = new Array(m), lo = new Array(m), hi = new Array(m), b = new Array(m), gm = new Array(m), gd = new Array(m);
  t[0] = F;
  for (let i = 1; i < m; i++) t[i] = t[i - 1] + ((E - F) * wts[i - 1]) / sum;
  const I = m > 1 ? (E - F) / (m - 1) : Q.I0;
  const tail = s < m - 1, shuf = K.style === "shuffle";
  // Weight held over the front leg while the back leg reaches for the stop.
  const hold = tail || s === 0 ? 0 : clamp(B(t[s]) + gv * 0.6 + (shuf ? 0.68 : 0.64) - Q.endR, 0, shuf ? 0.22 : 0.2);
  const sh = shiftOf(Q, F, t[s], gv, hold), H = (tt) => B(tt) + sh(tt);
  let cost = 0;

  // The foot left standing pushes off until the first plant is near.
  const fl0 = s === 0 && !Q.joined ? 0.2 : lerp(0.05, 0.16, smooth(1.5, 4.2, V(F)));
  const stand = Q.at[1 - feet[0]];
  cost += 60 * sq(over(H(F - fl0) - stand - 0.64)) + 8 * sq(over(H(F - fl0) - stand - 0.54));

  for (let i = 0; i < m; i++) {
    b[i] = H(t[i]);
    if (i >= s) continue;
    const R = REACH[kinds[i]], dt = t[i + 1] - t[i], v = V(t[i] + dt / 2);
    const fl = lerp(0.04, 0.17, smooth(1.2, 4.2, v));
    gd[i] = clamp(0.8 / Math.max(v, 0.3), 0.12, Math.min(dt * 1.02, 0.34)); gm[i] = Math.max(0.09, Math.min(gd[i], dt - fl));
    hi[i] = b[i] + R.ahead;
    lo[i] = Math.max(b[i] - (feet[i] ? 0.1 : 0.4), H(t[i] + gm[i]) - R.behind);
  }
  // The stop.
  let endR = Math.min(Q.endR, Math.max(b[s] + STOP, Q.endR - 0.12));
  a[s] = endR;
  cost += 200 * sq(over(endR - b[s] - STOP)) + 12 * over(endR - b[s] - STOP) + 10 * sq(over(endR - b[s] - 0.65)) + 10 * sq(over(b[s] + 0.1 - endR));
  if (s > 0 && !tail) cost += 20 * sq(over(b[s] + 0.58 - endR));
  if (tail) a[m - 1] = Q.endL;
  // Ground a shuffle covers each time the feet part.
  const cyc = s > 1 ? ((endR - (b[0] + 0.5)) * 2) / s : 0;
  const gap = lerp(Q.gap, GAP + 0.02, smooth(0.8, 1.2, cyc));

  // Working back from the stop, the least each plant must reach.
  const need = new Array(m).fill(-Infinity);
  if (s > 0) {
    if (!tail) need[s - 1] = Q.endL - LONGEST + 0.04;
    else need[s - 1] = endR - spanOf(kinds[s - 1], kinds[s])[1];
    for (let i = s - 2; i >= 0; i--) need[i] = Math.max(need[i + 1], lo[i + 1]) - spanOf(kinds[i], kinds[i + 1])[1] + (kinds[i + 1] === "g" ? 0.1 : 0);
  }

  for (let i = 0; i < s; i++) {
    const k = kinds[i], R = REACH[k];
    // Taken up in mid stride, the first plant may be a gather to where
    // the back foot stands.
    const prev = i ? a[i - 1] : Q.at[1];
    const mid = H(t[i] + gd[i] / 2);
    let p;
    if (k === "r") {
      // Stretched out, the weight still over the front leg.
      const from = i ? a[i - 1] : Q.at[0];
      p = Math.max(mid + 0.26, b[i] + 0.5);
      if (cyc > 1.05) p = Math.max(p, b[i] + lerp(0.5, 0.62, smooth(1.05, 1.3, cyc)));
      else p = Math.min(p, Math.max(from + WIDE, b[i] + 0.3));
    }
    else if (k === "g") p = Math.max(b[i] - 0.12, Math.min(prev - gap, H(t[i] + gd[i] * 0.8) - R.behind + 0.08));
    else if (k === "p") p = mid + 0.14;
    else if (k === "q") p = mid - 0.14;
    else p = mid + (k === "c" ? 0.05 : -0.07);
    p += Q.jit[i];
    const lastL = !tail && i === s - 1;
    // The front foot is left out in front of him at the stop.
    if (lastL) p = k === "g" ? Math.max(Q.endL - LONGEST + 0.04, Math.min(Q.endL - LONG, prev - Math.max(gap, 0.18))) : clamp(p, Q.endL - LONG - 0.04, Q.endL - LONG + 0.04);
    else {
      p = Math.max(p, need[i]);
      // The reach before the last gather goes far enough to leave a gap.
      if (k === "r" && !tail && i === s - 2 && kinds[i + 1] === "g") p = Math.max(p, Q.endL - LONG + Math.max(gap, 0.2));
    }
    let top = hi[i] + (lastL ? (k === "g" ? 0.16 : 0.06) : 0), bot = lo[i];
    if (lastL && k === "g") bot = Math.min(bot, b[i] - 0.3);
    if (lastL && k !== "g") bot = Math.min(bot, H(t[i] + 0.1) - 0.56);
    if (i > 0) {
      const [d0, d1] = spanOf(kinds[i - 1], k);
      top = Math.min(top, a[i - 1] + d1); bot = Math.max(bot, a[i - 1] + (lastL && d0 > 0 ? 0.05 : d0));
    } else if (k === "g") {
      top = Math.min(top, prev - GAP); bot = Math.max(bot, prev + SPAN.rg[0]);
    }
    if (lastL) { top = Math.min(top, Q.endL + 0.02); bot = Math.min(bot, top); }
    if (bot > top) {
      // Out of reach either way: share the strain.
      cost += 50 * sq(bot - top) + 2 * (bot - top);
      p = lerp(top, bot, k === "g" && !lastL ? 0.25 : 0.5);
      if (k === "g" && i > 0) p = Math.min(p, a[i - 1] - 0.06);
    } else p = clamp(p, bot, top);
    a[i] = p;
    if (k === "g" && i > 0) cost += 10 * sq(over(p - a[i - 1] + GAP));
    if (k === "r" && i > 0 && kinds[i - 1] === "g") cost += 6 * sq(over(p - a[i - 1] - 1.45));
    if (lastL) {
      const miss = Q.endL - p;
      cost += 8 * sq(over(miss - LONG - 0.08)) + 80 * sq(over(miss - LONGEST)) + 4 * over(miss - LONGEST) + 8 * sq(over(LONG - 0.1 - miss));
      // Left long, the back foot comes down a little nearer.
      if (miss > LONG + 0.02) a[s] = endR = Q.endR - Math.max(Q.endR - endR, Math.min(0.12, (miss - LONG - 0.02) * 0.9));
    }
    // Down as long as the leg holds.
    const lim = p + R.behind;
    let gg = gd[i];
    if (H(t[i] + gg) > lim) {
      let x0 = 0.07, x1 = gg;
      for (let j = 0; j < 7; j++) { const xm = (x0 + x1) / 2; if (H(t[i] + xm) > lim) x1 = xm; else x0 = xm; }
      gg = x0;
    }
    g[i] = gg;
    const air = t[i + 1] - t[i] - gg;
    cost += 25 * sq(over(air - lerp(shuf ? 0.12 : 0.07, 0.18, smooth(1.5, 4.2, V(t[i])))));
  }
  if (s > 0 && tail) cost += 40 * sq(over(endR - a[s - 1] - spanOf(kinds[s - 1], kinds[s])[1]));
  // Steps too small to read as steps.
  if (m > 2) { const st = (B(E) - B(F)) / (m - 1); cost += 30 * sq(over(0.36 - st)); }
  if (!keep) return cost;
  const L = t[s], miss = !tail && s > 0 ? over(Q.endL - a[s - 1]) : 0;
  // Where the weight sits at the stop, no further from the front foot than
  // that leg reaches.
  const fl = s > 0 ? a[s - 1] : Q.at[0], span = endR - fl;
  let sit = clamp(Math.max(Math.min(fl + SIT * span, fl + 0.7) - D, Math.min(BASE.rest + 0.06, fl + 0.76 - D)), -0.05, 0.24);
  if (tail) sit = clamp(sit, 0.05, 0.16);
  const crossed = !tail && s > 0 && kinds[s - 1] === "x";
  // Held on the back leg through the top of the drop; a move begun then
  // takes this up.
  const up = clamp(Q.R.end + 0.14, L + 0.26, L + 0.42) + Q.late, down = up + clamp(0.18 + miss * 0.15, 0.2, 0.25);
  return { ...K, t, a, g, I, F, E, gv, sh: stopShift(Q, F, L, gv, hold, sit, tail ? L + 0.15 : up, tail ? E + 0.4 : down + 0.25), cost, tail, endR, miss, rest: BASE.rest, sit, up, down, crossed };
}

function kind(Q, n, tail, style) {
  const s = n - 1, m = s + 1 + tail;
  const feet = [], kinds = [], wts = [];
  const both = Q.R.under || Q.joined || n < 5 || chance(Q.R.seed, 8) < 0.4 || Q.peak > 3.3;
  for (let i = 0; i < m; i++) feet.push((s - i) % 2 ? 0 : 1);
  for (let i = 0; i < m; i++) {
    if (style === "backpedal") { kinds.push(feet[i] ? "p" : "q"); continue; }
    if (feet[i]) { kinds.push("r"); continue; }
    kinds.push(style === "crossover" && i < s && (both || i === s - 1) ? "x" : "g");
  }
  for (let i = 0; i < m; i++) if (kinds[i] === "r" && (kinds[i + 1] === "x" || kinds[i - 1] === "x")) kinds[i] = "c";
  let sum = 0;
  for (let i = 1; i < m; i++) {
    let x = 1 + vary(Q.R.seed, 20 + i, 0.04);
    // A shuffle gathers quickly and reaches a little longer.
    if (kinds[i] === "g") x *= 0.92; else if (kinds[i - 1] === "g") x *= 1.08;
    if (kinds[i] === "q") x *= 0.96; else if (kinds[i - 1] === "q") x *= 1.04;
    if (i === s && s > 1) x *= kinds[i - 1] === "g" ? 1.0 : 0.92;
    if (i > s) x *= 1.05;
    wts.push(x); sum += x;
  }
  return { n, m, s, feet, kinds, wts, sum, style, tl: tail };
}

// ---- The best fit of steps to this path.
function fit(Q, style) {
  const { R, D, I0, B } = Q, P = R.path, u = Q.u;
  const when = (aa) => timeAt(P, clamp(aa, 0, D) * u);
  const stop = Math.min(P.stop, R.end + 0.3);
  // The stop lands with a little drift still to come.
  // Shuffling out a screen's quick drift, he uses all of its time.
  const drift = Q.screen && style === "shuffle" && Q.want > 1 ? 0.12 : clamp(0.08 * Q.peak, 0.08, 0.36);
  // With a moment given at which his feet are set, the stop lands on it.
  const setAt = R.setAt || 0, byDrift = clamp(when(D - drift), Math.min(stop - 0.3, Q.go + 0.3), stop);
  const L0 = (setAt ? clamp(setAt - 0.03, byDrift - 0.2, byDrift + 0.2) : byDrift) + vary(R.seed, 2, 0.02);
  const Flo = Q.joined ? Q.go + Q.wait : Math.max(Q.go + 0.16, 0.2);
  const Fhi = Math.max(Flo + 0.02, Math.min(when(Q.at[Q.lead ? 1 : 0] + 0.64 + 0.6), Q.go + (Q.eased ? Q.wait + 0.3 : Q.joined ? Q.wait + 0.12 : 0.75)));
  let F0 = Q.joined ? Flo + 0.03 : R.under ? Q.go + 0.44 : Math.max(Q.go + 0.26, Math.min(R.snap + 0.3, Q.go + 0.42));
  F0 = clamp(F0 + vary(R.seed, 3, 0.03), Flo, Fhi);
  const nat = (L0 - F0) / I0 + 1;
  const want = Q.want;
  const odd = want ? (want % 2 ? want : want - 1) : 0;
  const [cLo, cHi] = Q.eased ? [2.6, 4.0] : Q.joined ? [3.2, 4.8] : R.under ? [want && want <= 3 ? (setAt ? 3.25 : 3.0) : 3.3, 4.25] : [3.3, 4.5];

  const counts = new Set();
  const near = clamp(2 * Math.round((nat - 1) / 2) + 1, 1, 11);
  if (Q.joined) {
    // The back foot stops him, so which foot leads sets odd or even.
    const mid = clamp(2 * Math.round((nat - (Q.lead ? 2 : 1)) / 2) + (Q.lead ? 2 : 1), Q.lead ? 2 : 1, 12);
    for (const c of [mid - 2, mid, mid + 2]) if (c >= 1 && c <= 13 && (c > 1 || D < 2.2)) counts.add(c);
    if (Q.eased) { counts.add(Q.lead ? Math.max(2, odd - 1) : odd); if (Q.lead) counts.add(odd + 1); }
    if (!counts.size) counts.add(Q.lead ? 2 : 3);
  } else {
    for (const c of [near - 2, near, near + 2, odd, odd - 2, odd + 2]) if (c >= 1 && c <= 13 && (c > 1 || D < 2.2)) counts.add(c);
    if (!counts.size) counts.add(1);
  }

  let best = null;
  const tryIt = (K, F, E, gv, base) => {
    let cost = base + 25 * gv * gv;
    const m = K.m, I = m > 1 ? (E - F) / (m - 1) : I0;
    if (m > 1) {
      const cad = 1 / I;
      if (cad < 2.4 || cad > 6) return;
      cost += (m > 2 ? 30 : 8) * sq(Math.log(I / I0));
      if (m > 2) cost += 40 * sq(over(cLo - cad)) + 40 * sq(over(cad - cHi)) + 2 * over(cLo - cad) + 2 * over(cad - cHi);
    }
    const L = m > 1 ? F + ((E - F) * K.toStop) / K.sum : F;
    cost += (setAt ? 14 : 8) * sq(L - (L0 - (K.tl ? 0.7 * I : 0)));
    if (K.s > 0) cost += (R.under && K.n <= 3 ? 3 : 8) * sq(F - F0);
    if (K.tl) cost += 60 * sq(over(E - (stop + 0.18)));
    else cost += 40 * sq(over(L - stop - 0.1));
    if (best && cost >= best.total) return;
    cost += lay(Q, K, F, E, gv, false);
    if (!best || cost < best.total) best = { K, F, E, gv, total: cost, base };
  };

  for (const n of counts) for (const tail of [0, 1]) {
    if (n === 1 && !tail && D > 0.42) continue;
    let base = 0;
    if (Q.eased) {
      // Leading with the front foot he has one step fewer to take.
      const aim = Q.lead ? Math.max(2, D < 1.6 ? odd - 1 : odd + 1) : odd;
      base += (Math.abs(n - aim) / 2) * (Q.lead ? 1.5 : 2.5) + (tail && n > 1 ? (Q.lead ? 1 : 2.5) : 0);
    } else if (want) {
      const dn = Math.abs(n - odd) / 2;
      // Ground no three strides cover takes more of them.
      const far = n > odd && odd >= 3 ? smooth(1.15, 1.3, D / odd) : 0;
      // A clock that says when he is set has fitted the count to the path.
      base += dn * (want === 1 ? 1.6 : Q.screen ? 1.6 : lerp(setAt ? 4 : 2.6, 0.6, far));
      if (want % 2 === 0) base += tail ? 0 : 0.8;
      else if (tail && (want > 1 || n > 1)) base += Q.screen ? 3 : want >= 7 ? 0.4 : setAt ? 3 : 1.8;
    } else if (tail && n > 1) base += 1.0;
    const K = kind(Q, n, tail, style);
    K.toStop = K.wts.slice(0, K.s).reduce((p, q) => p + q, 0);
    const gvs = K.m > 1 || D > 0.3 ? [0, 0.1, 0.18] : [0];
    for (const gv of gvs) {
      if (K.s === 0) {
        // One step back.
        const f0 = Math.max(Flo, when(Q.endR - STOP - 0.1), setAt ? Math.min(setAt - 0.2, stop) : 0), f1 = Math.max(f0, stop);
        for (let i = 0; i <= 8; i++) { const F = lerp(f0, f1, i / 8); tryIt(K, F, tail ? F + I0 : F, gv, base); }
        continue;
      }
      const nf = Q.eased ? 5 : Q.joined ? 3 : 7, nl = 8;
      for (let j = 0; j < nl; j++) {
        const L = L0 + lerp(tail ? -0.45 : -0.24, tail ? 0.04 : 0.2, j / (nl - 1));
        for (let i = 0; i < nf; i++) {
          const F = lerp(Flo, Fhi, i / (nf - 1));
          if (L - F < 0.15 * K.s) continue;
          tryIt(K, F, F + ((L - F) * K.sum) / K.toStop, gv, base);
        }
      }
    }
  }
  if (!best) {
    const n = clamp(near, 3, 13) - (Q.lead ? 1 : 0), K = kind(Q, n, 0, style), L = Math.max(L0, F0 + 0.2 * (n - 1));
    best = { K, F: F0, E: L, gv: 0.1, total: 99, base: 0 };
  }
  const out = lay(Q, best.K, best.F, best.E, best.gv, true);
  out.total = best.total; out.want = want || best.K.n;
  return out;
}

// ---- The plan.
// R from readDrop(); k the figure's scale; size the leg length over 1.03.
// `join`: taking over in mid stride, { lead (foot to step first), at
// ([x, y] of each foot), wait (seconds to the first plant) }.
export function planDrop(R, k, size = 1, join = null) {
  const P = R.path, u = k * size, seed = R.seed;
  const B = (t) => alongAt(P, t) / u, V = (t) => Math.max(0, speedAt(P, t) / u);
  const D = P.D / u, peak = P.peak / u;
  const cx = -P.uy, cy = P.ux; // across, toward the chest
  const skew = Math.atan2(P.uy, P.ux) + DOWNFIELD; // how far the drop leans off straight back
  const world = (aa, cc) => [P.x0 + (P.ux * aa + cx * cc) * u, P.y0 + (P.uy * aa + cy * cc) * u];
  const alongOf = (p) => ((p[0] - P.x0) * P.ux + (p[1] - P.y0) * P.uy) / u;

  const from = [stanceSpot(0, P.x0, P.y0, R.under, k), stanceSpot(1, P.x0, P.y0, R.under, k)];
  const joined = R.from > 0, lead = join && join.lead === 0 ? 0 : 1;
  if (joined) for (const i of [0, 1]) {
    const w = join && join.at ? join.at[i] : world(i === lead ? -0.25 : 0.2, i ? -0.1 : 0.1);
    from[i] = [w[0], w[1], DOWNFIELD - 1.6];
  }
  const wide = 1 + vary(seed, 6, 0.05);
  const screen = !!R.screen && !R.setAt && !joined;
  const called = screen ? screenSteps(R, D, R.end - R.start) : R.steps || clamp(Math.round(D / (R.under || joined ? 1.1 : 0.65)), 1, 9);
  const cad0 = R.under ? CADENCE.under * (called <= 3 ? 0.9 : called >= 7 ? 1.04 : 1) : CADENCE.gun;
  const Q = {
    R, u, B, V, D, peak, go: R.start, screen, want: screen ? called : R.steps || 0, joined, lead: lead === 0, wait: join && join.wait ? join.wait : 0.22,
    at: [alongOf(from[0]), alongOf(from[1])], I0: (1 / cad0) * (1 + vary(seed, 1, 0.03)),
    endR: D + BASE.back * wide, endL: D - BASE.front * wide, gap: 0.26 + vary(seed, 9, 0.04), late: vary(seed, 11, 0.02),
    jit: Array.from({ length: 16 }, (_, i) => vary(seed, 40 + i, 0.025)),
  };
  if (joined) Q.I0 = 1 / clamp(2.9 + 0.3 * peak, 3.6, 4.3);
  // Out of the gun the whole drop comes after the fake, at the count called.
  if (joined && R.laid && !R.under && R.called > 0) { Q.eased = true; Q.want = R.called; Q.I0 = 1 / clamp(2.6 + 0.35 * peak, 3.0, 3.6); }

  // A style chosen for a shorter count than this gives way to one for it.
  const S = styleOf(R, D, peak, Q.eased ? Q.want : called, screen && called >= 5 && R.steps < 5);
  let T = fit(Q, S.style);
  // Left to choose, and where feet cannot meet and part over ground
  // covered this fast, he crosses over.
  if (S.style === "shuffle" && T.n >= 3 && (!S.sure || (!R.style && T.cost > 6)) && (T.cost > 0.8 || T.n !== T.want || T.tl || peak > 4.2)) {
    const X = fit(Q, "crossover");
    if (X.total < T.total - (S.sure ? 4 : 0.8)) T = X;
  }
  const { m: n, s: lastR, t, a, g, feet, kinds, style } = T;
  const cross = style === "crossover", pedal = style === "backpedal";
  const lastL = T.tail ? n - 1 : lastR - 1;

  // How far open the hips go: side-on in a shuffle, past it to cross over.
  const deep = smooth(1, 5, D), shuf = style === "shuffle";
  const open = pedal ? lerp(1.4, 1.5, deep) : cross ? lerp(1.8, 2.0, deep) : lerp(1.4, 1.55, deep);
  const hipOpen = open + vary(seed, 4, 0.05);
  const chestOpen = (pedal ? 1.28 + 0.06 * deep : cross ? (R.under ? 1.44 : 1.34) : lerp(1.2, 1.28, deep)) + vary(seed, 5, 0.04);

  // Across the drop.
  const c = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const f = feet[i], kd = kinds[i];
    if (pedal) c[i] = f ? 0.15 : -0.15;
    else if (f) c[i] = kd === "c" ? -0.1 : 0.1;
    else c[i] = kd === "x" ? 0.15 : -0.14;
    // Feet that gather close stand a little further apart across.
    if (kd === "g" && i > 0) c[i] -= 0.05 * smooth(0.25, 0.1, a[i - 1] - a[i]);
    c[i] += vary(seed, 60 + i, 0.02);
  }
  // Out of the last crossover the back foot comes through onto its own
  // side and the front foot is left on the line, so that a throw made at
  // once has a sound base. Settling, the front foot opens to its own side.
  c[lastR] = T.crossed ? 0.1 : BASE.wide;
  if (lastL >= 0) c[lastL] = T.crossed ? 0.02 : -BASE.wide;

  // ---- Body turn over time.
  const tEnd = t[lastR];
  const t0 = joined ? R.start - 0.3 : R.under ? Math.max(0.04, R.start - 0.12) : Math.max(R.start - 0.06, Math.min(R.snap - 0.12, R.start + 0.05));
  const build = clamp((tEnd - t0) * 0.55, 0.4, R.under ? 0.8 : 0.7);
  // Most of the turn comes early and the rest builds on.
  const opens = (x, q) => (1 - q) * ease(x) + q * ease(x * 1.9);
  const closeFrom = tEnd - Math.min(0.25, T.I * 0.9), closeTo = tEnd + 0.55;
  const hipAt = (tt) => {
    const o = joined ? 1 : opens((tt - t0) / build, 0.4);
    return lerp(o * hipOpen, BASE.hip, ease((tt - closeFrom) / (closeTo - closeFrom)));
  };
  const chestAt = (tt) => {
    const lag = R.under ? 0.03 : 0.05, s0 = R.under || joined ? t0 + lag : Math.max(t0 + lag, R.snap - 0.06);
    const o = joined ? 1 : opens((tt - s0) / build, R.under ? 0.55 : 0.3);
    return lerp(o * chestOpen, BASE.chest, ease((tt - closeFrom) / (closeTo - closeFrom)));
  };

  const steps = [], prev = [from[0], from[1]], prevI = [-1, -1];
  const fast = smooth(2, 4.8, peak), H = (tt) => B(tt) + T.sh(tt);
  const until = (lim, from0, to) => { let x = to; while (x > from0 && H(x) > lim) x -= 0.01; return Math.max(x, from0); };
  for (let i = 0; i < n; i++) {
    const f = feet[i], x = kinds[i] === "x", last = i === lastR, j = prevI[f], after = i > lastR;
    const w = world(a[i], c[i]);
    const len = Math.hypot(w[0] - prev[f][0], w[1] - prev[f][1]) / u;
    let up;
    if (j < 0) {
      const dur = clamp(0.2 + 0.1 * len, 0.22, 0.36);
      up = t[i] - dur;
      // Off the ground before the leg runs out.
      up = until(alongOf(prev[f]) + (f ? 0.42 : 0.58), Math.max(t[i] - 0.5, joined ? R.start : 0.06), up);
      up = Math.max(up, joined ? R.start : 0.06);
      if (i === 1) up = Math.max(up, Math.min(steps[0].t0 + 0.08, t[i] - 0.18));
      up = Math.min(up, t[i] - 0.14);
      if (join && i === 0) up = R.start;
      if (join && i === 1) {
        // A foot already far behind him leaves at once.
        const soon = R.start + (join.rem ? join.rem + 0.04 : 0);
        up = until(alongOf(prev[f]) + 0.5, soon, Math.max(up, Math.min(R.start + (join.rem || 0) + 0.05, t[i] - 0.14)));
        up = Math.max(up, t[i] - 0.55);
      }
    } else {
      up = t[j] + g[j];
      up = clamp(up, Math.min(t[i] - 0.5, t[j] + g[j] + 0.02), t[i] - 0.17);
      up = Math.max(up, t[j] + 0.06);
    }
    // Gathering over long ground, the front foot is on its way before the
    // back foot lands, so that the two part no wider than a stride.
    let lead = 0;
    if (!f && (kinds[i] === "g" || (after && shuf)) && i > 0 && !(join && i === 1)) {
      const from0 = j < 0 ? alongOf(prev[f]) : a[j], excess = a[i - 1] - from0 - WIDE, run = a[i] - from0;
      if (excess > 0 && run > 0.1) {
        lead = 1;
        const x = clamp(0.14 + 0.8 * (excess / run), 0.14, 0.4);
        up = Math.min(up, t[i] - (t[i] - t[i - 1]) / (1 - x));
        up = Math.max(up, j < 0 ? Math.max(steps[0].t0 + 0.1, t[i] - 0.5) : Math.max(t[j] + 0.09, t[i] - 0.5));
      }
    }
    const hip = DOWNFIELD - hipAt(t[i] + 0.05) + skew * 0.5;
    let yaw = f ? hip - 0.18 : x ? hip - 0.25 : hip + (shuf ? 0.6 : 0.3);
    if (last) yaw = clamp(DOWNFIELD - BASE.hip - 0.1, hip - 0.7, hip + 0.6);
    if (i === lastL) yaw = x ? clamp(DOWNFIELD - BASE.hip + 0.4, hip - 0.5, hip + 0.3) : Math.min(DOWNFIELD - BASE.hip + (after ? 0.7 : 0.6), hip + 0.65);
    const kd = last ? "plant" : after ? "settle" : x ? "cross" : f ? "reach" : "gather";
    let h = x ? lerp(0.09, 0.12, fast) : f ? lerp(0.075, 0.1, fast) : lerp(0.07, 0.095, fast);
    if (shuf && !f) h = 0.065;
    else if (shuf) h = 0.07;
    if (last) h = lerp(0.075, 0.095, fast);
    h = Math.max(0.07, h * clamp(0.6 + len * 0.5, 0.75, 1.1)) * size;
    if (after) h = clamp(0.05 + len * 0.05, 0.06, 0.1) * size;
    // The crossing foot swings round in front; the back foot comes through behind.
    let bow = 0;
    if (x) bow = 0.1; else if (f && kinds[i - 1] === "x") bow = -0.12;
    else if (pedal && i > 0 && !after) bow = f ? 0.05 : -0.05;
    const st = { i, f, t0: up, t1: t[i], to: [w[0], w[1], yaw], h, kind: kd, a: a[i], c: c[i], bx: cx * bow * u, by: cy * bow * u, g: g[i] || 0, lead, shuf: shuf && !x };
    steps.push(st); prev[f] = st.to; prevI[f] = i;
  }

  // Settling out of the stop, the front foot comes in under him.
  let adjust = null;
  if (!T.tail && lastL >= 0) {
    // A short step, so a base left very long stays a little long.
    const to = Math.min(Q.endL, a[lastL] + (T.crossed ? 0.28 : 0.34));
    const w = world(to, -BASE.wide), p = steps[lastL].to, len = Math.hypot(w[0] - p[0], w[1] - p[1]) / u;
    if (len > 0.08 || T.crossed) adjust = { f: 0, t0: T.up, t1: T.down, to: [w[0], w[1], DOWNFIELD - BASE.hip + 0.7], h: clamp(0.04 + len * 0.06, 0.045, 0.07) * size, kind: "settle", a: to, c: -BASE.wide, bx: 0, by: 0, adjust: true };
  }

  // How low the hips must come for each planted foot to hold.
  const low = new Float32Array(Math.ceil((steps[n - 1].t1 + 0.8) * 60) + 2);
  let level = 0;
  {
    const raw = new Float32Array(low.length), acrossOf = (p) => ((p[0] - P.x0) * cx + (p[1] - P.y0) * cy) / u;
    for (const f of [0, 1]) {
      let pa = alongOf(from[f]), pc = acrossOf(from[f]), down = joined ? R.start : 0;
      const hold = (t1) => {
        for (let j = Math.max(0, Math.floor(down * 60)); j < raw.length && j / 60 <= t1; j++) {
          const tt = j / 60, o = hipAt(tt), ha = H(tt) + (f ? 1 : -1) * 0.13 * Math.sin(o), hc = (f ? 1 : -1) * 0.13 * Math.cos(o);
          const d = Math.hypot(pa - ha, pc - hc), heel = 0.05 * smooth(0.14, 0, t1 - tt) * (t1 < 90 ? 1 : 0);
          const top = 0.11 + heel + Math.sqrt(Math.max(0.3, 1.0 - d * d));
          raw[j] = Math.max(raw[j], 1.135 * 0.975 - top);
        }
      };
      for (const st of steps) if (st.f === f) { hold(st.t0); pa = st.a; pc = st.c; down = st.t1; }
      if (adjust && !f) { hold(adjust.t0); pa = adjust.a; pc = adjust.c; down = adjust.t1; }
      hold(99);
    }
    // Eased in before the foot lands and out after.
    for (let j = 0; j < raw.length; j++) {
      let v = 0;
      for (let q = -10; q <= 10; q++) { const r = raw[clamp(j + q, 0, raw.length - 1)]; if (r > 0) v = Math.max(v, r * (1 - smooth(2, 11, Math.abs(q)))); }
      low[j] = Math.min(v, 0.12);
    }
    // A shuffle is carried at one height.
    if (shuf && n > 1) {
      const mid = Array.from(raw.slice(Math.floor(t[0] * 60), Math.max(Math.floor(t[0] * 60) + 1, Math.floor((tEnd - 0.1) * 60)))).sort((p, q) => p - q);
      level = clamp(0.5 * (mid[Math.floor(mid.length * 0.85)] || 0), 0.02, 0.05);
    }
  }

  const end = world(D, 0);
  return { low, level, adjust, sit: T.sit, crossedEnd: T.crossed,
    R, P, u, k, size, miss: T.miss, rest: T.rest, n: lastR + 1, count: n, want: T.want, style, steps, from, I: T.I, D, peak, strain: T.cost, give: T.gv, shift: T.sh,
    first: t[0], last: tEnd, done: steps[n - 1].t1, t0, hipOpen, chestOpen, hipAt, chestAt, skew,
    end, times: t, cx, cy, fast, crossed: kinds.filter((q) => q === "x").length,
  };
}

// No drop to speak of: the pocket's footwork alone, from `R.from` on.
export function planPull(R, k, size = 1) {
  const P = R.path, u = k * size, h = R.pull, t = h.t0;
  const from = [0, 1].map((i) => setSpot(i, P.x0, P.y0, DOWNFIELD, u));
  // Weight goes onto the back leg as it lands.
  const sink = (x) => smooth(t + 0.1, t + 0.32, x) * (1 - smooth(t + 0.4, t + 0.9, x));
  return { low: new Float32Array(2), level: 0, adjust: null, sit: BASE.rest, crossedEnd: false,
    R, P, u, k, size, miss: 0, rest: BASE.rest, n: 0, count: 0, want: 0, style: "shuffle", steps: [], from, I: 0.3, D: 0, peak: 0, strain: 0, give: 0,
    shift: (x) => BASE.rest + 0.06 * sink(x), sinkAt: sink,
    first: t - 0.5, last: t, done: t, t0: t - 0.8, hipOpen: BASE.hip, chestOpen: BASE.chest, hipAt: () => BASE.hip, chestAt: () => BASE.chest, skew: 0,
    end: [P.x0, P.y0], times: [], cx: -P.uy, cy: P.ux, fast: 0, crossed: 0,
  };
}

// ---- The body over the steps.
// Fills o: hip, chest (radians off downfield, opening right), h (share of
// standing height), back (body units along the drop), side, lean (toward
// the line), twist, go (0..1 how much he is under way).
export function bodyAt(G, t, o) {
  const { steps, n, times, last, fast } = G, level = G.level > 0;
  if (G.sinkAt) {
    const sink = G.sinkAt(t);
    o.hip = BASE.hip; o.chest = BASE.chest; o.go = 0; o.h = 0.955 - 0.025 * sink; o.back = G.shift(t); o.side = o.twist = 0; o.lean = 0.025 + 0.06 * sink; o.sink = sink;
    return o;
  }
  o.hip = G.hipAt(t); o.chest = G.chestAt(t);
  const go = smooth(G.t0 - 0.05, G.first, t) * (1 - smooth(last - 0.1, last + 0.3, t));
  o.go = go;
  // Low over each plant, light between them.
  let dip = 0, tw = 0, hang = 0;
  for (let i = 0; i < n - 1; i++) {
    const d = (t - times[i] - 0.05) / (G.I * 0.5);
    if (d > -1.5 && d < 1.5) dip += Math.exp(-d * d * 1.6);
    const e = (t - times[i]) / G.I;
    if (e > -1 && e < 1) tw += (steps[i].f ? -1 : 1) * 0.5 * (1 + Math.cos(Math.PI * e));
    // Weight stays over the front leg as the back leg stretches out.
    if (level && steps[i].f) { const q = (t - times[i] + 0.06) / (G.I * 0.9); if (q > -1 && q < 1) hang += 0.5 * (1 + Math.cos(Math.PI * q)); }
  }
  // Weight carries onto the back leg, sinks, and comes back to the middle.
  const s = t - last;
  const off = G.adjust ? G.adjust.t0 - last : 0.22, sink = smooth(-0.1, 0.16, s) * (1 - smooth(off, off + 0.5, s));
  const amp = level ? 0.004 : lerp(0.012, 0.018, fast);
  o.h = lerp(0.955, level ? 0.975 - G.level / 1.135 : lerp(0.972, 0.98, fast), go) + go * amp * (0.45 - dip) - (level ? 0.04 : 0.05) * sink;
  const j = Math.round(t * 60);
  if (j >= 0 && j < G.low.length && G.low[j] > 0) {
    // Most of it is taken up here; the rest as the legs are solved.
    const most = 0.975 - (G.low[j] - 0.03) / 1.135;
    if (o.h > most) o.h = lerp(o.h, most, level ? lerp(0.85, 0.3, go) : 0.85);
  }
  o.back = G.shift(t) - 0.05 * hang * go;
  o.side = (level ? 0.01 : 0.018) * tw * go;
  o.twist = (G.style === "crossover" ? 0.08 : 0.04) * tw * go;
  // Nearly upright, a few degrees toward the line; more as he brakes.
  o.lean = (level ? 0.05 : 0.025) + 0.08 * hang * go + 0.1 * sink;
  o.sink = sink;
  return o;
}

// ---- One foot through a step. `A` where it left [x, y, yaw, lift, heel].
// Leaves and meets the ground still moving a little, so that it does not
// swing out past its mark and come back.
const carry = (x, m0, m1) => { const x2 = x * x, x3 = x2 * x; return (x3 - 2 * x2 + x) * m0 + (3 * x2 - 2 * x3) + (x3 - x2) * m1; };
// Clear of the ground soon after it leaves and until just before it lands.
const clear = (x, peak) => { const y = x < peak ? (0.5 * x) / peak : 0.5 + (0.5 * (x - peak)) / (1 - peak), s = Math.max(0, Math.sin(Math.PI * y)); return 0.7 * s + 0.3 * Math.sqrt(s); };
// `cv`: how far a foot taken over in the air would carry on at the pace it had.
export function swingAt(st, A, tx, ty, x, o, cv = null) {
  const arc = Math.sin(Math.PI * x), soft = arc * arc;
  let up, heel, m0, m1;
  switch (st.kind) {
    case "cross":
      // Heel comes up behind, knee drives through, foot reaches down late.
      m0 = 0.3; m1 = 0.22;
      up = clear(x, 0.4);
      heel = 0.35 * Math.sin(Math.PI * Math.min(1, x * 1.25)) ** 2;
      break;
    case "plant":
      // Reaches out long and is set down under control.
      m0 = 0.35; m1 = 0.15;
      up = clear(x, 0.42);
      heel = 0.12 * Math.sin(Math.PI * Math.min(1, x * 1.5)) ** 2;
      break;
    case "reach":
      if (st.shuf) {
        // The back leg stretches out early in the step.
        m0 = 0.45; m1 = 0.18;
        up = clear(x, 0.4);
        heel = 0.2 * Math.sin(Math.PI * Math.min(1, x * 1.3)) ** 2;
        break;
      }
      m0 = 0.28; m1 = 0.2;
      up = clear(x, 0.45);
      heel = 0.22 * Math.sin(Math.PI * Math.min(1, x * 1.3)) ** 2;
      break;
    case "settle":
      m0 = 0.1; m1 = 0.1; up = clear(x, 0.5); heel = 0.12 * soft;
      break;
    default:
      m0 = st.lead ? 0.7 : 0.28; m1 = 0.2;
      up = clear(x, 0.45);
      heel = 0.22 * Math.sin(Math.PI * Math.min(1, x * 1.3)) ** 2;
  }
  const e = carry(x, cv ? 0 : m0, m1);
  o.x = A[0] + (tx - A[0]) * e + st.bx * soft; o.y = A[1] + (ty - A[1]) * e + st.by * soft;
  let d = st.to[2] - A[2]; d = Math.atan2(Math.sin(d), Math.cos(d));
  if (st.round && d * st.round < -1.2) d += st.round * 2 * Math.PI;
  o.yaw = A[2] + d * ease(x);
  if (cv) {
    const w = x * (1 - x) * (1 - x);
    o.x += cv[0] * w; o.y += cv[1] * w;
    o.lift = A[3] * (1 - ease(x)) + st.h * (st.onward ? arc : soft);
    heel *= 0.5;
  } else o.lift = A[3] * (1 - ease(x)) + st.h * up;
  o.heel = lerp(A[4], 0.08, ease(x)) + heel;
  return o;
}
