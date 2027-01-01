// Moving under free scrambling (setup.freeScramble): which plays suit the
// move lesson, when its reminder is up, the words for it, and one tip for
// players who learned to move before it came. No DOM and no engine:
// guide-read.js hands over `play.free` and the rest.
// (The tip is a pack; see guide-tips.js and guide-kit.js.)

export const FREE_GUIDE = Object.freeze({
  lead: 0.3, // seconds before his feet are his that the reminder comes up
  span: 1.5, // seconds the reminder stays up at least, from when it can be followed
  after: 0.6, // ...and at least this long past the top of the drop
  quick: 0.9, // drops shorter than this are quick throws
  quickFor: 0.7, // ...where the reminder gives way this long past the top
  burst: 0.45, // seconds of firm input that count as breaking out
  ran: 4, // yd/s carried into a throw that make it one on the run
  hold: 9, // seconds the tip stays up
  quiet: 1.4, // seconds the lessons must have been quiet at the line
});

// How this player moves himself: "keys", "stick", "pad", or "" when only
// the assisted choice is there.
export function wayOf(o) {
  if (!o || !o.play || !o.play.free) return "";
  if (o.pad) return "pad";
  if (o.device === "touch") return o.stickMode ? "stick" : "";
  return "keys";
}

// Screens and trick plays have no room for running about.
export const freeFits = (play) => !play.free || (!play.screen && !play.trick);

// When the reminder comes up and when it gives way to the throw's. A step
// or a brief breakout during the drop keeps the drop, so the reminder is
// there as soon as his feet are, with time left for the throw.
export function cueWindow(play) {
  const open = Number.isFinite(play.from) ? play.from : 0.3;
  const from = Math.max(0, open - FREE_GUIDE.lead);
  const until = (play.depth ?? play.setTime) < FREE_GUIDE.quick ? play.setTime + FREE_GUIDE.quickFor : Math.max(Math.max(from, open) + FREE_GUIDE.span, play.setTime + FREE_GUIDE.after);
  return { from, until };
}

// Whether a guide's progress is from before free scrambling: the lessons
// were finished, or moving was learned, under the old movement.
export function learnedBefore(p) {
  if (!p || p.free) return false;
  if (p.status === "done") return true;
  return p.status === "active" && ((p.learned || []).includes("move") || ((p.tries && p.tries.move) || 0) >= 2);
}

const stick = (label = "Stick") => ({ gesture: "stick", label });

// The control that moves him.
export function moveInput(way, label) {
  if (way === "stick") return stick(label);
  if (way === "pad") return { pad: ["L stick"] };
  return { keys: ["W", "A", "S", "D"] };
}

// Keys tell a step from a scramble by time held, the thumbstick by how far
// it is dragged, and a gamepad's stick by how hard it is pushed. A single
// step doesn't escape the rush, so only the scramble is called that.
const BOTH = {
  keys: "Tap: adjust in the pocket. Hold when the rush comes: escape and throw on the run.",
  stick: "Short drag: adjust in the pocket. Longer drag when the rush comes: escape and throw on the run.",
  pad: "Push lightly: adjust in the pocket. Push firmly when the rush comes: escape, throw on the run.",
};
const both = (way) => BOTH[way] || BOTH.keys;

export function lessonCard(way) {
  return { icon: "move", title: "Step or scramble", rows: [{ input: moveInput(way), text: both(way) }] };
}

// In play: the small step, and what it is for. Breaking out of a clean
// pocket costs, so the reminder never asks for that outright.
export function lessonCue(way) {
  if (way === "stick") return { input: stick("Short drag"), title: "to adjust in the pocket", point: "stick" };
  return { input: moveInput(way), title: way === "pad" ? "light push adjusts in the pocket" : "tap to adjust in the pocket" };
}

// The one line before the snap, where there was no room for the card.
export function lessonBrief(way) {
  if (way === "stick") return { input: stick("Short drag"), title: "steps, longer drag scrambles" };
  return { input: moveInput(way), title: way === "pad" ? "light push steps, firm push scrambles" : "tap to step, hold to scramble" };
}

// After he has broken out.
export const RUN_CUE = "to throw on the run";

export const FREE_OK = Object.freeze({
  broke: "You're scrambling",
  runThrow: "Thrown on the run",
});

// Advice after a sack: take off on your own.
const ESCAPE = { keys: "In play, hold to break out", stick: "In play, a long drag breaks out", pad: "In play, push firmly to break out" };
export const escapeRow = (way) => ({ input: moveInput(way), text: ESCAPE[way] || ESCAPE.keys });
export function escapeCue(way) {
  if (way === "stick") return { input: stick("Long drag"), title: "to escape if nobody's open", point: "stick" };
  return { input: moveInput(way), title: way === "pad" ? "push firmly to escape pressure" : "hold to escape if nobody's open" };
}

// What moving did to a grade, in a newcomer's words. `f` is what
// guide-grade.js reads of a grade; these hold only where the grader charged
// his feet (checks.feet.fault) or judged a throw made off schedule.
const fault = (f) => f.c.feet.fault;
export const FEET_LINES = [
  ["feet-hard", (f) => f.thrown && fault(f) === "hard", "Good read. Running with no pressure on you cost a little."],
  ["feet-left", (f) => f.thrown && fault(f) === "left" && f.v < 0, "You left the pocket too soon, with no pressure on you."],
  ["feet-left-saved", (f) => f.thrown && fault(f) === "left" && f.v >= 0, "You left the pocket early, but the completion made up for it."],
  ["feet-dodged", (f) => f.thrown && f.c.feet.inside && !fault(f) && !f.none && f.v === 0, "You escaped the rush and got the ball out. That earns a fair 0."],
  ["feet-missed", (f) => f.thrown && f.missed && f.v === 0 && /^Incomplete on the move/.test(f.why), "On the run, only a completed pass earns extra."],
  ["feet-missed-set", (f) => f.thrown && f.missed && f.v === 0 && /^Incomplete off schedule/.test(f.why), "Outside the pocket, only a completed pass earns extra."],
  ["feet-into", (f) => f.sack && fault(f) === "into" && f.v < 0, "You ran toward the rush. Stay in a clean pocket and throw."],
  ["feet-left-sack", (f) => f.sack && fault(f) === "left" && f.v < 0, "You left the pocket with no pressure on you and got tackled."],
  ["feet-short", (f) => f.sack && fault(f) === "short" && f.v < 0, "You broke off your drop too soon and got tackled."],
  ["feet-drift", (f) => f.sack && fault(f) === "drift" && f.v < 0, "You drifted too far back and got tackled. Step up or throw."],
  ["feet-circle", (f) => f.sack && fault(f) === "circle" && f.v < 0, "You moved around too much and got tackled. Throw sooner."],
];
export const feetLine = (f) => (f.c.feet && !f.clock ? FEET_LINES.find(([, holds]) => holds(f)) || null : null);

// For a player who learned the old movement.
export function newsCard(way) {
  return { mode: "card", eyebrow: "New movement", icon: "run", title: "Scramble without the menu", rows: [{ input: moveInput(way), text: both(way) }] };
}

const PACK = "free";
const ID = "news";
const isPre = (o) => o.phase === "huddle" || o.phase === "line";

export function create(ctx) {
  const asked = (ctx && ctx.params && ctx.params.get && ctx.params.get("tips")) || "";
  const forced = asked && asked !== "0" && asked !== "off" ? asked : "";
  const open = (t) => (forced ? forced === PACK || forced === ID || forced === `${PACK}:${ID}` : t.seen(ID) < 1 && learnedBefore(t.progress));
  let key = 0;
  let quiet = 0;
  let worded = "";
  return {
    watch(o, t) {
      if (o.key !== key) {
        key = o.key;
        quiet = 0;
      }
      quiet = o.phase === "line" && !t.core && !o.busy ? quiet + t.dt : 0;
      // He has found it by himself.
      if (!forced && o.broke && o.play && o.play.kind === "pass" && !o.play.boot && open(t)) t.learn(ID);
    },
    offer(o, t) {
      if (t.core || o.busy || o.over || o.urgent || o.armed || !isPre(o) || o.stage === "recall" || !open(t)) return null;
      const way = wayOf(o);
      const play = o.play;
      if (!way || play.kind !== "pass" || play.boot || play.drift || !freeFits(play)) return null;
      const inCall = o.phase === "huddle" && (o.stage === "call" || o.stage === "relay") && !o.cramped;
      if (t.learning ? quiet < FREE_GUIDE.quiet : o.phase === "huddle" && !inCall) return null;
      worded = way;
      return { id: ID, copy: newsCard(way), rank: 4, hold: FREE_GUIDE.hold };
    },
    keep(tip, o) {
      const way = wayOf(o);
      if (!way || o.armed || o.stage === "recall") return null;
      if (way === worded) return undefined;
      worded = way;
      return newsCard(way);
    },
  };
}
