"use strict";

// The result card, the breakdown and the throw tag say what happened in
// plain, matching terms.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", file)).href);

let kit;
async function setup() {
  if (kit) return kit;
  const [M, T, C, snaps, E, G, K, SP, O, Q] = await Promise.all(["qb/fp/js/hud/result-model.js", "qb/fp/js/hud/tags-model.js", "qb/fp/js/hud/screen-cue-times.js", "scripts/qb-sim/hud-snaps.mjs", "qb/js/sim/engine.js", "qb/js/sim/game.js", "qb/js/sim/knobs.js", "qb/fp/js/screen-practice.js", "qb/fp/js/options.js", "qb/fp/js/hud/screen-cue-model.js"].map(load));
  const played = snaps.playedSnaps(24);
  const base = played.find((p) => p.entry.result.kind === "complete" && p.state.throwInfo && !p.state.scramble && !p.entry.twoPt);
  kit = { M, T, C, snaps, E, G, K, SP, O, Q, played, base };
  return kit;
}

const statsOf = (b) => Object.fromEntries(b.sections.flatMap((x) => x.stats || []).map((x) => [x.label, x.value]));
const notesOf = (b) => b.sections.flatMap((x) => x.notes || []);

function drill(k, i = 0) {
  const { G, K, SP, O } = kit;
  const game = { knobs: { ...K.KNOBS, crowdNoise: 0 }, options: { terminology: "book", snapOptions: { ...O.SNAP_OPTIONS, playerEyes: true } } };
  const spot = { down: 1, togo: 10, los: SP.PRACTICE_START.los, ballX: SP.PRACTICE_START.ballX, quarter: 1, clock: 900, score: 0 };
  return G.startSnap(game, { ...SP.practiceScenario(k, SP.defaultSeed(k), i, spot, game.knobs), analysis: null });
}

test("beside his moment the breakdown shows when he pressed", async () => {
  const { M, played, base } = await setup();
  let seen = 0;
  for (const { state: s, entry } of played) {
    const st = statsOf(M.breakdownOf(s, entry));
    if (!st["His moment"]) continue;
    seen++;
    assert.equal(st.Release, undefined);
    assert.ok(Math.abs(parseFloat(st["You pressed"]) - s.throwInfo.commandT) < 0.011);
  }
  assert.ok(seen > 3);
  // A press held for the ride, well before the release.
  const { state: s, entry } = base;
  const held = { ...s, throwInfo: { ...s.throwInfo, commandT: 0.5 } };
  const st = statsOf(M.breakdownOf(held, { ...entry, grade: { ...entry.grade, notes: [] } }));
  assert.equal(st["You pressed"], "0.50 s");
  // Kept without its press, a snap still says what it knows.
  const kept = statsOf(M.breakdownOf({ ...s, throwInfo: { ...s.throwInfo, commandT: undefined } }, { ...entry, grade: { ...entry.grade, notes: [] } }));
  assert.ok(kept.Release && !kept["You pressed"]);
});

test("the card names the teammate who caught the ball", async () => {
  const { M, base } = await setup();
  const { state: s, entry } = base;
  const to = s.byId[s.throwInfo.targetId];
  const other = s.offense.find((p) => p !== to && p !== s.qb && p.pos !== "OL");
  const own = { ...entry, result: { ...entry.result, catcher: to.id } };
  const stray = { ...entry, result: { ...entry.result, catcher: other.id } };
  assert.equal(M.outcomeOf(s, own).target, to.label);
  assert.equal(M.outcomeOf(s, stray).target, other.label);
  assert.ok(notesOf(M.breakdownOf(s, stray)).includes(`${other.label} caught the ball thrown to ${to.label}.`));
  assert.ok(!notesOf(M.breakdownOf(s, own)).some((n) => /caught the ball thrown/.test(n)));
  assert.equal(M.outcomeOf(s, { ...entry, result: { ...stray.result, kind: "incomplete", why: "dropped" } }).target, to.label);
});

test("a throw outside the reads is explained in plain words", async () => {
  const { M, base, snaps } = await setup();
  const say = (who, reads = []) => M.reasonOf({ ...base.state, reads }, { ...base.entry, grade: { ...base.entry.grade, play: 0, notes: [], why: `The answer key studied no throw to ${who}: the expected play.` } }).text;
  assert.equal(say("X"), "X isn't one of this play's reads, so no extra credit.");
  assert.equal(say("him"), "No fault on the throw to him, but no extra credit.");
  assert.equal(say("Z", [{ id: base.state.throwInfo.targetId, n: 1 }]), "No fault on the throw to Z, but no extra credit.");
  assert.ok(!snaps.BROKEN.test(say("RB")));
});

test("a shovel is tagged as a shovel", async () => {
  const { T, E, snaps } = await setup();
  const s = snaps.snapBall(drill("shovel"));
  const id = s.screen.rules.id;
  assert.equal(s.byId[id].routeKey, "shovel");
  const tagFor = (st, to) => {
    const B = T.createBoard();
    const cam = { x: st.qb.x, y: st.qb.y, z: 1.8, yaw: Math.PI / 2, pitch: 0, fov: 70 };
    const players = new Map(st.offense.map((p) => [p.id, { head: [p.x, p.y, 2] }]));
    T.beginFrame(B, { s: st, players, screen: () => ({ x: 640, y: 300 }), cam, w: 1280, h: 720, now: 10, sky: false, touch: false, scale: 1, avoid: [], pill: { id: to, kind: "bullet", until: 950 }, canPass: true });
    T.chipsUp(B);
    return T.addThrown(B).text;
  };
  for (let k = 0; k < 20; k++) E.step(s);
  assert.ok(E.command(s, { type: "throw", id, throwType: "bullet" }));
  assert.equal(tagFor(s, id), `${s.byId[id].label} SHOVEL`);
  const r = snaps.snapBall(drill("rpo"));
  for (let k = 0; k < 20; k++) E.step(r);
  assert.ok(E.command(r, { type: "throw", id: r.screen.rules.id, throwType: "bullet" }));
  assert.match(tagFor(r, r.screen.rules.id), / BULLET$/);
  assert.equal(T.shovelWords(false).word, "SHOVEL");
  assert.equal(T.shovelWords(true).word, "SHOVEL");
});

test("the RPO drill's hint gives the time flags start", async () => {
  const { Q, C, E, SP, snaps } = await setup();
  const game = { practice: SP.screenPractice(new URLSearchParams("screen=rpo")).practice, practiceSnaps: 1 };
  for (let i = 0; i < 3; i++) {
    const s = drill("rpo", i);
    const turn = C.bubbleTurn(s);
    assert.ok(!s.screen);
    const { text } = Q.practiceHint(s, game);
    snaps.snapBall(s);
    assert.equal(turn, s.screen.rules.turnAt);
    assert.ok(text.includes(`past ${Math.round(turn * 10) / 10} seconds`), text);
    let threw = false;
    for (let k = 0; k < 1200 && s.phase !== "dead"; k++) {
      if (SP.practiceKeeps(game, s)) E.command(s, { type: "pull" });
      if (!threw && s.phase === "live" && s.t >= turn - 0.05) threw = E.command(s, { type: "throw", id: s.screen.rules.id, throwType: "bullet" });
      E.step(s);
    }
    assert.ok(!(s.throwInfo && s.throwInfo.screen && s.throwInfo.screen.risk > 0));
  }
  // A retimed drop moves the hint with it.
  const s = drill("rpo");
  const later = { ...s, drop: { ...s.drop, mesh: s.drop.mesh + 1 } };
  assert.ok(C.bubbleTurn(later) > C.bubbleTurn(s));
});
