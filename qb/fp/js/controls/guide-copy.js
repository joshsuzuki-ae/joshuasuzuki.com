// The guide's words, for the device and camera in use. Plain language, a
// few words at a time. An input is { keys } (keycaps; "left" and "right" are
// drawn arrows), { gesture, label } or { button } (a button on screen).

const keys = (...k) => ({ keys: k });
const gesture = (g, label) => ({ gesture: g, label });
const button = (b) => ({ button: b });
const cap = (t) => t[0].toUpperCase() + t.slice(1);

const LABEL = { call: "The call", look: "Looking", snap: "The snap", throw: "Throwing", grade: "Your grade", lob: "Two throws", move: "Moving" };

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
  return { input: keys("Space"), text, point };
}

function snapAct(o, c, pre) {
  if (pre === "walk") return { input: null, text: "Heading to the line…" };
  if (pre === "huddle") return go(o, c, "To the line", "Go to the line");
  if (o.reading) return { input: null, text: "Getting the play ready…" };
  if (o.armed) return { input: null, text: "Snapping once everyone is set" };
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
  moved: "Good. Now throw",
  move: "Moved and thrown",
  run: "You're on the run",
  grade: "Got it",
};

function liveCopy(v, o, c) {
  // The words carry the verb, so the gesture is only a picture beside them.
  const throwCue = (text, bare = "Throw") => (c.kb ? { tone: "go", input: c.press, title: bare } : { tone: "go", icon: c.press.gesture, title: text });
  const target = "a receiver";
  switch (v.cue) {
    case "wait":
      return v.id === "move" ? { tone: "wait", icon: "clock", title: "Get set…" } : { tone: "wait", icon: "eye", title: "Watch your receivers" };
    case "throw":
      // The guide knows the drop's rhythm and nothing of who is open, so the
      // moment is left to the player.
      return v.id === "move" ? throwCue(`Now ${c.verb.toLowerCase()} ${target}`, "Now throw") : throwCue(`${c.verb} an open receiver`, "Throw when open");
    case "now":
      return throwCue("Throw now", "Throw now");
    case "quick":
      return throwCue(`${c.verb} fast, or hand off`, "Fast, or hand off");
    case "either":
      return { tone: "go", pair: [{ input: c.press, text: "Bullet" }, { input: c.hold, text: "Lob" }] };
    case "release":
      return { tone: "go", icon: "arc", title: "Let go to lob" };
    case "move":
      if (c.touch && !c.stick) return { tone: "go", icon: "tap", title: "Tap Scramble", point: "scramble" };
      if (c.stick) return { tone: "go", icon: "stick", title: "Drag the stick", point: "stick" };
      return { tone: "go", input: c.move, title: "One quick step" };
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
        act: go(o, c, "To the line", "Go to the line"),
      };
    case "look": {
      const aside = o.upright ? "Turn your phone sideways to see the whole field." : null;
      const input = c.touch ? gesture("drag", "Drag") : c.kb ? keys("left", "right") : gesture("mouse", "Mouse");
      return { icon: "eye", title: "Look around", text: "Find your receivers and the defense.", aside, act: { input, text: "Left or right" }, alt: !c.touch && !c.kb ? keys("left", "right") : null };
    }
    case "throw": {
      const act = snapAct(o, c, v.pre);
      if (o.play && o.play.kind === "rpo") {
        return { icon: "swap", title: "Throw fast, or hand off", rows: [{ input: c.press, text: `${cap(c.who)} right away to pass. Wait and your teammate runs.` }], act };
      }
      const quick = o.play && o.play.setTime < 0.8;
      return {
        icon: "target",
        title: v.retry ? "Try a pass this time" : "Pick an open receiver",
        text: quick ? "This is a quick play. Throw as soon as one is open." : "Get set, then throw when a receiver comes open.",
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
      const text = c.touch && !c.stick ? "Pick Step up, then throw" : c.stick ? "Drag it briefly, then throw" : "One quick step, then throw";
      return { icon: "move", title: "Move to dodge pressure", rows: [{ input: c.move, text }], act };
    }
    case "snap": {
      const act = snapAct(o, c, v.pre);
      if (v.special === "run") return { icon: "run", title: "This one's a run", text: "You'll hand the ball off. Just snap it.", act };
      if (v.special === "option") return { icon: "swap", title: "Keep it or hand it off", rows: [{ input: c.touch ? button("Keep") : keys("Space"), text: "Right after the snap to run. Wait to hand off." }], act };
      if (v.special === "rpo") return { icon: "swap", title: "Throw fast, or hand off", rows: [{ input: c.press, text: `${cap(c.who)} right away to pass. Wait and your teammate runs.` }], act };
      return { icon: "play", title: "Start the play", text: "The snap puts the ball in your hands.", act };
    }
    case "grade": {
      const g = v.grade;
      let act;
      if (o.sitHold || o.sitNext) act = c.touch ? { lead: "Tap", input: button("Breakdown"), text: "", point: "breakdown" } : { input: keys("B"), text: "See the details", point: "breakdown" };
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
