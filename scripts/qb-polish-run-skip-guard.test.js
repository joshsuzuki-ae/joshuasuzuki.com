"use strict";

// A press meant for the decision at an RPO's mesh doesn't skip the run film
// that starts with the handoff (qb/fp/js/controls/skip-guard.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
const mainSrc = fs.readFileSync(path.join(ROOT, "qb/fp/js/main.js"), "utf8");

const ready = Promise.all(["fp/js/controls/skip-guard.js", "js/sim/engine.js", "js/sim/knobs.js", "js/sim/run-film.js", "fp/js/options.js", "fp/js/incompletion-tail.js"].map(load)).then(
  ([G, E, K, F, O, T]) => ({ ...G, ...E, KNOBS: K.KNOBS, ...F, ...O, ...T })
);

function live(M, concept = "rpoStick", formation = "gunTrey") {
  const s = M.createSnap({ seed: 2, knobs: M.KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation, concept, kill: "smash", coverage: "cover3", auto: true, ...M.SNAP_OPTIONS });
  M.command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    if (M.readyToSnap(s)) M.command(s, { type: "hut" });
    M.step(s);
  }
  assert.equal(s.phase, "live", concept);
  return s;
}
const play = (M, s, until = Infinity) => {
  for (let i = 0; i < 900 && s.phase !== "dead" && s.t < until; i++) M.step(s);
  return s;
};

const DOCK = { left: 1000, right: 1100, top: 650, bottom: 690, width: 100, height: 40 };

// A snap in the mesh, with the guard listening as it does on the page.
async function rig(concept, formation) {
  const M = await ready;
  const app = { state: live(M, concept, formation), runFilm: null, paused: false, pocket: { mode: "play" } };
  const said = [];
  const guard = M.createSkipGuard({ app, say: (t) => said.push(t) });
  const on = {};
  guard.watch({ addEventListener: (type, fn) => (on[type] = fn) }, { querySelectorAll: () => [{ getBoundingClientRect: () => DOCK }] });
  const ev = (x = 400, y = 300, pointerId = 1) => ({ button: 0, clientX: x, clientY: y, pointerId });
  play(M, app.state, 0.3);
  return {
    M, app, said, guard, ev,
    handOff(charging = false) {
      play(M, app.state);
      assert.equal(app.state.result.kind, "run");
      app.runFilm = M.createRunFilm(app.state);
      guard.began(charging);
    },
    at(t) {
      app.runFilm.t = t;
    },
    down: (...a) => on.pointerdown(ev(...a)),
    up: (...a) => on.pointerup(ev(...a)),
    send: (type, e = {}) => on[type](e),
  };
}

test("after an RPO handoff every way of skipping rests, then works again", async () => {
  for (const [concept, formation] of [["rpoStick", "gunTrey"], ["rpoSlants", "gunTrips"], ["rpo", "gunDoubles"], ["shovel", "gunTrey"], ["zoneRead", "gunDoubles"]]) {
    const r = await rig(concept, formation);
    const span = r.M.SKIP_GUARD.read;
    assert.ok(span >= 0.6 && span <= 0.8);
    r.handOff();
    assert.equal(r.M.skipGuardFor(r.app.state, r.app.runFilm), span, concept);
    for (const t of [0, 0.1, span - 0.02]) {
      r.at(t);
      assert.equal(r.guard.key(), true, `${concept} key at ${t}`);
      assert.equal(r.guard.click(r.ev()), true);
      r.down();
      r.up();
      assert.equal(r.guard.tap(), true);
      r.down();
      r.up();
      assert.equal(r.guard.button(), true);
    }
    r.at(span + 0.02);
    assert.equal(r.guard.key(), false);
    assert.equal(r.guard.click(r.ev()), false);
    r.down();
    r.up();
    assert.equal(r.guard.tap(), false);
    r.down();
    r.up();
    assert.equal(r.guard.button(), false);
    assert.equal(r.guard.button(), false, "a button worked from the keyboard");
  }
});

test("the window runs on the film's own time", async () => {
  const r = await rig();
  r.handOff();
  const film = r.app.runFilm;
  while (film.t < r.M.SKIP_GUARD.read - 0.1) film.step(r.M.DT);
  assert.equal(r.guard.key(), true);
  while (film.t < r.M.SKIP_GUARD.read + 0.05) film.step(r.M.DT);
  assert.equal(film.done, false);
  assert.equal(r.guard.key(), false);
});

test("a press is judged by when it came down", async () => {
  const r = await rig();
  r.down(400, 300, 1);
  r.handOff();
  r.at(1.5);
  r.up(400, 300, 1);
  assert.equal(r.guard.tap(), true, "begun before the handoff, however late it lifts");

  r.at(0.6);
  r.down();
  r.at(0.9);
  r.up();
  assert.equal(r.guard.tap(), true, "a tap begun inside the window");
  r.at(0.6);
  r.down();
  r.at(0.9);
  r.up();
  assert.equal(r.guard.button(), true, "the button pressed inside the window");

  // Two thumbs: each answers for itself.
  r.at(0.5);
  r.down(400, 300, 2);
  r.at(0.8);
  r.down(500, 300, 3);
  r.up(500, 300, 3);
  assert.equal(r.guard.tap(), false);
  r.up(400, 300, 2);
  assert.equal(r.guard.tap(), true);
});

test("a press let go elsewhere doesn't speak for a later one", async () => {
  const r = await rig();
  r.handOff();
  r.at(0.5);
  r.down();
  r.up();
  r.at(1);
  assert.equal(r.guard.button(), false);
  r.down();
  r.send("pointercancel", r.ev());
  r.up();
  assert.equal(r.guard.tap(), false);
});

test("a dropped throw says why, once a snap", async () => {
  const { toastOf } = await load("fp/js/hud/live-words.js");
  const { PAST_LINE } = await load("fp/js/controls/footing/line.js");
  const r = await rig();
  r.handOff();
  r.at(0.2);
  r.down();
  r.up();
  assert.equal(r.guard.button(), true);
  assert.equal(r.guard.click(r.ev(1050, 670)), true);
  assert.deepEqual(r.said, [], "the button, and where Give stood, rest quietly");
  r.guard.click(r.ev());
  r.guard.key();
  assert.deepEqual(r.said, [r.M.TOO_LATE]);
  assert.equal(toastOf(r.M.TOO_LATE).kind, toastOf(PAST_LINE).kind, "shown as the other late throw is");

  const held = await rig();
  held.handOff(true);
  assert.deepEqual(held.said, [held.M.TOO_LATE], "a throw being held for when the ball went");
});

test("a handoff the player asked for is guarded without the note", async () => {
  const r = await rig();
  assert.equal(r.M.command(r.app.state, { type: "give" }), true);
  r.handOff(true);
  r.at(0.2);
  assert.equal(r.guard.click(r.ev()), true);
  assert.equal(r.guard.key(), true);
  assert.deepEqual(r.said, []);
});

test("a called handoff rests only for an echo", async () => {
  const r = await rig("zoneRun", "gunDoubles");
  r.handOff();
  const { echo, read } = r.M.SKIP_GUARD;
  assert.ok(echo >= 0.3 && echo < read);
  r.at(0.15);
  assert.equal(r.guard.key(), true);
  assert.equal(r.guard.click(r.ev()), true);
  r.at(echo + 0.02);
  assert.equal(r.guard.key(), false);
  assert.deepEqual(r.said, []);
});

test("the tail of an incompletion skips at once, on an RPO too", async () => {
  const r = await rig();
  // (Once the snap has reached him.)
  if (r.app.state.clock) play(r.M, r.app.state, r.app.state.clock.snap + 0.05);
  r.down();
  assert.equal(r.M.command(r.app.state, { type: "throwAway" }), true);
  play(r.M, r.app.state);
  r.app.runFilm = r.M.createIncompleteTail(r.app.state);
  assert.ok(r.app.runFilm);
  r.guard.began(true);
  r.up();
  assert.equal(r.guard.tap(), false);
  assert.equal(r.guard.key(), false);
  assert.equal(r.guard.click(r.ev()), false);
  assert.deepEqual(r.said, []);
  assert.equal(r.M.skipGuardFor(r.app.state, null), 0);
});

// One function of main.js, run against stand-ins for the page.
function fromMain(name, scope) {
  const at = mainSrc.indexOf(`function ${name}(`);
  assert.ok(at >= 0, name);
  const body = mainSrc.slice(at, mainSrc.indexOf("\n}\n", at) + 2);
  return new Function(...Object.keys(scope), `${body}; return ${name};`)(...Object.values(scope));
}

test("main.js asks the guard on each way a player skips, and not when settling", async () => {
  const r = await rig();
  let skips = 0;
  const scope = {
    app: r.app, skipGuard: r.guard, flow: { skipFilm: () => skips++ },
    turnTags: { takes: false }, byThumb: () => false, uiInput: { echo: () => false }, situationHold: () => null, rightPress: () => false,
    settlePostPlay() {}, awaitsGrade: () => false,
  };
  const primary = fromMain("primary", scope);
  const pressCanvas = fromMain("pressCanvas", scope);
  const tapField = fromMain("tapField", scope);
  const settleNow = fromMain("settleNow", scope);
  const made = /btn\("Skip the run", null, (\(\) => [^,]+), "primary"\)/.exec(mainSrc);
  assert.ok(made, "the Skip the run button");
  const button = new Function("skipGuard", "primary", `return ${made[1]};`)(r.guard, primary);
  const ways = [() => primary(), () => pressCanvas(r.ev()), () => (r.down(), r.up(), tapField()), () => (r.down(), r.up(), button())];

  r.handOff();
  r.at(0.2);
  for (const way of ways) way();
  assert.equal(skips, 0);
  settleNow();
  assert.equal(skips, 1, "leaving the game still settles the run");
  r.at(1);
  for (const way of ways) way();
  assert.equal(skips, 5);
  assert.match(mainSrc, /skipGuard\.watch\(window, actions\)/);
  assert.match(mainSrc, /shownFilm = !!app\.runFilm;\s*if \(shownFilm\) skipGuard\.began\(/);
});
