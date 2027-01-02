// The motion man going round a teammate before the snap keeps facing the
// way the called motion runs (presnap-clear.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, DT } from "../qb/js/sim/engine.js";
import { CLEAR } from "../qb/js/sim/presnap-clear.js";
import { angleDiff } from "../qb/js/sim/geom.js";
import { KNOBS } from "../qb/js/sim/knobs.js";

function run(type, on) {
  CLEAR.on = on;
  try {
    const s = createSnap({ seed: 42, knobs: KNOBS, los: 35, ballX: 20, dir: -1, down: 1, togo: 10, formation: "gunBunch", concept: "smash", kill: "stick", coverage: "cover1", motion: { type } });
    const p = s.byId[s.motionMan];
    command(s, { type: "motion" });
    const round = !!s.motion.clear;
    let yaw = 0;
    let off = 0;
    for (let t = 0; t < 450 && !s.motion.done; t++) {
      const was = p.facing;
      step(s, DT);
      yaw += Math.abs(angleDiff(was, p.facing));
      const C = s.motion.clear;
      if (C) off = Math.max(off, Math.hypot(p.x - C.x, p.y - C.y));
    }
    return { round, off, yaw: (yaw * 180) / Math.PI };
  } finally {
    CLEAR.on = true;
  }
}

test("going round a teammate adds no turning to the motion man's facing", () => {
  for (const type of ["return", "orbit", "across"]) {
    const now = run(type, true);
    const called = run(type, false);
    assert.ok(now.round && now.off > 0.2, `${type}: went ${now.off} yd round`);
    assert.ok(Math.abs(now.yaw - called.yaw) < 1, `${type}: turned ${now.yaw.toFixed(1)} deg, called ${called.yaw.toFixed(1)}`);
  }
  assert.ok(run("return", true).yaw <= 365);
});
