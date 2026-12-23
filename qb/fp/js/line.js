// At the line in first person: who the player can point out as the Mike and
// how he gets to him with a key or with his eyes. The football (who the line
// blocks once he's pointed) is the engine's protectionCalls option.
import { mikeCandidates } from "../../js/sim/engine.js";
import { aimedAt } from "./view.js";

// The next man to point at with the key: left to right from the current
// Mike, around again at the end.
export function nextMike(s, step = 1) {
  const c = mikeCandidates(s);
  if (!c.length) return null;
  const i = c.findIndex((d) => d.id === s.mikeId);
  return c[(i + step + c.length) % c.length];
}

// With the mouse: the candidate he's looking at, if he's looking at one.
export function aimedMike(s, yaw, x, y, pitch = null, eyeZ = 1.85) {
  return aimedAt(mikeCandidates(s), yaw, x, y, 0.07, pitch, eyeZ);
}

// The calls in force, for the HUD: "Mike 54 · Lion ◀".
export function protectionCalls(s) {
  const d = s.byId[s.mikeId];
  const mine = !!s.centerCalls && (s.mikeId !== s.centerCalls.mikeId || s.slide !== s.centerCalls.slide);
  return { mike: d ? String(d.num || d.label) : "", slide: s.slide, word: s.slide < 0 ? "Lion" : "Ram", by: mine ? "you" : "center" };
}

// After the play: what the calls did, from the engine's review of the snap.
export function protectionLine(s) {
  const rv = s.protectionReview;
  if (!rv) return "";
  const name = (id) => `No. ${s.byId[id].num}`;
  const sack = s.result && s.result.kind === "sack";
  const twist = !!(s.stunt && !s.stunt.passed);
  const free = rv.free.length
    ? `${rv.free.map(name).join(" and ")} came free`
    : sack && twist
      ? "an inside twist got home"
      : sack
        ? rv.blitzers.length
          ? `all ${rv.rushers} rushers were accounted for, but the rush still got home`
          : "a four-man rush broke through"
        : rv.blitzers.length
          ? `all ${rv.rushers} rushers were picked up`
          : "a four-man rush, blocked";
  return `Mike ${name(rv.mikeId)}, slide ${rv.slide < 0 ? "Lion" : "Ram"} (${rv.changed ? "your call" : "the center's"}): ${free}.`;
}
