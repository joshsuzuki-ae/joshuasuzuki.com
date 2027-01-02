// The fight inside a held rep: the hit as the two meet, then exchange
// after exchange for as long as it lasts. Each beat throws the pair into
// a new shape quickly and holds it there under strain.
import { clamp, sat, smooth, ramp } from "../../math.js";
import { nextBeat } from "./plan.js";

const DT = 1 / 60;
const fol = () => ({ x: 0, v: 0 });
function to(o, g, w, z, top = 99) {
  for (let i = 0; i < 2; i++) { o.v += ((g - o.x) * w * w - 2 * z * w * o.v) * (DT / 2); o.v = clamp(o.v, -top, top); o.x += o.v * (DT / 2); }
  return o.x;
}
const PAIR = ["off", "sway", "surge", "open", "stall"];
const BODY = ["pitch", "rise", "turn", "roll", "nod"];
// The fastest each channel of BODY moves, per second.
const TOP = [2.5, 1.3, 4.2, 3.5, 5];
const man = () => ({ pitch: 0, rise: 0, turn: 0, roll: 0, nod: 0 });

export const blankShape = () => ({ off: 0, surge: 0, drive: 0, sway: 0, open: 0, stall: 0, fa: 1, fb: 1, arcW: 0, arcA: 0, loose: 0, a: man(), b: man() });

// A sharp rise and a slower fall.
const pulse = (t, up, down) => (t <= 0 ? 0 : t < up ? smooth(t / up) : Math.exp(-(t - up) / down) * (1 - ramp(t, up + down * 2.5, up + down * 4)));

// How one pair's fight differs from its neighbours': how much goes into
// rocking sideways and into heaving up and down, and how far sideways
// the hit throws the blocker.
export const MANNERS = [
  { rock: 1.0, heave: 1.0, hit: -1 },
  { rock: 0.85, heave: 1.2, hit: -0.6 },
  { rock: 1.1, heave: 0.95, hit: -1.1 },
  { rock: 0.9, heave: 1.1, hit: -0.8 },
];

// `onBeat(beat, n)` hears of each new beat. `manner` is one of MANNERS.
export function createGrapple(R, { rush, block, start = 0.2, tempo = 1, force = 1, manner = MANNERS[0], onBeat }) {
  const KM = [manner.heave, manner.heave * 1.15, 1, manner.rock, 1];
  const F = PAIR.map(fol), FA = BODY.map(fol), FB = BODY.map(fol);
  const G = {
    rush, beat: null, n: 0, t0: 0, len: 0, g: 1, strain: 0,
    // Per man [slide round, slide up, twist, flare].
    ga: [0, 0, 0, 0], gb: [0, 0, 0, 0],
    // The hit: `crush` presses them together, `kick` throws the blocker back.
    crush: 0, kick: 0,
    step,
  };
  const wasA = [0, 0, 0, 0, 0], wasB = [0, 0, 0, 0, 0];
  let next = start, lastAtk = "", lastAns = "", since = 0;
  const ph = R() * 6.28;

  function begin(t) {
    for (let i = 0; i < 5; i++) { wasA[i] = FA[i].x; wasB[i] = FB[i].x; }
    const b = nextBeat(R, G.n, G.rush, block, G.beat, lastAtk, lastAns);
    if (b.by) lastAtk = b.name; else lastAns = b.name;
    G.beat = b; G.t0 = t; G.len = b.dur * tempo * (0.92 + R() * 0.35) + (G.n > 3 ? R() * 0.12 : 0);
    G.g = force * (0.85 + R() * 0.3);
    next = t + G.len;
    if (onBeat) onBeat(b, G.n);
    G.n++;
  }

  // Fills S for time t. `go` false stops new beats.
  function step(S, t, go, hit = 1) {
    if (go && t >= next) begin(t);
    const b = G.beat, u = b ? t - G.t0 : 0, g = b ? G.g : 0;
    // Whoever strikes moves first; the other is carried a moment later.
    const lag = smooth((u - 0.02) / 0.06);
    for (let i = 0; i < 5; i++) S[PAIR[i]] = to(F[i], b ? b[PAIR[i]] * (i === 4 ? 1 : i === 1 ? g * 1.5 : i === 0 ? g * 1.6 : i === 3 ? g * (b.open < 0 ? 1 : 2) : g) : 0, i === 4 ? 16 : 14, 0.85, i === 4 ? 99 : 2.2);
    for (let i = 0; i < 5; i++) {
      const ka = b && b.by === 0 ? 1 : lag, kb = b && b.by === 1 ? 1 : lag;
      S.a[BODY[i]] = to(FA[i], b ? wasA[i] + (b.a[i] * g * KM[i] - wasA[i]) * ka : 0, 24, 0.75, TOP[i]);
      S.b[BODY[i]] = to(FB[i], b ? wasB[i] + (b.b[i] * g * KM[i] - wasB[i]) * kb : 0, 24, 0.75, TOP[i]);
    }
    for (let i = 0; i < 4; i++) { G.ga[i] = b ? b.ga[i] * g : 0; G.gb[i] = b ? b.gb[i] * g : 0; }
    // Strain held between beats.
    since += DT;
    G.strain = b ? sat(u / 0.15) : 0;
    const tr = 0.02 * G.strain * Math.sin(since * 17 + ph);
    S.a.roll += tr; S.b.roll -= tr * 0.8; S.a.turn += tr * 0.8;

    // The hit. It starts from nothing, so that taking the bodies over
    // carries it through.
    const c = (G.crush = pulse(t - 0.01, 0.07, 0.08) * hit), k = (G.kick = pulse(t - 0.05, 0.1, 0.2) * hit);
    const sd = manner.hit, up = 1.6 - 0.6 * Math.abs(sd);
    S.open -= 0.04 * c;
    S.a.pitch += -0.36 * k * up + 0.06 * c; S.a.rise += 0.18 * k * up - 0.06 * c; S.a.roll += 0.3 * k * sd; S.a.turn += 0.25 * k * sd; S.a.nod += 0.45 * k;
    S.b.pitch += 0.2 * c - 0.1 * k; S.b.rise += -0.08 * c + 0.05 * k; S.b.roll -= 0.2 * k * sd; S.b.turn -= 0.25 * k * sd; S.b.nod -= 0.2 * c;
    S.sway += 0.08 * k * sd; S.off += 0.03 * k;
    S.stall = Math.max(S.stall, clamp(pulse(t, 0.04, 0.14) * 1.3, 0, 1) * hit);
    return S;
  }
  return G;
}
