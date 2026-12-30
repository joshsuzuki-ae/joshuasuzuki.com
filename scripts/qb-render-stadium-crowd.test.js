// The crowd of the new renderer (qb/gfx/stadium/crowd/): who sits where,
// how they take the play, how they are drawn and what it all costs.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(root, "qb", file)).href);
const [shared, lighting, teams, crowd, dress, react, atlas, pick, shade, looks, inputs, venues, link] = await Promise.all(
  ["gfx/render/shared.js", "gfx/render/lighting.js", "js/render/teams.js", "gfx/render/crowd.js", "gfx/stadium/crowd/dress.js", "gfx/stadium/crowd/react.js",
    "gfx/stadium/crowd/atlas.js", "gfx/stadium/crowd/pick.js", "gfx/stadium/crowd/shade.js", "gfx/render/looks/index.js", "gfx/weather/inputs.js", "gfx/stadium/venues.js", "gfx/stadium/link.js"].map(load),
);
const { THREE, CENTER_X, MID_Y } = shared;
const { FLAG } = dress;

// Tables come off the disk; pictures are blank.
globalThis.fetch = async (u) => new Response(fs.readFileSync(fileURLToPath(u)));
THREE.ImageLoader.prototype.loadAsync = async () => ({ width: 8, height: 8 });
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }) }),
};
const data = await crowd.loadCrowdAssets();
const themeOf = (team, opponent = "GB") => teams.resolveTheme({ team, opponent, kickoff: "day", weather: "clear" });
const theme = themeOf("KC");

const fakeRenderer = () => ({
  initTexture() {}, setRenderTargetTextures() {}, setRenderTarget() {}, getRenderTarget: () => null, clear() {}, render() {},
  getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
});
const light = lighting.createLighting(fakeRenderer(), new THREE.Scene(), { sky: new THREE.Texture() }, await looks.resolveLook("midday"));

// Four raked stands around the field, in sections of twenty seats.
function bowl(rows = 24, across = 120) {
  const seats = [];
  const sides = [[0, 1, 76, -Math.PI / 2], [0, -1, 76, Math.PI / 2], [1, 0, 42, Math.PI], [-1, 0, 42, 0]];
  sides.forEach(([ox, oy, d, yaw], k) => {
    for (let r = 0; r < rows; r++) for (let i = 0; i < across; i++) {
      const t = (i - across / 2) * 0.6, o = d + r * 0.92;
      seats.push({ x: CENTER_X + ox * o + (oy ? t : 0), y: MID_Y + oy * o + (ox ? t : 0), z: 2.6 + r * 0.45, yaw, sky: 1, section: k * 10 + Math.floor(i / 20), upper: false, row: r });
    }
  });
  return seats;
}
const seats = bowl();
const cast = data.meta.cast;
const dressed = dress.dressCrowd(seats, theme, { cast });
const each = (F, fn) => { let n = 0; for (let i = 0; i < F.n; i++) if (!(F.flag[i] & FLAG.empty) && fn(i)) n++; return n; };

function camera(at, to, fov = 50) {
  const c = new THREE.PerspectiveCamera(fov, 16 / 9, 0.06, 1000);
  c.up.set(0, 0, 1); c.position.set(...at); c.lookAt(...to); c.updateMatrixWorld(true);
  return c;
}
const state = (o = {}) => ({ now: 10, dt: 0.05, cut: false, replay: false, phase: "presnap", ball: [CENTER_X, 40, 1], los: 40, down: 1, togo: 10, cheer: 0.12, won: null, since: 0, road: false, calm: false, camera: camera([CENTER_X, 110, 3], [CENTER_X, 135, 6]), height: 720, ...o });

test("the atlas, its relief and its budget hold together", () => {
  const m = data.meta;
  assert.ok(atlas.usable(m));
  assert.equal(m.figs.length, m.cast.length * dress.POSES);
  assert.equal(m.cells.length, m.figs.length * 5);
  assert.ok(m.figs.length <= 64, "figures fit in six bits");
  const dir = path.join(root, "qb/gfx/render/assets/crowd");
  assert.equal(fs.statSync(path.join(dir, "relief.bin")).size, m.cells.length * m.grid[0] * m.grid[1] * 4);
  for (const c of m.cells) {
    const cell = typeof c === "number" ? m.cells[c] : c;
    assert.ok(Array.isArray(cell));
    assert.ok(cell[0] + cell[2] <= m.size[0] && cell[1] + cell[3] <= m.size[1]);
  }
  const bytes = fs.readdirSync(dir).reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
  assert.ok(bytes < 1.1e6, `${bytes} bytes to download`);
  // Four bytes a texel for the atlas, two each for masks and normals, a
  // third more for mipmaps, and 64 bytes for each of 45,000.
  const texels = m.size[0] * m.size[1], gpu = texels * (4 + 2 * (m.mscale ?? 1) ** 2 + 2 * m.nscale ** 2) * 4 / 3 + 45000 * 64;
  assert.ok(gpu < 34e6, `${gpu} bytes on the GPU`);
  for (const t of [data.atlas, data.masks, data.normals, data.shared.table, data.shared.grid]) assert.equal(t.userData.freeAfterUpload, true);
  assert.equal(data.masks.format, THREE.RGFormat);
});

test("the crowd fills its seats with groups, standers, visitors and a loud section", () => {
  const F = dressed;
  assert.equal(F.n, seats.length);
  assert.ok(F.count > seats.length * 0.88 && F.count < seats.length * 0.97, `${F.count} seated`);
  const up = each(F, (i) => F.idle[i] % 3 === 1) / F.count;
  assert.ok(up > 0.1 && up < 0.6, `${up} standing`);
  assert.ok(each(F, (i) => F.flag[i] & FLAG.away) > 50);
  assert.ok(each(F, (i) => F.flag[i] & FLAG.loud) > 50);
  assert.ok(each(F, (i) => F.flag[i] & FLAG.front) > 200);
  const seen = new Set();
  each(F, (i) => { seen.add(Math.floor(F.idle[i] / 3)); assert.equal(Math.floor(F.idle[i] / 3), Math.floor(F.act[i] / 3)); assert.ok(F.act[i] > F.idle[i]); });
  assert.equal(seen.size, cast.length);
  assert.ok(F.rows.every(Number.isFinite));
  assert.deepEqual(dress.dressCrowd(seats.slice(0, 500), theme, { cast }).rows, dress.dressCrowd(seats.slice(0, 500), theme, { cast }).rows);
});

test("each home crowd dresses its own way", () => {
  const a = dress.crowdOf(themeOf("SEA")), b = dress.crowdOf(themeOf("LAC"));
  assert.ok(a.share > b.share && a.cold > b.cold && a.energy > b.energy);
  const odd = dress.crowdOf({ homeKey: "XYZ" });
  assert.ok(odd.share > 0.2 && odd.share < 0.7);
  const beanies = (F) => each(F, (i) => cast[Math.floor(F.idle[i] / 3)].hat === 2);
  const some = seats.slice(0, 3000);
  assert.ok(beanies(dress.dressCrowd(some, theme, { cast, snow: 1 })) > beanies(dress.dressCrowd(some, themeOf("MIA"), { cast })));
});

test("any arrangement of seats works", () => {
  const flat = Array.from({ length: 30 }, (_, i) => ({ x: i * 0.8, y: 150, z: 20, yaw: -Math.PI / 2, section: "deck", row: 0 }));
  const F = dress.dressCrowd([...seats.slice(0, 600), ...flat], theme, { cast, density: 1 });
  assert.equal(each(F, (i) => F.flag[i] & FLAG.terrace && F.idle[i] % 3 === 1), 30);
  const marked = dress.dressCrowd(seats.slice(0, 100).map((s) => ({ ...s, stand: true })), theme, { cast, density: 1 });
  assert.equal(each(marked, (i) => marked.flag[i] & FLAG.terrace), 100);
  const club = dress.dressCrowd(seats.slice(0, 100).map((s) => ({ ...s, club: true })), theme, { cast });
  assert.ok(club.flag.every((f) => f & FLAG.club));
  for (const list of [[], [{ x: 0, y: 0, z: 0 }], seats.slice(0, 800).reverse()]) {
    const c = crowd.createCrowd({ light, seats: list, theme: {}, data });
    c.watch(state({ cut: true }));
    c.update(10, 0.5);
    c.dispose();
  }
  // Without the baked tables, as other tests build it.
  const bare = crowd.createCrowd({ light, seats: seats.slice(0, 50), theme, density: 1, data: { atlas: null, normals: null, cells: null, meta: {} } });
  assert.equal(bare.count, 50);
  bare.dispose();
});

test("home wins raise the home crowd, and a calm crowd stays modest", () => {
  const won = (home, size = 1) => ({ side: home ? "O" : "D", size, kind: "td", home });
  const win = react.moodOf(state({ phase: "dead", won: won(true), cheer: 0.85 }), 0.85);
  assert.ok(win[0] > 0.9 && win[1] === 0);
  const loss = react.moodOf(state({ phase: "dead", won: won(false) }), 0.12);
  assert.ok(loss[0] === 0 && loss[1] > 0.9 && loss[2] > 0);
  assert.deepEqual(react.moodOf(state(), 0.12), [0, 0, 0, 0]);
  const picked = react.moodOf(state({ phase: "yac", ball: [CENTER_X, 95, 1], outcome: { side: "D", size: 1, kind: "int", home: false } }), 0.12);
  assert.ok(picked[0] === 0 && picked[1] > 0.5, "an interception return raises the defense's fans");
  assert.deepEqual(react.moodOf(state({ phase: "dead", won: { side: null, size: 0.1, kind: "run", home: null } }), 0.12), [0, 0, 0, 0]);
  assert.ok(react.moodOf(state({ phase: "dead", won: won(true), since: 20 }), 0.12)[0] === 0);
  const calm = react.moodOf(state({ phase: "dead", won: won(true), cheer: 0.85, calm: true }), 0.85);
  assert.ok(calm[0] > 0.2 && calm[0] < 0.7);
  assert.ok(react.moodOf(null, 1)[0] === 1 && react.moodOf(null, 0.12)[0] === 0);
});

test("spectators rise one after another and ease up", () => {
  const M = react.createMood();
  let t = 0;
  M.step(t, [0, 0, 0, 0]);
  assert.ok(M.still);
  const run = (s, want) => { for (let i = 0; i < s * 20; i++) M.step((t += 0.05), want); };
  run(0.5, [1, 0, 0, 0]);
  const early = react.progressOf(M.hist, 0, 0.3, 0, M.phase), late = react.progressOf(M.hist, 0, 0.3, 1, M.phase);
  assert.ok(early > 0 && early < 1, `early ${early}`);
  assert.equal(late, 0);
  run(4, [1, 0, 0, 0]);
  assert.ok(react.progressOf(M.hist, 0, 0.3, 1, M.phase) > 0.99);
  run(8, [0, 0, 0, 0]);
  assert.ok(M.still);
  M.step(t + 10, [1, 0, 0, 0]);
  assert.ok(react.progressOf(M.hist, 0, 0.5, 1) > 0.99, "a jump in time settles");
});

test("the crowd keeps what the world calls and works without watch", () => {
  const c = crowd.createCrowd({ light, assets: {}, seats, theme, density: 0.93, data });
  assert.equal(c.count, dressed.count);
  const mats = new Set(c.mesh.children.map((m) => m.material));
  const main = [...mats].find((m) => m.userData.gxTag === "crowd");
  assert.ok(main);
  for (const m of mats) assert.equal(m.userData.weather, "own");
  c.update(1, 0.9);
  assert.ok(c.stats().mood[0] > 0.5);
  assert.equal(c.stats().sheets.reduce((a, b) => a + b, 0), seats.length);
  c.dispose();
});

test("relief goes to the nearest, within budget, and less at lower quality", () => {
  const c = crowd.createCrowd({ light, seats, theme, data });
  const mats = c.mesh.children.map((m) => [m.material, m.material.version]);
  const tris = [];
  for (const q of [0, 1, 2]) {
    c.quality(q);
    c.watch(state({ cut: true, camera: camera([CENTER_X, 60, 6], [CENTER_X, 135, 8], 20) }));
    const s = c.stats();
    assert.ok(s.sheets[0] <= pick.BUDGETS[q].most[0] && s.sheets[1] <= pick.MOST[1]);
    const all = s.sheets.reduce((a, b) => a + b, 0);
    assert.ok(all > 500 && all < seats.length / 2, `${all} drawn`);
    tris.push(s.triangles);
  }
  assert.ok(tris[0] > tris[1] && tris[1] > tris[2] && tris[2] <= tris[0] / 2, tris.join(" "));
  assert.ok(tris[0] <= 110000, `${tris[0]} triangles`);
  atlas.SHEETS.forEach((s, i) => assert.ok(atlas.sheetOf(s).tris + (i < 2 ? 2 : 0) <= pick.COST[i]));
  for (const [m, v] of mats) assert.equal(m.version, v);
  c.dispose();
});

test("lighting's newer functions are used only where it has them", () => {
  const wx = inputs.weatherInputs(light);
  assert.equal(shade.lightFor({ ...light, version: undefined }, wx).rig, null);
  const plain = shade.crowdShaders(light.glsl, wx, shade.lightFor({ ...light, version: undefined }, wx), data.shared);
  assert.ok(!/gxKey|gxSpill/.test(plain.vertexShader));
  const rig = { apply: true, floodlit: true, key: { stands: 0 }, ambient: 1, floods: { stands: 0 } };
  const how = shade.lightFor({ ...light, version: 2, glslMore: "#define GX_LIGHT\n#define GX_FLOODLIT 1", rig }, wx);
  assert.ok(how.rig && how.flood);
  const src = shade.crowdShaders(light.glsl, wx, how, data.shared).vertexShader;
  assert.ok(src.indexOf("#ifdef GX_LIGHT") >= 0 && src.indexOf("#ifdef GX_LIGHT") < src.indexOf("gxSpill"));
  const night = inputs.createWeatherInputs({ active: true, relit: true, night: 1, stands: [1, 1, 1], banks: [{ dir: [0, 0, 1], at: [0, 0, 50], color: [1, 1, 1] }] });
  assert.ok(shade.lightFor(light, night).flood);
});

test("shaded stands take lighting's lift from a block lighting can replace", () => {
  const wx = inputs.weatherInputs(light);
  const names = ["uGxTune", "uGxForm", "uGxForm2", "uGxForm3"];
  const U = { ...light.U, ...Object.fromEntries(names.map((n) => [n, { value: new THREE.Vector4(1, 1, 1, 1) }])) };
  const rig = { apply: true, stadiumShadow: true, given: false, floodlit: false, key: { stands: 1 }, ambient: { stands: 1 }, floods: { stands: 0 } };
  const glslMore = "#define GX_LIGHT 2\n#define GX_FLOODLIT 0";
  const day = { ...light, version: 2, glslMore, rig, U };
  const shaders = (l) => shade.crowdShaders(l.glsl, wx, shade.lightFor(l, wx), data.shared);
  const OPEN = "// <gx-crowd-lift>", SHUT = "// </gx-crowd-lift>", SIG = "vec3 gxCrowdLift(vec3 w, vec3 face, float sky, float vis) {";
  const CALL = "amb += gxCrowdLift(w, face, sky, vis);", OLD = "amb *= 1.0 + uGxTune.z";
  const count = (s, x) => s.split(x).length - 1;

  const c = crowd.createCrowd({ light: day, seats: seats.slice(0, 400), theme, data });
  const mats = new Map(c.mesh.children.map((m) => [m.material.userData.gxTag, m.material]));
  assert.deepEqual([...mats.keys()].sort(), ["crowd", "crowd-shade"]);
  for (const m of mats.values()) {
    const src = m.vertexShader, a = src.indexOf(OPEN), z = src.indexOf(SHUT);
    assert.ok(a > 0 && z > a && count(src, OPEN) === 1 && count(src, SHUT) === 1);
    const above = src.slice(0, a), block = src.slice(a, z + SHUT.length), below = src.slice(z + SHUT.length);
    assert.ok(above.includes(glslMore) && /uniform vec3 uSunDir/.test(above) && /uniform vec3 uSunCol/.test(above) && /uniform vec3 uSkyAvg/.test(above));
    assert.ok(block.includes("uniform vec4 uGxTune, uGxForm, uGxForm2, uGxForm3;") && block.includes(SIG));
    for (const u of ["uGxTune.z", "uGxForm.y", "uGxForm2.z", "uGxForm2.w", "uGxForm3.x", "gxStandAt(", "gxStandFill("]) assert.ok(block.includes(u), u);
    assert.ok(below.includes(CALL) && below.includes("uGxTune.w") && !src.includes(OLD));
    // A replacement of lighting's own leaves nothing behind that leans on the default.
    const rest = above + below;
    assert.ok(!/gxStand|uGxForm|uniform vec4 uGxTune/.test(rest));
    assert.ok(!/gxCrowdLift|uGxTune/.test(m.fragmentShader));
    for (const n of Object.keys(U)) assert.equal(m.uniforms[n], U[n], n);
  }
  c.dispose();

  // Earlier lighting, and rigs outside clear daylight, keep what they had.
  const without = (n) => { const o = { ...U }; delete o[n]; return o; };
  for (const l of [
    ...names.slice(1).map((n) => ({ ...day, U: without(n) })),
    { ...day, rig: { ...rig, stadiumShadow: false } }, { ...day, rig: { ...rig, given: true } },
  ]) {
    const src = shaders(l).vertexShader;
    assert.ok(!src.includes(OPEN) && !src.includes("gxCrowdLift") && src.includes(OLD) && count(src, "uniform vec4 uGxTune;") === 1);
  }
  for (const l of [{ ...day, rig: { ...rig, floodlit: true } }, { ...day, rig: { ...rig, apply: false } }, { ...day, version: 1 }, { ...day, U: without("uGxTune") }]) {
    assert.ok(!shaders(l).vertexShader.includes("gxCrowdLift"));
  }
  // The same lighting's night is brightened as a whole; earlier nights are left alone.
  const night = { ...day, rig: { ...rig, given: true, stadiumShadow: false, floodlit: true } };
  const nightSrc = (l) => shaders(l).vertexShader;
  assert.ok(shade.lightFor(day, wx).sun > 1 && shade.lightFor(day, wx).gain === 1);
  assert.ok(shade.lightFor(night, wx).gain > 1 && /key \*= [\d.]+; amb \*= [\d.]+;/.test(nightSrc(night)));
  for (const l of [{ ...night, U: without("uGxForm2") }, { ...night, version: 1 }, { ...day, U: without("uGxForm2") }]) {
    const how = shade.lightFor(l, wx);
    assert.ok(how.sun === 1 && how.gain === 1 && !/key \*= [\d.]+;/.test(nightSrc(l)));
  }
  // On a tree that carries the newer lighting, its own daylight gets the block.
  if (light.version >= 2 && names.every((n) => light.U[n])) assert.ok(shaders(light).vertexShader.includes(OPEN));
});

test("visitor and loud sections keep a sensible size in every venue", () => {
  const check = (list, th, what) => {
    const F = dress.dressCrowd(list, th, { cast, density: 1 });
    const loud = each(F, (i) => F.flag[i] & FLAG.loud) / F.count, away = each(F, (i) => F.flag[i] & FLAG.away) / F.count;
    const want = dress.BLOCKS.loud + (F.crowd.share > 0.4 ? dress.BLOCKS.loud2 : 0);
    assert.ok(loud > want * 0.7 && loud < want * 1.35, `${what}: ${loud} loud`);
    assert.ok(away > dress.BLOCKS.visit * 0.7 && away < dress.BLOCKS.visit * 1.35 + 0.012, `${what}: ${away} visiting`);
  };
  for (const team of ["KC", "TEN", "GB"]) {
    const th = themeOf(team, "SF");
    check(venues.buildVenue(venues.venueOf(th)).S.seats, th, team);
  }
  // One section a side, and sections of a handful.
  check(seats.map((s) => ({ ...s, section: Math.floor(s.section / 10) })), theme, "whole sides");
  check(seats.map((s, i) => ({ ...s, section: Math.floor(i / 30) })), theme, "slivers");
});

test("a calm crowd stays quiet until the whistle of a big play", () => {
  const calm = (o) => react.moodOf(state({ calm: true, ...o }), 0.9);
  const none = [0, 0, 0, 0];
  assert.deepEqual(calm({ phase: "air", ball: [CENTER_X, 95, 5] }), none);
  assert.deepEqual(calm({ phase: "yac", ball: [CENTER_X, 95, 1] }), none);
  assert.deepEqual(calm({ phase: "yac", ball: [CENTER_X, 70, 1], outcome: { side: "D", size: 1, kind: "int", home: false } }), none);
  assert.deepEqual(calm({ road: true, down: 4, los: 90 }), none);
  assert.deepEqual(calm({ phase: "dead", won: { side: "O", size: 0.6, kind: "complete", home: true } }), none);
  assert.ok(calm({ phase: "dead", won: { side: "O", size: 0.75, kind: "complete", home: true } })[0] > 0.3);
});

test("a replay shows each moment the same way however it is reached", () => {
  const R = react.createReactions(), len = 6;
  const won = { side: "O", size: 1, kind: "td", home: true };
  const at = (t) => ({ t, phase: t >= len ? "dead" : t >= 3 ? "yac" : t >= 2 ? "air" : "live", ball: [CENTER_X, 40 + Math.min(t, len) * 10, 1] });
  let now = 10;
  const frame = (o) => R.watch({ ...state({ camera: null, calm: true }), now: (now += 0.05), ...o });
  frame({});
  for (let t = 0; t < len; t += 0.05) {
    frame(at(t));
    assert.ok(R.mood.still, `quiet at ${t}`);
  }
  for (let i = 0; i < 20; i++) frame({ ...at(len), won, outcome: won, since: i * 0.05 });
  const live = react.progressOf(R.mood.hist, 0, 0.2, 0.1, R.mood.phase);
  assert.ok(live > 0.8, `up a second after the whistle: ${live}`);

  // First Person's replay carries no outcome and opens on the last frame.
  const tape = (t, o = {}) => frame({ ...at(t), replay: true, length: len, ...o });
  tape(len, { cut: true, dt: 0 });
  assert.ok(R.replay && R.outcome.kind === "td");
  assert.ok(Math.abs(react.progressOf(R.mood.hist, 0, 0.2, 0.1, R.mood.phase) - live) < 0.25, "carried over the cut");

  const look = () => [...R.mood.hist, R.mood.phase, R.clock, R.ball[0], R.ball[1]];
  for (let i = 0; i <= 116; i++) tape(i / 20);
  const played = look();
  assert.ok(R.mood.level[0] > 0.2);
  tape(5.8, { paused: true });
  for (let i = 0; i < 10; i++) tape(5.8, { paused: true });
  assert.deepEqual(look(), played, "held while paused");
  tape(1, { paused: true, cut: true, dt: 0 });
  assert.ok(R.mood.still, "scrubbed back to the snap");
  tape(5.8, { paused: true, cut: true, dt: 0 });
  assert.deepEqual(look(), played, "scrubbed forward again");
  tape(len, { paused: true, cut: true, dt: 0 });
  for (let i = 0; i < 10; i++) tape(len, { paused: true });
  const end = look();
  tape(len, { paused: true, cut: true, dt: 0 });
  assert.deepEqual(look(), end, "a camera cut changes nothing");
  tape(len);
  for (let i = 0; i < 10; i++) tape(len);
  assert.ok(R.at > len + 0.4, "the crowd carries on past the last frame");
  const held = R.at;
  tape(len, { cut: true, dt: 0 });
  assert.equal(R.at, held);
});

test("a calm crowd is up by the last frame of a replay", () => {
  const up = (R) => each(dressed, (i) => {
    if (dressed.flag[i] & FLAG.away) return false;
    const b = dressed.rows[i * 16 + 11];
    return react.progressOf(R.mood.hist, 0, (b % 256) / 255, (Math.floor(b / 256) % 256) / 255, R.mood.phase, true) > 0.5;
  }) / each(dressed, (i) => !(dressed.flag[i] & FLAG.away));
  const len = 4;
  const play = (outcome, road, at) => {
    const R = react.createReactions();
    let now = 10;
    const frame = (o) => R.watch({ ...state({ camera: null, calm: true, road }), now: (now += 0.05), ...o });
    frame({});
    for (let t = 0; t < len; t += 0.05) frame(at(t));
    frame({ ...at(len), replay: true, length: len, outcome, cut: true, dt: 0 });
    frame({ ...at(len / 2), replay: true, length: len, outcome, paused: true, cut: true, dt: 0 });
    assert.equal(up(R), 0, "at rest mid-play");
    frame({ ...at(len), replay: true, length: len, outcome, paused: true, cut: true, dt: 0 });
    return up(R);
  };
  const sack = play({ side: "D", size: 0.7, kind: "sack", home: true }, true, (t) => ({ t, phase: t >= len ? "dead" : "live", ball: [CENTER_X, 40 - Math.min(t, len) * 2, 1] }));
  assert.ok(sack > 0.2, `sack ${sack}`);
  const td = play({ side: "O", size: 1, kind: "td", home: true }, false, (t) => ({ t, phase: t >= len ? "dead" : t >= 2 ? "yac" : t >= 1 ? "air" : "live", ball: [CENTER_X, 40 + Math.min(t, len) * 15, 1] }));
  assert.ok(td > 0.45, `touchdown ${td}`);
});

// Share of one side of the dressed crowd that is up, or dismayed.
function shareOf(R, away = false, glum = false) {
  let n = 0, up = 0;
  each(dressed, (i) => {
    if (!!(dressed.flag[i] & FLAG.away) !== away) return;
    const b = dressed.rows[i * 16 + 11], byte = (k) => ((b >> (8 * k)) & 255) / 255;
    n++;
    if (react.progressOf(R.mood.hist, (away ? 1 : 0) + (glum ? 2 : 0), byte(glum ? 2 : 0), byte(1), R.mood.phase, true) > 0.5) up++;
  });
  return up / n;
}

// A calm crowd that watched a play live and is shown its replay.
function replayed(outcome, { len = 4, air = 1.5, yac = len, road = false, dead = 0 } = {}) {
  const R = react.createReactions();
  let now = 10;
  const at = (t) => ({ t, phase: t >= len ? "dead" : t >= yac ? "yac" : t >= air ? "air" : "live", ball: [CENTER_X, 40 + Math.min(t, len) * 8, 1] });
  const frame = (o) => R.watch({ ...state({ camera: null, calm: true, road }), now: (now += 0.05), ...o });
  frame({});
  for (let t = 0; t < len - 1e-6; t += 0.05) {
    frame({ ...at(t), outcome: t >= yac && outcome.kind === "int" ? outcome : null });
    assert.ok(R.mood.still, `live play stays still at ${t}`);
  }
  for (let i = 0; i < dead * 20; i++) frame({ ...at(len), won: outcome, outcome, since: i * 0.05 });
  const tape = (t, o = {}) => frame({ ...at(t), replay: true, length: len, outcome: dead ? null : outcome, ...o });
  const jump = (t) => tape(t, { paused: true, cut: true, dt: 0 });
  tape(len, { cut: true, dt: 0 });
  return { R, frame, tape, jump };
}

test("a play decided at the catch gets as clear a reaction as one with a run after it", () => {
  const plays = [
    [{ side: "O", size: 1, kind: "td", home: true }, false, 0.55],
    [{ side: "O", size: 1, kind: "td", home: false }, true, 0.65],
    [{ side: "D", size: 1, kind: "int", home: false }, false, 0.65],
    [{ side: "D", size: 1, kind: "int", home: true }, true, 0.55],
    [{ side: "O", size: 0.75, kind: "complete", home: true }, false, 0.25],
    [{ side: "O", size: 0.75, kind: "complete", home: false }, true, 0.4],
  ];
  for (const [o, road, least] of plays) {
    const end = (opt) => { const { R, jump } = replayed(o, { road, ...opt }); jump(4); return shareOf(R, !o.home); };
    const ran = end({ yac: 2.5 }), what = `${o.kind} ${o.home ? "home" : "away"}`;
    for (const yac of [4, 3.9]) {
      const { R, tape, jump } = replayed(o, { road, yac });
      jump(2);
      assert.ok(R.mood.still, `${what}: at rest mid-play`);
      jump(3.2);
      assert.ok(R.mood.still, `${what}: at rest until the last part of the flight`);
      jump(4);
      const up = shareOf(R, !o.home);
      assert.ok(up > least, `${what}: ${up} up at the end`);
      assert.ok(Math.abs(up - ran) < 0.02, `${what}: ${up} against ${ran} after a run`);
      assert.ok(shareOf(R, o.home, true) > 0.1, `${what}: the other side slumps`);
      const scrubbed = [...R.mood.hist, R.mood.phase];
      jump(3.7);
      const part = [...R.mood.hist, R.mood.phase];
      for (let i = 0; i <= 74; i++) tape(i / 20);
      assert.deepEqual([...R.mood.hist, R.mood.phase], part, `${what}: played and scrubbed agree`);
      jump(4);
      assert.deepEqual([...R.mood.hist, R.mood.phase], scrubbed);
    }
  }
  // A quick interception has less room and still shows.
  const { R, jump } = replayed({ side: "D", size: 1, kind: "int", home: true }, { len: 1.5, air: 0.4, road: true });
  jump(0.75);
  assert.ok(R.mood.still);
  jump(1.5);
  assert.ok(shareOf(R) > 0.5, `quick play ${shareOf(R)}`);
  // An ordinary catch moves nobody.
  const dull = replayed({ side: "O", size: 0.4, kind: "complete", home: true });
  dull.jump(4);
  assert.ok(dull.R.mood.still);
});

test("sacks keep at least the reaction they had", () => {
  for (const len of [1.5, 2.5, 4]) for (const home of [true, false]) {
    const won = { side: "D", size: 0.7, kind: "sack", home };
    const { R, jump } = replayed(won, { len, air: len, road: home });
    jump(len);
    // What the same crowd showed with the earlier head start and pace.
    const from = len - Math.min(0.6, len * 0.3), old = { mood: react.createMood() };
    old.mood.show(len, (t, out) => react.moodOf({ calm: true, won: t >= from ? won : null, since: t - from }, 0, out), 0, 2);
    assert.ok(shareOf(R, !home) >= shareOf(old, !home), `sack of ${len}s`);
  }
});

test("leaving a replay for the next snap settles the crowd at once", () => {
  for (const cut of [true, false]) for (const kind of ["sack", "complete"]) {
    const won = { side: kind === "sack" ? "D" : "O", size: kind === "sack" ? 0.7 : 0.75, kind, home: true };
    const { R, frame, jump } = replayed(won, { road: kind === "sack", dead: 1 });
    jump(4);
    assert.ok(shareOf(R) > 0.15);
    frame({ cut, los: 60 });
    assert.ok(R.mood.still, `${kind} cut ${cut}`);
    assert.deepEqual(R.mood.level, [0, 0, 0, 0]);
  }
  // Coming back to the same whistle keeps the reaction.
  const won = { side: "O", size: 0.75, kind: "complete", home: true };
  const { R, frame, jump } = replayed(won, { dead: 1 });
  jump(4);
  frame({ phase: "dead", t: 4, won, outcome: won, since: 1 });
  assert.ok(shareOf(R) > 0.2);
});

test("the shade behind spectators takes one pass, and dismayed standers have a seat to drop into", () => {
  const c = crowd.createCrowd({ light, seats: seats.slice(0, 400), theme, data });
  const m = c.mesh.children.find((x) => x.material.userData.gxTag === "crowd-shade").material;
  assert.equal(m.forceSinglePass, true);
  assert.equal(m.side, THREE.DoubleSide);
  assert.equal(dress.POSES, 3, "the shader finds a stander's seat one figure back");
  for (let i = 0; i < dressed.n; i++) if (dressed.kind[i]) assert.ok(dressed.idle[i] % 3 < 2);
  c.dispose();
});

test("a replay never seen live reads its outcome from the link or the ball", () => {
  const run = (outcome, y) => {
    const R = react.createReactions();
    for (let i = 0; i < 30; i++) R.watch(state({ camera: null, calm: true, now: 5 + i * 0.05, replay: true, phase: "dead", t: 3, length: 3, outcome, ball: [CENTER_X, y, 1] }));
    return R;
  };
  assert.ok(run({ side: "D", size: 1, kind: "int", home: false }, 50).mood.level[1] > 0.3);
  assert.equal(run(null, 36).outcome.kind, "sack");
  assert.ok(run(null, 101).mood.level[0] > 0.3);
  // A snap watched from outside with no tape is followed live.
  const R = react.createReactions();
  R.watch(state({ camera: null, replay: true, phase: "live", t: 1, length: 0 }));
  assert.equal(R.replay, false);
});

test("the link tells a replay's outcome from a result kept aside", () => {
  const L = link.createLink({ theme: {}, stadium: {}, crowd: {}, sideline: {} }, { calm: true });
  const qb = { x: 20, y: 40, side: "O" }, keptResult = { td: true, kind: "complete", yards: 60 };
  const play = Object.create({ phase: "live", los: 40, down: 1, togo: 10, qb, byId: { o_X: { side: "O" } }, result: null, carrier: null });
  const frame = (state, tape) => L.frame({ state, tape }, null, { now: 1, cheer: 0 });
  frame(play, { t: 1, duration: 6 });
  assert.equal(L.state.outcome, null);
  Object.assign(play, { keptResult, keptCarrier: "o_X" });
  frame(play, { t: 1, duration: 6 });
  assert.deepEqual(L.state.outcome, { side: "O", size: 1, kind: "td", home: true });
  play.phase = "dead";
  frame(play, { t: 6, duration: 6 });
  assert.equal(L.state.won, null, "only the outcome is filled in");
  frame({ phase: "live", keptResult });
  assert.equal(L.state.outcome, null, "ignored outside a replay");
});

test("the link notices a touchdown marked after the whistle", () => {
  const L = link.createLink({ theme: {}, stadium: {}, crowd: {}, sideline: {} }, { calm: true });
  const play = { phase: "dead", los: 88, down: 1, togo: 10, qb: { x: 20, y: 84 }, byId: { o_X: { side: "O" } }, carrier: "o_X", result: { kind: "complete", yards: 11.9 } };
  L.frame({ state: play }, null, { now: 1, cheer: 0 });
  L.frame({ state: play }, null, { now: 1.05, cheer: 0 });
  assert.equal(L.state.won.size, 0.4);
  play.result.td = true;
  L.frame({ state: play }, null, { now: 1.1, cheer: 0 });
  assert.equal(L.state.won.size, 1);
  assert.equal(L.state.outcome.kind, "td");
  assert.ok(L.state.since > 0);
});
