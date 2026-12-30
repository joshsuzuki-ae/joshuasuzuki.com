// Scrubbing and holding First Person's replay tapes: the spacing between
// players stands still on a held dead frame, and the catch ease follows
// the moment shown (qb/js/gameday/tape-scrub.js, qb/gfx/anim/ease.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { replayViewState, createStateOverlay } from "../qb/fp/js/view.js";
import { createDriver } from "../qb/gfx/anim/driver.js";
import { tapeEase } from "../qb/gfx/anim/ease.js";
import { parseClips } from "../qb/js/gameday/captured.js";
import { resolveTheme } from "../qb/js/render/teams.js";
import { createCatchEase, createApart, momentOf, catchEased } from "../qb/js/gameday/motion.js";
import { scrubbable, spacingDt } from "../qb/js/gameday/tape-scrub.js";
import { DT, PHASES, PLAYS_OF, played } from "./qb-camera-plays.js";

const PASS = played(...PLAYS_OF.best);
const SACK = played(...PLAYS_OF.sack);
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
