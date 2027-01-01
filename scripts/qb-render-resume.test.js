// QB1's camera when Enhanced graphics are chosen while a play is held
// under the menu.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(root, file)).href);
const [{ PLAYS, createPlay }, { createBackend }] = await Promise.all(["scripts/gfx-preview/plays.js", "qb/gfx/qb1/backend.js"].map(load));

const OPEN = { left: 0.02, right: 0.98, top: 0.08, bottom: 0.85 };
const play = (id) => {
  const spec = PLAYS.find((p) => p.id === id);
  return createPlay(JSON.parse(fs.readFileSync(path.join(root, `scripts/fixtures/first-snaps/${spec.date}.json`), "utf8")), { ...spec, pre: 0.1 });
};
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// The backend that drives the camera, as gameday/host.js calls it.
async function backend(s, held, mode = "broadcast") {
  const world = { isReady: true, records: false, staging: { sun: 3.7, clear: null }, async prepare() {}, resize() {}, setQuality() {}, stats: () => ({}), dispose() {} };
  const page = { held, covered: () => page.held, paused: () => page.held, live: () => true, lead: () => 0, veiled: () => true, onTape: () => false, frames: () => null, layout: () => "", show() {}, changed() {} };
  const back = createBackend(world, { page, pace: { enabled: false }, clock: () => 0 });
  back.resize(1280, 800, 1);
  await back.prepare({ key: "a" }, s);
  const c = {};
  const go = (safe, dt = 0.05) => ({ ...back.ease(c, back.goal(mode, s, { aspect: 1.6, huddle: false, replay: false, routes: null, safe, figScale: 1 }), dt, false) });
  return { back, page, go };
}

test("a camera first placed on a play held under a menu takes the play's own framing on resume", async () => {
  const BESIDE = { left: 0.35, right: 0.96, top: 0.08, bottom: 0.88 };
  for (const [phase, mode] of [["live", "broadcast"], ["air", "broadcast"], ["yac", "broadcast"], ["live", "all22"]]) {
    const P = play("pass"), s = P.state;
    P.until(() => s.phase === phase, phase);
    for (let i = 0; i < 10; i++) P.tick();
    assert.equal(s.phase, phase);
    const B = await backend(s, true, mode), free = await backend(s, false, mode);
    B.go(BESIDE, 0);
    B.go(BESIDE);
    const hidden = B.back.layout(s);
    B.page.held = false;
    assert.notEqual(B.back.layout(s), hidden, "the graphics are measured again");
    let a = B.go(OPEN, 0), b = free.go(OPEN, 0);
    for (let i = 0; i < 4; i++) { a = B.go(OPEN); b = free.go(OPEN); }
    assert.ok(apart(a, b) < 1e-6, `${phase} ${mode}: ${JSON.stringify(a)} against ${JSON.stringify(b)}`);
    // A later pause keeps the shot it had.
    B.page.held = true;
    assert.deepEqual(B.go(BESIDE), a);
    B.page.held = false;
    assert.ok(apart(B.go(OPEN), free.go(OPEN)) < 1e-6);
  }
});
