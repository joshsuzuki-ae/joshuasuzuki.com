"use strict";

// Controls for free scrambling in First Person: analog pace on the sticks,
// taps and early presses on the keys, living beside the assisted choice,
// pulling on an RPO, and throws and slides at the line.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
const ctl = (file) => load(`fp/js/controls/${file}`);
const mainSrc = () => fs.readFileSync(path.join(ROOT, "qb/fp/js/main.js"), "utf8");

async function engine() {
  const [{ createSnap, command, step, readyToSnap }, { KNOBS }, { CONCEPTS }, { SNAP_OPTIONS }, F] = await Promise.all([load("js/sim/engine.js"), load("js/sim/knobs.js"), load("js/sim/offense.js"), load("fp/js/options.js"), load("js/sim/free-scramble.js")]);
  const live = (concept, formation = "gunDoubles", opts = SNAP_OPTIONS) => {
    const s = createSnap({ seed: 2, knobs: KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation, concept, kill: "smash", coverage: "cover3", auto: true, ...opts });
    command(s, { type: "set" });
    for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
      if (readyToSnap(s)) command(s, { type: "hut" });
      step(s);
    }
    for (const d of s.defense) d.down = 99;
    return s;
  };
  const to = (s, t) => {
    while (s.phase === "live" && s.t < t) step(s);
    return s;
  };
  const run = (s, secs, until = () => false) => {
    for (let i = 0; i < secs * 60 && s.phase === "live" && !until(); i++) step(s);
    return s;
  };
  const go = (s, v) => command(s, { type: "move", x: v.x, y: v.y, manual: true, ...(v.pace === undefined ? {} : { pace: v.pace }) });
  const drops = () => {
    const seen = new Map();
    for (const concept of Object.keys(CONCEPTS)) {
      for (const formation of ["gunDoubles", "ucDoubles"]) {
        const s = live(concept, formation);
        if (s.phase === "live" && !seen.has(s.drop.name)) seen.set(s.drop.name, [concept, formation]);
      }
    }
    return [...seen.values()];
  };
  return { live, to, run, go, drops, command, step, F };
}

async function rig(over = {}) {
  const [{ createInput }, { createControlSettings }, { createHooks }, v] = await Promise.all([ctl("input.js"), ctl("settings.js"), ctl("host.js"), load("fp/js/view.js")]);
  const app = { look: { yaw: 0, pitch: 0 }, lookSource: "mouse", mouseLook: v.createMouseLook(), held: {}, visibleTargets: [], aimId: null, ease: null, touch: false, state: null, pocket: { mode: "play" }, ...over };
  const settings = createControlSettings();
  const clock = { t: 1000 };
  const view = { mode: "helmet" };
  const input = createInput({ app, view, values: settings.values, now: () => clock.t, manual: () => true });
  input.hooks = createHooks();
  return { app, settings, input, clock, view };
}

const FREE = { scramble: true, freeScramble: true };
// A snap as the contract with the engine describes it.
const snapOf = (over = {}) => ({
  setup: FREE, phase: "live", ball: { state: "held" }, t: 2, los: 30, ballX: 26,
  qb: { x: 26, y: 25, vx: 0, vy: 0 }, drop: { setTime: 1 }, steered: { since: 0.5 },
  free: { since: 0.5, held: 1, effort: 1, gait: "run", runAt: 0.8, top: 7, left: null, go: null, threat: null, carry: { vx: 0, vy: 0, speed: 0 } },
  moveInput: null, ...over,
});
const outOf = (over = {}) => {
  const s = snapOf({ scramble: { t0: 1.5, dir: 1 }, moveInput: { x: 1, y: 0, manual: true }, ...over });
  s.free.left = { t: 1, pressure: "clean", ttc: 3, rusherId: null };
  return s;
};

// One function of main.js, run against stand-ins for the page.
function fromMain(name, scope) {
  const src = mainSrc();
  const at = src.indexOf(`function ${name}(`);
  assert.ok(at >= 0, name);
  const body = src.slice(at, src.indexOf("\n}\n", at) + 2);
  return new Function(...Object.keys(scope), `${body}; return ${name};`)(...Object.values(scope));
}

const speed = (s) => Math.hypot(s.qb.vx, s.qb.vy);

test("pace: a light push steps, a firm one scrambles, and a steady stick holds one level", async () => {
  const { paceFor, cleanPace, keepPace, wayFor } = await ctl("footing/pace.js");
  const c = { at: [0.5, 0.6, 0.7], back: 0.06 };
  assert.equal(paceFor(0.3, null, c), 0);
  assert.equal(paceFor(0.7, null, c), 1);
  assert.equal(paceFor(1.3, null, c), 1);
  assert.equal(paceFor(NaN, 1, c), 0);
  const mid = paceFor(0.62, null, c);
  assert.ok(mid > 0 && mid < 1);
  for (const d of [-0.05, -0.02, 0.02, 0.05]) assert.equal(paceFor(0.62 + d, mid, c), mid, "tremor keeps the level");
  assert.equal(paceFor(0.66, 1, c), 1, "full pace holds through a wobble");
  assert.ok(paceFor(0.62, 1, c) < 1);
  assert.equal(paceFor(0.3, 1, c), 0);
  let last = 0;
  for (let i = 0; i <= 100; i++) {
    const p = paceFor(i / 100, last, c);
    assert.ok(p >= last);
    last = p;
  }
  assert.equal(last, 1);

  assert.equal(cleanPace(3), 1);
  assert.equal(cleanPace(-1), 0);
  assert.equal(cleanPace(NaN), undefined);
  const v = { x: 1, y: 0, pace: 0.4 };
  assert.equal(keepPace(v), v);
  assert.deepEqual(keepPace({ x: 0, y: 1 }, v), { x: 0, y: 1, pace: 0.4 });
  assert.deepEqual(keepPace({ x: 0, y: 1, pace: NaN }), { x: 0, y: 1 });
  assert.deepEqual(keepPace({ x: 0, y: 0 }, v), { x: 0, y: 0 });

  assert.deepEqual([wayFor(0, -1).x, wayFor(0, -1).y], [0, 1]);
  const a = wayFor(1, 0.001);
  assert.equal(wayFor(1, -0.06, a.way).way, a.way);
  const seam = wayFor(-1, 0.001);
  assert.equal(wayFor(-1, -0.02, seam.way).way, seam.way, "across the seam behind");
});

test("the thumbstick has two gears and turns smoothly", async () => {
  const { FREE_STICK: K, freeStickVector, leashed, stickState, ringInset } = await ctl("stick.js");
  const full = K.at[K.at.length - 1];
  assert.ok(K.travel >= 40 && K.travel <= 64, "comfortable travel");
  assert.ok(K.at[0] - K.dead >= 16, "a light band a thumb can find");
  assert.ok(full / K.travel >= 0.65 && full / K.travel <= 0.75, "firm from about 70% of travel");
  assert.ok(K.leash - K.back >= full, "easing back a little off the leash keeps full pace");
  assert.equal(freeStickVector(4, 3).way, null);
  const light = freeStickVector(0, -20);
  assert.deepEqual([light.x, light.y, light.pace], [0, 1, 0]);
  const firm = freeStickVector(40, 0);
  assert.deepEqual([firm.x, firm.y, firm.pace], [1, 0, 1]);
  assert.equal(K.travel, 48);
  for (let px = K.dead; px <= 60; px++) assert.equal(freeStickVector(px, 0).pace, px < 34 ? 0 : 1, `two gears only, at ${px}`);
  assert.equal(freeStickVector(27, 0, firm).pace, 1, "the run holds until well back");
  assert.equal(freeStickVector(25, 0, firm).pace, 0);
  assert.equal(freeStickVector(30, 0, light).pace, 0);
  assert.ok(Math.abs(50 - ringInset() - 100 * K.drawn * (34 / 48)) < 1e-9, "the ring lies where the run begins");
  const css = fs.readFileSync(path.join(ROOT, "qb/fp/js/controls/input.css"), "utf8");
  assert.match(css, /\.fp-stick\.free \{[^}]*--arc: 2px/);
  assert.match(css, /\.fp-stick\.free\.firm \{[^}]*--arc: 5px/);
  assert.equal(freeStickVector(8, 0, firm).way, firm.way, "a held push doesn't flicker at the edge");
  assert.equal(freeStickVector(8, 0).way, null);
  assert.equal(freeStickVector(200, 0).kx, K.travel);
  // A sweep round the rim moves in small steps.
  let was = null;
  let turns = 0;
  for (let deg = 0; deg < 360; deg += 1) {
    const r = (deg * Math.PI) / 180;
    const n = freeStickVector(Math.cos(r) * 44, -Math.sin(r) * 44, was);
    if (was && n.way !== was.way) {
      turns++;
      assert.ok(Math.hypot(n.x - was.x, n.y - was.y) < 0.25, "no coarse jumps");
    }
    was = n;
  }
  assert.ok(turns >= 32);
  const held = freeStickVector(14, 0);
  assert.equal(freeStickVector(14, 1, held).way, held.way, "a pixel of tremor near the middle");
  assert.deepEqual(leashed({ x: 0, y: 0 }, 200, 0, K.leash), { x: 200 - K.leash, y: 0 });

  const { live, to, F } = await engine();
  const s = live("verts");
  assert.equal(stickState(s), "wait", "shown at the snap, so an early push is kept");
  assert.equal(stickState(to(s, F.freeFrom(s) + 0.02)), "on");
});

test("the gamepad's left stick: dead zone, curve and full pace", async () => {
  const { strideBy, STRIDE, FEEL } = await ctl("gamepad/pad.js");
  assert.equal(strideBy(0.12, 0.1), null);
  assert.equal(strideBy(NaN, undefined), null);
  const light = strideBy(0, -0.35);
  assert.deepEqual([light.x, light.y, light.pace], [0, 1, 0]);
  const mid = strideBy(0.6, 0);
  assert.ok(mid.pace > 0 && mid.pace < 1);
  assert.equal(strideBy(0.21, 0), null);
  assert.deepEqual([0.23, 0.47, 0.49, 0.57, 0.65, 0.73].map((x) => strideBy(x, 0).pace), [0, 0, 0.25, 0.5, 0.75, 1]);
  assert.equal(strideBy(0.68, 0, strideBy(0.8, 0)).pace, 1);
  assert.equal(strideBy(-0.75, 0).pace, 1);
  assert.equal(strideBy(0.7, 0.7).pace, 1);
  assert.ok(STRIDE.dead >= FEEL.dead && STRIDE.rest < STRIDE.dead && STRIDE.at[0] - STRIDE.dead >= 0.2 && STRIDE.at[STRIDE.at.length - 1] <= 0.75);
  assert.ok(strideBy(0.2, 0, light), "keeps going just inside the dead zone");
  assert.equal(strideBy(0.1, 0, light), null);
  let was = strideBy(0.6, 0);
  const first = was;
  for (let i = 0; i < 20; i++) was = strideBy(0.6 + (i % 2 ? 0.03 : -0.03), i % 3 ? 0.03 : -0.03, was);
  assert.deepEqual(was, first, "a steady thumb sends one command");
});

test("pace survives every path to the engine", async () => {
  const { turnMove } = await ctl("moves.js");
  const { attachControls } = await ctl("host.js");
  const v = { x: 0, y: 1, pace: 0.3 };
  assert.equal(turnMove(v, 0.5).pace, 0.3);
  assert.equal(turnMove({ x: 0, y: 1, pace: 0 }, 0.5).pace, 0, "a pocket step's zero too");
  assert.ok(!("pace" in turnMove({ x: 0, y: 1 }, 0.5)), "keys stay without one");

  const { app, settings, input } = await rig();
  const more = attachControls({ app, input, controls: { settings }, live: () => true, canPass: () => true }, {});
  more.host.drive(1, 0, 0);
  assert.deepEqual(input.move({ x: 0, y: 0 }, {}, "stick"), { x: 1, y: 0, pace: 0 });
  assert.equal(input.st.from, "drive");
  more.host.drive(1, 0, 7);
  assert.equal(input.st.drive.pace, 1);
  more.host.drive(1, 0, 0.5);
  settings.set("moveRelative", "view");
  app.look.yaw = 0.6;
  const seen = [];
  more.hooks.add("trackpad", { move: (m) => ({ x: m.x, y: m.y }) });
  more.hooks.add("other", { move: (m, s, from) => (seen.push([m.pace, from]), undefined) });
  const out = input.move({ x: 0, y: 0 }, {}, "stick");
  assert.equal(out.pace, 0.5, "through the turn and a hook that drops it");
  assert.deepEqual(seen, [[0.5, "drive"]]);
  assert.equal(input.move(v, { setup: { scramble: true, freeScramble: true }, qbRunner: true }, "stick").pace, 1, "a runner always runs");
  assert.ok(!("pace" in input.move({ x: 1, y: 0 }, { setup: FREE, qbRunner: true }, "keys")), "not as a runner either");
  more.hooks.add("slow", { move: (m) => ({ ...m, pace: 0.2 }) });
  assert.equal(input.move(v, {}, "stick").pace, 0.2, "a hook may set its own");
  input.lifted();
  assert.equal(input.st.drive, null, "pause and blur let go");
  more.host.drive(1, 0, 0.5);
  input.reset();
  assert.equal(input.st.drive, null);

  const src = mainSrc();
  assert.match(src, /app\.wasdLastPace !== v\.pace/);
  assert.match(src, /manual: true, pace: v\.pace/);
  assert.match(src, /v\.pace === undefined \? \{ type: "move", x: v\.x, y: v\.y, manual: true \}/, "keys name no pace");
  assert.match(src, /if \(!app\.replay\) syncWasdMove\(s\);/);
  assert.match(src, /function letGoOfKeys\(\) \{[^}]*clearWasd\(true\);/);
  assert.match(fs.readFileSync(path.join(ROOT, "qb/fp/js/controls/gamepad/index.js"), "utf8"), /host\.drive\(stride\.x, stride\.y, stride\.pace\)/);
});

test("the engine walks on a light push and runs on a firm one", async () => {
  const { live, to, run, go } = await engine();
  const { freeStickVector } = await ctl("stick.js");
  const { strideBy } = await ctl("gamepad/pad.js");
  for (const [light, firm] of [[freeStickVector(15, 0), freeStickVector(40, 0)], [strideBy(0.35, 0), strideBy(0.8, 0)]]) {
    const a = live("verts");
    const b = live("verts");
    to(a, a.drop.setTime + 0.2);
    to(b, b.drop.setTime + 0.2);
    go(a, light);
    go(b, firm);
    assert.equal(a.moveInput.pace, 0);
    assert.equal(b.moveInput.pace, 1);
    run(a, 0.8);
    run(b, 0.8);
    assert.ok(speed(a) > 1 && speed(b) > speed(a) + 1.5, `${speed(a)} vs ${speed(b)}`);
  }
});

test("keys: a held press waits for his feet, a quick tap still steps", async () => {
  const { live, to, step, go, F } = await engine();
  const { canManualMove, wasdVector, pressWasd } = await load("fp/js/pocket.js");
  const { FEET } = await ctl("footing/feet.js");
  const { app, input } = await rig();
  const none = { x: 0, y: 0 };

  // Held from just after the snap.
  let s = (app.state = live("verts"));
  const held = {};
  pressWasd(held, "right", false);
  input.pressed("right", s);
  assert.ok(!canManualMove(s));
  to(s, F.freeFrom(s) + 0.02);
  assert.ok(canManualMove(s));
  assert.deepEqual(input.keyed(wasdVector(held), s), { x: 1, y: 0 });
  input.lifted("right");
  assert.equal(input.keyed(none, s), none, "letting go of a held key stops at once");

  // Down and up between two frames.
  to(s, 1.5);
  input.pressed("left", s);
  input.lifted("left");
  const tap = input.keyed(none, s);
  assert.deepEqual(tap, { x: -1, y: 0 });
  assert.deepEqual(input.keyed(none, s), tap, "until the play has moved on");
  go(s, tap);
  step(s);
  assert.deepEqual(input.keyed(none, s), tap);
  to(s, s.t + FEET.tap + 0.02);
  assert.equal(input.keyed(none, s), none);
  assert.ok(s.free);

  // Let go just before his feet are free: not kept.
  s = (app.state = live("verts"));
  to(s, Math.max(0, F.freeFrom(s) - 0.08));
  input.pressed("up", s);
  input.lifted("up");
  assert.ok(!canManualMove(s));
  assert.equal(input.keyed(none, s), none);
  to(s, F.freeFrom(s) + 0.02);
  assert.equal(input.keyed(none, s), none);
  input.pressed("up", s);
  input.lifted("up");
  assert.deepEqual(input.keyed(none, s), { x: 0, y: 1 });
  input.lifted();
  assert.equal(input.keyed(none, s), none, "blur drops a kept tap");

  // In the choice, or on another snap.
  input.pressed("up", s);
  input.lifted("up");
  assert.equal(input.keyed(none, s, true), none);
  input.pressed("up", s);
  input.lifted("up");
  assert.equal(input.keyed(none, to(live("verts"), 1.5)), none);

  // Without the option nothing is kept.
  const old = (app.state = to(live("verts", "gunDoubles", { scramble: true }), 1.5));
  input.pressed("up", old);
  input.lifted("up");
  assert.equal(input.keyed(none, old), none);

  const src = mainSrc();
  assert.match(src, /if \(WASD\[code\] && s\.phase === "live"/);
  assert.match(src, /if \(!ev\.repeat\) input\.pressed\(WASD\[code\], s\);/);
});

test("every device's steering is told to the guide and the other parts", async () => {
  const { live, to, go } = await engine();
  const { app, input } = await rig();
  const s = to(live("verts"), 1);
  let v = input.move({ x: 1, y: 0 }, s, "keys");
  const n = input.steered(v, s, true);
  assert.deepEqual([n.move, n.direct, n.from, n.device, n.pace, n.analog, n.first], ["keys", true, "keys", "desktop", 1, false, true]);
  go(s, v);
  to(s, s.t + 0.05);
  assert.equal(input.steered(v, s, false), null, "once each time he sets off");
  app.touch = true;
  v = input.move({ x: 1, y: 0, pace: 0.4 }, s, "stick");
  const t = input.steered(v, s, true);
  assert.deepEqual([t.move, t.device, t.pace, t.analog, t.first], ["stick", "touch", 0.4, true, false]);
  app.touch = false;
  app.inputDevice = "gamepad";
  input.st.drive = { x: 0, y: 1, pace: 1 };
  v = input.move({ x: 0, y: 0 }, s, "stick");
  const g = input.steered(v, s, true);
  assert.deepEqual([g.move, g.from, g.device], ["keys", "drive", "gamepad"]);
  const src = mainSrc();
  assert.match(src, /guide\.note\("move", told\);\s*more\.note\("move", told\);/);
});

test("the turn of the head lives with early steering", async () => {
  const { keepsTurn } = await ctl("footing/feet.js");
  const s = { setup: { scramble: true, freeScramble: true } };
  const opening = { to: 0.4, opening: true };
  assert.equal(keepsTurn(opening, s), true);
  assert.equal(keepsTurn(opening, s, { tied: true }), false);
  assert.equal(keepsTurn(opening, { ...s, scramble: {} }), false);
  assert.equal(keepsTurn(opening, { ...s, free: { gait: "step" } }), true, "a step leaves the opening turn");
  assert.equal(keepsTurn(opening, { ...s, free: { gait: "run" } }), false, "a run ends it");
  assert.equal(keepsTurn({ to: 0.4 }, s), false, "taking over from an escape takes the head");
  assert.equal(keepsTurn({ to: 0.4 }, { ...s, scramble: {} }, { picked: true }), true, "a picked receiver comes into view");
  assert.equal(keepsTurn(opening, { setup: { scramble: true } }), false);
  const { app, input } = await rig();
  app.ease = { ...opening };
  input.steered({ x: 1, y: 0 }, s, true);
  assert.ok(app.ease);
  input.steered({ x: 1, y: 0 }, { ...s, free: { gait: "run" } }, false);
  assert.equal(app.ease, null);
});

test("the assisted choice and his own steering share the snap", async () => {
  const { live, to, run, go, command } = await engine();
  const { pocketMoves } = await load("fp/js/pocket.js");
  const { keepsThroughTuck } = await ctl("footing/feet.js");

  // Take over from an assisted escape.
  let s = to(live("verts"), 1.5);
  assert.ok(command(s, { type: "escape", dir: 1 }));
  run(s, 0.3);
  assert.ok(pocketMoves(s).plant);
  go(s, { x: -1, y: 0, pace: 1 });
  run(s, 0.2);
  let can = pocketMoves(s);
  assert.ok(!s.escapeDir && can.escape && can.run && !can.plant, "back to the one Scramble button");

  // Out of the pocket on his own.
  s = to(live("verts"), 1.5);
  go(s, { x: 1, y: 0 });
  run(s, 3, () => !!s.scramble);
  assert.ok(s.scramble);
  can = pocketMoves(s);
  assert.deepEqual(can, { climb: false, escape: false, run: true, plant: false, slide: false }, "Run in place of Scramble");

  // Past the line he can slide.
  go(s, { x: 0, y: 1 });
  run(s, 4, () => pocketMoves(s).slide);
  assert.ok(pocketMoves(s).slide);
  assert.ok(command(s, { type: "slide" }));

  const f = { setup: { scramble: true, freeScramble: true } };
  assert.ok(keepsThroughTuck(f, 0, 1) && keepsThroughTuck(f, 0.7, 0.7));
  assert.ok(!keepsThroughTuck(f, 1, 0) && !keepsThroughTuck(f, 0, -1));
  assert.ok(!keepsThroughTuck({ setup: { scramble: true } }, 0, 1));
});

test("early presses for the assisted moves still land while he steers, on every drop", async () => {
  const { live, to, go, drops, command, step, F } = await engine();
  const M = await ctl("moves.js");
  const { pocketMoves, canManualMove } = await load("fp/js/pocket.js");
  const { stickState } = await ctl("stick.js");
  let kept = 0;
  const all = drops();
  assert.ok(all.length >= 10);
  for (const [concept, formation] of all) {
    for (const kind of ["scramble", "run"]) {
      for (const at of [0.05, 0.7]) {
        const s = to(live(concept, formation), at);
        if (s.phase !== "live") continue;
        const e = M.keepEarly(kind, s);
        let sent = false;
        for (let i = 0; i < 300 && s.phase === "live"; i++) {
          assert.equal(stickState(s) === "on", canManualMove(s), `${concept} at ${s.t}`);
          if (!sent && canManualMove(s)) sent = go(s, { x: 1, y: 0 });
          step(s);
          if (!e) {
            if (s.t > 2.5) break;
            continue;
          }
          const what = M.earlyNow(e, s);
          if (what === "wait") continue;
          assert.equal(what, "go", `${concept} (${formation}): ${kind} kept at ${at} was dropped`);
          const can = pocketMoves(s);
          assert.ok(kind === "scramble" ? can.climb || can.escape || can.run : command(s, { type: "run" }));
          kept++;
          break;
        }
      }
    }
  }
  assert.ok(kept > 10, `${kept} kept`);

  // Setting off after an early E drops it; an E pressed while moving stands.
  const { app, input } = await rig();
  const s = live("verts");
  to(s, Math.max(0, M.feetAt(s) - M.EARLY + 0.05));
  assert.ok(input.later("scramble", s));
  to(s, Math.max(s.t, F.freeFrom(s)) + 0.02);
  input.steered({ x: 1, y: 0 }, s, true);
  assert.equal(input.st.early, null);
  app.wasd = { right: true };
  assert.ok(input.later("scramble", s));
  input.steered({ x: 1, y: 0 }, s, true);
  assert.ok(input.st.early);
  input.drop();
  app.wasd = {};
  assert.ok(input.later("run", s));
  input.steered({ x: 0, y: 1 }, s, true);
  assert.ok(input.st.early, "a kept tuck stands");
});

test("out of the pocket on his own, Scramble becomes Run", async () => {
  const { pocketMoves, ownExit } = await load("fp/js/pocket.js");
  const { passMap } = await ctl("gamepad/pad.js");
  const { input } = await rig();
  const s = outOf();
  assert.ok(ownExit(s));
  const can = pocketMoves(s);
  assert.deepEqual(can, { climb: false, escape: false, run: true, plant: false, slide: false });
  assert.equal(passMap([], can).down, "KeyE");
  assert.equal(passMap([], can).up, "KeyR");
  assert.match(mainSrc(), /\} else if \(can\.plant \|\| \(can\.run && ownExit\(s\)\)\) \{\s*if \(can\.plant\) out\.push\(btn\("Set feet"[^\n]*\n\s*out\.push\(btn\("Run"/);

  // Inside the pocket the choice stays.
  assert.ok(pocketMoves(snapOf()).escape);
  // An assisted escape after a free step is the assist's.
  const helped = snapOf();
  input.helped("right", helped);
  helped.scramble = { t0: 2, dir: 1 };
  helped.free.left = { t: 2 };
  assert.ok(!ownExit(helped) && pocketMoves(helped).escape);
  // Unless he took over before leaving.
  const again = snapOf();
  input.helped("left", again);
  input.steered({ x: 1, y: 0 }, again, true);
  again.scramble = { t0: 2, dir: 1 };
  again.free.left = { t: 2 };
  assert.ok(ownExit(again));
  // Left by the assist before he ever steered.
  assert.ok(!ownExit(outOf({ scramble: { t0: 0.4, dir: 1 } })));
  assert.ok(!ownExit(outOf({ escapeDir: 1 })));
  assert.ok(!ownExit(outOf({ setup: { scramble: true } })));
  // Decided once: nothing later changes it.
  s.escapeDir = 1;
  assert.ok(ownExit(s));
});

test("an upright phone turns after his own way out", async () => {
  const { exitTurn, keepsTurn, FEET } = await ctl("footing/feet.js");
  const { escapeYaw } = await load("fp/js/view.js");
  const phone = { touch: true, aspect: 390 / 844, yaw: 0 };
  const turn = exitTurn(outOf(), phone);
  assert.equal(turn.to, escapeYaw(1));
  assert.equal(turn.rate, 5);
  assert.equal(exitTurn(outOf({ scramble: { t0: 1.5, dir: -1 }, moveInput: { x: -1, y: 0, manual: true } }), phone).to, escapeYaw(-1));
  assert.ok(keepsTurn(turn, outOf()), "steering on doesn't cancel it");
  assert.equal(exitTurn(outOf(), { ...phone, since: 300 }), null, "he just looked himself");
  assert.ok(exitTurn(outOf(), { ...phone, since: FEET.looked + 1 }));
  assert.equal(exitTurn(outOf(), { ...phone, aspect: 844 / 390 }), null);
  assert.equal(exitTurn(outOf(), { ...phone, touch: false }), null);
  assert.equal(exitTurn(outOf(), { ...phone, yaw: -0.8 }), null, "already looking that way");
  assert.equal(exitTurn(outOf({ moveInput: { x: 0, y: -1, manual: true } }), phone), null, "straight back");
  assert.equal(exitTurn(outOf({ escapeDir: 1 }), phone), null);

  const { app, input, clock } = await rig({ lookSource: "touch", touch: true });
  const s = outOf();
  input.feet(s, 1 / 60, phone.aspect);
  assert.equal(app.ease.to, escapeYaw(1));
  input.steered({ x: 1, y: 0, pace: 1 }, s, false);
  assert.ok(app.ease);
  app.ease = null;
  input.feet(s, 1 / 60, phone.aspect);
  assert.equal(app.ease, null, "once a snap");
  input.thumb(20, 0);
  clock.t += 200;
  input.feet(outOf(), 1 / 60, phone.aspect);
  assert.equal(app.ease, null);
});

test("tied to the view, a push keeps the bearing it began with", async () => {
  const { app, settings, input } = await rig();
  const s = snapOf();
  assert.deepEqual(input.move({ x: 0, y: 1 }, (app.look.yaw = 0.5, s), "keys"), { x: 0, y: 1 }, "downfield by default");
  settings.set("moveRelative", "view");
  app.look.yaw = 0;
  const first = { ...input.move({ x: 0, y: 1 }, s, "keys") };
  app.look.yaw = 0.8;
  assert.deepEqual(input.move({ x: 0, y: 1 }, s, "keys"), first);
  input.move({ x: 0, y: 0 }, s, "keys");
  assert.ok(input.move({ x: 0, y: 1 }, s, "keys").x < -0.5, "a new push takes the new bearing");
});

// The page's own sending of steering, against an engine kept to the contract.
async function sender(s) {
  const P = await load("fp/js/pocket.js");
  const r = await rig({ state: s, wasd: {}, wasdSent: false, wasdLastX: 0, wasdLastY: 0 });
  const sent = [];
  const stick = { v: { x: 0, y: 0 }, vector: () => stick.v };
  const sync = fromMain("syncWasdMove", {
    ...P, app: r.app, input: r.input, stick, refreshAll() {}, guide: { note() {} }, more: { note() {} },
    command: (st, cmd) => (sent.push({ t: st.t, ...cmd }), (st.moveInput = cmd.x || cmd.y ? { ...cmd } : null), true),
  });
  return { ...r, sent, stick, sync: () => sync(s) };
}

test("RPO: steering held through the mesh is sent so the engine can pull", async () => {
  const { canPull, canManualMove } = await load("fp/js/pocket.js");
  const { stickState } = await ctl("stick.js");
  const rpo = (over = {}) => snapOf({ t: 0.3, drop: { rpo: true, mesh: 0.65, setTime: 0.5 }, free: undefined, steered: undefined, ...over });
  assert.ok(canPull(rpo()));
  assert.ok(canPull(rpo({ t: 0.25 })));
  assert.ok(!canPull(rpo({ t: 0.24 })));
  assert.ok(!canPull(rpo({ t: 0.65 })));
  assert.ok(!canPull(rpo({ qbPulled: true })));
  assert.ok(canPull(rpo({ pullRequested: true })), "held on until the mesh");
  assert.ok(!canPull(rpo({ drop: { rpo: true, run: true, mesh: 0.6 } })));
  assert.ok(!canPull(rpo({ drop: { option: true, mesh: 0.8 } })));
  assert.ok(!canPull(rpo({ phase: "dead" })));
  assert.ok(!canPull(rpo({ ball: { state: "air" } })));
  assert.ok(!canPull(rpo({ setup: { scramble: true } })));
  assert.ok(!canPull(null));
  assert.ok(!canManualMove(rpo()), "his feet still wait for the mesh");
  assert.equal(stickState(rpo()), "wait");
  assert.equal(stickState(rpo({ t: 0.1 })), "wait");
  assert.equal(stickState(rpo({ setup: { scramble: true } })), "off");
  assert.equal(stickState(rpo({ drop: { rpo: true, run: true, mesh: 0.6 } })), "off");

  // The contract: steering in the window pulls at the mesh.
  const play = async (hold) => {
    const s = rpo({ t: 0 });
    const page = await sender(s);
    let pulled = false;
    for (let i = 0; i < 60; i++) {
      s.t = i / 60;
      hold(page, s.t);
      page.sync();
      if (s.t < s.drop.mesh) {
        if (s.t >= 0.25 && s.moveInput && s.moveInput.manual) pulled = true;
      } else if (!s.qbPulled) {
        if (!pulled) {
          s.phase = "yac";
          break;
        }
        s.qbPulled = true;
      }
    }
    return { s, sent: page.sent };
  };
  let out = await play((p) => (p.app.wasd.right = true));
  assert.ok(out.s.qbPulled);
  assert.equal(out.sent.length, 1, "one command carries through the mesh");
  assert.ok(out.sent[0].t >= 0.25 && out.sent[0].t < 0.27);
  assert.ok(!("pace" in out.sent[0]));
  out = await play((p) => (p.stick.v = { x: 1, y: 0, pace: 0 }));
  assert.ok(out.s.qbPulled);
  assert.equal(out.sent[0].pace, 0, "a stick names its pace");
  out = await play((p) => (p.input.st.drive = { x: 0, y: 1, pace: 1 }));
  assert.ok(out.s.qbPulled);
  out = await play((p) => (p.app.wasd.right = p.app.state.t < 0.2));
  assert.equal(out.sent.length, 0, "let go before the window");
  assert.equal(out.s.phase, "yac");
});

test("the line: a charging throw goes just before he crosses", async () => {
  const { throwBeforeLine, willCross, LINE } = await ctl("footing/line.js");
  const { wayFor } = await ctl("footing/pace.js");
  const { input } = await rig();
  const at = (far, vy = 7.4, mv = { x: 0, y: 1, manual: true }, over = {}) => snapOf({ qb: { x: 26, y: 30 + LINE.cross - far, vx: 0, vy }, moveInput: mv, ...over });
  assert.ok(!throwBeforeLine(at(1), 1 / 60));
  assert.ok(throwBeforeLine(at(0.35), 1 / 60));
  assert.ok(throwBeforeLine(at(0.8), 0.1), "a slow frame lets go sooner");
  assert.ok(!throwBeforeLine(at(0.1, 0), 1 / 60));
  assert.ok(!throwBeforeLine(at(0.1, 7, undefined, { throwQueue: {} }), 1 / 60));
  assert.ok(!throwBeforeLine(at(0.1, 7, undefined, { tucked: 1 }), 1 / 60));
  assert.ok(!throwBeforeLine(at(0.1, 7, undefined, { free: undefined }), 1 / 60));
  assert.ok(!throwBeforeLine(at(0.1, 7, undefined, { setup: { scramble: true } }), 1 / 60));
  assert.ok(willCross({ x: 0.707, y: 0.707, manual: true }));
  assert.ok(willCross({ x: 0, y: 1, manual: true, pace: 0.5 }));
  assert.ok(!willCross(null), "coasting stays behind");
  assert.ok(!willCross({ x: 0.92, y: 0.38, manual: true, pace: 1 }), "a shallow angle stays behind");
  assert.ok(!willCross({ x: 0, y: 1, manual: true, pace: 0.25 }), "a light push stays behind");
  assert.ok(!throwBeforeLine(at(0.4, 3.3, { x: 0, y: 1, manual: true, pace: 0 }), 0.1));
  assert.ok(!throwBeforeLine(at(0.2, 4, null), 1 / 60));
  assert.ok(willCross({ ...wayFor(Math.cos(Math.PI / 6), -Math.sin(Math.PI / 6)), manual: true, pace: 1 }), "exactly 30° crosses");
  assert.ok(!input.feet(at(0.2), 1 / 60, 1.7, false), "only a charging throw");
  assert.ok(input.feet(at(0.2), 1 / 60, 1.7, true));
  assert.match(mainSrc(), /if \(input\.feet\(s, [^;]*!!holdThrow && !holdThrow\.fired\)\) throwTo\(holdThrow\.id, "bullet"\);/);

  // Run at the line at any frame rate: it always goes in time.
  for (const fps of [10, 20, 30, 60, 144]) {
    for (const vy of [3.4, 5.2, 7.4]) {
      const s = at(5 + fps / 100, vy);
      let went = false;
      for (let i = 0; i < 1000 && !went; i++) {
        went = throwBeforeLine(s, 1 / fps);
        if (!went) s.qb.y += vy / fps;
        assert.ok(s.qb.y <= s.los + LINE.cross, `${fps} fps at ${vy}`);
      }
      assert.ok(went);
    }
  }
});

test("the line: a late throw input doesn't slide and says so once", async () => {
  const { justCrossed, PAST_LINE } = await ctl("footing/line.js");
  const { pocketMoves } = await load("fp/js/pocket.js");
  const { input } = await rig();
  const s = snapOf({ qbRunner: true, crossedAt: 2, t: 2.1, qb: { x: 26, y: 31, vx: 0, vy: 7 } });
  assert.ok(justCrossed(s));
  const said = [];
  const slid = [];
  const lateThrow = fromMain("lateThrow", { input, flow: { pumpEvents: () => said.push("(earlier news)") }, showBark: (t) => said.push(t) });
  const tapField = fromMain("tapField", { app: { state: s, pocket: { mode: "play" } }, situationHold: () => null, pocketMoves, lateThrow, pocketMove: (m) => slid.push(m) });
  tapField();
  tapField();
  assert.deepEqual(slid, []);
  assert.deepEqual(said, ["(earlier news)", PAST_LINE]);
  assert.equal(PAST_LINE, "Past the line");
  s.t = 2.41;
  assert.ok(!justCrossed(s));
  tapField("X");
  assert.deepEqual(slid, [], "a tap begun before he crossed never slides");
  tapField();
  assert.deepEqual(slid, ["slide"]);

  const crossed = (over) => snapOf({ qbRunner: true, crossedAt: 2, t: 2.1, ...over });
  assert.ok(!justCrossed(crossed({ free: undefined })), "nobody steered");
  assert.ok(!justCrossed(crossed({ tucked: 1.5 })), "tucked on purpose");
  assert.ok(!justCrossed(crossed({ optionKeep: true })));
  assert.ok(!justCrossed(crossed({ setup: { scramble: true } })));

  const src = mainSrc();
  assert.equal((src.match(/if \(pocketMoves\(s\)\.slide && lateThrow\(s[^)]*\)\) return;\s*if \(pocketMoves\(s\)\.slide\) return pocketMove\("slide"\);/g) || []).length, 3, "Space, click and field tap");
  assert.match(src, /btn\("Slide", null, \(\) => pocketMove\("slide"\), "primary"\)/, "the button slides at once");
  assert.match(fs.readFileSync(path.join(ROOT, "qb/fp/js/controls/gamepad/index.js"), "utf8"), /b === "down" && freeOn\(s\) \? host\.pocketMove\("slide"\) : tap\("Space"\)/);
});

test("the line: a quiet cue as he closes on it", async () => {
  const { lineAhead, createCue, LINE_AHEAD } = await ctl("footing/line.js");
  const { liftOver } = await ctl("footing/index.js");
  const at = (far, vy = 6, over = {}) => snapOf({ qb: { x: 26, y: 30 - far, vx: 0, vy }, ...over });
  assert.equal(LINE_AHEAD, "Line ahead");
  assert.equal(lineAhead(at(4.5)), 0);
  assert.ok(lineAhead(at(3.9)) > 0 && lineAhead(at(3.9)) < 0.3);
  assert.ok(lineAhead(at(2.5)) > lineAhead(at(3.5)));
  assert.equal(lineAhead(at(1)), 1);
  assert.equal(lineAhead(at(2, 1.9)), 0);
  assert.equal(lineAhead(at(2, -4)), 0);
  assert.equal(lineAhead(at(2, 6, { free: undefined })), 0, "only after steering");
  assert.equal(lineAhead(at(2, 6, { qbRunner: true })), 0);
  assert.equal(lineAhead(at(2, 6, { throwQueue: {} })), 0);
  const cue = createCue();
  const first = cue.step(at(1), 1 / 60);
  assert.ok(first > 0 && first < 1);
  for (let i = 0; i < 10; i++) cue.step(at(1), 1 / 60);
  assert.equal(cue.step(at(1), 1 / 60), 1);
  for (let i = 0; i < 10; i++) cue.step(at(1, 0), 1 / 60);
  assert.equal(cue.step(at(1, 0), 1 / 60), 0);
  const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  assert.equal(liftOver([box(1100, 660, 160, 40)], 1280, 720), 14);
  assert.equal(liftOver([box(150, 780, 160, 44)], 390, 844), 74, "over the buttons under it");
  assert.equal(liftOver([box(330, 574, 323, 52)], 1366, 650), 86, "over a tutorial card that reaches under it");
  assert.equal(liftOver([box(76, 564, 238, 48)], 390, 844), 14, "a card well above leaves it be");
  assert.match(fs.readFileSync(path.join(ROOT, "qb/fp/js/controls/footing/index.js"), "utf8"), /GUIDE = "\.fp-guide";\s*const UNDER = `[^`]*\$\{GUIDE\}`/);
});
