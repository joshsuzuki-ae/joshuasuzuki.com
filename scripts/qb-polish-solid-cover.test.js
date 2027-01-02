// Coverage with solid bodies: shared spots split, defenders give way to
// receivers, contact inside five yards happens at body distance, and
// defenders break on a long ball as chasers do
// (qb/js/sim/cover-space.js, solid-cover.js, cover-move.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH, END_LINE_OPP, HASH_RIGHT } from "../qb/js/sim/field.js";
import { SPACE, JOB, spotFor, spareZone, hipSide, keepsOff, spaceAll, unstep, CHASE, chaseAim, outletEnd } from "../qb/js/sim/cover-space.js";
import { COVER_RULES, RIGHT_OF_WAY, coverRule, coverStep } from "../qb/js/sim/solid-cover.js";
import { ballSteer } from "../qb/js/sim/cover-move.js";
import { createPair, settlePair } from "../qb/js/sim/solid-rules.js";
import { gapOf } from "../qb/js/sim/solid-read.js";

function snap(concept, coverage, seed, more = {}) {
  const s = createSnap({ seed, knobs: KNOBS, los: 30, ballX: FIELD_WIDTH / 2, dir: seed % 2 ? 1 : -1, down: 1, togo: 10, formation: "gunDoubles", concept, kill: concept, coverage, auto: true, ...more });
  command(s, { type: "snap" });
  s.rushers = [];
  return s;
}
function until(s, t, each) {
  for (let i = 0; i < 600 && s.phase === "live" && s.t < t; i++) {
    step(s);
    if (each) each(s);
  }
  return s;
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const men = (s) => s.defense.filter((d) => !d.rush && d.legs && d.legs.room);
const jams = (s, d, r) => s.bumps.filter((b) => b.kind === "jam" && ((b.a === d.id && b.b === r.id) || (b.b === d.id && b.a === r.id)));

// Asks for spots over a second, as coverage would.
function settle(s, ask) {
  const t0 = s.t;
  let out;
  for (let i = 1; i <= 60; i++) {
    s.t = t0 + i / 60;
    out = ask();
    spaceAll(s, 1 / 60);
  }
  s.t = t0;
  return out;
}
const at = (s, d, job, r, x, y) => ({ ...spotFor(s, d, job, r, x, y) });

test("two defenders sent to one spot take different ones", () => {
  const s = until(snap("smash", "cover3", 3), 1.5);
  const [a, b] = men(s);
  const x = (a.x + b.x) / 2;
  const y = s.los + 10;
  a.x = x - 1;
  b.x = x + 2;
  a.y = b.y = y;
  for (const d of men(s)) d.legs.room.t = -9;
  const [p, q] = settle(s, () => [at(s, a, JOB.zone, null, x, y), at(s, b, JOB.zone, null, x, y)]);
  assert.ok(dist(p, q) > SPACE.spots.apart - 0.1, `spots ${dist(p, q)} apart`);
  assert.ok(dist(p, { x, y }) < 0.05, "the nearer man keeps the spot");
  // The man with the lesser job gives way.
  for (const d of men(s)) Object.assign(d.legs.room, { t: -9, gave: null });
  const [m, n] = settle(s, () => [at(s, b, JOB.man, null, x, y), at(s, a, JOB.idle, null, x, y)]);
  assert.ok(dist(m, { x, y }) < 0.05 && dist(m, n) > SPACE.spots.apart - 0.1);
});

test("two deep men bracket one receiver from opposite sides", () => {
  const s = until(snap("verts", "cover4", 5), 2);
  const [a, b] = men(s).filter((d) => d.pos === "S");
  const r = s.receivers[0];
  r.x = FIELD_WIDTH / 2;
  r.y = s.los + 15;
  r.vx = 0;
  r.vy = 7;
  a.x = r.x - 3;
  b.x = r.x + 3;
  a.y = b.y = r.y + 3;
  for (const d of men(s)) Object.assign(d.legs.room, { t: -9, gave: null });
  const [p, q] = settle(s, () => [at(s, a, JOB.deep, r, r.x + 0.5, r.y + 2.4), at(s, b, JOB.deep, r, r.x + 0.5, r.y + 2.4)]);
  assert.ok(p.x < r.x - 0.8 && q.x > r.x + 0.4, `bracket at ${p.x - r.x} and ${q.x - r.x}`);
});

test("freed man defenders drop to landmarks of their own", () => {
  const s = until(snap("verts", "cover1", 2), 0.5);
  const [a, b, c] = men(s);
  const Z = [a, b, c].map((d) => spareZone(s, d));
  assert.equal(spareZone(s, b), Z[1], "he keeps his landmark");
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) assert.ok(Math.hypot(Z[i].lx - Z[j].lx, Z[i].ld - Z[j].ld) > 3);
});

test("a defender stays on the hip he is on when there is no room to cross", () => {
  const s = until(snap("verts", "cover1", 2), 1);
  const d = men(s)[0];
  const r = s.receivers[0];
  d.x = r.x - 1;
  d.y = r.y + 0.5;
  d.legs.room.hip = 0;
  assert.equal(hipSide(s, d, r, 1), -1);
  d.y = r.y + 6;
  assert.equal(hipSide(s, d, r, 1), 1, "with room he goes back across");
});

test("a defender gives way to a receiver and rides his own man's hip", () => {
  const s = until(snap("verts", "cover1", 2), 2.2);
  const d = men(s).find((m) => m.legs.room.job === JOB.man);
  const own = s.byId[d.legs.room.on];
  const other = s.receivers.find((r) => r !== own && r.status === "route");
  const ask = (a, b) => {
    const out = { ...createPair(), gap: gapOf(a, b) };
    assert.ok(coverRule(s, a, b, "play", out));
    return out;
  };
  const cross = ask(other, d);
  assert.ok(cross.avoid, "a crossing is left to the solver");
  assert.ok(cross.give < 0.25, `the receiver takes ${cross.give}`);
  assert.ok(Math.abs(ask(d, other).give - (1 - cross.give)) < 1e-9);
  const hip = ask(own, d);
  assert.ok(!hip.avoid, "coverage keeps him on the hip itself");
  assert.ok(hip.give < 0.3);
  assert.ok(keepsOff(s, d, own) && !keepsOff(s, d, other));
  assert.ok(!coverRule(s, other, d, "struggle", createPair()));
});

test("a press corner jams at body distance, once", () => {
  let seen = 0;
  // About one snap in four has a press corner; the others cost next to nothing.
  for (let seed = 1; seed <= 60 && seen < 3; seed++) {
    const s = snap("verts", seed % 2 ? "cover1" : "twoMan", seed);
    const P = s.defense.filter((d) => d.ai.assign.press && d.cover.tech === "press");
    if (!P.length) continue;
    until(s, 2);
    for (const d of P) {
      const r = s.byId[d.ai.assign.targetId];
      const J = jams(s, d, r);
      assert.equal(J.length, 1, `${J.length} jams by ${d.id}`);
      assert.ok(J[0].t1 > J[0].t0 && J[0].t1 - J[0].t0 <= COVER_RULES.pressFor + 0.05);
      assert.ok(J[0].y - s.los < 5);
      seen++;
    }
  }
  assert.ok(seen >= 2, `${seen} press corners`);
});

test("a cut crosser is met at body distance and carried", () => {
  let hits = 0;
  for (let seed = 1; seed <= 8 && hits < 3; seed++) {
    const s = snap("drive", ["cover3", "cover2", "cover4"][seed % 3], seed, { down: 3, togo: 3 });
    let hit = null;
    until(s, 3.6, () => {
      if (hit) return;
      const r = s.receivers.find((q) => q.contact);
      if (r) hit = { r, d: s.byId[r.contact.by], gap: dist(r, s.byId[r.contact.by]), t: s.t };
    });
    if (!hit) continue;
    hits++;
    assert.ok(hit.gap < gapOf(hit.d, hit.r) + SPACE.jam.hands + 0.1, `met at ${hit.gap}`);
    const carried = dist(hit.d, hit.r);
    const J = jams(s, hit.d, hit.r);
    assert.equal(J.length, 1);
    // A late cut is still being held: play on until he lets go.
    if (J[0].t1 == null) until(s, hit.t + 1);
    assert.ok(J[0].t1 - J[0].t0 > 0.3, "the jam lasts while he holds on");
    assert.ok(carried < 3.5, `carried ${carried} off`);
  }
  assert.ok(hits >= 3, `${hits} cuts`);
});

test("two defenders going the same way spread apart", () => {
  const s = until(snap("verts", "cover3", 2), 1.5);
  const [a, b, ...rest] = men(s);
  for (const d of rest) d.legs.room.t = -9;
  for (const [d, x] of [[a, 20], [b, 21]]) {
    Object.assign(d, { x, y: s.los + 40, vx: 0, vy: 5 });
    d.solid.of = null;
    Object.assign(d.legs.room, { t: s.t, job: JOB.zone, on: null, sx: 0, sy: 0, wx: 0, wy: 0, held: false });
  }
  s.spacing.next = s.spacing.scan = 0;
  s.spacing.busy.length = 0;
  spaceAll(s, 1 / 60);
  assert.ok(a.vx < 0 && b.vx > 0, `they move apart (${a.vx}, ${b.vx})`);
  assert.ok(a.legs.room.held && b.legs.room.held);
});

test("no step aside carries a defender over the end line", () => {
  const s = until(snap("verts", "cover3", 2, { los: 95, togo: 5 }), 1.5);
  const [a, b, ...rest] = men(s);
  for (const d of rest) d.legs.room.t = -9;
  // b is over a, with his back to the end line.
  for (const [d, y] of [[a, END_LINE_OPP - 2], [b, END_LINE_OPP - 1.1]]) {
    Object.assign(d, { x: 20, y, vx: 0, vy: 0 });
    d.solid.of = null;
    Object.assign(d.legs.room, { t: s.t, job: JOB.zone, on: null, sx: 0, sy: 0, wx: 0, wy: 0, held: false });
  }
  s.spacing.next = s.spacing.scan = 0;
  s.spacing.busy.length = 0;
  for (let i = 0; i < 90; i++) {
    for (const d of [a, b]) {
      unstep(d);
      d.legs.room.t = s.t;
    }
    spaceAll(s, 1 / 60);
    for (const d of [a, b]) d.y += d.vy / 60;
    s.t += 1 / 60;
  }
  assert.ok(b.y <= END_LINE_OPP - SPACE.room.end + 0.01, `stepped back to ${b.y}`);
  assert.ok(a.y < END_LINE_OPP - 2.3, `the man under him gives way (${a.y})`);
});

test("defenders crowd each other less, and none of it runs without solid bodies", () => {
  const crowd = () => {
    let n = 0;
    for (const [concept, coverage, seed] of [["mesh", "cover3Match", 2], ["mesh", "cover3Match", 3], ["verts", "tampa2", 1], ["verts", "tampa2", 3], ["dagger", "palms", 4], ["dagger", "cover4", 6]]) {
      until(snap(concept, coverage, seed), 3.5, (s) => {
        if (s.t < 1) return;
        const D = s.defense.filter((d) => !d.rush && d.legs);
        for (let i = 0; i < D.length; i++) for (let j = i + 1; j < D.length; j++) if (dist(D[i], D[j]) < 1.5) n++;
      });
    }
    return n;
  };
  const on = crowd();
  SPACE.on = COVER_RULES.on = false;
  let off;
  try {
    off = crowd();
    const s = until(snap("verts", "cover1", 2), 1);
    assert.equal(men(s).length, 0);
  } finally {
    SPACE.on = COVER_RULES.on = true;
  }
  assert.ok(on <= off, `${on} crowded steps against ${off}`);
  const s = until(snap("verts", "cover1", 2), 0.5);
  const d = men(s)[0];
  delete s.solid;
  assert.deepEqual({ ...spotFor(s, d, JOB.zone, null, d.x, d.y) }, { x: d.x, y: d.y });
  assert.equal(spareZone(s, d), s.zones.hookMid);
});

// A long crosser in the air.
function flight(seed = 2) {
  const s = snap("yankee", "cover3", seed, { formation: "iPro" });
  until(s, s.lastBeat);
  const r = s.receivers.find((q) => q.routeKey === "deepCross");
  assert.ok(command(s, { type: "throw", id: r.id, throwType: "bullet" }));
  for (let i = 0; i < 120 && s.phase === "live"; i++) step(s);
  assert.equal(s.phase, "air");
  return { s, r };
}
// The same with the receiver and two defenders staged.
function stage({ s, r }) {
  const b = s.ball;
  Object.assign(b.target, { x: 20, y: s.los + 20 });
  b.T = s.t - b.releaseT + 0.8;
  b.meet = undefined;
  Object.assign(r, { x: 14, y: b.target.y, vx: 7.5, vy: 0.5 });
  const [d, o] = men(s);
  for (const m of [d, o]) Object.assign(m.legs.room, { t: s.t, job: JOB.ball, on: null, held: false });
  return { b, d, o };
}

test("a defender who can't reach a long crosser takes an angle on the catch", () => {
  const f = flight();
  const { s, r } = f;
  const { b, d } = stage(f);
  const aim = () => ({ ...chaseAim(s, d, b.target.x, b.target.y, 0.8, d.attrs.speed * 0.92) });
  const straight = () => dist(aim(), b.target) < 1e-9;
  // Coming from underneath, well short.
  Object.assign(d, { x: 24, y: b.target.y - 12, vx: 0, vy: 4 });
  const q = aim();
  assert.ok(q.x > b.target.x + 2.5, `aims ${q.x - b.target.x} yd along the cross`);
  assert.ok(q.y > b.target.y + 0.5, "and a little upfield");
  CHASE.on = false;
  try {
    assert.ok(straight());
  } finally {
    CHASE.on = true;
  }
  // Near enough to contest it, he goes for the ball.
  Object.assign(d, { x: 21, y: b.target.y - 5 });
  assert.ok(straight());
  // Nor on a short ball or one to a receiver standing still.
  Object.assign(d, { x: 24, y: b.target.y - 12 });
  r.vx = 2;
  assert.ok(straight());
  r.vx = 7.5;
  b.target.y = s.los + 8;
  d.y = b.target.y - 12;
  assert.ok(straight());
});

test("defenders breaking on the ball get round others as chasers do", () => {
  const f = flight();
  const { s, r } = f;
  const { b, d, o } = stage(f);
  const ask = (x, y) => {
    const out = { ...createPair(), gap: gapOf(x, y) };
    return coverRule(s, x, y, "play", out) ? out : null;
  };
  Object.assign(d, { x: 20, y: b.target.y + 8 });
  Object.assign(o, { x: 21, y: b.target.y + 10 });
  const far = ask(d, o);
  assert.ok(far.avoid && far.keep === 1 && far.look === CHASE.look);
  assert.ok(far.give < 0.5 && Math.abs(ask(o, d).give - (1 - far.give)) < 1e-9, "the nearer man has the right of way");
  // In the last moments near the ball they don't swerve round each other.
  b.T = s.t - b.releaseT + 0.3;
  Object.assign(d, { x: 20, y: b.target.y + 2 });
  Object.assign(o, { x: 21, y: b.target.y + 3 });
  assert.ok(!ask(d, o).avoid);
  const other = s.receivers.find((q) => q !== r && (q.status === "route" || q.status === "settled"));
  const cross = ask(other, d);
  assert.ok(cross.give < 0.25 && cross.keep === 1, "the receiver keeps his line");
  // A man the catch is moving is left to it.
  b.meet = { pace: { [d.id]: [0, 0, 0, 0] } };
  assert.equal(ask(d, o), null);
  b.meet = undefined;
  // Past a swerve he steers himself on.
  Object.assign(d.solid, { on: true, still: false, rest: 0.1, lead: true, w: { busy: 0 } });
  coverStep(s, 1 / 60, "play");
  assert.ok(!d.solid.lead && d.solid.rest > 1);
});

test("the angle shows in how he runs", () => {
  const f = flight();
  const { s } = f;
  const { b, d } = stage(f);
  const run = (on) => {
    CHASE.on = on;
    Object.assign(d, { x: 24, y: b.target.y - 12, vx: 0, vy: 5 });
    try {
      for (let i = 0; i < 20; i++) {
        ballSteer(s, d, b.target.x, b.target.y, 1 / 60);
        d.x += d.vx / 60;
        d.y += d.vy / 60;
      }
    } finally {
      CHASE.on = true;
    }
    return d.vx;
  };
  const off = run(false);
  const on = run(true);
  assert.ok(off < 0 && on > off + 1, `runs across at ${on} against ${off}`);
  assert.equal(d.legs.room.x, b.target.x, "the spot he is after is still the catch");
});

test("in a scramble a man defender still rides his own man's hip", () => {
  const roll = (on) => {
    COVER_RULES.plaster = on;
    try {
      const s = createSnap({ seed: 42, knobs: KNOBS, los: 50, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "verts", kill: "smash", coverage: "cover1", auto: true, scramble: true, freeScramble: true });
      command(s, { type: "snap" });
      for (const r of s.rushers) r.down = 99;
      until(s, s.drop.setTime + 0.2);
      command(s, { type: "move", x: 1, y: 0, manual: true, pace: 1 });
      for (let i = 0; i < 180 && s.phase === "live" && s.qb.x - s.ballX <= 10; i++) step(s);
      command(s, { type: "move", x: 0, y: 0, manual: true });
      until(s, s.t + 1.5);
      return s;
    } finally {
      COVER_RULES.plaster = true;
    }
  };
  const own = (s, d) => (d.ai.assign.t === "man" ? s.byId[d.ai.assign.targetId] : null);
  const swerves = (s) => s.swerves.filter((w) => {
    const d = s.byId[w.id];
    const r = d.side === "D" && d.ai.assign ? own(s, d) : null;
    return r && r.id === w.of && w.t0 >= s.scramble.t0;
  }).length;
  const s = roll(true);
  assert.ok(s.scramble && s.phase === "live");
  const d = s.defense.find((q) => !q.rush && own(s, q) && s.free.def.men[q.id].chase === null && own(s, q).status === "route");
  const r = own(s, d);
  const ask = (a, b) => settlePair(s, a, b, "play", { ...createPair(), gap: gapOf(a, b) });
  assert.ok(!ask(d, r).avoid && ask(d, r).give > 0.7);
  assert.ok(Math.abs(ask(r, d).give - (1 - ask(d, r).give)) < 1e-9);
  const other = s.receivers.find((q) => q !== r && q.status === "route");
  assert.ok(ask(d, other).avoid, "he still goes round anyone else");
  s.free.def.men[d.id].chase = s.t;
  assert.ok(!coverRule(s, d, r, "play", createPair()), "not once he has left his man to chase");
  s.free.def.men[d.id].chase = null;
  assert.equal(swerves(s), 0);
  assert.ok(swerves(roll(false)) > 0, "without it he swerves off his own man");
});

test("a man defender pulls up over an outlet that has run out of room", () => {
  const arrive = (on) => {
    SPACE.outlet.on = on;
    try {
      const s = createSnap({ seed: 11, knobs: { ...KNOBS, rushTime: 50 }, los: 35, ballX: HASH_RIGHT, dir: 1, down: 1, togo: 10, formation: "gunTrips", concept: "slantFlat", kill: "verts", coverage: "cover1" });
      command(s, { type: "snap" });
      const r = s.receivers.find((q) => q.route && q.route.key === "flat");
      const d = s.defense.find((q) => q.ai && q.ai.assign && q.ai.assign.t === "man" && q.ai.assign.targetId === r.id);
      until(s, 2);
      assert.equal(outletEnd(r), null);
      let seen = false;
      let past = -9;
      until(s, 6, () => {
        if (outletEnd(r)) seen = true;
        if (r.status === "settled") past = Math.max(past, d.x - r.x);
      });
      return { seen, past };
    } finally {
      SPACE.outlet.on = true;
    }
  };
  const now = arrive(true);
  const was = arrive(false);
  assert.ok(now.seen && !was.seen);
  assert.ok(now.past < 0.5 && now.past < was.past - 0.5, `carried ${now.past} yd outside him against ${was.past}`);
});

const pairOf = (s, a, b) => settlePair(s, a, b, "play", { ...createPair(), gap: gapOf(a, b) });

test("a teammate with no man of his own makes the room for a man defender", () => {
  const s = until(snap("verts", "cover1", 2), 2.2);
  const [d, e] = men(s).filter((m) => m.legs.room.job === JOB.man);
  const o = men(s).find((m) => m.legs.room.job < JOB.man);
  assert.equal(pairOf(s, d, o).give, 0);
  assert.equal(pairOf(s, o, d).give, 1);
  assert.ok(pairOf(s, d, o).avoid, "the two still steer clear");
  assert.equal(pairOf(s, d, e).give, 0.5, "two man defenders share it");
  RIGHT_OF_WAY.on = false;
  try {
    assert.ok(pairOf(s, d, o).give >= 0.2);
  } finally {
    RIGHT_OF_WAY.on = true;
  }
});

test("in a scramble too a free teammate makes the room for a man defender", () => {
  const s = createSnap({ seed: 42, knobs: KNOBS, los: 50, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "verts", kill: "smash", coverage: "cover1", auto: true, scramble: true, freeScramble: true });
  command(s, { type: "snap" });
  for (const r of s.rushers) r.down = 99;
  until(s, s.drop.setTime + 0.2);
  command(s, { type: "move", x: -1, y: 0, manual: true, pace: 1 });
  for (let i = 0; i < 180 && s.phase === "live" && s.ballX - s.qb.x <= 10; i++) step(s);
  command(s, { type: "move", x: 0, y: 0, manual: true });
  until(s, s.t + 0.5);
  const M = s.free.def.men;
  const free = s.defense.filter((q) => !q.rush && q.ai && q.ai.assign && M[q.id]);
  const d = free.find((q) => q.ai.assign.t === "man" && M[q.id].chase === null && !M[q.id].force && s.byId[q.ai.assign.targetId].status === "route");
  const o = free.find((q) => q.ai.assign.t !== "man");
  assert.equal(pairOf(s, d, o).give, 0);
  assert.equal(pairOf(s, o, d).give, 1);
  M[d.id].chase = s.t;
  assert.ok(!coverRule(s, d, o, "play", createPair()), "not once he has left his man to chase");
});

test("a man defender gets through a slant crossing him near the line", () => {
  const worst = (on) => {
    RIGHT_OF_WAY.on = on;
    try {
      let sum = 0;
      for (const seed of [107, 108, 109, 110, 111, 112]) {
        const s = createSnap({ seed, knobs: { ...KNOBS, rushTime: 50 }, los: 35, ballX: HASH_RIGHT, dir: 1, down: 1, togo: 10, formation: "gunTrips", concept: "slantFlat", kill: "verts", coverage: "cover1" });
        command(s, { type: "snap" });
        const r = s.receivers.find((q) => q.route && q.route.key === "flat");
        const d = s.defense.find((q) => q.ai && q.ai.assign && q.ai.assign.t === "man" && q.ai.assign.targetId === r.id);
        until(s, 1.5);
        if (on && seed === 107) {
          const give = pairOf(s, d, s.byId.o_Z).give;
          assert.ok(give > 0.75 && give < 0.8, `the defender takes ${give}`);
        }
        let far = 0;
        until(s, 3, () => (far = Math.max(far, dist(d, r))));
        sum += far;
      }
      return sum / 6;
    } finally {
      RIGHT_OF_WAY.on = true;
    }
  };
  const now = worst(true);
  const was = worst(false);
  assert.ok(now < 4.5 && now < was - 1.5, `fell ${now} yd behind against ${was}`);
});
