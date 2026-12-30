// Keeping the live scoreboard readable (qb/gfx/stadium/): less weather
// haze on it, clear sight over the crowd, and taller ribbons.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(root, "qb", file)).href);
const [shared, lighting, looks, teams, bowl, venues, parts, shade] = await Promise.all(
  ["gfx/render/shared.js", "gfx/render/lighting.js", "gfx/render/looks/index.js", "js/render/teams.js", "gfx/stadium/bowl.js",
    "gfx/stadium/venues.js", "gfx/stadium/parts.js", "gfx/stadium/sign-shade.js"].map(load),
);
const { THREE, CENTER_X, MID_Y } = shared;

const fakeRenderer = () => ({
  initTexture() {}, setRenderTargetTextures() {}, setRenderTarget() {}, getRenderTarget: () => null, clear() {}, render() {},
  getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
});

// The live board's and the fixed signs' programs in one look.
async function programs(kickoff, kind) {
  const theme = teams.resolveTheme({ team: "KC", opponent: "GB", kickoff, weather: { kind } });
  const renderer = fakeRenderer(), scene = new THREE.Scene();
  let look = await looks.resolveLook(undefined, theme);
  if (look.setup) look = { ...look, ...(await look.setup({ renderer, scene, settings: {}, theme, options: {} })) };
  const tex = () => new THREE.Texture();
  const light = lighting.createLighting(renderer, scene, { sky: tex(), noise: tex(), concrete: tex(), surfaces: tex() }, look);
  const U = { uAccent: { value: new THREE.Vector3() }, uSt: { value: new THREE.Vector4(0, 0, 1, 0) } };
  const mats = [true, false].map((live) => shade.signMaterial(light, tex(), { U, live, venue: { kind: "cauldron" } }));
  for (const m of mats) scene.add(new THREE.Mesh(new THREE.BufferGeometry(), m));
  light.finish(scene);
  return mats.map((m) => {
    const lib = THREE.ShaderLib.standard, sh = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: {} };
    m.onBeforeCompile(sh, renderer);
    return { src: sh.fragmentShader, key: m.customProgramCacheKey() };
  });
}

test("weather haze thins on the live board alone", async () => {
  assert.ok(shade.BOARD_HAZE > 0.3 && shade.BOARD_HAZE <= 0.5, "half to two thirds of the haze goes");
  for (const [kickoff, kind] of [["day", "snow"], ["dusk", "snow"], ["night", "snow"], ["day", "rain"]]) {
    const [board, signs] = await programs(kickoff, kind);
    assert.match(board.src, /vec3 sgClear = outgoingLight; outgoingLight = gxAir\(outgoingLight, vGxW\); outgoingLight = mix\(sgClear, outgoingLight, [\d.]+\);/, `${kickoff} ${kind}`);
    assert.ok(!signs.src.includes("sgClear"));
    assert.ok(board.key.includes("stadium-signs"));
    assert.notEqual(board.key, signs.key, "the board has a program of its own");
  }
  for (const kind of ["clear", "wind"]) {
    const [board, signs] = await programs("day", kind);
    assert.ok(!board.src.includes("sgClear"), kind);
    assert.equal(board.key, signs.key);
  }

});

// Live cards of one kind: corners, size and the way they face.
function cards(L, face) {
  const out = [];
  for (let i = 0; i < L.pos.length; i += 12) {
    if (parts.LIVE[L.ex[(i / 3) * 4 + 2]] !== face) continue;
    const a = Array.from(L.pos.slice(i, i + 3)), b = Array.from(L.pos.slice(i + 3, i + 6)), h = L.pos[i + 11] - a[2];
    const w = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / w, (b[1] - a[1]) / w], n = [u[1], -u[0]];
    const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, a[2]];
    const local = (x, y) => [(x - c[0]) * u[0] + (y - c[1]) * u[1], (x - c[0]) * n[0] + (y - c[1]) * n[1]];
    out.push({ c, w, h, u, n, local });
  }
  return out;
}
const build = (homeKey) => venues.buildVenue(venues.venueOf({ homeKey })).S;
const cauldron = build("KC");

test("the heritage press box's strip clears the fans' heads", () => {
  for (const team of ["CHI", "GB"]) {
    const S = build(team), strip = cards(S.live, "strip").find((k) => k.c[0] > CENTER_X + 60);
    assert.ok(strip, `${team} has a strip on the east side`);
    const seats = S.seats.map((s) => [...strip.local(s.x, s.y), s.z]).filter(([x, f]) => f > 0 && f < 30 && Math.abs(x) < strip.w / 2 + 20);
    for (const eye of [[CENTER_X, MID_Y], [CENTER_X, 15], [CENTER_X, 85], [45, MID_Y]]) {
      const [ex, ef] = strip.local(...eye);
      for (const [x, f, z] of seats) {
        const k = f / ef, x0 = (x - ex * k) / (1 - k);
        if (Math.abs(x0) > strip.w / 2) continue;
        const sight = strip.c[2] + (2 - strip.c[2]) * k;
        assert.ok(sight > z + 1.8, `${team}: a fan ${f.toFixed(1)} yd out covers the strip from ${eye}`);
      }
    }
  }
});

test("a slim deck front gives the score a taller panel", () => {
  const deck = (drop, ribbonO) => {
    const S = parts.createSite(cauldron.P);
    const T = parts.tier({ d0: 30, z0: 30, rise: 0.6, rows: 12 });
    S.upperDeck(T, bowl.EAST - 60, bowl.EAST + 60, { front: "slim", drop, ribbonO });
    return { S, T, live: cards(S.live, "ribbon") };
  };
  const { S, T, live } = deck(2.6);
  assert.equal(live.length, 1);
  const [k] = live;
  assert.ok(Math.abs(k.h - 2) < 1e-3 && Math.abs(k.w / k.h - parts.LIVE_ASPECT.ribbon) < 1e-3);
  assert.ok(k.c[2] + k.h < T.z0 + 0.35 && k.c[2] > T.z0 - 2.6, "inside the deck's front");
  assert.ok(S.signs.pos.length > 0, "the rest of the ribbon stays");
  // A shallow front keeps the old ribbon, and a deck without a score has none.
  assert.ok(Math.abs(deck(1.5).live[0].h - 1.4) < 1e-3);
  assert.equal(deck(2.6, { game: false }).live.length, 0);
});

test("the cauldron's ribbons are tall enough to read", () => {
  const live = cards(cauldron.live, "ribbon");
  assert.ok(live.length >= 2);
  for (const k of live) assert.ok(k.h > 1.8, `a ribbon ${k.h.toFixed(2)} yd tall`);
});

// Fails if a face stands between any eye and a live card.
function inSight(meshes, k, eyes) {
  const near = [];
  for (const C of meshes) for (let i = 0; i < C.idx.length; i += 3) {
    const t = [0, 1, 2].map((j) => Array.from(C.pos.slice(C.idx[i + j] * 3, C.idx[i + j] * 3 + 3)));
    if (Math.max(...t.map((p) => p[2])) < 5) continue;
    const q = t.map((p) => k.local(p[0], p[1])), f = q.map((p) => p[1]), x = q.map((p) => p[0]);
    if (Math.max(...f) < 0.01 || Math.min(...f) > 60 || Math.max(...x) < -k.w / 2 - 20 || Math.min(...x) > k.w / 2 + 20) continue;
    near.push(new THREE.Triangle(...t.map((p) => new THREE.Vector3(...p))));
  }
  const ray = new THREE.Ray(), at = new THREE.Vector3();
  for (const eye of eyes) for (const u of [-0.45, 0, 0.45]) for (const v of [0.1, 0.5, 0.9]) {
    const to = new THREE.Vector3(k.c[0] + k.u[0] * u * k.w + k.n[0] * 0.05, k.c[1] + k.u[1] * u * k.w + k.n[1] * 0.05, k.c[2] + v * k.h);
    ray.origin.set(...eye);
    const far = ray.origin.distanceTo(to);
    ray.lookAt(to);
    for (const t of near) if (ray.intersectTriangle(t.a, t.b, t.c, false, at) && at.distanceTo(ray.origin) < far) assert.fail(`card at ${k.c} covered from ${eye} at ${at.toArray()}`);
  }
}

test("the open venue's far strip and side ribbons are in plain view", () => {
  const S = build("PIT"), meshes = [S.B.done(), S.signs, S.glass];
  const strip = cards(S.live, "strip").find((k) => k.c[1] > 140);
  assert.ok(strip);
  inSight(meshes, strip, [[CENTER_X, 20, 2], [10, 80, 2], [43, 50, 2]]);
  const ribbons = cards(S.live, "ribbon");
  for (const k of ribbons) {
    inSight(meshes, k, [[CENTER_X, MID_Y, 2], [CENTER_X, 25, 2], [CENTER_X, 75, 2]]);
    assert.ok(Math.abs(k.w / k.h - parts.LIVE_ASPECT.ribbon) < 1e-3);
  }
  assert.equal(ribbons.length, 2, "one on each sideline");
});
