"use strict";

// The under-center snap in the new renderer (qb/gfx/football/snap-*.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", file)).href);
const DT = 1 / 60, DEG = 180 / Math.PI;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

let M;
async function mods() {
  if (M) return M;
  const [f, h, B, E, game, Z] = await Promise.all(["gfx/football/flight.js", "gfx/football/handling.js", "gfx/anim/ball.js", "gfx/football/snap-eyes.js", "js/gameday/ball.js", "gfx/football/ball-size.js"].map(load));
  return (M = { f, h, B, E, game, Z });
}

function rig({ eyes = true, hide = true, yaw = 0, pitch = -0.15, fov = 78, layer = null, scale = 1, ballScale = 1, staged = false } = {}) {
  const { f, h, B } = M;
  const qb = { id: "o_QB", side: "O", x: 26, y: 29.1, vx: 0, vy: 0, facing: Math.PI / 2 };
  const s = { phase: "presnap", t: 0, los: 30, ballX: 26, formation: "iPro", qb, offense: [qb], defense: [], byId: { o_QB: qb }, ball: { state: "held", x: 26, y: 30, z: 0.1 }, carrier: null, result: null, throwInfo: null };
  const motion = B.createBallMotion();
  const half = Math.tan((fov * Math.PI) / 360);
  const at = eyes ? [26, 28.15, 1.72] : [20, 27, 2];
  const fwd = eyes ? [-Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch)] : f.unit(f.sub([26, 29.5, 1], at));
  const view = { at, ...h.viewFrame(fwd), half, perYard: 720 / (2 * half), pxH: 720 };
  const size = eyes ? M.Z.eyesLength() : M.Z.heldLength(ballScale, scale);
  const R = { s, qb, view, size, hide, cut: true, tape: null };
  R.hand = () => (eyes ? [26.1, 28.7, 1.35] : [qb.x + 0.1, qb.y + 0.1, 0.8 * scale]);
  R.step = (dt = DT, o = {}) => {
    if (s.phase !== "presnap") s.t += dt;
    const c = R.hand(), info = new Map(), men = [];
    if (!R.hide) {
      info.set(qb.id, { ball: c, hands: [[c[0] - 0.08, c[1], c[2]], [c[0] + 0.08, c[1], c[2]]], ballPose: f.pose([-0.5, 0.6, 0.6], [0.2, -0.8, 0.5]), ballSize: size, kind: "pocket" });
      men.push({ id: qb.id, layer, grip: { on: 1 } });
    }
    const frame = { state: s, scale, ballScale, eyes: eyes ? qb.id : undefined };
    const d = { play: s, ctx: { deadFor: 0, replay: staged, huddle: false }, info, holder: qb, lead: 0, dt: R.cut ? 0 : dt, cut: R.cut, rewound: false, tape: R.tape, shift: dt, loose: false, list: [{ p: qb, x: qb.x, y: qb.y }], men, ...o };
    R.cut = false;
    const out = motion.step(frame, d, view);
    if (out) {
      assert.ok([...out.at, ...out.pose.nose, ...out.pose.lace, out.size].every(Number.isFinite));
      assert.ok(Math.abs(f.dot(out.pose.nose, out.pose.lace)) < 1e-6);
    }
    return out;
  };
  R.run = (secs, dt = DT) => { let o; for (let i = 0; i < Math.round(secs / dt); i++) o = R.step(dt); return o; };
  R.snap = () => { R.run(0.1); s.phase = "live"; s.t = 0; };
  R.see = (p) => M.E.inView(view, p);
  R.all = (dt = DT) => { const seen = []; let o; R.snap(); while ((o = R.step(dt)) && seen.length < 500) seen.push({ ...o, t: s.t, v: R.see(o.at) }); return seen; };
  return R;
}
const axis = (a, b) => { const x = M.f.angleBetween(a, b) * DEG; return Math.min(x, 180 - x); };

test("with the body hidden the snap stays in the lower picture, then leaves under it", async () => {
  const { E, f } = await mods();
  const seen = rig().all();
  const shown = seen.filter((q) => q.v[1] > -1 && q.t > 0.07);
  assert.ok(shown.length * DT > 0.22, `shown ${shown.length * DT}`);
  assert.ok(seen.every((q) => q.v[1] < -0.4), "below the defense");
  assert.ok(seen[seen.length - 1].v[1] < -1.1);
  assert.ok(seen[seen.length - 1].t < E.HIDDEN_SNAP && E.HIDDEN_SNAP <= 0.4);
  for (let i = 1; i < seen.length; i++) {
    assert.ok(f.angleBetween(seen[i].pose.lace, seen[i - 1].pose.lace) * DEG < 30);
    assert.ok(dist(seen[i].at, seen[i - 1].at) < 0.35);
  }
  // Grows on screen on the way in.
  const big = (q) => q.size / q.v[2];
  assert.ok(big(seen[12]) > 1.3 * big(seen[4]));
});

test("the hidden snap holds up on phones, looking aside or down, and at any frame rate", async () => {
  await mods();
  for (const o of [{ fov: 98, pitch: -0.2 }, { yaw: 0.8 }, { yaw: -1.2 }, { pitch: -0.43 }, { pitch: 0.1 }, { ballScale: 2.2 }]) {
    const seen = rig(o).all();
    assert.ok(seen.some((q) => Math.abs(q.v[1]) < 0.95 && Math.abs(q.v[0]) < 1.6), JSON.stringify(o));
    assert.ok(seen[seen.length - 1].v[1] < -1, JSON.stringify(o));
  }
  for (const fps of [20, 30, 144, 240]) {
    const seen = rig().all(1 / fps);
    assert.ok(seen.length >= 7 && seen.every((q) => q.stage === "snap" && q.snapping));
  }
  const R = rig(); R.snap();
  const a = R.run(0.15), b = R.step(0);
  assert.deepEqual(a.at, b.at); assert.deepEqual(a.pose, b.pose);
  assert.deepEqual(rig().all()[9].at, rig().all()[9].at);
});

test("a staged snap is short, and still in view when a spike takes it", async () => {
  await mods();
  const R = rig({ staged: true }); R.snap(); R.s.ball.z = 1.25;
  const o = R.run(0.15);
  assert.equal(o.stage, "snap");
  assert.ok(R.see(o.at)[1] > -0.9);
  assert.equal(R.step(), null);
  // A kneel takes it out under the picture.
  const K = rig({ staged: true }); K.s.ball.z = 1.2;
  const seen = K.all(1 / 120);
  assert.ok(seen[seen.length - 1].t < 0.16 && seen[seen.length - 1].v[1] < -1);
});

test("a body coming back mid-snap takes the ball on into the hands", async () => {
  await mods();
  for (const layer of [null, "eyes"]) for (const at of [0.05, 0.1, 0.2, 0.3]) {
    const R = rig({ layer }); R.snap();
    if (layer && at > 0.14) R.hand = () => [26.1, 28.5, 1.05];
    let prev = R.run(at);
    R.hide = false;
    for (let i = 0; i < 14; i++) {
      const o = R.step();
      assert.ok(dist(o.at, prev.at) < 0.3, `${layer} ${at} ${i} ${dist(o.at, prev.at)}`);
      assert.ok(axis(o.pose.nose, prev.pose.nose) < 25, `${layer} ${at} ${i}`);
      prev = o;
    }
    assert.equal(prev.stage, "hold:o_QB");
    assert.ok(dist(prev.at, R.hand()) < 1e-9 && Math.abs(prev.size - R.size) < 1e-9);
  }
});

test("just after the snap a body with its hands in view brings the ball up into them", async () => {
  await mods();
  const R = rig(); R.all(); R.run(0.1);
  R.hide = false;
  let o = R.step();
  assert.ok(R.see(o.at)[1] < -1, "from under the picture");
  o = R.run(0.2);
  assert.ok(dist(o.at, R.hand()) < 1e-9);
  // Hands under the picture, or long after, have it at once.
  const L = rig({ layer: "eyes" }); L.hand = () => [26.1, 28.5, 1.05]; L.all(); L.run(0.1); L.hide = false;
  assert.ok(dist(L.step().at, L.hand()) < 1e-9);
  const W = rig(); W.all(); W.run(0.8); W.hide = false;
  assert.ok(dist(W.step().at, W.hand()) < 1e-9);
});

test("the drawn exchange arrives on time, outside and into framed hands", async () => {
  const { game } = await mods();
  for (const o of [{ eyes: false }, { eyes: false, scale: 1.75, ballScale: 2.2 }, { layer: "eyes" }]) {
    const R = rig({ ...o, hide: false }); R.snap();
    const T = game.snapDuration(R.s);
    let q = R.step(1 / 120);
    while (R.s.t + 1 / 120 < T - 1e-9) q = R.step(1 / 120);
    assert.equal(q.stage, "snap");
    assert.ok(dist(q.at, R.hand()) < 0.15 * (o.scale || 1));
    if (o.layer) assert.ok(axis(q.pose.nose, M.f.unit([-0.5, 0.6, 0.6])) < 3, "lands in the hold");
    q = R.run(0.3);
    assert.ok(dist(q.at, R.hand()) < 1e-9);
  }
});

test("cutting into the middle of the hidden snap draws it where it would be", async () => {
  await mods();
  const R = rig(); R.snap(); const a = R.run(0.2);
  const J = rig(); J.s.phase = "live"; J.s.t = R.s.t;
  const b = J.step(0);
  assert.equal(b.stage, "snap");
  assert.ok(dist(a.at, b.at) < 0.05);
});
