"use strict";

// Help and the tutorial for free scrambling in First Person: the move
// lesson, its words on every device, the tips about moving, and how the
// controls lists present direct movement and the assisted scramble.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
const fp = (file) => load(`fp/js/${file}`);
const ctl = (file) => fp(`controls/${file}`);

const memory = (init = {}) => {
  const data = { ...init };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = String(v)) };
};

let M;
test.before(async () => {
  const [E, G, P, FREE, { createRng }, { dailyRequest }, { SNAP_OPTIONS }, S, C, R, T, K, F, W, pocket, runs] = await Promise.all([
    load("js/sim/engine.js"), load("js/sim/game.js"), load("js/sim/playbooks.js"), load("js/sim/free-scramble.js"), load("js/sim/rng.js"), load("js/app/daily-request.js"), fp("options.js"),
    ctl("guide-steps.js"), ctl("guide-copy.js"), ctl("guide-read.js"), ctl("guide-tips.js"), ctl("guide-kit.js"), ctl("guide-free.js"), ctl("gamepad/words.js"), ctl("guide-pocket/index.js"), ctl("guide-runs/index.js"),
  ]);
  const { knobs, options } = dailyRequest("2027-01-04", "mccarthy");
  const game = G.createGame("daily", knobs, { ...options, prebuilt: { scenarios: [], weather: null }, snapOptions: { ...SNAP_OPTIONS, freeScramble: true, playerEyes: true } });
  M = { E, G, P, FREE, createRng, S, C, R, T, K, F, W, pocket, runs, game };
});

const SIT = { daily: true, weather: null, down: 1, togo: 10, los: 40, ballX: 26.65, quarter: "Q2", clock: "8:00", score: 0, us: 7, them: 7, runCredibility: 0.6 };
const made = new Map();
function scenario(concept, book = null) {
  const id = `${concept}|${book}`;
  if (made.has(id)) return made.get(id);
  for (const b of book ? [book] : M.P.PLAYBOOK_ORDER) {
    const play = M.P.PLAYBOOKS[b].plays.find((p) => p.concept === concept);
    if (!play) continue;
    const pkg = { formation: play.formations[0], p1: concept, p2: "slantFlat", book: b, play: { name: play.name, type: play.type, condensed: !!play.condensed, motion: null, runType: play.runType || null } };
    const sc = { ...M.G.buildScenario(M.createRng(`${concept}:a`), SIT, M.game.knobs, { package: pkg, dir: 1, coverage: "cover3" }), motion: null, snapCount: 1 };
    made.set(id, sc);
    return sc;
  }
  assert.fail(`no play ${concept}`);
}
const fresh = (sc) => {
  const s = M.G.startSnap(M.game, sc);
  s.playClock = 20;
  return s;
};
const steer = (s, x, y, pace) => M.E.command(s, { type: "move", x, y, manual: true, ...(pace === undefined ? {} : { pace }) });

const BEFORE = ["call", "look", "snap", "throw", "grade", "lob"];
const ALL = [...BEFORE, "move"];
const progress = (learned = BEFORE, more = {}) => ({ status: "active", learned: [...learned], tries: {}, snaps: 2, sideways: true, ...more });

// The guide as guide.js runs it, over real snaps.
function rig({ p = progress(), touch = false, stick = true, pad = false, packs = {}, seen = {}, only = "" } = {}) {
  const app = { state: null, game: M.game, scenario: null, look: { yaw: 0 }, pocket: { mode: "play" }, touch, lookSource: touch ? "touch" : "mouse", inputDevice: pad ? "gamepad" : "" };
  const ctx = { app, view: { mode: "helmet" }, params: new URLSearchParams(only ? `tips=${only}` : "") };
  const reader = M.R.createReader(ctx);
  const steps = M.S.createSteps({ progress: p });
  const storage = memory({ "qb-fp:tips:v1": JSON.stringify({ seen, on: true, snaps: 5 }) });
  const tips = M.T.createTips({ ctx, storage, only, packs, progress: () => steps.progress });
  const read = () => {
    const o = reader.read({ w: 1440, h: 900 });
    o.stickMode = touch && stick;
    return o;
  };
  const r = {
    app, steps, storage, read,
    core: null, tip: null, log: [],
    get s() { return app.state; },
    get copy() { return r.core && M.W.padCopy(M.C.copyFor(r.core, read()), read()); },
    begin(sc) {
      Object.assign(app, { scenario: sc, state: fresh(sc), lastEntry: null, huddle: false, flow: { stage: "line" } });
      r.log = [];
      return r.wait(0.2);
    },
    wait(sec = 0.1) {
      for (let t = 0; t < sec - 1e-9; t += 0.05) {
        const o = read();
        r.core = steps.tick(o, 0.05);
        r.tip = tips.tick(o, 0.05, r.core, steps.running);
        if (r.core) r.log.push(r.core.cue || r.core.what || r.core.id);
      }
      return r;
    },
    snap() {
      M.E.command(r.s, { type: "set" });
      for (let i = 0; i < 900 && r.s.phase === "presnap"; i++) {
        if (i % 9 === 0) M.E.command(r.s, { type: "hut" });
        M.E.step(r.s);
      }
      assert.equal(r.s.phase, "live");
      return r.wait(0.05);
    },
    live(until, stop = () => false) {
      while (r.s.phase === "live" && r.s.t < until && !stop(r)) {
        for (let i = 0; i < 3; i++) M.E.step(r.s);
        r.wait(0.05);
      }
      return r;
    },
    throw() {
      const id = r.s.reads[0].id;
      M.E.command(r.s, { type: "throw", id, throwType: "bullet" });
      steps.note("throw", { id, type: "bullet" }, read());
      return r.wait(0.05);
    },
    end() {
      for (let i = 0; i < 1500 && r.s.phase !== "dead"; i++) M.E.step(r.s);
      app.lastEntry = { grade: { play: -1, why: "Held it." }, result: r.s.result };
      return r.wait(0.1);
    },
  };
  return r;
}

const GUN = () => scenario("drive", "mccarthy");

test("the lesson is offered on ordinary passes and kept off screens, bootlegs and tricks", () => {
  const offered = (sc, p = progress()) => {
    const r = rig({ p }).begin(sc);
    return !!r.core && r.core.id === "move";
  };
  assert.ok(offered(GUN()));
  assert.ok(offered(scenario("drive", "shanahan")));
  const tried = () => progress(BEFORE, { tries: { move: 1 } });
  for (const c of ["rbScreen", "teScreen", "bubbleScreen", "paBoot", "fleaFlicker", "rpoSlants"]) assert.ok(!offered(scenario(c), tried()), c);
  assert.ok(offered(scenario("burnerPost")), "a step keeps the drop, so deep play action suits too");
  assert.ok(offered(scenario("drift")));
});

test("the reminder comes up with control and gives way to the throw", () => {
  for (const sc of [GUN(), scenario("drive", "shanahan"), scenario("drift"), scenario("burnerPost")]) {
    const s = fresh(sc);
    const play = M.R.playOf(s);
    assert.equal(play.from, M.FREE.freeFrom(s));
    const w = M.F.cueWindow(play);
    assert.ok(w.from >= play.from - M.F.FREE_GUIDE.lead - 1e-9, `${s.dropKey} not long before control`);
    assert.ok(w.from <= play.from, `${s.dropKey} up by the time he can move`);
    assert.ok(w.until - Math.max(w.from, play.from) >= 1.2, `${s.dropKey} stays up long enough`);
    assert.ok(w.until <= play.setTime + 1.2, `${s.dropKey} gives way in time`);
  }
  const gun = M.R.playOf(fresh(GUN()));
  const w = M.F.cueWindow(gun);
  const r = rig().begin(GUN()).snap();
  r.live(gun.from + 0.1);
  assert.equal(r.core.cue, "move");
  r.live(w.until + 0.1);
  assert.equal(r.core.cue, "throw");
});

test("a small step and a throw finish the lesson and leave the play on schedule", () => {
  for (const how of [{}, { touch: true }, { pad: true }]) {
    const r = rig(how).begin(GUN());
    assert.equal(r.core.id, "move");
    assert.match(M.K.wordsOf(r.copy), /throw on the run/);
    r.snap().live(0.8);
    steer(r.s, 1, 0, how.touch || how.pad ? 0 : undefined);
    r.live(0.92);
    steer(r.s, 0, 0);
    assert.ok(r.log.includes("moved"), JSON.stringify(how));
    r.live(1.7);
    assert.equal(r.core.cue, "throw");
    assert.ok(!r.s.scramble);
    r.throw();
    assert.equal(r.core.what, "move");
    assert.ok(r.steps.progress.learned.includes("move"));
    assert.equal(r.steps.progress.free, true);
  }
});

test("breaking out is confirmed and leads to a throw on the run", () => {
  const r = rig().begin(GUN()).snap();
  r.live(0.6);
  steer(r.s, 1, 0);
  r.live(3, (q) => q.core && q.core.cue === "runThrow");
  assert.ok(r.log.includes("broke"));
  assert.equal(r.core.cue, "runThrow");
  assert.match(r.copy.title, /on the run/);
  r.throw();
  assert.equal(r.core.what, "runThrow");
  assert.equal(r.copy.title, "Thrown on the run");
});

test("before the lesson a stray step doesn't count, and a scramble does", () => {
  const early = ["call", "look", "snap"];
  const a = rig({ p: progress(early, { snaps: 0 }) }).begin(GUN()).snap();
  a.live(0.8);
  steer(a.s, 1, 0);
  a.live(0.9);
  steer(a.s, 0, 0);
  a.live(1.2);
  assert.ok(!a.steps.progress.learned.includes("move"));
  steer(a.s, 1, 0);
  a.live(2.4, (q) => q.steps.progress.learned.includes("move"));
  assert.ok(a.steps.progress.learned.includes("move"));
});

const PLAY = { kind: "pass", setTime: 1.3, boot: false, drift: false, canMove: true, free: true, from: 0.3, screen: false, trick: false };
const BASE = { device: "desktop", source: "mouse", cam: "helmet", play: PLAY, clock: 20, count: 2, huts: 0, reads: 4, canClimb: true, phase: "line", labels: { primary: "Hut" } };
const DEVICES = {
  mouse: BASE,
  keys: { ...BASE, source: "keys" },
  pad: { ...BASE, source: "keys", pad: true },
  padMouse: { ...BASE, pad: true },
  padTouch: { ...BASE, device: "touch", source: "touch", pad: true },
  stick: { ...BASE, device: "touch", source: "touch", stickMode: true },
};
const BARE = { ...BASE, device: "touch", source: "touch", stickMode: false };
const inputs = (c) => [c.input, c.alt, c.act && c.act.input, ...(c.rows || []).map((r) => r.input), ...(c.pair || []).map((p) => p.input)].filter(Boolean);

function sound(c, o, name) {
  const w = M.K.wordsOf(c);
  assert.ok(c.title, name);
  assert.ok(w.split(/\s+/).length <= (c.mode === "live" ? 6 : 26), `${name}: ${w}`);
  assert.ok(!/undefined|null|[\u2190-\u21ff]/.test(w), w);
  assert.ok(!/Scramble/.test(JSON.stringify(inputs(c))), `${name} sends him to the menu: ${w}`);
  if (c.mode === "live") {
    assert.equal(c.tone, "calm");
    assert.ok(!/\b(now|wait|go|hurry|quick)\b/i.test(w), w);
  }
  if (o.device === "touch") assert.ok(!JSON.stringify(c).includes('"keys"'), `${name}: ${w}`);
  if (o.pad) {
    const out = M.W.padCopy(c, o);
    for (const i of inputs(out)) assert.ok(i.pad && i.pad.length, `${name}: ${JSON.stringify(i)}`);
    assert.ok(!/click|tap |number/i.test(M.K.wordsOf(out)), M.K.wordsOf(out));
  }
}

test("the words teach both ways to move on every device and stay short", () => {
  const views = [
    ...["huddle", "walk", "line"].map((pre) => ({ id: "move", mode: "card", pre })),
    ...["move", "runThrow", "throw"].map((cue) => ({ id: "move", mode: "live", cue })),
    { id: "move", mode: "note", cue: "move", brief: true },
    ...["moved", "move", "broke", "runThrow"].map((what) => ({ id: "move", mode: "ok", what })),
  ];
  for (const [name, o] of Object.entries(DEVICES)) {
    for (const v of views) sound(M.C.copyFor(v, o), o, name);
    const way = M.F.wayOf(o);
    const card = M.K.wordsOf(M.C.copyFor(views[2], o));
    assert.match(card, /throw on the run/);
    assert.match(card, /adjust in the pocket\..*when the rush comes.*escape/i);
    assert.ok(!/escap|dodg|pressure/i.test(card.split("in the pocket")[0]), card);
    const cue = M.K.wordsOf(M.C.copyFor({ id: "move", mode: "live", cue: "move" }, o));
    assert.match(cue, /adjusts? in the pocket/);
    assert.ok(!/escap|dodg|pressure/i.test(cue), cue);
    assert.match(M.F.escapeCue(way).title, /escape/);
    assert.match(card, { keys: /Tap.*Hold/, stick: /Short drag.*Longer drag/, pad: /lightly.*firmly/ }[way]);
    sound(M.F.newsCard(way), o, name);
    for (const phase of ["post", "huddle", "line"]) for (const situation of [false, true]) sound(M.pocket.cardFor("tuck", { ...o, phase, situation }, { later: true }), { ...o, phase, situation }, name);
    sound(M.pocket.liveFor("tuck", { ...o, phase: "live" }, null), { ...o, phase: "live" }, name);
    assert.equal(M.K.how(o).way, way);
  }
  const mv = { id: "move", mode: "live", cue: "move" };
  assert.equal(M.C.copyFor(mv, DEVICES.stick).point, "stick");
  assert.notEqual(M.C.copyKey(mv, DEVICES.keys), M.C.copyKey(mv, DEVICES.pad));
  assert.equal(M.W.padCopy(M.C.copyFor({ id: "move", mode: "live", cue: "runThrow" }, DEVICES.padMouse), DEVICES.padMouse).title, "to throw on the run");
});

test("with the stick off the assisted choice is still taught", () => {
  const mv = M.C.copyFor({ id: "move", mode: "live", cue: "move" }, BARE);
  assert.deepEqual(mv.input, { button: "Scramble" });
  assert.equal(mv.point, "scramble");
  assert.deepEqual(M.pocket.cardFor("tuck", { ...BARE, phase: "post" }).rows[0].input, { button: "Scramble" });
  const r = rig({ touch: true, stick: false }).begin(GUN()).snap();
  r.live(0.5);
  assert.equal(r.core.cue, "move");
  assert.ok(!r.steps.progress.free);
  // A guide begun with the stick off owes no news of the change either.
  const fresh = rig({ p: M.S.blankProgress(), touch: true, stick: false }).begin(GUN());
  assert.equal(fresh.steps.progress.free, true);
});

test("after a second sack the tip teaches breaking out directly", () => {
  for (const [how, input] of [[{}, { keys: ["W", "A", "S", "D"] }], [{ touch: true }, { gesture: "stick", label: "Stick" }], [{ pad: true }, { pad: ["L stick"] }]]) {
    const r = rig({ ...how, p: progress(ALL, { status: "done", free: true }), packs: { pocket: M.pocket }, seen: { "pocket:away": 1 } });
    r.begin(scenario("dagger")).snap().end();
    assert.equal(r.s.result.kind, "sack");
    r.wait(1.2);
    assert.equal(r.tip.id, "pocket:tuck");
    assert.deepEqual(r.tip.copy.rows[0].input, input);
  }
  // A key still owed from before is shown as direct movement, once he can move.
  const r = rig({ p: progress(ALL, { status: "done", free: true }), packs: { pocket: M.pocket }, seen: { "pocket:away": 1, "pocket:tuck": 0.5 } });
  r.begin(GUN()).snap();
  assert.equal(r.tip, null);
  r.live(r.s.drop.setTime * 0.6 + 0.2);
  assert.equal(r.tip.id, "pocket:tuck");
  assert.deepEqual(r.tip.copy.input, { keys: ["W", "A", "S", "D"] });
  steer(r.s, 1, 0);
  r.live(2.5, (q) => !q.tip);
  assert.equal(r.tip, null, "gone once he breaks out");
});

test("players who finished the old lesson get one tip about the new movement", () => {
  assert.equal(M.T.PACKS.free, M.F);
  const packs = { free: M.F };
  const old = () => progress(ALL, { status: "done" });
  const r = rig({ p: old(), packs });
  r.begin(scenario("rbScreen"));
  assert.equal(r.tip, null, "not on a screen");
  r.begin(GUN());
  assert.equal(r.tip.id, "free:news");
  r.wait(2);
  r.begin(GUN());
  r.begin(GUN()).wait(1);
  assert.equal(r.tip, null, "once");
  assert.equal(rig({ p: progress(ALL, { status: "done", free: true }), packs }).begin(GUN()).tip, null, "learned the new way");
  assert.equal(rig({ p: old(), packs, touch: true, stick: false }).begin(GUN()).tip, null, "nothing new with the stick off");
  assert.equal(rig({ p: old(), packs, touch: true }).begin(GUN()).tip.id, "free:news");
  assert.equal(rig({ p: old(), packs: M.T.PACKS }).begin(GUN()).tip.id, "free:news");
  // Part way through the old tutorial with moving already learned.
  const mid = rig({ p: progress(["call", "look", "snap", "throw", "grade", "move"], { tries: { lob: 2 } }), packs }).begin(GUN());
  mid.wait(2);
  assert.ok(!mid.steps.progress.free);
  assert.equal(mid.tip.id, "free:news");
  // Still to learn moving: the lesson itself teaches it.
  const next = rig({ p: progress(), packs }).begin(GUN());
  assert.equal(next.core.id, "move");
  assert.equal(next.steps.progress.free, true);
  const store = memory();
  M.S.saveProgress(store, next.steps.progress);
  assert.equal(M.S.loadProgress(store).free, true);
  assert.ok(!M.F.learnedBefore({ status: "skipped", learned: ALL }));
  assert.ok(!M.F.learnedBefore(null));
});

const STALE = /move in the pocket|moving in the pocket|scramble choice|then (pick )?Run|open Scramble/i;

test("controls lists teach direct movement first and call the old choice assisted scramble", async () => {
  const { bindingsFor, legacyBindings } = await ctl("bindings.js");
  const { padRows, legacy, setConnected } = await ctl("gamepad/options.js");
  const { essentials } = await fp("menus/controls.js");
  const { controlGroups } = await fp("menus/settings.js");
  const check = (rows, move, scramble) => {
    const ids = rows.map((r) => r.id);
    assert.ok(ids.indexOf(move) >= 0 && ids.indexOf(move) < ids.indexOf(scramble));
    assert.equal(rows[ids.indexOf(scramble)].action, "Assisted scramble");
    for (const r of rows) assert.ok(!STALE.test(`${r.action} ${r.hint}`), `${r.id}: ${r.action} ${r.hint}`);
    return rows[ids.indexOf(move)];
  };
  const desk = bindingsFor("desktop", {});
  assert.match(check(desk.flatMap((g) => g.rows), "move", "scramble").hint, /Tap.*hold/);
  const touch = bindingsFor("touch", { touchStick: true });
  assert.match(check(touch.flatMap((g) => g.rows), "move", "scramble").hint, /Short drag.*longer drag/);
  // Forward is downfield, a throw begun before the line goes, and the
  // scramble button tucks once he is out.
  const row = (rows, id) => rows.find((r) => r.id === id || r.id === `gamepad-${id}`);
  for (const rows of [desk.flatMap((g) => g.rows), touch.flatMap((g) => g.rows), padRows({})]) {
    assert.match(row(rows, "move").hint, /downfield/);
    assert.match(row(rows, "runThrow").hint, /before the line still goes/);
    assert.match(row(rows, "slide").hint, /a moment after crossing/);
    assert.match(row(rows, "run").hint, /unless you're headed downfield/);
    assert.match((row(rows, "give") || row(rows, "option")).hint, /RPO.*moving keeps it/);
  }
  assert.deepEqual(row(desk.flatMap((g) => g.rows), "slide").keys[0], "↓", "the key that slides at once comes first");
  assert.equal(row(padRows({}), "slide").keys[0], "▼");
  assert.equal(row(touch.flatMap((g) => g.rows), "slide").gesture, "Tap Slide");
  assert.match(row(desk.flatMap((g) => g.rows), "run").hint, /E does too/);
  assert.match(row(padRows({}), "run").hint, /▼ does too/);
  assert.equal(row(touch.flatMap((g) => g.rows), "run").gesture, "Tap Run");
  assert.match(check(padRows({}), "gamepad-move", "gamepad-scramble").hint, /lightly.*firmly/);
  const bare = bindingsFor("touch", { touchStick: false }).flatMap((g) => g.rows);
  assert.ok(!bare.some((r) => /stick/i.test(r.gesture + r.hint)));
  assert.equal(bare.find((r) => r.id === "scramble").gesture, "Tap Scramble");
  for (const [g, d] of [[desk, "keys"], [touch, "touch"]]) {
    const card = essentials(controlGroups(g), d).cards.find((c) => c.kind === "move");
    assert.equal(card.name, "Scramble");
    assert.equal(card.notes.length, 1);
  }
  const order = (text) => {
    const a = text.search(/scramble/i);
    const b = text.search(/Assisted scramble/);
    assert.ok(a >= 0 && b > a, text);
    assert.ok(!STALE.test(text), text);
  };
  order(JSON.stringify(legacyBindings("desktop", {})));
  order(JSON.stringify(legacyBindings("touch", { touchStick: true })));
  setConnected(true);
  try {
    order(JSON.stringify(legacy("desktop", {}, [["a", []]])));
  } finally {
    setConnected(false);
  }
  const main = fs.readFileSync(path.join(ROOT, "qb/fp/js/main.js"), "utf8");
  const from = main.indexOf("const THUMB_CONTROLS");
  const mid = main.indexOf("const KEY_CONTROLS");
  order(main.slice(from, mid));
  order(main.slice(mid, main.indexOf("\n];", mid)));
});

test("loading tips and settings speak of the new movement", async () => {
  const { tipsFor } = await fp("menus/loading.js");
  const { knownFor } = await fp("menus/options.js");
  const said = (list) => list.map((t) => `${t[0]}: ${t[1]}`).join("\n");
  const keys = tipsFor({ kind: "daily" });
  const stick = tipsFor({ kind: "daily", touch: true });
  const bare = tipsFor({ kind: "daily", touch: true, stick: false });
  for (const list of [keys, stick, bare]) {
    assert.ok(!STALE.test(said(list)));
    assert.equal(new Set(list.map((t) => t[0])).size, list.length);
  }
  for (const list of [keys, stick]) {
    const titles = list.map((t) => t[0]);
    assert.ok(titles.indexOf("Escape the rush") >= 0 && titles.indexOf("Escape the rush") < titles.indexOf("Assisted scramble"));
  }
  assert.match(said(stick), /longer drag on the stick/);
  for (const list of [keys, stick]) assert.match(said(list), /Tuck it and run/);
  for (const list of [keys, stick]) assert.match(said(list), /before crossing the line still goes/);
  assert.ok(!/before crossing the line/.test(said(bare)), "an assisted run can lose that throw");
  for (const list of [keys, stick]) {
    assert.ok(!/keeps the play on schedule|runs for you/.test(said(list)));
    assert.match(said(list), /Escape the rush: When the rush comes/);
    assert.match(said(list), /Off schedule, only a catch earns extra/);
  }
  assert.ok(!/\bstick\b/i.test(said(bare)));
  assert.match(said(bare), /Tap Scramble/);
  assert.ok(bare.every((t) => !t[2] && !/click|Shift|\bpress\b/i.test(t[1])));
  const k = knownFor({ id: "controls.touchStick", type: "toggle" });
  assert.match(k.says.true, /short drag.*longer drag scrambles/);
  assert.match(k.says.false, /assisted scramble/);
});

test("the grade lesson explains what moving cost", async () => {
  const { explainGrade } = await ctl("guide-grade.js");
  const right = { decision: "right", verdict: "on", keeps: true };
  const cases = [
    ["feet-hard", 0, "incomplete", { ...right, feet: { fault: "hard" } }, "Through the sticks in the air: 9 yards. Threw on the run in a clean pocket."],
    ["feet-left", -0.5, "complete", { feet: { fault: "left" } }, "Left a clean pocket with the play still on. 5 yards in the air."],
    ["feet-left-saved", 0, "complete", { feet: { fault: "left" } }, "Left a clean pocket with the play still on. Through the sticks in the air: 13 yards."],
    ["feet-dodged", 0, "incomplete", { feet: { fault: null, off: true, inside: true } }, "Incomplete on the move: the expected play."],
    ["feet-dodged", 0, "complete", { feet: { fault: null, off: true, inside: true } }, "Escaped the rush in the pocket and got it out: the expected play."],
    ["held-saved", 0, "complete", { feet: { fault: "held", off: true, inside: true } }, "Held it: Z was the answer at 2.57 s. Through the sticks in the air: 13 yards, on the move and on the money."],
    ["feet-missed", 0, "incomplete", { feet: { fault: null, off: true } }, "Incomplete on the move: the expected play."],
    ["feet-missed-set", 0, "incomplete", { feet: { fault: null, off: true } }, "Incomplete off schedule: the expected play."],
    ["feet-into", -0.5, "sack", { feet: { fault: "into" } }, "Ran into the defense from a clean pocket."],
    ["feet-left-sack", -0.5, "sack", { feet: { fault: "left" } }, "Left a clean pocket with the play still on and was sacked."],
    ["feet-short", -0.5, "sack", { feet: { fault: "short" } }, "Cut his drop 3 yards short before the sack."],
    ["feet-drift", -0.5, "sack", { feet: { fault: "drift" } }, "Drifted 4 yards behind his drop before the sack."],
    ["feet-circle", -0.5, "sack", { feet: { fault: "circle" } }, "Wandered 12 yards around the pocket before the sack."],
    ["ran-early", -0.5, "scramble", { feet: { fault: "left" } }, "Left a clean pocket with the play still on."],
    ["sack-held", -0.5, "sack", { feet: { fault: "held" } }, "Held it: Y was the answer at 1.3 s."],
  ];
  for (const [id, play, kind, checks, why] of cases) {
    const e = explainGrade({ play, ceiling: 0.5, checks, why }, { kind });
    assert.equal(e.id, id, why);
    assert.ok(e.line.length <= 72, e.line);
  }
  assert.ok(M.F.FEET_LINES.every(([id]) => cases.some((c) => c[0] === id)));
});

test("the new guide code only reads", () => {
  const src = fs.readFileSync(path.join(ROOT, "qb/fp/js/controls/guide-free.js"), "utf8");
  assert.ok(!/analysis|answerRead|idealT|\b(document|window)\./.test(src));
  const pack = M.F.create({ app: {} });
  const t = { dt: 0.1, core: null, learning: false, seen: () => 0, known: () => false, learn() {} };
  pack.watch({ key: 1, phase: "line" }, t);
  assert.equal(pack.offer({ key: 1, phase: "line" }, t), null);
});

test("an assisted run isn't read as his own steering until he steers it", () => {
  const r = rig().begin(GUN()).snap();
  for (const d of r.s.rushers) d.down = 99;
  r.live(r.s.drop.setTime + 0.1);
  assert.ok(M.E.command(r.s, { type: "run" }));
  r.live(r.s.t + 0.4);
  assert.ok(r.s.free && r.s.scramble);
  assert.equal(r.read().moved, null);
  assert.ok(!r.read().broke);
  steer(r.s, 0.5, 1);
  r.live(r.s.t + 0.1);
  assert.equal(r.read().moved, "keys");
  assert.ok(r.read().broke);
});
