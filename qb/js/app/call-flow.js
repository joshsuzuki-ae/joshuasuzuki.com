// The play-call flow on the real NFL clock. The 40-second clock starts at the
// spot; the coordinator's call plays over the radio during the first part
// (the radio shuts off at 15); the QB breaks the huddle and reaches the line
// with about 20 left. The call and any recall step never eat into those 20.

export const PLAY_CLOCK = 40;
export const FAST_CLOCK = 25;
export const AT_LINE = 20;
export const RADIO_CUT = 15;

// standard: 40 from the spot. The clock runs during the call but holds at
// `holdAt` if the call or recall runs long; the walk to the line brings it to
// `lineAt` over `jog` real seconds.
// harder: 25 from the spot and nothing held: a long call costs you reads and
// the radio can cut out at 15.
// hurry: no huddle. The offense is already at the line, the call is the short
// version, and the 25-second clock runs from the start.
// drill: straight to the line with 20 (coverage drill, no call).
export const CLOCK_PLANS = {
  standard: { kind: "standard", start: PLAY_CLOCK, huddle: true, holdAt: AT_LINE + 3, lineAt: AT_LINE, jog: 1.6, call: "full" },
  harder: { kind: "harder", start: FAST_CLOCK, huddle: true, holdAt: null, lineAt: null, jog: 1.6, jogClock: 3, call: "full" },
  hurry: { kind: "hurry", start: FAST_CLOCK, huddle: false, holdAt: null, lineAt: null, jog: 0, call: "short" },
  drill: { kind: "drill", start: AT_LINE, huddle: false, holdAt: null, lineAt: null, jog: 0, call: "none" },
};

export function clockPlanFor({ huddle, quiz, harder }) {
  if (quiz) return CLOCK_PLANS.drill;
  if (!huddle) return CLOCK_PLANS.hurry;
  return harder ? CLOCK_PLANS.harder : CLOCK_PLANS.standard;
}

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function numberWords(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : "");
  return String(n);
}

// "11" is "eleven personnel"; "50 Lion" is "fifty Lion"; "Lt" is "left".
export function speakable(text, kind) {
  let t = text.replace(/→/g, "to").replace(/\bRt\b/g, "right").replace(/\bLt\b/g, "left");
  t = t.replace(/\b\d+\b/g, (d) => (d.length === 2 && d[0] !== "0" && Number(d) < 100 && kind !== "concept" ? numberWords(Number(d)) : d.split("").map((c) => ONES[Number(c)]).join("-")));
  if (kind === "personnel") t += " personnel";
  return t.replace(/-/g, " ");
}

function syllables(word) {
  const groups = word.toLowerCase().match(/[aeiouy]+/g);
  return Math.max(1, groups ? groups.length : 1);
}

// Which words of the call go over the radio. The short (hurry-up) call skips
// personnel and motion: the offense is already lined up.
export function callTokens(call, { style = "full", headsetCut = false, wristband = null } = {}) {
  if (style === "none") return [];
  let tokens = call;
  if (wristband) tokens = [{ kind: "wristband", text: `Wristband ${wristband}`, gloss: "Find the number on your wristband." }, ...call.filter((t) => t.kind === "count")];
  if (style === "short") tokens = tokens.filter((t) => t.kind !== "personnel" && t.kind !== "motion");
  if (headsetCut) tokens = tokens.filter((t) => !["protection", "kill", "count", "tag"].includes(t.kind));
  return tokens.map((t) => ({ kind: t.kind, text: t.text, speak: speakable(t.text, t.kind) }));
}

// The call as the coordinator reads it: when each word starts and ends, in
// seconds. A real voice track's length rescales it (see scaleScript).
const RADIO_OPEN = 0.45;
const SYLLABLE = 0.2;
const GAP = 0.28;
export function callScript(tokens) {
  let t = RADIO_OPEN;
  const lines = tokens.map((tk) => {
    const words = tk.speak.split(/\s+/).filter(Boolean);
    const dur = words.reduce((a, w) => a + syllables(w) * SYLLABLE + 0.04, 0);
    const line = { ...tk, start: t, end: t + dur };
    t += dur + GAP;
    return line;
  });
  return { lines, seconds: lines.length ? t - GAP + 0.35 : 0, speech: tokens.map((tk) => tk.speak).join(", ") };
}

export function scaleScript(script, seconds) {
  if (!script.seconds || !(seconds > 0)) return script;
  const k = seconds / script.seconds;
  return { ...script, seconds, lines: script.lines.map((l) => ({ ...l, start: l.start * k, end: l.end * k })) };
}

// The pre-snap stage machine. Stages: call → (recall) → break → line. Drive it
// with advance() every frame; it sets the play clock and returns what
// happened so the game can emit events.
export function createFlow(plan, script, { recall = false } = {}) {
  const hasCall = script.lines.length > 0;
  return {
    plan,
    script,
    recall,
    stage: hasCall ? "call" : plan.huddle ? "break" : "line",
    t: 0,
    replaying: false,
    cut: false,
    breakT: 0,
    breakFrom: null,
  };
}

// How many words of the call have gone out over the radio.
export function wordsSaid(flow) {
  if (flow.stage !== "call") return flow.cut ? flow.cutAt : flow.script.lines.length;
  return flow.script.lines.filter((l) => l.start <= flow.t).length;
}

export function advanceFlow(flow, state, dt) {
  const out = [];
  const p = flow.plan;
  if (flow.stage === "call") {
    flow.t += dt;
    // Replays are free: the clock holds. Otherwise it runs, down to holdAt.
    // A replay at the line is his memory of the call, not the radio: the clock
    // runs and nothing cuts it off.
    state.huddleFrozen = flow.replaying || (!flow.lineReplay && p.holdAt != null && state.playClock <= p.holdAt);
    if (!flow.replaying && !flow.lineReplay && !flow.cut && state.playClock <= RADIO_CUT && flow.t < flow.script.seconds) {
      flow.cut = true;
      flow.cutAt = wordsSaid(flow);
      // Only what made it through can be heard again.
      flow.script = { ...flow.script, lines: flow.script.lines.slice(0, flow.cutAt), seconds: flow.t };
      out.push("radioCut");
      endCall(flow, state, out);
    } else if (flow.t >= flow.script.seconds) endCall(flow, state, out);
  } else if (flow.stage === "recall") {
    state.huddleFrozen = true;
  } else if (flow.stage === "break") {
    if (flow.breakFrom == null) flow.breakFrom = state.playClock;
    flow.breakT += dt;
    const k = p.jog ? Math.min(1, flow.breakT / p.jog) : 1;
    if (p.lineAt != null) {
      state.huddleFrozen = true;
      state.playClock = Math.max(p.lineAt, flow.breakFrom + (Math.min(p.lineAt, flow.breakFrom) - flow.breakFrom) * k);
    } else if (p.jogClock) {
      state.huddleFrozen = true;
      state.playClock = flow.breakFrom - p.jogClock * k;
    }
    if (k >= 1) {
      flow.stage = "line";
      state.huddleFrozen = false;
      out.push("atLine");
    }
  } else state.huddleFrozen = false;
  return out;
}

function endCall(flow, state, out) {
  const wasReplay = flow.replaying;
  flow.replaying = false;
  if (flow.lineReplay) {
    flow.lineReplay = false;
    flow.stage = "line";
    out.push("callEnd");
    return;
  }
  out.push("callEnd");
  if (wasReplay && flow.afterReplay) {
    flow.stage = flow.afterReplay;
    flow.afterReplay = null;
    return;
  }
  if (flow.recall) {
    flow.stage = "recall";
    state.huddleFrozen = true;
  } else toBreak(flow, out);
}

function toBreak(flow, out) {
  if (flow.plan.huddle) {
    flow.stage = "break";
    flow.breakT = 0;
    flow.breakFrom = null;
    out.push("huddleBreak");
  } else {
    flow.stage = "line";
    out.push("atLine");
  }
}

// Space in the huddle: skip the rest of the call.
export function skipCall(flow, state) {
  const out = [];
  if (flow.stage !== "call") return out;
  flow.t = flow.script.seconds;
  out.push("callSkip");
  endCall(flow, state, out);
  return out;
}

export function finishRecall(flow) {
  const out = [];
  if (flow.stage !== "recall") return out;
  flow.recall = false;
  toBreak(flow, out);
  return out;
}

// Hear it again. In the huddle (or while relaying it) the clock holds; at the
// line the clock keeps running: it's your time.
export function replayCall(flow) {
  if (!flow.script.lines.length || flow.stage === "break") return false;
  if (flow.stage === "line") flow.lineReplay = true;
  else {
    flow.replaying = true;
    flow.afterReplay = flow.stage === "recall" ? "recall" : null;
  }
  flow.stage = "call";
  flow.t = 0;
  return true;
}

// 0 in the huddle, rising to 1 as the offense reaches the line.
export function lineProgress(flow) {
  if (!flow.plan.huddle) return 1;
  if (flow.stage === "line" || flow.lineReplay) return 1;
  if (flow.stage === "break") return flow.plan.jog ? Math.min(1, flow.breakT / flow.plan.jog) : 1;
  return 0;
}
