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

// Whether the engine would take a throwaway now. The same limits as its
// throwAway (qb/js/sim/engine.js), so the button is off until it would.
export function throwAwayOpen(s) {
  if (!s || s.phase !== "live" || s.ball.state !== "held" || s.qbDown || s.blind) return false;
  const d = s.drop;
  const minT = Math.max(d.fake || 0, d.rpo && !d.run ? 0.3 : 0, Math.min(0.42, (d.setTime || 0.5) * 0.55));
  return !(s.qb.y > s.los + 0.3) && s.t >= minT;
}

// The grade as first person's card shows it: the throws he has (bullet or
// lob), and the hot receiver by his letter. A copy; the grade is untouched.
const FLAME = "Throw hot to the flame route.";
export function fpGrade(g, s) {
  if (!g) return g;
  const ball = (r) => (r && r.type === "touch" ? { ...r, type: "bullet" } : r);
  let best = g.best;
  if (best) {
    best = ball(best);
    if (best.second && best.second.type === "touch") best = { ...best, second: ball(best.second) };
  }
  const hot = s && s.hotId && s.byId && s.byId[s.hotId];
  const notes = Array.isArray(g.notes) && g.notes.some((n) => typeof n === "string" && n.includes(FLAME))
    ? g.notes.map((n) => (typeof n === "string" ? n.replace(FLAME, hot && hot.label ? `Throw hot to ${hot.label}.` : "Throw hot.") : n))
    : g.notes;
  return best === g.best && notes === g.notes ? g : { ...g, best, notes };
}
