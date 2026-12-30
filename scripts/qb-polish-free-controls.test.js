"use strict";

// Controls for free scrambling in First Person: analog pace on the sticks,
// taps and early presses on the keys, and living beside the assisted choice.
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
  const input = createInput({ app, view: { mode: "helmet" }, values: settings.values, now: () => 1000, manual: () => true });
  input.hooks = createHooks();
  return { app, settings, input };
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

test("the thumbstick has room for both pushes and turns smoothly", async () => {
  const { FREE_STICK: K, freeStickVector, leashed, stickState } = await ctl("stick.js");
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
  const mid = freeStickVector((K.at[0] + full) / 2, 0).pace;
  assert.ok(mid > 0 && mid < 1);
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
      assert.ok(Math.hypot(n.x - was.x, n.y - was.y) < 0.15, "no coarse jumps");
    }
    was = n;
  }
  assert.ok(turns >= 36);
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
  assert.match(src, /if \(!app\.replay\) syncWasdMove\(s\);/);
  assert.match(src, /function letGoOfKeys\(\) \{[^}]*clearWasd\(true\);/);
  assert.match(fs.readFileSync(path.join(ROOT, "qb/fp/js/controls/gamepad/index.js"), "utf8"), /host\.drive\(stride\.x, stride\.y, stride\.pace\)/);
});

test("the engine walks on a light push and runs on a firm one", async () => {
  const { live, to, run, go } = await engine();
  const { freeStickVector } = await ctl("stick.js");
  const { strideBy } = await ctl("gamepad/pad.js");
  for (const [light, firm] of [[freeStickVector(15, 0), freeStickVector(40, 0)], [strideBy(0.35, 0), strideBy(0.8, 0)]]) {
    const a = to(live("verts"), 1.5);
    const b = to(live("verts"), 1.5);
    go(a, light);
    go(b, firm);
    assert.equal(a.moveInput.pace, 0);
    assert.equal(b.moveInput.pace, 1);
    run(a, 0.8);
    run(b, 0.8);
    assert.ok(speed(a) > 1 && speed(b) > speed(a) + 1.5, `${speed(a)} vs ${speed(b)}`);
  }
});

test("keys: an early press waits for his feet, a quick tap still steps", async () => {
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

  // Finished just before his feet are free.
  s = (app.state = live("verts"));
  to(s, Math.max(0, F.freeFrom(s) - FEET.early / 2));
  input.pressed("up", s);
  input.lifted("up");
  assert.ok(!canManualMove(s));
  assert.equal(input.keyed(none, s), none);
  to(s, F.freeFrom(s) + 0.02);
  assert.deepEqual(input.keyed(none, s), { x: 0, y: 1 });
  input.lifted();
  assert.equal(input.keyed(none, s), none, "blur drops a kept tap");

  // Long before, or in the choice, or on another snap.
  s = (app.state = live("verts"));
  input.pressed("up", s);
  input.lifted("up");
  to(s, F.freeFrom(s) + FEET.early + 0.1);
  assert.equal(input.keyed(none, s), none);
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
  assert.equal(keepsTurn({ to: 0.4 }, s), false, "taking over from an escape takes the head");
  assert.equal(keepsTurn({ to: 0.4 }, { ...s, scramble: {} }, { picked: true }), true, "a picked receiver comes into view");
  assert.equal(keepsTurn(opening, { setup: { scramble: true } }), false);
  const { app, input } = await rig();
  app.ease = { ...opening };
  input.steered({ x: 1, y: 0 }, s, true);
  assert.ok(app.ease);
  input.steered({ x: 1, y: 0 }, { ...s, scramble: {} }, false);
  assert.equal(app.ease, null);
});

test("the assisted choice and his own steering share the snap", async () => {
  const { live, to, run, go, command } = await engine();
  const { pocketMoves } = await load("fp/js/pocket.js");
  const { choiceWords } = await load("fp/js/hud/live-choice.js");
  const { keepsThroughTuck } = await ctl("footing/feet.js");
  const { choiceMove } = await ctl("moves.js");

  // Take over from an assisted escape.
  let s = to(live("verts"), 1.5);
  assert.equal(choiceWords(s, pocketMoves(s)).cancel, "Stay in the pocket");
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
  assert.ok(can.escape && can.run && !can.climb);
  assert.deepEqual(choiceWords(s, can), { climb: "Out of pocket", cancel: "Close" });
  assert.equal(choiceWords({ scramble: {} }, can).climb, "No room", "unsteered snaps read as before");
  assert.equal(choiceMove("up", can), null, "W there closes the choice and runs");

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
  assert.ok(input.later("scramble", s));
  to(s, F.freeFrom(s) + 0.02);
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
