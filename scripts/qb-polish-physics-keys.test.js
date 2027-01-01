// Answer keys and grades on the measured clock (qb/js/sim/key-clock.js): a
// press comes a windup before the release, and a sack is decided at contact.
import test from "node:test";
import assert from "node:assert/strict";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { command, step, autoThrowType, earliestRelease, windowAround, leadPoint, leadArm, answerReads, noPickFor } from "../qb/js/sim/engine.js";
import { analyzeSnap, freshSnap, twinOf, TWIN } from "../qb/js/sim/oracle.js";
import { keyAnswers } from "../qb/js/sim/key-answer.js";
import { gradeSnap } from "../qb/js/sim/grading.js";
import { observeSnap } from "../qb/js/comparison/observe.js";
import { readClockInfo, routeGetsOutOfBounds, CARRY_OUT } from "../qb/js/sim/clock-grade.js";
import { keyMove, watchKey, KEY_REACH, KEY_THERE, KEY_GONE } from "../qb/js/sim/concept-keys.js";
import { newSeries, playDuration, PLAY_PAD } from "../qb/js/sim/series.js";
import { flightTime } from "../qb/js/sim/ball.js";
import { roomAt, reactOf } from "../qb/js/sim/ball-read.js";
import { liveCost, finalCost, createLiveClock } from "../qb/fp/js/scoreboard/clock.js";
import { WINDUP } from "../qb/js/sim/play-clock.js";
import { RUSHED, leadJudged, leadTrace, traceLead, leadOf } from "../qb/js/sim/key-lead.js";
import { LEAD, LADDER, BEAT_SHARE, beatVerdict, verdictOf, keepsWorth, windowStart, readWorth } from "../qb/js/sim/read-ladder.js";
import { KEY_CLOCK, windupOf, downAt, beatenPress, contactYards, atContact, thrownWhistle } from "../qb/js/sim/key-clock.js";

const setupOf = (more = {}) => ({ seed: 500, knobs: KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 2, togo: 8, formation: "gunTrips", concept: "stick", kill: "stick", coverage: "cover3", auto: true, motion: null, noPickOnRightRead: true, ...more });

function play(setup, { id = null, t = Infinity, each = null } = {}) {
  const s = freshSnap(setup);
  let thrown = false;
  for (let i = 0; i < KEY_CLOCK.steps && s.phase !== "dead"; i++) {
    if (!thrown && id && s.phase === "live" && s.t >= t) thrown = command(s, { type: "throw", id, throwType: autoThrowType(s, s.byId[id]) });
    step(s);
    if (each) each(s);
  }
  assert.equal(s.phase, "dead");
  return s;
}

// The first seed on which holding the ball ends in a clean sack.
function heldSack() {
  for (let seed = 500; seed < 540; seed++) {
    const setup = setupOf({ seed });
    const s = play(setup);
    if (s.result.kind === "sack" && !s.result.fumble && !s.hotFree && s.tackle) return { setup, s };
  }
  throw new Error("no sack in 40 seeds");
}

const keyAt = (s, idealT) => {
  const id = s.reads[0].id;
  return { bestId: id, clear: true, beaten: false, sackT: Infinity, lastBeat: s.lastBeat, reads: [{ id, n: 1, idealT, openAtIdeal: 1, out: 1, type: "bullet", comp: 0.875, conv: 0.75, succ: 0.75, big: 0, int: 0, ypa: 9, value: 1, air: 9, window: 3, grade: "B" }] };
};
const HELD = KNOBS.rhythmWidth + 0.5; // grading.js HELD_PAST past the window

const setup = setupOf();
const key = analyzeSnap(setup, { variants: 4, sackT: Infinity });

test("a key's times are presses inside the drop's window, a windup ahead of the release", () => {
  const s = freshSnap(setup);
  assert.equal(s.physics, 2);
  assert.equal(windupOf(s), WINDUP);
  assert.ok(key.reads.length > 0);
  const last = Math.max(s.lastBeat, s.beats[0] + (s.drop.beat || KEY_CLOCK.hitch)) + s.knobs.rhythmWidth;
  for (const rd of key.reads) {
    for (const t of [rd.idealT, rd.other && rd.other.t].filter((x) => x != null)) {
      assert.ok(t + WINDUP > earliestRelease(s) - 1e-9 && t > s.beats[0] - KEY_CLOCK.before - 1e-9, `${rd.id} pressed at ${t}`);
      assert.ok(t <= last + 1e-9, `${rd.id} pressed at ${t}`);
    }
  }
  const rd = key.reads[0];
  const z = play(setup, { id: rd.id, t: rd.idealT });
  assert.ok(z.throwInfo.t - z.throwInfo.commandT >= WINDUP - 1e-6);
  z.analysis = key;
  assert.equal(gradeSnap(z).checks.verdict, "on");
});

test("a key keeps its margin between the release and the rush", () => {
  const s = freshSnap(setup);
  const sackT = s.beats[0] + 0.6;
  const an = analyzeSnap(setup, { variants: 2, sackT });
  assert.ok(an.reads.length > 0);
  for (const rd of an.reads) for (const t of [rd.idealT, rd.other && rd.other.t].filter((x) => x != null)) assert.ok(t + WINDUP <= sackT - KEY_CLOCK.sackMargin + 1e-9);
});

test("a key times each read's play, and the clock is graded on it", () => {
  const rd = key.reads.find((r) => r.comp > 0);
  assert.ok(rd, "some read is caught");
  assert.ok(rd.span > WINDUP && rd.span < 30, `span ${rd.span}`);
  const s = freshSnap(setup);
  const read = { ...rd, oob: false, air: 6, ypa: 5, comp: 0.8, idealT: 2 };
  const gone = (clock, span) => !!readClockInfo(s, { ...read, span }, { series: newSeries({ quarter: 4, clock, los: 35, down: 2, togo: 8, us: 20, them: 27, timeouts: 0, twoMinute: true }), goal: { kind: "win", endQuarter: 4 } }).noNextSnap;
  let differs = 0;
  for (let c = 5; c <= 40; c++) {
    assert.ok(!(gone(c, 1) && !gone(c, 6)), `a longer play leaves more time at ${c} s`);
    if (gone(c, 6) && !gone(c, 1)) differs++;
  }
  assert.ok(differs > 0, "a longer play runs the clock out sooner");
});

test("a sack is graded at contact, however long the struggle lasts", () => {
  const { s } = heldSack();
  const T = s.tackle;
  assert.ok(T.t1 > T.t0);
  assert.equal(downAt(s), T.t0);
  assert.ok(Math.abs(contactYards(s) - (T.at.y - s.los)) < 1e-9);
  const then = atContact(s);
  assert.equal(then.t, T.t0);
  assert.equal(then.qb.y, T.at.y);
  assert.equal(then.byId, s.byId);

  // Contact inside the allowance, the whistle past it: no charge.
  s.analysis = keyAt(s, T.t0 - HELD + 0.1);
  assert.ok(s.result.t > s.analysis.reads[0].idealT + HELD);
  const g = gradeSnap(s);
  assert.equal(g.play, 0, g.why);
  assert.match(g.notes[0], new RegExp(T.t0.toFixed(2).replace(".", "\\.")));
  // Contact past it: held.
  s.analysis = keyAt(s, T.t0 - HELD - 0.1);
  assert.equal(gradeSnap(s).play, -1);

  // A result put there by hand keeps its own time.
  const real = s.result;
  s.result = { ...real, t: real.t + 1 };
  assert.equal(downAt(s), real.t + 1);
  assert.equal(atContact(s), s);
  s.result = real;
});

test("a press the rusher beat survives the struggle", () => {
  const { setup: one, s: held } = heldSack();
  const id = held.reads[0].id;
  const s = play(one, { id, t: held.tackle.t0 - 0.08 });
  assert.equal(s.result.kind, "sack");
  assert.equal(s.throwQueue, null);
  const press = beatenPress(s);
  assert.ok(press && press.id === id && press.t0 <= s.tackle.t0);
  // Pressed inside the allowance, hit past it.
  s.analysis = keyAt(s, (press.t0 + s.tackle.t0) / 2 - HELD);
  const g = gradeSnap(s);
  assert.equal(g.play, 0, g.why);
  assert.match(g.why, /coming out on time/);
  delete s.tackle.press;
  assert.equal(gradeSnap(s).play, -1);
});

test("the window is kept as it was when the ball came down", () => {
  let found = null;
  for (const rd of key.reads) {
    let at = null;
    const s = play(setup, { id: rd.id, t: rd.idealT, each: (z) => { if (at === null && z.phase === "yac") at = windowAround(z, z.ball.aim); } });
    if (s.result.kind === "complete") { found = { s, at }; break; }
  }
  assert.ok(found, "some throw is caught");
  assert.ok(Math.abs(found.s.catchWindow - found.at) < 0.3, `${found.s.catchWindow} against ${found.at}`);
  assert.ok(thrownWhistle(found.s) > found.s.yacStart);
  // Moved defenders after the catch change nothing in the grade.
  const before = gradeSnap(found.s).why;
  for (const d of found.s.defense) { d.x = found.s.ball.aim.x + 1; d.y = found.s.ball.aim.y; }
  assert.equal(gradeSnap(found.s).why, before);
  assert.equal(thrownWhistle({ ...found.s, physics: 1 }), null);
});

test("a concept's read starts as the route comes ready and ends at contact", () => {
  const s = freshSnap(setup);
  const k = keyMove(s);
  assert.ok(k);
  const p = s.byRole[k.after];
  let started = null, through = null, atHit = null;
  for (let i = 0; i < KEY_CLOCK.steps && s.phase !== "dead"; i++) {
    step(s);
    const rec = watchKey(s);
    if (started === null && rec && rec.startedAt != null) started = rec.startedAt;
    if (through === null && (p.status === "settled" || p.route.idx >= 1)) through = s.t;
    if (s.struggle) {
      assert.equal(keyMove(s).started, false);
      if (atHit === null) atHit = JSON.stringify(rec);
      else assert.equal(JSON.stringify(rec), atHit);
    }
  }
  assert.ok(started !== null && through !== null && started <= through);
  if (p.breaks && p.breaks[0]) assert.ok(started <= p.breaks[0].t + 0.02, `read starts at ${started}, break at ${p.breaks[0].t}`);
});

test("with no key, the press is what is held against the beats", () => {
  const s = freshSnap(setup);
  const id = s.reads[0].id;
  const t = s.lastBeat + s.knobs.rhythmWidth - WINDUP / 2;
  const z = play(setup, { id, t });
  assert.ok(z.throwInfo, "the ball gets out");
  assert.ok(z.throwInfo.t > s.lastBeat + s.knobs.rhythmWidth);
  assert.ok(Math.abs(z.throwInfo.beatDelta - (z.throwInfo.commandT - s.lastBeat)) < 1e-9);
  z.analysis = null;
  assert.equal(gradeSnap(z).checks.timing, "on");
});

test("a key defender's lateness comes from running him out to the catch", () => {
  const s = freshSnap(setup);
  let k = keyMove(s);
  for (let i = 0; i < KEY_CLOCK.steps && !k.started; i++) { step(s); k = keyMove(s); }
  assert.ok(k.started);
  const d = s.byId[k.id];
  const role = Object.keys(k.late)[0];
  const r = s.byRole[role];
  const type = autoThrowType(s, r);
  const C = leadPoint(s, r, type);
  const T = flightTime(type, Math.hypot(C.x - s.qb.x, C.y - s.qb.y), leadArm(s, r, C, type));
  const put = (off) => { Object.assign(d, { x: C.x, y: C.y + off, vx: 0, vy: 0 }); return keyMove(s).late[role]; };
  assert.ok(put(0.2) <= KEY_THERE, "standing on the spot he is there");
  const room = roomAt(s, d, C, T, reactOf(d), r.id, type);
  assert.ok(Math.abs(keyMove(s).late[role] - (room - KEY_REACH.even) / KEY_REACH.pace) < 1e-9);
  const far = put(14), further = put(24);
  assert.ok(far >= KEY_GONE && further > far, `${far} then ${further}`);
});

test("a play on the measured clock costs the game clock about its own length", () => {
  // With no snap, and on the earlier model, the two seconds stay.
  for (const t of [0, 0.4, 1.6, 3.2, 5.5, 9]) {
    const was = Math.max(2, Math.round((t || 4) + 2));
    assert.equal(playDuration(t), was);
    assert.equal(playDuration(t, { physics: 1 }), was);
    assert.equal(playDuration(t, { physics: 2, run: {} }), was, "a handoff ends at the mesh");
  }
  const s = freshSnap(setup);
  assert.equal(playDuration(5.2, s), Math.round(5.2 + PLAY_PAD.measured));
  assert.ok(playDuration(5.2, s) < playDuration(5.2));
  for (let t = 1 / 60; t < 15; t += 1 / 60) {
    assert.ok(liveCost(t, s) <= finalCost(t, s) + 1e-9, `the shown clock runs past at ${t}`);
    if (t >= 1.5) assert.ok(finalCost(t, s) - liveCost(t, s) <= 1 + 1e-9);
  }
  const app = { game: {} }, clock = createLiveClock();
  s.t = 5.2;
  clock.read(app, s);
  s.phase = "dead"; s.result = { kind: "complete", yards: 8, t: 5.2 };
  app.postPlay = { state: s, elapsed: 1, whistleAt: 0.5 };
  assert.equal(clock.read(app, s), playDuration(5.2, s));
  // Clock grading charges a timed read the same.
  const ctx = { series: newSeries({ quarter: 4, clock: 60, los: 35, down: 2, togo: 8, us: 20, them: 27, timeouts: 1, twoMinute: true }), goal: { kind: "win", endQuarter: 4 } };
  const info = readClockInfo(s, { ...key.reads[0], oob: false, air: 6, ypa: 5, comp: 0.8, idealT: 2, span: 3.2 }, ctx);
  assert.equal(info.rem, 60 - playDuration(5.2, s));
});

test("with the clock to stop, a man running hard for the sideline is counted out from further in", () => {
  const says = (more, physics = 2) => {
    const targetClock = { edge: 20, aimEdge: 14, settled: false, workingBack: false, outward: 7.5, stopClock: true, ...more };
    return routeGetsOutOfBounds({ physics, byId: {}, throwInfo: { targetId: "a", targetClock } }, { id: "a", route: "shallow" });
  };
  assert.ok(14 <= CARRY_OUT.seconds * 7.5);
  assert.equal(says({}), true);
  assert.equal(says({ aimEdge: 22 }), false, "too far in");
  assert.equal(says({ aimEdge: 6, outward: CARRY_OUT.outward - 0.5 }), false, "too slow");
  assert.equal(says({ workingBack: true }), false);
  assert.equal(says({ stopClock: false }), false);
  assert.equal(says({}, 1), false, "the earlier model keeps its rule");
});

test("the lead is shortened where a throw would guess at a break, and kept whole once he is ready", () => {
  assert.equal(leadJudged(freshSnap(setupOf({ concept: "rbScreen", kill: "rbScreen" }))), false);
  assert.equal(leadJudged({ ...freshSnap(setup), physics: 1 }), false);
  // The first route on these concepts that may be thrown only from some moment on.
  let found = null;
  for (const concept of ["curlFlat", "dagger", "drive"]) {
    const s = freshSnap(setupOf({ concept, kill: concept }));
    const trace = leadTrace(s);
    assert.ok(trace);
    while (s.phase !== "dead" && !s.tackle && s.t < s.lastBeat + 1) { step(s); traceLead(trace, s); }
    for (const { id } of s.reads) {
      const run = s.byId[id].route && s.byId[id].route.run;
      const ready = run && run.readyT;
      if (!Number.isFinite(ready) || ready < s.clock.setAt + 0.2 || ready + 1 > s.t) continue;
      const at = (release) => leadOf(trace, s, id, release - WINDUP, release, 18, 0.8);
      const early = at(ready + 0.05);
      const last = Math.max(ready, ...(s.byId[id].breaks || []).map((b) => b.t));
      if (early.rushed && early.rushed.why === "break" && last + LEAD + 0.1 < s.t) { found = { early, late: at(last + LEAD + 0.1) }; break; }
    }
    if (found) break;
  }
  assert.ok(found, "some route is rushed just before it is ready");
  assert.ok(found.early.rushed.lead >= RUSHED.least && found.early.rushed.lead < LEAD, `${found.early.rushed.lead}`);
  assert.deepEqual(found.late, { rushed: null, noBreak: true });
  // What a key carries is plain data inside the lead.
  for (const rd of key.reads) if (rd.rushed) assert.ok(rd.rushed.lead >= RUSHED.least && rd.rushed.lead <= LEAD && !rd.onHitch);
});

test("a rushed press in the lead is a shade early: worth 0, and the no-pick rule agrees", () => {
  const s0 = freshSnap(setup);
  const id = s0.reads[0].id;
  const s = play(setup, { id, t: s0.beats[1] });
  assert.ok(s.throwInfo);
  const pressed = s.throwInfo.commandT;
  const an = keyAt(s, pressed + 0.3);
  const rd = Object.assign(an.reads[0], { air: (LADDER.deep + LADDER.veryDeep) / 2 });
  s.analysis = an;
  assert.equal(readWorth(s, rd).value, 1);
  // Not rushed: anticipation, at the read's worth.
  let g = gradeSnap(s);
  assert.deepEqual([g.checks.verdict, g.play], ["anticipation", 1], g.why);
  assert.ok(g.notes.some((n) => n.includes("before he broke")));
  rd.noBreak = true;
  assert.ok(gradeSnap(s).notes.some((n) => n.startsWith("Anticipation:") && n.includes("ready for it")));
  for (const [why, words] of [["break", /too far ahead of his break/], ["feet", /before your feet were set/]]) {
    rd.rushed = { lead: 0.2, why };
    g = gradeSnap(s);
    assert.deepEqual([g.checks.verdict, g.checks.rushed, g.checks.keeps, g.play], ["step", why, false, 0], g.why);
    assert.match(g.why, words);
    assert.equal(keepsWorth(s, an, rd, pressed), false);
    assert.equal(keepsWorth(s, an, rd, rd.idealT - 0.15), true);
    assert.ok(Math.abs(windowStart(rd, KNOBS.rhythmWidth, 0.7) - (rd.idealT - 0.2)) < 1e-9);
  }
  const real = s.result;
  s.result = { kind: "int", yards: 0, t: real.t };
  assert.match(gradeSnap(s).notes[0], /before your feet were set\. Wait for the beat\./);
  s.result = real;
  // An earlier beat the key studied speaks for the lead.
  const other = { t: rd.idealT - 0.8, value: 1, int: 0, comp: 1 };
  assert.equal(beatVerdict(s, { ...rd, other }, pressed, 0.7).verdict, "anticipation");
});

test("a later moment is judged on BEAT_SHARE, apart from how close other reads must come", () => {
  const s0 = freshSnap(setup);
  const s = play(setup, { id: s0.reads[0].id, t: s0.beats[1] });
  const an = keyAt(s, s.throwInfo.commandT - s.knobs.rhythmWidth - 0.15);
  const rd = Object.assign(an.reads[0], { air: (LADDER.deep + LADDER.veryDeep) / 2 });
  s.analysis = an;
  rd.later = { t: rd.idealT + 0.45, value: BEAT_SHARE + 0.01, int: 0, comp: 0.625 };
  assert.equal(verdictOf(s, an, rd, s.throwInfo.commandT).verdict, "late");
  assert.equal(gradeSnap(s).play, 1);
  rd.later.value = BEAT_SHARE - 0.01;
  const g = gradeSnap(s);
  assert.deepEqual([g.checks.verdict, g.play], ["lateGone", -0.5], g.why);
  assert.equal(keepsWorth(s, an, rd, s.throwInfo.commandT), false);
});

test("twins: two alike throws on one route, both clearly ahead of the rest", () => {
  const field = { los: 35, togo: 5 };
  const read = (id, more = {}) => ({ id, route: "slant", idealT: 1.6, air: 7, window: 3, out: 1, comp: 0.875, int: 0, value: 1, ...more });
  const a = read("a"), c = read("c", { route: "flat", value: 0.4 });
  const twin = (more = {}, rest = [c]) => twinOf([a, read("b", { value: 0.95, ...more }), ...rest], field);
  assert.equal(twin().id, "b");
  assert.equal(twin({ value: 1 }).id, "b");
  for (const [why, more] of [
    ["another route", { route: "curl" }],
    ["clearly behind", { value: 0.7 }],
    ["ahead", { value: 1.05 }],
    ["picked", { int: 0.125 }],
    ["picked in its first throws", { chosenOn: { int: 0.125 } }],
    ["not always out", { out: 0.875 }],
    ["worth less on the card", { air: LADDER.sticks - 0.5 }],
  ]) assert.equal(twin(more), null, why);
  assert.equal(twin({}, [read("c", { route: "flat", value: 0.9 })]), null, "a third read close by");
  assert.equal(twin({}, [read("c", { route: "flat", value: 0.78 })]), null, "the twin isn't clearly ahead of the third");
  const deep = (id, air, value) => read(id, { route: "go", air, value });
  assert.equal(twinOf([deep("a", TWIN.air + 40, 1), deep("b", 39, 0.95)], field), null, "caught too far apart");
});

test("twins: either is the right read, graded and protected alike", () => {
  const pair = setupOf({ concept: "slantFlat", kill: "slantFlat", formation: "gunDoubles" });
  const s0 = freshSnap(pair);
  const route = (id) => s0.byId[id].route.key;
  const ids = s0.reads.map((r) => r.id);
  const x = ids.find((id) => ids.filter((o) => route(o) === route(id)).length > 1);
  const y = ids.find((id) => id !== x && route(id) === route(x));
  const t = s0.beats[1];
  const an = keyAt(s0, t);
  an.bestId = x;
  const a = Object.assign(an.reads[0], { id: x, route: route(x), air: (LADDER.deep + LADDER.veryDeep) / 2 });
  const b = { ...a, id: y, n: 2, value: 0.95 };
  Object.assign(an, { reads: [a, b], twin: y });
  assert.deepEqual(keyAnswers(an).map((r) => r.id), [x, y]);
  assert.deepEqual(keyAnswers(an, { atTheLine: true }).map((r) => r.id), [x, y]);
  assert.deepEqual(keyAnswers({ ...an, beaten: true }), []);
  assert.deepEqual(keyAnswers({ ...an, reads: [a, { ...b, int: 0.125 }] }).map((r) => r.id), [x]);
  const graded = [a, b].map((rd) => {
    const s = play(pair, { id: rd.id, t });
    s.analysis = an;
    assert.equal(answerReads(s).length, 2);
    assert.equal(noPickFor(s), true);
    return gradeSnap(s);
  });
  for (const g of graded) {
    assert.deepEqual([g.play, g.checks.decision, g.release, g.ceiling, g.answerWorth], [1, "right", "Right read.", 1, 1], g.why);
    assert.deepEqual([g.best.id, g.best.second.id, g.best.second.worth, g.best.second.twin], [x, y, 1, true]);
    assert.deepEqual(g.everyThrow.map((r) => r.grade), ["B", "B"]);
  }
  assert.equal(graded[0].why, graded[1].why);
});

test("a press held for the ride on an RPO or a shovel is on time, however early", () => {
  const FP = { protectionCalls: true, scramble: true, fullCall: true, freeScramble: true, screenRules: true, playerEyes: false };
  for (const [concept, formation] of [["rpoSlants", "gunTrips"], ["rpoStick", "gunTrey"], ["rpo", "gunDoubles"], ["shovel", "gunTrey"]]) {
    for (const more of [{}, FP]) {
      const su = setupOf({ concept, kill: concept, formation, down: 1, togo: 10, runCredibility: 0.6, ...more });
      const s0 = freshSnap(su);
      const an = keyAt(s0, s0.beats[0]);
      const id = an.bestId;
      const at = (t) => {
        const s = play(su, { id, t });
        assert.ok(s.throwInfo, `${concept} thrown at ${t}`);
        s.analysis = an;
        return { s, g: gradeSnap(s) };
      };
      const on = at(an.reads[0].idealT);
      assert.equal(on.g.checks.verdict, "on");
      for (const t of [0.1, 0.2, 0.5]) {
        const { s, g } = at(t);
        const what = `${concept} pressed at ${t}`;
        assert.ok(Math.abs(s.throwInfo.t - on.s.throwInfo.t) < 0.02, `${what} leaves with the on-time throw`);
        assert.deepEqual([g.checks.verdict, g.checks.keeps, g.play], ["on", true, on.g.play], `${what}: ${g.why}`);
        assert.ok(noPickFor(s), what);
        assert.equal(observeSnap(s, g).right, 1, what);
      }
    }
  }
  // A dropback pressed that far ahead is still early.
  const s = freshSnap(setup);
  assert.equal(verdictOf(s, keyAt(s, 2), keyAt(s, 2).reads[0], 1).verdict, "early");
});
