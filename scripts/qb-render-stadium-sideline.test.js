// The sideline of the new renderer (qb/gfx/sideline/): skinned people,
// shade the chain crew and walkers carry with them, how people walk and
// take a play, how each club sets out and dresses its side, and what all
// of it costs.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(root, "qb", file)).href);
const [shared, lighting, teams, side, rig, skin, motion, shade, layout, looks, inputs, gait, watch, react, colors, cart] = await Promise.all(
  ["gfx/render/shared.js", "gfx/render/lighting.js", "js/render/teams.js", "gfx/sideline/index.js", "gfx/sideline/rig.js", "gfx/sideline/skin.js",
    "gfx/sideline/motion.js", "gfx/sideline/shade.js", "gfx/sideline/layout.js", "gfx/render/looks/index.js", "gfx/weather/inputs.js",
    "gfx/sideline/gait.js", "gfx/sideline/watch.js", "gfx/sideline/react.js", "gfx/sideline/colors.js", "gfx/sideline/cart.js"].map(load),
);
const { THREE, BAKED_SHADOW } = shared;

// Models come off the disk; pictures are blank.
globalThis.fetch = async (u) => new Response(fs.readFileSync(fileURLToPath(u)));
THREE.TextureLoader.prototype.loadAsync = async () => new THREE.Texture({ width: 64, height: 128 });
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }) }),
};
const loaded = await side.loadSideline();
const theme = teams.resolveTheme({ team: "KC", opponent: "GB", kickoff: "day", weather: "clear" });
const snap = { los: 40, togo: 10, down: 1, ballX: 26 };

const fakeRenderer = () => ({
  initTexture() {}, setRenderTargetTextures() {}, setRenderTarget() {}, getRenderTarget: () => null, clear() {}, render() {},
  getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
});
async function build(name = "midday", more = null) {
  const renderer = fakeRenderer(), scene = new THREE.Scene();
  let look = await looks.resolveLook(name);
  if (look.setup) look = { ...look, ...(await look.setup({ renderer, scene, settings: {}, theme, options: {} })) };
  const tags = [];
  const hook = look.hook || {};
  look = { ...look, ...more, hook: { ...hook, shade: (o, m) => { tags.push(o); return hook.shade ? hook.shade(o, m) || o : o; } } };
  const light = lighting.createLighting(renderer, scene, { sky: new THREE.Texture() }, look);
  const s = side.createSideline({ light, theme, snap, loaded });
  scene.add(s.group);
  light.finish(scene);
  return { s, light, scene, tags, renderer };
}
function compile(mat, renderer) {
  const lib = mat.isShaderMaterial ? mat : THREE.ShaderLib.standard;
  const sh = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: mat.isShaderMaterial ? mat.uniforms : {} };
  mat.onBeforeCompile(sh, renderer);
  return sh;
}
function camera(at, to, fov = 50) {
  const c = new THREE.PerspectiveCamera(fov, 16 / 9, 0.06, 1000);
  c.up.set(0, 0, 1); c.position.set(...at); c.lookAt(...to); c.updateMatrixWorld(true);
  return c;
}
const day = await build();
const people = (s) => s.items.filter((it) => it.f);
const crew = (s) => people(s).filter((it) => it.post !== undefined);
const bones = (w) => compile(w.s.group.getObjectByName("sideline people").material, w.renderer).uniforms.tRig.value.image.data;

test("the sideline keeps what the world calls", () => {
  for (const k of ["setTheme", "hideNearPost", "setSnap", "obstacles", "update", "stats", "dispose", "quality", "watch"]) assert.equal(typeof day.s[k], "function", k);
  for (const k of ["group", "chooser", "items", "pinPeople", "pinProps"]) assert.ok(k in day.s, k);
  assert.equal(day.s.ownShade, true);
  const tags = day.tags.map((o) => o.tag);
  for (const t of ["xs-props", "xs-props-fade", "xs-people", "xs-people-fade", "xs-shade"]) assert.ok(tags.includes(t), t);
  const props = day.tags.find((o) => o.tag === "xs-props"), men = day.tags.find((o) => o.tag === "xs-people");
  assert.ok(props.light.includes("sc * vSurf.y * 4.0;") && props.vPars.includes("uniform float uTime;"));
  assert.ok(/float sao\b/.test(props.color) && /float svar\b/.test(props.color) && /float pshade\b/.test(men.color));
  assert.equal(day.tags.find((o) => o.tag === "xs-shade").weather, "own");
});

test("downloads and buffers stay inside their budget", () => {
  const dir = path.join(root, "qb/gfx/sideline/assets");
  const bytes = fs.readdirSync(dir).reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
  assert.ok(bytes < 1.8e6, `${bytes} bytes to download`);
  const seen = new Set();
  let held = 0;
  day.s.group.traverse((o) => {
    if (!o.geometry) return;
    for (const a of [...Object.values(o.geometry.attributes), o.geometry.index]) {
      if (!a || seen.has(a.array.buffer)) continue;
      seen.add(a.array.buffer); held += a.array.byteLength;
    }
  });
  held += loaded.skins.tex.image.data.byteLength;
  assert.ok(held < 14 * 1048576, `${(held / 1048576).toFixed(1)} MB of buffers`);
  for (const t of [...Object.values(loaded.maps), loaded.skins.tex]) assert.equal(t.userData.freeAfterUpload, true);
});

test("every figure solves to a sound pose", () => {
  const ends = new Float64Array(12), M = new Float32Array(rig.NB * 12);
  for (const f of Object.values(loaded.figs)) {
    if (!f.body) continue;
    rig.solve(f.body, f.pose, ends);
    rig.skinInto(f.body, M);
    assert.ok(M.every(Number.isFinite), f.name);
    for (let s = 0; s < 2; s++) {
      const S = f.body.sides[s], W = rig.solved.W, k = rig.shinOf(s) * 3, h = rig.thighOf(s) * 3;
      assert.ok(Math.abs(Math.hypot(W[k] - W[h], W[k + 1] - W[h + 1], W[k + 2] - W[h + 2]) - S.l1) < 1e-3, `${f.name} thigh`);
      assert.ok(ends[8 + s * 3] > 0, `${f.name} foot under the turf`);
    }
    if (motion.traitsOf(f).stand) assert.ok(ends[7] > ends[10] + 0.1, `${f.name} crosses its legs`);
  }
  // A hand sent to a point arrives there.
  const f = loaded.figs.k_r, P = Float32Array.from(f.pose);
  P[rig.TWIST] = 0.3; P[rig.PITCH] = 0.2;
  rig.handAt(f.body, P, 1, 0.35, -0.25, 1.3);
  rig.solve(f.body, P, ends);
  assert.ok(Math.hypot(ends[3] - 0.35, ends[4] + 0.25, ends[5] - 1.3) < 0.01);
});

test("idle motion is smooth and keeps feet planted", () => {
  const P = rig.newPose(), a = new Float64Array(12), b = new Float64Array(12);
  for (const f of Object.values(loaded.figs)) {
    if (!f.body) continue;
    const it = { f, traits: motion.traitsOf(f), seed: 0.37 };
    for (let i = 0; i <= 600; i++) {
      motion.idle(it, P, i / 30, 0.4, 0);
      rig.solve(f.body, P, b);
      if (i) for (let k = 0; k < 12; k += 3) assert.ok(Math.hypot(a[k] - b[k], a[k + 1] - b[k + 1], a[k + 2] - b[k + 2]) < 0.2, `${f.name} jumps at ${i / 30}s`);
      if (!it.traits.bike) for (let k = 6; k < 12; k++) assert.ok(Math.abs(b[k] - f.ends[k]) < 0.02, `${f.name} slides`);
      a.set(b);
    }
  }
});

test("the chain crew stays out of the bake and carries its shade", () => {
  const { s } = day;
  const props = s.group.getObjectByName("sideline props"), men = s.group.getObjectByName("sideline people");
  assert.ok(props.layers.isEnabled(BAKED_SHADOW));
  assert.ok(!men.layers.isEnabled(BAKED_SHADOW), "skinned people have no positions for the bake");
  const still = s.group.children.find((o) => o.layers.mask === 1 << BAKED_SHADOW);
  assert.ok(still && still.geometry.attributes.position.count > 1000);
  const ortho = new THREE.OrthographicCamera();
  props.onBeforeRender(null, null, ortho);
  const drawn = new Set(props.geometry.index.array.subarray(0, props.geometry.drawRange.count));
  for (const it of s.items) if (it.model && it.post !== undefined) assert.ok(!drawn.has(it.ranges[1][0]), `${it.name} is baked`);

  const cam = camera([48, 56, 4], [56, 60, 0]);
  s.setSnap({ los: 50, togo: 10, down: 2, ballX: 26 });
  s.update(1, cam);
  const spots = layout.crewSpots({ los: 50, togo: 10, down: 2 });
  for (const it of crew(s)) {
    assert.ok(Math.abs(it.caster.y - spots[it.post][1]) < 1);
    assert.ok(it.caster.n >= 10);
    assert.ok(Math.abs(bones(day)[it.bone + rig.B.plant * 12 + 7] - it.y) < 1e-3, "bones follow the crew");
  }
  assert.ok(s.shade.tiles > 0 && s.shade.mesh.visible);
  const P = s.shade.mesh.geometry.attributes.position.array;
  for (let i = 0; i < s.shade.tiles; i++) {
    const x = P[i * 12], y = P[i * 12 + 1];
    assert.ok(s.shade.casters.some((c) => Math.hypot(c.x - x, c.y - y) < 15), "shade left behind");
  }
  s.update(1.1, camera([26, 60, 2], [26, 62, 30]));
  assert.equal(s.shade.mesh.visible, false);
});

test("people in view move, hold still when paused, and fit the budget", () => {
  const { s } = day, D = bones(day);
  const cam = camera([1.5, 44, 1.9], [-5, 48, 1.1]);
  s.update(2, cam);
  const before = D.slice();
  s.update(2, cam);
  assert.deepEqual(D, before);
  for (let i = 1; i <= 30; i++) s.update(2 + i / 30, cam);
  assert.ok(D.some((v, i) => v !== before[i]));
  assert.ok(D.every(Number.isFinite));
  const full = s.stats();
  assert.ok(full.triangles <= 80000 && full.draws <= 4, JSON.stringify(full));
  // Travelling crossfades levels.
  let faded = 0;
  for (let i = 0; i < 60; i++) { s.update(3 + i / 30 + 0.01, camera([1.5 + i * 0.15, 44, 1.9], [-5, 48, 1.1])); faded = Math.max(faded, s.stats().draws); }
  assert.ok(faded > 3, "no crossfade");
  const keys = s.group.children.map((o) => o.material.customProgramCacheKey());
  s.quality(2); s.update(6, cam);
  const low = s.stats();
  assert.ok(low.triangles < full.triangles * 0.65, `${low.triangles} of ${full.triangles}`);
  assert.deepEqual(s.group.children.map((o) => o.material.customProgramCacheKey()), keys);
  s.quality(0);
  s.hideNearPost(true); s.hideNearPost(false);
  s.setTheme(theme);
  assert.ok(s.obstacles().length > 100);
});

test("shade answers night, rain and snow", async () => {
  for (const name of ["night", "day-rain", "night-snow", "day-wind"]) {
    const w = await build(name);
    w.s.group.traverse((o) => {
      if (!o.material || o.material.isMeshBasicMaterial) return;
      const sh = compile(o.material, w.renderer);
      for (const src of [sh.vertexShader, sh.fragmentShader]) {
        assert.doesNotMatch(src, /NaN|undefined|Infinity/, `${name} ${o.name}`);
        assert.equal(src.split("{").length, src.split("}").length, `${name} ${o.name}`);
      }
    });
    w.s.update(1, camera([48, 36, 4], [56, 42, 0]));
    assert.ok(w.s.shade.tiles > 0, name);
    if (name === "night") assert.ok(w.s.shade.lights.length > 1, "floodlights throw more than one shadow");
    w.s.dispose();
  }
  // Lighting's own rig, as the next lighting hands it over.
  const dir = (a) => [Math.cos(a) * 0.7, Math.sin(a) * 0.7, 0.714];
  const lit = { ...day.light, version: 2, rig: { stadiumShadow: false, floodlit: true, shadow: 0.8, banks: [1, 2, 3].map((a) => ({ dir: dir(a) })), floods: { shadows: 1 } } };
  const S = shade.shadeLights(lit);
  assert.ok(S.useRig && S.relit && S.lights.length === 4);
  const wx = inputs.createWeatherInputs({ active: true, relit: true, overcast: 1 });
  assert.ok(shade.shadeLights({ ...day.light, look: { weather: wx } }).lights[0].spread > shade.shadeLights(day.light).lights[0].spread);
});

// ---- life

const offLane = (l, x, y) => {
  const u = Math.max(0, Math.min(l.len, (x - l.x) * l.dx + (y - l.y) * l.dy));
  return Math.hypot(l.x + l.dx * u - x, l.y + l.dy * u - y);
};
// Inside the wall around the field, with room to spare.
const insideWall = (x, y, m = 1) => {
  const cx = Math.max(11, Math.min(42.3, x)), cy = Math.max(0, Math.min(100, y));
  return Math.hypot(x - cx, y - cy) < 24 - m;
};

test("walkers have clear stretches off the field and inside the wall", () => {
  const keys = teams.TEAM_KEYS;
  const plans = [8, 35, 52, 70, 94].map((los) => [los, {}]);
  keys.forEach((k, i) => plans.push([10 + ((i * 13) % 80), { seeds: [colors.teamSeed(k), colors.teamSeed(keys[(i + 7) % keys.length])], weather: i % 5 ? "clear" : "snow" }]));
  for (const [los, clubs] of plans) {
    const plan = layout.layout({ los, togo: 6, down: 2, ballX: 26 }, shared.dice(41), clubs);
    const roles = plan.lanes.map((l) => l.role);
    for (const r of ["coach", "pace", "drift", "camera", "cart"]) assert.ok(roles.includes(r), r);
    assert.ok(plan.people.filter((p) => p.look.kind === "coach").length >= 10, `coaches at ${los}`);
    for (const l of plan.lanes) {
      assert.ok(l.len > 5, `a ${l.role}'s way is cut to ${l.len} at ${los}`);
      for (let u = 0; u <= l.len; u += 0.5) {
        const x = l.x + l.dx * u, y = l.y + l.dy * u;
        assert.ok(x < -2 || x > shared.FIELD_WIDTH + 3 || y > 113 || y < -13, `${l.role} near the field at ${x},${y}`);
        assert.ok(insideWall(x, y), `${l.role} outside the wall at ${x},${y}`);
        for (const o of plan.lanes) if (o !== l) assert.ok(offLane(o, x, y) > (l.wide || o.wide ? 3 : 1.4), `${l.role} crosses ${o.role}`);
      }
      for (const p of plan.people) {
        if (p.lane === l || p.z || p.post !== undefined) continue;
        // Seated players' feet reach well out in front of them.
        const room = (l.wide || 1.35) + (/sit/.test(p.fig) ? 0.5 : 0);
        assert.ok(offLane(l, p.x, p.y) > room, `${p.fig} stands in a ${l.role}'s way at ${los}`);
      }
      for (const p of plan.props) {
        if (p.z || p.track || p.post !== undefined || p.big || offLane(l, p.x, p.y) > 5) continue;
        const b = loaded.props[p.name].box, c = Math.cos(p.yaw), n = Math.sin(p.yaw);
        for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
          const fx = b[0] + ((b[3] - b[0]) * i) / 6, fy = b[1] + ((b[4] - b[1]) * j) / 6;
          assert.ok(offLane(l, p.x + c * fx - n * fy, p.y + n * fx + c * fy) > (l.wide ? 1.3 : 0.75), `${p.name} in a ${l.role}'s way`);
        }
      }
    }
  }
});

// How far a spot is from a prop's footprint.
const offProp = (p, x, y) => {
  const b = loaded.props[p.name].box, c = Math.cos(p.yaw), n = Math.sin(p.yaw), dx = x - p.x, dy = y - p.y;
  const u = c * dx + n * dy, v = c * dy - n * dx;
  return Math.hypot(Math.max(0, b[0] - u, u - b[3]), Math.max(0, b[1] - v, v - b[4]));
};

test("each club sets out its side its own way, with nobody inside anything", () => {
  const keys = teams.TEAM_KEYS.filter((_, i) => i % 3 === 0), seen = new Set();
  for (const k of keys) {
    const clubs = { seeds: [colors.teamSeed(k), colors.teamSeed("GB")] };
    const plan = layout.layout(snap, shared.dice(41), clubs);
    const men = plan.people.filter((p) => p.fig !== "helmet");
    for (const p of men) assert.ok(loaded.figs[p.fig], p.fig);
    for (const p of plan.props) assert.ok(loaded.props[p.name], p.name);
    assert.ok(new Set(men.map((p) => p.fig)).size > 75, `${k}: too few poses`);
    const count = {};
    for (const p of men) if (p.look.kind === "player" && p.look.team === 0) count[p.fig] = (count[p.fig] || 0) + 1;
    assert.ok(Math.max(...Object.values(count)) <= 5, `${k}: one pose too often`);
    assert.ok(men.length > 120 && men.length < 175, `${k}: ${men.length} people`);
    const kit = plan.props.filter((p) => !p.z && !p.big && p.post === undefined);
    const still = men.filter((p) => !p.z && !p.lane && p.post === undefined);
    for (const p of still) {
      assert.ok(insideWall(p.x, p.y, 0.5), `${p.fig} outside the wall`);
      assert.ok(p.x < -2 || p.x > shared.FIELD_WIDTH + 2 || p.y > 112 || p.y < -12, `${p.fig} on the field`);
      for (const o of still) if (o !== p) assert.ok(Math.hypot(o.x - p.x, o.y - p.y) > 0.8, `${p.fig} inside ${o.fig}`);
      if (/sit|stool|bike|f_oper/.test(p.fig)) continue;
      for (const o of kit) assert.ok(offProp(o, p.x, p.y) > 0.15, `${p.fig} inside ${o.name}`);
    }
    for (const p of men) if (p.fig.startsWith("f_stool")) assert.ok(kit.some((o) => o.name === "stool" && Math.hypot(o.x - p.x, o.y - p.y) < 0.2), "no stool");
    // Photographers at the far end stand at several heights and depths.
    const press = men.filter((p) => p.look.kind === "media" && !p.lane && p.y > 110 && p.fig !== "f_oper");
    const ys = press.map((p) => p.y), hs = press.map((p) => loaded.figs[p.fig].head[2]);
    assert.ok(press.length >= 12 && Math.max(...ys) - Math.min(...ys) > 1.5 && Math.max(...hs) - Math.min(...hs) > 0.3, `${k}: a flat row of photographers`);
    seen.add(men.filter((p) => p.look.team === 0).slice(0, 12).map((p) => `${p.fig}${p.y.toFixed(0)}`).join());
    assert.deepEqual(layout.layout(snap, shared.dice(41), clubs).people.map((p) => p.fig), plan.people.map((p) => p.fig));
  }
  assert.equal(seen.size, keys.length);
});

test("poses made at load share the loaded meshes", () => {
  const made = Object.values(loaded.figs).filter((f) => f.made), own = new Set(Object.values(loaded.figs).filter((f) => !f.made).map((f) => f.meshes));
  assert.ok(made.length > 50);
  for (const f of made) assert.ok(own.has(f.meshes), f.name);
});

test("clubs dress differently, and for the weather", () => {
  const F = loaded.figs, key = (c) => (c ? c.map((v) => v.toFixed(2)).join() : "-");
  const kits = new Set();
  for (const k of teams.TEAM_KEYS) {
    const t = teams.resolveTheme({ team: k, opponent: k === "GB" ? "KC" : "GB", kickoff: "day" }), d = colors.createWardrobe(t);
    const a = d({ kind: "coach", team: 0, n: 10 }, F.c_sheet), b = d({ kind: "coach", team: 1, n: 13 }, F.c_sheet2);
    assert.notEqual(key(a.top), key(b.top), `${k}: both staffs alike`);
    kits.add([a.top, a.top2, a.pants].map(key).join("|"));
    for (const c of colors.teamPaint(t.home, true)) assert.ok(c.every((v) => v >= 0 && v <= 1));
  }
  assert.ok(kits.size > 25);
  const squad = (wx) => { const d = colors.createWardrobe(theme, wx); return Array.from({ length: 40 }, (_, i) => d({ kind: "player", team: 0, n: 20 + i * 11 }, F.p_stand)); };
  const dry = squad("clear"), snow = squad("snow");
  assert.equal(new Set(dry.map((c) => key(c.top))).size, 1, "one uniform");
  assert.ok(new Set(dry.map((c) => [c.shoes, c.glove, c.arm_r, c.socks].map(key).join("|"))).size > 8, "players dressed alike");
  const sleeved = (s) => s.filter((c) => c.arm_r).length;
  assert.ok(sleeved(snow) > sleeved(dry), "no sleeves in the snow");
  const d = colors.createWardrobe(theme, "rain");
  for (let i = 0; i < 10; i++) assert.ok(d({ kind: "coach", team: 1, n: 40 + i }, F.c_nod).arm_l, "bare arms in the rain");
  // Bare forearms and hands have slots of their own; faces keep theirs.
  const S = loaded.slots, has = (m, s) => m.surf.some((v, i) => !(i & 3) && v === s);
  assert.ok(has(F.c_nod.meshes[0][0], S.arm_l) && has(F.c_nod.meshes[0][0], S.hand));
  assert.ok(!has(F.p_bare5.meshes[0][1], S.arm_l));
});

test("steps plant their feet and never pop", () => {
  const P = rig.newPose(), E = new Float64Array(12), was = new Float64Array(12), G = gait.createGait();
  for (const name of ["c_sheet", "s_bottle", "p_stand", "f_video"]) {
    const f = loaded.figs[name];
    const it = { f, traits: motion.traitsOf(f), seed: 0.3, k: 1 };
    const w = gait.createWalker({ x: 0, y: 0, len: 30, face: 0, wide: 0.14, leg: f.body.leg, seed: 0.3, s: 10 });
    let t = gait.walkTo(w, 0.1, 14, 0.3);
    t = gait.walkTo(w, t + 0.2, 8, -0.5, { run: 1 });
    t = gait.walkTo(w, t + 0.2, 8.8, -0.3);
    t = gait.turnTo(w, t + 0.2, 1.2);
    const t2 = t + 0.2;
    gait.walkTo(w, t2, 20, 0, { run: 0.5 });
    const before = { ...gait.gaitAt(w, t2 + 1.5, G) };
    assert.ok(gait.halt(w, t2 + 1.6, 0.2));
    assert.equal(gait.gaitAt(w, t2 + 1.5, G).y, before.y, "halting rewrote the past");
    assert.ok(gait.restOf(w).s < 14);
    t = gait.restOf(w).t + 0.2;
    const down = [false, false];
    for (let i = 0; i / 60 < t; i++) {
      gait.gaitAt(w, i / 60, G);
      motion.idle(it, P, i / 60, 0.3, 0.3);
      motion.stride(it, P, G);
      rig.solve(f.body, P, E);
      assert.ok(E[7] > E[10], `${name} crosses its legs`);
      const c = Math.cos(G.yaw), n = Math.sin(G.yaw);
      for (let k = 0; k < 12; k += 3) {
        const x = E[k], y = E[k + 1];
        E[k] = G.x + c * x - n * y; E[k + 1] = G.y + n * x + c * y;
        if (!i) continue;
        const d = Math.hypot(E[k] - was[k], E[k + 1] - was[k + 1], E[k + 2] - was[k + 2]);
        assert.ok(d < 0.2, `${name} pops at ${i / 60}s`);
        if (k >= 6 && G.down[(k - 6) / 3] && down[(k - 6) / 3]) assert.ok(d < 0.005, `${name} slides at ${i / 60}s`);
      }
      was.set(E); down[0] = G.down[0]; down[1] = G.down[1];
    }
  }
});

test("reactions are smooth for every figure", () => {
  const P = rig.newPose(), a = new Float64Array(12), b = new Float64Array(12);
  const kinds = { p: "player", c: "coach", s: "staff" };
  for (const f of Object.values(loaded.figs)) {
    const kind = kinds[f.name[0]];
    if (!f.body || !kind) continue;
    const it = { f, traits: motion.traitsOf(f), seed: 0.3, look: { kind, team: 0 }, watch: true };
    it.temper = react.temperOf(it);
    for (const team of [0, 1]) for (let id = 0; id < 4; id++) {
      const S = { early: { team: -1 }, late: { team, size: 1, since: 0, fade: 1, ran: 0 }, id };
      let top = 0;
      for (let i = 0; i < 40; i++) {
        S.late.since = i / 30;
        motion.idle(it, P, 5, 0.2, 1);
        const m = react.moodOf(it, S);
        if (m) { react.react(it, P, m.won, m.size, m.w, m.t, id); top = Math.max(top, m.w); }
        rig.solve(f.body, P, b);
        assert.ok(b.every(Number.isFinite), f.name);
        if (i) for (let k = 0; k < 12; k += 3) assert.ok(Math.hypot(a[k] - b[k], a[k + 1] - b[k + 1], a[k + 2] - b[k + 2]) < 0.35, `${f.name} pops`);
        a.set(b);
      }
      assert.ok(top > 0.9 || it.traits.sit || kind === "staff", `${f.name} sits out a touchdown`);
    }
  }
});

// A 40-yard touchdown from the 60.
const playAt = (t) => {
  if (t < 2) return ["live", [26, 56 - t, 1.5]];
  if (t < 3.5) { const k = (t - 2) / 1.5; return ["air", [26 - k * 18, 54 + k * 26, 2 + 6 * Math.sin(k * Math.PI)]]; }
  if (t < 7) return ["yac", [8, 80 + (t - 3.5) * 6, 1.2]];
  return ["dead", [8, 101, 1]];
};
const TD = { side: "O", size: 1, kind: "td", home: true };
function feed(take, cam = null, timed = false) {
  const L = { now: 0, dt: 0, cut: true, replay: false, phase: "presnap", ball: [26, 56, 1], los: 60, down: 1, togo: 10, cheer: 0, won: null, since: 0, road: false, calm: true, camera: cam, height: 720 };
  if (timed) Object.assign(L, { t: 0, paused: false, length: 0, outcome: null });
  const tick = (dt = 1 / 30) => { L.now += dt; L.dt = L.cut ? 0 : dt; take(L); L.cut = false; };
  const show = (t) => { [L.phase, L.ball] = playAt(t); if (timed) L.t = Math.min(t, 7); };
  return { L, tick, show, run(sec, each) { for (let i = 0; i < sec * 30; i++) { if (each) each(i / 30); tick(); } } };
}

test("the sideline's clock follows a replay, with or without the play's time", () => {
  for (const timed of [false, true]) {
    const w = watch.createWatch(), S = w.state, F = feed(w.watch, null, timed), L = F.L;
    F.run(1);
    F.run(7, F.show);
    assert.equal(S.early.team, 0, "no cheer while the runner breaks away");
    F.show(7); L.won = TD; F.run(1);
    assert.equal(S.late.team, 0);
    L.won = null; L.replay = true; L.cut = true; if (timed) L.length = 7;
    F.tick();
    assert.ok(Math.abs(S.late.since - 1) < 0.1, "the cheer starts over on the held end");
    L.cut = true;
    F.run(5, F.show);
    assert.ok(Math.abs(S.t - 5) < 0.15, `replay at ${S.t}`);
    L.cut = true;
    F.run(8, (t) => F.show(t / 2));
    assert.ok(Math.abs(S.t - 4) < 0.2, `half speed at ${S.t}`);
    L.cut = true; F.show(2.8); F.tick();
    assert.ok(S.jump && Math.abs(S.t - 2.8) < 0.1, `scrubbed to ${S.t}`);
    if (timed) L.paused = true;
    F.run(0.3);
    const held = S.clock;
    F.run(1);
    assert.equal(S.clock, held, "a paused replay moves on");
  }
});

test("outcomes are read off the ball when nobody tells", () => {
  const w = watch.createWatch(), S = w.state, F = feed(w.watch), L = F.L;
  L.road = true;
  F.run(0.5);
  // A sack cuts straight from play to the replay's last frame.
  F.run(3, (t) => { L.phase = "live"; L.ball = [26, 56 - t * 0.5, 1]; });
  Object.assign(L, { replay: true, cut: true, phase: "dead", ball: [0, 0, 1] });
  F.run(0.5);
  assert.equal(S.play.outcome.kind, "sack");
  assert.equal(S.late.team, 0, "the home defense won it");
  assert.ok(S.focus[1] > 50, "eyes went to the corner of the field");
  // A kneel shown as a replay is nobody's win.
  Object.assign(L, { replay: false, cut: true, phase: "presnap" }); F.run(0.2);
  Object.assign(L, { replay: true, cut: true }); F.run(0.2);
  L.phase = "live"; L.ball = [26, 58, 1]; F.run(0.6);
  L.phase = "dead"; F.run(0.3);
  assert.equal(S.late.team, -1);
  // An interception run back.
  Object.assign(L, { replay: false, cut: true, phase: "presnap", road: false }); F.run(0.2);
  F.run(3.5, F.show);
  F.run(1.5, (t) => { L.phase = "yac"; L.ball = [8, 80 - t * 6, 1]; });
  assert.equal(S.early.team, 1);
});

test("people walk, follow the ball and take sides", async () => {
  const { s } = await build();
  s.setSnap({ los: 60, togo: 10, down: 1, ballX: 26 });
  const cam = camera([26, 30, 30], [26, 70, 0], 100);
  const F = feed((L) => { s.watch(L); s.update(L.now, cam); }, cam, true), L = F.L;
  const M = s.motion, S = M.state, roamers = M.walkers.filter((it) => it.lane);
  assert.ok(roamers.length >= 10);
  for (const it of M.walkers) assert.ok(it.caster, "a walker is left in the baked shade");
  const start = roamers.map((it) => [it.x, it.y]);
  F.run(6);
  assert.ok(roamers.filter((it, i) => Math.hypot(it.x - start[i][0], it.y - start[i][1]) > 1).length >= 3, "nobody walks");
  for (const it of roamers) assert.ok(!it.caster.on || Math.hypot(it.caster.x - it.x, it.caster.y - it.y) < 1, "shade stays behind");

  const camMan = roamers.find((it) => it.lane.role === "camera" && it.x < 0 && it.y < 100), y0 = camMan.y;
  const shooter = people(s).find((it) => it.traits && it.traits.camera && !it.walker && it.y > 110);
  const seen = [];
  for (let i = 0; i < 210; i++) { F.show(i / 30); F.tick(); if (i % 30 === 0) seen.push(roamers.map((it) => [it.x, it.y])); }
  assert.ok(camMan.y > y0 + 3, "the camera operator stayed put");
  assert.ok(Math.abs(shooter.pose[rig.TWIST] - shooter.f.pose[rig.TWIST]) > 0.1, "a photographer looks away");
  F.show(7); L.won = TD; F.run(1.2);
  const mood = (team) => people(s).filter((it) => it.temper && it.temper.team === team).reduce((n, it) => n + (it.mood || 0), 0);
  assert.ok(mood(0) > 20 && mood(1) < -20, `home ${mood(0)}, away ${mood(1)}`);
  const st = s.stats();
  assert.ok(st.triangles <= 80000 && st.draws <= 4, JSON.stringify(st));

  Object.assign(L, { won: null, replay: true, cut: true, length: 7 });
  F.show(5); F.tick();
  roamers.forEach((it, i) => assert.ok(Math.hypot(it.x - seen[5][i][0], it.y - seen[5][i][1]) < 0.01, "the replay moved a walker"));
  L.paused = true; F.run(0.5);
  roamers.forEach((it, i) => assert.ok(Math.hypot(it.x - seen[5][i][0], it.y - seen[5][i][1]) < 0.01));

  // On to the next snap part way through the replay.
  const coach = roamers.find((it) => it.lane.role === "coach"), c0 = coach.y, to = Math.round(c0 - 10);
  Object.assign(L, { replay: false, paused: false, cut: true, phase: "presnap", los: to, ball: [26, to - 4, 1], t: 0, length: 0 });
  // The best of several, so one busy moment on the machine is forgiven.
  // Each retry moves the crew again.
  let best = Infinity;
  for (let i = 0; i < 5 && best >= 50; i++) {
    const t0 = performance.now();
    s.setSnap({ los: to + (i % 2 ? 6 : 0), togo: 10, down: 1 + (i % 2), ballX: 26 });
    best = Math.min(best, performance.now() - t0);
  }
  s.setSnap({ los: to, togo: 10, down: 1, ballX: 26 });
  assert.ok(best < 50, `setSnap took ${best} ms`);
  const obs = s.obstacles();
  for (let y = to; y <= c0; y += 1) assert.ok(obs.some((o) => Math.hypot(o.x - coach.x, o.y - y) < o.r + 1), "the coach's way is left open");
  F.tick();
  assert.equal(S.late.team, -1);
  F.run(10);
  assert.ok(coach.y < c0 - 4, "the head coach did not follow the ball");
  // After a long change of field the coach is found near the new spot.
  Object.assign(L, { phase: "live" }); F.run(0.5);
  Object.assign(L, { cut: true, phase: "presnap", los: 75, ball: [26, 71, 1] }); F.tick();
  assert.ok(coach.y > 60);
  // A lens right beside a walker looks past them.
  s.update(L.now + 0.1, camera([coach.x + 1, coach.y, 1.7], [coach.x, coach.y, 1]));
  assert.equal(coach.level, -1);
  s.dispose();
});

test("camera carts roll with the play and repeat it in replays", async () => {
  const w = await build(), { s } = w;
  s.setSnap({ los: 60, togo: 10, down: 1, ballX: 26 });
  const cam = camera([26, 50, 30], [10, 85, 0], 100);
  const F = feed((L) => { s.watch(L); s.update(L.now, cam); }, cam, true), L = F.L;
  assert.equal(s.carts.length, 2);
  const k = s.carts[0], P = s.group.getObjectByName("sideline props").geometry.attributes.position.array;
  const under = s.group.getObjectByName("sideline contact").geometry.attributes.position.array;
  const vy = () => P[k.it.first * 3 + 1] - k.it.y, qy = () => under[k.it.quad * 3 + 1] - k.it.y;
  const baked = s.group.getObjectByName("sideline people (baked shade)").geometry.attributes.position.array;
  for (const { c } of s.carts) for (let i = 0; i < baked.length; i += 3) {
    assert.ok(Math.abs(baked[i] - c.x) > 1 || baked[i + 1] < c.y - 1 || baked[i + 1] > c.y + c.len + 1, "an operator's shade is baked on the track");
  }
  F.run(1);
  const y0 = k.it.y, v0 = vy(), q0 = qy(), seen = [];
  let last = y0;
  for (let i = 0; i < 210; i++) {
    F.show(i / 30); F.tick();
    assert.ok(Math.abs(k.it.y - last) < 0.35, "the cart jumps");
    last = seen[i] = k.it.y;
  }
  assert.ok(k.it.y > y0 + 5, `the cart moved ${k.it.y - y0}`);
  assert.ok(k.it.y <= k.c.y + k.c.len);
  assert.ok(Math.abs(vy() - v0) < 1e-3 && Math.abs(qy() - q0) < 1e-3, "the cart's mesh or shade stayed behind");
  assert.ok(Math.abs(bones(w)[k.rider.bone + rig.B.plant * 12 + 7] - (k.it.y + k.off)) < 1e-3, "the operator stayed behind");
  assert.ok(Math.abs(k.caster.y - k.it.y) < 1e-6 && k.caster.n > 5);
  F.show(7); L.won = TD; F.run(1);
  const end = k.it.y;
  const scrub = () => {
    Object.assign(L, { won: null, replay: true, cut: true, length: 7 });
    for (const i of [150, 90, 180, 120]) {
      L.cut = true; F.show(i / 30); F.tick();
      assert.ok(Math.abs(k.it.y - seen[i]) < 0.01, `scrubbed to ${i}: ${k.it.y} for ${seen[i]}`);
    }
  };
  scrub();
  // Out of the replay part way, back to where the play ended.
  Object.assign(L, { replay: false, cut: true, length: 0, won: TD }); F.show(7); F.run(0.5);
  assert.ok(Math.abs(k.it.y - end) < 0.01, `left the replay at ${k.it.y} for ${end}`);
  scrub();
  L.paused = true; F.run(0.5);
  assert.ok(Math.abs(k.it.y - seen[120]) < 0.01);
  Object.assign(L, { replay: false, paused: false, cut: true, length: 0, won: TD }); F.show(7); F.run(0.5);
  Object.assign(L, { won: null, cut: true, phase: "presnap", los: 30, ball: [26, 26, 1], t: 0 });
  s.setSnap({ los: 30, togo: 10, down: 1, ballX: 26 });
  const obs = s.obstacles();
  F.tick();
  assert.ok(k.it.y < y0);
  for (let d = 0; d < 10; d++) assert.ok(obs.some((o) => Math.hypot(o.x - k.it.x, o.y - k.it.y - d) < o.r), "the cart's way is left open");
  for (const { c } of s.carts) for (let d = 0; d <= c.len; d += 0.5) {
    assert.ok(obs.some((o) => o.x === c.x && Math.abs(o.y - c.y - d) < o.r), "part of the cart's track is left open");
  }
  // The next play's replay keeps time with it.
  F.run(0.5);
  for (let i = 0; i < 210; i++) { F.show(i / 30); F.tick(); seen[i] = k.it.y; }
  assert.ok(seen[150] > seen[90] + 3);
  F.show(7); F.run(0.5);
  scrub();
  s.dispose();
});

test("camera carts wait out the dropback, never back up at a throw and stop at the whistle", () => {
  // Yards driven at each frame of a play from the 30, and after its whistle.
  const drive = (len, at) => {
    const w = watch.createWatch(), c = cart.createCart({ x: -7, y: 75, len: 24 });
    const F = feed(w.watch, null, true), L = F.L, path = [];
    Object.assign(L, { los: 30, ball: [26, 25, 1] });
    F.tick();
    const s0 = cart.cartHome(c, 30);
    cart.parkCart(c, s0, w.state.clock);
    const tick = (t) => { [L.phase, L.ball[1]] = at(t); L.t = Math.min(t, len); F.tick(); return cart.driveCart(c, w.state.clock, w.state) - s0; };
    for (let i = 0; i < len * 30; i++) path.push(tick(i / 30));
    let rest = 0;
    for (let i = 0; i < 90; i++) rest = tick(len + i / 30);
    return { path, rest };
  };
  const drop = (t) => ["live", 25 - Math.min(3, t * 2)];
  const sack = drive(3, (t) => (t < 3 ? drop(t) : ["dead", 22]));
  assert.ok(sack.path.every((d) => d === 0) && sack.rest === 0, "the cart crept on a sack");
  for (const speed of [10, 20]) {
    const air = 22 / speed, len = 2.2 + air;
    const { path, rest } = drive(len, (t) => (t < 2.2 ? drop(t) : t < len ? ["air", 22 + (t - 2.2) * speed] : ["dead", 44]));
    for (let i = 1; i < path.length; i++) assert.ok(path[i] >= path[i - 1] - 1e-9, `the cart backed up at ${i / 30} s`);
    const moved = path[path.length - 1];
    assert.ok(moved > 3, `the cart moved ${moved}`);
    assert.ok(rest - moved < 1.8, `the cart coasted ${rest - moved}`);
  }
  // An interception run back takes the cart with it.
  const pick = drive(7, (t) => (t < 2 ? drop(t) : t < 3.5 ? ["air", 22 + (t - 2) * 16] : t < 7 ? ["yac", 46 - (t - 3.5) * 7] : ["dead", 21.5]));
  assert.ok(pick.path[pick.path.length - 1] < Math.max(...pick.path) - 4, "the cart ignored the return");
});

test("runs of vertex numbers cover a full view", () => {
  const runs = people(day.s).reduce((n, it) => n + it.ranges[1].reduce((k, m) => k + Math.ceil(m.count / skin.RUN), 0), 0);
  assert.ok(runs < skin.RUNS * 0.8, `${runs} runs`);
  day.s.dispose();
  assert.equal(day.s.group.parent, null);
});
