// The stadiums of the new renderer (qb/gfx/stadium/): one venue per home
// team, room for the cameras, clear sight of the screens, and no sign
// drawn close over another face.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(root, "qb", file)).href);
const [shared, lighting, looks, teams, bowl, venues, build, parts, signs, stadium, link, camera, kit] = await Promise.all(
  ["gfx/render/shared.js", "gfx/render/lighting.js", "gfx/render/looks/index.js", "js/render/teams.js", "gfx/stadium/bowl.js", "gfx/stadium/venues.js",
    "gfx/stadium/build.js", "gfx/stadium/parts.js", "gfx/stadium/signs.js", "gfx/render/stadium.js", "gfx/stadium/link.js", "gfx/camera/geom.js", "gfx/stadium/kit.js"].map(load),
);
const { THREE, CENTER_X, MID_Y, BAKED_SHADOW } = shared;

// A canvas that keeps the words painted on it.
const said = [];
function context() {
  const own = {
    font: "10px x",
    measureText(s) { return { width: String(s).length * (parseFloat(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1]) || 10) * 0.45 }; },
    fillText(s, x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y), `"${s}" has a place`); said.push(String(s)); },
    fillRect(...a) { assert.ok(a.every(Number.isFinite), `rect ${a}`); },
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createPattern: () => ({}),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  };
  return new Proxy(own, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => ((t[k] = v), true) });
}
globalThis.document = { createElement() { const g = context(), c = { width: 0, height: 0, style: {}, getContext: () => g }; return c; } };

const themeOf = (team, more = {}) => teams.resolveTheme({ team, opponent: team === "GB" ? "KC" : "GB", kickoff: "day", weather: { kind: "clear" }, ...more });

// One team for every distinct venue, and every variant of it.
const homes = new Map();
for (const key of teams.TEAM_KEYS) {
  const v = venues.venueOf({ homeKey: key }), id = `${v.kind}|${v.variant}`;
  if (!homes.has(id)) homes.set(id, key);
}
const built = [...homes.values()].map((key) => {
  const v = venues.venueOf({ homeKey: key }), { S, ext, dyes } = venues.buildVenue(v);
  return { key, v, S, ext, dyes, G: { shell: S.B.done(), far: S.far.done(), signs: S.signs, live: S.live, glass: S.glass, rails: S.rails } };
});

test("every team has a home, and the homes differ", () => {
  const kinds = new Set();
  for (const key of teams.TEAM_KEYS) {
    const v = venues.venueOf(themeOf(key));
    assert.equal(v.key, key);
    assert.ok(venues.VENUES[v.kind], key);
    assert.ok(v.name);
    kinds.add(v.kind);
  }
  assert.equal(kinds.size, 6);
  assert.ok(venues.venueOf({ home: {} }).kind, "a theme without a team still gets one");
  assert.equal(venues.venueOf(themeOf("KC", { road: true })).key, "GB", "the stadium is the home side's");
  const shapes = new Set(built.map((b) => b.G.shell.count));
  assert.ok(shapes.size >= kinds.size);
});

test("the bowl's outline holds together", () => {
  for (let t = 0.5; t < bowl.PERIMETER; t += 7.3) for (const d of [0, 10, 40]) {
    const p = bowl.at(t, d);
    assert.ok(Math.abs(bowl.outside(p[0], p[1]) - d) < 1e-6);
    assert.ok(Math.abs(bowl.from(bowl.tOf(p[0], p[1]), t)) < 1e-4);
  }
  for (let t = -50; t < bowl.PERIMETER; t += 3.1) {
    const ps = bowl.pieces(t, t + 200);
    assert.ok(ps.every((p) => p.len > 1e-3), `no slivers from ${t}`);
    assert.ok(Math.abs(ps.reduce((s, p) => s + p.len, 0) - 200) < 1e-6);
  }
});

test("geometry is sound and within budget", () => {
  for (const { key, G, S, dyes } of built) {
    for (const C of Object.values(G)) {
      for (let i = 0; i < C.pos.length; i++) if (!Number.isFinite(C.pos[i])) assert.fail(`${key}: a corner is not a number`);
      const n = C.pos.length / 3;
      for (let i = 0; i < C.idx.length; i++) if (C.idx[i] >= n) assert.fail(`${key}: index out of range`);
    }
    assert.ok(G.shell.idx.length / 3 < 170000, `${key}: ${G.shell.idx.length / 3} triangles`);
    assert.ok(G.far.idx.length / 3 < 40000, `${key}: scenery`);
    assert.ok(S.seats.length > 24000 && S.seats.length < 60000, `${key}: ${S.seats.length} seats`);
    assert.ok(dyes.length <= 32);
  }
});

test("every other backdrop stays within budget", () => {
  const seen = new Set(built.map((b) => b.v.shape));
  for (const key of teams.TEAM_KEYS) {
    const v = venues.venueOf({ homeKey: key });
    if (seen.has(v.shape)) continue;
    seen.add(v.shape);
    const far = venues.buildVenue(v).S.far.done();
    assert.ok(far.idx.length / 3 < 40000, `${key}: scenery`);
    assert.ok(far.pos.every(Number.isFinite), `${key}: a corner of the scenery is not a number`);
  }
});

test("cameras keep their room", () => {
  for (const { key, G, S } of built) {
    const P = G.shell.pos;
    let worst = 0, where = "";
    const see = (x, y, z) => {
      const d = bowl.outside(x, y);
      if (d < -1) assert.fail(`${key}: something stands ${(-d).toFixed(1)} yd inside the wall at ${x}, ${y}, ${z}`);
      if (z > 86) assert.fail(`${key}: something reaches z ${z}`);
      if (d > 80) assert.fail(`${key}: something stands ${d} yd out`);
      if (d >= 22 || z > 47) return;
      // Tunnels in the corners may rise to just under the cameras' floor.
      const room = bowl.legOf(bowl.tOf(x, y))[0].c && d < 12 ? 0 : 1;
      const over = z + room - camera.floorAt(x, y);
      if (over > worst) { worst = over; where = `${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}`; }
    };
    for (let i = 0; i < P.length; i += 3) see(P[i], P[i + 1], P[i + 2]);
    for (const s of S.seats) see(s.x, s.y, s.z);
    assert.ok(worst <= 0, `${key}: ${worst.toFixed(2)} yd into the cameras' room at ${where}`);
  }
});

// Triangles of a mesh as flat arrays.
function each(C, fn) {
  const P = C.pos, I = C.idx;
  for (let i = 0; i < I.length; i += 3) fn(I[i] * 3, I[i + 1] * 3, I[i + 2] * 3, P);
}
function hit(P, a, b, c, o, d) {
  const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2], e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
  const hx = d[1] * e2z - d[2] * e2y, hy = d[2] * e2x - d[0] * e2z, hz = d[0] * e2y - d[1] * e2x, det = e1x * hx + e1y * hy + e1z * hz;
  if (Math.abs(det) < 1e-9) return false;
  const sx = o[0] - P[a], sy = o[1] - P[a + 1], sz = o[2] - P[a + 2], u = (sx * hx + sy * hy + sz * hz) / det;
  if (u < 0 || u > 1) return false;
  const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
  if (v < 0 || u + v > 1) return false;
  const t = (e2x * qx + e2y * qy + e2z * qz) / det;
  return t > 0 && t < 0.999;
}

test("both main screens stand in the same place everywhere, in clear view", () => {
  const { d, z, w, h } = parts.SCREEN;
  for (const { key, G, S } of built) {
    assert.equal(S.screens.length, 2);
    S.screens.forEach((sc, i) => {
      const end = i ? -1 : 1;
      assert.deepEqual([sc.w, sc.h], [w, h]);
      assert.ok(Math.abs(sc.at[0] - CENTER_X) < 1e-6 && Math.abs(sc.at[1] - (MID_Y + end * (bowl.BOWL.hl + d))) < 1e-6 && sc.at[2] === z);
      assert.equal(sc.facing[1], -end);
      const near = [];
      for (const C of [G.shell, G.signs, G.glass]) each(C, (a, b, c, P) => {
        const f = [a, b, c].map((k) => (sc.at[1] - P[k + 1]) * end);
        if (Math.max(...f) < 0.01 || Math.min(...f) > 70) return;
        if (Math.max(P[a + 2], P[b + 2], P[c + 2]) < 8) return;
        if (Math.max(P[a], P[b], P[c]) < CENTER_X - 45 || Math.min(P[a], P[b], P[c]) > CENTER_X + 45) return;
        near.push([P, a, b, c]);
      });
      for (const eye of [[CENTER_X, 50, 2], [8, 15, 2], [45, 85, 2], [CENTER_X, end > 0 ? 95 : 5, 2]]) for (const u of [-0.45, 0, 0.45]) for (const v of [-0.45, 0, 0.45]) {
        const dir = [sc.at[0] + u * w - eye[0], sc.at[1] - eye[1], z + v * h - eye[2]];
        const by = near.find(([P, a, b, c]) => hit(P, a, b, c, eye, dir));
        assert.ok(!by, `${key}: screen ${i} hidden from ${eye} by a face at ${by && [by[0][by[1]], by[0][by[1] + 1], by[0][by[1] + 2]]}`);
      }
    });
  }
});

// Finds a face lying within `gap` of a card and facing the same way.
function crowded(G, gap = 0.2) {
  const probes = [], grid = new Map(), S = 8, cell = (x, y, z) => ((Math.floor(x / S) + 100) * 400 + Math.floor(y / S) + 100) * 100 + Math.floor(z / S) + 10;
  for (const name of ["signs", "live", "glass"]) {
    const P = G[name].pos;
    for (let i = 0; i < P.length; i += 12) {
      const ux = P[i + 3] - P[i], uy = P[i + 4] - P[i + 1], uz = P[i + 5] - P[i + 2], vx = P[i + 9] - P[i], vy = P[i + 10] - P[i + 1], vz = P[i + 11] - P[i + 2];
      let n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      const l = Math.hypot(...n);
      if (l < 0.3) continue;
      n = n.map((q) => q / l);
      const p = { name, i, n, at: [0, 1, 2].map((k) => P[i + k] + 0.45 * [ux, uy, uz][k] + 0.55 * [vx, vy, vz][k]) };
      probes.push(p);
      const c = cell(...p.at);
      if (!grid.has(c)) grid.set(c, []);
      grid.get(c).push(p);
    }
  }
  const found = [];
  for (const name of ["shell", "signs", "live", "glass"]) each(G[name], (a, b, c, P) => {
    const lo = [0, 1, 2].map((k) => Math.floor((Math.min(P[a + k], P[b + k], P[c + k]) - gap) / S)), hi = [0, 1, 2].map((k) => Math.floor((Math.max(P[a + k], P[b + k], P[c + k]) + gap) / S));
    let n = null;
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
      const list = grid.get(((x + 100) * 400 + y + 100) * 100 + z + 10);
      if (!list) continue;
      if (!n) {
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
        const l = Math.hypot(...n) || 1;
        n = n.map((q) => q / l);
      }
      for (const p of list) {
        if (p.name === name && Math.floor(a / 12) * 12 === p.i) continue;
        if (n[0] * p.n[0] + n[1] * p.n[1] + n[2] * p.n[2] < 0.99) continue;
        const o = p.at.map((q, k) => q + p.n[k] * gap);
        if (hit(P, a, b, c, o, p.n.map((q) => -q * 2 * gap))) found.push(`${p.name} over ${name} at ${p.at.map((q) => q.toFixed(1))}`);
      }
    }
  });
  return found;
}

test("no sign, screen or pane lies close over another face", () => {
  for (const { key, G } of built) {
    const found = crowded(G);
    assert.equal(found.length, 0, `${key}: ${found.slice(0, 5).join("; ")}`);
  }
});

test("no land lies in the plane of the water", () => {
  let wet = 0;
  for (const { key, G } of built) {
    const C = G.far, water = [], land = [];
    each(C, (a, b, c, P) => {
      if (Math.abs(P[a + 2] - P[b + 2]) > 0.01 || Math.abs(P[a + 2] - P[c + 2]) > 0.01 || P[a + 2] > 2) return;
      (C.mat[(a / 3) * 4] === kit.K.water ? water : land).push([a, b, c]);
    });
    if (water.length) wet++;
    const P = C.pos;
    const over = (from, onto) => {
      for (const t of from) for (let k = 0; k < 3; k++) {
        // Just inside each corner, where a sliver of overlap shows.
        const [x, y, z] = [0, 1, 2].map((q) => P[t[k] + q] * 0.9 + (P[t[(k + 1) % 3] + q] + P[t[(k + 2) % 3] + q]) * 0.05);
        for (const [a, b, c] of onto) if (Math.abs(P[a + 2] - z) < 0.3 && hit(P, a, b, c, [x, y, z + 1], [0, 0, -2])) assert.fail(`${key}: land and water share a plane at ${x.toFixed(0)}, ${y.toFixed(0)}`);
      }
    };
    over(water, land); over(land, water);
  }
  assert.ok(wet > 0, "some venue has water");
});

test("lamps, flags and one floodlight bank over each corner", () => {
  for (const { key, S } of built) {
    assert.equal(S.banks.filter(Boolean).length, 4, key);
    const corners = new Set(S.banks.map((b) => `${b.at[0] > CENTER_X}|${b.at[1] > MID_Y}`));
    assert.equal(corners.size, 4, `${key}: banks share a corner`);
    for (const b of S.banks) assert.ok(b.at[2] > 40 && b.at[2] < 85, `${key}: bank at z ${b.at[2]}`);
    assert.ok(S.lamps.length >= 4, key);
    for (const l of S.lamps) assert.ok([...l.at, ...l.aim, l.w, l.h, l.power].every(Number.isFinite));
    for (const f of S.flags) assert.ok(f.at.every(Number.isFinite) && f.color.length === 3);
  }
});

test("ribbons of any length keep their proportions", () => {
  let i = 0;
  for (let k = 0.02; k < 6; k += 0.013) {
    const run = signs.ribbonRun(k, () => i++);
    assert.ok(Math.abs(run.reduce((s, r) => s + r.share, 0) - 1) < 1e-9);
    for (const { share, uv } of run) {
      const drawn = (uv[2] - uv[0]) * 2.01, stretch = (share * k) / drawn;
      assert.ok(drawn < 0.03 || (stretch > 0.8 && stretch < (drawn < 0.1 ? 1.75 : 1.45)), `a ribbon ${k.toFixed(2)} long stretches ${stretch.toFixed(2)}`);
    }
  }
});

test("short ribbons in a row show different words", () => {
  let i = 0;
  const seen = new Set();
  for (let n = 0; n < 8; n++) seen.add(signs.ribbonRun(1 / 3, () => i++)[0].uv.join());
  assert.equal(seen.size, 8);
});

test("signs keep inside their sheet", () => {
  for (const name of ["ribbon", "pad", "hero", "wing", "banner", "mural", "ad", "sign", "num", "crest"]) for (let i = 0; i < signs.count(name); i++) {
    const [u0, v0, u1, v1] = signs.signUV(name, i);
    assert.ok(u0 >= 0 && v0 >= 0 && u1 <= 1 && v1 <= 1 && u1 > u0 && v1 > v0, name);
  }
  for (const key of teams.TEAM_KEYS) {
    const v = venues.venueOf({ homeKey: key });
    signs.createSigns(themeOf(key), { seed: v.seed, style: v.style, venue: v.name }, 4).dispose();
  }
  assert.ok(said.length > 100);
  assert.ok(!said.some((s) => /undefined|NaN|null/.test(s)), said.find((s) => /undefined|NaN|null/.test(s)));
});

const fakeRenderer = () => ({
  initTexture() {}, setRenderTargetTextures() {}, setRenderTarget() {}, getRenderTarget: () => null, clear() {}, render() {},
  getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
});

test("createStadium keeps its interface and repaints only the board", async () => {
  const theme = themeOf("KC"), snap = { los: 40, togo: 10, down: 1, ballX: 26 };
  await link.prepareStadium(theme, {}, 4);
  const G = build.stadiumGeometry(theme);
  assert.equal(build.stadiumGeometry(themeOf("KC", { kickoff: "night" })).shell, G.shell, "geometry is kept across weather");
  assert.ok(G.seats.every((s) => s.sky > 0 && s.sky <= 1));
  const renderer = fakeRenderer(), scene = new THREE.Scene();
  let look = await looks.resolveLook("midday");
  if (look.setup) look = { ...look, ...(await look.setup({ renderer, scene, settings: {}, theme, options: {} })) };
  const assets = { sky: new THREE.Texture(), noise: new THREE.Texture(), concrete: new THREE.Texture() };
  const light = lighting.createLighting(renderer, scene, assets, look);
  const st = stadium.createStadium({ light, assets, theme, snap });
  for (const k of ["group", "seats", "screens", "material", "setSnap", "dispose", "board", "lamps", "flags", "banks", "bowl"]) assert.ok(st[k], k);
  assert.ok(stadium.BOWL && stadium.PERIMETER && stadium.at && stadium.surfaceMaterial);
  const shell = st.group.getObjectByName("shell"), map = st.group.getObjectByName("signs").material.map;
  assert.ok(shell.layers.isEnabled(BAKED_SHADOW) || st.group.getObjectByName("caster"));
  assert.ok(map.image.width * map.image.height <= 2048 * 2048);
  const tex = st.board.texture, was = [map.version, tex.version];
  st.setSnap({ ...snap });
  assert.equal(tex.version, was[1], "the same snap repaints nothing");
  st.setSnap({ ...snap, los: 55, down: 2, togo: 4 });
  assert.ok(tex.version > was[1]);
  assert.equal(map.version, was[0]);
  const mats = st.group.children.map((o) => [o.material, o.material.version]);
  for (const q of [2, 1, 0]) st.quality(q);
  for (const [m, v] of mats) assert.equal(m.version, v, "quality changes no program");
  const L = link.createLink({ theme, stadium: st, crowd: {}, sideline: {} }, { calm: true });
  const play = { phase: "dead", los: 40, down: 1, togo: 10, qb: { x: 20, y: 40 }, result: { td: true, kind: "complete", yards: 60 } };
  L.frame({ state: play }, null, { now: 1, cheer: 0, height: 720 });
  L.frame({ state: play }, null, { now: 1.05, cheer: 1, height: 720 });
  assert.equal(L.state.won.home, true);
  assert.ok(L.state.since > 0);
  scene.add(st.group);
  st.dispose();
  assert.equal(st.group.parent, null);
});

test("the link tells who came out ahead", () => {
  assert.equal(link.outcomeOf({ result: { kind: "sack" } }).side, "D");
  assert.equal(link.outcomeOf({ result: { kind: "complete", yards: 30 }, togo: 10 }).side, "O");
  assert.equal(link.outcomeOf({}).side, null);
  const L = link.createLink({ theme: { road: true }, stadium: {}, crowd: {}, sideline: {} });
  L.frame({ state: { phase: "dead", result: { kind: "sack" } } }, null, { now: 0, cheer: 0 });
  assert.equal(L.state.won.home, true);
});

test("the stadium's sources stay within the page's rules", () => {
  const dir = path.join(root, "qb/gfx/stadium");
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".js"))) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    assert.ok(!/["'`](blob|data):/.test(src) && !/WebAssembly/.test(src), f);
    assert.ok(!/Math\.random/.test(src), `${f} builds the same stadium every time`);
  }
});
