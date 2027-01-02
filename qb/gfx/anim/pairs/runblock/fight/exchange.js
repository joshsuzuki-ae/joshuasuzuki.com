// Runs the exchanges of one held run block: the blow at contact, then one
// exchange after another until the block ends. Each channel is thrown to
// its new value, runs a little past it and stays.
import { lerp, smooth } from "../../math.js";
import { MOVES, POOLS, OPENERS } from "./moves.js";

const DT = 1 / 60;
// Channel order.
export const SURGE = 0, SWAY = 1, SLIP = 2, TWIST = 3, OPEN = 4, A = 5, B = 9, N = 13;
const KEYS = ["surge", "sway", "slip", "twist", "open"];
// Channels whose sign follows the exchange's side.
const SIDED = [0, 1, 0, 1, 0, 0, 0, 1, 1, 0, 0, 1, 1];
// How much of a stance is left once it has been held a while.
const SETTLE = 0.72;
// Every exchange also rocks the pair across and back, at least `ROCK`
// far, so that even a straight shove moves them sideways.
const ROCK = 0.2, ROCK_T = 0.5;
// Under them the defender is worked out across the blocker and hauled
// back for as long as the hold lasts. Seconds from one side to the other.
const TRADE_T = 0.36;
const lot = (n, s) => { const v = Math.sin(n * 12.9898 + s * 78.233) * 43758.5453; return v - Math.floor(v); };

// Fast out, a little past, and back onto the mark.
function throwTo(u) {
  if (u >= 1) return 1;
  if (u <= 0) return 0;
  // Reaches the mark 60% of the way through and swings 12% past it.
  const s = smooth(u / 0.62), o = Math.sin(Math.PI * smooth((u - 0.3) / 0.7));
  return s + 0.12 * o * o;
}

// `hit`: strength of the blow at contact, 0 for none. `gain`: size of the
// exchanges. `wait`: seconds before the blow lands.
export function createExchange(name, R, { hit = 1, gain = 1, wait = 0.05, log = null } = {}) {
  const pool = POOLS[name] || POOLS.drive, openers = OPENERS[name] || OPENERS.drive;
  const now = new Float64Array(N), from = new Float64Array(N), goal = new Float64Array(N);
  const X = {
    now, rock: 0, trade: 0, name: "", side: 1, breaking: false,
    // The hand move each man began last: { kind, t, n }.
    hands: [{ kind: "hold", t: -9, n: 0 }, { kind: "hold", t: -9, n: 0 }],
    step, stop,
  };
  let t = 0, t0 = 0, span = 0.2, move = null, start = 0, len = 0, answered = true, g = 1, struck = !(hit > 0), tempo = 0.9 + R() * 0.2;
  let last = "", prev = "", spent = false, rockAt = -9, rockBy = 0, rockFrom = 0;
  let tradeFrom = 0, tradeBy = 0, tradeAt = 0.12, tradeT = TRADE_T, trades = 0;

  function aim(D, side, k, hitT) {
    for (let i = 0; i < N; i++) {
      const v = i < A ? D[KEYS[i]] : i < B ? D.a[i - A] : D.b[i - B];
      from[i] = now[i];
      goal[i] = v * k * (SIDED[i] ? side : 1);
    }
    t0 = t; span = hitT / 0.62;
    const by = goal[SWAY] || side * 0.01;
    rockFrom = X.rock; rockAt = t; rockBy = Math.sign(by) * Math.max(ROCK * Math.min(1.1, k), Math.abs(by));
    for (let m = 0; m < 2; m++) {
      const h = X.hands[m];
      h.kind = D.hand[m]; h.t = t + (m ? 0.04 : 0) + (D.hand[m] === "club" || D.hand[m] === "swim" ? -0.04 : 0); h.n++;
    }
  }
  function begin(n, side, k) {
    move = MOVES[n]; X.name = n; X.side = side;
    start = t; len = move.dur * tempo * (0.9 + R() * 0.25); answered = !move.then; g = k;
    aim(move, side, k, move.hit);
    if (n !== "strike") { prev = last; last = n; if (log) log.push(n); }
  }
  function pick(go) {
    if (!last) return openers[Math.floor(R() * openers.length)];
    // Whoever is taking ground is the one driving, more often than not.
    if (go > 0.8 && last !== "shove" && name !== "stalk" && R() < 0.3) return "shove";
    if (go < -0.8 && last !== "press" && R() < 0.3) return "press";
    // The next exchange turns the last one round.
    const was = goal[B], far = goal[OPEN];
    let n = pool[Math.floor(R() * pool.length)], best = n, score = -1;
    for (let i = 0; i < 8; i++) {
      if (n !== last && n !== prev) {
        const D = MOVES[n], v = Math.abs(D.b[0] - was) * 3 + Math.abs(D.open - far) * 6 + Math.abs(D.a[0] - goal[A]) * 3 + R();
        if (v > score) { score = v; best = n; }
        if (i >= 3) break;
      }
      n = pool[Math.floor(R() * pool.length)];
    }
    return best;
  }
  // `go`: speed of the pair toward the defender. `toward`: the side the
  // defender would rather go, or 0. `soon`: he is about to come free.
  function step(go, toward, soon) {
    if (!soon) spent = false;
    if (!struck) { if (t >= wait) { struck = true; begin("strike", R() < 0.5 ? 1 : -1, hit); } }
    // Held on past the moment he was to come free, they fight on.
    else if (soon && !spent && !X.breaking && t > 0.25) { X.breaking = true; begin("break", toward || X.side, gain); }
    else if (X.breaking && (!soon || t - start > 0.9)) { X.breaking = false; spent = !!soon; }
    else if (!X.breaking) {
      if (move && !answered && t - start >= move.then.at * tempo) { answered = true; aim(move.then, X.side, g, move.then.hit); }
      if (!move || t - start >= len) {
        const n = pick(go);
        // Mostly the other way from the last, so that the pair rocks.
        let side = R() < 0.8 ? -X.side : X.side;
        if (toward && (n === "shed" || n === "swim") && R() < 0.6) side = toward;
        begin(n, side, gain * (0.85 + R() * 0.3));
      }
    }
    const u = throwTo((t - t0) / span), ease = lerp(1, SETTLE, smooth((t - t0 - span) / 0.4));
    for (let i = 0; i < N; i++) now[i] = from[i] + (goal[i] * ease - from[i]) * u;
    const r = (t - rockAt) / ROCK_T;
    if (t >= tradeAt) {
      if (!trades || t - tradeAt >= tradeT) {
        if (trades) tradeAt += tradeT;
        tradeFrom = tradeBy; trades++;
        tradeBy = (trades & 1 ? -1 : 1) * Math.min(1.1, gain) * (0.8 + 0.35 * lot(trades, tempo));
        tradeT = TRADE_T * tempo * (0.85 + 0.3 * lot(trades + 50, tempo));
      }
      // Quicker going out than settling in.
      const w = (t - tradeAt) / tradeT;
      X.trade = tradeFrom + (tradeBy - tradeFrom) * smooth(w * (1.4 - 0.4 * w));
    }
    X.rock = rockFrom * (1 - smooth(r / 0.35)) + rockBy * (r < 0.35 ? smooth(r / 0.35) : 1 - smooth((r - 0.35) / 0.65));
    t += DT;
    return now;
  }
  // Lets every channel fall away once the block is over.
  function stop(k) {
    for (let i = 0; i < N; i++) now[i] *= 1 - k;
    X.rock *= 1 - k; X.trade *= 1 - k;
  }
  return X;
}
