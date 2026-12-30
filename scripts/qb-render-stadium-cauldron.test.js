// The cauldron venue (qb/gfx/stadium/venue-cauldron.js): its budget, its
// fixed banks and extents, two different ends, and team colors that read.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(root, "qb", file)).href);
const [shared, teams, venues, paint, dye, bowl] = await Promise.all(
  ["gfx/render/shared.js", "js/render/teams.js", "gfx/stadium/venues.js", "gfx/stadium/paint.js", "gfx/stadium/dye.js", "gfx/stadium/bowl.js"].map(load),
);
const { CENTER_X, MID_Y, lin } = shared;
const HOMES = ["KC", "BUF", "NYG", "NYJ", "NO", "OAK", "STL"];
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

const venue = venues.venueOf({ homeKey: "KC" });
let steps = 0;
const it = venues.venueSteps(venue);
let r = it.next();
for (; !r.done; r = it.next()) steps++;
const { S, ext, dyes } = r.value, G = S.B.done();

test("the cauldron keeps within its budget and builds in steps", () => {
  assert.equal(venue.kind, "cauldron");
  assert.ok(G.idx.length / 3 < 125000, `${G.idx.length / 3} triangles`);
  assert.ok(G.count < 170000, `${G.count} vertices`);
  assert.ok(S.seats.length >= 30000 && S.seats.length <= 45000, `${S.seats.length} seats`);
  assert.ok(dyes.length < dye.DYES);
  assert.ok(steps >= 8, `${steps} steps`);
});

test("its extents and floodlight banks stay where the lighting expects them", () => {
  assert.ok(Math.abs(ext.top - 55) <= 3 && Math.abs(ext.depth - 68) <= 3);
  assert.equal(venues.VENUES.cauldron.sceneryKind, "hills");
  for (const b of S.banks) {
    assert.ok(Math.abs(b.at[2] - 70) < 1.5, `bank at z ${b.at[2]}`);
    assert.ok(Math.abs(bowl.outside(b.at[0], b.at[1]) - 36.7) < 1.5, "bank depth");
  }
});

test("the far board wears a crown and the two ends differ", () => {
  // The skyline over each end, in 10 yd columns across the board.
  const sky = [new Array(10).fill(0), new Array(10).fill(0)];
  for (let i = 0; i < G.pos.length; i += 3) {
    const x = G.pos[i] - CENTER_X, y = G.pos[i + 1] - MID_Y, z = G.pos[i + 2];
    if (Math.abs(y) < 100 || Math.abs(x) >= 50) continue;
    const col = sky[y > 0 ? 0 : 1], k = Math.floor((x + 50) / 10);
    col[k] = Math.max(col[k], z);
  }
  assert.ok(Math.max(...sky[0]) > 65, "a crown over the far board");
  assert.ok(sky[0].some((z, k) => Math.abs(z - sky[1][k]) > 3), "the ends have different skylines");
});

test("the same shape is built for every team that plays there", () => {
  const other = venues.buildVenue({ ...venue, key: "NYG", seed: 5, style: 3 }).S.B.done();
  assert.equal(other.count, G.count);
  assert.equal(other.idx.length, G.idx.length);
});

test("dark team colors still read on the building", () => {
  dye.openDyes();
  const P = venues.VENUES.cauldron.palette(venue);
  dye.closeDyes();
  for (const team of HOMES) {
    assert.equal(venues.venueOf({ homeKey: team }).kind, "cauldron");
    const th = teams.resolveTheme({ team, kickoff: "day" });
    const c = [lin(th.home.primary), lin(th.home.secondary), lin(paint.colorsOf(th).hi)];
    const [trim, trim2, accent] = [P.trim, P.trim2, P.accent].map(([d]) => d.fn(...c));
    for (const col of [trim, trim2, accent, P.seat.fn(...c), P.flag.fn(...c)]) assert.ok(col.every((v) => Number.isFinite(v) && v >= 0), team);
    assert.ok(luma(trim) > 0.07, `${team} trim ${luma(trim)}`);
    assert.ok(luma(trim2) > 0.07, `${team} second trim ${luma(trim2)}`);
    assert.ok(luma(accent) > 0.3, `${team} accent ${luma(accent)}`);
  }
});
