"use strict";

// The result card, the breakdown and the throw tag say what happened in
// plain, matching terms, and a late low-risk checkdown is no danger play.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", file)).href);

let kit;
async function setup() {
  if (kit) return kit;
  const [M, T, C, snaps, E, G, K, SP, O, Q, Gr, L] = await Promise.all(["qb/fp/js/hud/result-model.js", "qb/fp/js/hud/tags-model.js", "qb/fp/js/hud/screen-cue-times.js", "scripts/qb-sim/hud-snaps.mjs", "qb/js/sim/engine.js", "qb/js/sim/game.js", "qb/js/sim/knobs.js", "qb/fp/js/screen-practice.js", "qb/fp/js/options.js", "qb/fp/js/hud/screen-cue-model.js", "qb/js/sim/grading.js", "qb/js/sim/read-ladder.js"].map(load));
  const played = snaps.playedSnaps(24);
  const base = played.find((p) => p.entry.result.kind === "complete" && p.state.throwInfo && !p.state.scramble && !p.entry.twoPt);
  kit = { M, T, C, snaps, E, G, K, SP, O, Q, Gr, L, played, base };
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
  assert.equal(M.outcomeOf(s, stray).tags[0].text, `Thrown to ${to.label}`);
  assert.ok(!M.outcomeOf(s, own).tags.some((t) => /Thrown to/.test(t.text)));
  assert.ok(notesOf(M.breakdownOf(s, stray)).includes(`${other.label} caught the ball thrown to ${to.label}.`));
  assert.ok(!notesOf(M.breakdownOf(s, own)).some((n) => /caught the ball thrown/.test(n)));
  assert.equal(M.outcomeOf(s, { ...entry, result: { ...stray.result, kind: "incomplete", why: "dropped" } }).target, to.label);
});

test("a throw the key didn't study is explained in plain, neutral words", async () => {
  const { M, base, snaps } = await setup();
  const { state: s, entry } = base;
  const id = s.throwInfo.targetId;
  const graded = (who, checks = {}) => ({ ...entry, grade: { ...entry.grade, play: 0, notes: [], why: `The answer key studied no throw to ${who}: the expected play.`, checks: { decision: "sound", timing: "on", lateBy: 0, ...checks }, everyThrow: (entry.grade.everyThrow || []).filter((x) => x.id !== id) } });
  const chips = (b) => b.sections.flatMap((x) => [x.verdict, x.timing]).filter(Boolean).map((v) => v.text);
  for (const who of ["X", "RB", "him"]) for (const reads of [[], [{ id, n: 1 }]]) for (const at of [{ ...s, reads }, null]) {
    const e = graded(who);
    const said = M.reasonOf(at, e).text;
    assert.equal(said, `The throw to ${who} costs nothing and earns no extra credit.`);
    assert.ok(!snaps.BROKEN.test(said));
  }
  for (const checks of [{}, { timing: "early" }, { decision: "worse" }]) {
    const e = graded("X", checks);
    assert.ok(!chips(M.breakdownOf(s, e)).some((t) => /read|Trap/.test(t)), chips(M.breakdownOf(s, e)).join());
    assert.doesNotMatch(M.tapeCaption({ title: "Catch point", text: "" }, s, e).text || "", /stud|Sound read/);
  }
  // A studied read keeps its chip.
  const e = graded("X");
  assert.ok(chips(M.breakdownOf(s, { ...e, grade: { ...e.grade, why: "Something else." } })).includes("Sound read"));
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
  assert.ok(SP.OPTIONS.rpo.brief.endsWith(C.flagTimes()));
  // A retimed drop moves the hint with it.
  const s = drill("rpo");
  const later = { ...s, drop: { ...s.drop, mesh: s.drop.mesh + 1 } };
  assert.ok(C.bubbleTurn(later) > C.bubbleTurn(s));
});

// A finished throw to a back, with a key made up around it.
let back;
function backThrow() {
  if (back) return back;
  const { snaps, E } = kit;
  for (const snap of snaps.shippedSnaps(40)) {
    const s = snaps.snapBall(snaps.atLine(snap));
    const p = s.offense.find((m) => m.pos === "RB" && m.route && m.route.key === "checkdown" && m.status !== "blocking");
    const a = s.reads.map((r) => s.byId[r.id]).find((m) => m !== p && m.route);
    if (!p || !a) continue;
    let done = false;
    for (let k = 0; k < 2400 && s.phase !== "dead"; k++) {
      if (!done && s.phase === "live" && s.t >= s.drop.setTime + 0.3) done = E.command(s, { type: "throw", id: p.id, throwType: "bullet" });
      E.step(s);
    }
    if (s.throwInfo && s.throwInfo.readSnapshot && !s.scramble) return (back = { s, p, a });
  }
  throw new Error("no checkdown to throw");
}

// `late`: seconds past the end of the back's own window. `lead`: seconds
// after the answer's moment. `beat`: seconds after the drop's last beat.
function graded({ late = 1.2, lead = 0, beat = 0, read = {}, result = null, answer = false, physics = 2, open = 1.2 } = {}) {
  const { s, p, a } = backThrow();
  const t = s.throwInfo.commandT;
  const mine = { id: p.id, route: p.route.key, idealT: t - s.knobs.rhythmWidth - late, value: 0.3, comp: 0.875, succ: 0.5, conv: 0.5, int: 0, ypa: 5, air: 2, window: 6, grade: answer ? "B" : "C", type: "bullet", ...read };
  const best = { id: a.id, route: a.route.key, idealT: t - lead, value: 1, comp: 0.875, succ: 0.875, conv: 0.875, int: 0, ypa: 14, air: 12, window: 5, grade: "B", type: "bullet" };
  const analysis = answer ? { bestId: p.id, reads: [mine], clear: true } : { bestId: a.id, reads: [best, mine], clear: true };
  const readSnapshot = s.throwInfo.readSnapshot.map((x) => (x.id === p.id ? { ...x, open, depth: 2 } : x));
  return kit.Gr.gradeSnap({ ...s, physics, analysis, lastBeat: t - beat, result: result || s.result, throwInfo: { ...s.throwInfo, readSnapshot } });
}
const KINDS = [{}, { answer: true }, { read: { grade: "A", value: 0.9 } }];

test("a late low-risk checkdown costs half a point at most", async () => {
  await setup();
  const caught = { kind: "complete", catcher: backThrow().p.id, yards: 6, t: 6 };
  const picked = { kind: "int", yards: 0, t: 6 };
  for (const o of KINDS) {
    for (const result of [caught, picked, { kind: "incomplete", why: "broken up", yards: 0, t: 6 }]) {
      const g = graded({ ...o, result });
      assert.equal(g.play, -0.5, g.why);
      assert.match(g.why, /^Late\./);
      assert.doesNotMatch(g.why, /danger/);
    }
    // Never above the same read on time, and never above the answer.
    assert.ok(graded({ ...o, late: -0.2 }).play >= graded(o).play);
    assert.ok(graded(o).play <= graded(o).ceiling);
  }
  // The later of the answer's moment and the last beat starts the clock.
  assert.equal(graded({ late: 2, lead: 1.5, beat: 0.3 }).play, -0.5);
  assert.equal(graded({ late: 2, lead: 0.3, beat: 1.5 }).play, -0.5);
});

test("a risky or long-held late checkdown is still a danger play", async () => {
  await setup();
  const t = backThrow().s.throwInfo.commandT;
  assert.equal(graded({ late: 2, lead: 1.5, beat: 1.5 }).play, -1.5);
  assert.equal(graded({ beat: 1.5, answer: true }).play, -1);
  assert.equal(graded({ read: { int: 0.375 } }).play, -1.5);
  assert.equal(graded({ read: { comp: 0.25 } }).play, -1.5);
  assert.equal(graded({ read: { int: 0.5 } }).play, -2);
  assert.equal(graded({ read: { air: 12 } }).play, -1.5);
  assert.equal(graded({ read: { other: { t: t - 1, value: 0, int: 0.5, comp: 0.25 } } }).play, -1.5);
  assert.equal(graded({ physics: 1 }).play, -1.5);
  const { s, a } = backThrow();
  assert.equal(kit.L.safeCheckdown(s, { id: a.id, route: a.route.key, comp: 1, int: 0, air: 2 }), false);
});

test("once late, a read's grade never rises with a later press", async () => {
  const { Gr, played } = await setup();
  const falls = (at, from, to, what) => {
    let prev = Infinity;
    for (let x = from; x <= to; x += 0.1) {
      const g = at(x);
      assert.ok(g.play <= prev, `${what}: ${prev} then ${g.play} at ${x.toFixed(2)} (${g.why})`);
      prev = g.play;
    }
    return prev;
  };
  // Made-up keys: the answer's moment before the last beat and after it,
  // with the back covered and coming open again.
  for (const o of KINDS) for (const gap of [-0.6, 0.6]) {
    const w = backThrow().s.knobs.rhythmWidth;
    assert.ok(falls((x) => graded({ ...o, late: x, lead: x + w - 1, beat: x + w - 1 - gap, open: Math.round(x * 10) % 4 < 2 ? 0.2 : 1.2 }), -0.2, 3.2, "made-up key") <= -1);
  }
  // Shipped keys, every read.
  let swept = 0;
  for (const { state: s } of played) {
    const ti = s.throwInfo;
    if (!ti || ti.throwaway || s.scramble || !s.analysis || !s.analysis.reads.length) continue;
    const end = Math.max(s.lastBeat, ...s.analysis.reads.map((r) => r.idealT)) + 1.5;
    for (const rd of s.analysis.reads) {
      const result = { kind: "complete", catcher: rd.id, yards: 5, t: s.result.t };
      falls((commandT) => Gr.gradeSnap({ ...s, result, throwInfo: { ...ti, targetId: rd.id, commandT } }), rd.idealT, end, `${s.concept} ${rd.id}`);
      swept++;
    }
  }
  assert.ok(swept >= 10, `${swept} reads swept`);
});
