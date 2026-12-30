// The new renderer's board texture and material.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_LAYOUT, DEPTH_PULL, createScoreboard, scoreboardMaterial, splitCards } from "../qb/gfx/scoreboard/board.js";
import { dress } from "../qb/gfx/weather/surfaces.js";
import { weatherFor, TIMES, KINDS } from "../qb/gfx/weather/looks.js";
import { theme, live, spot } from "./qb-scoreboard/canvas.mjs";

test("the new renderer's board is small and repaints only on change", () => {
  const { width, height, regions } = BOARD_LAYOUT;
  assert.ok(width * height * 4 <= 4 * 1024 * 1024, "at most 4 MB an upload");
  const [, , w, h] = regions.screen.box;
  assert.equal(w / h, 2);
  const b = createScoreboard({ theme, snap: spot(null) });
  assert.equal(b.content.kind, "plain");
  for (const [name, [u0, v0, u1, v1]] of Object.entries(b.uv)) {
    assert.ok(u0 >= 0 && v0 >= 0 && u1 <= 1 && v1 <= 1 && u1 > u0 && v1 > v0, name);
  }
  assert.deepEqual(b.uv.screen, [0, 1 - 512 / 768, 1, 1]);
  const v = b.texture.version;
  assert.equal(b.setSnap(spot(null, { ballX: 30 })), false);
  assert.equal(b.texture.version, v);
  assert.equal(b.setSnap(spot(live())), true);
  assert.equal(b.texture.version, v + 1);
  assert.equal(b.setSnap(spot(live())), false);
  assert.ok(b.canvas.r.text().includes("9:55"));
  b.dispose();
  assert.equal(b.setSnap(spot(live({ clock: "9:00" }))), false);
  const own = createScoreboard({ theme, snap: spot(live()), layout: { width: 512, height: 256, regions: { big: { box: [0, 0, 512, 256], kind: "screen" } } } });
  assert.deepEqual(own.uv.big, [0, 0, 1, 1]);
});

test("the board's material has its own program and takes every weather look", () => {
  let o;
  const light = { shade: (m, opts) => ((o = opts), m) };
  const m = scoreboardMaterial(light, null);
  assert.equal(o.tag, "led");
  assert.equal(o.vision, false);
  assert.ok(o.vMain.includes(DEPTH_PULL));
  assert.notEqual(m.customProgramCacheKey(), new m.constructor().customProgramCacheKey());
  assert.notEqual(m.customProgramCacheKey(), scoreboardMaterial(light, null, { pull: false }).customProgramCacheKey());
  assert.equal(o.vMain, "");
  scoreboardMaterial(light, null);
  let lit = 0;
  for (const t of TIMES) for (const k of KINDS) {
    const L = weatherFor(`${t}-${k}`);
    if (!L || !L.relit) continue;
    lit++;
    assert.ok(dress(o, L).surface.includes("gLed"), `${t}-${k}`);
  }
  assert.ok(lit > 0);
});

test("the depth pull covers many depth steps at First Person's near plane", () => {
  const [, base, per, most] = /min\(([\d.]+) \+ ([\d.]+) \* sbFar, ([\d.]+)\)/.exec(DEPTH_PULL).map(Number);
  for (const d of [20, 80, 150, 200]) {
    const step = (d * d) / (0.06 * 2 ** 24), pull = Math.min(base + per * d, most);
    assert.ok(pull > 8 * step, `${d} yd`);
    assert.ok(pull <= 0.5);
  }
});

test("cards move to the board's texture with their shape and facing", () => {
  const C = { pos: [], uv: [], ex: [], idx: [] };
  const quad = (x, [u0, v0, u1, v1]) => {
    const i = C.pos.length / 3;
    C.pos.push(x, 0, 0, x + 1, 0, 0, x + 1, 0, 1, x, 0, 1);
    C.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    for (let k = 0; k < 4; k++) C.ex.push(x, 0, 0, 0);
    C.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  };
  quad(0, [0, 0, 0.1, 0.1]); quad(1, [0.5, 0.5, 0.75, 0.75]); quad(2, [0.2, 0, 0.3, 0.1]);
  const { rest, taken } = splitCards(C, [{ from: [0.5, 0.5, 0.75, 0.75], to: [0, 0.5, 1, 1] }]);
  assert.deepEqual(taken.uv, [0, 0.5, 1, 0.5, 1, 1, 0, 1]);
  assert.deepEqual(taken.pos, C.pos.slice(12, 24));
  assert.deepEqual(taken.idx, [0, 1, 2, 0, 2, 3]);
  assert.deepEqual(rest.idx, [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  assert.deepEqual(rest.uv, [...C.uv.slice(0, 8), ...C.uv.slice(16)]);
  assert.equal(rest.ex[16], 2);
});
