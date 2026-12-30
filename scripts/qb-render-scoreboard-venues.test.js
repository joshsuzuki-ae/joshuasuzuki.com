// The new renderer's board texture and material.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_LAYOUT, DEPTH_PULL, createScoreboard, scoreboardMaterial, splitCards } from "../qb/gfx/scoreboard/board.js";
import { dress } from "../qb/gfx/weather/surfaces.js";
import { weatherFor, TIMES, KINDS } from "../qb/gfx/weather/looks.js";
import { boardTeam, boardContent, paintRibbon } from "../qb/js/gameday/scoreboard.js";
import { TEAMS } from "../qb/js/render/teams.js";
import { recorder, theme, live, spot } from "./qb-scoreboard/canvas.mjs";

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

// Words on a ribbon or strip, in hundredths of its height.
function ribbon(board, region = "ribbon") {
  const [, , w, h] = BOARD_LAYOUT.regions[region].box, r = recorder();
  paintRibbon(r.g, boardContent(spot(board), theme), 0, 0, w, h);
  return { text: r.text(), said: r.said.map((t) => ({ ...t, size: (t.px / h) * 100 })) };
}
const apart = (said) => {
  const row = [...said].sort((a, b) => a.x - b.x);
  for (let i = 1; i < row.length; i++) {
    const a = row[i - 1], b = row[i];
    assert.ok(a.x + a.w / 2 <= b.x - b.w / 2 + 0.5, `"${a.s}" clear of "${b.s}"`);
  }
};

test("every team's name stays legible on ribbons and strips", () => {
  for (const team of Object.values(TEAMS)) {
    const teams = [boardTeam(team, { points: 28 }), boardTeam(TEAMS.GB, { points: 31 })];
    for (const region of ["ribbon", "strip"]) {
      const { said } = ribbon(live({ teams, clock: "14:59", down: "4TH & GOAL" }), region);
      apart(said);
      for (const t of said) assert.ok(t.size >= 56, `${team.abbr} ${region}: "${t.s}" at ${Math.round(t.size)}`);
    }
    for (const t of ribbon(live({ teams: teams.map((x) => ({ ...x, points: null })) })).said) assert.ok(t.size >= 56, `unscored "${t.s}"`);
  }
  const pair = (a, b) => ribbon(live({ teams: [boardTeam(TEAMS[a], { points: 7 }), boardTeam(TEAMS[b], { points: 3 })] })).text;
  assert.ok(pair("DAL", "MIA").includes("DALLAS"), "short names in full");
  const both = pair("DAL", "LAC");
  assert.ok(both.includes("DAL") && !both.includes("DALLAS"), "both teams in one form");
});

test("a ribbon's clock and layout hold still through a quarter", () => {
  for (const region of ["ribbon", "strip"]) {
    const at = (clock, down = "2ND & 1") => ribbon(live({ clock, down }), region).said;
    const find = (said, s) => said.find((t) => t.s === s);
    const a = at("14:59"), b = at("9:59"), c = at("9:59", "4TH & GOAL");
    assert.equal(find(a, ":").size, find(b, ":").size, region);
    assert.equal(find(a, "Q4").x, find(b, "Q4").x, region);
    assert.equal(find(b, ":").x, find(c, ":").x, region);
    assert.equal(find(at("1:11"), ":").x, find(at("4:48"), ":").x, region);
  }
});

test("long headlines take the room they need", () => {
  for (const news of ["TOUCHDOWN", "TURNOVER ON DOWNS", "EXTRA POINT MISSED", "ONSIDE RECOVERED · OWN 45"]) {
    for (const [region, least] of [["ribbon", 56], ["strip", 36]]) {
      const { said, text } = ribbon(live({ news, tone: "bad" }), region);
      apart(said);
      assert.ok(text.includes("21") && text.includes("30"));
      const t = said.find((x) => x.s === news);
      assert.ok(t.size >= least, `${region}: "${news}" at ${Math.round(t.size)}`);
    }
  }
  assert.ok(ribbon(live({ news: "TOUCHDOWN" })).text.includes("9:55"), "a short headline keeps the clock");
  for (const region of ["ribbon", "strip"]) {
    assert.ok(ribbon(live({ down: "" }), region).text.includes("9:55"));
    assert.ok(ribbon(live({ quarter: "", clock: "" }), region).text.includes("21"));
  }
});
