"use strict";

const nodeTest = require("node:test");
// verify.sh runs this file as QB_SIM_SHARDS shards at once (QB_SIM_SHARD is
// "i/n"): every test in exactly one. The Daily-building tests are placed by
// name so the shards come out about even; the rest go round in order.
const SHARD = process.env.QB_SIM_SHARD ? process.env.QB_SIM_SHARD.split("/").map(Number) : null;
const PLACED = [
  ["Dailies: every snap has a key with an answer the player can reach", 0],
  ["first person's Daily: every snap has a key under its options", 1],
  ["answer keys with protectionCalls:", 1],
  ["an RB screen from under center", 2],
  ["what each concept is drawn up to beat", 2],
  ["answer keys: a Daily's answers aren't sacked", 2],
  ["play grades: a press after the allowance", 2],
  ["a Daily can't fail to build", 2],
  // (The card's tests under his calls and on the release: none on the last
  // shard, which is the longest, and grouped by the Dailies they read, which
  // a shard builds once: dailyOf.)
  ["one test says whether a release keeps the read's worth", 0],
  ["one test says whether a key has an answer", 0],
  ["a key made at the line with no answer", 0],
  ["on a key with no answer no note asks", 0],
  ["a key made at the line with no reads at all", 0],
  ["a pick the rule turns into a hand on the ball", 0],
  ["where the film room calls the man thrown to open", 0],
  ["the key's answer a hair late and short of the sticks", 0],
  ["two answers on a key made at the line", 0],
  ["a key as the grade reads it", 0],
  ["max protect that keeps the called answer in", 0],
  ["the answer box under his calls at the line", 1],
  ["the answer box names each kind of call", 1],
  ["\"on time\" on the card is the book's window", 1],
  ["the step, picked", 1],
  ["with a key, no note calls a throw right", 2],
  ["with a key in force, a throw to a man it didn't study", 2],
  ["a hot route that leaves no good answer", 2],
  ["after an audible, the man the key under it didn't study", 2],
  ["answer keys: the answer and each sound read worth a plus", 1],
  ["post-shift coverage integrity", 2],
  ["pre-snap continuous realignment", 2],
  ["throw error by distance and pressure:", 0],
  ["concept-beats builder passes check protection", 2],
  ["scramble: manual WASD", 0],
  ["pre-snap motion runs cleanly across the formation", 1],
];
let order = 0;
function test(name, fn) {
  if (!SHARD) return nodeTest(name, fn);
  const [i, n] = SHARD;
  const placed = PLACED.find(([prefix]) => name.startsWith(prefix));
  const shard = placed ? placed[1] % n : n > 3 ? 3 : order++ % n;
  if (shard === i) return nodeTest(name, fn);
}
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const sim = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "js", "sim", file)).href);
const audio = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "js", "audio", file)).href);
// Daily snaps some tests are pinned to (scripts/qb-sim/test-pins.json). A pin
// that stops qualifying after the engine moves the keys fails at once and
// names the command that finds a new one; the search isn't run in verify.
const PINS = require("./qb-sim/test-pins.json");
const repin = (name) => `the pin "${name}" in scripts/qb-sim/test-pins.json no longer qualifies (the Dailies were redrawn). Re-pin: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-sim/find-test-pins.mjs ${name}`;

// Days of the planned draw (daily-plan.js) the general Daily checks run on.
// `shovels` are Reid days whose first draw of the shovel had a flip that fell
// incomplete however he pressed; one that no longer plans a shovel gives way
// to another that does.
const PLANNED = {
  sacks: "2027-01-20",
  dailies: ["2026-12-29", "2027-01-09", "2027-02-20", "2027-04-03", "2027-06-17", "2027-09-12"],
  capped: "2027-01-12",
  shovels: ["2027-02-15", "2027-05-22", "2027-07-11"],
};

async function load() {
  const [engine, knobs, offense, defense, routes, ball, rush, game, grading, oracle] = await Promise.all(
    ["engine.js", "knobs.js", "offense.js", "defense.js", "routes.js", "ball.js", "rush.js", "game.js", "grading.js", "oracle.js"].map(sim)
  );
  await rungs();
  return { engine, knobs, offense, defense, routes, ball, rush, game, grading, oracle };
}

function setup(m, overrides = {}) {
  return {
    seed: 42,
    knobs: m.knobs.KNOBS,
    los: 30,
    ballX: 160 / 6,
    dir: 1,
    down: 1,
    togo: 10,
    formation: "gunTrips",
    concept: "stick",
    kill: "verts",
    coverage: "cover3",
    ...overrides,
  };
}

// A set of Daily-style scenarios without running the answer key for each.
async function scenarioSet(m, seed, count) {
  const { createRng } = await sim("rng.js");
  const knobs = m.knobs.KNOBS;
  const g = m.game.createGame("daily", knobs, { prebuilt: { scenarios: [], weather: null } });
  const rng = createRng(seed);
  const scenarios = [];
  for (let i = 0; i < count; i++) {
    const down = rng.int(1, 3);
    scenarios.push(m.game.buildScenario(rng, { daily: true, down, togo: down === 1 ? 10 : rng.int(2, 10), los: rng.int(18, 78), ballX: 160 / 6 }, knobs));
  }
  return { g, scenarios };
}

function runToEnd(m, state, throwAt, pick) {
  m.engine.command(state, { type: "snap" });
  let thrown = false;
  for (let i = 0; i < 1200 && state.phase !== "dead"; i++) {
    if (!thrown && state.phase === "live" && state.t >= throwAt) {
      const id = pick ? pick(state) : state.reads[0].id;
      m.engine.command(state, { type: "throw", id, throwType: "bullet" });
      thrown = true;
    }
    m.engine.step(state);
  }
  return state.result;
}

test("a snap is deterministic for a seed", async () => {
  const m = await load();
  const a = runToEnd(m, m.engine.createSnap(setup(m)), 1.2);
  const b = runToEnd(m, m.engine.createSnap(setup(m)), 1.2);
  assert.deepEqual(a, b);
});

test("formations put 11 on each side, in bounds", async () => {
  const m = await load();
  for (const formation of Object.keys(m.offense.FORMATIONS)) {
    const s = m.engine.createSnap(setup(m, { formation, concept: "curlFlat", kill: "smash" }));
    assert.equal(s.offense.length, 11, formation);
    assert.equal(s.defense.length, 11, formation);
    for (const p of [...s.offense, ...s.defense]) {
      assert.ok(p.x > 0 && p.x < 160 / 3, `${formation} ${p.id} x=${p.x}`);
    }
    for (const p of s.offense) assert.ok(p.y <= s.los, `${p.id} is offside`);
  }
});

test("every personnel grouping lines up, and a formation's players match its grouping", async () => {
  const m = await load();
  const { FORMATIONS, PERSONNEL, formationsFor } = m.offense;
  assert.deepEqual(Object.keys(PERSONNEL).sort(), ["10", "11", "12", "13", "21"]);
  const seen = new Set();
  for (const p of Object.keys(PERSONNEL)) {
    const forms = formationsFor(p);
    assert.ok(forms.length >= 1, `no formation for ${p} personnel`);
    for (const key of forms) {
      const skill = FORMATIONS[key].skill;
      assert.equal(skill.length, 5, key);
      const backs = skill.filter((s) => s.pos === "RB" || s.pos === "FB").length;
      const ends = skill.filter((s) => s.pos === "TE").length;
      assert.equal(`${backs}${ends}`, p, `${key} is listed as ${p} personnel`);
      assert.equal(new Set(skill.map((s) => s.role)).size, 5, `${key}: every man has his own role`);
      assert.equal(new Set(skill.map((s) => s.label)).size, 5, `${key}: every man has his own letter`);
      seen.add(key);
    }
  }
  assert.deepEqual([...seen].sort(), Object.keys(FORMATIONS).sort(), "every formation belongs to a grouping");
  assert.deepEqual(formationsFor("12"), ["aceTwins", "wing12", "gunFlex12"]);
  assert.deepEqual(formationsFor(21), ["iPro", "gunSplit21"]);
  assert.deepEqual(formationsFor("10"), ["gunSpread10"]);
  assert.deepEqual(formationsFor("22"), []);
});

test("a playbook never uses one word for two formations", async () => {
  const m = await load();
  m.playbooks = await sim("playbooks.js");
  for (const id of m.playbooks.PLAYBOOK_ORDER) {
    const words = new Map();
    for (const key of Object.keys(m.offense.FORMATIONS)) {
      const word = m.playbooks.formationWord(id, key);
      assert.ok(word, `${id}/${key}`);
      assert.ok(!words.has(word), `${id}: "${word}" is both ${words.get(word)} and ${key}`);
      words.set(word, key);
    }
    // The book's own word wins, and the call says it.
    for (const [key, word] of Object.entries(m.playbooks.PLAYBOOKS[id].verbiage.formations)) assert.equal(m.playbooks.formationWord(id, key), word);
  }
  const call = m.offense.buildCall({ formation: "gunSplit21", dir: 1, concept: "stick", kill: "verts", slide: 1, count: 1, system: "westCoast", book: m.playbooks.bookSetup("mccarthy", null) });
  assert.ok(call.some((t) => t.kind === "formation" && /^Gun King/.test(t.text)), call.map((t) => t.text).join(", "));
});

test("the two-tight-end, two-back and four-receiver formations run every concept to a whistle", async () => {
  const m = await load();
  for (const formation of ["wing12", "gunFlex12", "gunSplit21", "gunSpread10"]) {
    for (const concept of Object.keys(m.offense.CONCEPTS)) {
      const s = m.engine.createSnap(setup(m, { formation, concept, kill: "stick", auto: true }));
      assert.equal(s.offense.filter((p) => p.pos === "OL").length, 5, formation);
      m.engine.command(s, { type: "snap" });
      let thrown = false;
      for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
        if (!thrown && s.phase === "live" && s.reads.length && s.t >= 1.6 && s.ball.state === "held") {
          m.engine.command(s, { type: "throw", id: s.reads[0].id, throwType: m.engine.autoThrowType(s, s.byId[s.reads[0].id]) });
          thrown = true;
        }
        m.engine.step(s);
      }
      assert.equal(s.phase, "dead", `${formation} ${concept} never ended`);
      assert.ok(s.result && s.result.kind, `${formation} ${concept}`);
      for (const p of [...s.offense, ...s.defense]) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), `${formation} ${concept} ${p.id}`);
    }
  }
});

test("a series keeps down, distance, field position and the clock", async () => {
  const S = await sim("series.js");
  const rng = (await sim("rng.js")).createRng(2);
  const series = S.newSeries({ quarter: 4, clock: 200, los: 25, timeouts: 2, us: 10, them: 14 });
  assert.equal(S.downText(series), "1st & 10");
  assert.equal(S.spotText(series.los), "OWN 25");
  assert.equal(S.spotText(50), "50");
  assert.equal(S.spotText(88), "OPP 12");
  assert.equal(S.clockText(125), "2:05");
  assert.deepEqual(S.situationOf(series), {
    down: 1,
    togo: 10,
    los: 25,
    ballX: series.ballX,
    quarter: 4,
    clock: 200,
    margin: -4,
    timeouts: 2,
    oppTimeouts: 3,
    playClock: 25,
    running: false,
  });
  assert.ok(!series.running, "the clock starts stopped");
  assert.equal(S.runoff(series, "normal"), null);
  assert.equal(series.clock, 200);
  let e = S.applyPlay(series, { kind: "run", yards: 4, t: 4 });
  assert.deepEqual([series.down, series.togo, series.los, e.gained], [2, 6, 29, 4]);
  assert.equal(series.clock, 194, "the play took its time off the clock");
  assert.ok(series.running, "a run in bounds keeps it running");
  // Between plays the clock runs by tempo; an incompletion, going out of bounds or a timeout stops it.
  const c0 = series.clock;
  S.runoff(series, "hurry");
  assert.equal(c0 - series.clock, S.TEMPO_CLOCK.hurry.runoff);
  assert.ok(S.TEMPO_CLOCK.hurry.runoff < S.TEMPO_CLOCK.normal.runoff && S.TEMPO_CLOCK.normal.runoff < S.TEMPO_CLOCK.milk.runoff);
  S.applyPlay(series, { kind: "incomplete", yards: 0, t: 3 });
  assert.ok(!series.running);
  assert.equal(series.down, 3);
  const c1 = series.clock;
  S.runoff(series, "milk");
  assert.equal(series.clock, c1, "a stopped clock doesn't run off");
  e = S.applyPlay(series, { kind: "complete", yards: 9.2, t: 4 }, { endX: 2 });
  assert.ok(e.firstDown);
  assert.deepEqual([series.down, series.togo, series.los], [1, 10, 38]);
  assert.ok(series.ballX > 20, "spotted on the hash, not at the sideline");
  assert.ok(S.callTimeout(series));
  assert.equal(series.timeouts, 1);
  assert.ok(!series.running);
  assert.ok(!S.callTimeout(series), "no consecutive timeout in the same dead-ball period");
  S.applyPlay(series, { kind: "complete", yards: 3, oob: true, t: 4 });
  assert.ok(!series.running, "out of bounds stops it in the last five minutes");
  // Out of bounds stops the clock only late: the last 2:00 of the half and the last 5:00 of the game.
  const oob = (quarter, clock) => {
    const x = S.newSeries({ quarter, clock, los: 30 });
    S.applyPlay(x, { kind: "complete", yards: 4, oob: true, t: 4 });
    return x.running;
  };
  assert.ok(oob(1, 600) && oob(2, 400) && oob(3, 100) && oob(4, 500), "before then the clock restarts on the spot");
  assert.ok(!oob(2, 110) && !oob(4, 250) && !oob(4, 60));
  assert.ok(S.outOfBoundsStops({ quarter: 4, clock: 300 }) && !S.outOfBoundsStops({ quarter: 4, clock: 301 }) && !S.outOfBoundsStops({ quarter: 2, clock: 121 }));
  S.applyPlay(series, { kind: "scramble", yards: 2, t: 5 });
  const c2 = series.clock;
  assert.equal(S.runoff(series, 7), null);
  assert.equal(c2 - series.clock, 7, "a runoff in seconds");
  // The two-minute warning stops it once, in the second and fourth quarters.
  const warn = S.newSeries({ quarter: 2, clock: 150, los: 40 });
  assert.equal(warn.timeouts, 3);
  S.applyPlay(warn, { kind: "run", yards: 3, t: 5 });
  assert.equal(S.runoff(warn, "normal"), "twoMinute");
  assert.equal(warn.clock, 120);
  assert.ok(!warn.running);
  S.applyPlay(warn, { kind: "run", yards: 3, t: 5 });
  assert.equal(S.runoff(warn, "normal"), null, "only once");
  // The first and third quarters roll over to 15:00 with clock stopped and a 25-second play clock (Rule 4-2-3).
  const roll = S.newSeries({ quarter: 1, clock: 20, los: 40 });
  S.applyPlay(roll, { kind: "run", yards: 2, t: 4 });
  assert.equal(S.runoff(roll, "normal"), "quarter");
  assert.deepEqual([roll.quarter, roll.clock, roll.over, roll.running, roll.playClock], [2, S.QUARTER, null, false, 25]);
  const out = S.newSeries({ quarter: 4, clock: 30, los: 40 });
  S.applyPlay(out, { kind: "run", yards: 2, t: 4 });
  assert.equal(S.runoff(out, "normal"), "expired");
  assert.equal(out.over.kind, "clock");
  const half = S.newSeries({ quarter: 2, clock: 5, los: 40 });
  S.applyPlay(half, { kind: "complete", yards: 6, t: 4 });
  assert.deepEqual([half.over.kind, half.over.note], ["clock", "The half ran out."]);
  // A sack moves it back; a fourth down that fails is a turnover on downs.
  const stall = S.newSeries({ quarter: 1, clock: 900, los: 50 });
  S.applyPlay(stall, { kind: "sack", yards: -7, t: 3 });
  assert.deepEqual([stall.togo, stall.los], [17, 43]);
  for (let i = 0; i < 3; i++) S.applyPlay(stall, { kind: "incomplete", yards: 0, t: 3 });
  assert.equal(stall.over.kind, "downs");
  // Scores and turnovers end it.
  const score = S.newSeries({ quarter: 1, clock: 900, los: 92 });
  assert.equal(score.togo, 8);
  assert.equal(S.downText(score), "1st & Goal");
  S.applyPlay(score, { kind: "complete", yards: 8, td: true, t: 4 });
  assert.deepEqual([score.over.kind, score.points, score.us, score.los], ["td", 7, 7, 100]);
  const pick = S.newSeries({ quarter: 1, clock: 900, los: 30, them: 3 });
  S.applyPlay(pick, { kind: "int", yards: 0, pick6: true, t: 4 });
  assert.deepEqual([pick.over.kind, pick.points, pick.them], ["int", -7, 10]);
  const fumble = S.newSeries({ quarter: 1, clock: 900, los: 30 });
  S.applyPlay(fumble, { kind: "run", yards: 3, turnover: true, t: 4 });
  assert.equal(fumble.over.kind, "fumble");
  const safety = S.newSeries({ quarter: 1, clock: 900, los: 3 });
  S.applyPlay(safety, { kind: "sack", yards: -5, t: 3 });
  assert.deepEqual([safety.over.kind, safety.points, safety.them], ["safety", -2, 2]);
  // Kicks: the distance is the spot plus 17, shorter is surer; a punt never reaches the end zone.
  const kick = S.newSeries({ quarter: 1, clock: 900, los: 80 });
  assert.equal(S.fieldGoal(kick).dist, 37);
  let last = 1;
  for (let los = 95; los >= 30; los -= 5) {
    const p = S.fieldGoal({ los }).p;
    assert.ok(p <= last && p > 0, `from the ${los}`);
    last = p;
  }
  assert.ok(S.fieldGoal(kick).p > 0.9 && S.fieldGoal({ los: 45 }).p < 0.1);
  let made = 0;
  for (let i = 0; i < 300; i++) {
    const k = S.newSeries({ quarter: 1, clock: 900, los: 67 });
    if (S.kickFieldGoal(k, rng)) made++;
    assert.deepEqual([k.over.kind, k.points], k.over.kind === "fg" ? ["fg", 3] : ["fgMiss", 0]);
  }
  assert.ok(made > 195 && made < 245, `${made} of 300 from 50 yards`);
  // Long kicks are makeable: about 72% from 52 to 55, 60% from 56 to 59, 40% from 60 to 63.
  assert.deepEqual([S.fieldGoal({ los: 64 }).p, S.fieldGoal({ los: 60 }).p, S.fieldGoal({ los: 56 }).p], [0.72, 0.6, 0.4]);
  // A punt from your own end nets about 42; one that would reach the end zone is a touchback at the 20 unless it is downed inside the 10.
  const punts = (los, n = 400) => {
    const out = { nets: [], touchbacks: 0, pinned: 0 };
    for (let i = 0; i < n; i++) {
      const away = S.newSeries({ quarter: 1, clock: 900, los });
      const net = S.punt(away, rng);
      assert.equal(away.over.kind, "punt");
      const spot = los + net;
      assert.ok(spot < 100, `a ${net}-yard punt from the ${los}`);
      if (away.over.touchback) {
        out.touchbacks++;
        assert.equal(spot, 80);
        assert.match(away.over.note, /touchback/);
      } else if (spot >= 90) out.pinned++;
      out.nets.push(net);
    }
    out.mean = out.nets.reduce((a, b) => a + b, 0) / n;
    return out;
  };
  const deep = punts(20);
  assert.ok(deep.touchbacks === 0 && deep.mean > 40 && deep.mean < 44 && Math.min(...deep.nets) >= 28);
  const short = punts(60);
  assert.ok(short.touchbacks > 95 && short.touchbacks < 175 && short.pinned > 210, `from their 40: ${short.touchbacks} touchbacks, ${short.pinned} downed inside the 10`);
  assert.ok(short.nets.every((n) => n === 20 || (n >= 28 && n <= 39)), "a touchback from their 40 nets 20");
  const mid = punts(45);
  assert.ok(mid.touchbacks > 0 && mid.touchbacks < 150 && mid.mean > 33);
});

test("a slant breaks inside and a quick out breaks outside", async () => {
  const m = await load();
  const right = m.routes.buildRoutePath("slant", 1, 45, 30);
  assert.ok(right.pts.at(-1).x < 45);
  const left = m.routes.buildRoutePath("quickOut", -1, 10, 30);
  assert.ok(left.pts.at(-1).x < 10);
  assert.ok(Math.abs(left.pts[0].y - 35) < 0.01);
});

test("man coverage never doubles a receiver and Cover 1 keeps one safety deep", async () => {
  const m = await load();
  for (const coverage of Object.keys(m.defense.COVERAGES)) {
    const s = m.engine.createSnap(setup(m, { coverage }));
    const targets = s.defense.filter((d) => d.ai.assign.t === "man").map((d) => d.ai.assign.targetId);
    assert.equal(new Set(targets).size, targets.length, coverage);
  }
  const s = m.engine.createSnap(setup(m, { coverage: "cover1" }));
  const deep = s.defense.filter((d) => d.ai.assign.t === "zone" && s.zones[d.ai.assign.zone].kind === "deep");
  assert.equal(deep.length, 1);
});

test("more rushers than blockers leaves a free rusher", async () => {
  const m = await load();
  const ol = [0, 1, 2, 3, 4].map((i) => ({ id: `ol${i}`, pos: "OL", x: 24 + i * 1.3, y: 29.3 }));
  const rushers = [21, 23.5, 26, 28.5, 31, 33].map((x, i) => ({ id: `r${i}`, x, y: 31 }));
  const prot = m.rush.assignProtection(ol, rushers, 1, 26.6);
  assert.equal(prot.free.length, 1);
  // Sliding right leaves the left edge free.
  assert.equal(prot.free[0], "r0");
});

test("a lob arcs higher and hangs longer than a bullet", async () => {
  const m = await load();
  const from = { x: 26, y: 22 };
  const to = { x: 40, y: 50 };
  const bullet = m.ball.solveArc(from, to, "bullet");
  const lob = m.ball.solveArc(from, to, "lob");
  // Measured lobs hang about a sixth longer than bullets: about a yard higher here.
  assert.ok(lob.apex > bullet.apex + 0.8);
  assert.ok(lob.T > bullet.T);
  const fakeBall = { vz0: bullet.vz0 };
  assert.ok(Math.abs(m.ball.ballHeightAt(fakeBall, bullet.T) - bullet.catchZ) < 1e-6);
});

test("a late lob to a go route is led where he'll be, within the QB's arm", async () => {
  const m = await load();
  const ballMod = await sim("ball.js");
  let checked = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const s = m.engine.createSnap(setup(m, { seed, concept: "verts", kill: "stick", auto: true }));
    m.engine.command(s, { type: "hut" });
    for (let i = 0; i < 400 && s.phase === "presnap"; i++) m.engine.step(s);
    const go = s.receivers.find((r) => r.route && r.route.key === "go");
    if (!go) continue;
    // The measured drop ends later, so the same moments come later too.
    const shift = s.clock ? s.clock.shift : 0;
    for (const at of [1.5, 2.5, 3.5]) {
      while (s.phase === "live" && s.t < at + shift) m.engine.step(s);
      if (s.phase !== "live") break;
      const lead = m.engine.leadPoint(s, go, "lob");
      const air = Math.hypot(lead.x - s.qb.x, lead.y - s.qb.y);
      assert.ok(air <= ballMod.MAX_AIR + 1e-6, `seed ${seed} at ${at}s: ${air.toFixed(0)} yards in the air`);
      assert.ok(lead.y - s.los < 56, `seed ${seed} at ${at}s: led ${(lead.y - s.los).toFixed(0)} yards downfield`);
      assert.ok(lead.y < 110);
      // The ball's flight and the lead agree: he's there when it comes down.
      // (The flight has this throw's own pace, and less arm with a rusher on him.)
      const T = ballMod.solveArc(s.qb, lead, "lob", m.engine.leadArm(s, go, lead, "lob")).T;
      const there = m.engine.predictRoute(go, T, s, { thrown: true });
      if (air < ballMod.MAX_AIR - 1) assert.ok(Math.hypot(there.x - lead.x, there.y - lead.y) < 2.5, `seed ${seed} at ${at}s: ${there.y.toFixed(1)} vs ${lead.y.toFixed(1)}`);
      checked++;
    }
  }
  assert.ok(checked >= 6, `checked ${checked}`);
});

test("on a boot, an end who bites crashes down the line; one who stays home is the threat", async () => {
  const m = await load();
  let chased = 0;
  let contained = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const s = m.engine.createSnap(setup(m, { seed, formation: "iPro", concept: "paBoot", kill: "stick", coverage: "cover3", auto: true }));
    m.engine.command(s, { type: "snap" });
    const end = s.defense.find((d) => d.rush && (d.rush.chaseFake || d.rush.contain));
    if (!end) continue;
    let reached = null;
    for (let i = 0; i < 60 * 3.4 && s.phase === "live"; i++) {
      m.engine.step(s);
      if (reached === null && Math.hypot(end.x - s.qb.x, end.y - s.qb.y) < 1.2) reached = s.t;
    }
    if (end.rush.chaseFake) {
      chased++;
      assert.ok(reached === null || reached > 2.5, `seed ${seed}: a biting end got to him at ${reached}`);
    } else {
      contained++;
      assert.ok(reached !== null && reached < 3.4, `seed ${seed}: the contain end never threatened him`);
    }
  }
  assert.ok(chased > 5 && contained > 5, `${chased} chased, ${contained} contained`);
});

test("a curl receiver sinks into his break instead of running through it", async () => {
  const m = await load();
  const s = m.engine.createSnap(setup(m, { formation: "gunTrey", concept: "texas", coverage: "cover3", auto: true }));
  m.engine.command(s, { type: "snap" });
  const r = s.receivers.find((x) => x.route && x.route.key === "curl");
  assert.ok(r, "a curl in the play");
  const stem = Math.max(...r.route.pts.map((p) => p.y));
  let deepest = -Infinity;
  let settledAt = null;
  // On the measured body a deep stop comes about 3.2 s after the snap, and
  // he drifts out of it for up to a second before he settles.
  const body = s.physics === 2;
  if (body) s.rushers = [];
  for (let i = 0; i < 60 * (body ? 5 : 3.5) && s.phase === "live"; i++) {
    m.engine.step(s);
    deepest = Math.max(deepest, r.y);
    if (settledAt === null && r.status === "settled") settledAt = s.t;
  }
  assert.ok(deepest - stem < 0.6, `ran ${(deepest - stem).toFixed(1)} yards past the top of his stem`);
  if (body) assert.ok(r.breaks[0].made && r.breaks[0].t < 3.5, `broke at ${r.breaks[0].t}`);
  assert.ok(settledAt !== null && settledAt < (body ? 4.6 : 2.9), `settled at ${settledAt}`);
});

test("backpedaling in the drop isn't throwing on the run; short throws off the drop stay accurate", async () => {
  const m = await load();
  const ball = await sim("ball.js");
  const base = { dist: 5, type: "touch", pressure: "clean", platform: "dropping", moving: 0, moveAngle: 0, throwAngle: Math.PI / 2, eyeAngle: Math.PI / 2, eyeLock: 0.7, accuracyScale: 1 };
  const short = ball.throwError(base);
  const deep = ball.throwError({ ...base, dist: 25 });
  assert.ok(short.sd < deep.sd);
  assert.ok(short.parts.find((p) => p.label === "feet not set").v < 0.2);
  const s = m.engine.createSnap(setup(m, { concept: "slantFlat", coverage: "cover3", auto: true }));
  m.engine.command(s, { type: "snap" });
  while (s.phase === "live" && !(s.qb.vy < -2)) m.engine.step(s);
  const target = s.receivers.find((r) => r.readNum);
  m.engine.command(s, { type: "throw", id: target.id, throwType: "touch" });
  for (let i = 0; i < 120 && s.ball.state === "held"; i++) m.engine.step(s);
  if (s.ball.error) assert.ok(!s.ball.error.parts.some((p) => /across his body|on the run/.test(p.label)), JSON.stringify(s.ball.error.parts));
});

test("a shallow crosser throttles through the zones, and the pass rush has to shed blocks after the throw", async () => {
  const m = await load();
  const routes = await sim("routes.js");
  assert.ok(routes.ROUTES.shallow.pace < 1 && routes.ROUTES.meshLow.pace < 1);
  let held = 0;
  let locked = 0;
  for (const seed of [42, 1, 2, 3, 4, 5]) {
    const s = m.engine.createSnap(setup(m, { seed, concept: "slantFlat", coverage: "cover3", auto: true }));
    m.engine.command(s, { type: "snap" });
    // Thrown once the drop is over, and measured from the release: before
    // that a rusher is still driving his blocker back.
    const at = 1.3 + (s.clock ? s.clock.shift : 0);
    while (s.phase === "live" && s.t < at) m.engine.step(s);
    const target = s.receivers.find((r) => r.readNum);
    m.engine.command(s, { type: "throw", id: target.id });
    for (let i = 0; i < 60 && s.phase === "live"; i++) m.engine.step(s);
    assert.equal(m.engine.autoThrowType(s, { route: { key: "swing", pts: [{ y: s.los }] } }), "touch", "screens are floated");
    if (s.phase !== "air") continue;
    const engaged = s.defense.filter((d) => d.rush && d.rush.phase === "engaged").map((d) => ({ d, x: d.x, y: d.y }));
    const t0 = s.ball.releaseT;
    while (s.phase !== "dead" && s.t < t0 + 0.5) m.engine.step(s);
    locked += engaged.length;
    for (const e of engaged) {
      if (e.d.rush.phase !== "engaged") continue;
      assert.ok(Math.hypot(e.d.x - e.x, e.d.y - e.y) < 1.5, `seed ${seed}: ${e.d.role} left his block at once`);
      held++;
    }
  }
  assert.ok(locked >= 8, `only ${locked} rushers were engaged at the throw`);
  assert.ok(held >= 0.9 * locked, `only ${held} of ${locked} rushers were still blocked half a second after the throw`);
});

test("a throw pressed before he can release is held and thrown the first moment he can", async () => {
  const m = await load();
  for (const formation of ["gunTrips", "ucDoubles"]) {
    const s = m.engine.createSnap(setup(m, { formation, concept: "slantFlat", coverage: "cover3", auto: true }));
    m.engine.command(s, { type: "snap" });
    m.engine.step(s);
    const target = s.receivers.find((r) => r.readNum);
    assert.ok(m.engine.command(s, { type: "throw", id: target.id }), "the press is taken");
    const earliest = m.engine.earliestRelease(s);
    for (let i = 0; i < 120 && s.ball.state === "held" && s.phase === "live"; i++) m.engine.step(s);
    assert.ok(s.throwInfo && s.throwInfo.targetId === target.id, `${formation}: the early press was dropped`);
    assert.ok(s.throwInfo.t >= earliest && s.throwInfo.t < earliest + 0.65, `${formation}: thrown at ${s.throwInfo.t.toFixed(2)} (earliest ${earliest})`);
    assert.ok(s.throwInfo.commandT < earliest, "graded from when he pressed");
  }
});

test("a route is ready to be thrown once it is a quick one, or the receiver is past his first break", async () => {
  const m = await load();
  const { routeReady } = m.engine;
  assert.ok(routeReady({ route: null }), "no route: nothing to wait for");
  assert.ok(routeReady({ status: "settled", route: { key: "dig", depth: "mid", idx: 0 } }), "settled in his spot");
  assert.ok(routeReady({ route: { key: "slant", depth: "short", idx: 0 } }), "a short route from the snap");
  assert.ok(routeReady({ route: { key: "checkdown", depth: "mid", check: true, idx: 0 } }), "a checkdown from the snap");
  assert.ok(!routeReady({ route: { key: "dig", depth: "mid", idx: 0 } }) && routeReady({ route: { key: "dig", depth: "mid", idx: 1 } }), "the rest at the break");
  assert.ok(!routeReady({ route: { key: "screen", depth: "short", idx: 0 } }) && routeReady({ route: { key: "screen", depth: "short", idx: 1 } }), "a screen once he has slipped out");
  // The answer keys never throw a route before it is ready.
  // (A key's time is the press; the route has to be ready when the ball leaves.)
  const { windupOf } = await sim("key-clock.js");
  let n = 0;
  for (const [formation, concept, coverage] of [["gunTrips", "smash", "cover2"], ["ucDoubles", "yankee", "cover3"], ["gunTrey", "rbScreen", "cover1"], ["gunDoubles", "dagger", "cover4"]]) {
    const setup0 = setup(m, { seed: 7, formation, concept, kill: concept, coverage, auto: true });
    const an = m.oracle.analyzeSnap(setup0, { variants: 1 });
    for (const rd of an.reads) {
      const s = m.engine.createSnap(setup0);
      m.engine.command(s, { type: "snap" });
      const wind = windupOf(s), leaves = wind ? rd.idealT + wind + 1e-6 : rd.idealT;
      while (s.phase === "live" && s.t < leaves) m.engine.step(s);
      if (s.phase !== "live") continue;
      assert.ok(routeReady(s.byId[rd.id]), `${concept}: read ${rd.n} keyed at ${rd.idealT.toFixed(2)} before his route was ready`);
      n++;
    }
  }
  assert.ok(n >= 8);
});

test("a screen sets up a convoy: the line releases to the second level and the blocks hold", async () => {
  const m = await load();
  let n = 0;
  let comp = 0;
  let yac = 0;
  let olBlocks = 0;
  let dlTargets = 0;
  for (const formation of ["gunTrey", "ucDoubles"]) {
    for (const coverage of ["cover1", "cover3", "cover2", "cover4"]) {
      for (let seed = 1; seed <= 4; seed++) {
        const setup0 = setup(m, { seed, formation, concept: "rbScreen", kill: "stick", coverage, auto: true });
        const an = m.oracle.analyzeSnap(setup0, { variants: 1 });
        const rd = an.reads[0];
        const s = m.engine.createSnap({ ...setup0, throwSeed: seed });
        m.engine.command(s, { type: "snap" });
        assert.equal(s.screen.ol.length, 3, "three linemen release on an RB screen");
        let thrown = false;
        for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
          if (!thrown && s.phase === "live" && s.t >= rd.idealT) {
            m.engine.command(s, { type: "throw", id: rd.id, throwType: m.engine.autoThrowType(s, s.byId[rd.id]) });
            thrown = true;
          }
          m.engine.step(s);
          for (const id of s.screen.ol) {
            const e = s.byId[id].screenBlock.engaged;
            if (e) {
              olBlocks++;
              if (["DL", "EDGE"].includes(s.byId[e].pos)) dlTargets++;
            }
          }
        }
        n++;
        if (s.result.kind === "complete") {
          comp++;
          yac += s.result.yards - (s.catchPoint.y - s.los);
        }
      }
    }
  }
  assert.ok(comp / n >= 0.75, `${comp}/${n} complete`);
  assert.ok(yac / comp >= 5, `${(yac / comp).toFixed(1)} yards after the catch`);
  assert.ok(olBlocks > 0 && dlTargets === 0, "linemen block the second level and let the down linemen run by");
});

test("a checkdown leaks out inside the rush and catches it on the move", async () => {
  const m = await load();
  let n = 0;
  let comp = 0;
  let yards = 0;
  for (const coverage of ["cover1", "cover3", "cover2", "cover4"]) {
    for (let seed = 1; seed <= 8; seed++) {
      const s = m.engine.createSnap(setup(m, { seed, formation: "gunDoubles", concept: "smash", kill: "stick", coverage, auto: true, throwSeed: seed }));
      m.engine.command(s, { type: "snap" });
      const back = s.receivers.find((r) => r.route && r.route.key === "checkdown");
      if (!back) continue;
      while (s.phase === "live" && (s.t < s.lastBeat + 0.2 || back.status === "check")) m.engine.step(s);
      if (s.phase !== "live" || back.status === "blocking") continue;
      // The lead waits out a check-release instead of aiming at the settle spot.
      m.engine.command(s, { type: "throw", id: back.id, throwType: m.engine.autoThrowType(s, back) });
      for (let i = 0; i < 1500 && s.phase !== "dead"; i++) m.engine.step(s);
      n++;
      if (s.result.kind === "complete") {
        comp++;
        yards += s.result.yards;
      }
    }
  }
  assert.ok(n >= 12, `${n} checkdowns`);
  assert.ok(comp / n >= 0.65, `${comp}/${n} complete`);
  assert.ok(yards / n >= 3, `${(yards / n).toFixed(1)} yards a throw`);
});

test("the angle route can be thrown through its break back inside", async () => {
  const m = await load();
  let n = 0;
  let comp = 0;
  let cutBy = [];
  for (const coverage of ["cover3", "cover2", "cover1", "cover4"]) {
    for (let seed = 1; seed <= 4; seed++) {
      const base = setup(m, { seed, formation: "gunTrey", concept: "texas", kill: "stick", coverage, down: 3, togo: 4, auto: true });
      const probe = m.engine.createSnap(base);
      m.engine.command(probe, { type: "snap" });
      const a = probe.receivers.find((r) => r.route && r.route.key === "angle");
      for (let i = 0; i < 300 && probe.phase === "live" && a.route.idx < 2; i++) m.engine.step(probe);
      cutBy.push(probe.t);
      for (const at of [1.3, 1.6]) {
        const s = m.engine.createSnap({ ...base, throwSeed: seed });
        m.engine.command(s, { type: "snap" });
        const r = s.byId[a.id];
        let thrown = false;
        for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
          if (!thrown && s.phase === "live" && s.t >= at) {
            m.engine.command(s, { type: "throw", id: r.id, throwType: m.engine.autoThrowType(s, r) });
            thrown = true;
          }
          m.engine.step(s);
        }
        n++;
        if (s.result.kind === "complete") comp++;
      }
    }
  }
  assert.ok(Math.max(...cutBy) < 2.5, `he makes his inside cut by ${Math.max(...cutBy).toFixed(2)} s (he used to circle his landmark)`);
  assert.ok(comp / n >= 0.45, `thrown on the break: ${comp}/${n} complete`);
});

test("the lead knows he brakes into sharp cuts and stops", async () => {
  const m = await load();
  const errs = [];
  for (const [concept, formation] of [["texas", "gunTrey"], ["curlFlat", "gunDoubles"], ["drive", "ucDoubles"], ["smash", "gunDoubles"]]) {
    for (const coverage of ["cover3", "cover1"]) {
      for (const t0 of [0.8, 1.1, 1.4, 1.7]) {
        const s = m.engine.createSnap(setup(m, { formation, concept, kill: "stick", coverage, auto: true }));
        m.engine.command(s, { type: "snap" });
        while (s.phase === "live" && s.t < t0) m.engine.step(s);
        const preds = s.receivers.filter((r) => r.route && !r.route.block && r.status === "route").map((r) => ({ r, idx: r.route.idx, p: m.engine.predictRoute(r, 0.6, s) }));
        const t1 = s.t + 0.6;
        while (s.phase === "live" && s.t < t1) m.engine.step(s);
        if (s.phase !== "live") continue;
        for (const { r, idx, p } of preds) if (r.route.idx !== idx) errs.push(Math.hypot(p.x - r.x, p.y - r.y));
      }
    }
  }
  errs.sort((a, b) => a - b);
  assert.ok(errs.length >= 20, `${errs.length} cuts`);
  assert.ok(errs[Math.floor(errs.length / 2)] < 0.5, `median lead error through a cut ${errs[Math.floor(errs.length / 2)].toFixed(2)} yd`);
});

test("an RB screen from under center is caught as often as from the gun", async () => {
  const m = await load();
  const rate = {};
  for (const formation of ["ucDoubles", "gunTrey"]) {
    let n = 0;
    let comp = 0;
    for (const coverage of ["cover3", "cover1", "cover2", "cover4"]) {
      for (let seed = 1; seed <= 25; seed++) {
        const base = setup(m, { seed, formation, concept: "rbScreen", kill: "stick", coverage, auto: true });
        const rd = m.oracle.analyzeSnap(base, { variants: 4 }).reads[0];
        const s = m.engine.createSnap({ ...base, throwSeed: seed });
        m.engine.command(s, { type: "snap" });
        let thrown = false;
        for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
          if (!thrown && s.phase === "live" && s.t >= rd.idealT) {
            m.engine.command(s, { type: "throw", id: rd.id, throwType: m.engine.autoThrowType(s, s.byId[rd.id]) });
            thrown = true;
          }
          m.engine.step(s);
        }
        n++;
        if (s.result.kind === "complete") comp++;
      }
    }
    assert.ok(comp / n >= 0.78, `${formation}: ${comp}/${n} complete`);
    rate[formation] = comp / n;
  }
  assert.ok(Math.abs(rate.ucDoubles - rate.gunTrey) <= 0.08, `under center ${(100 * rate.ucDoubles).toFixed(0)}%, gun ${(100 * rate.gunTrey).toFixed(0)}%`);
});

test("jet motion and screens: the named jet sweep screen goes away from the jet; other screens don't draw a jet", async () => {
  const m = await load();
  const books = await sim("playbooks.js");
  const play = books.PLAYBOOKS.shanahan.plays.find((p) => p.concept === "rbScreen" && p.formations.includes("gunTrey"));
  assert.equal(play.motion, "jet");
  assert.ok(!Object.values(books.PLAYBOOKS).some((b) => b.plays.some((p) => /jet/i.test(p.name) && p.motion !== "jet")), "a play named for the jet has the jet");
  let checked = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const s = m.engine.createSnap(setup(m, { seed, formation: "gunTrey", concept: "rbScreen", kill: "stick", coverage: "cover3", auto: true, book: books.bookSetup("shanahan", play) }));
    assert.equal(s.motionType, "jet", "the call names the jet, so he goes");
    m.engine.command(s, { type: "set" });
    for (let i = 0; i < 900 && s.phase === "presnap" && !m.engine.readyToSnap(s); i++) m.engine.step(s);
    if (s.phase === "presnap") m.engine.command(s, { type: "snap" });
    if (!s.screen) continue;
    assert.equal(s.screen.side, -s.motion.dir, "the screen goes back against the jet");
    checked++;
    const plain = m.engine.createSnap(setup(m, { seed, formation: "ucDoubles", concept: "rbScreen", kill: "stick", coverage: "cover3", auto: true, book: books.bookSetup("shanahan", { name: "RB Screen" }) }));
    assert.notEqual(plain.motionType, "jet");
  }
  assert.ok(checked >= 8);
});

test("a designed boot keeps its routes, and a rusher trailing the rollout doesn't read as a hurry", async () => {
  const m = await load();
  let frames = 0;
  let hurried = 0;
  let boots = 0;
  for (const coverage of ["cover3", "cover1", "cover2", "cover4"]) {
    for (let seed = 1; seed <= 8; seed++) {
      const s = m.engine.createSnap(setup(m, { seed, formation: "iPro", concept: "paBoot", kill: "stick", coverage, auto: true }));
      m.engine.command(s, { type: "snap" });
      for (let i = 0; i < 60 * 3.4 && s.phase === "live"; i++) {
        m.engine.step(s);
        if (s.t > 1 && s.t < 2.6) {
          frames++;
          if (s.pressure.level === "hurried") hurried++;
        }
      }
      boots++;
      assert.ok(!s.scramble, `seed ${seed} ${coverage}: the boot roll started the scramble drill`);
    }
  }
  assert.ok(boots >= 30);
  assert.ok(hurried / frames < 0.18, `hurried on ${((100 * hurried) / frames).toFixed(0)}% of rollout frames`);
});

test("a screen against man coverage is a good call, not a long gain every time", async () => {
  const m = await load();
  for (const [concept, formation, max] of [["bubbleScreen", "gunTrips", 14], ["rbScreen", "ucDoubles", 12.5]]) {
    let n = 0;
    let yards = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const base = setup(m, { seed, formation, concept, kill: "stick", coverage: "cover1", auto: true });
      const rd = m.oracle.analyzeSnap(base, { variants: 1 }).reads[0];
      const s = m.engine.createSnap({ ...base, throwSeed: seed });
      m.engine.command(s, { type: "snap" });
      let thrown = false;
      for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
        if (!thrown && s.phase === "live" && s.t >= rd.idealT) {
          m.engine.command(s, { type: "throw", id: rd.id, throwType: m.engine.autoThrowType(s, s.byId[rd.id]) });
          thrown = true;
        }
        m.engine.step(s);
      }
      n++;
      if (s.result.kind === "complete" || s.result.kind === "sack") yards += s.result.yards;
    }
    const ypa = yards / n;
    assert.ok(ypa > 4 && ypa < max, `${concept} from ${formation} vs Cover 1: ${ypa.toFixed(1)} yd a throw`);
  }
});

test("the line vocabulary: each playbook has its own codes, plenty of spares, nothing that sounds like a play", async () => {
  const codes = await sim("audible-codes.js");
  assert.equal(codes.killWord("shanahan"), "Kill", "Kill, kill! is the kill call players know");
  const books = await sim("playbooks.js");
  const { CONCEPTS } = await sim("offense.js");
  const names = new Set(Object.values(CONCEPTS).map((c) => c.name.toLowerCase()));
  for (const id of Object.keys(books.PLAYBOOKS)) {
    const b = codes.CODE_BOOKS[id];
    assert.ok(b, `${id} has a code book`);
    assert.ok(b.codes.length >= 2 * codes.AUDIBLE_PLAYS.length, `${id}: ${b.codes.length} candidates`);
    const words = [...b.kill, ...b.codes];
    assert.ok(!words.some((w) => /^s/i.test(w)), `${id}: a word starts with s`);
    assert.equal(new Set(words.map((w) => w.toLowerCase())).size, words.length, `${id}: duplicate words`);
    assert.ok(!words.some((w) => names.has(w.toLowerCase())), `${id}: a code is a play name`);
    for (const k of codes.AUDIBLE_PLAYS) assert.ok(codes.codeFor(id, k), `${id}: no code for ${k}`);
    const live = new Set(codes.AUDIBLE_PLAYS.map((k) => codes.codeFor(id, k)));
    const cadence = new Set(codes.CADENCE_WORDS.map((w) => w.toLowerCase()));
    for (const w of live) assert.ok(!cadence.has(w.toLowerCase()), `${id}: "${w}" is in his cadence, so it can't be a live code`);
    assert.ok(!cadence.has(codes.killWord(id).toLowerCase()), `${id}: the kill word is a cadence word`);
    assert.ok(codes.dummyCodes(id).every((w) => !live.has(w)), `${id}: a dummy is a live code`);
  }
});

test("at the line he never names the coming play: kill word, check codes, dead codes", async () => {
  const m = await load();
  const codes = await sim("audible-codes.js");
  const books = await sim("playbooks.js");
  const grading = await sim("grading.js");
  const { CONCEPTS } = await sim("offense.js");
  const nameIn = (text) => Object.values(CONCEPTS).some((c) => text.toLowerCase().includes(c.name.toLowerCase()));
  for (const id of Object.keys(books.PLAYBOOKS)) {
    const book = books.bookSetup(id, { name: "test" });
    const s = m.engine.createSnap(setup(m, { concept: "stick", kill: "verts", coverage: "cover3", auto: true, book }));
    m.engine.command(s, { type: "set" });
    for (let i = 0; i < 60; i++) m.engine.step(s);
    m.engine.command(s, { type: "dummy" });
    m.engine.command(s, { type: "kill" });
    const target = s.audibles.find((k) => codes.codeFor(id, k));
    m.engine.command(s, { type: "audible", concept: target });
    const said = s.events.filter((e) => ["kill", "audible", "dummy"].includes(e.kind));
    assert.equal(said.length, 3, said.map((e) => e.kind).join(","));
    for (const e of said) assert.ok(!nameIn(e.text), `${id} ${e.kind}: "${e.text}" names a play`);
    const kw = codes.killWord(id);
    assert.ok(said.find((e) => e.kind === "kill").text.startsWith(kw), `${id}: the kill is "${kw}"`);
    assert.ok(said.find((e) => e.kind === "audible").text.includes(codes.codeFor(id, target)));
    const dummy = said.find((e) => e.kind === "dummy").text.split("!")[0];
    assert.ok(codes.dummyCodes(id).includes(dummy), `${id}: dummy "${dummy}" is a dead code`);
    m.engine.command(s, { type: "snap" });
    for (let i = 0; i < 60 * 6 && s.phase !== "dead"; i++) m.engine.step(s);
    if (s.result && s.result.kind !== "delay") {
      const g = grading.gradeSnap(s);
      assert.ok(g.notes.some((n) => n.includes(codes.codeFor(id, target)) && n.includes(CONCEPTS[target].name)), `${id}: the tape explains the code`);
    }
  }
});

test("a throwaway is just an incompletion, pressure or not", async () => {
  const m = await load();
  for (const blockers of [false, true]) {
    const s = m.engine.createSnap(setup(m, { coverage: "cover0" }));
    m.engine.command(s, { type: "snap" });
    for (let i = 0; i < 60; i++) m.engine.step(s);
    if (blockers) for (const r of s.receivers) r.status = "blocking";
    s.pressure.level = "hurried";
    m.engine.command(s, { type: "throwAway" });
    for (let i = 0; i < 600 && s.phase !== "dead"; i++) m.engine.step(s);
    assert.equal(s.result.kind, "incomplete");
  }
});

test("the daily is the same five snaps for everyone on a date", async () => {
  const m = await load();
  const knobs = m.knobs.KNOBS;
  const a = m.game.createGame("daily", knobs, { dateKey: "2026-12-10" });
  const b = m.game.createGame("daily", knobs, { dateKey: "2026-12-10" });
  assert.equal(a.scenarios.length, 5);
  assert.deepEqual(
    a.scenarios.map((s) => [s.concept, s.coverage, s.los, s.down]),
    b.scenarios.map((s) => [s.concept, s.coverage, s.los, s.down])
  );
});

test("a full daily plays through, every play grade is a half point from -2 to +2, and the day is 0 to 100", async () => {
  const m = await load();
  const g = m.game.createGame("daily", m.knobs.KNOBS, { dateKey: "2026-12-10" });
  while (!g.over) {
    const sc = m.game.nextScenario(g);
    const s = m.game.startSnap(g, sc);
    runToEnd(m, s, 1.3);
    const entry = m.game.recordSnap(g, sc, s);
    const p = entry.grade.play;
    assert.ok(p === null || (p >= -2 && p <= 2 && Number.isInteger(p * 2)), `${p}`);
    assert.ok(typeof entry.grade.why === "string" && entry.grade.why.length, "every grade says why");
  }
  assert.equal(g.snaps.length, 5);
  const day = m.game.gameGrade(g);
  assert.ok(day >= 0 && day <= 100, `${day}`);
});

test("a perfect passer rating is 158.3", async () => {
  const m = await load();
  const r = m.grading.passerRating({ att: 10, comp: 10, yds: 200, td: 2, ints: 0 });
  assert.ok(Math.abs(r - 158.33) < 0.01);
});

test("terminology systems speak the same play differently", async () => {
  const m = await load();
  const base = { formation: "gunDoubles", dir: 1, concept: "smash", kill: "slantFlat", slide: -1, count: 1 };
  const wc = m.offense.buildCall({ ...base, system: "westCoast" }).map((t) => t.text);
  const cor = m.offense.buildCall({ ...base, system: "coryell" }).map((t) => t.text);
  const air = m.offense.buildCall({ ...base, system: "airRaid" }).map((t) => t.text);
  assert.ok(wc.includes("Smash") && wc.includes("11"));
  assert.ok(cor.includes("070"), `Coryell digits for X, Y, Z on Smash: ${cor}`);
  assert.ok(air.includes("Smash") && !air.includes("11"));
});

test("the zone read rewards reading the end", async () => {
  const m = await load();
  let right = 0;
  let wrong = 0;
  for (let k = 0; k < 8; k++) {
    for (const keep of [true, false]) {
      const s = m.engine.createSnap(setup(m, { seed: 300 + k, formation: "gunDoubles", concept: "zoneRead", kill: "slantFlat", coverage: "cover2", auto: true }));
      m.engine.command(s, { type: "snap" });
      for (let i = 0; i < 1200 && s.phase !== "dead"; i++) {
        if (keep && s.t > 0.4 && !s.qbPulled) m.engine.command(s, { type: "keep" });
        m.engine.step(s);
      }
      const g = m.grading.gradeSnap(s);
      if (keep === s.endCrash) right += g.play;
      else wrong += g.play;
    }
  }
  assert.ok(right > wrong, `right reads ${right} vs wrong reads ${wrong}`);
});

test("an audible changes the play and a late one can bust", async () => {
  const m = await load();
  const s = m.engine.createSnap(setup(m));
  const pick = s.audibles[0];
  assert.equal(s.audibles.length, 4);
  assert.ok(!s.audibles.includes(s.concept));
  assert.ok(m.engine.command(s, { type: "audible", concept: pick }));
  assert.equal(s.concept, pick);
  assert.equal(m.engine.command(s, { type: "audible", concept: s.audibles[1] }), false);
});

test("the page's static title and preview tags carry the brand name", async () => {
  const { BRAND } = await import(pathToFileURL(path.join(__dirname, "..", "qb", "js", "brand.js")).href);
  const html = require("node:fs").readFileSync(path.join(__dirname, "..", "qb", "index.html"), "utf8");
  assert.ok(html.includes(`<title>${BRAND.name}:`), "index.html <title> must match BRAND.name");
  assert.ok(html.includes(`og:title" content="${BRAND.name}"`), "og:title must match BRAND.name");
});

test("the answer key is throwable on rhythm", async () => {
  const m = await load();
  const { g, scenarios } = await scenarioSet(m, 11, 20);
  let onBeat = 0;
  let total = 0;
  for (const sc of scenarios) {
    const setup = m.game.snapSetup(g, sc);
    const a = m.oracle.analyzeSnap(setup, { variants: 2 });
    if (!a || !a.reads.length) continue;
    total += 1;
    const t = a.reads[0].idealT;
    if (t <= a.lastBeat + setup.knobs.rhythmWidth + 0.05) onBeat += 1;
  }
  assert.ok(onBeat / total >= 0.8, `${onBeat}/${total} best releases inside the rhythm window`);
});

test("play-action is only as good as the fake: the rush and the boot end play the run read", async () => {
  const m = await load();
  const { fakeRead, FAKE_NEUTRAL } = m.defense;
  // The engine's own run read leaves the rush and the boot end as they were.
  assert.equal(FAKE_NEUTRAL, m.knobs.KNOBS.runCredibility);
  assert.equal(fakeRead(FAKE_NEUTRAL).rushTime, 1);
  assert.equal(fakeRead(FAKE_NEUTRAL).contain, 0.4);
  assert.deepEqual(fakeRead(undefined), fakeRead(FAKE_NEUTRAL));
  let prev = fakeRead(0);
  for (let read = 0.05; read <= 1.001; read += 0.05) {
    const f = fakeRead(read);
    assert.ok(f.rushTime >= prev.rushTime && f.contain <= prev.contain && f.addOnDelay >= prev.addOnDelay, `run read ${read.toFixed(2)}`);
    assert.ok(f.rushTime >= 0.75 && f.rushTime <= 1.2 && f.contain >= 0.15 && f.contain <= 0.8);
    prev = f;
  }
  // The same snap against a defense playing pass and one playing run: every
  // blocked rusher takes longer to win when the fake was bought.
  let slower = 0;
  let stayed = { pass: 0, run: 0 };
  for (let seed = 1; seed <= 60; seed++) {
    const snapAt = (runCredibility, concept, formation) => {
      const s = m.engine.createSnap(setup(m, { seed, formation, concept, kill: "stick", coverage: "cover3", runCredibility }));
      m.engine.command(s, { type: "snap" });
      return s;
    };
    const pass = snapAt(0.25, "yankee", "iPro");
    const run = snapAt(0.95, "yankee", "iPro");
    assert.equal(pass.rushers.length, run.rushers.length);
    for (let i = 0; i < pass.rushers.length; i++) {
      const a = pass.rushers[i].rush.winT;
      const b = run.rushers[i].rush.winT;
      if (!Number.isFinite(a)) continue;
      assert.ok(b >= a, `seed ${seed}: ${pass.rushers[i].role} wins in ${a.toFixed(2)} playing pass, ${b.toFixed(2)} playing run`);
      if (b > a * 1.2) slower++;
    }
    // A dropback has no fake: the run read doesn't touch its rush.
    const d1 = snapAt(0.25, "stick", "gunTrips");
    const d2 = snapAt(0.95, "stick", "gunTrips");
    assert.equal(d1.fake, null);
    assert.deepEqual(d1.rushers.map((r) => r.rush.winT), d2.rushers.map((r) => r.rush.winT));
    // The boot's unblocked end.
    for (const [key, cred] of [["pass", 0.25], ["run", 0.95]]) if (snapAt(cred, "paBoot", "iPro").containId) stayed[key]++;
  }
  assert.ok(slower > 60, `${slower} rushers were clearly slower against a bought fake`);
  assert.ok(stayed.pass >= 30 && stayed.run <= 16, `the boot end stayed home on ${stayed.pass} of 60 playing pass and ${stayed.run} of 60 playing run`);
});

test("a linebacker who bit on the fake has to find the ball before he adds on", async () => {
  const m = await load();
  let checked = 0;
  for (let seed = 1; seed <= 40 && checked < 6; seed++) {
    const at = (runCredibility) => {
      // (A linebacker adds on only when that gives the rush a man the protection
      // can't block: Leak Shot against Cover 0, six blocking six.)
      const s = m.engine.createSnap(setup(m, { seed, formation: "ucDoubles", concept: "leakShot", kill: "stick", coverage: "cover0", runCredibility }));
      m.engine.command(s, { type: "snap" });
      const lb = s.defense.find((d) => d.ai.assign.hug && s.byId[d.ai.assign.targetId] && s.byId[d.ai.assign.targetId].status === "blocking");
      if (!lb) return null;
      let addedAt = null;
      let deepest = Infinity;
      for (let i = 0; i < 400 && s.phase !== "dead"; i++) {
        m.engine.step(s);
        if (!lb.rush) deepest = Math.min(deepest, lb.y - s.los);
        else if (addedAt === null) addedAt = s.t;
      }
      return { addedAt, deepest, due: lb.ai.addOnAt, fake: s.drop.fake };
    };
    const pass = at(0.25);
    const run = at(0.9);
    if (!pass || !run || pass.addedAt === null || run.addedAt === null) continue;
    checked++;
    // He comes when he has found the ball, later the harder he bit, and he
    // waits in his run fit, not in the backfield.
    assert.ok(run.addedAt >= run.due - 0.02 && run.addedAt < run.due + 0.3, `seed ${seed}: added on at ${run.addedAt.toFixed(2)}, due ${run.due.toFixed(2)}`);
    assert.ok(run.addedAt > pass.addedAt + 0.6, `seed ${seed}: ${pass.addedAt.toFixed(2)} playing pass, ${run.addedAt.toFixed(2)} playing run`);
    assert.ok(run.deepest > 0.5, `seed ${seed}: he waited ${run.deepest.toFixed(1)} yards past the line`);
    assert.ok(run.due > run.fake + 1);
  }
  assert.ok(checked >= 4, `${checked} snaps with a linebacker adding on`);
});

test("third and short: an underneath zone defender cuts the crosser, then carries him", async () => {
  const m = await load();
  let cuts = 0;
  let slowed = 0;
  let carried = 0;
  let checked = 0;
  let led = 0;
  let tried = 0;
  const coverages = ["cover3", "cover2", "cover4"];
  // Thirty snaps, and more if the counts below are still short.
  for (let seed = 1; seed <= 80 && (seed <= 30 || cuts < 20 || slowed < 12 || checked < 8 || carried < 8); seed++) {
    const coverage = coverages[seed % 3];
    const at = (down, togo, hold = null) => {
      const s = m.engine.createSnap(setup(m, { seed, formation: "gunDoubles", concept: "drive", kill: "stick", coverage, down, togo, auto: true }));
      m.engine.command(s, { type: "snap" });
      // No rush, so a sack can't end the carry early.
      s.rushers = [];
      const r = s.offense.find((p) => p.routeKey === "shallow");
      assert.ok(r.crosser, "the shallow is a crosser");
      assert.ok(!s.offense.some((p) => p.crosser && (p.routeKey === "flat" || p.routeKey === "checkdown" || p.pos === "RB")), "a flat or a back's route is not a crosser");
      const side = Math.sign(r.home.x - s.ballX);
      const across = (x) => (s.ballX - x) * side;
      const legs = r.route.run.legs;
      const window = across(legs[legs.length - 1].bx);
      const log = { r, window, track: [], held: 0, deepestHeld: 0, cutter: null, hit: null, freeAt: null, gapAfter: [], predictErr: null };
      let pending = null;
      const until = 200 / 60 + s.clock.shift;
      while (s.t < until && s.phase === "live") {
        // `by` only has to be a body within reach for the hold to last.
        if (hold && !log.hit && window - across(r.x) < 8) {
          r.contact = { by: r.id, until: s.t + hold.time };
          r.held = hold.share;
        }
        m.engine.step(s);
        log.track.push([s.t, across(r.x)]);
        const d = s.defense.find((x) => x.ai.cut && x.ai.cut.targetId === r.id);
        if (d && !log.cutter) log.cutter = d;
        if (r.held < 1) {
          if (!log.hit) log.hit = { at: across(r.x), share: r.held, time: r.contact.until - s.t };
          log.held += 1 / 60;
          log.deepestHeld = Math.max(log.deepestHeld, r.y - s.los);
          assert.equal(r.held, 0.45);
          // The quarterback's lead knows he's being held up.
          if (!pending && r.contact && r.contact.until - s.t > 0.3) pending = { at: s.t + 0.5, spot: m.engine.predictRoute(r, 0.5, s), legs: r.route.run.legs };
        } else if (log.held > 0 && log.freeAt === null) log.freeAt = s.t;
        if (pending && s.t >= pending.at - 1e-6) {
          // A lead can't foresee him choosing another window meanwhile.
          if (pending.legs === r.route.run.legs && r.status === "route") log.predictErr = Math.hypot(pending.spot.x - r.x, pending.spot.y - r.y);
          pending = { at: Infinity };
        }
        if (log.cutter && log.freeAt !== null && s.t > log.freeAt + 0.3 && s.t < log.freeAt + 1.0 && r.status === "route") log.gapAfter.push(Math.hypot(log.cutter.x - r.x, log.cutter.y - r.y));
      }
      return log;
    };
    const reached = (log, x) => {
      const p = log.track.find((q) => q[1] > x);
      return p ? p[0] : null;
    };
    const name = `seed ${seed} vs ${coverage}`;
    const lead = (log) => {
      if (log.predictErr === null) return;
      led++;
      assert.ok(log.predictErr < 1.2, `${name}: the lead was ${log.predictErr.toFixed(1)} yards off a held receiver`);
    };
    // Held in stride, well before he brakes for his window: he gets to a
    // spot three yards on later than he would uncut.
    const delay = (free, held) => {
      if (!held.hit || held.held < 0.55 || free.window - held.hit.at < 6) return;
      const a = reached(free, held.hit.at + 3);
      const b = reached(held, held.hit.at + 3);
      if (a === null || b === null) return;
      checked++;
      assert.ok(b > a + 0.12, `${name}: three yards on at ${a.toFixed(2)} uncut, ${b.toFixed(2)} cut`);
    };
    const first = at(1, 10);
    const third = at(3, 3);
    // First and ten: nobody cuts anybody, and nobody is ever held up.
    assert.equal(first.cutter, null, `${name}: cut on first and ten`);
    assert.equal(first.held, 0);
    if (!third.cutter) continue;
    cuts++;
    const zone = third.cutter.ai.assign;
    assert.equal(zone.t, "zone", "the cutter is a zone defender, and stays one on the call sheet");
    if (third.held > 0) {
      slowed++;
      assert.ok(third.held <= 0.62, `${name}: held ${third.held.toFixed(2)} s`);
      assert.ok(third.deepestHeld <= 6.05, `${name}: held ${third.deepestHeld.toFixed(1)} yards downfield`);
      lead(third);
      delay(first, third);
      // Most collisions now come as he brakes for his window, so the same
        // hold is also tried on the uncut snap while he is in stride.
        if (third.held >= 0.55 && tried < 10) {
          tried++;
        const again = at(1, 10, third.hit);
        lead(again);
        delay(first, again);
      }
      if (third.gapAfter.length) {
        carried++;
        const mean = third.gapAfter.reduce((a, b) => a + b, 0) / third.gapAfter.length;
        // A linebacker on a slot receiver: on his hip, a step or two behind.
        assert.ok(mean < 4.5, `${name}: he let the crosser ${mean.toFixed(1)} yards away after the collision`);
      }
    }
  }
  assert.ok(cuts >= 20, `${cuts} shallows were cut`);
  assert.ok(slowed >= 12 && checked >= 8 && carried >= 8 && led >= 8, `${slowed} collisions, ${checked} timed, ${carried} carries, ${led} leads`);
});

test("third and short: man coverage and other downs play as before", async () => {
  const m = await load();
  for (let seed = 1; seed <= 12; seed++) {
    for (const [coverage, down, togo] of [["cover0", 3, 3], ["cover3", 2, 3], ["cover3", 3, 5], ["cover2", 1, 10]]) {
      const s = m.engine.createSnap(setup(m, { seed, formation: "gunDoubles", concept: "drive", kill: "stick", coverage, down, togo, auto: true }));
      m.engine.command(s, { type: "snap" });
      for (let i = 0; i < 200 && s.phase === "live"; i++) {
        m.engine.step(s);
        assert.ok(!s.defense.some((d) => d.ai.cut), `${coverage} on ${down} and ${togo}`);
        assert.ok(s.receivers.every((r) => r.held === 1 && !r.contact));
      }
    }
  }
});

test("a called motion: the call names who moves and how, or that nobody does", async () => {
  const m = await load();
  const { motionMen, motionAllowed } = m.offense;
  // Who can go: the inside receiver away from the call, else the one to it, else the flanker; an inline tight end shifts.
  assert.equal(motionMen("gunDoubles").motion.role, "b2");
  assert.equal(motionMen("iPro").motion.role, "f1");
  assert.equal(motionMen("iPro").shift.pos, "TE");
  assert.equal(motionMen("gunEmpty").shift, null);
  assert.ok(motionAllowed("gunDoubles", "orbit") && !motionAllowed("ucDoubles", "orbit"), "the orbit needs the gun");
  assert.ok(motionAllowed("gunDoubles", "none") && !motionAllowed("gunDoubles", "moonwalk") && !motionAllowed("gunEmpty", "shift"));
  for (let seed = 1; seed <= 20; seed++) {
    const at = (motion, over = {}) => m.engine.createSnap(setup(m, { seed, formation: "gunDoubles", concept: "stick", kill: "verts", motion, ...over }));
    const none = at(null);
    assert.equal(none.motionMan, null);
    assert.equal(none.motionType, null);
    for (const type of ["jet", "across", "return", "orbit"]) {
      const s = at({ type });
      assert.equal(s.byId[s.motionMan].role, "b2", type);
      assert.equal(s.motionType, type);
      assert.ok(s.call.some((t) => t.kind === "motion"), "the call says the motion");
    }
    assert.equal(at({ type: "jet", role: "f2" }).byId[at({ type: "jet", role: "f2" }).motionMan].role, "f2", "the call can name the man");
    assert.equal(at({ type: "moonwalk" }).motionMan, null);
    assert.equal(at({ type: "shift" }, { formation: "gunSpread10" }).motionMan, null, "no tight end to shift in Gun Spread");
    const shift = at({ type: "shift" }, { formation: "aceTwins", concept: "stick" });
    assert.equal(shift.byId[shift.motionMan].pos, "TE");
  }
  // The called motion runs before the snap, and no motion means the ball can come at once.
  const run = (motion) => {
    const s = m.engine.createSnap(setup(m, { seed: 3, formation: "gunDoubles", concept: "stick", kill: "verts", motion, auto: true, playClock: 20 }));
    m.engine.command(s, { type: "set" });
    let steps = 0;
    while (s.phase === "presnap" && !m.engine.readyToSnap(s) && steps++ < 900) m.engine.step(s);
    return { s, steps };
  };
  assert.ok(run(null).steps < 5, "no motion: ready as soon as they're set");
  const moved = run({ type: "across" });
  assert.ok(moved.steps > 30 && moved.s.motion && moved.s.motion.done, "the motion ran and finished");
});

test("a shift-system book runs its shift check if and only if a man actually shifts", async () => {
  const m = await load();
  const books = await sim("playbooks.js");
  const book = books.bookSetup("johnson", null);
  assert.ok(book.mechanics.includes("shiftSystem"));
  const run = (over) => {
    const s = m.engine.createSnap(setup(m, { seed: 5, formation: "aceTwins", concept: "stick", kill: "verts", book, auto: true, playClock: 20, ...over }));
    m.engine.command(s, { type: "set" });
    for (let i = 0; i < 900 && s.phase === "presnap" && !m.engine.readyToSnap(s); i++) m.engine.step(s);
    return s;
  };
  const rolled = run({});
  const rolledShifts = !!(rolled.motionMan && rolled.motionType === "shift");
  assert.equal(!!rolled.shifts, rolledShifts, "engine-rolled call shifts iff motion is shift");
  const noMot = run({ motion: null });
  assert.ok(!noMot.shifts && noMot.shiftT === undefined && !noMot.revealUntil, "no motion called: no shift bark, lockout, or reveal");
  assert.ok(noMot.t < 0.1, `no motion called: ready immediately (${noMot.t.toFixed(2)} s)`);
  const across = run({ motion: { type: "across" } });
  assert.ok(!across.shifts && across.shiftT === undefined && !across.revealUntil, "non-shift motion called: no shift bark, lockout, or reveal");
  const sh = run({ motion: { type: "shift" } });
  assert.equal(sh.shifts, 1, "a shift called: they shift");
  assert.ok(sh.shiftT !== undefined && sh.revealUntil > 0, "a shift called: lockout and reveal fire");
});

test("a called protection and tag are part of the play: who blocks, who runs what, who is the first look", async () => {
  const m = await load();
  const { maxProtectors, calledRoutes, conceptRoutes } = m.offense;
  assert.deepEqual(maxProtectors("stick", "aceTwins"), ["rb", "f2"]);
  assert.deepEqual(maxProtectors("stick", "gunEmpty"), [], "nobody to keep in from empty");
  assert.deepEqual(calledRoutes("stick", "gunTrips").routes, conceptRoutes("stick", "gunTrips"), "no protection or tag: the concept as drawn");
  assert.equal(calledRoutes("stick", "gunTrips", { tag: { role: "b1", route: "nonsense" } }).first, null);
  const base = m.engine.createSnap(setup(m, { formation: "aceTwins", concept: "stick", kill: "verts" }));
  const max = m.engine.createSnap(setup(m, { formation: "aceTwins", concept: "stick", kill: "verts", protection: "max" }));
  for (const role of ["rb", "f2"]) {
    assert.equal(max.byRole[role].routeKey, "block", role);
    assert.ok(!max.reads.some((r) => r.role === role), `${role} is not a read`);
  }
  assert.equal(max.reads.length, base.reads.filter((r) => r.role !== "rb" && r.role !== "f2").length);
  const num = (s) => Number(s.call.find((t) => t.kind === "protection").text.split(" ")[0]);
  assert.ok(num(max) > num(base), `the call counts the extra blockers: ${num(base)} to ${num(max)}`);
  // It is the call, not a change at the line: the answer key still applies.
  assert.ok(!max.maxProtect && !Object.keys(max.hotRoutes).length);
  const an = m.oracle.analyzeSnap(setup(m, { formation: "aceTwins", concept: "stick", kill: "verts", protection: "max", auto: true }), { variants: 1 });
  assert.ok(an && an.reads.length && an.reads.every((r) => !["rb", "f2"].includes(max.byId[r.id].role)), "the answer key runs the called protection");
  // Scat: the checking back is out on a swing.
  const scat = m.engine.createSnap(setup(m, { formation: "gunTrips", concept: "stick", kill: "verts", protection: "scat" }));
  assert.equal(m.engine.createSnap(setup(m, {})).byRole.rb.routeKey, "checkdown");
  assert.equal(scat.byRole.rb.routeKey, "swing");
  // Check-release: the back the concept keeps in checks his man, then leaks out as the last look.
  const { checkReleaser } = m.offense;
  assert.equal(checkReleaser("yankee", "iPro"), "rb", "the tailback before the fullback");
  assert.equal(checkReleaser("stick", "gunTrips"), null, "the back is already out");
  assert.equal(checkReleaser("stick", "gunEmpty"), null, "no back");
  const drawn = m.engine.createSnap(setup(m, { formation: "iPro", concept: "yankee", kill: "yankee" }));
  const check = m.engine.createSnap(setup(m, { formation: "iPro", concept: "yankee", kill: "yankee", protection: "check" }));
  assert.equal(drawn.byRole.rb.routeKey, "block");
  assert.equal(check.byRole.rb.routeKey, "checkdown");
  assert.equal(check.byRole.b2.routeKey, "block", "the fullback still blocks");
  assert.deepEqual(check.reads.map((r) => r.role), [...drawn.reads.map((r) => r.role), "rb"]);
  assert.equal(num(check), num(drawn), "a checking back still counts in the protection");
  assert.deepEqual(m.engine.createSnap(setup(m, { protection: "check" })).reads.map((r) => r.role), m.engine.createSnap(setup(m, {})).reads.map((r) => r.role), "nobody to release: the concept as drawn");
  // He helps first and is out underneath by the time the quarterback is at the top of his drop.
  m.engine.command(check, { type: "snap" });
  m.engine.step(check);
  assert.equal(check.byRole.rb.status, "check");
  for (let i = 0; i < 4000 && check.phase !== "dead" && check.t < check.drop.setTime + 0.5; i++) m.engine.step(check);
  assert.equal(check.byRole.rb.status, "route");
  assert.ok(check.byRole.rb.y > check.los, `the back is ${(check.byRole.rb.y - check.los).toFixed(1)} yards past the line at ${check.t.toFixed(1)} s`);
  // A tag: his route changes and he is the first look; the rest follow in order.
  const plain = m.engine.createSnap(setup(m, {}));
  const tagged = m.engine.createSnap(setup(m, { tag: { role: "b1", route: "go" } }));
  assert.equal(tagged.byRole.b1.routeKey, "go");
  assert.equal(tagged.reads[0].role, "b1");
  assert.equal(tagged.byRole.b1.readNum, 1);
  assert.equal(tagged.tagId, tagged.byRole.b1.id);
  assert.deepEqual(tagged.reads.slice(1).map((r) => r.role), plain.reads.map((r) => r.role).filter((r) => r !== "b1"));
  assert.equal(plain.tagId, null);
  // The tag survives a motion that re-deals the routes, and stays behind when the play is killed.
  const s = m.engine.createSnap(setup(m, { formation: "gunDoubles", tag: { role: "b1", route: "go" }, motion: { type: "across" }, auto: true, playClock: 20 }));
  m.engine.command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap" && !m.engine.readyToSnap(s); i++) m.engine.step(s);
  assert.ok(s.motion && s.motion.done);
  assert.equal(s.byRole.b1.routeKey, "go");
  assert.equal(s.reads[0].role, "b1");
  m.engine.command(s, { type: "kill" });
  assert.equal(s.concept, "verts");
  assert.equal(s.tagId, null);
  assert.equal(s.byRole.b1.routeKey, conceptRoutes("verts", "gunDoubles").b1);
});

test("a lineup puts each man's speed, hands, blocking and tired legs on the field", async () => {
  const m = await load();
  const { tiredLegs } = await sim("players.js");
  assert.equal(tiredLegs(100), 1);
  assert.equal(tiredLegs(65), 1);
  assert.ok(Math.abs(tiredLegs(20) - 0.92) < 1e-9 && tiredLegs(0) >= 0.9);
  const plain = m.engine.createSnap(setup(m, { formation: "aceTwins" }));
  const lineup = { X: { speed: 1.05, hands: -0.03, num: 13 }, Z: { quick: 1.07, hands: 0.04 }, Y: { block: 1.3, energy: 40 }, RB: { block: 1.2, hands: 0.1, energy: 60 } };
  const s = m.engine.createSnap(setup(m, { formation: "aceTwins", lineup }));
  const pair = (label) => [plain.offense.find((p) => p.label === label), s.offense.find((p) => p.label === label)];
  const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);
  let [a, b] = pair("X");
  near(b.attrs.speed, a.attrs.speed * 1.05, "X speed");
  near(b.attrs.hands, a.attrs.hands - 0.03, "X hands");
  assert.equal(b.num, 13);
  assert.equal(b.fatigue, 1);
  [a, b] = pair("Z");
  near(b.attrs.accel, a.attrs.accel * 1.07, "Z accel");
  near(b.attrs.decel, a.attrs.decel * 1.07, "Z decel");
  near(b.attrs.speed, a.attrs.speed, "Z speed");
  [a, b] = pair("Y");
  near(b.fatigue, tiredLegs(40), "a tired tight end's legs");
  near(b.attrs.hands, a.attrs.hands - 0.03, "and his hands");
  assert.equal(b.blockSkill, 1.3);
  [a, b] = pair("RB");
  near(b.attrs.hands, a.attrs.hands + 0.1, "RB hands (60% energy: legs go first, hands at 55)");
  assert.ok(b.fatigue < 1);
  // A man the lineup doesn't name, and every lineman, is the engine's own.
  for (const p of s.offense) {
    if (lineup[p.label]) continue;
    const q = plain.offense.find((o) => o.id === p.id);
    assert.deepEqual(p.attrs, q.attrs, p.label);
    assert.equal(p.blockSkill, undefined);
  }
  // A back who blocks well holds his rusher longer; one who doesn't, shorter.
  let checked = 0;
  for (let seed = 1; seed <= 60 && checked < 5; seed++) {
    const snapWith = (block) => {
      const st = m.engine.createSnap(setup(m, { seed, formation: "gunTrips", concept: "verts", kill: "stick", coverage: "cover0", protection: "max", lineup: block ? { RB: { block } } : undefined }));
      m.engine.command(st, { type: "snap" });
      return st;
    };
    const p0 = snapWith(null);
    // (A rep the back simply wins, `whole`, was never timed by his skill.)
    const r0 = p0.rushers.find((r) => r.rush.blockerId === "o_RB" && Number.isFinite(r.rush.winT) && !r.rush.whole);
    if (!r0) continue;
    checked++;
    const others = snapWith(1.3).rushers.filter((r) => r.rush.blockerId !== "o_RB");
    for (const r of others) assert.equal(r.rush.winT, p0.rushers.find((x) => x.id === r.id).rush.winT, "linemen's rushers are untouched");
    // The hold he is given once their hands meet.
    const met = (st, r) => {
      while (st.phase === "live" && r.rush.phase === "approach" && st.t < 4) m.engine.step(st);
      return r.rush.phase === "engaged" ? r.rush.winT : null;
    };
    const scaled = [1.3, 0.8].map((block) => {
      const st = snapWith(block);
      const r1 = st.rushers.find((r) => r.id === r0.id);
      near(r1.rush.winT, r0.rush.winT * block, `seed ${seed}: the back's rusher`);
      return [block, met(st, r1)];
    });
    const held0 = met(p0, r0);
    assert.ok(held0 !== null, `seed ${seed}: the back met his rusher`);
    for (const [block, held] of scaled) assert.ok(Math.abs(held / held0 - block) < 0.02, `seed ${seed}: held ${held} against ${held0} at ${block}`);
  }
  assert.ok(checked >= 3, `${checked} snaps with the back on a rusher`);
});

test("the run game: the runs, each coach's package, and what moves a run", async () => {
  const m = await load();
  const run = await sim("run-game.js");
  const books = await sim("playbooks.js");
  const { RUN_TYPES, runOutlook, runBox, runCall, rollRun } = run;
  for (const [key, t] of Object.entries(RUN_TYPES)) assert.ok(t.name && t.blurb && t.base > 2 && t.sd > 0 && t.bust > 0 && t.gap > 0, key);
  for (const id of books.PLAYBOOK_ORDER) {
    const pack = books.RUN_PACKAGES[id];
    assert.equal(pack.length, 4, id);
    for (const [type, name] of pack) assert.ok(RUN_TYPES[type] && name, `${id} ${type}`);
    // The book's own run play is one of its package, under the same name.
    for (const p of books.PLAYBOOKS[id].plays.filter((x) => x.type === "run")) assert.ok(pack.some(([type, name]) => type === p.runType && name === p.name), `${id} ${p.name}`);
  }
  const snap = (over = {}) => {
    const s = m.engine.createSnap(setup(m, { formation: "aceTwins", concept: "zoneRun", kill: "zoneRun", coverage: "cover3", runCredibility: 0.5, ...over }));
    m.engine.command(s, { type: "snap" });
    return s;
  };
  const mean = (over, opts) => runOutlook(snap(over), opts).mean;
  // Which run: the game's, else the playbook play's, else the concept's.
  assert.deepEqual(runCall(snap()), { runType: "insideZone", side: 1 });
  assert.deepEqual(runCall(snap({ runType: "counter", runSide: -1 })), { runType: "counter", side: -1 });
  assert.equal(runCall(snap({ book: books.bookSetup("shanahan", books.PLAYBOOKS.shanahan.plays.find((p) => p.type === "run")) })).runType, "wideZone");
  assert.equal(runCall(snap({ formation: "gunTrips", concept: "rpoSlants", kill: "rpoSlants" })).runType, "wideZone");
  assert.equal(runCall(snap({ runType: "moonshot" })).runType, "insideZone");
  assert.equal(runCall(snap({ dir: -1 })).side, -1);
  // The box: a tight end on the play side is a blocker there, and the model reads it by side.
  const s0 = snap({ formation: "iPro" });
  const te = s0.offense.find((p) => p.pos === "TE" && Math.abs(p.x - s0.ballX) >= 1.5);
  const teSide = Math.sign(te.x - s0.ballX);
  assert.ok(runBox(s0, teSide).blk.play > runBox(s0, -teSide).blk.play);
  assert.ok(runBox(s0, 1).hats.count >= 6 && runBox(s0, 1).hats.count <= 9);
  // A defense expecting run takes yards off a zone run and the draw most of all; the counter likes it.
  assert.ok(mean({ runCredibility: 0.8 }) < mean({ runCredibility: 0.2 }) - 1.5);
  assert.ok(mean({ runCredibility: 0.8, runType: "draw" }) < mean({ runCredibility: 0.2, runType: "draw" }) - 3);
  assert.ok(mean({ runCredibility: 0.8, runType: "counter" }) > mean({ runCredibility: 0.2, runType: "counter" }));
  // Pressure: the draw runs past it, the counter runs into it.
  assert.ok(mean({ coverage: "cover1Blitz", runType: "draw" }) > mean({ coverage: "cover1", runType: "draw" }) + 0.5);
  assert.ok(runOutlook(snap({ coverage: "cover1Blitz", runType: "counter" })).factors.some((f) => f.label === "blitzHit"));
  assert.ok(runOutlook(snap({ coverage: "cover1Blitz" })).sd > runOutlook(snap({ coverage: "cover1" })).sd);
  // Short yardage and the sticks; a power back; a tired back; a defense that has seen it.
  assert.ok(mean({ down: 3, togo: 1 }) < mean({ down: 1, togo: 10 }) - 0.6);
  assert.ok(mean({ down: 3, togo: 4 }) < mean({ down: 2, togo: 4 }) - 1);
  assert.ok(mean({ down: 3, togo: 1, lineup: { RB: { power: true } } }) > mean({ down: 3, togo: 1 }) + 0.8);
  assert.ok(mean({ lineup: { RB: { run: 1.07 } } }) > mean({}) + 0.25);
  assert.ok(mean({ lineup: { RB: { energy: 40 } } }) < mean({}) - 0.5);
  assert.ok(Math.abs(mean({}, { runKey: 0.14 }) - (mean({}) - 0.84)) < 1e-9);
  assert.ok(mean({ lineup: { Y: { block: 1.3 } } }) > mean({}), "a tight end who blocks well is worth yards");
  // The dice: whole yards, never past the goal line, a long one now and then.
  const rng = (await sim("rng.js")).createRng(7);
  const look = runOutlook(snap());
  let long = 0;
  for (let i = 0; i < 2000; i++) {
    const r = rollRun(rng, look, 95);
    assert.ok(Number.isInteger(r.yards) && r.yards >= -4 && r.yards <= 5, `${r.yards}`);
    assert.equal(r.td, r.yards === 5);
    if (rollRun(rng, look, 30).broke) long++;
  }
  assert.ok(long > 40 && long < 220, `${long} long runs in 2000`);
});

test("the run game: a handoff's yards come from the model, the same for every game", async () => {
  const m = await load();
  const run = await sim("run-game.js");
  const film = await sim("run-film.js");
  const ride = (over = {}) => {
    const s = m.engine.createSnap(setup(m, { formation: "aceTwins", concept: "zoneRun", kill: "zoneRun", coverage: "cover3", runCredibility: 0.5, auto: true, ...over }));
    m.engine.command(s, { type: "snap" });
    for (let i = 0; i < 400 && s.phase !== "dead"; i++) m.engine.step(s);
    return s;
  };
  const stats = (over, n = 300) => {
    const ys = [];
    for (let seed = 1; seed <= n; seed++) ys.push(ride({ seed: 500 + seed * 7919, ...over }).result.yards);
    const mean = ys.reduce((a, b) => a + b, 0) / n;
    return { mean, sd: Math.sqrt(ys.reduce((a, b) => a + (b - mean) ** 2, 0) / n) };
  };
  const s = ride({ seed: 4 });
  assert.equal(s.result.kind, "run");
  assert.equal(s.run.runType, "insideZone");
  assert.equal(s.result.yards, s.run.roll.yards);
  assert.equal(s.result.yards, s.run.yards);
  assert.ok(Math.abs(s.run.outlook.mean - run.runOutlook(s).mean) < 1e-9, "the outlook on the snap is the model's");
  assert.equal(ride({ seed: 4 }).result.yards, s.result.yards, "the same snap gains the same");
  // Another throwSeed rolls the run again on the same snap.
  const rolls = new Set();
  for (let t = 1; t <= 12; t++) {
    const r = ride({ seed: 4, throwSeed: t });
    assert.ok(Math.abs(r.run.outlook.mean - s.run.outlook.mean) < 1e-9);
    rolls.add(r.result.yards);
  }
  assert.ok(rolls.size >= 4, `${rolls.size} different gains in 12 replays`);
  // An honest carry: four-ish a pop against an even look, steadier for duo than wide zone.
  const zone = stats({});
  assert.ok(zone.mean > 2.6 && zone.mean < 5.6, `inside zone ${zone.mean.toFixed(1)} a carry into a base front`);
  const light = stats({ formation: "gunTrips", coverage: "cover4" });
  assert.ok(light.mean > zone.mean + 0.8, `${light.mean.toFixed(1)} a carry against a light box`);
  const duo = stats({ runType: "duo" });
  const wide = stats({ runType: "wideZone" });
  assert.ok(duo.sd < wide.sd - 1, `duo spread ${duo.sd.toFixed(1)}, wide zone ${wide.sd.toFixed(1)}`);
  assert.ok(stats({ runCredibility: 0.9 }).mean < stats({ runCredibility: 0.2 }).mean - 1);
  // The RPO give: better when the man the quarterback read dropped.
  const give = { out: [], fit: [] };
  for (let seed = 1; seed <= 400; seed++) {
    const r = ride({ seed: 1000 + seed * 9973, formation: "gunTrips", concept: "rpoStick", kill: "rpoStick", runCredibility: 0.6 });
    if (r.result.kind === "run") give[r.rpoBite ? "fit" : "out"].push(r.result.yards);
  }
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  assert.ok(give.out.length > 60 && give.fit.length > 60);
  assert.ok(avg(give.out) > avg(give.fit) + 1.5, `${avg(give.out).toFixed(1)} when he dropped, ${avg(give.fit).toFixed(1)} when he played the run`);
  // The picture: it plays the settled run out and decides nothing.
  const shown = ride({ seed: 9 });
  const before = JSON.stringify(shown.result);
  const f = film.createRunFilm(shown);
  assert.ok(f);
  for (let i = 0; i < 700 && !f.step(1 / 60); i++);
  assert.ok(f.done);
  assert.equal(JSON.stringify(shown.result), before);
  assert.equal(shown.phase, "dead");
  const rb = shown.byRole.rb;
  assert.ok(Math.abs(rb.y - (shown.los + shown.result.yards)) < 1.6, `the back finished ${(rb.y - shown.los).toFixed(1)} yards downfield on a ${shown.result.yards}-yard run`);
  // Whatever the gain, the picture ends in a tackle, not on the clock: a run stuffed for nothing used to
  // stop half a yard from the spot it was waiting for and play for the full nine seconds.
  for (const yards of [-3, -1, 0, 1, 4, 12]) {
    for (const seed of [11, 12, 13]) {
      const s = ride({ seed });
      const g = film.createRunFilm(s, { ...s.run, yards });
      let steps = 0;
      while (!g.step(1 / 60) && steps < 1000) steps++;
      const back = s.byRole.rb;
      const near = Math.min(...s.defense.map((d) => Math.hypot(d.x - back.x, d.y - back.y)));
      assert.ok(g.done && steps / 60 < 6, `a run for ${yards} played for ${(steps / 60).toFixed(1)} s`);
      assert.ok(g.arrivedT !== null && near < 1.05, `a run for ${yards} ended with the nearest defender ${near.toFixed(1)} yards away`);
    }
  }
});

test("the boot rolls toward its flat and corner", async () => {
  const m = await load();
  for (const dir of [1, -1]) {
    const s = m.engine.createSnap(setup(m, { formation: "iPro", concept: "paBoot", kill: "smash", dir }));
    m.engine.command(s, { type: "snap" });
    // (A measured boot gains its depth first and crosses over near 2.2 s.)
    for (let i = 0; i < 130 || (s.physics === 2 && i < 170); i++) m.engine.step(s);
    const flat = s.offense.find((p) => p.routeKey === "flat");
    assert.equal(Math.sign(s.qb.x - s.ballX), Math.sign(flat.x - s.ballX), `dir ${dir}`);
  }
});

test("the sheet call: personnel, formation, motion, protection, play, tag, in each book's words", async () => {
  const m = await load();
  const books = await sim("playbooks.js");
  const { sheetCall, protectionCount } = m.offense;
  const text = (id, over) => sheetCall({ book: books.bookSetup(id, null), formation: "iPro", dir: 1, play: "Yankee", ...over }).map((t) => t.text).join(", ");
  const kinds = (id, over) => sheetCall({ book: books.bookSetup(id, null), formation: "iPro", dir: 1, play: "Yankee", ...over }).map((t) => t.kind);
  // Shanahan numbers the protection and says "Personnel"; seven blocking is "Max".
  assert.equal(text("shanahan", { motion: { label: "Z", type: "across" }, protection: { slide: -1, count: 7 }, tag: "X Go" }), "21 Personnel, Brown Right, Z Zip, 19 Max, Yankee, X Go");
  assert.deepEqual(kinds("shanahan", { motion: { label: "Z", type: "across" }, protection: { slide: -1, count: 7 }, tag: "X Go" }), ["personnel", "formation", "motion", "protection", "concept", "tag"]);
  assert.equal(text("shanahan", { protection: { slide: 1, count: 6 } }), "21 Personnel, Brown Right, 18, Yankee");
  assert.equal(text("shanahan", { protection: { slide: 1, count: 5, scat: true } }), "21 Personnel, Brown Right, 18 Scat, Yankee");
  // The West Coast book speaks the count; the others name the slide.
  assert.equal(text("mccarthy", { formation: "gunTrips", dir: -1, play: "Dragon", protection: { slide: 1, count: 6 } }), "11, Gun Left Slot, 60 Ram, Dragon");
  assert.equal(text("mccarthy", { formation: "gunTrips", play: "Dragon", protection: { slide: -1, count: 9 } }), "11, Gun Right Slot, 70 Lion, Dragon");
  assert.equal(text("mcvay", { formation: "tight13", play: "13 Leak Shot", protection: { slide: -1, count: 6 } }), "13, Tight Right, 3 Jet, 13 Leak Shot");
  assert.equal(text("reid", { formation: "gunTrey", play: "Mesh", protection: { slide: 1, count: 5 } }).split(", ")[2], "22");
  // A run names its side and speaks no protection; a play with its own protection speaks none either.
  assert.equal(text("shanahan", { play: "Wide Zone", run: { side: 1 }, protection: { slide: 1, count: 6 } }), "21 Personnel, Brown Right, 18 Wide Zone");
  assert.equal(text("shanahan", { dir: -1, play: "Wide Zone", run: { side: 1 } }), "21 Personnel, Brown Left, 18 Wide Zone");
  assert.equal(text("johnson", { play: "Duo", run: { side: -1 } }), "21, Far Right, Duo Left");
  assert.equal(text("reid", { formation: "gunTrips", play: "Bubble Screen" }), "11, Gun Trips Right, Bubble Screen");
  assert.equal(text("johnson", { formation: "aceTwins", motion: { label: "Y", type: "shift" }, play: "Stick" }), "12, Tight Right, Y Shift, Stick");
  assert.equal(text("johnson", { formation: "gunTrips", dir: -1, play: "Shift Slant-Flat", protection: { slide: 1, count: 6 } }), "11, Gun Trips Left, 2 Jet, Slant-Flat");
  assert.equal(text("johnson", { formation: "gunTrips", dir: -1, motion: { label: "H", type: "across" }, play: "Shift Slant-Flat", protection: { slide: 1, count: 6 } }), "11, Gun Trips Left, H Zip, 2 Jet, Slant-Flat");
  assert.equal(text("johnson", { formation: "gunDoubles", dir: -1, motion: { label: "Y", type: "shift" }, play: "Shift Slant-Flat", protection: { slide: 1, count: 6 } }), "11, Gun Doubles Left, Y Shift, 2 Jet, Slant-Flat");
  assert.equal(text("johnson", { formation: "gunTrips", dir: -1, shift: true, play: "Shift Slant-Flat", protection: { slide: 1, count: 6 } }), "11, Gun Trips Left, 2 Jet, Shift Slant-Flat");
  assert.equal(text("reid", { formation: "gunTrips", play: "Bunch Mesh", protection: { slide: 1, count: 6 } }), "11, Gun Trips Right, 22, Mesh");
  assert.equal(text("reid", { formation: "gunBunch", play: "Bunch Mesh", protection: { slide: 1, count: 6 } }), "11, Gun Bunch Right, 22, Bunch Mesh");
  assert.equal(text("mcvay", { formation: "gunTrips", play: "13 Leak Shot", protection: { slide: -1, count: 6 } }), "11, Gun Trips Right, 3 Jet, Leak Shot");
  assert.equal(text("shanahan", { motion: { label: "Z", type: "moonwalk" } }), "21 Personnel, Brown Right, Yankee");
  // The count: five linemen, the concept's own blockers, max protectors, and each man who checks first.
  const routes = m.offense.conceptRoutes("stick", "gunTrips");
  const checks = Object.values(routes).filter((r) => r === "checkdown").length;
  const blocks = Object.values(routes).filter((r) => r === "block").length;
  assert.equal(protectionCount("stick", "gunTrips"), 5 + blocks + checks);
  assert.equal(protectionCount("stick", "gunTrips", "scat"), 5 + blocks);
  assert.equal(protectionCount("stick", "aceTwins", "max"), 7);
  assert.ok(protectionCount("stick", "aceTwins", "max") > protectionCount("stick", "aceTwins", "scat"));
});

test("what each concept is drawn up to beat, and a coordinator who has seen it leans away from it", async () => {
  const m = await load();
  const { conceptBeats, beatsSituation, beatsText, isMan, leanCoverage, COVERAGES } = m.defense;
  assert.ok(isMan("cover0") && isMan("cover1") && isMan("cover1Blitz") && isMan("twoMan"));
  assert.ok(!isMan("cover3") && !isMan("cover2") && !isMan("fireZone"));
  for (const concept of Object.keys(m.offense.CONCEPTS)) {
    const c = m.offense.CONCEPTS[concept];
    if (!c.beats) continue;
    assert.ok(beatsText(concept).length > 3);
    assert.ok(/^Cover /.test(c.beats) ? beatsText(concept) === c.beats : beatsText(concept)[0] === c.beats[0].toLowerCase(), concept);
    for (const key of Object.keys(COVERAGES)) assert.equal(typeof conceptBeats(concept, key), "boolean");
  }
  // What a concept beats is measured on the answer keys (concept-beats.js), for every concept that throws
  // against every coverage, in three situations: first and 10, third and 3, third and 8.
  const { CONCEPT_VALUE } = await sim("concept-beats.js");
  const { measure, SITUATIONS } = await import(pathToFileURL(path.join(__dirname, "qb-sim", "build-concept-beats.mjs")).href);
  const passing = Object.keys(m.offense.CONCEPTS).filter((k) => m.offense.CONCEPTS[k].family !== "run");
  assert.deepEqual(Object.keys(CONCEPT_VALUE), ["first10", "third3", "third8"]);
  assert.deepEqual(Object.keys(SITUATIONS), Object.keys(CONCEPT_VALUE));
  // The row a down and distance picks: the measured situation it is nearest. No situation is first and 10.
  for (const [key, sit] of Object.entries(SITUATIONS)) assert.equal(beatsSituation(sit), key);
  assert.equal(beatsSituation(), "first10");
  assert.equal(beatsSituation({ down: 2, togo: 12 }), "first10");
  assert.equal(beatsSituation({ down: 3, togo: 1 }), "third3");
  assert.equal(beatsSituation({ down: 3, togo: 5 }), "third3");
  assert.equal(beatsSituation({ down: 3, togo: 6 }), "third8");
  assert.equal(beatsSituation({ down: 4, togo: 2 }), "third3");
  assert.equal(beatsSituation({ down: 4, togo: 15 }), "third8");
  let moved = 0;
  for (const [situation, table] of Object.entries(CONCEPT_VALUE)) {
    const sit = SITUATIONS[situation];
    assert.deepEqual(Object.keys(table).sort(), [...passing].sort(), situation);
    for (const concept of passing) {
      assert.deepEqual(Object.keys(table[concept]).sort(), Object.keys(COVERAGES).sort(), `${situation} ${concept}`);
      for (const v of Object.values(table[concept])) assert.ok(Number.isFinite(v) && v >= 0 && v < 4);
      const beaten = Object.keys(COVERAGES).filter((k) => conceptBeats(concept, k, sit));
      assert.ok(beaten.length >= 2 && beaten.length <= 12, `${situation}: ${concept} beats ${beaten.length} of 14 coverages`);
      moved += Object.keys(COVERAGES).filter((k) => conceptBeats(concept, k, sit) !== conceptBeats(concept, k)).length;
    }
  }
  assert.ok(moved > 30, `what a concept beats moves with the down and distance (${moved} concept and coverage pairs differ from first and 10)`);
  assert.ok(!conceptBeats("zoneRun", "cover3") && !conceptBeats("stick", "nonsense"), "a run, or a coverage the table doesn't have, beats nothing");
  // And the table still agrees with the keys: the coverage each concept is worth most against, measured afresh,
  // is worth more than the one it is worth least against. (If this fails after a sim change, rebuild the table.)
  for (const [situation, concepts, gap] of [["first10", ["stick", "smash", "mesh", "drift"], 0.4], ["third3", ["stick", "mesh"], 0.25], ["third8", ["smash", "texas"], 0.4]]) {
    let best = 0;
    let worst = 0;
    for (const concept of concepts) {
      const row = Object.entries(CONCEPT_VALUE[situation][concept]).sort((x, y) => y[1] - x[1]);
      assert.ok(conceptBeats(concept, row[0][0], SITUATIONS[situation]) && !conceptBeats(concept, row[row.length - 1][0], SITUATIONS[situation]), concept);
      best += measure(concept, row[0][0], 2, situation) / concepts.length;
      worst += measure(concept, row[row.length - 1][0], 2, situation) / concepts.length;
    }
    assert.ok(best > worst + gap, `${situation}: the answer is worth ${best.toFixed(2)} against what a concept beats most and ${worst.toFixed(2)} against what stops it`);
  }
  // Thrown at him from this formation: he leans to what stops it. Nothing thrown: the menu as it was.
  const calls = m.game.tendencies({ down: 1, togo: 10, los: 30 }, m.knobs.KNOBS).calls;
  assert.deepEqual(leanCoverage(calls, { thrown: [] }), calls);
  assert.deepEqual(leanCoverage(calls, { thrown: new Map() }), calls);
  const share = (list, pred) => list.filter(([k]) => pred(k)).reduce((a, [, v]) => a + v, 0) / list.reduce((a, [, v]) => a + v, 0);
  const beaten = (k) => conceptBeats("stick", k);
  const once = leanCoverage(calls, { thrown: [["stick", 1]] });
  const thrice = leanCoverage(calls, { thrown: new Map([["stick", 3]]) });
  assert.ok(share(calls, beaten) > 0.1);
  // In odds (beaten against not), so it reads the same whether a concept beats a few coverages or most.
  const odds = (list, pred) => share(list, pred) / (1 - share(list, pred));
  assert.ok(odds(once, beaten) < odds(calls, beaten) * 0.6, "seen once: fewer of the coverages it beats");
  assert.ok(odds(thrice, beaten) < odds(once, beaten) * 0.6, "seen three times: fewer still");
  // The lean is read in the situation it is given.
  const third = SITUATIONS.third8;
  const beatenLate = (k) => conceptBeats("stick", k, third);
  const late = leanCoverage(calls, { thrown: [["stick", 1]], sit: third });
  assert.ok(odds(late, beatenLate) < odds(calls, beatenLate) * 0.6);
  assert.deepEqual(leanCoverage(calls, { thrown: [["stick", 1]], sit: { down: 1, togo: 10 } }), once);
});

test("a screen runs into what the defense expects: a front playing run reads it, one playing pass is past it", async () => {
  const m = await load();
  const { screenRead, FAKE_NEUTRAL } = m.defense;
  // The engine's own run read leaves a screen as it was.
  assert.deepEqual(screenRead(FAKE_NEUTRAL), { rushersRead: 0.5, react: 1 });
  assert.deepEqual(screenRead(undefined), screenRead(FAKE_NEUTRAL));
  let prev = screenRead(0);
  for (let read = 0.05; read <= 1.001; read += 0.05) {
    const s = screenRead(read);
    assert.ok(s.rushersRead >= prev.rushersRead && s.react <= prev.react, `run read ${read.toFixed(2)}`);
    assert.ok(s.rushersRead >= 0.15 && s.rushersRead <= 0.85 && s.react >= 0.5 && s.react <= 1.5);
    prev = s;
  }
  const snap = (over) => {
    const s = m.engine.createSnap(setup(m, { formation: "gunTrips", concept: "rbScreen", kill: "stick", coverage: "cover3", ...over }));
    m.engine.command(s, { type: "snap" });
    return s;
  };
  // Defenders break on a screen sooner when they expect run; a dropback's defenders don't change.
  const react = (s) => s.defense.reduce((a, d) => a + d.ai.react + d.ai.ballReact, 0);
  const even = snap({ runCredibility: 0.6 });
  // A little sooner playing run (at most 15%): enough to show, not enough to stuff the right screen.
  assert.ok(react(snap({ runCredibility: 0.9 })) < react(even) * 0.9);
  assert.ok(react(snap({ runCredibility: 0.95 })) >= react(even) * 0.85 - 1e-9);
  assert.ok(react(snap({ runCredibility: 0.3 })) > react(even) * 1.3);
  assert.equal(react(snap({ concept: "stick", runCredibility: 0.9 })), react(snap({ concept: "stick", runCredibility: 0.3 })));
  assert.equal(snap({ concept: "stick" }).screen, null);
  // More of a front playing run sees the linemen release and retraces to the back.
  // On solid bodies nearly the whole front is free at the release, where
  // about one man was, so each man's chance is scaled down alike
  // (screen-space.js `rush.read`) and one man at least keeps coming.
  const { SCREEN_SPACE } = await sim("screen-space.js");
  const scaleOf = (s) => (s.screen.space && s.screen.space.rush ? SCREEN_SPACE.rush.read : 1);
  const readers = (runCredibility) => {
    let n = 0;
    let rolled = 0;
    let of = 0;
    let snaps = 0;
    for (let seed = 1; seed <= 240; seed++) {
      const s = snap({ seed: 300 + seed * 7919, runCredibility, auto: true });
      assert.ok(Math.abs(s.screen.rushersRead - screenRead(runCredibility).rushersRead * scaleOf(s)) < 1e-9, `chance ${s.screen.rushersRead}`);
      const count = () => s.rushers.filter((r) => r.rush.readsScreen).length;
      for (let i = 0; i < 110 && s.phase === "live"; i++) {
        const before = s.screen.releasedAt == null;
        m.engine.step(s);
        if (before && s.screen.releasedAt != null) rolled += count();
      }
      if (s.screen.releasedAt == null) continue;
      snaps++;
      of += s.rushers.filter((r) => r.rush.readsScreen !== undefined).length;
      n += count();
    }
    return { share: n / of, rolled: rolled / of, each: n / snaps };
  };
  const vsRun = readers(0.9);
  const vsPass = readers(0.3);
  const said = `${(100 * vsRun.share).toFixed(0)}% of rushers read it playing run, ${(100 * vsPass.share).toFixed(0)}% playing pass`;
  // The rolls follow that chance, and what is left of them keeps the gap.
  const scale = scaleOf(even);
  assert.ok(vsRun.rolled > 0.65 * scale && vsPass.rolled < 0.35 * scale, `${(100 * vsRun.rolled).toFixed(0)}% rolled playing run, ${(100 * vsPass.rolled).toFixed(0)}% playing pass`);
  assert.ok(vsRun.share > 2 * vsPass.share && vsPass.share < 0.35, said);
  // At least one reader a snap against a front playing run.
  assert.ok(vsRun.each > 1 && vsPass.each < 0.75, `${vsRun.each.toFixed(2)} readers a snap playing run, ${vsPass.each.toFixed(2)} playing pass`);
});

test("the hard count never draws a flag, but the first one can make them flinch", async () => {
  const m = await load();
  let flinched = 0;
  for (let k = 0; k < 200; k++) {
    const s = m.engine.createSnap(setup(m, { seed: 900 + k, coverage: k % 2 ? "cover1Blitz" : "cover3", down: 3 }));
    for (let i = 0; i < 6 && s.phase === "presnap"; i++) m.engine.command(s, { type: "hardCount" });
    assert.equal(s.phase, "presnap", `hard count drew a ${s.result && s.result.kind}`);
    if (s.revealed) flinched += 1;
  }
  assert.ok(flinched > 40 && flinched < 200, `flinched ${flinched}/200`);
});

test("press corners are never flagged as free rushers", async () => {
  const m = await load();
  for (let k = 0; k < 20; k++) {
    const s = m.engine.createSnap(setup(m, { seed: 400 + k, coverage: "cover0" }));
    for (const id of s.predictedFree) assert.ok(!/CB$/.test(id), `${id} flagged on seed ${400 + k}`);
  }
});

test("max protect buys time against Cover 0", async () => {
  const m = await load();
  const sackTime = (prep) => {
    const times = [];
    for (let k = 0; k < 20; k++) {
      const s = m.engine.createSnap(setup(m, { seed: 3000 + k, formation: "gunDoubles", concept: "smash", kill: "slantFlat", coverage: "cover0", down: 2 }));
      prep(s);
      m.engine.command(s, { type: "snap" });
      for (let i = 0; i < 700 && s.phase !== "dead"; i++) m.engine.step(s);
      times.push(s.result.kind === "sack" ? s.result.t : 9);
    }
    times.sort((a, b) => a - b);
    return times[10];
  };
  const base = sackTime(() => {});
  const max = sackTime((s) => m.engine.command(s, { type: "maxProtect" }));
  assert.ok(max > base + 0.8, `max protect ${max} vs base ${base}`);
});

test("the play clock holds in the huddle and runs 40 real seconds at the line", async () => {
  const m = await load();
  const s = m.engine.createSnap(setup(m));
  assert.equal(s.playClock, 40);
  s.huddleFrozen = true;
  for (let i = 0; i < 600; i++) m.engine.step(s);
  assert.equal(s.playClock, 40);
  s.huddleFrozen = false;
  for (let i = 0; i < 60 * 30; i++) m.engine.step(s);
  assert.ok(Math.abs(s.playClock - 10) < 0.05, `${s.playClock}`);
  assert.equal(s.phase, "presnap");
  for (let i = 0; i < 60 * 11 && s.phase === "presnap"; i++) m.engine.step(s);
  assert.equal(s.result.kind, "delay");
});

const app = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "js", "app", file)).href);

// Drive the pre-snap flow the way the game loop does: flow first, then the
// engine's real-time clock unless it's held.
function runFlow(cf, flow, s, untilStage, maxSeconds = 60) {
  const outs = [];
  for (let t = 0; t < maxSeconds && flow.stage !== untilStage; t += 1 / 60) {
    for (const o of cf.advanceFlow(flow, s, 1 / 60)) outs.push(`${o}@${s.playClock.toFixed(1)}`);
    if (!s.huddleFrozen) s.playClock -= 1 / 60;
  }
  return outs;
}

const CALL = [
  { kind: "personnel", text: "11" },
  { kind: "formation", text: "Gun Doubles" },
  { kind: "strength", text: "Right" },
  { kind: "motion", text: "H-Orbit" },
  { kind: "protection", text: "50 Lion" },
  { kind: "concept", text: "Mesh" },
  { kind: "kill", text: "Kill Curl-Flat" },
  { kind: "count", text: "On one" },
];

test("the 40-second clock starts at the spot and the QB reaches the line with 20, whatever the call's length", async () => {
  const cf = await app("call-flow.js");
  for (const seconds of [4, 9, 30]) {
    const script = cf.scaleScript(cf.callScript(cf.callTokens(CALL)), seconds);
    const flow = cf.createFlow(cf.CLOCK_PLANS.standard, script);
    const s = { playClock: cf.CLOCK_PLANS.standard.start, huddleFrozen: false };
    assert.equal(s.playClock, 40);
    const outs = runFlow(cf, flow, s, "line");
    assert.ok(outs.some((o) => o.startsWith("huddleBreak")), outs.join(" "));
    assert.ok(Math.abs(s.playClock - 20) < 0.05, `${seconds}s call: at the line with ${s.playClock}`);
    assert.ok(!flow.cut, "the radio never cuts on the standard clock");
  }
});

test("replaying the call and the recall step hold the clock; at the line it runs", async () => {
  const cf = await app("call-flow.js");
  const flow = cf.createFlow(cf.CLOCK_PLANS.standard, cf.callScript(cf.callTokens(CALL)), { recall: true });
  const s = { playClock: 40, huddleFrozen: false };
  runFlow(cf, flow, s, "recall");
  const atRecall = s.playClock;
  cf.replayCall(flow);
  runFlow(cf, flow, s, "recall");
  for (let i = 0; i < 600; i++) cf.advanceFlow(flow, s, 1 / 60);
  assert.equal(s.playClock, atRecall, "replay and 10 s of relaying cost nothing");
  cf.finishRecall(flow);
  runFlow(cf, flow, s, "line");
  assert.ok(Math.abs(s.playClock - 20) < 0.05);
  cf.replayCall(flow);
  runFlow(cf, flow, s, "line");
  assert.ok(s.playClock < 20 - 3, "a replay at the line uses your time");
});

test("the radio cuts at 15 if the call runs that late", async () => {
  const cf = await app("call-flow.js");
  assert.equal(cf.clockPlanFor().start, 40);
  // A late call on a running clock with nothing held.
  const plan = { kind: "late", start: 25, huddle: true, holdAt: null, lineAt: null, jog: 1.6 };
  const long = cf.scaleScript(cf.callScript(cf.callTokens(CALL)), 12);
  const flow = cf.createFlow(plan, long);
  const s = { playClock: 25, huddleFrozen: false };
  const outs = runFlow(cf, flow, s, "line");
  assert.ok(flow.cut && outs[0].startsWith("radioCut@15"), outs.join(" "));
  assert.ok(flow.script.lines.length < CALL.length, "only what got through can be replayed");
});

test("the coach radios the call to the QB; the QB relays it, gives the count and breaks the huddle", async () => {
  const cf = await app("call-flow.js");
  const flow = cf.createFlow(cf.CLOCK_PLANS.standard, cf.callScript(cf.callTokens(CALL)), { count: 2 });
  const s = { playClock: 40, huddleFrozen: false };
  const stages = [];
  const outs = [];
  for (let t = 0; t < 60 && flow.stage !== "line"; t += 1 / 60) {
    if (stages.at(-1) !== flow.stage) stages.push(flow.stage);
    for (const o of cf.advanceFlow(flow, s, 1 / 60)) outs.push(o);
    if (!s.huddleFrozen) s.playClock -= 1 / 60;
  }
  assert.deepEqual(stages, ["call", "relay", "break"]);
  assert.deepEqual(outs, ["callEnd", "relayStart", "huddleBreak", "relayEnd", "atLine"]);
  assert.ok(Math.abs(s.playClock - 20) < 0.05, `at the line with ${s.playClock}`);
  const said = flow.relay.lines.map((l) => l.text);
  assert.ok(!said.includes("11"), "personnel isn't repeated in the huddle");
  assert.deepEqual(said.slice(-2), ["On two, on two", "Ready, break!"]);
  assert.ok(said.includes("Mesh") && said.includes("Gun Doubles"));
  assert.ok(flow.relay.seconds < flow.script.seconds, "the relay is quicker than the coach's read");
  assert.equal(flow.relay.words, said.length - 2);
});

test("Space skips the call and the relay straight to the break; R replays the call, then the relay starts over", async () => {
  const cf = await app("call-flow.js");
  const s = { playClock: 40, huddleFrozen: false };
  let flow = cf.createFlow(cf.CLOCK_PLANS.standard, cf.callScript(cf.callTokens(CALL)));
  for (let i = 0; i < 30; i++) cf.advanceFlow(flow, s, 1 / 60);
  assert.deepEqual(cf.skipCall(flow, s), ["callSkip", "callEnd", "huddleBreak"]);
  assert.equal(flow.stage, "break");
  runFlow(cf, flow, s, "line");
  assert.ok(Math.abs(s.playClock - 20) < 0.05);

  flow = cf.createFlow(cf.CLOCK_PLANS.standard, cf.callScript(cf.callTokens(CALL)));
  s.playClock = 40;
  runFlow(cf, flow, s, "relay");
  cf.advanceFlow(flow, s, 0.5);
  assert.ok(cf.replayCall(flow));
  assert.equal(flow.stage, "call");
  const held = s.playClock;
  const outs = runFlow(cf, flow, s, "relay");
  assert.equal(s.playClock, held, "a replay holds the clock");
  assert.ok(outs.at(-1).startsWith("relayStart") && flow.relayT === 0, outs.join(" "));
  assert.deepEqual(cf.skipCall(flow, s), ["relaySkip", "huddleBreak"]);
  assert.equal(flow.stage, "break");
});

test("the relay voice paces the relay; the count and break follow it", async () => {
  const cf = await app("call-flow.js");
  const r = cf.relayScript(cf.relayTokens(cf.callTokens(CALL), "silent"));
  const tail = r.seconds - r.tailAt;
  const slow = cf.scaleRelay(r, 6);
  assert.ok(Math.abs(slow.seconds - slow.tailAt - tail) < 1e-9, "the tail keeps its length");
  assert.ok(Math.abs(slow.lines[slow.words - 1].end - (0.05 + 6)) < 1e-9, "the words end with the voice");
  assert.equal(slow.lines[slow.words].text, "Silent count");
  assert.ok(slow.lines.every((l, i) => i === 0 || l.start >= slow.lines[i - 1].start));
  // A wristband call: the radio says only the number, the QB relays the play.
  const band = cf.createFlow(cf.CLOCK_PLANS.standard, cf.callScript(cf.callTokens(CALL, { wristband: 47 })), { relayCall: cf.callTokens(CALL) });
  const s = { playClock: 40, huddleFrozen: false };
  runFlow(cf, band, s, "relay");
  assert.ok(band.relay.lines.some((l) => l.text === "Mesh") && !band.relay.lines.some((l) => l.kind === "wristband"));
});

test("the call is spoken the way a coordinator says it", async () => {
  const cf = await app("call-flow.js");
  assert.equal(cf.speakable("11", "personnel"), "eleven personnel");
  assert.equal(cf.speakable("50 Lion", "protection"), "fifty Lion");
  assert.equal(cf.speakable("Wristband 47", "wristband"), "Wristband forty seven");
  assert.equal(cf.speakable("966", "concept"), "nine six six");
});

test("QB vision: sharp where he looks, a periphery, nothing behind", async () => {
  const m = await load();
  const vision = await sim("vision.js");
  const s = m.engine.createSnap(setup(m));
  s.qbEyes = { angle: Math.PI / 2 };
  const v = vision.visionFor(s, m.knobs.KNOBS);
  const q = s.qb;
  assert.equal(vision.seen(v, q.x, q.y + 20), 1);
  assert.equal(vision.seen(v, q.x + 20, q.y + 1), 0, "flat to the side is outside his periphery");
  assert.equal(vision.seen(v, q.x + 2, q.y - 2), 1, "he feels a rusher on top of him");
  const mid = vision.seen(v, q.x + Math.cos(Math.PI / 2 - 0.8) * 20, q.y + Math.sin(Math.PI / 2 - 0.8) * 20);
  assert.ok(mid > 0 && mid < 1, "the periphery is blurry, not blind");
  const mem = new Map();
  vision.rememberAll(mem, s, 0);
  const d = s.defense[0];
  const spot = { x: d.x, y: d.y };
  s.qbEyes.angle = -Math.PI / 2;
  d.x += 5;
  vision.updateMemory(mem, s, vision.visionFor(s, m.knobs.KNOBS), 0.5);
  const m0 = mem.get(d.id);
  if (vision.seen(vision.visionFor(s, m.knobs.KNOBS), d.x, d.y) < 0.2) assert.deepEqual({ x: m0.x, y: m0.y }, spot, "an unseen defender stays where he was last seen");
  assert.ok(vision.memoryFade(v, m0, 0.5) > vision.memoryFade(v, m0, 1.5));
});

test("each day's Daily is a home or road game for everyone; road games are loud", async () => {
  const m = await load();
  const venues = [];
  for (let d = 1; d <= 20; d++) {
    const dateKey = `2026-11-${String(d).padStart(2, "0")}`;
    const a = m.game.createGame("daily", m.knobs.KNOBS, { dateKey, prebuilt: { scenarios: [], weather: null }, playbook: "shanahan" });
    const b = m.game.createGame("daily", m.knobs.KNOBS, { dateKey, prebuilt: { scenarios: [], weather: null }, playbook: "reid" });
    assert.equal(a.road, b.road, "the same venue whatever the playbook");
    assert.equal(a.knobs.crowdNoise, a.road ? m.knobs.ROAD_CROWD_NOISE : m.knobs.KNOBS.crowdNoise);
    venues.push(a.road);
  }
  assert.ok(venues.includes(true) && venues.includes(false), "some home days and some road days");
  const road = m.game.createGame("daily", m.knobs.KNOBS, { dateKey: "2026-11-01", prebuilt: { scenarios: [], weather: null } });
  const sc = m.game.buildScenario((await sim("rng.js")).createRng(1), { down: 1, togo: 10, los: 30, ballX: 160 / 6 }, road.knobs);
  let silent = 0;
  for (let k = 0; k < 40; k++) silent += m.game.startSnap(road, { ...sc, seed: 100 + k }).silent ? 1 : 0;
  if (road.road) assert.ok(silent > 5, `road silent counts ${silent}/40`);
  else assert.equal(silent, 0, "no silent counts at home");
});

test("game events: every hook has its own name and reaches subscribers", async () => {
  const ev = await app("game-events.js");
  const names = Object.values(ev.EV);
  assert.equal(new Set(names).size, names.length);
  for (const need of ["CALL_START", "CALL_END", "HUDDLE_BREAK", "AT_LINE", "MOTION", "KILL", "AUDIBLE", "HARD_COUNT", "SNAP", "THROW", "CATCH", "INCOMPLETE", "INTERCEPTION", "SACK", "TOUCHDOWN", "FIRST_DOWN", "PENALTY", "PHASE"]) assert.ok(ev.EV[need], need);
  const bus = ev.createGameEvents();
  const got = [];
  bus.on(ev.EV.SNAP, (d) => got.push(d.text));
  bus.on("*", (name) => got.push(name));
  bus.emit(ev.EV.SNAP, { text: "Hut!" });
  assert.deepEqual(got, ["Hut!", "snap"]);
});

test("the line sets its own slide toward the heavier side of the box", async () => {
  const m = await load();
  let toward = 0;
  let n = 0;
  for (let k = 0; k < 30; k++) {
    const s = m.engine.createSnap(setup(m, { seed: 500 + k, coverage: "cover1Rat" in m.defense.COVERAGES ? "cover1Rat" : "cover1" }));
    let left = 0;
    let right = 0;
    for (const d of s.defense) {
      if (d.y - s.los > 5.5 || Math.abs(d.x - s.ballX) > 9) continue;
      if (d.x < s.ballX) left++;
      else right++;
    }
    if (left === right) continue;
    n++;
    if (s.slide === (left > right ? -1 : 1)) toward++;
  }
  assert.ok(n > 0 && toward / n >= 0.8, `${toward}/${n}`);
});

test("five coach playbooks, eight plays each, labeled by style with no team names", async () => {
  const m = await load();
  const pb = await sim("playbooks.js");
  assert.equal(pb.PLAYBOOK_ORDER.length, 5);
  const teams = /49ers|Rams|Steelers|Packers|Cowboys|Chiefs|Bears|Lions|Seahawks/;
  for (const id of pb.PLAYBOOK_ORDER) {
    const b = pb.PLAYBOOKS[id];
    assert.match(b.displayName, /-style$/);
    assert.equal(b.plays.length, 8, id);
    assert.ok(!teams.test(JSON.stringify(b)), `${id} names a team`);
    for (const mech of b.mechanics) assert.ok(pb.mechanicBlurb(mech));
    for (const p of b.plays) {
      assert.ok(m.offense.CONCEPTS[p.concept], `${id}/${p.name}: ${p.concept}`);
      for (const f of p.formations) assert.ok(m.offense.FORMATIONS[f], `${id}/${p.name}: ${f}`);
    }
  }
  assert.throws(() => pb.mechanicBlurb("nope"));
});

test("every playbook play runs on the shared engine and speaks in its book's voice", async () => {
  const m = await load();
  const pb = await sim("playbooks.js");
  for (const id of pb.PLAYBOOK_ORDER) {
    for (const p of pb.PLAYBOOKS[id].plays) {
      const s = m.engine.createSnap(setup(m, { formation: p.formations[0], concept: p.concept, kill: "slantFlat", coverage: "cover3", book: pb.bookSetup(id, p) }));
      const wantName = m.offense.fitPlayName(p.name, { formation: s.formation, motion: s.motionMan ? s.motionType : null, shift: !!(s.motionMan && s.motionType === "shift") });
      assert.ok(s.call.some((t) => t.text.includes(wantName)), `${id}/${p.name} (want ${wantName}): ${s.call.map((t) => t.text).join(" | ")}`);
      m.engine.command(s, { type: "snap" });
      let thrown = false;
      for (let i = 0; i < 900 && s.phase !== "dead"; i++) {
        if (!thrown && s.phase === "live" && s.reads.length && s.t >= s.beats[0]) thrown = m.engine.command(s, { type: "throw", id: s.reads[0].id, throwType: "bullet" });
        m.engine.step(s);
      }
      assert.equal(s.phase, "dead", `${id}/${p.name} never ended`);
      const g = m.grading.gradeSnap(s);
      if (p.type === "run") {
        assert.equal(s.result.kind, "run", `${id}/${p.name} is a called run`);
        if (s.drop.run && !s.drop.rpo && !s.drop.option) assert.equal(g.play, null, `${id}/${p.name}: a handoff has nothing of his to grade`);
      } else assert.ok(g.play !== undefined && g.play !== null);
    }
  }
});

test("playbook modifiers: timing windows, long fakes, shifts, condensed splits, personnel", async () => {
  const m = await load();
  const pb = await sim("playbooks.js");
  const B = pb.PLAYBOOKS;
  const mk = (id, name, extra = {}) => {
    const p = B[id].plays.find((x) => x.name === name);
    return m.engine.createSnap(setup(m, { formation: p.formations[0], concept: p.concept, kill: "slantFlat", book: pb.bookSetup(id, p), ...extra }));
  };
  const base = m.engine.createSnap(setup(m, { formation: "gunTrips", concept: "slantFlat" }));
  assert.ok(mk("mccarthy", "Dragon").knobs.rhythmWidth < base.knobs.rhythmWidth);
  assert.ok(mk("mcvay", "Mesh").knobs.eyeBite > base.knobs.eyeBite);
  const johnsonBoot = mk("johnson", "Boot Flood");
  const plainBoot = m.engine.createSnap(setup(m, { formation: "aceTwins", concept: "paBoot" }));
  assert.ok(johnsonBoot.drop.fake > plainBoot.drop.fake, "long fake");
  assert.equal(m.engine.command(base, { type: "shift" }), false, "no shifts outside the Johnson book");
  const jNoShift = mk("johnson", "Stick", { motion: null });
  assert.equal(m.engine.command(jNoShift, { type: "shift" }), false, "Johnson snap without a shifting man refuses shift command");
  const j = mk("johnson", "Boot Flood", { motion: { type: "shift" } });
  assert.ok(m.engine.command(j, { type: "shift" }));
  assert.equal(j.shifts, 1);
  const condensed = mk("mcvay", "Dagger");
  const spread = m.engine.createSnap(setup(m, { formation: "ucDoubles", concept: "dagger" }));
  const wideOf = (s) => Math.max(...s.offense.filter((p) => p.pos === "WR").map((p) => Math.abs(p.x - s.ballX)));
  assert.ok(wideOf(condensed) < wideOf(spread) - 2, "condensed splits");
  assert.ok(mk("mcvay", "13 Leak Shot").defense.filter((d) => d.pos === "LB").length >= 3, "13 personnel pulls base defense");
});

test("playbook play-calling follows the situation and the daily stays the same for everyone", async () => {
  const m = await load();
  const pb = await sim("playbooks.js");
  const { createRng } = await sim("rng.js");
  const rng = createRng(9);
  for (const id of pb.PLAYBOOK_ORDER) {
    for (let i = 0; i < 40; i++) {
      const daily = pb.pickBookPlay(rng, id, { daily: true, down: 2, togo: 7, los: 40 });
      assert.notEqual(daily.play.type, "run", "the Daily is about the throw: no called runs");
      const used = pb.pickBookPlay(rng, id, { daily: true, down: 2, togo: 7, los: 40 }, { trick: true });
      assert.notEqual(used.play.type, "trick", "one trick play a day");
    }
  }
  const knobs = m.knobs.KNOBS;
  const a = m.game.createGame("daily", knobs, { dateKey: "2026-12-10", playbook: "shanahan" });
  const b = m.game.createGame("daily", knobs, { dateKey: "2026-12-10", playbook: "shanahan" });
  assert.deepEqual(a.scenarios.map((s) => s.play.name), b.scenarios.map((s) => s.play.name));
  const names = new Set(pb.PLAYBOOKS.shanahan.plays.map((p) => p.name));
  assert.ok(a.scenarios.every((s) => names.has(s.play.name)));
});

test("a delay of game replays the down five yards back as a fresh rep", async () => {
  const m = await load();
  const { g, scenarios } = await scenarioSet(m, 21, 4);
  for (const sc of scenarios) {
    const s = m.game.startSnap(g, sc);
    s.playClock = 1;
    for (let i = 0; i < 120 && s.phase === "presnap"; i++) m.engine.step(s);
    assert.equal(s.result.kind, "delay");
    const next = m.game.replayScenario(sc);
    assert.notEqual(next.seed, sc.seed);
    assert.equal(next.los, Math.max(1, sc.los - 5));
    assert.equal(next.togo, Math.min(sc.togo + 5, 100 - next.los));
  }
});

test("no flags but delay of game, and no result or grade is ever NaN", async () => {
  const m = await load();
  const pb = await sim("playbooks.js");
  const allowed = new Set(["complete", "incomplete", "int", "sack", "run", "scramble"]);
  const finite = (v) => typeof v === "number" && Number.isFinite(v);
  let n = 0;
  for (const id of pb.PLAYBOOK_ORDER) {
    for (const p of pb.PLAYBOOKS[id].plays) {
      for (const coverage of ["cover1Blitz", "cover0", "cover3", "cover2"]) {
        for (const choice of ["Z", "read1", "check", "away", "hard", "none"]) {
          const s = m.engine.createSnap(setup(m, { seed: 40 + n % 7, formation: p.formations[0], concept: p.concept, kill: "slantFlat", coverage, book: pb.bookSetup(id, p), auto: true, down: 1 + (n % 3) }));
          m.engine.command(s, { type: "set" });
          if (choice === "hard") for (let i = 0; i < 4; i++) m.engine.command(s, { type: "hardCount" });
          for (let i = 0; i < 400 && s.phase === "presnap" && !m.engine.readyToSnap(s); i++) m.engine.step(s);
          for (let h = 0; h < s.snapCount; h++) m.engine.command(s, { type: "hut" });
          for (let i = 0; i < 300 && s.phase === "presnap"; i++) m.engine.step(s);
          const target = choice === "Z" ? s.offense.find((q) => q.label === "Z" && q.routeKey !== "block" && q.routeKey !== "stalk") : choice === "read1" ? s.reads[0] && s.byId[s.reads[0].id] : choice === "check" ? s.offense.find((q) => q.pos === "RB" && q.route && !q.route.block) : null;
          let done = false;
          for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
            if (!done && s.phase === "live" && s.t > 1.1) {
              if (target) done = m.engine.command(s, { type: "throw", id: target.id, throwType: m.engine.autoThrowType(s, target) });
              else if (choice === "away") done = m.engine.command(s, { type: "throwAway" });
            }
            m.engine.step(s);
          }
          n++;
          const label = `${id}/${p.name}/${coverage}/${choice}`;
          assert.equal(s.phase, "dead", `${label} never ended`);
          assert.ok(allowed.has(s.result.kind), `${label}: ${s.result.kind}`);
          assert.ok(finite(s.result.yards), `${label}: yards ${s.result.yards}`);
          const g = m.grading.gradeSnap(s);
          assert.ok(g.play === null || finite(g.play), `${label}: grade ${g.play}`);
        }
      }
    }
  }
  assert.ok(n > 900);
});

// What each word of a call does on the field. Every token kind must be
// accounted for: an unknown kind fails the test.
function checkCallOnField(m, s, label) {
  const off = m.offense;
  const side = s.dir > 0 ? "Right" : "Left";
  const problems = [];
  const sideOf = (p) => Math.sign(p.x - s.ballX);
  for (const tk of s.call) {
    switch (tk.kind) {
      case "personnel": {
        const digits = tk.text.match(/\d\d/)[0];
        const backs = s.offense.filter((p) => p.pos === "RB" || p.pos === "FB").length;
        const tes = s.offense.filter((p) => p.pos === "TE").length;
        if (`${backs}${tes}` !== digits) problems.push(`${tk.text}: ${backs} backs, ${tes} TEs`);
        break;
      }
      case "formation":
      case "strength": {
        const word = /\b(Right|Rt)\b/.test(tk.text) ? 1 : /\b(Left|Lt)\b/.test(tk.text) ? -1 : 0;
        const f1 = s.byRole.f1;
        if (word && word !== s.dir) problems.push(`${tk.text}: call side ${side}`);
        if (word && f1 && sideOf(f1) !== s.dir) problems.push(`${tk.text}: ${f1.label} lined up on the other side`);
        break;
      }
      case "motion":
        if (tk.text === "Shift") {
          if (!s.shifts) problems.push("called shift didn't run");
        } else {
          const [lab, word] = tk.text.split(/-(.+)/);
          const mm = s.motion;
          if (!mm) problems.push(`${tk.text}: no motion ran`);
          else {
            if (s.byId[mm.id].label !== lab) problems.push(`${tk.text}: ${s.byId[mm.id].label} went in motion`);
            if (off.MOTION_WORD[mm.type] !== word) problems.push(`${tk.text}: ran ${mm.type}`);
          }
        }
        break;
      case "protection": {
        const right = /Ram|^\d2$|18/.test(tk.text);
        const left = /Lion|^\d3$|19/.test(tk.text);
        if ((right && s.slide !== 1) || (left && s.slide !== -1) || (!right && !left)) problems.push(`${tk.text}: slide ${s.slide}`);
        const count = off.protectionFor(s.routeMap).count;
        const said = /^(\d)0 /.test(tk.text) ? Number(tk.text[0]) : /^\d[23]$/.test(tk.text) ? Number(tk.text[0]) : null;
        if (said && said !== Math.min(7, Math.max(5, count))) problems.push(`${tk.text}: ${count}-man`);
        break;
      }
      case "concept": {
        const routes = off.conceptRoutes(s.concept, s.formation);
        for (const [role, key] of Object.entries(routes)) {
          const p = s.byRole[role];
          if (p && p.routeKey !== key && !s.hotRoutes[p.id]) problems.push(`${tk.text}: ${p.label} runs ${p.routeKey}, not ${key}`);
        }
        if (/^\d+$/.test(tk.text)) {
          const roles = ["b1", "f2", "f1"].filter((r) => routes[r] !== undefined);
          const want = roles.map((r) => String(off.DIGITS[routes[r]] ?? 9)).join("");
          if (tk.text !== want) problems.push(`digits ${tk.text} vs routes ${want}`);
        }
        break;
      }
      case "tag": {
        const [lab, tag] = tk.text.split(/-(.+)/);
        const p = s.offense.find((q) => q.label === lab);
        if (!p || off.ROUTE_TAG[p.routeKey] !== tag) problems.push(`${tk.text}: ${p ? p.routeKey : "nobody"}`);
        break;
      }
      case "kill": {
        const name = tk.text.replace(/^(Kill|Check) /, "");
        const expected = s.book?.conceptNames?.[s.killConcept] || off.CONCEPTS[s.killConcept].name;
        if (expected !== name) problems.push(`${tk.text}: kill is ${expected}`);
        break;
      }
      case "count": {
        const want = tk.text === "Silent" ? "silent" : tk.text === "On two" ? 2 : 1;
        if ((want === "silent" && !s.silent) || (want !== "silent" && s.snapCount !== want)) problems.push(`${tk.text}: count ${s.silent ? "silent" : s.snapCount}`);
        break;
      }
      default:
        problems.push(`unmapped word kind ${tk.kind} (${tk.text})`);
    }
  }
  return problems.map((p) => `${label}: ${p}`);
}

test("every word of every call happens on the field: formation, shifts and motions, protection, routes, kill and count", async () => {
  const m = await load();
  const pb = await sim("playbooks.js");
  const runLine = (s) => {
    m.engine.command(s, { type: "set" });
    for (let i = 0; i < 60 * 5 && s.phase === "presnap"; i++) m.engine.step(s);
  };
  const problems = [];
  let calls = 0;
  for (const id of pb.PLAYBOOK_ORDER) {
    for (const p of pb.PLAYBOOKS[id].plays) {
      for (const formation of p.formations) {
        for (const dir of [1, -1]) {
          for (const seed of [5, 6, 7]) {
            const s = m.engine.createSnap(setup(m, { seed, dir, formation, concept: p.concept, kill: "slantFlat", coverage: "cover3", book: pb.bookSetup(id, p), auto: true }));
            runLine(s);
            problems.push(...checkCallOnField(m, s, `${id}/${p.name}/${formation}/${dir}/${seed}`));
            calls++;
          }
        }
      }
    }
  }
  for (const system of Object.keys(m.offense.TERMINOLOGIES)) {
    for (const pkg of m.offense.PACKAGES) {
      for (const dir of [1, -1]) {
        const s = m.engine.createSnap(setup(m, { seed: 9, dir, formation: pkg.formation, concept: pkg.p1, kill: pkg.p2, coverage: "cover1", terminology: system, auto: true }));
        runLine(s);
        problems.push(...checkCallOnField(m, s, `${system}/${pkg.p1}/${pkg.formation}/${dir}`));
        calls++;
      }
    }
  }
  assert.deepEqual(problems.slice(0, 12), [], `${problems.length} mismatches in ${calls} calls`);
  // And the called motion runs before the snap: pressing the snap early waits for it.
  const s = m.engine.createSnap(setup(m, { seed: 5, formation: "gunTrips", concept: "stick", coverage: "cover3", auto: true }));
  if (s.motionMan) {
    m.engine.command(s, { type: "hut" });
    assert.equal(s.phase, "presnap", "an early snap waits for the called motion");
    for (let i = 0; i < 60 * 6 && s.phase === "presnap"; i++) m.engine.step(s);
    assert.ok(s.motion, "the motion ran");
  }
});

// ---------------------------------------------------------------- player-decision options
// protectionCalls, scramble and fullCall are off by default. QB1's main game
// sets none of them, and a snap with them off must not change.

// Reach the snap at the line (the called motion runs), holding the ball
// through the play unless `during` acts.
function playOut(m, state, { atLine, during } = {}) {
  m.engine.command(state, { type: "set" });
  for (let i = 0; i < 900 && state.phase === "presnap"; i++) {
    if (i === 200 && atLine) atLine(state);
    if (i > 200 && m.engine.readyToSnap(state)) m.engine.command(state, { type: "hut" });
    m.engine.step(state);
  }
  for (let i = 0; i < 1500 && state.phase !== "dead"; i++) {
    if (during) during(state);
    m.engine.step(state);
  }
  return state;
}

const fingerprint = (s) => JSON.stringify({ r: s.result, call: s.call.map((t) => t.text), free: s.protection.free, pos: [...s.offense, ...s.defense].map((p) => [p.x.toFixed(4), p.y.toFixed(4)]) });

test("options off: no review, no pocket moves, the same call and the same snap", async () => {
  const m = await load();
  const base = setup(m, { coverage: "fireZone", auto: true });
  const plain = playOut(m, m.engine.createSnap(base));
  assert.equal(plain.protectionReview, undefined);
  assert.equal(plain.counted, null);
  const live = m.engine.createSnap(base);
  m.engine.command(live, { type: "snap" });
  for (let i = 0; i < 80; i++) m.engine.step(live);
  for (const type of ["climb", "escape", "run", "plant"]) assert.equal(m.engine.command(live, { type, dir: 1 }), false, `${type} is refused`);
  // The scramble and the full call change nothing until they're used.
  const unused = playOut(m, m.engine.createSnap({ ...base, scramble: true }));
  assert.equal(fingerprint(unused), fingerprint(plain));
  const worded = playOut(m, m.engine.createSnap({ ...base, fullCall: true }));
  assert.equal(JSON.stringify({ ...JSON.parse(fingerprint(worded)), call: 0 }), JSON.stringify({ ...JSON.parse(fingerprint(plain)), call: 0 }));
  // With the options off, declaring the Mike still just slides the line toward him.
  const s = m.engine.createSnap(base);
  const will = s.defense.find((d) => d.role === "WILL");
  assert.ok(m.engine.command(s, { type: "mike", id: will.id }));
  assert.equal(s.slide, will.x < s.ballX ? -1 : 1);
});

test("protectionCalls: a four-man rush is blocked exactly as before", async () => {
  const m = await load();
  for (const coverage of ["cover3", "cover2", "cover1"]) {
    const base = setup(m, { coverage, auto: true });
    const a = playOut(m, m.engine.createSnap(base));
    const b = playOut(m, m.engine.createSnap({ ...base, protectionCalls: true }));
    assert.equal(fingerprint(b), fingerprint(a), coverage);
    assert.deepEqual(b.protectionReview.free, []);
    assert.equal(b.protectionReview.changed, false);
  }
});

test("protectionCalls: the line has the four down and the Mike; the right call picks up the blitz", async () => {
  const m = await load();
  let fixed = 0;
  let tried = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const base = setup(m, { seed, coverage: "fireZone", formation: "gunDoubles", concept: "curlFlat", kill: "smash", auto: true, protectionCalls: true });
    const center = playOut(m, m.engine.createSnap(base));
    const rv = center.protectionReview;
    assert.equal(rv.mikeId, "d_MIKE", "the center points the middle linebacker");
    // Nobody on the line blocks a man outside the count.
    for (const [rusher, blocker] of center.protection.byRusher) {
      if (center.byId[blocker].pos === "OL") assert.ok(center.counted.has(rusher), `${blocker} blocked ${rusher}, who wasn't in the count`);
    }
    if (rv.best.free.length >= rv.free.length) continue;
    tried++;
    const right = playOut(m, m.engine.createSnap(base), {
      atLine(s) {
        if (rv.best.mikeId !== s.mikeId) assert.ok(m.engine.command(s, { type: "mike", id: rv.best.mikeId }));
        if (rv.best.slide !== s.slide) assert.ok(m.engine.command(s, { type: "slide", value: rv.best.slide }));
      },
    });
    assert.ok(right.protectionReview.free.length < rv.free.length, `seed ${seed}: the better call leaves fewer free`);
    assert.ok(right.protectionReview.changed);
    const sackT = (s) => (s.result.kind === "sack" ? s.result.t : 99);
    if (sackT(right) > sackT(center) + 0.3) fixed++;
    // The film room names the miss and the fix, and credits the right call.
    const miss = m.grading.gradeSnap(center);
    assert.ok(miss.notes.some((n) => /came free/.test(n) && /(Point No\. \d+ as the Mike|Flip the slide)/.test(n)), miss.notes.join(" | "));
    const hit = m.grading.gradeSnap(right);
    if (!right.protectionReview.free.length) {
      assert.ok(hit.notes.some((n) => /Your protection call picked it up/.test(n)), hit.notes.join(" | "));
      assert.equal(hit.checks.presnap, 1, "and the call counts for him");
    }
  }
  assert.ok(tried >= 6, `only ${tried} of 12 fire zones were fixable`);
  assert.ok(fixed >= tried * 0.6, `the right call bought time on ${fixed} of ${tried}`);
});

test("protectionCalls: pointing a man who doesn't come wastes the count, and a lineman can't be the Mike", async () => {
  const m = await load();
  const base = setup(m, { seed: 3, coverage: "cover1Dog", formation: "gunDoubles", concept: "curlFlat", kill: "smash", auto: true, protectionCalls: true });
  const s = m.engine.createSnap(base);
  const end = s.defense.find((d) => d.pos === "EDGE");
  assert.equal(m.engine.command(s, { type: "mike", id: end.id }), false);
  assert.equal(m.engine.command(s, { type: "mike", id: "o_X" }), false);
  const who = m.engine.mikeCandidates(s);
  assert.ok(who.length >= 2 && who.every((d) => d.pos !== "DL" && d.pos !== "EDGE"));
  assert.deepEqual(who.map((d) => d.x), [...who.map((d) => d.x)].sort((a, b) => a - b), "left to right");
  // Both linebackers come: point a corner instead and one more is free.
  const center = playOut(m, m.engine.createSnap(base));
  const corner = center.defense.find((d) => d.role === "LCB");
  const wrong = playOut(m, m.engine.createSnap(base), { atLine: (st) => assert.ok(m.engine.command(st, { type: "mike", id: corner.id })) });
  assert.ok(wrong.protectionReview.free.length > center.protectionReview.free.length, `${wrong.protectionReview.free} vs ${center.protectionReview.free}`);
  const g = m.grading.gradeSnap(wrong);
  assert.ok(g.checks.presnap <= 0 && g.notes.some((n) => /came free/.test(n)), g.notes.join(" | "));
});

test("scramble: step up, get out, set his feet and throw", async () => {
  const m = await load();
  const base = setup(m, { coverage: "cover3", formation: "gunDoubles", concept: "curlFlat", kill: "smash", auto: true, scramble: true });
  // The rush brings him down on about half of these, so take the first seed
  // on which he gets out and gets the ball off.
  const getsOff = (seed) => {
    const q = m.engine.createSnap({ ...base, seed });
    m.engine.command(q, { type: "snap" });
    for (let i = 0; i < 400 && !q.qbSet && q.phase === "live"; i++) m.engine.step(q);
    m.engine.command(q, { type: "climb" });
    for (let i = 0; i < 60; i++) m.engine.step(q);
    m.engine.command(q, { type: "escape", dir: 1 });
    for (let i = 0; i < 70; i++) m.engine.step(q);
    if (!(q.outsidePocket && q.qb.x > q.ballX + 3.5)) return false;
    m.engine.command(q, { type: "plant" });
    for (let i = 0; i < 40 && q.phase === "live"; i++) m.engine.step(q);
    if (q.phase !== "live") return false;
    m.engine.command(q, { type: "throw", id: q.reads[0].id, throwType: "bullet" });
    for (let i = 0; i < 120 && q.phase !== "dead" && !q.throwInfo; i++) m.engine.step(q);
    return !!q.throwInfo;
  };
  let seed = base.seed;
  while (seed < base.seed + 12 && !getsOff(seed)) seed++;
  assert.ok(seed < base.seed + 12, "he got out and threw on one of 12 seeds");
  const s = m.engine.createSnap({ ...base, seed });
  m.engine.command(s, { type: "snap" });
  assert.equal(m.engine.command(s, { type: "climb" }), false, "not while he's catching the snap");
  while (!s.qbSet) m.engine.step(s);
  const y0 = s.qb.y;
  assert.ok(m.engine.command(s, { type: "climb" }));
  for (let i = 0; i < 60; i++) m.engine.step(s);
  assert.ok(s.qb.y - y0 > 0.8 && s.qb.y - y0 < 2.5, `climbed ${(s.qb.y - y0).toFixed(2)} yards`);
  assert.equal(s.platform, "set", "and his feet are set again");
  assert.equal(s.scramble, null, "a step up is not a scramble");
  assert.ok(m.engine.command(s, { type: "escape", dir: 1 }));
  for (let i = 0; i < 70; i++) m.engine.step(s);
  assert.ok(s.scramble && s.scramble.dir === 1 && "ttc" in s.scramble, "out the right side");
  assert.ok(s.outsidePocket && s.qb.x > s.ballX + 3.5, `outside the tackle at x ${(s.qb.x - s.ballX).toFixed(1)}`);
  assert.ok(s.qb.y < s.los, "still behind the line");
  assert.equal(s.platform, "moving");
  assert.ok(m.engine.command(s, { type: "plant" }));
  for (let i = 0; i < 40 && s.phase === "live"; i++) m.engine.step(s);
  if (s.phase === "live") {
    assert.equal(s.platform, "set", "planted");
    const r = s.reads[0];
    assert.ok(m.engine.command(s, { type: "throw", id: r.id, throwType: "bullet" }));
    for (let i = 0; i < 900 && s.phase !== "dead"; i++) m.engine.step(s);
    assert.ok(s.throwInfo, "the ball came out");
    const g = m.grading.gradeSnap(s);
    // (A pick is graded as a pick, with no timing to speak of.)
    if (s.result.kind !== "int") {
      assert.equal(g.checks.timing, "on", "off schedule: no beat to be late on");
      assert.ok(g.notes.some((n) => /left a clean pocket|Right time to leave/.test(n)), g.notes.join(" | "));
    }
  }
});

test("scramble: tuck it and run, and slide", async () => {
  const m = await load();
  const base = setup(m, { coverage: "cover1", formation: "gunDoubles", concept: "verts", kill: "smash", auto: true, scramble: true });
  let gained = 0;
  let runs = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const s = m.engine.createSnap({ ...base, seed });
    m.engine.command(s, { type: "snap" });
    while (!s.qbSet) m.engine.step(s);
    for (let i = 0; i < 30; i++) m.engine.step(s);
    if (s.phase !== "live") continue;
    assert.ok(m.engine.command(s, { type: "run" }));
    assert.equal(m.engine.command(s, { type: "run" }), false, "already running");
    for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
      // Give himself up five yards downfield.
      if (s.qbRunner && s.qb.y > s.los + 5) m.engine.command(s, { type: "slide" });
      m.engine.step(s);
    }
    assert.ok(["scramble", "sack"].includes(s.result.kind), s.result.kind);
    if (s.result.kind !== "scramble") continue;
    runs++;
    gained += s.result.yards;
    assert.ok(s.qb.x > 0 && s.qb.x < 160 / 3, "he stayed in bounds");
    const g = m.grading.gradeSnap(s);
    assert.equal(g.label, "Scramble");
    // Graded on whether he had to leave: a clean pocket left is a minus play.
    assert.equal(/Left a clean pocket/.test(g.why), g.notes.some((n) => /You left a clean pocket/.test(n)), g.why);
    // (A first down with his legs can win it back, to 0.)
    if (/Left a clean pocket/.test(g.why)) assert.ok(g.play === -0.5 || (g.play === 0 && /first down|touchdown/.test(g.why)), g.why);
    else assert.ok(g.play >= 0, g.why);
  }
  assert.ok(runs >= 5, `${runs} of 8 runs got past the line`);
  assert.ok(gained / runs > 2 && gained / runs < 12, `a scramble averaged ${(gained / runs).toFixed(1)} yards`);
});

test("scramble: a touchdown says he scored. Under ten yards it grades what a first down does and the card says touchdown, not the first down", async () => {
  const m = await load();
  // A snap where he gets out and runs (the first seed that ends that way), left under pressure so nothing else is charged.
  let s = null;
  for (let seed = 42; seed < 72 && !(s && s.result && s.result.kind === "scramble" && s.scramble); seed++) {
    s = m.engine.createSnap(setup(m, { seed, coverage: "cover3", formation: "gunDoubles", concept: "curlFlat", kill: "smash", auto: true, scramble: true }));
    m.engine.command(s, { type: "snap" });
    for (let i = 0; i < 200 && !s.qbSet && s.phase === "live"; i++) m.engine.step(s);
    if (!m.engine.command(s, { type: "escape", dir: 1 })) continue;
    for (let i = 0; i < 70 && s.phase === "live"; i++) m.engine.step(s);
    m.engine.command(s, { type: "run" });
    for (let i = 0; i < 900 && s.phase !== "dead"; i++) m.engine.step(s);
  }
  assert.equal(s.result.kind, "scramble");
  s.scramble.pressure = "hurried";
  s.scramble.ttc = 0.6;
  const run = (yards, td, togo) => {
    s.result = { ...s.result, yards, td };
    s.togo = togo;
    return m.grading.gradeSnap(s);
  };
  // Four yards in from the 4.
  const short = run(4, true, 4);
  assert.equal(short.play, 0.5, short.why);
  assert.equal(short.why, "Made a play with his legs: the touchdown.");
  assert.equal(short.notes[0], "Scrambled in for the touchdown.");
  assert.ok(!/first down/.test(`${short.why} ${short.notes.join(" ")}`), `${short.why} / ${short.notes.join(" / ")}`);
  // Ten or more is the touchdown run it was.
  const long = run(12, true, 10);
  assert.deepEqual([long.play, long.why, long.notes[0]], [1, "Made a play with his legs: a touchdown run.", "Scrambled in for the touchdown."]);
  // Not a score: the words are what they were.
  const first = run(11, false, 10);
  assert.deepEqual([first.play, first.why, first.notes[0]], [0.5, "Made a play with his legs: the first down.", "Scrambled for the first down."]);
  const none = run(3, false, 10);
  assert.deepEqual([none.play, none.notes[0]], [0, "Scramble for 3."]);
});

test("scramble: the note prints the rusher's distance finely enough near the 1.4 s line that two cards either side of it never read the same", async () => {
  const m = await load();
  // A snap where he gets out and runs (the first seed that ends that way).
  let s = null;
  for (let seed = 42; seed < 72 && !(s && s.result && s.result.kind === "scramble" && s.scramble); seed++) {
    s = m.engine.createSnap(setup(m, { seed, coverage: "cover3", formation: "gunDoubles", concept: "curlFlat", kill: "smash", auto: true, scramble: true }));
    m.engine.command(s, { type: "snap" });
    for (let i = 0; i < 200 && !s.qbSet && s.phase === "live"; i++) m.engine.step(s);
    if (!m.engine.command(s, { type: "escape", dir: 1 })) continue;
    for (let i = 0; i < 70 && s.phase === "live"; i++) m.engine.step(s);
    m.engine.command(s, { type: "run" });
    for (let i = 0; i < 900 && s.phase !== "dead"; i++) m.engine.step(s);
  }
  assert.equal(s.result.kind, "scramble");
  const note = (ttc) => {
    s.scramble.pressure = "clean";
    s.scramble.ttc = ttc;
    const g = m.grading.gradeSnap(s);
    return [g.notes.find((n) => /left a clean pocket|Right time to leave/.test(n)), g.play];
  };
  const seconds = (text) => text.match(/(?:was|rusher was) ([\d.]+) s/)[1];
  // A tick apart across the line: one had to leave and one didn't, and the numbers differ.
  for (const [under, over] of [[1.39, 1.41], [1.3996, 1.4], [1.399, 1.4004], [1.3834, 1.4001], [1.36, 1.44]]) {
    const [a, ga] = note(under);
    const [b, gb] = note(over);
    assert.ok(/^Right time to leave/.test(a) && /^You left a clean pocket/.test(b), `${a} / ${b}`);
    assert.ok(gb <= ga, "leaving a clean pocket never grades above leaving under pressure");
    assert.notEqual(seconds(a), seconds(b), `${under} and ${over} print the same: ${a} / ${b}`);
    assert.ok(Number(seconds(a)) < 1.4 && Number(seconds(b)) >= 1.4, `each prints on its own side of the line: ${seconds(a)}, ${seconds(b)}`);
  }
  // Away from the line, a tenth is enough.
  assert.equal(seconds(note(0.82)[0]), "0.8");
  assert.equal(seconds(note(2.26)[0]), "2.3");
});

test("scramble: sacked in the pocket, the film room names the move he didn't make", async () => {
  const m = await load();
  const s = playOut(m, m.engine.createSnap(setup(m, { coverage: "cover0", formation: "gunDoubles", concept: "verts", kill: "smash", auto: true, scramble: true })));
  assert.equal(s.result.kind, "sack");
  const g = m.grading.gradeSnap(s);
  assert.ok(g.notes.some((n) => /Step up inside it|Get out to the side away/.test(n)), g.notes.join(" | "));
});

test("scramble: manual WASD moves in pocket, crosses LOS into qbRunner, steers open field, clamps own end zone, and respects meshes", async () => {
  const m = await load();
  const { END_LINE_OWN } = await sim("field.js");
  // 1. Pocket 8-way movement & platform reset without triggering scramble inside the tackle box.
  const p = m.engine.createSnap(setup(m, { seed: 42, coverage: "cover3", formation: "gunDoubles", concept: "curlFlat", kill: "smash", auto: true, scramble: true }));
  m.engine.command(p, { type: "snap" });
  while (!p.qbSet) m.engine.step(p);
  const startX = p.qb.x;
  const startY = p.qb.y;
  assert.ok(m.engine.command(p, { type: "move", x: 1, y: 0, manual: true }));
  for (let i = 0; i < 24; i++) m.engine.step(p);
  assert.ok(p.qb.x > startX + 0.5, "D moves QB right in pocket");
  assert.equal(p.scramble, null, "small pocket slide stays on-schedule (no scramble drill)");
  assert.ok(m.engine.command(p, { type: "move", x: -1, y: 0, manual: true }));
  // Held until he is back, with time to turn round on the measured body.
  for (let i = 0; i < 70 && !(p.qb.x < startX + 0.1); i++) m.engine.step(p);
  assert.ok(p.qb.x < startX + 0.1, "A slides QB back left");
  assert.ok(m.engine.command(p, { type: "move", x: 0, y: -1, manual: true }));
  for (let i = 0; i < 24; i++) m.engine.step(p);
  assert.ok(p.qb.y < startY - 0.3, "S drifts QB deeper in pocket");
  assert.ok(m.engine.command(p, { type: "move", x: 0, y: 0, manual: true }));
  for (let i = 0; i < 36 && p.phase === "live"; i++) m.engine.step(p);
  if (p.phase === "live") assert.equal(p.platform, "set", "releasing WASD brakes and resets feet");

  // 2. Non-sprint straight-up LOS crossing flips scramble + qbRunner, supports manual open-field steering, AI fallback on release, and positive scramble yards / slide.
  let crossed = null;
  let steeredLeft = false;
  let aiFallbackRan = false;
  let slid = false;
  for (let seed = 10; seed < 40 && !(crossed && steeredLeft && aiFallbackRan && slid); seed++) {
    const s = m.engine.createSnap(setup(m, { seed, coverage: "cover2", formation: "gunDoubles", concept: "verts", kill: "smash", auto: true, scramble: true }));
    m.engine.command(s, { type: "snap" });
    while (s.phase === "live" && !s.qbSet) m.engine.step(s);
    // Walk straight up the middle with non-sprint manual W. From the deeper
    // drop that walk outlasts the pocket, so the rush is kept down until he
    // crosses.
    for (const r of s.rushers) r.down = 99;
    m.engine.command(s, { type: "move", x: 0, y: 1, manual: true });
    for (let i = 0; i < 400 && s.phase === "live" && !s.qbRunner; i++) m.engine.step(s);
    if (!s.qbRunner || s.phase !== "live") continue;
    for (const r of s.rushers) r.down = 0;
    crossed = s;
    assert.ok(s.scramble, "crossing LOS without sprint still initializes state.scramble");
    assert.ok(s.qb.y > s.los + 0.3, "qbRunner activates right across the LOS");
    // Steer left manually past the LOS: AI runLane must not overwrite moveInput.
    const xBefore = s.qb.x;
    m.engine.command(s, { type: "move", x: -1, y: 0, manual: true });
    for (let i = 0; i < 30 && s.phase === "live"; i++) m.engine.step(s);
    if (s.phase !== "live") continue;
    if (s.qb.x < xBefore - 1.0 && s.moveInput && s.moveInput.manual && s.moveInput.x === -1) steeredLeft = true;
    // Release WASD: AI runLane resumes automatically downfield.
    m.engine.command(s, { type: "move", x: 0, y: 0, manual: true });
    const yBeforeFallback = s.qb.y;
    for (let i = 0; i < 25 && s.phase === "live"; i++) m.engine.step(s);
    if (s.phase === "live" && s.qb.y > yBeforeFallback + 1.0 && s.moveInput && !s.moveInput.manual) aiFallbackRan = true;
    if (s.phase === "live" && s.qb.y > s.los + 1) {
      assert.ok(m.engine.command(s, { type: "slide" }), "slide works after non-sprint LOS crossing");
      assert.equal(s.result.kind, "scramble");
      assert.ok(s.result.yards > 0, `positive scramble yards (${s.result.yards}), never 0-yd sack`);
      slid = true;
    }
  }
  assert.ok(crossed, "crossed LOS straight up with non-sprint manual W");
  assert.ok(steeredLeft, "manual WASD steered left past LOS without AI runLane overwrite");
  assert.ok(aiFallbackRan, "releasing WASD past LOS resumed AI runLane fallback");
  assert.ok(slid, "non-sprint LOS crossing allowed clean positive-yard scramble slide");

  // 3. Own-end-zone clamp when backed up on the 1-yard line holding S.
  const backed = m.engine.createSnap(setup(m, { seed: 42, los: 1, coverage: "cover3", formation: "gunDoubles", concept: "verts", kill: "smash", auto: true, scramble: true }));
  m.engine.command(backed, { type: "snap" });
  while (backed.phase === "live" && !backed.qbSet) m.engine.step(backed);
  m.engine.command(backed, { type: "move", x: 0, y: -1, manual: true });
  for (let i = 0; i < 240 && backed.phase === "live"; i++) {
    m.engine.step(backed);
    assert.ok(backed.qb.y >= END_LINE_OWN + 0.49, `QB stayed inside own end line (y=${backed.qb.y})`);
  }

  // 4. Non-sprint crossing tackled in open field grades as positive scramble, never 0-yd sack; and R auto-run takes over cleanly.
  let tackledPastLos = false;
  for (let seed = 10; seed < 40 && !tackledPastLos; seed++) {
    const t = m.engine.createSnap(setup(m, { seed, coverage: "cover2", formation: "gunDoubles", concept: "verts", kill: "smash", auto: true, scramble: true }));
    m.engine.command(t, { type: "snap" });
    while (t.phase === "live" && !t.qbSet) m.engine.step(t);
    m.engine.command(t, { type: "move", x: 0, y: 1, manual: true });
    for (const r of t.rushers) r.down = 99;
    for (let i = 0; i < 400 && t.phase === "live" && !t.qbRunner; i++) m.engine.step(t);
    for (const r of t.rushers) r.down = 0;
    for (let i = 0; i < 700 && t.phase === "live"; i++) m.engine.step(t);
    if (t.qbRunner && t.result && t.result.kind === "scramble" && t.result.yards > 0) tackledPastLos = true;
  }
  assert.ok(tackledPastLos, "non-sprint LOS crossing tackled downfield ends as positive-yard scramble, not 0-yd sack");

  const autoRun = m.engine.createSnap(setup(m, { seed: 42, coverage: "cover3", formation: "gunDoubles", concept: "verts", kill: "smash", auto: true, scramble: true }));
  m.engine.command(autoRun, { type: "snap" });
  while (autoRun.phase === "live" && !autoRun.qbSet) m.engine.step(autoRun);
  assert.ok(m.engine.command(autoRun, { type: "move", x: -1, y: 0, manual: true }));
  for (let i = 0; i < 12; i++) m.engine.step(autoRun);
  assert.ok(m.engine.command(autoRun, { type: "run" }), "R auto-run command succeeds after manual WASD");
  assert.ok(autoRun.tucked && autoRun.moveInput && !autoRun.moveInput.manual, "R hands off to AI runLane");

  // 5. Mesh gating: manual WASD does not break called run handoffs, auto-keep zone read, or auto-pull RPOs before mesh.
  const runSnap = m.engine.createSnap(setup(m, { seed: 5, coverage: "cover3", formation: "iPro", concept: "zoneRun", kill: "stick", auto: true, scramble: true }));
  m.engine.command(runSnap, { type: "snap" });
  m.engine.command(runSnap, { type: "move", x: 1, y: 0, manual: true });
  for (let i = 0; i < 120 && runSnap.phase === "live"; i++) m.engine.step(runSnap);
  assert.equal(runSnap.result && runSnap.result.kind, "run", "called run handed off cleanly despite held manual WASD");

  const optSnap = m.engine.createSnap(setup(m, { seed: 5, coverage: "cover3", formation: "gunDoubles", concept: "zoneRead", kill: "stick", auto: true, scramble: true }));
  m.engine.command(optSnap, { type: "snap" });
  m.engine.command(optSnap, { type: "move", x: 1, y: 0, manual: true });
  for (let i = 0; i < 80 && optSnap.phase === "live"; i++) m.engine.step(optSnap);
  assert.ok(!optSnap.optionKeep, "held manual WASD did not accidentally trigger zone-read keep");

  const rpoSnap = m.engine.createSnap(setup(m, { seed: 5, coverage: "cover3", formation: "gunDoubles", concept: "rpoSlants", kill: "stick", auto: true, scramble: true }));
  m.engine.command(rpoSnap, { type: "snap" });
  m.engine.command(rpoSnap, { type: "move", x: 1, y: 0, manual: true });
  for (let i = 0; i < 80 && rpoSnap.phase === "live"; i++) m.engine.step(rpoSnap);
  assert.ok(!rpoSnap.qbPulled, "held manual WASD did not accidentally pull RPO before mesh");
});

// A steered QB on a snap whose defenders are kept down, so the run goes where
// the test sends it.
function steeredSnap(m, overrides = {}) {
  const s = m.engine.createSnap(setup(m, { seed: 42, los: 40, coverage: "cover3", formation: "gunDoubles", concept: "verts", kill: "smash", auto: true, scramble: true, ...overrides }));
  m.engine.command(s, { type: "snap" });
  for (const d of s.defense) d.down = 99;
  return s;
}
const steerTo = (m, s, x, y) => m.engine.command(s, { type: "move", x, y, manual: true });
function runUntil(m, s, done, max = 700) {
  for (let i = 0; i < max && s.phase === "live" && !done(s); i++) m.engine.step(s);
}

test("scramble: manual WASD runner who comes back behind the line can't throw and can still slide", async () => {
  const m = await load();
  for (const auto of [false, true]) {
    const s = steeredSnap(m);
    runUntil(m, s, (q) => q.qbSet);
    if (auto) m.engine.command(s, { type: "run" });
    else steerTo(m, s, 0, 1);
    runUntil(m, s, (q) => q.qb.y > q.los + 1);
    assert.ok(s.qbRunner && s.crossedAt > 0, "he crossed the line");
    steerTo(m, s, 0, -1);
    runUntil(m, s, (q) => q.qb.y < q.los - 3);
    assert.equal(s.phase, "live");
    const id = s.reads[0].id;
    assert.equal(m.engine.command(s, { type: "throw", id, throwType: "bullet" }), false, "no forward pass");
    assert.equal(m.engine.command(s, { type: "throw", id, throwType: "lob" }), false, "no lob");
    assert.equal(m.engine.command(s, { type: "throw", x: s.qb.x, y: s.los + 10 }), false, "no pass to a spot");
    assert.equal(m.engine.command(s, { type: "throwAway" }), false, "no throwaway");
    assert.ok(!s.throwQueue && !s.throwInfo && s.ball.state === "held");
    assert.ok(m.engine.command(s, { type: "slide" }), "he can give himself up behind the line");
    assert.equal(s.result.kind, "scramble");
    assert.ok(s.result.yards <= -3);
    const g = m.grading.gradeSnap(s);
    assert.ok(g.play < 0 && /Ran backward with the ball for a loss of \d+ yards\./.test(g.why), g.why);
  }

  // A throw pressed before he crossed and not yet released dies with the crossing.
  // He angles toward the left sideline on the way, so he can reach it
  // before the whistle.
  const q = steeredSnap(m);
  runUntil(m, q, (x) => x.qbSet);
  steerTo(m, q, -1, 0.6);
  runUntil(m, q, (x) => x.qbRunner);
  q.throwQueue = { type: "throw", id: q.reads[0].id, t0: q.t };
  steerTo(m, q, -1, -1);
  runUntil(m, q, (x) => x.qb.y < x.los - 2);
  assert.ok(!q.throwQueue && !q.throwInfo && q.phase === "live");

  // Out of bounds behind the line and the nine-second whistle are both runs.
  steerTo(m, q, -1, 0);
  runUntil(m, q, () => false);
  assert.deepEqual([q.result.kind, q.result.oob], ["scramble", true]);
  const late = steeredSnap(m, { los: 80 });
  runUntil(m, late, (x) => x.qbSet);
  steerTo(m, late, 0, 1);
  runUntil(m, late, (x) => x.qbRunner);
  steerTo(m, late, 0, -1);
  runUntil(m, late, () => false);
  assert.equal(late.result.kind, "scramble");
  assert.doesNotMatch(late.result.note, /Held it/);
  assert.equal(m.grading.gradeSnap(late).play, -2);

  // Before he crosses, a steered QB still throws.
  const open = steeredSnap(m);
  runUntil(m, open, (x) => x.qbSet);
  steerTo(m, open, 1, 0);
  runUntil(m, open, (x) => x.t > x.drop.setTime + 0.3);
  assert.ok(m.engine.command(open, { type: "throwAway" }));
});

test("scramble: manual WASD losses from running backward grade down with the yards lost", async () => {
  const m = await load();
  const s = steeredSnap(m);
  runUntil(m, s, (q) => q.qbSet);
  steerTo(m, s, 0, 1);
  runUntil(m, s, (q) => q.qbRunner);
  steerTo(m, s, 0, -1);
  runUntil(m, s, (q) => q.qb.y < q.los - 20);
  m.engine.command(s, { type: "slide" });
  const id = s.reads[0].id;
  const key = (idealT) => ({ reads: [{ id, idealT, comp: 0.875, value: 1.2, int: 0, route: "go", air: 20, yards: 18 }], bestId: id, clear: true, sackT: 4 });
  const none = { reads: [{ id, idealT: 1.8, comp: 0.125, value: 0.1, int: 0, route: "go" }], bestId: id, clear: false, sackT: 3 };
  const variants = [
    {},
    { analysis: key(s.scramble.t0) },
    { analysis: key(0.5) },
    { analysis: none, keyUnderCalls: true, keyCalls: [] },
    { scramble: { ...s.scramble, pressure: "hurried", ttc: 0.5 } },
    { scramble: { ...s.scramble, pressure: "clean", ttc: 5 } },
  ];
  const ladder = (own) => (own >= 15 ? -2 : own >= 8 ? -1.5 : own >= 4 ? -1 : -0.5);
  let seen = 0;
  for (const v of variants) {
    for (let lost = 1; lost <= 30; lost += 0.5) {
      const g = m.grading.gradeSnap({ ...s, ...v, steered: { ...s.steered, gaveBack: 40 }, result: { ...s.result, yards: -lost } });
      const n = Math.round(lost);
      assert.equal(g.play, ladder(n), `${lost}: ${g.why}`);
      assert.equal(g.why, `Ran backward with the ball for a loss of ${n} yard${n === 1 ? "" : "s"}.`);
      assert.equal(g.notes[1], "Once you're a runner, take the yards in front of you or go down.");
      seen++;
    }
    // Only the ground he ran back himself is charged.
    const part = m.grading.gradeSnap({ ...s, ...v, steered: { ...s.steered, gaveBack: 2 }, result: { ...s.result, yards: -12 } });
    assert.equal(part.play, -0.5, part.why);
    // A gain, or a loss he didn't steer into, grades as before.
    for (const [yards, gaveBack] of [[6, 10], [-12, 0]]) {
      const result = { ...s.result, yards };
      const a = m.grading.gradeSnap({ ...s, ...v, steered: { ...s.steered, gaveBack }, result });
      const b = m.grading.gradeSnap({ ...s, ...v, steered: undefined, result });
      assert.deepEqual([a.play, a.why, a.notes], [b.play, b.why, b.notes]);
    }
  }
  assert.ok(seen > 300);
  const plainWhy = variants.map((v) => m.grading.gradeSnap({ ...s, ...v, steered: undefined }).why);
  assert.ok(new Set(plainWhy).size >= 4, plainWhy.join(" | "));
  const own = m.grading.gradeSnap({ ...s, los: 8, result: { ...s.result, yards: -10 } });
  assert.deepEqual([own.play, own.why], [-2, "Ran backward into his own end zone, a loss of 10 yards."]);

  // An option keep steered backward is charged the same way.
  const keep = steeredSnap(m, { concept: "zoneRead", kill: "stick" });
  runUntil(m, keep, (q) => q.t > 0.3);
  assert.ok(m.engine.command(keep, { type: "keep" }));
  steerTo(m, keep, 0, 1);
  runUntil(m, keep, (q) => q.qb.y > q.los + 1);
  steerTo(m, keep, 0, -1);
  runUntil(m, keep, (q) => q.qb.y < q.los - 9);
  assert.ok(m.engine.command(keep, { type: "slide" }));
  assert.equal(m.grading.gradeSnap(keep).play, -1.5);

  // Backing far behind the drop before a sack.
  const back = steeredSnap(m);
  runUntil(m, back, (q) => q.qbSet);
  steerTo(m, back, 0, -1);
  runUntil(m, back, (q) => q.qb.y < q.setPoint.y - 3);
  const depth = back.setPoint.y - back.los;
  const sacked = (behind, extra = {}) => m.grading.gradeSnap({ ...back, ...extra, phase: "dead", steered: { ...back.steered, retreated: behind }, result: { kind: "sack", yards: depth - behind, t: 5 } });
  assert.doesNotMatch(sacked(3).why, /Backed up/, "a little drift costs nothing extra");
  for (const v of [{}, { analysis: key(1.2) }]) {
    for (const [behind, want] of [[6, -1], [9, -1], [10, -1.5], [14, -1.5], [15, -2], [25, -2]]) {
      const g = sacked(behind, v);
      assert.equal(g.play, want, g.why);
      if (want < -1 || !v.analysis) assert.equal(g.why, `Backed up ${behind} yards behind his drop and took a ${Math.round(behind - depth)}-yard loss.`);
    }
  }
});

test("scramble: manual WASD leaves the drop cleanly, ends a boot's roll, hands back to auto-run, and is off without the scramble option", async () => {
  const m = await load();
  const s = steeredSnap(m, { formation: "iPro", concept: "paCrossers" });
  const deep = steeredSnap(m, { formation: "iPro", concept: "verts" });
  for (const q of [s, deep]) {
    steerTo(m, q, 0, 1);
    runUntil(m, q, (x) => x.qbSet);
    const y = q.qb.y;
    let low = y;
    for (let i = 0; i < 30; i++) {
      m.engine.step(q);
      low = Math.min(low, q.qb.y);
    }
    assert.ok(low >= y - 0.05, `no drift against W out of the drop (${(y - low).toFixed(2)})`);
    assert.ok(q.qb.y > y + 0.5);
  }

  for (const planted of [true, false]) {
    const b = steeredSnap(m, { seed: 9, formation: "iPro", concept: "paBoot", kill: "stick" });
    runUntil(m, b, (q) => q.t > q.drop.setTime + 0.1);
    if (planted) assert.ok(m.engine.command(b, { type: "plant" }));
    steerTo(m, b, b.bootSide, 0);
    for (let i = 0; i < 6; i++) m.engine.step(b);
    steerTo(m, b, 0, 0);
    for (let i = 0; i < 45; i++) m.engine.step(b);
    assert.ok(b.t < b.drop.setTime + 1.8);
    assert.ok(Math.hypot(b.qb.vx, b.qb.vy) < 0.1, "the boot's roll stays over");
  }

  const r = steeredSnap(m);
  runUntil(m, r, (q) => q.qbSet);
  assert.ok(m.engine.command(r, { type: "run" }));
  steerTo(m, r, 1, 0);
  m.engine.step(r);
  assert.ok(m.engine.command(r, { type: "run" }), "R takes him back from the keys");
  assert.ok(!r.moveInput.manual);
  steerTo(m, r, 0, 0);
  assert.ok(r.moveInput, "letting go doesn't clear the auto-run");

  const plain = steeredSnap(m, { scramble: false });
  assert.equal(steerTo(m, plain, 0, 1), false);
  assert.ok(!plain.steered && !plain.moveInput);
});

test("fullCall: the call names the back, the protection, every other route and the hot man, and all of it is on the field", async () => {
  const m = await load();
  const pb = await sim("playbooks.js");
  let calls = 0;
  for (const id of pb.PLAYBOOK_ORDER) {
    for (const p of pb.PLAYBOOKS[id].plays) {
      for (const formation of p.formations) {
        for (const dir of [1, -1]) {
          const base = setup(m, { seed: 5, dir, formation, concept: p.concept, kill: "slantFlat", coverage: "cover3", book: pb.bookSetup(id, p), terminology: "book", auto: true });
          const short = m.engine.createSnap(base).call;
          const s = m.engine.createSnap({ ...base, fullCall: true });
          const where = `${id}/${p.name}/${formation}/${dir}`;
          calls++;
          // Nothing is lost: the short call's words are all there, in order.
          const text = s.call.map((t) => t.text);
          let at = -1;
          for (const t of short) {
            const i = text.findIndex((x, k) => k > at && (x === t.text || (t.kind === "protection" && x.startsWith(t.text.split(" ")[0]))));
            assert.ok(i > at, `${where}: "${t.text}" kept in order (${text.join(" · ")})`);
            at = i;
          }
          assert.equal(s.call.filter((t) => t.kind === "protection").length, 1, `${where}: one protection call`);
          const f = m.offense.FORMATIONS[formation];
          const routes = m.offense.conceptRoutes(p.concept, formation);
          // The back's side.
          const gun = f.skill.find((sk) => sk.align === "gunBack");
          const backTok = s.call.find((t) => /^Back (Strong|Weak)$/.test(t.text));
          assert.equal(!!backTok, !!gun, `${where}: back alignment`);
          if (gun) {
            const rb = s.offense.find((o) => o.label === gun.label);
            assert.equal(backTok.text === "Back Strong", (rb.x - s.ballX) * dir > 0, `${where}: the back is where the call says`);
          }
          // Every tag is the route that man runs, and every man out in the route is named or covered by the play's name.
          const tagged = new Map();
          for (const t of s.call.filter((x) => x.kind === "tag" && !x.text.startsWith("Hot "))) {
            const [label, ...name] = t.text.split(" ");
            const sk = f.skill.find((x) => x.label === label);
            assert.ok(sk, `${where}: ${t.text} names a player in the formation`);
            const rk = routes[sk.role];
            assert.equal(name.join(" "), { fade: "Fade", quickOut: "Quick Out", comeback: "Comeback", basic: "Dig", outUp: "Out and Up", sluggo: "Sluggo", speedOut: "Speed Out", whip: "Whip", stickOut: "Stick", screen: "Screen" }[rk] || m.offense.ROUTE_TAG[rk], `${where}: ${t.text} is his route (${rk})`);
            tagged.set(sk.role, true);
          }
          const out = f.skill.filter((sk) => routes[sk.role] && !["block", "mesh", "checkdown", "stalk"].includes(routes[sk.role]));
          assert.ok(out.length - tagged.size <= 2, `${where}: at most the two-man combination goes unnamed (${text.join(" · ")})`);
          const hot = s.call.find((t) => t.text.startsWith("Hot "));
          if (hot) assert.equal(hot.text.slice(4), s.byId[s.hotId].label, `${where}: the hot man`);
        }
      }
    }
  }
  assert.ok(calls > 60);
  // The count in the call matches who stays in.
  const scat = m.engine.createSnap(setup(m, { formation: "gunEmpty", concept: "spacing", kill: "stick", fullCall: true }));
  assert.ok(scat.call.some((t) => t.kind === "protection" && /^50 Scat (Ram|Lion)$/.test(t.text)), scat.call.map((t) => t.text).join(" · "));
});

test("playerEyes: the player's look stands; without it the engine works the progression", async () => {
  const m = await load();
  const base = setup(m, { coverage: "cover3", formation: "gunDoubles", concept: "curlFlat", kill: "smash", auto: true });
  const run = (extra) => {
    const s = m.engine.createSnap({ ...base, ...extra });
    m.engine.command(s, { type: "snap" });
    const last = s.reads[s.reads.length - 1].id;
    m.engine.command(s, { type: "look", id: last });
    const seen = new Set();
    for (let i = 0; i < 150 && s.phase === "live"; i++) {
      m.engine.step(s);
      seen.add(s.qbEyes.id);
    }
    return { seen, last, s };
  };
  const mine = run({ playerEyes: true });
  assert.deepEqual([...mine.seen], [mine.last], "his eyes stay on the man the player looked at");
  const auto = run({});
  assert.ok(auto.seen.size > 1 && auto.seen.has(auto.s.reads[0].id), "the engine moves them through the reads");
  // A throw still turns his head to the target first.
  assert.ok(m.engine.command(mine.s, { type: "throw", id: mine.s.reads[0].id, throwType: "bullet" }));
  for (let i = 0; i < 60 && mine.s.phase === "live"; i++) m.engine.step(mine.s);
  assert.equal(mine.s.throwInfo.targetId, mine.s.reads[0].id);
});

// Plays a snap the way a player does: set at the line with 20 on the clock,
// snap on the count at `snapAt` (null: as soon as the call allows), then
// press the answer at its moment. Returns the finished state.
function playAnswer(m, su, rd, snapAt, analysis = null) {
  const s = m.engine.createSnap({ ...su, playClock: 20 });
  // The game hands the snap its answer key (game.js startSnap).
  if (analysis) s.analysis = analysis;
  m.engine.command(s, { type: "set" });
  if (snapAt !== null) while (s.phase === "presnap" && s.playClock > snapAt) m.engine.step(s);
  for (let h = 0; h < s.snapCount && s.phase === "presnap"; h++) {
    m.engine.command(s, { type: "hut" });
    for (let i = 0; i < 9; i++) m.engine.step(s);
  }
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) m.engine.step(s);
  let thrown = false;
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
    if (!thrown && s.phase === "live" && s.t >= rd.idealT) thrown = m.engine.command(s, { type: "throw", id: rd.id, throwType: m.engine.autoThrowType(s, s.byId[rd.id]) });
    m.engine.step(s);
  }
  return s;
}

test("answer keys: the answer can be thrown whenever the player snaps (Johnson, 24 Nov 2026, PA Crossers)", async () => {
  const m = await load();
  const playbooks = await sim("playbooks.js");
  // This snap was once a clear key (Y at 2.22 s) while a player who snapped
  // as soon as the shift allowed was sacked at 0.88 s, in the middle of the
  // fake: the key had studied a later look of the defense than the one he
  // could get. The defense now walks to its spots after a shift a step each
  // half second of the clock (engine.js, the tell's lattice), so a snap as
  // soon as the shift allows catches it still on its way; whatever the
  // moment, the key's answer is thrown before any sack.
  const su = {
    seed: 155807793, los: 36, ballX: 23.583, dir: -1, down: 3, togo: 1, formation: "iPro", concept: "paCrossers", kill: "slantFlat", coverage: "cover0",
    terminology: "westCoast", weather: { kind: "clear", mph: 1, wind: { x: 0.13051869153856901, y: -0.27207783604834906 } }, runCredibility: 0.5083617847645655,
    opponent: null, auto: true, formationRepeat: false,
    knobs: { ...m.knobs.KNOBS, crowdNoise: m.knobs.ROAD_CROWD_NOISE },
    book: playbooks.bookSetup("johnson", playbooks.PLAYBOOKS.johnson.plays.find((p) => p.name === "PA Crossers")),
  };
  const an = m.oracle.analyzeSnap(su, { variants: 2 });
  // Zero accounts for the fullback too (his man adds on when he blocks).
  const probe = m.engine.createSnap(su);
  assert.ok(probe.defense.some((d) => d.ai.assign.t === "man" && d.ai.assign.targetId === probe.offense.find((p) => p.pos === "FB").id), "the fullback has a man");
  for (const rd of an.reads) {
    for (const snapAt of [null, 16, 12, 4]) {
      const s = playAnswer(m, su, rd, snapAt);
      assert.ok(s.result.kind !== "sack" || s.throwInfo, `${rd.id} at ${rd.idealT.toFixed(2)} s, snapping at ${snapAt ?? "the first chance"}: sacked before the throw`);
    }
  }
  assert.ok(an.bestId && an.reads[0].idealT < an.sackT - 0.25, `an answer he can reach before the rush (${an.bestId} at ${an.reads[0] && an.reads[0].idealT.toFixed(2)} s, sackT ${an.sackT.toFixed(2)})`);
});

test("answer keys: a Daily's answers aren't sacked before the throw, early, typical or late snap", async () => {
  const m = await load();
  const playbooks = await sim("playbooks.js");
  for (const book of playbooks.PLAYBOOK_ORDER) {
    const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey: PLANNED.sacks, playbook: book });
    for (const sc of game.scenarios) {
      assert.ok(sc.moment, `${book} ${sc.concept}: drawn from the Daily's plan`);
      const rd = sc.analysis && sc.analysis.reads[0];
      assert.ok(rd, `${book} ${sc.concept}: every Daily snap has an answer`);
      const su = m.game.snapSetup(game, sc);
      for (const snapAt of [null, 12, 4]) {
        const s = playAnswer(m, su, rd, snapAt);
        assert.ok(s.result.kind !== "sack" || s.throwInfo, `${book} ${sc.concept}: sacked before the answer at ${rd.idealT.toFixed(2)} s (snap at ${snapAt ?? "the first chance"})`);
      }
    }
  }
});

// One test a book, so they can run at once. The last also takes any book not named here.
const DAILY_BOOKS = ["shanahan", "mcvay", "mccarthy", "reid", "johnson"];
for (const only of DAILY_BOOKS) test(`Dailies: every snap has a key with an answer the player can reach and that isn't picked on time, over many dates and every book (${only})`, async () => {
  const m = await load();
  const playbooks = await sim("playbooks.js");
  // Reid on 3 and 25 Nov 2026 were handed a snap with no key at all once
  // six designs had failed.
  // Reid 14 Sep and McCarthy 27 Sep and 12 Oct 2026: the answer thrown on
  // time was picked before noPickOnRightRead.
  const cases = [["2026-11-03", "reid"], ["2026-11-25", "reid"], ["2026-09-14", "reid"], ["2026-09-27", "mccarthy"], ["2026-10-12", "mccarthy"]];
  const { DAILY_PLAN_FROM } = await sim("daily-plan.js");
  for (const day of PLANNED.dailies) for (const book of playbooks.PLAYBOOK_ORDER) cases.push([day, book]);
  for (const [dateKey, book] of cases) {
    if ((DAILY_BOOKS.includes(book) ? book : DAILY_BOOKS[DAILY_BOOKS.length - 1]) !== only) continue;
    const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook: book });
    assert.equal(game.scenarios.length, 5);
    game.scenarios.forEach((sc, i) => {
      const an = sc.analysis;
      if (dateKey >= DAILY_PLAN_FROM) assert.ok(sc.moment, `${book} ${dateKey} snap ${i + 1}: drawn from the Daily's plan`);
      assert.ok(an && an.bestId && an.reads[0], `${book} ${dateKey} snap ${i + 1} (${sc.concept}): no answer key`);
      assert.equal(an.reads[0].id, an.bestId, "the answer leads the reads");
      assert.ok(an.reads[0].idealT <= an.sackT - 0.25, `${book} ${dateKey} snap ${i + 1}: the answer comes after the rush`);
      assert.equal(an.reads[0].int, 0, `${book} ${dateKey} snap ${i + 1}: the answer was picked in a sampled throw`);
      assert.ok(an.reads[0].value >= 0.25, `${book} ${dateKey} snap ${i + 1} (${sc.concept}): the answer is worth ${an.reads[0].value.toFixed(2)}`);
      // The right read thrown on time is never picked, whenever he snaps.
      const su = m.game.snapSetup(game, sc);
      for (const snapAt of [null, 12, 6, 4.5]) {
        const rd = snapAt === null && an.inMotion && an.inMotion.reads[0] ? an.inMotion.reads[0] : an.reads[0];
        const s = playAnswer(m, su, rd, snapAt, an);
        assert.notEqual(s.result.kind, "int", `${book} ${dateKey} snap ${i + 1} (${sc.concept}): the answer on time was picked (snap at ${snapAt ?? "the first chance"})`);
      }
    });
  }
});

test("third and short: no contact once the ball is thrown (that would be pass interference)", async () => {
  const m = await load();
  let freed = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const s = m.engine.createSnap(setup(m, { seed, formation: "gunDoubles", concept: "drive", kill: "stick", coverage: seed % 2 ? "cover3" : "tampa2", down: 3, togo: 3, auto: true }));
    m.engine.command(s, { type: "snap" });
    const r = s.offense.find((p) => p.routeKey === "shallow");
    let thrown = false;
    for (let i = 0; i < 300 && s.phase !== "dead"; i++) {
      // Throw to him while a defender has his hands on him.
      if (!thrown && r.contact && s.phase === "live") {
        thrown = m.engine.command(s, { type: "throw", id: r.id, throwType: "bullet" });
        if (thrown) freed++;
      }
      m.engine.step(s);
      if (s.ball.state !== "held") for (const p of s.receivers) assert.ok(!p.contact && p.held === 1, `seed ${seed}: ${p.label} held at ${s.t.toFixed(2)} s with the ball out`);
    }
  }
  assert.ok(freed >= 5, `thrown into a held receiver on ${freed} of 40 seeds`);
});

test("the defense's call: the run read a situation gives, and who he sends on", async () => {
  const m = await load();
  const { runRead, downBucket, DOWN_BUCKETS, matchPersonnel, personnelName } = m.defense;
  assert.equal(downBucket(1, 10), "1st");
  assert.equal(downBucket(2, 3), "2S");
  assert.equal(downBucket(2, 8), "2L");
  assert.equal(downBucket(3, 2), "3S");
  assert.equal(downBucket(3, 7), "3L");
  assert.equal(downBucket(4, 1), "4S");
  for (const b of Object.values(DOWN_BUCKETS)) assert.ok(b.label && b.run > 0 && b.run < 1);
  const first = { down: 1, togo: 10, los: 30 };
  // Heavier groupings, under center and short yardage say run; four wide, the gun and long yardage say pass.
  assert.ok(runRead(first, { personnel: "13" }) > runRead(first, { personnel: "12" }));
  assert.ok(runRead(first, { personnel: "12" }) > runRead(first, { personnel: "11" }));
  assert.ok(runRead(first, { personnel: "11" }) > runRead(first, { personnel: "10" }));
  assert.ok(runRead(first, { personnel: "21", formation: "iPro" }) > runRead(first, { personnel: "21", formation: "gunSplit21" }) + 0.15);
  assert.equal(runRead(first, { personnel: "11", formation: "gunEmpty" }), 0.03);
  assert.ok(runRead({ down: 3, togo: 9, los: 30 }, { personnel: "11" }) < 0.1);
  assert.ok(runRead({ down: 2, togo: 2, los: 30 }, { personnel: "12" }) > 0.65);
  // Late and behind they throw; late and ahead they run; two minutes before the half they throw.
  const late = (margin) => runRead({ ...first, quarter: 4, clock: 200, margin }, { personnel: "11" });
  assert.ok(late(-7) < late(0) && late(0) < late(7));
  assert.ok(runRead({ ...first, quarter: 2, clock: 90, margin: 0 }, { personnel: "11" }) < runRead(first, { personnel: "11" }) - 0.2);
  assert.ok(runRead({ ...first, los: 97 }, { personnel: "12" }) > runRead(first, { personnel: "12" }));
  for (let down = 1; down <= 4; down++) for (let togo = 1; togo <= 15; togo++) for (const personnel of ["10", "11", "12", "13", "21"]) {
    const p = runRead({ down, togo, los: 50 }, { personnel });
    assert.ok(p >= 0.04 && p <= 0.92);
    assert.ok(["base", "nickel", "dime"].includes(matchPersonnel(personnel, { down, togo, los: 50 })));
  }
  // Base against two backs or two tight ends, nickel against three receivers, dime against four and on passing downs.
  assert.equal(matchPersonnel("21", first), "base");
  assert.equal(matchPersonnel("13", first), "base");
  assert.equal(matchPersonnel("12", first), "base");
  assert.equal(matchPersonnel("11", first), "nickel");
  assert.equal(matchPersonnel("10", first), "dime");
  assert.equal(matchPersonnel("10", first, { runRead: 0.6 }), "nickel", "four wide but he expects run");
  assert.equal(matchPersonnel("12", first, { runRead: 0.3 }), "nickel", "two tight ends but he expects pass");
  assert.equal(matchPersonnel("11", { down: 3, togo: 8, los: 30 }), "dime");
  assert.equal(matchPersonnel("12", { down: 3, togo: 6, los: 30 }), "nickel");
  assert.equal(matchPersonnel("21", { down: 3, togo: 9, los: 30 }), "nickel");
  assert.equal(matchPersonnel("11", { down: 2, togo: 9, los: 30, quarter: 4, clock: 100 }), "dime", "two-minute drill");
  // Nobody substitutes against the hurry-up.
  assert.equal(matchPersonnel("10", first, { hurry: true, last: "base" }), "base");
  assert.equal(matchPersonnel("10", first, { hurry: true }), "dime");
  assert.equal(personnelName("nickel"), "Nickel 4-2-5");
  // The engine's own choice for a snap: his grouping against theirs, on the snap's run read.
  const defense = (formation, down, togo, runCredibility) => m.engine.createSnap(setup(m, { formation, down, togo, runCredibility })).defPersonnel;
  assert.equal(defense("aceTwins", 3, 6, 0.6), "nickel", "two tight ends on third and 6: nickel");
  assert.equal(defense("aceTwins", 1, 10, 0.7), "base");
  assert.equal(defense("aceTwins", 1, 10, 0.3), "nickel", "two tight ends expecting pass");
  assert.equal(defense("iPro", 2, 5, 0.6), "base");
  assert.equal(defense("gunTrips", 3, 9, 0.5), "dime");
  assert.equal(m.engine.createSnap(setup(m, { formation: "aceTwins", down: 3, togo: 6, personnel: "base" })).defPersonnel, "base", "a named personnel stands");
});

test("the defense's call: leaning the coverage menu, and a defense that has seen the call", async () => {
  const m = await load();
  const { leanCoverage, recognition, defenseKnobs, COVERAGES } = m.defense;
  const calls = m.game.tendencies({ down: 1, togo: 10, los: 30 }, m.knobs.KNOBS).calls;
  // Nothing expected, nothing happened: the menu as it was.
  assert.deepEqual(leanCoverage(calls), calls);
  assert.deepEqual(leanCoverage(calls, { runRead: 0.5 }), calls);
  const share = (list, pred) => {
    const total = list.reduce((a, [, v]) => a + v, 0);
    return list.filter(([k]) => pred(k, COVERAGES[k])).reduce((a, [, v]) => a + v, 0) / total;
  };
  const twoHigh = (k, c) => String(c.shell) === "2";
  const pressure = (k, c) => !!c.pressure;
  const plain = share(calls, twoHigh);
  assert.ok(share(leanCoverage(calls, { runRead: 0.8 }), twoHigh) < plain - 0.1, "expecting run: fewer two-high calls");
  assert.ok(share(leanCoverage(calls, { runRead: 0.2 }), twoHigh) > plain + 0.05, "expecting pass: more two-high calls");
  assert.ok(share(leanCoverage(calls, { runRead: 0.8 }), pressure) > share(calls, pressure) + 0.03, "expecting run: more pressure");
  assert.ok(share(leanCoverage(calls, { personnel: "base" }), twoHigh) < plain * 0.7, "base keeps it single-high");
  assert.ok(share(leanCoverage(calls, { personnel: "base" }), (k) => k === "palms" || k === "simPressure") < share(calls, (k) => k === "palms" || k === "simPressure") * 0.6);
  assert.ok(share(leanCoverage(calls, { personnel: "dime" }), pressure) > share(calls, pressure));
  assert.ok(share(leanCoverage(calls, { hitDeep: true }), twoHigh) > plain + 0.1, "hit deep: the safeties back off");
  assert.ok(share(leanCoverage(calls, { hitDeep: true }), pressure) < share(calls, pressure));
  assert.ok(share(leanCoverage(calls, { pressureWon: true }), pressure) > share(calls, pressure) + 0.03);
  assert.ok(share(leanCoverage(calls, { pressureBeaten: true }), pressure) < share(calls, pressure) * 0.7);
  for (const [k, v] of leanCoverage(calls, { runRead: 1, personnel: "base", hitDeep: true, pressureBeaten: true })) assert.ok(v > 0 && COVERAGES[k]);
  // Seen once, twice, three times: quicker to react, more plays finished on the ball.
  assert.deepEqual(recognition(0), { defReact: 1, ballHawk: 1, runKey: 0 });
  assert.deepEqual(recognition(undefined), recognition(0));
  for (let n = 1; n <= 5; n++) {
    const a = recognition(n - 1);
    const b = recognition(n);
    assert.ok(b.defReact <= a.defReact && b.ballHawk >= a.ballHawk && b.runKey >= a.runKey);
  }
  assert.equal(recognition(1).defReact, 0.9);
  assert.equal(recognition(3).defReact, 0.7);
  assert.equal(recognition(9).runKey, 0.18);
  // The knobs for a snap: untouched with nothing to go on.
  const K = m.knobs.KNOBS;
  assert.equal(defenseKnobs(K), K);
  assert.equal(defenseKnobs(K, { seen: 0, runRead: 0.5 }), K);
  const seen2 = defenseKnobs(K, { seen: 2 });
  assert.ok(Math.abs(seen2.defReact - K.defReact * 0.8) < 1e-12 && Math.abs(seen2.ballHawk - K.ballHawk * 1.25) < 1e-12 && seen2.rushTime === K.rushTime);
  assert.equal(defenseKnobs(K, { seen: 2, kind: "run" }), K, "a run it has seen is fit faster, not covered faster");
  assert.ok(Math.abs(defenseKnobs(K, { runRead: 0.1 }).rushTime - K.rushTime * 0.93) < 1e-12);
  assert.ok(Math.abs(defenseKnobs(K, { runRead: 0.7 }).rushTime - K.rushTime * 1.07) < 1e-12);
  // A screen's reaction by the run read is the engine's own now (screenRead), not a knob.
  assert.equal(defenseKnobs(K, { runRead: 0.5, kind: "screen" }), K);
  // And the snap plays it: defenders who have seen the call break on the ball sooner.
  const quick = m.engine.createSnap(setup(m, { knobs: defenseKnobs(K, { seen: 3 }) }));
  const fresh = m.engine.createSnap(setup(m, {}));
  const mean = (s) => s.defense.reduce((a, d) => a + d.ai.react, 0) / s.defense.length;
  assert.ok(mean(quick) < mean(fresh) * 0.75, `${mean(quick).toFixed(3)} against ${mean(fresh).toFixed(3)}`);
});

test("protectionCalls: when no call can pick a rusher up, the note says so in plain English", async () => {
  const m = await load();
  let found = null;
  for (let seed = 1; seed <= 200 && !found; seed++) {
    const s = m.engine.createSnap(setup(m, { seed, coverage: "cover0", formation: "gunEmpty", concept: "verts", protectionCalls: true, auto: true }));
    m.engine.command(s, { type: "snap" });
    for (let i = 0; i < 900 && s.phase !== "dead"; i++) m.engine.step(s);
    const note = m.grading.gradeSnap(s).notes.find((n) => /no call picks/.test(n));
    if (note) found = note;
  }
  assert.ok(found, "a blitz no call can pick up");
  assert.match(found, /no call picks (him|all of them) up\./);
});

test("answer keys: an RPO's answer is thrown, not handed off, whenever the player snaps", async () => {
  const m = await load();
  // Reid, 12 Oct and 25 Sep 2026: RPO keys at 0.62 s and 0.47 s that rode to
  // the back at the mesh (-4, and +13 on a late snap).
  let rpos = 0;
  // Reid Dailies with an RPO in them (they move as the sim does), until there are four.
  for (let d = 0; d < 40 && rpos < 4; d++) {
    const dateKey = new Date(Date.UTC(2026, 8, 1) + d * 86400000).toISOString().slice(0, 10);
    const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook: "reid" });
    for (const sc of game.scenarios) {
      const su = m.game.snapSetup(game, sc);
      if (!/^rpo/.test(sc.concept)) continue;
      rpos++;
      const rd = sc.analysis.reads[0];
      for (const snapAt of [null, 12, 6, 4.5]) {
        const s = playAnswer(m, su, rd, snapAt);
        assert.ok(s.throwInfo && s.result.kind !== "run", `${dateKey} ${sc.concept}: the answer at ${rd.idealT.toFixed(2)} s became a handoff (snap at ${snapAt ?? "the first chance"})`);
      }
    }
  }
  assert.ok(rpos >= 3, `${rpos} RPO snaps in these Dailies`);
});

test("screens: a bubble is best thrown on time; held, it is rallied to (and so is a TE screen)", async () => {
  const m = await load();
  const playbooks = await sim("playbooks.js");
  const { held: read } = (await sim("screen-play.js")).SCREEN_PLAY;
  // Both throws are timed off the last moment the key may give the screen
  // (s.screen.cap.lastKey): on time is inside that window, held is once the
  // defense has read it.
  const ON_TIME = -0.3;
  const HELD = read.from + read.over;
  const yardsAt = (bookId, name, coverage, after, n) => {
    const play = playbooks.PLAYBOOKS[bookId].plays.find((p) => p.name === name);
    let y = 0;
    for (let i = 0; i < n; i++) {
      const s = m.engine.createSnap(setup(m, { seed: 1000 + i * 7919, los: 35, formation: play.formations[0], concept: play.concept, kill: play.concept, coverage, personnel: "nickel", runCredibility: 0.6, auto: true, book: playbooks.bookSetup(bookId, play), motion: null }));
      m.engine.command(s, { type: "snap" });
      const r = s.byId[s.reads[0].id];
      assert.ok(s.screen && s.screen.cap, `${name} has a last moment to be thrown`);
      const at = s.screen.cap.lastKey + after;
      let thrown = false;
      for (let k = 0; k < 1500 && s.phase !== "dead"; k++) {
        if (!thrown && s.phase === "live" && s.t >= at) thrown = m.engine.command(s, { type: "throw", id: r.id, throwType: m.engine.autoThrowType(s, r) });
        m.engine.step(s);
      }
      if (s.result.kind === "complete") y += s.result.yards;
    }
    return y / n;
  };
  // Reid's Bubble Screen, 1st and 10 at the 35 (HC1's case: held to 0.7 s it was worth twice as much).
  for (const coverage of ["cover3", "cover2", "cover1", "cover4"]) {
    const onTime = yardsAt("reid", "Bubble Screen", coverage, ON_TIME, 60);
    const held = yardsAt("reid", "Bubble Screen", coverage, HELD, 60);
    assert.ok(onTime > held, `bubble vs ${coverage}: ${onTime.toFixed(1)} yd on time, ${held.toFixed(1)} held past its window`);
  }
  const te = yardsAt("johnson", "TE Screen", "cover2", ON_TIME, 150);
  const teHeld = yardsAt("johnson", "TE Screen", "cover2", HELD, 150);
  assert.ok(te >= teHeld, `TE screen vs cover2: ${te.toFixed(1)} on time, ${teHeld.toFixed(1)} held`);
});

test("the shovel option: ride the mesh, read the end, flip it under him at 1 s or give it", async () => {
  const m = await load();
  const playbooks = await sim("playbooks.js");
  const play = playbooks.PLAYBOOKS.reid.plays.find((p) => p.concept === "shovel");
  const out = { bite: { shovel: [], give: [] }, sat: { shovel: [], give: [] } };
  let flips = 0;
  for (let seed = 1; seed <= 80; seed++) {
    for (const how of ["shovel", "give"]) {
      const s = m.engine.createSnap(setup(m, { seed: seed * 131, formation: "gunTrey", concept: "shovel", kill: "stick", coverage: ["cover3", "cover1", "cover2", "cover4"][seed % 4], down: 2, togo: 6, runCredibility: 0.3 + ((seed * 37) % 60) / 100, auto: true, book: playbooks.bookSetup("reid", play) }));
      m.engine.command(s, { type: "snap" });
      const te = s.byRole.f3;
      const end = s.byId[s.conflictId];
      assert.ok(end && end.pos === "EDGE", "the read is the end");
      let pressed = false;
      for (let i = 0; i < 900 && s.phase !== "dead"; i++) {
        // Pressed during the ride: he keeps it and flips it at the shovel's moment.
        if (how === "shovel" && !pressed && s.phase === "live" && s.t >= 0.7) pressed = m.engine.command(s, { type: "throw", id: te.id, throwType: "bullet" });
        m.engine.step(s);
        if (how === "shovel" && s.ball.state !== "held" && s.ball.releaseT != null && !s.flipChecked) {
          s.flipChecked = true;
          flips++;
          assert.ok(s.ball.releaseT >= s.drop.shovel - 1e-9 && s.ball.releaseT < s.drop.shovel + 0.2, `flipped at ${s.ball.releaseT.toFixed(2)} s`);
          assert.ok(te.y - s.los < 1.5, "he takes it at or behind the line");
          assert.ok(s.ball.releaseZ < 1.2, `flipped from the hip (${s.ball.releaseZ})`);
        }
        if (how === "shovel" && s.ball.state === "air") assert.ok(s.ball.z < 1.6, `a flip stays low (${s.ball.z.toFixed(2)})`);
      }
      const r = s.result;
      out[s.rpoBite ? "bite" : "sat"][how].push(r.kind === "complete" || r.kind === "run" ? r.yards : 0);
    }
  }
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  assert.ok(flips > 40);
  for (const k of ["bite", "sat"]) assert.ok(out[k].shovel.length >= 15, `${out[k].shovel.length} snaps with the end ${k === "bite" ? "chasing" : "sitting"}`);
  // The read decides it: chasing the back, the shovel; sitting, the give.
  assert.ok(avg(out.bite.shovel) > avg(out.bite.give) + 1, `end chases: shovel ${avg(out.bite.shovel).toFixed(1)}, give ${avg(out.bite.give).toFixed(1)}`);
  assert.ok(avg(out.sat.give) > avg(out.sat.shovel) + 1, `end sits: give ${avg(out.sat.give).toFixed(1)}, shovel ${avg(out.sat.shovel).toFixed(1)}`);
});

test("answer keys with protectionCalls: a snap the center's calls can't answer is keyed under the calls that can, and says so", async () => {
  const m = await load();
  const options = { protectionCalls: true, scramble: true, fullCall: true };
  // First person's lost keys: plain keys with none under the center's calls, snaps a fire zone or a
  // Cover 1 pressure meets: three Daily snaps (pinned, PINS.protectionCalls).
  const keyedUnderCalls = (book, dateKey, concept) => {
    const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook: book, terminology: "book" });
    const sc = game.scenarios.find((x) => x.concept === concept);
    if (!sc || !m.defense.COVERAGES[sc.coverage].pressure) return false;
    const an = m.oracle.analyzeSnap(m.game.snapSetup({ ...game, options: { ...game.options, snapOptions: options } }, sc), { variants: 8 });
    return !!(an && an.calls && an.calls.mikeId);
  };
  const cases = PINS.protectionCalls;
  for (const c of cases) assert.ok(keyedUnderCalls(...c), `${c.join(" ")}: ${repin("protectionCalls")}`);
  assert.ok(cases.length >= 3, `${cases.length} snaps keyed under calls`);
  for (const [book, dateKey, concept] of cases) {
    const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook: book, terminology: "book" });
    const sc = game.scenarios.find((s) => s.concept === concept);
    const plain = m.oracle.analyzeSnap(m.game.snapSetup(game, sc), { variants: 8 });
    assert.deepEqual({ id: plain.bestId, t: plain.reads[0].idealT }, { id: sc.analysis.bestId, t: sc.analysis.reads[0].idealT }, `${book} ${dateKey}: QB1's key unchanged`);
    assert.equal(plain.calls, undefined, "QB1's keys carry no calls");
    const fp = { ...game, options: { ...game.options, snapOptions: options } };
    const an = m.oracle.analyzeSnap(m.game.snapSetup(fp, sc), { variants: 8 });
    assert.ok(an && an.bestId, `${book} ${dateKey} ${concept}: keyed with the options on`);
    assert.ok(an.calls && an.calls.mikeId && an.calls.mikeNum && (an.calls.slide === 1 || an.calls.slide === -1), "the key carries the calls that make it");
    // Made with those calls, the answer is there.
    const s = m.engine.createSnap({ ...m.game.snapSetup(fp, sc), mikeId: an.calls.mikeId, slide: an.calls.slide, ...(an.calls.protection ? { protection: an.calls.protection } : null) });
    assert.ok(s.reads.some((r) => r.id === an.bestId), "the answer is a read under those calls");
  }
});

test("answer keys with protectionCalls: the grade and the card carry the key's calls, and say so when he didn't make them", async () => {
  const m = await load();
  const options = { protectionCalls: true, scramble: true, fullCall: true };
  const { command, step, readyToSnap, autoThrowType } = m.engine;
  // The player's own commands at the line, then the key's answer on time.
  const play = (setup, an, calls) => {
    const s = m.engine.createSnap(setup);
    s.analysis = an;
    command(s, { type: "set" });
    let called = !calls;
    for (let i = 0; i < 2000 && s.phase === "presnap"; i++) {
      if (!called && s.playClock < 18.5 && readyToSnap(s)) {
        called = true;
        if (s.mikeId !== an.calls.mikeId) command(s, { type: "mike", id: an.calls.mikeId });
        if (s.slide !== an.calls.slide) command(s, { type: "slide", value: an.calls.slide });
        if (an.calls.protection === "max") command(s, { type: "maxProtect" });
        // (The key's own calls ask for no other key, in the flow or out of it: engine.js keyFits, callsFor.)
        assert.ok(!m.oracle.callsChangePlay({ ...setup, lineCalls: an.calls }, m.engine.callsFor(an, s.callsMade)) && m.engine.keyFits(s), "the key's own calls ask for no other key");
      }
      if (s.playClock < 18 && readyToSnap(s)) command(s, { type: "hut" });
      step(s);
    }
    let thrown = false;
    for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
      if (!thrown && s.phase === "live" && s.t >= an.reads[0].idealT) thrown = !!command(s, { type: "throw", id: an.bestId, throwType: autoThrowType(s, s.byId[an.bestId]) });
      step(s);
    }
    return { s, g: m.grading.gradeSnap(s) };
  };
  const keyOf = (book, dateKey, concept) => {
    const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook: book, terminology: "book" });
    const fp = { ...game, options: { ...game.options, snapOptions: options } };
    const setup = m.game.snapSetup(fp, game.scenarios.find((sc) => sc.concept === concept));
    return { fp, game, setup, an: m.oracle.analyzeSnap(setup, { variants: 8 }) };
  };

  // A different Mike: a pressure the center's calls can't block (pinned, PINS.differentMike).
  const [mBook, mDate, mConcept] = PINS.differentMike;
  const found = keyOf(mBook, mDate, mConcept);
  assert.ok(found.an && found.an.calls && found.an.calls.mikeId && found.an.calls.mikeId !== "d_MIKE" && !found.an.calls.protection, `${PINS.differentMike.join(" ")}: ${repin("differentMike")}`);
  let { setup, an } = found;
  assert.equal(m.grading.callsText(an.calls, { mikeId: "d_MIKE", slide: -1 }), `point the ${an.calls.mikeLabel}, No. ${an.calls.mikeNum}, ${an.calls.slide < 0 ? "Lion" : "Ram"}`);
  let made = play(setup, an, true);
  assert.ok(made.s.throwInfo, "with the calls made the answer gets out");
  assert.ok(made.g.best.simulated && /^point the /.test(made.g.best.calls), "the answer leads with the calls: " + made.g.best.calls);
  assert.equal(made.g.checks.presnap, 1, "and the calls count for him");
  assert.equal(made.g.play, made.g.answerWorth, "made, the calls are the answer: nothing extra");
  assert.ok(!made.g.notes.some((n) => /started before the snap/.test(n)));
  let not = play(setup, an, false);
  assert.equal(not.s.result.kind, "sack", "without them the free rusher gets home");
  assert.equal(not.g.checks.presnap, -1, "which is a pre-snap miss");
  assert.ok(not.g.notes.some((n) => /came free/.test(n) && /Point No\. /.test(n)), "and the note about him names the fix");
  assert.equal(not.g.best.calls, made.g.best.calls, "the card shows the calls either way");

  // Max protect: the key holds with max protect on, because it was worked out that way.
  // A snap keyed under max protect alone. The Dailies seldom deal one whose throw still gets out without
  // it, so the key is made as oracle.js makes one: another snap of the same Daily, keyed with the center's
  // Mike and slide and max protect on, carrying those calls. Its answer must be a man who is out either way.
  const { keyHasAnswer } = await sim("key-answer.js");
  an = null;
  for (const sc of found.game.scenarios) {
    if (sc.concept === mConcept) continue;
    const su = m.game.snapSetup(found.fp, sc);
    const line = m.engine.createSnap(su);
    const mike = line.byId[line.centerCalls.mikeId];
    const calls = { mikeId: mike.id, mikeNum: mike.num, mikeLabel: mike.label, slide: line.centerCalls.slide, protection: "max" };
    const fixed = m.oracle.analyzeSnap({ ...su, lineCalls: calls }, { variants: 8, underCalls: true });
    if (!keyHasAnswer(fixed) || fixed.inMotion || !line.reads.some((r) => r.id === fixed.bestId)) continue;
    const key = { ...fixed, calls };
    if (!play(su, key, false).s.throwInfo) continue;
    [setup, an] = [su, key];
    break;
  }
  assert.ok(an, `${mBook} ${mDate}: a snap that can be keyed under max protect and still gets its throw out without it`);
  made = play(setup, an, true);
  assert.ok(made.s.maxProtect && made.g.best.simulated, "max protect on, and still graded against the key");
  assert.equal(made.g.best.calls, "max protect", "the Mike and the slide are the center's, so only max protect is named");
  not = play(setup, an, false);
  assert.ok(not.s.throwInfo && not.g.best.simulated, "thrown without it, the throw still gets its read and timing");
  assert.equal(not.g.checks.presnap, -1, "but the pre-snap is a miss even though the pocket held");
  assert.ok(not.g.notes.some((n) => /The answer started before the snap: max protect, then /.test(n)), not.g.notes.join(" | "));
  assert.ok(not.g.play < not.g.answerWorth, `so it grades below the answer: ${not.g.play} vs ${not.g.answerWorth}`);

  // QB1 (no protectionCalls): max protect still sets the key aside, as before.
  const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey: "2026-12-13", playbook: "mcvay", terminology: "book" });
  const plain = m.engine.createSnap(m.game.snapSetup(game, game.scenarios[0]));
  plain.analysis = game.scenarios[0].analysis;
  command(plain, { type: "set" });
  for (let i = 0; i < 2000 && plain.phase === "presnap"; i++) {
    if (i === 60) command(plain, { type: "maxProtect" });
    if (plain.playClock < 18 && readyToSnap(plain)) command(plain, { type: "hut" });
    step(plain);
  }
  for (let i = 0; i < 2400 && plain.phase !== "dead"; i++) step(plain);
  const pg = m.grading.gradeSnap(plain);
  assert.ok(!pg.best || !pg.best.simulated, "QB1's key doesn't apply once he changes the protection");
  assert.equal(pg.everyThrow, null);
});

test("max protect called before a shift finishes still stands when it does", async () => {
  const m = await load();
  const { command, step, readyToSnap } = m.engine;
  // McVay's Over-Wheel with a shift called: the fullback shifts once the offense is set.
  const pb = await sim("playbooks.js");
  const play = pb.PLAYBOOKS.mcvay.plays.find((p) => p.concept === "overWheel");
  const s = m.engine.createSnap(setup(m, { seed: 5, formation: "aceTwins", concept: "overWheel", kill: "stick", coverage: "cover3", auto: true, playClock: 20, book: pb.bookSetup("mcvay", play), motion: { type: "shift" } }));
  const backs = s.offense.filter((p) => p.pos === "RB" || p.pos === "TE" || p.pos === "FB");
  command(s, { type: "set" });
  step(s);
  assert.ok(command(s, { type: "maxProtect" }), "called as soon as he is at the line");
  assert.ok(!s.motion || !s.motion.done, "before the shift has finished");
  for (let i = 0; i < 1200 && !(s.motion && s.motion.done && readyToSnap(s)); i++) step(s);
  assert.ok(s.motion && s.motion.done, "the shift finishes");
  assert.ok(s.maxProtect && backs.every((p) => p.routeKey === "block"), "and every back and tight end is still in to block");
  assert.ok(!s.reads.some((r) => backs.some((p) => p.id === r.id)), "and out of the progression");
  command(s, { type: "maxProtect" });
  assert.ok(!s.maxProtect && backs.some((p) => p.routeKey !== "block") && s.reads.some((r) => backs.some((p) => p.id === r.id)), "calling it off puts the play back");
});

test("the protection set at the line stands through a kill and an audible; the new play's routes replace the hot routes", async () => {
  const m = await load();
  const { command, step } = m.engine;
  const backsOf = (s) => s.offense.filter((p) => p.pos === "RB" || p.pos === "TE" || p.pos === "FB");
  const inToBlock = (s, ps) => ps.every((p) => p.routeKey === "block" && p.readNum === null && !s.reads.some((r) => r.id === p.id));
  for (const change of [{ type: "kill" }, { type: "audible", concept: "slantFlat" }]) {
    const s = m.engine.createSnap(setup(m, { formation: "aceTwins", concept: "stick", kill: "verts", playClock: 25 }));
    command(s, { type: "set" });
    step(s);
    assert.ok(command(s, { type: "maxProtect" }));
    const x = s.offense.find((p) => p.pos === "WR");
    assert.ok(command(s, { type: "hotRoute", id: x.id, route: "fade" }));
    assert.ok(command(s, change), change.type);
    assert.ok(s.maxProtect && inToBlock(s, backsOf(s)), `max protect stands through the ${change.type}`);
    assert.ok(!s.hotRoutes[x.id] && x.routeKey !== "fade", `the ${change.type}'s routes replace the hot route`);
    // Off again, the new play's routes come back for the backs.
    command(s, { type: "maxProtect" });
    assert.ok(!s.maxProtect && backsOf(s).some((p) => p.routeKey !== "block"));
  }
  // One back kept in stands through a kill too, and releasing him puts him back in the progression.
  const s = m.engine.createSnap(setup(m, { formation: "aceTwins", concept: "stick", kill: "verts", playClock: 25 }));
  command(s, { type: "set" });
  step(s);
  const rb = s.byRole.rb;
  assert.ok(command(s, { type: "protect", id: rb.id }));
  assert.ok(command(s, { type: "kill" }));
  assert.ok(inToBlock(s, [rb]), "kept in through the kill");
  command(s, { type: "protect", id: rb.id });
  assert.ok(rb.routeKey !== "block" && (s.reads.some((r) => r.id === rb.id) || !m.offense.CONCEPTS[s.concept].reads.includes("rb")), "released into the new play's route");
});

test("first person's Daily: every snap has a key under its options, a replacement where QB1's has none", async () => {
  const m = await load();
  const playbooks = await sim("playbooks.js");
  const options = { protectionCalls: true, scramble: true, fullCall: true, playerEyes: false };
  // Some Dailies have snaps no call answers under first person's protection: two of them
  // (pinned as [book, date], PINS.firstPersonKeyless; a bare date is Johnson's), plus two days of every book.
  let replaced = 0;
  const check = (book, dateKey) => {
    const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook: book, terminology: "book" });
    const fp = { ...game, options: { ...game.options, snapOptions: options } };
    game.scenarios.forEach((sc, i) => {
      const an = m.oracle.analyzeSnap(m.game.snapSetup(fp, sc), { variants: 8 });
      if (an && an.bestId) return;
      replaced++;
      const rep = m.game.replaceSnap(game, i, options);
      assert.ok(rep.analysis && rep.analysis.bestId, `${book} ${dateKey} snap ${i + 1}: the replacement has a key under the options`);
      assert.ok(!game.scenarios.some((o, k) => k !== i && o.concept === rep.concept), `${book} ${dateKey} snap ${i + 1}: ${rep.concept} repeats a concept in that Daily`);
      assert.deepEqual([rep.down, rep.togo, rep.los], [sc.down, sc.togo, sc.los], "in the same situation");
      const again = m.game.replaceSnap(m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook: book, terminology: "book" }), i, options);
      assert.equal(again.seed, rep.seed, "the same replacement for every player that day");
      assert.equal(again.concept, rep.concept);
    });
  };
  for (const pin of PINS.firstPersonKeyless) {
    const [book, dateKey] = Array.isArray(pin) ? pin : ["johnson", pin];
    const before = replaced;
    check(book, dateKey);
    assert.ok(replaced > before, `${book} ${dateKey}: ${repin("firstPersonKeyless")}`);
  }
  for (const day of ["2026-10-04", "2026-11-19"]) for (const book of playbooks.PLAYBOOK_ORDER) check(book, day);
  assert.ok(replaced >= 2, `${replaced} snaps replaced`);
});

test("man coverage counts every eligible: empty against nickel Cover 1, and Zero against two backs", async () => {
  const m = await load();
  for (const [formation, coverage] of [["gunEmpty", "cover1"], ["gunEmpty", "cover1Blitz"], ["gunEmpty", "cover0"], ["iPro", "cover0"], ["gunTrips", "cover1"]]) {
    const s = m.engine.createSnap(setup(m, { formation, coverage, personnel: "nickel", concept: "spacing", kill: "spacing" }));
    const manned = new Set(s.defense.filter((d) => d.ai.assign.t === "man").map((d) => d.ai.assign.targetId));
    for (const p of s.offense) if (["WR", "TE", "RB", "FB"].includes(p.pos)) assert.ok(manned.has(p.id), `${formation} vs ${coverage}: ${p.label} has a man`);
  }
});

test("the catch: a ball on him is dropped about 6 times in 100; one a yard off him that isn't caught is off target", async () => {
  const m = await load();
  const { createRng } = await sim("rng.js");
  const rng = createRng("catch-roll");
  const roll = (off) => {
    const state = {
      ball: { target: { x: 20 + off, y: 50 }, from: { x: 26, y: 35 }, type: "touch", T: 1, throwaway: false },
      receivers: [{ id: "r", x: 20, y: 50, status: "route", attrs: { hands: 0.82 } }],
      defense: [{ id: "d", x: 40, y: 60, facing: 0, attrs: { hands: 0.6 } }],
      knobs: { ballHawk: 1 },
    };
    return m.ball.resolveCatch(state, rng);
  };
  const n = 4000;
  let dropped = 0;
  for (let i = 0; i < n; i++) if (roll(0.2).kind !== "complete") dropped++;
  assert.ok(dropped / n > 0.04 && dropped / n < 0.08, `on his body: ${((100 * dropped) / n).toFixed(1)}% dropped`);
  const whys = new Set();
  for (let i = 0; i < 400; i++) {
    const r = roll(1.2);
    if (r.kind !== "complete") whys.add(r.why);
  }
  assert.deepEqual([...whys], ["off target"]);
});

test("Texas: the angle is thrown from his break, and against zone the ball is led to where he sits", async () => {
  const m = await load();
  const s = m.engine.createSnap(setup(m, { formation: "gunDoubles", concept: "texas", kill: "texas", coverage: "cover3" }));
  const rb = s.byRole.rb;
  m.engine.command(s, { type: "snap" });
  let readyAt = null;
  for (let i = 0; i < 200 && s.phase === "live"; i++) {
    m.engine.step(s);
    if (readyAt === null && m.engine.routeReady(rb)) readyAt = s.t;
  }
  assert.ok(readyAt > 1.4, `not before he turns in (${readyAt && readyAt.toFixed(2)} s)`);
  assert.ok(rb.route.idx >= 2);
  // Late in the play against zone, the lead is where he sat down.
  for (const seed of s.physics === 2 ? [42, 3, 7, 11] : [42]) {
    const s2 = m.engine.createSnap(setup(m, { seed, formation: "gunDoubles", concept: "texas", kill: "texas", coverage: "cover3" }));
    m.engine.command(s2, { type: "snap" });
    const r2 = s2.byRole.rb;
    if (s2.physics === 2) {
      // He has read his window and is closing on it.
      const off = () => {
        const w = r2.route.pts.find((q) => q.settleVsZone);
        return Math.hypot(w.x - r2.x, w.y - r2.y);
      };
      while (s2.t < 5 && s2.phase === "live" && r2.status !== "settled" && !(r2.route.windowPicked && off() < 2.5)) m.engine.step(s2);
      assert.ok(r2.route.windowPicked && off() < 2.5, `seed ${seed}: he came to his window (${off().toFixed(1)} yd off)`);
    } else for (let i = 0; i < 60 * 2.4 && s2.phase === "live"; i++) m.engine.step(s2);
    if (r2.status === "settled") {
      const p = m.engine.predictRoute(r2, 0.5, s2);
      assert.ok(Math.hypot(p.x - r2.x, p.y - r2.y) < 1.2, "sitting, he's led to where he is");
    } else {
      const p = m.engine.predictRoute(r2, 0.6, s2);
      const sitPt = r2.route.pts.find((q) => q.settleVsZone);
      assert.ok(!sitPt || Math.hypot(p.x - sitPt.x, p.y - sitPt.y) < 1.5 || r2.route.idx > r2.route.pts.indexOf(sitPt), `seed ${seed}: led to his sit, not past it`);
    }
  }
});

test("the sideline: a carrier along it with a pursuer inside him and on him goes out of bounds", async () => {
  const m = await load();
  const { FIELD_WIDTH } = await sim("field.js");
  for (const seed of [42, 7, 19, 500]) {
    for (const right of [false, true]) {
      const at = (x) => (right ? FIELD_WIDTH - x : x);
      const s = m.engine.createSnap(setup(m, { seed, concept: "stick", kill: "stick", coverage: "cover3" }));
      m.engine.command(s, { type: "snap" });
      for (let i = 0; i < 40 && s.phase === "live"; i++) m.engine.step(s);
      const c = s.byRole.f1;
      for (const d of s.defense) {
        d.x = at(40);
        d.y = s.los + 40;
        d.vx = 0;
        d.vy = 0;
      }
      const d = s.defense.find((p) => p.pos === "CB");
      Object.assign(c, { x: at(1), y: s.los + 12, vx: 0, vy: 8 });
      Object.assign(d, { x: at(2.6), y: s.los + 11.5, vx: 0, vy: 4 });
      s.ball.state = "carried";
      s.phase = "yac";
      s.carrier = c.id;
      s.yacStart = s.t;
      // He gets a quarter second with the ball before he can be forced out.
      for (let i = 0; i < 30 && s.phase !== "dead"; i++) m.engine.step(s);
      const label = `seed ${seed}, ${right ? "right" : "left"} sideline`;
      assert.equal(s.phase, "dead", `${label}: over within half a second`);
      assert.equal(s.result.kind, "complete");
      assert.ok(s.result.oob, `${label}: run out of bounds`);
      assert.equal(s.result.by, d.id, `${label}: forced out by the pursuer`);
      // Where he was when forced out, and no more than a few strides on.
      assert.ok(Math.abs(s.result.yards - (c.y - s.los)) < 0.6, `${label}: spotted where he went out`);
      assert.ok(s.result.yards >= 12 && s.result.yards < 15, `${label}: out at ${s.result.yards} yd`);
    }
  }
});

test("runs: the shape of the yards (NFL 2024: 10+ on 10.7% of carries, 20+ on 2.5%)", async () => {
  const { rollRun } = await sim("run-game.js");
  const { createRng } = await sim("rng.js");
  const rng = createRng("run-shape");
  const n = 20000;
  let yards = 0;
  let ten = 0;
  let twenty = 0;
  for (let i = 0; i < n; i++) {
    const r = rollRun(rng, { mean: 2.9, sd: 2.6, bust: 0.05 }, 30);
    yards += r.yards;
    if (r.yards >= 10) ten++;
    if (r.yards >= 20) twenty++;
  }
  assert.ok(ten / n > 0.08 && ten / n < 0.14, `10+ on ${((100 * ten) / n).toFixed(1)}%`);
  assert.ok(twenty / n > 0.015 && twenty / n < 0.04, `20+ on ${((100 * twenty) / n).toFixed(1)}%`);
  assert.ok(yards / n > 3.6 && yards / n < 4.8, `${(yards / n).toFixed(2)} a carry`);
});

test("man coverage against max protect: two add-ons at most, picked up by the backs they had; keeping them in doesn't make the rush worse", async () => {
  const m = await load();
  const looks = [["ucDoubles", "drive"], ["gunTrey", "smash"], ["aceTwins", "stick"], ["iPro", "paCrossers"]];
  for (const coverage of ["cover1", "cover1Blitz", "twoMan"]) {
    const early = { base: 0, max: 0 };
    for (const max of [false, true]) {
      for (const [formation, concept] of looks) {
        for (let k = 0; k < 8; k++) {
          const s = m.engine.createSnap(setup(m, { seed: 5000 + k, formation, concept, kill: concept, coverage }));
          if (max) m.engine.command(s, { type: "maxProtect" });
          m.engine.command(s, { type: "snap" });
          for (let i = 0; i < 700 && s.phase !== "dead"; i++) m.engine.step(s);
          const addOns = s.defense.filter((d) => d.ai.rushConvert);
          assert.ok(addOns.length <= 2, `${coverage} ${formation}: ${addOns.length} add-ons`);
          assert.ok(addOns.every((d) => d.pos === "LB"), "only linebackers add on");
          if (s.result.kind === "sack" && s.result.t <= 2.5) early[max ? "max" : "base"]++;
        }
      }
    }
    assert.ok(early.max <= early.base + 1, `${coverage}: sacked by 2.5 s ${early.max} times with max protect, ${early.base} without`);
  }
});

test("a called run is handed off where the back takes the ball, beside the quarterback, under center and in the gun", async () => {
  const m = await load();
  for (const formation of ["iPro", "aceTwins", "ucDoubles", "gunDoubles"]) {
    const s = m.engine.createSnap(setup(m, { formation, concept: "zoneRun", kill: "zoneRun", runType: "insideZone", runSide: 1 }));
    m.engine.command(s, { type: "snap" });
    for (let i = 0; i < 300 && s.phase !== "dead"; i++) m.engine.step(s);
    assert.equal(s.result.kind, "run");
    const d = Math.hypot(s.byRole.rb.x - s.qb.x, s.byRole.rb.y - s.qb.y);
    assert.ok(d < 1.5, `${formation}: the back ${d.toFixed(2)} yd from the quarterback at the handoff`);
  }
});

test("no player's position, velocity or facing is ever NaN: every book's plays, and called runs from every look", async () => {
  const m = await load();
  const playbooks = await sim("playbooks.js");
  const bad = (p) => ["x", "y", "vx", "vy", "facing"].find((k) => !Number.isFinite(p[k]));
  const snaps = [];
  for (const [bookId, book] of Object.entries(playbooks.PLAYBOOKS)) for (const play of book.plays) for (const formation of play.formations) snaps.push({ formation, concept: play.concept, kill: play.concept, book: playbooks.bookSetup(bookId, play) });
  for (const formation of ["iPro", "aceTwins", "ucDoubles", "tight13", "gunDoubles", "gunTrey"]) for (const runType of ["insideZone", "power", "counter"]) snaps.push({ formation, concept: "zoneRun", kill: "zoneRun", runType, runSide: -1 });
  for (const extra of snaps) {
    const s = m.engine.createSnap(setup(m, { coverage: "cover1", ...extra }));
    m.engine.command(s, { type: "snap" });
    for (let i = 0; i < 600 && s.phase !== "dead"; i++) {
      m.engine.step(s);
      const p = [s.qb, ...s.offense, ...s.defense].find(bad);
      assert.ok(!p, `${extra.concept} from ${extra.formation}: ${p && (p.label || p.role)} ${p && bad(p)} at ${s.t.toFixed(2)} s`);
    }
  }
});

test("a receiver never leaves the field, a man out of bounds is never open, and a ball he catches out of bounds is incomplete", async () => {
  const m = await load();
  const playbooks = await sim("playbooks.js");
  const W = 160 / 3;
  const knobs = { ...m.knobs.KNOBS, rushTime: 50 };
  const done = new Set();
  for (const [bookId, book] of Object.entries(playbooks.PLAYBOOKS)) for (const play of book.plays) {
    if (m.offense.CONCEPTS[play.concept].family === "run") continue;
    for (const formation of play.formations) for (const dir of [1, -1]) for (const hash of [-1, 1]) for (const los of [40, 85]) {
      const key = `${play.concept} ${formation} ${dir} ${hash} ${los}`;
      if (done.has(key)) continue;
      done.add(key);
      const s = m.engine.createSnap(setup(m, { knobs, seed: 11, los, ballX: W / 2 + hash * 3.08, dir, formation, concept: play.concept, kill: play.concept, coverage: "cover3", book: playbooks.bookSetup(bookId, play) }));
      m.engine.command(s, { type: "snap" });
      for (let i = 0; i < 300 && s.phase !== "dead"; i++) {
        m.engine.step(s);
        for (const r of s.receivers) if (r.status !== "blocking") assert.ok(!m.engine.outOfBounds(r), `${key}: ${r.label} on the ${r.routeKey} out of bounds at ${s.t.toFixed(2)} s`);
      }
    }
  }
  // Put one out of bounds by hand: he reads as covered, and can't catch it there.
  const s = m.engine.createSnap(setup(m));
  m.engine.command(s, { type: "snap" });
  for (let i = 0; i < 60; i++) m.engine.step(s);
  const r = s.receivers[0];
  r.x = -0.8;
  assert.equal(m.engine.readSnapshot(s).find((x) => x.id === r.id).open, 0);
  s.ball = { ...s.ball, target: { x: 0.3, y: r.y }, from: { x: s.qb.x, y: s.qb.y }, type: "bullet", T: 0.6, throwaway: false };
  const { createRng } = await sim("rng.js");
  const res = m.ball.resolveCatch(s, createRng("oob"));
  assert.equal(res.why, "out of bounds");
});

test("a man defense against a spread set lines its safeties and linebackers up over their men", async () => {
  const m = await load();
  for (const formation of ["gunEmpty", "ucDoubles", "gunTrips", "gunDoubles", "gunTrey"]) for (const coverage of ["cover1", "cover1Blitz", "cover0", "twoMan"]) for (const dir of [1, -1]) {
    const s = m.engine.createSnap(setup(m, { seed: 4, formation, coverage, dir, concept: "verts", kill: "verts" }));
    for (const d of s.defense) {
      const a = d.ai.assign;
      if (a.t !== "man" || !a.targetId) continue;
      const r = s.byId[a.targetId];
      if (Math.abs(r.x - s.ballX) < 6) continue;
      assert.ok(Math.abs(d.x - r.x) <= 4, `${formation} vs ${coverage}: the ${d.role} lines up ${Math.abs(d.x - r.x).toFixed(1)} yd from ${r.label}, his man`);
    }
  }
});

test("a Daily can't fail to build: with the draw capped it still gets five keyed snaps worth throwing, fair at every snap moment, and says how", async () => {
  const m = await load();
  for (const [book, cap] of [["reid", 0], ["johnson", 0], ["mcvay", 1]]) {
    const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey: PLANNED.capped, playbook: book, drawCap: cap });
    assert.equal(game.scenarios.length, 5);
    for (const sc of game.scenarios) {
      assert.ok(sc.moment, `${book} cap ${cap}: ${sc.concept} keeps its planned moment`);
      assert.ok(sc.analysis && sc.analysis.bestId, `${book} cap ${cap}: ${sc.concept} is keyed`);
      assert.ok(sc.analysis.reads[0].value >= 0.25, `${book} cap ${cap}: ${sc.concept}'s answer is worth throwing`);
      if (cap === 0) assert.equal(sc.fallback, "knownGood");
      const su = m.game.snapSetup(game, sc);
      for (const snapAt of [null, 12, 4]) {
        const s = playAnswer(m, su, sc.analysis.reads[0], snapAt, sc.analysis);
        assert.ok(s.result.kind !== "sack" || s.throwInfo, `${book} ${sc.concept}: sacked before the answer (snap at ${snapAt ?? "first"})`);
        assert.ok(s.result.kind !== "run" && s.result.kind !== "int", `${book} ${sc.concept}: ${s.result.kind} on the answer`);
      }
    }
    const again = m.game.createGame("daily", m.knobs.KNOBS, { dateKey: PLANNED.capped, playbook: book, drawCap: cap });
    assert.deepEqual(again.scenarios.map((s) => s.seed), game.scenarios.map((s) => s.seed), "the same five every time");
  }
  // Uncapped, a Daily that goes past the cap says which step it took.
  const real = m.game.createGame("daily", m.knobs.KNOBS, { dateKey: PLANNED.capped, playbook: "reid" });
  for (const sc of real.scenarios) assert.ok([undefined, null, "newCoverage", "anyCoverage", "knownGood", "bestKeyed", "unkeyed", "reserve", "lastResort"].includes(sc.fallback), `${sc.fallback}`);
});

test("a throw's dice come from the throw: a different man or release step gets different dice, and no snap drops every on-time ball (Reid, 11 Dec 2026, snap 1)", async () => {
  const m = await load();
  // An RPO or a screen holds an early press for its one moment, so take the first dropback or quick game
  // snap that opens a Reid Daily from that day on.
  let game = null;
  let sc = null;
  for (let i = 0; i < 14 && !sc; i++) {
    const dateKey = new Date(Date.parse("2026-12-11") + i * 864e5).toISOString().slice(0, 10);
    game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook: "reid", firstOnly: true });
    const first = game.scenarios[0];
    if (["dropback", "quick"].includes(m.offense.CONCEPTS[first.concept].family) && !first.analysis.inMotion) sc = first;
  }
  assert.ok(sc, "a Reid Daily in those two weeks opens with a dropback or quick game snap");
  const rd = sc.analysis.reads[0];
  const su = m.game.snapSetup(game, sc);
  const errs = new Set();
  let caught = 0;
  for (let at = rd.idealT - 0.4; at <= rd.idealT + m.knobs.KNOBS.rhythmWidth + 1e-9; at += 1 / 60) {
    const s = playAnswer(m, su, { ...rd, idealT: at }, 16, sc.analysis);
    if (s.throwInfo) errs.add(`${(s.ball.target.x - s.ball.aim.x).toFixed(4)},${(s.ball.target.y - s.ball.aim.y).toFixed(4)}`);
    if (s.result.kind === "complete") caught++;
  }
  assert.ok(errs.size > 3, `${errs.size} different throws`);
  assert.ok(caught > 0, "some on-time throw to the answer is caught");
});

test("Texas against zone: the back works to the open side of the hook defender on his spot and sits there, from gun doubles and gun trey", async () => {
  const m = await load();
  const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  let chased = 0;
  for (const formation of ["gunDoubles", "gunTrey"]) for (const coverage of ["cover2", "tampa2", "cover3", "cover4", "cover6", "palms"]) {
    const name = `${formation} vs ${coverage}`;
    for (let i = 0; i < 5; i++) {
      const s = m.engine.createSnap(setup(m, { seed: 1000 + i * 7919, formation, concept: "texas", kill: "texas", coverage }));
      const rb = s.byRole.rb;
      m.engine.command(s, { type: "snap" });
      // No rush, so a sack can't end the play before he sits.
      s.rushers = [];
      const window = () => rb.route.pts.find((q) => q.settleVsZone);
      const spot = { x: window().x, y: window().y };
      const cover = s.defense.filter((d) => !d.rush);
      // Where the defenders will be as he gets there.
      const room = (p) => Math.min(...cover.map((d) => Math.hypot(d.x + d.vx * 0.7 - p.x, d.y + d.vy * 0.7 - p.y)));
      // The fifth snap stands one defender on his spot and keeps the rest deep.
      const man = i === 4 ? cover[0] : null;
      const stand = () => cover.forEach((d, k) => {
        d.x = d === man ? spot.x : 6 + k * 6;
        d.y = d === man ? spot.y : s.los + 25;
        d.vx = d.vy = 0;
      });
      // The same time on the play's own clock, and he has to sit in his window.
      const until = 220 / 60 + s.clock.shift;
      let read = null;
      while (s.t < until && s.phase !== "dead" && rb.status !== "settled") {
        if (man) stand();
        m.engine.step(s);
        if (read === null && rb.route.windowPicked) read = room(window());
      }
      assert.ok(rb.route.run.sits, `${name}: he ran on through his window`);
      assert.equal(rb.status, "settled", `${name}: he hadn't sat by ${s.t.toFixed(2)} s`);
      assert.ok(gap(rb, window()) < 1, `${name}: sat ${gap(rb, window()).toFixed(1)} yd from his window`);
      assert.ok(read !== null && read > 1, `${name}: picked a window ${read === null ? "he never read" : `${read.toFixed(1)} yd from a defender`}`);
      if (man) {
        stand();
        assert.ok(gap(rb, man) > 1, `${name}: sat ${gap(rb, man).toFixed(1)} yd from the defender on his spot`);
        continue;
      }
      // Now and then a hook defender chasing him across is on him as he sits.
      if (Math.min(...cover.map((d) => gap(d, rb))) <= 1) chased++;
    }
  }
  assert.ok(chased <= 6, `${chased} of 48 sits had a defender within a yard`);
});

test("a Daily snap whose answer is one throw whatever he does (the shovel's flip) is drawn again unless that throw is caught", async () => {
  const m = await load();
  const { dailyPlan, DAILY_PLAN_FROM } = await sim("daily-plan.js");
  const shovelAt = (dateKey) => dailyPlan(dateKey, "reid").slots.findIndex((slot) => slot.concept === "shovel");
  const days = PLANNED.shovels.filter((d) => shovelAt(d) >= 0);
  for (let i = 0; i < 120 && days.length < PLANNED.shovels.length; i++) {
    const d = new Date(Date.parse(DAILY_PLAN_FROM) + i * 864e5).toISOString().slice(0, 10);
    if (!days.includes(d) && shovelAt(d) >= 0) days.push(d);
  }
  let checked = 0;
  for (const dateKey of days) {
    const at = shovelAt(dateKey);
    const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook: "reid", firstOnly: true });
    while (game.scenarios.length <= at) m.game.addDailySnap(game);
    for (const sc of game.scenarios) {
      const su = m.game.snapSetup(game, sc);
      const probe = m.engine.createSnap(su);
      const rd = sc.analysis.reads[0];
      if (!probe.drop.shovel || probe.byId[rd.id].routeKey !== "shovel") continue;
      const s = playAnswer(m, su, rd, null, sc.analysis);
      assert.equal(s.result.kind, "complete", `${dateKey} ${sc.concept}: the flip is caught`);
      checked++;
    }
  }
  assert.ok(checked > 0, "at least one shovel was checked");
});

test("a tight end kept in sets out to the end he has, not in to the ball: max protect never gets home sooner than the play's own protection", async () => {
  const m = await load();
  for (const coverage of ["fireZone", "cover1Blitz", "cover1Dog"]) {
    const early = { own: 0, max: 0 };
    for (const protection of [undefined, "max"]) {
      for (let i = 0; i < 12; i++) {
        const s = m.engine.createSnap(setup(m, { seed: 500 + i, formation: "ucDoubles", concept: "dagger", kill: "dagger", coverage, protection, slide: -1 }));
        m.engine.command(s, { type: "snap" });
        for (let k = 0; k < 700 && s.phase !== "dead"; k++) m.engine.step(s);
        if (s.result.kind === "sack" && s.result.t < 2.2) early[protection ? "max" : "own"]++;
      }
    }
    assert.ok(early.max <= early.own, `${coverage}: sacked before 2.2 s ${early.max} times with max protect, ${early.own} with the play's own`);
    assert.equal(early.max, 0, `${coverage}: the end gets home untouched`);
  }
});

test("a twist up front: the man taking the crasher (and the looper, when the line passes it) gets a hand on him; only a looper the line didn't pass comes free", async () => {
  const m = await load();
  let twists = 0;
  for (const formation of ["ucDoubles", "gunDoubles", "gunTrey"]) for (const coverage of ["cover3", "cover2", "cover4", "tampa2"]) for (let k = 0; k < 10; k++) {
    const s = m.engine.createSnap(setup(m, { seed: 700 + k, dir: k % 2 ? 1 : -1, formation, concept: "dagger", kill: "dagger", coverage }));
    m.engine.command(s, { type: "snap" });
    const engaged = new Set();
    for (let i = 0; i < 132 && s.phase !== "dead"; i++) {
      m.engine.step(s);
      for (const r of s.rushers) {
        if (r.rush.phase === "engaged") engaged.add(r.id);
        if (!s.stunt || engaged.has(r.id) || Math.hypot(r.x - s.qb.x, r.y - s.qb.y) > 1.5) continue;
        assert.ok(r.rush.loop && !s.stunt.passed, `${formation} vs ${coverage}: the ${r.rush.crash ? "crasher" : "looper"} of a twist the line ${s.stunt.passed ? "passed" : "didn't pass"} got home untouched`);
      }
    }
    if (s.stunt) twists++;
  }
  assert.ok(twists > 10, `${twists} twists seen`);
});

test("grade the read: the right read thrown on time scores as the read whether or not it's caught; the play keeps the real result", async () => {
  const m = await load();
  let checked = 0;
  for (const dateKey of ["2026-12-11", "2026-12-12", "2026-12-13"]) {
    const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook: "mcvay" });
    for (const sc of game.scenarios) {
      const rd = sc.analysis.reads[0];
      const s = playAnswer(m, m.game.snapSetup(game, sc), rd, 12, sc.analysis);
      if (!s.throwInfo || s.throwInfo.targetId !== rd.id || s.result.kind !== "complete" || !s.catchInfo) continue;
      checked++;
      const caught = m.grading.gradeSnap(s);
      const real = { ...s.result };
      for (const why of ["dropped", "broken up", "off target"]) {
        s.result = { kind: "incomplete", why, yards: 0, t: real.t };
        const g = m.grading.gradeSnap(s);
        assert.ok(g.gradedAsRead, `${sc.concept}: ${why} on the right read on time is graded as the read`);
        assert.deepEqual(g.gradedAsRead.result, { kind: "incomplete", why, yards: 0 }, "and says what really happened");
        assert.ok(/^Right read, on time\. .*\. Graded as the read\.$/.test(g.notes[0]), g.notes[0]);
        // The decision and the timing are graded, not where the ball went.
        assert.equal(g.play, caught.play, `${sc.concept} ${why}`);
        assert.equal(g.checks.decision, caught.checks.decision);
        assert.equal(g.checks.timing, caught.checks.timing);
      }
      // Released outside the window, or a different man: graded as before.
      // (The answer's twin on the same route is a right read too.)
      s.result = { kind: "incomplete", why: "dropped", yards: 0, t: real.t };
      const ti = s.throwInfo;
      const late = { ...ti, commandT: rd.idealT + 1 };
      s.throwInfo = late;
      assert.equal(m.grading.gradeSnap(s).gradedAsRead, null, "late: not graded as the read");
      s.throwInfo = { ...ti, targetId: sc.analysis.reads.find((x) => x.id !== rd.id && x.id !== sc.analysis.twin)?.id || "nobody" };
      assert.equal(m.grading.gradeSnap(s).gradedAsRead, null, "a wrong read: not graded as the read");
      s.throwInfo = ti;
      s.result = real;
    }
  }
  assert.ok(checked >= 5, `${checked} snaps checked`);
});

test("play grades: no read out-grades the key's answer thrown in its window, and the answer never grades below 0 on its own", async () => {
  const m = await load();
  let reads = 0;
  for (const [book, dateKey] of [["mcvay", "2026-12-11"], ["reid", "2026-12-12"], ["shanahan", "2026-12-13"]]) {
    const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook: book });
    for (const sc of game.scenarios) {
      // Snapped at once: a jet man still in flight takes the in-motion key (engine.js keyAtSnap).
      const an = sc.analysis.inMotion || sc.analysis;
      const answer = playAnswer(m, m.game.snapSetup(game, sc), an.reads[0], null, sc.analysis);
      assert.equal(answer.analysis, an, `${book} ${dateKey} ${sc.concept}: the snap at once takes the key this test throws`);
      const top = m.grading.gradeSnap(answer);
      assert.ok(top.play >= 0, `${book} ${dateKey} ${sc.concept}: the answer on time grades ${top.play}: ${top.why}`);
      // (Unless the moment he snapped changed the answer's route: then it's worth what it was.)
      const same = !an.reads[0].route || answer.byId[an.reads[0].id].route.key === an.reads[0].route;
      if (same) assert.equal(top.play, top.answerWorth, `${sc.concept}: the answer grades what the key says it's worth`);
      for (const rd of an.reads.slice(1)) {
        const s = playAnswer(m, m.game.snapSetup(game, sc), rd, null, sc.analysis);
        if (!s.throwInfo || s.throwInfo.targetId !== rd.id) continue;
        reads++;
        const g = m.grading.gradeSnap(s);
        assert.ok(g.play <= top.play, `${book} ${dateKey} ${sc.concept}: ${rd.id} grades ${g.play} over the answer's ${top.play}: ${g.why}`);
        if (rd.int >= 0.4) assert.ok(g.play <= -1, `${rd.id}: picked ${rd.int} of the time, so a danger play`);
        if (rd.grade === "C" && rd.int < 0.4) assert.ok(g.play <= -0.5, `${rd.id}: clearly worse by the key's value`);
      }
    }
  }
  assert.ok(reads >= 20, `${reads} other reads thrown`);
});

// A Daily snap with the throw to read `id` pressed at `t`, graded under
// `analysis` (the key, or a copy of it with beats and worth set for the test).
function pressRead(m, game, sc, analysis, id, t) {
  return playAnswer(m, m.game.snapSetup(game, sc), { id, idealT: t }, null, analysis);
}
// The ladder's rungs (read-ladder.js LADDER), so the fixtures below stand on
// the rung they mean wherever the rungs are fitted.
let LADDER = null;
let SOUND_CUT = null;
let BEAT_CUT = null;
async function rungs() {
  ({ LADDER, SOUND_SHARE: SOUND_CUT, BEAT_SHARE: BEAT_CUT } = await sim("read-ladder.js"));
  return LADDER;
}
const dimeAir = () => (LADDER.deep + LADDER.veryDeep) / 2;
const flatAir = () => Math.min(3, LADDER.sticks - 1);
// Another beat for a read: `gap` seconds from its moment (negative: earlier),
// worth `share` of the answer's value, picked `int`.
const otherBeat = (rd, answer, gap, share, int = 0) => ({ t: rd.idealT + gap, value: share * answer.value, int, open: 0.5, beat: gap < 0 ? "rhythm" : "hitch" });
// The key with its answer worth a dime (+1) whatever the key found, and the
// answer's other beat as given (null: none). The grade reads only the key,
// so the tests below don't hang on what a round's engine draws. (No later
// moment either: withLater gives one. Nor a shortened lead.)
function keyWith(an, gap, share, int = 0) {
  const a = an.reads[0];
  const answer = { ...a, air: dimeAir(), window: 3, int: 0, later: undefined, rushed: undefined, other: gap === null ? undefined : otherBeat(a, a, gap, share, int), onHitch: gap !== null && gap < 0 };
  return { ...an, reads: [answer, ...an.reads.slice(1)] };
}
// The same key with its second read made a sound read worth as much, with
// that read's other beat as given.
function keyWithSound(an, gap, share, int = 0) {
  const base = keyWith(an, null);
  const [a, b] = base.reads;
  const sound = { ...b, grade: "A", int: 0, value: 0.9 * a.value, air: dimeAir(), window: 3, later: undefined, rushed: undefined, other: gap === null ? undefined : otherBeat(b, a, gap, share, int), onHitch: gap !== null && gap < 0 };
  return { ...base, reads: [a, sound, ...base.reads.slice(2)] };
}
// Dropback snaps from the Dailies, found by what the tests need (a keyed
// answer and a second read with room before them to be early and after them
// to be late, and one key however he snaps), not by date.
function laddered(m, want) {
  const out = [];
  for (let day = 11; day <= 30 && out.length < want; day++) {
    for (const book of ["mcvay", "shanahan", "johnson"]) {
      const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey: `2026-12-${day}`, playbook: book });
      for (const sc of game.scenarios) {
        const an = sc.analysis;
        const [a, b] = an ? an.reads : [];
        if (!a || !b || a.idealT < 1.5 || b.idealT < 1.5 || /^rpo|Screen$|shovel|fleaFlicker/.test(sc.concept) || an.calls || an.inMotion || an.twin) continue;
        const latest = m.knobs.KNOBS.rhythmWidth + 0.9;
        if (a.idealT + latest > an.sackT - 0.3 || b.idealT + 0.5 > an.sackT - 0.3) continue;
        const s = pressRead(m, game, sc, an, a.id, a.idealT);
        if (!s.throwInfo || s.throwInfo.targetId !== a.id || (s.byId[a.id].route && a.route && s.byId[a.id].route.key !== a.route)) continue;
        if (![[a, latest], [b, 0], [b, 0.45]].every(([rd, d]) => { const t = pressRead(m, game, sc, an, rd.id, rd.idealT + d); return t.throwInfo && t.throwInfo.targetId === rd.id; })) continue;
        out.push({ game, sc, an });
      }
      if (out.length >= want) break;
    }
  }
  return out;
}

test("play grades: the ladder in press time. Before anything the key studied a throw is the throw it was, never better than 0 nor than the read's first beat; at an unsound beat what the key knows of it; a step at 0; then its worth: never plus, minus, plus", async () => {
  const m = await load();
  const snaps = laddered(m, 2);
  assert.ok(snaps.length >= 1, `${snaps.length} snaps to test`);
  const praise = /dime|Anticipation|Through the sticks|window\.$/;
  const before = /^Thrown before he was on time \(from (\d+\.\d\d) s\)/;
  for (const { game, sc, an } of snaps) {
    const a = an.reads[0];
    const where = `${sc.concept} vs ${sc.coverage}`;
    const w = m.knobs.KNOBS.rhythmWidth;
    const grade = (analysis, t, id = a.id) => m.grading.gradeSnap(pressRead(m, game, sc, analysis, id, t));

    // In its window the answer is worth what the key says, whatever beats it has.
    const plain = keyWith(an, null);
    const worth = grade(plain, a.idealT).answerWorth;
    assert.equal(worth, 1);
    for (const key of [plain, keyWith(an, -0.42, 0.1), keyWith(an, -0.42, 0.9), keyWith(an, 0.42, 0.1), keyWith(an, -0.42, 0.9, 0.5), keyWith(an, 0.42, 0.9, 0.7)]) {
      const g = grade(key, a.idealT);
      assert.equal(g.play, worth, `${where}: the answer at its moment grades its worth`);
      assert.equal(g.checks.verdict, "on");
      assert.equal(g.release, "Right read.");
    }

    // Before anything the key studied: the throw it was, never above 0, never praised.
    for (const t of [0.3, a.idealT - 1, a.idealT - 0.45]) {
      const g = grade(plain, t);
      assert.equal(g.checks.verdict, "early", `${where} at ${t.toFixed(2)}`);
      assert.ok(g.play <= 0, `${where}: pressed at ${t.toFixed(2)} s, ${(a.idealT - t).toFixed(2)} s early, grades ${g.play}: ${g.why}`);
      assert.ok(!praise.test(g.why) && !g.notes.some((n) => /Anticipation|Right read, on time/.test(n)), `${where}: no praise on it: ${g.why} / ${g.notes.join(" / ")}`);
      // The card gives the window's real start (0.4 s before his moment), and doesn't name "a better read" over an answer box that names him.
      assert.equal(Number(g.why.match(before)[1]), Number((a.idealT - 0.4).toFixed(2)), g.why);
      assert.ok(!/A better read was there/i.test(g.why), g.why);
      assert.equal(g.release, "Right man, before he was on time.");
      assert.equal(g.gradedAsRead, null);
    }
    // Picked there, it is a pick; into a covered man, what any such throw costs, naming who was open.
    {
      const s = pressRead(m, game, sc, plain, a.id, a.idealT - 1);
      s.result = { kind: "int", yards: 0, t: s.result.t };
      const g = m.grading.gradeSnap(s);
      assert.ok(g.play <= -1 && /picked\. A danger play\.$/.test(g.why), `${where}: a pick before the window is a danger play: ${g.play} ${g.why}`);
      const snap = s.throwInfo.readSnapshot;
      const other = snap.find((x) => x.id !== a.id);
      snap.forEach((x) => (x.open = x === other ? 1.2 : 0));
      s.result = { kind: "incomplete", why: "dropped", yards: 0, t: s.result.t };
      const covered = m.grading.gradeSnap(s);
      assert.equal(covered.play, -0.5, `${where}: thrown early into coverage with a man open: ${covered.why}`);
      const openMan = `${s.byId[other.id].label} was the open man then`;
      assert.ok(covered.why.endsWith(`. ${openMan}.`) && !/better read/i.test(covered.why), covered.why);
      // His own miss on top of it is said of the throw, in a sentence of its own, not of the open man.
      // (First a pick with none, whatever error the real throw carried.)
      s.ball.error = { ...(s.ball.error || {}), parts: [] };
      s.result = { kind: "int", yards: 0, t: s.result.t };
      const one = m.grading.gradeSnap(s);
      assert.ok(one.why.endsWith(`. ${openMan}: picked. A danger play.`), one.why);
      s.ball.error = { ...(s.ball.error || {}), parts: [{ label: "feet not set" }] };
      s.catchInfo = { ...(s.catchInfo || {}), kind: "int" };
      const missed = m.grading.gradeSnap(s);
      assert.equal(missed.checks.accuracy, "miss");
      assert.ok(missed.why.endsWith(`. ${openMan}. The throw was off the mark: picked. A danger play.`), missed.why);
    }

    // An earlier beat the key found unsound: -0.5 within a beat of it, and never better before that; then the step; then the worth.
    const unsound = keyWith(an, -0.42, 0.1);
    const ladder = [];
    for (const t of [0.3, a.idealT - 1]) {
      const g = grade(unsound, t);
      assert.equal(g.checks.verdict, "early", `${where}: more than 0.4 s before the unsound beat is before anything the key studied`);
      assert.ok(g.play <= -0.5, `${where}: ahead of an unsound beat (${t.toFixed(2)} s) it is -0.5 at best: ${g.play} ${g.why}`);
      assert.ok(before.test(g.why) && !/a beat early/i.test(g.why), `the card says before he was on time, not a beat early: ${g.why}`);
      assert.equal(Number(g.why.match(before)[1]), Number((a.idealT - w).toFixed(2)), "he is on time from where the throw is sound");
      assert.equal(g.release, "Right man, before he was on time.");
      assert.ok(!/wait a beat/i.test(g.why), `this far ahead the card says where the throw is: ${g.why}`);
      if (g.play === -0.5 && /first beat/.test(g.why)) assert.ok(g.why.endsWith(`His first beat was too early as well: the throw is a beat later, at ${a.idealT.toFixed(2)} s.`), g.why);
      ladder.push(Math.max(g.play, -0.5));
    }
    {
      // A pick or a ball a defender got to is a danger play there as well.
      const s = pressRead(m, game, sc, unsound, a.id, a.idealT - 1);
      const at = s.result.t;
      for (const result of [{ kind: "int", yards: 0, t: at }, { kind: "incomplete", why: "broken up", yards: 0, t: at }, { kind: "incomplete", why: "tipped", yards: 0, t: at }]) {
        s.result = result;
        const g = m.grading.gradeSnap(s);
        assert.ok(g.play <= -1 && /A danger play\.$/.test(g.why) && before.test(g.why), `${where}: ${result.why || "picked"} ahead of an unsound beat: ${g.play} ${g.why}`);
      }
      // Dropped or simply missed, it is the beat's own minus, and the drop's note doesn't absolve the throw.
      s.result = { kind: "incomplete", why: "dropped", yards: 0, t: at };
      const drop = m.grading.gradeSnap(s);
      assert.equal(drop.play, -0.5);
      assert.equal(drop.notes[0], "Dropped. Catchable ball.", `${where}: early, marked down, and dropped`);
    }
    for (const t of [a.idealT - 0.8, a.idealT - 0.6, a.idealT - 0.44, a.idealT - 0.42]) {
      const g = grade(unsound, t);
      assert.equal(g.play, -0.5, `${where}: within a beat of the unsound beat (${t.toFixed(2)} s): ${g.play} ${g.why}`);
      assert.ok(/^Early: he hadn't cleared /.test(g.why), g.why);
      assert.equal(g.checks.verdict, "earlyBeat");
      assert.equal(g.release, "Right man, a beat early.", "the tape says the beat, not Right read");
      ladder.push(g.play);
    }
    for (const t of [a.idealT - 0.39, a.idealT - 0.3, a.idealT - w - 0.02]) {
      const g = grade(unsound, t);
      assert.equal(g.checks.verdict, "step", `${where} at ${t.toFixed(2)}`);
      assert.equal(g.play, 0, `${where}: the step is 0: ${g.why}`);
      assert.ok(!praise.test(g.why) && !/^Early|^Late/.test(g.why), `no praise and no blame: ${g.why}`);
      assert.ok(!g.notes.some((n) => /Anticipation|Right read, on time|Rhythm:/.test(n)), g.notes.join(" / "));
      assert.equal(g.release, "Right man, a shade early.");
      ladder.push(g.play);
    }
    {
      // The step's words. The card shows when the ball left his hand, so a note gives his moment and his press, as a late throw's does.
      // Picked, or with a defender on it, the reason doesn't call it the expected play, and the pick's note ties it to the press.
      const s = pressRead(m, game, sc, unsound, a.id, a.idealT - 0.3);
      const at = s.result.t;
      const line = `A shade early: his moment was ${a.idealT.toFixed(2)} s and you pressed throw at ${(s.throwInfo.commandT ?? s.throwInfo.t).toFixed(2)} s.`;
      const corner = s.defense.find((d) => d.role === "LCB" || d.role === "RCB");
      const picked = /^Picked by the corner: the ball was out before the .+ came clear of him\. Wait for the beat\.$/;
      for (const [result, ends, first] of [
        [{ kind: "complete", yards: 5 }, ": the expected play.", /^(Moves the chains|On schedule|Gain of)/],
        [{ kind: "incomplete", why: "dropped", yards: 0 }, ": the expected play.", /^Dropped/],
        [{ kind: "incomplete", why: "off target", yards: 0 }, ": the expected play.", /^Off target/],
        [{ kind: "incomplete", why: "contested", yards: 0 }, ".", /^Contested/],
        [{ kind: "incomplete", why: "broken up", yards: 0, by: corner.id }, ".", /^Broken up/],
        [{ kind: "incomplete", why: "tipped", yards: 0, by: corner.id }, ".", /^Tipped/],
        [{ kind: "int", yards: 0, by: corner.id }, ".", picked],
        [{ kind: "int", yards: 0, by: null }, ".", /^Picked: the ball was out before the .+ came clear\. Wait for the beat\.$/],
      ]) {
        s.result = { ...result, t: at };
        const g = m.grading.gradeSnap(s);
        const what = `${where}: the step, ${result.why || result.kind}`;
        assert.deepEqual([g.play, g.why, g.release], [0, `Between the beats, a shade before he came clear${ends}`, "Right man, a shade early."], what);
        assert.ok(first.test(g.notes[0]), `${what}: ${g.notes[0]}`);
        assert.equal(g.notes.filter((n) => n === line).length, 1, `${what}: ${g.notes.join(" / ")}`);
        assert.ok(!g.notes.some((n) => /leverage/.test(n) && result.kind === "int"), g.notes.join(" / "));
      }
      // (Ahead of a stare or a late drop: on the step the pick's note is the step's.)
      s.result = { kind: "int", yards: 0, by: corner.id, t: at };
      assert.ok(picked.test(m.grading.gradeSnap({ ...s, throwInfo: { ...s.throwInfo, stare: 0.9 } }).notes[0]));
      // On its beat the same pick keeps the plain note, and no line about the press.
      const on = pressRead(m, game, sc, unsound, a.id, a.idealT);
      on.result = { kind: "int", yards: 0, by: corner.id, t: on.result.t };
      const plainPick = m.grading.gradeSnap(on);
      assert.ok(/^Picked/.test(plainPick.notes[0]) && !picked.test(plainPick.notes[0]) && !plainPick.notes.some((n) => /^A shade early/.test(n)), plainPick.notes.join(" / "));
    }
    for (const t of [a.idealT - w + 0.02, a.idealT - 0.14, a.idealT, a.idealT + w - 0.02]) {
      const g = grade(unsound, t);
      assert.equal(g.play, worth, `${where}: sound from the start of its rhythm window (${t.toFixed(2)} s): ${g.play} ${g.why}`);
      assert.equal(g.notes.some((n) => /^Anticipation/.test(n)), t < a.idealT - 0.12, "anticipation only in the lead");
      assert.equal(g.release, "Right read.");
      ladder.push(g.play);
    }
    for (let i = 1; i < ladder.length; i++) assert.ok(ladder[i] >= ladder[i - 1], `${where}: up to its moment the grade never falls: ${ladder.join(", ")}`);

    // A beat that was nearly sound: the step is narrow, but it is there.
    const nearly = keyWith(an, -0.42, BEAT_CUT - 0.02);
    assert.equal(grade(nearly, a.idealT - 0.39).checks.verdict, "step");
    assert.equal(grade(nearly, a.idealT - 0.3).play, worth, "sound again within a tenth of a second");

    // A beat the key's throws are picked on: unsound by its picks at 30%, a danger play from 40%, on either side.
    for (const [gap, int, play] of [[-0.42, 0.32, -0.5], [-0.42, 0.45, -1], [-0.42, 0.65, -1.5], [0.42, 0.32, -0.5], [0.42, 0.45, -1], [0.42, 0.65, -1.5]]) {
      const key = keyWith(an, gap, 0.9, int);
      const g = grade(key, a.idealT + gap);
      assert.equal(g.play, play, `${where}: a beat picked ${int} of the time, ${gap < 0 ? "early" : "late"}: ${g.play} ${g.why}`);
      if (play <= -1) assert.ok(new RegExp(`^${gap < 0 ? "Early" : "Late"}: ${Math.round(int * 100)}% of throws on that beat are picked\\..*A danger play\\.$`).test(g.why), g.why);
      // Ahead of it, never better than the beat itself.
      if (gap < 0) assert.ok(grade(key, a.idealT - 1).play <= play, `${where}: before a beat worth ${play}`);
    }
    assert.equal(grade(keyWith(an, -0.42, 0.9, 0.5), a.idealT - 0.38).play, 0, "then the step, by the line between the two pick chances");

    // A sound earlier beat is as good as the answer; before it, nothing is known.
    const sound = keyWith(an, -0.42, 0.9);
    const beat = grade(sound, a.idealT - 0.42);
    assert.equal(beat.play, worth);
    assert.ok(/^A beat early, and it was there too\./.test(beat.why), beat.why);
    assert.equal(beat.release, "Right read, a beat early: it was there too.");
    const ahead = grade(sound, a.idealT - 1.3);
    assert.ok(ahead.play <= 0 && ahead.checks.verdict === "early", "before the sound beat's window: the throw it was");
    assert.equal(Number(ahead.why.match(before)[1]), Number((a.idealT - 0.82).toFixed(2)), "he is on time from 0.4 s before the sound beat");

    // A later beat: sound, the worth; unsound, -0.5. The grade is the read's:
    // caught anyway, it stands and the note says he got away with it.
    const lateSound = grade(keyWith(an, 0.42, 0.9), a.idealT + 0.42);
    assert.equal(lateSound.play, worth);
    assert.equal(lateSound.release, "Right read, a beat late: it was there too.");
    for (const [key, t, way, said] of [[keyWith(an, 0.42, 0.1), a.idealT + 0.42, /^Late: by then /, "Right man, a beat late."], [unsound, a.idealT - 0.42, /^Early: he hadn't cleared /, "Right man, a beat early."]]) {
      const s = pressRead(m, game, sc, key, a.id, t);
      const at = s.result.t;
      s.result = { kind: "complete", yards: 34, t: at };
      const caught = m.grading.gradeSnap(s);
      s.result = { kind: "incomplete", why: "broken up", yards: 0, t: at };
      const not = m.grading.gradeSnap(s);
      assert.equal(caught.play, -0.5, `${where}: completed, the grade stands`);
      assert.equal(not.play, -0.5);
      assert.ok(way.test(caught.why) && way.test(not.why), `${caught.why} / ${not.why}`);
      assert.ok(/He got away with it/.test(caught.why) && !/had got to him/.test(caught.why), `over a completion the note says he got away with it: ${caught.why}`);
      assert.ok(!/got away/.test(not.why), not.why);
      assert.equal(caught.release, said);
      assert.notEqual(caught.release, "Right read.");
      // The wind is a fact on the card, with no advice he can't follow (he picks the man, not the aim).
      s.ball.windDrift = 2.3;
      const windy = m.grading.gradeSnap(s).notes.filter((n) => /wind/i.test(n));
      assert.deepEqual(windy, ["The wind moved it 2.3 yards."]);
      // Nor does any note on how a ball came down tell him where to put it or what kind to throw.
      for (const why of ["broken up", "dropped", "off target", "contested", "tipped", "batted at the line", "out of bounds", "overthrown", "uncatchable"]) {
        s.result = { kind: "incomplete", why, yards: 0, t: at };
        for (const n of m.grading.gradeSnap(s).notes) assert.ok(!/put it|lead him|with touch|throw over|lower ball|aim |more separation|away from (him|it)/i.test(n), `${why}: ${n}`);
      }
      s.result = { kind: "int", yards: 0, t: at };
      s.catchInfo = { ...(s.catchInfo || {}), kind: "int", def: s.defense[0] };
      for (const n of m.grading.gradeSnap(s).notes) assert.ok(!/put it|not away from|aim /i.test(n), n);
      // Advice on his eyes and his feet shows only in a game that hands them to him (first person); QB1 keeps the fact alone.
      const noteOf = (why, setup, extra = {}) => {
        const st = { ...s, ...extra, setup: { ...s.setup, playerEyes: false, scramble: false, ...setup }, result: why ? { kind: "incomplete", why, yards: 0, t: at } : s.result };
        return m.grading.gradeSnap(st).notes;
      };
      assert.ok(noteOf("tipped", {}).includes("Tipped in the lane by an underneath defender."));
      assert.ok(noteOf("tipped", { playerEyes: true }).includes("Tipped in the lane by an underneath defender. Move him with your eyes."));
      assert.ok(noteOf("batted at the line", {}).includes("Batted at the line."));
      assert.ok(noteOf("batted at the line", { scramble: true }).includes("Batted at the line. Find a throwing lane: slide a step before you throw."));
      const boot = { drop: { ...s.drop, boot: true }, containId: s.defense[0].id };
      assert.ok(noteOf("dropped", {}, boot).includes("The end stayed home on the boot. When contain is waiting, throw the flat before he closes."));
      assert.ok(noteOf("dropped", { scramble: true }, boot).includes("The end stayed home on the boot. When contain is waiting, set your feet early or throw the flat before he closes."));
      for (const why of ["tipped", "batted at the line", "dropped"]) for (const n of noteOf(why, {}, boot)) assert.ok(!/your eyes|your feet early|slide a step|step up/i.test(n), `QB1, ${why}: ${n}`);
      // A pick after a stare: in QB1 the eyes are the quarterback's own, so the note says what happened without "you".
      const stared = (setup) => m.grading.gradeSnap({ ...s, setup: { ...s.setup, playerEyes: false, ...setup }, throwInfo: { ...s.throwInfo, stare: 0.9 }, result: { kind: "int", yards: 0, t: at } }).notes[0];
      assert.equal(stared({}), "Picked. His eyes had been on that man the whole way, and the defender read them.");
      assert.equal(stared({ playerEyes: true }), "Picked. You stared him down and the defender read your eyes all the way.");
    }

    // One ladder for every studied read: a sound read at the same beats grades what the answer does there.
    const b = an.reads[1];
    const soundWorth = grade(keyWithSound(an, null), b.idealT, b.id);
    assert.equal(soundWorth.play, worth, `${where}: the sound read at its moment: ${soundWorth.why}`);
    assert.ok(/^A sound read/.test(soundWorth.why), soundWorth.why);
    for (const [gap, share, int, d, play, words] of [
      [-0.42, 0.1, 0, -0.42, -0.5, /^Early to \S+: he hadn't cleared /],
      [-0.42, 0.9, 0.45, -0.42, -1, /^Early to \S+: 45% of throws on that beat are picked/],
      [-0.42, 0.1, 0, -0.38, 0, /^A sound read, between the beats/],
      [-0.42, 0.1, 0, -0.14, worth, /^A sound read/],
      [-0.42, 0.9, 0, -0.42, worth, /^A beat early, and it was there too\. A sound read/],
      [0.42, 0.1, 0, 0.42, -0.5, /^Late to \S+: by then /],
      [0.42, 0.9, 0.65, 0.42, -1.5, /^Late to \S+: 65% of throws on that beat are picked/],
      [0.42, 0.9, 0, 0.42, worth, /^A beat late, and it was there too\. A sound read/],
    ]) {
      const g = grade(keyWithSound(an, gap, share, int), b.idealT + d, b.id);
      assert.equal(g.play, play, `${where}: the sound read ${d} from its moment with a beat at ${gap} worth ${share}, picked ${int}: ${g.play} ${g.why}`);
      assert.ok(words.test(g.why), g.why);
      // Beside a tape that names the answer, a minus on another man names him.
      if (play < 0) assert.ok(g.why.includes(` to ${pressRead(m, game, sc, an, b.id, b.idealT).byId[b.id].label}: `), g.why);
      // The same throw doesn't grade better because another man was the answer.
      const asAnswer = grade(keyWith(an, gap, share, int), a.idealT + d);
      assert.equal(g.play, asAnswer.play, `${where}: the answer at the same beat grades ${asAnswer.play}`);
    }
    {
      // The step on a sound read reads the same way.
      const s = pressRead(m, game, sc, keyWithSound(an, -0.42, 0.1), b.id, b.idealT - 0.38);
      const line = `A shade early: his moment was ${b.idealT.toFixed(2)} s and you pressed throw at ${(s.throwInfo.commandT ?? s.throwInfo.t).toFixed(2)} s.`;
      for (const [result, why] of [[{ kind: "incomplete", why: "dropped", yards: 0 }, "A sound read, between the beats, a shade before he came clear: the expected play."], [{ kind: "int", yards: 0, by: null }, "A sound read, between the beats, a shade before he came clear."]]) {
        s.result = { ...result, t: s.result.t };
        const g = m.grading.gradeSnap(s);
        assert.deepEqual([g.play, g.why, g.notes.includes(line)], [0, why, true], `${where}: ${g.notes.join(" / ")}`);
      }
    }
    for (const [key, cap] of [[keyWithSound(an, null), 0], [keyWithSound(an, -0.42, 0.1), -0.5], [keyWithSound(an, -0.42, 0.9, 0.45), -1]]) {
      const g = grade(key, b.idealT - 1.3, b.id);
      assert.equal(g.checks.verdict, "early");
      assert.ok(g.play <= cap && /^Thrown to \S+ before he was on time \(from \d+\.\d\d s\)/.test(g.why) && !praise.test(g.why), `${where}: a sound read before anything the key studied is ${cap} at best: ${g.play} ${g.why}`);
    }
  }
});

// The key with the moment it studies past read `i`'s window for the grade
// only (oracle.js `later`): a hitch after the read's moment, worth `share`
// of the answer's value, picked `int`.
function withLater(key, i, share, int = 0, gap = 0.42) {
  const reads = key.reads.slice();
  reads[i] = { ...reads[i], later: { t: reads[i].idealT + gap, value: share * key.reads[0].value, int, open: 0.5, beat: "later" } };
  return { ...key, reads };
}

test("play grades: the late side. A read with no later beat keeps its worth for 0.3 s past its window unless the moment the key studied there says the throw has gone; then it takes that moment's minus from the window's end. Nothing rises, and nothing in a window changes", async () => {
  const m = await load();
  const snaps = laddered(m, 2);
  assert.ok(snaps.length >= 1);
  for (const { game, sc, an } of snaps) {
    const a = an.reads[0];
    const where = `${sc.concept} vs ${sc.coverage}`;
    const w = m.knobs.KNOBS.rhythmWidth;
    const graded = (analysis, t, id = a.id, knobs = {}) => {
      const s = pressRead(m, game, sc, analysis, id, t);
      s.knobs = { ...s.knobs, ...knobs };
      return { g: m.grading.gradeSnap(s), s };
    };
    const grade = (...args) => graded(...args).g;
    const plain = keyWith(an, null);
    const stillThere = withLater(plain, 0, 0.9);
    const gone = withLater(plain, 0, 0.1);
    const presses = [-0.3, 0, w - 0.02, w + 0.05, w + 0.1, w + 0.2, w + 0.27, w + 0.35, 0.42, 0.42 + w - 0.02, 0.42 + w + 0.05, w + 0.9];

    // Today's rule, which a sound later moment leaves exactly as it is: no wider window, nothing raised.
    for (const d of presses) {
      const [was, now] = [grade(plain, a.idealT + d), grade(stillThere, a.idealT + d)];
      assert.deepEqual([now.play, now.why, now.release, now.checks.verdict], [was.play, was.why, was.release, was.checks.verdict], `${where}: a sound later moment changes nothing ${d} from the read's moment`);
    }
    const hair = grade(stillThere, a.idealT + w + 0.1);
    assert.deepEqual([hair.play, hair.release, hair.checks.verdict], [1, "Right read, a hair late.", "late"]);
    // The worth ends where it does today, 0.3 s past the window: the later moment is no beat to be praised on, and its own window widens nothing.
    assert.deepEqual([grade(stillThere, a.idealT + w + 0.35).play, grade(stillThere, a.idealT + 0.42 + w - 0.02).play], [-0.5, -0.5]);
    assert.ok(!/it was there too/.test(grade(stillThere, a.idealT + 0.42).why + grade(stillThere, a.idealT + 0.42).release));

    // Unsound there, the throw has gone: its minus from the window's end to that moment's own window, then late as today.
    for (const d of presses) {
      const [was, now] = [grade(plain, a.idealT + d), grade(gone, a.idealT + d)];
      assert.ok(now.play <= was.play, `${where}: nothing rises (${d}: ${was.play} to ${now.play})`);
      if (d <= w) assert.deepEqual([now.play, now.why, now.release], [was.play, was.why, was.release], `${where}: nothing thrown in the window changes (${d})`);
      else if (d <= 0.42 + w) {
        assert.equal(now.play, -0.5, `${where}: gone ${d} from his moment: ${now.why}`);
        assert.ok(/^Late: by then /.test(now.why), now.why);
        assert.deepEqual([now.checks.verdict, now.release], ["lateGone", "Right man, late."]);
        assert.ok(!now.notes.some((n) => /^Late: his moment was|^Rhythm:|Right read/.test(n)), `one verdict on the timing: ${now.notes.join(" / ")}`);
      } else assert.deepEqual([now.play, now.checks.verdict], [was.play, "late"], `${where}: past that moment's window it is late, as today`);
    }
    // The grade is the read's: caught anyway, it stands and the note says so.
    {
      const { s } = graded(gone, a.idealT + w + 0.1);
      s.result = { kind: "complete", yards: 22, t: s.result.t };
      const caught = m.grading.gradeSnap(s);
      assert.equal(caught.play, -0.5);
      assert.ok(/^Late: by then .* was closing on him\. He got away with it; throw it on the beat\.$/.test(caught.why), caught.why);
    }
    // A later moment the key's throws are picked on is a danger play, by the cutoffs every studied beat has.
    for (const [int, play] of [[0.32, -0.5], [0.45, -1], [0.65, -1.5]]) {
      const g = grade(withLater(plain, 0, 0.9, int), a.idealT + w + 0.1);
      assert.equal(g.play, play, `${where}: a later moment picked ${int}: ${g.why}`);
      if (play <= -1) assert.ok(new RegExp(`^Late: ${Math.round(int * 100)}% of throws on that beat are picked\\.( He got away with it\\.)? A danger play\\.$`).test(g.why), g.why);
    }

    // Which reads it counts for (knobs.laterStudy). By default a read worth a plus: a read worth 0 keeps its 0 a hair late.
    const flat = { ...plain, reads: [{ ...plain.reads[0], air: flatAir(), window: 3 }, ...plain.reads.slice(1)] };
    assert.equal(grade(flat, a.idealT).answerWorth, 0);
    const flatGone = withLater(flat, 0, 0.1);
    assert.equal(grade(flatGone, a.idealT + w + 0.1).play, 0, `${where}: worth 0, a hair late, stays 0`);
    assert.equal(grade(flatGone, a.idealT + w + 0.1).release, "Right read, a hair late.");
    assert.equal(grade(flatGone, a.idealT + w + 0.1, a.id, { laterStudy: "all" }).play, -0.5, "with every read counted it takes the minus");
    assert.equal(grade(gone, a.idealT + w + 0.1, a.id, { laterStudy: "all" }).play, -0.5);
    assert.equal(grade(gone, a.idealT + w + 0.1, a.id, { laterStudy: "none" }).play, 1, "switched off, today's rule");
    assert.equal(grade(gone, a.idealT + w + 0.1, a.id, { laterStudy: "plus" }).play, -0.5);

    // Beside an earlier other beat: the early side is what it was, and the late side reads the later moment.
    const both = withLater(keyWith(an, -0.42, 0.1), 0, 0.1);
    assert.deepEqual([grade(both, a.idealT - 0.42).play, grade(both, a.idealT - 0.38).play, grade(both, a.idealT).play], [-0.5, 0, 1]);
    assert.deepEqual([grade(both, a.idealT + w + 0.1).play, grade(both, a.idealT + w + 0.1).checks.verdict], [-0.5, "lateGone"]);
    assert.equal(grade(withLater(keyWith(an, -0.42, 0.1), 0, 0.9), a.idealT + w + 0.1).play, 1);
    // A read that has a later beat of its own is judged there, not at the grade-only moment.
    const ownLater = withLater(keyWith(an, 0.42, 0.9), 0, 0.1);
    assert.deepEqual([grade(ownLater, a.idealT + 0.42).play, grade(ownLater, a.idealT + 0.42).checks.verdict], [1, "lateBeatSound"]);

    // A sound read is held to the same: worth a plus and gone, the minus, naming him; and it counts as a plus only if the answer's worth lets it be one.
    const b = an.reads[1];
    const soundGone = withLater(keyWithSound(an, null), 1, 0.1);
    const sg = grade(soundGone, b.idealT + w + 0.1, b.id);
    assert.equal(sg.play, -0.5, `${where}: the sound read, gone: ${sg.why}`);
    assert.ok(/^Late to \S+: by then /.test(sg.why), sg.why);
    assert.equal(grade(withLater(keyWithSound(an, null), 1, 0.9), b.idealT + w + 0.1, b.id).play, grade(keyWithSound(an, null), b.idealT + w + 0.1, b.id).play);
    const capped = { ...soundGone, reads: [{ ...soundGone.reads[0], air: flatAir(), window: 3 }, ...soundGone.reads.slice(1)] };
    assert.equal(grade(capped, b.idealT + w + 0.1, b.id).play, 0, "a sound read capped at an answer worth 0 is worth 0: today's rule");
    // A drop is "nothing more you could do" only on a throw the card hasn't marked down: the answer late and gone is
    // marked down, a sound read on its beat is not.
    const dropOf = (analysis, t, id) => {
      const s = pressRead(m, game, sc, analysis, id, t);
      s.result = { kind: "incomplete", why: "dropped", yards: 0, t: s.result.t };
      return m.grading.gradeSnap(s);
    };
    const lateDrop = dropOf(withLater(keyWith(an, null), 0, 0.1), a.idealT + w + 0.1, a.id);
    assert.ok(lateDrop.play < 0 && /^Late: by then /.test(lateDrop.why), `${where}: ${lateDrop.play} ${lateDrop.why}`);
    assert.equal(lateDrop.notes[0], "Dropped. Catchable ball.", `${where}: late, marked down, and dropped`);
    const soundDrop = dropOf(keyWithSound(an, null), b.idealT, b.id);
    assert.ok(soundDrop.play >= 0, `${where}: ${soundDrop.play} ${soundDrop.why}`);
    assert.equal(soundDrop.notes[0], "Dropped. Catchable ball; nothing more you could do.", `${where}: a sound read on its beat, dropped`);
  }
});

test("play grades: a throw marked down says how it fares. Beside \"Z was the better read\", and beside an early or late beat when the ball was caught, the card gives the key's own numbers, the ones Every throw shows", async () => {
  const m = await load();
  const snaps = laddered(m, 2);
  assert.ok(snaps.length >= 1);
  const pct = (v) => `${Math.round(v * 100)}%`;
  let tables = 0;
  for (const { game, sc, an } of snaps) {
    const [a, b] = an.reads;
    const where = `${sc.concept} vs ${sc.coverage}`;
    const w = m.knobs.KNOBS.rhythmWidth;
    const play = (analysis, id, t, result) => {
      const s = pressRead(m, game, sc, analysis, id, t);
      if (result) s.result = { ...result, t: s.result.t };
      return { s, g: m.grading.gradeSnap(s) };
    };
    const A = play(an, a.id, a.idealT).s.byId[a.id].label;
    const routes = await sim("routes.js");
    const route = routes.ROUTES[b.route].name.toLowerCase() === "corner" ? "corner route" : routes.ROUTES[b.route].name.toLowerCase();
    // The second read made clearly worse, with the numbers the key carries for it.
    const worse = (over) => {
      const base = keyWith(an, null);
      return { ...base, reads: [{ ...base.reads[0], comp: 0.875, succ: 0.75, conv: 0.75, ypa: 21.6 }, { ...b, grade: "C", int: 0, ypa: 6.4, other: undefined, later: undefined, ...over }, ...base.reads.slice(2)] };
    };
    const caught = { kind: "complete", yards: 38 };
    const dropped = { kind: "incomplete", why: "dropped", yards: 0 };

    // Caught less often than the answer: said with both numbers, whether or not this one was caught. No grade moves.
    for (const result of [caught, dropped]) {
      const { g } = play(worse({ comp: 0.25, succ: 0.25 }), b.id, b.idealT, result);
      assert.equal(g.play, -0.5, where);
      // A drop on a throw the card marks down is stated, not excused.
      if (result === dropped) assert.equal(g.notes[0], "Dropped. Catchable ball.", where);
      assert.equal(g.why, `${A} was the better read: caught 88% of the time, against 25% for the ${route}.`, where);
      // The same numbers the card's Every throw table prints for the two men.
      // (The table is left off a snap with motion; where it shows, it agrees.)
      if (g.everyThrow) {
        const rows = Object.fromEntries(g.everyThrow.map((r) => [r.id, r]));
        assert.deepEqual([pct(rows[a.id].comp), pct(rows[b.id].comp)], ["88%", "25%"]);
        tables++;
      }
    }
    // Caught as often but a success less often (a checkdown): the success column is the telling one.
    assert.equal(play(worse({ comp: 1, succ: 0.125 }), b.id, b.idealT, caught).g.why, `${A} was the better read: a success 75% of the time, against 13% for the ${route}.`);
    // The wider gap is the one said.
    assert.equal(play(worse({ comp: 0.75, succ: 0.25 }), b.id, b.idealT, caught).g.why, `${A} was the better read: a success 75% of the time, against 25% for the ${route}.`);
    // Clearly worse by its picks: the picks are the reason.
    assert.equal(play(worse({ comp: 0.5, succ: 0.5, int: 0.375 }), b.id, b.idealT, caught).g.why, `${A} was the better read: the ${route} is picked 38% of the time.`);
    // Neither rate favors the answer (worse by its yards alone): the yards a throw are the reason, as the table's Yards column has them.
    {
      const { g } = play(worse({ comp: 1, succ: 0.875 }), b.id, b.idealT, caught);
      assert.equal(g.play, -0.5, where);
      assert.equal(g.why, `${A} was the better read: 22 yards a throw, against 6 for the ${route}.`);
      if (g.everyThrow) {
        const rows = Object.fromEntries(g.everyThrow.map((r) => [r.id, r]));
        assert.deepEqual([Math.round(rows[a.id].ypa), Math.round(rows[b.id].ypa)], [22, 6]);
      }
    }
    // A rate that favors the answer is still the one said, whatever the yards.
    assert.equal(play(worse({ comp: 0.75, succ: 0.75, ypa: 2 }), b.id, b.idealT, caught).g.why, `${A} was the better read: caught 88% of the time, against 75% for the ${route}.`);
    // Level on the rates and within a yard or so: the yards don't tell, so its picks do if it has them, and otherwise no number is given.
    assert.equal(play(worse({ comp: 1, succ: 0.875, ypa: 20.7 }), b.id, b.idealT, caught).g.why, `${A} was the better read.`);
    assert.equal(play(worse({ comp: 1, succ: 0.875, ypa: 21.4, int: 0.25 }), b.id, b.idealT, caught).g.why, `${A} was the better read: the ${route} is picked 25% of the time.`);
    assert.equal(play(worse({ comp: 1, succ: 0.875, ypa: 19.4 }), b.id, b.idealT, caught).g.why, `${A} was the better read: 22 yards a throw, against 19 for the ${route}.`, "two yards apart is said");
    // Late on top of it, the reason still carries the numbers. (Pressed at the latest moment laddered() knows
    // gets out, with his moment set back in the key so that the press is half a second past the window.)
    assert.equal(play(worse({ comp: 0.25, succ: 0.25, idealT: b.idealT + 0.45 - (w + 0.5) }), b.id, b.idealT + 0.45, caught).g.why, `Late. ${A} was the better read: caught 88% of the time, against 25% for the ${route}.`);

    // An unsound beat, early or late, and the ball caught: how a throw there fares beside his own beat.
    const beat = (gap, over) => {
      const base = keyWith(an, gap, 0.1);
      return { ...base, reads: [{ ...base.reads[0], comp: 0.875, succ: 0.75, other: { ...base.reads[0].other, ...over } }, ...base.reads.slice(1)] };
    };
    const late = play(beat(0.42, { comp: 0.125, succ: 0.125 }), a.id, a.idealT + 0.42, caught).g;
    assert.equal(late.play, -0.5);
    assert.match(late.why, /^Late: by then [A-Za-z ]+ was closing on him\. A throw there is caught 13% of the time, against 88% on his beat\. He got away with it; throw it on the beat\.$/, late.why);
    const early = play(beat(-0.42, { comp: 0.5, succ: 0.125 }), a.id, a.idealT - 0.42, caught).g;
    assert.equal(early.play, -0.5);
    assert.match(early.why, /^Early: he hadn't cleared [A-Za-z ]+ yet\. A throw there is a success 13% of the time, against 75% on his beat\. He got away with it; wait a beat\.$/, early.why);
    // Level on the rates there, the yards a throw are what the beat costs.
    const short = play({ ...beat(0.42, { comp: 0.875, succ: 0.75, ypa: 5.2 }), reads: [{ ...beat(0.42, { comp: 0.875, succ: 0.75, ypa: 5.2 }).reads[0], ypa: 14.4 }, ...beat(0.42, {}).reads.slice(1)] }, a.id, a.idealT + 0.42, caught).g;
    assert.equal(short.play, -0.5);
    assert.match(short.why, /^Late: by then [A-Za-z ]+ was closing on him\. A throw there gains 5 yards, against 14 on his beat\. He got away with it; throw it on the beat\.$/, short.why);
    // Not caught, the line is the one it was: the minus needs no explaining.
    assert.match(play(beat(0.42, { comp: 0.125, succ: 0.125 }), a.id, a.idealT + 0.42, { kind: "incomplete", why: "broken up", yards: 0 }).g.why, /^Late: by then [A-Za-z ]+ had got to him\. Throw it on the beat\.$/);
    // The moment the key studies past the window for the grade only carries its numbers the same way.
    const gone = withLater({ ...keyWith(an, null), reads: [{ ...keyWith(an, null).reads[0], comp: 0.875, succ: 0.75 }, ...an.reads.slice(1)] }, 0, 0.1);
    gone.reads[0].later = { ...gone.reads[0].later, comp: 0.25, succ: 0.25 };
    assert.match(play(gone, a.id, a.idealT + w + 0.1, caught).g.why, /^Late: by then [A-Za-z ]+ was closing on him\. A throw there is caught 25% of the time, against 88% on his beat\. He got away with it; throw it on the beat\.$/);
    // Where the key has no number for the beat, nothing is added.
    assert.match(play(keyWith(an, 0.42, 0.1), a.id, a.idealT + 0.42, caught).g.why, /was closing on him\. He got away with it; throw it on the beat\.$/);
  }
  assert.ok(tables >= 1, "the line was checked against a card's Every throw table");
});

test("the card's Every throw table shows the yards a throw gains, in whole yards as the line says them, in seven columns", () => {
  const panels = require("node:fs").readFileSync(path.join(__dirname, "..", "qb", "js", "ui", "panels.js"), "utf8");
  assert.ok(panels.includes('["", "Catch", "Success", "Yards", "Pick", "When", ""]'), "the columns");
  assert.ok(panels.includes("Math.round(r.ypa)"), "whole yards, the rounding the line uses");
});

test("play grades: one verdict on timing a card. The rhythm line shows only when the read's own beat note has nothing to say", async () => {
  const m = await load();
  const beatSaid = /^(Early|Late|A beat early|A beat late|Between the beats|Thrown before)/;
  let rhythm = 0;
  let spoke = 0;
  // McCarthy's Dailies, as many as it takes to see both kinds of card.
  for (let day = 11; day <= 24 && (rhythm < 3 || spoke < 20); day++) {
    const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey: `2026-12-${day}`, playbook: "mccarthy" });
    for (const sc of game.scenarios) {
      const an = sc.analysis;
      const a = an && an.reads[0];
      if (!a || an.calls) continue;
      for (const key of [keyWith(an, null), keyWith(an, -0.42, 0.1), keyWith(an, -0.42, 0.9), keyWith(an, 0.42, 0.1), keyWith(an, 0.42, 0.9)]) {
        for (const d of [-1, -0.6, -0.42, -0.38, -0.3, -0.2, -0.1, 0, 0.1, 0.42, 0.6]) {
          if (a.idealT + d < 0.05) continue;
          const s = pressRead(m, game, sc, key, a.id, a.idealT + d);
          if (!s.throwInfo || s.throwInfo.targetId !== a.id || (s.setup.scramble && s.scramble)) continue;
          const g = m.grading.gradeSnap(s);
          const line = g.notes.some((n) => /^Rhythm:/.test(n));
          const timed = beatSaid.test(g.why) || g.notes.some((n) => /^(Anticipation|Early|Late)/.test(n));
          if (line) rhythm++;
          if (timed) spoke++;
          assert.ok(!(line && timed), `${sc.concept} pressed ${d} from its moment: two verdicts on timing: ${g.why} / ${g.notes.join(" / ")}`);
          if (line) assert.equal(g.checks.verdict, "on");
        }
      }
    }
  }
  assert.ok(rhythm >= 3, `${rhythm} cards carried the rhythm line`);
  assert.ok(spoke >= 20, `${spoke} cards carried a beat note`);
});

test("film room: the word for how open a man was sits on the picture's own scale, even on the dead heat", async () => {
  const m = await load();
  const words = [[1.4, "open"], [1.0, "open"], [0.99, "even"], [0.7, "even"], [0.69, "tight"], [0.4, "tight"], [0.39, "covered"], [0, "covered"]];
  for (const [open, word] of words) assert.equal(m.grading.filmRead(open, 10).word, word, `${open}`);
});

test("answer keys: the answer and each sound read worth a plus with no later beat carry a later moment a hitch on (rd.later), for the grade only (an answer the defense takes back a hitch late is gone)", async () => {
  const m = await load();
  let studied = 0;
  let blocked = 0;
  // Answers among them whose later moment is unsound, found as the Dailies come.
  const taken = [];
  // Six Dailies at least, and more until enough later moments and one such answer have been seen.
  const dailies = [];
  for (let day = 20; day <= 26; day++) for (const book of ["shanahan", "reid"]) dailies.push([book, `2026-12-${day}`]);
  for (const [i, [book, dateKey]] of dailies.entries()) {
    if (i >= 6 && studied >= 8 && taken.length) break;
    const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook: book, terminology: "book" });
    for (const sc of game.scenarios) {
      const an = sc.analysis;
      if (!an || !an.bestId) continue;
      const field = { los: sc.los, togo: sc.togo };
      const answerWorth = m.grading.readWorth(field, an.reads[0]).value;
      for (const rd of an.reads) {
        // The grade's own test (grading.js laterMoment, knobs.laterStudy "plus"): a sound read's worth capped at the answer's.
        const wants = (rd.grade === "B" || rd.grade === "A") && !(rd.other && rd.other.t > rd.idealT) && Math.min(m.grading.readWorth(field, rd).value, answerWorth) > 0;
        const where = `${book} ${dateKey} ${sc.concept} ${rd.route}`;
        if (!rd.later && !rd.laterBlocked) {
          // (The shovel's moment is the flip: nothing later is thrown.)
          assert.ok(!wants || sc.concept === "shovel", `${where}: a sound read worth a plus with no later beat is studied a hitch on`);
          continue;
        }
        assert.ok(wants, `${where}: only the answer and sound reads worth a plus, with no later beat of their own`);
        assert.ok(!(rd.later && rd.laterBlocked), where);
        if (rd.laterBlocked) {
          blocked++;
          continue;
        }
        studied++;
        assert.ok(rd.later.t > rd.idealT && rd.later.value !== undefined && rd.later.int !== undefined, where);
        assert.ok(!rd.other || rd.other.t < rd.idealT, `${where}: never moved into rd.other`);
        if (rd === an.reads[0] && rd.later.value < BEAT_CUT * rd.value && !an.calls && !an.inMotion) taken.push({ game, sc, where });
      }
      // Never an answer: the key leads with the read it chose on its beats.
      assert.equal(an.reads[0].id, an.bestId);
    }
  }
  assert.ok(studied >= 8, `${studied} later moments studied, ${blocked} sacked first`);
  // An answer on its beat that the defense has taken back a hitch later: pressed a hair late, the throw has gone.
  // (The first such answer whose late press gets out on the key's own route.)
  const w = m.knobs.KNOBS.rhythmWidth;
  let found = null;
  for (const c of taken) {
    const rd = c.sc.analysis.reads[0];
    const s = playAnswer(m, m.game.snapSetup(c.game, c.sc), { id: rd.id, idealT: rd.idealT + w + 0.1 }, 12, c.sc.analysis);
    if (s.throwInfo && s.throwInfo.targetId === rd.id && s.analysis === c.sc.analysis && (!rd.route || s.byId[rd.id].route.key === rd.route)) {
      found = { ...c, rd, s };
      break;
    }
  }
  assert.ok(found, `no answer gone a hitch late among ${studied} later moments (${taken.length} unsound)`);
  const { game, sc, where, rd, s } = found;
  const g = m.grading.gradeSnap(s);
  assert.equal(g.checks.verdict, "lateGone", `${where}: a hitch late it is worth ${rd.later.value.toFixed(2)} against ${rd.value.toFixed(2)}: ${g.why}`);
  assert.ok(g.play <= -0.5, `${where}: ${g.play} ${g.why}`);
  // Without that moment the same press keeps the answer's worth.
  const bare = { ...sc.analysis, reads: [{ ...rd, later: undefined }, ...sc.analysis.reads.slice(1)] };
  const was = m.grading.gradeSnap({ ...s, analysis: bare });
  assert.deepEqual([was.checks.verdict, was.play], ["late", g.answerWorth], `${where}: ${was.why}`);
  // knobs.laterStudy "none": nothing later is studied.
  const none = m.oracle.analyzeSnap({ ...m.game.snapSetup(game, sc), knobs: { ...m.knobs.KNOBS, laterStudy: "none" } }, { variants: 8 });
  assert.ok(none.reads.every((r) => !r.later && !r.laterBlocked));
});

test("film room: the card's word goes by how far downfield the man is, so a word means about the same chance of a catch on any throw; the bar fills a quarter for each word", async () => {
  const m = await load();
  const [short, middle, deep] = m.grading.FILM_BANDS;
  assert.ok(short.under < middle.under && deep.under === Infinity);
  // Each band's cuts fall in order inside the scale, with room for every word.
  for (const { cuts } of m.grading.FILM_BANDS) assert.ok(cuts[0] < 1.4 && cuts[0] > cuts[1] && cuts[1] > cuts[2] && cuts[2] > 0, cuts.join(", "));
  const cases = [[2, 1.4, "open"], [40, 0, "covered"]];
  for (const [band, depths] of [[short, [-3, 2, short.under - 0.1]], [middle, [short.under, 12, middle.under - 0.1]], [deep, [middle.under, 25, 40]]]) {
    for (const depth of depths) band.cuts.forEach((cut, i) => cases.push([depth, cut, m.grading.FILM_WORDS[i]], [depth, cut - 0.01, m.grading.FILM_WORDS[i + 1]]));
  }
  for (const [depth, open, word] of cases) assert.equal(m.grading.filmRead(open, depth).word, word, `${open} at ${depth} yards`);
  // The bar: a quarter a word, full at the top of the scale, empty at the bottom, and never falling as he gets more open.
  for (const depth of [2, 12, 25]) {
    assert.equal(m.grading.filmRead(1.4, depth).fill, 1);
    assert.equal(m.grading.filmRead(0, depth).fill, 0);
    let last = -1;
    for (let o = 0; o <= 1.4001; o += 0.01) {
      const r = m.grading.filmRead(o, depth);
      assert.ok(r.fill >= last - 1e-9, `${depth} yards, ${o.toFixed(2)}`);
      // (Away from a cut itself, where the step's rounding can fall either side.)
      const q = r.fill * 4;
      if (Math.abs(q - Math.round(q)) > 1e-6) assert.equal(m.grading.FILM_WORDS[3 - Math.min(3, Math.floor(q))], r.word, `the bar's quarter is the word's: ${depth} yards, ${o.toFixed(2)}`);
      last = r.fill;
    }
  }
  // A man whose depth isn't known reads by the middle band.
  const [o, e, t] = middle.cuts;
  assert.deepEqual([t - 0.01, t, e, o].map((o) => m.grading.filmRead(o, undefined).word), ["covered", "tight", "even", "open"]);
});

test("film room: the man thrown to is named from the key's own catch rate for that throw (open only when the picture at the release says so too, or the key caught all 8), and held to the card's verdict (never covered beside a plus, never open beside a throw a defender had)", async () => {
  const m = await load();
  const snaps = laddered(m, 2);
  assert.ok(snaps.length >= 1);
  for (const { game, sc, an } of snaps) {
    const [a, b] = an.reads;
    const where = `${sc.concept} vs ${sc.coverage}`;
    const w = m.knobs.KNOBS.rhythmWidth;
    // (`picture`: where the picture at the release has the man thrown to, on its scale.)
    const card = (analysis, id, t, picture = null, result = null) => {
      const s = pressRead(m, game, sc, analysis, id, t);
      if (picture !== null) s.throwInfo.readSnapshot.find((x) => x.id === id).open = picture;
      if (result) s.result = { ...result, t: s.result.t };
      const g = m.grading.gradeSnap(s);
      return { s, g, thrown: g.film.find((r) => r.thrown), others: g.film.filter((r) => !r.thrown) };
    };
    const withComp = (comp, over = {}) => {
      const base = keyWith(an, null);
      return { ...base, reads: [{ ...base.reads[0], comp, ...over }, ...base.reads.slice(1)] };
    };
    // On his beat: the word is the key's rate for that throw, the "Every throw" column.
    for (const [comp, word] of [[1, "open"], [0.875, "open"], [0.75, "open"], [0.625, "even"], [0.5, "even"], [0.375, "tight"]]) {
      const c = card(withComp(comp), a.id, a.idealT, 1.4);
      assert.equal(c.g.play, 1);
      assert.equal(c.thrown.word, word, `${where}: caught ${comp} of the time, open in the picture`);
      assert.equal(c.thrown.id, a.id);
    }
    // "Open" takes both: 6 or 7 of 8 with the picture at less than open is "even"; all 8 is "open" whatever the picture says.
    const [openCut, evenCut] = m.grading.FILM_BANDS.find((x) => card(withComp(1), a.id, a.idealT).s.throwInfo.readSnapshot.find((r) => r.id === a.id).depth < x.under).cuts;
    const under = (openCut + evenCut) / 2;
    for (const [comp, picture, word] of [[0.875, under, "even"], [0.875, 0, "even"], [0.75, evenCut / 2, "even"], [1, under, "open"], [1, 0, "open"], [0.625, 0, "even"], [0.375, 1.4, "tight"], [0.375, 0, "tight"]]) {
      const c = card(withComp(comp), a.id, a.idealT, picture);
      assert.deepEqual([c.g.play, c.thrown.word], [1, word], `${where}: caught ${comp} of the time, ${picture} in the picture`);
    }
    // The word never follows the ball: the same throw reads the same caught, dropped or broken up, and the grade with it.
    for (const [comp, picture] of [[0.875, 1.4], [0.875, under]]) {
      const said = [{ kind: "complete", yards: 20 }, { kind: "incomplete", why: "broken up", yards: 0 }, { kind: "incomplete", why: "contested", yards: 0 }, { kind: "incomplete", why: "dropped", yards: 0 }].map((result) => { const c = card(withComp(comp), a.id, a.idealT, picture, result); return `${c.g.play} ${c.thrown.word}`; });
      assert.equal(new Set(said).size, 1, `${where}: ${said.join(", ")}`);
    }
    // A plus is never beside "covered": an answer the key itself catches one time in four reads tight.
    const poor = card(withComp(0.25), a.id, a.idealT);
    assert.equal(card(withComp(0.25), a.id, a.idealT, 0).thrown.word, "tight", where);
    assert.deepEqual([poor.g.play > 0, poor.thrown.word], [true, "tight"], where);
    // The other men are the picture at the release, by their depth.
    const full = card(withComp(0.875), a.id, a.idealT);
    assert.ok(full.others.length >= 1);
    for (const r of full.others) {
      const snap = full.s.throwInfo.readSnapshot.find((x) => x.id === r.id);
      assert.deepEqual([r.word, r.fill], [m.grading.filmRead(snap.open, snap.depth).word, m.grading.filmRead(snap.open, snap.depth).fill], `${where}: ${r.label}`);
    }
    assert.equal(full.g.film.filter((r) => r.thrown).length, 1);
    // A clearly worse read is named by its own rate: the word and the "better read" line tell one story.
    const worse = { ...withComp(0.875), reads: [{ ...withComp(0.875).reads[0], succ: 0.75 }, { ...b, grade: "C", int: 0, comp: 0.25, succ: 0.25, other: undefined, later: undefined }, ...an.reads.slice(2)] };
    const cw = card(worse, b.id, b.idealT);
    assert.deepEqual([cw.g.play, cw.thrown.word], [-0.5, "covered"], `${where}: ${cw.g.why}`);
    assert.match(cw.g.why, /against 25% for the /);
    // An unsound beat: the card says a defender had him, so he isn't "open" even where the key's throws there are caught.
    const lateKey = keyWith(an, 0.42, 0.1);
    lateKey.reads[0] = { ...lateKey.reads[0], comp: 0.875, other: { ...lateKey.reads[0].other, comp: 0.9 } };
    const late = card(lateKey, a.id, a.idealT + 0.42);
    assert.deepEqual([late.g.play, late.thrown.word], [-0.5, "even"], `${where}: ${late.g.why}`);
    lateKey.reads[0].other.comp = 0.2;
    assert.equal(card(lateKey, a.id, a.idealT + 0.42).thrown.word, "covered");
    // Where the key studied nothing (far too early), the picture names him like any other man.
    const early = card(withComp(0.875), a.id, a.idealT - 1);
    const es = early.s.throwInfo.readSnapshot.find((x) => x.id === a.id);
    if (early.g.play > -1) assert.equal(early.thrown.word, m.grading.filmRead(es.open, es.depth).word, where);
    // A danger play is never beside "open".
    const picked = pressRead(m, game, sc, withComp(0.875), a.id, a.idealT - 1);
    picked.result = { kind: "int", yards: 0, t: picked.result.t };
    picked.throwInfo.readSnapshot.find((x) => x.id === a.id).open = 1.4;
    const pg = m.grading.gradeSnap(picked);
    assert.ok(pg.play <= -1 && pg.film.find((r) => r.thrown).word !== "open", `${pg.play} ${pg.film.find((r) => r.thrown).word}`);
  }
  // And over real Dailies, every read thrown at its moment and 0.3 s either side: the two never disagree.
  let cards = 0;
  for (let day = 13; day <= 14; day++) {
    for (const book of ["reid"]) {
      const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey: `2026-12-${day}`, playbook: book });
      for (const sc of game.scenarios) {
        if (!sc.analysis) continue;
        for (const rd of sc.analysis.reads) for (const off of [-0.3, 0, 0.3]) {
          if (rd.idealT + off < 0.3) continue;
          const s = pressRead(m, game, sc, sc.analysis, rd.id, rd.idealT + off);
          if (!s.throwInfo || s.throwInfo.targetId !== rd.id) continue;
          const g = m.grading.gradeSnap(s);
          const t = g.film && g.film.find((r) => r.thrown);
          if (!t) continue;
          cards++;
          assert.ok(!(g.play > 0 && t.word === "covered"), `${book} Dec ${day} ${sc.concept}: covered beside ${g.play}`);
          assert.ok(!((g.checks.beatMinus || g.play <= -1) && t.word === "open"), `${book} Dec ${day} ${sc.concept}: open beside ${g.play} ${g.why}`);
          const snap = s.throwInfo.readSnapshot.find((x) => x.id === rd.id);
          if (t.word === "open" && typeof g.checks.thrownCatch === "number" && g.checks.thrownCatch < 1) assert.equal(m.grading.filmRead(snap.open, snap.depth).word, "open", `${book} Dec ${day} ${sc.concept}: open on ${g.checks.thrownCatch} with the picture at ${snap.open.toFixed(2)}`);
        }
      }
    }
  }
  assert.ok(cards >= 20, `${cards} cards`);
});

// A Daily, built once a shard for the tests below that only read it (a
// Daily's draw is the dearest thing they do).
const DAILIES = new Map();
function dailyOf(m, book, dateKey) {
  const id = `${book} ${dateKey}`;
  if (!DAILIES.has(id)) DAILIES.set(id, m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook: book }));
  return DAILIES.get(id);
}

// A Daily snap with calls at the line, keyed under them as the page keys it
// (snap-flow.js keyUnderCalls): the snap's own key when the calls change
// nothing, else a key made under them; then the count at 12 and a throw to
// `pick(s)` ({ id, t }; default: the answer of the key in force at its moment).
function playUnderCalls(m, game, sc, cmds, pick = null) {
  const su = m.game.snapSetup(game, sc);
  const s = m.engine.createSnap({ ...su, playClock: 20 });
  s.analysis = sc.analysis;
  m.engine.command(s, { type: "set" });
  for (const cmd of cmds) m.engine.command(s, typeof cmd === "function" ? cmd(s) : cmd);
  const made = s.callsMade.map((c) => ({ ...c }));
  if (made.length) {
    s.calledKey = sc.analysis;
    s.analysis = m.oracle.callsChangePlay(su, made) ? m.oracle.analyzeSnap({ ...su, callsMade: made }, { variants: 8 }) : sc.analysis;
    s.keyCalls = made;
    s.keyUnderCalls = s.analysis !== sc.analysis;
  }
  while (s.phase === "presnap" && s.playClock > 12) m.engine.step(s);
  for (let i = 0; i < 600 && s.phase === "presnap" && !m.engine.readyToSnap(s); i++) m.engine.step(s);
  for (let h = 0; h < s.snapCount && s.phase === "presnap"; h++) {
    m.engine.command(s, { type: "hut" });
    for (let i = 0; i < 9 && s.phase === "presnap"; i++) m.engine.step(s);
  }
  if (s.phase === "presnap") m.engine.command(s, { type: "snap" });
  const want = pick ? pick(s) : s.analysis && s.analysis.reads[0] ? { id: s.analysis.reads[0].id, t: s.analysis.reads[0].idealT } : null;
  let thrown = false;
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
    if (want && !thrown && s.phase === "live" && s.t >= want.t) thrown = m.engine.command(s, { type: "throw", id: want.id, throwType: m.engine.autoThrowType(s, s.byId[want.id]) });
    m.engine.step(s);
  }
  return s;
}

test("the answer box under his calls at the line: it names the calls the key was made under, and says what the snap as called was worth where that differs; a call that changes nothing leaves the box as it was", async () => {
  const m = await load();
  const seen = { better: 0, worse: 0, level: 0 };
  for (let day = 13; day <= 20 && !(seen.better && seen.worse); day++) {
    const game = dailyOf(m, "mcvay", `2026-12-${day}`);
    for (const sc of game.scenarios) {
      if (!sc.analysis || !sc.analysis.reads.length) continue;
      const where = `Dec ${day} ${sc.concept} vs ${sc.coverage}`;
      const plain = m.grading.gradeSnap(playUnderCalls(m, game, sc, []));
      assert.deepEqual([plain.best.under, plain.best.called], [undefined, undefined], `${where}: as called, the box is the answer's alone`);
      // A hot route to the route the man already runs: the snap's own key, and the box says nothing of it.
      const sameRoute = playUnderCalls(m, game, sc, [(s) => ({ type: "hotRoute", id: s.reads[0].id, route: s.byId[s.reads[0].id].routeKey })]);
      assert.equal(sameRoute.analysis, sc.analysis);
      const sr = m.grading.gradeSnap(sameRoute);
      assert.deepEqual([sr.best.under, sr.best.called, sr.play, sr.why], [undefined, undefined, plain.play, plain.why], where);
      // The kill: a key under it.
      const s = playUnderCalls(m, game, sc, [{ type: "kill" }]);
      if (!s.analysis.reads.length) continue;
      const g = m.grading.gradeSnap(s);
      assert.equal(g.best.under, "after the kill", where);
      assert.ok(g.best.simulated && m.engine.keyFits(s), `${where}: graded by the key under the kill`);
      // (A kill to a play with no good answer has its own box: the test after the next.)
      if (g.best.none) continue;
      const [was, now] = [m.grading.readWorth(s, sc.analysis.reads[0]).value, g.best.second ? Math.max(g.answerWorth, g.best.second.worth) : g.answerWorth];
      if (was > now) {
        seen.better++;
        assert.match(g.best.called, new RegExp(`^As called (it was|the answer was \\S+ on the [a-z ()]+,) worth ${m.grading.playText(was).replace("+", "\\+")}\\.$`), `${where}: ${g.best.called}`);
        assert.equal(g.ceiling, was, `${where}: the most it could grade is the better of the two`);
      } else if (was < now) {
        seen.worse++;
        assert.equal(g.best.called, `As called the answer was worth ${m.grading.playText(was)}.`, where);
        assert.equal(g.ceiling, now, where);
      } else {
        seen.level++;
        assert.equal(g.best.called, undefined, `${where}: worth the same either way, nothing to add`);
      }
      assert.ok(g.play <= g.ceiling, `${where}: ${g.play} against ${g.ceiling}`);
      assert.equal(g.checks.presnap, 0, "no half point for the call");
    }
  }
  assert.ok(seen.better >= 1 && seen.worse >= 1, `a kill that cost and one that bought: ${JSON.stringify(seen)}`);
});

test("the answer box names each kind of call: max protect, a man kept in, a hot route, an audible; a hard count that leaves the same answer isn't named", async () => {
  const m = await load();
  const game = dailyOf(m, "johnson", "2026-12-14");
  const back = (s) => s.offense.find((p) => (p.pos === "RB" || p.pos === "TE" || p.pos === "FB") && p.routeKey !== "block");
  const sc = game.scenarios.find((x) => x.analysis && x.analysis.reads.length && back(m.engine.createSnap(m.game.snapSetup(game, x))));
  assert.ok(sc, "a snap with a back in a route");
  const under = (cmds) => {
    const s = playUnderCalls(m, game, sc, cmds);
    return { s, g: m.grading.gradeSnap(s) };
  };
  const named = (cmds) => {
    const { s, g } = under(cmds);
    return s.analysis.reads.length ? g.best.under : null;
  };
  const probe = m.engine.createSnap(m.game.snapSetup(game, sc));
  const b = back(probe);
  const man = probe.byId[probe.reads[0].id];
  const other = ["slant", "quickOut", "fade", "hitch"].find((r) => r !== man.routeKey);
  const expect = [
    [[{ type: "maxProtect" }], "with max protect on"],
    [[{ type: "protect", id: b.id }], `with ${b.label} kept in`],
    [[{ type: "hotRoute", id: man.id, route: other }], `with ${man.label} on a hot route`],
    [[{ type: "audible", concept: probe.audibles[0] }], "after the audible"],
    [[{ type: "kill" }, { type: "maxProtect" }], "after the kill, with max protect on"],
  ];
  for (const [cmds, words] of expect) {
    const got = named(cmds);
    if (got !== null) assert.equal(got, words);
  }
  // A hard count draws from the snap's dice and gets a key of its own; with the same answer the box doesn't mention it.
  const hc = under([{ type: "hardCount" }]);
  if (hc.s.analysis.reads.length && hc.s.analysis.reads[0].id === sc.analysis.reads[0].id && hc.s.analysis.reads[0].route === sc.analysis.reads[0].route) assert.equal(hc.g.best.under, undefined);
  // The page shows both lines.
  const panels = require("node:fs").readFileSync(path.join(__dirname, "..", "qb", "js", "ui", "panels.js"), "utf8");
  assert.ok(panels.includes("g.best.under") && panels.includes("g.best.called"));
});

test("with a key, no note calls a throw right that the key calls worse: the RPO's note keeps to the pull, and a hot throw the key found clearly worse isn't praised", async () => {
  const m = await load();
  let rpo = 0;
  let hot = 0;
  const check = (game, sc, from) => {
    const an = sc.analysis;
    if (!an || an.reads.length < 2) return;
    for (const rd of an.reads) {
      const s = pressRead(m, game, sc, an, rd.id, rd.idealT);
      if (!s.throwInfo || s.throwInfo.targetId !== rd.id) continue;
      const g = m.grading.gradeSnap(s);
      const where = `${from} ${sc.concept}: ${rd.grade}`;
      const right = g.notes.find((n) => /^Right read on the RPO/.test(n));
      const pull = g.notes.find((n) => /^Right to throw on the RPO/.test(n));
      if (right || pull) {
        rpo++;
        assert.equal(!!right, rd === an.reads[0] || rd.id === an.twin, `${where}: "Right read" only for the answer: ${right || pull}`);
      }
      // Nor does a note send the ball elsewhere than the key does: with an answer in force, the RPO's note doesn't advise the give.
      assert.ok(!g.notes.some((n) => /Give the ball when he sits|Give it when he does/.test(n)), `${where}: ${g.notes.join(" / ")}`);
      const praised = g.notes.some((n) => /^Hot throw against pressure/.test(n));
      if (s.hotId === rd.id && (rd.grade === "C" || rd.grade === "T")) {
        hot++;
        assert.ok(!praised, `${where}: ${g.notes.join(" / ")}`);
      }
    }
  };
  for (let day = 13; day <= 14 && rpo < 2; day++) {
    for (const book of ["reid", "mccarthy"]) {
      const game = dailyOf(m, book, `2026-12-${day}`);
      for (const sc of game.scenarios) check(game, sc, `${book} Dec ${day}`);
    }
  }
  // Too few RPOs there on which the defender bit: Reid's RPOs drawn on their own, keyed as the Daily keys them.
  const ka = await sim("key-answer.js");
  const { createRng } = await sim("rng.js");
  const plays = (await sim("playbooks.js")).bookPackages("reid").filter((p) => m.offense.CONCEPTS[p.p1].family === "rpo" && p.p1 !== "shovel");
  const game = dailyOf(m, "reid", "2026-12-13");
  const from = game.scenarios[0];
  for (let k = 0, keyed = 0; k < 60 && keyed < 12 && rpo < 2; k++) {
    const sc = m.game.buildScenario(createRng(`rpo:${k}`), { daily: true, down: 1, togo: 10, los: 35, ballX: from.ballX, weather: from.weather, runCredibility: 0.9 }, game.knobs, { package: plays[k % plays.length], coverage: "cover3" });
    const su = m.game.snapSetup(game, sc);
    if (!m.oracle.freshSnap(su, {}, null, true).rpoBite) continue;
    keyed++;
    sc.analysis = m.oracle.analyzeSnap(su, { variants: 8 });
    if (ka.keyHasAnswer(sc.analysis)) check(game, sc, `reid drawn ${k}`);
  }
  assert.ok(rpo >= 2, `${rpo} RPO throws`);
});

// A Daily snap played with `key` put in at the line in place of its own (as the
// page puts a key made under his calls: the snap's own kept as calledKey), the
// count at 12, and a throw to `pick(s)` ({ id, t }), or thrown away with
// { away: t }.
function playWithKey(m, game, sc, key, pick) {
  const s = m.engine.createSnap({ ...m.game.snapSetup(game, sc), playClock: 20 });
  m.engine.command(s, { type: "set" });
  s.calledKey = sc.analysis;
  s.analysis = key;
  s.keyCalls = [];
  s.keyUnderCalls = key !== sc.analysis;
  while (s.phase === "presnap" && s.playClock > 12) m.engine.step(s);
  for (let i = 0; i < 600 && s.phase === "presnap" && !m.engine.readyToSnap(s); i++) m.engine.step(s);
  for (let h = 0; h < s.snapCount && s.phase === "presnap"; h++) {
    m.engine.command(s, { type: "hut" });
    for (let i = 0; i < 9 && s.phase === "presnap"; i++) m.engine.step(s);
  }
  if (s.phase === "presnap") m.engine.command(s, { type: "snap" });
  const want = pick(s);
  let thrown = false;
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
    if (!thrown && s.phase === "live" && s.t >= (want.away ?? want.t)) thrown = m.engine.command(s, want.away !== undefined ? { type: "throwAway" } : { type: "throw", id: want.id, throwType: m.engine.autoThrowType(s, s.byId[want.id]) });
    m.engine.step(s);
  }
  return s;
}
// The key with its fields changed (a copy: the snap's own key is the game's).
const keyLike = (key, change) => ({ ...key, reads: key.reads.map((r) => ({ ...r })), ...change });

test("one test says whether a key has an answer (key-answer.js): a best read, worth 0.25 or more, caught enough, not beaten. The Daily's draw holds its keys to it", async () => {
  const m = await load();
  const ka = await sim("key-answer.js");
  const read = (over = {}) => ({ id: "o_X", value: 0.6, comp: 0.625, air: 12, int: 0, ...over });
  const key = (over = {}, rd = read()) => ({ reads: [rd], bestId: rd.id, beaten: false, ...over });
  assert.equal(ka.keyHasAnswer(key()), true);
  assert.equal(ka.keyHasAnswer(null), false);
  assert.equal(ka.keyHasAnswer({ reads: [], bestId: null }), false, "no reads");
  assert.equal(ka.keyHasAnswer(key({ bestId: null })), false, "no best read");
  assert.equal(ka.keyHasAnswer(key({}, read({ value: 0.2 }))), false, "worth under 0.25");
  assert.equal(ka.keyHasAnswer(key({}, read({ comp: 0.375 }))), false, "caught under half the time");
  assert.equal(ka.keyHasAnswer(key({}, read({ comp: 0.375, air: 24 }))), true, "three in eight is enough for a deep ball");
  assert.equal(ka.keyHasAnswer(key({}, read({ comp: 0.25, air: 24 }))), false);
  assert.equal(ka.keyHasAnswer(key({ beaten: true })), false, "another read beats it");
  assert.equal(ka.keyHasAnswer(key({ beaten: true }), { atTheLine: true }), true, "a key made at the line keeps its answer when another read beats it");
  assert.equal(ka.keyHasAnswer(key({}, read({ value: 0.2 })), { atTheLine: true }), false, "but not under 0.25");
  // One definition: the oracle's and the draw's are this module's.
  assert.equal(m.oracle.caughtEnough, ka.caughtEnough);
  const src = (f) => require("node:fs").readFileSync(path.join(__dirname, "..", "qb", "js", "sim", f), "utf8");
  assert.match(src("game.js"), /import \{[^}]*\bkeyHasAnswer\b[^}]*\} from "\.\/key-answer\.js"/);
  assert.ok(!/const ANSWER_WORTH\b/.test(src("game.js")) && !/const (CAUGHT|DEEP_CAUGHT|DEEP_AIR)\b/.test(src("oracle.js")), "the thresholds live in key-answer.js alone");
  // (Every Daily key passes: the draw is tested over many dates and every book above.)
  const game = dailyOf(m, "mcvay", "2026-12-13");
  for (const sc of game.scenarios) assert.ok(ka.keyHasAnswer(sc.analysis), `McVay Dec 13 ${sc.concept}: a Daily key has an answer`);
});

test("a key made at the line with no answer: the box says so and names the best of what was left; that read on time is 0 and never a plus, a minus stays a minus, nothing is called the right read, and the best possible is the snap as called", async () => {
  const m = await load();
  let plus = 0;
  let checked = 0;
  let tagged = 0;
  for (const [book, day] of [["mcvay", 13], ["johnson", 13]]) {
    const game = dailyOf(m, book, `2026-12-${day}`);
    for (const sc of game.scenarios) {
      const an = sc.analysis;
      if (!an || !an.reads.length || an.inMotion) continue;
      const where = `${book} Dec ${day} ${sc.concept} vs ${sc.coverage}`;
      const answer = an.reads[0];
      // (Put in as its own key, the snap is graded as called.)
      const asCalled = m.grading.gradeSnap(playWithKey(m, game, sc, an, () => ({ id: answer.id, t: answer.idealT })));
      // The same key, failing one of the Daily's tests, put in at the line.
      // (Beaten isn't one of them at the line: a call can't draw again, so a key made under it keeps its answer when another read beats the first.)
      for (const [fails, key] of [["no best read", keyLike(an, { bestId: null })], ["not caught enough", (() => { const k = keyLike(an, {}); k.reads[0].comp = 0.125; return k; })()]]) {
        const s = playWithKey(m, game, sc, key, () => ({ id: answer.id, t: answer.idealT }));
        if (!s.throwInfo || s.throwInfo.targetId !== answer.id) continue;
        const g = m.grading.gradeSnap(s);
        const what = `${where} (${fails})`;
        checked++;
        if (asCalled.answerWorth > 0) plus++;
        assert.equal(g.best.none, true, what);
        assert.equal(g.best.id, answer.id, `${what}: the box names the best of what was left`);
        assert.equal(g.play, 0, `${what}: on time it is the expected play (as called ${asCalled.answerWorth})`);
        assert.equal(g.answerWorth, 0, what);
        assert.equal(g.ceiling, asCalled.answerWorth, `${what}: the best possible is the snap as called`);
        assert.match(g.best.called, new RegExp(`^As called the answer was ${s.byId[answer.id].label} on the .+, worth ${m.grading.playText(asCalled.answerWorth).replace("+", "\\+")}\\.$`), what);
        if (asCalled.answerWorth > 0) assert.match(g.why, new RegExp(`^No good answer\\. ${s.byId[answer.id].label} was the best of what was left: the expected play\\.$`), `${what}: ${g.why}`);
        assert.ok(!/^Right (read|man)/.test(g.release) && /^The best of what was left/.test(g.release), `${what}: ${g.release}`);
        assert.ok(!g.notes.some((n) => /^Right read/.test(n)), `${what}: ${g.notes.join(" / ")}`);
        assert.notEqual(g.checks.decision, "right", what);
        if (g.everyThrow) assert.ok(g.everyThrow[0].grade === "L" && !g.everyThrow.some((r) => r.grade === "B" || r.grade === "A"), `${what}: no row is tagged the answer or sound`);
        // Not caught, the note still says how it was graded, but the pages' lower third doesn't tag it "Right read" (they read gradedAsRead).
        for (const why of ["dropped", "broken up"]) {
          const miss = m.grading.gradeSnap({ ...s, result: { kind: "incomplete", why, by: null, yards: 0, t: s.result.t, timeToThrow: s.result.timeToThrow } });
          if (/^The best of what was left, on time\./.test(miss.notes[0])) tagged++;
          assert.deepEqual([miss.play, miss.gradedAsRead], [0, null], `${what}, ${why}: ${miss.notes[0]}`);
        }
      }
      // A minus stays a minus, and no other read is a plus.
      const none = (() => {
        const k = keyLike(an, {});
        k.reads[0].comp = 0.125;
        return k;
      })();
      const lateCalledSnap = playWithKey(m, game, sc, an, () => ({ id: answer.id, t: answer.idealT + 1.3 }));
      const lateCalled = m.grading.gradeSnap(lateCalledSnap);
      // (A low-risk checkdown's late charge reads its catch rate, so there the key keeps that rate and names no best read.)
      const lateNone = (await sim("read-ladder.js")).safeCheckdown(lateCalledSnap, answer) ? keyLike(an, { bestId: null }) : none;
      const late = m.grading.gradeSnap(playWithKey(m, game, sc, lateNone, () => ({ id: answer.id, t: answer.idealT + 1.3 })));
      if (lateCalled.play !== null && lateCalled.play < 0 && late.play !== null) assert.equal(late.play, lateCalled.play, `${where}: thrown 1.3 s late`);
      for (const rd of an.reads.slice(1)) {
        const s = playWithKey(m, game, sc, none, () => ({ id: rd.id, t: rd.idealT }));
        if (!s.throwInfo || s.throwInfo.targetId !== rd.id) continue;
        const [g, called] = [m.grading.gradeSnap(s), m.grading.gradeSnap(playWithKey(m, game, sc, an, () => ({ id: rd.id, t: rd.idealT })))];
        assert.equal(g.play, Math.min(called.play, 0), `${where}: ${rd.id} (${rd.grade}) as called ${called.play}`);
        assert.equal(g.release, `The best of what was left was ${s.byId[answer.id].label} at ${answer.idealT.toFixed(2)} s.`, where);
      }
      // Thrown away: with no good answer that is the expected play.
      const away = m.grading.gradeSnap(playWithKey(m, game, sc, none, () => ({ away: answer.idealT + 1.3 })));
      if (away.play !== null && /threw it away|throwing it away/i.test(away.why)) assert.deepEqual([away.play, away.why], [0, "No good answer: throwing it away is the expected play."], where);
    }
  }
  assert.ok(checked >= 9 && plus >= 3, `${checked} cards, ${plus} whose answer as called is a plus`);
  assert.ok(tagged >= 9, `${tagged} of them not caught on time, which the lower third tagged "Right read"`);
  // The lower third reads gradedAsRead in the page (and nothing else of the card does).
  assert.ok(require("node:fs").readFileSync(path.join(__dirname, "..", "qb", "js", "main.js"), "utf8").includes('g.gradedAsRead && r.kind !== "complete" ? h("span", { class: "lt-tag soft", text: "Right read" })'));
  // The page's box.
  const panels = require("node:fs").readFileSync(path.join(__dirname, "..", "qb", "js", "ui", "panels.js"), "utf8");
  assert.ok(panels.includes("No good answer") && panels.includes("The best of what was left: ") && panels.includes("The answer key found no throw to study."));
});

test("on a key with no answer no note asks for a throw that wasn't there: a throwaway from a clean pocket, the best of what was left on time and not caught, a throw before the break, and short of the sticks on 3rd down. On a key with an answer the notes stand", async () => {
  const m = await load();
  const seen = { away: 0, awayAnswer: 0, miss: 0, anticipation: 0, anticipationAnswer: 0, sticks: 0, sticksAnswer: 0 };
  for (const [book, day] of [["mcvay", 13], ["johnson", 13]]) {
    const game = dailyOf(m, book, `2026-12-${day}`);
    for (const sc of game.scenarios) {
      const an = sc.analysis;
      if (!an || !an.reads.length || an.inMotion) continue;
      const where = `${book} Dec ${day} ${sc.concept} vs ${sc.coverage}`;
      const answer = an.reads[0];
      // The snap's own key, and the same key failing the Daily's test of caught enough put in at the line: no answer, the same best read.
      const none = keyLike(an, {});
      none.reads[0].comp = 0.125;
      const play = (key, pick) => {
        const s = playWithKey(m, game, sc, key, pick);
        return { s, g: m.grading.gradeSnap(s) };
      };
      // Thrown away from the pocket.
      for (const [key, words] of [[an, "Threw it away with time. Was there really nothing?"], [none, "Threw it away with time."]]) {
        const { s, g } = play(key, () => ({ away: 0.6 }));
        if (!s.throwInfo || !s.throwInfo.throwaway || s.pressure.level !== "clean") continue;
        assert.equal(g.notes[0], words, where);
        seen[key === an ? "awayAnswer" : "away"]++;
      }
      // The best of what was left on time, not caught.
      const on = play(none, () => ({ id: answer.id, t: answer.idealT }));
      if (on.s.throwInfo && on.s.throwInfo.targetId === answer.id) {
        for (const why of ["dropped", "broken up"]) {
          const g = m.grading.gradeSnap({ ...on.s, result: { kind: "incomplete", why, by: null, yards: 0, t: on.s.result.t, timeToThrow: on.s.result.timeToThrow } });
          assert.ok(!g.notes.some((n) => /Graded as the read/.test(n)), `${where}, ${why}: ${g.notes.join(" / ")}`);
          if (!/^The best of what was left, on time\./.test(g.notes[0])) continue;
          assert.match(g.notes[0], /^The best of what was left, on time\. .+\. Graded the same caught or not\.$/, `${where}, ${why}`);
          seen.miss++;
        }
      }
      // Thrown in the lead of his window, before he broke.
      for (const key of [an, none]) {
        const { s, g } = play(key, () => ({ id: answer.id, t: answer.idealT - 0.25 }));
        if (!s.throwInfo || s.throwInfo.targetId !== answer.id || g.checks.verdict !== "anticipation") continue;
        assert.equal(g.notes.includes(answer.noBreak ? "Anticipation: the ball was out ahead of his moment, and he was ready for it." : "Anticipation: the ball was out before he broke. That's throwing a guy open."), key === an, `${where}: ${g.notes.join(" / ")}`);
        seen[key === an ? "anticipationAnswer" : "anticipation"]++;
      }
      // Late, caught short of the sticks on a third and long.
      for (const key of [an, none]) {
        const s = playWithKey(m, game, sc, key, () => ({ id: answer.id, t: answer.idealT + m.knobs.KNOBS.rhythmWidth + 0.5 }));
        if (!s.throwInfo || s.throwInfo.targetId !== answer.id) continue;
        s.down = 3;
        s.togo = 15;
        s.result = { kind: "complete", yards: 2, t: s.result.t, timeToThrow: s.result.timeToThrow };
        const g = m.grading.gradeSnap(s);
        const short = g.notes.filter((n) => /^Short of the sticks/.test(n));
        if (key === none) assert.deepEqual(short, ["Short of the sticks on 3rd down."], `${where}: ${g.notes.join(" / ")}`);
        else if (short.length) assert.deepEqual(short, ["Short of the sticks on 3rd down. Throw it past the line to gain."], where);
        seen[key === an ? "sticksAnswer" : "sticks"] += short.length;
      }
    }
  }
  for (const [k, n] of Object.entries(seen)) assert.ok(n >= 4, `${n} cards: ${k}`);
});

// playUnderCalls again on a snap it has played (`was`), with `key` in force
// in place of the key it made under those calls: the same calls and the same
// snap, without studying the key a second time.
function replayUnderCalls(m, game, sc, was, key, pick = null) {
  const s = m.engine.createSnap({ ...m.game.snapSetup(game, sc), playClock: 20 });
  s.analysis = sc.analysis;
  m.engine.command(s, { type: "set" });
  for (const { at, ...cmd } of was.keyCalls) m.engine.command(s, cmd);
  s.calledKey = sc.analysis;
  s.analysis = key;
  s.keyCalls = s.callsMade.map((c) => ({ ...c }));
  s.keyUnderCalls = true;
  while (s.phase === "presnap" && s.playClock > 12) m.engine.step(s);
  for (let i = 0; i < 600 && s.phase === "presnap" && !m.engine.readyToSnap(s); i++) m.engine.step(s);
  for (let h = 0; h < s.snapCount && s.phase === "presnap"; h++) {
    m.engine.command(s, { type: "hut" });
    for (let i = 0; i < 9 && s.phase === "presnap"; i++) m.engine.step(s);
  }
  if (s.phase === "presnap") m.engine.command(s, { type: "snap" });
  const want = pick ? pick(s) : key.reads[0] ? { id: key.reads[0].id, t: key.reads[0].idealT } : null;
  let thrown = false;
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
    if (want && !thrown && s.phase === "live" && s.t >= want.t) thrown = m.engine.command(s, { type: "throw", id: want.id, throwType: m.engine.autoThrowType(s, s.byId[want.id]) });
    m.engine.step(s);
  }
  return s;
}
// A dropback or play-action Daily snap with one key however it is snapped.
const plainSnap = (m, sc) => !!sc.analysis && sc.analysis.reads.length > 0 && !sc.analysis.inMotion && !sc.analysis.calls && ["quick", "dropback", "shot", "playaction"].includes(m.offense.CONCEPTS[sc.concept].family);

test("a hot route that leaves no good answer (a receiver sent on a fade): the fade on time was a dime on the card and the right read on the tape; now it is the best of what was left, 0", async () => {
  const m = await load();
  const ka = await sim("key-answer.js");
  // The case was Johnson, 7 Dec 2026, snap 4, Y to a fade: every read the key
  // studied under that call was picked at least once, so none was the best,
  // and the fade led the list worth a dime. Such keys are rare in the draw, so
  // the test finds a snap whose fade the key studies and gives that key the
  // shape the oracle gives one like it (oracle.js: no best read, each a C).
  let found = null;
  let tries = 0;
  for (const [book, day] of [["johnson", 13], ["mcvay", 14], ["johnson", 7]]) {
    const game = dailyOf(m, book, `2026-12-${String(day).padStart(2, "0")}`);
    for (const sc of game.scenarios) {
      if (found || tries >= 8) break;
      if (!plainSnap(m, sc)) continue;
      const probe = m.engine.createSnap(m.game.snapSetup(game, sc));
      const man = probe.reads.map((r) => probe.byId[r.id]).find((p) => (p.pos === "WR" || p.pos === "TE") && p.routeKey !== "fade");
      if (!man) continue;
      tries++;
      const was = playUnderCalls(m, game, sc, [{ type: "hotRoute", id: man.id, route: "fade" }], () => null);
      const made = was.analysis;
      const fade = was.keyUnderCalls && made && !made.inMotion ? made.reads.find((r) => r.id === man.id && r.route === "fade") : null;
      if (!fade) continue;
      const rest = made.reads.filter((r) => r !== fade).map((r, i) => ({ ...r, grade: "C", int: 0.125, value: 0.1 - 0.05 * i, chosenOn: undefined, later: undefined }));
      const key = { ...made, bestId: null, clear: false, beaten: false, answers: undefined, twin: undefined, reads: [{ ...fade, grade: "C", int: 0.125, value: 0.2, comp: 0.5, air: dimeAir(), window: 3, chosenOn: undefined, other: undefined, later: undefined }, ...rest] };
      const s = replayUnderCalls(m, game, sc, was, key);
      const late = replayUnderCalls(m, game, sc, was, key, () => ({ id: man.id, t: fade.idealT + 0.3 }));
      if ([s, late].every((x) => x.throwInfo && x.throwInfo.targetId === man.id && x.result.kind !== "sack")) found = { sc, s, late, id: man.id, who: man.label };
    }
    if (found || tries >= 8) break;
  }
  assert.ok(found, `a snap whose fade the key under the hot route studies (${tries} tried)`);
  const { sc, s, id, who } = found;
  assert.equal(ka.keyHasAnswer(s.analysis), false, "the key under the hot route has no answer");
  assert.equal(s.throwInfo.targetId, id);
  assert.equal(m.grading.readWorth(s, s.analysis.reads[0]).value, 1, "the fade would be a dime");
  const g = m.grading.gradeSnap(s);
  assert.equal(g.play, 0);
  assert.equal(g.why, `No good answer with ${who} on a hot route. ${who} was the best of what was left: the expected play.`);
  assert.equal(g.release, "The best of what was left.");
  assert.deepEqual([g.best.none, g.best.under, g.ceiling], [true, `with ${who} on a hot route`, m.grading.readWorth(s, sc.analysis.reads[0]).value]);
  // The key's own letter for that fade is a C (no read was the best). A hair late it is still the best of what was left, 0: the
  // ladder of beats is for an answer or a sound read, and it is neither.
  assert.equal(s.analysis.reads[0].grade, "C");
  const late = m.grading.gradeSnap(found.late);
  assert.deepEqual([late.play, late.release], [0, "The best of what was left, a hair late."], late.why);
});

test("with a key in force, a throw to a man it didn't study is graded as the throw it was and never above 0", async () => {
  const m = await load();
  let capped = 0;
  let thrown = 0;
  for (const [book, day] of [["johnson", 13], ["mcvay", 14]]) {
    const game = dailyOf(m, book, `2026-12-${day}`);
    for (const sc of game.scenarios) {
      const an = sc.analysis;
      if (!an || an.reads.length < 2 || an.inMotion) continue;
      for (const rd of an.reads.slice(1)) {
        // The snap's own key, as the Daily drew it, without this read: a man it didn't study.
        const key = { ...an, reads: an.reads.filter((r) => r !== rd) };
        const s = pressRead(m, game, sc, key, rd.id, rd.idealT);
        if (!s.throwInfo || s.throwInfo.targetId !== rd.id) continue;
        thrown++;
        const g = m.grading.gradeSnap(s);
        const where = `${book} Dec ${day} ${sc.concept}: ${rd.id}`;
        assert.ok(g.play <= 0, `${where}: ${g.play} ${g.why}`);
        assert.notEqual(g.checks.decision, "right", where);
        assert.equal(g.release, `The answer was ${s.byId[an.reads[0].id].label} at ${an.reads[0].idealT.toFixed(2)} s.`, where);
        if (g.play === 0 && /studied no throw/.test(g.why)) {
          capped++;
          assert.equal(g.why, `The answer key studied no throw to ${s.byId[rd.id].label}: the expected play.`);
        }
        assert.ok(g.play <= g.ceiling, where);
      }
    }
  }
  assert.ok(thrown >= 8 && capped >= 2, `${thrown} throws, ${capped} that the field alone would have graded 0 or better`);
});

test("after an audible, the man the key under it didn't study (pinned: audibleUnstudied) was a dime above the snap's best possible; now the expected play", async () => {
  const m = await load();
  const [book, dateKey, idx, audible] = PINS.audibleUnstudied;
  const game = dailyOf(m, book, dateKey);
  const sc = game.scenarios[idx];
  const old = sc.analysis.reads[0];
  const s = playUnderCalls(m, game, sc, [{ type: "audible", concept: audible }], () => ({ id: old.id, t: old.idealT }));
  assert.ok(!s.analysis.reads.some((r) => r.id === old.id), `the key under the audible has no throw to him: ${repin("audibleUnstudied")}`);
  assert.equal(s.throwInfo.targetId, old.id);
  const g = m.grading.gradeSnap(s);
  assert.deepEqual([g.play, g.why], [0, `The answer key studied no throw to ${s.byId[old.id].label}: the expected play.`]);
  assert.ok(g.play <= g.ceiling);
});

test("a key made at the line with no reads at all: no answer, no man named, nothing above 0, and the best possible is the snap as called", async () => {
  const m = await load();
  const game = dailyOf(m, "mcvay", "2026-12-13");
  let n = 0;
  let toOpenest = 0;
  for (const sc of game.scenarios) {
    const an = sc.analysis;
    if (!an || !an.reads.length || an.inMotion) continue;
    const empty = { reads: [], bestId: null, clear: false, beaten: false, sackT: an.sackT, lastBeat: an.lastBeat };
    for (const rd of an.reads) {
      const s = playWithKey(m, game, sc, empty, () => ({ id: rd.id, t: rd.idealT }));
      if (!s.throwInfo || s.throwInfo.targetId !== rd.id) continue;
      n++;
      const g = m.grading.gradeSnap(s);
      const where = `${sc.concept}: ${rd.id}`;
      assert.ok(g.play <= 0, `${where}: ${g.play} ${g.why}`);
      assert.deepEqual([g.best.none, g.best.id, g.release, g.everyThrow], [true, null, "", null], where);
      assert.equal(g.ceiling, m.grading.readWorth(s, an.reads[0]).value, where);
      assert.match(g.best.called, /^As called the answer was /, where);
      if (g.play === 0) assert.equal(g.why, "No good answer: the expected play.", where);
      // The throw it was: to the field's most open read at the release it isn't a worse read, whoever else was open off the progression.
      const reads = s.throwInfo.readSnapshot.filter((x) => x.readNum);
      const openest = reads.reduce((a, x) => (x.open > a.open ? x : a), { open: -1 });
      if (openest.id === rd.id) {
        toOpenest++;
        assert.equal(g.checks.decision, "sound", where);
        assert.ok(!/better read was there/i.test(g.why), `${where}: ${g.why}`);
        // Even with a man off the progression far more open (Shanahan, 31 Dec 2026, snap 4, a kill then max protect: +1 on the snap's own key's rules, then -0.5 for "a better read was there", now the expected play).
        const off = s.offense.find((p) => p.pos !== "QB" && !reads.some((x) => x.id === p.id));
        s.throwInfo.readSnapshot = [...reads.map((x) => ({ ...x, open: x.id === rd.id ? 0.4 : 0.2 })), { ...openest, id: off.id, open: 0.9, readNum: 0 }];
        const again = m.grading.gradeSnap(s);
        assert.equal(again.checks.decision, "sound", where);
        assert.ok(!/better read was there|was the open man/i.test(`${again.why} ${again.notes.join(" ")}`), `${where}: ${again.why} / ${again.notes.join(" / ")}`);
        assert.equal(again.play, g.play, where);
      }
    }
  }
  assert.ok(n >= 6 && toOpenest >= 2, `${n} throws, ${toOpenest} to the most open read`);
});

test("one test says whether a release keeps the read's worth (read-ladder.js keepsWorth): pressed anywhere from 0.7 s before the answer's moment to 0.8 s after, the card gives the answer its worth exactly where the test says so, and the tape says \"Right read\" there and nowhere else", async () => {
  const m = await load();
  const ladder = await sim("read-ladder.js");
  assert.equal(m.grading.readWorth, ladder.readWorth, "the grade's worth is the ladder's");
  const seen = { kept: 0, not: 0, hair: 0, beat: 0, plus: 0 };
  for (const [book, day] of [["mcvay", 13], ["johnson", 13], ["shanahan", 13]]) {
    const game = dailyOf(m, book, `2026-12-${day}`);
    for (const sc of game.scenarios) {
      const an = sc.analysis;
      if (!an || !an.reads.length || an.inMotion) continue;
      const answer = an.reads[0];
      for (let off = -0.7; off <= 0.8001; off += 0.05) {
        const s = playWithKey(m, game, sc, an, () => ({ id: answer.id, t: answer.idealT + off }));
        const ti = s.throwInfo;
        if (!ti || ti.throwaway || ti.targetId !== answer.id) continue;
        const g = m.grading.gradeSnap(s);
        const pressed = ti.commandT ?? ti.t;
        const keeps = ladder.keepsWorth(s, s.analysis, answer, pressed);
        const where = `${book} Dec ${day} ${sc.concept}: ${off.toFixed(2)} s from his moment (pressed ${pressed.toFixed(2)}), ${g.checks.verdict}`;
        assert.equal(g.checks.keeps, keeps, where);
        assert.equal(/^Right read/.test(g.release), keeps, `${where}: ${g.release}`);
        if (keeps) {
          seen.kept++;
          assert.equal(g.play, g.answerWorth, `${where}: ${g.play} ${g.why}`);
          if (g.checks.verdict === "late") seen.hair++;
          if (g.checks.verdict === "lateBeatSound" || g.checks.verdict === "earlyBeatSound") seen.beat++;
        } else {
          seen.not++;
          assert.ok(g.play <= 0, `${where}: ${g.play} ${g.why}`);
          if (g.answerWorth > 0) {
            seen.plus++;
            assert.ok(g.play < g.answerWorth, where);
          }
        }
      }
    }
  }
  assert.ok(seen.kept > 60 && seen.not > 60 && seen.hair > 12 && seen.plus > 12, JSON.stringify(seen));
  assert.ok(seen.beat >= 1, `a sound other beat among them: ${JSON.stringify(seen)}`);
  // The predicate itself, on a read with nothing but its moment: the lead, the beat, a hair late, and no further.
  const state = { knobs: { rhythmWidth: 0.25 }, los: 30, togo: 10 };
  const rd = { id: "o_X", grade: "B", idealT: 2, value: 1, int: 0, air: 12, window: 3 };
  const key = { reads: [rd], bestId: "o_X" };
  const at = (t) => ladder.keepsWorth(state, key, rd, t);
  assert.deepEqual([1.55, 1.6, 2, 2.25, 2.5, 2.55, 2.6].map(at), [false, true, true, true, true, true, false], "from 0.4 s before the moment to 0.3 s past the window's end");
  // A later moment the key studied and found gone ends it at the window.
  const gone = { ...rd, later: { t: 2.4, value: 0.1, int: 0.25, open: 0.2 } };
  assert.deepEqual([2.25, 2.3, 2.5].map((t) => ladder.keepsWorth(state, { reads: [gone], bestId: "o_X" }, gone, t)), [true, false, false]);
  // A later beat the key found sound keeps it there too; an unsound one doesn't.
  const beat = (value) => ({ ...rd, other: { t: 2.4, value, int: 0, open: 0.5, beat: "hitch" } });
  assert.deepEqual([2.5, 2.65].map((t) => ladder.keepsWorth(state, { reads: [beat(0.9)], bestId: "o_X" }, beat(0.9), t)), [true, true]);
  assert.deepEqual([2.5, 2.65].map((t) => ladder.keepsWorth(state, { reads: [beat(0.2)], bestId: "o_X" }, beat(0.2), t)), [false, false]);
  assert.equal(ladder.keepsWorth(state, null, rd, 2), false);
});

// The key with nothing studied past its answer's moment, so a press just
// past the window is a hair late and one further on is late, whatever beats
// the Daily drew after it.
function noLaterBeat(an) {
  const k = keyLike(an, {});
  Object.assign(k.reads[0], { other: undefined, later: undefined, onHitch: false });
  return k;
}

test("a pick the rule turns into a hand on the ball where the answer keeps its worth a hair late: the note says what the tape says, not \"on time\"", async () => {
  const m = await load();
  let n = 0;
  for (const book of ["mcvay", "johnson"]) {
    const game = dailyOf(m, book, "2026-12-13");
    for (const sc of game.scenarios) {
      const an = sc.analysis;
      if (!an || !an.reads.length || an.inMotion) continue;
      const answer = an.reads[0];
      // The key as drawn, or with its later beats off where they leave no hair late.
      let s = null;
      for (const key of [an, noLaterBeat(an)]) {
        const t = playWithKey(m, game, { ...sc, analysis: key }, key, () => ({ id: answer.id, t: answer.idealT + m.knobs.KNOBS.rhythmWidth + 0.1 }));
        if (!t.throwInfo || t.throwInfo.targetId !== answer.id) break;
        if (m.grading.gradeSnap(t).release === "Right read, a hair late.") {
          s = t;
          break;
        }
      }
      if (!s) continue;
      n++;
      // The engine's side, as the rule will have it: the pick is a breakup.
      s.result = { kind: "incomplete", why: "broken up", by: null, savedPick: true, yards: 0, t: s.result.t, timeToThrow: s.result.timeToThrow };
      const g = m.grading.gradeSnap(s);
      // (Where the film room reads him open the note names the man: the test after the next.)
      assert.match(g.notes[0], /^Right read, a hair late: (the defender got a hand on it|(the \w+|a defender) got a hand on it in the air)\. That one's his\.$/);
      assert.equal(g.play, g.answerWorth);
    }
  }
  assert.ok(n >= 2, `${n} snaps`);
});

test("where the film room calls the man thrown to open and a defender stopped the ball, the note says who and that he got there while it was in the air; the film room's word and the grade don't move", async () => {
  const m = await load();
  const game = dailyOf(m, "mcvay", "2026-12-13");
  // (A lineman who dropped into coverage has a name too: grading.js namedDefender.)
  const WHO = "(the (corner|safety|nickel|dime|Mike|Will|Sam|end|tackle)|a defender)";
  let n = 0;
  for (const sc of game.scenarios) {
    const an = sc.analysis;
    if (!an || !an.reads.length || an.inMotion) continue;
    const answer = an.reads[0];
    // The key caught all eight (open whatever the picture says), and the same key at five of eight (even).
    const rated = (comp) => ({ ...an, reads: an.reads.map((r, i) => (i === 0 ? { ...r, comp } : r)) });
    const thrown = (key, result) => {
      const s = playWithKey(m, game, sc, key, () => ({ id: answer.id, t: answer.idealT }));
      if (!s.throwInfo || s.throwInfo.targetId !== answer.id || !s.catchInfo || !s.catchInfo.P) return null;
      // (The same throw, however the dice ended it.)
      if (result) s.result = { kind: "incomplete", yards: 0, t: s.result.t, timeToThrow: s.result.timeToThrow, ...result };
      return { s, g: m.grading.gradeSnap(s) };
    };
    const base = thrown(rated(1), null);
    if (!base) continue;
    const word = (g) => g.film.find((f) => f.thrown).word;
    assert.equal(word(base.g), "open", sc.concept);
    n++;
    const lb = base.s.defense.find((d) => d.role === "MIKE") || base.s.defense[0];
    for (const [result, said] of [
      [{ why: "contested", by: null }, new RegExp(`^Right read, on time\\. Contested: ${WHO} closed on it in the air\\. Graded as the read\\.$`)],
      [{ why: "broken up", by: null }, new RegExp(`^Right read, on time\\. Broken up: ${WHO} closed on it in the air\\. Graded as the read\\.$`)],
      [{ why: "broken up", by: null, savedPick: true }, new RegExp(`^Right read, on time\\. Broken up: ${WHO} closed on it in the air\\. Graded as the read\\.$`)],
      [{ why: "tipped", by: lb.id }, new RegExp(`^Right read, on time\\. Tipped: ${WHO} got a hand on it in the air\\. Graded as the read\\.$`)],
      ...base.s.defense.filter((d) => d.role === "LE" || d.role === "LDT").map((d) => [{ why: "tipped", by: d.id }, new RegExp(`^Right read, on time\\. Tipped: the ${d.role === "LE" ? "end" : "tackle"} got a hand on it in the air\\. Graded as the read\\.$`)]),
      [{ why: "dropped", by: null }, /^Right read, on time\. Dropped\. Graded as the read\.$/],
      [{ why: "batted at the line", by: null }, /^Right read, on time\. Batted at the line\. Graded as the read\.$/],
    ]) {
      const open = thrown(rated(1), result);
      assert.match(open.g.notes[0], said, `${sc.concept} ${result.why}`);
      assert.deepEqual([open.g.play, open.g.why, word(open.g), open.g.film.map((f) => f.fill)], [base.g.play, base.g.why, "open", base.g.film.map((f) => f.fill)], `${sc.concept}: the grade and the film room are the throw's, not the result's`);
      // Rated even, the note is as it was.
      const even = thrown(rated(0.625), result);
      assert.equal(word(even.g), "even", sc.concept);
      assert.equal(even.g.notes[0], `Right read, on time. ${{ contested: "Contested", "broken up": "Broken up", tipped: "Tipped", dropped: "Dropped", "batted at the line": "Batted at the line" }[result.why]}. Graded as the read.`);
    }
    // Off the beat the same clause stands alone; a pick the rule turned into a hand on the ball names him too.
    const late = (result) => {
      const s = playWithKey(m, game, sc, rated(1), () => ({ id: answer.id, t: answer.idealT + m.knobs.KNOBS.rhythmWidth + 0.1 }));
      if (!s.throwInfo || s.throwInfo.targetId !== answer.id || !s.catchInfo || !s.catchInfo.P) return null;
      s.result = { kind: "incomplete", yards: 0, t: s.result.t, timeToThrow: s.result.timeToThrow, ...result };
      return m.grading.gradeSnap(s);
    };
    const hair = late({ why: "contested", by: null });
    if (hair && hair.release === "Right read, a hair late." && word(hair) === "open") {
      assert.match(hair.notes[0], new RegExp(`^Contested: ${WHO} closed on it in the air\\.$`), sc.concept);
      assert.match(late({ why: "broken up", by: null, savedPick: true }).notes[0], new RegExp(`^Right read, a hair late: ${WHO} got a hand on it in the air\\. That one's his\\.$`), sc.concept);
    }
  }
  assert.ok(n >= 3, `${n} snaps`);
});

test("the step, picked (a throw pressed 0.29 s early and picked): the card said \"the expected play\" over a pick and showed no time but the ball's; now it gives his moment and his press and ties the pick to it", async () => {
  const m = await load();
  const { ROUTES } = await sim("routes.js");
  const WHO = { MIKE: "the Mike", WILL: "the Will", SAM: "the Sam", NB: "the nickel", DIME: "the dime", LCB: "the corner", RCB: "the corner", FS: "the safety", SS: "the safety", LE: "the end", RE: "the end", LDT: "the tackle", RDT: "the tackle" };
  // The case was McCarthy, 14 Dec 2026, snap 1: the slant picked by the Will.
  // Here the pick is searched for, the riskiest reads first, and that read is
  // made the answer with its moment 0.29 s after the press and an unsound
  // beat before it, so the press falls on the step.
  const risk = (rd) => Math.max(rd.int || 0, rd.saved || 0, (rd.other && rd.other.int) || 0, (rd.later && rd.later.int) || 0) + 0.3 * (1 - rd.comp);
  let found = null;
  let thrown = 0;
  for (const [book, day] of [["mccarthy", 14], ["mcvay", 13], ["johnson", 14]]) {
    const game = dailyOf(m, book, `2026-12-${day}`);
    const cands = [];
    for (const sc of game.scenarios) {
      if (!plainSnap(m, sc)) continue;
      const probe = m.engine.createSnap(m.game.snapSetup(game, sc));
      // (A boot's note on the end comes between the two notes read here.)
      if (probe.drop.boot) continue;
      for (const rd of sc.analysis.reads) if (rd.idealT > 1.3 && ROUTES[rd.route]) cands.push({ sc, rd });
    }
    cands.sort((a, b) => risk(b.rd) - risk(a.rd));
    for (let k = 0; k < 16 && !found; k++) {
      for (const { sc, rd } of cands.slice(0, 8)) {
        const t = rd.idealT - 0.3 + 0.05 * (k % 12);
        const answer = { ...rd, grade: "B", value: Math.max(rd.value, 0.6), comp: Math.max(rd.comp, 0.75), int: 0, idealT: t + 0.29, later: undefined, rushed: undefined, onHitch: true };
        answer.other = otherBeat(answer, answer, -0.45, 0);
        const key = { ...sc.analysis, bestId: rd.id, beaten: false, twin: undefined, reads: [answer, ...sc.analysis.reads.filter((r) => r !== rd).map((r) => ({ ...r, grade: "C" }))] };
        const s = playAnswer(m, { ...m.game.snapSetup(game, sc), throwSeed: k + 1 }, { id: rd.id, idealT: t }, 12, key);
        thrown++;
        if (s.result && s.result.kind === "int" && s.throwInfo && s.throwInfo.targetId === rd.id && s.byId[s.result.by] && s.byId[rd.id].route.key === rd.route) {
          found = { s, answer };
          break;
        }
      }
    }
    if (found) break;
  }
  assert.ok(found, `a throw on the step that is picked (${thrown} thrown)`);
  const { s, answer } = found;
  const g = m.grading.gradeSnap(s);
  assert.deepEqual([s.result.kind, g.checks.verdict], ["int", "step"]);
  assert.deepEqual([g.label, g.play, g.release], ["Pick", 0, "Right man, a shade early."]);
  assert.equal(g.why, "Between the beats, a shade before he came clear.");
  const pressed = (s.throwInfo.commandT ?? s.throwInfo.t).toFixed(2);
  const who = WHO[s.byId[s.result.by].role] || "a defender";
  const route = ROUTES[answer.route].name.toLowerCase();
  assert.deepEqual(g.notes.slice(0, 2), [`Picked by ${who}: the ball was out before the ${route === "corner" ? "corner route" : route} came clear of him. Wait for the beat.`, `A shade early: his moment was ${answer.idealT.toFixed(2)} s and you pressed throw at ${pressed} s.`]);
  assert.ok(Number(pressed) < answer.idealT - 0.25, pressed);
  // First person shares the card: the same throw with the eyes his.
  const fp = m.grading.gradeSnap({ ...s, setup: { ...s.setup, playerEyes: true, scramble: true } });
  assert.deepEqual([fp.play, fp.why, fp.notes.slice(0, 2)], [g.play, g.why, g.notes.slice(0, 2)]);
});

test("max protect that keeps the called answer in: the box named him as the answer as called and never said where he went; now its line on what the call cost ends \"Your max protect kept him in to block.\"", async () => {
  const m = await load();
  const { ROUTES } = await sim("routes.js");
  const said = " Your max protect kept him in to block.";
  const max = [{ type: "maxProtect" }];
  // Snaps found by what max protect does to the called answer: keeps him in, or leaves him his route.
  const kept = [];
  const stays = [];
  for (const [book, day] of [["johnson", 13], ["mcvay", 13], ["shanahan", 13], ["mccarthy", 13]]) {
    const game = dailyOf(m, book, `2026-12-${day}`);
    for (const sc of game.scenarios) {
      if (!plainSnap(m, sc) || !ROUTES[sc.analysis.reads[0].route]) continue;
      const su = m.game.snapSetup(game, sc);
      const probe = m.engine.createSnap({ ...su, playClock: 20 });
      m.engine.command(probe, { type: "set" });
      if (!m.engine.command(probe, max[0]) || !probe.reads.length || !m.oracle.callsChangePlay(su, probe.callsMade)) continue;
      (probe.byId[sc.analysis.reads[0].id].routeKey === "block" ? kept : stays).push({ game, sc, where: `${book} Dec ${day} ${sc.concept}` });
    }
    if (kept.length >= 2 && stays.length) break;
  }
  assert.ok(kept.length >= 2 && stays.length >= 1, `${kept.length} snaps whose answer max protect keeps in, ${stays.length} whose answer stays out`);
  // The key made under the calls, studied once a snap.
  const study = (c, cmds = max) => {
    const was = playUnderCalls(m, c.game, c.sc, cmds, () => null);
    return was.keyUnderCalls && was.analysis && was.analysis.reads.length && !was.analysis.inMotion ? { ...c, was, made: was.analysis } : null;
  };
  // That key as one with an answer worth 0, or as one with no answer.
  const lesser = (made) => ({ ...made, bestId: made.reads[0].id, beaten: false, answers: undefined, twin: undefined, reads: made.reads.map((r, i) => ({ ...r, grade: i ? "C" : "B", value: i ? 0.2 : 0.8, comp: i ? 0.25 : 0.875, int: 0, air: flatAir(), window: 3, chosenOn: undefined })) });
  const lost = (made) => ({ ...made, bestId: null, clear: false, beaten: false, answers: undefined, twin: undefined, reads: made.reads.map((r) => ({ ...r, grade: "C", comp: 0.125 })) });
  // The snap as called with its answer worth a dime, so the call costs something.
  const under = (c, key) => {
    const called = keyLike(c.sc.analysis, {});
    Object.assign(called.reads[0], { air: dimeAir(), window: 3 });
    const sc = { ...c.sc, analysis: called };
    const s = replayUnderCalls(m, c.game, sc, c.was, key);
    const a = called.reads[0];
    const man = s.byId[a.id];
    return { s, sc, man, g: m.grading.gradeSnap(s), line: `As called the answer was ${man.label} on the ${ROUTES[a.route].name.toLowerCase()}, worth ${m.grading.playText(m.grading.readWorth(s, a).value)}.` };
  };
  const studied = [];
  for (const c of kept.slice(0, 6)) if (studied.length < 2) studied.push(...[study(c)].filter(Boolean));
  let outside = null;
  for (const c of stays.slice(0, 4)) if (!outside) outside = study(c);
  assert.ok(studied.length === 2 && outside, "keys with reads under max protect");
  // An answer worth less (it was McCarthy, 3 Dec 2026, snap 3: Drive, Y on the dig as called).
  const less = under(studied[0], lesser(studied[0].made));
  assert.deepEqual([less.man.routeKey, less.s.keyUnderCalls, !!less.g.best.none], ["block", true, false], studied[0].where);
  assert.ok(less.g.answerWorth < m.grading.readWorth(less.s, less.sc.analysis.reads[0]).value);
  assert.equal(less.g.best.called, `${less.line}${said}`, studied[0].where);
  // No answer (it was Johnson, 13 Dec 2026, snap 2: PA Crossers, Y on the deep cross as called).
  const none = under(studied[1], lost(studied[1].made));
  assert.deepEqual([none.man.routeKey, !!none.g.best.none, none.g.best.under], ["block", true, "with max protect on"], studied[1].where);
  assert.equal(none.g.best.called, `${none.line}${said}`, studied[1].where);
  // The reason, the tape and the notes are the throw's against the routes that were left: none of them says it.
  for (const { g } of [less, none]) assert.ok(!/max protect kept/.test(`${g.why} ${g.release} ${g.notes.join(" ")}`), g.why);
  // After a kill as well, "as called" is the play before the kill: not said.
  let kill = null;
  for (const c of [studied[1], studied[0], ...kept.filter((x) => !studied.some((y) => y.sc === x.sc)).slice(0, 3)]) if (!kill) kill = study(c, [{ type: "kill" }, ...max]);
  assert.ok(kill, "a key with reads under the kill and max protect");
  const killed = under(kill, lost(kill.made));
  assert.ok(killed.s.maxProtect && killed.s.killed && killed.g.best.called === killed.line, killed.g.best.called);
  // A called answer who still runs his route (it was McVay, 18 Dec 2026, snap 1: Z on the deep cross): named, and not said.
  const out = under(outside, lost(outside.made));
  assert.deepEqual([out.man.routeKey !== "block", !!out.g.best.none], [true, true], outside.where);
  assert.equal(out.g.best.called, out.line, outside.where);
  // Across more snaps, under the keys as studied and under each made to have no answer: said exactly where the line names the called answer and that man is kept in.
  const all = [...studied, outside];
  const more = kept.flatMap((c, i) => (stays[i] ? [stays[i], c] : [c]));
  for (const c of more.slice(0, 8)) if (all.length < 6 && !all.some((x) => x.sc === c.sc)) all.push(...[study(c)].filter(Boolean));
  let [named, held] = [0, 0];
  for (const c of all) {
    for (const key of [c.made, lost(c.made)]) {
      const s = replayUnderCalls(m, c.game, c.sc, c.was, key);
      const g = m.grading.gradeSnap(s);
      const man = s.byId[c.sc.analysis.reads[0].id];
      if (!s.maxProtect || !g.best || !g.best.called) continue;
      const names = /^As called the answer was \S+ on the /.test(g.best.called);
      if (names) named++;
      if (names && man.routeKey === "block") held++;
      assert.equal(g.best.called.endsWith(said), names && man.routeKey === "block", `${c.where}: ${g.best.called}`);
    }
  }
  assert.ok(named > held && held >= 2, `${named} lines name the called answer, ${held} of them a man kept in`);
});

test("\"on time\" on the card is the book's window: in McCarthy's, 0.2 s past the answer's moment is a hair late, not \"Right read, on time\"", async () => {
  const m = await load();
  const stopped = (s) => {
    s.result = { kind: "incomplete", why: "dropped", by: null, yards: 0, t: s.result.t, timeToThrow: s.result.timeToThrow };
    return m.grading.gradeSnap(s);
  };
  const at = (game, sc, off) => {
    const answer = sc.analysis.reads[0];
    const s = playWithKey(m, game, sc, sc.analysis, () => ({ id: answer.id, t: answer.idealT + off }));
    return s.throwInfo && s.throwInfo.targetId === answer.id ? s : null;
  };
  let [mc, other] = [0, 0];
  // Dailies from 14 Dec on, until each book has given two such snaps.
  const days = [14, 15, 16, 17, 18, 19, 20];
  for (const [book, width, day] of [["mccarthy", 0.15], ["reid", 0.25]].flatMap(([bk, w]) => days.map((d) => [bk, w, d]))) {
    if ((book === "reid" ? other : mc) >= 2) continue;
    const game = dailyOf(m, book, `2026-12-${day}`);
    for (const sc of game.scenarios) {
      if (!sc.analysis || !sc.analysis.reads.length || sc.analysis.inMotion) continue;
      const [on, hair] = [at(game, sc, 0.05), at(game, sc, 0.2)];
      if (!on || !hair) continue;
      assert.ok(Math.abs(on.knobs.rhythmWidth - width) < 1e-9, `${book}'s window`);
      const g = stopped(on);
      if (g.checks.verdict === "on") assert.deepEqual([g.notes[0], !!g.gradedAsRead], ["Right read, on time. Dropped. Graded as the read.", true], `${book} ${sc.concept}`);
      const h = stopped(hair);
      const pressed = (hair.throwInfo.commandT ?? hair.throwInfo.t) - sc.analysis.reads[0].idealT;
      if (pressed <= width) continue;
      if (book === "mccarthy") {
        mc++;
        assert.ok(!/on time/.test(h.notes[0]) && !h.gradedAsRead, `${sc.concept}: ${h.notes[0]}`);
        assert.ok(!/^Right read\.$/.test(h.release), `${sc.concept}: ${h.release}`);
      }
    }
    if (book === "reid") {
      for (const sc of game.scenarios) {
        if (!sc.analysis || !sc.analysis.reads.length || sc.analysis.inMotion) continue;
        const s = at(game, sc, 0.2);
        if (!s || (s.throwInfo.commandT ?? s.throwInfo.t) - sc.analysis.reads[0].idealT > 0.25) continue;
        const g = stopped(s);
        if (g.checks.verdict !== "on") continue;
        other++;
        assert.equal(g.notes[0], "Right read, on time. Dropped. Graded as the read.", sc.concept);
      }
    }
  }
  assert.ok(mc >= 2 && other >= 2, `${mc} in McCarthy's book, ${other} in Reid's`);
});

test("the key's answer a hair late and short of the sticks on third down isn't told to throw it past them: the card still calls it the right read there", async () => {
  const m = await load();
  const SHORT = /^Short of the sticks on 3rd down/;
  let n = 0;
  for (const book of ["mcvay", "johnson", "shanahan"]) {
    const game = dailyOf(m, book, "2026-12-13");
    for (const sc of game.scenarios) {
      const an = sc.analysis;
      // (A twin is an answer too: the other read has to be one that isn't.)
      if (!an || an.reads.length < 2 || an.inMotion || an.twin) continue;
      const answer = an.reads[0];
      // The same snap as a third and long, the ball caught for two (the note reads the down, the distance and the gain).
      const caught = (key, id, t) => {
        const s = playWithKey(m, game, { ...sc, analysis: key }, key, () => ({ id, t }));
        if (!s.throwInfo || s.throwInfo.targetId !== id) return null;
        s.down = 3;
        s.togo = 15;
        s.result = { kind: "complete", yards: 2, t: s.result.t, timeToThrow: s.result.timeToThrow };
        return m.grading.gradeSnap(s);
      };
      // The key as drawn, or with its later beats off where they leave no hair late or keep the late press on a beat.
      let found = null;
      for (const key of [an, noLaterBeat(an)]) {
        const hair = caught(key, answer.id, answer.idealT + m.knobs.KNOBS.rhythmWidth + 0.1);
        if (!hair) break;
        if (hair.release !== "Right read, a hair late.") continue;
        const late = caught(key, answer.id, answer.idealT + m.knobs.KNOBS.rhythmWidth + 0.5);
        if (!late) break;
        if (/^Right read/.test(late.release)) continue;
        const on = caught(key, answer.id, answer.idealT);
        if (on) found = { key, on, hair, late };
        break;
      }
      if (!found) continue;
      const { key, on, hair, late } = found;
      n++;
      assert.ok(!on.notes.some((x) => SHORT.test(x)), `${sc.concept}: on time`);
      assert.ok(!hair.notes.some((x) => SHORT.test(x)), `${sc.concept}: a hair late: ${hair.notes.join(" / ")}`);
      assert.ok(late.notes.some((x) => SHORT.test(x)), `${sc.concept}: late, the note stands: ${late.notes.join(" / ")}`);
      const other = caught(key, an.reads[1].id, an.reads[1].idealT);
      if (other) assert.ok(other.notes.some((x) => SHORT.test(x)), `${sc.concept}: another read`);
    }
  }
  assert.ok(n >= 2, `${n} snaps`);
});

// A Daily key as one made at the line that its second read beats: the second
// worth more on the key's value, caught every time and never picked, and
// named as the second answer (key.answers), as the oracle names it.
function beatenKey(an, over = {}, named = true) {
  const k = keyLike(an, { beaten: true });
  const [a, b] = k.reads;
  Object.assign(b, { value: a.value + 0.2, comp: 1, int: 0, grade: named ? "B" : "A", chosenOn: { comp: 1, int: 0, value: a.value + 0.1, ypa: b.ypa }, ...over });
  if (named) k.answers = [a.id, b.id];
  return k;
}

test("a key as the grade reads it (read-ladder.js keyView): one answer, or two on a key at the line that another read beats, or the second alone where the first fails; every other read is measured against the answer that leads", async () => {
  const ladder = await sim("read-ladder.js");
  await rungs();
  const read = (id, over = {}) => ({ id, grade: "A", value: 0.6, comp: 0.75, int: 0, air: (10 + LADDER.deep) / 2, window: 3, idealT: 2, ...over });
  const state = (line) => ({ keyUnderCalls: line, knobs: { rhythmWidth: 0.25 }, los: 30, togo: 10 });
  const a = read("o_X", { grade: "B", value: 1, air: flatAir() });
  const b = read("o_Y", { grade: "B", value: 1.2, air: dimeAir(), idealT: 2.6, chosenOn: { int: 0 } });
  const c = read("o_Z", { value: SOUND_CUT + 0.08 });
  const key = { reads: [a, b, c], bestId: "o_X", beaten: true, answers: ["o_X", "o_Y"] };
  // At the line: two answers, the first leads, the one worth most on the card is the cap, the later one times a hold.
  const v = ladder.keyView(state(true), key);
  assert.deepEqual([v.answers.map((r) => r.id), v.lead.id, v.top.id, v.last.id], [["o_X", "o_Y"], "o_X", "o_Y", "o_Y"]);
  assert.deepEqual([v.tag(a), v.tag(b), v.tag(c)], ["B", "B", "A"]);
  // The Daily's own key is never beaten: this one, as called, has no answer, and the grade leads with its first read as it always did.
  const own = ladder.keyView(state(false), key);
  assert.deepEqual([own.answers.length, own.lead.id, own.isAnswer(a), own.isAnswer(b)], [0, "o_X", true, false]);
  // A key with no answer: the card leads with its first read, which keeps the key's own letter (here a C: no read was the best).
  const lost = ladder.keyView(state(true), { reads: [{ ...a, grade: "C" }, c], bestId: null, beaten: false });
  assert.deepEqual([lost.answers.length, lost.lead.id, lost.isAnswer(lost.lead), lost.tag(lost.lead), lost.credited(lost.lead)], [0, "o_X", true, "C", false]);
  // No second named: one answer, the other a sound read.
  const one = ladder.keyView(state(true), { ...key, answers: undefined, reads: [a, { ...b, grade: "A" }, c] });
  assert.deepEqual([one.answers.map((r) => r.id), one.tag(one.answers[0]), one.top.id], [["o_X"], "B", "o_X"]);
  // A second picked in a studied throw is no answer.
  for (const picked of [{ int: 0.125 }, { chosenOn: { int: 0.125 } }]) {
    const k = { ...key, reads: [a, { ...b, ...picked }, c] };
    assert.deepEqual(ladder.keyView(state(true), k).answers.map((r) => r.id), ["o_X"]);
  }
  // The first fails the tests and the second passes: the second alone, and it leads. The others are measured against it.
  const weak = { ...a, comp: 0.25 };
  const far = read("o_Z", { value: 1.2 * (SOUND_CUT - 0.04) });
  const alone = ladder.keyView(state(true), { ...key, reads: [weak, b, far] });
  assert.deepEqual([alone.answers.map((r) => r.id), alone.lead.id, alone.top.id], [["o_Y"], "o_Y", "o_Y"]);
  assert.deepEqual([alone.tag(b), alone.tag(weak), alone.tag(far)], ["B", "C", "C"], "the failed first isn't caught enough, and the third is just under the sound share of 1.2");
  assert.equal(alone.tag(read("o_H", { value: 1.2 * (SOUND_CUT + 0.05) })), "A");
});

test("two answers on a key made at the line: either is the right read and earns its own worth, the first leads the box, no other read out-grades the better of the two, and the best possible is the better of the two", async () => {
  const m = await load();
  const observe = await import(pathToFileURL(path.join(__dirname, "..", "qb", "js", "comparison", "observe.js")).href);
  let [n, more, less] = [0, 0, 0];
  for (const [book, day] of [["mcvay", 13], ["johnson", 13]]) {
    const game = dailyOf(m, book, `2026-12-${day}`);
    for (const sc of game.scenarios) {
      const an = sc.analysis;
      if (!an || an.reads.length < 2 || an.inMotion) continue;
      const [first, second] = an.reads;
      const key = beatenKey(an);
      const at = (k, rd, off = 0) => {
        const s = playWithKey(m, game, sc, k, () => ({ id: rd.id, t: rd.idealT + off }));
        return s.throwInfo && s.throwInfo.targetId === rd.id ? { s, g: m.grading.gradeSnap(s) } : null;
      };
      const [a, b] = [at(key, first), at(key, second)];
      if (!a || !b || b.g.checks.verdict !== "on") continue;
      const where = `${book} Dec ${day} ${sc.concept}`;
      n++;
      const [wa, wb, called] = [m.grading.readWorth(a.s, first).value, m.grading.readWorth(b.s, second).value, m.grading.readWorth(a.s, first).value];
      if (wb > wa) more++;
      if (wb < wa) less++;
      assert.deepEqual(m.engine.answerReads(b.s).map((r) => r.id), [first.id, second.id], where);
      // The first: as it was.
      assert.deepEqual([a.g.play, a.g.release, a.g.checks.decision], [wa, "Right read.", "right"], where);
      // The second: its own worth, more or less than the first's, and the right read.
      assert.deepEqual([b.g.play, b.g.release, b.g.checks.decision], [wb, "Right read.", "right"], `${where}: ${b.g.why}`);
      assert.ok(!/worth no more than the answer/.test(b.g.why) && !/^A sound read/.test(b.g.why), `${where}: ${b.g.why}`);
      // The day's comparison counts a throw to either as the answer's read on time (and to the second, on the head before, as not).
      assert.deepEqual([observe.observeSnap(a.s, a.g).right, observe.observeSnap(b.s, b.g).right], [1, 1], where);
      // The box: the first leads, the second follows with its worth; the best possible is the better of the two (or the snap as called).
      for (const g of [a.g, b.g]) {
        assert.deepEqual([g.best.id, g.best.second.id, g.best.second.worth, g.answerWorth], [first.id, second.id, wb, wa], where);
        assert.equal(g.ceiling, Math.max(wa, wb, called), where);
        if (g.everyThrow) assert.deepEqual(g.everyThrow.slice(0, 2).map((r) => r.grade), ["B", "B"], `${where}: both rows read "answer"`);
      }
      // Any other read: the tape names the first, and it grades no more than the better of the two.
      for (const rd of an.reads.slice(2)) {
        const c = at(key, rd);
        if (!c) continue;
        assert.equal(c.g.release, `The answer was ${c.s.byId[first.id].label} at ${first.idealT.toFixed(2)} s.`, where);
        assert.ok(c.g.play <= Math.max(wa, wb), `${where}: ${rd.id} ${c.g.play}`);
      }
      // The same key with no second named (the head before): the second is a sound read, held to the first's worth, and the tape names the first.
      const before = at(beatenKey(an, {}, false), second);
      assert.equal(observe.observeSnap(before.s, before.g).right, 0, where);
      assert.equal(before.g.release, `The answer was ${before.s.byId[first.id].label} at ${first.idealT.toFixed(2)} s.`, where);
      assert.equal(before.g.play, Math.min(wa, wb), where);
      assert.equal(before.g.best.second, undefined, where);
      // A second that was picked in one of its studied throws is no answer.
      const picked = at(beatenKey(an, { chosenOn: { comp: 1, int: 0.125, value: first.value, ypa: 0 } }), second);
      assert.deepEqual([m.engine.answerReads(picked.s).map((r) => r.id), picked.g.best.second, /^Right read/.test(picked.g.release)], [[first.id], undefined, false], where);
      // The first fails the tests and the second passes: the second alone is the answer, and the box leads with it.
      const weak = beatenKey(an);
      weak.reads[0].comp = 0.125;
      const [only, failed] = [at(weak, second), at(weak, first)];
      assert.deepEqual([m.engine.answerReads(only.s).map((r) => r.id), only.g.best.id, only.g.best.second, only.g.best.none, only.g.play, only.g.release, only.g.answerWorth, only.g.ceiling], [[second.id], second.id, undefined, undefined, wb, "Right read.", wb, Math.max(wb, called)], where);
      if (failed) {
        assert.equal(failed.g.release, `The answer was ${failed.s.byId[second.id].label} at ${second.idealT.toFixed(2)} s.`, where);
        assert.ok(failed.g.play <= 0 && failed.g.checks.decision !== "right", `${where}: the failed first, ${failed.g.play} ${failed.g.why}`);
      }
    }
  }
  assert.ok(n >= 5 && more >= 1 && less >= 1, `${n} snaps, the second worth more on ${more} and less on ${less}`);
  const panels = require("node:fs").readFileSync(path.join(__dirname, "..", "qb", "js", "ui", "panels.js"), "utf8");
  assert.ok(panels.includes("The answers") && panels.includes("g.best.second.worth"));
});

test("Shanahan's Better answer is a note and nothing else: it shows only when the dagger is the answer, and no credit sits beside it, with the answer key or without", async () => {
  const m = await load();
  // A Dagger-Stick snap whose key studies the dagger and where the field has
  // him open enough: from the first Dailies, else drawn on its own.
  const fits = (game, sc) => {
    const an = sc.analysis;
    if (sc.concept !== "daggerStick" || !an || an.reads.length < 2 || an.inMotion) return false;
    const dagger = m.engine.createSnap(m.game.snapSetup(game, sc)).byRole.b1.id;
    const rd = an.reads.find((r) => r.id === dagger);
    if (!rd) return false;
    const s = pressRead(m, game, sc, null, dagger, rd.idealT);
    return !!s.throwInfo && s.throwInfo.targetId === dagger && ["right", "sound"].includes(m.grading.gradeSnap(s).checks.decision);
  };
  let found = null;
  let last = null;
  for (let day = 13; day <= 15 && !found; day++) {
    const game = (last = m.game.createGame("daily", m.knobs.KNOBS, { dateKey: `2026-12-${day}`, playbook: "shanahan" }));
    const sc = game.scenarios.find((x) => fits(game, x));
    if (sc) found = { game, sc };
  }
  const { createRng } = await sim("rng.js");
  const pkg = (await sim("playbooks.js")).bookPackages("shanahan").find((p) => p.p1 === "daggerStick");
  for (let k = 0; k < 16 && !found; k++) {
    const from = last.scenarios[0];
    const sc = m.game.buildScenario(createRng(`dagger:${k}`), { daily: true, down: 1, togo: 10, los: 35, ballX: from.ballX, weather: from.weather, runCredibility: from.runCredibility }, last.knobs, { package: pkg, coverage: ["cover3", "cover1", "cover4"][k % 3] });
    sc.analysis = m.oracle.analyzeSnap(m.game.snapSetup(last, sc), { variants: 8 });
    if (fits(last, sc)) found = { game: last, sc };
  }
  assert.ok(found, "a Dagger-Stick snap in Shanahan's book whose dagger the key studies and the field has open");
  const { game, sc } = found;
  const an = sc.analysis;
  const probe = m.engine.createSnap(m.game.snapSetup(game, sc));
  const dagger = probe.byRole.b1.id;
  const rd = an.reads.find((r) => r.id === dagger);
  assert.ok(rd, "the dagger is one of the key's reads");
  const rest = an.reads.filter((r) => r.id !== dagger);
  const note = (g) => g.notes.filter((n) => /^Better answer/.test(n));
  const card = (analysis) => m.grading.gradeSnap(pressRead(m, game, sc, analysis, dagger, rd.idealT));
  // The dagger as the answer: the note is his.
  const right = card({ ...an, reads: [{ ...rd, grade: "B" }, ...rest.map((r) => ({ ...r, grade: "C" }))] });
  assert.deepEqual([right.checks.decision, note(right)], ["right", ["Better answer: you reset past the stick to the dagger behind it."]]);
  assert.equal(right.release, "Right read.");
  // The dagger as a sound read: the tape names another man as the answer, and nothing praises a better one.
  const sound = card({ ...an, reads: [{ ...rest[0], grade: "B", value: Math.max(rest[0].value, 1) }, { ...rd, grade: "A", int: 0 }, ...rest.slice(1)] });
  assert.equal(sound.checks.decision, "sound");
  assert.deepEqual(note(sound), [], sound.notes.join(" / "));
  assert.match(sound.release, /^The answer was /);
  assert.deepEqual([right.checks.presnap, sound.checks.presnap], [0, 0], "no credit at the line for a throw to the dagger");
  // With no answer key (a play graded from the field), the throw is what it is: no half point for the mechanic, and
  // no reason about a call he didn't make.
  const unkeyed = m.grading.gradeSnap(pressRead(m, game, sc, null, dagger, rd.idealT));
  assert.ok(["right", "sound"].includes(unkeyed.checks.decision), `the field has the dagger ${unkeyed.checks.decision}`);
  assert.equal(unkeyed.checks.presnap, 0);
  assert.ok(!/the call at the line beat the look/.test(unkeyed.why), unkeyed.why);
  // Clearly worse, there was never a note.
  assert.deepEqual(note(card({ ...an, reads: [{ ...rest[0], grade: "B" }, { ...rd, grade: "C", int: 0 }, ...rest.slice(1)] })), []);
});

test("play grades: a snap moment that changes the answer's route grades the throw he made (Reid's All-Go Special: snapped in the jet motion, the seam is a flat)", async () => {
  const m = await load();
  const playbooks = await sim("playbooks.js");
  // A Reid All-Go Special whose key throws H's seam after the jet motion, worth more than the answer in the motion: the first such seed.
  const base = {
    seed: 30, los: 19, ballX: 29.750333333333337, dir: -1, down: 3, togo: 7, formation: "gunTrey", concept: "allGoSpecial", kill: "mesh", coverage: "cover1",
    terminology: "westCoast", weather: { kind: "clear", mph: 1, wind: { x: 0.35806529854999153, y: 0.07591582939041838 } }, runCredibility: 0.6243637554347514,
    opponent: null, auto: true, formationRepeat: false, noPickOnRightRead: true, knobs: m.knobs.KNOBS,
    book: playbooks.bookSetup("reid", playbooks.PLAYBOOKS.reid.plays.find((p) => p.name === "All-Go Special")),
  };
  const worth = (rd) => m.grading.readWorth(base, rd).value;
  let found = null;
  let tried = 0;
  for (let seed = 30; seed < 400 && tried < 24 && !found; seed++) {
    for (const coverage of ["cover2", "cover3", "cover1"]) {
      const su = { ...base, seed, coverage };
      const probe = m.engine.createSnap(su);
      if (probe.motionType !== "jet" || probe.motionMan !== "o_H") continue;
      tried++;
      const an = m.oracle.analyzeSnap(su);
      const rd = an && an.reads[0];
      const moved = an && an.inMotion;
      if (!rd || rd.id !== "o_H" || rd.route !== "bendSeam" || rd.air < LADDER.deep || worth(rd) < 1) continue;
      if (!moved || !moved.bestId || moved.twin || worth(moved.reads[0]) >= worth(rd)) continue;
      const s = playAnswer(m, su, rd, null, an);
      if (!s.throwInfo || s.throwInfo.targetId !== rd.id || !s.ball || !s.ball.aim) continue;
      found = { su, an };
      break;
    }
  }
  assert.ok(found, `a seed whose key throws H's deep seam, worth more than the answer in the motion (${tried} tried)`);
  const { su, an } = found;
  const rd = an.reads[0];
  assert.ok(rd.id === "o_H" && rd.route === "bendSeam" && rd.air >= LADDER.deep, `the key throws H's seam: ${rd.id} ${rd.route} ${rd.air}`);
  const routesOf = await sim("routes.js");
  // Snapped at once, H is still in his jet motion and runs the flat: that snap has its own key.
  assert.ok(an.inMotion && an.inMotion.bestId, "the key studies the snap taken in the motion");
  const s = playAnswer(m, su, rd, null, an);
  assert.equal(s.byId[rd.id].route.key, "flat", "snapped at once, the seam is a flat");
  assert.ok(s.snapInMotion && s.analysis === an.inMotion, "and the snap takes the in-motion key");
  assert.equal(m.engine.keyAtSnap(s, an), an.inMotion, "as does a key that lands after the snap (first person's, off-thread)");
  assert.ok(!an.inMotion.reads.some((r) => r.id === "o_H" && r.route === "bendSeam"), "which never throws the seam he didn't run");
  const g = m.grading.gradeSnap(s);
  assert.ok(s.ball.aim.y - s.los < 8 && g.play <= 0.5, `a short flat is no seam's dime: ${g.play} ${g.why}`);
  assert.equal(g.best.snapMoved, undefined, "the box's answer is the in-motion key's, so nothing to explain");
  // But waiting was worth more, and the snap was his: the box says so, and the day's ceiling holds the seam.
  const setWorth = m.grading.readWorth(s, rd).value;
  assert.ok(setWorth > m.grading.readWorth(s, an.inMotion.reads[0]).value, "the seam is worth more than the in-motion answer");
  assert.equal(g.best.waited, `Snapped with H in motion. Let him set and the answer is H on the ${routesOf.ROUTES[rd.route].name.toLowerCase()}, worth ${m.grading.playText(setWorth)}.`);
  assert.equal(g.ceiling, setWorth, "the ceiling is the better of the two keys");
  // The in-motion key's answer, thrown on its moment, earns its worth.
  const a = an.inMotion.reads[0];
  const sa = playAnswer(m, su, a, null, an);
  const ga = m.grading.gradeSnap(sa);
  assert.equal(ga.best.id, a.id);
  if (ga.checks.verdict === "on" && !(ga.checks.presnap < 0)) assert.equal(ga.play, ga.answerWorth, `${ga.play} ${ga.why}`);
  // Where the answer once he is set is the same man on the same route, only worth more, the box doesn't name him twice.
  sa.setKey = { ...an, reads: [{ ...a, air: 30, window: 9 }] };
  const gs = m.grading.gradeSnap(sa);
  assert.equal(gs.best.waited, `Snapped with H in motion. Let him set and it is worth ${m.grading.playText(m.grading.readWorth(sa, sa.setKey.reads[0]).value)}.`);
  assert.equal(gs.play, ga.play, "words only");
  // Snapped once he is set, the seam is there, as the first key says.
  const set = playAnswer(m, su, rd, 12, an);
  assert.ok(!set.snapInMotion && set.analysis === an && set.byId[rd.id].route.key === "bendSeam", "snapped at 12 he runs the seam on the first key");
});

test("the answer box: when the moment he snapped changed the route the key threw to, the box keeps the key's answer and says what he ran instead and what it was worth here", async () => {
  const m = await load();
  const routes = await sim("routes.js");
  // Daily snaps whose answer runs another route when snapped at once (a man still in jet motion), found by that and not by date.
  // The box's sentence is the fallback for a key with no in-motion study (the key here has it taken off); with it, the box is the in-motion key's answer (below).
  const ka = await sim("key-answer.js");
  const { createRng } = await sim("rng.js");
  const found = [];
  let plain = 0;
  const look = (game, sc, an, where) => {
    const a = an && an.reads[0];
    if (!a || !a.route || an.calls) return;
    const s = pressRead(m, game, sc, an, a.id, a.idealT);
    if (!s.throwInfo || s.throwInfo.targetId !== a.id) return;
    const g = m.grading.gradeSnap(s);
    if (!g.best || g.best.id !== a.id) return;
    if (s.byId[a.id].route.key === a.route) {
      // The usual snap: the box is the key's answer and nothing more.
      plain++;
      assert.equal(g.best.snapMoved, undefined, where);
      return;
    }
    found.push({ game, sc, an, a, s, g, where });
  };
  const bare = (an) => an && { ...an, inMotion: undefined };
  // The same key led by the man in jet motion, where the draw's answer was someone else.
  const ledByMover = (game, sc) => {
    const an = sc.analysis;
    if (!an || !an.inMotion || an.calls || !ka.keyHasAnswer(an.inMotion)) return null;
    const mover = m.engine.createSnap(m.game.snapSetup(game, sc)).motionMan;
    const rd = an.reads.find((r) => r.id === mover);
    if (!rd || !rd.route || rd.route === "flat") return null;
    const value = Math.max(an.reads[0].value, 0.6) + 0.1;
    return { ...bare(an), bestId: rd.id, beaten: false, twin: undefined, reads: [{ ...rd, grade: "B", value, comp: Math.max(rd.comp, 0.75), int: 0 }, ...an.reads.filter((r) => r !== rd).map((r) => ({ ...r, grade: "C" }))] };
  };
  const seen = [];
  for (let day = 1; day <= 4 && plain < 10; day++) {
    const dateKey = new Date(Date.UTC(2026, 11, 10 + day)).toISOString().slice(0, 10);
    const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook: "reid" });
    for (const sc of game.scenarios) {
      const where = `reid ${dateKey} ${sc.concept}`;
      seen.push({ game, sc, where });
      look(game, sc, bare(sc.analysis), where);
    }
  }
  for (const { game, sc, where } of seen) {
    if (found.length) break;
    const an = ledByMover(game, sc);
    if (an) look(game, sc, an, where);
  }
  // None in those Dailies: a Reid dropback drawn with jet motion called.
  const { game } = seen[0];
  const from = seen[0].sc;
  const plays = (await sim("playbooks.js")).bookPackages("reid").filter((p) => p.play.type === "dropback");
  for (let k = 0; k < 12 && !found.length; k++) {
    const sc = { ...m.game.buildScenario(createRng(`jet:${k}`), { daily: true, down: 1, togo: 10, los: 35, ballX: from.ballX, weather: from.weather, runCredibility: from.runCredibility }, game.knobs, { package: plays[k % plays.length], coverage: "cover3" }), motion: { type: "jet" } };
    sc.analysis = m.oracle.analyzeSnap(m.game.snapSetup(game, sc), { variants: 8 });
    const an = ledByMover(game, sc);
    if (an) look(game, sc, an, `reid drawn ${k} ${sc.concept}`);
  }
  assert.ok(found.length >= 1 && plain >= 10, `${found.length} snaps whose moment changed the answer's route, ${plain} that didn't`);
  for (const { game, sc, an, a, s, g, where } of found) {
    const p = s.byId[a.id];
    const ran = p.route.name.toLowerCase();
    // The box's answer is what the key threw, at the key's worth.
    assert.equal(g.best.route, routes.ROUTES[a.route].name, where);
    assert.notEqual(g.best.route.toLowerCase(), ran, where);
    assert.equal(g.answerWorth, m.grading.readWorth(s, a).value);
    // And in plain words what he ran because of when he snapped, and what the throw to him was worth here.
    const said = g.best.snapMoved.match(/^Snapped during his jet motion, (\S+) ran the ([a-z ]+) instead, worth (\S+) here\.$/);
    assert.ok(said, `${where}: ${g.best.snapMoved}`);
    assert.deepEqual([said[1], said[2]], [p.label, ran], where);
    assert.ok(p.jetSnap, where);
    // On time and with nothing else charged, that worth is the card's grade.
    if (g.checks.verdict === "on" && !(g.checks.presnap < 0)) assert.equal(said[3], m.grading.playText(g.play), `${where}: ${g.play} ${g.why}`);
    // Thrown to another man, the box still says what the answer's man ran, with no worth for a throw that wasn't made.
    const other = an.reads.find((r) => r.id !== a.id);
    if (other) {
      const o = m.grading.gradeSnap(pressRead(m, game, sc, an, other.id, other.idealT));
      if (o.best && o.best.id === a.id && o.best.snapMoved) assert.equal(o.best.snapMoved, `Snapped during his jet motion, ${p.label} ran the ${ran} instead.`, where);
    }
    // With the in-motion key the snap is graded on what he ran: the box is that key's answer, with nothing to explain.
    const full = sc.analysis.inMotion;
    assert.ok(full && full.bestId, `${where}: the key studies the snap in the motion`);
    const fa = full.reads[0];
    const fs = pressRead(m, game, sc, sc.analysis, fa.id, fa.idealT);
    const fg = m.grading.gradeSnap(fs);
    assert.ok(fs.analysis === full && fg.best && fg.best.id === fa.id && fg.best.snapMoved === undefined, `${where}: ${fg.best && fg.best.snapMoved}`);
    assert.equal(fg.best.route, fs.byId[fa.id].route.name, `${where}: the box names the route he ran`);
  }
  // The card prints it after the answer.
  assert.ok(require("node:fs").readFileSync(path.join(__dirname, "..", "qb", "js", "ui", "panels.js"), "utf8").includes("g.best.snapMoved"));
});

test("Two-Man: the trail men sit on the inside hip and undercut a slant, so it's no better for the offense than against Cover 1, in completion or after the catch", async () => {
  const m = await load();
  const { command, step, createSnap } = m.engine;
  const slants = (coverage) => {
    const t = { n: 0, comp: 0, yac: 0 };
    for (let seed = 700; seed < 712; seed++) {
      const su = { seed, knobs: m.knobs.KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "slantFlat", kill: "slantFlat", coverage, auto: true };
      for (const id of createSnap(su).offense.filter((p) => p.routeKey === "slant").map((p) => p.id)) {
        for (let v = 1; v <= 4; v++) {
          const s = createSnap({ ...su, throwSeed: v });
          command(s, { type: "snap" });
          let thrown = false;
          for (let k = 0; k < 1500 && s.phase !== "dead"; k++) {
            if (!thrown && s.phase === "live" && s.t >= 0.6) thrown = command(s, { type: "throw", id, throwType: "bullet" });
            step(s);
          }
          if (!thrown) continue;
          t.n++;
          if (s.result.kind === "complete") {
            t.comp++;
            t.yac += s.result.yards - (s.catchPoint.y - s.los);
          }
        }
      }
    }
    return { comp: t.comp / t.n, yac: t.yac / Math.max(1, t.comp) };
  };
  const two = slants("twoMan");
  const one = slants("cover1");
  assert.ok(two.comp <= one.comp + 0.03, `complete ${two.comp.toFixed(2)} against Two-Man, ${one.comp.toFixed(2)} against Cover 1`);
  assert.ok(two.yac <= one.yac + 1, `${two.yac.toFixed(1)} after the catch against Two-Man, ${one.yac.toFixed(1)} against Cover 1`);
});

test("the picture is the contest at the catch point, for every throw: the bracketed post reads covered, and late in the down Yankee's deep cross stays covered both with everyone kept in and when only a checkdown is released (HC1 cases 7 and 8)", async () => {
  const m = await load();
  const { command, step, createSnap, readSnapshot } = m.engine;
  const base = { los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, knobs: m.knobs.KNOBS, auto: true };
  let posts = 0;
  for (let seed = 500; seed < 506; seed++) {
    const post = m.oracle.analyzeSnap({ ...base, seed, formation: "aceTwins", concept: "burnerPost", kill: "burnerPost", coverage: "cover3", protection: "max" }, { variants: 2 });
    for (const rd of post.reads.filter((r) => r.route === "post")) {
      posts++;
      assert.ok(rd.openAtIdeal < 0.7, `seed ${seed}: the post reads ${rd.openAtIdeal.toFixed(2)} with the deep third on top of it`);
    }
  }
  assert.ok(posts >= 5, `${posts} posts studied`);
  // Yankee's deep cross against Cover 3 late in the down: a checkdown at 7 on 3 does not switch off spare-defender help.
  // Read over the 0.4 s from the last beat, where the cross has got to where the old 2.9 s found it. On the measured
  // model a defender standing on a ball caught 16 yd downfield reads 0.35 and one running in stride with it about
  // 0.55, so "covered" is asked of the contest itself: the first defender is within about a yard of the catch on
  // average, the picture shows that as tight or covered, and releasing the checkdown leaves it as it was.
  const at = (protection) => {
    let open = 0;
    let room = 0;
    let n = 0;
    for (let seed = 500; seed < 508; seed++) {
      const s = createSnap({ ...base, seed, formation: "iPro", concept: "yankee", kill: "yankee", coverage: "cover3", protection });
      command(s, { type: "snap" });
      const cross = s.receivers.find((r) => r.routeKey === "deepCross");
      for (const after of [0, 0.2, 0.4]) {
        for (let k = 0; k < 600 && s.phase === "live" && s.t < s.lastBeat + after; k++) step(s);
        if (s.phase !== "live") break;
        const x = readSnapshot(s).find((q) => q.id === cross.id);
        const c = m.engine.catchContest(s, cross);
        if (x && c) (open += x.open), (room += c.room), n++;
      }
    }
    assert.ok(n >= 18, `${protection}: ${n} looks at the deep cross`);
    return { open: open / n, room: room / n };
  };
  const kept = at("max");
  const released = at("check");
  const said = `the deep cross from the last beat reads ${kept.open.toFixed(2)} (${kept.room.toFixed(2)} yd) kept in, ${released.open.toFixed(2)} (${released.room.toFixed(2)} yd) with checkdown released`;
  assert.ok(kept.room < 1.2 && released.room < 1.2, said);
  assert.ok(kept.open < 0.6 && released.open < 0.6, said);
  assert.ok(released.open < kept.open + 0.15, said);
});

test("max protect: with everyone in and two routes out, the coverage helps on them through the whole down, so against plain coverage the best throw at any moment doesn't beat the same call with the back released (HC1 case 7, Yankee)", async () => {
  const m = await load();
  const { command, step, createSnap, autoThrowType } = m.engine;
  const throwAt = (su, id, at, throwSeed) => {
    const s = createSnap({ ...su, throwSeed });
    command(s, { type: "snap" });
    let thrown = false;
    for (let k = 0; k < 3000 && s.phase !== "dead"; k++) {
      if (!thrown && s.phase === "live" && s.ball.state === "held" && s.t >= at) {
        thrown = command(s, { type: "throw", id, throwType: autoThrowType(s, s.byId[id]) });
        if (!thrown) return null;
      }
      step(s);
    }
    return thrown ? s : null;
  };
  // Each route thrown every 0.3 s from 2.0 to 3.8 s, two throws each: the best on the snap.
  const best = (su) => {
    const probe = createSnap(su);
    command(probe, { type: "snap" });
    for (let k = 0; k < 30; k++) step(probe);
    let top = 0;
    for (const r of probe.receivers.filter((x) => x.route && !x.route.block)) {
      for (let at = 2.0; at <= 3.81; at += 0.3) {
        let y = 0;
        let n = 0;
        for (const v of [1, 2]) {
          const s = throwAt(su, r.id, at, v);
          if (!s) break;
          n++;
          if (s.result.kind === "complete") y += s.result.yards;
        }
        if (n) top = Math.max(top, y / n);
      }
    }
    return top;
  };
  const su = (coverage, seed, protection) => ({ seed, knobs: m.knobs.KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "iPro", concept: "yankee", kill: "yankee", coverage, auto: true, ...(protection ? { protection } : {}) });
  for (const coverage of ["cover3", "cover1", "cover2"]) {
    let kept = 0;
    let released = 0;
    for (const seed of [500, 501, 502]) {
      kept += best(su(coverage, seed));
      released += best(su(coverage, seed, "check"));
    }
    // (With the deep men on top of every vertical, the released call is covered too: within the
    // noise of three snaps and two throws, about 2 yards.)
    assert.ok(kept / 3 < released / 3 + 2, `${coverage}: kept in ${(kept / 3).toFixed(1)} at best, released ${(released / 3).toFixed(1)}`);
  }
  // The deep cross late against Cover 3: somebody is there to tackle him.
  let yac = 0;
  let caught = 0;
  for (const seed of [500, 501, 502, 503]) {
    const s0 = createSnap(su("cover3", seed));
    const cross = s0.offense.find((p) => p.routeKey === "deepCross");
    for (const v of [1, 2]) {
      const s = throwAt(su("cover3", seed), cross.id, 3.4, v);
      if (s && s.result.kind === "complete") {
        caught++;
        yac += s.result.yards - (s.catchPoint.y - s.los);
      }
    }
  }
  assert.ok(!caught || yac / caught < 12, `the deep cross at 3.4 s against Cover 3: ${(yac / Math.max(1, caught)).toFixed(1)} after the catch on ${caught} catches`);
});

test("play grades: holding past the answer and then running or throwing on the move is -0.5 plus what he makes of it, never more than the answer was worth", async () => {
  const m = await load();
  const { command, step, readyToSnap, readSnapshot, autoThrowType } = m.engine;
  const OPT = { protectionCalls: true, scramble: true, fullCall: true };
  let n = 0;
  for (const [book, dateKey] of [["mcvay", "2026-12-08"], ["shanahan", "2026-12-09"], ["mccarthy", "2026-12-10"]]) {
    const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook: book, terminology: "book", snapOptions: OPT });
    for (const sc of game.scenarios) {
      const setup = m.game.snapSetup(game, sc);
      const s0 = m.engine.createSnap(setup);
      if (s0.drop.option || s0.drop.run || s0.drop.rpo || s0.drop.fake || s0.drop.boot) continue;
      const an = m.oracle.analyzeSnap(setup, { variants: 6 });
      if (!an || !an.bestId || an.calls || an.reads[0].value < 0.25) continue;
      const past = an.reads[0].idealT + m.knobs.KNOBS.rhythmWidth + 0.5;
      for (const then of ["run", "throw"]) {
        const s = m.engine.createSnap(setup);
        s.analysis = an;
        command(s, { type: "set" });
        for (let i = 0; i < 2000 && s.phase === "presnap"; i++) {
          if (s.playClock < 18 && readyToSnap(s)) command(s, { type: "hut" });
          step(s);
        }
        let left = 0;
        let done = false;
        for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
          if (!left && s.phase === "live" && s.qbSet && s.t > past + 0.1 && command(s, { type: "escape", dir: 1 })) left = s.t;
          if (left && !done && then === "run" && s.t > left + 0.6) done = !!command(s, { type: "run" });
          if (left && !done && then === "throw" && s.t > left + 0.9 && s.phase === "live") {
            const o = readSnapshot(s).sort((a, b) => b.open - a.open)[0];
            done = !!(o && command(s, { type: "throw", id: o.id, throwType: autoThrowType(s, s.byId[o.id]) }));
          }
          if (s.qbRunner && s.qb.y > s.los + 6) command(s, { type: "slide" });
          step(s);
        }
        if (!left || s.result.kind === "sack") continue;
        n++;
        const g = m.grading.gradeSnap(s);
        assert.ok(/^Held it: /.test(g.why), `${book} ${sc.concept} ${then}: ${g.why}`);
        assert.ok(g.play <= g.answerWorth, `${sc.concept} ${then}: ${g.play} over the answer's ${g.answerWorth}: ${g.why}`);
        if (then === "run") assert.equal(g.play, Math.min(g.answerWorth, -0.5 + (s.result.td && s.result.yards >= 10 ? 1 : s.result.yards >= s.togo ? 0.5 : 0)), g.why);
      }
    }
  }
  assert.ok(n >= 6, `${n} held-past snaps played`);
});

test("play grades: a press after the allowance sacked in the windup is the hold and the sack; a choice to leave is timed at the press that opened it (decidedAt)", async () => {
  const m = await load();
  const { command, step, readyToSnap } = m.engine;
  const OPT = { protectionCalls: true, scramble: true, fullCall: true };
  let sacked = 0;
  let timed = 0;
  for (const [book, dateKey] of [["mcvay", "2026-12-08"], ["shanahan", "2026-12-09"], ["mccarthy", "2026-12-10"], ["reid", "2026-12-11"]]) {
    const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook: book, terminology: "book", snapOptions: OPT });
    for (const sc of game.scenarios) {
      const setup = m.game.snapSetup(game, sc);
      const s0 = m.engine.createSnap(setup);
      if (s0.drop.option || s0.drop.run || s0.drop.rpo || s0.drop.fake || s0.drop.boot) continue;
      const an = m.oracle.analyzeSnap(setup, { variants: 6 });
      if (!an || !an.bestId || an.calls || an.reads[0].value < 0.25) continue;
      const limit = an.reads[0].idealT + m.knobs.KNOBS.rhythmWidth + 0.5;
      const play = (fn) => {
        const s = m.engine.createSnap(setup);
        s.analysis = an;
        command(s, { type: "set" });
        for (let i = 0; i < 2000 && s.phase === "presnap"; i++) {
          if (s.playClock < 18 && readyToSnap(s)) command(s, { type: "hut" });
          step(s);
        }
        for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
          fn(s);
          if (s.qbRunner && s.qb.y > s.los + 6) command(s, { type: "slide" });
          step(s);
        }
        return s;
      };
      // Held, then pressed with the rusher arriving: sacked in the windup.
      let pressed = false;
      const late = play((s) => {
        if (!pressed && s.phase === "live" && s.t > limit + 0.2 && s.pressure.ttc < 0.3) pressed = !!m.engine.command(s, { type: "throw", id: an.bestId, throwType: "bullet" });
      });
      if (pressed && late.result.kind === "sack" && !late.throwInfo) {
        sacked++;
        const g = m.grading.gradeSnap(late);
        assert.ok(g.play <= -1 && /^Held it/.test(g.why), `${book} ${sc.concept}: ${g.play} ${g.why}`);
      }
      // Leaving after the allowance, chosen inside it: not a hold.
      let left = false;
      const chose = play((s) => {
        if (!left && s.phase === "live" && s.qbSet && s.t > limit + 0.1) left = !!command(s, { type: "escape", dir: 1, decidedAt: limit - 0.2 });
        if (left && s.t > limit + 0.8 && !s.qbRunner) command(s, { type: "run" });
      });
      if (left && chose.scramble && chose.result.kind === "scramble") {
        timed++;
        assert.ok(!/^Held it/.test(m.grading.gradeSnap(chose).why), `${book} ${sc.concept}: timed at the press that opened the choice`);
      }
    }
  }
  assert.ok(timed >= 3, `${timed} choices timed`);
  assert.ok(sacked + timed >= 4, `${sacked} sacked in the windup`);
});

test("the day's grade: 70 for a day of expected plays, 90s only with plays above it, and a danger play keeps it out of the 90s", async () => {
  const m = await load();
  const { dayGrade, bandOf } = m.grading;
  assert.equal(dayGrade([0, 0, 0, 0, 0]), 70);
  assert.equal(bandOf(dayGrade([0, 0, 0, 0, 0])), "Above average");
  assert.ok(dayGrade([1, 1, 0.5, 0.5, 1]) >= 90);
  assert.ok(dayGrade([2, 2, 2, 2, -1]) < 90, "one danger play keeps a day out of the 90s");
  assert.equal(dayGrade([null, 0.5]), dayGrade([0.5]), "a called handoff isn't graded");
  assert.equal(dayGrade([null]), null);
  assert.equal(dayGrade([-0.5, -0.5, -0.5, -0.5, -0.5]), 45, "a minus weighs more than a plus: five of them are poor");
  assert.equal(dayGrade([0.5, -0.5]), 65);
  const { dayCeiling } = m.grading;
  const perfect = dayCeiling([{ play: 0.5, ceiling: 0.5 }, { play: 0, ceiling: 0 }, { play: null, ceiling: null }]);
  assert.deepEqual(perfect, { grade: 77.5, best: 77.5, perfect: true });
  const short = dayCeiling([{ play: 0, ceiling: 1 }, { play: 0.5, ceiling: 0.5 }]);
  assert.deepEqual(short, { grade: 77.5, best: 92.5, perfect: false });
  assert.equal(dayCeiling([{ play: 1, ceiling: 0 }]).best, 70, "the best possible is every snap at its ceiling, never lifted to the grade he got");
});

test("play-action with both backs in and nobody underneath is called with the back checking and releasing; first person's long call says so", async () => {
  const m = await load();
  const playbooks = await sim("playbooks.js");
  const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey: "2026-12-15", playbook: "johnson" });
  for (const [book, name, formation] of [["johnson", "PA Crossers", "iPro"], ["shanahan", "Drift", "iPro"], ["johnson", "Long-Fake Dig", "aceTwins"]]) {
    const play = playbooks.PLAYBOOKS[book].plays.find((p) => p.name === name);
    const sc = { ...game.scenarios[0], concept: play.concept, kill: "slantFlat", formation, book, play: { name: play.name, type: play.type } };
    const su = m.game.snapSetup(game, sc);
    assert.equal(su.protection, "check", name);
    const s = m.engine.createSnap(su);
    const back = s.byRole.rb;
    assert.equal(back.routeKey, "checkdown", `${name}: the back checks and releases`);
    assert.equal(s.reads.at(-1).id, back.id, "the last look");
    assert.ok(!s.call.some((t) => /Check/.test(t.text)), "QB1's call doesn't spell it out");
    const full = m.engine.createSnap(m.game.snapSetup({ ...game, options: { ...game.options, snapOptions: { fullCall: true } } }, sc));
    assert.ok(full.call.some((t) => t.text === `${back.label} Check`), `${name}: the long call tags "${back.label} Check"`);
  }
  // A shot that keeps its backs in on purpose is called as drawn.
  const yankee = playbooks.PLAYBOOKS.shanahan.plays.find((p) => p.name === "Yankee");
  assert.equal(m.game.snapSetup(game, { ...game.scenarios[0], concept: yankee.concept, formation: "iPro", book: "shanahan", play: { name: yankee.name, type: yankee.type } }).protection, undefined);
});

test("a back or tight end kept in picks up a blitzer from depth: no rusher he has gets to the quarterback untouched", async () => {
  const m = await load();
  for (const formation of ["gunTrips", "gunBunch", "gunTrey", "gunDoubles"]) for (const coverage of ["cover1Dog", "fireZone", "cover0", "cover1Blitz"]) for (const slide of [-1, 1]) for (const dir of [-1, 1]) for (let k = 0; k < 2; k++) {
    const s = m.engine.createSnap(setup(m, { seed: 600 + k, dir, slide, formation, concept: "allGoSpecial", kill: "allGoSpecial", coverage }));
    m.engine.command(s, { type: "maxProtect" });
    m.engine.command(s, { type: "snap" });
    const engaged = new Set();
    for (let i = 0; i < 150 && s.phase !== "dead"; i++) {
      m.engine.step(s);
      for (const r of s.rushers) {
        if (r.rush.phase === "engaged") engaged.add(r.id);
        const b = r.rush.blockerId && s.byId[r.rush.blockerId];
        if (b && b.pos !== "OL" && !engaged.has(r.id)) assert.ok(Math.hypot(r.x - s.qb.x, r.y - s.qb.y) >= 1.5, `${formation} vs ${coverage}, slide ${slide}: the ${r.role} ran past ${b.label} untouched at ${s.t.toFixed(2)} s`);
      }
    }
  }
});

test("custom alignments: every legal (personnel, shell, qb) puts 11 legal men in bounds and plays to a whistle; illegal picks give reasons", async () => {
  const m = await load();
  const { PERSONNEL, ALIGNMENT_SHELLS, QB_DEPTHS, alignmentIllegalReason, buildAlignment, baseFormationFor, motionIllegalReason } = m.offense;
  let legalCount = 0;
  for (const personnel of Object.keys(PERSONNEL)) {
    for (const shell of Object.keys(ALIGNMENT_SHELLS)) {
      for (const qb of QB_DEPTHS) {
        const err = alignmentIllegalReason({ personnel, shell, qb });
        if (err) {
          assert.ok(typeof err === "string" && err.length > 3, `${personnel}/${shell}/${qb}`);
          assert.throws(() => buildAlignment({ personnel, shell, qb }));
          continue;
        }
        legalCount += 1;
        for (const condensed of [false, true]) {
          const backSides = qb === "gun" && shell !== "empty" ? [-1, 1] : [-1];
          for (const backSide of backSides) {
            const alignment = buildAlignment({ personnel, shell, qb, condensed, backSide });
            assert.equal(alignment.skill.length, 5, `${personnel}/${shell}/${qb}`);
            assert.equal(alignment.skill.filter((sk) => sk.onBall).length, 2, `${personnel}/${shell}/${qb}: strictly 2 skill on LOS`);
            assert.equal(new Set(alignment.skill.map((sk) => sk.role)).size, 5, `${personnel}/${shell}/${qb}: unique roles`);
            assert.equal(new Set(alignment.skill.map((sk) => sk.label)).size, 5, `${personnel}/${shell}/${qb}: unique labels`);
            const backs = alignment.skill.filter((sk) => sk.pos === "RB" || sk.pos === "FB").length;
            const ends = alignment.skill.filter((sk) => sk.pos === "TE").length;
            assert.equal(`${backs}${ends}`, personnel, `${personnel}/${shell}/${qb}: personnel match`);
            const s = m.engine.createSnap(setup(m, { formation: baseFormationFor({ personnel, shell, qb }), alignment, concept: "curlFlat", kill: "stick", auto: true }));
            assert.equal(s.offense.length, 11);
            assert.equal(s.defense.length, 11);
            for (const p of [...s.offense, ...s.defense]) {
              assert.ok(p.x > 0 && p.x < 160 / 3, `${personnel}/${shell}/${qb} ${p.id} x=${p.x}`);
            }
            for (const p of s.offense) assert.ok(p.y <= s.los, `${personnel}/${shell}/${qb} ${p.id} offside`);
          }
        }
      }
    }
  }
  assert.ok(legalCount >= 70, `expected broad legal formation matrix, got ${legalCount}`);
  assert.ok(alignmentIllegalReason({ personnel: "11", shell: "empty", qb: "center" }));
  assert.ok(alignmentIllegalReason({ personnel: "11", shell: "i", qb: "center" }));
  assert.ok(alignmentIllegalReason({ personnel: "21", shell: "i", qb: "gun" }));
  assert.ok(alignmentIllegalReason({ personnel: "10", shell: "trey", qb: "gun" }));
  assert.ok(alignmentIllegalReason({ personnel: "11", shell: "doubles", qb: "center", backSide: 1 }));
  // Motion legality reasons: on-ball can't motion, deep back can't jet, orbit needs gun/pistol, shift needs inline TE.
  const uc = buildAlignment({ personnel: "11", shell: "doubles", qb: "center" });
  assert.ok(motionIllegalReason(uc, "jet", "b1"), "on-ball WR cannot motion");
  assert.ok(motionIllegalReason(uc, "orbit", "b2"), "orbit needs gun or pistol");
  assert.ok(motionIllegalReason(uc, "jet", "rb"), "deep back cannot jet");
  assert.equal(motionIllegalReason(uc, "shift", "f2"), null, "inline TE can shift");
  const gun10 = buildAlignment({ personnel: "10", shell: "doubles", qb: "gun" });
  assert.ok(motionIllegalReason(gun10, "shift"), "10 personnel has no inline TE to shift");
  assert.equal(motionIllegalReason(gun10, "orbit", "b2"), null, "off-ball slot can orbit from gun");
  // runRead respects opt-in look.empty and look.qb (including pistol).
  const sit = { down: 1, togo: 10, los: 35 };
  assert.equal(m.defense.runRead(sit, { personnel: "12", formation: "gunFlex12", empty: true }), 0.03);
  const rGun = m.defense.runRead(sit, { personnel: "11", qb: "gun" });
  const rPistol = m.defense.runRead(sit, { personnel: "11", qb: "pistol" });
  const rUc = m.defense.runRead(sit, { personnel: "11", qb: "center" });
  assert.ok(rGun < rPistol && rPistol < rUc, `pistol runRead (${rPistol}) sits between gun (${rGun}) and center (${rUc})`);
});

test("custom play and route mods: depth and back release side are priced by the engine, and all custom families reach a whistle", async () => {
  const m = await load();
  const { buildRoutePath, ROUTE_DEPTH, routeDepthReason, routeBreakReason } = m.routes;
  const { buildAlignment, baseFormationFor } = m.offense;
  // Depth override shifts break depth and updates route depth band.
  const shallowDig = buildRoutePath("dig", 1, 44, 30, { depth: 8 });
  const deepDig = buildRoutePath("dig", 1, 44, 30, { depth: 18 });
  assert.ok(Math.abs((shallowDig.pts[0].y - 30) - 8) < 0.01);
  assert.ok(Math.abs((deepDig.pts[0].y - 30) - 18) < 0.01);
  assert.equal(deepDig.depth, "deep");
  assert.ok(ROUTE_DEPTH.out && ROUTE_DEPTH.curl && ROUTE_DEPTH.post);
  assert.ok(routeDepthReason("go"), "vertical has no custom depth");
  assert.ok(routeDepthReason("block"), "block has no custom depth");
  assert.equal(routeDepthReason("dig"), null);
  assert.equal(routeBreakReason("dig", false), null);
  assert.equal(routeBreakReason("flat", true), null);
  assert.ok(routeBreakReason("go", false), "vertical has no break side");
  // Back release side flips left vs right.
  const flatL = buildRoutePath("flat", 1, 26.6, 30, { side: -1 });
  const flatR = buildRoutePath("flat", 1, 26.6, 30, { side: 1 });
  assert.ok(flatL.pts[2].x < 26.6 && flatR.pts[2].x > 26.6);
  // Every custom play family plays cleanly to a whistle.
  const alignment = buildAlignment({ personnel: "11", shell: "trips", qb: "pistol", condensed: true });
  const cases = [
    { name: "Quick", family: "quick", routes: { f1: "slant", f2: "flat", f3: "seam", b1: "hitch", rb: "checkdown" }, routeMods: { f1: { depth: 4 }, b1: { depth: 7 }, rb: { side: -1 } }, reads: ["f1", "f2", "b1", "rb"], hot: "f2" },
    { name: "Dropback", family: "dropback", routes: { f1: "post", f2: "dig", f3: "shallow", b1: "comeback", rb: "flat" }, routeMods: { f2: { depth: 15 }, rb: { side: -1 } }, reads: ["f1", "f2", "f3", "rb"], hot: "f3" },
    { name: "PA Shot", family: "pa", drop: "paShot", routes: { f1: "post", f2: "deepCross", f3: "block", b1: "go", rb: "block" }, reads: ["f1", "f2", "b1"], hot: "f2", holdEyes: "f2" },
    { name: "Boot", family: "boot", drop: "paBoot", bootSide: 1, routes: { f1: "corner", f2: "deepCross", f3: "flat", b1: "go", rb: "block" }, reads: ["f1", "f2", "f3"], hot: "f3" },
    { name: "RPO", family: "rpo", drop: "rpo", routes: { f1: "slant", f2: "bubble", f3: "seam", b1: "hitch", rb: "mesh" }, reads: ["f1", "f2", "b1"], hot: "f2", runType: "wideZone" },
    { name: "Screen", family: "screen", drop: "screenDrift", routes: { f1: "go", f2: "stalk", f3: "stalk", b1: "go", rb: "screen" }, reads: ["rb", "f1"], hot: "rb" },
    { name: "Run", family: "run", drop: "handoff", routes: { f1: "stalk", f2: "stalk", f3: "block", b1: "stalk", rb: "mesh" }, reads: [], runType: "power" },
  ];
  for (const cp of cases) {
    const s = m.engine.createSnap(setup(m, {
      formation: baseFormationFor(alignment),
      alignment,
      concept: "curlFlat",
      kill: "stick",
      customPlay: cp,
      runType: cp.runType,
      runSide: 1,
      auto: true,
    }));
    m.engine.command(s, { type: "snap" });
    let thrown = false;
    for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
      if (!thrown && cp.family !== "run" && s.phase === "live" && s.reads.length && s.t >= 1.5 && s.ball.state === "held" && (!s.drop.rpo || s.t >= s.drop.mesh)) {
        m.engine.command(s, { type: "throw", id: s.reads[0].id, throwType: m.engine.autoThrowType(s, s.byId[s.reads[0].id]) });
        thrown = true;
      }
      m.engine.step(s);
    }
    assert.equal(s.phase, "dead", `${cp.name} reached whistle`);
    assert.ok(s.result && s.result.kind, `${cp.name} has result`);
    for (const p of [...s.offense, ...s.defense]) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), `${cp.name} ${p.id}`);
  }
});

test("playtest sim fixes: audible/maxProtect call strip, motionPath clearance, throwAway/boot plant, RPO/screen/sack/noAnswer grading, and FG-range tip", async () => {
  const m = await load();
  const off = await sim("offense.js");
  // 1. Audible renders "Audible →" (not "Kill →") and Max Protect updates call protection/tags.
  {
    const s = m.engine.createSnap(setup(m, { seed: 42, formation: "iPro", concept: "curlFlat", kill: "stick", coverage: "cover3", fullCall: true, protectionCalls: true, scramble: true }));
    m.engine.command(s, { type: "set" });
    m.engine.command(s, { type: "audible", concept: "yCross" });
    const cTok = s.call.find((t) => t.kind === "concept");
    assert.ok(cTok && /^Audible → /.test(cTok.text), `audible label: ${cTok && cTok.text}`);
    m.engine.command(s, { type: "maxProtect" });
    const pTok = s.call.find((t) => t.kind === "protection");
    assert.ok(pTok && /70 Max/.test(pTok.text), `maxProtect call: ${pTok && pTok.text}`);
    assert.ok(!s.call.some((t) => t.kind === "tag" && /^Y |^Hot Y$/.test(t.text)), "kept-in Y dropped from call tags");
  }
  // 2. jet and across motionPath route behind the offensive line across the tackle box.
  {
    const s = m.engine.createSnap(setup(m, { seed: 7, formation: "gunTrips", concept: "mesh", kill: "stick", coverage: "cover3" }));
    const wr = s.offense.find((p) => p.label === "H");
    for (const type of ["jet", "across"]) {
      const pts = m.engine.motionPath(s, wr, type);
      assert.ok(pts.length >= 3, `${type} has tackle-box clearance waypoints`);
      assert.ok(pts[0].y <= s.los - 2.15 && pts[1].y <= s.los - 2.15, `${type} clears OL at ${pts[0].y - s.los}`);
    }
  }
  // 3. throwAway rejected mid-PA-fake / early drop, and plant works during bootleg rollout.
  {
    const s = m.engine.createSnap(setup(m, { seed: 9, formation: "iPro", concept: "paBoot", kill: "stick", coverage: "cover3", scramble: true }));
    m.engine.command(s, { type: "snap" });
    for (let i = 0; i < 15 && s.phase === "live"; i++) m.engine.step(s);
    assert.equal(m.engine.command(s, { type: "throwAway" }), false, "no immediate mid-fake throwaway");
    for (let i = 0; i < 80 && s.phase === "live" && s.t < s.drop.setTime + 0.1; i++) m.engine.step(s);
    assert.equal(m.engine.command(s, { type: "plant" }), true, "plant succeeds during boot rollout");
    assert.equal(s.bootPlanted, true);
  }
  // 4. Sack without queued throw doesn't claim "the ball was coming out on time", and twist note doesn't suggest edge climb.
  {
    const s = m.engine.createSnap(setup(m, { seed: 11, formation: "gunDoubles", concept: "curlFlat", kill: "stick", coverage: "cover3", scramble: true }));
    const le = s.defense.find((d) => d.rush) || s.defense[0];
    le.rush = { ...(le.rush || {}), edge: true, side: -1, loop: true };
    const st = { ...s, phase: "dead", t: 1.9, lastBeat: 2.8, stunt: { passed: false }, throwQueue: null, throwInfo: null, hotFree: false, result: { kind: "sack", by: le.id, yards: -7, t: 1.9, blind: false, fumble: false } };
    const g = m.grading.gradeSnap(st);
    assert.equal(g.why, "Not his: the rush got home before the read came open.");
    assert.ok(g.notes.some((n) => /looped inside on a twist/.test(n)) && !g.notes.some((n) => /Step up inside it/.test(n)), g.notes.join(" / "));
  }
  // 5. Off-schedule throwaway describes leaving a clean pocket vs escaping under pressure.
  {
    const s = m.engine.createSnap(setup(m, { seed: 12, formation: "gunDoubles", concept: "mesh", kill: "stick", coverage: "cover3", scramble: true }));
    const stClean = { ...s, phase: "dead", t: 2.2, pressure: { level: "clean", ttc: 3.0 }, scramble: { t0: 1.5, dir: -1, pressure: "clean", ttc: 3.0 }, throwInfo: { throwaway: true, pressure: "clean", t: 2.2, commandT: 2.2 }, result: { kind: "incomplete", why: "throwaway", yards: 0, t: 2.2 } };
    const gClean = m.grading.gradeSnap(stClean);
    assert.equal(gClean.play, -0.5);
    assert.match(gClean.why, /^Left a clean pocket and threw it away\./);
    assert.equal(gClean.notes[0], "Escaped a clean pocket and threw it away.");
    const stPress = { ...stClean, scramble: { t0: 1.5, dir: -1, pressure: "heavy", ttc: 0.9 } };
    const gPress = m.grading.gradeSnap(stPress);
    assert.equal(gPress.play, 0);
    assert.equal(gPress.why, "Got outside under pressure and threw it away: the expected play.");
  }
  // 6. RPO wrong-read names concept route ("stick", not "glance"), right-read give drops contradicting throw best, screen/negative yards format cleanly.
  {
    const s = m.engine.createSnap(setup(m, { seed: 14, formation: "gunTrey", concept: "rpoStick", kill: "stick", coverage: "cover3" }));
    const conflict = s.defense[0];
    const gWrong = m.grading.gradeSnap({ ...s, phase: "dead", conflictId: conflict.id, rpoBite: true, rpoGave: true, run: { yards: 2 }, result: { kind: "run", yards: 2, td: false, note: "Handoff for 2." } });
    assert.ok(gWrong.notes.some((n) => /The stick was open behind him\./.test(n)), gWrong.notes.join(" / "));
    const gRight = m.grading.gradeSnap({ ...s, phase: "dead", conflictId: conflict.id, rpoBite: false, rpoGave: true, run: { yards: 4 }, result: { kind: "run", yards: 4, td: false, note: "Handoff for 4." } });
    assert.equal(gRight.best, null, "right-read RPO give suppresses throw answer box");
    const sc = m.engine.createSnap(setup(m, { seed: 15, formation: "gunDoubles", concept: "rbScreen", kill: "stick", coverage: "cover3", down: 3, togo: 8 }));
    const rb = sc.offense.find((p) => p.pos === "RB");
    const gLoss = m.grading.gradeSnap({ ...sc, phase: "dead", throwInfo: { targetId: rb.id, t: 1.8, commandT: 1.8, pressure: "clean", readSnapshot: [] }, result: { kind: "complete", yards: -3, td: false, t: 2.2 } });
    assert.equal(gLoss.notes[0], "Loss of 3.");
    assert.ok(!gLoss.notes.some((n) => /^Short of the sticks/.test(n)), "screen skips throw-past-sticks lecture");
  }
  // 7. noAnswer scramble isn't penalized -0.5 for leaving a clean pocket, and maxProtect vs sim pressure counts actual kept receivers.
  {
    const s = m.engine.createSnap(setup(m, { seed: 16, formation: "iPro", concept: "yCross", kill: "stick", coverage: "simPressure", scramble: true }));
    m.engine.command(s, { type: "set" });
    m.engine.command(s, { type: "maxProtect" });
    const base = off.conceptRoutes("yCross", "iPro");
    const kept = s.offense.filter((p) => (p.pos === "RB" || p.pos === "TE" || p.pos === "FB") && p.role && base[p.role] && base[p.role] !== "block").length;
    const expectedWord = ["no", "one", "two", "three", "four"][kept];
    const noAns = { reads: [{ id: "o_Z", idealT: 1.8, comp: 0.125, value: 0.1, int: 0, route: "dig" }], bestId: "o_Z", clear: false, sackT: 3.0 };
    const st = { ...s, phase: "dead", analysis: noAns, keyUnderCalls: true, keyCalls: s.callsMade.map((c) => ({ ...c })), scramble: { t0: 1.4, dir: 1, pressure: "clean", ttc: 3.0 }, result: { kind: "scramble", yards: 4, td: false, t: 2.4 } };
    const g = m.grading.gradeSnap(st);
    assert.equal(g.play, 0, "noAnswer scramble grades 0, not -0.5");
    assert.ok(g.notes.some((n) => n.includes(`${expectedWord} fewer receiver`)), g.notes.join(" / "));
  }
  // 8. FG-range tip never prints "1 yards to field-goal range" when los >= 65.
  for (let d = 13; d <= 16; d++) {
    const game = m.game.createGame("daily", m.knobs.KNOBS, { dateKey: `2026-12-${String(d).padStart(2, "0")}`, playbook: "shanahan" });
    for (const sc of game.scenarios) assert.ok(!/1 yards to field-goal range/.test(sc.tip || ""), sc.tip);
  }
});

test("pre-snap defender fixes: zero-shell SAM/WILL and dime man alignment avoid stacks, motion follower tracks across, and negative-yard rounding matches lower third", async () => {
  const m = await load();
  const defMod = await sim("defense.js");
  const offMod = await sim("offense.js");
  const fld = await sim("field.js");
  const pb = await sim("playbooks.js");
  // 1. Base zero-shell showPressure keeps SAM on his own side instead of stacking on WILL (or LDT).
  for (const cov of Object.keys(defMod.COVERAGES)) {
    for (const form of Object.keys(offMod.FORMATIONS)) {
      for (const dir of [1, -1]) {
        const s = m.engine.createSnap(setup(m, { seed: 42, formation: form, concept: "smash", kill: "slantFlat", coverage: cov, personnel: "base", shownShell: "0", dir, ballX: fld.HASH_LEFT }));
        const will = s.defense.find((d) => d.role === "WILL");
        const sam = s.defense.find((d) => d.role === "SAM");
        if (will && sam) {
          const d = Math.hypot(will.x - sam.x, will.y - sam.y);
          assert.ok(d >= 1.5, `base zero-shell WILL/SAM stacked (${d.toFixed(2)} yd) in ${form}/${cov}/dir=${dir}`);
        }
      }
    }
  }
  // 2. Dime man alignment places DIME over his actual man target (not blindly on L2 on top of SS/MIKE).
  for (const cov of ["cover1", "twoMan", "cover0"]) {
    for (const form of Object.keys(offMod.FORMATIONS)) {
      for (const dir of [1, -1]) {
        const s = m.engine.createSnap(setup(m, { seed: 42, formation: form, concept: "smash", kill: "slantFlat", coverage: cov, personnel: "dime", dir, ballX: fld.CENTER_X }));
        const dime = s.defense.find((d) => d.role === "DIME");
        for (const otherRole of ["SS", "MIKE"]) {
          const other = s.defense.find((d) => d.role === otherRole);
          if (dime && other) {
            const d = Math.hypot(dime.x - other.x, dime.y - other.y);
            assert.ok(d >= 0.8, `dime ${otherRole}/DIME stacked (${d.toFixed(2)} yd) in ${form}/${cov}/dir=${dir}`);
          }
        }
      }
    }
  }
  // 3. Man follower travels across the field with the motion receiver during presnapStep.
  {
    const play = pb.PLAYBOOKS.reid.plays.find((p) => p.name === "All-Go Special");
    const s = m.engine.createSnap({
      seed: 30, los: 19, ballX: 29.750333333333337, dir: -1, down: 3, togo: 7, formation: "gunTrey", concept: "allGoSpecial", kill: "mesh", coverage: "cover1",
      terminology: "westCoast", weather: { kind: "clear", mph: 0, wind: { x: 0, y: 0 } }, runCredibility: 0.6,
      opponent: null, auto: true, formationRepeat: false, noPickOnRightRead: true, knobs: m.knobs.KNOBS,
      book: pb.bookSetup("reid", play),
    });
    m.engine.command(s, { type: "set" });
    const h = s.byId.o_H;
    const nb = s.byId.d_NB;
    const startNbX = nb.x;
    let movedWhileInMotion = false;
    for (let i = 0; i < 240; i++) {
      m.engine.step(s, m.engine.DT);
      if (s.motion && !s.motion.done && s.motion.followerId === nb.id && Math.abs(nb.x - startNbX) > 8) {
        movedWhileInMotion = true;
      }
    }
    assert.ok(movedWhileInMotion, `man follower stayed stuck during jet motion (start=${startNbX.toFixed(1)}, end=${nb.x.toFixed(1)}, H=${h.x.toFixed(1)})`);
    assert.ok(Math.abs(nb.x - h.x) < 2.5, `follower finished close to motion man (NB=${nb.x.toFixed(1)}, H=${h.x.toFixed(1)})`);
  }
  // 4. grading.js rounds negative yardage consistently with Math.round (no "Loss of 0.", -2.5 -> "Loss of 2.").
  {
    const sc = m.engine.createSnap(setup(m, { seed: 15, formation: "gunDoubles", concept: "rbScreen", kill: "stick", coverage: "cover3", down: 3, togo: 8 }));
    const rb = sc.offense.find((p) => p.pos === "RB");
    const make = (yards) => m.grading.gradeSnap({ ...sc, phase: "dead", throwInfo: { targetId: rb.id, t: 1.8, commandT: 1.8, pressure: "clean", readSnapshot: [] }, result: { kind: "complete", yards, td: false, t: 2.2 } });
    assert.equal(make(-0.3).notes[0], "No gain.");
    assert.equal(make(-2.5).notes[0], "Loss of 2.");
    assert.equal(make(-3).notes[0], "Loss of 3.");
  }
  // 5. Jet-snapped flat carries full-speed jet momentum out to the flat without looping back into the tackle box.
  for (const fk of Object.keys(offMod.FORMATIONS)) {
    if (!offMod.motionAllowed(fk, "jet")) continue;
    for (const dir of [-1, 1]) {
      const s = m.engine.createSnap(setup(m, { seed: 7, formation: fk, dir, concept: "flood", kill: "mesh", coverage: "cover1", motion: { type: "jet" }, snapCount: 1, auto: true }));
      m.engine.command(s, { type: "set" });
      for (let i = 0; i < 400 && !m.engine.readyToSnap(s); i++) m.engine.step(s);
      m.engine.command(s, { type: "snap" });
      const mover = s.offense.find((p) => p.jetSnap);
      assert.ok(mover && mover.route.key === "flat", `jetSnap flat in ${fk}/dir=${dir}`);
      const mdir = s.motion.dir;
      for (let i = 0; i < 120 && !s.result; i++) {
        m.engine.step(s);
        assert.ok(mover.vx * mdir >= -0.2, `jet flat reversed (vx=${mover.vx.toFixed(2)}, dir=${mdir}) in ${fk}/dir=${dir}`);
      }
    }
  }
  // 6. All motion and shift paths clear the tackle box and QB, and TE shifts never stack on an occupied inline TE.
  for (const type of ["jet", "across", "return", "orbit", "shift"]) {
    for (const fk of Object.keys(offMod.FORMATIONS)) {
      if (!offMod.motionAllowed(fk, type)) continue;
      const s = m.engine.createSnap(setup(m, { seed: 7, formation: fk, dir: 1, concept: "flood", kill: "mesh", coverage: "cover1", motion: { type }, snapCount: 1, auto: true }));
      m.engine.command(s, { type: "set" });
      for (let i = 0; i < 600 && !(s.motion && s.motion.done); i++) {
        m.engine.step(s);
        if (!s.motion) continue;
        const mv = s.byId[s.motion.id];
        if (Math.abs(mv.x - s.ballX) <= 2 * fld.OL_SPACING + 0.4) {
          assert.ok(type !== "return", `return entered tackle box in ${fk}`);
          assert.ok(mv.y <= s.los - 2.05, `${type} clipped tackle box (dy=${(mv.y - s.los).toFixed(2)}) in ${fk}`);
        }
        const qb = s.qb;
        assert.ok(Math.hypot(mv.x - qb.x, mv.y - qb.y) >= 1.2, `${type} clipped QB in ${fk}`);
      }
      assert.ok(s.motion && s.motion.done, `${type} finished in ${fk}`);
      const mv = s.byId[s.motion.id];
      for (const o of s.offense) {
        if (o.id === mv.id) continue;
        assert.ok(Math.hypot(mv.x - o.x, mv.y - o.y) >= 0.9, `${type} settled on ${o.label} in ${fk}`);
      }
    }
  }
  // 7. Real NFL score generation: never emits impossible 1 or two-safety 4, scales with quarter/clock, and covers Daily + scoreless situations.
  {
    const scoresMod = await sim("scores.js");
    const sitMod = await sim("situations.js");
    const rngMod = await sim("rng.js");
    for (const q of ["Q1", "Q2", "Q3", "Q4"]) {
      for (let i = 0; i < 200; i++) {
        const rng = rngMod.createRng(`nfl-score-test:${q}:${i}`);
        const clk = `${rng.int(1, 14)}:${String(rng.int(0, 59)).padStart(2, "0")}`;
        const r = scoresMod.nflScores(rng, { quarter: q, clock: clk, maxMargin: 10 });
        assert.ok(scoresMod.isValidNflScore(r.us), `valid us=${r.us} in ${q} ${clk}`);
        assert.ok(scoresMod.isValidNflScore(r.them), `valid them=${r.them} in ${q} ${clk}`);
        assert.equal(r.margin, r.us - r.them);
      }
    }
    const opening = scoresMod.nflScores(rngMod.createRng("q1-open"), { quarter: "Q1", clock: "14:30", maxMargin: 10 });
    assert.deepEqual([opening.us, opening.them], [0, 0], "Q1 14:30 starts 0-0");
    for (let mrg = -10; mrg <= 10; mrg++) {
      const r = scoresMod.nflScoresForMargin("seed-check", mrg, "Q4", "4:10");
      assert.ok(scoresMod.isValidNflScore(r.us, false) && scoresMod.isValidNflScore(r.them, false), `margin ${mrg}: ${r.us}-${r.them}`);
      assert.equal(r.us - r.them, mrg);
    }
    const noScoreSit = sitMod.normalizeSituation({ id: "synthetic-td", quarter: 4, clockSeconds: 95, need: "td" });
    assert.ok(scoresMod.isValidNflScore(noScoreSit.start.us) && scoresMod.isValidNflScore(noScoreSit.start.them));
    assert.ok(noScoreSit.start.us < noScoreSit.start.them, `td situation trails: ${noScoreSit.start.us}-${noScoreSit.start.them}`);
    const dailyGame = m.game.createGame("daily", m.knobs.KNOBS, { dateKey: "2026-12-14", playbook: "shanahan", firstOnly: true });
    const d0 = dailyGame.scenarios[0];
    assert.ok(scoresMod.isValidNflScore(d0.us) && scoresMod.isValidNflScore(d0.them), `Daily score ${d0.us}-${d0.them}`);
    assert.equal(d0.score, d0.us - d0.them);
  }
});

test("shared engine fixes: motion man stops and squares up on set, shifts hold a 1.0 s set before queued huts, blockers never steal catches or click-aim, and killed/audibled calls keep playbook language", async () => {
  const m = await load();
  const ballMod = await sim("ball.js");
  const pbMod = await sim("playbooks.js");
  const rngMod = await sim("rng.js");

  // 1. After a motion man sets, his velocity zeroes, he squares downfield, and he stays put for 3.5 s without crossing the LOS.
  for (const [formation, type] of [["iPro", "shift"], ["gunTrips", "across"], ["gunDoubles", "return"], ["gunTrips", "orbit"]]) {
    const s = m.engine.createSnap(setup(m, { seed: 11, los: 35, formation, concept: "smash", kill: "stick", coverage: "cover1", auto: true, motion: { type } }));
    m.engine.command(s, { type: "set" });
    let doneAt = null;
    let p0 = null;
    for (let i = 0; i < 600 && s.phase === "presnap"; i++) {
      m.engine.step(s);
      if (s.motion && s.motion.done && doneAt === null) {
        doneAt = s.t;
        const p = s.byId[s.motion.id];
        p0 = { x: p.x, y: p.y };
        assert.equal(p.vx, 0, `${formation}/${type}: vx zeroed on set`);
        assert.equal(p.vy, 0, `${formation}/${type}: vy zeroed on set`);
        assert.ok(Math.abs(p.facing - Math.PI / 2) < 1e-6, `${formation}/${type}: squared downfield`);
      }
      if (doneAt !== null && m.engine.readyToSnap(s) && s.motion.followerId) {
        const f = s.byId[s.motion.followerId];
        assert.equal(f.vx, 0, `${formation}/${type}: follower vx zeroed by readyToSnap`);
        assert.equal(f.vy, 0, `${formation}/${type}: follower vy zeroed by readyToSnap`);
        assert.ok(Math.abs(f.facing + Math.PI / 2) < 1e-6, `${formation}/${type}: follower squared up by readyToSnap`);
      }
      if (doneAt !== null && s.t - doneAt >= 3.5) {
        const p = s.byId[s.motion.id];
        assert.equal(Math.hypot(p.x - p0.x, p.y - p0.y), 0, `${formation}/${type}: 0.00 yd drift 3.5 s after set`);
        assert.ok(p.y < s.los, `${formation}/${type}: stays behind LOS`);
        break;
      }
    }
    assert.ok(doneAt !== null, `${formation}/${type}: motion finished`);
  }

  // 2. 1.0 s post-shift set rule: queued huts wait a full 1.0 s after a TE shift or Johnson's shiftSystem; single-man motions snap as soon as set.
  {
    const sShift = m.engine.createSnap(setup(m, { seed: 11, los: 35, formation: "iPro", concept: "smash", kill: "stick", coverage: "cover1", auto: true, snapCount: 1, motion: { type: "shift" } }));
    m.engine.command(sShift, { type: "set" });
    m.engine.command(sShift, { type: "hut" });
    let doneAt = null;
    let ticksAfterDone = 0;
    for (let i = 0; i < 600 && sShift.phase === "presnap"; i++) {
      m.engine.step(sShift);
      if (sShift.phase === "presnap" && sShift.motion && sShift.motion.done) {
        if (doneAt === null) doneAt = sShift.t;
        else ticksAfterDone += 1;
      }
    }
    assert.equal(sShift.phase, "live", "TE shift snaps once 1.0 s set completes");
    assert.ok(doneAt !== null && ticksAfterDone >= 59, `queued hut waited ${ticksAfterDone} ticks (~${(ticksAfterDone / 60).toFixed(2)} s) after TE shift`);

    const sCheck = m.engine.createSnap(setup(m, { seed: 11, los: 35, formation: "iPro", concept: "smash", kill: "stick", coverage: "cover1", auto: true, motion: { type: "shift" } }));
    m.engine.command(sCheck, { type: "set" });
    for (let i = 0; i < 600 && !m.engine.readyToSnap(sCheck); i++) m.engine.step(sCheck);
    assert.ok(sCheck.t - sCheck.motion.doneT >= 1.0, `TE shift ready after ${(sCheck.t - sCheck.motion.doneT).toFixed(3)} s (>= 1.0 s)`);

    const sJohnNoShift = m.engine.createSnap(setup(m, { seed: 11, los: 35, formation: "gunTrips", concept: "slantFlat", kill: "stick", coverage: "cover1", auto: true, motion: null, book: pbMod.bookSetup("johnson", { name: "Shift Slant-Flat", type: "quick" }, "gunTrips") }));
    m.engine.command(sJohnNoShift, { type: "set" });
    for (let i = 0; i < 600 && !m.engine.readyToSnap(sJohnNoShift); i++) m.engine.step(sJohnNoShift);
    assert.ok(sJohnNoShift.shiftT === undefined && sJohnNoShift.t < 0.1, `Johnson non-shift snap ready immediately (${sJohnNoShift.t.toFixed(3)} s)`);

    const sJohn = m.engine.createSnap(setup(m, { seed: 11, los: 35, formation: "aceTwins", concept: "paBoot", kill: "stick", coverage: "cover1", auto: true, motion: { type: "shift" }, book: pbMod.bookSetup("johnson", { name: "Boot Flood", type: "pa" }, "aceTwins") }));
    m.engine.command(sJohn, { type: "set" });
    for (let i = 0; i < 600 && !m.engine.readyToSnap(sJohn); i++) m.engine.step(sJohn);
    assert.ok(sJohn.shiftT !== undefined && sJohn.t - sJohn.shiftT >= 1.0, `Johnson shiftSystem ready after ${(sJohn.t - sJohn.shiftT).toFixed(3)} s (>= 1.0 s)`);

    const sAcross = m.engine.createSnap(setup(m, { seed: 11, los: 35, formation: "gunTrips", concept: "smash", kill: "stick", coverage: "cover1", auto: true, motion: { type: "across" } }));
    m.engine.command(sAcross, { type: "set" });
    for (let i = 0; i < 600 && !m.engine.readyToSnap(sAcross); i++) m.engine.step(sAcross);
    const acrossBeat = sAcross.t - sAcross.motion.doneT;
    assert.ok(acrossBeat >= 0.59 && acrossBeat <= 0.70, `single-man across motion holds the shared 0.6 s set beat (${acrossBeat.toFixed(3)} s)`);
  }

  // 3. Blocker-catch guard: stalk and screen blockers are never awarded catches in resolveCatch or targeted by click-aim.
  for (const [formation, concept] of [["gunDoubles", "rbScreen"], ["gunTrips", "rpoSlants"], ["gunTrips", "bubbleScreen"], ["gunDoubles", "teScreen"]]) {
    const s = m.engine.createSnap(setup(m, { seed: 7, los: 35, formation, concept, kill: "stick", coverage: "cover3", auto: false }));
    m.engine.command(s, { type: "snap" });
    for (let i = 0; i < 40 && s.phase === "live"; i++) m.engine.step(s);
    const stalk = s.receivers.find((r) => r.route?.stalk || r.screenBlock);
    const eligible = s.receivers.find((r) => r.status !== "blocking" && !r.route?.stalk && !r.screenBlock);
    assert.ok(stalk && eligible, `${concept}: has both stalk/screen blocker and eligible receiver`);
    const P = { x: eligible.x + 0.6, y: eligible.y };
    stalk.x = P.x;
    stalk.y = P.y;
    for (const d of s.defense) { d.x = 1; d.y = s.los + 35; }
    s.ball = { state: "air", from: { x: s.qb.x, y: s.qb.y }, target: P, targetId: eligible.id, throwaway: false };
    const caught = ballMod.resolveCatch(s, rngMod.createRng("blocker-catch-test"));
    assert.equal(caught.kind, "complete", `${concept}: eligible receiver catches ball`);
    assert.equal(caught.rec.id, eligible.id, `${concept}: blocker ${stalk.id} did not steal catch from ${eligible.id}`);
    s.phase = "live";
    s.t = Math.max(s.t, m.engine.earliestRelease(s) + 0.2);
    s.ball = { state: "held" };
    assert.equal(m.engine.command(s, { type: "throw", x: P.x, y: P.y, throwType: "bullet" }), true);
    assert.notEqual(s.throwInfo.targetId, stalk.id, `${concept}: click-aim skips blocker ${stalk.id}`);
    assert.equal(s.throwInfo.targetId, eligible.id, `${concept}: click-aim picks eligible ${eligible.id}`);
  }

  // 4. Killed and audibled calls retain playbook language (personnel, formation, protection) while showing the new concept.
  {
    const play = pbMod.PLAYBOOKS.shanahan.plays.find((p) => p.concept === "paBoot");
    const s = m.engine.createSnap(setup(m, {
      seed: 7, los: 35, dir: -1, formation: "iPro", concept: "paBoot", kill: "zoneRun", coverage: "cover2",
      terminology: "book", book: pbMod.bookSetup("shanahan", play),
    }));
    const before = s.call.map((t) => t.text);
    assert.ok(before.includes("21 Personnel") && before.some((t) => /Brown Left/.test(t)), `pre-kill Shanahan voice: ${before.join(" | ")}`);
    m.engine.command(s, { type: "set" });
    m.engine.command(s, { type: "kill" });
    const afterKill = s.call.map((t) => t.text);
    assert.ok(afterKill.includes("21 Personnel"), `kill keeps numbered personnel: ${afterKill.join(" | ")}`);
    assert.ok(afterKill.some((t) => /Brown Left/.test(t)), `kill keeps book formation: ${afterKill.join(" | ")}`);
    assert.ok(afterKill.includes("18") || afterKill.includes("19"), `kill keeps numbered protection: ${afterKill.join(" | ")}`);
    assert.ok(afterKill.includes("Kill → Wide Zone"), `kill shows book concept name: ${afterKill.join(" | ")}`);

    // Checked calls use the book's own concept name wherever the book has one (Dragon, All-Go, Shallow, Boot Keeper, Bunch Mesh, Boot Flood).
    const mcPlay = pbMod.PLAYBOOKS.mccarthy.plays.find((p) => p.concept === "smash");
    const sMc = m.engine.createSnap(setup(m, {
      seed: 7, los: 35, dir: 1, formation: "gunDoubles", concept: "smash", kill: "verts", coverage: "cover3",
      terminology: "book", book: pbMod.bookSetup("mccarthy", mcPlay),
    }));
    assert.ok(sMc.call.some((t) => t.text === "Kill All-Go"), `McCarthy kill call uses book name: ${sMc.call.map((t) => t.text).join(" | ")}`);
    m.engine.command(sMc, { type: "set" });
    m.engine.command(sMc, { type: "kill" });
    assert.ok(sMc.call.some((t) => t.text === "Kill → All-Go"), `McCarthy killed call uses All-Go: ${sMc.call.map((t) => t.text).join(" | ")}`);

    const sMcAud = m.engine.createSnap(setup(m, {
      seed: 7, los: 35, dir: -1, formation: "aceTwins", concept: "zoneRun", kill: "paBoot", coverage: "cover2",
      terminology: "book", book: pbMod.bookSetup("mccarthy", pbMod.PLAYBOOKS.mccarthy.plays.find((p) => p.concept === "zoneRun")),
    }));
    m.engine.command(sMcAud, { type: "set" });
    m.engine.command(sMcAud, { type: "audible", concept: "slantFlat" });
    assert.ok(sMcAud.call.some((t) => t.text === "Audible → Dragon"), `McCarthy audible to slantFlat uses Dragon: ${sMcAud.call.map((t) => t.text).join(" | ")}`);

    const sShAud = m.engine.createSnap(setup(m, {
      seed: 7, los: 35, dir: -1, formation: "iPro", concept: "paBoot", kill: "zoneRun", coverage: "cover2",
      terminology: "book", book: pbMod.bookSetup("shanahan", play),
    }));
    m.engine.command(sShAud, { type: "set" });
    m.engine.command(sShAud, { type: "audible", concept: "drive" });
    assert.ok(sShAud.call.some((t) => t.text === "Audible → Shallow"), `Shanahan audible to drive uses Shallow: ${sShAud.call.map((t) => t.text).join(" | ")}`);

    const sReAud = m.engine.createSnap(setup(m, {
      seed: 7, los: 35, dir: 1, formation: "gunTrips", concept: "zIn", kill: "allGoSpecial", coverage: "cover3",
      terminology: "book", book: pbMod.bookSetup("reid", pbMod.PLAYBOOKS.reid.plays.find((p) => p.concept === "zIn"), "gunTrips"),
    }));
    m.engine.command(sReAud, { type: "set" });
    m.engine.command(sReAud, { type: "audible", concept: "mesh" });
    assert.ok(sReAud.call.some((t) => t.text === "Audible → Mesh"), `Reid audible to mesh from Gun Trips omits Bunch: ${sReAud.call.map((t) => t.text).join(" | ")}`);

    const sReBunch = m.engine.createSnap(setup(m, {
      seed: 7, los: 35, dir: 1, formation: "gunBunch", concept: "zIn", kill: "allGoSpecial", coverage: "cover3",
      terminology: "book", book: pbMod.bookSetup("reid", pbMod.PLAYBOOKS.reid.plays.find((p) => p.concept === "zIn"), "gunBunch"),
    }));
    m.engine.command(sReBunch, { type: "set" });
    m.engine.command(sReBunch, { type: "audible", concept: "mesh" });
    assert.ok(sReBunch.call.some((t) => t.text === "Audible → Bunch Mesh"), `Reid audible to mesh from Gun Bunch keeps Bunch: ${sReBunch.call.map((t) => t.text).join(" | ")}`);

    const sMv11 = m.engine.createSnap(setup(m, {
      seed: 7, los: 35, dir: 1, formation: "gunTrips", concept: "dagger", kill: "leakShot", coverage: "cover3",
      terminology: "book", book: pbMod.bookSetup("mcvay", pbMod.PLAYBOOKS.mcvay.plays.find((p) => p.concept === "dagger"), "gunTrips"),
    }));
    assert.ok(sMv11.call.some((t) => t.text === "Kill Leak Shot"), `McVay kill to leakShot from 11 omits 13: ${sMv11.call.map((t) => t.text).join(" | ")}`);
    const sMv13 = m.engine.createSnap(setup(m, {
      seed: 7, los: 35, dir: 1, formation: "tight13", concept: "dagger", kill: "leakShot", coverage: "cover3",
      terminology: "book", book: pbMod.bookSetup("mcvay", pbMod.PLAYBOOKS.mcvay.plays.find((p) => p.concept === "dagger"), "tight13"),
    }));
    assert.ok(sMv13.call.some((t) => t.text === "Kill 13 Leak Shot"), `McVay kill to leakShot from 13 keeps 13: ${sMv13.call.map((t) => t.text).join(" | ")}`);

    const sAud = m.engine.createSnap(setup(m, {
      seed: 7, los: 35, dir: -1, formation: "iPro", concept: "paBoot", kill: "zoneRun", coverage: "cover2",
      terminology: "book", book: pbMod.bookSetup("shanahan", play),
    }));
    m.engine.command(sAud, { type: "set" });
    m.engine.command(sAud, { type: "audible", concept: "smash" });
    const afterAud = sAud.call.map((t) => t.text);
    assert.ok(afterAud.includes("21 Personnel") && afterAud.some((t) => /Brown Left/.test(t)) && afterAud.includes("Audible → Smash"), `audible keeps book voice: ${afterAud.join(" | ")}`);
  }
});

test("pre-snap defender spacing rework: zero stacks across show/truePre/mid-tell/post-motion without costing man, zone, or blitz jobs", async () => {
  const m = await load();
  const defMod = await sim("defense.js");
  const offMod = await sim("offense.js");
  const fld = await sim("field.js");
  const hashes = [fld.HASH_LEFT, fld.CENTER_X, fld.HASH_RIGHT];
  const los = 35;

  const checkSpacing = (s, tag, snapLos = los) => {
    for (const kind of ["show", "truePre"]) {
      for (let i = 0; i < s.defense.length; i++) {
        const a = s.defense[i];
        const dy = a[kind].y - snapLos;
        assert.ok(dy >= 0.35, `${a.role} neutral zone (${dy.toFixed(2)}, ${kind}) in ${tag}`);
        assert.ok(a[kind].x >= 1.2 && a[kind].x <= 52.1, `${a.role} sideline (x=${a[kind].x.toFixed(2)}, ${kind}) in ${tag}`);
        if (a.role === "FS" || a.role === "SS") assert.ok(dy >= 1.5 && dy <= 19.5, `${a.role} safety depth (${dy.toFixed(2)}, ${kind}) in ${tag}`);
        if (a.role === "MIKE" || a.role === "WILL" || a.role === "SAM") assert.ok(dy >= 0.6 && dy <= 11.5, `${a.role} LB depth (${dy.toFixed(2)}, ${kind}) in ${tag}`);
        for (let j = i + 1; j < s.defense.length; j++) {
          const b = s.defense[j];
          const dist = Math.hypot(a[kind].x - b[kind].x, a[kind].y - b[kind].y);
          assert.ok(dist >= 1.2, `${a.role}/${b.role} stacked (${dist.toFixed(3)} yd, ${kind}) in ${tag}`);
        }
      }
      for (const d of s.defense) {
        if (d.ai.assign.t !== "man") continue;
        const tgt = s.byId[d.ai.assign.targetId];
        if (!tgt || tgt.pos === "RB" || tgt.pos === "FB") continue;
        const dx = Math.abs(d[kind].x - tgt.x);
        assert.ok(dx <= 8, `${d.role} on ${tgt.id}(${tgt.pos}) starts ${dx.toFixed(2)} yd across (${kind}) in ${tag}`);
      }
    }
    if (s.disguised) {
      const cov = defMod.COVERAGES[s.coverageKey];
      for (const tell of [0.25, 0.5, 0.75, 1]) {
        const pts = s.defense.map((d) => {
          const blitzer = d.ai.assign.t === "rush" && d.pos !== "DL" && d.pos !== "EDGE";
          let k = blitzer ? Math.min(1, tell * 1.25) : tell;
          if (cov.fake && !blitzer && d.show.y - snapLos < 3) k = 0;
          return { role: d.role, x: d.show.x + (d.truePre.x - d.show.x) * k, y: d.show.y + (d.truePre.y - d.show.y) * k };
        });
        for (let i = 0; i < pts.length; i++) {
          for (let j = i + 1; j < pts.length; j++) {
            const dist = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
            assert.ok(dist >= 1.2, `${pts[i].role}/${pts[j].role} stacked mid-tell (${dist.toFixed(3)} yd, tell=${tell}) in ${tag}`);
          }
        }
      }
    }
  };

  // 1. Exhaustive pre-snap sweep across all named formations, coverages, hashes, directions, shells, press, condensed, personnels, and edge LOS.
  for (const fk of Object.keys(offMod.FORMATIONS)) {
    for (const ck of Object.keys(defMod.COVERAGES)) {
      for (const ballX of hashes) {
        for (const dir of [1, -1]) {
          for (const sh of ["0", "1", "2"]) {
            for (const press of [false, true]) {
              for (const condensed of [false, true]) {
                const s = m.engine.createSnap({
                  seed: 42, knobs: m.knobs.KNOBS, los, ballX, dir, down: 1, togo: 10,
                  formation: fk, concept: "smash", kill: "stick", coverage: ck,
                  shownShell: sh, press, book: condensed ? { id: "mcvay", condensed: true, mechanics: [], mods: {} } : null,
                });
                checkSpacing(s, `${fk}/${ck}/x=${ballX.toFixed(1)}/dir=${dir}/sh=${sh}/p=${press}/c=${condensed}`);
              }
            }
          }
        }
      }
      for (const pers of ["base", "nickel", "dime"]) {
        for (const snapLos of [5, 95]) {
          const s = m.engine.createSnap({
            seed: 17, knobs: m.knobs.KNOBS, los: snapLos, ballX: fld.HASH_LEFT, dir: 1, down: 1, togo: Math.min(10, 100 - snapLos),
            formation: fk, concept: "smash", kill: "stick", coverage: ck, personnel: pers, shownShell: "0", press: true,
          });
          checkSpacing(s, `${fk}/${ck}/${pers}/los=${snapLos}`, snapLos);
        }
      }
    }
  }

  // 2. Coverage & landmark preservation: spacing never moves men off their job.
  // 2a. DIME in 3x1 dime stays on the strong side for strong-side zone/edge rush (never shoved weak).
  for (const fk of ["gunTrips", "gunTrey", "gunBunch"]) {
    for (const ck of ["cover3", "cover2", "cover3Match", "fireZone"]) {
      const s = m.engine.createSnap(setup(m, { seed: 42, los, ballX: fld.CENTER_X, dir: 1, formation: fk, concept: "smash", kill: "stick", coverage: ck, personnel: "dime", shownShell: defMod.COVERAGES[ck].shell, press: false }));
      const dime = s.byId.d_DIME;
      assert.ok((dime.x - s.ballX) * s.numbering.strong > 0, `DIME stayed strong-side in ${fk}/${ck} dime (x=${dime.x.toFixed(2)}, ballX=${s.ballX.toFixed(2)}, s=${s.numbering.strong})`);
    }
  }
  // 2b. SS & MIKE on inline TE in iPro/gunSplit21 stay over o_Y (never dropped to Cover-1 8 yd or pulled into the box).
  for (const fk of ["iPro", "gunSplit21"]) {
    const sC1 = m.engine.createSnap(setup(m, { seed: 42, los, ballX: fld.CENTER_X, dir: 1, formation: fk, concept: "smash", kill: "stick", coverage: "cover1", shownShell: "1", press: false }));
    const ss = sC1.byId.d_SS;
    const te = sC1.byId.o_Y;
    assert.ok(Math.abs(ss.x - te.x) <= 1.5 && ss.y - los <= 5.6, `SS stayed tight over o_Y in ${fk}/cover1 (dx=${Math.abs(ss.x - te.x).toFixed(2)}, dy=${(ss.y - los).toFixed(2)})`);
    const s2M = m.engine.createSnap(setup(m, { seed: 42, los, ballX: fld.CENTER_X, dir: 1, formation: fk, concept: "smash", kill: "stick", coverage: "twoMan", shownShell: "2", press: false }));
    const mike = s2M.byId.d_MIKE;
    assert.ok(Math.abs(mike.x - s2M.byId.o_Y.x) <= 1.5 && mike.y - los <= 4.6, `MIKE walked out on o_Y in ${fk}/twoMan (dx=${Math.abs(mike.x - s2M.byId.o_Y.x).toFixed(2)}, dy=${(mike.y - los).toFixed(2)})`);
  }
  // 2c. tight13 LCB over inline o_F stays on o_F (not shoved wide/deep).
  for (const [ck, press, maxDy] of [["cover1", true, 5.8], ["twoMan", false, 2.0], ["cover1", false, 5.8]]) {
    const s = m.engine.createSnap(setup(m, { seed: 42, los, ballX: fld.CENTER_X, dir: 1, formation: "tight13", concept: "smash", kill: "stick", coverage: ck, shownShell: defMod.COVERAGES[ck].shell, press }));
    const lcb = s.byId.d_LCB;
    const f = s.byId.o_F;
    assert.ok(Math.abs(lcb.x - f.x) <= 1.3 && lcb.y - los <= maxDy, `tight13 LCB stayed over o_F in ${ck}/press=${press} (dx=${Math.abs(lcb.x - f.x).toFixed(2)}, dy=${(lcb.y - los).toFixed(2)})`);
  }
  // 2d. SAM keeps inside leverage on strong inline TE, and WILL keeps his simPressure hook horizontal landmark.
  for (const fk of ["iPro", "aceTwins", "wing12"]) {
    const s = m.engine.createSnap(setup(m, { seed: 42, los, ballX: fld.CENTER_X, dir: 1, formation: fk, concept: "smash", kill: "stick", coverage: "cover2", shownShell: "2", press: false }));
    const sam = s.byId.d_SAM;
    const te = s.byId.o_Y;
    assert.ok((sam.x - te.x) * s.numbering.strong < 0, `SAM kept inside leverage on o_Y in ${fk}/cover2 (SAM=${sam.x.toFixed(2)}, TE=${te.x.toFixed(2)})`);
  }
  {
    const s = m.engine.createSnap(setup(m, { seed: 42, los, ballX: fld.CENTER_X, dir: 1, formation: "iPro", concept: "smash", kill: "stick", coverage: "simPressure", shownShell: "0", press: false }));
    const will = s.byId.d_WILL;
    // (The landmark is written for the narrower front and widened with the line.)
    const { widen } = await sim("front.js");
    const expectedX = widen(s.ballX - s.numbering.strong * 1.95, s.ballX);
    assert.ok(Math.abs(will.x - expectedX) <= 0.1, `WILL kept simPressure x landmark (${will.x.toFixed(2)} vs ${expectedX.toFixed(2)})`);
  }
  // 2e. Genuine wrong-job fixes stay fixed: FS over o_Y in cover0, SS over weak inline TE in aceTwins cover1*.
  for (const fk of ["gunTrey", "wing12", "tight13"]) {
    const s = m.engine.createSnap(setup(m, { seed: 42, los, ballX: fld.CENTER_X, dir: 1, formation: fk, concept: "smash", kill: "stick", coverage: "cover0", shownShell: "0", press: false }));
    assert.ok(Math.abs(s.byId.d_FS.x - s.byId.o_Y.x) <= 1.5, `FS lined up over o_Y in ${fk}/cover0`);
  }
  for (const ck of ["cover1", "cover1Blitz", "cover1Dog"]) {
    const s = m.engine.createSnap(setup(m, { seed: 42, los, ballX: fld.CENTER_X, dir: 1, formation: "aceTwins", concept: "smash", kill: "stick", coverage: ck, shownShell: "1", press: false }));
    assert.ok(Math.abs(s.byId.d_SS.x - s.byId.o_F.x) <= 1.5, `SS lined up over weak TE o_F in aceTwins/${ck}`);
  }

  // 3. Blitz arrivals stay prompt on cover0 and simPressure probes, timed
  // from the top of the drop to the contact that sacks him. A free rusher is
  // paced to arrive about a second after the top (POCKET.freeDue).
  for (const [fk, ck, maxAfter] of [["iPro", "cover0", 1.3], ["ucDoubles", "cover0", 1.3], ["iPro", "simPressure", 2.9], ["aceTwins", "simPressure", 2.9]]) {
    for (const seed of [42, 7, 101, 256]) {
      const s = m.engine.createSnap(setup(m, { seed, los, ballX: fld.CENTER_X, dir: 1, formation: fk, concept: "smash", kill: "stick", coverage: ck, shownShell: defMod.COVERAGES[ck].shell, press: false }));
      m.engine.command(s, { type: "snap" });
      let hitT = null;
      for (let f = 1; f <= 480; f++) {
        m.engine.step(s, m.engine.DT);
        if (hitT === null && s.tackle) hitT = s.tackle.t0;
        if (s.phase === "dead") break;
      }
      const after = s.result?.kind === "sack" ? (hitT ?? s.t) - s.clock.dropEnd : null;
      assert.ok(after !== null && after <= maxAfter, `${fk}/${ck}/${seed} blitz arrived ${after}s after the top of the drop (max ${maxAfter}s)`);
    }
  }

  // 4. Post-motion defender spacing: zero pairs < 1.20 yd when motion finishes, zero LOS cuts by follower, and no defender moves > 0.5 yd in one tick across all formations, motions, and 7 coverages.
  let maxFinishJump = 0;
  let worstJumpCase = "";
  for (const fk of Object.keys(offMod.FORMATIONS)) {
    for (const ck of ["cover0", "cover1", "twoMan", "cover2", "cover3", "cover4", "fireZone"]) {
      for (const dir of [1, -1]) {
        for (const mt of ["jet", "across", "orbit", "return", "shift"]) {
          const s = m.engine.createSnap(setup(m, { seed: 42, los, ballX: fld.CENTER_X, dir, formation: fk, concept: "smash", kill: "stick", coverage: ck, motion: { type: mt } }));
          if (!s.motionMan) continue;
          m.engine.command(s, { type: "motion" });
          if (!s.motion) continue;
          const fid = s.motion.followerId;
          for (let f = 0; f < 240; f++) {
            const prev = s.defense.map((d) => ({ role: d.role, x: d.x, y: d.y }));
            m.engine.step(s, m.engine.DT);
            for (let i = 0; i < s.defense.length; i++) {
              const d = s.defense[i];
              const jump = Math.hypot(d.x - prev[i].x, d.y - prev[i].y);
              if (jump > maxFinishJump) {
                maxFinishJump = jump;
                worstJumpCase = `${fk}/${ck}/${mt}/dir=${dir} (${d.role})`;
              }
              assert.ok(jump <= 0.5, `post-motion one-tick defender jump ${jump.toFixed(3)} yd (${d.role}) in ${fk}/${ck}/${mt}/dir=${dir}`);
            }
            if (fid) assert.ok(s.byId[fid].y >= los + 0.35, `follower cut LOS in ${fk}/${ck}/${mt}/dir=${dir}`);
            if (s.motion.done) break;
          }
          if (s.motion.done) {
            for (let i = 0; i < s.defense.length; i++) {
              for (let j = i + 1; j < s.defense.length; j++) {
                const a = s.defense[i], b = s.defense[j];
                const dist = Math.hypot(a.x - b.x, a.y - b.y);
                assert.ok(dist >= 1.2, `post-motion ${a.role}/${b.role} stacked (${dist.toFixed(3)} yd) in ${fk}/${ck}/${mt}/dir=${dir}`);
              }
            }
          }
        }
      }
    }
  }
  assert.ok(maxFinishJump <= 0.5, `largest one-tick move at finishMotion was ${maxFinishJump.toFixed(3)} yd in ${worstJumpCase}`);

  // 5. Post-shift realignment and first-ready-tick snap sweep: zero pairs < 1.20 yd at the snap across all 13 formations x 14 coverages x 2 dirs x 4 motions (across, return, orbit, shift), zero pairs < 1.20 yd on any tick from shift to snap, Mike and Will trade jobs without crossing in Gun Doubles nickel Y-Shift, and crossers are set before the snap.
  const allCovs = Object.keys(defMod.COVERAGES);
  for (const fk of Object.keys(offMod.FORMATIONS)) {
    for (const ck of allCovs) {
      for (const dir of [1, -1]) {
        for (const mt of ["across", "return", "orbit", "shift"]) {
          if (!offMod.motionAllowed(fk, mt)) continue;
          const s = m.engine.createSnap(setup(m, { seed: 42, los, ballX: fld.CENTER_X, dir, formation: fk, concept: "smash", kill: "stick", coverage: ck, motion: { type: mt }, auto: true }));
          if (!s.motionMan) continue;
          m.engine.command(s, { type: "set" });
          for (let f = 0; f < 600 && !m.engine.readyToSnap(s); f++) {
            const prev = s.defense.map((d) => ({ x: d.x, y: d.y }));
            m.engine.step(s, m.engine.DT);
            if (mt === "shift" && s.motion) {
              for (let i = 0; i < s.defense.length; i++) {
                const d = s.defense[i];
                const jump = Math.hypot(d.x - prev[i].x, d.y - prev[i].y);
                assert.ok(jump <= 0.5, `post-shift one-tick jump ${jump.toFixed(3)} yd (${d.role}) in ${fk}/${ck}/dir=${dir}`);
                for (let j = i + 1; j < s.defense.length; j++) {
                  const b = s.defense[j];
                  const dist = Math.hypot(d.x - b.x, d.y - b.y);
                  assert.ok(dist >= 1.2, `during-shift ${d.role}/${b.role} stacked (${dist.toFixed(3)} yd) in ${fk}/${ck}/dir=${dir}`);
                }
              }
            }
          }
          assert.ok(m.engine.readyToSnap(s), `never reached readyToSnap in ${fk}/${ck}/${mt}/dir=${dir}`);
          assert.ok(!(s.realign && s.realign.active), `defender still realigning at snap in ${fk}/${ck}/${mt}/dir=${dir}`);
          if (mt === "shift" && s.motion?.doneT !== undefined) {
            assert.ok(s.t - s.motion.doneT <= 1.05, `shift hold stretched to ${(s.t - s.motion.doneT).toFixed(3)}s in ${fk}/${ck}/dir=${dir}`);
          }
          for (let i = 0; i < s.defense.length; i++) {
            for (let j = i + 1; j < s.defense.length; j++) {
              const a = s.defense[i], b = s.defense[j];
              const dist = Math.hypot(a.x - b.x, a.y - b.y);
              assert.ok(dist >= 1.2, `at-snap ${a.role}/${b.role} stacked (${dist.toFixed(3)} yd) in ${fk}/${ck}/${mt}/dir=${dir}`);
            }
          }
        }
      }
    }
  }
  // Mike and Will trade jobs rather than passing through each other after a Gun Doubles Y-Shift vs nickel.
  for (const ck of ["cover1", "cover2", "cover3", "cover4", "cover0"]) {
    const s = m.engine.createSnap(setup(m, { seed: 42, los, ballX: fld.CENTER_X, dir: 1, formation: "gunDoubles", concept: "smash", kill: "stick", coverage: ck, personnel: "nickel", motion: { type: "shift" }, auto: true }));
    const mike = s.defense.find((d) => d.role === "MIKE");
    const will = s.defense.find((d) => d.role === "WILL");
    const initSign = Math.sign(mike.x - will.x);
    m.engine.command(s, { type: "set" });
    let minMW = Infinity;
    for (let f = 0; f < 600 && !m.engine.readyToSnap(s); f++) {
      m.engine.step(s, m.engine.DT);
      minMW = Math.min(minMW, Math.hypot(mike.x - will.x, mike.y - will.y));
      assert.equal(Math.sign(mike.x - will.x), initSign, `MIKE and WILL crossed in gunDoubles/${ck} nickel Y-Shift`);
    }
    assert.ok(minMW >= 2.0, `MIKE/WILL came within ${minMW.toFixed(2)} yd in gunDoubles/${ck} nickel Y-Shift`);
  }
  // Disguised shells, hash placements, and Johnson shiftSystem shifts stay clear through the snap.
  for (const ballX of [fld.HASH_LEFT, fld.HASH_RIGHT]) {
    for (const fk of ["gunDoubles", "aceTwins", "tight13", "wing12"]) {
      for (const ck of ["cover0", "twoMan", "cover2", "fireZone"]) {
        const s = m.engine.createSnap(setup(m, { seed: 17, los, ballX, dir: 1, playClock: 20, formation: fk, concept: "smash", kill: "stick", coverage: ck, shownShell: "0", motion: { type: "shift" }, auto: true }));
        m.engine.command(s, { type: "set" });
        for (let f = 0; f < 600 && !m.engine.readyToSnap(s); f++) {
          m.engine.step(s, m.engine.DT);
          if (s.motion) {
            for (let i = 0; i < s.defense.length; i++)
              for (let j = i + 1; j < s.defense.length; j++)
                assert.ok(Math.hypot(s.defense[i].x - s.defense[j].x, s.defense[i].y - s.defense[j].y) >= 1.2, `hash/tell shift overlap in ${fk}/${ck}/x=${ballX.toFixed(1)}`);
          }
        }
        assert.ok(m.engine.readyToSnap(s) && !(s.realign && s.realign.active), `hash/tell shift did not settle in ${fk}/${ck}/x=${ballX.toFixed(1)}`);
      }
    }
  }
});

test("post-shift coverage integrity, Shift call wording, Cover-0 SS pickup alignment, realistic realign speed/turn, and motion follower clearance", async () => {
  const m = await load();
  const pb = await sim("playbooks.js");
  const { callClipGroups } = await audio("lexicon.js");
  const forms = Object.keys(m.offense.FORMATIONS);
  const covs = Object.keys(m.defense.COVERAGES);
  const personnels = [null, "nickel", "dime", "base"];

  // 1, 3, 4, 5: Exhaustive sweep over all non-shift motions and shifts across formations x coverages x dirs x personnels.
  for (const mt of ["across", "return", "orbit", "jet", "shift"]) {
    for (const fk of forms) {
      if (!m.offense.motionAllowed(fk, mt)) continue;
      for (const ck of covs) {
        const cov = m.defense.COVERAGES[ck];
        const expectedRushers = 4 + Object.values(cov.roles).filter((r) => r.t === "blitz").length;
        const expectedRobber = Object.values(cov.roles).some((r) => r.t === "zone" && r.zone === "robber");
        for (const dir of [-1, 1]) {
          for (const personnel of personnels) {
            const s = m.engine.createSnap(setup(m, {
              seed: 42, los: 35, ballX: 26.67, dir, formation: fk, concept: "smash", kill: "stick", coverage: ck,
              motion: { type: mt }, ...(personnel ? { personnel } : {}),
            }));
            if (!s.motionMan || s.motionType !== mt) continue;
            const tag = `${mt}/${fk}/${ck}/${personnel || "auto"}/d${dir}`;
            m.engine.command(s, { type: "motion" });
            for (let t = 0; t < 400 && !m.engine.readyToSnap(s); t++) {
              const prev = s.defense.map((d) => ({ x: d.x, y: d.y, f: d.facing }));
              m.engine.step(s, m.engine.DT);
              for (let i = 0; i < s.defense.length; i++) {
                for (let j = i + 1; j < s.defense.length; j++) {
                  const dist = Math.hypot(s.defense[i].x - s.defense[j].x, s.defense[i].y - s.defense[j].y);
                  assert.ok(dist >= 1.2, `${tag} mid-tick ${s.defense[i].role}/${s.defense[j].role} stacked (${dist.toFixed(3)} yd)`);
                }
                const d = s.defense[i];
                const stepDist = Math.hypot(d.x - prev[i].x, d.y - prev[i].y);
                if (mt === "shift") {
                  assert.ok(stepDist * 60 <= 9.0, `${tag} ${d.role} realign speed ${(stepDist * 60).toFixed(2)} yd/s > 9.0`);
                  let df = Math.abs(d.facing - prev[i].f);
                  if (df > Math.PI) df = Math.PI * 2 - df;
                  assert.ok((df * 180) / Math.PI <= 30, `${tag} ${d.role} single-tick facing flip ${((df * 180) / Math.PI).toFixed(1)} deg`);
                } else if (s.motion && !s.motion.done && d.id === s.motion.followerId) {
                  assert.ok(stepDist <= 0.25, `${tag} follower jumped ${stepDist.toFixed(3)} yd in one tick`);
                }
              }
            }
            assert.ok(m.engine.readyToSnap(s), `${tag} never reached readyToSnap`);
            for (let i = 0; i < s.defense.length; i++) {
              for (let j = i + 1; j < s.defense.length; j++) {
                const dist = Math.hypot(s.defense[i].x - s.defense[j].x, s.defense[i].y - s.defense[j].y);
                assert.ok(dist >= 1.2, `${tag} at-snap ${s.defense[i].role}/${s.defense[j].role} stacked (${dist.toFixed(3)} yd)`);
              }
            }
            if (mt !== "jet") {
              const manCounts = new Map();
              let rushers = 0, robbers = 0;
              for (const d of s.defense) {
                const a = d.ai.assign;
                if (a.t === "man" && a.targetId) {
                  manCounts.set(a.targetId, (manCounts.get(a.targetId) || 0) + 1);
                  const tgt = s.byId[a.targetId];
                  if (tgt) {
                    const dx = Math.abs(d.x - tgt.x);
                    assert.ok(dx <= 9.0, `${tag} ${d.role}->${tgt.label} aligned ${dx.toFixed(2)} yd away`);
                    if (mt === "shift" && ck === "cover0" && d.role === "SS") {
                      assert.ok(dx <= 2.5, `${tag} Cover-0 SS aligned ${dx.toFixed(2)} yd from ${tgt.label}`);
                    }
                  }
                }
                if (a.t === "rush" || a.t === "blitz") rushers++;
                if (a.t === "zone" && a.zone === "robber") robbers++;
              }
              for (const [tid, count] of manCounts) assert.equal(count, 1, `${tag} double-covered ${tid}`);
              assert.ok(rushers >= expectedRushers, `${tag} lost blitz rusher (${rushers} < ${expectedRushers})`);
              if (expectedRobber) assert.ok(robbers >= 1, `${tag} lost Cover-1 robber`);
            }
          }
        }
      }
    }
  }

  // Shipped Daily check: Dec 22 McVay snap 1 keeps its Cover-1 robber and single-covered back after motion.
  {
    const game = dailyOf(m, "mcvay", "2026-12-22");
    const s = m.engine.createSnap({ ...m.game.snapSetup(game, game.scenarios[0]), auto: true });
    m.engine.command(s, { type: "set" });
    for (let i = 0; i < 600 && !m.engine.readyToSnap(s); i++) m.engine.step(s, m.engine.DT);
    const manCounts = new Map();
    for (const d of s.defense) if (d.ai.assign.t === "man" && d.ai.assign.targetId) manCounts.set(d.ai.assign.targetId, (manCounts.get(d.ai.assign.targetId) || 0) + 1);
    for (const [tid, count] of manCounts) assert.equal(count, 1, `2026-12-22 mcvay snap 1 double-covered ${tid}`);
    if (Object.values(m.defense.COVERAGES[s.coverageKey].roles).some((r) => r.t === "zone" && r.zone === "robber")) {
      assert.ok(s.defense.some((d) => d.ai.assign.t === "zone" && d.ai.assign.zone === "robber"), "2026-12-22 mcvay snap 1 lost its Cover-1 robber");
    }
  }

  // 2: Call wording says Shift only when a man shifts, everywhere calls are built, with zero missing audio clips.
  const { relayId } = await audio("plan.js");
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "qb", "audio", "manifest.json"), "utf8"));
  const clipSet = new Set(Object.keys(manifest.clips));
  const hasCoach = (id) => clipSet.has(id);
  const hasRelay = (id) => clipSet.has(relayId(id));
  for (const bookId of pb.PLAYBOOK_ORDER) {
    const isShiftBook = pb.PLAYBOOKS[bookId].mechanics.includes("shiftSystem");
    for (const pkg of pb.bookPackages(bookId)) {
      const raw = pb.PLAYBOOKS[bookId].plays.find((p) => p.concept === pkg.p1 && p.type === pkg.play.type && p.formations.includes(pkg.formation));
      const mayShift = pkg.play.motion === "shift" || (!pkg.play.motion && isShiftBook && m.offense.motionAllowed(pkg.formation, "shift"));
      assert.equal(/\bShift\b/i.test(pkg.play.name), !!(mayShift && raw && /\bShift\b/i.test(raw.name)), `bookPackages ${bookId}/${pkg.play.name}`);
    }
  }
  const snapDir = path.join(__dirname, "..", "qb", "data", "first-snaps");
  const files = fs.readdirSync(snapDir).filter((f) => f.endsWith(".json")).sort();
  for (const file of files) {
    const data = JSON.parse(fs.readFileSync(path.join(snapDir, file), "utf8"));
    for (const [bookId, entry] of Object.entries(data.books)) {
      const sc = entry.scenarios[0];
      const book = sc.play ? pb.bookSetup(bookId, sc.play, sc.formation) : pb.bookSetup(bookId);
      const s = m.engine.createSnap({
        seed: sc.seed, los: sc.los, ballX: sc.ballX, dir: sc.dir, down: sc.down, togo: sc.togo,
        formation: sc.formation, concept: sc.concept, kill: sc.kill, coverage: sc.coverage,
        weather: sc.weather, runCredibility: sc.runCredibility, knobs: m.knobs.KNOBS, book, auto: true,
        ...(sc.motion !== undefined ? { motion: sc.motion } : {}),
      });
      const actuallyShifts = !!(s.motionMan && s.motionType === "shift");
      const hasShiftWord = s.call.some((t) => /\bShift\b/i.test(t.text));
      if (bookId === "johnson") {
        assert.equal(hasShiftWord, actuallyShifts, `${file} johnson: motion=${s.motionType} call=${s.call.map((t) => t.text).join(" | ")}`);
      }
      assert.deepEqual(callClipGroups(s.call, hasCoach).missing, [], `${file}/${bookId} missing coach clip`);
      assert.deepEqual(callClipGroups(s.call, hasRelay).missing, [], `${file}/${bookId} missing relay clip`);
    }
  }

  // 6: Motion follower tracking (no box-stall on across/jet, smooth turns, tight snap lag),
  //    gunEmpty wide-RB Cover-0 press + 0-high disguised Cover-3 alignment, and forced shownShell simPressure guard.
  const noBanjo = { ...m.knobs.KNOBS, banjo: 0 };
  for (const [mt, fk, ck, maxLagCap, snapLagCap] of [
    ["across", "tight13", "cover0", 7.0, 4.3],
    ["across", "wing12", "cover0", 7.0, 4.3],
    ["across", "iPro", "cover0", 7.0, 4.3],
    ["across", "aceTwins", "cover1", 9.6, 7.2],
    ["across", "aceTwins", "cover1Dog", 9.6, 7.2],
    ["jet", "tight13", "cover0", 6.5, 6.5],
    ["jet", "gunEmpty", "cover0", 5.6, 5.6],
    ["across", "gunEmpty", "cover0", 6.6, 5.2],
  ]) {
    for (const dir of [-1, 1]) {
      const s = m.engine.createSnap(setup(m, { seed: 7, los: 35, ballX: 26.67, dir, formation: fk, concept: "slantFlat", coverage: ck, motion: { type: mt }, knobs: noBanjo, auto: true }));
      m.engine.command(s, { type: "set" });
      let maxLag = 0, snapLag = 0;
      for (let t = 0; t < 450; t++) {
        m.engine.step(s, m.engine.DT);
        if (s.motion && s.motion.followerId) {
          const f = s.byId[s.motion.followerId], mm = s.byId[s.motion.id];
          maxLag = Math.max(maxLag, Math.hypot(f.x - mm.x, f.y - mm.y));
        }
        if (m.engine.readyToSnap(s) && (!s.motion || s.motion.done || mt === "jet")) {
          const f = s.byId[s.motion.followerId], mm = s.byId[s.motion.id];
          snapLag = Math.hypot(f.x - mm.x, f.y - mm.y);
          break;
        }
      }
      assert.ok(maxLag <= maxLagCap, `${mt}/${fk}/${ck}/d${dir} maxLag ${maxLag.toFixed(2)} > ${maxLagCap}`);
      assert.ok(snapLag <= snapLagCap, `${mt}/${fk}/${ck}/d${dir} snapLag ${snapLag.toFixed(2)} > ${snapLagCap}`);
    }
  }
  // Full-motion jet on aceTwins Cover 1 Dog must not stall past 10.5 yd (was 16.54 yd).
  for (const dir of [-1, 1]) {
    const s = m.engine.createSnap(setup(m, { seed: 7, los: 35, ballX: 26.67, dir, formation: "aceTwins", concept: "slantFlat", coverage: "cover1Dog", motion: { type: "jet" }, knobs: noBanjo, auto: true }));
    m.engine.command(s, { type: "set" });
    let maxLag = 0;
    for (let t = 0; t < 450 && !(s.motion && s.motion.done); t++) {
      m.engine.step(s, m.engine.DT);
      if (s.motion && s.motion.followerId) {
        const f = s.byId[s.motion.followerId], mm = s.byId[s.motion.id];
        maxLag = Math.max(maxLag, Math.hypot(f.x - mm.x, f.y - mm.y));
      }
    }
    assert.ok(maxLag <= 10.5, `full-motion jet aceTwins/cover1Dog/d${dir} maxLag ${maxLag.toFixed(2)} > 10.5`);
  }
  // gunEmpty wide-split RB keeps inside-press SS in Cover 0, and 0-high disguised Cover 3 matches Cover 0 closely.
  for (const dir of [-1, 1]) {
    const s = m.engine.createSnap(setup(m, { seed: 7, los: 35, ballX: 26.67, dir, formation: "gunEmpty", concept: "slantFlat", coverage: "cover0", motion: null, knobs: noBanjo }));
    const ss = s.byId.d_SS;
    assert.ok(ss && ss.y <= s.los + 2.5, `gunEmpty cover0 wide RB SS backed off to +${(ss.y - s.los).toFixed(2)}`);
  }
  let divSum = 0, divN = 0;
  for (const fk of forms) {
    for (const dir of [-1, 1]) {
      const s0 = m.engine.createSnap(setup(m, { seed: 7, los: 35, ballX: 26.67, dir, formation: fk, concept: "slantFlat", coverage: "cover0", shownShell: "0", motion: null, knobs: noBanjo }));
      const s3 = m.engine.createSnap(setup(m, { seed: 7, los: 35, ballX: 26.67, dir, formation: fk, concept: "slantFlat", coverage: "cover3", shownShell: "0", motion: null, knobs: noBanjo }));
      for (const id of ["d_FS", "d_SS"]) {
        divSum += Math.hypot(s0.byId[id].x - s3.byId[id].x, s0.byId[id].y - s3.byId[id].y);
        divN++;
      }
    }
  }
  assert.ok(divSum / divN <= 5.5, `Cover 0 vs 0-high disguised Cover 3 mean safety divergence ${(divSum / divN).toFixed(2)} > 5.5`);
  // Forced shownShell "1"/"2" on simPressure shifts settles without delay-of-game lockup.
  for (const sh of ["1", "2"]) {
    for (const fk of forms) {
      if (!m.offense.motionAllowed(fk, "shift")) continue;
      for (const dir of [-1, 1]) {
        const s = m.engine.createSnap(setup(m, { seed: 7, los: 35, ballX: 26.67, dir, formation: fk, concept: "slantFlat", coverage: "simPressure", shownShell: sh, motion: { type: "shift" }, knobs: noBanjo, auto: true }));
        m.engine.command(s, { type: "set" });
        for (let t = 0; t < 450 && !m.engine.readyToSnap(s); t++) m.engine.step(s, m.engine.DT);
        assert.ok(m.engine.readyToSnap(s), `simPressure shownShell=${sh} ${fk}/d${dir} shift never settled`);
      }
    }
  }
});

test("lateral routes throttle and work back at SIDELINE_OUTLET, predictRoute mirrors it, air chase stays in bounds, and verticals are unchanged", async () => {
  const m = await load();
  const fld = await sim("field.js");
  const W = fld.FIELD_WIDTH;
  const SL = m.routes.SIDELINE_OUTLET;
  const knobs = { ...m.knobs.KNOBS, rushTime: 50 };

  // 1. Lateral/out-breaking routes reaching the sideline throttle at SIDELINE_OUTLET,
  // work back toward the QB, stay in bounds and past the line, and never turn up the paint.
  const lateralCases = [
    { name: "flat", formation: "gunTrips", concept: "slantFlat", route: "flat", ballX: fld.HASH_RIGHT, dir: 1 },
    { name: "flat-left", formation: "gunTrips", concept: "slantFlat", route: "flat", ballX: fld.HASH_LEFT, dir: -1 },
    { name: "arrow", formation: "gunTrips", concept: "stick", route: "arrow", ballX: fld.HASH_RIGHT, dir: 1 },
    { name: "swing", formation: "gunBunch", concept: "mesh", route: "swing", ballX: fld.HASH_LEFT, dir: 1 },
    { name: "stickOut", formation: "ucDoubles", concept: "daggerStick", route: "stickOut", ballX: fld.HASH_RIGHT, dir: 1, coverage: "cover1", seed: 1 },
    { name: "corner", formation: "gunBunch", concept: "mesh", route: "corner", ballX: fld.HASH_RIGHT, dir: 1 },
    { name: "deepCross", formation: "tight13", concept: "leakShot", route: "deepCross", ballX: fld.HASH_LEFT, dir: 1 },
  ];
  const leadErrs = [];
  for (const c of lateralCases) {
    const cfg = setup(m, { knobs, seed: c.seed || 19, los: 35, ballX: c.ballX, dir: c.dir, formation: c.formation, concept: c.concept, kill: "verts", coverage: c.coverage || "cover3" });
    const s = m.engine.createSnap(cfg);
    m.engine.command(s, { type: "snap" });
    const r = s.receivers.find((x) => x.route && x.route.key === c.route);
    assert.ok(r, `${c.name}: found route ${c.route}`);
    // The measured body takes longer to cross to the sideline.
    if (s.physics === 2) s.rushers = [];
    assert.equal(r.route.vertical, false, `${c.name}: non-vertical`);
    for (const pt of r.route.pts) {
      assert.ok(pt.x >= SL - 1e-6 && pt.x <= W - SL + 1e-6, `${c.name}: waypoint x=${pt.x.toFixed(2)} inside SIDELINE_OUTLET`);
    }
    let sawBrake = false;
    let sawBack = false;
    let sawSettled = false;
    let brakeY = null;
    let wallEdge = null;
    let maxClimbAfterBrake = 0;
    const hist = [];
    for (let i = 0; i < (s.physics === 2 ? 720 : 420) && s.phase !== "dead"; i++) {
      m.engine.step(s);
      const edge = Math.min(r.x, W - r.x);
      assert.ok(!m.engine.outOfBounds(r), `${c.name}: out of bounds at t=${s.t.toFixed(2)}`);
      assert.ok(edge >= SL - 0.6, `${c.name}: edge=${edge.toFixed(2)} stayed inside SIDELINE_OUTLET`);
      if (r.route.sideline) {
        if (r.route.sideline.phase === "brake" && !sawBrake) {
          sawBrake = true;
          brakeY = r.y;
        }
        if (r.route.sideline.phase === "back") {
          if (!sawBack) wallEdge = edge;
          sawBack = true;
          assert.ok(r.y >= s.los, `${c.name}: behind line during work-back (y=${r.y.toFixed(2)} < los=${s.los})`);
        }
      }
      if (sawBrake) {
        maxClimbAfterBrake = Math.max(maxClimbAfterBrake, r.y - brakeY);
        if (r.status === "settled") {
          sawSettled = true;
          assert.ok(r.y >= s.los, `${c.name}: settled behind line (y=${r.y.toFixed(2)} < los=${s.los})`);
        }
      }
      hist.push({ t: s.t, x: r.x, y: r.y });
    }
    assert.ok(sawBrake, `${c.name}: entered sideline brake`);
    assert.ok(sawBack, `${c.name}: worked back toward QB`);
    if (c.route !== "corner" && c.route !== "deepCross") {
      assert.ok(sawSettled, `${c.name}: settled facing QB`);
      assert.ok(Math.min(r.x, W - r.x) > wallEdge + 0.4, `${c.name}: worked back inward (${wallEdge.toFixed(2)} -> ${Math.min(r.x, W - r.x).toFixed(2)})`);
    }
    assert.ok(maxClimbAfterBrake < 3.5, `${c.name}: did not streak up the paint (climbed ${maxClimbAfterBrake.toFixed(2)} yd after brake)`);

    // 2. predictRoute and leadPoint mirror the sideline throttle-back.
    const s2 = m.engine.createSnap(cfg);
    m.engine.command(s2, { type: "snap" });
    const r2 = s2.receivers.find((x) => x.route && x.route.key === c.route);
    for (const t0 of [1.2, 1.8, 2.4, 3.0]) {
      while (s2.phase === "live" && s2.t < t0) m.engine.step(s2);
      if (s2.phase !== "live") break;
      const lp = m.engine.leadPoint(s2, r2, m.engine.autoThrowType(s2, r2));
      assert.ok(lp.x >= SL - 0.05 && lp.x <= W - SL + 0.05, `${c.name}@${t0}: leadPoint x=${lp.x.toFixed(2)} inside SIDELINE_OUTLET`);
      const pred = m.engine.predictRoute(r2, 0.7, s2, { thrown: true });
      const fut = hist.find((h) => h.t >= s2.t + 0.7 - 1e-4);
      if (fut) leadErrs.push(Math.hypot(pred.x - fut.x, pred.y - fut.y));
    }
  }
  leadErrs.sort((a, b) => a - b);
  assert.ok(leadErrs[Math.floor(leadErrs.length / 2)] < 0.5, `median sideline predictRoute error ${leadErrs[Math.floor(leadErrs.length / 2)].toFixed(2)} yd`);

  // 3. Open leakShot and paBoot flats thrown at the beat stay in bounds (no sideline OOB).
  let openFlats = 0;
  let sideOob = 0;
  for (const [concept, formation] of [["leakShot", "tight13"], ["paBoot", "ucDoubles"]]) {
    for (const ballX of [fld.HASH_LEFT, fld.CENTER_X, fld.HASH_RIGHT]) {
      for (let seed = 1; seed <= 6; seed++) {
        const s = m.engine.createSnap(setup(m, { seed, los: 35, ballX, dir: 1, formation, concept, kill: "verts", coverage: "cover3", auto: true }));
        m.engine.command(s, { type: "snap" });
        const target = s.receivers.find((r) => r.route && r.route.key === "flat");
        if (!target) continue;
        let threw = false;
        for (let i = 0; i < 450 && s.phase !== "dead"; i++) {
          if (!threw && s.phase === "live" && s.t >= s.lastBeat - 0.15) {
            const snap = m.engine.readSnapshot(s).find((x) => x.id === target.id);
            if (snap && snap.open >= 0.7 && snap.sep >= 1.5) {
              openFlats++;
              threw = m.engine.command(s, { type: "throw", id: target.id, throwType: m.engine.autoThrowType(s, target) });
            }
          }
          m.engine.step(s);
        }
        if (threw && s.result && s.result.kind === "incomplete" && s.result.why === "out of bounds" && s.ball.y <= fld.END_LINE_OPP) sideOob++;
      }
    }
  }
  assert.ok(openFlats >= 10, `tested ${openFlats} open leakShot/paBoot flats`);
  assert.equal(sideOob, 0, `open leakShot/paBoot flats went sideline OOB ${sideOob}/${openFlats}`);

  // 4. Air-phase ball chase clamps x inside the field even when a wide throw sails out of bounds.
  {
    const s = m.engine.createSnap(setup(m, { knobs, seed: 7, los: 35, ballX: fld.HASH_RIGHT, dir: 1, formation: "gunTrips", concept: "slantFlat", kill: "verts", coverage: "cover3" }));
    m.engine.command(s, { type: "snap" });
    const r = s.receivers.find((x) => x.route && x.route.key === "flat");
    while (s.phase === "live" && s.t < 1.5) m.engine.step(s);
    m.engine.command(s, { type: "throw", id: r.id, throwType: "bullet", offset: { x: 8, y: 0 } });
    while (s.phase === "air") {
      m.engine.step(s);
      assert.ok(r.x >= 0 && r.x <= W, `air-phase ball chase ran OOB (x=${r.x.toFixed(2)})`);
    }
  }

  // 5. Vertical routes stay marked vertical, never enter sideline outlet, and climb upfield.
  for (const routeKey of ["go", "fade", "seam", "bendSeam", "wheel", "outUp", "sluggo"]) {
    const built = m.routes.buildRoutePath(routeKey, 1, W - 4, 35);
    assert.equal(built.vertical, true, `${routeKey} marked vertical`);
  }
  {
    const s = m.engine.createSnap(setup(m, { knobs, seed: 11, los: 35, ballX: fld.HASH_RIGHT, dir: 1, formation: "gunTrips", concept: "verts", kill: "verts", coverage: "cover3" }));
    m.engine.command(s, { type: "snap" });
    const goR = s.receivers.find((r) => r.route && r.route.key === "go");
    for (let i = 0; i < 180 && s.phase !== "dead"; i++) {
      m.engine.step(s);
      assert.ok(!goR.route.sideline, "go never enters sideline outlet");
    }
    assert.ok(goR.y > (s.physics === 2 ? 47 : 55) && goR.vy > 4, `go still climbs vertically (y=${goR.y.toFixed(1)}, vy=${goR.vy.toFixed(1)})`);
  }
});

test("predictRoute and leadPoint mirror end-line settle and air chase stays inside the back of the end zone", async () => {
  const m = await load();
  const fld = await sim("field.js");
  const knobs = { ...m.knobs.KNOBS, rushTime: 50 };
  const errs = [];
  for (const [concept, formation, routeKey] of [["verts", "gunTrips", "go"], ["verts", "gunTrips", "bendSeam"], ["leakShot", "tight13", "seam"], ["paBoot", "iPro", "go"], ["drive", "ucDoubles", "post"]]) {
    const cfg = setup(m, { knobs, seed: 11, los: 92, ballX: fld.CENTER_X, dir: 1, formation, concept, kill: "verts", coverage: "cover3" });
    const s = m.engine.createSnap(cfg);
    m.engine.command(s, { type: "snap" });
    const r = s.receivers.find((x) => x.route && x.route.key === routeKey);
    assert.ok(r, `${concept}/${routeKey}: found`);
    const hist = [];
    for (let i = 0; i < 240 && s.phase !== "dead"; i++) {
      m.engine.step(s);
      assert.ok(r.y <= fld.END_LINE_OPP, `${concept}/${routeKey}: ran past end line (y=${r.y.toFixed(2)})`);
      hist.push({ t: s.t, x: r.x, y: r.y });
    }
    assert.equal(r.status, "settled", `${concept}/${routeKey}: settled in front of end line`);
    assert.ok(r.y <= fld.END_LINE_OPP - 1.2, `${concept}/${routeKey}: settled at y=${r.y.toFixed(2)}`);

    const s2 = m.engine.createSnap(cfg);
    m.engine.command(s2, { type: "snap" });
    const r2 = s2.receivers.find((x) => x.route && x.route.key === routeKey);
    for (const t0 of [1.2, 1.8, 2.4]) {
      while (s2.phase === "live" && s2.t < t0) m.engine.step(s2);
      if (s2.phase !== "live") break;
      const lp = m.engine.leadPoint(s2, r2, m.engine.autoThrowType(s2, r2));
      assert.ok(lp.y <= fld.END_LINE_OPP - 1.75, `${concept}/${routeKey}@${t0}: leadPoint y=${lp.y.toFixed(2)} inside end-line settle`);
      const pred = m.engine.predictRoute(r2, 0.8, s2, { thrown: true });
      const fut = hist.find((h) => h.t >= s2.t + 0.8 - 1e-4);
      if (fut) errs.push(Math.hypot(pred.x - fut.x, pred.y - fut.y));
    }
  }
  errs.sort((a, b) => a - b);
  assert.ok(errs[Math.floor(errs.length / 2)] < 0.5, `median end-line predictRoute error ${errs[Math.floor(errs.length / 2)].toFixed(2)} yd`);

  // Air-phase ball chase clamps y inside the back of the end zone when a throw sails long.
  const s = m.engine.createSnap(setup(m, { knobs, seed: 7, los: 94, ballX: fld.CENTER_X, dir: 1, formation: "gunTrips", concept: "verts", kill: "verts", coverage: "cover3" }));
  m.engine.command(s, { type: "snap" });
  const goR = s.receivers.find((x) => x.route && x.route.key === "go");
  while (s.phase === "live" && s.t < 1.3) m.engine.step(s);
  m.engine.command(s, { type: "throw", id: goR.id, throwType: "lob", offset: { x: 0, y: 8 } });
  while (s.phase === "air") {
    m.engine.step(s);
    assert.ok(goR.y <= fld.END_LINE_OPP, `air-phase ball chase ran out the back of the end zone (y=${goR.y.toFixed(2)})`);
  }
});

test("play-action shots read the shot ahead of any flat/arrow/swing outlet", async () => {
  const m = await load();
  const off = await sim("offense.js");
  const OUTLETS = new Set(["flat", "arrow", "swing"]);
  const SHOTS = new Set(["deepCross", "post", "dig", "go", "seam", "corner", "wheel"]);
  for (const [key, c] of Object.entries(off.CONCEPTS)) {
    if (c.drop?.gun !== "paShot" && c.drop?.center !== "paShot") continue;
    let sawOutlet = null;
    for (const role of c.reads) {
      const route = c.routes[role];
      if (OUTLETS.has(route)) sawOutlet = `${role}:${route}`;
      else if (sawOutlet && SHOTS.has(route)) {
        assert.fail(`${key}: outlet ${sawOutlet} listed ahead of shot ${role}:${route} in reads [${c.reads.join(", ")}]`);
      }
    }
  }
  // Under tight13 with max protect, f2 stays in to block and 13 Leak Shot reads [deepCross, flat].
  const s = m.engine.createSnap(setup(m, { seed: 7, los: 35, ballX: 26.67, dir: 1, formation: "tight13", concept: "leakShot", kill: "verts", coverage: "cover3", protection: "max" }));
  assert.deepEqual(
    s.reads.map((r) => s.byId[r.id].routeKey),
    ["deepCross", "flat"],
    "13 Leak Shot under tight13 + max protect reads deep cross first, flat outlet second",
  );
});

test("man defender arrives and stays on a settled sideline outlet instead of sprinting through him", async () => {
  const m = await load();
  const fld = await sim("field.js");
  const knobs = { ...m.knobs.KNOBS, rushTime: 50 };
  const s = m.engine.createSnap(setup(m, { knobs, seed: 11, los: 35, ballX: fld.HASH_RIGHT, dir: 1, formation: "gunTrips", concept: "slantFlat", kill: "verts", coverage: "cover1" }));
  m.engine.command(s, { type: "snap" });
  const r = s.receivers.find((x) => x.route && x.route.key === "flat");
  const d = s.defense.find((x) => x.ai && x.ai.assign && x.ai.assign.t === "man" && x.ai.assign.targetId === r.id);
  assert.ok(r && d, "found flat receiver and assigned man defender");
  let tSettle = null;
  let maxAfterSettle = 0;
  let oobDef = false;
  for (let i = 0; i < 330 && s.phase !== "dead"; i++) {
    m.engine.step(s);
    if (d.x < 0 || d.x > fld.FIELD_WIDTH) oobDef = true;
    if (tSettle === null && r.status === "settled") tSettle = s.t;
    if (tSettle !== null && s.t - tSettle >= 0.8 && s.t - tSettle <= 2.2) {
      const dist = Math.hypot(d.x - r.x, d.y - r.y);
      if (dist > maxAfterSettle) maxAfterSettle = dist;
    }
  }
  assert.ok(tSettle !== null, "flat receiver settled after sideline work-back");
  assert.equal(oobDef, false, "man defender stayed in bounds while receiver worked back");
  assert.ok(maxAfterSettle < 2.5, `man defender stayed on settled receiver instead of sprinting through (max dist ${maxAfterSettle.toFixed(2)} yd)`);
});

test("deep cross defense: hook carry with safety over top, blocking-man rob at crosser depth, backside corner squeeze, and 7-on-3 spare help with no defender out of bounds", async () => {
  const m = await load();
  const fld = await sim("field.js");
  const { command, step, createSnap, readSnapshot } = m.engine;
  const knobs = { ...m.knobs.KNOBS, rushTime: 50 };
  const base = { los: 35, ballX: fld.CENTER_X, dir: 1, down: 1, togo: 10, knobs, auto: true };

  // 1. Hook defender walls and carries deepCross across the field with a safety over the top (13 Leak Shot vs Cover 3,
  //    both in standard 7-on-3 help mode and in 4-route carryCross mode on PA Crossers).
  {
    const s = createSnap({ ...base, seed: 7, formation: "tight13", concept: "leakShot", kill: "leakShot", coverage: "cover3", protection: "max" });
    command(s, { type: "snap" });
    const cross = s.receivers.find((r) => r.routeKey === "deepCross");
    assert.ok(cross, "found deepCross on 13 Leak Shot");
    let underTicks = 0;
    let overTopTicks = 0;
    for (let i = 0; i < 240 && s.phase === "live"; i++) {
      step(s);
      if (s.t >= 1.5 && s.t <= 3.0) {
        const under = s.defense.find((d) => {
          const z = d.ai.assign.t === "zone" && s.zones[d.ai.assign.zone];
          return !d.rush && z && z.kind !== "deep" && d.y <= cross.y + 1.5 && Math.hypot(d.x - cross.x, d.y - cross.y) < 6.5;
        });
        if (under) underTicks++;
        const overTop = s.defense.find((d) => {
          const z = d.ai.assign.t === "zone" && s.zones[d.ai.assign.zone];
          return !d.rush && z && z.kind === "deep" && d.y >= cross.y - 1 && Math.hypot(d.x - cross.x, d.y - cross.y) < 9.5;
        });
        if (overTop) overTopTicks++;
      }
    }
    assert.ok(underTicks >= 10, `expected hook defender carrying underneath deepCross on 13 Leak Shot, saw ${underTicks} ticks`);
    assert.ok(overTopTicks >= 10, `expected deep safety over top of deepCross on 13 Leak Shot, saw ${overTopTicks} ticks`);

    const p = createSnap({ ...base, seed: 7, formation: "iPro", concept: "paCrossers", kill: "paCrossers", coverage: "cover3" });
    command(p, { type: "snap" });
    const pCross = p.receivers.find((r) => r.routeKey === "deepCross");
    let carryTicks = 0;
    for (let i = 0; i < 240 && p.phase === "live"; i++) {
      step(p);
      if (p.t >= 1.5 && p.t <= 3.0) {
        const carrier = p.defense.find((d) => !d.rush && d.ai.carryOver === pCross.id);
        if (carrier && Math.hypot(carrier.x - pCross.x, carrier.y - pCross.y) < 7.5) carryTicks++;
      }
    }
    assert.ok(carryTicks >= 10, `expected hook carryCross defender tracking deepCross on PA Crossers, saw ${carryTicks} ticks`);
  }

  // 2. A man defender whose assignment stays in to block helps underneath at the crosser's depth rather than 8.5 yd (13 Leak Shot vs twoMan).
  //    He is there within 1.2 s of the crosser himself reaching 12 yd, whenever the route brings him there.
  //    On some seeds he has to work round the corner trailing that crosser, so it is counted over 20.
  let robbed = 0;
  for (let seed = 7; seed < 27; seed++) {
    const s = createSnap({ ...base, seed, formation: "tight13", concept: "leakShot", kill: "leakShot", coverage: "twoMan", protection: "max" });
    command(s, { type: "snap" });
    const cross = s.receivers.find((r) => r.routeKey === "deepCross");
    const droppers = s.defense.filter((d) => {
      if (d.rush || d.ai.assign.t !== "man") return false;
      const man = s.byId[d.ai.assign.targetId];
      return man && man.route && man.route.block;
    });
    assert.ok(droppers.length >= 1, "found man defender assigned to a blocker");
    let robbedDeep = false;
    let deepAt = null;
    for (let i = 0; i < 420 && s.phase === "live" && !robbedDeep; i++) {
      step(s);
      if (deepAt === null && cross.y - s.los >= 12) deepAt = s.t;
      if (deepAt !== null && s.t > deepAt + 1.2) break;
      for (const d of droppers) {
        if (d.y - s.los >= 12 && Math.hypot(d.x - cross.x, d.y - cross.y) < 6.5) robbedDeep = true;
      }
    }
    if (robbedDeep) robbed++;
  }
  assert.ok(robbed >= 12, `man defender on a blocker should climb past 8.5 yd to rob deepCross at its depth (${robbed} of 20 seeds)`);

  // 3. Backside deep corner with no vertical threat on his side squeezes an incoming deepCross into his half (13 Leak Shot vs Cover 4),
  //    while a corner facing a vertical on his side (verts vs Cover 4) stays over his vertical threat.
  {
    const s = createSnap({ ...base, seed: 7, formation: "tight13", concept: "leakShot", kill: "leakShot", coverage: "cover4", protection: "max" });
    command(s, { type: "snap" });
    const cross = s.receivers.find((r) => r.routeKey === "deepCross");
    let squeezed = false;
    for (let i = 0; i < 240 && s.phase === "live"; i++) {
      step(s);
      if (s.t >= 1.8 && s.t <= 3.2) {
        const cb = s.defense.find((d) => {
          const z = d.ai.assign.t === "zone" && s.zones[d.ai.assign.zone];
          return !d.rush && z && z.kind === "deep" && d.pos === "CB" && (cross.x - s.ballX) * (z.lx - s.ballX) > 0;
        });
        if (cb && Math.hypot(cb.x - cross.x, cb.y - cross.y) < 7.0) squeezed = true;
      }
    }
    assert.ok(squeezed, "backside deep corner with no vertical on his side should squeeze incoming deepCross");

    const v = createSnap({ ...base, seed: 7, formation: "gunTrips", concept: "verts", kill: "verts", coverage: "cover4" });
    command(v, { type: "snap" });
    const goR = v.receivers.find((r) => r.routeKey === "go");
    let cbNearGo = 0;
    for (let i = 0; i < 180 && v.phase === "live"; i++) {
      step(v);
      if (v.t >= 1.6 && v.t <= 2.6) {
        const cb = v.defense.find((d) => !d.rush && d.pos === "CB" && (goR.x - v.ballX) * (d.x - v.ballX) > 0);
        if (cb && cb.y >= goR.y - 1 && Math.hypot(cb.x - goR.x, cb.y - goR.y) < 9.0) cbNearGo++;
      }
    }
    assert.ok(cbNearGo >= 10, `corner facing a vertical on his side must stay on top of go (saw ${cbNearGo} ticks)`);
  }

  // 4. Spare-defender help counts threatening routes: 13 Leak Shot with 2-yard flat outlets (7 on 3) still keeps help active.
  //    The bracket is read over the stretch of the route the old 2.5 s and 2.9 s spanned, 11 to 13 yd downfield:
  //    its tightest point there, and where it stands at 13 yd. A defender standing on the ball at this depth reads
  //    about 0.35, and the helper sitting underneath seldom gets a hand on it in flight, so the bracket is asked of
  //    the contest itself: the first defender is within a stride of the catch, and the picture shows it as tight or
  //    covered. (With spare help off he is over 1.2 yd away and the picture reads about 0.7.)
  {
    let sumLow = 0;
    let sum13 = 0;
    let roomLow = 0;
    let room13 = 0;
    let n = 0;
    let sat = 0;
    for (let seed = 10; seed < 18; seed++) {
      const s = createSnap({ ...base, seed, formation: "tight13", concept: "leakShot", kill: "leakShot", coverage: "cover2", protection: "max" });
      command(s, { type: "snap" });
      const cross = s.receivers.find((r) => r.routeKey === "deepCross");
      const open = () => readSnapshot(s).find((x) => x.id === cross.id);
      const room = () => Math.min(10, m.engine.catchContest(s, cross)?.room ?? 10);
      let low = Infinity;
      let near = Infinity;
      let helped = false;
      for (let i = 0; i < 360 && s.phase === "live" && cross.y - s.los < 13; i++) {
        step(s);
        if (s.helpSitT === s.t && (s.helpSit.has(cross.id) || s.helpSitFlat.has(cross.id))) helped = true;
        if (cross.y - s.los >= 11 && i % 3 === 0) {
          const q = open();
          if (q) (low = Math.min(low, q.open)), (near = Math.min(near, room()));
        }
      }
      assert.ok(s.helpCount >= 5, `spare-defender help should count only the threatening route (helpCount ${s.helpCount})`);
      if (helped) sat++;
      const q13 = open();
      if (q13 && Number.isFinite(low)) {
        const r13 = room();
        (sumLow += Math.min(low, q13.open)), (sum13 += q13.open), (roomLow += Math.min(near, r13)), (room13 += r13), n++;
      }
    }
    assert.ok(sat >= 6, `a spare defender should sit under the 13 Leak Shot deepCross (${sat} of 8 seeds)`);
    const avg = (x) => (x / Math.max(1, n)).toFixed(2);
    const said = `13 Leak Shot deepCross vs Cover 2 with 2-yd flat outlets should stay bracketed (tightest from 11 yd=${avg(sumLow)}, ${avg(roomLow)} yd; 13 yd=${avg(sum13)}, ${avg(room13)} yd)`;
    assert.ok(n > 0 && roomLow / n < 0.8 && room13 / n < 1.6, said);
    assert.ok(sumLow / n < 0.55 && sum13 / n < 0.85, said);
  }

  // 5. No defender steps out of bounds across sideline-pushing deep-cross and boot snaps.
  const oobCases = [
    { formation: "tight13", concept: "leakShot", coverage: "cover3", ballX: fld.HASH_LEFT, protection: "max" },
    { formation: "tight13", concept: "leakShot", coverage: "cover4", ballX: fld.HASH_RIGHT, protection: "max" },
    { formation: "iPro", concept: "yankee", coverage: "cover2", ballX: fld.HASH_RIGHT, protection: "check" },
    { formation: "aceTwins", concept: "paBoot", coverage: "cover3", ballX: fld.HASH_LEFT },
    { formation: "aceTwins", concept: "paBoot", coverage: "cover1", ballX: fld.HASH_RIGHT },
    { formation: "aceTwins", concept: "overWheel", coverage: "palms", ballX: fld.HASH_LEFT },
  ];
  for (const c of oobCases) {
    for (const seed of [3, 17, 41]) {
      const s = createSnap({ ...base, seed, ballX: c.ballX, formation: c.formation, concept: c.concept, kill: c.concept, coverage: c.coverage, ...(c.protection ? { protection: c.protection } : {}) });
      command(s, { type: "snap" });
      for (let i = 0; i < 260 && s.phase !== "dead"; i++) {
        step(s);
        for (const d of s.defense) {
          assert.ok(d.x >= 0 && d.x <= fld.FIELD_WIDTH, `${c.concept}/${c.coverage} seed=${seed} t=${s.t.toFixed(2)} ${d.id} stepped OOB at x=${d.x.toFixed(2)}`);
        }
      }
    }
  }

  // 6. On Long-Fake Dig, underneath spare men bite when the play-action fake convinces them
  //    (leaving the dig open behind the linebackers) and rob the dig when the fake fails.
  //    Read once the dig is 4 yd inside where he lined up, as he was at the old 2.8 s.
  for (const cov of ["cover2", "cover3"]) {
    let biteOpen = 0;
    let noBiteOpen = 0;
    let n = 0;
    for (let seed = 10; seed < 18; seed++) {
      for (const [rc, add] of [[0.85, (v) => (biteOpen += v)], [0.1, (v) => (noBiteOpen += v)]]) {
        const s = createSnap({ ...base, seed, formation: "aceTwins", concept: "longDig", kill: "longDig", coverage: cov, protection: "check", runCredibility: rc });
        command(s, { type: "snap" });
        const dig = s.receivers.find((r) => r.routeKey === "dig");
        const from = Math.abs(dig.x - s.ballX);
        for (let i = 0; i < 300 && s.phase === "live" && Math.abs(dig.x - s.ballX) > from - 4; i++) step(s);
        const q = readSnapshot(s).find((x) => s.byId[x.id].routeKey === "dig");
        if (q) add(q.open);
      }
      n++;
    }
    assert.ok(biteOpen / n > noBiteOpen / n + 0.15, `Long Dig vs ${cov} should be noticeably more open when fake bites (${(biteOpen / n).toFixed(2)}) than when fake fails (${(noBiteOpen / n).toFixed(2)})`);
  }

  // 7. Blocker-drop hold & Cover 0 safety: man defenders whose assignment blocks hold through
  //    the play fake (and through a post-snap read without a fake) before helping, and the
  //    Cover 0 safety does not bail deep before a route threatens deep.
  {
    for (const cov of ["cover0", "cover1"]) {
      const s = createSnap({ ...base, seed: 7, formation: "tight13", concept: "leakShot", kill: "leakShot", coverage: cov, protection: "max" });
      const startPos = new Map(s.defense.map((d) => [d.id, { x: d.x, y: d.y }]));
      command(s, { type: "snap" });
      const fakeDur = s.drop.fake;
      assert.ok(fakeDur > 0.5, "13 Leak Shot has a play-action fake");
      for (let i = 0; i < 120 && s.phase === "live" && s.t <= fakeDur; i++) {
        step(s);
        for (const d of s.defense) {
          if (d.rush || d.ai.assign.t !== "man" || d.ai.assign.addOn) continue;
          const man = s.byId[d.ai.assign.targetId];
          if (!man || man.status !== "blocking") continue;
          const sp = startPos.get(d.id);
          if (cov === "cover0" && d.pos === "S" && s.t <= 0.45) {
            assert.ok(d.y - sp.y < 3.5, `Cover 0 safety ${d.id} bailed deep early at t=${s.t.toFixed(2)} (dy=${(d.y - sp.y).toFixed(2)})`);
          }
          assert.ok(Math.abs(d.x - sp.x) < 4.5, `${cov} man defender ${d.id} left blocker during fake at t=${s.t.toFixed(2)} (dx=${Math.abs(d.x - sp.x).toFixed(2)})`);
        }
      }
    }
    // Without a play fake, a man defender on a blocker still holds through his initial read.
    const nf = createSnap({ ...base, seed: 7, formation: "tight13", concept: "verts", kill: "verts", coverage: "cover1", protection: "max" });
    const nfStart = new Map(nf.defense.map((d) => [d.id, { x: d.x, y: d.y }]));
    command(nf, { type: "snap" });
    assert.ok(!nf.drop.fake, "verts has no play fake");
    for (let i = 0; i < 40 && nf.phase === "live" && nf.t <= 0.45; i++) {
      step(nf);
      for (const d of nf.defense) {
        if (d.rush || d.ai.assign.t !== "man" || d.ai.assign.addOn) continue;
        const man = nf.byId[d.ai.assign.targetId];
        if (!man || man.status !== "blocking") continue;
        const sp = nfStart.get(d.id);
        assert.ok(Math.abs(d.x - sp.x) < 3.5, `no-fake man defender ${d.id} left blocker at t=${nf.t.toFixed(2)} before reading block`);
      }
    }
  }

  // 8. 7-on-3 flat corner timing & half-field reach: flat corners hold through the fake and
  //    when helping as an extra defender never cross the midline to hunt a deep cross across the field.
  {
    for (const cfg of [
      { formation: "tight13", concept: "leakShot", coverage: "tampa2", protection: "max", seed: 13 },
      { formation: "iPro", concept: "yankee", coverage: "cover2", protection: "check", seed: 7 },
    ]) {
      const s = createSnap({ ...base, seed: cfg.seed, formation: cfg.formation, concept: cfg.concept, kill: cfg.concept, coverage: cfg.coverage, protection: cfg.protection, runCredibility: 0.1 });
      const flatStart = new Map();
      for (const d of s.defense) {
        const z = d.ai.assign.t === "zone" && s.zones[d.ai.assign.zone];
        if (!d.rush && z && z.flat) flatStart.set(d.id, { x: d.x, side: z.lx < s.ballX ? -1 : 1 });
      }
      assert.ok(flatStart.size >= 2, `found flat corners in ${cfg.concept}/${cfg.coverage}`);
      command(s, { type: "snap" });
      for (let i = 0; i < 200 && s.phase === "live" && s.t <= 2.6; i++) {
        step(s);
        for (const [id, info] of flatStart.entries()) {
          const d = s.byId[id];
          if (s.t <= s.drop.fake) {
            assert.ok(Math.abs(d.x - info.x) < 4.8, `${cfg.concept}/${cfg.coverage} flat corner ${id} left flat during fake at t=${s.t.toFixed(2)}`);
          }
          if (d.ai.helpExtra) {
            assert.ok((d.x - s.ballX) * info.side >= 0, `${cfg.concept}/${cfg.coverage} helping flat corner ${id} crossed midline at t=${s.t.toFixed(2)} (x=${d.x.toFixed(2)}, ballX=${s.ballX})`);
          }
        }
      }
    }
  }

  // 9. Intercept visibility at release (ball.js): only off-picture underneath helpers closing
  //    from > 7.5 yd with their backs to the QB are limited to break-ups; deep-zone defenders,
  //    primary man defenders, and any defender in the picture keep their full pick chance.
  {
    const ballMod = await sim("ball.js");
    const rngMod = await sim("rng.js");
    const runContest = (relDef, defFacing, defAi) => {
      let ints = 0;
      let pbus = 0;
      for (let seed = 1; seed <= 250; seed++) {
        const rng = rngMod.createRng(`vis:${seed}`);
        const from = { x: 26.65, y: 30 };
        const aim = { x: 26.65, y: 45 };
        const rec = { id: "r1", x: 26.65, y: 44.3, vx: 0, vy: 5, status: "route", attrs: { hands: 0.8, reach: 3.0 } };
        const def = { id: "d1", x: relDef.x, y: relDef.y, vx: 0, vy: 0, facing: defFacing, rush: null, ai: defAi, attrs: { hands: 0.65, reach: 2.9 } };
        const st = {
          t: 2.0,
          los: 35,
          knobs: { ...m.knobs.KNOBS, ballHawk: 1.0 },
          qb: { x: from.x, y: from.y, vx: 0, vy: 0 },
          receivers: [rec],
          defense: [def],
          zones: {
            halfW: { kind: "deep" },
            flatR: { kind: "under" },
          },
          byId: { r1: rec, d1: def },
          weather: null,
        };
        ballMod.launch(st, aim, "touch", {
          targetId: "r1",
          pressure: "clean",
          hit: false,
          platform: "set",
          eyeAngle: Math.PI / 2,
          noError: true,
        }, rng);
        // Move both to the catch point as the ball arrives, defender slightly closer.
        rec.x = aim.x + 0.55;
        rec.y = aim.y;
        def.x = aim.x;
        def.y = aim.y - 0.15;
        def.facing = -Math.PI / 2;
        const res = ballMod.resolveCatch(st, rng);
        if (res.kind === "int") ints++;
        else if (res.kind === "pbu") pbus++;
      }
      return { ints, pbus };
    };
    const offPictureHelper = runContest({ x: 35.2, y: 42.0 }, 0, { assign: { t: "zone", zone: "flatR" }, helpExtra: true });
    const deepSafetyBackTurned = runContest({ x: 35.2, y: 42.0 }, Math.PI / 2, { assign: { t: "zone", zone: "halfW" } });
    const primaryManInPhase = runContest({ x: 27.6, y: 43.8 }, Math.PI / 2, { assign: { t: "man", targetId: "r1" } });
    const helperInPicture = runContest({ x: 26.65, y: 41.5 }, -Math.PI / 2, { assign: { t: "zone", zone: "flatR" }, helpExtra: true });
    assert.equal(offPictureHelper.ints, 0, `off-picture back-turned underneath helper must not pick the pass (saw ${offPictureHelper.ints})`);
    assert.ok(offPictureHelper.pbus > 50, `off-picture helper who closes still breaks up passes (saw ${offPictureHelper.pbus})`);
    assert.equal(deepSafetyBackTurned.ints, helperInPicture.ints, `deep-zone defender running with his back turned keeps full pick rate (${deepSafetyBackTurned.ints} vs ${helperInPicture.ints})`);
    assert.equal(primaryManInPhase.ints, helperInPicture.ints, `primary man defender running in phase keeps full pick rate (${primaryManInPhase.ints} vs ${helperInPicture.ints})`);
    assert.ok(helperInPicture.ints > 50, `eyes-on-QB underneath helper in the picture keeps full pick rate (${helperInPicture.ints})`);
  }

  // 10. 13 Leak Shot huddle keyNote names all three reads: seam, deep cross, and flat leak.
  {
    const offMod = await sim("offense.js");
    const note = (offMod.CONCEPTS.leakShot.keyNote || "").toLowerCase();
    assert.ok(note.includes("seam"), "leakShot keyNote names the seam");
    assert.ok(note.includes("deep cross"), "leakShot keyNote names the deep cross");
    assert.ok(note.includes("flat"), "leakShot keyNote names the flat");
  }
});

test("pre-snap continuous realignment: shared 0.6 s motion / 1.0 s shift cadence, zone vs man read, landmark arrival, 1.20 yd tell cap, and opt-in tellAtSpawn", async () => {
  const m = await load();
  const off = await sim("offense.js");
  const def = await sim("defense.js");
  const fld = await sim("field.js");
  const { createBefore, createMotion } = await import("../qb/js/gameday/motion.js");

  // 1. Shared cadence: across/orbit/return wait 0.6 s with queued hut firing cleanly; jet stays snap-in-flight; shift waits 1.0 s.
  for (const [formation, mtype, minBeat, maxBeat] of [
    ["gunTrips", "across", 0.59, 0.72],
    ["gunDoubles", "orbit", 0.59, 0.72],
    ["gunTrips", "return", 0.59, 0.72],
    ["iPro", "shift", 0.99, 1.12],
  ]) {
    const s = m.engine.createSnap(setup(m, { seed: 11, los: 35, formation, concept: "smash", kill: "stick", coverage: "cover3", auto: true, snapCount: 1, motion: { type: mtype } }));
    m.engine.command(s, { type: "set" });
    m.engine.command(s, { type: "hut" });
    let ticksAfterDone = 0;
    for (let i = 0; i < 600 && s.phase === "presnap"; i++) {
      m.engine.step(s);
      if (s.phase === "presnap" && s.motion && s.motion.done) ticksAfterDone += 1;
    }
    assert.equal(s.phase, "live", `${formation}/${mtype}: queued hut snapped`);
    const beat = ticksAfterDone * m.engine.DT;
    assert.ok(beat >= minBeat - 0.02 && beat <= maxBeat, `${formation}/${mtype}: set beat ${beat.toFixed(3)} s outside [${minBeat}, ${maxBeat}]`);
  }
  {
    const sJet = m.engine.createSnap(setup(m, { seed: 11, los: 35, formation: "gunTrips", concept: "slantFlat", kill: "stick", coverage: "cover3", auto: true, motion: { type: "jet" } }));
    m.engine.command(sJet, { type: "set" });
    for (let i = 0; i < 200 && !m.engine.readyToSnap(sJet); i++) m.engine.step(sJet);
    assert.ok(m.engine.readyToSnap(sJet) && sJet.motion && !sJet.motion.done, "jet motion stays snap-in-flight");
  }

  // The repros below are first snaps kept as they were drawn (scripts/fixtures/first-snaps).
  const { unpack } = await app("first-snaps.js");
  const keptDaily = (book, dateKey) => {
    const file = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "first-snaps", `${dateKey}.json`), "utf8"));
    return m.game.createGame("daily", m.knobs.KNOBS, { dateKey, playbook: book, prebuilt: unpack(file.books[book]) });
  };

  // 2. Landmark arrival and zero 3D frame jumps >= 0.30 yd on key Daily repros through snapSetup.
  for (const [date, bookId, lineCall] of [["2027-01-03", "reid", "dummy"], ["2027-01-17", "mccarthy", null], ["2027-01-20", "mccarthy", null]]) {
    const game = keptDaily(bookId, date);
    const sc = game.scenarios[0];
    const s = m.engine.createSnap(m.game.snapSetup(game, sc));
    m.engine.command(s, { type: "set" });
    const before = createBefore();
    let maxDrawn = 0;
    let prev = null;
    let called = !lineCall;
    let reachedReady = false;
    let readySnapErr = 0;
    for (let i = 0; i < 600 && s.phase === "presnap"; i++) {
      if (!called && s.t >= 0.45 && (!s.motion || s.motion.done)) {
        m.engine.command(s, { type: lineCall });
        called = true;
      }
      m.engine.step(s, m.engine.DT);
      before.update(s, { now: s.t, scale: 1 });
      const cur = new Map();
      for (const d of s.defense) {
        const off = before.get(d.id);
        const ax = d.x + (off ? off.dx : 0);
        const ay = d.y + (off ? off.dy : 0);
        cur.set(d.id, { x: ax, y: ay });
        if (prev) {
          const p = prev.get(d.id);
          const stepYd = Math.hypot(ax - p.x, ay - p.y);
          if (stepYd > maxDrawn) maxDrawn = stepYd;
        }
      }
      prev = cur;
      if (!reachedReady && called && m.engine.readyToSnap(s) && (!s.motion || s.motion.done)) {
        reachedReady = true;
        assert.ok(!s.realign || !s.realign.active, `${date}/${bookId}: no defender still parked or running past readyToSnap`);
        for (const d of s.defense) {
          const tell = s.tell || 0;
          const blitzer = d.ai.assign.t === "rush" && d.pos !== "DL" && d.pos !== "EDGE";
          let k = tell;
          if (blitzer) k = Math.min(1, tell * 1.25);
          if (def.COVERAGES[s.coverageKey].fake && !blitzer && d.y - s.los < 3) k = 0;
          const gx = d.show.x + (d.truePre.x - d.show.x) * k;
          const gy = d.show.y + (d.truePre.y - d.show.y) * k;
          const err = Math.hypot(d.x - gx, d.y - gy);
          if (err > readySnapErr) readySnapErr = err;
        }
        break;
      }
    }
    assert.ok(reachedReady, `${date}/${bookId}: reached readyToSnap`);
    assert.ok(maxDrawn < 0.30, `${date}/${bookId}: max drawn 3D step ${maxDrawn.toFixed(4)} yd >= 0.30 yd`);
    assert.ok(readySnapErr <= 0.25, `${date}/${bookId}: worst landmark error ${readySnapErr.toFixed(3)} yd > 0.25 yd`);
  }

  // 3. Base/nickel zone motion bump keeps underneath zone defenders on their side of the ball; no delay of game at 7.0/7.5/8.0 s clocks.
  for (const [formation, pers, cov, mtype, startClk] of [
    ["gunTrips", "nickel", "cover3", "across", 7.0],
    ["gunDoubles", "nickel", "cover4", "orbit", 8.0],
    ["gunTrey", "base", "cover2", "across", 7.0],
    ["iPro", "dime", "cover0", "shift", 7.5],
  ]) {
    const s = m.engine.createSnap(setup(m, { seed: 3, los: 35, ballX: fld.CENTER_X, formation, concept: "drive", kill: "stick", coverage: cov, personnel: pers, playClock: startClk, auto: true, motion: { type: mtype } }));
    const startPos = new Map(s.defense.map((d) => [d.id, { x: d.x, y: d.y }]));
    m.engine.command(s, { type: "set" });
    for (let i = 0; i < 600 && s.phase === "presnap" && !m.engine.readyToSnap(s); i++) m.engine.step(s, m.engine.DT);
    assert.ok(s.phase === "presnap" && m.engine.readyToSnap(s) && s.playClock > 0.5, `${formation}/${pers}/${cov}/${mtype}: ready with clock remaining (${s.playClock.toFixed(2)} s)`);
    if (s.motion && s.motion.read === "zone" && !s.motion.bump && pers !== "dime") {
      for (const d of s.defense) {
        if (d.pos === "DL" || d.pos === "EDGE" || d.role === "LCB" || d.role === "RCB") continue;
        const st = startPos.get(d.id);
        if (st.y - s.los <= 9.5 && d.show.y - s.los <= 9.5 && Math.abs(st.x - s.ballX) > 1.2 && Math.abs(d.show.x - s.ballX) > 1.2) {
          assert.ok((st.x - s.ballX) * (d.show.x - s.ballX) >= 0, `${formation}/${pers}/${cov}/${mtype} ${d.id}: underneath zone defender crossed ball (${st.x.toFixed(2)} -> ${d.show.x.toFixed(2)})`);
        }
      }
    }
  }

  // 4. Hard 1.20 yd tell-tick cap (including separation kick), 0.50 s tell-step cooldown on line calls, and opt-in tellAtSpawn (off by default).
  const sDefault = m.engine.createSnap(setup(m, { seed: 9, los: 35, formation: "gunTrips", concept: "smash", kill: "stick", coverage: "cover1", shownShell: "2", playClock: 10 }));
  const sOptIn = m.engine.createSnap(setup(m, { seed: 9, los: 35, formation: "gunTrips", concept: "smash", kill: "stick", coverage: "cover1", shownShell: "2", playClock: 10, tellAtSpawn: true }));
  assert.equal(sDefault.tell || 0, 0, "tellAtSpawn defaults to false (tell starts at 0)");
  assert.ok(sOptIn.tell > 0, `tellAtSpawn: true places defenders at initial clock tell (${sOptIn.tell.toFixed(3)})`);
  {
    const prev0 = sOptIn.defense.map((d) => [d.x, d.y]);
    m.engine.command(sOptIn, { type: "set" });
    m.engine.step(sOptIn, m.engine.DT);
    for (let i = 0; i < sOptIn.defense.length; i++) {
      assert.ok(Math.hypot(sOptIn.defense[i].x - prev0[i][0], sOptIn.defense[i].y - prev0[i][1]) <= 0.05, "tellAtSpawn has no tick-0 jump");
    }
  }
  let maxTellStep = 0;
  let maxTell12Hz = 0;
  for (const call of [{ type: "hardCount" }, { type: "dummy" }]) {
    const s = m.engine.createSnap(setup(m, { seed: 42, los: 35, formation: "gunTrips", concept: "smash", kill: "stick", coverage: "cover1", shownShell: "2", playClock: 25 }));
    m.engine.command(s, { type: "set" });
    const before12 = createBefore();
    before12.update(s, { now: s.t, scale: 1 });
    let prev12 = new Map(s.defense.map((d) => {
      const o = before12.get(d.id);
      return [d.id, { x: d.x + (o ? o.dx : 0), y: d.y + (o ? o.dy : 0) }];
    }));
    let lastMoveT = null;
    let called = false;
    for (let i = 1; i <= 600 && s.phase === "presnap"; i++) {
      if (!called && s.t >= 0.45) {
        m.engine.command(s, call);
        called = true;
      }
      const prev = s.defense.map((d) => ({ x: d.x, y: d.y }));
      m.engine.step(s, m.engine.DT);
      let tickMax = 0;
      for (let j = 0; j < s.defense.length; j++) {
        const d = s.defense[j];
        const stepYd = Math.hypot(d.x - prev[j].x, d.y - prev[j].y);
        if (stepYd > maxTellStep) maxTellStep = stepYd;
        if (stepYd > tickMax) tickMax = stepYd;
      }
      if (tickMax > 0.05) {
        if (lastMoveT !== null) assert.ok(s.t - lastMoveT >= 0.49, `${call.type}: moving tell steps spaced by ${(s.t - lastMoveT).toFixed(3)} s < 0.49 s`);
        lastMoveT = s.t;
      }
      if (i % 5 === 0) {
        before12.update(s, { now: s.t, scale: 1 });
        for (const d of s.defense) {
          const o = before12.get(d.id);
          const ax = d.x + (o ? o.dx : 0);
          const ay = d.y + (o ? o.dy : 0);
          const p = prev12.get(d.id);
          const step12 = Math.hypot(ax - p.x, ay - p.y);
          if (step12 > maxTell12Hz) maxTell12Hz = step12;
          prev12.set(d.id, { x: ax, y: ay });
        }
      }
    }
  }
  assert.ok(maxTellStep <= 1.2005, `tell-tick step capped at <= 1.20 yd including separation (saw ${maxTellStep.toFixed(4)} yd)`);
  assert.ok(maxTell12Hz < 1.50, `stalled 12 Hz drawn step stayed below STEP.most 1.50 yd (saw ${maxTell12Hz.toFixed(4)} yd)`);

  // 5. Live pre-snap realignment velocity is preserved into snap() rather than zeroed.
  {
    const s = m.engine.createSnap(setup(m, { seed: 11, los: 35, formation: "gunTrips", concept: "smash", kill: "stick", coverage: "cover3", auto: true, motion: { type: "across" } }));
    m.engine.command(s, { type: "set" });
    let movingId = null;
    let preVx = 0, preVy = 0;
    for (let i = 0; i < 180 && s.phase === "presnap"; i++) {
      m.engine.step(s, m.engine.DT);
      const mover = s.defense.find((d) => Math.hypot(d.vx, d.vy) > 2.0);
      if (mover) {
        movingId = mover.id;
        preVx = mover.vx;
        preVy = mover.vy;
        break;
      }
    }
    assert.ok(movingId, "found actively realigning defender during motion");
    m.engine.command(s, { type: "snap" });
    const dAfter = s.byId[movingId];
    assert.equal(s.phase, "live", "snap transitioned to live");
    assert.ok(Math.abs(dAfter.vx - preVx) < 1e-6 && Math.abs(dAfter.vy - preVy) < 1e-6, "snap() preserved moving defender's live velocity");
  }

  // 6. Custom inline-TE f3 shift support in motionMen.
  const custom12 = {
    qb: "under",
    skill: [
      { role: "b1", label: "X", pos: "WR", align: "wide", side: -1, onBall: true },
      { role: "f1", label: "Z", pos: "WR", align: "wide", side: 1, onBall: false },
      { role: "f2", label: "Y", pos: "TE", align: "wing", side: 1, onBall: false },
      { role: "f3", label: "F", pos: "TE", align: "inline", side: 1, onBall: true },
      { role: "rb", label: "RB", pos: "RB", align: "singleBack", side: 0, onBall: false },
    ],
  };
  assert.equal(off.motionMen(custom12).shift?.role, "f3", "motionMen detects inline f3 TE as a legal shift man");

  // 7. Regression coverage for forced-package / non-book / drawing-board pre-snap realignment edge cases
  // (shift wedges, follower/realigner deadlock, premature parking, disguised return target, and defender gap).
  const tellAtSpot = (s, d) => {
    const blitzer = d.ai.assign.t === "rush" && d.pos !== "DL" && d.pos !== "EDGE";
    let k = s.tell || 0;
    if (blitzer) k = Math.min(1, k * 1.25);
    if (def.COVERAGES[s.coverageKey].fake && !blitzer && d.y - s.los < 3) k = 0;
    return { x: d.show.x + (d.truePre.x - d.show.x) * k, y: d.show.y + (d.truePre.y - d.show.y) * k };
  };
  const checkRealignCase = (label, cfg, { isBook = true, isShift = false } = {}) => {
    const s = m.engine.createSnap(cfg);
    const tol = isShift ? 0.25 : 0.35;
    const [pLo, pHi] = isShift ? [0.99, 1.06] : [0.58, 0.68];
    let doneT = null;
    let snapT = null;
    let minGap = Infinity;
    for (let i = 0; i < 1800 && s.phase === "presnap"; i++) {
      if (!s.atLine) m.engine.command(s, { type: "set" });
      if (s.motion?.done && doneT === null) doneT = s.t;
      for (let a = 0; a < s.defense.length; a++) {
        for (let b = a + 1; b < s.defense.length; b++) {
          const g = Math.hypot(s.defense[a].x - s.defense[b].x, s.defense[a].y - s.defense[b].y);
          if (g < minGap) minGap = g;
        }
      }
      if (m.engine.readyToSnap(s) && s.t - s.atLineT >= 1.1) {
        snapT = s.t;
        let maxOff = 0;
        let anyRun = false;
        for (const d of s.defense) {
          const t = tellAtSpot(s, d);
          maxOff = Math.max(maxOff, Math.hypot(d.x - t.x, d.y - t.y));
          if (Math.hypot(d.vx, d.vy) > 0.30) anyRun = true;
        }
        assert.ok(maxOff <= tol, `${label}: off landmark ${maxOff.toFixed(3)} yd > ${tol} yd`);
        if (isBook) assert.ok(!s.realign?.active && !anyRun, `${label}: still running at earliest snap`);
        break;
      }
      m.engine.step(s, m.engine.DT);
    }
    assert.ok(snapT !== null && doneT !== null, `${label}: reached earliest snap without delay`);
    const pause = snapT - doneT;
    assert.ok(pause >= pLo && pause <= pHi, `${label}: set pause ${pause.toFixed(3)} s outside [${pLo}, ${pHi}]`);
    assert.ok(minGap >= def.MIN_DEFENDER_GAP - 0.0011, `${label}: min defender gap ${minGap.toFixed(4)} yd < ${def.MIN_DEFENDER_GAP}`);
  };

  for (const [label, formKey, mot, pkg, cov, playClock, seed] of [
    ["wing12/shift/dime/cover0/normal", "wing12", "shift", "dime", "cover0", 14.5, 7],
    ["wing12/shift/dime/cover0/milk", "wing12", "shift", "dime", "cover0", 7.5, 7],
    ["wing12/shift/dime/cover0/hurry", "wing12", "shift", "dime", "cover0", 28.5, 7],
    ["tight13/across/base/cover0", "tight13", "across", "base", "cover0", 14.5, 1],
    ["gunFlex12/across/dime/cover1", "gunFlex12", "across", "dime", "cover1", 14.5, 7],
    ["gunFlex12/orbit/dime/cover1", "gunFlex12", "orbit", "dime", "cover1", 14.5, 3],
    ["gunSplit21/across/dime/cover0", "gunSplit21", "across", "dime", "cover0", 14.5, 3],
    ["gunSpread10/orbit/base/cover1", "gunSpread10", "orbit", "base", "cover1", 14.5, 3],
  ]) {
    const fDef = off.FORMATIONS[formKey];
    const men = off.motionMen(fDef);
    const pick = mot === "shift" ? men.shift : men.motion;
    const role = pick && !off.motionIllegalReason(fDef, mot, pick.role)
      ? pick.role
      : fDef.skill.find((sk) => !off.motionIllegalReason(fDef, mot, sk.role)).role;
    checkRealignCase(
      label,
      setup(m, { seed, los: 30, ballX: fld.CENTER_X, formation: formKey, concept: "drift", kill: "drift", coverage: cov, personnel: pkg, playClock, auto: true, tellAtSpawn: true, motion: { type: mot, role } }),
      { isBook: true, isShift: mot === "shift" },
    );
  }

  for (const [label, spec, mot, role, pkg, cov, playClock, seed] of [
    ["board 13/empty/gun/shift:f3/dime/cover3", { personnel: "13", shell: "empty", qb: "gun", condensed: false, backSide: -1 }, "shift", "f3", "dime", "cover3", 14.5, 19],
    ["board 11/nub/gun/across:f1/dime/cover0", { personnel: "11", shell: "nub", qb: "gun", condensed: false, backSide: -1 }, "across", "f1", "dime", "cover0", 14.5, 20],
    ["board 12/wing/pistol/orbit:rb/nickel/cover1", { personnel: "12", shell: "wing", qb: "pistol", condensed: false, backSide: -1 }, "orbit", "rb", "nickel", "cover1", 14.5, 17],
    ["board 11/doubles/pistol/return:rb/dime/cover0/milk", { personnel: "11", shell: "doubles", qb: "pistol", condensed: false, backSide: -1 }, "return", "rb", "dime", "cover0", 7.0, 17],
    ["board 21/split/pistol/return:rb/dime/cover0/milk", { personnel: "21", shell: "split", qb: "pistol", condensed: false, backSide: -1 }, "return", "rb", "dime", "cover0", 7.0, 19],
    ["board 12/wing/pistol/cond/across:rb/nickel/cover1", { personnel: "12", shell: "wing", qb: "pistol", condensed: true, backSide: -1 }, "across", "rb", "nickel", "cover1", 14.5, 17],
  ]) {
    const align = off.buildAlignment(spec);
    const baseForm = off.baseFormationFor({ personnel: spec.personnel, shell: spec.shell, qb: spec.qb });
    checkRealignCase(
      label,
      setup(m, { seed, los: 30, ballX: fld.CENTER_X, formation: baseForm, alignment: align, concept: "curlFlat", kill: "curlFlat", coverage: cov, personnel: pkg, playClock, auto: true, tellAtSpawn: true, motion: { type: mot, role } }),
      { isBook: false, isShift: mot === "shift" },
    );
  }

  // 8. Queued hut fires at end of 0.60 s (across/orbit/return) and 1.00 s (shift) set beat;
  // jet snaps in flight and realigns continuously when held past finish.
  for (const [mot, formKey, pkg, cov, wantPause] of [
    ["across", "gunDoubles", "nickel", "cover3", 0.6],
    ["orbit", "gunDoubles", "nickel", "cover1", 0.6],
    ["return", "gunDoubles", "nickel", "cover3", 0.6],
    ["shift", "iPro", "dime", "cover0", 1.0],
  ]) {
    const fDef = off.FORMATIONS[formKey];
    const men = off.motionMen(fDef);
    const role = (mot === "shift" ? men.shift : men.motion).role;
    const s = m.engine.createSnap(setup(m, { seed: 11, los: 30, ballX: fld.CENTER_X, formation: formKey, concept: "drift", kill: "drift", coverage: cov, personnel: pkg, playClock: 14.5, snapCount: 1, auto: true, tellAtSpawn: true, motion: { type: mot, role } }));
    m.engine.command(s, { type: "set" });
    let queued = false;
    let doneT = null;
    let snapT = null;
    for (let i = 0; i < 600 && s.phase === "presnap"; i++) {
      if (s.motion && !queued && !s.motion.done) {
        m.engine.command(s, { type: "hut" });
        queued = true;
      }
      if (s.motion?.done && doneT === null) doneT = s.t;
      const prev = s.phase;
      const pt = s.t;
      m.engine.step(s, m.engine.DT);
      if (prev === "presnap" && s.phase === "live") { snapT = pt; break; }
    }
    assert.ok(queued && doneT !== null && snapT !== null && Math.abs((snapT - doneT) - wantPause) <= 0.04, `queued hut ${mot}: pause ${(snapT - doneT).toFixed(3)} s != ${wantPause}`);
  }
  {
    const jetCfg = setup(m, { seed: 3, los: 30, ballX: fld.CENTER_X, formation: "gunTrey", concept: "daggerStick", kill: "daggerStick", coverage: "cover3", personnel: "nickel", playClock: 14.5, auto: true, tellAtSpawn: true, motion: { type: "jet" } });
    const sIn = m.engine.createSnap(jetCfg);
    m.engine.command(sIn, { type: "set" });
    let inFlight = false;
    for (let i = 0; i < 400 && sIn.phase === "presnap"; i++) {
      m.engine.step(sIn, m.engine.DT);
      if (sIn.motion && !sIn.motion.done && m.engine.readyToSnap(sIn)) {
        if (Math.abs(sIn.byId[sIn.motion.id].x - sIn.ballX) < 3) inFlight = true;
        break;
      }
    }
    assert.ok(inFlight, "jet readyToSnap fires in flight");
    const sPost = m.engine.createSnap(jetCfg);
    m.engine.command(sPost, { type: "set" });
    let jetDoneT = null;
    let sawRa = false;
    for (let i = 0; i < 600 && sPost.phase === "presnap"; i++) {
      m.engine.step(sPost, m.engine.DT);
      if (sPost.motion?.done && jetDoneT === null) jetDoneT = sPost.t;
      if (sPost.motion?.done && sPost.realign?.active) sawRa = true;
      if (jetDoneT !== null && sPost.t - jetDoneT >= 1.5) break;
    }
    let postOff = 0;
    for (const d of sPost.defense) {
      const t = tellAtSpot(sPost, d);
      postOff = Math.max(postOff, Math.hypot(d.x - t.x, d.y - t.y));
    }
    assert.ok(jetDoneT !== null && sawRa && postOff <= 0.05, `jet post-flight realign settled (sawRa=${sawRa}, off=${postOff.toFixed(3)})`);
  }

  // 9. DIME alignment stays on #2 strong in 2x2 formations (only strong-side 3x1 aligns on r3Strong).
  {
    const s2x2Show = m.engine.createSnap(setup(m, { seed: 5, los: 24, ballX: fld.CENTER_X, formation: "ucDoubles", concept: "smash", kill: "stick", coverage: "fireZone", shownShell: "0", personnel: "dime" }));
    const dimeShow = s2x2Show.defense.find((d) => d.role === "DIME");
    assert.ok(dimeShow && Math.abs(dimeShow.show.y - (s2x2Show.los + 2.2)) < 0.25, `2x2 ucDoubles/fireZone sh=0 DIME holds showPressure landmark (y=${dimeShow?.show.y.toFixed(2)})`);
    const s2x2Base = m.engine.createSnap(setup(m, { seed: 5, los: 24, ballX: fld.CENTER_X, formation: "ucDoubles", concept: "smash", kill: "stick", coverage: "fireZone", shownShell: "2", personnel: "dime" }));
    const dimeBase = s2x2Base.defense.find((d) => d.role === "DIME");
    assert.ok(dimeBase && Math.abs(dimeBase.show.y - (s2x2Base.los + 5.0)) < 0.25, `2x2 ucDoubles/fireZone sh=2 DIME holds base landmark (y=${dimeBase?.show.y.toFixed(2)})`);
  }

  // 10. Pre-snap motion quality: no fast backpedal (>= 5.5 yd/s), no crab-shuffle (>= 5.0 yd/s),
  // no one-frame 180-deg velocity reversal, no avoidance ping-pong, facing turn capped <= 0.3334 rad/tick
  // with no arrival snap, and braking velocity carried bit-for-bit across snap().
  {
    const angDiff = (a, b) => {
      let d = a - b;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      return d;
    };
    for (const [date, bookId, trig, trigF] of [
      ["2027-01-19", "mccarthy", null, 0],
      ["2027-01-20", "mccarthy", "dummy", 60],
      ["2027-01-20", "mccarthy", "dummy", 105],
      ["2027-01-09", "mcvay", "hardCount", 105],
      ["2027-01-03", "reid", null, 0],
      ["2027-01-02", "shanahan", null, 0],
    ]) {
      const game = keptDaily(bookId, date);
      const s = m.engine.createSnap({ ...m.game.snapSetup(game, game.scenarios[0]), playClock: 18 });
      m.engine.command(s, { type: "set" });
      const mo = createMotion();
      const bef = createBefore();
      const prevV = new Map();
      const prevF = new Map();
      const prevPF = new Map();
      const vxFlip = new Map();
      for (let f = 0; f < 300 && s.phase === "presnap"; f++) {
        if (trig && f === trigF) m.engine.command(s, { type: trig });
        m.engine.step(s, m.engine.DT);
        if (s.phase !== "presnap") break;
        const now = f * m.engine.DT;
        const ctx = { state: s, huddle: false, fallers: null, deadFor: 0, replay: false, snap: f === 0 };
        bef.update(s, { now, cut: f === 0, scale: 1, defense: null });
        for (const d of s.defense) {
          const led = bef.get(d.id);
          const pose = mo.pose(d, ctx, now, null, led);
          const spd = Math.hypot(d.vx || 0, d.vy || 0);
          assert.ok(!(pose.kind === "backpedal" && spd >= 5.5), `${date}/${bookId} ${d.role} f=${f}: fast backpedal ${spd.toFixed(2)} yd/s`);
          assert.ok(!(pose.kind === "shuffle" && spd >= 5.0), `${date}/${bookId} ${d.role} f=${f}: crab-shuffle ${spd.toFixed(2)} yd/s`);
          const pf = prevF.get(d.id);
          if (pf !== undefined) {
            const stepRad = Math.abs(angDiff(d.facing, pf));
            assert.ok(stepRad <= 0.3335, `${date}/${bookId} ${d.role} f=${f}: facing step ${stepRad.toFixed(4)} rad > 0.3334`);
          }
          prevF.set(d.id, d.facing);
          const ppf = prevPF.get(d.id);
          if (ppf !== undefined) {
            const pSpin = Math.abs(angDiff(pose.face, ppf)) / m.engine.DT;
            assert.ok(pSpin <= 22.0, `${date}/${bookId} ${d.role} f=${f}: pose spin ${pSpin.toFixed(2)} rad/s > 22`);
          }
          prevPF.set(d.id, pose.face);
          const pv = prevV.get(d.id);
          if (pv) {
            const pSpd = Math.hypot(pv.vx, pv.vy);
            const dv = Math.hypot(d.vx - pv.vx, d.vy - pv.vy);
            if (pSpd >= 2.0 && spd >= 2.0) {
              const dot = (d.vx * pv.vx + d.vy * pv.vy) / (pSpd * spd);
              assert.ok(!(dot < -0.5 && dv >= 4.0), `${date}/${bookId} ${d.role} f=${f}: 1-frame 180 reversal dv=${dv.toFixed(2)} dot=${dot.toFixed(2)}`);
            }
            const sNow = d.vx > 2.0 ? 1 : d.vx < -2.0 ? -1 : 0;
            const rec = vxFlip.get(d.id) || { s: 0, f: -99, n: 0 };
            if (sNow && rec.s && sNow !== rec.s && f - rec.f <= 6) {
              rec.n += 1;
              assert.ok(rec.n < 3, `${date}/${bookId} ${d.role} f=${f}: 60 Hz avoidance ping-pong`);
            } else if (f - rec.f > 10) {
              rec.n = 0;
            }
            if (sNow) { rec.s = sNow; rec.f = f; }
            vxFlip.set(d.id, rec);
          }
          prevV.set(d.id, { vx: d.vx || 0, vy: d.vy || 0 });
        }
      }
    }
    const gSnap = keptDaily("mccarthy", "2027-01-20");
    const sSnap = m.engine.createSnap({ ...m.game.snapSetup(gSnap, gSnap.scenarios[0]), playClock: 18 });
    m.engine.command(sSnap, { type: "set" });
    let checkedCarry = false;
    for (let f = 0; f < 300 && sSnap.phase === "presnap"; f++) {
      m.engine.step(sSnap, m.engine.DT);
      const nb = sSnap.defense.find((d) => d.role === "NB");
      const spd = Math.hypot(nb.vx || 0, nb.vy || 0);
      if (sSnap.realign?.active && spd > 0.5 && spd < 3.0) {
        const vxBefore = nb.vx;
        const vyBefore = nb.vy;
        m.engine.command(sSnap, { type: "snap" });
        assert.equal(sSnap.phase, "live", "braking snap transitioned to live");
        assert.equal(nb.vx, vxBefore, "braking defender carries vx bit-for-bit across snap()");
        assert.equal(nb.vy, vyBefore, "braking defender carries vy bit-for-bit across snap()");
        checkedCarry = true;
        break;
      }
    }
    assert.ok(checkedCarry, "verified braking defender velocity carry through snap()");
  }
});

test("throw error by distance and pressure: short throws scale down while 6-10 clean and 10+ stay unchanged", async () => {
  const ball = await sim("ball.js");
  const base = {
    type: "bullet",
    platform: "set",
    moving: 0,
    moveAngle: 0,
    throwAngle: Math.PI / 2,
    eyeAngle: Math.PI / 2,
    eyeLock: 0.7,
    accuracyScale: 1,
  };
  const errAt = (dist, pressure) => ball.throwError({ ...base, dist, pressure });
  const typeSd = ball.THROW_TYPES.bullet.sd;

  // Under 6 yards: base scatter and muddy/hurried pressure penalties both shrink.
  const c4 = errAt(4, "clean");
  const m4 = errAt(4, "muddy");
  const h4 = errAt(4, "hurried");
  const c10 = errAt(10, "clean");
  const m10 = errAt(10, "muddy");
  const h10 = errAt(10, "hurried");
  assert.ok(c4.sd < c10.sd, `4 yd clean (${c4.sd.toFixed(3)}) < 10 yd clean (${c10.sd.toFixed(3)})`);
  assert.ok(Math.abs(c4.sd - (0.42 * 0.72 + typeSd)) < 1e-9, "4 yd clean hits the 0.72 floor");
  assert.ok(m4.sd - c4.sd < (m10.sd - c10.sd) * 0.5, "4 yd muddy penalty shrinks well below 10 yd");
  assert.ok(h4.sd - c4.sd < (h10.sd - c10.sd) * 0.5, "4 yd hurried penalty shrinks well below 10 yd");
  assert.ok(Math.abs((m4.sd - c4.sd) - 0.32 * 0.4) < 1e-9, "4 yd muddy reach is dist/10");
  assert.ok(Math.abs((h4.sd - c4.sd) - 0.75 * 0.4) < 1e-9, "4 yd hurried reach is dist/10");
  assert.ok(Math.abs((errAt(2, "hurried").sd - errAt(2, "clean").sd) - 0.75 * 0.35) < 1e-9, "pressure reach floors at 0.35");

  // Clean throws from 6 to 10 yards are unchanged from the legacy flat base.
  for (const d of [6, 7.5, 9.9]) {
    assert.ok(Math.abs(errAt(d, "clean").sd - (0.42 + typeSd)) < 1e-9, `${d} yd clean unchanged`);
    assert.ok(errAt(d, "muddy").sd < errAt(10, "muddy").sd, `${d} yd muddy scales smoothly below 10 yd`);
    assert.ok(errAt(d, "hurried").sd < errAt(10, "hurried").sd, `${d} yd hurried scales smoothly below 10 yd`);
  }

  // 10 yards and deeper: clean, muddy, and hurried are identical to the legacy formula.
  for (const d of [10, 15, 25, 40]) {
    const distPart = (d - 10) * 0.013;
    const reach = 1 + (d - 10) / 20;
    assert.ok(Math.abs(errAt(d, "clean").sd - (0.42 + distPart + typeSd)) < 1e-9, `${d} yd clean`);
    assert.ok(Math.abs(errAt(d, "muddy").sd - (0.42 + distPart + typeSd + 0.32 * reach)) < 1e-9, `${d} yd muddy`);
    assert.ok(Math.abs(errAt(d, "hurried").sd - (0.42 + distPart + typeSd + 0.75 * reach)) < 1e-9, `${d} yd hurried`);
  }
});

test("concept-beats builder passes check protection for checkRelease concepts", async () => {
  const m = await load();
  const { CONCEPT_VALUE } = await sim("concept-beats.js");
  const { beatSetup, measure } = await import(pathToFileURL(path.join(__dirname, "qb-sim", "build-concept-beats.mjs")).href);

  // Every checkRelease concept with a check releaser gets protection: "check"; others do not.
  assert.equal(beatSetup("longDig", "iPro", 1, 1, 1, 10, "cover1").protection, "check");
  assert.equal(beatSetup("drift", "iPro", 1, 1, 1, 10, "cover1").protection, "check");
  assert.equal(beatSetup("paCrossers", "iPro", 1, 1, 1, 10, "cover1").protection, "check");
  assert.equal(beatSetup("yankee", "iPro", 1, 1, 1, 10, "cover1").protection, undefined);
  assert.equal(beatSetup("stick", "gunTrips", 1, 1, 1, 10, "cover3").protection, undefined);
  // Passing beatSetup into createSnap actually puts the releasing back on a checkdown.
  const longDigSnap = m.engine.createSnap(beatSetup("longDig", "iPro", 1, 1, 1, 10, "cover1"));
  m.engine.command(longDigSnap, { type: "snap" });
  assert.equal(longDigSnap.byId.o_RB.route.key, "checkdown", "longDig releases the back on checkdown");
  const yankeeSnap = m.engine.createSnap(beatSetup("yankee", "iPro", 1, 1, 1, 10, "cover1"));
  m.engine.command(yankeeSnap, { type: "snap" });
  assert.equal(yankeeSnap.byId.o_RB.route.key, "block", "non-checkRelease concept keeps the back blocking");

  // Rebuilt longDig vs cover1 reflects the released back and matches CONCEPT_VALUE.
  const measured = Number(measure("longDig", "cover1", 4, "first10").toFixed(2));
  assert.equal(measured, CONCEPT_VALUE.first10.longDig.cover1, "table matches builder output for longDig vs cover1");
  // The table holds what the play is worth with the back released. (Two fixed bars once stood between that
  // and the value with him kept in; the two now lie close, so the released value is measured here directly.)
  const { PLAYBOOKS, PLAYBOOK_ORDER } = await sim("playbooks.js");
  const forms = new Set();
  for (const id of PLAYBOOK_ORDER) for (const p of PLAYBOOKS[id].plays) if (p.concept === "longDig") for (const f of p.formations) forms.add(f);
  for (const p of m.offense.PACKAGES) if (p.p1 === "longDig") forms.add(p.formation);
  let released = 0;
  let snaps = 0;
  let studied = 0;
  for (const form of [...forms].slice(0, 3)) {
    for (const dir of [1, -1]) {
      for (let k = 1; k <= 4; k++) {
        const an = m.oracle.analyzeSnap({ ...beatSetup("longDig", form, dir, k, 1, 10, "cover1"), protection: "check" }, { variants: 4 });
        released += an && an.reads.length && an.bestId ? Math.max(0, an.reads[0].value) : 0;
        snaps++;
        if (an && an.reads.some((r) => r.id === "o_RB")) studied++;
      }
    }
  }
  assert.equal(CONCEPT_VALUE.first10.longDig.cover1, Number((released / snaps).toFixed(2)), "the table's value is the one with the back released");
  assert.ok(studied >= (snaps * 3) / 4, `the key studies the released back on ${studied} of ${snaps} snaps`);
  // And it stays a sound call against Cover 1 in both situations, beside what concepts average against it.
  // (Kept in, the back once left it near 0.6 of that.)
  for (const situation of ["first10", "third8"]) {
    const all = Object.values(CONCEPT_VALUE[situation]).map((row) => row.cover1);
    const mean = all.reduce((a, b) => a + b, 0) / all.length;
    const v = CONCEPT_VALUE[situation].longDig.cover1;
    assert.ok(v >= 0.75 * mean, `${situation} longDig vs cover1 (${v}) against a mean of ${mean.toFixed(2)}`);
  }
});

test("Cover 6: each corner's zone stays on his own side for both strengths, before and after motion", async () => {
  const m = await load();
  const { HASH_LEFT, HASH_RIGHT, CENTER_X } = await sim("field.js");
  const { alignDefender, assignCoverage, COVERAGES } = m.defense;
  const checkCorners = (s, label) => {
    const lcb = s.defense.find((d) => d.role === "LCB");
    const rcb = s.defense.find((d) => d.role === "RCB");
    const lz = s.zones[lcb.ai.assign.zone];
    const rz = s.zones[rcb.ai.assign.zone];
    assert.ok(lz.lx < s.ballX, `${label}: LCB zone ${lcb.ai.assign.zone} (lx=${lz.lx.toFixed(1)}) on left of ballX=${s.ballX.toFixed(1)}`);
    assert.ok(rz.lx > s.ballX, `${label}: RCB zone ${rcb.ai.assign.zone} (lx=${rz.lx.toFixed(1)}) on right of ballX=${s.ballX.toFixed(1)}`);
    const strong = s.numbering.strong;
    assert.equal(lcb.ai.assign.zone, strong < 0 ? "quarterS_C" : "flatW_C", `${label}: LCB zone matches strong=${strong}`);
    assert.equal(rcb.ai.assign.zone, strong < 0 ? "flatW_C" : "quarterS_C", `${label}: RCB zone matches strong=${strong}`);
    const lSpot = alignDefender("LCB", "CB", "2", lcb.ai.assign, s.numbering, s.ballX, s.los, false);
    const rSpot = alignDefender("RCB", "CB", "2", rcb.ai.assign, s.numbering, s.ballX, s.los, false);
    assert.equal(lSpot.y - s.los, strong < 0 ? 7 : 4.5, `${label}: LCB honest two-high depth`);
    assert.equal(rSpot.y - s.los, strong < 0 ? 4.5 : 7, `${label}: RCB honest two-high depth`);
  };

  let sawStrongL = 0;
  let sawStrongR = 0;
  let sawFlipPosToNeg = 0;
  let sawFlipNegToPos = 0;
  const cases = [
    { formation: "gunTrips", concept: "verts", dir: -1, ballX: CENTER_X, motion: null },
    { formation: "gunTrips", concept: "verts", dir: 1, ballX: CENTER_X, motion: null },
    { formation: "gunTrips", concept: "stick", dir: 1, ballX: HASH_RIGHT, motion: { type: "across" } },
    { formation: "gunTrips", concept: "stick", dir: -1, ballX: HASH_LEFT, motion: { type: "across" } },
    { formation: "gunDoubles", concept: "smash", dir: -1, ballX: HASH_RIGHT, motion: { type: "across" } },
    { formation: "gunDoubles", concept: "smash", dir: 1, ballX: HASH_LEFT, motion: { type: "across" } },
    { formation: "aceTwins", concept: "longDig", dir: 1, ballX: HASH_RIGHT, motion: { type: "shift" } },
    { formation: "aceTwins", concept: "longDig", dir: -1, ballX: HASH_LEFT, motion: { type: "shift" } },
  ];
  for (const c of cases) {
    const su = setup(m, { ...c, kill: c.concept, coverage: "cover6", seed: 42, knobs: { ...m.knobs.KNOBS, disguiseRate: 0 }, playClock: 20 });
    const s = m.engine.createSnap(su);
    const beforeStrong = s.numbering.strong;
    if (beforeStrong < 0) sawStrongL++;
    else sawStrongR++;
    checkCorners(s, `${c.formation} dir=${c.dir} ballX=${c.ballX.toFixed(1)} before`);
    if (c.motion) {
      m.engine.command(s, { type: "motion" });
      for (let i = 0; i < 600 && s.phase === "presnap" && (!s.motion || !s.motion.done); i++) m.engine.step(s);
      for (let i = 0; i < 120 && s.phase === "presnap" && s.realign; i++) m.engine.step(s);
      assert.ok(s.motion && s.motion.done, `${c.formation} dir=${c.dir} ${c.motion.type}: motion completed`);
      const afterStrong = s.numbering.strong;
      if (beforeStrong > 0 && afterStrong < 0) sawFlipPosToNeg++;
      if (beforeStrong < 0 && afterStrong > 0) sawFlipNegToPos++;
      checkCorners(s, `${c.formation} dir=${c.dir} ${c.motion.type} after`);
    }
  }
  assert.ok(sawStrongL > 0 && sawStrongR > 0, "checked both strong=-1 and strong=+1");
  assert.ok(sawFlipPosToNeg > 0 && sawFlipNegToPos > 0, "checked motion flipping strong both ways");

  // All non-Cover-6 coverages keep their exact corner assignments for both strengths.
  for (const dir of [-1, 1]) {
    const s = m.engine.createSnap(setup(m, { formation: "gunTrips", concept: "verts", kill: "verts", coverage: "cover6", dir, ballX: CENTER_X, motion: null }));
    const roster = s.defense.map((d) => ({ role: d.role, pos: d.pos, id: d.id }));
    for (const [key, cov] of Object.entries(COVERAGES)) {
      if (key === "cover6") continue;
      const got = assignCoverage(key, roster, s.numbering);
      assert.equal(got.LCB.zone, cov.roles.LCB.zone, `${key} dir=${dir}: LCB zone unchanged`);
      assert.equal(got.RCB.zone, cov.roles.RCB.zone, `${key} dir=${dir}: RCB zone unchanged`);
    }
  }
});

test("pre-snap motion runs cleanly across the formation without twirling, overshooting, or turning back to the line", async () => {
  const m = await load();
  const { angleDiff } = await sim("geom.js");
  const forms = Object.keys(m.offense.FORMATIONS);
  const hashes = [20.0, 26.67, 33.33];
  const types = ["across", "return", "orbit", "jet", "shift"];
  const covs = ["cover1", "cover3", "cover0"];
  const deg = (r) => (r * 180) / Math.PI;
  let checked = 0;

  const verifyMotion = (opts, tag) => {
    const s = m.engine.createSnap(setup(m, opts));
    if (!s.motionMan || s.motionType !== opts.motion.type) return;
    checked++;
    const mt = opts.motion.type;
    const mm = s.byId[s.motionMan];
    m.engine.command(s, { type: "motion" });
    const path = s.motion.path;
    const dest = path[path.length - 1];
    const side = s.motion.from.x < opts.ballX ? -1 : 1;
    const f = s.motion.followerId ? s.byId[s.motion.followerId] : null;
    let mPrev = mm.facing;
    let mAbs = 0;
    let mNet = 0;
    let mMaxStep = 0;
    let fPrev = f ? f.facing : 0;
    let fActNet = 0;

    for (let t = 0; t < 450; t++) {
      const active = !s.motion.done;
      const onLast = active && s.motion.idx === path.length - 1;
      m.engine.step(s, m.engine.DT);
      const md = angleDiff(mPrev, mm.facing);
      mAbs += Math.abs(md);
      mNet += md;
      mMaxStep = Math.max(mMaxStep, Math.abs(md));
      mPrev = mm.facing;
      if (mt !== "orbit") {
        assert.ok(
          Math.abs(angleDiff(mm.facing, -Math.PI / 2)) >= 0.35,
          `${tag} turned back to line at tick ${t} (facing=${deg(mm.facing).toFixed(1)} deg)`
        );
      }
      if (mt !== "return" && mt !== "jet") {
        const overX = (dest.x - mm.x) * side;
        assert.ok(overX <= 0.25, `${tag} overshot dest.x by ${overX.toFixed(2)} yd at tick ${t}`);
        if (onLast) {
          const overY = mm.y - dest.y;
          assert.ok(overY <= 0.25, `${tag} overshot dest.y by ${overY.toFixed(2)} yd at tick ${t}`);
        }
      }
      if (f) {
        const fd = angleDiff(fPrev, f.facing);
        if (active) {
          fActNet += fd;
          assert.ok(
            Math.abs(angleDiff(f.facing, Math.PI / 2)) >= 0.35,
            `${tag} follower ${f.role} turned back to offense at tick ${t} (facing=${deg(f.facing).toFixed(1)} deg)`
          );
        }
        fPrev = f.facing;
      }
      if (s.motion.done) break;
    }

    assert.ok(s.motion.done, `${tag} did not complete within 450 ticks`);
    assert.ok(Math.abs(deg(mNet)) <= 5, `${tag} net yaw ${deg(mNet).toFixed(1)} deg indicates full twirl`);
    let absCap = mt === "return" ? 365 : mt === "shift" ? 315 : 300;
    if (mt === "orbit") {
      // An orbit's legs move with the width of the line, and on a wide one
      // the path alone turns him past 300 deg. Hold him to what his path
      // asks for, from facing downfield and back to it, and short of a loop.
      let need = 0;
      let head = Math.PI / 2;
      let prev = s.motion.from;
      for (const p of path) {
        const leg = Math.atan2(p.y - prev.y, p.x - prev.x);
        need += Math.abs(angleDiff(head, leg));
        head = leg;
        prev = p;
      }
      need += Math.abs(angleDiff(head, Math.PI / 2));
      absCap = Math.min(330, deg(need) + 10);
    }
    assert.ok(deg(mAbs) <= absCap, `${tag} total yaw ${deg(mAbs).toFixed(1)} deg > ${absCap} deg`);
    assert.ok(deg(mMaxStep) <= 15, `${tag} single-tick yaw jump ${deg(mMaxStep).toFixed(1)} deg > 15 deg`);
    if (f) {
      assert.ok(Math.abs(deg(fActNet)) <= 180, `${tag} follower ${f.role} spun ${deg(fActNet).toFixed(1)} deg`);
    }
  };

  for (const mt of types) {
    for (const fk of forms) {
      if (!m.offense.motionAllowed(fk, mt)) continue;
      for (const dir of [-1, 1]) {
        for (const ballX of hashes) {
          for (const ck of covs) {
            verifyMotion(
              { seed: 42, los: 35, ballX, dir, formation: fk, concept: "smash", kill: "stick", coverage: ck, motion: { type: mt } },
              `${mt}/${fk}/${ck}/d${dir}/x${ballX}`
            );
          }
        }
      }
    }
  }
  assert.ok(checked >= 900, `expected broad motion matrix coverage, checked ${checked}`);

  // Also verify reduced-traction snow weather does not reintroduce braking overshoot or twirls.
  for (const [mt, fk] of [["shift", "gunDoubles"], ["orbit", "gunTrips"], ["across", "gunTrips"], ["return", "gunEmpty"], ["jet", "ucDoubles"]]) {
    for (const dir of [-1, 1]) {
      verifyMotion(
        { seed: 42, los: 35, ballX: 26.67, dir, formation: fk, concept: "smash", kill: "stick", coverage: "cover1", motion: { type: mt }, weather: "snow" },
        `snow/${mt}/${fk}/d${dir}`
      );
    }
  }
});
