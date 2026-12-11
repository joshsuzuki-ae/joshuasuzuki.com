// The simulated play-caller HC1's balance is measured with: which of a
// section's ready-made calls (hc/js/sheet.js quickCalls) he sends in.
//
// He runs about as often as NFL callers do in that spot (league run rates by
// down and distance: first and 10 about half, second and long about a
// quarter, third and 3 or more about one in nine, third and 1 or 2 about six
// in ten), picks evenly among the section's passes, and where the section
// offers both a draw and another run the draw is the change-up (draws are
// about 3% of NFL runs). A caller who sends in every ready-made call equally
// often throws 69% of the time and hands off a draw on 31% of his carries,
// which no sheet is called like.
import { playOf } from "../../hc/js/call.js";

export const RUN_RATE = { openers: 0.5, normal: 0.48, backOnTrack: 0.27, thirdShort: 0.59, thirdMedium: 0.11, thirdLong: 0.1, fourth: 0.55, redZone: 0.48, goalLine: 0.6, backedUp: 0.55, twoMinute: 0.12, fourMinute: 0.8 };
const DRAW_CHANGE_UP = 0.2;
const isDraw = (q) => playOf(q.call).runType === "draw";

// rng: qb/js/sim/rng.js createRng. calls: quickCalls(install, section, sit).
export function pickCall(rng, calls, section) {
  const runs = calls.filter((q) => q.kind === "run");
  const passes = calls.filter((q) => q.kind !== "run");
  if (!runs.length || !passes.length) return rng.pick(calls).call;
  if (!rng.chance(RUN_RATE[section] ?? 0.45)) return rng.pick(passes).call;
  const other = runs.some((q) => !isDraw(q));
  return rng.weighted(runs.map((q) => [q, isDraw(q) && other ? DRAW_CHANGE_UP : 1])).call;
}
