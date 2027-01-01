// How a screen called back for offensive pass interference is shown and
// heard (qb/js/gameday/screen-picture.js): bodies, cameras and contact
// follow the completion in `result.calledBack`, and nothing cheers or
// marks it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { FOUL, enforceScreen } from "../qb/js/sim/screen-rules.js";
import * as P from "../qb/js/gameday/screen-picture.js";
import { whoFalls, wonBy, shoveEase, tacklePlan } from "../qb/js/gameday/motion.js";
import { createTurfArt } from "../qb/js/gameday/turf-art.js";
import * as v from "../qb/fp/js/view.js";
import { readPlay } from "../qb/fp/js/camera/replay-tape.js";
import { bakeFilm } from "../qb/fp/js/camera/replay-film.js";
import { bakeHelmet } from "../qb/fp/js/camera/replay-helmet.js";
import { earlyBanner, bannerOf, bannerPlan, bannerHold } from "../qb/fp/js/hud/live-banner-words.js";
import { yardageState } from "../qb/fp/js/yardage.js";
import { holdOf } from "../qb/fp/js/camera/watch-follow.js";
import { markHold } from "../qb/fp/js/camera/hold-mark.js";
import { createAftermath } from "../qb/fp/js/motion/aftermath.js";
import { createDirector, verdict } from "../qb/fp/js/audio/director.js";
import { reactionTo } from "../qb/fp/js/audio/crowd.js";
import { SOUNDS } from "../qb/fp/js/audio/sounds.js";
import { FLAG_VERDICT, FLAG_WHISTLE, FLAG_BLOW, mayFlag } from "../qb/fp/js/audio/screen-picture.js";
import { crowdReaction } from "../qb/js/audio/plan.js";
import { wireSound } from "../qb/js/app/sound-wiring.js";
import { EV, createGameEvents } from "../qb/js/app/game-events.js";
import { falls } from "../qb/gfx/anim/aftermath.js";
import { findTackle, boundsOf } from "../qb/gfx/anim/pairs/sim-adapter.js";
import { readOutcome, castScene } from "../qb/gfx/anim/layers/react/cast.js";
import { createIdle, stepIdle } from "../qb/gfx/anim/layers/react/idle.js";
import { readTape, analyze } from "../qb/gfx/camera/replay.js";
import { TAIL, tailFor } from "../qb/gfx/camera/fp-after.js";
import { castOf } from "../qb/gfx/camera/fp-after-drift.js";
import { createLink, outcomeOf } from "../qb/gfx/stadium/link.js";
import { createWatch } from "../qb/gfx/sideline/watch.js";
import { createShapes, STRIDE } from "../qb/gfx/overlay/shapes.js";
import { layDown } from "../qb/gfx/overlay/index.js";
import { drawFlag as layFlag } from "../qb/gfx/overlay/screen-picture.js";
import { DT, KEYS, PHASES, SHAPES, record, build, camera, see, finite, inside, onScreen } from "./qb-camera-plays.js";
import { screenSetup, screenSnap, playScreen } from "./qb-sim/screen-snaps.mjs";

const onTime = (s) => Math.max(s.screen.rules.readyAt, s.drop.setTime, 0.6);
const late = (d) => (s) => s.screen.rules.turnAt + d;
const make = (i, more = {}) => screenSnap(screenSetup(i, more).setup, { calm: true, extra: { throwSeed: 100 + i } });

function taped(i, at, each = () => {}, more) {
  const s = make(i, more), frames = [];
  playScreen(s, at, { type: "bullet", each: (q) => { record(q, frames); each(q, frames); } });
  return { i, at, s, frames, play: readPlay(s, frames) };
}
// The first of these late throws that ends as wanted, or else of others on
// the snaps `more` gives.
function find(tries, want, more) {
  for (const [i, d] of tries) {
    const T = taped(i, late(d));
    if (want(T.s.result, T.s)) return T;
  }
  for (let n = 0; n < 60; n++) {
    const i = more(n), d = [0.8, 1, 1.2][n % 3];
    const s = make(i);
    playScreen(s, late(d), { type: "bullet" });
    if (want(s.result, s)) return taped(i, late(d));
  }
  assert.fail("no flagged screen among the tries");
}
const accepted = (r) => r.kind === "penalty";
const GAIN = find([[10, 0.8], [7, 1.2], [13, 0.8], [35, 0.8], [4, 1.2], [9, 1.2]], (r, s) => accepted(r) && !r.calledBack.td && !r.calledBack.oob && r.calledBack.by && r.calledBack.yards >= s.togo, (n) => n);
const SCORE = find([[26, 0.8], [25, 1.2], [24, 1], [27, 1.2], [28, 0.8], [29, 1.2], [62, 0.8], [61, 1.2]], (r, s) => accepted(r) && r.calledBack.td && !(s.misses && s.misses.length), (n) => 24 + 36 * Math.floor(n / 6) + (n % 6));
const CLEAN = taped(1, onTime);

// The same play with another result in place.
function withResult(s, r, fn) {
  const was = s.result;
  s.result = r;
  try { return fn(s); } finally { s.result = was; }
}
const stood = (s) => ({ ...s.result.calledBack, t: s.result.t, timeToThrow: s.result.timeToThrow });
const byHand = (was, more = {}) => ({ kind: "penalty", why: FOUL, yards: -10, by: "o_Z", catcher: was.catcher, penalty: { foul: FOUL, yards: 10, by: "o_Z", on: "d_RCB", pass: 4, contact: 6, zone: "clear" }, calledBack: was, t: 5, timeToThrow: 2.5, ...more });
const cam = (c) => KEYS.map((k) => c[k]);

test("only a called-back play is read as the completion it was", () => {
  for (const r of [null, undefined, { kind: "complete", yards: 8 }, { kind: "delay", yards: -5 }, { kind: "complete", yards: 2, declined: true }, { kind: "penalty" }]) {
    assert.equal(P.asPlayed(r), r);
    assert.equal(P.calledBack(r), false);
  }
  const r = GAIN.s.result, a = P.asPlayed(r);
  assert.equal(a.kind, "complete");
  assert.equal(a.yards, r.calledBack.yards);
  assert.equal(a.by, r.calledBack.by);
  assert.equal(a.t, r.t);
  assert.equal(a.penalty, r.penalty);
  assert.equal(P.asPlayed(r), a, "one copy a result");
  assert.equal(r.calledBack.penalty, undefined, "the engine's result is left alone");
  const h = byHand({ kind: "complete", yards: 9.8, catcher: "o_Y" });
  P.asPlayed(h);
  Object.assign(h.calledBack, { td: true, yards: 10 });
  assert.ok(P.asPlayed(h).td, "a touchdown marked later comes through");
});

test("the tackle brings the same men down", () => {
  const { s } = GAIN;
  const read = (q) => ({ falls: [...whoFalls(q)], after: falls(q), pair: findTackle(q) && [findTackle(q).a.id, findTackle(q).b.id], bounds: boundsOf(q), plan: !!tacklePlan(q, whoFalls(q)) });
  const got = read(s);
  assert.equal(got.falls.length, 2);
  assert.ok(got.falls.includes(s.result.catcher));
  assert.deepEqual(got.pair, [s.result.catcher, s.result.calledBack.by]);
  assert.deepEqual(got, withResult(s, stood(s), read));
  assert.equal(markHold(s), null, "no yardage mark to rest him on");

  const out = { ...s.result, calledBack: { ...s.result.calledBack, oob: true } };
  const shove = (q) => shoveEase(q, 0.3).map((o) => ({ ...o }));
  assert.deepEqual(withResult(s, out, shove), withResult(s, { ...stood(s), oob: true }, shove));

  // The All-22 replay holds its end for the fall.
  const told = [];
  const app = { frames: GAIN.frames, loopReplay: { i: GAIN.frames.length - 1, hold: 0.5, speed: 1, paused: false }, replay: null };
  const picture = { isNew: true, world: { world: { parts: { players: { core: { aftermath: { tell: (n) => (told.push(n && n.state), 1.4) } } } } } } };
  createAftermath({ app, view: { mode: "sky" }, picture: () => picture, calm: () => false }).frame(s, {}, DT);
  assert.equal(told[0], s);
  assert.ok(app.loopReplay.hold > 0.5);
});

test("nobody celebrates a called-back first down or touchdown", () => {
  for (const { s } of [GAIN, SCORE]) {
    assert.equal(wonBy(s), null);
    assert.equal(whoFalls(s).size, s === SCORE.s ? 0 : 2);
    const o = readOutcome(s);
    assert.deepEqual([o.kind, o.won, o.yards], ["flag", "D", 0]);
    const items = [...s.offense, ...s.defense].map((p) => ({ p, x: p.x, y: p.y, v: [0, 0], pose: { kind: "stand" } }));
    const scene = castScene({ play: s, items, ctx: { fallers: whoFalls(s) }, down: () => false, holder: s.byId[s.carrier] });
    assert.equal(scene.hero, s.result.penalty.on);
    for (const c of scene.all) {
      assert.notEqual(c.role, "signal");
      if (c.side === "O") assert.ok(["sore", "glum", "calm"].includes(c.mood), `${c.id} is ${c.mood}`);
    }
    assert.equal(scene.by.get(s.result.by).mood, "sore");
    assert.equal(scene.by.get(s.qb.id).mood, "sore");
    assert.deepEqual(outcomeOf(s), { side: "D", size: 0.5, kind: "penalty" });
  }
  // While he runs with a flag down.
  const { s } = GAIN, man = s.byId[s.carrier];
  const W = createIdle();
  stepIdle(W, { play: s, holder: man, items: [{ p: man, x: man.x, y: s.los + 20 }] });
  assert.equal(W.gain, 0);
  const L = createLink({ theme: {}, stadium: {}, crowd: {}, sideline: {} }, { calm: true });
  const tape = { t: s.yacStart + 0.1, phase: "yac", duration: s.t };
  L.frame({ state: v.replayViewState(s, tape), tape }, null, { now: 1, cheer: 0 });
  assert.equal(L.state.outcome.kind, "penalty");
  L.frame({ state: { ...s, phase: "yac", result: null } }, null, { now: 1.1, cheer: 0 });
  assert.deepEqual(L.state.outcome, { side: null, size: 0, kind: "penalty", home: null });
});

test("the sideline keeps quiet through a long run with a flag down", () => {
  const run = (outcome) => {
    const w = createWatch(), S = w.state;
    const L = { now: 0, dt: 0, cut: true, replay: false, phase: "presnap", ball: [26, 56, 1], los: 60, down: 1, togo: 10, cheer: 0, won: null, since: 0, road: false, calm: true, camera: null, height: 720, t: 0, paused: false, length: 0, outcome: null };
    const tick = () => { L.now += 1 / 30; L.dt = L.cut ? 0 : 1 / 30; w.watch(L); L.cut = false; };
    for (let i = 0; i < 10; i++) tick();
    for (let t = 0; t < 7; t += 1 / 30) {
      L.t = t;
      if (t < 2) [L.phase, L.ball] = ["live", [26, 56, 1.5]];
      else if (t < 3) [L.phase, L.ball] = ["air", [26 - (t - 2) * 10, 56 + (t - 2) * 10, 3]];
      else { [L.phase, L.ball] = ["yac", [16, 66 + (t - 3) * 8, 1.2]]; L.outcome = outcome; }
      tick();
    }
    return S.early.team;
  };
  assert.equal(run(null), 0);
  assert.equal(run({ side: null, size: 0, kind: "penalty", home: null }), -1);
});

test("the live cameras follow the runner and wait for the flag's banner", () => {
  const { s } = GAIN;
  assert.equal(v.postPlayTiming(s), P.FLAG_TIMING);
  assert.equal(v.postPlayTiming(SCORE.s), P.FLAG_TIMING);
  assert.equal(v.postPlayTiming(CLEAN.s), v.POST_PLAY_TIMING.completeTackle);
  assert.equal(v.postPlayTiming({ result: { kind: "delay" } }), v.POST_PLAY_TIMING.instant);
  // Long enough for the flag's banner and the penalty's yards to be read.
  const { whistle, replay } = v.postPlayTiming(s);
  assert.ok(replay > v.POST_PLAY_TIMING.completeTackle.replay);
  const said = earlyBanner(s);
  assert.equal(bannerOf(said).kind, "flag");
  assert.equal(bannerHold(said, replay), replay);
  assert.equal(bannerPlan(bannerOf(said), replay - whistle), "show", "also when it waits for the whistle");
  const yd = yardageState(s);
  assert.deepEqual([yd.yards, yd.tag, yd.final], [s.result.yards, "PENALTY", true]);
  const pp = { elapsed: 0.9, replayAt: 1.6 };
  assert.equal(P.holdForFlag(pp, CLEAN.s.result), false);
  assert.deepEqual(pp, { elapsed: 0.9, replayAt: 1.6 });
  assert.ok(P.holdForFlag(pp, s.result));
  assert.ok(pp.holdForBanner && Math.abs(pp.replayAt - (0.9 + P.FLAG_READ)) < 1e-9);

  const watch = (T, r) => {
    const cams = [camera("helmet"), camera("sky"), camera("sky", { aspect: 0.5, film: { x: 26, half: 12 } })];
    withResult(T.s, r, (q) => {
      for (let i = 0; i < 60; i++) for (const c of cams) {
        see(c.ctx, q);
        c.ctx.deadFor = i * DT;
        v.updateView(c.view, q, c.ctx, DT);
        v.cameraOf(c.view, i * DT, c.cam, c.ctx.aspect);
        assert.ok(finite(c.cam));
      }
    });
    return cams.map((c) => c.cam);
  };
  for (const T of [GAIN, SCORE]) {
    const got = watch(T, T.s.result);
    // Without the push in on a touchdown.
    assert.equal(holdOf(T.s), null);
    assert.deepEqual(got.map(cam), watch(T, { ...stood(T.s), td: false }).map(cam));
    const man = T.s.byId[T.s.carrier], at = onScreen(got[1], 16 / 9, man.x, man.y, 1);
    assert.ok(Math.abs(at.x) < 1 && Math.abs(at.y) < 1);
  }
  // With no carrier named, the film camera goes by the yards run.
  const carrier = s.carrier;
  s.carrier = null;
  try { assert.deepEqual(cam(watch(GAIN, s.result)[1]), cam(watch(GAIN, stood(s))[1])); } finally { s.carrier = carrier; }
});

test("replays follow the catch and frame only the penalty's yards", () => {
  for (const { s, frames, play } of [GAIN, SCORE]) {
    const r = s.result;
    assert.equal(play.kind, "complete");
    assert.ok(play.caught);
    assert.equal(play.all[play.subject].id, r.catcher);
    const plain = withResult(s, stood(s), (q) => readPlay(q, frames));
    assert.ok(plain.mark && !plain.mark.back);
    if (play.mark) assert.equal(play.mark.to, yardageState(s).mark.toY);
    for (const k of ["subject", "other", "tackler", "carrier", "arrive", "end"]) assert.equal(play[k], plain[k], k);
    for (const bake of [bakeFilm, bakeHelmet]) {
      const c = bake(play, SHAPES[0]);
      for (let t = 0; t <= play.len; t += 0.25) assert.ok(finite(c.at(t)));
      const q = play.at(play.subject, play.end);
      assert.ok(inside(c.at(play.end), SHAPES[0], q.x, q.y, 1, 0.1), `${bake.name} keeps the runner in view`);
    }
    const tape = readTape(s, frames), A = analyze(tape, { whistle: true });
    assert.deepEqual([A.kind, A.subject, A.yards, A.td], ["complete", r.catcher, r.calledBack.yards, false]);
    assert.equal(tailFor(tape, A, {}), TAIL);
    const cast = castOf(s, frames.at(-1));
    assert.equal(cast.hero, r.catcher);
    assert.equal(cast.won, null);
  }
  // After a short gain the film camera holds the penalty's mark above the card.
  const { s, play } = find([[7, 0.8], [26, 0.8], [7, 1.2], [35, 0.8], [4, 1.2], [9, 1.2], [0, 0.8], [1, 0.8], [3, 0.8]], (r) => accepted(r) && r.calledBack.yards - r.yards < P.MARK_REACH - 3);
  assert.deepEqual([play.mark.from, play.mark.to, play.mark.back], [s.los, s.los + s.result.yards, true]);
  for (const shape of [{ ...SHAPES[0], under: 0.38 }, SHAPES[2]]) {
    const c = bakeFilm(play, shape).at(play.len), q = play.at(play.subject, play.end);
    assert.ok(inside(c, shape, play.mark.x, play.mark.to, 0, 0.03), "the mark is in view");
    assert.ok(inside(c, shape, q.x, q.y, 1, 0.05), "and so is the runner");
  }
  assert.equal(P.penaltyMark(s, { x: 20, y: s.los + 40, t: 3, who: 1 }), null, "a long run keeps the camera on the runner");
  const d = build(GAIN);
  assert.equal(d.tail, TAIL);
  assert.equal(d.after().fallers.size, 2);
});

test("a yellow flag lies by the foul from the catch on", () => {
  const { s, frames } = GAIN, call = s.throwInfo.screen, c = s.screen.rules.contacts[call.by];
  const t0 = P.flagTime(s), spot = P.flagSpot(s);
  assert.equal(t0, s.events.find((e) => e.kind === "flag").t);
  assert.ok(Math.hypot(spot.x - c.x, spot.y - c.y) < 2.5);
  assert.ok(spot.y > s.los - 0.5);
  assert.deepEqual(P.flagSpot({ ...s, los: s.los - 10 }), spot, "the next line of scrimmage leaves it be");
  for (const ph of ["presnap", "live", "air"]) assert.equal(P.flagAt(s, ph, t0), null);
  const first = P.flagAt(s, "yac", t0), rest = P.flagAt(s, "dead", s.t);
  assert.ok(first.size < 1 && first.ring === 0);
  assert.deepEqual([rest.x, rest.y, rest.size, rest.ring], [spot.x, spot.y, 1, 1]);
  // Without the recorded block it still lies near the foul's depth.
  const guess = P.flagSpot({ ...s, screen: null });
  assert.ok(Math.abs(guess.y + 1.1 - (s.los + call.contact)) < 1.5);
  // A declined flag was thrown all the same.
  const R = { flag: true, call: { ...call } };
  const kept = enforceScreen({ screen: { rules: R }, down: 4, togo: 10 }, { kind: "complete", yards: 3 });
  assert.ok(kept.declined && P.flagAt({ ...s, throwInfo: { screen: R.call } }));

  const art = createTurfArt();
  art.begin();
  assert.ok(P.drawFlag(art, s, 1.5));
  art.end();
  assert.ok(art.mesh.visible);

  const count = (frame) => { const sh = createShapes(); layDown(sh, { lines: false, ...frame }); return sh.count; };
  const o = (s.offense.length + s.defense.length) * 7;
  const at = (i) => ({ t: (i + 1) / 60, step: i, fraction: 0, phase: PHASES[frames[i][o + 4]], duration: frames.length / 60 });
  const before = at(Math.round(t0 * 60) - 10), after = at(Math.round(t0 * 60) + 10);
  const shown = (tape) => ({ state: v.replayViewState(s, tape), tape, replay: true });
  assert.equal(layFlag(createShapes(), shown(before)), false);
  assert.ok(layFlag(createShapes(), shown(after)));
  assert.ok(count({ ...shown(after), bare: true }) > 3);
  assert.equal(count({ state: s, tape: before, replay: true, bare: true }), 0);
  assert.ok(count({ state: s, tape: after, replay: true, bare: true }) > 3);
  assert.ok(count({ state: s }) > 3);
  const sh = createShapes();
  assert.equal(layFlag(sh, { state: s, huddle: true }), false);
  layFlag(sh, { state: s, tape: after }, { snow: true, calm: true });
  for (let i = 0; i < sh.count; i++) assert.ok(Math.hypot(sh.data[i * STRIDE] - spot.x, sh.data[i * STRIDE + 1] - spot.y) < 2.5);
});

function directed() {
  const heard = [], asked = [], lifts = [], facts = [];
  let seed = 7;
  const d = createDirector({
    ear: { x: 26, y: 25, inside: true }, home: () => true, step: () => "step", lift: (x) => lifts.push(x), drop() {}, cut() {},
    ready: (k) => asked.push(k),
    react: (k, o) => { heard.push(`crowd.${k}`); facts.push(o); },
    play: (c, delay, scale, again) => (c.minor || heard.push(`${again ? "again " : ""}${c.name}`), { id: c.name }),
  }, { dice: () => ((seed = (seed * 16807) % 2147483647) / 2147483647) });
  return { d, heard, asked, lifts, facts };
}
function listen(i, at, more) {
  const D = directed();
  let lift = 0;
  const T = taped(i, at, (s, frames) => {
    D.d.tick({ s, frames: frames.length, dt: DT, ready: true });
    if (s.phase === "yac") lift = Math.max(lift, D.lifts.at(-1));
  }, more);
  const frames = T.frames.length;
  for (let k = 0; k < 100; k++) D.d.tick({ s: T.s, frames, dt: DT, ready: true });
  return { ...D, ...T, lift, n: frames };
}

test("the catch and tackle sound, then the long whistle and the crowd's answer to a flag", () => {
  assert.equal(FLAG_BLOW, P.FLAG_TIMING.whistle);
  assert.ok(SOUNDS[FLAG_WHISTLE]);
  for (const offenseHome of [true, false]) {
    assert.ok(reactionTo(FLAG_VERDICT, { offenseHome }).shots.length);
    assert.ok(crowdReaction(FLAG_VERDICT, { offenseHome }).shots.length);
  }
  for (const T of [GAIN, SCORE]) {
    const L = listen(T.i, T.at), said = L.heard.join();
    assert.deepEqual(L.asked, [FLAG_VERDICT]);
    assert.deepEqual(L.heard.filter((h) => h.startsWith("crowd.")), ["crowd.penaltyOffense"], said);
    assert.ok(L.heard.includes("catch") && L.heard.includes("whistleLong"), said);
    assert.equal(L.heard.includes("bodyfall"), T === GAIN, said);
    assert.equal(L.lift, 0, "the crowd holds off while he runs");
    assert.equal(L.facts[0].yards, T.s.result.yards);
    const duration = L.n / 60, tape = { t: duration, duration, key: {}, paused: false };
    L.heard.length = 0;
    L.d.tick({ s: L.s, frames: L.n, tape, dt: DT, ready: true });
    for (tape.t = DT; tape.t < duration; tape.t += DT) L.d.tick({ s: L.s, frames: L.n, tape, dt: DT, ready: true });
    tape.t = duration;
    for (let k = 0; k < 60; k++) L.d.tick({ s: L.s, frames: L.n, tape, dt: DT, ready: true });
    assert.ok(L.heard.includes("again catch"), L.heard.join());
    assert.ok(L.heard.filter((h) => h.startsWith("crowd.")).every((h) => h === "crowd.penaltyOffense"));
  }
});

test("the plain sound wiring answers a flag once", async () => {
  const wire = (s, more = {}) => {
    const heard = [], events = createGameEvents();
    const audio = { calling: false, setSituation() {}, qb: { hut() {} }, sfx: (n) => heard.push(n), react: (k) => heard.push(`crowd.${k}`) };
    wireSound(events, audio, { catchOnYac: true, getState: () => s, ...more });
    events.emit(EV.PHASE, { from: "air", to: "yac" });
    heard.length = 0;
    return { heard, emit: events.emit };
  };
  const r = GAIN.s.result;
  let w = wire(GAIN.s);
  w.emit(EV.WHISTLE); w.emit(EV.PENALTY, { kind: "penalty" }); w.emit(EV.RESULT, { kind: "penalty", yards: -10 });
  await null;
  assert.deepEqual(w.heard.sort(), ["crowd.penaltyOffense", "hit", "whistle"]);
  w.heard.length = 0;
  w.emit(EV.WHISTLE); w.emit(EV.RESULT, { kind: "penalty", yards: -10 });
  assert.ok(w.heard.includes("crowd.penaltyOffense"), "the result alone is enough");
  w = wire(SCORE.s);
  w.emit(EV.WHISTLE); w.emit(EV.RESULT, { kind: "penalty", yards: -10 });
  assert.deepEqual(w.heard, ["whistle", "crowd.penaltyOffense"]);
  w = wire({ result: { ...r, calledBack: { ...r.calledBack, oob: true } } });
  w.emit(EV.WHISTLE); w.emit(EV.RESULT, { kind: "penalty", yards: -10 });
  assert.deepEqual(w.heard, ["whistle", "crowd.penaltyOffense"]);
  // A delay of game sounds as it did.
  w = wire({ result: { kind: "delay" } });
  w.emit(EV.WHISTLE); w.emit(EV.PENALTY, { kind: "delay" }); w.emit(EV.RESULT, { kind: "delay" });
  assert.deepEqual(w.heard, ["whistle", "crowd.penaltyOffense", "hit", "crowd.penaltyOffense"]);
});

test("snaps without the rule and clean screens are untouched", () => {
  for (const L of [listen(1, onTime), listen(1, () => 1.4, { screenRules: false })]) {
    const { s } = L;
    assert.deepEqual(L.asked, []);
    assert.equal(mayFlag(s), false);
    assert.equal(P.asPlayed(s.result), s.result);
    assert.equal(P.flagAt(s), null);
    assert.equal(P.flagTime(s), null);
    assert.equal(P.drawFlag({}, s), false);
    assert.equal(layFlag(createShapes(), { state: s }), false);
    assert.notEqual(verdict(s), FLAG_VERDICT);
    assert.notEqual(readOutcome(s).kind, "flag");
    assert.notEqual(v.postPlayTiming(s), P.FLAG_TIMING);
    if (s.result.kind === "complete") assert.ok(L.play.mark);
  }
});

test("the page wires the post-play hold and the fallback sounds", () => {
  const main = fs.readFileSync(new URL("../qb/fp/js/main.js", import.meta.url), "utf8");
  assert.match(main, /function holdReplayEnd\(s\) \{[^}]*asPlayed\(s\.result\)/);
  assert.match(main, /holdForFlag\(pp, s\.result\);\s*settlePostPlay\(pp\)/);
  assert.match(main, /calledBack\(s\.result\) && audio\.enabled\) audio\.sfx\("catch"\)/);
});
