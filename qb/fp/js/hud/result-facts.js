// Small facts the result card and the breakdown read off a finished snap.
import { num, manOf } from "./result-words.js";

// When he pressed throw: the time the grade holds against a read's moment.
// Null on a snap kept without it (menus/finals.js rebuilds one from the grade).
export const pressedAt = (ti) => (ti && !ti.throwaway && num(ti.commandT) ? ti.commandT : null);

// A throw the answer key has no numbers for, which the grade holds at 0.
export const UNSTUDIED = /^The answer key studied no throw to (\S+): the expected play$/;
export const isUnstudied = (g) => !!g && /The answer key studied no throw to \S+: the expected play/.test(g.why || "");

// The teammate who caught a ball meant for another man, or null.
export function otherCatcher(s, r) {
  const ti = s && s.throwInfo;
  if (!ti || ti.throwaway || !ti.targetId || !r || r.kind !== "complete" || !r.catcher || r.catcher === ti.targetId) return null;
  const p = manOf(s, r.catcher);
  return p && p.label && p.side !== "D" ? p : null;
}

// The breakdown's line for that catch, where the table marks the man thrown to.
export function otherCatchNote(s, r) {
  const p = otherCatcher(s, r);
  const to = p && manOf(s, s.throwInfo.targetId);
  return to && to.label ? `${p.label} caught the ball thrown to ${to.label}.` : "";
}

// The chip beside that catcher's name, since the grade is for the throw.
export function otherCatchTag(s, r) {
  const to = otherCatcher(s, r) && manOf(s, s.throwInfo.targetId);
  return to && to.label ? `Thrown to ${to.label}` : "";
}

// Whether a throw to `id` is the shovel's underhand flip (engine.js throwTo).
export function isShovel(s, id) {
  const p = manOf(s, id);
  return !!(p && s.drop && s.drop.shovel && p.routeKey === "shovel");
}
