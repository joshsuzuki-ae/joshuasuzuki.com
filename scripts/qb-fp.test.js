"use strict";

// The first-person game (qb/fp): what is first person's own. The camera, the
// inputs at the line and in the pocket, the slow-motion choice, the quality
// scaler and the page. The football it plays is the shared engine's, tested
// in qb-sim.test.js; the picture is the shared Gameday world's.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
const fp = (file) => load(`fp/js/${file}`);
const sim = (file) => load(`js/sim/${file}`);

const OPTIONS = { protectionCalls: true, scramble: true, fullCall: true };

async function daily(snapOptions = OPTIONS) {
  const [{ createGame, startSnap, nextScenario }, { KNOBS }] = await Promise.all([sim("game.js"), sim("knobs.js")]);
  const game = createGame("daily", KNOBS, { dateKey: "2026-12-10", playbook: "mccarthy", snapOptions });
  return { game, state: startSnap(game, nextScenario(game)) };
}

async function snapIt(state) {
  const { command, step } = await sim("engine.js");
  command(state, { type: "set" });
  for (let i = 0; i < 900 && state.phase === "presnap"; i++) {
    command(state, { type: "hut" });
    step(state);
  }
  assert.equal(state.phase, "live");
  return { command, step };
}

test("the camera sits at his eyes and looks where the engine's eyes go", async () => {
  const v = await fp("view.js");
  const { state } = await daily();
  const view = v.createView();
  const ctx = { eye: [state.qb.x, state.qb.y, 1.71], qbX: 0, qbY: 0, look: { yaw: 0.4, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: true };
  v.updateView(view, state, ctx, 1 / 60);
  assert.deepEqual([view.x, view.y, view.z], [state.qb.x, state.qb.y, 1.71], "a new snap cuts to the eye point the world gave");
  assert.ok(Math.abs(view.yaw - (Math.PI / 2 + 0.4)) < 1e-9, "before the snap the player turns his head");
  ctx.eye = null;
  ctx.qbX = 20;
  ctx.qbY = 30;
  view.snapped = true;
  v.updateView(view, state, ctx, 1 / 60);
  assert.ok(view.x === 20 && view.y === 30 && view.z > 1.6, "before the world has drawn him, a standing man's eye height");

  const { step } = await snapIt(state);
  for (let i = 0; i < 50 || state.qbEyes.stare < 0.2; i++) {
    assert.ok(i < 400, "his eyes settle");
    step(state);
    ctx.eye = [state.qb.x, state.qb.y, 1.8];
    v.updateView(view, state, ctx, 1 / 60);
  }
  assert.ok(Math.abs(v.angleDiff(view.yaw, state.qbEyes.angle)) < 0.12, "after the snap the view follows the engine's eyes");
  assert.ok(Math.hypot(view.x - state.qb.x, view.y - state.qb.y) < 1e-9, "and drops back with him");
  const out = v.cameraOf(view, 3, {});
  assert.ok(Math.abs(out.z - view.z) < 1e-9 && out.fov === view.fov, "no bob or shake when motion is reduced");

  const first = state.byId[state.reads[0].id];
  const bearing = Math.atan2(first.y - state.qb.y, first.x - state.qb.x);
  assert.equal(v.aimedReceiver(state, bearing, state.qb.x, state.qb.y), first, "mouse look picks the man he's looking at");
  assert.equal(v.aimedReceiver(state, bearing + Math.PI, state.qb.x, state.qb.y), null);
  assert.ok(v.huddleSpot(state, state.qb).y < state.los - 8, "the huddle is behind the ball");
});

test("down after the whistle the view tips with his head, however he went down", async () => {
  const v = await fp("view.js");
  const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} against ${b}`);
  const DOWNFIELD = Math.PI / 2;
  const dir = (yaw, pitch) => [Math.cos(yaw) * Math.cos(pitch), Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch)];

  // The two angles that look along his head, with the yaw kept near the one he had.
  let a = v.headAim(dir(DOWNFIELD - 0.3, 0.2), DOWNFIELD);
  close(a.yaw, DOWNFIELD - 0.3, "a head short of straight up: its own yaw");
  close(a.pitch, 0.2, "and its own pitch");
  a = v.headAim(dir(DOWNFIELD + Math.PI, 1.3), DOWNFIELD);
  close(a.yaw, DOWNFIELD, "a head gone past straight up keeps the yaw he fell along");
  close(a.pitch, Math.PI - 1.3, "and the pitch passes a quarter turn");
  a = v.headAim([0.01, 0.02, 1], 0.7);
  close(a.yaw, 0.7, "straight up has no yaw of its own");
  for (const [yaw, pitch] of [[1, 0.4], [2.8, 1.3], [-2, -1.2], [4, 1.1]]) {
    const h = dir(yaw, pitch);
    const got = v.headAim(h, DOWNFIELD);
    const back = dir(got.yaw, got.pitch);
    assert.ok(Math.hypot(back[0] - h[0], back[1] - h[1], back[2] - h[2]) < 1e-9, "the angles look along his head");
    assert.ok(Math.abs(v.angleDiff(DOWNFIELD, got.yaw)) <= Math.PI / 2 + 1e-9, "by the nearer of the two yaws");
  }

  assert.equal(v.downAmount(1.77), 0, "standing");
  assert.equal(v.downAmount(1.53), 0, "a thrower's follow-through is not down");
  assert.equal(v.downAmount(0.4), 1, "on the ground");

  const { state } = await daily();
  const { step } = await snapIt(state);
  for (let i = 0; i < 30; i++) step(state);
  const settle = (result, eyeZ, head) => {
    const view = v.createView();
    const s = { ...state, phase: "dead", result, qbRunner: result.kind !== "sack" };
    const ctx = { eye: [state.qb.x, state.qb.y, eyeZ], head, qbX: 0, qbY: 0, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 2, calm: true };
    view.yaw = DOWNFIELD;
    for (let i = 0; i < 240; i++) v.updateView(view, s, ctx, 1 / 60);
    return view;
  };
  // On his back, his head past straight up, as the world has him after a sack.
  const back = dir(DOWNFIELD + Math.PI - 0.9, 1.34);
  for (const kind of ["sack", "scramble"]) {
    const view = settle({ kind }, 0.39, back);
    assert.ok(Math.abs(view.pitch - v.DOWN.most) < 1e-3, `${kind}: on his back the view tips up, and no further than the most`);
    assert.ok(Math.abs(view.roll - v.DOWN.lean) < 1e-3, `${kind}: and leans`);
    assert.ok(Math.abs(v.angleDiff(DOWNFIELD, view.yaw)) < 1e-3, `${kind}: a head past the most doesn't turn the view`);
  }
  // Sliding feet first: sat back, his head a little up and turned.
  let view = settle({ kind: "scramble" }, 0.8, dir(DOWNFIELD + 0.25, 0.2));
  assert.ok(Math.abs(view.pitch - 0.2) < 1e-3 && Math.abs(v.angleDiff(DOWNFIELD + 0.25, view.yaw)) < 1e-3, "short of the most the view is his head's, turn and all");
  assert.ok(view.roll > 0 && view.roll < v.DOWN.lean, "leaning by how far it tips");
  // On his front, his head into the turf.
  view = settle({ kind: "scramble" }, 0.3, dir(DOWNFIELD, -1.3));
  assert.ok(Math.abs(view.pitch + v.DOWN.most) < 1e-3 && view.roll === 0, "on his front it tips down, no further than the most, and doesn't lean");
  // On his feet the head's angle is not the view's.
  view = settle({ kind: "scramble" }, 1.77, dir(DOWNFIELD + 1, -0.6));
  assert.ok(Math.abs(v.angleDiff(DOWNFIELD, view.yaw)) < 1e-9 && view.roll === 0, "standing after the whistle, the view is not taken from his head");
  // Before the world has said where his head is, nothing tips.
  view = settle({ kind: "sack" }, 0.39, null);
  assert.equal(view.roll, 0);
});

test("on a deeper throw the view rises to see the catch over the line, and comes back down", async () => {
  const v = await fp("view.js");
  const { RISE, deepBallRise } = v;
  const thrown = (yards, extra = {}) => ({ phase: "air", t: 2 + RISE.up, throwInfo: { t: 2, aim: { x: 20, y: 30 + yards }, qb: { x: 20, y: 30 } }, ...extra });
  assert.equal(RISE.on, true, "on unless someone turns it off");
  assert.equal(deepBallRise(thrown(45)), RISE.height, "a deep ball: all the way up once it has been in the air a moment");
  assert.equal(deepBallRise(thrown(RISE.full)), RISE.height);
  assert.equal(deepBallRise(thrown(12)), 0, "not for a slant");
  assert.equal(deepBallRise(thrown(-2)), 0, "not for a screen");
  const mid = deepBallRise(thrown((RISE.from + RISE.full) / 2));
  assert.ok(mid > 0.2 * RISE.height && mid < 0.8 * RISE.height, "in between, part of the way");
  assert.equal(deepBallRise(thrown(45, { t: 2 })), 0, "it starts from his own eye height at the release");
  const half = deepBallRise(thrown(45, { t: 2 + RISE.up / 2 }));
  assert.ok(half > 0 && half < RISE.height, "and eases up");
  assert.equal(deepBallRise(thrown(45, { phase: "live" })), 0, "never in the pocket or on a scramble");
  assert.equal(deepBallRise({ ...thrown(45), throwInfo: { t: 2, throwaway: true, aim: { x: 20, y: 75 }, qb: { x: 20, y: 30 } } }), 0, "not for a throwaway");
  assert.equal(deepBallRise({ phase: "dead", t: 3, throwInfo: null }), 0, "not for a sack or a run");
  assert.equal(deepBallRise(thrown(45, { phase: "yac", t: 4 })), RISE.height, "it holds through the catch");
  assert.equal(deepBallRise(thrown(45, { phase: "dead", t: 5 }), RISE.hold), RISE.height, "and the result");
  assert.equal(deepBallRise(thrown(45, { phase: "dead", t: 5 }), RISE.hold + RISE.down), 0, "then comes back down before the next snap");

  // The camera itself: up in the helmet, untouched from the film camera, and off with the switch.
  const state = { ...thrown(45), qb: { x: 20, y: 30, vx: 0, vy: 0, facing: Math.PI / 2 }, ball: { target: { x: 20, y: 75 } }, byId: {}, los: 36, ballX: 20 };
  const ctx = { eye: [20, 30, 1.8], qbX: 20, qbY: 30, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [20, 50, 4], deadFor: 0, calm: true };
  const view = v.createView();
  for (let i = 0; i < 60; i++) v.updateView(view, state, ctx, 1 / 60);
  assert.ok(Math.abs(view.z - (1.8 + RISE.height)) < 0.01, `the helmet view is up: ${view.z}`);
  assert.ok(Math.abs(v.angleDiff(view.yaw, Math.PI / 2)) < 0.01 && view.pitch < 0, "still looking at the catch");
  const film = v.createView();
  film.mode = "sky";
  for (let i = 0; i < 240; i++) v.updateView(film, state, ctx, 1 / 60);
  assert.ok(Math.abs(film.z - 15) < 0.05, "the film camera stays where it is");
  RISE.on = false;
  try {
    assert.equal(deepBallRise(thrown(45)), 0, "the strict view: one switch");
    for (let i = 0; i < 60; i++) v.updateView(view, state, ctx, 1 / 60);
    assert.ok(Math.abs(view.z - 1.8) < 0.01);
  } finally {
    RISE.on = true;
  }
});

test("the pressure cue knows which side of his view the rush is on", async () => {
  const { sideOf } = await fp("view.js");
  const view = { yaw: Math.PI / 2 };
  assert.equal(sideOf(view, Math.PI / 2 + 0.6), -1, "a rusher to the left of where he's looking");
  assert.equal(sideOf(view, Math.PI / 2 - 0.6), 1, "to the right");
  assert.equal(sideOf(view, -Math.PI / 2), 0, "behind him");
  view.yaw = Math.PI;
  assert.equal(sideOf(view, Math.PI / 2), 1, "it follows his head: looking left, a man downfield is on his right");
});

test("at the line: the key walks the Mike along the candidates, and the calls read back", async () => {
  const line = await fp("line.js");
  const { command, mikeCandidates } = await sim("engine.js");
  const { state } = await daily();
  const who = mikeCandidates(state);
  assert.ok(who.length >= 2);
  const calls = line.protectionCalls(state);
  assert.equal(calls.by, "center");
  assert.equal(calls.mike, String(state.byId[state.mikeId].num));
  assert.equal(calls.word, state.slide < 0 ? "Lion" : "Ram");
  // Every candidate comes up once before the first comes round again.
  const seen = [];
  for (let i = 0; i < who.length; i++) {
    const d = line.nextMike(state);
    assert.ok(command(state, { type: "mike", id: d.id }));
    seen.push(d.id);
  }
  assert.equal(new Set(seen).size, who.length);
  assert.equal(seen[seen.length - 1], "d_MIKE", "all the way round is back to the center's man");
  command(state, { type: "slide", value: -state.centerCalls.slide });
  assert.equal(line.protectionCalls(state).by, "you");
  // With the mouse: the candidate he's looking at, and nobody when he looks at the sky.
  const d = who[0];
  const bearing = Math.atan2(d.y - state.qb.y, d.x - state.qb.x);
  assert.equal(line.aimedMike(state, bearing, state.qb.x, state.qb.y), d);
  assert.equal(line.aimedMike(state, bearing + 1.5, state.qb.x, state.qb.y), null);
});

test("the scramble choice: slow motion the first time, and it closes by itself", async () => {
  const p = await fp("pocket.js");
  const pocket = p.createPocket();
  assert.equal(pocket.scale, 1);
  assert.equal(p.decidedAt(pocket), undefined, "a move made straight away has no earlier decision");
  assert.ok(p.openChoice(pocket, 2.4));
  assert.equal(p.openChoice(pocket, 2.6), false, "already open");
  assert.equal(p.decidedAt(pocket), 2.4, "his decision to leave is the press that opened the choice");
  for (let i = 0; i < 30; i++) p.tickPocket(pocket, 1 / 60);
  assert.equal(pocket.scale, p.SLOW, "the game slows down while he picks");
  p.closeChoice(pocket);
  assert.equal(p.decidedAt(pocket), undefined, "a closed choice decides nothing");
  for (let i = 0; i < 30; i++) p.tickPocket(pocket, 1 / 60);
  assert.equal(pocket.scale, 1, "and comes back to speed");
  assert.ok(p.openChoice(pocket));
  for (let i = 0; i < 30; i++) p.tickPocket(pocket, 1 / 60);
  assert.equal(pocket.scale, 1, "the second choice of a snap is at full speed");
  let closed = false;
  for (let i = 0; i < 60 * 4 && !closed; i++) closed = p.tickPocket(pocket, 1 / 60);
  assert.ok(closed && pocket.mode === "play", "a choice nobody makes closes");
});

test("what his feet can do follows the play: pocket, out of it, running", async () => {
  const { pocketMoves } = await fp("pocket.js");
  const { state } = await daily();
  assert.deepEqual(Object.values(pocketMoves(state)), [false, false, false, false, false], "nothing before the snap");
  const { command, step } = await snapIt(state);
  assert.equal(pocketMoves(state).escape, false, "not while he's catching the snap");
  while (!state.qbSet) step(state);
  let can = pocketMoves(state);
  assert.ok(can.climb && can.escape && can.run && !can.plant && !can.slide);
  assert.ok(command(state, { type: "escape", dir: -1 }));
  for (let i = 0; i < 30; i++) step(state);
  can = pocketMoves(state);
  assert.ok(!can.climb && !can.escape && can.run && can.plant, "outside: run or set his feet");
  assert.ok(command(state, { type: "run" }));
  for (let i = 0; i < 600 && state.phase === "live" && !(state.qbRunner && state.qb.y > state.los); i++) step(state);
  if (state.phase === "live") assert.deepEqual(pocketMoves(state), { climb: false, escape: false, run: false, plant: false, slide: true }, "past the line: slide");
  // A game that hasn't turned the scramble on offers none of it.
  const plain = (await daily({})).state;
  const e = await snapIt(plain);
  while (!plain.qbSet) e.step(plain);
  assert.deepEqual(Object.values(pocketMoves(plain)), [false, false, false, false, false]);
});

test("after the play, the protection line says what the calls did", async () => {
  const line = await fp("line.js");
  const { createSnap, command, step, readyToSnap } = await sim("engine.js");
  const { KNOBS } = await sim("knobs.js");
  const s = createSnap({ seed: 2, knobs: KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "curlFlat", kill: "smash", coverage: "fireZone", auto: true, protectionCalls: true });
  assert.equal(line.protectionLine(s), "", "nothing to say before the snap");
  command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    if (readyToSnap(s)) command(s, { type: "hut" });
    step(s);
  }
  const text = line.protectionLine(s);
  assert.match(text, /^Mike No\. 54, slide (Lion|Ram) \(the center's\): /);
  assert.equal(/came free/.test(text), s.protectionReview.free.length > 0);
});

test("after the play, the eyes line says what his eyes did to the middle safety", async () => {
  const eyes = await fp("eyes.js");
  const { createSnap, command, step, readyToSnap } = await sim("engine.js");
  const { KNOBS } = await sim("knobs.js");
  const { watchKeyDefender, keyCommit, keyLine } = await load("js/app/key-line.js");
  // (The card's record of the key defender is kept each tick, as the shared flow keeps it.)
  // Burner Post against Cover 3 on a seed where the middle safety plays the eyes; the post thrown at 3.3 s.
  // look: who the player's eyes are on (with the mouse), or null for the keyboard, where the engine works them.
  function play(look, { target = "f1", coverage = "cover3", answer = null } = {}) {
    const s = createSnap({ seed: 1, knobs: KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "aceTwins", concept: "burnerPost", kill: "smash", coverage, auto: true, playerEyes: !!look });
    const w = eyes.createEyesWatch();
    command(s, { type: "set" });
    for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
      if (readyToSnap(s)) command(s, { type: "hut" });
      step(s);
    }
    let thrown = false;
    for (let i = 0; i < 1200 && s.phase !== "dead"; i++) {
      if (look && s.phase === "live" && s.ball.state === "held" && !s.throwQueue) {
        const role = look(s.t);
        command(s, role ? { type: "look", id: s.byRole[role].id } : { type: "look", x: s.qb.x, y: s.qb.y + 16 });
      }
      if (!thrown && s.phase === "live" && s.t >= 3.3) thrown = command(s, { type: "throw", id: s.byRole[target].id }) || true;
      step(s);
      watchKeyDefender(s);
      eyes.watchEyes(w, s);
    }
    // (answer: the role the key names as the answer, for the praise.)
    if (answer) s.analysis = { bestId: s.byRole[answer].id };
    return { s, w, line: eyes.eyesLine(w, s, !!look) };
  }
  const keyboard = play(null);
  assert.ok(keyboard.w.plays, "the middle safety plays the eyes on this seed");
  assert.equal(keyboard.w.jumped.id, keyboard.s.byRole.f2.id, "the engine's eyes hold the dig through the fake, and he jumps it");
  assert.match(keyboard.line.card, /^Your eyes took the safety off the post: they had been on the dig a beat at 0\.7\d s, and he was \d+ yards from the post when the ball got there\.$/);
  assert.equal(keyboard.line.tape, "Your eyes had taken the safety off the post.");

  const off = play((t) => (t < 0.95 ? "f2" : "f1"));
  assert.equal(off.line.kind, "off");
  assert.match(off.line.card, /^You looked the safety off the post: your eyes had been on the dig a beat at 0\.7\d s, and he was \d+ yards from the post when the ball got there\./);
  assert.ok(!/That is the way to throw it/.test(off.line.card), "no praise for a throw that isn't the key's answer");
  const answered = play((t) => (t < 0.95 ? "f2" : "f1"), { answer: "f1" });
  assert.equal(/That is the way to throw it\.$/.test(answered.line.card), answered.s.result.kind === "complete", "the praise is for the key's answer, caught");
  assert.ok(!/That is the way/.test(play((t) => (t < 0.95 ? "f2" : "f1"), { answer: "f2" }).line.card), "and not when the answer was another man");
  // (Nor when the card marks the answer down: thrown late and gone, or with a late note beside its worth.)
  const onBeat = { play: 1.5, checks: { timing: "on" } };
  assert.equal(/That is the way to throw it\.$/.test(eyes.eyesLine(answered.w, answered.s, true, onBeat).card), answered.s.result.kind === "complete");
  for (const g of [{ play: -0.5, checks: { timing: "late" } }, { play: 1.5, checks: { timing: "late" } }, { play: 0, checks: { timing: "on" } }])
    assert.ok(!/That is the way/.test(eyes.eyesLine(answered.w, answered.s, true, g).card), "no praise beside a throw the card marks down or calls late");
  assert.equal(off.line.tape, "You had looked the safety off the post.");
  assert.ok(off.w.sep >= eyes.EYES.behind);

  const stare = play(() => "f1");
  assert.equal(stare.w.jumped, null, "eyes on the post from the snap: he never commits");
  assert.ok(stare.w.sep <= eyes.EYES.over, `and he is over it when the ball gets there (${stare.w.sep.toFixed(1)} yd)`);
  assert.equal(stare.line.kind, "over");
  assert.match(stare.line.card, /^You stared the post down, so the safety never left it: he was \d+ yards? from it when the ball got there\. Put your eyes on the dig through the fake, for a beat, then come back to the post\.$/);
  assert.equal(stare.line.tape, "You had stared it down: the safety was still over the post.");

  // Eyes on nobody (the mouse left alone, a spot straight downfield): he holds the middle, and the line says his eyes gave him nothing.
  const nobody = play(() => null);
  assert.equal(nobody.w.jumped, null, "eyes down the middle hold him");
  if (nobody.line) assert.match(nobody.line.card, /^Your eyes gave the safety nothing to jump, so he never left the post: /);

  // Where the card's key is the post safety, the commit is the card's own record of it, and the two lines say the same thing.
  assert.equal(keyCommit(off.s).toId, off.s.byRole.f2.id);
  assert.equal(keyCommit(off.s).at, off.w.jumped.t, "the card's commit is the one this watch saw");
  assert.match(keyLine(off.s), /^The key was the post safety \(No\. \d+\)\. He came down on the dig\.$/);
  assert.equal(keyCommit(stare.s), null);
  assert.match(keyLine(stare.s), /^The key was the post safety \(No\. \d+\)\. He (stayed on the post\.|was on the post when the ball got there\.)$/);
  // (Take the card's commit away and the look-off is not claimed, whatever this watch saw.)
  const uncommitted = { ...off.s, keySeen: { ...off.s.keySeen, commit: null } };
  assert.equal(keyCommit(uncommitted), null);
  assert.notEqual((eyes.eyesLine(off.w, uncommitted, true) || {}).kind, "off");
  // (On a call whose key isn't this safety, the watch's own commit is used.)
  assert.equal(eyes.eyesLine(off.w, { ...off.s, keyMoves: null, keySeen: null }, true).kind, "off");

  // Silent when the throw isn't a deep route, and when the safety isn't playing the eyes.
  assert.equal(play(null, { target: "f2" }).line, null, "the dig thrown: nothing to say");
  const quarters = play(() => "f1", { coverage: "cover4" });
  assert.equal(quarters.w.plays, false);
  assert.equal(quarters.line, null, "no single middle safety, no line");
  assert.equal(eyes.eyesLine(eyes.createEyesWatch(), keyboard.s, true), null);

  // The rule is the engine's: these are copies, and this fails when the engine's change.
  const cov = fs.readFileSync(path.join(ROOT, "qb", "js", "sim", "coverage.js"), "utf8");
  assert.match(cov, /const MOF_EYES_SHARE = 1 \/ 3;/);
  assert.equal(Number(/const MOF_COMMIT = ([\d.]+);/.exec(cov)[1]), eyes.EYES.commit);
  assert.equal(Number(/const MOF_BEAT = ([\d.]+);/.exec(cov)[1]), eyes.EYES.beat);
  assert.deepEqual(JSON.parse(/const JUMPS = new Set\((\[[^\]]+\])\)/.exec(cov)[1]).sort(), [...eyes.JUMPS].sort());
  assert.deepEqual(JSON.parse(/const DEEP_ROUTES = new Set\((\[[^\]]+\])\)/.exec(cov)[1]).sort(), [...eyes.DEEP_ROUTES].sort());
  assert.match(cov, /d\.ai\.expand < MOF_EYES_SHARE/);
  assert.match(cov, /d\.ai\.jumped = state\.byId\[state\.qbEyes\.id\];/);

  // The card shows it under the grade, the tape at the release, and the watch never runs on the tape's replay.
  const main = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(main, /if \(!app\.replay\) watchEyes\(app\.eyesWatch, app\.state, dt\);/);
  assert.match(main, /h\("b", \{ text: "Eyes\. " \}\), eyes\.card\)/);
  assert.match(main, /if \(first\) first\.before\(el\);/, "above the coverage in the shared card");
  assert.match(main, /beat\.title === "Release" && app\.state \? eyesOf\(app\.state\) : null/);
  assert.match(main, /app\.eyesWatch = createEyesWatch\(\);/, "a new watch each snap");
});

// The Daily's shipped first snaps for a date (qb/data/first-snaps), as the page reads them.
async function shippedFirstOf(dateKey, book) {
  const { unpack } = await load("js/app/first-snaps.js");
  return unpack(JSON.parse(fs.readFileSync(path.join(ROOT, "qb", "data", "first-snaps", `${dateKey}.json`), "utf8")).books[book]);
}

test("the first snap's verdict is the engine's for this simulation and these options, and nothing else is trusted", async () => {
  const [fk, opt, { SIM_ID }, verdicts] = await Promise.all([fp("first-key.js"), fp("options.js"), load("js/app/sim-id.js"), import(pathToFileURL(path.join(ROOT, "scripts", "qb-fp-first-verdicts.mjs")).href)]);
  assert.deepEqual({ ...opt.SNAP_OPTIONS }, OPTIONS, "the options first person plays under");
  assert.equal(opt.optionsMark(), "fullCall=true,playerEyes=false,protectionCalls=true,scramble=true");
  assert.equal(opt.optionsMark({ ...OPTIONS, playerEyes: true }), opt.optionsMark(), "the key is the engine's read whoever works the eyes: one set of verdicts");
  assert.notEqual(opt.optionsMark({ ...OPTIONS, scramble: false }), opt.optionsMark());

  // The file as shipped: this simulation's, these options', the shipped first snaps' dates.
  const file = JSON.parse(fs.readFileSync(verdicts.VERDICTS_FILE, "utf8"));
  const dates = fs.readdirSync(path.join(ROOT, "qb", "data", "first-snaps")).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort();
  assert.equal(file.simId, SIM_ID);
  assert.equal(file.options, opt.optionsMark());
  assert.deepEqual(file.dates, dates);
  for (const x of file.replaced) assert.match(x, /^\d{4}-\d{2}-\d{2}:[a-z]+$/);
  const good = fk.readVerdicts(file);
  assert.ok(good, "the shipped file is used");
  // A spread of its dates keyed again here; CI keys every date (qb-fp-first-verdicts.mjs --check).
  const spread = [dates[0], dates[dates.length - 1]];
  assert.equal(verdicts.check(spread), 2);

  // Anything else is no verdict: he waits for the key as he always has.
  assert.equal(fk.readVerdicts({ ...file, simId: "another" }), null, "another simulation's");
  assert.equal(fk.readVerdicts({ ...file, options: opt.optionsMark({ ...OPTIONS, extra: true }) }), null, "other options'");
  assert.equal(fk.readVerdicts({ ...file, dates: "2026-12-13" }), null);
  assert.equal(fk.readVerdicts({ ...file, replaced: undefined }), null);
  assert.equal(fk.readVerdicts(null), null);
  assert.equal(await fk.loadVerdicts(async () => ({ ok: false })), null, "no file");
  assert.equal(await fk.loadVerdicts(async () => { throw new Error("offline"); }), null, "unreachable");
  assert.equal(await fk.loadVerdicts(async () => ({ ok: true, json: async () => { throw new SyntaxError("not JSON"); } })), null, "unreadable");
  assert.equal(await fk.loadVerdicts(null), null);
  const loaded = await fk.loadVerdicts(async (url, init) => (assert.match(String(url), /\/qb\/fp\/data\/first-snap-verdicts\.json$/), assert.equal(init.cache, "no-cache"), { ok: true, json: async () => file }));
  assert.deepEqual([...loaded.dates], dates);

  const v = { dates: new Set(["2026-12-13", "2026-12-14"]), replaced: new Set(["2026-12-14:reid"]) };
  assert.equal(fk.firstSnapVerdict(v, "2026-12-13", "reid"), "keeps");
  assert.equal(fk.firstSnapVerdict(v, "2026-12-14", "reid"), "replaced");
  assert.equal(fk.firstSnapVerdict(v, "2026-12-14", "mcvay"), "keeps");
  assert.equal(fk.firstSnapVerdict(v, "2026-12-15", "reid"), null, "a date the file doesn't cover");
  assert.equal(fk.firstSnapVerdict(null, "2026-12-13", "reid"), null);

  // Only a first snap known to keep its place starts at once; the flow waits for every other (snap-flow.js nextSnap).
  const game = (dateKey, playbook, snapOptions = OPTIONS) => ({ options: { dateKey, playbook, snapOptions } });
  const kept = game("2026-12-13", "reid");
  assert.equal(fk.startAtOnce(kept, v), true);
  assert.deepEqual(kept.keyed, [true]);
  for (const g of [game("2026-12-14", "reid"), game("2026-12-15", "reid"), game("2026-12-13", "reid", null)]) {
    assert.equal(fk.startAtOnce(g, v), false);
    assert.equal(g.keyed, undefined);
  }
  assert.equal(fk.startAtOnce(game("2026-12-13", "reid"), null), false, "no file: he waits");

  // The ball isn't snapped before the key is there: the press and the bench's own snap both ask.
  assert.equal(fk.keyIsHere({ scenario: { analysis: null } }), false);
  assert.equal(fk.keyIsHere({ scenario: null }), false);
  assert.equal(fk.keyIsHere({ scenario: { analysis: { bestId: "o_X" } } }), true);
  const main = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.equal((main.match(/flow\.doSnap\(\)/g) || []).length, 2, "two places snap the ball");
  assert.match(main, /if \(s\.phase === "presnap"\) return keyIsHere\(app\) \? flow\.doSnap\(\) : undefined;/);
  assert.match(main, /bench\.wait <= 0 && keyIsHere\(app\)\) \{\s*flow\.doSnap\(\);/);
});

test("started at once or after its key, the first snap is the same game", async () => {
  const [{ createSnapFlow }, { createGameEvents }, { createOracle }, { playSnap }, fk] = await Promise.all([load("js/app/snap-flow.js"), load("js/app/game-events.js"), load("js/app/oracle-client.js"), import(pathToFileURL(path.join(ROOT, "scripts", "qb-sim", "flow-player.mjs")).href), fp("first-key.js")]);
  const dates = fs.readdirSync(path.join(ROOT, "qb", "data", "first-snaps")).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort();
  const spread = [dates[1], dates[Math.floor(dates.length / 2)], dates[dates.length - 2]];
  const file = fk.readVerdicts(JSON.parse(fs.readFileSync(path.join(ROOT, "qb", "fp", "data", "first-snap-verdicts.json"), "utf8")));
  // A flow as the page builds it (the page's oracle client, inline here), on the date's shipped first snap; `atOnce` is first person's gameReady.
  async function start(dateKey, book, atOnce) {
    const first = await shippedFirstOf(dateKey, book);
    const app = { paused: true, frames: [], replay: null, eventsSeen: 0, lastPhase: null, lastEntry: null };
    let now = 0;
    const timers = new Map();
    let next = 1;
    const clock = { now: () => now, later: (fn, ms) => (timers.set(next, { at: now + ms, fn }), next++), cancel: (h) => timers.delete(h), advance(ms) { now += ms; for (const [h, tm] of [...timers]) if (tm.at <= now) (timers.delete(h), tm.fn()); } };
    const seen = { loading: [], startedAtOnce: false };
    const ui = new Proxy({}, { get: (_, k) => (k === "radio" ? ui : k === "loading" ? (text) => seen.loading.push(text) : k === "gameReady" ? (game) => (seen.startedAtOnce = atOnce ? fk.startAtOnce(game, file) : false) : () => {}) });
    const flow = createSnapFlow({ app, events: createGameEvents(), oracle: { ...createOracle(), daily: async () => first }, prefs: { playbook: book }, savePrefs() {}, tendencies: { observe() {}, finishDaily() {} }, dateKey, ui, clock });
    await flow.newGame({ dateKey, gameOptions: { snapOptions: { ...OPTIONS, playerEyes: false } } });
    return { app, flow, clock, seen };
  }
  const { PLAYBOOK_ORDER } = await sim("playbooks.js");
  let atOnce = 0;
  for (const dateKey of spread) {
    for (const book of PLAYBOOK_ORDER) {
      const where = `${book} ${dateKey}`;
      const waits = await start(dateKey, book, false);
      assert.deepEqual(waits.seen.loading.filter((t) => /^Reading/.test(t)), ["Reading the defense…"], `${where}: without the verdict he waits for the key`);
      const quick = await start(dateKey, book, true);
      const verdict = fk.firstSnapVerdict(file, dateKey, book);
      assert.equal(quick.seen.startedAtOnce, verdict === "keeps", where);
      if (verdict === "keeps") {
        atOnce++;
        assert.deepEqual(quick.seen.loading.filter((t) => /^Reading/.test(t)), [], `${where}: no wait before the huddle`);
        assert.ok(quick.app.state && quick.app.state.phase === "presnap", `${where}: in the huddle at once`);
        assert.equal(fk.keyIsHere(quick.app), false, `${where}: and the key still to come, so the ball can't be snapped yet`);
      }
      // The same throw either way: the key's read at its moment.
      const a = await playSnap(waits, 0, 18);
      const b = await playSnap(quick, 0, 18);
      assert.ok(fk.keyIsHere(quick.app), `${where}: the key is there by the snap`);
      assert.deepStrictEqual(b.an, a.an, `${where}: the same key`);
      assert.deepEqual(b.s.result, a.s.result, `${where}: the same play`);
      assert.deepEqual(quick.app.lastEntry.grade, waits.app.lastEntry.grade, `${where}: the same card`);
      assert.equal(!!quick.app.scenario.replaced, !!waits.app.scenario.replaced, where);
      assert.equal(quick.app.scenario.concept, waits.app.scenario.concept, where);
    }
  }
  assert.ok(atOnce >= 12, `most first snaps start at once (${atOnce} of 15)`);
});

test("the quality scaler steps down when frames run long and climbs back when they don't", async () => {
  const { createGovernor, createMeter } = await fp("perf.js");
  const g = createGovernor({ levels: 7 });
  const run = (ms, gap) => {
    for (let t = 0; t < ms; t += gap) g.tick(gap);
  };
  run(3000, 16.7);
  assert.equal(g.level, 0, "a steady 60 stays at full quality");
  assert.equal(g.tick(4000), false, "a tab switch is not a slow frame");
  run(3000, 33.4);
  assert.ok(g.level >= 2, `30 fps steps down (level ${g.level})`);
  const low = g.level;
  run(30000, 16.7);
  assert.ok(g.level < low, "a calm stretch steps back up");
  run(60000, 40);
  assert.equal(g.level, 6, "and it stops at the last level");
  const fixed = createGovernor({ start: 2, enabled: false, levels: 7 });
  for (let i = 0; i < 400; i++) fixed.tick(50);
  assert.equal(fixed.level, 2, "a fixed quality stays put");
  const m = createMeter(100);
  for (let i = 0; i < 99; i++) m.add(16.7, 0.5);
  m.add(50, 2);
  assert.equal(m.summary().hitches, 1);
});

test("first person draws with the shared world and keeps no football of its own", () => {
  const dir = path.join(ROOT, "qb", "fp", "js");
  const files = fs.readdirSync(dir);
  assert.deepEqual(files.sort(), ["eyes.js", "first-key.js", "line.js", "main.js", "options.js", "perf.js", "picture.js", "pocket.js", "view.js"], "no renderer, game flow or cards of its own");
  const src = Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(dir, f), "utf8")]));
  assert.match(src["picture.js"], /from "\.\.\/\.\.\/js\/gameday\/world\.js"/, "the picture is the Gameday world");
  for (const [name, text] of Object.entries(src)) {
    // The engine's state is read, never written: the football changes only through command().
    assert.ok(!/\b(s|state)\.(auto|slide|mikeId|moveInput|escapeDir|tucked|scramble|qbEyes|throwQueue|counted)\s*=[^=]/.test(text), `${name} writes engine state`);
    assert.ok(!/getContext\(/.test(text), `${name}: the world owns the canvas`);
  }
  // The voices, the call language and the code words are the shared ones.
  assert.match(src["main.js"], /from "\.\.\/\.\.\/js\/sim\/audible-codes\.js"/);
  assert.match(src["main.js"], /from "\.\.\/\.\.\/js\/app\/sound-wiring\.js"/);
  assert.match(src["main.js"], /snapOptions = \{ \.\.\.SNAP_OPTIONS, playerEyes: scheme\(\) === "mouse" \}/);
  assert.match(src["options.js"], /SNAP_OPTIONS = Object\.freeze\(\{ protectionCalls: true, scramble: true, fullCall: true \}\)/);
  // The game flow and the cards are the main game's.
  assert.match(src["main.js"], /createSnapFlow\(/);
  assert.match(src["main.js"], /from "\.\.\/\.\.\/js\/ui\/panels\.js"/);
  for (const own of ["recordSnap", "advanceFlow", "createFlow", "gradeSnap", "step("]) assert.ok(!src["main.js"].includes(own), `main.js runs its own ${own}`);
  // The flow keys the snaps under first person's options, on the clock it is given, and says how far past the last step the picture is.
  assert.match(src["main.js"], /oracle: createOracle\(\),/, "the oracle goes to the flow as it is");
  assert.match(src["main.js"], /gameOptions: \{ snapOptions \}/);
  assert.match(src["main.js"], /\n  clock,\n/, "the flow runs on first person's clock");
  assert.match(src["main.js"], /flow\.lead/);
  for (const own of [".analyze(", "analysis: null", "Lion! Lion!"]) assert.ok(!src["main.js"].includes(own), `main.js keeps its own ${own}`);
  // The teach tape is drawn from what the flow says it is showing, and a give's result waits for the run the flow plays.
  assert.match(src["main.js"], /tape: flow\.tape/, "the world poses the tape from flow.tape");
  assert.ok(!src["main.js"].includes("_replayBallAir"), "the tape's phase comes from the flow");
  assert.match(src["main.js"], /if \(app\.runFilm\) return flow\.skipFilm\(\);/, "while a give's run plays, the main press skips it");
  assert.match(src["main.js"], /"Skip the run"/);
  // The grade is the engine's: the play grade on the dots and the lower third, the day grade and its ceiling on the end screen, and no score of first person's own.
  assert.match(src["main.js"], /mark\(sn\.grade\.play\)/);
  assert.match(src["main.js"], /playText\(g\.play\)/);
  assert.match(src["main.js"], /gameGrade\(g\)/);
  assert.match(src["main.js"], /dayCeiling\(/);
  assert.ok(!/grade\.total|\.score\b|grade\.parts/.test(src["main.js"]), "nothing left of the 200-point score");
  // A snap pressed during a called motion is armed, as in the main game.
  assert.match(src["main.js"], /snapArmed\(s\)/);
  assert.match(src["main.js"], /"Snap armed: after the motion"/);
  // Leaving the pocket is timed at the press that opened the choice: the engine's decidedAt on escape and run.
  assert.match(src["main.js"], /openChoice\(app\.pocket, s\.t\)/);
  assert.match(src["main.js"], /type: "escape", dir: -1, decidedAt: at \}.*type: "run", decidedAt: at \}/);
  // The players are the world's (the modeled character, with the ones drawn in code as its last rung), and its credit lines show on the menu.
  assert.match(src["picture.js"], /createWorld\(canvas, \{ antialias, players, motion \}\)/);
  assert.match(src["picture.js"], /\{ rung: 3, ratio: 1 \},\n  \{ rung: BOTTOM, ratio: 1 \},/, "below the far copies comes the rung with the players drawn in code, then fewer pixels");
  assert.match(src["picture.js"], /export \{ CREDITS \}/);
  // The world keeps other men's bodies this far from the eyes of the player the camera is in; a lens that starts further out than that would cut into them.
  const room = Number(/const LENS = \{ room: ([\d.]+)/.exec(fs.readFileSync(path.join(ROOT, "qb", "js", "gameday", "captured.js"), "utf8"))[1]);
  const near = Number(/world\.camera\(\{[^}]*near: ([\d.]+)/.exec(src["picture.js"])[1]);
  // The result banner is centred in the field the card leaves open, not under the card.
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "fp.css"), "utf8");
  const side = /\.fp-side \{[^}]*width: ([^;]+);/.exec(css)[1];
  assert.ok(css.includes(`.fp-stage:has(.fp-side:not([hidden])) .banner {\n  right: calc(${side} + var(--s4));`), "the banner stops where the card starts");
  // And it is in the stands, above the horizon the men are at, starting below the bark.
  const banner = /\.fp \.banner \{([^}]*)\}/.exec(css)[1];
  const top = Number(/padding-top: (\d+)px/.exec(banner)[1]);
  const bark = Number(/\.fp \.toast \{\s*top: (\d+)px/.exec(css)[1]);
  assert.ok(/place-items: start center/.test(banner) && top >= bark + 40 && top + 88 < 0.42 * 600, `the banner starts at ${top}px: under the bark at ${bark}px and, at its tallest, over the horizon of a window 600px high`);
  assert.ok(near > 0 && near < room, `the camera's near distance (${near} yd) stays under the room the world keeps round his eyes (${room} yd)`);
  assert.match(src["main.js"], /CREDITS\.map\(/, "the menu shows the credits the model and the motion ask for");
  // The facemask is an SVG, which has no `hidden` property: it goes by class.
  assert.ok(!/helmetEl\.hidden/.test(src["main.js"]) && /\.fp-helmet\.off/.test(fs.readFileSync(path.join(ROOT, "qb", "fp", "fp.css"), "utf8")), "the film camera drops the facemask");
});

test("the page keeps the site's strict policy and loads nothing from elsewhere", () => {
  const dir = path.join(ROOT, "qb", "fp");
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  const main = fs.readFileSync(path.join(ROOT, "qb", "index.html"), "utf8");
  const policy = (text) => text.match(/Content-Security-Policy"\s+content="([^"]+)"/)[1];
  assert.equal(policy(html), policy(main), "same policy as the main game");
  assert.ok(html.includes('name="robots" content="noindex"'), "first person stays out of search");
  const files = [html, fs.readFileSync(path.join(dir, "fp.css"), "utf8"), ...fs.readdirSync(path.join(dir, "js")).map((f) => fs.readFileSync(path.join(dir, "js", f), "utf8"))];
  for (const text of files) assert.ok(!/https?:\/\//.test(text), "no absolute URLs: everything is served from this site");
  for (const [, src] of html.matchAll(/(?:src|href)="([^"]+)"/g)) assert.ok(src.startsWith("/") || src.startsWith("#"), `${src} is a same-site path`);
  for (const [, href] of html.matchAll(/(?:modulepreload|stylesheet)" href="([^"?]+)/g)) assert.ok(fs.existsSync(path.join(ROOT, href)), `${href} exists`);
});
