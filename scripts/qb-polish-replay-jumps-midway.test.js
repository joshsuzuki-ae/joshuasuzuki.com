// Detours round the quarterback when the camera leaves the helmet partway
// through a live play (qb/gfx/anim/avoid.js). In First Person the tape
// leaves out a live record begun there and keeps its own from the snap.
import test from "node:test";
import assert from "node:assert/strict";
import { createAvoid } from "../qb/gfx/anim/avoid.js";

const DT = 1 / 60, END = 90;
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const gap = (A, B) => Math.max(...Array.from(A, (a, i) => (a && B[i] ? far(a, B[i]) : 0)));
const hop = (run) => Math.max(...run.slice(1).map((a, i) => far(a, run[i])));

// A back runs at the quarterback. Live he comes by on one side; on the
// tape he seems to come by on the other, which tells the two apart.
function rig({ keeps = true } = {}) {
  const man = (id, pos, x, y, vy = 0) => ({ id, pos, side: "O", x, y, vx: 0, vy, attrs: { speed: 8 } });
  const qb = man("qb", "QB", 0, 0), rb = man("rb", "RB", 0.2, -6, 8);
  const s = { t: 0, phase: "live", qb, offense: [qb, rb], drop: {}, qbSet: true, byId: {}, ball: {} };
  const around = createAvoid();
  const show = (i, side, ctx, cut, dt = DT) => {
    s.t = (i + 1) * DT; rb.y = -6 + i * 8 * DT; rb.x = side;
    const list = s.offense.map((p) => ({ p, x: p.x, y: p.y, pose: { kind: "run" } }));
    around(list, { state: s, replay: false, playDt: cut ? 0 : dt, ...ctx }, 1, dt, cut);
    return list[1].avoid ? list[1].avoid.slice(0, 2) : [0, 0];
  };
  const tape = (held = false) => ({ state: Object.assign(Object.create(s), { tape: true, tapeHeld: held }), replay: true, keepsTape: keeps });
  return {
    before(inside) { s.phase = "presnap"; show(-1, 0.2, inside ? { eyes: "qb" } : {}, true); s.phase = "live"; },
    // Live frames `from` to `to`, every `every` steps.
    live(from, to, { inside = false, every = 1, cut = true, into = [] } = {}) {
      for (let i = from; i < to; i += every) into[i] = show(i, 0.2, inside ? { eyes: "qb" } : {}, cut && i === from, every * DT);
      return into;
    },
    play() { const run = []; for (let i = 0; i < END; i++) run.push(show(i, -0.2, tape(), !i)); return run; },
    seek: (i) => show(i, -0.2, tape(true), true),
  };
}

test("a live record begun partway through is left out and the tape keeps its own", () => {
  const own = rig().play();
  assert.ok(own[45][0] < -0.3, `the tape's own way round (${own[45]})`);
  for (const at of [2, 20, 40, 50]) {
    const R = rig();
    R.before(true);
    R.live(0, at, { inside: true });
    const live = R.live(at, END);
    if (at <= 40) assert.ok(live[45][0] > 0.3, `live goes the other way (${live[45]})`);
    const run = R.play();
    assert.ok(gap(run, own) < 1e-9, `switched at ${at}: ${gap(run, own)} yd off the tape's own`);
    assert.ok(hop(run) < 0.12, `switched at ${at}: moves ${hop(run)} yd in a frame`);
    for (let i = 0; i < END; i += 5) assert.ok(far(R.seek(i), run[i]) < 1e-9, `scrubbed to ${i}`);
  }
});

test("a play watched from outside keeps its live record, however late its first frame", () => {
  // 0 is the usual first frame; 6 and 7 are as late as the game's longest
  // frame puts it; later ones stand for frames that were never drawn.
  for (const [from, every] of [[0, 1], [6, 6], [7, 5], [15, 3]]) {
    for (const inside of [false, true]) {
      const R = rig();
      // Leaving the helmet before the snap changes nothing.
      R.before(inside);
      const live = R.live(from, END, { every });
      assert.ok(Math.max(...live.filter(Boolean).map((a) => a[0])) > 0.3);
      const run = R.play();
      assert.ok(gap(live, run) < 1e-9, `first frame ${from}: ${gap(live, run)} yd off what was shown live`);
      for (let i = from; i < END; i += every) assert.ok(far(R.seek(i), live[i]) < 1e-9, `scrubbed to ${i}`);
    }
  }
});

test("going into the helmet and out again leaves the record begun at the snap", () => {
  const R = rig(), live = R.live(0, 10);
  R.live(10, 20, { inside: true });
  R.live(20, END, { into: live });
  assert.ok(live[45][0] > 0.3);
  assert.ok(far(R.play()[45], live[45]) < 1e-9);
});

test("games other than First Person still show a record begun partway", () => {
  const R = rig({ keeps: false });
  R.live(0, 20, { inside: true });
  const live = R.live(20, END), run = R.play();
  assert.ok(live[45][0] > 0.3);
  assert.ok(gap(live, run) < 1e-9);
});
