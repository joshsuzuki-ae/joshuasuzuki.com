"use strict";

// First Person's controls: settings, look, target picking, early presses and keys.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
const ctl = (file) => load(`fp/js/controls/${file}`);

const memory = (init = {}) => {
  const data = { ...init };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = String(v)) };
};

async function engine() {
  const [{ createSnap, command, step, readyToSnap }, { KNOBS }, { CONCEPTS }] = await Promise.all([load("js/sim/engine.js"), load("js/sim/knobs.js"), load("js/sim/offense.js")]);
  const line = (concept, formation = "gunDoubles", seed = 2) => {
    const s = createSnap({ seed, knobs: KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation, concept, kill: "smash", coverage: "cover3", auto: true, protectionCalls: true, scramble: true });
    command(s, { type: "set" });
    return s;
  };
  const live = (concept, formation, seed) => {
    const s = line(concept, formation, seed);
    for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
      if (readyToSnap(s)) command(s, { type: "hut" });
      step(s);
    }
    return s;
  };
  const to = (s, t) => {
    while (s.phase === "live" && s.t < t) step(s);
    return s;
  };
  return { line, live, to, command, step, CONCEPTS };
}

async function rig(over = {}) {
  const [{ createInput }, { createControlSettings }, v] = await Promise.all([ctl("input.js"), ctl("settings.js"), load("fp/js/view.js")]);
  const app = { look: { yaw: 0, pitch: 0 }, lookSource: "mouse", mouseLook: v.createMouseLook(), held: {}, visibleTargets: [], aimId: null, ease: null, touch: false, state: null, ...over };
  const view = { mode: "helmet" };
  const settings = createControlSettings();
  const clock = { t: 1000 };
  const input = createInput({ app, view, values: settings.values, now: () => clock.t, manual: () => true });
  return { app, view, settings, clock, input, v };
}

test("control settings validate, persist and reset", async () => {
  const { createControlSettings, cleanValue, OPTIONS, CONTROLS_STORE } = await ctl("settings.js");
  const store = memory();
  const a = createControlSettings(store);
  const seen = [];
  a.onChange((c) => seen.push(c.id));
  assert.equal(a.set("sensitivity", 9), 2);
  assert.equal(a.set("sensitivity", "1.26"), 1.3);
  assert.equal(a.set("invertY", "on"), true);
  assert.equal(a.set("lobHold", "never"), "standard");
  assert.equal(cleanValue("sensitivity", "abc"), undefined);
  assert.deepEqual(seen, ["sensitivity", "sensitivity", "invertY"]);
  const b = createControlSettings(store);
  assert.equal(b.get("sensitivity"), 1.3);
  assert.equal(b.get("invertY"), true);
  b.reset();
  assert.equal(store.data[CONTROLS_STORE], "{}");
  for (const o of OPTIONS) assert.equal(b.get(o.id), o.default);
  assert.equal(createControlSettings(memory({ [CONTROLS_STORE]: "{oops" })).get("sensitivity"), 1);
  const broken = { getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); } };
  assert.equal(createControlSettings(broken).set("invertY", true), true);
});

test("every option renders on the older settings sheet and each choice sticks", async () => {
  const { createControlSettings } = await ctl("settings.js");
  const a = createControlSettings();
  a.set("sensitivity", 1.1);
  for (const device of ["desktop", "touch"]) {
    const rows = a.legacy(device);
    assert.equal(rows.length, a.list(device).length);
    for (const r of rows) {
      assert.ok(r.options.some(([v]) => v === r.value), r.label);
      for (const [v] of r.options) {
        r.set(v);
        assert.equal(a.legacy(device).find((x) => x.label === r.label).value, v, r.label);
      }
    }
  }
  assert.ok(!a.list("touch").some((o) => o.device === "desktop"));
  a.reset();
  assert.equal(a.get("rightClickAway"), false);
  assert.equal(a.set("rightClickAway", "on"), true);
});

test("the public API announces changes and steps aside for menus", async () => {
  const { createControlsApi } = await ctl("api.js");
  const told = [];
  const api = createControlsApi({ storage: memory(), tell: (name, detail) => told.push([name, detail]) });
  api.set("invertY", true);
  assert.deepEqual(told[0], ["fp-controls-change", { id: "invertY", value: true }]);
  assert.ok(api.legacySettings().length > 0);
  api.ownSettings = true;
  assert.deepEqual(api.legacySettings(), []);
  assert.equal(api.guide.replay(), false);
  api.attachGuide({ status: "active", step: "snap", replay: () => true, skip() {} });
  api.guideChanged();
  assert.deepEqual(told.at(-1), ["fp-guide-change", { status: "active", step: "snap" }]);
  assert.equal(api.bindings()[0].id, "basics");
});

test("bindings cover both devices and follow the settings", async () => {
  const { bindingsFor, legacyBindings } = await ctl("bindings.js");
  for (const device of ["desktop", "touch"]) {
    const rows = bindingsFor(device, {}).flatMap((g) => g.rows);
    assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
    for (const r of rows) assert.ok(r.action && (r.keys.length || r.gesture), r.id);
  }
  const find = (v, id) => bindingsFor("desktop", v).flatMap((g) => g.rows).find((r) => r.id === id);
  assert.equal(find({}, "away").gesture, "", "right-click throws away only when asked for");
  assert.equal(find({ rightClickAway: true }, "away").gesture, "Right-click");
  const said = (v) => legacyBindings("desktop", v).flatMap(([, rows]) => rows.map(([k, t]) => `${k.join(" ")} ${t}`)).join("\n");
  assert.match(said({}), /^T Throw away$/m);
  assert.match(said({ rightClickAway: true }), /Right-click T/);
  assert.match(said({}), /click grass/);
  assert.ok(!/click grass/.test(said({ clickAway: "near" })));
  const thumbs = legacyBindings("touch", { touchStick: false }).map(([g]) => g);
  assert.equal(new Set(thumbs.filter((g) => /Scramble/.test(g))).size, thumbs.filter((g) => /Scramble/.test(g)).length);
  assert.equal(find({ clickAway: "near" }, "throwLit").gesture, "");
  const sheet = legacyBindings("desktop", {});
  assert.equal(sheet.length, 3);
  const keys = sheet.flatMap(([, rows]) => rows.flatMap(([k]) => k));
  for (const k of ["Space", "W", "A", "S", "D", "C", "M", "Q", "E", "K", "P", "H", "R", "V", "L", "Esc", "?", "G", "T", "B", "O", "X", "N", "U", "Tab", "Enter", "Hold"]) assert.ok(keys.includes(k), k);
  assert.ok(legacyBindings("touch", {}).every((r) => r.length === 2 && r.every((x) => typeof x === "string" && x)));
});

test("default mouse look matches the plain mapping; settings scale and invert it", async () => {
  const [L, v] = await Promise.all([ctl("look.js"), load("fp/js/view.js")]);
  const a = v.createMouseLook();
  const b = v.createMouseLook();
  const la = { yaw: 0, pitch: 0 };
  const lb = { yaw: 0, pitch: 0 };
  for (const [nx, ny, dx, dy] of [[0.1, 0, 10, 0], [0.5, 0.5, 80, 30], [-0.3, -0.6, -80, -90], [0.99, 0.1, 100, 20], [0.2, 0.9, -50, 60], [0.2, 0.8, -5, 10]]) {
    assert.equal(L.steerMouse(a, la, nx, ny, dx, dy), v.moveMouseLook(b, lb, nx, ny, dx, dy));
    assert.deepEqual(la, lb);
  }
  const m = v.createMouseLook();
  assert.ok(Math.abs(L.gainedYaw(m, 0.2, 2) - 2 * v.mouseYaw(m, 0.2)) < 1e-9);
  assert.equal(L.gainedYaw(m, 1, 2), -v.LOOK_LIMIT);
  assert.equal(L.gainedPitch(0.8, 1, true), -v.mousePitch(0.8));
  const look = { yaw: 0, pitch: 0 };
  L.steerMouse(m, look, 0.2, 0, 20, 0, { gain: 1.5 });
  assert.ok(Math.abs(look.yaw - 1.5 * v.mouseYaw(v.createMouseLook(), 0.2)) < 1e-9);
});

test("picking the head back up never jumps it", async () => {
  const { app, input, v } = await rig();
  app.look.yaw = 0.8;
  app.look.pitch = 0.1;
  input.point(900, 300, true, "o_X");
  input.restOn(0.4);
  input.point(905, 500, true);
  assert.ok(input.steer(0.408, 0.6, 5, 0));
  assert.ok(Math.abs(app.look.yaw - 0.8) < 0.03);
  assert.ok(Math.abs(app.look.pitch - 0.1) < 0.01);
  // And the nod it carried is given back over a longer move.
  for (let i = 0; i < 200; i++) input.steer(i % 2 ? 0.4 : 0.42, 0.1, 12, 0);
  assert.equal(app.look.pitch, v.mousePitch(0.1));
});

test("in live play only the way to the corner buttons holds the head", async () => {
  const L = await ctl("look.js");
  const v = await load("fp/js/view.js");
  const dock = { left: 1000, right: 1256, top: 664, bottom: 696, width: 256, height: 32 };
  assert.ok(L.towardDock(dock, 1100, 600, 0, 10));
  assert.ok(L.towardDock(dock, 1100, 650, 10, 0));
  assert.ok(!L.towardDock(dock, 1100, 600, 10, 0));
  assert.ok(!L.towardDock(dock, 400, 680, 0, 10));
  const m = v.createMouseLook();
  const look = { yaw: 0, pitch: 0 };
  assert.ok(L.steerMouse(m, look, -0.4, 0.9, 10, 0, { live: true, dock, x: 380, y: 684 }));
  assert.ok(!L.steerMouse(m, look, 0.7, 0.8, 0, 10, { live: true, dock, x: 1090, y: 650 }));
  assert.ok(!L.steerMouse(v.createMouseLook(), look, -0.4, 0.9, 10, 0));
});

test("a pointer out of room at the edge keeps turning to the limit", async () => {
  const [L, v] = await Promise.all([ctl("look.js"), load("fp/js/view.js")]);
  const m = v.anchorMouseLook(v.createMouseLook(), 0.7, 0.5);
  const look = { yaw: 0.5, pitch: 0 };
  L.steerMouse(m, look, 0.99, 0, 50, 0);
  assert.ok(look.yaw > -v.LOOK_LIMIT + 0.1);
  for (let i = 0; i < 300; i++) L.edgeTurn(m, look, 1 / 60);
  assert.ok(look.yaw < -v.LOOK_LIMIT + 0.08);
  assert.ok(!L.edgeTurn(m, look, 1 / 60));
  const plain = v.createMouseLook();
  L.steerMouse(plain, look, 0.95, 0, 50, 0);
  assert.ok(!L.edgeTurn(plain, look, 1 / 60), "the plain mapping needs no help");
});

test("arrow keys nudge on a tap and reach full speed; thumbs follow settings", async () => {
  const [L, v] = await Promise.all([ctl("look.js"), load("fp/js/view.js")]);
  const look = { yaw: 0, pitch: 0 };
  const ramp = { t: 0, way: 0 };
  L.steerKeys(look, { left: true }, ramp, 0.02);
  assert.ok(look.yaw > 0 && look.yaw < 0.6 * 1.9 * 0.02);
  for (let i = 0; i < 15; i++) L.steerKeys(look, { left: true }, ramp, 0.02);
  const was = look.yaw;
  L.steerKeys(look, { left: true }, ramp, 0.02);
  assert.ok(Math.abs(look.yaw - was - 1.9 * 0.02) < 1e-9);
  const a = v.turnHead({ yaw: 0, pitch: 0 }, 30, 20);
  assert.deepEqual(L.steerThumb({ yaw: 0, pitch: 0 }, 30, 20), a);
  assert.deepEqual(L.steerThumb({ yaw: 0, pitch: 0 }, 30, 20, { grab: true }), { yaw: -a.yaw, pitch: -a.pitch });
  assert.equal(L.steerThumb({ yaw: 0, pitch: 0 }, 30, 20, { invert: true }).pitch, -a.pitch);
});

test("a twitch leaves the opening turn alone", async () => {
  const { app, input } = await rig();
  app.ease = { to: 0.5 };
  input.point(600, 300, true);
  assert.ok(!input.steer(0, 0, 2, 0));
  assert.ok(app.ease);
  assert.ok(input.steer(0.02, 0, 10, 0));
  assert.equal(app.ease, null);
});

test("target picking is steady and prefers the jersey under the pointer", async () => {
  const A = await ctl("aim.js");
  const marks = [{ id: "a", x: 100, y: 100 }, { id: "b", x: 160, y: 100 }];
  assert.equal(A.pickTarget(marks, 133, 100).id, "b");
  assert.equal(A.pickTarget(marks, 133, 100, 68, "a").id, "a");
  assert.equal(A.pickTarget(marks, 100, 175), null);
  assert.equal(A.pickTarget(marks, 100, 175, 68, "a").id, "a");
  const deep = [{ id: "near", x: 300, y: 200, body: { x: 300, top: 220, bottom: 340, halfW: 30 } }, { id: "far", x: 345, y: 260 }];
  assert.equal(A.pickTarget(deep, 302, 260).id, "near");
  assert.equal(A.pickTarget(deep, 340, 260).id, "far");
  const rect = { left: 480, right: 520, top: 180, bottom: 220, width: 40, height: 40 };
  const drag = { downX: 200, downY: 400, x: 230, y: 400, rect };
  assert.ok(A.draggedOff(drag));
  assert.ok(!A.draggedOff({ ...drag, onChip: false }));
  assert.ok(A.draggedOff({ ...drag, x: 260, onChip: false }));
  assert.ok(A.draggedOff({ ...drag, onChip: false, open: true }), "a drag on open grass is no throw");
});

test("presses meant for the moment before are dropped", async () => {
  const { input, clock } = await rig();
  const at = (x, y) => ({ clientX: x, clientY: y });
  assert.ok(!input.stray(at(100, 100)) && !input.strayKey());
  input.moved(at(100, 100));
  clock.t += 150;
  assert.ok(input.stray(at(104, 100)));
  assert.ok(!input.stray(at(300, 100)));
  clock.t += 300;
  assert.ok(!input.stray(at(100, 100)));
  input.moved(null);
  const option = { drop: { option: true } };
  assert.ok(input.strayKey() && input.strayKey(null, option));
  clock.t += 120;
  assert.ok(input.strayKey() && !input.strayKey(null, option), "Space keeps the ball on an option");
  clock.t += 130;
  assert.ok(!input.strayKey());
  input.focused();
  assert.ok(!input.stray(at(0, 0)), "a first focus is no return");
  input.blurred();
  input.focused();
  assert.ok(input.stray(at(0, 0)));
  clock.t += 300;
  assert.ok(!input.stray(at(0, 0)));
});

test("one lit receiver serves click and Space", async () => {
  const { live, to } = await engine();
  const s = to(live("verts"), 1);
  const { app, input, settings, view, v } = await rig({ state: s });
  const men = s.offense.filter((p) => v.eligible(s, p));
  app.visibleTargets = men.map((p, i) => ({ id: p.id, x: 200 + i * 200, y: 300 }));
  const [one, two] = men;
  input.point(400, 310, true);
  assert.equal(input.choose(s, { aimed: one.id }), two.id);
  assert.equal(input.choose(s, { held: one.id }), one.id);
  input.point(640, 600, true);
  assert.equal(input.choose(s, { aimed: one.id }), one.id);
  // Off to one side of a man, past the engine's own cone.
  const bearing = v.angleDiff(Math.PI / 2, Math.atan2(one.y - s.qb.y, one.x - s.qb.x));
  app.look.yaw = bearing + 0.3;
  app.visibleTargets = [{ id: one.id, x: 200, y: 300 }];
  app.aimId = input.choose(s);
  assert.equal(app.aimId, null, "with a mouse only the engine's own cone lights a man");
  assert.equal(input.away(640, 600), null);
  app.aimId = input.choose(s, { aimed: one.id });
  assert.equal(input.away(640, 600).id, one.id);
  app.lookSource = "keys";
  assert.equal(input.choose(s), one.id, "the arrow keys get the wider pick");
  app.lookSource = "mouse";
  input.setDock({ left: 1000, right: 1200, top: 660, bottom: 700, width: 200, height: 40 }, { left: 0, top: 0 });
  assert.equal(input.away(990, 680), null);
  settings.set("clickAway", "near");
  assert.equal(input.away(640, 600), null);
  settings.reset();
  view.mode = "sky";
  assert.equal(input.choose(s), null);
  view.mode = "helmet";
  app.touch = true;
  assert.equal(input.choose(s), null);
});

test("Tab walks every receiver and brings him into view", async () => {
  const { live, to } = await engine();
  const A = await ctl("aim.js");
  const s = to(live("verts"), 0.8);
  const { app, input, v } = await rig({ state: s, lookSource: "keys" });
  const n = s.offense.filter((p) => v.eligible(s, p)).length;
  const first = input.cycle(s, 1, 16 / 9);
  assert.equal(first.id, s.reads.find((r) => v.eligible(s, s.byId[r.id])).id);
  const seen = new Set([first.id]);
  for (let i = 1; i < n; i++) seen.add(input.cycle(s, 1, 16 / 9).id);
  assert.equal(seen.size, n);
  assert.equal(input.cycle(s, 1, 16 / 9).id, first.id);
  const back = input.cycle(s, -1, 16 / 9);
  assert.equal(input.choose(s, { aimed: first.id }), back.id);
  app.held.left = true;
  input.keys(0.02);
  assert.equal(input.st.cycled, null);
  for (const p of s.offense.filter((q) => v.eligible(s, q))) {
    const half = v.halfAcross(16 / 9);
    const yaw = A.yawToShow(s, p, 0, half, v.LOOK_LIMIT) ?? 0;
    const off = v.angleDiff(Math.PI / 2, Math.atan2(p.y - s.qb.y, p.x - s.qb.x));
    assert.ok(Math.abs(off - yaw) < half, p.id);
  }
});

test("after Tab a click goes to the lit man until the pointer moves off", async () => {
  const { live, to } = await engine();
  const A = await ctl("aim.js");
  const s = to(live("verts"), 1);
  const { app, input, v } = await rig({ state: s });
  app.visibleTargets = s.offense.filter((p) => v.eligible(s, p)).map((p, i) => ({ id: p.id, x: 200 + i * 200, y: 300 }));
  const near = app.visibleTargets[0];
  input.point(200, 340, true);
  app.aimId = input.choose(s);
  assert.equal(app.aimId, near.id);
  const p = input.cycle(s, 1, 16 / 9);
  assert.notEqual(p.id, near.id);
  input.point(210, 345, true);
  assert.equal(input.under(210, 345).id, p.id);
  assert.equal(input.onTag(near.id, 210, 345).id, p.id);
  assert.equal(input.under(210, 345).id, input.choose(s));
  const all = app.visibleTargets;
  app.visibleTargets = [near];
  assert.equal(input.under(210, 345).id, p.id, "even before he is in view");
  app.visibleTargets = all;
  input.point(200, 290, true);
  assert.equal(input.under(200, 290).id, near.id);
  assert.equal(input.choose(s), near.id);
  assert.equal(input.onTag(near.id, 200, 290), null);
  assert.equal(input.onTag(p.id, 200, 290).id, near.id, "overlapping tags agree with the light");

  // The pick follows the tags as placed this frame.
  input.point(600, 600, true);
  assert.equal(input.choose(s), null);
  all[1].x = 600;
  all[1].y = 600;
  assert.equal(input.rechoose(s), all[1].id);
  assert.equal(input.rechoose(s), undefined);
  const box = () => {
    const on = new Set();
    return { on, classList: { toggle: (c, v) => (v ? on.add(c) : on.delete(c)) } };
  };
  for (const t of all) t.el = box();
  const marks = box();
  app.aimId = null;
  input.choose(s);
  input.placed(s, marks);
  assert.equal(app.aimId, all[1].id);
  assert.deepEqual(all.filter((t) => t.el.on.has("on")).map((t) => t.id), [all[1].id]);
  input.cycle(s, 1, 16 / 9);
  input.placed(s, marks);
  assert.ok(marks.on.has("fp-cycled"));

  // Two men crossing mid-round.
  const order = A.cycleOrder(s);
  const [a, b] = order.map((id) => s.byId[id]);
  [a.x, b.x] = [b.x, a.x];
  assert.equal(A.cycleTarget(s, order[0], 1, order).id, order[1]);
});

test("a press kept from too early is taken by the engine on every kind of drop", async () => {
  const { live, to, command, step, CONCEPTS } = await engine();
  const M = await ctl("moves.js");
  const { pocketMoves } = await load("fp/js/pocket.js");
  const kinds = new Set();
  let kept = 0;
  for (const concept of Object.keys(CONCEPTS)) {
    for (const formation of ["gunDoubles", "ucDoubles"]) {
      const probe = live(concept, formation);
      if (probe.phase !== "live" || kinds.has(probe.drop.name)) continue;
      kinds.add(probe.drop.name);
      for (const kind of ["scramble", "run", "keep", "away"]) {
        for (const at of [0.05, 0.7]) {
          const s = to(live(concept, formation), at);
          if (s.phase !== "live") continue;
          const e = M.keepEarly(kind, s);
          if (!e) {
            if (kind === "away" && !s.noPass && !s.qbRunner) assert.ok(command(s, { type: "throwAway" }), `${concept}: throwaway at ${at} is lost`);
            continue;
          }
          kept++;
          let took = false;
          for (let i = 0; i < 400; i++) {
            step(s);
            const what = M.earlyNow(e, s);
            if (what === "wait") continue;
            if (what === "drop") break;
            const can = pocketMoves(s);
            took = kind === "scramble" ? can.climb || can.escape || can.run : command(s, { type: kind === "away" ? "throwAway" : kind });
            if (took || kind !== "away") break;
          }
          assert.ok(took, `${concept} (${formation}): ${kind} kept at ${at} was never taken`);
        }
      }
    }
  }
  assert.ok(kinds.size >= 10 && kept > 20, `${kinds.size} drops, ${kept} kept`);
});

test("refusals speak only when the engine or the page refuses", async () => {
  const { line, live, to, command, CONCEPTS } = await engine();
  const M = await ctl("moves.js");
  for (const concept of Object.keys(CONCEPTS)) {
    for (const formation of ["gunEmpty", "iPro"]) {
      const s = line(concept, formation);
      for (const [kind, value] of [["slideLeft", -1], ["slideRight", 1]]) {
        const said = M.lineRefusal(kind, s);
        assert.equal(!!said, s.slide === value);
      }
      assert.equal(!!M.lineRefusal("maxProtect", s), !command(s, { type: "maxProtect" }), `${concept} max protect`);
      assert.equal(M.lineRefusal("kill", s), "");
      assert.ok(command(s, { type: "kill" }));
      assert.ok(M.lineRefusal("kill", s) && !command(s, { type: "kill" }));
      assert.equal(M.lineRefusal("audible", s), "");
      if (command(s, { type: "audible", concept: s.audibles[0] })) assert.ok(M.lineRefusal("audible", s));
    }
    for (const at of [0.1, 1.2]) {
      const s = to(live(concept), at);
      if (s.phase !== "live") continue;
      const said = M.throwRefusal("give", s);
      const took = command(s, { type: "give" });
      if (took) assert.equal(said, "", `${concept} give at ${at}`);
      else if (!s.drop.run) assert.ok(said, `${concept} give at ${at} says nothing`);
    }
  }
});

test("movement keys in the choice and turned to the view", async () => {
  const M = await ctl("moves.js");
  const can = { climb: true, escape: true, run: true };
  assert.equal(M.choiceMove("up", can), "climb");
  assert.equal(M.choiceMove("left", can), "left");
  assert.equal(M.choiceMove("down", can), null);
  assert.equal(M.choiceMove("up", { ...can, climb: false }), null);
  const fwd = { x: 0, y: 1 };
  assert.equal(M.turnMove(fwd, 0), fwd);
  const t = M.turnMove(fwd, 0.5);
  assert.ok(t.x < 0 && t.y > 0 && Math.abs(Math.hypot(t.x, t.y) - 1) < 1e-9);
  const { app, input, settings } = await rig();
  app.look.yaw = 0.5;
  assert.equal(input.move(fwd, {}), fwd);
  settings.set("moveRelative", "view");
  assert.deepEqual(input.move(fwd, {}), t);
  assert.equal(input.move(fwd, { qbRunner: true }), fwd);

  const { input: k, clock } = await rig();
  const held = {};
  k.pickedWith("up");
  k.pairWith(held, "left");
  assert.deepEqual(held, { up: true }, "W and A together are a diagonal");
  const lone = {};
  k.pickedWith("up");
  k.lifted("up");
  k.pairWith(lone, "left");
  k.pickedWith("up");
  clock.t += 600;
  k.pairWith(lone, "left");
  assert.deepEqual(lone, {});

  const P = await load("fp/js/pocket.js");
  const p = P.createPocket();
  P.openChoice(p, 1);
  P.tickPocket(p, 0.1);
  P.backOut(p);
  P.openChoice(p, 1.2);
  assert.ok(p.slow, "a double tap doesn't spend the slow motion");
  P.backOut(p);
  P.openChoice(p, 1.4);
  assert.ok(!p.slow, "once a snap");
});

test("a kept press survives one that can't be kept, and yields to a charging throw", async () => {
  const { live, to } = await engine();
  const { input } = await rig();
  const s = to(live("verts"), 0.1);
  assert.ok(input.later("away", s));
  assert.ok(!input.later("keep", s));
  assert.equal(input.st.early.kind, "away");
  assert.equal(input.due(s, true), null);
  assert.equal(input.st.early, null);
  assert.equal((await ctl("moves.js")).throwRefusal("give", { ...s, drop: { ...s.drop, option: true, mesh: 0.5 }, optionKeep: true, t: 1 }), "You kept the ball.");
});

test("keys read the same on every layout", async () => {
  const K = await ctl("keys.js");
  assert.equal(K.keyCode({ code: "Numpad3" }), "Digit3");
  assert.equal(K.keyCode({ code: "NumpadEnter" }), "Enter");
  assert.equal(K.keyCode({ code: "", key: "w" }), "KeyW");
  assert.equal(K.keyCode({ code: "Unidentified", key: " " }), "Space");
  assert.equal(K.keyCode({ code: "", key: "4" }), "Digit4");
  assert.equal(K.keyCode({ code: "KeyQ", key: "a" }), "KeyQ");
  assert.equal(K.throwCode("KeyY", "z"), "KeyZ");
  assert.equal(K.throwCode("KeyZ", "Y"), "KeyY");
  assert.equal(K.throwCode("KeyX", "x"), "KeyX");
  assert.ok(!K.ownsEnter({}));
  assert.ok(K.ownsEnter({ closest: () => ({}) }));
});

test("the engine's eyes stay with the head, whatever is lit", () => {
  const src = fs.readFileSync(path.join(ROOT, "qb/fp/js/main.js"), "utf8");
  assert.match(src, /if \(aimed\) command\(s, \{ type: "look", id: aimed\.id \}\);/);
  assert.match(src, /if \(chip\) return command\(s, \{ type: "look", id: chip\.id \}\);/);
  assert.ok(!/type: "look", id: app\.aimId/.test(src));
});

test("the thumbstick gives steady directions and shows only when his feet can move", async () => {
  const S = await ctl("stick.js");
  const { canManualMove } = await load("fp/js/pocket.js");
  assert.deepEqual([S.stickVector(3, 4).x, S.stickVector(3, 4).y], [0, 0]);
  const up = S.stickVector(0, -200);
  assert.deepEqual([up.x, up.y, up.ky], [0, 1, -S.STICK.travel]);
  assert.equal(S.stickVector(-30, 0).x, -1);
  assert.deepEqual([S.stickVector(30, -29).x, S.stickVector(30, -29).y], [S.stickVector(25, -26).x, S.stickVector(25, -26).y]);
  const { line, live, step, CONCEPTS } = await engine();
  assert.equal(S.stickState(line("verts")), "off");
  for (const concept of Object.keys(CONCEPTS)) {
    const s = live(concept);
    for (let i = 0; i < 200 && s.phase === "live"; i++) {
      const st = S.stickState(s);
      assert.equal(st === "on", canManualMove(s), `${concept} at ${s.t}`);
      if (s.drop.run) assert.equal(st, "off");
      step(s);
    }
    if (s.phase !== "live") assert.equal(S.stickState(s), "off");
  }
});

test("tags keep off the thumbstick, and a tap on a jersey finds its man", async () => {
  const S = await ctl("stick.js");
  const A = await ctl("aim.js");
  const box = { left: 12, right: 116, top: 640, bottom: 744 };
  const marks = [{ x: 44, y: 700 }, { x: 44, y: 650 }, { x: 300, y: 700 }, { x: 44, y: 300 }];
  S.clearOfStick(marks, box, 30, 54);
  assert.ok(marks[0].y - 30 <= box.top - 30 && marks[1].y <= marks[0].y - 54);
  assert.deepEqual([marks[2].y, marks[3].y], [700, 300]);
  const men = [{ id: "a", body: { x: 200, top: 300, bottom: 500, halfW: 40 } }, { id: "b", body: null }];
  assert.equal(A.tappedBody(men, 210, 400).id, "a");
  assert.equal(A.tappedBody(men, 245, 400), null);
  assert.equal(A.tappedBody(men, 200, 470), null);
  assert.equal(A.tappedBody(men, 200, 520), null);
});

test("the thumbstick holds its line, follows a long push, and jersey taps stop short of the buttons", async () => {
  const S = await ctl("stick.js");
  const A = await ctl("aim.js");
  const step = (Math.PI * 2) / S.STICK.ways;
  const at = (w, was) => S.stickVector(Math.cos(w * step) * 30, -Math.sin(w * step) * 30, was);
  assert.equal(at(0.6, 0).way, 0);
  assert.equal(at(0.8, 0).way, 1);
  assert.equal(at(7.6, -8).way, -8);
  const mid = { x: 100, y: 100 };
  assert.equal(S.leashed(mid, 120, 100), mid);
  assert.deepEqual(S.leashed(mid, 300, 100), { x: 300 - S.STICK.leash, y: 100 });
  const body = { x: 200, top: 300, bottom: 500, halfW: 40 };
  assert.equal(A.tappedBody([{ id: "a", body }], 200, 400, 380), null);
});

test("controls settings and bindings fit the menus' registry", async () => {
  const M = await load("fp/js/menus/settings.js");
  const { createControlsApi } = await ctl("api.js");
  const api = createControlsApi({ storage: memory(), tell() {} });
  for (const o of api.options({ device: "all" })) {
    const off = M.registerSetting({ ...o, id: `controls.${o.id}`, group: "Controls", get: () => api.get(o.id), set: (v) => api.set(o.id, v) });
    assert.equal(M.settingValue(`controls.${o.id}`), o.default, o.id);
    off();
  }
  M.registerControls(() => ({ keys: api.bindings({ device: "desktop" }), touch: api.bindings({ device: "touch" }) }));
  assert.equal(M.controlsFor("keys", [])[0].id, "basics");
  assert.ok(M.controlsFor("touch", [])[0].rows.some((r) => /stick/.test(r.gesture)));
  M.registerControls(null);
  const css = fs.readFileSync(path.join(ROOT, "qb/fp/js/controls/input.css"), "utf8");
  const tokens = fs.readFileSync(path.join(ROOT, "qb/fp/menus-tokens.css"), "utf8");
  for (const [, name] of css.matchAll(/var\((--ds-[\w-]+)/g)) assert.ok(tokens.includes(`${name}:`), name);
});
