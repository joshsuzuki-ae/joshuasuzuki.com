// The scenery beyond the stadiums (qb/gfx/stadium/backdrop*.js): it
// depends on the venue's shape alone, stays within budget and clear of
// the building, and wears finishes the shell's shader knows.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(root, "qb", file)).href);
const [shared, teams, bowl, venues, parts, kit, back, open, shade, inputs] = await Promise.all(
  ["gfx/render/shared.js", "js/render/teams.js", "gfx/stadium/bowl.js", "gfx/stadium/venues.js", "gfx/stadium/parts.js", "gfx/stadium/kit.js",
    "gfx/stadium/backdrop.js", "gfx/stadium/backdrop-open.js", "gfx/stadium/backdrop-shade.js", "gfx/weather/inputs.js"].map(load),
);
const { CENTER_X, MID_Y } = shared;

function sceneryOf(v, { seed = 1, spent = 0 } = {}) {
  const S = parts.createSite({}, seed);
  for (let i = 0; i < spent; i++) S.rnd();
  if (v.kind === "open") for (const _ of open.vista(S, v));
  else back.backdrop(S, v);
  return { S, C: S.far.done() };
}
const same = (a, b) => a.count === b.count && Buffer.from(a.pos.buffer).equals(Buffer.from(b.pos.buffer)) && Buffer.from(a.col.buffer).equals(Buffer.from(b.col.buffer));

const shapes = new Map();
for (const key of teams.TEAM_KEYS) {
  const v = venues.venueOf({ homeKey: key });
  if (!shapes.has(v.shape)) shapes.set(v.shape, { v, C: sceneryOf(v).C });
}

test("edits to a venue and the team in it leave the scenery where it is", () => {
  const kinds = new Set();
  for (const { v, C } of shapes.values()) {
    if (kinds.has(v.kind)) continue;
    kinds.add(v.kind);
    const other = { ...v, key: "XX", seed: v.seed + 7, style: (v.style + 1) % 4, name: "ELSEWHERE" };
    const { S, C: again } = sceneryOf(other, { seed: 99, spent: 37 });
    assert.ok(same(C, again), `${v.shape}: scenery moved`);
    // And it draws nothing from the venue's own numbers.
    const fresh = parts.createSite({}, 99);
    for (let i = 0; i < 37; i++) fresh.rnd();
    assert.equal(S.rnd(), fresh.rnd(), `${v.shape}: scenery used the venue's numbers`);
  }
  assert.equal(kinds.size, 6);
});

test("another shape gets other scenery", () => {
  const a = open.stream({ kind: "span", scenery: "city", water: true, variant: 0 })();
  assert.equal(a, open.stream({ kind: "span", scenery: "city", water: true, variant: 0, seed: 5 })());
  assert.notEqual(a, open.stream({ kind: "span", scenery: "city", water: false, variant: 0 })());
});

test("scenery is sound, within budget, outside the walls and inside the far plane", () => {
  const known = new Set([...Object.values(kit.K), ...Object.values(shade.F)]);
  for (const [shape, { v, C }] of shapes) {
    const tris = C.idx.length / 3;
    assert.ok(tris > 2000 && tris < (v.kind === "open" ? 40000 : 25000), `${shape}: ${tris} triangles`);
    for (let i = 0; i < C.count; i++) {
      const x = C.pos[i * 3], y = C.pos[i * 3 + 1], z = C.pos[i * 3 + 2];
      if (!Number.isFinite(x + y + z)) assert.fail(`${shape}: a corner is not a number`);
      if (!known.has(C.mat[i * 4])) assert.fail(`${shape}: unknown finish ${C.mat[i * 4]}`);
      if (Math.hypot(x - CENTER_X, y - MID_Y, z) > 1050) assert.fail(`${shape}: scenery near the far plane`);
      if (v.kind !== "open" && z > 10 && bowl.outside(x, y) < 75) assert.fail(`${shape}: scenery inside d = 75`);
    }
  }
});

test("water keeps its finish and no ground lies under the field", () => {
  let wet = 0;
  for (const [shape, { v, C }] of shapes) {
    let water = 0;
    const P = C.pos;
    for (let t = 0; t < C.idx.length; t += 3) {
      const [a, b, c] = [C.idx[t] * 3, C.idx[t + 1] * 3, C.idx[t + 2] * 3];
      if (C.mat[(a / 3) * 4] === kit.K.water) water++;
      const side = (p, q) => (P[q] - P[p]) * (MID_Y - P[p + 1]) - (P[q + 1] - P[p + 1]) * (CENTER_X - P[p]);
      const s = [side(a, b), side(b, c), side(c, a)];
      if (s.every((q) => q > 0) || s.every((q) => q < 0)) assert.fail(`${shape}: scenery under midfield`);
    }
    if (v.water) { wet++; assert.ok(water > 0, `${shape}: no water`); }
  }
  assert.ok(wet > 0);
});

test("every kind of scenery builds behind every venue", () => {
  for (const kind of ["cauldron", "mast", "halo", "heritage", "span"]) for (const scenery of ["city", "peaks", "hills", "palms", "trees"]) {
    const { C } = sceneryOf({ kind, scenery, water: scenery === "peaks" || scenery === "trees", variant: 0 });
    assert.ok(C.idx.length / 3 < 40000 && C.pos.every(Number.isFinite), `${kind} ${scenery}`);
  }
});

test("hills stay low and woods nearly flat, whatever the rim", () => {
  // Yards above the field: the ground, and anything standing on it.
  const caps = { hills: { ground: 110, all: 120 }, trees: { ground: 25, all: 40 } };
  const cases = [...shapes.values()].filter(({ v }) => v.kind !== "open" && caps[v.scenery]);
  assert.ok(cases.length >= 4);
  for (const kind of ["cauldron", "mast", "halo", "heritage", "span"]) for (const scenery of Object.keys(caps)) {
    const v = { kind, scenery, water: scenery === "hills", variant: 1 };
    cases.push({ v, C: sceneryOf(v).C });
  }
  for (const { v, C } of cases) {
    const cap = caps[v.scenery], name = `${v.kind} ${v.scenery}${v.water ? " by water" : ""}`;
    // The span venue alone keeps a modest skyline behind its country.
    const most = v.kind === "span" ? 190 : cap.all;
    let ground = 0, all = 0, rise = 0;
    for (let i = 0; i < C.count; i++) {
      const z = C.pos[i * 3 + 2], k = C.mat[i * 4];
      if (k === shade.F.rock) assert.fail(`${name}: bare rock`);
      all = Math.max(all, z);
      if (k !== kit.K.hill && k !== shade.F.wood) continue;
      ground = Math.max(ground, z);
      rise = Math.max(rise, z / Math.hypot(C.pos[i * 3] - CENTER_X, C.pos[i * 3 + 1] - MID_Y));
    }
    assert.ok(ground <= cap.ground, `${name}: ground ${ground.toFixed(0)} yd high`);
    assert.ok(rise < 0.2, `${name}: ground rises ${rise.toFixed(2)} over its distance`);
    assert.ok(all <= most, `${name}: scenery ${all.toFixed(0)} yd high`);
  }
});

test("the shader answers every finish in every weather", () => {
  const looks = [{}, { time: "dusk" }, { night: 1, time: "night" }, { wet: 1, overcast: 1, kind: "rain" }, { snow: 1, overcast: 1, kind: "snow" }, { snow: 1, overcast: 1, night: 1 }];
  for (const spec of looks) {
    const wx = inputs.createWeatherInputs(spec);
    const color = shade.FAR_COLOR(wx), light = shade.FAR_LIGHT(wx), all = shade.FAR_PARS(wx) + color + light;
    assert.ok(color.trimStart().startsWith("} else if (k =="));
    for (const k of [kit.K.tower, kit.K.leaf, kit.K.hill, kit.K.water, ...Object.values(shade.F)]) assert.match(color, new RegExp(`k == ${k}\\b`));
    assert.doesNotMatch(all, /undefined|NaN|\[object/);
    assert.equal(all.split("{").length, all.split("}").length, "braces balance");
  }
  for (const k of Object.values(shade.F)) assert.ok(k >= 40);
});
