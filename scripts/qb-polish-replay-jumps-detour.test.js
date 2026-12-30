// Detours round the quarterback on the tape of a play watched live from
// the helmet, where none were recorded (qb/gfx/anim/avoid.js). What the
// first playing from the snap shows is what later looks show too.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DT, PHASES, played } from "./qb-camera-plays.js";
import { createStateOverlay, replayViewState } from "../qb/fp/js/view.js";
import { parseClips } from "../qb/js/gameday/captured.js";
import { resolveTheme } from "../qb/js/render/teams.js";
import { createDriver } from "../qb/gfx/anim/driver.js";
import { createAvoid } from "../qb/gfx/anim/avoid.js";

const b = fs.readFileSync(new URL("../qb/js/gameday/assets/mocap.bin", import.meta.url));
const clips = parseClips(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
const theme = resolveTheme({ playbook: "shanahan", seedKey: "detour", kickoff: "day", weather: { kind: "clear" } });
const far = (a, c) => Math.hypot(a[0] - c[0], a[1] - c[1]);

// A play fake in which a teammate goes round the quarterback.
const G = played("2026-12-30", "shanahan", "best");
const all = [...G.s.offense, ...G.s.defense], LAST = 150;

function rig(more = { steadyEye: true }) {
  const D = createDriver(clips, theme), ov = createStateOverlay();
  let now = 1;
  const R = {};
  R.show = (i, { cut = false, held = false } = {}) => {
    const f = G.frames[i];
    all.forEach((p, k) => ([p.x, p.y, p.facing, p.vx, p.vy, p.down] = f.subarray(k * 7, k * 7 + 6)));
    const tape = { t: (i + 1) * DT, step: i, fraction: 0, phase: PHASES[f.at(-1)], holding: held, paused: held };
    const d = D.update({ state: replayViewState(G.s, tape, ov), theme, now: (now += DT), lead: 0, replay: true, tape, cut, ...more });
    const m = new Map(d.list.map((it) => [it.p.id, it.avoid ? it.avoid.slice(0, 2) : [0, 0]]));
    // Where each man stands against the quarterback, spacing included.
    const q = d.list.find((it) => it.p.id === G.s.qb.id);
    m.at = new Map(d.list.map((it) => [it.p.id, [it.x - q.x, it.y - q.y]]));
    return m;
  };
  R.play = (from, to, into = [], cut = true) => { for (let i = from; i <= to; i++) into[i] = R.show(i, { cut: cut && i === from }); return into; };
  R.seek = (i) => R.show(i, { cut: true, held: true });
  return R;
}
const gap = (A, B) => Math.max(...[...A].map(([id, a]) => far(a, B.get(id))));
const most = (run) => Math.max(...run.filter(Boolean).flatMap((m) => [...m.values()].map((a) => Math.hypot(...a))));
const hop = (run, from, to) => { let h = 0; for (let i = from + 1; i <= to; i++) h = Math.max(h, gap(run[i], run[i - 1])); return h; };

test("scrubbing back shows the detour that was played", () => {
  const R = rig(), run = R.play(0, LAST);
  assert.ok(most(run) > 0.5, `someone detours (${most(run)})`);
  for (let i = LAST; i >= 0; i -= 7) {
    const m = R.seek(i);
    assert.ok(gap(m, run[i]) < 1e-6, `scrubbed to ${i}`);
    // The spacing kept under the detour is the one it was laid on.
    for (const [id, a] of run[i]) if (Math.hypot(...a) > 0.05) assert.ok(far(m.at.get(id), run[i].at.get(id)) < 0.01, `${id} stands elsewhere at ${i}`);
  }
  R.seek(30);
  for (let i = 33; i < 90; i += 3) assert.ok(gap(R.show(i, { held: true }), run[i]) < 1e-6, `dragged to ${i}`);
  R.seek(35);
  const again = R.play(36, LAST, [], false);
  for (let i = 36; i <= LAST; i++) assert.ok(gap(again[i], run[i]) < 1e-6, `resumed, at ${i}`);
});

test("a first playing broken off is carried on smoothly and kept whole", () => {
  const whole = rig().play(0, LAST);
  const R = rig(), run = R.play(0, 40);
  assert.ok(most(run) > 0.1, "broken off mid-detour");
  R.seek(20);
  R.play(21, 45, run, false);
  // A cut to another shot of the same moment.
  R.play(46, LAST, run, true);
  assert.ok(hop(run, 21, LAST) < 0.12, `moves ${hop(run, 21, LAST)} yd in a frame`);
  for (let i = 41; i <= LAST; i++) assert.ok(gap(run[i], whole[i]) < 0.15, `at ${i} it is ${gap(run[i], whole[i])} yd off an unbroken playing`);
  for (let i = 0; i <= LAST; i += 5) assert.ok(gap(R.seek(i), run[i]) < 1e-6, `scrubbed to ${i}`);
});

// Drags a held tape forward, a few frames at a time.
const drag = (R, from, to, into = []) => { for (let i = from; i <= to; i += 4) into[i] = R.show(i, { held: true }); return into; };

test("dragging a held tape forward from the snap is not kept", () => {
  const R = rig(), free = rig({});
  for (const r of [R, free]) r.seek(0);
  const dragged = drag(R, 4, LAST), loose = drag(free, 4, LAST);
  assert.ok(most(dragged) > 0.1, "someone detours while dragged");
  for (let i = 4; i <= LAST; i += 4) assert.ok(gap(dragged[i], loose[i]) < 1e-6, `dragged to ${i}`);
  // Nothing was kept, so a look back is worked out afresh.
  let off = 0;
  for (let i = 20; i <= 100; i += 4) { const m = R.seek(i); off = Math.max(off, gap(m, dragged[i])); assert.ok(gap(m, free.seek(i)) < 1e-6, `looked back at ${i}`); }
  assert.ok(off > 0.1, `the drag differs from a fresh look (${off})`);
  // The first real playing is what stays.
  const run = R.play(0, LAST);
  for (let i = 0; i <= LAST; i += 5) assert.ok(gap(R.seek(i), run[i]) < 1e-6, `scrubbed to ${i}`);
});

test("dragging on past where a playing stopped does not extend what is kept", () => {
  const whole = rig().play(0, LAST);
  const R = rig(), run = R.play(0, 30);
  R.show(30, { held: true });
  const dragged = drag(R, 34, 130);
  assert.ok(most(dragged) > 0.1);
  // The same history where no detour is kept. The spacing under them is
  // remembered from the drag (gameday/tape-kept.js), so it must match.
  const free = rig({});
  free.play(0, 30);
  free.show(30, { held: true });
  drag(free, 34, 130);
  let off = 0;
  for (let i = 50; i <= 130; i += 8) { const m = R.seek(i); off = Math.max(off, gap(m, dragged[i])); assert.ok(gap(m, free.seek(i)) < 1e-6, `looked back at ${i}`); }
  assert.ok(off > 0.1, `the drag differs from a fresh look (${off})`);
  // Playing on through it extends the record as if nothing was dragged.
  R.seek(20);
  R.play(21, LAST, run, false);
  for (let i = 31; i <= LAST; i++) assert.ok(gap(run[i], whole[i]) < 0.15, `at ${i} it is ${gap(run[i], whole[i])} yd off an unbroken playing`);
  for (let i = 0; i <= LAST; i += 5) assert.ok(gap(R.seek(i), run[i]) < 1e-6, `scrubbed to ${i}`);
});

test("a tape that opens held and stops on captions is still kept", () => {
  const R = rig(), run = [];
  R.seek(1); R.show(1, { held: true });
  for (let i = 2; i <= LAST; i++) {
    if (i === 40 || i === 80) { R.show(i, { held: true }); R.show(i, { held: true }); continue; }
    run[i] = R.show(i);
  }
  assert.ok(most(run) > 0.5);
  for (let i = 41; i < 80; i++) assert.ok(gap(run[i], run[i === 41 ? 39 : i - 1]) < 0.15, `moves on smoothly at ${i}`);
  for (let i = 2; i <= LAST; i += 3) if (run[i]) assert.ok(gap(R.seek(i), run[i]) < 1e-6, `scrubbed to ${i}`);
});

test("games other than First Person work the detour out afresh as before", () => {
  const R = rig({}), run = R.play(0, LAST);
  let worst = 0;
  for (let i = 0; i <= LAST; i += 7) worst = Math.max(worst, gap(R.seek(i), run[i]));
  assert.ok(worst > 0.3, `${worst}`);
});

test("what was recorded live still comes first", () => {
  const man = (id, pos, x, y, vy = 0) => ({ id, pos, side: "O", x, y, vx: 0, vy, attrs: { speed: 8 } });
  const qb = man("qb", "QB", 0, 0), rb = man("rb", "RB", 0.2, -5, 8);
  const s = { t: 0, phase: "live", qb, offense: [qb, rb], drop: {}, qbSet: true, byId: {}, ball: {} };
  const around = createAvoid();
  const frame = (i, side, taped, cut) => {
    s.t = (i + 1) * DT; rb.y = -5 + i * 8 * DT; rb.x = side;
    const list = s.offense.map((p) => ({ p, x: p.x, y: p.y, pose: { kind: "run" } }));
    around(list, { state: taped ? Object.assign(Object.create(s), { tape: true }) : s, replay: taped, keepsTape: taped, playDt: cut ? 0 : DT }, 1, DT, cut);
    return list[1].avoid ? list[1].avoid[0] : 0;
  };
  const live = [];
  for (let i = 0; i < 60; i++) live.push(frame(i, 0.2, false, !i));
  assert.ok(live[37] > 0.3);
  // On the tape he seems to come by on the other side.
  for (let i = 0; i < 60; i++) assert.equal(frame(i, -0.2, true, !i), live[i]);
  assert.equal(frame(37, -0.2, true, true), live[37]);
});
