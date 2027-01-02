// The exchanges of a held rep of pass protection, chosen by the
// simulation's fight. This part knows no one scheduler. An adapter
// (pass-b.js) describes the scheduler's channels and moves and lays the
// channels given back on the scheduler's own.
//
// A layout `L`:
//   n                 number of channels
//   off, sway, surge, open    channel of each
//   way               the channel that says which way a move goes
//   a, b              first of each man's [pitch, rise, turn, roll, nod, hip]
//   hands             [round, up, flare, twist] channels of each hand
//   sided             channels that count toward the side the rusher
//                     shows on
//   stiff, damp       how each channel follows
//   pools             { 1: blocker, -1: rusher }: kind -> [groups for the
//                     beat, groups that fill it out]
//   moves             [{ name, group, lead, v }]
//   rock              least [roll, sway, hip, off, turn] each exchange
//                     swings across, the rusher's share of roll and turn,
//                     and the most roll, turn and off
//   soon              seconds after an exchange before a new beat of the
//                     simulation's may cut it short
//   answer            how far the other man answers in the trunks while
//                     one keeps the ground: [share of his own move, lean]
//   reload            how far the man keeping the ground gathers before
//                     he goes again
import { clamp, sat } from "../math.js";
import { DRIVE, DT, driveOf, kindOf } from "./read.js";

const LOAD = 0.12; // seconds spent gathering

// `home()`: the blocker's side the rusher shows on. `start`: seconds
// after contact before the first exchange. `taken()`: moves neighbours
// are playing. Returns null where the scheduler is to choose for itself.
export function createPassDrive(spec, L, { start = 0.2, rush = "power", home = () => 1, taken = null } = {}) {
  const D = driveOf(spec, { every: L.every, lead0: -1 });
  if (!D) return null;
  const N = L.n, x = new Float64Array(N), v = new Float64Array(N), g = new Float64Array(N), U = new Float64Array(N);
  const P = { D, x, u: U, g, move: null, n: 0, t0: -9, len: 0, k: 1, began: false, fill: false, by: 1, strain: 0, rush, step };
  const { off: OFF, sway: SWAY, surge: SURGE, open: OPEN, a: A, b: B } = L;
  let owed = false, t = 0, w = 0, last = null, prev = null, lastWay = 1, swing = -1, tip = -1, led = 0, again = 0, gapUp = 1, answered = false;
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
    const ex = D.ex, K = kindOf(ex.kind), fill = ex.part > 0 && !ex.turned && !!P.n;
    const want = ex.told ? ex.dir * hm : -lastWay;
    const m = choose(ex, want, fill);
    const k = (P.k = (fill || !ex.part || ex.turned ? ex.k : ex.k / DRIVE.fill) * L.gain * DRIVE.pass);
    for (let i = 0; i < N; i++) g[i] = m.v[i] * k;
    // Turned about where the beat names the other way.
    const flip = ex.told && wayOf(m) !== want ? -1 : 1;
    lastWay = wayOf(m) * flip;
    if (flip < 0) {
      for (const i of L.sided) g[i] = -g[i];
      // He keeps near the side he is shown on.
      g[OFF] = clamp(g[OFF], -L.offMost, L.offMost);
    }

    // Whoever has the exchange carries the pair his way.
    const W = ex.lead > 0 ? A : B, O = ex.lead > 0 ? B : A;
    const along = 0.6 + 0.4 * Math.min(1, Math.abs(K.go));
    g[SURGE] = ex.lead * Math.max(0.14 * k * along, g[SURGE] * ex.lead);
    if (ex.kind === "pull" && !fill) {
      // Pulled on past him, the blocker stumbles forward.
      g[A] = 0.22 * k; g[A + 1] = -0.08 * k; g[A + 4] = -0.2 * k;
      g[B] = -0.14 * k; g[B + 1] = 0.06 * k; g[B + 4] = 0.1 * k;
      g[OPEN] = 0.02 * k;
    } else if (ex.kind !== "swim" || fill) {
      const d = g[W] - g[O], least = (fill ? 0.08 : 0.16) * k;
      if (d < least) { g[W] += (least - d) / 2; g[O] -= (least - d) / 2; }
    }
    // While one man keeps the ground the other digs back in for a moment.
    answered = !!P.n && led === ex.lead && !answered && !ex.win;
    if (answered) {
      const r = choose(ex, want, true, -ex.lead), [share, lean] = L.answer;
      for (const i of [0, 1, 4]) { g[A + i] = r.v[A + i] * k * share; g[B + i] = r.v[B + i] * k * share; }
      const d = g[O] - g[W], least = lean * k;
      if (d < least) { g[O] += (least - d) / 2; g[W] -= (least - d) / 2; }
    } else if (ex.kind !== "pull" && ex.kind !== "swim") {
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
    // Each exchange carries the rusher round the way the beat names, or
    // back the other way. The trunks tip on a swing of their own, and
    // unnamed the pair slides against the turn, as the moves are built.
    swing = ex.told ? want : -swing; tip = -tip;
    const [roll, sway, hip, off, turn, more, rollMost, turnMost, offMost] = L.rock, kr = Math.min(1.25, k);
    for (let i = A; i <= B; i += B - A) {
      const q = i === B ? more : 1;
      g[i + 3] = tip * clamp(g[i + 3] * tip, roll * q * kr, rollMost * q * kr);
      g[i + 2] = swing * clamp(g[i + 2] * swing, turn * q * kr, turnMost * q * kr);
      g[i + 5] = (i === B ? swing : -tip) * hip * kr;
    }
    const slide = ex.told ? swing : -swing;
    g[SWAY] = slide * Math.max(sway * kr, g[SWAY] * slide);
    g[OFF] = swing * clamp(g[OFF] * swing, off * kr, offMost * kr);
    // The gap opens and closes from one exchange to the next.
    gapUp = -gapUp;
    g[OPEN] = gapUp > 0 ? clamp(g[OPEN], L.gape[0] * kr, L.gape[0] * 2 * kr) : clamp(g[OPEN], -L.gape[1] * 1.5 * kr, -L.gape[1] * kr);
    again = P.n && led === ex.lead && !answered ? L.reload : 0; led = ex.lead;
    g[SURGE] *= DRIVE.surge;
    g[SWAY] *= D.swayOf() * L.swayK;
    prev = last; last = m;
    P.move = m; P.fill = fill; P.by = ex.by > 0 ? 0 : 1;
    P.t0 = t; P.len = ex.len; P.began = true; P.n++;
  }

  // Whether the exchange owed may begin. One that fills out a beat waits
  // its turn, and gives way to a beat about to come.
  function ready() {
    const u = t - P.t0, ex = D.ex;
    if (!ex.part) return u > L.soon;
    const b = ex.beat;
    if (b && b.t + (b.dur || 0.6) - D.t < L.least * 0.8) { owed = false; return false; }
    return u > L.least;
  }

  function step() {
    D.step();
    P.began = false;
    const hm = home() < 0 ? -1 : 1;
    if (D.began) owed = true;
    if (t >= start && (!P.n ? D.ex.n > 0 : owed && ready())) { owed = false; begin(hm); }
    const u = t - P.t0;
    // Gathering for another shove the same way.
    const load = again && u < LOAD ? again * Math.sin(Math.PI * u / LOAD) : 0;
    for (let i = 0; i < N; i++) {
      let goal = g[i];
      if (load) {
        if (i === SURGE) goal *= 1 - load;
        else if (i === A || i === B) goal *= 1 - load;
        else if (i === A + 1 || i === B + 1) goal -= 0.05 * load;
      }
      const s = L.stiff[i], z = 2 * L.damp * s;
      for (let j = 0; j < 2; j++) { v[i] += ((goal - x[i]) * s * s - z * v[i]) * (DT / 2); x[i] += v[i] * (DT / 2); }
    }
    P.strain = P.n ? sat(u / 0.15) : 0;
    if (P.n) w = Math.min(1, w + DT * 4);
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
    U[A] = 0.13 * p + 0.02 * l; U[A + 1] = -0.035 * l - 0.01 * st; U[A + 2] = 0.08 * s + tr * 0.8; U[A + 3] = 0.08 * s + tr;
    U[B] = -0.13 * p - 0.02 * l; U[B + 1] = 0.035 * l - 0.01 * st; U[B + 2] = 0.1 * s; U[B + 3] = 0.08 * s - tr * 0.8;
    for (let h = 0; h < L.hands.length; h++) U[L.hands[h][2]] = 0.15 * st;
  }
  return P;
}
