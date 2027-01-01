// Coverage defenders turn into fast runs (qb/js/sim/cover-space.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, DT } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { angleDiff } from "../qb/js/sim/geom.js";
import { spaceFace } from "../qb/js/sim/cover-space.js";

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
  assert.deepEqual(JSON.parse(JSON.stringify(d.legs)), d.legs);
});
