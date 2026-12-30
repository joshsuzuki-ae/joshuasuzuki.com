"use strict";

// The older animation path under the new figures: joints made only when
// read (qb/js/gameday/captured-later.js, captured-clocks.js,
// qb/gfx/anim/legacy.js) and the helpers that spare garbage.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

let core, drv, cap, later, math, rig, plays, clips, builds, theme, day, P;
test.before(async () => {
  let L, gltf, themes;
  [core, drv, cap, later, math, rig, L, gltf, themes, plays] = await Promise.all([
    "gfx/anim/core.js", "gfx/anim/driver.js", "js/gameday/captured.js", "js/gameday/captured-later.js", "js/gameday/legacy-math.js",
    "js/gameday/rig.js", "gfx/anim/locomotion/library.js", "gfx/anim/gltf.js", "js/render/teams.js", "../scripts/gfx-preview/plays.js"].map(load));
  const lib = L.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin"));
  clips = cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  builds = core.describeBuilds({ receiver: await gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, lib);
  theme = themes.resolveTheme({ playbook: "reid", seedKey: "legacy", kickoff: "day", weather: { kind: "clear" } });
  P = plays.PLAYS.find((p) => p.id === "tackle");
  day = JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8"));
});

const points = (J) => [J.pelvis, J.chest, J.neck, J.head, ...J.legs.flatMap((l) => [l.hip, l.knee, l.ankle, l.toe]), ...J.arms.flatMap((a) => [a.sh, a.elbow, a.hand])].flat();
const flat = (J) => { const d = [J.spine, J.right, J.hipRight, J.headUp, J.headFwd].flat(); return [...d, ...points(J), J.k]; };
const gap = (a, b) => { let e = 0; for (let i = 0; i < a.length; i++) e = Math.max(e, Math.abs(a[i] - b[i])); return e; };

// Calls `each(frame, n)` through a snap and a while after its whistle.
function play(each, { every = 1, post = 60 } = {}) {
  const d = plays.createPlay(day, { ...P, pre: 0.3 }), s = d.state;
  let n = 0, now = 10, k = 0;
  const draw = () => { now += every / 60; each({ state: s, theme, now, lead: 0, scale: 1, cut: n === 0, eyes: s.qb.id }, n++); };
  draw();
  while (s.phase !== "dead" && k < 900) { d.tick(); if (++k % every === 0 || s.phase === "dead") draw(); }
  for (let i = 0; i < post; i += every) draw();
}

test("hypot2 and hypot3 give Math.hypot's numbers", () => {
  let s = 7;
  const next = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s / 4294967296 - 0.5) * 10 ** ((s % 7) - 3); };
  for (let i = 0; i < 2000; i++) {
    const a = next(), b = next(), c = next();
    assert.ok(Object.is(math.hypot2(a, b), Math.hypot(a, b)));
    assert.ok(Object.is(math.hypot3(a, b, c), Math.hypot(a, b, c)));
  }
  for (const [a, b, c] of [[0, 0, 0], [-0, 0, -0], [NaN, 1, 2], [1, NaN, 2], [1, 2, NaN], [Infinity, NaN, 1], [0, -0, 3]]) {
    assert.ok(Object.is(math.hypot2(a, b), Math.hypot(a, b)));
    assert.ok(Object.is(math.hypot3(a, b, c), Math.hypot(a, b, c)));
  }
});

test("solveInto writes the joints solve() makes", () => {
  const o = rig.basePose(), p = { x: 3, y: 40, facing: 0.7 }, b = { h: 1.05, w: 1.2 };
  const into = rig.solve(o, p, b, 1.1);
  Object.assign(o, { pitch: 0.5, roll: 0.1, twist: 0.3, fall: 0.4, headYaw: 0.2, carries: 0.5 });
  o.hands[1] = [0.4, 0.1, 1.5];
  assert.equal(rig.solveInto(into, o, p, b, 1.1, p.x, p.y), into);
  assert.deepEqual(into, rig.solve(o, p, b, 1.1));
});

// Two sets of joints fed the same frames, one of them letting joints wait.
function pair(every, ask) {
  const eager = cap.createCaptured(clips), lazy = cap.createCaptured(clips, { may: () => true });
  const d = drv.createDriver(clips, theme);
  let worst = 0, stand = 0;
  play((f, n) => {
    const o = d.update(f);
    const a = o.list.map((it) => ({ ...it })), b = o.list.map((it) => ({ ...it }));
    for (const it of a) it.J = eager.joints(it, o.ctx, f.now, 1);
    for (const it of b) it.J = lazy.joints(it, o.ctx, f.now, 1);
    eager.placeHands(a, o.ctx, f.now);
    lazy.placeHands(b, o.ctx, f.now);
    for (let i = 0; i < a.length; i++) {
      const id = a[i].p.id;
      assert.equal(lazy.made(id), eager.made(id), `${id} on frame ${n}`);
      assert.equal(lazy.down(id), eager.down(id));
      if (later.waitingOf(b[i].J)) stand = Math.max(stand, Math.hypot(a[i].J.pelvis[0] - b[i].J.pelvis[0], a[i].J.pelvis[1] - b[i].J.pelvis[1]));
      if (n % ask === ask - 1) worst = Math.max(worst, gap(flat(a[i].J), flat(b[i].J)));
    }
  }, { every });
  return { worst, stand, counts: lazy.counts };
}

test("joints asked for after waiting are the ones made at once", () => {
  const r = pair(2, 12);
  assert.ok(r.counts.waited > 500 && r.counts.woken > 20, JSON.stringify(r.counts));
  assert.equal(r.counts.cut, 0);
  assert.ok(r.worst < 1e-9, `worst ${r.worst}`);
  assert.ok(r.stand < 0.8, `stand-in hips ${r.stand} yards off`);
});

test("joints asked for after older frames were let go stay close", () => {
  const r = pair(2, 80);
  assert.ok(r.counts.cut > 0, JSON.stringify(r.counts));
  assert.ok(r.worst < 0.4, `worst ${r.worst}`);
});

test("the core poses everyone as it does with every figure made at once", () => {
  const run = (on) => {
    later.LATER.on = on;
    try {
      const c = core.createCore({ clips, theme, builds }), out = [];
      play((f, n) => {
        const o = c.update(f);
        if (n % 6 === 0) out.push(o.men.map((m) => [m.id, Float32Array.from(m.fk.gp), m.frame.x, m.frame.y]));
      }, { every: 2, post: 40 });
      assert.deepEqual(c.layerErrors, []);
      return { out, counts: { ...c.driver.captured.counts } };
    } finally { later.LATER.on = true; }
  };
  const was = run(false), now = run(true);
  assert.equal(was.counts.waited, 0);
  assert.ok(now.counts.waited > now.counts.made / 3, JSON.stringify(now.counts));
  let worst = 0;
  was.out.forEach((men, i) => men.forEach(([id, gp, x, y], j) => {
    const [id2, gp2, x2, y2] = now.out[i][j];
    assert.equal(id2, id);
    worst = Math.max(worst, gap(gp, gp2), Math.abs(x - x2), Math.abs(y - y2));
  }));
  assert.ok(worst < 0.01, `worst ${worst}`);
});

test("frames waiting for a man who left the picture are made before they are overwritten", () => {
  const gone = [];
  const frames = later.createFrames((seq) => gone.push(seq));
  const ctx = { state: { phase: "live", t: 0 } };
  const first = frames.of({ ...ctx }, 1), seq = first.seq;
  let at = 0;
  for (let i = 2; i < 2 * later.LATER.limit + 200 && !at; i++) {
    frames.of({ ...ctx }, i);
    if (gone.length && seq < gone.at(-1)) at = i;
    assert.equal(first.seq, seq);
  }
  assert.ok(at > 0);
});

test("a figure handed back on later frames keeps the arms it was made with", () => {
  const eager = cap.createCaptured(clips), lazy = cap.createCaptured(clips, { may: () => true });
  const d = drv.createDriver(clips, theme), kept = new Map();
  const shift = (J, dx, dy) => { for (const p of [J.pelvis, J.chest, J.neck, J.head, ...J.legs.flatMap((l) => [l.hip, l.knee, l.ankle, l.toe]), ...J.arms.flatMap((a) => [a.sh, a.elbow, a.hand])]) { p[0] += dx; p[1] += dy; } };
  // Holds every other figure for a frame, as a caller that thins them does.
  const hold = (C, key, it, ctx, now, again) => {
    let K = kept.get(key);
    if (again && K && K.kind === it.pose.kind && !it.pose.handTarget) {
      shift(K.J, it.x - K.x, it.y - K.y);
      K.J.arms.forEach((a, h) => { for (let c = 0; c < 3; c++) { a.elbow[c] = a.sh[c] + K.arms[h][0][c]; a.hand[c] = a.sh[c] + K.arms[h][1][c]; } });
    } else {
      const J = C.joints(it, ctx, now, 1), off = (a, p) => p.map((v, c) => v - a.sh[c]);
      kept.set(key, (K = { J, kind: it.pose.kind, arms: J.arms.map((a) => [off(a, a.elbow), off(a, a.hand)]) }));
    }
    K.x = it.x; K.y = it.y;
    return (it.J = K.J);
  };
  let worst = 0;
  play((f, n) => {
    const o = d.update(f), again = n % 2 === 1;
    const a = o.list.map((it) => ({ ...it })), b = o.list.map((it) => ({ ...it }));
    for (const it of a) hold(eager, `a${it.p.id}`, it, o.ctx, f.now, again);
    for (const it of b) hold(lazy, `b${it.p.id}`, it, o.ctx, f.now, again);
    eager.placeHands(a, o.ctx, f.now);
    lazy.placeHands(b, o.ctx, f.now);
    if (n % 5 === 0) for (let i = 0; i < a.length; i++) worst = Math.max(worst, gap(flat(a[i].J), flat(b[i].J)));
  }, { every: 2, post: 20 });
  assert.ok(lazy.counts.waited > 500, JSON.stringify(lazy.counts));
  assert.ok(worst < 1e-9, `worst ${worst}`);
});
