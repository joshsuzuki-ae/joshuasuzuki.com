// The second blocker of a double team in pass protection, driven by the
// simulation's fight. Stands in for createRhythm() of
// fight/double/rhythm.js, and keeps a helper nearer his own ground.
import { clamp, sat, smooth } from "../math.js";
import { DRIVE, DT, driven, createDrive, fightOf } from "./read.js";

const MOVES = {
  hit: { len: 0.42, at: 0, into: 0.1, round: 0, pitch: 0.2, rise: -0.07, roll: 0.16, twist: 0.2, lift: 0.08, grip: false },
  shove: { len: 0.56, at: 0.06, into: 0.13, round: 0.04, pitch: 0.16, rise: 0.07, roll: 0.12, twist: 0.3, lift: 0.14, grip: true },
  drive: { len: 0.68, at: 0.06, into: 0.14, round: 0.06, pitch: 0.18, rise: -0.05, roll: 0.2, twist: 0.18, lift: -0.08, grip: false, hold: 0.22 },
  wrench: { len: 0.6, at: 0.06, into: 0.06, round: 0.16, pitch: 0.1, rise: 0.05, roll: 0.26, twist: 0.38, lift: 0.12, grip: true },
  // Gathering himself while the rusher has the exchange.
  brace: { len: 0.5, at: 0.1, into: 0.02, round: 0.08, pitch: 0.03, rise: -0.06, roll: 0.16, twist: 0.22, lift: -0.1, grip: true },
};
const KIND = { drive: "drive", anchor: "shove", reset: "shove", lean: "wrench" };
const pulse = (t, up, hold, down) => (t <= 0 ? 0 : t < up ? smooth(t / up) : 1 - smooth((t - up - hold) / down));

// ---- Where he may go to work.

// How far off helper `p` may look for rusher `d` unasked, where he would
// look `far`. `loose`: a rusher coming free. `keep`: one he has already.
export function helpReach(s, p, d, far, loose, keep) {
  if (!driven(s)) return far;
  const H = DRIVE.helper;
  if (!loose) {
    const f = fightOf(s, p.id, d.id, s.t || 0);
    if (f) return far;
  }
  return Math.min(far, (loose ? H.loose : H.reach) + (keep ? 0.7 : 0));
}
// Share of the way he makes for a teammate running by.
export const helpWay = (J) => (J && J.drive ? DRIVE.helper.way : 1);

// Fits job `J` of helper `p` to the fight: how far off his spot he may be
// drawn, and the reader his rhythm follows.
export function driveJob(s, p, J) {
  if (!driven(s)) return J;
  const H = DRIVE.helper;
  let K = J.drive;
  if (!K) K = J.drive = { s, on: null, D: null };
  K.s = s;
  if (J.id === null) { K.on = null; K.D = null; return J; }
  J.far = Math.min(J.far, J.mode === "meet" ? H.meet : J.given ? H.given : H.found);
  if (J.mode !== "help") { K.on = null; K.D = null; }
  else if (K.on !== J.id) { K.on = J.id; K.D = createDrive(() => K.s, p.id, J.id, { every: 0.34, any: true }); }
  return J;
}

// ---- His rhythm.

const sideOf = (J) => (J && J.mate && J.mate.side) || 1;

// `make` is createRhythm. `job()` gives the job he works on.
export function driveRhythm(make, R, job) {
  const o = make(R);
  let D = null, t = 0, len = 0.5, sg = 1, amp = 1, struck = false, backAt = -9, backK = 0, owed = false, since = 0;
  const start0 = o.start, stop0 = o.stop, step0 = o.step;

  function begin(kind, k, dir, l) {
    const M = MOVES[kind];
    o.kind = kind === "brace" ? "shove" : kind; o.M = M; t = 0; struck = false;
    len = l || M.len; amp = k; sg = dir || -sg;
    o.sg = sg; o.began = true; o.landed = false;
    if (M.grip) o.hand ^= 1;
  }
  o.start = () => {
    const J = job();
    D = (J && J.drive && J.drive.D) || null;
    if (!D) return start0();
    o.drive = D;
    D.step();
    o.n = 0; since = 0; owed = false; backAt = -9;
    begin("hit", D.jolt, 1);
  };
  o.stop = () => { if (D) { D = null; o.drive = null; } stop0(); };

  function take() {
    const ex = D.ex, side = sideOf(job());
    // Round the rusher, away from his teammate, is toward his own side.
    const dir = ex.told ? ex.dir * side : -sg;
    if (ex.lead > 0) {
      let kind = KIND[ex.kind] || "shove";
      if (ex.part && !ex.turned) kind = o.kind === "wrench" ? "shove" : "wrench";
      else if (kind === o.kind) kind = kind === "drive" ? "shove" : "drive";
      begin(kind, ex.k * (ex.help ? 1.2 : 1), dir, ex.len);
    } else {
      // The rusher shoves back into him.
      backAt = since; backK = clamp(ex.k * (ex.part ? 0.8 : 1.1), 0, 1.1);
      o.kind = "shove"; o.M = MOVES.brace; t = -0.18; len = ex.len; amp = ex.k; sg = dir; struck = false;
      o.sg = sg; o.began = true; o.hand ^= 1;
    }
  }

  o.step = (push, calm) => {
    if (!D) return step0(push, calm);
    o.began = o.landed = false;
    if (!o.kind) return o;
    D.step();
    since += DT; t += DT;
    if (D.began) owed = true;
    if (owed && since > 0.28 && (t > 0.16 || o.M === MOVES.hit)) { owed = false; take(); }
    const M = o.M, u = t - M.at, brace = M === MOVES.brace;
    if (u >= 0 && !struck) { struck = true; if (!brace) { o.n++; o.landed = true; } }
    const hold = Math.max(M.hold || 0.06, len - M.at - 0.2);
    const b = pulse(u, M.at ? 0.09 : 0.06, hold, 0.3);
    const load = M.at ? Math.sin(Math.PI * sat(t / (M.at + 0.04))) : 0;
    // The rep answers every shove; he gives to it only once the rusher has the exchange.
    const back = clamp(Math.max(pulse(since - backAt, 0.08, 0.16, 0.24) * backK, clamp(push, 0, 1) * (D.ex.lead < 0 ? 1 : 0.15)), 0, 1);
    const k = amp * calm, net = b * k, ld = load * k, bk = back * calm;
    const p = D.push * calm, l = D.lev * calm, st = D.strain * calm;
    const s = D.side * sideOf(job()) * calm;
    o.next = u < 0 ? -u : Math.max(0, len - t) + 0.1;
    o.beat = brace ? 0 : sat(b * calm); o.load = load * k; o.back = bk;
    o.into = (M.into * net - 0.03 * ld - 0.06 * bk) * (0.5 + 0.5 * DRIVE.surge) + 0.03 * p;
    o.round = (M.round * sg * (net - 0.5 * ld) - 0.04 * sg * bk) * DRIVE.straight + 0.04 * s;
    o.pitch = M.pitch * net - 0.05 * ld - 0.2 * bk + 0.1 * p;
    o.rise = M.rise * net - 0.05 * ld + 0.04 * bk - 0.035 * l - 0.015 * st;
    o.roll = M.roll * sg * (net - 0.6 * ld) - 0.1 * sg * bk + 0.08 * s;
    o.twist = M.twist * sg * (net - 0.6 * ld) - 0.15 * sg * bk + 0.1 * s;
    o.lift = M.lift * net - 0.06 * ld + 0.04 * st * Math.sin(since * 9);
    return o;
  };
  return o;
}
