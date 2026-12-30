"use strict";

// First Person's tips for managing a Situation, over the game's own
// Situation controller and clock rules.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
const ctl = (file) => load(`fp/js/controls/${file}`);
const IDS = ["try", "kneel", "clock", "kick", "pace"];

let M;
test.before(async () => {
  const [S, SER, F, { createRng }, T, K, R, ST, pack, B] = await Promise.all([
    load("js/sim/situations.js"), load("js/sim/series.js"), load("js/app/situations-flow.js"), load("js/sim/rng.js"),
    ctl("guide-tips.js"), ctl("guide-kit.js"), ctl("guide-read.js"), ctl("guide-steps.js"), ctl("guide-situations/index.js"), ctl("guide-situations/buttons.js"),
  ]);
  M = { S, SER, F, createRng, T, K, R, ST, pack, B };
});

const memory = (seen = {}) => {
  const data = { "qb-fp:tips:v1": JSON.stringify({ seen, on: true, snaps: 3 }) };
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = String(v)), seen: () => JSON.parse(data["qb-fp:tips:v1"]).seen };
};
const only = (...ids) => Object.fromEntries(IDS.filter((i) => !ids.includes(i)).map((i) => [`situations:${i}`, 99]));

// A Situation under the guide, with each snap's result given.
function rig(id, { seen = {}, touch = false, force = "", start = null, packs = {}, learned = null } = {}) {
  const app = { state: null, game: null, scenario: null, look: { yaw: 0 }, pocket: { mode: "play" }, touch, lookSource: touch ? "touch" : "mouse", flow: { stage: "line" } };
  const flow = {
    startPreparedSnap(game, sc, opts) {
      app.scenario = sc;
      app.lastEntry = null;
      app.state = { phase: "presnap", t: 0, los: sc.los, togo: sc.togo, playClock: opts.playClock, drop: { setTime: 1.5 }, dropKey: "five", concept: "x", setup: { scramble: true }, reads: [], ball: { state: "held", x: 26 } };
    },
  };
  const ui = new Proxy({}, { get: () => () => undefined });
  const c = M.F.createSituationsController({ app, flow, prefs: { playbook: "mccarthy" }, ui });
  const ctx = { app, view: { mode: "helmet" }, params: new URLSearchParams(force ? `tips=${force}` : ""), sitActions: () => c.availableActions() };
  const reader = M.R.createReader(ctx);
  const storage = memory(seen);
  const tips = M.T.createTips({ ctx, storage, only: force, packs: { situations: M.pack, ...packs } });
  const steps = learned ? M.ST.createSteps({ progress: { status: "active", learned, tries: {}, snaps: 1, sideways: true } }) : null;
  const base = M.S.getSituation(id);
  c.start(start ? { ...base, start: { ...base.start, ...start } } : id, { seed: "t" });
  const r = {
    app, c, tips, storage, shown: null, core: null, log: [],
    get id() { return r.shown ? r.shown.id.replace("situations:", "") : null; },
    get series() { return app.game.sitGame.series; },
    wait(sec = 0.1) {
      for (let t = 0; t < sec - 1e-9; t += 0.1) {
        const o = reader.read({ w: 1440, h: 900 });
        r.core = steps ? steps.tick(o, 0.1) : null;
        r.shown = tips.tick(o, 0.1, r.core, !!(steps && steps.running));
        if (r.shown && r.log[r.log.length - 1] !== `${o.key}:${r.id}`) r.log.push(`${o.key}:${r.id}`);
      }
      return r.id;
    },
    play(kind = "complete", yards = 5, more = {}) {
      r.wait(0.2);
      const s = app.state;
      s.phase = "live";
      r.wait(0.1);
      s.phase = "dead";
      s.t = 4;
      s.result = { kind, yards, td: false, ...more };
      app.lastEntry = { result: s.result, grade: { play: 0.5, why: "Fine." } };
      c.onSnapCompleted(app.lastEntry);
      return r.wait(1);
    },
    next() { c.nextSnap(); return r.wait(0.2); },
  };
  r.wait(0.2);
  return r;
}

const inputs = (c) => [...(c.rows || []).map((x) => x.input), c.act && c.act.input, c.input].filter(Boolean);
const words = (c) => [M.K.wordsOf(c), ...(c.rows || []).map((x) => x.head || "")].join(" ").split(/\s+/).filter(Boolean).length;

test("a running clock late in a close game brings up timeout and spike, once", () => {
  const r = rig("sb58-chiefs-regulation-tying-fg");
  assert.equal(r.wait(3), null, "nothing before the first snap");
  assert.equal(r.play("complete", 6), "clock");
  assert.deepEqual(inputs(r.shown.copy).map((i) => i.keys[0]), ["O", "X"]);
  assert.equal(r.shown.copy.point, undefined, "neither choice is singled out");
  r.wait(2);
  assert.equal(r.storage.seen()["situations:clock"], 1);
  r.next();
  assert.equal(r.play("complete", 6), null, "the next result is left quiet");
  r.next();
  assert.equal(r.play("complete", 3), "pace");
});

test("using the control the card names confirms it and retires the tip", () => {
  const r = rig("sb58-chiefs-regulation-tying-fg");
  assert.equal(r.play(), "clock");
  r.c.callOffenseTimeout();
  r.wait(0.2);
  assert.equal(r.shown.copy.mode, "ok");
  assert.equal(r.storage.seen()["situations:clock"], 99);
  assert.equal(r.wait(2), null);

  const q = rig("sb36-patriots-no-timeouts-fg");
  q.play();
  q.c.doSpike();
  q.wait(0.2);
  assert.equal(q.storage.seen()["situations:clock"], 99);
});

test("without timeouts only the spike is offered, and ringed", () => {
  const r = rig("sb36-patriots-no-timeouts-fg", { touch: true });
  assert.equal(r.play(), "clock");
  assert.deepEqual(inputs(r.shown.copy), [{ button: "Spike" }]);
  assert.ok(r.shown.copy.point);
});

test("saving time has an early half for tempo and a late half for the sideline", () => {
  const r = rig("2025-wc-bears-down-11-packers");
  assert.equal(r.play(), "pace");
  assert.deepEqual(inputs(r.shown.copy), [{ keys: ["T"] }]);
  r.wait(2);
  assert.equal(r.storage.seen()["situations:pace-tempo"], 99);
  r.next();
  assert.equal(r.play(), null);
  r.next();
  assert.equal(r.play(), null, "the tempo half comes once");
  r.series.clock = 200;
  r.next();
  r.play("incomplete", 0);
  assert.equal(r.id, "pace");
  assert.deepEqual(inputs(r.shown.copy), [], "advice for the next play shows no key");
  assert.match(r.shown.copy.title, /Incompletions/);
});

test("fourth down explains the kicks on offer", () => {
  const r = rig("2024-snf-lions-down-10-texans", { seen: only("kick"), start: { down: 3, togo: 8, los: 62 } });
  assert.equal(r.play("incomplete", 0), "kick");
  assert.deepEqual(inputs(r.shown.copy).map((i) => i.keys[0]), ["G", "U"]);
  const p = rig("2024-snf-lions-down-10-texans", { seen: only("kick"), start: { down: 3, togo: 8, los: 30 } });
  assert.equal(p.play("incomplete", 0), "kick");
  assert.deepEqual(inputs(p.shown.copy), [{ keys: ["U"] }]);
  p.c.doPunt();
  p.wait(0.2);
  assert.equal(p.storage.seen()["situations:kick"], 99);
  const late = rig("sb34-titans-one-yard-short", { seen: only("kick"), start: { down: 3, togo: 8, los: 70 } });
  assert.equal(late.play("incomplete", 0), null, "no kick talk when only a touchdown will do");
  const range = rig("sb58-chiefs-regulation-tying-fg", { seen: only("kick"), start: { clock: 40, los: 60 } });
  assert.equal(range.play("complete", 5), "kick");
});

test("kneeling is taught once it can finish the game", () => {
  const r = rig("2022-wc-bills-zero-def-to", { start: { clock: 100 } });
  assert.equal(r.play("run", 12), "kneel");
  assert.deepEqual(inputs(r.shown.copy), [{ keys: ["N"] }]);
  const warning = rig("2022-wc-bills-zero-def-to");
  assert.equal(warning.play("run", 12), null, "waits while a kneel would only reach the two-minute warning");
  warning.next();
  assert.equal(warning.play("run", 3), "kneel");
  const early = rig("2008-wc-cardinals-410-3to");
  assert.equal(early.play("run", 4), null);
});

test("the try after a touchdown explains both choices", () => {
  const r = rig("2003-mnf-colts-down-21-bucs", { touch: true });
  assert.equal(r.play("complete", 12, { td: true }), "try");
  assert.equal(r.shown.copy.rows.length, 2);
  assert.ok(inputs(r.shown.copy).every((i) => i.button && !i.keys));
  r.c.chooseTry("two");
  r.wait(0.3);
  assert.equal(r.storage.seen()["situations:try"], 99);
});

test("tips wait behind the breakdown and give way to another pack's tip", () => {
  const r = rig("sb58-chiefs-regulation-tying-fg");
  r.app.breakdownOpen = true;
  assert.equal(r.play(), null);
  r.app.breakdownOpen = false;
  assert.equal(r.wait(1), "clock");
  r.app.breakdownOpen = true;
  assert.equal(r.wait(0.1), null);

  const other = { create: () => ({ offer: (o) => (o.phase === "post" ? { id: "x", copy: { mode: "note", title: "Hi" }, hold: 2, free: true } : null) }) };
  const q = rig("sb58-chiefs-regulation-tying-fg", { packs: { other } });
  q.play();
  q.wait(6);
  assert.deepEqual(q.log, ["1:other:x"]);
});

test("a result that had a tip gets no second one", () => {
  let ready = false;
  const other = { create: () => ({ offer: (o) => (ready && o.phase === "post" ? { id: "x", copy: { mode: "note", title: "Hi" }, hold: 2, free: true } : null) }) };
  for (const wave of [false, true]) {
    ready = false;
    const r = rig("sb58-chiefs-regulation-tying-fg", { packs: { other } });
    assert.equal(r.play(), "clock");
    ready = true;
    if (wave) r.tips.dismiss();
    r.wait(14);
    assert.deepEqual(r.log, ["1:clock"]);
    r.next();
    r.play("incomplete", 0);
    r.wait(14);
    assert.ok(r.log.includes("2:other:x"), r.log.join());
  }
});

test("a forced tip shows alone, and nothing shows outside Situations", () => {
  const r = rig("sb58-chiefs-regulation-tying-fg", { force: "pace" });
  assert.equal(r.play(), "pace");
  const p = M.pack.create({ app: { game: { mode: "daily" }, state: {} } });
  const t = { dt: 0.1, core: null, seen: () => 0, known: () => false, learn() {} };
  const o = { key: 1, phase: "post", situation: false };
  for (let i = 0; i < 20; i++) { p.watch(o, t); assert.equal(p.offer(o, t), null); }
});

test("watching leaves the game as it was", () => {
  const run = (watch) => {
    const r = rig("2014-nfccg-seahawks-down-12-packers");
    if (!watch) r.tips.off();
    r.play("complete", 12); r.wait(3); r.next();
    r.play("sack", -5); r.wait(3); r.next();
    r.play("incomplete", 0); r.wait(3);
    return JSON.stringify([r.series, r.app.game.tempo]);
  };
  assert.equal(run(true), run(false));
});

// Just enough DOM for reading buttons.
function el(tag, attrs = {}, ...kids) {
  const e = {
    tag, attrs, hidden: false, disabled: false, parentElement: null, childNodes: [],
    get children() { return e.childNodes.filter((n) => n.nodeType === 1); },
    get textContent() { return e.childNodes.map((n) => n.textContent).join(""); },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    hasAttribute: (k) => k in attrs,
    matches: (sel) => sel.split(",").some((one) => {
      const m = /^([a-z]*)((?:\.[\w-]+)*)((?:\[[^\]]+\])*)$/.exec(one.trim());
      if (!m) return false;
      if (m[1] && m[1] !== tag) return false;
      if (m[2] && !m[2].split(".").filter(Boolean).every((c) => (attrs.class || "").split(" ").includes(c))) return false;
      return (m[3].match(/\[[^\]]+\]/g) || []).every((a) => { const [, k, v] = /^\[([\w-]+)(?:=['"]?([^'"\]]*)['"]?)?\]$/.exec(a); return k in attrs && (v === undefined || attrs[k] === v); });
    }),
    closest(sel) { for (let x = e; x; x = x.parentElement) if (x.matches(sel)) return x; return null; },
    querySelectorAll(sel) { const out = []; const walk = (x) => x.children.forEach((k) => { if (sel.split(",").some((one) => { const [a, b] = one.trim().split(" "); return b ? k.matches(b) && !!k.parentElement.closest(a) : k.matches(a); })) out.push(k); walk(k); }); walk(e); return out; },
    querySelector(sel) { return e.querySelectorAll(sel)[0] || null; },
  };
  e.nodeType = 1;
  for (const k of kids) {
    const n = typeof k === "string" ? { nodeType: 3, textContent: k } : k;
    n.parentElement = e;
    e.childNodes.push(n);
  }
  return e;
}

test("buttons are found by their hooks and named as they read", () => {
  const stage = el("div", {}, el("div", { "data-all22": "" },
    el("button", { class: "rs-next" }, el("span", {}, "Next Snap"), el("kbd", {}, "Space")),
    el("div", { class: "rs-tools" }, el("div", { class: "tools sit-tools" },
      el("button", { "data-tool": "timeout", "aria-keyshortcuts": "O" }, el("span", { class: "ps-text" }, el("span", { class: "ps-label" }, "Stop clock"), el("span", { class: "ps-sub" }, "2 left"))),
      el("button", { "aria-label": "Spike · -14s" }, el("span", { class: "rs-tool-text" }, el("span", {}, "Spike"), el("small", {}, "-14s")), el("kbd", {}, "X")),
      el("button", {}, "Kneel", el("kbd", {}, "N"))))));
  const found = M.B.readTools(stage, ["timeout", "spike", "kneel", "punt"]);
  assert.deepEqual(found.timeout, { key: "O", label: "Stop clock", point: { sel: 'button[data-tool="timeout"]' } });
  assert.equal(found.spike.label, "Spike");
  assert.equal(found.spike.point.sel, '[data-all22] .sit-tools button[aria-label="Spike · -14s"]');
  assert.equal(found.kneel.label, "Kneel");
  assert.equal(found.kneel.point.sel, "[data-all22] > :nth-child(2) > :nth-child(1) > :nth-child(3)");
  assert.equal(found.punt, undefined);
  const card = M.pack.cardFor({ id: "clock", form: "timeout", tools: ["timeout"] }, { device: "touch" }, found);
  assert.deepEqual(card.rows[0].input, { button: "Stop clock" });
  assert.equal(M.B.readTools(undefined), null);
});

test("across every Situation, each card is short and names only live controls", () => {
  const dice = M.createRng("sweep");
  const met = {};
  const can = { timeout: (a) => a.timeout, spike: (a) => a.spike && a.series.down < 4, kneel: (a) => a.kneelOffered, fg: (a) => a.fg, punt: (a) => a.punt, tempo: (a) => !a.tempo, pat: (a) => a.pendingTry, two: (a) => a.pendingTry };
  for (const sit of M.S.SITUATIONS) {
    const r = rig(sit.id, { force: "situations" });
    for (let i = 0; i < 40 && !r.app.game.over; i++) {
      const g = r.app.game;
      if (g.recap || r.series.over) { r.next(); continue; }
      if (r.series.pendingTry) { r.c.chooseTry("pat"); r.next(); continue; }
      const roll = dice.range(0, 1);
      if (roll < 0.3) r.play("incomplete", 0);
      else if (roll < 0.4) r.play("sack", -6);
      else r.play("complete", Math.round(dice.range(1, 22)));
      const a = r.c.availableActions();
      for (const id of IDS) {
        const m = M.pack.momentFor(id, a);
        if (!m) continue;
        met[`${id}:${m.form}`] = (met[`${id}:${m.form}`] || 0) + 1;
        for (const x of m.tools) assert.ok(can[x](a), `${id} names ${x}`);
        for (const o of [{ device: "desktop" }, { device: "touch" }, { device: "desktop", pad: true }]) {
          const c = M.pack.cardFor(m, o);
          assert.ok(words(c) <= 26, `${id}: ${M.K.wordsOf(c)}`);
          assert.doesNotMatch(JSON.stringify(c), /[←-⇿▲-◄]/);
          if (o.device === "touch") assert.ok(inputs(c).every((x) => !x.keys));
          else assert.deepEqual(inputs(c).map((x) => x.keys[0]), m.tools.map((x) => M.B.TOOLS[x].key));
          if (c.rows && c.rows.length > 1) assert.ok(c.rows.every((x) => x.input && x.head && x.text));
          if (c.point) assert.equal(typeof (c.point.sel || c.point.text), "string");
        }
      }
      if (!r.series.pendingTry) r.next();
    }
  }
  for (const k of ["try:try", "kneel:kneel", "clock:timeout+spike", "clock:spike", "kick:fourth", "pace:tempo", "pace:sideline"]) assert.ok(met[k], `${k} met in ${JSON.stringify(met)}`);
});

test("the pack only reads", () => {
  const dir = path.join(ROOT, "qb/fp/js/controls/guide-situations");
  for (const f of fs.readdirSync(dir)) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    assert.doesNotMatch(src, /analysis|answerReads|idealT|setTimeout|setInterval|Date\.now|command\(|innerHTML|\.click\(/);
  }
});
