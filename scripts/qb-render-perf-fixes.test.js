// Three small fixes to the new renderer: a kept program lets go of its
// build, a replay's shadows stay on the play while the ball is held, and
// the last snap of a game is judged once.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import v8 from "node:v8";
import vm from "node:vm";
import { createProgramKeeper } from "../qb/gfx/perf/rebuild.js";
import { focusFor, createSplitGovernor } from "../qb/fp/js/picture-next.js";
import { createNextPacer } from "../qb/js/gameday/gfx-pace.js";
import { replayViewState, createStateOverlay } from "../qb/fp/js/view.js";
import { flowFor, playSnap } from "./qb-sim/flow-player.mjs";

// ------------------------------------------------------------ keeper

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");
const collect = async (refs) => {
  for (let i = 0; i < 10 && refs.some((r) => r.deref()); i++) {
    await new Promise((r) => setImmediate(r));
    gc();
  }
  return refs.filter((r) => r.deref()).length;
};

function material(props, program) {
  const m = { userData: {}, _listeners: { dispose: [null] } };
  Object.setPrototypeOf(m, { dispose() { props.delete(this); } });
  props.set(m, { programs: new Map([[1, program]]), uniforms: {} });
  return m;
}

// Frees a build of two materials that share a program, as world.js does,
// and returns weak handles on what should go with it.
function freeOne(keeper, props) {
  const program = {};
  const kept = material(props, program), other = material(props, program), build = { arrays: new Float32Array(1024) };
  // A material with a dispose of its own ties it to the build.
  other.dispose = () => { build.gone = true; props.delete(other); };
  const after = keeper.hold([kept, other]);
  kept.dispose();
  other.dispose();
  after();
  assert.ok(build.gone);
  return [new WeakRef(other), new WeakRef(build)];
}

test("a kept program lets go of the build it came from", async () => {
  const props = new WeakMap();
  const keeper = createProgramKeeper({ properties: { has: (m) => props.has(m), get: (m) => props.get(m) } });
  const refs = freeOne(keeper, props);
  assert.equal(keeper.size, 1);
  assert.equal(await collect(refs), 0, "nothing of the freed build is held");
  assert.equal(keeper.size, 1);
  const more = freeOne(keeper, props);
  assert.equal(await collect(more), 0);
  keeper.clear();
  assert.equal(keeper.size, 0);
});

// ------------------------------------------------------------ replay shadows

const film = { x: 26, y: 10, z: 21, yaw: Math.PI / 2, pitch: -0.65 };
const eye = { x: 24, y: 32, z: 1.8, yaw: Math.PI / 2, pitch: 0 };
const blank = { x: 0, y: 0, z: 0 };

function taped(extra = {}, ball = {}) {
  const qb = { id: "qb", x: 24, y: 32 }, rb = { id: "rb", x: 30, y: 45 };
  return { phase: "dead", t: 5, los: 40, qb, byId: { qb, rb }, carrier: null, ball: { state: "held", ...blank, ...ball }, ...extra };
}
const replayed = (s, phase, more = {}) => ({ state: replayViewState(s, { phase, t: 2 }, createStateOverlay()), replay: true, tape: { phase, t: 2 }, ...more });
const liveEyes = () => focusFor({ state: taped({}, { x: undefined, y: undefined }), eyes: "qb" }, eye);

test("a replayed ball that was never thrown keeps the shadows on the play", () => {
  const cases = [
    ["before the throw", taped({}, { state: "dead", from: { x: 24, y: 32 } }), "live", [24, 42]],
    ["after a sack", taped(), "dead", [24, 42]],
    ["on a scramble", taped({ scramble: { t0: 1, dir: 1 }, qbRunner: true }), "live", [24, 42]],
    ["after a scramble", taped({ scramble: { t0: 1, dir: 1 }, qbRunner: true }), "dead", [24, 42]],
  ];
  for (const [name, s, phase, want] of cases) {
    assert.deepEqual(focusFor(replayed(s, phase), film), want, name);
    assert.deepEqual(focusFor(replayed(s, phase, { eyes: "qb" }), eye), liveEyes(), `${name}, from the helmet`);
  }
  const run = taped({ carrier: "rb" }, { state: "carried" });
  for (const phase of ["yac", "dead"]) {
    assert.deepEqual(focusFor(replayed(run, phase), film), [30, 55], "a handoff follows the back");
    const [x, y] = focusFor(replayed(run, phase, { eyes: "qb" }), eye);
    assert.ok(x > 24 && y > liveEyes()[1], "and the helmet view leans toward him");
  }
  assert.deepEqual(focusFor(replayed(run, "live"), film), [24, 42], "the quarterback has it until the handoff");
  // Stopping the tape leaves (0, 0, 0) on the snap itself.
  const plain = taped({}, { x: undefined, y: undefined, z: undefined });
  assert.deepEqual(focusFor({ state: taped() }, film), focusFor({ state: plain }, film));
  assert.deepEqual(focusFor({ state: taped(), eyes: "qb" }, eye), liveEyes());
});

test("a real ball position is still followed in a replay", () => {
  const from = { x: 24, y: 32 };
  const caught = taped({ carrier: "rb" }, { state: "carried", from, x: 12, y: 60, z: 1.5 });
  const missed = taped({}, { state: "dead", from, x: 12, y: 60, z: 0.1 });
  for (const [s, phase] of [[caught, "air"], [caught, "yac"], [caught, "dead"], [missed, "dead"]]) {
    assert.deepEqual(focusFor(replayed(s, phase), film), [12, 60], phase);
    const [x, y] = focusFor(replayed(s, phase, { eyes: "qb" }), eye);
    assert.ok(x < 24 && y > liveEyes()[1], `${phase}, from the helmet`);
  }
  // A spike or kneel is drawn as a replay and places its held ball itself.
  const kneel = { state: taped({ phase: "live" }, { x: 12, y: 60, z: 1 }), replay: true, tape: null, eyes: "qb" };
  assert.deepEqual(focusFor(kneel, eye), focusFor(replayed(caught, "yac", { eyes: "qb" }), eye));
});

test("on real tapes the shadows stay with the players", async () => {
  const dir = new URL("../qb/data/first-snaps/", import.meta.url);
  const days = fs.readdirSync(dir).filter((f) => /^\d{4}-.*\.json$/.test(f)).sort().slice(0, 4);
  const books = days.map((f) => JSON.parse(fs.readFileSync(new URL(f, dir))).books.reid);
  const daily = { weather: books[0].weather, scenarios: books.map((b) => b.scenarios[0]) };
  const key = daily.scenarios[0].analysis;
  const h = await flowFor({ daily, dateKey: days[0].slice(0, 10), book: "reid", keys: { analyze: async () => key, replace: async () => null } });
  let held = 0, thrown = 0;
  const toss = (s, flow) => { if (s.t > 1.2 && s.reads[0]) flow.throwTo(s.reads[0].id); };
  // A handoff where the play has one, a throw, a scramble and a sack.
  const ways = [
    (s, flow) => { if (s.t > 0.5 && !flow.act({ type: "give" })) toss(s, flow); },
    toss,
    (s, flow) => { s.setup.scramble = true; if (s.t > 1) flow.act({ type: "run" }); },
    (s, flow) => { if (!thrown) toss(s, flow); },
  ];
  for (const [i, press] of ways.entries()) {
    const { s } = await playSnap(h, i, "first", { press });
    const { app, flow } = h;
    assert.ok(flow.startLoopReplay({}), `snap ${i + 1} has a tape`);
    const overlay = createStateOverlay();
    for (let k = 0; k < app.frames.length; k += 5) {
      flow.setLoopTime((Math.min(k + 4, app.frames.length - 1) + 0.01) / 60);
      const tape = flow.loopTape, state = replayViewState(s, tape, overlay);
      const [x, y] = focusFor({ state, replay: true, tape }, film);
      if (s.ball.from && tape.phase !== "live") {
        thrown++;
        const { x: bx, y: by } = state.ball;
        if (bx > -50 && by > -30 && by < 130) assert.deepEqual([x, y], [bx, by]);
      } else {
        held++;
        const who = (state.carrier && state.byId[state.carrier]) || state.qb;
        assert.deepEqual([x, y], [who.x, who.y + 10], `${s.result.kind} ${tape.phase}`);
      }
    }
    flow.stopLoopReplay();
  }
  assert.ok(held > 0 && thrown > 0, `${held} held, ${thrown} thrown`);
});

// ------------------------------------------------------------ governor

function counted() {
  const pacer = createNextPacer();
  const n = { verdicts: 0, on: true, today: 0 };
  let mean = pacer.mean;
  Object.defineProperty(pacer, "mean", { get: () => mean, set: (v) => { mean = v; n.verdicts++; } });
  const g = createSplitGovernor({ tick: () => { n.today++; return false; } }, pacer, () => n.on);
  const run = (s, secs = 3) => { for (let t = 0; t < secs * 1000; t += 20) g.tick(20, true, s); };
  const play = () => {
    const s = { phase: "presnap" };
    g.tick(20, false, s);
    s.phase = "live";
    run(s);
    s.phase = "dead";
    g.tick(20, false, s);
    return s;
  };
  return { g, n, run, play };
}

test("the last snap of a game is judged once, however often its card comes back", () => {
  const { g, n, run, play } = counted();
  const over = { over: true };
  const s = play();
  run(s);
  assert.equal(n.verdicts, 0);
  g.rest(16, over);
  assert.equal(n.verdicts, 1);
  for (let i = 0; i < 3; i++) {
    run(s);
    g.tick(20, false, s);
    run(s);
    g.rest(16, over);
    assert.equal(n.verdicts, 1, "back on the card");
  }
  // Away to the sideline and back, or another renderer for a moment.
  g.tick(20, false, null);
  n.on = false;
  g.tick(20, true, s);
  assert.equal(n.today, 1);
  n.on = true;
  run(s);
  g.end();
  assert.equal(n.verdicts, 1);
  // The next game's snaps each count.
  play();
  const last = play();
  assert.equal(n.verdicts, 2);
  g.rest(16, over);
  run(last);
  g.rest(16, over);
  assert.equal(n.verdicts, 3);
  // And so do frames that name no snap.
  run(null);
  g.tick(20, false);
  assert.equal(n.verdicts, 4);
});

test("a pause mid-game and an unjudged last snap lose no verdict", () => {
  const { g, n, run, play } = counted();
  const s = play();
  g.rest(16, { over: false });
  run(s);
  g.tick(20, false, { phase: "presnap" });
  assert.equal(n.verdicts, 1);
  // A last snap with nothing measured yet is judged on its replay.
  const late = { phase: "dead" };
  g.tick(20, false, late);
  g.rest(16, { over: true });
  run(late);
  g.rest(16, { over: true });
  run(late);
  g.end();
  assert.equal(n.verdicts, 2);
});
