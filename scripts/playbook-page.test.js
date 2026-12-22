// Presses the buttons of the whole Playbook Designer page, with a stand-in for
// the browser: every element takes any call, remembers what was set on it, and
// counts as zero. A name one of the page's files uses and nobody has declared
// is found here, and only here.
import test from "node:test";
import assert from "node:assert/strict";

import { app } from "../playbook/js/app/state.js";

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
let now = 1000;
const stored = new Map();
const globals = {
  document: anything({ hidden: false, createElement: () => anything({ append: (...parts) => said.push(...parts.filter((v) => typeof v === "string")) }), querySelector: element, querySelectorAll: () => [] }),
  window: globalThis,
  localStorage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k), key: (i) => [...stored.keys()][i] ?? null, get length() { return stored.size; } },
  addEventListener: () => {},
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
