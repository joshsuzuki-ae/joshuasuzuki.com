"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const QB = path.join(__dirname, "..", "qb");
const mod = (file) => import(pathToFileURL(path.join(QB, "js", file)).href);

async function load() {
  const names = ["comparison/observe.js", "comparison/profile.js", "comparison/match.js", "comparison/traits.js", "comparison/nfl-qbs.js", "app/tendencies.js", "sim/engine.js", "sim/game.js", "sim/knobs.js"];
  const [observe, profile, match, traits, nfl, tendencies, engine, game, knobs] = await Promise.all(names.map(mod));
  return { observe, profile, match, traits, nfl, tendencies, engine, game, knobs };
}

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), data };
}

// ---------------------------------------------------------------- snaps

// A finished snap, as far as the observer reads it: X runs a go, Z a dig, the
// tight end a stick, and the back checks down.
function snapState(over = {}) {
  const los = 30;
  const player = (id, pos, readNum, depth, cls, extra = {}) => ({ id, pos, readNum, route: { key: id, depth: cls, pts: [{ x: 10, y: los + depth }], ...extra } });
  const players = [player("o_X", "WR", 1, 70, "deep"), player("o_Z", "WR", 2, 13, "mid"), player("o_Y", "TE", 3, 5.6, "short"), player("o_RB", "RB", null, 3.5, "short", { check: true })];
  const snapshot = players.map((p) => ({ id: p.id, readNum: p.readNum, open: 0.9 }));
  const state = {
    los,
    knobs: { rhythmWidth: 0.25 },
    beats: [1.2, 1.65, 2.1],
    lastBeat: 2.1,
    coverageKey: "cover3",
    hotFree: false,
    hotId: "o_Y",
    silent: false,
    hardCounts: 0,
    dummies: 0,
    killed: false,
    audibled: false,
    hotRoutes: {},
    analysis: null,
    throwQueue: null,
    byId: Object.fromEntries(players.map((p) => [p.id, p])),
    result: { kind: "complete", yards: 12, t: 3 },
    throwInfo: { t: 1.7, commandT: 1.65, targetId: "o_Z", pressure: "clean", hit: false, aim: { x: 10, y: los + 12.5 }, readSnapshot: snapshot },
  };
  return { ...state, ...over };
}

const throwTo = (id, extra = {}) => ({ ...snapState().throwInfo, targetId: id, ...extra });
// An answer key for the snap: the best read first, each with his ideal time and how open he was then.
const answerKey = (...reads) => ({ reads: reads.map(([id, idealT, openAtIdeal = 1, grade]) => ({ id, idealT, openAtIdeal, grade: grade || (id === reads[0][0] ? "B" : "C"), int: 0 })) });

test("throw depth is where the target sat between the shallowest and deepest routes on offer", async () => {
  const { observe } = await load();
  const deep = observe.observeSnap(snapState({ throwInfo: throwTo("o_X") }));
  const mid = observe.observeSnap(snapState({ throwInfo: throwTo("o_Z") }));
  const back = observe.observeSnap(snapState({ throwInfo: throwTo("o_RB") }));
  assert.equal(deep.depth, 1);
  assert.equal(back.depth, 0);
  assert.ok(mid.depth > 0.3 && mid.depth < 0.7, `${mid.depth}`);
  assert.equal(mid.air, 12.5);
  assert.equal(observe.observeSnap(snapState({ throwInfo: throwTo("o_X", { aim: { x: 10, y: 102 } }) })).air, 55, "a moon ball doesn't skew the average");

  // All short routes: how deep he threw wasn't a choice, so depth says nothing.
  const quick = snapState({ throwInfo: throwTo("o_Y") });
  quick.byId.o_X.route = { key: "slant", depth: "short", pts: [{ x: 10, y: 41 }] };
  quick.byId.o_Z.route = { key: "hitch", depth: "short", pts: [{ x: 10, y: 35 }] };
  assert.equal(observe.observeSnap(quick).depth, null);
});

test("tempo is the release against the drop's rhythm, and a sack counts as holding it", async () => {
  const { observe } = await load();
  const onTop = observe.observeSnap(snapState({ throwInfo: throwTo("o_Z", { t: 1.25, commandT: 1.2 }) }));
  const late = observe.observeSnap(snapState({ throwInfo: throwTo("o_Z", { t: 2.75, commandT: 2.7 }) }));
  const sack = observe.observeSnap(snapState({ throwInfo: null, result: { kind: "sack", yards: -7, t: 3.4 } }));
  assert.equal(onTop.tempo, 0);
  assert.equal(late.tempo, 1);
  assert.ok(sack.tempo > late.tempo && sack.tempo <= 1.6, `${sack.tempo}`);
  assert.equal(sack.time, 3.4);
  assert.equal(onTop.time, 1.25);
  assert.deepEqual([onTop.late, late.late, sack.late], [0, 1.5, 2.2]);
});

test("sacks, checkdowns and hot throws only count when the snap offered them", async () => {
  const { observe } = await load();
  const clean = observe.observeSnap(snapState());
  assert.equal(clean.sack, null, "a clean pocket is no chance to take or avoid a sack");
  assert.equal(clean.hot, null, "no blitz, no hot throw to make");
  assert.equal(clean.checkdown, 0, "the back was out and he threw elsewhere");

  const rushed = observe.observeSnap(snapState({ throwInfo: throwTo("o_Z", { pressure: "muddy" }) }));
  const sacked = observe.observeSnap(snapState({ throwInfo: null, result: { kind: "sack", yards: -6, t: 2.9 } }));
  assert.equal(rushed.sack, 0);
  assert.equal(sacked.sack, 1);
  assert.equal(sacked.kind, "sack");
  assert.deepEqual([sacked.depth, sacked.checkdown, sacked.risk], [null, null, null]);

  assert.equal(observe.observeSnap(snapState({ throwInfo: throwTo("o_RB") })).checkdown, 1);
  const backIn = snapState();
  backIn.throwInfo.readSnapshot = backIn.throwInfo.readSnapshot.filter((x) => x.id !== "o_RB");
  assert.equal(observe.observeSnap(backIn).checkdown, null, "the back stayed in to block");
  const screen = snapState({ throwInfo: throwTo("o_RB") });
  screen.byId.o_RB.readNum = 1;
  screen.byId.o_RB.route = { key: "swing", depth: "short", pts: [{ x: 10, y: 31 }] };
  assert.equal(observe.observeSnap(screen).checkdown, null, "a back who is the called read isn't a checkdown");

  const onlyBack = snapState({ throwInfo: throwTo("o_RB") });
  onlyBack.throwInfo.readSnapshot = onlyBack.throwInfo.readSnapshot.filter((x) => x.id === "o_RB");
  assert.equal(observe.observeSnap(onlyBack).checkdown, null, "nobody else to throw to isn't a choice");

  // Hot: against a blitz the ball has to be out by the top of the drop, or by the answer's time if that's later.
  const blitz = { coverageKey: "cover0" };
  assert.equal(observe.observeSnap(snapState({ ...blitz, throwInfo: throwTo("o_Z", { t: 1.3, commandT: 1.3 }) })).hot, 1, "at the top of the drop");
  assert.equal(observe.observeSnap(snapState({ ...blitz, throwInfo: throwTo("o_Y", { t: 2.2, commandT: 2.2 }) })).hot, 0, "late, even to the hot receiver");
  const digAt2 = { ...blitz, analysis: answerKey(["o_Z", 2.0], ["o_Y", 1.2]) };
  assert.equal(observe.observeSnap(snapState({ ...digAt2, throwInfo: throwTo("o_Z", { t: 2.1, commandT: 2.05 }) })).hot, 1, "on the answer's time");
  assert.equal(observe.observeSnap(snapState({ ...digAt2, throwInfo: throwTo("o_Z", { t: 2.7, commandT: 2.6 }) })).hot, 0);
  assert.equal(observe.observeSnap(snapState({ ...blitz, throwInfo: null, result: { kind: "sack", yards: -8, t: 2.1 } })).hot, 0);
  assert.equal(observe.observeSnap(snapState({ hotFree: true, throwInfo: throwTo("o_Y", { t: 1.3, commandT: 1.3 }) })).hot, 1, "a free rusher is a hot chance too");
});

test("sacked with the throw already called: it dates his decision, but isn't a sack he took", async () => {
  const { observe } = await load();
  const held = observe.observeSnap(snapState({ throwInfo: null, result: { kind: "sack", yards: -7, t: 2.4 } }));
  const turning = observe.observeSnap(snapState({ coverageKey: "cover0", throwInfo: null, result: { kind: "sack", yards: -7, t: 2.4 }, throwQueue: { id: "o_Z", t0: 1.9 } }));
  assert.equal(held.sack, 1);
  assert.equal(turning.kind, "sack");
  assert.equal(turning.sack, null);
  assert.equal(turning.hot, null);
  assert.equal(turning.late, 0.7, "the decision was at 1.9, not at the sack");
  assert.ok(turning.tempo < held.tempo);
  assert.equal(turning.away, 0);
});

// The men in snapState, and where each sits between the shallowest and deepest route.
const MEN = ["o_X", "o_Z", "o_Y", "o_RB"];
const average = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const lean = (o, k) => o[k] - o.expect[k];

test("the read the snap was built for leans nowhere, however deep or late that read is", async () => {
  const { observe } = await load();
  // One snap built for the go at 2.1 s, one for the stick at 1.2 s, one for the back.
  const keys = {
    o_X: answerKey(["o_X", 2.1], ["o_Z", 1.65], ["o_Y", 1.2]),
    o_Y: answerKey(["o_Y", 1.2], ["o_Z", 1.65], ["o_X", 2.1]),
    o_RB: answerKey(["o_RB", 2.3], ["o_Z", 1.65], ["o_X", 2.1], ["o_Y", 1.2]),
  };
  const onTime = Object.entries(keys).map(([id, key]) => observe.observeSnap(snapState({ analysis: key, throwInfo: throwTo(id, { t: key.reads[0].idealT + 0.05, commandT: key.reads[0].idealT }) })));
  for (const o of onTime) {
    assert.equal(lean(o, "depth"), 0, "the answer's depth is the expectation");
    assert.equal(lean(o, "checkdown"), 0, "and so is whether it's the checkdown");
  }
  assert.deepEqual(onTime.map((o) => o.depth), [1, onTime[1].depth, 0]);
  assert.deepEqual(onTime.map((o) => o.checkdown), [0, 0, 1]);
  // On the answer's time is the same small lean whichever read it is; a tenth late is none at all.
  assert.ok(Math.abs(lean(onTime[0], "tempo") - lean(onTime[1], "tempo")) < 0.005, `${lean(onTime[0], "tempo")} vs ${lean(onTime[1], "tempo")}`);
  assert.ok(lean(onTime[0], "tempo") < 0 && lean(onTime[0], "tempo") > -0.1);
  const usual = observe.observeSnap(snapState({ analysis: keys.o_X, throwInfo: throwTo("o_X", { t: 2.25, commandT: 2.2 }) }));
  assert.ok(Math.abs(lean(usual, "tempo")) < 0.005);
  const slow = observe.observeSnap(snapState({ analysis: keys.o_Y, throwInfo: throwTo("o_Y", { t: 2.15, commandT: 2.1 }) }));
  assert.ok(lean(slow, "tempo") > 0.5, "the stick thrown when the go would be is late");
});

test("any other throw is set against the other men on offer; a changed play against all of them", async () => {
  const { observe } = await load();
  const place = Object.fromEntries(MEN.map((id) => [id, observe.observeSnap(snapState({ throwInfo: throwTo(id) })).depth]));
  const stickKey = answerKey(["o_Y", 1.2], ["o_Z", 1.65], ["o_X", 2.1]);
  const off = observe.observeSnap(snapState({ analysis: stickKey, throwInfo: throwTo("o_X", { t: 2.15, commandT: 2.1 }) }));
  const others = ["o_X", "o_Z", "o_RB"];
  assert.ok(Math.abs(off.expect.depth - average(others.map((id) => place[id]))) < 0.002, `${off.expect.depth}`);
  assert.ok(lean(off, "depth") > 0.4, "the go when the stick was the read is a deep choice");
  assert.ok(Math.abs(off.expect.checkdown - 1 / 3) < 0.002, "the back is one of the three other men");
  // Each of them has his own time: two from the answer key, the back's after the last hitch.
  assert.ok(off.expect.tempo > observe.observeSnap(snapState({ analysis: stickKey, throwInfo: throwTo("o_Y", { t: 1.25, commandT: 1.2 }) })).expect.tempo);

  // No answer key (a kill, an audible): every man on offer, and the drop's own beats.
  const changed = observe.observeSnap(snapState({ analysis: stickKey, killed: true, throwInfo: throwTo("o_X") }));
  assert.ok(Math.abs(changed.expect.depth - average(MEN.map((id) => place[id]))) < 0.002);
  assert.ok(Math.abs(changed.expect.checkdown - 1 / 4) < 0.002);
  assert.deepEqual(changed.expect.tempo, observe.observeSnap(snapState({ throwInfo: throwTo("o_Z") })).expect.tempo);
});

test("a quarterback with no leanings leans nowhere, wherever the answer sits", async () => {
  const { observe } = await load();
  const times = { o_X: 2.1, o_Z: 1.65, o_Y: 1.2 };
  // Every way of building the snap: each man as the answer, at each depth, with or without the back in the progression.
  for (const answer of ["o_X", "o_Z", "o_Y"]) {
    for (const backTime of [null, 2.4]) {
      const reads = [[answer, times[answer]], ...Object.entries(times).filter(([id]) => id !== answer)];
      if (backTime) reads.push(["o_RB", backTime]);
      const key = answerKey(...reads);
      const timeOf = (id) => times[id] ?? backTime ?? 2.1; // a back outside the progression goes after the last hitch
      // Any of the other men, each a tenth after his own time: the leans cancel exactly.
      const picks = MEN.filter((id) => id !== answer).map((id) => observe.observeSnap(snapState({ analysis: key, throwInfo: throwTo(id, { t: timeOf(id) + 0.15, commandT: timeOf(id) + 0.1 }) })));
      for (const k of ["depth", "checkdown", "tempo"]) assert.ok(Math.abs(average(picks.map((o) => lean(o, k)))) < 0.002, `${k}, answer ${answer}, back ${backTime}: ${picks.map((o) => lean(o, k).toFixed(3))}`);
      // And the answer itself, the same tenth late, leans nowhere either.
      const right = observe.observeSnap(snapState({ analysis: key, throwInfo: throwTo(answer, { t: times[answer] + 0.15, commandT: times[answer] + 0.1 }) }));
      for (const k of ["depth", "checkdown", "tempo"]) assert.ok(Math.abs(lean(right, k)) < 0.002, `${k} on the answer ${answer}`);
    }
  }
});

test("risk, hot throws and throwaways are expected by what the snap offered too", async () => {
  const { observe } = await load();
  // Risk on the answer goes by how open the answer was; off it, by how covered the other men were.
  const open = answerKey(["o_Z", 1.65, 1.2], ["o_X", 2.1, 1.1], ["o_Y", 1.2, 1.0]);
  const covered = answerKey(["o_Z", 1.65, 1.2], ["o_X", 2.1, 0.2], ["o_Y", 1.2, 0.3, "T"]);
  const on = observe.observeSnap(snapState({ analysis: covered }));
  assert.ok(on.expect.risk < 0.05, `${on.expect.risk}`);
  const offOpen = observe.observeSnap(snapState({ analysis: open, throwInfo: throwTo("o_X") }));
  const offCovered = observe.observeSnap(snapState({ analysis: covered, throwInfo: throwTo("o_X") }));
  assert.ok(offCovered.expect.risk > offOpen.expect.risk + 0.3, `${offCovered.expect.risk} vs ${offOpen.expect.risk}`);
  assert.ok(offCovered.expect.risk < 1 && offOpen.expect.risk >= 0);
  // With no answer key it goes by how open each man was when the ball left.
  const tight = snapState({ killed: true });
  for (const x of tight.throwInfo.readSnapshot) if (x.id !== "o_Z") x.open = 0.1;
  assert.ok(observe.observeSnap(tight).expect.risk > observe.observeSnap(snapState({ killed: true })).expect.risk + 0.4);

  // Hot: the answer nearly always beats the deadline; a man whose time comes after it doesn't.
  const blitz = { coverageKey: "cover0", analysis: answerKey(["o_Y", 1.2], ["o_Z", 1.65], ["o_X", 2.1]) };
  const hotOn = observe.observeSnap(snapState({ ...blitz, throwInfo: throwTo("o_Y", { t: 1.25, commandT: 1.2 }) }));
  const hotOff = observe.observeSnap(snapState({ ...blitz, throwInfo: throwTo("o_X", { t: 2.15, commandT: 2.1 }) }));
  const hotSack = observe.observeSnap(snapState({ ...blitz, throwInfo: null, result: { kind: "sack", yards: -8, t: 2.1 } }));
  assert.ok(hotOn.expect.hot > 0.6 && hotOn.expect.hot < 1, `${hotOn.expect.hot}`);
  assert.ok(hotOff.expect.hot < 0.2, `${hotOff.expect.hot}`);
  assert.equal(hotSack.expect.hot, hotOn.expect.hot, "with nobody picked, the answer is the mark");
  assert.deepEqual([hotOn.hot, hotOff.hot, hotSack.hot], [1, 0, 0]);
  // A sack is set against the answer's time as well.
  assert.equal(hotSack.expect.tempo, hotOn.expect.tempo);

  // Throwaways are expected with the rush on him, not from a clean pocket.
  const clean = observe.observeSnap(snapState());
  const rushed = observe.observeSnap(snapState({ throwInfo: throwTo("o_Z", { pressure: "hurried" }) }));
  assert.ok(rushed.expect.away > 5 * clean.expect.away);
  for (const o of [on, offOpen, offCovered, hotOn, hotOff, hotSack, clean, rushed]) for (const [k, v] of Object.entries(o.expect)) assert.ok(v >= -0.5 && v <= 1.6 && o[k] !== null, `${k} ${v}`);
});

test("throwaways, risky throws and interceptions", async () => {
  const { observe } = await load();
  const away = observe.observeSnap(snapState({ result: { kind: "incomplete", t: 3 }, throwInfo: { t: 2.3, targetId: null, throwaway: true, pressure: "hurried", readSnapshot: [] } }));
  assert.equal(away.kind, "away");
  assert.equal(away.away, 1);
  assert.equal(away.sack, 0, "got rid of it with the rush on him");
  assert.deepEqual([away.depth, away.checkdown, away.risk], [null, null, null]);

  assert.equal(observe.observeSnap(snapState()).risk, 0);
  assert.equal(observe.observeSnap(snapState({ result: { kind: "int", t: 3 } })).risk, 1);
  const tight = snapState();
  tight.throwInfo.readSnapshot.find((x) => x.id === "o_Z").open = 0.2;
  assert.equal(observe.observeSnap(tight).risk, 1, "a tight window");
  const trap = { reads: [{ id: "o_Z", grade: "T" }] };
  assert.equal(observe.observeSnap(snapState({ analysis: trap })).risk, 1, "the trap");
  assert.equal(observe.observeSnap(snapState({ analysis: trap, killed: true })).risk, 0, "the answer key only covers the play as called");
});

test("hard counts, kills and audibles; a handoff or a delay says nothing about passing", async () => {
  const { observe } = await load();
  const plain = observe.observeSnap(snapState());
  assert.deepEqual([plain.cadence, plain.checks], [0, 0]);
  assert.equal(observe.observeSnap(snapState({ hardCounts: 1 })).cadence, 1);
  assert.equal(observe.observeSnap(snapState({ dummies: 2 })).cadence, 1);
  assert.equal(observe.observeSnap(snapState({ silent: true })).cadence, null, "no hard count on a silent count");
  assert.equal(observe.observeSnap(snapState({ killed: true })).checks, 1);
  assert.equal(observe.observeSnap(snapState({ audibled: "smash" })).checks, 1);

  const run = observe.observeSnap(snapState({ throwInfo: null, result: { kind: "run", yards: 4, t: 3 }, hardCounts: 1 }));
  assert.equal(run.kind, "other");
  assert.deepEqual([run.tempo, run.away, run.sack, run.depth], [null, null, null, null]);
  assert.equal(run.cadence, 1);
  const delay = observe.observeSnap(snapState({ throwInfo: null, result: { kind: "delay", yards: -5, t: 0 } }));
  assert.ok(Object.entries(delay).every(([k, v]) => k === "kind" || v === null || (k === "expect" && !Object.keys(v).length)), JSON.stringify(delay));
});

// ---------------------------------------------------------------- profile

test("a profile tallies chances and what he did with them", async () => {
  const { observe, profile, traits } = await load();
  const obs = [snapState({ throwInfo: throwTo("o_X") }), snapState({ throwInfo: throwTo("o_RB") }), snapState({ throwInfo: null, result: { kind: "sack", yards: -6, t: 2.9 } })].map(observe.observeSnap);
  const p = profile.tallySnaps(obs);
  assert.equal(p.snaps, 3);
  const tally = (k) => [p.traits[k].n, p.traits[k].sum];
  assert.deepEqual(tally("depth"), [2, 1]);
  assert.deepEqual(tally("checkdown"), [2, 1]);
  assert.deepEqual(tally("sack"), [1, 1]);
  assert.deepEqual(tally("away"), [3, 0]);
  // Beside each tally, what was expected of those same chances: the snap's own where it has one, the trait's middle otherwise.
  assert.ok(Math.abs(p.traits.depth.exp - (obs[0].expect.depth + obs[1].expect.depth)) < 1e-9);
  assert.ok(Math.abs(p.traits.away.exp - obs.reduce((a, o) => a + o.expect.away, 0)) < 1e-9);
  assert.ok(Math.abs(p.traits.sack.exp - traits.TRAITS.find((t) => t.key === "sack").mean) < 1e-9);
  assert.equal(p.facts.air.n, 2);
  assert.equal(p.facts.time.n, 3);
  assert.equal(p.facts.late.n, 3);
});

test("the running profile counts each Daily once and survives a reload", async () => {
  const { observe, profile } = await load();
  const day = [snapState({ throwInfo: throwTo("o_X") }), snapState()].map(observe.observeSnap);
  const store = memoryStorage();
  const p = profile.loadProfile(store);
  assert.equal(p.dailies, 0);
  assert.equal(profile.addDaily(p, profile.dayKeyFor("2026-12-10", "reid"), day), true);
  assert.equal(profile.addDaily(p, profile.dayKeyFor("2026-12-10", "reid"), day), false, "a replay doesn't count");
  assert.equal(profile.addDaily(p, profile.dayKeyFor("2026-12-11", "reid"), day), true);
  assert.equal(profile.addDaily(p, profile.dayKeyFor("2026-12-11", "mcvay"), day), true, "another playbook's Daily is a different five");
  assert.equal(p.dailies, 3);
  assert.equal(p.snaps, 6);
  assert.deepEqual([p.traits.depth.n, p.traits.depth.sum], [6, 3 + 3 * observe.observeSnap(snapState()).depth]);
  assert.ok(profile.saveProfile(store, p));
  assert.deepEqual(profile.loadProfile(store), p);
});

test("a missing, damaged or blocked save starts a clean profile instead of breaking the summary", async () => {
  const { profile, traits } = await load();
  const empty = profile.emptyProfile();
  for (const bad of ["", "not json", "null", "[]", '{"v":99,"dailies":4}', '{"v":1,"traits":{"depth":{"n":"x","sum":null}},"days":[1,2]}']) {
    assert.deepEqual(profile.loadProfile(memoryStorage({ [profile.PROFILE_STORE]: bad })), empty, bad);
  }
  const blocked = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };
  assert.deepEqual(profile.loadProfile(blocked), empty);
  assert.equal(profile.saveProfile(blocked, empty), false);
  const partial = profile.loadProfile(memoryStorage({ [profile.PROFILE_STORE]: '{"v":1,"dailies":2,"snaps":10,"traits":{"depth":{"n":4,"sum":3},"sack":{"n":-1,"sum":5}},"days":{"a":1,"b":1}}' }));
  // A save from before expectations were kept is read against the trait's middle value.
  assert.deepEqual(partial.traits.depth, { n: 4, sum: 3, exp: 4 * traits.TRAITS.find((t) => t.key === "depth").mean });
  assert.deepEqual(partial.traits.sack, { n: 0, sum: 0, exp: 0 });
  assert.equal(partial.dailies, 2);
  const kept = profile.loadProfile(memoryStorage({ [profile.PROFILE_STORE]: '{"v":1,"dailies":1,"snaps":5,"traits":{"depth":{"n":4,"sum":3,"exp":2.5}},"days":{"a":1}}' }));
  assert.equal(kept.traits.depth.exp, 2.5);
});

// ---------------------------------------------------------------- NFL data

test("the NFL table holds names and public on-field statistics only, with sources and licenses beside it", async () => {
  const { nfl, traits } = await load();
  const allowed = ["name", "dropbacks", "attempts", "airYards", "deepPct", "timeToThrow", "sackPct", "pressureSackPct", "checkdownPct", "throwawayPct", "riskPct", "intPct", "blitzQuickPct", "offsidesPer100"];
  assert.ok(nfl.NFL_QBS.length >= 25, `${nfl.NFL_QBS.length} quarterbacks`);
  assert.equal(new Set(nfl.NFL_QBS.map((q) => q.name)).size, nfl.NFL_QBS.length);
  for (const q of nfl.NFL_QBS) {
    assert.deepEqual(Object.keys(q), allowed, q.name);
    assert.match(q.name, /^[A-Z][A-Za-z.'-]+( [A-Z][A-Za-z.'-]+)+$/);
    assert.ok(q.dropbacks >= nfl.NFL_MIN_DROPBACKS);
    for (const k of allowed.slice(1)) assert.ok(typeof q[k] === "number" && Number.isFinite(q[k]) && q[k] >= 0, `${q.name} ${k}`);
    assert.ok(q.airYards > 3 && q.airYards < 14 && q.timeToThrow > 2 && q.timeToThrow < 3.6, q.name);
  }
  for (const t of traits.MATCH_TRAITS) assert.ok(allowed.includes(t.stat), t.stat);
  assert.ok(nfl.NFL_SOURCES.length >= 3);
  for (const s of nfl.NFL_SOURCES) {
    assert.match(s.url, /^https:\/\/github\.com\/nflverse\//);
    assert.match(s.license, /^CC BY(-SA)? 4\.0$/);
    assert.match(s.licenseUrl, /^https:\/\/creativecommons\.org\/licenses\//);
    assert.ok(s.attribution);
  }
  assert.match(nfl.NFL_CREDIT, /nflverse/);
  assert.match(nfl.NFL_CREDIT, /FTN Data via nflverse/);
  assert.match(nfl.NFL_CREDIT, /CC BY-SA 4\.0/);
  const dir = path.join(QB, "js", "comparison");
  const notes = fs.readFileSync(path.join(dir, "SOURCES.md"), "utf8");
  for (const s of nfl.NFL_SOURCES) assert.ok(notes.includes(s.url) && notes.includes(s.license), s.name);
  for (const k of allowed) assert.ok(notes.includes(`\`${k}\``), `SOURCES.md defines ${k}`);
  const data = fs.readFileSync(path.join(dir, "nfl-qbs.js"), "utf8");
  assert.ok(!/https?:\/\/(?!github\.com\/nflverse\/|creativecommons\.org\/)/.test(data), "no links beyond the sources and licenses (no photos or logos)");
  assert.ok(!/headshot|logo|birth|college|team/i.test(data));
});

// ---------------------------------------------------------------- matching

const slots = (traits, values) => ({ traits: Object.fromEntries(traits.TRAITS.map((t) => [t.key, values[t.key] || { n: 0, sum: 0 }])), facts: {} });

test("quarterbacks are scored against each other: every trait averages zero", async () => {
  const { match, nfl, traits } = await load();
  for (const t of traits.MATCH_TRAITS) {
    const zs = nfl.NFL_QBS.map((q) => match.quarterbackScores(q)[t.key]);
    const mean = zs.reduce((a, b) => a + b, 0) / zs.length;
    assert.ok(Math.abs(mean) < 0.1, `${t.key} mean ${mean}`);
    assert.ok(Math.max(...zs) > 1 && Math.min(...zs) < -1, `${t.key} has a spread`);
    assert.ok(zs.every((z) => Math.abs(z) <= traits.Z_LIMIT));
  }
});

test("a small sample only leans; the same rate over more chances counts for more", async () => {
  const { match, traits } = await load();
  const score = (n, sum) => match.traitScores(slots(traits, { sack: { n, sum } })).find((s) => s.key === "sack");
  const none = score(0, 0);
  const one = score(1, 1);
  const many = score(12, 12);
  assert.equal(none.score, 0);
  assert.ok(one.score > 0.5 && one.score < many.score, `${one.score} vs ${many.score}`);
  assert.equal(many.score, traits.Z_LIMIT);
  assert.ok(none.confidence < one.confidence && one.confidence < many.confidence && many.confidence < 1);
  assert.ok(score(4, 0).score < 0 && score(40, 0).score < score(4, 0).score, "never taking the sack leans the other way");
});

test("the same tally leans differently against a different expectation", async () => {
  const { match, traits } = await load();
  const score = (exp) => match.traitScores(slots(traits, { depth: { n: 20, sum: 12, exp } })).find((s) => s.key === "depth").score;
  const depth = traits.TRAITS.find((t) => t.key === "depth");
  assert.ok(score(8) > 0.5, "deeper than those snaps called for");
  assert.ok(Math.abs(score(12)) < 1e-9, "exactly what was expected of those snaps");
  assert.ok(score(15) < -0.5, "shallower than those snaps called for");
  // A tally saved without expectations is read against the trait's middle value.
  assert.equal(match.traitScores(slots(traits, { depth: { n: 20, sum: 12 } })).find((s) => s.key === "depth").score, score(20 * depth.mean));
});

// A profile that mirrors a quarterback: each trait at his place on the scale.
function mirror(traits, match, qb, n = 400) {
  const z = match.quarterbackScores(qb);
  const values = {};
  for (const t of traits.MATCH_TRAITS) values[t.key] = { n, sum: n * Math.max(0, t.mean + z[t.key] * t.spread) };
  return slots(traits, values);
}

test("a long profile that mirrors a quarterback's tendencies finds that quarterback", async () => {
  const { match, nfl, traits } = await load();
  let hits = 0;
  for (const qb of nfl.NFL_QBS) {
    const r = match.compareProfile(mirror(traits, match, qb));
    assert.ok(r && r.next.length === 2 && !r.next.includes(r.name));
    if (r.name === qb.name) hits += 1;
  }
  // Rates can't go below zero, so a few quarterbacks at the bottom of a trait can't be mirrored exactly.
  assert.ok(hits >= nfl.NFL_QBS.length * 0.85, `${hits}/${nfl.NFL_QBS.length} found`);
});

test("the match follows the tendencies, and the reason names ones they share", async () => {
  const { match, nfl, traits } = await load();
  const z = (name) => match.quarterbackScores(nfl.NFL_QBS.find((q) => q.name === name));
  const bomber = match.compareProfile(slots(traits, { depth: { n: 40, sum: 34 }, tempo: { n: 50, sum: 42 }, checkdown: { n: 30, sum: 0 }, risk: { n: 40, sum: 12 } }));
  assert.ok(z(bomber.name).depth > 0.5 && z(bomber.name).tempo > 0, `${bomber.name} throws deep and holds it`);
  const dinker = match.compareProfile(slots(traits, { depth: { n: 40, sum: 6 }, tempo: { n: 50, sum: 5 }, checkdown: { n: 30, sum: 12 }, risk: { n: 40, sum: 1 } }));
  assert.ok(z(dinker.name).depth < -0.5 && z(dinker.name).tempo < 0, `${dinker.name} throws short and fast`);
  assert.notEqual(bomber.name, dinker.name);
  for (const r of [bomber, dinker]) {
    assert.ok(r.reasons.length >= 1 && r.reasons.length <= 2);
    for (const reason of r.reasons) {
      const row = r.traits.find((t) => t.key === reason.key);
      assert.equal(Math.sign(row.you), Math.sign(row.qb), `${r.name} ${reason.key}`);
      assert.equal(reason.side, row.you > 0 ? "more" : "less");
      assert.ok(r.why.includes(reason.text));
    }
    assert.ok(r.why.startsWith(`Like ${match.lastName(r.name)}, you `));
  }
  assert.match(bomber.why, /pushed the ball downfield|held the ball/);
});

test("the breakdown shows every trait; kills and audibles are tracked but never matched", async () => {
  const { match, traits } = await load();
  const base = { depth: { n: 10, sum: 5 }, tempo: { n: 10, sum: 4 } };
  const a = match.compareProfile(slots(traits, { ...base, checks: { n: 50, sum: 0 } }));
  const b = match.compareProfile(slots(traits, { ...base, checks: { n: 50, sum: 50 } }));
  assert.equal(a.name, b.name);
  assert.equal(a.distance, b.distance);
  assert.deepEqual(a.traits.map((t) => t.key), traits.TRAIT_KEYS);
  const checks = b.traits.find((t) => t.key === "checks");
  assert.deepEqual([checks.qb, checks.stat], [null, null]);
  assert.ok(checks.you > 2);
  for (const t of a.traits.filter((x) => x.key !== "checks")) assert.ok(typeof t.qb === "number" && typeof t.stat === "number", t.key);
});

test("a flat profile lands on an all-around quarterback; no dropbacks, no comparison", async () => {
  const { match, traits, nfl } = await load();
  const flat = match.compareProfile(slots(traits, Object.fromEntries(traits.MATCH_TRAITS.map((t) => [t.key, { n: 200, sum: 200 * t.mean }]))));
  const z = match.quarterbackScores(nfl.NFL_QBS.find((q) => q.name === flat.name));
  assert.ok(Object.values(z).every((v) => Math.abs(v) < 1.2), `${flat.name} ${JSON.stringify(z)}`);
  assert.match(flat.why, /balanced/);
  assert.equal(match.compareProfile(slots(traits, {})), null);
  assert.equal(match.compareProfile(slots(traits, { cadence: { n: 5, sum: 1 }, checks: { n: 5, sum: 1 } })), null, "handoffs only");
  assert.equal(match.shareLine(null), "");
  assert.equal(match.shareLine(flat), `QB comp: ${flat.name}`);
  assert.equal(match.lastName("Michael Penix Jr."), "Penix");
});

// ---------------------------------------------------------------- the real game

const snapIt = (m, s) => {
  m.engine.command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap" && !m.engine.readyToSnap(s); i++) m.engine.step(s);
  for (let i = 0; i < 4 && s.phase === "presnap"; i++) m.engine.command(s, { type: "hut" });
};
const routeTop = (s, id) => Math.max(...s.byId[id].route.pts.map((p) => p.y - s.los));
const checkdownBack = (s) => s.offense.find((p) => (p.pos === "RB" || p.pos === "FB") && p.route && !p.route.block && p.status !== "blocking");

// Scripted quarterbacks: each returns the receiver to throw to once it's time.
const SCRIPTS = {
  // The answer key's read, at the answer key's time.
  onSchedule: (s) => {
    const best = s.analysis && s.analysis.reads[0];
    if (best) return s.t >= best.idealT ? best.id : null;
    return s.t >= s.beats[0] && s.reads[0] ? s.reads[0].id : null;
  },
  // The answer key's read, most of a second late.
  late: (s) => {
    const best = s.analysis && s.analysis.reads[0];
    if (best) return s.t >= best.idealT + 0.45 ? best.id : null;
    return s.t >= s.lastBeat + 0.45 && s.reads[0] ? s.reads[0].id : null;
  },
  // Always the deepest route, once it has had time to get there.
  bomber: (s) => (s.t >= s.lastBeat && s.reads.length ? [...s.reads].sort((a, b) => routeTop(s, b.id) - routeTop(s, a.id))[0].id : null),
  // The back whenever he's out, otherwise the shortest route.
  checker: (s) => {
    if (s.t < Math.max(s.beats[0], 1.4) || !s.reads.length) return null;
    const back = checkdownBack(s);
    return back ? back.id : [...s.reads].sort((a, b) => routeTop(s, a.id) - routeTop(s, b.id))[0].id;
  },
  // Any read, on any beat: the same pick for a given snap every time.
  coin: (s) => {
    if (!s.reads.length) return null;
    const seed = s.setup.seed >>> 0;
    return s.t >= s.beats[seed % s.beats.length] ? s.reads[(seed >>> 3) % s.reads.length].id : null;
  },
  // Never lets go of it.
  statue: () => null,
};

function playDaily(m, daily, script, storage) {
  const tend = m.tendencies.createTendencies(storage);
  const g = m.game.createGame("daily", m.knobs.KNOBS, { dateKey: daily.dateKey, playbook: daily.playbook, prebuilt: { scenarios: [...daily.scenarios], weather: daily.weather } });
  for (let guard = 0; !g.over && guard < 12; guard++) {
    const sc = m.game.nextScenario(g);
    const s = m.game.startSnap(g, sc);
    snapIt(m, s);
    let want = null;
    for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
      // A throw called before he has the snap is dropped, so it is called again, as a player would.
      if (s.phase === "live" && s.ball.state === "held" && !s.throwQueue) {
        want = want || script(s);
        if (want) m.engine.command(s, { type: "throw", id: want, throwType: m.engine.autoThrowType(s, s.byId[want]) });
      }
      m.engine.step(s);
    }
    if (s.result.kind === "delay") {
      g.scenarios[g.index] = m.game.replayScenario(sc);
      continue;
    }
    tend.observe(m.game.recordSnap(g, sc, s), s);
    if (g.over) tend.finishDaily(g);
  }
  return { g, report: tend.report(g) };
}

// Three days of every playbook's Daily, built once for the tests below.
const BOOKS = ["shanahan", "mcvay", "mccarthy", "reid", "johnson"];
let dailiesCache = null;
function realDailies(m) {
  if (!dailiesCache) {
    dailiesCache = [];
    for (const dateKey of ["2026-12-10", "2026-12-11", "2026-12-12"]) {
      for (const playbook of BOOKS) {
        const g = m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook });
        dailiesCache.push({ dateKey, playbook, scenarios: g.scenarios, weather: g.weather });
      }
    }
  }
  return dailiesCache;
}

test("scripted quarterbacks playing real Dailies land where their style says", async () => {
  const m = await load();
  const dailies = realDailies(m);
  const out = {};
  for (const name of ["onSchedule", "bomber", "checker", "statue"]) {
    const storage = memoryStorage();
    let last = null;
    const seen = { depth: 0, sack: 0, checkdown: 0, hot: 0, tempo: 0 };
    for (const d of dailies) {
      last = playDaily(m, d, SCRIPTS[name], storage);
      for (const snap of last.g.snaps) for (const k of Object.keys(seen)) if (snap.tendency[k] !== null) seen[k] += 1;
      assert.equal(last.report.counted, true);
    }
    const r = last.report;
    assert.equal(r.dailies, dailies.length);
    assert.equal(r.runningProfile.snaps, dailies.length * 5);
    out[name] = { name: r.running.name, seen, score: Object.fromEntries(r.running.traits.map((t) => [t.key, t.you])), qb: Object.fromEntries(r.running.traits.map((t) => [t.key, t.qb])) };
  }
  const note = JSON.stringify(out, null, 1);
  // The observer reads the engine's own state: every kind of chance shows up in real snaps.
  for (const k of ["depth", "sack", "checkdown", "hot", "tempo"]) assert.ok(out.onSchedule.seen[k] > 0 || out.checker.seen[k] > 0, `no ${k} chances seen\n${note}`);
  // Playing the answer key on time is the middle of the scale on depth, time and risk, and beats the blitz.
  for (const k of ["depth", "tempo", "risk"]) assert.ok(Math.abs(out.onSchedule.score[k]) < 1.3, `onSchedule ${k}\n${note}`);
  assert.ok(out.onSchedule.score.hot > 0, `onSchedule hot\n${note}`);
  assert.ok(out.bomber.score.depth > 1.5 && out.bomber.qb.depth > 0.4, `bomber\n${note}`);
  assert.ok(out.checker.score.checkdown > 1.5 && out.checker.score.depth < -1 && out.checker.qb.checkdown > 0.4, `checker\n${note}`);
  assert.ok(out.statue.score.sack > 1.5 && out.statue.score.tempo > 1.5 && out.statue.qb.sack > 0.4, `statue\n${note}`);
  // The deep thrower and the one who never throws can both end up on a quarterback who does both.
  assert.equal(new Set([out.onSchedule.name, out.bomber.name, out.checker.name]).size, 3, `three styles, three quarterbacks\n${note}`);
  assert.ok(![out.onSchedule.name, out.checker.name].includes(out.statue.name), `the statue is his own quarterback\n${note}`);
});

// Every man the snap offers (the numbered reads and the checkdown back),
// thrown in turn at his own time, all into one profile: a quarterback with no
// leanings at all, without the luck of which man he happened to pick.
function everyMan(m, dailies) {
  const p = m.profile.emptyProfile();
  for (const daily of dailies) {
    const g = m.game.createGame("daily", m.knobs.KNOBS, { dateKey: daily.dateKey, playbook: daily.playbook, prebuilt: { scenarios: [...daily.scenarios], weather: daily.weather } });
    for (const sc of daily.scenarios) {
      const probe = m.game.startSnap(g, sc);
      const back = checkdownBack(probe);
      const men = [...new Set([...probe.reads.map((r) => r.id), ...(back ? [back.id] : [])])];
      for (const id of men) {
        const s = m.game.startSnap(g, sc);
        snapIt(m, s);
        const read = s.analysis ? s.analysis.reads.find((r) => r.id === id) : null;
        const when = read ? read.idealT : s.lastBeat;
        for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
          if (s.phase === "live" && s.ball.state === "held" && !s.throwQueue && s.t >= when) m.engine.command(s, { type: "throw", id, throwType: m.engine.autoThrowType(s, s.byId[id]) });
          m.engine.step(s);
        }
        if (s.result.kind !== "delay") m.profile.addObservation(p, m.observe.observeSnap(s));
      }
    }
  }
  return p;
}

test("the playbook doesn't decide the match: no leanings reads as none in all five, and styles differ within each", async () => {
  const m = await load();
  const dailies = realDailies(m);
  const styles = Object.keys(SCRIPTS);
  const keys = m.traits.MATCH_TRAITS.map((t) => t.key);
  const weight = Object.fromEntries(m.traits.MATCH_TRAITS.map((t) => [t.key, t.weight]));
  const gap = (a, b) => Math.sqrt(keys.reduce((sum, k) => sum + weight[k] * (a[k] - b[k]) ** 2, 0) / keys.reduce((sum, k) => sum + weight[k], 0));
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const qbScores = (name) => m.match.quarterbackScores(m.nfl.NFL_QBS.find((q) => q.name === name));
  const scoresOf = (profile) => Object.fromEntries(m.match.traitScores(profile).map((t) => [t.key, t.score]));

  // Each style plays each playbook's three Dailies into its own profile.
  const run = {};
  const todays = [];
  for (const style of styles) {
    run[style] = {};
    for (const book of BOOKS) {
      const storage = memoryStorage();
      let last = null;
      for (const d of dailies.filter((x) => x.playbook === book)) {
        last = playDaily(m, d, SCRIPTS[style], storage);
        todays.push({ day: `${d.dateKey}:${book}`, name: last.report.today.name });
      }
      run[style][book] = { name: last.report.running.name, score: scoresOf(last.report.runningProfile) };
    }
  }
  const even = Object.fromEntries(BOOKS.map((book) => [book, scoresOf(everyMan(m, dailies.filter((x) => x.playbook === book)))]));
  const show = (score) => keys.map((k) => score[k].toFixed(1)).join(" ");
  const note = JSON.stringify({ everyMan: Object.fromEntries(BOOKS.map((b) => [b, show(even[b])])), ...Object.fromEntries(styles.map((s) => [s, Object.fromEntries(BOOKS.map((b) => [b, `${run[s][b].name} ${show(run[s][b].score)}`]))])) }, null, 1);

  // Throwing the answer on time, or every man in turn at his own time, is no
  // lean at all on where the ball goes or when: not deep, short, quick or
  // slow, and not fond of the checkdown, whichever book's snaps they were.
  // This holds by how each snap is measured, not by tuning, so it should
  // survive changes to the playbooks and the simulation.
  // (A snap without an answer key sets the answer thrower against every man, so he gets a little more room.)
  for (const book of BOOKS) {
    for (const [who, score, room] of [["onSchedule", run.onSchedule[book].score, 0.7], ["everyMan", even[book], 0.4]]) {
      for (const k of ["depth", "checkdown"]) assert.ok(Math.abs(score[k]) < room, `${who} ${k} in ${book}: ${score[k].toFixed(2)}\n${note}`);
      assert.ok(Math.abs(score.tempo) < 0.9, `${who} tempo in ${book}: ${score.tempo.toFixed(2)}\n${note}`);
    }
  }
  for (const who of ["onSchedule", "everyMan"]) {
    const tempos = BOOKS.map((b) => (who === "everyMan" ? even[b] : run[who][b].score).tempo);
    assert.ok(Math.max(...tempos) - Math.min(...tempos) < 0.6, `${who} tempo by book ${tempos.map((v) => v.toFixed(2))}\n${note}`);
  }

  // The same style in two books is far closer than two styles in one book,
  // in the profiles and in the quarterbacks they land on.
  const same = [];
  const sameQb = [];
  const other = [];
  const otherQb = [];
  for (const s of styles) for (let i = 0; i < BOOKS.length; i++) for (let j = i + 1; j < BOOKS.length; j++) {
    same.push(gap(run[s][BOOKS[i]].score, run[s][BOOKS[j]].score));
    sameQb.push(gap(qbScores(run[s][BOOKS[i]].name), qbScores(run[s][BOOKS[j]].name)));
  }
  for (const b of BOOKS) for (let i = 0; i < styles.length; i++) for (let j = i + 1; j < styles.length; j++) {
    other.push(gap(run[styles[i]][b].score, run[styles[j]][b].score));
    otherQb.push(gap(qbScores(run[styles[i]][b].name), qbScores(run[styles[j]][b].name)));
  }
  const summary = `profiles: same style across books ${mean(same).toFixed(2)}, different styles in a book ${mean(other).toFixed(2)}; quarterbacks: ${mean(sameQb).toFixed(2)}, ${mean(otherQb).toFixed(2)}`;
  assert.ok(mean(same) < 0.6 * mean(other), `${summary}\n${note}`);
  assert.ok(mean(sameQb) < 0.75 * mean(otherQb), `${summary}\n${note}`);
  for (const b of BOOKS) assert.ok(new Set(styles.map((s) => run[s][b].name)).size >= 4, `${b}: the six styles land on at least four quarterbacks\n${note}`);

  // One day's five snaps don't hand most players the same quarterback: on a
  // typical day no quarterback gets more than half the styles, and never all.
  const shares = [...new Set(todays.map((t) => t.day))].map((day) => {
    const names = todays.filter((t) => t.day === day).map((t) => t.name);
    const counts = names.reduce((c, n) => ((c[n] = (c[n] || 0) + 1), c), {});
    return { day, names, top: Math.max(...Object.values(counts)), distinct: Object.keys(counts).length };
  });
  assert.ok(mean(shares.map((x) => x.top)) <= styles.length / 2, `largest share by day ${shares.map((x) => x.top)}`);
  assert.ok(mean(shares.map((x) => x.distinct)) >= 4, `distinct quarterbacks by day ${shares.map((x) => x.distinct)}`);
  for (const x of shares) assert.ok(x.top < styles.length - 1 && x.distinct >= 3, `${x.day}: ${x.names.join(", ")}`);
  if (process.env.QB_COMPARISON_NOTE) console.log(`${summary}\nlargest share by day ${shares.map((x) => x.top)}; distinct by day ${shares.map((x) => x.distinct)}\n${note}`);
});

test("the game's hooks: each snap is noted, the Daily is added once, replays don't count, and it survives a reload", async () => {
  const m = await load();
  const [day] = realDailies(m);
  const storage = memoryStorage();
  const first = playDaily(m, day, SCRIPTS.onSchedule, storage);
  assert.equal(first.g.snaps.length, 5);
  assert.ok(first.g.snaps.every((s) => s.tendency && typeof s.tendency.kind === "string"));
  assert.equal(first.report.counted, true);
  assert.equal(first.report.replay, false);
  assert.equal(first.report.dailies, 1);
  assert.ok(first.report.today && first.report.running);
  assert.equal(first.report.today.name, first.report.running.name, "after one Daily the profile is that Daily");
  assert.equal(first.report.share, `QB comp: ${first.report.today.name}`);
  const saved = storage.getItem(m.profile.PROFILE_STORE);
  assert.ok(saved && JSON.parse(saved).days[`${day.dateKey}:${day.playbook}`]);

  const replay = playDaily(m, day, SCRIPTS.statue, storage);
  assert.equal(replay.report.counted, false);
  assert.equal(replay.report.replay, true);
  assert.equal(replay.report.dailies, 1);
  assert.equal(storage.getItem(m.profile.PROFILE_STORE), saved, "a replay leaves the saved profile alone");
  assert.equal(replay.report.running.name, first.report.running.name);
  assert.notEqual(replay.report.today.name, first.report.today.name, "today still shows how the replay went");

  // No storage at all (blocked cookies): the comparison still works for the session.
  const bare = playDaily(m, day, SCRIPTS.onSchedule, null);
  assert.equal(bare.report.counted, true);
  assert.ok(bare.report.today);
});

test("the summary screen is wired to the comparison", () => {
  const main = fs.readFileSync(path.join(QB, "js", "main.js"), "utf8");
  assert.match(main, /tendencies\.observe\(entry, app\.state\)/, "each recorded snap is observed");
  assert.match(main, /tendencies\.finishDaily\(app\.game\)/, "a finished Daily joins the profile");
  assert.match(main, /comparisonSection\(comp\)/, "the summary shows the comparison");
  assert.match(main, /comp\.share/, "the share text carries the comparison");
  const ui = fs.readFileSync(path.join(QB, "js", "ui", "comparison.js"), "utf8");
  assert.match(ui, /NFL_CREDIT/, "the data credit is shown with the comparison");
  assert.ok(fs.existsSync(path.join(QB, "comparison.css")));
  const css = fs.readFileSync(path.join(QB, "comparison.css"), "utf8");
  assert.ok(!/h\("img"|<img/.test(ui) && !/background-image|url\(/i.test(css), "names and numbers only: no images");
});
