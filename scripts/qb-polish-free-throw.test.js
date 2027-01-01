// Throwing on the run under setup.freeScramble, and how it is graded
// (qb/js/sim/free-scramble-throw.js, grading.js freeGrade, the result card).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, DT, leadPoint, armFor, leadArm, autoThrowType, noPickFor, keyAtSnap, keyFits, answerRead, readSnapshot } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { throwError, throwSpeed, MAX_AIR, setArm } from "../qb/js/sim/ball.js";
import { freshSnap } from "../qb/js/sim/oracle.js";
import { snapSetup, recordSnap } from "../qb/js/sim/game.js";
import { newSeries } from "../qb/js/sim/series.js";
import { gradeSnap, FEET_WORDS } from "../qb/js/sim/grading.js";
import { atContact, downAt } from "../qb/js/sim/key-clock.js";
import { keyView, readWorth, keepsWorth, keepsWorthFree, LATE } from "../qb/js/sim/read-ladder.js";
import { freeReady, freeFrom, startFree } from "../qb/js/sim/free-scramble.js";
import { THROW, freeThrow, pressThrow, trackFeet, commitment, pressed, offSchedule, ranInto, climbed, circled, ridesRoll, dodgeAt, dodgeHeld, cutShort, fledAt, brokeAt } from "../qb/js/sim/free-scramble-throw.js";
import { reasonOf, outcomeOf, breakdownOf, tapeCaption } from "../qb/fp/js/hud/result-model.js";
import { TAPE_ROOM } from "../qb/fp/js/hud/tape-words.js";
import { shippedSnaps, BROKEN } from "./qb-sim/hud-snaps.mjs";

// ------------------------------------------------------------ a bare snap

function bare(more = {}) {
  const s = createSnap({ seed: 42, knobs: KNOBS, los: 40, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "verts", kill: "smash", coverage: "cover3", auto: true, scramble: true, freeScramble: true, ...more });
  command(s, { type: "snap" });
  for (const d of s.defense) d.down = 99;
  s.rushers = [];
  return s;
}
const steer = (s, x, y, pace) => command(s, pace === undefined ? { type: "move", x, y, manual: true } : { type: "move", x, y, manual: true, pace });
function wait(s, sec, until = () => false) {
  for (let i = 0; i < Math.round(sec / DT) && s.phase === "live" && !until(s); i++) step(s);
  return s;
}
function finish(s) {
  for (let i = 0; i < 3000 && s.phase !== "dead"; i++) step(s);
  return s;
}
// At the top of the drop, steered once and at rest.
function set(more) {
  const s = bare(more);
  wait(s, s.drop.setTime + 0.3);
  steer(s, 1, 0, 0);
  step(s);
  steer(s, 0, 0);
  wait(s, 1);
  return s;
}
const carry = (s, vx, vy) => {
  s.free.throwPress = null;
  s.free.carry = { vx, vy, speed: Math.hypot(vx, vy) };
  return s;
};
const cost = (s, vx, vy, dx, air) => freeThrow(carry(s, vx, vy), { x: s.qb.x + dx, y: s.los + air }, "bullet");
const errorCtx = (more) => ({ dist: 20, type: "bullet", pressure: "clean", hit: false, platform: "set", moving: 0, moveAngle: 0, throwAngle: Math.PI / 2, eyeAngle: Math.PI / 2, eyeLock: 1, accuracyScale: 1, ...more });

test("nothing changes until he is steered", () => {
  const play = (freeScramble) => {
    const s = bare({ freeScramble });
    wait(s, 1.5);
    command(s, { type: "climb" });
    wait(s, 0.2);
    const r = s.receivers[0];
    const lead = leadPoint(s, r, "bullet");
    assert.equal(freeThrow(s, lead, "bullet"), null);
    assert.equal(armFor(s, r, lead, "bullet"), setArm(s.knobs, s.platform, false, s.physics));
    command(s, { type: "throw", id: r.id, throwType: "bullet" });
    wait(s, 1);
    finish(s);
    assert.equal(s.throwInfo.run, undefined);
    const g = gradeSnap(s);
    assert.equal(g.checks.feet, undefined);
    return JSON.stringify([lead, s.ball.target, s.ball.T, s.result, g]);
  };
  assert.equal(play(true), play(false));
});

test("the cost grows with pace and depth, and across the body or retreating", () => {
  const s = set();
  const still = cost(s, 0.3, 0, 10, 15);
  assert.deepEqual([still.sd, still.arm, still.reach, still.label, still.info.gait], [0, 1, 1, null, "set"]);

  const flow = (v, air) => cost(s, v, 0, 14, air);
  assert.ok(flow(4.5, 15).sd > flow(3, 15).sd);
  assert.ok(flow(6.5, 15).sd > flow(4.5, 15).sd);
  assert.ok(flow(7, 5).sd < flow(7, 15).sd && flow(7, 15).sd < flow(7, 28).sd);
  assert.ok(flow(7, 5).arm > flow(7, 15).arm && flow(7, 15).arm > flow(7, 28).arm);
  assert.ok(flow(7, 15).arm < 1 && flow(7, 15).reach < 1);

  for (const air of [5, 15, 28]) {
    const flowing = flow(7, air);
    const across = cost(s, -7, 0, 14, air);
    const back = cost(s, 0, -5.8, 14, air);
    assert.deepEqual([flowing.info.way, across.info.way, back.info.way], ["flow", "across", "back"]);
    assert.deepEqual([flowing.label, across.label, back.label], ["throwing on the run", "throwing across his body", "throwing on the retreat"]);
    for (const off of [across, back]) {
      assert.equal(off.info.gait, "run");
      assert.ok(off.sd > flowing.sd && off.arm < flowing.arm && off.reach < flowing.reach);
    }
  }
  // Running straight upfield is with the flow either way.
  assert.equal(cost(s, 0, 7, -10, 15).info.way, "flow");
  assert.deepEqual([5, 15, 28].map((a) => flow(7, a).info.band), ["short", "mid", "deep"]);
});

test("a pocket step costs less than the old pocket move and keeps his arm", () => {
  const s = set();
  const old = throwError(errorCtx({ platform: "moving", moving: 3, moveAngle: 0, throwAngle: 1 })).sd - throwError(errorCtx()).sd;
  for (const [vx, vy] of [[3.4, 0], [-3.4, 0], [0, -3.4], [0, 3.4]]) {
    const c = cost(s, vx, vy, 10, 15);
    assert.equal(c.info.gait, "step");
    assert.equal(c.label, "resetting feet");
    assert.ok(c.sd > 0 && c.sd < old, `${c.sd} against ${old}`);
    assert.deepEqual([c.arm, c.reach], [1, 1]);
  }
  // The old cost isn't charged on top.
  const run = cost(s, 3, 0, 10, 15);
  const e = throwError(errorCtx({ platform: "resetting", moving: 3, run }));
  assert.equal(e.parts.filter((p) => /feet|on the run|across/.test(p.label)).length, 1);
});

test("asking the cost changes nothing, and a press keeps its pace", () => {
  const s = set();
  carry(s, 7, 0);
  const before = JSON.stringify(s.free);
  const aim = { x: s.qb.x + 8, y: s.los + 15 };
  const a = freeThrow(s, aim, "bullet");
  assert.deepEqual(freeThrow(s, aim, "bullet"), a);
  assert.equal(JSON.stringify(s.free), before);
  pressThrow(s);
  Object.assign(s.free.carry, { vx: 0, vy: 0, speed: 0 });
  assert.equal(freeThrow(s, aim, "bullet").sd, a.sd);
  trackFeet(s, DT);
  assert.equal(freeThrow(s, aim, "bullet").sd, 0);
});

test("only the step counts while the drop carries him", () => {
  const s = bare();
  wait(s, 0.4);
  startFree(s);
  s.qb.vx = 0;
  s.qb.vy = -6;
  s.free.own = { vx: 3, vy: 0 };
  carry(s, 3, 0);
  for (let i = 0; i < 10; i++) trackFeet(s, DT);
  const c = freeThrow(s, { x: s.qb.x + 8, y: s.los + 10 }, "bullet");
  assert.deepEqual([c.info.gait, c.info.way], ["step", "flow"]);
  assert.equal(s.free.footwork.go, null);
  assert.equal(s.free.footwork.back, 0);
  // A step laid over a boot's roll keeps the roll's own cost.
  assert.equal(ridesRoll({ free: { ride: {} }, drop: { boot: true }, platform: "moving" }), true);
  assert.equal(ridesRoll({ free: { ride: {} }, drop: { boot: true }, platform: "dropping" }), false);
  assert.equal(ridesRoll({ free: { ride: null }, drop: { boot: true }, platform: "moving" }), false);
});

test("the lead and the reach follow the slower ball", (t) => {
  const s = bare({ auto: false });
  wait(s, 0.8);
  startFree(s);
  // (Reach is held whole here, so that only the lead shows.)
  const { reach, reachOff } = THROW;
  Object.assign(THROW, { reach: 0, reachOff: 0 });
  t.after(() => Object.assign(THROW, { reach, reachOff }));
  const r = [...s.receivers].sort((p, q) => Math.abs(q.x - s.qb.x) - Math.abs(p.x - s.qb.x))[0];
  const side = Math.sign(r.x - s.qb.x) || 1;
  carry(s, 0, 0);
  const still = leadPoint(s, r, "bullet");
  carry(s, -side * 7, 0);
  const moving = leadPoint(s, r, "bullet");
  const arm = armFor(s, r, moving, "bullet");
  assert.ok(arm < s.knobs.arm);
  const felt = leadArm(s, r, moving, "bullet"); // with this throw's own pace
  const ahead = (p) => Math.hypot(p.x - r.x, p.y - r.y);
  assert.ok(ahead(moving) > ahead(still) + 0.1, `a slower ball is led farther: ${ahead(moving)} against ${ahead(still)}`);
  const c = freeThrow(s, moving, "bullet");
  assert.ok(command(s, { type: "throw", id: r.id, throwType: "bullet" }));
  assert.deepEqual(s.throwInfo.aim, moving);
  assert.equal(s.throwInfo.run.arm, c.arm);
  assert.equal(s.throwInfo.run.way, "across");
  assert.ok(s.ball.error.parts.some((p) => p.label === "throwing across his body"));
  const d = Math.hypot(s.ball.target.x - s.ball.from.x, s.ball.target.y - s.ball.from.y);
  assert.ok(Math.abs(s.ball.T - Math.max(0.18, d / throwSpeed("bullet", d, felt))) < 0.02);

  // Out of reach on the run.
  Object.assign(THROW, { reach, reachOff });
  const f = set({ los: 20 });
  const far = f.receivers[0];
  far.y = f.qb.y + 70;
  far.status = "settled";
  carry(f, 0, 7);
  const at = leadPoint(f, far, "lob");
  const most = MAX_AIR * f.knobs.arm * freeThrow(f, far, "lob").reach;
  assert.ok(most < MAX_AIR * f.knobs.arm);
  assert.ok(Math.abs(Math.hypot(at.x - f.qb.x, at.y - f.qb.y) - most) < 0.5);
});

test("a real run costs, and set feet cost nothing again", () => {
  const s = set();
  steer(s, 1, 0);
  wait(s, 0.6);
  const aim = { x: s.qb.x + 10, y: s.los + 15 };
  assert.equal(freeThrow(s, aim, "bullet").info.gait, "run");
  steer(s, 0, 0);
  wait(s, 1.2);
  assert.equal(freeThrow(s, aim, "bullet").sd, 0);
});

test("a throw pressed past the line is still refused", () => {
  const s = set();
  steer(s, 0, 1);
  wait(s, 4, (x) => x.crossedAt !== undefined);
  assert.notEqual(s.crossedAt, undefined);
  assert.equal(command(s, { type: "throw", id: s.receivers[0].id }), false);
  s.throwQueue = { type: "throw", id: s.receivers[0].id, t0: s.t };
  step(s);
  assert.equal(s.throwQueue, null);
  assert.ok(!s.throwInfo);
});

// ------------------------------------------------------------ graded snaps

const SNAPS = [];
for (const snap of shippedSnaps(80)) {
  if (SNAPS.length >= 16) break;
  const setup = { ...snapSetup(snap.game, snap.scenario), playerEyes: false, freeScramble: true };
  const s = freshSnap(setup, {}, 12, true);
  s.analysis = keyAtSnap(s, snap.scenario.analysis);
  if (s.drop.run || s.drop.rpo || s.drop.option || s.drop.boot || !s.analysis || !s.analysis.reads.length || !keyFits(s) || !answerRead(s)) continue;
  const a = keyView(s, s.analysis).lead;
  if (a.idealT < freeFrom(s) + 0.7) continue;
  SNAPS.push({ ...snap, setup, a, worth: readWorth(s, a).value });
}

function make(c, { none = false, extra = {} } = {}) {
  const s = freshSnap(c.setup, extra, 12, true);
  s.analysis = keyAtSnap(s, c.scenario.analysis);
  if (none) {
    s.analysis = { ...s.analysis, reads: s.analysis.reads.map((r) => ({ ...r, value: Math.min(r.value, 0.1) })) };
    s.keyUnderCalls = true;
  }
  return s;
}

const wide = (s) => (s.ballX < FIELD_WIDTH / 2 ? 1 : -1);
const sideOf = (s, id) => Math.sign(s.byId[id].x - s.qb.x) || 1;
const rushNear = (s) => s.pressure.level !== "clean" || s.pressure.ttc < 1.2;
const openest = (s) => {
  const r = readSnapshot(s).sort((p, q) => q.open - p.open)[0];
  return r ? r.id : null;
};
function fire(s, m, id) {
  if (m.fired || !id || !s.byId[id]) return;
  m.fired = command(s, { type: "throw", id, throwType: autoThrowType(s, s.byId[id]) === "lob" ? "lob" : "bullet" });
}
function begun(s, m, when = true) {
  if (m.t0 === undefined && when && freeReady(s)) m.t0 = s.t;
  return m.t0 !== undefined;
}
function evade(s, m, box) {
  if (m.next > s.t) return;
  m.next = s.t + 0.15;
  const q = s.qb;
  const home = s.setPoint || s.dropTarget;
  let best = [0, 0];
  let top = -Infinity;
  for (let i = 0; i < 12; i++) {
    const ux = Math.cos((i / 12) * 2 * Math.PI);
    const uy = Math.sin((i / 12) * 2 * Math.PI);
    const x = q.x + ux * 3;
    const y = q.y + uy * 3;
    let v = y > s.los - 1.5 || x < 3 || x > FIELD_WIDTH - 3 || y < s.los - 14 ? -20 : 0;
    if (box && (Math.abs(x - s.ballX) > box || home.y - y > 2.5)) v -= 20;
    let near = 10;
    for (const d of s.defense) if (!(d.down > 0)) near = Math.min(near, Math.hypot(d.x - x, d.y - y));
    v += near - Math.abs(uy) * 0.5;
    if (v > top) [top, best] = [v, [ux, uy]];
  }
  steer(s, best[0], best[1]);
}

const WAYS = {
  still: (s, m, a) => s.t >= a.idealT && fire(s, m, a.id),
  step: (s, m, a) => {
    if (begun(s, m, s.t >= a.idealT - 0.5)) s.t - m.t0 < 0.2 ? steer(s, wide(s), 0, 0) : steer(s, 0, 0);
    if (s.t >= a.idealT) fire(s, m, a.id);
  },
  hard: (s, m, a) => {
    if (begun(s, m, s.t >= a.idealT - 0.55)) steer(s, (m.dir ??= sideOf(s, a.id)), 0);
    if (s.t >= a.idealT) fire(s, m, a.id);
  },
  across: (s, m, a) => {
    if (begun(s, m, s.t >= a.idealT - 0.55)) steer(s, (m.dir ??= -sideOf(s, a.id)), 0);
    if (s.t >= a.idealT) fire(s, m, a.id);
  },
  back: (s, m, a) => {
    if (begun(s, m, s.t >= a.idealT - 0.5)) steer(s, 0, -1);
    if (s.t >= a.idealT) fire(s, m, a.id);
  },
  out: (s, m, a) => {
    if (begun(s, m, s.t >= a.idealT - 1.3)) steer(s, (m.dir ??= sideOf(s, a.id)), 0);
    if (s.t >= a.idealT) fire(s, m, a.id);
  },
  up: (s, m) => begun(s, m) && steer(s, 0, 1),
  run: (s, m) => {
    if (!begun(s, m)) return;
    if (Math.abs(s.qb.x - s.ballX) > 8) m.up = true;
    m.up ? steer(s, wide(s) * 0.3, 1) : steer(s, wide(s), 0);
  },
  escape: (s, m) => {
    if (!begun(s, m, rushNear(s))) return;
    if (s.t - m.t0 > 1.6) return steer(s, 0, 1);
    evade(s, m);
    if (s.t - m.t0 > 0.6) fire(s, m, openest(s));
  },
  dodge: (s, m, a) => {
    if (!begun(s, m, rushNear(s) || s.t > a.idealT + 0.8)) return;
    evade(s, m, 3.8);
    if (s.t - m.t0 > 0.6 && s.t > a.idealT + s.knobs.rhythmWidth + 0.6) fire(s, m, openest(s));
  },
  flee: (s, m) => begun(s, m, rushNear(s)) && evade(s, m),
  drift: (s, m) => begun(s, m) && ((s.setPoint || s.dropTarget).y - s.qb.y < 3.2 ? steer(s, 0, -1, 0) : steer(s, 0, 0)),
  circle: (s, m) => begun(s, m) && evade(s, m, 3.8),
  late: (s, m, a) => {
    if (begun(s, m)) evade(s, m, 3.8);
    if (s.t >= a.idealT + 1.5) fire(s, m, a.id);
  },
};

function play(c, way, opts) {
  const s = make(c, opts);
  const m = {};
  for (let i = 0; i < 1200 && s.phase === "live"; i++) {
    WAYS[way](s, m, c.a);
    step(s);
  }
  const prot = !!s.throwInfo && noPickFor(s);
  finish(s);
  const game = { ...c.game, stats: { ...c.game.stats }, snaps: [], index: 0, over: false };
  const entry = recordSnap(game, c.scenario, s);
  return { c, way, s, entry, g: entry.grade, k: entry.grade.checks.feet, prot, none: !!(opts && opts.none) };
}

let played = null;
function all() {
  if (played) return played;
  played = [];
  SNAPS.forEach((c, i) => {
    for (const way of Object.keys(WAYS)) played.push(play(c, way));
    if (i % 2 === 0) for (const way of ["out", "dodge", "run"]) played.push(play(c, way, { none: true }));
  });
  return played;
}
const of = (way) => all().filter((p) => p.way === way && !p.none);
const mean = (xs) => xs.reduce((n, p) => n + p.g.play, 0) / xs.length;
const thrown = (s) => !!s.throwInfo && !s.throwInfo.throwaway;
const holdAt = (s) => keyView(s, s.analysis).last.idealT + s.knobs.rhythmWidth + 0.5;
const CLEAN = (t) => ({ t, pressure: "clean", ttc: 3, rusherId: null });
const RUSHED = (s, t) => ({ t, pressure: "muddy", ttc: 0.8, rusherId: s.rushers[0] ? s.rushers[0].id : null });

// The same finished snap graded again with something changed.
function regrade(s, change) {
  const y = s.qb.y;
  const keep = { result: s.result, throwInfo: s.throwInfo, scramble: s.scramble, hotFree: s.hotFree, throwQueue: s.throwQueue, decidedAt: s.decidedAt, steered: s.steered, t: s.t, ball: s.ball, down: s.down };
  const feet = s.free.footwork;
  const abandoned = s.free.abandoned;
  s.result = { ...s.result };
  s.steered = { ...s.steered };
  if (s.throwInfo) s.throwInfo = { ...s.throwInfo, run: s.throwInfo.run && { ...s.throwInfo.run } };
  s.free.footwork = { ...feet, into: { ...feet.into } };
  try {
    change(s);
    return { g: gradeSnap(s), seen: look(s) };
  } finally {
    Object.assign(s, keep);
    s.qb.y = y;
    s.free.footwork = feet;
    s.free.abandoned = abandoned;
    delete s.clockCtx;
  }
}
// What the checks on wording read, taken while the snap stands as graded.
function look(s) {
  const ti = s.throwInfo;
  const run = (ti && ti.run) || null;
  const m = s.free.footwork;
  return { r: s.result, ti, run, m, off: offSchedule(s), left: commitment(s), into: ranInto(atContact(s), s.result.by), climbed: climbed(atContact(s)), circled: circled(s), dodge: s.result.kind === "sack" ? dodgeHeld(s, downAt(s)) : run && run.dodge, cut: cutShort(s), fled: fledAt(s), none: !!s.keyUnderCalls && !answerRead(s), holdAt: holdAt(s), thrown: thrown(s) };
}

// ------------------------------------------------------------ the rules

test("a pocket step, then the right read on time, keeps full credit", () => {
  const still = of("still");
  const stepped = of("step");
  let both = 0;
  let same = 0;
  stepped.forEach((p, i) => {
    assert.equal(still[i].k, undefined);
    if (!p.k || !thrown(p.s) || !thrown(still[i].s)) return;
    both++;
    if (p.g.play === still[i].g.play) same++;
    assert.equal(p.k.fault, null);
    assert.equal(p.k.off, false);
    assert.equal(p.prot, still[i].prot);
    assert.notEqual(p.s.result.kind, "int");
  });
  assert.ok(both >= 10 && same >= both * 0.9, `${same} of ${both}`);
});

test("running hard in a clean pocket takes half a point off a plus", () => {
  let n = 0;
  for (const p of of("step")) {
    if (!p.k || !thrown(p.s) || !p.g.checks.keeps) continue;
    const { g } = regrade(p.s, (s) => (Object.assign(s.throwInfo.run, { needless: true, near: false }), (s.throwInfo.hit = false)));
    if (p.g.play > 0) {
      // A rusher his running drew close by changes the words, not the charge.
      for (const more of [(s) => (s.throwInfo.hit = true), (s) => (s.throwInfo.run.near = true)]) {
        const drawn = regrade(p.s, (s) => ((s.throwInfo.run.needless = true), more(s))).g;
        assert.equal(drawn.play, g.play);
        assert.ok(drawn.why.endsWith(FEET_WORDS.hardNear), drawn.why);
      }
      n++;
      assert.equal(g.play, p.g.play - THROW.hardCost);
      assert.equal(g.checks.feet.fault, "hard");
      assert.ok(g.why.endsWith(FEET_WORDS.hard));
      assert.ok(!g.notes.some((x) => /nothing more you could do/.test(x)));
    } else assert.equal(g.play, p.g.play);
  }
  assert.ok(n >= 4);
  // Under pressure it costs nothing.
  const s = set();
  carry(s, 7, 0);
  const aim = { x: s.qb.x + 8, y: s.los + 12 };
  s.pressure = { level: "clean", ttc: 3, rusherId: null };
  assert.equal(freeThrow(s, aim, "bullet").info.needless, true);
  s.pressure = { level: "muddy", ttc: 0.8, rusherId: null };
  assert.equal(freeThrow(s, aim, "bullet").info.needless, false);
  // A free rusher close by that the rush read leaves out is noted.
  s.pressure = { level: "clean", ttc: 3, rusherId: null };
  const d = s.defense.find((x) => x.rush);
  Object.assign(d, { down: 0, x: s.qb.x + 2, y: s.qb.y + 2 });
  d.rush.phase = "free";
  assert.equal(freeThrow(s, aim, "bullet").info.near, true);
  d.down = 99;
  assert.equal(freeThrow(s, aim, "bullet").info.near, false);

  // Letting go just before the press doesn't undo it.
  s.pressure = { level: "clean", ttc: 3, rusherId: null };
  steer(s, 1, 0);
  wait(s, 0.6);
  const at = s.free.footwork.hardAt;
  assert.ok(Math.abs(at - s.t) < 0.05);
  carry(s, (THROW.hard + THROW.hardGrade) / 2, 0);
  assert.equal(freeThrow(s, aim, "bullet").info.needless, true);
  s.free.footwork.hardAt = at - THROW.hardFor - 0.1;
  assert.equal(freeThrow(s, aim, "bullet").info.needless, false);
});

test("off schedule nothing is protected, only a catch earns, and nothing beats the answer", () => {
  let n = 0;
  for (const p of all()) {
    if (!p.k || !p.k.off) continue;
    n++;
    if (thrown(p.s)) {
      assert.equal(p.prot, false, `${p.way}: protected off schedule`);
      if (p.s.result.kind !== "complete") assert.ok(p.g.play <= 0, p.g.why);
    }
    if (p.none) assert.ok(p.g.play <= 0, p.g.why);
    else assert.ok(p.g.play <= Math.max(0, p.g.ceiling ?? p.c.worth), p.g.why);
  }
  assert.ok(n >= 20);
  const p = of("step").find((x) => x.prot);
  const ti = p.s.throwInfo;
  assert.equal(keepsWorth(p.s, p.s.analysis, p.c.a, ti.commandT), true);
  assert.equal(keepsWorthFree(p.s, p.s.analysis, p.c.a, ti.commandT, false), true);
  assert.equal(keepsWorthFree(p.s, p.s.analysis, p.c.a, ti.commandT, true), false);
});

test("leaving a clean pocket early costs, and is timed at the commitment", () => {
  let n = 0;
  for (const p of of("out")) {
    if (!p.k || !p.k.off || p.k.inside || !thrown(p.s)) continue;
    n++;
    const t = Math.min(p.s.throwInfo.commandT, p.c.a.idealT);
    const clean = regrade(p.s, (s) => (s.free.footwork.commit = CLEAN(t))).g;
    const rushed = regrade(p.s, (s) => (s.free.footwork.commit = RUSHED(s, t))).g;
    assert.equal(clean.checks.feet.fault, "left");
    assert.equal(rushed.checks.feet.fault, null);
    assert.equal(clean.checks.feet.leftAt, t);
    assert.ok(clean.play <= rushed.play && clean.play >= -2);
    if (rushed.play > -1) assert.ok(clean.play >= -0.5);
    if (rushed.play > -0.5 && !/worth no more/.test(rushed.why)) assert.equal(clean.play, rushed.play - THROW.fault);
    const late = regrade(p.s, (s) => (s.free.footwork.commit = RUSHED(s, holdAt(s) + 0.2))).g;
    assert.match(late.why, /^Held it/);
    assert.equal(late.checks.feet.fault, "held");
  }
  assert.ok(n >= 5);
  assert.ok(mean(of("up")) < mean(of("still")) - 0.25);
  assert.ok(mean(of("run")) < mean(of("still")) - 0.25);
});

// A sack in the pocket, before the hold, with nothing else charged.
function sacked() {
  const p = [...of("drift"), ...of("circle")].find((x) => x.k && x.s.result.kind === "sack" && !x.s.scramble && x.s.result.by);
  assert.ok(p, "a sack in the pocket");
  return (change) =>
    regrade(p.s, (s) => {
      s.hotFree = false;
      s.throwQueue = null;
      s.steered.retreated = 0;
      Object.assign(s.result, { t: p.c.a.idealT, fumble: false, yards: -6, oob: false });
      s.t = s.result.t;
      s.free.abandoned = null;
      Object.assign(s.free.footwork, { out: false, outAt: null, go: null, dodge: null, stood: false, up: 0, climb: 0, into: {}, drift: 0, path: 0, turns: 0, broke: null, flee: null, fled: null });
      change(s, s.free.footwork);
    });
}
const outside = (s, c) => {
  s.scramble = { t0: c.t, dir: 1, pressure: c.pressure, ttc: c.ttc, rusherId: c.rusherId };
  s.free.footwork.commit = c;
};

test("sacks his feet brought on", () => {
  const sack = sacked();
  assert.equal(sack(() => {}).g.play, 0);
  const into = sack((s, m) => {
    m.go = CLEAN(0.5);
    m.into[s.result.by] = s.t;
  }).g;
  assert.deepEqual([into.play, into.why], [-0.5, FEET_WORDS.into]);
  assert.ok(into.notes.includes(FEET_WORDS.intoNote));
  const third = (change) => sack((s, m) => ((s.down = 3), change(s, m))).g.notes.some((n) => /^Live for the next down/.test(n));
  assert.ok(third(() => {}));
  assert.ok(!third((s, m) => Object.assign(m, { go: CLEAN(0.5), up: THROW.charge })));
  assert.ok(!third((s) => (s.free.abandoned = { t: 0.4, short: 3 })));
  assert.equal(sack((s, m) => {
    m.go = RUSHED(s, 0.5);
    m.into[s.result.by] = s.t;
  }).g.play, 0);
  assert.equal(sack((s, m) => {
    m.go = CLEAN(0.5);
    m.up = THROW.charge;
    s.result.fumble = true;
  }).g.play, -1);
  assert.equal(sack((s, m) => (m.drift = 3)).g.why, FEET_WORDS.drift(3));
  // Climbed up from a clean pocket and stopped there.
  const home = (s) => (s.setPoint || s.dropTarget).y;
  const up = sack((s, m) => {
    m.climb = 3;
    s.qb.y = home(s) + 3;
  }).g;
  assert.deepEqual([up.play, up.why], [-0.5, FEET_WORDS.into]);
  assert.equal(sack((s, m) => Object.assign(m, { path: 12, turns: 3 })).g.why, FEET_WORDS.circle(12));
  assert.equal(sack((s) => outside(s, CLEAN(0.5))).g.why, FEET_WORDS.leftSack);

  // After escaping pressure the hold is timed when he left.
  const after = (c) =>
    sack((s) => {
      s.result.t = holdAt(s) + 0.8;
      outside(s, c(s));
    }).g;
  const esc = after((s) => RUSHED(s, holdAt(s) - 0.4));
  assert.deepEqual([esc.play, esc.why], [0, FEET_WORDS.escaped]);
  assert.match(after((s) => RUSHED(s, holdAt(s) + 0.2)).why, /^Held it/);
  assert.match(after((s) => CLEAN(holdAt(s) - 0.4)).why, /^Held it/);
});

test("every on-time right read inside the pocket stays protected", () => {
  const ways = new Set();
  for (const p of [...of("hard"), ...of("across"), ...of("back")]) {
    if (!p.k || !thrown(p.s) || p.s.throwInfo.run.off || !p.s.setup.noPickOnRightRead) continue;
    const ti = p.s.throwInfo;
    const kept = keepsWorth(p.s, p.s.analysis, p.c.a, ti.commandT);
    assert.equal(p.prot, kept, `${p.way}: ${ti.run.way}`);
    if (!kept) continue;
    if (ti.run.gait === "run") ways.add(ti.run.way);
    assert.notEqual(p.s.result.kind, "int");
    assert.equal(p.k.inside, false);
    // An escape before it changes nothing either.
    const { g } = regrade(p.s, (s) => (s.throwInfo.run.dodge = RUSHED(s, Math.max(0, ti.commandT - 0.5))));
    assert.deepEqual([g.play, g.why, g.checks.feet.inside], [p.g.play, p.g.why, false]);
  }
  assert.deepEqual([...ways].sort(), ["across", "back", "flow"]);
  const back = of("back").find((p) => thrown(p.s) && p.s.throwInfo.run && p.s.throwInfo.run.label === "throwing on the retreat");
  assert.ok(back && back.s.ball.error.parts.some((x) => x.label === "throwing on the retreat"));
});

// His feet read by hand, with a rusher `dx`, `dy` yards off him.
function feetByHand(dx = 3, dy = 6) {
  const s = set();
  const r = s.defense[0];
  s.moveInput = null;
  s.free.footwork = null;
  s.free.def = null;
  Object.assign(s.qb, { vx: 0, vy: 0 });
  Object.assign(s.free.body, { gap: 1, assist: false });
  Object.assign(r, { x: s.qb.x + dx, y: s.qb.y + dy });
  const rush = (ttc) => (s.pressure = { level: ttc < 1 ? "muddy" : "clean", ttc, rusherId: r.id });
  const go = (vx, vy, sec) => {
    for (let i = 0; i < Math.round(sec / DT); i++) {
      s.t += DT;
      s.free.own = { vx, vy };
      trackFeet(s, DT);
    }
    return dodgeAt(s, s.t);
  };
  rush(0.8);
  go(0, 0, DT);
  return { s, r, m: s.free.footwork, rush, go };
}

test("about a yard and a half away from the rush is an escape at any pace", () => {
  for (const pace of [2.5, 3.4, 7]) {
    const { go } = feetByHand();
    assert.equal(go(-pace, 0, 0.8 / pace), null, "a short step");
    assert.ok(go(-pace, 0, 0.8 / pace), `at ${pace} yd/s`);
  }
  // Two taps are one move.
  const taps = feetByHand();
  taps.go(-4, 0, 0.18);
  assert.equal(taps.go(0, 0, 0.15), null);
  assert.ok(taps.go(-4, 0, 0.18));
  // Across the path of a rusher straight ahead counts.
  assert.ok(feetByHand(0, 6).go(3.4, 0, 0.6));
  // At him, up into him, or there and back doesn't.
  assert.equal(feetByHand().go(3.4, 0, 0.6), null);
  assert.equal(feetByHand().go(0, 7, 0.4), null);
  const shuffle = feetByHand();
  for (let i = 0; i < 3; i++) assert.equal(shuffle.go(-4, 0, 0.2) || shuffle.go(4, 0, 0.2), null);
  // A fake at him first doesn't spoil it.
  const fake = feetByHand();
  fake.go(6, 0, 0.2);
  assert.ok(fake.go(-6, 0, 0.3));
  // In a clean pocket it is no escape.
  const calm = feetByHand();
  calm.rush(3);
  assert.equal(calm.go(-6, 0, 0.4), null);
  // Carrying on that way as the rush arrives isn't one; turning away is.
  calm.go(-6, 0, 0.2);
  calm.rush(0.8);
  assert.equal(calm.go(-6, 0, 0.4), null);
  assert.ok(calm.go(0, -6, 0.3));
});

test("a dodge begun just early, or just after a step, is still an escape", () => {
  const early = feetByHand();
  early.rush(1.6);
  early.go(-4, 0, 0.3);
  early.rush(1.3);
  const from = early.s.t;
  // Only the ground covered under pressure counts.
  assert.equal(early.go(-4, 0, 0.25), null);
  assert.ok(early.go(-4, 0, 0.1).t > from);

  const tapped = (sec) => {
    const h = feetByHand();
    const push = (vx, len) => ((h.s.free.body.gap = 0), h.go(vx, 0, len));
    const letGo = (vx, len) => ((h.s.free.body.gap = DT), h.go(vx, 0, len));
    h.rush(3);
    push(-4, sec);
    h.rush(1.3);
    // What is left of the step's pace is no escape.
    assert.equal(letGo(-6, 0.25), null);
    return push(-6, 0.3);
  };
  assert.ok(tapped(0.15));
  assert.equal(tapped(0.5), null);
});

test("the first escape inside the pocket is the one recorded", () => {
  const { s, m, go } = feetByHand();
  const first = go(-6, 0, 0.3);
  assert.ok(first);
  assert.equal(go(-6, 0, 0.4).t, first.t);
  assert.equal(dodgeAt(s, first.t + THROW.escapeFor + 0.1), null);
  assert.equal(cost(s, 7, 0, 8, 12).info.dodge.t, first.t);
  // Once that one has run out, a new one counts.
  m.dodge = { ...first, t: s.t - THROW.escapeFor - 0.1 };
  assert.ok(go(-6, 0, 0.3).t > first.t);
});

test("standing still after an escape ends it before a sack", () => {
  const { s, go } = feetByHand();
  const first = go(-6, 0, 0.3);
  go(0, 0, THROW.stand - 0.1);
  assert.equal(dodgeHeld(s, s.t).t, first.t);
  go(0, 0, 0.2);
  assert.equal(dodgeHeld(s, s.t), null);
  // A twitch doesn't bring it back, and a throw still follows it.
  go(-6, 0, 0.05);
  assert.equal(dodgeHeld(s, s.t), null);
  assert.equal(dodgeAt(s, s.t).t, first.t);
  // A new escape counts from when it began.
  assert.ok(go(0, -6, 0.3).t > first.t);
  assert.ok(dodgeHeld(s, s.t));
});

test("a light push away from the rush in a real pocket counts as an escape", () => {
  let n = 0;
  let counted = 0;
  for (const [c, seed] of SNAPS.flatMap((c) => [[c, c.setup.seed], [c, 7]])) {
    const s = make(c, { extra: { seed } });
    wait(s, 6, (x) => x.t > 1.2 && x.pressure.ttc < 1 && freeReady(x));
    const r = s.byId[s.pressure.rusherId];
    if (s.phase !== "live" || !r || Math.abs(r.x - s.qb.x) < 1.5) continue;
    steer(s, -Math.sign(r.x - s.qb.x), 0, 0);
    wait(s, 0.6);
    steer(s, 0, 0);
    wait(s, 0.2);
    if (s.phase !== "live" || s.struggle || !s.free || !s.free.footwork) continue;
    n++;
    if (s.free.footwork.dodge) counted++;
  }
  assert.ok(n >= 5 && counted >= n * 0.7, `${counted} of ${n}`);
});

test("a late throw after escaping in the pocket is graded as one outside it, up to 0", () => {
  let n = 0;
  let none = 0;
  for (const p of all()) {
    if (!p.k || !thrown(p.s) || !p.s.throwInfo.run || p.s.throwInfo.run.off) continue;
    const t = p.s.throwInfo.commandT;
    const keyed = regrade(p.s, (s) => (s.throwInfo.run.dodge = null)).g;
    const at = p.none ? t - 0.6 : Math.min(t - 0.6, holdAt(p.s) - 0.1);
    const inside = (c) => regrade(p.s, (s) => (s.throwInfo.run.dodge = c)).g;
    const out = (c) =>
      regrade(p.s, (s) => {
        s.throwInfo.run.off = true;
        outside(s, c);
      }).g;
    const c = RUSHED(p.s, at);
    const g = inside(c);
    const due = !keyed.checks.keeps && !p.s.result.savedPick && (p.none || t > holdAt(p.s));
    assert.equal(g.checks.feet.inside, due, `${p.way}: ${keyed.why}`);
    if (!due) {
      assert.equal(g.why, keyed.why);
      continue;
    }
    n++;
    if (p.none) none++;
    assert.equal(g.checks.feet.leftAt, at);
    assert.ok(g.notes.some((x) => / s from you when you moved at /.test(x)));
    assert.equal(g.play, Math.min(0, out(c).play), `${g.why} / ${out(c).why}`);
    if (p.none) continue;
    const late = RUSHED(p.s, holdAt(p.s) + 0.05);
    assert.match(inside(late).why, /^Held it/);
    assert.equal(inside(late).play, Math.min(0, out(late).play));
  }
  assert.ok(n >= 6 && none >= 1, `${n} escapes, ${none} with no answer`);
});

test("a sack after escaping in the pocket is timed at the escape", () => {
  const sack = sacked();
  const after = (lead, more = () => {}) =>
    sack((s, m) => {
      s.result.t = holdAt(s) + 0.8;
      m.dodge = RUSHED(s, holdAt(s) + lead);
      more(s, m);
    }).g;
  const g = after(-0.4);
  assert.deepEqual([g.play, g.why], [0, FEET_WORDS.escaped]);
  assert.deepEqual([g.checks.feet.inside, g.checks.feet.off, g.checks.feet.pressed], [true, false, true]);
  assert.ok(g.notes.some((x) => / s from you when you moved at /.test(x)));
  assert.ok(!g.notes.some((x) => /You got to the last beat/.test(x)));
  assert.match(after(0.2).why, /^Held it/);
  // Drifting back or wandering is no escape, and neither is one long past.
  assert.match(after(-0.4, (s, m) => (m.drift = 3)).why, /^Held it/);
  assert.match(after(-0.4, (s, m) => Object.assign(m, { path: 12, turns: 3 })).why, /^Held it/);
  assert.match(after(0.8 - THROW.escapeFor - 0.1).why, /^Held it/);
  // Nor is one he stood still after.
  assert.match(after(-0.4, (s, m) => (m.stood = true)).why, /^Held it/);
  // A free rusher left unanswered is still his.
  const hot = after(-0.4, (s) => (s.hotFree = true));
  assert.deepEqual([hot.play, hot.checks.feet.inside], [-0.5, true]);
  const early = sack((s, m) => {
    s.hotFree = true;
    m.dodge = RUSHED(s, Math.max(0, s.result.t - 0.5));
  }).g;
  assert.deepEqual([early.play, early.checks.feet.inside], [-0.5, false]);
});

test("a sack after cutting the drop short is his", () => {
  const sack = sacked();
  const cut = (abandoned, more = () => {}) =>
    sack((s, m) => {
      s.result.t = Math.max(0.6, keyView(s, s.analysis).last.idealT - 0.3);
      s.free.abandoned = abandoned;
      more(s, m);
    }).g;
  assert.equal(cut(null).play, 0);
  for (const odd of [{ t: 0.4, short: THROW.short - 0.1 }, { t: 0.4 }, { short: 3 }, { t: NaN, short: 3 }, true]) assert.equal(cut(odd).play, 0);
  const g = cut({ t: 0.4, short: 3.2 });
  assert.deepEqual([g.play, g.why, g.checks.feet.fault, g.checks.feet.cutAt], [-0.5, FEET_WORDS.short(3), "short", 0.4]);
  assert.ok(g.notes.includes(FEET_WORDS.shortNote));
  assert.equal(cut({ t: 0.4, short: 3 }, (s) => (s.result.fumble = true)).play, -1);
  // Pressure that came after the breakout doesn't excuse it.
  const broke = (at) => (s, m) => Object.assign(m, { out: true, outAt: at(s) });
  assert.equal(cut({ t: 0.4, short: 3 }, (s, m) => (broke(() => CLEAN(0.4))(s, m), (m.dodge = RUSHED(s, 0.45)))).why, FEET_WORDS.short(3));
  assert.equal(cut({ t: 0.4, short: 3 }, (s) => outside(s, RUSHED(s, 0.45))).why, FEET_WORDS.short(3));
  // Pressure that made him break out does. Reaching the depth afterwards doesn't.
  assert.equal(cut({ t: 0.4, short: 3 }, broke((s) => RUSHED(s, 0.4))).play, 0);
  assert.equal(cut({ t: 0.4, short: 3 }, broke(() => ({ ...CLEAN(0.4), ttc: 1.2 }))).why, FEET_WORDS.short(3));
  assert.equal(cut({ t: 0.4, short: 3 }, (s) => ((s.decidedAt = 0.3), (s.free.body.chosen = true), outside(s, RUSHED(s, 0.3)))).play, 0);
  // Leaving under his own steering is judged by the read at the breakout.
  assert.equal(cut({ t: 0.4, short: 3 }, (s, m) => (broke(() => CLEAN(0.4))(s, m), (s.decidedAt = 0.4), (s.free.body.chosen = false), outside(s, RUSHED(s, 0.4)))).why, FEET_WORDS.short(3));
  sack((s, m) => {
    broke(() => CLEAN(0.4))(s, m);
    s.free.abandoned = { t: 0.4, short: 3 };
    const was = s.free.body.rest;
    s.free.body.rest = { x: s.qb.x, y: s.qb.y - 0.5 };
    const near = cutShort(s);
    s.free.body.rest = was;
    assert.ok(near);
  });
  // Other charges stand, and a hold after standing there is still a hold.
  assert.equal(cut({ t: 0.4, short: 3 }, (s) => outside(s, CLEAN(0.45))).why, FEET_WORDS.leftSack);
  assert.match(cut({ t: 0.4, short: 3 }, (s) => (s.result.t = holdAt(s) + 0.5)).why, /^Held it/);
});

test("breaking out of the drop and running on costs one half point", () => {
  const sack = sacked();
  const ran = (more = () => {}, way = {}) =>
    sack((s, m) => {
      s.result.t = holdAt(s) + 0.8;
      s.t = s.result.t;
      s.free.abandoned = { t: 0.4, short: 3 };
      Object.assign(m, { out: true, outAt: CLEAN(0.4), broke: { t: 0.4, x: 2, y: 0, for: 0.4, idle: 0, stood: false, ...way } });
      more(s, m);
    }).g;
  const inside = ran();
  assert.deepEqual([inside.play, inside.why, inside.checks.feet.fault], [-0.5, FEET_WORDS.short(3), "short"]);
  const out = ran((s) => outside(s, CLEAN(0.4)));
  assert.deepEqual([out.play, out.why, out.checks.feet.cost], [-0.5, FEET_WORDS.leftSack, 0.5]);
  // Cut short, left clean and ran into him: still one charge.
  const all3 = ran((s, m) => (outside(s, CLEAN(0.4)), (m.into[s.result.by] = s.t)));
  assert.deepEqual([all3.play, all3.why], [-0.5, FEET_WORDS.into]);
  assert.equal(ran((s) => (s.result.fumble = true)).play, -1);
  // Standing still after it, going straight upfield, or keeping it far too long is a hold.
  assert.match(ran(() => {}, { stood: true }).why, /^Held it/);
  assert.match(ran(() => {}, { x: 0, y: 2 }).why, /^Held it/);
  assert.match(ran((s) => (s.result.t = holdAt(s) + THROW.brokeFor + 0.2)).why, /^Held it/);
  const deep = ran((s) => {
    s.steered.retreated = 8;
    s.result.yards = (s.setPoint || s.dropTarget).y - s.los - 8;
  });
  assert.ok(deep.play <= -1, deep.why);
});

test("moving away from a rush he saw in the drop never grades worse than standing", () => {
  const sack = sacked();
  const fled = (more = () => {}, at = 0.5) =>
    sack((s, m) => {
      s.result.t = holdAt(s) + 0.8;
      s.t = s.result.t;
      s.free.abandoned = { t: at, short: 3 };
      Object.assign(m, { out: true, outAt: CLEAN(at), fled: RUSHED(s, at) });
      more(s, m);
    }).g;
  const stood = (more) => sack((s, m) => ((s.result.t = 0.5), more(s, m))).g.play;
  const hot = (s) => (s.hotFree = true);
  for (const more of [() => {}, hot]) {
    for (const how of [() => {}, (s) => outside(s, CLEAN(0.5)), (s) => outside(s, RUSHED(s, 0.5)), (s, m) => Object.assign(m, { go: CLEAN(0.5), up: 3, path: 12, turns: 3, drift: 3, stood: true })]) {
      const g = fled((s, m) => (more(s, m), how(s, m)));
      assert.ok(g.play >= stood(more), g.why);
      assert.equal(g.checks.feet.fault, null);
    }
  }
  assert.equal(fled(hot, 0.5).why, "A rusher came free and the hot throw was there.");
  const g = fled();
  assert.deepEqual([g.play, g.why, g.checks.feet.inside], [0, FEET_WORDS.escaped, true]);
  assert.ok(g.notes.some((x) => / s from you when you moved at /.test(x)));
  // Far too long after the answer it is a hold again.
  assert.match(fled((s) => (s.result.t = holdAt(s) + THROW.fleeFor + 0.2)).why, /^Held it/);
});

test("a free rusher or showing pressure in the drop makes a move away count", () => {
  const inDrop = (dx, dy, phase) => {
    const h = feetByHand(dx, dy);
    h.s.t = 0.2;
    h.s.drop = { ...h.s.drop, setTime: 3, boot: false };
    h.s.screen = null;
    h.s.free.footwork = null;
    h.s.rushers = [{ ...h.r, rush: { ...h.r.rush, phase, readsScreen: false, chaseFake: false, winT: 9, engagedT: 0 }, down: 0 }];
    h.s.byId = { ...h.s.byId, [h.r.id]: h.s.rushers[0] };
    h.rush(3);
    h.go(0, 0, DT);
    return h;
  };
  const free = inDrop(3, 7, "free");
  free.go(-5, 0, 0.3);
  assert.ok(fledAt(free.s) && fledAt(free.s).rusherId === free.r.id);
  const at = inDrop(0, 7, "free");
  at.go(0, 5, 0.3);
  assert.equal(fledAt(at.s), null, "straight at him");
  const far = inDrop(3, THROW.fleeNear + 1, "free");
  far.go(-5, 0, 0.3);
  assert.equal(fledAt(far.s), null);
  const blocked = inDrop(3, 7, "engaged");
  blocked.go(-5, 0, 0.3);
  assert.equal(fledAt(blocked.s), null);
  const seen = inDrop(3, 7, "engaged");
  seen.rush(0.9);
  seen.go(-5, 0, 0.3);
  assert.ok(fledAt(seen.s));
  const screen = inDrop(3, 7, "free");
  screen.s.screen = {};
  screen.go(-5, 0, 0.3);
  assert.equal(fledAt(screen.s), null);
});

test("running out of a real drop is charged once", () => {
  let n = 0;
  for (const c of SNAPS) {
    const s = make(c);
    wait(s, 3, freeReady);
    if (s.qbSet || s.drop.boot || s.drop.setTime - s.t < 0.5) continue;
    steer(s, 1, 0, 1);
    finish(s);
    if (s.result.kind !== "sack" || brokeAt(s) === null || fledAt(s) || downAt(s) > holdAt(s) + THROW.brokeFor) continue;
    if (downAt(s) <= holdAt(s)) continue;
    n++;
    const g = gradeSnap(s);
    assert.notEqual(g.checks.feet.fault, "held", g.why);
    assert.ok(g.play >= (s.result.fumble ? -1 : -0.5), g.why);
  }
  assert.ok(n > 0);
});

test("a breakout from a real drop counts only if he keeps it", () => {
  let kept = 0;
  let back = 0;
  for (const c of SNAPS) {
    for (const hold of [0.1, 0.6]) {
      const s = make(c);
      wait(s, 3, freeReady);
      if (s.qbSet || s.drop.setTime - s.t < 0.8) continue;
      steer(s, 1, 0, 1);
      wait(s, hold);
      const was = cutShort(s);
      if (!was) continue;
      steer(s, 0, 0);
      wait(s, 0.1);
      if (s.phase !== "live") continue;
      if (hold < 0.3) {
        back++;
        assert.equal(cutShort(s), null);
        assert.equal(s.free.footwork.go, null);
      } else {
        kept++;
        assert.deepEqual(cutShort(s), was);
      }
    }
  }
  assert.ok(kept > 0 && back > 0, `${kept} kept, ${back} taken back`);
});

test("a pick after leaving in good time isn't blamed on a late throw", () => {
  const p = of("out").find((x) => x.k && thrown(x.s) && x.s.throwInfo.run.off);
  const late = (at) => regrade(p.s, (s) => {
    Object.assign(s.result, { kind: "int", why: "", yards: 0, td: false });
    Object.assign(s.throwInfo, { stare: 0, t: s.lastBeat + 1, commandT: s.lastBeat + 1 });
    s.free.footwork.commit = RUSHED(s, at(s));
  }).g.notes.some((n) => /Late throws give/.test(n));
  assert.equal(late(() => 0.3), false);
  assert.equal(late((s) => holdAt(s) + 0.2), true);
});

test("an excused sack after an escape still costs when it ends the game", () => {
  const sack = sacked();
  const late = (clock, change) =>
    sack((s, m) => {
      s.clockCtx = { series: newSeries({ quarter: 4, los: s.los, down: s.down, togo: s.togo, oppTimeouts: 1, twoMinute: true, clock, us: 20, them: 27, timeouts: 0 }), goal: { kind: "win", endQuarter: 4 } };
      change(s, m);
    }).g;
  for (const change of [(s, m) => (m.dodge = RUSHED(s, Math.max(0, s.result.t - 0.5))), (s) => outside(s, RUSHED(s, 0.5))]) {
    const g = late(3, change);
    assert.equal(g.play, -1);
    assert.ok(g.why.startsWith(FEET_WORDS.escaped) && /Taking the sack with no timeouts/.test(g.why), g.why);
    assert.ok(!g.notes.some((x) => x === null || x === undefined));
    assert.equal(late(110, change).play, 0);
  }
  // A sack the rush brought on him in the pocket is excused as ever.
  assert.equal(late(3, () => {}).play, 0);
});

// ------------------------------------------------------------ the wording

const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pattern = (w) => {
  if (typeof w === "string") return new RegExp(esc(w));
  if (w.length === 1) return new RegExp(esc(w(7777)).replace("7777", "(\\d+)"));
  return /(.+) was ([\d.]+) s from you when you moved at ([\d.]+) s\./;
};
const clean = (x) => !!x && !pressed(x);
const missed = (v) => v.thrown && v.r.kind !== "complete";
// What must hold wherever each sentence is said.
const TRUE = {
  hardNear: (v, g) => v.thrown && v.run.needless && !!(v.run.near || v.ti.hit) && !v.off && g.play >= 0 && g.checks.feet.cost > 0,
  hard: (v, g) => v.thrown && v.run.needless && !v.ti.hit && !v.run.near && !v.off && g.play >= 0 && g.checks.feet.cost > 0,
  left: (v) => v.off && clean(v.left) && !v.none && v.left.t <= v.holdAt && v.r.kind !== "sack",
  missed: (v, g) => missed(v) && g.checks.feet.off && g.checks.feet.gait !== "set" && g.play === 0,
  missedSet: (v, g) => missed(v) && v.off && v.run.gait === "set" && g.play === 0,
  missedDodge: (v, g) => missed(v) && !v.off && pressed(v.run.dodge) && v.run.gait === "set" && g.play === 0,
  dodged: (v, g) => v.thrown && v.r.kind === "complete" && !v.off && pressed(v.run.dodge) && g.play === 0,
  dodgeNote: (v, g, m) => {
    const d = (v.r.kind === "sack" && v.fled) || v.dodge;
    return !v.off && pressed(d) && m[3] === d.t.toFixed(2) && Math.abs(Number(m[2]) - d.ttc) < 0.06;
  },
  into: (v) => v.r.kind === "sack" && ((v.into && clean(v.off ? v.left : v.m.go)) || (!v.off && v.climbed)),
  leftSack: (v) => v.r.kind === "sack" && v.off && clean(v.left),
  short: (v, g, m) => v.r.kind === "sack" && !!v.cut && Number(m[1]) === Math.round(v.cut.short) && g.play < 0,
  shortNote: (v, g) => v.r.kind === "sack" && !!v.cut && g.checks.feet.fault === "short",
  drift: (v, g, m) => v.r.kind === "sack" && !v.off && v.m.drift >= THROW.drift && Number(m[1]) === Math.round(v.m.drift),
  circle: (v, g, m) => v.r.kind === "sack" && !v.off && v.circled && Number(m[1]) === Math.round(v.m.path),
  escaped: (v, g) => v.r.kind === "sack" && (v.fled ? pressed(v.fled) : v.off ? pressed(v.left) : pressed(v.dodge) && v.m.drift < THROW.drift && !v.circled) && !v.r.oob && g.play === 0,
  noneLeft: (v) => v.none && v.thrown && v.off && clean(v.left),
  across: (v) => missed(v) && v.run.gait === "run" && v.run.way === "across" && v.run.vx * (v.ti.aim.x - v.ti.qb.x) < 0,
  back: (v) => missed(v) && v.run.gait === "run" && v.run.way === "back" && v.run.vy < 0,
  intoNote: (v, g) => v.r.kind === "sack" && (v.into || v.climbed) && g.checks.feet.fault === "into",
  driftNote: (v, g) => !v.off && v.m.drift >= THROW.drift && (v.r.kind === "sack" || g.checks.lateBy > LATE),
  circleNote: (v, g, m) => !v.off && v.circled && Number(m[1]) === Math.round(v.m.path) && (v.r.kind === "sack" || g.checks.lateBy > LATE),
};

// One of each sentence, made on purpose, so none goes unchecked.
function staged() {
  const out = [];
  const sack = sacked();
  out.push(sack((s, m) => Object.assign(m, { go: CLEAN(0.5), up: THROW.charge })));
  out.push(sack((s, m) => (m.drift = 3)));
  out.push(sack((s) => (s.free.abandoned = { t: 0.4, short: 3 })));
  out.push(sack((s, m) => Object.assign(m, { path: 12, turns: 3 })));
  out.push(sack((s) => outside(s, CLEAN(0.5))));
  out.push(sack((s) => outside(s, RUSHED(s, 0.5))));
  out.push(sack((s, m) => (m.dodge = RUSHED(s, Math.max(0, s.result.t - 0.5)))));
  const miss = (s, way) => {
    Object.assign(s.result, { kind: "incomplete", why: "dropped", yards: 0, td: false });
    const dx = s.throwInfo.aim.x - s.throwInfo.qb.x || 1;
    s.throwInfo.aim = { ...s.throwInfo.aim, x: s.throwInfo.qb.x + dx };
    Object.assign(s.throwInfo.run, { gait: "run", boot: false, way, vx: way === "across" ? -7 * Math.sign(dx) : 0, vy: way === "back" ? -6 : 0 });
  };
  for (const p of all()) {
    if (!p.k || !thrown(p.s) || !p.s.throwInfo.run) continue;
    const run = p.s.throwInfo.run;
    const t = p.s.throwInfo.commandT;
    if (p.way === "step") out.push(regrade(p.s, (s) => Object.assign(s.throwInfo.run, { needless: true, near: true })));
    if (p.way === "step") out.push(regrade(p.s, (s) => (Object.assign(s.throwInfo.run, { needless: true, near: false }), (s.throwInfo.hit = false))));
    if (p.way === "hard") out.push(regrade(p.s, (s) => miss(s, "across")), regrade(p.s, (s) => miss(s, "back")));
    if (p.way === "out" && run.off) {
      const at = Math.min(t, p.c.a.idealT);
      out.push(regrade(p.s, (s) => (s.free.footwork.commit = CLEAN(at))));
      out.push(regrade(p.s, (s) => {
        s.free.footwork.commit = RUSHED(s, at);
        miss(s, "flow");
      }));
      out.push(regrade(p.s, (s) => {
        s.free.footwork.commit = RUSHED(s, at);
        miss(s, "flow");
        Object.assign(s.throwInfo.run, { gait: "set", way: "set" });
      }));
    }
    if (p.way === "late" || p.way === "dodge") {
      out.push(regrade(p.s, (s) => ((s.throwInfo.run.dodge = null), Object.assign(s.free.footwork, { drift: 3, path: 0 }))));
      out.push(regrade(p.s, (s) => ((s.throwInfo.run.dodge = null), Object.assign(s.free.footwork, { path: 12, turns: 3 }))));
      out.push(regrade(p.s, (s) => {
        s.throwInfo.run.dodge = RUSHED(s, Math.min(t - 0.6, holdAt(s) - 0.1));
        Object.assign(s.result, { kind: "complete", yards: 12, td: false, catcher: s.throwInfo.targetId });
        s.ball = { ...s.ball, aim: { x: s.throwInfo.aim.x, y: s.los + s.togo + 2 } };
        s.throwInfo.pressure = "muddy";
      }));
      out.push(regrade(p.s, (s) => {
        s.throwInfo.run.dodge = RUSHED(s, Math.min(t - 0.6, holdAt(s) - 0.1));
        miss(s, "flow");
        Object.assign(s.throwInfo.run, { gait: "set", way: "set" });
        s.ball = { ...s.ball, aim: { x: s.throwInfo.aim.x, y: s.los + s.togo + 2 } };
        s.throwInfo.pressure = "muddy";
      }));
    }
  }
  return out;
}

test("every new sentence is true wherever it is said", () => {
  assert.deepEqual(Object.keys(TRUE).sort(), Object.keys(FEET_WORDS).sort());
  const seen = Object.fromEntries(Object.keys(FEET_WORDS).map((k) => [k, 0]));
  const cases = [...all().map((p) => ({ g: p.g, seen: p.k ? look(p.s) : null })), ...staged()];
  for (const { g, seen: v } of cases) {
    const lines = [g.why || "", ...g.notes];
    for (const [name, w] of Object.entries(FEET_WORDS)) {
      const re = pattern(w);
      for (const line of lines) {
        const m = re.exec(line);
        if (!m) continue;
        // The same words stood before free scrambling for runs and throwaways.
        if (!v && name === "left") continue;
        assert.ok(v && TRUE[name](v, g, m), `${name} untrue: "${line}" (${v && v.r.kind})`);
        seen[name]++;
      }
    }
  }
  for (const [name, n] of Object.entries(seen)) assert.ok(n > 0, `${name} was never said`);
});

// ------------------------------------------------------------ the card

const strings = (o, out = []) => {
  if (typeof o === "string") out.push(o);
  else if (o && typeof o === "object") for (const v of Object.values(o)) strings(v, out);
  return out;
};
function card(s, entry) {
  const why = reasonOf(s, entry);
  const b = breakdownOf(s, entry);
  const tape = tapeCaption({ title: "Catch point", text: "Dropped." }, s, entry);
  for (const t of strings([why, b, tape, outcomeOf(s, entry)])) assert.ok(!BROKEN.test(t.replace(/[+-]0\.5\b/g, "half")), `"${t}"`);
  assert.ok(why.text, entry.grade.why);
  assert.ok(!/Threw on the run in a clean pocket|Broke into a run|Incomplete on the move|Incomplete off schedule|Incomplete after escaping|Ran into the defense from|before the sack|then was run down|got it out: the expected/.test(why.full), why.full);
  return { why, b, tape, stats: b.sections.flatMap((x) => x.stats || []) };
}

test("the result card reads the new wording", () => {
  for (const p of all()) {
    if (!p.k) continue;
    const { why, stats, b } = card(p.s, p.entry);
    if ((p.k.fault === "left" || (p.k.fault === "held" && p.k.off)) && p.g.play < 0) assert.ok(!b.sections.some((x) => x.verdict && /^(Right|Sound) read$/.test(x.verdict.text)));
    if (p.k.fault === "held" && p.k.off && p.g.play < 0) assert.ok(!/Then a /.test(why.full), why.full);
    if (p.k.off || p.k.inside) assert.ok(stats.some((x) => x.label === (p.k.fault === "short" ? "Broke off" : p.k.inside ? "Escaped" : "Took off")));
    if (thrown(p.s) && p.k.gait === "run") assert.ok(stats.some((x) => x.label === "Your feet"));
    if (p.k.off && thrown(p.s) && p.s.result.kind === "incomplete" && p.g.play === 0) {
      assert.equal(why.tag, "Graded on the decision");
      assert.ok(!/caught or not/.test(why.link));
    }
  }
  const p = of("step").find((x) => x.k && x.g.play > 0 && x.s.result.kind === "complete");
  const { g } = regrade(p.s, (s) => (Object.assign(s.throwInfo.run, { needless: true, near: false }), (s.throwInfo.hit = false)));
  const { why, tape } = card(p.s, { ...p.entry, grade: g });
  assert.match(why.text, /Ran in a clean pocket \(-0\.5\)\./);
  assert.match(tape.text, /Ran in a clean pocket/);
  assert.ok(tape.text.length <= TAPE_ROOM + 12, tape.text);
  const drawn = card(p.s, { ...p.entry, grade: regrade(p.s, (s) => Object.assign(s.throwInfo.run, { needless: true, near: true })).g });
  assert.match(drawn.why.text, /Ran before the rush came \(-0\.5\)\./);
  assert.match(drawn.tape.text, /Ran before the rush came/);
  const miss = regrade(p.s, (s) => {
    Object.assign(s.throwInfo.run, { needless: true, near: false });
    s.throwInfo.hit = false;
    Object.assign(s.result, { kind: "incomplete", why: "broken up", yards: 0, td: false });
  });
  const notes = [...miss.g.notes, "Hot throw against pressure: that's where the ball goes when they bring one more than you can block."];
  const missed = card(p.s, { ...p.entry, result: miss.seen.r, grade: { ...miss.g, notes } });
  assert.match(missed.tape.text, /Ran in a clean pocket/);
  assert.ok(!strings(missed.b).some((x) => /hot throw/i.test(x)));
});

test("the card words a miss with set feet and a throw after holding", () => {
  const p = of("out").find((x) => x.k && thrown(x.s) && x.s.throwInfo.run.off);
  const show = (kind, why, play, more = {}) => {
    const grade = { ...p.g, why, play, notes: [], checks: { ...p.g.checks, decision: "right", feet: { ...p.k, gait: "set", fault: null, cost: 0, ...more } } };
    return card(p.s, { ...p.entry, result: { ...p.entry.result, kind, why: kind === "complete" ? "" : "dropped", yards: kind === "complete" ? 12 : 0, td: false, catcher: p.s.throwInfo.targetId }, grade });
  };
  assert.equal(show("incomplete", FEET_WORDS.missedSet, 0).why.text, "Sound throw off schedule.");
  assert.equal(show("incomplete", FEET_WORDS.missedDodge, 0, { inside: true }).why.text, "Escaped the rush and got it out.");
  const held = `Held it: X was the answer at 1.50 s. 12 yards in the air, on the move.`;
  const lost = show("incomplete", held, -0.5, { fault: "held", cost: 0.5 });
  assert.ok(!/Then a /.test(lost.why.full), lost.why.full);
  assert.ok(!lost.b.sections.some((x) => x.verdict && /^(Right|Sound) read$/.test(x.verdict.text)));
  assert.match(show("complete", held, 0, { fault: "held", cost: 0.5 }).why.full, /Then a right read/);
});

test("the card words each charge on a sack", () => {
  const p = [...of("drift"), ...of("circle")].find((x) => x.k && x.s.result.kind === "sack" && !x.s.scramble && x.s.result.by);
  const sack = sacked();
  const show = (change) => {
    const { g, seen } = sack(change);
    return card(p.s, { ...p.entry, result: seen.r, grade: g });
  };
  assert.match(show((s, m) => (m.drift = 3)).why.text, /^Drifted 3 yd behind the drop/);
  assert.match(show((s, m) => Object.assign(m, { path: 12, turns: 3 })).why.text, /^Wandered 12 yd around the pocket/);
  assert.match(show((s) => outside(s, CLEAN(0.5))).why.text, /^Left a clean pocket too soon/);
  assert.match(show((s) => outside(s, RUSHED(s, 0.5))).why.text, /^Escaped the rush, then got run down/);
  const inside = show((s, m) => (m.dodge = RUSHED(s, Math.max(0, s.result.t - 0.5))));
  assert.match(inside.why.text, /^Escaped the rush, then got run down/);
  assert.ok(inside.stats.some((x) => x.label === "Escaped"));
  const into = show((s, m) => Object.assign(m, { go: CLEAN(0.5), up: THROW.charge }));
  assert.match(into.why.text, /^Ran into the rush from a clean pocket/);
  assert.ok(!strings(into.b).includes("Beaten"));
  const strip = show((s, m) => (Object.assign(m, { go: CLEAN(0.5), up: THROW.charge }), (s.result.fumble = true)));
  assert.match(strip.why.text, /^Ran into the rush from a clean pocket, and the ball came out/);
  const short = show((s) => (s.free.abandoned = { t: 0.4, short: 3 }));
  assert.match(short.why.text, /^Cut the drop 3 yd short/);
  // Took off early and kept it outside: the hold is told as that.
  const kept = (at) => show((s) => ((s.result.t = holdAt(s) + 0.8), outside(s, CLEAN(at(s))))).why.text;
  assert.match(kept(() => 0.3), /^Took off and kept it too long: /);
  assert.match(kept((s) => holdAt(s) + 0.2), /^Held too long: /);
  assert.ok(short.stats.some((x) => x.label === "Broke off"));
  assert.ok(!strings(short.b).includes("Beaten"));
});
