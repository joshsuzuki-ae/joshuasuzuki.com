import { CONCEPTS } from "../sim/offense.js";

// One line for the card after the play, on a concept that carries a key
// (offense.js keyRead): who the key defender was on this snap and what he
// did while the ball was held, from the record the flow keeps as the snap
// plays (concept-keys.js watchKey, state.keyMoves). It says what he did and
// leaves the read to the card's answer. Never shown before the snap.

const JOB = { flat: "the flat defender", corner: "the corner", post: "the post safety" };
const WHO = { MIKE: "the Mike", WILL: "the Will", SAM: "the Sam", NB: "the nickel", DIME: "the dime", LCB: "the corner", RCB: "the corner", FS: "the free safety", SS: "the strong safety" };
// The notes' words for his moves, as the card says them after the play.
const DID = { sits: "sat on", widens: "widened with", sinks: "sank under", squats: "squatted on", bails: "bailed with", bites: "bit on", stays: "stayed on", jumps: "jumped", "comes down": "came down on" };

const routeOf = (state, role) => {
  const p = state.byRole[role];
  const name = p && p.route && p.route.name ? p.route.name.toLowerCase() : "route";
  // (A corner route, so it isn't read as the cornerback.)
  return name === "corner" ? "corner route" : name;
};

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
  const key = `${JOB[km.job] || "the key defender"}${tag ? ` (${tag})` : ""}`;
  const starts = routeOf(state, km.after);
  if (km.startedAt === null || km.startedAt === undefined) return `The key was ${key}. The ball was gone before the ${starts} broke, so there was nothing of his to read yet.`;
  // The move he was on when the ball left, else the last one he made.
  const last = km.moves[km.moves.length - 1];
  const name = km.now || (last && last.move);
  const move = name && read.moves.find((m) => m.name === name);
  if (!move) return `The key was ${key}. He stayed between the routes, with no move to read.`;
  const did = `${DID[name] || name} the ${routeOf(state, move.on)}`;
  return km.now ? `The key was ${key}. He ${did}.` : `The key was ${key}. He ${did} at ${last.at.toFixed(2)} s, then came off it.`;
}
