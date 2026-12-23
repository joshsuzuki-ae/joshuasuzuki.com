// Pure planning for the game audio: call timing, crowd levels and crowd
// reactions. No Web Audio here, so it runs (and is tested) in Node.
import { callClipGroups, callParts, callWords } from "./lexicon.js";

// Helmet radio timing, in seconds.
export const RADIO = {
  openLead: 0.2, // squelch opens, then the coach keys in
  wordGap: 0.015, // between words inside one part of the call
  partGap: 0.07, // between parts ("Gun Trips Right," "Sixty Ram,"): a call takes 3-5 s
  partJitter: 0.04, // a coach doesn't read like a metronome
  closeLag: 0.1, // after the last word, before the squelch closes
  closeDur: 0.22,
};

// Delivery intensity: 0 normal (early downs), 1 hot (third and fourth down,
// red zone or goal to go, two-minute, hurry-up, late and close), 2 max (the
// hard count and a snap with the play clock about to run out).
export const TIER = { normal: 0, hot: 1, max: 2 };

export function intensityTier(s = {}) {
  const { down = 1, redZone, goal, twoMinute, hurryUp, lateClose, hardCount, lastSecond, playClock } = s;
  if (hardCount || lastSecond || (playClock != null && playClock <= 3)) return TIER.max;
  if (down >= 3 || redZone || goal || twoMinute || hurryUp || lateClose) return TIER.hot;
  return TIER.normal;
}

// A tier's take of a clip is "<id>@<tier>"; fall back to the next lower tier
// that was rendered (the coach has no tier 2, and tier 0 is the plain id).
export function tierClip(id, tier, has) {
  for (let t = tier; t > 0; t--) if (has(`${id}@${t}`)) return `${id}@${t}`;
  return id;
}

// The QB relaying the call in the huddle: no squelch, a quick, even read.
export const HUDDLE = {
  openLead: 0,
  wordGap: 0.01,
  partGap: 0.05,
  partJitter: 0.03,
  closeLag: 0,
  closeDur: 0,
};

// The QB's take of a coach vocabulary clip: "c.gun-trips-right" -> "r.gun-trips-right".
export const relayId = (coachId) => `r.${coachId.slice(2)}`;

// A call as a timed schedule. `has(id)` and `dur(id)` come from the
// manifest; `rand` makes the jitter repeatable. For the coach the duration
// runs from the squelch opening to it closing: pace the call phase by it.
// opts.tier picks each word's take (see intensityTier), among those
// `hasTake(id)` allows (default: `has`). `clipId` maps the coach vocabulary
// to another speaker's clips (relayId), and `timing` sets the gaps (RADIO or
// HUDDLE).
export function planCall(call, { has, hasTake = has, dur, clipId = (id) => id }, opts = {}, rand = Math.random, timing = RADIO) {
  const { groups, missing } = callClipGroups(call, (w) => has(clipId(w)), opts);
  const segments = [];
  let t = timing.openLead;
  groups.forEach((g, gi) => {
    g.forEach((word, wi) => {
      const id = tierClip(clipId(word), opts.tier || 0, hasTake);
      segments.push({ id, at: round(t), dur: dur(id) });
      t += dur(id);
      const downTogo = word.startsWith("c.down.");
      if (wi < g.length - 1) t += downTogo ? 0 : timing.wordGap;
    });
    if (gi < groups.length - 1) t += timing.partGap + rand() * timing.partJitter;
  });
  const closeAt = round(t + timing.closeLag);
  return { segments, closeAt, duration: round(closeAt + timing.closeDur), missing };
}

// Before the manifest has loaded: a fair guess from the word count.
export function estimateCallDuration(call, opts = {}) {
  const words = callParts(call).reduce((n, p) => n + callWords(p).length, 0) + (opts.down ? 3 : 0);
  return round(RADIO.openLead + words * 0.42 + RADIO.closeLag + RADIO.closeDur);
}

export function estimateRelayDuration(call) {
  const words = callParts(call).reduce((n, p) => n + callWords(p).length, 0);
  return round(words * 0.34);
}

const round = (x) => Math.round(x * 1000) / 1000;
const clamp01 = (x) => Math.max(0, Math.min(1, x));

// Crowd levels for the situation. Most of the building roots for the home
// team: loud when the defense is home and it's a big down, quiet while the
// home offense is at the line.
//   phase: "huddle" (call is coming in), "line", "live", "dead"
//   noise: the difficulty's crowd-noise knob, 0..1 (scales the road crowd)
export function crowdTarget(s = {}) {
  const { down = 1, togo = 10, offenseHome = false, phase = "huddle", redZone = false, lateClose = false, noise = 1 } = s;
  const big = (down >= 3 ? (down === 4 ? 0.5 : 0.35) : down === 2 && togo >= 8 ? 0.08 : 0) + (redZone ? 0.1 : 0) + (lateClose ? 0.12 : 0);
  let roar;
  let chant = 0;
  if (offenseHome) {
    roar = { huddle: 0.12 + big * 0.5, line: 0.02, live: 0.45, dead: 0.15 }[phase] ?? 0.12;
  } else {
    const n = 0.35 + 0.65 * clamp01(noise);
    roar = ({ huddle: 0.25 + big, line: 0.45 + big * 1.2, live: 0.6 + big * 0.5, dead: 0.25 }[phase] ?? 0.25) * n;
    if (phase === "huddle" && down >= 3) chant = clamp01(0.45 + big) * n;
  }
  return {
    murmur: offenseHome && phase === "line" ? 0.35 : 0.6,
    roar: clamp01(roar),
    chant: clamp01(chant),
  };
}

// What the crowd does after a play. `kind`: td, bigPlay, firstDown, complete,
// incomplete, sack, int, fumble, penaltyOffense, penaltyDefense.
// Returns one-shots ({ clip, gain, delay }) and a level the roar bed should
// swell to before it settles back.
export function crowdReaction(kind, s = {}) {
  const home = !!s.offenseHome;
  const big3 = (s.down || 1) >= 3;
  const cheer = (clip, gain = 1, delay = 0) => ({ clip, gain, delay });
  switch (kind) {
    case "td":
      return home ? { shots: [cheer("react.td", 1)], swell: 1 } : { shots: [cheer("react.groan", 0.9), cheer("react.boo", 0.35, 1.6)], swell: 0.1 };
    case "bigPlay":
      return home ? { shots: [cheer("react.big", 0.9)], swell: 0.8 } : { shots: [cheer("react.ooh", 0.7)], swell: 0.15 };
    case "firstDown":
      return home ? { shots: [cheer("react.applause", 0.7)], swell: 0.5 } : { shots: [], swell: 0.2 };
    case "complete":
      return home ? { shots: [cheer("react.applause", 0.4)], swell: 0.35 } : { shots: [], swell: 0.2 };
    case "incomplete":
      return home ? { shots: [cheer("react.ooh", 0.5)], swell: 0.2 } : { shots: [cheer(big3 ? "react.big" : "react.applause", big3 ? 0.8 : 0.5)], swell: big3 ? 0.7 : 0.4 };
    case "sack":
      return home ? { shots: [cheer("react.groan", 0.8)], swell: 0.15 } : { shots: [cheer("react.big", 1)], swell: 0.9 };
    case "int":
    case "fumble":
      return home ? { shots: [cheer("react.groan", 1), cheer("react.boo", 0.6, 1.2)], swell: 0.2 } : { shots: [cheer("react.td", 0.9)], swell: 1 };
    case "penaltyOffense":
      return home ? { shots: [cheer("react.boo", 0.5)], swell: 0.2 } : { shots: [cheer("react.applause", 0.7)], swell: 0.5 };
    case "penaltyDefense":
      return home ? { shots: [cheer("react.applause", 0.6)], swell: 0.4 } : { shots: [cheer("react.boo", 0.7)], swell: 0.3 };
    default:
      return { shots: [], swell: 0 };
  }
}
