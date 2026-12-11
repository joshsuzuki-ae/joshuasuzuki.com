import { FORMATIONS, CONCEPTS, PERSONNEL, formationsFor, conceptRoutes, MOTION_WORD } from "../../qb/js/sim/offense.js";
import { formationWord } from "../../qb/js/sim/playbooks.js";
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

export const TEMPOS = {
  normal: { name: "Huddle", snapAt: 12, runoff: 30, blurb: "Huddle, snap with about 12 on the play clock." },
  hurry: { name: "Hurry-up", snapAt: 26, runoff: 13, blurb: "No huddle: same personnel for both sides, about 13 seconds off the clock." },
  milk: { name: "Milk it", snapAt: 2, runoff: 39, blurb: "Snap with 2 on the play clock: the most clock, and the defense has shown its hand." },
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

// Who goes in motion: the inside receiver away from the call side if there is
// one, else the inside receiver to it, else the flanker.
export function motionMan(formation) {
  const b2 = skillOf(formation, "b2");
  if (b2 && (b2.pos === "WR" || b2.pos === "RB")) return b2;
  const f2 = skillOf(formation, "f2");
  if (f2 && f2.pos === "WR") return f2;
  const f1 = skillOf(formation, "f1");
  return f1 && !f1.onBall ? f1 : null;
}

export function shiftMan(formation) {
  return FORMATIONS[formation].skill.find((s) => s.pos === "TE" && s.align === "inline" && (s.role === "f2" || s.role === "b2")) || null;
}

export function motionWho(call) {
  if (!call.motion || call.motion === "none") return null;
  return call.motion === "shift" ? shiftMan(call.formation) : motionMan(call.formation);
}

export function motionAllowed(formation, motion) {
  if (motion === "none") return true;
  if (motion === "shift") return !!shiftMan(formation);
  if (!motionMan(formation)) return false;
  if (motion === "orbit") return FORMATIONS[formation].qb === "gun";
  return true;
}

// Whether the play can be run from the formation, and why not.
export function playAllowed(play, formation) {
  const back = hasBackfieldBack(formation);
  if (!back && (play.type === "run" || play.type === "rpo" || play.type === "pa" || play.type === "trick" || play.concept === "rbScreen")) return "Needs a back in the backfield";
  return null;
}

// Who stays in on max protect: the back, and the in-line tight end.
export function maxBlockers(call) {
  const play = playOf(call);
  const routes = conceptRoutes(play.concept, call.formation);
  const out = [];
  const rb = skillOf(call.formation, "rb");
  if (rb && routes.rb && routes.rb !== "block") out.push(rb);
  const te = ["f2", "b2", "f3"].map((r) => skillOf(call.formation, r)).find((s) => s && s.pos === "TE" && s.align === "inline" && routes[s.role] !== "block");
  if (te) out.push(te);
  return out;
}

export function protectionAllowed(call, protection) {
  const play = playOf(call);
  if (!isDropback(play)) return false;
  const routes = conceptRoutes(play.concept, call.formation);
  if (protection === "scat") return routes.rb === "checkdown";
  if (protection === "max") return maxBlockers(call).length > 0;
  return true;
}

// How many block: five linemen, anyone the concept keeps in, the checking back.
export function protectionCount(call) {
  const play = playOf(call);
  const routes = conceptRoutes(play.concept, call.formation);
  let n = 5;
  const staying = new Set(call.protection === "max" ? maxBlockers(call).map((s) => s.role) : []);
  for (const [role, r] of Object.entries(routes)) {
    if (r === "block" || staying.has(role)) n += 1;
    else if (r === "checkdown" && call.protection !== "scat") n += 1;
  }
  return n;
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

const PROTECTION_WORDS = {
  numbered: { r: "18", l: "19" },
  westCoast: { r: "Ram", l: "Lion", counted: true },
  personnelFirst: { r: "2 Jet", l: "3 Jet" },
  shiftHeavy: { r: "2 Jet", l: "3 Jet" },
  spreadNamed: { r: "22", l: "23" },
};

// The call as tokens ({ kind, text }), in the book's language. The audio
// engine reads the same tokens over the radio.
export function callTokens(call) {
  const inst = installFor(call.book);
  const play = playOf(call);
  const style = inst.book.verbiage.style;
  const side = call.dir > 0 ? "Right" : "Left";
  const tokens = [];
  tokens.push({ kind: "personnel", text: style === "numbered" ? `${call.personnel} Personnel` : call.personnel });
  const word = formationWord(inst.id, call.formation);
  const sided = /\b(Right|Left)\b/.test(word);
  tokens.push({ kind: "formation", text: sided ? word.replace(/\b(Right|Left)\b/, side) : `${word} ${side}` });
  const who = motionWho(call);
  if (who) tokens.push({ kind: "motion", text: `${who.label} ${MOTION_WORD[call.motion]}` });
  if (isRun(play)) {
    const right = runSide(call) > 0;
    tokens.push({ kind: "concept", text: style === "numbered" ? `${right ? "18" : "19"} ${play.name}` : `${play.name} ${right ? "Right" : "Left"}` });
    return tokens;
  }
  if (isDropback(play)) {
    const w = PROTECTION_WORDS[style] || PROTECTION_WORDS.personnelFirst;
    const dirWord = slideOf(call) > 0 ? w.r : w.l;
    let text;
    // Seven or more blocking is "Max", whether the coach asked or the play is built that way.
    const count = protectionCount(call);
    if (w.counted) text = `${Math.min(7, Math.max(5, count))}0 ${dirWord}`;
    else text = count >= 7 ? `${dirWord} Max` : call.protection === "scat" ? `${dirWord} Scat` : dirWord;
    tokens.push({ kind: "protection", text });
  }
  tokens.push({ kind: "concept", text: play.name });
  const tag = tagOf(call);
  if (tag.route) tokens.push({ kind: "tag", text: tag.text });
  return tokens;
}

export function callText(call) {
  return callTokens(call).map((t) => t.text).join(", ");
}

// What each part of the call means, for the sheet's hint line.
export function glossary(call) {
  const play = playOf(call);
  const f = FORMATIONS[call.formation];
  const c = CONCEPTS[play.concept];
  return {
    personnel: PERSONNEL[call.personnel].blurb,
    formation: `${f.qb === "gun" ? "Shotgun" : "Under center"}, strength ${call.dir > 0 ? "right" : "left"}.`,
    motion: MOTIONS[call.motion].blurb,
    protection: isDropback(play) ? PROTECTIONS[call.protection].blurb : isRun(play) ? "Run blocking." : "Built into the play.",
    play: isRun(play) ? RUN_TYPES[play.runType].blurb : `${c.keyNote} Beats ${c.beats}.`,
    tag: tagOf(call).blurb,
  };
}
