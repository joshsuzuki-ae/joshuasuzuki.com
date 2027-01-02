// First Person's broadcast replay shows the throw and the catch clearly
// (qb/gfx/camera/fp-edit-throw.js, fp-edit-sight.js, fp-edit-tip.js).
import test from "node:test";
import assert from "node:assert/strict";
import { DT, SHAPES, played, build, shotAt, inside, onScreen, snap, reads, record } from "./qb-camera-plays.js";
import { screenSetup, screenSnap, playScreen } from "./qb-sim/screen-snaps.mjs";
import { command, step } from "../qb/js/sim/engine.js";
import { createIncompleteTail } from "../qb/fp/js/incompletion-tail.js";
import { createReplay, replayJob, readTape, analyze } from "../qb/gfx/camera/replay.js";
import { forwardEdit } from "../qb/gfx/camera/fp-edit.js";
import { FOLLOW, cutAfterThrow, muddle, leadOf } from "../qb/gfx/camera/fp-edit-throw.js";
import { sightOf, hiddenHands, skims, traffic } from "../qb/gfx/camera/fp-edit-sight.js";
import { readTip } from "../qb/gfx/camera/fp-edit-tip.js";
import { inTraffic, clutter, screenSight, screenClutter } from "../qb/gfx/camera/fp-edit-screen.js";

const SH = SHAPES[0];
const fresh = { job: (s, frames, o) => replayJob(s, frames, { ...o, recent: [] }) };
const DAYS = [["2026-12-29", "reid"], ["2027-01-07", "mcvay"], ["2026-12-30", "shanahan"], ["2027-01-02", "shanahan"], ["2027-01-06", "reid"], ["2026-12-31", "johnson"], ["2027-01-10", "reid"]];

// The first of these snaps whose throw fits, so that an engine change
// which moves one outcome does not strand the test.
function find(days, fits) {
  for (const [date, book] of days) {
    const P = played(date, book, "best"), A = analyze(readTape(P.s, P.frames), { whistle: true });
    if (A.relT !== null && A.kind !== "away" && fits(A)) return P;
  }
  assert.fail("no fitting throw among the fixtures");
}
const MID = find(DAYS, (A) => A.T > 0.8 && A.relT > 1.2 && (A.hitT ?? A.end) - A.keyT > 0.2);
const QUICK = find([DAYS[1], DAYS[5], ...DAYS], (A) => A.T < 0.5 && A.dist < 20 && A.relT > 1.2);

// A throw stopped in the air and marked as tipped by the defender nearest
// the ball, who is put beside it. `out(b)` gives the touch the velocity
// a snap with solid bodies sends the ball off with.
function tipped(out = null) {
  for (const [date, book] of DAYS) {
    const s = snap(date, book), frames = [];
    const read = [...reads.get(s)].sort((a, b) => (b.air || 0) - (a.air || 0))[0];
    if (!read) continue;
    let done = false;
    for (let i = 0; i < 900 && s.phase !== "dead"; i++) {
      if (!done && s.phase === "live") {
        command(s, { type: "look", id: read.id });
        if (s.t >= read.idealT) done = command(s, { type: "throw", id: read.id, throwType: "bullet" }) !== false;
      }
      step(s);
      if (s.phase === "air" && s.ball.T > 0.9 && s.t - s.ball.releaseT > s.ball.T * 0.7) {
        const b = s.ball, far = (d) => Math.hypot(d.x - b.x, d.y - b.y);
        const by = [...s.defense].sort((p, q) => far(p) - far(q))[0];
        const dx = b.x + 0.4 - by.x, dy = b.y + 0.3 - by.y, c = (s.offense.length + s.defense.indexOf(by)) * 7;
        for (const f of frames) { f[c] += dx; f[c + 1] += dy; }
        by.x += dx; by.y += dy;
        s.phase = "dead"; b.state = "dead";
        s.result = { kind: "incomplete", why: "tipped", by: by.id, yards: 0, t: s.t };
        if (out) s.ballTouch = { t: s.t, by: by.id, kind: "tip", part: "hand", x: b.x, y: b.y, z: b.z, force: 0.5, lane: true, with: null, out: out(b) };
        record(s, frames);
        const tail = createIncompleteTail(s, { missTapeT: frames.length * DT });
        while (!tail.done) { tail.step(DT); record(s, frames); }
        return { s, frames };
      }
      record(s, frames);
    }
  }
  assert.fail("no throw long enough to tip among the fixtures");
}
const TIP = tipped();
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

test("the replay follows a tipped ball the way the touch sent it", () => {
  // Knocked off square to the throw.
  const P = tipped((b) => { const a = Math.atan2(b.target.y - b.from.y, b.target.x - b.from.x) + Math.PI / 2; return { vx: 6 * Math.cos(a), vy: 6 * Math.sin(a), vz: 3 }; });
  const tape = readTape(P.s, P.frames), A = analyze(tape, { whistle: true }), tip = readTip(tape, A);
  assert.ok(tip && P.s.incompleteTail.touch);
  const at = tape.B(A.keyT), rest = tape.B(A.end);
  assert.ok(Math.hypot(rest.x - at.x, rest.y - at.y) > 3);
  for (let t = A.keyT; t <= A.end; t += 0.1) {
    const l = tip.loose(t), b = tape.B(t);
    assert.ok(Math.hypot(l.x - b.x, l.y - b.y, l.z - b.z) < 0.3, `${(t - A.keyT).toFixed(1)} s on`);
  }
  const d = build(P, SH, fresh);
  for (let t = A.keyT + 0.2; t < A.end; t += 0.2) {
    const l = tape.B(t);
    assert.ok(inside(cam(d, t), SH, l.x, l.y, l.z, 0.02), `loose ball ${(t - A.keyT).toFixed(1)} s on`);
  }
});

test("the passer is harder to pick out against his line, and throws vary their look", () => {
  const q = { id: "q", x: 25, y: 30 }, line = [q, { id: "a", x: 25, y: 34 }, { id: "b", x: 25.3, y: 35 }];
  assert.ok(muddle(line, q, 25, 22, 2) > 0.6, "straight behind him");
  assert.ok(muddle(line, q, 40, 30, 4) < 0.3, "from the side");
  const looks = new Set();
  for (let i = 0; i < 40; i++) looks.add(leadOf({ relT: 2 + i * 0.07, from: { x: 20 + i * 0.3 }, to: { y: 50 + i } }));
  assert.ok(looks.size >= 4);
});

test("a running-back screen is seen clear of the linemen and held near the middle", () => {
  const me = { id: "r", x: 20, y: 30 }, line = [me, { id: "a", x: 23, y: 30 }, { id: "b", x: 25, y: 30.5 }];
  assert.ok(clutter(line, me, 50, 30, 8) > 1, "through the line");
  assert.ok(clutter(line, me, -10, 30, 8) < 0.6, "from the open side");

  let seen = 0, hid = 0;
  for (let i = 2; i < 60 && seen < 3; i += 3) {
    const s = screenSnap(screenSetup(i).setup, { extra: { throwSeed: 100 + i } }), frames = [];
    playScreen(s, (q) => Math.max(q.screen.rules.readyAt, q.drop.setTime, 1.7), { type: "bullet", each: (q) => record(q, frames) });
    if (s.result.kind !== "complete") continue;
    const d = build({ s, frames }, SH, fresh), { play: A, tape } = d.built, g = shotAt(d, A.keyT - DT);
    assert.ok(inTraffic(tape, A));
    assert.ok(g.of.carry.how.hold > 0);
    const c = cam(d, A.keyT), V = screenSight(tape, A, sightOf(tape, A, g.t0));
    hid += screenClutter(V, c.x, c.y, c.z);
    for (let t = A.keyT + 0.4; t < Math.min(g.t1, A.end - 0.4, A.keyT + 1.5); t += 0.1) {
      const p = tape.P(A.subject, t), at = onScreen(cam(d, t), SH.aspect, p.x, p.y, 1);
      assert.ok(Math.abs(at.x) < 0.35, `carrier ${at.x.toFixed(2)} off the middle ${(t - A.keyT).toFixed(1)} s on`);
    }
    seen++;
  }
  assert.equal(seen, 3);
  assert.ok(hid / seen < 0.5, `clutter ${(hid / seen).toFixed(2)}`);
});
