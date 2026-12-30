"use strict";

// Gamepad support: reading the pad, its bindings, and the guide's words.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ctl = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "fp", "js", "controls", file)).href);

const padOf = (down = [], axes = [0, 0, 0, 0]) => ({ connected: true, mapping: "standard", axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })) });

test("only a connected standard pad is used", async () => {
  const { findPad } = await ctl("gamepad/pad.js");
  assert.equal(findPad([null, { ...padOf(), mapping: "" }, { ...padOf(), connected: false }]), null);
  const p = padOf();
  assert.equal(findPad([null, p]), p);
});

test("a press counts once, and a button held into a new moment waits", async () => {
  const { createReader, FEEL } = await ctl("gamepad/pad.js");
  const r = createReader();
  assert.deepEqual(r.read(padOf([0]), 0).pressed, ["A"]);
  assert.deepEqual(r.read(padOf([0]), 50).pressed, []);
  r.read(padOf(), 100);
  assert.deepEqual(r.read(padOf([13]), 200).pressed, ["down"]);
  assert.deepEqual(r.read(padOf([13]), 200 + FEEL.repeatAfter).repeated, ["down"]);
  r.hold();
  assert.equal(r.live("down"), false);
  assert.deepEqual(r.read(padOf([13]), 2000).repeated, []);
  r.read(padOf(), 2100);
  assert.deepEqual(r.read(padOf([13]), 2200).pressed, ["down"]);
  assert.equal(r.read(padOf([], [0.9, 0, 0, 0]), 2300).wayPressed, "right");
  r.hold();
  const o = r.read(padOf([], [0.9, 0, 0, 0]), 4000);
  assert.equal(o.wayPressed + o.wayRepeated, "");
  r.reset();
  assert.equal(r.held("down"), false);
});

test("the right stick has a dead zone and a curve, and honors the settings", async () => {
  const { lookBy } = await ctl("gamepad/pad.js");
  assert.deepEqual(lookBy(0.1, 0.05, 0.1), { yaw: 0, pitch: 0 });
  const full = lookBy(1, 0, 0.1).yaw;
  const half = lookBy(0.55, 0, 0.1).yaw;
  assert.ok(full < 0, "right turns right");
  assert.ok(Math.abs(half) < Math.abs(full) * 0.4);
  assert.ok(Math.abs(lookBy(1, 0, 0.1, { sensitivity: 2 }).yaw - full * 2) < 1e-9);
  assert.ok(lookBy(0, -1, 0.1).pitch > 0);
  assert.ok(lookBy(0, -1, 0.1, { invertY: true }).pitch < 0);
});

test("each moment's buttons", async () => {
  const { throwSlots, passMap, buttonFor, MAPS, legendFor } = await ctl("gamepad/pad.js");
  const s = { reads: [1, 2, 3].map((n) => ({ n, id: `r${n}` })) };
  const slots = throwSlots(s, { id: "rb" });
  assert.deepEqual(slots.map((t) => [t.button, t.code]), [["A", "Digit1"], ["B", "Digit2"], ["X", "Digit3"], ["Y", "KeyC"]]);
  const m = passMap(slots, {});
  assert.equal(m.left, "KeyT");
  assert.equal(m.down, "KeyE");
  assert.equal(m.up, "KeyR");
  assert.equal(m.RT, "Space");
  assert.equal(passMap(slots, { plant: true }).down, "ArrowDown");
  assert.equal(passMap(slots, {}, true).right, "KeyG");
  assert.equal(buttonFor(MAPS.line, "C"), "X");
  assert.equal(buttonFor(MAPS.option, "G"), "B");
  assert.equal(buttonFor(MAPS.run, "Space"), "A");
  assert.equal(buttonFor(MAPS.line, "K"), "");
  for (const mode of Object.keys(MAPS)) assert.ok(Array.isArray(legendFor(mode)));
});

test("pad bindings show only while a pad is connected", async () => {
  const { bindingsFor, legacyBindings } = await ctl("bindings.js");
  const { setConnected, OPTIONS } = await ctl("gamepad/options.js");
  assert.equal(OPTIONS.length, 0);
  const before = bindingsFor("desktop", {});
  const old = legacyBindings("desktop", {});
  assert.ok(!before.some((g) => g.id === "gamepad"));
  setConnected(true);
  try {
    const now = bindingsFor("desktop", {});
    const g = now.find((x) => x.id === "gamepad");
    assert.equal(now[0].id, "basics");
    assert.equal(now.length, before.length + 1);
    assert.ok(g.rows.every((r) => r.keys.length && !r.gesture));
    assert.ok(!bindingsFor("touch", {}).some((x) => x.id === "gamepad"));
    const sheet = legacyBindings("desktop", {});
    assert.equal(sheet.length, old.length);
    sheet.forEach(([, lines], i) => assert.ok(lines.length <= old[i][1].length));
  } finally {
    setConnected(false);
  }
  assert.deepEqual(bindingsFor("desktop", {}), before);
});

test("the guide speaks of pad buttons", async () => {
  const { copyFor } = await ctl("guide-copy.js");
  const { padCopy } = await ctl("gamepad/words.js");
  const inputs = (c) => [c.input, c.alt, c.act && c.act.input, ...(c.rows || []).map((r) => r.input), ...(c.pair || []).map((p) => p.input)].filter(Boolean);
  const steps = [
    ...["call", "look", "throw", "lob", "move", "snap"].map((id) => ({ id, mode: "card" })),
    { id: "snap", mode: "card", special: "option" },
    { id: "snap", mode: "card", special: "rpo" },
    { id: "grade", mode: "card", grade: { headline: "Good", line: "Fine", value: 1 } },
    ...["throw", "quick", "either", "move", "choose", "keep"].map((cue) => ({ id: cue, mode: "live", cue })),
  ];
  for (const [device, source] of [["desktop", "keys"], ["desktop", "mouse"], ["touch", "touch"]]) {
    for (const sitHold of [false, true]) {
      const o = { device, source, pad: true, reads: 4, clock: 20, phase: "line", sitHold, labels: { primary: "Snap" } };
      for (const v of steps) {
        const c = copyFor(v, o);
        if (!c) continue;
        const out = padCopy(c, o);
        for (const i of inputs(out)) assert.ok(i.pad && i.pad.length, `${device}/${source} ${v.id}: ${JSON.stringify(i)}`);
        assert.ok(!/click|tap |number/i.test([out.title, ...(out.rows || []).map((r) => r.text)].join(" ")), JSON.stringify(out));
        assert.equal(padCopy(c, { ...o, pad: false }), c);
      }
    }
  }
});

test("the legend keeps clear of the HUD", async () => {
  const { spotFor } = await ctl("gamepad/view.js");
  assert.deepEqual(spotFor(100, 50, 1000, 600, [], 20), { x: 880, y: 530 });
  const dock = { left: 700, top: 540, right: 980, bottom: 580 };
  const at = spotFor(100, 50, 1000, 600, [dock], 20);
  assert.ok(at.y + 50 <= dock.top);
  assert.equal(spotFor(100, 50, 1000, 600, [{ left: 0, top: 0, right: 1000, bottom: 600 }]), null);
});

test("tips name the pad button for the move they teach", async () => {
  const { padCopy } = await ctl("gamepad/words.js");
  const { cardFor, liveFor } = await ctl("guide-pocket/index.js");
  const post = { device: "desktop", source: "keys", pad: true, reads: 4, phase: "post" };
  const live = { ...post, phase: "live" };
  assert.equal(cardFor("tuck", post).rows, undefined);
  assert.equal(cardFor("away", post).rows, undefined);
  assert.deepEqual(padCopy(liveFor("tuck", live), live).input.pad, ["▲"]);
  assert.deepEqual(padCopy(liveFor("away", live), live).input.pad, ["◀"]);
  const one = (k, o, c = {}) => padCopy({ ...c, rows: [{ input: { keys: [k] }, text: "" }] }, { ...post, situation: true, ...o }).rows[0].input.pad[0];
  assert.equal(one("O", {}), "D-pad");
  assert.equal(one("G", { phase: "line" }), "D-pad");
  assert.equal(one("T", {}, { eyebrow: "Tempo" }), "D-pad");
  assert.equal(one("T", {}, { eyebrow: "After a sack" }), "◀");
  assert.equal(one("2", { sitHold: true }), "D-pad");
  assert.equal(one("1–4", { phase: "line" }), "A");
});

test("buttons that closed the scramble choice rest a moment, and LT held from before the snap makes no lob", async () => {
  const { createCarry, FEEL } = await ctl("gamepad/pad.js");
  const c = createCarry();
  c.change("", "line", false, false, 0);
  assert.equal(c.lob(false), false);
  assert.equal(c.lob(true), false);
  c.change("line", "idle", true, true, 100);
  c.change("idle", "pass", true, true, 200);
  assert.equal(c.lob(true), false, "held through the snap");
  assert.equal(c.lob(false), false);
  assert.equal(c.lob(true), true, "pressed again in play");
  assert.equal(c.rests("B", 210), false);

  c.change("pass", "choose", true, true, 1000);
  assert.equal(c.lob(true), true, "a hold in play lasts through the choice");
  c.pick("left");
  c.change("choose", "pass", true, true, 1200);
  assert.equal(c.rests("left", 1370), true);
  assert.equal(c.rests("B", 1370), true);
  assert.equal(c.rests("A", 1370), false);
  assert.equal(c.rests("left", 1200 + FEEL.after), false);

  // Timed out: only B rests.
  c.change("pass", "choose", true, true, 2000);
  c.change("choose", "pass", true, true, 3000);
  assert.equal(c.rests("B", 3050), true);
  assert.equal(c.rests("left", 3050), false);
});

test("a second A rests when the tool it pressed gave way to another", async () => {
  const { createEcho, holdStep, FEEL } = await ctl("gamepad/pad.js");
  const e = createEcho();
  assert.equal(e.rests(0), false);

  // Timeout goes away and the field goal takes its place.
  e.press("timeout", true, 1000);
  e.moved("timeout", 1010);
  assert.equal(e.rests(1050), false, "the same button stays free");
  e.moved("fg", 1060);
  assert.equal(e.rests(1150), true);
  assert.equal(e.rests(1000 + FEEL.swap), false);

  // Nothing left to focus: A would now snap or go on.
  e.press("timeout", true, 2000);
  e.moved("", 2000);
  assert.equal(e.rests(2100), true);
  e.clear();
  assert.equal(e.rests(2100), false, "moving the focus frees A");

  // Other buttons, and a tool that goes away long after.
  e.press("card", false, 3000);
  e.moved("go", 3000);
  assert.equal(e.rests(3050), false);
  e.press("tempo", true, 4000);
  e.moved("fg", 4000 + FEEL.swap);
  assert.equal(e.rests(4000 + FEEL.swap), false);

  // The extra point leads to the kickoff.
  const over = { kind: "td" };
  assert.equal(holdStep({ pendingTry: true, series: { over } }), "try");
  assert.equal(holdStep({ series: { over } }), "over");
  assert.equal(holdStep({ recap: {}, series: { over } }), "recap");
  assert.equal(holdStep(null), "");
  e.next(5000);
  assert.equal(e.rests(5100), true);
  e.change("hold", 5100);
  assert.equal(e.rests(5100), false);

  // Out of a menu into an open panel.
  e.change("menu", 6000);
  assert.equal(e.rests(6100), true);
  assert.equal(e.rests(6000 + FEEL.guard), false);
});
