"use strict";

// How the new renderer's football moves (qb/gfx/anim/ball.js and the
// motion files in qb/gfx/football/).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", file)).href);
const G = 10.73, DT = 1 / 60, DEG = 180 / Math.PI;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const axis = (f, a, b) => { const x = f.angleBetween(a, b) * DEG; return Math.min(x, 180 - x); };

let M;
async function mods() {
  if (M) return M;
  const [f, sp, h, l, B, game, motion, Z] = await Promise.all(["gfx/football/flight.js", "gfx/football/spiral.js", "gfx/football/handling.js", "gfx/football/loose.js", "gfx/anim/ball.js", "js/gameday/ball.js", "js/gameday/motion.js", "gfx/football/ball-size.js"].map(load));
  return (M = { f, sp, h, l, B, game, motion, Z });
}

// A small staged play: a quarterback, a receiver and the frames the
// animation core would hand the ball.
function rig({ eyes = false, under = false, handsOff = [0.3, 0, 0.1], reach = true, ballScale = 1.1, cam = null, rival = null } = {}) {
  const { f, B, h } = M;
  const qb = { id: "o_QB", side: "O", x: 26, y: under ? 29 : 25, vx: 0, vy: 0, facing: Math.PI / 2 };
  const wr = { id: "o_X", side: "O", x: 32, y: 45, vx: 0, vy: 0, facing: -Math.PI / 2, routeKey: "slant" };
  const s = { phase: "presnap", t: 3, los: 30, ballX: 26, formation: under ? "iPro" : "gunTrips", qb, offense: [qb, wr], defense: [], byId: { o_QB: qb, o_X: wr }, ball: { state: "held", x: 26, y: 30, z: 0.1 }, carrier: null, result: null, throwInfo: null };
  const cb = rival && { id: "d_CB", side: "D", x: 32, y: 45.1, vx: 0, vy: 0, facing: 0 };
  if (cb) { s.defense.push(cb); s.byId.d_CB = cb; }
  const motion = B.createBallMotion();
  const at = cam || (eyes ? [qb.x, qb.y + 0.2, 1.8] : [10, 20, 6]);
  const fwd = eyes ? [0, 1, -0.1] : f.unit(f.sub([28, 35, 1], at));
  const view = { at, ...h.viewFrame(fwd), half: 0.6, perYard: 600, pxH: 720 };
  const size = (id) => (eyes && id === qb.id ? M.Z.eyesLength() : M.Z.heldLength(ballScale));
  const body = (p, c, kind = "idle") => ({ ball: c, hands: [[c[0] - 0.1, c[1], c[2]], [c[0] + 0.1, c[1], c[2]]], ballPose: f.pose([0.3, 0.5, 0.8], [0, -1, 0.5]), ballSize: size(p.id), kind });
  const R = { s, qb, wr, view, hide: new Set(), ctx: {}, deadFor: 0, frames: [], cut: true, tape: null };
  R.qbHand = () => (s.ball.state === "air" ? [qb.x + 0.3, qb.y, 2.2] : [qb.x + 0.15, qb.y + 0.4, 1.4]);
  R.step = (dt = DT, o = {}) => {
    const b = s.ball;
    if (s.phase !== "presnap") {
      if (s.phase === "dead") R.deadFor += dt;
      else s.t += dt;
    }
    if (b.state === "air" && b.T) {
      const u = Math.min(1, (s.t - b.releaseT) / b.T), e = u * b.T;
      Object.assign(b, { x: b.from.x + (b.target.x - b.from.x) * u, y: b.from.y + (b.target.y - b.from.y) * u, z: 2.05 + b.vz0 * e - 0.5 * G * e * e });
    }
    const info = new Map();
    info.set(qb.id, body(qb, R.qbHand()));
    const end = b.target ? [b.target.x, b.target.y, 1.5] : [wr.x, wr.y, 1.5];
    const rc = end.map((v, i) => v + handsOff[i]);
    const rb = body(wr, rc, reach ? "catch" : "run");
    if (!reach) rb.hands = [[rc[0] - 0.5, rc[1], rc[2]], [rc[0] + 0.5, rc[1], rc[2]]];
    info.set(wr.id, rb);
    if (cb) info.set(cb.id, body(cb, end.map((v, i) => v + rival[i]), "run"));
    for (const id of R.hide) info.delete(id);
    const holder = s.carrier ? s.byId[s.carrier] : qb;
    const frame = { state: s, scale: 1, ballScale, eyes: eyes ? qb.id : undefined };
    const d = { play: s, ctx: { deadFor: R.deadFor, replay: false, huddle: false, ...R.ctx }, info, holder, lead: 0, dt: R.cut ? 0 : dt, cut: R.cut, rewound: false, tape: R.tape, shift: dt, loose: s.phase === "dead", list: (cb ? [qb, wr, cb] : [qb, wr]).map((p) => ({ p, x: p.x, y: p.y })), men: [], ...o };
    R.cut = false;
    const out = motion.step(frame, d, view);
    if (out) {
      assert.ok([...out.at, ...out.pose.nose, ...out.pose.lace, out.size, out.smear].every(Number.isFinite), `finite in ${out.stage}`);
      assert.ok(Math.abs(f.dot(out.pose.nose, out.pose.lace)) < 1e-6);
    }
    R.frames.push(out && { ...out, t: s.t });
    return out;
  };
  R.run = (secs, dt = DT) => { let o; for (let i = 0; i < Math.round(secs / dt); i++) o = R.step(dt); return o; };
  R.snap = () => { R.run(0.1); s.phase = "live"; s.t = 0; };
  R.throw = (T = 1.2, to = [32, 45], parts = []) => {
    s.phase = "air";
    s.throwInfo = { targetId: wr.id, t: s.t };
    s.ball = { state: "air", type: "bullet", from: { x: qb.x, y: qb.y }, aim: { x: to[0], y: to[1] }, target: { x: to[0], y: to[1] }, T, vz0: (1.5 - 2.05) / T + 0.5 * G * T, releaseT: s.t, releaseZ: 2.05, targetId: wr.id, error: { parts } };
    return s.ball;
  };
  R.catch = () => { s.phase = "yac"; s.carrier = wr.id; s.ball.state = "carried"; };
  R.miss = (why) => { s.phase = "dead"; s.ball.state = "dead"; s.result = { kind: "incomplete", why }; };
  return R;
}

test("a clean throw spirals readably and a spoiled one wobbles more", async () => {
  const { f, sp } = await mods();
  assert.equal(sp.roughness([{ label: "distance", v: 0.5 }, { label: "type", v: 0.3 }]), 0);
  const some = sp.roughness([{ label: "pressure", v: 0.32 }]), bad = sp.roughness([{ label: "hit as he threw", v: 1.5 }, { label: "pressure", v: 0.75 }]);
  assert.ok(some > 0.1 && some < 0.5 && bad > 0.7 && bad <= 1, `${some} ${bad}`);
  const vel = [4, 20, 3];
  const wander = (st) => { let m = 0; for (let t = 0.1; t < 1.5; t += 0.01) m = Math.max(m, f.angleBetween(f.unit(vel), sp.noseAt(st, vel, t, 1.5)) * DEG); return m; };
  for (const kind of sp.THROW_KINDS) for (const seed of [1, 2, 3, 4, 5]) {
    const clean = sp.throwStyle(kind, { seed }), duck = sp.throwStyle(kind, { seed, rough: bad });
    assert.ok((clean.spin * 360) / 60 < 37, `${kind} spins ${clean.spin}`);
    assert.ok(wander(clean) < 10, `${kind} clean ${wander(clean)}`);
    assert.ok(wander(duck) > 15 && wander(duck) < 45, `${kind} duck ${wander(duck)}`);
    assert.ok(duck.spin < clean.spin);
    assert.deepEqual(sp.flightPose(clean, vel, 0.7, 1.5), sp.flightPose(sp.throwStyle(kind, { seed }), vel, 0.7, 1.5));
    // Spin gathers before release and carries through it without a step.
    assert.ok(sp.turnRate(clean, -0.02) > 0 && Math.abs(sp.turned(clean, 1e-6) - sp.turned(clean, -1e-6)) < 1e-3);
  }
  const flip = sp.throwStyle("lob", { flip: true });
  assert.ok(f.angleBetween(sp.noseAt(flip, vel, 0.1, 0.6), sp.noseAt(flip, vel, 0.3, 0.6)) > 1.5, "a shovel goes end over end");
});

test("a settle keeps the speed the ball came in with and ends on its target", async () => {
  const { f, h } = await mods();
  const S = h.createSettle(), p = f.pose([0, 1, 0], [0, 0, 1]);
  const to = { at: [0, 0, 1], pose: p, size: 0.22 };
  S.start(0, { at: [0, 0, 1], pose: p, size: 0.3 }, to, { over: 0.15, vel: [0, 20, 0], give: 0.08 });
  const a = S.apply(0.005, to);
  assert.ok(a.at[1] > 0.01, "carries on past the hands");
  let most = 0;
  for (let t = 0; t < 0.15; t += 0.005) most = Math.max(most, S.apply(t, to).at[1]);
  assert.ok(most <= 0.0801, `gives ${most}`);
  assert.equal(S.apply(0.2, to), to);
  assert.equal(S.active, false);
});

test("a taken ball turns into the hold without a jump", async () => {
  const { f, h } = await mods();
  for (const keep of [0, 0.6, 1]) for (let i = 0; i < 12; i++) {
    const from = f.pose([0.2, 1, -0.3], f.turn([0, 0, 1], f.unit([0.2, 1, -0.3]), i * 0.55));
    const to = f.pose([Math.cos(i), Math.sin(i * 1.7), 0.6], [1, 0, 0.2]);
    const T = h.createTake();
    T.start(0, from, -30, { over: 0.22, wait: 0.05, keep });
    let prev = from, r;
    for (let t = 1 / 240; ; t += 1 / 240) {
      r = T.apply(t, to);
      assert.ok(axis(f, prev.nose, r.pose.nose) < 8, "nose");
      assert.ok(f.angleBetween(prev.lace, r.pose.lace) * DEG < 12, `lace ${keep} ${i} ${t}`);
      prev = r.pose;
      if (r.done) break;
    }
    assert.ok(axis(f, r.pose.nose, to.nose) < 0.01);
  }
});

test("size and bend helpers stay within bounds", async () => {
  const { f, h } = await mods();
  let seen = Infinity;
  for (let d = 0.4; d < 30; d += 0.1) {
    const px = h.eyesSize(0.145, 0.465, d) / d;
    assert.ok(px <= seen + 1e-9, "never swells on screen");
    seen = px;
  }
  assert.equal(h.floorSize(0.4, 5, 600, 12), 0.4);
  const far = h.floorSize(0.4, 200, 600, 12, 1.6);
  assert.ok(far > 0.5 && far <= 0.64);
  assert.ok(f.length(h.reachBend([0.2, 0, 0])) > 0.18);
  assert.ok(f.length(h.reachBend([0.7, 0, 0])) <= 0.6);
  assert.equal(f.length(h.reachBend([3, 0, 0])), 0);
  assert.equal(h.growShare(0, 1.5), 0);
  assert.equal(h.growShare(0.7, 1.5), 1);
  assert.equal(h.growShare(1.5, 1.5), 0);
  assert.ok(h.contestShare(0.2, 1) < 0.1 && h.contestShare(1, 0.2) > 0.7 && h.contestShare(3, 1.4) === 0);
  const [from, chest, to] = [[0, 5, 0.15], [0, 0.5, 1.4], [-0.45, 0.3, 1.4]];
  assert.ok(dist(h.eyesSnapPoint(from, chest, to, 0, 0.3), from) < 1e-9);
  assert.equal(h.eyesSnapPoint(from, chest, to, 0.5, 0.3)[0], 0, "straight back at first");
  assert.ok(dist(h.eyesSnapPoint(from, chest, to, 1, 0.3), to) < 1e-9);
});

test("loose balls bounce, come to rest on the turf and repeat exactly", async () => {
  const { f, l } = await mods();
  for (const why of [...Object.keys(l.KNOCKS), "overthrown"]) {
    const args = { at: [26, 50, 1.5], vel: [3, 20, -4], why, from: f.pose([0.1, 1, -0.2], [0, 0, 1]), rate: -30, size: 0.31, seed: 7, bounds: [-6, 59, -14, 114] };
    const a = l.looseRun(args), b = l.looseRun(args);
    assert.deepEqual(a.rest, b.rest);
    assert.ok(a.hits >= 1 && a.end < 4.4, `${why} ends at ${a.end}`);
    let prev = a.at(0);
    for (let t = 0; t <= a.end; t += DT) {
      const q = a.at(t);
      assert.ok(q.at[2] >= l.restHeight(q.pose.nose, 0.31) - 0.03, `${why} under the turf`);
      assert.ok(dist(q.at, prev.at) < 0.6, `${why} jumps`);
      prev = q;
    }
    const end = a.at(10);
    assert.ok(Math.abs(end.pose.nose[2]) < 0.05 && Math.abs(end.at[2] - l.restHeight(end.pose.nose, 0.31)) < 0.01, `${why} lies flat`);
    assert.equal(a.at(0.02).loose, l.isKnock(why) && l.KNOCKS[why].hold === 0);
  }
  const near = l.looseRun({ at: [26, 50, 1.5], vel: [0, 22, -3], why: "tipped", seed: 3, toward: [26, 52], slack: 2 });
  assert.ok(Math.hypot(near.rest[0] - 26, near.rest[1] - 52) < 2.6);
  const wall = l.looseRun({ at: [26, 50, 1.5], vel: [15, 15, -3], why: "overthrown", seed: 3, bounds: [16, 36, 40, 60, 10] });
  assert.ok(Math.hypot(wall.rest[0] - 26, wall.rest[1] - 50) <= 10.01, "stays inside a rounded wall");
});

test("the snap flies from the center into the quarterback's hands on time", async () => {
  const { game } = await mods();
  for (const eyes of [false, true]) for (const under of [false, true]) {
    const R = rig({ eyes, under });
    R.snap();
    const T = game.snapDuration(R.s);
    let o = R.step(DT / 2);
    assert.equal(o.stage, "snap");
    assert.ok(o.snapping);
    let prev = o;
    while (R.s.t + DT / 2 < T - 1e-9) {
      o = R.step(DT / 2);
      assert.ok(dist(o.at, prev.at) < 0.3, "no jump on the way");
      prev = o;
    }
    assert.ok(dist(o.at, R.qbHand()) < 0.25, `arrives ${dist(o.at, R.qbHand())}`);
    o = R.run(0.4);
    assert.equal(o.stage, "hold:o_QB");
    assert.ok(dist(o.at, R.qbHand()) < 1e-9, "sits on the socket");
    assert.ok(Math.abs(o.size - (eyes ? M.Z.eyesLength() : M.Z.heldLength(1.1))) < 1e-9);
  }
});

test("under center with the quarterback hidden the snap leaves through the bottom of the view", async () => {
  const { f } = await mods();
  const R = rig({ eyes: true, under: true, cam: [26, 28.2, 1.8] });
  R.hide.add("o_QB");
  R.snap();
  const seen = [];
  let o;
  while ((o = R.step())) seen.push(o);
  assert.ok(seen.length > 8);
  for (let i = 1; i < seen.length; i++) assert.ok(f.angleBetween(seen[i].pose.lace, seen[i - 1].pose.lace) * DEG < 30);
  const height = (p) => { const d = f.sub(p, R.view.at); return f.dot(d, R.view.u) / f.dot(d, R.view.f) / R.view.half; };
  assert.ok(seen.some((q) => height(q.at) > -1), "in the picture");
  assert.ok(height(seen[seen.length - 1].at) < -1, "gone below it");
  R.hide.clear();
  o = R.step();
  assert.ok(height(o.at) < -1, "comes back up from under the picture");
  o = R.run(0.2);
  assert.ok(dist(o.at, R.qbHand()) < 1e-9);
});

test("a throw waits in the hand, flies its arc and settles into the catch", async () => {
  const { f, motion } = await mods();
  for (const eyes of [false, true]) {
    const R = rig({ eyes, cam: eyes ? null : [27, 41, 3] });
    R.snap(); R.run(0.8);
    const b = R.throw(1.2), lag = motion.releaseLag(b);
    let o = R.step();
    assert.equal(o.stage, "wind");
    assert.ok(o.flying && dist(o.at, R.qbHand()) < 1e-9);
    while (R.s.t - b.releaseT < lag) o = R.step();
    assert.equal(o.stage, "fly");
    assert.ok(Math.abs(o.rate) > 20 && o.smear > 0, "spinning as it leaves");
    o = R.run(0.5);
    assert.ok(o.trail && o.trail.strength > 0 && o.trail.at(0).every(Number.isFinite));
    assert.ok(o.size > 0.31 * 0.9);
    // A held frame holds still.
    const held = R.step(0);
    assert.deepEqual([held.at, held.pose, held.size, held.smear], [o.at, o.pose, o.size, o.smear]);
    while (R.s.t - b.releaseT < b.T - DT - 1e-9) o = R.step();
    const end = [32.3, 45, 1.6];
    assert.ok(dist(o.at, end) < 0.45, `near the hands: ${dist(o.at, end)}`);
    if (!eyes) assert.ok(o.size < M.Z.heldLength(1.1) * 1.1, "back down to held size");
    R.catch();
    let prev = o;
    for (let i = 0; i < 30; i++) {
      o = R.step();
      assert.ok(dist(o.at, prev.at) < 0.45 && axis(f, o.pose.nose, prev.pose.nose) < 25);
      prev = o;
    }
    assert.equal(o.stage, "hold:o_X");
    assert.ok(dist(o.at, end) < 1e-9 && Math.abs(o.size - M.Z.heldLength(1.1)) < 1e-9);
  }
});

test("the flight bends toward reaching hands whatever the outcome", async () => {
  await mods();
  const last = (o, after, what = "at") => {
    const R = rig(o);
    R.snap(); R.run(0.6);
    const b = R.throw(1.2);
    let out;
    while (R.s.t - b.releaseT < b.T - 1e-9) out = R.step();
    after(R); R.step();
    return out[what];
  };
  const off = [0.4, 0, 0];
  const caught = last({ handsOff: off }, (R) => R.catch()), dropped = last({ handsOff: off }, (R) => R.miss("dropped"));
  assert.deepEqual(caught, dropped);
  assert.ok(caught[0] > 32.25);
  assert.ok(Math.abs(last({ handsOff: off, reach: false }, (R) => R.catch())[0] - 32) < 1e-6);
  const shared = last({ handsOff: off, rival: [-0.4, 0, 0] }, (R) => R.catch());
  assert.ok(Math.abs(shared[0] - 32) < 0.15, `between two men going for it: ${shared[0]}`);
  const R = rig({ handsOff: off, rival: [-0.4, 0, 0] });
  R.ctx.unseen = () => true;
  R.snap(); R.run(0.6);
  const b = R.throw(1.2);
  let out;
  while (R.s.t - b.releaseT < b.T - 1e-9) out = R.step();
  assert.deepEqual(out.at, caught, "a defender out of sight changes nothing");
  // From far off it keeps more of its size into the hands.
  assert.ok(last({ cam: [0, -20, 20] }, (R) => R.catch(), "size") > M.Z.heldLength(1.1) * 1.1);
  // With nobody near where it comes down it stays at flying size.
  const W = rig();
  W.snap(); W.run(0.6);
  const c = W.throw(1.2, [40, 50]);
  while (W.s.t - c.releaseT < c.T - 1e-9) out = W.step();
  assert.ok(out.size > 0.31 * 1.05, `keeps ${out.size}`);
});

test("an incompletion carries on from where it was drawn and rests near the game's dead ball", async () => {
  const { f, motion } = await mods();
  for (const why of ["dropped", "tipped", "overthrown"]) {
    const R = rig();
    R.snap(); R.run(0.6);
    R.throw(1.2);
    let o = R.run(1.2);
    R.miss(why);
    const first = R.step();
    assert.ok(dist(first.at, o.at) < 0.5, `${why} jumps ${dist(first.at, o.at)}`);
    assert.equal(first.stage, why === "overthrown" ? "fall" : "loose");
    if (why === "overthrown") {
      assert.ok(dist(first.at, o.at) > 0.2, "an untouched ball keeps its pace");
      assert.ok(f.angleBetween(first.pose.lace, o.pose.lace) * DEG > 15, "and its spin");
    }
    o = R.run(4.5);
    assert.equal(o.stage, "loose");
    assert.ok(o.at[2] < 0.15);
    const ref = motion.deadBall(R.s, 6);
    assert.ok(Math.hypot(o.at[0] - ref.x, o.at[1] - ref.y) < 3.5, why);
  }
});

test("a stripped ball pops free and comes back; hidden balls stay hidden", async () => {
  await mods();
  const R = rig();
  R.snap(); R.run(0.8);
  R.s.phase = "dead"; R.s.result = { kind: "sack", fumble: true, by: "o_X" };
  assert.equal(R.step().stage, "fumble");
  const mid = R.run(0.4);
  assert.ok(mid.stage === "fumble" && dist(mid.at, R.qbHand()) > 0.3 && mid.at[2] < 0.2);
  assert.ok(dist(R.run(1).at, R.qbHand()) < 1e-9);

  const E = rig({ eyes: true });
  E.snap(); E.run(0.6);
  E.s.phase = "dead"; E.s.result = { kind: "sack" };
  assert.equal(E.step(), null);

  const X = rig();
  X.s.phase = "dead"; X.s.ball = { state: "dead", x: -999, y: -999, z: -10 };
  assert.equal(X.step(), null);
});

test("a staged spike goes down and bounces back up", async () => {
  await mods();
  const R = rig({ eyes: true, under: true, cam: [26, 28, 1.7] });
  R.ctx.replay = true;
  R.hide.add("o_QB");
  R.s.incompleteTail = { T: 1, from: { x: 0, y: 0 }, target: { x: 5, y: 5 }, vz0: 5, releaseT: 1, missT: 2, missTapeT: 2, x: 5, y: 5, z: 1, duration: 1 };
  R.snap();
  assert.equal(R.run(0.15).stage, "snap");
  Object.assign(R.s.ball, { state: "air", x: 26, y: 29.4, z: 1.25 });
  let o;
  for (let i = 0; i < 9; i++) { R.s.ball.z = 1.25 - (1.11 * i) / 9.6; o = R.step(); assert.equal(o.stage, "spike"); }
  Object.assign(R.s.ball, { state: "dead", x: 26.3, y: 29.9, z: 0.14 });
  let top = 0;
  for (let i = 0; i < 20; i++) { o = R.step(); assert.equal(o.stage, "loose"); top = Math.max(top, o.at[2]); }
  assert.ok(top > 0.5 && Math.abs(o.at[0] - 26) < 4);
});

test("joining a throw partway or rewinding draws it at once", async () => {
  await mods();
  const R = rig();
  R.s.phase = "live"; R.s.t = 1;
  const b = R.throw(1.5);
  R.s.t = 1.7;
  let o = R.step();
  assert.equal(o.stage, "fly");
  R.run(0.3);
  R.s.t = b.releaseT + 0.4;
  o = R.step(DT, { rewound: true, cut: true, dt: 0 });
  assert.equal(o.stage, "fly");
  assert.ok(o.at[1] < 32);
});
