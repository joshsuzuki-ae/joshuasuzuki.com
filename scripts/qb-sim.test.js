"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const sim = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "js", "sim", file)).href);

async function load() {
  const [engine, difficulty, offense, defense, routes, ball, rush, game, grading, oracle] = await Promise.all(
    ["engine.js", "difficulty.js", "offense.js", "defense.js", "routes.js", "ball.js", "rush.js", "game.js", "grading.js", "oracle.js"].map(sim)
  );
  return { engine, difficulty, offense, defense, routes, ball, rush, game, grading, oracle };
}

function setup(m, overrides = {}) {
  return {
    seed: 42,
    knobs: m.difficulty.DIFFICULTIES.pro,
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
  assert.ok(lob.apex > bullet.apex + 3);
  assert.ok(lob.T > bullet.T);
  const fakeBall = { vz0: bullet.vz0 };
  assert.ok(Math.abs(m.ball.ballHeightAt(fakeBall, bullet.T) - bullet.catchZ) < 1e-6);
});

test("a throwaway from inside the pocket under pressure is grounding; from outside it is legal", async () => {
  const m = await load();
  const inside = m.engine.createSnap(setup(m, { coverage: "cover0" }));
  m.engine.command(inside, { type: "snap" });
  for (let i = 0; i < 60; i++) m.engine.step(inside);
  inside.pressure.level = "hurried";
  m.engine.command(inside, { type: "throwAway" });
  for (let i = 0; i < 600 && inside.phase !== "dead"; i++) m.engine.step(inside);
  assert.equal(inside.result.kind, "grounding");

  const outside = m.engine.createSnap(setup(m, { coverage: "cover0" }));
  m.engine.command(outside, { type: "snap" });
  for (let i = 0; i < 60; i++) m.engine.step(outside);
  outside.outsidePocket = true;
  outside.pressure.level = "hurried";
  m.engine.command(outside, { type: "throwAway" });
  for (let i = 0; i < 600 && outside.phase !== "dead"; i++) m.engine.step(outside);
  assert.equal(outside.result.kind, "incomplete");
});

test("the daily is the same five snaps for everyone on a date", async () => {
  const m = await load();
  const knobs = m.difficulty.DIFFICULTIES.pro;
  const a = m.game.createGame("daily", knobs, { dateKey: "2026-12-10" });
  const b = m.game.createGame("daily", knobs, { dateKey: "2026-12-10" });
  assert.equal(a.scenarios.length, 5);
  assert.deepEqual(
    a.scenarios.map((s) => [s.concept, s.coverage, s.los, s.down]),
    b.scenarios.map((s) => [s.concept, s.coverage, s.los, s.down])
  );
});

test("a full daily plays through and every grade is in range", async () => {
  const m = await load();
  const g = m.game.createGame("daily", m.difficulty.DIFFICULTIES.pro, { dateKey: "2026-12-10" });
  while (!g.over) {
    const sc = m.game.nextScenario(g);
    const s = m.game.startSnap(g, sc);
    runToEnd(m, s, 1.3);
    const entry = m.game.recordSnap(g, sc, s);
    assert.ok(entry.grade.total >= -40 && entry.grade.total <= 200, `${entry.grade.total}`);
  }
  assert.equal(g.snaps.length, 5);
});

test("a perfect passer rating is 158.3", async () => {
  const m = await load();
  const r = m.grading.passerRating({ att: 10, comp: 10, yds: 200, td: 2, ints: 0 });
  assert.ok(Math.abs(r - 158.33) < 0.01);
});

test("a two-minute timeout stops the running clock", async () => {
  const m = await load();
  const g = m.game.createGame("twoMinute", m.difficulty.DIFFICULTIES.pro, { seed: 3, analyze: false });
  g.drive.clockRunning = true;
  assert.ok(m.game.timeout(g));
  const before = g.drive.clock;
  m.game.startClock(g, 25);
  assert.equal(g.drive.clock, before);
  assert.equal(g.drive.timeouts, 2);
  assert.equal(m.game.timeout(g), false, "no timeout when the clock is already stopped");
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
      const s = m.engine.createSnap(setup(m, { seed: 300 + k, formation: "gunDoubles", concept: "zoneRead", kill: "slantFlat", coverage: "cover2" }));
      m.engine.command(s, { type: "snap" });
      for (let i = 0; i < 1200 && s.phase !== "dead"; i++) {
        if (keep && s.t > 0.4) m.engine.command(s, { type: "move", x: 0.5 * s.readSide, y: 1, sprint: true });
        m.engine.step(s);
      }
      const g = m.grading.gradeSnap(s);
      if (keep === s.endCrash) right += g.total;
      else wrong += g.total;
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

test("the four-minute clock runs between plays and a defensive timeout stops it", async () => {
  const m = await load();
  const g = m.game.createGame("fourMinute", m.difficulty.DIFFICULTIES.pro, { seed: 5, analyze: false });
  g.drive.clockRunning = true;
  const before = g.drive.clock;
  assert.ok(m.game.startClock(g, 6));
  assert.equal(g.drive.clock, before - 6);
  m.game.tickClock(g, 30);
  assert.equal(g.drive.clock, before - 36);
  g.drive.clock = 3;
  assert.equal(m.game.tickClock(g, 5), false);
  assert.ok(g.over && g.drive.won);
});

test("the page's static title and preview tags carry the brand name", async () => {
  const { BRAND } = await import(pathToFileURL(path.join(__dirname, "..", "qb", "js", "brand.js")).href);
  const html = require("node:fs").readFileSync(path.join(__dirname, "..", "qb", "index.html"), "utf8");
  assert.ok(html.includes(`<title>${BRAND.name}:`), "index.html <title> must match BRAND.name");
  assert.ok(html.includes(`og:title" content="${BRAND.name}"`), "og:title must match BRAND.name");
});

test("the answer key is throwable on rhythm", async () => {
  const m = await load();
  const g = m.game.createGame("quick", m.difficulty.DIFFICULTIES.pro, { seed: 11, analyze: false });
  let onBeat = 0;
  let total = 0;
  for (let i = 0; i < 20; i++) {
    const sc = m.game.nextScenario(g);
    const setup = m.game.snapSetup(g, sc);
    const a = m.oracle.analyzeSnap(setup, { variants: 2 });
    if (!a || !a.reads.length) continue;
    total += 1;
    const t = a.reads[0].idealT;
    if (t <= a.lastBeat + setup.knobs.rhythmWidth + 0.05) onBeat += 1;
  }
  assert.ok(onBeat / total >= 0.8, `${onBeat}/${total} best releases inside the rhythm window`);
});

test("the boot rolls toward its flat and corner", async () => {
  const m = await load();
  for (const dir of [1, -1]) {
    const s = m.engine.createSnap(setup(m, { formation: "iPro", concept: "paBoot", kill: "smash", dir }));
    m.engine.command(s, { type: "snap" });
    for (let i = 0; i < 130; i++) m.engine.step(s);
    const flat = s.offense.find((p) => p.routeKey === "flat");
    assert.equal(Math.sign(s.qb.x - s.ballX), Math.sign(flat.x - s.ballX), `dir ${dir}`);
  }
});

test("spamming the hard count costs more than it wins", async () => {
  const m = await load();
  let offside = 0;
  let falseStart = 0;
  for (let k = 0; k < 200; k++) {
    const s = m.engine.createSnap(setup(m, { seed: 1000 + k, down: 3, coverage: "cover1Blitz" }));
    for (let i = 0; i < 6 && s.phase === "presnap"; i++) m.engine.command(s, { type: "hardCount" });
    if (s.result && s.result.kind === "offside") offside += 1;
    if (s.result && s.result.kind === "falseStart") falseStart += 1;
  }
  assert.ok(offside < 20, `offside ${offside}/200`);
  assert.ok(falseStart > offside, `false starts ${falseStart} vs offside ${offside}`);
});

test("press corners are never flagged as free rushers", async () => {
  const m = await load();
  for (let k = 0; k < 20; k++) {
    const s = m.engine.createSnap(setup(m, { seed: 400 + k, coverage: "cover0" }));
    for (const id of s.predictedFree) assert.ok(!/CB$/.test(id), `${id} flagged on seed ${400 + k}`);
  }
});

test("a blitzer walked up outside the tackle gets the free-rusher ring", async () => {
  const m = await load();
  for (let k = 0; k < 12; k++) {
    const s = m.engine.createSnap(setup(m, { seed: 500 + k, formation: "gunDoubles", concept: "smash", kill: "slantFlat", coverage: "cover0", down: 3, togo: 7 }));
    s.huddleFrozen = false;
    while (s.phase === "presnap" && s.playClock > 4) m.engine.step(s);
    const rt = s.offense.find((p) => p.label === "RT");
    const lt = s.offense.find((p) => p.label === "LT");
    const eligible = s.offense.filter((p) => p.pos !== "OL" && p.pos !== "QB");
    const spot = [rt.x + 3, lt.x - 3].find((x) => eligible.every((p) => Math.abs(p.x - x) > 2));
    const ss = s.byId.d_SS;
    ss.x = spot;
    ss.y = s.los + 1.5;
    ss.show = { x: ss.x, y: ss.y };
    ss.truePre = ss.show;
    for (let i = 0; i < 30; i++) m.engine.step(s);
    assert.ok(s.predictedFree.length > 0, `nobody ringed with seven walked up on seed ${500 + k}`);
    for (const id of s.predictedFree) assert.ok(!/CB$/.test(id), `${id} ringed on seed ${500 + k}`);
  }
});

test("an early checkdown arrives where the back will be", async () => {
  const m = await load();
  let misses = 0;
  let n = 0;
  for (const pkg of m.offense.PACKAGES) {
    for (let k = 0; k < 3; k++) {
      const s = m.engine.createSnap(setup(m, { seed: 700 + k, formation: pkg.formation, concept: pkg.p1, kill: pkg.p2 }));
      const rb = s.reads.find((r) => s.byId[r.id].pos === "RB");
      if (!rb) continue;
      m.engine.command(s, { type: "snap" });
      while (s.phase === "live" && s.t < s.beats[0] + 0.05) m.engine.step(s);
      if (s.phase !== "live") continue;
      const r = s.byId[rb.id];
      const aim = m.engine.leadPoint(s, r, "bullet");
      const T = Math.hypot(aim.x - s.qb.x, aim.y - s.qb.y) / 23;
      for (let i = 0; i < Math.round(T * 60) && s.phase === "live"; i++) m.engine.step(s);
      n++;
      if (Math.hypot(r.x - aim.x, r.y - aim.y) > 1.6) misses++;
    }
  }
  assert.ok(n > 10 && misses <= n * 0.1, `${misses} of ${n} early checkdowns missed the back`);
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

test("faster clocks: hurry-up and the harder setting start at 25, and the radio cuts at 15", async () => {
  const cf = await app("call-flow.js");
  assert.equal(cf.clockPlanFor({ huddle: false }).kind, "hurry");
  assert.equal(cf.clockPlanFor({ huddle: true, harder: true }).kind, "harder");
  assert.equal(cf.clockPlanFor({ huddle: true }).kind, "standard");
  assert.equal(cf.clockPlanFor({ huddle: true, quiz: true }).start, 20);
  const short = cf.callTokens(CALL, { style: "short" });
  assert.ok(!short.some((t) => t.kind === "personnel" || t.kind === "motion"));
  const long = cf.scaleScript(cf.callScript(cf.callTokens(CALL)), 12);
  const flow = cf.createFlow(cf.CLOCK_PLANS.harder, long);
  const s = { playClock: 25, huddleFrozen: false };
  const outs = runFlow(cf, flow, s, "line");
  assert.ok(flow.cut && outs[0].startsWith("radioCut@15"), outs.join(" "));
  assert.ok(flow.script.lines.length < CALL.length, "only what got through can be replayed");
});

test("the call is spoken the way a coordinator says it", async () => {
  const cf = await app("call-flow.js");
  assert.equal(cf.speakable("11", "personnel"), "eleven personnel");
  assert.equal(cf.speakable("50 Lion", "protection"), "fifty Lion");
  assert.equal(cf.speakable("Wristband 47", "wristband"), "Wristband forty seven");
  assert.equal(cf.speakable("966", "concept"), "nine six six");
});

test("QB vision: sharp where he looks, a periphery, nothing behind; easier levels see more", async () => {
  const m = await load();
  const vision = await sim("vision.js");
  const s = m.engine.createSnap(setup(m));
  s.qbEyes = { angle: Math.PI / 2 };
  const D = m.difficulty.DIFFICULTIES;
  const pro = vision.visionFor(s, D.pro);
  const q = s.qb;
  assert.equal(vision.seen(pro, q.x, q.y + 20), 1);
  assert.equal(vision.seen(pro, q.x + 20, q.y + 1), 0, "flat to the side is outside a Pro's periphery");
  assert.equal(vision.seen(pro, q.x + 2, q.y - 2), 1, "he feels a rusher on top of him");
  const wide = (k) => {
    const v = vision.visionFor(s, D[k]);
    let n = 0;
    for (let a = 0; a < Math.PI; a += 0.05) n += vision.seen(v, q.x + Math.cos(a) * 20, q.y + Math.sin(a) * 20);
    return n;
  };
  assert.ok(wide("rookie") > wide("pro") && wide("pro") > wide("allpro") && wide("allpro") > wide("legend"));
  const mem = new Map();
  vision.rememberAll(mem, s, 0);
  const d = s.defense[0];
  const spot = { x: d.x, y: d.y };
  s.qbEyes.angle = -Math.PI / 2;
  d.x += 5;
  vision.updateMemory(mem, s, vision.visionFor(s, D.pro), 0.5);
  const m0 = mem.get(d.id);
  if (vision.seen(vision.visionFor(s, D.pro), d.x, d.y) < 0.2) assert.deepEqual({ x: m0.x, y: m0.y }, spot, "an unseen defender stays where he was last seen");
  assert.ok(vision.memoryFade(pro, m0, 0.5) > vision.memoryFade(pro, m0, 1.5));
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

test("easier levels disguise less and rotate sooner", async () => {
  const m = await load();
  const D = m.difficulty.DIFFICULTIES;
  assert.ok(D.rookie.disguiseRate < D.pro.disguiseRate && D.pro.disguiseRate < D.allpro.disguiseRate);
  assert.ok(D.rookie.rotateTime < D.pro.rotateTime && D.pro.rotateTime < D.allpro.rotateTime);
  assert.ok(D.rookie.tellAmount > D.pro.tellAmount && D.pro.tellAmount > D.allpro.tellAmount);
  assert.equal(D.legend.disguiseRate, 0.6, "the hard levels stay honest");
});
