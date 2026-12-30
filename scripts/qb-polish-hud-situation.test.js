// The Situation card of First Person's HUD, over every shipped Situation.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { BROKEN } from "./qb-sim/hud-snaps.mjs";
import { SITUATIONS, getSituation, startSituation, advancePossession } from "../qb/js/sim/situations.js";
import { applyPlay, applyTry, fieldGoal, canFieldGoal, kickFieldGoal, punt } from "../qb/js/sim/series.js";
import { createRng } from "../qb/js/sim/rng.js";
import { needNow } from "../qb/js/ui/situations-ui.js";
import { byId } from "../qb/fp/js/situation-words.js";
import { situationOf, needOf } from "../qb/fp/js/hud/result-situation.js";

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

function clean(text, what, most = 40) {
  assert.equal(typeof text, "string", `${what} is text`);
  assert.ok(text.trim().length > 0 && text === text.trim(), `${what} is filled in: "${text}"`);
  assert.doesNotMatch(text, BROKEN, `${what}: "${text}"`);
  assert.ok(text.length <= most, `${what} fits (${text.length} > ${most}): "${text}"`);
}

function begin(sit, start) {
  const sitGame = startSituation(sit, start ? { start } : {});
  return { situation: sitGame.situation, sitGame, snaps: [], stats: { att: 0, comp: 0, yds: 0, td: 0, ints: 0, sacks: 0 }, tempo: false, snapSeq: 1, recap: null, specialResult: null, pendingTwoPt: false };
}

function play(game, result, grade = 0.5) {
  const e = applyPlay(game.sitGame.series, result, { playTime: 5 });
  if (!e) return null;
  game.snaps.push({ grade: { play: grade } });
  const st = game.stats;
  if (result.kind === "complete" || result.kind === "incomplete" || result.kind === "int") st.att++;
  if (result.kind === "complete") {
    st.comp++;
    st.yds += e.gained;
    if (e.td) st.td++;
  }
  if (result.kind === "int") st.ints++;
  return e;
}

const seen = { needs: new Set(), news: new Set(), tiers: new Set(), tries: 0 };

function check(game, where) {
  const s = game.sitGame.series;
  const full = situationOf(game);
  const strip = situationOf(game, { compact: true });
  for (const m of [full, strip]) {
    clean(m.name, `${where} name`, 40);
    clean(m.event, `${where} event`, 40);
    clean(m.need.text, `${where} need`, 20);
    assert.ok(["", "good", "warn", "info"].includes(m.need.tone), where);
    assert.equal(m.name, byId(game.situation.id).name);
    if (s) {
      assert.deepEqual([m.timeouts.us, m.timeouts.them, m.timeouts.mine, m.timeouts.theirs], [game.situation.offense, game.situation.defense, s.timeouts, s.oppTimeouts], where);
      assert.equal(m.tempo, game.tempo ? "Hurry-up" : "Huddle");
    } else assert.equal(m.timeouts, null);
    for (const n of m.news) {
      clean(n.title, `${where} news`, 30);
      for (const l of n.lines) clean(l, `${where} news line`, 240);
      seen.news.add(n.title.replace(/^\d+-yd /, ""));
    }
    if (m.intro) clean(m.intro, `${where} intro`, 400);
    if (m.grade) {
      assert.match(m.grade.text, /^\d{1,3}\.\d$/);
      clean(m.grade.band, `${where} band`, 14);
      seen.tiers.add(m.grade.tier);
    }
    for (const x of m.stats) {
      clean(x.label, `${where} stat`, 8);
      clean(x.value, `${where} ${x.label}`, 7);
    }
  }
  seen.needs.add(full.need.text);
  assert.equal(full.compact, false);
  assert.equal(strip.compact, !full.news.length, where);
  if (strip.compact) assert.deepEqual([strip.intro, strip.grade, strip.stats], ["", null, []]);
  assert.equal(full.stats.length, game.snaps.length ? 5 : 0);
  return full;
}

const WAYS = [
  (s) => ({ kind: "complete", yards: 100 - s.los, td: true }),
  (s, i) => (i % 3 === 2 ? { kind: "complete", yards: 100 - s.los, td: true } : { kind: "complete", yards: 7 }),
  (s, i) => (i % 2 ? { kind: "int", yards: 0 } : { kind: "incomplete", yards: 0 }),
  () => ({ kind: "sack", yards: -8 }),
  (s, i) => (i % 2 ? { kind: "run", yards: 4 } : { kind: "incomplete", yards: 0 }),
];

test("every Situation's card reads cleanly from the first snap to the last", () => {
  for (const sit of SITUATIONS) {
    WAYS.forEach((way, w) => {
      const dice = createRng(`${sit.id}:${w}`);
      const game = begin(sit, w === 3 ? { los: 6 } : w === 4 ? { los: 70, clock: 200 } : null);
      const where = `${sit.id} #${w}`;
      const first = check(game, where);
      assert.equal(first.intro, sit.brief.trim());
      for (let i = 0; i < 24 && game.sitGame.series; i++) {
        const s = game.sitGame.series;
        game.recap = game.specialResult = null;
        game.tempo = i % 2 === 0;
        if (w === 4 && i % 4 === 1 && canFieldGoal(s)) {
          const { dist } = fieldGoal(s);
          game.specialResult = { kind: "fg", good: kickFieldGoal(s, dice), dist, note: s.over.note };
        } else if (w === 2 && i % 4 === 0 && s.clock > 0) {
          punt(s, dice);
          game.specialResult = { kind: "punt", note: s.over.note };
        } else play(game, way(s, i), dice.pick([-2, -1, -0.5, 0, 0.5, 1, 1.5]));
        const m = check(game, where);
        if (game.snaps.length) assert.equal(m.intro, "");
        if (s.pendingTry) {
          seen.tries++;
          assert.match(m.need.text, /^(Up \d+|Need [12] (to (tie|lead)|more)|Then |Target met)/, where);
          game.pendingTwoPt = true;
          assert.match(check(game, where).need.text, /^(Up \d+|Convert |Then |Target met)/, where);
          game.pendingTwoPt = false;
          applyTry(s, i % 2 ? "two" : "pat", dice);
          check(game, where);
        }
        if (!s.over) continue;
        game.specialResult = null;
        const step = advancePossession(game.sitGame, dice, { onside: i % 2 === 0 });
        if (step.kind !== "final") game.recap = step;
        const after = check(game, where);
        if (game.recap) assert.ok(after.news.length && after.news[0].lines.length, `${where} says what happened`);
      }
    });
  }
  assert.ok(seen.tries > 10, `tries seen: ${seen.tries}`);
  for (const t of ["Between possessions", "Punt", "field goal good"]) assert.ok(seen.news.has(t), t);
  for (const t of ["dime", "plus", "even", "minus", "danger"]) assert.ok(seen.tiers.has(t), t);
  assert.ok(seen.needs.size > 8);
});

test("what is still needed keeps the main game's reckoning on a try and where it fits the goal", () => {
  let kept = 0;
  for (const sit of SITUATIONS) {
    const game = begin(sit, { clock: 100 });
    const s = game.sitGame.series;
    for (let margin = -30; margin <= 12; margin++) {
      s.them = 40;
      s.us = 40 + margin;
      for (const [pending, two] of [[null, false], [{}, false], [{}, true]]) {
        s.pendingTry = pending;
        game.pendingTwoPt = two;
        const mine = needOf(game);
        const theirs = needNow(game.situation, s, two);
        clean(mine.text, `${sit.id} at ${margin}`, 20);
        // The rest is judged against the goal in qb-polish-hud-need.test.js.
        const { kind, tryChoice } = sit.goal;
        if (!pending && (kind === "score_half" || (margin <= 0 && (kind !== "tie_or_win" || (!tryChoice && margin < -7))))) continue;
        kept++;
        assert.equal(mine.text.replace(/\D/g, ""), theirs.text.replace(/\D/g, ""), `${theirs.text} -> ${mine.text}`);
        assert.equal(/TD/.test(mine.text), /TD/.test(theirs.text));
        assert.equal(/FG/.test(mine.text), /FG/.test(theirs.text));
        assert.equal(mine.tone === "good", theirs.kind === "run-out");
      }
    }
  }
  assert.ok(kept > SITUATIONS.length * 86, `states kept: ${kept}`);
});

test("the card's details: a safety, halftime, an ungraded day and no passes", () => {
  const game = begin(getSituation("2003-mnf-colts-down-21-bucs"));
  play(game, { kind: "run", yards: 3 }, null);
  let m = situationOf(game);
  assert.equal(m.grade, null);
  assert.deepEqual(m.stats.map((x) => x.value), ["0/0", "0", "0", "0", "–"]);
  game.recap = { kind: "nextPossession", halftime: true, prevOver: { kind: "safety", points: -2, note: "Safety." }, kickoff: null, opponentDrive: null };
  m = situationOf(game, { compact: true });
  assert.equal(m.compact, false, "news keeps the whole card");
  assert.deepEqual(m.news[0].lines, [`Safety. 2 points to ${game.situation.defense}.`, "Halftime. Both teams have 3 timeouts again."]);
  game.recap = { kind: "onsideRecovered", prevOver: { kind: "td", note: "Touchdown." }, kickoff: { note: "Recovered at the 45." } };
  assert.deepEqual(situationOf(game).news, [{ title: "Onside kick recovered", tone: "good", lines: ["Recovered at the 45."] }]);
  game.recap = null;
  game.situation = { ...game.situation, id: "custom", title: "My drive", game: "Week 1" };
  m = situationOf(game);
  assert.deepEqual([m.name, m.event], ["My drive", "Week 1"]);
});

test("the HUD swaps in its own card and styles it", () => {
  const js = read("qb/fp/js/hud/result-situation-card.js");
  const ui = read("qb/js/ui/situations-ui.js");
  const css = read("qb/fp/hud-result.css") + read("qb/fp/hud-result-situation.css");
  assert.match(read("qb/fp/js/hud/result-breakdown.js"), /ownCard\(app, el\)/);
  for (const c of ["sit-panel", "sit-panel-compact"]) {
    assert.ok(ui.includes(c), `the main game's card is still .${c}`);
    assert.ok(js.includes(`contains("${c}")`));
  }
  for (const t of ["dime", "plus", "even", "minus", "danger"]) assert.ok(css.includes(`.rs-sit-day[data-tier="${t}"]`), t);
  for (const t of ["good", "warn", "info"]) assert.ok(css.includes(`.rs-chip.${t} `), t);
});
