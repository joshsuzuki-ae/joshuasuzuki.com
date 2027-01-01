// The guide's words, for the device and camera in use. Plain language, a
// few words at a time. An input is { keys } (keycaps; "left" and "right" are
// drawn arrows), { gesture, label } or { button } (a button on screen).

import { gradeHeadline, gradeName, gradeShown, gradeLesson, GRADE_SCALE, DAY_LESSON } from "./guide-grade.js";
import { wayOf, lessonCard, lessonCue, lessonBrief, RUN_CUE, FREE_OK } from "./guide-free.js";

const keys = (...k) => ({ keys: k });
const gesture = (g, label) => ({ gesture: g, label });
const button = (b) => ({ button: b });
const cap = (t) => t[0].toUpperCase() + t.slice(1);

// What a grade pays for, said before the first throw.
const REWARD = "Your grade rewards the right read thrown on time.";

const LABEL = { call: "The call", look: "Looking", snap: "The snap", throw: "Throwing", grade: "Decision grade", lob: "Two throws", move: "Moving" };

function how(o) {
  const touch = o.device === "touch";
  const kb = !touch && o.source === "keys";
  const n = Math.max(1, Math.min(6, o.reads || 4));
  const nums = n > 1 ? `1–${n}` : "1";
  return {
    touch,
    kb,
    stick: touch && !!o.stickMode,
    press: touch ? gesture("tap", "Tap") : kb ? keys(nums) : gesture("click", "Click"),
    hold: touch ? gesture("hold", "Hold") : kb ? keys("Shift", nums) : gesture("hold", "Hold"),
    who: touch ? "a receiver" : kb ? "a receiver's number" : "a receiver",
    verb: touch ? "Tap" : kb ? "Press" : "Click",
    move: touch ? (o.stickMode ? gesture("stick", "Stick") : button("Scramble")) : keys("W", "A", "S", "D"),
  };
}

// The press that moves the game on. On touch the button's own name usually
// says it all, so `text` is only what that name leaves out.
function go(o, c, fallback, text, point = "primary", more = "") {
  const label = (o.labels && o.labels.primary) || fallback;
  if (c.touch) return { lead: "Tap", input: button(label), text: more, point };
  return { input: keys("Space"), text: text || label, point };
}

// The button that leaves a result.
const nextLabel = (o) => (o.labels && o.labels.primary) || (o.over ? (o.situation ? "Final whistle" : "See your day") : "Next Snap");

function snapAct(o, c, pre) {
  if (pre === "walk") return { input: null, text: "Heading to the line…" };
  if (pre === "huddle") return go(o, c, "To the line", "");
  // The button's name can trail the game by a moment.
  const waits = !!(o.labels && o.labels.wait);
  if (o.queued) return { input: null, text: "Snapping once the play is ready" };
  if (o.reading || (waits && !o.armed && /read/i.test(o.labels.primary || ""))) return { input: null, text: "Getting the play ready…" };
  if (o.armed || waits) return { input: null, text: "Snapping once everyone is set" };
  if (o.huts > 0) return go(o, c, "Snap", "Once more to snap", "primary", "once more");
  if (o.count === 2) return go(o, c, "Hut", "Twice to snap the ball", "primary", "twice");
  return go(o, c, "Snap", o.first || o.clock < 8 ? "Snap the ball" : "Snap when ready", "primary", o.first ? "" : "when ready");
}

const OK = {
  line: "Off to the line",
  heard: "Off to the line",
  look: "That's it",
  throw: "Pass thrown",
  bullet: "Bullet thrown",
  lob: "Lob thrown",
  moved: "Nice move",
  move: "Moved and thrown",
  run: "You're on the run",
  grade: "Got it",
  ...FREE_OK,
};

function liveCopy(v, o, c) {
  // A reminder of the control, worded as a legend: the moment is the player's.
  const remind = (input, title, point) => ({ tone: "calm", input, title, ...(point ? { point } : {}) });
  switch (v.cue) {
    case "throw":
      return remind(c.press, c.kb ? "to throw" : c.touch ? "a tag to throw" : "a receiver to throw");
    case "quick":
      if (o.play && o.play.keeps) return remind(c.press, c.kb ? "to throw" : c.touch ? "a tag to throw" : "a receiver to throw");
      // (On an RPO the handoff comes by itself, so this one is urgent.)
      return c.kb ? { tone: "go", input: c.press, title: "Fast, or hand off" } : { tone: "go", icon: c.press.gesture, title: `${c.verb} fast, or hand off` };
    case "either":
      return { tone: "calm", pair: [{ input: c.press, text: "Bullet" }, { input: c.hold, text: "Lob" }] };
    case "release":
      return { tone: "go", icon: "arc", title: "Let go to lob" };
    case "runThrow":
      return remind(c.press, RUN_CUE);
    case "move":
      if (wayOf(o)) return { tone: "calm", ...lessonCue(wayOf(o)) };
      if (c.stick) return remind(gesture("stick", "Drag"), "to dodge pressure", "stick");
      return remind(c.move, "to dodge pressure", c.touch ? "scramble" : null);
    case "choose":
      return { tone: "go", icon: "move", title: o.canClimb ? "Pick Step up" : "Pick a direction", point: o.canClimb ? "climb" : null };
    case "keep":
      return c.touch ? { tone: "go", icon: "tap", title: "Tap Keep, or wait", point: "primary" } : { tone: "go", input: keys("Space"), title: "Keep it, or wait" };
    default:
      return null;
  }
}

function cardCopy(v, o, c) {
  switch (v.id) {
    case "call":
      return {
        icon: "radio",
        title: "Your coach calls the play",
        text: o.labels && o.labels.card === false ? "Ignore the jargon. The play card shows where your receivers run." : "Ignore the jargon. The diagram shows where your receivers run.",
        act: go(o, c, "To the line", ""),
      };
    case "look": {
      const aside = o.upright ? "Turn your phone sideways to see the whole field." : null;
      const input = c.touch ? gesture("drag", "Drag") : c.kb ? keys("left", "right") : gesture("mouse", "Mouse");
      return { icon: "eye", title: "Look around", text: "Find your receivers and the defense.", aside, act: { input, text: "Left or right" }, alt: !c.touch && !c.kb ? keys("left", "right") : null };
    }
    case "throw": {
      const act = snapAct(o, c, v.pre);
      if (o.play && o.play.kind === "rpo" && !o.play.keeps) {
        return { icon: "swap", title: "Throw fast, or hand off", rows: [{ input: c.press, text: `${cap(c.who)} right away to pass. Wait and your teammate runs.` }], act };
      }
      const quick = o.play && (o.play.depth ?? o.play.setTime) < 0.8;
      return {
        icon: "target",
        title: v.retry ? "Try a pass this time" : "Pick an open receiver",
        text: `${quick ? "Quick play, throw sooner." : "Let routes develop."} ${REWARD}`,
        rows: [{ input: c.press, text: c.kb ? "Throw to that number" : c.touch ? "A receiver's tag to throw" : `${cap(c.who)} to throw` }],
        act,
      };
    }
    case "lob":
      return {
        icon: "arc",
        title: "Bullet or lob",
        rows: [
          { input: c.press, icon: "bolt", head: "Bullet", text: "Fast and flat" },
          { input: c.hold, icon: "arc", head: "Lob", text: c.touch ? "Hold his tag, then let go" : "High arc over defenders" },
        ],
        act: snapAct(o, c, v.pre),
      };
    case "move": {
      const act = snapAct(o, c, v.pre);
      if (wayOf(o)) return { ...lessonCard(wayOf(o)), act };
      const text = c.touch && !c.stick ? "If defenders close in, pick a direction" : c.stick ? "If defenders close in, drag briefly" : "If defenders close in, take a quick step";
      return { icon: "move", title: "Move to dodge pressure", rows: [{ input: c.move, text }], act };
    }
    case "snap": {
      const act = snapAct(o, c, v.pre);
      if (v.special === "run") return { icon: "run", title: "This one's a run", text: "You'll hand the ball off. Just snap it.", act };
      if (v.special === "option") return { icon: "swap", title: "Keep it or hand it off", rows: [{ input: c.touch ? button("Keep") : keys("Space"), text: "Right after the snap to run. Wait to hand off." }], act };
      if (v.special === "rpo" && !(o.play && o.play.keeps)) return { icon: "swap", title: "Throw fast, or hand off", rows: [{ input: c.press, text: `${cap(c.who)} right away to pass. Wait and your teammate runs.` }], act };
      return { icon: "play", title: "Start the play", text: "The snap puts the ball in your hands.", act };
    }
    case "grade": {
      const g = v.grade;
      const l = o.labels || {};
      const bar = l.grade || null;
      // Every name here is the one on the result bar.
      let act;
      if (o.sitHold || o.sitNext || (l.bar && !l.primary)) {
        const more = l.breakdown || "Breakdown";
        act = c.touch ? { lead: "Tap", input: button(more), text: "", point: "breakdown" } : { input: keys("B"), text: more, point: "breakdown" };
      } else {
        act = go(o, c, nextLabel(o), "", "next");
      }
      const name = (bar && bar.word) || g.name || gradeName(g.value);
      const grade = { ...g, name, shown: (bar && bar.text) || g.shown || gradeShown(g.value), scale: GRADE_SCALE.map((t) => ({ ...t, name: t.tone === g.tone ? name : t.name, on: t.tone === g.tone })) };
      // The bar gives this play's reason; the card says how the scale works.
      const said = bar && bar.why ? gradeLesson(g, bar.why) : g.line;
      const text = o.daily ? `${said} ${DAY_LESSON}` : said;
      return { icon: "grade", eyebrow: (bar && bar.name) || LABEL.grade, title: gradeHeadline(g.value, name), text, grade, act };
    }
    default:
      return null;
  }
}

// A tip's huddle action takes the button's own name, as the lessons' does.
export function namedAct(c, o) {
  const a = c && c.act;
  if (a && a.input && o.phase === "line" && a.point === "primary" && o.labels && o.labels.wait) {
    const act = snapAct(o, how(o), "line");
    return { ...c, act };
  }
  if (!a || o.phase !== "huddle" || a.text !== "Go to the line" || !a.input || !a.input.keys) return c;
  return { ...c, act: { ...a, text: (o.labels && o.labels.primary) || "To the line" } };
}

// How to snap, in one line, while the coach is talking.
function briefSnap(v, o, c) {
  const what = v.special === "run" ? "to hand off" : v.special === "option" ? "to snap the option" : "to snap";
  if (!c.touch) return { input: keys("Space"), title: what };
  const label = (o.labels && !o.labels.wait && o.labels.primary) || (o.count === 2 ? "Hut" : "Snap");
  return { input: button(label), title: v.special === "run" ? "to hand off" : "to start" };
}

function soonCopy(o, c) {
  const l = o.labels || {};
  const title = o.over ? "Tutorial starts in your next game" : "Tutorial starts on your next snap";
  // No urging the next snap when the clock runs out before it.
  if (o.sitHold || (o.sitEnds && !o.over) || (l.bar && !l.primary)) return { tone: "info", icon: "info", title };
  const next = nextLabel(o);
  const text = o.over ? `${next} finishes this one.` : `${c.touch ? "Tap" : "Press"} ${next} to begin.`;
  return { tone: "info", icon: "info", input: c.touch ? null : keys("Space"), title, text, point: "next" };
}

// Everything the card shows for one step, or null.
export function copyFor(v, o) {
  if (!v) return null;
  const c = how(o);
  const base = { id: v.id, mode: v.mode, touch: c.touch };
  if (v.mode === "ok") return { ...base, tone: "ok", icon: "check", title: OK[v.what] || "Nice", live: !!v.live };
  if (v.mode === "live") {
    const l = liveCopy(v, o, c);
    return l && { ...base, ...l, live: true };
  }
  if (v.mode === "note") {
    if (v.brief) {
      const l = v.cue === "snap" ? briefSnap(v, o, c) : v.cue === "move" && wayOf(o) ? lessonBrief(wayOf(o)) : liveCopy(v, o, c);
      return l && { ...base, ...l, tone: "info", point: null, brief: true };
    }
    if (v.id === "done") return { ...base, tone: "ok", icon: "check", title: "You're ready", text: "Replay the tutorial anytime from the menu." };
    if (v.id === "soon") return { ...base, ...soonCopy(o, c) };
    if (v.id === "sideways") return { ...base, tone: "info", icon: "rotate", title: "Turn sideways for the full field" };
    return { ...base, tone: "info", icon: "info", title: v.what === "sooner" ? "Throw sooner next time" : "Try a pass next play" };
  }
  const card = cardCopy(v, { ...o, first: v.first }, c);
  return card && { ...base, eyebrow: LABEL[v.id], ...card };
}

// Changes only when the words do.
export function copyKey(v, o) {
  if (!v) return "";
  const l = o.labels || {};
  const play = o.play || {};
  return [v.id, v.mode, v.pre, v.cue, v.what, v.special, v.retry, v.first, v.grade && v.grade.id + v.grade.value, o.device, o.source === "keys", o.cam, o.stickMode, o.upright, o.huts, o.count, o.armed, o.reading, o.queued, o.clock < 8, o.over, o.sitHold, o.sitNext, o.sitEnds, o.canClimb, o.reads, play.kind, play.keeps, (play.depth ?? play.setTime) < 0.8, wayOf(o), l.primary, l.card, l.wait, l.bar, l.breakdown, o.situation, o.daily, l.grade && `${l.grade.name}/${l.grade.text}/${l.grade.word}/${l.grade.why}`].join("|");
}
