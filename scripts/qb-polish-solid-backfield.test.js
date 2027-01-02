// Room in the backfield on solid bodies (qb/js/sim/solid-backfield.js, fake-lane.js, backfield-keep.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, DT } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { copySnap } from "../qb/js/sim/oracle-replay.js";
import { markStudied } from "../qb/js/sim/unseen.js";
import { gapOf } from "../qb/js/sim/solid-read.js";
import { createPair, clearPair, pairRule } from "../qb/js/sim/solid-rules.js";
import { ROOM } from "../qb/js/sim/backfield-room.js";
import { keepStep, stepRoom } from "../qb/js/sim/backfield-keep.js";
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
