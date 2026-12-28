// Headless tests for the ball's way through a Playbook Designer play: handoffs,
// pitches and laterals, option reads, RPOs, the flags they can draw, and loose balls.
import test from "node:test";
import assert from "node:assert/strict";

import { COVERAGES } from "../qb/js/sim/defense.js";
import { clonePlay, createBlankPlay, mirrorPlay, parsePlay, QB_DEPTH, serializePlay, starterPlays } from "../playbook/js/sim/schema.js";
import { checkPlayLegality } from "../playbook/js/sim/nfl-rules.js";
import { createSandboxPlay, DT, runSandboxPlay, stepSandboxPlay } from "../playbook/js/sim/runner.js";
import { addStep, changeTo, describeBall, dropDot, hasSteps, holdersOf, isStep, MAX_STEPS, mirrorRead, nearestOn, passOf, pointOn, READS, redrawerOf, removeStep, rpoOf, sendTo, setMode, setRead, spotOf, stepsOf, tidySteps } from "../playbook/js/sim/ball-steps.js";
import { troubleWith } from "../playbook/js/sim/option-check.js";
import { whatHeSaw, whyIncomplete } from "../playbook/js/app/film-words.js";
import { giveBall, isOut, joinReads, matchPlayType, readFirst, setReads, setRpo } from "../playbook/js/app/assign.js";

const NAMES = ["Flea Flicker", "Hook and Ladder", "Zone Read", "Speed Option", "RPO"];
const starter = (name) => clonePlay(starterPlays().find((p) => p.name.includes(name)));
const idOf = (spec, label) => spec.players.find((p) => p.label === label).id;
const saved = (spec) => parsePlay(serializePlay(spec));

// Every coverage, n snaps of each.
function snaps(spec, n, options = {}) {
  const out = [];
  for (const coverage of Object.keys(COVERAGES)) {
    for (let i = 0; i < n; i++) out.push({ coverage, ...runSandboxPlay(spec, { seed: 7 + i * 101, coverage, ...options }) });
  }
  return out;
}
const kinds = (run) => (run.way?.log || []).map((e) => e.kind);
const mean = (runs) => runs.reduce((sum, r) => sum + r.result.yards, 0) / runs.length;

test("Starters: the five trick and option plays are legal, say what the ball does, and survive saving and mirroring", () => {
  const lines = {
    "Flea Flicker": "Snap to QB, hand to RB, pitch to QB, throw",
    "Hook and Ladder": "Snap to QB, throw to X, lateral to H",
    "Zone Read": "Snap to QB, hand to RB, or keep",
    "Speed Option": "Snap to QB, pitch to RB, or keep",
    RPO: "Snap to QB, hand to RB, or throw to H",
  };
  for (const name of NAMES) {
    const play = starter(name);
    assert.equal(describeBall(play), lines[name]);
    const { legal, warnings } = checkPlayLegality(play);
    assert.ok(legal && !warnings.some((w) => /lateral|forward/i.test(w.summary || w.message || "")), name);
    assert.deepEqual(saved(play), play, `${name} is the same after saving`);
    assert.deepEqual(tidySteps(clonePlay(play)), [], `${name} has no step that nobody reaches`);
    const mirrored = mirrorPlay(play);
    assert.ok(checkPlayLegality(mirrored).legal);
    for (const s of play.ballGraph.nodes.filter((n) => n.read)) {
      assert.equal(mirrored.ballGraph.nodes.find((n) => n.id === s.id).read, mirrorRead(s.read));
    }
    assert.deepEqual(mirrorPlay(mirrored).ballGraph, play.ballGraph);
  }
});

test("Old plays: a transfer from before there were steps is kept in the file and changes nothing", () => {
  for (const play of starterPlays().slice(0, 6)) {
    assert.equal(hasSteps(play), false);
    const old = clonePlay(play);
    old.ballGraph.nodes.push({ id: "n_old", kind: "transfer", actorId: "p5", toId: "p6" });
    assert.equal(hasSteps(old), false);
    const options = { seed: 77, coverage: "cover3" };
    assert.deepEqual(runSandboxPlay(old, options).result, runSandboxPlay(play, options).result);
    assert.equal(runSandboxPlay(play, options).way, undefined);
  }
});

test("Building: a hook and ladder on a new pass, a reverse and a triple option on a run, each with one step at a time", () => {
  const pass = createBlankPlay();
  const x = idOf(pass, "X");
  const h = idOf(pass, "H");
  const line = [pass.players.find((p) => p.id === x).align, ...pass.assignments[x].route.pts];
  const { step } = addStep(pass, { actorId: x, toId: h, at: line.length - 1 });
  readFirst(pass, x);
  assert.equal(describeBall(pass), "Snap to QB, throw to X, lateral to H");
  assert.equal(pass.playType, "pass");
  assert.equal(troubleWith(pass, step), null, "H is brought to where the lateral happens");
  assert.equal(passOf(pass).reads[0], x);

  const run = starter("Inside Zone Right");
  addStep(run, { actorId: idOf(run, "RB"), toId: idOf(run, "Z"), at: 1 });
  assert.match(describeBall(run), /^Snap to QB, hand to RB, (hand|pitch) to Z$/, "the plain handoff is written out ahead of it");
  assert.ok(!troubleWith(run, stepsOf(run).before[1]));

  const option = starter("Zone Read");
  const added = addStep(option, { actorId: "p5", toId: idOf(option, "H"), at: 2 });
  setRead(option, added.step, "cornerL");
  assert.equal(describeBall(option), "Snap to QB, hand to RB, or pitch to H, or keep");
  for (const play of [pass, run, option]) assert.ok(checkPlayLegality(saved(play)).legal);
});

test("Building: a second way for the man who took the snap makes the first a read, and nobody gives away a ball he has not got", () => {
  const play = starter("Inside Zone Right");
  const { read } = addStep(play, { actorId: "p5", toId: idOf(play, "H"), at: 0 });
  assert.equal(read, true);
  const [first] = stepsOf(play).before;
  assert.ok(first.read in READS);
  assert.ok(play.assignments.p5.run.pts.length, "he has somewhere to run when he keeps it");

  assert.equal(addStep(play, { actorId: idOf(play, "X"), toId: "p6", at: 0 }), null);
  assert.equal(addStep(play, { actorId: "p5", toId: "p5", at: 0 }), null);

  const long = starter("Inside Zone Right");
  let from = "p6";
  for (let i = 0; i < 12; i++) {
    const to = from === "p6" ? "p8" : "p6";
    addStep(long, { actorId: from, toId: to, at: 1 });
    from = to;
  }
  assert.ok(stepsOf(long).before.length <= MAX_STEPS);
  assert.ok(runSandboxPlay(saved(long), { seed: 3, coverage: "cover3" }).result);
});

test("Building: a pitch with a read becomes an option from any formation, to the side of the man he reads", () => {
  const shape = (options, key, toLabel = "RB", readFirst = false) => {
    const play = createBlankPlay(options);
    const { step } = addStep(play, { actorId: "p5", toId: idOf(play, toLabel), at: 0 });
    if (readFirst) setRead(play, step, key);
    setMode(play, step, "pitch");
    if (!readFirst) setRead(play, step, key);
    return { play, step };
  };
  for (const [options, key, to] of [[{}, "endL"], [{}, "endR"], [{ snapKind: "under" }, "endL"], [{ snapKind: "pistol" }, "endR"], [{ personnel: "21" }, "endL"], [{}, "lbM"], [{}, "endL", "H"], [{}, "endR", "Z"]]) {
    const { play, step } = shape(options, key, to);
    const name = `${JSON.stringify(options)} ${key} ${to || "RB"}`;
    assert.equal(troubleWith(play, step), null, name);
    assert.ok(checkPlayLegality(play).legal, name);
    if (key !== "lbM") assert.equal(Math.sign(play.assignments.p5.run.pts[1].dx), key.endsWith("L") ? -1 : 1, name);
    const first = snaps(saved(play), 5).map((r) => r.way.log[0]).filter(Boolean);
    const took = (what) => first.filter((e) => e.read?.took === what);
    const pitched = (list) => list.filter((e) => e.kind === "pitch").length / list.length;
    assert.ok(pitched(took("keep")) > 0.8 && pitched(took("give")) < 0.2, `${name}: pitched ${pitched(took("keep"))} and ${pitched(took("give"))}`);
  }
  assert.deepEqual(shape({}, "endL", "RB", true).play.assignments, shape({}, "endL").play.assignments, "in either order");

  // Reading the other end turns it round, and handing it off puts him back.
  const { play, step } = shape({}, "endL");
  setRead(play, step, "endR");
  assert.deepEqual(play.assignments, shape({}, "endR").play.assignments);
  setMode(play, step, "handoff");
  assert.equal(step.at, 0);
  assert.equal(troubleWith(play, step), null);
  const { pts } = play.assignments.p6.run;
  assert.ok(play.assignments.p5.run.pts[2].dx * pts[pts.length - 1].dx < 0, "he keeps it away from the runner");
});

test("Building: paths drawn as an option are kept, and only a mark at his feet moves", () => {
  const play = createBlankPlay();
  const { step } = addStep(play, { actorId: "p5", toId: "p6", at: 0 });
  const run = (dots) => ({ role: "runner", run: { pts: dots.map(([dx, dy]) => ({ dx, dy })) } });
  play.assignments.p5 = run([[4, -3.5], [6, 2], [7, 11]]);
  play.assignments.p6 = run([[4, -6], [9, -5], [11, 9]]);
  const drawn = clonePlay(play.assignments);
  setMode(play, step, "pitch");
  setRead(play, step, "endR");
  assert.deepEqual(play.assignments, drawn);
  assert.ok(step.at >= 0.5 && pointOn([{ dx: 0, dy: -5 }, ...drawn.p5.run.pts], step.at).dy <= -1, `the mark is at ${step.at}`);
  const { at } = step;
  setRead(play, step, "lbR");
  assert.equal(step.at, at);
});

test("Building: a triple option pitches the second man whatever order it is put together in", () => {
  const orders = {
    "each man and then his read": (play, give, FB, RB) => {
      setRead(play, give(FB), "endL");
      setRead(play, give(RB), "lbL");
    },
    "both men and then the reads": (play, give, FB, RB) => {
      const [first, second] = [give(FB), give(RB)];
      setRead(play, first, "endL");
      setRead(play, second, "lbL");
    },
    "the last read first": (play, give, FB, RB) => {
      const [first, second] = [give(FB), give(RB)];
      setRead(play, second, "lbL");
      setRead(play, first, "endL");
    },
  };
  const made = Object.values(orders).map((build) => {
    const play = createBlankPlay({ personnel: "21" });
    build(play, (toId) => addStep(play, { actorId: "p5", toId, at: 0 }).step, idOf(play, "FB"), idOf(play, "RB"));
    return play;
  });
  const [play] = made;
  assert.equal(describeBall(play), "Snap to QB, hand to FB, or pitch to RB, or keep");
  for (const [i, name] of Object.keys(orders).entries()) assert.deepEqual([made[i].assignments, made[i].ballGraph], [play.assignments, play.ballGraph], name);
  for (const step of stepsOf(play).before) assert.equal(troubleWith(play, step), null);

  const runs = snaps(saved(play), 10);
  const ends = { give: 0, keep: 0, pitch: 0 };
  for (const run of runs) {
    const k = kinds(run);
    ends[k.includes("handoff") ? "give" : k.includes("pitch") ? "pitch" : "keep"] += 1;
  }
  for (const [what, n] of Object.entries(ends)) assert.ok(n > runs.length * 0.12, `${what} ${n} of ${runs.length}`);

  const backwards = createBlankPlay({ personnel: "21" });
  const first = addStep(backwards, { actorId: "p5", toId: idOf(backwards, "RB"), at: 0 }).step;
  const second = addStep(backwards, { actorId: "p5", toId: idOf(backwards, "FB"), at: 0 }).step;
  setRead(backwards, first, "endL");
  setRead(backwards, second, "lbL");
  assert.equal(describeBall(backwards), "Snap to QB, hand to RB, or pitch to FB, or keep");
  assert.ok(snaps(backwards, 5).filter((r) => kinds(r).includes("pitch")).length > 8);
});

test("Building: a read keeps a path somebody drew, says what is wrong with it, and draws another only when asked", () => {
  const play = createBlankPlay();
  const { step } = addStep(play, { actorId: "p5", toId: "p6", at: 0 });
  const pts = [{ dx: -6, dy: -5 }, { dx: -12, dy: -2 }, { dx: -14, dy: 9 }];
  play.assignments.p6 = { role: "runner", run: { pts } };
  setMode(play, step, "pitch");
  setRead(play, step, "endR");
  assert.deepEqual(play.assignments.p6.run.pts, pts);
  assert.match(troubleWith(play, step).text, /RB's path goes left/);
  assert.deepEqual(saved(play), play);
  setRead(play, step, "endL");
  assert.deepEqual(play.assignments.p6.run.pts, pts);
  assert.equal(troubleWith(play, step), null, "it works the way he drew it");

  setRead(play, step, "endR");
  sendTo(play, step);
  assert.notDeepEqual(play.assignments.p6.run.pts, pts);
  assert.equal(troubleWith(play, step), null);
  setRead(play, step, "endL");
  assert.equal(troubleWith(play, step), null, "and a path the page drew turns round with the read");
});

test("Building: a path the page drew is still the page's after saving and mirroring, and one from before it said so is somebody's own", () => {
  const play = createBlankPlay();
  const { step } = addStep(play, { actorId: "p5", toId: "p6", at: 0 });
  setMode(play, step, "pitch");
  setRead(play, step, "endL");
  assert.equal(play.assignments.p6.run.auto, true);
  assert.deepEqual(saved(play), play);
  const other = saved(mirrorPlay(play));
  const before = JSON.stringify(other.assignments.p6);
  setRead(other, stepsOf(other).before[0], "endL");
  assert.notEqual(JSON.stringify(other.assignments.p6), before);

  const old = saved(play);
  delete old.assignments.p6.run.auto;
  const kept = clonePlay(old.assignments.p6);
  setRead(old, stepsOf(old).before[0], "endR");
  assert.deepEqual(old.assignments.p6, kept);
});

test("Options: handing it off or pitching it to a second man is no better a call than the best option play here", () => {
  const best = Math.max(...["Zone Read", "Speed Option", "RPO"].map((name) => mean(snaps(starter(name), 20))));
  for (const [options, toLabel, key] of [[{}, "H", "endL"], [{}, "H", "endR"], [{ snapKind: "under" }, "H", "endL"], [{ snapKind: "pistol" }, "H", "endR"]]) {
    const play = createBlankPlay(options);
    const { step } = addStep(play, { actorId: "p5", toId: "p6", at: 0 });
    setRead(play, step, key);
    addStep(play, { actorId: "p5", toId: idOf(play, toLabel), at: 0 });
    const yards = mean(snaps(play, 20));
    assert.ok(yards < best, `${JSON.stringify(options)} ${key}: ${yards.toFixed(1)} yards, and the best option play ${best.toFixed(1)}`);
  }
});

test("Options: any of them can become a pass, and the quarterback runs to the pitch, or keeps it, and then throws", () => {
  const asPass = (play) => {
    play.playType = "pass";
    matchPlayType(play);
    return play;
  };
  for (const label of ["RB", "H"]) {
    const play = createBlankPlay();
    const { step } = addStep(play, { actorId: "p5", toId: idOf(play, label), at: 0 });
    setMode(play, step, "pitch");
    setRead(play, step, "endL");
    asPass(play);
    assert.equal(describeBall(play), `Snap to QB, pitch to ${label}, throw`);
    assert.ok(snaps(saved(play), 3).every((r) => r.result), label);
  }
  for (const name of ["Inside Zone Right", "Zone Read", "Speed Option"]) assert.ok(snaps(asPass(starter(name)), 5).every((r) => r.result), `nobody is out for a pass on ${name}`);
  const rpo = asPass(starter("RPO"));
  assert.ok(passOf(rpo).reads.length);
  assert.ok(snaps(saved(rpo), 3).some((r) => ["complete", "incomplete"].includes(r.result.kind)));
});

test("Building: giving it to the same man again moves the spot and adds nothing", () => {
  const play = starter("Speed Option");
  const before = clonePlay(play);
  assert.equal(addStep(play, { actorId: "p5", toId: "p6", at: 0 }).same, true);
  assert.deepEqual(play, before);
  addStep(play, { actorId: "p5", toId: "p6", at: 1 });
  assert.deepEqual(stepsOf(play).before.map((s) => s.at), [1]);

  const run = starter("Inside Zone Right");
  addStep(run, { actorId: "p5", toId: "p6", at: 0 });
  assert.equal(describeBall(run), "Snap to QB, hand to RB");

  // Once it has come back to him he can give it to that man a second time.
  const flea = starter("Flea Flicker");
  addStep(flea, { actorId: "p5", toId: "p6", at: 0 });
  assert.equal(stepsOf(flea).before.filter((s) => s.toId === "p6").length, 2);
});

test("Changing: taking a step out takes out those that hung on it, and dots coming off a path keep the spots on it", () => {
  const flea = starter("Flea Flicker");
  removeStep(flea, stepsOf(flea).before[0].id);
  matchPlayType(flea);
  assert.equal(hasSteps(flea), false);
  assert.ok(checkPlayLegality(flea).legal);

  const hook = starter("Hook and Ladder");
  const [lateral] = stepsOf(hook).after;
  changeTo(hook, lateral, idOf(hook, "Y"));
  assert.equal(describeBall(hook), "Snap to QB, throw to X, lateral to Y");
  assert.equal(troubleWith(hook, lateral), null);
  const { pts } = hook.assignments[lateral.actorId].route;
  while (pts.length > 1) {
    pts.pop();
    dropDot(hook, lateral.actorId, pts.length);
  }
  assert.ok(lateral.at <= pts.length);
  hook.assignments[lateral.actorId] = { role: "block", block: { kind: "passPro", dir: 0 } };
  assert.equal(tidySteps(hook).length, 1, "a man with no route catches nothing to lateral");
});

test("Changing: a spot on a path is found from where the pointer is, and sticks to a dot close by", () => {
  const line = [{ dx: 0, dy: 0 }, { dx: 0, dy: 10 }, { dx: 10, dy: 10 }];
  assert.deepEqual(nearestOn(line, 0.4, 5), { at: 0.5, d: 0.4 });
  assert.equal(nearestOn(line, 0.2, 9.6).at, 1);
  assert.equal(nearestOn(line, 30, 10).at, 2);
  assert.deepEqual(pointOn(line, 1.5), { dx: 5, dy: 10 });
});

test("Reads: a man given a route is looked for, and one whose read was turned off stays off", () => {
  const play = starter("Zone Read");
  play.playType = "pass";
  matchPlayType(play);
  const x = idOf(play, "X");
  const slant = (id) => {
    const out = isOut(play, id);
    play.assignments[id] = { role: "route", route: { releaseDelay: 0, pts: [{ dx: -9, dy: 4, pace: 1, action: "run" }] } };
    joinReads(play, id, out);
  };
  slant(x);
  assert.deepEqual(passOf(play).reads, [x]);
  setReads(play, []);
  slant(x);
  assert.deepEqual(passOf(play).reads, []);
});

test("Building: the quarterback goes to the side of the man he reads, wherever the first back's path goes", () => {
  const line = (dx) => ({ role: "runner", run: { pts: [{ dx, dy: -3 }, { dx: dx * 2, dy: 1 }, { dx: dx * 2.5, dy: 8 }] } });
  const goes = (play) => Math.sign(play.assignments.p5.run.pts.at(-1).dx);
  const triple = (dive, drawFirst) => {
    const play = createBlankPlay({ personnel: "21" });
    const [rb, fb] = [idOf(play, "RB"), idOf(play, "FB")];
    if (drawFirst) play.assignments[rb] = line(dive);
    const first = addStep(play, { actorId: "p5", toId: rb, at: 0 }).step;
    setRead(play, first, "endL");
    const second = addStep(play, { actorId: "p5", toId: fb, at: 0 }).step;
    if (!drawFirst) play.assignments[rb] = line(dive);
    setRead(play, second, "lbL");
    return { play, first, second, rb };
  };
  for (const dive of [-2, 2]) for (const drawFirst of [true, false]) {
    const name = `dive to ${dive}, drawn ${drawFirst ? "first" : "after"}`;
    const { play, first, second, rb } = triple(dive, drawFirst);
    assert.equal(goes(play), -1, name);
    assert.deepEqual([first, second].map((s) => troubleWith(play, s)), [null, null], name);
    assert.deepEqual(play.assignments[rb], line(dive), "the drawn dive is kept");
    setRead(play, first, "endR");
    setRead(play, second, "lbR");
    assert.equal(goes(play), 1, `${name}, turned round`);
  }

  // Two reads on different sides can't both be right, so the page offers the other man.
  const { play, first, second } = triple(-2, true);
  setRead(play, second, "lbR");
  const trouble = troubleWith(play, second);
  assert.deepEqual([trouble.kind, trouble.read], ["read", "lbL"]);
  assert.match(trouble.text, /^QB goes left, away from the right linebacker he reads/);
  setRead(play, second, trouble.read);
  assert.deepEqual([first, second].map((s) => troubleWith(play, s)), [null, null]);
  setRead(play, first, null);
  assert.match(troubleWith(play, second).text, /^QB always gives it to RB first/);

  // His own path is his to draw, and the page says when it runs away from the read.
  const own = createBlankPlay();
  const { step } = addStep(own, { actorId: "p5", toId: "p6", at: 0 });
  own.assignments.p5 = line(3);
  setRead(own, step, "endL");
  assert.deepEqual(own.assignments.p5, line(3));
  assert.match(troubleWith(own, step).text, /^QB goes right, away from the left end he reads/);
  sendTo(own, step);
  assert.equal(troubleWith(own, step), null);
  assert.equal(goes(own), -1);
});

test("Building: bringing a man to the pitch moves him and keeps the path the quarterback was drawn, on either side", () => {
  for (const side of [1, -1]) for (const snapKind of ["gun", "under"]) for (const mine of [false, true]) {
    const play = createBlankPlay({ personnel: "21", snapKind });
    const fb = idOf(play, "FB");
    const [away, over] = side > 0 ? ["L", "right"] : ["R", "left"];
    const { step: first } = addStep(play, { actorId: "p5", toId: "p6", at: 0 });
    setRead(play, first, `end${away}`);
    const { step } = addStep(play, { actorId: "p5", toId: fb, at: 1 });
    setRead(play, step, `lb${away}`);
    const dive = [{ dx: -side, dy: 1 }, { dx: -3 * side, dy: 7 }];
    if (mine) play.assignments.p6 = { role: "runner", run: { pts: dive } };
    const drawn = [{ dx: 3 * side, dy: -4 }, { dx: 6 * side, dy: -2 }, { dx: 8 * side, dy: 6 }];
    play.assignments.p5 = { role: "runner", run: { pts: drawn } };
    const was = play.assignments[fb].run.pts;
    assert.match(troubleWith(play, step).text, /^FB only gets within \d+ yards/);

    sendTo(play, step);
    const name = `${over} from ${snapKind}${mine ? ", with RB's path drawn too" : ""}`;
    assert.deepEqual(play.assignments.p5, { role: "runner", run: { pts: drawn } }, name);
    if (mine) assert.deepEqual(play.assignments.p6.run.pts, dive, name);
    assert.notDeepEqual(play.assignments[fb].run.pts, was, name);
    assert.ok(play.assignments[fb].run.pts.every((pt) => pt.dx * side > 6), `${name}: he goes outside him`);
    assert.match(troubleWith(play, step).text, new RegExp(`^QB goes ${over}, away from`), `${name}: what is left is who he reads`);
    setRead(play, first, `end${away === "L" ? "R" : "L"}`);
    setRead(play, step, `lb${away === "L" ? "R" : "L"}`);
    if (troubleWith(play, first)?.kind === "far") sendTo(play, first);
    assert.deepEqual([first, step].map((s) => troubleWith(play, s)), [null, null], name);
    assert.deepEqual(play.assignments.p5, { role: "runner", run: { pts: drawn } }, `${name}: and still his path`);
  }
});

// A triple option from New Play with the quarterback's path drawn by hand.
function tripleTo(label, side, drawn, options = { personnel: "21" }) {
  const play = createBlankPlay(options);
  const id = idOf(play, label);
  const end = side > 0 ? "R" : "L";
  const { step: first } = addStep(play, { actorId: "p5", toId: "p6", at: 0 });
  const { step } = addStep(play, { actorId: "p5", toId: id, at: 1 });
  setRead(play, first, `end${end}`);
  setRead(play, step, `lb${end}`);
  if (drawn) {
    play.assignments.p5 = { role: "runner", run: { pts: drawn.map(([dx, dy]) => ({ dx: dx * side, dy })) } };
    sendTo(play, step);
  }
  return { play, step, id };
}
const QB_PATHS = {
  "wide and flat": [[4, -5], [8, -3], [10, 7]],
  bent: [[3, -4], [6, -2], [8, 6]],
  tight: [[2.5, -3.6], [4, -1], [5, 7]],
};
const CANT = ["ahead", "inside", "far", "missed"];
const lastTo = (runs, id) => runs.map((r) => r.way.log.filter((e) => e.toId === id && ["pitch", "keep"].includes(e.kind)).pop()).filter(Boolean);

test("Options: the last man gets the pitch when the quarterback's path was drawn by hand, on either side", () => {
  for (const side of [1, -1]) for (const [shape, drawn] of Object.entries(QB_PATHS)) for (const his of [false, true]) {
    const { play, step, id } = tripleTo("FB", side, drawn);
    if (his) {
      play.assignments[id] = { role: "runner", run: { pts: [[10, -5], [12, 1], [12, 10]].map(([dx, dy]) => ({ dx: dx * side, dy })) } };
      delete step.toAt;
    }
    const name = `${shape}, ${side > 0 ? "right" : "left"}${his ? ", and FB's path too" : ""}`;
    const ends = lastTo(snaps(play, 6), id);
    const got = ends.filter((e) => e.kind === "pitch").length;
    const cant = ends.filter((e) => CANT.includes(e.why)).length;
    assert.ok(got > ends.length * 0.3 && cant < got * 0.3, `${name}: ${got} pitches, ${cant} he could not make, of ${ends.length}`);
  }
});

test("Options: only next to a path drawn by hand does the pitch man leave his own to stay behind the quarterback", () => {
  const trails = (play) => runSandboxPlay(play, { seed: 5, coverage: "cover3" }).way.steps.map((s) => !!s.trails);
  assert.deepEqual(trails(tripleTo("FB", 1, null).play), [false, false]);
  assert.deepEqual(trails(starter("Speed Option")), [false]);
  assert.deepEqual(trails(tripleTo("FB", 1, QB_PATHS.bent).play), [false, true]);
});

test("Options: a man who starts too far away for the pitch is said to be, before the snap and on the film", () => {
  const { play, step, id } = tripleTo("H", 1, QB_PATHS.bent, {});
  const h = play.players.find((p) => p.id === id);
  h.align.dx = -8;
  assert.equal(troubleWith(play, step), null, "from the slot he just makes it");
  h.align.dx = -12;
  sendTo(play, step);
  assert.match(troubleWith(play, step).text, /^H starts too far away to get outside QB in time, so QB will mostly keep it/);
  const runs = snaps(play, 6);
  const ends = lastTo(runs, id);
  assert.ok(ends.filter((e) => e.kind === "pitch").length < ends.length * 0.2);
  const words = runs.filter((r) => r.way.log.some((e) => e.toId === id && e.why === "inside")).map((r) => whatHeSaw(r, r.result).map(([, text]) => text).join(" "));
  assert.ok(words.length > 5 && words.every((w) => w.includes("because H had not got outside him yet")), words[0]);
  h.align.dx = 8;
  sendTo(play, step);
  assert.equal(troubleWith(play, step), null, "nor from the side it goes to");
});

// An option from New Play with nothing drawn. Switching the snap, as the page does it,
// moves the quarterback and leaves everybody else where he was.
function undrawn(label, side, { from, snapKind, dive }) {
  const play = createBlankPlay({ snapKind: from });
  const end = side > 0 ? "R" : "L";
  const pitch = () => {
    if (dive) setRead(play, addStep(play, { actorId: "p5", toId: idOf(play, dive), at: 0 }).step, `end${end}`);
    const { step } = addStep(play, { actorId: "p5", toId: idOf(play, label), at: dive ? 1 : 0 });
    setMode(play, step, "pitch");
    setRead(play, step, `${dive ? "lb" : "end"}${end}`);
    return step;
  };
  const turn = () => {
    play.ballGraph.snapKind = snapKind;
    play.players.find((p) => p.id === "p5").align.dy = QB_DEPTH[snapKind];
  };
  return { play, id: idOf(play, label), pitch, turn };
}

test("Options: on the page's own paths a pitch man gets the pitch, or is said to start too far away", () => {
  let warned = 0;
  const men = createBlankPlay().players.filter((p) => p.pos !== "QB" && p.pos !== "OL").map((p) => p.label);
  for (const snapKind of ["gun", "pistol", "under"]) for (const side of [1, -1]) for (const label of men) for (const dive of label === "RB" ? [null] : [null, "RB"]) {
    const { play, id, pitch, turn } = undrawn(label, side, { from: "gun", snapKind, dive });
    turn();
    const step = pitch();
    const name = `${label} going ${side > 0 ? "right" : "left"} from ${snapKind}${dive ? " after a dive" : ""}`;
    const trouble = troubleWith(play, step);
    const ends = lastTo(snaps(play, 5), id);
    const got = ends.filter((e) => e.kind === "pitch").length / ends.length;
    if (!trouble) {
      assert.ok(got >= 0.25, `${name}: ${got}`);
      continue;
    }
    warned += 1;
    assert.match(trouble.text, new RegExp(`^${label} starts too far away to get outside QB in time`), name);
    assert.ok(got < 0.25 && ["X", "Z"].includes(label), `${name}: ${got}`);
  }
  assert.ok(warned > 0);
});

// How far from its mark on the drawing each pitch to a man leaves the quarterback.
function pitchedFrom(play, step, n) {
  const mark = spotOf(play, step);
  const out = [];
  for (const coverage of Object.keys(COVERAGES)) for (let i = 0; i < n; i++) {
    const s = createSandboxPlay(play, { seed: 7 + i * 101, coverage });
    while (s.phase !== "dead" && !s.way?.log.some((e) => e.toId === step.toId && e.kind === "pitch")) stepSandboxPlay(s, DT);
    if (s.phase !== "dead") out.push(Math.hypot(s.qb.x - s.ballX - mark.dx, s.qb.y - s.los - mark.dy));
  }
  return out.sort((a, b) => a - b);
}

test("Options: a man who comes across gets the pitch where it is drawn, with and without a handoff first", () => {
  for (const snapKind of ["gun", "pistol", "under"]) for (const [label, side, dive] of [["H", 1, null], ["H", 1, "RB"], ["Y", -1, null]]) {
    const { play, pitch } = undrawn(label, side, { from: snapKind, snapKind, dive });
    const step = pitch();
    const off = pitchedFrom(play, step, 3);
    const name = `${label} from ${snapKind}${dive ? " after a dive" : ""}`;
    assert.ok(off.length >= 10, `${name}: ${off.length} pitches`);
    assert.ok(off[Math.floor(off.length / 2)] < 2 && off[Math.floor(off.length * 0.9)] < 3, `${name}: ${off.map((d) => d.toFixed(1))}`);
  }
});

test("Options: from empty, H going right gets most of his chances after another man was faked to", () => {
  for (const snapKind of ["gun", "pistol", "under"]) for (const mode of ["handoff", "pitch"]) {
    const play = createBlankPlay({ personnel: "00", snapKind });
    const { step: fake } = addStep(play, { actorId: "p5", toId: idOf(play, "F"), at: 0 });
    setMode(play, fake, mode);
    setRead(play, fake, "endR");
    const { step } = addStep(play, { actorId: "p5", toId: idOf(play, "H"), at: 2 });
    setRead(play, step, "lbR");
    const ends = lastTo(snaps(play, 5), step.toId).filter((e) => !["read", "covered"].includes(e.why));
    const got = ends.filter((e) => e.kind === "pitch").length;
    assert.ok(got >= 15 && got / ends.length > 0.6, `${snapKind}, ${mode} first: ${got} of ${ends.length}`);
    assert.equal(troubleWith(play, step), null, `${snapKind}, ${mode} first`);
  }
});

test("Options: with a man outside to pitch to first and one coming across after him, both can get it and nobody runs free", () => {
  const all = [];
  for (const [personnel, snapKind, a, b, end] of [["11", "gun", "H", "Y", "L"], ["13", "under", "X", "U", "L"], ["10", "pistol", "Z", "H", "R"], ["11", "under", "Z", "H", "R"], ["10", "gun", "X", "Y", "L"]]) {
    const play = createBlankPlay({ personnel, snapKind });
    const { step: first } = addStep(play, { actorId: "p5", toId: idOf(play, a), at: 0 });
    setRead(play, first, `end${end}`);
    const { step: second } = addStep(play, { actorId: "p5", toId: idOf(play, b), at: 1 });
    setRead(play, second, `lb${end}`);
    const name = `${personnel} ${snapKind}, ${a} then ${b}`;
    for (const step of [first, second]) assert.equal(troubleWith(play, step), null, name);
    assert.ok(second.at > first.at, name);
    const runs = snaps(play, 6);
    const yards = mean(runs);
    assert.ok(yards < 9, `${name}: ${yards.toFixed(1)} yards`);
    all.push(yards);
    const ends = lastTo(runs, second.toId).filter((e) => !["read", "covered"].includes(e.why));
    assert.ok(ends.filter((e) => e.kind === "pitch").length > ends.length * 0.6, `${name}: ${ends.map((e) => e.why || e.kind)}`);
  }
  const yards = all.reduce((sum, y) => sum + y, 0) / all.length;
  assert.ok(yards > 1 && yards < 6, `${yards.toFixed(1)} yards`);
});

test("Options: a play saved with the paths the page used to draw is drawn again too, unless one was drawn by hand", () => {
  const saved = () => {
    const made = undrawn("H", 1, { from: "gun", snapKind: "under" });
    Object.assign(made.pitch(), { at: 2, toAt: 1 });
    made.play.assignments.p5.run.pts = [[-6, -3.5], [5, -4], [6, 3], [7, 12]].map(([dx, dy]) => ({ dx, dy }));
    return made;
  };
  const { play, turn } = saved();
  const again = redrawerOf(play);
  turn();
  again();
  const fresh = undrawn("H", 1, { from: "gun", snapKind: "under" });
  fresh.turn();
  fresh.pitch();
  assert.deepEqual(play.assignments, fresh.play.assignments);
  assert.deepEqual(stepsOf(play), stepsOf(fresh.play));
  for (const label of ["QB", "H"]) {
    const { play: own, turn: turnOwn } = saved();
    delete own.assignments[idOf(own, label)].run.auto;
    const was = clonePlay(own);
    const redraw = redrawerOf(own);
    turnOwn();
    redraw();
    assert.deepEqual(own.assignments, was.assignments, label);
  }
});

test("Options: the page draws its own paths again when the men line up elsewhere, and leaves drawn ones", () => {
  for (const [from, snapKind] of [["gun", "pistol"], ["gun", "under"], ["under", "gun"]]) for (const dive of [null, "RB"]) {
    const { play, pitch, turn } = undrawn("H", 1, { from, snapKind, dive });
    pitch();
    const was = clonePlay(play);
    const again = redrawerOf(play);
    turn();
    again();
    const { play: fresh, pitch: pitchFresh, turn: turnFresh } = undrawn("H", 1, { from, snapKind, dive });
    turnFresh();
    pitchFresh();
    assert.deepEqual(play.assignments, fresh.assignments, `${from} to ${snapKind}${dive ? " after a dive" : ""}`);
    if (snapKind === "under" && dive) assert.notDeepEqual(play.assignments, was.assignments);
  }
  const { play } = tripleTo("H", 1, QB_PATHS.bent, {});
  const again = redrawerOf(play);
  play.players.find((p) => p.label === "H").align.dx = -8;
  const was = clonePlay(play);
  again();
  assert.deepEqual(play, was);
  for (const starter of starterPlays()) {
    const same = clonePlay(starter);
    redrawerOf(same)();
    assert.deepEqual(same, starter, starter.name);
  }
});

test("Options: a pitch mark somebody moved stays there when the pitch man moves over, as long as it still works", () => {
  const move = (play, label, dx) => {
    const again = redrawerOf(play);
    play.players.find((p) => p.label === label).align.dx += dx;
    again();
  };
  for (const snapKind of ["gun", "pistol", "under"]) for (const [dive, catches] of [[null, false], [null, true], ["RB", false]]) {
    const name = `${snapKind}${dive ? " after a dive" : ""}${catches ? ", catch moved too" : ""}`;
    const made = (dx = 0) => {
      const { play, pitch } = undrawn("H", 1, { from: snapKind, snapKind, dive });
      play.players.find((p) => p.label === "H").align.dx += dx;
      return { play, step: pitch() };
    };
    const { play, step } = made();
    const at = step.at + 0.2;
    const toAt = catches ? step.toAt + 0.05 : undefined;
    addStep(play, { actorId: "p5", toId: idOf(play, "H"), at, toAt });
    const was = clonePlay(play);
    for (const dx of [-1, 1, 1, -1]) {
      const { assignments } = clonePlay(play);
      move(play, "H", dx);
      assert.notDeepEqual(play.assignments, assignments, `${name}: his path is drawn again`);
      assert.deepEqual([step.at, step.toAt], [at, toAt], name);
      assert.equal(troubleWith(play, step), null, name);
    }
    assert.deepEqual(play, was, name);

    const { play: usual } = made();
    move(usual, "H", -1);
    const { play: there } = made(-1);
    assert.deepEqual([usual.assignments, stepsOf(usual)], [there.assignments, stepsOf(there)], `${name}: a mark nobody moved is where the page puts it`);

    move(play, "H", 20);
    assert.notDeepEqual([step.at, step.toAt], [at, toAt], `${name}: no use once he starts on the other side`);
  }
});

test("Options: the warning about the pitch man goes by what happens, also next to a path drawn by hand", () => {
  for (const [snapKind, shape, works] of [["gun", "wide and flat", true], ["under", "tight", false]]) {
    const { play, step, id } = tripleTo("H", 1, QB_PATHS[shape], { snapKind });
    const ends = lastTo(snaps(play, 6), id);
    const got = ends.filter((e) => e.kind === "pitch").length / ends.length;
    assert.equal(got > 0.25, works, `${snapKind}, ${shape}: ${got}`);
    assert.equal(troubleWith(play, step)?.kind, works ? undefined : "late", `${snapKind}, ${shape}`);
  }
});

test("Reverse: the defense reacts to a man coming back the other way, and it is still a play worth calling", () => {
  for (const [options, at] of [[{}, 0], [{}, 0.5], [{}, 1], [{ snapKind: "under" }, 1]]) {
    const play = createBlankPlay(options);
    addStep(play, { actorId: "p5", toId: "p6", at: 0 });
    addStep(play, { actorId: "p6", toId: idOf(play, "H"), at });
    assert.equal(describeBall(play), "Snap to QB, hand to RB, hand to H");
    const runs = snaps(play, 20);
    const yards = mean(runs);
    const name = `${JSON.stringify(options)} at ${at}: ${yards.toFixed(1)} yards`;
    assert.ok(yards > 3 && yards < (options.snapKind ? 13 : 9), name);
    assert.ok(runs.filter((r) => r.result.yards <= 0).length > runs.length * 0.09, `${name}, and now and then nothing`);
  }
});

const reverseTo = (label, at, options) => {
  const play = createBlankPlay(options);
  addStep(play, { actorId: "p5", toId: "p6", at: 0 });
  addStep(play, { actorId: "p6", toId: idOf(play, label), at });
  return play;
};
const coverage = (play, name, n) => Array.from({ length: n }, (_, i) => runSandboxPlay(play, { seed: 7 + i * 101, coverage: name }));

test("Reverse: the man covering him goes with him in Cover 0, though he lines up close to the line", () => {
  const runs = coverage(reverseTo("H", 0), "cover0", 150);
  assert.ok(mean(runs) < 11, `${mean(runs).toFixed(1)} yards`);
  assert.ok(runs.some((r) => r.result.yards >= 15), "and he still gets away now and then");
});

test("Reverse: to a wide receiver it is a gamble that often loses yards, sometimes goes a long way and pays on average", () => {
  for (const [options, at] of [[{}, 0], [{}, 1], [{ snapKind: "under" }, 1]]) {
    const runs = snaps(reverseTo("Z", at, options), 40);
    const share = (test) => runs.filter((r) => test(r.result.yards)).length / runs.length;
    const name = `${JSON.stringify(options)} at ${at}: ${mean(runs).toFixed(1)} yards, loses ${share((y) => y < 0).toFixed(2)}, long ${share((y) => y >= 15).toFixed(2)}`;
    assert.ok(mean(runs) > 2.2, name);
    assert.ok(share((y) => y < 0) > 0.3 && share((y) => y < 0) < 0.6, name);
    assert.ok(share((y) => y >= 15) > 0.04, name);
  }
});

test("Film: it names the man who was read, what he did, and why the ball went where it did", () => {
  const seen = new Set();
  const plays = ["Zone Read", "Speed Option", "RPO"].map(starter);
  for (const orRun of [true, false]) {
    const play = createBlankPlay();
    const { step } = addStep(play, { actorId: "p5", toId: "p6", at: 0 });
    setRead(play, step, "lbL");
    setRpo(play, idOf(play, "X"), orRun);
    plays.push(play);
  }
  for (const play of plays) {
    for (const run of snaps(play, 8)) {
      const words = whatHeSaw(run, run.result).map(([, text]) => text);
      assert.ok(!words.some((w) => /undefined|null|NaN/.test(w)), words.join(" | "));
      for (const e of run.way.log) {
        if (e.read) assert.ok(words.some((w) => w.startsWith(`${e.from} read ${e.read.role}, who `)));
        if (e.read?.drops && e.read.took === "keep") assert.ok(words.some((w) => w.includes(`who didn't come up for ${e.to}.`)), words.join(" | "));
        if (e.read?.took === "both") {
          seen.add("both");
          assert.ok(words.some((w) => /waited between them but looked to be (going for|staying with|staying back)/.test(w)), words.join(" | "));
        }
        if (e.kind !== "throwaway" && e.kind !== "run") continue;
        seen.add(e.kind);
        assert.ok(words.some((w) => w.includes(e.to) && w.endsWith(e.kind === "run" ? "so QB ran with it" : "so QB threw it away")), words.join(" | "));
      }
    }
  }
  assert.deepEqual([...seen].sort(), ["both", "run", "throwaway"]);

  const film = (log) => whatHeSaw({ way: { log, steps: [], cursor: 0 }, qb: { id: "p5", label: "QB" } }, {}).map(([, text]) => text);
  const e = (kind, to, took, more) => ({ kind, from: "QB", fromId: "p5", to, read: { role: "LE", took, drops: false }, ...more });
  assert.deepEqual(film([e("keep", "FB", "give", { why: "read" }), e("pitch", "RB", "keep")]), ["QB read LE, who went for FB. QB pulled it and went on to RB", "QB read LE, who stayed with QB. QB pitched it to RB"]);
  assert.deepEqual(film([e("keep", "RB", "keep", { why: "covered", by: "FS" })]), ["QB read LE, who stayed with QB. QB kept it, because FS had RB covered"]);
  const kept = (why) => film([e("keep", "FB", "keep", { why })])[0].split("because ")[1];
  assert.equal(kept("ahead"), "FB was ahead of him, so the pitch would have gone forward");
  assert.equal(kept("far"), "FB was too far away");
  assert.equal(kept("missed"), "FB was not there for it");
});

// New Play with the hand-off read and a throw to H, who has nothing drawn.
function rpoToH() {
  const play = createBlankPlay();
  const { step } = addStep(play, { actorId: "p5", toId: "p6", at: 0 });
  setRead(play, step, "endL");
  setRpo(play, idOf(play, "H"));
  return play;
}
const logged = (r, ...what) => r.way.log.find((e) => what.includes(e.kind));
// How far H is from the man assigned to him, or null when it is zone.
function offH(r, t) {
  const h = r.offense.find((p) => p.label === "H").id;
  const i = r.defense.findIndex((d) => d.ai.assign.t === "man" && d.ai.assign.targetId === h);
  if (i < 0) return null;
  const f = r.tape.reduce((best, g) => (Math.abs(g.t - t) < Math.abs(best.t - t) ? g : best));
  const at = f.offense.find((p) => p.id === h);
  return Math.hypot(f.defense[i].x - at.x, f.defense[i].y - at.y);
}

test("RPO: the man covering H stays with him while the throw may come, though he lines up close to the line", () => {
  const runs = snaps(rpoToH(), 30);
  const thrown = runs.filter((r) => logged(r, "throw", "throwaway")).map((r) => offH(r, logged(r, "throw", "throwaway").t)).filter((d) => d !== null);
  assert.ok(thrown.length > 50);
  assert.ok(thrown.every((d) => d < 4), `${Math.max(...thrown).toFixed(1)} yards off him`);
  assert.ok(thrown.filter((d) => d < 2.5).length > thrown.length * 0.9);
  const cover1 = mean(runs.filter((r) => r.coverage === "cover1"));
  assert.ok(cover1 > 1 && cover1 < 8, `${cover1.toFixed(1)} yards in Cover 1`);
});

test("RPO: he throws it away only when the throw is covered and the run is gone", () => {
  const runs = snaps(rpoToH(), 30);
  const away = runs.filter((r) => logged(r, "throwaway"));
  for (const r of away) {
    const e = logged(r, "throwaway");
    assert.ok(e.why !== "late" && e.by, JSON.stringify(e));
    assert.ok(e.t - logged(r, "keep").t > 0.4, "RB went by long ago");
    const off = offH(r, e.t);
    if (off !== null) assert.ok(e.why === "covered" && off < 2.5, `${r.coverage}: ${e.why}, ${off.toFixed(1)} yards off H`);
  }
  // H is the only man this play lets him throw to. In man coverage somebody is on
  // him from the snap, so the ball goes away more often than it does against a zone.
  const zone = away.filter((r) => offH(r, 1) === null);
  assert.ok(zone.length <= 6, `${zone.length} thrown away against a zone`);
  assert.ok(away.length < runs.length * 0.1, `${away.length} of ${runs.length} thrown away`);
});

test("Reads: turned off by hand they stay off through a run and an RPO, and a play that never had any gets them", () => {
  const play = createBlankPlay();
  setReads(play, []);
  play.playType = "run";
  matchPlayType(play);
  play.playType = "pass";
  matchPlayType(play);
  assert.deepEqual(passOf(play).reads, []);

  const { step } = addStep(play, { actorId: "p5", toId: "p6", at: 0 });
  setRead(play, step, "lbL");
  const h = idOf(play, "H");
  setRpo(play, h);
  assert.deepEqual(passOf(play).reads, []);
  assert.equal(describeBall(play), "Snap to QB, hand to RB, or throw to H");
  assert.ok(snaps(saved(play), 5).some((r) => r.throwInfo?.targetId === h), "and the throw to him still works");
  setRpo(play, null);
  assert.deepEqual(passOf(play).reads, []);

  const run = starter("Zone Read");
  setRpo(run, idOf(run, "H"));
  setRpo(run, null);
  run.playType = "pass";
  matchPlayType(run);
  assert.deepEqual(passOf(run).reads, [idOf(run, "H")]);
});

test("RPO: any run becomes one with a read and a man to throw to, and stops being one without the read", () => {
  const play = starter("Inside Zone Right");
  addStep(play, { actorId: "p5", toId: idOf(play, "H"), at: 0 });
  removeStep(play, stepsOf(play).before[1].id);
  const [give] = stepsOf(play).before;
  setRead(play, give, "lbR");
  setRpo(play, idOf(play, "Z"));
  assert.equal(describeBall(play), "Snap to QB, hand to RB, or throw to Z");
  assert.ok(play.assignments[idOf(play, "Z")].route.pts.length);
  assert.deepEqual(saved(play), play);
  assert.ok(checkPlayLegality(play).legal);
  setRpo(play, idOf(play, "Z"), true);
  assert.match(describeBall(play), /or throw to Z, or keep$/);
  const both = clonePlay(play);
  addStep(both, { actorId: "p6", toId: idOf(both, "Z"), at: 1 });
  assert.match(describeBall(both), /^Snap to QB, hand to RB, (hand|pitch) to Z$/, "a man who may be given it is not out for a throw");
  const file = clonePlay(both);
  passOf(file).rpo = { toId: idOf(both, "Z"), orRun: false };
  assert.ok(snaps(saved(file), 2).every((r) => r.result), "nor in a file that says he is");
  setRead(play, give, null);
  tidySteps(play);
  assert.equal(rpoOf(play), null);
});

test("Reading a play: a broken step is refused with a sentence", () => {
  const breaks = [
    (s) => { s.toId = "p99"; },
    (s) => { s.actorId = "nobody"; },
    (s) => { s.at = -3; },
    (s) => { s.at = null; },
    (s) => { s.read = "referee"; },
    (s) => { s.mode = "kick"; },
    (s) => { s.toAt = "soon"; },
  ];
  for (const change of breaks) {
    const play = starter("Zone Read");
    change(play.ballGraph.nodes.find(isStep));
    let got = null;
    try {
      got = parsePlay(JSON.stringify(play));
    } catch (err) {
      assert.match(err.message, /^[A-Z].*\.$/, String(change));
      assert.doesNotMatch(err.message, /undefined|\[object/);
      continue;
    }
    assert.ok(runSandboxPlay(got, { seed: 1, coverage: "cover3" }).result, String(change));
    assert.ok(stepsOf(got).before.every((s) => s.at >= 0 && (!s.read || s.read in READS)), String(change));
  }
});

test("Reads: the ball goes where the defender the quarterback reads does not", () => {
  for (const [name, gives] of [["Zone Read", "handoff"], ["Speed Option", "pitch"], ["RPO", "handoff"]]) {
    const runs = snaps(starter(name), 10);
    const first = runs.map((r) => r.way.log[0]).filter(Boolean);
    const gave = first.filter((e) => e.kind === gives);
    const kept = first.filter((e) => e.kind === "keep");
    assert.ok(gave.length > first.length * 0.15 && kept.length > first.length * 0.15, `${name}: ${gave.length} given, ${kept.length} kept`);
    // A defender may also wait between the two, and then either answer is right.
    const clear = first.filter((e) => e.read && e.read.took !== "both");
    for (const took of ["give", "keep"]) {
      const had = clear.filter((e) => e.read.took === took);
      const right = had.filter((e) => (took === "give") === (e.kind === "keep"));
      assert.ok(right.length > had.length * 0.6, `${name}: ${right.length} of ${had.length} right when he took "${took}"`);
    }
    const yards = mean(runs);
    assert.ok(yards > 1.5 && yards < 9, `${name} gains ${yards.toFixed(1)}`);
  }
  const rpo = snaps(starter("RPO"), 10);
  assert.ok(rpo.some((r) => kinds(r).includes("throw")) && rpo.some((r) => kinds(r)[0] === "handoff"));
  assert.ok(rpo.filter((r) => r.result.penalty).length < rpo.length * 0.05, "the throw is out before the line is downfield");
});

test("Reads: whoever he reads and wherever the back runs, he gets it wrong now and then and not often", () => {
  const wrong = (play) => {
    const seen = snaps(play, 12).map((r) => r.way.log[0]).filter((e) => e?.read && e.read.took !== "both" && [undefined, "read", "covered"].includes(e.why));
    return seen.filter((e) => (e.read.took === "give") === (e.kind === "handoff" || e.kind === "pitch")).length / seen.length;
  };
  const paths = { left: [[-1.5, -3], [-2.5, 1], [-4, 8]], right: [[1.5, -3], [2.5, 1], [4, 8]], "wide left": [[-4, -5], [-7, 1], [-8, 9]] };
  for (const [way, dots] of Object.entries(paths)) {
    for (const key of ["endL", "endR", "lbL", "lbR"]) {
      const play = createBlankPlay();
      play.assignments.p6 = { role: "runner", run: { pts: dots.map(([dx, dy]) => ({ dx, dy })) } };
      const { step } = addStep(play, { actorId: "p5", toId: "p6", at: 0 });
      setRead(play, step, key);
      const run = wrong(play);
      assert.ok(run < 0.22, `RB ${way}, ${key}: wrong ${(run * 100).toFixed(0)}% of the time`);
      setRpo(play, idOf(play, "X"));
      const rpo = wrong(play);
      assert.ok(rpo < 0.22, `the same with a throw to X: wrong ${(rpo * 100).toFixed(0)}% of the time`);
    }
  }
  assert.ok(wrong(starter("Zone Read")) > 0.02, "but he is no machine");
});

// The slant of the starter is gone before the line gets downfield. H goes deep, so
// the quarterback sometimes has to wait for him.
test("RPO: a slow throw can catch a lineman downfield, and most don't", () => {
  const runs = snaps(rpoToH(), 60).filter((r) => logged(r, "throw"));
  const flags = runs.filter((r) => r.result.penalty?.code === "ineligibleDownfield");
  assert.ok(flags.length > 0 && flags.length < runs.length * 0.05, `${flags.length} of ${runs.length}`);
  assert.ok(flags.every((r) => logged(r, "throw").t > 1), "only when he held it");
  assert.ok(flags.some((r) => (offH(r, logged(r, "throw").t) ?? Infinity) < 2.5), "also with a man on H");
});

test("Tricks: they work often enough to call, never always, and the coverage decides a lot of it", () => {
  for (const [name, path] of [["Flea Flicker", ["handoff", "pitch", "throw"]], ["Hook and Ladder", ["throw", "lateral"]]]) {
    const runs = snaps(starter(name), 12);
    const whole = runs.filter((r) => kinds(r).join() === path.join());
    assert.ok(whole.length > runs.length * 0.25 && whole.length < runs.length * 0.97, `${name}: ${whole.length} of ${runs.length}`);
    const by = Object.keys(COVERAGES).map((c) => mean(runs.filter((r) => r.coverage === c)));
    assert.ok(Math.max(...by) - Math.min(...by) > 3, name);
    assert.ok(runs.some((r) => r.result.yards <= 0) && runs.some((r) => r.result.yards > 15), name);
    assert.ok(runs.filter((r) => r.result.td).length < runs.length * 0.12, name);
  }
});

test("Tricks: a blitz gets to the quarterback on a flea flicker, and a defense that sits back hardly ever does", () => {
  const runs = snaps(starter("Flea Flicker"), 25);
  const sacks = (list) => list.filter((r) => r.result.kind === "sack").length / list.length;
  const blitz = runs.filter((r) => COVERAGES[r.coverage].pressure);
  const others = runs.filter((r) => !COVERAGES[r.coverage].pressure);
  assert.ok(sacks(blitz) > 0.04 && sacks(blitz) < 0.2, `${sacks(blitz)} against a blitz`);
  assert.ok(sacks(others) < sacks(blitz) / 2, `${sacks(others)} otherwise`);
});

test("Rules: a lateral drawn forward warns, then flags under strict rules and runs on with No Flags", () => {
  const play = starter("Hook and Ladder");
  const [lateral] = stepsOf(play).after;
  lateral.toAt = play.assignments[lateral.toId].route.pts.length;
  assert.equal(troubleWith(play, lateral).kind, "forward");
  assert.ok(checkPlayLegality(play).warnings.length);
  const strict = snaps(play, 8, { noFlags: false });
  const flagged = strict.filter((r) => r.result.penalty);
  assert.ok(flagged.length > strict.length * 0.1, `${flagged.length} of ${strict.length}`);
  assert.ok(strict.every((r) => !kinds(r).includes("lateral") || r.result.penalty), "it never goes backward after all");
  assert.ok(flagged.some((r) => /forward/i.test(`${r.result.penalty.code} ${r.result.note}`)));
  assert.equal(snaps(play, 8, { noFlags: true }).filter((r) => r.result.penalty).length, 0);

  sendTo(play, lateral);
  assert.equal(troubleWith(play, lateral), null);
});

test("Loose balls: a pitch or lateral that hits the ground is live, and either side may come up with it", () => {
  const runs = ["Flea Flicker", "Hook and Ladder"].flatMap((name) => snaps(starter(name), 40));
  const loose = runs.filter((r) => kinds(r).includes("loose"));
  assert.ok(loose.length > runs.length * 0.01 && loose.length < runs.length * 0.12, `${loose.length} of ${runs.length}`);
  const won = { O: 0, D: 0 };
  for (const r of loose) {
    const end = r.way.log.find((e) => e.kind === "recovered");
    won[end.side] += 1;
    assert.equal(!!r.result.turnover, end.side === "D");
    assert.notEqual(r.result.kind, "incomplete");
  }
  assert.ok(won.O > 0 && won.D > 0, JSON.stringify(won));
});

test("Playing: the same snap ends the same way twice, and no trick play takes long to work out", () => {
  let ticks = 0;
  const t0 = performance.now();
  for (const name of NAMES) {
    const play = starter(name);
    for (const seed of [11, 222, 3333]) {
      const a = runSandboxPlay(play, { seed, coverage: "cover3" });
      const b = runSandboxPlay(saved(play), { seed, coverage: "cover3" });
      assert.deepEqual(a.result, b.result);
      assert.ok(Number.isFinite(a.result.yards) && a.result.t < 15, name);
      ticks += a.tickCount + b.tickCount;
    }
  }
  const each = (performance.now() - t0) / ticks;
  assert.ok(each < 2, `${each.toFixed(3)} ms a step of the simulation, of the 16.7 a frame has`);
  assert.ok(holdersOf(starter("Zone Read")).early.has("p6"));
});

test("Film: a pass nobody caught says why, once", () => {
  const seen = new Set();
  for (const name of ["Smash", "RPO"]) {
    for (const run of snaps(starter(name), 25).filter((r) => r.result.kind === "incomplete")) {
      const text = whyIncomplete(run.result, run);
      assert.match(text, /^Incomplete, (dropped|overthrown|uncatchable|contested|off target|out of bounds|thrown away|(broken up|tipped|batted) by [A-Z0-9]+)$/);
      seen.add(text.split(" by ")[0]);
    }
  }
  assert.ok(seen.size >= 4, [...seen].join(" | "));
});

const byId = (id) => clonePlay(starterPlays().find((p) => p.id === id));
const labOpts = (seed, more = {}) => ({ coverage: "cover3", defPersonnel: "auto", runCred: 0.5, los: 30, noFlags: false, seed, down: 1, togo: 10, recordTape: false, ...more });

test("Rules: a forward pitch caught by an ineligible man is illegal touching", () => {
  const play = byId("starter_inside_zone");
  const rb = play.players.find((p) => p.label === "RB");
  giveBall(play, rb, [{ dx: 4, dy: -1 }, { dx: 6, dy: 9 }]);
  const { step } = addStep(play, { actorId: idOf(play, "QB"), toId: rb.id, at: 0, toAt: 1 });
  setMode(play, step, "pitch");
  tidySteps(play);
  const fine = runSandboxPlay(play, labOpts(1002));
  assert.equal(fine.way.forward, 1);
  assert.equal(fine.result.kind, "run");
  rb.num = 60;
  const flagged = runSandboxPlay(play, labOpts(1002));
  assert.equal(flagged.result.kind, "penalty");
  assert.equal(flagged.result.penalty.code, "illegalTouching");
  assert.notEqual(runSandboxPlay(play, labOpts(1002, { noFlags: true })).result.kind, "penalty");
});

test("Rules: an RPO to an ineligible receiver is illegal before the snap", () => {
  const play = byId("starter_rpo_slant");
  assert.ok(checkPlayLegality(play).legal);
  const to = play.players.find((p) => p.id === rpoOf(play).toId);
  to.num = 60;
  assert.ok(checkPlayLegality(play).errors.some((e) => e.code === "ineligibleNumberRoute"));
  // The same man on a plain run is no foul.
  play.ballGraph.nodes = play.ballGraph.nodes.filter((n) => n.kind !== "pass");
  assert.ok(!checkPlayLegality(play).errors.some((e) => e.code === "ineligibleNumberRoute"));

  const covered = byId("starter_rpo_slant");
  const z = covered.players.find((p) => p.label === "Z");
  Object.assign(z.align, { dx: 15, dy: -0.35, onLos: true });
  setRpo(covered, idOf(covered, "Y"));
  tidySteps(covered);
  const lg = checkPlayLegality(covered);
  assert.ok(lg.playerStatus[idOf(covered, "Y")].covered);
  assert.ok(lg.errors.some((e) => e.code === "coveredReceiverRoute"));
});

test("A lateral the offense recovers after a catch is still a completion", () => {
  const r = runSandboxPlay(byId("starter_hook_and_ladder"), labOpts(1014));
  assert.ok(r.way.caught && kinds(r).includes("recovered"), r.result.note);
  assert.equal(r.result.kind, "complete");
});
