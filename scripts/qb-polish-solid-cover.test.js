// Coverage with solid bodies: shared spots split, defenders give way to
// receivers, and contact inside five yards happens at body distance
// (qb/js/sim/cover-space.js, solid-cover.js, cover-move.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH, END_LINE_OPP } from "../qb/js/sim/field.js";
import { SPACE, JOB, spotFor, spareZone, hipSide, keepsOff, spaceAll, unstep } from "../qb/js/sim/cover-space.js";
import { COVER_RULES, coverRule } from "../qb/js/sim/solid-cover.js";
import { createPair } from "../qb/js/sim/solid-rules.js";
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
