"use strict";

// The All-22 camera's room for the teach tape's panel (qb/fp/js/interface/tape-room.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, file)).href);

// A stage and a panel standing `foot` px over its bottom edge, with a stand-in ResizeObserver.
function scene(w = 1280, h = 720, tall = 185) {
  const box = { w, h, tall, foot: 20, reads: 0 };
  const watchers = [];
  globalThis.ResizeObserver = class {
    constructor(fn) { watchers.push(fn); }
    observe() {}
  };
  const stage = { getBoundingClientRect: () => ({ top: 0, bottom: box.h, height: box.h }) };
  const panel = {
    hidden: false,
    getBoundingClientRect() {
      box.reads++;
      return { top: box.h - box.foot - box.tall, bottom: box.h - box.foot, height: box.tall };
    },
  };
  const resize = (to) => {
    box.tall = to;
    for (const fn of watchers) fn();
  };
  return { box, stage, panel, resize, size: { w, h } };
}

test("the room is the share of the picture the panel covers, measured once", async () => {
  const { createTapeRoom } = await load("qb/fp/js/interface/tape-room.js");
  const { box, stage, panel, size } = scene();
  const room = createTapeRoom(panel, stage);
  assert.equal(room.under(null, size), 0);
  assert.equal(box.reads, 0);
  const tape = {};
  for (let i = 0; i < 120; i++) assert.equal(room.under(tape, size), 205 / 720);
  assert.equal(box.reads, 1, "no layout read on later frames");
  assert.equal(room.under(null, size), 0);
});

test("a shorter caption keeps the room, a taller one adds to it, and the next tape starts over", async () => {
  const { createTapeRoom } = await load("qb/fp/js/interface/tape-room.js");
  const { box, stage, panel, resize, size } = scene();
  const room = createTapeRoom(panel, stage);
  const tape = {};
  room.under(tape, size);
  resize(225);
  assert.equal(room.under(tape, size), 245 / 720);
  resize(145);
  assert.equal(room.under(tape, size), 245 / 720, "the camera does not bob back");
  assert.equal(room.under({}, size), 165 / 720);

  const again = {};
  room.under(again, size);
  resize(300);
  box.h = 900;
  box.tall = 160;
  assert.equal(room.under(again, { w: 1440, h: 900 }), 180 / 900, "a new window size measures afresh");
});

test("a hidden panel, or one at the top of the picture, takes no room", async () => {
  const { createTapeRoom, coveredBy } = await load("qb/fp/js/interface/tape-room.js");
  const { box, stage, panel, size } = scene();
  panel.hidden = true;
  const room = createTapeRoom(panel, stage);
  const tape = {};
  assert.equal(room.under(tape, size), 0);
  panel.hidden = false;
  assert.equal(room.under(tape, size), 205 / 720, "measured once it shows");
  box.foot = 450;
  assert.equal(coveredBy(panel, stage), 0);
});

test("the entrance slide is left out of the measure", async () => {
  const { coveredBy } = await load("qb/fp/js/interface/tape-room.js");
  const { stage, panel } = scene();
  panel.getAnimations = () => [{ playState: "running" }];
  globalThis.getComputedStyle = () => ({ translate: "0px 8px", transform: "none" });
  try {
    assert.equal(coveredBy(panel, stage), 213);
  } finally {
    delete globalThis.getComputedStyle;
  }
});

// Pixels down the picture of a point on the field.
function down(c, h, x, y, z) {
  const dx = x - c.x, dy = y - c.y, dz = z - c.z;
  const cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
  const along = dx * Math.cos(c.yaw) + dy * Math.sin(c.yaw);
  const f = along * cp + dz * sp;
  const u = -along * sp + dz * cp;
  return (h / 2) * (1 - u / f / Math.tan((c.fov * Math.PI) / 360));
}

test("with that room the quarterback stands over the panel at the throw", async () => {
  const { createTapeRoom } = await load("qb/fp/js/interface/tape-room.js");
  const v = await load("qb/fp/js/view.js");
  const los = 24;
  const qb = { id: "qb", x: 26.67, y: los - 8, vx: 0, vy: 0 };
  const s = { phase: "dead", t: 5, los, ballX: 26.67, qb, ball: { x: qb.x, y: qb.y, z: 2 }, byId: { qb }, offense: [qb], defense: [], result: { kind: "complete", yards: 15 } };
  const ds = v.replayViewState(s, { t: 2.8, phase: "live" });
  for (const [w, h] of [[1280, 720], [1366, 650]]) {
    const { stage, panel, size } = scene(w, h);
    const under = createTapeRoom(panel, stage).under({}, size);
    const cam = (u) => {
      const view = Object.assign(v.createView(), { mode: "sky", snapped: true });
      const ctx = { eye: null, qbX: qb.x, qbY: qb.y, look: { yaw: 0, pitch: 0 }, mouseLook: true, ball: [qb.x, qb.y, 2], deadFor: 0, calm: false, glide: true, polish: true, taped: true, lead: 0, softLook: true, aspect: w / h, frame: true, film: null, lift: 0, under: u };
      v.updateView(view, ds, ctx, 1 / 60);
      return v.cameraOf(view, 0, {}, w / h);
    };
    const top = h - 205;
    const c = cam(under);
    assert.ok(down(c, h, qb.x, qb.y, 0) < top, `${w}x${h}: his feet are over the panel`);
    assert.ok(down(c, h, qb.x, los + 30, 2) > 0, `${w}x${h}: a receiver 30 yards deep stays in view`);
  }
});

test("main.js gives the tape its room and leaves the result bar's as it was", () => {
  const main = fs.readFileSync(path.join(ROOT, "qb/fp/js/main.js"), "utf8");
  assert.match(main, /const tapeRoom = createTapeRoom\(tapeCaption, stage\);/);
  assert.match(main, /viewCtx\.under = slab \? clearOf\.bottom \/ Math\.max\(1, picture\.size\.h\) : tapeRoom\.under\(app\.replay, picture\.size\);/);
});
