// The sideline view fitted to each stadium venue (qb/fp/js/camera/sideline-venue.js).
import test from "node:test";
import assert from "node:assert/strict";
import { sidelineCamera } from "../qb/fp/js/view.js";
import { createSidelineDrift, boardBox, seatOf, frameBoard, SEAT, DRIFT, driftAt } from "../qb/fp/js/camera/sideline.js";
import { VENUE_VIEWS, ANY_VENUE, FIT, venueIn, crownOf, lensFor, postCrosses, standIn, moveIn, moveClear } from "../qb/fp/js/camera/sideline-venue.js";
import { stackTop } from "../qb/fp/js/scoreboard/sideline.js";

const W = 160 / 3;
const BOARD = { at: [W / 2, 160, 38], w: 40, h: 20, facing: [0, -1, 0] };
const KINDS = ["cauldron", "mast", "span", "halo", "open", "heritage"];
const SIZES = [[1920, 1080], [1280, 720], [1366, 650], [1024, 768], [390, 844], [844, 390]];

// A stand-in for the sideline: people along both sides, a coach's stretch
// and the chain crew.
function sideline(los = 40) {
  const out = [];
  for (let y = 8; y <= 92; y += 3) {
    out.push({ x: -4 - (y % 5), y, r: 0.5, h: 2.2 }, { x: W + 4 + (y % 4), y: y + 1, r: 0.5, h: 2.2 });
  }
  for (let y = 31; y <= 69; y += 2) out.push({ x: -2.7, y, r: 0.7, h: 2.2 }, { x: W + 3.5, y, r: 0.7, h: 2.2 });
  out.push({ x: W + 2, y: los, r: 0.5, h: 2.4 }, { x: W + 2, y: los + 10, r: 0.5, h: 2.4 }, { x: -2, y: los + 10, r: 0.5, h: 2.4 });
  return out;
}

const worldOf = (venue, things = sideline(), more = {}) => ({
  board: BOARD,
  parts: { stadium: { venue, board: {}, bowl: { hw: 39.67, hl: 74, depth: 66, top: 55 }, banks: [{ at: [-50, 103, 70] }], ...more } },
  staging: { clear: { things } },
});
const offer = (road, los) => ({ ...sidelineCamera(road, los, {}, 10), x: road ? W - 1.5 : 1.5 });
const gap = (things, c) => Math.min(...things.map((o) => Math.hypot(o.x - c.x, o.y - c.y) - o.r));

function drift(world, from, [w, h], secs = 20, calm = false) {
  const d = createSidelineDrift();
  const key = {};
  const o = { aspect: w / h, height: h, world, calm };
  const rest = d.aim({ ...from }, key, 0, o);
  const cams = [rest];
  for (let i = 0; i < secs * 10; i++) cams.push(d.aim({ ...from }, key, 0.1, { ...o, now: i / 10 }));
  return { d, key, rest, cams };
}

test("each of the six venues has a view of its own, and a stadium without one has none", () => {
  assert.deepEqual(Object.keys(VENUE_VIEWS).sort(), [...KINDS].sort());
  for (const k of KINDS) assert.equal(venueIn(worldOf(k)).view, VENUE_VIEWS[k]);
  assert.equal(new Set(KINDS.map((k) => JSON.stringify(VENUE_VIEWS[k]))).size, 6);
  for (const w of [null, {}, { parts: {} }, { parts: { stadium: { board: {} } } }, { parts: { stadium: { venue: "" } } }]) assert.equal(venueIn(w), null);
  // A venue built later is framed by its rim and light banks.
  const later = venueIn(worldOf("toString"));
  assert.equal(later.view, ANY_VENUE);
  assert.equal(crownOf(later, BOARD), 22);
  assert.equal(crownOf(venueIn({ parts: { stadium: { venue: "later", banks: [null, { at: 3 }] } } }), BOARD), ANY_VENUE.crown);
});

test("the lens puts two elevations at the shares asked for", () => {
  for (const [lo, hi] of [[0.15, 0.45], [0.2, 0.6], [-0.1, 0.3]]) {
    const t = lensFor(lo, hi, 0.385, 0.04);
    const cam = { x: 0, y: 0, z: 0, yaw: Math.PI / 2, pitch: lo - Math.atan(0.23 * t), fov: (Math.atan(t) * 360) / Math.PI };
    assert.ok(Math.abs(seatOf(cam, 1, 0, 100, 100 * Math.tan(lo)).y - 0.385) < 1e-6);
    assert.ok(Math.abs(seatOf(cam, 1, 0, 100, 100 * Math.tan(hi)).y - 0.04) < 1e-6);
  }
});

test("in every venue the screen stays in its band, readable, over the banner and the field", () => {
  for (const k of [...KINDS, "later"]) {
    for (const [w, h] of SIZES) {
      for (const road of [false, true]) {
        for (const los of [3, 25, 45, 70, 95]) {
          const at = `${k} ${w}x${h} ${road ? "road" : "home"} ${los}`;
          const things = sideline(Math.min(los, 88));
          const cam = createSidelineDrift().aim(offer(road, los), {}, 0, { aspect: w / h, height: h, world: worldOf(k, things) });
          assert.ok(Object.values(cam).every(Number.isFinite), at);
          assert.equal(cam.x > W / 2, road, `${at}: keeps its side`);
          assert.ok(cam.x >= 5 && cam.x <= W - 5 && cam.z > 3 && cam.z < 6, `${at}: stands at ${cam.x}, ${cam.z}`);
          assert.ok(gap(things, cam) > 5, `${at}: ${gap(things, cam)} yd from someone`);
          assert.ok(!postCrosses(cam.x, cam.y, cam.z, BOARD), `${at}: a goal post crosses the screen`);
          const b = boardBox(cam, w / h, BOARD);
          assert.ok(b.top >= SEAT.top && Math.abs(b.bottom - SEAT.bottom) < 0.003, `${at}: screen ${b.top}..${b.bottom}`);
          assert.ok(Math.abs((b.left + b.right) / 2 - 0.5) < 0.005, `${at}: centered`);
          assert.ok(b.bottom - b.top > 0.115 && b.bottom - b.top < 0.21, `${at}: fills ${b.bottom - b.top}`);
          assert.ok(b.right - b.left <= FIT.across + 0.02, `${at}: across ${b.right - b.left}`);
          assert.ok(cam.fov >= FIT.tight - 1e-6 && cam.fov <= FIT.widest + 1e-6, `${at}: lens ${cam.fov}`);
          assert.ok(seatOf(cam, w / h, W / 2, 110, 0).y < 0.72, `${at}: turf in view`);
          assert.ok(stackTop({ foot: b.bottom * h, top: 40, bottom: h - 60, height: 120, view: h }) > b.bottom * h, at);
        }
      }
    }
  }
});

test("the view holds more of what crowns and flanks the screen than before", () => {
  for (const k of KINDS) {
    const V = VENUE_VIEWS[k];
    const from = offer(false, 40);
    const was = frameBoard({ ...from }, BOARD, 16 / 9, 720);
    const is = drift(worldOf(k), from, [1280, 720], 0).rest;
    const crown = (c) => seatOf(c, 16 / 9, W / 2, 160, 48 + V.crown).y;
    assert.ok(crown(is) > crown(was) + 0.01 && crown(is) > -0.01, `${k}: crown at ${crown(is)}, was ${crown(was)}`);
    const a = 390 / 844;
    const narrow = drift(worldOf(k), from, [390, 844], 0).rest;
    const seen = (c) => { const b = boardBox(c, a, BOARD); return b.right - b.left; };
    assert.ok(seen(narrow) < seen(frameBoard({ ...from }, BOARD, a, 844)) - 0.05, `${k}: more beside the screen on a phone`);
  }
});

test("the drift glides slowly inward and holds the screen's lower edge", () => {
  for (const k of KINDS) {
    for (const size of [[1280, 720], [390, 844]]) {
      for (const road of [false, true]) {
        const a = size[0] / size[1];
        const things = sideline(40);
        const { rest, cams } = drift(worldOf(k, things), offer(road, 40), size);
        const b0 = boardBox(rest, a, BOARD);
        let far = 0, fast = 0, slip = 0, wander = 0;
        cams.forEach((c, i) => {
          const b = boardBox(c, a, BOARD);
          far = Math.max(far, Math.hypot(c.x - rest.x, c.y - rest.y));
          if (i) fast = Math.max(fast, Math.hypot(c.x - cams[i - 1].x, c.y - cams[i - 1].y) * 10);
          slip = Math.max(slip, Math.abs(b.bottom - b0.bottom));
          wander = Math.max(wander, Math.abs(b.left - b0.left) * a, Math.abs(b.right - b0.right) * a);
          assert.ok(b.bottom <= b0.bottom + 0.002 && b.top >= SEAT.top, `${k}: screen leaves its band`);
          assert.ok(b.bottom - b.top < (b0.bottom - b0.top) * 1.08, `${k}: grows too much`);
          assert.ok(Math.abs(c.x - W / 2) <= Math.abs(rest.x - W / 2) + 1e-9, `${k}: drifts inward`);
          if (i % 10 === 0) assert.ok(gap(things, c) > 5, `${k}: ${gap(things, c)} yd from someone`);
        });
        assert.ok(far > 2.5 && fast < 2.5, `${k}: drifts ${far} yd at up to ${fast} yd/s`);
        assert.ok(slip < 0.012 && wander < 0.03, `${k}: edge slips ${slip}, sides ${wander}`);
      }
    }
  }
});

test("reduced motion holds still, and the same offer gives the same view", () => {
  const world = worldOf("span");
  const { rest, cams } = drift(world, offer(true, 30), [1280, 720], 10, true);
  for (const c of cams) assert.deepEqual(c, rest);
  assert.deepEqual(drift(world, offer(true, 30), [1280, 720], 5).cams, drift(world, offer(true, 30), [1280, 720], 5).cams);
});

test("the spot and the drift go round whatever stands in the way", () => {
  const venue = venueIn(worldOf("mast"));
  const from = offer(false, 40);
  const free = standIn(venue, from, BOARD, []);
  const there = [{ x: free.x, y: free.y, r: 0.5, h: 2 }];
  const moved = standIn(venue, from, BOARD, there);
  assert.ok(gap(there, moved) >= FIT.room);
  const ahead = [{ x: free.x + 1, y: free.y + 6, r: 0.5, h: 2 }];
  assert.notDeepEqual(standIn(venue, from, BOARD, ahead), free);

  const cam = { ...free, yaw: Math.atan2(160 - free.y, W / 2 - free.x) };
  const m = moveIn(venue, cam, BOARD, []);
  const block = [{ x: cam.x + m.mx, y: cam.y + m.my, r: 0.5, h: 2 }];
  assert.ok(!moveClear(block, cam, m.mx, m.my));
  const other = moveIn(venue, cam, BOARD, block);
  assert.ok(moveClear(block, cam, other.mx, other.my));
  assert.ok(!moveClear([], cam, -6, 0), "stays on the field");
  const ring = Array.from({ length: 16 }, (_, i) => ({ x: cam.x + 2.5 * Math.cos(i / 2.5), y: cam.y + 2.5 * Math.sin(i / 2.5), r: 0.5, h: 2 }));
  assert.deepEqual([moveIn(venue, cam, BOARD, ring).mx, moveIn(venue, cam, BOARD, ring).my], [0, 0]);
});

test("without a venue the sideline view is as it was, also after one with a venue", () => {
  const from = offer(false, 40);
  const plain = { board: BOARD, parts: { stadium: { board: {} } }, staging: { clear: null } };
  const fresh = drift(plain, from, [1280, 720], 6);
  assert.deepEqual(fresh.rest, frameBoard({ ...from }, BOARD, 16 / 9, 720));
  const k = driftAt(fresh.d.time);
  assert.ok(Math.abs(fresh.cams.at(-1).z - (from.z + DRIFT.lift * k)) < 1e-9);
  const t = Math.tan((fresh.rest.fov * Math.PI) / 360) * (1 - DRIFT.zoom * k);
  assert.ok(Math.abs(fresh.cams.at(-1).fov - (Math.atan(t) * 360) / Math.PI) < 1e-9);

  const { d, key } = drift(worldOf("halo"), from, [1280, 720], 3);
  d.aim({ ...from }, {}, 0, { aspect: 16 / 9, height: 720, now: 100, world: plain });
  let c;
  for (let i = 0; i < 60; i++) c = d.aim({ ...from }, key, 0.1, { aspect: 16 / 9, height: 720, now: 200 + i / 10, world: plain });
  assert.deepEqual(c, fresh.cams.at(-1));

  // The standard renderer draws from where the page put it.
  const std = sidelineCamera(false, 40, {}, 10);
  assert.deepEqual(createSidelineDrift().aim({ ...std }, {}, 0, { aspect: 16 / 9, height: 720 }), std);
});
