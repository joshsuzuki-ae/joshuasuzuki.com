// Detours round the quarterback on the tape of a play watched live from
// the helmet, where none were recorded (qb/gfx/anim/avoid.js). What the
// first playing from the snap shows is what later looks show too.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DT, PHASES, played, record } from "./qb-camera-plays.js";
import { command, step } from "../qb/js/sim/engine.js";
import { startSnap } from "../qb/js/sim/game.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { SOLID } from "../qb/js/sim/solid.js";
import { PLAYBOOKS } from "../qb/js/sim/playbooks.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import { createStateOverlay, replayViewState } from "../qb/fp/js/view.js";
import { parseClips } from "../qb/js/gameday/captured.js";
import { resolveTheme } from "../qb/js/render/teams.js";
import { createDriver } from "../qb/gfx/anim/driver.js";
import { createAvoid, fakePlan } from "../qb/gfx/anim/avoid.js";

const b = fs.readFileSync(new URL("../qb/js/gameday/assets/mocap.bin", import.meta.url));
const clips = parseClips(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
const theme = resolveTheme({ playbook: "shanahan", seedKey: "detour", kickoff: "day", weather: { kind: "clear" } });
const far = (a, c) => Math.hypot(a[0] - c[0], a[1] - c[1]);

// Runs `fn` on snaps without solid bodies, where teammates are drawn
// detouring round the quarterback.
function unsolid(fn) {
  const was = SOLID.on;
  SOLID.on = false;
  try { return fn(); } finally { SOLID.on = was; }
}

// A play of `book` built here and held until the whistle, for when no
// fixture's snap has a detour to follow.
function built(formation, concept, book, seed) {
  const play = PLAYBOOKS[book].plays.find((p) => p.concept === concept && (p.formations || []).includes(formation));
  const s = startSnap({ knobs: KNOBS, options: { snapOptions: { ...SNAP_OPTIONS, playerEyes: true } } }, { seed, los: 35, ballX: 26.67, dir: 1, down: 1, togo: 10, formation, concept, kill: "verts", coverage: "cover3", book, play, motion: null });
  command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) { command(s, { type: "hut" }); step(s); }
  const frames = [];
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) { step(s); record(s, frames); }
  assert.equal(s.phase, "dead");
  return { s, frames };
}

// The simulation keeps teammates clear of the quarterback, so a receiver
// on this tape is run straight across just behind him, `MEET` steps in.
const MEET = 110, PACE = 6;
function crossing(G) {
  const { s, frames } = G, men = [...s.offense, ...s.defense];
  const q = men.indexOf(s.qb) * 7, k = men.indexOf(s.offense.find((p) => p.pos === "WR")) * 7;
  const x = frames[MEET][q], y = frames[MEET][q + 1] - 0.15;
  frames.forEach((f, i) => f.set([x + (i - MEET) * PACE * DT, y, 0, PACE, 0, 0], k));
  return G;
}

// A play in which a teammate goes round the quarterback: ["fixture", date,
// book] or ["built", formation, concept, book, seed].
const PLAY = ["built", "ucDoubles", "dagger", "mcvay", 1];
const play = () => crossing({ fixture: (date, book) => played(date, book, "best"), built }[PLAY[0]](...PLAY.slice(1)));
const G = unsolid(play);

function rig(more = { steadyEye: true }, P = G) {
  const D = createDriver(clips, theme), ov = createStateOverlay(), all = [...P.s.offense, ...P.s.defense];
  let now = 1;
  const R = {};
  R.show = (i, { cut = false, held = false } = {}) => {
    const f = P.frames[i];
    all.forEach((p, k) => ([p.x, p.y, p.facing, p.vx, p.vy, p.down] = f.subarray(k * 7, k * 7 + 6)));
    const tape = { t: (i + 1) * DT, step: i, fraction: 0, phase: PHASES[f.at(-1)], holding: held, paused: held };
    const d = D.update({ state: replayViewState(P.s, tape, ov), theme, now: (now += DT), lead: 0, replay: true, tape, cut, ...more });
    const m = new Map(d.list.map((it) => [it.p.id, it.avoid ? it.avoid.slice(0, 2) : [0, 0]]));
    // Where each man stands against the quarterback, spacing included.
    const q = d.list.find((it) => it.p.id === P.s.qb.id);
    m.at = new Map(d.list.map((it) => [it.p.id, [it.x - q.x, it.y - q.y]]));
    m.off = new Map(d.list.map((it) => [it.p.id, Math.hypot(it.x - it.p.x, it.y - it.p.y)]));
    return m;
  };
  R.play = (from, to, into = [], cut = true) => { for (let i = from; i <= to; i++) into[i] = R.show(i, { cut: cut && i === from }); return into; };
  R.seek = (i) => R.show(i, { cut: true, held: true });
  return R;
}
const gap = (A, B) => Math.max(...[...A].map(([id, a]) => far(a, B.get(id))));
const most = (run) => Math.max(...run.filter(Boolean).flatMap((m) => [...m.values()].map((a) => Math.hypot(...a))));
const hop = (run, from, to) => { let h = 0; for (let i = from + 1; i <= to; i++) h = Math.max(h, gap(run[i], run[i - 1])); return h; };

// The steps below were laid out for a detour that begins at step 33 and
// are moved along to where this one begins. The tape is still played from
// the snap, where its record begins.
const END = Math.min(260, G.frames.length - 2);
const whole = rig().play(0, END);
const size = whole.map((m) => most([m]));
let FROM = size.indexOf(Math.max(...size));
while (FROM > 0 && size[FROM - 1] > 0.1) FROM--;
const SHIFT = 4 * Math.max(0, Math.floor(Math.min(FROM - 33, END - 150) / 4)); // in whole steps of a drag
const at = (i) => i + SHIFT, LAST = at(150);

test("scrubbing back shows the detour that was played", () => {
  // Past the whistle a cut drops whatever detour is left.
  assert.ok(G.frames.length > LAST && PHASES[G.frames[LAST].at(-1)] !== "dead", `the whistle comes before step ${LAST}`);
  const R = rig(), run = R.play(0, LAST);
  assert.ok(most(run) > 0.5, `someone detours (${most(run)})`);
  for (let i = LAST; i >= 0; i -= 7) {
    const m = R.seek(i);
    assert.ok(gap(m, run[i]) < 1e-6, `scrubbed to ${i}`);
    // The spacing kept under the detour is the one it was laid on.
    for (const [id, a] of run[i]) if (Math.hypot(...a) > 0.05) assert.ok(far(m.at.get(id), run[i].at.get(id)) < 0.01, `${id} stands elsewhere at ${i}`);
  }
  R.seek(at(30));
  for (let i = at(33); i < at(90); i += 3) assert.ok(gap(R.show(i, { held: true }), run[i]) < 1e-6, `dragged to ${i}`);
  R.seek(at(35));
  const again = R.play(at(36), LAST, [], false);
  for (let i = at(36); i <= LAST; i++) assert.ok(gap(again[i], run[i]) < 1e-6, `resumed, at ${i}`);
});

test("a first playing broken off is carried on smoothly and kept whole", () => {
  const R = rig(), run = R.play(0, at(40));
  assert.ok(most(run) > 0.1, "broken off mid-detour");
  R.seek(at(20));
  R.play(at(21), at(45), run, false);
  // A cut to another shot of the same moment.
  R.play(at(46), LAST, run, true);
  assert.ok(hop(run, at(21), LAST) < 0.12, `moves ${hop(run, at(21), LAST)} yd in a frame`);
  for (let i = at(41); i <= LAST; i++) assert.ok(gap(run[i], whole[i]) < 0.15, `at ${i} it is ${gap(run[i], whole[i])} yd off an unbroken playing`);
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
  for (let i = at(20); i <= at(100); i += 4) { const m = R.seek(i); off = Math.max(off, gap(m, dragged[i])); assert.ok(gap(m, free.seek(i)) < 1e-6, `looked back at ${i}`); }
  assert.ok(off > 0.1, `the drag differs from a fresh look (${off})`);
  // The first real playing is what stays.
  const run = R.play(0, LAST);
  for (let i = 0; i <= LAST; i += 5) assert.ok(gap(R.seek(i), run[i]) < 1e-6, `scrubbed to ${i}`);
});

test("dragging on past where a playing stopped does not extend what is kept", () => {
  const R = rig(), run = R.play(0, at(30));
  R.show(at(30), { held: true });
  const dragged = drag(R, at(34), at(130));
  assert.ok(most(dragged) > 0.1);
  // The same history where no detour is kept. The spacing under them is
  // remembered from the drag (gameday/tape-kept.js), so it must match.
  const free = rig({});
  free.play(0, at(30));
  free.show(at(30), { held: true });
  drag(free, at(34), at(130));
  let off = 0;
  for (let i = at(50); i <= at(130); i += 8) { const m = R.seek(i); off = Math.max(off, gap(m, dragged[i])); assert.ok(gap(m, free.seek(i)) < 1e-6, `looked back at ${i}`); }
  assert.ok(off > 0.1, `the drag differs from a fresh look (${off})`);
  // Playing on through it extends the record as if nothing was dragged.
  R.seek(at(20));
  R.play(at(21), LAST, run, false);
  for (let i = at(31); i <= LAST; i++) assert.ok(gap(run[i], whole[i]) < 0.15, `at ${i} it is ${gap(run[i], whole[i])} yd off an unbroken playing`);
  for (let i = 0; i <= LAST; i += 5) assert.ok(gap(R.seek(i), run[i]) < 1e-6, `scrubbed to ${i}`);
});

test("a tape that opens held and stops on captions is still kept", () => {
  const R = rig(), run = [];
  R.seek(1); R.show(1, { held: true });
  for (let i = 2; i <= LAST; i++) {
    if (i === at(40) || i === at(80)) { R.show(i, { held: true }); R.show(i, { held: true }); continue; }
    run[i] = R.show(i);
  }
  assert.ok(most(run) > 0.5);
  for (let i = at(41); i < at(80); i++) assert.ok(gap(run[i], run[i === at(41) ? at(39) : i - 1]) < 0.15, `moves on smoothly at ${i}`);
  for (let i = 2; i <= LAST; i += 3) if (run[i]) assert.ok(gap(R.seek(i), run[i]) < 1e-6, `scrubbed to ${i}`);
});

test("games other than First Person work the detour out afresh as before", () => {
  const R = rig({}), run = R.play(0, LAST);
  let worst = 0;
  for (let i = 0; i <= LAST; i += 7) worst = Math.max(worst, gap(R.seek(i), run[i]));
  assert.ok(worst > 0.3, `${worst}`);
});

test("with solid bodies nobody detours round the quarterback, however the moment is reached", () => {
  const P = play(), id = P.s.offense.find((p) => p.pos === "WR").id, end = Math.min(MEET + 60, P.frames.length - 2);
  assert.equal(P.s.solid, 1);
  assert.ok(end > MEET + 20 && PHASES[P.frames[MEET].at(-1)] !== "dead", "he crosses before the whistle");
  const R = rig(undefined, P), run = R.play(0, end);
  assert.equal(most(run), 0, "nobody detours");
  for (let i = MEET - 20; i <= MEET + 20; i++) assert.ok(run[i].off.get(id) < 0.2, `he keeps to his own line at ${i} (${run[i].off.get(id)})`);
  for (let i = end; i >= 0; i -= 7) {
    const m = R.seek(i);
    assert.equal(most([m]), 0, `scrubbed to ${i}`);
    assert.ok(far(m.at.get(id), run[i].at.get(id)) < 0.2, `he stands elsewhere at ${i}`);
  }
  R.seek(MEET - 30);
  for (let i = MEET - 27; i <= MEET + 20; i += 3) assert.equal(most([R.show(i, { held: true })]), 0, `dragged to ${i}`);
  R.seek(MEET - 10);
  assert.equal(most(R.play(MEET - 9, end, [], false)), 0, "resumed");
  assert.equal(most(rig({}, P).play(0, end)), 0, "in other games");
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

test("a back on a fake the simulation laid out keeps its side", () => {
  // He comes up just right of the quarterback, the side a fake would
  // otherwise take, on a fake laid out to meet him on the left.
  const come = (laid, { taped = false, scale = 1 } = {}) => {
    const man = (id, pos, y, vy = 0) => ({ id, pos, side: "O", x: 0, y, vx: 0, vy, home: { x: 0, y }, attrs: { speed: 8 } });
    const qb = man("qb", "QB", 0), rb = Object.assign(man("rb", "RB", -6, 6), { role: "rb", status: "blocking", block: {} });
    const s = { t: 0, phase: "live", los: 1, ballX: 0, qb, offense: [qb, rb], drop: { fake: 1, setTime: 2.4 }, qbStart: qb.home, dropTarget: { x: 0, y: -6 }, qbSet: true, byRole: { rb }, byId: { qb, rb }, ball: {} };
    s.mesh = { kind: "fake", rb: "rb", t0: 0.8, t: 1, t1: 1.2, x: 0, y: 0, given: false };
    if (laid) s.playAction = { kind: "drop", side: -1, rb: "rb", t: 1, go: 0, out: 1.6, then: "block", off: null, cross: false, qb: { x: 0, y: 0 }, at: { x: -0.95, y: 0 } };
    const state = taped ? Object.assign(Object.create(s), { tape: true }) : s, around = createAvoid();
    const plan = fakePlan(state, { state, replay: taped });
    let right = 0;
    for (let i = 0; i < 120; i++) {
      s.t = (i + 1) * DT; rb.y = -6 + 6 * s.t; rb.x = 0.1;
      const list = s.offense.map((p) => ({ p, x: p.x, y: p.y, pose: { kind: "run" } }));
      around(list, { state, replay: taped, playDt: i ? DT : 0 }, scale, DT, !i);
      if (list[1].avoid) right = Math.max(right, list[1].avoid[0]);
    }
    return { side: plan && plan.side, right };
  };
  for (const how of [{}, { taped: true }, { scale: 1.75 }]) {
    const what = JSON.stringify(how), plain = come(false, how), kept = come(true, how);
    assert.equal(plain.side, 1, what);
    assert.ok(plain.right > 0.3, `${what}: without one he goes round on the right (${plain.right})`);
    assert.equal(kept.side, -1, `${what}: the ball is offered on the laid side`);
    assert.ok(kept.right < 0.01, `${what}: pulled across ${kept.right}`);
  }
});

// A teammate run past a standing quarterback on the measured movement.
// `way(t)` gives [x, y, vx, vy]; `nudge` is what spacing has moved him.
function passBy(way, nudge = [0, 0], more = {}) {
  const man = (id, pos) => ({ id, pos, side: "O", x: 0, y: 0, vx: 0, vy: 0, attrs: { speed: 8 } });
  const qb = man("qb"), rb = Object.assign(man("rb", "RB"), more.man);
  const s = { t: 0, physics: 2, phase: "live", qb, offense: [qb, rb], drop: {}, qbSet: true, byId: {}, ball: {}, ...more.state };
  const around = createAvoid(), out = { most: 0, near: Infinity, low: 0, high: 0, hop: 0 };
  let was = [0, 0];
  for (let i = 0; i < 150; i++) {
    s.t = (i + 1) * DT; [rb.x, rb.y, rb.vx, rb.vy] = way(s.t);
    const list = s.offense.map((p) => ({ p, x: p.x, y: p.y, pose: { kind: "run" } }));
    list[1].x += nudge[0]; list[1].y += nudge[1];
    around(list, { state: s, playDt: i ? DT : 0 }, 1, DT, !i);
    const a = list[1].avoid ? list[1].avoid.slice(0, 2) : [0, 0];
    out.most = Math.max(out.most, Math.hypot(...a)); out.near = Math.min(out.near, Math.hypot(list[1].x, list[1].y));
    out.low = Math.min(out.low, a[1]); out.high = Math.max(out.high, a[1]); out.hop = Math.max(out.hop, far(a, was));
    was = a;
  }
  return out;
}

test("a little spacing against the way he passes does not send him across the quarterback", () => {
  const o = passBy((t) => [-6 + 8 * t, -0.7, 8, 0], [0, 0.13]);
  assert.ok(o.high < 0.01 && o.low < -0.2, `he goes on behind (${o.low}, ${o.high})`);
  assert.ok(o.near > 0.85, `clears the quarterback (${o.near})`);
  // Near dead on, the side spacing gave still stands.
  assert.ok(passBy((t) => [-6 + 8 * t, -0.1, 8, 0], [0, 0.13]).high > 0.5);
});

test("a blocker the simulation takes round the quarterback after the throw is left to it", () => {
  const man = { status: "blocking", block: { by: 0, stepT: 9 } }, state = { phase: "air", pocket: { x: 0, depth: 7 } };
  // Heading at him, then bending round 0.85 yd off as the simulation does.
  const way = (t) => {
    const x = -6 + 5 * t, u = Math.min(1, Math.max(0, (t - 0.75) / 0.3));
    return [x, 0.1 + 0.75 * u, 5, u > 0 && u < 1 ? 0.75 / 0.3 : 0];
  };
  assert.ok(passBy(way, [0, 0], { state: { phase: "air" } }).most > 0.3, "without that he would be steered");
  assert.equal(passBy(way, [0, 0], { man, state }).most, 0);
  // Come too close all the same, he is moved out on his own side.
  const close = passBy((t) => [-6 + 5 * t, 0.5, 5, 0], [0, 0], { man, state });
  assert.ok(close.high > 0.1 && close.low === 0 && close.hop < 0.12, JSON.stringify(close));
});
