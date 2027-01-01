// Receiver tags, targeting and presses while the head turns on a play fake.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { command, step } from "../qb/js/sim/engine.js";
import * as v from "../qb/fp/js/view.js";
import * as M from "../qb/fp/js/hud/tags-model.js";
import { createTurn, stepTurn } from "../qb/fp/js/camera/head-turn.js";
import { createModel } from "../qb/fp/js/camera/head-turn-model.js";
import { createShake, stepShake } from "../qb/fp/js/camera/shake.js";
import { stepTurnedShake, drawnShake } from "../qb/fp/js/camera/head-turn-shake.js";
import { createStill } from "../qb/fp/js/camera/shake-still.js";
import { createTurnTags, createPhase, stepPhase, cueSide, foresee, TURN_TAGS } from "../qb/fp/js/camera/head-turn-tags.js";
import { tagAt, bodyOf } from "../qb/fp/js/camera/head-turn-input.js";
import { createInput } from "../qb/fp/js/controls/input.js";
import { createControlSettings } from "../qb/fp/js/controls/settings.js";
import { smoother } from "../qb/fp/js/camera/track.js";
import { staged } from "./qb-audio/fp/test-kit.mjs";
import { DT, snap, camera, see } from "./qb-camera-plays.js";
import { PINS } from "./qb-camera-pins.js";

const DEG = Math.PI / 180;
const BOOT = ["2027-01-02", "shanahan"];
const DEEP = ["2026-12-30", "shanahan"];

// Curves of the test's own, so it holds whatever model ships.
const outAndBack = (far = 160, way = 1) => () => ({
  begin: () => true,
  step(i, o) {
    if (i.t >= 1.4) { o.done = true; return; }
    const k = smoother((i.t - 0.05) / 0.5) * (1 - smoother((i.t - 0.65) / 0.75));
    o.yaw = way * far * DEG * k; o.on = k; o.look = 0.5; o.pitch = -6 * DEG * k;
  },
});
const spin = (way = 1) => () => ({
  begin: () => true,
  step(i, o) {
    if (i.t >= 1.4) { o.done = true; return; }
    const k = smoother((i.t - 0.05) / 1.35);
    o.home = way * 2 * Math.PI; o.yaw = o.home * k; o.on = Math.sin(Math.PI * k); o.look = 0.5;
  },
});

function project(c, w, h, x, y, z) {
  const cp = Math.cos(c.pitch), sp = Math.sin(c.pitch), cy = Math.cos(c.yaw), sy = Math.sin(c.yaw);
  const dx = x - c.x, dy = y - c.y, dz = z - c.z;
  const d = dx * cy * cp + dy * sy * cp + dz * sp;
  if (d < 0.06) return null;
  const r = dx * sy - dy * cy, u = -dx * cy * sp - dy * sy * sp + dz * cp;
  const t = Math.tan((c.fov * Math.PI) / 360);
  return { x: ((r / d / (t * (w / h))) * 0.5 + 0.5) * w, y: (0.5 - (u / d / t) * 0.5) * h, depth: d };
}

const classes = () => {
  const set = new Set();
  return { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c), toggle: (c, on = !set.has(c)) => { if (on) set.add(c); else set.delete(c); return on; } };
};
const element = (id) => ({ dataset: { targetId: id }, isConnected: true, hidden: false, style: {}, classList: classes(), getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }), closest: () => null });

// One page: camera, tags and controls, wired as main.js wires them.
function rig(s, { make = null, w = 1280, h = 720, touch = false, shake = "off", level = "full", source = touch ? "touch" : "mouse" } = {}) {
  const c = camera("helmet", { shake, turn: make ? level : "off", aspect: w / h });
  if (make) {
    const set = WeakMap.prototype.set;
    let feel = null;
    WeakMap.prototype.set = function (k, val) { if (k === c.view && val && "turn" in val) feel = val; return set.call(this, k, val); };
    try { v.updateView(c.view, s, see(c.ctx, s), 0); } finally { WeakMap.prototype.set = set; }
    feel.turn = createTurn(make);
    stepTurn(feel.turn, c.view, s, c.ctx, 0, false);
  } else v.updateView(c.view, s, see(c.ctx, s), 0);
  const aimed = {}, spare = {};
  const other = { screen: (x, y, z) => project(spare, w, h, x, y, z) };
  const picture = { size: { w, h }, calls: 0, screen: (x, y, z) => project(aimed, w, h, x, y, z), instead(a) { picture.calls++; Object.assign(spare, a); return other; } };
  const tags = { board: M.createBoard() };
  const frame = { screen: picture.screen };
  const app = { look: c.ctx.look, lookSource: source, mouseLook: v.createMouseLook(), held: {}, visibleTargets: [], aimId: null, ease: null, touch, state: s, pocket: {} };
  const R = { c, s, app, tags, frame, picture, now: 1000, hold: null, pill: null, drawn: [], thumbs: new Map(), chips: { trail: [] }, players: new Map() };
  const input = (R.input = createInput({ app, view: c.view, values: createControlSettings().values, now: () => R.now, manual: () => true }));
  const root = { classList: classes(), children: [], contains: () => false, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const canvas = (R.canvas = { closest: () => null });
  const els = new Map();
  R.still = createStill();
  R.turn = createTurnTags({ view: c.view, tags, frame, still: R.still, app, input, els, root, canvas: () => canvas, thumbs: R.thumbs, chips: R.chips, holding: () => R.hold, make });
  const recs = new Map();
  R.tick = () => {
    R.now += DT * 1000;
    input.edge(DT);
    if (app.ease) { app.look.yaw += (app.ease.to - app.look.yaw) * 0.2; }
    const aimedAt = v.aimedReceiver(s, Math.PI / 2 + app.look.yaw, s.qb.x, s.qb.y, 0.16, c.view.pitch, c.view.z);
    app.aimId = input.choose(s, { held: R.hold && R.hold.id, aimed: aimedAt ? aimedAt.id : null });
    R.eyes = aimedAt ? aimedAt.id : null;
    c.ctx.holding = !!R.hold && !R.unheard;
    v.updateView(c.view, s, see(c.ctx, s), DT);
    v.cameraOf(c.view, 0, c.cam, w / h);
    Object.assign(aimed, c.cam);
    R.still.forget();
    R.still.hold(c.view, c.cam, w / h);
    R.still.release();
    for (const p of s.offense) R.players.set(p.id, { head: [p.x, p.y, 2.02] });
    R.turn.hold(c.cam, picture, true);
    app.visibleTargets = [];
    Object.assign(frame, { s, of: s, players: R.players, cam: c.cam, w, h, now: R.now, sky: false, touch, scale: 1, clear: { left: 12, right: 12, top: 44, bottom: 56 }, avoid: [], aim: app.aimId, hold: R.hold, pill: R.pill, canPass: s.phase === "live" && s.ball.state === "held", huddle: false, tele: null });
    const B = tags.board;
    M.beginFrame(B, frame);
    if (M.chipsUp(B)) for (const r of M.roster(s, B.list)) {
      const at = R.players.get(r.id), pt = M.crownOf(B, r.id);
      M.addChip(B, r, at, pt, v.inVisionCone(c.cam.yaw, c.cam.x, c.cam.y, at.head[0], at.head[1], pt, w, h), false);
    }
    M.addThrown(B);
    const trail = [];
    const each = (t, el) => {
      app.visibleTargets.push({ id: t.id, label: t.label, x: t.cx, y: t.cy, el, body: t.side ? null : bodyOf(t.at, frame.screen) });
      trail.push({ id: t.id, x: t.cx, y: t.cy });
    };
    const items = M.endFrame(B);
    const hook = frame.turn; // (tags.js keeps its own copy for the frame)
    R.drawn = hook ? hook.draw(B, items, each) : items;
    for (const it of R.drawn) {
      if (it.kind !== "chip") continue;
      if (!recs.has(it.id)) { const e = element(it.id); els.set(it.id, e); recs.set(it.id, { e, line: null }); }
      if (hook) hook.drew(it, recs.get(it.id));
      else if (!it.cue && !it.tucked) each(it, els.get(it.id));
    }
    R.chips.trail.push({ at: R.now, marks: trail });
    if (R.chips.trail.length > 30) R.chips.trail.shift();
    input.placed(s, root);
    R.turn.release();
    assert.deepEqual(c.cam, aimed, "the drawn camera is put back");
    return R;
  };
  // A press through stand-ins for main.js's two handlers.
  R.press = (x, y, pointerType = touch ? "touch" : "mouse") => {
    const got = { how: "", id: null };
    const ev = { target: canvas, button: 0, clientX: x, clientY: y, pointerId: 1, pointerType, timeStamp: R.now, preventDefault() {}, stopPropagation() {} };
    const begin = (id) => { got.id = id; R.hold = { id, pointerId: 1, lob: false, began: R.now }; };
    const tag = (e) => {
      if (R.turn.takes && R.turn.press(e, tag, field, true)) return;
      got.how = "tag";
      const id = e.target.closest(".fp-target[data-target-id]").dataset.targetId;
      begin(((touch ? null : input.onTag(id, x, y)) || { id }).id);
    };
    const field = (e) => {
      if (R.turn.takes && R.turn.press(e, tag, field, false)) return;
      got.how = "field";
      const pick = touch ? app.visibleTargets.find((t) => t.id === v.tappedMan(R.chips.trail, R.now, x, y)) : input.under(x, y) || input.away(x, y);
      if (pick) begin(pick.id);
    };
    R.thumbs.set(1, { field: true });
    const hit = !R.turn.takes && tagAt(R.drawn, x, y, { touch });
    if (hit) tag({ ...ev, target: { closest: () => els.get(hit.id) } });
    else field(ev);
    return got;
  };
  return R;
}

const marksOf = (R) => R.app.visibleTargets.map((t) => [t.id, t.x, t.y, t.body]);
const boardOf = (B) => ({ items: B.items.map((m) => [m.id, m.side, m.cx, m.cy, m.cls, m.row]), rows: B.rows.map((r) => [...r]) });
function run(s, rigs, secs, each = () => {}) {
  for (let i = 0; i < secs * 60 && s.phase !== "dead"; i++) {
    step(s);
    for (const R of rigs) R.tick();
    if (each(i) === false) break;
  }
}

// ---- tests

// `look` starts the snap with his eyes turned toward a receiver.
const pair = (at, o = {}, look = 0) => {
  const s = snap(...at), A = rig(s, { make: outAndBack(), ...o }), B = rig(s, { ...o, make: null });
  if (look) for (const R of [A, B]) { R.app.look.yaw = look; R.c.view.yaw = Math.PI / 2 + look; }
  return { s, A, B };
};
const same = (A, B, what = "") => {
  assert.deepEqual(marksOf(A), marksOf(B), `marks ${what}`);
  assert.deepEqual(boardOf(A.tags.board), boardOf(B.tags.board), `board ${what}`);
  assert.equal(A.app.aimId, B.app.aimId, `aim ${what}`);
  assert.equal(A.app.look.yaw, B.app.look.yaw, `look ${what}`);
};
const until = (s, rigs, ok) => { run(s, rigs, 3, () => !ok()); assert.ok(ok()); };
const away = (A) => A.turn.on && A.turn.phase.far > 100 * DEG;

test("with the turn off, or no fake, nothing more runs", () => {
  for (const [at, make] of [[BOOT, null], [["2026-12-29", "reid"], outAndBack()]]) {
    const s = snap(...at);
    const R = rig(s, { make });
    const board = R.tags.board;
    run(s, [R], 1.5, () => {
      assert.ok(!R.turn.on && !R.frame.turn);
      assert.equal(R.tags.board, board);
      assert.equal(R.frame.screen, R.picture.screen);
    });
    assert.equal(R.picture.calls, 0);
  }
});

test("the unseen board keeps the shake and leaves out the turn", () => {
  const s = snap(...BOOT);
  const A = rig(s, { make: outAndBack(), shake: "full" });
  let shook = 0;
  until(s, [A], () => away(A));
  run(s, [A], 0.3, () => {
    const c = v.cameraOf(A.c.view, 0, {}, 16 / 9, "unturned"), still = v.cameraOf(A.c.view, 0, {}, 16 / 9, true);
    assert.ok(Math.abs(v.angleDiff(still.yaw, c.yaw)) < 0.1);
    assert.ok(Math.abs(v.angleDiff(A.c.cam.yaw, c.yaw)) > 1);
    shook = Math.max(shook, Math.abs(c.pitch - still.pitch) + Math.abs(c.z - still.z) + Math.abs(c.roll - still.roll));
    A.turn.hold(A.c.cam, A.picture, true);
    assert.deepEqual({ ...A.c.cam }, { ...A.c.cam, ...c });
    A.turn.release();
  });
  assert.ok(shook > 0, "shake is in it");
});

for (const [name, make, more] of [["out and back", outAndBack(165, 1)], ["the other way", outAndBack(175, -1)], ["all the way round", spin(1)], ["with shake on", outAndBack(165, 1), { shake: "full" }]]) {
  test(`${name}: marks match through the turn and the board is handed back whole`, () => {
    for (const o of [{}, { w: 390, h: 844, touch: true }]) {
      const { s, A, B } = pair(BOOT, { make, ...more, ...o });
      const own = A.tags.board;
      let frames = 0, last = null;
      run(s, [A, B], 2.4, (i) => {
        same(A, B, `frame ${i}`);
        if (more) assert.deepEqual(v.cameraOf(A.c.view, 0, {}, 16 / 9, "unturned"), v.cameraOf(B.c.view, 0, {}, 16 / 9), `shake ${i}`);
        if (i === 0) assert.ok(A.turn.on && A.tags.board !== own, "from the first live frame");
        if (A.turn.on) {
          frames++;
          last = A.drawn.map((d) => ({ id: d.id, gap: d.side === d.m.side ? Math.hypot(d.cx - d.m.cx, d.cy - d.m.cy) : Infinity }));
        } else if (last) {
          for (const d of last) {
            const now = A.drawn.find((t) => t.id === d.id);
            if (now && now !== own.men.get(d.id)) continue; // eased over a moment longer
            assert.ok(d.gap < 3, `${d.id} is ${d.gap} px off as the turn ends`);
          }
          last = null;
        }
      });
      assert.ok(frames > 70);
      assert.ok(!A.turn.on && !A.turn.takes && A.tags.board === own && !A.frame.turn);
    }
  });
}

test("the drawn shake feels the turned head and comes home to the plain one", () => {
  const s = snap(...BOOT);
  const c = camera("helmet", { shake: "full" });
  const f = { body: createShake(), turn: { live: true, play: {}, off: 0 } };
  const plain = createShake();
  for (const b of [f.body, plain]) stepShake(b, c.view, s, c.ctx, DT, true);
  let most = 0, last = 0;
  for (let i = 0; i < 80; i++) {
    step(s);
    v.updateView(c.view, s, see(c.ctx, s), DT);
    f.turn.off = 2.5 * Math.sin((Math.PI * i) / 79);
    stepTurnedShake(f, c.view, s, c.ctx, DT, false);
    stepShake(plain, c.view, s, c.ctx, DT, false);
    assert.deepEqual(f.body.out, plain.out);
    const d = drawnShake(f).out;
    const gap = Math.abs(d.pitch - plain.out.pitch) + Math.abs(d.roll - plain.out.roll) + Math.abs(d.yaw - plain.out.yaw);
    most = Math.max(most, gap);
    last = gap;
  }
  assert.ok(most > 1e-4, `the drawn shake differs by ${most}`);
  assert.equal(last, 0);
  f.twin.k = 1;
  f.turn.live = false;
  assert.equal(drawnShake(f), f.body);
});

test("keys and Tab pick the same man", () => {
  const { s, A, B } = pair(DEEP, { source: "keys" });
  const picks = new Set();
  run(s, [A, B], 2, (i) => {
    for (const R of [A, B]) {
      if (i < 30) R.input.turn(0.02);
      if (i === 40 || i === 55) R.input.cycle(s, 1, 16 / 9);
      if (i > 70 && i < 100) R.input.turn(-0.03);
    }
    same(A, B, `frame ${i}`);
    if (A.app.aimId) picks.add(A.app.aimId);
  });
  assert.ok(picks.size > 1);
});

test("the mouse steers, rests and turns at the edge as without the turn", () => {
  const { s, A, B } = pair(PINS.tagsMouse, {}, 0.7);
  let px = 640, py = 360, rested = 0, edged = 0;
  const move = (R, x, y) => {
    const chip = R.turn.on ? R.turn.under({ target: R.canvas, clientX: x, clientY: y }) : null;
    const hit = R.turn.on ? chip && chip.dataset.targetId : (tagAt(R.tags.board.items, x, y) || {}).id || null;
    R.input.point(x, y, true, hit);
    const nx = (x / 1280) * 2 - 1, ny = (y / 720) * 2 - 1;
    if (hit) { R.input.restOn(nx); return true; }
    R.input.steer(nx, ny, x - px, y - py);
    return false;
  };
  run(s, [A, B], 2.2, (i) => {
    const m = B.app.visibleTargets[0];
    let x = 640 + 300 * Math.sin(i / 15), y = 330;
    if (i >= 30 && i < 50 && m) { x = m.x + (i % 3); y = m.y; }
    if (i === 50) for (const R of [A, B]) { R.app.look.yaw = 0.9; R.app.mouseLook = v.anchorMouseLook(v.createMouseLook(), 0.8, 0.9); }
    if (i === 50) { px = 1152; py = 600; }
    if (i >= 50 && i < 80) { x = Math.min(1275, 1160 + (i - 50) * 30); y = 600; }
    if (i < 80 || i % 10 === 0) {
      const a = move(A, x, y), b = move(B, x, y);
      assert.equal(a, b);
      if (a && A.turn.on) rested++;
      px = x; py = y;
    }
    if (i > 50 && i < 80 && A.input.edge(DT) && B.input.edge(DT)) edged++;
    same(A, B, `frame ${i}`);
  });
  assert.ok(rested > 5, `rested ${rested}`);
  assert.ok(edged > 0, "edge turning");
});

test("on the frame after switching to film cam the marks read the same", () => {
  for (const shake of ["off", "full"]) {
    const { s, A, B } = pair(DEEP, { shake }, 0.7);
    until(s, [A, B], () => away(A));
    const read = (R) => { R.c.view.mode = "sky"; return R.still.marks(R.app.visibleTargets, R.picture, R.still.lens(R.picture), R.players).map((t) => [t.id, t.x, t.y]); };
    const a = read(A), b = read(B);
    assert.ok(a.length);
    a.forEach((t, i) => { assert.equal(t[0], b[i][0]); assert.ok(Math.hypot(t[1] - b[i][1], t[2] - b[i][2]) < 0.01, `${shake}: ${t} / ${b[i]}`); });
    assert.equal(v.turnHost(A.c.view), null);
    A.turn.hold(A.c.cam, A.picture, true);
    assert.ok(!A.turn.on);
  }
});

// A drawn tag in view, well away from where the unseen board has that man.
const apart = (A) => A.turn.state.marks.find((t) => t.body && A.app.visibleTargets.every((u) => Math.hypot(u.x - t.x, u.y - t.y) > 160));
const coming = (A) => A.turn.on && A.turn.phase.back && A.turn.state.clicks === "first" && !!apart(A);

test("a click during the turn takes the receiver drawn under the pointer", () => {
  const { s, A, B } = pair(DEEP, {}, 0.3);
  until(s, [A, B], () => coming(A));
  const marks = A.app.visibleTargets, t = apart(A);
  assert.deepEqual(A.press(t.x, t.y), { how: "tag", id: t.id });
  assert.notEqual(B.press(t.x, t.y).id, t.id);
  assert.equal(A.app.visibleTargets, marks, "the controls keep the unseen marks");
  A.hold = B.hold = null;
  assert.deepEqual(A.press(t.body.x, t.body.bottom - 16), { how: "field", id: t.id }, "his body counts");
  A.hold = null;
  const d = A.drawn.find((d) => d.id === t.id);
  assert.equal(A.press(t.x, t.y - d.h / 2 - 20).id, t.id, "with the usual reach");
});

test("with no drawn receiver there a click does what it would without the turn", () => {
  const { s, A, B } = pair(DEEP, {}, 0.7);
  until(s, [A, B], () => away(A));
  assert.equal(A.turn.state.clicks, "first");
  const m = B.app.visibleTargets[0];
  assert.ok(m);
  const a = A.press(m.x, m.y), b = B.press(m.x, m.y);
  assert.deepEqual(a, b);
  assert.equal(a.id, m.id);
  A.hold = B.hold = null;
  A.app.aimId = B.app.aimId = m.id;
  assert.deepEqual(A.press(640, 700), { how: "field", id: m.id }, "open grass throws to the lit man");
  A.hold = null;
  for (const d of A.drawn.filter((d) => d.side)) {
    assert.deepEqual(A.press(d.cx, d.cy), B.press(d.cx, d.cy), "edge cues stay out");
    A.hold = B.hold = null;
  }
});

test("a man picked with Tab keeps the click", () => {
  const { s, A, B } = pair(DEEP, {}, 0.3);
  until(s, [A, B], () => coming(A));
  const t = apart(A);
  for (const R of [A, B]) {
    R.input.point(t.x, t.y, true, null);
    do R.input.cycle(s, 1, 16 / 9); while (R.input.st.cycled === t.id);
  }
  assert.equal(A.press(t.x, t.y).id, A.input.st.cycled);
  assert.equal(B.press(t.x, t.y).id, A.hold.id);
});

test("on a small turn the drawn tags alone take clicks", () => {
  for (const o of [{ make: outAndBack(70), gun: true }, { make: outAndBack(80), level: "reduced" }, { make: outAndBack(40) }]) {
    const { s, A } = pair(DEEP, o, 0.3);
    if (o.gun) v.turnHost(A.c.view).play.stance = "gun";
    let n = 0;
    run(s, [A], 1.5, () => { if (A.turn.on && A.turn.phase.away) { assert.equal(A.turn.state.clicks, "drawn"); n++; } });
    assert.ok(n > 30);
  }
  const { s, A } = pair(PINS.tagsSmall, { make: outAndBack(45, PINS.tagsSmall[2]) }, 0.3);
  const empty = () => A.turn.on && A.app.visibleTargets.find((u) => A.turn.state.marks.every((m) => Math.hypot(m.x - u.x, m.y - u.y) > 200));
  until(s, [A], () => !!apart(A) && !!empty());
  const t = apart(A), u = empty();
  A.app.aimId = t.id;
  // Where the unseen board has a man is open grass now.
  assert.deepEqual(A.press(u.x, u.y), { how: "field", id: t.id });
  A.hold = null;
  assert.deepEqual(A.press(t.x, t.y), { how: "tag", id: t.id });
});

test("a hold begun on a drawn tag survives the end of the turn", () => {
  const { s, A } = pair(DEEP, {}, 0.3);
  until(s, [A], () => coming(A));
  const t = apart(A), x = t.x, y = t.y;
  assert.equal(A.press(x, y).id, t.id);
  const off = (dx) => v.shouldCancelHoldThrow({ downX: x, downY: y, x: x + dx, y, rect: A.turn.held(A.hold).getBoundingClientRect() });
  let moved = 0;
  run(s, [A], 1, () => {
    assert.ok(!off(24), "a small drift keeps the hold");
    const d = A.drawn.find((d) => d.id === t.id);
    if (d) moved = Math.max(moved, Math.hypot(d.cx - x, d.cy - y));
  });
  assert.ok(!A.turn.on && moved > 100);
  assert.ok(off(200), "dragging off still cancels");
  assert.equal(A.turn.held({ id: t.id }), null, "any later hold reads the page");
});

test("near the end of the way home the drawn tags take clicks again", () => {
  const { s, A } = pair(DEEP);
  until(s, [A], () => A.turn.on && A.turn.state.clicks === "drawn");
  const P = A.turn.phase;
  assert.ok(P.back && P.far < TURN_TAGS.take);
  const marks = A.app.visibleTargets;
  const d = A.drawn.find((t) => t.kind === "chip" && !t.cue);
  assert.deepEqual(A.press(d.cx, d.cy), { how: "tag", id: d.id });
  assert.equal(A.app.visibleTargets, marks, "the controls keep the unseen marks");
});

test("a sweeping tag starts no thumb hold, and a drag still turns the view", () => {
  const { s, A } = pair(DEEP, { w: 844, h: 390, touch: true });
  until(s, [A], () => away(A));
  assert.equal(A.turn.state.thumbs, "none");
  for (const t of [...A.drawn, ...A.turn.state.unseen]) {
    assert.deepEqual(A.press(t.cx, t.cy), { how: "", id: null });
    assert.ok(A.thumbs.get(1).field, "left as a touch on the field");
    assert.equal(A.hold, null);
  }
  run(s, [A], 0.1);
  assert.equal(v.turnHost(A.c.view).why, "");
  until(s, [A], () => A.turn.state.thumbs === "drawn");
  const P = A.turn.phase;
  assert.ok(P.back && P.far < TURN_TAGS.thumbTake && P.far > TURN_TAGS.take, `taps count again ${P.far / DEG}° from home`);
  assert.equal(A.turn.state.clicks, "first");
  assert.ok(A.turn.state.trail.length > 1);
  const d = A.drawn.find((t) => !t.side) || A.drawn[0];
  const x = d.cx;
  assert.equal(A.press(d.cx, d.cy).id, d.id);
  run(s, [A], 0.1);
  assert.equal(v.turnHost(A.c.view).why, "throw");
  const r = A.turn.held(A.hold).getBoundingClientRect();
  assert.ok(Math.abs(r.left + r.width / 2 - x) < 0.5, "the hold is measured where it began");
});

test("a small glance leaves thumbs alone", () => {
  const { s, A } = pair(DEEP, { w: 844, h: 390, touch: true, make: outAndBack(15, -1) }, 0.4);
  until(s, [A], () => A.turn.on && A.turn.phase.far > 10 * DEG);
  assert.equal(A.turn.state.thumbs, "drawn");
  const d = A.drawn.find((t) => !t.side) || A.drawn[0];
  assert.equal(A.press(d.cx, d.cy).id, d.id);
});

test("a hold begun before the head leaves survives the turn", () => {
  for (const o of [{}, { w: 844, h: 390, touch: true }, { unheard: true }]) {
    const { s, A, B } = pair(DEEP, o, 0.7);
    // The host ends a turn on a hold. Unheard, the head turns right round under it.
    A.unheard = !!o.unheard;
    let far = 0;
    run(s, [A, B], 0.03);
    const m = B.app.visibleTargets[0];
    assert.equal(A.press(m.x, m.y).id, m.id);
    B.press(m.x, m.y);
    run(s, [A, B], o.unheard ? 1.6 : 0.3, (i) => {
      same(A, B, `frame ${i}`);
      if (!A.turn.on) return;
      far = Math.max(far, A.turn.phase.far);
      const r = A.turn.held(A.hold).getBoundingClientRect(), u = B.tags.board.items.find((t) => t.id === m.id);
      assert.ok(Math.abs(r.left + r.width / 2 - u.cx) < 0.5 && Math.abs(r.top + r.height / 2 - u.cy) < 0.5);
      const d = A.drawn.find((t) => t.id === m.id);
      assert.deepEqual([d.cx, d.cy], [u.cx, u.cy], "the held tag stays under the press");
    });
    if (o.unheard) assert.ok(far > 100 * DEG);
  }
});

test("a turn is foreseen, and a model that won't say is followed as it goes", () => {
  const F = foresee({ look: 0 }, outAndBack(150, -1));
  assert.ok(Math.abs(F.peak - 150 * DEG) < 0.02 && Math.abs(F.T - 1.4) < 0.05 && F.end === 0);
  assert.ok(F.backAt > 0.65 && F.backAt < 1.1);
  assert.ok(Math.abs(foresee({ look: 0 }, spin(1)).end - 2 * Math.PI) < 1e-9);
  // A spin that names its end only past 165°.
  const late = () => { const m = spin(-1)(); return { begin: m.begin, step(i, o) { m.step(i, o); if (Math.abs(o.yaw) < 165 * DEG) o.home = 0; } }; };
  assert.ok(Math.abs(foresee({ look: 0 }, late).end + 2 * Math.PI) < 1e-9);
  const spun = pair(BOOT, { make: late });
  until(spun.s, [spun.A], () => spun.A.turn.on && spun.A.turn.phase.gone > 90 * DEG);
  assert.ok(spun.A.turn.phase.round && spun.A.turn.phase.far > 180 * DEG);
  assert.equal(foresee({ look: 0 }, () => ({ begin: () => true, step() {} })), null);
  assert.equal(foresee({ look: 0 }, () => { throw new Error("no"); }), null);
  const P = createPhase(null), h = { t: 0, off: 0, end: 0, speed: 0, pitch: 0, roll: 0, fov: 0, home: null, play: { fake: 0.75 } };
  const go = (to, secs) => { const from = h.off, n = Math.round(secs * 60); for (let i = 1; i <= n; i++) { const was = h.off; h.off = from + ((to - from) * i) / n; h.speed = (h.off - was) * 60; h.t += DT; stepPhase(P, h, DT); } };
  go(2.6, 0.5);
  assert.ok(P.away && !P.back && P.settle === 0 && P.hush > 0.5);
  go(2.5, 0.2);
  assert.ok(!P.back, "a little give is no return");
  go(0.02, 0.6);
  assert.ok(P.back && P.locked && P.settle === 1);
});

test("an edge cue points the way the head comes back", () => {
  // Head 170° left, man 20° right of home: the short way is left, the way home is right.
  assert.equal(cueSide(-20 * DEG, 170 * DEG), 1);
  assert.equal(cueSide(20 * DEG, -170 * DEG), -1);
  // One who ends past the far edge waits there.
  assert.equal(cueSide(-100 * DEG, 60 * DEG, 1), 1);
  assert.equal(cueSide(100 * DEG, 60 * DEG, -1), -1);
  // Round to the left with 200° to go, a man behind him comes in from the left.
  assert.equal(cueSide(-150 * DEG, -200 * DEG), -1);
  for (const way of [1, -1]) {
    const { s, A } = pair(DEEP, { make: outAndBack(178, way) });
    let seen = 0;
    run(s, [A], 1.4, () => {
      const P = A.turn.phase;
      if (!A.turn.on || !P.back || P.far < 60 * DEG || P.far > 150 * DEG) return;
      for (const d of A.drawn) if (d.side && !d.ends && Math.abs(d.goal) < 30 * DEG) { assert.equal(d.side, way); seen++; }
    });
    assert.ok(seen > 5, `${seen}`);
  }
});

test("drawn tags neither flicker, pile up nor linger at an edge", () => {
  for (const [at, make, o, look] of [[BOOT, outAndBack(170, 1), {}], [DEEP, spin(-1), {}], [BOOT, outAndBack(170, -1), { w: 390, h: 844, touch: true }], [DEEP, outAndBack(160, 1), { w: 844, h: 390, touch: true }], [["2027-01-28", "johnson"], outAndBack(160, -1), { w: 844, h: 390, touch: true, shake: "full" }, 0.3]]) {
    const { s, A } = pair(at, { make, ...o }, look);
    const w = o.w || 1280, prev = new Map(), flips = new Map();
    let over = 0, linger = 0, cross = 0, dim = 1;
    run(s, [A], 1.5, () => {
      if (!A.turn.on) return;
      const L = A.drawn, P = A.turn.phase;
      L.forEach((d, i) => {
        const q = prev.get(d.id);
        if (q !== undefined && q !== d.side) { flips.set(d.id, (flips.get(d.id) || 0) + 1); if (q && d.side) cross++; }
        prev.set(d.id, d.side);
        for (const e of L.slice(i + 1)) if (Math.abs(d.cx - e.cx) < (d.w + e.w) / 2 - 4 && Math.abs(d.cy - e.cy) < (d.h + e.h) / 2 - 4) over++;
        if (P.back && d.side && !d.m.side && d.pt && Math.abs(d.pt.x - w / 2) < w * 0.3 && Math.abs(d.home - P.left) < 0.9) linger++;
        if (d.rec && d.rec.e.style.opacity) dim = Math.min(dim, +d.rec.e.style.opacity);
      });
    });
    const what = `${at} ${w}`;
    assert.ok(Math.max(0, ...flips.values()) <= 4, `${what}: ${[...flips.values()]}`);
    assert.ok(cross <= 4, `${what}: ${cross} crossings`);
    assert.ok(over <= 6, `${what}: ${over} overlaps`);
    assert.ok(linger <= 12, `${what}: lingered ${linger}`);
    assert.ok(dim < 0.9 && dim >= TURN_TAGS.quiet - 0.01, `${what}: dimmed to ${dim}`);
  }
});

test("a man the board lets in just after the turn doesn't blink to an edge", () => {
  for (const [at, way, o] of [[PINS.tagsKept, PINS.tagsKept[2], {}], [PINS.tagsKeptTouch, PINS.tagsKeptTouch[2], { w: 844, h: 390, touch: true }]]) {
    const kept = (A) => (!A.turn.on && A.turn.takes ? A.drawn.find((d) => d.m && d.m.side) : null);
    const { s, A, B } = pair(at, { make: outAndBack(160, way), ...o });
    until(s, [A, B], () => !!kept(A));
    const d = kept(A), id = d.id;
    let x = d.cx, y = d.cy, frames = 0;
    run(s, [A, B], 1.2, (i) => {
      same(A, B, `frame ${i}`);
      const t = A.drawn.find((t) => t.id === id);
      assert.equal(t.side, 0, "he stays in view");
      assert.ok(Math.hypot(t.cx - x, t.cy - y) < 60, `moved ${Math.hypot(t.cx - x, t.cy - y)} px`);
      x = t.cx; y = t.cy;
      if (A.turn.takes) frames++;
    });
    assert.ok(frames > 2 && !A.turn.takes && !A.frame.turn);
    assert.equal(A.drawn, A.tags.board.items);
    assert.equal(d.rec.e.style.pointerEvents, "");

    // A press on him meanwhile is his, and the hold keeps to where he was drawn.
    const two = pair(at, { make: outAndBack(160, way), ...o });
    until(two.s, [two.A], () => !!kept(two.A));
    const e = kept(two.A), at0 = e.cx;
    assert.equal(two.A.press(e.cx, e.cy).id, id);
    run(two.s, [two.A], 0.05);
    const r = two.A.turn.held(two.A.hold).getBoundingClientRect();
    assert.ok(Math.abs(r.left + r.width / 2 - at0) < 0.5 && e.hold);
    // Clearing the tags lets go of him.
    two.A.frame.turn.end();
    assert.ok(!two.A.turn.takes && !two.A.frame.turn);
  }
});

test("an early throw hands the board back with its pill in place", () => {
  const { s, A, B } = pair(DEEP, {}, 0.7);
  until(s, [A, B], () => away(A));
  const id = s.reads[0].id;
  command(s, { type: "throw", id, throwType: "bullet" });
  A.pill = B.pill = { id, text: "X bullet", kind: "bullet", until: A.now + 950 };
  let pill = 0;
  run(s, [A, B], 1, (i) => {
    same(A, B, `frame ${i}`);
    if (A.turn.on && A.drawn.some((d) => d.kind === "thrown")) pill++;
  });
  assert.ok(pill > 5 && !A.turn.on);
});

test("the shipped model is foreseen and handed back", () => {
  const { s, A, B } = pair(BOOT, { make: createModel });
  run(s, [A, B], 0.5);
  assert.ok(A.turn.on && A.turn.phase.plan);
  run(s, [A, B], 3, (i) => same(A, B, `frame ${i}`));
  assert.ok(!A.turn.on);
});

test("hit testing finds the lit tag first and passes over cues", () => {
  const t = (id, o) => ({ id, kind: "chip", cx: 100, cy: 100, w: 60, h: 28, side: 0, ...o });
  assert.equal(tagAt([t("a", { on: true }), t("b")], 100, 100).id, "a");
  assert.equal(tagAt([t("a"), t("b")], 100, 100).id, "b");
  assert.equal(tagAt([t("a", { cue: true, side: 1 })], 100, 100), null);
  assert.equal(tagAt([t("a")], 100, 100, { cycled: true }), null);
  assert.equal(tagAt([t("a")], 100, 84), null);
  assert.equal(tagAt([t("a", { on: true })], 100, 84).id, "a");
});

test("the ear turns with the drawn head", async (t) => {
  let by = 0;
  const { sound } = await staged(t, undefined, { more: { turned: () => by } });
  sound.tick();
  assert.equal(sound.stage.field.ear.yaw, Math.PI / 2);
  by = 2;
  sound.tick();
  assert.equal(sound.stage.field.ear.yaw, Math.PI / 2 + 2);
});

test("a frame that failed while placing marks leaves the next ones whole", () => {
  const s = snap(...BOOT);
  const A = rig(s, { make: outAndBack() });
  until(s, [A], () => away(A));
  A.turn.hold(A.c.cam, A.picture, true);
  run(s, [A], 2);
  assert.ok(!A.turn.on);
  assert.equal(A.frame.screen, A.picture.screen);
});

test("main.js wires the unseen board in", () => {
  const src = fs.readFileSync(new URL("../qb/fp/js/main.js", import.meta.url), "utf8");
  assert.match(src, /turnTags\.hold\(cam, picture,[^\n]*\n\s*placeMarks\([^\n]*\n\s*turnTags\.release\(\)/);
  assert.match(src, /turnTags\.on \? turnTags\.under\(ev\)/);
  assert.match(src, /turnTags\.held\(rec\) \|\| holdTargetEl\(rec\)/);
  assert.match(src, /turnTags\.press\(ev, pressTag, pressCanvas, true\)/);
  assert.match(src, /turnTags\.press\(ev, pressTag, pressCanvas, false\)/);
  assert.match(src, /turned: \(\) => headTurn\(view\)/);
});
