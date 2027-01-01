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
    drawn: "gfx/anim/ball.js", handling: "gfx/football/handling.js", vec: "gfx/anim/vec.js", poses: "gfx/anim/layers/eyes/poses.js", guide: "fp/js/controls/guide-place.js" };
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
    return c.draw(extra);
  };
  c.draw = (extra = {}) => {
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
// Seconds the snap flies. The simulation settles it at the snap.
const snapped = (c) => M.ball.snapDuration(c.run(live(0)).s);
const inGrip = (c, what) => {
  assert.equal(c.man.layer, "eyes", what);
  assert.ok(angle(c.out.pose.nose, c.info.ballPose.nose) < 1 && angle(c.out.pose.lace, c.info.ballPose.lace) < 1, `${what}: the drawn ball is off the grip`);
  assert.ok(Math.abs(c.out.size - c.info.ballSize * M.poses.GROW) < 1e-6, `${what}: drawn ${c.out.size}`);
};

for (const type of ["bullet", "lob"]) test(`the drawn ball stays in the grip from the snap until a ${type} leaves`, () => {
  const c = watch(), s = c.s, snap = snapped(c);
  c.run(live(snap + 0.05));
  assert.ok(c.man.grip.eyes.show > 1, "caught with the laces elsewhere");
  assert.ok(angle(c.out.pose.nose, c.info.ballPose.nose) < 6, "caught end-on, as the hands hold it");
  let was = c.out.pose.nose;
  const steady = (most) => () => { assert.ok(angle(was, c.out.pose.nose) < most, `the ball turned ${angle(was, c.out.pose.nose)}° at ${s.t}`); was = c.out.pose.nose; };
  c.run(live(snap + 0.6), {}, steady(15));
  c.run(live(s.drop.setTime + 0.4), {}, () => { inGrip(c, `t ${s.t}`); steady(10)(); });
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

test("a throw straight out of the catch keeps the laces where they were", () => {
  for (const after of [0.05, 0.15]) {
    const c = watch(), s = c.s, at = snapped(c) + after;
    c.run(live(at));
    assert.ok(c.man.grip.eyes.show > 1.2, "still rolled off the grip");
    let was = c.out.pose.lace.slice(), most = 0, into = -1;
    const each = () => {
      const a = angle(was, c.out.pose.lace);
      if (into < 0 && c.out.stage === "wind") into = a;
      if (c.out.stage !== "fly") most = Math.max(most, a);
      was = c.out.pose.lace.slice();
    };
    assert.ok(M.E.command(s, { type: "throw", id: s.reads[0].id, throwType: "bullet" }));
    c.run((q) => q.phase === "air", {}, each);
    c.run((q) => q.t > q.ball.releaseT + 0.15, {}, each);
    assert.ok(into >= 0 && into < 25 && most < 30, `called at ${at}: laces turned ${into}° into the swing, ${most}° at most`);
  }
});

test("from under center the ball is back in view upright in the grip", () => {
  const c = watch({ formation: "ucDoubles", concept: "verts" }), s = c.s;
  assert.ok(M.ball.snapDuration(s) <= M.ball.SNAP_TIME.center);
  c.hide.add(s.qb.id);
  c.run(live(0.47));
  c.hide.delete(s.qb.id);
  c.run(live(0.75));
  inGrip(c, "rising");
  assert.ok(c.out.pose.nose[2] < -0.9, "upright, as the stand-in hands bring it");
  assert.ok(c.info.hands[0][0] < c.info.ball[0] && c.info.hands[1][0] > c.info.ball[0], "a hand either side");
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
  // The guide keeps its cues off both hands.
  const zone = M.guide.heldZone(1280, 720), x = (p) => { const d = M.vec.sub(p, right.c.info.eye); return 640 + (360 * d[0]) / M.vec.dot(d, [0, Math.cos(PITCH), Math.sin(PITCH)]) / HALF; };
  assert.ok(x(right.c.info.hands[1]) + 15 < zone.right && x(right.c.info.hands[0]) > zone.left, `${x(right.c.info.hands[1])} in ${JSON.stringify(zone)}`);
  assert.ok(right.moved > 0.08 && left.moved < -0.08, `${right.moved} right, ${left.moved} left`);
  const c = right.c, s = c.s;
  assert.ok(M.E.command(s, { type: "run" }));
  c.run(live(s.t + 0.6));
  inGrip(c, "tucked");
  assert.deepEqual(c.man.grip.eyes.on, [0, 1]);
});

test("a cancelled hold brings the off hand back smoothly, and the bob follows the shake setting", () => {
  const c = watch();
  c.run(live(1.7));
  const id = c.target(), off = () => M.vec.sub(c.info.hands[0], c.info.eye);
  const home = off();
  for (let i = 0; i < 24; i++) c.step({ windup: { id, lob: true } });
  assert.equal(c.man.grip.eyes.on[0], 0);
  let was = off(), most = 0, far = 0;
  const whole = M.vec.dist(was, home);
  for (let i = 0; i < 30; i++) {
    c.step();
    most = Math.max(most, M.vec.dist(was, off())); far = Math.max(far, off()[0] - home[0]); was = off();
  }
  assert.ok(most < whole * 0.15, `the off hand jumped ${most} of ${whole}`);
  assert.ok(far < 0.04, `the off hand overshot by ${far}`);
  assert.deepEqual(c.man.grip.eyes.on, [1, 1]);

  const ride = (handBob) => {
    const d = watch(), ys = [];
    d.run(live(0.8), { handBob });
    d.run(live(1.2), { handBob }, () => ys.push(d.info.ball[2] - d.info.eye[2]));
    return ys;
  };
  const full = ride(1), still = ride(0), plain = ride(undefined);
  assert.deepEqual(full, plain);
  assert.ok(Math.max(...full.map((y, i) => Math.abs(y - still[i]))) > 0.002, "the bob is scaled");
});

test("a replayed change of direction eases the ball across", () => {
  const c = watch(), s = c.s, q = s.qb, tape = [];
  const move = (x) => assert.ok(M.E.command(s, { type: "move", x, y: 0, manual: true, pace: 1 }));
  const keep = () => { if (s.phase === "live") tape.push([q.x, q.y, q.facing, q.vx, q.vy, s.ball.x, s.ball.y, s.ball.z]); };
  c.run(live(1.2), {}, keep); move(1);
  c.run(live(1.9), {}, keep); move(-1);
  c.run(live(2.6), {}, keep);
  while (s.t < 3.6 && s.phase === "live") M.E.step(s, M.E.DT);
  assert.ok(M.E.command(s, { type: "throw", id: s.reads[0].id, throwType: "bullet" }));
  for (let n = 0; n < 1500 && s.phase !== "dead"; n++) { M.E.step(s, M.E.DT); }
  const show = (i, cut = false) => {
    const f = tape[i];
    [q.x, q.y, q.facing, q.vx, q.vy, s.ball.x, s.ball.y, s.ball.z] = f;
    s._replayBallAir = false;
    c.draw({ replay: true, cut, tape: { t: (i + 1) / 60, step: i, fraction: 0, phase: "live", holding: false, paused: false, duration: 6 } });
    return c.across();
  };
  const from = show(60, true);
  let was = from, far = from, most = 0;
  for (let i = 61; i < tape.length; i++) { const now = show(i); most = Math.max(most, Math.abs(now - was)); far = Math.max(far, now); was = now; }
  assert.ok(far > from + 0.08 && was < far - 0.15, `went ${from} ${far} ${was}`);
  assert.ok(most < 0.05, `jumped ${most}`);
});

test("seen from outside the ball is left as it was", () => {
  const c = watch({ outside: true });
  c.run(live(1.2));
  assert.ok(!c.man.grip.eyes);
  if (c.info.ballSize) assert.ok(Math.abs(c.out.size - c.info.ballSize) < 1e-6);
});
