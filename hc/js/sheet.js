import { CENTER_X, GOAL_OPP } from "../../qb/js/sim/field.js";
import { FORMATIONS, motionAllowed } from "../../qb/js/sim/offense.js";
import { formationWord } from "../../qb/js/sim/playbooks.js";
import { normalizeCall, playAllowed, tagOptions } from "./call.js";

// The play sheet's situational sections, the way a call sheet is laid out,
// and the ready-made calls in each: one key fills every column.

export const SECTIONS = {
  openers: { title: "Openers", blurb: "Your first series: mix run and pass and watch how they match your personnel." },
  normal: { title: "Normal downs", blurb: "First and second down in the open field: stay on schedule." },
  backOnTrack: { title: "Get back on track", blurb: "Second and long: get half of it back and make third down manageable." },
  thirdShort: { title: "3rd & short", blurb: "A yard or two: the run is live, so is the quick throw off it." },
  thirdMedium: { title: "3rd & medium", blurb: "Three to six: throw to the sticks." },
  thirdLong: { title: "3rd & long", blurb: "Seven or more: expect extra backs or pressure. Protect it or get it out." },
  fourth: { title: "4th down", blurb: "Go for it, kick it or punt it." },
  redZone: { title: "Red zone", blurb: "Inside the 20: the field is short and the windows are tight." },
  goalLine: { title: "Goal line", blurb: "Inside the 5: power, play-action and the quick throw." },
  backedUp: { title: "Backed up", blurb: "Inside your own 10: get room and keep the ball safe." },
  twoMinute: { title: "Two-minute", blurb: "The clock is the opponent: hurry-up, sidelines and chunks." },
  comeback: { title: "Comeback", blurb: "Score fast: shotgun spread, chunks and sideline awareness." },
  fourMinute: { title: "Four-minute", blurb: "Protect the lead: run it, stay in bounds and milk the clock." },
};

export function sectionFor(drive, playsCalled, sitCtx = null) {
  if (sitCtx && sitCtx.situationMode) {
    if (sitCtx.isTwoPt) return "goalLine";
    const { down, togo, los, quarter, clock, margin } = sitCtx;
    if (down === 4) return "fourth";
    if (quarter === 4 && margin > 0 && clock <= 300) return "fourMinute";
    if ((quarter === 2 && clock <= 125) || (quarter === 4 && clock <= 125 && margin <= 0)) return "twoMinute";
    if (los >= GOAL_OPP - 5) return "goalLine";
    if ((quarter === 4 && margin <= -9) || (sitCtx.category === "comeback" && margin < 0)) return "comeback";
    if (down === 3) return togo <= 2 ? "thirdShort" : togo <= 6 ? "thirdMedium" : "thirdLong";
    if (los >= 80) return "redZone";
    if (los <= 10) return "backedUp";
    if (down === 2 && togo >= 8) return "backOnTrack";
    return "normal";
  }
  const { down, togo, los, quarter, clock } = drive;
  const margin = drive.us - drive.them;
  if (down === 4) return "fourth";
  if (quarter === 4 && margin > 0 && clock <= 300) return "fourMinute";
  if ((quarter === 2 && clock <= 125) || (quarter === 4 && clock <= 125 && margin <= 0)) return "twoMinute";
  if (los >= GOAL_OPP - 5) return "goalLine";
  if (down === 3) return togo <= 2 ? "thirdShort" : togo <= 6 ? "thirdMedium" : "thirdLong";
  if (los >= 80) return "redZone";
  if (los <= 10) return "backedUp";
  if (down === 2 && togo >= 8) return "backOnTrack";
  if (drive.section === "openers" && playsCalled < 6) return "openers";
  return "normal";
}

const SHOT = new Set(["verts", "allGoSpecial", "yankee", "burnerPost", "leakShot", "fleaFlicker"]);
// The protection each ready-made shot comes with (the coach can change it). Max protect only where the
// extra blocker earns more than the route it takes away:
//   All-Go, All-Go Special: slide strong, to the trips. Max protect keeps the back in, and four verticals
//     with no checkdown is thrown away more than half the time; sliding weak leaves the nickel off the
//     trips free.
//   13 Leak Shot: max protect. The third tight end stays in and the flat and the deep cross have time.
//   Yankee, Flea Flicker: the play's own protection, which already keeps men in for the fake.
const SHOT_PROTECTION = { verts: "strong", allGoSpecial: "strong", leakShot: "max" };
// Deep-cross play-action concepts (13 Leak Shot, Yankee, PA Crossers) need the crosser wide to start
// his stem; zipping him across condenses the Cover 3 corners right onto his lane.
const NO_ACROSS = new Set(["leakShot", "yankee", "paCrossers"]);
const isShort = (p) => p.type === "quick" || p.type === "screen" || p.type === "rpo" || p.concept === "drift";

// What each line of a section asks for, most wanted first.
// A trick play is a run fake with a shot behind it, so it is a call for a down when the run is live. It
// fills a line only where the line names it (normal downs): never because a line's first choices aren't
// in the book, and never as the last resort. (Johnson's book has no straight dropback, and its "dropback,
// then shot" lines on third and long and in the two-minute drill used to fall through to the Flea Flicker.)
const WANT = {
  run: (p) => p.type === "run" && p.runType !== "draw",
  power: (p) => p.type === "run" && (p.runType === "power" || p.runType === "duo"),
  draw: (p) => p.type === "run" && p.runType === "draw",
  pa: (p) => p.type === "pa" && !SHOT.has(p.concept),
  boot: (p) => p.concept === "paBoot" || p.concept === "drift",
  short: (p) => isShort(p) && p.type !== "screen",
  quick: (p) => p.type === "quick",
  screen: (p) => p.type === "screen",
  rpo: (p) => p.type === "rpo",
  drop: (p) => p.type === "dropback" && !SHOT.has(p.concept),
  shot: (p) => SHOT.has(p.concept) && p.type !== "trick",
  trick: (p) => p.type === "trick",
  pass: (p) => p.type !== "run" && p.type !== "trick",
};

const LINES = {
  openers: [["run"], ["pa", "boot", "rpo", "drop"], ["short", "drop"], ["drop", "pa"], ["screen", "rpo", "run"]],
  normal: [["run"], ["run"], ["pa", "drop"], ["short", "drop"], ["shot", "trick", "drop", "pa"]],
  backOnTrack: [["screen", "short"], ["draw", "run"], ["drop", "pa"], ["short", "quick", "drop"], ["pa", "drop"]],
  thirdShort: [["power", "run"], ["quick", "short", "drop"], ["rpo", "boot", "pa", "short"], ["run"]],
  thirdMedium: [["drop", "pa"], ["quick", "short"], ["drop", "pa", "short"], ["screen", "draw"]],
  thirdLong: [["drop", "shot", "pa"], ["shot", "drop", "pa"], ["screen", "draw"], ["draw", "run"]],
  fourth: [["power", "run"], ["quick", "short", "drop"], ["drop", "pa"], ["rpo", "boot", "pa"]],
  redZone: [["short", "quick", "drop"], ["run"], ["boot", "pa", "rpo"], ["drop", "pa"], ["power", "run"]],
  goalLine: [["power", "run"], ["boot", "pa", "rpo", "short"], ["quick", "short", "drop"], ["run"]],
  backedUp: [["run"], ["power", "run"], ["quick", "short", "drop"], ["boot", "pa", "drop"]],
  twoMinute: [["quick", "short", "drop"], ["drop", "pa"], ["drop", "shot", "pa"], ["screen", "draw"], ["draw", "run"]],
  comeback: [["drop", "quick", "short", "pa"], ["shot", "drop", "pa"], ["quick", "short", "drop", "pa"], ["drop", "pa", "screen"], ["screen", "draw", "run"]],
  fourMinute: [["run"], ["power", "run"], ["run"], ["boot", "pa", "short"], ["quick", "short"]],
};

const KEYS = ["Q", "W", "E", "R", "T"];

function formationFor(install, play, section, nth) {
  if (play.type !== "run") return play.formations.find((f) => !playAllowed(play, f)) || "gunDoubles";
  const bookRun = install.book.plays.find((p) => p.type === "run");
  const heavy = bookRun ? bookRun.formations[0] : "gunTrey";
  if (play.runType === "draw") return "gunDoubles";
  if (section === "goalLine" || section === "thirdShort" || section === "fourth") return nth === 0 ? (FORMATIONS[heavy].personnel === "11" ? "tight13" : heavy) : heavy;
  // A second run comes from a lighter look so the box is lighter too.
  return nth === 0 ? heavy : heavy === "gunTrey" ? "ucDoubles" : "gunTrey";
}

const GUN11_FORMS = ["gunTrey", "gunDoubles", "gunTrips", "gunBunch", "gunEmpty"];
const SIT_CHUNK = new Set(["allGoSpecial", "verts", "daggerStick", "dagger", "zIn", "drive", "mesh", "burnerPost", "yankee", "longDig", "paCrossers", "overWheel", "leakShot"]);
const SIT_SIDELINE = new Set(["smash", "stick", "slantFlat", "paBoot", "daggerStick", "spacing", "lion", "texas", "rpoStick", "rpoSlants", "drive", "mesh"]);
const SIT_VERTICAL = new Set(["verts", "allGoSpecial", "burnerPost", "yankee", "longDig", "overWheel", "leakShot", "dagger", "daggerStick", "zIn"]);

function gun11FormationFor(play, idx) {
  const own = (play.formations || []).find((f) => FORMATIONS[f] && FORMATIONS[f].personnel === "11" && FORMATIONS[f].qb === "gun" && !playAllowed(play, f));
  if (own) return own;
  for (let k = 0; k < GUN11_FORMS.length; k++) {
    const f = GUN11_FORMS[(idx + k) % GUN11_FORMS.length];
    if (FORMATIONS[f] && !playAllowed(play, f)) return f;
  }
  return "gunDoubles";
}

function situationQuickCalls(install, section, sit) {
  const clock = sit.clock ?? 120;
  const tos = sit.timeouts ?? 0;
  const margin = sit.margin ?? 0;
  const isFourMin = sit.quarter === 4 && margin > 0 && clock <= 300;
  const isTwoMinClock = (sit.quarter === 2 && clock <= 125) || (sit.quarter === 4 && margin <= 0 && clock <= 125);
  const isComebackSpot = section === "comeback" || (sit.category === "comeback" && margin < 0);
  const passUrgent = !sit.isTwoPt && (section === "twoMinute" || isTwoMinClock || isComebackSpot);

  if (passUrgent) {
    const micro = clock <= 45;
    const redZone = sit.los >= 80;
    const goalLine = sit.los >= GOAL_OPP - 5;
    const noTO = tos === 0 && clock <= 90;
    const needShot = !redZone && (clock <= 35 || (sit.need === "td" && sit.los < 45 && clock <= 75));
    // Never put a 13-personnel specialty shot ("13 Leak Shot") into a Gun-11 script.
    const eligible = install.plays.filter(
      (p) =>
        p.type !== "run" &&
        p.type !== "trick" &&
        p.id !== "13-leak-shot" &&
        !(micro && p.type === "screen")
    );
    const score = (p) => {
      let v = 0;
      if (p.type === "dropback") v += 36;
      else if (p.type === "quick") v += micro || redZone ? 38 : 30;
      else if (p.type === "rpo") v += redZone ? 26 : 24;
      else if (p.type === "pa") v += micro ? -16 : redZone ? 14 : 16;
      else if (p.type === "screen") v -= 14;
      if (needShot && SIT_VERTICAL.has(p.concept)) v += 26;
      if (redZone && (SHOT.has(p.concept) || p.concept === "longDig")) v -= 34;
      if (redZone && (p.concept === "slantFlat" || p.concept === "stick" || p.concept === "mesh" || p.concept === "drive" || p.concept === "texas" || p.concept === "paBoot" || p.concept === "daggerStick")) v += 18;
      if (noTO && SIT_SIDELINE.has(p.concept)) v += 24;
      if (!noTO && !redZone && SIT_CHUNK.has(p.concept)) v += 22;
      if (p.concept === "drift" || p.concept === "paBoot") v -= micro ? 14 : 4;
      if (p.concept === "longDig") v -= micro ? 20 : 0;
      return v;
    };
    const ranked = [...eligible].sort((a, b) => score(b) - score(a));
    const picks = ranked.slice(0, 5);
    const hurryTempo = clock <= 300 || (isComebackSpot && margin <= -12 && clock <= 360) || isTwoMinClock || goalLine;
    // Keep a spread 11-personnel Gun menu across all 5 quick cards, zero motion under 45s.
    return picks.map((play, idx) => {
      const formation = gun11FormationFor(play, idx);
      let call = {
        book: install.id,
        personnel: "11",
        formation,
        dir: sit.ballX <= CENTER_X ? 1 : -1,
        play: play.id,
        motion: "none",
        protection: SHOT_PROTECTION[play.concept] || "weak",
        tag: "none",
        tempo: hurryTempo ? "hurry" : "normal",
      };
      call = normalizeCall(call);
      const tags = tagOptions(call);
      if (noTO && !goalLine) {
        const outTag = tags.find((t) => t.route === "out") || tags.find((t) => t.route === "go" || t.route === "post");
        if (outTag && idx % 2 === 0) call = normalizeCall({ ...call, tag: outTag.id });
      } else if (needShot) {
        const seamTag = tags.find((t) => t.route === "seam" || t.route === "post" || t.route === "go");
        if (seamTag && idx === 0) call = normalizeCall({ ...call, tag: seamTag.id });
      }
      return {
        key: KEYS[idx],
        call,
        title: play.name,
        sub: `11 · ${formationWord(install.id, formation)}`,
        kind: SHOT.has(play.concept) ? "shot" : play.type,
      };
    });
  }

  // Four-minute run-out script (including 4th down inside four-minute): heavy
  // downhill runs on 1st/2nd/short, high-percentage in-bounds chain-mover
  // opening on 3rd/4th & 5+ when the box is stacked, always in Milk-it tempo.
  if (section === "fourMinute" || isFourMin) {
    const passFirst = sit.down >= 3 && sit.togo >= 5;
    const order = passFirst
      ? [["quick", "short", "drop"], ["drop", "pa", "boot"], ["power", "run"], ["run"], ["run"]]
      : sit.los <= 10
        ? [["power", "run"], ["run"], ["quick", "short", "drop"], ["boot", "pa", "drop"], ["run"]]
        : [["power", "run"], ["run"], ["run"], ["boot", "pa", "short"], ["quick", "short", "drop"]];
    const used = new Set();
    const out = [];
    let runs = 0;
    for (const wants of order) {
      let play = null;
      for (const w of wants) {
        play = install.plays.find((p) => WANT[w](p) && !used.has(p.id));
        if (play) break;
      }
      if (!play) play = install.plays.find((p) => !used.has(p.id) && p.type !== "trick");
      if (!play) break;
      used.add(play.id);
      const formation = passFirst && play.type !== "run" ? gun11FormationFor(play, out.length) : formationFor(install, play, "fourMinute", play.type === "run" ? runs : 0);
      if (play.type === "run") runs += 1;
      let call = {
        book: install.id,
        personnel: FORMATIONS[formation].personnel,
        formation,
        dir: sit.ballX <= CENTER_X ? 1 : -1,
        play: play.id,
        motion: "none",
        protection: SHOT_PROTECTION[play.concept] || "weak",
        tag: play.type === "run" ? (runs === 2 ? "weak" : "strong") : "none",
        tempo: "milk",
      };
      call = normalizeCall(call);
      out.push({
        key: KEYS[out.length],
        call,
        title: play.name,
        sub: `${call.personnel} · ${formationWord(install.id, formation)}`,
        kind: play.type === "run" ? "run" : SHOT.has(play.concept) ? "shot" : play.type,
      });
    }
    return out;
  }

  return null;
}

// The section's calls for this playbook and spot on the field.
export function quickCalls(install, section, sit) {
  if (sit && sit.situationMode) {
    const specialized = situationQuickCalls(install, section, sit);
    if (specialized && specialized.length) return specialized;
  }
  const lines = LINES[section] || LINES.normal;
  const used = new Set();
  const out = [];
  let runs = 0;
  for (const wants of lines) {
    let play = null;
    for (const w of wants) {
      play = install.plays.find((p) => WANT[w](p) && !used.has(p.id));
      if (play) break;
    }
    if (!play) play = install.plays.find((p) => !used.has(p.id) && p.type !== "trick");
    if (!play) break;
    used.add(play.id);
    const formation = formationFor(install, play, section, play.type === "run" ? runs : 0);
    if (play.type === "run") runs += 1;
    let call = { book: install.id, personnel: FORMATIONS[formation].personnel, formation, dir: sit.ballX <= CENTER_X ? 1 : -1, play: play.id, motion: "none", protection: "weak", tag: play.type === "run" ? "strong" : "none", tempo: section === "twoMinute" ? "hurry" : section === "fourMinute" ? "milk" : "normal" };
    // This book's habits: how much it moves before the snap, and a shot gets the protection it needs.
    const i = out.length;
    const moves = install.book.tendencies.motion >= 0.5;
    // (A screen wants the motion man's defender pulled across, away from the convoy.)
    const motion = play.type === "rpo" ? "jet" : (play.type === "pa" && !NO_ACROSS.has(play.concept)) || play.type === "screen" ? "across" : "return";
    if (section !== "twoMinute") {
      if (install.id === "johnson" && i % 2 === 0 && motionAllowed(formation, "shift")) call.motion = "shift";
      else if ((moves ? i % 2 === 1 : i === 3) && !NO_ACROSS.has(play.concept) && motionAllowed(formation, motion)) call.motion = motion;
    }
    if (SHOT_PROTECTION[play.concept]) call.protection = SHOT_PROTECTION[play.concept];
    if (play.type === "run" && runs === 2 && section !== "goalLine") call.tag = "weak";
    call = normalizeCall(call);
    if (section === "redZone" && play.type === "dropback") {
      const tag = tagOptions(call).find((t) => t.route === "slant");
      if (tag) call.tag = tag.id;
    }
    out.push({ key: KEYS[out.length], call, title: play.name, sub: `${call.personnel} · ${formationWord(install.id, formation)}`, kind: play.type === "run" ? "run" : SHOT.has(play.concept) ? "shot" : play.type });
  }
  return out;
}

