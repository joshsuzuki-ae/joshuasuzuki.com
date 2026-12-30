"use strict";

// The broadcast styling of the art on the turf (qb/gfx/overlay/).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const text = (file) => fs.readFileSync(path.join(qb, file), "utf8");

const M = {};
test.before(async () => {
  const files = {
    overlay: "gfx/overlay/index.js", shapes: "gfx/overlay/shapes.js", style: "gfx/overlay/style.js", glsl: "gfx/overlay/glsl.js",
    turf: "js/gameday/turf-art.js", reads: "js/render/read-colors.js", routes: "js/sim/routes.js",
    yardage: "fp/js/yardage.js", plays: "../scripts/gfx-preview/plays.js", three: "js/gameday/vendor/three.module.min.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
});

const snap = (i = 0) => {
  const P = M.plays.PLAYS[i];
  return M.plays.createPlay(JSON.parse(text(`data/first-snaps/${P.date}.json`)), { ...P, pre: 0.05 });
};
const until = (d, done) => { for (let i = 0; i < 3000 && !d.over && !done(d.state); i++) d.tick(); return d.state; };
const routesOf = (s) => s.offense.filter((p) => p.pos !== "OL" && p.pos !== "QB").map((p) => {
  const r = M.routes.buildRoutePath(p.routeKey || "checkdown", p.x < s.ballX ? -1 : 1, p.x, s.los);
  return { id: p.id, x: p.x, y: p.y, pts: r.pts, readNum: p.readNum, block: r.block, check: r.check };
});
const laid = (frame, look = null) => {
  const sh = M.shapes.createShapes(), n = M.shapes.STRIDE;
  M.overlay.layDown(sh, frame, null, look);
  return Array.from({ length: sh.count }, (_, i) => Array.from(sh.data.subarray(i * n, i * n + n)));
};
const dials = (rs, how) => rs.filter((r) => r[16] === M.shapes.KIND.DIAL && r[17] === M.shapes.DIAL[how]);
const ribbons = (rs, how) => rs.filter((r) => r[16] === M.shapes.KIND.RIBBON && r[17] === M.shapes.RIB[how]);

function fakeGpu() {
  const g = {
    target: { name: "hdr" }, draws: 0, jobs: [], scene: null,
    getRenderTarget: () => g.target, setRenderTarget: (t) => { g.target = t; },
    compile: () => {}, compileAsync: (scene, camera) => { g.jobs.push({ scene, camera, target: g.target }); return Promise.resolve(scene); },
    render: (scene) => { g.draws++; g.scene = scene; },
  };
  return g;
}
const eye = () => {
  const c = new M.three.PerspectiveCamera(60, 1.6, 0.06, 1200);
  c.up.set(0, 0, 1); c.position.set(26, 40, 1.9); c.lookAt(30, 60, 0.5); c.updateMatrixWorld(true);
  return c;
};
const view = () => ({ depth: { image: { width: 1280, height: 800 } }, width: 1280, height: 800 });
const light = (sun = [3, 2.8, 2.4], sky = [0.4, 0.45, 0.5], more = {}) => ({
  light: { U: { uSunCol: { value: new M.three.Vector3(...sun) }, uSunDir: { value: new M.three.Vector3(0.5, 0.5, 0.7).normalize() }, uSkyAvg: { value: new M.three.Vector3(...sky) }, uVis: { value: new M.three.Vector4() } }, ...more },
});

test("compile() starts the one program for the canvas and leaves the target as it was", async () => {
  const gpu = fakeGpu(), was = gpu.target, o = M.overlay.createOverlay({ renderer: gpu });
  const job = o.compile();
  assert.ok(job && typeof job.then === "function");
  assert.equal(gpu.jobs.length, 1);
  assert.equal(gpu.jobs[0].target, null);
  assert.ok(gpu.jobs[0].camera.isCamera);
  assert.equal(gpu.target, was);
  assert.equal(o.compile(), job, "a second call waits on the first");
  await job;
  assert.equal(o.compile(), null);
  const mesh = gpu.jobs[0].scene.children[0], mat = mesh.material, version = mat.version, geometry = mesh.geometry;
  assert.ok(geometry.attributes.iA, "the program is built for the layout draw() uses");

  // Snaps, looks and keying all reuse that program and that buffer.
  const s = snap().state, cam = eye(), color = new M.three.Texture();
  for (const look of [null, { id: "night-clear" }, { id: "day-snow", overlay: { snow: true } }]) {
    o.update({ state: s, art: { routes: routesOf(s) } }, null, { look, parts: light() });
    o.draw(gpu, cam, { ...view(), color, exposure: 1.2 });
    o.draw(gpu, cam, view());
  }
  assert.equal(gpu.draws, 6);
  assert.equal(mesh.material, mat); assert.equal(mat.version, version); assert.equal(mesh.geometry, geometry);
  o.dispose();

  // Nothing to compile with, or a failure, is no error.
  assert.equal(M.overlay.createOverlay().compile(), null);
  assert.equal(M.overlay.createOverlay({ renderer: {} }).compile(), null);
  const bad = fakeGpu(), held = bad.target;
  bad.compileAsync = () => { throw new Error("lost"); };
  assert.equal(M.overlay.createOverlay({ renderer: bad }).compile(), null);
  assert.equal(bad.target, held);
});

test("the scene's color and exposure are used when given and not needed", () => {
  const gpu = fakeGpu(), o = M.overlay.createOverlay({ renderer: gpu }), cam = eye(), s = snap().state;
  o.update({ state: s }, null, { look: { id: "afternoon" }, parts: light() });
  o.draw(gpu, cam, view());
  const U = gpu.scene.children[0].material.uniforms;
  assert.equal(U.uKey.value.x, 0); assert.equal(U.tColor.value, null);

  const color = new M.three.Texture();
  const key = (more) => { o.draw(gpu, cam, { ...view(), ...more }); return U.uKey.value.x; };
  const k1 = key({ color, exposure: 1 });
  assert.ok(k1 > 0 && U.uKey.value.y > 0);
  assert.equal(U.tColor.value, color);
  assert.ok(key({ color, exposure: 1.5 }) > k1, "more exposure expects a darker scene");
  assert.ok(key({ color, exposure: 1e6 }) < k1 * 2.1 && key({ color, exposure: 1e-6 }) > k1 / 2.1, "exposure alone cannot throw it far");
  for (const exposure of [undefined, null, NaN, 0]) assert.equal(key({ color, exposure }), k1);
  for (const other of [null, {}, new M.three.DepthTexture(4, 4), new M.three.CubeTexture()]) {
    assert.equal(key({ color: other, exposure: 1 }), 0);
    assert.equal(U.tColor.value, null);
  }
  // Without any light to go by, exposure serves.
  o.update({ state: s }, null, {});
  assert.ok(key({ color, exposure: 1 }) > 0);
  o.dispose();
  assert.equal(U.tColor.value, null);
});

test("the paint follows the look's light", () => {
  const day = M.style.moodOf({ id: "afternoon" }), night = M.style.moodOf({ id: "night-clear" });
  assert.deepEqual(day, { snow: false, night: 0, glow: 1 });
  assert.equal(night.night, 1);
  assert.equal(M.style.moodOf({ id: "day-snow", overlay: { snow: true } }).snow, true);
  assert.equal(M.style.moodOf({ id: "x" }, { light: { look: { weather: { night: 0.35 } } } }).night, 0.35);
  assert.deepEqual(M.style.moodOf({ overlay: { night: 0.5, glow: 0 } }), { snow: false, night: 0.5, glow: 0 });

  const on = M.overlay.lightOn(light(), day);
  assert.ok(on.turf > 0.05 && on.turf < 0.5, `turf ${on.turf}`);
  assert.ok(on.tint.every((c) => c >= 0.88 && c <= 1) && on.tint[0] > on.tint[2], "a faint cast only");
  assert.deepEqual(M.overlay.lightOn(null, day), { tint: [1, 1, 1], turf: 0 });
  const dim = [[1, 1, 1], [0.1, 0.1, 0.12]];
  const bare = M.overlay.lightOn(light(...dim), day).turf;
  const rig = { banks: [{ dir: [0, 0.6, 0.8], color: [1.5, 1.5, 1.5] }, { at: [80, 50, 40], color: [1, 1, 1] }] };
  assert.ok(M.overlay.lightOn(light(...dim, { rig }), night).turf > bare);
  const wx = { lit: true, banks: [{ dir: [0, 0, 1], color: [9, 9, 9], key: true }] };
  assert.equal(M.overlay.lightOn(light(...dim, { look: { weather: wx } }), day).turf, bare, "the key bank is counted once");

  const gpu = fakeGpu(), o = M.overlay.createOverlay({ renderer: gpu }), s = snap().state;
  const parts = light();
  o.update({ state: s }, null, { look: { id: "night-snow", overlay: { snow: true } }, parts });
  o.draw(gpu, eye(), { ...view(), color: new M.three.Texture(), exposure: 1 });
  const U = gpu.scene.children[0].material.uniforms, k = U.uKey.value.x;
  assert.deepEqual([U.uLook.value.x, U.uLook.value.y], [1, 1]);
  assert.ok(U.uTint.value.x > 0.8, "paint stays bright at night");
  parts.light.U.uSunCol.value.multiplyScalar(3);
  o.update({ state: s }, null, { look: { id: "night-snow", overlay: { snow: true } }, parts });
  o.draw(gpu, eye(), { ...view(), color: new M.three.Texture(), exposure: 1 });
  assert.ok(U.uKey.value.x < k);
});

test("read colors keep their hue and gain strength on grass", () => {
  const hue = (c) => new M.three.Color().setRGB(c[0], c[1], c[2]).getHSL({}).h;
  const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const tones = ["td", "first", "loss", "neutral", "gain"].flatMap((t) => Object.values(M.yardage.gainMarkColors(t)));
  for (const hex of [...M.reads.READ_COLORS, "#3ddc84", "#ffd23f", "#ff4d4d", "#ffd600", "#5aa0ff", "#ffbe3c", ...tones]) {
    const c = M.shapes.tint(hex);
    for (const snow of [false, true]) {
      const l = M.style.lift(hex, snow);
      assert.ok(l.every((v) => v >= 0 && v <= 1));
      if (Math.max(...c) - Math.min(...c) < 0.08) continue;
      const d = Math.abs(hue(c) - hue(l));
      assert.ok(Math.min(d, 1 - d) < 0.02, `${hex} moved in hue`);
    }
    if (M.reads.READ_COLORS.includes(hex)) assert.ok(luma(M.style.lift(hex)) >= luma(c) - 1e-6);
  }
  const los = M.shapes.tint(M.style.PAINT.los.color), gain = M.shapes.tint(M.style.PAINT.gain.color);
  assert.ok(los[2] > los[0] + 0.5, "scrimmage stays blue");
  assert.ok(gain[0] > 0.9 && gain[1] > 0.7 && gain[2] < 0.3, "first down stays yellow");
});

test("every route draws a sound path with its head pointing the right way", () => {
  const sh = M.shapes.createShapes(), n = M.shapes.STRIDE;
  for (const key of Object.keys(M.routes.ROUTES)) for (const x of [4, 12, 24]) for (const los of [40, 92]) {
    const r = M.routes.buildRoutePath(key, -1, x, los);
    if (r.block || !r.pts || !r.pts.length) continue;
    const pts = M.turf.clipDepth([{ x, y: los + 0.4 }, ...r.pts], los + 21);
    const p = M.shapes.smooth(pts, { bend: 1.1, room: 1.7 });
    if (p.length < 2) continue;
    assert.ok(p.length <= 40, `${key}: ${p.length} points`);
    assert.deepEqual(p[0], { x, y: los + 0.4 });
    const end = pts[pts.length - 1];
    assert.ok(Math.hypot(p.at(-1).x - end.x, p.at(-1).y - end.y) < 2.6, `${key} at ${x}, ${los} ends astray`);
    sh.begin();
    sh.ribbon(p, M.shapes.RIB.ROUTE, "#ff0000", 0.4, 1, null, { head: 1.5, half: 0.75 });
    assert.ok(sh.data.subarray(0, sh.count * n).every(Number.isFinite));
    const last = (sh.count - 1) * n;
    assert.ok(sh.data[last + 20] > 0, `${key} has a head`);
    if (los === 40 && ["hitch", "stick", "curl", "comeback"].includes(key)) assert.ok(sh.data[last + 3] < -0.4, `${key} comes back to the quarterback`);
  }
  assert.deepEqual(M.shapes.smooth([{ x: 0, y: 0 }, { x: NaN, y: 1 }]), []);
});

test("cues hold their pixels, grow with the figures and stay few", () => {
  const d = snap(), s = d.state, routes = routesOf(s);
  const art = { routes, keyDefender: s.defense[6].id, hoverId: s.defense[7].id };
  const one = laid({ state: s, art }), big = laid({ state: s, art, scale: 1.75 });
  assert.ok(one.length < 150, `${one.length} shapes`);
  for (const r of one) if (r[16] <= M.shapes.KIND.DIAL) assert.ok(r[19] >= 1.5 && r[24] > 0 && r[25] > 0, "a least width and a keyline");
  assert.ok(ribbons(big, "ROUTE")[0][5] > ribbons(one, "ROUTE")[0][5]);
  assert.ok(dials(big, "CLOCK")[0][4] > dials(one, "CLOCK")[0][4]);
  assert.ok(Math.abs(dials(big, "RING")[0][4] - 0.95 * 1.75) < 1e-4);
  // The route in focus is drawn over the rest, which step back.
  const id = routes.find((r) => !r.block).id, f = laid({ state: s, art: { routes, focusId: id }, coach: true });
  assert.equal(f[f.length - 1][17], M.shapes.RIB.FOCUS);
  assert.ok(Math.max(...ribbons(f, "ROUTE").map((r) => r[15])) < Math.max(...ribbons(one, "ROUTE").map((r) => r[15])));

  // The reticle closes in over the flight.
  until(d, (q) => q.phase === "air");
  const at = (k) => dials(laid({ state: { ...s, t: s.ball.releaseT + s.ball.T * k } }), "RETICLE")[0];
  assert.ok(Math.abs(at(0.25)[9] - 0.25) < 1e-3 && Math.abs(at(0.75)[9] - 0.75) < 1e-3);
  assert.ok(at(0.5)[20] > 1, "it opens up when seen edge on");
  assert.equal(M.style.flight({ t: 1, ball: {} }), 1);
});

test("the gain mark grows smoothly behind the carrier", () => {
  const s = until(snap(), (q) => q.phase === "live");
  let was = 0;
  for (let span = 0; span < 12; span += 0.05) {
    const rs = laid({ state: s, coach: true, lines: false, art: { gainMark: { fromY: 40, toY: 40 + span, x: 20 } } });
    assert.ok(rs.every((r) => r.every(Number.isFinite)));
    assert.equal(dials(rs, "SPOT").length, 1);
    const a = ribbons(rs, "ARROW")[0], head = a ? a[20] : 0;
    assert.ok(head - was < 0.4 && head >= was - 1e-6, `head jumps at ${span}`);
    was = head;
  }
});

test("the shader and the records agree", () => {
  const { VERT, FRAG } = M.glsl;
  for (const a of ["iA", "iB", "iC", "iD", "iE", "iF", "iG"]) assert.ok(VERT.includes(a));
  assert.equal(M.shapes.STRIDE, 28);
  for (const [name, v] of Object.entries({ CLOCK: 1, RETICLE: 2, ZONE: 3, KEY: 4, TELE: 5, SPOT: 6, RUSH: 7, DOT: 8 })) {
    assert.equal(M.shapes.DIAL[name], v);
    assert.ok(FRAG.includes(`how == ${v}`), name);
  }
  assert.deepEqual([M.shapes.RIB.LINE, M.shapes.RIB.FOCUS, M.shapes.RIB.MARK, M.shapes.RIB.ARROW], [0, 2, 4, 5]);
  assert.ok(!/\b(half|input|output|filter|sample|active|common)\b\s*[=,;]/.test((FRAG + VERT).replace(/\/\/.*$/gm, "")), "no reserved words");
});
