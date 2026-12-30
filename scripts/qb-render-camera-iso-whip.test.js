// Catch shots in First Person's broadcast replay that would whip across
// the field after the ball give way to calmer ones (fp-edit-judge.js).
import test from "node:test";
import assert from "node:assert/strict";
import { DT, SHAPES, played, build, inside } from "./qb-camera-plays.js";
import { replayJob } from "../qb/gfx/camera/replay.js";
import { lean } from "../qb/gfx/camera/fp-edit.js";
import { wrap, tanHalf } from "../qb/gfx/camera/geom.js";

const CASES = [["2027-01-11", "shanahan", "best"], ["2027-02-03", "reid", "deep"], ["2027-01-22", "mccarthy", "best"]];
const fresh = { job: (s, frames, o) => replayJob(s, frames, { ...o, recent: [] }) };

// The fastest the picture moves before the catch, in picture heights a second.
function pan(d, sh) {
  const { shots, play: A } = d.built, s = shots.find((x) => x.beat === "catch"), W = 0.2;
  assert.ok(s);
  let top = 0;
  for (let t = s.t0; t + W <= Math.min(s.t1, A.keyT + 0.2); t += 2 * DT) {
    const a = d.at(t - DT, sh, 0, true, {}), b = d.at(t + W - DT, sh, 0, true, {});
    top = Math.max(top, Math.hypot(wrap(b.yaw - a.yaw) * Math.cos(a.pitch), b.pitch - a.pitch) / (2 * tanHalf(a.fov)) / W);
  }
  return { top, s };
}

test("a catch is filmed without whipping across the field", () => {
  for (const [date, book, how] of CASES) {
    const P = played(date, book, how), sh = SHAPES[0], d = build(P, sh, fresh);
    const { top, s } = pan(d, sh), { play: A, tape } = d.built;
    assert.ok(top < 2, `${date} ${book}: ${s.kind} pans ${top.toFixed(2)}`);
    assert.ok(d.built.shots.every((x) => !x.crossed));
    for (let t = Math.max(s.t0, A.airT); t < Math.min(s.t1, A.keyT) - DT; t += 3 * DT) {
      const b = tape.B(t);
      assert.ok(inside(d.at(t - DT, sh, 0, true, {}), sh, b.x, b.y, b.z, 0.03), `ball at ${t}`);
    }
  }
});

test("a fast pan costs a catch shot more than a wide one", () => {
  const P = played(...CASES[0]), d = build(P, SHAPES[0], fresh);
  const s = d.built.shots.find((x) => x.beat === "catch"), { tape } = d.built;
  const turning = (rate) => ({ ...s, poseAt: (u, o = {}) => Object.assign(o, { x: 0, y: 0, z: 17, lx: Math.cos(u * rate), ly: Math.sin(u * rate), lz: 17, fov: 6 }) });
  const extra = (type) => { const beat = { ...s.of, type }; return lean(turning(0.1), beat, tape) - lean(turning(0.5), beat, tape); };
  assert.ok(extra("catch") > extra("wide") + 1);
  assert.ok(extra("catch") < 3);
});
