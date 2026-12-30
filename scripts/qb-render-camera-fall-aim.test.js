// The broadcast ending aims at the fall the All-22 replay records on its
// opening hold (qb/gfx/camera/fp-after-fall.js, qb/gfx/render/fall.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DT, PHASES, PLAYS_OF, SHAPES, WORLD, played, handedOff } from "./qb-camera-plays.js";
import { createCore, describeBuilds } from "../qb/gfx/anim/core.js";
import { parseGlb } from "../qb/gfx/anim/gltf.js";
import { parseLibrary } from "../qb/gfx/anim/locomotion/library.js";
import { loadContact } from "../qb/gfx/anim/bundled.js";
import { parseClips } from "../qb/js/gameday/captured.js";
import { resolveTheme } from "../qb/js/render/teams.js";
import { createAftermath } from "../qb/fp/js/motion/aftermath.js";
import { createStateOverlay, replayViewState } from "../qb/fp/js/view.js";
import { createFpReplay } from "../qb/gfx/camera/fp-replay.js";
import { afterWait } from "../qb/gfx/camera/fp-after.js";
import { castOf, fallOf, SPAN } from "../qb/gfx/camera/fp-after-drift.js";
import { readFall } from "../qb/gfx/render/fall.js";

const bytes = (file) => { const b = fs.readFileSync(new URL(`../qb/${file}`, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const theme = resolveTheme({ playbook: "reid", seedKey: "after", kickoff: "day", weather: { kind: "clear" } });
const builds = describeBuilds({ receiver: await parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
const env = { clips: parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds, layers: false };
const contact = await loadContact();

const PLAYS = { catch: played(...PLAYS_OF.best), scramble: played(...PLAYS_OF.scramble), sack: played(...PLAYS_OF.sack), run: handedOff() };
const KEYS = ["x", "y", "facing", "vx", "vy", "down"];
const still = () => 0; // a clock that stands still, so slices go by count

// The replay's opening hold, with the camera's work done before each
// frame is drawn, as main.js orders them.
function rig(P, { calm = false, cam = true } = {}) {
  const { s, frames } = P, last = frames.length - 1, all = [...s.offense, ...s.defense];
  const show = (i) => all.forEach((p, j) => KEYS.forEach((k, n) => (p[k] = frames[i][j * 7 + n])));
  show(last);
  const slot = contact(), calls = [];
  let working = false;
  const update = slot.update;
  slot.update = (v) => { const was = slot.recording ? slot.recording.end : 0; const out = update(v); if (working) calls.push({ cut: !!v.cut, frameless: !v.frame, by: slot.recording.end - was }); return out; };
  const core = createCore({ ...env, contact: slot });
  const players = { core, frame: null }, world = { ...WORLD, parts: { players, theme } };
  const lp = { i: last, speed: 1, paused: false, hold: 1.1 }, app = { frames, loopReplay: lp, replay: null }, view = { mode: "sky" };
  const page = createAftermath({ app, view, picture: () => ({ isNew: true, world: { world } }), carryOn: { holds: () => false }, calm: () => calm });
  const ov = createStateOverlay();
  // The last half second before the whistle is seen live.
  const { t, result, carrier } = s;
  app.loopReplay = null; view.mode = "helmet";
  for (let i = last - 30; i < last; i++) {
    show(i);
    s.phase = PHASES[frames[i].at(-1)]; s.t = t - (last - i) * DT; s.result = null; s.carrier = s.phase === "yac" ? carrier : null;
    core.update({ state: s, theme, now: 0.5 + (i - last + 30) * DT, lead: 0, replay: false, tape: null, cut: i === last - 30, scale: 1, eyes: s.qb.id });
  }
  Object.assign(s, { phase: "dead", t, result, carrier }); show(last);
  app.loopReplay = lp; view.mode = "sky";
  const d = cam ? createFpReplay(world, s, frames, { calm, clock: still }) : null;
  const R = { s, frames, core, slot, world, players, lp, d, calls, set working(v) { working = v; }, now: 1, cut: true, heads: [], ids: [...castOf(s, frames[last]).fallers] };
  R.work = (ms) => { working = true; try { d.work(ms, SHAPES[0]); } finally { working = false; } };
  R.step = (ms = 2) => {
    if (d && !d.ready && !d.failed) R.work(ms);
    if (!lp.paused && lp.hold > 0) { lp.hold -= DT; if (lp.hold <= 0) { lp.i = 0; show(0); } }
    R.now += DT;
    const tape = { t: (lp.i + 1) * DT, step: lp.i, fraction: 0, phase: PHASES[frames[lp.i].at(-1)], holding: lp.paused || lp.hold > 0, paused: lp.paused };
    page.frame(s, tape, DT);
    players.frame = core.update({ state: replayViewState(s, tape, ov), theme, now: R.now, lead: 0, replay: true, tape, cut: R.cut, scale: 1 });
    R.cut = false;
    if (core.drawn.pacedFall) R.heads.push(R.ids.flatMap((id) => [...players.frame.info.get(id).head]));
  };
  R.finish = (ms = 2) => { let n = 0; while (!d.ready && !d.failed && n < 1000) { R.step(ms); n++; } assert.ok(d.ready, "the edit is built"); return n; };
  R.seek = (i) => { Object.assign(lp, { i, hold: 0 }); show(i); };
  R.recorded = () => slot.recording.end - s.t;
  // How far the camera's aim at rest is from where the fall lays him.
  R.miss = () => {
    const fall = readFall(core, s, { play: s, ctx: { replay: true, deadFor: 0 } }, { need: SPAN });
    assert.ok(fall, "a fall was recorded");
    const { tape, shots } = d.built, id = shots.at(-1).subject, r = fall.at(id, 1.2), q = tape.P(id, tape.len + 1.2);
    assert.ok(r, "the subject is in it");
    return Math.hypot(r.x - q.x, r.y - q.y);
  };
  return R;
}

for (const name of Object.keys(PLAYS)) test(`the ending of a ${name} is aimed at the recorded fall, read a little at a time`, () => {
  const R = rig(PLAYS[name]);
  R.step();
  assert.ok(R.core.drawn.pacedFall && R.recorded() < 0.5);
  R.finish();
  assert.ok(R.recorded() >= SPAN - 1e-6, "the fall is recorded far enough");
  assert.ok(R.calls.length > 4, "the recording is carried on in slices");
  for (const c of R.calls) assert.ok(!c.cut && !c.frameless && c.by < 0.1, JSON.stringify(c));
  assert.ok(R.miss() < 0.05, `aim off by ${R.miss()}`);
  assert.equal(R.core.contactError, null);
});

test("reading the fall leaves the All-22 fall as it was", () => {
  const A = rig(PLAYS.catch), B = rig(PLAYS.catch, { cam: false });
  for (let i = 0; i < 80; i++) { A.step(); B.step(); }
  assert.ok(A.calls.length && A.heads.length === B.heads.length);
  A.heads.forEach((h, i) => h.forEach((v, j) => assert.ok(Math.abs(v - B.heads[i][j]) < 0.01, `frame ${i}`)));
});

test("a fall read early on the hold is finished without a cut", () => {
  const R = rig(PLAYS.sack, { cam: false });
  for (let i = 0; i < 10; i++) R.step();
  assert.equal(readFall(R.core, R.s, R.players.frame, { need: SPAN }), null, "other readers are answered as before");
  R.working = true;
  const fall = fallOf(R.world, R.s, R.frames.at(-1));
  R.working = false;
  assert.ok(fall && fall.at(R.s.qb.id, 1.5).down);
  assert.deepEqual(R.calls.map((c) => c.cut), [false]);
});

test("choosing Broadcast early, pausing or leaving the hold does not keep the edit waiting", () => {
  const waited = (how) => {
    const R = rig(PLAYS.scramble, { cam: false });
    R.step();
    const wait = afterWait(R.world, R.s, R.frames, { calm: false, clock: still });
    assert.equal(wait(2), true);
    R.step();
    const ms = how(R) || 2;
    let n = 0;
    while (wait(ms) && n < 500) { R.step(); n++; }
    assert.ok(R.recorded() >= SPAN - 1e-6);
    return n;
  };
  const usual = waited(() => 2);
  assert.ok(waited(() => 6) < usual);
  assert.ok(waited((R) => { R.lp.paused = true; }) < usual);
  assert.ok(waited((R) => { R.seek(10); R.step(); }) < usual);
  for (const how of [(R) => 6, (R) => { R.lp.paused = true; }, (R) => { R.seek(10); }]) {
    const R = rig(PLAYS.scramble);
    for (let i = 0; i < 4; i++) R.step();
    R.finish(how(R) || 2);
    assert.ok(R.miss() < 0.05);
  }
});

test("a recording that will not go on, or a fall that never ends, holds the build only so long", () => {
  const R = rig(PLAYS.sack, { cam: false });
  R.step();
  const f = R.core.drawn, rec = { deadAt: R.s.t, end: R.s.t + 0.5, at: () => new Map() };
  const world = (drawn, update) => ({ parts: { players: { frame: R.players.frame, core: { drawn, aftermath: {}, men: new Map(), contact: { recording: rec, paceFall() {}, update } } } } });
  const count = (w) => { const wait = afterWait(w, R.s, R.frames, { calm: false, clock: still }); let n = 0; while (wait(2) && n < 1000) n++; return n; };
  assert.equal(count(world(f, () => {})), 0);
  assert.ok(count(world(f, () => { rec.end += 1e-4; })) < 200);
  let t = 0;
  const live = { ...f, contactReplay: false, get deadFor() { return (t += DT); } };
  assert.ok(count(world(live, () => assert.fail("a live fall is left alone"))) < 200);
});

test("with no aftermath the build is not held", () => {
  const P = PLAYS.catch, o = { calm: false, clock: still };
  assert.equal(afterWait(WORLD, P.s, P.frames, o), null);
  assert.equal(afterWait(null, P.s, P.frames, o), null);
  assert.equal(afterWait({ fall: () => null }, P.s, P.frames, o), null);
  const R = rig(P, { cam: false });
  R.step();
  assert.equal(afterWait(R.world, P.s, P.frames, { ...o, calm: true }), null);
  R.seek(10); R.step();
  assert.equal(afterWait(R.world, P.s, P.frames, o)(2), false);
});
