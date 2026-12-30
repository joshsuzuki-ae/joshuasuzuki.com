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
  return M.plays.createPlay(JSON.parse(text(`../scripts/fixtures/first-snaps/${P.date}.json`)), { ...P, pre: 0.05 });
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

// ---- Routes as drawn.
const gap = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const turnOf = (a, b, c) => { const t = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x); return Math.abs(Math.atan2(Math.sin(t), Math.cos(t))); };
const offPath = (q, path) => {
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1e-9;
    const t = Math.max(0, Math.min(1, ((q.x - a.x) * (b.x - a.x) + (q.y - a.y) * (b.y - a.y)) / L2));
    best = Math.min(best, Math.hypot(q.x - a.x - (b.x - a.x) * t, q.y - a.y - (b.y - a.y) * t));
  }
  return best;
};
// The path and arrowhead the pass draws for one route.
function drawnRoute(s, rt, { scale = 1, focus = false, read = true, known = false } = {}) {
  const one = { ...rt, id: "r", readNum: read ? 1 : 0 };
  const frame = known
    ? { state: { ...s, phase: "live", byId: { r: { x: rt.x, y: rt.y } } }, art: { knownRoutes: [one] } }
    : { state: s, art: { routes: [one], focusId: focus ? "r" : null } };
  const rs = ribbons(laid({ ...frame, scale, coach: true, lines: false }), known ? "TRACE" : focus ? "FOCUS" : "ROUTE");
  assert.ok(rs.length > 0, `${rt.key} is drawn`);
  assert.ok(rs.every((r) => r.every(Number.isFinite)));
  const last = rs[rs.length - 1];
  const path = [...rs.map((r) => ({ x: r[0], y: r[1] })), { x: last[0] + last[2] * last[4], y: last[1] + last[3] * last[4] }];
  return { path, recs: rs.map((r) => r.slice(0, 5)), head: last[20], half: last[21], h: last[5], dx: last[2], dy: last[3] };
}
// Desktop, a narrow window and portrait, as qb/gfx/qb1/backend.js scales figures.
const SIZES = [1, 1.3, 1.75].flatMap((scale) => [false, true].flatMap((focus) => [true, false].map((read) => ({ scale, focus, read }))));

function checkRoute(s, rt, sizes = SIZES) {
  const pts = M.turf.clipDepth([{ x: rt.x, y: rt.y + 0.4 }, ...rt.pts], s.los + 21);
  const truth = pts.filter((p, i) => !i || gap(p, pts[i - 1]) > 1e-3);
  if (truth.length < 2) return null;
  const what = `${rt.key} from ${rt.x.toFixed(1)}, ${rt.y.toFixed(1)}`;
  const end = truth[truth.length - 1], n = truth.length;
  const first = drawnRoute(s, rt, sizes[0]);
  const stray = gap(first.path[first.path.length - 1], end);
  assert.ok(stray <= 1.001, `${what}: tip strays ${stray.toFixed(2)} yd`);
  assert.ok(gap(first.path[0], truth[0]) < 1e-3);
  assert.ok(first.path.length <= 40, `${what}: ${first.path.length} points`);
  const l2 = gap(truth[n - 2], end), turn = n > 2 ? turnOf(truth[n - 3], truth[n - 2], end) : 0;
  if (turn <= 1.9) assert.ok(stray <= 0.61, `${what}: tip of a break strays ${stray.toFixed(2)} yd`);
  // Every real corner is still there.
  for (let i = 1; i < n - 1; i++) {
    const a = truth[i - 1], b = truth[i], c = truth[i + 1], t = turnOf(a, b, c);
    if (t < 0.3 || gap(a, b) < 1 || gap(b, c) < 1) continue;
    const off = offPath(b, first.path);
    assert.ok(off < 0.8, `${what}: corner ${i} lost by ${off.toFixed(2)} yd`);
  }
  // A real final break keeps its heading.
  if (n > 2 && l2 >= 1 && turn > 0.45 && turn <= 1.9) {
    const ux = (end.x - truth[n - 2].x) / l2, uy = (end.y - truth[n - 2].y) / l2;
    assert.ok(first.dx * ux + first.dy * uy > 0.97, `${what}: final break turned away`);
  }
  if (n > 2 && turn > 2.1) {
    const l1 = gap(truth[n - 3], truth[n - 2]), ux = (truth[n - 2].x - truth[n - 3].x) / l1, uy = (truth[n - 2].y - truth[n - 3].y) / l1;
    assert.ok(first.dx * ux + first.dy * uy < -0.3, `${what}: hook does not come back`);
  }
  for (const size of sizes) {
    const r = size === sizes[0] ? first : drawnRoute(s, rt, size);
    assert.deepEqual(r.recs, first.recs, `${what}: ${JSON.stringify(size)} moves the path`);
    assert.ok(r.head > 0 && r.half > r.h, `${what}: head ${r.head} at ${JSON.stringify(size)}`);
  }
  return first;
}

test("every route keeps its shape and its end at every size, focused or not", () => {
  const base = snap().state;
  let count = 0;
  for (const key of Object.keys(M.routes.ROUTES)) for (const [x, back] of [[6, 0], [9, 0], [14, 0], [20, 0], [24, 5]]) for (const los of [40, 92]) {
    const r = M.routes.buildRoutePath(key, -1, x, los);
    if (r.block || !r.pts || !r.pts.length) continue;
    const s = { ...base, los };
    // Every size in the open field; the two extremes near the goal line.
    if (checkRoute(s, { key, x, y: los - back, pts: r.pts, check: r.check }, los === 40 ? SIZES : [SIZES[0], SIZES[10]])) count++;
  }
  assert.ok(count > 300, `${count} routes`);
  assert.deepEqual(M.shapes.smooth([{ x: 0, y: 0 }, { x: NaN, y: 1 }]), []);
});

test("routes of real plays keep their shape at every size", () => {
  const days = fs.readdirSync(path.join(qb, "data/first-snaps")).filter((f) => f.endsWith(".json")).sort();
  let count = 0;
  for (const f of days.filter((_, i) => i % 6 === 4)) {
    const day = JSON.parse(text(`data/first-snaps/${f}`));
    for (const book of Object.keys(day.books)) {
      const s = M.plays.createPlay(day, { book, pick: "hold", pre: 0.05 }).state;
      for (const p of s.offense) {
        if (p.pos === "OL" || p.pos === "QB") continue;
        const key = p.routeKey || "checkdown", r = M.routes.buildRoutePath(key, p.x < s.ballX ? -1 : 1, p.x, s.los);
        if (r.block || !r.pts.length) continue;
        if (checkRoute(s, { key, x: p.x, y: p.y, pts: r.pts, check: r.check }, [SIZES[0], SIZES[2], SIZES[8], SIZES[10], SIZES[11]])) count++;
      }
    }
  }
  assert.ok(count > 100, `${count} routes`);
});

test("short breaks survive and hooks end near the spot", () => {
  const s = { ...snap().state, los: 40 };
  const route = (key, mod) => ({ key, x: 16, y: 40, pts: M.routes.buildRoutePath(key, -1, 16, 40, mod).pts });
  for (const scale of [1, 1.75]) for (const focus of [false, true]) {
    // The snag's last 1.56 yd turns in.
    for (const mod of [null, { depth: 4 }, { depth: 9 }]) {
      const rt = route("snag", mod), [b, c] = rt.pts, r = drawnRoute(s, rt, { scale, focus });
      assert.ok(offPath(b, r.path) < 0.1, "the snag's corner is kept");
      assert.ok(r.dx * (c.x - b.x) / gap(b, c) + r.dy * (c.y - b.y) / gap(b, c) > 0.99, "the snag's head follows its break");
      assert.ok(gap(r.path[r.path.length - 1], c) < 0.5);
    }
    for (const key of ["stick", "hitch", "curl", "comeback"]) {
      const rt = route(key), r = drawnRoute(s, rt, { scale, focus }), end = rt.pts[rt.pts.length - 1];
      assert.ok(r.dy < -0.4, `${key} comes back to the quarterback`);
      assert.ok(gap(r.path[r.path.length - 1], end) <= (key === "stick" || key === "hitch" ? 1.001 : 0.6), `${key} ends near the spot`);
      assert.ok(r.head >= 0.95, `${key} keeps a head that reads`);
    }
    // A short last leg takes a smaller head than a long one.
    const long = drawnRoute(s, route("go"), { scale, focus }).head;
    assert.ok(Math.abs(long - 1.5 * (focus ? 1.15 : 1) * (1 + (scale - 1) / 2)) < 1e-4, "a long leg keeps the full head");
    assert.ok(drawnRoute(s, route("stick"), { scale, focus }).head < long);
    if (scale > 1) for (const key of ["hitch", "snag"]) assert.ok(drawnRoute(s, route(key), { scale, focus }).head < long);
  }
  // A fitted head still grows with focus and with the figures.
  const stick = (o) => drawnRoute(s, route("stick"), o).head;
  assert.ok(stick({ focus: true }) > stick({}) && stick({ scale: 1.75 }) > stick({}));
  // Remembered after the snap, a route has the same end.
  for (const key of ["stick", "snag", "out"]) {
    const rt = { ...route(key), y: 40.4 }, pre = drawnRoute(s, { ...rt, y: 40 }), post = drawnRoute(s, rt, { known: true, scale: 1.75 });
    assert.ok(gap(pre.path[pre.path.length - 1], post.path[post.path.length - 1]) < 1e-3);
  }
  // However large a head is asked for, the tip stays put.
  const rt = route("stick"), pts = [{ x: 16, y: 40.4 }, ...rt.pts];
  const far = M.shapes.smooth(pts, { bend: 1.5, room: 4 });
  assert.ok(gap(far[far.length - 1], pts[2]) <= M.shapes.STRAY + 1e-6);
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

test("remembered routes are held back on snow and any other rectangle still draws", () => {
  const s = snap().state, snow = { id: "day-snow", overlay: { snow: true } };
  const r = s.offense[s.offense.length - 1], rt = { id: r.id, x: r.x, y: r.y, pts: [{ x: r.x, y: r.y + 12 }], readNum: 1 };
  const frame = { state: { ...s, phase: "live" }, coach: true, lines: false, art: { knownRoutes: [rt] } };
  const clear = ribbons(laid(frame), "TRACE")[0], white = ribbons(laid(frame, snow), "TRACE")[0];
  assert.ok(white[15] < clear[15] && white[15] > 0.45, "a little softer on snow, still there");
  assert.ok(white[24] > clear[24] && white[25] > clear[25] && white[25] < 0.7, "a keyline, lighter than other snow edges");

  const sh = M.shapes.createShapes(), art = M.style.createStyler(sh);
  sh.begin(); art.begin({ s, snow: false, scale: 1 });
  art.cue("later");
  art.rect(30, 50, 20, 44, "#ff8800", 0.2, 0.6);
  art.rect(0, 0, 0, 5, "#ff8800");
  art.rect(0, 0, 5, 5, "#ff8800", 0, 0);
  art.end();
  assert.equal(sh.count, 1);
  const b = Array.from(sh.data.subarray(0, M.shapes.STRIDE));
  assert.deepEqual([b[16], b[17], b[0], b[1], b[3], b[4], b[5]], [M.shapes.KIND.BAND, 1, 25, 50, -1, 6, 5]);
  assert.ok(Math.abs(b[6] - 0.2) < 1e-6 && Math.abs(b[7] - 0.6) < 1e-6, "it fades from its first edge");
  // The gain mark keeps its one band.
  const mark = laid({ state: s, coach: true, lines: false, art: { gainMark: { fromY: 40, toY: 48, x: 20 } } }).filter((q) => q[16] === M.shapes.KIND.BAND);
  assert.deepEqual(mark.map((q) => q[17]), [0]);
});

test("shapes given numbers that are not finite are left out", () => {
  const sh = M.shapes.createShapes(), { RIB, DIAL } = M.shapes, pts = [{ x: 0, y: 0 }, { x: 0, y: 5 }, { x: 5, y: 5 }];
  sh.begin();
  sh.ribbon(pts, RIB.ROUTE, "#ffffff", Infinity, 1);
  sh.ribbon(pts, RIB.ROUTE, "#ffffff", 0.3, 1, null, { dash: [NaN, 1] });
  sh.ribbon(pts, RIB.ROUTE, "#ffffff", 0.3, 1, null, { fade: NaN });
  sh.dial(0, 0, 1, 0.1, DIAL.CLOCK, "#ffffff", 1, null, { share: NaN });
  sh.dial(0, 0, Infinity, 0.1, DIAL.RING, "#ffffff", 1);
  sh.beam(0, 0, 1, 0.2, NaN, "#ffffff", 0.5);
  sh.band(0, 0, 10, 5, "#ffffff", NaN, 1, 5);
  assert.equal(sh.count, 0);
  sh.dial(0, 0, 1, 0.1, DIAL.RING, "#ffffff", 1);
  assert.equal(sh.count, 1);
});

test("reduced motion is followed when it changes", () => {
  const s = until(snap(), (q) => q.phase === "live" && q.t > 0.5), sh = M.shapes.createShapes(), n = M.shapes.STRIDE;
  const frame = { state: { ...s, t: 1.11, pressure: { ...s.pressure, ttc: 0.3 } }, lines: false };
  const glow = () => { M.overlay.layDown(sh, frame); for (let i = 0; i < sh.count; i++) if (sh.data[i * n + 16] === M.shapes.KIND.DIAL) return sh.data[i * n + 27]; };
  const query = { matches: false };
  globalThis.matchMedia = () => query;
  try {
    const beating = glow();
    query.matches = true;
    const still = glow();
    assert.ok(beating > still);
    query.matches = false;
    assert.equal(glow(), beating);
  } finally { delete globalThis.matchMedia; }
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
