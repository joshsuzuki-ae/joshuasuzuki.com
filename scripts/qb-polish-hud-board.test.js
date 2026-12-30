"use strict";

// Toasts in First Person keep clear of the stadium's far screen.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, file)).href);

let ready = null;
function mods() {
  ready ||= Promise.all([load("qb/fp/js/hud/live-board.js"), load("qb/fp/js/hud/live-words.js"), load("qb/fp/js/view.js"), load("qb/fp/js/scoreboard/sideline.js"), load("scripts/qb-sim/hud-snaps.mjs")]).then(([B, W, V, S, F]) => ({
    B,
    W,
    V,
    F,
    screens: [S.STANDARD_SCREEN, { at: [26.67, 161.35, 42.73], w: 38, h: 19 }, { at: [26.67, 160, 38], w: 40, h: 20 }],
  }));
  return ready;
}

const VIEWS = [[1920, 1080], [1440, 900], [1280, 720], [1366, 650], [390, 844], [844, 390]];

function hud(w, h) {
  const z = h > 900 && w >= 1400 ? Math.min(1.4, 1 + (h - 900) / 720) : 1;
  const m = (w >= 1000 && h >= 600 ? 24 : 12) * z;
  const gap = 10 * z;
  const score = { name: "score", left: m, top: m, right: m + 213 * z, bottom: m + 32 * z };
  const clock = { name: "clock", left: w - m - 110 * z, top: m, right: w - m, bottom: m + 40 * z };
  const dock = { name: "dock", left: w / 2 - 170 * z, top: h - m - 40 * z, right: w / 2 + 170 * z, bottom: h - m };
  const card = { name: "card", left: m, top: h - m - 184 * z - (w < 900 ? 50 : 0), right: m + 280 * z, bottom: h - m - (w < 900 ? 50 : 0) };
  const top = clock.bottom + gap;
  return { z, gap, strip: m, obstacles: [score, clock, dock, card], bounds: { left: m, top, right: w - m, bottom: h - m } };
}

function cameraAt(V, s, los, yaw, aspect) {
  const view = V.createView();
  const ctx = { eye: [26.67, los - 5, 1.71], qbX: 26.67, qbY: los - 5, look: { yaw, pitch: 0 }, mouseLook: true, ball: [0, 0, 0], deadFor: 0, calm: true, aspect, frame: true };
  V.updateView(view, { ...s, los }, ctx, 1 / 60);
  return V.cameraOf(view, 0, {}, aspect);
}

const box = (spot, w, h) => ({ left: spot.left, top: spot.top, right: spot.left + w, bottom: spot.top + h });

test("the projection matches the game's camera", async () => {
  const { B } = await mods();
  const p = B.projector({ x: 10, y: 20, z: 2, yaw: Math.PI / 2, pitch: 0, roll: 0, fov: 90 }, 800, 600);
  const mid = p(10, 50, 2);
  assert.ok(Math.abs(mid.x - 400) < 1e-6 && Math.abs(mid.y - 300) < 1e-6);
  const corner = p(40, 50, 32);
  assert.ok(Math.abs(corner.x - 700) < 1e-6 && Math.abs(corner.y) < 1e-6, "right is +x and up is up");
  assert.equal(p(10, 0, 2), null);
});

test("the watch reads either renderer's screen and nothing out of view", async () => {
  const { B, screens } = await mods();
  const cam = { x: 26.67, y: 20, z: 1.7, yaw: Math.PI / 2, pitch: -0.07, roll: 0, fov: 64 };
  let pic = {};
  let own = true;
  const watch = B.createBoardWatch({ picture: () => pic, camera: (c) => (own ? Object.assign(c, cam) : null), los: () => 25 });
  const std = watch(1280, 720);
  assert.ok(std.rect.left < 640 && std.rect.right > 640 && std.rect.bottom < std.heads);
  pic = { isNew: true, world: { world: { board: screens[1] } } };
  assert.ok(watch(1280, 720).rect.bottom > std.rect.bottom);
  own = false;
  pic.screen = B.projector(cam, 1280, 720);
  assert.ok(watch(1280, 720).rect);
  assert.equal(B.toastFloor(watch(1280, 720), 720), 720 * 0.6);
  own = true;
  cam.yaw = -Math.PI / 2;
  assert.equal(watch(1280, 720), null);
  pic = { isNew: true, world: { world: null } };
  assert.equal(watch(1280, 720), null);
  pic = null;
  assert.equal(watch(1280, 720), null);
});

test("toasts clear the far screen from every spot on the field at every size", async () => {
  const { B, W, V, F, screens } = await mods();
  const s = F.atLine(F.shippedSnaps(1)[0]);
  let n = 0;
  let centered = 0;
  let desk = 0;
  for (const [vw, vh] of VIEWS) {
    const L = hud(vw, vh);
    for (const screen of screens) {
      for (let los = 5; los <= 108; los += 9) {
        for (const yaw of [-0.6, 0, 0.35]) {
          const p = B.projector(cameraAt(V, s, los, yaw, vw / vh), vw, vh);
          const board = B.boardRect(screen, p, vw, vh);
          if (!board) continue;
          const heads = p(26.67, los + 14, 2.2);
          for (const [tw, th, high] of [[200, 40, false], [560, 44, false], [150, 32, true]]) {
            const floor = B.toastFloor({ heads: heads && heads.y }, vh, L.z, high);
            let w = Math.min(tw * L.z, L.bounds.right - L.bounds.left);
            let h = th * L.z * (tw * L.z > w ? 1.5 : 1);
            const up = high || vh <= 520;
            const y = up ? L.bounds.top : Math.max(L.bounds.top, 134 * L.z, vh * 0.27);
            const ask = { cx: vw / 2, y, bounds: L.bounds, obstacles: L.obstacles, board, gap: L.gap, air: 10 * L.z, strip: L.strip, floor, high: up, view: vh };
            let spot = B.toastSpot({ ...ask, w, h });
            if (!spot && w > 300) {
              // The game wraps it narrower, as here.
              w = 300;
              h = 70;
              spot = B.toastSpot({ ...ask, w, h });
            }
            const what = `${vw}x${vh} los ${los} yaw ${yaw} toast ${tw}`;
            assert.ok(spot, what);
            const r = box(spot, w, h);
            assert.ok(!W.overlaps(r, board, 7 * L.z), `${what} clears the screen`);
            for (const o of L.obstacles) assert.ok(!W.overlaps(r, o), `${what} clears ${o.name}`);
            assert.ok(r.left >= L.bounds.left - 0.5 && r.right <= L.bounds.right + 0.5 && r.top >= L.strip - 0.5 && r.bottom <= L.bounds.bottom + 0.5, `${what} stays in view`);
            n++;
            if (vw >= 1280 && tw === 200) {
              desk++;
              if (Math.abs(spot.left + w / 2 - vw / 2) < 1 && !spot.low) centered++;
            }
          }
        }
      }
    }
  }
  assert.ok(n > 1000);
  assert.ok(centered >= desk * 0.95, `a short call on a desktop stays centered and off the players (${centered}/${desk})`);
});

test("a toast that has to move takes the nearest clear spot, and only when it must", async () => {
  const { B } = await mods();
  const L = hud(1280, 720);
  const ask = { w: 200, h: 40, cx: 640, y: 194, bounds: L.bounds, obstacles: L.obstacles, gap: 10, air: 8, strip: 24, floor: 280, view: 720 };
  const P = hud(844, 390);
  const aside = B.toastSpot({ w: 190, h: 36, cx: 422, y: P.bounds.top, bounds: P.bounds, obstacles: P.obstacles, board: { left: 383, top: 56, right: 475, bottom: 106 }, gap: 10, air: 10, strip: 12, floor: 125, high: true, view: 390 });
  assert.ok(!aside.low && (aside.left >= 485 || aside.left + 190 <= 373), "beside the screen on a short window, off the tags");
  const board = { left: 560, top: 100, right: 720, bottom: 196 };
  const first = B.toastSpot({ ...ask, board });
  assert.equal(first.top, 204, "just under the screen");
  const lower = { ...board, top: 110, bottom: 206 };
  const next = B.toastSpot({ ...ask, board: lower, from: first });
  assert.deepEqual([next.left, next.top], [first.left, 214]);
  assert.equal(B.toastSpot({ ...ask, board: { left: 0, top: 0, right: 1280, bottom: 720 } }), null);

  const d = B.createBoardDodge();
  assert.equal(d.due(false, 0, 0), false);
  assert.equal(d.due(true, 50, 50), true, "at once when just shown");
  assert.equal(d.due(true, 1000, 1000), false, "a glance is waited out");
  assert.equal(d.due(false, 1100, 1100), false);
  assert.equal(d.due(true, 1200, 1200), false);
  assert.equal(d.due(true, 1500, 1500), true);
  assert.equal(d.due(true, 1550, 1550), false);
  assert.equal(d.due(true, 1900, 1900), false, "and it rests after moving");
  assert.equal(d.due(true, 2300, 2300), true);
});

test("the game hands the HUD its camera and checks after it moves", () => {
  const main = fs.readFileSync(path.join(ROOT, "qb/fp/js/main.js"), "utf8");
  assert.match(main, /board: hudLive\.createBoardWatch\(/);
  assert.ok(main.indexOf("liveHud.keepClear()") > main.indexOf("updateView(view, ds, viewCtx"));
});
