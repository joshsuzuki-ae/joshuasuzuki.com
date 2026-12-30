"use strict";

// The end of a situation in First Person's menus (qb/fp/js/menus/situation-final.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);

const store = (init = {}) => {
  const kept = { ...init };
  return { kept, getItem: (k) => (k in kept ? kept[k] : null), setItem: (k, v) => (kept[k] = String(v)) };
};
const snap = (play, kind = "complete", yards = 8) => ({ concept: "Drive", coverage: "Cover 3", scenario: { down: 1, togo: 10, los: 25, clock: "1:30" }, result: { kind, yards, td: false }, grade: { play, ceiling: 1.5, label: "", why: "On time." } });

// Plays a situation out: every drive either scores at once or gives the ball up.
async function playOut(id, score) {
  const S = await load("js/sim/situations.js");
  const R = await load("js/sim/series.js");
  const { createRng } = await load("js/sim/rng.js");
  const dice = createRng(`test:${id}:${score}`);
  const sit = S.getSituation(id);
  const sg = S.startSituation(sit);
  for (let i = 0; i < 40 && !sg.over; i++) {
    const s = sg.series;
    R.applyPlay(s, { kind: "complete", yards: 4 }, { playTime: 6 });
    if (!s.over) R.applyPlay(s, score ? { kind: "complete", yards: 100 - s.los } : { kind: "int", yards: 0 }, { playTime: 6 });
    if (s.pendingTry) R.applyTry(s, "pat", dice);
    S.advancePossession(sg, dice, {});
  }
  assert.ok(sg.over, `${id} ends`);
  return { mode: "situation", over: true, situation: sit, sitGame: sg, snaps: [snap(1), snap(-1, "int", 0)], stats: { att: 2, comp: 1, yds: 8, td: 0, ints: 1, sacks: 0 } };
}

test("the shared record counts tries and clears and keeps the best grade", async () => {
  const M = await load("fp/js/menus/situation-final.js");
  const st = store();
  M.writeRecord(st, "a", { cleared: false, grade: "61.5", day: "2026-12-28" });
  M.writeRecord(st, "a", { cleared: true, grade: "80.0", day: "2026-12-29" });
  const rec = M.writeRecord(st, "a", { cleared: false, grade: null, day: "2026-12-30" });
  assert.deepEqual(JSON.parse(st.kept["qb-fp:menus-cleared:v1"]), { a: { tries: 3, cleared: 1, best: 80, last: "2026-12-30" } });
  assert.equal(M.recordWords(rec, false, null).best, "Best 80.0");
  M.writeRecord(st, "b", { cleared: true, grade: null, day: "2026-12-30" });
  assert.deepEqual(M.readRecord(st).b, { tries: 1, cleared: 1, best: null, last: "2026-12-30" });
});

test("a broken or missing record never gets in the way", async () => {
  const M = await load("fp/js/menus/situation-final.js");
  for (const junk of ["{", "[1]", "null", "7", '{"a":"x"}', '{"a":{"tries":-2,"best":"?"}}']) {
    const rec = M.writeRecord(store({ [M.RECORD_KEY]: junk }), "a", { cleared: true, grade: "70.0", day: "2026-12-29" });
    assert.deepEqual(rec.after, { tries: 1, cleared: 1, best: 70, last: "2026-12-29" }, junk);
  }
  const full = { getItem: () => null, setItem: () => { throw new Error("full"); } };
  assert.equal(M.writeRecord(full, "a", { cleared: true }), null);
  assert.equal(M.writeRecord(null, "a", { cleared: true }), null);
  assert.deepEqual(M.recordWords(null, true, "70.0"), { tries: "", best: "", fresh: false });
});

test("the next situation is the following one not yet cleared", async () => {
  const M = await load("fp/js/menus/situation-final.js");
  const { situationCards } = await load("fp/js/menus/model.js");
  const cards = situationCards();
  const [a, b, c] = cards;
  assert.equal(M.nextSituation(cards, a.id, {}).id, b.id);
  assert.equal(M.nextSituation(cards, a.id, { [b.id]: { tries: 1, cleared: 1 } }).id, c.id);
  const all = Object.fromEntries(cards.map((x) => [x.id, { tries: 1, cleared: 1 }]));
  assert.equal(M.nextSituation(cards, cards[cards.length - 1].id, all).id, a.id);
  assert.equal(M.nextSituation([a], a.id, {}), null);
});

test("every situation reads cleanly, won or lost", async () => {
  const M = await load("fp/js/menus/situation-final.js");
  const { situationFinal } = await load("fp/js/menus/model.js");
  const { SITUATIONS } = await load("js/sim/situations.js");
  for (const sit of SITUATIONS) {
    for (const score of [true, false]) {
      const g = await playOut(sit.id, score);
      const f = situationFinal(g);
      const frozen = JSON.stringify(g.sitGame);
      assert.equal(M.gameBehind(f, { game: g }), g);
      const ctx = M.contextOf(g);
      const rows = M.driveRows(f, ctx);
      assert.equal(rows.length, f.drives.length);
      assert.equal(rows[rows.length - 1].after, `${f.us.points}–${f.them.points}`, `${sit.id}: the running score reaches the final`);
      for (const r of rows) {
        assert.ok(r.lane && r.lane.lo >= 0 && r.lane.lo + r.lane.len <= 100, sit.id);
        assert.ok(r.name && r.meta && r.clock);
      }
      const v = M.verdictWords(f, ctx);
      const mine = M.yourSide(f, ctx, rows);
      assert.doesNotMatch(mine.text, / at (Opp|Own) /, sit.id);
      assert.equal(v.say, f.reason);
      for (const t of [v.head, v.more, mine.text, ...rows.map((r) => r.name + r.meta)]) assert.ok(t && !/undefined|NaN|null/.test(t), `${sit.id}: ${t}`);
      assert.equal(JSON.stringify(g.sitGame), frozen, "the game is only read");
    }
  }
});

test("without the live game the screen falls back on the summary", async () => {
  const M = await load("fp/js/menus/situation-final.js");
  const { situationFinal } = await load("fp/js/menus/model.js");
  const g = await playOut("sb34-titans-one-yard-short", false);
  const other = await playOut("sb36-patriots-no-timeouts-fg", true);
  const f = situationFinal(g);
  assert.equal(M.gameBehind(f, null), null);
  assert.equal(M.gameBehind(f, { game: other }), null);
  assert.equal(M.gameBehind(f, { game: { mode: "daily", snaps: [] } }), null);
  assert.equal(M.contextOf(null), null);
  assert.deepEqual(M.verdictWords(f, null), { head: f.text, say: f.reason, more: "" });
  assert.equal(M.driveRows(f, null)[0].name, f.drives[0].text);
  assert.ok(M.yourSide(f, null, []).text.startsWith(f.reason));
});

test("team codes are the ones the situation uses", async () => {
  const M = await load("fp/js/menus/situation-final.js");
  const { situationFinal } = await load("fp/js/menus/model.js");
  const g = await playOut("2022-wk2-jets-down-13-browns", false);
  const f = situationFinal(g);
  const was = f.us.code;
  const own = M.ownCodes(f, g.situation);
  assert.equal(own.us.code, g.situation.offense);
  assert.equal(own.drives[0].team.code, g.situation.offense);
  assert.equal(f.us.code, was);
});

test("the screen keeps what others look for, and its styles stay inside it", () => {
  const src = fs.readFileSync(path.join(ROOT, "qb/fp/js/menus/situation-final.js"), "utf8");
  assert.match(src, /class: "sit-summary", hidden: true/);
  assert.match(src, /guard: 450/);
  for (const nav of ["again", "situations", "daily", "menu"]) assert.ok(src.includes(`nav: "${nav}"`), nav);
  const css = fs.readFileSync(path.join(ROOT, "qb/fp/menus-situation-summary.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes [\w-]+ \{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "");
  for (const [, sel] of css.matchAll(/([^{}]+)\{[^{}]*\}/g)) assert.match(sel, /\.qm-final-situation/, sel.trim());
});

test("a short drive chart picks out the best and the worst snap", async () => {
  const M = await load("fp/js/menus/situation-final.js");
  const { snapRow } = await load("fp/js/menus/model.js");
  const raw = [snap(0), snap(-1.5), snap(0.5), snap(1.5), snap(null)];
  const rows = raw.map(snapRow);
  assert.deepEqual(M.keySnaps(rows, raw, 2), { title: "Key snaps", at: [1, 3] });
  assert.deepEqual(M.keySnaps(rows.slice(0, 2), raw, 2), { title: "Your snaps", at: [0, 1] });
  const plain = [snap(null), snap(null), snap(null)];
  assert.deepEqual(M.keySnaps(plain.map(snapRow), plain, 2), { title: "Last snaps", at: [1, 2] });
  assert.deepEqual(M.keySnaps([], [], 2).at, []);
});
