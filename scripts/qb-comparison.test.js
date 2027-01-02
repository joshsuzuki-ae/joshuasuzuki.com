"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const QB = path.join(__dirname, "..", "qb");
const mod = (file) => import(pathToFileURL(path.join(QB, "js", file)).href);

async function load() {
  const names = ["comparison/observe.js", "comparison/profile.js", "comparison/match.js", "comparison/traits.js", "comparison/nfl-qbs.js", "app/tendencies.js", "sim/engine.js", "sim/game.js", "sim/knobs.js", "sim/rng.js", "sim/grading.js"];
  const [observe, profile, match, traits, nfl, tendencies, engine, game, knobs, rng, grading] = await Promise.all(names.map(mod));
  return { observe, profile, match, traits, nfl, tendencies, engine, game, knobs, rng, grading };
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

test("a press held for the ride on an RPO reads as one on the man's moment", async () => {
  const { observe } = await load();
  const rpo = { drop: { rpo: true, mesh: 0.95, ride: 1.2 }, beats: [0.8], lastBeat: 0.8, analysis: answerKey(["o_Z", 0.8], ["o_Y", 0.8]) };
  const at = (id, commandT) => observe.observeSnap(snapState({ ...rpo, throwInfo: throwTo(id, { t: 1.2, commandT }) }));
  for (const id of ["o_Z", "o_Y"]) {
    const on = at(id, 0.8);
    for (const t of [0.1, 0.6]) {
      const o = at(id, t);
      assert.deepEqual([o.off, o.tempo, o.right], [0, on.tempo, on.right], `${id} pressed at ${t}`);
    }
  }
  assert.equal(at("o_Z", 0.1).right, 1);
  assert.equal(at("o_Z", 1.5).off, 0.7, "a late press is still late");
});

test("tempo is the release against the man's own moment: on time is neither quick nor slow, and a sack counts as holding it", async () => {
  const { observe } = await load();
  // The dig is the read, at 1.65 s. The grade's on-time window runs from 0.4 s before it to 0.25 s after.
  const dig = { analysis: answerKey(["o_Z", 1.65], ["o_X", 2.1], ["o_Y", 1.2]) };
  const at = (commandT) => observe.observeSnap(snapState({ ...dig, throwInfo: throwTo("o_Z", { t: commandT + 0.05, commandT }) }));
  const onIt = at(1.65);
  assert.deepEqual([onIt.tempo, onIt.expect.tempo, onIt.off, onIt.right], [0.3, 0.3, 0, 1]);
  for (const t of [1.3, 1.53, 1.71, 1.9]) {
    const o = at(t);
    assert.equal(o.tempo, o.expect.tempo, `${t} s is inside the window: no lean`);
    assert.equal(o.right, 1);
    assert.equal(o.off, Math.round((t - 1.65) * 100) / 100, "the plain number is still how far off his moment it was");
  }
  // Outside the window only the part beyond it counts.
  const late = at(2.4);
  const early = at(1.05);
  assert.ok(Math.abs(late.tempo - late.expect.tempo - (2.4 - 1.9) / 1.5) < 0.002, `${late.tempo}`);
  assert.ok(Math.abs(early.tempo - early.expect.tempo - (1.05 - 1.25) / 1.5) < 0.002, `${early.tempo}`);
  assert.deepEqual([late.right, early.right, late.off, early.off], [0, 0, 0.75, -0.6]);
  // A sack is set against the answer's moment: he held it that much past the window.
  const sack = observe.observeSnap(snapState({ ...dig, throwInfo: null, result: { kind: "sack", yards: -7, t: 3.4 } }));
  assert.ok(sack.tempo > late.tempo && sack.tempo <= 1.6, `${sack.tempo}`);
  assert.deepEqual([sack.time, sack.off, sack.right, sack.sack], [3.4, 1.75, 0, 1]);
  assert.equal(onIt.time, 1.7);
  // One that got home before the window closed says nothing about him: no lean, and not a sack he took.
  const beaten = observe.observeSnap(snapState({ ...dig, throwInfo: null, result: { kind: "sack", yards: -7, t: 1.8 } }));
  assert.deepEqual([beaten.tempo - beaten.expect.tempo, beaten.sack], [0, null]);
  // With no answer key (a changed play) the nearest of the drop's beats is his moment.
  const changed = observe.observeSnap(snapState({ killed: true, throwInfo: throwTo("o_Z", { t: 2.2, commandT: 2.15 }) }));
  assert.deepEqual([changed.tempo, changed.expect.tempo, changed.off, changed.right], [0.6, 0.6, 0.05, null]);
  // How much one snap's timing can differ by luck is recorded with it.
  assert.ok(onIt.vary.tempo > 0.01 && onIt.vary.tempo < 0.1, `${onIt.vary.tempo}`);
  // A playbook that grades timing more tightly is still judged by the game's standard window:
  // the same throw is on time, and right, whichever book it was thrown in.
  const tightBook = (commandT) => observe.observeSnap({ ...snapState({ ...dig, throwInfo: throwTo("o_Z", { t: commandT + 0.05, commandT }) }), knobs: { rhythmWidth: 0.15 }, setup: { knobs: { rhythmWidth: 0.25 } } });
  assert.deepEqual([tightBook(1.85).right, tightBook(1.85).tempo - tightBook(1.85).expect.tempo, at(1.85).right], [1, 0, 1]);
  assert.equal(tightBook(1.95).right, 0);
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
  const dig = { analysis: answerKey(["o_Z", 1.65], ["o_X", 2.1], ["o_Y", 1.2]) };
  const held = observe.observeSnap(snapState({ ...dig, throwInfo: null, result: { kind: "sack", yards: -7, t: 2.9 } }));
  const turning = observe.observeSnap(snapState({ ...dig, coverageKey: "cover0", throwInfo: null, result: { kind: "sack", yards: -7, t: 2.9 }, throwQueue: { id: "o_Z", t0: 2.2 } }));
  assert.equal(held.sack, 1);
  assert.equal(turning.kind, "sack");
  assert.equal(turning.sack, null);
  assert.equal(turning.hot, null);
  assert.equal(turning.off, 0.55, "the decision was at 2.2, not at the sack");
  assert.ok(turning.tempo < held.tempo && turning.tempo > turning.expect.tempo);
  assert.equal(turning.away, 0);
  assert.equal(turning.right, 0, "the ball never came out");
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
  // On the answer's time is no lean whichever read it is, and neither is a tenth late.
  for (const o of onTime) {
    assert.equal(lean(o, "tempo"), 0);
    assert.equal(o.right, 1);
    assert.deepEqual([o.risk, o.expect.risk, o.away, o.expect.away], [0, 0, 0, 0], "nor is it a risk, or a throwaway passed up");
    assert.deepEqual([o.vary.depth, o.vary.tempo > 0], [0, true]);
  }
  const usual = observe.observeSnap(snapState({ analysis: keys.o_X, throwInfo: throwTo("o_X", { t: 2.25, commandT: 2.2 }) }));
  assert.equal(lean(usual, "tempo"), 0);
  const slow = observe.observeSnap(snapState({ analysis: keys.o_Y, throwInfo: throwTo("o_Y", { t: 2.15, commandT: 2.1 }) }));
  assert.ok(lean(slow, "tempo") > 0.3, "the stick thrown when the go would be is late");
  assert.equal(slow.right, 0);
});

test("the answer's read on time is never a risky throw; thrown late into a closed window it is", async () => {
  const { observe } = await load();
  const key = answerKey(["o_Z", 1.65, 0.35], ["o_X", 2.1], ["o_Y", 1.2]); // even when the answer itself was a tight one
  const tightAt = (commandT, result) => {
    const st = snapState({ analysis: key, throwInfo: throwTo("o_Z", { t: commandT + 0.3, commandT }), ...(result ? { result } : {}) });
    st.throwInfo.readSnapshot.find((x) => x.id === "o_Z").open = 0.2;
    return observe.observeSnap(st);
  };
  const onTime = tightAt(1.7);
  assert.deepEqual([onTime.risk, onTime.expect.risk, onTime.right], [0, 0, 1], "tight at the release, but it was the read, on time");
  const picked = tightAt(1.7, { kind: "int", t: 3 });
  assert.deepEqual([picked.risk, picked.expect.risk], [0, 0], "even a pick on the right read on time isn't a risk he chose");
  const late = tightAt(2.6);
  assert.deepEqual([late.risk, late.expect.risk, late.right], [1, 0, 0], "the same read thrown after its window is his risk");
  // Any other man who was covered still counts, against how covered the other men were.
  const other = snapState({ analysis: key, throwInfo: throwTo("o_X", { t: 2.15, commandT: 2.1 }) });
  other.throwInfo.readSnapshot.find((x) => x.id === "o_X").open = 0.2;
  const off = observe.observeSnap(other);
  assert.equal(off.risk, 1);
  assert.ok(off.expect.risk > 0 && off.expect.risk < 0.5, `${off.expect.risk}`);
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
      const picks = MEN.filter((id) => id !== answer).map((id) => {
        const st = snapState({ analysis: key, throwInfo: throwTo(id, { t: timeOf(id) + 0.15, commandT: timeOf(id) + 0.1 }) });
        st.throwInfo.readSnapshot.find((x) => x.id === (answer === "o_X" ? "o_Z" : "o_X")).open = 0.2; // one of the other men is covered
        return observe.observeSnap(st);
      });
      assert.equal(picks.reduce((n, o) => n + o.risk, 0), 1, "the throw to the covered man is the risky one");
      for (const k of ["depth", "checkdown", "tempo", "risk"]) assert.ok(Math.abs(average(picks.map((o) => lean(o, k)))) < 0.002, `${k}, answer ${answer}, back ${backTime}: ${picks.map((o) => lean(o, k).toFixed(3))}`);
      // And the answer itself, the same tenth late, leans nowhere either.
      const right = observe.observeSnap(snapState({ analysis: key, throwInfo: throwTo(answer, { t: times[answer] + 0.15, commandT: times[answer] + 0.1 }) }));
      for (const k of ["depth", "checkdown", "tempo"]) assert.ok(Math.abs(lean(right, k)) < 0.002, `${k} on the answer ${answer}`);
    }
  }
});

test("risk, hot throws and throwaways are expected by what the snap offered too", async () => {
  const { observe } = await load();
  // Risk on the answer is none; off it, it goes by how covered the other men were when the ball left.
  const open = answerKey(["o_Z", 1.65], ["o_X", 2.1], ["o_Y", 1.2]);
  const trapped = answerKey(["o_Z", 1.65], ["o_X", 2.1], ["o_Y", 1.2, 0.9, "T"]);
  const on = observe.observeSnap(snapState({ analysis: trapped }));
  assert.equal(on.expect.risk, 0);
  const off = (key, tightMen = []) => {
    const st = snapState({ analysis: key, throwInfo: throwTo("o_X", { t: 2.15, commandT: 2.1 }) });
    for (const x of st.throwInfo.readSnapshot) if (tightMen.includes(x.id)) x.open = 0.1;
    return observe.observeSnap(st);
  };
  const offOpen = off(open);
  assert.equal(offOpen.expect.risk, 0, "nobody else was covered");
  assert.ok(Math.abs(off(trapped).expect.risk - 1 / 3) < 0.002, "one of the three other men was the trap");
  assert.ok(Math.abs(off(open, ["o_X", "o_Y"]).expect.risk - 2 / 3) < 0.002, "two of the three were covered");
  const picky = answerKey(["o_Z", 1.65], ["o_X", 2.1], ["o_Y", 1.2]);
  picky.reads[1].int = 0.25;
  assert.ok(Math.abs(off(picky).expect.risk - 0.25 / 3) < 0.002, "an open man the answer key saw picked off a quarter of the time");
  // The same with no answer key, over every man.
  const tight = snapState({ killed: true });
  for (const x of tight.throwInfo.readSnapshot) if (x.id !== "o_Z") x.open = 0.1;
  assert.deepEqual([observe.observeSnap(tight).expect.risk, observe.observeSnap(snapState({ killed: true })).expect.risk], [0.75, 0]);

  // Hot: the answer nearly always beats the deadline; a man whose time comes after it doesn't.
  const blitz = { coverageKey: "cover0", analysis: answerKey(["o_Y", 1.2], ["o_Z", 1.65], ["o_X", 2.1]) };
  const hotOn = observe.observeSnap(snapState({ ...blitz, throwInfo: throwTo("o_Y", { t: 1.25, commandT: 1.2 }) }));
  const hotOff = observe.observeSnap(snapState({ ...blitz, throwInfo: throwTo("o_X", { t: 2.15, commandT: 2.1 }) }));
  const hotSack = observe.observeSnap(snapState({ ...blitz, throwInfo: null, result: { kind: "sack", yards: -8, t: 2.1 } }));
  assert.equal(hotOn.expect.hot, 1, "the answer on time is what the snap asked for: no knack for beating the blitz");
  assert.ok(hotOff.expect.hot < 0.2, `${hotOff.expect.hot}`);
  assert.ok(hotSack.expect.hot > 0.6 && hotSack.expect.hot < 1, "with nobody picked, the answer's usual chance is the mark");
  assert.deepEqual([hotOn.hot, hotOff.hot, hotSack.hot], [1, 0, 0]);
  // The same for the rush: the right read on time with the rush on him isn't a knack for escaping it.
  const rushedRight = observe.observeSnap(snapState({ analysis: blitz.analysis, throwInfo: throwTo("o_Y", { t: 1.25, commandT: 1.2, pressure: "hurried" }) }));
  const rushedOther = observe.observeSnap(snapState({ analysis: blitz.analysis, throwInfo: throwTo("o_Z", { t: 1.7, commandT: 1.65, pressure: "hurried" }) }));
  assert.deepEqual([rushedRight.sack, rushedRight.expect.sack, rushedOther.sack, rushedOther.expect.sack], [0, 0, 0, undefined]);
  // A sack is set against the answer's time as well.
  assert.equal(hotSack.expect.tempo, hotOn.expect.tempo);
  delete rushedRight.expect.sack;

  // Throwaways are expected with the rush on him, not from a clean pocket.
  const clean = observe.observeSnap(snapState());
  const rushed = observe.observeSnap(snapState({ throwInfo: throwTo("o_Z", { pressure: "hurried" }) }));
  assert.ok(rushed.expect.away > 5 * clean.expect.away);
  for (const o of [on, offOpen, hotOn, hotOff, hotSack, clean, rushed, rushedRight]) for (const [k, v] of Object.entries(o.expect)) assert.ok(v >= -0.5 && v <= 1.6 && o[k] !== null, `${k} ${v}`);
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
  assert.equal(observe.observeSnap(tight).risk, 1, "a covered man");
  const trap = answerKey(["o_Y", 1.2], ["o_Z", 1.65, 0.9, "T"], ["o_X", 2.1]);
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
  assert.ok(Object.entries(delay).every(([k, v]) => k === "kind" || v === null || ((k === "expect" || k === "vary") && !Object.keys(v).length)), JSON.stringify(delay));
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
  assert.equal(p.facts.off.n, 3);
  assert.deepEqual(p.facts.right, { n: 0, sum: 0 }, "no answer key on these snaps, so no right or wrong read");
  // And how much the measured traits could have differed by luck.
  assert.ok(Math.abs(p.traits.depth.var - (obs[0].vary.depth + obs[1].vary.depth)) < 1e-9 && p.traits.depth.var > 0);
  assert.ok(Math.abs(p.traits.tempo.var - obs.reduce((a, o) => a + o.vary.tempo, 0)) < 1e-9);
  assert.equal(p.traits.sack.var, 0);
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
  const depthTrait = traits.TRAITS.find((t) => t.key === "depth");
  assert.deepEqual(partial.traits.depth, { n: 4, sum: 3, exp: 4 * depthTrait.mean, var: 4 * depthTrait.noise });
  assert.deepEqual(partial.traits.sack, { n: 0, sum: 0, exp: 0, var: 0 });
  assert.equal(partial.dailies, 2);
  const kept = profile.loadProfile(memoryStorage({ [profile.PROFILE_STORE]: '{"v":1,"dailies":1,"snaps":5,"traits":{"depth":{"n":4,"sum":3,"exp":2.5}},"days":{"a":1}}' }));
  assert.equal(kept.traits.depth.exp, 2.5);
});

// ---------------------------------------------------------------- NFL data

test("the NFL table holds names and public on-field statistics only, with sources and licenses beside it", async () => {
  const { nfl, traits } = await load();
  const allowed = ["name", "dropbacks", "attempts", "epaPerDropback", "airYards", "deepPct", "timeToThrow", "sackPct", "pressureSackPct", "checkdownPct", "throwawayPct", "riskPct", "intPct", "blitzQuickPct", "offsidesPer100"];
  assert.ok(nfl.NFL_QBS.length >= 25, `${nfl.NFL_QBS.length} quarterbacks`);
  assert.equal(new Set(nfl.NFL_QBS.map((q) => q.name)).size, nfl.NFL_QBS.length);
  for (const q of nfl.NFL_QBS) {
    assert.deepEqual(Object.keys(q), allowed, q.name);
    assert.match(q.name, /^[A-Z][A-Za-z.'-]+( [A-Z][A-Za-z.'-]+)+$/);
    assert.ok(q.dropbacks >= nfl.NFL_MIN_DROPBACKS);
    // Every column is a count or a rate, except efficiency, which can be below zero.
    for (const k of allowed.slice(1)) assert.ok(typeof q[k] === "number" && Number.isFinite(q[k]) && (q[k] >= 0 || k === "epaPerDropback"), `${q.name} ${k}`);
    assert.ok(q.epaPerDropback > -0.5 && q.epaPerDropback < 0.5, `${q.name} ${q.epaPerDropback}`);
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

test("a habit is named only when it is clearly more than luck for the chances he had", async () => {
  const { match, traits } = await load();
  const clear = (key, slot) => match.traitScores(slots(traits, { [key]: slot })).find((s) => s.key === key).clear;
  // Counted traits: the chance of a count that far out, with no leaning.
  assert.equal(clear("sack", { n: 1, sum: 1 }), null, "one sack on one pressured dropback is one sack");
  assert.equal(clear("sack", { n: 3, sum: 2 }), null);
  assert.equal(clear("sack", { n: 2, sum: 2 }), "more");
  assert.equal(clear("sack", { n: 12, sum: 5 }), "more");
  assert.equal(clear("sack", { n: 5, sum: 0 }), null, "five clean getaways don't make a habit");
  assert.equal(clear("sack", { n: 40, sum: 0 }), "less");
  assert.equal(clear("away", { n: 5, sum: 1, exp: 0.2 }), null);
  assert.equal(clear("away", { n: 5, sum: 2, exp: 0.2 }), "more");
  assert.equal(clear("away", { n: 5, sum: 2, exp: 0.5 }), null, "twice with the rush on him most of the day isn't unusual");
  assert.equal(clear("risk", { n: 5, sum: 2, exp: 0.6 }), null);
  assert.equal(clear("risk", { n: 5, sum: 4, exp: 0.6 }), "more");
  assert.equal(clear("risk", { n: 5, sum: 1, exp: 0 }), null, "one, where none was expected, is still one");
  assert.equal(clear("hot", { n: 2, sum: 0, exp: 1.5 }), null);
  assert.equal(clear("hot", { n: 4, sum: 0, exp: 3 }), "less");
  assert.equal(clear("checkdown", { n: 3, sum: 3, exp: 0.6 }), "more");
  assert.equal(clear("checkdown", { n: 3, sum: 0, exp: 0.6 }), null);
  assert.equal(clear("cadence", { n: 4, sum: 0 }), null);
  // Measured traits: how far out against how much the snaps could differ by luck.
  assert.equal(clear("depth", { n: 5, sum: 3, exp: 3, var: 0 }), null, "five answers: nothing to lean");
  assert.equal(clear("depth", { n: 5, sum: 4.0, exp: 3.0, var: 0.3 }), null, "two deep picks off the read");
  assert.equal(clear("depth", { n: 5, sum: 5.0, exp: 3.0, var: 0.6 }), "more");
  assert.equal(clear("depth", { n: 5, sum: 1.0, exp: 3.0, var: 0.6 }), "less");
  assert.equal(clear("tempo", { n: 5, sum: 2.9, exp: 1.5, var: 0.45 }), null, "one held ball in five");
  assert.equal(clear("tempo", { n: 5, sum: 4.3, exp: 1.5, var: 0.45 }), "more");
  assert.equal(clear("tempo", { n: 5, sum: 1.38, exp: 1.5, var: 0.45 }), null, "a shade early on average is on time");
  // With chances piling up, a steady lean becomes clear.
  assert.equal(clear("tempo", { n: 60, sum: 32, exp: 18, var: 5.4 }), "more");
  assert.equal(clear("risk", { n: 200, sum: 60, exp: 30 }), "more");
  assert.equal(clear("risk", { n: 200, sum: 12, exp: 30 }), "less");
});

test("the sentence matches what he did: shared habits, his own, or none", async () => {
  const { match, nfl, traits } = await load();
  const z = (r) => match.quarterbackScores(nfl.NFL_QBS.find((q) => q.name === r.name));
  // A clear habit the matched quarterback shares: "Like him, you ...", in the direction it leans.
  const holder = match.compareProfile(slots(traits, { tempo: { n: 60, sum: 40, exp: 18, var: 5.4 }, sack: { n: 20, sum: 9 }, depth: { n: 40, sum: 20, exp: 20, var: 3 } }));
  assert.ok(holder.why.startsWith(`Like ${match.lastName(holder.name)}, you `), holder.why);
  assert.ok(holder.reasons.length >= 1 && holder.reasons.every((x) => x.side === "more" && z(holder)[x.key] > 0), JSON.stringify(holder.reasons));
  assert.ok(/held the ball|took sacks/.test(holder.why) && !/fast|got rid of it/.test(holder.why), holder.why);
  const quick = match.compareProfile(slots(traits, { tempo: { n: 60, sum: 6, exp: 18, var: 5.4 }, sack: { n: 60, sum: 0 }, depth: { n: 40, sum: 20, exp: 20, var: 3 } }));
  assert.ok(quick.reasons.length >= 1 && quick.reasons.every((x) => x.side === "less" && z(quick)[x.key] < 0), JSON.stringify(quick.reasons));
  assert.ok(/got the ball out fast|got rid of it/.test(quick.why) && !/held the ball|took sacks/.test(quick.why), quick.why);

  // The same leans on too few chances to tell from luck: nothing is claimed.
  const thin = match.compareProfile(slots(traits, { tempo: { n: 5, sum: 2.1, exp: 1.5, var: 0.45 }, sack: { n: 1, sum: 1 }, risk: { n: 5, sum: 1, exp: 0.5 } }));
  assert.deepEqual([thin.reasons, thin.habits], [[], []]);
  assert.equal(thin.why, `No habit stood out in these snaps, so the match comes from the little that separated you: ${match.lastName(thin.name)} is the closest.`);

  // A clear habit of his own that the closest quarterback doesn't share is still his, and said as his.
  const loner = slots(traits, { cadence: { n: 40, sum: 14 }, depth: { n: 40, sum: 20, exp: 20, var: 3 }, tempo: { n: 40, sum: 12, exp: 12, var: 3 } });
  const stats = Object.fromEntries(["airYards", "timeToThrow", "pressureSackPct", "checkdownPct", "throwawayPct", "riskPct", "blitzQuickPct"].map((k) => [k, 5]));
  // Three made-up quarterbacks: one in the middle who keeps a plain cadence, and two far off either side.
  const three = [{ name: "Plain Count", ...stats, offsidesPer100: 0.2 }, { name: "Far Deep", ...stats, airYards: 9, timeToThrow: 9, offsidesPer100: 0.6 }, { name: "Far Short", ...stats, airYards: 1, timeToThrow: 1, offsidesPer100: 0.2 }];
  const alone = match.compareProfile(loner, three);
  assert.equal(alone.name, "Plain Count");
  assert.deepEqual(alone.reasons, []);
  assert.deepEqual(alone.habits.map((x) => [x.key, x.side]), [["cadence", "more"]]);
  assert.equal(alone.why, "You worked the hard count. On everything else, Count is the closest.");
});

// Five snaps, each built for a different read, thrown `shift` seconds off the read's best moment.
function rightAnswers(observe, shift, change = {}, results = {}) {
  const day = [
    { answer: "o_X", key: answerKey(["o_X", 2.1], ["o_Z", 1.65], ["o_Y", 1.2]) },
    // The stick against a blitz.
    { answer: "o_Y", key: answerKey(["o_Y", 1.2], ["o_Z", 1.65], ["o_X", 2.1]), coverageKey: "cover0" },
    // A tight dig with the rush on him: the window had closed a little by the release.
    { answer: "o_Z", key: answerKey(["o_Z", 1.65, 0.45], ["o_X", 2.1], ["o_Y", 1.2]), open: 0.3, pressure: "muddy" },
    // The checkdown was the read.
    { answer: "o_RB", key: answerKey(["o_RB", 2.3], ["o_Z", 1.65], ["o_X", 2.1], ["o_Y", 1.2]) },
    // And a dig that was picked off anyway.
    { answer: "o_Z", key: answerKey(["o_Z", 1.65], ["o_X", 2.1], ["o_Y", 1.2]), open: 0.3, result: { kind: "int", t: 3 } },
  ];
  return day.map((snap, i) => {
    const { target = snap.answer, by = shift } = change[i] || {};
    const read = snap.key.reads.find((x) => x.id === target);
    const moment = (read ? read.idealT : 2.1) + by; // a back outside the progression goes after the last hitch
    const st = snapState({ analysis: snap.key, throwInfo: throwTo(target, { t: moment + 0.2, commandT: moment, pressure: snap.pressure || "clean" }), ...(snap.coverageKey ? { coverageKey: snap.coverageKey } : {}), ...(results[i] || snap.result ? { result: results[i] || snap.result } : {}) });
    if (snap.open) st.throwInfo.readSnapshot.find((x) => x.id === snap.answer).open = snap.open;
    return observe.observeSnap(st);
  });
}

// Where the matched quarterback ranks by efficiency: 0 the least efficient in the table, 1 the most.
const rankOf = (m, r) => m.match.quarterbackEfficiency(m.nfl.NFL_QBS.find((q) => q.name === r.name));
// "About as efficient": the band around the player's own mark, and one place in the ranking of slack.
const nearMark = (m, r, mark) => Math.abs(rankOf(m, r) - mark) <= 0.13 + 1 / (m.nfl.NFL_QBS.length - 1) + 1e-9;
const topFive = (nfl) => [...nfl.NFL_QBS].sort((a, b) => b.epaPerDropback - a.epaPerDropback).slice(0, 5).map((q) => q.name);

test("a perfect day: five right answers on time land on one of the league's most efficient quarterbacks, and name no habit", async () => {
  const m = await load();
  const { observe, profile, match, nfl } = m;
  // Every read thrown 0.12 s early, 0.06 s late and dead on time: all three are on time.
  for (const shift of [-0.12, 0.06, 0]) {
    const day = profile.tallySnaps(rightAnswers(observe, shift));
    const r = match.compareProfile(day);
    assert.ok(topFive(nfl).includes(r.name), `${r.name} is one of the five most efficient`);
    assert.equal(r.why, `You were on time to the right man on all 5 dropbacks, like ${match.lastName(r.name)}, one of the most efficient quarterbacks of ${nfl.NFL_SEASON}.`);
    assert.deepEqual([r.reasons, r.habits], [[], []]);
    assert.deepEqual([r.efficiency.n, r.efficiency.sum, r.efficiency.you, r.efficiency.decides, r.efficiency.top], [5, 5, 1, true, true]);
    assert.equal(r.efficiency.stat, nfl.NFL_QBS.find((q) => q.name === r.name).epaPerDropback);
    const row = Object.fromEntries(r.traits.map((t) => [t.key, t]));
    // A right answer is not deep or short, quick or slow, a checkdown habit, a risk or a throwaway passed up.
    for (const k of ["depth", "tempo", "checkdown", "risk", "away"]) assert.equal(row[k].you, 0, `${k} at ${shift}`);
    assert.deepEqual([row.risk.n, row.risk.sum], [5, 0], "none of the five counts as a risky throw, covered man and pick included");
    assert.deepEqual(day.facts.right, { n: 5, sum: 5 });
    assert.ok(Math.abs(day.facts.off.sum / day.facts.off.n - shift) < 1e-9, "and the time shown is the time measured");
    assert.ok(!/fast|held|tight|coverage|deep|short|checkdown|threw it away/.test(r.why), r.why);
    // It says what was measured, the read and the timing, and nothing about how the throws came out.
    assert.ok(!/on target|accura|complet|caught|catch/i.test(r.why), r.why);
  }
  // The right read on time isn't always caught: the same five decisions with three of them falling
  // incomplete (one picked) read exactly the same, because the sentence never claimed a completion.
  const caught = match.compareProfile(profile.tallySnaps(rightAnswers(observe, 0)));
  const dropped = rightAnswers(observe, 0, {}, { 0: { kind: "incomplete", why: "dropped", t: 3 }, 2: { kind: "incomplete", why: "overthrown", t: 3 } });
  const incomplete = match.compareProfile(profile.tallySnaps(dropped));
  assert.deepEqual([incomplete.name, incomplete.why], [caught.name, caught.why]);
  assert.equal(incomplete.why, `You were on time to the right man on all 5 dropbacks, like ${match.lastName(incomplete.name)}, one of the most efficient quarterbacks of ${nfl.NFL_SEASON}.`);
  // Day after day of it stays at the top. By then never using a hard count is a habit of its own,
  // and it follows the clean record instead of replacing it.
  const weeks = profile.emptyProfile();
  for (let d = 0; d < 12; d++) profile.addDaily(weeks, `day${d}`, rightAnswers(observe, 0.06));
  const long = match.compareProfile(weeks);
  assert.ok(topFive(nfl).includes(long.name), long.name);
  assert.deepEqual([...long.reasons, ...long.habits].map((x) => [x.key, x.side]), [["cadence", "less"]]);
  const also = long.reasons.length ? "Like him, you also kept the cadence plain." : "You also kept the cadence plain.";
  assert.equal(long.why, `You were on time to the right man on all 60 dropbacks, like ${match.lastName(long.name)}, one of the most efficient quarterbacks of ${nfl.NFL_SEASON}. ${also}`);
});

test("a near-perfect day: four of five lands just below the top, said as four of five, not as a habit", async () => {
  const m = await load();
  const { observe, profile, match, nfl } = m;
  const said = (change, shift = 0.06) => {
    const day = profile.tallySnaps(rightAnswers(observe, shift, change));
    return { day, r: match.compareProfile(day) };
  };
  const cases = {
    "the last read thrown well late, into the pick": { 4: { by: 0.8 } },
    "the go forced when the dig was the read": { 2: { target: "o_X" } },
    "the stick taken a beat early against the blitz": { 1: { by: -0.7 } },
    "the checkdown taken when the go was the read": { 0: { target: "o_RB" } },
  };
  for (const [what, change] of Object.entries(cases)) {
    const { day, r } = said(change);
    assert.deepEqual(day.facts.right, { n: 5, sum: 4 }, what);
    assert.ok(nearMark(m, r, 0.8), `${what}: ${r.name} ranks ${rankOf(m, r).toFixed(2)}`);
    const elite = topFive(nfl).includes(r.name) ? `, one of the most efficient quarterbacks of ${nfl.NFL_SEASON}` : "";
    assert.equal(r.why, `You were on time to the right man on 4 of 5 dropbacks, like ${match.lastName(r.name)}${elite}.`, what);
    assert.deepEqual([r.reasons, r.habits], [[], []], what);
  }
  // The miss still registers where it belongs: it just isn't a habit yet.
  const late = said({ 4: { by: 0.8 } });
  const row = Object.fromEntries(late.r.traits.map((t) => [t.key, t]));
  assert.ok(row.tempo.you > 0, "late is late");
  assert.deepEqual([row.risk.n, row.risk.sum], [5, 1], "and a pick thrown late is his risk");
  // The same misses day after day do become a habit: it is named in the direction it leans, and then it leads.
  const weeks = profile.emptyProfile();
  for (let d = 0; d < 12; d++) profile.addDaily(weeks, `day${d}`, rightAnswers(observe, 0.06, { 4: { by: 0.8 }, 0: { by: 0.9 } }));
  const habit = match.compareProfile(weeks);
  assert.ok([...habit.reasons, ...habit.habits].some((x) => x.key === "tempo" && x.side === "more"), habit.why);
  assert.ok(/held the ball/.test(habit.why) && !/fast/.test(habit.why), habit.why);
  assert.equal(habit.efficiency.decides, false);
  // A play changed at the line has no answer key. With the snap's grade, the right decision on time is the right read on time...
  const kill = snapState({ killed: true, throwInfo: throwTo("o_X", { t: 2.2, commandT: 2.15 }) });
  kill.throwInfo.readSnapshot.find((x) => x.id === "o_X").open = 0.3;
  const full = observe.observeSnap(kill, { checks: { decision: "right", timing: "on" } });
  assert.deepEqual([full.right, full.risk, full.expect.risk, full.depth - full.expect.depth, full.tempo - full.expect.tempo, full.expect.away], [1, 0, 0, 0, 0, 0]);
  const fullDay = profile.tallySnaps([...rightAnswers(observe, 0).slice(0, 4), full]);
  assert.match(match.compareProfile(fullDay).why, /^You were on time to the right man on all 5 dropbacks, like /);
  // ...anything less isn't, and counts as any other throw would...
  const part = observe.observeSnap(kill, { checks: { decision: "sound", timing: "on" } });
  assert.deepEqual([part.right, part.risk], [0, 1]);
  assert.ok(part.depth > part.expect.depth && part.expect.risk > 0);
  // ...and without the grade it isn't counted right or wrong.
  const killed = profile.tallySnaps([...rightAnswers(observe, 0).slice(0, 4), observe.observeSnap(kill)]);
  assert.deepEqual(killed.facts.right, { n: 4, sum: 4 });
  assert.match(match.compareProfile(killed).why, /^You were on time to the right man on all 4 dropbacks with an answer key, like /);
});

// Misses of every kind, so that none of them is a habit: one man too shallow, one too deep, one late, one early...
const MISSES = [{ target: "o_Z" }, { by: 0.5 }, { target: "o_X" }, { target: "o_Y" }, { by: -0.7 }];
const missing = (count) => Object.fromEntries(MISSES.slice(0, count).map((miss, i) => [i, miss]));

test("a poor day with no habit behind it lands on a less efficient quarterback, and says so kindly", async () => {
  const m = await load();
  const { observe, profile, match, nfl } = m;
  const none = profile.tallySnaps(rightAnswers(observe, 0.06, missing(5)));
  const r = match.compareProfile(none);
  assert.deepEqual(none.facts.right, { n: 5, sum: 0 });
  assert.deepEqual([r.reasons, r.habits], [[], []], "five different misses are not a habit");
  assert.ok(nearMark(m, r, 0), `${r.name} ranks ${rankOf(m, r).toFixed(2)}`);
  assert.deepEqual([r.efficiency.sum, r.efficiency.you, r.efficiency.decides, r.efficiency.top], [0, 0, true, false]);
  assert.equal(r.why, `Tough going more than a bad habit: the right read came out on time on none of 5 dropbacks, and nothing else leaned. By efficiency, that's closest to ${match.lastName(r.name)}'s ${nfl.NFL_SEASON}.`);
  assert.ok(!/worst|bad day|poor|sloppy|careless|least/.test(r.why), r.why);

  const one = match.compareProfile(profile.tallySnaps(rightAnswers(observe, 0.06, missing(4))));
  assert.ok(nearMark(m, one, 0.2), `${one.name} ranks ${rankOf(m, one).toFixed(2)}`);
  assert.equal(one.why, `Tough going more than a bad habit: the right read came out on time on 1 of 5 dropbacks, and nothing else leaned. By efficiency, that's closest to ${match.lastName(one.name)}'s ${nfl.NFL_SEASON}.`);

  // A middling day says neither.
  const three = match.compareProfile(profile.tallySnaps(rightAnswers(observe, 0.06, missing(2))));
  assert.ok(nearMark(m, three, 0.6), `${three.name} ranks ${rankOf(m, three).toFixed(2)}`);
  assert.equal(three.why, `You threw the right read on time on 3 of 5 dropbacks, and no habit stood out either way. By efficiency, that's closest to ${match.lastName(three.name)}'s ${nfl.NFL_SEASON}.`);
});

test("the cleaner he played, the more efficient the quarterback; a clear habit still leads", async () => {
  const m = await load();
  const { observe, profile, match, traits } = m;
  // No habit: each right read more moves the match up the efficiency ranking.
  const ranks = [0, 1, 2, 3, 4, 5].map((right) => {
    const r = match.compareProfile(profile.tallySnaps(rightAnswers(observe, 0.06, missing(5 - right))));
    assert.ok(nearMark(m, r, right / 5), `${right} of 5: ${r.name} ranks ${rankOf(m, r).toFixed(2)}`);
    assert.equal(r.efficiency.decides, true);
    return rankOf(m, r);
  });
  for (let k = 0; k + 2 < ranks.length; k++) assert.ok(ranks[k + 2] > ranks[k], `ranks by right reads: ${ranks.map((v) => v.toFixed(2))}`);
  assert.ok(ranks[5] > 0.85 && ranks[0] < 0.15, `${ranks.map((v) => v.toFixed(2))}`);
  // The same over a long profile, where the match is steadier still.
  const long = [0.1, 0.5, 0.9].map((rate) => rankOf(m, match.compareProfile({ ...slots(traits, { depth: { n: 150, sum: 75, exp: 75, var: 12 }, tempo: { n: 200, sum: 60, exp: 60, var: 12 } }), facts: { right: { n: 200, sum: 200 * rate } } })));
  assert.ok(long[0] < 0.3 && long[1] > 0.3 && long[1] < 0.7 && long[2] > 0.7, `${long.map((v) => v.toFixed(2))}`);

  // A clear habit leads: a quarterback who holds the ball and takes sacks is matched with one who does,
  // whether he was right often or seldom; efficiency only shifts which.
  const holder = (rate) => match.compareProfile({ ...slots(traits, { tempo: { n: 60, sum: 40, exp: 18, var: 5.4 }, sack: { n: 20, sum: 9 }, depth: { n: 40, sum: 20, exp: 20, var: 3 } }), facts: { right: { n: 60, sum: 60 * rate } } });
  const sharp = holder(0.9);
  const loose = holder(0.1);
  for (const r of [sharp, loose]) {
    const z = match.quarterbackScores(m.nfl.NFL_QBS.find((q) => q.name === r.name));
    assert.deepEqual([r.efficiency.judged, r.efficiency.decides], [true, false]);
    assert.ok(z.tempo > 0 && z.sack > 0, `${r.name} holds it and takes sacks too`);
    assert.ok(/held the ball/.test(r.why) && /took sacks/.test(r.why), r.why);
  }
  // The habit is named either way; a clean record is named first.
  assert.ok(loose.why.startsWith(`Like ${match.lastName(loose.name)}, you `), loose.why);
  assert.ok(sharp.why.startsWith(`You were on time to the right man on 54 of 60 dropbacks, like ${match.lastName(sharp.name)}`) && / Like him, you also /.test(sharp.why), sharp.why);
  assert.ok(rankOf(m, sharp) > rankOf(m, loose) + 0.3, `${sharp.name} ${rankOf(m, sharp).toFixed(2)} vs ${loose.name} ${rankOf(m, loose).toFixed(2)}`);
  // With no dropbacks judged (a profile saved before this was kept), habits alone decide, as before.
  const legacy = match.compareProfile(slots(traits, { tempo: { n: 60, sum: 40, exp: 18, var: 5.4 }, sack: { n: 20, sum: 9 } }));
  assert.deepEqual([legacy.efficiency.n, legacy.efficiency.you, legacy.efficiency.judged, legacy.efficiency.decides], [0, null, false, false]);
  assert.ok(legacy.why.startsWith(`Like ${match.lastName(legacy.name)}, you `), legacy.why);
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
  assert.equal(flat.why, `No habit stood out in these snaps, so the match comes from the little that separated you: ${match.lastName(flat.name)} is the closest.`);
  assert.deepEqual([flat.reasons, flat.habits], [[], []]);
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

// Three days of every playbook's Daily, built once for the tests below,
// several at a time on worker threads (scripts/qb-sim/daily-pool.mjs).
const BOOKS = ["shanahan", "mcvay", "mccarthy", "reid", "johnson"];
let dailiesCache = null;
function realDailies() {
  if (!dailiesCache) {
    const days = ["2026-12-10", "2026-12-11", "2026-12-12"].flatMap((dateKey) => BOOKS.map((playbook) => ({ dateKey, playbook })));
    dailiesCache = import(pathToFileURL(path.join(__dirname, "qb-sim", "daily-pool.mjs")).href).then((pool) => pool.buildDailies(days));
  }
  return dailiesCache;
}

test("scripted quarterbacks playing real Dailies land where their style says", async () => {
  const m = await load();
  const dailies = await realDailies();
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
  // Playing the answer key on time leans nowhere: not on depth, time or risk, and not on the rush or the blitz either.
  for (const k of ["depth", "tempo", "risk", "hot", "sack", "checkdown", "away"]) assert.ok(Math.abs(out.onSchedule.score[k]) < 0.5, `onSchedule ${k}\n${note}`);
  // (Against each other: where the answers themselves run deep, always throwing deep is less of a lean.)
  assert.ok(out.bomber.score.depth > out.checker.score.depth + 2 && out.bomber.score.depth > 0.5 && out.bomber.qb.depth > out.checker.qb.depth, `bomber\n${note}`);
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
      const thrown = [];
      for (const id of men) {
        const s = m.game.startSnap(g, sc);
        snapIt(m, s);
        const read = s.analysis ? s.analysis.reads.find((r) => r.id === id) : null;
        const when = read ? read.idealT : s.lastBeat;
        for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
          if (s.phase === "live" && s.ball.state === "held" && !s.throwQueue && s.t >= when) m.engine.command(s, { type: "throw", id, throwType: m.engine.autoThrowType(s, s.byId[id]) });
          m.engine.step(s);
        }
        if (s.throwInfo && s.throwInfo.targetId === id) thrown.push(m.observe.observeSnap(s));
      }
      // Only snaps on which every man got his throw: a sack before one man's time would leave the rest lopsided.
      if (thrown.length === men.length) for (const obs of thrown) m.profile.addObservation(p, obs);
    }
  }
  return p;
}

test("the playbook doesn't decide the match: no leanings reads as none in all five, and styles differ within each", async () => {
  const m = await load();
  const dailies = await realDailies();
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
      const keyed = m.profile.emptyProfile();
      for (const d of dailies.filter((x) => x.playbook === book)) {
        last = playDaily(m, d, SCRIPTS[style], storage);
        todays.push({ day: `${d.dateKey}:${book}`, name: last.report.today.name });
        // The snaps that had an answer key to throw (on the rest "the answer" is only the first read).
        for (const snap of last.g.snaps) if (snap.scenario.analysis && snap.scenario.analysis.reads.length) m.profile.addObservation(keyed, snap.tendency);
      }
      run[style][book] = { name: last.report.running.name, score: scoresOf(last.report.runningProfile), keyed: scoresOf(keyed) };
      run[style][book].right = last.report.runningProfile.facts.right;
      run[style][book].rank = rankOf(m, last.report.running);
    }
  }
  // Efficiency doesn't depend on the book either: the answer on time is right in every one of them
  // (timing-first books included), and lands near the top of the efficiency ranking in each.
  for (const book of BOOKS) {
    const { right, rank, name } = run.onSchedule[book];
    assert.ok(right.n >= 14 && right.sum >= 0.85 * right.n, `onSchedule in ${book}: right on ${right.sum} of ${right.n}`);
    assert.ok(rank >= 0.7, `onSchedule in ${book}: ${name} ranks ${rank.toFixed(2)}`);
    assert.ok(run.statue[book].right.sum === 0 && run.statue[book].rank <= 0.3, `statue in ${book}: ${run.statue[book].name} ranks ${run.statue[book].rank.toFixed(2)}`);
  }
  const even = Object.fromEntries(BOOKS.map((book) => [book, scoresOf(everyMan(m, dailies.filter((x) => x.playbook === book)))]));
  const show = (score) => keys.map((k) => score[k].toFixed(1)).join(" ");
  const note = JSON.stringify({ everyMan: Object.fromEntries(BOOKS.map((b) => [b, show(even[b])])), ...Object.fromEntries(styles.map((s) => [s, Object.fromEntries(BOOKS.map((b) => [b, `${run[s][b].name} ${show(run[s][b].score)}`]))])) }, null, 1);

  // Throwing the answer on time, or every man in turn at his own time, is no
  // lean at all on where the ball goes or when: not deep, short, quick or
  // slow, and not fond of the checkdown, whichever book's snaps they were.
  // This holds by how each snap is measured, not by tuning, so it should
  // survive changes to the playbooks and the simulation.
  for (const book of BOOKS) {
    for (const [who, score] of [["onSchedule", run.onSchedule[book].keyed], ["everyMan", even[book]]]) {
      for (const k of ["depth", "checkdown"]) assert.ok(Math.abs(score[k]) < 0.4, `${who} ${k} in ${book}: ${score[k].toFixed(2)}\n${note}`);
      assert.ok(Math.abs(score.tempo) < 0.9, `${who} tempo in ${book}: ${score.tempo.toFixed(2)}\n${note}`);
    }
  }
  for (const who of ["onSchedule", "everyMan"]) {
    const tempos = BOOKS.map((b) => (who === "everyMan" ? even[b] : run[who][b].keyed).tempo);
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

test("a covered man is the card's covered man: the film room's word where the card has one, the picture's word at his depth otherwise", async () => {
  const { observe, grading } = await load();
  const key = answerKey(["o_Y", 1.2], ["o_Z", 1.65], ["o_X", 2.1]);
  const at = (open, depth, film) => {
    const st = snapState({ analysis: key });
    Object.assign(st.throwInfo.readSnapshot.find((x) => x.id === "o_Z"), { open, depth });
    return observe.observeSnap(st, film ? { checks: {}, film } : null);
  };
  const row = (word) => [{ id: "o_Z", label: "Z", word, fill: 0.5, thrown: true }];
  // The card's word for the man thrown to decides, whatever the picture said.
  assert.equal(at(1.2, 12, row("covered")).risk, 1, "open in the picture, but the card calls him covered (the key's throws there are rarely caught)");
  assert.equal(at(0.1, 12, row("tight")).risk, 0, "covered in the picture, but the card calls him tight");
  assert.equal(at(0.1, 12, row("open")).risk, 0);
  // With no card (or a man the film room doesn't list), the picture's word at his depth.
  // (The cuts are read from the card's bands, so a refit of those moves these cases with them.)
  const [short, middle, deep] = grading.FILM_BANDS.map((b) => b.cuts[2]);
  const depths = [grading.FILM_BANDS[0].under / 2, (grading.FILM_BANDS[0].under + grading.FILM_BANDS[1].under) / 2, grading.FILM_BANDS[1].under + 2];
  [short, middle, deep].forEach((cut, i) => assert.deepEqual([at(cut - 0.01, depths[i]).risk, at(cut, depths[i]).risk], [1, 0], `${depths[i]} yards downfield: covered under ${cut}`));
  // One picture that two bands read differently: covered in the stricter band only.
  const between = (a, b) => (a === b ? null : (a + b) / 2);
  const cuts = [short, middle, deep];
  for (const [i, j] of [[0, 1], [1, 2], [0, 2]]) {
    const open = between(cuts[i], cuts[j]);
    if (open !== null) assert.deepEqual([at(open, depths[i]).risk, at(open, depths[j]).risk], [cuts[i] > cuts[j] ? 1 : 0, cuts[j] > cuts[i] ? 1 : 0], `${open} at ${depths[i]} and at ${depths[j]} yards`);
  }
  assert.deepEqual([at(middle - 0.01, undefined).risk, at(middle, undefined).risk], [1, 0], "a depth that isn't known reads as the middle band");
  // What the snap expected of the other men uses the same words.
  const others = (rows, film) => {
    const st = snapState({ analysis: key, throwInfo: throwTo("o_X", { t: 2.15, commandT: 2.1 }) });
    for (const [id, open, depth] of rows) Object.assign(st.throwInfo.readSnapshot.find((x) => x.id === id), { open, depth });
    return observe.observeSnap(st, film ? { checks: {}, film } : null).expect.risk;
  };
  const shortTight = short < middle ? between(short, middle) : short;
  const deepCovered = deep > middle ? between(middle, deep) : deep - 0.01;
  assert.equal(others([["o_Z", shortTight, depths[0]], ["o_RB", shortTight, depths[0] - 1]]), 0, `short men at ${shortTight} are tight, not covered`);
  assert.ok(Math.abs(others([["o_Z", deepCovered, depths[2]]]) - 1 / 3) < 0.002, `a deep man at ${deepCovered} is covered: one of the three other men`);
  assert.ok(Math.abs(others([["o_Z", deepCovered, depths[2]]], [{ id: "o_Z", label: "Z", word: "tight", fill: 0.3, thrown: false }])) < 0.002, "the film room's word for a man it lists stands");
  assert.ok(Math.abs(others([], [{ id: "o_X", label: "X", word: "covered", fill: 0.1, thrown: true }]) - 1 / 3) < 0.002, "and the man thrown to counts among them by the card's word for him");
});

test("real Dailies: off the answer, a throw is into coverage exactly when its card calls the man covered", async () => {
  const m = await load();
  let checked = 0;
  const seen = { covered: 0, other: 0 };
  for (const d of await realDailies()) {
    for (const style of ["bomber", "checker", "coin", "late"]) {
      const { g } = playDaily(m, d, SCRIPTS[style], null);
      for (const snap of g.snaps) {
        const t = snap.tendency;
        const row = snap.grade.film ? snap.grade.film.find((r) => r.thrown) : null;
        if (!t || t.kind !== "throw" || !row) continue;
        const key = snap.scenario.analysis;
        const read = key && key.reads ? key.reads.find((r) => r.id === row.id) : null;
        // (A pick and the trap are risky whatever the word; the answer's read on time never is.)
        if (snap.result.kind === "int" || (read && read.grade === "T") || t.right === 1) continue;
        checked++;
        seen[row.word === "covered" ? "covered" : "other"]++;
        assert.equal(t.risk, row.word === "covered" ? 1 : 0, `${style} ${d.dateKey} ${d.playbook} ${snap.scenario.concept}: the card says ${row.word}`);
      }
    }
  }
  assert.ok(checked >= 60 && seen.covered >= 3 && seen.other >= 20, `${checked} throws: ${JSON.stringify(seen)}`);
});

test("real Dailies: a right answer by the game's own grade is never called a habit or a risk", async () => {
  const m = await load();
  const dailies = await realDailies();
  // One miss a day: on the third snap, the second man in the answer key at his own time.
  const nearly = () => {
    const seen = new Set();
    return (s) => {
      seen.add(s.setup.seed);
      const reads = s.analysis ? s.analysis.reads : [];
      const pick = seen.size === 3 && reads[1] ? reads[1] : reads[0];
      if (pick) return s.t >= pick.idealT ? pick.id : null;
      return s.t >= s.beats[0] && s.reads[0] ? s.reads[0].id : null;
    };
  };
  let rights = 0;
  let perfectDays = 0;
  let nearDays = 0;
  for (const d of dailies) {
    for (const [style, script] of [["perfect", SCRIPTS.onSchedule], ["nearly", nearly()]]) {
      const { g, report } = playDaily(m, d, script, null);
      const today = report.today;
      const where = `${style} ${d.dateKey} ${d.playbook}: ${today.why}`;
      for (const snap of g.snaps) {
        const t = snap.tendency;
        const full = snap.grade.checks.decision === "right" && snap.grade.checks.timing === "on";
        // "Right" is the grade's own right decision on time, with or without an answer key.
        if (t.kind !== "other" && full) assert.equal(t.right, 1, `${where}: full credit, but not right`);
        if (t.right === 1) {
          rights += 1;
          assert.ok((snap.grade.checks.decision === "right" && snap.grade.checks.timing === "on") || snap.result.kind === "int", `${where}: right, but graded ${JSON.stringify(snap.grade.checks)}`);
          assert.deepEqual([t.risk, t.expect.risk, t.away, t.expect.away], [0, 0, 0, 0], where);
          assert.equal(t.tempo, t.expect.tempo, where);
          for (const k of ["depth", "checkdown", "hot", "sack"]) if (t[k] !== null) assert.equal(t[k], t.expect[k], `${k}: ${where}`);
        }
      }
      // Whatever the day, one Daily of mostly right answers names no habit at all,
      // and lands where its right reads put it in the efficiency ranking.
      assert.deepEqual([today.reasons, today.habits], [[], []], where);
      assert.ok(!/fast|into coverage|held the ball|downfield|kept the ball short/.test(today.why), where);
      assert.ok(!/on target|accura|complet|caught/i.test(today.why), where);
      const right = report.todayProfile.facts.right;
      assert.equal(right.n, 5, where);
      assert.ok(nearMark(m, today, right.sum / 5), `${today.name} ranks ${rankOf(m, today).toFixed(2)}; ${where}`);
      if (right.sum === 5) {
        perfectDays += style === "perfect" ? 1 : 0;
        assert.ok(topFive(m.nfl).includes(today.name), where);
        assert.equal(today.why, `You were on time to the right man on all 5 dropbacks, like ${m.match.lastName(today.name)}, one of the most efficient quarterbacks of ${m.nfl.NFL_SEASON}.`, where);
      } else if (right.sum === 4) {
        nearDays += 1;
        assert.match(today.why, /^You were on time to the right man on 4 of 5 dropbacks, like /, where);
      } else {
        assert.match(today.why, /^You threw the right read on time on 3 of 5 dropbacks, and no habit stood out either way\. By efficiency, /, where);
      }
    }
  }
  assert.ok(rights >= 100, `${rights} right answers seen`);
  assert.ok(perfectDays >= 8 && nearDays >= 5, `${perfectDays} perfect days, ${nearDays} near-perfect`);
});

// A crowd on one Daily: twenty deciders who are on the answer anywhere from a fifth of the time to
// always, a touch early to clearly late, and otherwise take another read at its own time.
function crowd(m, size = 20) {
  return Array.from({ length: size }, (_, i) => {
    const onAnswer = 0.2 + (0.8 * (i % 10)) / 9;
    const late = [-0.05, 0.1, 0.32][i % 3];
    const picks = new Map();
    return (s) => {
      const reads = s.analysis ? s.analysis.reads : [];
      if (!reads.length) return s.t >= s.beats[0] && s.reads[0] ? s.reads[0].id : null;
      if (!picks.has(s.setup.seed)) {
        const dice = m.rng.createRng(`crowd:${i}:${s.setup.seed}`);
        picks.set(s.setup.seed, dice.chance(onAnswer) || reads.length === 1 ? reads[0] : reads[1 + dice.int(0, reads.length - 2)]);
      }
      const pick = picks.get(s.setup.seed);
      return s.t >= pick.idealT + late ? pick.id : null;
    };
  });
}

test("one Daily, many players: the matches spread out, and follow how cleanly each played", async () => {
  const m = await load();
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const dailies = (await realDailies()).filter((d) => d.dateKey === "2026-12-10");
  assert.equal(dailies.length, BOOKS.length);
  const spread = [];
  for (const d of dailies) {
    const players = crowd(m).map((script) => {
      const { report } = playDaily(m, d, script, null);
      const right = report.todayProfile.facts.right;
      return { name: report.today.name, rank: rankOf(m, report.today), rate: right.sum / right.n, right: right.sum, named: report.today.reasons.length + report.today.habits.length, today: report.today };
    });
    const counts = players.reduce((c, p) => ((c[p.name] = (c[p.name] || 0) + 1), c), {});
    const top = Math.max(...Object.values(counts));
    const note = `${d.playbook}: ${players.map((p) => `${p.right} ${m.match.lastName(p.name)}`).join(", ")}`;
    spread.push({ book: d.playbook, top, distinct: Object.keys(counts).length });
    // No quarterback collects most of them, on any one Daily.
    assert.ok(top < players.length / 2, `largest share ${top} of ${players.length}; ${note}`);
    assert.ok(Object.keys(counts).length >= 4, `${Object.keys(counts).length} quarterbacks; ${note}`);
    // With no habit named, efficiency decides: each lands about where his right reads put him.
    for (const p of players.filter((x) => !x.named)) assert.ok(nearMark(m, p.today, p.rate), `${p.right} of 5 landed on ${p.name} (${p.rank.toFixed(2)}); ${note}`);
    // And across the crowd, the cleaner days land on the more efficient quarterbacks.
    const clean = players.filter((p) => p.rate >= 0.8);
    const rough = players.filter((p) => p.rate <= 0.4);
    assert.ok(clean.length >= 2 && rough.length >= 2, note);
    assert.ok(mean(clean.map((p) => p.rank)) > mean(rough.map((p) => p.rank)) + 0.35, `clean ${mean(clean.map((p) => p.rank)).toFixed(2)} vs rough ${mean(rough.map((p) => p.rank)).toFixed(2)}; ${note}`);
    for (const p of players.filter((x) => x.right === 5)) assert.ok(topFive(m.nfl).includes(p.name), `a perfect day landed on ${p.name}; ${note}`);
  }
  // On a typical Daily the largest share is about a quarter, across about half the players' worth of quarterbacks.
  assert.ok(mean(spread.map((x) => x.top)) <= 20 * 0.35 && mean(spread.map((x) => x.distinct)) >= 8, JSON.stringify(spread));
  if (process.env.QB_COMPARISON_NOTE) console.log(`one Daily, 20 players: ${spread.map((x) => `${x.book} largest share ${x.top}, ${x.distinct} quarterbacks`).join("; ")}`);
});

test("the game's hooks: each snap is noted, the Daily is added once, replays don't count, and it survives a reload", async () => {
  const m = await load();
  const [day] = await realDailies();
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
  const flow = fs.readFileSync(path.join(QB, "js", "app", "snap-flow.js"), "utf8");
  assert.match(main, /createSnapFlow\(\{[^}]*tendencies/, "the game's snap flow gets the tendencies");
  assert.match(flow, /tendencies\.observe\(entry, app\.state\)/, "each recorded snap is observed");
  assert.match(flow, /tendencies\.finishDaily\(app\.game\)/, "a finished Daily joins the profile");
  assert.match(main, /comparisonSection\(comp\)/, "the summary shows the comparison");
  assert.match(main, /comp\.share/, "the share text carries the comparison");
  const ui = fs.readFileSync(path.join(QB, "js", "ui", "comparison.js"), "utf8");
  assert.match(ui, /NFL_CREDIT/, "the data credit is shown with the comparison");
  assert.ok(fs.existsSync(path.join(QB, "comparison.css")));
  const css = fs.readFileSync(path.join(QB, "comparison.css"), "utf8");
  assert.ok(!/h\("img"|<img/.test(ui) && !/background-image|url\(/i.test(css), "names and numbers only: no images");
});
