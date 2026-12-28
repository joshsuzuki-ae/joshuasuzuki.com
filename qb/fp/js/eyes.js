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
// On a call whose key is the post safety the shared card names him and says
// what he did (qb/js/app/key-line.js). This line adds only what the eyes
// had to do with it. There it takes the commit from the card's own record
// (keyCommit), so the two agree by construction; and it is silent in the
// one case the card's line can still say otherwise (below).

import { FIELD_WIDTH } from "../../js/sim/field.js";
import { CONCEPTS } from "../../js/sim/offense.js";
import { ROUTES } from "../../js/sim/routes.js";
import { keyCommit, keyLine } from "../../js/app/key-line.js";
import { answerReads } from "../../js/sim/engine.js";

// share, commit, beat: the engine's MOF_EYES_SHARE, MOF_COMMIT and
// MOF_BEAT. behind: how far from the throw the safety has to be when it
// arrives to say he was taken off it; over: how near to say he stayed on it
// (yards).
export const EYES = { share: 1 / 3, commit: 0.6, beat: 0.4, behind: 6, over: 3.5 };
export const DEEP_ROUTES = new Set(["go", "fade", "seam", "bendSeam", "post", "wheel", "corner", "glance"]);
// The routes he jumps: the ones to look at first.
export const JUMPS = new Set(["dig", "daggerDig", "deepCross"]);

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

// A man out in a route, not kept in to block (by the call, or by his own
// max protect at the line).
const out = (p) => !!p && !!p.route && !p.route.block;

// The route to look at first on this call: the one it is built on holding
// him with, else a route he jumps in the progression. Only a man who is out
// running it: this line never sends his eyes to a blocker.
function under(s, w) {
  const c = CONCEPTS[s.concept];
  const hold = c && c.holdEyes && s.byRole && s.byRole[c.holdEyes];
  if (out(hold) && hold.id !== w.target) return hold;
  return s.reads.map((r) => s.byId[r.id]).find((p) => out(p) && p.id !== w.target && JUMPS.has(p.routeKey)) || null;
}

// The call's holding route when his own protection call kept its man in to
// block: { label, route } (the man, and the route the call gave him), else
// null. Then there was nothing under the safety to put his eyes on, and the
// line says why, in the card's words for a man his max protect kept in.
function keptUnder(s) {
  const c = CONCEPTS[s.concept];
  const hold = c && c.holdEyes && s.byRole && s.byRole[c.holdEyes];
  if (!hold || out(hold) || !(s.maxProtect || (s.keptIn && s.keptIn[hold.id]))) return null;
  const called = ROUTES[c.routes && c.routes[c.holdEyes]];
  return called && !called.block ? { label: hold.label, route: `the ${called.name.toLowerCase()}` } : null;
}

// The safety's commit: { id, t } (the receiver he jumped, and when) or null.
// Where the card's key is this safety it is the card's record of it; on any
// other call, this watch's own.
const keyed = (s, w) => !!s.keyMoves && s.keyMoves.job === "post" && s.keyMoves.id === w.mid.id && s.keyMoves.concept === s.concept;
function commitOf(w, s) {
  if (!keyed(s, w)) return w.jumped;
  const c = keyCommit(s);
  return c ? { id: c.toId, t: c.at } : null;
}

// Without a commit the card's line can still say he left the post (a zone
// that hands it on): then this line doesn't say he never left it.
const cardSaysLeft = (s, w) => keyed(s, w) && /\. He left the /.test(keyLine(s) || "");

// After the whistle: { kind, good, card, tape } when the safety played his
// eyes and the throw went deep, else null. `mouse`: the player moved the eyes
// himself; on the keyboard the engine works them. `grade`: the card's grade
// of the snap (grading.js), read for the praise and callout tint only.
export function eyesLine(w, s, mouse, grade = null) {
  if (!w || !w.plays || !w.target || w.sep === null) return null;
  // After a call of his at the line that left no good answer (the key made
  // under it has none), the card says so, and this line has nothing to send
  // his eyes to: it says nothing.
  if (s.keyUnderCalls && !answerReads(s).length) return null;
  const to = s.byId[w.target];
  if (!to || !DEEP_ROUTES.has(to.routeKey)) return null;
  const jumped = commitOf(w, s);
  if (jumped && jumped.id !== w.target && s.byId[jumped.id] && w.sep >= EYES.behind) {
    const on = route(s.byId[jumped.id]);
    // The praise is for the key's answer, caught and on its beat: the card
    // marks any other throw down (another man, or the answer a hitch late
    // and gone), and this line doesn't praise what the card marks down.
    const marked = !!grade && !(grade.play > 0 && grade.checks && grade.checks.timing === "on");
    const caught = !marked && s.result && s.result.kind === "complete" && answerReads(s).some((r) => r.id === w.target);
    return {
      kind: "off",
      good: !marked,
      card: `${mouse ? "You looked the safety off" : "Your eyes took the safety off"} ${route(to)}: ${mouse ? "your eyes" : "they"} had been on ${on} a beat at ${jumped.t.toFixed(2)} s, and he was ${yards(w.sep)} from ${route(to)} when the ball got there.${mouse && caught ? " That is the way to throw it." : ""}`,
      tape: `${mouse ? "You had looked the safety off" : "Your eyes had taken the safety off"} ${route(to)}.`,
    };
  }
  const made = s.result && s.result.by === w.mid.id && s.result.kind !== "complete";
  if (!jumped && (w.sep <= EYES.over || made)) {
    if (cardSaysLeft(s, w)) return null;
    // Stared down: his eyes were on the throw for most of the time the safety could be moved.
    const stared = (w.onIt[w.target] || 0) >= Math.max(EYES.beat, w.open / 2);
    const first = under(s, w);
    const kept = first ? null : keptUnder(s);
    // Beside a plus play the line only says where the safety was.
    if (grade && grade.play > 0) {
      return {
        kind: "over",
        good: false,
        card: `The safety stayed over ${route(to)}: he was ${yards(w.sep)} from it when the ball got there.`,
        tape: `The safety was still over ${route(to)}.`,
      };
    }
    const fix = !mouse || (!first && !kept)
      ? "Throw away from him."
      : kept
        ? `Your max protect kept ${kept.label} in to block, so ${kept.route} was not there to hold him with: throw away from him.`
        : `Put your eyes on ${route(first)} ${s.drop.fake ? "through the fake" : "as you drop"}, for a beat, then come back to ${route(to)}.`;
    const how = stared ? (mouse ? `You stared ${route(to)} down, so the safety never left it` : `Your eyes were on ${route(to)}, so the safety never left it`) : `Your eyes gave the safety nothing to jump, so he never left ${route(to)}`;
    return {
      kind: "over",
      good: false,
      card: `${how}: he was ${yards(w.sep)} from it when the ball got there. ${fix}`,
      tape: `${stared ? (mouse ? "You had stared it down" : "Your eyes had been on it") : "Your eyes had given him nothing to jump"}: the safety was still over ${route(to)}.`,
    };
  }
  return null;
}
