// The guide's words, for the device and camera in use. Plain language, a
// few words at a time. An input is { keys } (keycaps; "left" and "right" are
// drawn arrows), { gesture, label } or { button } (a button on screen).

const keys = (...k) => ({ keys: k });
const gesture = (g, label) => ({ gesture: g, label });
const button = (b) => ({ button: b });

const LABEL = { call: "The call", look: "Looking", snap: "The snap", throw: "Throwing", grade: "Your grade", lob: "Two throws", move: "Moving" };

function how(o) {
  const touch = o.device === "touch";
  const kb = !touch && o.source === "keys";
  const n = Math.max(1, Math.min(6, o.reads || 4));
  const nums = n > 1 ? `1–${n}` : "1";
  return {
    touch,
    kb,
    sky: o.cam === "sky",
    stick: touch && !!o.stickMode,
    press: touch ? gesture("tap", "Tap") : kb ? keys(nums) : gesture("click", "Click"),
    hold: touch ? gesture("hold", "Hold") : kb ? keys("Shift", nums) : gesture("hold", "Hold"),
    who: touch ? "a receiver's tag" : kb ? "a receiver's number" : "a receiver",
    verb: touch ? "Tap" : kb ? "Press" : "Click",
    move: touch ? (o.stickMode ? gesture("stick", "Stick") : button("Scramble")) : keys("W", "A", "S", "D"),
  };
}

// The press that moves the game on.
function go(o, c, fallback, text, point = "primary") {
  const label = (o.labels && o.labels.primary) || fallback;
  return { input: c.touch ? button(label) : keys("Space"), text, point };
}

function snapAct(o, c, pre) {
  if (pre === "walk") return { input: null, text: "Heading to the line…" };
  if (pre === "huddle") return go(o, c, "To the line", "Go to the line");
  if (o.reading) return { input: null, text: "Getting the play ready…" };
  if (o.armed) return { input: null, text: "Snapping once everyone is set" };
  if (o.huts > 0) return go(o, c, "Snap", "Once more to snap");
  if (o.count === 2) return go(o, c, "Hut", "Twice to snap the ball");
  return go(o, c, "Snap", o.first || o.clock < 8 ? "Snap the ball" : "Snap when ready");
}

const OK = {
  line: "Nice. Off to the line",
  heard: "Got it. Off to the line",
  look: "That's it",
  throw: "Nice throw",
  bullet: "Bullet thrown",
  lob: "Lob thrown",
  moved: "Good. Now throw",
  move: "Moved and thrown",
  run: "You're on the run",
  grade: "Got it",
};

function liveCopy(v, o, c) {
  const throwCue = (text, tone = "go") => ({ tone, input: c.press, title: text });
  const target = c.kb ? "a number" : c.touch ? "a tag" : "a receiver";
  switch (v.cue) {
    case "wait":
      return { tone: "wait", icon: "clock", title: v.id === "move" ? "Get set…" : "Wait for it…" };
    case "throw":
      return throwCue(v.id === "move" ? `Now ${c.verb.toLowerCase()} ${target}` : `${c.verb} ${target}`);
    case "now":
      return throwCue("Throw now");
    case "quick":
      return throwCue(`${c.verb} fast, or hand off`);
    case "either":
      return { tone: "go", pair: [{ input: c.press, text: "Bullet" }, { input: c.hold, text: "Lob" }] };
    case "release":
      return { tone: "go", icon: "arc", title: "Let go to lob" };
    case "move":
      if (c.touch && !c.stick) return { tone: "go", input: c.move, title: "Tap Scramble", point: "scramble" };
      if (c.stick) return { tone: "go", input: c.move, title: "Nudge the stick", point: "stick" };
      return { tone: "go", input: c.move, title: "One quick step" };
    case "choose":
      return { tone: "go", icon: "move", title: o.canClimb ? "Pick Step up" : "Pick a direction", point: o.canClimb ? "climb" : null };
    case "keep":
      return { tone: "go", input: c.touch ? gesture("tap", "Tap") : keys("Space"), title: "Keep it, or wait to hand off" };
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
        text: o.labels && o.labels.card === false ? "The play card shows where each receiver runs." : "The diagram shows where each receiver runs. No need to learn the jargon.",
        act: go(o, c, "To the line", "Go to the line"),
      };
    case "look": {
      const aside = o.upright && !c.sky ? "Turn your phone sideways to see the whole field." : null;
      if (c.sky) return { icon: "eye", title: "Scan the field", text: "In this view, your eyes follow the pointer.", act: { input: gesture("mouse", "Move"), text: "Across the field" } };
      const input = c.touch ? gesture("drag", "Drag") : c.kb ? keys("left", "right") : gesture("mouse", "Move mouse");
      return { icon: "eye", title: "Look around", text: "Find your receivers and the defense.", aside, act: { input, text: c.touch ? "Left or right" : c.kb ? "Look left or right" : "Left or right" }, alt: !c.touch && !c.kb ? keys("left", "right") : null };
    }
    case "throw": {
      const act = snapAct(o, c, v.pre);
      if (o.play && o.play.kind === "rpo") {
        return { icon: "swap", title: "Throw fast, or hand off", text: `On this play, ${c.verb.toLowerCase()} ${c.who} right away to pass. Wait and your teammate runs it.`, act };
      }
      const quick = o.play && o.play.setTime < 0.8;
      return {
        icon: "target",
        title: v.retry ? "Try a pass this time" : "Pick a receiver and throw",
        text: quick ? "This is a quick play. Pick someone with space around them." : "Pick someone with space around them. Plays move fast, so throw once you're set.",
        rows: [{ input: c.press, text: c.kb ? "Throw to that number" : `Throw to ${c.who}` }],
        act,
      };
    }
    case "lob":
      return {
        icon: "arc",
        title: "Bullet or lob",
        text: "Try either one.",
        rows: [
          { input: c.press, icon: "bolt", head: "Bullet", text: "Fast and flat" },
          { input: c.hold, icon: "arc", head: "Lob", text: c.touch ? "High arc. Let go to throw" : "High arc over defenders" },
        ],
        act: snapAct(o, c, v.pre),
      };
    case "move": {
      const act = snapAct(o, c, v.pre);
      if (c.touch && !c.stick) return { icon: "move", title: "Move to dodge pressure", text: "Once you're set, open Scramble and pick Step up. Then throw.", rows: [{ input: c.move, text: "Opens your moves" }], act };
      return { icon: "move", title: "Move to dodge pressure", text: "Once you're set, take one quick step. Then throw.", rows: [{ input: c.move, text: c.stick ? "Nudge to step" : "Tap a key to step" }], act };
    }
    case "snap": {
      const act = snapAct(o, c, v.pre);
      if (v.special === "run") return { icon: "run", title: "This one's a run", text: "You'll hand the ball off. Just snap it.", act };
      if (v.special === "option") return { icon: "swap", title: "Keep it or hand it off", text: "Right after the snap, keep the ball and run, or wait to hand it off.", rows: [{ input: c.touch ? gesture("tap", "Tap") : keys("Space"), text: "Keep the ball" }], act };
      if (v.special === "rpo") return { icon: "swap", title: "Throw fast, or hand off", text: `On this play, ${c.verb.toLowerCase()} ${c.who} right away to pass. Wait and your teammate runs it.`, act };
      return { icon: "play", title: "Start the play", text: "The snap puts the ball in your hands.", act };
    }
    case "grade": {
      const g = v.grade;
      let act;
      if (o.sitHold || o.sitNext) act = { input: c.touch ? button("Breakdown") : keys("B"), text: "See the details", point: "breakdown" };
      else act = go(o, c, o.over ? "See your day" : "Next Snap", o.over ? "See your results" : "Next play", "next");
      return { icon: "grade", title: g.headline, text: g.line, aside: g.basis, grade: g, act };
    }
    default:
      return null;
  }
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
    if (v.id === "done") return { ...base, tone: "ok", icon: "check", title: "You're ready", text: "Replay the tutorial anytime from the menu." };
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
  return [v.id, v.mode, v.pre, v.cue, v.what, v.special, v.retry, v.first, v.grade && v.grade.id + v.grade.value, o.device, o.source === "keys", o.cam, o.stickMode, o.upright, o.huts, o.count, o.armed, o.reading, o.clock < 8, o.over, o.sitHold, o.sitNext, o.canClimb, o.reads, play.kind, play.setTime < 0.8, l.primary, l.card].join("|");
}
