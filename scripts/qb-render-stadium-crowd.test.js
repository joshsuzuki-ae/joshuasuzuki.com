// The crowd of the new renderer (qb/gfx/stadium/crowd/): who sits where,
// how they take the play, how they are drawn and what it all costs.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(root, "qb", file)).href);
const [shared, lighting, teams, crowd, dress, react, atlas, pick, shade, looks, inputs] = await Promise.all(
  ["gfx/render/shared.js", "gfx/render/lighting.js", "js/render/teams.js", "gfx/render/crowd.js", "gfx/stadium/crowd/dress.js", "gfx/stadium/crowd/react.js",
    "gfx/stadium/crowd/atlas.js", "gfx/stadium/crowd/pick.js", "gfx/stadium/crowd/shade.js", "gfx/render/looks/index.js", "gfx/weather/inputs.js"].map(load),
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
  // Four bytes a texel for the atlas, two for masks, two at half size for
  // normals, a third more for mipmaps, and 64 bytes for each of 60,000.
  const texels = m.size[0] * m.size[1], gpu = texels * (6 + 2 * m.nscale ** 2) * 4 / 3 + 60000 * 64;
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
  assert.ok(F.col.every(Number.isFinite));
  assert.deepEqual(dress.dressCrowd(seats.slice(0, 500), theme, { cast }).col, dress.dressCrowd(seats.slice(0, 500), theme, { cast }).col);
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
  assert.ok(tris[0] < 200000);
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
