// The exchanges of a held rep of pass protection, chosen by the
// simulation's fight. This part knows no one scheduler. An adapter
// (pass-a.js, pass-b.js) describes that scheduler's channels and moves,
// and lays the channels given back on the scheduler's own.
//
// A layout `L`:
//   n                 number of channels
//   off, sway, surge, open, stall    channel of each, -1 where absent
//   way               the channel that says which way a move goes
//   a, b              first of each man's [pitch, rise, turn, roll, nod]
//   hands             [round, up, flare, twist] channels of each hand
//   sided             channels that count toward the side the rusher
//                     shows on
//   stiff, damp       how each channel follows
//   pools             { 1: blocker, -1: rusher }: kind -> [groups for the
//                     beat, groups that fill it out]
//   moves             [{ name, group, lead, v }]
//   rock              least [roll, sway, hip, off, turn] each exchange
//                     swings across, and the rusher's share of roll and
//                     turn. The first comes back off the blow.
//   soon              seconds after an exchange before a new beat of the
//                     simulation's may cut it short
//   answer            how far the other man answers in the trunks while
//                     one keeps the ground: [share of his own move, lean]
//   reload            how far the man keeping the ground gathers before
//                     he goes again
import { clamp, sat, smooth } from "../math.js";
import { DRIVE, DT, driveOf, kindOf } from "./read.js";

const LOAD = 0.12; // seconds spent gathering

// `home()`: the blocker's side the rusher shows on. `start`: seconds
// after contact before the first exchange. `taken()`: moves neighbours
// are playing. Returns null where the scheduler is to choose for itself.
export function createPassDrive(spec, L, { start = 0.2, force = 1, rush = "power", home = () => 1, taken = null, fit = null } = {}) {
  const D = driveOf(spec, { every: L.every, lead0: -1 });
  if (!D) return null;
  const N = L.n, x = new Float64Array(N), v = new Float64Array(N), g = new Float64Array(N), was = new Float64Array(N), U = new Float64Array(N);
  const P = { D, x, u: U, g, move: null, n: 0, t0: -9, len: 0, k: 1, began: false, fill: false, by: 1, strain: 0, rush, step };
  const { off: OFF, sway: SWAY, surge: SURGE, open: OPEN, stall: STALL, a: A, b: B } = L;
  let owed = false, t = 0, w = 0, last = null, prev = null, lastWay = 1, swing = -1, led = 0, again = 0, gapUp = 1, answered = false;
  const i0 = Math.floor(D.R() * 12), ph = D.R() * 6.28;
  const wayOf = (m) => (Math.abs(m.v[L.way]) > 0.03 ? Math.sign(m.v[L.way]) : Math.sign(m.v[SWAY] || m.v[OFF] || m.v[B + 3] || 1));

  // The move that best fits the exchange: of its kind, going its way,
  // and unlike the one before.
  function choose(ex, want, fill, lead = ex.lead) {
    const T = L.pools[lead === ex.lead ? ex.by : lead], G = (T[ex.kind] || T.drive)[fill ? 1 : 0];
    const busy = taken && !fill ? taken() || [] : [];
    const first = !P.n && ex.by < 0, M = L.moves;
    let best = null, top = -Infinity;
    for (let j = 0; j < M.length; j++) {
      const m = M[(i0 + ex.n + j) % M.length];
      if (m.lead !== lead) continue;
      const at = G.indexOf(m.group);
      let sc = (at < 0 ? -4 : -at * 0.5) - j * 0.01;
      if (m === last) sc -= 8; else if (m === prev) sc -= 1.5;
      if (first && m.group === P.rush) sc += 6;
      if (busy.includes(m.name)) sc -= 1;
      if (wayOf(m) === want) sc += ex.told ? 1.6 : 1;
      const q = m.v;
      sc += (Math.abs(q[A] - g[A]) + Math.abs(q[B] - g[B])) * 2.5 + Math.abs(q[A + 3] - g[A + 3]) * 2.5 + Math.abs(q[B + 3] - g[B + 3]) * 2 + Math.abs(q[OFF] - g[OFF]) * 2 + Math.abs(q[SWAY] - g[SWAY]) * 3;
      if (sc > top) { top = sc; best = m; }
    }
    return best || M[0];
  }

  function begin(hm) {
    const ex = D.ex, K = kindOf(ex.kind), fill = ex.part > 0 && !ex.turned && (!!P.n || !L.soon);
    const want = ex.told ? ex.dir * hm : -lastWay;
    const m = choose(ex, want, fill);
    for (let i = 0; i < N; i++) was[i] = x[i];
    const k = (P.k = force * (fill || !ex.part || ex.turned ? ex.k : ex.k / DRIVE.fill) * L.gain * DRIVE.pass);
    for (let i = 0; i < N; i++) g[i] = m.v[i] * (i === STALL ? 1 : k);
    if (fit) fit(g);
    // Turned about where the beat names the other way.
    const flip = ex.told && wayOf(m) !== want ? -1 : 1;
    lastWay = wayOf(m) * flip;
    if (flip < 0) {
      for (const i of L.sided) g[i] = -g[i];
      // He keeps near the side he is shown on.
      g[OFF] = clamp(g[OFF], -L.offMost, L.offMost);
    }
    if (ex.told) g[SWAY] = want * Math.max(Math.abs(g[SWAY]), 0.1 * k);

    // Whoever has the exchange carries the pair his way.
    const W = ex.lead > 0 ? A : B, O = ex.lead > 0 ? B : A;
    const along = 0.6 + 0.4 * Math.min(1, Math.abs(K.go));
    g[SURGE] = ex.lead * Math.max(0.14 * k * along, g[SURGE] * ex.lead);
    if (ex.kind === "pull" && !fill) {
      // Pulled on past him, the blocker stumbles forward.
      g[A] = 0.22 * k; g[A + 1] = -0.08 * k; g[A + 4] = -0.2 * k;
      g[B] = -0.14 * k; g[B + 1] = 0.06 * k; g[B + 4] = 0.1 * k;
      g[OPEN] = 0.02 * k; if (STALL >= 0) g[STALL] = 0;
    } else if (ex.kind !== "swim" || fill) {
      const d = g[W] - g[O], least = (fill ? 0.08 : 0.16) * k;
      if (d < least) { g[W] += (least - d) / 2; g[O] -= (least - d) / 2; }
    }
    // While one man keeps the ground the other digs back in for a moment.
    answered = !!L.answer && !!P.n && led === ex.lead && !answered && !ex.win;
    if (answered) {
      const r = choose(ex, want, true, -ex.lead), [share, lean] = L.answer;
      for (const i of [0, 1, 4]) { g[A + i] = r.v[A + i] * k * share; g[B + i] = r.v[B + i] * k * share; }
      const d = g[O] - g[W], least = lean * k;
      if (d < least) { g[O] += (least - d) / 2; g[W] -= (least - d) / 2; }
    } else if (L.answer && ex.kind !== "pull" && ex.kind !== "swim") {
      const d = g[W] - g[O], least = L.answer[1] * 1.6 * k;
      if (d < least) { g[W] += (least - d) / 2; g[O] -= (least - d) / 2; }
    }
    if (ex.kind === "reset" && !fill) g[OPEN] += 0.03 * k;
    if (fill) {
      // Hands fight on while the same man keeps the ground.
      g[SURGE] *= answered ? 0.3 : 0.7;
      if (!answered) { g[W] *= 0.85; g[O] *= 0.85; }
      g[OPEN] += (ex.n % 2 ? L.breathe : -0.3 * L.breathe) * k;
      const G = L.grip;
      for (let h = 0; h < L.hands.length; h++) {
        const H = L.hands[h], f = (ex.n + h) % 2 ? 1 : -1;
        g[H[0]] = clamp(g[H[0]] + G[0] * f, -G[2], G[2]);
        g[H[1]] = clamp(g[H[1]] - G[1] * f, -G[3], G[3]);
        g[H[2]] = Math.max(g[H[2]], 0.6);
        g[H[3]] += 0.3 * f;
      }
    }
    // Each exchange rocks the pair back across the other way, or the way
    // the beat names.
    swing = ex.told ? want : -swing;
    const [roll, sway, hip, off, turn, more = 1] = L.rock, kr = Math.min(1.25, k);
    if (roll) {
      const ra = g[A + 3] + g[B + 3];
      if (ra * swing < 0) { g[A + 3] = -g[A + 3]; g[B + 3] = -g[B + 3]; g[A + 2] = -g[A + 2]; g[B + 2] = -g[B + 2]; }
      g[A + 3] = swing * Math.max(roll * kr, g[A + 3] * swing);
      g[B + 3] = swing * Math.max(roll * kr * more, g[B + 3] * swing);
      // Shoulders turned the same way carry the head across with the roll.
      if (turn) { g[A + 2] = swing * Math.max(turn * kr, g[A + 2] * swing); g[B + 2] = swing * Math.max(turn * kr * more, g[B + 2] * swing); }
      if (hip) { g[A + 5] = swing * hip * kr; g[B + 5] = swing * hip * kr; }
    }
    if (sway) g[SWAY] = swing * Math.max(sway * kr, g[SWAY] * swing);
    if (off) g[OFF] = swing * Math.max(off * kr, g[OFF] * swing);
    // The gap opens and closes from one exchange to the next.
    gapUp = -gapUp;
    if (L.gape) g[OPEN] = gapUp > 0 ? clamp(g[OPEN], L.gape[0] * kr, L.gape[0] * 2 * kr) : clamp(g[OPEN], -L.gape[1] * 1.5 * kr, -L.gape[1] * kr);
    again = P.n && led === ex.lead && !answered ? L.reload : 0; led = ex.lead;
    g[SURGE] *= DRIVE.surge;
    g[SWAY] *= D.swayOf() * L.swayK;
    if (STALL >= 0) g[STALL] *= DRIVE.stall;
    prev = last; last = m;
    P.move = m; P.fill = fill; P.by = ex.by > 0 ? 0 : 1;
    P.t0 = t; P.len = ex.len; P.began = true; P.n++;
  }

  // Whether the exchange owed may begin. One that fills out a beat waits
  // its turn, and gives way to a beat about to come.
  function ready() {
    const u = t - P.t0, ex = D.ex;
    if (!L.soon) return u > L.least;
    if (!ex.part) return u > L.soon;
    const b = ex.beat;
    if (b && b.t + (b.dur || 0.6) - D.t < L.least * 0.8) { owed = false; return false; }
    return u > L.least;
  }

  // `go` false starts no new exchanges.
  function step(go = true) {
    D.step();
    P.began = false;
    const hm = home() < 0 ? -1 : 1;
    if (D.began) owed = true;
    if (!go) owed = false;
    else if (t >= start && (!P.n ? D.ex.n > 0 : owed && ready())) { owed = false; begin(hm); }
    const u = t - P.t0, lag = L.lag ? smooth((u - 0.02) / 0.06) : 1, late = P.by ? A : B;
    // Gathering for another shove the same way.
    const load = again && u < LOAD ? again * Math.sin(Math.PI * u / LOAD) : 0;
    for (let i = 0; i < N; i++) {
      let goal = g[i];
      if (load) {
        if (i === SURGE) goal *= 1 - load;
        else if (i === A || i === B) goal *= 1 - load;
        else if (i === A + 1 || i === B + 1) goal -= 0.05 * load;
      }
      if (lag < 1 && i >= late && i < late + 5) goal = was[i] + (goal - was[i]) * lag;
      const s = L.stiff[i], z = 2 * L.damp * s;
      for (let j = 0; j < 2; j++) { v[i] += ((goal - x[i]) * s * s - z * v[i]) * (DT / 2); x[i] += v[i] * (DT / 2); }
    }
    P.strain = P.n ? sat(u / 0.15) : 0;
    w = clamp(w + (go && P.n ? DT * 4 : -DT * 3), 0, 1);
    under(hm);
    t += DT;
    return P;
  }

  // How the fight stands underneath the exchanges: lean from who gains
  // ground, pad level from leverage, and the strain of both.
  function under(hm) {
    const e = w * L.under, p = D.push * e, l = D.lev * e, s = D.side * hm * e, st = D.strain * e;
    const tr = (0.015 + 0.025 * D.strain) * P.strain * L.tremble * Math.sin(t * 21 + ph);
    U[OFF] = 0.03 * s; U[SWAY] = 0.04 * s; U[SURGE] = 0.05 * p; U[OPEN] = -0.01 * st;
    const lean = L.answer ? 0.13 : 0.08;
    U[A] = lean * p + 0.02 * l; U[A + 1] = -0.035 * l - 0.01 * st; U[A + 2] = 0.08 * s + tr * 0.8; U[A + 3] = 0.08 * s + tr;
    U[B] = -lean * p - 0.02 * l; U[B + 1] = 0.035 * l - 0.01 * st; U[B + 2] = 0.1 * s; U[B + 3] = 0.08 * s - tr * 0.8;
    for (let h = 0; h < L.hands.length; h++) U[L.hands[h][2]] = 0.15 * st;
  }
  return P;
}
