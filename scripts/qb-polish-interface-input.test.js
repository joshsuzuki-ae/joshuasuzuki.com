"use strict";

// First Person input where the menus, the HUD and the game meet.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const fp = (file) => import(pathToFileURL(path.join(ROOT, "qb/fp/js", file)).href);
const main = fs.readFileSync(path.join(ROOT, "qb/fp/js/main.js"), "utf8");

async function rig(phase = "dead") {
  const { createInterfaceInput } = await fp("interface/input.js");
  const { GUARD } = await fp("controls/aim.js");
  const on = {};
  const t = { ms: 1000 };
  let queue = [];
  const app = { state: { phase }, paused: false, replay: null };
  const overlay = { hidden: true, contains: (el) => !!(el && el.inMenu) };
  const ui = createInterfaceInput({
    app,
    overlay,
    now: () => t.ms,
    real: () => t.ms,
    win: { addEventListener: (type, fn) => (on[type] = fn) },
    soon: (fn) => queue.push(fn),
    watch: () => {},
  });
  const settle = () => {
    ui.sync();
    const q = queue;
    queue = [];
    q.forEach((fn) => fn());
  };
  const fire = (type, ev = {}, then) => {
    on[type](ev);
    if (then) then();
    settle();
    return ev;
  };
  const open = () => {
    overlay.hidden = false;
    app.paused = true;
    settle();
  };
  const close = () => {
    overlay.hidden = true;
    app.paused = false;
  };
  const at = (x = 400, y = 300) => ({ button: 0, pointerType: "mouse", clientX: x, clientY: y });
  const button = (more = {}) => ({ tagName: "BUTTON", clicks: 0, isConnected: true, click() { this.clicks++; }, getClientRects: () => [1], closest: () => null, ...more });
  const tab = (el) => {
    fire("keydown", { code: "Tab" }, () => on.focusin({ target: el }));
    fire("keyup", { code: "Tab" });
    return el;
  };
  // What main.js does with a key for the game.
  const key = (code, target = {}, more = {}) => {
    const ev = fire("keydown", { code, target, ...more });
    return ui.key(ev);
  };
  const press = (x, y) => ui.echo(fire("pointerdown", at(x, y)));
  return {
    GUARD, ui, app, t, fire, open, close, settle, button, tab, key, press,
    resumeByKey: (code) => (open(), fire("keydown", { code }, close)),
    resumeByClick: (x, y) => {
      open();
      fire("pointerdown", at(x, y));
      t.ms += 80;
      fire("click", { ...at(x, y), detail: 1 }, close);
    },
  };
}

test("the same key pressed again right after it closed the menu is dropped", async () => {
  const r = await rig("live");
  r.resumeByKey("Space");
  r.t.ms += 120;
  assert.equal(r.key("Space"), true);
  r.t.ms += r.GUARD.key;
  assert.equal(r.key("Space"), false, "a later press is meant");
  r.resumeByKey("Enter");
  r.t.ms += 100;
  assert.equal(r.key("Enter"), true);
});

test("deliberate input right after resuming still reaches the game", async () => {
  const r = await rig("live");
  for (const code of ["Escape", "Backspace", "Slash"]) {
    r.resumeByKey(code);
    r.t.ms += 50;
    assert.equal(r.key("Space"), false, `Space after ${code}`);
  }
  r.resumeByKey("Enter");
  assert.equal(r.key("Space"), false, "another key");
  r.resumeByKey("Space");
  r.fire("keydown", { code: "KeyA" });
  assert.equal(r.key("Space"), false, "another key came between");
  r.resumeByKey("Space");
  assert.equal(r.press(), false, "a click after a key");
  r.resumeByClick();
  assert.equal(r.key("Space"), false, "a key after a click");

  // Space did something inside the menu, which closed later by itself.
  r.open();
  r.fire("keydown", { code: "Space" });
  r.close();
  r.settle();
  assert.equal(r.key("Space"), false);

  // A new game started from the menu is no resume.
  r.open();
  r.fire("keydown", { code: "Space" }, () => ((r.app.state = { phase: "presnap" }), r.close()));
  assert.equal(r.key("Space"), false);
});

test("the second half of a double click that closed the menu is dropped", async () => {
  const r = await rig("presnap");
  r.resumeByClick(400, 300);
  r.t.ms += 150;
  assert.equal(r.press(403, 302), true);
  r.t.ms += r.GUARD.echo;
  assert.equal(r.press(400, 300), false, "a later click is meant");
  r.resumeByClick(400, 300);
  assert.equal(r.press(700, 300), false, "a click elsewhere is meant");
  assert.equal(r.press(700, 300), false, "ordinary double clicks are left alone");
});

test("a teach tape caption keeps its remaining time across a pause", async () => {
  const r = await rig();
  const rp = (r.app.replay = { holdUntil: r.t.ms + 2400 });
  r.open();
  r.t.ms += 5000;
  r.close();
  r.settle();
  assert.equal(rp.holdUntil - r.t.ms, 2400);

  for (const until of [0, Infinity]) {
    rp.holdUntil = until;
    r.open();
    r.t.ms += 1000;
    r.close();
    r.settle();
    assert.equal(rp.holdUntil, until, "no hold, or a tape paused by hand, stays as it is");
  }

  rp.holdUntil = r.t.ms + 1000;
  r.open();
  const next = (r.app.replay = { holdUntil: r.t.ms + 2000 });
  r.t.ms += 500;
  r.close();
  r.settle();
  assert.equal(next.holdUntil, r.t.ms + 1500, "another tape is left alone");
});

test("Space presses a HUD button reached with Tab", async () => {
  const r = await rig();
  const b = r.tab(r.button());
  assert.equal(r.key("Space", b), true);
  assert.equal(r.key("Space", b, { repeat: true }), true);
  assert.equal(b.clicks, 1, "held Space presses once");
  r.fire("keydown", { code: "KeyH", target: b });
  assert.equal(r.key("Space", b), true);
  assert.equal(b.clicks, 2);
});

test("Space stays the game's in ordinary play", async () => {
  const r = await rig();
  const b = r.button();
  assert.equal(r.key("Space", { tagName: "BODY" }), false);

  r.fire("focusin", { target: b });
  assert.equal(r.key("Space", b), false, "focus the page gave it");

  r.tab(b);
  r.press();
  assert.equal(r.key("Space", b), false, "the mouse was used since");

  r.tab(b);
  r.open();
  r.close();
  r.settle();
  assert.equal(r.key("Space", b), false, "a menu came between");

  r.tab(b);
  r.app.replay = { holdUntil: 0 };
  assert.equal(r.key("Space", b), false, "the game moved on");
  r.app.replay = null;

  for (const more of [{ disabled: true }, { isConnected: false }, { getClientRects: () => [] }, { tagName: "INPUT" }, { closest: () => ({}) }]) {
    const c = r.tab(r.button(more));
    assert.equal(r.key("Space", c), false, Object.keys(more)[0]);
    assert.equal(c.clicks, 0);
  }

  for (const phase of ["live", "air", "yac"]) {
    r.app.state.phase = "dead";
    r.tab(b);
    r.app.state.phase = phase;
    assert.equal(r.key("Space", b), false, phase);
    r.tab(b);
    assert.equal(r.key("Space", b), false, `tabbed in ${phase}`);
  }
  r.app.state.phase = "dead";
  for (const k of ["postPlay", "runFilm", "sitSnap"]) {
    r.app[k] = {};
    r.tab(b);
    assert.equal(r.key("Space", b), false, k);
    r.app[k] = null;
  }
  assert.equal(b.clicks, 0);
});

test("Enter after scrubbing the replay moves the game on", async () => {
  const { ownsEnter } = await fp("controls/keys.js");
  const el = (attr) => ({ closest: () => ({}), hasAttribute: (a) => a === attr });
  assert.equal(ownsEnter(el("data-all22-range")), false);
  assert.equal(ownsEnter(el("data-other")), true);
});

test("Esc closes an open breakdown before it opens the pause menu", () => {
  const from = main.indexOf('if (code === "Escape") {\n    if (ev.repeat) return;');
  const to = main.indexOf("\n  if (ev.repeat) return;", from);
  assert.ok(from > 0 && to > from);
  const run = new Function("env", `const { app, ev, code, playCard, postPlayAll22Active, toggleBreakdown, closeMenu, stopTeachTape, showMenu } = env; const s = {}; ${main.slice(from, to)}`);
  const esc = (app, active = true) => {
    const did = [];
    const say = (k) => () => did.push(k);
    run({ app: { pocket: {}, ...app }, ev: {}, code: "Escape", playCard: { expanded: false }, postPlayAll22Active: () => active, toggleBreakdown: say("breakdown"), closeMenu: say("audibles"), stopTeachTape: say("tape"), showMenu: say("pause") });
    return did[0];
  };
  assert.equal(esc({ breakdownOpen: true, lastEntry: {} }), "breakdown");
  assert.equal(esc({ breakdownOpen: false, lastEntry: {} }), "pause");
  assert.equal(esc({ breakdownOpen: true, lastEntry: {}, replay: {} }, false), "tape");
  assert.equal(esc({ breakdownOpen: true, lastEntry: {} }, false), "pause", "a breakdown no longer shown doesn't swallow Esc");
});

test("main.js asks before acting on Space and on a click on the field", () => {
  const made = main.indexOf("createInterfaceInput({");
  assert.ok(made > 0 && made < main.indexOf("createResultHud({"), "it hears keys ahead of the HUD and the menus made after it");
  const asked = main.indexOf('if (code === "Space" && uiInput.key(ev)) return ev.preventDefault();');
  assert.ok(asked > main.indexOf('code = "Space";') && asked < main.indexOf('if (code === "Space") return primary('));
  const canvas = main.slice(main.indexOf('onCanvas("pointerdown"'));
  const echo = canvas.indexOf("if (uiInput.echo(ev)) return;");
  for (const act of ["finishSitSnap()", "pressSideline(hold)", "flow.skipAhead()", "flow.skipFilm()"]) assert.ok(echo > 0 && echo < canvas.indexOf(act), act);
});

test("an echo of Enter is stopped before the audible list hears it", async () => {
  const r = await rig("presnap");
  r.app.menu = {};
  const enter = (code = "Enter", more = {}) => {
    const ev = { code, stopped: false, prevented: false, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; }, ...more };
    r.fire("keydown", ev);
    assert.equal(ev.prevented, ev.stopped);
    return ev.stopped;
  };
  r.resumeByKey("Enter");
  r.t.ms += 110;
  assert.equal(enter(), true);
  assert.equal(enter("Enter", { ctrlKey: true }), false, "browser chords pass");
  r.t.ms += r.GUARD.key;
  assert.equal(enter(), false, "a later Enter picks");

  r.resumeByKey("Enter");
  enter("ArrowDown");
  assert.equal(enter(), false, "Enter after moving the highlight picks");
  r.resumeByKey("Escape");
  assert.equal(enter(), false, "Enter after Esc picks");
  r.resumeByKey("Space");
  assert.equal(enter(), false, "Enter after Space picks");

  r.app.menu = null;
  r.resumeByKey("Enter");
  assert.equal(enter(), false, "without the list the game's own handler asks");
  assert.equal(r.ui.key({ code: "Enter" }), true);
});

test("Space keeps pressing a tab when E or Q moves the focus along its list", async () => {
  const r = await rig();
  const list = {};
  const tabIn = (l) => r.button({ closest: (sel) => (sel === '[role="tablist"]' ? l : null) });
  const [a, b, c] = [tabIn(list), tabIn(list), tabIn(list)];
  const turn = (code, from, to) => r.fire("keydown", { code, target: from }, () => r.fire("focusin", { target: to }));

  r.tab(a);
  turn("KeyE", a, b);
  assert.equal(r.key("Space", b), true);
  assert.equal(b.clicks, 1);
  turn("KeyE", b, c);
  turn("KeyQ", c, b);
  assert.equal(r.key("Space", b), true);
  assert.equal(b.clicks, 2);

  turn("KeyE", b, r.button());
  assert.equal(r.key("Space", b), false, "focus that left the list");
  r.tab(a);
  const other = tabIn({});
  turn("KeyE", a, other);
  assert.equal(r.key("Space", other), false, "another list");

  r.tab(a);
  r.press();
  r.fire("focusin", { target: b });
  assert.equal(r.key("Space", b), false, "a clicked tab");
  turn("KeyE", b, c);
  assert.equal(r.key("Space", c), false, "E after a click");
  r.fire("focusin", { target: a });
  turn("KeyE", a, b);
  assert.equal(r.key("Space", b), false, "focus the page gave it");
});
