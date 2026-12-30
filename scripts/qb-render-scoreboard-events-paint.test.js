// How scores, kicks, turnovers and the end of a half are painted.
import test from "node:test";
import assert from "node:assert/strict";
import { boardTeam, liveBoard, boardContent, boardColors, paintScreen, paintRibbon } from "../qb/js/gameday/scoreboard.js";
import { paintEventScreen, paintEventRibbon } from "../qb/js/gameday/scoreboard-event.js";
import { pen, TONES } from "../qb/js/gameday/scoreboard-pen.js";
import { EVENT_KINDS, RECAP_KINDS, eventFor, theirEvent } from "../qb/fp/js/scoreboard/events-model.js";
import { SITUATIONS } from "../qb/js/sim/situations.js";
import { teamByCode } from "../qb/js/render/teams.js";
import { recorder, live, spot } from "./qb-scoreboard/canvas.mjs";

const SCREENS = [[paintScreen, 1024, 512, {}], [paintScreen, 1024, 320, { foot: 0.17 }], [paintScreen, 1024, 320, {}], [paintScreen, 832, 320, {}]];
const RIBBONS = [[paintRibbon, 1024, 64, {}], [paintRibbon, 1024, 128, {}]];
const PAIRS = [...new Set(SITUATIONS.map((s) => `${s.offense} ${s.defense}`))].map((p) => p.split(" "));

const teamsOf = (a = "TB", b = "BAL", pa = 27, pb = 34) => [boardTeam(teamByCode(a), { abbr: a, points: pa }), boardTeam(teamByCode(b), { abbr: b, points: pb })];
const content = (kind, teams = teamsOf(), more = {}) => boardContent(spot(liveBoard({ teams, quarter: "Q4", clock: "12:48", news: "NEWS", event: { ...eventFor(kind, teams, 64), ...more } })));

// The recorder, keeping every color used and every shape's first point.
function paint([fn, w, h, opts], c) {
  const r = recorder(), colors = [], shapes = [];
  const g = new Proxy(r.g, {
    set(t, k, v) { if ((k === "fillStyle" || k === "strokeStyle") && typeof v === "string") colors.push(v); t[k] = v; return true; },
    get(t, k) {
      if (k === "moveTo" || k === "lineTo") return (x, y) => { assert.ok(Number.isFinite(x) && Number.isFinite(y)); shapes.push(`${Math.round(x)},${Math.round(y)}`); };
      if (k === "fillRect") return (...a) => { shapes.push(a.map(Math.round).join(",")); t.fillRect(...a); };
      return t[k];
    },
  });
  fn(g, c, 10, 20, w, h, opts);
  assert.equal(r.depth(), 0);
  return { ...r, colors, shapes, words: r.said.map((t) => t.s).join(" ") };
}

function inside(r, [, w, h, opts], who) {
  for (const t of r.said) {
    assert.ok(t.x - t.w / 2 >= 9 && t.x + t.w / 2 <= 11 + w, `${who}: "${t.s}" fits across ${w}x${h}`);
    assert.ok(t.y - t.px * 0.7 >= 19 && t.y <= 21 + h * (1 - (opts.foot || 0)), `${who}: "${t.s}" fits down ${w}x${h}`);
  }
}

test("every event fits its box for every pair in the catalog, with both teams and the score", () => {
  for (const [a, b] of PAIRS) {
    const teams = teamsOf(a, b, 48, 38);
    for (const kind of EVENT_KINDS) {
      const c = content(kind, teams);
      for (const box of [...SCREENS, ...RIBBONS]) {
        const r = paint(box, c), text = r.text();
        inside(r, box, `${a}-${b} ${kind}`);
        assert.ok(text.includes("48") && text.includes("38"), `${kind} shows the score`);
        if (box[0] === paintScreen) {
          assert.ok(text.includes(a) && text.includes(b), `${kind} shows both teams`);
          assert.ok(!text.includes("NEWS"));
          for (const word of c.event.title.split(" ")) assert.ok(text.includes(word), `${kind}: ${word}`);
        }
      }
    }
  }
});

test("a touchdown takes over in the scoring team's colors", () => {
  const teams = teamsOf(), [us, them] = teams.map(boardColors);
  const r = recorder(), stops = [];
  r.g.createLinearGradient = () => ({ addColorStop: (k, c) => stops.push(c) });
  paintScreen(r.g, content("td", teams), 0, 0, 1024, 512);
  assert.equal(stops[0], us.ground);
  stops.length = 0;
  paintScreen(r.g, content("pick6", teams), 0, 0, 1024, 512);
  assert.equal(stops[0], them.ground);
});

test("a failed two-point try never reads as a touchdown or in the success color", () => {
  for (const [a, b] of PAIRS) {
    const teams = teamsOf(a, b);
    const own = new Set(teams.flatMap((t) => Object.values(boardColors(t))));
    for (const box of [...SCREENS, ...RIBBONS]) {
      for (const t of [0.1, 0.5, 1]) {
        const r = paint(box, content("twoFailed", teams, { t }));
        assert.doesNotMatch(r.text(), /TOUCHDOWN|GOOD/);
        for (const c of [TONES.good[0], "#3ddc84"]) if (!own.has(c)) assert.ok(!r.colors.includes(c), `${a}-${b}`);
        assert.ok(r.colors.includes(TONES.bad[0]));
        if (t === 1) assert.match(r.text(), /FAILED/);
      }
    }
  }
  assert.ok(paint(SCREENS[0], content("fg")).colors.includes(TONES.good[0]));
});

test("the families look different from one another", () => {
  for (const box of SCREENS.slice(0, 2)) {
    const looks = ["td", "fg", "twoFailed", "int", "downs", "halftime", "final"].map((k) => paint(box, content(k)));
    assert.equal(new Set(looks.map((r) => r.text())).size, looks.length);
    const shapes = ["td", "fg", "twoFailed", "int", "halftime", "final"].map((k) => { const r = paint(box, content(k)); return r.shapes.join(";") + r.colors.join(";"); });
    assert.equal(new Set(shapes).size, shapes.length);
  }
});

test("intro frames paint cleanly and differ from the settled one", () => {
  for (const kind of ["td", "fg", "fgMiss", "twoGood", "int", "downs", "halftime", "final"]) {
    for (const box of SCREENS.slice(0, 2)) {
      const end = paint(box, content(kind)).shapes.join(";");
      for (let i = 0; i < 10; i++) {
        const r = paint(box, content(kind, teamsOf(), { t: (i + 1) / 11 }));
        assert.ok(r.text().includes("27") && r.text().includes("34"));
        if (i === 0) assert.notEqual(r.shapes.join(";"), end, kind);
      }
      assert.equal(paint(box, content(kind, teamsOf(), { t: undefined })).shapes.join(";"), end, "no t is settled");
    }
  }
});

test("ribbons give long names and headlines room to be read", () => {
  for (const [a, b] of PAIRS) {
    for (const kind of EVENT_KINDS) {
      const r = paint(RIBBONS[0], content(kind, teamsOf(a, b)));
      for (const t of r.said) assert.ok(t.px / 0.64 >= 55, `${a}-${b} ${kind}: "${t.s}" at ${t.px / 0.64}`);
    }
  }
});

test("an event it doesn't know leaves the usual layout", () => {
  const c = boardContent(spot(live({ news: "PUNT", event: { key: "x" } })));
  const r = recorder(), P = pen(r.g, "x"), pal = c.teams.map(boardColors);
  assert.equal(paintEventScreen(r.g, P, c, pal, 1024, 512, false), false);
  assert.equal(paintEventRibbon(r.g, P, c, pal, 1600, 100), false);
  assert.equal(r.said.length, 0);
  assert.ok(paint(SCREENS[0], c).text().includes("PUNT"));
});

test("the opponent's drive fits every pair in the catalog, a stop in green", () => {
  for (const [a, b] of PAIRS) {
    const teams = teamsOf(a, b, 48, 38);
    for (const outcome of RECAP_KINDS) {
      for (const plays of outcome === "punt" ? [3, 6] : [6]) {
        const event = theirEvent({ outcome, points: 8, plays }, teams);
        const c = boardContent(spot(liveBoard({ teams, quarter: "Q4", clock: "12:48", down: "1ST & 10", event })));
        for (const box of [...SCREENS, ...RIBBONS]) {
          const r = paint(box, c), text = r.text();
          inside(r, box, `${a}-${b} ${outcome}`);
          assert.ok(text.includes("48") && text.includes("38") && !text.includes("1ST"));
          if (event.good) assert.ok(r.colors.includes(TONES.good[0]));
          else if (RIBBONS.includes(box)) assert.ok(r.words.includes(`${teams[1].abbr} ${event.title}`), `${a}-${b} ${outcome}: the ribbon names the scorer`);
        }
        for (const box of SCREENS.slice(0, 2)) inside(paint(box, { ...c, event: { ...event, t: 0.1 } }), box, `${a}-${b} ${outcome} opening`);
      }
    }
  }
});
