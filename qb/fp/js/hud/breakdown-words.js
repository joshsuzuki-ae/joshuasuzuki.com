// Shorter wording for the breakdown's commonest notes, and the answer key's
// depth where it runs past the actual gain. Pure.
import { num, cap, bare, sentences, manOf } from "./result-words.js";

// The calls a key was worked out under (grading.js callsText), as advice.
function callsAdvice(_, calls) {
  if (!/^(point|flip) /.test(calls)) return `Call ${calls} before the snap to buy time.`;
  return `${cap(calls.replace(/, max protect$/, " and max protect"))} before the snap to buy time.`;
}

const TIGHTER = [
  [/^The rush came up the middle\. Get out to the side away from it\.$/, "Rush up the middle: get out to the side."],
  [/^The rush came off the (left|right) edge\. Step up inside it: .*$/, "Rush off the $1 edge: step up inside it."],
  [/^Live for the next down: throw it away\.$/, "Throw it away and live for the next down."],
  [/^Live for the next down: on (\w+) down a throwaway keeps field-goal range; a sack can lose it\.$/, "On $1 down a throwaway keeps field-goal range."],
  [/^The ball went to the defender's leverage\.$/, "Thrown to the defender's leverage."],
  [/^You left a clean pocket at ([\d.]+ s): the nearest rusher was ([\d.]+ s) away\. Stay in and finish the progression\.$/, "Left a clean pocket at $1, rush $2 away. Finish the progression."],
  [/^You left at ([\d.]+ s); the nearest rusher was ([\d.]+ s) away\. Stay in and finish the progression\.$/, "Left at $1, rush $2 away. Finish the progression."],
  [/^Contested at the catch point and knocked loose\.$/, "Knocked loose at the catch point."],
  [/^Hot throw against pressure: .*$/, "The right hot throw against pressure."],
  [/^He ran you down outside the pocket\. Out there, throw it away before he gets to you\.$/, "Run down outside: throw it away first."],
  [/^Out there, throw it away before he gets to you\.$/, "Out there, throw it away first."],
  [/^Short of the sticks on (\w+) down\. Throw it past the line to gain\.$/, "On $1 down, throw past the sticks."],
  [/^You stared him down and the defender read your eyes all the way\.$/, "You stared him down and the defender read it."],
  [/^You got to the last beat and held it: that's when the pocket closes\.$/, "Held it at the last beat, when the pocket closes."],
  [/^The ball was out before he broke\. That's throwing a guy open\.$/, "Out before he broke: you threw him open."],
  [/^The end stayed home on the boot\. When contain is waiting, set your feet early or throw the flat before he closes\.$/, "The end kept contain. Set early or throw the flat."],
  [/^Tipped in the lane by an underneath defender\. Move him with your eyes\.$/, "Tipped underneath. Move him with your eyes."],
  [/^It came down a yard off him and he couldn't bring it in\.$/, "Came down a yard off him."],
  [/^Threw before the top of the drop\. Fast is good; off-platform costs accuracy\.$/, "Before the top of the drop: off-platform costs accuracy."],
  [/^Find a throwing lane: slide a step before you throw\.$/, "Slide a step to find a lane."],
  [/^Late throws give the defense time to close\.$/, "Late throws let the defense close."],
  [/^That one is yours: throw hot to the flame route\.$/, "That one's yours: throw hot to the flame route."],
  [/ came free and no call picks (him|them|all of them) up\. (?:That one is|Those are) yours: the ball has to be out hot\.$/, " came free; no call picks $1 up. Throw hot."],
  [/^All accounted for, but the rush still got home\.$/, "All accounted for, but the rush got home."],
  [/^The end looped inside on a twist and the line didn't pass it off\.$/, "The end looped inside and the line didn't pass it off."],
  [/\. Flip the slide to (\w+) and everyone is blocked\.$/, ". Slide $1 fixes it."],
  [/\. Flip the slide to (\w+) and only (.+?) comes\.$/, ". With $1, only $2 comes."],
  [/\. Point (.+?) as the Mike and (\w+) and everyone is blocked\.$/, ". Mike on $1 with $2 fixes it."],
  [/\. Point (.+?) as the Mike and (\w+) and only (.+?) comes\.$/, ". With Mike on $1 and $2, only $3 comes."],
  [/^The answer started before the snap: (.+?), then (.+?)\. Without .* the rush can get home before he comes open\.$/, callsAdvice],
];

const BLURBS = [
  ["Zero help deep. Everyone is manned up and six or more come. The ball has to come out now.", "Zero help deep, man everywhere, six or more rush. Get it out now."],
  ["Zero help deep. Everyone is manned up. The ball has to come out now.", "Zero help deep, man everywhere. Get it out now."],
  ["Man-free: man across the board, one safety in the post and a robber sitting in the middle at 10 to 12 yards.", "Man everywhere, one safety deep, a robber in the middle at 10–12 yd."],
  ["Man-free with the Mike blitzing the A-gap: five come, one safety deep.", "Man-free, Mike blitzing the A-gap: five rush, one safety deep."],
  ["Man-free with the Mike blitzing the A-gap: one safety deep.", "Man-free, Mike blitzing the A-gap, one safety deep."],
  ["Two deep halves, the corners squat in the flats. The hole is the sideline between the corner and the safety.", "Two deep halves, corners in the flats. The hole is the sideline between corner and safety."],
  ["Cover 2 with the Mike running the deep middle. The seams are closed; the dig in front of him is not.", "Cover 2, Mike in the deep middle. Seams closed; the dig in front of him is open."],
  ["Man underneath with trail technique and two safeties over the top. Underneath breaks are covered; get the ball out wide or run them off.", "Trail man under two safeties. Underneath breaks are covered: go wide or run them off."],
  ["Three deep, four under. The seams and the curl-flat window are where it breaks.", "Three deep, four under. Weak at the seams and the curl-flat window."],
  ["Four deep, pattern-matching. Verticals get carried; the flats and the checkdown are open.", "Four deep, pattern match. Verticals carried; flats and checkdown open."],
  ["Quarters to the strength, Cover 2 to the weak side. Read it side by side.", "Quarters strong, Cover 2 weak. Read it side by side."],
  ["Cover 3 that plays like man: the curl-flat defenders carry #2 vertical, so the seams close. The flat and the dig under the hooks open up.", "Cover 3 playing like man: #2 is carried vertical, seams close. Flat and dig open up."],
  ["Two-read: if #2 goes out to the flat fast, the corner drives on him and the safety takes #1 deep. A quick out by the slot is a trap; #1 on a curl or dig is open behind.", "Two-read: the corner jumps a fast #2 to the flat, the safety takes #1. The slot's quick out is a trap; #1's curl or dig is open."],
  ["Double A-gap pressure: both linebackers come, man everywhere with one safety deep.", "Both linebackers through the A-gaps, man everywhere, one safety deep."],
  ["Five-man zone pressure: a lineman drops into the short zone, three deep, three under. The hot throw is behind the blitzer.", "Five-man zone pressure: a lineman drops into the short zone, three deep, three under. Throw hot behind the blitzer."],
  ["Zone pressure: a lineman drops into the short zone, three deep, three under. The hot throw is behind the blitzer.", "Zone pressure: a lineman drops into the short zone, three deep, three under. Throw hot behind the blitzer."],
  ["Creeper: they showed six at the line but only four rushed, one of them a linebacker, and a lineman dropped. Cover 3 behind it.", "Creeper: showed six, rushed four (one a linebacker), a lineman dropped. Cover 3 behind."],
  ["Creeper: they showed more rush at the line than they sent, and a lineman dropped. Cover 3 behind it.", "Creeper: showed more rush than they sent, a lineman dropped. Cover 3 behind."],
];

export function tighten(n) {
  let t = n;
  for (const [re, to] of TIGHTER) t = t.replace(re, to);
  return t;
}

export function tightenBlurb(t) {
  for (const [from, to] of BLURBS) if (t.startsWith(from)) return to + t.slice(from.length);
  return t;
}

const AIR = /(\d+) (?:yd|yards?) in the air/;
// read-ladder.js readWorth's wording. A throw graded without the key
// (grading.js unkeyedThrow) always adds ", on time" or ", on the move".
const KEYED = /^(?:A dime: (\d+) yards? in the air|Through the sticks in the air: (\d+) yards?|(\d+) yards? in the air(?:, short of the sticks)?)(?:: the expected play)?$/;

// The depth the answer key graded this throw at, or null when the grade
// took it from where the ball was aimed.
function keyedDepth(c) {
  if (!c.row || c.moving || !num(c.row.air)) return null;
  // A route the snap changed is graded from the aim too (thrownWorth).
  const p = manOf(c.s, c.ti && c.ti.targetId);
  if (c.row.route && p && p.route && p.route.name && c.row.route !== p.route.name) return null;
  for (const line of sentences(c.g && c.g.why)) {
    const m = KEYED.exec(bare(line));
    if (!m) continue;
    const n = Number(m[1] || m[2] || m[3]);
    return n === Math.round(Math.max(0, c.row.air)) ? n : null;
  }
  return null;
}
const article = (n) => (/^(8|11$|18$)/.test(String(n)) ? "an" : "a");

// The depth the grade was given for, when it runs past what the catch
// gained: the answer key's typical throw for that read. Null otherwise,
// and for a throw the key didn't grade.
// { graded, caught } in whole yards; `caught` is null when unknown.
export function gradedDepth(c, full) {
  if (c.kind !== "complete" || c.two || !c.throw) return null;
  const m = AIR.exec(full || "");
  if (!m) return null;
  const graded = Number(m[1]);
  if (!(graded > c.yards) || graded !== keyedDepth(c)) return null;
  const ci = c.s.catchInfo;
  const at = (ci && ci.P && Number.isFinite(ci.P.y) ? ci.P : c.ti && c.ti.aim) || null;
  const caught = at && Number.isFinite(at.y) && Number.isFinite(c.s.los) ? Math.min(c.yards, Math.round(at.y - c.s.los)) : null;
  return { graded, caught: caught !== null && caught >= 1 ? caught : null };
}

// The same depth, named for what it is, inside a sentence.
export function depthWords(t, d) {
  if (!d || !t) return t;
  return t.replace(new RegExp(`\\b${d.graded} (?:yd|yards?) in the air`), (all, i) => `${i === 0 ? "G" : "g"}raded as ${article(d.graded)} ${d.graded}-yd throw`);
}

// Whether the bar's reason has just given this verdict in the same words.
// The bar may soften "Too early" to "Early (on time from 1.5 s)".
export function saidAlready(verdict, said) {
  const v = verdict.toLowerCase();
  const heard = String(said || "").toLowerCase();
  if (heard.includes(v)) return true;
  return v === "too early" && /(?:^|[.:]\s+)early(?: to \S+)? \(on time from /.test(heard);
}
