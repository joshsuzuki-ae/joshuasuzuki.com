// Presses the buttons of the whole Playbook Designer page, with a stand-in for
// the browser: every element takes any call, remembers what was set on it, and
// counts as zero. A name one of the page's files uses and nobody has declared
// is found here, and only here.
import test from "node:test";
import assert from "node:assert/strict";

import { scrollPast } from "../playbook/js/app/ball-panel.js";
import { howHeRan, plainDefenders, whyHeThrew, whySacked } from "../playbook/js/app/film-words.js";
import { freeLabel } from "../playbook/js/app/inspector.js";
import { createLibrary } from "../playbook/js/app/library.js";
import { openingPlay } from "../playbook/js/app/plays.js";
import { routesRun, runSide } from "../playbook/js/render/chalk.js";
import { zoneName } from "../playbook/js/render/tokens.js";
import { app } from "../playbook/js/app/state.js";
import { addStep, setRead } from "../playbook/js/sim/ball-steps.js";
import { runSandboxPlay } from "../playbook/js/sim/runner.js";
import { createBlankPlay, mirrorPlay, parsePlay, serializePlay, starterPlays } from "../playbook/js/sim/schema.js";

function anything(known = {}) {
  return new Proxy(() => {}, {
    get(_, key) {
      if (key === Symbol.toPrimitive) return () => 0;
      if (key === Symbol.iterator) return function* none() {};
      if (!(key in known)) known[key] = anything();
      return known[key];
    },
    set(_, key, value) {
      known[key] = value;
      return true;
    },
    apply: () => anything(),
  });
}

const elements = new Map();
function element(selector) {
  if (!elements.has(selector)) {
    const on = {};
    elements.set(selector, anything({ on, hidden: true, addEventListener: (type, act) => (on[type] = act) }));
  }
  return elements.get(selector);
}

// The page's timers and its line to other tabs would keep the test running.
const later = globalThis.setTimeout;
let frame = null;
const said = [];
const onWindow = {};
let now = 1000;
const stored = new Map();
const globals = {
  document: anything({ hidden: false, createElement: () => anything({ append: (...parts) => said.push(...parts.filter((v) => typeof v === "string")) }), querySelector: element, querySelectorAll: () => [] }),
  window: globalThis,
  localStorage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k), key: (i) => [...stored.keys()][i] ?? null, get length() { return stored.size; } },
  addEventListener: (type, act) => (onWindow[type] ??= []).push(act),
  matchMedia: () => anything({ matches: false }),
  ResizeObserver: class { observe() {} },
  Option: class { constructor(text, value) { Object.assign(this, { text, value }); } },
  devicePixelRatio: 1,
  BroadcastChannel: undefined,
  setTimeout: (act, ms) => later(act, ms).unref(),
  requestAnimationFrame: (act) => { frame = act; return 1; },
  cancelAnimationFrame: () => { frame = null; },
};
for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

// Not at the top with the others: the page starts as it loads, and needs all of the above.
await import("../playbook/js/app/main.js");

const click = (selector) => element(selector).on.click({ target: element(selector), detail: 1 });
const openPlay = (id) => {
  element("[data-play-select]").value = id;
  element("[data-play-select]").on.change({});
};
function playOut() {
  for (let i = 0; i < 4000 && app.mode === "live"; i++) {
    const act = frame;
    frame = null;
    act?.((now += 1000 / 60));
  }
}

test("Page: Run Play runs every kind of play to its result, and Reset goes back to the drawing", () => {
  for (const id of ["starter_gun_smash", "starter_zone_read", "starter_hook_and_ladder"]) {
    openPlay(id);
    click("[data-run-play]");
    assert.equal(app.mode, "live", `${id} is running`);
    playOut();
    assert.equal(app.mode, "replay", `${id} has ended`);
    click("[data-reset-play]");
    assert.equal(app.mode, "design");
  }
});

test("Page: running a play takes a plain note off the board and leaves one that can bring a play back", () => {
  const note = element("[data-toast]");
  click("[data-mirror-play]");
  assert.equal(note.hidden, false);
  click("[data-run-play]");
  assert.equal(note.hidden, true);
  click("[data-reset-play]");
  click("[data-delete-play]");
  assert.match(element("[data-toast-text]").textContent, /^Deleted/);
  click("[data-run-play]");
  assert.equal(app.mode, "live");
  assert.equal(note.hidden, false);
});

test("Page: the film says so when the quarterback read his man wrong, and only then", () => {
  openPlay("starter_zone_read");
  const seen = { true: 0, false: 0 };
  for (let i = 0; i < 40; i++) {
    said.length = 0;
    click("[data-run-play]");
    playOut();
    const [e] = app.run.way.log;
    const line = said.find((v) => v.startsWith("QB read"));
    if (e?.read && e.read.took !== "both" && ["handoff", "keep"].includes(e.kind) && e.why !== "missed") {
      const wrong = (e.read.took === "give") === (e.kind === "handoff");
      seen[wrong] += 1;
      assert.equal(/He read it wrong\.$/.test(line), wrong, line);
    }
    click("[data-reset-play]");
  }
  assert.ok(seen.true > 0 && seen.false > 0, JSON.stringify(seen));
});

test("Page: the film says why a pass was incomplete as well as why it was thrown", () => {
  openPlay("starter_gun_smash");
  let seen = 0;
  for (let i = 0; i < 40; i++) {
    said.length = 0;
    click("[data-run-play]");
    playOut();
    if (app.run.result.kind === "incomplete") {
      seen += 1;
      assert.ok(said.some((v) => /^Incomplete, [a-z ]+.* \(\+0\.0 yds\)$/.test(v)), said.join(" | "));
      if (!app.run.throwInfo.throwaway) assert.ok(said.some((v) => /yd from the nearest defender$/.test(v)), said.join(" | "));
    }
    click("[data-reset-play]");
  }
  assert.ok(seen > 3, `${seen}`);
});

test("Page: when a play breaks the simulation it stops once, says so, and the drawing is as it was", () => {
  openPlay("starter_speed_option");
  const drawing = JSON.stringify(app.spec);
  const note = element("[data-toast]");
  const logged = [];
  const { error } = console;
  console.error = (err) => logged.push(err);
  try {
    click("[data-run-play]");
    app.run.defense = null;
    for (let i = 0; i < 30; i++) {
      const act = frame;
      frame = null;
      act?.((now += 1000 / 60));
    }
    assert.equal(logged.length, 1);
    assert.equal(app.mode, "design");
    assert.equal(note.hidden, false);
    assert.match(element("[data-toast-text]").textContent, /This play hit a problem and had to stop/);

    const { noFlags } = app;
    const broken = () => {
      Object.defineProperty(app, "noFlags", { value: noFlags, writable: true });
      throw new Error("It can't line up.");
    };
    Object.defineProperty(app, "noFlags", { get: broken, configurable: true });
    click("[data-run-play]");
    assert.equal(logged.length, 2);
    assert.equal(app.mode, "design", "nor does one run that can't even line up");
  } finally {
    console.error = error;
  }
  assert.equal(JSON.stringify(app.spec), drawing);
  click("[data-run-play]");
  assert.equal(app.mode, "live", "and the next play runs");
  click("[data-reset-play]");
});

test("Page: one button makes an untouched play an option, and a route from the buttons puts a man in the read order", () => {
  click("[data-new-play]");
  assert.equal(element("[data-ball-option]").hidden, false);
  click("[data-ball-option]");
  assert.match(element("[data-ball-line]").textContent, /^Snap to QB, hand to RB, or keep$/);
  assert.equal(element("[data-ball-option]").hidden, true);
  click("[data-run-play]");
  playOut();
  assert.equal(app.mode, "replay");
  click("[data-reset-play]");

  openPlay("starter_zone_read");
  element("[data-play-type]").value = "pass";
  element("[data-play-type]").on.change({});
  app.selectedId = app.spec.players.find((p) => p.label === "X").id;
  element("[data-route-stamps]").on.click({ target: { closest: () => ({ dataset: { stamp: "slant" } }) } });
  assert.deepEqual(app.spec.ballGraph.nodes.find((n) => n.kind === "pass").reads, [app.selectedId]);
});

test("Page: the option button works when the quarterback is the one with the ball, and says what became of his path", () => {
  const note = () => element("[data-toast-text]").textContent;
  for (const start of [() => click("[data-new-play]"), () => openPlay("starter_inside_zone"), () => openPlay("starter_gun_smash")]) {
    start();
    const { snapTo } = app.spec.ballGraph;
    app.selectedId = snapTo;
    element("[data-p-role]").value = "runner";
    element("[data-p-role]").on.change({});
    assert.match(element("[data-ball-line]").textContent, /^Snap to QB, run$/);
    assert.equal(element("[data-ball-option]").hidden, false);
    click("[data-ball-option]");
    assert.match(element("[data-ball-line]").textContent, /^Snap to QB, hand to RB, or keep$/);
    assert.match(note(), /This is an option now\..* QB has a new path for it\./);
    click("[data-run-play]");
    playOut();
    assert.equal(app.mode, "replay");
    click("[data-reset-play]");
  }
});

test("Page: bringing a man to the pitch says who moved and that the drawn path was kept", (t) => {
  const make = document.createElement;
  t.after(() => (document.createElement = make));
  const made = [];
  document.createElement = () => {
    const on = {};
    made.push(anything({ on, dataset: {}, textContent: "", addEventListener: (type, act) => (on[type] = act) }));
    return made.at(-1);
  };
  for (const side of [1, -1]) {
    click("[data-new-play]");
    const play = createBlankPlay({ personnel: "21" });
    const fb = play.players.find((p) => p.label === "FB").id;
    const away = side > 0 ? "L" : "R";
    setRead(play, addStep(play, { actorId: "p5", toId: "p6", at: 0 }).step, `end${away}`);
    setRead(play, addStep(play, { actorId: "p5", toId: fb, at: 1 }).step, `lb${away}`);
    const drawn = [{ dx: 3 * side, dy: -4 }, { dx: 6 * side, dy: -2 }, { dx: 8 * side, dy: 6 }];
    play.assignments.p5 = { role: "runner", run: { pts: drawn } };
    Object.assign(app.spec, { players: play.players, assignments: play.assignments, ballGraph: play.ballGraph });
    made.length = 0;
    element("[data-play-type]").value = "run";
    element("[data-play-type]").on.change({});
    const bring = made.findLast((el) => el.textContent === "Bring FB to it");
    assert.ok(bring, "the button is there");
    bring.on.click();
    const over = side > 0 ? "right" : "left";
    assert.match(element("[data-toast-text]").textContent, new RegExp(`FB (has a new path|have new paths)\\. QB keeps the one you drew\\. QB goes ${over}, away from the`));
    assert.deepEqual(app.spec.assignments.p5.run.pts, drawn);
    click("[data-run-play]");
    playOut();
    assert.equal(app.mode, "replay");
    click("[data-reset-play]");
  }
});

test("Page: the settings scroll a control out from under the note about it, but never with a finger down or while typing", async (t) => {
  const settings = element("[data-inspector]");
  const add = element("[data-ball-option]");
  const list = element("[data-ball-list]");
  const box = (top, bottom) => () => ({ top, bottom, left: 0, right: 300 });
  const read = anything({ focus: () => {}, getBoundingClientRect: box(560, 600) });
  const findRow = list.querySelector;
  const fingers = (n) => onWindow.touchstart.forEach((act) => act({ touches: { length: n } }));
  const active = document.activeElement;
  t.after(() => {
    list.querySelector = findRow;
    document.activeElement = active;
    app.tool = "select";
    fingers(0);
    for (const el of [settings, add, list, element("[data-toast]")]) el.getBoundingClientRect = box(0, 0);
  });
  settings.getBoundingClientRect = box(100, 600);
  element("[data-toast]").getBoundingClientRect = box(520, 600);
  list.querySelector = (what) => (what.includes("read") ? read : null);

  const press = (held) => {
    click("[data-new-play]");
    settings.scrollTop = 0;
    document.activeElement = { matches: () => false, dataset: {} };
    fingers(held);
    click("[data-ball-option]");
    return settings.scrollTop;
  };
  list.getBoundingClientRect = box(300, 700);
  assert.equal(press(0), 188, "the list ends just above the note");
  assert.equal(press(1), 0, "not with a finger down");
  settings.getBoundingClientRect = box(500, 600);
  assert.equal(press(0), 52, "with little room the picker comes first");
  settings.getBoundingClientRect = box(100, 600);

  // A dot of a path is let go, with the button half under the note.
  const draw = async (held, typing) => {
    click("[data-new-play]");
    settings.scrollTop = 0;
    add.getBoundingClientRect = box(500, 544);
    app.tool = "run";
    app.gesture = { pointerId: 1, kind: "dot", pathKind: "run", moved: true, note: "This is now a run, and QB carries the ball." };
    document.activeElement = { matches: () => typing, dataset: {} };
    fingers(1);
    element("[data-canvas]").on.pointerup({ pointerId: 1 });
    assert.equal(settings.scrollTop, 0, "the finger is still down");
    fingers(held);
    await new Promise((done) => later(done, 90));
    return settings.scrollTop;
  };
  assert.equal(await draw(0, false), 32);
  assert.equal(await draw(1, false), 0, "another finger is still down");
  assert.equal(await draw(0, true), 0, "he is typing");
});

test("Page: how far to scroll depends on where the note really is", () => {
  const rect = (top, bottom, left = 0) => ({ top, bottom, left, right: left + 300 });
  const settings = rect(100, 600);
  const button = rect(540, 584);
  assert.equal(scrollPast(settings, rect(520, 600), button, button), 72);
  assert.equal(scrollPast(settings, null, button, button), 0, "no note");
  assert.equal(scrollPast(settings, rect(10, 60), button, button), 0, "a note over the board");
  assert.equal(scrollPast(settings, rect(520, 600, 400), button, button), 0, "a note beside the settings");
  assert.equal(scrollPast(settings, rect(520, 600), rect(300, 344), rect(300, 344)), 0, "nothing under it");
  assert.equal(scrollPast(settings, null, rect(60, 90), rect(60, 90)), -48, "one above the settings comes down");
});

const change = (selector, value) => {
  element(selector).value = value;
  element(selector).on.change({});
};
const manOf = (label) => app.spec.players.find((p) => p.label === label);

// Presses a key on the page, with a stand-in for the browser's element classes.
function withKeys(t) {
  class HTMLElement {}
  class HTMLInputElement extends HTMLElement {}
  Object.assign(globalThis, { HTMLElement, HTMLInputElement });
  element("[data-json-modal]").open = false;
  t.after(() => {
    delete globalThis.HTMLElement;
    delete globalThis.HTMLInputElement;
  });
  return (key, target = element("[data-canvas]")) => {
    const ev = { key, code: key === " " ? "Space" : key, target, preventDefault() {} };
    onWindow.keydown.forEach((act) => act(ev));
  };
}

test("Page: going to a run and back, or to a block and back, keeps the route a man had", () => {
  openPlay("starter_gun_smash");
  const rb = manOf("RB").id;
  const route = structuredClone(app.spec.assignments[rb]);
  const reads = [...app.spec.ballGraph.nodes.find((n) => n.kind === "pass").reads];
  change("[data-play-type]", "run");
  assert.equal(app.spec.assignments[rb].role, "runner");
  assert.equal(routesRun(app.spec).size, 0, "nobody runs a route on a plain run");
  change("[data-play-type]", "pass");
  assert.deepEqual(app.spec.assignments[rb], route);
  assert.deepEqual(app.spec.ballGraph.nodes.find((n) => n.kind === "pass").reads, reads);

  const x = manOf("X").id;
  app.selectedId = x;
  const before = structuredClone(app.spec.assignments[x]);
  change("[data-p-role]", "block");
  change("[data-p-role]", "route");
  assert.deepEqual(app.spec.assignments[x], before);
  assert.deepEqual(app.spec.ballGraph.nodes.find((n) => n.kind === "pass").reads, reads);
  assert.equal(element("[data-p-role] option[value=passer]").disabled, true, "only the man who takes the snap passes");
});

test("Page: a run block goes the way the run goes", () => {
  const zone = starterPlays().find((p) => p.id === "starter_inside_zone");
  assert.equal(runSide(zone), 1);
  assert.equal(runSide(mirrorPlay(zone)), -1);
  openPlay("starter_inside_zone");
  click("[data-mirror-play]");
  app.selectedId = app.spec.players[0].id;
  change("[data-p-block-kind]", "pullLead");
  assert.equal(app.spec.assignments[app.selectedId].block.dir, -1);
});

test("Page: two men never share a label, and a new play starts with a mix of routes", () => {
  const play = openingPlay("My Play 1");
  assert.equal(freeLabel(play, "p7", "X"), "X2");
  assert.equal(freeLabel(play, "p7", "Y"), "Y");
  const routes = play.players.filter((p) => p.pos === "WR" || p.pos === "TE").map((p) => JSON.stringify(play.assignments[p.id].route.pts.map((q) => q.dy)));
  assert.equal(new Set(routes).size, routes.length);
  assert.deepEqual(parsePlay(serializePlay(play)).assignments, play.assignments);
});

test("Page: the keyboard draws a route, moves its dot and goes back to Move", (t) => {
  const key = withKeys(t);
  click("[data-new-play]");
  app.selectedId = manOf("X").id;
  key("2");
  assert.equal(app.tool, "route");
  key("a");
  key("a");
  const pts = () => app.spec.assignments[app.selectedId].route.pts;
  assert.equal(pts().length, 2);
  const { dx } = pts()[1];
  const man = { ...manOf("X").align };
  key("ArrowRight");
  assert.equal(pts()[1].dx, dx + 1);
  assert.deepEqual(manOf("X").align, man);
  key("Escape");
  assert.equal(app.drawing.done, true);
  key("Escape");
  assert.equal(app.tool, "select");
  key("2");
  assert.equal(app.drawing?.done, true, "the route just drawn can still be added to");
  key("1");

  const button = Object.assign(new globalThis.HTMLElement(), { matches: () => false, getClientRects: () => [1] });
  const was = JSON.stringify(app.spec);
  key("ArrowLeft", button);
  assert.equal(JSON.stringify(app.spec), was, "an arrow on a button moves nobody");
});

test("Page: a live play can be paused, the film waits for the whistle, and a tool goes back to drawing", (t) => {
  const key = withKeys(t);
  openPlay("starter_gun_smash");
  click("[data-run-play]");
  assert.equal(element("[data-replay-play]").disabled, false);
  assert.equal(element("[data-coverage-reveal]").disabled, true);
  click("[data-replay-play]");
  assert.equal(element("[data-replay-play]").textContent, "Play");
  click("[data-replay-play]");
  playOut();
  assert.equal(app.mode, "replay");
  assert.equal(element("[data-film-summary]").hidden, false);
  element("[data-replay-scrub]").value = "0";
  element("[data-replay-scrub]").on.input({});
  assert.equal(element("[data-film-summary]").hidden, true);
  assert.equal(element("[data-film-wait]").hidden, false);
  assert.equal(element("[data-edit-fold]").hidden, false, "the settings fold away under the film");
  key("2");
  assert.equal(app.mode, "design");
  assert.equal(app.tool, "route");
  assert.equal(element("[data-edit-fold]").hidden, true, "a drawing tool brings the settings back");
  key("1");
  click("[data-run-play]");
  playOut();
  click("[data-edit-fold]");
  assert.equal(app.mode, "design");
  assert.equal(element("[data-edit-fold]").hidden, true);
});

test("Page: a new play clears the note of the one before, and Redo has a button", () => {
  click("[data-new-play]");
  click("[data-ball-option]");
  assert.equal(element("[data-toast]").hidden, false);
  click("[data-undo]");
  assert.equal(element("[data-redo]").disabled, false);
  click("[data-redo]");
  assert.equal(element("[data-redo]").disabled, true);
  click("[data-mirror-play]");
  click("[data-new-play]");
  assert.equal(element("[data-toast]").hidden, true);
});

test("Film: defenders and zones have plain names, and every result reads cleanly", () => {
  assert.equal(whyHeThrew("rpo", 3), "the RPO throw");
  assert.equal(zoneName("flatW_C", "under"), "Flat");
  assert.equal(zoneName("quarterSI", "deep"), "Inside quarter");
  const plays = starterPlays();
  const seen = new Set();
  for (let i = 0; i < 160; i++) {
    const run = runSandboxPlay(plays[i % plays.length], { coverage: ["cover0", "cover1", "cover2", "cover3"][i % 4], seed: 3000 + i, los: 30, ballX: 26.65 });
    const res = run.result;
    seen.add(res.kind);
    const lines = [res.note];
    if (res.kind === "sack") lines.push(whySacked(run, res));
    if (["complete", "run", "scramble"].includes(res.kind)) lines.push(howHeRan(run, res));
    for (const line of lines) {
      const said = plainDefenders(line, run);
      assert.ok(said.length > 0);
      assert.doesNotMatch(said, /undefined|NaN|null|the the|\(the /, said);
      assert.doesNotMatch(said, /\b(MIKE|WILL|SAM|LCB|RCB|LDT|RDT)\b/, said);
    }
    for (const d of run.coverageReveal.defenders || []) if (d.zoneKey) assert.doesNotMatch(zoneName(d.zoneKey, d.zone?.kind), /_/, d.zoneKey);
  }
  assert.ok(seen.has("complete") && seen.has("run") && seen.has("sack"), [...seen].join());
});

test("Tabs: three tabs that make a new play at once end up with three names", () => {
  const data = new Map();
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k), key: (i) => [...data.keys()][i] ?? null, get length() { return data.size; } };
  let clock = 1000;
  const tabs = [0, 1, 2].map(() => createLibrary({ openStorage: () => storage, schedule: () => 1, cancel() {}, onStatus() {}, onOutside() {}, onClash() {}, now: () => clock }));
  for (const tab of tabs) tab.load();
  const ids = tabs.map((tab) => {
    clock += 1;
    return tab.add(createBlankPlay({ name: "My Play 1" })).id;
  });
  for (const tab of tabs) tab.flush();
  for (let i = 0; i < 4; i++) for (const tab of tabs) tab.sync(), tab.flush();
  for (const tab of tabs) assert.equal(new Set(ids.map((id) => tab.get(id).play.name)).size, 3);
});
