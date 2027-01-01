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
    motion: "js/gameday/motion.js", ball: "js/gameday/ball.js", engine: "js/sim/engine.js", plays: "../scripts/gfx-preview/plays.js", eyes: "gfx/anim/layers/eyes.js", view: "gfx/anim/layers/eyes/view.js", sk: "gfx/anim/skeleton.js", film: "js/sim/run-film.js", knobs: "js/sim/knobs.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, f]) => [k, await load(f)])));
  builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "eyes", kickoff: "day", weather: { kind: "clear" } });
  clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  day = JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${M.plays.PLAYS[0].date}.json`), "utf8"));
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
  let rel = null, shown = 0, high = -9, inner = 9, flare = 9, reach = 0;
  c.run((q) => q.t > q.throwInfo.t + 1.2 || q.phase !== "air", undefined, () => {
    const since = s.t - s.ball.releaseT;
    if (since < lag) assert.ok(c.man.grip.on > 0 && c.info.ballPose, "held until the release");
    else if (!rel) rel = c.see(c.info.ball);
    const h = c.see(c.info.hands[1]);
    if (since >= lag && inView(h)) { shown += DT; high = Math.max(high, h[1]); if (h[1] > -0.6) inner = Math.min(inner, h[0]); }
    if (since > lag + 0.05 && inView(h)) {
      const A = c.man.sk.sides[1].arm, far = (b) => dist(M.sk.toWorld(c.man.frame, M.sk.P(c.man.fk, b)), [c.eye[0], c.eye[1], c.lens.z]);
      flare = Math.min(flare, far(A.b) / far(A.c));
      reach = Math.max(reach, h[2]);
    }
  });
  return { rel, shown, high, inner, flare, reach, c };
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

test("the next snap's hands wait out of view after a throw and come up as on the first", () => {
  for (const o of [{}, { aspect: 0.46 }, { more: { scale: 1.75, ballScale: 1.5 } }]) {
    // The same snap on a fresh core, and after a throw on one core.
    const watch = (core, now) => {
      const play = meshPlay("smash", "gunDoubles"), c = camera(play, { ...o, core }), s = play.state, w = stepper(c);
      c.now = now;
      for (let i = 0; i < 30; i++) c.draw();
      assert.equal(c.man.layer, "eyes");
      for (const h of c.info.hands) assert.ok(c.see(h)[1] < -1.3, `a hand waits at ${c.see(h)}`);
      const seen = [];
      c.run(live(M.ball.snapDuration(s)), undefined, () => { w.each(); seen.push(c.see(c.info.hands[1])); });
      assert.ok(w.most < 0.15 * (o.more ? o.more.scale : 1), `a hand jumped ${w.most}`);
      return seen;
    };
    const first = watch(newCore(), 1), { c } = throwOf("lob", o);
    const next = watch(c.core, c.now);
    assert.equal(next.length, first.length);
    next.forEach((p, i) => assert.ok(dist(p, first[i]) < 0.05, `${p} against ${first[i]}`));
  }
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

test("falls keep the motion underneath, and handing over either way blends", () => {
  const play = newPlay(), c = camera(play), s = play.state;
  c.run(live(1));
  const F = { play: s, ctx: c.d.ctx, eye: c.info.eye, frame: {}, holder: s.qb };
  assert.equal(M.eyes.modeOf(c.man, F), "hold");
  assert.equal(M.eyes.modeOf({ ...c.man, intent: { ...c.man.intent, down: true } }, F), "");
  assert.equal(M.eyes.modeOf({ ...c.man, intent: { ...c.man.intent, eyes: false } }, F), "");
  const watch = stepper(c);
  c.run(live(1.1), () => ({ coach: true }), watch.each);
  assert.equal(c.man.layer, "eyes");
  c.run(live(1.45), () => ({ coach: true }), watch.each);
  assert.equal(c.man.layer, "");
  play.tick(); c.draw(); watch.each();
  assert.equal(c.man.layer, "eyes");
  assert.ok(c.man.grip.on > 0);
  c.run(live(1.9), undefined, watch.each);
  assert.ok(watch.most < 0.15, `a hand jumped ${watch.most}`);
  assert.ok(c.see(c.info.ball)[1] > -1.15, `back at ${c.see(c.info.ball)}`);
});

// The furthest either hand moves against the eye in one frame.
function stepper(c) {
  let was = null;
  const w = { most: 0, each() {
    const now = c.info.hands.map((h) => [h[0] - c.info.eye[0], h[1] - c.info.eye[1], h[2] - c.info.eye[2]]);
    if (was) for (let i = 0; i < 2; i++) w.most = Math.max(w.most, dist(now[i], was[i]));
    was = now;
  } };
  return w;
}

// A snap built for the mesh, its handoff played out as the game does.
function meshPlay(concept, formation, act = () => {}) {
  const E = M.engine;
  const s = E.createSnap({ knobs: M.knobs.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation, concept, kill: "verts", coverage: "cover3", seed: 3302, auto: true, playClock: 20 });
  E.command(s, { type: "set" });
  const all = [...s.offense, ...s.defense], o = all.length * 7, frames = [];
  let film = null, n = 0;
  return { state: s, frames,
    tick() {
      if (film) { if (film.step(E.DT)) film = null; }
      else {
        if (s.phase === "presnap" && n++ % 27 === 3) E.command(s, { type: "hut" });
        if (s.phase === "live") act(s);
        E.step(s, E.DT);
        if (s.phase === "dead" && s.run) { s.runAwaitingFilm = false; film = M.film.createRunFilm(s); }
      }
      if (s.phase === "presnap") return;
      const f = new Float32Array(o + 5), b = s.ball;
      all.forEach((p, i) => f.set([p.x, p.y, p.facing, p.vx, p.vy, p.down > 0 ? p.down : 0, -1], i * 7));
      f.set([b.x ?? 0, b.y ?? 0, b.z ?? 0, b.state === "air" ? 1 : 0, ["live", "air", "yac", "dead"].indexOf(s.phase)], o);
      frames.push(f);
    },
    show(i) {
      const f = frames[i];
      all.forEach((p, j) => { const k = j * 7; p.x = f[k]; p.y = f[k + 1]; p.facing = f[k + 2]; p.vx = f[k + 3]; p.vy = f[k + 4]; p.down = f[k + 5]; });
      s.ball.x = f[o]; s.ball.y = f[o + 1]; s.ball.z = f[o + 2]; s._replayBallAir = f[o + 3] === 1;
    },
  };
}
const once = (t, cmd) => { let did = false; return (s) => { if (!did && s.t >= t) { did = true; assert.ok(M.engine.command(s, cmd(s)), cmd(s).type); } }; };
// A fixture's first snap ("2027-01-07:reid") or a built one ("gunTrey/shovel"),
// flipped to the man running the shovel whatever the answer key prefers.
const SHOVEL = "2027-01-07:reid";
function shovelPlay(name = SHOVEL) {
  const at = 0.7, to = (s) => s.offense.find((p) => p.routeKey === "shovel").id;
  if (name.includes("/")) { const [formation, concept] = name.split("/"); return meshPlay(concept, formation, once(at, (s) => ({ type: "throw", id: to(s) }))); }
  const [date, book] = name.split(":"), day = JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${date}.json`), "utf8"));
  return M.plays.createPlay(day, { book, pick: to(M.plays.createPlay(day, { book, pick: "hold" }).state), at, pre: 0.05 });
}

// Plays a mesh snap through and a while past the moment the ball leaves.
function through(play, o) {
  const c = camera(play, o), s = play.state, w = stepper(c);
  c.hide.delete(s.offense.find((p) => p.routeKey === "mesh").id);
  let last = null, shown = 0;
  c.run((q) => q.phase !== "presnap" && q.phase !== "live", undefined, () => {
    if (s.phase === "live") {
      assert.equal(c.man.layer, "eyes"); assert.ok(c.man.grip.on > 0);
      last = c.see(c.info.ball); w.each();
    } else if (s.phase === "presnap") assert.equal(c.man.layer, "eyes");
  });
  const t0 = s.t;
  c.run((q) => q.t > t0 + 0.8 || q.phase === "dead", undefined, () => {
    if (s.phase === "dead") return;
    assert.equal(c.man.layer, "eyes"); assert.equal(c.man.grip.on, 0); w.each();
    if (c.info.hands.some((h) => inView(c.see(h)))) shown += DT;
  });
  return { c, last, shown, most: w.most, t0 };
}

test("a shovel is gathered in view and both hands follow it out", () => {
  for (const aspect of [16 / 9, 0.46]) {
    const play = shovelPlay(), r = through(play, { aspect });
    assert.ok(M.motion.isFlip(play.state));
    assert.ok(inView(r.last, 0.95), `flipped from ${r.last}`);
    assert.ok(r.shown > 0.1, `hands after ${r.shown}`);
    assert.ok(r.most < 0.15, `a hand jumped ${r.most}`);
    if (r.c.man) for (const h of r.c.info.hands) assert.ok(!inView(r.c.see(h)), "the hands have dropped");
    // A cut into the tape lands where playing up to it does.
    const c = camera(play, { aspect }), at = (t, extra = {}, dt = DT) => c.draw({ replay: true, tape: tapeAt(play, t, dt === 0), ...extra }, dt);
    const t1 = r.t0 + 0.1;
    at(0.5, { cut: true });
    for (let t = 0.5; t < t1; t += DT) { at(t); assert.equal(c.man.layer, "eyes"); }
    at(t1);
    const played = c.see(c.info.hands[1]), held = c.info.hands[1].slice();
    at(t1, {}, 0);
    assert.deepEqual(c.info.hands[1], held);
    at(0.4, { cut: true }); at(t1, { cut: true });
    const cut = c.see(c.info.hands[1]);
    assert.ok(Math.hypot(cut[0] - played[0], cut[1] - played[1]) < 0.15, `${cut} against ${played}`);
  }
});

test("handoffs and the zone read stay in view, given or kept", () => {
  for (const [concept, form] of [["zoneRun", "gunTrips"], ["zoneRead", "gunDoubles"], ["rpoStick", "gunTrips"]]) {
    const play = meshPlay(concept, form), r = through(play);
    assert.ok(play.state.run, `${concept} was handed off`);
    assert.ok(inView(r.last), `${concept} given at ${r.last}`);
    assert.ok(r.most < 0.15, `${concept}: a hand jumped ${r.most}`);
  }
  const play = meshPlay("zoneRead", "gunTrips", once(0.55, () => ({ type: "keep" }))), c = camera(play), w = stepper(c);
  c.run(live(0.3));
  c.run(live(Math.max(1.1, play.state.drop.mesh + 0.3)), undefined, () => { assert.equal(c.man.layer, "eyes"); w.each(); });
  assert.ok(play.state.optionKeep);
  assert.ok(w.most < 0.15, `a hand jumped ${w.most}`);
});

test("a throw called early in an RPO is drawn waiting for the ride", (t) => {
  for (const [concept, form] of [["rpoSlants", "gunTrey"], ["rpoSlants", "ucDoubles"]]) {
    const view = (p) => { const c = camera(p); c.hide.delete(p.state.offense.find((q) => q.routeKey === "mesh").id); return c; };
    const o = view(meshPlay(concept, form));
    o.run(live(0));
    const d = o.s.drop;
    // Only the measured clock makes an early throw wait for the ride.
    if (o.s.physics !== 2 || !d.ride) return t.skip("no ride to wait for");
    const at = d.mesh - 0.5, mid = d.mesh - 0.12, id = o.s.reads[0].id;
    const play = meshPlay(concept, form, once(at, () => ({ type: "throw", id }))), s = play.state;
    const c = view(play), w = stepper(c), snap = M.ball.snapDuration(s);
    const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    // Seen from outside: whether his throwing motion has taken him over.
    const outside = () => {
      const core = newCore(), hide = onlyQb(s);
      let now = 1;
      return (extra = {}) => { const m = core.update({ state: s, theme, now: (now += DT), hide, ...extra }).men.find((q) => q.id === s.qb.id); return !!(m.qb && m.qb.want); };
    };
    const out = outside();
    const each = () => {
      if (s.phase !== "live") return;
      if (s.t > snap + 0.1) w.each();
      if (s.t < d.mesh - 1e-6) assert.ok(!out(), `${form}: left the ride at ${s.t}`);
    };
    c.run(live(mid), (q) => (q.phase === "live" && q.t >= at - 0.1 && q.t < at ? { windup: { id, lob: false } } : {}), each);
    o.run(live(mid));
    assert.ok(s.throwQueue, `${form}: the throw waits`);
    assert.ok(gap(c.see(c.info.ball), o.see(o.info.ball)) < 0.05, `${form}: out of the ride at ${c.see(c.info.ball)}`);
    c.run((q) => q.phase === "air", undefined, each);
    assert.ok(out(), `${form}: throwing once the ride is over`);
    assert.ok(w.most < 0.15, `${form}: a hand jumped ${w.most}`);

    // On a tape, against the same tape with the throw still far off.
    for (let n = 0; n < 1500 && s.phase !== "dead"; n++) play.tick();
    const ti = s.throwInfo, tape = (sec, cut = false) => ({ replay: true, tape: tapeAt(play, sec), cut });
    const shown = (info) => {
      s.throwInfo = info;
      tapeAt(play, mid);
      const r = view(play);
      r.eye = [s.qb.x, s.qb.y, 1.8];
      r.draw(tape(mid, true)); r.draw(tape(mid));
      return r.see(r.info.ball);
    };
    const far = shown({ ...ti, t: ti.t + 2, commandT: ti.t + 1.8 }), seen = shown(ti);
    assert.ok(gap(seen, far) < 0.05, `${form}: out of the taped ride at ${seen}`);
    const back = outside();
    for (let sec = at; sec < d.mesh - 0.02; sec += DT) assert.ok(!back(tape(sec, sec === at)), `${form}: left the taped ride at ${sec}`);
    assert.ok(back(tape(d.mesh + 0.05)), `${form}: throwing on the tape once the ride is over`);
  }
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
    // Reaching on after the ball keeps the forearm slim in the picture.
    assert.ok(r.reach > r.rel[2] * 1.2, `${type} hand reached ${r.reach} from ${r.rel[2]}`);
  }
});
