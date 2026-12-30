"use strict";

// The tags over players in first person (qb/fp/js/hud/tags*.js): where they
// go, how steadily they move, and what they say.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, file)).href);
const mods = Promise.all([load("qb/fp/js/hud/tags-layout.js"), load("qb/fp/js/hud/tags-model.js"), load("qb/fp/js/view.js"), load("scripts/qb-sim/hud-snaps.mjs"), load("qb/js/sim/engine.js"), load("qb/js/render/read-colors.js")]).then(([L, M, V, snaps, engine, colors]) => ({ L, M, V, snaps, engine, colors }));

const DT = 1 / 60;
const BOX = { left: 14, top: 14, right: 1426, bottom: 790 };
const HUD = [
  { left: 24, top: 24, right: 260, bottom: 60 },
  { left: 1300, top: 24, right: 1416, bottom: 60 },
  { left: 1150, top: 740, right: 1416, bottom: 780 },
  { left: 600, top: 640, right: 840, bottom: 720 },
];
const tag = (id, x, y, more) => ({ id, x, y, w: 50, h: 28, lift: 12, side: 0, ...more });
const rect = (t, goal = true) => {
  const x = goal ? t.gx : t.cx;
  const y = goal ? t.gy : t.cy;
  return { left: x - t.w / 2, right: x + t.w / 2, top: y - t.h / 2, bottom: y + t.h / 2 };
};
const overlap = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.1;
const inside = (r, box) => r.left >= box.left - 0.1 && r.right <= box.right + 0.1 && r.top >= box.top - 0.1 && r.bottom <= box.bottom + 0.1;
// Motion of a tag beyond what its man did.
const beyond = (d, h) => (d < Math.min(0, h) ? Math.min(0, h) - d : d > Math.max(0, h) ? d - Math.max(0, h) : 0);

function clear(items, box, avoid, what) {
  for (let i = 0; i < items.length; i++) {
    const a = rect(items[i]);
    assert.ok(inside(a, box) && inside(rect(items[i], false), box), `${what}: ${items[i].id} inside bounds`);
    for (const r of avoid) assert.ok(!overlap(a, r), `${what}: ${items[i].id} clear of the HUD`);
    for (let j = i + 1; j < items.length; j++) assert.ok(!overlap(a, rect(items[j])), `${what}: ${items[i].id} clear of ${items[j].id}`);
  }
}

function seeded(n) {
  let s = n;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

test("a lone tag rests just over its man's helmet", async () => {
  const { L, M } = await mods;
  const lay = L.createTagLayout();
  const [t] = L.layoutTags(lay, [tag("a", 700, 400)], BOX, HUD, DT);
  assert.equal(t.cx, 700);
  assert.equal(t.cy + t.h / 2, 400 - 12);
  const l = M.leaderOf(t, 1);
  assert.equal(l.line, false);
  assert.equal(l.tip, 0);
});

test("crowded tags never overlap, leave the picture or cover the HUD", async () => {
  const { L } = await mods;
  const rnd = seeded(7);
  const spots = [[700, 400], [20, 30], [1420, 780], [720, 700], [150, 70], [720, 20]];
  for (const [x, y] of spots) {
    for (let n = 0; n < 12; n++) {
      const lay = L.createTagLayout();
      const items = Array.from({ length: 6 }, (_, i) => tag(`t${i}`, x + (rnd() - 0.5) * 60, y + (rnd() - 0.5) * 30, { w: 30 + rnd() * 60 }));
      if (n % 3 === 0) items[5].side = -1;
      if (n % 4 === 0) items[4].side = 1;
      L.layoutTags(lay, items, BOX, HUD, DT, { level: 300 });
      clear(items, BOX, HUD, `at ${x},${y}`);
    }
  }
  // A phone held upright, five big chips on one spot.
  const box = { left: 10, top: 70, right: 380, bottom: 760 };
  const items = Array.from({ length: 5 }, (_, i) => tag(`p${i}`, 195, 400, { w: 64, h: 40, side: i > 2 ? -1 : 0 }));
  L.layoutTags(L.createTagLayout(), items, box, [], DT, { gap: 12, edgeGap: 12, sticky: true, level: 380 });
  clear(items, box, [], "phone");
});

test("tags move with the picture exactly and ease aside at a capped speed", async () => {
  const { L } = await mods;
  const lay = L.createTagLayout();
  const items = [tag("a", 400, 400), tag("b", 800, 400)];
  const most = L.LAYOUT.hurry * DT + 1e-6;
  let prev = null;
  let lifted = 0;
  for (let f = 0; f < 300; f++) {
    items[0].x = 400 + f * 3;
    items[1].x = 800 - f * 3;
    items[0].y = items[1].y = 400 + Math.sin(f / 20) * 30;
    L.layoutTags(lay, items, BOX, [], f ? DT : Infinity);
    clear(items, BOX, [], `frame ${f}`);
    assert.equal(items[0].cx, items[0].x);
    assert.equal(items[0].cy, items[0].gy);
    const b = items[1];
    if (prev) assert.ok(Math.hypot(beyond(b.cx - prev.cx, b.x - prev.x), beyond(b.cy - prev.cy, b.y - prev.y)) <= most, `frame ${f} moves gently`);
    lifted = Math.max(lifted, b.y - b.lift - b.h / 2 - b.cy);
    prev = { ...b };
  }
  assert.ok(lifted > 20, "the second tag stepped over the first");
  assert.equal(items[1].cy, items[1].y - 26, "and came home");
});

test("two tags meeting keep the order their men had", async () => {
  const { L } = await mods;
  const lay = L.createTagLayout();
  const items = [tag("a", 400, 390), tag("b", 800, 400)];
  let met = false;
  for (let f = 0; f < 200; f++) {
    items[0].x = 400 + f * 2.5;
    items[1].x = 800 - f * 2.5;
    L.layoutTags(lay, items, BOX, [], f ? DT : Infinity);
    clear(items, BOX, [], `frame ${f}`);
    assert.ok(items[0].cy < items[1].cy, `frame ${f}: the higher stays higher`);
    assert.equal(items[1].cy, 400 - 26, "and the lower stays over his helmet");
    if (items[0].gy < 390 - 40) met = true;
  }
  assert.ok(met, "the higher stepped over");
  // One coming into view makes room for those already there.
  const l2 = L.createTagLayout();
  const there = tag("late", 700, 400);
  L.layoutTags(l2, [there], BOX, [], Infinity);
  const both = [tag("early", 705, 400), there];
  for (let f = 0; f < 30; f++) {
    L.layoutTags(l2, both, BOX, [], DT);
    clear(both, BOX, [], "arrival");
    assert.equal(there.cy, 374);
  }
});

// A phone held sideways, its chips placed by their centers.
const WIDE = { left: 12, top: 64, right: 832, bottom: 324 };
const TALL = { left: 12, top: 70, right: 378, bottom: 760 };
const THUMB = { level: 145, above: true, sticky: true, gap: 12, edgeGap: 12 };
const chip = (id, x, cy, more) => tag(id, x, cy + 28, { w: 54, h: 32, ...more });
const covered = (a, b) => Math.max(0, (a.w + b.w) / 2 - Math.abs(a.cx - b.cx)) * Math.max(0, (a.h + b.h) / 2 - Math.abs(a.cy - b.cy));
const home = (t) => Math.hypot(t.cx - t.x, t.cy - (t.y - t.lift - t.h / 2));

// One frame of touch chips: none drawn over another, and each either eases
// or is handed off straight to its place.
function touchFrame(L, lay, items, box, avoid, opts, what) {
  const was = items.map((t) => ({ ...t }));
  L.layoutTags(lay, items, box, avoid, DT, opts);
  clear(items, box, avoid, what);
  items.forEach((t, i) => {
    const q = was[i];
    for (let j = i + 1; j < items.length; j++) assert.equal(covered(t, items[j]), 0, `${what}: ${t.id} drawn clear of ${items[j].id}`);
    if (t.hop !== q.hop) assert.ok(Math.hypot(t.cx - t.gx, t.cy - t.gy) < 0.01, `${what}: ${t.id} handed off to its place`);
    else assert.ok(Math.hypot(beyond(t.cx - q.cx, t.x - q.x), beyond(t.cy - q.cy, t.y - q.y)) <= L.LAYOUT.slide * DT + 0.5, `${what}: ${t.id} eases`);
  });
}

test("a chip eases a short way to an edge and is handed off a long way", async () => {
  const { L } = await mods;
  const lay = L.createTagLayout();
  const items = [chip("far", 0, 0, { side: -1, near: 2 }), chip("mid", 0, 0, { side: -1, near: 1.2 }), chip("a", 60, 374)];
  const opts = { ...THUMB, level: 374 };
  L.layoutTags(lay, items, TALL, [], Infinity, opts);
  assert.ok(items[1].cy < 374 - 60 && items[1].cy > 374 - 130, "on an upright phone the column waits above the row");
  assert.ok(items[0].cy < items[1].cy, "the nearer man lowest");
  assert.equal(home(items[2]), 0, "which leaves the row to the man in view");
  const a = items[2];
  for (const side of [-1, 1, 0, 1, 0]) {
    const was = a.side;
    const hops = a.hop;
    a.side = side;
    touchFrame(L, lay, items, TALL, [], opts, "changing sides");
    if (was && side) assert.equal(a.hop, hops + 1, "from one edge to the other at once");
    for (let f = 0; f < 30; f++) touchFrame(L, lay, items, TALL, [], opts, "settling");
    assert.ok(Math.hypot(a.cx - a.gx, a.cy - a.gy) < 0.01, "and arrives");
  }
  const l2 = L.createTagLayout();
  const b = chip("b", 70, 150);
  L.layoutTags(l2, [b], WIDE, [], Infinity, THUMB);
  for (const side of [-1, 0]) {
    b.side = side;
    touchFrame(L, l2, [b], WIDE, [], THUMB, "short way");
    assert.ok(Math.hypot(b.cx - b.gx, b.cy - b.gy) > 10, "a short way eases");
    for (let f = 0; f < 30; f++) touchFrame(L, l2, [b], WIDE, [], THUMB, "short way");
    assert.equal(b.hop, 0);
  }
});

test("a raised column waits together under a caption and goes back up after", async () => {
  const { L } = await mods;
  const lay = L.createTagLayout();
  const opts = { ...THUMB, level: 367 };
  const radio = [{ left: 23, top: 169, right: 368, bottom: 295 }];
  const items = [0, 1, 2].map((i) => chip(`c${i}`, 0, 0, { w: 70, side: -1, near: 1 + i * 0.1 }));
  L.layoutTags(lay, items, TALL, radio, Infinity, opts);
  clear(items, TALL, radio, "under the caption");
  for (const t of items) assert.ok(t.cy > 295 && t.cy < 430, `${t.id} waits just under the caption`);
  for (let f = 0; f < 40; f++) touchFrame(L, lay, items, TALL, [], opts, `frame ${f}`);
  for (const t of items) assert.ok(t.cy < 280, `${t.id} is back above the row`);
});

test("two chips leaving an edge together keep their order", async () => {
  const { L } = await mods;
  const box = { left: 10, top: 70, right: 380, bottom: 760 };
  const lay = L.createTagLayout();
  const opts = { level: 374, above: true, sticky: true, gap: 12, edgeGap: 12 };
  const items = [tag("a", 130, 400, { side: -1, near: 2 }), tag("b", 135, 400, { side: -1, near: 1.2 })];
  L.layoutTags(lay, items, box, [], Infinity, opts);
  assert.ok(items[0].cy < items[1].cy);
  for (const t of items) t.side = 0;
  for (let f = 0; f < 60; f++) {
    L.layoutTags(lay, items, box, [], DT, opts);
    clear(items, box, [], "leaving together");
    assert.ok(items[0].cy < items[1].cy, `frame ${f}: the upper chip stays above`);
  }
});

test("chips trading places at an edge pass clear of each other", async () => {
  const { L } = await mods;
  const lay = L.createTagLayout();
  const z = chip("z", 0, 0, { side: -1, near: 2 });
  const h = chip("h", 58, 141, { side: -1, near: 1.5 });
  const rb = chip("rb", 60, 188, { w: 62 });
  const items = [z, h, rb];
  L.layoutTags(lay, items, WIDE, [], Infinity, THUMB);
  for (let f = 0; f < 170; f++) {
    // H comes in and waits beside the column while the back drops out below
    // him; then the back comes back in just as H leaves.
    if (f === 5) h.side = 0;
    if (f === 12) rb.side = -1;
    if (f >= 80) h.x = Math.max(30, 58 - (f - 80));
    if (f >= 100) {
      rb.side = 0;
      rb.x = 57 + (f - 100) * 2;
      rb.y = 116 + 28 + (f - 100) * 0.3;
    }
    if (f === 115) h.side = -1;
    touchFrame(L, lay, items, WIDE, [], THUMB, `frame ${f}`);
    if (f === 60) assert.equal(rb.cy, 145, "the back takes the place H left");
    if (f >= 100) assert.ok(rb.gy <= rb.y - 28 + 1, `frame ${f}: the back is not sent below his man`);
  }
  assert.ok(home(rb) < 3, "and comes home once clear");
});

test("a chip joining a column leaves the chip in it alone", async () => {
  const { L } = await mods;
  const lay = L.createTagLayout();
  const a = chip("a", 0, 0, { side: -1 });
  const c = chip("c", 150, 200);
  const items = [a, c];
  const opts = { ...THUMB, level: 190 };
  L.layoutTags(lay, items, WIDE, [], Infinity, opts);
  assert.equal(a.cy, 190);
  c.side = -1;
  for (let f = 0; f < 60; f++) {
    touchFrame(L, lay, items, WIDE, [], opts, `frame ${f}`);
    assert.equal(a.cy, 190, `frame ${f}: the chip there stays`);
    assert.ok(c.gy < a.gy, `frame ${f}: the newcomer joins above`);
  }
});

test("a chip with another in its way is handed off past it", async () => {
  const { L } = await mods;
  for (const off of [-12, 0, 12]) {
    const lay = L.createTagLayout();
    const still = chip("still", 220, 180);
    const a = chip("a", 420, 180 + off);
    const items = [still, a];
    const opts = { ...THUMB, level: 180 + off };
    L.layoutTags(lay, items, WIDE, [], Infinity, opts);
    for (const side of [-1, 0]) {
      const hops = a.hop;
      a.side = side;
      touchFrame(L, lay, items, WIDE, [], opts, "handoff");
      assert.equal(a.hop, hops + 1, "handed off at once");
      for (let f = 0; f < 30; f++) touchFrame(L, lay, items, WIDE, [], opts, `frame ${f}`);
      assert.equal(home(still), 0, "the other chip stays put");
    }
  }
});

test("a crowd of chips on a sideways phone stays off the players", async () => {
  const { L } = await mods;
  for (const x of [60, 100, 150, 300, 780]) {
    const items = [chip("a", x, 145), chip("b", x + 5, 145), chip("c", x + 10, 147), chip("d", x, 143)];
    L.layoutTags(L.createTagLayout(), items, WIDE, [], Infinity, THUMB);
    clear(items, WIDE, [], `crowd at ${x}`);
    const below = items.filter((t) => t.gy > t.y - 28 + 14);
    assert.ok(below.length <= 1, `crowd at ${x}: at most one chip below`);
    for (const t of below) assert.ok(t.gy < t.y - 28 + 60, `crowd at ${x}: and only one row down`);
  }
  // Two men crossing: one steps over the other.
  const lay = L.createTagLayout();
  const items = [chip("a", 250, 145), chip("b", 550, 145)];
  L.layoutTags(lay, items, WIDE, [], Infinity, THUMB);
  let over = 0;
  for (let f = 0; f < 150; f++) {
    items[0].x += 2;
    items[1].x -= 2;
    touchFrame(L, lay, items, WIDE, [], THUMB, `frame ${f}`);
    for (const t of items) {
      assert.ok(t.cy <= 146, `frame ${f}: ${t.id} stays above his man`);
      over = Math.max(over, 145 - t.cy);
    }
  }
  assert.ok(over > 30, "one stepped over");
  for (const t of items) assert.ok(home(t) < 1, "and both are home");
});

test("a tag under a panel that opens leaves at once", async () => {
  const { L } = await mods;
  const drawer = [{ left: 250, top: 60, right: 600, bottom: 200 }];
  for (const opts of [THUMB, {}]) {
    const lay = L.createTagLayout();
    const t = tag("mike", 420, 150, { w: 60, h: 26 });
    L.layoutTags(lay, [t], WIDE, [], Infinity, opts);
    L.layoutTags(lay, [t], WIDE, [], DT, opts);
    L.layoutTags(lay, [t], WIDE, drawer, DT, opts);
    clear([t], WIDE, drawer, "beside the drawer");
    assert.ok(!overlap(rect(t, false), drawer[0]), "drawn clear of it in the same frame");
    for (let f = 0; f < 90; f++) L.layoutTags(lay, [t], WIDE, [], DT, opts);
    assert.ok(home(t) < 0.5, "and home again once it closes");
  }
});

test("a chip held beside a caption stays flush with it and is not handed off", async () => {
  const { L } = await mods;
  const radio = [{ left: 262, top: 66, right: 595, bottom: 181 }];
  for (const hold of [false, true]) {
    for (const [x, cy, vx, vy] of [[200, 140, 3, 0], [660, 140, -3, 0], [420, 240, 0, -3]]) {
      const lay = L.createTagLayout();
      const t = chip("a", x, cy);
      L.layoutTags(lay, [t], WIDE, radio, Infinity, THUMB);
      t.hold = hold;
      let still = 0;
      for (let f = 0; f < 30; f++) {
        const was = { ...t };
        t.x += vx;
        t.y += vy;
        touchFrame(L, lay, [t], WIDE, radio, THUMB, `frame ${f}`);
        assert.ok(!overlap(rect(t, false), radio[0]), `frame ${f}: drawn clear of the caption`);
        if (home(t) > 5 && Math.hypot(t.cx - was.cx, t.cy - was.cy) < 0.01) still++;
      }
      assert.equal(t.hop, 0, "no handoff while held beside it");
      assert.ok(still > 8, `it rests flush with the caption (${still} frames)`);
      // The caption edging over it moves it aside without a handoff.
      const r = radio[0];
      const wider = [{ left: r.left - (vx > 0 ? 14 : 0), top: r.top, right: r.right + (vx < 0 ? 14 : 0), bottom: r.bottom + (vy < 0 ? 14 : 0) }];
      L.layoutTags(lay, [t], WIDE, wider, DT, THUMB);
      assert.equal(t.hop, 0, "a small correction is no handoff");
      assert.ok(Math.hypot(t.cx - t.gx, t.cy - t.gy) < 0.01 && !overlap(rect(t, false), wider[0]), "and is made at once");
    }
  }
  // A long way out from under a panel is still a handoff.
  const lay = L.createTagLayout();
  const t = chip("b", 420, 120);
  const panel = [{ left: 250, top: 60, right: 600, bottom: 200 }];
  L.layoutTags(lay, [t], WIDE, [], Infinity, THUMB);
  L.layoutTags(lay, [t], WIDE, [], DT, THUMB);
  L.layoutTags(lay, [t], WIDE, panel, DT, THUMB);
  assert.equal(t.hop, 1);
});

test("leader lines keep out from behind other tags", async () => {
  const { M } = await mods;
  const at = (id, x, y, cx, cy) => ({ id, x, y, cx, cy, w: 54, h: 32, lift: 12, side: 0 });
  const crosses = (l, u) => {
    if (!l.line) return false;
    for (let i = 0; i <= 50; i++) {
      const x = l.x + (Math.cos(l.angle) * l.len * i) / 50;
      const y = l.y + (Math.sin(l.angle) * l.len * i) / 50;
      if (Math.abs(x - u.cx) < u.w / 2 && Math.abs(y - u.cy) < u.h / 2) return true;
    }
    return false;
  };
  const top = at("top", 300, 200, 300, 128);
  const low = at("low", 300, 200, 300, 172);
  assert.ok(crosses(M.leaderOf(top, 1), low), "straight down it would cross");
  const l = M.leaderOf(top, 1, {}, [low, top]);
  assert.ok(!crosses(l, low), "it stops short");
  assert.ok(l.line && l.len > 8, "still pointing the way");
  // With a way around, it takes that.
  const aside = at("aside", 330, 220, 300, 128);
  const near = at("near", 340, 220, 352, 172);
  const r = M.leaderOf(aside, 1, {}, [near, aside]);
  assert.ok(r.line && !crosses(r, near));
  assert.ok(Math.abs(r.x + Math.cos(r.angle) * r.len - 330) < 0.01, "and reaches its man");
  // A clear line is left as it was.
  assert.deepEqual(M.leaderOf(top, 1, {}, [top, at("far", 600, 200, 600, 172)]), M.leaderOf(top, 1));
});

test("a tag on the edge of a conflict does not oscillate", async () => {
  const { L } = await mods;
  const lay = L.createTagLayout();
  const items = [tag("a", 600, 400), tag("b", 700, 400)];
  L.layoutTags(lay, items, BOX, [], Infinity);
  let changes = 0;
  let away = false;
  const run = (n, at) => {
    for (let f = 0; f < n; f++) {
      items[1].x = at(f);
      items[1].y = 400 + (f % 2 ? 1.5 : -1.5);
      L.layoutTags(lay, items, BOX, [], DT);
      const now = Math.hypot(items[1].gx - items[1].x, items[1].gy - (items[1].y - 26)) > 1;
      if (now !== away) changes++;
      away = now;
    }
  };
  run(40, (f) => 700 - f * 1.2);
  run(240, (f) => 656 + Math.sin(f / 3) * 6);
  assert.equal(changes, 1, "one move aside, then it stays");
  run(90, () => 760);
  assert.equal(changes, 2, "and one move home");
  // Two men level with each other keep their order.
  const two = [tag("a", 600, 400), tag("b", 610, 400)];
  const l2 = L.createTagLayout();
  for (let f = 0; f < 200; f++) {
    two[1].y = 400 + Math.sin(f / 5) * 8;
    two[1].x = 600 + Math.sin(f / 9) * 15;
    L.layoutTags(l2, two, BOX, [], f ? DT : Infinity);
    assert.ok(two[1].gy < two[0].gy, "the later read stays above");
  }
});

test("a tag forgets the way it went once nothing is left in it", async () => {
  const { L } = await mods;
  const box = { left: 12, top: 64, right: 832, bottom: 324 };
  const lay = L.createTagLayout();
  const t = tag("mike", 420, 150, { w: 60, h: 26 });
  const drawer = [{ left: 250, top: 60, right: 600, bottom: 200 }];
  for (let f = 0; f < 60; f++) L.layoutTags(lay, [t], box, drawer, f ? DT : Infinity);
  clear([t], box, drawer, "beside the drawer");
  for (let f = 0; f < 60; f++) L.layoutTags(lay, [t], box, [], DT);
  assert.equal(t.cx, 420);
  assert.equal(t.cy, 150 - 25);
  assert.equal(lay.tags.get("mike").way, 0, "and starts afresh next time");
});

test("edge cues and dimming hold steady", async () => {
  const { L } = await mods;
  let side = 0;
  let held = 1;
  let flips = 0;
  for (let f = 0; f < 300; f++) {
    const x = f < 30 ? 60 - f * 2.2 : 14 + Math.sin(f / 4) * 16;
    const next = L.edgeOf(side, held, { x, y: 400 }, 0.8, 1440, 900, x >= 18);
    if (next !== side) {
      flips++;
      held = 0;
    } else held += DT;
    side = next;
  }
  assert.equal(flips, 1);
  assert.equal(side, -1);
  assert.equal(L.edgeOf(-1, 1, null, -3, 1440, 900, false), -1, "right behind him a man keeps his side");
  assert.equal(L.edgeOf(-1, 0, { x: 700, y: 400 }, 0, 1440, 900, true), 0, "well inside he is back at once");

  const S = {};
  let last = L.steady(S, false, DT);
  let at = -9;
  let n = 0;
  const rnd = seeded(3);
  for (let f = 0; f < 1200; f++) {
    const raw = f % 240 < 120 ? rnd() < 0.8 : rnd() < 0.2;
    const v = L.steady(S, raw, DT);
    if (v !== last) {
      assert.ok(f * DT - at >= 0.6, "no quick dim and bright");
      at = f * DT;
      last = v;
      n++;
    }
  }
  assert.ok(n > 0 && n <= 12);
});

test("the hold prompt sits beside its tag, clear of the others", async () => {
  const { L } = await mods;
  const lay = L.createTagLayout();
  const items = [tag("a", 700, 400), tag("b", 705, 400), tag("c", 770, 400)];
  L.layoutTags(lay, items, BOX, HUD, Infinity);
  const p = L.besideTag(lay, items[0], 90, 24, BOX, 8);
  const r = rect({ gx: p.x, gy: p.y, w: 90, h: 24 });
  assert.ok(inside(r, BOX));
  for (const t of items) assert.ok(!overlap(r, rect(t)));
});

function projector(c, w, h) {
  return (x, y, z) => {
    const cp = Math.cos(c.pitch);
    const sp = Math.sin(c.pitch);
    const cy = Math.cos(c.yaw);
    const sy = Math.sin(c.yaw);
    const dx = x - c.x;
    const dy = y - c.y;
    const dz = z - c.z;
    const d = dx * cy * cp + dy * sy * cp + dz * sp;
    if (d < 0.06) return null;
    const r = dx * sy - dy * cy;
    const u = -dx * cy * sp - dy * sy * sp + dz * cp;
    const t = Math.tan((c.fov * Math.PI) / 360);
    return { x: ((r / d / (t * (w / h))) * 0.5 + 0.5) * w, y: (0.5 - (u / d / t) * 0.5) * h, depth: d };
  };
}

// One frame the way main.js builds it.
function frame(M, V, B, f) {
  M.beginFrame(B, f);
  if (M.chipsUp(B)) {
    for (const r of M.roster(f.s, B.list)) {
      const at = f.players.get(r.id);
      const pt = M.crownOf(B, r.id);
      M.addChip(B, r, at, pt, f.sky || V.inVisionCone(f.cam.yaw, f.cam.x, f.cam.y, at.head[0], at.head[1], pt, f.w, f.h), false);
    }
  }
  M.addThrown(B);
  M.addLineMarks(B);
  return M.endFrame(B);
}
const playersOf = (s, map = new Map()) => {
  for (const p of [...s.offense, ...s.defense]) map.set(p.id, { head: [p.x, p.y, 2.02] });
  return map;
};

test("over real snaps tags stay clear, inside and calm in every view", async () => {
  const { L, M, V, snaps, engine } = await mods;
  const { TOUCH } = await load("qb/fp/js/hud/tags-touch.js");
  const views = [
    { w: 1440, h: 900, sky: false, touch: false, scale: 1, avoid: HUD.slice(0, 3) },
    { w: 1920, h: 1080, sky: true, touch: false, scale: 1.25, avoid: [] },
    { w: 390, h: 844, sky: false, touch: true, scale: 1, avoid: [{ left: 20, top: 640, right: 130, bottom: 750 }] },
    { w: 844, h: 390, sky: false, touch: true, scale: 1, avoid: [] },
    { w: 390, h: 844, sky: true, touch: true, scale: 1, avoid: [] },
  ];
  let seen = 0;
  let cues = 0;
  let hops = 0;
  let shoves = 0;
  snaps.shippedSnaps(10).forEach((sn, i) => {
    const vw = views[i % views.length];
    const s = snaps.snapBall(snaps.atLine(sn));
    const view = V.createView();
    view.mode = vw.sky ? "sky" : "helmet";
    const look = { yaw: 0, pitch: 0 };
    const ctx = { qbX: s.qb.x, qbY: s.qb.y, look, mouseLook: true, ball: [0, 0, 0], aspect: vw.w / vw.h, frame: true, glide: true };
    const cam = {};
    const B = M.createBoard();
    const f = { ...vw, s, players: new Map(), screen: projector(cam, vw.w, vw.h), cam, now: 0, clear: { left: 12, right: 12, top: 56, bottom: 56 }, aim: null, hold: null, pill: null, canPass: true };
    let prev = new Map();
    for (let n = 0; n < 150 && s.phase === "live"; n++) {
      engine.step(s);
      look.yaw = 0.8 * Math.sin(s.t * 2);
      ctx.qbX = s.qb.x;
      ctx.qbY = s.qb.y;
      V.updateView(view, s, ctx, DT);
      V.cameraOf(view, s.t, cam, vw.w / vw.h);
      playersOf(s, f.players);
      f.now = n * DT * 1000;
      f.canPass = s.phase === "live" && s.ball.state === "held" && !s.noPass && !s.qbRunner;
      const items = frame(M, V, B, f);
      clear(items, B.box, vw.avoid, `${s.concept} ${vw.w}x${vw.h} frame ${n}`);
      const now = new Map();
      for (const t of items) {
        seen++;
        if (t.side) cues++;
        const q = prev.get(t.id);
        if (vw.touch) {
          for (const u of items) if (u !== t) assert.equal(covered(t, u), 0, `${t.id} drawn over ${u.id}`);
          if (q && t.hop !== q.hop) {
            hops++;
            assert.ok(Math.hypot(t.cx - t.gx, t.cy - t.gy) < 0.01, `${t.id} handed off to its place`);
            now.set(t.id, { x: t.x, y: t.y, cx: t.cx, cy: t.cy, side: t.side, hop: t.hop });
            continue;
          }
        }
        if (q && !q.side && !t.side) {
          const j = Math.hypot(beyond(t.cx - q.cx, t.x - q.x), beyond(t.cy - q.cy, t.y - q.y));
          const most = (vw.touch ? L.LAYOUT.slide : L.LAYOUT.hurry) * B.k * DT + 0.5;
          // A touch chip may now and then be shoved clear of another in the same frame it eases.
          const shoved = vw.touch && j > most;
          if (shoved) shoves++;
          assert.ok(j <= (shoved ? TOUCH.hurry * DT + TOUCH.push + 0.5 : most), `${t.id} jumped ${j.toFixed(1)}px`);
        } else if (q && t.glide) {
          const j = Math.hypot(t.cx - q.cx, t.cy - q.cy);
          assert.ok(j <= L.LAYOUT.slide * B.k * DT + 0.5, `${t.id} jumped ${j.toFixed(1)}px at the edge`);
        }
        now.set(t.id, { x: t.x, y: t.y, cx: t.cx, cy: t.cy, side: t.side, hop: t.hop });
      }
      prev = now;
    }
  });
  assert.ok(seen > 1000 && cues > 0, `tags were shown (${seen}, ${cues} at an edge)`);
  assert.ok(hops < 40, `handoffs stay rare (${hops})`);
  assert.ok(shoves < 5, `long shoves stay rare (${shoves})`);
});

test("what tags say holds up over hundreds of snaps", async () => {
  const { M, V, snaps, engine, colors } = await mods;
  const ok = (t) => assert.ok(typeof t === "string" && t.trim() === t && t && !snaps.BROKEN.test(t), `clean text: "${t}"`);
  let n = 0;
  let shots = 0;
  for (const sn of snaps.shippedSnaps(240)) {
    const s = snaps.atLine(sn);
    n++;
    for (const l of M.lineMarks(s, false)) {
      ok(l.text);
      assert.ok(s.byId[l.id]);
    }
    assert.equal(M.lineMarks(s, true).length, 0);
    const list = M.roster(s).map((r) => ({ ...r }));
    assert.equal(new Set(list.map((r) => r.id)).size, list.length);
    assert.equal(list.length, s.offense.filter((p) => V.eligible(s, p)).length);
    for (const r of list) {
      ok(r.label);
      ok(M.chipName(r.label, r.readTag));
      const read = s.reads.find((x) => x.id === r.id);
      if (read) {
        assert.equal(r.readTag, String(read.n));
        assert.equal(r.color, colors.readColor(read.n));
      }
      for (const z of Object.values(M.SIZES)) assert.ok(M.chipWidth(z, r.label, r.readTag, true) <= 110);
    }
    if (n % 12 || !list.length) continue;
    snaps.snapBall(s);
    for (let k = 0; k < 90; k++) engine.step(s);
    const kind = n % 24 ? "lob" : "bullet";
    const id = list[0].id;
    const pill = { id, kind, until: 950 };
    assert.equal(M.thrown(s, pill, 0), null, "nothing before a throw is taken");
    if (!engine.command(s, { type: "throw", id, throwType: kind })) continue;
    const cam = { x: s.qb.x, y: s.qb.y, z: 1.8, yaw: Math.PI / 2, pitch: 0, fov: 70 };
    const B = M.createBoard();
    const f = { s, players: playersOf(s), screen: projector(cam, 1280, 720), cam, w: 1280, h: 720, now: 10, sky: false, touch: false, scale: 1, avoid: [], pill, canPass: s.phase === "live" };
    const items = frame(M, V, B, f);
    const shot = items.find((t) => t.kind === "thrown");
    assert.ok(shot, "the throw shows");
    assert.equal(shot.text, `${list[0].label} ${kind.toUpperCase()}`);
    ok(shot.text);
    assert.ok(!items.some((t) => t.kind === "chip"), "and no chip under it");
    shots++;
  }
  assert.ok(n >= 200 && shots > 5);
  for (const lob of [true, false]) for (const touch of [true, false]) ok(M.holdWords(lob, touch).word);
});

test("tucked tags go quickly and a held one stays", async () => {
  const { M, V, snaps, engine } = await mods;
  const s = snaps.shippedSnaps(20).map((sn) => snaps.snapBall(snaps.atLine(sn))).find((x) => M.roster(x).length > 1 && !x.noPass);
  const cam = { x: s.qb.x, y: s.qb.y, z: 1.8, yaw: Math.PI / 2, pitch: 0, fov: 70 };
  const B = M.createBoard();
  const f = { s, players: playersOf(s), screen: projector(cam, 1280, 720), cam, w: 1280, h: 720, now: 0, sky: false, touch: true, scale: 1, avoid: [], canPass: true };
  const id = M.roster(s)[0].id;
  f.hold = { id, lob: true };
  f.aim = id;
  let items = frame(M, V, B, f);
  assert.match(items[0].cls, /^fp-mark fp-target\b.* on\b.* holding lob/);
  assert.equal(B.prompt.text, "LOB LET GO");
  f.aim = items[1].id;
  f.now = 8;
  items = frame(M, V, B, f);
  assert.deepEqual(items.filter((t) => t.on).map((t) => t.id), [id], "only the held chip is lit");
  for (let k = 0; k < 120 && !s.tucked; k++) {
    engine.step(s);
    engine.command(s, { type: "run", decidedAt: s.t });
  }
  assert.ok(s.tucked);
  f.now = 16;
  items = frame(M, V, B, f).filter((t) => t.kind === "chip");
  assert.ok(items.slice(1).every((t) => t.tucked && /\btucked\b/.test(t.cls)));
  f.now = 16 + M.TUCK_FADE * 1000 + 10;
  assert.deepEqual(frame(M, V, B, f).filter((t) => t.kind === "chip").map((t) => t.id), [id]);
  f.hold = null;
  f.now += 16;
  assert.equal(frame(M, V, B, f).filter((t) => t.kind === "chip").length, 0);
});

test("a back swaying across the edge nearby does not blink in and out", async () => {
  const { M, V } = await mods;
  const cam = { x: 0, y: 0, z: 1.8, yaw: Math.PI / 2, pitch: 0, fov: 66 };
  const s = { phase: "live", byId: {}, reads: [], offense: [], drop: {}, ball: { state: "held" } };
  const at = { head: [0, 0, 1.8] };
  const f = { s, players: new Map([["rb", at]]), screen: projector(cam, 1440, 900), cam, w: 1440, h: 900, now: 0, sky: false, touch: false, scale: 1, avoid: [], canPass: true };
  const B = M.createBoard();
  const r = { id: "rb", label: "RB", readTag: "4", color: "" };
  // `x` is where his helmet falls across the picture, two yards off.
  const show = (x) => {
    const off = Math.atan((1 - (2 * x) / 1440) * Math.tan((33 * Math.PI) / 180) * 1.6);
    at.head = [-2 * Math.sin(off), 2 * Math.cos(off), 1.8];
    f.now += DT * 1000;
    M.beginFrame(B, f);
    M.chipsUp(B);
    const pt = M.crownOf(B, "rb");
    const it = M.addChip(B, r, at, pt, V.inVisionCone(cam.yaw, 0, 0, at.head[0], at.head[1], pt, 1440, 900), false);
    M.endFrame(B);
    return it.side;
  };
  for (let n = 0; n < 40; n++) assert.equal(show(-100), -1);
  for (let n = 0; n < 6; n++) assert.equal(show(70), -1, "a brief peek leaves him at the edge");
  for (let n = 0; n < 6; n++) show(-50);
  let side = -1;
  for (let n = 0; n < 20; n++) side = show(70);
  assert.equal(side, 0, "staying in view brings him in");
});

test("the stylesheet keeps to the shared tokens", () => {
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "hud-tags.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(css, /backdrop-filter|#[0-9a-f]{3,8}\b|rgba?\(/i);
  for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    for (const [, props] of body.matchAll(/transition:([^;]+);/g)) {
      assert.doesNotMatch(props, /\ball\b|width|left|top|background|shadow|color/);
      // The box itself follows the picture with no lag.
      if (!/\.fp-tag-face\s*$/.test(sel)) assert.doesNotMatch(props, /transform/);
    }
  }
  assert.match(css, /prefers-reduced-motion/);
});
