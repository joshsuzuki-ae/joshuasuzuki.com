// A back bending round the helmet camera after a play fake
// (qb/gfx/anim/lanes.js) is drawn in the same place however a moment of
// First Person's replay tape is reached (qb/gfx/anim/tape-kept-lanes.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DT, PHASES, snap, record } from "./qb-camera-plays.js";
import { command, step } from "../qb/js/sim/engine.js";
import { createStateOverlay, replayViewState } from "../qb/fp/js/view.js";
import { momentOf, aheadX, aheadY } from "../qb/js/gameday/motion.js";
import { parseClips } from "../qb/js/gameday/captured.js";
import { resolveTheme } from "../qb/js/render/teams.js";
import { createDriver } from "../qb/gfx/anim/driver.js";
import { createLanes } from "../qb/gfx/anim/lanes.js";
import { rememberLanes } from "../qb/gfx/anim/tape-kept-lanes.js";

// A play fake under center, thrown to the back who faked it.
const s = snap("2026-12-28", "mcvay"), frames = [], BACK = "o_RB";
for (let i = 0, thrown = false; i < 1500 && s.phase !== "dead"; i++) {
  if (!thrown && s.t > 1.1) { thrown = true; command(s, { type: "throw", id: BACK, throwType: "bullet" }); }
  step(s);
  record(s, frames);
}
const all = [...s.offense, ...s.defense], eyes = s.qb.id, LAST = Math.min(130, frames.length - 2);

function show(x, held) {
  const i = Math.floor(x), f = frames[i], fraction = x - i;
  all.forEach((p, k) => ([p.x, p.y, p.facing, p.vx, p.vy, p.down] = f.subarray(k * 7, k * 7 + 6)));
  return { t: (i + 1 + fraction) * DT, step: i, fraction, phase: PHASES[f.at(-1)], holding: held, paused: held };
}
const stateOf = (tape, ov, qb1) => (qb1 ? s : replayViewState(s, tape, ov));
// How far the back is moved aside and turned.
const bend = (list) => { const it = list.find((o) => o.p.id === BACK); return it ? [it.lane ? it.lane[0] : 0, it.bend || 0] : [0, 0]; };
const gap = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
const through = (at, from = 0, to = LAST, into = []) => { for (let x = from; x <= to; x++) into[x] = at(x); return into; };

// The lanes alone, driven as driver.js drives them, with a camera that
// sways about the quarterback.
function rig(lanes = rememberLanes(createLanes()), { qb1 = false } = {}) {
  const ov = createStateOverlay();
  let last = null;
  return (x, { held = false, cut = false, hide = false } = {}) => {
    const tape = show(x, held), lead = tape.fraction * DT, play = momentOf(stateOf(tape, ov, qb1), tape);
    cut = cut || last === null || x < last;
    const dt = cut ? 0 : Math.min(0.1, (x - last) * DT);
    last = x;
    const list = all.filter((p) => !(hide && p.id === BACK)).map((p) => ({ p, x: aheadX(p, lead), y: aheadY(p, lead), pose: { kind: "run", face: p.facing }, fixed: p.id === eyes }));
    const lens = { x: s.qb.x + 0.2 * Math.sin(x / 8), y: s.qb.y + 0.1 };
    if (lanes.frame) lanes.frame(play, lead, eyes, 1, DT);
    lanes.update(list, play, { eyes, lens, scale: 1, dt, lead, cut, frame: { tape, replay: true } });
    return bend(list);
  };
}
const plain = (o) => rig(createLanes(), o);
const seen = through(plain());
// The step at which working the bend out afresh differs most.
let X = 0, WAS = 0;
for (let x = 10; x < LAST - 20; x += 3) {
  const g = gap(plain()(x), seen[x]);
  if (g > WAS) { WAS = g; X = x; }
}
const held = { held: true };

test("a seek back shows the bend that was played", () => {
  assert.ok(WAS > 0.3, `working it out afresh differs (${WAS})`);
  const at = rig();
  through(at).forEach((b, x) => assert.deepEqual(b, seen[x], `first pass unchanged at ${x}`));
  assert.ok(gap(at(X, held), seen[X]) < 1e-9, "sought back");
  assert.ok(gap(at(X, held), seen[X]) < 1e-9, "held");
  assert.ok(gap(at(X + 15, held), seen[X + 15]) < 1e-9, "sought forward");
  for (let x = X + 15; x >= X - 10; x--) assert.ok(gap(at(x, held), seen[x]) < 1e-9, `dragged back to ${x}`);
  for (let x = X - 10; x <= X; x++) assert.ok(gap(at(x, held), seen[x]) < 1e-9, `dragged on to ${x}`);
  assert.ok(gap(at(X, { held: true, cut: true }), seen[X]) < 1e-9, "cut on the same moment");
  for (let x = X + 1; x <= X + 20; x++) assert.ok(gap(at(x), seen[x]) < 1e-6, `plays on as before at ${x}`);
  const a = seen[X - 6], b = seen[X - 5];
  assert.ok(gap(at(X - 5.5, held), [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]) < 1e-6, "between two kept steps");
});

test("a back hidden for a while comes back as he did", () => {
  const from = seen.findIndex((b) => Math.abs(b[0]) > 0.3), hide = (x) => x >= from && x < from + 4;
  const run = (at) => Array.from({ length: LAST }, (_, x) => at(x, { hide: hide(x) }));
  const want = run(plain()), at = rig();
  assert.deepEqual(run(at), want);
  for (const x of [from - 1, from + 2, from + 4, from + 8]) {
    assert.ok(gap(at(x, { held: true, cut: true, hide: hide(x) }), want[x]) < 1e-9, `sought to ${x}`);
    for (let i = x + 1; i < x + 10; i++) assert.ok(gap(at(i, { hide: hide(i) }), want[i]) < 1e-6, `on from ${x}, at ${i}`);
  }
});

test("between a kept step that showed a back and one that hid him, he is as shown", () => {
  const from = seen.findIndex((b) => Math.abs(b[0]) > 0.3), at = rig();
  const want = through((x) => at(x, { hide: x >= from && x < from + 4 }));
  assert.ok(gap(want[from - 1], want[from + 4]) > 0.2, "he comes back elsewhere");
  // `x` is the shown step, `to` the hidden one beside it.
  for (const [x, to] of [[from - 1, from], [from + 4, from + 3]]) for (const k of [0.25, 0.5, 0.75]) {
    const b = at(x + (to - x) * k, { held: true, cut: true });
    assert.ok(gap(b, want[x]) < 1e-9, `${k} of the way from ${x} to ${to}: ${b[0]} for ${want[x][0]}`);
  }
});

test("a step never played, QB1's tape and live play bend as before", () => {
  const run = (at, path, o) => path.map((x) => at(x, o));
  const unseen = [X, X + 1, X + 2, X - 30, X - 29, X + 20, X + 21];
  assert.deepEqual(run(rig(), unseen, held), run(plain(), unseen, held));
  const path = [...Array(LAST).keys(), X, X + 1, X + 15];
  assert.deepEqual(run(rig(undefined, { qb1: true }), path), run(plain({ qb1: true }), path));
  // Live play: the state itself, with no tape.
  const live = (lanes) => Array.from({ length: 80 }, (_, x) => {
    show(x, false);
    const list = all.map((p) => ({ p, x: p.x, y: p.y, pose: { kind: "run", face: p.facing } }));
    const state = Object.assign(Object.create(s), { t: (x + 1) * DT, phase: "live", carrier: null });
    if (lanes.frame) lanes.frame(state, 0, eyes, 1, DT);
    lanes.update(list, state, { eyes, dt: DT, cut: x === 0 || x === 60 });
    return bend(list);
  });
  const was = live(createLanes());
  assert.ok(was.some((b) => Math.abs(b[0]) > 0.3));
  assert.deepEqual(live(rememberLanes(createLanes())), was);
});

test("the new renderer draws the back in the same place however the moment is reached", () => {
  const b = fs.readFileSync(new URL("../qb/js/gameday/assets/mocap.bin", import.meta.url));
  const clips = parseClips(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const theme = resolveTheme({ playbook: "mcvay", seedKey: "lanes", kickoff: "day", weather: { kind: "clear" } });
  const driver = (qb1) => {
    const D = createDriver(clips, theme), ov = createStateOverlay();
    let now = 1;
    return (x, { held = false, cut = x === 0 } = {}) => {
      const tape = show(x, held);
      return bend(D.update({ state: stateOf(tape, ov, qb1), theme, now: (now += DT), lead: 0, replay: true, tape, cut, eyes, steadyEye: true }).list);
    };
  };
  const at = driver(false), drawn = through(at), other = driver(true);
  through(other);
  let x = 0, was = 0;
  for (let i = LAST; i > 20; i -= 5) {
    const g = gap(other(i, { held: true, cut: true }), drawn[i]);
    if (g > was) { was = g; x = i; }
  }
  assert.ok(was > 0.3, `QB1's tape works it out afresh (${was})`);
  for (const i of [x, x - 15, x + 10, x]) assert.ok(gap(at(i, { held: true, cut: true }), drawn[i]) < 1e-9, `sought to ${i}`);
  for (let i = x + 1; i <= x + 15; i++) assert.ok(gap(at(i), drawn[i]) < 1e-4, `plays on as before at ${i}`);
});
