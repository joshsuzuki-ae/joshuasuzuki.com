// The halo stadium (qb/gfx/stadium/venue-halo.js).
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(root, "qb", file)).href);
const [venues, parts, shared, kit, looks] = await Promise.all(["gfx/stadium/venues.js", "gfx/stadium/parts.js", "gfx/render/shared.js", "gfx/stadium/kit.js", "gfx/render/looks/index.js"].map(load));
const { S } = venues.buildVenue(venues.venueOf({ homeKey: "LAR" }));

test("ribbons on the halo's decks run level", () => {
  const { pos, ex } = S.signs;
  let n = 0;
  for (let i = 0; i < pos.length / 3; i += 4) {
    if (ex[i * 4] !== parts.M.ribbon) continue;
    const p = pos.slice(i * 3, i * 3 + 6), run = Math.hypot(p[3] - p[0], p[4] - p[1]);
    n++;
    assert.ok(Math.abs(p[5] - p[2]) <= 0.05 * run + 1e-3, `a ribbon tilts at ${p.slice(0, 3).map((v) => v.toFixed(1))}`);
  }
  assert.ok(n > 50);
});

test("the two ends of the halo show different boards round their screens", () => {
  const { pos, uv } = S.signs, seen = [new Set(), new Set()];
  for (let i = 0; i < pos.length / 3; i += 4) {
    const y = pos[i * 3 + 1] - shared.MID_Y;
    if (Math.abs(y) > 95 && Math.abs(pos[i * 3] - shared.CENTER_X) < 50 && pos[i * 3 + 2] > 30) seen[y > 0 ? 0 : 1].add(uv[i * 2 + 1].toFixed(3));
  }
  assert.ok(seen[0].size && seen[1].size);
  assert.notDeepEqual([...seen[0]].sort(), [...seen[1]].sort());
});

const shell = S.B.done();
const corner = (C, t, k = 0) => { const a = C.idx[t + k] * 3; return [C.pos[a], C.pos[a + 1], C.pos[a + 2]]; };

test("the halo's light banks and their hangers show but throw no shadow", () => {
  assert.equal(S.banks.length, 4);
  for (const { at } of S.banks) {
    // The bank and the hangers above it.
    const near = ([x, y, z]) => Math.hypot(x - at[0], y - at[1]) < 7 && z > at[2] - 2.2 && z < at[2] + 3.5;
    let lamps = 0, hangers = 0;
    for (let t = 0; t < shell.idx.length; t += 3) {
      const p = corner(shell, t);
      if (!near(p)) continue;
      const k = shell.mat[shell.idx[t] * 4];
      if (t < shell.cast) assert.fail(`a face at ${p.map((v) => v.toFixed(1))} by a light bank casts a shadow`);
      if (k === kit.K.lamp && Math.abs(p[2] - at[2]) < 2) lamps++;
      if (k === kit.K.steel && p[2] > at[2] + 1.4) hangers++;
    }
    assert.ok(lamps >= 2, "the bank's lamps are drawn");
    assert.ok(hangers >= 10, "the bank's hangers are drawn");
  }
  assert.equal(S.lamps.filter((l) => l.power === 1).length, 4, "the banks still light the field");
});

test("nothing hung under the halo's roof shades the field in daylight", async () => {
  for (const name of ["afternoon", "midday"]) {
    // The lowest the stadium may cast from throws shade farthest.
    const { yaw, elev } = await looks.resolveLook(name, { homeKey: "LAR" });
    const kx = Math.cos(yaw) / Math.tan(elev), ky = Math.sin(yaw) / Math.tan(elev);
    for (let t = 0; t < shell.cast; t += 3) for (let k = 0; k < 3; k++) {
      const [x, y, z] = corner(shell, t, k);
      if (z < 30) continue;
      const X = x - kx * z, Y = y - ky * z;
      if (X > 0 && X < 2 * shared.CENTER_X && Y > -10 && Y < 110) assert.fail(`${name}: a face at ${[x, y, z].map((v) => v.toFixed(1))} shades the field at ${X.toFixed(0)}, ${Y.toFixed(0)}`);
    }
  }
});

test("light banks cast by default and keep their look without it", () => {
  const build = (make, o) => { const site = parts.createSite({}, 1); make(site, o); return { C: site.B.done(), lamps: site.lamps, banks: site.banks }; };
  const makers = [
    (site, o) => site.mainBank(0, [-30, 10, 50], o),
    (site, o) => site.lampBank(site.T.frame([-30, 10, 0], 2), 0, 0, 50, 8, 2, { body: [0.5, 0.4, 0.3], ...o }),
  ];
  for (const make of makers) {
    const plain = build(make, {}), soft = build(make, { cast: false });
    assert.ok(plain.C.idx.length > 0);
    assert.equal(plain.C.cast, plain.C.idx.length);
    assert.equal(soft.C.cast, 0);
    for (const k of ["pos", "nrm", "col", "mat", "uv", "idx"]) assert.deepEqual(soft.C[k], plain.C[k], k);
    assert.deepEqual(soft.lamps, plain.lamps);
    assert.deepEqual(soft.banks, plain.banks);
  }
});
