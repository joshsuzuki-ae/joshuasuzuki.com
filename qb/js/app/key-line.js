import { CONCEPTS } from "../sim/offense.js";
import { watchKey, keyMove } from "../sim/concept-keys.js";
import { hypot } from "../sim/math.js";

// One line for the card after the play, on a concept that carries a key
// (offense.js keyRead): who the key defender was on this snap and what he
// did while the ball was held. It leaves the read to the card's answer, and
// it is never shown before the snap.
//
// It says only what he did. Three records are kept as the snap plays
// (watchKeyDefender, once a tick, in the flow):
//   state.keyMoves  concept-keys.js watchKey: the route of the read he would
//                   be less late to, tick by tick. That is the nearer of two
//                   throws, not a commitment, so on its own it can say a
//                   safety standing over the post "jumped" a cross that ran
//                   by under him.
//   state.keySeen   kept here: for the post safety, the engine's own commit
//                   (coverage.js: the route his eyes took him to, `jumped`)
//                   and how late he would be to each of the read's throws
//                   at the last tick the ball was held; and, for every key,
//                   how far he was from the man thrown to when the ball
//                   got there.
// The post safety's verbs for leaving the post ("jumped", "came down on",
// "bit on") are said only on the engine's commit, and "stayed" only without
// one, so a game that reads the commit itself (keyCommit) never says the
// opposite of this line. Any verb is withdrawn when the catch shows
// otherwise: the line then says where he was when the ball got there.
//
// For the flat defender and the corner the engine keeps no commit, so a
// verb from state.keyMoves is said on its own word only where a count has
// shown it holds up (HOLDS). Any other is said only when the catch bears it
// out; where the catch can't (a throw outside the read, or no throw), the
// line says where he was when the ball came out, or only names him.

const JOB = { flat: "the flat defender", corner: "the corner", post: "the post safety" };
const WHO = { MIKE: "the Mike", WILL: "the Will", SAM: "the Sam", NB: "the nickel", DIME: "the dime", LCB: "the corner", RCB: "the corner", FS: "the free safety", SS: "the strong safety" };
// The notes' words for his moves, as the card says them after the play.
const DID = { sits: "sat on", widens: "widened with", sinks: "sank under", squats: "squatted on", bails: "bailed with", bites: "bit on", stays: "stayed on", jumps: "jumped", "comes down": "came down on" };

// The flat defender's and the corner's verbs that hold up: thrown to one of
// the read's two routes at the answer's moment on keyed snaps against every
// coverage, the verb fit where he was when the ball got there (within ON_HIM
// of the man it put him on, and not of the other) at least 85% of the time.
// <holds>
// Held up: Stick "sits" 245 of 265, Stick "widens" 536 of 549, Slant-Flat
// "sinks" 452 of 464, Smash "squats" 98 of 98, Curl-Flat "widens" 138 of
// 138, Dagger-Stick "sits" 97 of 97. Kept, on the bar: Slant-Flat "widens"
// 358 of 422. Did not: Smash "bails" 99 of 142.
// </holds>
// A verb with too few throws to count is not in it.
export const HOLDS = { stick: ["sits", "widens"], slantFlat: ["sinks", "widens"], smash: ["squats"], curlFlat: ["widens"], daggerStick: ["sits"] };
// An earlier move he came off ("at 1.57 s, then came off it") can't be
// checked at the catch at all: kept for the concepts whose every verb
// holds up.
export const CAME_OFF = { stick: ["sits", "widens"], slantFlat: ["sinks", "widens"], daggerStick: ["sits"] };
const holds = (table, concept, move) => !!table[concept] && table[concept].includes(move);

// A post safety this late to a ball thrown to the post, as the ball leaves,
// has left it.
// <gone>
// Measured on 296 such throws: nine in ten where he was at the post at the
// catch were 0.38 s late or less, and half of those where he was off it
// 1.75 s or more. The line fits 241 of them.
// </gone>
const GONE = 0.6;
// Within this of the man thrown to when the ball got there, he was on him.
const ON_HIM = 4;

const routeName = (p) => {
  const name = p && p.route && p.route.name ? p.route.name.toLowerCase() : "route";
  // (A corner route, so it isn't read as the cornerback.)
  return name === "corner" ? "corner route" : name;
};
const routeOf = (state, role) => routeName(state.byRole[role]);
const roleOf = (state, id) => Object.keys(state.byRole).find((r) => state.byRole[r] && state.byRole[r].id === id) || null;

// Call once a tick, after the step, in place of watchKey: keeps the read
// (state.keyMoves) and what the line needs beside it (state.keySeen).
// Nothing in the simulation reads either.
export function watchKeyDefender(state) {
  const km = watchKey(state);
  if (!km) {
    state.keySeen = null;
    return null;
  }
  let seen = state.keySeen;
  if (!seen || seen.id !== km.id || seen.concept !== km.concept) seen = state.keySeen = { id: km.id, concept: km.concept, commit: null, late: null, from: null, air: false, arrived: null };
  const d = state.byId[km.id];
  if (state.phase === "live" && state.ball && state.ball.state === "held") {
    // Once he is hit the read is over.
    if (state.tackle) return km;
    // How far he is from each man of the read: at the last tick the ball is held, where he was when it came out.
    const read = CONCEPTS[km.concept].keyRead;
    seen.from = Object.fromEntries([...new Set(read.moves.flatMap((m) => [m.on, m.to]))].map((role) => [role, hypot(d.x - state.byRole[role].x, d.y - state.byRole[role].y)]));
    if (km.job === "post") {
      if (!seen.commit && d.ai && d.ai.jumped) seen.commit = { toId: d.ai.jumped.id, at: state.t };
      const m = keyMove(state);
      if (m && m.late) seen.late = m.late;
    }
  } else if (state.phase === "air") seen.air = true;
  else if (seen.air && !seen.arrived) {
    const ti = state.throwInfo;
    const r = ti && !ti.throwaway && ti.targetId ? state.byId[ti.targetId] : null;
    if (r) seen.arrived = { toId: r.id, yards: hypot(d.x - r.x, d.y - r.y) };
  }
  return km;
}

// The engine's commit of the post safety on this snap, as the line reads
// it: { id, toId, at } (the safety, the receiver whose route he jumped, and
// when), or null when he never committed or the key isn't a post safety.
export function keyCommit(state) {
  const km = state.keyMoves;
  const seen = state.keySeen;
  return km && seen && seen.id === km.id && km.job === "post" && seen.commit ? { id: km.id, ...seen.commit } : null;
}

// What he did while the ball was held: { text, on, held } where `on` is the
// role of the route the words put him on (null when they make no such
// claim) and `held` is false for a verb that is only said when the catch
// bears it out.
function heldLine(state, km, read) {
  const seen = state.keySeen && state.keySeen.id === km.id ? state.keySeen : null;
  if (km.job === "post") {
    const commit = seen && seen.commit;
    if (commit) {
      const role = roleOf(state, commit.toId);
      const move = read.moves.find((m) => m.on === role && m.name !== "stays");
      return { text: `He ${move ? DID[move.name] : "jumped"} the ${routeName(state.byId[commit.toId])}.`, on: role };
    }
    const stays = read.moves.find((m) => m.name === "stays");
    const under = read.moves.find((m) => m !== stays);
    if (stays && under) {
      if (km.startedAt === null || km.startedAt === undefined) return null;
      const late = seen && seen.late;
      // Without the commit he can still have left the post (a zone that hands it on and comes down): said as that, not as a jump.
      if (late && late[stays.on] >= GONE && late[under.on] < late[stays.on]) return { text: `He left the ${routeOf(state, stays.on)} for the ${routeOf(state, under.on)}.`, on: under.on };
      return { text: `He ${DID.stays} the ${routeOf(state, stays.on)}.`, on: stays.on };
    }
  }
  if (km.startedAt === null || km.startedAt === undefined) return null;
  // The move he was on when the ball left, else the last one he made.
  const last = km.moves[km.moves.length - 1];
  const name = km.now || (last && last.move);
  const move = name && read.moves.find((m) => m.name === name);
  const between = { text: "He stayed between the routes, with no move to read.", on: null };
  if (!move) return between;
  const did = `${DID[name] || name} the ${routeOf(state, move.on)}`;
  if (km.now) return { text: `He ${did}.`, on: move.on, held: holds(HOLDS, km.concept, name) };
  return holds(CAME_OFF, km.concept, name) ? { text: `He ${did} at ${last.at.toFixed(2)} s, then came off it.`, on: null } : between;
}

export function keyLine(state) {
  const km = state.keyMoves;
  const c = CONCEPTS[state.concept];
  const read = c && c.keyRead;
  if (!km || !read || km.concept !== state.concept) return null;
  const d = state.byId[km.id];
  if (!d) return null;
  // Which man had the job (the flat belongs to a corner in one coverage and
  // the nickel in the next); a corner or a post safety is named by his job.
  const who = km.job === "flat" ? WHO[d.role] : "";
  const tag = [who, d.num ? `No. ${d.num}` : ""].filter(Boolean).join(", ");
  const key = `The key was ${JOB[km.job] || "the key defender"}${tag ? ` (${tag})` : ""}.`;
  const held = heldLine(state, km, read);
  if (!held) return `${key} The ball was gone before the ${routeOf(state, km.after)} broke, so there was nothing of his to read yet.`;
  // The catch has the last word. Thrown to one of the read's routes, the
  // words must fit where he was when the ball got there: on the man they
  // put him on, and not on the other. If they don't, the line says where he was.
  const seen = state.keySeen && state.keySeen.id === km.id ? state.keySeen : null;
  const got = seen && seen.arrived;
  const to = got ? roleOf(state, got.toId) : null;
  const where = (yards, role, when) => `${key} He was ${Math.round(yards) < 2 ? "on" : `${Math.round(yards)} yards from`} the ${routeOf(state, role)} when the ball ${when}.`;
  if (held.on && to && read.moves.some((m) => m.on === to || m.to === to)) return (to === held.on ? got.yards >= ON_HIM : got.yards < ON_HIM) ? where(got.yards, to, "got there") : `${key} ${held.text}`;
  // The catch can't check it (a throw outside the read, or no throw): a verb
  // that doesn't hold up on its own gives way to where he was when the ball
  // came out, and with no throw the line only names him.
  if (held.on && held.held === false) {
    const ti = state.throwInfo;
    return ti && !ti.throwaway && seen && seen.from && seen.from[held.on] !== undefined ? where(seen.from[held.on], held.on, "came out") : key;
  }
  return `${key} ${held.text}`;
}
