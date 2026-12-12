// What the quarterback's eyes did to the middle safety, for the card and the
// teach tape. First person only reads the simulation here; the grade is the
// key's and nothing in this file changes a snap.
//
// The rule is the engine's (qb/js/sim/coverage.js, deepMine): against one
// middle deep man who isn't relieved by a seam-flat defender, on a third of
// snaps (his `ai.expand` under MOF_EYES_SHARE) he plays the eyes. As the
// drop or the fake ends he commits once, to a route that isn't deep that
// the quarterback is looking at (`ai.jumped`); eyes on a deep route keep
// him over it. With the mouse those eyes are the player's. The numbers and
// the route list below are copies of the engine's, and
// scripts/qb-fp.test.js fails when the engine's change.

import { FIELD_WIDTH } from "../../js/sim/field.js";
import { CONCEPTS } from "../../js/sim/offense.js";

// share, commit: the engine's MOF_EYES_SHARE and MOF_COMMIT. behind: how far
// from the throw the safety has to be when it arrives to say he was taken
// off it; over: how near to say he stayed on it (yards).
export const EYES = { share: 1 / 3, commit: 0.6, behind: 6, over: 3.5 };
export const DEEP_ROUTES = new Set(["go", "fade", "seam", "bendSeam", "post", "wheel", "corner", "glance"]);
// A route under a middle safety worth naming as the one to look at first.
const UNDER = new Set(["dig", "daggerDig", "deepCross", "basic"]);

export function createEyesWatch() {
  return { mid: null, plays: false, looked: false, eyed: undefined, jumped: null, target: null, sep: null };
}

function middleSafety(s) {
  const deep = s.defense.filter((d) => {
    const z = d.ai && d.ai.assign && d.ai.assign.t === "zone" && s.zones && s.zones[d.ai.assign.zone];
    return z && z.kind === "deep" && !z.quarter && z.x0 > 5 && z.x1 < FIELD_WIDTH - 5;
  });
  return deep.length === 1 ? deep[0] : null;
}

const seamsCarried = (s) => s.defense.some((d) => d.ai && d.ai.assign && d.ai.assign.t === "zone" && s.zones[d.ai.assign.zone] && s.zones[d.ai.assign.zone].seamFlat);

// Each frame of the real snap (never the teach tape's replay).
export function watchEyes(w, s) {
  if (!s || s.phase === "presnap" || s.phase === "dead") return;
  if (!w.looked && s.zones && s.t > 0) {
    w.looked = true;
    w.mid = middleSafety(s);
    w.plays = !!w.mid && w.mid.ai.expand < EYES.share && !seamsCarried(s);
  }
  if (!w.plays) return;
  if (s.phase === "live" && s.ball.state === "held" && w.eyed === undefined && s.t >= Math.max(EYES.commit, s.drop.fake || 0)) w.eyed = (s.qbEyes && s.qbEyes.id) || null;
  if (!w.jumped && w.mid.ai.jumped) w.jumped = { id: w.mid.ai.jumped.id, t: s.t };
  const ti = s.throwInfo;
  if (ti && s.phase === "air" && s.byId[ti.targetId]) {
    const p = s.byId[ti.targetId];
    w.target = ti.targetId;
    w.sep = Math.hypot(w.mid.x - p.x, w.mid.y - p.y);
  }
}

const route = (p) => `the ${(p.route ? p.route.name : p.routeKey).toLowerCase()}`;
const yards = (n) => `${Math.max(1, Math.round(n))} yard${Math.round(n) <= 1 ? "" : "s"}`;

// The route to look at first on this call: the one it is built on holding
// him with, else an in-breaker under him in the progression.
function under(s, w) {
  const c = CONCEPTS[s.concept];
  const hold = c && c.holdEyes && s.byRole && s.byRole[c.holdEyes];
  if (hold && hold.route && hold.id !== w.target) return hold;
  return s.reads.map((r) => s.byId[r.id]).find((p) => p && p.id !== w.target && UNDER.has(p.routeKey)) || null;
}

// After the whistle: { kind, card, tape } when the safety played his eyes
// and the throw went deep, else null. `mouse`: the player moved the eyes
// himself; on the keyboard the engine works them.
export function eyesLine(w, s, mouse) {
  if (!w || !w.plays || !w.target || w.sep === null) return null;
  const to = s.byId[w.target];
  if (!to || !DEEP_ROUTES.has(to.routeKey)) return null;
  if (w.jumped && w.jumped.id !== w.target && s.byId[w.jumped.id] && w.sep >= EYES.behind) {
    const on = route(s.byId[w.jumped.id]);
    const what = `${mouse ? "Your eyes" : "They"} were on ${on} at ${w.jumped.t.toFixed(2)} s, he jumped it, and he was ${yards(w.sep)} from ${route(to)} when the ball got there.`;
    return {
      kind: "off",
      // (The praise is for a look at a route under him that ended in a catch;
      // a glance at a back took him too, and the line says so without it.)
      card: mouse ? `You looked the safety off. ${what}${UNDER.has(s.byId[w.jumped.id].routeKey) && s.result && s.result.kind === "complete" ? " That is the way to throw it." : ""}` : `Your eyes held the safety. ${what}`,
      tape: `${mouse ? "You had looked the safety off" : "Your eyes had held the safety"}: he jumped ${on}.`,
    };
  }
  const made = s.result && s.result.by === w.mid.id && s.result.kind !== "complete";
  if (!w.jumped && (w.sep <= EYES.over || made)) {
    const stared = w.eyed === w.target;
    const first = under(s, w);
    const fix = mouse ? `Put your eyes on ${first ? route(first) : "a route under him"} ${s.drop.fake ? "until the fake ends" : "as you drop"}, then come back to ${route(to)}.` : "Throw away from him.";
    const how = stared ? (mouse ? `You stared ${route(to)} down and the safety stayed over it` : `Your eyes were on ${route(to)} and the safety stayed over it`) : `Nothing took the safety off ${route(to)}`;
    return {
      kind: "over",
      card: `${how}: he was ${yards(w.sep)} from it when the ball got there. ${fix}`,
      tape: `${stared ? (mouse ? "You had stared it down" : "Your eyes had been on it") : "Nothing had moved the safety"}: he was still over ${route(to)}.`,
    };
  }
  return null;
}
