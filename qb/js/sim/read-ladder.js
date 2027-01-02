// The ladder a keyed read is graded on, and the one test of whether a release
// keeps the read's worth. A leaf module (it imports only geom.js and
// field.js), so the grade (grading.js) and the rule that keeps the right read
// from being picked (engine.js rightReadOnTime) read one definition: where
// the card gives the answer its worth, the dice don't take it away.
import { clamp } from "./geom.js";
import { GOAL_OPP } from "./field.js";
import { keyAnswers, caughtEnough } from "./key-answer.js";

// The rungs a throw's worth is read from, fitted so that a perfect Daily
// comes to about 84 and each rung comes up about as often as it always has.
export const LADDER = {
  deep: 17, // air yards that make a throw a big-time throw
  veryDeep: 24, // and a bigger one
  openDeep: 0.6, // a deep ball needs this much room to count: closer, it's thrown into the defender
  sticks: 5, // air yards a throw past the sticks needs for half a point
  // A window this narrow (yards from the nearest defender to where the ball
  // was put, but not closer than openDeep), or a throw made under pressure
  // (unkeyed throws only), earns half a point more when it's thrown on time
  // and accurately at least narrowAir downfield.
  narrow: 1.4,
  narrowAir: 8,
};

// The rung `air` yards in the air into `room` yards of window stands on:
// its value, and whether the window was narrow.
export function rungOf(air, room, past) {
  const open = room >= LADDER.openDeep;
  const value = air >= LADDER.veryDeep && open ? 1.5 : air >= LADDER.deep && open ? 1 : past && air >= LADDER.sticks ? 0.5 : 0;
  const narrow = air >= LADDER.narrowAir && room <= LADDER.narrow && open;
  return { value, narrow };
}

// What a keyed read is worth thrown at its moment, from the key's own throw:
// how far it goes in the air and how narrow the window was where it came down.
export function readWorth(state, rd) {
  const air = Math.max(0, rd.air ?? 0);
  const room = rd.window ?? 9;
  const goal = state.los + air >= GOAL_OPP;
  const y = Math.round(air);
  const rung = rungOf(air, room, air >= state.togo || goal);
  let value = rung.value;
  let why = value >= 1 ? `A dime: ${y} yards in the air.` : value > 0 ? `Through the sticks in the air: ${y} yards.` : air >= LADDER.sticks ? `${y} yards in the air, short of the sticks: the expected play.` : "Underneath: the expected play.";
  if (rung.narrow) {
    value += 0.5;
    why = `${why.replace(/[:,] (short of the sticks: )?the expected play\.$/, ".")} Into a ${room.toFixed(1)}-yard window.`;
  }
  return { value: Math.min(2, value), why };
}

// A keyed read's worth is earned in its window (LEAD before the key's moment
// to the end of the rhythm window after it), or at its other beat when that
// beat is sound. At a beat the key studied the grade is what the key knows
// about that beat, for the answer and a sound read alike. Where a press
// falls, earliest to latest:
//   "early"           more than LEAD before the read's earliest studied
//                     beat: graded as the throw it was (earlyThrow), never
//                     better than 0 nor than that beat's own grade
//   "earlyBeat"       at an earlier beat the key found unsound (beatMinus)
//   "earlyBeatSound"  at an earlier beat that was sound: the read's worth
//   "step"            between an unsound earlier beat and the point where the
//                     throw is sound (soundLead), or in the lead while the
//                     throw is still rushed (`rd.rushed`, key-lead.js): 0,
//                     no praise and no blame
//   "anticipation"    the lead of the window, sound: the read's worth
//   "on"              on the beat
//   "lateBeat"        at a later beat the key found unsound (beatMinus)
//   "lateBeatSound"   at a later beat that was sound: the read's worth
//   "lateGone"        past the window, up to the moment the key studied
//                     there for the grade only (`gone`, laterMoment) when
//                     that moment is unsound: the throw has gone (beatMinus)
//   "late"            past the window (lateBy past its end): the read's
//                     worth for LATE, then late (throwGrade). The later
//                     moment, when it is sound, changes nothing here
// `timing` is the plain word for it (on, early, late). `need` is the value a
// beat has to reach to be sound: BEAT_SHARE of the answer's.
export const LEAD = 0.4;
export const ANTICIPATION = 0.12;
// On an RPO or a shovel every press up to the key's moment waits for the
// ride and leaves as the same throw, so none of them is early.
export function heldForRide(state, rd, t) {
  const d = state.drop;
  return !!d && !d.run && !!(d.ride || (d.shovel && state.rpoRun)) && t < rd.idealT && rd.idealT < d.mesh;
}
export function beatVerdict(state, rd, t, need, gone = null) {
  const w = state.knobs.rhythmWidth;
  if (heldForRide(state, rd, t)) return { verdict: "on", timing: "on" };
  const d = t - rd.idealT;
  const o = rd.other || null;
  const sound = !!o && soundBeat(rd, need);
  if (d > w) {
    if (o && o.t > rd.idealT && t - o.t <= w) return { verdict: sound ? "lateBeatSound" : "lateBeat", timing: sound ? "on" : "late", lateBy: 0 };
    if (gone && !soundAt(gone, need) && t - gone.t <= w) return { verdict: "lateGone", timing: "late", lateBy: 0 };
    return { verdict: "late", timing: "late", lateBy: d - w };
  }
  if (d >= -LEAD) {
    if (o && o.t < rd.idealT && !sound && d < soundLead(rd, w, need)) return { verdict: "step", timing: "early" };
    if (rd.rushed && !(o && o.t < rd.idealT) && d < -rd.rushed.lead) return { verdict: "step", timing: "early", rushed: rd.rushed.why };
    return { verdict: d < -ANTICIPATION ? "anticipation" : "on", timing: "on" };
  }
  if (o && o.t < rd.idealT && t - o.t >= -LEAD) return sound ? { verdict: "earlyBeatSound", timing: "on" } : { verdict: "earlyBeat", timing: "early" };
  return { verdict: "early", timing: "early" };
}

// Another read is sound when it is worth SOUND_SHARE of the answer's value
// and is picked under SOUND_INT (oracle.js grades). SOUND_SHARE is fitted to
// leave a clear Daily key about 0.3 sound reads beside its answer.
export const SOUND_SHARE = 0.72;
// A read's other beat, or its later moment, is sound when a throw there is
// worth BEAT_SHARE of the answer's value and is picked under SOUND_INT. It
// has a share of its own: how much of a throw the defense takes back in a
// hitch doesn't move with how close the other reads come. Unsound, it is
// -0.5, and a danger play when the key's throws there are picked DANGER_INT
// or more.
export const BEAT_SHARE = 0.62;
export const SOUND_INT = 0.3;
// The trap: a read that looks open and is picked this often.
export const TRAP_INT = 0.4;
export const TRAP_OPEN = 0.55;
export const isTrap = (rd) => rd.int >= TRAP_INT && rd.openAtIdeal > TRAP_OPEN;
export const soundAt = (o, need) => o.value >= need && o.int < SOUND_INT;
export const soundBeat = (rd, need) => soundAt(rd.other, need);
// A read with no later beat of its own keeps its worth for LATE past its
// window, and nothing in the key says whether the throw is still there. So
// the key studies one more moment, a hitch after the read's, for the grade
// only (`rd.later`: never an answer, never a beat to be praised on). Unsound
// there, the throw has gone and takes that moment's minus from the window's
// end; sound, nothing changes. Which reads it counts for is
// knobs.laterStudy: "plus" (the default: a read worth a plus; a read worth 0
// keeps its 0 a hair late), "all" or "none".
export function laterMoment(state, rd, answer, view = null) {
  const which = state.knobs.laterStudy ?? "plus";
  const o = rd.later;
  if (!o || which === "none" || !(view ? view.credited(rd) : creditedRead(rd)) || (rd.other && rd.other.t > rd.idealT)) return null;
  if (which === "plus" && Math.min(readWorth(state, rd).value, readWorth(state, answer).value) <= 0) return null;
  return o;
}

// Between an unsound earlier beat and the read's moment the key has studied
// nothing, so the throw's value and pick chance are taken on a straight line
// between the two. It is sound from where that line reaches `need` with a
// pick chance under SOUND_INT: returned as seconds before the read's moment
// (negative). Never later than the start of the read's own rhythm window,
// and never less than STEP_MIN after the lead begins, so there is always a
// step between the minus and the plus.
const STEP_MIN = 0.05;
function soundLead(rd, w, need) {
  const o = rd.other;
  const gap = rd.idealT - o.t;
  const byValue = o.value >= need ? 0 : rd.value > o.value ? (need - o.value) / (rd.value - o.value) : 1;
  const byPicks = o.int < SOUND_INT ? 0 : o.int > rd.int && rd.int < SOUND_INT ? (o.int - SOUND_INT) / (o.int - rd.int) : 1;
  const f = clamp(Math.max(byValue, byPicks), 0, 1);
  return Math.min(-w, Math.max(-gap * (1 - f), -LEAD + STEP_MIN));
}

// When a read's window starts: where a throw to him first earns his worth.
export function windowStart(rd, w, need) {
  const o = rd.other;
  if (!o || o.t > rd.idealT) return rd.idealT - (rd.rushed ? rd.rushed.lead : LEAD);
  return soundBeat(rd, need) ? o.t - LEAD : rd.idealT + soundLead(rd, w, need);
}

// Reads whose plus comes from the key's study at their moment: the answer
// and a sound read.
export const creditedRead = (rd) => rd.grade === "B" || rd.grade === "A";

// Released this long past the window's end, the throw is late enough to
// grade down. Inside it, a hair late is still the expected play.
export const LATE = 0.3;

// Whether a release earns the read its worth on the card: on the beat or in
// its lead, at another beat the key found sound, or up to LATE past the
// window (a hair late) unless the key studied a later moment and found the
// throw gone. Not before he was on time, on the step, at an unsound beat, or
// later than that. `v`: a beatVerdict.
const KEEPS = new Set(["anticipation", "on", "earlyBeatSound", "lateBeatSound"]);
export const keepsWorthAt = (v) => KEEPS.has(v.verdict) || (v.verdict === "late" && v.lateBy <= LATE);
// A key as the grade reads it. `answers`: its answers (key-answer.js
// keyAnswers: one, two where the answer has a twin, or two on a key made at
// the line that another read beats, and there not always its first read). `lead`: the read the card leads
// with, the first answer, or on a key with none its first read. `tag`: a
// read's letter against that lead (B an answer, A sound, C worth less, T the
// trap): the key's own, but where the lead isn't the key's first read the
// others are measured against the lead. `top`: the answer worth most on the
// card, which no other read out-grades.
export function keyView(state, an) {
  const answers = an ? keyAnswers(an, { atTheLine: !!state.keyUnderCalls }) : [];
  const lead = answers[0] || (an && an.reads.length ? an.reads[0] : null);
  const isAnswer = (rd) => !!rd && (answers.length ? answers.includes(rd) : rd === lead);
  const moved = !!lead && lead !== an.reads[0];
  const tag = (rd) => {
    if (answers.includes(rd)) return "B";
    // (The key's own letter, also for the first read of a key with no answer: it may be a C.)
    if (!moved) return rd.id === an.twin && rd.grade === "B" ? "A" : rd.grade;
    if (rd.grade === "T" || isTrap(rd)) return "T";
    return rd.value >= SOUND_SHARE * lead.value && rd.int < SOUND_INT && caughtEnough(rd) ? "A" : "C";
  };
  const top = answers.reduce((m, rd) => (!m || readWorth(state, rd).value > readWorth(state, m).value ? rd : m), null) || lead;
  // The answer whose moment comes last: a hold is timed from it.
  const last = answers.reduce((m, rd) => (!m || rd.idealT > m.idealT ? rd : m), null) || lead;
  return { answers, lead, isAnswer, tag, top, last, credited: (rd) => tag(rd) === "B" || tag(rd) === "A" };
}
// Where a press on read `rd` of the key `an` falls (beatVerdict), with what a
// beat must reach to be sound (a share of the lead answer's value) and the
// later moment that counts for him (an answer's on its own worth).
export function verdictOf(state, an, rd, t, view = keyView(state, an)) {
  return beatVerdict(state, rd, t, BEAT_SHARE * view.lead.value, laterMoment(state, rd, view.isAnswer(rd) ? rd : view.lead, view));
}
// The same for a throw to read `rd` of the key `an`, pressed at `t` (seconds
// from the snap): the test the grade and the no-pick rule share.
export function keepsWorth(state, an, rd, t) {
  if (!an || !rd || !an.reads.length) return false;
  return keepsWorthAt(verdictOf(state, an, rd, t));
}
// The same under free scrambling. Inside the pocket his feet change nothing:
// the right read on time keeps its worth and is never picked. Off schedule
// (`off`, free-scramble-throw.js offSchedule) the key's study from the pocket
// no longer holds, so the throw keeps neither.
export function keepsWorthFree(state, an, rd, t, off) {
  return !off && keepsWorth(state, an, rd, t);
}

// A low-risk checkdown: a short throw to a back that the key's own throws
// found safe. Its moment often comes well before the answer's, so a
// quarterback who works through his reads reaches it late. Late, it costs
// half a point at most until the progression is well over (grading.js
// throwGrade), or until a defender gets to him (check-track.js). Read by the
// grade alone: keepsWorth and the keys don't use it.
export const SAFE_CHECK = {
  routes: new Set(["checkdown", "swing", "flat", "angle", "shallow", "arrow"]),
  air: 8, // air yards under which it is a short throw
  int: SOUND_INT, // the key's throws at his moment and after it are picked less than this
  comp: 0.5, // and caught at least this often
};
const picks = (o) => (o.int || 0) + (o.saved || 0);
export function safeCheckdown(state, rd) {
  if (state.physics !== 2 || !rd) return false;
  const p = state.byId && state.byId[rd.id];
  if (!p || (p.pos !== "RB" && p.pos !== "FB")) return false;
  const route = (p.route && p.route.key) || p.routeKey;
  if (!SAFE_CHECK.routes.has(route) || (rd.route && rd.route !== route)) return false;
  if (!((rd.air ?? 0) < SAFE_CHECK.air)) return false;
  const safe = (o) => picks(o) < SAFE_CHECK.int && o.comp >= SAFE_CHECK.comp;
  const after = rd.other && rd.other.t > rd.idealT ? rd.other : rd.later;
  return safe(rd) && (!after || safe(after));
}
// A throw this far past the end of its window is a danger play.
export const LATE_DANGER = 0.8;
// How late a press at `t` is for the danger charge: seconds past the end of
// the window it is timed from. For a safe checkdown that window is never
// earlier than the end of the progression, the later of the last answer's
// moment and the drop's last beat. Fixed by the key and the drop, so it only
// grows with `t`.
export function dangerLateBy(state, rd, t, view) {
  const from = safeCheckdown(state, rd) ? Math.max(rd.idealT, view.last ? view.last.idealT : 0, Number.isFinite(state.lastBeat) ? state.lastBeat : 0) : rd.idealT;
  return t - from - state.knobs.rhythmWidth;
}
