// Headless tests for what the Playbook Designer page does around the
// simulation: the whole-yard grid, playback speed, how much the board redraws,
// saving, reading plays that come from outside, the read order, and the list of
// files it loads early.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { clonePlay, createBlankPlay, mirrorPlay, nameWith, parsePlay, PERSONNEL_PRESETS, serializePlay, starterPlays } from "../playbook/js/sim/schema.js";
import { checkPlayLegality } from "../playbook/js/sim/nfl-rules.js";
import { addStep, describeBall, hasSteps, setMode, setRead, stepsOf } from "../playbook/js/sim/ball-steps.js";
import { troubleWith } from "../playbook/js/sim/option-check.js";
import { createSandboxPlay, runSandboxPlay } from "../playbook/js/sim/runner.js";
import { carryRoutes, MAX_DX, MAX_DY, MIN_DX, MIN_DY, nearestSpot, placePlayer, routeStarts, snapPlay, stepSpot, takenSpots } from "../playbook/js/app/grid.js";
import { advanceLive, advanceReplay, createLiveRun, createScene, DEFAULT_SPEED, liveScene, replayScene, SPEEDS } from "../playbook/js/app/playback.js";
import { BAD_PREFIX, createLibrary, PLAY_PREFIX, SETTINGS_KEY, uniqueName } from "../playbook/js/app/library.js";
import { giveBall, makeOption, matchPlayType, runnerOf, setReads, tidyReads } from "../playbook/js/app/assign.js";
import { createBoard } from "../playbook/js/render/board.js";
import { createViewport, extentOf, fieldY, fitViewport, screenX, screenY, zoomViewport } from "../playbook/js/render/viewport.js";
import { blockDir, createLayout, placeTag, take } from "../playbook/js/render/chalk.js";
import { ballWords, troubleOn } from "../playbook/js/render/ball-marks.js";
import { coverageOver, linkReveal, zoneName } from "../playbook/js/render/tokens.js";
import { filmLines, resultWords, whatHeSaw } from "../playbook/js/app/film-words.js";
import { COVERAGES } from "../qb/js/sim/defense.js";
import { REAL_SITUATIONS, situationRunOptions } from "../playbook/js/sim/situations.js";
import { wirePointer } from "../playbook/js/app/pointer.js";
import { wirePlays } from "../playbook/js/app/plays.js";
import { app, BALL_X, LOS, pathPoints } from "../playbook/js/app/state.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SETUP = { coverage: "cover3", defPersonnel: "auto", runCred: 0.5, noFlags: true, los: 30, down: 1, togo: 10 };
const passOf = (play) => play.ballGraph.nodes.find((n) => n.kind === "pass");
const onGrid = (play) => play.players.every((p) => Number.isInteger(p.align.dx) && Number.isInteger(p.align.dy)) && takenSpots(play).size === 11;

test("Grid: every starter and new play lines up legally on whole-yard spots of its own", () => {
  const plays = [...starterPlays(), ...Object.keys(PERSONNEL_PRESETS).map((personnel) => createBlankPlay({ personnel }))];
  for (const play of plays) {
    assert.ok(onGrid(play), `${play.name} is on the grid`);
    assert.equal(checkPlayLegality(play).legal, true, `${play.name} is legal`);
    assert.deepEqual(snapPlay(clonePlay(play)), play, `${play.name} does not move when snapped again`);
    assert.ok(onGrid(mirrorPlay(play)));
  }
});

test("Grid: a pointer anywhere finds the nearest open spot, and a taken one is never given out", () => {
  const taken = new Set();
  const play = starterPlays()[0];
  const mover = play.players[7];
  const others = takenSpots(play, mover.id);
  for (let x = -30; x <= 30; x += 0.37) {
    for (let y = -14; y <= 5; y += 0.41) {
      const free = nearestSpot(x, y, taken);
      assert.ok(Math.abs(free.dx - Math.max(MIN_DX, Math.min(MAX_DX, x))) <= 0.5 + 1e-9 && Math.abs(free.dy - Math.max(MIN_DY, Math.min(MAX_DY, y))) <= 0.5 + 1e-9);
      const spot = nearestSpot(x, y, others);
      assert.ok(!play.players.some((p) => p !== mover && p.align.dx === spot.dx && p.align.dy === spot.dy));
    }
  }
  assert.deepEqual(nearestSpot(3.52, 0, taken, { held: { dx: 3, dy: 0 } }), { dx: 3, dy: 0 }, "a hand resting between two spots does not make him chatter");
  assert.deepEqual(stepSpot({ dx: -3, dy: 0 }, 1, 0, takenSpots(play)), { dx: 4, dy: 0 }, "an arrow key steps past the men in the way");
  assert.equal(stepSpot({ dx: MAX_DX, dy: -1 }, 1, 0, taken), null);
});

test("Grid: a route goes where its man goes, by hand or by motion, and comes back exactly", () => {
  const play = createBlankPlay();
  const h = play.players.find((p) => p.label === "H");
  const { pts } = play.assignments[h.id].route;
  pts.splice(0, pts.length, { dx: -9.3, dy: 7 }, { dx: -3.4, dy: 14 });
  const before = clonePlay(play);
  const shift = () => pts.map((pt, i) => Math.round((pt.dx - before.assignments[h.id].route.pts[i].dx) * 10) / 10);

  const home = { ...h.align };
  placePlayer(play, h, { dx: home.dx + 3, dy: -2 });
  assert.deepEqual(shift(), [3, 3]);
  placePlayer(play, h, home);
  assert.deepEqual(play.assignments, before.assignments);

  let starts = routeStarts(play);
  play.presnap = [{ kind: "motion", playerId: h.id, trigger: "snapAtEnd", path: [{ dx: home.dx + 12, dy: -3 }] }];
  carryRoutes(play, starts);
  assert.deepEqual(shift(), [12, 12]);
  placePlayer(play, h, { dx: home.dx - 2, dy: -1 });
  assert.deepEqual(shift(), [12, 12], "his spot is not where the route begins while he has motion");
  placePlayer(play, h, home);
  starts = routeStarts(play);
  play.presnap = [];
  carryRoutes(play, starts);
  assert.deepEqual(play.assignments, before.assignments);
});

test("Grid: a route a sideline has bent opens up again when its man comes back, also in a later drag", () => {
  const play = createBlankPlay();
  const h = play.players.find((p) => p.label === "H");
  const { pts } = play.assignments[h.id].route;
  pts.splice(0, pts.length, { dx: h.align.dx, dy: 7 }, { dx: h.align.dx - 7.5, dy: 14 });
  const home = { ...h.align };
  const before = clonePlay(play);
  placePlayer(play, h, { dx: MIN_DX, dy: -1 });
  assert.deepEqual(pts.map((pt) => pt.dx), [MIN_DX, MIN_DX]);
  const flat = clonePlay(play);
  placePlayer(play, h, { dx: MIN_DX + 2, dy: -1 });
  placePlayer(play, h, home);
  assert.deepEqual(play.assignments, before.assignments);

  Object.assign(play, clonePlay(flat));
  const again = play.players.find((p) => p.id === h.id);
  placePlayer(play, again, home);
  assert.deepEqual(play.assignments, before.assignments, "also after an Undo");
});

test("Playback: the same play ends the same way at every speed and on every screen", () => {
  assert.equal(DEFAULT_SPEED, 0.75);
  assert.ok(SPEEDS.includes(0.5) && SPEEDS.includes(1));
  for (const play of starterPlays()) {
    const options = { ...SETUP, seed: 1002 };
    const { result, tickCount, tape } = runSandboxPlay(play, options);
    const lasted = {};
    for (const speed of SPEEDS) {
      for (const hz of [30, 59.94, 60, 120, 144]) {
        const state = createSandboxPlay(play, options);
        const run = createLiveRun(state);
        let shown = 0;
        while (!advanceLive(run, 1 / hz, speed)) shown += 1;
        assert.deepEqual(state.result, result);
        assert.equal(state.tickCount, tickCount);
        assert.equal(JSON.stringify(state.tape), JSON.stringify(tape));
        lasted[speed] = shown / hz;
      }
    }
    assert.ok(lasted[0.5] > lasted[0.75] && lasted[0.75] > lasted[1]);
  }
});

test("Playback: every picture is new, and the replay passes through each taped frame", () => {
  const state = createSandboxPlay(starterPlays()[0], { ...SETUP, seed: 1002 });
  const run = createLiveRun(state);
  const scene = createScene();
  let last = null;
  let same = 0;
  while (!advanceLive(run, 1 / 120, 0.75)) {
    liveScene(run, scene);
    const now = `${scene.x.join()}|${scene.y.join()}|${scene.ballX}`;
    if (state.t > 0 && now === last) same += 1;
    last = now;
  }
  assert.equal(same, 0, "no picture is shown twice once the ball is snapped");

  const end = state.tape.length - 1;
  for (const i of [0, 5, end]) {
    replayScene(state, i, scene);
    assert.equal(scene.x[3], state.tape[i].offense[3].x);
    assert.equal(scene.y[3], state.tape[i].offense[3].y);
  }
  let at = 0;
  let steps = 0;
  while (at < end) {
    const next = advanceReplay(state, at, 1 / 60, 1);
    assert.ok(next > at);
    at = next;
    steps += 1;
  }
  assert.equal(at, end);
  assert.ok(steps > 60);
});

// A canvas that only counts the pictures and the big rectangles put on it.
function fakeCanvas() {
  const calls = { drawImage: 0, fillRect: 0 };
  const plain = { measureText: (text) => ({ width: text.length * 6 }) };
  const ctx = new Proxy(plain, {
    get: (t, k) => (k in t ? t[k] : k in calls ? () => void calls[k]++ : () => {}),
    set: (t, k, v) => ((t[k] = v), true),
  });
  const canvas = { width: 0, height: 0, style: {}, calls, getContext: () => ctx };
  plain.canvas = canvas;
  return canvas;
}

test("Board: one canvas, grass drawn only when the view moves, and Reset puts the view back at once", (t) => {
  const made = [];
  globalThis.document = { createElement: () => (made.push(fakeCanvas()), made[made.length - 1]) };
  globalThis.window = { matchMedia: () => ({ matches: false }) };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });
  const top = fakeCanvas();
  const board = createBoard(top, { ballX: 26.65, los: 30, togo: 10 });
  const back = made[0];
  const spec = starterPlays()[0];
  const ui = { selectedId: spec.players[7].id, vertex: null, armed: null, pen: null, movingId: null, touch: false };
  const scene = createScene();
  const view = { mode: "design", spec, legality: checkPlayLegality(spec), shell: null, run: null, scene, reveal: false, ui };
  board.resize(1000, 700, 2);
  board.draw(view, 0);
  const grass = back.calls.fillRect;
  assert.ok(grass > 0);

  ui.movingId = ui.selectedId;
  for (let i = 1; i <= 5; i++) {
    board.startGlide(spec.players[7], i * 100);
    spec.players[7].align.dx -= 1;
    board.specChanged();
    board.draw(view, i * 100 + 20);
  }
  assert.equal(back.calls.fillRect, grass, "moving a man does not redraw the grass");

  ui.movingId = null;
  const run = createSandboxPlay(spec, { ...SETUP, coverage: "cover1", seed: 3 });
  const live = createLiveRun(run);
  Object.assign(view, { mode: "live", run });
  board.runChanged();
  liveScene(live, scene);
  board.draw(view, 1000);
  const rest = screenY(board.vp, 30);
  scene.ballY = 75;
  board.draw(view, 1016);
  assert.ok(screenY(board.vp, 30) > rest + 100, "the view follows a long gain");
  board.runChanged();
  assert.equal(screenY(board.vp, 30), rest);
  assert.ok(Math.abs(fieldY(board.vp, rest) - 30) < 1e-9, "a press before the next frame lands where it looks");

  const html = fs.readFileSync(path.join(ROOT, "playbook/index.html"), "utf8");
  assert.equal(html.match(/<canvas/g).length, 1, "every canvas on the page costs time in every frame");
});

// The board under a finger or a mouse, at a size, with nothing drawn on it.
function openPointer(t, width, height, preview = () => {}) {
  globalThis.document = { createElement: fakeCanvas };
  globalThis.window = { matchMedia: () => ({ matches: false }), addEventListener() {} };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });
  const heard = {};
  const canvas = Object.assign(fakeCanvas(), {
    addEventListener: (type, fn) => (heard[type] = fn),
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    setPointerCapture() {},
    classList: { add() {}, remove() {}, toggle() {} },
  });
  const board = createBoard(canvas, { ballX: BALL_X, los: LOS, togo: 10 });
  board.resize(width, height, 1);
  const nothing = () => {};
  const pointer = wirePointer({ canvas, board, scene: createScene(), redraw: nothing, preview, commit: nothing, release: nothing, select: nothing, reset: nothing, say: nothing });
  const tap = (dx, dy, pointerType, off = 0) => {
    const ev = { button: 0, pointerId: 1, pointerType, clientX: screenX(board.vp, BALL_X + dx) + off, clientY: screenY(board.vp, LOS + dy) + off };
    heard.pointerdown(ev);
    heard.pointerup(ev);
  };
  const drag = (from, to, pointerType) => {
    const at = ([dx, dy]) => ({ button: 0, pointerId: 1, pointerType, clientX: screenX(board.vp, BALL_X + dx), clientY: screenY(board.vp, LOS + dy) });
    heard.pointerdown(at(from));
    heard.pointermove(at(to));
    heard.pointerup(at(to));
  };
  return { board, tap, drag, pointer };
}

test("Pitching: a tap a little off on a small phone still starts with the man who has the ball", (t) => {
  const { tap } = openPointer(t, 510, 184);
  app.tool = "pitch";
  t.after(() => (app.tool = "select"));
  for (const [across, up] of [[-1.2, 0], [1.2, 0], [-0.8, 0.8], [-0.8, -0.8], [0, 1.2]]) {
    app.spec = createBlankPlay();
    app.pitch = null;
    const press = (label) => {
      const { dx, dy } = app.spec.players.find((p) => p.label === label).align;
      tap(dx + across, dy + up, "touch");
    };
    press("QB");
    press("H");
    assert.match(describeBall(app.spec), /^Snap to QB, (hand|pitch) to H/, `${across} across, ${up} up`);
  }
});

test("Dragging: a man who starts closer gets a new path from the page, and the warning about him goes", (t) => {
  const seen = [];
  const { drag } = openPointer(t, 900, 640, () => seen.push(app.gesture ? "held" : "let go"));
  app.tool = "select";
  app.spec = createBlankPlay();
  const z = app.spec.players.find((p) => p.label === "Z");
  const { step } = addStep(app.spec, { actorId: "p5", toId: z.id, at: 0 });
  setMode(app.spec, step, "pitch");
  setRead(app.spec, step, z.align.dx > 0 ? "endL" : "endR");
  assert.match(troubleWith(app.spec, step).text, /^Z starts too far away .* Start him closer/);
  const was = JSON.stringify(app.spec.assignments.p5);
  const { dx, dy } = z.align;
  drag([dx, dy], [Math.sign(dx) * 9, dy], "mouse");
  assert.equal(Math.abs(z.align.dx), 9);
  assert.notEqual(JSON.stringify(app.spec.assignments.p5), was);
  assert.equal(troubleWith(app.spec, step), null);
  assert.equal(seen.at(-1), "let go", "the card is brought up to date once he is put down");
});

test("Drawing: a press on the quarterback picks him and leaves the picked back's path alone", (t) => {
  t.after(() => (app.tool = "select"));
  for (const [width, height, pointerType] of [[374, 420, "touch"], [560, 270, "touch"], [900, 640, "mouse"]]) {
    const { tap } = openPointer(t, width, height);
    for (const snapKind of ["gun", "under", "pistol"]) for (const tool of ["run", "route"]) {
      app.spec = createBlankPlay({ snapKind });
      app.drawing = app.vertex = null;
      app.tool = tool;
      const [qb, rb] = ["QB", "RB"].map((l) => app.spec.players.find((p) => p.label === l));
      const before = JSON.stringify(app.spec.assignments);
      app.selectedId = rb.id;
      tap(qb.align.dx, qb.align.dy, pointerType, 2);
      const name = `${tool} from ${snapKind} at ${width}x${height}`;
      assert.equal(app.selectedId, qb.id, name);
      assert.equal(JSON.stringify(app.spec.assignments), before, name);

      // Once his path is under way it can still go over the quarterback.
      app.selectedId = rb.id;
      tap(rb.align.dx, rb.align.dy - 2, pointerType);
      tap(qb.align.dx, qb.align.dy, pointerType);
      assert.equal(app.selectedId, rb.id, name);
    }
  }
});

test("Drawing: a keeper drawn with Run Path still becomes an option, on the path that was drawn", (t) => {
  t.after(() => (app.tool = "select"));
  const { tap } = openPointer(t, 374, 420);
  for (const [side, over] of [["right", 1], ["left", -1]]) {
    for (const snapKind of ["gun", "under"]) {
      app.spec = createBlankPlay({ snapKind });
      app.drawing = app.vertex = null;
      app.tool = "run";
      const [qb, rb] = ["QB", "RB"].map((l) => app.spec.players.find((p) => p.label === l));
      app.selectedId = rb.id;
      tap(qb.align.dx, qb.align.dy, "touch", 2);
      for (const [dx, dy] of [[5 * over, -3], [8 * over, 2], [8 * over, 9]]) tap(dx, dy, "touch");
      assert.equal(runnerOf(app.spec), qb);
      const drawn = JSON.stringify(app.spec.assignments[qb.id].run.pts);
      assert.equal(JSON.parse(drawn).length, 3);

      const name = `${side} from ${snapKind}`;
      const said = makeOption(app.spec);
      assert.equal(describeBall(app.spec), "Snap to QB, hand to RB, or keep", name);
      assert.equal(JSON.stringify(app.spec.assignments[qb.id].run.pts), drawn, name);
      assert.match(said, /QB keeps it on the path you drew\.$/, name);
      const [step] = stepsOf(app.spec).before;
      assert.equal(step.read, over > 0 ? "endR" : "endL", `${name}: he reads the end he runs at`);
      assert.equal(troubleWith(app.spec, step), null, name);
    }
  }

  const alone = createBlankPlay();
  for (const p of alone.players) if (p.pos !== "QB") p.pos = "OL";
  assert.match(makeOption(alone), /^Nobody else on this play can take the ball from QB\./);
  assert.equal(hasSteps(alone), false);
});

test("Drawing: a path drawn over one that starts the other way first gets its marks where a straight one has them", (t) => {
  t.after(() => (app.tool = "select"));
  const { tap } = openPointer(t, 900, 640);
  for (const [snapKind, marks] of [["gun", [0, 1.5]], ["under", [1, 2.25]]]) {
    app.spec = createBlankPlay({ snapKind });
    app.drawing = app.vertex = null;
    app.tool = "run";
    const [qb, rb, h] = ["QB", "RB", "H"].map((l) => app.spec.players.find((p) => p.label === l));
    const end = h.align.dx < 0 ? "R" : "L";
    const over = Math.sign(-h.align.dx);
    const { step: first } = addStep(app.spec, { actorId: qb.id, toId: rb.id, at: 0 });
    setRead(app.spec, first, `end${end}`);
    const { step } = addStep(app.spec, { actorId: qb.id, toId: h.id, at: 1 });
    setRead(app.spec, step, `lb${end}`);
    assert.ok(app.spec.assignments[qb.id].run.pts.some((pt) => pt.dx * over < 0), "the page has him start the other way");

    app.selectedId = qb.id;
    const drawn = [[4, -4.5], [8, -3], [10, 6]].map(([dx, dy]) => ({ dx: dx * over, dy }));
    for (const { dx, dy } of drawn) tap(dx, dy, "mouse");
    assert.equal(app.spec.assignments[qb.id].run.pts.length, 3);
    assert.deepEqual([first.at, step.at], marks, snapKind);
  }
});

test("Drawing: a new route follows the taps on every size of board, whatever was there before", (t) => {
  const tree = {
    out: [[0, 10], [7, 10]], "quick out": [[0, 5], [5, 5]], slant: [[0, 3], [-5, 8]], curl: [[0, 11], [-1, 9]], post: [[0, 12], [-6, 22]], drag: [[-1, 2], [-14, 5]], flat: [[3, 1], [7, 3]], whip: [[0, 5], [-2, 5], [3, 5]],
  };
  for (const [width, height, pointerType] of [[374, 420, "touch"], [560, 270, "touch"], [768, 620, "touch"], [900, 640, "mouse"]]) {
    const { board, tap } = openPointer(t, width, height);
    for (const label of ["X", "H", "Y", "Z", "RB"]) {
      for (const [route, steps] of Object.entries(tree)) {
        app.spec = createBlankPlay();
        app.drawing = app.vertex = null;
        app.tool = "select";
        const p = app.spec.players.find((q) => q.label === label);
        const { dx, dy } = p.align;
        const side = dx < 0 ? -1 : 1;
        tap(dx, dy, pointerType);
        app.tool = "route";
        for (const [over, up] of steps) tap(dx + side * over, dy + up, pointerType);
        const { pts } = app.spec.assignments[p.id].route;
        const what = `${label} ${route} at ${width}x${height}, ${board.vp.scale.toFixed(1)} pixels a yard`;
        assert.equal(pts.length, steps.length, what);
        pts.forEach((pt, i) => assert.ok(Math.hypot(pt.dx - dx - side * steps[i][0], pt.dy - dy - steps[i][1]) < 0.1, what));
        assert.deepEqual([p.align.dx, p.align.dy], [dx, dy]);
      }
    }
    app.spec = createBlankPlay();
    app.drawing = app.vertex = null;
    app.tool = "route";
    const [x, h] = ["X", "H"].map((l) => app.spec.players.find((p) => p.label === l));
    app.selectedId = x.id;
    tap(x.align.dx, 9, pointerType);
    tap(h.align.dx, h.align.dy, pointerType, 3);
    assert.equal(app.selectedId, h.id, "a tap beside the next man picks him");
    tap(h.align.dx, 6, pointerType);
    tap(h.align.dx, 12, pointerType);
    tap(h.align.dx, 12, pointerType);
    assert.equal(app.drawing.done, true, "a tap on the last dot ends the path");
    assert.deepEqual([x, h].map((p) => app.spec.assignments[p.id].route.pts.length), [1, 2]);
  }
});

test("Drawing: a finished route stays until the next one is started, and its last dot picks it up again", (t) => {
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  for (const [width, height, pointerType] of [[374, 420, "touch"], [560, 270, "touch"], [900, 640, "mouse"]]) {
    const { tap, drag, pointer } = openPointer(t, width, height);
    app.spec = createBlankPlay();
    app.vertex = app.drawing = null;
    app.tool = "route";
    const x = app.spec.players.find((p) => p.label === "X");
    app.selectedId = x.id;
    const { dx } = x.align;
    const ups = () => app.spec.assignments[x.id].route.pts.map((q) => Math.round(q.dy));
    const click = (dy, wait = 2000) => {
      clock += wait;
      tap(dx, dy, pointerType);
    };
    click(6);
    click(10);
    click(10);
    click(10, 150);
    assert.deepEqual(ups(), [6, 10], "a double click on the last dot ends the route and keeps it");
    assert.equal(pointer.isDrawing(), false);
    clock += 2000;
    drag([dx, 10], [dx, 13], pointerType);
    assert.deepEqual(ups(), [6, 13], "a dot of the finished route can be dragged");
    assert.equal(pointer.isDrawing(), false);
    click(13);
    click(17);
    assert.deepEqual(ups(), [6, 13, 17], "a click on the last dot adds to the route again");
    pointer.endPath();
    drag([dx, 6], [dx, 4], pointerType);
    assert.deepEqual(ups(), [4, 13, 17], "also after ending it with a key");
    click(9);
    assert.deepEqual(ups(), [9], "a click on the field starts a new one");
    app.drawing = null;
    click(9);
    click(14);
    assert.deepEqual(ups(), [9, 14], "the dots of an older route do not catch the first click");
  }
});

test("Drawing: a path drawn right over a finished one keeps the breaks it shares with it", (t) => {
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  for (const [width, height, pointerType] of [[374, 420, "touch"], [560, 270, "touch"], [768, 620, "touch"], [900, 640, "mouse"]]) {
    const { tap, drag, pointer } = openPointer(t, width, height);
    for (const [label, tool, sign] of [["H", "route", 1], ["H", "motion", -1], ["RB", "run", 1]]) {
      const id = createBlankPlay().players.find((p) => p.label === label).id;
      const spots = () => pathPoints(id, tool).map((q) => [q.dx, q.dy]);
      const click = ([dx, dy]) => {
        clock += 2000;
        tap(dx, dy, pointerType);
      };
      const is = (want, what) => {
        const got = spots();
        assert.ok(got.length === want.length && got.every((q, i) => Math.hypot(q[0] - want[i][0], q[1] - want[i][1]) < 0.1), `${tool}, ${pointerType} at ${width}x${height}: ${what}, wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
      };
      const at = (dx, dy) => [dx, sign < 0 ? -dy / 2 - 2 : dy];
      const [low, high, out, inside] = [at(-9, 5), at(-9, 10), at(-16, 10), at(-2, 10)];
      const draw = (...points) => {
        app.spec = createBlankPlay();
        app.drawing = app.vertex = null;
        app.tool = tool;
        app.selectedId = id;
        points.forEach(click);
        click(points.at(-1));
        assert.equal(pointer.isDrawing(), false);
      };

      draw(high, out);
      click(high);
      is([high, out], "a click on a dot alone changes nothing");
      assert.equal(pointer.hasBegun(), true);
      click(inside);
      is([high, inside], "the break is where it was clicked");
      assert.equal(pointer.isDrawing(), true);
      if (tool === "route") assert.deepEqual(app.spec.assignments[id].route.pts.map((q) => q.action), ["cut", "run"]);

      draw(low, high, out);
      click(low);
      click(high);
      click(inside);
      is([low, high, inside], "two shared breaks");

      draw(low, high, out);
      click(high);
      click(low);
      click(inside);
      is([low, inside], "going back down the path starts over");

      draw(high, out);
      drag(high, [high[0] - 3, high[1]], pointerType);
      is([[high[0] - 3, high[1]], out], "a drag still moves the dot");
      click(inside);
      is([inside], "a new path after a drag starts where it is clicked");

      draw(high, out);
      click(high);
      click(out);
      click(inside);
      is([high, out, inside], "the last dot still picks the path up again");

      draw(high, out);
      click(high);
      app.vertex = null;
      click(inside);
      is([inside], "a dot that is no longer picked starts nothing");
    }
  }
});

test("Reading a play: anything broken is refused with a sentence and nothing half read", () => {
  const good = JSON.parse(serializePlay(starterPlays()[2]));
  const routeId = good.players.find((p) => good.assignments[p.id].role === "route").id;
  const breakIt = {
    "a point that is null": (p) => { p.assignments[routeId].route.pts = [null]; },
    "a point that is text": (p) => { p.assignments[routeId].route.pts = [{ dx: "4", dy: 5 }]; },
    "a point far off the field": (p) => { p.assignments[routeId].route.pts[0].dx = 1e9; },
    "a null pre-snap step": (p) => { p.presnap = [null]; },
    "a pre-snap list that is not one": (p) => { p.presnap = {}; },
    "motion for nobody": (p) => { p.presnap = [{ kind: "motion", playerId: "p99", path: [] }]; },
    "a null pass step": (p) => { p.ballGraph.nodes = [null]; },
    "no ball steps": (p) => { delete p.ballGraph; },
    "reads given as text": (p) => { passOf(p).reads = "p7"; },
    "a read for nobody": (p) => { passOf(p).reads = ["p99"]; },
    "a hot man who is not there": (p) => { passOf(p).hotId = "p99"; },
    "ten men": (p) => { p.players.pop(); },
    "two men with one id": (p) => { p.players[1].id = "p0"; },
    "an id that reaches the prototype": (p) => { p.players[1].id = "__proto__"; },
    "a man with no spot": (p) => { delete p.players[3].align; },
    "a missing assignment": (p) => { delete p.assignments[routeId]; },
    "an unknown assignment": (p) => { p.assignments[routeId] = { role: "kicker" }; },
    "a newer version": (p) => { p.schemaVersion = 99; },
  };
  for (const [what, change] of Object.entries(breakIt)) {
    const bad = clonePlay(good);
    change(bad);
    assert.throws(() => parsePlay(JSON.stringify(bad)), (err) => err.constructor === Error && /^[A-Z].*\.$/.test(err.message) && !/undefined|null|\[object/.test(err.message), what);
  }
  for (const text of ["", "{", "null", "[]", "7", '"play"']) assert.throws(() => parsePlay(text), Error);
  for (const play of [...starterPlays(), createBlankPlay(), mirrorPlay(starterPlays()[1])]) assert.deepEqual(JSON.parse(serializePlay(parsePlay(serializePlay(play)))), JSON.parse(serializePlay(play)));
});

test("Reading a play: one drawn before the grid is moved onto it", () => {
  const old = createBlankPlay();
  old.players.forEach((p) => {
    if (p.pos === "OL") p.align = { dx: p.align.dx * 1.3, dy: -0.35, onLos: true };
    else if (p.align.dy === 0) p.align = { dx: p.align.dx + 0.3, dy: -0.35, onLos: true };
    else p.align = { dx: p.align.dx + 0.2, dy: p.align.dy - 0.3, onLos: false };
  });
  const play = snapPlay(parsePlay(JSON.stringify(old)));
  assert.ok(onGrid(play));
  assert.equal(checkPlayLegality(play).legal, true);
});

// A stand-in for the browser's storage, with a size limit in characters.
function createStorage(limit = Infinity) {
  const data = new Map();
  return {
    data,
    limit,
    get length() { return data.size; },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => data.get(k) ?? null,
    removeItem: (k) => void data.delete(k),
    setItem(k, v) {
      const used = [...data].reduce((sum, [key, value]) => sum + (key === k ? 0 : key.length + value.length), 0);
      if (used + k.length + v.length > this.limit) throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
      data.set(k, v);
    },
  };
}

function openLibrary(storage, options = {}) {
  const heard = [];
  let waiting = null;
  const library = createLibrary({
    ...options,
    openStorage: () => storage,
    schedule: (fn) => (waiting = fn),
    cancel: () => { waiting = null; },
    onStatus: (s) => heard.push(s),
  });
  library.load();
  return { library, heard, tick: () => { const fn = waiting; waiting = null; fn?.(); }, isWaiting: () => !!waiting };
}

test("Library: plays save by themselves after the drag, and come back on reload", () => {
  const storage = createStorage();
  const a = openLibrary(storage);
  const play = createBlankPlay({ name: "Mine" });
  const { id } = a.library.add(play, { from: "starter_gun_smash" });
  a.library.setBusy(true);
  play.players[7].align.dx = 5;
  a.library.update(id, play);
  a.tick();
  assert.equal(storage.data.size, 0, "nothing is written while a player is being dragged");
  a.library.setBusy(false);
  assert.ok(a.isWaiting());
  a.tick();
  assert.equal(a.library.status, "saved");
  a.library.saveSetting("lastPlay", id);

  const b = openLibrary(storage);
  assert.equal(b.library.list().length, 1);
  assert.equal(b.library.get(id).play.players[7].align.dx, 5);
  assert.equal(b.library.get(id).from, "starter_gun_smash");
  assert.equal(b.library.setting("lastPlay"), id);

  const gone = b.library.remove(id);
  b.library.flush();
  assert.equal(openLibrary(storage).library.list().length, 0);
  b.library.restore(gone);
  b.library.flush();
  assert.equal(openLibrary(storage).library.get(id).play.name, "Mine");
});

test("Library: broken, newer, full and missing storage lose nothing and stop nothing", () => {
  const storage = createStorage();
  const first = openLibrary(storage);
  const { id } = first.library.add(createBlankPlay({ name: "Good" }));
  first.library.flush();
  const newer = JSON.stringify({ version: 2, play: {} });
  storage.setItem(`${PLAY_PREFIX}torn`, '{"version":1,"play":{"pl');
  storage.setItem(`${PLAY_PREFIX}empty`, JSON.stringify({ version: 1, play: { players: [null] } }));
  storage.setItem(`${PLAY_PREFIX}later`, newer);
  storage.setItem(SETTINGS_KEY, "[[");
  storage.setItem("someone.else", "kept");
  const { library } = openLibrary(storage);
  assert.deepEqual(library.list().map((e) => e.id), [id]);
  assert.equal(library.unreadable, 2);
  assert.equal(library.newer, 1);
  assert.equal(storage.getItem(`${BAD_PREFIX}torn`), '{"version":1,"play":{"pl', "an unreadable play is set aside, not thrown away");
  assert.equal(storage.getItem(`${PLAY_PREFIX}later`), newer);
  assert.equal(storage.getItem("someone.else"), "kept");
  assert.equal(openLibrary(storage).library.unreadable, 0, "and is mentioned once");

  const small = createStorage(400);
  const full = openLibrary(small);
  const kept = full.library.add(createBlankPlay({ name: "Too big" }));
  full.library.flush();
  assert.equal(full.library.status, "full");
  assert.equal(full.library.get(kept.id).play.name, "Too big");
  small.limit = Infinity;
  full.library.update(kept.id, createBlankPlay({ name: "Fits now" }));
  full.library.flush();
  assert.equal(full.library.status, "saved");
  assert.equal(openLibrary(small).library.get(kept.id).play.name, "Fits now");

  for (const openStorage of [() => { throw new Error("denied"); }, () => null]) {
    const library2 = createLibrary({ openStorage, schedule: () => 0, cancel: () => {} });
    library2.load();
    library2.add(createBlankPlay());
    library2.flush();
    assert.equal(library2.status, "blocked");
    assert.equal(library2.list().length, 1);
  }
});

// Two tabs on the same storage. `held` is the play in use in that tab.
function openTab(storage, options = {}) {
  const tab = { outside: [], clashes: [], held: null };
  const { library, tick, isWaiting } = openLibrary(storage, {
    ...options,
    isHeld: (id) => id === tab.held,
    onOutside: (list) => tab.outside.push(...list),
    onClash: (clash) => tab.clashes.push(clash),
  });
  return Object.assign(tab, { library, tick, isWaiting });
}
const moved = (library, id, dx) => {
  const play = clonePlay(library.get(id).play);
  play.players[7].align.dx = dx;
  return play;
};
const dxOf = (library, id) => library.get(id).play.players[7].align.dx;

test("Tabs: an older tab never writes over newer work, even if it was not told", () => {
  const storage = createStorage();
  const a = openTab(storage);
  const { id } = a.library.add(createBlankPlay({ name: "Mesh" }));
  a.library.flush();
  const b = openTab(storage);
  a.library.update(id, moved(a.library, id, -20));
  a.library.flush();

  b.library.update(id, moved(b.library, id, -10));
  b.library.flush();
  assert.equal(b.library.status, "saved");
  const [clash] = b.clashes;
  assert.equal(clash.id, id);
  assert.equal(clash.deleted, false);
  assert.equal(clash.copy.play.name, "Mesh copy");
  const c = openTab(storage);
  assert.equal(c.library.list().length, 2);
  assert.equal(dxOf(c.library, id), -20, "the newer play is as the first tab left it");
  assert.equal(dxOf(c.library, clash.copy.id), -10, "and this tab's version is beside it");
  assert.equal(dxOf(b.library, id), -20);

  b.library.update(clash.copy.id, moved(b.library, clash.copy.id, -9));
  b.library.flush();
  assert.equal(b.clashes.length, 1, "the copy then saves like any other play");

  a.library.sync();
  assert.deepEqual(a.outside.map((o) => o.id), [clash.copy.id]);
  a.library.update(id, moved(a.library, id, -19));
  a.library.flush();
  assert.equal(a.clashes.length, 0, "the first tab is not disturbed");
});

test("Tabs: plays added, renamed, changed and deleted elsewhere show up here", () => {
  const storage = createStorage();
  const a = openTab(storage);
  const one = a.library.add(createBlankPlay({ name: "One" })).id;
  const two = a.library.add(createBlankPlay({ name: "Two" })).id;
  a.library.flush();
  const b = openTab(storage);
  a.library.update(one, { ...a.library.get(one).play, name: "Renamed" });
  a.library.remove(two);
  const three = a.library.add(createBlankPlay({ name: "Three" })).id;
  a.library.flush();

  assert.deepEqual(b.library.sync(), []);
  assert.deepEqual([...b.library.names()], ["Renamed", "Three"]);
  assert.deepEqual(b.outside.map((o) => [o.id, !!o.before, !!o.after]).sort(), [[one, true, true], [two, true, false], [three, false, true]].sort());
  assert.deepEqual(b.library.sync(), []);
  assert.equal(b.outside.length, 3, "and only once");
  b.library.saveSetting("speed", 1);
  b.library.flush();
  assert.equal(openTab(storage).library.list().length, 2, "looking changes nothing that is stored");
});

test("Tabs: a play in use here waits, and changing it then keeps both", () => {
  const storage = createStorage();
  const a = openTab(storage);
  const { id } = a.library.add(createBlankPlay({ name: "Mesh" }));
  a.library.flush();
  const b = openTab(storage);
  b.held = id;
  a.library.update(id, moved(a.library, id, -20));
  a.library.flush();
  assert.deepEqual(b.library.sync([id]), [id]);
  assert.notEqual(dxOf(b.library, id), -20, "nothing moves while it is in use");
  b.held = null;
  assert.deepEqual(b.library.sync([id]), []);
  assert.equal(dxOf(b.library, id), -20);

  a.library.update(id, moved(a.library, id, -21));
  a.library.flush();
  b.library.update(id, moved(b.library, id, -5));
  assert.deepEqual(b.library.sync(), [], "one with changes waiting here is left for the save");
  assert.equal(dxOf(b.library, id), -5);
  b.library.flush();
  assert.equal(b.clashes.length, 1);
  assert.equal(dxOf(b.library, b.clashes[0].copy.id), -5);

  a.library.sync();
  b.library.update(id, moved(b.library, id, -12));
  b.library.flush();
  a.library.update(id, moved(a.library, id, -12));
  a.library.flush();
  assert.equal(a.clashes.length, 0, "the same change made twice needs no copy");
});

test("Tabs: deleting in one tab and changing in another loses neither", () => {
  const storage = createStorage();
  const a = openTab(storage);
  const { id } = a.library.add(createBlankPlay({ name: "Mesh" }));
  a.library.flush();
  const b = openTab(storage);

  a.library.update(id, moved(a.library, id, -20));
  a.library.flush();
  b.library.remove(id);
  b.library.flush();
  assert.deepEqual(b.clashes.pop(), { id, name: "Mesh", copy: null, deleted: false });
  assert.equal(dxOf(b.library, id), -20, "a play changed elsewhere is not deleted");
  assert.equal(dxOf(openTab(storage).library, id), -20);

  const gone = a.library.remove(id);
  a.library.flush();
  b.library.update(id, moved(b.library, id, -7));
  b.library.flush();
  const { copy, deleted } = b.clashes.pop();
  assert.equal(deleted, true);
  assert.equal(copy.play.name, "Mesh");
  assert.notEqual(copy.id, id);
  a.library.restore(gone);
  a.library.flush();
  assert.equal(a.clashes.length, 0, "undoing the delete brings back the first tab's play");
  const c = openTab(storage).library;
  assert.deepEqual([dxOf(c, id), dxOf(c, copy.id)], [-20, -7]);
});

test("Tabs: a clash with no room left keeps this tab's version on screen", () => {
  const storage = createStorage();
  const a = openTab(storage);
  const { id } = a.library.add(createBlankPlay({ name: "Mesh" }));
  a.library.flush();
  const b = openTab(storage);
  a.library.update(id, moved(a.library, id, -20));
  a.library.flush();
  storage.limit = 0;
  b.library.update(id, moved(b.library, id, -7));
  b.library.flush();
  const { copy } = b.clashes[0];
  assert.equal(b.library.status, "full");
  assert.equal(dxOf(b.library, copy.id), -7);
  assert.equal(dxOf(openTab(storage).library, id), -20);
  storage.limit = Infinity;
  b.library.flush();
  assert.equal(b.library.status, "saved");
  assert.equal(dxOf(openTab(storage).library, copy.id), -7);
});

test("Tabs: each tab reopens its own play, and a setting changed in one is kept by the other", () => {
  const storage = createStorage();
  const own = [createStorage(), createStorage()];
  const [a, b] = own.map((tab) => openLibrary(storage, { openTabStorage: () => tab }).library);
  a.rememberPlay("first");
  b.rememberPlay("second");
  assert.deepEqual(openLibrary(storage, { openTabStorage: () => own[0] }).library.lastPlays(), ["first", "second"]);
  assert.deepEqual(openLibrary(storage, { openTabStorage: () => { throw new Error("denied"); } }).library.lastPlays(), ["second"]);
  a.saveSetting("speed", 1);
  b.saveSetting("other", true);
  a.saveSetting("speed", 0.5);
  assert.deepEqual(JSON.parse(storage.getItem(SETTINGS_KEY)), { version: 1, lastPlay: "second", speed: 0.5, other: true });
});

test("Library: deleting a play when storage is full saves the work that was waiting, here or in another tab", () => {
  const storage = createStorage();
  const a = openTab(storage);
  const b = openTab(storage);
  const ids = ["One", "Two", "Three"].map((name) => a.library.add(createBlankPlay({ name })).id);
  a.library.flush();
  b.library.sync();
  const used = [...storage.data].reduce((sum, [k, v]) => sum + k.length + v.length, 0);
  storage.limit = used + 5;
  const longer = (name) => ({ ...a.library.get(ids[0]).play, name });
  const stored = () => JSON.parse(storage.getItem(PLAY_PREFIX + ids[0])).play.name;

  a.library.update(ids[0], longer("Waiting for room"));
  assert.equal(a.library.flush(), "full");
  a.library.remove(ids[1]);
  assert.equal(a.library.flush(), "saved");
  assert.equal(stored(), "Waiting for room");

  storage.limit = [...storage.data].reduce((sum, [k, v]) => sum + k.length + v.length, 0) + 5;
  a.library.update(ids[0], longer("Waiting for room once more"));
  assert.equal(a.library.flush(), "full");
  a.library.sync();
  assert.equal(a.isWaiting(), false, "nothing has changed, so nothing is tried");
  b.library.sync();
  b.library.remove(ids[2]);
  b.library.flush();
  a.library.sync();
  a.tick();
  assert.equal(a.library.status, "saved");
  assert.equal(stored(), "Waiting for room once more");
});

test("Tabs: two new plays that took the same name end up with two names, the same ones in both tabs", () => {
  for (const second of [1000, 1007]) {
    const storage = createStorage();
    let clock = 1000;
    const [a, b] = [openTab(storage, { now: () => clock }), openTab(storage, { now: () => clock })];
    const one = a.library.add(createBlankPlay({ name: "My Smash" })).id;
    clock = second;
    const two = b.library.add(createBlankPlay({ name: "My Smash" })).id;
    b.library.flush();
    a.library.flush();
    for (let i = 0; i < 2; i++) for (const t of [a, b]) t.library.sync(), t.library.flush();
    const names = (t) => [one, two].map((id) => t.library.get(id).play.name).sort();
    assert.deepEqual(names(a), ["My Smash", "My Smash 2"]);
    assert.deepEqual(names(b), names(a));
    assert.deepEqual(names(openTab(storage)), names(a));
    if (second > 1000) assert.equal(a.library.get(one).play.name, "My Smash", "the first one keeps it");
  }

  const storage = createStorage();
  const [a, b] = [openTab(storage), openTab(storage)];
  for (const t of [a, b]) t.library.add(createBlankPlay({ name: "My Play 3" }));
  for (const t of [a, b]) t.library.flush();
  assert.deepEqual([...b.library.names()].sort(), ["My Play 3", "My Play 4"]);
  a.library.add(createBlankPlay({ name: "Mesh" }));
  a.library.flush();
  const { id } = b.library.add(createBlankPlay({ name: "Mesh" }), { named: true });
  b.library.flush();
  b.library.sync();
  assert.equal(b.library.get(id).play.name, "Mesh", "a name a coach typed is left alone");
});

test("Tabs: a play brought back in another tab keeps its name", () => {
  const storage = createStorage();
  const [a, b] = [openTab(storage), openTab(storage)];
  const { id } = a.library.add(createBlankPlay({ name: "My Play 1" }));
  a.library.flush();
  b.library.sync();
  for (let i = 0; i < 2; i++) {
    a.library.remove(id);
    a.library.flush();
    const gone = b.library.get(id);
    b.library.sync();
    b.library.restore(gone);
    b.library.flush();
    a.library.sync();
    a.library.flush();
    b.library.sync();
    for (const t of [a, b]) assert.deepEqual([...t.library.names()], ["My Play 1"]);
  }
});

test("Names: a play brought back takes the next number when a newer one has its name", () => {
  const storage = createStorage();
  const a = openLibrary(storage).library;
  for (const [name, next] of [["My Gun Doubles Smash", "My Gun Doubles Smash 2"], ["My Play 1", "My Play 2"]]) {
    const gone = a.remove(a.add(createBlankPlay({ name })).id);
    assert.equal(a.bringBack(gone).play.name, name, "nothing else has its name");
    assert.equal(a.bringBack(gone).play.name, name, "it is not a second one of itself");
    a.remove(gone.id);
    const { id } = a.add(createBlankPlay({ name }));
    assert.equal(a.bringBack(gone).play.name, next);
    a.flush();
    const after = openLibrary(storage).library;
    assert.deepEqual([gone.id, id].map((i) => after.get(i).play.name), [next, name]);
  }
});

// The page's list of plays in one tab, with stand-ins for its controls.
function openPage(t, storage, options) {
  const controls = new Map();
  const control = () => ({
    hidden: false, disabled: false, textContent: "", value: "", options: [],
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(type, fn) { this[type] = fn; },
    append() {}, replaceChildren() {}, setAttribute() {},
  });
  const find = (sel) => controls.get(sel) || controls.set(sel, control()).get(sel);
  globalThis.document = { hidden: false, querySelector: find, querySelectorAll: (sel) => [find(sel)], createElement: control, addEventListener() {} };
  t.after(() => delete globalThis.document);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let plays = null;
  const { library } = openLibrary(storage, { ...options, onOutside: (...args) => plays.takeOutside(...args), onClash: (clash) => plays.takeClash(clash) });
  plays = wirePlays({ library, show() {} });
  plays.start();
  return {
    library, plays,
    press: (sel) => find(sel).click(),
    pick(id) {
      find("[data-play-select]").value = id;
      find("[data-play-select]").change();
    },
    // What the button in the note says, if there is one.
    offer: () => (find("[data-toast]").hidden || find("[data-toast-action]").hidden ? "" : find("[data-toast-action]").textContent),
    canUndo: () => !find("[data-undo]").disabled,
    says: () => find("[data-toast-text]").textContent,
    edit(dx) {
      app.spec.players[7].align.dx = dx;
      plays.commit();
      library.flush();
    },
  };
}

test("Tabs: bringing a play back, Undo and Redo never replace newer work of another tab", (t) => {
  const NOTE = "[data-toast-action]", UNDO = "[data-undo]";
  // The page and another tab on one play, which is at -20 in both.
  const open = () => {
    t.mock.timers.reset();
    const storage = createStorage();
    let clock = 0;
    const options = { now: () => ++clock };
    const first = openTab(storage, options).library;
    const { id } = first.add(createBlankPlay({ name: "Mesh" }));
    first.flush();
    first.rememberPlay(id);
    const page = openPage(t, storage, options);
    page.edit(-20);
    const other = openTab(storage, options).library;
    const change = (dx) => (other.update(id, moved(other, id, dx)), other.flush());
    const saved = () => openTab(storage, options).library.list().map((e) => [e.play.name, e.play.players[7].align.dx]);
    return { id, page, other, change, saved };
  };

  for (const button of [NOTE, UNDO]) {
    for (const deletedHere of [false, true]) {
      for (const told of [false, true]) {
        const { id, page, other, change, saved } = open();
        const gone = deletedHere ? other.get(id) : other.remove(id);
        if (deletedHere) page.press("[data-delete-play]");
        else other.flush();
        page.plays.sync();
        other.sync();
        assert.deepEqual([page.offer(), page.canUndo()], ["Bring it back", true]);
        other.bringBack(gone);
        other.flush();
        if (told) {
          page.plays.sync();
          assert.deepEqual([page.offer(), page.canUndo()], ["", false], "nothing to bring back once it is there");
          assert.equal(page.says(), '"Mesh" is back in the list.');
        }
        change(-15);
        if (told) page.plays.sync();
        else {
          page.press(button);
          assert.equal(app.playId, id);
          assert.equal(app.spec.players[7].align.dx, -15, "the newer one is shown");
        }
        assert.deepEqual(saved(), [["Mesh", -15]]);
      }
    }
  }

  for (const asleep of [false, true]) {
    const { page, other, id, change, saved } = open();
    page.edit(-19);
    page.press("[data-delete-play]");
    const older = other.get(id);
    other.sync();
    other.bringBack(older);
    other.flush();
    if (!asleep) page.plays.sync();
    change(-15);
    page.plays.sync();
    assert.equal(page.offer(), "Bring it back", "the other tab brought back an older one");
    page.press(NOTE);
    assert.deepEqual(new Map(saved()), new Map([["Mesh", -15], ["Mesh 2", -19]]));
  }

  for (const told of [false, true]) {
    const { page, other, saved } = open();
    page.pick("starter_gun_smash");
    page.edit(-14);
    const copy = app.playId;
    other.sync();
    const gone = other.get(copy);
    page.press(UNDO);
    page.library.flush();
    assert.equal(app.playId, "starter_gun_smash");
    other.sync();
    other.bringBack(gone);
    other.flush();
    if (told) page.plays.sync();
    other.update(copy, moved(other, copy, -11));
    other.flush();
    if (told) page.plays.sync();
    page.plays.redo();
    page.library.flush();
    assert.deepEqual([app.playId, app.spec.players[7].align.dx], [copy, -11], "Redo shows the newer one");
    assert.deepEqual(saved(), [["Mesh", -20], ["My Gun Doubles Smash", -11]]);
  }

  const { page, other, change, saved } = open();
  page.edit(-19);
  page.press("[data-revert]");
  assert.equal(page.offer(), "Undo");
  page.library.flush();
  other.sync();
  change(-15);
  page.plays.sync();
  assert.equal(page.offer(), "", "that Undo was about the step before");
  page.press(NOTE);
  assert.deepEqual(saved(), [["Mesh", -15]]);
});

test("Tabs: every tab lists the plays in the same order, oldest first", () => {
  const storage = createStorage();
  let clock = 0;
  const [a, b] = [openTab(storage, { now: () => ++clock }), openTab(storage, { now: () => ++clock })];
  const ids = [a, b, a, b].map((t, i) => t.library.add(createBlankPlay({ name: `Play ${i}` })).id);
  b.library.flush();
  a.library.flush();
  for (const t of [a, b]) t.library.sync();
  const back = a.library.remove(ids[1]);
  a.library.restore(back);
  for (const t of [a, b, openTab(storage)]) assert.deepEqual(t.library.list().map((e) => e.id), ids);
});

test("Names: flipping or copying a play with a long name keeps all of it, now and after a reload", () => {
  const storage = createStorage();
  const { library } = openLibrary(storage);
  const long = "Trips Bunch Wide Y Leak Throwback Off Play Actio";
  assert.equal(long.length, 48, "the most the name field takes");
  const flipped = mirrorPlay(createBlankPlay({ name: long }));
  assert.equal(flipped.name, `${long} (Flipped)`);
  assert.equal(mirrorPlay(flipped).name, long);
  const full = "A".repeat(60);
  assert.equal(mirrorPlay(createBlankPlay({ name: full })).name, full, "a name with no room for the ending stays as it is");
  const copy = createBlankPlay({ name: uniqueName(nameWith(flipped.name, " copy"), new Set()) });
  const ids = [flipped, copy].map((p) => library.add(p).id);
  library.flush();
  const again = openLibrary(storage).library;
  assert.deepEqual(ids.map((id) => again.get(id).play.name), [flipped.name, copy.name]);
});

test("Library: a play that could not be read back is never written", () => {
  const storage = createStorage();
  const { library } = openLibrary(storage);
  const play = createBlankPlay();
  const { id } = library.add(play);
  library.flush();
  const stored = storage.getItem(PLAY_PREFIX + id);
  play.assignments.p7 = { role: "route", route: { pts: [null] } };
  library.update(id, play);
  library.flush();
  assert.notEqual(library.status, "saved");
  assert.equal(storage.getItem(PLAY_PREFIX + id), stored);
});

test("Names: a second play of the same name gets a number and stays short", () => {
  const long = "A".repeat(60);
  assert.equal(uniqueName("Mesh", new Set()), "Mesh");
  assert.equal(uniqueName("Mesh", new Set(["Mesh", "Mesh 2"])), "Mesh 3");
  assert.equal(uniqueName(long, new Set([long])).length, 62);
  assert.equal(uniqueName("A".repeat(80), new Set(["A".repeat(64)])), `${"A".repeat(62)} 2`);
  const play = starterPlays()[0];
  assert.equal(mirrorPlay(mirrorPlay(play)).name, play.name);
});

test("Situations: edits save a separate play named for the moment and Free Lab restores the original play and undo history", (t) => {
  const storage = createStorage();
  const page = openPage(t, storage);
  page.edit(-19);
  page.edit(-17);
  const freeLabId = app.playId;
  const freeLabDx = app.spec.players[7].align.dx;
  const countBefore = page.library.list().length;
  assert.equal(page.canUndo(), true);

  // Entering and leaving without changing anything adds nothing to the library.
  const snap = page.plays.captureSession();
  page.plays.enterSituationPlay({ sitId: "sb52-philly-special", sitTitle: "Philly Special", basePlayId: snap.playId, baseSpec: snap.spec });
  page.plays.restoreSession(snap);
  assert.equal(page.library.list().length, countBefore);
  assert.equal(app.playId, freeLabId);
  assert.equal(app.spec.players[7].align.dx, freeLabDx);

  // Editing inside a situation saves a separate play named for the moment without overwriting the Free Lab play.
  const snap2 = page.plays.captureSession();
  page.plays.enterSituationPlay({ sitId: "sb52-philly-special", sitTitle: "Philly Special", basePlayId: snap2.playId, baseSpec: snap2.spec });
  page.edit(-11);
  const sitPlayId = app.playId;
  assert.notEqual(sitPlayId, freeLabId);
  assert.equal(app.spec.name, "Philly Special");
  assert.equal(page.library.get(freeLabId).play.players[7].align.dx, freeLabDx);

  // Returning to Free Lab restores the exact play and undo stack.
  page.plays.restoreSession(snap2);
  assert.equal(app.playId, freeLabId);
  assert.equal(app.spec.players[7].align.dx, freeLabDx);
  assert.equal(page.canUndo(), true);
  page.press("[data-undo]");
  assert.equal(app.spec.players[7].align.dx, -19);

  // Returning to the situation brings back the saved moment play.
  const snap3 = page.plays.captureSession();
  page.plays.enterSituationPlay({ sitId: "sb52-philly-special", sitTitle: "Philly Special", basePlayId: snap3.playId, baseSpec: snap3.spec });
  assert.equal(app.playId, sitPlayId);
  assert.equal(app.spec.name, "Philly Special");
  assert.equal(app.spec.players[7].align.dx, -11);
});

test("Assignments: the hot throw follows the reads, and nobody without a route is in them", () => {
  const play = starterPlays()[2];
  const node = passOf(play);
  const [first, ...rest] = node.reads;
  setReads(play, rest);
  assert.ok(![...node.reads, node.hotId, node.checkdownId].includes(first));
  assert.equal(node.hotId, rest[0]);
  play.assignments[rest[0]] = { role: "block", block: { kind: "passPro", dir: 0 } };
  play.assignments[rest[1]].route.pts = [];
  tidyReads(play);
  assert.ok(![...node.reads, node.hotId, node.checkdownId].some((id) => id === rest[0] || id === rest[1]));
  setReads(play, []);
  assert.equal(node.hotId, null);
  assert.equal(node.checkdownId, null);
});

test("Assignments: a run has one man with the ball and he is a back unless told otherwise", () => {
  const play = starterPlays()[0];
  play.playType = "run";
  assert.equal(matchPlayType(play).pos, "RB");
  const h = play.players.find((p) => p.label === "H");
  giveBall(play, h);
  assert.equal(runnerOf(play), h);
  assert.equal(Object.values(play.assignments).filter((a) => a.role === "runner").length, 1);
  assert.equal(runSandboxPlay(play, { ...SETUP, seed: 1002 }).result.carrierId, h.id);
  play.playType = "pass";
  assert.equal(matchPlayType(play), null);
  assert.equal(runnerOf(play), null);
});

// The page's <script src="/dir-boot.js"> tag, and what it is told to load.
function bootTag(html) {
  const tag = html.match(/<script\b[^>]*\bsrc="\/dir-boot\.js[^>]*>/)[0];
  const list = (name) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))[1].trim().split(/\s+/);
  return { tag, css: list("data-css"), main: list("data-main"), preload: list("data-preload") };
}

test("Page: every module the page needs is loaded early, and nothing else", () => {
  const { main, preload } = bootTag(fs.readFileSync(path.join(ROOT, "playbook", "index.html"), "utf8"));
  const at = (href) => path.resolve(ROOT, "playbook", href);
  const entry = at(main[0]);
  const needed = new Set();
  const visit = (file) => {
    if (needed.has(file)) return;
    needed.add(file);
    for (const m of fs.readFileSync(file, "utf8").matchAll(/^(?:import|export)[^;]*?from "(\.[^"]+)";/gm)) visit(path.resolve(path.dirname(file), m[1]));
  };
  visit(entry);
  needed.delete(entry);
  const names = (files) => [...files].map((f) => path.relative(ROOT, f)).sort();
  assert.deepEqual(names(preload.map(at)), names(needed));
});

test("Page: opens at any address, with or without the slash", () => {
  const html = fs.readFileSync(path.join(ROOT, "playbook", "index.html"), "utf8");
  const { tag, css, main, preload } = bootTag(html.slice(0, html.indexOf("</head>")));
  assert.ok(!/\s(?:async|defer|type)\b/.test(tag), "the loader has to run before the page is painted");
  assert.deepEqual([css.length, main.length], [1, 1]);
  for (const href of [...css, ...main, ...preload]) {
    assert.match(href, /^\.\.?\//);
    assert.ok(fs.existsSync(path.resolve(ROOT, "playbook", href)), href);
  }
  // Without the slash a browser would look for these one folder up, before the loader can stop it.
  for (const [, url] of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) assert.match(url, /^\/(?!playbook|qb)/, url);
  for (const file of fs.readdirSync(path.join(ROOT, "playbook"), { recursive: true })) {
    if (!/\.(?:html|css|js)$/.test(file)) continue;
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, "playbook", file), "utf8"), /["'`(]\/(?:playbook|qb)\b/, file);
  }
});

test("Situations: work done inside a situation on the Free Lab play survives Undo, and a deleted situation play comes back as its own", (t) => {
  const page = openPage(t, createStorage());
  const enter = () => {
    const session = page.plays.captureSession();
    page.plays.enterSituationPlay({ sitId: "s1", sitTitle: "Moment", basePlayId: session.playId, baseSpec: session.spec });
    return session;
  };
  const dx = () => app.spec.players[7].align.dx;
  let session = enter();
  page.edit(-11);
  const id = app.playId;
  page.plays.restoreSession(session);
  page.pick(id);
  session = enter();
  page.edit(-8);
  page.plays.restoreSession(session);
  page.edit(-5);
  page.plays.undo();
  assert.equal(dx(), -8);
  assert.equal(page.library.get(id).play.players[7].align.dx, -8);

  enter();
  page.press("[data-delete-play]");
  assert.notEqual(app.playId, id);
  page.press("[data-toast-action]");
  page.edit(-6);
  assert.equal(app.playId, id);
  assert.equal(page.library.list().length, 1);
});

test("Board: the view holds every point of a play, also past the end line, and zooming stays on the field", () => {
  const spec = starterPlays()[0];
  const extent = extentOf(spec);
  for (const [W, H] of [[390, 290], [470, 338], [936, 568], [1520, 900]]) {
    for (const los of [28, 57, 90, 99]) {
      const vp = fitViewport(createViewport(los), W, H, los, extent);
      assert.ok(screenY(vp, los + extent.ahead) > 5 && screenY(vp, los - extent.back) < H - 5, `${W}x${H} at ${los}`);
      const near = zoomViewport({ ...vp }, 2, 0, los);
      assert.ok(near.scale > vp.scale * 1.9);
      assert.ok(Math.abs(fieldY(near, screenY(near, los)) - los) < 1e-9);
    }
  }
});

test("Board: a zoomed-in board shows the whole play while it runs and comes back to the close-up", (t) => {
  const { board } = openPointer(t, 390, 290);
  const [spec, other] = starterPlays();
  board.frame(spec);
  const fitted = board.vp.scale;
  board.zoomTo(1.8, BALL_X - 12, LOS + 2);
  const near = { scale: board.vp.scale, ox: board.vp.ox, yMin: board.vp.yMin };
  board.stepBack(true);
  assert.equal(board.vp.scale, fitted);
  assert.equal(board.zoom(), 1);
  board.frame(other, { keep: true });
  board.frame(spec, { keep: true });
  board.stepBack(false);
  assert.deepEqual({ scale: board.vp.scale, ox: board.vp.ox, yMin: board.vp.yMin }, near);
});

test("Page: the script and the styles fold the defense settings away at the same width", () => {
  const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
  const query = /const compact = window\.matchMedia\("([^"]+)"\)/.exec(read("playbook/js/app/main.js"))[1];
  const css = read("playbook/styles.css");
  const at = css.indexOf(`@media ${query} {`);
  assert.ok(at > 0);
  assert.match(css.slice(at, css.indexOf("\n}", at)), /\.def-pop\.is-open/);
});

test("Board: tags keep off each other and inside the board", () => {
  const layout = createLayout({ W: 400, H: 300 });
  take(layout, 390, 150, 20);
  const spots = [0, 1, 2, 3].map(() => placeTag(layout, 390, 150, 50, 16, 10));
  for (const [i, a] of spots.entries()) {
    assert.ok(a.x + 25 <= 400 && a.x >= 25);
    for (const b of spots.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) >= 50 || Math.abs(a.y - b.y) >= 16);
  }
});

test("Drawing: on a phone a tap among the men on the line starts the run path, and a press on a route picks its man", (t) => {
  t.after(() => (app.tool = "select"));
  const { tap } = openPointer(t, 390, 290);
  app.spec = starterPlays().find((p) => p.id === "starter_trips_mesh");
  app.drawing = app.vertex = null;
  app.tool = "run";
  app.selectedId = "p6";
  tap(4, 0, "touch");
  assert.equal(app.selectedId, "p6");
  assert.equal(runnerOf(app.spec).id, "p6");

  app.spec = starterPlays()[0];
  app.tool = "select";
  app.selectedId = "p7";
  const x = app.spec.players.find((p) => p.label === "X");
  const q = app.spec.assignments[x.id].route.pts[0];
  tap((x.align.dx + q.dx) / 2, (x.align.dy + q.dy) / 2, "mouse");
  assert.equal(app.selectedId, x.id, "a press on a route picks its man");
});

test("Reads: one kept on a pass play is neither promised nor lost", () => {
  const play = starterPlays().find((p) => p.id === "starter_zone_read");
  assert.match(ballWords(play), /or keep/);
  play.playType = "pass";
  matchPlayType(play);
  const [step] = stepsOf(play).before;
  assert.ok(step.read);
  assert.doesNotMatch(ballWords(play), /or /);
  assert.ok(!["read", "option", "late"].includes(troubleOn(play, step)?.kind));
});

test("Blocks: a puller is drawn going to the hole whatever side was saved", () => {
  const play = starterPlays().find((p) => p.id === "starter_inside_zone");
  play.assignments.p6.run = { pts: [{ dx: -5, dy: 0 }, { dx: -6, dy: 8 }] };
  assert.equal(blockDir(play, play.players[3], { kind: "pullLead", dir: 1 }), -1);
});

test("Film: results and zones read plainly over hundreds of snaps", () => {
  const codes = /\b(LE|RE|LDT|RDT|LCB|RCB|NB|FS|SS|MIKE|WILL|SAM|DIME)\b|undefined|null|NaN|yds|TOUCHDOWN|COMPLETE|RECOVERS|\.\.| ,/;
  const kinds = new Set();
  const check = (run) => {
    const w = resultWords(run);
    kinds.add(run.result.td ? "td" : run.result.kind);
    assert.ok(w.head && w.detail, run.result.note);
    assert.doesNotMatch(w.detail, codes, run.result.note);
    assert.equal(w.yards === "", ["incomplete", "int", "fumble"].includes(run.result.kind));
    for (const [, line] of filmLines(run, run.result)) {
      assert.doesNotMatch(line, /\b(MIKE|WILL|SAM|LCB|RCB|LDT|RDT)\b|undefined|NaN/);
      if (run.result.td) assert.doesNotMatch(line, /brought down/);
    }
    for (const d of run.coverageReveal.defenders) if (d.zoneKey) assert.doesNotMatch(zoneName(d.zoneKey, d.zone?.kind === "deep"), /zone$/, d.zoneKey);
    linkReveal(run);
  };
  const covers = Object.keys(COVERAGES);
  starterPlays().forEach((play, i) => covers.forEach((coverage, k) => {
    check(runSandboxPlay(play, { ...SETUP, coverage, seed: 1000 + i * 31 + k * 7, recordTape: false }));
  }));
  const ladder = starterPlays().find((p) => p.id === "starter_hook_and_ladder");
  for (const sit of REAL_SITUATIONS) for (let s = 0; s < 3; s++) for (const play of [sit.coach.play, ladder]) check(runSandboxPlay(play, { ...situationRunOptions(sit, 701 + s * 9973), recordTape: false }));
  assert.ok(["td", "complete", "incomplete", "run"].every((k) => kinds.has(k)), [...kinds].join());

  const run = runSandboxPlay(starterPlays()[0], { ...SETUP, seed: 3 });
  assert.equal(coverageOver(run, { phase: "yac" }), true);
  assert.equal(coverageOver(run, { phase: "air" }), false);
  const way = { steps: [{ actor: { id: "a", label: "X" }, to: { label: "H" } }], cursor: 0, log: [], caught: true };
  assert.deepEqual(whatHeSaw({ way }, { carrierId: "a", td: true }), []);
  assert.match(whatHeSaw({ way }, { carrierId: "a", oob: true })[0][1], /went out of bounds/);
});
