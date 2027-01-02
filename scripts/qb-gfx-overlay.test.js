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
  return mods.plays.createPlay(JSON.parse(text(`../scripts/fixtures/first-snaps/${P.date}.json`)), { ...P, pre: 0.05 });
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
    // Rings under drawn bodies, sway included, are placed apart (drawnSpots); here both use the simulated spots.
    sway: { x: (p, x) => x, y: (p, y) => y }, qbBody: null, under: [0, 0], coneTurn: { sample: (k, t, a) => a } };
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

// The styled pass sets its own colors and weights, so the numbers above do
// not reach the picture. What it draws keeps their intent.
test("the lines drawn keep the intent of today's lines", () => {
  const { LINES } = mods.plan;
  const [los, gain] = laid({ state: { los: 40, togo: 10 }, lines: true });
  assert.ok(is("RIBBON", "LINE")(los) && is("RIBBON", "LINE")(gain));
  assert.deepEqual([los[1], gain[1], los[4]], [40, 50, Math.fround(mods.field.FIELD_WIDTH)]);
  for (const [r, was] of [[los, LINES.los], [gain, LINES.gain]]) {
    const c = mods.shapes.tint(was.color), top = (v) => v.indexOf(Math.max(...v));
    assert.equal(top(r.slice(12, 15)), top(c), "same leading channel");
    assert.ok(Math.hypot(r[12] - c[0], r[13] - c[1], r[14] - c[2]) < 0.2, "near today's color");
    assert.ok(Math.abs(r[15] - was.alpha) < 0.15, "near today's strength");
    assert.ok(r[5] * 2 > LINES.width * 0.7 && r[5] * 2 < LINES.width * 1.6, "near today's width");
  }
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
const records = (sh) => { const n = mods.shapes.STRIDE; return Array.from({ length: sh.count }, (_, i) => Array.from(sh.data.subarray(i * n, i * n + n))); };
const laid = (frame, look = null, core = null) => { const sh = mods.shapes.createShapes(); mods.overlay.layDown(sh, { lines: false, ...frame }, core, look); return records(sh); };
const is = (kind, how) => (r) => r[16] === mods.shapes.KIND[kind] && (how === undefined || r[17] === (kind === "DIAL" ? mods.shapes.DIAL : mods.shapes.RIB)[how]);
const near = (a, b, e = 1e-3) => Math.abs(a - b) < e;

test("styled shapes lie where today's shapes lie", () => {
  const THREE = mods.three, { RIB, DIAL } = mods.shapes;
  const d = snap(1), s = d.state, routes = routesOf(s);
  // Every round mark today draws has one of ours on the same spot, about as large.
  const sameSpots = (frame) => {
    const mine = laid(frame).filter(is("DIAL"));
    const theirs = drawn(frame).filter((c) => c[0] === "ring" || c[0] === "disc");
    for (const c of theirs) {
      const m = mine.find((r) => near(r[0], c[1]) && near(r[1], c[2]));
      assert.ok(m, `${s.phase}: nothing at ${c[1]}, ${c[2]}`);
      assert.ok(m[4] > c[3] * 0.6 && m[4] < c[3] * 1.6, `${s.phase}: radius ${m[4]} for ${c[3]}`);
    }
    return mine;
  };
  const pre = { state: s, art: { routes, hoverId: s.defense[6].id, keyDefender: s.defense[7].id } };
  sameSpots(pre);
  const heads = laid(pre).filter((r) => is("RIBBON")(r) && r[20] > 0);
  const ends = drawn(pre).filter((c) => c[0] === "line" && c[2] !== "#101418").map((c) => c[1][c[1].length - 1]);
  assert.equal(heads.length, ends.length, "one arrowhead to a route");
  heads.forEach((r, i) => assert.ok(Math.hypot(r[0] + r[2] * r[4] - ends[i].x, r[1] + r[3] * r[4] - ends[i].y) <= 1.01));
  until(d, (q) => q.phase === "live" && q.t > 0.8);
  const live = { state: { ...s, pressure: { ...s.pressure, ttc: 1.04 } } };
  const beam = laid(live).find(is("BEAM")), wedge = drawn(live).find((c) => c[0] === "wedge");
  assert.ok(near(beam[0], wedge[1]) && near(beam[1], wedge[2]) && near(Math.atan2(beam[3], beam[2]), Math.atan2(Math.sin(wedge[3]), Math.cos(wedge[3]))));
  assert.ok(near(beam[4], wedge[5]) && near(beam[5], wedge[4]));
  assert.ok(near(sameSpots(live).find(is("DIAL", "CLOCK"))[7], 0.4));
  until(d, (q) => q.phase === "air");
  assert.ok(sameSpots({ state: s }).some(is("DIAL", "RETICLE")));
  d.finish();
  const keep = s.defense.map((p) => p.ai);
  s.zones = { ...s.zones, zz: { kind: "deep", lx: 10, ld: 15 } };
  s.defense[0].ai = { assign: { t: "zone", zone: "zz" } };
  const zone = sameSpots({ state: s, art: { reveal: true } }).find((r) => is("DIAL", "ZONE")(r) && near(r[0], 10));
  assert.deepEqual([zone[4], zone[5]], [6, 4]);
  s.defense.forEach((p, i) => (p.ai = keep[i]));
  const mark = laid({ state: s, art: { gainMark: { fromY: 50, toY: 44, x: 30 } } }), band = mark.find(is("BAND"));
  assert.deepEqual([band[1], band[3], band[4]], [50, -1, 6], "a band fades from its first edge");
  assert.ok(band[6] < band[7]);
  assert.ok(near(band[0] - band[8] * band[3], 30), "the band knows where the spot is");
  const c = new THREE.Color("#58c8ff"), got = new THREE.Color().setRGB(band[12], band[13], band[14], THREE.SRGBColorSpace);
  assert.equal(got.getHex(), c.getHex());
  assert.ok(mark.some(is("RIBBON", "ARROW")) && mark.some(is("DIAL", "SPOT")));

  const mine = mods.shapes.createShapes(2);
  mine.begin();
  mine.ribbon([{ x: NaN, y: 0 }, { x: 1, y: 1 }], RIB.ROUTE, "#ffffff", 1, 1);
  mine.ribbon([{ x: 0, y: 0 }, { x: 0, y: 0 }], RIB.ROUTE, "#ffffff", 1, 1);
  mine.dial(NaN, 0, 1, 0.1, DIAL.RING, "#ffffff", 1);
  assert.equal(mine.count, 0);
  // (Made live again from the finished play, without its tackle.)
  const empty = laid({ state: { ...s, phase: "live", tackle: null, ball: { ...s.ball, state: "held" }, pressure: { ttc: 0 } } }).find(is("DIAL", "CLOCK"));
  assert.ok(near(empty[7], 1 / 40), "an empty clock keeps one step, as today");
});

test("the styled pass shows the same cues in the same phases", () => {
  const d = snap(), s = d.state, routes = routesOf(s);
  const kinds = (frame) => [...new Set(laid({ state: s, ...frame }).map((r) => {
    const kind = Object.keys(mods.shapes.KIND)[r[16]];
    return kind === "DIAL" ? Object.keys(mods.shapes.DIAL)[r[17]] : kind === "RIBBON" ? Object.keys(mods.shapes.RIB)[r[17]] : kind;
  }))].sort();
  assert.deepEqual(kinds({}), ["CLOCK"]);
  assert.deepEqual(kinds({ art: { routes } }), ["CLOCK", "ROUTE"]);
  assert.deepEqual(kinds({ art: { routes, focusId: routes.find((r) => !r.block).id } }), ["CLOCK", "FOCUS", "ROUTE"]);
  assert.deepEqual(kinds({ huddle: true, art: { routes } }), []);
  assert.deepEqual(kinds({ coach: true }), []);
  assert.deepEqual(kinds({ eyes: s.qb.id }), ["CLOCK"]);
  assert.deepEqual(kinds({ lines: true, coach: true }), ["LINE"]);
  assert.deepEqual(kinds({ lines: false, coach: true }), []);
  assert.deepEqual(kinds({ coach: true, art: { hoverId: s.defense[6].id, keyDefender: s.defense[7].id, reveal: true } }), ["KEY", "RING"]);
  until(d, (q) => q.phase === "live" && q.t > 0.6);
  assert.deepEqual(kinds({}), ["BEAM", "CLOCK"]);
  assert.deepEqual(kinds({ art: { aids: { ghost: 0.5 } } }), ["BEAM", "CLOCK", "TRACE"]);
  assert.deepEqual(kinds({ vision: visionOn(s, -1.5), art: { knownRoutes: routes } }), ["CLOCK", "TRACE"]);
  assert.deepEqual(kinds({ huddle: true }), []);
  until(d, (q) => q.phase === "air");
  assert.deepEqual(kinds({ eyes: s.qb.id }), ["RETICLE"]);
  assert.deepEqual(kinds({ state: { ...s, ball: { ...s.ball, throwaway: true } }, eyes: s.qb.id }), []);
  d.finish();
  assert.deepEqual(kinds({}), []);
  assert.ok(kinds({ art: { reveal: true } }).length > 0);
  const tape = { step: 20, fraction: 0.5, phase: "live" };
  assert.deepEqual(kinds({ replay: true, tape, art: { tele: [{ x: 10, y: 70 }] } }), ["TELE"]);
  assert.deepEqual(kinds({ state: { phase: "dead", los: 25 } }), []);
});

test("snow asks for the heavier outlines", () => {
  const s = snap().state, sh = mods.shapes.createShapes(), frame = { state: s, art: { routes: routesOf(s) } };
  const look = { overlay: { snow: true } };
  mods.overlay.layDown(sh, frame);
  const clear = records(sh);
  mods.overlay.layDown(sh, frame, null, look);
  const snow = records(sh);
  assert.equal(snow.length, clear.length);
  assert.equal(snow.filter((r) => r[18] === mods.shapes.FLAG.FOG).length, 2);
  let edged = 0;
  snow.forEach((r, i) => {
    if (clear[i][24] <= 0) return;
    edged++;
    assert.ok(r[24] > clear[i][24] && r[25] > clear[i][25], "wider and darker keylines on snow");
  });
  assert.ok(edged > 5);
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
  assert.equal(mesh.geometry.attributes.iE.data.array.length >= o.count * mods.shapes.STRIDE, true);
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
