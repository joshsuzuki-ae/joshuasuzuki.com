// The under-center drop camera, the huddle break and the armed-snap cue.
import test from "node:test";
import assert from "node:assert/strict";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { command, createSnap, step, readyToSnap } from "../qb/js/sim/engine.js";
import { CLOCK_PLANS, createFlow, advanceFlow, skipCall } from "../qb/js/app/call-flow.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import * as v from "../qb/fp/js/view.js";
import { straightDrop, dropHides, dropBridge } from "../qb/fp/js/camera/under-drop.js";
import { HUDDLE_BREAK_ON, BREAK, createBreak, plan, breakClock, stepBreak, plainSpot } from "../qb/fp/js/motion/huddle-break.js";
import { createHuddleWalk } from "../qb/fp/js/motion/huddle-host.js";
import { createWait, readWait, waitLeft, waitWords } from "../qb/fp/js/hud/snap-wait-model.js";

const DT = 1 / 60;
const make = (more = {}) => {
  const s = createSnap({ seed: 11, knobs: KNOBS, los: 40, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "ucDoubles", concept: "verts", kill: "smash", coverage: "cover3", auto: true, ...SNAP_OPTIONS, playerEyes: true, ...more });
  command(s, { type: "set" });
  return s;
};

// The page's handling of his eyes through a drop.
function drop(s, each = () => {}, lean = () => 0.15) {
  for (let i = 0; i < 900 && !readyToSnap(s); i++) step(s);
  const view = v.createView(), cam = {};
  const ctx = { eye: [s.qb.x, s.qb.y, 1.75], qbX: s.qb.x, qbY: s.qb.y, look: { yaw: 0, pitch: 0 }, mouseLook: true, ball: [0, 0, 0], deadFor: 0, calm: true, glide: true, polish: true, lead: 0, aspect: 16 / 9 };
  let hid = false, off = null;
  const frame = () => {
    v.cameraOf(v.updateView(view, s, ctx, DT), 0, cam, 16 / 9);
    const h = dropHides(view, s, s.phase === "presnap" ? cam.y < s.qb.y - 0.15 : s.phase === "live" && !s.qbSet && cam.y < s.qb.y - (hid ? 0.05 : 0.25) && (hid || s.t < 0.1));
    if (h) { ctx.eye = [s.qb.x, s.qb.y, 1.75]; off = null; }
    else {
      const me = [s.qb.x, s.qb.y + lean(s), 1.75];
      if (hid) off = dropBridge(view, s, [0, cam.y - me[1], 0]);
      else if (off) off[1] *= Math.exp(-DT * 10);
      ctx.eye = off ? [me[0], me[1] + off[1], me[2]] : me;
    }
    hid = h;
  };
  frame(); frame();
  while (s.phase === "presnap") { command(s, { type: "hut" }); if (s.phase === "presnap") step(s); }
  const rows = [];
  while (s.phase === "live" && s.t < s.drop.setTime + 0.8) {
    each(s, ctx);
    step(s);
    frame();
    rows.push({ t: s.t, y: view.y, fov: view.fov, qb: s.qb.y, c: s.byId.o_C.y, hid, set: !!s.qbSet });
  }
  return rows;
}
const size = (r) => 1 / ((r.c - r.y) * Math.tan((r.fov * Math.PI) / 360));

test("a straight under-center drop moves back from the snap and the center recedes", () => {
  const s = make();
  assert.ok(straightDrop(s));
  const rows = drop(s), at = (t) => rows.find((r) => r.t >= t);
  assert.ok(Math.abs(rows[0].y - (s.los - v.UC_FRAMING.back)) < 0.02, "starts where the pre-snap view stood");
  assert.ok(rows[0].y - at(0.4).y > 0.15, "under way by 0.4 s");
  assert.ok(at(0.5).fov > 72, "the lens holds wide early");
  const most = Math.max(...rows.filter((r) => !r.set).map(size));
  assert.ok(at(1.05) && !at(1.05).hid, "back on his eyes by about a second");
  assert.ok(most < size(rows[0]) * 1.3, `center grows to ${(most / size(rows[0])).toFixed(2)}`);
  for (let i = 1; i < rows.length; i++) assert.ok(Math.abs(rows[i].y - rows[i - 1].y) < 0.12, `smooth at ${rows[i].t}`);
  const end = rows[rows.length - 1];
  const prev = rows[rows.length - 2];
  assert.ok(!end.hid && Math.abs(end.y - (prev.qb + 0.15)) < 0.01, `ends on his eyes (${end.y - prev.qb - 0.15})`);
  assert.ok(Math.abs(end.fov - 66) < 0.5);
});

test("a throw held or tapped early brings his body back for the windup", () => {
  for (const how of ["hold", "tap"]) {
    const rows = drop(make(), (s, ctx) => {
      if (s.t < 0.6) return;
      if (how === "hold") ctx.holding = s.t < 1.2;
      else if (!s.throwQueue && !s.throwInfo) command(s, { type: "throw", id: s.reads[0].id, throwType: "bullet" });
    });
    const back = rows.find((r) => !r.hid);
    assert.ok(back && back.t < 0.7, `${how}: body shown at ${back && back.t}`);
    assert.ok(back.qb + 0.15 - back.y < 0.6, "near enough for the hands to follow");
    for (let i = 1; i < rows.length; i++) assert.ok(Math.abs(rows[i].y - rows[i - 1].y) < 0.2, `${how}: no jump at ${rows[i].t}`);
  }
});

test("steering out of the drop hands the view back; a hitch before the set does not jolt", () => {
  const rows = drop(make(), (s) => { if (s.t > 0.7 && !s.free) command(s, { type: "move", x: 1, y: 0, manual: true, pace: 1 }); });
  const last = rows[rows.length - 1];
  assert.ok(!last.hid && Math.abs(last.y - (last.qb + 0.15)) < 0.05);

  // His head comes forward as he plants. On a fake, which keeps its wait,
  // and on a straight drop alike the view follows without a jump.
  const lean = (q) => Math.max(-0.2, Math.min(0.2, -0.2 + (q.t - q.drop.setTime + 0.2) * 4));
  for (const s of [make({ formation: "iPro", concept: "yankee" }), make()]) {
    const r = drop(s, undefined, lean);
    assert.equal(straightDrop(s), s.concept === "verts");
    for (let i = 1; i < r.length; i++) if (r[i].t > s.drop.setTime - 0.1) assert.ok(r[i].y - r[i - 1].y < 0.1, `${s.concept}: no jolt at ${r[i].t}`);
  }
});

test("switched off, the huddle walks as it did", () => {
  const s = make(), p = s.offense[0], x = p.x, y = p.y, h = plainSpot(s, p);
  const walk = createHuddleWalk({ app: { flow: { plan: CLOCK_PLANS.standard } }, view: {}, before: null, led: false });
  walk.place(s, 0);
  assert.deepEqual([p.x, p.y, p.facing], [h.x, h.y, h.facing]);
  assert.equal(walk.now, null);
  walk.restore(s);
  walk.place(s, 0.36);
  assert.ok(Math.abs(p.y - (h.y + y) / 2) < 1e-9);
  walk.restore(s);
  assert.deepEqual([p.x, p.y], [x, y]);
});

test("the huddle breaks in its own time at a jog, and skipping still works", { skip: !HUDDLE_BREAK_ON }, () => {
  for (const [formation, skip, through] of [["ucDoubles", false, false], ["ucDoubles", true, false], ["gunDoubles", false, true], ["gunDoubles", true, true]]) {
    const s = make({ formation });
    s.playClock = 30;
    const script = { lines: [{ kind: "concept", text: "Verts", speak: "Verts", start: 0, end: 0.5 }], seconds: 0.8, speech: "Verts" };
    const flow = createFlow(CLOCK_PLANS.standard, script);
    const B = createBreak(s, flow.plan.jog);
    if (skip) skipCall(flow, s);
    let was = null, top = 0, turn = 0, cuts = 0, n = 0, dark = 0;
    const starts = B.men.map(() => -1);
    while (flow.stage !== "line" && n++ < 1000) {
      advanceFlow(flow, s, DT);
      if (flow.stage === "line") break;
      const t = breakClock(flow, B);
      if (t >= 0) flow.plan = { ...flow.plan, jog: B.walk };
      const cut = stepBreak(B, t);
      dark = Math.max(dark, B.dip);
      if (cut) { cuts++; assert.ok(B.dip > BREAK.dim * 0.9, "the cut is dimmed"); }
      const now = B.men.map((m) => [m.x, m.y, m.face, m.hopped]);
      if (was && !cut) now.forEach((p, i) => {
        if (p[3] !== was[i][3]) return;
        const sp = Math.hypot(p[0] - was[i][0], p[1] - was[i][1]) / DT;
        top = Math.max(top, sp);
        turn = Math.max(turn, Math.abs(v.angleDiff(was[i][2], p[2])) / DT);
        if (sp > 0.3 && starts[i] < 0) starts[i] = t;
      });
      was = now;
    }
    const what = `${formation}${skip ? " skipped" : ""}`;
    assert.equal(flow.stage, "line");
    assert.equal(s.playClock, CLOCK_PLANS.standard.lineAt);
    assert.equal(B.through, through, what);
    assert.equal(cuts, through ? 0 : 1);
    assert.ok(through ? dark === 0 : dark < 0.85, "never fully black");
    assert.ok(B.walk <= CLOCK_PLANS.standard.jog + (skip && through ? 0.65 : 0.35));
    assert.equal(B.early > 0, !skip);
    assert.ok(top < (through ? 8.6 : 6), `${what}: peak ${top} yd/s`);
    assert.ok(turn < (B.brisk ? 10 : 9), `${what}: peak turn ${turn} rad/s`);
    const st = starts.filter((t, i) => !B.men[i].qb && t >= 0);
    assert.ok(Math.max(...st) - Math.min(...st) > 0.15, "staggered starts");
    const line = B.men.filter((m) => m.big).map((m) => m.t0);
    assert.ok(Math.max(...line) - Math.min(...line) > 0.3, "the line turns in turn");
    stepBreak(B, B.total);
    assert.ok(B.dip < 0.05);
    for (const m of B.men) if (!m.qb) assert.ok(Math.hypot(m.x - m.x1, m.y - m.y1) < 1e-6 && Math.abs(v.angleDiff(m.face, m.f1)) < 1e-6);
  }
});

const SCRIPT = { lines: [{ kind: "concept", text: "Verts", speak: "Verts", start: 0, end: 0.5 }], seconds: 0.8, speech: "Verts" };

test("skipping once the break is under way carries the same walk on", { skip: !HUDDLE_BREAK_ON }, () => {
  for (const formation of ["gunDoubles", "ucDoubles"]) {
    const run = (at) => {
      const s = make({ formation });
      s.playClock = 30;
      const flow = createFlow(CLOCK_PLANS.standard, SCRIPT), B = createBreak(s, flow.plan.jog), seen = [];
      let skipped = false;
      for (let n = 0; n < 1000; n++) {
        if (!skipped && B.t >= at) { assert.equal(flow.stage, "relay"); skipCall(flow, s); skipped = true; }
        advanceFlow(flow, s, DT);
        if (flow.stage === "line") break;
        const t = breakClock(flow, B);
        if (t >= 0) flow.plan = { ...flow.plan, jog: B.walk + B.owed };
        stepBreak(B, t);
        if (t >= 0) seen.push({ t, dip: B.dip, men: B.men.map((m) => [m.x, m.y, m.face]) });
      }
      assert.equal(flow.stage, "line");
      assert.equal(s.playClock, CLOCK_PLANS.standard.lineAt);
      return { B, seen };
    };
    const whole = run(Infinity), cut = run(0.4);
    assert.equal(cut.B.through, whole.B.through);
    assert.equal(cut.B.cutAt, whole.B.cutAt);
    assert.ok(Math.abs(cut.seen.length - whole.seen.length) <= 2, "takes as long");
    for (let i = 1; i < cut.seen.length; i++) assert.ok(Math.abs(cut.seen[i].t - cut.seen[i - 1].t - DT) < 1e-6, "the clock runs on");
    const a = whole.seen[40].men, b = cut.seen[40].men;
    a.forEach((p, i) => assert.ok(Math.hypot(p[0] - b[i][0], p[1] - b[i][1]) < 1e-6 && Math.abs(v.angleDiff(p[2], b[i][2])) < 1e-6));
  }
});

test("a receiver being watched runs to his spot without jumping ahead", { skip: !HUDDLE_BREAK_ON }, () => {
  for (const early of [BREAK.early, 0]) {
    const s = make({ formation: "gunDoubles" });
    const B = plan(createBreak(s, 1.6, true, 0.785), early);
    assert.ok(B.through);
    const m = B.men.find((q) => !q.whole);
    assert.ok(m, "a receiver has ground to make up");
    let was = null, top = 0;
    for (let t = 0; t <= B.total + DT; t += DT) {
      B.look = Math.PI / 2 - (t > 0.2 ? Math.sign(m.x1 - B.qb.x0) * 0.7 : 0);
      stepBreak(B, t);
      if (was) top = Math.max(top, Math.hypot(m.x - was[0], m.y - was[1]) / DT);
      was = [m.x, m.y];
    }
    assert.ok(!m.hopped && top < 12, `peak ${top} yd/s`);
    assert.ok(Math.hypot(m.x - m.x1, m.y - m.y1) < 1e-6);
  }
});

test("an armed snap says who it waits for and how near it is", () => {
  const s = make({ motion: { type: "across" } });
  assert.ok(s.motionMan, "a motion was called");
  for (let i = 0; i < 60; i++) step(s);
  const W = readWait(createWait(), s);
  assert.equal(W.of, null);
  command(s, { type: "hut" });
  command(s, { type: "hut" });
  readWait(W, s);
  const words = waitWords(s);
  assert.ok(words.startsWith(s.byId[s.motionMan].label) && words.length <= "After motion".length, words);
  const guess = waitLeft(s), t0 = s.t;
  let k = 0;
  while (s.phase === "presnap" && s.t < 15) {
    const t = s.t;
    readWait(W, s);
    assert.ok(W.k >= k);
    k = W.k;
    step(s);
    if (s.phase !== "presnap") assert.ok(Math.abs(t - t0 - guess) < 0.8, `guessed ${guess}, took ${t - t0}`);
  }
  assert.ok(k > 0.9);
  assert.equal(readWait(W, s).of, null);
  assert.equal(waitWords({}), "After motion");
});
