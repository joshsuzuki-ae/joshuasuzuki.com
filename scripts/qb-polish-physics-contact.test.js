// The catch, the run after it and the tackle on the measured body
// (qb/js/sim/contact.js).
import test from "node:test";
import assert from "node:assert/strict";
import { DT, createSnap, command, step, autoThrowType, earliestRelease } from "../qb/js/sim/engine.js";
import { freshSnap } from "../qb/js/sim/oracle.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { integrate } from "../qb/js/sim/players.js";
import { FIELD_WIDTH, GOAL_OPP } from "../qb/js/sim/field.js";
import { CONTACT, meetBall, takeCatch, startCarry, startTackle, struggleStep, missed } from "../qb/js/sim/contact.js";

const CONCEPTS = ["stick", "slantFlat", "mesh", "curlFlat", "drive", "flood", "dagger", "texas"];
const COVERS = ["cover3", "cover1", "cover2", "cover4", "tampa2"];
const setup = (i, extra = {}) => {
  const concept = CONCEPTS[i % CONCEPTS.length];
  return { seed: 400 + i * 13, knobs: KNOBS, los: 35, ballX: FIELD_WIDTH / 2, dir: i % 2 ? -1 : 1, down: 1, togo: 10, formation: "gunDoubles", concept, kill: concept, coverage: COVERS[i % COVERS.length], auto: true, motion: null, ...extra };
};
const speed = (p) => Math.hypot(p.vx, p.vy);
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

// Play up to the catch. Null when the ball isn't caught.
function toCatch(i, extra) {
  const s = freshSnap(setup(i, extra));
  const r = s.byId[s.reads[i % Math.min(3, s.reads.length)].id];
  let thrown = false;
  for (let n = 0; n < 900 && s.phase !== "dead" && s.phase !== "yac"; n++) {
    if (!thrown && s.phase === "live" && s.t >= Math.max(earliestRelease(s), s.drop.setTime)) thrown = command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, r) });
    step(s);
  }
  return s.phase === "yac" && s.catchKind === "complete" ? s : null;
}

function finish(s, each) {
  for (let n = 0; n < 1200 && s.phase !== "dead"; n++) {
    step(s);
    if (each) each(s);
  }
  assert.equal(s.phase, "dead");
  return s;
}

// A caught ball with the carrier put at (x, y) and the defense cleared away.
function staged(i, x, y, vx, vy, extra) {
  for (let j = i; j < i + 40; j++) {
    const s = toCatch(j, extra);
    if (!s) continue;
    const c = s.byId[s.carrier];
    Object.assign(c, { x, y, vx, vy });
    c.carry = null;
    startCarry(s, c);
    s.defense.forEach((d, n) => Object.assign(d, { x: 10 + n * 3, y: y - 30, vx: 0, vy: 0, blockedUntil: 0, down: 0 }));
    return { s, c };
  }
  throw new Error("no catch");
}

const PLAYS = [];
for (let i = 0; i < 40; i++) {
  const s = toCatch(i);
  if (!s) continue;
  const c = s.byId[s.carrier];
  const v0 = speed(c);
  const t0 = s.t;
  let v5 = null;
  let jolt = 0;
  let prev = [c.vx, c.vy];
  let late = 0;
  let seen = s.moves.length;
  finish(s, () => {
    for (; seen < s.moves.length; seen++) late = Math.max(late, s.t - s.moves[seen].t0);
    if (v5 === null && s.t >= t0 + 0.5 - 1e-6 && !s.tackle) v5 = speed(c);
    if (s.tackle && s.phase !== "dead") jolt = Math.max(jolt, Math.hypot(c.vx - prev[0], c.vy - prev[1]));
    prev = [c.vx, c.vy];
  });
  PLAYS.push({ s, c, v0, v5, jolt, late });
}

test("a catch keeps its speed and is named", () => {
  assert.ok(PLAYS.length > 15);
  for (const { s } of PLAYS) {
    assert.equal(s.physics, 2);
    assert.ok(["stride", "gather", "adjust", "contested"].includes(s.catchInfo.style));
    assert.ok(Number.isFinite(s.catchInfo.z));
  }
  const kept = PLAYS.filter((p) => p.v0 > 3.5 && p.v5 !== null).map((p) => p.v5 / p.v0);
  assert.ok(kept.length > 4);
  assert.ok(median(kept) > 0.8 && median(kept) < 1.1, `kept ${median(kept)}`);
});

test("a tackle plays out smoothly and ends on its spot", () => {
  const tackled = PLAYS.filter((p) => p.s.tackle);
  assert.ok(tackled.length > 10);
  for (const { s, c, jolt } of tackled) {
    const T = s.tackle;
    assert.ok(T.kind in CONTACT.kinds);
    assert.ok(["front", "side", "behind"].includes(T.from));
    assert.ok(["forward", "side", "back"].includes(T.fall));
    assert.equal(T.stage, "down");
    assert.ok(T.t0 < T.fallT && T.fallT < T.t1);
    assert.ok(Math.hypot(c.x - T.spot.x, c.y - T.spot.y) < 0.05);
    assert.ok(Math.abs(s.result.yards - (T.spot.y - s.los)) < 0.1);
    assert.ok(jolt < 1.5, `velocity jumped ${jolt} in one step`);
    for (const h of T.helpers) assert.ok(h.t >= T.t0 && h.t <= T.t1 && h.id !== T.by);
  }
  const dur = median(tackled.map((p) => p.s.tackle.t1 - p.s.tackle.t0));
  assert.ok(dur > 0.55 && dur < 1.4, `struggle ${dur}`);
});

test("moves are recorded as they start, and stiff arms come off the free arm", () => {
  const was = CONTACT.escape;
  CONTACT.escape = 3;
  try {
    let misses = 0;
    for (let i = 0; i < 6; i++) {
      const { s, c } = staged(i, 26, 50, 0, 6);
      const d = s.defense[8];
      Object.assign(d, { x: 26 + (i % 2 ? 1.5 : -1.5), y: 56, vx: 0, vy: -3 });
      let seen = s.moves.length;
      for (let n = 0; n < 150 && s.phase !== "dead"; n++) {
        step(s);
        for (; seen < s.moves.length; seen++) assert.ok(s.t - s.moves[seen].t0 < 1e-6);
      }
      for (const m of s.misses) {
        misses++;
        assert.equal(m.carrier, c.id);
        assert.ok(m.t1 - m.t0 > 0.8);
        assert.ok(s.moves.some((v) => v.kind === m.kind && v.t0 <= m.t0));
      }
      for (const v of s.moves) if (v.kind === "stiff") assert.equal(v.side, -1);
    }
    assert.ok(misses >= 4, `${misses} misses`);
  } finally {
    CONTACT.escape = was;
  }
  for (const p of PLAYS) assert.ok(p.late < 1e-6);
  const { s, c } = staged(0, 26, 50, 0, 6);
  for (let i = 0; i < 40; i++) {
    const d = s.defense[i % 11];
    Object.assign(d, { x: c.x + (i % 2 ? 1 : -1), y: c.y });
    missed(s, c, d);
  }
  const st = s.moves.filter((m) => m.kind === "stiff");
  assert.ok(st.length > 4 && st.every((m) => m.side === -1));
});

test("a struggle never crosses a goal line", () => {
  const { s, c } = staged(0, 26, 50, 0, 6);
  const d = s.defense[5];
  const play = (who, by, x, y, vy, oy, seed) => {
    s.setup.throwSeed = seed;
    Object.assign(who, { x, y, vx: 0, vy });
    Object.assign(by, { x: x + 0.2, y: y + oy, vx: 0, vy: -oy * 2 });
    const T = startTackle(s, who, by, { kind: "complete" });
    let lo = y;
    let hi = y;
    for (let n = 0; n < 200; n++) {
      s.t += DT;
      const end = struggleStep(s, DT);
      who.x += who.vx * DT;
      who.y += who.vy * DT;
      lo = Math.min(lo, who.y);
      hi = Math.max(hi, who.y);
      if (end) break;
    }
    assert.equal(s.struggle, null);
    assert.ok(Math.abs(who.y - T.spot.y) < 1e-6);
    return { lo, hi };
  };
  for (let i = 0; i < 12; i++) {
    const oy = i % 2 ? 1 : -1;
    assert.ok(play(c, d, 26, GOAL_OPP - 0.6, 7, oy, i).hi < GOAL_OPP);
    assert.ok(play(c, d, 26, 0.4, 3, 1, i).lo > 0);
    assert.ok(play(d, c, 26, 0.6, -7, -oy, i).lo > 0);
    assert.ok(play(d, c, 26, GOAL_OPP - 0.4, -3, -1, i).hi < GOAL_OPP);
  }
});

test("a run in the open scores, and one at the sideline stays in bounds", () => {
  const a = staged(0, 26, 85, 0, 7);
  finish(a.s);
  assert.ok(a.s.result.td);
  const b = staged(1, 4, 50, -5, 3);
  finish(b.s);
  assert.ok(b.s.result.td && !b.s.result.oob, JSON.stringify(b.s.result));
  const o = staged(2, 4, 50, -3, 3);
  o.s.stopClock = true;
  finish(o.s);
  assert.ok(o.s.result.oob);
});

test("an interception is returned the other way and tackled", () => {
  const { s, c } = staged(0, 26, 60, 0, 0);
  c.carry = null;
  const d = s.defense[9];
  Object.assign(d, { x: 26, y: 60, vx: 0, vy: -5, carry: null });
  for (const p of s.defense) p.chase = null;
  s.carrier = d.id;
  s.catchKind = "int";
  startCarry(s, d);
  s.offense.forEach((p, n) => Object.assign(p, { x: 24 + (n % 3) * 2, y: 48 - n, vx: 0, vy: 0 }));
  finish(s);
  assert.equal(s.result.kind, "int");
  assert.ok(s.result.returnTo < 60 && s.result.returnTo > 30, JSON.stringify(s.result));
  assert.equal(s.tackle.carrier, d.id);
});

test("a sacked quarterback keeps his facing and the tackler stays off his spot", () => {
  const { s } = staged(0, 26, 50, 0, 6);
  const qb = s.qb;
  const d = s.defense[0];
  Object.assign(qb, { x: 26, y: 28, vx: 0, vy: 0, facing: Math.PI / 2 });
  Object.assign(d, { x: 26, y: 28.9, vx: 0, vy: -6 });
  const T = startTackle(s, qb, d, { kind: "sack", by: d.id }, true);
  assert.equal(T.kind, "sack");
  assert.equal(T.hit.dvy, -6);
  assert.equal(T.hit.facing, Math.PI / 2);
  const mate = s.offense.find((p) => p !== qb);
  mate.down = 0.3;
  let near = 9;
  finish(s, () => {
    assert.ok(Math.abs(qb.facing - Math.PI / 2) < 0.1, `turned to ${qb.facing}`);
    if (s.t - T.t0 > 0.25) near = Math.min(near, Math.hypot(d.x - qb.x, d.y - qb.y));
  });
  assert.ok(near > 0.4, `tackler ${near} from him`);
  assert.equal(mate.down, 0);
});

test("a man who meets the carrier on the same spot still holds on beside him", () => {
  const { s, c } = staged(1, 26, 50, 0, 5);
  const d = s.defense[6];
  Object.assign(d, { x: 26, y: 50, vx: 0, vy: 4 });
  startTackle(s, c, d, { kind: "complete", catcher: c.id, by: d.id });
  finish(s);
  assert.ok(Math.hypot(d.x - c.x, d.y - c.y) > 0.4);
});

test("a tackler arriving at speed stops beside the carrier", () => {
  const { s, c } = staged(1, 26, 50, 0, 6);
  const d = s.defense[6];
  for (let i = 0; i < 8; i++) {
    s.setup.throwSeed = i;
    Object.assign(c, { x: 26, y: 50, vx: 5.7, vy: 5.7 });
    Object.assign(d, { x: 25.86, y: 51.07, vx: 6.9, vy: -5.1 });
    const T = startTackle(s, c, d, { kind: "complete" });
    T.spot = { x: 27.6, y: 51.7 };
    while (s.t - T.t0 < 0.3) {
      s.t += DT;
      struggleStep(s, DT);
      for (const p of [c, d]) Object.assign(p, { x: p.x + p.vx * DT, y: p.y + p.vy * DT });
    }
    const g = Math.hypot(d.x - c.x, d.y - c.y);
    assert.ok(g > 0.4, `${T.kind}: ${g} apart`);
  }
});

// Follow a struggle and return how far round the carrier the tackler swung
// (1 where he met him, below 0 on the far side) and how near he came.
function watchSide(s, c, d, advance) {
  const g0 = Math.hypot(d.x - c.x, d.y - c.y);
  const ux = (d.x - c.x) / g0;
  const uy = (d.y - c.y) / g0;
  let side = 1;
  let near = g0;
  for (let n = 0; n < 300 && s.struggle; n++) {
    advance();
    const g = Math.hypot(d.x - c.x, d.y - c.y);
    side = Math.min(side, ((d.x - c.x) * ux + (d.y - c.y) * uy) / g);
    near = Math.min(near, g);
  }
  assert.equal(s.struggle, null);
  return { side, near, end: Math.hypot(d.x - c.x, d.y - c.y) };
}

test("a tackler stays on the side he came from at any closing speed", () => {
  const { s } = staged(1, 26, 50, 0, 6);
  const qb = s.qb;
  const d = s.defense[6];
  const advance = () => {
    s.t += DT;
    struggleStep(s, DT);
    for (const p of [qb, d]) Object.assign(p, { x: p.x + p.vx * DT, y: p.y + p.vy * DT });
  };
  let i = 0;
  for (const close of [6, 10, 14, 17, 20, 30]) for (const gap of [0.5, 0.7, 1.1]) for (const a of [0, 0.5, -0.9, 1.6, 3]) for (const skew of [0, 0.5]) {
    s.setup.throwSeed = i++;
    const ux = Math.sin(a);
    const uy = Math.cos(a);
    const v = Math.min(9, close / 2);
    Object.assign(qb, { x: 26, y: 50, vx: 0, vy: v, facing: Math.PI / 2 });
    Object.assign(d, { x: 26 + ux * gap, y: 50 + uy * gap, vx: -Math.sin(a + skew) * close, vy: v - Math.cos(a + skew) * close });
    const T = startTackle(s, qb, d, { kind: "scramble", catcher: qb.id, by: d.id });
    const r = watchSide(s, qb, d, advance);
    const what = `${T.kind} at ${close} yd/s from ${gap} yd, ${a} rad: ${JSON.stringify(r)}`;
    assert.ok(r.side > 0.1, what);
    assert.ok(r.near > 0.4, what);
    if (close <= 20 && !skew) assert.ok(r.end > 0.5 && r.end < 1.1, what);
  }
  // An ordinary tackle after the catch is left to the softer hold.
  const c = s.byId[s.carrier];
  Object.assign(c, { x: 26, y: 50, vx: 0, vy: 6 });
  Object.assign(d, { x: 26.3, y: 51.1, vx: -0.5, vy: 3 });
  startTackle(s, c, d, { kind: "complete", catcher: c.id, by: d.id });
  const h = s.struggle.holds[0];
  watchSide(s, c, d, () => {
    s.t += DT;
    struggleStep(s, DT);
    for (const p of [c, d]) Object.assign(p, { x: p.x + p.vx * DT, y: p.y + p.vy * DT });
  });
  assert.equal(h.hard, false);
});

test("a scrambling quarterback met head on keeps his tackler in front", () => {
  let front = 0;
  for (let n = 0; n < 12; n++) {
    const [concept, coverage] = [["verts", "cover2"], ["smash", "cover3"], ["stick", "cover1"], ["flood", "cover3"]][n % 4];
    const s = createSnap({ seed: 1 + n, knobs: KNOBS, los: 35, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunTrips", concept, kill: "stick", coverage, auto: false, scramble: true });
    command(s, { type: "snap" });
    let out = false;
    let ran = false;
    for (let k = 0; k < 1500 && s.phase !== "dead" && !s.struggle; k++) {
      if (!out && s.t >= 2.0) out = command(s, { type: "escape", dir: n % 2 ? 1 : -1 });
      if (out && !ran && s.t >= 2.8) ran = command(s, { type: "run" });
      step(s);
    }
    if (!s.struggle) continue;
    const T = s.tackle;
    const r = watchSide(s, s.byId[T.carrier], s.byId[T.by], () => step(s));
    assert.ok(r.side > 0.1 && r.near > 0.35, `seed ${n + 1}, ${T.kind} at ${T.close}: ${JSON.stringify(r)}`);
    if (T.from === "front") front++;
  }
  assert.ok(front >= 3, `${front} tackles from in front`);
});

test("a carrier drifting slowly in the struggle keeps his facing", () => {
  const { s, c } = staged(1, 26, 50, 0, 6);
  const d = s.defense[6];
  const off = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  // Met running across the field and carried on to (mx, my) from there.
  const play = (seed, v, mx, my, dur) => {
    s.setup.throwSeed = seed;
    Object.assign(c, { x: 26, y: 50, vx: -v, vy: 0.1, facing: Math.PI });
    Object.assign(d, { x: 25.3, y: 50.6, vx: 5.8, vy: -0.6 });
    const T = startTackle(s, c, d, { kind: "complete", catcher: c.id, by: d.id });
    const free = !s.struggle.steady;
    Object.assign(T, { spot: { x: 26 + mx, y: 50 + my }, t1: T.t0 + dur, fallT: T.t0 + dur - 0.4 });
    let slow = 0;
    let bent = 0;
    while (s.struggle) {
      const was = c.facing;
      s.t += DT;
      struggleStep(s, DT);
      integrate(c, DT);
      integrate(d, DT);
      if (speed(c) < 1.5) slow += off(c.facing, was);
      if (speed(c) > 0.6) bent = Math.max(bent, off(Math.atan2(c.vy, c.vx), Math.PI));
    }
    return { free, slow, bent, turn: off(c.facing, Math.PI) };
  };
  let tried = 0;
  for (let i = 0; i < 12; i++) {
    const r = play(i, 3.9, -0.36, 0.46, 1.1);
    if (!r.free || r.bent < 1.5) continue;
    tried++;
    assert.ok(r.slow < 0.01 && r.turn < 0.8, JSON.stringify(r));
    // Still moving with some pace, he turns with his path.
    const q = play(i, 6, -1.8, 2.4, 0.9);
    assert.ok(q.turn > 0.4, JSON.stringify(q));
  }
  assert.ok(tried >= 4, `${tried} struggles bent round`);
});

test("a catch coming back to the ball turns upfield", () => {
  const { s, c } = staged(2, 26, 50, 0.5, -4);
  for (let n = 0; n < 75; n++) step(s);
  assert.ok(c.vy > 1.5, `vy ${c.vy}`);
  assert.ok(Math.abs(c.x - 26) < 4);
});

test("contact leaves the carrier's velocity continuous", () => {
  const { s, c } = staged(0, 26, 50, 0, 6);
  const d = s.defense[7];
  for (let i = 0; i < 24; i++) {
    s.setup.throwSeed = i;
    const a = (i / 24) * 2 * Math.PI;
    const v = 3 + (i % 5) * 1.2;
    Object.assign(c, { x: 26, y: 50, vx: 0, vy: v });
    Object.assign(d, { x: 26 + Math.sin(a), y: 50 + Math.cos(a), vx: -3 * Math.sin(a), vy: -3 * Math.cos(a) });
    const T = startTackle(s, c, d, { kind: "complete" }, i % 6 === 5);
    assert.deepEqual(T.hit, { cvx: 0, cvy: v, dvx: d.vx, dvy: d.vy, facing: c.facing });
    s.t += DT;
    struggleStep(s, DT);
    const jump = Math.hypot(c.vx, c.vy - v);
    assert.ok(jump < 0.5, `${T.kind}: velocity jumped ${jump}`);
  }
});

test("a rusher who comes to the pile is off his block", () => {
  const { s, c } = staged(0, 26, 50, 0, 5);
  const r = s.defense.find((d) => d.rush);
  r.rush.phase = "engaged";
  Object.assign(r, { x: 26, y: 44, vx: 0, vy: 5 });
  const d = s.defense.find((o) => !o.rush);
  Object.assign(d, { x: 26, y: 51, vx: 0, vy: -2 });
  startTackle(s, c, d, { kind: "complete", catcher: c.id, by: d.id });
  step(s);
  assert.equal(r.rush.phase, "free");
  assert.equal(typeof meetBall, "function");
  assert.equal(typeof CONTACT.missDown, "number");
  // And one escorting an interception return.
  r.rush.phase = "engaged";
  Object.assign(r, { vx: 0, vy: -5 });
  startTackle(s, d, c, { kind: "int", by: d.id, turnover: true });
  s.t += DT;
  struggleStep(s, DT);
  assert.equal(r.rush.phase, "free");
});

test("the tackler comes off his block and blockers pull up in the struggle", () => {
  const { s } = staged(0, 26, 50, 0, 6);
  const qb = s.qb;
  const [d, other] = s.defense.filter((p) => p.rush);
  const [b, mate] = s.offense.filter((p) => p.pos === "OL");
  Object.assign(qb, { x: 26, y: 28, vx: 0, vy: 5 });
  Object.assign(d, { x: 26.8, y: 28.6, vx: 0, vy: 0 });
  Object.assign(b, { x: 26.5, y: 28, vx: 0, vy: 5 });
  Object.assign(other, { x: 31, y: 31, vx: 0, vy: 2 });
  Object.assign(mate, { x: 31, y: 30, vx: 0, vy: 4 });
  for (const [r, o] of [[d, b], [other, mate]]) {
    Object.assign(r.rush, { phase: "engaged", blockerId: o.id, held: s.blocks.length });
    o.block = { rusherId: r.id, engaged: true };
    s.blocks.push({ by: o.id, on: r.id, t0: s.t, t1: null, kind: "pass" });
  }
  const rec = s.blocks[s.blocks.length - 2];
  const T = startTackle(s, qb, d, { kind: "sack", by: d.id }, true);
  assert.equal(d.rush.phase, "free");
  assert.equal(b.block.engaged, false);
  assert.equal(rec.t1, T.t0);
  finish(s);
  assert.ok(speed(b) < 1.5 && speed(mate) < 1, `still going at ${speed(b)} and ${speed(mate)}`);
  // A blocker who makes the tackle on an interception return lets go too.
  other.rush.phase = "engaged";
  mate.block.engaged = true;
  startTackle(s, d, mate, { kind: "int", by: d.id, turnover: true });
  assert.equal(mate.block.engaged, false);
  assert.equal(other.rush.phase, "free");
});

test("the same snap plays out the same way", () => {
  const run = () => JSON.stringify(finish(toCatch(3) || staged(3, 26, 50, 0, 6).s).result);
  assert.equal(run(), run());
});

test("the step onto the ball at the catch stays short", () => {
  for (const { s } of PLAYS) {
    const hop = Math.hypot(s.catchPoint.x - s.catchFrom.x, s.catchPoint.y - s.catchFrom.y);
    assert.ok(hop <= CONTACT.jump + 1e-9, `moved ${hop} onto the ball`);
  }
  const { s, c } = staged(0, 26, 50, 0, 9);
  s.ball.target = { x: 26, y: 51 };
  takeCatch(s, c, { dd: 5 });
  assert.ok(c.y - 50 + 9 * DT <= CONTACT.jumpAll + 1e-9, `moved ${c.y - 50} at speed`);
});

test("a catch running across the field comes round upfield", () => {
  const { s, c } = staged(0, 26, 40, 6.5, 0);
  for (let n = 0; n < 90; n++) step(s);
  assert.ok(c.vy > Math.abs(c.vx) * 1.5, `still going ${c.vx}, ${c.vy}`);
  assert.ok(Math.abs(c.x - 26) < 7, `${c.x - 26} yd across`);
});

test("no struggle carries far, and a tackler in front gives little ground", () => {
  const { s, c } = staged(0, 26, 50, 0, 6);
  c.carry.own = true;
  const d = s.defense[7];
  for (let i = 0; i < 60; i++) {
    s.setup.throwSeed = i;
    const a = (i / 60) * 2 * Math.PI;
    Object.assign(c, { x: 26, y: 40, vx: 0, vy: 6 + (i % 4) });
    Object.assign(d, { x: 26 + Math.sin(a), y: 40 + Math.cos(a), vx: 0, vy: 2 });
    const T = startTackle(s, c, d, { kind: "complete" });
    const path = Math.hypot(T.spot.x - 26, T.spot.y - 40);
    assert.ok(path < 6, `${T.kind} carried ${path}`);
    if (T.from === "front") assert.ok(T.spot.y - 40 < 3, `${T.kind} from in front gave ${T.spot.y - 40}`);
  }
});

test("a second tackler from the same side holds on beside the first", () => {
  const { s, c } = staged(0, 26, 50, 0, 4);
  const [d, o] = [s.defense[6], s.defense[7]];
  let shared = 0;
  for (let i = 0; i < 12; i++) {
    s.setup.throwSeed = i;
    Object.assign(c, { x: 26, y: 50, vx: 0, vy: 4 });
    Object.assign(d, { x: 26.8, y: 50.6, vx: -4, vy: 1 });
    Object.assign(o, { x: 27.1, y: 50.8, vx: -4, vy: 1 });
    const T = startTackle(s, c, d, { kind: "complete" });
    for (let n = 0; n < 300 && s.struggle; n++) {
      s.t += DT;
      struggleStep(s, DT);
      for (const p of [c, d, o]) Object.assign(p, { x: p.x + p.vx * DT, y: p.y + p.vy * DT });
    }
    if (!T.helpers.length) continue;
    shared++;
    const g = Math.hypot(d.x - o.x, d.y - o.y);
    assert.ok(g > 0.5, `${T.kind}: tacklers ${g} apart`);
  }
  assert.ok(shared >= 5, `${shared} shared tackles`);
});

test("a gang tackle always has a second man", () => {
  for (const { s } of PLAYS) if (s.tackle && s.tackle.kind === "gang") assert.ok(s.tackle.helpers.length > 0);
  const { s, c } = staged(0, 26, 50, 0, 6);
  const [d, o] = [s.defense[6], s.defense[7]];
  for (let i = 0; i < 20; i++) {
    s.setup.throwSeed = i;
    Object.assign(c, { x: 26, y: 50, vx: 0, vy: 6 });
    Object.assign(d, { x: 27, y: 50.2, vx: -3, vy: 2 });
    // Too far behind to get there.
    Object.assign(o, { x: 25, y: 45.5, vx: 0, vy: 1 });
    assert.notEqual(startTackle(s, c, d, { kind: "complete" }).kind, "gang");
  }
  // Nearer, from any side and at any pace: the kind holds and he gets there.
  let gangs = 0;
  for (let i = 0; i < 80; i++) {
    s.setup.throwSeed = i;
    const a = i * 2.4;
    const r = 1.4 + (i % 7) * 0.4;
    const b = i * 1.3;
    const v = (i % 5) * 1.5;
    Object.assign(c, { x: 26, y: 50, vx: 0, vy: 2 + (i % 6) });
    Object.assign(d, { x: 27, y: 50.2, vx: -3, vy: 2 });
    Object.assign(o, { x: 26 + Math.sin(a) * r, y: 50 + Math.cos(a) * r, vx: Math.sin(b) * v, vy: Math.cos(b) * v });
    const T = startTackle(s, c, d, { kind: "complete" });
    const kind = T.kind;
    for (let n = 0; n < 300 && s.struggle; n++) {
      s.t += DT;
      struggleStep(s, DT);
      for (const p of [c, d, o]) Object.assign(p, { x: p.x + p.vx * DT, y: p.y + p.vy * DT });
    }
    assert.equal(T.kind, kind);
    if (kind !== "gang") continue;
    gangs++;
    assert.ok(T.helpers.length > 0, `no helper on gang tackle ${i}`);
  }
  assert.ok(gangs >= 5, `${gangs} gang tackles`);
});

test("two bystanders on one spot move apart in the struggle", () => {
  const { s, c } = staged(0, 26, 50, 0, 5);
  const [d, a, b] = [s.defense[6], s.defense[7], s.defense[8]];
  Object.assign(d, { x: 26, y: 51, vx: 0, vy: -1 });
  Object.assign(a, { x: 20, y: 50, vx: 0, vy: 0 });
  Object.assign(b, { x: 20.05, y: 50, vx: 0, vy: 0 });
  startTackle(s, c, d, { kind: "complete", catcher: c.id, by: d.id });
  finish(s);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 0.45);
});
