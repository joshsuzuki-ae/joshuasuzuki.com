"use strict";

// The new renderer's art on the turf (qb/gfx/overlay/).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const text = (file) => fs.readFileSync(path.join(qb, file), "utf8");
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const mods = {};
test.before(async () => {
  const files = {
    plan: "gfx/overlay/plan.js", shapes: "gfx/overlay/shapes.js", overlay: "gfx/overlay/index.js",
    scene: "js/gameday/scene.js", turf: "js/gameday/turf-art.js", motion: "js/gameday/motion.js",
    engine: "js/sim/engine.js", vision: "js/sim/vision.js", knobs: "js/sim/knobs.js", field: "js/sim/field.js",
    routes: "js/sim/routes.js", plays: "../scripts/gfx-preview/plays.js", three: "js/gameday/vendor/three.module.min.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (mods[k] = await load(f))));
});

const snap = (i = 0) => {
  const P = mods.plays.PLAYS[i];
  return mods.plays.createPlay(JSON.parse(text(`data/first-snaps/${P.date}.json`)), { ...P, pre: 0.05 });
};
const until = (d, done) => { for (let i = 0; i < 3000 && !d.over && !done(d.state); i++) d.tick(); return d.state; };
const recorder = () => {
  const calls = [], art = { calls };
  for (const k of ["line", "disc", "ring", "wedge", "rect", "blob"]) art[k] = (...a) => calls.push([k, ...JSON.parse(JSON.stringify(a))]);
  return art;
};
const drawn = (frame, look, how) => { const art = recorder(); mods.plan.drawArt(art, mods.plan.readFrame(frame, look), how); return art.calls; };
const routesOf = (s) => s.offense.filter((p) => p.pos !== "OL" && p.pos !== "QB").map((p) => {
  const r = mods.routes.buildRoutePath(p.routeKey || "checkdown", p.x < s.ballX ? -1 : 1, p.x, s.los);
  return { id: p.id, x: p.x, y: p.y, pts: r.pts, readNum: p.readNum, block: r.block, check: r.check };
});
const visionOn = (s, angle = 0.3, now = 5) => {
  const v = { ...mods.vision.visionFor(s, mods.knobs.KNOBS), angle }, mem = new Map();
  mods.vision.rememberAll(mem, s, now - 0.2);
  mods.vision.updateMemory(mem, s, v, now);
  return { v, mem, now };
};
const everything = (s, routes) => ({
  routes, knownRoutes: routes, focusId: routes[0].id, hoverId: s.defense[6].id, keyDefender: s.defense[7].id,
  reveal: true, tele: [{ x: 20, y: s.los + 8, fill: true }, { x: 30, y: s.los + 12, r: 2, color: "#ff0000" }],
  gainMark: { fromY: s.los, toY: s.los + 9, x: 30 }, aids: { ghost: 0.5 },
});

// ---- Drift from today's renderer.
const between = (src, from, to) => {
  const a = src.indexOf(from), b = a < 0 ? -1 : src.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `cannot find "${from}" ... "${to}"`);
  return src.slice(a, b);
};
function theirs() {
  const src = between(text("js/gameday/scene.js"), "// Art on the turf.", "art.end();");
  // Skip the contact blobs, which open the block in a loop over the players.
  const loop = src.search(/^    for \(const it of list\)/m), end = loop < 0 ? -1 : src.indexOf("\n    }\n", loop);
  const at = end < 0 ? -1 : end + 7;
  assert.ok(at > 0, "cannot find the art in scene.js");
  return src.slice(at);
}
const ours = () => between(text("gfx/overlay/plan.js"), "// ---- As in scene.js.", "// ---- End.");
const code = (src) => src.replace(/\/\/.*$/gm, "");

test("the overlay reads every field the art block of scene.js reads", () => {
  const reads = (src) => [...new Set([...code(src).matchAll(/\b(view|aids|frame|atm|s(?:\.qb|\.ball|\.qbEyes|\.pressure)?|rt|g|z|a|m|r|d|vis)\.([A-Za-z_]\w*)/g)].map((x) => x[0]))].sort();
  const want = reads(theirs()), have = reads(ours().replace(/\bbyId\b/g, "s.byId"));
  assert.ok(want.length > 30);
  assert.deepEqual(have, want, "qb/gfx/overlay/plan.js and the art block of qb/js/gameday/scene.js have drifted apart");
  // And uses the same colors and sizes.
  const literals = (src) => [...new Set([...code(src).matchAll(/"#[0-9a-f]{6}"|(?<![\w.])\d*\.?\d+(?![\w])/g)].map((x) => x[0]))].sort();
  assert.deepEqual(literals(ours()), literals(theirs()));
});

test("today's art block and the overlay lay down the same shapes", () => {
  const { scene, turf, motion, engine, vision, field } = mods;
  const env = { clipDepth: turf.clipDepth, readColor: scene.readColor, eyeWedgeShown: scene.eyeWedgeShown, pocketClockShown: scene.pocketClockShown,
    seen: vision.seen, predictRoute: engine.predictRoute, aheadX: motion.aheadX, aheadY: motion.aheadY, FIELD_WIDTH: field.FIELD_WIDTH,
    // Rings under drawn bodies are placed apart (drawnSpots); here both use the simulated spots.
    qbBody: null, under: [0, 0], coneTurn: { sample: (k, t, a) => a } };
  const names = [...Object.keys(env), "art", "s", "view", "frame", "atm", "vis", "lead", "figScale", "presnap", "aids", "flowing", "cut"];
  const run = new Function(...names, theirs());
  let total = 0;
  const compare = (frame, snow = false) => {
    // As js/gameday/world.js fills the view and scene.js reads it.
    const s = frame.state, view = { ...frame.art, huddle: !!frame.huddle, replay: !!frame.replay, tape: frame.tape || null, vision: frame.vision || null, coach: !!(frame.coach || (frame.art && frame.art.coach)) };
    const lead = Math.min(Math.max(view.tape ? view.tape.fraction * engine.DT : frame.lead || 0, 0), 0.05);
    const flowing = !view.tape && !view.replay && !view.huddle && ["live", "air", "yac"].includes(s.phase);
    const art = recorder();
    run(...Object.values(env), art, s, view, frame, { snow: snow ? 1 : 0 }, view.vision, lead, frame.scale || 1, s.phase === "presnap", view.aids || {}, flowing, false);
    assert.deepEqual(drawn(frame, snow ? { overlay: { snow: true } } : null), art.calls, `${s.phase}: ${Object.keys(frame)}`);
    total += art.calls.length;
  };
  const d = snap(1), s = d.state, routes = routesOf(s);
  routes.push({ ...routes[0], id: "x", readNum: 0, check: true, block: false }, { ...routes[0], id: "y", readNum: 0, check: false, block: false }, { ...routes[0], block: true });
  const all = () => {
    const art = everything(s, routes);
    compare({ state: s, lead: 0.01 });
    compare({ state: s, art, lead: 0.01, scale: 1.75 });
    compare({ state: s, art: { ...art, focusId: null, gainMark: { fromY: 40, toY: 39, color: "#ff4d4d" } } }, true);
    compare({ state: s, art, vision: visionOn(s), huddle: false }, true);
    compare({ state: s, art, coach: true, eyes: s.qb.id });
    compare({ state: s, art: { ...art, coach: true } });
    compare({ state: s, art, huddle: true, eyes: s.qb.id });
    compare({ state: s, art, eyes: s.qb.id, vision: null });
    compare({ state: s, art, replay: true, tape: { step: 30, fraction: 0.5, phase: "live" } });
    compare({ state: s, art: { gainMark: { fromY: 50, toY: 50.05 } } });
  };
  all();
  until(d, (q) => q.phase === "live" && q.t > 0.8); all();
  until(d, (q) => q.phase === "air"); assert.equal(s.phase, "air"); all();
  d.finish(); all();
  // Cover the assignments this one play lacks.
  const keep = s.defense.map((p) => p.ai);
  s.zones = { ...s.zones, zz: { kind: "deep", lx: 10, ld: 15 }, yy: { kind: "under", lx: 30, ld: 6 } };
  s.defense[0].ai = { assign: { t: "zone", zone: "zz" } };
  s.defense[1].ai = { assign: { t: "zone", zone: "yy" } };
  s.defense[2].ai = { assign: { t: "man", targetId: s.receivers[0].id } };
  s.defense[3].ai = { assign: { t: "rush" } };
  all();
  s.defense.forEach((p, i) => (p.ai = keep[i]));
  assert.ok(total > 500, `${total} shapes compared`);
});

test("frame defaults follow today's world", () => {
  const { plan, engine } = mods, d = snap(), s = d.state;
  const F = plan.readFrame({ state: s });
  assert.deepEqual({ ...F.aids }, {});
  assert.equal(F.scale, 1); assert.equal(F.lead, 0); assert.equal(F.vis, null); assert.equal(F.snow, false);
  assert.equal(plan.readFrame({ state: s, lead: 1 }).lead, 0.05);
  until(d, (q) => q.phase === "live" && q.t > 0.6);
  assert.deepEqual(drawn({ state: s }).map((c) => c[0]), ["wedge", "ring", "ring"]);
  assert.deepEqual(drawn({ state: s, art: { vision: visionOn(s), huddle: true } }), drawn({ state: s }), "vision and huddle come from the frame alone");
  assert.deepEqual(drawn({ state: s, eyes: s.qb.id }).map((c) => c[0]), ["ring", "ring"]);
  assert.equal(drawn({ state: s, coach: true }).length, 0);
  assert.equal(drawn({ state: s, huddle: true }).length, 0);
  assert.equal(drawn({ state: s }).filter((c) => c[0] === "line").length, 0, "no ghosts of routes without aids");
  assert.ok(drawn({ state: s, art: { aids: { ghost: 0.5 } } }).some((c) => c[0] === "line"));
  // A tape leaves QB1's state dead, so only the tape's own marks show.
  d.finish();
  const tape = { state: s, replay: true, tape: { step: 20, fraction: 0.5, phase: "live" }, art: { tele: [{ x: 10, y: 70 }] } };
  assert.equal(plan.readFrame(tape).lead, 0.5 * engine.DT);
  assert.deepEqual(drawn(tape).map((c) => c.slice(0, 3)), [["ring", 10, 70]]);
});

test("today's numbers for lines and snow edges", () => {
  const src = text("js/gameday/scene.js"), { LINES, linesFor } = mods.plan;
  assert.ok(src.includes(`mkLine("${LINES.los.color}", ${LINES.los.alpha})`) && src.includes(`mkLine("${LINES.gain.color}", ${LINES.gain.alpha})`));
  assert.ok(src.includes(`losLine.scale.set(FIELD_WIDTH, ${LINES.width}, 1)`));
  assert.ok(src.includes("clamp( px * 1.6, 0.16, 0.5 )") && src.includes("uGainEdge ) - 0.1 - edge * 0.5"));
  const state = { los: 40, togo: 10 };
  assert.deepEqual(linesFor({ state }).map((l) => l.y), [40, 50]);
  assert.deepEqual(linesFor({ state, lines: false }), []);
  assert.deepEqual(linesFor({ state: { los: 95, togo: 5 } }).map((l) => l.y), [95], "goal to go");
});

test("rings sit under the drawn player", async () => {
  const { toWorld } = await load("gfx/anim/skeleton.js"), s = snap().state, d = s.defense[6];
  const frame = { x: d.x + 0.3, y: d.y, face: 0.7, k: 1.75 };
  const man = { id: d.id, frame, owned: 1, leaving: 0, base: { p: [0, 1, 0] }, pose: { p: [0.4, 1, 0.5] } };
  const core = { list: [{ p: d, x: frame.x, y: frame.y }, { p: s.qb, x: 3, y: 4 }], men: [man] };
  const spot = mods.plan.drawnSpots(core), want = toWorld(frame, man.pose.p);
  const ring = drawn({ state: s, coach: true, scale: 1.75, art: { hoverId: d.id } }, null, { spot })[0];
  assert.ok(Math.hypot(ring[1] - want[0], ring[2] - want[1]) < 1e-9);
  assert.equal(ring[3], 0.95 * 1.75);
  assert.deepEqual(spot(s.qb.id), [3, 4]);
  man.owned = 0;
  assert.deepEqual(mods.plan.drawnSpots(core)(d.id), [frame.x, frame.y]);
  assert.equal(mods.plan.drawnSpots(null)(d.id), null);
});

// ---- Shapes.
const records = (sh) => Array.from({ length: sh.count }, (_, i) => Array.from(sh.data.subarray(i * 20, i * 20 + 20)));

test("shapes cover the ground turf-art covers", () => {
  const THREE = mods.three, real = mods.turf.createTurfArt(), mine = mods.shapes.createShapes(2);
  const pts = [{ x: 10, y: 40 }, { x: 10, y: 48 }, { x: 18, y: 53 }];
  // Area of today's triangles in one call.
  const area = (f) => {
    real.begin(); f(real); real.end();
    const g = real.mesh.geometry, P = g.attributes.position.array, I = g.index.array;
    let A = 0;
    for (let i = 0; i < g.drawRange.count; i += 3) {
      const [a, b, c] = [I[i] * 3, I[i + 1] * 3, I[i + 2] * 3];
      A += Math.abs((P[b] - P[a]) * (P[c + 1] - P[a + 1]) - (P[c] - P[a]) * (P[b + 1] - P[a + 1])) / 2;
    }
    mine.begin(); f(mine);
    let B = 0;
    for (const r of records(mine)) {
      const [L, h, p, q] = r.slice(4, 8);
      if (r[16] === mods.shapes.KIND.BAR) {
        for (let t = 0; t < L; t += 0.001) if (p <= 0 || (t + 0.0005 + r[10]) % q < p) B += 0.002 * h;
        if (r[8] < 50) B += Math.PI * h * h; // today's joint disc
      } else if (r[16] === mods.shapes.KIND.OVAL) B += p > 0 ? Math.PI * ((L + p) * (h + p) - (L - p) * (h - p)) * q : Math.PI * L * h;
      else B += L * h;
    }
    return [A, B];
  };
  for (const f of [
    (a) => a.line(pts, "#ff0000", 0.36, 0.9, null, 1.1),
    (a) => a.line(pts, "#ff0000", 0.25, 0.9, [0.7, 0.5], 0.85),
    (a) => a.ring(20, 50, 1.35, 0.17, "#3ddc84", 0.95, 40, 1.35, 0.4),
    (a) => a.ring(20, 50, 6, 0.12, "#5aa0ff", 0.75, 40, 4),
    (a) => a.disc(20, 50, 3.6, "#ffbe3c", 0.13, 28, 2.6),
    (a) => a.wedge(20, 50, 1.2, 0.16, 16, "#ffffff", 0.1),
    (a) => a.rect(0.4, 50, 50, 44, "#58c8ff", 0.16, 0.34),
  ]) {
    const [A, B] = area(f);
    assert.ok(Math.abs(A - B) / A < 0.03, `${f}: ${A} vs ${B}`);
  }
  mine.begin();
  mine.rect(0, 50, 10, 44, "#58c8ff", 0.16, 0.34);
  mine.ring(0, 0, 1, 0.1, "#ffffff", 1, 40, 1, 0);
  mine.line([{ x: NaN, y: 0 }, { x: 1, y: 1 }], "#ffffff", 1);
  const [r, least] = records(mine);
  assert.equal(mine.count, 2);
  assert.deepEqual([r[3], +r[15].toFixed(2), +r[17].toFixed(2)], [-1, 0.16, 0.34], "a band fades from its first edge");
  assert.ok(Math.abs(least[7] - 1 / 40) < 1e-6, "an empty clock keeps one step, as today");
  const c = new THREE.Color("#58c8ff"), got = new THREE.Color().setRGB(r[12], r[13], r[14], THREE.SRGBColorSpace);
  assert.equal(got.getHex(), c.getHex());
});

test("snow asks for the heavier outlines", () => {
  const s = snap().state, sh = mods.shapes.createShapes(), frame = { state: s, art: { routes: routesOf(s) } };
  const look = { overlay: { snow: true } };
  mods.overlay.layDown(sh, frame);
  const clear = records(sh);
  mods.overlay.layDown(sh, frame, null, look);
  const snow = records(sh);
  assert.equal(snow.length, clear.length + 1);
  assert.equal(snow.filter((r) => r[16] === mods.shapes.KIND.SEAL).length, 1);
  assert.equal(snow.filter((r) => r[18] === mods.shapes.FLAG.FOG).length, 2);
  assert.ok(Math.abs(snow[3][5] - clear[2][5] - 0.04) < 1e-5 && Math.abs(snow[3][15] - 0.7) < 1e-5);
});

// ---- The pass.
function fakeGpu() {
  const g = { draws: 0, compiles: 0, scene: null, getRenderTarget: () => null, compile: () => g.compiles++, render: (scene) => { g.draws++; g.scene = scene; } };
  return g;
}
const eye = (THREE) => {
  const c = new THREE.PerspectiveCamera(60, 1.6, 0.06, 1200);
  c.up.set(0, 0, 1); c.position.set(26, 40, 1.9); c.lookAt(30, 60, 0.5); c.updateMatrixWorld(true);
  return c;
};

test("one draw for a full frame and none for an empty one", async () => {
  const { createStateOverlay } = await load("fp/js/view.js");
  const gpu = fakeGpu(), o = mods.overlay.createOverlay({ renderer: gpu }), cam = eye(mods.three);
  const target = { depth: { image: { width: 800, height: 500 } }, width: 800, height: 500 }, draw = o.draw;
  assert.equal(o.ownsLines, true);
  draw(gpu, cam, target);
  assert.equal(gpu.compiles, 1); assert.equal(gpu.draws, 0);
  const s = snap().state, routes = routesOf(s), many = Array.from({ length: 30 }, () => routes).flat();
  o.update({ state: s, vision: visionOn(s), art: everything(s, many) }, null, { look: { vision: { grey: 0.5, amount: 0.3, tint: [0, 0, 0] } } });
  draw(gpu, cam, target);
  assert.equal(gpu.draws, 1);
  const mesh = gpu.scene.children[0];
  assert.ok(o.count > 256);
  assert.equal(mesh.geometry.instanceCount, o.count);
  assert.equal(mesh.geometry.attributes.iE.data.array.length >= o.count * 20, true);
  assert.deepEqual([mesh.material.uniforms.uVis.value.w, mesh.material.uniforms.uVisCone.value.z], [1, 0.5]);
  // First Person between possessions.
  const board = createStateOverlay()(s, { phase: "dead", down: 1, togo: 10, los: 25, board: {} }, { state: "dead", x: -999, y: -999, z: -10 });
  const hide = new Set([...s.offense, ...s.defense].map((p) => p.id));
  o.update({ state: board, now: 1, lead: 0, huddle: false, replay: false, tape: null, cut: true, hide, lines: false, ballScale: 1 }, { list: [], men: [] }, {});
  draw(gpu, cam, target);
  o.update({ state: { phase: "dead", los: 25 }, lines: false }, null);
  o.update(null, null);
  draw(gpu, cam, target);
  assert.equal(gpu.draws, 1);
  o.dispose();
});

test("stored depth maps back to height over the turf, even at a grazing angle", () => {
  const T = mods.three, cam = eye(T), U = { tDepth: {} };
  for (const k of ["uZ", "uView"]) U[k] = { value: new T.Vector2() };
  for (const k of ["uO", "uX", "uY"]) U[k] = { value: new T.Vector3() };
  U.uEye = {}; U.uAng = {};
  mods.overlay.aim(U, cam, { image: { width: 800, height: 500 } }, 800, 500);
  const height = (w) => {
    const n = new T.Vector3(...w).project(cam), z = Math.round((n.z * 0.5 + 0.5) * 2 ** 24) / 2 ** 24;
    const i = (n.x * 0.5 + 0.5) * 800 - 0.5, j = (n.y * 0.5 + 0.5) * 500 - 0.5, d = U.uZ.value.x / (z + U.uZ.value.y);
    return U.uEye.value + (U.uO.value.z + U.uX.value.z * i + U.uY.value.z * j) * d;
  };
  for (const far of [3, 20, 90]) {
    assert.ok(Math.abs(height([28, 40 + far, 0])) < 0.005, `turf at ${far} yd`);
    assert.ok(Math.abs(height([28, 40 + far, 1]) - 1) < 0.005, `a body at ${far} yd`);
  }
});

// ---- Vision in the animation core.
test("the animation core leaves out defenders the quarterback cannot see", async () => {
  const [core, cap, gltf, themes, lib] = await Promise.all(["gfx/anim/core.js", "js/gameday/captured.js", "gfx/anim/gltf.js", "js/render/teams.js", "gfx/anim/locomotion/library.js"].map(load));
  const builds = core.describeBuilds({ receiver: await gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = themes.resolveTheme({ playbook: "reid", seedKey: "overlay", kickoff: "day", weather: { kind: "clear" } });
  const c = core.createCore({ clips: cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds });
  const s = until(snap(), (q) => q.phase === "live" && q.t > 0.5), vision = visionOn(s);
  const unseen = s.defense.filter((d) => mods.vision.seen(vision.v, d.x, d.y) < 0.2).map((d) => d.id);
  assert.ok(unseen.length > 0 && unseen.length < 11);
  const ids = (o) => new Set(o.men.map((m) => m.id));
  const open = ids(c.update({ state: s, theme, now: 1, cut: true }));
  assert.equal(open.size, 22);
  const o = c.update({ state: s, theme, now: 1.02, vision });
  const now = ids(o);
  assert.equal(now.size, 22 - unseen.length);
  for (const id of unseen) assert.ok(!now.has(id) && !o.info.has(id), id);
  assert.deepEqual(o.ghostList.map((g) => g.p.id).sort(), [...unseen].sort(), "a remembered ghost stands in for each");
  assert.ok(o.ghostList.every((g) => g.alpha > 0 && g.alpha <= 0.42));
  const later = c.update({ state: s, theme, now: 1.04, vision: { ...vision, now: vision.now + vision.v.memory + 1 } });
  assert.equal(later.ghostList.length, 0);
  assert.equal(ids(later).size, 22 - unseen.length);
});
