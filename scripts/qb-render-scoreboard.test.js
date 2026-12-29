// The stadium scoreboard: what it says and paints (qb/js/gameday/scoreboard.js),
// its own texture and material in the new renderer (qb/gfx/scoreboard/),
// and how a frame's board reaches either renderer.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { downWords, spotWords, boardTeam, liveBoard, boardKey, boardContent, boardColors, paintScreen, paintRibbon } from "../qb/js/gameday/scoreboard.js";
import { BOARD_LAYOUT, DEPTH_PULL, createScoreboard, scoreboardMaterial, splitCards } from "../qb/gfx/scoreboard/board.js";
import { createFollower, boardFrame } from "../qb/gfx/render/follow.js";
import { dress } from "../qb/gfx/weather/surfaces.js";
import { weatherFor, TIMES, KINDS } from "../qb/gfx/weather/looks.js";
import { TEAMS, resolveTheme } from "../qb/js/render/teams.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

// A 2D context that keeps the text drawn on it, in canvas pixels.
function recorder() {
  const said = [];
  let m = [1, 0, 0], depth = 0;
  const stack = [];
  const size = () => parseFloat(/(\d+(?:\.\d+)?)px/.exec(g.font)[1]);
  const own = {
    font: "10px x", textAlign: "left",
    save() { stack.push(m); depth++; },
    restore() { m = stack.pop(); depth--; },
    translate(x, y) { m = [m[0], m[1] + x * m[0], m[2] + y * m[0]]; },
    scale(k) { m = [m[0] * k, m[1], m[2]]; },
    measureText: (s) => ({ width: String(s).length * size() * 0.42 }),
    fillText(s, x, y) {
      for (const v of [x, y, size()]) assert.ok(Number.isFinite(v), `"${s}" has a place`);
      said.push({ s: String(s), x: m[1] + x * m[0], y: m[2] + y * m[0], px: size() * m[0], w: String(s).length * size() * 0.42 * m[0] });
    },
    fillRect(...a) { assert.ok(a.every(Number.isFinite), `rect ${a}`); },
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  };
  const g = new Proxy(own, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => ((t[k] = v), true) });
  return { g, said, text: () => said.map((t) => t.s).join(""), depth: () => depth };
}
const canvases = [];
globalThis.document = {
  createElement() {
    const r = recorder(), c = { width: 0, height: 0, style: {}, r, getContext: () => r.g };
    canvases.push(c);
    return c;
  },
};

const theme = resolveTheme({ team: "TB", opponent: "BAL", road: true, kickoff: "day" });
const live = (more = {}) => liveBoard({
  teams: [boardTeam(TEAMS.TB, { points: 21, timeouts: 3, ball: true }), boardTeam(TEAMS.BAL, { points: 30, timeouts: 2 })],
  quarter: "Q4", clock: "9:55", down: "2ND & 1", spot: "OWN 44", los: 44, togo: 1, ...more,
});
const spot = (board, more = {}) => ({ los: 44, togo: 1, down: 2, ballX: 26, board, ...more });

test("a live board keeps the older lines and changes its key with anything shown", () => {
  const b = live();
  assert.deepEqual([b.top, b.main, b.sub], ["Q4 · 9:55", "21 – 30", "2ND & 1 · OWN 44"]);
  assert.equal(live().key, b.key);
  const teams = (more) => [boardTeam(TEAMS.TB, { points: 21, timeouts: 3, ball: true, ...more }), b.live.teams[1]];
  for (const more of [{ clock: "9:54" }, { quarter: "Q3" }, { down: "3RD & 1" }, { spot: "OWN 45" }, { news: "PUNT" }, { tone: "bad" }, { teams: teams({ timeouts: 2 }) }, { teams: teams({ ball: false }) }, { teams: teams({ points: 24 }) }, { teams: teams({ primary: "#123456" }) }]) {
    assert.notEqual(live(more).key, b.key, JSON.stringify(more));
  }
  assert.equal(live({ news: "TOUCHDOWN" }).sub, "TOUCHDOWN");
  assert.equal(downWords(1, 8, 92), "1ST & GOAL");
  assert.equal(downWords(4, 0.4, 20), "4TH & 1");
  assert.deepEqual([spotWords(20), spotWords(50), spotWords(80)], ["OWN 20", "50", "OPP 20"]);
});

test("any snap gives the board something to show", () => {
  assert.equal(boardContent(spot(live()), theme).kind, "live");
  const msg = boardContent(spot({ top: "Q4 · 1:00", main: "30 – 21", sub: "punt" }), theme);
  assert.deepEqual([msg.kind, msg.main, msg.sub], ["message", "30 – 21", "PUNT"]);
  const plain = boardContent(spot(null), theme);
  assert.deepEqual([plain.kind, plain.down, plain.spot, plain.teams[0].abbr, plain.teams[1].ball], ["plain", "2ND & 1", "OWN 44", "BAL", true]);
  assert.equal(boardContent(null, null).down, "1ST & 10");
  assert.equal(boardKey(spot(live(), { ballX: 24 })), boardKey(spot(live())), "the hash alone repaints nothing");
  assert.equal(boardKey(spot(live(), { los: 50 })), boardKey(spot(live())), "nor does the spot under a live board");
  assert.notEqual(boardKey(spot(null)), boardKey(spot(null, { down: 3 })));
});

test("every team's colors carry white figures", () => {
  const lum = (c) => { const n = parseInt(c.slice(1), 16); const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  for (const t of Object.values(TEAMS)) {
    const p = boardColors(t);
    assert.ok(ratio(p.ground, "#f4f6f8") >= 3.5, `${t.abbr} ground ${p.ground}`);
    assert.ok(ratio(p.trim, p.onTrim) >= 3.5, `${t.abbr} trim ${p.trim}`);
  }
});

test("screens and ribbons of every shape paint inside their box", () => {
  const contents = [live(), live({ clock: "14:59", down: "4TH & GOAL" }), live({ news: "ONSIDE RECOVERED · OWN 45", tone: "good", los: null }), live({ teams: [boardTeam(TEAMS.PIT, { points: 0 }), boardTeam(TEAMS.TEN, { points: 7 })] })]
    .map((b) => boardContent(spot(b), theme))
    .concat([boardContent(spot({ top: "Q4 · 1:00", main: "30 – 21", sub: "PUNT" }), theme), boardContent(spot(null), theme), boardContent(null, null)]);
  const boxes = [[paintScreen, 1024, 512], [paintScreen, 1024, 320], [paintScreen, 800, 600], [paintRibbon, 1024, 64], [paintRibbon, 1024, 128]];
  for (const c of contents) {
    for (const [paint, w, h] of boxes) {
      const r = recorder();
      paint(r.g, c, 10, 20, w, h);
      assert.equal(r.depth(), 0);
      assert.ok(r.said.length >= 3);
      for (const t of r.said) {
        assert.ok(t.x - t.w / 2 >= 9 && t.x + t.w / 2 <= 11 + w, `"${t.s}" fits across ${w}x${h}`);
        assert.ok(t.y - t.px * 0.7 >= 19 && t.y <= 21 + h, `"${t.s}" fits down ${w}x${h}`);
      }
      if (c.kind === "live") {
        const text = r.text();
        assert.ok(text.includes(String(c.teams[0].points)) && text.includes(String(c.teams[1].points)));
        if (paint === paintScreen) for (const s of [c.teams[0].abbr, c.teams[1].abbr, c.quarter, c.clock, c.news || c.down]) assert.ok(text.includes(s), s);
      }
    }
  }
});

test("a screen partly hidden at its foot keeps its words above that", () => {
  const r = recorder();
  paintScreen(r.g, boardContent(spot(live({ news: "FIELD GOAL GOOD", tone: "good" }))), 0, 0, 1024, 320, { foot: 0.17 });
  assert.ok(r.said.some((t) => t.s === "FIELD GOAL GOOD"));
  for (const t of r.said) assert.ok(t.y <= 320 * 0.83, t.s);
});

test("the board's clock holds still as it ticks", () => {
  const at = (clock) => { const r = recorder(); paintScreen(r.g, boardContent(spot(live({ clock }))), 0, 0, 1024, 512); return r.said.find((t) => t.s === ":").x; };
  assert.equal(at("1:11"), at("4:48"));
});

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

test("a frame's board reaches the world in place of the state's", () => {
  const state = { los: 44, togo: 1, down: 2, ballX: 26, offense: [{}], board: { main: "OLD" } };
  assert.equal(boardFrame({ state }), state, "without one the state passes as it is");
  const follow = createFollower(state);
  follow(state);
  const a = live();
  const c = follow(boardFrame({ state, board: a }));
  assert.deepEqual([c.board, c.moved, c.crew, c.fresh], [true, false, false, false]);
  assert.equal(c.spot.board.live, a.live);
  assert.equal(follow(boardFrame({ state, board: live() })), null);
  // Only the timeouts differ: the older lines read the same.
  const fewer = live({ teams: [{ ...a.live.teams[0], timeouts: 1 }, a.live.teams[1]] });
  assert.equal(fewer.main, a.main);
  assert.ok(follow(boardFrame({ state, board: fewer })).board);
  assert.match(read("qb/gfx/render/world.js"), /follow\(boardFrame\(frame\)\)/);
  assert.match(read("qb/js/gameday/world.js"), /board: frame\.board/);
  assert.match(read("qb/js/gameday/scene.js"), /stadium\.setSnap\(frame\.board \?/);
});

test("the standard stadium paints a live board and leaves QB1's as it was", async () => {
  const THREE = await import("../qb/js/gameday/vendor/three.module.min.js");
  const { createStadium } = await import("../qb/js/gameday/stadium.js");
  canvases.length = 0;
  const scene = new THREE.Scene();
  const stadium = createStadium({ scene, renderer: { capabilities: { getMaxAnisotropy: () => 4 }, initTexture() {} }, sidelines: false });
  stadium.setTheme(theme, { key: "" });
  let tex = null;
  scene.traverse((o) => { const u = o.material && o.material.uniforms; if (u && u.u_board) tex = u.u_board.value; });
  assert.ok(tex, "the board's texture");
  const r = tex.image.r;
  const paint = (s) => { r.said.length = 0; stadium.setSnap(s); return r.text(); };
  assert.ok(paint(spot(null)).includes("2ND & 1"));
  assert.equal(tex.anisotropy, 1);
  assert.ok(paint(spot({ top: "Q4", main: "30 – 21", sub: "PUNT" })).includes("30 – 21"));
  assert.equal(tex.anisotropy, 1);
  const shown = paint(spot(live()));
  assert.ok(shown.includes("9:55") && shown.includes("OWN 44"));
  assert.equal(tex.anisotropy, 4);
  assert.equal(paint(spot(live(), { los: 60 })), "", "painted once");
  assert.ok(paint(spot(live({ clock: "9:54" }))).includes("9:54"));
  assert.ok(paint(spot(null)).includes("2ND & 1"));
  assert.equal(tex.anisotropy, 1);
});
