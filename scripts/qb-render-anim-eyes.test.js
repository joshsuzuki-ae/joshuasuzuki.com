"use strict";

// The quarterback's hands and throw seen from his own eyes
// (qb/gfx/anim/layers/eyes.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

let M, builds, clips, theme, day, done;
const DT = 1 / 60, PITCH = -0.07, FOV = 66;

test.before(async () => {
  const files = { core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js", lib: "gfx/anim/locomotion/library.js",
    motion: "js/gameday/motion.js", ball: "js/gameday/ball.js", engine: "js/sim/engine.js", plays: "../scripts/gfx-preview/plays.js", eyes: "gfx/anim/layers/eyes.js", view: "gfx/anim/layers/eyes/view.js", sk: "gfx/anim/skeleton.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, f]) => [k, await load(f)])));
  builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "eyes", kickoff: "day", weather: { kind: "clear" } });
  clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  day = JSON.parse(fs.readFileSync(path.join(qb, `data/first-snaps/${M.plays.PLAYS[0].date}.json`), "utf8"));
  done = newPlay().finish();
});

const newPlay = () => M.plays.createPlay(day, { ...M.plays.PLAYS[0], pre: 0.05 });
const newCore = (layers = ["eyes"]) => M.core.createCore({ clips, theme, builds, layers });
const onlyQb = (s) => new Set([...s.offense, ...s.defense].filter((p) => p !== s.qb).map((p) => p.id));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// A camera in his eyes, aimed where they were a frame ago as the game does.
function camera(play, { core = newCore(), aspect = 16 / 9, yaw = 0, pitch = 0, up = 0, blind = false, more = {} } = {}) {
  const s = play.state, hide = onlyQb(s);
  const c = { core, s, hide, now: 1, eye: [s.qb.x, s.qb.y, 1.8 * (more.scale || 1)], first: true, yaw, pitch };
  c.draw = (extra = {}, dt = DT) => {
    c.now += dt;
    const a = Math.PI / 2 + c.yaw, p = PITCH + c.pitch;
    c.lens = { x: c.eye[0], y: c.eye[1], z: c.eye[2] + up, fwd: [Math.cos(a) * Math.cos(p), Math.sin(a) * Math.cos(p), Math.sin(p)], fov: FOV, aspect };
    if (!blind) core.look(c.lens);
    const d = core.update({ state: s, theme, now: c.now, cut: c.first, eyes: s.qb.id, eyesUp: up, hide, ...more, ...extra });
    c.first = false;
    assert.deepEqual(core.layerErrors.map((e) => String(e.err && e.err.stack)), []);
    c.d = d; c.info = d.info.get(s.qb.id); c.man = d.men.find((m) => m.id === s.qb.id) || null;
    if (c.info) c.eye = c.info.eye.slice();
    return c.info;
  };
  // Where a world point lands in the picture, -1..1 each way.
  c.see = (v) => {
    const L = c.lens, d = [v[0] - c.eye[0], v[1] - c.eye[1], v[2] - L.z], a = Math.PI / 2 + c.yaw, p = PITCH + c.pitch;
    const f = d[0] * Math.cos(a) + d[1] * Math.sin(a), r = d[0] * Math.sin(a) - d[1] * Math.cos(a);
    const z = f * Math.cos(p) + d[2] * Math.sin(p), u = -f * Math.sin(p) + d[2] * Math.cos(p), t = Math.tan((FOV * Math.PI) / 360);
    return [r / z / t / aspect, u / z / t, z];
  };
  c.run = (until, extra = () => ({}), each = () => {}) => {
    for (let n = 0; n < 900 && !until(s) && s.phase !== "dead"; n++) { play.tick(); c.draw(extra(s)); each(c); }
    assert.ok(until(s), `never got there: ${s.phase} ${s.t}`);
  };
  return c;
}
const live = (t) => (s) => s.phase === "live" && s.t >= t - 1e-6;
const inView = (p, m = 1) => p[2] > 0 && Math.abs(p[0]) < m && Math.abs(p[1]) < m;
function tapeAt(play, sec, held = false) {
  const n = play.frames.length, x = Math.max(0, Math.min(n - 1, sec * 60 - 1)), i = Math.floor(x), f = play.frames[i];
  play.show(i);
  return { t: (x + 1) / 60, step: i, fraction: x - i, phase: ["live", "air", "yac", "dead"][f[f.length - 1]] || "live", holding: held, paused: held, duration: n / 60 };
}

test("the snap is met in the picture and the ball is carried low in it", () => {
  const play = newPlay(), c = camera(play), s = play.state, snap = M.ball.snapDuration(s);
  c.run(live(snap * 0.7));
  assert.equal(c.man.layer, "eyes");
  assert.ok(c.man.grip.on > 0.9, "the grip has closed by 70% of the snap");
  const early = c.see(c.info.ball);
  c.run(live(snap));
  const met = c.see(c.info.ball);
  assert.ok(inView(met, 0.95) && Math.abs(met[0]) < 0.1, `snap met at ${met}`);
  assert.ok(Math.hypot(met[0] - early[0], met[1] - early[1]) < 0.05, "the socket has settled");
  c.run(live(1.6));
  const held = c.see(c.info.ball);
  assert.ok(held[1] < -0.75 && held[1] > -1.15 && Math.abs(held[0]) < 0.5, `carried at ${held}`);
  for (const h of c.info.hands) assert.ok(dist(h, c.info.ball) < c.info.ballSize * 0.8, "both hands on the ball");

  // A held frame changes nothing.
  const was = c.info.ball.slice(), pose = Array.from(c.man.fk.gp);
  c.draw({}, 0);
  assert.deepEqual(c.info.ball, was);
  assert.deepEqual(Array.from(c.man.fk.gp), pose);

  // Holding a throw winds up; letting it lapse eases back.
  const id = play.plan.id;
  for (let i = 0; i < 12; i++) { play.tick(); c.draw({ windup: { id, lob: false } }); }
  const cocked = c.see(c.info.ball);
  assert.ok(cocked[0] > held[0] + 0.25, `cocked at ${cocked}`);
  let prev = cocked;
  for (let i = 0; i < 30; i++) {
    play.tick(); c.draw();
    const now = c.see(c.info.ball);
    assert.ok(Math.hypot(now[0] - prev[0], now[1] - prev[1]) < 0.15, "eases back");
    prev = now;
  }
  assert.ok(Math.abs(prev[0] - held[0]) < 0.12, `back at ${prev}`);
});

function throwOf(type, o) {
  const play = newPlay(), c = camera(play, o), s = play.state;
  c.run(live(1.8));
  for (let i = 0; i < 8; i++) { play.tick(); c.draw({ windup: { id: play.plan.id, lob: type === "lob" } }); }
  assert.ok(M.engine.command(s, { type: "throw", id: play.plan.id, throwType: type }));
  c.run((q) => q.phase === "air");
  const lag = M.motion.releaseLag(s.ball);
  let rel = null, shown = 0, high = -9, inner = 9, flare = 9;
  c.run((q) => q.t > q.throwInfo.t + 1.2 || q.phase !== "air", undefined, () => {
    const since = s.t - s.ball.releaseT;
    if (since < lag) assert.ok(c.man.grip.on > 0 && c.info.ballPose, "held until the release");
    else if (!rel) rel = c.see(c.info.ball);
    const h = c.see(c.info.hands[1]);
    if (since >= lag && inView(h)) { shown += DT; high = Math.max(high, h[1]); if (h[1] > -0.6) inner = Math.min(inner, h[0]); }
    if (since > lag + 0.05 && inView(h)) {
      const A = c.man.sk.sides[1].arm, far = (b) => dist(M.sk.toWorld(c.man.frame, M.sk.P(c.man.fk, b)), [c.eye[0], c.eye[1], c.lens.z]);
      flare = Math.min(flare, far(A.b) / far(A.c));
    }
  });
  return { rel, shown, high, inner, flare, c };
}

test("the ball leaves the hand inside the picture, a lob higher and longer than a bullet", () => {
  const b = throwOf("bullet"), l = throwOf("lob");
  for (const r of [b, l]) {
    assert.ok(inView(r.rel, 0.9) && r.rel[0] > 0.2, `released at ${r.rel}`);
    assert.ok(r.shown > 0.1, `follow-through ${r.shown}`);
    assert.ok(r.flare > 0.85 && r.flare < 9, `the elbow stays nearly as far off as the wrist: ${r.flare}`);
  }
  assert.ok(l.rel[1] > b.rel[1] + 0.15);
  assert.ok(l.shown > b.shown);
  assert.equal(b.c.man.grip.on, 0);
});

test("the eye stays where it was and other players are left alone", () => {
  const play = newPlay(), s = play.state, a = newCore(), b = newCore(false);
  const hide = new Set([...s.offense, ...s.defense].filter((p) => p !== s.qb && p.id !== play.plan.id).map((p) => p.id));
  for (let i = 0; i < 60; i++) {
    play.tick();
    const f = { state: s, theme, now: 1 + i * DT, cut: i === 0, eyes: s.qb.id, hide };
    const x = a.update(f), y = b.update(f);
    assert.deepEqual(x.info.get(s.qb.id).eye, y.info.get(s.qb.id).eye);
    assert.deepEqual(x.info.get(play.plan.id).hands, y.info.get(play.plan.id).hands);
  }
});

test("a cut into a tape shows the same pose as playing up to it", () => {
  const ti = done.state.throwInfo, c = camera(done);
  const at = (t, extra = {}, dt = DT) => c.draw({ replay: true, tape: tapeAt(done, t, dt === 0), ...extra }, dt);
  at(ti.t - 1);
  for (let t = ti.t - 1; t < ti.t - 0.6; t += DT) at(t);
  const rest = c.see(c.info.ball);
  for (let t = ti.t - 0.6; t < ti.t - 0.1; t += DT) at(t);
  at(ti.t - 0.1);
  const played = c.see(c.info.ball);
  assert.ok(played[0] > rest[0] + 0.15, "a taped throw winds up");
  const held = c.info.ball.slice();
  at(ti.t - 0.1, {}, 0);
  assert.deepEqual(c.info.ball, held);
  at(ti.t - 1.2, { cut: true }); at(ti.t - 1.2 + DT);
  at(ti.t - 0.1, { cut: true });
  const cut = c.see(c.info.ball);
  assert.ok(Math.hypot(cut[0] - played[0], cut[1] - played[1]) < 0.12, `${cut} against ${played}`);
  // Slow motion through the release.
  let t = ti.t - 0.1;
  while (t < ti.t + 0.2) { t += 0.004; at(t, {}, 0.004); assert.ok(c.info.ball.every(Number.isFinite)); }
  assert.ok(inView(c.see(c.info.hands[1]), 1.1));
});

test("portrait, enlarged figures, a raised eye and no camera all keep the carry framed", () => {
  for (const o of [{ aspect: 0.46 }, { more: { scale: 1.75, ballScale: 1.5 } }, { more: { scale: 1.14, ballScale: 1.14 } }, { up: 0.2 }, { blind: true }, { yaw: 1.2, pitch: -0.25 }]) {
    const play = newPlay(), c = camera(play, o);
    for (let n = 0; n < 400 && !live(1.2)(play.state); n++) play.tick();
    c.run(live(1.4));
    const p = c.see(c.info.ball);
    assert.ok(Math.abs(p[0]) < 0.8 && p[1] < -0.4 && p[1] > -1.25, `${JSON.stringify(o)}: ${p}`);
    for (const h of c.info.hands) assert.ok(dist(h, c.info.eye) > 0.15, "clear of the near plane");
  }
});

test("hands come up from below when the body returns to view", () => {
  const play = newPlay(), c = camera(play), s = play.state;
  c.run(live(0.6));
  c.hide.add(s.qb.id);
  c.run(live(0.8), undefined, () => { c.eye = [s.qb.x, s.qb.y, c.eye[2]]; });
  assert.equal(c.man, null);
  c.hide.delete(s.qb.id);
  play.tick(); c.draw();
  assert.ok(c.man.grip.on > 0);
  assert.ok(c.see(c.info.ball)[1] < -1.4, `back at ${c.see(c.info.ball)}`);
  c.run(live(1.3));
  assert.ok(c.see(c.info.ball)[1] > -1.15);
});

test("falls, shovels and handoffs keep the motion underneath", () => {
  const play = newPlay(), c = camera(play), s = play.state;
  c.run(live(1));
  const F = { play: s, ctx: c.d.ctx, eye: c.info.eye, frame: {}, holder: s.qb };
  assert.equal(M.eyes.modeOf(c.man, F), "hold");
  assert.equal(M.eyes.modeOf(c.man, { ...F, play: { ...s, drop: { ...s.drop, run: true } } }), "");
  assert.equal(M.eyes.modeOf(c.man, { ...F, play: { ...s, throwQueue: { id: "x" }, byId: { ...s.byId, x: { routeKey: "shovel" } } } }), "");
  assert.equal(M.eyes.modeOf({ ...c.man, intent: { ...c.man.intent, down: true } }, F), "");
  assert.equal(M.eyes.modeOf({ ...c.man, intent: { ...c.man.intent, eyes: false } }, F), "");
  // Handing over fades out, and taking back comes up from below.
  c.run(live(1.1), () => ({ coach: true }));
  assert.equal(c.man.layer, "eyes");
  c.run(live(1.3), () => ({ coach: true }));
  assert.equal(c.man.layer, "");
  play.tick(); c.draw();
  assert.equal(c.man.layer, "eyes");
  assert.ok(c.see(c.info.ball)[1] < -1.4);
});

test("the hands hang from the camera they are given", () => {
  const V = M.view.createView(), F = { eye: [10, 20, 1.8], ctx: { eyes: "q" }, scale: 1, play: {}, frame: { lens: { x: 0, y: 0, z: 9, fwd: [1, 0, 0], fov: 30, aspect: 1 } }, lens: null };
  M.view.trackView(V, F, true);
  assert.equal(V.seen, false);
  assert.deepEqual(V.at, [10, 20, 1.8]);
  F.lens = { x: 10.05, y: 20, z: 2, fwd: [1, 0, 0], fov: 70, aspect: 2 };
  M.view.trackView(V, F);
  assert.ok(V.seen && Math.abs(V.at[0] - 10.05) < 1e-9 && V.at[2] === 2 && V.yaw === 0 && V.aspect === 2);
  // It may rise well over his eyes after a throw.
  F.lens = { ...F.lens, z: 3.5 };
  M.view.trackView(V, F, false, 0.2);
  assert.ok(V.seen && V.at[2] === 3.5);
  F.lens = { ...F.lens, x: 40 };
  M.view.trackView(V, F);
  assert.equal(V.seen, false);
});

test("a throwaway is thrown from the hand too", () => {
  const play = newPlay(), c = camera(play), s = play.state;
  c.run(live(1.5));
  assert.ok(M.engine.command(s, { type: "throwAway" }));
  c.run((q) => q.phase === "air");
  assert.equal(c.man.layer, "eyes");
  assert.ok(c.man.grip.on > 0);
  c.run((q) => q.t >= q.ball.releaseT + M.motion.releaseLag(q.ball) - 1e-6);
  assert.ok(inView(c.see(c.info.ball), 0.95), `released at ${c.see(c.info.ball)}`);
});

test("a camera left behind at a cut does not hold the hands back", () => {
  const play = newPlay(), c = camera(play);
  for (let n = 0; n < 400 && !live(1.2)(play.state); n++) play.tick();
  c.eye = [0, 0, 20];
  play.tick(); c.draw();
  assert.equal(c.man.layer, "eyes");
  play.tick(); c.draw();
  assert.ok(c.see(c.info.ball)[1] > -1.2);
});

test("looking aside at the snap, the hands lean toward the center and stay in view", () => {
  const play = newPlay(), c = camera(play, { yaw: 0.8 }), s = play.state;
  c.run(live(M.ball.snapDuration(s)));
  const met = c.see(c.info.ball);
  assert.ok(inView(met, 0.95) && met[0] > 0.03 && met[0] < 0.3, `snap met at ${met}`);
});

test("on an upright screen the follow-through keeps off the middle", () => {
  for (const type of ["bullet", "lob"]) {
    const r = throwOf(type, { aspect: 0.46 });
    assert.ok(inView(r.rel, 0.95), `${type} released at ${r.rel}`);
    assert.ok(r.inner > 0.2, `${type} hand came in to ${r.inner}`);
  }
});
