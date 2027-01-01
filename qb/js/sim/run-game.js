import { GOAL_OPP } from "./field.js";
import { COVERAGES } from "./defense.js";
import { clamp } from "./geom.js";
import { log } from "./math.js";

// The run game: what a handoff gains. This is a result model, not blocks and
// fits. It reads the box the defense actually lined up in, the side and type
// of run, how much run the defense expected, the call it is in, the back,
// and the down and distance, and gives a mean, a spread and the chance of a
// long one; `rollRun` rolls the yards.
//
// The interface a game or the engine uses is `runCall` (which run this snap
// hands off, and where), `runOutlook` (the model) and `rollRun` (the dice).
// A deeper model with real blocking can replace the last two behind the same
// shapes. The picture of the run is a separate module (run-film.js).

// The runs. base: yards against an even box; box: yards per extra blocker;
// sd: spread; key: yards lost per 10% the defense leans run (the draw lives
// on a defense playing pass; the counter likes one flowing to the run);
// blitz: against a pressure call; bust: chance of a long one; gap: where it
// hits, in yards outside the ball; lead: wants a lead blocker.
export const RUN_TYPES = {
  insideZone: { name: "Inside Zone", base: 3.8, box: 1.25, sd: 2.6, key: 0.3, blitz: 0, bust: 0.045, gap: 1.5, blurb: "Double teams and a cutback: steady against a light box." },
  wideZone: { name: "Wide Zone", base: 3.9, box: 1.1, sd: 3.3, key: 0.34, blitz: 0.6, bust: 0.07, gap: 6.2, blurb: "Stretch the front and cut: big when the edge is light; sets up boot and play-action." },
  duo: { name: "Duo", base: 3.5, box: 0.7, sd: 1.8, key: 0.2, blitz: -0.3, bust: 0.03, gap: 1.1, blurb: "Two double teams downhill: dependable yards even into a loaded box." },
  power: { name: "Power", base: 3.6, box: 0.9, sd: 2.0, key: 0.22, blitz: -0.6, bust: 0.035, gap: 2.7, lead: true, blurb: "A pulling guard at the point of attack: short-yardage muscle." },
  counter: { name: "Counter", base: 3.7, box: 1.0, sd: 3.4, key: -0.1, blitz: -1.4, bust: 0.075, gap: 2.8, blurb: "Misdirection: punishes linebackers who flow fast to the run; dies against penetration." },
  draw: { name: "Draw", base: 3.3, box: 1.0, sd: 3.0, key: 0.55, blitz: 1.0, bust: 0.06, gap: 0.6, blurb: "Looks like pass: gashes a defense that is rushing upfield and dropping deep." },
};

// The run each option play hands off when the quarterback gives.
const GIVES = { rpoSlants: "wideZone", rpoStick: "insideZone", shovel: "insideZone", zoneRead: "insideZone" };

// Which run this snap hands off and to which side (+1 is the offense's
// right). A game names them (setup.runType, setup.runSide); otherwise the
// playbook's run play does, then the concept; the side is the call side.
export function runCall(state) {
  const named = state.setup.runType || (state.book && state.book.runType) || GIVES[state.concept];
  return { runType: RUN_TYPES[named] ? named : "insideZone", side: state.setup.runSide || state.dir || 1 };
}

const HAT = { DL: 1, EDGE: 1, LB: 1, S: 0.85, CB: 0.55 };

// Keeps where everyone stood at the snap, so that the box is read as it
// was lined up however the blocking moves before the handoff.
export function keepBox(state) {
  const at = {};
  for (const p of state.defense) at[p.id] = [p.x, p.y];
  for (const p of state.offense) at[p.id] = [p.x, p.y];
  state.boxAt = at;
}

// Defenders who can fit the run and the men who can block them, by side.
export function runBox(state, side) {
  const hats = { play: 0, back: 0, count: 0 };
  const at = state.boxAt || {};
  for (const d of state.defense) {
    const k = at[d.id];
    const dx = (k ? k[0] : d.x) - state.ballX;
    const depth = (k ? k[1] : d.y) - state.los;
    // A defensive back counts only if he is really in the box, not over a slot.
    const back = d.pos === "CB" || d.pos === "S";
    let w = 0;
    if (Math.abs(dx) <= (back ? 4.6 : 6.5) && depth <= 6.5) w = HAT[d.pos] ?? 0.6;
    else if (Math.abs(dx) <= (back ? 6 : 7.5) && depth <= 9.5) w = d.pos === "S" ? 0.45 : d.pos === "LB" ? 0.6 : 0;
    if (!w) continue;
    if (w >= 0.55) hats.count += 1;
    if (dx * side > -0.6) hats.play += w;
    else hats.back += w;
  }
  const blk = { play: 2.5, back: 2.5, count: 5 };
  for (const p of state.offense) {
    if (p.pos !== "TE" && p.pos !== "FB") continue;
    const dx = (at[p.id] ? at[p.id][0] : p.x) - state.ballX;
    const skill = p.blockSkill ?? 1;
    if (p.pos === "FB" || Math.abs(dx) < 1.5) {
      blk.play += 0.8 * skill; // a lead blocker goes where the ball goes
      blk.count += 1;
    } else if (Math.abs(dx) < 5.6) {
      if (dx * side > 0) blk.play += 0.75 * skill;
      else blk.back += 0.75 * skill;
      blk.count += 1;
    }
  }
  return { hats, blk, edge: blk.play - hats.play + 0.5 * (blk.back - hats.back) };
}

// Mean and spread of the run, with the reasons that moved it. opts:
//   runType, side  the run (see `runCall`)
//   runRead        how much run the defense expected, 0 to 1 (the snap's by default)
//   runKey         the share of its yards a defense that has seen this run
//                  takes back (0 by default)
// `factors` lists what moved the mean by a third of a yard or more.
export function runOutlook(state, opts = {}) {
  const call = runCall(state);
  const runType = RUN_TYPES[opts.runType] ? opts.runType : call.runType;
  const side = opts.side || call.side;
  const type = RUN_TYPES[runType];
  const box = runBox(state, side);
  const back = state.byRole.rb;
  const factors = [];
  let mean = type.base;
  const push = (label, v) => {
    mean += v;
    if (Math.abs(v) >= 0.35) factors.push({ label, v });
  };
  push(box.edge >= 0 ? "numbers" : "outnumbered", type.box * box.edge);
  const runRead = opts.runRead ?? state.runCred ?? 0.5;
  const lean = runType === "draw" ? (runRead < 0.5 ? "drawVsPass" : "drawVsRun") : type.key < 0 ? "flowed" : runRead > 0.5 ? "keyed" : "unexpected";
  push(lean, -type.key * (runRead - 0.5) * 10 - (opts.runKey || 0) * 6);
  // The option: the man the quarterback read. An RPO's conflict defender who
  // dropped is out of the fit, and one who triggered is in it; a zone read's
  // end who crashed has the back.
  if (state.drop.option) push(state.endCrash ? "endCrashed" : "endSat", state.endCrash ? -3.75 : 1.5);
  // The shovel option's end: chasing the back, he's in on the give.
  else if (state.drop.shovel && state.conflictId) push(state.rpoBite ? "endCrashed" : "endSat", state.rpoBite ? -3.75 : 1.5);
  else if (state.drop.rpo && !state.drop.run && state.conflictId) push(state.rpoBite ? "conflictFit" : "conflictOut", state.rpoBite ? -0.75 : 1.5);
  const cov = COVERAGES[state.coverageKey];
  let sd = type.sd;
  if (cov && cov.pressure) {
    push(type.blitz >= 0 ? "blitzVacated" : "blitzHit", type.blitz);
    sd *= 1.3;
  }
  if (type.lead && !state.offense.some((p) => p.pos === "FB") && box.blk.count < 7) push("noLead", -0.5);
  const tired = !!back && (back.energy ?? 100) < 55;
  if (back) {
    push("back", ((back.runSkill ?? 1) - 1) * 4);
    if (tired) push("tiredBack", -0.6);
  }
  const power = !!(back && back.power);
  if (state.togo <= 2 || state.los >= 97) {
    push(power ? "powerBack" : "shortYardage", power ? 0.4 : -0.5);
    if (state.down < 3) sd *= 0.8;
  }
  // Third or fourth and a few: whatever the call, the front is playing the
  // line to gain.
  if (state.down >= 3 && state.togo <= 4) push("sticks", state.togo <= 2 ? -0.3 : -1.3);
  const bust = clamp(type.bust + 0.025 * Math.max(0, box.edge) + (runRead < 0.3 ? 0.02 : 0) - (tired ? 0.02 : 0), 0.01, 0.2);
  // Third or fourth and long against a defense playing pass: it gives the
  // run the yards underneath, but its deep men sit at the sticks and come
  // up, so a run that gets there is most often tackled short of them.
  const sticks = state.down >= 3 && state.togo > 3 && runRead < 0.5 ? { at: state.togo, hold: clamp(STICKS_HOLD - runRead, 0, STICKS_HOLD) * clamp((state.togo - 3) / 4, 0, 1) } : null;
  return { runType, side, mean, sd, bust, box, factors, runRead, sticks };
}

// The yards: a roll around the outlook's mean, and now and then a long one.
// A run that gets through the line to the second level gains a few more
// before the safeties fit it (this is most of the NFL's 10-to-19-yard
// runs); a bust is the one that gets past them too.
const SECOND_LEVEL = 3; // yards: through the line
const SECOND_LEVEL_CHANCE = 0.32;
const SECOND_LEVEL_YARDS = 5; // mean of the extra, exponential
const BUST_SCALE = 0.55;
// How often a defense playing pass on third and long (no run read) holds a run
// that gets to the sticks short of them.
const STICKS_HOLD = 0.75;

export function rollRun(rng, outlook, los) {
  let yards = rng.gauss(outlook.mean, outlook.sd);
  const broke = rng.chance(outlook.bust * BUST_SCALE);
  if (broke) yards = Math.max(yards, 4) + rng.range(8, 30);
  // (The deep men coming up to the sticks take away much of the second level.)
  else if (yards >= SECOND_LEVEL && rng.chance(SECOND_LEVEL_CHANCE * (1 - (outlook.sticks ? outlook.sticks.hold : 0)))) yards += -SECOND_LEVEL_YARDS * log(Math.max(1e-9, 1 - rng.next()));
  const st = outlook.sticks;
  if (st && yards >= st.at && rng.chance(st.hold)) yards = st.at - rng.range(0.5, 3);
  yards = clamp(Math.round(yards), -4, GOAL_OPP - los) || 0;
  return { yards, broke, td: los + yards >= GOAL_OPP };
}
