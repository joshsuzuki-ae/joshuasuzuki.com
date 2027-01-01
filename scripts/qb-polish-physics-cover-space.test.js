// Coverage defenders keep out of each other's way, don't stand still in
// their drops and turn into fast runs (qb/js/sim/cover-space.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, DT } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { angleDiff } from "../qb/js/sim/geom.js";
import { SPACE, spaceFace } from "../qb/js/sim/cover-space.js";

const PLAYS = [["drive", "gunDoubles", "cover3"], ["mesh", "gunDoubles", "twoMan"], ["zIn", "gunDoubles", "simPressure"], ["texas", "tight13", "cover2"], ["dagger", "gunTrips", "tampa2"], ["lion", "gunDoubles", "cover1"]];

// What happens in the first 3.5 s of a few held snaps.
function watch() {
  const seen = { close: 0, idle: 0, slide: 0 };
  for (const [concept, formation, coverage] of PLAYS) for (let seed = 1; seed <= 3; seed++) {
    const s = createSnap({ seed, knobs: KNOBS, los: 30, ballX: FIELD_WIDTH / 2, dir: seed % 2 ? -1 : 1, down: 1, togo: 10, formation, concept, kill: concept, coverage, auto: true });
    command(s, { type: "snap" });
    for (const d of s.defense) if (d.rush) d.down = 99;
    s.rushers = [];
    const men = s.defense.filter((d) => d.legs);
    const far = men.map(() => 0);
    while (s.phase === "live" && s.t < 3.5) {
      step(s);
      men.forEach((d, i) => {
        if (s.t <= 2.2) far[i] = Math.max(far[i], Math.hypot(d.x - d.legs.x0, d.y - d.legs.y0));
        if (s.t < 1) return;
        if (Math.hypot(d.vx, d.vy) > 5.5 && Math.abs(angleDiff(d.facing, Math.atan2(d.vy, d.vx))) > 1.75) seen.slide += DT;
        for (const o of [...s.receivers, ...men.slice(i + 1)]) if (o.status !== "blocking" && Math.hypot(o.x - d.x, o.y - d.y) < 0.35) seen.close += DT;
      });
    }
    men.forEach((d, i) => {
      if (d.ai.assign.t === "zone" && far[i] < 1.3) seen.idle++;
      assert.deepEqual(JSON.parse(JSON.stringify(d.legs)), d.legs);
    });
  }
  return seen;
}

test("coverage defenders give each other room and keep moving in their drops", () => {
  const on = watch();
  const was = [SPACE.room.from, SPACE.drift.until, SPACE.hips.ask];
  let off;
  try {
    [SPACE.room.from, SPACE.drift.until, SPACE.hips.ask] = [99, -1, 99];
    off = watch();
  } finally {
    [SPACE.room.from, SPACE.drift.until, SPACE.hips.ask] = was;
  }
  assert.ok(on.close < off.close * 0.5, `${on.close.toFixed(2)} s inside another body, ${off.close.toFixed(2)} s without`);
  assert.ok(on.idle <= Math.min(2, off.idle / 2), `${on.idle} defenders stood still, ${off.idle} without`);
  assert.ok(on.slide <= off.slide, `${on.slide.toFixed(2)} s sliding, ${off.slide.toFixed(2)} s without`);
});

test("a defender going fast across his chest turns into it and still watches the passer", () => {
  const s = createSnap({ seed: 3, knobs: KNOBS, los: 30, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "zIn", kill: "zIn", coverage: "cover3", auto: true });
  command(s, { type: "snap" });
  while (s.t < 1.5) step(s);
  const d = s.defense.find((m) => m.legs && m.pos === "S");
  const watchQb = { x: d.x, y: d.y - 10 };
  d.faceTarget = watchQb;
  d.legs.bail = false;
  d.vx = 7.5;
  d.vy = 1;
  let face = -Math.PI / 2;
  for (let i = 0; i < 12; i++) face = spaceFace(s, d, -Math.PI / 2, DT);
  assert.ok(Math.abs(angleDiff(face, Math.atan2(d.vy, d.vx))) < 1.1, "his chest comes round toward his run");
  assert.equal(d.faceTarget, watchQb);
});
