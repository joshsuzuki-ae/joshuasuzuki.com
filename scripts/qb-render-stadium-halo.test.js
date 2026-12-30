// The halo stadium (qb/gfx/stadium/venue-halo.js).
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(root, "qb", file)).href);
const [venues, parts, shared] = await Promise.all(["gfx/stadium/venues.js", "gfx/stadium/parts.js", "gfx/render/shared.js"].map(load));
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
