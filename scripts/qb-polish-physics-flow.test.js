// Game flow on the measured physics: the tackle played out before the
// whistle, the later clock, and the 2D figures that draw them.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSnap, command, step, readyToSnap, readSnapshot } from "../qb/js/sim/engine.js";
import { buildScenario } from "../qb/js/sim/game.js";
import { gradeSnap } from "../qb/js/sim/grading.js";
import { createRng } from "../qb/js/sim/rng.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { createRunFilm } from "../qb/js/sim/run-film.js";
import { createSnapFlow } from "../qb/js/app/snap-flow.js";
import { createGameEvents, EV } from "../qb/js/app/game-events.js";
import { wireSound } from "../qb/js/app/sound-wiring.js";
import * as M from "../qb/js/app/play-moment.js";
import { rhythmMark, rhythmOnBeat } from "../qb/js/ui/rhythm-bar.js";
import { BODY, bodyMoment, windup, waitsInStance } from "../qb/js/render/body-moment.js";
import { pose, holdPoint } from "../qb/js/render/figures.js";
import { createCamera, cameraGoal } from "../qb/js/render/camera.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import { postPlayTiming, POST_PLAY_TIMING, snapDuration } from "../qb/fp/js/view.js";
import { DOWNED, endTiming, fallsEarly, sackerOf, withoutRecords } from "../qb/fp/js/interface/contact-flow.js";
import { pocketMoves, canManualMove } from "../qb/fp/js/pocket.js";
import { createEyesWatch, watchEyes } from "../qb/fp/js/eyes.js";
import { keepEarly, earlyNow, awayFrom, throwRefusal, feetAt, EARLY } from "../qb/fp/js/controls/moves.js";
import { stickState } from "../qb/fp/js/controls/stick.js";
import { canThrowAway } from "../qb/fp/js/controls/trackpad/index.js";
import { playOf, createReader } from "../qb/fp/js/controls/guide-read.js";
import { cueWindow, FREE_GUIDE } from "../qb/fp/js/controls/guide-free.js";
import { specialOf, copyFor, MESH } from "../qb/fp/js/controls/guide-runs/index.js";
import { sacked } from "../qb/fp/js/controls/guide-pocket/index.js";
import { lineMarks } from "../qb/fp/js/hud/tags-model.js";
import { BANNER_MIN } from "../qb/fp/js/hud/live-banner-words.js";
import { breakdownOf } from "../qb/fp/js/hud/result-breakdown-model.js";
import { reasonOf } from "../qb/fp/js/hud/result-model.js";
import { createDirector, tackleHit, snapTime, TACKLE_SOUND } from "../qb/fp/js/audio/director.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DT = 1 / 60;
const noop = () => {};

function live(seed = 1, concept = "dagger", formation = "gunDoubles") {
  const s = createSnap({ seed, knobs: KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation, concept, kill: "smash", coverage: "cover3", auto: true, ...SNAP_OPTIONS });
  command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    if (readyToSnap(s)) command(s, { type: "hut" });
    step(s);
  }
  assert.equal(s.phase, "live");
  return s;
}
const until = (s, stop) => {
  for (let i = 0; i < 2400 && s.phase !== "dead" && !stop(s); i++) step(s);
  return s;
};
const throwOpen = (s) => {
  until(s, (q) => q.t >= q.drop.setTime);
  const rd = readSnapshot(s).sort((a, b) => b.open - a.open)[0];
  return !!rd && command(s, { type: "throw", id: rd.id, throwType: "bullet" });
};
const run = (s) => {
  until(s, (q) => q.t >= q.drop.setTime);
  return command(s, { type: "run" });
};

// The first seed whose play ends in a struggle of `kind`, stopped at contact.
const seeds = {};
function struggle(kind, act) {
  const make = (seed) => {
    const s = live(seed);
    if (act && !act(s)) return null;
    until(s, (q) => !!q.tackle);
    return s.tackle && s.phase !== "dead" && M.tackleOutcome(s) === kind ? s : null;
  };
  if (seeds[kind]) return make(seeds[kind]);
  for (let seed = 1; seed <= 40; seed++) {
    const s = make(seed);
    if (s) return (seeds[kind] = seed), s;
  }
  assert.fail(`no ${kind} struggle in 40 snaps`);
}

test("a snap without the measured physics reads neutrally", () => {
  const s = { phase: "live", t: 1.2, drop: { setTime: 0.95 }, qb: { id: "q" } };
  assert.equal(M.inStruggle(s), false);
  assert.equal(M.tackleAt(s), null);
  assert.equal(M.tackleStage(s), null);
  assert.equal(M.tackleFall(s, "q"), 0);
  assert.equal(M.missFall(s, "q"), -1);
  assert.equal(M.later(s, 2.2), 2.2);
  assert.equal(M.dropClass(s.drop), 0.95);
  assert.equal(M.rhythmTime(s), 1.2);
  assert.equal(M.pocketTime(s), 1.2);
  assert.equal(bodyMoment(s), null);
  assert.equal(endTiming({ result: { kind: "complete" } }), POST_PLAY_TIMING.completeTackle);
  assert.equal(withoutRecords(s), s);
  assert.equal(awayFrom(s), Math.min(0.42, 0.95 * 0.55));
  assert.equal(playOf(s).depth, undefined);
});

test("the tackle's stages come from its times, so a tape shows the same", () => {
  const T = { t0: 3, fallT: 3.5, t1: 3.9, carrier: "c", by: "d", helpers: [{ id: "h", t: 3.2 }], kind: "wrap", close: 5 };
  const s = { phase: "dead", t: 3.9, tackle: T, qb: { id: "q" }, byId: { c: { side: "O" } } };
  assert.deepEqual([2.9, 3.1, 3.6, 3.9].map((t) => M.tackleStage(s, t)), [null, "drive", "fall", "down"]);
  assert.equal(M.inStruggle(s), false);
  assert.equal(M.inStruggle({ ...s, t: 2 }, "yac"), false, "before contact on a tape");
  assert.equal(M.inStruggle({ ...s, t: 3.2 }, "yac"), true);
  assert.equal(M.tackleOutcome(s), "complete");
  assert.equal(M.tackleFall(s, "c", 3.4), 0);
  assert.ok(Math.abs(M.tackleFall(s, "c", 3.7) - 0.5) < 1e-9);
  assert.equal(M.tackleFall(s, "h", 3.1), 0);
  assert.ok(M.tackleFall(s, "h", 3.9) > 0 && M.tackleFall(s, "h", 3.9) < 1);
  assert.ok(M.sackShake({ close: 12 }) > M.sackShake({ close: 1 }));
  assert.ok(M.sackShake({ close: 30 }) <= 1);
  const m = { misses: [{ id: "d", t0: 2, t1: 2.9 }] };
  assert.deepEqual([1.9, 2.4, 3].map((t) => M.missFall(m, "d", t)), [-1, 1, -1]);
});

// A flow over one prepared snap, with what it asked the page for.
function flowRig(seed, { catchOnYac = false } = {}) {
  const app = { knobs: { ...KNOBS }, game: null, scenario: null, state: null, flow: null, plan: null, huddle: false, paused: false, lastEntry: null, recorded: false, frames: [], replay: null, loopReplay: null, runFilm: null, afterFilm: null, eventsSeen: 0, lastPhase: null };
  const events = createGameEvents();
  const seen = [];
  const note = (what, more) => seen.push({ what, more, t: app.state ? app.state.t : 0, phase: app.state && app.state.phase });
  const qb = new Proxy({}, { get: () => () => 0 });
  wireSound(events, { calling: false, setSituation: noop, playCall: () => ({ duration: 0 }), cutRadio: noop, qb, sfx: (n) => note(`sfx:${n}`), react: noop, after: (fn) => (fn(), 1), cancelAfter: noop }, { catchOnYac, getState: () => app.state });
  events.on("*", (name, d) => note(name, d));
  const ui = new Proxy({ radio: new Proxy({}, { get: () => noop }), shake: (k) => note("shake", k), refresh: () => note("refresh"), lowerThird: () => note("card") }, { get: (o, k) => o[k] || (k === "deferSettle" || k === "createPostFilm" || k === "onFilmEnd" || k === "playPostFilmBeforeGrade" || k === "then" ? undefined : noop) });
  const flow = createSnapFlow({ app, events, oracle: { analyze: async () => null, daily: async () => null }, prefs: { playbook: "mccarthy", huddle: false, daily: {} }, savePrefs: noop, tendencies: { observe: noop, finishDaily: noop }, dateKey: "2027-01-04", clock: { now: () => 0, later: () => 0, cancel: noop }, ui });
  const sc = { ...buildScenario(createRng(`flow:${seed}`), { down: 1, togo: 10, los: 30, ballX: 160 / 6, quarter: "Q2", clock: "8:00", score: 0, runCredibility: 0.6 }, KNOBS, { book: "mccarthy" }), motion: null };
  const game = { mode: "daily", knobs: KNOBS, road: false, seedKey: "2027-01-04", snaps: [], stats: { att: 0, comp: 0, yds: 0, td: 0, ints: 0, sacks: 0 }, index: 0, over: false, options: { playbook: "mccarthy", analyze: true }, total: 5, scenarios: [sc], rating: 0 };
  app.game = game;
  flow.startPreparedSnap(game, sc, { huddle: false });
  let ms = 0;
  const tick = () => {
    flow.tick(DT, (ms += 1000 * DT));
    flow.pumpEvents();
  };
  for (let i = 0; i < 600 && app.state.phase === "presnap"; i++) {
    flow.doSnap();
    tick();
  }
  assert.equal(app.state.phase, "live");
  const end = (each = noop) => {
    for (let i = 0; i < 2400 && (!app.recorded || app.runFilm); i++) {
      each(app.state);
      tick();
    }
    return app.state;
  };
  return { app, flow, seen, tick, end, of: (w) => seen.filter((e) => e.what === w) };
}

test("the flow feels a sack at contact and shows the result at the whistle", () => {
  let r = null;
  for (let seed = 1; seed < 20 && !r; seed++) {
    const q = flowRig(seed);
    const s = q.app.state;
    if (s.physics !== 2 || s.drop.run) continue;
    q.end();
    if (s.tackle && s.result.kind === "sack") r = q;
  }
  assert.ok(r, "a sack with a struggle");
  const T = r.app.state.tackle;
  const [hit] = r.of(EV.CONTACT);
  assert.equal(r.of(EV.CONTACT).length, 1);
  assert.equal(hit.more.kind, "sack");
  assert.equal(hit.phase, "live");
  assert.ok(Math.abs(hit.t - T.t0) < 0.05);
  assert.equal(r.of("shake").length, 1, "one jolt, at contact");
  assert.equal(r.of("shake")[0].phase, "live");
  assert.deepEqual(r.of("sfx:sack").map((e) => e.phase), ["live"]);
  assert.ok(r.of("refresh").some((e) => e.phase === "live" && e.t >= T.t0), "the controls are redrawn");
  assert.ok(r.of(EV.WHISTLE).every((e) => e.t >= T.t1 - 1e-6));
  assert.deepEqual(r.of("card").map((e) => e.phase), ["dead"]);
  assert.ok(!r.of(EV.BEAT).some((e) => e.t > T.t0));
});

test("a tackle after the catch is heard once, at contact", () => {
  let r = null;
  for (let seed = 1; seed < 30 && !r; seed++) {
    const q = flowRig(seed, { catchOnYac: true });
    const s = q.app.state;
    if (s.physics !== 2 || s.drop.run) continue;
    let thrown = false;
    q.end((st) => {
      if (thrown || st.phase !== "live" || st.t < st.drop.setTime) return;
      const rd = readSnapshot(st).sort((a, b) => b.open - a.open)[0];
      if (rd) q.flow.throwTo(rd.id, "bullet");
      thrown = true;
    });
    if (s.tackle && s.result.kind === "complete") r = q;
  }
  assert.ok(r, "a catch with a tackle");
  const T = r.app.state.tackle;
  assert.equal(r.of(EV.CONTACT)[0].more.kind, "complete");
  // (A tackle missed on the same tick has its own hit.)
  const hits = r.of("sfx:hit").filter((e) => e.t >= T.t0 - 1e-6);
  const misses = r.of(EV.TACKLE_MISS).filter((e) => e.t >= T.t0 - 1e-6);
  assert.ok(hits.every((e) => e.phase === "yac"));
  assert.ok(hits.length >= 1 && hits.length <= 1 + misses.length, `${hits.length} hits`);
});

test("once he is hit his controls and cues are off", () => {
  const s = struggle("sack");
  assert.equal(s.phase, "live");
  assert.ok(M.inStruggle(s));
  assert.ok(Object.values(pocketMoves(s)).every((v) => !v));
  assert.equal(canManualMove(s), false);
  assert.equal(stickState(s), "off");
  assert.equal(canThrowAway(s), false);
  for (const k of ["scramble", "run", "away", "keep"]) assert.equal(keepEarly(k, s), null, k);
  assert.equal(earlyNow({ kind: "away", of: s, until: s.t + 1 }, s), "drop");
  assert.equal(throwRefusal("give", s), "");
  assert.deepEqual(lineMarks({ ...s, conflictId: s.defense[0].id }, false), []);
  assert.equal(sackerOf(s), s.tackle.by);
  assert.equal(M.pocketTime(s), s.tackle.t0);
  const w = { ...createEyesWatch(), looked: true, plays: true, mid: { ai: {} } };
  watchEyes(w, { ...s, lastBeat: s.t + 5 }, DT);
  assert.equal(w.open, 0);
  const app = { state: s, game: { mode: "daily", snaps: [], index: 0, total: 5 }, scenario: null, look: { yaw: 0 }, pocket: { mode: "play" } };
  const o = createReader({ app, view: { mode: "helmet" }, params: new URLSearchParams() }).read({ w: 1440, h: 900 });
  assert.equal(o.phase, "after");
  assert.equal(o.canPass, false);

  const r = struggle("scramble", run);
  assert.equal(canManualMove(r), false);
  assert.ok(!pocketMoves(r).slide);
  assert.equal(sackerOf(r), null);

  const src = fs.readFileSync(path.join(ROOT, "qb/fp/js/main.js"), "utf8");
  assert.match(src, /const canPass = .*!s\.tackle/);
  assert.match(src, /const liveDock = .*!s\.tackle/);
  assert.match(src, /app\.pocket\.mode === "choose" && \(s\.phase !== "live" \|\| s\.tackle\)/);
  assert.ok(!/postPlayTiming\(/.test(src));
});

test("a man already down gets a shorter wait before the replay", () => {
  const s = until(struggle("complete", throwOpen), () => false);
  const was = postPlayTiming(s);
  assert.equal(was, POST_PLAY_TIMING.completeTackle);
  assert.equal(endTiming(s), fallsEarly(s) ? DOWNED.tackle : was);
  assert.equal(endTiming(s, () => false), was, "a fall drawn after the end keeps its time");
  const sooner = (q) => endTiming(q, () => true);
  assert.equal(sooner({ result: s.result }), was);
  assert.equal(sooner(s), DOWNED.tackle);
  assert.ok(DOWNED.tackle.replay < was.replay && DOWNED.tackle.whistle < was.whistle);
  assert.ok(DOWNED.scramble.replay <= POST_PLAY_TIMING.scrambleTackle.replay);
  for (const k of Object.values(DOWNED)) assert.ok(k.whistle < k.replay && k.replay - k.whistle < BANNER_MIN);
  const T = s.tackle;
  assert.equal(sooner({ tackle: T, result: { kind: "sack" } }), POST_PLAY_TIMING.instant);
  assert.equal(sooner({ tackle: T, result: { kind: "complete", oob: true } }), POST_PLAY_TIMING.completeOob);
  assert.equal(sooner({ tackle: T, result: { kind: "scramble", by: "d" } }), DOWNED.scramble);

  const copy = { ...s, offense: s.offense.map((p) => ({ ...p })), defense: s.defense.map((p) => ({ ...p })) };
  withoutRecords(copy);
  assert.ok(!copy.tackle && !copy.clock && copy.physics === undefined && !copy.defense.some((d) => d.cover));
  assert.ok(s.tackle && s.clock, "the snap it was copied from keeps its own");
});

test("early presses and throwaways follow the later clock", () => {
  for (const [concept, formation] of [["dagger", "gunDoubles"], ["verts", "gunTrips"], ["slantFlat", "gunDoubles"], ["burnerPost", "iPro"]]) {
    const s = live(3, concept, formation);
    if (!s.clock) continue;
    const from = awayFrom(s);
    assert.ok(keepEarly("away", s), `${concept}: an early throwaway is kept`);
    until(s, (q) => q.t >= from - 0.05);
    if (s.t < from) assert.equal(command(s, { type: "throwAway" }), false);
    until(s, (q) => q.t >= from && !q.blind);
    assert.ok(command(s, { type: "throwAway" }), `${concept}: the engine takes it from there`);
    const m = live(3, concept, formation);
    // Kept wherever the earlier clock kept it.
    if (m.drop.was * 0.6 <= EARLY) assert.ok(keepEarly("scramble", m), `${concept}: an early scramble is kept`);
    until(m, (q) => q.t >= feetAt(m) - EARLY + 0.05);
    assert.ok(keepEarly("scramble", m), `${concept}: a scramble is kept near the top of the drop`);
    assert.equal(snapTime(m), snapDuration(m));
  }
});

test("guides tell quick drops from deep ones as before", () => {
  const quick = playOf({ dropKey: "gun1", drop: { setTime: 1.55, was: 0.55 }, setup: {} });
  assert.equal(quick.depth, 0.55);
  assert.ok(Math.abs(cueWindow({ ...quick, from: 0.6 }).until - (1.55 + FREE_GUIDE.quickFor)) < 1e-9);
  const pa = live(1, "drift", "ucDoubles");
  if (pa.drop.was !== undefined && pa.drop.was < 2) assert.equal(specialOf(pa), null);
  const rpo = live(1, "rpoSlants", "gunTrips");
  const long = specialOf({ ...rpo, drop: { ...rpo.drop, mesh: 1.1, was: 0.5 } });
  assert.equal(long.id, "rpo");
  assert.match(copyFor(long, { device: "mouse", reads: 2 }).text, /about a second/);
  assert.equal(specialOf({ ...rpo, drop: { ...rpo.drop, mesh: MESH.measured + 0.1, was: 0.5 } }), null);
  const s = until(struggle("sack"), () => false);
  assert.equal(sacked({ ...s, tackle: { ...s.tackle, press: { id: "x", t0: 1 } } }), false);
  assert.equal(M.rhythmTime({ ...s, tackle: { ...s.tackle, press: { id: "x", t0: 1 } } }), 1);
});

test("the breakdown times a sack as the grade does", () => {
  const s = until(struggle("sack"), () => false);
  const g = gradeSnap(s);
  const at = (notes) => JSON.stringify(breakdownOf(s, { grade: { ...g, notes }, result: s.result }));
  assert.ok(at([]).includes(`${s.tackle.t0.toFixed(2)} s`));
  assert.ok(at(["Sacked at 2.71 s."]).includes("2.71 s"));
});

test("the card times a late throw at the press, as the grade does", () => {
  let s = null;
  for (let seed = 1; seed <= 20 && !s; seed++) {
    const q = live(seed);
    until(q, (x) => x.t >= x.lastBeat + 0.7);
    if (!throwOpen(q) || !until(q, () => false).throwInfo) continue;
    const shown = (t) => (t - q.lastBeat).toFixed(1);
    if (shown(q.throwInfo.commandT) !== shown(q.throwInfo.t) && gradeSnap(q).notes.some((n) => /^Late: released/.test(n))) s = q;
  }
  assert.ok(s, "a throw past the last beat");
  const ti = s.throwInfo;
  assert.ok(ti.t > ti.commandT);
  const g = gradeSnap(s);
  const said = (state, notes) => reasonOf(state, { grade: { ...g, play: -0.5, why: "Late.", notes, everyThrow: null }, result: s.result }).full;
  const note = g.notes.find((n) => /^Late: released/.test(n));
  const by = ti.commandT - s.lastBeat;
  assert.ok(Math.abs(Number(/([\d.]+) s after/.exec(note)[1]) - by) < 0.01);
  const late = `${by.toFixed(1)} s past the last beat`;
  assert.ok(said(s, g.notes).includes(late), said(s, g.notes));
  // Without a windup the release is the moment.
  const { windT, ...bare } = ti;
  assert.ok(said({ ...s, throwInfo: bare }, []).includes(`${(ti.t - s.lastBeat).toFixed(1)} s past the last beat`));
});

function directed(s, early) {
  const heard = [];
  let x = 7;
  const d = createDirector({ ear: { x: s.qb.x, y: s.qb.y, inside: true }, home: () => true, step: () => "step", lift: noop, drop: noop, cut: noop, react: (k) => heard.push({ name: `crowd.${k}`, t: s.t, phase: s.phase }), play: (c) => (c.minor || heard.push({ name: c.name, t: s.t, phase: s.phase }), {}) }, { dice: () => (x = (x * 16807) % 2147483647) / 2147483647, early: early === undefined ? undefined : () => early });
  let frames = 0;
  const tick = (film) => d.tick({ s, frames: ++frames, film, dt: DT, ready: true });
  const play = (each = noop) => {
    tick();
    for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
      each(s);
      step(s);
      if (s.phase === "dead" && s.result.kind === "run" && s.run) s.runAwaitingFilm = true;
      tick();
    }
    const film = s.result.kind === "run" && s.run ? createRunFilm(s) : null;
    if (film) {
      s.runAwaitingFilm = false;
      for (let i = 0; i < 3000 && !film.step(DT); i++) tick(film);
      if (film.finish) film.finish();
      s.phase = "dead";
      tick();
    }
    for (let i = 0; i < 120; i++) d.tick({ s, frames, dt: DT, ready: true });
    return heard;
  };
  return { d, play };
}

test("First Person hears the hit at contact and the fall as he lands", () => {
  struggle("sack");
  const up = live(seeds.sack);
  const late = directed(up, false);
  const heardUp = late.play();
  assert.deepEqual(heardUp.filter((h) => h.name === "sack").map((h) => h.phase), ["live"]);
  const lands = late.d.cues.find((c) => c.name === "bodyfall");
  assert.ok(lands.t - up.tackle.t1 > 0.3, "a fall drawn after the end lands after it");
  struggle("complete", throwOpen);
  let s = live(seeds.complete);
  let { d, play } = directed(s, true);
  let thrown = false;
  let heard = play((q) => {
    if (!thrown && q.t >= q.drop.setTime) {
      const rd = readSnapshot(q).sort((a, b) => b.open - a.open)[0];
      thrown = command(q, { type: "throw", id: rd.id, throwType: "bullet" });
    }
  });
  let T = s.tackle;
  const cues = d.cues.filter((c) => c.t >= T.t0 - 0.05);
  const hits = cues.filter((c) => /^hit/.test(c.name));
  assert.ok(hits.length >= 1 && hits.length <= 2);
  assert.ok(hits[0].t - T.t0 < 0.15);
  // (A tackler beaten just before lands with a quieter fall of his own.)
  const falls = cues.filter((c) => c.name === "bodyfall" && !(s.misses.length && c.gain === 0.7));
  assert.equal(falls.length, 1);
  assert.ok(Math.abs(falls[0].t - T.t1) < 0.2);
  const whistle = cues.find((c) => /^whistle/.test(c.name));
  assert.ok(whistle.t - T.t1 < 0.5);
  assert.ok(heard.some((h) => /^hit/.test(h.name) && h.phase === "yac"));

  s = live(seeds.sack);
  ({ d, play } = directed(s));
  heard = play();
  assert.deepEqual(heard.filter((h) => h.name === "sack").map((h) => h.phase), ["live"]);
  assert.equal(d.cues.filter((c) => c.name === "bodyfall").length, 1);
  const fall = d.cues.find((c) => c.name === "bodyfall").t - s.tackle.t1;
  assert.ok(fallsEarly(s) ? fall < 0.2 : fall > 0.3, "by default the fall follows fallsEarly");

  for (let seed = 1; seed < 10; seed++) {
    s = live(seed, "zoneRun", "gunDoubles");
    ({ d, play } = directed(s));
    heard = play();
    if (s.tackle) break;
  }
  assert.ok(s.tackle, "a run with a tackle");
  assert.ok(heard.some((h) => /^hit/.test(h.name) && h.phase === "yac"), "a run's tackle too");

  assert.equal(tackleHit({ kind: "wrap", close: TACKLE_SOUND.light - 1 }), "hitLight");
  assert.equal(tackleHit({ kind: "wrap", close: 5 }), "hit");
  assert.equal(tackleHit({ kind: "wrap", close: TACKLE_SOUND.heavy + 1 }), "hitHeavy");
  assert.equal(tackleHit({ kind: "hit", close: TACKLE_SOUND.heavyHit - 1 }), "hit");
  assert.equal(tackleHit({ kind: "hit", close: TACKLE_SOUND.heavyHit + 1 }), "hitHeavy");
  // A tackler who never slowed meets him far faster.
  assert.equal(tackleHit({ kind: "wrap", close: TACKLE_SOUND.heavy + 1 }, true), "hit");
  assert.equal(tackleHit({ kind: "hit", close: 7 }, true), "hit");
  assert.equal(tackleHit({ kind: "wrap", close: TACKLE_SOUND.flatOut + 1 }, true), "hitHeavy");
});

test("2D figures go down with the tackle, live and on the tape", () => {
  const info = (state, tape = null) => ({ state, huddle: false, deadFor: 0, fallers: new Set(), replay: !!tape, moment: bodyMoment(state, tape, !!tape) });
  const s = struggle("complete", throwOpen);
  const T = s.tackle;
  const c = s.byId[T.carrier];
  const by = s.byId[T.by];
  assert.ok(pose(c, info(s), 0).fall < 0.3);
  until(s, (q) => q.t >= (T.fallT + T.t1) / 2);
  const mid = pose(c, info(s), 0).fall;
  assert.ok(mid > 0.3 && mid < BODY.flat);
  until(s, () => false);
  assert.ok(Math.abs(pose(c, info(s), 0).fall - BODY.flat) < 1e-6, "down at the whistle");
  assert.ok(pose(by, info(s), 0).fall > 1);
  assert.ok(holdPoint(c, s, bodyMoment(s)).z < 0.5, "the ball goes down with him");

  const early = info(s, { t: 1, phase: "live" });
  assert.equal(early.moment.carrier, null);
  assert.equal(early.moment.held, true);
  assert.equal(pose(c, early, 0).fall, 0);
  assert.equal(pose(by, early, 0).fall, 0);
  const w = info(s, { t: s.throwInfo.t - 0.05, phase: "live" });
  assert.ok(windup(s, w.moment) > 0.5);
  assert.ok(holdPoint(s.qb, s, w.moment).z > 1.5);
  assert.ok(pose(c, info(s, { t: T.t1, phase: "yac" }), 0).fall > 1.4);
  assert.equal(bodyMoment(s, null, true), null);

  const g = live(1);
  step(g);
  const m = bodyMoment(g);
  assert.ok(waitsInStance(g.qb, g, m));
  assert.ok(holdPoint(g.qb, g, m).y > g.qb.y + 2, "the snap starts at the center");
  const goal = cameraGoal(createCamera(), s, 16 / 9);
  assert.ok(Object.values(goal).every(Number.isFinite));
});

test("moves and misses bend the 2D pose", () => {
  const s = live(1);
  until(s, (q) => q.t >= 1);
  const c = s.receivers[0];
  const d = s.defense[0];
  const info = () => ({ state: s, huddle: false, deadFor: 0, fallers: new Set(), replay: false, moment: bodyMoment(s) });
  s.misses.push({ id: d.id, carrier: c.id, t0: s.t - 0.4, t1: s.t + 0.5, kind: "juke" });
  assert.ok(pose(d, info(), 0).fall > 1.4);
  for (const kind of ["juke", "cut", "spin", "stiff"]) {
    s.moves.push({ id: c.id, kind, side: -1, t0: s.t - 0.2, t1: s.t + 0.2 });
    const o = pose(c, info(), 0);
    assert.ok([o.hipZ, o.shZ, o.lean, ...o.F].every(Number.isFinite), kind);
    if (kind === "stiff") assert.ok(o.hands[0][1] < -0.4, "the arm goes toward the defender");
  }
  s.breakdowns.push({ id: s.defense[1].id, t0: s.t - 0.3, t1: s.t + 0.3 });
  assert.ok(pose(s.defense[1], info(), 0).hipZ < 0.85);
});

test("the rhythm bar puts a press held for the ride on the beat, and any other press where it was made", () => {
  const pressed = (concept, formation, t) => {
    const s = live(500, concept, formation);
    until(s, (q) => q.t >= t);
    assert.ok(command(s, { type: "throw", id: s.reads[0].id, throwType: "bullet" }), `${concept} pressed at ${t}`);
    return s;
  };
  for (const [concept, formation] of [["rpoSlants", "gunTrips"], ["shovel", "gunTrey"]]) {
    const s = pressed(concept, formation, 0.2);
    assert.ok(s.throwQueue && s.throwQueue.t0 < s.beats[0] - s.knobs.rhythmWidth);
    assert.equal(rhythmMark(s), s.beats[0], `${concept}: waiting for the ride`);
    until(s, (q) => !!q.throwInfo);
    assert.ok(s.throwInfo, `${concept} thrown`);
    assert.equal(rhythmMark(s), s.beats[0], `${concept}: thrown`);
    assert.ok(rhythmOnBeat(s), `${concept}: on the beat`);
  }
  const s = pressed("dagger", "gunDoubles", 0.6);
  until(s, (q) => !!q.throwInfo);
  assert.equal(rhythmMark(s), s.throwInfo.commandT);
  assert.ok(!rhythmOnBeat(s), "a dropback pressed early is off the beat");
});
