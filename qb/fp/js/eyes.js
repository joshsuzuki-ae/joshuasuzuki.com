// What the quarterback's eyes did to the middle safety, for the card and the
// teach tape. First person only reads the simulation here; the grade is the
// key's and nothing in this file changes a snap.
//
// The rule is the engine's (qb/js/sim/coverage.js, deepMine and biteOn):
// against one middle deep man who isn't relieved by a seam-flat defender, on
// a third of snaps (his `ai.expand` under MOF_EYES_SHARE) he plays the eyes.
// He jumps a dig, a dagger dig or a deep cross in front of him once the eyes
// have been on it a beat (`ai.jumped`), from the end of the drop or the fake
// to a hitch before the last beat; eyes on anything else leave him over the
// deep middle. With the mouse those eyes are the player's. The numbers and
// the route lists below are copies of the engine's, and
// scripts/qb-fp.test.js fails when the engine's change.
//
// On a call that carries a key the shared card names the post safety and
// says what he did (qb/js/app/key-line.js, from state.keyMoves). This line
// adds only what the eyes had to do with it, and says nothing when the two
// would disagree.

import { FIELD_WIDTH } from "../../js/sim/field.js";
import { CONCEPTS } from "../../js/sim/offense.js";

// share, commit, beat: the engine's MOF_EYES_SHARE, MOF_COMMIT and
// MOF_BEAT. behind: how far from the throw the safety has to be when it
// arrives to say he was taken off it; over: how near to say he stayed on it
// (yards).
export const EYES = { share: 1 / 3, commit: 0.6, beat: 0.4, behind: 6, over: 3.5 };
export const DEEP_ROUTES = new Set(["go", "fade", "seam", "bendSeam", "post", "wheel", "corner", "glance"]);
// The routes he jumps: the ones to look at first.
export const JUMPS = new Set(["dig", "daggerDig", "deepCross"]);
// The shared card's words for the post safety's move (offense.js keyRead).
const LEFT = new Set(["jumps", "bites", "comes down"]);

export function createEyesWatch() {
  return { mid: null, plays: false, looked: false, open: 0, onIt: {}, jumped: null, target: null, sep: null };
}

function middleSafety(s) {
  const deep = s.defense.filter((d) => {
    const z = d.ai && d.ai.assign && d.ai.assign.t === "zone" && s.zones && s.zones[d.ai.assign.zone];
    return z && z.kind === "deep" && !z.quarter && z.x0 > 5 && z.x1 < FIELD_WIDTH - 5;
  });
  return deep.length === 1 ? deep[0] : null;
}

const seamsCarried = (s) => s.defense.some((d) => d.ai && d.ai.assign && d.ai.assign.t === "zone" && s.zones[d.ai.assign.zone] && s.zones[d.ai.assign.zone].seamFlat);

// Each step of the real snap (never the teach tape's replay). `dt`: seconds
// since the last call.
export function watchEyes(w, s, dt = 1 / 60) {
  if (!s || s.phase === "presnap" || s.phase === "dead") return;
  if (!w.looked && s.zones && s.t > 0) {
    w.looked = true;
    w.mid = middleSafety(s);
    w.plays = !!w.mid && w.mid.ai.expand < EYES.share && !seamsCarried(s);
  }
  if (!w.plays) return;
  // While he can still be moved: who the eyes are on, and for how long.
  const from = Math.max(EYES.commit, s.drop.fake || 0);
  const to = s.lastBeat - (s.drop.beat || 0.45);
  if (s.phase === "live" && s.ball.state === "held" && s.t >= from && s.t <= to) {
    w.open += dt;
    const id = s.qbEyes && s.qbEyes.id;
    if (id) w.onIt[id] = (w.onIt[id] || 0) + dt;
  }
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
// him with, else a route he jumps in the progression.
function under(s, w) {
  const c = CONCEPTS[s.concept];
  const hold = c && c.holdEyes && s.byRole && s.byRole[c.holdEyes];
  if (hold && hold.route && hold.id !== w.target) return hold;
  return s.reads.map((r) => s.byId[r.id]).find((p) => p && p.id !== w.target && JUMPS.has(p.routeKey)) || null;
}

// What the shared card says the post safety did, when it speaks of this man:
// "left" (he jumped, bit or came down), "stayed", or null.
function cardSays(s, w) {
  const km = s.keyMoves;
  if (!km || km.job !== "post" || km.id !== w.mid.id || km.concept !== s.concept) return null;
  const last = km.moves && km.moves[km.moves.length - 1];
  const name = km.now || (last && last.move);
  return !name ? null : LEFT.has(name) ? "left" : name === "stays" ? "stayed" : null;
}

// After the whistle: { kind, card, tape } when the safety played his eyes
// and the throw went deep, else null. `mouse`: the player moved the eyes
// himself; on the keyboard the engine works them.
export function eyesLine(w, s, mouse) {
  if (!w || !w.plays || !w.target || w.sep === null) return null;
  const to = s.byId[w.target];
  if (!to || !DEEP_ROUTES.has(to.routeKey)) return null;
  const says = cardSays(s, w);
  if (w.jumped && w.jumped.id !== w.target && s.byId[w.jumped.id] && w.sep >= EYES.behind) {
    if (says === "stayed") return null;
    const on = route(s.byId[w.jumped.id]);
    const caught = s.result && s.result.kind === "complete";
    return {
      kind: "off",
      // (The praise is for a catch.)
      card: `${mouse ? "You looked the safety off" : "Your eyes took the safety off"} ${route(to)}: ${mouse ? "your eyes" : "they"} had been on ${on} a beat at ${w.jumped.t.toFixed(2)} s, and he was ${yards(w.sep)} from ${route(to)} when the ball got there.${mouse && caught ? " That is the way to throw it." : ""}`,
      tape: `${mouse ? "You had looked the safety off" : "Your eyes had taken the safety off"} ${route(to)}.`,
    };
  }
  const made = s.result && s.result.by === w.mid.id && s.result.kind !== "complete";
  if (!w.jumped && (w.sep <= EYES.over || made)) {
    if (says === "left") return null;
    // Stared down: his eyes were on the throw for most of the time the safety could be moved.
    const stared = (w.onIt[w.target] || 0) >= Math.max(EYES.beat, w.open / 2);
    const first = under(s, w);
    const fix = mouse ? `Put your eyes on ${first ? route(first) : "a dig or a deep cross under him"} ${s.drop.fake ? "through the fake" : "as you drop"}, for a beat, then come back to ${route(to)}.` : "Throw away from him.";
    const how = stared ? (mouse ? `You stared ${route(to)} down, so the safety never left it` : `Your eyes were on ${route(to)}, so the safety never left it`) : `Your eyes gave the safety nothing to jump, so he never left ${route(to)}`;
    return {
      kind: "over",
      card: `${how}: he was ${yards(w.sep)} from it when the ball got there. ${fix}`,
      tape: `${stared ? (mouse ? "You had stared it down" : "Your eyes had been on it") : "Your eyes had given him nothing to jump"}: the safety was still over ${route(to)}.`,
    };
  }
  return null;
}
