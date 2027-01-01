// Keeps men off the helmet replay lens. Each time a man comes inside the
// berth around the lens is one pass, and the whole pass is pushed one way,
// chosen once from the tape. A man running through curves around one side
// of the lens; a man who comes in and stops, as a rusher on a sack does, is
// held off on the side he came from. The push eases in ahead of the pass
// and out after it at a bounded pace.
import { HZ, smooth, blur, widen } from "./replay-tape.js";

export const BERTH = Object.freeze({
  pace: 3.6, // fastest a man is eased aside, yards a second
  calm: 1.8, // and once the ball is thrown
  join: 0.5, // seconds: passes closer than this are one pass
  look: 0.3, // seconds either side of his nearest point read for his way
  round: 0.1, // seconds over which the corners of the push are rounded
  ways: 48, // directions tried for a pass
  most: 1.3, // furthest a man is eased on a throw
  fake: 1.2, // berth of a back crossing on a play-action fake
  fakeMost: 0.9, // and the furthest that wider berth eases him
  hitMost: 1.8, // furthest the wider berth of a defender eases him
  past: 1.2, // berth of a defender who goes on past the lens
});

// How far along (ux, uy) a man at (ox, oy) must go to leave radius r.
function need(ox, oy, r, ux, uy) {
  const d2 = ox * ox + oy * oy;
  if (d2 >= r * r) return 0;
  const along = ox * ux + oy * uy;
  return Math.sqrt(Math.max(0, r * r - d2 + along * along)) - along;
}

// Eases men in `shifts` off the lens. `cam(i)` gives {x, y, z} at frame i,
// `hidden(id, i)` whether he is left out then, `fakes` maps a back's id to
// the side (-1 or 1 in x) he takes on a play-action fake until `fakeEnd`.
export function keepOff(play, shifts, { cam, hidden, berth, hitBerth, gone = Infinity, fakes = null, fakeEnd = 0 }) {
  const n = play.last + 1;
  const cx = new Float64Array(n);
  const cy = new Float64Array(n);
  const low = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const c = cam(i);
    cx[i] = c.x;
    cy[i] = c.y;
    low[i] = 1 - smooth((c.z - 2.2) / 0.6);
  }
  // Yards a frame the push may change by.
  const rate = new Float64Array(n);
  for (let i = 0; i < n; i++) rate[i] = (play.thrown && i / HZ > gone ? BERTH.calm : BERTH.pace) / HZ;
  const hits = !play.thrown && !play.handed;
  const most = play.thrown ? BERTH.most : Infinity;
  const met = Math.max(0, Math.min(n - 1, Math.round(((play.met ?? play.end) - 0.6) * HZ)));

  for (let j = 0; j < play.n; j++) {
    if (j === play.qb) continue;
    const id = play.all[j].id;
    const hitter = hits && j >= play.nO;
    const tackler = hitter && (j === play.other || j === play.tackler);
    const side = (fakes && fakes.get(id)) || 0;
    const R = hitter ? hitBerth : side ? Math.max(berth, BERTH.fake) : berth;
    let sh = shifts.find((q) => q.id === id);
    const reach = R + (sh ? 1.4 : 0);
    let near = false;
    for (let i = 0; i < n && !near; i++) near = low[i] > 0 && Math.abs(play.px(j, i) - cx[i]) < reach && Math.abs(play.py(j, i) - cy[i]) < reach;
    if (!near) continue;

    const ox = new Float64Array(n);
    const oy = new Float64Array(n);
    const core = new Float64Array(n); // kept at any cost
    const wide = new Float64Array(n); // kept as far as `spare` allows
    const seen = new Uint8Array(n);
    const spare = hitter ? BERTH.hitMost : BERTH.fakeMost;
    for (let i = 0; i < n; i++) {
      ox[i] = play.px(j, i) + (sh ? sh.x[i] : 0) - cx[i];
      oy[i] = play.py(j, i) + (sh ? sh.y[i] : 0) - cy[i];
      core[i] = berth * low[i];
      wide[i] = (side ? berth + (R - berth) * (1 - smooth((i - fakeEnd) / (0.3 * HZ))) : R) * low[i];
      seen[i] = hidden(id, i) ? 0 : 1;
    }
    const inside = (i, r) => ox[i] * ox[i] + oy[i] * oy[i] < r * r;

    // Passes: runs inside the berth, joined across short gaps near it.
    const passes = [];
    let out = 0;
    for (let i = 0; i < n; i++) {
      if (!inside(i, wide[i])) {
        out = Math.max(out, Math.hypot(ox[i], oy[i]) - wide[i]);
        continue;
      }
      const last = passes[passes.length - 1];
      if (last && i - last.b <= BERTH.join * HZ && out < 0.4) last.b = i;
      else passes.push({ a: i, b: i });
      out = 0;
    }

    for (const { a, b } of passes) {
      // A pass never seen needs no push. One seen in part is pushed through
      // the hidden frames too, so nothing jumps where he goes or comes back.
      let shown = false;
      for (let i = a; i <= b && !shown; i++) shown = seen[i] === 1 && inside(i, wide[i]);
      if (!shown) continue;
      const path = read(ox, oy, a, b, R);
      const last = tackler && b >= n - 1;
      if (hitter && !last && path.through) for (let i = a; i <= b; i++) wide[i] = Math.max(core[i], BERTH.past * low[i]);
      const full = (i, ux, uy) => Math.max(need(ox[i], oy[i], core[i], ux, uy), need(ox[i], oy[i], wide[i], ux, uy));
      const ask = (i, ux, uy) => Math.min(most, Math.max(need(ox[i], oy[i], core[i], ux, uy), Math.min(spare, need(ox[i], oy[i], wide[i], ux, uy))));
      let face = null;
      if (last) {
        const d = Math.hypot(ox[met], oy[met]);
        if (d > 0.3) face = [ox[met] / d, oy[met] / d];
      }
      const [ux, uy] = choose(path, full, R, { through: path.through && !last, hold: last ? 0.6 : hitter ? 0.3 : 0.2, face, side: a <= fakeEnd ? side : 0 });
      const want = new Float64Array(n);
      for (let i = a; i <= b; i++) want[i] = ask(i, ux, uy);
      const env = ease(want, rate);
      if (!sh) shifts.push((sh = { id, x: new Float64Array(n), y: new Float64Array(n) }));
      for (let i = 0; i < n; i++) {
        if (env[i] <= 1e-4) continue;
        sh.x[i] += ux * env[i];
        sh.y[i] += uy * env[i];
        ox[i] += ux * env[i];
        oy[i] += uy * env[i];
      }
    }
  }
  return shifts;
}

// What a pass looks like: his nearest point, his way past it, where he
// came from and whether he goes on through.
function read(ox, oy, a, b, R) {
  const n = ox.length;
  let k = a;
  let best = Infinity;
  for (let i = a; i <= b; i++) {
    const d = ox[i] * ox[i] + oy[i] * oy[i];
    if (d < best) {
      best = d;
      k = i;
    }
  }
  const L = Math.round(BERTH.look * HZ);
  const i0 = Math.max(0, Math.min(k - L, Math.max(a, k - 2 * L)));
  const i1 = Math.min(n - 1, Math.max(k + L, Math.min(b, k + 2 * L)));
  let wx = ox[i1] - ox[i0];
  let wy = oy[i1] - oy[i0];
  const way = Math.hypot(wx, wy);
  if (way > 1e-6) {
    wx /= way;
    wy /= way;
  }
  const a0 = Math.max(0, a - L);
  let ex = ox[a0];
  let ey = oy[a0];
  let e = Math.hypot(ex, ey);
  if (e < 0.05) {
    ex = -wx;
    ey = -wy;
    e = Math.hypot(ex, ey);
  }
  if (e < 1e-6) {
    ex = 0;
    ey = 1;
    e = 1;
  }
  const before = ox[i0] * wx + oy[i0] * wy;
  const after = ox[i1] * wx + oy[i1] * wy;
  const ends = b >= n - 1;
  const through = way > 0.8 * R && before < -0.2 * R && after > (ends ? 0.6 : 0.3) * R;
  // Which way his path leans over a longer stretch, for a dead-centre run.
  const W = Math.round(0.8 * HZ);
  let fx = 0;
  let fy = 0;
  let m = 0;
  for (let i = Math.max(0, k - W); i <= Math.min(n - 1, k + W); i++) {
    fx += ox[i];
    fy += oy[i];
    m++;
  }
  return { a, b, wx, wy, ex: ex / e, ey: ey / e, through, fx: fx / m, fy: fy / m };
}

// The one way a pass is pushed.
function choose(P, ask, R, { through, hold, face, side }) {
  const { a, b } = P;
  const cost = (ux, uy) => {
    let peak = 0;
    let sum = 0;
    for (let i = a; i <= b; i++) {
      const v = ask(i, ux, uy);
      if (v > peak) peak = v;
      sum += v;
    }
    return peak + 0.5 * (sum / (b - a + 1));
  };
  const lean = (ux, uy) => (ux * P.fx + uy * P.fy) / Math.max(1, Math.hypot(P.fx, P.fy));

  if (through) {
    const px = -P.wy;
    const py = P.wx;
    // The cheaper side; on a dead-centre run, the side he drifts to.
    const pick = (s) => cost(px * s, py * s) - 0.08 * lean(px * s, py * s) - (side ? 0.35 * px * s * side : 0);
    const c1 = pick(1);
    const c2 = pick(-1);
    const s = Math.abs(c1 - c2) > 1e-3 ? (c1 < c2 ? 1 : -1) : px > 0 || (px === 0 && py > 0) ? 1 : -1;
    // A bent path may want a little off square.
    let best = [px * s, py * s];
    let low = cost(best[0], best[1]);
    for (const turn of [-0.6, -0.4, -0.2, 0.2, 0.4, 0.6]) {
      const ux = (px * Math.cos(turn) - py * Math.sin(turn)) * s;
      const uy = (px * Math.sin(turn) + py * Math.cos(turn)) * s;
      const c = cost(ux, uy) + 0.25 * R * Math.abs(turn);
      if (c < low) {
        low = c;
        best = [ux, uy];
      }
    }
    return best;
  }

  // Coming in and stopping or turning back: hold him off where he came
  // from, unless that takes far more than another way.
  const [ex, ey] = face || [P.ex, P.ey];
  const base = Math.atan2(ey, ex);
  let best = [ex, ey];
  let low = Infinity;
  for (let k = 0; k < BERTH.ways; k++) {
    const t = base + (k / BERTH.ways) * 2 * Math.PI;
    const ux = Math.cos(t);
    const uy = Math.sin(t);
    const c = cost(ux, uy) + hold * R * (1 - (ux * ex + uy * ey)) - 0.05 * lean(ux, uy) - (side ? 0.3 * ux * side : 0);
    if (c < low - 1e-9) {
      low = c;
      best = [ux, uy];
    }
  }
  return best;
}

// Ramps up to each need ahead of time and down after it, no faster than
// rate[i] a frame, with rounded corners and never below the need.
function ease(want, rate) {
  const n = want.length;
  const sigma = BERTH.round * HZ;
  const e = widen(want, Math.ceil(sigma * 2));
  for (let i = n - 2; i >= 0; i--) e[i] = Math.max(e[i], e[i + 1] - rate[i + 1]);
  for (let i = 1; i < n; i++) e[i] = Math.max(e[i], e[i - 1] - rate[i]);
  return blur(e, sigma);
}
