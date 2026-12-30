"use strict";

// First Person's live guide cue keeps off the ball held in the helmet view,
// and off the HUD and the receivers' tags.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "qb", "fp", "js", "controls", "guide-place.js")).href);
const R = (left, top, right, bottom) => ({ left, top, right, bottom });
const over = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

// The live HUD and roughly where the hands hold the ball.
const SCREENS = [
  { name: "desktop", w: 1440, h: 900, cw: 360, ch: 52, edge: 24, gap: 10, seen: R(705, 760, 925, 900), hard: [R(24, 24, 236, 56), R(1350, 24, 1416, 56), R(1150, 844, 1416, 876)] },
  { name: "laptop", w: 1280, h: 720, cw: 360, ch: 52, edge: 24, gap: 10, seen: R(628, 608, 804, 720), hard: [R(24, 24, 236, 56), R(1190, 24, 1256, 56), R(990, 664, 1256, 696)] },
  { name: "upright phone", w: 390, h: 844, cw: 300, ch: 52, edge: 12, gap: 10, seen: R(165, 646, 330, 844), hard: [R(12, 18, 210, 50), R(312, 12, 378, 56), R(12, 788, 64, 832), R(128, 788, 378, 832), R(12, 664, 120, 772)] },
  { name: "phone on its side", w: 844, h: 390, cw: 290, ch: 44, edge: 12, gap: 8, seen: R(420, 322, 512, 390), hard: [R(12, 18, 170, 50), R(766, 12, 832, 56), R(12, 334, 66, 378), R(580, 334, 832, 378), R(82, 286, 174, 378)] },
];

function place(placeCard, s, extra = {}) {
  const args = { w: s.w, h: s.h, cw: s.cw, ch: s.ch, hard: s.hard, soft: [], edge: s.edge, gap: s.gap, scene: "live", cam: "helmet", ...extra };
  const p = placeCard(args);
  const box = R(p.left, p.top, p.left + args.cw, p.top + args.ch);
  assert.ok(p.clear, s.name);
  assert.ok(box.left >= 0 && box.top >= 0 && box.right <= s.w && box.bottom <= s.h, s.name);
  for (const o of [...args.hard, ...args.soft, s.seen]) assert.ok(!over(box, o), `${s.name}: ${JSON.stringify([box, o])}`);
  return { ...p, box };
}

test("the live cue keeps off the held ball on desktop and phones", async () => {
  const { placeCard, heldZone } = await load();
  for (const s of SCREENS) {
    const zone = heldZone(s.w, s.h);
    assert.ok(zone.left <= s.seen.left && zone.right >= s.seen.right && zone.top <= s.seen.top, `${s.name}: ${JSON.stringify(zone)}`);
    const p = place(placeCard, s);
    assert.ok(p.top > s.h / 2, `${s.name} stays low`);
    const again = place(placeCard, s, { keep: p.anchor });
    assert.deepEqual(again.box, p.box, `${s.name} holds still`);
  }
  // On a desktop it stays on the bottom edge, left of the ball.
  const d = place(placeCard, SCREENS[0]);
  assert.equal(d.box.bottom, 876);
  assert.ok(d.box.right < SCREENS[0].seen.left);
});

test("a receiver's tag on the cue's spot moves it clear of both", async () => {
  const { placeCard } = await load();
  for (const s of SCREENS) {
    const { box } = place(placeCard, s);
    const mid = (box.left + box.right) / 2;
    place(placeCard, s, { soft: [R(mid - 34, box.top, mid + 34, box.bottom)] });
  }
});

test("on a phone on its side a wrapped cue fits between the stick and the ball", async () => {
  const { placeCard, besideHeld } = await load();
  const s = SCREENS[3];
  const inset = { left: 12, right: 12, top: 12, bottom: 12 };
  const free = besideHeld({ w: s.w, h: s.h, ch: 60, hard: s.hard, inset, gap: 8 });
  assert.ok(free >= 160 && free < s.cw, String(free));
  const p = place(placeCard, s, { cw: free, ch: 56 });
  assert.equal(p.box.bottom, 378);
  assert.ok(p.box.right < s.seen.left);
});

test("a spot held over the ball is given up", async () => {
  const { placeCard } = await load();
  place(placeCard, SCREENS[0], { keep: { x: 720, y: 876, ax: 0.5, up: true } });
});

test("the sky view and a choice keep their places", async () => {
  const { placeCard } = await load();
  const sky = placeCard({ w: 1440, h: 900, cw: 360, ch: 52, scene: "live", cam: "sky", edge: 24 });
  assert.deepEqual([sky.left, sky.top], [540, 824]);
  const panel = R(560, 700, 880, 860);
  const c = placeCard({ w: 1440, h: 900, cw: 300, ch: 50, hard: [panel], near: panel, scene: "live", edge: 24, gap: 10 });
  assert.deepEqual([c.left, c.top], [570, 640]);
});
