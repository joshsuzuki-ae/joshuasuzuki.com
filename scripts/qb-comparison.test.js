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
    byId: Object.fromEntries(players.map((p) => [p.id, p])),
    result: { kind: "complete", yards: 12, t: 3 },
    throwInfo: { t: 1.7, commandT: 1.65, targetId: "o_Z", pressure: "clean", hit: false, aim: { x: 10, y: los + 12.5 }, readSnapshot: snapshot },
  };
  return { ...state, ...over };
}

const throwTo = (id, extra = {}) => ({ ...snapState().throwInfo, targetId: id, ...extra });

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

  const blitz = { coverageKey: "cover0" };
  assert.equal(observe.observeSnap(snapState({ ...blitz, throwInfo: throwTo("o_Y", { t: 2.2, commandT: 2.2 }) })).hot, 1, "the hot receiver");
  assert.equal(observe.observeSnap(snapState({ ...blitz, throwInfo: throwTo("o_Z", { t: 1.3, commandT: 1.3 }) })).hot, 1, "anyone, at the top of the drop");
  assert.equal(observe.observeSnap(snapState({ ...blitz, throwInfo: throwTo("o_Z", { t: 2.4, commandT: 2.4 }) })).hot, 0);
  assert.equal(observe.observeSnap(snapState({ ...blitz, throwInfo: null, result: { kind: "sack", yards: -8, t: 2.1 } })).hot, 0);
  assert.equal(observe.observeSnap(snapState({ hotFree: true, throwInfo: throwTo("o_Y") })).hot, 1, "a free rusher is a hot chance too");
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
  assert.ok(Object.entries(delay).every(([k, v]) => k === "kind" || v === null), JSON.stringify(delay));
});

// ---------------------------------------------------------------- profile

test("a profile tallies chances and what he did with them", async () => {
  const { observe, profile } = await load();
  const obs = [snapState({ throwInfo: throwTo("o_X") }), snapState({ throwInfo: throwTo("o_RB") }), snapState({ throwInfo: null, result: { kind: "sack", yards: -6, t: 2.9 } })].map(observe.observeSnap);
  const p = profile.tallySnaps(obs);
  assert.equal(p.snaps, 3);
  assert.deepEqual(p.traits.depth, { n: 2, sum: 1 });
  assert.deepEqual(p.traits.checkdown, { n: 2, sum: 1 });
  assert.deepEqual(p.traits.sack, { n: 1, sum: 1 });
  assert.deepEqual(p.traits.away, { n: 3, sum: 0 });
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
  assert.deepEqual(p.traits.depth, { n: 6, sum: 3 + 3 * observe.observeSnap(snapState()).depth });
  assert.ok(profile.saveProfile(store, p));
  assert.deepEqual(profile.loadProfile(store), p);
});

test("a missing, damaged or blocked save starts a clean profile instead of breaking the summary", async () => {
  const { profile } = await load();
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
  assert.deepEqual(partial.traits.depth, { n: 4, sum: 3 });
  assert.deepEqual(partial.traits.sack, { n: 0, sum: 0 });
  assert.equal(partial.dailies, 2);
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
  // Always the deepest route, once it has had time to get there.
  bomber: (s) => (s.t >= s.lastBeat && s.reads.length ? [...s.reads].sort((a, b) => routeTop(s, b.id) - routeTop(s, a.id))[0].id : null),
  // The back whenever he's out, otherwise the shortest route.
  checker: (s) => {
    if (s.t < Math.max(s.beats[0], 1.4) || !s.reads.length) return null;
    const back = checkdownBack(s);
    return back ? back.id : [...s.reads].sort((a, b) => routeTop(s, a.id) - routeTop(s, b.id))[0].id;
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
    let thrown = false;
    for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
      if (!thrown && s.phase === "live" && s.ball.state === "held") {
        const id = script(s);
        if (id) thrown = m.engine.command(s, { type: "throw", id, throwType: m.engine.autoThrowType(s, s.byId[id]) });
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

let dailiesCache = null;
function realDailies(m) {
  if (!dailiesCache) {
    dailiesCache = [];
    for (const dateKey of ["2026-12-10", "2026-12-11", "2026-12-12"]) {
      for (const playbook of ["shanahan", "reid"]) {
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
  for (const [name, script] of Object.entries(SCRIPTS)) {
    const storage = memoryStorage();
    let last = null;
    const seen = { depth: 0, sack: 0, checkdown: 0, hot: 0, tempo: 0 };
    for (const d of dailies) {
      last = playDaily(m, d, script, storage);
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
  // Playing the answer key on time is the middle of the scale on the traits that are choices.
  for (const k of ["depth", "tempo", "risk", "hot"]) assert.ok(Math.abs(out.onSchedule.score[k]) < 1.3, `onSchedule ${k}\n${note}`);
  assert.ok(out.bomber.score.depth > 1.5 && out.bomber.qb.depth > 0.4, `bomber\n${note}`);
  assert.ok(out.checker.score.checkdown > 1.5 && out.checker.score.depth < -1 && out.checker.qb.checkdown > 0.4, `checker\n${note}`);
  assert.ok(out.statue.score.sack > 1.5 && out.statue.score.tempo > 1.5 && out.statue.qb.sack > 0.4, `statue\n${note}`);
  assert.equal(new Set(Object.values(out).map((o) => o.name)).size, 4, `four styles, four quarterbacks\n${note}`);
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
