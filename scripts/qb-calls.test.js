import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unpack } from "../qb/js/app/first-snaps.js";
import { createGame, snapSetup } from "../qb/js/sim/game.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { PLAYBOOK_ORDER } from "../qb/js/sim/playbooks.js";
import { createSnap, command, step, readyToSnap, keyFits, answerRead, answerReads, noPickFor } from "../qb/js/sim/engine.js";
import { keyAnswers } from "../qb/js/sim/key-answer.js";
import { readWorth } from "../qb/js/sim/read-ladder.js";
import { keepsWorth } from "../qb/js/sim/read-ladder.js";
import { freshSnap, callsChangePlay, analyzeSnap } from "../qb/js/sim/oracle.js";
import { DT } from "../qb/js/sim/engine.js";
import { dayCeiling, dayGrade } from "../qb/js/sim/grading.js";
import { shippedDates } from "./qb-sim/build-first-snaps.mjs";
import { flowFor } from "./qb-sim/flow-player.mjs";

// QB1's calls at the line (engine.js PLAY_CALLS): a call that changes the
// snap gets an answer key made under it, the ball waits for that key, and a
// call that changes nothing keeps the snap's own.
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "qb", "data", "first-snaps");
const HUT_STEPS = 9;
// The shipped first snaps, as games and setups (cheap: no draw).
function firstSnaps() {
  return shippedDates().flatMap((dateKey) => {
    const books = JSON.parse(fs.readFileSync(path.join(DIR, `${dateKey}.json`), "utf8")).books;
    return PLAYBOOK_ORDER.map((book) => {
      const day = unpack(books[book]);
      const game = createGame("daily", KNOBS, { dateKey, playbook: book, prebuilt: day });
      return { dateKey, book, day, game, sc: day.scenarios[0], setup: snapSetup(game, day.scenarios[0]) };
    });
  });
}
// (Two seconds into the play: dice drawn differently at the line would show by then.)
const picture = (s) => JSON.stringify([s.phase, s.t, s.playClock, s.concept, s.busted || null, s.result && s.result.kind, [...s.offense, ...s.defense].map((p) => [p.id, p.routeKey || null, +p.x.toFixed(6), +p.y.toFixed(6)])]);

test("calls at the line: the key's snap is his, call for call and moment for moment: a hard count, a dummy call and a kill too late, the bust it causes included", () => {
  let busts = 0;
  let checked = 0;
  for (const { setup, dateKey, book } of firstSnaps()) {
    // His snap: set with 20 on the clock, a hard count at 12, a dummy call at 8, a kill at 2.6, and the count.
    const live = createSnap({ ...setup, playClock: 20 });
    command(live, { type: "set" });
    for (const [clock, cmd] of [[12, { type: "hardCount" }], [8, { type: "dummy" }], [2.6, { type: "kill" }]]) {
      while (live.phase === "presnap" && live.playClock > clock) step(live);
      command(live, cmd);
    }
    if (live.phase !== "presnap" || !live.callsMade.length) continue;
    const snapAt = live.playClock;
    for (let i = 0; i < 600 && live.phase === "presnap" && !readyToSnap(live); i++) step(live);
    for (let h = 0; h < live.snapCount && live.phase === "presnap"; h++) {
      command(live, { type: "hut" });
      for (let i = 0; i < HUT_STEPS && live.phase === "presnap"; i++) step(live);
    }
    if (live.phase === "presnap") command(live, { type: "snap" });
    // The key's: made from the setup and his calls alone.
    const key = freshSnap({ ...setup, callsMade: live.callsMade }, {}, snapAt);
    for (let i = 0; i < 120; i++) (step(live), step(key));
    assert.equal(picture(key), picture(live), `${dateKey} ${book}: the key's snap and his`);
    checked++;
    if (live.busted) busts++;
    if (checked >= 40 && busts >= 2) break;
  }
  assert.ok(checked >= 40 && busts >= 2, `${checked} snaps checked, ${busts} with a bust`);
});

test("calls at the line: a hot route to the route he runs, or max protect called and taken back, changes nothing; a kill, an audible, a hot route, a man kept in, max protect, a hard count and a dummy call do", () => {
  // (A back or tight end in a route, to keep in.)
  const runs = (p) => (p.pos === "RB" || p.pos === "TE") && p.routeKey !== "block";
  const { setup } = firstSnaps().find(({ setup }) => {
    const s = createSnap(setup);
    command(s, { type: "set" });
    return s.offense.some(runs);
  });
  const s = createSnap(setup);
  command(s, { type: "set" });
  const man = s.byId[s.reads[0].id];
  const back = s.offense.find(runs);
  const at = (cmds) => cmds.map((c) => ({ ...c, at: 0 }));
  assert.equal(callsChangePlay(setup, at([{ type: "hotRoute", id: man.id, route: man.routeKey }])), false);
  assert.equal(callsChangePlay(setup, at([{ type: "maxProtect" }, { type: "maxProtect" }])), false);
  for (const calls of [[{ type: "kill" }], [{ type: "audible", concept: s.audibles[0] }], [{ type: "hotRoute", id: man.id, route: man.routeKey === "go" ? "slant" : "go" }], [{ type: "protect", id: back.id }], [{ type: "maxProtect" }]]) {
    assert.equal(callsChangePlay(setup, at(calls)), true, calls[0].type);
  }
  // A hard count or a dummy call takes play clock, and the defense's tells run on it: it changes the snap.
  for (const type of ["hardCount", "dummy"]) assert.equal(callsChangePlay(setup, at([{ type }])), !createSnap(setup).silent, type);
});

test("calls at the line draw from dice of their own: a dummy call nobody bites on plays as the same play clock taken by hand would", () => {
  let checked = 0;
  for (const { setup, dateKey, book } of firstSnaps()) {
    // His snap with a dummy call at 15 on the clock, and the same snap with a second taken off the clock there by hand.
    const [called, plain] = [createSnap({ ...setup, playClock: 20 }), createSnap({ ...setup, playClock: 20 })];
    for (const s of [called, plain]) {
      command(s, { type: "set" });
      while (s.phase === "presnap" && s.playClock > 15) step(s);
    }
    command(called, { type: "dummy" });
    plain.playClock -= 1;
    if (called.revealUntil !== undefined || called.busted) continue;
    for (const s of [called, plain]) {
      while (s.phase === "presnap" && s.playClock > 12) step(s);
      for (let h = 0; h < s.snapCount && s.phase === "presnap"; h++) {
        command(s, { type: "hut" });
        for (let i = 0; i < HUT_STEPS && s.phase === "presnap"; i++) step(s);
      }
      for (let i = 0; i < 120; i++) step(s);
    }
    const at = (s) => JSON.stringify([s.phase, s.concept, s.result && s.result.kind, [...s.offense, ...s.defense].map((p) => [p.id, p.routeKey || null, +p.x.toFixed(6), +p.y.toFixed(6)])]);
    assert.equal(at(called), at(plain), `${dateKey} ${book}: a dummy call nobody bit on`);
    if (++checked >= 30) break;
  }
  assert.ok(checked >= 30, `${checked} checked`);
});

// Ticks the flow until `until()` or `frames` run out, letting the inline oracle work.
async function run(h, until, frames = 60 * 40) {
  for (let i = 0; i < frames && !until(); i++) {
    if (h.flow.keyPending()) {
      await new Promise((r) => setTimeout(r, 0));
      continue;
    }
    h.clock.advance(1000 / 60);
    h.flow.tick(1 / 60, h.clock.now());
    h.flow.pumpEvents();
  }
}
async function atTheLine(snap) {
  const h = await flowFor({ daily: snap.day, dateKey: snap.dateKey, book: snap.book });
  await run(h, () => {
    if (h.app.huddle) h.flow.skipAhead();
    return h.app.flow && h.app.flow.stage === "line";
  });
  return h;
}

test("calls at the line: a kill gets a key made under it on the keys worker; the ball waits for it, and the card's ceiling is the better of the two keys with no half point on top", async () => {
  const snap = firstSnaps()[1];
  const h = await atTheLine(snap);
  const s = h.app.state;
  const own = s.analysis;
  h.flow.act({ type: "kill" });
  assert.ok(h.flow.keyPending(), "the key under the kill is being made");
  // He presses the count: it waits for the key.
  for (let i = 0; i < s.snapCount; i++) h.flow.doSnap();
  assert.equal(s.phase, "presnap", "no snap before the key is in");
  await run(h, () => s.phase !== "presnap");
  assert.equal(s.phase, "live", "the count he pressed snaps the ball once it is in");
  assert.ok(keyFits(s) && s.calledKey === own && s.analysis !== own, "graded by the key made under the kill");
  const fresh = analyzeSnap({ ...snap.setup, callsMade: s.callsMade }, { variants: 8 });
  assert.deepStrictEqual(structuredClone(s.analysis), structuredClone(s.snapInMotion && fresh.inMotion ? fresh.inMotion : fresh));
  await run(h, () => h.app.recorded, 60 * 20);
  const g = h.app.lastEntry.grade;
  assert.equal(g.checks.presnap, 0, "no half point for the call on a keyed snap");
  assert.ok(g.play <= g.ceiling + 1e-9, `${g.play} graded, ${g.ceiling} the most it could`);
});

test("calls at the line: a hot route to the route he already runs keeps the snap's own key, with no wait", async () => {
  const h = await atTheLine(firstSnaps()[2]);
  const s = h.app.state;
  const own = s.analysis;
  const man = s.byId[own.bestId] || s.byId[s.reads[0].id];
  h.flow.act({ type: "hotRoute", id: man.id, route: man.routeKey });
  assert.ok(!h.flow.keyPending() && s.analysis === own && keyFits(s));
});

test("every key in force is held to the Daily's own tests: the snap's own in full, a key made under his calls at the line without being beaten", () => {
  const { setup } = firstSnaps()[0];
  const s = createSnap(setup);
  const id = s.offense.find((p) => p.readNum).id;
  const key = (value, comp, beaten = false) => ({ bestId: id, beaten, reads: [{ id, value, comp, air: 6 }] });
  for (const [an, under, has] of [
    [key(0.1, 0.9), false, false],
    [key(0.1, 0.9), true, false],
    [key(0.6, 0.4), true, false],
    // (Beaten: a key made at the line still has its answer; the snap's own doesn't.)
    [key(0.6, 0.9, true), true, true],
    [key(0.6, 0.9, true), false, false],
    [key(0.6, 0.4), false, false],
    [{ bestId: null, reads: [{ id, value: 0.6, comp: 0.9, air: 6 }] }, true, false],
    [{ bestId: null, reads: [] }, true, false],
    [key(0.6, 0.9), true, true],
  ]) {
    Object.assign(s, { analysis: an, keyUnderCalls: under });
    assert.equal(!!answerRead(s), has, JSON.stringify({ an, under }));
  }
});

test("the no-pick rule is the card's own test: the answer is never picked exactly where the card keeps its worth (read-ladder.js keepsWorth), in QB1 and in first person", () => {
  let kept = 0;
  let not = 0;
  for (const { setup, sc } of firstSnaps().slice(0, 40)) {
    for (const fp of [false, true]) {
      const s = createSnap({ ...setup, noPickOnRightRead: true, protectionCalls: fp });
      s.analysis = sc.analysis;
      const rd = sc.analysis.reads[0];
      for (let d = -0.6; d <= 1.2; d += 0.05) {
        const t = rd.idealT + d;
        s.throwInfo = { targetId: rd.id, t, commandT: t };
        const keeps = keepsWorth(s, s.analysis, rd, t);
        assert.equal(noPickFor(s), keeps, `${rd.id} pressed ${d.toFixed(2)} s from his moment${fp ? " (first person)" : ""}`);
        keeps ? kept++ : not++;
      }
    }
  }
  assert.ok(kept > 0 && not > 0, `${kept} presses kept, ${not} not`);
});

test("while the key under a late call is made the football holds: no play clock runs out, and the snap his held press gets is the one the key studied", async () => {
  for (const [name, at, cmd] of [["a kill at 2.6 on the clock", 2.6, () => ({ type: "kill" })], ["an audible with 0.6 s left", 2.6, (s) => ({ type: "audible", concept: s.audibles[0] })]]) {
    const snap = firstSnaps()[5];
    // A key that lands only when the test says so.
    let land = null;
    const keys = { analyze: (setup) => new Promise((resolve) => (land = () => resolve(analyzeSnap(setup, { variants: 8 })))) };
    const h = await flowFor({ daily: snap.day, dateKey: snap.dateKey, book: snap.book, keys });
    const frame = () => (h.clock.advance(1000 * DT), h.flow.tick(DT, h.clock.now()), h.flow.pumpEvents());
    for (let i = 0; i < 60 * 40 && !(h.app.flow && h.app.flow.stage === "line"); i++) (h.app.huddle && h.flow.skipAhead(), frame());
    const s = h.app.state;
    for (let i = 0; i < 60 * 30 && s.phase === "presnap" && s.playClock > at; i++) frame();
    h.flow.act(cmd(s));
    for (let i = 0; i < s.snapCount; i++) h.flow.doSnap();
    assert.ok(h.flow.keyPending(), `${name}: the key is being made`);
    const held = [s.t, s.playClock];
    // Five seconds pass with the key still out: nothing moves.
    for (let i = 0; i < 60 * 5; i++) frame();
    assert.deepEqual([s.phase, s.t, s.playClock], ["presnap", ...held], `${name}: the football held`);
    land();
    await new Promise((r) => setTimeout(r, 0));
    for (let i = 0; i < 60 && s.phase === "presnap"; i++) frame();
    assert.equal(s.phase, "live", `${name}: his held press snapped it the moment the key landed (${s.result && s.result.kind})`);
    // The key's own snap: his calls at his moments, the count pressed as soon as he could.
    const key = freshSnap({ ...snap.setup, callsMade: s.callsMade }, {}, "early");
    while (key.t < s.t && key.phase !== "dead") step(key);
    const at2 = (x) => JSON.stringify([x.phase, +x.t.toFixed(6), +x.playClock.toFixed(6), [...x.offense, ...x.defense].map((p) => [p.id, p.routeKey || null, +p.x.toFixed(6), +p.y.toFixed(6)])]);
    assert.equal(at2(s), at2(key), `${name}: the snap he got is the one the key studied`);
  }
});

test("two answers on a beaten key: keyAnswers lists a key's answers; the Daily's keys have one, a key made at the line a second when another read beat its first and passes", () => {
  const read = (id, value, comp, int = 0, first = 0) => ({ id, value, comp, air: 6, int, chosenOn: { int: first } });
  const [a, b] = [read("a", 0.5, 0.7), read("b", 0.9, 0.8)];
  const key = (over = {}) => ({ bestId: "a", beaten: true, reads: [a, b], answers: ["a", "b"], ...over });
  const ids = (k, atTheLine) => keyAnswers(k, { atTheLine }).map((r) => r.id);
  assert.deepEqual(ids(key(), false), [], "the Daily's: beaten, no answer");
  assert.deepEqual(ids(key({ beaten: false, answers: undefined }), false), ["a"]);
  assert.deepEqual(ids(key(), true), ["a", "b"], "at the line: both");
  assert.deepEqual(ids(key({ answers: undefined }), true), ["a"], "no second named: the first");
  assert.deepEqual(ids(key({ reads: [a, read("b", 0.9, 0.8, 0.125)] }), true), ["a"], "a second picked in its fresh throws isn't one");
  assert.deepEqual(ids(key({ reads: [a, read("b", 0.9, 0.8, 0, 0.125)] }), true), ["a"], "nor one picked in its first");
  assert.deepEqual(ids(key({ reads: [read("a", 0.1, 0.7), b] }), true), ["b"], "the first fails the tests: the second alone");
});

test("two answers on a beaten key: a key made under his calls whose first read is beaten gets the best of the reads that beat it as a second answer, and either thrown where the card keeps its worth is never picked", () => {
  let found = null;
  for (const { setup } of firstSnaps().slice(0, 25)) {
    const s = createSnap(setup);
    command(s, { type: "set" });
    for (const calls of [[{ type: "audible", concept: s.audibles[0], at: 2 }], [{ type: "maxProtect", at: 2 }], [{ type: "kill", at: 2 }]]) {
      const an = analyzeSnap({ ...setup, callsMade: calls }, { variants: 8 });
      if (an && an.answers) {
        found = { setup, an };
        break;
      }
    }
    if (found) break;
  }
  assert.ok(found, "a beaten key under a call among the shipped first snaps");
  const { setup, an } = found;
  const [first, second] = an.answers.map((id) => an.reads.find((r) => r.id === id));
  assert.ok(an.beaten && first.id === an.bestId && first === an.reads[0], "the first is the key's own answer");
  assert.ok(second.grade === "B" && second.value > first.value, "the second is the best of those that beat it, tagged with the first");
  // Picked in none of its studied throws: a study with the no-pick rule on (which only turns a pick into a hand on the ball) gives the same numbers.
  assert.ok(second.int === 0 && second.chosenOn.int === 0);
  assert.equal(keyAnswers(an).length, 0, "the Daily's test still fails a beaten key");
  // A hair late to the second is priced on its own worth, as to the first: a later moment is studied for it.
  if (readWorth({ los: setup.los, togo: setup.togo }, second).value > 0 && !(second.other && second.other.t > second.idealT)) assert.ok(second.later || second.laterBlocked, "the second answer's later moment");
  // The engine: both are answers, and the no-pick rule is the card's test for whichever he threw to.
  const s = createSnap({ ...setup, noPickOnRightRead: true });
  Object.assign(s, { analysis: an, keyUnderCalls: true });
  assert.deepEqual(answerReads(s).map((r) => r.id), an.answers);
  assert.equal(answerRead(s), first);
  let kept = 0;
  for (const rd of [first, second]) {
    for (let d = -0.6; d <= 0.8; d += 0.1) {
      const t = rd.idealT + d;
      s.throwInfo = { targetId: rd.id, t, commandT: t };
      const keeps = keepsWorth(s, an, rd, t);
      assert.equal(noPickFor(s), keeps, `${rd.id} pressed ${d.toFixed(1)} s from his moment`);
      if (keeps) kept++;
    }
  }
  assert.ok(kept > 0);
  const other = an.reads.find((r) => !an.answers.includes(r.id));
  if (other) {
    s.throwInfo = { targetId: other.id, t: other.idealT, commandT: other.idealT };
    assert.equal(noPickFor(s), false, "nobody else is protected");
  }
});

test("the day's best possible is every snap at its ceiling, never lifted to the grade he got", () => {
  const grades = [{ play: 1.5, ceiling: 1 }, { play: 0, ceiling: 0.5 }, { play: null, ceiling: null }];
  const day = dayCeiling(grades);
  assert.equal(day.best, dayGrade([1, 0.5, null]));
  assert.equal(day.grade, dayGrade([1.5, 0, null]));
});
