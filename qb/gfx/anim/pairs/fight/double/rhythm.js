// The rhythm of a second blocker's fight: a jolt as he arrives, then one
// exchange after another. Each gathers, lands sharply and leaves room for
// the rusher to answer.
import { clamp, sat, smooth } from "../../math.js";

const DT = 1 / 60;
// len: seconds of the exchange. at: when the shove lands.
// into, round: yards toward the rusher and round him at the peak.
// pitch, rise, roll, twist: radians and yards at the peak.
// lift: how far the near hand rides up (+) or down at the peak.
const MOVES = {
  hit: { len: 0.42, at: 0, into: 0.1, round: 0, pitch: 0.2, rise: -0.07, roll: 0.16, twist: 0.2, lift: 0.08, grip: false },
  shove: { len: 0.56, at: 0.16, into: 0.13, round: 0.04, pitch: 0.16, rise: 0.07, roll: 0.12, twist: 0.3, lift: 0.14, grip: true },
  drive: { len: 0.68, at: 0.14, into: 0.14, round: -0.1, pitch: 0.24, rise: -0.08, roll: 0.2, twist: 0.18, lift: -0.08, grip: false, hold: 0.22 },
  wrench: { len: 0.6, at: 0.15, into: 0.06, round: 0.16, pitch: 0.1, rise: 0.05, roll: 0.26, twist: 0.38, lift: 0.12, grip: true },
};
const ORDER = ["shove", "wrench", "drive", "shove", "drive", "wrench"];

// A pulse that peaks `up` seconds in and dies away over `down`.
const pulse = (t, up, hold, down) => (t <= 0 ? 0 : t < up ? smooth(t / up) : 1 - smooth((t - up - hold) / down));

export function createRhythm(R) {
  let i = Math.floor(R() * ORDER.length), t = 0, len = 0.5, sg = 1, amp = 1, waited = 0, own = 0, struck = false;
  const M0 = MOVES.hit;
  const o = { kind: "", M: M0, n: 0, t: 0, next: 0, beat: 0, load: 0, back: 0, into: 0, round: 0, pitch: 0, rise: 0, roll: 0, twist: 0, lift: 0, began: false, landed: false, sg: 1, hand: 0, answered: false };

  function begin(kind) {
    const M = MOVES[kind];
    o.kind = kind; o.M = M; t = 0; waited = 0; struck = false;
    len = kind === "hit" ? M.len : M.len * (0.9 + R() * 0.22);
    amp = kind === "hit" ? 1 : 0.9 + R() * 0.25;
    sg = kind === "hit" ? 1 : -sg;
    o.sg = sg; o.began = true; o.landed = false;
    if (M.grip) o.hand ^= 1;
  }

  o.start = () => { o.n = 0; own = 0; begin("hit"); };
  o.stop = () => { o.kind = ""; o.beat = 0; o.n = 0; };

  // `push`: the rusher's shove back, 0..1. `calm`: 0..1 how much of the
  // fight is left.
  o.step = (push, calm) => {
    o.began = o.landed = false;
    if (!o.kind) return o;
    const M = o.M;
    if (push > 0.15) o.answered = true;
    // He takes the answer before he goes again.
    if (t > len - 0.05 && push > 0.4 && waited < 0.25) waited += DT;
    else t += DT;
    if (t >= len) { begin(ORDER[i++ % ORDER.length]); o.step(push, calm); o.began = true; return o; }
    const u = t - M.at;
    if (u >= 0 && !struck) { struck = true; o.n++; o.landed = true; }
    const hold = M.hold || 0.03;
    const b = pulse(u, M.at ? 0.09 : 0.06, hold, 0.28);
    const load = M.at ? Math.sin(Math.PI * sat(t / (M.at + 0.04))) : 0;
    // Without an answer from the rep he rocks back as if he had one.
    const after = u - 0.2 - hold;
    own = o.answered ? 0 : pulse(after, 0.1, 0, 0.2) * (M.at ? 0.7 : 1);
    const back = Math.max(own, clamp(push, 0, 1));
    const k = amp * calm;
    o.t = t; o.next = u < 0 ? -u : Math.max(0, len - t) + MOVES[ORDER[i % ORDER.length]].at;
    o.beat = sat(b * calm); o.load = load * k; o.back = back * calm;
    const net = b * k, ld = load * k, bk = back * calm;
    o.into = M.into * net - 0.06 * ld - 0.08 * bk;
    o.round = M.round * sg * (net - 0.5 * ld) - 0.04 * sg * bk;
    o.pitch = M.pitch * net - 0.1 * ld - 0.2 * bk;
    o.rise = M.rise * net - 0.05 * ld + 0.04 * bk;
    o.roll = M.roll * sg * (net - 0.6 * ld) - 0.1 * sg * bk;
    o.twist = M.twist * sg * (net - 0.6 * ld) - 0.15 * sg * bk;
    o.lift = M.lift * net - 0.06 * ld;
    return o;
  };
  return o;
}
