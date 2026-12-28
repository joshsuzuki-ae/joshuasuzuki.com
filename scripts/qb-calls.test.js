import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unpack } from "../qb/js/app/first-snaps.js";
import { createGame, snapSetup, replaceSnap } from "../qb/js/sim/game.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { PLAYBOOK_ORDER } from "../qb/js/sim/playbooks.js";
import { createSnap, command, step, readyToSnap, keyFits, answerRead, answerReads, noPickFor, isPlayCall } from "../qb/js/sim/engine.js";
import { keyAnswers, keyHasAnswer } from "../qb/js/sim/key-answer.js";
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
    return !s.silent && s.offense.some(runs);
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
      if (an && an.answers && keyAnswers(an, { atTheLine: true }).length === 2) {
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

// ---------------------------------------------------------------------------
// A game with its own options (first person: protectionCalls, scramble,
// fullCall, the engine working the eyes in its keys).

const OWN = { protectionCalls: true, scramble: true, fullCall: true, playerEyes: false };

// At the line of a shipped first snap in a game with its own options, its key in.
async function ownAtTheLine(snap, more = {}) {
  const h = await flowFor({ daily: snap.day, dateKey: snap.dateKey, book: snap.book, gameOptions: { snapOptions: OWN }, ...more });
  for (let i = 0; i < 5000 && !h.app.state; i++) await new Promise((r) => setTimeout(r, 0));
  await run(h, () => {
    if (h.app.huddle) h.flow.skipAhead();
    return h.app.flow && h.app.flow.stage === "line";
  });
  return h;
}

test("a game with its own options: his Mike and slide are no play calls (judged against the key's own, never made into a key), max protect is; a kill gets a key under his options and the kill, the ball waits for it, and the snap is never replaced from the line", async () => {
  for (const type of ["kill", "audible", "hotRoute", "maxProtect", "hardCount", "dummy"]) assert.ok(isPlayCall({ protectionCalls: true }, type), type);
  // Keeping one back in ("protect") changes who runs a route, and nothing in the grade judges it against the key: it stays a play call there too, recorded and keyed under.
  assert.ok(isPlayCall({ protectionCalls: true }, "protect") && isPlayCall({}, "protect"), "a man kept in is a play call in every game");
  {
    const kept = createSnap({ ...firstSnaps()[0].setup, ...OWN });
    command(kept, { type: "set" });
    const back = kept.offense.find((p) => p.pos === "RB" || p.pos === "TE" || p.pos === "FB");
    if (back && command(kept, { type: "protect", id: back.id })) assert.deepEqual(kept.callsMade.map((c) => c.type), ["protect"], "and is recorded for the key");
    const maxed = createSnap({ ...firstSnaps()[0].setup, ...OWN });
    command(maxed, { type: "set" });
    // (Recorded as what it left him in: replayed into a key it sets that, not a press that would undo the key's own.)
    if (command(maxed, { type: "maxProtect" })) assert.deepEqual(maxed.callsMade.map(({ type, on }) => [type, on]), [["maxProtect", true]], "and so is max protect");
  }
  for (const type of ["mike", "slide", "look", "hut"]) assert.ok(!isPlayCall({ protectionCalls: true }, type) && !isPlayCall({}, type), type);

  let replaces = 0;
  const snap = firstSnaps().find((x) => x.dateKey >= "2026-12-14");
  const h = await ownAtTheLine(snap, { keys: { replace: async () => (replaces++, null) } });
  const { app, flow } = h;
  const s = app.state;
  const sc = app.scenario;
  const own = s.analysis;
  assert.ok(own && keyHasAnswer(own) && !sc.replaced && keyFits(s), "the snap's own key under his options is in force");
  assert.equal(s.setup.protectionCalls, true);

  // His slide flipped: no key is asked for, none is voided.
  const slide = s.slide;
  assert.ok(flow.act({ type: "slide", value: -slide }), "the slide flips");
  assert.deepEqual(s.callsMade, [], "it is no play call");
  assert.ok(!flow.keyPending() && s.analysis === own && keyFits(s) && !s.keyUnderCalls, "the key in force is still the snap's own");
  flow.act({ type: "slide", value: slide });
  assert.ok(s.slide === slide && !flow.keyPending());

  // The kill.
  assert.ok(flow.act({ type: "kill" }));
  assert.deepEqual(s.callsMade.map((c) => c.type), ["kill"]);
  assert.ok(flow.keyPending(), "the key under the kill is being made");
  assert.ok(!keyFits(s), "and until it is in no key fits the play");
  for (let i = 0; i < s.snapCount; i++) flow.doSnap();
  assert.equal(s.phase, "presnap", "no snap before the key is in");
  await run(h, () => s.phase !== "presnap");
  assert.equal(s.phase, "live", "the count he pressed snaps the ball once it is in");
  assert.ok(keyFits(s) && s.calledKey === own && s.analysis !== own && s.keyUnderCalls, "graded by the key made under the kill; the snap's own kept for the best possible");
  const fresh = analyzeSnap({ ...snapSetup(app.game, sc), playerEyes: false, callsMade: s.callsMade }, { variants: 8 });
  assert.deepStrictEqual(structuredClone(s.analysis), structuredClone(s.snapInMotion && fresh.inMotion ? fresh.inMotion : fresh), "made under his options and his play calls");
  assert.ok(app.scenario === sc && !sc.replaced && replaces === 0, "the snap he is at the line of is never replaced, whatever the key under his calls says");
  await run(h, () => app.recorded, 60 * 20);
  const g = app.lastEntry.grade;
  assert.ok(g.play <= g.ceiling + 1e-9, `${g.play} graded, ${g.ceiling} the most it could`);
});

test("a game with its own options: his max protect over a key that didn't ask for it gets a key under it and the football holds; over one that asked, or made and taken back, nothing changes; a key under it with no answer is graded as no good answer", async () => {
  const backIn = (s) => s.offense.some((p) => (p.pos === "RB" || p.pos === "TE" || p.pos === "FB") && p.routeKey !== "block");
  const snaps = firstSnaps().filter((x) => x.dateKey >= "2026-12-14");

  // Over a key that didn't ask for it: a key is made under it, and the count waits for it.
  let h;
  let chosen = null;
  for (const snap of snaps.slice(0, 20)) {
    h = await ownAtTheLine(snap);
    const own = h.app.state.analysis;
    if (backIn(h.app.state) && !(own.calls && own.calls.protection === "max")) {
      chosen = snap;
      break;
    }
  }
  assert.ok(chosen, "a snap with a back in a route, under a key that doesn't ask for max protect");
  {
    const { app, flow } = h;
    const s = app.state;
    const sc = app.scenario;
    const own = s.analysis;
    assert.ok(flow.act({ type: "maxProtect" }) && s.maxProtect);
    assert.deepEqual(s.callsMade.map(({ type, on }) => [type, on]), [["maxProtect", true]]);
    assert.ok(flow.keyPending() && !keyFits(s), "a key under his max protect is being made");
    const clock = s.playClock;
    for (let i = 0; i < s.snapCount; i++) flow.doSnap();
    assert.ok(s.phase === "presnap" && s.playClock === clock, "the football holds for it");
    await run(h, () => s.phase !== "presnap");
    assert.ok(keyFits(s) && s.keyUnderCalls && s.calledKey === own && s.analysis !== own, "graded by the key under his max protect; the snap's own kept as the called key");
    const fresh = analyzeSnap({ ...snapSetup(app.game, sc), playerEyes: false, callsMade: s.callsMade }, { variants: 8 });
    const key = s.snapInMotion && fresh.inMotion ? fresh.inMotion : fresh;
    assert.deepStrictEqual(structuredClone(s.analysis), structuredClone(key), "made under his options with max protect on");
    assert.ok(!(key.calls && key.calls.protection === "max"), "and it doesn't ask for max protect itself: he set it");
  }

  // Made and taken back: nothing changes, and nothing holds.
  {
    const h2 = await ownAtTheLine(chosen);
    const s = h2.app.state;
    const own = s.analysis;
    assert.ok(h2.flow.act({ type: "maxProtect" }) && h2.flow.act({ type: "maxProtect" }) && !s.maxProtect);
    assert.deepEqual(s.callsMade.map(({ type, on }) => [type, on]), [["maxProtect", true], ["maxProtect", false]]);
    assert.ok(!h2.flow.keyPending() && s.analysis === own && keyFits(s) && !s.keyUnderCalls, "the snap's own key is in force");
  }

  // Over a key that asked for it: his max protect changes nothing, however he leaves it, and nothing holds.
  {
    const snap = chosen;
    const asked = [];
    const keys = {
      analyze: async (setup) => {
        asked.push(setup);
        const a = analyzeSnap(setup, { variants: 8 });
        if (setup.callsMade) return a;
        const t = createSnap(setup);
        command(t, { type: "set" });
        return { ...a, calls: { mikeId: t.mikeId, slide: t.slide, protection: "max" } };
      },
    };
    const h3 = await ownAtTheLine(snap, { keys });
    const s = h3.app.state;
    const own = s.analysis;
    assert.equal(own.calls.protection, "max");
    const before = asked.length;
    for (const on of [true, false, true]) {
      assert.ok(h3.flow.act({ type: "maxProtect" }) && s.maxProtect === on);
      assert.ok(!h3.flow.keyPending() && s.analysis === own && keyFits(s) && !s.keyUnderCalls && asked.length === before, "no key is asked for, and the key in force is the one that asked");
    }
    for (let i = 0; i < s.snapCount; i++) h3.flow.doSnap();
    assert.ok(!h3.flow.keyPending(), "the count isn't held for a key");
    await run(h3, () => s.phase !== "presnap");
    assert.deepEqual([s.phase, s.analysis === own || s.analysis === own.inMotion, asked.length], ["live", true, before], "and snaps the ball on the key that asked");
  }

  // A key under it with no answer: no good answer after the call, graded as such.
  {
    const keys = { analyze: async (setup) => (setup.callsMade && setup.callsMade.some((c) => c.type === "maxProtect") ? { reads: [], bestId: null, clear: false, sackT: Infinity } : analyzeSnap(setup, { variants: 8 })) };
    const h4 = await ownAtTheLine(chosen, { keys });
    const s = h4.app.state;
    const own = s.analysis;
    assert.ok(h4.flow.act({ type: "maxProtect" }));
    await run(h4, () => !h4.flow.keyPending(), 600);
    assert.ok(keyFits(s) && s.keyUnderCalls && s.calledKey === own && answerReads(s).length === 0, "no answer under his max protect");
    for (let i = 0; i < s.snapCount; i++) h4.flow.doSnap();
    await run(h4, () => h4.app.recorded, 60 * 20);
    const g = h4.app.lastEntry.grade;
    assert.ok(g.best && g.best.none, "the card's no good answer");
    assert.ok(g.play <= g.ceiling + 1e-9);
  }
});

test("a game with its own options: a key under his calls with no answer stays an empty key (the card's, the grade's and the no-pick rule's 'no good answer'), and the snap stands", async () => {
  let replaces = 0;
  let empty = false;
  const snap = firstSnaps().find((x) => x.dateKey >= "2026-12-15");
  const keys = { analyze: async (setup) => (empty && setup.callsMade && setup.callsMade.length ? { reads: [], bestId: null, clear: false, sackT: Infinity } : analyzeSnap(setup, { variants: 8 })), replace: async () => (replaces++, null) };
  const h = await ownAtTheLine(snap, { keys });
  const { app, flow } = h;
  const s = app.state;
  const sc = app.scenario;
  const own = s.analysis;
  empty = true;
  assert.ok(flow.act({ type: "kill" }));
  await run(h, () => !flow.keyPending(), 600);
  assert.ok(keyFits(s) && s.keyUnderCalls && s.analysis !== own && s.calledKey === own);
  assert.equal(answerReads(s).length, 0, "no answer after the call");
  assert.ok(app.scenario === sc && !sc.replaced && replaces === 0 && sc.analysis === own, "and the snap is the one he was at the line of, with its own key kept");
});

test("a game with its own options, started on a snap before its key is in: the football holds for the key; a call made meanwhile is keyed once it lands, and the snap's own key is kept as the best possible", async () => {
  for (const call of [null, { type: "kill" }]) {
    const snap = firstSnaps().find((x) => x.dateKey >= "2026-12-16");
    const land = [];
    const asked = [];
    const keys = { analyze: (setup) => (asked.push(setup), new Promise((resolve) => land.push(() => resolve(analyzeSnap(setup, { variants: 8 }))))) };
    // (As first person does with its verdict: the first snap is known to keep its place, so it starts unkeyed.)
    const ui = new Proxy({}, { get: (_, k) => (k === "radio" ? ui : k === "gameReady" ? (game) => (game.keyed = [true]) : () => {}) });
    const h = await flowFor({ daily: snap.day, dateKey: snap.dateKey, book: snap.book, gameOptions: { snapOptions: OWN }, keys, ui });
    const { app, flow } = h;
    const frame = () => (h.clock.advance(1000 * DT), flow.tick(DT, h.clock.now()), flow.pumpEvents());
    for (let i = 0; i < 60 * 40 && !(app.flow && app.flow.stage === "line"); i++) (app.huddle && flow.skipAhead(), frame());
    const s = app.state;
    const sc = app.scenario;
    assert.ok(s && !s.analysis && asked.length === 1 && !asked[0].callsMade, "at the line with its key still being made");
    // Something he does at the line (his slide; or a kill) finds no key yet: the football holds.
    assert.ok(flow.act(call || { type: "slide", value: -s.slide }));
    assert.ok(flow.keyPending(), "the football holds for the snap's own key");
    for (let i = 0; i < s.snapCount; i++) flow.doSnap();
    const held = [s.t, s.playClock];
    for (let i = 0; i < 120; i++) frame();
    assert.deepEqual([s.phase, s.t, s.playClock], ["presnap", ...held], "nothing moves");
    assert.equal(asked.length, 1, "and no second key is asked for until the first is in");
    land[0]();
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    const own = sc.analysis;
    assert.ok(own && own.bestId, "the snap's own key landed");
    if (call) {
      assert.ok(flow.keyPending() && asked.length === 2 && asked[1].callsMade.length === 1 && asked[1].protectionCalls && asked[1].playerEyes === false, "then the key under his kill is asked for, under his options");
      assert.ok(!keyFits(s), "the snap's own key is not put in force over his call");
      land[1]();
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
      assert.ok(!flow.keyPending() && keyFits(s) && s.keyUnderCalls && s.calledKey === own && s.analysis !== own);
    } else {
      assert.ok(!flow.keyPending() && s.analysis === own && keyFits(s) && !s.keyUnderCalls && asked.length === 1, "with no play call, it is the key in force");
    }
    for (let i = 0; i < 360 && s.phase === "presnap"; i++) frame();
    assert.equal(s.phase, "live", "and the count he pressed while it was out snaps the ball");
  }
});

test("the no-pick rule in a game with its own options is the main game's: the answers of a key that fits and passes the tests, where the card keeps their worth; a key that doesn't fit, or fails them, protects nothing", () => {
  let kept = 0;
  for (const { setup, sc } of firstSnaps().slice(0, 12)) {
    const rd = sc.analysis.reads[0];
    const press = (s, d = 0) => ((s.throwInfo = { targetId: rd.id, t: rd.idealT + d, commandT: rd.idealT + d }), noPickFor(s));
    const s = createSnap({ ...setup, ...OWN, noPickOnRightRead: true });
    s.analysis = sc.analysis;
    assert.equal(press(s), keepsWorth(s, s.analysis, rd, rd.idealT), "on his moment: protected as the card keeps it");
    if (press(s)) kept++;
    // A key that no longer fits the play he ran: he killed it and no key under the kill is in.
    command(s, { type: "set" });
    assert.ok(command(s, { type: "kill" }) && !keyFits(s));
    assert.equal(press(s), false, "after a kill the old key's man is not protected");
    // His protection doesn't unfit it.
    const t = createSnap({ ...setup, ...OWN, noPickOnRightRead: true });
    t.analysis = sc.analysis;
    command(t, { type: "set" });
    command(t, { type: "slide", value: -t.slide });
    assert.ok(keyFits(t) && t.callsMade.length === 0, "his slide leaves the key in force");
    assert.equal(press(t), keepsWorth(t, t.analysis, rd, rd.idealT));
    // A key that fails the tests (beaten, as a snap's own key can't be).
    const u = createSnap({ ...setup, ...OWN, noPickOnRightRead: true });
    u.analysis = { ...sc.analysis, beaten: true };
    assert.ok(keyFits(u) && answerReads(u).length === 0);
    assert.equal(press(u), false, "a key with no answer protects nothing");
  }
  assert.ok(kept > 0);
});

// Snaps whose key under first person's options fails the Daily's tests, pinned
// in scripts/qb-sim/test-pins.json. Re-pin if a redraw moves them:
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-sim/find-test-pins.mjs failsUnderOptions
const FAILS_UNDER_OPTIONS = JSON.parse(fs.readFileSync(new URL("./qb-sim/test-pins.json", import.meta.url), "utf8")).failsUnderOptions;

test("a game with its own options: a Daily snap whose key under them fails the Daily's tests is replaced, the replacement passes them under the same options, and it is the same replacement every time", { timeout: 600000 }, () => {
  let found = 0;
  for (const [dateKey, book, index] of FAILS_UNDER_OPTIONS) {
    const daily = createGame("daily", KNOBS, { dateKey, playbook: book, terminology: "book" });
    const game = createGame("daily", KNOBS, { dateKey, playbook: book, terminology: "book", snapOptions: OWN, prebuilt: { scenarios: daily.scenarios.map((x) => ({ ...x, analysis: null })), weather: daily.weather } });
    const key = analyzeSnap({ ...snapSetup(game, game.scenarios[index]), playerEyes: false }, { variants: 8 });
    if (keyHasAnswer(key)) continue;
    found++;
    assert.ok(key && key.bestId, `${dateKey} ${book} snap ${index + 1}: a key with a best read that fails the tests (beaten ${!!key.beaten}, worth ${key.reads[0].value.toFixed(2)}, caught ${key.reads[0].comp.toFixed(2)}): kept until now, replaced from here`);
    const rep = replaceSnap(game, index, OWN);
    assert.ok(keyHasAnswer(rep.analysis), `${dateKey} ${book} snap ${index + 1}: the replacement's key passes the same tests (worth ${rep.analysis.reads[0].value.toFixed(2)}, caught ${rep.analysis.reads[0].comp.toFixed(2)}, beaten ${!!rep.analysis.beaten})`);
    const again = replaceSnap(game, index, OWN);
    assert.deepStrictEqual(structuredClone(again), structuredClone(rep), "drawn again, the same snap");
    assert.ok(game.scenarios.every((x, i) => i === index || x.concept !== rep.concept), "and it repeats no concept of that Daily");
  }
  assert.ok(found >= 2, `${found} of ${FAILS_UNDER_OPTIONS.length} pinned snaps still fail under the options: find them again`);
});

test("a kill or an audible clears the mark of an earlier bust; a late kill can still bust", () => {
  const setup = { seed: 5, knobs: { ...KNOBS, crowdNoise: 20 }, los: 40, ballX: 26.67, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "smash", kill: "stick", coverage: "cover3", auto: true };
  for (const cmd of [{ type: "kill" }, { type: "audible", concept: "mesh" }]) {
    const s = createSnap({ ...setup, playClock: 20 });
    command(s, { type: "set" });
    command(s, { type: "dummy" });
    assert.ok(s.busted, "the dummy call busted a man");
    assert.ok(command(s, cmd));
    assert.ok(!s.busted && !s.bustWhy && !s.offense.some((p) => p.busted));
  }
  const s = createSnap({ ...setup, knobs: { ...KNOBS, bustRate: 3 }, playClock: 20 });
  command(s, { type: "set" });
  s.playClock = 2;
  command(s, { type: "kill" });
  assert.ok(s.busted && s.byId[s.busted].busted);
});

test("a quarterback still running past the line at the play's time limit has scrambled, not been sacked", () => {
  const setup = { seed: 5, knobs: KNOBS, los: 30, ballX: 26.67, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "smash", kill: "stick", coverage: "cover3", auto: true, scramble: true };
  const end = (ahead) => {
    const s = createSnap(setup);
    command(s, { type: "snap" });
    for (let i = 0; i < 90; i++) step(s);
    if (ahead) {
      s.scramble = { t0: s.t, dir: 1, pressure: "clean", ttc: 3 };
      s.qb.y = s.los + 20;
      s.qbRunner = true;
    }
    s.t = 9.01;
    step(s);
    return s.result;
  };
  const ran = end(true);
  assert.equal(ran.kind, "scramble");
  assert.ok(ran.yards > 15);
  assert.equal(end(false).kind, "sack");
});
