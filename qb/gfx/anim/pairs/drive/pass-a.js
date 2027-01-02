// Lays the driven pass fight on createGrapple() of
// fight/rep/pass-grapple.js. Its table of beats comes in as an argument,
// so this stands whether or not that scheduler is there.
import { DRIVE } from "./read.js";
import { createPassDrive } from "./pass.js";

const PAIR = ["off", "sway", "surge", "open", "stall"];
const BODY = ["pitch", "rise", "turn", "roll", "nod"];
const POOLS = {
  1: {
    drive: [["drive", "anchor"], ["punch", "mirror"]],
    anchor: [["anchor", "drive"], ["punch", "mirror"]],
    reset: [["punch", "mirror"], ["mirror", "drive", "punch"]],
    lean: [["mirror", "punch"], ["punch", "drive", "mirror"]],
  },
  "-1": {
    drive: [["power", "rip"], ["club", "rip", "inside"]],
    club: [["club"], ["rip", "inside", "power"]],
    swim: [["swim"], ["rip", "club"]],
    rip: [["rip", "speed"], ["club", "inside", "speed"]],
    pull: [["anchor", "punch"], ["mirror", "punch"]],
    lean: [["speed", "inside"], ["inside", "club", "rip"]],
  },
};

const layouts = new WeakMap();
function layoutOf(BEATS) {
  let L = layouts.get(BEATS);
  if (L) return L;
  const moves = [];
  for (const name of Object.keys(BEATS)) {
    const b = BEATS[name], v = new Float64Array(23);
    for (let i = 0; i < 5; i++) { v[i] = b[PAIR[i]] || 0; v[5 + i] = b.a[i] || 0; v[10 + i] = b.b[i] || 0; }
    // Hands here as [round, up, flare, twist].
    for (const [o, h] of [[15, b.ga], [19, b.gb]]) { v[o] = h[0]; v[o + 1] = h[1]; v[o + 2] = h[3]; v[o + 3] = h[2]; }
    moves.push({ name, group: name, lead: b.by ? -1 : v[2] < -0.02 ? 0 : 1, v, src: b });
  }
  const stiff = new Float64Array(23).fill(24);
  stiff.fill(14, 0, 5);
  L = { n: 23, off: 0, sway: 1, surge: 2, open: 3, stall: 4, way: 1, a: 5, b: 10, hands: [[15, 16, 17, 18], [19, 20, 21, 22]],
    sided: [0, 1, 7, 8, 12, 13], stiff, damp: 0.7, lag: true, pools: POOLS, moves,
    gain: 0.8, every: 0.3, least: 0.18, swayK: 1.2, offMost: 0.18, breathe: 0.02, grip: [0.05, 0.025, 0.35, 0.12], under: 0.8, tremble: 1,
    rock: [0, 0, 0], reload: 0.5, gape: null, answer: null, handK: 0 };
  layouts.set(BEATS, L);
  return L;
}

// `make` is createGrapple, `BEATS` its table. `home()`: the side the
// rusher shows on.
export function driveGrapple(spec, home, BEATS, make, R, o) {
  const M = o.manner || {}, rock = M.rock ?? 1, heave = M.heave ?? 1;
  const fit = (g) => { g[5] *= heave; g[6] *= heave; g[10] *= heave; g[11] *= heave; g[8] *= rock; g[13] *= rock; };
  const P = createPassDrive(spec, layoutOf(BEATS), { start: Math.min(o.start ?? 0.2, 0.24), force: o.force ?? 1, rush: o.rush, home, fit });
  if (!P) return make(R, o);
  // The scheduler's own blow at contact, without its exchanges.
  const G = make(R, { ...o, start: Infinity });
  const hitOnly = G.step;
  G.drive = P.D;
  G.step = (S, t, go, hit = 1) => {
    P.rush = G.rush;
    P.step(go);
    hitOnly(S, t, false, hit * P.D.jolt);
    S.sway *= DRIVE.straight; S.stall *= DRIVE.stall;
    if (P.began) {
      G.beat = { ...P.move.src, name: P.move.name, by: P.by, off: P.g[0], sway: P.g[1], surge: P.g[2] };
      G.t0 = t; G.len = P.len; G.g = P.k;
      if (o.onBeat) o.onBeat(G.beat, G.n);
      G.n++;
    }
    const x = P.x, u = P.u;
    for (let i = 0; i < 5; i++) {
      S[PAIR[i]] = i === 4 ? Math.max(S.stall, x[4]) : S[PAIR[i]] + x[i] + u[i];
      S.a[BODY[i]] += x[5 + i] + u[5 + i];
      S.b[BODY[i]] += x[10 + i] + u[10 + i];
    }
    G.strain = P.strain;
    for (let h = 0; h < 2; h++) {
      const H = h ? G.gb : G.ga, c = 15 + 4 * h;
      H[0] = x[c]; H[1] = x[c + 1]; H[2] = x[c + 3]; H[3] = x[c + 2] + u[c + 2];
    }
    return S;
  };
  return G;
}
