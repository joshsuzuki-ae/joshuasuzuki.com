// Route runners among solid bodies: knocked off a route (route-run.js),
// crossing and finishing beside teammates (route-order.js, solid-routes.js),
// the scramble drill (route-free.js) and pre-snap motion (presnap-clear.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, predictRoute, readyToSnap } from "../qb/js/sim/engine.js";
import { GIVE, settleSlide, runStep, relayRoute, feelPush } from "../qb/js/sim/route-run.js";
import { ORDER, firstOf } from "../qb/js/sim/route-order.js";
import { ROUTES_RULE } from "../qb/js/sim/solid-routes.js";
import { FREE, drillSpot } from "../qb/js/sim/route-free.js";
import { CLEAR } from "../qb/js/sim/presnap-clear.js";
import { ROOM } from "../qb/js/sim/backfield-room.js";
import { createPair, clearPair, settlePair } from "../qb/js/sim/solid-rules.js";
import { copySnap } from "../qb/js/sim/oracle-replay.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";

const knobs = { ...KNOBS, rushTime: 50 };
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const speed = (p) => Math.hypot(p.vx, p.vy);
const setup = (o = {}) => ({ seed: 7, knobs, los: 30, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "dagger", kill: "verts", coverage: "cover1", auto: true, motion: null, ...o });

function snap(o = {}) {
  const s = createSnap(setup(o));
  command(s, { type: "snap" });
  assert.ok(s.physics === 2 && s.solid);
  return s;
}
function solo(key, o = {}) {
  const routes = { f1: key, f2: "block", b1: "block", b2: "block", rb: "block" };
  const s = snap({ coverage: "cover3", ...o, customPlay: { name: "Test", family: "dropback", reads: ["f1"], routes } });
  return { s, r: s.receivers.find((p) => p.route.key === key) };
}
function until(s, t, each) {
  while (s.phase === "live" && s.t < t - 1e-9) {
    step(s);
    if (each) each();
  }
}
// Puts down any rusher about to reach the quarterback, so that a long
// look at the routes isn't cut short by a sack.
const safe = (s) => () => {
  for (const d of s.rushers) if (gap(d, s.qb) < 2) d.down = 1;
};
// `f(seed)` on the usual snap. Where that one misses `limit`, more snaps
// are added until their mean is under it or `most` have been played.
function steady(f, limit, most = 6) {
  let sum = 0;
  for (let n = 1; ; n++) {
    sum += f(6 + n);
    if (sum / n < limit || n === most) return sum / n;
  }
}
function off(K, f) {
  K.on = false;
  try {
    return f();
  } finally {
    K.on = true;
  }
}
// A shove across his way, as a collision leaves it.
function shove(r, by, keep = 0.85) {
  const v = speed(r);
  const ux = r.vx / v;
  const uy = r.vy / v;
  r.vx = r.vx * keep - uy * by;
  r.vy = r.vy * keep + ux * by;
}
const across = (r) => {
  const L = r.route.run.legs[r.route.run.k];
  return (r.y - L.ay) * L.ux - (r.x - L.ax) * L.uy;
};
const man = (s, key) => s.receivers.find((p) => p.route.key === key);
function nearest(s, a, b, to = 4.5) {
  let d = 99;
  until(s, to, () => {
    if (s.t > 0.6) d = Math.min(d, gap(a, b));
  });
  return d;
}

const endOf = (r) => {
  const L = r.route.run.legs[r.route.run.legs.length - 1];
  return { x: L.bx, y: L.by };
};

test("a receiver moved off his line carries the offset and works back smoothly", () => {
  const run = () => {
    const { s, r } = solo("go");
    until(s, 2);
    const o0 = across(r);
    r.x += 1;
    shove(r, 0, 0.7);
    step(s);
    const G = r.route.run.give;
    const held = G ? Math.hypot(G.x, G.y) : 0;
    const tr = [];
    const hold = safe(s);
    until(s, 4.6, () => {
      hold();
      tr.push(Math.abs(across(r) - o0));
    });
    let back = 0;
    for (let i = 12; i < tr.length; i++) back = Math.max(back, (tr[i - 12] - tr[i]) * 5);
    return { r, held, early: tr[15], end: tr[tr.length - 1], back };
  };
  const now = run();
  const was = off(GIVE, run);
  assert.ok(now.held > 0.7 && now.held <= GIVE.most, `carries ${now.held}`);
  assert.ok(now.early > 0.8, `still ${now.early} yd out a quarter second on`);
  assert.ok(now.end < 0.3, `${now.end} yd off his line later`);
  assert.ok(now.back < 2.5 && now.back <= was.back + 0.05, `comes back at ${now.back} yd/s (was ${was.back})`);
  assert.ok(!now.r.route.run.give, "the offset is spent");
});

test("prediction and planned breaks follow a knocked receiver, also on a copy", () => {
  let moved = 0;
  for (const key of ["dig", "post", "curl"]) {
    const { s, r } = solo(key);
    // Nobody in coverage near him, so the knock is the only thing that moves him.
    s.defense.filter((d) => !d.rush).forEach((d, i) => Object.assign(d, { x: r.x < FIELD_WIDTH / 2 ? FIELD_WIDTH - 5 : 5, y: s.los + 10 + i * 4 }));
    const hold = safe(s);
    const t0 = r.breaks[0].t;
    until(s, t0 - 1.1, hold);
    shove(r, 3, 0.4);
    const now = predictRoute(r, 0.5, s);
    until(s, s.t + 0.5, hold);
    assert.ok(gap(now, r) < 0.3, `${key}: ${gap(now, r)} yd off straight after the knock`);
    const at = predictRoute(r, 0.5, s);
    const b = r.breaks[0];
    const plan = b.t;
    if (plan !== t0) moved++;
    const c = copySnap(s);
    until(s, s.t + 0.5, hold);
    until(c, s.t, safe(c));
    assert.ok(gap(at, r) < 0.3, `${key}: ${gap(at, r)} yd off`);
    assert.ok(gap(c.byId[r.id], r) < 1e-6, `${key}: a copy runs the same`);
    until(s, plan + 0.4, hold);
    assert.ok(b.made && Math.abs(b.t - plan) < 0.15, `${key}: broke at ${b.t}, planned ${plan}`);
  }
  // (A post's new time now and then lands on the old one.)
  assert.ok(moved >= 2, `${moved} of 3 breaks timed again`);
});

test("running a shallow copy of a route leaves the live offset alone", () => {
  const { s, r } = solo("dig");
  until(s, r.breaks[0].t - 1.2);
  shove(r, 3, 0.5);
  until(s, s.t + 0.05);
  const run = r.route.run;
  const live = run.give;
  assert.ok(live);
  const kept = JSON.stringify(live);
  const copy = () => ({ x: r.x, y: r.y, vx: r.vx, vy: r.vy, attrs: r.attrs, fatigue: r.fatigue, held: 1, faceTarget: null, startAt: r.startAt, route: { pts: r.route.pts, idx: r.route.idx, run: { ...run } } });
  const g = copy();
  for (let i = 1; i <= 90; i++) {
    runStep(g, s.t + i / 60, 1 / 60);
    g.x += g.vx / 60;
    g.y += g.vy / 60;
  }
  assert.ok(g.route.run.k > run.k, "the copy ran through his break"+JSON.stringify([run.k,g.route.run.k,run.legs,r.breaks,r.x,r.y,g.x,g.y,s.t]));
  relayRoute({ ...copy(), breaks: [] });
  assert.equal(run.give, live);
  assert.equal(JSON.stringify(live), kept);
  until(s, s.t + 1.5);
  assert.ok(gap(g, r) < 0.3, `the copy ran ${gap(g, r)} yd from him`);
});

test("run into a body he didn't see, he steps round it", () => {
  const { s, r } = solo("go");
  until(s, 1.6);
  r.solid.blind = true;
  const o = s.defense.find((d) => d.pos === "S") || s.defense[0];
  const v = speed(r);
  const P = { x: r.x + (r.vx / v) * 1.5 + 0.1, y: r.y + (r.vy / v) * 1.5 };
  const t0 = s.t;
  let slow = 0;
  let worst = 0;
  let past = null;
  until(s, t0 + 2, () => {
    Object.assign(o, { x: P.x, y: P.y, vx: 0, vy: 0 });
    o.solid.fixed = true;
    slow = speed(r) < 1.5 ? slow + 1 / 60 : 0;
    worst = Math.max(worst, slow);
    if (past == null && r.y > P.y + 3) past = s.t - t0;
  });
  assert.ok(past != null && past < 1.8, `past him after ${past} s`);
  assert.ok(worst < 0.4, `held up ${worst} s`);
});

test("thrown back off his heading he plants and runs on, without looping round", () => {
  const run = () => {
    const { s, r } = solo("go");
    until(s, 1.2);
    const v = speed(r);
    const ux = r.vx / v;
    const uy = r.vy / v;
    r.vx = -ux * 1.5 - uy * 3.5;
    r.vy = -uy * 1.5 + ux * 3.5;
    const o0 = across(r);
    const at = predictRoute(r, 0.5, s);
    let wide = 0;
    until(s, 1.7, () => (wide = Math.max(wide, Math.abs(across(r) - o0))));
    const err = gap(at, r);
    until(s, 3.2, () => (wide = Math.max(wide, Math.abs(across(r) - o0))));
    return { wide, err, on: r.vx * ux + r.vy * uy };
  };
  const now = run();
  GIVE.gather = false;
  let was;
  try {
    was = run();
  } finally {
    GIVE.gather = true;
  }
  assert.ok(now.wide < 1.5 && now.wide < was.wide * 0.6, `carried ${now.wide} yd aside (was ${was.wide})`);
  assert.ok(now.on > 5, `runs on at ${now.on}`);
  assert.ok(now.err < 0.3, `predicted ${now.err} yd off`);
});

test("past a man he swerved round, he is free to come back to his route", () => {
  const { s, r } = solo("go");
  until(s, 1.5);
  const S = r.solid;
  Object.assign(S, { on: true, still: false, of: null, rest: 0.1, sx: 1, sy: 0 });
  feelPush(r, s.t, 1 / 60);
  assert.equal(S.on, false);
  assert.equal(S.sx, 0);
  Object.assign(S, { on: true, of: "d_X", rest: 0 });
  feelPush(r, s.t, 1 / 60);
  assert.equal(S.on, true, "a swerve under way goes on");
});

test("teammates cross in a set order and finish apart", () => {
  const m = snap({ concept: "mesh", formation: "gunSpread10" });
  const hi = man(m, "meshHigh");
  const lo = man(m, "meshLow");
  let over = null;
  let d = 99;
  until(m, 3.5, () => {
    if (gap(hi, lo) < d) {
      d = gap(hi, lo);
      over = hi.y - lo.y;
    }
  });
  assert.ok(d > 0.9 && over > 0.6, `mesh: ${d} yd apart, high man ${over} over`);

  // Out of a bunch the flat route goes under the man releasing upfield.
  const s = snap({ concept: "yCross", formation: "gunBunch", coverage: "cover3" });
  const flat = s.byId.o_H;
  const post = s.byId.o_Z;
  assert.equal(flat.route.run.yields, post.id);
  assert.ok(flat.startAt > post.startAt + 0.2);
  const kit = { rank: () => 1 };
  assert.equal(firstOf(flat, post, 0, 1, kit, null), 1);
  until(s, 0.5);
  const out = settlePair(s, flat, post, "play", clearPair(createPair(), 0.65));
  assert.equal(out.give, ROUTES_RULE.mate);
  assert.ok(out.look > 0, "the solver's own detour still applies");
  assert.ok(nearest(s, flat, post, 2.5) > 1);

  // Two arrow routes out of trips finish close together on every snap.
  const routes = { f1: "arrow", f2: "block", f3: "arrow", b1: "block", b2: "block", rb: "block" };
  const ends = () => {
    const q = snap({ formation: "gunTrips", coverage: "cover3", customPlay: { name: "Test", family: "dropback", reads: ["f1"], routes } });
    const [a, b] = q.receivers.filter((r) => r.route.run);
    return gap(endOf(a), endOf(b));
  };
  const apart = ends();
  const crowded = off(ORDER, ends);
  assert.ok(apart >= ORDER.spot - 0.05 && crowded < 2, `finish ${apart} yd apart, was ${crowded}`);
});

test("a settled receiver doesn't slide into a teammate", () => {
  const s = snap({ concept: "spacing", formation: "gunBunch", coverage: "cover3" });
  const a = s.byId.o_Z;
  const b = s.byId.o_H;
  const settled = () => a.status === "settled" && b.status === "settled";
  until(s, 3.5, safe(s));
  while (!settled() && s.phase === "live" && s.t < 5) until(s, s.t + 0.1, safe(s));
  assert.ok(settled(), `${a.status}, ${b.status} at ${s.t} s`);
  Object.assign(b, { x: a.x + ORDER.slide, y: a.y });
  Object.assign(a, { vx: 0, vy: 0 });
  for (let i = 0; i < 30; i++) settleSlide(a, a.x + 1.5, 1 / 60, s);
  assert.ok(Math.abs(a.vx) < 0.05, `slides at ${a.vx}`);
  for (let i = 0; i < 30; i++) settleSlide(a, a.x - 1.5, 1 / 60, s);
  assert.ok(a.vx < -0.5, "away from him he is free to go");
});

test("in the scramble drill each receiver has a spot of his own", () => {
  const run = (seed = 7) => {
    const s = snap({ seed, scramble: true, coverage: "cover3" });
    const hold = safe(s);
    until(s, 1.8, hold);
    while (s.t < 4 && !command(s, { type: "escape", dir: 1 })) {
      step(s);
      hold();
    }
    until(s, s.t + 0.6, hold);
    const rs = s.receivers.filter((r) => r.route.run && r.route.run.left);
    const at = predictRoute(rs[0], 0.6, s);
    until(s, s.t + 0.6, hold);
    const err = gap(at, rs[0]);
    until(s, 6, hold);
    let g = 99;
    let spots = 99;
    for (const a of rs) for (const b of rs) if (a !== b) {
      g = Math.min(g, gap(a, b));
      spots = Math.min(spots, gap(drillSpot(s, a), drillSpot(s, b)));
    }
    return { s, g, spots, err };
  };
  const now = run();
  // The old drill and the prediction vary from snap to snap.
  const was = steady((seed) => off(FREE, () => run(seed)).g, 1.5, 8);
  const err = steady((seed) => (seed === 7 ? now : run(seed)).err, 1.6);
  assert.ok(now.s.drillSpots && now.spots > 3.5, `spots ${now.spots} yd apart`);
  assert.ok(now.g > 3 && was < 1.5, `${now.g} yd apart, was ${was}`);
  assert.ok(err < 1.6, `predicted ${err} yd off`);
});

test("the motion man goes round a teammate without changing timing or where anyone ends", () => {
  const run = () => {
    const s = createSnap(setup({ formation: "gunBunch", concept: "spacing", motion: { type: "across" }, playClock: 25 }));
    command(s, { type: "set" });
    const p = s.byId[s.motionMan];
    const d0 = s.offense.map((o) => gap(o, p));
    let g = 99;
    let cleared = false;
    for (let n = 0; n < 600; n++) {
      step(s);
      const m = s.motion;
      if (m && m.clear) cleared = true;
      if (m && !m.done) s.offense.forEach((o, i) => {
        if (o !== p && gap(o, p) < d0[i] - 0.05) g = Math.min(g, gap(o, p));
      });
      if (s.t > 0.5 && readyToSnap(s)) break;
    }
    return { g, cleared, t: s.t, at: [...s.offense, ...s.defense].map((o) => [o.x, o.y]) };
  };
  const now = run();
  const was = off(CLEAR, run);
  assert.ok(now.cleared && now.g > 0.7 && was.g < 0.5, `${now.g} yd from him, was ${was.g}`);
  assert.equal(now.t, was.t);
  assert.deepEqual(now.at, was.at);
});

test("on a read under center the quarterback lets the jet man cross before going back to the mesh", () => {
  const run = (concept, dir, seed = 11) => {
    const s = createSnap(setup({ seed, knobs: KNOBS, los: 35, dir, formation: "iPro", concept, coverage: "cover3", motion: { type: "jet" }, snapCount: 1 }));
    command(s, { type: "set" });
    for (let n = 0; n < 500 && !readyToSnap(s); n++) step(s);
    command(s, { type: "snap" });
    assert.ok(s.snapInMotion && s.mesh);
    const p = s.byId[s.motion.id];
    let slow = 99;
    let near = 99;
    until(s, s.mesh.at, () => {
      if (s.t < 0.7) slow = Math.min(slow, p.vx * s.motion.dir);
      near = Math.min(near, gap(p, s.qb));
    });
    const mesh = gap(s.byId[s.mesh.rb], s.qb);
    until(s, s.mesh.at + 0.2);
    return { slow, near, mesh, given: s.mesh.given };
  };
  for (const [concept, dir] of [["rpo", 1], ["rpoSlants", -1], ["zoneRead", 1]]) {
    const now = run(concept, dir);
    assert.ok(now.slow > 5 && now.near > 0.75, `${concept}: ${now.slow} yd/s, ${now.near} yd off him`);
    assert.ok(now.mesh < 1.05 && now.given, `${concept}: the back takes it ${now.mesh} yd off him`);
  }
  // Without it he is held up hard on about four snaps in five.
  let was = Infinity;
  for (let seed = 11; seed < 19 && was >= 4; seed++) was = Math.min(was, off(ROOM.jet, () => run("rpo", 1, seed)).slow);
  assert.ok(was < 4, `never held below ${was} yd/s without it`);
});

test("on a read out of the I the fullback goes round the quarterback", () => {
  const run = (concept, dir) => {
    const s = snap({ seed: 11, knobs: KNOBS, dir, formation: "iPro", concept, coverage: "cover3" });
    const f = s.byId.o_F;
    let near = 99;
    until(s, s.mesh.at, () => (near = Math.min(near, gap(f, s.qb))));
    const mesh = gap(s.byId[s.mesh.rb], s.qb);
    until(s, s.mesh.at + 0.2);
    assert.ok(mesh < 1.05 && s.mesh.given, `${concept}: the back takes it ${mesh} yd off him`);
    return near;
  };
  for (const [concept, dir] of [["rpo", 1], ["rpoSlants", -1], ["zoneRead", 1]]) {
    const near = run(concept, dir);
    assert.ok(near > 0.95, `${concept}: ${near} yd off him`);
  }
  assert.ok(off(ROOM.rpo, () => run("rpo", 1)) < 0.8);
});
