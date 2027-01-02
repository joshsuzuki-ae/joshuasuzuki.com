// First Person's broadcast replay shows the throw and the catch clearly
// (qb/gfx/camera/fp-edit-throw.js, fp-edit-sight.js, fp-edit-tip.js).
import test from "node:test";
import assert from "node:assert/strict";
import { DT, SHAPES, played, build, shotAt, inside } from "./qb-camera-plays.js";
import { createReplay, replayJob, readTape, analyze } from "../qb/gfx/camera/replay.js";
import { forwardEdit } from "../qb/gfx/camera/fp-edit.js";
import { FOLLOW, cutAfterThrow } from "../qb/gfx/camera/fp-edit-throw.js";
import { sightOf, hiddenHands, skims, traffic } from "../qb/gfx/camera/fp-edit-sight.js";
import { readTip } from "../qb/gfx/camera/fp-edit-tip.js";

const SH = SHAPES[0];
const fresh = { job: (s, frames, o) => replayJob(s, frames, { ...o, recent: [] }) };
const MID = played("2026-12-29", "reid", "best"), QUICK = played("2027-01-07", "mcvay", "best"), TIP = played("2027-01-25", "mcvay", "best");
const cam = (d, t) => d.at(t - DT, SH, 0, true, {});

test("the cut from the passer waits for his follow-through", () => {
  const A = { relT: 2, keyT: 3, T: 1 };
  const at = cutAfterThrow(A, 1.1, 9);
  assert.ok(at >= 2 + FOLLOW.least && at <= 3 - FOLLOW.lead);
  assert.equal(cutAfterThrow({ relT: 2, keyT: 2.4, T: 0.4 }, 1.1, 9), null);
  assert.equal(cutAfterThrow(A, 1.1, 2.1), null, "nor when a hit comes too soon");
});

test("the passer stays in the picture through the throw", () => {
  for (const P of [MID, QUICK]) {
    const d = build(P, SH, fresh), { shots, play: A, tape } = d.built;
    for (const s of shots.slice(1)) assert.ok(s.t0 < A.relT - 0.4 || s.t0 >= A.relT + FOLLOW.least - 1e-6, `cut ${(s.t0 - A.relT).toFixed(2)} s from the release`);
    for (let t = A.relT - 0.3; t <= A.relT + 0.2; t += 3 * DT) {
      const c = cam(d, t), q = tape.P(A.qb, t);
      for (const z of [0.2, 1.9]) assert.ok(inside(c, SH, q.x, q.y, z, 0.02), `passer at ${(t - A.relT).toFixed(2)}`);
    }
    const g = shotAt(d, A.keyT - DT), p = tape.P(A.subject, A.keyT);
    assert.equal(g.beat, "catch");
    assert.notEqual(g.kind, "headon");
    assert.ok(inside(cam(d, A.keyT), SH, p.x, p.y, 1));
  }
});

test("a catch is judged hidden from behind and skimming from high behind the passer", () => {
  // A pass downfield to a man at (25, 60) who has turned to take it.
  const me = { id: "r", x: 25, y: 60, f: -Math.PI / 2, vx: 0, vy: 0 }, all = [me];
  const A = { subject: "r", kind: "complete", airT: 1, keyT: 2, T: 1, from: { x: 25, y: 40 }, heading: Math.PI / 2, dist: 20 };
  const tape = { s: { defense: [] }, all, idx: new Map([["r", 0]]), P: () => me, everyone: () => all, B: (t) => ({ x: 25, y: 40 + 20 * (t - 1), z: 1.6 + Math.sin(Math.PI * (t - 1)) }) };
  const G = sightOf(tape, A, 1.3);
  assert.ok(hiddenHands(G, 25, 90, 6) > 0.8, "from behind him");
  assert.ok(hiddenHands(G, 50, 50, 8) < 0.2, "from the side");
  assert.ok(skims(G, 25, 20, 14) > 0.5, "high behind the passer");
  assert.ok(skims(G, 55, 55, 8) < 0.1, "across the flight");
  assert.equal(traffic(G, 55, 60, 3), 0);

  const wall = [me, { id: "a", x: 30, y: 60 }, { id: "b", x: 31, y: 61 }, { id: "c", x: 29, y: 59 }];
  const H = sightOf({ ...tape, all: wall, everyone: () => wall }, A, 1.3);
  assert.ok(traffic(H, 45, 60, 2) > 1, "through a crowd");
  assert.ok(traffic(H, 5, 60, 2) < 0.5, "from the open side");
});

test("a tipped pass is followed on the man who tipped it", () => {
  assert.equal(TIP.s.result.why, "tipped");
  const by = TIP.s.result.by, d = build(TIP, SH, fresh), { play: A, tape } = d.built;
  assert.equal(A.subject, by);
  assert.equal(shotAt(d, A.keyT - DT).subject, by);
  const q = tape.P(by, A.keyT), b = tape.B(A.keyT - DT);
  assert.ok(inside(cam(d, A.keyT), SH, q.x, q.y, 1.2) && inside(cam(d, A.keyT), SH, b.x, b.y, b.z));
  for (let t = A.keyT + 0.2; t < A.end; t += 0.2) {
    const l = tape.B(t);
    assert.ok(inside(cam(d, t), SH, l.x, l.y, l.z, 0.02), `loose ball ${(t - A.keyT).toFixed(1)} s on`);
  }
  // Reduced motion follows him too.
  let beats = [];
  createReplay(TIP.s, TIP.frames, { whistle: true, aftermath: false, style: "fixed", edit: (tp, a, kit) => { forwardEdit({ calm: true })(tp, a, kit); beats = kit.beats; } });
  assert.equal(beats[0].subject, by);
  // The director's own reading is left as it was.
  const plain = readTape(TIP.s, TIP.frames);
  assert.equal(analyze(plain, { whistle: true }).subject, TIP.s.throwInfo.targetId);
  const other = readTape(MID.s, MID.frames);
  assert.equal(readTip(other, analyze(other, { whistle: true })), null);
});
