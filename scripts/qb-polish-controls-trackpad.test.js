"use strict";

// Trackpad feel in First Person: two-finger swipes, the head picked up after
// an automatic turn, and the one hint about throwing away.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
const ctl = (file) => load(`fp/js/controls/${file}`);
const memory = (data = {}) => ({ data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = String(v)) });

// A flick: the fingers speed up, lift, and the system glides on.
function flick({ peak = 30, push = 10, decay = 0.95, hz = 60, way = 1 } = {}) {
  const k = 60 / hz;
  const out = [];
  let t = 0;
  let owed = 0;
  const emit = (v, glide) => {
    owed += v * k;
    const d = Math.floor(owed);
    owed -= d;
    if (d >= 1) out.push({ t, d: way * d, glide });
    t += 1000 / hz;
  };
  const n = Math.round(push / k);
  for (let i = 0; i < n; i++) emit(peak * (0.15 + 0.85 * Math.sin((((i + 1) / n) * Math.PI) / 2)), false);
  for (let v = peak; v >= 0.8; v *= decay ** k) emit(v, true);
  return out;
}
const steady = (n = 15, d = 10) => Array.from({ length: n }, (_, i) => ({ t: i * 16.7, d, glide: false }));
const total = (tr) => tr.reduce((a, e) => a + e.d, 0);

async function swiper() {
  const S = await ctl("trackpad/swipe.js");
  const g = S.createSwipe();
  const clock = { t: 1000 };
  const feed = (tr, opts = {}, each = null) => {
    const t0 = clock.t;
    let turn = 0;
    tr.forEach((e, i) => {
      clock.t = t0 + e.t;
      if (each) each(i, e);
      turn += S.feedSwipe(g, e.d, e.dy || 0, clock.t, { width: 1440, ...opts }).turn;
    });
    return turn;
  };
  return { S, g, clock, feed, rate: S.swipeRate(1440), rest: () => (clock.t += 400) };
}

test("a steady sideways swipe turns in proportion; vertical swipes and twitches don't", async () => {
  const { S, g, feed, rate, rest } = await swiper();
  const tr = steady();
  const turn = feed(tr);
  assert.ok(Math.abs(turn - total(tr) * rate) < rate * S.SWIPE.start, `${turn}`);
  rest();
  assert.ok(Math.abs(feed(steady(15, -10)) + turn) < 1e-9);
  rest();
  assert.ok(Math.abs(feed(tr, { gain: 1.5 }) - turn * 1.5) < 1e-9);
  rest();
  assert.equal(feed(tr.map((e) => ({ ...e, d: 3, dy: 12 }))), 0);
  rest();
  assert.equal(feed(steady(3, 2)), 0);
  assert.equal(S.feedSwipe(g, 0, 0, 99999).turn, 0);
  // A long push at one speed is never mistaken for a glide.
  rest();
  feed([8, 14, 20, 26, 27, ...Array(25).fill(25)].map((d, i) => ({ t: i * 16, d })));
  assert.equal(g.coast, false);
});

test("the glide after a flick is shortened at any event rate", async () => {
  const { S, g, feed, rate, rest } = await swiper();
  for (const hz of [30, 60, 120]) {
    for (const decay of [0.92, 0.95, 0.97]) {
      for (const peak of [16, 30, 60]) {
        rest();
        const tr = flick({ hz, decay, peak });
        const turn = feed(tr);
        const push = total(tr.filter((e) => !e.glide)) * rate;
        const raw = total(tr) * rate;
        const what = `${hz} Hz, decay ${decay}, peak ${peak}: ${turn.toFixed(2)} of ${raw.toFixed(2)}`;
        assert.ok(g.coast, what);
        assert.ok(turn > push * 0.6 && turn < raw * 0.75, what);
        assert.ok(g.carried <= S.SWIPE.carry + 1e-9, what);
      }
    }
  }
});

test("a swipe that eases off and then holds its pace stays the fingers'", async () => {
  const { g, feed, rate, rest } = await swiper();
  const lead = [6, 10, 14, 18, 20, 20, 18, 17, 15, 14, 13, 12].map((d, i) => ({ t: i * 16.7, d }));
  feed(lead);
  assert.ok(g.coast);
  const held = steady(30, 12).map((e) => ({ ...e, t: e.t + 200 }));
  const turn = feed(held);
  assert.equal(g.coast, false);
  assert.ok(turn > total(held) * rate * 0.7, `${turn}`);
  // Uneven hands at one pace lose little.
  let seed = 3;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 20; k++) {
    rest();
    const tr = steady(45).map((e, i) => ({ ...e, d: Math.round(14 * Math.min(1, (i + 1) / 6) * (0.88 + 0.24 * rnd())) }));
    assert.ok(feed(tr) > total(tr) * rate * 0.75);
  }
});

test("a sweep that eases into a slow crawl keeps turning", async () => {
  const { g, feed, rate, rest } = await swiper();
  for (const hz of [60, 120]) {
    for (const [hi, lo] of [[14, 4], [12, 2], [20, 6], [10, 3]]) {
      rest();
      const k = 60 / hz;
      const tr = [];
      let owed = 0;
      for (let t = 0; t < 1100; t += 1000 / hz) {
        const v = t < 100 ? (hi * (t + 10)) / 110 : t < 300 ? hi : t < 500 ? lo + (hi - lo) * (0.5 + 0.5 * Math.cos((Math.PI * (t - 300)) / 200)) : lo;
        owed += v * k;
        const d = Math.floor(owed);
        owed -= d;
        if (d) tr.push({ t, d });
      }
      feed(tr.filter((e) => e.t < 800));
      const tail = tr.filter((e) => e.t >= 800).map((e) => ({ ...e, t: e.t - 800 + 1000 / hz }));
      assert.equal(g.coast, false, `${hz} Hz ${hi} -> ${lo}`);
      assert.ok(feed(tail) > total(tail) * rate * 0.95, `${hz} Hz ${hi} -> ${lo}`);
    }
  }
});

test("a braked glide stays still, and a fresh push counts again", async () => {
  const { S, g, clock, feed, rest } = await swiper();
  const tr = flick();
  const cut = tr.findIndex((e) => e.glide) + 10;
  feed(tr.slice(0, cut));
  assert.ok(g.coast);
  S.brakeSwipe(g);
  const tail = tr.slice(cut).map((e) => ({ ...e, t: e.t - tr[cut - 1].t }));
  // Two events run together are no fresh push.
  tail[3] = { ...tail[3], d: tail[3].d * 2 };
  assert.equal(feed(tail.slice(0, 12)), 0);
  clock.t += 16;
  assert.ok(feed(flick()) > 0.4, "the same way again");
  S.brakeSwipe(g);
  clock.t += 16;
  assert.ok(feed(steady(10, -10)) < -0.1, "the other way");
  rest();
  feed(steady(5), { momentum: true });
  assert.ok(g.coast, "where the browser marks the glide itself");
});

test("wheel notches turn a little each and are eased in", async () => {
  const { S, g, clock, rest } = await swiper();
  let r = S.feedSwipe(g, 100, 0, clock.t);
  assert.ok(r.stepped && r.fresh && r.turn > 0.05 && r.turn <= S.SWIPE.notchTurn);
  r = S.feedSwipe(g, 100, 0, clock.t + 60);
  assert.ok(r.stepped && !r.fresh);
  rest();
  const w = S.wheelPixels(-3, 0, 1);
  r = S.feedSwipe(g, w.dx, w.dy, clock.t, { stepped: w.stepped });
  assert.ok(r.stepped && r.turn < 0);
  rest();
  assert.equal(S.feedSwipe(g, 0, 100, clock.t).turn, 0);
  rest();
  S.feedSwipe(g, 70, 0, clock.t);
  assert.equal(S.feedSwipe(g, 80, 2, clock.t + 16).stepped, false, "a hard flick is no notch");
});

test("a head turned out from under the pointer is picked up where it is", async () => {
  const [L, v] = await Promise.all([ctl("look.js"), load("fp/js/view.js")]);
  const W = 1440;
  const at = (x) => ({ nx: (x / W) * 2 - 1, x });
  for (const gain of [1, 1.6, 0.6]) {
    // An automatic turn pinned the mapping at the middle; the pointer rests far right.
    const m = v.anchorMouseLook(v.createMouseLook(), 0, 0.4);
    const look = { yaw: 0.4, pitch: 0 };
    const p = at(1202);
    assert.ok(L.steerMouse(m, look, p.nx, 0.2, 2, 0, { gain, live: true, x: p.x, y: 500 }));
    assert.ok(Math.abs(look.yaw - 0.4) < 0.02, `${gain}: ${look.yaw}`);
    // And again after the pointer has steered, now resting at the far left.
    v.anchorMouseLook(m, 0, -0.5);
    look.yaw = -0.5;
    const q = at(15);
    assert.ok(L.steerMouse(m, look, q.nx, 0.2, 2, 0, { gain, live: true, x: q.x, y: 500 }));
    assert.ok(Math.abs(look.yaw + 0.5) < 0.03, `${gain} left: ${look.yaw}`);
    // The head stayed put while the pointer moved away, as in the film view.
    const was = look.yaw;
    const r = at(900);
    assert.ok(L.steerMouse(m, look, r.nx, 0.2, 2, 0, { gain, x: r.x, y: 500 }));
    assert.ok(Math.abs(look.yaw - was) < 0.03, `${gain} astray: ${look.yaw}`);
  }
  // An undisturbed path maps exactly as before.
  const a = v.createMouseLook();
  const b = v.createMouseLook();
  const la = { yaw: 0, pitch: 0 };
  const lb = { yaw: 0, pitch: 0 };
  let x = 720;
  for (let i = 1; i < 400; i++) {
    const nx = 720 + 715 * Math.sin(i / 25);
    const y = 450 + 300 * Math.sin(i / 17);
    const ny = (y / 900) * 2 - 1;
    if (i === 150) [a, b].forEach(L.restLook);
    L.steerMouse(a, la, at(nx).nx, ny, nx - x, 3, { live: true, x: nx, y });
    L.steerMouse(b, lb, at(nx).nx, ny, nx - x, 3, { live: true });
    L.edgeTurn(a, la, 1 / 60);
    L.edgeTurn(b, lb, 1 / 60);
    assert.deepEqual(la, lb);
    x = nx;
  }
});

// The part on a stand-in page.
function node(parent = null, o = {}) {
  const n = {
    parentElement: parent, kids: [], on: {}, scrollWidth: 0, clientWidth: 0, scrollHeight: 0, clientHeight: 0, sel: [], ...o,
    addEventListener(t, f) { (n.on[t] = n.on[t] || []).push(f); },
    fire(t, ev) { for (const f of n.on[t] || []) f(ev); return ev; },
    contains(c) { for (; c; c = c.parentElement) if (c === n) return true; return false; },
    closest(sel) { for (let c = n; c; c = c.parentElement) if (c.sel.some((s) => sel.includes(s))) return c; return null; },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1440, height: 900 }),
  };
  return n;
}

async function rig(storage = memory()) {
  const [{ createInput }, { createControlSettings }, { attachControls }, part, v] = await Promise.all([ctl("input.js"), ctl("settings.js"), ctl("host.js"), ctl("trackpad/index.js"), load("fp/js/view.js")]);
  const s = { phase: "live", t: 1.5, ball: { state: "held" }, qb: { x: 26, y: 25 }, los: 30, drop: { setTime: 1.2 }, byId: {} };
  const app = { look: { yaw: 0, pitch: 0 }, mouse: { nx: 0, ny: 0 }, lookSource: "mouse", mouseLook: v.createMouseLook(), held: {}, visibleTargets: [], aimId: null, ease: null, touch: false, state: s, pocket: { mode: "play" } };
  const view = { mode: "helmet" };
  const settings = createControlSettings();
  const clock = { t: 1000 };
  const input = createInput({ app, view, values: settings.values, now: () => clock.t, manual: () => true });
  const win = node(null, { getComputedStyle: () => ({ overflowX: "auto", overflowY: "auto" }) });
  const stage = node();
  const canvas = node(stage);
  const marks = node(stage);
  const said = [];
  const page = { held: false, holding: null };
  const more = attachControls(
    {
      app, view, input, stage, marks, storage, controls: { settings }, canvas: () => canvas,
      held: () => page.held, holding: () => page.holding, calm: () => false, situationHold: () => null,
      live: (q) => !!q && q.phase === "live", canPass: (q) => q.phase === "live" && q.ball.state === "held",
      showBark: (t) => said.push(t),
    },
    { trackpad: { create: (host) => part.create(host, { window: win }) } }
  );
  const wheel = (dx, dy = 0, o = {}) => stage.fire("wheel", { target: canvas, clientX: 900, clientY: 600, deltaX: dx, deltaY: dy, deltaMode: 0, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...o });
  const swipe = (tr = steady(), o = {}) => {
    clock.t += 400;
    const y0 = app.look.yaw;
    let t = 0;
    let kept = 0;
    for (const e of tr) {
      clock.t += e.t - t;
      t = e.t;
      if (wheel(e.d, e.dy || 0, o).defaultPrevented) kept++;
    }
    return { turn: app.look.yaw - y0, kept };
  };
  return { app, s, view, settings, clock, input, win, stage, canvas, marks, said, page, more, wheel, swipe, part, storage };
}

test("swiping turns the head and leaves the pointer and its targeting in charge", async () => {
  const r = await rig();
  r.input.point(900, 600, true);
  r.app.ease = { to: 0.3 };
  r.input.st.cycled = "o_X";
  const a = r.swipe();
  assert.ok(a.turn < -0.2, "content follows the fingers: a swipe that scrolls right looks right");
  assert.equal(a.kept, 15);
  assert.equal(r.app.ease, null);
  assert.equal(r.input.st.cycled, null);
  assert.equal(r.app.lookSource, "mouse", "the narrow cone for open-field clicks stays");
  const y = r.app.look.yaw;
  r.input.point(902, 600, true);
  assert.ok(r.input.steer((902 / 1440) * 2 - 1, (600 / 900) * 2 - 1, 2, 0));
  assert.ok(Math.abs(r.app.look.yaw - y) < 0.01);

  r.app.look.yaw = 0;
  r.app.lookSource = "keys";
  r.app.held.left = true;
  r.settings.set("trackpadSwipe", "reversed");
  assert.ok(Math.abs(r.swipe().turn + a.turn) < 1e-9);
  assert.equal(r.app.lookSource, "mouse");
  assert.equal(r.app.held.left, false);
  r.settings.set("trackpadSwipe", "off");
  assert.deepEqual(r.swipe(), { turn: 0, kept: 15 });
});

test("panels, pinches and moments the head isn't free are left alone", async () => {
  const r = await rig();
  const panel = node(r.stage, { scrollHeight: 900, clientHeight: 300 });
  const row = node(panel);
  assert.deepEqual(r.swipe(steady(), { target: row }), { turn: 0, kept: 0 });
  r.clock.t += 16;
  assert.equal(r.wheel(30).defaultPrevented, false, "its tail over the field is still the panel's");
  assert.equal(r.app.look.yaw, 0);
  assert.deepEqual(r.swipe(steady(), { target: node(r.stage, { sel: ["input"] }) }), { turn: 0, kept: 0 });
  assert.ok(r.wheel(0, -10, { ctrlKey: true }).defaultPrevented);
  assert.ok(!r.wheel(0, -10, { ctrlKey: true, target: row }).defaultPrevented);
  assert.ok(r.stage.fire("gesturestart", { target: r.canvas, preventDefault() { this.no = true; } }).no);
  assert.deepEqual(r.swipe(steady().map((e) => ({ ...e, d: 0, dy: 10 }))), { turn: 0, kept: 0 });

  const blocked = [
    [r.app, "drawer", "adjust"], [r.app, "menu", {}], [r.app.pocket, "mode", "choose"], [r.view, "mode", "sky"],
    [r.page, "holding", {}], [r.page, "held", true], [r.s, "phase", "air"], [r.s, "phase", "dead"], [r.app, "runFilm", {}],
  ];
  for (const [o, k, val] of blocked) {
    const was = o[k];
    o[k] = val;
    assert.equal(r.swipe().turn, 0, k);
    o[k] = was;
  }
  // A swipe begun before the snap ends with it.
  r.s.phase = "presnap";
  assert.ok(r.swipe().turn < 0);
  r.s.phase = "live";
  const y = r.app.look.yaw;
  for (let i = 0; i < 10; i++) {
    r.clock.t += 16;
    r.wheel(10);
  }
  assert.equal(r.app.look.yaw, y);
  // A press stops what is left.
  r.swipe();
  r.win.fire("pointerdown", {});
  const z = r.app.look.yaw;
  r.clock.t += 16;
  r.wheel(10);
  assert.equal(r.app.look.yaw, z);
  // A notch comes in over a few frames.
  r.app.look.yaw = 0;
  r.swipe([{ t: 0, d: 100 }]);
  assert.equal(r.app.look.yaw, 0);
  for (let i = 0; i < 30; i++) r.more.tick(1 / 60);
  assert.ok(Math.abs(r.app.look.yaw + 0.16) < 1e-6);
});

test("the throw-away hint shows once, and only when T would work", async () => {
  const r = await rig();
  const click = () => r.input.rightClick({ clientX: 10, clientY: 10 }, "field");
  r.settings.set("rightClickAway", true);
  assert.equal(click(), false);
  r.settings.set("rightClickAway", false);
  r.s.throwQueue = {};
  click();
  r.s.throwQueue = null;
  r.s.qb.y = 35;
  click();
  r.s.qb.y = 25;
  r.input.moved({ clientX: 10, clientY: 10 });
  click();
  assert.deepEqual(r.said, []);
  r.clock.t += 1000;
  assert.equal(click(), false, "the click goes on doing nothing");
  click();
  assert.deepEqual(r.said, [r.part.AWAY_HINT]);
  const again = await rig(r.storage);
  again.input.rightClick({ clientX: 10, clientY: 10 }, "tag");
  assert.deepEqual(again.said, []);
  const knows = await rig();
  assert.equal(knows.more.key({}, "KeyT"), "KeyT");
  knows.input.rightClick({ clientX: 10, clientY: 10 }, "field");
  assert.deepEqual(knows.said, []);
  const none = await rig(null);
  none.input.rightClick({ clientX: 10, clientY: 10 }, "field");
  assert.equal(none.said.length, 1);
});

test("the hint agrees with the engine on every kind of drop", async () => {
  const [{ canThrowAway }, { keepEarly }, { createSnap, command, step, readyToSnap }, { KNOBS }, { CONCEPTS }] = await Promise.all([
    ctl("trackpad/index.js"), ctl("moves.js"), load("js/sim/engine.js"), load("js/sim/knobs.js"), load("js/sim/offense.js"),
  ]);
  let yes = 0;
  for (const concept of Object.keys(CONCEPTS).filter((_, i) => i % 3 === 0)) {
    for (const t of [0.1, 0.8, 1.8]) {
      const s = createSnap({ seed: 2, knobs: KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept, coverage: "cover3", auto: true, protectionCalls: true, scramble: true });
      command(s, { type: "set" });
      for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
        if (readyToSnap(s)) command(s, { type: "hut" });
        step(s);
      }
      while (s.phase === "live" && s.t < t) step(s);
      if (s.phase !== "live") continue;
      const says = canThrowAway(s);
      const kept = !!keepEarly("away", s);
      const took = !!command(s, { type: "throwAway" });
      if (says) {
        yes++;
        assert.ok(took || kept, `${concept} at ${t}`);
      } else assert.ok(!took, `${concept} at ${t} could throw away`);
    }
  }
  assert.ok(yes > 10);
});

test("the swipe has its row on both sheets while it is on", async () => {
  const { bindingsFor, legacyBindings } = await ctl("bindings.js");
  const rows = (d, v) => bindingsFor(d, v).flatMap((g) => g.rows).map((r) => r.id);
  const on = rows("desktop", {});
  assert.equal(on[on.indexOf("look") + 1], "trackpadSwipe");
  assert.ok(!rows("desktop", { trackpadSwipe: "off" }).includes("trackpadSwipe"));
  assert.ok(!rows("touch", {}).includes("trackpadSwipe"));
  const text = (v) => legacyBindings("desktop", v).flatMap(([, l]) => l.map(([, t]) => t));
  assert.ok(text({}).some((t) => /two-finger swipe/.test(t)));
  assert.ok(text({ trackpadSwipe: "off" }).includes("Look around"));
});
