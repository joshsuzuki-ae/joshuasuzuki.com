// How First Person's broadcast replay carries the ball and frames the play
// (qb/gfx/camera/fp-edit*.js).
import test from "node:test";
import assert from "node:assert/strict";
import { DT, KEYS, SHAPES, build, shotAt, inside } from "./qb-camera-plays.js";
import { PINS, pinned } from "./qb-camera-pins.js";
import * as T from "../qb/fp/js/camera/replay-tape.js";
import { createReplay, replayJob, readTape, analyze, SHOTS } from "../qb/gfx/camera/replay.js";
import { forwardEdit, candidates, lean, SHORTEST_SHOT } from "../qb/gfx/camera/fp-edit.js";
import { operate, steadyLens, drawnAt } from "../qb/gfx/camera/fp-edit-frame.js";
import { company, overlap, clearest, buried } from "../qb/gfx/camera/fp-edit-judge.js";

const DEEP = pinned(PINS.editDeep), BEST = pinned(PINS.editShort), RUN = pinned(PINS.editRun);

// The same throw on a much higher arc.
function lofted(P, rise = 10) {
  const o = P.frames[0].length - 5, air = P.frames.map((f, i) => (f[o + 3] ? i : -1)).filter((i) => i >= 0);
  const frames = P.frames.map((f) => Float32Array.from(f));
  air.forEach((i, k) => { frames[i][o + 2] += rise * Math.sin((Math.PI * k) / air.length); });
  return { s: P.s, frames, play: T.readPlay(P.s, frames) };
}
const HIGH = lofted(DEEP);
const tall = (c, sh, x, y) => (T.project(c, sh.aspect, x, y, 0).v - T.project(c, sh.aspect, x, y, 2).v) * 720;
const cam = (c) => KEYS.map((k) => c[k]);

function beatsOf(P, o = {}, more) {
  let got;
  createReplay(P.s, P.frames, { whistle: true, aftermath: false, style: "fixed", edit: (tape, A, kit) => { forwardEdit(o)(tape, A, kit, more); got = { tape, A, beats: kit.beats.slice() }; } });
  return got;
}

test("the ball stays in the open picture through the flight", () => {
  for (const P of [DEEP, BEST, HIGH]) {
    for (const shape of P === BEST ? SHAPES.slice(0, 1) : [SHAPES[0], SHAPES[2]]) {
      const d = build(P, shape), { play } = P, A = d.built.play;
      assert.ok(d.built.shots.some((s) => s.own && s.of.holdsBall), "a shot carries the ball");
      for (const sh of [shape, { ...shape, side: 0.3 }]) {
        for (let i = Math.ceil((play.release + 0.25) * 60); i / 60 < play.arrive - DT; i += 2) {
          const c = d.at(i * DT, sh, DT, true, {}), b = play.ball(i * DT), s = shotAt(d, i * DT);
          // The close shot on the passer stays for his follow-through and
          // lets the ball leave it.
          if (s.beat === "release") { assert.ok(i * DT < play.release + 0.45, "the follow-through is brief"); continue; }
          assert.ok(inside(c, sh, b.x, b.y, b.z), `${s.beat}/${s.kind} ${sh.aspect} side ${sh.side}: ball at ${i}`);
          if (i * DT + DT > A.keyT - 0.12) {
            const j = play.of(s.subject);
            assert.ok(inside(c, sh, play.px(j, i), play.py(j, i), 1), "the man is there to take it");
          }
        }
      }
    }
  }
});

test("the lens never opens on the way into the catch", () => {
  for (const P of [DEEP, BEST, HIGH]) {
    const d = build(P), s = d.built.shots.find((x) => x.beat === "catch");
    assert.ok(s);
    let lo = Infinity;
    for (let t = s.t0; t < P.play.arrive; t += 2 * DT) {
      const { fov } = d.at(t, SHAPES[0], DT, false, {});
      lo = Math.min(lo, fov);
      assert.ok(fov < lo * 1.03, `opened from ${lo} to ${fov}`);
    }
  }
});

test("a carried shot is framed the same however it is reached", () => {
  const d = build(HIGH), sh = SHAPES[0], s = d.built.shots.find((x) => x.own);
  const t = s.t0 + 0.3;
  const a = cam(d.at(t, sh, DT, true, {}));
  const focus = [...(d.at(t, sh, DT, true, {}).lens.focus || [])];
  d.at(HIGH.play.len, sh, DT, false, {});
  d.at(0, sh, DT, false, {});
  const c = d.at(t, sh, DT, false, {});
  assert.deepEqual(cam(c), a);
  assert.deepEqual([...(c.lens.focus || [])], focus);
});

test("wide shots are closer and a run opens close on the carrier", () => {
  const d = build(RUN), s = d.built.shots[0], j = RUN.play.of(s.subject);
  assert.notEqual(s.beat, "wide");
  assert.equal(s.subject, d.built.play.subject);
  assert.ok(tall(d.at(0.5, SHAPES[0], DT, true, {}), SHAPES[0], RUN.play.px(j, 30), RUN.play.py(j, 30)) > 100);

  const w = build(BEST), f = w.built.shots[0];
  assert.equal(f.beat, "wide");
  const q = BEST.play.qb;
  assert.ok(tall(w.at(0.5, SHAPES[0], DT, true, {}), SHAPES[0], BEST.play.px(q, 30), BEST.play.py(q, 30)) > 66);
});

test("the operator follows a far ball and takes the man in as it nears", () => {
  const du = 1 / 20, F = [];
  for (let i = 0; i <= 50; i++) {
    const t = i * du, k = Math.max(0, 1 - t / 2);
    F.push({ t, e: [0, -40, 8], man: [[0, 0, 0.05], [0, 0, 2]], aim: [0, 0, 1.15], ball: t < 2 ? [[-30 * k, 0, 1.5 + 20 * k]] : null, nom: 0.07 });
  }
  const view = { w: 1.5, h: 0.85, mw: 1.6, mh: 0.9 };
  const r = operate(F, view, { du, key: 2, must: 1.7, stretch: 0.25, push: 0.3, range: 0.36, rate: 0.35, sigma: 0.3 });
  assert.ok(r.from > 0 && r.from <= 1.7 + 1e-6);
  const sees = (i, p) => {
    const e = F[i].e, dx = p[0] - e[0], dy = p[1] - e[1], tv = Math.exp(r.W[i]);
    const yaw = Math.atan2(dy, dx) - r.Y[i], pitch = Math.atan2(e[2] - p[2], Math.hypot(dx, dy)) - r.P[i];
    return Math.abs(Math.tan(yaw) * Math.cos(r.P[i])) <= tv * 1.7 && Math.abs(Math.tan(pitch)) <= tv * 0.95;
  };
  F.forEach((f, i) => {
    if (f.ball) assert.ok(sees(i, f.ball[0]), `ball at ${f.t}`);
    if (f.t >= r.from) for (const p of f.man) assert.ok(sees(i, p), `man at ${f.t}`);
    if (i && f.t <= 2) assert.ok(r.W[i] <= r.W[i - 1] + 1e-9);
  });
});

test("a steady lens is never tighter than asked and moves slowly", () => {
  const L = Float64Array.from({ length: 60 }, (_, i) => (i > 20 && i < 30 ? 0 : -1));
  const S = steadyLens(L, 0.05, 0.3, 0.3);
  S.forEach((v, i) => {
    assert.ok(v >= L[i] - 1e-9 && v >= -0.3 - 1e-9);
    if (i) assert.ok(Math.abs(v - S[i - 1]) <= 0.3 * 0.05 + 1e-9);
  });
  const A = { airT: 1, keyT: 3 };
  assert.equal(drawnAt(A, 1.05), 1);
  assert.equal(drawnAt(A, 3), 3);
});

test("the clearest angle sees two men side by side", () => {
  const C = [{ t: 0, w: 1, p: { x: 20, y: 50 }, near: [{ dx: 0, dy: 0.8, down: false }] }];
  assert.ok(overlap(C, 20, 80, 3) > 0.9, "one behind the other");
  assert.equal(overlap(C, 50, 50, 3), 0);
  const a = clearest(C, 0, Math.PI / 2, 20, 3, 1.2);
  assert.ok(Math.abs(Math.cos(a)) > 0.8);
  const me = { id: "a", x: 20, y: 50 }, wall = { id: "b", x: 20, y: 45 };
  assert.ok(buried([me, wall], me, 20, 30, 2) > 0.9);
  assert.equal(buried([me, wall], me, 40, 50, 2), 0);
  const tape = readTape(DEEP.s, DEEP.frames), A = analyze(tape, { whistle: true });
  assert.equal(company(tape, A.subject, [[A.keyT, 1]]).length, 1);
});

test("a tail lets the last beat be shorter on the tape", () => {
  for (const P of [DEEP, BEST, HIGH, RUN]) {
    for (const tail of [0, 0.3, 1.2]) {
      const { A, beats } = beatsOf(P, {}, { tail });
      assert.ok(Math.abs(beats[0].t0 - A.start) < 1e-6 && Math.abs(beats.at(-1).t1 - A.end) < 1e-6);
      beats.forEach((b, i) => {
        if (i) assert.ok(Math.abs(b.t0 - beats[i - 1].t1) < 1e-6);
        const least = i === beats.length - 1 ? SHORTEST_SHOT - Math.min(tail, 0.5) : SHORTEST_SHOT;
        if (beats.length > 1) assert.ok(b.t1 - b.t0 >= least - 1e-6);
        assert.ok(!b.tail, "the tail itself is left to the ending");
        for (const k of Object.keys(b.prefer)) assert.ok(SHOTS[k], k);
      });
    }
  }
  const calm = beatsOf(DEEP, { calm: true }).beats;
  assert.equal(calm.length, 1);
  assert.ok(!calm[0].operate && !calm[0].rig && !calm[0].lens);
});

test("carried shots still answer to a venue and to an amended last beat", () => {
  const seen = [];
  const stage = {
    shot: (kind, S, ctx, def) => { if (ctx.of.carry) seen.push(kind); assert.equal(typeof S.eye, "function"); assert.ok(S.half > 0 && def.label); return { S: { ...S, eye: (k, c) => { const e = S.eye(k, c); return [e[0], e[1], Math.max(e[2], 9)]; } } }; },
    cands: (list) => list.slice(0, 4),
    lean: () => 0.1,
  };
  const job = (s, frames, o) => replayJob(s, frames, {
    ...o, stage,
    edit: (tape, A, kit) => {
      o.edit(tape, A, kit);
      const last = kit.beats.at(-1), frame = last.frame;
      last.tail = 1;
      last.frame = (t, ball) => { const r = frame(t, ball); return t > tape.len ? { c: r.c, pts: [...r.pts, [r.c[0] + 2, r.c[1], 0.5]] } : r; };
      for (const b of kit.beats) if (b.carry) { b.bias = 0.5; b.seenFrom = A.keyT - 0.25; }
    },
  });
  const d = build(BEST, SHAPES[0], { job });
  assert.ok(seen.length);
  const s = d.built.shots.at(-1);
  assert.ok(s.own && s.held <= d.built.play.keyT - 0.25 + 0.06);
  assert.ok(Math.abs(d.tail - 1) < 1e-6);
  for (const x of d.built.shots) assert.ok(x.poseAt(0).z > 8.9);
  const c = d.at(BEST.play.len + 0.9, SHAPES[0], DT, true, {});
  assert.ok(cam(c).every(Number.isFinite));

  // A beat handed to another man is framed the usual way.
  const r = createReplay(BEST.s, BEST.frames, {
    whistle: true, aftermath: false, cands: candidates, lean,
    edit: (tape, A, kit) => { forwardEdit()(tape, A, kit); for (const b of kit.beats) if (b.carry) { b.subject = A.qb; b.frame = kit.one(A.qb, null, 0); b.seenFrom = 0; } },
  });
  assert.ok(r.shots.length && r.shots.every((x) => !x.own));
});

test("the director's own replays take none of this", () => {
  const r = createReplay(DEEP.s, DEEP.frames, { aftermath: false });
  for (const s of r.shots) assert.ok(!("own" in s) && !("held" in s) && !("of" in s));
});
