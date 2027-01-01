import { AIM, unsetFeet, aheadOfBreak } from "./ball.js";
import { hypot } from "./math.js";
import { LEAD, ANTICIPATION } from "./read-ladder.js";

// How far ahead of its moment a keyed read can be thrown on the measured
// clock. Most presses in the lead (read-ladder.js LEAD) leave from set feet
// to a receiver who is ready, and are caught as often as the on-time throw.
// Some are guesses at a spot past a break he hasn't come to, or leave well
// before the passer's feet are set (ball.js aheadOfBreak, unsetFeet). The
// key finds where that starts, so the grade and the no-pick rule read one
// number off the read.

// Yards of scatter over the on-time throw, as ball.js throwError counts
// them. Measured over 900 presses 0.2 to 0.4 s ahead of 300 answers, throws
// past these are caught about half the time against seven in ten on time
// and miss five times as often; the rest are caught as often as on time.
export const RUSHED = {
  guess: 0.2, // ahead of his break, on its own
  both: 0.05, // ahead of his break with his feet unset too
  bothFeet: 0.1,
  feet: 0.6, // feet unset, on its own
  least: ANTICIPATION, // seconds of lead every read keeps
  turn: 0.55, // radians of turn that make a break worth anticipating
};

// Whether a snap's reads are judged this way: dropbacks and play action.
export function leadJudged(state) {
  const d = state.drop;
  return state.physics === 2 && !!d && !!state.clock && !state.screen && !d.rpo && !d.run && !d.shovel && !d.mesh && !d.ride;
}

// Starts a record of the scan: for each read, frame by frame, how far ahead
// of his break a throw let go then would be.
export function leadTrace(state) {
  if (!leadJudged(state)) return null;
  const reads = new Map(state.reads.map((rd) => [rd.id, []]));
  return { reads, feet: [] };
}

const flightFor = (dist) => 0.2 + dist * 0.034; // (as ball.js launch asks it)

export function traceLead(trace, state) {
  const t = state.t;
  const qb = state.qb;
  const dropping = state.platform === "dropping" && !(t >= state.clock.setAt);
  trace.feet.push(dropping ? 1 : 0);
  for (const [id, list] of trace.reads) {
    const r = state.byId[id];
    if (!r) continue;
    const gap = hypot(r.x - qb.x, r.y - qb.y);
    const T = flightFor(gap + 4);
    let turn = -1;
    for (const b of r.breaks || []) {
      if (b.off != null || b.made || b.t <= t || Math.abs(b.turn) < RUSHED.turn) continue;
      turn = b.t;
      break;
    }
    list.push({ t, gap, guess: AIM.guess * aheadOfBreak(state, r, T), turn });
  }
}

// What throwError charges for the two, the smaller halved.
function charged(guess, feet) {
  if (guess > 0 && feet > 0) return feet > guess ? { guess: guess * AIM.both, feet } : { guess, feet: feet * AIM.both };
  return { guess, feet };
}

function frameAt(list, t) {
  if (!list.length) return -1;
  const step = list.length > 1 ? list[1].t - list[0].t : 1 / 60;
  return Math.max(0, Math.min(list.length - 1, Math.round((t - list[0].t) / step)));
}

// For a read pressed at `t` whose ball left at `release` for `dist` yards:
// { rushed: { lead, why } | null, noBreak }. `lead` is the seconds before
// `t` from which the throw is no longer rushed, `why` "break" or "feet".
// `noBreak`: no break of his lies between a release in the lead and the catch.
export function leadOf(trace, state, id, t, release, dist, flight) {
  const list = trace && trace.reads.get(id);
  if (!list || !list.length) return null;
  const lag = release - t;
  const at = Object.assign(Object.create(state), { free: null });
  const i0 = frameAt(list, release);
  const cost = (i) => {
    at.t = list[i].t;
    const far = Math.max(0, dist + list[i].gap - list[i0].gap);
    return charged(list[i].guess, trace.feet[i] ? unsetFeet(at, far, "dropping") || 0 : 0);
  };
  const on = cost(i0);
  let rushed = null;
  let noBreak = true;
  const first = frameAt(list, release - LEAD);
  for (let i = i0; i >= first; i--) {
    const f = list[i];
    const ahead = t - (f.t - lag);
    if (f.turn >= 0 && f.turn - f.t <= flight) noBreak = false;
    if (rushed || i === i0) continue;
    const c = cost(i);
    const g = Math.max(0, c.guess - on.guess);
    const u = Math.max(0, c.feet - on.feet);
    const why = g >= RUSHED.guess || (g >= RUSHED.both && u >= RUSHED.bothFeet) ? "break" : u >= RUSHED.feet ? "feet" : null;
    if (!why) continue;
    const step = list[i + 1].t - f.t;
    rushed = { lead: Math.round(Math.max(RUSHED.least, ahead - step) * 100) / 100, why };
  }
  return { rushed, noBreak };
}
