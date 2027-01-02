// The ball in flight as a real object (qb/js/sim/ball-body.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, noPickFor } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH, GRAVITY } from "../qb/js/sim/field.js";
import { createRng } from "../qb/js/sim/rng.js";
import { launch, ballStep, inFlightContest, ballHeightAt, throwFeel, feelArm, flightTime } from "../qb/js/sim/ball.js";
import { FLIGHT_BODY, laneRisk, launchBody, topOf, windUpBody } from "../qb/js/sim/ball-body.js";

const DT = 1 / 60;
const X = FIELD_WIDTH / 2;
const Y = 23;
const dice = createRng("lane-test"); // the flight draws from a stream of its own

function snap(more = {}) {
  const s = createSnap({ seed: 42, knobs: KNOBS, los: 30, ballX: X, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "verts", kill: "smash", coverage: "cover3", auto: true, ...more });
  command(s, { type: "snap" });
  for (let i = 0; i < 90; i++) step(s);
  return s;
}

// Everyone parked out of the way, the passer at (X, Y).
function stage(more) {
  const s = snap(more);
  [...s.offense, ...s.defense].forEach((p, i) => {
    Object.assign(p, { x: 3 + (i % 20) * 2, y: 90 + (i > 19 ? 3 : 0), vx: 0, vy: 0 });
  });
  Object.assign(s.qb, { x: X, y: Y });
  s.pressure = { ...s.pressure, level: "clean", ttc: 9 };
  const r = s.receivers[0];
  const S = { s, r, lb: s.defense.find((d) => d.pos === "LB"), dl: s.defense.find((d) => d.rush) };
  // The same throw and the same reaction on any snap, so that what is
  // staged here stands where it was meant to.
  pace(S, 1.1);
  if (S.lb.ai) S.lb.ai.ballReact = 0.25;
  return S;
}

// How hard the staged throws go: `p` standard deviations slower than usual.
function pace({ s, r }, p) {
  const f = Object.assign(throwFeel(s, r.id), { pace: p, dz: 0.1 });
  f.arm = feelArm(f, "bullet", 20);
}

function put(p, at, off = 0, back = false) {
  Object.assign(p, { x: X + off, y: Y + at, vx: 0, vy: 0, down: 0, blockedUntil: 0, facing: back ? Math.PI / 2 : -Math.PI / 2, faceTarget: back ? null : { x: X, y: Y } });
}
const park = (p) => Object.assign(p, { x: 45, y: 95, vx: 0, vy: 0 });

function fire(S, dist, seed = 1, z = null, keep = false) {
  const { s, r } = S;
  s.reaches = [];
  s.ballTouch = null;
  s.setup = { ...s.setup, throwSeed: seed };
  s.throwInfo = { t: s.t, commandT: s.t, targetId: r.id };
  Object.assign(r, { x: X, y: Y + dist });
  const opts = { targetId: r.id, pressure: "clean", platform: "set", eyeAngle: Math.PI / 2, noError: true };
  const b = launch(s, { x: X, y: Y + dist }, "bullet", opts, createRng(seed));
  if (z !== null) {
    // A flat throw at a chosen height.
    b.releaseZ = b.z = b.catchZ = b.target.z = z;
    b.vz0 = 0.5 * GRAVITY * b.T;
    b.apex = z + (b.vz0 * b.vz0) / (2 * GRAVITY);
    s.reaches = [];
    // (Unless asked, the passer leaves it where it was put.)
    const skim = FLIGHT_BODY.skim;
    if (!keep) FLIGHT_BODY.skim = 0;
    launchBody(s, b, opts);
    FLIGHT_BODY.skim = skim;
  }
  return b;
}

// Seconds a staged throw of `dist` yards is in the air.
const hang = ({ s, r }, dist) => flightTime("bullet", dist, s.knobs.arm * feelArm(throwFeel(s, r.id), "bullet", dist));
// The height a flat throw leaves at to pass `at` yards out at height `h`.
function flatFor(S, dist, at, h) {
  const T = hang(S, dist);
  const t = (T * at) / dist;
  return h - 0.5 * GRAVITY * t * (T - t);
}
const aim = (S, dist, at, h, seed = 1, keep = false) => fire(S, dist, seed, flatFor(S, dist, at, h), keep);
const man = (b, p) => b.lane.men.find((q) => q.id === p.id);

// Flies it with nobody steering.
function fly(S, p) {
  const { s } = S;
  const t0 = s.t;
  let res = null;
  for (let i = 0; i < 300; i++) {
    s.t += DT;
    res = inFlightContest(s, dice);
    if (res || ballStep(s, DT) === "arrived") break;
    if (p) { p.x += p.vx * DT; p.y += p.vy * DT; }
  }
  s.t = t0;
  return res;
}

function rate(S, p, dist, at, off, { back = false, n = 60, z = null } = {}) {
  const o = { hit: 0, pick: 0, reach: 0 };
  for (let i = 0; i < n; i++) {
    put(p, at, off, back);
    fire(S, dist, i + 1, z);
    const res = fly(S, p);
    if (res) o.hit += 1 / n;
    if (res && res.kind === "int") o.pick += 1 / n;
    if (S.s.reaches.length) o.reach += 1 / n;
  }
  park(p);
  return o;
}

test("a ball through a body always touches it, and drops off where it met", () => {
  const S = stage();
  // Into his back, too soon for his hands.
  put(S.lb, 6, 0.05, true);
  const b = aim(S, 14, 6, 1.3);
  const res = fly(S, S.lb);
  const k = S.s.ballTouch;
  assert.equal(res.kind, "tipped");
  assert.equal(k.kind, "body");
  assert.equal(k.part, "body");
  assert.equal(k.by, S.lb.id);
  assert.ok(k.lane && k.with === null && k.force > 0 && k.force <= 1);
  assert.deepEqual([b.x, b.y, b.z], [k.x, k.y, k.z]);
  assert.ok(k.y < S.lb.y && S.lb.y - k.y < 0.5, "met on his near side");
  assert.ok(Math.abs(k.z - ballHeightAt(b, k.t - b.releaseT)) < 1e-9);
  assert.ok(Math.hypot(k.out.vx, k.out.vy) < 6 && k.out.vz < 1.5);
  // Off the helmet it goes up, however hard it was thrown.
  for (const p of [-1.5, 0, 1.5]) {
    pace(S, p);
    put(S.lb, 7, 0, true);
    const c = aim(S, 14, 7, topOf(S.lb) - 0.1);
    man(c, S.lb).done = true;
    fly(S, S.lb);
    assert.equal(S.s.ballTouch.part, "helmet", `${c.T}`);
    assert.ok(S.s.ballTouch.out.vz > 0);
  }
});

test("a defender who sees a ball coming at him gets his hands to it", () => {
  const S = stage();
  for (const [at, facing] of [[14, -Math.PI / 2], [14, 0], [16.7, -Math.PI / 2], [4, 0]]) {
    put(S.lb, at, 0.1, true);
    S.lb.facing = facing;
    const b = aim(S, 18, at, 1.6, 3);
    man(b, S.lb).u = 0.999; // his own play would miss
    const res = fly(S, S.lb);
    assert.equal(res && res.kind, "tipped", `${at} ${facing}`);
    assert.equal(S.s.ballTouch.kind, "tip");
    assert.ok(S.s.ballTouch.part.startsWith("hand"));
    assert.equal(S.s.reaches.length, 1);
    assert.equal(S.s.reaches[0].hit, true);
    assert.ok(S.s.reaches[0].t - S.s.reaches[0].t0 > 0.1);
    const o = S.s.ballTouch.out;
    assert.ok(Math.hypot(o.vx, o.vy) <= FLIGHT_BODY.tipMost + 1e-9);
  }
});

test("he foresees a ball coming at the helmet he carries ahead of him", () => {
  const S = stage();
  let hits = 0;
  for (const off of [-0.45, 0.45]) for (const facing of [0, Math.PI]) {
    const at = (guards) => {
      put(S.lb, 12, off, true);
      S.lb.facing = facing;
      const b = aim(S, 18, 12, topOf(S.lb) - FLIGHT_BODY.foreDrop - FLIGHT_BODY.helmet, 3);
      const m = man(b, S.lb);
      Object.assign(m, { guards, looks: false, done: true, side: 0 });
      return { b, res: fly(S, S.lb) };
    };
    const struck = !!at(false).res;
    const { b, res } = at(true);
    const what = `${off} ${facing}`;
    assert.equal(!!res, struck, what);
    if (!struck) continue;
    hits++;
    assert.equal(S.s.ballTouch.kind, "tip", what);
    assert.ok(S.s.ballTouch.t - S.s.reaches[0].t0 > 0.2, `${what}: foreseen ${S.s.ballTouch.t - S.s.reaches[0].t0} s early`);
    assert.ok(b.lane.men.find((q) => q.id === S.lb.id).guard);
  }
  assert.equal(hits, 2);
});

test("the passer lifts a ball over a helmet he can clear", () => {
  const S = stage();
  const over = (p, at, dist) => {
    put(p, at, 0.05, true);
    const T = hang(S, dist);
    const z = flatFor(S, dist, at, topOf(p) + 0.02);
    const b = fire(S, dist, 1, z, true);
    assert.ok(S.s.throwInfo.lane && S.s.throwInfo.lane.lift > 0, `${at}`);
    assert.ok(b.T > T && b.catchZ - z <= FLIGHT_BODY.skimLift + 1e-9);
    man(b, p).done = true; // no play of his own with his hands
    assert.equal(fly(S, p), null);
    park(p);
  };
  over(S.lb, 11, 14);
  S.dl.rush.phase = "free";
  over(S.dl, 4, 6);
  // One the passer couldn't clear, a free rusher bats.
  put(S.dl, 4, 0.05);
  aim(S, 6, 4, 1.5);
  assert.equal(fly(S, S.dl).kind, "batted");
  assert.equal(S.s.ballTouch.kind, "bat");
  assert.equal(S.s.reaches[0].hit, true);
});

test("on a called screen the passer clears a rusher by more, or the rusher takes it", () => {
  const S = stage({ concept: "rbScreen" });
  const { s, dl } = S;
  assert.ok(s.screen);
  dl.rush.phase = "free";
  const at = 6;
  const dist = 9;
  const T = hang(S, dist);
  const t = (T * at) / dist;
  const graze = topOf(dl) + FLIGHT_BODY.ball + FLIGHT_BODY.crown;
  const throwAt = (h, keep) => {
    put(dl, at, 0.05);
    const b = aim(S, dist, at, h, 1, keep);
    man(b, dl).done = true; // no bat of his own
    return b;
  };
  const b = throwAt(graze + 0.07, true);
  assert.equal(b.T, T);
  assert.ok(ballHeightAt(b, t) > graze + FLIGHT_BODY.screenClear - 0.01, `${ballHeightAt(b, t)}`);
  assert.ok(b.catchZ <= FLIGHT_BODY.skimTo + 1e-9);
  assert.equal(fly(S, dl), null);
  // Left grazing his helmet, he gets his hands to it in time.
  throwAt(graze + 0.05, false);
  assert.equal(fly(S, dl).kind, "batted");
  assert.ok(s.reaches[0].t - s.reaches[0].t0 >= FLIGHT_BODY.screenGrazeLead - 0.03);
  // A screen inside a run fake is thrown as before.
  s.screen.option = true;
  const c = throwAt(graze + 0.07, true);
  assert.equal(c.lane.screen, undefined);
  assert.ok(Math.abs(ballHeightAt(c, t) - graze - 0.07) < 1e-6);
});

test("a chaser with his back turned near the catch may look round and get a hand up", () => {
  const S = stage();
  put(S.lb, 15.5, 0.1, true);
  const b = aim(S, 18, 15.5, 1.7, 3);
  const m = man(b, S.lb);
  Object.assign(m, { u: 0.999, looks: true, guards: true });
  assert.equal(fly(S, S.lb).kind, "tipped");
  assert.equal(S.s.ballTouch.kind, "tip");
  assert.equal(S.s.reaches[0].look, true);
  assert.equal(S.s.reaches[0].hit, true);
  assert.ok(S.s.reaches[0].t - S.s.reaches[0].t0 > 0.15);
  // A reach he begins for a play of his own says so from the start.
  put(S.lb, 15.5, 0.1, true);
  const c = aim(S, 18, 15.5, 1.7, 3);
  Object.assign(man(c, S.lb), { go: 0, u: 0, looks: true, guards: true });
  const t0 = S.s.t;
  for (let i = 0; i < 100 && !S.s.reaches.length; i++) {
    S.s.t += DT;
    inFlightContest(S.s, dice);
    ballStep(S.s, DT);
  }
  S.s.t = t0;
  assert.equal(S.s.reaches[0].look, true);
  assert.ok(S.s.reaches[0].t - S.s.reaches[0].t0 > FLIGHT_BODY.lookLead + FLIGHT_BODY.again);
});

test("hands go up early, and whether they get there follows reach, facing and time", () => {
  const S = stage();
  put(S.lb, 12, 0.5);
  const b = fire(S, 18);
  let seen = null;
  const t0 = S.s.t;
  for (let i = 0; i < 200; i++) {
    S.s.t += DT;
    const res = inFlightContest(S.s, dice);
    if (!seen && S.s.reaches.length) seen = { ...S.s.reaches[0] };
    if (res || ballStep(S.s, DT) === "arrived") break;
  }
  S.s.t = t0;
  assert.equal(seen.kind, "lane");
  assert.equal(seen.hit, null);
  assert.ok(seen.t - seen.t0 > 0.2 && seen.t - seen.t0 < 0.45, `${seen.t - seen.t0}`);
  assert.ok(seen.t1 > seen.t);
  assert.equal(typeof S.s.reaches[0].hit, "boolean");

  const square = rate(S, S.lb, 18, 14, 0.1, { z: 1.2, n: 150 });
  const wide = rate(S, S.lb, 18, 14, 1.1, { z: 1.2 });
  const far = rate(S, S.lb, 18, 14, 2.5, { z: 1.2 });
  const turned = rate(S, S.lb, 18, 14, 0.7, { z: 1.2, back: true });
  const facing = rate(S, S.lb, 18, 14, 0.7, { z: 1.2 });
  const soon = rate(S, S.lb, 18, 3, 0.7, { z: 1.2 });
  assert.ok(square.hit > 0.95 && square.pick > 0.1, JSON.stringify(square));
  assert.ok(wide.hit < square.hit && wide.pick === 0, JSON.stringify(wide));
  assert.equal(far.hit, 0);
  assert.ok(turned.hit < facing.hit, `${turned.hit} ${facing.hit}`);
  assert.ok(soon.hit < facing.hit, `${soon.hit} ${facing.hit}`);
});

test("a free rusher bats some down, a held one fewer", () => {
  const S = stage();
  S.dl.rush.phase = "free";
  const free = rate(S, S.dl, 14, 3, 0.2, { n: 200 });
  S.dl.rush.phase = "engaged";
  const held = rate(S, S.dl, 14, 3, 0.2, { n: 200 });
  assert.ok(free.hit > 0.02 && free.hit < 0.4, JSON.stringify(free));
  assert.ok(held.reach < free.reach / 2 && held.hit <= free.hit, JSON.stringify(held));
  S.dl.rush.phase = "free";
  for (let i = 1; i < 200; i++) {
    put(S.dl, 3, 0.2);
    fire(S, 14, i);
    const res = fly(S, S.dl);
    if (!res) continue;
    assert.equal(res.kind, "batted");
    assert.equal(S.s.ballTouch.kind, "bat");
    assert.ok(S.s.ballTouch.out.vz < 0);
    assert.equal(S.s.reaches[0].kind, "bat");
    break;
  }
});

test("no rusher in a block bats it straight out of the hand", () => {
  const S = stage();
  const { s, dl } = S;
  const vh = 14 / hang(S, 14);
  const was = FLIGHT_BODY.batHeld;
  FLIGHT_BODY.batHeld = 1;
  const tried = (t) => {
    put(dl, t * vh, 0.2);
    dl.rush.phase = "engaged";
    const b = aim(S, 14, t * vh, 2.3);
    man(b, dl).u = 0;
    fly(S, dl);
    return b;
  };
  try {
    tried(FLIGHT_BODY.batHeldFrom + 0.005);
    assert.equal(s.reaches.length, 0);
    const b = tried(0.25);
    assert.equal(s.ballTouch.kind, "bat");
    assert.ok(s.reaches[0].held && s.ballTouch.t - b.releaseT >= FLIGHT_BODY.batHeldFrom);
  } finally { FLIGHT_BODY.batHeld = was; }
  // Too soon for hands, it comes off him.
  put(dl, 0.11 * vh, 0.05);
  dl.rush.phase = "free";
  aim(S, 14, 0.11 * vh, 1.4);
  assert.equal(fly(S, dl).kind, "batted");
  assert.equal(s.ballTouch.kind, "body");
  assert.equal(s.reaches.length, 0);
});

test("the passer throws over or round a teammate", () => {
  const S = stage();
  const mate = S.s.receivers[1];
  put(mate, 8.2, 0.1);
  Object.assign(mate, { pos: "TE" });
  const b = fire(S, 11);
  const ln = S.s.throwInfo.lane;
  assert.ok(ln && (ln.lift > 0 || ln.round !== 0), JSON.stringify(ln));
  assert.ok(Math.hypot(b.target.x - X, b.target.y - Y - 11) <= FLIGHT_BODY.round + 1e-9);
  assert.equal(fly(S, mate), null);
});

test("laneRisk reads the same lane without touching the snap", () => {
  const S = stage();
  const to = { x: X, y: Y + 14, id: S.r.id, T: 0.7, z: 1.5 };
  assert.equal(laneRisk(S.s, S.s.qb, to, "bullet").risk, 0);
  put(S.lb, 10.5, 0);
  const before = JSON.stringify([S.s.defense.map((d) => [d.x, d.y, d.vx, d.vy]), S.s.feel, S.s.reaches]);
  const a = laneRisk(S.s, S.s.qb, to, "bullet");
  assert.equal(JSON.stringify([S.s.defense.map((d) => [d.x, d.y, d.vx, d.vy]), S.s.feel, S.s.reaches]), before);
  assert.equal(a.by, S.lb.id);
  assert.ok(a.risk > 0.5 && a.pick > 0 && a.pick <= a.risk, JSON.stringify(a));
  assert.ok(Math.abs(a.y - (Y + 10.5)) < 1.5);
  put(S.lb, 10.5, 1.4);
  assert.ok(laneRisk(S.s, S.s.qb, to, "bullet").risk < a.risk);
  put(S.lb, 20, 0);
  assert.equal(laneRisk(S.s, S.s.qb, { ...to, y: Y + 40, T: 2 }, "lob").risk, 0);
});

test("the defender the catch is moving is left to the catch", () => {
  const S = stage();
  put(S.lb, 6, 0, true);
  const b = aim(S, 14, 6, 1.5);
  b.meet = { def: S.lb.id };
  S.s.reaches.push({ id: "other", t0: S.s.t, t: S.s.t + b.T, t1: S.s.t + b.T + 0.3, kind: "contest", x: X, y: Y + 14, z: 1, hand: "left", hit: null });
  assert.equal(fly(S, S.lb), null);
  const other = S.s.defense.find((d) => !d.rush && d !== S.lb);
  put(other, 7, 0, true);
  const c = aim(S, 14, 7, 1.5);
  c.meet = { def: S.lb.id };
  S.s.reaches.push({ id: S.lb.id, t0: S.s.t, t: S.s.t + c.T, t1: S.s.t + c.T + 0.3, kind: "contest", x: X, y: Y + 14, z: 1, hand: "left", hit: null });
  assert.equal(fly(S, other).by, other.id);
  assert.ok(S.s.reaches.every((q) => q.hit !== null));
});

test("the flight is judged up to the catch, and no hand reaches past an arm", () => {
  const S = stage();
  // A body 1.8 yd short of the catch, inside the last 0.12 s.
  put(S.lb, 16.2, 0, true);
  const b = aim(S, 18, 16.2, 1.4);
  assert.ok(fly(S, S.lb));
  assert.ok(b.T - (S.s.ballTouch.t - b.releaseT) < 0.12);
  // Crossing in front of the ball, his helmet is out ahead of his middle.
  put(S.lb, 6, -0.42, true);
  man(aim(S, 14, 6, 1.6), S.lb).done = true;
  assert.equal(fly(S, S.lb), null);
  S.lb.facing = 0;
  man(aim(S, 14, 6, 1.6), S.lb).done = true;
  assert.ok(fly(S, S.lb));
  let far = 0;
  for (let i = 1; i <= 40; i++) {
    put(S.lb, 13, 0.5 + (i % 8) * 0.08);
    fire(S, 18, i, 1.0 + (i % 5) * 0.15);
    if (fly(S, S.lb)) far = Math.max(far, Math.hypot(S.s.ballTouch.x - S.lb.x, S.s.ballTouch.y - S.lb.y));
  }
  assert.ok(far > 0.4 && far < 0.9, `${far}`);
});

test("in a real snap a pick in the lane on the right read on time is a tip", () => {
  const run = (guard) => {
    const s = snap({ noPickOnRightRead: guard });
    const r = s.receivers[0];
    s.analysis = { bestId: r.id, reads: [{ id: r.id, value: 1, comp: 0.9, int: 0, air: 8, grade: "B", idealT: s.t, window: [s.t - 0.3, s.t + 0.5] }] };
    for (const d of s.defense) if (d.rush) d.down = 99;
    assert.ok(command(s, { type: "throw", id: r.id, throwType: "bullet" }));
    for (let i = 0; i < 90 && s.phase === "live"; i++) step(s);
    assert.equal(s.phase, "air");
    const b = s.ball;
    const lb = s.defense.find((d) => d.pos === "LB");
    // A flat ball at chest height, and him square in its way.
    const len = Math.hypot(b.target.x - b.from.x, b.target.y - b.from.y);
    b.target.x = b.aim.x = b.from.x + ((b.target.x - b.from.x) / len) * 16;
    b.target.y = b.aim.y = b.from.y + ((b.target.y - b.from.y) / len) * 16;
    b.T = 0.8;
    Object.assign(r, { x: b.target.x, y: b.target.y, vx: 0, vy: 0 });
    b.releaseZ = b.catchZ = b.target.z = 1.0;
    b.vz0 = 0.5 * GRAVITY * b.T;
    const k = 0.55;
    for (const p of [...s.offense, ...s.defense]) if (p !== s.qb && p !== r && p !== lb) p.down = 99;
    Object.assign(lb, { x: b.from.x + (b.target.x - b.from.x) * k, y: b.from.y + (b.target.y - b.from.y) * k, vx: 0, vy: 0, facing: Math.atan2(b.from.y - b.target.y, b.from.x - b.target.x), faceTarget: { x: b.from.x, y: b.from.y } });
    launchBody(s, b, { targetId: r.id });
    const m = b.lane.men.find((q) => q.id === lb.id);
    m.u = 0; m.keep = 0;
    const kept = noPickFor(s);
    const at = { x: lb.x, y: lb.y };
    for (let i = 0; i < 200 && s.phase === "air"; i++) {
      Object.assign(lb, at, { vx: 0, vy: 0 });
      step(s);
    }
    return { s, kept, lb };
  };
  const open = run(false);
  assert.equal(open.s.ballTouch && open.s.ballTouch.kind, "pick");
  assert.equal(open.s.carrier, open.lb.id);
  assert.equal(open.s.ballTouch.out, null);
  const safe = run(true);
  assert.ok(safe.kept);
  assert.equal(safe.s.result.why, "tipped");
  assert.ok(safe.s.result.savedPick);
  assert.equal(safe.s.ballTouch.kind, "tip");
  assert.ok(safe.s.ballTouch.out);
});

test("a man running in from wide is still met, and an idle wind-up reads no dice", () => {
  const S = stage();
  // 5 yd off the line at the release, crossing it as the ball comes.
  put(S.lb, 10, -5, true);
  const b = aim(S, 14, 10, 1.4);
  S.lb.vx = 5 / ((10 / 14) * b.T);
  S.lb.facing = 0;
  assert.ok(fly(S, S.lb));
  assert.equal(S.s.ballTouch.by, S.lb.id);

  const s = S.s;
  let reads = 0;
  s.setup = { ...s.setup };
  Object.defineProperty(s.setup, "throwSeed", { get: () => (reads++, 3), enumerable: true, configurable: true });
  s.ball = { state: "held" };
  s.reaches = [];
  Object.assign(S.r, { x: X, y: Y + 16, vx: 0, vy: 0 });
  put(S.dl, 4, 0.1);
  S.dl.rush.phase = "engaged";
  s.throwQueue = { id: S.r.id, t0: s.t, releaseT: s.t + 0.15, throwType: "bullet" };
  windUpBody(s);
  assert.equal(reads, 0);
  S.dl.rush.phase = "free";
  s.throwQueue = { id: S.r.id, t0: s.t, releaseT: s.t + 0.15, throwType: "bullet" };
  windUpBody(s);
  assert.ok(reads > 0);
});
