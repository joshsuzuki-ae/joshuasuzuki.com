// Room in the backfield on solid bodies (qb/js/sim/solid-backfield.js, fake-lane.js, backfield-keep.js, backfield-release.js, backfield-watch.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, DT, autoThrowType } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { copySnap } from "../qb/js/sim/oracle-replay.js";
import { markStudied } from "../qb/js/sim/unseen.js";
import { gapOf, drivesAcross } from "../qb/js/sim/solid-read.js";
import { withMeshRoom } from "../qb/gfx/anim/mesh/room.js";
import { createPair, clearPair, pairRule } from "../qb/js/sim/solid-rules.js";
import { ROOM } from "../qb/js/sim/backfield-room.js";
import { keepStep, stepRoom } from "../qb/js/sim/backfield-keep.js";
import { releaseStep } from "../qb/js/sim/backfield-release.js";
import { angleDiff } from "../qb/js/sim/geom.js";
import { BACKFIELD_RULES, backfieldRule } from "../qb/js/sim/solid-backfield.js";

const COVERS = ["cover3", "cover1", "cover2", "cover4", "cover1Blitz", "cover6", "cover3Match", "fireZone"];
const FAKES = [["drift", "iPro"], ["paCrossers", "iPro"], ["drift", "ucDoubles"], ["paCrossers", "wing12"], ["longDig", "aceTwins"]];
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const plain = (v) => JSON.parse(JSON.stringify(v));

function snap(concept, formation, i = 0, extra = {}) {
  const s = createSnap({ seed: 5200 + i * 13, knobs: KNOBS, los: 35, ballX: FIELD_WIDTH / 2, dir: i % 2 ? -1 : 1, down: 1, togo: 10, formation, concept, kill: concept, coverage: COVERS[i % COVERS.length], auto: true, motion: null, runCredibility: 0.6, ...extra });
  command(s, { type: "snap" });
  assert.equal(s.phase, "live");
  return s;
}
const until = (s, t) => {
  while (s.phase === "live" && !s.tackle && s.t < t) step(s);
  return s;
};
function ask(s, a, b, how = "play") {
  const out = clearPair(createPair(), gapOf(a, b));
  return backfieldRule(s, a, b, how, out) ? out : null;
}
function without(fn) {
  ROOM.on = false;
  try {
    return fn();
  } finally {
    ROOM.on = true;
  }
}

// The faking backs' hard knocks on their way out, and how many found a lane.
function fakes() {
  let hard = 0;
  let lanes = 0;
  let routed = 0;
  for (let i = 0; i < 10; i++) {
    const [c, f] = FAKES[i % FAKES.length];
    const s = snap(c, f, i, { protection: "check" });
    const F = s.playAction;
    if (!F || F.then !== "route") continue;
    routed++;
    if (F.lane) {
      lanes++;
      assert.ok(Number.isFinite(F.lane.x) && Number.isFinite(F.lane.y));
      assert.ok(s.byId[F.lane.of]);
    }
    until(s, F.out + 1.8);
    hard += s.bumps.filter((b) => (b.a === F.rb || b.b === F.rb) && b.close > 3.5).length;
  }
  return { hard, lanes, routed };
}

test("the back who faked a run finds a way out past the line", () => {
  const on = fakes();
  const off = without(fakes);
  assert.ok(on.routed >= 6, `${on.routed} fakes into routes`);
  assert.ok(on.lanes >= 3, `${on.lanes} lanes laid`);
  assert.equal(off.lanes, 0);
  assert.ok(on.hard <= off.hard / 2, `${on.hard} hard knocks against ${off.hard}`);
});

test("only the center stands close to the quarterback, and only at the snap", () => {
  const s = snap("verts", "ucDoubles", 0);
  step(s);
  const c = s.byId[s.backfield.snap];
  assert.equal(c.pos, "OL");
  const r = ask(s, s.qb, c);
  assert.equal(r.gap, BACKFIELD_RULES.snap);
  assert.equal(r.give, 0);
  assert.equal(r.kind, "");
  const g = s.offense.find((o) => o.pos === "OL" && o !== c);
  const o = ask(s, s.qb, g);
  assert.ok(!o || o.gap === gapOf(s.qb, g));
  until(s, BACKFIELD_RULES.snapFor + 0.1);
  assert.equal(s.backfield.snap, null);
});

test("handoffs come on time through a narrow exemption", () => {
  [["iPro", "insideZone"], ["gunDoubles", "wideZone"], ["aceTwins", "power"], ["tight13", "counter"], ["gunTrips", "duo"], ["wing12", "draw"]].forEach(([f, runType], i) => {
    const s = snap("zoneRun", f, i, { runType });
    const m = s.mesh;
    const rb = s.byId[m.rb];
    const due = m.at ?? m.t;
    let low = 9;
    let seen = false;
    while (s.phase === "live" && s.t < 4) {
      step(s);
      low = Math.min(low, apart(s.qb, rb));
      if (!seen && s.phase === "live" && s.t >= due - 0.05) {
        seen = true;
        const r = ask(s, s.qb, rb);
        assert.equal(r.gap, BACKFIELD_RULES.mesh);
        assert.equal(r.avoid, false);
        assert.equal(r.kind, "");
      }
    }
    assert.equal(s.result.kind, "run");
    assert.ok(m.given, `${runType}: handed off`);
    assert.ok(Math.abs(m.t - due) < 0.05, `${runType}: handed off at ${m.t}, due ${due}`);
    assert.ok(low > BACKFIELD_RULES.mesh - 0.05, `${runType}: ${low.toFixed(2)} yd apart`);
  });
});

test("the exemption ends once the back has come away from the fake", () => {
  const s = snap("drift", "iPro", 1);
  const m = s.mesh;
  const rb = s.byId[m.rb];
  until(s, m.t);
  assert.equal(ask(s, s.qb, rb).gap, BACKFIELD_RULES.mesh);
  until(s, m.t1 + BACKFIELD_RULES.meshAfter + 0.3);
  const free = gapOf(s.qb, rb);
  assert.equal(pairRule(s, s.qb, rb, "play", clearPair(createPair(), free)).gap, free);
});

// A teammate set beside the quarterback in open grass.
function beside(s, o, dx, dy) {
  for (const p of [...s.offense, ...s.defense]) if (p !== s.qb && p !== o && apart(p, s.qb) < 6) p.x += 20;
  o.x = s.qb.x + dx;
  o.y = s.qb.y + dy;
  o.vx = o.vy = s.qb.vx = s.qb.vy = 0;
  o.down = 0;
  o.solid.tie = null;
  o.solid.role = 0;
  if (o.block) Object.assign(o.block, { engaged: false, rusherId: null, dbl: null, by: 0 });
}

test("the quarterback keeps his path unless hit hard", () => {
  const s = snap("verts", "ucDoubles", 0);
  until(s, s.drop.setTime + 0.2);
  assert.ok(s.qbSet && s.phase === "live");
  const o = s.byRole.rb;
  beside(s, o, 0.8, 0);
  o.vx = -2;
  assert.equal(ask(s, s.qb, o).give, 0);
  assert.equal(ask(s, o, s.qb).give, 1);
  o.vx = -7;
  assert.equal(ask(s, s.qb, o).give, BACKFIELD_RULES.hardGive);
  // No pocket step into him.
  o.vx = 0;
  assert.ok(stepRoom(s, s.qb, 1, 0) < 0.3);
  assert.equal(stepRoom(s, s.qb, -1, 0), 1);
});

test("after the throw a teammate steps off the quarterback and goes round him", () => {
  const s = until(snap("verts", "ucDoubles", 0), 2.4);
  const o = s.byRole.rb;
  s.phase = "air";
  beside(s, o, 0.8, 0);
  o.status = "blocking";
  keepStep(s, s.backfield, DT);
  assert.ok(o.vx > 0, "steps away");
  beside(s, o, 0.3, -2);
  o.vy = 4;
  keepStep(s, s.backfield, DT);
  assert.ok(o.vx > 0, "goes by on his own side");
  assert.deepEqual(plain(s.backfield), s.backfield);
});

// A checkdown back on his way out, and where he will be half a second on.
function releasing(formation, i) {
  const s = snap("verts", formation, i);
  step(s);
  const r = s.byId[s.backfield.out[0]];
  until(s, r.startAt + 0.4);
  const q = until(copySnap(s), s.t + 0.5);
  const o = s.offense.find((p) => p.pos === "OL");
  o.x = q.byId[r.id].x;
  o.y = q.byId[r.id].y;
  o.vx = o.vy = 0;
  return { s, r, o };
}

test("a checkdown back whose way out has closed takes another", () => {
  let moved = 0;
  let clear = 0;
  let tried = 0;
  // Six snaps, and more while those few fall short.
  for (let i = 0; i < 6 || (i < 24 && (moved < 4 || clear / moved <= 0.3)); i++) {
    tried++;
    const { s, r, o } = releasing(i % 2 ? "ucDoubles" : "gunDoubles", i);
    const W = r.route.run.out;
    const n = W.n;
    W.at = 0;
    releaseStep(s, s.backfield.out);
    if (W.n === n) continue;
    moved++;
    assert.deepEqual(plain(W), W);
    const end = r.route.pts[r.route.pts.length - 1];
    assert.ok(end.y > s.los, "still ends past the line");
    // Half a second on he is clear of where the lineman stood.
    const q = copySnap(s);
    const b = q.byId[r.id];
    q.byId[o.id].x = o.x > 26 ? 2 : 50;
    until(q, s.t + 0.5);
    clear += apart(b, o);
  }
  assert.ok(moved >= 4, `${moved} of ${tried} took another way`);
  assert.ok(clear / moved > 0.3, `${(clear / moved).toFixed(2)} yd off the spot he left`);
});

test("a pair coming back down on a releasing back gives way", () => {
  const { s, r, o } = releasing("gunDoubles", 0);
  o.x = r.x;
  o.y = r.y + 0.8;
  o.vy = -1.5;
  o.solid.tie = "d_LDT";
  o.solid.seek = r.solid.seek = null;
  o.solid.was = r.solid.was = null;
  o.solid.role = 0;
  const p = ask(s, r, o);
  assert.equal(p.give, ROOM.out.hold);
  assert.equal(ask(s, o, r).give, 1 - ROOM.out.hold);
  assert.ok(p.avoid);
  o.vy = 0;
  assert.equal(ask(s, r, o).give, ROOM.out.give);
});

test("a wheel out of the fake clears the line and gets upfield", () => {
  let deep = 0;
  let n = 0;
  for (let i = 0; i < 6; i++) {
    const f = i % 2 ? "aceTwins" : "gunDoubles";
    const s = snap("overWheel", f, i, { protection: "check" });
    const F = s.playAction;
    const r = s.byRole.rb;
    if (!F || F.then !== "route" || r.route.key !== "wheel") continue;
    let vx = r.vx;
    let vy = r.vy;
    let jump = 0;
    while (s.phase === "live" && s.t < F.out + 0.3) {
      step(s);
      jump = Math.max(jump, Math.hypot(r.vx - vx, r.vy - vy));
      vx = r.vx;
      vy = r.vy;
    }
    assert.ok(jump < 1.2, `${f}: ${jump.toFixed(2)} yd/s in a tick out of the fake`);
    until(s, 3.3);
    deep += r.y - s.los;
    n++;
  }
  assert.ok(n >= 4, `${n} wheels`);
  assert.ok(deep / n > 6, `${(deep / n).toFixed(1)} yd deep at 3.3 s`);
});

test("on a zone read the man inside the read end leaves him alone", () => {
  let seen = 0;
  for (let i = 0; i < 4; i++) {
    const s = snap("zoneRead", "gunDoubles", i);
    const e = s.byId[s.conflictId];
    for (const r of s.receivers) {
      const inside = (e.x - r.x) * s.readSide;
      if (!r.route.stalk || r.status === "blocking" || inside < -0.3 || inside > 2.5) continue;
      seen++;
      const p = r.route.pts[r.route.pts.length - 1];
      assert.ok((e.x - p.x) * s.readSide > 2.5, `${r.id} climbs ${((e.x - p.x) * s.readSide).toFixed(1)} yd inside the end`);
    }
  }
  assert.ok(seen > 0, "somebody lines up inside the end");
});

// The shovel flipped on time: how near the ball passes the faking back.
function flip(i) {
  const s = until(snap("shovel", "gunTrey", i, { playerEyes: true }), 0.7);
  const rb = s.byRole.rb;
  assert.ok(command(s, { type: "throw", id: s.rpoRun.flip, throwType: "bullet" }));
  assert.ok(!s.throwQueue.fakeHold, "no second hold on top of the ride");
  until(s, 2);
  assert.ok(s.throwInfo, "flipped");
  let near = 9;
  while (s.phase === "air") {
    near = Math.min(near, apart(s.ball, rb));
    step(s);
  }
  return { near, at: s.throwInfo.t, due: s.drop.shovel, mesh: [s.mesh.x, s.mesh.y], drives: drivesAcross(s) };
}

// How far across the helmet view draws the back off his path after a pull.
function drawnAcross(i) {
  const s = snap("shovel", "gunTrey", i);
  const rb = s.byRole.rb;
  const room = withMeshRoom({ reset() {}, get: () => null, update() {} });
  const opt = { frame: { eyes: s.qb.id, steadyEye: true }, dt: DT, scale: 1, cut: true };
  assert.ok(command(s, { type: "pull" }));
  let most = 0;
  while (s.phase === "live" && s.t < s.drop.mesh + 1.2) {
    step(s);
    room.update([{ p: rb, x: rb.x, y: rb.y }], s, opt);
    opt.cut = false;
    const o = room.get(rb.id);
    if (o) most = Math.max(most, o[0] * s.rpoRun.side);
  }
  return most;
}

test("the shovel flip goes by behind the faking back, a moment later", () => {
  for (let i = 0; i < 6; i++) {
    const on = flip(i);
    ROOM.flip.on = false;
    let off;
    try {
      off = flip(i);
    } finally {
      ROOM.flip.on = true;
    }
    assert.ok(on.near > 0.45, `the flip passes ${on.near.toFixed(2)} yd from the back`);
    assert.ok(on.near > off.near + 0.3, `${on.near.toFixed(2)} against ${off.near.toFixed(2)}`);
    assert.ok(on.at - off.at < 0.12 && Math.abs(on.at - on.due) < 0.02, `left at ${on.at}, was ${off.at}`);
    assert.deepEqual(on.mesh, off.mesh, "the mesh stays out of the read");
    assert.ok(on.drives && !off.drives);
  }
  // The helmet view leaves that to the engine.
  const drawn = drawnAcross(0);
  ROOM.flip.on = false;
  let was;
  try {
    was = drawnAcross(0);
  } finally {
    ROOM.flip.on = true;
  }
  assert.ok(drawn < 0.3 && was > drawn + 0.3, `drawn ${drawn.toFixed(2)} yd across, was ${was.toFixed(2)}`);
  // The give is still made at the mesh, within reach.
  const g = until(snap("shovel", "gunTrey", 1), 3);
  assert.equal(g.result.kind, "run");
  assert.ok(Math.abs(g.handoffT - g.drop.mesh) < 0.02 && apart(g.byRole.rb, g.qb) < 1);
  assert.deepEqual(plain(g.rpoRun.back), g.rpoRun.back);
  // A zone read's mesh is left as it was.
  assert.equal(snap("zoneRead", "gunDoubles", 0).rpoRun.back.drive, undefined);
});

// The shovel held under screen rules: hard knocks between the end who sat
// and the man it would go to.
function heldShovels(extra) {
  let sat = 0;
  let hard = 0;
  for (let i = 0; i < 12; i++) {
    const s = snap("shovel", "gunTrey", i, { runCredibility: 0.3, ...extra });
    if (s.rpoBite) continue;
    sat++;
    assert.ok(command(s, { type: "pull" }));
    until(s, 2.6);
    const pair = [s.rpoRun.flip, s.conflictId];
    if ((s.bumps || []).some((b) => pair.includes(b.a) && pair.includes(b.b) && b.close > 5)) hard++;
  }
  return { sat, hard };
}

test("the shovel held, the end who sat lets the man it goes to cross in front of him", () => {
  const rules = { protectionCalls: true, scramble: true, fullCall: true, freeScramble: true, screenRules: true };
  const on = heldShovels(rules);
  const plainOn = heldShovels({});
  ROOM.letBy.on = false;
  let off;
  let plainOff;
  try {
    off = heldShovels(rules);
    plainOff = heldShovels({});
  } finally {
    ROOM.letBy.on = true;
  }
  assert.ok(on.sat >= 4 && on.sat === off.sat, `${on.sat} ends sat`);
  assert.ok(off.hard >= on.sat / 2, `${off.hard} of ${off.sat} knocked before`);
  assert.ok(on.hard <= 1, `${on.hard} of ${on.sat} knocked`);
  assert.deepEqual(plainOn, plainOff, "left alone without screen rules");
});

// How far a back who sits down while a deep throw to someone else is in the
// air turns one way, from then until 0.8 s after the catch.
function lateSit(s, rb, to) {
  assert.ok(command(s, { type: "throw", id: to.id, throwType: autoThrowType(s, to) }));
  while ((s.phase === "live" || s.phase === "air") && rb.status !== "settled") step(s);
  if (s.phase !== "air") return null;
  let last = rb.facing;
  let sum = 0;
  let most = 0;
  const end = s.ball.releaseT + s.ball.T + 0.8;
  while (s.t < end && (s.phase === "air" || (s.phase === "yac" && s.catchKind === "complete"))) {
    step(s);
    sum += angleDiff(last, rb.facing);
    last = rb.facing;
    most = Math.max(most, Math.abs(sum));
  }
  return most;
}

test("a back who sits down after a deep throw has gone does not spin round", () => {
  let seen = 0;
  for (let i = 0; i < 4; i++) {
    const [c, f] = FAKES[i];
    const s = snap(c, f, i, { protection: "check" });
    const id = s.byRole.rb.id;
    const probe = copySnap(s);
    while (probe.phase === "live" && probe.t < 5 && probe.byId[id].status !== "settled") step(probe);
    if (probe.byId[id].status !== "settled") continue;
    until(s, probe.t - 0.9);
    const to = s.receivers.filter((r) => r.id !== id && r.status !== "blocking").sort((a, b) => b.y - a.y)[0];
    const q = copySnap(s);
    const on = lateSit(s, s.byId[id], to);
    let off;
    ROOM.watch.on = false;
    try {
      off = lateSit(q, q.byId[id], q.byId[to.id]);
    } finally {
      ROOM.watch.on = true;
    }
    if (on === null || off === null) continue;
    seen++;
    assert.ok(off > 2.4, `${c}: ${off} rad before`);
    assert.ok(on < 2, `${c}: ${on} rad`);
  }
  assert.ok(seen >= 3, `${seen} late sits`);
});

test("a snap copied mid-play, or studied unseen, ends the same", () => {
  const s = until(snap("paCrossers", "iPro", 3), 1.2);
  const a = copySnap(s);
  const b = copySnap(s);
  markStudied(b, 30);
  const end = (q) => {
    until(q, 3);
    return q.offense.map((p) => [p.x, p.y]);
  };
  const was = end(s);
  assert.deepEqual(end(a), was);
  assert.deepEqual(end(b), was);
});

test("switched off, nothing is settled", () => {
  const s = without(() => until(snap("verts", "ucDoubles", 0), 0.1));
  assert.equal(s.backfield, undefined);
  assert.equal(ask(s, s.qb, s.byRole.rb), null);
  assert.equal(stepRoom(s, s.qb, 0, 1), 1);
});
