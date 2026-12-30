// The stadium board's content and painting.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { downWords, spotWords, boardTeam, boardKey, boardContent, boardColors, paintScreen, paintRibbon } from "../qb/js/gameday/scoreboard.js";
import { createFollower, boardFrame } from "../qb/gfx/render/follow.js";
import { TEAMS } from "../qb/js/render/teams.js";
import { recorder, canvases, theme, live, spot } from "./qb-scoreboard/canvas.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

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
