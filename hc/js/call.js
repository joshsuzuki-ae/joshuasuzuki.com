import { FORMATIONS, CONCEPTS, PERSONNEL, formationsFor, conceptRoutes, motionMen, motionAllowed, maxProtectors, checkReleaser, calledRoutes, sheetCall, protectionCount as engineCount } from "../../qb/js/sim/offense.js";
import { bookSetup } from "../../qb/js/sim/playbooks.js";
import { ROUTES } from "../../qb/js/sim/routes.js";
import { TEMPO_CLOCK } from "../../qb/js/sim/series.js";
import { installFor, isRun, isDropback, RUN_TYPES } from "./install.js";

// A call is the coach's six picks, in the order they are spoken:
//   personnel, formation (and its side), motion, protection, play, tag.
// { book, personnel, formation, dir, motion, protection, play, tag, tempo }

export const MOTIONS = {
  none: { name: "No motion", blurb: "Line up and play." },
  jet: { name: "Jet", blurb: "Full speed across; snapped with him on the move. He runs to the flat." },
  across: { name: "Zip", blurb: "Across the formation and set: changes the strength; a man defender travels with him." },
  return: { name: "Yo-yo", blurb: "In and back out: a man or zone tell without changing the look." },
  orbit: { name: "Orbit", blurb: "Loops behind the quarterback to the other side." },
  shift: { name: "Shift", blurb: "The tight end trades sides before the snap: the defense has to reset." },
};
export const MOTION_ORDER = ["none", "jet", "across", "return", "orbit", "shift"];

export const PROTECTIONS = {
  weak: { name: "Slide weak", count: 6, blurb: "Six-man: the line slides away from the call side, the back checks the strong side." },
  strong: { name: "Slide strong", count: 6, blurb: "Six-man: the line slides to the call side, the back checks the weak side." },
  max: { name: "Max protect", count: 7, blurb: "The back and a tight end stay in: time for a deep shot, two fewer routes." },
  scat: { name: "Scat", count: 5, blurb: "Five-man: the back releases at once. Five out, and the ball has to come out if they bring six." },
};
export const PROTECTION_ORDER = ["weak", "strong", "max", "scat"];

// The tempos the coach can call; what each costs on the clocks is the engine's.
export const TEMPOS = {
  normal: { name: "Huddle", ...TEMPO_CLOCK.normal, blurb: "Huddle, snap with about 12 on the play clock." },
  hurry: { name: "Hurry-up", ...TEMPO_CLOCK.hurry, blurb: "No huddle: same personnel for both sides, about 13 seconds off the clock." },
  milk: { name: "Milk it", ...TEMPO_CLOCK.milk, blurb: "Snap with 2 on the play clock: the most clock, and the defense has shown its hand." },
};
export const TEMPO_ORDER = ["normal", "hurry", "milk"];

const TAG_WORD = { go: "Go", post: "Post", slant: "Slant", seam: "Seam", out: "Out", wheel: "Wheel", swing: "Swing" };
const NOT_A_ROUTE = new Set(["block", "mesh", "stalk"]);

export function playOf(call) {
  return installFor(call.book).playById[call.play];
}

function skillOf(formation, role) {
  return FORMATIONS[formation].skill.find((s) => s.role === role) || null;
}

function hasBackfieldBack(formation) {
  return FORMATIONS[formation].skill.some((s) => s.role === "rb");
}

// Who goes in motion or shifts on this call (the engine's motion men).
export function motionWho(call) {
  if (!call.motion || call.motion === "none") return null;
  const men = motionMen(call.formation);
  return call.motion === "shift" ? men.shift : men.motion;
}

// Whether the play can be run from the formation, and why not.
export function playAllowed(play, formation) {
  const back = hasBackfieldBack(formation);
  if (!back && (play.type === "run" || play.type === "rpo" || play.type === "pa" || play.type === "trick" || play.concept === "rbScreen")) return "Needs a back in the backfield";
  return null;
}

// Who stays in on max protect: the back, and the in-line tight end.
export function maxBlockers(call) {
  return maxProtectors(playOf(call).concept, call.formation).map((role) => skillOf(call.formation, role));
}

// The outlet a call with nobody underneath gets: under a slide protection the back (else the fullback or
// an inline tight end) the play keeps in checks his man and then leaks out as the last read. Max protect
// keeps him in. Null when the play already has a man underneath, or nobody to release.
export function outletOf(call) {
  const play = playOf(call);
  if (!isDropback(play) || call.protection === "max" || call.protection === "scat") return null;
  const routes = conceptRoutes(play.concept, call.formation);
  const underneath = (key) => !!ROUTES[key] && (!!ROUTES[key].check || ROUTES[key].depth === "short");
  if (FORMATIONS[call.formation].skill.some((s) => underneath(routes[s.role]))) return null;
  const role = checkReleaser(play.concept, call.formation);
  return role ? skillOf(call.formation, role) : null;
}

// Where max protect is not offered on a play whose only extra blocker would be the outlet. Yankee with
// everyone kept in is two routes against seven in coverage with 3.5 seconds to throw: 18 yards a call on
// first and 10 against a band of 15. The engine's help on outnumbered routes (its case 7) covers the
// two-deep and quarters coverages; against Cover 3 and Cover 1, most of what a coordinator calls against
// the I on first down, the post is still one on one and the deep cross comes clear late.
const NO_MAX_PROTECT = new Set(["yankee"]);

export function protectionAllowed(call, protection) {
  const play = playOf(call);
  if (!isDropback(play)) return false;
  const routes = conceptRoutes(play.concept, call.formation);
  if (protection === "scat") return routes.rb === "checkdown";
  if (protection === "max") return maxBlockers(call).length > 0 || (!NO_MAX_PROTECT.has(play.concept) && !!outletOf({ ...call, protection: "weak" }));
  return true;
}

// The call's protection as the engine takes it: max protect (when it keeps anyone else in), scat, or the
// outlet's check-release.
export function engineProtection(call) {
  if (call.protection === "max") return maxBlockers(call).length ? "max" : undefined;
  if (call.protection === "scat") return "scat";
  return outletOf(call) ? "check" : undefined;
}

// How many block on this call (the engine's count).
export function protectionCount(call) {
  return engineCount(playOf(call).concept, call.formation, call.protection);
}

export function slideOf(call) {
  return call.protection === "strong" ? call.dir : -call.dir;
}

// Tags: one route changed, and that man becomes the first look. For a run,
// the tag is the side it goes to.
export function tagOptions(call) {
  const play = playOf(call);
  if (isRun(play)) {
    return [
      { id: "strong", text: "Strong side", blurb: "Run to the call side, behind the tight end." },
      { id: "weak", text: "Weak side", blurb: "Run away from the call side." },
    ];
  }
  const out = [{ id: "none", text: "No tag", blurb: "Run it as drawn." }];
  if (!isDropback(play)) return out;
  const routes = conceptRoutes(play.concept, call.formation);
  const staying = new Set(call.protection === "max" ? maxBlockers(call).map((s) => s.role) : []);
  const add = (role, route) => {
    const s = skillOf(call.formation, role);
    if (!s || !routes[role] || NOT_A_ROUTE.has(routes[role]) || routes[role] === route || staying.has(role)) return;
    if (route === "go" && (routes[role] === "fade" || routes[role] === "seam")) return;
    out.push({ id: `${s.label}:${route}`, role, route, label: s.label, text: `${s.label} ${TAG_WORD[route]}`, blurb: TAG_BLURB[route] });
  };
  const wide = ["b1", "f1"].filter((r) => (skillOf(call.formation, r) || {}).pos === "WR");
  for (const route of ["go", "post", "slant"]) for (const role of wide) add(role, route);
  const inside = ["f2", "b2", "f3"].filter((r) => {
    const s = skillOf(call.formation, r);
    return s && (s.pos === "WR" || s.pos === "TE");
  });
  if (inside[0]) add(inside[0], "seam");
  if (inside[0]) add(inside[0], "out");
  if (inside[1]) add(inside[1], "seam");
  if (routes.rb && routes.rb !== "block" && call.protection === "scat") add("rb", "wheel");
  return out.slice(0, 10);
}

const TAG_BLURB = {
  go: "A go route: the shot against press or a single-high safety, and it clears room underneath.",
  post: "A post: attacks the middle of the field when the safeties split.",
  slant: "A slant: the quick answer if they bring pressure.",
  seam: "Up the seam: a tight end or slot on a linebacker.",
  out: "A 10-yard out: room outside against off coverage.",
  wheel: "The back up the sideline on a linebacker.",
};

export function tagOf(call) {
  const opts = tagOptions(call);
  return opts.find((o) => o.id === call.tag) || opts[0];
}

export function runSide(call) {
  return call.tag === "weak" ? -call.dir : call.dir;
}

// A legal call close to the one given: anything that no longer fits after a
// change falls back to the first choice that does.
export function normalizeCall(call) {
  const inst = installFor(call.book);
  const c = { ...call, book: inst.id };
  if (!PERSONNEL[c.personnel]) c.personnel = inst.groups[0];
  const forms = formationsFor(c.personnel);
  if (!forms.includes(c.formation)) c.formation = forms[0];
  if (c.dir !== 1 && c.dir !== -1) c.dir = 1;
  let play = inst.playById[c.play];
  if (!play || playAllowed(play, c.formation)) {
    play = inst.plays.find((p) => !playAllowed(p, c.formation));
    c.play = play.id;
  }
  // A play named for its motion carries it: the motion is part of the play.
  if (play.motion && motionAllowed(c.formation, play.motion)) c.motion = play.motion;
  if (!MOTIONS[c.motion] || !motionAllowed(c.formation, c.motion)) c.motion = "none";
  if (!PROTECTIONS[c.protection] || (isDropback(play) && !protectionAllowed(c, c.protection))) c.protection = "weak";
  const tags = tagOptions(c);
  if (!tags.some((t) => t.id === c.tag)) c.tag = tags[0].id;
  if (!TEMPOS[c.tempo]) c.tempo = "normal";
  return c;
}

// The call as tokens ({ kind, text }), in the book's language (the engine's
// sheet call). The audio engine reads the same tokens over the radio.
export function callTokens(call) {
  const inst = installFor(call.book);
  const play = playOf(call);
  const who = motionWho(call);
  const tag = isDropback(play) ? tagOf(call) : null;
  return sheetCall({
    book: bookSetup(inst.id, null),
    formation: call.formation,
    dir: call.dir,
    motion: who ? { label: who.label, type: call.motion } : null,
    play: play.name,
    run: isRun(play) ? { side: runSide(call) } : null,
    protection: isDropback(play) ? { slide: slideOf(call), count: protectionCount(call), scat: call.protection === "scat" } : null,
    tag: tag && tag.route ? tag.text : null,
  });
}

export function callText(call) {
  return callTokens(call).map((t) => t.text).join(", ");
}

// Shots with nobody underneath and no back to release, or two flats that man coverage sits on: when the
// deep route isn't there, nothing is.
const BOOM_OR_BUST = new Set(["leakShot", "overWheel"]);

// How many men run a route on this call, as the engine puts it on the field.
export function routesOut(call) {
  const { routes } = calledRoutes(playOf(call).concept, call.formation, { protection: engineProtection(call) });
  return Object.values(routes).filter((r) => !NOT_A_ROUTE.has(r)).length;
}

// Max protect that takes men out of their routes and leaves two: time against a blitz, and against seven in
// coverage two routes are usually covered.
function thinMax(call) {
  return isDropback(playOf(call)) && call.protection === "max" && maxBlockers(call).length > 0 && routesOut(call) <= 2;
}
const THIN_MAX = " Here it leaves two routes out: built for a blitz, and against coverage there is often nobody open.";

// What each part of the call means, for the sheet's hint line.
export function glossary(call) {
  const play = playOf(call);
  const f = FORMATIONS[call.formation];
  const c = CONCEPTS[play.concept];
  return {
    personnel: PERSONNEL[call.personnel].blurb,
    formation: `${f.qb === "gun" ? "Shotgun" : "Under center"}, strength ${call.dir > 0 ? "right" : "left"}.`,
    motion: MOTIONS[call.motion].blurb,
    protection: isDropback(play) ? `${PROTECTIONS[call.protection].blurb}${thinMax(call) ? THIN_MAX : ""}` : isRun(play) ? "Run blocking." : "Built into the play.",
    play: isRun(play) ? RUN_TYPES[play.runType].blurb : `${c.keyNote} Beats ${c.beats}.${BOOM_OR_BUST.has(play.concept) ? " Hits big or comes up empty: on about one call in three nothing is open and he throws it away." : ""}`,
    tag: tagOf(call).blurb,
  };
}
