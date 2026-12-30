// Throwing on the run under setup.freeScramble, and how it is graded
// (qb/js/sim/free-scramble-throw.js, grading.js freeGrade, the result card).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, DT, leadPoint, armFor, autoThrowType, noPickFor, keyAtSnap, keyFits, answerRead, readSnapshot } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { throwError, throwSpeed, MAX_AIR } from "../qb/js/sim/ball.js";
import { freshSnap } from "../qb/js/sim/oracle.js";
import { snapSetup, recordSnap } from "../qb/js/sim/game.js";
import { gradeSnap, FEET_WORDS } from "../qb/js/sim/grading.js";
import { keyView, readWorth, keepsWorth, keepsWorthFree, LATE } from "../qb/js/sim/read-ladder.js";
import { freeReady, freeFrom, startFree } from "../qb/js/sim/free-scramble.js";
import { THROW, freeThrow, pressThrow, trackFeet, commitment, pressed, offSchedule, ranInto, circled, ridesRoll, dodgeAt } from "../qb/js/sim/free-scramble-throw.js";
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
    assert.equal(armFor(s, r, lead, "bullet"), s.knobs.arm);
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
  const ahead = (p) => Math.hypot(p.x - r.x, p.y - r.y);
  assert.ok(ahead(moving) > ahead(still) + 0.1, `a slower ball is led farther: ${ahead(moving)} against ${ahead(still)}`);
  const c = freeThrow(s, moving, "bullet");
  assert.ok(command(s, { type: "throw", id: r.id, throwType: "bullet" }));
  assert.deepEqual(s.throwInfo.aim, moving);
  assert.equal(s.throwInfo.run.arm, c.arm);
  assert.equal(s.throwInfo.run.way, "across");
  assert.ok(s.ball.error.parts.some((p) => p.label === "throwing across his body"));
  const d = Math.hypot(s.ball.target.x - s.ball.from.x, s.ball.target.y - s.ball.from.y);
  assert.ok(Math.abs(s.ball.T - Math.max(0.18, d / throwSpeed("bullet", d, arm))) < 0.02);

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
  const keep = { result: s.result, throwInfo: s.throwInfo, scramble: s.scramble, hotFree: s.hotFree, throwQueue: s.throwQueue, steered: s.steered, t: s.t, ball: s.ball };
  const feet = s.free.footwork;
  s.result = { ...s.result };
  s.steered = { ...s.steered };
  if (s.throwInfo) s.throwInfo = { ...s.throwInfo, run: s.throwInfo.run && { ...s.throwInfo.run } };
  s.free.footwork = { ...feet, into: { ...feet.into } };
  try {
    change(s);
    return { g: gradeSnap(s), seen: look(s) };
  } finally {
    Object.assign(s, keep);
    s.free.footwork = feet;
  }
}
// What the checks on wording read, taken while the snap stands as graded.
function look(s) {
  const ti = s.throwInfo;
  const run = (ti && ti.run) || null;
  const m = s.free.footwork;
  return { r: s.result, ti, run, m, off: offSchedule(s), left: commitment(s), into: ranInto(s, s.result.by), circled: circled(s), dodge: s.result.kind === "sack" ? dodgeAt(s, s.result.t) : run && run.dodge, none: !!s.keyUnderCalls && !answerRead(s), holdAt: holdAt(s), thrown: thrown(s) };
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
    const { g } = regrade(p.s, (s) => (s.throwInfo.run.needless = true));
    if (p.g.play > 0) {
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
      Object.assign(s.free.footwork, { go: null, dodge: null, up: 0, into: {}, drift: 0, path: 0, turns: 0 });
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

test("the first escape inside the pocket is the one recorded", () => {
  const s = set();
  const m = s.free.footwork;
  const first = { t: s.t - 1, pressure: "muddy", ttc: 0.8, rusherId: null };
  const next = { t: s.t - 0.2, pressure: "hurried", ttc: 0.4, rusherId: null };
  Object.assign(m, { dodge: first, go: next, went: THROW.dodge });
  trackFeet(s, DT);
  assert.equal(dodgeAt(s, s.t).t, first.t);
  assert.equal(dodgeAt(s, first.t + THROW.escapeFor + 0.1), null);
  assert.equal(cost(s, 7, 0, 8, 12).info.dodge.t, first.t);
  // Once that one has run out, a new one counts.
  m.dodge = { ...first, t: next.t - THROW.escapeFor - 0.1 };
  trackFeet(s, DT);
  assert.equal(dodgeAt(s, s.t).t, next.t);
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
  // A free rusher left unanswered is still his.
  const hot = after(-0.4, (s) => (s.hotFree = true));
  assert.deepEqual([hot.play, hot.checks.feet.inside], [-0.5, true]);
  const early = sack((s, m) => {
    s.hotFree = true;
    m.dodge = RUSHED(s, Math.max(0, s.result.t - 0.5));
  }).g;
  assert.deepEqual([early.play, early.checks.feet.inside], [-0.5, false]);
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
  hard: (v, g) => v.thrown && v.run.needless && !v.off && g.play >= 0 && g.checks.feet.cost > 0,
  left: (v) => v.off && clean(v.left) && !v.none && v.left.t <= v.holdAt && v.r.kind !== "sack",
  missed: (v, g) => missed(v) && g.checks.feet.off && g.play === 0,
  dodged: (v, g) => v.thrown && v.r.kind === "complete" && !v.off && pressed(v.run.dodge) && g.play === 0,
  dodgeNote: (v, g, m) => !v.off && pressed(v.dodge) && m[3] === v.dodge.t.toFixed(2) && Math.abs(Number(m[2]) - v.dodge.ttc) < 0.06,
  into: (v) => v.r.kind === "sack" && v.into && clean(v.off ? v.left : v.m.go),
  leftSack: (v) => v.r.kind === "sack" && v.off && clean(v.left),
  drift: (v, g, m) => v.r.kind === "sack" && !v.off && v.m.drift >= THROW.drift && Number(m[1]) === Math.round(v.m.drift),
  circle: (v, g, m) => v.r.kind === "sack" && !v.off && v.circled && Number(m[1]) === Math.round(v.m.path),
  escaped: (v, g) => v.r.kind === "sack" && (v.off ? pressed(v.left) : pressed(v.dodge) && v.m.drift < THROW.drift && !v.circled) && !v.r.oob && g.play === 0,
  noneLeft: (v) => v.none && v.thrown && v.off && clean(v.left),
  across: (v) => missed(v) && v.run.gait === "run" && v.run.way === "across" && v.run.vx * (v.ti.aim.x - v.ti.qb.x) < 0,
  back: (v) => missed(v) && v.run.gait === "run" && v.run.way === "back" && v.run.vy < 0,
  intoNote: (v, g) => v.r.kind === "sack" && v.into && g.checks.feet.fault === "into",
  driftNote: (v, g) => !v.off && v.m.drift >= THROW.drift && (v.r.kind === "sack" || g.checks.lateBy > LATE),
  circleNote: (v, g, m) => !v.off && v.circled && Number(m[1]) === Math.round(v.m.path) && (v.r.kind === "sack" || g.checks.lateBy > LATE),
};

// One of each sentence, made on purpose, so none goes unchecked.
function staged() {
  const out = [];
  const sack = sacked();
  out.push(sack((s, m) => Object.assign(m, { go: CLEAN(0.5), up: THROW.charge })));
  out.push(sack((s, m) => (m.drift = 3)));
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
    if (p.way === "step") out.push(regrade(p.s, (s) => (s.throwInfo.run.needless = true)));
    if (p.way === "hard") out.push(regrade(p.s, (s) => miss(s, "across")), regrade(p.s, (s) => miss(s, "back")));
    if (p.way === "out" && run.off) {
      const at = Math.min(t, p.c.a.idealT);
      out.push(regrade(p.s, (s) => (s.free.footwork.commit = CLEAN(at))));
      out.push(regrade(p.s, (s) => {
        s.free.footwork.commit = RUSHED(s, at);
        miss(s, "flow");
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
  assert.ok(!/Threw on the run in a clean pocket|Incomplete on the move|before the sack|then was run down|got it out: the expected/.test(why.full), why.full);
  return { why, b, tape, stats: b.sections.flatMap((x) => x.stats || []) };
}

test("the result card reads the new wording", () => {
  for (const p of all()) {
    if (!p.k) continue;
    const { why, stats, b } = card(p.s, p.entry);
    if (p.k.fault === "left" && p.g.play < 0) assert.ok(!b.sections.some((x) => x.verdict && /^(Right|Sound) read$/.test(x.verdict.text)));
    if (p.k.off || p.k.inside) assert.ok(stats.some((x) => x.label === (p.k.inside ? "Escaped" : "Took off")));
    if (thrown(p.s) && p.k.gait === "run") assert.ok(stats.some((x) => x.label === "Your feet"));
    if (p.k.off && thrown(p.s) && p.s.result.kind === "incomplete" && p.g.play === 0) {
      assert.equal(why.tag, "Graded on the decision");
      assert.ok(!/caught or not/.test(why.link));
    }
  }
  const p = of("step").find((x) => x.k && x.g.play > 0 && x.s.result.kind === "complete");
  const { g } = regrade(p.s, (s) => (s.throwInfo.run.needless = true));
  const { why, tape } = card(p.s, { ...p.entry, grade: g });
  assert.match(why.text, /Ran in a clean pocket \(-0\.5\)\./);
  assert.match(tape.text, /Ran in a clean pocket/);
  assert.ok(tape.text.length <= TAPE_ROOM + 12, tape.text);
  const miss = regrade(p.s, (s) => {
    s.throwInfo.run.needless = true;
    Object.assign(s.result, { kind: "incomplete", why: "broken up", yards: 0, td: false });
  });
  const notes = [...miss.g.notes, "Hot throw against pressure: that's where the ball goes when they bring one more than you can block."];
  const missed = card(p.s, { ...p.entry, result: miss.seen.r, grade: { ...miss.g, notes } });
  assert.match(missed.tape.text, /Ran in a clean pocket/);
  assert.ok(!strings(missed.b).some((x) => /hot throw/i.test(x)));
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
  assert.match(into.why.text, /^Ran into the defense from a clean pocket/);
  assert.ok(!strings(into.b).includes("Beaten"));
});
