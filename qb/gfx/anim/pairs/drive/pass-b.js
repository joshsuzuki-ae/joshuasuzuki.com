// Lays the driven pass fight on createBeats() of
// fight/rep/pass-beats.js. Its tables come in as arguments, so this
// stands whether or not that scheduler is there.
import { mateNow } from "../fight/rep/mate.js";
import { sat } from "../math.js";
import { createPassDrive } from "./pass.js";

const POOLS = {
  1: {
    drive: [["bull", "power", "club"], ["rip", "inside", "speed"]],
    anchor: [["power", "rip", "bull"], ["club", "swim", "inside"]],
    reset: [["club", "speed", "power"], ["swim", "rip", "inside"]],
    lean: [["wrench", "inside", "swim"], ["speed", "rip", "club"]],
  },
  "-1": {
    drive: [["power", "bull"], ["bull", "wrench", "rip", "snap"]],
    club: [["club", "wrench"], ["snap", "rip", "bull"]],
    swim: [["swim"], ["club", "rip"]],
    rip: [["rip", "snap", "speed"], ["speed", "club", "inside"]],
    pull: [["bull", "power"], ["inside", "speed"]],
    lean: [["speed", "inside"], ["inside", "wrench", "club"]],
  },
};
// The strike that goes with a kind of beat where the move has none.
const STRIKE = { club: ["bo", "chop"], swim: ["bo", "swim"], rip: ["bi", "rip"], pull: ["bi", "swipe"] };

const layouts = new WeakMap();
function layoutOf(CH, EX) {
  let L = layouts.get(EX);
  if (L) return L;
  const N = CH.n, A = CH.apitch, B = CH.bpitch;
  const moves = [];
  for (const name of Object.keys(EX)) {
    const list = EX[name];
    for (let i = 0; i < list.length; i++) {
      const b = list[i], v = b.v, lead = b.by ? -1 : 1;
      // Wind-ups and settling beats carry too little to stand alone.
      const size = Math.abs(v[CH.surge]) + Math.abs(v[CH.ang]) * 0.7 + Math.abs(v[A] - v[B]) * 0.6;
      if (size < 0.25 || v[CH.surge] * lead < -0.02) continue;
      const before = i > 0 && list[i - 1].by === b.by && list[i - 1].hold < 0.2 ? list[i - 1].hit : null;
      moves.push({ name, group: name, lead, v, hit: b.hit || before, src: b });
    }
  }
  const stiff = new Float64Array(N).fill(24);
  stiff[CH.ang] = 18; stiff[CH.sway] = 18; stiff[CH.surge] = 15; stiff[CH.gap] = 22;
  for (let i = 0; i < 6; i++) { stiff[A + i] = 16; stiff[B + i] = 17; }
  stiff[A + 4] = stiff[B + 4] = 14;
  const hands = ["ao", "ai", "bo", "bi"].map((h) => [CH[h + "u"], CH[h + "v"], CH[h + "e"], CH[h + "w"]]);
  L = { n: N, off: CH.ang, sway: CH.sway, surge: CH.surge, open: CH.gap, way: CH.ang, a: A, b: B, hands,
    sided: [CH.ang, CH.sway, A + 2, A + 3, A + 5, B + 2, B + 3, B + 5], stiff, damp: 0.8, pools: POOLS, moves,
    gain: 1.2, doubled: 0.2, every: 0.25, least: 0.22, soon: 0.12, swayK: 1.2, offMost: 0.26, breathe: 0.03, grip: [0.15, 0.12, 0.6, 0.5], under: 1.1, tremble: 0.8,
    rock: [0.2, 0.1, 0.06, 0.17, 0.26, 1.4, 0.27, 0.38, 0.34], reload: 0.6, gape: [0.01, 0.07], answer: [1, 0.18] };
  layouts.set(EX, L);
  return L;
}

// `make` is createBeats; `CH` and `EX` its tables. `home()`: the side
// the rusher shows on.
export function driveBeats(spec, home, CH, EX, make, R, rush, start, onBeat, others, ...more) {
  const L = layoutOf(CH, EX);
  const P = createPassDrive(spec, L, { start: Math.min(start, 0.26), rush, home, taken: others });
  if (!P) return make(R, rush, start, onBeat, others, ...more);
  const x = new Float64Array(CH.n);
  const api = { x, name: rush, count: 0, by: 1, jolt: 1, n: 0, drive: P.D, step, open(n) { if (!P.n) { api.name = n; P.rush = n; } } };
  let struck = -9, two = 0;
  function step(amp) {
    P.step();
    // Doubled, the rusher keeps a hand on the second man.
    const M = mateNow(spec.sim.b);
    two += ((M && M.P ? sat(M.w || 0) : 0) - two) * 0.15;
    api.jolt = P.D.jolt;
    if (P.began) {
      const m = P.move, ex = P.D.ex, opens = !P.fill || !api.count;
      if (opens) { api.count++; api.name = m.name; }
      api.by = P.by; api.n++;
      let hit = m.hit;
      if (!hit && opens) hit = STRIKE[ex.kind] || null;
      if (hit && hit[0][0] !== (P.by ? "b" : "a")) hit = null;
      // Filling out a beat, the blocker works his hands on the rusher.
      if (hit && !P.by && P.fill) hit = null;
      if (hit && (P.t0 - struck < 0.4 || (P.by && two > 0.3))) hit = null;
      if (hit) struck = P.t0;
      if (onBeat) onBeat({ hold: P.len, v: P.g, by: P.by, hit }, api.name, opens);
    }
    const kb = amp * (1 - L.doubled * two);
    for (let i = 0; i < L.n; i++) x[i] = (P.x[i] + P.u[i]) * (i >= CH.apitch && i < CH.bpitch ? amp : kb);
    return x;
  }
  return api;
}
