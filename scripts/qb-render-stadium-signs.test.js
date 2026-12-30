// The stadium's fixed signs (qb/gfx/stadium/signs.js).
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const signs = await import(pathToFileURL(path.join(root, "qb/gfx/stadium/signs.js")).href);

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
