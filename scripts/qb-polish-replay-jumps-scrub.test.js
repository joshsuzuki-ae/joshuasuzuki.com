// Scrubbing and holding First Person's replay tapes: the spacing between
// players stands still on a held dead frame, the catch ease follows the
// moment shown (qb/js/gameday/tape-scrub.js, qb/gfx/anim/ease.js), and a
// seek puts back the spacing drawn there (tape-kept.js, tape-kept-round.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { replayViewState, createStateOverlay } from "../qb/fp/js/view.js";
import { createDriver } from "../qb/gfx/anim/driver.js";
import { tapeEase } from "../qb/gfx/anim/ease.js";
import { parseClips } from "../qb/js/gameday/captured.js";
import { resolveTheme } from "../qb/js/render/teams.js";
import { createCatchEase, createApart, createRoundQb, createMotion, momentOf, catchEased, aheadX, aheadY } from "../qb/js/gameday/motion.js";
import { rememberApart } from "../qb/js/gameday/tape-kept.js";
import { rememberRoundQb } from "../qb/js/gameday/tape-kept-round.js";
import { scrubbable, spacingDt } from "../qb/js/gameday/tape-scrub.js";
import { SOLID } from "../qb/js/sim/solid.js";
import { DT, PHASES, played } from "./qb-camera-plays.js";

// Runs `fn` on snaps without solid bodies.
function unsolid(fn) {
  const was = SOLID.on;
  SOLID.on = false;
  try { return fn(); } finally { SOLID.on = was; }
}

// A catch with a hop onto the ball of over 0.3 yd, and a sack.
const PASS = played("2026-12-29", "mcvay", "best");
const SACK = played("2027-01-01", "shanahan", "hold");
// The same sack without solid bodies, where more of the spacing is drawn.
const LOOSE = unsolid(() => played("2027-01-01", "shanahan", "hold"));
const bytes = fs.readFileSync(new URL("../qb/js/gameday/assets/mocap.bin", import.meta.url));
const clips = parseClips(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const theme = resolveTheme({ playbook: "reid", seedKey: "scrub", kickoff: "day", weather: { kind: "clear" } });
const src = (f) => fs.readFileSync(new URL(`../qb/${f}`, import.meta.url), "utf8");

const phaseAt = (P, i) => PHASES[P.frames[i][P.frames[i].length - 1]];
const catchStep = (P) => P.frames.findIndex((f, i) => i > 0 && phaseAt(P, i - 1) === "air" && phaseAt(P, i) !== "air");

// Puts the players back where step `x` (with its fraction) has them.
function show(P, x, { paused = false, told = true } = {}) {
  const last = P.frames.length - 1, at = Math.max(0, Math.min(last, x)), i = Math.floor(at), f = P.frames[i];
  [...P.s.offense, ...P.s.defense].forEach((p, k) => ([p.x, p.y, p.facing, p.vx, p.vy, p.down] = f.subarray(k * 7, k * 7 + 6)));
  const fraction = i < last ? at - i : 0;
  const tape = { t: (i + 1 + fraction) * DT, step: i, fraction, phase: phaseAt(P, i), holding: paused, paused, duration: P.frames.length * DT };
  if (told && P.s.catchFrom) tape.catchStep = catchStep(P);
  return tape;
}
// The same play with its tape one step ahead, as after pre-snap motion.
const late = (P) => ({ s: P.s, frames: [P.frames[0], ...P.frames] });

function easer(P, make, opts = {}) {
  const overlay = createStateOverlay(), ease = make();
  return (x, cut = false) => {
    const tape = show(P, x, opts), play = momentOf(replayViewState(P.s, tape, overlay), tape);
    const e = ease.update(play, { now: 1, lead: tape.fraction * DT, replay: false, deadFor: 0, cut }, cut);
    return e ? Math.hypot(e.dx, e.dy) : 0;
  };
}
const EASES = { standard: createCatchEase, new: () => tapeEase(createCatchEase()) };
const hop = Math.hypot(PASS.s.catchFrom.x - PASS.s.catchPoint.x, PASS.s.catchFrom.y - PASS.s.catchPoint.y);

test("only First Person's tapes are scrubbable", () => {
  const tape = show(PASS, 10);
  assert.ok(scrubbable(momentOf(replayViewState(PASS.s, tape), tape)));
  assert.ok(!scrubbable(momentOf(PASS.s, tape)));
  assert.ok(!scrubbable(PASS.s));
});

test("spacing stands still while a tape is held on a dead frame", () => {
  const end = SACK.frames.length - 1, tape = show(SACK, end, { paused: true });
  const play = momentOf(replayViewState(SACK.s, tape), tape);
  assert.equal(spacingDt(play, DT), 0);
  assert.equal(spacingDt(momentOf(SACK.s, tape), DT), DT, "QB1's tape is as it was");
  assert.equal(spacingDt(SACK.s, DT), DT, "and so is the field after the whistle");
  const mid = show(SACK, 60);
  assert.equal(spacingDt(momentOf(replayViewState(SACK.s, mid), mid), DT), DT);

  show(SACK, end);
  const men = () => [...SACK.s.offense, ...SACK.s.defense].map((p) => ({ p, x: p.x, y: p.y }));
  const apart = createApart();
  apart.update(men(), 1, DT, true, false, DT);
  apart.update(men(), 1, DT, false, true, DT);
  const a = men();
  apart.update(a, 1, DT, false, true, spacingDt(play, DT));
  let b;
  for (let i = 0; i < 30; i++) apart.update((b = men()), 1, DT, false, true, spacingDt(play, DT));
  assert.ok(a.some((m, i) => m.x !== men()[i].x || m.y !== men()[i].y), "someone is eased apart");
  assert.deepEqual(b.map((m) => [m.x, m.y]), a.map((m) => [m.x, m.y]));

  const scene = src("js/gameday/scene.js");
  assert.match(scene, /const spaceDt = spacingDt\(play, playDt\);/);
  assert.match(scene, /roundQb\.update\(list, play, \{[^}]*dt: spaceDt/);
  assert.match(scene, /apart\.update\(list, figScale, dt, cut, !presnap, spaceDt\)/);
});

test("the catch ease starts on the first step that shows the catch", () => {
  assert.ok(hop > 0.3);
  const was = PASS.s.catchFrom.t;
  try {
    for (const [name, make] of Object.entries(EASES)) {
      for (const hair of [0, 1e-13, -1e-13]) for (const P of [PASS, late(PASS)]) for (const told of [true, false]) {
        PASS.s.catchFrom.t = was + hair;
        const c = catchStep(P), at = easer(P, make, { told }), what = `${name} hair ${hair} late ${P !== PASS} told ${told}`;
        for (let x = c - 6; x < c; x += 0.5) assert.equal(at(x), 0, `${what}: nothing while the ball is in the air`);
        assert.ok(Math.abs(at(c) - hop) < 1e-9, `${what}: all of it on the catch`);
        assert.ok(at(c + 1) < hop && at(c + 1) > hop * 0.8, what);
        assert.equal(at(c + 30), 0, what);
      }
    }
  } finally { PASS.s.catchFrom.t = was; }
});

test("a seek into the catch ease shows what playing there shows", () => {
  for (const [name, make] of Object.entries(EASES)) for (const P of [PASS, late(PASS)]) {
    const c = catchStep(P), at = easer(P, make), played = [];
    for (let x = c - 4; x < c + 8; x += 0.5) played.push([x, at(x)]);
    for (const [x, want] of [...played].reverse()) {
      assert.ok(Math.abs(at(x, true) - want) < 1e-9, `${name}: sought to ${x - c}`);
      assert.ok(Math.abs(at(x) - want) < 1e-9, `${name}: held at ${x - c}`);
    }
    // Straight in, before the catch was ever played.
    assert.ok(Math.abs(easer(P, make)(c + 2, true) - played.find(([x]) => x === c + 2)[1]) < 1e-9, name);
    at(c + 1, true);
    assert.equal(catchEased(PASS.s).id, PASS.s.catchFrom.id, "the ball keeps to his hands");
  }
});

test("QB1's tape and live play ease the catch as before", () => {
  const c = catchStep(PASS);
  for (const make of Object.values(EASES)) {
    const tape = show(PASS, c + 1), ease = make();
    assert.equal(ease.update(momentOf(PASS.s, tape), { now: 1, cut: true }, true), null);
  }
  const live = createCatchEase();
  assert.equal(live.update(PASS.s, { now: 1, cut: true }), null);
});

test("the new renderer draws the catcher in the same place however the moment is reached", () => {
  const P = late(PASS), c = catchStep(P), id = P.s.catchFrom.id, overlay = createStateOverlay();
  const d = createDriver(clips, theme, false, false);
  const hide = new Set([...P.s.offense, ...P.s.defense].filter((p) => p.id !== id).map((p) => p.id));
  let now = 1;
  const at = (x, paused = false, cut = false) => {
    const tape = show(P, x, { paused });
    now += DT;
    const f = d.update({ state: replayViewState(P.s, tape, overlay), theme, now, lead: 0, replay: true, tape, cut, hide });
    return [f.list[0].x, f.list[0].y];
  };
  const seen = new Map();
  for (let x = c - 10; x <= c + 20; x++) seen.set(x, at(x, false, x === c - 10));
  const same = (x, cut) => {
    const [a, b] = at(x, true, cut), [u, v] = seen.get(x);
    assert.ok(Math.hypot(a - u, b - v) < 1e-6, `step ${x - c}`);
  };
  same(c + 1);
  same(c + 1);
  same(c - 9);
  same(c + 2);
  same(c + 3, true);
});

// The standard renderer's spacing over a tape, driven as scene.js drives it.
function spacer(P, { apart = rememberApart(createApart()), round = null, qb1 = false, scale = 1 } = {}) {
  const overlay = createStateOverlay(), motion = createMotion();
  let last = null, now = 1;
  return (x, { paused = false, cut = false, eyes } = {}) => {
    const tape = show(P, x, { paused }), lead = tape.fraction * DT;
    const play = momentOf(qb1 ? P.s : replayViewState(P.s, tape, overlay), tape);
    now += DT;
    cut = cut || last === null || x < last;
    const dt = cut ? 0 : Math.min(0.1, (x - last) * DT);
    last = x;
    const ctx = { state: play, lead, huddle: false, fallers: null, deadFor: 0, replay: true, snap: cut, eyes, eyesUp: 0, alone: false, playDt: dt, gentleTurns: true };
    const list = [...P.s.offense, ...P.s.defense].map((p) => ({ p, pose: motion.pose(p, ctx, now), x: aheadX(p, lead), y: aheadY(p, lead), fixed: p.id === eyes }));
    const spaceDt = spacingDt(play, dt);
    if (round) {
      if (round.frame) round.frame(play, lead, eyes, scale, DT);
      round.update(list, play, { scale, dt: spaceDt, lead, cut, eyes });
    } else {
      if (apart.frame) apart.frame(play, lead, eyes, scale, DT);
      apart.update(list, scale, DT, cut, true, spaceDt);
    }
    return list.map((it) => [it.x - aheadX(it.p, lead), it.y - aheadY(it.p, lead)]);
  };
}
const gap = (a, b) => Math.max(...a.map((v, i) => Math.hypot(v[0] - b[i][0], v[1] - b[i][1])));

function playThrough(at, n, by = 1) {
  const seen = [];
  for (let x = 0; x <= n; x += by) seen.push(at(x));
  return seen;
}

// The step at which settling afresh differs most from playing there.
function worstStep(P, seen, make) {
  let worst = [0, 0];
  for (let x = 20; x < seen.length - 20; x += 10) {
    const g = gap(make()(x), seen[x]);
    if (g > worst[0]) worst = [g, x];
  }
  return worst;
}

// Plays `P` through, then seeks about in it and expects the spacing drawn.
function soughtBack(P, scale) {
  const n = Math.min(200, P.frames.length - 1), plain = () => spacer(P, { apart: createApart(), scale });
  const bare = playThrough(plain(), n);
  const at = spacer(P, { scale }), seen = playThrough(at, n);
  seen.forEach((s, x) => assert.equal(gap(s, bare[x]), 0, `first pass unchanged at ${x}`));
  const [was, x] = worstStep(P, seen, plain);
  assert.ok(was > 0.1, `settling afresh differs (${was})`);
  const held = { paused: true };
  assert.ok(gap(at(x, held), seen[x]) < 1e-5, "sought back");
  assert.ok(gap(at(x, held), seen[x]) < 1e-5, "held");
  assert.ok(gap(at(x + 15, held), seen[x + 15]) < 1e-5, "sought forward");
  for (let i = x + 15; i >= x - 10; i--) assert.ok(gap(at(i, held), seen[i]) < 1e-5, `dragged back to ${i}`);
  for (let i = x - 10; i <= x; i++) assert.ok(gap(at(i, held), seen[i]) < 1e-5, `dragged on to ${i}`);
  assert.ok(gap(at(x, { paused: true, cut: true }), seen[x]) < 1e-5, "cut on the same moment");
  let prev = seen[x];
  for (let i = x + 1; i <= x + 20; i++) {
    const now = at(i);
    assert.ok(gap(now, prev) < 0.2, `no hop playing on at ${i}`);
    assert.ok(gap(now, seen[i]) < 0.1, `plays on as before at ${i}`);
    prev = now;
  }
  const mid = at(x - 5.5, held);
  const want = seen[x - 6].map((v, i) => [(v[0] + seen[x - 5][i][0]) / 2, (v[1] + seen[x - 5][i][1]) / 2]);
  assert.ok(gap(mid, want) < 0.02, "between two kept steps");
  // From the helmet nothing was kept, so it settles as it did.
  const eyes = P.s.qb.id;
  assert.ok(gap(at(x, { paused: true, cut: true, eyes }), plain()(x, { eyes })) < 0.05);
}

test("spacing sought back to a played step is what was drawn there", () => {
  soughtBack(LOOSE, 1);
  assert.match(src("js/gameday/scene.js"), /rememberApart\(createApart\(\)\)[\s\S]*apart\.frame\(play, pLead, frame\.eyes, figScale, dt\);\n\s*apart\.update\(/);
});

test("with solid bodies the spacing sought back to is what was drawn there", () => {
  assert.equal(SACK.s.solid, 1);
  // Drawn larger, as on a phone held upright, where more of them need room.
  soughtBack(SACK, 1.75);
});

test("spacing on a step never played, and on QB1's tape, is as it was", () => {
  const run = (at, path = [150, 151, 152, 60, 61, 100, 101], paused = true) => path.map((x) => at(x, { paused }));
  const a = run(spacer(SACK)), b = run(spacer(SACK, { apart: createApart() }));
  a.forEach((s, i) => assert.equal(gap(s, b[i]), 0));
  const path = [...Array(100).keys(), 60, 61, 90];
  const c = run(spacer(SACK, { qb1: true }), path, false), d = run(spacer(SACK, { apart: createApart(), qb1: true }), path, false);
  c.forEach((s, i) => assert.equal(gap(s, d[i]), 0));
});

test("the new renderer spaces players alike however the moment is reached", () => {
  const P = SACK, overlay = createStateOverlay(), d = createDriver(clips, theme, false, false);
  let now = 1;
  const at = (x, paused = false, cut = false) => {
    const tape = show(P, x, { paused });
    now += DT;
    return d.update({ state: replayViewState(P.s, tape, overlay), theme, now, lead: 0, replay: true, tape, cut }).list.map((it) => [it.x, it.y]);
  };
  const seen = playThrough((x) => at(x, false, x === 0), 150);
  for (const x of [60, 120, 90, 140, 30]) assert.ok(gap(at(x, true), seen[x]) < 1e-4, `step ${x}`);
});

test("the bend round the quarterback is put back on a seek", () => {
  const P = LOOSE, n = Math.min(200, P.frames.length - 1);
  const plain = () => spacer(P, { round: createRoundQb() });
  const at = spacer(P, { round: rememberRoundQb(createRoundQb()) }), seen = playThrough(at, n);
  playThrough(plain(), n).forEach((s, x) => assert.equal(gap(s, seen[x]), 0, `first pass unchanged at ${x}`));
  const [was, x] = worstStep(P, seen, plain);
  assert.ok(was > 0.1, `settling afresh differs (${was})`);
  assert.ok(gap(at(x, { paused: true }), seen[x]) < 1e-9);
  assert.ok(gap(at(x + 15, { paused: true }), seen[x + 15]) < 1e-9);
  assert.ok(gap(at(x, { paused: true }), seen[x]) < 1e-9);
  for (let i = x + 1; i <= x + 20; i++) assert.ok(gap(at(i), seen[i]) < 1e-6, `plays on as before at ${i}`);
  assert.match(src("js/gameday/scene.js"), /rememberRoundQb\(createRoundQb\(\)\)[\s\S]*roundQb\.frame\(play, pLead, frame\.eyes, figScale, dt\);\n\s*roundQb\.update\(/);
});

test("with solid bodies nobody bends round the quarterback, played or sought", () => {
  const P = SACK, n = Math.min(200, P.frames.length - 1), none = (m, what) => assert.ok(m.every((v) => v[0] === 0 && v[1] === 0), what);
  assert.equal(P.s.solid, 1);
  const at = spacer(P, { round: rememberRoundQb(createRoundQb()) });
  playThrough(at, n).forEach((m, x) => none(m, `played to ${x}`));
  none(at(60, { paused: true }), "sought back");
  none(at(75, { paused: true }), "sought forward");
  for (let i = 76; i <= 95; i++) none(at(i), `plays on at ${i}`);
  none(spacer(P, { round: createRoundQb() })(60), "settled afresh");
});
