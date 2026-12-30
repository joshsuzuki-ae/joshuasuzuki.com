// The mast venue (qb/gfx/stadium/venue-mast.js): its budget, the live
// ribbons on its decks, the view out past its south end, and team colors
// that still read on a light building.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(root, "qb", file)).href);
const [shared, teams, bowl, venues, paint, mast] = await Promise.all(
  ["gfx/render/shared.js", "js/render/teams.js", "gfx/stadium/bowl.js", "gfx/stadium/venues.js", "gfx/stadium/paint.js", "gfx/stadium/venue-mast.js"].map(load),
);
const { CENTER_X, MID_Y, lin } = shared;

const homes = teams.TEAM_KEYS.filter((key) => venues.venueOf({ homeKey: key }).kind === "mast");
const shapes = new Map(homes.map((key) => { const v = venues.venueOf({ homeKey: key }); return [v.shape, v]; }));
const built = [...shapes.values()].map((v) => {
  const it = venues.venueSteps(v);
  let r = it.next(), steps = 0;
  while (!r.done) { steps++; r = it.next(); }
  return { v, steps, ...r.value, shell: r.value.S.B.done() };
});
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

test("every backdrop of the mast venue stays within budget", () => {
  assert.ok(built.length > 0);
  assert.equal(mast.sceneryKind, "hills");
  for (const { v, S, ext, dyes, shell, steps } of built) {
    assert.ok(shell.pos.every(Number.isFinite), `${v.key}: a corner is not a number`);
    assert.ok(shell.idx.length / 3 < 120000, `${v.key}: ${shell.idx.length / 3} triangles`);
    assert.ok(shell.count < 170000, `${v.key}: ${shell.count} vertices`);
    assert.ok(S.seats.length >= 30000 && S.seats.length <= 45000, `${v.key}: ${S.seats.length} seats`);
    assert.ok(dyes.length < 32, `${v.key}: room for every dye`);
    assert.ok(steps >= 5, `${v.key}: built in ${steps} steps`);
    assert.deepEqual(ext, { top: 52, depth: 68 });
  }
});

test("each side deck carries a live ribbon about two yards tall", () => {
  const P = built[0].S.live.pos, sides = new Set();
  for (let i = 0; i < P.length; i += 12) {
    const q = [0, 3, 6, 9].map((k) => [P[i + k], P[i + k + 1], P[i + k + 2]]);
    const span = (k) => Math.max(...q.map((p) => p[k])) - Math.min(...q.map((p) => p[k]));
    if (Math.abs(q[0][1] - MID_Y) > bowl.SY / 2) continue;
    assert.ok(span(0) < 0.01, "the ribbon lies flat on a straight run");
    assert.ok(span(2) > 1.9, `a live ribbon ${span(2).toFixed(2)} yd tall`);
    assert.ok(bowl.SY >= 1.5 * span(1), "the straight run is half again as long as the ribbon");
    sides.add(q[0][0] > CENTER_X);
  }
  assert.equal(sides.size, 2);
});

// Whether the segment from o along d crosses triangle a, b, c.
function hit(P, a, b, c, o, d) {
  const e1 = [0, 1, 2].map((k) => P[b + k] - P[a + k]), e2 = [0, 1, 2].map((k) => P[c + k] - P[a + k]);
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const h = cross(d, e2), det = dot(e1, h);
  if (Math.abs(det) < 1e-9) return false;
  const s = [0, 1, 2].map((k) => o[k] - P[a + k]), u = dot(s, h) / det;
  if (u < 0 || u > 1) return false;
  const q = cross(s, e1), v = dot(d, q) / det;
  if (v < 0 || u + v > 1) return false;
  const t = dot(e2, q) / det;
  return t > 0 && t < 1;
}

// The share of sight lines from midfield past one end that reach the sky.
function open(shell, end) {
  const P = shell.pos, I = shell.idx, near = [], eye = [CENTER_X, MID_Y, 2];
  for (let i = 0; i < I.length; i += 3) {
    const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3;
    if ((P[a + 1] - MID_Y) * end > 60 && Math.max(P[a + 2], P[b + 2], P[c + 2]) > 12) near.push([a, b, c]);
  }
  let seen = 0, all = 0;
  for (let x = 30; x <= 70; x += 5) for (const side of [-1, 1]) for (let z = 26; z <= 46; z += 5) {
    const d = [side * x * 2, end * 260, (z - 2) * 2];
    all++;
    if (!near.some(([a, b, c]) => hit(P, a, b, c, eye, d))) seen++;
  }
  return seen / all;
}

test("the south end leaves more of a view out than the north", () => {
  const north = open(built[0].shell, 1), south = open(built[0].shell, -1);
  assert.ok(south > north && south > 0.15, `${(south * 100).toFixed(0)}% open to the south, ${(north * 100).toFixed(0)}% to the north`);
});

test("team colors read on the masts and sails", () => {
  const P = built[0].S.P;
  for (const key of homes) {
    const theme = teams.resolveTheme({ team: key, opponent: "GB", kickoff: "day", weather: { kind: "clear" } });
    const team = [lin(theme.home.primary), lin(theme.home.secondary), lin(paint.colorsOf(theme).hi)];
    for (const fn of built[0].dyes.slice(1)) assert.ok(fn(...team).slice(0, 3).every((c) => Number.isFinite(c) && c >= 0), `${key}: a dye is not a color`);
    const lead = luma(P.trim[0].fn(...team)), second = luma(P.trim2[0].fn(...team));
    assert.ok(lead > 0.02 && lead < 0.31, `${key}: trim at ${lead.toFixed(3)}`);
    assert.ok(second > 0.05, `${key}: second trim at ${second.toFixed(3)}`);
  }
});
