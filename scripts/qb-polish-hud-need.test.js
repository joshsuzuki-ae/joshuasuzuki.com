// What the Situation card says is still needed, judged against the way each
// shipped Situation is decided at the final whistle.
import test from "node:test";
import assert from "node:assert/strict";
import { SITUATIONS, getSituation, startSituation, evaluateSituation } from "../qb/js/sim/situations.js";
import { applyPlay } from "../qb/js/sim/series.js";
import { byId } from "../qb/fp/js/situation-words.js";
import { needOf, situationOf } from "../qb/fp/js/hud/result-situation.js";

const begin = (sit) => {
  const sitGame = startSituation(sit);
  return { situation: sitGame.situation, sitGame, snaps: [], stats: { att: 0, comp: 0, yds: 0, td: 0, ints: 0, sacks: 0 }, tempo: false, snapSeq: 1, recap: null, specialResult: null, pendingTwoPt: false };
};

// Every score a Situation can reach, with and without a try to come.
function* sweep() {
  for (const sit of SITUATIONS) {
    const game = begin(sit);
    const s = game.sitGame.series;
    const scores = [];
    if (sit.goal.kind === "score_half") {
      for (let scored = 0; scored <= 24; scored++) for (let allowed = 0; allowed <= 24; allowed++) scores.push([sit.start.us + scored, sit.start.them + allowed]);
    } else {
      for (let margin = -30; margin <= 14; margin++) scores.push([40 + margin, 40]);
      scores.push([sit.start.us, sit.start.them]);
    }
    for (const clock of [sit.start.clock, 60, 280, 500, 800]) {
      for (const [us, them] of scores) {
        for (const [pendingTry, two] of [[null, false], [{}, false], [{}, true]]) {
          Object.assign(s, { us, them, clock, pendingTry });
          game.pendingTwoPt = two;
          yield { sit, game, s };
        }
      }
    }
  }
}

const cleared = (game, more) => {
  const s = game.sitGame.series;
  return evaluateSituation({ ...game.sitGame, us: s.us + more, them: s.them, over: true }).achieved;
};

// The cheapest way to the points that clear the Situation.
function judged(game) {
  const s = game.sitGame.series;
  const most = game.situation.goal.tryChoice ? 8 : 7;
  const half = game.situation.goal.kind === "score_half";
  if (cleared(game, 0) && (half || s.us > s.them)) return half ? "Target met" : s.clock <= 300 ? "Run out the clock" : `Up ${s.us - s.them}`;
  if (cleared(game, 3)) return "Need FG";
  if (cleared(game, 7)) return "Need TD";
  if (cleared(game, most)) return "Need TD + 2";
  return cleared(game, 2 * most) ? "Two scores" : "Three scores";
}

test("in every Situation the card asks for what clears it", () => {
  const seen = new Set();
  let n = 0;
  for (const { sit, game, s } of sweep()) {
    const { text, tone } = needOf(game);
    const where = `${sit.id} ${s.us}-${s.them} at ${s.clock}s${s.pendingTry ? " on a try" : ""}`;
    assert.ok(text && text.length <= 20, `${where}: "${text}"`);
    assert.ok(["good", "warn", "info"].includes(tone), `${where}: tone "${tone}"`);
    n++;
    if (s.pendingTry) continue;
    seen.add(text.replace(/^Up \d+$/, "Up n"));
    assert.equal(text, judged(game), where);
    const want = /^(Target met|Run out|Up )/.test(text) ? "good" : /scores$/.test(text) || sit.category === "comeback" ? "info" : "warn";
    assert.equal(tone, want, `${where}: ${text}`);
  }
  assert.ok(n > 20000, `states: ${n}`);
  assert.deepEqual([...seen].sort(), ["Need FG", "Need TD", "Need TD + 2", "Run out the clock", "Target met", "Three scores", "Two scores", "Up n"]);
});

test("at the opening score the card agrees with the Situation's own line", () => {
  const short = (t) => t.replace(/^Field goal.*/, "Need FG").replace(/^Touchdown and two.*/, "Need TD + 2").replace(/^Touchdown.*/, "Need TD");
  for (const sit of SITUATIONS) assert.equal(needOf(begin(sit)).text, short(byId(sit.id).need), sit.id);
});

const at = (id, us, them) => {
  const game = begin(getSituation(id));
  Object.assign(game.sitGame.series, { us, them });
  return needOf(game).text;
};

test("points before the half count, and only a win will do where it must", () => {
  assert.equal(at("sb57-eagles-q2-halftime-fg", 28, 14), "Target met");
  assert.equal(at("sb57-eagles-q2-halftime-fg", 21, 21), "Need TD");
  assert.equal(at("sb57-eagles-q2-halftime-fg", 21, 23), "Two scores");
  assert.equal(at("2016-wc-packers-q2-halftime-td", 10, 6), "Need FG");
  assert.equal(at("sb36-patriots-no-timeouts-fg", 17, 20), "Need TD");
  assert.equal(at("sb36-patriots-no-timeouts-fg", 17, 24), "Two scores");
  assert.equal(at("sb36-patriots-no-timeouts-fg", 17, 31), "Three scores");
  assert.equal(at("2023-wc-lions-407-1to", 24, 30), "Need TD");
  assert.equal(at("sb58-chiefs-regulation-tying-fg", 16, 23), "Need TD");
  assert.equal(at("sb58-chiefs-regulation-tying-fg", 16, 24), "Two scores");
  assert.equal(at("sb58-chiefs-regulation-tying-fg", 16, 31), "Three scores");
  assert.equal(at("2018-wk2-vikings-td-plus-two", 21, 29), "Need TD + 2");
});

test("a touchdown before the half meets the target on the card and the strip", () => {
  const game = begin(getSituation("sb57-eagles-q2-halftime-fg"));
  const s = game.sitGame.series;
  applyPlay(s, { kind: "complete", yards: 100 - s.los, td: true }, { playTime: 5 });
  assert.ok(!s.pendingTry);
  for (const compact of [false, true]) assert.deepEqual(situationOf(game, { compact }).need, { text: "Target met", tone: "good" });
});

test("a must-win Situation that offers the two-point try may ask for it", () => {
  const sit = getSituation("sb36-patriots-no-timeouts-fg");
  const game = begin({ ...sit, goal: { ...sit.goal, tryChoice: true } });
  Object.assign(game.sitGame.series, { us: 17, them: 24 });
  assert.equal(needOf(game).text, "Need TD + 2");
  game.sitGame.series.them = 32;
  assert.equal(needOf(game).text, "Two scores");
});

test("with no score yet the card falls back on the Situation's own need", () => {
  const game = begin(getSituation("sb36-patriots-no-timeouts-fg"));
  game.sitGame.series = null;
  assert.equal(needOf(game).text, "Need FG");
});
