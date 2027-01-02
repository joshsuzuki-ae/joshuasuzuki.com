// A man snapped in jet motion stays behind his own line until he is past
// it, and keeps his speed (jet-lane.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, readyToSnap } from "../qb/js/sim/engine.js";
import { JET_LANE } from "../qb/js/sim/jet-lane.js";
import { runTrack } from "../qb/js/sim/route-run.js";
import { KNOBS } from "../qb/js/sim/knobs.js";

function run(formation, dir, seed, on = true) {
  JET_LANE.on = on;
  try {
    const s = createSnap({ seed, knobs: KNOBS, los: 35, ballX: 160 / 6, dir, down: 1, togo: 10, formation, concept: "drive", kill: "texas", coverage: "cover3", auto: true, motion: { type: "jet" }, snapCount: 1 });
    command(s, { type: "set" });
    for (let n = 0; n < 500 && !readyToSnap(s); n++) step(s);
    command(s, { type: "snap" });
    assert.ok(s.snapInMotion);
    const p = s.byId[s.motion.id];
    const line = s.offense.filter((o) => o.pos === "OL");
    const T = runTrack(p, 0, 8);
    let near = 99;
    let slow = 99;
    let miss = 0;
    for (let n = 1; n <= 120; n++) {
      step(s);
      if (n === 48) miss = Math.hypot(p.x - T[24], p.y - T[25]);
      if (n > 72) continue;
      for (const o of line) near = Math.min(near, Math.hypot(o.x - p.x, o.y - p.y));
      slow = Math.min(slow, Math.hypot(p.vx, p.vy));
    }
    return { near, slow, miss, up: p.y - s.los, out: (p.x - s.ballX) * s.motion.dir };
  } finally {
    JET_LANE.on = true;
  }
}

test("the jet man runs clear behind his line and on into the flat", () => {
  for (const formation of ["gunDoubles", "ucDoubles"]) {
    for (const [dir, seed] of [[1, 11], [-1, 12]]) {
      const r = run(formation, dir, seed);
      const say = `${formation} ${dir}: ${JSON.stringify(r)}`;
      assert.ok(r.near > 0.95, say);
      assert.ok(r.slow > 5.5, say);
      assert.ok(r.miss < 0.5, say);
      assert.ok(r.up > -0.5 && r.out > 8, say);
    }
  }
});

test("without the lane he runs into that line", () => {
  assert.ok(run("gunDoubles", -1, 12, false).near < 0.9);
});
