"use strict";

// The quarterback's hold and the ball drawn in it through whole snaps
// (qb/gfx/anim/layers/eyes.js, qb/gfx/anim/ball.js, qb/gfx/football/hands.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const DT = 1 / 60, PITCH = -0.07, FOV = 66, HALF = Math.tan((FOV * Math.PI) / 360);
let M, builds, clips, theme;

test.before(async () => {
  const files = { core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js", lib: "gfx/anim/locomotion/library.js",
    E: "js/sim/engine.js", knobs: "js/sim/knobs.js", free: "js/sim/free-scramble.js", ball: "js/gameday/ball.js", motion: "js/gameday/motion.js",
    drawn: "gfx/anim/ball.js", handling: "gfx/football/handling.js", vec: "gfx/anim/vec.js", poses: "gfx/anim/layers/eyes/poses.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, file]) => [k, await load(file)])));
  builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "eyes", kickoff: "day", weather: { kind: "clear" } });
  clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
});

const angle = (a, b) => (Math.acos(Math.max(-1, Math.min(1, M.vec.dot(M.vec.norm(a), M.vec.norm(b))))) * 180) / Math.PI;

// A snap seen from his eyes, or from the sideline, with the drawn ball.
function watch({ formation = "gunDoubles", concept = "curlFlat", outside = false } = {}) {
  const E = M.E;
  const s = E.createSnap({ seed: 11, knobs: M.knobs.KNOBS, los: 40, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation, concept, kill: "smash", coverage: "cover3", auto: true, protectionCalls: true, scramble: true, fullCall: true, freeScramble: true, playerEyes: true });
  E.command(s, { type: "set" });
  for (const d of s.defense) d.down = 99;
  const core = M.core.createCore({ clips, theme, builds, layers: ["eyes"] }), motion = M.drawn.createBallMotion();
  const hide = new Set([...s.offense, ...s.defense].filter((p) => p !== s.qb).map((p) => p.id));
  const fwd = outside ? M.vec.norm([1, 0, -0.2]) : [0, Math.cos(PITCH), Math.sin(PITCH)];
  const c = { s, hide, now: 1, eye: [s.qb.x, s.qb.y, 1.8], first: true, n: 0 };
  c.step = (extra = {}) => {
    if (s.phase === "presnap" && c.n++ % 27 === 3) E.command(s, { type: "hut" });
    E.step(s, E.DT);
    c.now += DT;
    const at = outside ? [s.qb.x - 15, s.qb.y, 5] : c.eye;
    if (!outside) core.look({ x: at[0], y: at[1], z: at[2], fwd, fov: FOV, aspect: 16 / 9 });
    const frame = { state: s, theme, now: c.now, cut: c.first, hide, ...(outside ? {} : { eyes: s.qb.id, eyesUp: 0 }), ...extra };
    c.first = false;
    const d = core.update(frame);
    assert.deepEqual(core.layerErrors.map((e) => String(e.err && e.err.stack)), []);
    c.info = d.info.get(s.qb.id) || null; c.man = d.men.find((m) => m.id === s.qb.id) || null;
    c.out = motion.step(frame, d, { at, ...M.handling.viewFrame(fwd), half: HALF, perYard: 720 / (2 * HALF), pxH: 720 });
    c.eye = c.info ? c.info.eye.slice() : [s.qb.x, s.qb.y, c.eye[2]];
    return c;
  };
  c.run = (until, extra = {}, each = () => {}) => {
    for (let n = 0; n < 900 && !until(s) && s.phase !== "dead"; n++) { c.step(extra); each(c); }
    assert.ok(until(s), `never got there: ${s.phase} ${s.t}`);
    return c;
  };
  // Across the picture, in half heights right of the middle.
  c.across = () => { const d = M.vec.sub(c.info.ball, c.info.eye); return d[0] / M.vec.dot(d, fwd) / HALF; };
  c.target = () => s.offense.filter((p) => p.routeKey && p.y > s.qb.y + 8).sort((a, b) => Math.abs(a.x - s.qb.x) - Math.abs(b.x - s.qb.x))[0].id;
  return c;
}
const live = (t) => (s) => s.phase === "live" && s.t >= t - 1e-6;
const inGrip = (c, what) => {
  assert.equal(c.man.layer, "eyes", what);
  assert.ok(angle(c.out.pose.nose, c.info.ballPose.nose) < 1 && angle(c.out.pose.lace, c.info.ballPose.lace) < 1, `${what}: the drawn ball is off the grip`);
  assert.ok(Math.abs(c.out.size - c.info.ballSize * M.poses.GROW) < 1e-6, `${what}: drawn ${c.out.size}`);
};

for (const type of ["bullet", "lob"]) test(`the drawn ball stays in the grip from the snap until a ${type} leaves`, () => {
  const c = watch(), s = c.s, snap = M.ball.snapDuration(s);
  c.run(live(snap + 0.05));
  assert.ok(c.man.grip.eyes.show > 1, "caught with the laces elsewhere");
  let was = c.out.pose.nose;
  const steady = (most) => () => { assert.ok(angle(was, c.out.pose.nose) < most, `the ball turned ${angle(was, c.out.pose.nose)}° at ${s.t}`); was = c.out.pose.nose; };
  c.run(live(snap + 0.6), {}, steady(15));
  c.run(live(1.7), {}, () => { inGrip(c, `t ${s.t}`); steady(10)(); });
  assert.ok(c.out.pose.nose[2] < -0.9, "the leading end points down");
  const id = c.target();
  for (let i = 0; i < 12; i++) { c.step({ windup: { id, lob: type === "lob" } }); inGrip(c, "windup"); steady(15)(); }
  assert.ok(M.E.command(s, { type: "throw", id, throwType: type }));
  c.run((q) => q.phase === "air", {}, steady(60));
  let wound = 0;
  const lag = M.motion.releaseLag(s.ball);
  c.run((q) => q.t > q.ball.releaseT + lag + 0.15, {}, () => {
    if (c.out.stage === "wind") { wound++; assert.ok(angle(c.out.pose.nose, c.info.ballPose.nose) < 1, "follows the hand through the swing"); }
    steady(60)();
  });
  assert.ok(wound > 0);
  const b = s.ball, way = [b.target.x - b.from.x, b.target.y - b.from.y, 0];
  assert.ok(M.vec.dot(c.out.pose.nose, M.vec.norm(way)) > 0.5, "the same end leads in flight");
});

test("from under center the ball comes up in the grip", () => {
  const c = watch({ formation: "ucDoubles", concept: "verts" }), s = c.s;
  assert.ok(M.ball.snapDuration(s) <= M.ball.SNAP_TIME.center);
  c.hide.add(s.qb.id);
  c.run(live(0.47));
  c.hide.delete(s.qb.id);
  c.run(live(0.75));
  inGrip(c, "rising");
  assert.ok(c.out.pose.nose[2] > -0.8, "still lying across");
  c.run(live(1.6));
  inGrip(c, "carried");
  assert.ok(c.out.pose.nose[2] < -0.9);
});

test("a free scramble takes the ball along, and a tuck frees the off hand", () => {
  const go = (x) => {
    const c = watch(), s = c.s;
    c.run((q) => q.phase === "live" && M.free.freeReady(q) && q.t > 1.2);
    const from = c.across();
    assert.ok(M.E.command(s, { type: "move", x, y: 0, manual: true, pace: 1 }));
    const t = s.t;
    c.run(live(t + 1));
    inGrip(c, "scrambling");
    assert.deepEqual(c.man.grip.eyes.on, [1, 1]);
    return { c, moved: c.across() - from };
  };
  const right = go(1), left = go(-1);
  assert.ok(right.moved > 0.08 && left.moved < -0.08, `${right.moved} right, ${left.moved} left`);
  const c = right.c, s = c.s;
  assert.ok(M.E.command(s, { type: "run" }));
  c.run(live(s.t + 0.6));
  inGrip(c, "tucked");
  assert.deepEqual(c.man.grip.eyes.on, [0, 1]);
});

test("seen from outside the ball is left as it was", () => {
  const c = watch({ outside: true });
  c.run(live(1.2));
  assert.ok(!c.man.grip.eyes);
  if (c.info.ballSize) assert.ok(Math.abs(c.out.size - c.info.ballSize) < 1e-6);
});
