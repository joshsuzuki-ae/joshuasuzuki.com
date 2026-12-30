// The teach tape's short wording. Each caption has to read at a glance, so
// the long lines the engine and the result bar give are cut to their point.
// The full wording stays in the breakdown.
import { cap, bare, stop, sentences, clean } from "./result-words.js";

// About what fits beside a headline in two short lines.
export const TAPE_ROOM = 64;

// Each coverage in a few words. `rush` is { rushers, free } or null.
const COVER = {
  cover0: () => "All man, no help deep.",
  cover1: () => "All man, one safety deep, robber in the middle.",
  cover1Blitz: (rush) => (rush && rush.rushers !== 5 ? "Mike blitzes the A-gap, one safety deep." : "Mike blitzes the A-gap. Five come, one deep."),
  cover2: () => "Two deep halves, corners squat in the flats.",
  tampa2: () => "Cover 2 with the Mike running the deep middle.",
  twoMan: () => "Man underneath, two safeties over the top.",
  cover3: () => "Three deep, four under.",
  cover4: () => "Four deep, pattern-matching.",
  cover6: () => "Quarters to the strength, Cover 2 weak.",
  cover3Match: () => "Curl-flat men carry #2 vertical. Seams close.",
  palms: () => "If #2 goes out fast, the corner jumps him.",
  cover1Dog: () => "Both backers blitz the A-gaps, one safety deep.",
  fireZone: (rush) => `${rush && rush.rushers !== 5 ? "Zone pressure" : "Five rush"}: three deep, three under.`,
  simPressure: (rush) => (rush && rush.rushers !== 4 ? "Showed more rush than they sent. A lineman dropped." : "Showed six, rushed four. A lineman dropped."),
};

export const coverWords = (key, rush) => (COVER[key] ? COVER[key](rush) : "");

// The engine's notes and the result bar's reasons, shortened.
const SHORT = [
  // Before the snap.
  [/^Your protection left a rusher free: the hot throw was there\.$/, "Protection left a rusher free. The hot throw was on."],
  // The release.
  [/^The best of what was left was /, "Best left was "],
  [/^The best of what was left/, "Best left"],
  [/, before he was on time\.$/, ", too early."],
  [/: it was there too\.$/, ", still there."],
  // Interceptions.
  [/^Picked\. /, ""],
  [/^Picked by the (.+?)\. The ball went to his leverage\.$/, "The $1 had the leverage."],
  [/^You stared him down and the defender read your eyes all the way\.$/, "You stared him down. The defender read your eyes."],
  [/^His eyes had been on that man the whole way, and the defender read them\.$/, "The QB's eyes stayed on him and the defender read them."],
  [/^Late throws give the defense time to close\.$/, "Late throw gave the defense time to close."],
  [/^Picked off in the throwing lane\. Find the underneath defender before you let it go\.$/, "Picked in the lane. Find the underneath defender first."],
  [/^Picked(?: by [^:]+)?: the ball was out before the (.+?) came clear(?: of him)?\. Wait for the beat\.$/, "Out before the $1 came clear. Wait for the beat."],
  // Incompletions.
  [/^(?:Right read|The best of what was left), on time\. /, ""],
  [/ ?Graded (?:as the read|the same caught or not)\.$/, ""],
  [/^.*?, on time: ((?:the|a) [^.]+?) got a hand on it(?: in the air)?\. Nothing to change; that one's his\.$/, "$1 got a hand on it. Nothing to change."],
  [/^.*?: ((?:the|a) [^.]+?) got a hand on it(?: in the air)?\. That one's his\.$/, "$1 got a hand on it. That one's his."],
  [/^Broken up\. The ball went to the defender's leverage\.$/, "Broken up. The defender had the leverage."],
  [/^Dropped\. /, ""],
  [/^Catchable ball; nothing more you could do\.$/, "Catchable ball. Nothing to change."],
  [/^Off target: it came down a yard off him and he couldn't bring it in\.$/, "Off target, a yard away from him."],
  [/^Contested at the catch point and knocked loose\.$/, "Contested and knocked loose."],
  [/^Tipped in the lane by an underneath defender\./, "Tipped underneath."],
  [/^Tipped underneath\.$/, "Tipped in the lane underneath."],
  [/Find a throwing lane: slide a step before you throw\.$/, "Slide a step for a lane."],
  [/^Incomplete: the ball wasn't catchable\.$/, "The ball wasn't catchable."],
  [/^(?:Broken up|Contested|Tipped): ((?:the|a) [^.]+? (?:closed on it|got a hand on it)) in the air\./, "$1 in the air."],
  [/^Threw it away with time\.(?: Was there really nothing\?)?$/, "Threw it away with time left."],
  [/^Smart throwaway( outside the pocket)?\. Live for the next down\.$/, "Smart throwaway$1."],
  [/^Escaped a clean pocket and threw it away\.$/, "Left a clean pocket and threw it away."],
  // Reasons.
  [/ ?Capped at [^.]*\.\d[^.]*\./, ""],
  [/, capped at the answer's [+-]?[\d.]+\./, "."],
  [/, the rest after the catch/, ", rest after the catch"],
  [/, into a ([\d.]+)-yd window/, ", $1-yd window"],
  [/ \(his moment was ([\d.]+ s)\)/, " (on time at $1)"],
  [/ was the better read/, " was better"],
  [/, and a defender got to it/, ""],
  [/, and a defender got to yours/, ""],
  [/Your pre-snap call beat the look\./, "Your call beat the look."],
  [/A protection call would have picked him up\./, "A protection call picks him up."],
  [/The rush got home (before|just after) the (read came open|answer's moment)\./, (_, w) => (w === "before" ? "Rush got home before the read opened." : "Sacked just after the answer's moment.")],
  [/A rusher came free and the hot throw was there\./, "A rusher came free. The hot throw was there."],
  [/Still made a play with your legs\./, "Made a play anyway."],
  [/^Called run: nothing for the QB to grade\.$/, "Called run. Nothing to grade."],
];

export function shorten(t) {
  let out = clean(t);
  for (const [re, to] of SHORT) out = out.replace(re, to);
  return cap(out.trim());
}

// What the eyes did, in fewer words. Wording it doesn't know passes whole.
export function eyesWords(t) {
  return clean(t)
    .replace(/^You had looked the safety off /, "You looked the safety off ")
    .replace(/^Your eyes had taken the safety off /, "Your eyes moved the safety off ")
    .replace(/^You had stared it down: the safety was still over (.+)\.$/, "You stared it down. Safety stayed over $1.")
    .replace(/^Your eyes had been on it: the safety was still over (.+)\.$/, "Eyes stayed on it. Safety stayed over $1.")
    .replace(/^Your eyes had given him nothing to jump: the safety was still over (.+)\.$/, "Nothing moved the safety off $1.");
}

// As many whole sentences as fit in `room`. A first sentence too long for
// it gives up its trailing clauses.
export function glance(t, room = TAPE_ROOM) {
  const parts = sentences(t);
  if (!parts.length) return "";
  let out = parts[0];
  if (out.length > room) {
    let body = bare(out);
    while (body.length >= room && body.includes(", ")) body = body.slice(0, body.lastIndexOf(", "));
    if (body.length >= room && body.includes(": ") && body.indexOf(": ") > 8) body = body.slice(0, body.indexOf(": "));
    out = stop(body);
  }
  for (let i = 1; i < parts.length; i++) {
    if (out.length + 1 + parts[i].length > room) break;
    out += ` ${parts[i]}`;
  }
  return stop(out);
}
