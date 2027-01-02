// The exchanges of a held run block, chosen by the simulation's fight.
// Stands in for createExchange() of runblock/fight/exchange.js and fills
// the same channels from the same table of moves.
import { clamp, lerp, smooth } from "../math.js";
import { MOVES } from "../runblock/fight/moves.js";
import { DRIVE, DT, driveOf, kindOf, pickMove } from "./read.js";
import { drivePile } from "./pile.js";
import { createSteady } from "./steady.js";

const SURGE = 0, SWAY = 1, SLIP = 2, TWIST = 3, OPEN = 4, A = 5, B = 9, N = 13;
const KEYS = ["surge", "sway", "slip", "twist", "open"];
const SIDED = [0, 1, 0, 1, 0, 0, 0, 1, 1, 0, 0, 1, 1];
const SETTLE = 0.75;
// The rock across and back that comes with each exchange. Exchanges come
// quicker here than in createExchange and the simulation sways the pair
// too, so it is capped at ROCK_MOST and takes RISE of ROCK_T to go out.
const ROCK = 0.2, ROCK_MOST = 0.22, ROCK_T = 0.6, RISE = 0.45;

// Moves for each kind of beat, by who makes it. The second list fills
// the beat out.
const BLOCKER = {
  drive: [["shove"], ["twist", "rock", "shove"]],
  anchor: [["shove", "twist"], ["rock", "twist"]],
  reset: [["fight", "rock"], ["twist", "shove"]],
  lean: [["twist", "rock"], ["rock", "twist", "shove"]],
};
const DEFENDER = {
  drive: [["press"], ["club", "shed", "press"]],
  club: [["club", "shed"], ["shed", "press"]],
  swim: [["swim"], ["shed", "club"]],
  rip: [["shed", "press"], ["club", "press"]],
  pull: [["tug", "lock"], ["rock", "twist"]],
  lean: [["shed", "mirror", "rock"], ["rock", "shed", "press"]],
};
const SPARE = { 1: ["shove", "twist"], "-1": ["press", "club"] };

function throwTo(u) {
  if (u >= 1) return 1;
  if (u <= 0) return 0;
  const s = smooth(u / 0.62), o = Math.sin(Math.PI * smooth((u - 0.3) / 0.7));
  return s + 0.12 * o * o;
}
const val = (M, i) => (i < A ? M[KEYS[i]] || 0 : (i < B ? M.a[i - A] : M.b[i - B]) || 0);

// `make` is createExchange and `lev()` the side the blocker has leverage
// on; the rest are createExchange's arguments.
export function driveExchange(spec, lev, make, name, R, o = {}) {
  const D = driveOf(spec, { every: 0.34, any: true, back: true });
  if (!D) return make(name, R, o);
  const { hit = 1, gain = 1, wait = 0.05, log = null } = o;
  const now = new Float64Array(N), cur = new Float64Array(N), from = new Float64Array(N), goal = new Float64Array(N);
  const X = {
    now, rock: 0, trade: 0, name: "", side: 1, count: 0, age: 0, breaking: false, drive: D, pile: drivePile(spec), steady: createSteady(),
    hands: [{ kind: "hold", t: -9, n: 0 }, { kind: "hold", t: -9, n: 0 }],
    step, stop,
  };
  const space = name === "stalk" || name === "screen";
  let t = 0, t0 = 0, span = 0.2, start = 0, last = "", struck = !(hit > 0), held = false, spent = false, broke = 0;
  let then = null, rockAt = -9, rockBy = 0, rockFrom = 0, w = 0, i0 = Math.floor(D.R() * 6);
  let tradeFrom = 0, tradeBy = 0, tradeAt = 0, tradeT = 0.36, tr = 0, rk = 0;
  const kept = new Float64Array(N);

  // Each exchange works the defender out across the blocker and the next
  // hauls him back. The trade reaches further the way a beat names and
  // toward the side the fight leans.
  function trade(dir, told, k, len) {
    const L = lev() || 1, way = -L * dir, was = Math.sign(tradeBy);
    const sg = was ? -was : way;
    const lean = 1 + 0.2 * -L * sg * D.side + (told ? 0.2 * sg * way : 0);
    tradeFrom = tr; tradeAt = t; tradeT = clamp(len, 0.36, 0.45);
    tradeBy = sg * clamp(k, 0.85, 1.15) * (0.9 + 0.2 * D.R()) * lean * DRIVE.trade;
  }

  function hands(h0, h1) {
    for (let m = 0; m < 2; m++) {
      const h = X.hands[m], kind = m ? h1 : h0;
      h.kind = kind; h.t = t + (m ? 0.04 : 0); h.n++;
    }
  }
  // `dir`: the way the pair is carried across. `lead`: along.
  function aim(M, dir, k, hitT, lead, sway, along = 1) {
    const side = (M.sway || M.twist || 1) < 0 ? -dir : dir;
    for (let i = 0; i < N; i++) {
      from[i] = cur[i];
      goal[i] = val(M, i) * k * (SIDED[i] ? side : 1);
    }
    if (lead) {
      // Whoever has the exchange carries the pair his way and gets under
      // the other man.
      const W = lead > 0 ? A : B, L = lead > 0 ? B : A;
      goal[SURGE] = lead * Math.max(0.14 * k, goal[SURGE] * lead) * along;
      if (goal[W] < 0.06 * k) goal[W] = 0.1 * k;
      if (goal[W + 1] < 3 * k) goal[W + 1] = 5 * k;
      const bent = M === MOVES.club || M === MOVES.swim || M === MOVES.tug;
      if (goal[L + 1] > 4 * k && !bent) goal[L + 1] = 0;
      const d = goal[W] - goal[L], least = (bent ? 0 : 0.12) * k;
      if (d < least && M !== MOVES.tug) { goal[W] += (least - d) / 2; goal[L] -= (least - d) / 2; }
    }
    goal[SURGE] *= DRIVE.surge;
    goal[SWAY] *= sway;
    t0 = t; span = hitT / 0.62;
    rockFrom = rk; rockAt = t; rockBy = dir * Math.min(ROCK_MOST, Math.max(ROCK * Math.min(1.1, k), Math.abs(M.sway * k)) * sway);
    X.side = side;
  }
  function begin(n, dir, k, lead, sway, along) {
    const M = MOVES[n];
    X.name = n; X.count++; start = t; then = null;
    aim(M, dir, k, M.hit || 0.16, lead, sway, along);
    hands(M.hand[0], M.hand[1]);
    if (n !== "strike") { last = n; if (log) log.push(n); }
  }
  function choose(ex) {
    const T = (ex.by > 0 ? BLOCKER : DEFENDER)[ex.kind] || (ex.by > 0 ? BLOCKER : DEFENDER).drive;
    let names = T[ex.part && !ex.turned ? 1 : 0];
    if (space && ex.kind !== "drive" && !ex.part) names = ["mirror", ...names];
    return pickMove(MOVES, names, i0 + ex.n, last) || pickMove(MOVES, SPARE[ex.lead], 0) || Object.keys(MOVES)[0];
  }
  function play() {
    const ex = D.ex, k = gain * ex.k * DRIVE.run, K = kindOf(ex.kind);
    const n = choose(ex), along = 0.6 + 0.4 * Math.min(1, Math.abs(K.go));
    const two = !!D.helper || name === "double";
    begin(n, ex.dir, k, ex.lead, D.swayOf(), along);
    trade(ex.dir, ex.told && !ex.part && !ex.turned, gain * ex.k * DRIVE.run, ex.len);
    // The gap gives as the simulation's does, and from one exchange to
    // the next.
    goal[OPEN] += 0.06 * K.open * k;
    if (!two) {
      const g = Math.min(1.1, k);
      goal[SWAY] = ex.dir * Math.max(0.16 * g, goal[SWAY] * ex.dir);
      goal[TWIST] = ex.dir * Math.max(0.16 * g, goal[TWIST] * ex.dir);
      goal[SLIP] = (ex.n % 2 ? 0.1 : -0.08) * g;
      goal[OPEN] = ex.n % 2 ? Math.max(goal[OPEN], 0.1 * g) : Math.min(goal[OPEN], -0.1 * g);
    }
    if (ex.kind === "pull") {
      // Pulled on past him, the blocker stumbles forward.
      goal[A] = 0.24 * k; goal[A + 1] = 6 * k; goal[B] = -0.1 * k; goal[B + 1] = -4 * k; goal[OPEN] = 0.1 * k;
      X.hands[0].kind = "ride"; X.hands[1].kind = "wrench";
    } else if (ex.kind === "anchor" && !ex.part) { goal[A + 1] += 4 * k; goal[B] -= 0.06 * k; }
    else if (ex.kind === "rip" && !ex.part) { goal[B + 1] += 4 * k; goal[A] -= 0.08 * k; }
    if (ex.part && !ex.turned) {
      // Hands fight on while the same man keeps the ground.
      goal[SURGE] *= 0.7; goal[A] *= 0.8; goal[B] *= 0.8;
      if (ex.by > 0) { X.hands[0].kind = ex.n % 2 ? "punch" : "wrench"; X.hands[1].kind = "ride"; }
      else { X.hands[0].kind = "hold"; X.hands[1].kind = ex.kind === "swim" ? "swim" : ex.n % 2 ? "punch" : "slide"; }
    }
    // Out in space the blocker stays over his feet whoever drives.
    if (name === "stalk") goal[A] = Math.max(goal[A], 0) + 0.06 * k;
    if (two) {
      // Doubled, he stays in over his feet with a hand free for the second man.
      goal[B] = clamp(goal[B] + 0.06 * k, 0, 0.2 * k); goal[B + 1] = Math.max(goal[B + 1], 2 * k);
      goal[B + 2] = clamp(goal[B + 2], -0.2, 0.2); goal[B + 3] = clamp(goal[B + 3], -0.15, 0.15);
      goal[TWIST] *= 0.5; goal[OPEN] = Math.min(goal[OPEN], 0);
      // Two men carry him back, and his own shoves only check that.
      goal[SURGE] = (ex.lead > 0 ? 0.16 : D.back > 0.5 ? -0.12 : 0.02) * k;
      if (X.hands[1].kind !== "ride") X.hands[1].kind = "hold";
    }
  }
  function strike() {
    struck = true;
    const ex = D.ex, k = hit * D.jolt * 1.1;
    if (ex.lead > 0 || !MOVES.press) {
      begin(MOVES.strike ? "strike" : choose(ex), ex.dir, k, 1, 1, 1.4);
      // The defender digs back in.
      if (MOVES.strike && MOVES.strike.then) then = { M: MOVES.strike.then, at: t + MOVES.strike.then.at, dir: ex.dir, k };
    }
    else {
      // The defender won the meeting.
      begin("press", ex.dir, k * 1.2, -1, 1, 1.4);
      goal[A] -= 0.1 * k; goal[A + 3] += 0.1 * ex.dir * k; goal[B + 3] += 0.1 * ex.dir * k;
      span = 0.12 / 0.62;
    }
    trade(ex.dir, ex.told, gain * D.jolt, 0.36);
  }

  function step(go, toward, soon) {
    D.step();
    if (D.began) held = true;
    const J = X.pile;
    if (J.began) {
      // Piled into, the struck man is driven through and the other rides it.
      hands(J.first ? "ride" : "punch", J.first ? "punch" : "ride");
      start = t; then = null;
    }
    if (!soon) spent = false;
    if (!struck) { if (t >= wait && held) { held = false; strike(); } }
    else if (soon && !spent && !X.breaking && t > 0.25 && MOVES.break) {
      X.breaking = true; broke = t; held = false;
      begin("break", D.ex.win && D.ex.told ? D.ex.dir : toward || D.ex.dir, gain * Math.max(1, D.ex.k), -1, DRIVE.sway);
    } else if (X.breaking && (!soon || t - broke > 0.9)) { X.breaking = false; spent = !!soon; held = true; }
    else if (!X.breaking && held && (t - start > 0.16 || !X.count) && !(J.on && J.u < 0.35)) { held = false; play(); }
    else if (then && t >= then.at) { aim(then.M, then.dir, then.k, then.M.hit || 0.13, 1, 1, 1); then = null; }
    // Between long exchanges they trade on.
    else if (X.count && t - tradeAt > tradeT + 0.04) trade(D.ex.dir, false, gain * D.ex.k * DRIVE.run, 0.36);
    X.age = t - start;
    const tw = clamp((t - tradeAt) / tradeT, 0, 1);
    tr = tradeFrom + (tradeBy - tradeFrom) * smooth(tw * (1.4 - 0.4 * tw));
    const u = throwTo((t - t0) / span), ease = lerp(1, SETTLE, smooth((t - t0 - span) / 0.4));
    for (let i = 0; i < N; i++) cur[i] = from[i] + (goal[i] * ease - from[i]) * u;
    const r = (t - rockAt) / ROCK_T;
    rk = rockFrom * (1 - smooth(r / RISE)) + rockBy * (r < RISE ? smooth(r / RISE) : 1 - smooth((r - RISE) / (1 - RISE)));

    // How the fight stands underneath the exchanges.
    if (X.count) w = Math.min(1, w + DT * 4);
    const p = D.push * w * gain, l = D.lev * w * gain, s = D.side * w * gain * (D.helper ? 0.4 : 1), st = D.strain * w;
    for (let i = 0; i < N; i++) now[i] = cur[i];
    now[SURGE] += D.helper ? 0.08 - 0.16 * D.back : 0.06 * p;
    now[SWAY] += 0.1 * s;
    now[TWIST] += 0.12 * s;
    now[OPEN] -= 0.01 * st;
    now[A] += 0.12 * p + 0.03 * l; now[B] -= (D.helper || name === "double" ? 0.03 + 0.09 * D.back : 0.12) * p + 0.03 * l;
    now[A + 1] += 6 * l + 2 * st; now[B + 1] += -6 * l + 2 * st;
    now[A + 2] += 0.08 * s; now[B + 2] += 0.1 * s;
    now[A + 3] = clamp(now[A + 3] + 0.1 * s, -0.4, 0.4); now[B + 3] = clamp(now[B + 3] + 0.1 * s, -0.4, 0.4);
    // Thrown about by the simulation, they hold what they had.
    const keep = X.steady.keep, body = keep + (1 - keep) * 0.08;
    if (keep < 1) for (let i = 0; i < N; i++) now[i] = kept[i] + (now[i] - kept[i]) * (i < A ? keep : body);
    kept.set(now);
    if (keep < 1) { X.trade += (tr - X.trade) * keep; X.rock += (rk - X.rock) * keep; } else { X.trade = tr; X.rock = rk; }
    t += DT;
    return now;
  }
  function stop(k) {
    for (let i = 0; i < N; i++) { now[i] *= 1 - k; cur[i] *= 1 - k; }
    X.rock *= 1 - k; X.trade *= 1 - k; rk *= 1 - k; tr *= 1 - k;
    kept.set(now);
  }
  return X;
}
