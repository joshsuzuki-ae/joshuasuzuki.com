"use strict";

// The backdrop behind First Person's start menu (qb/fp/js/menus/backdrop*.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
const day = (i) => new Date(Date.UTC(2026, 11, 8 + i)).toISOString().slice(0, 10);

async function world() {
  const B = await load("fp/js/menus/backdrop.js");
  const G = await load("js/sim/game.js");
  const { KNOBS } = await load("js/sim/knobs.js");
  const { createRng } = await load("js/sim/rng.js");
  const { CENTER_X } = await load("js/sim/field.js");
  const { PLAYBOOKS, PLAYBOOK_ORDER } = await load("js/sim/playbooks.js");
  const snap = (dateKey, book) => {
    const game = G.createGame("daily", KNOBS, { dateKey, prebuilt: { scenarios: [], weather: G.rollWeather(createRng(`daily:${dateKey}`)) }, playbook: book });
    const spot = B.backdropSpot({ dateKey, book, game, centerX: CENTER_X });
    const sc = G.buildScenario(createRng(spot.seed), { ...spot.at }, KNOBS, { ...spot.more, book });
    return { spot, sc, s: G.startSnap(game, sc) };
  };
  return { B, G, createRng, CENTER_X, PLAYBOOKS, PLAYBOOK_ORDER, snap };
}

test("the stand-in draws from the same list of plays the scene is picked from", async () => {
  const { B, CENTER_X, PLAYBOOKS, PLAYBOOK_ORDER } = await world();
  const { bookPlays } = await load("fp/js/menus/model.js");
  const view = fs.readFileSync(path.join(ROOT, "qb/fp/js/menus/backdrop-view.js"), "utf8");
  const pool = (view.match(/bookDiagram\(book, i, "(\w+)"\)/) || [])[1];
  for (const book of PLAYBOOK_ORDER) {
    const spot = B.backdropSpot({ dateKey: "2026-12-29", book, centerX: CENTER_X });
    assert.equal(bookPlays(book, pool)[spot.play], PLAYBOOKS[book].plays[spot.play], book);
  }
});

test("the backdrop's scene is fixed for a day and playbook and changes across both", async () => {
  const { B, CENTER_X, PLAYBOOKS, PLAYBOOK_ORDER, snap } = await world();
  const args = { dateKey: "2026-12-29", book: "mccarthy", centerX: CENTER_X };
  assert.deepEqual(B.backdropSpot(args), B.backdropSpot({ ...args }));
  const seeds = new Set(PLAYBOOK_ORDER.map((book) => B.backdropSpot({ ...args, book }).seed));
  assert.equal(seeds.size, PLAYBOOK_ORDER.length);
  for (const book of PLAYBOOK_ORDER) {
    const forms = new Set(), spots = new Set(), shots = new Set();
    for (let i = 0; i < 12; i++) {
      const { spot, sc, s } = snap(day(i), book);
      assert.equal(sc.concept, PLAYBOOKS[book].plays[spot.play].concept, "the stand-in draws the play that lines up");
      assert.equal(sc.formation, PLAYBOOKS[book].plays[spot.play].formations[0]);
      assert.equal(s.offense.length, 11);
      assert.ok(spot.at.los >= 50 && spot.at.los <= 85);
      forms.add(sc.formation);
      spots.add(spot.at.los);
      shots.add(spot.shot);
    }
    assert.ok(forms.size >= 3 && spots.size >= 3 && shots.size >= 2, `${book} varies`);
  }
});

test("the backdrop never reads the day's Daily snaps and survives odd input", async () => {
  const { B, CENTER_X } = await world();
  const game = new Proxy({}, { get: (_, k) => assert.fail(`read game.${String(k)}`) });
  assert.ok(B.backdropSpot({ dateKey: "2026-12-29", book: "reid", game, centerX: CENTER_X }).seed);
  for (const args of [undefined, {}, { dateKey: "nonsense", book: "nobody" }, { dateKey: "1999-01-01", book: "mcvay" }]) {
    const spot = B.backdropSpot(args);
    assert.ok(Number.isFinite(spot.seed) && Number.isFinite(spot.at.los) && Number.isFinite(spot.at.ballX));
    assert.ok(spot.shot && spot.more);
  }
});

test("the formation's core lands in the open part of the hero", async () => {
  const { B, PLAYBOOK_ORDER, snap } = await world();
  const frames = [
    { aspect: 1.6, aim: { x: -0.08, y: -0.15 }, room: { w: 0.45, h: 0.3 } },
    { aspect: 2.1, aim: { x: -0.1, y: -0.18 }, room: { w: 0.45, h: 0.26 } },
    { aspect: 0.46, aim: { x: 0, y: -0.3 }, room: { w: 0.74, h: 0.155 } },
  ];
  for (const book of PLAYBOOK_ORDER) for (let i = 0; i < 6; i++) {
    const { spot, s } = snap(day(i), book);
    for (const f of frames) {
      const cam = B.backdropCam({}, s, f.aim, f.aspect, spot.shot, 0.65, f.room);
      assert.ok(cam.fov > 10 && cam.fov <= 80);
      for (const p of s.offense) {
        if (Math.abs(p.x - s.ballX) > 3.5) continue;
        for (const z of [0, 1.5]) {
          const q = B.onScreen(cam, f.aspect, p.x, p.y, z);
          assert.ok(Math.abs(q.y - (0.5 + f.aim.y)) <= f.room.h / 2 + 0.01, `${book} ${p.pos} inside the band`);
          assert.ok(Math.abs(q.x - (0.5 + f.aim.x)) <= f.room.w / 2 + 0.01, `${book} ${p.pos} inside the width`);
        }
      }
    }
  }
});

test("every angle stays in the stadium, at any spot a situation starts from", async () => {
  const { B } = await world();
  for (const shot of B.SHOTS) for (const los of [1, 5, 20, 50, 80, 99]) for (const ballX of [10, 23.5, 26.7, 30, 45]) for (const aspect of [0.46, 1.6, 2.16]) {
    const cam = B.backdropCam({}, { los, ballX }, { x: -0.1, y: -0.2 }, aspect, shot, 0.65);
    for (const k of ["x", "y", "z", "yaw", "pitch", "fov"]) assert.ok(Number.isFinite(cam[k]), k);
    assert.ok(cam.x >= -6 && cam.x <= 59 && cam.y >= -16 && cam.y <= 116 && cam.fov <= 80);
    assert.ok(Math.hypot(cam.x - ballX, cam.y - los) > 12);
  }
});

test("the backdrop asks for no frames of its own and situations keep the standard shot", async () => {
  const { B } = await world();
  const V = await load("fp/js/menus/backdrop-view.js");
  let asked = 0;
  const info = () => ({ dateKey: "2026-12-29", book: "reid", theme: null });
  const bd = V.createBackdrop({ redraw: () => asked++, rebuild: () => asked++, info });
  bd.shown(null, null);
  assert.equal(bd.aim(null, null), false);
  const aim = { x: -0.1, y: -0.2 };
  const s = { los: 60, ballX: 26.7 };
  const shot = B.backdropSpot({ dateKey: "2026-12-29", book: "reid" }).shot;
  assert.deepEqual(bd.cam({}, s, aim, 1.6), B.backdropCam({}, s, aim, 1.6, shot, 1, null));
  assert.deepEqual(bd.cam({}, { ...s, board: {} }, aim, 1.6), B.backdropCam({}, s, aim, 1.6, B.SHOT, 1, null));
  assert.equal(asked, 0);
});

test("the backdrop's styles stay in their scope and never loop", () => {
  const css = fs.readFileSync(path.join(ROOT, "qb/fp/menus-backdrop.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(!/infinite|backdrop-filter|url\(/.test(css));
  for (const [, sel] of css.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
    for (const one of sel.split(/,(?![^(]*\))/)) assert.match(one, /bd-|qm-shade/, one.trim());
  }
  assert.ok(!/data-top="(situations|pause|final)/.test(css));
});
