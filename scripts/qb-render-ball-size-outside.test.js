"use strict";

// How large the football is drawn in the hands seen from outside, and how
// its size moves between hands and air in both views
// (qb/gfx/football/ball-size.js, ball-size-ease.js, qb/js/gameday/ball.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", file)).href);
const G = 10.73, DT = 1 / 60, TRUE = 0.31;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const near = (a, b, what, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} against ${b}`);
// The range the first-person held ball may be given, over true length.
const EYES = [0.8, 0.82, 0.84];

const M = {};
test.before(async () => {
  const files = { f: "gfx/football/flight.js", h: "gfx/football/handling.js", B: "gfx/anim/ball.js", Z: "gfx/football/ball-size.js", E: "gfx/football/ball-size-ease.js", game: "js/gameday/ball.js", motion: "js/gameday/motion.js", view: "fp/js/view.js", three: "js/gameday/vendor/three.module.min.js", engine: "js/sim/engine.js", knobs: "js/sim/knobs.js" };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
});

// Cameras: `half` is the tangent of half the view's height.
const CLOSE = { at: [33, 27, 2.2], half: 0.2, follow: true };
const FAR = { at: [28, 5, 22], half: 0.3 };
// Long lenses framed on the receiver, as in a replay: from behind the
// throw and from beyond the catch.
const CHASE = { at: [24, 12, 12], half: 0.1 };
const HEADON = { at: [33, 80, 8], half: 0.1 };

// A staged play drawn as First Person asks for it.
function rig({ eyes = false, eyesBall = M.Z.EYES_BALL, cam = CLOSE, scale = 1, ballScale = null, route = "slant", snapT = 0.45, under = false } = {}) {
  const { f, h, B, Z } = M;
  const qb = { id: "o_QB", side: "O", x: 26, y: under ? 29 : 25, vx: 0, vy: 0, facing: Math.PI / 2 };
  const wr = { id: "o_X", side: "O", x: 30, y: 47, vx: 0, vy: 0, facing: -Math.PI / 2, routeKey: route };
  const s = { phase: "presnap", t: 3, los: 30, ballX: 26, formation: under ? "iPro" : "gunTrips", clock: under ? null : { snap: snapT }, qb, offense: [qb, wr], defense: [], byId: { o_QB: qb, o_X: wr }, ball: { state: "held", x: 26, y: 30, z: 0.1 }, carrier: null, result: null, throwInfo: null };
  const motion = B.createBallMotion({ eyesBall });
  const half = eyes ? 0.65 : cam.half;
  const view = { at: eyes ? [qb.x, qb.y, 1.8] : cam.at.slice(), ...h.viewFrame([0, 1, -0.1]), half, perYard: 720 / (2 * half), pxH: 720 };
  const R = { s, qb, wr, view, frames: [], cut: true, deadFor: 0, spot: null };
  R.qbHand = () => (eyes ? [qb.x + 0.12, qb.y + 0.6, 1.5] : s.ball.state === "air" ? [qb.x + 0.3, qb.y, 2.2 * scale] : [qb.x + 0.15, qb.y + 0.4, 1.4 * scale]);
  R.step = (dt = DT, o = {}) => {
    const b = s.ball;
    if (s.phase === "dead") R.deadFor += dt;
    else if (s.phase !== "presnap") s.t += dt;
    if (b.state === "air") {
      const u = Math.min(1, (s.t - b.releaseT) / b.T), e = u * b.T;
      Object.assign(b, { x: b.from.x + (b.target.x - b.from.x) * u, y: b.from.y + (b.target.y - b.from.y) * u, z: 2.05 + b.vz0 * e - 0.5 * G * e * e });
    }
    const ballK = ballScale || M.view.flightScale(s) * scale;
    const body = (p, c, kind) => ({ ball: c, hands: [[c[0] - 0.1, c[1], c[2]], [c[0] + 0.1, c[1], c[2]]], ballPose: f.pose([0.3, 0.5, 0.8], [0, -1, 0.5]), ballSize: eyes && p === qb ? Z.eyesLength(ballK, eyesBall) : Z.heldLength(ballK, scale), kind });
    const info = new Map([[qb.id, body(qb, R.qbHand(), "pocket")], [wr.id, body(wr, R.spot || [wr.x, wr.y, 1.5 * scale], "catch")]]);
    if (!eyes && cam.follow) { const p = R.frames.length ? R.frames[R.frames.length - 1].at : [qb.x, qb.y, 1]; view.at = [p[0] + 7, p[1] - 3, 2.2]; }
    const frame = { state: s, scale, ballScale: ballK, eyes: eyes ? qb.id : undefined };
    const d = { play: s, ctx: { deadFor: R.deadFor, replay: false, huddle: false }, info, holder: s.carrier ? s.byId[s.carrier] : qb, lead: 0, dt: R.cut ? 0 : dt, cut: R.cut, rewound: false, tape: null, shift: dt, loose: s.phase === "dead", list: [qb, wr].map((p) => ({ p, x: p.x, y: p.y })), men: [], ...o };
    R.cut = false;
    const out = motion.step(frame, d, view);
    assert.ok(out && Number.isFinite(out.size) && out.size > 0, "a finite size");
    const q = { ...out, t: s.t, away: dist(out.at, view.at) };
    R.frames.push(q);
    return q;
  };
  R.run = (secs, dt = DT) => { let o; for (let i = 0; i < Math.round(secs / dt); i++) o = R.step(dt); return o; };
  R.snap = (dt = DT) => { R.run(0.1, dt); s.phase = "live"; s.t = 0; return R; };
  R.ready = (dt = DT) => { R.snap(dt); R.run(0.8, dt); return R; };
  R.throw = (T = 1.2, to = [30, 50]) => {
    [wr.x, wr.y] = to;
    s.phase = "air";
    s.throwInfo = { targetId: wr.id, t: s.t };
    s.ball = { state: "air", type: "bullet", from: { x: qb.x, y: qb.y }, aim: { x: to[0], y: to[1] }, target: { x: to[0], y: to[1] }, T, vz0: (1.5 - 2.05) / T + 0.5 * G * T, releaseT: s.t, releaseZ: 2.05, targetId: wr.id, error: { parts: [] } };
    return s.ball;
  };
  // Flies a throw to its end and returns its frames.
  R.fly = (T, to, dt = DT) => {
    const b = R.throw(T, to), from = R.frames.length - 1;
    while (s.t - b.releaseT < b.T - 1e-9) R.step(dt);
    return R.frames.slice(from);
  };
  R.catch = () => { s.phase = "yac"; s.carrier = wr.id; s.ball.state = "carried"; };
  return R;
}
// Largest change of size in one frame, as a share.
const worst = (F) => F.reduce((m, q, i) => (i ? Math.max(m, Math.abs(q.size / F[i - 1].size - 1)) : m), 0);
const peak = (F) => Math.max(...F.map((q) => q.size));
const oneWay = (F) => { const way = Math.sign(F[F.length - 1].size - F[0].size); return F.every((q, i) => !i || (q.size - F[i - 1].size) * way >= -1e-9); };

test("a held ball is true size beside the body; QB1's broadcast ball keeps its old size", () => {
  const { Z } = M;
  near(Z.heldLength(1, 1), TRUE * Z.HELD, "true size");
  for (const k of [1, 1.14, 1.75]) {
    near(Z.heldLength(k, k), TRUE * k * Z.HELD, `at ${k}`);
    near(Z.heldLength(1.7 * k, k), TRUE * 1.7 * k * 0.72, `QB1 at ${k}`);
    assert.ok(Z.broadcastBall(1.7 * k, k) && !Z.broadcastBall(1.5 * k, k) && !Z.broadcastBall(k, k));
  }
});

test("close up outside the ball keeps one size from the snap through the catch", () => {
  for (const under of [false, true]) {
    const R = rig({ under }).ready();
    R.fly(1.2, [30, 50]);
    R.catch(); R.run(0.5);
    for (const q of R.frames) near(q.size, M.Z.heldLength(), `${q.stage} at ${q.t.toFixed(2)}`);
  }
});

test("far off a thrown ball still grows to be followed, and gently", () => {
  const R = rig({ cam: FAR }).ready(), F = R.fly(1.3, [30, 52]);
  assert.ok(peak(F) > TRUE * 1.4, `peaks at ${peak(F) / TRUE}`);
  assert.ok(worst(F) < 0.035, `steps ${worst(F)} a frame`);
  const out = F.filter((q) => q.stage === "fly");
  assert.ok(out[2].size < TRUE * 1.03, "leaves the hand at held size");
  R.catch();
  const from = R.frames.length - 1;
  near(R.run(0.8).size, M.Z.heldLength(), "settled in the hands");
  assert.ok(worst(R.frames.slice(from)) < 0.035);
});

test("a replay shot framed on the receiver shows a true-size ball all the way in", () => {
  for (const cam of [CHASE, HEADON]) {
    const R = rig({ cam }).ready(), F = R.fly(1.0, [30, 50]);
    near(peak(F), M.Z.heldLength(), "true size through the flight");
    R.catch();
    near(R.run(0.1).size, M.Z.heldLength(), "and in the hands");
  }
  // Cut to from a wide shot partway through the flight.
  const R = rig({ cam: FAR }).ready();
  R.throw(1.2, [30, 50]);
  assert.ok(R.run(0.6).size > TRUE * 1.3);
  Object.assign(R.view, { at: CHASE.at.slice(), half: CHASE.half, perYard: 720 / (2 * CHASE.half) });
  R.cut = true;
  near(R.step().size, M.Z.heldLength(), "true size after the cut");
});

test("shovels and very short throws stay near true size from any camera", () => {
  for (const cam of [CLOSE, FAR]) {
    const S = rig({ cam, route: "shovel" }).ready(), F = S.fly(0.4, [28, 30]);
    assert.ok(M.motion.isFlip(S.s));
    near(peak(F), M.Z.heldLength(), "shovel");
    const T = rig({ cam }).ready(), H = T.fly(0.3, [28, 28.5]);
    near(peak(H), M.Z.heldLength(), "short throw");
  }
});

test("a shotgun snap into the eyes keeps its size on the way and takes up the held size late", () => {
  for (const eyesBall of EYES) {
    const R = rig({ eyes: true, eyesBall }).snap();
    const from = R.frames.length - 1;
    R.run(0.6);
    const F = R.frames.slice(from), S = F.filter((q) => q.stage === "snap");
    assert.ok(S.length > 20);
    assert.ok(oneWay(F), "one way only");
    assert.ok(worst(F) < 0.04, `steps ${worst(F)} a frame`);
    near(F[F.length - 1].size, TRUE * eyesBall, "held size");
    const done = (q) => Math.log(q.size / F[0].size) / Math.log((TRUE * eyesBall) / F[0].size);
    assert.ok(done(S[Math.floor(S.length / 2)]) < 0.15, "keeps its size over the first half");
    // On screen it grows all the way in, with no stall.
    for (let i = 1; i < S.length; i++) assert.ok(S[i].size / S[i].away > S[i - 1].size / S[i - 1].away, `stalls at ${S[i].t}`);
  }
});

test("thrown from the eyes the ball grows slowly as it recedes and is full size far off", () => {
  for (const eyesBall of EYES) {
    const R = rig({ eyes: true, eyesBall }).ready(), F = R.fly(1.3, [30, 55]);
    const out = F.filter((q) => q.stage === "fly"), t0 = out[0].t;
    assert.ok(worst(F) < 0.055, `steps ${worst(F)} a frame`);
    assert.ok(out.find((q) => q.t - t0 >= 0.03).size < TRUE * eyesBall * 1.02, "leaves at held size");
    assert.ok(out.find((q) => q.t - t0 >= 0.1).size < TRUE * 1.05, "not swollen just out of the hand");
    assert.ok(peak(F) > TRUE * 1.45, `peaks at ${peak(F) / TRUE}`);
    for (let i = 1; i < out.length; i++) assert.ok(out[i].size / out[i].away <= (out[i - 1].size / out[i - 1].away) * 1.001, "never swells on screen");
  }
});

test("from the eyes a shovel or short throw goes straight to the catcher's size", () => {
  for (const eyesBall of EYES) for (const [route, T] of [["shovel", 0.3], ["slant", 0.4]]) {
    const R = rig({ eyes: true, eyesBall, route }).ready(), F = R.fly(T, route === "shovel" ? [28, 30] : [28, 29]);
    const out = F.filter((q) => q.stage === "fly");
    if (route !== "shovel") near(out[out.length - 1].size, M.Z.heldLength(), `${route} arrives at the catcher's size`, 0.006);
    for (let i = 1; i < out.length; i++) assert.ok(out[i].size / out[i].away <= out[i - 1].size / out[i - 1].away, `${route} never swells on screen`);
    R.catch();
    near(R.run(0.6).size, M.Z.heldLength(), `${route} settles at the catcher's size`);
    const all = R.frames.slice(R.frames.indexOf(F[0]));
    assert.ok(oneWay(all), `${route} swells`);
    assert.ok(peak(all) <= M.Z.heldLength() + 1e-9);
    assert.ok(worst(all) < 0.035, `${route} steps ${worst(all)}`);
  }
});

test("a shovel from the eyes keeps its held size out of the hand and grows late", () => {
  for (const eyesBall of EYES) for (const [T, to] of [[0.25, [27, 29]], [0.4, [29, 30]]]) {
    const R = rig({ eyes: true, eyesBall, route: "shovel" }).ready(), F = R.fly(T, to);
    const out = F.filter((q) => q.stage === "fly"), s0 = TRUE * eyesBall, s1 = M.Z.heldLength();
    const done = (u) => Math.log(out[Math.floor(u * (out.length - 1))].size / s0) / Math.log(s1 / s0);
    near(done(0.3), 0, "held size at first", 1e-6);
    assert.ok(done(0.6) < 0.2, `only ${done(0.6)} of the way by mid-flight`);
    assert.ok(done(1) > 0.3 && done(1) < 0.6, `the rest is left to the catch: ${done(1)}`);
    R.catch();
    near(R.run(0.6).size, s1, "settled in the hands");
    const all = R.frames.slice(R.frames.indexOf(F[0]));
    assert.ok(oneWay(all), "one way only");
    assert.ok(worst(all) < 0.025, `steps ${worst(all)}`);
  }
});

test("a shovel let go ahead of its arc recedes at once, between the same two points", () => {
  const arc = M.f.ballistic({ from: [26, 25, 1], to: [27, 29, 1.2], T: 0.27, vz0: 2.2 });
  const offset = [0.2, 1, 0.3], over = 0.6 * arc.T, was = M.f.drawnPath(arc, { offset, over }), now = M.E.leadOn(was, arc, offset, over);
  const eye = [26, 25.2, 1.8];
  assert.ok(dist(now.at(0), was.at(0)) < 1e-9 && dist(now.at(arc.T), was.at(arc.T)) < 1e-9, "same release and catch");
  assert.ok(dist(now.at(0.3 * arc.T), eye) > dist(was.at(0.3 * arc.T), eye) * 1.1, "further out early on");
  const n = 54, h = arc.T / n;
  for (let i = 1; i <= n; i++) {
    const a = now.at((i - 1) * h), b = now.at(i * h), v = now.vel((i - 0.5) * h);
    assert.ok(b[1] > a[1], "always onward");
    assert.ok(dist(b, eye) >= dist(was.at(i * h), eye) - 1e-9, "never nearer the eye");
    assert.ok(Math.abs((b[1] - a[1]) / h - v[1]) < 0.5, "speed matches the path");
  }
  // A hand behind the arc is left as it was.
  const back = [0, -0.5, 0.3], p = M.f.drawnPath(arc, { offset: back, over });
  assert.equal(M.E.leadOn(p, arc, back, over), p);
});

test("a dump-off from the eyes adds no size while it is not receding", () => {
  for (const eyesBall of EYES) {
    const R = rig({ eyes: true, eyesBall }).ready();
    // Let go well ahead of where the arc starts, so the path first comes back.
    const hand = [R.qb.x, R.qb.y + 1.3, 2.05];
    R.qbHand = () => hand;
    R.run(0.3);
    const F = R.fly(0.2, [26, 27.5]), out = F.filter((q) => q.stage === "fly");
    assert.ok(out.length > 5);
    near(out[1].size, TRUE * eyesBall, "holds its size until it recedes");
    for (let i = 1; i < out.length; i++) {
      assert.ok(out[i].away >= out[0].away - 1e-6, "never nearer the eye than at release");
      assert.ok(out[i].size / out[i].away <= (out[i - 1].size / out[i - 1].away) * 1.005, `swells on screen at ${out[i].t}`);
    }
    assert.ok(out[out.length - 1].size < M.Z.heldLength() * 0.97, "part of the change is left to the catch");
    R.catch();
    near(R.run(0.6).size, M.Z.heldLength(), "settled in the hands");
    assert.ok(worst(R.frames.slice(R.frames.indexOf(F[0]))) < 0.04, "gentle");
  }
});

test("throws of 8 to 14 yards are still helped in flight, from the eyes and far off", () => {
  for (const [T, far] of [[0.45, 8], [0.52, 10], [0.6, 14]]) {
    const to = [26, 25 + far];
    const E = rig({ eyes: true }).ready().fly(T, to);
    assert.ok(peak(E) > TRUE * (far < 10 ? 1.12 : 1.25), `${far} yd from the eyes peaks at ${peak(E) / TRUE}`);
    assert.ok(worst(E) < 0.07, `${far} yd from the eyes steps ${worst(E)}`);
    const out = E.filter((q) => q.stage === "fly");
    for (let i = 1; i < out.length; i++) assert.ok(out[i].size / out[i].away <= (out[i - 1].size / out[i - 1].away) * 1.001, "never swells on screen");
    const O = rig({ cam: FAR }).ready().fly(T, to);
    assert.ok(peak(O) > TRUE * (far < 10 ? 1.2 : 1.3), `${far} yd far off peaks at ${peak(O) / TRUE}`);
    assert.ok(worst(O) < 0.06, `${far} yd far off steps ${worst(O)}`);
    near(peak(rig({ cam: CHASE }).ready().fly(T, to)), M.Z.heldLength(), "true size in a close shot");
  }
});

test("a handoff out of the eyes changes size slowly", () => {
  for (const eyesBall of EYES) {
    const R = rig({ eyes: true, eyesBall }).ready(), from = R.frames.length - 1;
    R.spot = [26.6, 25.9, 1.3];
    R.catch();
    const mid = R.run(0.2);
    assert.ok(mid.size < M.Z.heldLength() * 0.99, "still on its way after 0.2 s");
    near(R.run(0.7).size, M.Z.heldLength(), "arrived");
    assert.ok(worst(R.frames.slice(from)) < 0.015);
  }
});

test("sizes hold on a held frame, agree across frame rates and survive a cut into the flight", () => {
  for (const o of [{ cam: FAR }, { eyes: true }]) {
    const at = (dt) => { const R = rig(o).ready(dt); R.throw(1.4, [30, 52]); return R.run(0.5, dt).size; };
    const a = at(1 / 60);
    for (const dt of [1 / 20, 1 / 120, 1 / 240]) assert.ok(Math.abs(at(dt) / a - 1) < 0.03, `${at(dt)} at ${dt} against ${a}`);
    const R = rig(o).ready();
    R.throw(1.4, [30, 52]);
    const q = R.run(0.5);
    near(R.step(0).size, q.size, "held frame", 1e-12);
    const J = rig(o);
    J.s.phase = "live"; J.s.t = R.s.ball.releaseT;
    J.throw(1.4, [30, 52]); J.s.t = R.s.t;
    const j = J.step(0);
    assert.equal(j.stage, "fly");
    assert.ok(Math.abs(j.size / q.size - 1) < 0.05, `cut in at ${j.size} against ${q.size}`);
  }
});

test("a missed ball seen from the eyes eases to its resting size", () => {
  const R = rig({ eyes: true }).ready();
  R.fly(1.0, [30, 45]);
  R.s.phase = "dead"; R.s.ball.state = "dead"; R.s.result = { kind: "incomplete", why: "dropped" };
  const from = R.frames.length - 1;
  R.run(1.2);
  assert.ok(worst(R.frames.slice(from)) < 0.03);
  near(M.E.eyesLoose(1, 3), TRUE, "close by");
});

test("QB1's live ball grows and settles as it always did", () => {
  for (const scale of [1.14, 1.75]) {
    const k = 1.7 * scale, R = rig({ cam: FAR, scale, ballScale: k }).ready();
    const held = TRUE * k * 0.72;
    near(R.frames[R.frames.length - 1].size, held, "held");
    const b = R.throw(1.2, [30, 50]), lag = M.motion.releaseLag(b);
    R.run(lag + 0.15);
    const q = R.frames[R.frames.length - 1], g = M.h.growShare(q.t - b.releaseT - lag, b.T - lag);
    near(q.size, held + (TRUE * k - held) * g, "growing", 1e-6);
  }
});

test("the standard renderer holds a true-size ball and leaves QB1's alone", () => {
  const { game, three, engine, knobs, Z } = M;
  near(game.heldShare(1), Z.HELD, "held");
  near(game.heldShare(1, true), Z.HELD, "carried");
  for (const k of [1, 1.14, 1.3, 1.75]) {
    near(game.heldShare(1.7 * k), 0.65, `QB1 at ${k}`);
    near(game.heldShare(1.7 * k, true), 0.72, `QB1 carried at ${k}`);
  }
  const s = engine.createSnap({ seed: 11, knobs: knobs.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunTrips", concept: "drive", kill: "verts", coverage: "cover3" });
  const ball = game.createBall((o) => new three.MeshStandardMaterial(o)), mesh = ball.group.children[0];
  const cam = new three.PerspectiveCamera(40, 1.6, 0.1, 900);
  cam.position.set(26, 15, 14);
  const draw = () => {
    const air = s.ball.state === "air", who = M.motion.ballHolder(s), at = [who.x + 0.2, who.y + 0.2, 1.5];
    ball.update(s, at, M.view.flightScale(s), cam, 1.2, 0, 0, air ? [s.qb.x, s.qb.y, 2.1] : null, { qbHeld: who === s.qb });
    assert.ok(Number.isFinite(mesh.scale.x));
    return mesh.scale.x;
  };
  engine.command(s, { type: "snap" });
  for (let i = 0; i < 90; i++) { engine.step(s); near(draw(), TRUE * Z.HELD, "snap and hold"); }
  assert.ok(engine.command(s, { type: "throw", id: s.reads[0].id, throwType: "lob" }));
  let top = 0, prev = mesh.scale.x, after = 0;
  for (let i = 0; i < 400 && after < 30; i++) {
    engine.step(s);
    const v = draw();
    assert.ok(Math.abs(v / prev - 1) < 0.06, `steps from ${prev} to ${v}`);
    top = Math.max(top, v); prev = v;
    if (s.ball.state !== "air" && s.ball.state !== "held") after++;
  }
  assert.ok(top > TRUE * 1.3, "grows in flight");
  near(prev, TRUE * Z.HELD, "true size again", 0.002);
});
