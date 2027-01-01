"use strict";

// First Person's tips for special plays (runs) and for getting out of
// trouble (pocket), over real snaps.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
const ctl = (file) => load(`fp/js/controls/${file}`);
const OPTS = { protectionCalls: true, scramble: true, fullCall: true, playerEyes: true };

const memory = (seen = {}) => {
  const data = { "qb-fp:tips:v1": JSON.stringify({ seen, on: true, snaps: 3 }) };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = String(v)), seen: () => JSON.parse(data["qb-fp:tips:v1"]).seen };
};

let M;
test.before(async () => {
  const [E, G, GR, O, P, S, SER, { createRng }, { dailyRequest }, { unpack }, { createSituationsController }, V, T, K, R, ST, runs, pocket] = await Promise.all([
    load("js/sim/engine.js"), load("js/sim/game.js"), load("js/sim/grading.js"), load("js/sim/offense.js"), load("js/sim/playbooks.js"), load("js/sim/situations.js"), load("js/sim/series.js"),
    load("js/sim/rng.js"), load("js/app/daily-request.js"), load("js/app/first-snaps.js"), load("js/app/situations-flow.js"), load("fp/js/view.js"),
    ctl("guide-tips.js"), ctl("guide-kit.js"), ctl("guide-read.js"), ctl("guide-steps.js"), ctl("guide-runs/index.js"), ctl("guide-pocket/index.js"),
  ]);
  const { knobs, options } = dailyRequest("2027-01-04", "mccarthy");
  const game = G.createGame("daily", knobs, { ...options, prebuilt: { scenarios: [], weather: null }, snapOptions: OPTS });
  M = { E, G, GR, O, P, S, SER, createRng, dailyRequest, unpack, createSituationsController, V, T, K, R, ST, runs, pocket, game };
});

const SIT = { daily: true, weather: null, down: 1, togo: 10, los: 40, ballX: 26.65, quarter: "Q2", clock: "8:00", score: 0, us: 7, them: 7, runCredibility: 0.6 };

// A snap of one named play, in a formation its book calls it from.
function scenario(concept, { dir = 1, seed = "a", kill = "slantFlat", at = 0 } = {}) {
  let pkg = null;
  let book = "mccarthy";
  for (const b of M.P.PLAYBOOK_ORDER) {
    const play = M.P.PLAYBOOKS[b].plays.find((p) => p.concept === concept);
    if (play) {
      book = b;
      pkg = { formation: play.formations[at % play.formations.length], p1: concept, p2: kill, book: b, play: { name: play.name, type: play.type, condensed: !!play.condensed, motion: null, runType: play.runType || null } };
      break;
    }
  }
  assert.ok(pkg, concept);
  return { ...M.G.buildScenario(M.createRng(`${concept}:${seed}`), SIT, M.game.knobs, { package: pkg, dir, coverage: "cover3" }), motion: null, snapCount: 1 };
}

function snap(s) {
  M.E.command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    if (i % 9 === 0) M.E.command(s, { type: "hut" });
    M.E.step(s);
  }
  assert.equal(s.phase, "live");
}
function playOut(s, each = () => {}) {
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
    if (s.phase === "live" && s.ball.state === "held") each(s);
    M.E.step(s);
  }
  assert.equal(s.phase, "dead");
  return s;
}
const fresh = (sc, game = M.game) => {
  const s = M.G.startSnap(game, sc);
  s.playClock = 20;
  return s;
};

// The first snap of a Situation through the game's own controller.
function situation(id, book, seed) {
  const stubFn = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : t[k] || (t[k] = stubFn())), apply: () => undefined });
  const app = {};
  let got = null;
  const flow = new Proxy({ startPreparedSnap: (game, sc, opts) => { got = { game, sc, opts }; app.scenario = sc; app.state = M.G.startSnap(game, sc); } }, { get: (t, k) => t[k] || (() => undefined) });
  const c = M.createSituationsController({ app, flow, prefs: { playbook: book }, ui: stubFn(), snapOptions: OPTS });
  c.start(id, { seed, playbook: book });
  return got && { ...got, s: app.state };
}

// The guide as guide.js runs it, over real snaps.
function rig({ seen = {}, learned = null, tries = {}, touch = false, only = "", w = 1440, h = 900 } = {}) {
  const app = { state: null, game: null, scenario: null, look: { yaw: 0 }, pocket: { mode: "play" }, touch, lookSource: touch ? "touch" : "mouse" };
  const ctx = { app, view: { mode: "helmet" }, params: new URLSearchParams(only ? `tips=${only}` : "") };
  const reader = M.R.createReader(ctx);
  const storage = memory(seen);
  const tips = M.T.createTips({ ctx, storage, only, packs: { runs: M.runs, pocket: M.pocket } });
  const steps = learned ? M.ST.createSteps({ progress: { status: "active", learned, tries, snaps: 1, sideways: true } }) : null;
  const r = {
    app,
    tips,
    storage,
    shown: null,
    core: null,
    get id() {
      return r.shown && r.shown.id;
    },
    get s() {
      return app.state;
    },
    begin(sc, { game = M.game, huddle = false, s = null } = {}) {
      Object.assign(app, { game, scenario: sc, state: s || fresh(sc, game), lastEntry: null, huddle, flow: { stage: huddle ? "call" : "line" }, breakdownOpen: false, keying: { huts: 0 } });
      app.pocket.mode = "play";
      return r.wait(0.1);
    },
    line() {
      app.huddle = false;
      app.flow.stage = "line";
      return r.wait(0.1);
    },
    wait(sec = 0.1) {
      for (let t = 0; t < sec - 1e-9; t += 0.1) {
        const o = reader.read({ w, h });
        r.core = steps ? steps.tick(o, 0.1) : null;
        r.shown = tips.tick(o, 0.1, r.core, !!(steps && steps.running));
      }
      return r.id;
    },
    snap() {
      snap(app.state);
      return r.wait(0.1);
    },
    live(until) {
      while (app.state.phase === "live" && app.state.t < until) {
        for (let i = 0; i < 6; i++) M.E.step(app.state);
        r.wait(0.1);
      }
      return r.id;
    },
    end() {
      playOut(app.state);
      app.lastEntry = { grade: M.GR.gradeSnap(app.state), result: app.state.result };
      return r.wait(0.1);
    },
    sack(sc = scenario("dagger")) {
      r.begin(sc);
      r.snap();
      r.end();
      assert.equal(app.state.result.kind, "sack");
      return r;
    },
  };
  return r;
}

const keycaps = (c) => JSON.stringify(c).includes('"keys"');
const PLAYS = { zoneRun: "run", rpoSlants: "rpo", shovel: "rpo", paBoot: "boot", rbScreen: "screen", teScreen: "screen", bubbleScreen: "screen", burnerPost: "playaction" };

test("each special play gets its card once, before the snap", () => {
  for (const [concept, id] of Object.entries(PLAYS)) {
    const r = rig();
    assert.equal(r.begin(scenario(concept), { huddle: true }), `runs:${id}`, concept);
    assert.equal(r.line(), `runs:${id}`);
    r.wait(2);
    assert.equal(r.storage.seen()[`runs:${id}`], 1);
    assert.equal(r.snap(), null, "gone in play");
    assert.equal(r.begin(scenario(concept, { seed: "b" })), null, "once");
  }
  for (const concept of ["dagger", "slantFlat", "drift", "fleaFlicker"]) assert.equal(rig().begin(scenario(concept)), null, concept);
  assert.equal(rig({ w: 844, h: 390, touch: true }).begin(scenario("paBoot"), { huddle: true }), null, "a short screen waits for the line");
});

test("a card of its own leaves in time, and with a changed call", () => {
  const r = rig();
  r.begin(scenario("paBoot"), { huddle: true });
  assert.equal(r.wait(12), "runs:boot", "held through the huddle");
  r.line();
  assert.equal(r.wait(4), "runs:boot");
  assert.equal(r.wait(2), null);

  const k = rig();
  k.begin(scenario("paBoot", { kill: "rpoSlants" }));
  assert.equal(k.id, "runs:boot");
  assert.ok(M.E.command(k.s, { type: "kill" }));
  assert.equal(k.wait(0.1), null);
  assert.equal(k.wait(1.5), "runs:rpo", "the new call gets its own");

  const m = rig();
  m.begin(scenario("rbScreen"));
  assert.ok(M.E.command(m.s, { type: "maxProtect" }));
  assert.equal(m.wait(0.1), null, "no back left to throw to");
});

test("during the lessons the card stands in for the lesson's and keeps its controls", () => {
  const first = ["call", "look", "snap"];
  const r = rig({ learned: first });
  assert.equal(r.begin(scenario("paBoot", { dir: 1 })), "runs:boot");
  assert.equal(r.core.id, "throw");
  assert.match(r.shown.copy.title, /left/);
  assert.ok(r.shown.copy.rows[0].input && r.shown.copy.act);
  assert.equal(r.wait(15), "runs:boot", "stays as the lesson would");
  r.snap();
  assert.equal(r.id, null);
  assert.equal(r.core.mode, "live");

  const run = rig({ learned: first });
  assert.equal(run.begin(scenario("zoneRun")), "runs:run");
  assert.equal(run.core.special, "run");

  const rpo = rig({ learned: [...first, "throw"] });
  assert.equal(rpo.begin(scenario("rpoSlants")), "runs:rpo");
  assert.equal(rpo.core.special, "rpo");

  for (const concept of ["rbScreen", "teScreen", "bubbleScreen", "paBoot", "burnerPost"]) {
    const lob = rig({ learned: [...first, "throw", "grade"] });
    lob.begin(scenario(concept));
    assert.equal(lob.wait(3), null, `${concept} leaves the lob lesson alone`);
    assert.equal(lob.core.id, "lob");
    assert.deepEqual(lob.storage.seen(), {}, "and keeps its tip for later");
  }
  for (const concept of ["teScreen", "bubbleScreen"]) {
    const move = rig({ learned: [...first, "throw", "grade", "lob"], tries: { move: 1 } });
    move.begin(scenario(concept));
    assert.equal(move.wait(3), null, `${concept} leaves the move lesson alone`);
    assert.equal(move.core.id, "move");
  }

  const look = rig({ learned: ["call"] });
  assert.equal(look.begin(scenario("paBoot")), null, "looking around comes first");
  assert.equal(look.core.id, "look");
});

test("with a clock pressing, only a run or an option speaks, and never at the player's cost", () => {
  const got = situation("2008-wc-cardinals-410-3to", "mccarthy", "s3");
  assert.ok(got.s.drop.run);
  got.game.sitGame.series.running = true;
  const r = rig();
  assert.equal(r.begin(got.sc, { game: got.game, s: got.s, huddle: true }), "runs:run");
  assert.equal(r.line(), null);
  assert.equal(r.wait(2), null);
  const core = rig({ learned: ["call", "look", "snap"] });
  assert.equal(core.begin(got.sc, { game: got.game, s: fresh(got.sc, got.game) }), "runs:run");
  const boot = rig();
  const s = fresh(got.sc, got.game);
  M.E.command(s, { type: "kill" });
  assert.ok(s.drop.boot);
  assert.equal(boot.begin(got.sc, { game: got.game, s, huddle: true }), null);
});

test("what the cards say holds over hundreds of snaps", () => {
  const { E, G, GR, O, P, V, runs } = M;
  const rng = M.createRng("guide-plays");
  const count = {};
  const check = (game, sc, calls = []) => {
    const make = () => {
      const s = fresh(sc, game);
      E.command(s, { type: "set" });
      for (const c of calls) assert.ok(E.command(s, c));
      return s;
    };
    const s = make();
    const p = runs.specialOf(s);
    const tag = `${s.concept} in ${s.formation}`;
    if (!p) {
      assert.ok(!s.drop.run && !s.drop.rpo && !s.drop.boot && O.CONCEPTS[s.concept].family !== "screen" && !(s.drop.fake && (s.drop.was ?? s.drop.setTime) >= 2 && !O.CONCEPTS[s.concept].trick), `${tag} has no card`);
      return;
    }
    const kind = p.kind || (p.shovel ? "shovel" : p.id);
    count[kind] = (count[kind] || 0) + 1;
    if (count[kind] > 12) return;
    snap(s);
    const x0 = s.qb.x;
    const open = s.offense.filter((m) => V.eligible(s, m));
    let faked = false;
    let freed = false;
    let rolled = null;
    playOut(s, () => {
      if (s.blind) faked = true;
      if (s.screen && s.screen.releasedAt != null) freed = true;
      if (rolled === null && s.t >= (s.clock ? Math.max(2.4, s.drop.setTime + 0.6) : 2.4)) rolled = (s.qb.x - x0) * p.side;
    });
    if (p.id === "run") {
      assert.equal(s.result.kind, "run", tag);
      assert.equal(GR.gradeSnap(s).play === null, p.called, `${tag} grading`);
    } else if (p.id === "rpo") {
      assert.equal(s.result.kind, "run", tag);
      assert.ok(s.handoffT < (p.long ? runs.MESH.measured : 1), `${tag} hands off at ${s.handoffT}`);
      if (p.shovel) assert.equal(s.byId[s.reads[0].id].routeKey, "shovel");
      const t = make();
      snap(t);
      assert.ok(E.command(t, { type: "throw", id: t.reads[0].id, throwType: "bullet" }));
      playOut(t);
      assert.ok(t.throwInfo && !t.rpoGave, `${tag} takes an early throw`);
    } else if (p.id === "boot") {
      assert.ok(faked && Math.sign(s.bootSide) === p.side, tag);
      if (rolled !== null) assert.ok(rolled > 2, `${tag} rolled ${rolled}`);
    } else if (p.id === "screen") {
      assert.equal(open.length, 1, tag);
      assert.equal(s.reads[0].id, open[0].id, tag);
      assert.equal(freed, p.kind !== "bubble", `${tag} line release`);
    } else assert.ok(faked && s.drop.setTime >= 2, tag);
  };
  for (let i = 0; i < 160; i++) {
    const down = rng.pick([1, 2, 3]);
    const sit = { ...SIT, down, togo: down === 1 ? 10 : rng.int(1, 12), los: rng.int(18, 78), runCredibility: rng.range(0.25, 0.95) };
    check(M.game, G.buildScenario(rng, sit, M.game.knobs, { book: P.PLAYBOOK_ORDER[i % 5] }));
  }
  for (const concept of Object.keys(PLAYS)) for (let i = 0; i < 6; i++) check(M.game, scenario(concept, { dir: i % 2 ? 1 : -1, seed: i, at: i >> 1 }));
  for (const book of P.PLAYBOOK_ORDER) {
    for (let i = 0; i < 4; i++) {
      const got = situation("2008-wc-cardinals-410-3to", book, `s${i}`);
      check(got.game, got.sc);
      if (got.s.killConcept) check(got.game, got.sc, [{ type: "kill" }]);
    }
  }
  for (const k of ["run", "rpo", "shovel", "boot", "back", "end", "bubble", "playaction"]) assert.ok(count[k] >= 6, `${k}: ${count[k]}`);
});

test("the timing the cards give matches the shipped answers", () => {
  const dir = path.join(ROOT, "qb", "data", "first-snaps");
  const files = fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  let n = 0;
  for (const f of files) {
    const { knobs, options } = M.dailyRequest(f.slice(0, 10), "mccarthy");
    for (const raw of Object.values(JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).books)) {
      const game = M.G.createGame("daily", knobs, { ...options, prebuilt: M.unpack(raw), snapOptions: OPTS });
      const sc = game.scenarios[0];
      const c = M.O.CONCEPTS[sc.concept];
      if (!c || !["playaction", "screen", "rpo"].includes(c.family)) continue;
      const p = M.runs.specialOf(fresh(sc, game));
      const t = sc.analysis && sc.analysis.reads[0] && sc.analysis.reads[0].idealT;
      if (!p || !t) continue;
      n++;
      const tag = `${f} ${sc.concept} ${t}`;
      if (p.id === "playaction") assert.ok(t >= 2, tag);
      if (p.kind === "bubble") assert.ok(t <= 1.1, tag);
      if (p.kind === "back" || p.kind === "end") assert.ok(t >= 1.1, tag);
      if (p.id === "rpo") assert.ok(t < (p.long ? M.runs.MESH.measured : 1), tag);
    }
  }
  assert.ok(n > 30, `${n}`);
});

test("after a sack: throw it away, and after another: run", () => {
  const r = rig();
  r.sack();
  assert.equal(r.id, null, "the result has a moment to itself");
  assert.equal(r.wait(1), "pocket:away");
  assert.deepEqual(r.shown.copy.rows[0].input, { keys: ["T"] });
  r.wait(2);
  r.begin(scenario("dagger"));
  assert.equal(r.wait(1), null);
  r.snap();
  assert.equal(r.live(1.5), null, "said once");
  r.end();
  assert.equal(r.wait(1), "pocket:tuck");
  assert.ok(!keycaps(r.shown.copy), "R starts the teach tape here");
  r.wait(2);
  r.begin(scenario("dagger"));
  assert.equal(r.wait(2), null);
  r.snap();
  assert.equal(r.live(1.5), "pocket:tuck", "the key follows in play");
  assert.deepEqual(r.shown.copy.input, { keys: ["R"] });
  r.end();
  assert.equal(r.wait(2), null);
  r.sack();
  assert.equal(r.wait(2), null);

  const t = rig({ touch: true });
  t.sack();
  t.wait(1);
  assert.deepEqual(t.shown.copy.rows[0].input, { button: "Throw away" });
});

test("advice that went unread comes back on a later pass", () => {
  const r = rig({ seen: { "runs:run": 1 } });
  r.sack();
  assert.equal(r.begin(scenario("zoneRun")), null, "not on a run");
  assert.equal(r.begin(scenario("dagger")), "pocket:away");
  assert.equal(r.shown.copy.eyebrow, "After that sack");
  const late = fresh(scenario("dagger"));
  late.playClock = 5;
  assert.equal(r.begin(scenario("dagger"), { s: late }), null, "too little clock for a card");
  r.snap();
  assert.equal(r.live(0.3), "pocket:away");
  assert.equal(r.shown.copy.mode, "live");
  assert.equal(r.shown.copy.tone, "calm");
  M.E.command(r.s, { type: "throw", id: r.s.reads[0].id, throwType: "bullet" });
  assert.equal(r.wait(0.1), null);

  // The grade lesson holds the screen after a first sack.
  const c = rig({ learned: ["call", "look", "snap", "throw"] });
  c.sack();
  c.wait(2);
  assert.equal(c.core.id, "grade");
  assert.equal(c.id, null);
  c.begin(scenario("dagger"));
  assert.equal(c.core.id, "lob");
  c.snap();
  c.live(1.5);
  M.E.command(c.s, { type: "throw", id: c.s.reads[0].id, throwType: "lob" });
  c.end();
  c.begin(scenario("dagger"));
  assert.equal(c.core.id, "move");
  c.snap();
  c.end();
  c.begin(scenario("paBoot"));
  assert.equal(c.wait(0.5), null);
  assert.equal(c.wait(1.5), "runs:boot", "a quiet moment between lessons");
  c.wait(9);
  assert.equal(c.wait(1.5), "pocket:away");
});

test("no advice after a throw, a screen, or the last snap", () => {
  const r = rig();
  r.begin(scenario("dagger"));
  r.snap();
  r.live(1.5);
  M.E.command(r.s, { type: "throw", id: r.s.reads[0].id, throwType: "bullet" });
  r.end();
  assert.equal(r.wait(2), null);
  r.begin(scenario("rbScreen"));
  r.snap();
  r.end();
  assert.equal(r.wait(2), null);
  r.begin(scenario("dagger"), { game: { ...M.game } });
  r.snap();
  r.app.game.over = true;
  r.end();
  assert.equal(r.wait(2), null);
  assert.equal(M.pocket.sacked({ drop: {}, result: { kind: "sack" }, throwQueue: { id: "x" } }), false);
});

test("using a control retires its tip", () => {
  const r = rig();
  r.begin(scenario("dagger"));
  r.snap();
  r.live(1.5);
  assert.ok(M.E.command(r.s, { type: "throwAway" }));
  r.wait(0.1);
  assert.equal(r.storage.seen()["pocket:away"], 99);
  r.begin(scenario("dagger"));
  r.snap();
  r.live(1.5);
  assert.ok(M.E.command(r.s, { type: "run" }));
  r.wait(0.1);
  assert.equal(r.storage.seen()["pocket:tuck"], 99);
  r.begin(scenario("rpoSlants"));
  r.snap();
  M.E.command(r.s, { type: "throw", id: r.s.reads[0].id, throwType: "bullet" });
  r.wait(0.1);
  assert.equal(r.storage.seen()["runs:rpo"], 99);
});

test("in a Situation the advice suits the down and the clock", () => {
  const { fits } = M.pocket;
  const s = fresh(scenario("dagger"));
  const at = (over) => ({ sitGame: { series: { quarter: 4, clock: 800, down: 2, togo: 10, los: 40, us: 10, them: 20, ...over } }, situation: { goal: null } });
  assert.ok(fits("away", s, at({}), true));
  assert.ok(fits("tuck", s, at({}), true));
  assert.ok(!fits("away", s, at({ down: 4 }), true));
  assert.ok(!fits("away", s, at({ clock: 20 }), true));
  assert.ok(!fits("away", s, at({ clock: 200, us: 24 }), true), "protecting a lead");
  assert.ok(fits("away", s, at({ clock: 100 }), true));
  assert.ok(!fits("tuck", s, at({ clock: 100 }), true));
  assert.ok(!fits("away", s, at({ over: true }), true));
  assert.ok(!fits("delay", s, { ...at({}), pendingTwoPt: true }, true));

  const got = situation("sb51-patriots-down-19-falcons", "mccarthy", "s0");
  const r = rig();
  r.begin(got.sc, { game: got.game, s: got.s });
  r.snap();
  playOut(r.s);
  M.SER.applyPlay(got.game.sitGame.series, r.s.result);
  r.end();
  assert.equal(r.wait(1), "pocket:away");
  assert.ok(!keycaps(r.shown.copy), "T switches the tempo here");
  // Moved on unread, with the clock running: it waits for the play.
  r.begin(got.sc, { game: got.game });
  assert.equal(r.wait(1), null);
  r.snap();
  assert.equal(r.live(0.3), "pocket:away");

  // Read without its key, the key follows in play.
  const k = rig();
  k.begin(got.sc, { game: got.game });
  k.snap();
  k.end();
  assert.equal(k.wait(3), "pocket:away");
  k.begin(got.sc, { game: got.game });
  k.snap();
  assert.equal(k.live(0.8), "pocket:away");
  assert.deepEqual(k.shown.copy.input, { keys: ["T"] });
  // Too brief to read, it comes again.
  k.begin(got.sc, { game: got.game });
  k.snap();
  assert.equal(k.live(1.8), "pocket:away");
  k.begin(got.sc, { game: got.game });
  k.snap();
  assert.equal(k.live(0.8), null, "once read");
});

test("a key left off a card follows in play, even in a later game", () => {
  const r = rig({ seen: { "pocket:away": 1 } });
  r.sack();
  assert.equal(r.wait(3), "pocket:tuck");
  const later = rig({ seen: r.storage.seen() });
  later.begin(scenario("zoneRun"));
  later.snap();
  assert.equal(later.live(0.5), null, "not on a run");
  later.begin(scenario("dagger"));
  later.snap();
  assert.equal(later.live(1.5), "pocket:tuck");

  for (const sec of [1, 3]) {
    const got = rig({ seen: { "pocket:away": 1 } });
    got.sack();
    assert.equal(got.wait(sec), "pocket:tuck");
    assert.ok(got.tips.dismiss());
    assert.equal(got.storage.seen()["pocket:tuck"], 0.5);
    got.begin(scenario("dagger"));
    got.snap();
    assert.equal(got.live(1.5), "pocket:tuck", "\"Got it\" keeps the promised key");
    assert.ok(got.tips.dismiss());
    got.begin(scenario("dagger"));
    got.snap();
    assert.equal(got.live(1.5), null, "the key itself can be waved off for good");
  }

  // Read before the snap, where R replays the call: the key comes on that snap.
  const pre = rig({ seen: { "pocket:away": 1 } });
  pre.sack();
  assert.equal(pre.begin(scenario("dagger")), "pocket:tuck");
  assert.ok(!keycaps(pre.shown.copy));
  pre.wait(2);
  pre.snap();
  assert.equal(pre.live(1.5), "pocket:tuck");
  assert.deepEqual(pre.shown.copy.input, { keys: ["R"] });
});

test("advice glimpsed before the snap comes back in play on that snap", () => {
  const r = rig();
  r.sack();
  assert.equal(r.begin(scenario("dagger")), "pocket:away");
  r.wait(0.5);
  r.snap();
  assert.equal(r.live(0.8), "pocket:away");
  assert.equal(r.shown.copy.mode, "live");
  assert.equal(r.storage.seen()["pocket:away"], 1);

  const read = rig();
  read.sack();
  read.begin(scenario("dagger"));
  read.wait(2);
  read.snap();
  assert.equal(read.live(0.8), null, "read in full, it stays away");

  for (const only of ["", "away"]) {
    const off = rig({ only });
    off.sack();
    assert.equal(off.begin(scenario("dagger")), "pocket:away");
    assert.ok(off.tips.dismiss());
    off.snap();
    assert.equal(off.live(0.8), null, "waved off");
  }
});

test("on touch the tuck card names the button that play offers", () => {
  for (const [concept, want] of [["paBoot", "Run"], ["dagger", "Scramble"]]) {
    const r = rig({ touch: true, seen: { "pocket:away": 1, "runs:boot": 1 } });
    r.sack();
    assert.equal(r.wait(1), "pocket:tuck");
    assert.deepEqual(r.shown.copy.rows[0].input, { button: "Scramble" });
    assert.equal(r.begin(scenario(concept)), "pocket:tuck");
    assert.deepEqual(r.shown.copy.rows[0].input, { button: want }, concept);

    // Read after the sack, before the next play is known.
    const read = rig({ touch: true, seen: { "pocket:away": 1, "runs:boot": 1 } });
    read.sack();
    assert.equal(read.wait(3), "pocket:tuck");
    read.begin(scenario(concept));
    read.snap();
    assert.equal(read.live(1.8), concept === "paBoot" ? "pocket:tuck" : null, concept);
    if (read.shown) assert.equal(read.shown.copy.title, "You can tap Run");
  }
});

test("after a delay of game", () => {
  const r = rig();
  const sc = scenario("dagger");
  r.begin(sc);
  r.s.playClock = 0.01;
  M.E.step(r.s);
  assert.equal(r.s.result.kind, "delay");
  assert.equal(r.wait(1), null);
  assert.equal(r.begin(M.G.replayScenario(sc), { huddle: true }), "pocket:delay");
  assert.match(r.shown.copy.text, /five yards/);
  r.line();
  assert.deepEqual(r.shown.copy.point, { sel: "[data-playclock]" });

  const got = situation("sb51-patriots-down-19-falcons", "mccarthy", "s0");
  const q = rig();
  q.begin(got.sc, { game: got.game, s: got.s });
  got.s.phase = "dead";
  got.s.result = { kind: "delay", yards: -5, t: 0, note: "Delay of game (-5 yds)." };
  q.end();
  assert.equal(q.wait(1), "pocket:delay");
});

test("?tips= shows one tip every time", () => {
  const r = rig({ only: "tuck" });
  r.sack();
  assert.equal(r.wait(3), "pocket:tuck");
  r.sack();
  assert.equal(r.wait(1), "pocket:tuck");
  assert.equal(rig({ only: "boot" }).begin(scenario("rbScreen")), null);
});

test("the words are short, calm in play and fit the device", () => {
  const { wordsOf } = M.K;
  const base = { phase: "line", clock: 20, count: 2, reads: 4, labels: { primary: "Hut" } };
  const devices = [{ device: "desktop", source: "mouse" }, { device: "desktop", source: "keys" }, { device: "desktop", source: "mouse", pad: true }, { device: "touch" }, { device: "touch", stickMode: true }].map((d) => ({ ...base, ...d }));
  const plays = [{ id: "run", called: true }, { id: "run", called: false }, { id: "rpo" }, { id: "rpo", shovel: true }, { id: "boot", side: -1 }, { id: "boot", side: 1 }, ...["back", "end", "bubble"].map((kind) => ({ id: "screen", kind })), { id: "playaction" }];
  const s = fresh(scenario("paBoot"));
  snap(s);
  while (s.t < 1.5) M.E.step(s);
  const sound = (c, o) => {
    const w = wordsOf(c);
    assert.ok(c.title, w);
    assert.ok(w.split(/\s+/).length <= (c.mode === "live" ? 6 : 26), w);
    assert.ok(!/undefined|null|[\u2190-\u21ff]/.test(w), w);
    if (o.device === "touch") assert.ok(!JSON.stringify(c).includes('"keys"'), w);
    if (c.mode === "live") {
      assert.equal(c.tone, "calm");
      assert.ok(!/\b(now|wait|go|hurry|quick)\b/i.test(w), w);
    }
    if (c.point && typeof c.point === "object") assert.equal(typeof (c.point.sel || c.point.text), "string");
  };
  for (const o of devices) {
    for (const p of plays) {
      const lessons = p.id === "run" ? ["snap"] : p.id === "rpo" ? ["snap", "throw"] : ["throw"];
      for (const l of [null, ...lessons]) sound(M.runs.copyFor(p, o, l), o);
    }
    for (const id of ["away", "tuck", "delay"]) {
      for (const phase of ["post", "huddle", "line"]) for (const later of [false, true]) for (const situation of [false, true]) for (const boot of [false, true]) {
        const c = M.pocket.cardFor(id, { ...o, phase, situation }, { later, boot });
        sound(c, o);
        // Outside live play these keys do something else.
        const taken = ["R", ...(situation ? ["T", "O", "X", "N", "G", "U"] : []), ...(phase === "post" ? ["B", "P", "H"] : [])];
        for (const row of c.rows || []) for (const k of (row.input && row.input.keys) || []) assert.ok(!taken.includes(k), `${id} shows ${k} at ${phase}`);
      }
      if (id !== "delay") for (const choosing of [false, true]) for (const st of [null, s]) sound(M.pocket.liveFor(id, { ...o, choosing }, st), o);
    }
  }
  assert.ok(M.runs.copyFor({ id: "rpo" }, devices[2]).rows[0].input.keys, "keys for a gamepad");
  assert.match(M.runs.copyFor({ id: "screen", kind: "bubble" }, devices[0]).text, /within a second/);
});

test("the packs only read the call and the play", () => {
  for (const pack of ["runs", "pocket"]) {
    const src = fs.readFileSync(path.join(ROOT, "qb/fp/js/controls", `guide-${pack}`, "index.js"), "utf8");
    assert.ok(!/analysis|answerRead|idealT|\b(document|window)\./.test(src), pack);
    assert.ok(!/\bcommand\(|flow\.\w+\(|\b(app|view|flow|s)\.[\w.]+\s*=[^=]/.test(src), `${pack} touches the game`);
    assert.ok(!/setTimeout|setInterval|requestAnimationFrame|Date\.now/.test(src), `${pack} keeps its own time`);
    const made = M[pack].create({ app: {} });
    const t = { dt: 0.1, core: null, learning: false, seen: () => 0, known: () => false, learn() {} };
    made.watch({ key: 1, phase: "line" }, t);
    assert.equal(made.offer({ key: 1, phase: "line" }, t), null);
  }
});
