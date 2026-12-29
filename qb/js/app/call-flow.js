// The play-call flow on the real NFL clock. The 40-second clock starts at the
// spot; the coordinator radios the call to the QB during the first part (the
// radio shuts off at 15); the QB relays it to the huddle in his own voice,
// gives the count, breaks it, and reaches the line with about 20 left. The
// call, the relay and any recall step never eat into those 20.

export const PLAY_CLOCK = 40;
export const AT_LINE = 20;
export const RADIO_CUT = 15;

// 40 from the spot. The clock runs during the call but holds at `holdAt` if
// the call or recall runs long; the walk to the line brings it to `lineAt`
// over `jog` real seconds.
export const CLOCK_PLANS = {
  standard: { kind: "standard", start: PLAY_CLOCK, huddle: true, holdAt: AT_LINE + 3, lineAt: AT_LINE, jog: 1.6 },
};

export function clockPlanFor() {
  return CLOCK_PLANS.standard;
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
  let t = text.replace(/^(?:Kill|Audible) → /, "").replace(/→/g, "to").replace(/\bRt\b/g, "right").replace(/\bLt\b/g, "left");
  t = t.replace(/\b\d+\b/g, (d) => (d.length === 2 && d[0] !== "0" && Number(d) < 100 && kind !== "concept" ? numberWords(Number(d)) : d.split("").map((c) => ONES[Number(c)]).join("-")));
  if (kind === "personnel") t += " personnel";
  return t.replace(/-/g, " ");
}

function syllables(word) {
  const groups = word.toLowerCase().match(/[aeiouy]+/g);
  return Math.max(1, groups ? groups.length : 1);
}

// Which words of the call go over the radio.
export function callTokens(call, { headsetCut = false, wristband = null } = {}) {
  let tokens = call;
  if (wristband) tokens = [{ kind: "wristband", text: `Wristband ${wristband}`, gloss: "Find the number on your wristband." }, ...call.filter((t) => t.kind === "count")];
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

// The QB's relay in the huddle: what he heard (or, off a wristband, the whole
// play), then the count and "Ready, break!". Personnel isn't repeated: the
// right eleven are already in. He says it quicker than the radio read.
const RELAY_OPEN = 0.05;
const RELAY_SYLLABLE = 0.15;
const RELAY_GAP = 0.16;
const COUNT_TEXT = { silent: "Silent count", 1: "On one", 2: "On two, on two" };
export function relayTokens(lines, count) {
  const words = lines.filter((l) => !["personnel", "wristband", "count"].includes(l.kind)).map((l) => ({ kind: l.kind, text: l.text, speak: l.speak || speakable(l.text, l.kind) }));
  const countText = COUNT_TEXT[count] || COUNT_TEXT[1];
  return [...words, { kind: "count", text: countText, speak: countText.replace(/,/g, "") }, { kind: "break", text: "Ready, break!", speak: "Ready break" }];
}

// Timed like callScript. `speech` and `words` are the call itself (what the
// relay voice reads); the count and the break start at `tailAt`.
export function relayScript(tokens) {
  let t = RELAY_OPEN;
  let tailAt = null;
  const lines = tokens.map((tk) => {
    if (tailAt == null && (tk.kind === "count" || tk.kind === "break")) tailAt = t;
    const words = tk.speak.split(/\s+/).filter(Boolean);
    const dur = words.reduce((a, w) => a + syllables(w) * RELAY_SYLLABLE + 0.03, 0);
    const line = { ...tk, start: t, end: t + dur };
    t += dur + RELAY_GAP;
    return line;
  });
  const words = lines.filter((l) => l.kind !== "count" && l.kind !== "break");
  return { lines, seconds: t - RELAY_GAP + 0.2, tailAt: tailAt ?? t, words: words.length, speech: words.map((l) => l.speak).join(", ") };
}

// The relay voice's length for the call words; the count and break follow.
export function scaleRelay(script, seconds) {
  if (!(seconds > 0) || !script.words) return script;
  const wordsEnd = script.tailAt - RELAY_GAP;
  const k = seconds / (wordsEnd - RELAY_OPEN);
  const shift = RELAY_OPEN + seconds - wordsEnd;
  const at = (x) => (x <= wordsEnd ? RELAY_OPEN + (x - RELAY_OPEN) * k : x + shift);
  return { ...script, tailAt: script.tailAt + shift, seconds: script.seconds + shift, lines: script.lines.map((l) => ({ ...l, start: at(l.start), end: at(l.end) })) };
}

export function scaleScript(script, seconds) {
  if (!script.seconds || !(seconds > 0)) return script;
  const k = seconds / script.seconds;
  return { ...script, seconds, lines: script.lines.map((l) => ({ ...l, start: l.start * k, end: l.end * k })) };
}

// The pre-snap stage machine. Stages: call → (recall) → relay → break → line.
// Drive it with advanceFlow() every frame; it sets the play clock and returns
// what happened so the game can emit events.
//   count: the snap count the QB gives ("silent", 1 or 2)
//   relayCall: what he relays when it isn't what he heard (a wristband call)
export function createFlow(plan, script, { recall = false, count = 1, relayCall = null } = {}) {
  const hasCall = script.lines.length > 0;
  return {
    plan,
    script,
    recall,
    count,
    relayCall,
    relay: null,
    relayT: 0,
    broke: false,
    stage: hasCall ? "call" : plan.huddle ? "break" : "line",
    t: 0,
    replaying: false,
    cut: false,
    breakT: 0,
    breakFrom: null,
  };
}

// How far into the relay the QB is, in lines.
export function relaySaid(flow) {
  if (!flow.relay) return 0;
  if (flow.stage !== "relay") return flow.relay.lines.length;
  return flow.relay.lines.filter((l) => l.start <= flow.relayT).length;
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
    if (!flow.replaying && !flow.lineReplay && !flow.cut && !p.noCut && state.playClock <= RADIO_CUT && flow.t < flow.script.seconds) {
      flow.cut = true;
      flow.cutAt = wordsSaid(flow);
      // Only what made it through can be heard again.
      flow.script = { ...flow.script, lines: flow.script.lines.slice(0, flow.cutAt), seconds: flow.t };
      out.push("radioCut");
      endCall(flow, state, out);
    } else if (flow.t >= flow.script.seconds) endCall(flow, state, out);
  } else if (flow.stage === "recall") {
    state.huddleFrozen = true;
  } else if (flow.stage === "relay") {
    flow.relayT += dt;
    state.huddleFrozen = p.holdAt != null && state.playClock <= p.holdAt;
    if (!flow.broke && flow.relayT >= flow.relay.tailAt) {
      flow.broke = true;
      out.push("huddleBreak");
    }
    if (flow.relayT >= flow.relay.seconds) {
      out.push("relayEnd");
      toBreak(flow, out);
    }
  } else if (flow.stage === "break") {
    if (flow.breakFrom == null) flow.breakFrom = state.playClock;
    flow.breakT += dt;
    const k = p.jog ? Math.min(1, flow.breakT / p.jog) : 1;
    if (p.lineAt != null) {
      state.huddleFrozen = true;
      state.playClock = Math.max(p.lineAt, flow.breakFrom + (Math.min(p.lineAt, flow.breakFrom) - flow.breakFrom) * k);
    }
    if (k >= 1) {
      flow.stage = "line";
      state.huddleFrozen = false;
      out.push("atLine");
    }
  } else state.huddleFrozen = false;
  return out;
}

function endCall(flow, state, out, skip = false) {
  const wasReplay = flow.replaying;
  flow.replaying = false;
  if (flow.lineReplay) {
    flow.lineReplay = false;
    flow.stage = "line";
    out.push("callEnd");
    return;
  }
  out.push("callEnd");
  const after = wasReplay ? flow.afterReplay : null;
  flow.afterReplay = null;
  if (after === "recall" || (!after && flow.recall)) {
    flow.stage = "recall";
    state.huddleFrozen = true;
  } else if (skip) toBreak(flow, out);
  else toRelay(flow, out);
}

function toRelay(flow, out) {
  if (!flow.plan.huddle) {
    flow.stage = "line";
    out.push("atLine");
    return;
  }
  flow.stage = "relay";
  flow.relayT = 0;
  flow.broke = false;
  flow.relay = relayScript(relayTokens(flow.relayCall || flow.script.lines, flow.count));
  out.push("relayStart");
}

function toBreak(flow, out) {
  if (flow.plan.huddle) {
    flow.stage = "break";
    flow.breakT = 0;
    flow.breakFrom = null;
    if (!flow.broke) {
      flow.broke = true;
      out.push("huddleBreak");
    }
  } else {
    flow.stage = "line";
    out.push("atLine");
  }
}

// Space in the huddle: skip the rest of the call and the relay, straight to
// the break (a pending recall or wristband step still comes first).
export function skipCall(flow, state) {
  const out = [];
  if (flow.stage === "call") {
    flow.t = flow.script.seconds;
    out.push("callSkip");
    endCall(flow, state, out, true);
  } else if (flow.stage === "relay") {
    out.push("relaySkip");
    toBreak(flow, out);
  }
  return out;
}

export function finishRecall(flow) {
  const out = [];
  if (flow.stage !== "recall") return out;
  flow.recall = false;
  toRelay(flow, out);
  return out;
}

// Hear it again. In the huddle (or while relaying it) the clock holds; at the
// line the clock keeps running: it's your time. A replay during the relay
// starts the relay over when it ends.
export function replayCall(flow) {
  if (!flow.script.lines.length || flow.stage === "break") return false;
  if (flow.stage === "line" || !flow.plan.huddle) flow.lineReplay = true;
  else {
    flow.replaying = true;
    flow.afterReplay = flow.stage === "recall" ? "recall" : flow.stage === "relay" ? "relay" : flow.afterReplay;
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
