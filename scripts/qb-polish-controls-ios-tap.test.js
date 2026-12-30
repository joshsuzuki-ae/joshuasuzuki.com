"use strict";

// One tap on a button in First Person presses it once, however the browser
// labels the click that follows, and a mouse click after a tap still counts.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const src = fs.readFileSync(path.join(__dirname, "..", "qb", "fp", "js", "main.js"), "utf8");
const cut = (from, to) => {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `${from} .. ${to}`);
  return src.slice(a, b);
};
// The page's own handlers for presses, run against a stand-in window.
const code = [
  cut("const byThumb = ", "\n"),
  cut("const thumbs = new Map();", "function setTouch("),
  cut('window.addEventListener(\n  "pointerdown",', 'window.addEventListener(\n  "pointermove",'),
  cut("function liftThumb(", "// The browser's own idea of a drag"),
].join("\n");

function page() {
  const on = {};
  const send = (type, ev) => {
    const e = { type, isTrusted: true, clientX: 100, clientY: 200, timeStamp: 1000, pointerId: 1, target: button, ...ev };
    e.stopImmediatePropagation = () => (e.stopped = true);
    e.preventDefault = () => {};
    for (const fn of on[type] || []) if (!e.stopped) fn(e);
    return e;
  };
  const button = { hits: 0, closest: (q) => (q === "button" ? button : null) };
  const click = (ev) => {
    if (!send("click", ev).stopped) button.hits += 1;
  };
  button.click = () => click({ isTrusted: false, pointerType: "", clientX: 0, clientY: 0 });
  const env = {
    window: { addEventListener: (type, fn) => (on[type] = [...(on[type] || []), fn]) },
    document: { elementFromPoint: () => button, querySelectorAll: () => [button] },
    marksEl: { contains: () => false },
    stage: { contains: () => true },
    canvas: {},
    app: { touch: true, pocket: {} },
    pressedButton: (t) => t.button,
    thumbDown: () => ({}),
    setTouch: () => {},
    cancelTouchLater: () => {},
    deferTouch: () => {},
    isTap: () => true,
    tapField: () => {},
  };
  new Function(...Object.keys(env), code)(...Object.values(env));
  const press = (pointerType, at, follows = pointerType) => {
    send("pointerdown", { pointerType, timeStamp: at });
    send("pointerup", { pointerType, timeStamp: at + 50 });
    if (follows !== null) click({ pointerType: follows, timeStamp: at + 60 });
  };
  return { button, press, click };
}

test("a tap presses its button once, whatever the browser calls the click after it", () => {
  for (const [down, follows] of [["touch", "touch"], ["touch", "mouse"], ["touch", ""], ["pen", "pen"], ["pen", "mouse"], ["touch", null]]) {
    const p = page();
    p.press(down, 1000, follows);
    assert.equal(p.button.hits, 1, `${down} then ${follows}`);
    p.press(down, 1200, follows);
    assert.equal(p.button.hits, 2, `a second ${down} tap`);
  }
});

test("mouse and keyboard clicks count once, also right after a tap that brought no click", () => {
  const p = page();
  p.press("mouse", 1000);
  assert.equal(p.button.hits, 1);
  p.press("touch", 2000, null);
  p.press("mouse", 2100);
  assert.equal(p.button.hits, 3, "a mouse click on the same spot");
  p.press("touch", 3000, null);
  p.click({ pointerType: "", clientX: 0, clientY: 0, timeStamp: 3100 });
  assert.equal(p.button.hits, 5, "a click from the keyboard");
  p.click({ pointerType: "mouse", timeStamp: 4000 });
  assert.equal(p.button.hits, 6, "a late click");
});
